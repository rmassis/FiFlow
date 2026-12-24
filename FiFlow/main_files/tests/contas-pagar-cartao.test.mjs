import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const S = require('../assets/js/fiflow-selectors.js');

// Referência: 24/12/2026 (America/Sao_Paulo), como na validação da Fase 1.
const REF = new Date('2026-12-24T15:00:00Z');

function baseStore() {
  return {
    accounts: [
      { id: 'acc-inter-cc', name: 'Cartão Inter', bank: 'Inter', type: 'credit', tipo: 'cartao' },
      { id: 'acc-inter', name: 'Conta Inter', bank: 'Inter', type: 'checking' },
      { id: 'acc-sant-cc', name: 'Cartão Santander', bank: 'Santander', type: 'credit', tipo: 'cartao' }
    ],
    transactions: [
      // Pagamentos de fatura já lançados na conta corrente, com categoria
      // fora do texto exato 'Pagamento de Fatura' (era a brecha do PR #5).
      { id: 't1', contaId: 'acc-inter', data: '2026-12-10', period: '2026-12', amount: -78.15, descricao: 'Pagamento de fatura Inter', cat: 'Cartão de Crédito', status: 'efetivado' },
      { id: 't2', contaId: 'acc-inter', data: '2026-11-10', period: '2026-11', amount: -90.13, descricao: 'Pagamento de fatura Inter', cat: 'Cartão de Crédito', status: 'efetivado' },
      { id: 't3', contaId: 'acc-inter', data: '2026-12-10', period: '2026-12', amount: -90.13, descricao: 'Pagamento de fatura', cat: 'Outros', status: 'efetivado' },
      { id: 't4', contaId: 'acc-inter', data: '2026-11-20', period: '2026-11', amount: -54.26, descricao: 'Pagamento de fatura Santander', cat: 'Outros', status: 'efetivado' },
      { id: 't5', contaId: 'acc-inter', data: '2026-12-20', period: '2026-12', amount: -54.26, descricao: 'Pagamento de fatura Santander', cat: 'Outros', status: 'efetivado' },
      // Conta real recorrente (deve continuar sendo detectada como prevista)
      { id: 't6', contaId: 'acc-inter', data: '2026-11-05', period: '2026-11', amount: -500, descricao: 'Escola Municipal', cat: 'Educação', status: 'efetivado' },
      { id: 't7', contaId: 'acc-inter', data: '2026-12-05', period: '2026-12', amount: -500, descricao: 'Escola Municipal', cat: 'Educação', status: 'efetivado' }
    ],
    contasPagar: [
      // As 5 duplicadas de cartão persistidas do resíduo (R$ 390,82)
      { id: 'cp-1', descricao: 'Fatura Inter', valor: 78.15, vencimento: '2026-12-10', recorrencia: 'unica', categoriaId: 'Cartão de Crédito', contaId: 'acc-inter-cc', status: 'aberta' },
      { id: 'cp-2', descricao: 'Fatura Inter', valor: 90.13, vencimento: '2026-12-10', recorrencia: 'unica', categoriaId: 'Cartão de Crédito', contaId: 'acc-inter-cc', status: 'aberta' },
      { id: 'cp-3', descricao: 'Pagamento de fatura', valor: 90.13, vencimento: '2026-12-10', recorrencia: 'unica', categoriaId: 'Pagamento de Fatura', contaId: '', status: 'aberta' },
      { id: 'cp-4', descricao: 'Pagamento de fatura', valor: 78.15, vencimento: '2026-12-10', recorrencia: 'unica', categoriaId: 'Pagamento de Fatura', contaId: '', status: 'aberta' },
      { id: 'cp-5', descricao: 'Fatura Santander', valor: 54.26, vencimento: '2026-12-20', recorrencia: 'unica', categoriaId: 'Outros', contaId: 'acc-sant-cc', status: 'aberta' },
      // Contas reais: continuam aparecendo
      { id: 'cp-escola', descricao: 'Escola', valor: 500, vencimento: '2026-12-05', recorrencia: 'mensal', categoriaId: 'Educação', contaId: '', status: 'aberta', pagamentosPorData: { '2026-12-05': 'paga' } },
      { id: 'cp-energia', descricao: 'Fatura de energia Equatorial', valor: 78.15, vencimento: '2026-12-15', recorrencia: 'unica', categoriaId: 'Moradia', contaId: '', status: 'aberta' }
    ]
  };
}

