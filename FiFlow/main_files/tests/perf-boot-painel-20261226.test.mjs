import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
const require = createRequire(import.meta.url);
const S = require('../assets/js/fiflow-selectors.js');
const I = require('../assets/js/fiflow-insights.js');
const E = require('../assets/js/fiflow-categorization-engine.js');
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('boot painel: build 2.87 tira echarts/insights/engine-do-radar do caminho crítico', () => {
  const build = read('build-vercel.mjs');
  assert.match(build, /ASSET_VERSION = '\d+\.\d+/); // 2.89: Copiloto fonte canônica Painel/Radar/Contas a pagar
  assert.ok(build.includes("dropScript('echarts\\\\.min\\\\.js')"));
  assert.ok(build.includes("dropScript('fiflow-insights\\\\.js')"));
  assert.ok(build.includes('fiflow-proactive-radar'));
  const data = read('assets/js/fiflow-data.js');
  assert.ok(data.includes('ensureEchartsLoaded'));
  assert.ok(data.includes('IntersectionObserver'));
  assert.ok(data.includes('ensureInsightsLoaded'));
  assert.ok(data.includes('requestIdleCallback'));
});

test('boot painel: sem valores falsos nos placeholders (R$ 0/Minha Conta/0,0%)', () => {
  for (const page of ['index.html', 'bills.html', 'budgets.html', 'my-wallet.html', 'transaction.html', 'settings.html']) {
    assert.ok(!read(page).includes('R$ 0,00'), `${page} ainda tem R$ 0,00`);
  }
  const index = read('index.html');
  assert.ok(!index.includes('0,0%'));
  assert.ok(index.includes('data-fiflow-kpi-delta="true"'));
  assert.ok(index.includes('Carregando análise…'));
  assert.ok(index.includes('Carregando gráfico…'));
  const header = read('partials/header.html');
  assert.ok(!header.includes('Minha Conta'));
  assert.ok(!header.includes('Conta Pessoal'));
  assert.ok(header.includes('data-fiflow-header-name="true"'));
  assert.ok(header.includes('Carregando…'));
});

test('boot painel: render escopado por página, deferred em idle, sem atraso fixo', () => {
  const data = read('assets/js/fiflow-data.js');
  assert.ok(data.includes('KPI_PAGES'));
  assert.ok(data.includes('TABLE_CONTROL_PAGES'));
  assert.ok(data.includes('scheduleIdle(runDeferred, 900)'));
  // bindTableControls: definição + hydrateTransactionTable + deferred do Painel
  assert.equal((data.match(/bindTableControls\(analytics\)/g) || []).length, 3);
  assert.ok(!data.includes('setTimeout(() => bootHydration(false), 60)'));
  assert.ok(!data.includes('}, 1200);'), 'auto-sync não pode voltar p/ 1,2s fixo');
  assert.ok(data.includes('scheduleIdle(() => {\n      runSilentNearRealtimeOpenFinanceSync();'));
  // header não reconstrói o modelo
  assert.ok(data.includes('selectHeaderSubtitle(analytics?.model || store)'));
  assert.ok(!data.includes('selectHeaderSubtitle(store, analytics)'));
});

test('boot painel: cache parse/stringify 1x (memo + escrita única)', () => {
  const data = read('assets/js/fiflow-data.js');
  assert.ok(data.includes('_cacheMemo'));
  assert.ok(!data.includes('etag: etag || readStoredCache()'));
  // 304/cache-hit sem recomputo quando é o mesmo objeto já computado
  assert.ok(data.includes('state.store !== cachedForEtag.store || !state.analytics'));
  assert.ok(data.includes('state.store !== cached.store || !state.analytics'));
});

function synthStore(n = 1789) {
  const cats = ['Mercado', 'Transporte', 'Moradia', 'Lazer', 'Saúde', 'Compras', 'Restaurantes', 'Assinaturas', 'Outros', 'Educação'];
  const accounts = Array.from({ length: 6 }, (_, a) => ({
    id: 'acc' + a, name: 'Conta ' + a, bankLabel: 'Banco ' + a,
    type: a >= 4 ? 'credit' : 'checking', balance: 1000 * (a + 1), openFinance: a < 4
  }));
  const txs = [];
  for (let i = 0; i < n; i++) {
    const month = 1 + (i % 14);
    const year = month > 12 ? 2026 : 2025;
    const mm = String(((month - 1) % 12) + 1).padStart(2, '0');
    const income = i % 17 === 0;
    const amt = income ? 3000 + (i % 500) : -(15 + (i % 380));
    txs.push({
      id: 'tx' + i, accountId: 'acc' + (i % 6),
      description: `COMPRA CARTAO DEB MC LOJA EXEMPLO ${i % 220} SAO PAULO BRA`,
      cat: income ? 'Salário' : cats[i % cats.length], amount: amt, signedDisplayAmount: amt,
      date: `${year}-${mm}-${String(1 + (i % 28)).padStart(2, '0')}`,
      status: 'efetivado', openFinance: i % 6 < 4
    });
  }
  return { accounts, transactions: txs, userRules: [], _connections: [{ id: 'c1' }] };
}

test('radar: análise memoizada por modelo e prioridade sem reanálise', () => {
  const model = S.buildNormalizedModel(synthStore());
  const a = I.runProactiveAnalysis(model);
  const b = I.runProactiveAnalysis(model);
  assert.equal(a, b, 'mesmo modelo deve reusar a análise');
  const cold = I.runProactiveAnalysis({ ...model });
  assert.notEqual(cold, a);
  assert.equal(cold.counts.total, a.counts.total);
  const priority = I.pickPriorityInsight(a.insights);
  assert.equal(priority, I.getPriorityInsight(model));
});

test('radar: detector de órfãos com índice de histórico (sem O(clusters×histórico))', () => {
  const model = S.buildNormalizedModel(synthStore());
  const t0 = performance.now();
  const orphans = I.detectOrphanExpensesInOthers({ ...model });
  const ms = performance.now() - t0;
  assert.ok(Array.isArray(orphans));
  assert.ok(ms < 120, `órfãos levou ${ms.toFixed(1)}ms (antes ~204ms nesta VM)`);
});

test('categorização: índice de histórico preserva o resultado', () => {
  const history = [
    { description: 'COMPRA CARTAO DEB MC PADARIA SOL SAO PAULO BRA', cat: 'Padaria', userEditedCat: true },
    { description: 'COMPRA CARTAO DEB MC PADARIA SOL SAO PAULO BRA', cat: 'Padaria', userEditedCat: true },
    { description: 'COMPRA CARTAO DEB MC LOJA OUTRA SAO PAULO BRA', cat: 'Compras' }
  ];
  const tx = { description: 'COMPRA CARTAO DEB MC PADARIA SOL SAO PAULO BRA', amount: -40, cat: 'Outros' };
  const first = E.classifyTransaction(tx, { history });
  const second = E.classifyTransaction(tx, { history });
  assert.equal(first.category, 'Padaria');
  assert.equal(first.source, 'history');
  assert.deepEqual(
    { c: second.category, s: second.source, conf: second.confidence },
    { c: first.category, s: first.source, conf: first.confidence }
  );
});

test('boot painel (vm): KPIs/analytics no crítico, store-updated só no idle', () => {
  const store = synthStore(300);
  const payload = JSON.stringify({ ts: Date.now(), store, etag: '"e1"' });
  const storage = () => {
    const m = new Map();
    return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  };
  const local = storage();
  local.setItem('fiflow_v2_store_cache_v5', payload);
  const timers = [];
  const idleCbs = [];
  const listeners = {};
  const dispatched = [];
  const makeEl = () => ({
    children: [], style: {}, dataset: {}, textContent: '', innerHTML: '', className: '', id: '',
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    setAttribute() {}, getAttribute: () => null, removeAttribute() {},
    appendChild(c) { this.children.push(c); return c; }, remove() {},
    addEventListener() {}, querySelector: () => null, querySelectorAll: () => [],
    closest: () => null, parentElement: null, parentNode: null, click() {}, focus() {}
  });
  const sandbox = {
    console, Intl, Date, Math, JSON, Map, Set, WeakMap, Promise, URLSearchParams, URL,
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {},
    requestAnimationFrame: (fn) => { timers.push({ fn, ms: 16 }); return 1; },
    requestIdleCallback: (fn) => { idleCbs.push(fn); return idleCbs.length; },
    cancelIdleCallback: () => {},
    localStorage: local, sessionStorage: storage(),
    document: {
      readyState: 'loading', body: makeEl(), documentElement: makeEl(),
      addEventListener: (ev, fn) => { (listeners[ev] ||= []).push(fn); },
      querySelectorAll: () => [], querySelector: () => null, getElementById: () => null,
      createElement: () => makeEl(),
      currentScript: { src: 'https://example.com/assets/js/fiflow-data.js?v=2.87' }
    },
    location: { pathname: '/index.html', protocol: 'https:', hostname: 'example.com', search: '', hash: '' },
    navigator: {},
    CustomEvent: class { constructor(type, opts) { this.type = type; this.detail = opts?.detail; } },
    Event: class { constructor(type) { this.type = type; } },
    MutationObserver: class { observe() {} disconnect() {} },
    ResizeObserver: class { observe() {} disconnect() {} },
    IntersectionObserver: class { observe() {} disconnect() {} },
    fetch: () => new Promise(() => {}),
    performance
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.addEventListener = (ev, fn) => { (listeners[ev] ||= []).push(fn); };
  sandbox.removeEventListener = () => {};
  sandbox.dispatchEvent = (ev) => { dispatched.push(ev.type); return true; };
  vm.createContext(sandbox);
  for (const f of ['fiflow-selectors.js', 'fiflow-categorization-engine.js', 'fiflow-data.js']) {
    vm.runInContext(read('assets/js/' + f), sandbox, { filename: f });
  }
  for (const fn of listeners['DOMContentLoaded'] || []) fn();
  // Fase crítica síncrona: analytics pronto, Radar ainda não disparado.
  assert.equal(sandbox.FiFlowApp.getState().analytics.transactions.length, 300);
  assert.ok(!dispatched.includes('fiflow:store-updated'), 'store-updated deve esperar o idle');
  assert.ok(idleCbs.length > 0);
  while (idleCbs.length) idleCbs.shift()({ didTimeout: false, timeRemaining: () => 50 });
  assert.ok(dispatched.includes('fiflow:store-updated'));
});
