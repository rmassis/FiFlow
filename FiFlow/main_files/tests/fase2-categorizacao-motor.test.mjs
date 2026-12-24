import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { normalizePluggyTransaction, VALID_CATEGORIES } from '../api/_lib/categorizer.js';

const require = createRequire(import.meta.url);
const E = require('../assets/js/fiflow-categorization-engine.js');
const classify = (description, options) => E.classifyTransaction({ description }, options);

test('normalização remove adquirente, data, bandeira e código de maquininha', () => {
  const n = E.normalizeDescription('COMPRA CARTAO DEB MC 02/11 47659919Antonia');
  assert.equal(n.displayName, 'Antonia');
  assert.equal(n.merchantKey, 'ANTONIA');
  assert.equal(n.machineCode, '47659919');
  assert.equal(E.normalizeDescription('MP .MERCATTOATACA').acquirerPrefix, 'MP');
  assert.equal(E.normalizeDescription('PicanhaNaTabua').displayName, 'Picanha Na Tabua');
});

test('exemplos reais: dicionário e palavra-chave sem chute Serviços', () => {
  assert.equal(classify('VesuvianaPizza').category, 'Pizzaria');
  assert.equal(classify('DELLICATA PAES').category, 'Padaria');
  assert.equal(classify('DROGASHOP').category, 'Farmácia');
  assert.equal(classify('EconomizeFarma').category, 'Farmácia');
  assert.equal(classify('PDV.DROGAMARYS').category, 'Farmácia');
  assert.equal(classify('MP .MERCATTOATACA').category, 'Atacado / Atacarejo');
  assert.equal(classify('rp3.RESTPICANHANATA').category, 'Restaurante');
  assert.equal(classify('MOYA JOALHEIROS').category, 'Joalheria e Relógios');
  assert.equal(classify('MOCHA PRO SUBSCRIPTION').category, 'Assinaturas Digitais');
  assert.equal(classify('JARAGUA JARAGUA').category, 'Pedágio');
  for (const d of ['VesuvianaPizza','DROGASHOP','DELLICATA PAES']) assert.notEqual(classify(d).category, 'Serviços');
});

test('Antonia só vira Restaurante por regra ou histórico do usuário', () => {
  assert.equal(classify('47659919Antonia').action, 'perguntar_usuario');
  const byHistory = classify('47659919Antonia', { history: [{ description: '47659919Antonia', cat: 'Restaurante', userEditedCat: true }] });
  assert.equal(byHistory.category, 'Restaurante');
  assert.equal(byHistory.source, 'history');
  const byRule = classify('MP .FELIPECASTRO', { rules: [{ pattern: 'FELIPECASTRO', cat: 'Restaurante', priority: 1 }] });
  assert.equal(byRule.category, 'Restaurante');
  assert.equal(byRule.source, 'rule');
});

test('nome de pessoa vira uma pergunta agrupada, sem categoria', () => {
  for (const d of ['MP .FELIPECASTRO','DL .CAMILAOLIVEIRA','PG *RAFAEL DE ALMEIDA']) {
    const r = classify(d);
    assert.equal(r.category, null);
    assert.equal(r.action, 'perguntar_usuario');
    assert.equal(r.needsIdentification, true);
  }
  const groups = E.groupIdentificationQuestions([
    { id: '1', description: 'MP .FELIPECASTRO', amount: -800, date: '2026-11-01', cat: 'Outros' },
    { id: '2', description: 'MP.FELIPECASTRO', amount: -100, date: '2026-12-01', cat: 'Outros' }
  ]);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].count, 2);
  assert.equal(groups[0].total, 900);
  assert.equal(groups[0].lastDate, '2026-12-01');
});

