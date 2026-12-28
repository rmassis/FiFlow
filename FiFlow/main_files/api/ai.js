// api/ai.js
// Despachante consolidado de rotas do Assistente e Copiloto de IA.
//
// Borda defensiva (resíduo Copiloto/Recorrências): o handler do assistente já
// degrada qualquer exceção interna para HTTP 200, mas o HTTP 500 persistia em
// produção sem `error` no corpo — ou seja, a falha acontecia FORA do try do
// handler: no import estático da cadeia de módulos (ai-assistant/ai-config ->
// ai-tools/db-persistence/categorizer/plans-entitlements/supabase) durante o
// carregamento da função, ou com a plataforma derrubando a função por
// travamento (fetches ao Supabase sem timeout). Nesses casos a resposta era o
// HTML de erro da plataforma e o front só conseguia exibir "HTTP 500".
//
// Por isso esta rota é mínima e não importa os handlers estaticamente:
// importa sob demanda dentro de try/catch, impõe um deadline próprio menor
// que o maxDuration da função e converte QUALQUER falha (import, exceção do
// handler ou timeout) em resposta 200 degradada com mensagem útil e
// `errorCode` diagnosticável — nunca HTTP 500 para esta consulta.
//
// Parcial Fase 1 (24/12/2026): o deadline era 20s, menor que o orçamento do
// provedor externo (25s no handler) e que a soma dos timeouts sequenciais
// ao Supabase (auth 8s + store/config 15s + entitlements 15s + contexto
// nativo 8s + save 15s + stats 8s). Com dados reais a consulta de
// Recorrências estourava os 20s mesmo com cada etapa funcionando, e a
// borda devolvia a mensagem degradada em vez do resumo nativo. O
// maxDuration da função é 60s (vercel.json); 50s deixa margem para a
// resposta degradada e ainda permite provedor (25s) + fallback nativo.

import { getSubroute } from './_lib/subroute.js';
import { withObservability } from './_lib/observability.js';
import { applyRateLimit } from './_lib/rate-limit.js';

const DEFAULT_ROUTE_DEADLINE_MS = 50000;

function routeDeadlineMs() {
  const fromEnv = Number(process.env.FIFLOW_AI_ROUTE_DEADLINE_MS);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : DEFAULT_ROUTE_DEADLINE_MS;
}

function requestMessage(req) {
  try {
    const body = req?.body;
    if (body && typeof body === 'object') return String(body.message || '');
    if (typeof body === 'string' && body.trim()) {
      return String(JSON.parse(body)?.message || '');
    }
  } catch { }
  return '';
}

