import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('../assets/js/fiflow-ai-chat.js', import.meta.url), 'utf8');

function load({ insights = [], counts = { action: 13, organization: 131 } } = {}) {
  const store = new Map([['fiflow_auth_user', JSON.stringify({ user_metadata: { full_name: 'Rodrigo Assis' } })]]);
  const window = {
    FiFlowSelectors: {
      selectPainelPeriodo: () => '2026-12',
      getReceitaMes: () => 21120.08,
      getDespesaMes: () => 8122.10,
    },
    FiFlowApp: { getState: () => ({ analytics: { model: { lancamentos: [] } } }) },
    FiFlowInsights: { runProactiveAnalysis: () => ({ insights, counts }) },
    addEventListener() {},
  };
  const context = vm.createContext({
    window,
    document: { readyState: 'loading', addEventListener() {}, querySelector: () => null },
    localStorage: { getItem: (k) => store.get(k) || null },
    sessionStorage: { getItem: () => null },
    console, Intl, Date, Map, Set, JSON, Math, Number, String, Array, Object,
  });
  vm.runInContext(src, context);
  return window.FiFlowAiChatText;
}

test('saudação pessoal com resumo da Casa e sem alarmismo', () => {
  const api = load({ insights: [{ type: 'duplicate_charge', severity: 'danger', totalAmount: 15.60, title: 'JARAGUA', message: 'duplicada' }] });
  const msg = api.buildWelcomeMessage(new Date(2026, 11, 27, 14, 2));
  assert.match(msg.text, /Boa tarde, \*\*Rodrigo\*\*/);
  assert.match(msg.text, /entrou \*\*R\$\s21\.120,08\*\*, saiu \*\*R\$\s8\.122,10\*\* e sobrou \*\*R\$\s12\.997,98\*\*/);
  assert.doesNotMatch(msg.text, /JARAGUA|oportunidade importante|Open Finance|Como contestar|como calculei/i);
  assert.match(msg.text, /13 itens pedem ação e 131 grupos esperam organização/);
  assert.deepEqual([...msg.interactiveActions.map((a) => a.label)], ['Atenção hoje', 'Organizar com segurança', 'Identificar pessoas']);
});

test('orçamento muito acima do teto vira revisão calma, sem alarmismo', () => {
  const api = load({
    insights: [{
      type: 'burn_rate',
      severity: 'danger',
      category: 'Outros',
      title: 'Alerta Crítico de Ritmo: Outros estourou o teto',
      message: 'Você já consumiu 1319% do teto mensal de R$ 200,00.',
      metrics: { spent: 2638, spentTotal: 2950.96, ceiling: 200, burnPct: 1319 },
    }],
  });
  const msg = api.buildWelcomeMessage(new Date(2026, 11, 27, 9, 0));
  assert.match(msg.text, /Bom dia, \*\*Rodrigo\*\*/);
  assert.match(msg.text, /entrou \*\*R\$\s21\.120,08\*\*, saiu \*\*R\$\s8\.122,10\*\* e sobrou \*\*R\$\s12\.997,98\*\*/);
  assert.match(msg.text, /Um ponto para olhar com calma: o orçamento de \*\*Outros\*\* passou bastante do teto definido\./);
  assert.match(msg.text, /Vale revisar se o teto ainda faz sentido ou se algum lançamento entrou na categoria errada\./);
  assert.doesNotMatch(msg.text, /crítico|alerta|ritmo|estourou|1319|%|R\$\s200/i);
  assert.deepEqual([...msg.interactiveActions.map((a) => a.label)], ['Atenção hoje', 'Organizar com segurança', 'Identificar pessoas']);
});

test('risco real de caixa mantém atenção direta', () => {
  const api = load({
    insights: [{
      type: 'cash_flow_risk',
      severity: 'danger',
      title: 'Risco de Fluxo de Caixa: Déficit nos próximos 7 dias',
      message: 'Compromissos vencem antes do saldo cobrir.',
    }],
  });
  const msg = api.buildWelcomeMessage(new Date(2026, 11, 27, 9, 0));
  assert.match(msg.text, /precisa da sua atenção agora: \*\*Risco de Fluxo de Caixa/);
});

test('chips úteis vêm primeiro', () => {
  const order = ['Atenção hoje', 'Organizar com segurança', 'Identificar pessoas'].map((l) => src.indexOf(`label: '${l}'`));
  assert.ok(order[0] < order[1] && order[1] < order[2]);
});
