import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const selectors = require('../assets/js/fiflow-selectors.js');

const REF = new Date('2026-12-24T12:00:00-03:00');
let seq = 0;
function tx(data, descricao, valor, cat = 'Outros', tipo = 'despesa') {
  seq += 1;
  return {
    id: `t${seq}`, data, dateStr: data, descricao, description: descricao,
    cat, categoriaId: cat, valor,
    amount: tipo === 'despesa' ? -valor : valor,
    signedDisplayAmount: tipo === 'despesa' ? -valor : valor,
    tipo, flowType: tipo === 'despesa' ? 'expense' : 'income',
    status: 'efetivado', isTransfer: false, contaId: 'acc1',
    accountName: 'Conta', bankName: 'Banco', bankLabel: 'Banco'
  };
}
function model(lancamentos) {
  return { lancamentos, contas: [{ id: 'acc1' }], today: { iso: '2026-12-24', period: '2026-12' } };
}
function baseLancamentos() {
  const L = [];
  for (const d of ['2026-10-10', '2026-11-10', '2026-12-10']) L.push(tx(d, 'NETFLIX.COM', 39.90, 'Assinaturas Digitais'));
  for (const d of ['2026-10-15', '2026-11-15', '2026-12-15']) L.push(tx(d, 'SPOTIFY', 21.90, 'Assinaturas Digitais'));
  // Gastos variáveis repetidos: não são assinatura cancelável.
  [['2026-10-05', 812.40], ['2026-11-06', 947.10], ['2026-12-05', 623.75]]
    .forEach(([d, v]) => L.push(tx(d, 'SUPERMERCADO BOM PRECO', v, 'Supermercado')));
  [['2026-10-12', 182], ['2026-11-12', 243], ['2026-12-12', 151]]
    .forEach(([d, v]) => L.push(tx(d, 'RESTAURANTE SABOR', v, 'Restaurante')));
  // Receitas recorrentes e transporte variável: fora do detector.
  for (const d of ['2026-10-01', '2026-11-01', '2026-12-01']) L.push(tx(d, 'SALARIO EMPRESA XYZ', 15000, 'Salário', 'receita'));
  for (const d of ['2026-10-02', '2026-11-02', '2026-12-02']) L.push(tx(d, 'REEMBOLSO DESPESAS', 900, 'Reembolso', 'receita'));
  for (const d of ['2026-10-08', '2026-11-08', '2026-12-08']) L.push(tx(d, 'PEDAGIO SEM PARAR', 25, 'Pedágio'));
  for (const d of ['2026-10-20', '2026-11-20', '2026-12-20']) L.push(tx(d, 'TARIFA PACOTE SERVICOS', 29.90, 'Tarifa Bancária'));
  for (let i = 0; i < 9; i++) {
    L.push(tx(`2026-${10 + Math.floor(i / 3)}-${String(3 + (i % 3) * 7).padStart(2, '0')}`, 'CAFE DA ESQUINA', 15, 'Café / Lanchonete'));
  }
  return L;
}

test('ações trazem priority legível e savingsValue real, somando o total', () => {
  const r = selectors.computeLeakRadar90Days(model(baseLancamentos()), REF);
  assert.equal(r.actions.length, 3);
  assert.deepEqual(r.actions.map((a) => a.priority), ['P1', 'P2', 'P3']);
  for (const act of r.actions) assert.ok(act.savingsValue > 0, act.title);
  const sum = Math.round(r.actions.reduce((acc, a) => acc + a.savingsValue, 0) * 100) / 100;
  assert.equal(sum, r.totalAnnualSavings);
  // Ordenadas da maior para a menor economia.
  const values = r.actions.map((a) => a.savingsValue);
  assert.deepEqual(values, [...values].sort((a, b) => b - a));
});

test('assinaturas do Raio-X são as da lista oficial, sem gasto variável/receita/pedágio', () => {
  const m = model(baseLancamentos());
  const r = selectors.computeLeakRadar90Days(m, REF);
  const overview = selectors.selectSubscriptionsOverview(m, REF);
  assert.equal(r.subscriptionsCount, overview.count);
  assert.equal(r.subscriptionsAnnualizedTotal, overview.totalAnual);
  assert.deepEqual(r.activeSubscriptions.map((s) => s.cleanName).sort(), ['Netflix', 'Spotify']);
  // Pedágio não entra nem como gasto formiga; o café (formiga) entra.
  assert.equal(r.microExpensesCount, 9);
});

test('teto de sanidade: soma das ações nunca passa da economia potencial', () => {
  // Assinatura conhecida com só 1 cobrança nos 90 dias: anualizado > teto.
  const L = [tx('2026-09-20', 'NETFLIX.COM', 39.90, 'Assinaturas Digitais'),
    tx('2026-11-20', 'NETFLIX.COM', 39.90, 'Assinaturas Digitais')];
  const r = selectors.computeLeakRadar90Days(model(L), REF);
  const sum = Math.round(r.actions.reduce((acc, a) => acc + a.savingsValue, 0) * 100) / 100;
  assert.ok(sum <= r.totalAnnualSavings);
  assert.equal(sum, r.totalAnnualSavings);
  assert.equal(r.actions[0].priority, 'P1');
  assert.ok(r.actions[0].savingsValue > 0);
});

test('sem vazamento, nenhuma ação com economia zerada é exibida', () => {
  const r = selectors.computeLeakRadar90Days(model([]), REF);
  assert.deepEqual(r.actions, []);
  assert.equal(r.totalAnnualSavings, 0);
  assert.equal(r.subscriptionsCount, 0);
});
