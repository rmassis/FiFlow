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

// Resíduo 2 (24/12/2026): 5 "Atrasadas" duplicadas somando R$ 390,82 eram
// COMPRAS INDIVIDUAIS no cartão persistidas em store.contasPagar (não fatura/
// pagamento de fatura, que o PR #11 já reconciliava). Compra individual no
// cartão nunca é conta a pagar: a fatura é a conta.
function residuo2Store() {
  const compras = [
    { descricao: 'DECOLAR.COM', valor: 91.97, vencimento: '2026-12-01', contaId: 'acc-inter-cc' },
    { descricao: 'AMAZON', valor: 56.45, vencimento: '2026-12-02', contaId: 'acc-inter-cc' },
    { descricao: 'HOSTINGER', valor: 62.31, vencimento: '2026-12-03', contaId: 'acc-inter-cc' },
    { descricao: 'LANCHONETE JARDINS 1', valor: 12.10, vencimento: '2026-12-04', contaId: 'acc-sant-cc' },
    { descricao: 'STP PAY', valor: 167.99, vencimento: '2026-12-04', contaId: 'acc-inter-cc' }
  ];
  return {
    accounts: [
      { id: 'acc-inter-cc', name: 'Cartão Inter', bank: 'Inter', type: 'credit', tipo: 'cartao' },
      { id: 'acc-sant-cc', name: 'Cartão Santander', bank: 'Santander', type: 'credit', tipo: 'cartao' },
      { id: 'acc-inter', name: 'Conta Inter', bank: 'Inter', type: 'checking' }
    ],
    transactions: [
      // As compras individuais já lançadas no cartão (entram na fatura)
      ...compras.map((c, i) => ({
        id: `tx-compra-${i}`, contaId: c.contaId, data: c.vencimento, period: '2026-12',
        amount: c.valor, descricao: c.descricao, cat: 'Compras', status: 'efetivado', operationType: 'CARTAO'
      })),
      { id: 'tx-escola', contaId: 'acc-inter', data: '2026-12-05', period: '2026-12', amount: -500, descricao: 'Escola Municipal', cat: 'Educação', status: 'efetivado' }
    ],
    contasPagar: [
      ...compras.map((c, i) => ({
        id: `cp-compra-${i}`, descricao: c.descricao, valor: c.valor, vencimento: c.vencimento,
        recorrencia: 'unica', categoriaId: 'Compras', contaId: c.contaId, status: 'aberta'
      })),
      // Contas reais preservadas
      { id: 'cp-escola', descricao: 'Escola', valor: 500, vencimento: '2026-12-05', recorrencia: 'mensal', categoriaId: 'Educação', contaId: 'acc-inter', status: 'aberta', pagamentosPorData: { '2026-12-05': 'paga' } },
      { id: 'cp-energia', descricao: 'Fatura de energia Equatorial', valor: 180.40, vencimento: '2026-12-15', recorrencia: 'unica', categoriaId: 'Moradia', contaId: 'acc-inter', status: 'aberta' },
      { id: 'cp-aluguel', descricao: 'Aluguel', valor: 1500, vencimento: '2026-12-28', recorrencia: 'unica', categoriaId: 'Moradia', contaId: 'acc-inter', status: 'aberta' },
      { id: 'cp-fatura-futura', descricao: 'Fatura Inter', valor: 320, vencimento: '2027-01-10', recorrencia: 'unica', categoriaId: 'Cartão de Crédito', contaId: 'acc-inter-cc', status: 'aberta' },
      { id: 'cp-fatura-vencida', descricao: 'Fatura Nubank', valor: 300, vencimento: '2026-12-10', recorrencia: 'unica', categoriaId: 'Cartão de Crédito', contaId: '', status: 'aberta' },
      // Vinculada ao cartão, mas SEM compra correspondente lançada: continua visível
      { id: 'cp-sem-lancamento', descricao: 'Seguro do carro', valor: 210, vencimento: '2026-12-08', recorrencia: 'unica', categoriaId: 'Seguros', contaId: 'acc-inter-cc', status: 'aberta' }
    ]
  };
}

