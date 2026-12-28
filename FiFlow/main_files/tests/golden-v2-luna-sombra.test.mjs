// Golden v2 (2026-12-27) + Luna em sombra.
// Fixtures 100% sintéticos (tests/fixtures/golden-v2-2026-12-27.json):
//  - labeled: decisões que o Rodrigo JÁ deu, como labeled_manual_rule /
//    dicionário / keyword / natureza estrutural — entram na acurácia.
//  - unlabeled_needs_adjudication: os 25 grupos sem resposta dele —
//    cobertura/abstenção apenas, NUNCA acerto/erro.
// Prova: (1) determinístico acerta 100% dos rotulados; (2) Luna (mock) só
// sugere em sombra, nunca autoaplica, nunca recebe pessoa/Pix nem grupo
// estrutural; (3) trava estrutural: empréstimo/resgate/aplicação nunca
// viram categoria comum via Luna.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import engine from '../assets/js/fiflow-categorization-engine.js';
import safeOps from '../assets/js/fiflow-safe-operations.js';
import {
  AI_SHADOW_MODE, AI_STRUCTURAL_TARGETS, buildMerchantResidue,
  buildShadowPreview, classifyMerchantsWithLuna, structuralNatureOf,
  suggestionKey, taxonomyPair, validateAiResults
} from '../api/_lib/ai-categorization.js';
import { flowNatureOf } from '../api/_lib/financial-model.js';

const golden = JSON.parse(readFileSync(new URL('./fixtures/golden-v2-2026-12-27.json', import.meta.url), 'utf8'));

const txOf = (c, extra = {}) => ({
  id: `gv2-${c.id}`, accountId: 'sintetica', date: '2026-12-01',
  description: c.description, amount: c.amount, direction: c.direction,
  cat: 'Outros', status: 'efetivado', ...extra
});
const rulesOf = (c) => (c.deterministicBasis === 'rule'
  ? [{ id: `gv2-rule-${c.id}`, pattern: c.rulePattern, cat: c.expected.subcategory, priority: 1 }]
  : []);

test('golden v2: versionado, sintético e com os 25 sem adjudicação fora da acurácia', () => {
  assert.equal(golden.version, 'golden-v2-2026-12-27');
  assert.equal(golden.synthetic, true);
  assert.equal(golden.unlabeled_needs_adjudication.length, 25);
  for (const u of golden.unlabeled_needs_adjudication) {
    assert.equal(u.status, 'unlabeled_needs_adjudication');
    assert.equal(u.expected, undefined, 'sem rótulo: nunca vira acerto/erro');
  }
  assert.ok(golden.labeled.length >= 8);
  for (const c of golden.labeled) assert.ok(c.adjudication, c.id);
});

test('determinístico acerta 100% dos fixtures rotulados (sem Luna)', () => {
  let scored = 0; let correct = 0;
  for (const c of golden.labeled) {
    const tx = txOf(c);
    if (c.deterministicBasis === 'structural') {
      const s = structuralNatureOf(tx, c.direction);
      assert.ok(s, `${c.id}: deveria cair na fila estrutural`);
      assert.equal(s.nature, c.expected.structuralNature, c.id);
      assert.equal(s.kind, c.expected.structuralKind, c.id);
      assert.equal(s.proposedCategory, c.expected.proposedCategory, c.id);
      assert.equal(s.gate, 'structural_queue_preview_only', c.id);
      // Estrutural sai do resíduo comercial: nunca é candidato da Luna.
      const residue = buildMerchantResidue({ userRules: [], transactions: [{ ...tx, cat: c.direction === 'inflow' ? 'Outros Recebimentos' : 'Outros' }] });
      assert.equal(residue.aiCandidates.length, 0, c.id);
      assert.equal(residue.structuralQueue.length, 1, c.id);
      scored += 1; correct += 1;
      continue;
    }
    const r = engine.classifyTransaction(tx, { rules: rulesOf(c), history: [] });
    assert.equal(r.category, c.expected.subcategory, `${c.id}: subcategoria`);
    assert.equal(engine.categoryGroupOf(r.category), c.expected.category, `${c.id}: grupo`);
    assert.notEqual(r.source, 'ai', `${c.id}: determinístico, sem IA`);
    for (const forbidden of c.forbiddenSubcategories || []) {
      assert.notEqual(r.category, forbidden, `${c.id}: nunca ${forbidden}`);
    }
    if (c.expectedIsTransfer === false) {
      assert.ok(!tx.isTransfer, `${c.id}: isTransfer=false`);
      assert.equal(flowNatureOf({ ...tx, isTransfer: false }), c.expectedFlowNature, c.id);
      assert.equal(structuralNatureOf(tx, c.direction), null, `${c.id}: DARF não é estrutural`);
    }
    scored += 1; correct += 1;
  }
  // Denominador = só rotulados; os 25 unlabeled não entram na conta.
  assert.equal(scored, golden.labeled.length);
  assert.equal(correct / scored, 1);
});

