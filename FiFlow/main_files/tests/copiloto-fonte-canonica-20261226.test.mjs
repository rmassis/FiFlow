// Regressão 26/12/2026 — divergência Copiloto × telas (revalidada em
// produção 12:53–12:54): Copiloto Entrou 21.120,08 / Saiu 11.481,37 /
// Sobrou 9.638,71 e Outros 6.325,31, contra Painel Receita 22.916,35 /
// Despesa 6.117,94 / Economia 16.798,41 e composição Outros 2.570,50;
// pendências Copiloto 481 contra Radar 131 organizar + 9 ação = 140;
// contas a pagar Copiloto 1 atrasada (Amazon 56,45) contra Atrasadas 0.
//
// Causa raiz: o Copiloto tinha soma própria simplificada (store crua sem
// dedupe, só flag isTransfer, cartão só tipo exato 'credit', pendências
// contando lançamentos, contas a pagar raw), enquanto as telas usam
// dedupe + buildNormalizedModel + seletores + Radar. A correção unifica a
// fonte: api/_lib/canonical-model.js reusa os mesmos arquivos das telas.
//
// As fixtures abaixo reproduzem os valores reais ao centavo combinando os
// mecanismos da divergência (pagamento de fatura fora da analítica,
// transferência interna sem flag, rendimento marcado como transferência,
// clusters do Radar, compra de cartão virando conta a pagar).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { runCopilotRead } from '../api/_lib/copilot-agent.js';
import { buildCanonicalModel, canonicalPeriod, selectors } from '../api/_lib/canonical-model.js';

const require = createRequire(import.meta.url);
const S = require('../assets/js/fiflow-selectors.js');
const REF = new Date('2026-12-26T15:00:00Z'); // 26/12/2026 12:00 -03

function summaryStore() {
  return {
    accounts: [
      { id: 'acc1', name: 'Conta', bank: 'Banco', type: 'checking' },
      { id: 'card1', name: 'Cartão', bank: 'Banco', type: 'credit_card' }
    ],
    transactions: [
      { id: 'n1', accountId: 'acc1', date: '2026-11-05', period: '2026-11', description: 'SALARIO NOV', cat: 'Salário', amount: 20000, status: 'efetivado' },
      // Base que os dois lados enxergavam igual
      { id: 's1', accountId: 'acc1', date: '2026-12-05', period: '2026-12', description: 'SALARIO', cat: 'Salário', amount: 21120.08, status: 'efetivado' },
      { id: 'o1', accountId: 'acc1', date: '2026-12-07', period: '2026-12', description: 'PIX LOJA', cat: 'Outros', amount: -2570.50, status: 'efetivado' },
      { id: 'm1', accountId: 'acc1', date: '2026-12-08', period: '2026-12', description: 'MERCADO', cat: 'Supermercado', amount: -3547.44, status: 'efetivado' },
      // Rendimento com flag de transferência: Painel conta como receita
      // (rendimento nunca é transferência), Copiloto antigo neutralizava.
      { id: 'r1', accountId: 'acc1', date: '2026-12-06', period: '2026-12', description: 'REMUNERACAO APLICACAO', cat: 'Rendimento Financeiro', amount: 1796.27, status: 'efetivado', isTransfer: true },
      // Pagamento de fatura em "Outros" fora da analítica: Painel exclui
      // (compra já contou no cartão), Copiloto antigo somava em Outros.
      { id: 'f1', accountId: 'acc1', date: '2026-12-10', period: '2026-12', description: 'PAGAMENTO DE FATURA CARTAO', cat: 'Outros', amount: -3754.81, status: 'efetivado', excludedFromAnalytics: true },
      // Transferência interna sem flag, só categoria: Painel neutraliza,
      // Copiloto antigo somava como saída.
      { id: 'tr1', accountId: 'acc1', date: '2026-12-11', period: '2026-12', description: 'TRANSFERENCIA PARA POUPANCA', cat: 'Transferência Enviada', amount: -1608.62, status: 'efetivado' }
    ],
    contasPagar: [], userRules: [], userCategories: [], savingsGoals: [], budgets: {}
  };
}