test('resíduo 2: compras individuais no cartão somem de Atrasadas/KPIs; contas reais ficam', () => {
  const model = S.buildNormalizedModel(residuo2Store(), REF);
  const occ = S.getContasPagarOcorrencias(model, { periodo: '2026-12' }, REF);
  const descricoes = occ.map((o) => o.descricao);
  for (const dup of ['DECOLAR.COM', 'AMAZON', 'HOSTINGER', 'LANCHONETE JARDINS 1', 'STP PAY']) {
    assert.ok(!descricoes.includes(dup), `${dup} não deveria aparecer`);
  }
  for (const real of ['Escola', 'Fatura de energia Equatorial', 'Aluguel', 'Fatura Nubank', 'Seguro do carro']) {
    assert.ok(descricoes.includes(real), `${real} deveria continuar`);
  }
  const jan = S.getContasPagarOcorrencias(model, { periodo: '2027-01' }, REF);
  assert.ok(jan.some((o) => o.descricao === 'Fatura Inter' && o.status === 'aberta'));

  const kpis = S.selectContasPagarKPIs(model, '2026-12', REF);
  // Atrasadas = energia 180,40 + fatura vencida sem pagamento 300 + seguro 210
  assert.equal(kpis.atrasadas, 690.40);
  assert.equal(kpis.overdueCount, 3);
  const pagasLista = occ.filter((o) => o.status === 'paga').reduce((s, o) => s + o.valor, 0);
  assert.equal(kpis.pago, pagasLista);
  assert.equal(kpis.pago, 500);
});

test('resíduo 2: conta mensal vinculada ao cartão — mês já lançado some e projeção não vira conta', () => {
  const store = residuo2Store();
  store.contasPagar = [
    { id: 'cp-hostinger', descricao: 'HOSTINGER', valor: 62.31, vencimento: '2026-12-03', recorrencia: 'mensal', categoriaId: 'Assinaturas Digitais', contaId: 'acc-inter-cc', status: 'aberta' }
  ];
  const model = S.buildNormalizedModel(store, REF);
  const occ = S.getContasPagarOcorrencias(model, { monthsAhead: 12 }, REF);
  const vencimentos = occ.map((o) => o.vencimento);
  assert.ok(!vencimentos.includes('2026-12-03'));
  // Conclusão da Fase 1: projeção de compra já lançada, sem evidência de
  // obrigação real futura, não entra na lista/KPIs (antes ficava como
  // lembrete do mês futuro e depois virava "atrasada" pelo calendário).
  assert.ok(!vencimentos.includes('2027-01-03'));
});

test('resíduo 2 (raiz): compra no cartão não vira conta prevista, mesmo com operationType CARTAO', () => {
  const store = residuo2Store();
  store.contasPagar = [];
  store.transactions = [
    { id: 'a1', contaId: 'acc-inter-cc', data: '2026-11-03', period: '2026-11', amount: 62.31, descricao: 'HOSTINGER', cat: 'Assinaturas Digitais', status: 'efetivado', operationType: 'CARTAO' },
    { id: 'a2', contaId: 'acc-inter-cc', data: '2026-12-03', period: '2026-12', amount: 62.31, descricao: 'HOSTINGER', cat: 'Assinaturas Digitais', status: 'efetivado', operationType: 'CARTAO' },
    // Conta cuja classificação não veio como cartão, mas o lançamento é de cartão
    { id: 'a3', contaId: 'acc-inter', data: '2026-11-04', period: '2026-11', amount: -167.99, descricao: 'STP PAY', cat: 'Serviços', status: 'efetivado', operationType: 'CARTAO' },
    { id: 'a4', contaId: 'acc-inter', data: '2026-12-04', period: '2026-12', amount: -167.99, descricao: 'STP PAY', cat: 'Serviços', status: 'efetivado', operationType: 'CARTAO' }
  ];
  const model = S.buildNormalizedModel(store, REF);
  const predicted = S.detectRecurringBillsForecast(model, { activePeriod: '2026-12' }, REF);
  assert.ok(!predicted.some((p) => /hostinger|stp/i.test(p.descricao)));
});

