// api/_lib/malvo.js
// Cliente server-side da Malvo (Open Finance) — SEGUNDO provedor do FiFlow.
//
// A Pluggy continua sendo o provedor padrão (system_configurations
// openfinance_provider = pluggy). A Malvo fica atrás de flag:
//   MALVO_ENABLED=true + MALVO_CLIENT_ID/MALVO_CLIENT_SECRET configurados.
// Sem a flag, NENHUMA chamada sai daqui (ver malvo-connect-token e o
// runbook docs/runbook-malvo.md).
//
// Contrato (docs.malvo.io):
// - POST /auth {clientId, clientSecret} -> {apiKey} (Bearer, ~2h de TTL)
// - POST /connect_token {clientUserId, webhookUrl, itemId?} -> {accessToken}
//   Token de uso único (~30 min) para abrir o Malvo Connect no navegador.
//   ATENÇÃO: o endpoint oficial é /connect_token (underscore), conforme o
//   SDK @malvo/server e os SDKs de Connect; '/connect-tokens' NÃO existe
//   na API e retorna 404 (bug corrigido em 2026-12-28).
// - GET /items/{id}, /items/{id}/accounts, /items/{id}/transactions,
//   /items/{id}/investments; DELETE /items/{id}.
// - Erros: 401 renova a apiKey UMA vez e repete; 429 respeita o header
//   Retry-After (com teto) antes de repetir.
// - Webhooks assinados com HMAC-SHA256 no header Malvo-Signature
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
  return {
    enabled: enabledFlag && Boolean(clientId && clientSecret),
    enabledFlag,
    configured: Boolean(clientId && clientSecret),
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
export const MALVO_STATUS_TO_CONNECTION = Object.freeze({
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

// Eventos de webhook da Malvo que carregam dados novos e pedem reprocesso.
export const MALVO_DATA_SYNC_EVENTS = new Set([
  'item.ready',
  'item.completed',
  'sync.completed',
  'transactions.created',
  'transactions.updated',
  'account.updated'
]);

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
    status,
    mappedStatus: status ? mapMalvoItemStatus(status) : null,
    isDataSync: MALVO_DATA_SYNC_EVENTS.has(event)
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
  const expected = crypto.createHmac('sha256', key).update(body).digest();
  const given = Buffer.from(candidate, 'hex');
  if (crypto.timingSafeEqual(expected, given)) {
    return { valid: true, configured: true };
  }
  if (timestamp) {
    const alt = crypto.createHmac('sha256', key).update(`${timestamp}.`).update(body).digest();
    if (crypto.timingSafeEqual(alt, given)) {
      return { valid: true, configured: true };
    }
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
          Authorization: `Bearer ${apiKey}`,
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
        try { code = JSON.parse(text)?.code || JSON.parse(text)?.error || null; } catch { }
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
    // { clientUserId, webhookUrl } e itemId no modo update.
    const payload = {
      clientUserId: String(userId),
      webhookUrl: String(webhookUrl || cfg.webhookUrl)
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
      return { ...data, mappedStatus: mapMalvoItemStatus(data.status) };
    }
    return data;
  }

  async function getAccounts(itemId) {
    return unwrapList(await request(`/items/${encodeURIComponent(itemId)}/accounts`));
  }

  async function getTransactions(itemId) {
    return unwrapList(await request(`/items/${encodeURIComponent(itemId)}/transactions`));
  }

  async function getInvestments(itemId) {
    return unwrapList(await request(`/items/${encodeURIComponent(itemId)}/investments`));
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
