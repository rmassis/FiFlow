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

// Evidência real 24/12/2026 (Parcelamentos, saldo total R$ 9.587,30 em
// 14 linhas): MOVIDA em 4 linhas no mesmo cartão. Contratos mensais
// sucessivos são plausíveis e não há evidência forte de duplicidade
// (a parcela de R$ 886,19 aparece com 2 restantes num nome e 1 no
// outro): as 4 linhas e os saldos têm de ser preservados, distinguidas
// pelo detalhe (origem/cartão/próxima parcela/restantes).
test('MOVIDA em 4 linhas (evidência 24/12): preserva linhas e saldos, com detalhe que distingue', () => {
  const L = [];
  // MOVIDA RAC GOT6 — 9 restantes x R$ 211,18 = R$ 1.900,62
  for (let i = 0; i < 9; i += 1) {
    const ano = 2027 + Math.floor(i / 12);
    const mes = String((i % 12) + 1).padStart(2, '0');
    L.push(tx(`${ano}-${mes}-10`, 'MOVIDA RAC GOT6', 211.18));
  }
  // MOVIDA PARTICIPACOES — 2 restantes x R$ 886,19 = R$ 1.772,38
  L.push(tx('2027-01-10', 'MOVIDA PARTICIPACOES', 886.19));
  L.push(tx('2027-02-10', 'MOVIDA PARTICIPACOES', 886.19));
  // MOVIDA RAC GOT6 — 1 restante x R$ 886,19 (mesmo valor, outro nome/restantes)
  L.push(tx('2027-01-10', 'MOVIDA RAC GOT6', 886.19));
  // MOVIDA RAC GOT6 — 1 restante x R$ 531,64
  L.push(tx('2027-01-10', 'MOVIDA RAC GOT6', 531.64));

  const r = S.selectInstallmentsOverview(model(L), REF);
  const movida = r.itens.filter((i) => i.estabelecimento.toUpperCase().includes('MOVIDA'));
  assert.equal(movida.length, 4);
  assert.deepEqual(
    movida.map((i) => [i.estabelecimento, i.parcelasRestantes, i.valorParcela, i.saldoRestante]),
    [
      ['MOVIDA RAC GOT6', 9, 211.18, 1900.62],
      ['MOVIDA PARTICIPACOES', 2, 886.19, 1772.38],
      ['MOVIDA RAC GOT6', 1, 886.19, 886.19],
      ['MOVIDA RAC GOT6', 1, 531.64, 531.64]
    ]
  );
  assert.equal(r.saldoParceladoTotal, 5090.83);
  // Cada linha se distingue sem apagar saldo: origem, cartão, próxima
  // parcela e restantes no detalhe; os dois R$ 886,19 diferem nele.
  for (const i of movida) {
    assert.equal(i.origem, 'fatura_futura');
    assert.equal(i.proximaParcelaMes, '2027-01');
    assert.match(i.detalheDistincao, /Fatura futura · Cartão · próxima parcela jan\/2027 · \d+ restante/);
  }
  const iguais886 = movida.filter((i) => i.valorParcela === 886.19);
  assert.equal(iguais886.length, 2);
  assert.notEqual(iguais886[0].detalheDistincao, iguais886[1].detalheDistincao);
  assert.match(iguais886[0].detalheDistincao, /2 restantes/);
  assert.match(iguais886[1].detalheDistincao, /1 restante/);
});

test('contratos distintos mesmo nome/valor/cartão com total e atual diferentes não colapsam', () => {
  // Dois grupos explícitos MOVIDA RAC GOT6 de R$ 886,19: um 1/2 (1
  // restante) e outro 0/3 (3 restantes) — a chave antiga (cartão + nome
  // contido + valor) apagava o segundo e o saldo dele.
  const grupos = [
    {
      id: 'g-movida-a', descricao: 'MOVIDA RAC GOT6', contaId: 'cc1',
      valorParcela: 886.19, totalParcelas: 2, primeiraData: '2026-12-10',
      parcelas: [tx('2026-12-10', 'MOVIDA RAC GOT6', 886.19, { grupoParcelaId: 'g-movida-a', numeroParcela: 1 })]
    },
    {
      id: 'g-movida-b', descricao: 'MOVIDA RAC GOT6', contaId: 'cc1',
      valorParcela: 886.19, totalParcelas: 3, primeiraData: '2027-01-10', parcelas: []
    }
  ];
  const r = S.selectInstallmentsOverview(model([], grupos), REF);
  assert.equal(r.itens.length, 2);
  assert.equal(r.saldoParceladoTotal, 3544.76);
  assert.deepEqual(r.itens.map((i) => i.detalheDistincao).sort(), [
    'Grupo explícito · Cartão · próxima parcela jan/2027 · parcela 0/3 (3 restantes)',
    'Grupo explícito · Cartão · próxima parcela jan/2027 · parcela 1/2 (1 restante)'
  ]);
});

test('alias entre origens com evidência forte deduplica (mesmo valor/mês/restantes)', () => {
  // Mesmo contrato visto como grupo "MOVIDA PARTICIPACOES" e como
  // fatura futura "MOVIDA RAC GOT6": mesmo cartão, R$ 886,19, próxima
  // parcela jan/2027 e 2 restantes nas duas origens = duplicidade.
  const grupo = {
    id: 'g-movida-alias', descricao: 'MOVIDA PARTICIPACOES', contaId: 'cc1',
    valorParcela: 886.19, totalParcelas: 2, primeiraData: '2027-01-10', parcelas: []
  };
  const L = [
    tx('2027-01-10', 'MOVIDA RAC GOT6', 886.19),
    tx('2027-02-10', 'MOVIDA RAC GOT6', 886.19)
  ];
  const r = S.selectInstallmentsOverview(model(L, [grupo]), REF);
  assert.equal(r.itens.length, 1);
  assert.equal(r.itens[0].origem, 'grupo');
  assert.equal(r.itens[0].saldoRestante, 1772.38);
  assert.equal(r.saldoParceladoTotal, 1772.38);
});
