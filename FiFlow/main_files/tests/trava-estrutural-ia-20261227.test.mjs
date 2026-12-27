import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import safeOps from '../assets/js/fiflow-safe-operations.js';
import {
  buildMerchantResidue, validateAiResults, cachedSuggestions,
  classifyMerchantsWithLuna, buildShadowPreview, checkPreviewInvariants,
  structuralNatureOf
} from '../api/_lib/ai-categorization.js';
import { formatAiShadowPreview } from '../api/_lib/copilot-agent.js';

const tx = (id, description, cat, amount, extra = {}) => ({
  id, accountId: 'a', date: '2026-12-01', description, cat, amount,
  direction: amount >= 0 ? 'inflow' : 'outflow', status: 'efetivado', ...extra
});
const store = () => ({ userRules: [], accounts: [], transactions: [
  tx('1', 'Crédito liberado - Pix No Crédito', 'Outros Recebimentos', 230),
  tx('2', 'Crédito liberado - Pix No Crédito', 'Outros Recebimentos', 37.11),
  tx('3', 'Crédito Resgate Fundo - Inter Hedge Infraestrutura', 'Outros Recebimentos', 114.29),
  tx('4', 'APLICACAO CDB BANCO', 'Outros', -500),
  tx('5', 'REMUNERACAO APLICACAO', 'Outros Recebimentos', 10),
  tx('6', 'PAGAMENTO PARCELA EMPRESTIMO', 'Outros', -300),
  tx('7', 'LOJA XYZ COMERCIO', 'Outros', -120, { merchantKey: 'LOJAXYZCOMERCIO' })
]});

test('detector: empréstimo liberado/resgate/aplicação estrutural; yield e parcela não', () => {
  assert.equal(structuralNatureOf(tx('a', 'Crédito liberado - Pix No Crédito', 'Outros Recebimentos', 1)).nature, 'loan');
  assert.equal(structuralNatureOf(tx('b', 'RESGATE FUNDO', 'Outros Recebimentos', 1)).kind, 'investment_redemption');
  assert.equal(structuralNatureOf(tx('c', 'APLICACAO AUTOMATICA', 'Outros', -1)).kind, 'investment_application');
  assert.equal(structuralNatureOf(tx('d', 'REMUNERACAO APLICACAO', 'Outros Recebimentos', 1)), null);
  assert.equal(structuralNatureOf(tx('e', 'RENDIMENTO CDB', 'Outros Recebimentos', 1)), null);
  assert.equal(structuralNatureOf(tx('f', 'PAGAMENTO PARCELA EMPRESTIMO', 'Outros', -1)), null);
});

test('resíduo: estrutural fora da IA, fila própria; Luna nunca recebe o grupo', async () => {
  const s = store();
  const r = buildMerchantResidue(s);
  assert.equal(r.structuralQueue.length, 3);
  assert.equal(r.stats.structuralQueueTx, 4);
  assert.ok(r.aiCandidates.every((g) => !/CREDITO|RESGATE|APLICACAO/.test(g.merchantKey)));
  let payload;
  const fetchFn = async (url, opts) => {
    payload = JSON.parse(opts.body);
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ results: [
      { id: 0, category: 'Compras', subcategory: 'Compras Online', confidence: 0.93 }
    ] }) } }] }) };
  };
  const out = await classifyMerchantsWithLuna(
    [...r.aiCandidates, ...r.structuralQueue], { apiKey: 'test', fetchFn });
  assert.doesNotMatch(JSON.stringify(payload), /Crédito liberado|Resgate Fundo|APLICACAO CDB/);
  assert.equal(out.structural.length, 3);
  assert.equal(out.suggestions.size, 1);
});

test('validateAiResults: destino estrutural comum vira fila, qualquer confiança', () => {
  const groups = [
    { merchantKey: 'A', direction: 'inflow', displayName: 'EMPRESA A' },
    { merchantKey: 'B', direction: 'inflow', displayName: 'EMPRESA B' },
    { merchantKey: 'C', direction: 'inflow', displayName: 'Crédito liberado Pix' }
  ];
  const out = validateAiResults(groups, [
    { id: 0, category: 'Financeiro', subcategory: 'Empréstimo / Financiamento', confidence: 0.99 },
    { id: 1, category: 'Receitas', subcategory: 'Rendimento Financeiro', confidence: 0.99 },
    { id: 2, category: 'Receitas', subcategory: 'Salário', confidence: 0.99 }
  ]);
  assert.equal(out.suggestions.size, 0);
  assert.equal(out.structural.length, 3);
});

