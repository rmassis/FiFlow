// Resíduo 3 do Copiloto IA: Recorrências continuava exibindo HTTP 500 mesmo
// após o PR #14, embora o handler já degrade qualquer exceção interna para
// 200. Logo a falha estava fora do try do handler (import estático da rota
// ou plataforma derrubando a função travada). Estes testes cobrem a BORDA
// (api/ai.js), que os testes anteriores não importavam: qualquer falha de
// import, do handler ou por timeout vira 200 degradado, nunca HTTP 500.
import test from 'node:test';
import assert from 'node:assert/strict';

// Ambiente sintético ANTES de importar a rota (supabase.js lê env no load).
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy-service';
process.env.SUPABASE_ANON_KEY = 'dummy-anon';
process.env.OPENAI_API_KEY = 'dummy-openai';

let hangAuth = false;
// Parcial Fase 1 (24/12/2026): provedor com chave inválida (502), endpoints
// auxiliares (config/entitlements) falhando e quota de IA esgotada não podem
// bloquear o resumo nativo de Recorrências.
let failAuxiliary = false;
let llmCalls = 0;
let auxCalls = 0;
let storeWrites = 0;

function makeStore() {
  const tx = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 10));
    const p = d.toISOString().slice(0, 7);
    tx.push({ id: `n${i}`, accountId: 'acc1', date: `${p}-10`, period: p, description: 'NETFLIX.COM', cat: 'Assinaturas Digitais', amount: -39.9, status: 'efetivado' });
  }
  return {
    accounts: [{ id: 'acc1', name: 'Conta', type: 'checking', initialBalance: 1000 }],
    transactions: tx,
    userRules: [], budgets: {}, savingsGoals: [], installmentGroups: [],
    subscription: { plan: 'pro', status: 'active' }, plan: 'pro'
  };
}
const store = makeStore();
const jsonRes = (body, ok = true, status = 200) => ({ ok, status, json: async () => body, text: async () => JSON.stringify(body) });

global.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.includes('/auth/v1/user')) {
    if (hangAuth) return new Promise(() => {}); // nunca resolve: simula travamento
    return jsonRes({ id: 'user-1', email: 't@t.com', user_metadata: { full_name: 'Teste Silva' } });
  }
  if (u.includes('api.openai.com')) {
    llmCalls += 1;
    return jsonRes({ error: { message: 'chave inválida (sintético)' } }, false, 502);
  }
  if (u.includes('system_configurations') || u.includes('plan_access_grants') || u.includes('user_subscriptions')) {
    if (failAuxiliary) {
      auxCalls += 1;
      throw new Error('endpoint auxiliar indisponível (sintético)');
    }
    return jsonRes([]);
  }
  if (u.includes('fiflow_stores')) {
    const method = opts.method || 'GET';
    if (u.includes('select=id')) return jsonRes([{ id: 1 }]);
    if (method === 'PATCH' || method === 'POST') {
      storeWrites += 1;
      return jsonRes([]);
    }
    return jsonRes([{ data: JSON.parse(JSON.stringify(store)) }]);
  }
  throw new Error(`fetch não mockado: ${u}`);
};

const route = await import('../api/ai.js');
const handler = route.default;
const { dispatchAiRoute } = route;

function mockRes() {
  const calls = { status: null, payload: null, jsonCount: 0, ended: false };
  const res = {
    setHeader() {},
    status(c) { calls.status = c; return this; },
    json(p) { calls.payload = p; calls.jsonCount += 1; return this; },
    end() { calls.ended = true; return this; }
  };
  return { res, calls };
}

function recurringReq() {
  return {
    method: 'POST',
    url: '/api/ai?action=assistant',
    query: { action: 'assistant' },
    headers: { authorization: 'Bearer dummy-jwt', host: 'app.fiflow.com.br' },
    body: {
      message: 'Quais são minhas assinaturas e parcelamentos ativos?',
      history: [], activeFilters: {}, mode: 'analytical',
      model: 'cloud:gpt-4o-mini'
    }
  };
}

test('rota completa (rewrite -> api/ai.js -> handler): Recorrências responde 200 pelo motor nativo', async () => {
  const { res, calls } = mockRes();
  await handler(recurringReq(), res);
  assert.equal(calls.status, 200);
  assert.equal(calls.payload.engineMode, 'native-agent');
  assert.match(calls.payload.reply, /NETFLIX\.COM/);
  assert.equal(calls.payload.degraded, undefined);
});

test('falha de import do handler vira 200 degradado com mensagem útil, nunca 500', async () => {
  const { res, calls } = mockRes();
  await dispatchAiRoute(recurringReq(), res, {
    assistant: async () => { throw new Error("Cannot find module './_lib/ai-tools.js' (sintético)"); },
    config: async () => { throw new Error('não deveria importar config'); }
  });
  assert.equal(calls.status, 200);
  assert.equal(calls.payload.degraded, true);
  assert.equal(calls.payload.errorCode, 'AI_ROUTE_IMPORT_FAILED');
  assert.match(calls.payload.reply, /assinaturas e parcelamentos/);
  assert.match(calls.payload.reply, /Assinaturas e recorrências/);
  assert.doesNotMatch(calls.payload.reply, /HTTP 500/);
});