// Resíduo 3 (24/12/2026): após o PR #13, as mesmas 5 compras (R$ 390,82)
// persistiam em Atrasadas no app real, com vencimento exibido rolante
// (23/12). Cenário fiel às variações que quebravam o casamento frágil do
// PR #13: item sem conta vinculada válida/categoria comum, conta duplicada
// não classificada como cartão, operationType do Pluggy ("CREDIT_CARD"),
// comerciante divergente no extrato ("AMZN MKTP"), vencimento rolante no
// fim do mês em conta mensal e item sem vencimento persistido.
function residuo3Store() {
  return {
    accounts: [
      // Conta duplicada do Inter ainda NÃO classificada como cartão
      { id: 'acc-inter-dup', name: 'Inter', bank: 'Inter', type: 'checking' },
      { id: 'acc-sant-cc', name: 'Cartão Santander', bank: 'Santander', type: 'credit', tipo: 'cartao' },
      { id: 'acc-inter', name: 'Conta Inter', bank: 'Inter', type: 'checking' }
    ],
    transactions: [
      // Compras já lançadas (entram na fatura), grafia real de extrato
      { id: 'tx-decolar', accountId: 'acc-inter-dup', date: '2026-12-01', period: '2026-12', amount: 91.97, description: 'DECOLAR VIAGENS', cat: 'Viagens', status: 'Liquidado', operationType: 'CREDIT_CARD', billId: 'bill-inter-12' },
      { id: 'tx-amazon', accountId: 'acc-inter-dup', date: '2026-12-02', period: '2026-12', amount: 56.45, description: 'AMZN MKTP BR', cat: 'Compras', status: 'Liquidado', operationType: 'CREDIT_CARD', billId: 'bill-inter-12' },
      { id: 'tx-hostinger', accountId: 'acc-inter-dup', date: '2026-12-03', period: '2026-12', amount: 62.31, description: 'HOSTINGER INTL', cat: 'Assinaturas Digitais', status: 'Liquidado', operationType: 'CREDIT_CARD' },
      { id: 'tx-lanchonete', accountId: 'acc-sant-cc', date: '2026-12-04', period: '2026-12', amount: 12.10, description: 'LANCHONETE JARDINS', cat: 'Alimentação', status: 'Liquidado' },
      { id: 'tx-stp', accountId: 'acc-inter-dup', date: '2026-12-04', period: '2026-12', amount: 167.99, description: 'STP*PAY SERVICOS', cat: 'Serviços', status: 'Liquidado', operationType: 'CREDIT_CARD', billId: 'bill-inter-12' },
      { id: 'tx-escola', accountId: 'acc-inter', date: '2026-12-05', period: '2026-12', amount: -500, description: 'Escola Municipal', cat: 'Educação', status: 'Liquidado' }
    ],
    contasPagar: [
      // As 5 duplicadas: contaId órfão/vazio ou duplicado, categoria comum,
      // mensal com vencimento rolante (23/12) ou sem vencimento persistido
      { id: 'cp-decolar', descricao: 'DECOLAR.COM', valor: 91.97, vencimento: '2026-12-23', recorrencia: 'mensal', categoriaId: 'Viagens', contaId: 'acc-removida', status: 'aberta' },
      { id: 'cp-amazon', descricao: 'AMAZON', valor: 56.45, vencimento: '2026-12-23', recorrencia: 'mensal', categoriaId: 'Compras', contaId: '', status: 'aberta' },
      { id: 'cp-hostinger', descricao: 'HOSTINGER', valor: 62.31, vencimento: '2026-12-23', recorrencia: 'mensal', categoriaId: 'Assinaturas Digitais', contaId: 'acc-inter-dup', status: 'aberta' },
      { id: 'cp-lanchonete', descricao: 'LANCHONETE JARDINS 1', valor: 12.10, recorrencia: 'unica', categoriaId: 'Alimentação', contaId: '', status: 'atrasada' },
      { id: 'cp-stp', descricao: 'STP PAY', valor: 167.99, vencimento: '2026-12-23', recorrencia: 'unica', categoriaId: 'Serviços', contaId: 'acc-inter-dup', status: 'aberta' },
      // Contas reais preservadas
      { id: 'cp-escola', descricao: 'Escola', valor: 500, vencimento: '2026-12-05', recorrencia: 'mensal', categoriaId: 'Educação', contaId: 'acc-inter', status: 'aberta', pagamentosPorData: { '2026-12-05': 'paga' } },
      { id: 'cp-energia', descricao: 'Fatura de energia Equatorial', valor: 91.97, vencimento: '2026-12-15', recorrencia: 'unica', categoriaId: 'Moradia', contaId: 'acc-inter', status: 'aberta' },
      { id: 'cp-aluguel', descricao: 'Aluguel', valor: 1500, vencimento: '2026-12-28', recorrencia: 'unica', categoriaId: 'Moradia', contaId: 'acc-inter', status: 'aberta' },
      { id: 'cp-fatura-futura', descricao: 'Fatura Inter', valor: 320, vencimento: '2027-01-10', recorrencia: 'unica', categoriaId: 'Cartão de Crédito', contaId: 'acc-inter-dup', status: 'aberta' },
      { id: 'cp-fatura-vencida', descricao: 'Fatura Nubank', valor: 300, vencimento: '2026-12-10', recorrencia: 'unica', categoriaId: 'Cartão de Crédito', contaId: '', status: 'aberta' },
      { id: 'cp-sem-lancamento', descricao: 'Seguro do carro', valor: 210, vencimento: '2026-12-08', recorrencia: 'unica', categoriaId: 'Seguros', contaId: 'acc-sant-cc', status: 'aberta' }
    ]
  };
}

