// Resíduo do Copiloto IA: botão "Recorrências" falhava com HTTP 500 mesmo
// após o timeout do provedor (PR #8). A consulta é determinística e deve
// responder pelo motor nativo, sem depender de provedor externo, com
// próximas cobranças em datas futuras — e nunca degradar para 500 genérico.
import test from 'node:test';
import assert from 'node:assert/strict';

// Ambiente sintético ANTES de importar o handler (supabase.js lê env no load).
process.env.SUPABASE_URL = 'https://example.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'dummy-service';
process.env.SUPABASE_ANON_KEY = 'dummy-anon';
// Provedor externo "configurado", mas quebrado: Recorrências não pode depender dele.
process.env.OPENAI_API_KEY = 'dummy-openai';

let llmCalls = 0;
let failStoreAfterSave = false;
let saved = false;

function makeStore() {
  const tx = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 10));
    const p = d.toISOString().slice(0, 7);
    tx.push({ id: `n${i}`, accountId: 'acc1', date: `${p}-10`, period: p, description: 'NETFLIX.COM', cat: 'Assinaturas Digitais', amount: -39.9, status: 'efetivado' });
    tx.push({ id: `s${i}`, accountId: 'acc1', date: `${p}-05`, period: p, description: 'SALARIO EMPRESA', cat: 'Salário', amount: 8000, status: 'efetivado' });
    tx.push({ id: `m${i}`, accountId: 'card1', date: `${p}-15`, period: p, description: `MOVIDA LOCACAO (Parcela ${6 - i} de 12)`, cat: 'Transporte', amount: 900, status: 'efetivado' });
  }
  return {
    accounts: [
      { id: 'acc1', name: 'Conta', type: 'checking', initialBalance: 1000 },
      { id: 'card1', name: 'Cartao', type: 'credit', initialBalance: 0 }
    ],
    transactions: tx,
    userRules: [], budgets: {}, savingsGoals: [], installmentGroups: [],
    subscription: { plan: 'pro', status: 'active' }, plan: 'pro'
  };
}
const store = makeStore();
const jsonRes = (body, ok = true, status = 200) => ({ ok, status, json: async () => body, text: async () => JSON.stringify(body) });

global.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.includes('/auth/v1/user')) return jsonRes({ id: 'user-1', email: 't@t.com', user_metadata: { full_name: 'Teste Silva' } });
  if (u.includes('system_configurations')) return jsonRes([]);
  if (u.includes('plan_access_grants') || u.includes('user_subscriptions')) return jsonRes([]);
  if (u.includes('fiflow_stores')) {
    const method = opts.method || 'GET';
    if (failStoreAfterSave && saved) throw new Error('rede indisponível (sintético)');
    if (u.includes('select=id')) return jsonRes([{ id: 1 }]);
    if (method === 'PATCH' || method === 'POST') { saved = true; return jsonRes([]); }
    return jsonRes([{ data: JSON.parse(JSON.stringify(store)) }]);
  }
  if (u.includes('api.openai.com')) {
    llmCalls += 1;
    return jsonRes({ error: { message: 'provedor quebrado (sintético)' } }, false, 500);
  }
  throw new Error(`fetch não mockado: ${u}`);
};

const handler = (await import('../api/_lib/handlers/ai-assistant.js')).default;
const { computeNextChargeDate } = await import('../api/_lib/ai-tools.js');

async function postRecorrencias() {
  let status = null;
  let payload = null;
  const res = {
    setHeader() {},
    status(c) { status = c; return this; },
    json(p) { payload = p; return this; },
    end() { return this; }
  };
  const req = {
    method: 'POST',
    headers: { authorization: 'Bearer dummy-jwt', host: 'app.fiflow.com.br' },
    body: {
      message: 'Quais são minhas assinaturas e parcelamentos ativos?',
      history: [], activeFilters: {}, mode: 'analytical',
      model: 'cloud:gpt-4o-mini' // modelo cloud selecionado, como no app real
    }
  };
  await handler(req, res);
  return { status, payload };
}