test('CACAU SHOW nunca vira Cinema/Shows, nem por keyword solta', () => {
  const c = golden.labeled.find((x) => x.id === 'cacau-show-cafe-lanchonete');
  const r = engine.classifyTransaction(txOf(c), { rules: [], history: [] });
  assert.equal(r.category, 'Café / Lanchonete');
  assert.equal(r.source, 'dictionary');
});

const shadowStore = () => ({ userRules: [], transactions: [
  { id: 's1', accountId: 'sintetica', date: '2026-12-01', description: 'LOJA SINTETICA XYZ COMERCIO', cat: 'Outros', amount: -120, direction: 'outflow', status: 'efetivado', merchantKey: 'LOJASINTETICAXYZCOMERCIO' },
  { id: 's2', accountId: 'sintetica', date: '2026-12-01', description: 'PIX ENVIADO PESSOA SINTETICA', cat: 'Outros', amount: -100, direction: 'outflow', status: 'efetivado' },
  { id: 's3', accountId: 'sintetica', date: '2026-12-01', description: 'PIX NO CREDITO SINTETICO', cat: 'Outros Recebimentos', amount: 5000, direction: 'inflow', status: 'efetivado' }
]});

test('Luna (mock) só sugere em sombra: não aplica, não persiste, não muta a store', async () => {
  assert.equal(AI_SHADOW_MODE, true);
  const store = shadowStore();
  const before = JSON.stringify(store.transactions);
  const fetchFn = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ results: [
    { id: 0, category: 'Compras', subcategory: 'Compras Online', confidence: 0.99 }
  ] }) } }] }) });
  const out = await buildShadowPreview(store, { apiKey: 'test', fetchFn });
  assert.equal(out.executed, false);
  assert.equal(out.persisted, false);
  assert.equal(out.shadow, true);
  assert.equal(out.preview.apply.count, 0, 'sombra nunca entra no balde aplicar');
  assert.ok(out.preview.suggestions.count >= 1, 'sugestão revisável existe');
  assert.ok(out.preview.suggestions.items.every((i) => i.shadow || ['ai', 'ai-cache', 'ai-shadow', 'keyword', 'ml'].includes(i.source)));
  assert.equal(JSON.stringify(store.transactions), before, 'store intacta');
});

test('Luna nunca recebe pessoa/Pix nem grupo estrutural (payload mínimo)', async () => {
  const store = shadowStore();
  const payloads = [];
  const fetchFn = async (url, opts) => {
    // Só o payload de comerciantes (mensagem user), não o prompt/taxonomia.
    try { payloads.push(JSON.parse(opts.body).messages[1].content); }
    catch { payloads.push(String(opts?.body || '')); }
    return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ results: [
      { id: 0, category: 'Compras', subcategory: 'Compras Online', confidence: 0.99 }
    ] }) } }] }) };
  };
  const out = await buildShadowPreview(store, { apiKey: 'test', fetchFn });
  assert.equal(out.candidateGroups, 1, 'só o comercial sintético é candidato');
  assert.equal(out.personQueueGroups, 1);
  assert.equal(out.structuralQueueGroups, 1);
  assert.ok(payloads.length >= 1, 'mock foi chamado p/ o candidato comercial');
  const joined = payloads.join(' ');
  assert.ok(!joined.includes('PESSOA SINTETICA'), 'pessoa nunca vai ao modelo');
  assert.ok(!joined.includes('PIX'), 'nenhum Pix (pessoa ou crédito) vai ao modelo');
  assert.ok(joined.includes('LOJA SINTETICA XYZ'), 'candidato comercial vai sanitizado');
});

