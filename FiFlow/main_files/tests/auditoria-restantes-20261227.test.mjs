// Pontos restantes da auditoria de contas novas/limpeza (27/12/2026):
// seed relacional da taxonomia, origin/priority das regras, cache negativo
// da descoberta em conta vazia, remoção do handler legado de auth,
// .gitignore do build e AGENTS.md atualizado.
// Fixture 100% sintética: fetch stubado, nenhum dado real, nenhuma rede.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'test-secret-key';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

// ---- fetch stub (PostgREST mínimo) ---------------------------------------
const calls = [];
let postedCategories = null;
let postedRules = null;
globalThis.fetch = async (url, options = {}) => {
  const u = String(url);
  const method = options.method || 'GET';
  calls.push({ url: u, method });
  const json = (rows, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => rows,
    text: async () => JSON.stringify(rows)
  });
  if (u.includes('/rest/v1/categories')) {
    if (method === 'POST') {
      postedCategories = JSON.parse(options.body);
      return json(postedCategories.map((c, i) => ({ id: i + 1, name: c.name })), 201);
    }
    return json([]); // nenhuma categoria existente
  }
  if (u.includes('/rest/v1/categorization_rules')) {
    if (method === 'POST') {
      postedRules = JSON.parse(options.body);
      return json([], 201);
    }
    return json([]); // nenhuma regra existente
  }
  if (u.includes('/rest/v1/bank_connections') || u.includes('/rest/v1/accounts')) {
    return json([]);
  }
  return json([]);
};

const { ensureFullCategoryTaxonomy, syncCategorizationRules } = await import('../api/_lib/db-persistence.js');
const { VALID_CATEGORIES, GLOBAL_SYSTEM_RULES } = await import('../api/_lib/categorizer.js');
const sync = await import('../api/_lib/openfinance-sync.js');

test('seed relacional: conta nova recebe a taxonomia COMPLETA em public.categories', async () => {
  calls.length = 0;
  const map = await ensureFullCategoryTaxonomy('user-fixture-novo');
  assert.ok(Array.isArray(postedCategories), 'deveria inserir categorias');
  assert.equal(postedCategories.length, VALID_CATEGORIES.size);
  assert.ok(VALID_CATEGORIES.size > 100, 'taxonomia tem mais de 100 categorias');
  const names = new Set(postedCategories.map((c) => c.name));
  for (const expected of ['Salário', 'Supermercado', 'Internet / TV a Cabo', 'Eletrônicos', 'Outros']) {
    assert.ok(names.has(expected), `faltou ${expected}`);
  }
  assert.equal(map.size, VALID_CATEGORIES.size);
  // Segunda chamada: cache por instância — nenhuma consulta nova.
  const fetchCount = calls.length;
  await ensureFullCategoryTaxonomy('user-fixture-novo');
  assert.equal(calls.length, fetchCount, 'seed repetiu consultas dentro do TTL');
});

test('regras: origin system × user e priority original sobrevivem à projeção relacional', async () => {
  postedRules = null;
  const userRule = { id: 'usr-1', pattern: 'PADARIA DO BAIRRO', cat: 'Padaria', priority: 7 };
  await syncCategorizationRules('user-fixture-novo', [...GLOBAL_SYSTEM_RULES, userRule]);
  assert.ok(Array.isArray(postedRules));
  const byKeyword = new Map(postedRules.map((r) => [r.keyword, r]));
  const sendas = byKeyword.get('SENDAS DISTRIBUIDORA');
  assert.equal(sendas.origin, 'system');
  assert.equal(sendas.priority, 9001);
  const linq = byKeyword.get('LINQ TELECOMUNICACOES');
  assert.equal(linq.origin, 'system');
  assert.equal(linq.priority, 9002);
  const mine = byKeyword.get('PADARIA DO BAIRRO');
  assert.equal(mine.origin, 'user');
  assert.equal(mine.priority, 7);
});

test('migração da coluna origin está versionada e o backfill cobre as globais', () => {
  const sql = read('supabase/migrations/20261227_rules_origin.sql');
  assert.match(sql, /add column if not exists origin/);
  assert.match(sql, /SENDAS DISTRIBUIDORA/);
  const rollback = read('supabase/migrations/20261227_rules_origin.rollback.sql');
  assert.match(rollback, /drop column if exists origin/);
});

test('conta vazia: descoberta com cache negativo não repete as 2 consultas a cada GET', async () => {
  sync.__resetEmptyDiscoveryCacheForTests();
  calls.length = 0;
  const first = await sync.discoverActiveItemIds('user-fixture-vazio', { accounts: [], transactions: [] }, { useEmptyCache: true });
  assert.deepEqual(first, []);
  const afterFirst = calls.length;
  assert.ok(afterFirst >= 2, 'primeira descoberta consulta bank_connections + accounts');
  const second = await sync.discoverActiveItemIds('user-fixture-vazio', { accounts: [], transactions: [] }, { useEmptyCache: true });
  assert.deepEqual(second, []);
  assert.equal(calls.length, afterFirst, 'segunda descoberta deveria vir do cache');
  // Sem a opção (sync explícito/integrações), sempre descobre ao vivo.
  await sync.discoverActiveItemIds('user-fixture-vazio', { accounts: [], transactions: [] });
  assert.ok(calls.length > afterFirst, 'descoberta sem cache deveria consultar de novo');
  // store.js só usa o cache fora do sync explícito
  const store = read('api/store.js');
  assert.match(store, /useEmptyCache: req\.query\?\.sync !== 'true'/);
});

test('handler legado de auth removido do fiflow-data.js; auth vive no fiflow-auth.js', () => {
  const data = read('assets/js/fiflow-data.js');
  assert.ok(!data.includes('hydrateAuthPages'), 'hydrateAuthPages ainda existe');
  assert.ok(!data.includes('Acessar Conta Local Sincronizada'), 'botão local legado ainda existe');
  assert.ok(!data.includes("fetch('/api/auth/register'"), 'register posicional legado ainda existe');
  for (const page of ['signin.html', 'signup.html']) {
    const html = read(page);
    assert.ok(html.includes('fiflow-auth.js'), `${page} deveria carregar fiflow-auth.js`);
    assert.ok(!html.includes('fiflow-data.js'), `${page} não deveria carregar fiflow-data.js`);
  }
  const auth = read('assets/js/fiflow-auth.js');
  assert.match(auth, /data-toggle-password/);
});

test('.gitignore do app ignora a saída de build public/', () => {
  const gi = read('.gitignore');
  assert.match(gi, /\/public\//);
});

test('AGENTS.md descreve páginas e rotas reais (sem o mapa do template)', () => {
  const agents = fs.readFileSync(path.join(root, '..', '..', 'AGENTS.md'), 'utf8');
  for (const page of ['transaction.html', 'my-wallet.html', 'bills.html', 'budgets.html', 'categories.html', 'integrations.html']) {
    assert.ok(agents.includes(page), `AGENTS.md sem ${page}`);
  }
  for (const route of ['catalog.js', 'oaas.js', 'webhooks.js', 'sync.js']) {
    assert.ok(agents.includes(route), `AGENTS.md sem rota ${route}`);
  }
  assert.ok(!agents.includes('`calender.html` (`Calendário`)'), 'mapa antigo do template ainda presente');
});
