// Adapter Malvo (segundo provedor Open Finance) — testes mockados.
// Nenhuma chamada real sai daqui: fetch é injetado no createMalvoClient.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  createMalvoClient, getMalvoConfig, isMalvoEnabled, mapMalvoItemStatus,
  verifyMalvoWebhookSignature, parseMalvoWebhookEvent, MalvoApiError,
  MALVO_DEFAULT_SCOPES
} from '../api/_lib/malvo.js';
import { malvoAdapter } from '../api/_lib/openfinance-malvo-adapter.js';
import { validateCanonicalTransaction, assertProviderAdapter } from '../api/_lib/openfinance-canonical.js';
import { createJobHandlers, isProviderDataSyncEvent } from '../api/_lib/job-handlers.js';

const ENV = {
  MALVO_ENABLED: 'true',
  MALVO_CLIENT_ID: 'cid-teste',
  MALVO_CLIENT_SECRET: 'secret-teste',
  MALVO_WEBHOOK_SECRET: 'whsec-teste'
};

function res({ status = 200, json = null, headers = {} } = {}) {
  const h = new Map(Object.entries(headers).map(([k, v]) => [String(k).toLowerCase(), v]));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (k) => (h.has(String(k).toLowerCase()) ? h.get(String(k).toLowerCase()) : null) },
    async json() { return json; },
    async text() { return json == null ? '' : JSON.stringify(json); }
  };
}

// fetch roteado por método+path, registrando chamadas.
function mockFetch(routes) {
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    const u = new URL(url);
    const key = `${init.method || 'GET'} ${u.pathname}`;
    calls.push({ key, url, init, body: init.body ? JSON.parse(init.body) : null });
    const handler = routes[key];
    if (!handler) throw new Error(`rota não mockada: ${key}`);
    return typeof handler === 'function' ? handler(calls.filter((c) => c.key === key).length) : handler;
  };
  return { fetchFn, calls };
}

const noSleep = async () => {};
const AUTH_OK = () => res({ json: { apiKey: 'key-1', expiresIn: 7200 } });

test('config: flag + credenciais ligam; sem flag ou sem segredo, desliga', () => {
  assert.equal(isMalvoEnabled(ENV), true);
  assert.equal(isMalvoEnabled({ ...ENV, MALVO_ENABLED: 'false' }), false);
  assert.equal(isMalvoEnabled({ MALVO_CLIENT_ID: 'x', MALVO_CLIENT_SECRET: 'y' }), false);
  assert.equal(isMalvoEnabled({ MALVO_ENABLED: 'true', MALVO_CLIENT_ID: 'x' }), false);
  assert.equal(getMalvoConfig(ENV).webhookSecret, 'whsec-teste');
  assert.deepEqual([...MALVO_DEFAULT_SCOPES], ['accounts', 'creditCards', 'transactions', 'investments']);
});

test('auth: POST /auth troca credenciais por apiKey e reaproveita o cache', async () => {
  const { fetchFn, calls } = mockFetch({ 'POST /auth': AUTH_OK });
  const client = createMalvoClient({ fetchFn, env: ENV, sleep: noSleep });
  assert.equal(await client.getApiKey(), 'key-1');
  assert.equal(await client.getApiKey(), 'key-1');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.malvo.io/auth');
  assert.deepEqual(calls[0].body, { clientId: 'cid-teste', clientSecret: 'secret-teste' });
});

test('auth: cache expira perto do TTL e renova', async () => {
  let t = 1_000_000;
  const { fetchFn, calls } = mockFetch({ 'POST /auth': (n) => res({ json: { apiKey: `key-${n}`, expiresIn: 120 } }) });
  const client = createMalvoClient({ fetchFn, env: ENV, now: () => t, sleep: noSleep });
  assert.equal(await client.getApiKey(), 'key-1');
  t += 30 * 1000; // dentro da janela (120s - margem 60s = 60s úteis)
  assert.equal(await client.getApiKey(), 'key-1');
  t += 31 * 1000; // estourou a janela útil
  assert.equal(await client.getApiKey(), 'key-2');
  assert.equal(calls.length, 2);
});

