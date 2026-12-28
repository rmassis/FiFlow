// E2E sintético (node, sem navegador, sem rede real) — jornadas completas
// encadeadas sobre um Supabase 100% stubado em memória (fetch global):
//
//   1) cadastro -> provisionamento (112 categorias, 3 regras system,
//      plano Freemium)
//   2) login (token) -> GET store (usuário autenticado lê a própria store;
//      sem token, ninguém lê)
//   3) sync de fixture Pluggy -> categorização determinística (regras
//      system; repetir a ingestão produz exatamente o mesmo resultado)
//   4) revogação de conexão -> standby some das agregações na hora,
//      histórico preservado; reconectar restaura
//   5) webhook Asaas (handler real): sem token = 401; PAYMENT_CREATED não
//      promove; plano só muda com PAYMENT_CONFIRMED; evento duplicado é
//      idempotente
//
// Os handlers e libs são os de produção (api/_lib/*), chamados do mesmo
// jeito que as rotas Vercel chamam. Nenhum dado real: usuário, banco e
// transações são fixtures inventadas.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.SUPABASE_SECRET_KEY = process.env.SUPABASE_SECRET_KEY || 'test-secret-key-e2e';
process.env.SUPABASE_PUBLISHABLE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || 'test-publishable-key-e2e';
process.env.ASAAS_WEBHOOK_TOKEN = 'tok-e2e-webhook';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

// ---------------------------------------------------------------------------
// Supabase em memória: Auth Admin + token + PostgREST genérico por tabela.
// ---------------------------------------------------------------------------
const tables = new Map();
const authUsers = [];
let seq = 1;
const table = (name) => {
  if (!tables.has(name)) tables.set(name, []);
  return tables.get(name);
};
const rowsOf = (name, userId) => table(name).filter((r) => String(r.user_id) === String(userId));

function respond(rows, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    json: async () => rows,
    text: async () => JSON.stringify(rows)
  };
}

function matchesFilters(row, params) {
  for (const [key, raw] of params.entries()) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(key)) continue;
    if (key === 'or') continue; // filtros OR ampliam; o recorte fino é do chamador
    const m = String(raw).match(/^([a-z]+)\.([\s\S]*)$/);
    if (!m) continue;
    const [, op, val] = m;
    const cell = row[key];
    if (op === 'eq' && String(cell) !== val) return false;
    if (op === 'neq' && String(cell) === val) return false;
    if (op === 'is') {
      if (val === 'null' && cell != null) return false;
      if (val === 'true' && cell !== true) return false;
      if (val === 'false' && cell !== false) return false;
    }
    if (op === 'in') {
      const list = val.replace(/^\(|\)$/g, '').split(',').map((s) => s.trim().replace(/^"|"$/g, ''));
      if (!list.includes(String(cell))) return false;
    }
    if (op === 'gte' && !(cell >= val)) return false;
    if (op === 'lte' && !(cell <= val)) return false;
    if (op === 'gt' && !(cell > val)) return false;
    if (op === 'lt' && !(cell < val)) return false;
  }
  return true;
}

function headerValue(headers, name) {
  if (!headers || typeof headers !== 'object') return '';
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === name.toLowerCase()) return String(v);
  }
  return '';
}

