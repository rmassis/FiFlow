// Sync Malvo no motor — testes com fixture/mock (nenhuma rede, nenhum banco).
// Cobre: ingestão pelo mesmo pipeline da Pluggy (merge, categorização,
// RAW append-only provider='malvo'), bank_connections provider malvo,
// snapshot de investimentos, idempotência de re-sync, posse (customerId /
// outro usuário) e flag desligada.
import test from 'node:test';
import assert from 'node:assert/strict';

import { createMalvoSync, mapMalvoAccountType, malvoStoreAccountId, MalvoSyncError } from '../api/_lib/openfinance-malvo-sync.js';
import { buildMalvoRawRecords } from '../api/_lib/raw-ingestion.js';
import { normalizeProviderTransaction } from '../api/_lib/categorizer.js';
import { malvoAdapter } from '../api/_lib/openfinance-malvo-adapter.js';

const USER = 'user-malvo-1';
const ITEM = 'item-malvo-1';

// Formato REAL do item Malvo (SDK @malvo/server types.ts): status usa o
// vocabulário UPDATED/OUTDATED/LOGIN_ERROR... e o dono é `clientUserId`.
const ITEM_READY = {
  id: ITEM,
  status: 'UPDATED',
  executionStatus: 'SUCCESS',
  clientUserId: USER,
  connector: { id: 999, name: 'Itaú Sandbox' },
  consentExpiresAt: '2027-06-01T00:00:00.000Z'
};

// Formato REAL da conta Malvo: type BANK|CREDIT, subtype
// CHECKING_ACCOUNT|SAVINGS_ACCOUNT|CREDIT_CARD, dados de cartão em
// creditData e agência em bankData.transferNumber.
const ACCOUNTS = [
  { id: 'mvacc-checking-0001', itemId: ITEM, type: 'BANK', subtype: 'CHECKING_ACCOUNT', name: 'Conta Corrente Itaú', balance: 4900, currencyCode: 'BRL', number: '12345-6', bankData: { transferNumber: '0001' } },
  { id: 'mvacc-card-00000001', itemId: ITEM, type: 'CREDIT', subtype: 'CREDIT_CARD', name: 'Cartão Itaú', balance: 50, currencyCode: 'BRL', number: '9999', creditData: { creditLimit: 5000, availableCreditLimit: 4950, balanceCloseDate: '2026-12-28', balanceDueDate: '2027-01-04' } }
];

const TRANSACTIONS = [
  { id: 'mvtx-salary-1', accountId: 'mvacc-checking-0001', type: 'CREDIT', amount: 5000, date: '2026-12-20', description: 'SALARIO EMPRESA EXEMPLO LTDA', category: 'Salary' },
  { id: 'mvtx-pix-1', accountId: 'mvacc-checking-0001', type: 'DEBIT', amount: -100, date: '2026-12-21', description: 'PIX ENVIADO SUPERMERCADO EXEMPLO' },
  { id: 'mvtx-card-1', accountId: 'mvacc-card-00000001', type: 'DEBIT', amount: -50, date: '2026-12-22', description: 'COMPRA LOJA EXEMPLO' }
];

const INVESTMENTS = [
  { id: 'invm-1', name: 'CDB Banco Exemplo', balance: 3000 },
  { id: 'invm-2', name: 'Tesouro Selic', balance: 1500.5 }
];

function makeHarness({ item = ITEM_READY, store = {}, connRows = [], otherConnRows = [] } = {}) {
  const calls = { supabase: [], persistFast: [], persistFull: [], persistRaw: [] };
  let currentStore = store;
  const client = {
    getItem: async () => item,
    getAccounts: async () => ACCOUNTS,
    // API real: transações são POR CONTA (/v2/transactions?accountId=).
    getTransactions: async (accountId) => TRANSACTIONS.filter((t) => t.accountId === accountId),
    getInvestments: async () => INVESTMENTS
  };
  const supabaseRequest = async (path, options = {}) => {
    calls.supabase.push({ path, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null });
    if (path.startsWith('/bank_connections?user_id=')) {
      return { ok: true, json: async () => connRows };
    }
    if (path.startsWith('/bank_connections?item_id=')) {
      return { ok: true, json: async () => otherConnRows };
    }
    if (path === '/bank_connections' && options.method === 'POST') {
      return { ok: true, json: async () => [{ id: 'conn-malvo-1' }] };
    }
    return { ok: true, json: async () => [] };
  };
  const sync = createMalvoSync({
    client,
    getUserStore: async () => currentStore,
    supabaseRequest,
    persistFast: async (user, s, opts) => { calls.persistFast.push({ user, store: s, opts }); currentStore = s; return { ok: true }; },
    persistFull: async (user, s, opts) => { calls.persistFull.push({ user, store: s, opts }); currentStore = s; return { ok: true }; },
    persistRaw: async (userId, records) => {
      calls.persistRaw.push({ userId, records });
      return { attempted: records.length, inserted: records.length, failed: 0 };
    },
    getConfig: () => ({ enabled: true })
  });
  return { sync, calls, getStore: () => currentStore };
}