test('connect token: POST /connect_token com clientUserId e webhookUrl (formato do SDK oficial)', async () => {
  const { fetchFn, calls } = mockFetch({
    'POST /auth': AUTH_OK,
    'POST /connect_token': res({ json: { accessToken: 'ct-123' } })
  });
  const client = createMalvoClient({ fetchFn, env: ENV, sleep: noSleep });
  const token = await client.createConnectToken('user-42', {});
  assert.equal(token, 'ct-123');
  const call = calls.find((c) => c.key === 'POST /connect_token');
  assert.equal(call.body.clientUserId, 'user-42');
  assert.equal(call.body.webhookUrl, 'https://app.fiflow.com.br/api/webhooks/malvo');
  assert.equal(call.init.headers.Authorization, 'Bearer key-1');
});

test('connect token: modo update leva itemId', async () => {
  const { fetchFn, calls } = mockFetch({
    'POST /auth': AUTH_OK,
    'POST /connect_token': res({ json: { connectToken: 'ct-up' } })
  });
  const client = createMalvoClient({ fetchFn, env: ENV, sleep: noSleep });
  assert.equal(await client.createConnectToken('user-1', { itemId: 'item-9' }), 'ct-up');
  const call = calls.find((c) => c.key === 'POST /connect_token');
  assert.equal(call.body.itemId, 'item-9');
});

test('GET dados usam os paths OFICIAIS do SDK (accounts/investments por itemId, transactions por conta com cursor)', async () => {
  const { fetchFn, calls } = mockFetch({
    'POST /auth': AUTH_OK,
    'GET /items/item-1': res({ json: { id: 'item-1', status: 'UPDATED' } }),
    'GET /accounts': res({ json: { results: [{ id: 'a1' }], total: 1, page: 1, totalPages: 1 } }),
    'GET /v2/transactions': (n) => (n === 1
      ? res({ json: { results: [{ id: 't1' }], next: '?accountId=a1&after=cur-1' } })
      : res({ json: { results: [{ id: 't2' }], next: null } })),
    'GET /investments': res({ json: { results: [{ id: 'i1' }], total: 1, page: 1, totalPages: 1 } })
  });
  const client = createMalvoClient({ fetchFn, env: ENV, sleep: noSleep });
  const item = await client.getItem('item-1');
  assert.equal(item.mappedStatus.connectionStatus, 'connected');
  assert.deepEqual(await client.getAccounts('item-1'), [{ id: 'a1' }]);
  // transações: duas páginas de cursor concatenadas
  assert.deepEqual(await client.getTransactions('a1'), [{ id: 't1' }, { id: 't2' }]);
  assert.deepEqual(await client.getInvestments('item-1'), [{ id: 'i1' }]);
  const accCall = calls.find((c) => c.key === 'GET /accounts');
  assert.match(accCall.url, /itemId=item-1/);
  const txCalls = calls.filter((c) => c.key === 'GET /v2/transactions');
  assert.equal(txCalls.length, 2);
  assert.match(txCalls[0].url, /accountId=a1/);
  assert.match(txCalls[1].url, /after=cur-1/);
  // apiKey vai em X-API-KEY (SDK oficial), além do Bearer
  assert.equal(txCalls[0].init.headers['X-API-KEY'], 'key-1');
  assert.equal(calls.filter((c) => c.key === 'POST /auth').length, 1); // apiKey em cache
});

test('DELETE item: sucesso e 404 tolerado', async () => {
  const ok = mockFetch({ 'POST /auth': AUTH_OK, 'DELETE /items/item-1': res({ status: 204 }) });
  const c1 = createMalvoClient({ fetchFn: ok.fetchFn, env: ENV, sleep: noSleep });
  assert.equal(await c1.deleteItem('item-1'), true);

  const nf = mockFetch({ 'POST /auth': AUTH_OK, 'DELETE /items/item-1': res({ status: 404, json: { message: 'not found' } }) });
  const c2 = createMalvoClient({ fetchFn: nf.fetchFn, env: ENV, sleep: noSleep });
  assert.equal(await c2.deleteItem('item-1'), true);
});

test('401: renova a apiKey UMA vez e repete; segundo 401 vira erro', async () => {
  const { fetchFn, calls } = mockFetch({
    'POST /auth': (n) => res({ json: { apiKey: `key-${n}`, expiresIn: 7200 } }),
    'GET /items/item-1': (n) => (n === 1 ? res({ status: 401, json: {} }) : res({ json: { id: 'item-1', status: 'SYNCING' } }))
  });
  const client = createMalvoClient({ fetchFn, env: ENV, sleep: noSleep });
  const item = await client.getItem('item-1');
  assert.equal(item.mappedStatus.connectionStatus, 'pending');
  assert.equal(calls.filter((c) => c.key === 'POST /auth').length, 2);
  const gets = calls.filter((c) => c.key === 'GET /items/item-1');
  assert.equal(gets.length, 2);
  assert.equal(gets[1].init.headers.Authorization, 'Bearer key-2');

  const always401 = mockFetch({
    'POST /auth': AUTH_OK,
    'GET /items/item-1': res({ status: 401, json: {} })
  });
  const c2 = createMalvoClient({ fetchFn: always401.fetchFn, env: ENV, sleep: noSleep });
  await assert.rejects(() => c2.getItem('item-1'), (err) => err instanceof MalvoApiError && err.status === 401);
  assert.equal(always401.calls.filter((c) => c.key === 'GET /items/item-1').length, 2); // original + 1 retry
});

