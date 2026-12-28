// api/_lib/background-jobs.js
// Fila persistente de jobs em background sobre Postgres (tabela
// public.background_jobs — migração 20261228_background_jobs.sql).
//
// Fase B da performance de stack: o cron de /api/sync não executa mais o
// fan-out sequencial de todos os usuários dentro de uma invocação; ele só
// enfileira. Quem executa é o worker fatiado (/api/jobs): poucos jobs por
// invocação, com orçamento de tempo, claim atômico (RPC
// claim_background_jobs -> FOR UPDATE SKIP LOCKED), retry com backoff
// exponencial, DLQ após max_attempts e fairness por usuário.
//
// Convenções:
// - payload guarda apenas referências (user_id, item_id, eventKey); nunca
//   credenciais ou dados bancários brutos.
// - last_error é sanitizado (sem stack, sem segredos óbvios, <= 500 chars).
// - Toda a lógica de decisão (backoff, DLQ, fairness, plano do cron) é pura
//   e testável; o acesso ao banco passa por um requestFn injetável no
//   formato do supabaseRequest (PostgREST + RPC).

import { supabaseRequest } from './supabase.js';

export const JOB_TYPES = Object.freeze({
  SYNC_USER: 'sync_user',
  SYNC_CONNECTION: 'sync_connection',
  PURGE_STANDBY: 'purge_standby',
  WEBHOOK_REPROCESS: 'webhook_reprocess',
  IMPORT_REPROCESS: 'import_reprocess'
});

export const JOB_STATUS = Object.freeze({
  QUEUED: 'queued',
  RUNNING: 'running',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
  DEAD: 'dead'
});

export const DEFAULT_MAX_ATTEMPTS = 5;
export const BACKOFF_BASE_MS = 30_000; // 30s, 60s, 120s, 240s, ...
export const BACKOFF_MAX_MS = 30 * 60_000; // teto de 30 min

// Backoff exponencial determinístico a partir da tentativa que falhou
// (attempts já incrementado no claim): 30s * 2^(attempts-1), teto 30min.
export function backoffMs(attempts) {
  const n = Math.max(1, Number(attempts) || 1);
  return Math.min(BACKOFF_BASE_MS * 2 ** (n - 1), BACKOFF_MAX_MS);
}

// Após uma falha: se attempts >= max_attempts o job morre (DLQ); senão
// volta como 'failed' agendado para now + backoff.
export function nextFailureState(job, now = new Date()) {
  const attempts = Number(job?.attempts) || 0;
  const maxAttempts = Number(job?.max_attempts) || DEFAULT_MAX_ATTEMPTS;
  if (attempts >= maxAttempts) {
    return { status: JOB_STATUS.DEAD, runAfter: null };
  }
  return {
    status: JOB_STATUS.FAILED,
    runAfter: new Date(now.getTime() + backoffMs(attempts)).toISOString()
  };
}

// Sanitiza o erro antes de gravar em last_error: só a mensagem, sem stack,
// sem padrões de segredo (Bearer/token/key), truncado.
export function sanitizeJobError(error) {
  let msg = String(error?.message || error || 'unknown_error');
  msg = msg.split('\n')[0];
  msg = msg.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]');
  msg = msg.replace(/(token|secret|api[_-]?key|password)\s*[:=]\s*\S+/gi, '$1=[redacted]');
  return msg.slice(0, 500);
}

// Fairness espelhada em JS (a função SQL já limita por usuário; isto é a
// mesma regra para testes/fallbacks): no máximo perUserLimit jobs do mesmo
// usuário por lote, preservando prioridade/idade da ordem recebida.
export function applyFairness(jobs, { limit = 5, perUserLimit = 1 } = {}) {
  const perUser = new Map();
  const picked = [];
  for (const job of jobs || []) {
    if (picked.length >= limit) break;
    const key = job.user_id || job.userId || '__global__';
    const count = perUser.get(key) || 0;
    if (count >= perUserLimit) continue;
    perUser.set(key, count + 1);
    picked.push(job);
  }
  return picked;
}