test('resíduo 3: as 5 compras somem mesmo sem vínculo/categoria de cartão e com vencimento rolante', () => {
  const model = S.buildNormalizedModel(residuo3Store(), REF);
  const occ = S.getContasPagarOcorrencias(model, { periodo: '2026-12' }, REF);
  const descricoes = occ.map((o) => o.descricao);
  for (const dup of ['DECOLAR.COM', 'AMAZON', 'HOSTINGER', 'LANCHONETE JARDINS 1', 'STP PAY']) {
    assert.ok(!descricoes.includes(dup), `${dup} não deveria aparecer em dez/2026`);
  }
  for (const real of ['Escola', 'Fatura de energia Equatorial', 'Aluguel', 'Fatura Nubank', 'Seguro do carro']) {
    assert.ok(descricoes.includes(real), `${real} deveria continuar`);
  }
  // Mensal: projeção de compra lançada sem obrigação real não permanece
  // nem como lembrete futuro; fatura (obrigação real) continua projetando.
  const jan = S.getContasPagarOcorrencias(model, { periodo: '2027-01' }, REF);
  assert.ok(!jan.some((o) => o.descricao === 'HOSTINGER'));
  assert.ok(jan.some((o) => o.descricao === 'Fatura Inter' && o.status === 'aberta'));

  const kpis = S.selectContasPagarKPIs(model, '2026-12', REF);
  // Atrasadas = energia 91,97 (mesmo valor da Decolar, comerciante diverso)
  // + fatura vencida sem pagamento 300 + seguro sem lançamento 210
  assert.equal(kpis.atrasadas, 601.97);
  assert.equal(kpis.overdueCount, 3);
  const pagasLista = occ.filter((o) => o.status === 'paga').reduce((s, o) => s + o.valor, 0);
  assert.equal(kpis.pago, pagasLista);
  assert.equal(kpis.pago, 500);
});

test('resíduo 3: vínculo direto com a transação e valor total parcelado também reconciliam', () => {
  const store = residuo3Store();
  store.transactions = [
    { id: 'tx-parc', accountId: 'acc-sant-cc', date: '2026-12-06', period: '2026-12', amount: 100, description: 'LOJA XYZ PARC 01/03', cat: 'Compras', status: 'Liquidado', installmentNumber: 1, totalInstallments: 3 },
    { id: 'tx-link', accountId: 'acc-sant-cc', date: '2026-11-20', period: '2026-11', amount: 77.70, description: 'COBRANCA DIVERSA', cat: 'Outros', status: 'Liquidado' }
  ];
  store.contasPagar = [
    { id: 'cp-parc', descricao: 'LOJA XYZ', valor: 300, vencimento: '2026-12-06', recorrencia: 'unica', categoriaId: 'Compras', contaId: '', status: 'aberta' },
    { id: 'cp-link', descricao: 'Assinatura anual', valor: 77.70, vencimento: '2026-12-20', recorrencia: 'unica', categoriaId: 'Assinaturas Digitais', contaId: '', status: 'aberta', transactionId: 'tx-link' }
  ];
  const model = S.buildNormalizedModel(store, REF);
  const occ = S.getContasPagarOcorrencias(model, { periodo: '2026-12' }, REF);
  assert.equal(occ.length, 0);
});