function isRecurringMessage(message) {
  const norm = String(message || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  return /\b(assinatur\w*|recorren\w*|parcel\w*|mensalidad\w*)\b/.test(norm);
}

// Resposta degradada por tipo de rota/método, sempre HTTP 200: o front do
// Copiloto exibe `reply`; o de capacidades (GET) mantém o motor local como
// padrão; o ai-config cai para o motor local, como já fazia no catch.
function degradedPayload(req, action, errorCode) {
  if (action === 'config' && req.method === 'POST') {
    return { useLocalEngine: true, degraded: true, errorCode };
  }
  if (req.method === 'GET') {
    return {
      active: false,
      degraded: true,
      errorCode,
      engineMode: 'native-agent',
      defaultModel: 'fiflow-analytical',
      availableModels: [
        { id: 'fiflow-analytical', label: 'Copiloto FiFlow', provider: 'managed', badge: 'Sua base' }
      ],
      contextStats: null
    };
  }
  const message = requestMessage(req);
  const recurring = isRecurringMessage(message);
  const summary = /\bresumo\b/.test(message.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
  return {
    // Copiloto único, sem seletor de modelo: o erro só pede para tentar de
    // novo, nunca manda escolher um modelo que não existe na tela.
    reply: recurring
      ? 'Não consegui consultar suas assinaturas e parcelamentos agora. Tente novamente em instantes; enquanto isso, você pode ver suas assinaturas e próximas cobranças na aba "Assinaturas e recorrências", em Contas a pagar.'
      : summary
        ? 'Não consegui montar o resumo do mês agora. Tente novamente em instantes.'
        : 'Não consegui consultar o Copiloto agora. Tente novamente em instantes.',
    engineMode: 'native-agent',
    activeModel: 'fiflow-analytical',
    rlsEnforced: true,
    degraded: true,
    errorCode,
    uiBlocks: [],
    actionsExecuted: [],
    suggestions: ['Recorrências', 'Receita vs. Despesas (6M)', 'Gastos por Categoria']
  };
}

// Envolve o `res` real para que, após o deadline (ou após a resposta
// degradada), escritas tardias do handler travado virem no-op em vez de
// "headers already sent" derrubando a função.
function createGuardedRes(res) {
  const state = { sent: false };
  const guard = {
    setHeader(name, value) {
      if (!state.sent) {
        try { res.setHeader(name, value); } catch { }
      }
      return guard;
    },
    status(code) {
      if (!state.sent) {
        try { res.status(code); } catch { }
      }
      return guard;
    },
    json(payload) {
      if (!state.sent) {
        state.sent = true;
        res.json(payload);
      }
      return guard;
    },
    end(chunk) {
      if (!state.sent) {
        state.sent = true;
        res.end(chunk);
      }
      return guard;
    }
  };
  return { guard, state };
}

const defaultImporters = {
  assistant: () => import('./_lib/handlers/ai-assistant.js'),
  config: () => import('./_lib/handlers/ai-config.js')
};

// Regressão 26/12/2026 ("resumo do mês" degradado em produção, log Vercel:
// "mod.default is not a function" em TODA chamada /api/ai/assistant, GET e
// POST): o builder da Vercel emite CommonJS (package.json da raiz sem
// "type": "module" — ver tests/vercel-module-format.test.mjs) e o import()
// dinâmico de um arquivo CommonJS devolve namespace cujo `default` é o
// module.exports inteiro: { default: handler }. Localmente os testes
// importam a fonte ESM direto, onde `default` já é a função — por isso a
// suíte passava e produção não. Desembrulhar todas as formas conhecidas
// (ESM, CJS via import(), handler nomeado) antes de chamar.
export function resolveHandler(mod) {
  const candidates = [mod?.default?.default, mod?.default, mod?.handler, mod];
  return candidates.find((c) => typeof c === 'function') || null;
}

// Exportado para teste com importers injetáveis (falha de import/handler).
export async function dispatchAiRoute(req, res, importers = defaultImporters) {
  const { guard, state } = createGuardedRes(res);
  guard.setHeader('Access-Control-Allow-Origin', '*');
  guard.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  guard.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-FiFlow-Signed-Out');

  if (req.method === 'OPTIONS') {
    return guard.status(200).end();
  }

  let action = '';
  try {
    action = getSubroute(req, 'ai');
  } catch {
    action = '';
  }
  // Mesma semântica anterior: 'assistant' e qualquer ação desconhecida vão
  // para o assistente; '' e 'config' vão para o ai-config.
  const routeKey = (!action || action === 'config') ? 'config' : 'assistant';

  const sendDegraded = (errorCode, err) => {
    if (state.sent) return guard;
    console.error(`[FiFlow Copiloto IA] Rota degradada (${errorCode}):`, err?.message || err || errorCode);
    return guard.status(200).json(degradedPayload(req, routeKey, errorCode));
  };

  let timer = null;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => resolve('timeout'), routeDeadlineMs());
    // SEM unref: o deadline é a garantia de resposta quando o handler trava
    // num fetch sem handles (promise que nunca resolve). Com unref, o timer
    // não segura o event loop e o deadline pode nunca disparar — no Node 20
    // o test runner cancela com "Promise resolution is still pending but
    // the event loop has already resolved". O timer é limpo no finally
    // quando o handler vence a corrida, então não há vazamento.
  });

  const run = (async () => {
    let mod;
    try {
      mod = await importers[routeKey]();
    } catch (err) {
      return sendDegraded('AI_ROUTE_IMPORT_FAILED', err);
    }
    const handlerFn = resolveHandler(mod);
    if (!handlerFn) {
      const shape = mod && typeof mod === 'object' ? Object.keys(mod).join(',') : typeof mod;
      return sendDegraded('AI_ROUTE_HANDLER_FAILED', new Error(`handler não resolvido no módulo importado (chaves: ${shape})`));
    }
    try {
      return await handlerFn(req, guard);
    } catch (err) {
      return sendDegraded('AI_ROUTE_HANDLER_FAILED', err);
    }
  })();
  // Se o deadline vencer, `run` pode rejeitar depois (ex.: escrita tardia);
  // a resposta degradada já foi enviada e nada pode virar unhandled rejection.
  run.catch(() => {});

  try {
    const winner = await Promise.race([run.then(() => 'done'), deadline]);
    if (winner === 'timeout') {
      return sendDegraded('AI_ROUTE_TIMEOUT', new Error(`Deadline da rota excedido (${routeDeadlineMs()}ms)`));
    }
    return guard;
  } catch (err) {
    return sendDegraded('AI_ROUTE_HANDLER_FAILED', err);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Fase C (2026-12-28): log estruturado por requisição + rate limit do
// Copiloto/IA (preset `ai`: 30 req/min por usuário/IP). O rate limit roda
// na borda, antes do dispatch — dispatchAiRoute segue intacto e testável.
async function aiHandler(req, res) {
  if (req.method !== 'OPTIONS') {
    const allowed = await applyRateLimit(req, res, { bucket: 'ai' });
    if (!allowed) return;
  }
  return dispatchAiRoute(req, res);
}

export default withObservability('ai', aiHandler);