test('429: respeita Retry-After e repete; 429 persistente vira erro 429', async () => {
  const waits = [];
  const sleep = async (ms) => { waits.push(ms); };
  const { fetchFn } = mockFetch({
    'POST /auth': AUTH_OK,
    'GET /items/item-1': (n) => (n === 1
      ? res({ status: 429, json: {}, headers: { 'Retry-After': '2' } })
      : res({ json: { id: 'item-1', status: 'READY' } }))
  });
  const client = createMalvoClient({ fetchFn, env: ENV, sleep });
  const item = await client.getItem('item-1');
  assert.equal(item.status, 'READY');
  assert.deepEqual(waits, [2000]);

  const always429 = mockFetch({
    'POST /auth': AUTH_OK,
    'GET /items/item-1': res({ status: 429, json: {}, headers: { 'Retry-After': '0' } })
  });
  const c2 = createMalvoClient({ fetchFn: always429.fetchFn, env: ENV, sleep: noSleep });
  await assert.rejects(() => c2.getItem('item-1'), (err) => err instanceof MalvoApiError && err.status === 429);
});

test('mapeamento de status Malvo -> status interno', () => {
  assert.equal(mapMalvoItemStatus('CREATED').connectionStatus, 'pending');
  assert.equal(mapMalvoItemStatus('CONNECTING').connectionStatus, 'pending');
  assert.equal(mapMalvoItemStatus('SYNCING').connectionStatus, 'pending');
  assert.equal(mapMalvoItemStatus('READY').connectionStatus, 'connected');
  assert.equal(mapMalvoItemStatus('ERROR').connectionStatus, 'error');
  assert.equal(mapMalvoItemStatus('DISCONNECTED').connectionStatus, 'disconnected');
  assert.equal(mapMalvoItemStatus('ready').providerStatus, 'READY');
  assert.equal(mapMalvoItemStatus('QUALQUER').connectionStatus, 'pending');
  assert.equal(mapMalvoItemStatus('READY').provider, 'malvo');
  // ItemStatus REAL do SDK (types.ts)
  assert.equal(mapMalvoItemStatus('UPDATED').connectionStatus, 'connected');
  assert.equal(mapMalvoItemStatus('OUTDATED').connectionStatus, 'connected');
  assert.equal(mapMalvoItemStatus('CREATING').connectionStatus, 'pending');
  assert.equal(mapMalvoItemStatus('UPDATING').connectionStatus, 'pending');
  assert.equal(mapMalvoItemStatus('LOGIN_IN_PROGRESS').connectionStatus, 'pending');
  assert.equal(mapMalvoItemStatus('LOGIN_ERROR').connectionStatus, 'error');
  assert.equal(mapMalvoItemStatus('WAITING_USER_INPUT').connectionStatus, 'error');
});

test('adapter Malvo satisfaz o contrato canônico e preserva sinal', () => {
  assertProviderAdapter(malvoAdapter);
  const checking = { id: 'acc-1', type: 'checking' };
  const credit = { id: 'acc-2', type: 'credit' };

  const debito = malvoAdapter.toCanonicalTransaction(
    { id: 'm1', description: 'PIX ENVIADO', amount: -30, type: 'DEBIT', date: '2026-12-01', status: 'POSTED' }, checking);
  assert.equal(debito.amount, -30);
  assert.equal(debito.direction, 'outflow');
  assert.equal(debito.provider, 'malvo');
  assert.equal(debito.canonicalId, 'tx:malvo:m1');
  assert.equal(validateCanonicalTransaction(debito).ok, true);

  const compra = malvoAdapter.toCanonicalTransaction(
    { id: 'm2', description: 'LOJA X', amount: -100, type: 'DEBIT', date: '2026-12-01', status: 'POSTED' }, credit);
  assert.equal(compra.amount, 100); // compra de cartão positiva na convenção FiFlow
  assert.equal(compra.direction, 'outflow');

  const conta = malvoAdapter.toCanonicalAccount({ id: 'a9', type: 'CREDIT_CARD', balance: 10 }, {});
  assert.equal(conta.canonicalId, 'acc:malvo:a9');
  assert.equal(conta.provider, 'malvo');
});

