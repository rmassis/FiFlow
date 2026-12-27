// Copiloto único com GPT-6 Luna (27/12/2026): análise livre usa a chave
// OpenAI já existente no servidor; leitura conhecida continua determinística
// sem chamar provedor; falha do provedor cai para o motor nativo.
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy-service';
process.env.SUPABASE_ANON_KEY = 'dummy-anon';
process.env.OPENAI_API_KEY = 'dummy-openai';
process.env.AI_PROVIDER = 'openai';
// sem AI_MODEL: config antiga gpt-4o-mini no banco deve cair no Luna

let llmCalls = 0;
let llmModel = null;
let llmFails = false;
let llm400Once = false; let llmPayloads = [];
const store = {
  accounts: [{ id: 'acc1', name: 'Conta', type: 'checking', initialBalance: 1000 }],
  transactions: [{ id: 't1', accountId: 'acc1', date: '2026-12-10', period: '2026-12', description: 'SALARIO', cat: 'Salário', amount: 5000, status: 'efetivado' }],
  userRules: [], budgets: {}, savingsGoals: [], installmentGroups: [],
  subscription: { plan: 'pro', status: 'active' }, plan: 'pro'
};
const jsonRes = (body, ok = true, status = 200) => ({ ok, status, json: async () => body, text: async () => JSON.stringify(body) });

global.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.includes('/auth/v1/user')) return jsonRes({ id: 'user-1', email: 't@t.com', user_metadata: { full_name: 'Teste Silva' } });
  if (u.includes('api.openai.com')) {
    llmCalls += 1;
    const payload=JSON.parse(opts.body); llmModel=payload.model; llmPayloads.push(payload);
    if (llm400Once) { llm400Once=false; return jsonRes({error:{code:'unsupported_parameter',param:'temperature'}},false,400); }
    if (llmFails) return jsonRes({ error: { message: 'sintético' } }, false, 401);
    return jsonRes({ choices: [{ message: { content: 'Análise do Luna sobre sua base.' } }] });
  }
  if (u.includes('system_configurations')) {
    // Config antiga no banco não pode vencer o ambiente (gpt-4o-mini aposentando).
    return jsonRes([{ config_key: 'ai_engine', config_value: { provider: 'openai', model: 'gpt-4o-mini', enabled: true } }]);
  }
  if (u.includes('plan_access_grants') || u.includes('user_subscriptions')) return jsonRes([]);
  if (u.includes('fiflow_stores')) {
    const method = opts.method || 'GET';
    if (u.includes('select=id')) return jsonRes([{ id: 1 }]);
    if (method === 'PATCH' || method === 'POST') return jsonRes([]);
    return jsonRes([{ data: JSON.parse(JSON.stringify(store)) }]);
  }
  throw new Error(`fetch não mockado: ${u}`);
};

const route = await import('../api/ai.js');
const handler = route.default;

function mockRes() {
  const calls = { status: null, payload: null };
  const res = { setHeader() {}, status(c) { calls.status = c; return this; }, json(p) { calls.payload = p; return this; }, end() { return this; } };
  return { res, calls };
}
const req = (message) => ({
  method: 'POST', url: '/api/ai?action=assistant', query: { action: 'assistant' },
  headers: { authorization: 'Bearer dummy-jwt', host: 'app.fiflow.com.br' },
  body: { message, history: [], activeFilters: {}, mode: 'agent' }
});

test('análise livre usa GPT-6 Luna da chave existente, sem seletor', async () => {
  llmCalls = 0; llmFails = false; llmPayloads = [];
  const { res, calls } = mockRes();
  await handler(req('O que você acha do meu padrão de vida?'), res);
  assert.equal(llmPayloads[0].reasoning_effort, 'none');
  assert.equal(calls.status, 200);
  assert.equal(llmCalls, 1);
  assert.equal(llmModel, 'gpt-6-luna');
  assert.equal(calls.payload.activeModel, 'cloud:gpt-6-luna');
  assert.match(calls.payload.reply, /Análise do Luna/);
});

test('leitura conhecida continua determinística, sem chamar o provedor', async () => {
  llmCalls = 0;
  const { res, calls } = mockRes();
  await handler(req('resumo do mês'), res);
  assert.equal(calls.status, 200);
  assert.equal(llmCalls, 0);
  assert.equal(calls.payload.engineMode, 'native-agent');
});

test('provedor falhando cai para o motor nativo, sem erro ao usuário', async () => {
  llmFails = true;
  const { res, calls } = mockRes();
  await handler(req('O que você acha do meu padrão de vida?'), res);
  assert.equal(calls.status, 200);
  assert.equal(calls.payload.engineMode, 'native-agent');
  assert.ok(calls.payload.reply.length > 0);
  llmFails = false;
});

test('HTTP 400 temperature: retenta sem parâmetro e usa Luna', async () => {
  llmCalls=0; llmPayloads=[]; llm400Once=true; llmFails=false;
  const {res,calls}=mockRes();
  await handler(req('O que você acha do meu padrão de vida?'),res);
  assert.equal(llmCalls,2);
  assert.equal(llmPayloads[0].temperature,0.3);
  assert.equal('temperature' in llmPayloads[1],false);
  assert.equal(calls.payload.activeModel,'cloud:gpt-6-luna');
});

test('interpretiva padrão de vida/atenção vai ao Luna, não ao ranking', async () => {
  llmCalls = 0; llmFails = false; llmPayloads = [];
  const { res, calls } = mockRes();
  await handler(req('Analise meu padrão de vida e diga onde devo prestar atenção nas minhas categorias e contas'), res);
  assert.equal(llmCalls, 1);
  assert.equal(calls.payload.activeModel, 'cloud:gpt-6-luna');
  assert.doesNotMatch(calls.payload.reply, /Maiores gastos|Sua carteira/);
});

test('resumo longo do mês é determinístico do Painel, sem desviar para carteira', async () => {
  llmCalls = 0; llmFails = false;
  const { res, calls } = mockRes();
  await handler(req('Faça um resumo detalhado do meu mês, incluindo receitas, despesas, contas a pagar, saldo das minhas contas e onde devo prestar atenção'), res);
  assert.equal(llmCalls, 0);
  assert.equal(calls.payload.engineMode, 'native-agent');
  assert.match(calls.payload.reply, /Resumo de/);
  assert.doesNotMatch(calls.payload.reply, /Sua carteira/);
});

test('carteira só com pedido explícito de carteira/saldo das contas', async () => {
  for (const q of ['Qual o saldo das minhas contas?', 'Mostre minha carteira']) {
    llmCalls = 0;
    const { res, calls } = mockRes();
    await handler(req(q), res);
    assert.equal(llmCalls, 0, q);
    assert.match(calls.payload.reply, /Sua carteira/, q);
  }
});

test('percentual em pt-BR com vírgula decimal', async () => {
  const { formatPctBR } = await import('../api/_lib/copilot-agent.js');
  assert.equal(formatPctBR(36.33), '36,3%');
  assert.equal(formatPctBR(-5.26, { signed: true }), '-5,3%');
  assert.equal(formatPctBR(6.82, { signed: true }), '+6,8%');
});
