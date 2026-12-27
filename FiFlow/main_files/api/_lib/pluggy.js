// api/lib/pluggy.js
// Cliente oficial Open Finance para FiFlow (credenciais isoladas em public.system_configurations no banco de dados)

import { getSystemConfig } from './supabase.js';
import { OPEN_FINANCE_BR_CATALOG } from './openfinance-catalog.js';

const PLUGGY_OFFICIAL_BASE_URL = 'https://api.pluggy.ai';
function resolvePluggyBaseUrl(value) {
  // Credenciais Pluggy só vão ao host oficial; config adulterada não vira SSRF/exfiltração.
  try {
    const url = new URL(String(value || PLUGGY_OFFICIAL_BASE_URL));
    return url.protocol === 'https:' && url.hostname === 'api.pluggy.ai' && !url.port && !url.username && !url.password
      ? PLUGGY_OFFICIAL_BASE_URL
      : PLUGGY_OFFICIAL_BASE_URL;
  } catch { return PLUGGY_OFFICIAL_BASE_URL; }
}
let PLUGGY_BASE_URL = resolvePluggyBaseUrl(process.env.PLUGGY_BASE_URL);

let cachedApiKey = null;
let apiKeyExpiresAt = 0;
let cachedClientId = null;
let cachedConnectors = null;
let connectorsExpiresAt = 0;
let cachedCapabilities = null;

// Perf/robustez: TODA chamada Pluggy com AbortSignal.timeout — sem isso uma
// conexão travada segura a function até o maxDuration (p95 de segundos).
function pluggyFetch(url, init = {}, timeoutMs = 15000) {
  const signal = init.signal || (typeof AbortSignal !== 'undefined' && AbortSignal.timeout
    ? AbortSignal.timeout(timeoutMs)
    : undefined);
  return fetch(url, { ...init, redirect: 'error', signal });
}
let capabilitiesExpiresAt = 0;

const FEATURED_CONNECTOR_PRIORITY = new Map([
  [608, 1],  // Santander
  [601, 2],  // Itaú
  [612, 3],  // Nubank
  [603, 4],  // Bradesco
  [611, 5],  // Banco do Brasil
  [619, 6],  // Caixa Econômica Federal
  [823, 7],  // Inter
  [651, 8],  // PicPay
  [626, 9],  // C6 Bank
  [675, 10], // BTG Pactual
  [602, 11], // XP Banking
  [606, 12], // Mercado Pago
  [661, 13], // Sicredi
  [658, 14]  // Sicoob
]);

const BRAND_COLOR_OVERRIDES = {
  626: '#1A1A1A', // C6 Bank (evita amarelo claro sem contraste no texto branco)
  608: '#EC0000', // Santander
  601: '#EC7000', // Itaú
  612: '#820AD1', // Nubank
  651: '#11C76F'  // PicPay
};

/**
 * Obtém ou renova a API Key de autenticação do provedor Open Finance a partir do banco (system_configurations)
 */
export async function getPluggyApiKey() {
  const now = Date.now();
  const dbProviderConfig = await getSystemConfig('openfinance_provider');
  const clientId = process.env.PLUGGY_CLIENT_ID || dbProviderConfig?.clientId || '';
  const clientSecret = process.env.PLUGGY_CLIENT_SECRET || dbProviderConfig?.clientSecret || '';
  if (dbProviderConfig?.baseUrl) {
    PLUGGY_BASE_URL = resolvePluggyBaseUrl(dbProviderConfig.baseUrl);
  }

  if (cachedClientId && cachedClientId !== clientId) {
    cachedApiKey = null;
    apiKeyExpiresAt = 0;
    cachedConnectors = null;
    connectorsExpiresAt = 0;
    cachedCapabilities = null;
    capabilitiesExpiresAt = 0;
  }

  if (cachedApiKey && now < apiKeyExpiresAt) {
    return cachedApiKey;
  }

  if (!clientId || !clientSecret) {
    throw new Error('Credenciais do provedor Open Finance não encontradas em system_configurations.');
  }

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await pluggyFetch(`${PLUGGY_BASE_URL}/auth`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId,
          clientSecret
        })
      });

      if (res.ok) {
        const data = await res.json();
        cachedApiKey = data.apiKey;
        cachedClientId = clientId;
        apiKeyExpiresAt = now + 45 * 60 * 1000;
        return cachedApiKey;
      }

      if (res.status >= 500 && attempt < 3) {
        await new Promise(r => setTimeout(r, attempt * 600));
        continue;
      }

      const errorText = await res.text();
      throw new Error(`Falha na autenticação Pluggy (${res.status}): ${errorText}`);
    } catch (err) {
      if (attempt < 3) {
        await new Promise(r => setTimeout(r, attempt * 600));
        continue;
      }
      throw err;
    }
  }
}

