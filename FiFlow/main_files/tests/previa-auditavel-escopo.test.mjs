// Prévia auditável: grupo de/para bate com itens individuais, escopo
// explícito e consistente, destino gravado = destino exibido, e sobrenome
// "Paes" não vira Padaria. Store sintética; nenhum dado real.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const S = require('../assets/js/fiflow-safe-operations.js');
const engine = require('../assets/js/fiflow-categorization-engine.js');

function makeStore() {
  return {
    accounts: [{ id: 'acc', name: 'Banco', type: 'checking', openFinance: true }],
    userRules: [],
    transactions: [
      { id: 'tx-of-1', pluggyTransactionId: 'p1', openFinance: true, hash: 'of-p1', accountId: 'acc', date: '2026-01-01', description: 'DROGARIA SAO PAULO', amount: -50, cat: 'Outros', status: 'Liquidado' },
      { id: 'tx-of-2', pluggyTransactionId: 'p2', openFinance: true, hash: 'of-p2', accountId: 'acc', date: '2027-02-01', description: 'DROGARIA SAO PAULO', amount: -30, cat: 'Outros', status: 'Pendente' },
      { id: 'tx-of-3', pluggyTransactionId: 'p3', openFinance: true, hash: 'of-p3', accountId: 'acc', date: '2026-01-03', description: 'PIX ENVIADO Rafael Rodrigues Paes', amount: -1600, cat: 'Outros', status: 'Liquidado' },
      { id: 'tx-of-4', pluggyTransactionId: 'p4', openFinance: true, hash: 'of-p4', accountId: 'acc', date: '2026-01-04', description: 'PATIMY PAES E DOCES', amount: -33.14, cat: 'Supermercado', status: 'Liquidado' },
      { id: 'tx-of-5', pluggyTransactionId: 'p5', openFinance: true, hash: 'of-p5', accountId: 'acc', date: '2026-01-05', description: 'MOYA JOALHEIROS', amount: -7000, cat: 'Outros', status: 'Liquidado', deletedAt: '2026-01-06T00:00:00Z' }
    ]
  };
}

test('grupo de/para carrega itens individuais que somam o grupo', () => {
  const preview = S.buildRecategorizationPreview(makeStore(), { now: '2026-12-24T12:00:00Z' });
  for (const bucket of [preview.apply, preview.suggestions]) {
    for (const group of bucket.byFromTo) {
      assert.equal(group.items.length, group.count, `${group.from} -> ${group.to}`);
      const abs = group.items.reduce((s, i) => s + Math.abs(i.amount), 0);
      assert.equal(Math.round(abs * 100) / 100, group.absoluteTotal);
      for (const item of group.items) {
        assert.equal(item.from, group.from);
        assert.equal(item.to, group.to);
        assert.ok(item.description && item.date && item.justification);
      }
    }
    const groupedIds = bucket.byFromTo.flatMap((g) => g.items.map((i) => i.id)).sort();
    assert.deepEqual(groupedIds, bucket.items.map((i) => i.id).sort());
  }
});

test('escopo explícito e idêntico entre recategorização e limpeza', () => {
  const store = makeStore();
  const recat = S.buildRecategorizationPreview(store, { now: '2026-12-24T12:00:00Z' });
  const del = S.buildDeletionPreview(store, { now: '2026-12-24T12:00:00Z' });
  assert.equal(recat.scope.totalInStore, 5);
  assert.equal(recat.scope.analyzed, 4);
  assert.equal(recat.scope.softDeletedExcluded, 1);
  assert.equal(recat.scope.futureDated, 1);
  assert.equal(recat.scope.byStatus.Pendente, 1);
  assert.equal(recat.scope.byStatus.Liquidado, 3);
  assert.deepEqual(del.scope, recat.scope);
  assert.equal(del.totalAnalyzed, recat.totalAnalyzed);
  assert.match(recat.scope.label, /pendentes e parcelas futuras/);
});

test('destino gravado é exatamente o destino exibido na prévia', () => {
  const store = makeStore();
  const preview = S.buildRecategorizationPreview(store, { now: '2026-12-24T12:00:00Z' });
  const displayed = new Map(preview.apply.items.map((i) => [i.id, i.to]));
  const result = S.applyRecategorization(store, {
    now: '2026-12-24T12:00:00Z',
    confirmationText: `APLICAR ${preview.apply.count}`
  });
  assert.equal(result.appliedCount, preview.apply.count);
  for (const [id, to] of displayed) {
    assert.equal(store.transactions.find((t) => t.id === id).cat, to);
  }
});

test('sobrenome Paes não vira Padaria; PAES E DOCES continua padaria', () => {
  const person = engine.classifyTransaction(
    { description: 'PIX ENVIADO Rafael Rodrigues Paes', amount: -1600, cat: 'Outros' }, {});
  assert.notEqual(person.category, 'Padaria');
  assert.equal(person.action, 'perguntar_usuario');
  const bakery = engine.classifyTransaction(
    { description: 'PATIMY PAES E DOCES', amount: -33.14, cat: 'Supermercado' }, {});
  assert.equal(bakery.category, 'Padaria');
  assert.equal(bakery.action, 'sugerir');
});
