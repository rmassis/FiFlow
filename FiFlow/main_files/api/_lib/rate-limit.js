// api/_lib/rate-limit.js
// Rate limiting da Fase C (2026-12-28) para rotas sensíveis:
// auth (register/password), IA/Copiloto, importação (OFX/CSV) e sync.
//
// Desenho:
// - Janela fixa por chave (bucket + identidade hasheada).
// - Store com interface mínima `hit(key, windowMs, now)`:
//     * MemoryRateLimitStore (padrão): por instância da função. Em
//       serverless isso limita por instância — já barra abuso concentrado
//       e rajadas, sem custo nem dependência.
//     * UpstashRateLimitStore: ativo SOMENTE se UPSTASH_REDIS_REST_URL e
//       UPSTASH_REDIS_REST_TOKEN existirem nas envs — aí o limite vira
//       compartilhado/persistente entre instâncias. Sem envs, nada muda.
//   Trocar o store não muda a interface (setRateLimitStore).
// - Falha do store = fail-open (permite) com log: rate-limit nunca pode
//   derrubar login/importação de usuário legítimo.
// - Identidade: hash SHA-256 do userId (JWT) ou do IP — nunca valor bruto
//   em chave persistida/log.
// - Bloqueio: HTTP 429 + header Retry-After + corpo { code: 'RATE_LIMITED' }.

import { createHash } from 'node:crypto';
import { extractUserHash } from './observability.js';

function hashValue(v) {
  return createHash('sha256').update(String(v || '')).digest('hex').slice(0, 16);
}

export function clientIp(req) {
  const xff = req?.headers?.['x-forwarded-for'] || req?.headers?.['x-real-ip'] || '';
  const first = String(Array.isArray(xff) ? xff[0] : xff).split(',')[0].trim();
  return first || req?.socket?.remoteAddress || req?.connection?.remoteAddress || 'desconhecido';
}

// Chave de limite: usuário autenticado quando houver JWT; senão o IP.
export function rateKeyFor(req, mode = 'userOrIp') {
  if (mode === 'ip') return `ip:${hashValue(clientIp(req))}`;
  const userHash = extractUserHash(req);
  if (userHash) return `user:${userHash}`;
  return `ip:${hashValue(clientIp(req))}`;
}

// --- Stores -----------------------------------------------------------------

export class MemoryRateLimitStore {
  constructor(maxKeys = 10000) {
    this.map = new Map();
    this.maxKeys = maxKeys;
  }

  async hit(key, windowMs, now = Date.now()) {
    let entry = this.map.get(key);
    if (!entry || now - entry.start >= windowMs) {
      entry = { start: now, count: 0 };
      this.map.set(key, entry);
    }
    entry.count += 1;
    if (this.map.size > this.maxKeys) {
      // Limpeza oportunista de janelas vencidas para não vazar memória.
      for (const [k, v] of this.map) {
        if (now - v.start >= windowMs) this.map.delete(k);
      }
    }
    return { count: entry.count, resetAt: entry.start + windowMs };
  }
}

export class UpstashRateLimitStore {
  constructor(url, token, fetchFn = globalThis.fetch) {
    this.url = String(url).replace(/\/$/, '');
    this.token = token;
    this.fetchFn = fetchFn;
  }

  async hit(key, windowMs, now = Date.now()) {
    const windowId = Math.floor(now / windowMs);
    const redisKey = `fiflow:rl:${key}:${windowId}`;
    const res = await this.fetchFn(`${this.url}/pipeline`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify([['INCR', redisKey], ['PEXPIRE', redisKey, String(windowMs)]])
    });
    if (!res.ok) throw new Error(`Upstash HTTP ${res.status}`);
    const data = await res.json();
    const count = Number(data?.[0]?.result || 0);
    return { count, resetAt: (windowId + 1) * windowMs };
  }
}

let sharedStore = null;

export function createStoreFromEnv(env = process.env) {
  if (env.UPSTASH_REDIS_REST_URL && env.UPSTASH_REDIS_REST_TOKEN) {
    return new UpstashRateLimitStore(env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN);
  }
  return new MemoryRateLimitStore();
}

export function getRateLimitStore() {
  if (!sharedStore) sharedStore = createStoreFromEnv();
  return sharedStore;
}

export function setRateLimitStore(store) {
  sharedStore = store;
}

// --- Limites (conservadores; ajuste por env FIFLOW_RL_<BUCKET>_LIMIT) ------

export const RATE_LIMIT_PRESETS = {
  'auth-register': { limit: 5, windowMs: 60 * 60 * 1000 },   // 5 cadastros/hora por IP
  'auth-password': { limit: 5, windowMs: 60 * 60 * 1000 },   // 5 resets/hora por IP
  ai: { limit: 30, windowMs: 60 * 1000 },                    // 30 req/min por usuário (Copiloto)
  import: { limit: 10, windowMs: 60 * 1000 },                // 10 importações/min por usuário
  sync: { limit: 6, windowMs: 60 * 1000 }                    // 6 syncs/min por usuário
};

export function resolvePreset(bucket, env = process.env) {
  const preset = RATE_LIMIT_PRESETS[bucket] || { limit: 60, windowMs: 60 * 1000 };
  const envLimit = Number(env[`FIFLOW_RL_${bucket.replace(/-/g, '_').toUpperCase()}_LIMIT`]);
  return {
    limit: Number.isFinite(envLimit) && envLimit > 0 ? envLimit : preset.limit,
    windowMs: preset.windowMs
  };
}

// --- Núcleo -----------------------------------------------------------------

export async function checkRateLimit({ bucket, key, limit, windowMs, now = Date.now(), store = getRateLimitStore() }) {
  try {
    const { count, resetAt } = await store.hit(`${bucket}:${key}`, windowMs, now);
    const allowed = count <= limit;
    return {
      allowed,
      limit,
      remaining: Math.max(0, limit - count),
      retryAfterSec: allowed ? 0 : Math.max(1, Math.ceil((resetAt - now) / 1000)),
      resetAt
    };
  } catch (err) {
    console.log(JSON.stringify({ ts: new Date().toISOString(), level: 'warn', event: 'rate_limit_store_error', service: 'fiflow-api', bucket, error: String(err?.message || err).slice(0, 200) }));
    return { allowed: true, limit, remaining: limit, retryAfterSec: 0, resetAt: now + windowMs, degraded: true };
  }
}

// Aplica o limite na resposta: define X-RateLimit-* sempre; se exceder,
// responde 429 + Retry-After e retorna false (o handler deve parar).
export async function applyRateLimit(req, res, { bucket, key, limit, windowMs, now } = {}) {
  const preset = resolvePreset(bucket);
  const result = await checkRateLimit({
    bucket,
    key: key || rateKeyFor(req),
    limit: limit || preset.limit,
    windowMs: windowMs || preset.windowMs,
    now
  });
  try {
    res.setHeader('X-RateLimit-Limit', String(result.limit));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(result.resetAt / 1000)));
  } catch { /* res mínimo em testes */ }
  if (!result.allowed) {
    try { res.setHeader('Retry-After', String(result.retryAfterSec)); } catch { /* idem */ }
    res.status(429).json({
      error: 'Muitas requisições em pouco tempo. Aguarde alguns instantes e tente novamente.',
      code: 'RATE_LIMITED',
      retryAfterSec: result.retryAfterSec
    });
    return false;
  }
  return true;
}