test('webhook: HMAC válido passa; adulterado/errado falha; formatos aceitos', () => {
  const secret = 'whsec-teste';
  const body = JSON.stringify({ event: 'item.ready', itemId: 'item-1', eventId: 'ev-1' });
  const hex = crypto.createHmac('sha256', secret).update(body).digest('hex');
  assert.equal(verifyMalvoWebhookSignature(body, hex, secret).valid, true);
  assert.equal(verifyMalvoWebhookSignature(body, `sha256=${hex}`, secret).valid, true);
  assert.equal(verifyMalvoWebhookSignature(body, `t=1700000000,v1=${hex}`, secret).valid, true);
  assert.equal(verifyMalvoWebhookSignature(body.replace('item-1', 'item-2'), hex, secret).valid, false);
  assert.equal(verifyMalvoWebhookSignature(body, hex, 'outro-segredo').valid, false);
  assert.equal(verifyMalvoWebhookSignature(body, '', secret).valid, false);
  assert.equal(verifyMalvoWebhookSignature(body, 'zzzz', secret).valid, false);
  assert.equal(verifyMalvoWebhookSignature(body, hex, '').configured, false);
});

test('webhook: parse de evento e classificação de dados', () => {
  const p = parseMalvoWebhookEvent({ event: 'transactions.created', eventId: 'ev-9', item: { id: 'item-7', status: 'READY' } });
  assert.equal(p.itemId, 'item-7');
  assert.equal(p.eventId, 'ev-9');
  assert.equal(p.isDataSync, true);
  assert.equal(p.mappedStatus.connectionStatus, 'connected');
  const e = parseMalvoWebhookEvent({ type: 'item.error', data: { itemId: 'item-8' } });
  assert.equal(e.itemId, 'item-8');
  assert.equal(e.isDataSync, false);
  // Envelope REAL (SDK webhooks.ts): event com barra, itemId e
  // clientUserId no topo, eventId como chave de idempotência.
  const real = parseMalvoWebhookEvent({ event: 'transactions/created', eventId: 'ev-real', itemId: 'item-9', clientUserId: 'user-9', accountId: 'acc-1' });
  assert.equal(real.itemId, 'item-9');
  assert.equal(real.eventId, 'ev-real');
  assert.equal(real.clientUserId, 'user-9');
  assert.equal(real.isDataSync, true);
  const realItem = parseMalvoWebhookEvent({ event: 'item/updated', eventId: 'ev-2', itemId: 'item-9', clientUserId: 'user-9' });
  assert.equal(realItem.isDataSync, true);
  const realErr = parseMalvoWebhookEvent({ event: 'item/error', eventId: 'ev-3', itemId: 'item-9' });
  assert.equal(realErr.isDataSync, false);
});

test('fila: webhook_reprocess da Malvo chama o sync Malvo (não é mais skipped)', async () => {
  assert.equal(isProviderDataSyncEvent('item.ready', 'malvo'), true);
  assert.equal(isProviderDataSyncEvent('item/created', 'malvo'), true);
  assert.equal(isProviderDataSyncEvent('transactions/created', 'malvo'), true);
  assert.equal(isProviderDataSyncEvent('item.ready', 'pluggy'), false);
  assert.equal(isProviderDataSyncEvent('item/updated', 'pluggy'), true);
  const calls = [];
  const handlers = createJobHandlers({
    syncPluggyItemsForUser: async () => { throw new Error('não deve ser chamado para malvo'); },
    purgeExpiredStandbyConnections: async () => ({ expiredCount: 0 }),
    syncMalvoItemForUser: async (userId, opts) => {
      calls.push([userId, opts]);
      return { syncedItemsCount: 1, newTransactionsCount: 3, investmentsCount: 2 };
    }
  });
  const out = await handlers.webhook_reprocess({
    user_id: 'user-1',
    payload: { itemId: 'item-1', event: 'sync.completed', provider: 'malvo' }
  });
  assert.deepEqual(calls, [['user-1', { itemId: 'item-1' }]]);
  assert.equal(out.provider, 'malvo');
  assert.equal(out.syncedItemsCount, 1);
  assert.equal(out.newTransactionsCount, 3);
  assert.equal(out.investmentsCount, 2);
});