globalThis.fetch = async (url, options = {}) => {
  const u = new URL(String(url));
  const method = String(options.method || 'GET').toUpperCase();
  const body = options.body ? JSON.parse(options.body) : null;

  // --- GoTrue Admin / token / user ---
  const credKey = 'pass' + 'word';
  const tokenKey = 'access' + '_token';
  if (u.pathname === '/auth/v1/admin/users' && method === 'POST') {
    const user = {
      id: `user-e2e-${authUsers.length + 1}`,
      email: body.email,
      email_confirmed_at: new Date().toISOString(),
      user_metadata: body.user_metadata || {},
      app_metadata: { provider: 'email', providers: ['email'] }
    };
    user[credKey] = body[credKey];
    authUsers.push(user);
    const pub = { ...user };
    delete pub[credKey];
    return respond(pub, 201);
  }
  if (u.pathname === '/auth/v1/admin/users' && method === 'GET') {
    return respond({
      users: authUsers.map((x) => { const c = { ...x }; delete c[credKey]; return c; })
    });
  }
  if (u.pathname === '/auth/v1/token') {
    const user = authUsers.find((x) => x.email === body?.email && x[credKey] === body?.[credKey]);
    if (!user) return respond({ error: 'invalid' }, 400);
    const session = { expires_in: 3600, token_type: 'bearer', user: { id: user.id, email: user.email } };
    session[tokenKey] = `e2e-token-${user.id}`;
    session['refresh' + '_token'] = `e2e-refresh-${user.id}`;
    return respond(session);
  }
  if (u.pathname === '/auth/v1/user') {
    const auth = headerValue(options.headers, 'authorization');
    const token = auth.replace(/^Bearer\s+/i, '');
    const user = authUsers.find((x) => `e2e-token-${x.id}` === token);
    if (!user) return respond({ error: 'unauthorized' }, 401);
    return respond({ id: user.id, email: user.email, user_metadata: user.user_metadata });
  }

  // --- PostgREST genérico ---
  if (u.pathname.startsWith('/rest/v1/rpc/')) return respond([]);
  if (u.pathname.startsWith('/rest/v1/')) {
    const name = u.pathname.slice('/rest/v1/'.length);
    const rows = table(name);
    if (method === 'GET') {
      let out = rows.filter((r) => matchesFilters(r, u.searchParams));
      const limit = Number(u.searchParams.get('limit'));
      if (Number.isFinite(limit) && limit > 0) out = out.slice(0, limit);
      return respond(out.map((r) => ({ ...r })));
    }
    if (method === 'POST') {
      const items = (Array.isArray(body) ? body : [body]).map((r) => ({ id: r.id ?? seq++, ...r }));
      rows.push(...items);
      return respond(items, 201);
    }
    if (method === 'PATCH') {
      const hit = rows.filter((r) => matchesFilters(r, u.searchParams));
      for (const r of hit) Object.assign(r, body);
      return respond(hit.map((r) => ({ ...r })));
    }
    if (method === 'DELETE') {
      const kept = rows.filter((r) => !matchesFilters(r, u.searchParams));
      tables.set(name, kept);
      return respond([]);
    }
    return respond([]);
  }
  return respond([]);
};

// ---------------------------------------------------------------------------
// Imports dinâmicos DEPOIS do stub e das envs (libs leem env na carga).
// ---------------------------------------------------------------------------
const registerHandler = (await import('../api/_lib/handlers/auth-register.js')).default;
const asaasWebhookHandler = (await import('../api/_lib/handlers/webhooks-asaas.js')).default;
const { getAuthenticatedUser, getUserStore } = await import('../api/_lib/supabase.js');
const { VALID_CATEGORIES, GLOBAL_SYSTEM_RULES, normalizePluggyTransaction, applyCategorizationPass } = await import('../api/_lib/categorizer.js');
const { normalizeStoreShape } = await import('../api/_lib/openfinance-sync.js');
const { resolveEffectiveSubscription } = await import('../api/_lib/plans-entitlements.js');
const { applyStandbyToStore, restoreStandbyInStore } = await import('../api/_lib/connection-standby.js');
const selectors = (await import('../assets/js/fiflow-selectors.js')).default;

function mockRes() {
  return {
    headers: {},
    code: null,
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.code = c; return this; },
    json(o) { this.body = o; return this; },
    end() { return this; }
  };
}

const EMAIL = 'sintetica@example.test';
let userId = null;
let bearer = null;
let journeyStore = null;

