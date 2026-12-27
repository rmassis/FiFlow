// Regressão — auditoria do Copiloto em 27/12/2026 (base real, só leitura).
//
// 1) "COMPRA CARTAO DEB" em conta corrente Santander (checking,
//    operationType CARTAO, amount negativo) era tratada como cartão de
//    crédito e o sinal invertia: 213 lançamentos jul–dez/2026
//    (R$ 12.410,50; dez: 27 / R$ 1.954,16) viravam receita em vez de
//    despesa. Só prova de crédito (conta cartão, billId/metadata de
//    fatura, operationType de crédito) inverte o sinal; a reconciliação
//    de contas a pagar/previstas continua valendo para crédito e débito.
// 2) buildMonthlySeries usava os últimos períodos presentes, não meses de
//    calendário; a taxa do período (ponderada) era chamada de "margem
//    média" e um empréstimo de R$ 71.600,36 em fev/2026 (57,25% do que
//    saiu na janela anterior) fazia a variação parecer eficiência.
// 3) Resposta/cards/gráfico em linguagem Casa, com janela exata, mês
//    parcial, fonte e distorção nomeados.
// 4) Trace "Raciocínio (FiFlow Analítico)" com SQL inventado vira
//    "Como calculei (Copiloto)" com fonte/método reais.
// 5) Gráfico: svg com role/aria-label, meses focáveis por teclado/toque,
//    tabela acessível e taxa negativa em escala simétrica, sem clamp.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { buildMonthlySeries } from '../api/_lib/ai-tools.js';
import {
  buildMonthlyComparisonResponse,
  buildTracePayload,
  describeCalculation
} from '../api/_lib/handlers/ai-assistant.js';

const require = createRequire(import.meta.url);
const S = require('../assets/js/fiflow-selectors.js');
const REF = new Date('2026-12-27T15:00:00Z'); // 27/12/2026 12:00 -03

function debitStore() {
  return {
    accounts: [
      { id: 'acc-sant', name: 'Conta Santander', bank: 'Santander', type: 'checking' },
      { id: 'acc-cc', name: 'Cartão Inter', bank: 'Inter', type: 'credit_card' }
    ],
    transactions: [
      { id: 'sal', accountId: 'acc-sant', date: '2026-12-05', period: '2026-12', description: 'SALARIO', cat: 'Salário', amount: 10000, status: 'efetivado' },
      // O defeito: débito em conta corrente com operationType CARTAO
      { id: 'deb1', accountId: 'acc-sant', date: '2026-12-03', period: '2026-12', description: 'COMPRA CARTAO DEB MC PADARIA SAO PAULO BRA', cat: 'Padaria', amount: -195.42, status: 'efetivado', operationType: 'CARTAO', accountType: 'checking' },
      { id: 'deb2', accountId: 'acc-sant', date: '2026-11-03', period: '2026-11', description: 'COMPRA CARTAO DEB MC PADARIA SAO PAULO BRA', cat: 'Padaria', amount: -195.42, status: 'efetivado', operationType: 'CARTAO', accountType: 'checking' },
      // Crédito de verdade: conta cartão (compra positiva = despesa)
      { id: 'cred1', accountId: 'acc-cc', date: '2026-12-04', period: '2026-12', description: 'LOJA CREDITO', cat: 'Compras', amount: 300, status: 'efetivado', operationType: 'CARTAO' },
      // Estorno no crédito (negativo = receita)
      { id: 'cred2', accountId: 'acc-cc', date: '2026-12-06', period: '2026-12', description: 'ESTORNO LOJA', cat: 'Compras', amount: -50, status: 'efetivado', operationType: 'CARTAO' },
      // Conta duplicada não classificada como cartão, mas com billId:
      // continua crédito (a fatura prova), mesmo caindo em checking
      { id: 'bill1', accountId: 'acc-sant', date: '2026-12-07', period: '2026-12', description: 'HOSTINGER INTL', cat: 'Assinaturas Digitais', amount: 62.31, status: 'efetivado', operationType: 'CREDIT_CARD', billId: 'bill-12' }
    ],
    contasPagar: [
      // Item duplicado da compra no débito já lançada: não vira conta
      { id: 'cp-deb', descricao: 'Padaria', valor: 195.42, vencimento: '2026-12-03', recorrencia: 'unica', categoriaId: 'Padaria', contaId: 'acc-sant', status: 'aberta' },
      // Conta real sem lançamento correspondente: continua visível
      { id: 'cp-energia', descricao: 'Fatura de energia Equatorial', valor: 180.40, vencimento: '2026-12-15', recorrencia: 'unica', categoriaId: 'Moradia', contaId: 'acc-sant', status: 'aberta' }
    ]
  };
}

