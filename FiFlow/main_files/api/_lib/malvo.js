// api/_lib/malvo.js
// Cliente server-side da Malvo (Open Finance) — SEGUNDO provedor do FiFlow.
//
// A Pluggy continua sendo o provedor padrão (system_configurations
// openfinance_provider = pluggy). A Malvo fica atrás de flag:
//   MALVO_ENABLED=true + MALVO_CLIENT_ID/MALVO_CLIENT_SECRET configurados.
// Sem a flag, NENHUMA chamada sai daqui (ver malvo-connect-token e o
// runbook docs/runbook-malvo.md).
//
// Contrato (SDK oficial @malvo/server 0.2.2 — malvo-io/malvo-node —
// conferido em 2026-12-28; os docs em docs.malvo.io divergem do SDK
// nos pontos abaixo e o SDK é a fonte que vale):
// - POST /auth {clientId, clientSecret} -> {apiKey} (~2h de TTL).
//   A apiKey vai no header **X-API-KEY** (NÃO é Authorization: Bearer —
//   com Bearer a API responde 401 e a conexão nem inicia).
// - POST /connect_token { itemId?, options: { clientUserId, webhookUrl } }
//   -> { accessToken }. Token de uso único (~30 min) para abrir o
//   Malvo Connect no navegador. O endpoint é /connect_token
//   (underscore); '/connect-tokens' NÃO existe e retorna 404.
// - GET /items/{id} e DELETE /items/{id}.
// - Contas: GET /accounts?itemId={id} (envelope paginado
//   { results, total, page, totalPages }) — NÃO existe
//   /items/{id}/accounts.
// - Transações são POR CONTA: GET /v2/transactions?accountId={id}
//   com cursor (envelope { results, next }, `next` é um fragmento de
//   query-string com o próximo `after`) — NÃO existe
//   /items/{id}/transactions.
// - Investimentos: GET /investments?itemId={id} paginado por
//   page/pageSize — NÃO existe /items/{id}/investments.
// - Erros: envelope { code, message, codeDescription, requestId };
//   401 renova a apiKey UMA vez e repete; 429 respeita o header
//   Retry-After (com teto) antes de repetir.
// - Webhooks: eventos com BARRA (item/created, transactions/created,
//   ...) e assinatura HMAC-SHA256 no header Malvo-Signature no formato
//   `t=<unix>,v1=<hex>` sobre `<unix>.<corpo bruto>`
//   (ver verifyMalvoWebhookSignature).
//
// Segurança: clientId/clientSecret/apiKey NUNCA vão ao frontend nem a logs;
// só o connect token (curta duração) é devolvido à rota autenticada.
// O host é fixo (api.malvo.io): env adulterada não vira SSRF/exfiltração,
// mesmo padrão do cliente Pluggy.

import crypto from 'node:crypto';

export const MALVO_BASE_URL = 'https://api.malvo.io';
export const MALVO_PROVIDER = 'malvo';
export const MALVO_DEFAULT_SCOPES = Object.freeze([
  'accounts', 'creditCards', 'transactions', 'investments'
]);
const API_KEY_FALLBACK_TTL_MS = 2 * 60 * 60 * 1000; // ~2h (docs)
const API_KEY_EXPIRY_MARGIN_MS = 60 * 1000;
const MAX_429_ATTEMPTS = 3;
const RETRY_AFTER_CAP_MS = 30 * 1000;

export class MalvoApiError extends Error {
  constructor(message, { status = 0, code = null } = {}) {
    super(message);
    this.name = 'MalvoApiError';
    this.status = status;
    this.code = code;
  }
}

function resolveMalvoBaseUrl(value) {
  try {
    const url = new URL(String(value || MALVO_BASE_URL));
    return url.protocol === 'https:' && url.hostname === 'api.malvo.io' && !url.port && !url.username && !url.password
      ? MALVO_BASE_URL
      : MALVO_BASE_URL;
  } catch { return MALVO_BASE_URL; }
}