test('tipos de conta Malvo mapeiam para o vocabulário FiFlow', () => {
  assert.equal(mapMalvoAccountType({ type: 'BANK', subtype: 'CHECKING_ACCOUNT' }), 'checking');
  assert.equal(mapMalvoAccountType({ type: 'CREDIT', subtype: 'CREDIT_CARD' }), 'credit');
  assert.equal(mapMalvoAccountType({ type: 'BANK', subtype: 'SAVINGS_ACCOUNT' }), 'savings');
  assert.equal(mapMalvoAccountType({ type: 'CHECKING' }), 'checking');
  assert.equal(mapMalvoAccountType({ type: 'CREDIT_CARD' }), 'credit');
  assert.equal(mapMalvoAccountType({}), 'checking');
  assert.equal(malvoStoreAccountId('mvacc-checking-0001'), 'acc-mv-mvacc-ch');
});

test('normalizeProviderTransaction usa o adapter Malvo e mantém provider/canonicalId', () => {
  const acc = { id: 'acc-mv-mvacc-ch', type: 'checking' };
  const tx = normalizeProviderTransaction(TRANSACTIONS[0], acc, [], malvoAdapter);
  assert.equal(tx.provider, 'malvo');
  assert.equal(tx.canonicalId, 'tx:malvo:mvtx-salary-1');
  assert.equal(tx.amount, 5000);
  assert.equal(tx.accountId, 'acc-mv-mvacc-ch');
});

test('RAW Malvo: registros append-only com provider malvo', () => {
  const records = buildMalvoRawRecords({ userId: USER, malvoAccountId: 'mvacc-checking-0001', rawTxs: TRANSACTIONS.slice(0, 2) });
  assert.equal(records.length, 2);
  assert.ok(records.every((r) => r.provider === 'malvo' && r.user_id === USER && r.account_id === 'mvacc-checking-0001'));
});

test('sync completo: conexão, contas, transações categorizadas, RAW e snapshot de investimentos', async () => {
  const h = makeHarness();
  const result = await h.sync.syncMalvoItemForUser(USER, { itemId: ITEM });

  assert.equal(result.provider, 'malvo');
  assert.equal(result.connectionStatus, 'connected');
  assert.equal(result.accountsCount, 2);
  assert.equal(result.transactionsCount, 3);
  assert.equal(result.newTransactionsCount, 3);
  assert.equal(result.investmentsCount, 2);
  assert.equal(result.investmentsTotalBalance, 4500.5);

  // bank_connections gravada com provider malvo
  const post = h.calls.supabase.find((c) => c.path === '/bank_connections' && c.method === 'POST');
  assert.ok(post, 'deve inserir bank_connections');
  assert.equal(post.body.item_id, ITEM);
  assert.equal(post.body.connection_status, 'connected');
  assert.equal(post.body.metadata.provider, 'malvo');
  assert.equal(post.body.metadata.malvoStatus, 'UPDATED');

  // persistência fast com o delta
  assert.equal(h.calls.persistFast.length, 1);
  assert.equal(h.calls.persistFast[0].opts.newTransactionsCount, 3);

  // RAW append-only chamado com provider malvo
  assert.equal(h.calls.persistRaw.length, 1);
  assert.equal(h.calls.persistRaw[0].records.length, 3);
  assert.ok(h.calls.persistRaw[0].records.every((r) => r.provider === 'malvo'));

  const store = h.getStore();
  const checking = store.accounts.find((a) => a.provider === 'malvo' && a.type === 'checking');
  const card = store.accounts.find((a) => a.provider === 'malvo' && a.type === 'credit');
  assert.ok(checking && card);
  assert.equal(checking.pluggyBalance, 4900);
  // initialBalance calibrado: 4900 - (5000 - 100) = 0
  assert.equal(checking.initialBalance, 0);
  assert.equal(card.creditLimit, 5000);

  const salary = store.transactions.find((t) => t.externalId === 'mvtx-salary-1');
  assert.equal(salary.provider, 'malvo');
  assert.equal(salary.amount, 5000);
  assert.equal(salary.cat, 'Salário');
  assert.ok(salary.flowNature, 'transação nova ganha flow_nature (Fase 3)');
  const pix = store.transactions.find((t) => t.externalId === 'mvtx-pix-1');
  assert.equal(pix.amount, -100);
  const cardTx = store.transactions.find((t) => t.externalId === 'mvtx-card-1');
  assert.equal(cardTx.amount, 50); // convenção FiFlow: compra de cartão é +

  // snapshot de investimentos: bruto + contagem, sem virar conta/tela
  const snap = store.meta.malvoInvestmentSnapshots[ITEM];
  assert.equal(snap.count, 2);
  assert.equal(snap.totalBalance, 4500.5);
  assert.equal(snap.positions.length, 2);
});

