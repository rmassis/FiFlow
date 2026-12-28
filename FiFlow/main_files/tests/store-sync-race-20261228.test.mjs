// tests/store-sync-race-20261228.test.mjs
// Incidente de 28/12/2026: syncs simultâneos (Pluggy + Malvo, webhooks e
// cliques concorrentes) carregavam a mesma store_version e o save SEM
// versão de um sobrescrevia o merge do outro — 1.321 lançamentos do
// Santander sumiram da store (RAW/relacional íntegros, 4.065).
//
// Correção: persistência da ingestão versionada
// (persistOpenFinanceStoreWithRetry em db-persistence.js): em
// STORE_VERSION_CONFLICT, relê a store fresca e reaplica só o delta do
// sync (mergeStoreDeltaIntoFreshStore). Estes testes cobrem o helper, o
// merge de delta e a integração com o sync Malvo (dois syncs concorrentes
// sobre a mesma base, nenhum lançamento se perde).

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  mergeStoreDeltaIntoFreshStore,
  persistOpenFinanceStoreWithRetry,
  storeTxIdentityKeys
} from '../api/_lib/db-persistence.js';
import { createMalvoSync } from '../api/_lib/openfinance-malvo-sync.js';

function tx(id, accountId, extra = {}) {
  return {
    id,
    accountId,
    date: '2026-12-20',
    period: '2026-12',
    amount: -10,
    description: `tx ${id}`,
    cat: 'Outros',
    ...extra
  };
}

function conflictError() {
  const err = new Error('STORE_VERSION_CONFLICT');
  err.code = 'STORE_VERSION_CONFLICT';
  return err;
}

test('storeTxIdentityKeys: id, canonicalId, pluggyTransactionId e hash, sem vazios', () => {
  assert.deepEqual(
    storeTxIdentityKeys({ id: 'a', canonicalId: 'tx:malvo:1', pluggyTransactionId: 'p1', hash: 'h1' }),
    ['a', 'tx:malvo:1', 'p1', 'h1']
  );
  assert.deepEqual(storeTxIdentityKeys({ id: 'a', hash: '' }), ['a']);
  assert.deepEqual(storeTxIdentityKeys(null), []);
});

test('mergeStoreDeltaIntoFreshStore: delta de um banco não apaga o lançamento gravado por outro sync', () => {
  const fresh = {
    accounts: [{ id: 'acc-inter', name: 'Inter' }, { id: 'acc-sant', name: 'Santander' }],
    transactions: [tx('tx-inter-1', 'acc-inter'), tx('tx-sant-1', 'acc-sant')],
    meta: { storeVersion: 2, lastSyncedAt: '2026-12-28T10:00:00.000Z' }
  };
  // Delta do sync do Bradesco: base defasada (só tinha o próprio banco).
  const delta = {
    accounts: [{ id: 'acc-brad', name: 'Bradesco' }],
    transactions: [tx('tx-brad-1', 'acc-brad')],
    meta: { lastSyncedAt: '2026-12-28T10:05:00.000Z' }
  };
  const merged = mergeStoreDeltaIntoFreshStore(fresh, delta, {
    accountIds: ['acc-brad'],
    touchedTransactions: delta.transactions
  });
  assert.deepEqual(
    merged.transactions.map((t) => t.id).sort(),
    ['tx-brad-1', 'tx-inter-1', 'tx-sant-1']
  );
  assert.equal(merged.accounts.length, 3);
  assert.equal(merged.meta.storeVersion, 2);
  assert.equal(merged.meta.lastSyncedAt, '2026-12-28T10:05:00.000Z');
  // A store fresca de entrada não é mutada.
  assert.equal(fresh.transactions.length, 2);
});

test('mergeStoreDeltaIntoFreshStore: upsert por canonicalId e categoria manual fresca preservada', () => {
  const fresh = {
    accounts: [{ id: 'acc-1' }],
    transactions: [
      tx('id-1', 'acc-1', {
        canonicalId: 'tx:malvo:9',
        cat: 'Mercado',
        categorySource: 'manual',
        userEditedCat: true
      })
    ],
    meta: { storeVersion: 3 }
  };
  const delta = {
    accounts: [{ id: 'acc-1', name: 'Atualizada' }],
    transactions: [
      tx('id-1', 'acc-1', { canonicalId: 'tx:malvo:9', cat: 'Outros', amount: -42.5 })
    ],
    meta: {}
  };
  const merged = mergeStoreDeltaIntoFreshStore(fresh, delta, {
    accountIds: ['acc-1'],
    touchedTransactions: delta.transactions
  });
  assert.equal(merged.transactions.length, 1);
  assert.equal(merged.transactions[0].amount, -42.5); // valor do delta entra
  assert.equal(merged.transactions[0].cat, 'Mercado'); // categoria manual fresca fica
  assert.equal(merged.transactions[0].userEditedCat, true);
  assert.equal(merged.accounts[0].name, 'Atualizada');
});