test('pessoa sozinha nem chama a Luna', async () => {
  let calls = 0;
  const fetchFn = async () => { calls += 1; throw new Error('não deveria chamar'); };
  const groups = [{ merchantKey: 'PESSOASINTETICA', displayName: 'PESSOA SINTETICA', direction: 'outflow', person: true, count: 1, maxAbs: 50 }];
  const out = await classifyMerchantsWithLuna(groups, { apiKey: 'test', fetchFn });
  assert.equal(calls, 0);
  assert.equal(out.suggestions.size, 0);
  assert.ok(out.abstained.includes(suggestionKey('PESSOASINTETICA', 'outflow')));
});

test('trava estrutural: Luna não transforma empréstimo/resgate/aplicação em categoria comum', () => {
  const structuralGroups = [
    { merchantKey: 'PIXNOCREDITOSINTETICO', displayName: 'PIX NO CREDITO SINTETICO', direction: 'inflow', person: false, count: 1, maxAbs: 5000 },
    { merchantKey: 'RESGATEFUNDOSINTETICO', displayName: 'RESGATE FUNDO SINTETICO', direction: 'inflow', person: false, count: 1, maxAbs: 8000 },
    { merchantKey: 'APLICACAOCDBSINTETICO', displayName: 'APLICACAO CDB SINTETICO', direction: 'outflow', person: false, count: 1, maxAbs: 2000 }
  ];
  // Luna maliciosa/errada tenta rotular os três como receita/despesa comum.
  const attempts = [
    { id: 0, category: 'Receitas', subcategory: 'Salário', confidence: 0.99 },
    { id: 1, category: 'Receitas', subcategory: 'Rendimento Financeiro', confidence: 0.99 },
    { id: 2, category: 'Alimentação', subcategory: 'Supermercado', confidence: 0.99 }
  ];
  const v = validateAiResults(structuralGroups, attempts);
  assert.equal(v.suggestions.size, 0, 'nenhuma sugestão comum p/ grupo estrutural');
  assert.equal(v.structural.length, 3);
  // E mesmo num grupo comercial comum, destino estrutural é bloqueado.
  const commercial = [{ merchantKey: 'LOJASINTETICA', displayName: 'LOJA SINTETICA COMERCIO', direction: 'outflow', person: false, count: 1, maxAbs: 100 }];
  for (const target of AI_STRUCTURAL_TARGETS) {
    const pair = taxonomyPair(target);
    const r = validateAiResults(commercial, [{ id: 0, category: pair.category, subcategory: target, confidence: 0.99 }]);
    assert.equal(r.suggestions.size, 0, `destino estrutural bloqueado: ${target}`);
    assert.ok(r.structural.includes(suggestionKey('LOJASINTETICA', 'outflow')));
  }
  // safeOps concorda: sugestão ai p/ alvo estrutural não entra no aplicar.
  const preview = safeOps.buildRecategorizationPreview(
    { userRules: [], transactions: [shadowStore().transactions[0]] },
    { aiSuggestionsByMerchantKey: new Map([[suggestionKey('LOJASINTETICAXYZCOMERCIO', 'outflow'),
      { category: 'Financeiro', subcategory: 'Empréstimo / Financiamento', confidence: 0.99, source: 'ai', shadow: true }]]) }
  );
  assert.equal(preview.apply.count, 0);
});