/**
 * Cria o Connect Token para o widget Pluggy Connect embutido (suporta novo item ou reconexão via itemId)
 */
export async function createConnectToken(clientUserIdOrOptions) {
  const apiKey = await getPluggyApiKey();
  const opts = (clientUserIdOrOptions && typeof clientUserIdOrOptions === 'object')
    ? clientUserIdOrOptions
    : { clientUserId: clientUserIdOrOptions };

  const payload = {};
  if (opts.itemId) {
    payload.itemId = String(opts.itemId);
  }
  const optionsObj = {};
  if (opts.clientUserId) optionsObj.clientUserId = String(opts.clientUserId);
  if (opts.webhookUrl) optionsObj.webhookUrl = String(opts.webhookUrl);
  if (opts.oauthRedirectUri) optionsObj.oauthRedirectUri = String(opts.oauthRedirectUri);
  if (Object.keys(optionsObj).length > 0) {
    payload.options = optionsObj;
    if (optionsObj.clientUserId) payload.clientUserId = optionsObj.clientUserId;
  }

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await pluggyFetch(`${PLUGGY_BASE_URL}/connect_token`, {
        method: 'POST',
        headers: {
          'X-API-KEY': apiKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        const data = await res.json();
        return data.accessToken;
      }

      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        await new Promise(r => setTimeout(r, attempt * 600));
        continue;
      }

      const errorText = await res.text();
      throw new Error(`Falha ao criar connect_token (${res.status}): ${errorText}`);
    } catch (err) {
      if (attempt < 3) {
        await new Promise(r => setTimeout(r, attempt * 600));
        continue;
      }
      throw err;
    }
  }
}

async function fetchPluggyWithRetry(url, init = {}, maxAttempts = 3) {
  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await pluggyFetch(url, init, 15000);
      if (res.ok || (res.status < 500 && res.status !== 429)) {
        return res;
      }
      if (attempt < maxAttempts) {
        await new Promise(r => setTimeout(r, attempt * 600));
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts) {
        await new Promise(r => setTimeout(r, attempt * 600));
        continue;
      }
    }
  }
  throw lastError || new Error('Falha de comunicação com o provedor Open Finance.');
}

/**
 * Busca detalhes de uma conexão (Item)
 */
export async function getItem(itemId) {
  const apiKey = await getPluggyApiKey();
  const res = await fetchPluggyWithRetry(`${PLUGGY_BASE_URL}/items/${encodeURIComponent(itemId)}`, {
    headers: { 'X-API-KEY': apiKey }
  });

  if (!res.ok) {
    const errorText = await res.text();
    throw new Error(`Falha ao obter item ${itemId} (${res.status}): ${errorText}`);
  }

  return await res.json();
}

/**
 * Solicita atualização/sincronização de um Item junto ao banco
 */
