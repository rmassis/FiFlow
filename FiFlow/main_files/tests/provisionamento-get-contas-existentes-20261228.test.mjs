// Reparo de provisionamento no GET/login para contas já existentes.
// Fixture sintética: fetch stubado, nenhum dado real.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'test-secret-key';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

const calls = [];
let categoryRows = [];
let ruleRows = [
  { id: 11, keyword: 'SENDAS DISTRIBUIDORA', category_name: 'Supermercado', priority: 1, origin: 'system' },
  { id: 12, keyword: 'LINQ TELECOMUNICACOES', category_name: 'Internet / TV a Cabo', priority: 2, origin: 'system' },
  { id: 13, keyword: 'SAMSUNG', category_name: 'Eletrônicos', priority: 3, origin: 'system' }
];
let patchedRules = [];
let savedStorePayload = null;

globalThis.fetch = async (url, options = {}) => {
  const u = String(url);
  const method = options.method || 'GET';
  calls.push({ url: u, method });
  const json = (rows, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => rows,
    text: async () => JSON.stringify(rows)
  });
  if (u.includes('/rest/v1/categories')) {
    if (method === 'POST') {
      const payload = JSON.parse(options.body);
      categoryRows = payload.map((c, i) => ({ id: i + 1, name: c.name }));
      return json(categoryRows, 201);
    }
    return json(categoryRows);
  }
  if (u.includes('/rest/v1/categorization_rules')) {
    if (method === 'PATCH') {
      patchedRules.push(JSON.parse(options.body));
      return json([]);
    }
    if (method === 'POST') return json([], 201);
    return json(ruleRows);
  }
  if (u.includes('/rest/v1/fiflow_stores')) {
    if (method === 'PATCH') {
      savedStorePayload = JSON.parse(options.body);
      return json([{ id: 99 }]);
    }
    return json([]);
  }
  return json([]);
};

const {
  ensureExistingStoreProvisioning,
  __resetExistingStoreProvisioningCacheForTests
} = await import('../api/_lib/db-persistence.js');
const { GLOBAL_SYSTEM_RULES, VALID_CATEGORIES } = await import('../api/_lib/categorizer.js');

test('GET de conta existente: perfil em branco é reparado e salvo', async () => {
  __resetExistingStoreProvisioningCacheForTests();
  const store = {
    accounts: [], transactions: [], userRules: [...GLOBAL_SYSTEM_RULES],
    userProfile: { fname: '', lname: '', email: '', currency: 'BRL', language: 'pt-BR' },
    meta: { userName: 'Conta Nova Teste', storeVersion: 1 }
  };
  const result = await ensureExistingStoreProvisioning(
    { id: 'user-fixture-existente', email: 'conta.nova@example.test' },
    store
  );
  assert.equal(result.ok, true);
  assert.equal(result.profileRepaired, true);
  assert.equal(store.userProfile.fname, 'Conta');
  assert.equal(store.userProfile.lname, 'Nova Teste');
  assert.equal(store.userProfile.email, 'conta.nova@example.test');
  assert.ok(savedStorePayload?.data?.userProfile?.email === 'conta.nova@example.test');
});

test('GET de conta existente: taxonomia completa e prioridades 9001-9003 são restauradas', async () => {
  assert.equal(categoryRows.length, VALID_CATEGORIES.size);
  assert.ok(patchedRules.some((r) => r.priority === 9001 && r.origin === 'system'));
  assert.ok(patchedRules.some((r) => r.priority === 9002 && r.origin === 'system'));
  assert.ok(patchedRules.some((r) => r.priority === 9003 && r.origin === 'system'));
});

test('GET repetido dentro do TTL não repete o reparo', async () => {
  const before = calls.length;
  const store = {
    accounts: [], transactions: [], userRules: [...GLOBAL_SYSTEM_RULES],
    userProfile: { fname: 'Conta', lname: 'Nova Teste', email: 'conta.nova@example.test' },
    meta: { userName: 'Conta Nova Teste', storeVersion: 1 }
  };
  const result = await ensureExistingStoreProvisioning(
    { id: 'user-fixture-existente', email: 'conta.nova@example.test' },
    store
  );
  assert.equal(result.skippedByCache, true);
  assert.equal(calls.length, before);
});

test('api/store.js chama o reparo no ramo de store existente (GET/login)', () => {
  const src = read('api/store.js');
  assert.match(src, /ensureExistingStoreProvisioning\(user, store\)/);
  assert.match(src, /await ensureExistingStoreProvisioning\(user, store\);\s+await reconcileStoreWithRelationalTables/);
});
