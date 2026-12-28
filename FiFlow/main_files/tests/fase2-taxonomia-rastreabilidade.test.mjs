import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { previewRuleMatches, applyRulesToTransactions, upsertRule } from '../api/_lib/rules-engine.js';
import { resolveCanonicalCategory } from '../api/_lib/ai-tools.js';
const require = createRequire(import.meta.url);
const S = require('../assets/js/fiflow-selectors.js');
const dataSrc = readFileSync(new URL('../assets/js/fiflow-data.js', import.meta.url), 'utf8');

test('taxonomia front tem Pizzaria/Joalheria e Restaurante fora de Lazer', () => {
  assert.match(dataSrc, /'Pizzaria'/);
  assert.match(dataSrc, /'Joalheria e Relógios'/);
  const lazer = dataSrc.slice(dataSrc.indexOf('const EXPENSE_GROUP_LAZER'), dataSrc.indexOf('function classifyExpenseGroup'));
  assert.doesNotMatch(lazer, /'Restaurante'|'Fast Food'|'Café \/ Lanchonete'|'Bebidas'/);
});

test('rastreabilidade separa camadas e manual vence origem velha', () => {
  assert.equal(S.resolveCategorySourceCode({ userEditedCat: true, categorySource: 'ai' }), 'manual');
  assert.equal(S.resolveCategorySourceCode({ categorySource: 'dictionary' }), 'dictionary');
  const stats = S.selectCategorySourceStats({ lancamentos: [
    { status: 'efetivado', categorySource: 'dictionary' },
    { status: 'efetivado', categorySource: 'keyword' },
    { status: 'efetivado', categorySource: 'history' },
    { status: 'efetivado', categorySource: 'identification' },
    { status: 'efetivado', categorySource: 'ai' }
  ] });
  assert.deepEqual([stats.dictionary, stats.keyword, stats.history, stats.identification, stats.ai], [1,1,1,1,1]);
});

test('prévia de regra é fiel: prioridade, manual, já na categoria e de/para', () => {
  const store = {
    userRules: [{ id: 'old', pattern: 'DROGA', cat: 'Saúde', priority: 10 }],
    transactions: [
      { id: '1', description: 'DROGASHOP', amount: -50, cat: 'Outros' },
      { id: '2', description: 'FARMA X', amount: -60, cat: 'Outros' },
      { id: '3', description: 'FARMA Y', amount: -70, cat: 'Farmácia' },
      { id: '4', description: 'FARMA Z', amount: -80, cat: 'Outros', userEditedCat: true }
    ]
  };
  const preview = previewRuleMatches(store, { pattern: 'FARMA', cat: 'Farmácia' });
  assert.equal(preview.executed, false);
  assert.equal(preview.affectedCount, 1);
  assert.equal(preview.alreadyInCategoryCount, 1);
  assert.equal(preview.skippedManualCount, 1);
  assert.equal(preview.byFromCategory[0].category, 'Outros');
  assert.equal(store.transactions[1].cat, 'Outros');
});

test('aplicar regra grava camada e não conta quem já estava igual', () => {
  const txs = [
    { id: '1', description: 'DROGASHOP', amount: -50, cat: 'Outros' },
    { id: '2', description: 'DROGASHOP', amount: -60, cat: 'Farmácia', categorySource: 'rule', ruleAppliedId: 'r1' }
  ];
  const res = applyRulesToTransactions(txs, [{ id: 'r1', pattern: 'DROGASHOP', cat: 'Farmácia', priority: 1 }]);
  assert.equal(res.affectedCount, 1);
  assert.equal(txs[0].categoryLayer, 'rule');
  assert.equal(txs[0].categoryConfidence, 0.99);
});

test('regra e IA não inventam categoria fora da taxonomia', () => {
  assert.throws(() => upsertRule({ userRules: [], transactions: [] }, { pattern: 'X', cat: 'Categoria Inventada' }), /fora da taxonomia/);
  assert.equal(resolveCanonicalCategory('pizzaria'), 'Pizzaria');
  assert.equal(resolveCanonicalCategory('Categoria Inventada XYZ'), 'Outros');
});

test('UI recolhe zeradas e oferece prévia sem executar', () => {
  assert.match(dataSrc, /sem movimento no período recolhida/);
  // Renomeado em 2026-12-27 (conta nova): "Prévia de recategorização
  // (nada foi aplicado)" — mesmo comportamento, nome compreensível.
  assert.match(dataSrc, /Prévia de recategorização \(nada foi aplicado\)/);
  assert.match(dataSrc, /Dicionário:/);
  assert.match(dataSrc, /Palavra-chave:/);
});