export async function syncItem(itemId) {
  const apiKey = await getPluggyApiKey();
  const res = await fetchPluggyWithRetry(`${PLUGGY_BASE_URL}/items/${encodeURIComponent(itemId)}`, {
    method: 'PATCH',
    headers: {
      'X-API-KEY': apiKey,
      'Content-Type': 'application/json'
    }
  });

  if (!res.ok) {
    const errorText = await res.text();
    throw new Error(`Falha ao sincronizar item ${itemId} (${res.status}): ${errorText}`);
  }

  return await res.json();
}

/**
 * Desconecta e exclui o Item na Pluggy
 */
export async function deleteItem(itemId) {
  const apiKey = await getPluggyApiKey();
  const res = await fetchPluggyWithRetry(`${PLUGGY_BASE_URL}/items/${encodeURIComponent(itemId)}`, {
    method: 'DELETE',
    headers: { 'X-API-KEY': apiKey }
  });

  if (!res.ok && res.status !== 404) {
    const errorText = await res.text();
    throw new Error(`Falha ao deletar item ${itemId} (${res.status}): ${errorText}`);
  }

  return true;
}

/**
 * Lista todas as contas de um Item
 */
export async function getAccounts(itemId) {
  const apiKey = await getPluggyApiKey();
  const res = await fetchPluggyWithRetry(`${PLUGGY_BASE_URL}/accounts?itemId=${encodeURIComponent(itemId)}`, {
    headers: { 'X-API-KEY': apiKey }
  });

  if (!res.ok) {
    const errorText = await res.text();
    throw new Error(`Falha ao buscar contas do item ${itemId} (${res.status}): ${errorText}`);
  }

  const data = await res.json();
  return data.results || [];
}

/**
 * Lista investimentos de um Item na Pluggy (best-effort)
 */
export async function getInvestments(itemId) {
  if (!itemId) return [];
  try {
    const apiKey = await getPluggyApiKey();
    const res = await fetchPluggyWithRetry(`${PLUGGY_BASE_URL}/investments?itemId=${encodeURIComponent(itemId)}`, {
      headers: { 'X-API-KEY': apiKey }
    });
    if (!res.ok) return [];
    const data = await res.json();
    return Array.isArray(data.results) ? data.results : [];
  } catch {
    return [];
  }
}

/**
 * Busca todas as faturas oficiais (/bills) de um cartão de crédito na Pluggy (best-effort)
 */
export async function getCreditCardBills(accountId) {
  if (!accountId) return [];
  try {
    const apiKey = await getPluggyApiKey();
    const allBills = [];
    let page = 1;
    let totalPages = 1;

    while (page <= totalPages && page <= 10) {
      const res = await pluggyFetch(
        `${PLUGGY_BASE_URL}/bills?accountId=${encodeURIComponent(accountId)}&page=${page}&pageSize=100`,
        { headers: { 'X-API-KEY': apiKey } }, 15000
      );
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        console.warn(`[Pluggy API] Aviso ao buscar faturas de ${accountId}: HTTP ${res.status} ${errBody}`);
        break;
      }
      const data = await res.json();
      if (Array.isArray(data.results)) {
        allBills.push(...data.results);
      }
      totalPages = Math.max(1, Number(data.totalPages) || 1);
      page += 1;
    }

    return allBills;
  } catch (err) {
    console.warn(`[Pluggy API] Falha ao buscar faturas de ${accountId}:`, err.message);
    return [];
  }
}

/**
 * Busca dados de identidade do titular de um Item Open Finance (documento CPF/CNPJ verificado pela instituição).
 * Best-effort: nunca interrompe o fluxo caso a instituição não retorne /identity.
 */
