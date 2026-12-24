import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const S = require('../assets/js/fiflow-selectors.js');
const REF = new Date('2026-12-24T15:00:00Z');

test('rótulo único explica 1.712 efetivados de 1.781 (69 previstos)', () => {
  assert.equal(
    S.buildLancamentosCountLabel(1712, 1781, 69),
    '1.712 efetivados de 1.781 lançamentos (69 previstos)'
  );
  assert.equal(S.buildLancamentosCountLabel(1781, 1781, 0), '1.781 lançamentos efetivados');
  assert.equal(S.formatCountBR(1712), '1.712');
  assert.equal(S.formatCountBR(1467), '1.467'); // "outros" em Categorias
  assert.equal(S.formatCountBR(69), '69');
});

test('percentual do recorte não arredonda para 100% nem 0% incorreto', () => {
  assert.equal(S.percentOfTotal(1712, 1781), 96);
  assert.equal(S.percentOfTotal(1775, 1781), 99);
  assert.equal(S.percentOfTotal(1781, 1781), 100);
  assert.equal(S.percentOfTotal(1, 1781), 1);
  assert.equal(S.percentOfTotal(0, 1781), 0);
});

test('contagem de instituições traz efetivados/previstos/total e o rótulo', () => {
  const transactions = [];
  for (let i = 0; i < 1712; i += 1) {
    transactions.push({
      id: `e${i}`, contaId: 'acc-a', data: '2026-12-10', period: '2026-12',
      amount: -10, descricao: 'COMPRA', cat: 'Outros', status: 'efetivado'
    });
  }
  for (let i = 0; i < 69; i += 1) {
    transactions.push({
      id: `p${i}`, contaId: 'acc-a', data: '2027-01-10', period: '2027-01',
      amount: -10, descricao: 'COMPRA FUTURA', cat: 'Outros', status: 'previsto'
    });
  }
  const model = S.buildNormalizedModel({
    accounts: [{ id: 'acc-a', name: 'Conta A', bank: 'Banco A', type: 'checking' }],
    transactions
  }, REF);
  const counts = S.getContagemInstituicoes(model, REF);
  assert.equal(counts.lancamentosEfetivados, 1712);
  assert.equal(counts.lancamentosPrevistos, 69);
  assert.equal(counts.totalLancamentos, 1781);
  assert.equal(counts.lancamentosLabel, '1.712 efetivados de 1.781 lançamentos (69 previstos)');
});