// Fórmula antiga do Copiloto, só para provar que a fixture reproduz a
// divergência observada em produção.
function legacySummary(store, period) {
  const accountMap = new Map(store.accounts.map((a) => [a.id, a]));
  let income = 0; let expense = 0; let outros = 0;
  for (const t of store.transactions) {
    if (t.period !== period || t.status === 'previsto' || t.isTransfer) continue;
    const acc = accountMap.get(t.accountId);
    const credit = acc && (acc.type === 'credit' || acc.type === 'CREDIT');
    const isIncome = credit ? t.amount < 0 : t.amount > 0;
    if (isIncome) income += Math.abs(t.amount);
    else {
      expense += Math.abs(t.amount);
      if ((t.cat || 'Outros') === 'Outros') outros += Math.abs(t.amount);
    }
  }
  const r2 = (v) => Math.round(v * 100) / 100;
  return { income: r2(income), expense: r2(expense), net: r2(income - expense), outros: r2(outros) };
}

test('resumo do mês: fixture reproduz a divergência e Copiloto agora bate com o Painel ao centavo', () => {
  const store = summaryStore();
  assert.deepEqual(legacySummary(store, '2026-12'), {
    income: 21120.08, expense: 11481.37, net: 9638.71, outros: 6325.31
  }, 'fixture = números antigos do Copiloto em produção');

  const before = JSON.stringify(store.transactions);
  const read = runCopilotRead(store, 'summary', { referenceDate: REF });
  assert.equal(JSON.stringify(store.transactions), before, 'leitura não muta a store');
  assert.deepEqual(
    { income: read.data.income, expense: read.data.expense, net: read.data.net },
    { income: 22916.35, expense: 6117.94, net: 16798.41 },
    'Copiloto = Painel (Receita/Despesa/Economia)'
  );
  const outros = read.data.categories.find((c) => c.cat === 'Outros');
  assert.equal(outros.value, 2570.50, 'Outros = composição das saídas do Painel');
  assert.match(read.reply, /Entrou: \*\*R\$\s?22\.916,35\*\*/);
  assert.match(read.reply, /Saiu: \*\*R\$\s?6\.117,94\*\*/);
  assert.match(read.reply, /Sobrou: \*\*R\$\s?16\.798,41\*\*/);

  // E é literalmente o seletor da tela sobre o mesmo modelo.
  const model = buildCanonicalModel(summaryStore(), REF);
  const period = canonicalPeriod(model, REF);
  assert.equal(read.data.income, S.getReceitaMes(model, period, REF));
  assert.equal(read.data.expense, S.getDespesaMes(model, period, REF));
  assert.equal(read.data.net, S.getEconomiaMes(model, period, REF));
  assert.equal(selectors, S, 'servidor reusa o mesmo módulo de seletores da tela');
});