export async function getItemIdentity(itemId) {
  try {
    const apiKey = await getPluggyApiKey();
    const res = await pluggyFetch(`${PLUGGY_BASE_URL}/identity?itemId=${encodeURIComponent(itemId)}`, {
      headers: { 'X-API-KEY': apiKey }
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Busca todas as transações de uma conta via paginação de cursor (/v2/transactions)
 */
export async function getAllTransactions(accountId, options = {}) {
  const apiKey = await getPluggyApiKey();
  let allTransactions = [];
  // Nota: /v2/transactions usa paginação por cursor ordenada por data decrescente e rejeita pageSize/from/to (HTTP 400)
  let nextUrl = `/v2/transactions?accountId=${encodeURIComponent(accountId)}`;
  const stopBeforeDate = options.stopBeforeDate ? String(options.stopBeforeDate).slice(0, 10) : null;

  let safetyLimit = 50; // até ~25.000 transações por conta (páginas de até 500)
  while (nextUrl && safetyLimit > 0) {
    safetyLimit--;
    const fullUrl = nextUrl.startsWith('http') ? nextUrl : `${PLUGGY_BASE_URL}${nextUrl}`;
    const res = await pluggyFetch(fullUrl, {
      headers: { 'X-API-KEY': apiKey }
    }, 20000);

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.warn(`[Pluggy API] Aviso ao buscar transações de ${accountId}: HTTP ${res.status} ${errBody}`);
      break;
    }

    const data = await res.json();
    const results = data.results || [];
    allTransactions = allTransactions.concat(results);

    // Early exit incremental: /v2/transactions vem ordenado por data decrescente
    if (stopBeforeDate && results.length > 0) {
      const lastDate = String(results[results.length - 1]?.date || '').slice(0, 10);
      if (lastDate && lastDate < stopBeforeDate) {
        break;
      }
    }

    // Próxima página pelo cursor 'next'
    if (data.next) {
      nextUrl = data.next.startsWith('http') || data.next.startsWith('/')
        ? data.next
        : `/v2/transactions${data.next.startsWith('?') ? '' : '?'}${data.next}`;
    } else {
      nextUrl = null;
    }
  }

  return allTransactions;
}

/**
 * Lista todas as instituições brasileiras Open Finance formatadas para a Popup Nativa FiFlow
 */
export async function listOpenFinanceConnectors() {
  const now = Date.now();
  if (cachedConnectors && now < connectorsExpiresAt) {
    return cachedConnectors;
  }

  let raw = [];
  try {
    const apiKey = await getPluggyApiKey();
    const res = await pluggyFetch(`${PLUGGY_BASE_URL}/connectors?countries=BR`, {
      headers: { 'X-API-KEY': apiKey }
    });
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data.results)) {
        raw = data.results;
      }
    }
  } catch (err) {
    console.warn('Fallback para catálogo Open Finance Brasil:', err.message);
  }

  // Filtrar instituições brasileiras regulamentadas Open Finance (sem sandbox nem conectores legados duplicados)
  let sourceList = raw.filter(c => c && !c.isSandbox && c.isOpenFinance && c.id !== 200);
  if (sourceList.length < 10 && Array.isArray(OPEN_FINANCE_BR_CATALOG)) {
    sourceList = OPEN_FINANCE_BR_CATALOG;
  }

  const filtered = sourceList
    .map(c => {
      const cleanHex = String(c.primaryColor || '').replace(/^#+/, '');
      const color = BRAND_COLOR_OVERRIDES[c.id] || (/^[0-9A-Fa-f]{6}$/.test(cleanHex) ? `#${cleanHex}` : '#0C4F41');
      const priority = FEATURED_CONNECTOR_PRIORITY.get(c.id) || 999;
      return {
        id: c.id,
        name: String(c.name || '').replace(/^BTGPactual\b/, 'BTG Pactual'),
        type: c.type || 'PERSONAL_BANK',
        isOpenFinance: c.isOpenFinance !== false,
        primaryColor: color,
        imageUrl: c.imageUrl || null,
        featured: priority < 999,
        priority,
        healthStatus: c.health?.status || c.health || 'ONLINE',
        credentials: (c.credentials || []).map(cr => ({
          name: cr.name,
          label: cr.label || cr.name.toUpperCase(),
          type: cr.type || 'text',
          placeholder: cr.placeholder || '',
          optional: Boolean(cr.optional)
        }))
      };
    })
    .sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name, 'pt-BR'));

  cachedConnectors = filtered;
  connectorsExpiresAt = now + 30 * 60 * 1000;
  return filtered;
}

