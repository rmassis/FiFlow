// Fase B — fila persistente background_jobs + worker fatiado (28/12/2026):
// claim concorrente sem duplicar, enqueue idempotente, retry com backoff
// até DLQ, fairness por usuário, plano do cron (só enfileira) e handlers
// reais delegando às funções existentes (fixture).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  createJobQueue,
  runJobWorker,
  buildSyncCronEnqueuePlan,
  applyFairness,
  backoffMs,
  nextFailureState,
  sanitizeJobError,
  JOB_TYPES
} from '../api/_lib/background-jobs.js';
import { createJobHandlers, isDataSyncEvent } from '../api/_lib/job-handlers.js';

// ---------- Fake PostgREST/RPC em memória (mesma semântica da migração) ----------
function makeFakeDb() {
  const rows = [];
  let seq = 0;
  const ok = (data) => ({ ok: true, status: 200, json: async () => data, text: async () => '' });

  async function requestFn(path, opts = {}) {
    const method = opts.method || 'GET';
    if (path === '/background_jobs' && method === 'POST') {
      const row = JSON.parse(opts.body);
      if (row.idempotency_key && rows.some((r) => r.idempotency_key === row.idempotency_key)) {
        return ok([]); // resolution=ignore-duplicates
      }
      const stored = { id: `job-${++seq}`, attempts: 0, created_at: new Date(1700000000000 + seq * 1000).toISOString(), run_after: row.run_after || new Date(0).toISOString(), ...row };
      rows.push(stored);
      return ok([stored]);
    }
    if (path.startsWith('/background_jobs?') && method === 'GET') {
      const key = decodeURIComponent(path.match(/idempotency_key=eq\.([^&]+)/)[1]);
      return ok(rows.filter((r) => r.idempotency_key === key));
    }
    if (path === '/rpc/claim_background_jobs' && method === 'POST') {
      const { p_limit, p_per_user_limit } = JSON.parse(opts.body);
      const now = Date.now();
      const eligible = rows
        .filter((r) => ['queued', 'failed'].includes(r.status) && new Date(r.run_after).getTime() <= now && r.attempts < r.max_attempts)
        .sort((a, b) => (b.priority - a.priority) || (a.created_at < b.created_at ? -1 : 1));
      // SKIP LOCKED simulado: a marcação é síncrona, então um segundo claim
      // nunca enxerga o mesmo job como elegível.
      const perUser = new Map();
      const picked = [];
      for (const r of eligible) {
        if (picked.length >= p_limit) break;
        const u = r.user_id || '__global__';
        if ((perUser.get(u) || 0) >= p_per_user_limit) continue;
        perUser.set(u, (perUser.get(u) || 0) + 1);
        r.status = 'running';
        r.attempts += 1;
        r.locked_at = new Date().toISOString();
        picked.push(r);
      }
      return ok(picked);
    }
    if (path.startsWith('/background_jobs?') && method === 'PATCH') {
      const id = decodeURIComponent(path.match(/id=eq\.([^&]+)/)[1]);
      const row = rows.find((r) => r.id === id);
      Object.assign(row, JSON.parse(opts.body));
      return ok([row]);
    }
    throw new Error(`unexpected path ${method} ${path}`);
  }
  return { rows, requestFn };
}

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';

test('enqueue é idempotente pela idempotency_key', async () => {
  const db = makeFakeDb();
  const q = createJobQueue(db.requestFn);
  const a = await q.enqueue({ type: 'sync_user', userId: U1, idempotencyKey: 'sync_user:u1:2026-12-28' });
  const b = await q.enqueue({ type: 'sync_user', userId: U1, idempotencyKey: 'sync_user:u1:2026-12-28' });
  assert.equal(a.created, true);
  assert.equal(b.created, false);
  assert.equal(b.job.id, a.job.id);
  assert.equal(db.rows.length, 1);
});

