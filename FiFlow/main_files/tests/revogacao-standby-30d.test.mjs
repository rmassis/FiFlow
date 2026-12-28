// Standby pós-revogação de consentimento (27/12/2026):
// revogar some com a conta de UI/agregações/análises/Copiloto na hora,
// mantém o histórico em standby por 30 dias sem uso, reconectar o mesmo
// item restaura, e o purge só apaga após 30 dias — com isolamento por
// usuário em todas as etapas.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import selectors from '../assets/js/fiflow-selectors.js';
import {
  applyStandbyToStore,
  restoreStandbyInStore,
  selectExpiredStandbyConnections,
  standbyExclusionForStore,
  isTransactionInStandby,
  standbyPurgeAfter,
  STANDBY_RETENTION_DAYS
} from '../api/_lib/connection-standby.js';

const REF = new Date('2026-12-27T21:00:00Z');
const NOW = '2026-12-27T21:00:00.000Z';

function fixtureStore() {
  return {
    accounts: [
      { id: 'acc-picpay', bank: 'PicPay', name: 'PicPay', type: 'checking', openFinance: true, itemId: 'item-picpay', pluggyBalance: 500 },
      { id: 'acc-inter', bank: 'Inter', name: 'Inter', type: 'checking', openFinance: true, itemId: 'item-inter', pluggyBalance: 900 }
    ],
    transactions: [
      { id: 'tx-pic-1', accountId: 'acc-picpay', amount: -100, data: '2026-12-20', date: '2026-12-20', description: 'Compra PicPay', cat: 'Compras', openFinance: true },
      { id: 'tx-pic-2', accountId: 'acc-picpay', amount: 50, data: '2026-12-21', date: '2026-12-21', description: 'Pix PicPay', cat: 'Outros Recebimentos', openFinance: true },
      { id: 'tx-int-1', accountId: 'acc-inter', amount: -30, data: '2026-12-20', date: '2026-12-20', description: 'Compra Inter', cat: 'Compras', openFinance: true }
    ],
    contasPagar: [],
    _connections: [
      { item_id: 'item-picpay', bank_name: 'PicPay', connection_status: 'connected', is_active: true, metadata: {} },
      { item_id: 'item-inter', bank_name: 'Inter', connection_status: 'connected', is_active: true, metadata: {} }
    ]
  };
}

test('prazo de standby é de 30 dias', () => {
  assert.equal(STANDBY_RETENTION_DAYS, 30);
  assert.equal(standbyPurgeAfter(NOW), '2027-01-26T21:00:00.000Z');
});

test('revogar marca standby sem apagar histórico nenhum', () => {
  const store = fixtureStore();
  const summary = applyStandbyToStore(store, 'item-picpay', NOW);
  assert.equal(summary.accountCount, 1);
  assert.equal(summary.txCount, 2);
  assert.equal(summary.purgeAfter, '2027-01-26T21:00:00.000Z');
  // Histórico continua inteiro no store.
  assert.equal(store.accounts.length, 2);
  assert.equal(store.transactions.length, 3);
  const acc = store.accounts.find((a) => a.id === 'acc-picpay');
  assert.equal(acc.standby, true);
  assert.equal(acc.status, 'standby');
  // Conta de outro item intacta.
  assert.equal(store.accounts.find((a) => a.id === 'acc-inter').standby, undefined);
});

test('modelo canônico (Painel/Copiloto) exclui standby de contas, saldos e lançamentos', () => {
  const store = fixtureStore();
  const before = selectors.buildNormalizedModel({ store }, REF);
  const totalBefore = before.lancamentos.length;
  applyStandbyToStore(store, 'item-picpay', NOW);
  const model = selectors.buildNormalizedModel({ store }, REF);
  assert.equal(model.lancamentos.length, totalBefore - 2);
  assert.ok(model.lancamentos.every((l) => l.contaId !== 'acc-picpay'));
  assert.ok(model.contas.every((c) => c.id !== 'acc-picpay'));
  assert.ok(model.contas.some((c) => c.id === 'acc-inter'));
  const institutions = selectors.selectOpenFinanceInstitutions(store, REF);
  assert.ok(institutions.every((i) => i.bankName !== 'PicPay'));
});

test('standby via _connections (metadata) também exclui, mesmo sem flag na conta', () => {
  const store = fixtureStore();
  store._connections = store._connections.map((c) => (
    c.item_id === 'item-picpay'
      ? { ...c, is_active: false, connection_status: 'disconnected', metadata: { standby: true, revokedAt: NOW, purgeAfter: standbyPurgeAfter(NOW) } }
      : c
  ));
  const model = selectors.buildNormalizedModel({ store }, REF);
  assert.ok(model.contas.every((c) => c.id !== 'acc-picpay'));
  assert.ok(model.lancamentos.every((l) => l.contaId !== 'acc-picpay'));
});

