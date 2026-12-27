// Gate 0 — segurança/comercial.
// Helpers puros compartilhados pelas rotas serverless. Nenhum campo de
// servidor pode ser criado/alterado pelo payload do cliente e nenhum
// segredo bruto pode voltar em resposta de sync/store.

import { createHash, timingSafeEqual } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { request as httpsRequest } from 'node:https';

export const SERVER_OWNED_STORE_FIELDS = Object.freeze([
  'subscription',
  'billing',
  'usage',
  'byokConfig',
  'referralWallet',
  'referrals',
  'securitySettings',
  'operationSnapshots',
  'copilotActions',
  'copilotAudit',
  'copilotPreferences',
  'aiCategoryCache',
  'aiCategorizationQueue',
  '_entitlements',
  '_user',
  '_connections',
  '_systemStatus',
  '_dbSubscription',
  '_dbActiveGrant',
  'aiConfig',
  'credentials',
  'mcpConfig',
  'apiKeys',
  'systemConfig'
]);

const SECRET_KEYS = new Set([
  'apikey',
  'api_key',
  'clientsecret',
  'client_secret',
  'twofactorsecret',
  'pendingsecret',
  'totpsecret',
  'backupcodes',
  'recoverycodes',
  'accesstoken',
  'refreshtoken',
  'password',
  'senha'
]);

function clone(value) {
  if (!value || typeof value !== 'object') return value;
  return typeof structuredClone === 'function'
    ? structuredClone(value)
    : JSON.parse(JSON.stringify(value));
}

function stripSecretKeys(value, seen = new WeakSet()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    for (const item of value) stripSecretKeys(item, seen);
    return value;
  }
  for (const key of Object.keys(value)) {
    if (SECRET_KEYS.has(key.toLowerCase())) delete value[key];
    else stripSecretKeys(value[key], seen);
  }
  return value;
}

export function sanitizeByokConfigForClient(cfg) {
  if (!cfg || typeof cfg !== 'object') {
    return { enabled: false, provider: 'openai', model: 'gpt-4o-mini', baseUrl: '', hasKey: false };
  }
  const key = String(cfg.apiKey || '').trim();
  return {
    enabled: Boolean(cfg.enabled),
    provider: String(cfg.provider || 'openai').toLowerCase(),
    model: String(cfg.model || ''),
    baseUrl: String(cfg.baseUrl || ''),
    hasKey: Boolean(key),
    maskedKey: key ? `${key.slice(0, 4)}••••${key.slice(-4)}` : ''
  };
}

export function sanitizeSecuritySettingsForClient(settings) {
  return {
    twoFactorEnabled: Boolean(settings?.twoFactorEnabled),
    twoFactorEnabledAt: settings?.twoFactorEnabledAt || null,
    backupCodesCount: Number(settings?.backupCodesCount) || 0
  };
}

/** Cópia segura para qualquer resposta HTTP que devolva a store. */
export function sanitizeStoreForClient(store) {
  if (!store || typeof store !== 'object') return store;
  const clean = stripSecretKeys(clone(store));
  for (const field of ['aiConfig', 'credentials', 'mcpConfig', 'apiKeys', 'systemConfig', '_dbSubscription', '_dbActiveGrant']) {
    delete clean[field];
  }
  clean.byokConfig = sanitizeByokConfigForClient(store.byokConfig);
  clean.securitySettings = sanitizeSecuritySettingsForClient(store.securitySettings);
  return clean;
}

/**
 * Campos de servidor são autoritativos: o valor do cliente é descartado
 * sempre (inclusive quando presente), e só a cópia anterior do servidor
 * sobrevive. Usuário novo não consegue nascer com plano/cota/carteira.
 */
export function preserveServerOwnedStoreFields(normalized, previousStore) {
  if (!normalized || typeof normalized !== 'object') return normalized;
  for (const field of SERVER_OWNED_STORE_FIELDS) {
    if (previousStore && Object.prototype.hasOwnProperty.call(previousStore, field)) {
      normalized[field] = clone(previousStore[field]);
    } else {
      delete normalized[field];
    }
  }
  return normalized;
}

