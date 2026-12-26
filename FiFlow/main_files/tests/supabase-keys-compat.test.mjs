// Regressão: compatibilidade com a rotação de chaves do Supabase.
// Chaves novas (sb_secret_…/sb_publishable_…) não são JWTs e vão só no
// header apikey; Authorization fica para JWT legado ou token do usuário.
// Todos os valores abaixo são fictícios — nenhuma chave real neste arquivo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const SECRET_NEW = 'sb_' + 'secret_' + 'fake-para-teste';
const PUBLISHABLE_NEW = 'sb_' + 'publishable_' + 'fake-para-teste';
const LEGACY_SERVICE_JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.assinatura-fake';
const LEGACY_ANON_JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.assinatura-fake';
const USER_JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLWZha2UifQ.assinatura-fake';

const mod = await import('../api/_lib/supabase.js');
const { resolveSupabaseKeys, isLegacySupabaseJwtKey, supabaseApiKeyHeaders, supabaseRequestHeaders } = mod;

test('env: nomes novos têm precedência sobre os legados', () => {
  const keys = resolveSupabaseKeys({
    SUPABASE_SECRET_KEY: SECRET_NEW,
    SUPABASE_SERVICE_ROLE_KEY: LEGACY_SERVICE_JWT,
    SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE_NEW,
    SUPABASE_ANON_KEY: LEGACY_ANON_JWT
  });
  assert.equal(keys.serviceKey, SECRET_NEW);
  assert.equal(keys.anonKey, PUBLISHABLE_NEW);
});

test('env: fallback legado quando os nomes novos não existem (estado atual)', () => {
  const keys = resolveSupabaseKeys({
    SUPABASE_SERVICE_ROLE_KEY: LEGACY_SERVICE_JWT,
    SUPABASE_ANON_KEY: LEGACY_ANON_JWT
  });
  assert.equal(keys.serviceKey, LEGACY_SERVICE_JWT);
  assert.equal(keys.anonKey, LEGACY_ANON_JWT);
});

test('env: vazio/espaço não vence o fallback; ausência total devolve vazio', () => {
  const keys = resolveSupabaseKeys({
    SUPABASE_SECRET_KEY: '   ',
    SUPABASE_SERVICE_ROLE_KEY: `  ${LEGACY_SERVICE_JWT}  `,
    SUPABASE_PUBLISHABLE_KEY: ''
  });
  assert.equal(keys.serviceKey, LEGACY_SERVICE_JWT);
  assert.equal(keys.anonKey, '');
  assert.deepEqual(resolveSupabaseKeys({}), { serviceKey: '', anonKey: '' });
});

test('headers: secret nova vai só em apikey, sem Authorization', () => {
  const headers = supabaseApiKeyHeaders(SECRET_NEW);
  assert.deepEqual(headers, { apikey: SECRET_NEW });
  assert.ok(!('Authorization' in headers));
});

test('headers: publishable nova vai só em apikey, sem Authorization', () => {
  assert.deepEqual(supabaseApiKeyHeaders(PUBLISHABLE_NEW), { apikey: PUBLISHABLE_NEW });
});

test('headers: service_role legada (JWT) mantém apikey + Authorization como hoje', () => {
  assert.deepEqual(supabaseApiKeyHeaders(LEGACY_SERVICE_JWT), {
    apikey: LEGACY_SERVICE_JWT,
    Authorization: `Bearer ${LEGACY_SERVICE_JWT}`
  });
});

test('headers: publishable + token do usuário = apikey nova + Bearer do usuário', () => {
  assert.deepEqual(supabaseApiKeyHeaders(PUBLISHABLE_NEW, USER_JWT), {
    apikey: PUBLISHABLE_NEW,
    Authorization: `Bearer ${USER_JWT}`
  });
});

test('headers: anon legada + token do usuário = Authorization é do usuário, não da anon', () => {
  assert.deepEqual(supabaseApiKeyHeaders(LEGACY_ANON_JWT, USER_JWT), {
    apikey: LEGACY_ANON_JWT,
    Authorization: `Bearer ${USER_JWT}`
  });
});

test('headers: chave nova nunca é enviada como Bearer, nem se vier como "token"', () => {
  assert.deepEqual(supabaseApiKeyHeaders(PUBLISHABLE_NEW, SECRET_NEW), { apikey: PUBLISHABLE_NEW });
  assert.deepEqual(supabaseApiKeyHeaders(SECRET_NEW, PUBLISHABLE_NEW), { apikey: SECRET_NEW });
});

test('headers: extra do chamador não recoloca chave em Authorization nem troca apikey', () => {
  const headers = supabaseRequestHeaders(SECRET_NEW, {
    Prefer: 'return=representation',
    authorization: `Bearer ${SECRET_NEW}`,
    ApiKey: 'outra-coisa'
  });
  assert.equal(headers.apikey, SECRET_NEW);
  assert.ok(!('Authorization' in headers));
  assert.ok(!('authorization' in headers));
  assert.ok(!('ApiKey' in headers));
  assert.equal(headers.Prefer, 'return=representation');
  assert.equal(headers['Content-Type'], 'application/json');
});