test('reconectar o mesmo item restaura contas e lançamentos ao estado anterior', () => {
  const store = fixtureStore();
  applyStandbyToStore(store, 'item-picpay', NOW);
  const restored = restoreStandbyInStore(store, 'item-picpay', '2026-12-30T10:00:00.000Z');
  assert.equal(restored.accountCount, 1);
  assert.equal(restored.txCount, 2);
  const acc = store.accounts.find((a) => a.id === 'acc-picpay');
  assert.equal(acc.standby, undefined);
  assert.equal(acc.status, 'active');
  const tx = store.transactions.find((t) => t.id === 'tx-pic-1');
  assert.equal(tx.standbyConnection, undefined);
  assert.equal(tx.excludedFromAnalytics, false);
  const model = selectors.buildNormalizedModel({ store }, REF);
  assert.ok(model.contas.some((c) => c.id === 'acc-picpay'));
  assert.equal(model.lancamentos.length, 3);
});

test('purge só seleciona standby vencido — nunca antes dos 30 dias', () => {
  const rows = [
    { id: 'c1', user_id: 'user-a', item_id: 'item-picpay', metadata: { standby: true, revokedAt: NOW, purgeAfter: '2027-01-26T21:00:00.000Z' } },
    { id: 'c2', user_id: 'user-a', item_id: 'item-inter', metadata: { standby: true, revokedAt: NOW, purgeAfter: '2027-02-10T21:00:00.000Z' } },
    { id: 'c3', user_id: 'user-b', item_id: 'item-outro', metadata: { standby: true, revokedAt: NOW, purgeAfter: '2027-01-01T00:00:00.000Z' } },
    { id: 'c4', user_id: 'user-b', item_id: 'item-ativo', metadata: {} }
  ];
  const at29 = selectExpiredStandbyConnections(rows, '2027-01-25T21:00:00.000Z');
  assert.deepEqual(at29.map((r) => r.itemId), ['item-outro']);
  const at31 = selectExpiredStandbyConnections(rows, '2027-01-27T21:00:00.000Z');
  assert.deepEqual(at31.map((r) => r.itemId).sort(), ['item-outro', 'item-picpay']);
});

test('isolamento: standby do usuário A não toca contas/lançamentos do usuário B', () => {
  const storeA = fixtureStore();
  const storeB = fixtureStore();
  applyStandbyToStore(storeA, 'item-picpay', NOW);
  const modelB = selectors.buildNormalizedModel({ store: storeB }, REF);
  assert.equal(modelB.lancamentos.length, 3);
  assert.ok(modelB.contas.some((c) => c.id === 'acc-picpay'));
  const exclusionB = standbyExclusionForStore(storeB);
  assert.equal(exclusionB.accountIds.size, 0);
  assert.equal(isTransactionInStandby(storeB.transactions[0], exclusionB), false);
  const exclusionA = standbyExclusionForStore(storeA);
  assert.equal(isTransactionInStandby(storeA.transactions[0], exclusionA), true);
  assert.equal(isTransactionInStandby(storeA.transactions[2], exclusionA), false);
});

test('migração cria auditoria com RLS de dono e exceção única de purge no raw', () => {
  const sql = fs.readFileSync(new URL('../supabase/migrations/20261227_connection_standby.sql', import.meta.url), 'utf8');
  assert.match(sql, /create table if not exists public\.connection_purge_audit/);
  assert.match(sql, /connection_purge_audit_owner[\s\S]*for select using \(auth\.uid\(\) = user_id\)/);
  assert.match(sql, /bc\.metadata ->> 'standby' = 'true'/);
  assert.match(sql, /purgeAfter/);
});

test('disconnect não apaga mais nada: standby é o único caminho, purge é do cron', () => {
  const src = fs.readFileSync(new URL('../api/_lib/handlers/pluggy-disconnect.js', import.meta.url), 'utf8');
  assert.match(src, /applyStandbyToStore/);
  assert.doesNotMatch(src, /purgeHistoricalData/);
  const syncSrc = fs.readFileSync(new URL('../api/sync.js', import.meta.url), 'utf8');
  assert.match(syncSrc, /purgeExpiredStandbyConnections/);
  const vercel = JSON.parse(fs.readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.ok(Array.isArray(vercel.crons) && vercel.crons.some((c) => c.path.startsWith('/api/sync')));
});