test('claim concorrente nunca entrega o mesmo job duas vezes', async () => {
  const db = makeFakeDb();
  const q = createJobQueue(db.requestFn);
  for (let i = 0; i < 6; i++) {
    await q.enqueue({ type: 'sync_user', userId: i % 2 ? U1 : U2, idempotencyKey: `k-${i}` });
  }
  const [c1, c2] = await Promise.all([
    q.claim({ workerId: 'w1', limit: 3, perUserLimit: 3 }),
    q.claim({ workerId: 'w2', limit: 3, perUserLimit: 3 })
  ]);
  const ids = [...c1, ...c2].map((j) => j.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids.length, 6);
  assert.ok(c1.every((j) => j.status === 'running' && j.attempts === 1));
});

test('fairness: no máximo perUserLimit jobs do mesmo usuário por claim', async () => {
  const db = makeFakeDb();
  const q = createJobQueue(db.requestFn);
  for (let i = 0; i < 4; i++) await q.enqueue({ type: 'sync_user', userId: U1, idempotencyKey: `u1-${i}` });
  await q.enqueue({ type: 'sync_user', userId: U2, idempotencyKey: 'u2-0' });
  const claimed = await q.claim({ workerId: 'w', limit: 5, perUserLimit: 1 });
  assert.equal(claimed.length, 2);
  assert.deepEqual(new Set(claimed.map((j) => j.user_id)), new Set([U1, U2]));
  // applyFairness puro segue a mesma regra
  const fair = applyFairness(
    [{ user_id: U1 }, { user_id: U1 }, { user_id: U2 }, { user_id: U1 }],
    { limit: 5, perUserLimit: 1 }
  );
  assert.equal(fair.length, 2);
});

test('backoff exponencial com teto e DLQ após max_attempts', async () => {
  assert.equal(backoffMs(1), 30_000);
  assert.equal(backoffMs(2), 60_000);
  assert.equal(backoffMs(3), 120_000);
  assert.equal(backoffMs(20), 30 * 60_000);
  assert.equal(nextFailureState({ attempts: 4, max_attempts: 5 }).status, 'failed');
  assert.equal(nextFailureState({ attempts: 5, max_attempts: 5 }).status, 'dead');

  const db = makeFakeDb();
  const q = createJobQueue(db.requestFn);
  await q.enqueue({ type: 'sync_user', userId: U1, idempotencyKey: 'dlq-1', maxAttempts: 2 });
  const failing = { sync_user: async () => { throw new Error('boom'); } };
  // 1ª execução: falha e agenda retry no futuro
  let s = await runJobWorker({ queue: q, handlers: failing, maxJobs: 1, perUserLimit: 1 });
  assert.equal(s.failed, 1);
  assert.equal(db.rows[0].status, 'failed');
  assert.ok(new Date(db.rows[0].run_after).getTime() > Date.now());
  // Força vencimento e executa de novo: estoura max_attempts -> dead
  db.rows[0].run_after = new Date(0).toISOString();
  s = await runJobWorker({ queue: q, handlers: failing, maxJobs: 1, perUserLimit: 1 });
  assert.equal(s.dead, 1);
  assert.equal(db.rows[0].status, 'dead');
  assert.match(db.rows[0].last_error, /boom/);
});

test('worker respeita orçamento: não processa além do budget', async () => {
  const db = makeFakeDb();
  const q = createJobQueue(db.requestFn);
  for (let i = 0; i < 3; i++) await q.enqueue({ type: 'sync_user', userId: i === 2 ? U2 : U1, idempotencyKey: `b-${i}` });
  let tick = 0;
  const s = await runJobWorker({
    queue: q,
    handlers: { sync_user: async () => ({}) },
    maxJobs: 3,
    perUserLimit: 3,
    budgetMs: 10,
    now: () => (tick += 100) // relógio falso: cada leitura pula 100ms
  });
  assert.ok(s.succeeded + s.skipped <= 3);
  assert.ok(s.skipped >= 1);
});

test('sanitizeJobError remove segredos e stack', () => {
  const out = sanitizeJobError(new Error('falha Bearer abc.def.ghi token=xyz\n  at foo (x.js:1)'));
  assert.ok(!out.includes('abc.def.ghi'));
  assert.ok(!out.includes('xyz'));
  assert.ok(!out.includes('at foo'));
});

