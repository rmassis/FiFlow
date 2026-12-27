import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMerchantResidue, classifyMerchantsWithLuna, validateAiResults,
  buildHistoricalPreview, enqueueAiCategorization, processAiCategorizationQueue,
  sanitizeMerchantName, taxonomyPair, evaluateGoldenSet
} from '../api/_lib/ai-categorization.js';

const store = () => ({
  accounts: [{ id: 'a', type: 'checking' }],
  userRules: [{ id: 'r1', pattern: 'ANTONIA', cat: 'Restaurante', priority: 1 }],
  transactions: [
    { id: '1', accountId: 'a', date: '2026-12-01', description: 'LOJA XYZ COMERCIO 12345678000199', cat: 'Outros', amount: -120, direction: 'outflow', merchantKey: 'LOJAXYZCOMERCIO', status: 'efetivado' },
    { id: '2', accountId: 'a', date: '2026-12-02', description: 'LOJA XYZ COMERCIO', cat: 'Outros', amount: -80, direction: 'outflow', merchantKey: 'LOJAXYZCOMERCIO', status: 'efetivado' },
    { id: '3', accountId: 'a', date: '2026-12-03', description: 'PIX ENVIADO Maria Silva', cat: 'Outros', amount: -100, direction: 'outflow', needsIdentification: true, status: 'efetivado' },
    { id: '4', accountId: 'a', date: '2026-12-04', description: 'ANTONIA', cat: 'Restaurante', amount: -50, direction: 'outflow', categorySource: 'rule', ruleAppliedId: 'r1', status: 'efetivado' },
    { id: '5', accountId: 'a', date: '2026-12-05', description: 'DROGARIA SAO PAULO', cat: 'Farmácia', amount: -60, direction: 'outflow', userEditedCat: true, categorySource: 'manual', status: 'efetivado' }
  ]
});

test('taxonomia categoria+subcategoria e payload sem documento', () => {
  assert.deepEqual(taxonomyPair('Supermercado'), { category: 'Alimentação', subcategory: 'Supermercado' });
  assert.equal(sanitizeMerchantName('LOJA 12.345.678/0001-99 XYZ'), 'LOJA XYZ');
  const r = buildMerchantResidue(store());
  assert.equal(r.aiCandidates.length, 1);
  assert.equal(r.aiCandidates[0].count, 2);
  assert.doesNotMatch(r.aiCandidates[0].displayName, /\d{5,}/);
  assert.equal(r.personQueue.length, 1);
  assert.equal(r.stats.preservedManualRule, 2);
});

test('Luna em lote por comerciante, enum fechado, pessoa/abstenção fora', async () => {
  const s = store();
  const { aiCandidates } = buildMerchantResidue(s);
  let payload;
  const fetchFn = async (url, opts) => {
    payload = JSON.parse(opts.body);
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ results: [
      { id: 0, category: 'Compras', subcategory: 'Compras Online', confidence: 0.93, justification: 'loja' },
      { id: 99, subcategory: 'Inventada', confidence: 0.99 }
    ] }) } }] }) };
  };
  const out = await classifyMerchantsWithLuna(aiCandidates, { apiKey: 'test', fetchFn });
  assert.equal(out.calls, 1);
  assert.equal(out.suggestions.get('LOJAXYZCOMERCIO|outflow').category, 'Compras');
  assert.equal(out.suggestions.get('LOJAXYZCOMERCIO|outflow').shadow, true);
  assert.doesNotMatch(JSON.stringify(payload), /Maria|12345678/);
  const bad = validateAiResults(aiCandidates, [{ id: 0, subcategory: 'Salário', confidence: 0.99 }]);
  assert.equal(bad.suggestions.size, 0);
});

test('fila pós-sync + cache + prévia histórica sem aplicar', async () => {
  const s = store();
  const q = enqueueAiCategorization(s, '2026-12-27T00:00:00Z');
  assert.equal(q.status, 'pending');
  assert.equal(q.candidateGroups, 1);
  const fetchFn = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ results: [
    { id: 0, subcategory: 'Compras Online', confidence: 0.93, justification: 'loja' }
  ] }) } }] }) });
  const processed = await processAiCategorizationQueue(s, { apiKey: 'test', fetchFn });
  assert.equal(processed.suggestions.size, 1);
  assert.ok(Object.keys(s.aiCategoryCache).length >= 1);
  const preview = buildHistoricalPreview(s, processed.suggestions);
  assert.equal(preview.executed, false);
  assert.equal(preview.preservedManualCategory.count, 1);
  assert.equal(preview.preservedRuleCategory.count, 1);
  // Luna em sombra: sugestão nunca entra no balde aplicar.
  assert.equal(preview.apply.count, 0);
  assert.equal(preview.suggestions.count, 2);
  assert.equal(preview.ai.shadow, true);
  assert.equal(preview.outros.beforeTx, 3);
  assert.equal(preview.outros.afterAutoTx, 3);
  assert.equal(preview.outros.afterAutoPlusSuggestionsTx, 1);
  assert.equal(s.transactions[0].cat, 'Outros');
});

test('golden set sem vazamento avalia motor determinístico', () => {
  const s = store();
  s.transactions.push({ id: '6', accountId: 'a', date: '2026-12-06', description: 'DROGASHOP', cat: 'Farmácia', amount: -40, direction: 'outflow', categorySource: 'manual', userEditedCat: true, status: 'efetivado' });
  const ev = evaluateGoldenSet(s);
  assert.ok(ev.groups >= 2);
  assert.ok(ev.coverage >= 0);
});