test('limiares e IA validada: genérico e baixa confiança não aplicam', () => {
  assert.equal(E.actionFor(0.85), 'aplicar');
  assert.equal(E.actionFor(0.55), 'sugerir');
  assert.equal(E.actionFor(0.54), 'perguntar_usuario');
  assert.equal(classify('XPTO DESCONHECIDO', { aiSuggestion: { categoria: 'Serviços', confianca: 0.99 } }).category, null);
  assert.equal(classify('XPTO DESCONHECIDO', { aiSuggestion: { categoria: 'Restaurante', confianca: 0.4 } }).category, null);
  const ai = classify('XPTO DESCONHECIDO', { aiSuggestion: { categoria: 'Restaurante', confianca: 0.7, justificativa: 'Evidência informada.' } });
  assert.equal(ai.category, 'Restaurante');
  assert.equal(ai.action, 'sugerir');
  assert.equal(ai.source, 'ai');
});

test('salário e reembolso não viram assinatura nem categoria errada', () => {
  assert.equal(classify('PAGAMENTO DE SALARIO').category, 'Salário');
  assert.equal(classify('REEMBOLSO EMPRESA').category, 'Reembolso');
});

test('prévia retroativa não executa, preserva manual e mostra de/para', () => {
  const txs = [
    { id: '1', description: 'DROGASHOP', amount: -50, cat: 'Outros' },
    { id: '2', description: 'MP .FELIPECASTRO', amount: -800, cat: 'Outros' },
    { id: '3', description: 'DROGASHOP', amount: -60, cat: 'Farmácia', userEditedCat: true, categorySource: 'manual' }
  ];
  const preview = E.buildCategorizationPreview(txs);
  assert.equal(preview.executed, false);
  assert.equal(preview.requiresApproval, true);
  assert.equal(preview.changeCount, 1);
  assert.equal(preview.skippedManualCount, 1);
  assert.deepEqual(preview.byFromTo[0], { from: 'Outros', to: 'Farmácia', count: 1, total: 50 });
  assert.equal(txs[0].cat, 'Outros');
});

test('rastreabilidade, categorias zeradas e aprendizado', () => {
  const stats = E.categorySourceStats([
    { status: 'efetivado', categorySource: 'manual' },
    { status: 'efetivado', categorySource: 'rule' },
    { status: 'efetivado', categorySource: 'dictionary' },
    { status: 'efetivado', categorySource: 'keyword' },
    { status: 'efetivado', categorySource: 'ai' },
    { status: 'efetivado', categorySource: 'history' }
  ]);
  assert.deepEqual([stats.manual, stats.rule, stats.dictionary, stats.keyword, stats.ai, stats.history], [1,1,1,1,1,1]);
  assert.equal(E.visibleCategories([{ nome: 'Pizzaria', txCount: 0 }, { nome: 'Restaurante', txCount: 3 }]).length, 1);
  assert.equal(E.visibleCategories([{ nome: 'Pizzaria', txCount: 0 }], {}, { search: 'pizza' }).length, 1);
  assert.equal(E.learnFromCorrection({ description: 'MP .FELIPECASTRO' }, 'Restaurante').source, 'manual');
});

test('backend usa a mesma fonte e grava confiança/justificativa', () => {
  assert.equal(VALID_CATEGORIES.has('Pizzaria'), true);
  assert.equal(VALID_CATEGORIES.has('Joalheria e Relógios'), true);
  const person = normalizePluggyTransaction(
    { id: 'p1', description: 'MP .FELIPECASTRO', amount: -800, date: '2026-12-01', type: 'DEBIT' },
    { id: 'acc', type: 'checking' }, []
  );
  assert.equal(person.needsIdentification, true);
  assert.equal(person.categorySource, 'identification');
  const shop = normalizePluggyTransaction(
    { id: 'p2', description: 'MOYA JOALHEIROS', amount: -7000, date: '2026-12-01', type: 'DEBIT' },
    { id: 'acc', type: 'checking' }, []
  );
  assert.equal(shop.cat, 'Joalheria e Relógios');
  assert.equal(shop.categorySource, 'keyword');
  assert.ok(shop.categoryConfidence >= 0.85);
});
