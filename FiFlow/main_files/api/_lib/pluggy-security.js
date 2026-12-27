// api/_lib/pluggy-security.js
// Camada centralizada de segurança bancária, isolamento multiusuário (IDOR), CORS restrito,
// controle de concorrência, idempotência de webhooks, sanitização de erros e acesso familiar.

import crypto from 'node:crypto';
import { supabaseRequest } from './supabase.js';

const ALLOWED_ORIGINS = new Set([
  'https://app.fiflow.com.br',
  'https://www.fiflow.com.br',
  'https://fiflow.com.br',
  'http://localhost:8080',
  'http://127.0.0.1:8080'
]);

const activeSyncLocks = new Map();
const recentSyncCooldowns = new Map();
const webhookIdempotencyCache = new Map();
const WEBHOOK_TTL_MS = 30 * 60 * 1000;

export class ItemOwnershipError extends Error {
  constructor(message = 'Você não tem permissão para acessar ou alterar esta conexão bancária.') {
    super(message);
    this.name = 'ItemOwnershipError';
    this.status = 403;
    this.code = 'ITEM_OWNERSHIP_FORBIDDEN';
  }
}

/**
 * Aplica CORS restrito às origens autorizadas do FiFlow e cabeçalhos de segurança.
 */
export function applyRestrictedCors(req, res, methods = 'GET, POST, OPTIONS') {
  const origin = String(req?.headers?.origin || '').trim();
  if (ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  } else {
    res.setHeader('Access-Control-Allow-Origin', 'https://app.fiflow.com.br');
  }
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', methods);
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
}

/**
 * Valida estritamente a titularidade de um itemId Pluggy para o usuário autenticado.
 * Bloqueia qualquer tentativa de IDOR entre usuários (HTTP 403).
 */
export async function assertItemOwnership(
  userId,
  itemId,
  { allowPendingPluggyItem = false, getItemFn = null, supabaseRequestFn = supabaseRequest } = {}
) {
  const cleanUserId = String(userId || '').trim();
  const cleanItemId = String(itemId || '').trim();

  if (!cleanUserId || !cleanItemId) {
    throw new ItemOwnershipError('Identificador de usuário ou conexão inválido.');
  }

  const res = await supabaseRequestFn(
    `/bank_connections?item_id=eq.${encodeURIComponent(cleanItemId)}&select=id,user_id,item_id,is_active,connection_status,metadata`
  );

  if (!res || !res.ok) {
    throw new Error('Falha ao verificar titularidade da conexão bancária.');
  }

  const rows = await res.json();
  if (Array.isArray(rows) && rows.length > 0) {
    const ownedRow = rows.find((r) => String(r.user_id) === cleanUserId);
    if (!ownedRow) {
      throw new ItemOwnershipError('Esta conexão bancária pertence a outro usuário.');
    }
    return { owned: true, source: 'db', connection: ownedRow };
  }

  if (allowPendingPluggyItem && typeof getItemFn === 'function') {
    const item = await getItemFn(cleanItemId);
    const itemClientUserId = String(item?.clientUserId || '').trim();
    if (item && itemClientUserId && itemClientUserId === cleanUserId) {
      return { owned: true, source: 'pluggy_pending', item };
    }
    throw new ItemOwnershipError('Esta conexão ainda não está vinculada à sua conta.');
  }

  throw new ItemOwnershipError('Conexão bancária não encontrada ou sem permissão de acesso.');
}

/**
 * Normaliza o estado do ciclo de vida da conexão para exibição transparente ao usuário.
 */
export function normalizeConnectionState(pluggyStatus, dbStatus = null) {
  const p = String(pluggyStatus || '').toUpperCase();
  const d = String(dbStatus || '').toLowerCase();

  if (d === 'disconnected' || p === 'DISCONNECTED' || p === 'DELETED') {
    return { state: 'disconnected', label: 'Desconectado', requiresAction: false };
  }
  if (p === 'WAITING_USER_INPUT') {
    return { state: 'expired', label: 'Aguardando autorização / MFA', requiresAction: true };
  }
  if (p === 'LOGIN_ERROR' || p === 'OUTDATED' || p === 'ERROR' || d === 'error') {
    return { state: 'error', label: 'Exige nova autorização', requiresAction: true };
  }
  if (p === 'CREATED') {
    return { state: 'connecting', label: 'Conectando', requiresAction: false };
  }
  if (p === 'UPDATING' || d === 'pending') {
    return { state: 'syncing', label: 'Sincronizando', requiresAction: false };
  }
  if (p === 'UPDATED') {
    return { state: 'updated', label: 'Atualizado', requiresAction: false };
  }
  return { state: 'active', label: 'Ativo', requiresAction: false };
}