test('resíduo 3 (raiz): compra de cartão via billId/CREDIT_CARD não vira conta prevista', () => {
  const store = residuo3Store();
  store.contasPagar = [];
  store.transactions = [
    { id: 'b1', accountId: 'acc-inter-dup', date: '2026-11-03', period: '2026-11', amount: 62.31, description: 'HOSTINGER INTL', cat: 'Assinaturas Digitais', status: 'Liquidado', operationType: 'CREDIT_CARD', billId: 'bill-11' },
    { id: 'b2', accountId: 'acc-inter-dup', date: '2026-12-03', period: '2026-12', amount: 62.31, description: 'HOSTINGER INTL', cat: 'Assinaturas Digitais', status: 'Liquidado', operationType: 'CREDIT_CARD', billId: 'bill-12' }
  ];
  const model = S.buildNormalizedModel(store, REF);
  const predicted = S.detectRecurringBillsForecast(model, { activePeriod: '2026-12' }, REF);
  assert.ok(!predicted.some((p) => /hostinger/i.test(p.descricao)));
});

// Resíduo 4 (24/12/2026): código servido era o novo (v2.76, marcadores
// presentes) e previstas nunca são 'atrasada' — as 5 linhas são ocorrências
// persistidas cuja transação não estava classificada como cartão no modelo
// (órfã após reconexão/remoção, tipo fora do vocabulário exato ou débito).
test('resíduo 4: as 5 compras somem com tx órfã, débito ou tipo credit_card; contas reais ficam', () => {
  const compras = [
    ['DECOLAR', '2026-12-01', 91.97], ['AMAZONMKTPLC*LOIBRASIL', '2026-12-02', 56.45],
    ['DM hostingercomb', '2026-12-03', 62.31], ['LANCHONETE E CONVEN', '2026-12-04', 12.10],
    ['STP*riseguide.com', '2026-12-04', 167.99]
  ];
  const contasPagar = [
    ...compras.map((c, i) => ({ id: `cp4-${i}`, descricao: c[0], valor: c[2], vencimento: c[1], recorrencia: 'unica', categoriaId: 'Compras', contaId: '', status: 'aberta' })),
    { id: 'cp4-escola', descricao: 'Escola', valor: 500, vencimento: '2026-12-05', recorrencia: 'mensal', categoriaId: 'Educação', contaId: 'acc-inter', status: 'aberta', pagamentosPorData: { '2026-12-05': 'paga' } },
    { id: 'cp4-energia', descricao: 'Fatura de energia Equatorial', valor: 91.97, vencimento: '2026-12-15', recorrencia: 'unica', categoriaId: 'Moradia', contaId: 'acc-inter', status: 'aberta' },
    { id: 'cp4-seguro', descricao: 'Seguro do carro', valor: 210, vencimento: '2026-12-08', recorrencia: 'unica', categoriaId: 'Seguros', contaId: '', status: 'aberta' }
  ];
  const cenarios = [
    // Tx órfã no formato do sync (sem accountType, operationType OUTROS)
    { accounts: [{ id: 'acc-inter', name: 'Conta Inter', bank: 'Inter', type: 'checking' }],
      transactions: compras.map((c, i) => ({ id: `o${i}`, accountId: 'acc-removida', date: c[1], amount: c[2], description: c[0], cat: 'Compras', status: 'Liquidado', openFinance: true, operationType: 'OUTROS', billId: null })) },
    // Compra no débito (conta corrente)
    { accounts: [{ id: 'acc-inter', name: 'Conta Inter', bank: 'Inter', type: 'checking' }],
      transactions: compras.map((c, i) => ({ id: `d${i}`, accountId: 'acc-inter', date: c[1], amount: -c[2], description: c[0], cat: 'Compras', status: 'Liquidado', openFinance: true, operationType: 'OUTROS' })) },
    // Conta com tipo fora do vocabulário exato
    { accounts: [{ id: 'acc-cc', name: 'Cartão', bank: 'Inter', type: 'credit_card' }, { id: 'acc-inter', name: 'Conta Inter', bank: 'Inter', type: 'checking' }],
      transactions: compras.map((c, i) => ({ id: `e${i}`, accountId: 'acc-cc', date: c[1], amount: c[2], description: c[0], cat: 'Compras', status: 'Liquidado', openFinance: true, operationType: 'OUTROS' })) }
  ];
  for (const cenario of cenarios) {
    const store = { ...cenario, contasPagar,
      transactions: [...cenario.transactions, { id: 'tx-escola4', accountId: 'acc-inter', date: '2026-12-05', amount: -500, description: 'Escola Municipal', cat: 'Educação', status: 'Liquidado' }] };
    const model = S.buildNormalizedModel(store, REF);
    const occ = S.getContasPagarOcorrencias(model, { periodo: '2026-12' }, REF);
    assert.equal(occ.filter((o) => o.status === 'atrasada').length, 2); // energia + seguro
    assert.ok(occ.some((o) => o.descricao === 'Escola' && o.status === 'paga'));
    const kpis = S.selectContasPagarKPIs(model, '2026-12', REF);
    assert.equal(kpis.atrasadas, 301.97);
    assert.equal(kpis.pago, occ.filter((o) => o.status === 'paga').reduce((s, o) => s + o.valor, 0));
  }
  // Sem transação correspondente, mas item com evidência de cartão no cadastro
  const store = { accounts: [], transactions: [], contasPagar: compras.map((c, i) => ({
    id: `cp4e-${i}`, descricao: c[0], valor: c[2], vencimento: c[1], recorrencia: 'unica',
    categoriaId: 'Compras', contaId: '', status: 'aberta', operationType: 'CREDIT_CARD' })) };
  const occ = S.getContasPagarOcorrencias(S.buildNormalizedModel(store, REF), { periodo: '2026-12' }, REF);
  assert.equal(occ.length, 0);
});