test('persistOpenFinanceStoreWithRetry: conflito → reload fresco + delta → sucesso sem perda', async () => {
  const userId = 'user-race';
  // "Banco": store persistida, começa na versão 1 só com o Inter.
  let dbStore = {
    accounts: [{ id: 'acc-inter', name: 'Inter' }],
    transactions: [tx('tx-inter-1', 'acc-inter')],
    meta: { storeVersion: 1 }
  };
  // Sync A (Santander) e Sync B (Bradesco) carregam a MESMA base (versão 1).
  const baseA = JSON.parse(JSON.stringify(dbStore));
  baseA.accounts.push({ id: 'acc-sant', name: 'Santander' });
  baseA.transactions.push(tx('tx-sant-1', 'acc-sant'));
  const baseB = JSON.parse(JSON.stringify(dbStore));
  baseB.accounts.push({ id: 'acc-brad', name: 'Bradesco' });
  baseB.transactions.push(tx('tx-brad-1', 'acc-brad'));

  const persist = async (user, store, opts) => {
    const expected = opts.expectedStoreVersion;
    if (Number(dbStore.meta.storeVersion) !== Number(expected)) throw conflictError();
    dbStore = JSON.parse(JSON.stringify(store));
    dbStore.meta.storeVersion = expected + 1;
    return { ok: true };
  };
  const reloadStore = async () => JSON.parse(JSON.stringify(dbStore));

  const resA = await persistOpenFinanceStoreWithRetry({
    user: { id: userId },
    store: baseA,
    options: { accountIds: ['acc-sant'], touchedTransactions: [tx('tx-sant-1', 'acc-sant')] },
    persist,
    reloadStore
  });
  assert.equal(resA.attempts, 1);

  const resB = await persistOpenFinanceStoreWithRetry({
    user: { id: userId },
    store: baseB,
    options: { accountIds: ['acc-brad'], touchedTransactions: [tx('tx-brad-1', 'acc-brad')] },
    persist,
    reloadStore
  });
  assert.equal(resB.attempts, 2);
  assert.equal(resB.conflictRetries, 1);

  // Nenhum dos três bancos se perdeu.
  assert.deepEqual(
    dbStore.transactions.map((t) => t.id).sort(),
    ['tx-brad-1', 'tx-inter-1', 'tx-sant-1']
  );
  assert.equal(dbStore.accounts.length, 3);
  assert.equal(dbStore.meta.storeVersion, 3);
});

test('persistOpenFinanceStoreWithRetry: persistFull que RETORNA conflito (sem throw) também faz retry', async () => {
  let dbVersion = 5;
  let calls = 0;
  const persist = async (user, store, opts) => {
    calls++;
    if (calls === 1) return { ok: false, error: 'STORE_VERSION_CONFLICT', code: 'STORE_VERSION_CONFLICT' };
    assert.equal(opts.expectedStoreVersion, 6);
    return { ok: true };
  };
  const reloadStore = async () => ({
    accounts: [],
    transactions: [tx('tx-outro', 'acc-x')],
    meta: { storeVersion: 6 }
  });
  const res = await persistOpenFinanceStoreWithRetry({
    user: { id: 'u' },
    store: { accounts: [], transactions: [], meta: { storeVersion: 5 } },
    options: { accountIds: [], touchedTransactions: [] },
    persist,
    reloadStore
  });
  assert.equal(res.ok, true);
  assert.equal(res.attempts, 2);
  assert.equal(res.store.meta.storeVersion, 7);
  void dbVersion;
});

test('persistOpenFinanceStoreWithRetry: sem versão conhecida, salva uma vez sem versionamento (legado)', async () => {
  let seenOpts = null;
  const persist = async (user, store, opts) => {
    seenOpts = opts;
    return { ok: true };
  };
  const res = await persistOpenFinanceStoreWithRetry({
    user: { id: 'u' },
    store: { accounts: [], transactions: [], meta: {} },
    options: { touchedTransactions: [] },
    persist,
    reloadStore: async () => null
  });
  assert.equal(res.ok, true);
  assert.equal(seenOpts.expectedStoreVersion, undefined);
});