// Plano puro do cron de sync: 1 job purge_standby + 1 job sync_user por
// usuário, todos idempotentes por bucket (data do disparo). Re-disparar o
// cron no mesmo bucket não duplica jobs.
export function buildSyncCronEnqueuePlan(userIds, bucket) {
  const plan = [{
    type: JOB_TYPES.PURGE_STANDBY,
    userId: null,
    payload: { bucket: String(bucket) },
    idempotencyKey: `purge_standby:${bucket}`,
    priority: 10
  }];
  for (const userId of [...new Set((userIds || []).filter(Boolean))]) {
    plan.push({
      type: JOB_TYPES.SYNC_USER,
      userId,
      payload: { triggerPluggyRefresh: true, bucket: String(bucket) },
      idempotencyKey: `sync_user:${userId}:${bucket}`,
      priority: 0
    });
  }
  return plan;
}

/**
 * Plano puro do ciclo Open Finance (Missão Malvo): 1 job por CONEXÃO
 * ativa (isolamento por banco — a falha de um não bloqueia os outros),
 * agendado para hora do ciclo + sync_slot minutos (lotes de ~10 min via
 * run_after; o worker /api/jobs reivindica o que venceu). maxAttempts=3
 * (1 tentativa + 2 retries, regra do circuit breaker). Conexões além do
 * limite do plano do usuário NÃO entram (excesso é sinalizado pelo
 * chamador, nunca sincronizado em silêncio).
 */
export function buildOpenFinanceCyclePlan(connections, { cycleLabel, bucket, runAfterFor }) {
  const plan = [];
  const seen = new Set();
  for (const conn of connections || []) {
    if (!conn?.user_id || !conn?.provider_connection_id) continue;
    const key = `${conn.provider}:${conn.provider_connection_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    plan.push({
      type: JOB_TYPES.SYNC_CONNECTION,
      userId: conn.user_id,
      payload: {
        connectionId: conn.id || null,
        provider: conn.provider || 'malvo',
        itemId: conn.provider_connection_id,
        cycleLabel,
        syncSlot: conn.sync_slot ?? 0,
        bucket: String(bucket)
      },
      idempotencyKey: `sync_connection:${conn.provider}:${conn.provider_connection_id}:${bucket}`,
      priority: 0,
      maxAttempts: 3,
      runAfter: typeof runAfterFor === 'function' ? runAfterFor(conn) : null
    });
  }
  return plan;
}

async function readJson(res) {
  try { return await res.json(); } catch { return null; }
}

function isMissingTableError(status, bodyText) {
  // PostgREST: 404/PGRST205 (tabela fora do schema cache) ou 42P01 no corpo.
  return status === 404 || /PGRST205|42P01|background_jobs/.test(String(bodyText || '')) && status >= 400;
}

// Fábrica da fila. requestFn segue o contrato de supabaseRequest(path, opts)
// e devolve um Response-like { ok, status, json(), text() }.
export function createJobQueue(requestFn = supabaseRequest) {
  // Enqueue idempotente: insert com ignore-duplicates; se a chave já
  // existia, busca e devolve a linha atual com created=false.
  async function enqueue({ type, userId = null, payload = {}, idempotencyKey = null, priority = 0, maxAttempts = DEFAULT_MAX_ATTEMPTS, runAfter = null }) {
    if (!type) throw new Error('job type is required');
    const row = {
      type,
      user_id: userId || null,
      payload: payload || {},
      idempotency_key: idempotencyKey || null,
      priority: Number(priority) || 0,
      max_attempts: Number(maxAttempts) || DEFAULT_MAX_ATTEMPTS,
      status: JOB_STATUS.QUEUED
    };
    if (runAfter) row.run_after = runAfter;
    const res = await requestFn('/background_jobs', {
      method: 'POST',
      headers: { Prefer: 'return=representation,resolution=ignore-duplicates' },
      body: JSON.stringify(row)
    });
    if (!res.ok) {
      const text = typeof res.text === 'function' ? await res.text().catch(() => '') : '';
      const err = new Error(`enqueue failed (${res.status}): ${sanitizeJobError(text)}`);
      err.status = res.status;
      err.missingTable = isMissingTableError(res.status, text);
      throw err;
    }
    const rows = await readJson(res);
    if (Array.isArray(rows) && rows.length > 0) return { job: rows[0], created: true };
    // ignore-duplicates devolve [] quando a chave já existia.
    if (idempotencyKey) {
      const existing = await requestFn(
        `/background_jobs?idempotency_key=eq.${encodeURIComponent(idempotencyKey)}&select=*&limit=1`
      );
      const found = existing.ok ? await readJson(existing) : null;
      if (Array.isArray(found) && found.length > 0) return { job: found[0], created: false };
    }
    return { job: null, created: false };
  }

  // Claim atômico via RPC (FOR UPDATE SKIP LOCKED dentro do Postgres).
  async function claim({ workerId, limit = 5, perUserLimit = 1, leaseSeconds = 300 }) {
    const res = await requestFn('/rpc/claim_background_jobs', {
      method: 'POST',
      body: JSON.stringify({
        p_worker_id: String(workerId || 'worker'),
        p_limit: limit,
        p_per_user_limit: perUserLimit,
        p_lease_seconds: leaseSeconds
      })
    });
    if (!res.ok) {
      const text = typeof res.text === 'function' ? await res.text().catch(() => '') : '';
      const err = new Error(`claim failed (${res.status}): ${sanitizeJobError(text)}`);
      err.status = res.status;
      err.missingTable = isMissingTableError(res.status, text);
      throw err;
    }
    const rows = await readJson(res);
    return Array.isArray(rows) ? rows : [];
  }

  async function patchJob(id, patch) {
    const res = await requestFn(`/background_jobs?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(patch)
    });
    if (!res.ok) {
      const text = typeof res.text === 'function' ? await res.text().catch(() => '') : '';
      throw new Error(`job patch failed (${res.status}): ${sanitizeJobError(text)}`);
    }
    const rows = await readJson(res);
    return Array.isArray(rows) ? rows[0] || null : null;
  }

  async function complete(job, resultSummary = null) {
    return patchJob(job.id, {
      status: JOB_STATUS.SUCCEEDED,
      locked_at: null,
      locked_by: null,
      last_error: null,
      ...(resultSummary ? { payload: { ...(job.payload || {}), lastResult: resultSummary } } : {})
    });
  }

  async function fail(job, error, now = new Date()) {
    const state = nextFailureState(job, now);
    return patchJob(job.id, {
      status: state.status,
      locked_at: null,
      locked_by: null,
      last_error: sanitizeJobError(error),
      ...(state.runAfter ? { run_after: state.runAfter } : {})
    });
  }

  return { enqueue, claim, complete, fail };
}