test('débito em conta corrente é despesa (não inverte sinal, não vira credit)', () => {
  const model = S.buildNormalizedModel(debitStore(), REF);
  const byId = new Map(model.lancamentos.map((l) => [l.id, l]));

  assert.equal(byId.get('deb1').tipo, 'despesa');
  assert.equal(byId.get('deb1').signedDisplayAmount, -195.42);
  assert.equal(byId.get('deb1').accountType, 'checking');
  assert.equal(S.isCreditCardPurchaseTx(
    { accountId: 'acc-sant', operationType: 'CARTAO', accountType: 'checking' }, null,
    { id: 'acc-sant', type: 'checking' }
  ), false, 'operationType CARTAO em checking não prova crédito');
  assert.equal(S.isCardPurchaseTx(byId.get('deb1'), null), true,
    'evidência ampla de compra com cartão continua p/ reconciliação');

  // Crédito continua invertendo: compra despesa, estorno receita
  assert.equal(byId.get('cred1').tipo, 'despesa');
  assert.equal(byId.get('cred1').signedDisplayAmount, -300);
  assert.equal(byId.get('cred2').tipo, 'receita');
  // billId prova crédito mesmo com a conta classificada como checking
  assert.equal(byId.get('bill1').tipo, 'despesa');
  assert.equal(byId.get('bill1').accountType, 'credit');

  // Totais do mês: entrou só salário + estorno; débito soma na saída
  assert.equal(S.getReceitaMes(model, '2026-12', REF), 10050);
  assert.equal(S.getDespesaMes(model, '2026-12', REF), 557.73);
});

test('reconciliação preservada: compra no débito não vira conta nem prevista', () => {
  const model = S.buildNormalizedModel(debitStore(), REF);
  const occ = S.getContasPagarOcorrencias(model, { periodo: '2026-12' }, REF);
  const descricoes = occ.map((o) => o.descricao);
  assert.ok(!descricoes.includes('Padaria'), 'duplicada do débito lançado some');
  assert.ok(descricoes.includes('Fatura de energia Equatorial'), 'conta real fica');

  const predicted = S.detectRecurringBillsForecast(model, { activePeriod: '2026-12' }, REF);
  assert.ok(!predicted.some((p) => /padaria/i.test(p.descricao)),
    'débito repetido não vira conta prevista');
});

// --- Série mensal -----------------------------------------------------------

function monthlyCtx({ earliest = '2026-01', transactions = [] } = {}) {
  const monthlyMap = new Map();
  const put = (p, income, expense) => monthlyMap.set(p, {
    period: p, income, expense, net: income - expense,
    fixas: 0, variaveis: expense, lazer: 0, count: 3
  });
  // Janela anterior jan–jun/2026: saiu R$ 125.000 (fev dominado pelo
  // empréstimo de R$ 71.600,36 = 57,28% da saída da janela)
  put('2026-01', 10000, 10000);
  put('2026-02', 10000, 80000);
  put('2026-03', 10000, 10000);
  put('2026-04', 10000, 10000);
  put('2026-05', 10000, 10000);
  put('2026-06', 10000, 5000);
  // Janela atual jul–dez/2026, setembro sem lançamento (mês zerado)
  put('2026-07', 10000, 6000);
  put('2026-08', 10000, 6000);
  put('2026-10', 10000, 6000);
  put('2026-11', 10000, 6000);
  put('2026-12', 8000, 4000);
  const periods = [...monthlyMap.keys()].sort().filter((p) => p >= earliest);
  return {
    monthlyMap,
    historicalPeriods: periods,
    sortedPeriods: periods,
    currentPeriod: '2026-12',
    model: { today: { year: 2026, month: 12, day: 27, iso: '2026-12-27', period: '2026-12' } },
    transactions
  };
}

