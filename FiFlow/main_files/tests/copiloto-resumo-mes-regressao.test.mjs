// Regressão (26/12/2026): "resumo do mês" falhava em tela com
// "Não consegui consultar o Copiloto agora... selecione o modelo FiFlow
// Analítico" — sem existir seletor (Copiloto único agente). Causas: leitura
// determinística forçava bypass do cache + clone profundo da store a cada
// pergunta (rota travava e caía na mensagem degradada) e o GET de
// capacidades fazia o front adotar model cloud como padrão.
// Este teste cobre a pergunta exata ponta a ponta (api/ai.js -> handler)
// com store fake e IA externa lenta/indisponível: o resumo tem de sair do
// motor local, rápido, sem chamar o provedor externo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy-service';
process.env.SUPABASE_ANON_KEY = 'dummy-anon';
process.env.OPENAI_API_KEY = 'dummy-openai'; // provedor "pronto": não pode virar padrão

const period = new Date().toISOString().slice(0, 7);
const store = {
  accounts: [{ id: 'acc1', name: 'Conta', bank: 'Banco', type: 'checking', initialBalance: 1000 }],
  transactions: [
    { id: 't1', accountId: 'acc1', date: `${period}-05`, period, description: 'SALARIO', cat: 'Salário', amount: 8000, status: 'efetivado' },
    { id: 't2', accountId: 'acc1', date: `${period}-06`, period, description: 'Mercado', cat: 'Supermercado', amount: -200, status: 'efetivado' },
    { id: 't3', accountId: 'acc1', date: `${period}-07`, period, description: 'HOSTINGER.COM', cat: 'Assinaturas Digitais', amount: -62.31, status: 'efetivado' }
  ],
  contasPagar: [], userRules: [], userCategories: [], budgets: {}, savingsGoals: [],
  copilotActions: [], copilotAudit: [],
  subscription: { plan: 'pro', status: 'active' }, plan: 'pro'
};

let llmCalls = 0;
let storeGets = 0;
let storeMode = 'ok'; // 'ok' | 'hang'
const jsonRes = (body, ok = true, status = 200) => ({ ok, status, json: async () => body, text: async () => JSON.stringify(body) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

global.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.includes('/auth/v1/user')) {
    const token = String(opts.headers?.Authorization || opts.headers?.authorization || '').replace(/^Bearer\s+/i, '');
    return jsonRes({ id: token === 'tok2' ? 'user-2' : 'user-1', email: 't@t.com', user_metadata: { full_name: 'Teste Silva' } });
  }
  if (u.includes('api.openai.com')) {
    llmCalls += 1;
    await sleep(3000); // IA externa lenta...
    return jsonRes({ error: { message: 'indisponível (sintético)' } }, false, 502); // ...e indisponível
  }
  if (u.includes('fiflow_stores?user_id=eq.')) {
    storeGets += 1;
    if (storeMode === 'hang') {
      // Store travada: só o abort do timeout curto destrava (como no fetch real).
      return new Promise((_, reject) => {
        const signal = opts.signal;
        if (!signal) return; // sem timeout, travaria até o deadline da rota
        if (signal.aborted) reject(signal.reason || new Error('AbortError'));
        else signal.addEventListener('abort', () => reject(signal.reason || new Error('AbortError')), { once: true });
      });
    }
    return jsonRes([{ data: JSON.parse(JSON.stringify(store)) }]);
  }
  if (u.includes('fiflow_stores')) return jsonRes([{ data: JSON.parse(JSON.stringify(store)) }]);
  return jsonRes([]); // system_configurations, entitlements, stats etc.
};

const route = await import('../api/ai.js');
const handler = route.default;
const { dispatchAiRoute } = route;

function mockRes() {
  const calls = { status: null, payload: null };
  const res = {
    setHeader() {},
    status(c) { calls.status = c; return this; },
    json(p) { calls.payload = p; return this; },
    end() { return this; }
  };
  return { res, calls };
}

function resumoReq(token = 'tok1') {
  return {
    method: 'POST',
    url: '/api/ai?action=assistant',
    query: { action: 'assistant' },
    headers: { authorization: `Bearer ${token}`, host: 'app.fiflow.com.br' },
    // model cloud como uma sessão antiga do front ainda mandaria
    body: { message: 'resumo do mês', history: [], activeFilters: {}, mode: 'agent', model: 'cloud:gpt-4o-mini' }
  };
}

