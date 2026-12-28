// P0 Organizze→FiFlow (28/12/2026, asset 3.31):
// 1) Drill-down de relatórios: no Painel, a Composição das Saídas (card
//    Eficiência Financeira) expande os lançamentos da categoria clicada
//    usando a MESMA base da agregação da tela (efetivados, despesa, sem
//    transferência interna, sem excludedFromAnalytics, mesmo período).
// 2) Ficha do lançamento: transação Open Finance/Pluggy ganha selo
//    "Open Finance" e cadeado nos campos automáticos no modal de edição
//    existente (a rota de update só aceita categoria — nada muda nas
//    regras de edição).
// 3) Status por item da conexão: Integrações lista conta/cartão com selo
//    individual derivado de dados reais do item Pluggy (pluggyStatus,
//    connectionStatus, erro, frescor) e ação direta sincronizar/reconectar.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const selectors = require('../assets/js/fiflow-selectors.js');
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const data = read('assets/js/fiflow-data.js');

const REF = new Date('2026-12-28T12:00:00Z');

// ---------- Entrega 3: resolvePluggyItemStatus (puro, dados reais) ----------

test('P0 item: UPDATED fresco = Atualizado com ação sincronizar', () => {
  const st = selectors.resolvePluggyItemStatus({ pluggyStatus: 'UPDATED', connectionStatus: 'connected', status: 'ativo' });
  assert.equal(st.key, 'atualizado');
  assert.equal(st.label, 'Atualizado');
  assert.equal(st.action, 'sync');
});

test('P0 item: UPDATED parado (>48h) = Desatualizado, nunca saudável por omissão', () => {
  const st = selectors.resolvePluggyItemStatus({ pluggyStatus: 'UPDATED', isStale: true });
  assert.equal(st.key, 'desatualizado');
  assert.equal(st.action, 'sync');
});

test('P0 item: LOGIN_ERROR/ERROR = Erro com ação reconectar', () => {
  for (const pluggyStatus of ['LOGIN_ERROR', 'ERROR']) {
    const st = selectors.resolvePluggyItemStatus({ pluggyStatus });
    assert.equal(st.key, 'erro');
    assert.equal(st.action, 'reconnect');
  }
});

test('P0 item: WAITING_USER_INPUT/OUTDATED = Ação necessária com reconectar', () => {
  for (const pluggyStatus of ['WAITING_USER_INPUT', 'OUTDATED']) {
    const st = selectors.resolvePluggyItemStatus({ pluggyStatus });
    assert.equal(st.key, 'acao_necessaria');
    assert.equal(st.label, 'Ação necessária');
    assert.equal(st.action, 'reconnect');
  }
});

test('P0 item: UPDATING/CREATED = Sincronizando sem ação direta', () => {
  for (const pluggyStatus of ['UPDATING', 'CREATED']) {
    const st = selectors.resolvePluggyItemStatus({ pluggyStatus });
    assert.equal(st.key, 'sincronizando');
    assert.equal(st.action, null);
  }
});

test('P0 item: sem nenhum dado real = Status não informado (não inventa)', () => {
  const st = selectors.resolvePluggyItemStatus({});
  assert.equal(st.key, 'sem_dados');
  assert.equal(st.label, 'Status não informado');
  assert.equal(st.action, null);
});

test('P0 item: fallbacks reais — connectionStatus error e erro persistido vencem', () => {
  assert.equal(selectors.resolvePluggyItemStatus({ connectionStatus: 'error' }).key, 'erro');
  assert.equal(selectors.resolvePluggyItemStatus({ status: 'ativo', lastError: 'falha x' }).key, 'erro');
  assert.equal(selectors.resolvePluggyItemStatus({ connectionStatus: 'pending' }).key, 'sincronizando');
  assert.equal(selectors.resolvePluggyItemStatus({ connectionStatus: 'disconnected' }).key, 'desconectado');
});

// ---------- Entrega 3: selectOpenFinanceInstitutions por item ----------

