// Missão Malvo — Fase 2 (28/12/2026): ciclos 3x/dia, slots, incremental
// cursor−5d, circuit breaker, plano de fila por conexão e sync_runs.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SYNC_CYCLES, cycleForInstant, nextCycle, assignSyncSlot,
  cycleRunAfterIso, incrementalFromDate, classifyProviderError,
  nextFailureState, successState, createOpenFinanceControl,
  CYCLE_MAX_ATTEMPTS
} from '../api/_lib/openfinance-control.js';
import { buildOpenFinanceCyclePlan, JOB_TYPES } from '../api/_lib/background-jobs.js';

test('ciclos oficiais: 07h/13h/20h BRT com rótulos da missão', () => {
  assert.deepEqual(SYNC_CYCLES.map((c) => c.hourBRT), [7, 13, 20]);
  assert.deepEqual(SYNC_CYCLES.map((c) => c.label), ['morning', 'afternoon', 'evening']);
  // 16:00 UTC = 13:00 BRT
  assert.equal(cycleForInstant(new Date('2026-12-28T16:00:00Z')).label, 'afternoon');
  // 09:00 UTC = 06:00 BRT → ciclo vigente é o da noite anterior
  assert.equal(cycleForInstant(new Date('2026-12-28T09:00:00Z')).label, 'evening');
  assert.equal(nextCycle(new Date('2026-12-28T16:04:00Z')).labelText, '20h');
  assert.equal(nextCycle(new Date('2026-12-28T23:30:00Z')).labelText, '7h');
});

test('sync_slot determinístico entre 0 e 59; run_after = ciclo + slot', () => {
  const a = assignSyncSlot('item-1:user-1');
  assert.equal(a, assignSyncSlot('item-1:user-1'));
  assert.ok(a >= 0 && a <= 59);
  const iso = cycleRunAfterIso('evening', 30, new Date('2026-12-28T15:00:00Z'));
  assert.equal(iso, '2026-12-28T23:30:00.000Z'); // 20:30 BRT
});

test('incremental: cursor − 5 dias; sem cursor é carga completa', () => {
  assert.equal(incrementalFromDate('2026-12-20T10:00:00Z'), '2026-12-15');
  assert.equal(incrementalFromDate(null), null);
  assert.equal(incrementalFromDate('lixo'), null);
});

test('circuit breaker: 401/403 expira sem retry; 429/5xx/timeout retenta; 5 falhas pausa', () => {
  assert.equal(classifyProviderError({ status: 401 }).kind, 'expired');
  assert.equal(classifyProviderError({ status: 403 }).retryable, false);
  assert.equal(classifyProviderError({ status: 429 }).kind, 'retryable');
  assert.equal(classifyProviderError({ status: 502 }).kind, 'retryable');
  assert.equal(classifyProviderError(new Error('fetch timeout')).kind, 'retryable');
  assert.equal(CYCLE_MAX_ATTEMPTS, 3); // 1 + 2 retries

  const exp = nextFailureState({ consecutive_failures: 1, status: 'active' }, { kind: 'expired' });
  assert.equal(exp.status, 'expired');
  const f4 = nextFailureState({ consecutive_failures: 3, status: 'active' }, { kind: 'retryable' });
  assert.equal(f4.consecutive_failures, 4);
  assert.equal(f4.status, 'active');
  const f5 = nextFailureState({ consecutive_failures: 4, status: 'active' }, { kind: 'retryable' });
  assert.equal(f5.consecutive_failures, 5);
  assert.equal(f5.status, 'error');
  assert.equal(f5.paused, true);
  assert.deepEqual(successState(), { status: 'active', consecutive_failures: 0, paused: false, expired: false });
});

test('plano do ciclo: 1 job por conexão, maxAttempts 3, idempotente por bucket', () => {
  const conns = [
    { id: 'c1', user_id: 'u1', provider: 'malvo', provider_connection_id: 'item-1', sync_slot: 10 },
    { id: 'c2', user_id: 'u1', provider: 'malvo', provider_connection_id: 'item-2', sync_slot: 20 },
    { id: 'c2b', user_id: 'u1', provider: 'malvo', provider_connection_id: 'item-2', sync_slot: 20 }
  ];
  const plan = buildOpenFinanceCyclePlan(conns, {
    cycleLabel: 'morning', bucket: '2026-12-29:morning',
    runAfterFor: (c) => `slot-${c.sync_slot}`
  });
  assert.equal(plan.length, 2); // duplicata do mesmo item não entra 2x
  assert.ok(plan.every((j) => j.type === JOB_TYPES.SYNC_CONNECTION));
  assert.ok(plan.every((j) => j.maxAttempts === 3));
  assert.equal(plan[0].runAfter, 'slot-10');
  assert.match(plan[0].idempotencyKey, /sync_connection:malvo:item-1:2026-12-29:morning/);
});

function fakeRequestFn(store) {
  return async (path, opts = {}) => {
    const respond = (rows, ok = true, status = 200) => ({
      ok, status,
      json: async () => rows,
      text: async () => JSON.stringify(rows)
    });
    if (path.startsWith('/open_finance_connections?')) {
      const m = /provider_connection_id=eq\.([^&]+)/.exec(path);
      const row = store.connections.find((c) => c.provider_connection_id === decodeURIComponent(m[1]));
      return respond(row ? [row] : []);
    }
    if (path === '/open_finance_connections' && opts.method === 'POST') {
      const row = { id: `id-${store.connections.length + 1}`, ...JSON.parse(opts.body) };
      store.connections.push(row);
      return respond([row], true, 201);
    }
    if (path.startsWith('/open_finance_connections?id=') && opts.method === 'PATCH') {
      const id = decodeURIComponent(path.split('id=eq.')[1]);
      const row = store.connections.find((c) => c.id === id);
      Object.assign(row, JSON.parse(opts.body));
      return respond([row]);
    }
    if (path === '/sync_runs' && opts.method === 'POST') {
      const row = { id: `run-${store.runs.length + 1}`, ...JSON.parse(opts.body) };
      store.runs.push(row);
      return respond([row], true, 201);
    }
    if (path.startsWith('/sync_runs?id=') && opts.method === 'PATCH') {
      const id = decodeURIComponent(path.split('id=eq.')[1]);
      const row = store.runs.find((r) => r.id === id);
      Object.assign(row, JSON.parse(opts.body));
      return respond([row]);
    }
    return respond([], false, 404);
  };
}

test('controle: ensure cria com slot, sync_run abre e fecha com contadores', async () => {
  const store = { connections: [], runs: [] };
  const control = createOpenFinanceControl(fakeRequestFn(store));
  const conn = await control.ensureConnection({ userId: 'u1', provider: 'malvo', providerConnectionId: 'item-9', institutionName: 'Banco X' });
  assert.ok(conn.id);
  assert.ok(conn.sync_slot >= 0 && conn.sync_slot <= 59);
  const again = await control.ensureConnection({ userId: 'u1', provider: 'malvo', providerConnectionId: 'item-9' });
  assert.equal(again.id, conn.id);
  assert.equal(store.connections.length, 1);

  const runId = await control.startSyncRun({ connectionId: conn.id, userId: 'u1', cycleLabel: 'morning' });
  assert.ok(runId);
  await control.finishSyncRun(runId, { status: 'success', itemsFetched: 40, itemsInserted: 3, itemsUpdated: 1, apiCallsCount: 5 });
  const run = store.runs.find((r) => r.id === runId);
  assert.equal(run.status, 'success');
  assert.equal(run.items_inserted, 3);
  assert.ok(run.finished_at);
});
