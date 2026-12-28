// P1 Organizze→FiFlow (28/12/2026, asset 3.32):
// 1) Personalizar o Painel: cards reais do Painel (index.html) ligados/
//    desligados por usuário em store.preferences.dashboardCards, com
//    fallback = todos ligados e "Restaurar padrões". O Radar é crítico
//    (alertas proativos com severity danger/warning em fiflow-insights)
//    e nunca é escondido.
// 2) Adicionar rápido: frase curta pt-BR ("almoço 45", "recebi 3000
//    salário", "uber 32,90 no cartão") vira PRÉVIA no modal de novo
//    lançamento já existente — parser puro compartilhado
//    (assets/js/fiflow-quick-add.js), categoria pelo motor existente via
//    callback injetado, e NUNCA salva sem a confirmação no modal.
//    O parseBRL do Copiloto delega ao mesmo módulo (fonte única).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const selectors = require('../assets/js/fiflow-selectors.js');
const quickAdd = require('../assets/js/fiflow-quick-add.js');
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const data = read('assets/js/fiflow-data.js');
const indexHtml = read('index.html');
const txHtml = read('transaction.html');

// ---------- Entrega 1: registro e resolução das preferências ----------

test('P1 cards: registro cobre os cards reais do Painel, na ordem da tela', () => {
  assert.deepEqual(
    selectors.DASHBOARD_CARDS.map((c) => c.key),
    ['radar', 'kpis', 'carteira', 'fluxo', 'eficiencia', 'copiloto']
  );
  // Âncoras reais de cada card no HTML/código do Painel:
  assert.ok(indexHtml.includes('id="fiflow-proactive-radar"'), 'Radar no index.html');
  assert.ok(indexHtml.includes('data-fiflow-kpi-row="true"'), 'KPIs no index.html');
  assert.ok(indexHtml.includes('partials/wallet-widget.html'), 'Carteira via partial no index.html');
  assert.ok(indexHtml.includes('id="fiflowCashflowChartContainer"'), 'Fluxo no index.html');
  assert.ok(indexHtml.includes('id="fiflowEfficiencyContainer"'), 'Eficiência no index.html');
  assert.ok(indexHtml.includes('id="fiflow-ai-chat-card"'), 'Copiloto no index.html');
});

test('P1 cards: fallback sem preferência = todos ligados', () => {
  for (const prefs of [undefined, null, {}, { dashboardCards: undefined }, { dashboardCards: 'lixo' }, { dashboardCards: { kpis: 'sim' } }]) {
    const vis = selectors.resolveDashboardCards(prefs);
    for (const card of selectors.DASHBOARD_CARDS) {
      assert.equal(vis[card.key], true, `${card.key} deveria iniciar ligado para prefs=${JSON.stringify(prefs)}`);
    }
  }
});

test('P1 cards: preferência salva desliga só o card escolhido', () => {
  const vis = selectors.resolveDashboardCards({ dashboardCards: { fluxo: false, copiloto: false } });
  assert.equal(vis.fluxo, false);
  assert.equal(vis.copiloto, false);
  assert.equal(vis.kpis, true);
  assert.equal(vis.carteira, true);
  assert.equal(vis.eficiencia, true);
});

test('P1 cards: Radar é crítico e NUNCA desliga, mesmo salvo desligado', () => {
  const radar = selectors.DASHBOARD_CARDS.find((c) => c.key === 'radar');
  assert.equal(radar.critical, true);
  assert.equal(selectors.resolveDashboardCards({ dashboardCards: { radar: false } }).radar, true);
  // E nem é persistido como desligado:
  assert.deepEqual(selectors.normalizeDashboardCards({ radar: false }), {});
});

test('P1 cards: normalize só guarda chaves conhecidas booleanas (restaurar = {})', () => {
  assert.deepEqual(
    selectors.normalizeDashboardCards({ kpis: false, fluxo: true, desconhecido: false, eficiencia: 0, copiloto: 'false' }),
    { kpis: false, fluxo: true }
  );
  assert.deepEqual(selectors.normalizeDashboardCards(null), {});
  assert.deepEqual(selectors.normalizeDashboardCards('x'), {});
});