test('persistOpenFinanceStoreWithRetry: conflito persistente estoura STORE_VERSION_CONFLICT após maxAttempts', async () => {
  let version = 1;
  const persist = async () => { throw conflictError(); };
  const reloadStore = async () => ({
    accounts: [],
    transactions: [],
    meta: { storeVersion: ++version }
  });
  await assert.rejects(
    persistOpenFinanceStoreWithRetry({
      user: { id: 'u' },
      store: { accounts: [], transactions: [], meta: { storeVersion: 1 } },
      options: { touchedTransactions: [] },
      persist,
      reloadStore,
      maxAttempts: 3
    }),
    (err) => err.code === 'STORE_VERSION_CONFLICT'
  );
});

// --- Integração: dois syncs Malvo concorrentes sobre a mesma base ---

function malvoDepsParaItem({ itemId, accountId, txId, bankName, db }) {
  return {
    client: {
      getItem: async () => ({
        id: itemId,
        status: 'UPDATED',
        customerId: 'user-race',
        connector: { id: 99, name: bankName, primaryColor: '#123456' }
      }),
      getAccounts: async () => [{
        id: accountId,
        type: 'BANK',
        subtype: 'CHECKING_ACCOUNT',
        name: `${bankName} — Conta digital`,
        balance: 1000
      }],
      getTransactions: async () => [{
        id: txId,
        accountId,
        date: '2026-12-20T10:00:00.000Z',
        type: 'DEBIT',
        amount: -25.5,
        status: 'POSTED',
        description: `Compra ${bankName}`,
        currencyCode: 'BRL'
      }],
      getInvestments: async () => []
    },
    getUserStore: async (userId, force) => {
      if (force) return JSON.parse(JSON.stringify(db.store));
      return JSON.parse(JSON.stringify(db.baseStore));
    },
    supabaseRequest: async (path, opts = {}) => {
      if (path.startsWith('/bank_connections?') && path.includes('select=id,metadata')) {
        return { ok: true, json: async () => [] };
      }
      if (path.startsWith('/bank_connections?') && path.includes('select=id,user_id')) {
        return { ok: true, json: async () => [] };
      }
      if (path === '/bank_connections') {
        return { ok: true, json: async () => [{ id: 7 }] };
      }
      return { ok: true, json: async () => [] };
    },
    persistFast: async (user, store, opts) => {
      const expected = opts.expectedStoreVersion;
      if (expected != null && Number(db.store.meta.storeVersion) !== Number(expected)) {
        throw conflictError();
      }
      db.store = JSON.parse(JSON.stringify(store));
      if (expected != null) db.store.meta.storeVersion = expected + 1;
      return { ok: true };
    },
    persistFull: async () => ({ ok: true }),
    persistRaw: async () => ({ attempted: 0, inserted: 0, failed: 0 }),
    getConfig: () => ({ enabled: true })
  };
}

test('sync Malvo concorrente: dois itens sobre a mesma base — nenhum lançamento se perde', async () => {
  const baseStore = {
    accounts: [],
    transactions: [],
    userCategories: [],
    userRules: [],
    meta: { storeVersion: 1 }
  };
  const db = { store: JSON.parse(JSON.stringify(baseStore)), baseStore };
  const syncA = createMalvoSync(malvoDepsParaItem({
    itemId: 'item-sant', accountId: 'acc-sant-uuid', txId: 'tx-sant-1', bankName: 'Santander', db
  }));
  const syncB = createMalvoSync(malvoDepsParaItem({
    itemId: 'item-brad', accountId: 'acc-brad-uuid', txId: 'tx-brad-1', bankName: 'Bradesco', db
  }));

  // Concorrência real: os dois syncs leem a base (versão 1) antes de salvar.
  const [resA, resB] = await Promise.all([
    syncA.syncMalvoItemForUser('user-race', { itemId: 'item-sant' }),
    syncB.syncMalvoItemForUser('user-race', { itemId: 'item-brad' })
  ]);
  assert.equal(resA.newTransactionsCount, 1);
  assert.equal(resB.newTransactionsCount, 1);

  const ids = db.store.transactions.map((t) => t.pluggyTransactionId || t.id).sort();
  assert.equal(db.store.transactions.length, 2, `esperava 2 lançamentos, veio: ${JSON.stringify(ids)}`);
  assert.equal(db.store.accounts.length, 2);
  assert.equal(db.store.meta.storeVersion, 3);
});