test('isLegacySupabaseJwtKey distingue JWT legado de chave nova e de lixo', () => {
  assert.equal(isLegacySupabaseJwtKey(LEGACY_SERVICE_JWT), true);
  assert.equal(isLegacySupabaseJwtKey(SECRET_NEW), false);
  assert.equal(isLegacySupabaseJwtKey(PUBLISHABLE_NEW), false);
  assert.equal(isLegacySupabaseJwtKey('dummy-service'), false);
  assert.equal(isLegacySupabaseJwtKey(''), false);
  assert.equal(isLegacySupabaseJwtKey(undefined), false);
});

// Integração com fetch mockado: o módulo lê o env na importação, então cada
// cenário importa uma cópia nova (query string) com o env do cenário.
async function importWithEnv(env, tag) {
  const names = ['SUPABASE_SECRET_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_ANON_KEY', 'SUPABASE_URL'];
  const saved = Object.fromEntries(names.map((n) => [n, process.env[n]]));
  for (const n of names) delete process.env[n];
  Object.assign(process.env, { SUPABASE_URL: 'https://example.supabase.co' }, env);
  try {
    return await import(`../api/_lib/supabase.js?cenario=${tag}`);
  } finally {
    for (const n of names) {
      if (saved[n] === undefined) delete process.env[n];
      else process.env[n] = saved[n];
    }
  }
}

async function captureFetch(fn) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), headers: options.headers || {} });
    return { ok: true, status: 200, json: async () => [], text: async () => '' };
  };
  try {
    await fn();
  } finally {
    globalThis.fetch = original;
  }
  return calls;
}

test('REST + Auth Admin com secret nova: só apikey, nunca Bearer da chave', async () => {
  const m = await importWithEnv({ SUPABASE_SECRET_KEY: SECRET_NEW }, 'secret-nova');
  assert.equal(m.SERVICE_KEY, SECRET_NEW);
  const calls = await captureFetch(async () => {
    await m.supabaseRequest('/fiflow_stores?select=data');
    await m.supabaseAdminAuthRequest('/admin/users?page=1&per_page=1');
  });
  assert.equal(calls.length, 2);
  assert.match(calls[0].url, /\/rest\/v1\/fiflow_stores/);
  assert.match(calls[1].url, /\/auth\/v1\/admin\/users/);
  for (const call of calls) {
    assert.equal(call.headers.apikey, SECRET_NEW);
    assert.ok(!('Authorization' in call.headers), `Authorization não deveria existir: ${call.url}`);
  }
});

test('REST + Auth Admin com service_role legada: comportamento atual preservado', async () => {
  const m = await importWithEnv({ SUPABASE_SERVICE_ROLE_KEY: LEGACY_SERVICE_JWT }, 'legado');
  const calls = await captureFetch(async () => {
    await m.supabaseRequest('/fiflow_stores?select=data');
    await m.supabaseAdminAuthRequest('/admin/users?page=1&per_page=1');
  });
  for (const call of calls) {
    assert.equal(call.headers.apikey, LEGACY_SERVICE_JWT);
    assert.equal(call.headers.Authorization, `Bearer ${LEGACY_SERVICE_JWT}`);
  }
});

test('sem chave de serviço: erro cita os dois nomes de env, sem valor algum', async () => {
  const m = await importWithEnv({}, 'sem-chave');
  await assert.rejects(() => m.supabaseRequest('/fiflow_stores?select=data'), (err) => {
    assert.match(err.message, /SUPABASE_SECRET_KEY/);
    assert.match(err.message, /SUPABASE_SERVICE_ROLE_KEY/);
    assert.ok(!err.message.includes('sb_'));
    assert.ok(!err.message.includes('eyJ'));
    return true;
  });
  await assert.rejects(() => m.supabaseAdminAuthRequest('/admin/users'), /SUPABASE_SECRET_KEY ou SUPABASE_SERVICE_ROLE_KEY/);
});

test('fonte: backend não monta mais Bearer com a chave de serviço nem embute chave nova', () => {
  const src = readFileSync(new URL('../api/_lib/supabase.js', import.meta.url), 'utf8');
  assert.ok(!src.includes('Bearer ${SERVICE_KEY}'));
  assert.ok(!src.includes('Bearer ${ANON_KEY}'));
  assert.ok(!/sb_(secret|publishable)_[A-Za-z0-9]/.test(src), 'nenhum valor de chave nova no código');
  assert.match(src, /SUPABASE_SECRET_KEY/);
  assert.match(src, /SUPABASE_PUBLISHABLE_KEY/);
  assert.match(src, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(src, /SUPABASE_ANON_KEY/);
});