test('P1 cards: persistência é na store (preferences) e sobrevive ao contrato de leitura', async () => {
  // Campo aditivo NÃO é server-owned: o servidor preserva o que o cliente salva.
  const gate = read('api/_lib/security-gate0.js');
  const owned = gate.match(/SERVER_OWNED_STORE_FIELDS = Object\.freeze\(\[([\s\S]*?)\]\)/);
  assert.ok(owned && !/'preferences'/.test(owned[1]), 'preferences não pode ser campo de servidor');
  // A visão summary do contrato incremental espalha a store inteira:
  // preferences chega no boot junto do resumo.
  const { applyStoreReadContract } = await import('../api/_lib/store-read-contract.js');
  const store = { transactions: [{ id: 't1' }], preferences: { dashboardCards: { fluxo: false } } };
  const summary = applyStoreReadContract(store, { view: 'summary' });
  assert.deepEqual(summary.preferences, { dashboardCards: { fluxo: false } });
  // Cliente persiste pela mutação padrão da store e aplica na fase crítica.
  assert.ok(data.includes('dashboardCards: sel.normalizeDashboardCards(nextCards)'));
  assert.ok(data.includes('await saveStoreMutation(nextStore)'));
  assert.ok(data.includes("if (page === 'index.html') applyDashboardPreferences(store);"));
  // Escrita sempre a partir da store completa (leitura incremental).
  assert.ok(data.includes('isStorePartial(state.store)'));
});

test('P1 cards: UI Personalizar no Painel existente, com Restaurar padrões', () => {
  assert.ok(indexHtml.includes('id="fiflow-dash-customize-btn"'));
  assert.ok(indexHtml.includes('Personalizar painel'));
  assert.ok(indexHtml.includes('id="fiflow-dash-customize-panel"'));
  assert.ok(indexHtml.includes('id="fiflow-dash-customize-reset"'));
  assert.ok(indexHtml.includes('Restaurar padrões'));
  assert.ok(data.includes('function bindDashboardPersonalize()'));
  assert.ok(data.includes('function applyDashboardPreferences(store)'));
  // Toggle do card crítico nasce travado na UI.
  assert.ok(data.includes("card.critical ? 'checked disabled' : ''"));
  // Restaurar padrões = salvar mapa vazio (fallback todos ligados).
  assert.ok(data.includes('persistDashboardCards({})'));
});

// ---------- Entrega 2: parser rápido (puro, compartilhado) ----------

test('P1 rápido: despesa simples "almoço 45"', () => {
  const r = quickAdd.parseQuickAdd('almoço 45');
  assert.equal(r.ok, true);
  assert.equal(r.type, 'expense');
  assert.equal(r.amount, 45);
  assert.equal(r.description, 'Almoço');
  assert.equal(r.accountHint, null);
});

test('P1 rápido: receita "recebi 3000 salário"', () => {
  const r = quickAdd.parseQuickAdd('recebi 3000 salário');
  assert.equal(r.ok, true);
  assert.equal(r.type, 'income');
  assert.equal(r.amount, 3000);
  assert.equal(r.description, 'Salário');
});

test('P1 rápido: vírgula decimal e cartão "uber 32,90 no cartão"', () => {
  const r = quickAdd.parseQuickAdd('uber 32,90 no cartão');
  assert.equal(r.ok, true);
  assert.equal(r.type, 'expense');
  assert.equal(r.amount, 32.9);
  assert.equal(r.description, 'Uber');
  assert.equal(r.accountHint, 'credit');
});

test('P1 rápido: milhar com ponto e verbo "paguei 1.234,56 aluguel"', () => {
  const r = quickAdd.parseQuickAdd('paguei 1.234,56 aluguel');
  assert.equal(r.ok, true);
  assert.equal(r.amount, 1234.56);
  assert.equal(r.description, 'Aluguel');
  assert.equal(r.type, 'expense');
});

test('P1 rápido: "salário 5000" é receita; "mercado 250,75" despesa; débito vira hint debit', () => {
  const s = quickAdd.parseQuickAdd('salário 5000');
  assert.equal(s.type, 'income');
  assert.equal(s.amount, 5000);
  const m = quickAdd.parseQuickAdd('mercado 250,75');
  assert.equal(m.type, 'expense');
  assert.equal(m.amount, 250.75);
  assert.equal(m.description, 'Mercado');
  const d = quickAdd.parseQuickAdd('padaria 18,50 no débito');
  assert.equal(d.accountHint, 'debit');
  assert.equal(d.amount, 18.5);
});

