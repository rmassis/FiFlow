import test from 'node:test';
import assert from 'node:assert/strict';
import safeOps from '../assets/js/fiflow-safe-operations.js';
import {
  buildGoldenV2, evaluateGoldenStratified, checkPreviewInvariants,
  buildHistoricalPreview, wilsonCI, suggestionKey
} from '../api/_lib/ai-categorization.js';

const tx = (id, description, cat, amount, extra = {}) => ({
  id, accountId: 'a', date: '2026-12-01', description, cat, amount,
  direction: amount >= 0 ? 'inflow' : 'outflow', status: 'efetivado', ...extra
});

test('keyword solo e IA sombra nunca entram no balde aplicar', () => {
  const store = { userRules: [], transactions: [
    tx('1', 'RESTAURANTE SABOR', 'Outros', -80),
    tx('2', 'LOJA XYZ COMERCIO', 'Outros', -120, { merchantKey: 'LOJAXYZCOMERCIO' }),
    tx('3', 'ANTONIA', 'Outros', -50)
  ]};
  store.userRules = [{ id: 'r1', pattern: 'ANTONIA', cat: 'Restaurante', priority: 1 }];
  const ai = new Map([[suggestionKey('LOJAXYZCOMERCIO', 'outflow'),
    { category: 'Compras', subcategory: 'Compras Online', confidence: 0.99, source: 'ai', shadow: true }]]);
  const preview = safeOps.buildRecategorizationPreview(store, { aiSuggestionsByMerchantKey: ai });
  assert.ok(preview.apply.items.every((i) => !['keyword', 'ai', 'ai-cache'].includes(i.source)));
  assert.ok(preview.suggestions.items.some((i) => i.source === 'keyword'));
  assert.ok(preview.suggestions.items.some((i) => i.source === 'ai'));
  assert.ok(preview.apply.items.some((i) => i.source === 'rule'));
  assert.equal(preview.reconciliation.countMatches, true);
  assert.equal(preview.reconciliation.signedMatchesToCent, true);
});

test('natureza estrutural não muda em massa e aplicar não vira flag', () => {
  const store = { userRules: [{ id: 'r1', pattern: 'FATURA', cat: 'Pagamento de Fatura', priority: 1 }],
    transactions: [tx('1', 'PAGAMENTO FATURA CARTAO', 'Outros', -500)] };
  const preview = safeOps.buildRecategorizationPreview(store);
  assert.equal(preview.apply.count, 0);
  assert.equal(preview.suggestions.count, 0);
});

test('fingerprint muda com merchantKey/direção e undo restaura igualdade', () => {
  const store = { userRules: [{ id: 'r1', pattern: 'ANTONIA', cat: 'Restaurante', priority: 1 }],
    transactions: [tx('1', 'ANTONIA', 'Outros', -50)] };
  const fp1 = safeOps.baseFingerprint(store);
  store.transactions[0].merchantKey = 'ANTONIA';
  assert.notEqual(safeOps.baseFingerprint(store), fp1);
  const before = JSON.parse(JSON.stringify(store.transactions[0]));
  const preview = safeOps.buildRecategorizationPreview(store);
  const applied = safeOps.applyRecategorization(store, {
    confirmationText: preview.confirmationText, baseFingerprint: preview.baseFingerprint, now: '2026-12-27T00:00:00Z'
  });
  assert.equal(applied.appliedCount, 1);
  assert.equal(store.transactions[0].cat, 'Restaurante');
  assert.equal(store.transactions[0].isTransfer, undefined);
  safeOps.restoreBatch(store, { batchId: applied.batchId, confirmationText: 'RESTAURAR' });
  assert.deepEqual(store.transactions[0], before);
});

test('golden v2 estratifica resíduo e pessoa nunca é rotulada p/ IA', () => {
  const store = { userRules: [], transactions: [
    tx('1', 'LOJA XYZ COMERCIO', 'Outros', -120, { merchantKey: 'LOJAXYZCOMERCIO' }),
    tx('2', 'PIX ENVIADO Maria Silva', 'Outros', -100)
  ]};
  const gv2 = buildGoldenV2(store);
  assert.ok(gv2.counts.person >= 1);
  assert.ok(gv2.groups.filter((g) => g.person).every((g) => g.label === null));
  assert.ok(gv2.hash.startsWith('gv2-'));
  const ci = wilsonCI(95, 100);
  assert.ok(ci.low > 0.85 && ci.high <= 1);
});

test('invariantes: manual/regra fora do aplicar e totais ao centavo', () => {
  const store = { userRules: [], transactions: [
    tx('1', 'DROGARIA SAO PAULO', 'Farmácia', -60, { userEditedCat: true, categorySource: 'manual' }),
    tx('2', 'LOJA XYZ COMERCIO', 'Outros', -120, { merchantKey: 'LOJAXYZCOMERCIO' })
  ]};
  const preview = buildHistoricalPreview(store, new Map());
  const inv = checkPreviewInvariants(store, preview);
  assert.equal(inv.ok, true);
  assert.equal(inv.totalsIdenticalToCent, true);
  const ev = evaluateGoldenStratified(store);
  assert.ok(ev.buckets['split:dev'] || ev.buckets['split:test']);
});

import { buildShadowPreview } from '../api/_lib/ai-categorization.js';
test('prévia sombra completa: Luna sugere, nada aplica nem persiste', async () => {
  const store = { userRules: [], transactions: [
    tx('1', 'LOJA XYZ COMERCIO', 'Outros', -120, { merchantKey: 'LOJAXYZCOMERCIO' }),
    tx('2', 'PIX ENVIADO Maria Silva', 'Outros', -100)
  ]};
  const fetchFn = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ results: [
    { id: 0, category: 'Compras', subcategory: 'Compras Online', confidence: 0.99 }
  ] }) } }] }) });
  const out = await buildShadowPreview(store, { apiKey: 'test', fetchFn });
  assert.equal(out.executed, false);
  assert.equal(out.persisted, false);
  assert.equal(out.candidateGroups, 1);
  assert.equal(out.personQueueGroups, 1);
  assert.equal(out.preview.apply.count, 0);
  assert.equal(out.preview.suggestions.count, 1);
  assert.equal(out.invariants.ok, true);
  assert.equal(store.transactions[0].cat, 'Outros');
});
