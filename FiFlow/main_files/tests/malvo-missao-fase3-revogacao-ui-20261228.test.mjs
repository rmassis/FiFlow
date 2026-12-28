// Missão Malvo — Fase 3 (28/12/2026): revogação de excedentes no
// billing, fim do sync manual (backend + frontend) e card de conexão
// com status/última/próxima atualização + contador X de N.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { selectExcessConnections, createOpenFinanceRevoke } from '../api/_lib/openfinance-revoke.js';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('selectExcessConnections: mantém as mais antigas até o limite', () => {
  const conns = [
    { id: 'c3', created_at: '2026-12-03T00:00:00Z' },
    { id: 'c1', created_at: '2026-12-01T00:00:00Z' },
    { id: 'c2', created_at: '2026-12-02T00:00:00Z' }
  ];
  const { keep, excess } = selectExcessConnections(conns, 1);
  assert.deepEqual(keep.map((c) => c.id), ['c1']);
  assert.deepEqual(excess.map((c) => c.id), ['c2', 'c3']);
  assert.equal(selectExcessConnections(conns, null).excess.length, 0);
  assert.equal(selectExcessConnections(conns, 0).keep.length, 0);
});

function fakeRevokeStore(rows) {
  const calls = { deleted: [], patched: [] };
  const requestFn = async (path, opts = {}) => {
    const respond = (r, ok = true) => ({ ok, status: ok ? 200 : 404, json: async () => r, text: async () => '' });
    if (path.startsWith('/open_finance_connections?') && !opts.method) return respond(rows);
    if (path.startsWith('/open_finance_connections?id=') && opts.method === 'PATCH') {
      calls.patched.push(JSON.parse(opts.body));
      return respond([{}]);
    }
    if (path.startsWith('/bank_connections?') && opts.method === 'PATCH') return respond([{}]);
    return respond([], false);
  };
  return { requestFn, calls };
}

test('revokeExcessForUser: revoga no provedor e marca revoked; admin nunca', async () => {
  const rows = [
    { id: 'c1', user_id: 'u1', provider: 'malvo', provider_connection_id: 'item-1', created_at: '2026-12-01T00:00:00Z', institution_name: 'Banco A' },
    { id: 'c2', user_id: 'u1', provider: 'malvo', provider_connection_id: 'item-2', created_at: '2026-12-02T00:00:00Z', institution_name: 'Banco B' },
    { id: 'c3', user_id: 'u1', provider: 'pluggy', provider_connection_id: 'item-3', created_at: '2026-12-03T00:00:00Z', institution_name: 'Banco C' }
  ];
  const { requestFn, calls } = fakeRevokeStore(rows);
  const deleted = [];
  const revoke = createOpenFinanceRevoke({
    requestFn,
    deleteByProvider: {
      malvo: async (id) => { deleted.push(`malvo:${id}`); },
      pluggy: async (id) => { deleted.push(`pluggy:${id}`); }
    }
  });
  const r = await revoke.revokeExcessForUser({ userId: 'u1', newLimit: 1, reason: 'plan_pro_to_premium' });
  assert.equal(r.kept, 1);
  assert.deepEqual(r.revoked.map((x) => x.connectionId), ['c2', 'c3']);
  assert.deepEqual(deleted, ['malvo:item-2', 'pluggy:item-3']);
  assert.equal(calls.patched.filter((p) => p.status === 'revoked').length, 2);

  const admin = await revoke.revokeExcessForUser({ userId: 'u1', newLimit: 0, isUnlimited: true });
  assert.equal(admin.skipped, true);
  assert.equal(admin.reason, 'admin_unlimited');
});

test('revokeExcessForUser: falha no provedor NÃO marca revoked', async () => {
  const rows = [
    { id: 'c1', user_id: 'u1', provider: 'malvo', provider_connection_id: 'item-1', created_at: '2026-12-01T00:00:00Z' },
    { id: 'c2', user_id: 'u1', provider: 'malvo', provider_connection_id: 'item-2', created_at: '2026-12-02T00:00:00Z' }
  ];
  const { requestFn, calls } = fakeRevokeStore(rows);
  const revoke = createOpenFinanceRevoke({
    requestFn,
    deleteByProvider: { malvo: async () => { throw new Error('provider 500'); }, pluggy: async () => {} }
  });
  const r = await revoke.revokeExcessForUser({ userId: 'u1', newLimit: 1 });
  assert.equal(r.revoked.length, 0);
  assert.equal(r.errors.length, 1);
  assert.equal(calls.patched.length, 0);
});

test('webhook Asaas chama a revogação após mudança de plano aplicada', () => {
  const wh = read('../api/_lib/handlers/webhooks-asaas.js');
  assert.match(wh, /revokeExcessForUser/);
  assert.match(wh, /revokeExcessAfterPlanChange/);
  assert.match(wh, /isUnlimited/);
});

test('sync manual bloqueado nos endpoints de usuário', () => {
  assert.match(read('../api/_lib/handlers/pluggy-sync.js'), /MANUAL_SYNC_DISABLED/);
  assert.match(read('../api/_lib/handlers/malvo-sync.js'), /MANUAL_SYNC_DISABLED/);
  assert.match(read('../api/sync.js'), /MANUAL_SYNC_DISABLED/);
  // malvo-sync continua permitindo a PRIMEIRA sincronização (registro)
  assert.match(read('../api/_lib/handlers/malvo-sync.js'), /bank_connections\?user_id=eq/);
});

test('frontend: sem botão de sincronizar; card com status e próximo ciclo; contador X de N', () => {
  const integrations = read('../integrations.html');
  assert.doesNotMatch(integrations, /fiflowSyncAllBtn/);
  assert.doesNotMatch(integrations, /Sincronizar Tudo/);

  const data = read('../assets/js/fiflow-data.js');
  assert.doesNotMatch(data, /fiflow-item-sync-btn/);
  assert.doesNotMatch(data, /fiflow-sync-card-btn/);
  assert.match(data, /Próxima atualização automática/);
  assert.match(data, /Última atualização:/);
  assert.match(data, /de \$\{bankLimit\} /);
  assert.match(data, /refresh fora de ciclo está DESLIGADO|DESLIGADO/);

  const selectors = read('../assets/js/fiflow-selectors.js');
  assert.match(selectors, /missionStatus/);
  assert.match(selectors, /Reconexão necessária/);
  assert.match(selectors, /nextSyncLabel/);
  // Reconectar continua existindo (só para reconexão)
  assert.match(data, /fiflow-item-reconnect-btn/);
});