test('P1 rápido: sem valor = erro claro, nada montado', () => {
  for (const frase of ['almoço', 'recebi salário', 'uber no cartão']) {
    const r = quickAdd.parseQuickAdd(frase);
    assert.equal(r.ok, false, `frase: ${frase}`);
    assert.match(r.error, /valor/i);
  }
  const vazio = quickAdd.parseQuickAdd('');
  assert.equal(vazio.ok, false);
  assert.ok(vazio.error.length > 0);
});

test('P1 rápido: categoria vem do callback injetado (regras existentes), sem travar sem ele', () => {
  const com = quickAdd.parseQuickAdd('uber 32,90 no cartão', {
    suggestCategory: ({ description }) => (description === 'Uber' ? 'Transporte' : null)
  });
  assert.equal(com.category, 'Transporte');
  const sem = quickAdd.parseQuickAdd('uber 32,90 no cartão');
  assert.equal(sem.ok, true);
  assert.equal(sem.category, null);
  const quebrado = quickAdd.parseQuickAdd('uber 32,90', {
    suggestCategory: () => { throw new Error('motor indisponível'); }
  });
  assert.equal(quebrado.ok, true);
  assert.equal(quebrado.category, null);
});

test('P1 rápido: parseBRLAmount mantém o comportamento histórico do parseBRL', () => {
  assert.equal(quickAdd.parseBRLAmount('1.234,56'), 1234.56);
  assert.equal(quickAdd.parseBRLAmount('32,90'), 32.9);
  assert.equal(quickAdd.parseBRLAmount('3000'), 3000);
  assert.equal(quickAdd.parseBRLAmount('R$ 2.500'), 2500);
  assert.equal(quickAdd.parseBRLAmount('sem valor'), null);
});

test('P1 rápido: Copiloto delega ao módulo compartilhado (fonte única de valor)', async () => {
  const agent = read('api/_lib/copilot-agent.js');
  assert.ok(agent.includes("import quickAdd from '../../assets/js/fiflow-quick-add.js';"));
  assert.ok(agent.includes('export const parseBRL = quickAdd.parseBRLAmount;'));
  const mod = await import('../api/_lib/copilot-agent.js');
  assert.equal(mod.parseBRL, quickAdd.parseBRLAmount);
  assert.equal(mod.parseBRL('32,90'), 32.9);
});

test('P1 rápido: UI em Transações abre o modal existente preenchido — nunca salva direto', () => {
  assert.ok(txHtml.includes('id="fiflow-quick-add-form"'));
  assert.ok(txHtml.includes('id="fiflow-quick-add-input"'));
  assert.ok(txHtml.includes('Adicionar rápido'));
  assert.ok(txHtml.includes('Nada é salvo direto'));
  // Submit chama o parser e abre o modal de novo lançamento com a prévia:
  assert.ok(data.includes("if (page === 'transaction.html') bindQuickAdd();"));
  assert.ok(data.includes('openWalletTransactionModal(preview.type, state.store, state.analytics, preview);'));
  assert.ok(data.includes('function quickAddCategorySuggestion('));
  assert.ok(data.includes('engine.classifyTransaction'));
  // O caminho do Adicionar rápido não grava store por conta própria:
  const bind = data.slice(data.indexOf('function bindQuickAdd()'), data.indexOf('function bindQuickAdd()') + 1600);
  assert.ok(!bind.includes('saveStoreMutation'), 'bindQuickAdd não pode salvar direto');
  // Prefill do modal: descrição, valor pt-BR, categoria e conta pela dica.
  assert.ok(data.includes("if (prefill.category)"));
  assert.ok(data.includes('prefill.accountHint'));
});

// ---------- Build / asset ----------

test('P1: asset bump >= 3.32 e módulo rápido garantido antes do fiflow-data.js', () => {
  const build = read('build-vercel.mjs');
  const av = build.match(/ASSET_VERSION = '(\d+)\.(\d+)'/);
  assert.ok(av && (Number(av[1]) > 3 || (Number(av[1]) === 3 && Number(av[2]) >= 32)), 'ASSET_VERSION deve ser >= 3.32 (P1)');
  assert.ok(build.includes("content.includes('fiflow-quick-add.js')"));
  assert.ok(txHtml.includes('<script src="./assets/js/fiflow-quick-add.js"></script>'));
  assert.ok(indexHtml.includes('<script src="./assets/js/fiflow-quick-add.js"></script>'));
});