test('duplicadas de cartão já lançadas somem de Atrasadas e dos KPIs; contas reais ficam', () => {
  const model = S.buildNormalizedModel(baseStore(), REF);
  const occ = S.getContasPagarOcorrencias(model, { periodo: '2026-12' }, REF);
  const descricoes = occ.map((o) => o.descricao);
  assert.ok(!descricoes.includes('Fatura Inter'));
  assert.ok(!descricoes.includes('Pagamento de fatura'));
  assert.ok(!descricoes.includes('Fatura Santander'));
  // Fatura de energia é conta real, mesmo com valor igual ao pagamento de fatura
  assert.ok(descricoes.includes('Fatura de energia Equatorial'));
  assert.ok(descricoes.includes('Escola'));

  const kpis = S.selectContasPagarKPIs(model, '2026-12', REF);
  assert.equal(kpis.atrasadas, 78.15); // só a energia
  assert.equal(kpis.overdueCount, 1);
  // KPI Pago bate com as linhas 'paga' da lista (Escola), sem duplicada de cartão
  const pagasLista = occ.filter((o) => o.status === 'paga').reduce((s, o) => s + o.valor, 0);
  assert.equal(kpis.pago, pagasLista);
});

test('pagamento de fatura na conta corrente não vira conta prevista nem assinatura', () => {
  const store = baseStore();
  store.contasPagar = [];
  const model = S.buildNormalizedModel(store, REF);
  const predicted = S.detectRecurringBillsForecast(model, { activePeriod: '2026-12' }, REF);
  assert.ok(!predicted.some((p) => /fatura/i.test(p.descricao)));
  assert.ok(predicted.some((p) => /escola/i.test(p.descricao)));
  const subs = S.selectSubscriptionsOverview(model, REF);
  assert.ok(!subs.items.some((i) => /fatura/i.test(i.nome)));
});

test('fatura futura ou vencida sem pagamento lançado continua visível (conta real)', () => {
  const store = baseStore();
  store.contasPagar = [
    { id: 'cp-futura', descricao: 'Fatura Inter', valor: 320, vencimento: '2027-01-10', recorrencia: 'unica', categoriaId: 'Cartão de Crédito', contaId: 'acc-inter-cc', status: 'aberta' },
    { id: 'cp-sem-pagto', descricao: 'Fatura Nubank', valor: 300, vencimento: '2026-12-10', recorrencia: 'unica', categoriaId: 'Cartão de Crédito', contaId: '', status: 'aberta' }
  ];
  const model = S.buildNormalizedModel(store, REF);
  const jan = S.getContasPagarOcorrencias(model, { periodo: '2027-01' }, REF);
  assert.equal(jan.length, 1);
  assert.equal(jan[0].status, 'aberta');
  const dez = S.getContasPagarOcorrencias(model, { periodo: '2026-12' }, REF);
  assert.equal(dez.length, 1);
  assert.equal(dez[0].status, 'atrasada');
});

test('conta mensal duplicada: meses já lançados somem, mês futuro permanece', () => {
  const store = baseStore();
  store.contasPagar = [
    { id: 'cp-mensal', descricao: 'Fatura Santander', valor: 54.26, vencimento: '2026-11-20', recorrencia: 'mensal', categoriaId: 'Outros', contaId: 'acc-sant-cc', status: 'aberta' }
  ];
  const model = S.buildNormalizedModel(store, REF);
  const occ = S.getContasPagarOcorrencias(model, { monthsAhead: 12 }, REF);
  const vencimentos = occ.map((o) => o.vencimento);
  assert.ok(!vencimentos.includes('2026-11-20'));
  assert.ok(!vencimentos.includes('2026-12-20'));
  assert.ok(vencimentos.includes('2027-01-20'));
});