/**
 * Detecta se a conta Pluggy atual permite criação direta via API ou apenas Connect Widget / Hub MeuPluggy
 */
export async function getPluggyConnectionCapabilities() {
  const now = Date.now();
  if (cachedCapabilities && now < capabilitiesExpiresAt) {
    return cachedCapabilities;
  }

  try {
    const connectToken = await createConnectToken('capability-probe');
    const res = await pluggyFetch(`${PLUGGY_BASE_URL}/connectors?countries=BR`, {
      headers: { 'X-API-KEY': connectToken }
    });
    if (res.ok) {
      const data = await res.json();
      const results = Array.isArray(data?.results) ? data.results : [];
      const ids = results.map((c) => Number(c.id)).filter(Boolean);
      const hasDirectOpenFinance = results.some((c) => c && c.id !== 200 && !c.isSandbox);
      const hubConnectorOnly = ids.length > 0 && !hasDirectOpenFinance && ids.includes(200);
      const caps = {
        widgetOnly: hubConnectorOnly,
        hubConnectorOnly,
        allowedWidgetConnectorIds: ids
      };
      cachedCapabilities = caps;
      capabilitiesExpiresAt = Date.now() + 30 * 60 * 1000;
      return caps;
    }
  } catch (err) {
    console.warn('[Pluggy Capabilities] Aviso ao inspecionar conectores do widget:', err.message);
  }

  return {
    widgetOnly: false,
    hubConnectorOnly: false,
    allowedWidgetConnectorIds: null
  };
}

/**
 * Extrai e normaliza URL OAuth, QR Code ou campo MFA/Token de um Item Pluggy
 */