/**
 * Converte erros técnicos internos em mensagens seguras e amigáveis em pt-BR,
 * sem expor stack traces, credenciais ou payloads brutos da Pluggy.
 */
export function sanitizeUserFacingError(error, fallbackMessage = 'Não foi possível concluir a operação bancária agora. Tente novamente em instantes.') {
  if (!error) return fallbackMessage;
  if (error instanceof ItemOwnershipError) return error.message;
  if (error.code === 'ACCOUNT_ALREADY_LINKED_OTHER_USER' || error.code === 'MANUAL_ACCOUNT_OPENFINANCE_CONFLICT') {
    return error.message;
  }

  const msg = String(error.message || error || '');
  const lower = msg.toLowerCase();

  if (lower.includes('não autenticado') || lower.includes('sessão expirada') || lower.includes('(401)')) {
    return 'Sua sessão expirou. Faça login novamente para continuar.';
  }
  if (lower.includes('login_error') || lower.includes('invalid_credentials')) {
    return 'Não foi possível autenticar no banco. Verifique seus dados ou refaça a autorização.';
  }
  if (lower.includes('waiting_user_input')) {
    return 'O banco solicitou uma confirmação adicional (token/MFA) para concluir a conexão.';
  }
  if (lower.includes('outdated') || lower.includes('consent') || lower.includes('expired')) {
    return 'A autorização com o banco expirou. Clique em Reconectar para renovar o consentimento.';
  }
  if (lower.includes('(429)') || lower.includes('rate limit') || lower.includes('too many')) {
    return 'Muitas solicitações em sequência. Aguarde alguns segundos e tente novamente.';
  }
  if (lower.includes('(500)') || lower.includes('(502)') || lower.includes('(503)') || lower.includes('(504)') || lower.includes('unavailable')) {
    return 'A instituição financeira está temporariamente indisponível. Tente novamente em alguns minutos.';
  }
  if (lower.includes('pluggy') || lower.includes('supabase') || lower.includes('clientsecret') || lower.includes('api key')) {
    return fallbackMessage;
  }
  return fallbackMessage;
}

/**
 * Controle de concorrência e cooldown para evitar chamadas duplicadas simultâneas à Pluggy.
 */
export function acquireSyncLock(lockKey, cooldownMs = 12000) {
  const now = Date.now();
  if (activeSyncLocks.has(lockKey)) {
    return { acquired: false, reason: 'in_progress' };
  }
  const lastRunAt = recentSyncCooldowns.get(lockKey) || 0;
  if (cooldownMs > 0 && now - lastRunAt < cooldownMs) {
    return { acquired: false, reason: 'cooldown', retryAfterMs: cooldownMs - (now - lastRunAt) };
  }
  activeSyncLocks.set(lockKey, now);
  return { acquired: true };
}

export function releaseSyncLock(lockKey, { markCooldown = true } = {}) {
  activeSyncLocks.delete(lockKey);
  if (markCooldown) {
    recentSyncCooldowns.set(lockKey, Date.now());
  }
}

/**
 * Valida a autenticidade de webhooks da Pluggy usando comparação em tempo constante.
 */
export function validatePluggyWebhookAuth(req, expectedSecret) {
  const secret = String(expectedSecret || '').trim();
  if (!secret) {
    return { valid: true, configured: false };
  }

  const headers = req?.headers || {};
  const authHeader = String(headers.authorization || headers.Authorization || '');
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const candidate = String(
    headers['x-pluggy-webhook-secret'] ||
    headers['x-webhook-secret'] ||
    headers['x-api-key'] ||
    bearer ||
    ''
  ).trim();

  if (!candidate) {
    return { valid: false, configured: true, reason: 'missing_secret' };
  }

  const a = Buffer.from(secret);
  const b = Buffer.from(candidate);
  if (a.length !== b.length) {
    return { valid: false, configured: true, reason: 'mismatch' };
  }

  return { valid: crypto.timingSafeEqual(a, b), configured: true };
}

