// Determinismo da prévia: mesma base => mesma prévia (N vezes, qualquer
// ordem de array); base mudou => fingerprint muda e aplicar com a prévia
// velha é recusado (PREVIEW_STALE), mesmo com a contagem coincidindo
// (o caso real 28 = 28 com itens diferentes). Store sintética.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const S = require('../assets/js/fiflow-safe-operations.js');

const NOW = '2026-12-24T12:00:00Z';

function makeStore() {
  return {
    accounts: [{ id: 'acc', name: 'Banco', type: 'checking', openFinance: true }],
    userRules: [
      { id: 'r1', pattern: 'ANTONIA', cat: 'Restaurante', priority: 10 }
    ],
    transactions: [
      { id: 't1', pluggyTransactionId: 'p1', openFinance: true, hash: 'of-p1', accountId: 'acc', date: '2026-01-01', description: 'DROGASIL', amount: -50, cat: 'Outros', status: 'Liquidado' },
      { id: 't2', pluggyTransactionId: 'p2', openFinance: true, hash: 'of-p2', accountId: 'acc', date: '2026-01-02', description: 'PIX ENVIADO Joao Silva', amount: -100, cat: 'Outros', status: 'Liquidado' },
      { id: 't3', pluggyTransactionId: 'p3', openFinance: true, hash: 'of-p3', accountId: 'acc', date: '2026-01-03', description: 'MOYA JOALHEIROS', amount: -7000, cat: 'Joalheria e Relógios', status: 'Liquidado', userEditedCat: true, categorySource: 'manual' }
    ]
  };
}

test('prévia N vezes na mesma base é idêntica, fingerprint inclusive', () => {
  const store = makeStore();
  const runs = Array.from({ length: 10 }, () =>
    JSON.stringify(S.buildRecategorizationPreview(store, { now: NOW })));
  assert.equal(new Set(runs).size, 1);
  const preview = S.buildRecategorizationPreview(store, { now: NOW });
  assert.match(preview.baseFingerprint, /^bf-[0-9a-f]{16}$/);
  // Prévia não muta a base.
  assert.equal(S.baseFingerprint(store), preview.baseFingerprint);
});

test('fingerprint independe da ordem dos arrays', () => {
  const a = makeStore();
  const b = makeStore();
  b.transactions.reverse();
  assert.equal(S.baseFingerprint(a), S.baseFingerprint(b));
  const pa = S.buildRecategorizationPreview(a, { now: NOW });
  const pb = S.buildRecategorizationPreview(b, { now: NOW });
  assert.equal(pa.apply.count, pb.apply.count);
  assert.equal(pa.identificationQuestions.count, pb.identificationQuestions.count);
  assert.deepEqual(pa.apply.byFromTo, pb.apply.byFromTo);
});

test('mudança de categoria/descrição/regra muda o fingerprint', () => {
  const base = S.baseFingerprint(makeStore());
  const byCat = makeStore(); byCat.transactions[0].cat = 'Farmácia';
  const byDesc = makeStore(); byDesc.transactions[0].description = 'OUTRA COISA';
  const byRule = makeStore(); byRule.userRules[0].cat = 'Padaria';
  const byAmount = makeStore(); byAmount.transactions[0].amount = -51;
  for (const variant of [byCat, byDesc, byRule, byAmount]) {
    assert.notEqual(S.baseFingerprint(variant), base);
  }
});

test('aplicar com prévia velha é recusado mesmo com contagem igual', () => {
  // Base A: aplica 1 (Joalheria). Base B: aplica 1 (Farmácia). APLICAR 1
  // confere nas duas — só o fingerprint separa.
  const a = makeStore();
  a.transactions[0].cat = 'Farmácia';
  a.transactions[2].userEditedCat = false;
  a.transactions[2].categorySource = 'auto';
  a.transactions[2].cat = 'Outros';
  a.transactions[2].description = 'ANTONIA'; // regra do usuário: fonte validada, aplica 1
  const previewA = S.buildRecategorizationPreview(a, { now: NOW });
  assert.equal(previewA.apply.count, 1);

  const b = makeStore();
  const previewB = S.buildRecategorizationPreview(b, { now: NOW });
  assert.equal(previewB.apply.count, 1);
  assert.notEqual(previewA.baseFingerprint, previewB.baseFingerprint);

  assert.throws(
    () => S.applyRecategorization(b, {
      now: NOW,
      confirmationText: previewA.confirmationText,
      baseFingerprint: previewA.baseFingerprint
    }),
    (err) => err.code === 'PREVIEW_STALE');
  // Nada foi aplicado na recusa.
  assert.equal(b.transactions[0].cat, 'Outros');
  assert.equal((b.operationSnapshots || []).length, 0);
});

test('aplicar com fingerprint atual funciona e grava no snapshot', () => {
  const store = makeStore();
  const preview = S.buildRecategorizationPreview(store, { now: NOW });
  const result = S.applyRecategorization(store, {
    now: NOW,
    confirmationText: preview.confirmationText,
    baseFingerprint: preview.baseFingerprint
  });
  assert.equal(result.appliedCount, preview.apply.count);
  assert.equal(store.operationSnapshots[0].summary.baseFingerprint, preview.baseFingerprint);
});

test('prévia de limpeza carrega fingerprint e soft-delete velho é recusado', () => {
  const store = makeStore();
  store.transactions.push({
    id: 'tx-manual-1', accountId: 'acc', date: '2026-01-04',
    description: 'Digitado a mao', amount: -10, cat: 'Outros', status: 'Liquidado'
  });
  const preview = S.buildDeletionPreview(store, { now: NOW });
  assert.equal(preview.baseFingerprint, S.baseFingerprint(store));
  store.transactions[0].cat = 'Farmácia'; // base mudou (sync/outra aba)
  assert.throws(
    () => S.softDeleteByBuckets(store, {
      now: NOW, confirmationText: 'APAGAR 1', baseFingerprint: preview.baseFingerprint
    }),
    (err) => err.code === 'PREVIEW_STALE');
  assert.equal(store.transactions.at(-1).deletedAt, undefined);
});