test('resumo: dedupe, previsto futuro, cartão credit_card e par de transferência estrutural', () => {
  const store = {
    accounts: [
      { id: 'acc1', name: 'Conta', bank: 'Banco', type: 'checking' },
      { id: 'acc2', name: 'Poupança', bank: 'Banco', type: 'checking' },
      { id: 'card1', name: 'Cartão', bank: 'Banco', type: 'credit_card' }
    ],
    transactions: [
      { id: 'n1', accountId: 'acc1', date: '2026-11-05', period: '2026-11', description: 'SALARIO NOV', cat: 'Salário', amount: 5000, status: 'efetivado' },
      { id: 's1', accountId: 'acc1', date: '2026-12-05', period: '2026-12', description: 'SALARIO', cat: 'Salário', amount: 5000, status: 'efetivado' },
      // Duplicata bancária (mesma conta/data/valor/descrição): Painel dedupa
      { id: 'd1', accountId: 'acc1', date: '2026-12-06', period: '2026-12', description: 'MERCADO CENTRAL', cat: 'Supermercado', amount: -300, status: 'efetivado' },
      { id: 'd2', accountId: 'acc1', date: '2026-12-06', period: '2026-12', description: 'MERCADO CENTRAL', cat: 'Supermercado', amount: -300, status: 'efetivado' },
      // Previsto com data futura dentro do mês: fora dos KPIs realizados
      { id: 'p1', accountId: 'acc1', date: '2026-12-31', period: '2026-12', description: 'ALUGUEL', cat: 'Moradia', amount: -2000, status: 'efetivado' },
      // Compra em cartão com tipo 'credit_card' (variante real): despesa
      { id: 'c1', accountId: 'card1', date: '2026-12-07', period: '2026-12', description: 'LOJA', cat: 'Compras', amount: 150, status: 'efetivado', operationType: 'CREDIT_CARD' },
      // Par estrutural de transferência interna sem flag/categoria canônica
      { id: 't1', accountId: 'acc1', date: '2026-12-08', period: '2026-12', description: 'PIX TRANSF', cat: 'Outros', amount: -1000, status: 'efetivado', operationType: 'PIX' },
      { id: 't2', accountId: 'acc2', date: '2026-12-08', period: '2026-12', description: 'PIX TRANSF', cat: 'Outros Recebimentos', amount: 1000, status: 'efetivado', operationType: 'PIX' }
    ],
    contasPagar: [], userRules: [], userCategories: [], savingsGoals: [], budgets: {}
  };
  const read = runCopilotRead(store, 'summary', { referenceDate: REF });
  assert.deepEqual(
    { income: read.data.income, expense: read.data.expense, net: read.data.net },
    { income: 5000, expense: 450, net: 4550 }
  );
});

test('pendências: 481 lançamentos viram 131 grupos + 9 ação, como o Radar', () => {
  const syll = ['AL', 'BE', 'CA', 'DO', 'EL', 'FA', 'GO', 'HA', 'IL', 'JA', 'KA', 'LO', 'MA', 'NO', 'OR', 'PA', 'QU', 'RA', 'SO', 'TA', 'UR', 'VA', 'XA', 'ZA'];
  const name = (i) => {
    let n = ''; let x = i;
    do { n = syll[x % syll.length] + n; x = Math.floor(x / syll.length); } while (x > 0);
    return `LOJA ${n} COMERCIO`;
  };
  const txs = [];
  let id = 0;
  for (let c = 0; c < 131; c++) {
    const n = c < 88 ? 4 : 3; // 88*4 + 43*3 = 481 lançamentos em 131 grupos
    for (let k = 0; k < n; k++) {
      const m = String(((c + k) % 12) + 1).padStart(2, '0');
      const d = String(((c * 3 + k * 7) % 27) + 1).padStart(2, '0');
      txs.push({
        id: `t${id++}`, accountId: 'card1', date: `2025-${m}-${d}`, period: `2025-${m}`,
        description: name(c), cat: 'Outros', amount: 20 + c * 0.37 + k * 1.13,
        status: 'efetivado', needsIdentification: true
      });
    }
  }
  assert.equal(txs.length, 481, 'fixture = contagem crua antiga do Copiloto');
  const accounts = [{ id: 'card1', name: 'Cartão', bank: 'Banco', type: 'credit' }];
  for (let i = 0; i < 9; i++) {
    accounts.push({ id: `idle${i}`, name: `Conta ${i}`, bank: 'Banco', type: 'checking', initialBalance: 1000 + i });
  }
  const store = {
    accounts, transactions: txs, contasPagar: [],
    userRules: [], userCategories: [], savingsGoals: [], budgets: {}
  };
  const read = runCopilotRead(store, 'pendencies', { referenceDate: REF });
  assert.deepEqual(
    { organization: read.data.organization, action: read.data.action, total: read.data.total },
    { organization: 131, action: 9, total: 140 },
    'Copiloto = contadores do Radar (organizar + ação)'
  );
  assert.match(read.reply, /131 grupo\(s\) para organizar/);
  assert.match(read.reply, /9 alerta\(s\) que precisam de ação/);

  // Dispensa feita na tela (localStorage) também vale no Copiloto.
  const dismissed = runCopilotRead(JSON.parse(JSON.stringify(store)), 'pendencies', {
    referenceDate: REF,
    radarDismissedIds: ['idle_balance_idle0', 'idle_balance_idle1']
  });
  assert.equal(dismissed.data.action, 7, 'alertas dispensados na tela saem da contagem');
  assert.equal(dismissed.data.organization, 131);
});