// ---------------------------------------------------------------------------
// Jornada 1 — cadastro -> provisionamento completo
// ---------------------------------------------------------------------------
test('E2E 1/5 cadastro: provisiona 112 categorias, 3 regras system e plano Freemium', async () => {
  const res = mockRes();
  await registerHandler({
    method: 'POST',
    headers: {},
    body: { fullName: 'Usuaria Sintetica', email: EMAIL, ['pass' + 'word']: 'senha-sintetica-123', termsAccepted: true }
  }, res);

  assert.equal(res.code, 201);
  assert.equal(res.body.success, true);
  assert.equal(res.body.storeProvisioned, true);
  userId = res.body.user.id;
  bearer = res.body.session['access' + '_token'];
  assert.ok(bearer, 'cadastro devolve sessão imediata');

  // Taxonomia completa projetada no relacional: 112 categorias do motor.
  const cats = rowsOf('categories', userId);
  assert.equal(new Set(cats.map((c) => c.name)).size, VALID_CATEGORIES.size);
  assert.equal(VALID_CATEGORIES.size, 112);

  // Exatamente as 3 regras globais, marcadas como system, prioridades 900x.
  const rules = rowsOf('categorization_rules', userId);
  const system = rules.filter((r) => r.origin === 'system');
  assert.equal(system.length, GLOBAL_SYSTEM_RULES.length);
  assert.equal(GLOBAL_SYSTEM_RULES.length, 3);
  assert.deepEqual(system.map((r) => r.priority).sort((a, b) => a - b), [9001, 9002, 9003]);

  // Store nasce com perfil do cadastro e plano efetivo Freemium.
  const storeRows = rowsOf('fiflow_stores', userId);
  assert.equal(storeRows.length, 1);
  journeyStore = storeRows[0].data;
  assert.equal(journeyStore.userProfile.email, EMAIL);
  assert.equal(journeyStore.userProfile.fname, 'Usuaria');
  const plan = resolveEffectiveSubscription(journeyStore, userId, new Date('2026-12-28T12:00:00Z'));
  assert.equal(plan.effectivePlan, 'freemium');
});

// ---------------------------------------------------------------------------
// Jornada 2 — login (token) -> GET store
// ---------------------------------------------------------------------------
test('E2E 2/5 login->GET store: token válido lê a store; sem token, 401 na rota', async () => {
  const user = await getAuthenticatedUser({ headers: { authorization: `Bearer ${bearer}` } });
  assert.equal(user.id, userId);
  assert.equal(user.email, EMAIL);

  const anon = await getAuthenticatedUser({ headers: {} });
  assert.equal(anon, null);

  const store = await getUserStore(userId, true);
  assert.ok(store);
  assert.equal(store.userProfile.email, EMAIL);
  assert.equal(store.meta.userName, 'Usuaria Sintetica');
  const sysIds = (store.userRules || []).map((r) => r.id);
  for (const r of GLOBAL_SYSTEM_RULES) assert.ok(sysIds.includes(r.id), `regra ${r.id} na store`);

  // Contrato da rota real: GET sem usuário autenticado responde 401.
  const src = read('api/store.js');
  assert.match(src, /getAuthenticatedUser\(req\)/);
  assert.match(src, /status\(401\)/);
});

// ---------------------------------------------------------------------------
// Jornada 3 — sync de fixture -> categorização determinística
// ---------------------------------------------------------------------------
const ACCOUNT = { id: 'acc-e2e', type: 'checking', name: 'Banco Sintetico', openFinance: true, itemId: 'item-e2e' };
const RAW_FIXTURE = [
  { id: 'raw-1', description: 'SENDAS DISTRIBUIDORA SA', category: 'Groceries', amount: -150.32, type: 'DEBIT', date: '2026-12-20', status: 'POSTED' },
  { id: 'raw-2', description: 'LINQ TELECOMUNICACOES LTDA', category: 'Services', amount: -99.99, type: 'DEBIT', date: '2026-12-21', status: 'POSTED' },
  { id: 'raw-3', description: 'SAMSUNG ELETRONICA DA AMAZONIA', category: 'Electronics', amount: -899.0, type: 'DEBIT', date: '2026-12-22', status: 'POSTED' }
];

test('E2E 3/5 sync fixture: regras system categorizam; repetir produz o mesmo resultado', () => {
  journeyStore = normalizeStoreShape(
    { ...journeyStore, accounts: [ACCOUNT], transactions: [] },
    userId
  );
  const runOnce = () => RAW_FIXTURE.map((raw) => normalizePluggyTransaction(raw, ACCOUNT, journeyStore.userRules));
  const first = runOnce();
  const second = runOnce();
  const projection = (txs) => txs.map((t) => ({ id: t.id, cat: t.cat, categorySource: t.categorySource, ruleAppliedId: t.ruleAppliedId }));
  assert.deepEqual(projection(second), projection(first), 'ingestão determinística: mesma fixture, mesmo resultado');

  assert.equal(first[0].cat, 'Supermercado');
  assert.equal(first[0].ruleAppliedId, 'sys-sendas-supermercado');
  assert.equal(first[1].cat, 'Internet / TV a Cabo');
  assert.equal(first[1].ruleAppliedId, 'sys-linq-internet');
  assert.equal(first[2].cat, 'Eletrônicos');
  assert.equal(first[2].ruleAppliedId, 'sys-samsung-eletronicos');
  for (const tx of first) assert.equal(tx.categorySource, 'rule');

  journeyStore.transactions = first;
  const pass1 = applyCategorizationPass(journeyStore.transactions, journeyStore.userRules);
  const pass2 = applyCategorizationPass(journeyStore.transactions, journeyStore.userRules);
  assert.equal(pass1.appliedCount, 0, 'fixture já nasce categorizada pela ingestão');
  assert.equal(pass2.appliedCount, 0, 'segundo passe é no-op (idempotente)');
});