test('plano do cron: 1 purge + 1 sync_user por usuário, idempotente por bucket', () => {
  const plan = buildSyncCronEnqueuePlan([U1, U2, U1], '2026-12-28');
  assert.equal(plan.length, 3);
  assert.equal(plan[0].type, JOB_TYPES.PURGE_STANDBY);
  assert.equal(plan[0].idempotencyKey, 'purge_standby:2026-12-28');
  assert.deepEqual(
    plan.slice(1).map((p) => p.idempotencyKey).sort(),
    [`sync_user:${U1}:2026-12-28`, `sync_user:${U2}:2026-12-28`].sort()
  );
});

test('cron de /api/sync só enfileira (fan-out virou fallback)', () => {
  const src = fs.readFileSync(new URL('../api/sync.js', import.meta.url), 'utf8');
  assert.match(src, /buildSyncCronEnqueuePlan/);
  assert.match(src, /mode: 'queued'/);
  assert.match(src, /mode: 'inline_fallback'/);
  // O caminho do usuário autenticado continua síncrono para o próprio usuário.
  assert.match(src, /if \(user && user\.id\)/);
});

test('handlers delegam às funções existentes (fixture)', async () => {
  const calls = [];
  const handlers = createJobHandlers({
    syncPluggyItemsForUser: async (userId, opts) => { calls.push(['sync', userId, opts]); return { syncedItemsCount: 2, newTransactionsCount: 7 }; },
    purgeExpiredStandbyConnections: async () => { calls.push(['purge']); return { expiredCount: 1 }; }
  });
  const s = await handlers[JOB_TYPES.SYNC_USER]({ user_id: U1, payload: { triggerPluggyRefresh: true } });
  assert.deepEqual(s, { syncedItemsCount: 2, newTransactionsCount: 7 });
  const p = await handlers[JOB_TYPES.PURGE_STANDBY]({ user_id: null, payload: {} });
  assert.deepEqual(p, { expiredCount: 1 });
  assert.equal(isDataSyncEvent('transactions/created'), true);
  assert.equal(isDataSyncEvent('item/error'), false);
  const w = await handlers[JOB_TYPES.WEBHOOK_REPROCESS]({ user_id: U1, payload: { itemId: 'item-1', event: 'transactions/created' } });
  assert.equal(w.newTransactionsCount, 7);
  assert.equal(calls.at(-1)[2].incremental, true);
  const skipped = await handlers[JOB_TYPES.WEBHOOK_REPROCESS]({ user_id: U1, payload: { itemId: 'item-1', event: 'item/error' } });
  assert.equal(skipped.skipped, true);
  const imp = await handlers[JOB_TYPES.IMPORT_REPROCESS]({ user_id: U2, payload: { itemId: 'item-9' } });
  assert.equal(imp.reprocessed, true);
  assert.equal(calls.at(-1)[1], U2);
});

test('migração cria a fila com claim atômico, índices e RLS service-role', () => {
  const sql = fs.readFileSync(new URL('../supabase/migrations/20261228_background_jobs.sql', import.meta.url), 'utf8');
  for (const needle of [
    'create table if not exists public.background_jobs',
    'idempotency_key text unique',
    'for update of j skip locked',
    'claim_background_jobs',
    'enqueue_background_job',
    'background_jobs_claim_idx',
    'background_jobs_user_idx',
    'enable row level security',
    "'queued', 'running', 'succeeded', 'failed', 'dead'"
  ]) {
    assert.ok(sql.includes(needle), `migração sem: ${needle}`);
  }
  const rollback = fs.readFileSync(new URL('../supabase/migrations/20261228_background_jobs.rollback.sql', import.meta.url), 'utf8');
  assert.match(rollback, /drop table if exists public\.background_jobs/);
});

test('vercel.json agenda o worker e limita a função jobs', () => {
  const cfg = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.ok(cfg.crons.some((c) => c.path === '/api/jobs'));
  assert.ok(cfg.crons.some((c) => c.path.startsWith('/api/sync')));
  assert.ok(cfg.functions['api/jobs.js'].maxDuration <= 60);
});
