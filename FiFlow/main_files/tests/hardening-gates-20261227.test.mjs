import test from 'node:test';
import assert from 'node:assert/strict';
import safeOps from '../assets/js/fiflow-safe-operations.js';
import { buildMerchantResidue, classifyMerchantsWithLuna, suggestionKey } from '../api/_lib/ai-categorization.js';

const tx = (id, description, cat, amount, extra = {}) => ({
  id, accountId: 'a', date: '2026-12-01', description, cat, amount,
  direction: amount >= 0 ? 'inflow' : 'outflow', status: 'efetivado', ...extra
});
const ruleStore = () => ({ userRules: [{ id: 'r1', pattern: 'ANTONIA', cat: 'Restaurante', priority: 1 }],
  transactions: [tx('1', 'ANTONIA', 'Outros', -50), tx('2', 'ANTONIA LOJA', 'Outros', -70)] });

test('pessoa OR: grupo misto inteiro fora da IA, qualquer ordem', async () => {
  for (const order of [0, 1]) {
    const pair = [
      tx('c', 'LOJA XYZ COMERCIO', 'Outros', -120, { merchantKey: 'MESMA' }),
      tx('p', 'PIX ENVIADO Maria Silva', 'Outros', -100, { merchantKey: 'MESMA' })
    ];
    if (order) pair.reverse();
    const store = { userRules: [], transactions: pair };
    const residue = buildMerchantResidue(store);
    assert.equal(residue.aiCandidates.length, 0);
    assert.equal(residue.personQueue.length, 1);
    assert.equal(residue.personQueue[0].mixed, true);
    let called = false;
    const out = await classifyMerchantsWithLuna(residue.personQueue, {
      apiKey: 'test', fetchFn: async () => { called = true; throw new Error('não devia chamar'); }
    });
    assert.equal(called, false);
    assert.equal(out.suggestions.size, 0);
    // Sugestão externa/cache para o grupo misto não vaza na prévia.
    const ai = new Map([[suggestionKey('MESMA', 'outflow'),
      { category: 'Compras', subcategory: 'Compras Online', confidence: 0.99, source: 'ai', shadow: true }]]);
    const preview = safeOps.buildRecategorizationPreview(store, { aiSuggestionsByMerchantKey: ai });
    assert.ok(!preview.suggestions.items.some((i) => i.source === 'ai'));
    assert.ok(!preview.apply.items.some((i) => i.source === 'ai'));
  }
});

test('previewDigest amarra itens e apply é idempotente no retry', () => {
  const store = ruleStore();
  const preview = safeOps.buildRecategorizationPreview(store);
  assert.ok(preview.previewDigest.startsWith('pd-'));
  assert.equal(safeOps.previewDigest(preview), preview.previewDigest);
  const args = { confirmationText: preview.confirmationText, baseFingerprint: preview.baseFingerprint,
    previewDigest: preview.previewDigest, idempotencyKey: 'req-1', now: '2026-12-27T00:00:00Z' };
  const first = safeOps.applyRecategorization(store, args);
  assert.equal(first.appliedCount, 2);
  const snaps = store.operationSnapshots.length;
  const retry = safeOps.applyRecategorization(store, args); // base já mudou pelo apply
  assert.equal(retry.idempotent, true);
  assert.equal(retry.batchId, first.batchId);
  assert.equal(retry.appliedCount, 2);
  assert.equal(store.operationSnapshots.length, snaps);
  // Digest divergente sem idempotência prévia é recusado.
  const store2 = ruleStore();
  const p2 = safeOps.buildRecategorizationPreview(store2);
  assert.throws(() => safeOps.applyRecategorization(store2, {
    confirmationText: p2.confirmationText, baseFingerprint: p2.baseFingerprint, previewDigest: 'pd-errado'
  }), (e) => e.code === 'PREVIEW_STALE');
  assert.equal(store2.transactions[0].cat, 'Outros');
});

test('undo não sobrescreve edição posterior e é idempotente', () => {
  const store = ruleStore();
  const preview = safeOps.buildRecategorizationPreview(store);
  const applied = safeOps.applyRecategorization(store, {
    confirmationText: preview.confirmationText, baseFingerprint: preview.baseFingerprint,
    previewDigest: preview.previewDigest, now: '2026-12-27T00:00:00Z' });
  // Usuário corrige a tx 1 depois do lote; tx 2 fica intacta.
  store.transactions[0].cat = 'Mercado';
  store.transactions[0].userEditedCat = true;
  store.transactions[0].categorySource = 'manual';
  const undo = safeOps.restoreBatch(store, { batchId: applied.batchId, confirmationText: 'RESTAURAR' });
  assert.equal(store.transactions[0].cat, 'Mercado'); // edição posterior preservada
  assert.equal(store.transactions[0].userEditedCat, true);
  assert.equal(store.transactions[1].cat, 'Outros'); // intacta restaura
  assert.ok(undo.conflicts.some((c) => c.id === '1'));
  const again = safeOps.restoreBatch(store, { batchId: applied.batchId, confirmationText: 'RESTAURAR' });
  assert.equal(again.idempotent, true);
  assert.equal(store.transactions[0].cat, 'Mercado');
  assert.equal(store.transactions[1].cat, 'Outros');
});
