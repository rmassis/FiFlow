import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { computeProactiveInsights } from '../api/_lib/oaas-engine.js';
const require = createRequire(import.meta.url);
const insights = require('../assets/js/fiflow-insights.js');

function model(lancamentos) {
  return { today: { year: 2026, month: 12, day: 24, iso: '2026-12-24', period: '2026-12' }, contas: [], lancamentos };
}
const tx = (descricao, valor, cat = 'Outros', data = '2026-12-10') => ({ descricao, description: descricao, valor, amount: -valor, cat, categoriaId: cat, tipo: 'despesa', status: 'efetivado', data, isTransfer: false });

test('Radar: pizzaria/farmácia sugerem categoria específica com confiança', () => {
  const out = insights.detectOrphanExpensesInOthers(model([
    tx('VesuvianaPizza', 80), tx('VesuvianaPizza', 90, 'Outros', '2026-12-11'),
    tx('DROGASHOP', 60), tx('DROGASHOP', 70, 'Serviços', '2026-12-11')
  ]));
  assert.equal(out.find((i) => i.pattern.includes('Vesuviana')).suggestedCategory, 'Pizzaria');
  assert.equal(out.find((i) => i.pattern === 'DROGASHOP').suggestedCategory, 'Farmácia');
  assert.ok(out.every((i) => i.section === 'organization' && i.confidence >= 0.85 && i.justification));
  assert.ok(!out.some((i) => i.suggestedCategory === 'Serviços'));
});

test('Radar: pessoa física vira uma pergunta agrupada fora da ação', () => {
  const out = insights.detectOrphanExpensesInOthers(model([
    tx('MP .FELIPECASTRO', 800), tx('MP.FELIPECASTRO', 100, 'Outros', '2026-12-20')
  ]));
  assert.equal(out.length, 1);
  assert.equal(out[0].type, 'identification_queue');
  assert.equal(out[0].section, 'organization');
  assert.equal(out[0].clusterCount, 2);
  assert.equal(out[0].totalAmount, 900);
  assert.equal(out[0].ruleProposal, null);
});

test('análise separa contadores de ação e organização', () => {
  const res = insights.runProactiveAnalysis(model([tx('MP .FELIPECASTRO', 800), tx('MP .FELIPECASTRO', 100)]));
  assert.equal(res.counts.organization, 1);
  assert.equal(res.counts.action + res.counts.organization, res.counts.total);
  assert.equal(res.organizationInsights[0].type, 'identification_queue');
});

test('OaaS usa o mesmo motor, sem Despesas Gerais', () => {
  const res = computeProactiveInsights({ accounts: [], transactions: [
    { description: 'DROGASHOP', amount: -60, cat: 'Outros', date: '2026-12-10' },
    { description: 'DROGASHOP', amount: -70, cat: 'Outros', date: '2026-12-11' },
    { description: 'MP .FELIPECASTRO', amount: -800, cat: 'Outros', date: '2026-12-10' }
  ] });
  const org = res.insights.filter((i) => i.section === 'organization');
  assert.equal(org.find((i) => i.action_payload.keyword === 'DROGASHOP').action_payload.categoryName, 'Farmácia');
  assert.equal(org.find((i) => i.type === 'identification_queue').action_payload.categoryName, null);
  assert.ok(!JSON.stringify(res).includes('Despesas Gerais'));
});
