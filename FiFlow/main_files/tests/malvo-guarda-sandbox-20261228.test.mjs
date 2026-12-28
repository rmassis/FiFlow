// Guarda Malvo pós-incidente Bradesco (28/12/2026): uma conexão demo de
// Sandbox ("Bradesco", saldo fictício de R$ 200 mil) entrou na conta do
// titular sem ele reconhecer a conexão, porque (a) a posse do item só era
// conferida "quando a Malvo devolvia" o customerId, (b) o webhook
// confiava no clientUserId do corpo não autenticado e (c) nada impedia um
// item removido de voltar por webhook. Estes testes cobrem as travas:
// posse fail-closed, bloqueio de item purgado, ambiente sandbox
// identificado (config/status/UI) e o carimbo de ambiente na conexão.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import { createMalvoSync, MalvoSyncError } from '../api/_lib/openfinance-malvo-sync.js';
import { getMalvoConfig } from '../api/_lib/malvo.js';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(join(here, '..', rel), 'utf8');

const USER = 'user-guarda-1';
const ITEM = 'item-guarda-1';

const ITEM_READY = {
  id: ITEM,
  status: 'READY',
  customerId: USER,
  connector: { id: 999, name: 'Banco Exemplo Sandbox' },
  consentExpiresAt: '2027-06-01T00:00:00.000Z'
};
const ACCOUNTS = [
  { id: 'mvacc-checking-0001', type: 'CHECKING', name: 'Conta Corrente Exemplo', balance: 100, number: '12345-6' }
];
const TRANSACTIONS = [
  { id: 'mvtx-1', accountId: 'mvacc-checking-0001', type: 'CREDIT', amount: 100, date: '2026-12-20', description: 'PIX RECEBIDO EXEMPLO' }
];

function makeHarness({ item = ITEM_READY, purgeRows = [], environment = 'sandbox' } = {}) {
  const calls = { supabase: [], client: [] };
  const client = {
    getItem: async () => { calls.client.push('getItem'); return item; },
    getAccounts: async () => { calls.client.push('getAccounts'); return ACCOUNTS; },
    getTransactions: async () => { calls.client.push('getTransactions'); return TRANSACTIONS; },
    getInvestments: async () => []
  };
  const supabaseRequest = async (path, options = {}) => {
    calls.supabase.push({ path, method: options.method || 'GET', body: options.body ? JSON.parse(options.body) : null });
    if (path.startsWith('/connection_purge_audit')) return { ok: true, json: async () => purgeRows };
    if (path.startsWith('/bank_connections?user_id=')) return { ok: true, json: async () => [] };
    if (path.startsWith('/bank_connections?item_id=')) return { ok: true, json: async () => [] };
    if (path === '/bank_connections' && options.method === 'POST') return { ok: true, json: async () => [{ id: 'conn-g' }] };
    return { ok: true, json: async () => [] };
  };
  const sync = createMalvoSync({
    client,
    getUserStore: async () => ({}),
    supabaseRequest,
    persistFast: async () => ({ ok: true }),
    persistFull: async () => ({ ok: true }),
    persistRaw: async () => ({ attempted: 0, inserted: 0, failed: 0 }),
    getConfig: () => ({ enabled: true, environment })
  });
  return { sync, calls };
}

test('config Malvo: environment default é sandbox (fail-safe) e production é explícito', () => {
  assert.equal(getMalvoConfig({}).environment, 'sandbox');
  assert.equal(getMalvoConfig({ MALVO_ENVIRONMENT: 'sandbox' }).environment, 'sandbox');
  assert.equal(getMalvoConfig({ MALVO_ENVIRONMENT: 'production' }).environment, 'production');
  assert.equal(getMalvoConfig({ MALVO_ENVIRONMENT: 'qualquer-coisa' }).environment, 'sandbox');
});

test('posse fail-closed: item SEM customerId é recusado (antes passava)', async () => {
  const itemSemDono = { ...ITEM_READY };
  delete itemSemDono.customerId;
  const h = makeHarness({ item: itemSemDono });
  await assert.rejects(
    () => h.sync.syncMalvoItemForUser(USER, { itemId: ITEM }),
    (err) => err instanceof MalvoSyncError && err.code === 'ITEM_OWNERSHIP_UNVERIFIED' && err.status === 403
  );
});

test('posse fail-closed: customerId de outro usuário é recusado', async () => {
  const h = makeHarness({ item: { ...ITEM_READY, customerId: 'outro-user' } });
  await assert.rejects(
    () => h.sync.syncMalvoItemForUser(USER, { itemId: ITEM }),
    (err) => err.code === 'ITEM_OWNERSHIP_FORBIDDEN' && err.status === 403
  );
});

test('item purgado pelo titular nunca sincroniza de novo (bloqueio antes de chamar a Malvo)', async () => {
  const h = makeHarness({ purgeRows: [{ id: 42 }] });
  await assert.rejects(
    () => h.sync.syncMalvoItemForUser(USER, { itemId: ITEM }),
    (err) => err.code === 'ITEM_PURGED_BLOCKED' && err.status === 403
  );
  assert.deepEqual(h.calls.client, [], 'sync de item purgado nem busca dados na Malvo');
});

test('sync carimba o ambiente (sandbox) no metadata da conexão', async () => {
  const h = makeHarness();
  await h.sync.syncMalvoItemForUser(USER, { itemId: ITEM });
  const post = h.calls.supabase.find((c) => c.path === '/bank_connections' && c.method === 'POST');
  assert.ok(post);
  assert.equal(post.body.metadata.provider, 'malvo');
  assert.equal(post.body.metadata.environment, 'sandbox');
});

test('status Malvo expõe o environment para a UI', () => {
  const src = read('api/_lib/handlers/malvo-status.js');
  assert.ok(src.includes('environment'), 'resposta do status inclui environment');
});

test('webhook Malvo: não confia no clientUserId do corpo e bloqueia item purgado', () => {
  const src = read('api/_lib/handlers/webhooks-malvo.js');
  assert.ok(src.includes('connection_purge_audit'), 'webhook consulta o bloqueio de purge');
  assert.ok(!src.includes('|| parsed.clientUserId ||'), 'webhook não usa clientUserId do evento como dono');
  assert.ok(src.includes('getMalvoItem'), 'dono é resolvido pela API autenticada da Malvo');
});

test('UI de Conexões: banner e selo Sandbox bem visíveis', () => {
  const src = read('assets/js/fiflow-malvo-connect.js');
  assert.ok(src.includes('fiflow-malvo-sandbox-banner'), 'banner de sandbox é injetado');
  assert.ok(src.includes('SANDBOX — DADOS DE TESTE'), 'selo por card de conexão Malvo');
  assert.ok(src.includes("data.environment === 'sandbox'") || src.includes('data.environment === "sandbox"'), 'selo só aparece em sandbox');
});

test('job-handlers trata purge/posse como skipped (sem retry infinito)', () => {
  const src = read('api/_lib/job-handlers.js');
  assert.ok(src.includes('ITEM_PURGED_BLOCKED'));
  assert.ok(src.includes('ITEM_OWNERSHIP_UNVERIFIED'));
});
