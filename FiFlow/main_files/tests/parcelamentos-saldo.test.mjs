import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const S = require('../assets/js/fiflow-selectors.js');

const REF = new Date('2026-12-24T15:00:00Z');
let seq = 0;
function tx(data, descricao, valor, extra = {}) {
  seq += 1;
  return {
    id: `t${seq}`,
    contaId: 'cc1',
    accountId: 'cc1',
    data,
    period: data.slice(0, 7),
    descricao,
    description: descricao,
    valor,
    amount: valor,
    tipo: 'despesa',
    status: data > '2026-12-24' ? 'previsto' : 'efetivado',
    isTransfer: false,
    accountType: 'credit',
    accountName: 'Cartão',
    bankName: 'Banco',
    ...extra
  };
}

function model(lancamentos, gruposParcela = []) {
  return {
    today: { year: 2026, month: 12, day: 24, iso: '2026-12-24', period: '2026-12' },
    contas: [{ id: 'cc1', nome: 'Cartão', bankLabel: 'Banco', color: '#000', tipo: 'cartao' }],
    lancamentos,
    gruposParcela
  };
}

test('grupo explícito: saldo = (total - pagas) x parcela; MOVIDA não duplica por outra origem', () => {
  const parcelas = [];
  for (let n = 1; n <= 12; n += 1) {
    const mes = String(((9 + n) % 12) + 1).padStart(2, '0');
    const ano = 9 + n > 12 ? 2027 : 2026;
    parcelas.push(tx(`${ano}-${mes}-10`, 'MOVIDA', 100, { grupoParcelaId: 'g-movida', numeroParcela: n }));
  }
  // Mesmas parcelas futuras também como lançamento solto de fatura futura
  // e como detecção "X/Y": nenhuma das duas origens pode duplicar o item.
  const soltas = [
    tx('2027-01-10', 'MOVIDA', 100),
    tx('2027-02-10', 'MOVIDA', 100),
    tx('2026-12-10', 'MOVIDA PARC 3/12', 100)
  ];
  const grupo = {
    id: 'g-movida', descricao: 'MOVIDA', contaId: 'cc1',
    valorParcela: 100, totalParcelas: 12, primeiraData: '2026-10-10',
    parcelas: parcelas.slice(0, 3)
  };
  const r = S.selectInstallmentsOverview(model([...parcelas, ...soltas], [grupo]), REF);
  const movida = r.itens.filter((i) => i.estabelecimento.toUpperCase().includes('MOVIDA'));
  assert.equal(movida.length, 1);
  assert.equal(movida[0].parcelaAtual, 3);
  assert.equal(movida[0].totalParcelas, 12);
  assert.equal(movida[0].parcelasRestantes, 9);
  assert.equal(movida[0].saldoRestante, 900);
  assert.equal(movida[0].valorTotal, 1200);
  assert.equal(r.saldoParceladoTotal, 900);
});

test('grupo explícito sem parcela paga: atual 0 e saldo cheio', () => {
  const grupo = {
    id: 'g2', descricao: 'LOJA NOVA', contaId: 'cc1',
    valorParcela: 50, totalParcelas: 4, primeiraData: '2027-01-10', parcelas: []
  };
  const r = S.selectInstallmentsOverview(model([], [grupo]), REF);
  assert.equal(r.itens.length, 1);
  assert.equal(r.itens[0].parcelaAtual, 0);
  assert.equal(r.itens[0].parcelasRestantes, 4);
  assert.equal(r.itens[0].saldoRestante, 200);
});

test('detectado X/Y: duplicada futura e previsto de parcela paga não inflam saldo', () => {
  const L = [
    tx('2026-11-10', 'LOJA X PARC 1/6', 100),
    tx('2026-12-10', 'LOJA X PARC 2/6', 100),
    tx('2026-12-10', 'LOJA X PARC 2/6', 100, { status: 'previsto' }),
    tx('2027-01-10', 'LOJA X PARC 3/6', 100),
    tx('2027-02-10', 'LOJA X PARC 4/6', 100),
    tx('2027-02-10', 'LOJA X PARC 4/6', 100),
    tx('2027-03-10', 'LOJA X PARC 5/6', 100),
    tx('2027-04-10', 'LOJA X PARC 6/6', 100)
  ];
  const r = S.selectInstallmentsOverview(model(L), REF);
  assert.equal(r.itens.length, 1);
  assert.equal(r.itens[0].parcelaAtual, 2);
  assert.equal(r.itens[0].parcelasRestantes, 4);
  assert.equal(r.itens[0].saldoRestante, 400);
  assert.equal(r.itens[0].valorTotal, 600);
});

test('fatura futura sem X/Y: uma por mês, sem inventar pagas/total/total da compra', () => {
  const L = [
    tx('2027-01-10', 'FUTURA SHOP', 50),
    tx('2027-02-10', 'FUTURA SHOP', 50),
    tx('2027-02-10', 'FUTURA SHOP', 50),
    tx('2027-03-10', 'FUTURA SHOP', 50)
  ];
  const r = S.selectInstallmentsOverview(model(L), REF);
  assert.equal(r.itens.length, 1);
  assert.equal(r.itens[0].parcelasRestantes, 3);
  assert.equal(r.itens[0].saldoRestante, 150);
  assert.equal(r.itens[0].parcelaAtual, null);
  assert.equal(r.itens[0].totalParcelas, null);
  assert.equal(r.itens[0].valorTotal, null);
});

test('compras distintas do mesmo estabelecimento com valores diferentes não colapsam', () => {
  const L = [
    tx('2027-01-10', 'AMAZON', 50),
    tx('2027-02-10', 'AMAZON', 50),
    tx('2027-01-15', 'AMAZON', 80),
    tx('2027-02-15', 'AMAZON', 80)
  ];
  const r = S.selectInstallmentsOverview(model(L), REF);
  assert.equal(r.itens.length, 2);
  assert.equal(r.saldoParceladoTotal, 260);
});