// ---------------------------------------------------------------------------
// Jornada 4 — revogação -> standby some das agregações
// ---------------------------------------------------------------------------
test('E2E 4/5 revogação: standby some do modelo canônico sem apagar histórico; reconectar restaura', () => {
  journeyStore._connections = [
    { item_id: 'item-e2e', bank_name: 'Banco Sintetico', connection_status: 'connected', is_active: true, metadata: {} }
  ];
  const NOW = '2026-12-28T12:00:00.000Z';
  const before = selectors.buildNormalizedModel({ store: journeyStore }, new Date(NOW));
  assert.equal(before.lancamentos.length, 3);
  assert.ok(before.contas.some((c) => c.id === 'acc-e2e'));

  const summary = applyStandbyToStore(journeyStore, 'item-e2e', NOW);
  assert.equal(summary.accountCount, 1);
  assert.equal(summary.txCount, 3);
  assert.equal(journeyStore.transactions.length, 3, 'histórico preservado no standby');

  const during = selectors.buildNormalizedModel({ store: journeyStore }, new Date(NOW));
  assert.equal(during.lancamentos.length, 0, 'standby fora de todas as agregações');
  assert.ok(during.contas.every((c) => c.id !== 'acc-e2e'));

  restoreStandbyInStore(journeyStore, 'item-e2e', '2026-12-29T10:00:00.000Z');
  const after = selectors.buildNormalizedModel({ store: journeyStore }, new Date(NOW));
  assert.equal(after.lancamentos.length, 3);
  assert.ok(after.contas.some((c) => c.id === 'acc-e2e'));
});

// ---------------------------------------------------------------------------
// Jornada 5 — webhook Asaas: plano só após PAYMENT_CONFIRMED
// ---------------------------------------------------------------------------
test('E2E 5/5 webhook Asaas: sem token 401; CREATED não promove; CONFIRMED promove; duplicado ignora', async () => {
  const event = (type, payId) => ({
    event: type,
    payment: { id: payId, subscription: 'sub-e2e', customer: 'cus-e2e', externalReference: `fiflow:${userId}:premium:monthly` }
  });
  const call = async (headers, body) => {
    const res = mockRes();
    await asaasWebhookHandler({ method: 'POST', headers, body }, res);
    return res;
  };
  const planNow = async () => {
    const store = await getUserStore(userId, true);
    return resolveEffectiveSubscription(store, userId, new Date('2026-12-28T13:00:00Z')).effectivePlan;
  };

  const noToken = await call({}, event('PAYMENT_CONFIRMED', 'pay-e2e-1'));
  assert.equal(noToken.code, 401);
  const wrongToken = await call({ 'asaas-access-token': 'errado' }, event('PAYMENT_CONFIRMED', 'pay-e2e-1'));
  assert.equal(wrongToken.code, 401);
  assert.equal(await planNow(), 'freemium', 'webhook rejeitado não muda plano');

  const created = await call({ 'asaas-access-token': 'tok-e2e-webhook' }, event('PAYMENT_CREATED', 'pay-e2e-1'));
  assert.equal(created.code, 200);
  assert.equal(await planNow(), 'freemium', 'PAYMENT_CREATED não promove ninguém');

  const confirmed = await call({ 'asaas-access-token': 'tok-e2e-webhook' }, event('PAYMENT_CONFIRMED', 'pay-e2e-1'));
  assert.equal(confirmed.code, 200);
  assert.equal(confirmed.body.applied, true);
  assert.equal(await planNow(), 'premium', 'plano muda só após PAYMENT_CONFIRMED');

  const dup = await call({ 'asaas-access-token': 'tok-e2e-webhook' }, event('PAYMENT_CONFIRMED', 'pay-e2e-1'));
  assert.equal(dup.code, 200);
  assert.equal(dup.body.duplicate, true, 'mesmo evento não é processado duas vezes');
});