/** Configuração efetiva da Malvo a partir do ambiente (sem expor segredos). */
export function getMalvoConfig(env = process.env) {
  const clientId = String(env.MALVO_CLIENT_ID || '').trim();
  const clientSecret = String(env.MALVO_CLIENT_SECRET || '').trim();
  const webhookSecret = String(env.MALVO_WEBHOOK_SECRET || '').trim();
  const enabledFlag = /^(1|true|yes)$/i.test(String(env.MALVO_ENABLED || '').trim());
  // Ambiente da APLICAÇÃO Malvo configurada. A aplicação em uso é a de
  // Sandbox (dados fictícios de demonstração); quando a aplicação de
  // produção for criada e as credenciais trocadas, defina
  // MALVO_ENVIRONMENT=production. Default 'sandbox' é o fail-safe: na
  // dúvida, a UI avisa que os dados são de teste.
  const environment = String(env.MALVO_ENVIRONMENT || 'sandbox').trim().toLowerCase() === 'production'
    ? 'production'
    : 'sandbox';
  return {
    enabled: enabledFlag && Boolean(clientId && clientSecret),
    enabledFlag,
    configured: Boolean(clientId && clientSecret),
    environment,
    clientId,
    clientSecret,
    webhookSecret,
    baseUrl: resolveMalvoBaseUrl(env.MALVO_BASE_URL),
    redirectUrl: String(env.MALVO_REDIRECT_URL || 'https://app.fiflow.com.br/').trim(),
    webhookUrl: String(env.MALVO_WEBHOOK_URL || 'https://app.fiflow.com.br/api/webhooks/malvo').trim()
  };
}

export function isMalvoEnabled(env = process.env) {
  return getMalvoConfig(env).enabled;
}

// Status do Item Malvo -> status interno de conexão do FiFlow.
// connectionStatus usa o mesmo vocabulário de bank_connections
// (connected/pending/error/disconnected) gravado pelos webhooks Pluggy.
// Os literais são os do SDK oficial (ItemStatus + ExecutionStatus):
// CREATING/UPDATING/LOGIN_IN_PROGRESS/WAITING_USER_INPUT/UPDATED/
// OUTDATED/LOGIN_ERROR. Os literais antigos dos docs (READY/CREATED/...)
// ficam como alias defensivo.
export const MALVO_STATUS_TO_CONNECTION = Object.freeze({
  UPDATED: 'connected',
  OUTDATED: 'connected',
  SUCCESS: 'connected',
  PARTIAL_SUCCESS: 'connected',
  CREATING: 'pending',
  UPDATING: 'pending',
  LOGIN_IN_PROGRESS: 'pending',
  WAITING_USER_INPUT: 'error',
  LOGIN_ERROR: 'error',
  // aliases legados (docs.malvo.io)
  CREATED: 'pending',
  CONNECTING: 'pending',
  SYNCING: 'pending',
  READY: 'connected',
  ERROR: 'error',
  DISCONNECTED: 'disconnected'
});

export function mapMalvoItemStatus(status) {
  const providerStatus = String(status || '').trim().toUpperCase() || 'UNKNOWN';
  return {
    provider: MALVO_PROVIDER,
    providerStatus,
    connectionStatus: MALVO_STATUS_TO_CONNECTION[providerStatus] || 'pending'
  };
}

// Eventos de webhook da Malvo que carregam dados novos e pedem
// reprocesso. Nomes OFICIAIS com barra (FiredWebhookEventType do SDK);
// os nomes com ponto dos docs antigos nunca são emitidos.
export const MALVO_DATA_SYNC_EVENTS = new Set([
  'item/created',
  'item/updated',
  'item/login_succeeded',
  'transactions/created',
  'transactions/updated',
  'transactions/deleted'
]);

export function isMalvoDataSyncEvent(event) {
  if (MALVO_DATA_SYNC_EVENTS.has(event)) return true;
  // Tolerância: variantes com ponto ('transactions.created') normalizam.
  return MALVO_DATA_SYNC_EVENTS.has(String(event || '').replace(/\./g, '/'));
}