test('exceção escapando do handler vira 200 degradado', async () => {
  const { res, calls } = mockRes();
  await dispatchAiRoute(recurringReq(), res, {
    assistant: async () => ({ default: async () => { throw new Error('boom sintético'); } }),
    config: async () => ({ default: async () => {} })
  });
  assert.equal(calls.status, 200);
  assert.equal(calls.payload.degraded, true);
  assert.equal(calls.payload.errorCode, 'AI_ROUTE_HANDLER_FAILED');
});

test('handler travado (auth sem resposta) degrada no deadline da rota, sem esperar a plataforma', async () => {
  process.env.FIFLOW_AI_ROUTE_DEADLINE_MS = '60';
  hangAuth = true;
  try {
    const { res, calls } = mockRes();
    const started = Date.now();
    await handler(recurringReq(), res);
    assert.ok(Date.now() - started < 5000, 'deve responder no deadline, não travar');
    assert.equal(calls.status, 200);
    assert.equal(calls.payload.degraded, true);
    assert.equal(calls.payload.errorCode, 'AI_ROUTE_TIMEOUT');
    assert.equal(calls.jsonCount, 1);
  } finally {
    hangAuth = false;
    delete process.env.FIFLOW_AI_ROUTE_DEADLINE_MS;
  }
});

test('GET de capacidades com falha de import responde 200 degradado mantendo modelo analítico', async () => {
  const { res, calls } = mockRes();
  const req = {
    method: 'GET',
    url: '/api/ai?action=assistant',
    query: { action: 'assistant' },
    headers: { authorization: 'Bearer dummy-jwt', host: 'app.fiflow.com.br' }
  };
  await dispatchAiRoute(req, res, {
    assistant: async () => { throw new Error('import quebrado (sintético)'); },
    config: async () => ({ default: async () => {} })
  });
  assert.equal(calls.status, 200);
  assert.equal(calls.payload.degraded, true);
  assert.equal(calls.payload.defaultModel, 'fiflow-analytical');
});

test('OPTIONS responde na borda sem importar handler', async () => {
  const { res, calls } = mockRes();
  const req = { method: 'OPTIONS', url: '/api/ai?action=assistant', query: { action: 'assistant' }, headers: {} };
  await dispatchAiRoute(req, res, {
    assistant: async () => { throw new Error('não deveria importar'); },
    config: async () => { throw new Error('não deveria importar'); }
  });
  assert.equal(calls.status, 200);
  assert.equal(calls.ended, true);
});

test('ai-config com falha de import cai para motor local (200), como no catch original', async () => {
  const { res, calls } = mockRes();
  const req = {
    method: 'POST',
    url: '/api/ai?action=config',
    query: { action: 'config' },
    headers: { authorization: 'Bearer dummy-jwt', host: 'app.fiflow.com.br' },
    body: { userPrompt: 'oi' }
  };
  await dispatchAiRoute(req, res, {
    assistant: async () => ({ default: async () => {} }),
    config: async () => { throw new Error('import quebrado (sintético)'); }
  });
  assert.equal(calls.status, 200);
  assert.equal(calls.payload.useLocalEngine, true);
  assert.equal(calls.payload.degraded, true);
});

test('parcial Fase 1: Recorrências entrega resumo nativo com provedor 502, auxiliares falhando e quota esgotada', async () => {
  failAuxiliary = true;
  llmCalls = 0;
  auxCalls = 0;
  storeWrites = 0;
  const ym = new Date().toISOString().slice(0, 7);
  store.usage = { [ym]: { aiManagedRequestsCount: 99999, aiByokRequestsCount: 0, ofxImportedCount: 0 } };
  try {
    const { res, calls } = mockRes();
    await handler(recurringReq(), res);
    assert.equal(calls.status, 200);
    assert.equal(calls.payload.engineMode, 'native-agent');
    assert.equal(calls.payload.degraded, undefined, 'resumo nativo não é resposta degradada');
    assert.equal(llmCalls, 0, 'provedor externo não é chamado para Recorrências');
    assert.equal(auxCalls, 0, 'config/entitlements não são consultados no caminho nativo');
    assert.equal(storeWrites, 0, 'resumo nativo não grava o store');
    assert.match(calls.payload.reply, /despesas recorrentes/);
    assert.match(calls.payload.reply, /NETFLIX\.COM/);
    assert.match(calls.payload.reply, /Total mensal estimado/);
    assert.match(calls.payload.reply, /\/ano/);
    assert.match(calls.payload.reply, /Próximas cobranças estimadas/);
    const m = calls.payload.reply.match(/próxima cobrança estimada em \*\*(\d{2})\/(\d{2})\/(\d{4})\*\*/);
    assert.ok(m, 'deve exibir próxima cobrança estimada');
    const next = new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1])));
    const today = new Date(); today.setUTCHours(0, 0, 0, 0);
    assert.ok(next > today, 'próxima cobrança deve ser futura');
  } finally {
    failAuxiliary = false;
    delete store.usage;
  }
});