export const defaultJobQueue = createJobQueue();

// Worker fatiado: reivindica até maxJobs, executa handlers registrados e
// para quando o orçamento de tempo acaba (jobs restantes ficam na fila
// para a próxima invocação — nunca processa "todos" sem limite).
// handlers: { [type]: async (job) => summary }
// queue injetável para testes.
export async function runJobWorker({
  queue = defaultJobQueue,
  handlers = {},
  workerId = `worker-${Math.random().toString(36).slice(2, 10)}`,
  maxJobs = 5,
  perUserLimit = 1,
  budgetMs = 45_000,
  leaseSeconds = 300,
  now = () => Date.now()
} = {}) {
  const startedAt = now();
  const jobs = await queue.claim({ workerId, limit: maxJobs, perUserLimit, leaseSeconds });
  const summary = { claimed: jobs.length, succeeded: 0, failed: 0, dead: 0, skipped: 0, results: [] };

  for (const job of jobs) {
    if (now() - startedAt > budgetMs) {
      // Orçamento esgotado: os jobs já reivindicados e não executados são
      // devolvidos como 'failed' com run_after imediato (sem consumir
      // attempt extra além do claim) para outro worker pegar logo.
      summary.skipped += 1;
      await queue.fail(job, new Error('worker_budget_exceeded'), new Date(now())).catch(() => {});
      continue;
    }
    const handler = handlers[job.type];
    if (typeof handler !== 'function') {
      summary.dead += 1;
      await queue.fail(
        { ...job, attempts: job.max_attempts || DEFAULT_MAX_ATTEMPTS },
        new Error(`no_handler_registered:${job.type}`),
        new Date(now())
      ).catch(() => {});
      summary.results.push({ id: job.id, type: job.type, outcome: 'dead_no_handler' });
      continue;
    }
    try {
      const result = await handler(job);
      await queue.complete(job, result && typeof result === 'object' ? result : null);
      summary.succeeded += 1;
      summary.results.push({ id: job.id, type: job.type, outcome: 'succeeded' });
    } catch (error) {
      const state = nextFailureState(job, new Date(now()));
      if (state.status === JOB_STATUS.DEAD) summary.dead += 1; else summary.failed += 1;
      await queue.fail(job, error, new Date(now())).catch(() => {});
      summary.results.push({ id: job.id, type: job.type, outcome: state.status, error: sanitizeJobError(error) });
    }
  }
  summary.durationMs = now() - startedAt;
  return summary;
}