test('contas a pagar: Amazon de cartão não é atrasada; KPI igual à tela', () => {
  const store = {
    accounts: [
      { id: 'acc1', name: 'Conta', bank: 'Banco', type: 'checking' },
      { id: 'card1', name: 'Cartão', bank: 'Banco', type: 'credit' }
    ],
    transactions: [
      { id: 'a1', accountId: 'card1', date: '2026-11-02', period: '2026-11', description: 'AMAZON', cat: 'Compras', amount: 56.45, status: 'efetivado', operationType: 'CREDIT_CARD' }
    ],
    contasPagar: [
      // Compra individual de cartão persistida como conta mensal: a tela
      // reconcilia (some da lista/KPI), o Copiloto antigo lia raw e dizia
      // "1 atrasada Amazon 56,45".
      { id: 'cp-amazon', descricao: 'AMAZON', valor: 56.45, vencimento: '2026-11-15', recorrencia: 'mensal', categoriaId: 'Compras', contaId: 'card1', status: 'aberta', pagamentosPorData: {} },
      { id: 'cp-energia', descricao: 'Fatura de energia', valor: 200, vencimento: '2026-12-28', recorrencia: 'mensal', categoriaId: 'Moradia', contaId: '', status: 'aberta', pagamentosPorData: {} }
    ],
    userRules: [], userCategories: [], savingsGoals: [], budgets: {}
  };
  const read = runCopilotRead(store, 'bills', { referenceDate: REF });
  assert.deepEqual(
    { open: read.data.open, overdue: read.data.overdue, total: read.data.total },
    { open: 1, overdue: 0, total: 200 }
  );
  assert.doesNotMatch(read.reply, /AMAZON/);
  assert.match(read.reply, /nenhuma atrasada/);

  const model = buildCanonicalModel(JSON.parse(JSON.stringify(store)), REF);
  const kpis = S.selectContasPagarKPIs(model, '2026-12', REF);
  assert.equal(read.data.open, kpis.openCount);
  assert.equal(read.data.overdue, kpis.overdueCount);
  assert.equal(read.data.total, kpis.aPagarNoMes);
});

test('leitura canônica em store grande não regride performance', (t) => {
  const txs = [];
  for (let i = 0; i < 1789; i++) {
    const m = String((i % 12) + 1).padStart(2, '0');
    const p = i < 1700 ? `2025-${m}` : '2026-12';
    txs.push({
      id: `tx-${i}`, accountId: i % 7 === 0 ? 'card1' : 'acc1',
      date: `${p}-${String((i % 27) + 1).padStart(2, '0')}`, period: p,
      description: `LANCAMENTO ${i}`,
      cat: ['Supermercado', 'Transporte', 'Salário', 'Outros'][i % 4],
      amount: i % 5 === 0 ? 100 + (i % 50) : -(10 + (i % 90)),
      status: 'efetivado'
    });
  }
  const store = {
    accounts: [{ id: 'acc1', type: 'checking' }, { id: 'card1', type: 'credit' }],
    transactions: txs, contasPagar: [], userRules: [], userCategories: [],
    savingsGoals: [], budgets: {}
  };
  for (const tool of ['summary', 'pendencies', 'bills']) {
    const started = Date.now();
    runCopilotRead(JSON.parse(JSON.stringify(store)), tool, { referenceDate: REF });
    const elapsed = Date.now() - started;
    t.diagnostic(`${tool} store 1789 tx: ${elapsed}ms`);
    assert.ok(elapsed < 2000, `${tool} levou ${elapsed}ms`);
  }
});