/** Extrai {event, itemId, eventId, status} de um payload de webhook Malvo. */
export function parseMalvoWebhookEvent(body = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const event = String(b.event || b.type || '').trim();
  const itemId = String(
    b.itemId || b.item?.id || b.data?.itemId || b.data?.item?.id || ''
  ).trim() || null;
  const eventId = String(b.eventId || b.id || '').trim() || null;
  const status = b.item?.status || b.data?.status || b.status || null;
  return {
    event,
    itemId,
    eventId,
    accountId: String(b.accountId || b.data?.accountId || '').trim() || null,
    clientUserId: String(b.clientUserId || b.data?.clientUserId || '').trim() || null,
    status,
    mappedStatus: status ? mapMalvoItemStatus(status) : null,
    isDataSync: isMalvoDataSyncEvent(event)
  };
}

/**
 * Valida o header Malvo-Signature: HMAC-SHA256 (hex) do corpo bruto com o
 * segredo HMAC da aplicação. Aceita os formatos `'<hex>'`, `'sha256=<hex>'`
 * e `'t=<ts>,v1=<hex>'` (neste último tenta o corpo puro e `'<ts>.<corpo>'`).
 * Comparação em tempo constante; qualquer divergência = inválido.
 */
export function verifyMalvoWebhookSignature(rawBody, signatureHeader, secret) {
  const key = String(secret || '').trim();
  if (!key) return { valid: false, configured: false, reason: 'missing_secret' };
  const header = String(signatureHeader || '').trim();
  if (!header) return { valid: false, configured: true, reason: 'missing_signature' };

  let candidate = header;
  let timestamp = null;
  if (header.includes('=')) {
    const parts = Object.fromEntries(
      header.split(',').map((p) => {
        const i = p.indexOf('=');
        return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
      })
    );
    candidate = parts.v1 || parts.sha256 || '';
    timestamp = parts.t || null;
  } else if (header.startsWith('sha256=')) {
    candidate = header.slice('sha256='.length);
  }
  if (!/^[0-9a-fA-F]{64}$/.test(candidate)) {
    return { valid: false, configured: true, reason: 'malformed_signature' };
  }

  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody ?? ''), 'utf8');
  const given = Buffer.from(candidate, 'hex');
  // Esquema oficial do SDK: HMAC sobre '<unix>.<corpo>' quando há `t=`.
  if (timestamp) {
    const sdkExpected = crypto.createHmac('sha256', key).update(`${timestamp}.`).update(body).digest();
    if (crypto.timingSafeEqual(sdkExpected, given)) {
      return { valid: true, configured: true };
    }
  }
  const expected = crypto.createHmac('sha256', key).update(body).digest();
  if (crypto.timingSafeEqual(expected, given)) {
    return { valid: true, configured: true };
  }
  return { valid: false, configured: true, reason: 'mismatch' };
}

function parseRetryAfterMs(res, nowMs) {
  const raw = res?.headers?.get?.('retry-after');
  if (!raw) return null;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, RETRY_AFTER_CAP_MS);
  const when = Date.parse(raw);
  if (!Number.isNaN(when)) return Math.max(0, Math.min(when - nowMs, RETRY_AFTER_CAP_MS));
  return null;
}

function timeoutSignal(timeoutMs) {
  if (typeof AbortSignal !== 'undefined' && AbortSignal.timeout) {
    return AbortSignal.timeout(timeoutMs);
  }
  return undefined;
}

function unwrapList(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.results)) return data.results;
  if (Array.isArray(data?.data)) return data.data;
  return [];
}

/**
 * Fábrica do cliente Malvo (fetch/agora/sono injetáveis para teste).
 * O singleton padrão é exportado nas funções abaixo, no padrão pluggy.js.
 */