function digest(value) {
  return createHash('sha256').update(String(value || '')).digest();
}

/** Cron só com CRON_SECRET exato no Bearer; x-vercel-cron sozinho não prova nada. */
export function isCronAuthorized(req, env = process.env) {
  const secret = String(env?.CRON_SECRET || '').trim();
  if (!secret) return false;
  const header = String(req?.headers?.authorization || req?.headers?.Authorization || '').trim();
  if (!header.startsWith('Bearer ')) return false;
  const presented = header.slice(7).trim();
  return Boolean(presented) && timingSafeEqual(digest(presented), digest(secret));
}

export function isPrivateOrReservedIp(ip) {
  const value = String(ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!value) return true;
  if (value.includes(':')) {
    if (value === '::' || value === '::1') return true;
    if (value.startsWith('fe8') || value.startsWith('fe9') || value.startsWith('fea') || value.startsWith('feb')) return true;
    if (value.startsWith('fc') || value.startsWith('fd') || value.startsWith('ff')) return true;
    if (value.startsWith('::ffff:')) return isPrivateOrReservedIp(value.slice(7));
    if (value.startsWith('2001:db8:') || value.startsWith('2001:10:')) return true;
    return false;
  }
  const parts = value.split('.');
  if (parts.length !== 4 || parts.some((p) => !/^\d+$/.test(p) || Number(p) > 255)) return true;
  const [a, b] = parts.map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && (b === 0 || b === 88 || b === 168))
    || (a === 198 && (b === 18 || b === 19 || b === 51))
    || (a === 203 && b === 0);
}

function isIpLiteral(hostname) {
  return /^\d+\.\d+\.\d+\.\d+$/.test(hostname) || hostname.includes(':');
}

/**
 * URL externa configurável pelo usuário: somente HTTPS, domínio público
 * nomeado, sem credenciais/query/fragmento e sem IP literal. Isso fecha
 * localhost, metadata cloud e rede privada no cadastro e no uso.
 */
export function validatePublicHttpsUrl(value, { allowedPorts = ['', '443', '8443', '11434'] } = {}) {
  const raw = String(value || '').trim();
  if (!raw) return { ok: false, error: 'Informe uma URL HTTPS pública.' };
  let url;
  try { url = new URL(raw); } catch { return { ok: false, error: 'URL inválida.' }; }
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
  if (url.protocol !== 'https:') return { ok: false, error: 'A URL precisa usar HTTPS.' };
  if (url.username || url.password) return { ok: false, error: 'A URL não pode conter usuário ou senha.' };
  if (url.search || url.hash) return { ok: false, error: 'A URL não pode conter query string ou fragmento.' };
  if (!allowedPorts.includes(url.port)) return { ok: false, error: 'Porta não permitida para endpoint externo.' };
  if (isIpLiteral(hostname)) return { ok: false, error: 'Use um domínio público; IP literal não é permitido.' };
  if (!hostname.includes('.') || hostname === 'localhost'
    || /\.(local|internal|intranet|home|lan|corp)$/.test(hostname)
    || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(hostname)
    || hostname.split('.').some((label) => !label || label.startsWith('-') || label.endsWith('-'))) {
    return { ok: false, error: 'Use um domínio público válido.' };
  }
  url.hostname = hostname;
  url.pathname = url.pathname.replace(/\/+$/, '');
  return { ok: true, url: url.toString().replace(/\/$/, ''), hostname };
}

export function validateByokBaseUrl(provider, value) {
  const normalizedProvider = String(provider || '').toLowerCase().trim();
  const raw = String(value || '').trim();
  if (normalizedProvider !== 'ollama') {
    return raw
      ? { ok: false, error: 'Base URL personalizada só é permitida para Ollama; os demais provedores usam endpoint oficial.' }
      : { ok: true, url: '' };
  }
  const checked = validatePublicHttpsUrl(raw);
  return checked.ok
    ? checked
    : { ok: false, error: `Ollama precisa de endpoint HTTPS público (túnel ou servidor seu), nunca localhost/rede privada a partir da nuvem. ${checked.error}` };
}