// Conclusão da Fase 1 (24/12/2026) — causa raiz final das 5 linhas
// (R$ 390,82): itens persistidos com recorrência Mensal e vencimento-base
// em nov/2026 (status interno "paga" em 4 deles). A lista expandia a
// recorrência e projetava dez/2026 como "Atrasada" só pelo calendário,
// sem lançamento de dez correspondente. Projeção de compra/despesa já
// lançada, sem evidência de obrigação real futura, não entra em
// Atrasadas/KPIs; recorrência real (aluguel/escola/energia/internet)
// continua projetando. Nada é apagado do store.
function fase1ProjecaoStore(comLancamentoOrigem = true) {
  const cinco = [
    ['DECOLAR', 91.97, '2026-11-03', 'Viagem e Turismo', 'paga'],
    ['AMAZONMKTPLC*LOIBRASIL', 56.45, '2026-11-05', 'Compras', 'paga'],
    ['DM hostingercomb', 62.31, '2026-11-07', 'Tech / IA / Software', 'paga'],
    ['LANCHONETE E CONVEN', 12.10, '2026-11-09', 'Alimentação', 'aberta'],
    ['STP*riseguide.com', 167.99, '2026-11-11', 'Serviços', 'paga']
  ];
  const reais = [
    ['Aluguel', 1500, '2026-11-05', 'Moradia'],
    ['Escola', 500, '2026-11-05', 'Educação'],
    ['Fatura de energia Equatorial', 180.40, '2026-11-15', 'Moradia'],
    ['Internet fibra', 99.99, '2026-11-10', 'Serviços']
  ];
  return {
    accounts: [{ id: 'acc-inter', name: 'Conta Inter', bank: 'Inter', type: 'checking' }],
    transactions: [
      // Origem já lançada em nov/2026; nenhum lançamento em dez/2026.
      ...(comLancamentoOrigem
        ? cinco.map((c, i) => ({ id: `tx-origem-${i}`, contaId: 'acc-inter', data: c[2], period: '2026-11', amount: -c[1], descricao: c[0], cat: c[3], status: 'efetivado' }))
        : []),
      ...reais.map((c, i) => ({ id: `tx-real-${i}`, contaId: 'acc-inter', data: c[2], period: '2026-11', amount: -c[1], descricao: c[0], cat: c[3], status: 'efetivado' }))
    ],
    contasPagar: [
      ...cinco.map((c, i) => ({ id: `cp-fase1-${i}`, descricao: c[0], valor: c[1], vencimento: c[2], recorrencia: 'mensal', categoriaId: c[3], contaId: 'acc-inter', status: c[4] })),
      ...reais.map((c, i) => ({ id: `cp-real-${i}`, descricao: c[0], valor: c[1], vencimento: c[2], recorrencia: 'mensal', categoriaId: c[3], contaId: 'acc-inter', status: 'paga' }))
    ]
  };
}