function sanitizePluggyObservabilityToken(value, { allowSlash = false } = {}) {
  const token = String(value ?? '').trim();
  const pattern = allowSlash
    ? /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/
    : /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
  return pattern.test(token) ? token : null;
}

function asPlainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

/**
 * Reduz um payload de webhook da Pluggy ao mínimo necessário para observar
 * um item ainda não registrado. Nenhum outro campo atravessa esta fronteira:
 * payload bruto, credenciais, clientUserId, dados bancários, documentos e a
 * mensagem crua do provedor são descartados aqui e nunca persistidos.
 */
export function sanitizePluggyWebhookEventForObservability(payload = {}) {
  const root = asPlainObject(payload);
  const data = asPlainObject(root.data);
  const item = Object.keys(asPlainObject(root.item)).length > 0
    ? asPlainObject(root.item)
    : asPlainObject(data.item);
  const error = [
    asPlainObject(root.error),
    asPlainObject(data.error),
    asPlainObject(item.error)
  ].find((candidate) => Object.keys(candidate).length > 0) || {};

  const errorCode = sanitizePluggyObservabilityToken(
    error.code ?? root.errorCode ?? data.errorCode ?? item.errorCode
  );
  const executionStatus = sanitizePluggyObservabilityToken(
    root.executionStatus ?? data.executionStatus ?? item.executionStatus ?? errorCode
  );
  const status = sanitizePluggyObservabilityToken(
    root.status ?? data.status ?? item.status
  );
  const classificationHint = [errorCode, executionStatus, status].filter(Boolean).join(' ');
  const safeMessage = sanitizeUserFacingError(
    { code: errorCode || '', message: classificationHint },
    'Item ainda não registrado no FiFlow.'
  );

  return {
    event: sanitizePluggyObservabilityToken(root.event, { allowSlash: true }) || 'unknown',
    itemId: sanitizePluggyObservabilityToken(root.itemId ?? data.itemId ?? item.id),
    errorCode,
    executionStatus,
    status,
    safeMessage
  };
}

/**
 * Monta o texto de pluggy_webhook_events.error_message somente com os campos
 * sanitizados acima. Aceita payload bruto ou o resultado do sanitizador.
 */
export function buildUnregisteredPluggyWebhookErrorMessage(payload = {}) {
  const sanitized = payload && typeof payload === 'object' && 'safeMessage' in payload
    ? {
        event: sanitizePluggyObservabilityToken(payload.event, { allowSlash: true }) || 'unknown',
        itemId: sanitizePluggyObservabilityToken(payload.itemId),
        errorCode: sanitizePluggyObservabilityToken(payload.errorCode),
        executionStatus: sanitizePluggyObservabilityToken(payload.executionStatus),
        status: sanitizePluggyObservabilityToken(payload.status),
        safeMessage: sanitizeUserFacingError(
          {
            code: payload.errorCode || '',
            message: [payload.errorCode, payload.executionStatus, payload.status].filter(Boolean).join(' ')
          },
          'Item ainda não registrado no FiFlow.'
        )
      }
    : sanitizePluggyWebhookEventForObservability(payload);

  return [
    'item_not_registered',
    `item_id=${sanitized.itemId || 'unknown'}`,
    `event=${sanitized.event}`,
    `error_code=${sanitized.errorCode || 'unknown'}`,
    `execution_status=${sanitized.executionStatus || 'unknown'}`,
    `status=${sanitized.status || 'unknown'}`,
    `message=${sanitized.safeMessage}`
  ].join('; ').slice(0, 500);
}

/**
 * Registra, de forma idempotente, um evento de item ainda não registrado em
 * pluggy_webhook_events. Grava apenas itemId/evento nas colunas próprias e o
 * resumo sanitizado em error_message; user_id fica nulo por definição.
 * Falhas de persistência não quebram a resposta 200 do webhook.
 */