/** Segunda barreira no uso: domínio que resolve para IP privado é recusado. */
export async function assertPublicHttpsUrlResolvesPublic(value, lookupFn = lookup) {
  const checked = validatePublicHttpsUrl(value);
  if (!checked.ok) return checked;
  try {
    const rows = await lookupFn(checked.hostname, { all: true, verbatim: true });
    const addresses = Array.isArray(rows) ? rows : [rows];
    if (!addresses.length || addresses.some((row) => isPrivateOrReservedIp(row?.address))) {
      return { ok: false, error: 'O domínio do endpoint resolve para endereço privado/reservado.' };
    }
  } catch {
    return { ok: false, error: 'Não foi possível validar o domínio do endpoint.' };
  }
  return checked;
}

function defaultPinnedTransport({ ip, hostname, port, path, method, headers, body }) {
  return new Promise((resolve, reject) => {
    const req = httpsRequest({
      hostname: ip, port, path, method,
      headers: { ...headers, Host: port && port !== 443 ? `${hostname}:${port}` : hostname },
      servername: hostname, timeout: 15000,
    }, (resp) => {
      const chunks = [];
      resp.on('data', (c) => chunks.push(c));
      resp.on('end', () => resolve({ status: resp.statusCode || 0, headers: resp.headers || {}, bodyText: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(new Error('Tempo limite do endpoint externo excedido')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

/**
 * Fetch HTTPS com IP pinado (anti DNS-rebinding/TOCTOU): resolve o host,
 * recusa se QUALQUER endereço for privado/reservado e conecta diretamente
 * no IP público validado (SNI/Host = hostname original). Redirect NÃO é
 * seguido: 3xx volta como resposta para o chamador decidir (e recusar).
 */
export async function fetchPublicHttpsPinned(value, { method = 'GET', headers = {}, body = null, lookupFn = lookup, transportFn = defaultPinnedTransport } = {}) {
  const checked = validatePublicHttpsUrl(value);
  if (!checked.ok) return { ok: false, status: 0, error: checked.error, json: async () => ({}), text: async () => '' };
  let url;
  try { url = new URL(checked.url); } catch { return { ok: false, status: 0, error: 'URL inválida.', json: async () => ({}), text: async () => '' }; }
  let rows;
  try { rows = await lookupFn(checked.hostname, { all: true, verbatim: true }); } catch {
    return { ok: false, status: 0, error: 'Não foi possível validar o domínio do endpoint.', json: async () => ({}), text: async () => '' };
  }
  const addresses = (Array.isArray(rows) ? rows : [rows]).map((r) => r?.address).filter(Boolean);
  if (!addresses.length || addresses.some((ip) => isPrivateOrReservedIp(ip))) {
    return { ok: false, status: 0, error: 'O domínio do endpoint resolve para endereço privado/reservado.', json: async () => ({}), text: async () => '' };
  }
  const ip = addresses[0];
  const port = url.port ? Number(url.port) : 443;
  const path = `${url.pathname || '/'}${url.search || ''}`;
  const out = await transportFn({ ip, hostname: checked.hostname, port, path, method, headers, body });
  const bodyText = String(out?.bodyText ?? '');
  return {
    ok: Number(out?.status) >= 200 && Number(out?.status) < 300,
    status: Number(out?.status) || 0,
    headers: out?.headers || {},
    pinnedIp: ip,
    text: async () => bodyText,
    json: async () => JSON.parse(bodyText),
  };
}

export const SERVER_ONLY_PLAN_ACTIONS = new Set([
  'set_plan',
  'referral_register',
  'referral_settle',
  'referral_cancel'
]);