test('Recorrências responde pelo motor nativo mesmo com provedor externo quebrado', async () => {
  llmCalls = 0;
  const { status, payload } = await postRecorrencias();
  assert.equal(status, 200);
  assert.equal(llmCalls, 0, 'não deve chamar o provedor externo para Recorrências');
  assert.equal(payload.engineMode, 'native-agent');
  assert.match(payload.reply, /NETFLIX\.COM/);
  assert.match(payload.reply, /próxima cobrança estimada em \*\*\d{2}\/\d{2}\/\d{4}\*\*/);
  // A data exibida é futura
  const m = payload.reply.match(/próxima cobrança estimada em \*\*(\d{2})\/(\d{2})\/(\d{4})\*\*/);
  const next = new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1])));
  const today = new Date(); today.setUTCHours(0, 0, 0, 0);
  assert.ok(next > today, `próxima cobrança ${m[0]} deve ser futura`);
});

test('falha ao recarregar estatísticas após a resposta não vira HTTP 500', async () => {
  failStoreAfterSave = true;
  saved = false;
  try {
    const { status, payload } = await postRecorrencias();
    assert.equal(status, 200);
    assert.match(payload.reply, /NETFLIX\.COM/);
  } finally {
    failStoreAfterSave = false;
  }
});

test('computeNextChargeDate: futura, clamp de fim de mês, antiga e inválida', () => {
  assert.equal(computeNextChargeDate('2026-12-10', '2026-12-24'), '2027-01-10');
  assert.equal(computeNextChargeDate('2026-01-31', '2026-02-01'), '2026-02-28');
  assert.equal(computeNextChargeDate('2026-12-24', '2026-12-24'), '2027-01-24');
  assert.equal(computeNextChargeDate('2026-08-10', '2026-12-24'), null); // antiga: não inventa data
  assert.equal(computeNextChargeDate('lixo', '2026-12-24'), null);
  assert.equal(computeNextChargeDate(null, '2026-12-24'), null);
});

// Parcial Fase 1 (24/12/2026): se o servidor degradar, o front entrega o
// resumo nativo local (mesma fonte da aba "Assinaturas e recorrências").
test('resumo local do front: nº de assinaturas, total mensal/anual e próximas cobranças futuras', async () => {
  const { readFileSync } = await import('node:fs');
  const vm = (await import('node:vm')).default;
  const chatSrc = readFileSync(new URL('../assets/js/fiflow-ai-chat.js', import.meta.url), 'utf8');
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    document: { readyState: 'loading', addEventListener: () => {}, querySelector: () => null },
    navigator: {},
    URLSearchParams
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.addEventListener = () => {};
  vm.createContext(sandbox);
  vm.runInContext(chatSrc, sandbox);
  const { buildLocalRecurringSummaryText } = sandbox.FiFlowAiChatText;

  const future = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  const past = new Date(Date.now() - 10 * 86400000).toISOString().slice(0, 10);
  const text = buildLocalRecurringSummaryText({
    count: 2,
    totalMensal: 79.8,
    totalAnual: 957.6,
    items: [
      { nome: 'NETFLIX.COM', categoria: 'Assinaturas Digitais', custoMensal: 39.9, proximaCobrancaISO: future },
      { nome: 'SPOTIFY', categoria: 'Assinaturas Digitais', custoMensal: 39.9, proximaCobrancaISO: past }
    ]
  });
  assert.match(text, /2 assinaturas que se repetem/);
  assert.match(text, /Somando tudo/);
  assert.match(text, /se repetir o ano todo/);
  assert.match(text, /Próximas cobranças estimadas/);
  assert.match(text, /NETFLIX\.COM/);
  // Cobrança no passado não entra na lista de próximas
  const nextSection = text.split('Próximas cobranças estimadas:')[1].split('Principais assinaturas:')[0];
  assert.doesNotMatch(nextSection, /SPOTIFY/);

  assert.equal(buildLocalRecurringSummaryText(null), null, 'sem dados locais, sem resumo inventado');
  assert.match(
    buildLocalRecurringSummaryText({ count: 0, totalMensal: 0, totalAnual: 0, items: [] }),
    /Não encontrei nenhuma assinatura que se repete/
  );
});