function storeComConexao({ pluggyStatus, connectionStatus = 'connected', lastUpdatedAt = '2026-12-28T00:00:00Z', accounts }) {
  return {
    accounts,
    transactions: [],
    _connections: [{
      item_id: 'item-1', bank_name: 'Inter', connection_status: connectionStatus,
      metadata: { pluggyStatus, lastUpdatedAt }
    }]
  };
}

test('P0 item: instituição expõe pluggyStatus e cada conta/cartão carrega itemStatus', () => {
  const store = storeComConexao({
    pluggyStatus: 'LOGIN_ERROR',
    connectionStatus: 'error',
    accounts: [
      { id: 'a1', bank: 'Inter', name: 'Conta Corrente', type: 'checking', openFinance: true, itemId: 'item-1', pluggyBalance: 100 },
      { id: 'a2', bank: 'Inter', name: 'Cartão Inter', type: 'credit', openFinance: true, itemId: 'item-1' }
    ]
  });
  const [inst] = selectors.selectOpenFinanceInstitutions(store, REF);
  assert.equal(inst.pluggyStatus, 'LOGIN_ERROR');
  assert.equal(inst.linkedAccounts.length, 2);
  for (const acc of inst.linkedAccounts) {
    assert.equal(acc.itemStatus.key, 'erro');
    assert.equal(acc.itemStatus.action, 'reconnect');
  }
  // Cartão sem nenhuma data real da Pluggy nem dias próprios: semDatas.
  assert.equal(inst.linkedAccounts[1].semDatas, true);
  assert.equal(inst.linkedAccounts[0].semDatas, false);
});

test('P0 item: cartão com balanceDueDate real não é marcado sem datas', () => {
  const store = storeComConexao({
    pluggyStatus: 'UPDATED',
    accounts: [
      { id: 'a2', bank: 'Inter', name: 'Cartão Inter', type: 'credit', openFinance: true, itemId: 'item-1', balanceDueDate: '2027-01-10', balanceCloseDate: '2027-01-03' }
    ]
  });
  const [inst] = selectors.selectOpenFinanceInstitutions(store, REF);
  assert.equal(inst.linkedAccounts[0].semDatas, false);
  assert.equal(inst.linkedAccounts[0].itemStatus.key, 'atualizado');
});

test('P0 item: PicPay parado desde 02/11 com pluggyStatus UPDATED = Desatualizado por item', () => {
  const store = storeComConexao({
    pluggyStatus: 'UPDATED',
    lastUpdatedAt: '2026-11-02T10:18:34Z',
    accounts: [
      { id: 'a3', bank: 'Inter', name: 'Conta', type: 'checking', openFinance: true, itemId: 'item-1', pluggyBalance: 5 }
    ]
  });
  const [inst] = selectors.selectOpenFinanceInstitutions(store, REF);
  assert.equal(inst.linkedAccounts[0].itemStatus.key, 'desatualizado');
  assert.equal(inst.linkedAccounts[0].itemStatus.action, 'sync');
});

test('P0 item: instituição manual não ganha itemStatus de Pluggy', () => {
  const store = { accounts: [{ id: 'm1', bank: 'Caixa', name: 'Manual', type: 'checking' }], transactions: [] };
  const [inst] = selectors.selectOpenFinanceInstitutions(store, REF);
  assert.equal(inst.isManual, true);
  assert.equal(inst.itemStatus, null);
  assert.equal(inst.linkedAccounts[0].itemStatus, null);
});

// ---------- Entrega 3: renderização e ações na tela de Integrações ----------

test('P0 integrações: card renderiza selo por item, selo sem datas e botões por item', () => {
  assert.ok(data.includes('a.itemStatus'), 'linha da conta usa itemStatus');
  assert.ok(data.includes('a.itemStatus.badgeClass'));
  assert.ok(data.includes('Cartão sem datas'));
  // Missão Malvo Fase 3 (28/12/2026) supersede o botão de sincronizar
  // por item do P0: NÃO há sincronização manual — só Reconectar.
  assert.ok(!data.includes('data-item-sync='), 'sem botão de sincronizar por item');
  assert.ok(data.includes('data-item-reconnect="${escapeHtml(inst.itemId)}"'));
  assert.ok(data.includes("btn.getAttribute('data-item-reconnect')"));
});