export function extractItemAuthAction(item) {
  if (!item || typeof item !== 'object') {
    return { status: 'UNKNOWN', executionStatus: 'UNKNOWN', oauthUrl: null, qrCodeData: null, mfaParameter: null, errorMessage: null };
  }

  let oauthUrl = null;
  let qrCodeData = null;
  let mfaParameter = null;

  if (item.parameter) {
    if (item.parameter.type === 'oauth' && item.parameter.data) {
      oauthUrl = item.parameter.data;
    } else if (item.parameter.name) {
      mfaParameter = {
        name: item.parameter.name,
        label: item.parameter.label || 'Código de verificação',
        instructions: item.parameter.instructions || 'Informe o código solicitado pela sua instituição.',
        type: item.parameter.type || 'text'
      };
    }
  }

  if (item.userAction) {
    const ua = item.userAction;
    const actionUrl = ua.url || ua.attributes?.url || (typeof ua.value === 'string' && /^https?:\/\//i.test(ua.value) ? ua.value : null);
    if (actionUrl && !oauthUrl) oauthUrl = actionUrl;
    if (ua.qrCodeData || ua.attributes?.qrCode) {
      qrCodeData = ua.qrCodeData || ua.attributes?.qrCode;
    }
  }

  const errorMessage = item.error?.message || item.statusDetail?.description || null;

  return {
    status: item.status || 'UPDATING',
    executionStatus: item.executionStatus || 'CREATED',
    oauthUrl,
    qrCodeData,
    mfaParameter,
    errorMessage
  };
}

function isWidgetOnlyErrorMessage(msg) {
  return /connect widget|free subscription|widget only/i.test(String(msg || ''));
}

async function parsePluggyError(res) {
  const rawErr = await res.text().catch(() => '');
  let errJson = {};
  try {
    errJson = JSON.parse(rawErr);
  } catch {}
  const combined = `${errJson.codeDescription || ''} ${errJson.message || ''} ${rawErr || ''}`.trim();
  return { rawErr, errJson, combined };
}

function buildWidgetRequiredError() {
  cachedCapabilities = { ...(cachedCapabilities || {}), widgetOnly: true };
  capabilitiesExpiresAt = Date.now() + 30 * 60 * 1000;
  const widgetErr = new Error('Esta conta Pluggy realiza novas conexões exclusivamente pela janela oficial Pluggy Connect.');
  widgetErr.code = 'PLUGGY_WIDGET_REQUIRED';
  return widgetErr;
}

/**
 * Cria uma nova conexão Open Finance via Direct API (POST /items)
 * Suporta automaticamente os 227 conectores diretos em Produção e fallback transparente ao hub OAuth (200) em chaves Trial
 */
export async function createCustomConnectItem({ connectorId, parameters = {}, clientUserId, oauthRedirectUri }) {
  const apiKey = await getPluggyApiKey();
  const targetConnectorId = Number(connectorId) || 200;

  const baseBody = {
    connectorId: targetConnectorId,
    parameters: parameters || {},
    ...(clientUserId ? { clientUserId: String(clientUserId) } : {}),
    ...(oauthRedirectUri ? { oauthRedirectUri: String(oauthRedirectUri) } : {})
  };

  let createRes = await pluggyFetch(`${PLUGGY_BASE_URL}/items`, {
    method: 'POST',
    headers: {
      'X-API-KEY': apiKey,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(baseBody)
  });

  let usedHubConnector = targetConnectorId === 200;

  if (!createRes.ok) {
    const { errJson, combined: errMsg } = await parsePluggyError(createRes);

    if (isWidgetOnlyErrorMessage(errMsg)) {
      throw buildWidgetRequiredError();
    }

    if (targetConnectorId !== 200 && createRes.status === 400 && /TRIAL_CLIENT_ITEM_CREATE_NOT_ALLOWED|Trial clients/i.test(errMsg)) {
      usedHubConnector = true;
      createRes = await pluggyFetch(`${PLUGGY_BASE_URL}/items`, {
        method: 'POST',
        headers: {
          'X-API-KEY': apiKey,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          connectorId: 200,
          parameters: {},
          ...(clientUserId ? { clientUserId: String(clientUserId) } : {}),
          ...(oauthRedirectUri ? { oauthRedirectUri: String(oauthRedirectUri) } : {})
        })
      });

      if (!createRes.ok) {
        const { rawErr: retryRawErr, errJson: retryJson, combined: retryMsg } = await parsePluggyError(createRes);
        if (isWidgetOnlyErrorMessage(retryMsg)) {
          throw buildWidgetRequiredError();
        }
        throw new Error(retryJson.message || `Falha ao iniciar autorização Open Finance (${createRes.status}): ${retryRawErr}`);
      }
    } else {
      throw new Error(errJson.message || `Não foi possível iniciar conexão com a instituição (${createRes.status}).`);
    }
  }

  let item = await createRes.json();

  // Aguarda brevemente (até ~3.2s) para que o motor gere a URL OAuth imediatamente na primeira resposta
  for (let attempt = 0; attempt < 5; attempt++) {
    const action = extractItemAuthAction(item);
    if (action.oauthUrl || action.mfaParameter || item.status === 'UPDATED' || item.status === 'LOGIN_ERROR' || item.status === 'ERROR') {
      break;
    }
    await new Promise(r => setTimeout(r, 650));
    try {
      item = await getItem(item.id);
    } catch {
      break;
    }
  }

  return { item, usedHubConnector };
}

/**
 * Envia parâmetro adicional (MFA / Token / OTP) para um Item em WAITING_USER_INPUT
 */
export async function submitItemParameter(itemId, parameters = {}) {
  const apiKey = await getPluggyApiKey();
  const res = await pluggyFetch(`${PLUGGY_BASE_URL}/items/${encodeURIComponent(itemId)}`, {
    method: 'PATCH',
    headers: {
      'X-API-KEY': apiKey,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ parameters })
  });

  if (!res.ok) {
    const errJson = await res.json().catch(() => ({}));
    throw new Error(errJson.message || `Falha ao validar código (${res.status}).`);
  }

  return await res.json();
}