export async function recordUnregisteredPluggyWebhookEvent(
  { eventKey, payload = {}, supabaseRequestFn = supabaseRequest } = {}
) {
  const sanitized = sanitizePluggyWebhookEventForObservability(payload);
  if (!sanitized.itemId || typeof supabaseRequestFn !== 'function') {
    return { recorded: false, reason: 'missing_item_or_store' };
  }

  const key = String(eventKey || '').trim() ||
    `${sanitized.event}:${sanitized.itemId}:unregistered`;
  const now = new Date().toISOString();

  try {
    const checkRes = await supabaseRequestFn(
      `/pluggy_webhook_events?event_key=eq.${encodeURIComponent(key)}&select=id&limit=1`
    );
    if (!checkRes || !checkRes.ok) {
      return { recorded: false, reason: 'store_unavailable' };
    }
    const rows = await checkRes.json();
    if (Array.isArray(rows) && rows.length > 0) {
      return { recorded: false, duplicate: true, source: 'db' };
    }

    const postRes = await supabaseRequestFn('/pluggy_webhook_events', {
      method: 'POST',
      body: JSON.stringify({
        event_key: key,
        event_type: sanitized.event,
        item_id: sanitized.itemId,
        user_id: null,
        status: 'ignored_unregistered',
        error_message: buildUnregisteredPluggyWebhookErrorMessage(sanitized),
        received_at: now,
        processed_at: now
      })
    });
    return { recorded: Boolean(postRes && postRes.ok), duplicate: false };
  } catch {
    return { recorded: false, reason: 'store_unavailable' };
  }
}

/**
 * Garante idempotência no processamento de eventos de webhook (memória + banco de dados).
 */
export async function checkAndRecordWebhookIdempotency(
  eventKey,
  { supabaseRequestFn = supabaseRequest, payload = {} } = {}
) {
  const key = String(eventKey || '').trim();
  if (!key) return { duplicate: false };

  const now = Date.now();
  const cachedExp = webhookIdempotencyCache.get(key);
  if (cachedExp && now < cachedExp) {
    return { duplicate: true, source: 'memory' };
  }
  webhookIdempotencyCache.set(key, now + WEBHOOK_TTL_MS);

  if (typeof supabaseRequestFn === 'function') {
    try {
      const checkRes = await supabaseRequestFn(
        `/pluggy_webhook_events?event_key=eq.${encodeURIComponent(key)}&select=id&limit=1`
      );
      if (checkRes && checkRes.ok) {
        const rows = await checkRes.json();
        if (Array.isArray(rows) && rows.length > 0) {
          return { duplicate: true, source: 'db' };
        }
        await supabaseRequestFn('/pluggy_webhook_events', {
          method: 'POST',
          body: JSON.stringify({
            event_key: key,
            event_type: payload.event || 'unknown',
            item_id: payload.itemId || null,
            user_id: payload.userId || null,
            status: 'processed',
            received_at: new Date().toISOString()
          })
        }).catch(() => {});
      }
    } catch {
      // Tabela opcional antes da migração SQL; segue com cache em memória
    }
  }

  return { duplicate: false };
}

/**
 * Regra explícita de autorização para compartilhamento familiar de contas (Fase 8).
 * - O titular sempre acessa suas próprias contas.
 * - Um membro da família só acessa se houver permissão ativa, não revogada, para aquela conta específica.
 */
export function canFamilyMemberAccessAccount({ viewerUserId, accountOwnerId, accountId, familyShares = [] }) {
  const viewer = String(viewerUserId || '').trim();
  const owner = String(accountOwnerId || '').trim();
  const acc = String(accountId || '').trim();
  if (!viewer || !owner || !acc) return false;
  if (viewer === owner) return true;

  return (Array.isArray(familyShares) ? familyShares : []).some((share) => {
    if (!share || share.revokedAt || share.isActive === false) return false;
    return (
      String(share.ownerUserId) === owner &&
      String(share.memberUserId) === viewer &&
      String(share.accountId) === acc
    );
  });
}