test('P0 integrações: sincronizar por item chama /api/pluggy/sync com itemId; reconectar usa updateItem', () => {
  assert.ok(data.includes('async function syncConnectionItem(itemId, bankName)'));
  assert.ok(data.includes("body: JSON.stringify({ itemId, triggerPluggyRefresh: true, incremental: true, fastPersist: true })"));
  assert.ok(data.includes('function reconnectConnectionItem(itemId, bankName)'));
  assert.ok(data.includes('openPluggyConnectWidget({ updateItemId: itemId, connectorName: bankName || null })'));
});

// ---------- Entrega 1: drill-down no Painel (Eficiência Financeira) ----------

test('P0 drill-down: agregação e lista usam a mesma base (previsto/transferência/excluído fora)', () => {
  // A passada que soma por categoria é a mesma que coleta os lançamentos.
  assert.ok(data.includes('const effTxsByCat = new Map();'));
  assert.ok(data.includes("if (!t || t.status === 'previsto' || t.flowType !== 'expense' || t.isTransfer || t.excludedFromAnalytics) continue;"));
  assert.ok(data.includes('pushEffTx(t);'));
  assert.ok(data.includes('effTxsByCat.get(pinned.name)'));
});

test('P0 drill-down: clique expande/recolhe na própria tela, sem nova página', () => {
  assert.ok(data.includes('data-eff-drill="${escapeHtml(pinned.name)}"'));
  assert.ok(data.includes('aria-expanded="${isActive ? \'true\' : \'false\'}"'));
  assert.ok(data.includes('_effPinnedId = (_effPinnedId === catName) ? null : catName;'));
  // Linhas mostram descrição, data, conta e valor.
  assert.ok(data.includes('fiflow-eff-drill-desc'));
  assert.ok(data.includes('formatDateBR(t.dateStr || t.data)'));
  assert.ok(data.includes('t.bankName || t.accountName'));
  // "Demais Categorias" expande as categorias fora do Top 4.
  assert.ok(data.includes('pinned.isRest'));
  // Estilos na paleta existente.
  const css = read('assets/css/style.css');
  assert.ok(css.includes('.fiflow-eff-drill'));
  assert.ok(css.includes('.fiflow-cat-chevron'));
});

// ---------- Entrega 2: ficha do lançamento Open Finance ----------

test('P0 ficha: modal de edição existente ganha caixa Open Finance com cadeados', () => {
  assert.ok(data.includes('id="fiflowEditCatOpenFinanceBox"'));
  assert.ok(data.includes("tx.openFinance || tx.origem === 'open_finance' || tx.itemId || tx.pluggyAccountId"));
  assert.ok(data.includes('>Open Finance</span>'));
  for (const campo of ['Descrição original', 'Valor', 'Data', 'Conta']) {
    assert.ok(data.includes(`lockedRow('${campo}')`), `cadeado em ${campo}`);
  }
  assert.ok(data.includes('Você pode alterar a <strong>categoria</strong>'));
  // Lançamento manual: caixa some (nenhum selo indevido).
  assert.ok(data.includes("ofBox.classList.add('hidden');"));
});

test('P0 ficha: regras de edição não mudam — update continua só com categoria', () => {
  const update = read('api/_lib/handlers/transactions-update.js');
  assert.ok(update.includes('category'));
  assert.ok(!/targetTx\.description\s*=/.test(update), 'update não pode passar a editar descrição');
  assert.ok(!/targetTx\.amount\s*=/.test(update), 'update não pode passar a editar valor');
});

// ---------- Asset ----------

test('P0: asset bump 3.31 no build', () => {
  // Pin atualizado a cada bump subsequente (3.36 na P2; 3.35 foi da guarda Sandbox da Malvo; 3.34 foi da correção da corrida; 3.33 foi do Sync Malvo), como a P0 fez com o da Fase C.
  assert.ok(read('build-vercel.mjs').includes("ASSET_VERSION = '3.38'"));
});