export function createMalvoClient({
  fetchFn = (...args) => fetch(...args),
  env = process.env,
  now = () => Date.now(),
  sleep = (ms) => new Promise((r) => setTimeout(r, ms))
} = {}) {
  let cachedApiKey = null;
  let apiKeyExpiresAt = 0;
  let cachedClientId = null;

  async function rawFetch(path, init = {}, timeoutMs = 20000) {
    return fetchFn(`${getMalvoConfig(env).baseUrl}${path}`, {
      ...init,
      redirect: 'error',
      signal: init.signal || timeoutSignal(timeoutMs)
    });
  }

  async function getApiKey(forceRenew = false) {
    const cfg = getMalvoConfig(env);
    if (!cfg.clientId || !cfg.clientSecret) {
      throw new MalvoApiError('Credenciais Malvo não configuradas (MALVO_CLIENT_ID/MALVO_CLIENT_SECRET).', { code: 'MALVO_NOT_CONFIGURED' });
    }
    if (cachedClientId && cachedClientId !== cfg.clientId) {
      cachedApiKey = null;
      apiKeyExpiresAt = 0;
    }
    if (!forceRenew && cachedApiKey && now() < apiKeyExpiresAt) {
      return cachedApiKey;
    }
    const res = await rawFetch('/auth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId: cfg.clientId, clientSecret: cfg.clientSecret })
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new MalvoApiError(`Falha na autenticação Malvo (${res.status}).`, { status: res.status, code: 'MALVO_AUTH_FAILED' });
    }
    const data = await res.json().catch(() => ({}));
    const apiKey = data.apiKey || data.accessToken || data.token;
    if (!apiKey) {
      throw new MalvoApiError('Resposta de autenticação Malvo sem apiKey.', { code: 'MALVO_AUTH_EMPTY' });
    }
    const ttlMs = Number(data.expiresIn) > 0
      ? Number(data.expiresIn) * 1000
      : API_KEY_FALLBACK_TTL_MS;
    cachedApiKey = apiKey;
    cachedClientId = cfg.clientId;
    apiKeyExpiresAt = now() + Math.max(30 * 1000, ttlMs - API_KEY_EXPIRY_MARGIN_MS);
    return cachedApiKey;
  }

  // Núcleo de requisição autenticada: 401 renova a apiKey UMA vez;
  // 429 espera o Retry-After (teto 30s) e repete até MAX_429_ATTEMPTS.
  async function request(path, { method = 'GET', body } = {}) {
    let renewed = false;
    let attempts429 = 0;
    for (;;) {
      const apiKey = await getApiKey(renewed);
      const res = await rawFetch(path, {
        method,
        headers: {
          // Contrato do SDK oficial: a apiKey vai em X-API-KEY.
          // Authorization: Bearer NÃO é aceito pela API (401).
          'X-API-KEY': apiKey,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {})
      });
      if (res.status === 401 && !renewed) {
        renewed = true;
        cachedApiKey = null;
        apiKeyExpiresAt = 0;
        continue;
      }
      if (res.status === 429 && attempts429 < MAX_429_ATTEMPTS - 1) {
        attempts429 += 1;
        const wait = parseRetryAfterMs(res, now()) ?? Math.min(1000 * attempts429, RETRY_AFTER_CAP_MS);
        await sleep(wait);
        continue;
      }
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        let code = null;
        try {
          const parsed = JSON.parse(text);
          // Envelope de erro do SDK: { code, message, codeDescription }.
          code = parsed?.codeDescription || parsed?.code || parsed?.error || null;
        } catch { }
        throw new MalvoApiError(`Malvo ${method} ${path} falhou (${res.status}).`, { status: res.status, code });
      }
      if (res.status === 204) return null;
      const text = await res.text().catch(() => '');
      if (!text) return null;
      try { return JSON.parse(text); } catch { return text; }
    }
  }

  async function createConnectToken(userId, { itemId, webhookUrl } = {}) {
    const cfg = getMalvoConfig(env);
    // Payload no formato do SDK oficial (@malvo/server createConnectToken):
    // { itemId, options: { clientUserId, webhookUrl } } — as opções vão
    // ANINHADAS em `options`; itemId só no modo update.
    const payload = {
      options: {
        clientUserId: String(userId),
        webhookUrl: String(webhookUrl || cfg.webhookUrl)
      }
    };
    if (itemId) payload.itemId = String(itemId);
    const data = await request('/connect_token', { method: 'POST', body: payload });
    const token = data?.accessToken || data?.connectToken || data?.token;
    if (!token) {
      throw new MalvoApiError('Resposta Malvo sem connect token.', { code: 'MALVO_CONNECT_TOKEN_EMPTY' });
    }
    return token;
  }

  async function getItem(itemId) {
    const data = await request(`/items/${encodeURIComponent(itemId)}`);
    if (data && typeof data === 'object') {
      return { ...data, mappedStatus: mapMalvoItemStatus(data.status || data.executionStatus) };
    }
    return data;
  }

  // Envelope paginado por página (SDK PageResponse): caminha as páginas
  // até totalPages. Sem totalPages válido, devolve a primeira página.
  async function fetchAllPages(path) {
    const out = [];
    let page = 1;
    for (let guard = 0; guard < 1000; guard++) {
      const sep = path.includes('?') ? '&' : '?';
      const data = await request(`${path}${sep}page=${page}&pageSize=500`);
      const results = unwrapList(data);
      out.push(...results);
      const totalPages = Number(data?.totalPages);
      if (!results.length || !Number.isFinite(totalPages) || page >= totalPages) break;
      page += 1;
    }
    return out;
  }

  // Contas do item: GET /accounts?itemId= (NÃO /items/{id}/accounts).
  async function getAccounts(itemId) {
    return fetchAllPages(`/accounts?itemId=${encodeURIComponent(itemId)}`);
  }

  // `next` do envelope cursor é um fragmento de query-string
  // (ex.: '?accountId=...&after=...'); extrai o cursor `after`.
  function nextCursorAfter(next) {
    if (!next) return null;
    try {
      const qs = String(next).startsWith('?') ? String(next).slice(1) : String(next);
      return new URLSearchParams(qs).get('after') || null;
    } catch { return null; }
  }

  // Transações são POR CONTA: GET /v2/transactions?accountId= com
  // cursor, caminhando todas as páginas de cada conta do item.
  // Missão Malvo: com `fromDate` (YYYY-MM-DD), a leitura é incremental —
  // transações anteriores à data são descartadas e a paginação de uma
  // conta para quando a página inteira já é mais antiga que a janela
  // (a API devolve da mais nova para a mais antiga).
  async function getTransactions(itemId, { fromDate = null } = {}) {
    const accounts = await getAccounts(itemId);
    const out = [];
    for (const acc of accounts) {
      if (!acc?.id) continue;
      let after = null;
      for (let guard = 0; guard < 500; guard++) {
        const qs = new URLSearchParams({ accountId: String(acc.id) });
        if (after) qs.set('after', after);
        const data = await request(`/v2/transactions?${qs.toString()}`);
        const page = unwrapList(data);
        if (!fromDate) {
          out.push(...page);
        } else {
          let pageAllOlder = page.length > 0;
          for (const tx of page) {
            const txDate = String(tx?.date || '').slice(0, 10);
            if (!txDate || txDate >= fromDate) { out.push(tx); pageAllOlder = false; }
          }
          if (pageAllOlder) break;
        }
        after = nextCursorAfter(data?.next);
        if (!after) break;
      }
    }
    return out;
  }

  // Investimentos do item: GET /investments?itemId= paginado.
  async function getInvestments(itemId) {
    return fetchAllPages(`/investments?itemId=${encodeURIComponent(itemId)}`);
  }

  async function deleteItem(itemId) {
    try {
      await request(`/items/${encodeURIComponent(itemId)}`, { method: 'DELETE' });
      return true;
    } catch (err) {
      if (err instanceof MalvoApiError && err.status === 404) return true;
      throw err;
    }
  }

  return {
    getApiKey,
    createConnectToken,
    getItem,
    getAccounts,
    getTransactions,
    getInvestments,
    deleteItem,
    _resetAuthCache() { cachedApiKey = null; apiKeyExpiresAt = 0; cachedClientId = null; }
  };
}

const defaultClient = createMalvoClient();

export const getMalvoApiKey = (...args) => defaultClient.getApiKey(...args);
export const createMalvoConnectToken = (...args) => defaultClient.createConnectToken(...args);
export const getMalvoItem = (...args) => defaultClient.getItem(...args);
export const getMalvoAccounts = (...args) => defaultClient.getAccounts(...args);
export const getMalvoTransactions = (...args) => defaultClient.getTransactions(...args);
export const getMalvoInvestments = (...args) => defaultClient.getInvestments(...args);
export const deleteMalvoItem = (...args) => defaultClient.deleteItem(...args);