test('re-sync é idempotente: nenhuma transação nova e categoria manual preservada', async () => {
  const h = makeHarness();
  await h.sync.syncMalvoItemForUser(USER, { itemId: ITEM });
  const store1 = h.getStore();
  const salary = store1.transactions.find((t) => t.externalId === 'mvtx-salary-1');
  salary.cat = 'Pró-Labore / Rendimento PJ';
  salary.userEditedCat = true;

  const h2 = makeHarness({ store: store1, connRows: [{ id: 'conn-malvo-1', metadata: { provider: 'malvo' } }] });
  const result2 = await h2.sync.syncMalvoItemForUser(USER, { itemId: ITEM });
  assert.equal(result2.newTransactionsCount, 0);
  const salary2 = h2.getStore().transactions.find((t) => t.externalId === 'mvtx-salary-1');
  assert.equal(salary2.cat, 'Pró-Labore / Rendimento PJ');
  // conexão existente é atualizada via PATCH, sem duplicar
  assert.ok(h2.calls.supabase.some((c) => c.method === 'PATCH' && c.path === '/bank_connections?id=eq.conn-malvo-1'));
  assert.ok(!h2.calls.supabase.some((c) => c.method === 'POST' && c.path === '/bank_connections'));
});

test('posse: clientUserId de outro usuário bloqueia o sync', async () => {
  const h = makeHarness({ item: { ...ITEM_READY, clientUserId: 'outro-user' } });
  await assert.rejects(
    () => h.sync.syncMalvoItemForUser(USER, { itemId: ITEM }),
    (err) => err instanceof MalvoSyncError && err.code === 'ITEM_OWNERSHIP_FORBIDDEN' && err.status === 403
  );
});

test('posse: item já conectado a outro usuário no banco bloqueia o sync', async () => {
  const h = makeHarness({ otherConnRows: [{ id: 'conn-x', user_id: 'outro-user' }] });
  await assert.rejects(
    () => h.sync.syncMalvoItemForUser(USER, { itemId: ITEM }),
    (err) => err.code === 'ITEM_OWNERSHIP_FORBIDDEN'
  );
});

test('flag desligada: sync nem chama a Malvo', async () => {
  let clientCalled = false;
  const sync = createMalvoSync({
    client: {
      getItem: async () => { clientCalled = true; return ITEM_READY; },
      getAccounts: async () => [], getTransactions: async () => [], getInvestments: async () => []
    },
    getUserStore: async () => ({}),
    supabaseRequest: async () => ({ ok: true, json: async () => [] }),
    persistFast: async () => ({}), persistFull: async () => ({}),
    persistRaw: async () => ({ attempted: 0, inserted: 0, failed: 0 }),
    getConfig: () => ({ enabled: false })
  });
  await assert.rejects(
    () => sync.syncMalvoItemForUser(USER, { itemId: ITEM }),
    (err) => err.code === 'MALVO_DISABLED' && err.status === 503
  );
  assert.equal(clientCalled, false);
});

test('status LOGIN_ERROR do item vira connection_status error', async () => {
  const h = makeHarness({ item: { ...ITEM_READY, status: 'LOGIN_ERROR', error: { message: 'Falha no banco' } } });
  const result = await h.sync.syncMalvoItemForUser(USER, { itemId: ITEM });
  assert.equal(result.connectionStatus, 'error');
  const post = h.calls.supabase.find((c) => c.method === 'POST' && c.path === '/bank_connections');
  assert.equal(post.body.connection_status, 'error');
  assert.equal(post.body.error_message, 'Falha no banco');
});