test('cache legado estrutural não vira sugestão nem volta para a Luna', () => {
  const s = store();
  const r = buildMerchantResidue(s);
  const g = r.aiCandidates[0];
  s.aiCategoryCache = {
    [`taxonomy-2026-12-27|${g.merchantKey}|${g.direction}`]: {
      category: 'Financeiro', subcategory: 'Empréstimo / Financiamento', confidence: 0.99,
      taxonomyVersion: 'taxonomy-2026-12-27',
      version: 'ai-cat-v3-structural-shadow', promptVersion: 'luna-cat-prompt-v3-structural'
    }
  };
  const out = cachedSuggestions(s, [g]);
  assert.equal(out.suggestions.size, 0);
  assert.equal(out.missing.length, 0);
  assert.equal(out.structural.length, 1);
});

test('prévia: fila estrutural reconcilia, nada muda sem confirmação; apply+undo', () => {
  const s = store();
  const before = JSON.stringify(s.transactions);
  const pv = safeOps.buildRecategorizationPreview(s);
  assert.equal(JSON.stringify(s.transactions), before);
  assert.equal(pv.structuralQueue.count, 4);
  assert.equal(pv.structuralQueue.byNature.loan.count, 2);
  assert.equal(pv.structuralQueue.byNature.investment.count, 2);
  assert.equal(pv.reconciliation.countMatches, true);
  assert.equal(pv.reconciliation.signedMatchesToCent, true);
  assert.ok(pv.apply.items.every((i) => !['1', '2', '3', '4'].includes(i.id)));
  assert.ok(pv.suggestions.items.every((i) => !['1', '2', '3', '4'].includes(i.id)));
  assert.equal(checkPreviewInvariants(s, pv).ok, true);
  // Sem confirmação exata: recusa e nada muda.
  assert.throws(() => safeOps.applyStructuralNature(s, {
    baseFingerprint: pv.baseFingerprint, confirmationText: 'APLICAR 4'
  }), /APLICAR ESTRUTURAL 4/);
  assert.equal(JSON.stringify(s.transactions), before);
  const digest = safeOps.structuralDigest(pv);
  const r = safeOps.applyStructuralNature(s, {
    baseFingerprint: pv.baseFingerprint, structuralDigest: digest,
    confirmationText: 'APLICAR ESTRUTURAL 4', idempotencyKey: 'k1'
  });
  assert.equal(r.appliedCount, 4);
  const byId = Object.fromEntries(s.transactions.map((t) => [t.id, t]));
  assert.equal(byId['1'].structuralNature, 'loan');
  assert.equal(byId['1'].isLoan, true);
  assert.equal(byId['1'].excludedFromAnalytics, true);
  assert.equal(byId['3'].structuralNature, 'investment');
  assert.equal(byId['3'].isInvestment, true);
  assert.equal(byId['3'].cat, 'Investimento / Aplicação');
  // Idempotente e prévia nova não reenfileira o que já tem natureza.
  assert.equal(safeOps.applyStructuralNature(s, {
    structuralDigest: digest, idempotencyKey: 'k1', confirmationText: 'APLICAR ESTRUTURAL 4'
  }).idempotent, true);
  assert.equal(safeOps.buildRecategorizationPreview(s).structuralQueue.count, 0);
  // Undo restaura o estado anterior ao centavo/campo.
  const undo = safeOps.restoreBatch(s, { batchId: r.batchId, confirmationText: 'RESTAURAR' });
  assert.equal(undo.restoredCount, 4);
  assert.equal(JSON.stringify(s.transactions), before);
});

test('manual/regra estrutural é preservado, nunca reenfileirado', () => {
  const s = { userRules: [], transactions: [
    tx('1', 'RESGATE FUNDO', 'Rendimento Financeiro', 100, { userEditedCat: true, categorySource: 'manual' })
  ]};
  const pv = safeOps.buildRecategorizationPreview(s);
  assert.equal(pv.preservedManualCategory.count, 1);
  assert.equal(pv.structuralQueue.count, 0);
});

test('sombra completa mostra fila estrutural e não aplica nem persiste', async () => {
  const s = store();
  const before = JSON.stringify(s);
  const clone = JSON.parse(JSON.stringify(s));
  const fetchFn = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ results: [
    { id: 0, category: 'Compras', subcategory: 'Compras Online', confidence: 0.93 }
  ] }) } }] }) });
  const shadow = await buildShadowPreview(clone, { apiKey: 'test', fetchFn });
  assert.equal(shadow.structuralQueueGroups, 3);
  assert.equal(shadow.structuralQueueTx, 4);
  assert.equal(shadow.invariants.ok, true);
  const out = formatAiShadowPreview(shadow);
  assert.match(out.reply, /Fila estrutural/);
  assert.match(out.reply, /natureza, não categoria comum/);
  assert.equal(out.data.structuralQueue.count, 4);
  assert.equal(JSON.stringify(s), before);
});

test('handler expõe apply-structural-nature como mutação com fingerprint', () => {
  const src = fs.readFileSync(new URL('../api/_lib/handlers/transactions-safe-ops.js', import.meta.url), 'utf8');
  assert.match(src, /apply-structural-nature/);
  assert.match(src, /MUTATING = new Set\(\['apply-recategorization', 'apply-structural-nature'/);
  assert.match(src, /applyStructuralNature/);
});