const LOAN_TX = {
  period: '2026-02', status: 'efetivado', flowType: 'expense',
  flowValue: 71600.36, cat: 'Empréstimo / Financiamento', descricao: 'EMPRESTIMO'
};

test('série é de calendário: mês zerado entra, janela exata e dez parcial', () => {
  const mc = buildMonthlySeries(monthlyCtx({ transactions: [LOAN_TX] }), '2026-12', 6);
  assert.deepEqual(mc.series.map((d) => d.period),
    ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
  const set = mc.series[2];
  assert.deepEqual(
    { income: set.income, expense: set.expense, hasData: set.hasData },
    { income: 0, expense: 0, hasData: false },
    'setembro sem lançamento entra zerado, não some da janela'
  );
  assert.equal(mc.window.label, 'Jul/2026 a Dez/2026');
  assert.equal(mc.window.isPartialCurrentMonth, true);
  assert.equal(mc.window.partialThroughDate, '2026-12-27');
  assert.equal(mc.series[5].isPartial, true);
  assert.equal(mc.previousWindow.label, 'Jan/2026 a Jun/2026');
  assert.equal(mc.previousWindow.monthsCount, 6, 'anterior com a mesma duração');
  assert.equal(mc.previousWindow.complete, true);
});

test('taxa do período é ponderada (não média simples) e outlier não sai dos totais', () => {
  const mc = buildMonthlySeries(monthlyCtx({ transactions: [LOAN_TX] }), '2026-12', 6);
  // Entrou 48.000, saiu 28.000, sobrou 20.000 -> 41,67% ponderado.
  // Média simples das taxas mensais (40,40,0,40,40,50) seria 35%.
  assert.equal(mc.totals.income, 48000);
  assert.equal(mc.totals.expense, 28000);
  assert.equal(mc.totals.savingsRatePct, 41.67);
  assert.equal(mc.totals.avgMarginPct, 41.67, 'alias de compatibilidade');
  // Outlier continua nos totais da janela anterior (125.000 de saída)
  assert.equal(mc.previousWindow.expense, 125000);
  assert.equal(mc.outliers.length, 1);
  assert.equal(mc.outliers[0].window, 'previous');
  assert.equal(mc.outliers[0].amount, 71600.36);
  assert.equal(mc.outliers[0].sharePct, 57.28);
  assert.match(mc.warnings.join(' '), /não deve ser lida como eficiência recorrente/);
  // Melhor mês é dez (parcial): ressalva exposta
  assert.equal(mc.bestMonth.period, '2026-12');
  assert.ok(mc.bestMonthCaveats.includes('partial'));
});

test('janela anterior incompleta: delta suprimido e incompletude exposta', () => {
  const mc = buildMonthlySeries(monthlyCtx({ earliest: '2026-04' }), '2026-12', 6);
  assert.equal(mc.previousWindow.complete, false);
  assert.equal(mc.previousWindow.earliestPeriod, '2026-04');
  assert.equal(mc.totals.incomeDeltaPct, null);
  assert.equal(mc.totals.expenseDeltaPct, null);
  assert.equal(mc.totals.savingsRateDeltaPp, null);
  assert.match(mc.warnings.join(' '), /incompleta/);
});

test('resposta/cards/gráfico: linguagem Casa, janela, parcial, fonte e distorção', () => {
  const mc = buildMonthlySeries(monthlyCtx({ transactions: [LOAN_TX] }), '2026-12', 6);
  const { reply, queryPreview, uiBlocks } = buildMonthlyComparisonResponse(mc);

  assert.match(reply, /Jul\/2026 a Dez\/2026/);
  assert.match(reply, /Dez\/2026 ainda parcial, até 27\/12\/2026/);
  assert.match(reply, /\*\*Entrou:\*\*/);
  assert.match(reply, /\*\*Saiu:\*\*/);
  assert.match(reply, /\*\*Sobrou:\*\*/);
  assert.match(reply, /Taxa de economia do período/);
  assert.match(reply, /não é média simples/);
  assert.doesNotMatch(reply, /[Mm]argem líquida média/);
  assert.match(reply, /Contra Jan\/2026 a Jun\/2026/);
  assert.match(reply, /Distorção na comparação/);
  assert.match(reply, /71\.600,36/);
  assert.match(reply, /não é eficiência recorrente/);
  assert.match(reply, /Melhor mês pela taxa de economia/);
  assert.match(reply, /ressalva: mês ainda parcial/);
  assert.match(reply, /só lançamentos \*\*efetivados\*\*/);
  assert.match(reply, /transferências entre suas contas e pagamento de fatura ficam fora/);

  assert.doesNotMatch(queryPreview, /\bSELECT\b/);
  assert.match(queryPreview, /^Fonte: lançamentos efetivados/);
  assert.match(queryPreview, /Método:/);

  const [kpis, chart] = uiBlocks;
  assert.deepEqual(kpis.items.map((i) => i.label),
    ['Entrou (Jul–Dez/26)', 'Saiu (Jul–Dez/26)', 'Taxa de economia do período']);
  assert.match(kpis.items[0].deltaText, /vs Jan–Jun\/26/, 'delta com a janela nomeada');
  assert.match(kpis.items[2].deltaText, /p\.p\. vs Jan–Jun\/26/);
  assert.match(chart.title, /Entrou vs\. saiu por mês \(Jul\/2026 a Dez\/2026\)/);
  assert.match(chart.subtitle, /Dez\/2026 parcial até 27\/12\/2026/);
  assert.match(chart.subtitle, /taxa de economia do mês/);
});

test('trace interno preservado, sem bloco de cálculo visível', () => {
  const trace = buildTracePayload({
    engineLabel: 'FiFlow Analítico',
    latencyMs: 706,
    toolsUsed: ['get_monthly_comparison'],
    queryPreview: 'SELECT period FROM transactions;'
  });
  assert.equal(trace.engineLabel, 'Copiloto');
  assert.doesNotMatch(trace.queryPreview, /\bSELECT\b/);
  assert.match(trace.queryPreview, /^Fonte:/);
  assert.match(trace.queryPreview, /Método:/);
  assert.equal(describeCalculation('Fonte: x.\nMétodo: y.', []), 'Fonte: x.\nMétodo: y.');

  const chatSrc = readFileSync(new URL('../assets/js/fiflow-ai-chat.js', import.meta.url), 'utf8');
  assert.doesNotMatch(chatSrc, /Como calculei \(Copiloto\)/);
  assert.match(chatSrc, /function renderTraceHtml\(\) \{ return ''; \}/);
  assert.match(chatSrc, /stripCalculationText/);
  assert.doesNotMatch(chatSrc, /Raciocínio \(/);
  assert.doesNotMatch(chatSrc, /ferramenta\(s\)/);
  const handlerSrc = readFileSync(new URL('../api/_lib/handlers/ai-assistant.js', import.meta.url), 'utf8');
  assert.doesNotMatch(handlerSrc, /label: 'FiFlow Analítico'/);
  assert.doesNotMatch(handlerSrc, /language: 'sql'/);
});

test('gráfico acessível: role/aria, foco/teclado, tabela e escala simétrica', () => {
  const chatSrc = readFileSync(new URL('../assets/js/fiflow-ai-chat.js', import.meta.url), 'utf8');
  assert.match(chatSrc, /role="img" aria-label=/);
  assert.match(chatSrc, /tabindex="0" role="button" aria-label=/);
  assert.match(chatSrc, /addEventListener\('focusin'/);
  assert.match(chatSrc, /ArrowRight/);
  assert.match(chatSrc, /aria-live="polite"/);
  assert.match(chatSrc, /<caption class="fiflow-gen-table-caption">/);
  assert.match(chatSrc, /<th scope="col">Entrou<\/th>/);
  assert.match(chatSrc, /<th scope="row">/);
  assert.match(chatSrc, /aria-expanded="false" aria-controls=/);
  assert.match(chatSrc, /Taxa de economia \(-\$\{rateScaleMax\}% a \+\$\{rateScaleMax\}%\)/);
  assert.doesNotMatch(chatSrc, /clampedMargin/, 'sem clamp assimétrico da taxa');
  const css = readFileSync(new URL('../assets/css/style.css', import.meta.url), 'utf8');
  assert.match(css, /\.fiflow-gen-bar-group:focus-visible \.fiflow-gen-bar-focus/);
});