test('resumo do mês (pergunta exata) responde pelo motor local, sem IA externa lenta/indisponível', async (t) => {
  llmCalls = 0; storeGets = 0;
  const started = Date.now();
  const { res, calls } = mockRes();
  await handler(resumoReq(), res);
  const elapsed = Date.now() - started;
  t.diagnostic(`latência resumo do mês ponta a ponta: ${elapsed}ms`);
  assert.equal(calls.status, 200);
  assert.equal(calls.payload.degraded, undefined, 'resumo local não é resposta degradada');
  assert.equal(calls.payload.engineMode, 'native-agent');
  assert.equal(calls.payload.activeModel, 'fiflow-analytical');
  assert.match(calls.payload.reply, new RegExp(`Resumo de \\*\\*${period}\\*\\*`));
  assert.match(calls.payload.reply, /Entrou/);
  assert.match(calls.payload.reply, /Sobrou/);
  assert.deepEqual(calls.payload.copilotData, { period, income: 8000, expense: 262.31, net: 7737.69 });
  assert.equal(llmCalls, 0, 'IA externa não é consultada para leitura conhecida');
  assert.ok(elapsed < 1500, `resumo determinístico deve ser rápido (foi ${elapsed}ms)`);
});

test('segundo resumo do mês usa o cache da store (sem force a cada pergunta)', async () => {
  const before = storeGets;
  const { res, calls } = mockRes();
  await handler(resumoReq(), res);
  assert.equal(calls.status, 200);
  assert.match(calls.payload.reply, /Resumo de/);
  assert.equal(storeGets, before, 'leitura não força bypass do cache de 6s');
  assert.equal(llmCalls, 0);
});

test('GET de capacidades: defaultModel é sempre o motor local, mesmo com provedor pronto', async () => {
  const { res, calls } = mockRes();
  await handler({
    method: 'GET', url: '/api/ai?action=assistant', query: { action: 'assistant' },
    headers: { authorization: 'Bearer tok1', host: 'app.fiflow.com.br' }
  }, res);
  assert.equal(calls.status, 200);
  assert.equal(calls.payload.defaultModel, 'fiflow-analytical');
  assert.equal(calls.payload.engineMode, 'native-agent');
});

test('store travada após cache vencido: timeout curto + fallback para a cópia em cache', async (t) => {
  process.env.FIFLOW_USER_STORE_TTL_MS = '60';
  process.env.FIFLOW_COPILOT_READ_STORE_TIMEOUT_MS = '150';
  try {
    const prime = mockRes();
    await handler(resumoReq('tok2'), prime.res); // popula o cache de user-2
    assert.match(prime.calls.payload.reply, /Resumo de/);
    await sleep(90); // cache vence
    storeMode = 'hang';
    const started = Date.now();
    const { res, calls } = mockRes();
    await handler(resumoReq('tok2'), res);
    const elapsed = Date.now() - started;
    t.diagnostic(`latência resumo com store travada (stale fallback): ${elapsed}ms`);
    assert.equal(calls.status, 200);
    assert.equal(calls.payload.degraded, undefined, 'fallback stale entrega o resumo, não erro');
    assert.match(calls.payload.reply, /Resumo de/);
    assert.ok(elapsed < 2000, `timeout curto deve destravar rápido (foi ${elapsed}ms)`);
  } finally {
    storeMode = 'ok';
    delete process.env.FIFLOW_USER_STORE_TTL_MS;
    delete process.env.FIFLOW_COPILOT_READ_STORE_TIMEOUT_MS;
  }
});

test('borda degradada do resumo não manda selecionar modelo inexistente', async () => {
  const { res, calls } = mockRes();
  await dispatchAiRoute(resumoReq(), res, {
    assistant: async () => { throw new Error('import quebrado (sintético)'); },
    config: async () => { throw new Error('não deveria importar config'); }
  });
  assert.equal(calls.status, 200);
  assert.equal(calls.payload.degraded, true);
  assert.match(calls.payload.reply, /resumo do mês/);
  assert.doesNotMatch(calls.payload.reply, /selecione o modelo/i);
});

test('nenhuma string "selecione o modelo" resta em api/ nem no chat do Copiloto', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (entry.name.endsWith('.js')) files.push(p);
    }
  };
  walk(join(root, 'api'));
  files.push(join(root, 'assets/js/fiflow-ai-chat.js'));
  assert.ok(files.length > 10, 'varredura deve cobrir a API inteira');
  for (const file of files) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /selecione o modelo/i, file);
  }
  const chat = readFileSync(join(root, 'assets/js/fiflow-ai-chat.js'), 'utf8');
  assert.ok(!chat.includes('selectedModel = data.defaultModel'), 'front não adota defaultModel cloud');
});