test('fase 1: projeção mensal das 5 compras some de dez/2026 e dos KPIs; contas reais projetam', () => {
  for (const comOrigem of [true, false]) {
    const store = fase1ProjecaoStore(comOrigem);
    const model = S.buildNormalizedModel(store, REF);
    const nomesCinco = ['DECOLAR', 'AMAZONMKTPLC*LOIBRASIL', 'DM hostingercomb', 'LANCHONETE E CONVEN', 'STP*riseguide.com'];

    // Dez/2026: nenhuma das 5 (nem atrasada, nem aberta); reais atrasadas ficam.
    const dez = S.getContasPagarOcorrencias(model, { periodo: '2026-12' }, REF);
    for (const nome of nomesCinco) {
      assert.ok(!dez.some((o) => o.descricao === nome), `${nome} não deveria projetar para dez/2026`);
    }
    for (const nome of ['Aluguel', 'Escola', 'Fatura de energia Equatorial', 'Internet fibra']) {
      assert.ok(dez.some((o) => o.descricao === nome && o.status === 'atrasada'), `${nome} deveria continuar atrasada em dez/2026`);
    }
    const kpisDez = S.selectContasPagarKPIs(model, '2026-12', REF);
    // Atrasadas = só as reais: 1500 + 500 + 180,40 + 99,99 (sem os R$ 390,82)
    assert.equal(kpisDez.atrasadas, 2280.39);
    assert.equal(kpisDez.aPagarNoMes, 2280.39);
    assert.equal(kpisDez.overdueCount, 4);

    // Jan/2027: projeção futura das 5 também não entra; reais abertas ficam.
    const jan = S.getContasPagarOcorrencias(model, { periodo: '2027-01' }, REF);
    for (const nome of nomesCinco) {
      assert.ok(!jan.some((o) => o.descricao === nome), `${nome} não deveria projetar para jan/2027`);
    }
    assert.equal(jan.filter((o) => o.status === 'aberta').length, 4);
    assert.equal(S.selectContasPagarKPIs(model, '2027-01', REF).aPagarNoMes, 2280.39);

    // Nov/2026 (mês-base): registro persistido preservado — as 4 pagas
    // continuam na leitura e no KPI Pago; nada foi apagado do store.
    const nov = S.getContasPagarOcorrencias(model, { periodo: '2026-11' }, REF);
    assert.equal(nov.filter((o) => nomesCinco.includes(o.descricao) && o.status === 'paga').length, 4);
    assert.equal(store.contasPagar.length, 9);
  }
});

test('fase 1: ocorrência projetada confirmada explicitamente pelo usuário continua visível', () => {
  const store = fase1ProjecaoStore(true);
  // Usuário confirmou a ocorrência de dez/2026 da Decolar (pagamentosPorData):
  // confirmação explícita é evidência de obrigação e preserva a linha.
  store.contasPagar[0].pagamentosPorData = { '2026-11-03': 'paga', '2026-12-03': 'aberta' };
  const model = S.buildNormalizedModel(store, REF);
  const dez = S.getContasPagarOcorrencias(model, { periodo: '2026-12' }, REF);
  assert.ok(dez.some((o) => o.descricao === 'DECOLAR' && o.status === 'atrasada'));
  assert.ok(!dez.some((o) => o.descricao === 'STP*riseguide.com'));
});
