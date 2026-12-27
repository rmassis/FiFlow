// api/ai/assistant.js
// Endpoint backend do Copiloto IA FiFlow (Análises Avançadas + Agente de Tarefas sob RLS por Usuário).

import { getAuthenticatedUser, getSystemConfig, getUserStore, saveUserStore, getUserBankConnections } from '..//supabase.js';
import {
  checkAiRequestAllowance,
  checkFeatureAccess,
  hasActiveByok,
  hydrateStoreEntitlementsFromDb,
  recordUsageIncrement,
  resolveEffectiveSubscription
} from '..//plans-entitlements.js';
import {
  AI_TOOL_DEFINITIONS,
  executeUserScopedTool,
  extractBearerToken,
  formatBRL,
  getUserAiContextStats,
  normalizeText,
  resolveCanonicalCategory,
  round2
} from '..//ai-tools.js';
import {
  COPILOT_WRITE_TOOLS, parseCopilotIntent, runCopilotRead, proposeCopilotAction,
  confirmCopilotAction, cancelCopilotAction, undoCopilotAction,
  publicCopilotAction, checkCopilotRateLimit, formatAiShadowPreview
} from '..//copilot-agent.js';
import { normalizeStoreShape } from '..//openfinance-sync.js';
import {
  parseContextIntent, ensureConversation, loadConversationWindow, recordExchange,
  buildModelContext, listConversations, latestConversation, exportContext,
  softDeleteConversations, undoDeleteConversations, CONTEXT_LIMITS
} from '..//copilot-context.js';
import { persistFullUserDataToSupabase } from '..//db-persistence.js';
import { processAiCategorizationQueue, buildShadowPreview } from '..//ai-categorization.js';
import { assertPublicHttpsUrlResolvesPublic, fetchPublicHttpsPinned, validateByokBaseUrl } from '..//security-gate0.js';
import { decryptByokKey } from '..//byok-crypto.js';

const PROVIDER_ENDPOINTS = {
  openai: 'https://api.openai.com/v1/chat/completions',
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  deepseek: 'https://api.deepseek.com/chat/completions',
  anthropic: 'https://api.anthropic.com/v1/messages'
};

// Modelos aposentados pela OpenAI em 14/01/2027: config antiga salva no
// banco (gpt-4o-mini) não pode continuar valendo; cai no padrão atual.
const RETIRED_OPENAI_MODELS = new Set(['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini']);
function resolveModel(provider, model) {
  const m = String(model || '').trim();
  if (provider === 'openai' && RETIRED_OPENAI_MODELS.has(m)) return DEFAULT_MODELS.openai;
  return m || DEFAULT_MODELS[provider] || DEFAULT_MODELS.openai;
}

const DEFAULT_MODELS = {
  openai: 'gpt-6-luna',
  groq: 'llama-3.3-70b-versatile',
  deepseek: 'deepseek-chat',
  gemini: 'gemini-2.5-flash',
  anthropic: 'claude-3-5-sonnet-latest'
};

// Orçamento total (todas as rodadas de tool calling) para o provedor externo.
// Sem limite, um provedor travado/inacessível segura a função até a plataforma
// derrubá-la com resposta não-JSON, e o fallback para o motor analítico nativo
// (runBuiltInFinancialAgent) nunca chega a rodar.
const LLM_TOTAL_BUDGET_MS = 25000;

// Busca + leitura do corpo dentro do mesmo deadline. Antes o timer era
// limpo assim que os headers chegavam, e um provedor que travava no corpo
// da resposta segurava a função até a plataforma derrubá-la (erro não-JSON
// ao usuário) sem nunca cair para o motor nativo.
// Retorna o JSON parseado, ou null quando o provedor responde !ok.
async function fetchLlmJsonWithDeadline(url, options, deadlineMs) {
  const remainingMs = deadlineMs - Date.now();
  if (remainingMs <= 0) {
    throw new Error('Tempo limite do provedor de IA excedido');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), remainingMs);
  try {
    const resp = await fetch(url, { ...options, redirect: 'error', signal: controller.signal });
    if (!resp.ok) {
      let code = ''; let param = '';
      try { const e = (await resp.json())?.error || {}; code = String(e.code || e.type || '').slice(0, 80); param = String(e.param || '').slice(0, 80); } catch { }
      console.warn('[FiFlow Copiloto IA] provedor respondeu HTTP', resp.status, code, param);
      return { __providerError: true, status: resp.status, code, param };
    }
    return await resp.json();
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error('Tempo limite do provedor de IA excedido');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

// Intenção do botão "Recorrências" (e equivalentes digitados). Essa consulta
// é determinística e o motor nativo já monta a resposta estruturada
// (assinaturas, parcelamentos, próximas cobranças), então ela não passa
// pelo provedor externo: era esse caminho (loop de tool calling recarregando
// o store a cada rodada, sujeito a timeout/erro do provedor) que falhava
// com HTTP 500 mesmo após o timeout do PR #8.
const RECURRING_INTENT_RE = /\b(assinatur\w*|recorren\w*|parcel\w*|mensalidad\w*|fixas?)\b/;
function isRecurringIntent(message) {
  return RECURRING_INTENT_RE.test(normalizeText(message));
}
// Interpretiva livre: padrão de vida / onde prestar atenção / análise de
// hábitos. Vai ao Luna; no fallback nativo não pode virar ranking/carteira.
const INTERPRETIVE_INTENT_RE = /padrao de vida|prestar atencao|pontos? de atencao|o que voce acha|como voce avalia|analis\w+.*\b(vida|habitos?|comportamento|estilo)\b|meu estilo de vida/;
function isInterpretiveIntent(message) {
  return INTERPRETIVE_INTENT_RE.test(normalizeText(message));
}

// Leitura determinística do Copiloto ("resumo do mês", contas a pagar,
// pendências...): deadline curto para carregar a store, com fallback para a
// cópia em cache (ver getUserStore). Antes essa leitura forçava bypass do
// cache de 6s + clone profundo via JSON da store inteira (~1,6MB) a cada
// pergunta e, se a rota travava, o usuário recebia a mensagem degradada
// genérica em vez do resumo que o motor local já sabia montar.
const COPILOT_READ_STORE_TIMEOUT_MS = 4000;
function copilotReadStoreTimeoutMs() {
  const fromEnv = Number(process.env.FIFLOW_COPILOT_READ_STORE_TIMEOUT_MS);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : COPILOT_READ_STORE_TIMEOUT_MS;
}

// Normaliza para leitura sem clone profundo: normalizeStoreShape já copia o
// nível superior; só as transações ganham cópia rasa item a item porque a
// deduplicação dentro da normalização pode anotar metadados no registro
// canônico — e a store de leitura pode ser a referência compartilhada do
// cache, que não pode ser mutada. Os demais arrays são só lidos.
function copilotReadStore(rawStore, userId) {
  const transactions = Array.isArray(rawStore?.transactions)
    ? rawStore.transactions.map((t) => (t && typeof t === 'object' ? { ...t } : t))
    : [];
  return normalizeStoreShape({ ...rawStore, transactions }, userId);
}

function formatDateBR(isoDate) {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

// "Como calculei" (auditoria 27/12/2026): o trace mostrava "Raciocínio
// (FiFlow Analítico)" e um SQL inventado que nunca foi executado — a
// leitura real é sobre a base do usuário no mesmo modelo canônico das
// telas. queryPreview passa a descrever fonte/método reais; qualquer
// preview em formato SQL (legado) é convertido aqui, na origem.
const TOOL_METHOD_DESCRIPTIONS = {
  get_monthly_comparison: 'somei quanto entrou e saiu por mês do calendário, só com lançamentos efetivados, sem transferências entre suas contas nem pagamento de fatura',
  get_financial_overview: 'somei quanto entrou e saiu no mês, só com lançamentos efetivados, sem transferências entre suas contas nem pagamento de fatura, e li saldos/faturas das contas',
  analyze_spending_by_category: 'somei as saídas efetivadas por categoria no período',
  search_transactions: 'busquei nos seus lançamentos pelo termo pedido',
  detect_recurring_and_subscriptions: 'procurei cobranças que se repetem nos seus lançamentos efetivados',
  get_cashflow_forecast_and_alerts: 'projetei os próximos meses a partir do seu histórico efetivado e das contas previstas',
  list_budgets_and_goals: 'li seus orçamentos e metas cadastrados e comparei com o gasto efetivado do mês',
  list_accounts_and_cards: 'li suas contas e cartões conectados e os saldos/faturas atuais'
};

function looksLikeSql(text) {
  return /\b(SELECT|INSERT INTO|UPDATE|DELETE FROM|CREATE TABLE)\b/i.test(String(text || ''))
    || /^\s*--/.test(String(text || ''));
}

export function describeCalculation(queryPreview = '', toolsUsed = []) {
  const preview = String(queryPreview || '').trim();
  if (preview && !looksLikeSql(preview)) return preview;
  const methods = Array.from(new Set(toolsUsed.filter(Boolean)))
    .map((tool) => TOOL_METHOD_DESCRIPTIONS[tool])
    .filter(Boolean);
  const methodText = methods.length
    ? methods.join('; ')
    : 'consultei seus lançamentos e contas na sua base do FiFlow';
  return `Fonte: sua base no FiFlow, no mesmo modelo das telas (Painel/Radar/Contas a pagar).\nMétodo: ${methodText}. Nenhum dado foi alterado nesta consulta.`;
}

export function buildTracePayload({ engineLabel, latencyMs, toolsUsed = [], queryPreview = '' }) {
  const uniqueTools = Array.from(new Set(toolsUsed.filter(Boolean)));
  return {
    // Copiloto único: o rótulo exibido é sempre "Como calculei (Copiloto)"
    // no front; engineLabel fica só como metadado interno.
    engineLabel: !engineLabel || engineLabel === 'FiFlow Analítico' ? 'Copiloto' : engineLabel,
    latencyMs: Math.max(1, Number(latencyMs) || 1),
    toolsUsed: uniqueTools,
    queryPreview: describeCalculation(queryPreview, uniqueTools)
  };
}

function fmtPctBR(value, { signed = false } = {}) {
  const num = Number(value) || 0;
  const text = num.toFixed(1).replace('.', ',');
  return signed && num > 0 ? `+${text}` : text;
}

function compactWindowLabel(windowInfo) {
  if (!windowInfo?.startPeriod || !windowInfo?.endPeriod) return 'janela anterior';
  const [sy, sm] = windowInfo.startPeriod.split('-');
  const [ey, em] = windowInfo.endPeriod.split('-');
  const startMon = formatMonthLabel(windowInfo.startPeriod).split('/')[0];
  const endMon = formatMonthLabel(windowInfo.endPeriod).split('/')[0];
  if (windowInfo.startPeriod === windowInfo.endPeriod) return `${startMon}/${sy.slice(2)}`;
  return sy === ey
    ? `${startMon}–${endMon}/${ey.slice(2)}`
    : `${startMon}/${sy.slice(2)}–${endMon}/${ey.slice(2)}`;
}

// Cards + gráfico da comparação mensal, com os mesmos rótulos da resposta
// em linguagem Casa (entrou/saiu/sobrou/taxa de economia do período) e a
// janela do delta nomeada. Usado pelo motor nativo e pelo caminho LLM.
export function buildMonthlyComparisonBlocks(mc) {
  const t = mc.totals || {};
  const windowCompact = compactWindowLabel(mc.window);
  const prevCompact = compactWindowLabel(mc.previousWindow);
  const previousComplete = mc.previousWindow?.complete !== false;
  const deltaText = (deltaPct, goodWhenDown) => {
    if (deltaPct === null || deltaPct === undefined) {
      return previousComplete ? windowCompact : `sem base completa p/ comparar`;
    }
    const arrow = deltaPct > 0 ? '↑ +' : (deltaPct < 0 ? '↓ ' : '');
    return `${arrow}${fmtPctBR(deltaPct)}% vs ${prevCompact}`;
  };
  const savingsRate = t.savingsRatePct ?? t.avgMarginPct ?? 0;
  const savingsDeltaPp = t.savingsRateDeltaPp ?? t.marginDeltaPp;
  const partialNote = mc.window?.isPartialCurrentMonth
    ? `${formatMonthLabel(mc.window.endPeriod)} parcial até ${formatDateBR(mc.window.partialThroughDate)} • `
    : '';
  return [
    {
      type: 'kpi_grid',
      items: [
        {
          label: `Entrou (${windowCompact})`,
          value: t.income || 0,
          format: 'currency',
          deltaText: deltaText(t.incomeDeltaPct, false),
          tone: t.incomeDeltaPct === null || t.incomeDeltaPct === undefined ? 'neutral' : (t.incomeDeltaPct >= 0 ? 'positive' : 'negative')
        },
        {
          label: `Saiu (${windowCompact})`,
          value: t.expense || 0,
          format: 'currency',
          deltaText: deltaText(t.expenseDeltaPct, true),
          tone: t.expenseDeltaPct === null || t.expenseDeltaPct === undefined ? 'neutral' : (t.expenseDeltaPct <= 0 ? 'positive' : 'warning')
        },
        {
          label: 'Taxa de economia do período',
          value: savingsRate,
          format: 'percent',
          deltaText: savingsDeltaPp !== null && savingsDeltaPp !== undefined
            ? `${fmtPctBR(savingsDeltaPp, { signed: true })} p.p. vs ${prevCompact}`
            : `${(t.net || 0) >= 0 ? 'Sobrou' : 'Faltou'} ${formatBRL(Math.abs(t.net || 0))}`,
          tone: savingsRate >= 15 ? 'positive' : (savingsRate >= 0 ? 'info' : 'negative')
        }
      ]
    },
    {
      type: 'monthly_chart',
      title: `Entrou vs. saiu por mês (${mc.window?.label || windowCompact})`,
      subtitle: `${partialNote}linha azul = taxa de economia do mês • toque ou use o teclado nas barras para inspecionar cada mês`,
      series: mc.series,
      highlightIndex: mc.highlightIndex ?? Math.max(0, mc.series.length - 1),
      csvFilename: 'fiflow_entrou_saiu_mensal.csv'
    }
  ];
}

// Resposta da comparação mensal (auditoria 27/12/2026): janela exata,
// mês atual parcial, fonte só de efetivados, transferências/fatura fora,
// linguagem Casa, distorção por outlier em destaque e melhor mês com
// ressalva. A taxa é a do período todo (ponderada), não média simples.
export function buildMonthlyComparisonResponse(mc) {
  const t = mc.totals || {};
  const windowLabelText = mc.window?.label || compactWindowLabel(mc.window);
  const prevLabelText = mc.previousWindow?.label || compactWindowLabel(mc.previousWindow);
  const savingsRate = t.savingsRatePct ?? t.avgMarginPct ?? 0;
  const savingsDeltaPp = t.savingsRateDeltaPp ?? t.marginDeltaPp;
  const partialText = mc.window?.isPartialCurrentMonth
    ? ` (${formatMonthLabel(mc.window.endPeriod)} ainda parcial, até ${formatDateBR(mc.window.partialThroughDate)})`
    : '';
  const netLabel = (t.net || 0) >= 0 ? 'Sobrou' : 'Faltou';

  const deltaParts = [];
  if (t.incomeDeltaPct !== null && t.incomeDeltaPct !== undefined) {
    deltaParts.push(`entrou ${fmtPctBR(t.incomeDeltaPct, { signed: true })}%`);
  }
  if (t.expenseDeltaPct !== null && t.expenseDeltaPct !== undefined) {
    deltaParts.push(`saiu ${fmtPctBR(t.expenseDeltaPct, { signed: true })}%`);
  }
  if (savingsDeltaPp !== null && savingsDeltaPp !== undefined) {
    deltaParts.push(`taxa de economia ${fmtPctBR(savingsDeltaPp, { signed: true })} p.p`);
  }
  const comparisonLine = mc.previousWindow?.complete === false
    ? `- **Comparação com ${prevLabelText}:** incompleta${mc.previousWindow.earliestPeriod ? ` (sua base começa em ${formatMonthLabel(mc.previousWindow.earliestPeriod)})` : ''}, então não calculo a variação contra ela.`
    : (deltaParts.length
      ? `- **Contra ${prevLabelText}** (mesma duração): ${deltaParts.join(', ')}.`
      : '');

  const outlierLines = (mc.outliers || []).map((o) => {
    const janela = o.window === 'previous' ? `a janela anterior (${prevLabelText})` : `esta janela (${windowLabelText})`;
    const fluxo = o.flow === 'expense' ? 'do que saiu' : 'do que entrou';
    return `- ⚠️ **Distorção na comparação:** ${janela} é dominada por ${o.flow === 'expense' ? 'uma saída' : 'uma entrada'} de **${formatBRL(o.amount)}** em **${o.fullLabel}** (${o.category}), **${fmtPctBR(o.sharePct)}% ${fluxo}** na janela. Ela continua nos totais, mas a variação entre as janelas não é eficiência recorrente — é esse lançamento único pesando na conta.`;
  });

  const peak = mc.bestMonth || mc.peakMarginMonth;
  let peakLine = '';
  if (peak) {
    const caveats = [];
    if (peak.isPartial || (mc.bestMonthCaveats || []).includes('partial')) {
      caveats.push('mês ainda parcial, pode mudar até o fechamento');
    }
    if (peak.dominantIncome || (mc.bestMonthCaveats || []).includes('dominant_income')) {
      const dom = peak.dominantIncome;
      caveats.push(dom
        ? `puxado por uma entrada dominante de ${formatBRL(dom.amount)} (${dom.category}, ${fmtPctBR(dom.sharePct)}% do que entrou no mês), que pode não se repetir`
        : 'puxado por uma entrada dominante que pode não se repetir');
    }
    peakLine = `- **Melhor mês pela taxa de economia:** **${peak.fullLabel}**, com **${fmtPctBR(peak.savingsRatePct ?? peak.marginPct)}%** (${(peak.net || 0) >= 0 ? 'sobrou' : 'faltou'} ${formatBRL(Math.abs(peak.net || 0))})${caveats.length ? ` — ressalva: ${caveats.join('; ')}` : ''}.`;
  }

  const reply = [
    `Olhei os últimos **${mc.series.length} meses do calendário: ${windowLabelText}**${partialText}.`,
    `- **Entrou:** **${formatBRL(t.income)}** | **Saiu:** **${formatBRL(t.expense)}** | **${netLabel}:** **${formatBRL(Math.abs(t.net || 0))}**.`,
    `- **Taxa de economia do período:** **${fmtPctBR(savingsRate)}%** (o que sobrou dividido pelo que entrou no período todo, não é média simples dos meses).`,
    comparisonLine,
    ...outlierLines,
    peakLine,
    `Fonte: só lançamentos **efetivados**; transferências entre suas contas e pagamento de fatura ficam fora (a compra no cartão já conta quando acontece).`
  ].filter(Boolean).join('\n');

  const queryPreview = [
    `Fonte: lançamentos efetivados da sua base no FiFlow (mesmo modelo do Painel), de ${windowLabelText}${mc.window?.isPartialCurrentMonth ? `, com ${formatMonthLabel(mc.window.endPeriod)} parcial até ${formatDateBR(mc.window.partialThroughDate)}` : ''}.`,
    'Método: somei quanto entrou e saiu por mês do calendário (mês sem lançamento entra zerado); transferências entre suas contas e pagamento de fatura fora; taxa de economia do período = sobrou ÷ entrou no período todo.',
    mc.previousWindow?.complete === false
      ? `Comparação com ${prevLabelText} incompleta${mc.previousWindow.earliestPeriod ? ` (base começa em ${formatMonthLabel(mc.previousWindow.earliestPeriod)})` : ''}: variação não calculada.`
      : `Comparação contra ${prevLabelText}, janela anterior de mesma duração.`
  ].join('\n');

  return { reply, queryPreview, uiBlocks: buildMonthlyComparisonBlocks(mc) };
}

function deriveUiBlocksFromToolSnapshots(snapshots = {}, mode = 'analytical', queryPreview = '') {
  const blocks = [];

  if (snapshots.get_monthly_comparison?.series?.length) {
    blocks.push(...buildMonthlyComparisonBlocks(snapshots.get_monthly_comparison));
  } else if (snapshots.get_financial_overview && !snapshots.detect_recurring_and_subscriptions && !snapshots.analyze_spending_by_category && !snapshots.list_budgets_and_goals) {
    const ov = snapshots.get_financial_overview;
    blocks.push({
      type: 'kpi_grid',
      items: [
        { label: 'Saldo em Contas', value: ov.consolidatedBankBalance || 0, format: 'currency', deltaText: `${ov.accountsCount || 0} conta(s)`, tone: 'positive' },
        { label: 'Faturas de Cartão', value: ov.totalCreditBills || 0, format: 'currency', deltaText: 'Cartões conectados', tone: 'warning' },
        { label: 'Economia no Mês', value: ov.netSavings || 0, format: 'currency', deltaText: `${fmtPctBR(ov.savingsRatePct || 0)}% da renda`, tone: (ov.netSavings || 0) >= 0 ? 'positive' : 'negative' }
      ]
    });
  }

  if (snapshots.analyze_spending_by_category?.ranking?.length) {
    const cat = snapshots.analyze_spending_by_category;
    const periodLabel = cat.periods?.length === 1 ? formatMonthLabel(cat.periods[0]) : 'Período';
    blocks.push({
      type: 'category_bars',
      title: `Despesas por Categoria (${periodLabel})`,
      subtitle: `Total: ${formatBRL(cat.totalExpense)}`,
      totalAmount: cat.totalExpense,
      items: cat.ranking.slice(0, 6).map((c) => ({
        category: c.category,
        amount: c.amount,
        sharePct: c.sharePct,
        count: c.count,
        deltaVsPrevPct: c.deltaVsPrevPct
      }))
    });
  }

  if (snapshots.get_cashflow_forecast_and_alerts?.projectedNext3Months?.length) {
    const fc = snapshots.get_cashflow_forecast_and_alerts;
    if (!snapshots.get_financial_overview && !snapshots.get_monthly_comparison) {
      blocks.push({
        type: 'projection_cards',
        title: 'Projeção dos Próximos 3 Meses',
        items: fc.projectedNext3Months
      });
    }
  }

  if (snapshots.search_transactions?.items?.length && !blocks.some((b) => b.type === 'data_table')) {
    const sr = snapshots.search_transactions;
    blocks.push({
      type: 'data_table',
      title: `Lançamentos Encontrados (${sr.totalMatches})`,
      columns: ['Data', 'Descrição', 'Categoria', 'Valor'],
      rows: sr.items.slice(0, 8).map((it) => ({
        cells: [it.date, it.description, it.category, formatBRL(Math.abs(it.amount))],
        tone: it.type === 'income' ? 'positive' : 'neutral'
      }))
    });
  }

  if (mode === 'agent' && queryPreview && !blocks.some((b) => b.type === 'code_block')) {
    blocks.push({
      type: 'code_block',
      title: 'Como calculei',
      language: 'text',
      code: describeCalculation(queryPreview, [])
    });
  }

  return blocks;
}

const MONTH_NAME_TO_NUM = {
  janeiro: '01', jan: '01',
  fevereiro: '02', fev: '02',
  marco: '03', mar: '03',
  abril: '04', abr: '04',
  maio: '05', mai: '05',
  junho: '06', jun: '06',
  julho: '07', jul: '07',
  agosto: '08', ago: '08',
  setembro: '09', set: '09',
  outubro: '10', out: '10',
  novembro: '11', nov: '11',
  dezembro: '12', dez: '12'
};

function parseBRLNumber(raw) {
  if (typeof raw === 'number') return raw;
  const cleaned = String(raw || '').replace(/[^\d.,]/g, '').trim();
  if (!cleaned) return NaN;
  if (cleaned.includes(',') && cleaned.includes('.')) {
    return Number(cleaned.replace(/\./g, '').replace(',', '.'));
  }
  if (cleaned.includes(',')) {
    return Number(cleaned.replace(',', '.'));
  }
  if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    return Number(cleaned.replace(/\./g, ''));
  }
  return Number(cleaned);
}

function buildSystemPrompt(user, activeFilters = {}, contextNote = '') {
  const userName = user?.user_metadata?.full_name || user?.email?.split('@')[0] || 'Titular';
  const filterInfo = [];
  if (activeFilters?.period && activeFilters.period !== 'all') filterInfo.push(`período ${activeFilters.period}`);
  if (activeFilters?.category && activeFilters.category !== 'all') filterInfo.push(`categoria ${activeFilters.category}`);
  if (activeFilters?.type && activeFilters.type !== 'all') filterInfo.push(`tipo ${activeFilters.type}`);

  return [
    `Você é o FiFlow Copiloto IA, analista financeiro pessoal e agente operacional exclusivo do titular "${userName}".`,
    'Responda sempre em Português Brasileiro (pt-BR), de forma clara, objetiva, estruturada com tópicos curtos e valores em R$ (ex.: R$ 1.250,00) e percentuais em pt-BR com vírgula decimal (ex.: 36,3%, nunca 36.3%).',
    'SEGURANÇA: Você só tem acesso aos dados deste usuário autenticado via ferramentas do servidor. Nunca invente números, transações ou saldos — chame as ferramentas antes de responder, e não mencione termos técnicos internos de banco de dados como "RLS" nas respostas.',
    'MODO AGENTE: você TEM liberdade operacional dentro do FiFlow. Nunca diga que só lê, que não consegue confirmar ou executar pelo chat. Pedido de ajuste vira prévia exata no servidor e executa após confirmação do usuário no cartão ou digitando confirmar. Se faltar dado, peça só o dado que falta com exemplo pronto. Limites reais: não pagar no banco, não conectar/desconectar banco, não senha/2FA/plano; lançamento do banco não tem valor/data/conta falsificados.',
    'Na recategorização de transações, por padrão habilite createRule=true para que próximas entradas semelhantes sejam classificadas automaticamente.',
    'COMPARAÇÃO MENSAL: ao usar get_monthly_comparison, cite a janela exata (window.label), avise se o mês atual está parcial (window.isPartialCurrentMonth/partialThroughDate), diga que a fonte é só de lançamentos efetivados sem transferências nem pagamento de fatura, e use a linguagem da casa: entrou, saiu, sobrou e taxa de economia do período (savingsRatePct, ponderada pelo período todo — nunca chame de média). Se previousWindow.complete for falso, não apresente variação contra ela. Se houver outliers/warnings, destaque a distorção e não apresente a variação entre janelas como eficiência recorrente. Melhor mês (bestMonth) sempre com as ressalvas de bestMonthCaveats (parcial e/ou entrada dominante).',
    filterInfo.length > 0 ? `Filtros ativos no painel agora: ${filterInfo.join(', ')}.` : '',
    contextNote ? `CONTEXTO DA CONVERSA (use para continuidade; números atuais vêm sempre das ferramentas):\n${contextNote}` : ''
  ].filter(Boolean).join('\n');
}

function formatMonthLabel(period) {
  if (!period || !/^\d{4}-\d{2}$/.test(period)) return period || 'Mês Atual';
  const names = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const [y, m] = period.split('-');
  const idx = Math.max(0, Math.min(11, Number(m) - 1));
  return `${names[idx]}/${y}`;
}

function buildActionSummaryCard(toolName, result) {
  if (!result || !result.success) return null;
  switch (toolName) {
    case 'recategorize_transactions_and_create_rule':
      return {
        type: 'recategorize_and_rule',
        title: `${result.affectedCount} ${result.affectedCount === 1 ? 'transação recategorizada' : 'transações recategorizadas'} → ${result.category}`,
        subtitle: result.ruleCreated
          ? `Regra criada para "${result.pattern}" (futuras entradas automáticas)`
          : result.ruleUpdated
            ? `Regra "${result.pattern}" atualizada para ${result.category}`
            : `Padrão "${result.pattern}"`,
        volume: result.totalVolume || 0
      };
    case 'manage_categorization_rule':
      return {
        type: result.actionType,
        title: result.actionType === 'delete_rule'
          ? `Regra removida (${result.removedCount || 1})`
          : `Regra salva → ${result.category}`,
        subtitle: `Padrão: "${result.pattern}"`
      };
    case 'set_category_budget':
      return {
        type: 'set_budget',
        title: result.monthlyLimit > 0
          ? `Orçamento definido: ${formatBRL(result.monthlyLimit)}/mês`
          : `Orçamento removido`,
        subtitle: `Categoria: ${result.category}`
      };
    case 'manage_financial_goal':
      return {
        type: result.actionType,
        title: result.actionType === 'delete_goal'
          ? `Meta removida: ${result.name}`
          : `Meta salva: ${result.goal?.name || ''}`,
        subtitle: result.goal ? `Alvo de ${formatBRL(result.goal.target)}` : ''
      };
    case 'create_manual_transaction':
      return {
        type: 'create_transaction',
        title: `Lançamento registrado: ${formatBRL(result.transaction?.amount || 0)}`,
        subtitle: `${result.transaction?.description || ''} • ${result.transaction?.category || ''}`
      };
    case 'apply_dashboard_filter':
      return {
        type: 'apply_filter',
        title: result.uiAction?.filters?.reset ? 'Filtros do painel limpos' : 'Filtros aplicados ao painel',
        subtitle: result.uiAction?.filters?.reset
          ? 'Exibindo base completa'
          : [result.uiAction?.filters?.category, result.uiAction?.filters?.period, result.uiAction?.filters?.type]
            .filter(Boolean)
            .join(' • ') || 'Painel atualizado'
      };
    default:
      return null;
  }
}

// ============================================================================
// MOTOR AGÊNTICO INTEGRADO (100% FUNCIONAL MESMO SEM CHAVE LLM EXTERNA)
// ============================================================================
async function runBuiltInFinancialAgent(user, message, activeFilters = {}, reqJwt = null, options = {}) {
  const startedAt = Date.now();
  const mode = options.mode === 'agent' ? 'agent' : 'analytical';
  const engineLabel = options.engineLabel || 'Copiloto';
  const rawMsg = String(message || '').trim();
  const normMsg = normalizeText(rawMsg);
  const actionsExecuted = [];
  const toolsUsed = [];
  const toolSnapshots = {};
  let uiAction = null;
  let refreshRequired = false;

  const execTool = async (name, args = {}) => {
    toolsUsed.push(name);
    const res = await executeUserScopedTool(user, name, args, reqJwt);
    toolSnapshots[name] = res;
    const card = buildActionSummaryCard(name, res);
    if (card) actionsExecuted.push(card);
    if (res?.uiAction) uiAction = res.uiAction;
    if (res?.refreshRequired) refreshRequired = true;
    return res;
  };

  const finish = (payload) => {
    const latencyMs = Math.max(1, Date.now() - startedAt);
    const blocks = Array.isArray(payload.uiBlocks) ? [...payload.uiBlocks] : [];
    const queryPreview = payload.queryPreview || '';
    if (mode === 'agent' && queryPreview && !blocks.some((b) => b.type === 'code_block')) {
      blocks.push({
        type: 'code_block',
        title: 'Como calculei',
        language: 'text',
        code: describeCalculation(queryPreview, toolsUsed)
      });
    }
    return {
      reply: payload.reply,
      actionsExecuted,
      uiAction,
      refreshRequired,
      suggestions: payload.suggestions || ['Receita vs. Despesas (6M)', 'Gastos por Categoria', 'Saúde & Metas'],
      uiBlocks: blocks,
      latencyMs,
      trace: buildTracePayload({
        engineLabel,
        latencyMs,
        toolsUsed,
        queryPreview
      })
    };
  };

  // 0.5. AUDITORIA: Verificar classificação de transações existentes (sem mutação acidental)
  const isVerifyClassIntent = (
    (/\b(verifiqu\w*|confir\w*|chequ\w*|audit\w*|valid\w*)\b/.test(normMsg) &&
      /\b(classific\w*|categor\w*|transac\w*|lancament\w*)\b/.test(normMsg)) ||
    /\b(estao|esta|foram|ja\s+estao)\s+(classificad\w*|categorizad\w*)\b/.test(normMsg)
  );

  if (isVerifyClassIntent) {
    const quotedAudit = Array.from(rawMsg.matchAll(/["'“”]([^"'“”]+)["'“”]/g)).map((m) => m[1].trim());
    let term = '';

    if (quotedAudit.length >= 1) {
      const qIdx = rawMsg.indexOf(quotedAudit[0]);
      const statusIdx = rawMsg.search(/\b(?:est[aã]o|est[aá]|foram|j[aá]\s+est[aã]o)\s+(?:classificad|categorizad)/i);
      if (statusIdx < 0 || qIdx < statusIdx) {
        term = quotedAudit[0];
      }
    }

    if (!term) {
      const mNome = rawMsg.match(/(?:com|que\s+tenha[m]?|contendo|possu[ai]m?)\s+(?:o\s+)?nome\s+(?:de|da|do)?\s*["'“”]?([^"'“”,.!?]+?)["'“”]?(?=\s+(?:est[aã]o|est[aá]|foram|j[aá]\s+est[aã]o|tem|t[eê]m|como|para|na\s+categoria|com\s+a\s+categoria)|[?!.]|$)/i);
      const mTx = rawMsg.match(/(?:transa[cç][oõ]es|lan[cç]amentos|compras|gastos|pagamentos|pix)\s+(?:que\s+cont[eê]m|com\s+a\s+descri[cç][aã]o\s+(?:de|da|do)?|contendo|chamadas?|de|da|do|com)\s+["'“”]?([^"'“”,.!?]+?)["'“”]?(?=\s+(?:est[aã]o|est[aá]|foram|j[aá]\s+est[aã]o|tem|t[eê]m|como|para|na\s+categoria|com\s+a\s+categoria)|[?!.]|$)/i);
      term = ((mNome && mNome[1]) || (mTx && mTx[1]) || '').trim();
    }
    term = term.replace(/^["'“”]+|["'“”]+$/g, '').replace(/[?!.,;]+$/, '').trim();

    const expCatMatch =
      rawMsg.match(/(?:classificad[ao]s?|categorizad[ao]s?)\s+(?:como|em|na\s+categoria|para)\s+["'“”]?([^"'“”,.!?]+)["'“”]?/i) ||
      rawMsg.match(/(?:na\s+categoria|com\s+a\s+categoria)\s+["'“”]?([^"'“”,.!?]+)["'“”]?/i);
    let expectedCatRaw = expCatMatch ? expCatMatch[1] : '';
    expectedCatRaw = expectedCatRaw
      .replace(/\s+(?:e\s+)?(?:se\s+n[aã]o|caso\s+n[aã]o|e\s+corrij|e\s+recategoriz).*$/i, '')
      .replace(/^["'“”]+|["'“”]+$/g, '')
      .replace(/[?!.,;]+$/, '')
      .trim();
    const expectedCat = expectedCatRaw ? resolveCanonicalCategory(expectedCatRaw) : null;
    const shouldAutoFix = /\b(corrij\w*|recategoriz\w*|reclassif\w*|ajust\w*|arrum\w*|alter\w*|mud\w*|atualiz\w*)\b/.test(normMsg);

    if (term.length >= 2) {
      const [searchRes, rulesRes] = await Promise.all([
        execTool('search_transactions', { query: term, limit: 50 }),
        execTool('list_categorization_rules')
      ]);

      const normTerm = normalizeText(term);
      const activeRulesForTerm = (rulesRes.rules || []).filter((r) => normalizeText(r.pattern).includes(normTerm));
      const rulesSummary = activeRulesForTerm.length > 0
        ? `\n- **Regras ativas para "${term}" (${activeRulesForTerm.length}):** ` +
          activeRulesForTerm.slice(0, 4).map((r) => `\`${r.pattern}\` → **${r.category}**`).join('; ')
        : `\n- Nenhuma regra automática específica cadastrada ainda para **"${term}"**.`;

      if (searchRes.totalMatches === 0) {
        return finish({
          reply: `Não encontrei transações contendo **"${term}"** na sua base para auditar.`,
          suggestions: ['Receita vs. Despesas (6M)', 'Listar minhas regras']
        });
      }

      const auditQueryPreview = `Fonte: seus lançamentos no FiFlow.
Método: busquei descrições contendo "${term}" e agrupei por categoria para auditar a classificação.`;
      const breakdown = searchRes.categoryBreakdown || [];
      if (expectedCat) {
        const expNorm = normalizeText(expectedCat);
        const matchedBucket = breakdown.find((b) => normalizeText(b.category) === expNorm);
        const matchedCount = matchedBucket ? matchedBucket.count : 0;
        const divergentBuckets = breakdown.filter((b) => normalizeText(b.category) !== expNorm);
        const divergentCount = divergentBuckets.reduce((s, b) => s + b.count, 0);

        if (divergentCount === 0) {
          return finish({
            reply: [
              `Auditoria concluída para **"${term}"**:`,
              `- Todas as **${matchedCount}/${searchRes.totalMatches} transações** encontradas já estão classificadas em **${expectedCat}** (100% conformidade).${rulesSummary}`
            ].join('\n'),
            queryPreview: auditQueryPreview,
            uiBlocks: [{
              type: 'data_table',
              title: `Auditoria "${term}" (${searchRes.totalMatches} em conformidade)`,
              columns: ['Categoria', 'Qtd', 'Total', 'Status'],
              rows: breakdown.map((b) => ({
                cells: [b.category, String(b.count), formatBRL(b.totalAmount), 'Conforme'],
                tone: 'positive'
              }))
            }],
            suggestions: ['Receita vs. Despesas (6M)', 'Listar minhas regras']
          });
        }

        if (shouldAutoFix) {
          const recatRes = await execTool('recategorize_transactions_and_create_rule', {
            pattern: term,
            category: expectedCat,
            createRule: true
          });
          if (recatRes.success) {
            return finish({
              reply: [
                `Auditoria e correção executadas para **"${term}"**:`,
                `- Antes havia **${matchedCount}** em **${expectedCat}** e **${divergentCount}** em outra(s) categoria(s).`,
                `- Agora todas as **${recatRes.affectedCount} transações** foram atualizadas para **${recatRes.category}** e a regra automática foi gravada.`
              ].join('\n'),
              queryPreview: auditQueryPreview,
              suggestions: ['Listar minhas regras', 'Receita vs. Despesas (6M)']
            });
          }
        }

        const divergentRaw = searchRes.items.filter((it) => normalizeText(it.category) !== expNorm);
        const divergentItems = divergentRaw
          .slice(0, 6)
          .map((it) => `- **${it.date}** — ${it.description} (**${formatBRL(Math.abs(it.amount))}**, _${it.category}_)`)
          .join('\n');
        const divergentSummary = divergentBuckets
          .map((b) => `**${b.category}** (${b.count})`)
          .join(', ');

        return finish({
          reply: [
            `Auditoria concluída para **"${term}"** (${searchRes.totalMatches} lançamento(s) encontrados):`,
            `- **${matchedCount} transações** já estão em **${expectedCat}**.`,
            `- **${divergentCount} transação(ões)** estão em outra(s) categoria(s): ${divergentSummary}.${rulesSummary}`,
            divergentItems ? `\n**Lançamentos fora de ${expectedCat}:**\n${divergentItems}` : '',
            `\nSe quiser mover todas para **${expectedCat}** e garantir a regra automática, clique na sugestão abaixo.`
          ].filter(Boolean).join('\n'),
          queryPreview: auditQueryPreview,
          uiBlocks: [{
            type: 'data_table',
            title: `Divergências em "${term}" (${divergentCount} de ${searchRes.totalMatches})`,
            columns: ['Data', 'Descrição', 'Categoria Atual', 'Valor'],
            rows: divergentRaw.slice(0, 8).map((it) => ({
              cells: [it.date, it.description, it.category, formatBRL(Math.abs(it.amount))],
              tone: 'warning'
            }))
          }],
          suggestions: [`Recategorize "${term}" para "${expectedCat}" e crie uma regra`, 'Receita vs. Despesas (6M)']
        });
      }

      const bLines = breakdown
        .map((b) => `- **${b.category}**: **${b.count}** lançamento(s) (${formatBRL(b.totalAmount)})`)
        .join('\n');
      return finish({
        reply: [
          `Auditoria concluída para **"${term}"** (${searchRes.totalMatches} lançamento(s)):`,
          bLines + rulesSummary
        ].join('\n'),
        queryPreview: auditQueryPreview,
        uiBlocks: [{
          type: 'data_table',
          title: `Distribuição de "${term}" (${searchRes.totalMatches})`,
          columns: ['Categoria', 'Qtd', 'Total'],
          rows: breakdown.map((b) => ({
            cells: [b.category, String(b.count), formatBRL(b.totalAmount)],
            tone: 'neutral'
          }))
        }],
        suggestions: ['Listar minhas regras', 'Receita vs. Despesas (6M)']
      });
    }
  }

  // 1. TAREFA: Recategorizar transações + criar regra para entradas futuras
  const isRecatIntent = /\b(recategoriz\w*|reclassific\w*|classifiqu\w*|classificar|alter\w*|mud\w*|pass\w*|mov\w*|troc\w*)\b/.test(normMsg) &&
    !/^\s*(verifiqu\w*|confir\w*|chequ\w*|audit\w*|qual|quais|como\s+est)/.test(normMsg) &&
    !normMsg.includes('orcamento') &&
    !normMsg.includes('meta');

  if (isRecatIntent) {
    let pattern = '';
    let category = '';
    const createRule = !/(sem regra|nao crie regra|apenas desta vez|so desta vez)/.test(normMsg);

    const quoted = Array.from(rawMsg.matchAll(/["'“”]([^"'“”]+)["'“”]/g)).map((m) => m[1].trim());
    if (quoted.length >= 2) {
      pattern = quoted[0];
      category = quoted[1];
    } else {
      const stripped = rawMsg
        .replace(/^(?:por favor[, ]*|pode |queria que |me ajuda a |preciso que )*/i, '')
        .replace(/^(?:recategoriz\w*|reclassif\w*|classifiqu\w*|classificar|alter\w*|mud\w*|pass\w*|mov\w*|troc\w*)\s+/i, '')
        .replace(/^(?:a\s+categoria\s+(?:de|das?|dos?)|(?:(?:a|uma)\s+(?:determinada\s+)?)?s[eé]rie\s+de\s+transa[cç][oõ]es\s*(?:com\s+o\s+nome\s+(?:de|da|do)?|com\s+a\s+descri[cç][aã]o\s+(?:de|da|do)?|de|da|do|das|dos|com|no|na|em|contendo)?|todas?\s+as?\s+(?:transa[cç][oõ]es|compras|despesas|sa[ií]das|entradas|receitas)\s*(?:com\s+o\s+nome\s+(?:de|da|do)?|com\s+a\s+descri[cç][aã]o\s+(?:de|da|do)?|de|da|do|das|dos|com|no|na|em|contendo)?|todos?\s+os?\s+(?:lan[cç]amentos|gastos)\s*(?:com\s+o\s+nome\s+(?:de|da|do)?|com\s+a\s+descri[cç][aã]o\s+(?:de|da|do)?|de|da|do|das|dos|com|no|na|em|contendo)?|(?:as\s+)?(?:transa[cç][oõ]es|compras|despesas|sa[ií]das|entradas|receitas)\s*(?:com\s+o\s+nome\s+(?:de|da|do)?|com\s+a\s+descri[cç][aã]o\s+(?:de|da|do)?|de|da|do|das|dos|com|no|na|em|contendo)?|(?:os\s+)?(?:lan[cç]amentos|gastos)\s*(?:com\s+o\s+nome\s+(?:de|da|do)?|com\s+a\s+descri[cç][aã]o\s+(?:de|da|do)?|de|da|do|das|dos|com|no|na|em|contendo)?)\s*/i, '')
        .replace(/\s+(?:e\s+(?:j[aá]\s+)?cri\w*|e\s+salv\w*|criando\s+uma?\s+regra|para\s+as\s+pr[oó]ximas|sem\s+regra|n[aã]o\s+crie\s+regra|apenas\s+desta\s+vez|s[oó]\s+desta\s+vez).*$/i, '')
        .trim();

      const splitMatch = stripped.match(/^(.+?)\s+(?:para\s+(?:a\s+categoria\s+)?|como\s+(?:a\s+)?categoria\s+|como\s+|em\s+(?:a\s+)?categoria\s+|com\s+(?:a\s+)?categoria\s+|->\s*)(.+)$/i);
      if (splitMatch) {
        pattern = splitMatch[1].replace(/^["'“”]+|["'“”]+$/g, '').trim();
        category = splitMatch[2].replace(/^["'“”]+|["'“”]+$/g, '').replace(/[.!?,;]+$/, '').trim();
      }
    }

    if (pattern && category) {
      const result = await execTool('recategorize_transactions_and_create_rule', {
        pattern,
        category,
        createRule
      });

      if (!result.success) {
        return finish({
          reply: result.message || result.error || `Não foi possível recategorizar "${pattern}".`,
          suggestions: ['Listar minhas regras', 'Buscar transações', 'Receita vs. Despesas (6M)']
        });
      }

      const prevText = result.previousCategories.length > 0
        ? `Antes: ${result.previousCategories.join(', ')}.`
        : '';
      const ruleText = createRule
        ? `Regra automática **gravada no Supabase** para **"${result.pattern}"** → **${result.category}** (novas entradas já entrarão classificadas corretamente).`
        : 'Nenhuma regra permanente foi criada desta vez.';

      return finish({
        reply: [
          `Pronto! Executei a atualização no seu banco de dados:`,
          `- **${result.affectedCount} ${result.affectedCount === 1 ? 'transação atualizada' : 'transações atualizadas'}** para **${result.category}** (volume de **${formatBRL(result.totalVolume)}**). ${prevText}`,
          `- ${ruleText}`,
          `Os gráficos e a tabela do painel já estão sincronizados.`
        ].join('\n'),
        queryPreview: `Fonte: seus lançamentos no FiFlow.
Método: recategorizei os lançamentos contendo "${result.pattern}" para "${result.category}" e salvei a regra automática correspondente.`,
        suggestions: ['Listar minhas regras', 'Gastos por Categoria', 'Receita vs. Despesas (6M)']
      });
    }

    return finish({
      reply: 'Para recategorizar em lote e criar a regra automática, informe o nome da transação e a categoria de destino.\nExemplo: `Recategorize todas as transações de "Hostinger" para "Assinaturas Digitais" e crie uma regra`',
      suggestions: ['Recategorize "Hostinger" para "Assinaturas Digitais" e crie uma regra', 'Listar minhas regras']
    });
  }

  // 2. TAREFA: Excluir regra automática
  const delRuleMatch = rawMsg.match(/(?:exclu\w*|remov\w*|apag\w*|delet\w*)\s+(?:a\s+)?regra\s+(?:de\s+|para\s+)?["'“”]?([^"'“”\n.!?]+)["'“”]?/i);
  if (delRuleMatch) {
    const pattern = delRuleMatch[1].trim();
    const res = await execTool('manage_categorization_rule', { action: 'delete', pattern });
    return finish({
      reply: res.success
        ? `Regra para **"${res.pattern}"** removida com sucesso do banco de dados (${res.removedCount} regra(s) excluída(s)).`
        : (res.message || `Não encontrei nenhuma regra contendo "${pattern}".`),
      queryPreview: `Fonte: suas regras automáticas no FiFlow.
Método: removi a regra contendo "${pattern}".`,
      suggestions: ['Listar minhas regras', 'Receita vs. Despesas (6M)']
    });
  }

  // 3. TAREFA: Criar regra automática explícita
  const addRuleMatch = rawMsg.match(/(?:cri\w*|adicion\w*|cadastr\w*)\s+(?:uma?\s+)?regra\s+(?:para\s+)?["'“”]?(.+?)["'“”]?\s+(?:como|para|em|->)\s+["'“”]?([^"'“”.!?]+)["'“”]?/i);
  if (addRuleMatch) {
    const res = await execTool('manage_categorization_rule', {
      action: 'create',
      pattern: addRuleMatch[1].trim(),
      category: addRuleMatch[2].trim()
    });
    return finish({
      reply: res.success
        ? `Regra automática salva: toda nova transação contendo **"${res.pattern}"** será classificada como **${res.category}**.`
        : (res.error || 'Não foi possível criar a regra.'),
      queryPreview: `Fonte: suas regras automáticas no FiFlow.
Método: salvei a regra "${res.pattern || ''}" → "${res.category || ''}" para as próximas classificações.`,
      suggestions: ['Listar minhas regras', 'Receita vs. Despesas (6M)']
    });
  }

  // 4. TAREFA: Listar regras existentes
  if (/\bregras?\b/.test(normMsg) && /\b(list|mostr|ver|quais|minhas|todas|atuais)\b/.test(normMsg)) {
    const res = await execTool('list_categorization_rules');
    const preview = res.rules.slice(0, 6).map((r) => `- \`${r.pattern}\` → **${r.category}**`).join('\n');
    const rulesQuery = 'Fonte: suas regras automáticas no FiFlow.\nMétodo: listei as regras ativas na sua conta.';
    return finish({
      reply: res.totalRules > 0
        ? `Você possui **${res.totalRules} regras** automáticas ativas para classificação contínua:\n${preview}${res.totalRules > 6 ? `\n... e mais ${res.totalRules - 6} regra(s) na tabela abaixo.` : ''}`
        : 'Você ainda não tem regras personalizadas salvas. Peça para eu recategorizar alguma despesa que já crio a regra automaticamente.',
      queryPreview: rulesQuery,
      uiBlocks: res.totalRules > 0
        ? [{
            type: 'data_table',
            title: `Regras Automáticas (${res.totalRules})`,
            columns: ['Padrão na Descrição', 'Categoria Destino', 'Tipo'],
            rows: res.rules.slice(0, 10).map((r) => ({
              cells: [r.pattern, r.category, r.isRegex ? 'Regex' : 'Texto'],
              tone: 'info'
            }))
          }]
        : [],
      suggestions: ['Recategorize "Hostinger" para "Assinaturas Digitais" e crie uma regra', 'Receita vs. Despesas (6M)']
    });
  }

  // 5. TAREFA: Definir orçamento por categoria
  if (/\b(orcamento|limite|teto)\b/.test(normMsg) && /\b(defin|cri|ajust|coloc|alter|mud|estabelec|salva)\b/.test(normMsg)) {
    const valMatch = rawMsg.match(/R\$\s*([\d.,]+)|(?:de|em)\s+([\d.,]+)/i);
    const catMatch = rawMsg.match(/(?:para(?:\s+a\s+categoria)?|em|na\s+categoria)\s+["'“”]?([^"'“”.!?]+)["'“”]?$/i);
    const monthlyLimit = valMatch ? parseBRLNumber(valMatch[1] || valMatch[2]) : NaN;
    const category = catMatch ? catMatch[1].trim() : '';

    if (monthlyLimit > 0 && category) {
      const res = await execTool('set_category_budget', { category, monthlyLimit });
      if (res.success) {
        const pct = round2((res.spentCurrentMonth / res.monthlyLimit) * 100);
        return finish({
          reply: `Orçamento de **${res.category}** gravado no banco em **${formatBRL(res.monthlyLimit)}/mês**.\nNo mês atual (${formatMonthLabel(res.currentPeriod)}), você já utilizou **${formatBRL(res.spentCurrentMonth)}** (**${fmtPctBR(pct)}%** do limite).`,
          queryPreview: `Fonte: seus orçamentos no FiFlow.
Método: defini o teto de "${res.category}" em ${formatBRL(res.monthlyLimit)}/mês e comparei com o gasto efetivado do mês.`,
          suggestions: ['Saúde & Metas', 'Alertas de economia']
        });
      }
    }
    return finish({
      reply: 'Para definir um orçamento, informe valor e categoria. Exemplo: `Defina orçamento de R$ 1.200 para Supermercado`.',
      suggestions: ['Saúde & Metas', 'Gastos por Categoria']
    });
  }

  // 6. TAREFA: Gerenciar metas financeiras
  if (/\bmetas?\b/.test(normMsg) && /\b(cri|adicion|defin|novo|nova|atualiz|exclu|remov|apag)\b/.test(normMsg)) {
    const isDelete = /\b(exclu|remov|apag|delet)\b/.test(normMsg);
    if (isDelete) {
      const delMeta = rawMsg.match(/meta\s+(?:de\s+|chamada\s+)?["'“”]?([^"'“”.!?]+)["'“”]?/i);
      const res = await execTool('manage_financial_goal', { action: 'delete', name: delMeta ? delMeta[1].trim() : '' });
      return finish({
        reply: res.success ? `Meta **${res.name}** excluída com sucesso.` : (res.error || 'Meta não encontrada.'),
        suggestions: ['Saúde & Metas']
      });
    }

    const valMatch = rawMsg.match(/R\$\s*([\d.,]+)/i) || rawMsg.match(/(?:de|em|para)\s+([\d]+(?:[.,]\d+)?)/i);
    const targetAmount = valMatch ? parseBRLNumber(valMatch[1]) : 0;
    const nameMatch = rawMsg
      .replace(/R\$\s*[\d.,]+/gi, '')
      .match(/meta\s+(?:para\s+|de\s+)?["'“”]?(.+?)["'“”]?(?:\s+(?:de|no valor|com alvo|para)\s*[\d.,]*\s*)?$/i);
    const goalName = nameMatch ? nameMatch[1].replace(/\s+(de|em|para)\s*$/i, '').trim() : '';

    if (goalName && targetAmount > 0) {
      const res = await execTool('manage_financial_goal', {
        action: 'create',
        name: goalName,
        targetAmount
      });
      return finish({
        reply: res.success
          ? `Meta **"${res.goal.name}"** com alvo de **${formatBRL(res.goal.target)}** salva na sua conta!`
          : (res.error || 'Não foi possível salvar a meta.'),
        suggestions: ['Saúde & Metas', 'Receita vs. Despesas (6M)']
      });
    }
  }

  // 7. TAREFA: Registrar lançamento manual (despesa ou receita)
  if (/\b(lanc\w*|registr\w*|adicion\w*|anot\w*|inclu\w*)\b/.test(normMsg) &&
      /\b(despesa|gasto|compra|saida|receita|entrada|ganho|salario)\b/.test(normMsg) &&
      /\d/.test(normMsg)) {
    const isIncome = /\b(receita|entrada|ganho|salario|reembolso)\b/.test(normMsg);
    let cleanMsg = rawMsg;

    const catMatch = cleanMsg.match(/(?:(?:na|em|como|para\s+a?)\s+)?categoria\s+["'“”]?([^"'“”,.!?]+)["'“”]?/i);
    const extractedCategory = catMatch ? catMatch[1].trim() : undefined;
    if (catMatch) {
      cleanMsg = cleanMsg.replace(catMatch[0], ' ');
    }

    const amtMatch = cleanMsg.match(/(?:de\s+|no\s+valor\s+de\s+|por\s+)?R\$\s*([\d.,]+)|(?:de|por)\s+([\d]+(?:[.,]\d{1,2})?)/i);
    const amount = amtMatch ? parseBRLNumber(amtMatch[1] || amtMatch[2]) : NaN;
    if (amtMatch) {
      cleanMsg = cleanMsg.replace(amtMatch[0], ' ');
    }

    cleanMsg = cleanMsg.replace(/\s+/g, ' ').trim();
    const quotedDesc = cleanMsg.match(/["'“”]([^"'“”]+)["'“”]/);
    let description = quotedDesc
      ? quotedDesc[1].trim()
      : cleanMsg
        .replace(/^(?:por favor[, ]*|pode |queria que |me ajuda a |preciso que )*/i, '')
        .replace(/^(?:lan[cç]\w*|registr\w*|adicion\w*|anot\w*|inclu\w*)\s+/i, '')
        .replace(/^(?:uma?|a|o|nov[ao]s?)?\s*(?:despesa|gasto|compra|sa[ií]da|receita|entrada|ganho|sal[aá]rio|lan[cç]amento)\s*/i, '')
        .replace(/^(?:em|no|na|nas|nos|para|com|de|da|do|das|dos|sobre|referente\s+a|descri[cç][aã]o:?|chamada?:?)\s+/i, '')
        .replace(/^["'“”]+|["'“”]+$/g, '')
        .replace(/[.!?,;]+$/, '')
        .replace(/\s+/g, ' ')
        .trim();

    if (amount > 0 && description) {
      const res = await execTool('create_manual_transaction', {
        description,
        amount,
        type: isIncome ? 'income' : 'expense',
        category: extractedCategory
      });
      if (res.success) {
        return finish({
          reply: `Lançamento **${isIncome ? 'de receita' : 'de despesa'}** gravado no banco: **${res.transaction.description}** (${formatBRL(res.transaction.amount)}) em **${res.transaction.category}** (${res.transaction.account}).`,
          queryPreview: `Fonte: seus lançamentos no FiFlow.
Método: registrei "${res.transaction.description}" de ${formatBRL(res.transaction.amount)} em "${res.transaction.category}".`,
          suggestions: ['Receita vs. Despesas (6M)', 'Buscar transações']
        });
      }
    }
  }

  // 8. TAREFA: Aplicar ou limpar filtros no painel
  if (/\b(filtr\w*|limp\w*\s+os?\s+filtros|zer\w*\s+os?\s+filtros|mostr\w*\s+tudo)\b/.test(normMsg)) {
    if (/\b(limp|zer|remov|tirar|todos)\b/.test(normMsg) && normMsg.includes('filtro')) {
      await execTool('apply_dashboard_filter', { reset: true });
      return finish({
        reply: 'Filtros do painel limpos! Agora você está visualizando toda a base consolidada.',
        suggestions: ['Receita vs. Despesas (6M)', 'Gastos por Categoria']
      });
    }

    let matchedPeriod = null;
    const isoMatch = rawMsg.match(/\b(20\d{2}-\d{2})\b/);
    if (isoMatch) {
      matchedPeriod = isoMatch[1];
    } else {
      for (const [mWord, mNum] of Object.entries(MONTH_NAME_TO_NUM)) {
        if (new RegExp(`\\b${mWord}\\b`).test(normMsg)) {
          const yearMatch = rawMsg.match(/\b(20\d{2})\b/);
          const yr = yearMatch ? yearMatch[1] : String(new Date().getFullYear());
          matchedPeriod = `${yr}-${mNum}`;
          break;
        }
      }
    }

    const catExtract = rawMsg.match(/(?:categoria|por)\s+["'“”]?([^"'“”.!?]+)["'“”]?$/i);
    const maybeCat = catExtract && !matchedPeriod ? resolveCanonicalCategory(catExtract[1].trim()) : null;

    await execTool('apply_dashboard_filter', {
      period: matchedPeriod,
      category: maybeCat
    });

    return finish({
      reply: `Filtro aplicado no painel${matchedPeriod ? ` para **${formatMonthLabel(matchedPeriod)}**` : ''}${maybeCat ? ` na categoria **${maybeCat}**` : ''}. Os cards e gráficos foram atualizados.`,
      suggestions: ['Limpar filtros do painel', 'Receita vs. Despesas (6M)']
    });
  }

  // 8.5. ANÁLISE VISUAL (Generative UI): quanto entrou/saiu/sobrou por mês
  if (
    (/\b(compar\w*|evoluc\w*|desempenho|margem|historico|economia)\b/.test(normMsg) && /\b(receita|despesa|mes|meses|fluxo|liquida|entrou|saiu|sobrou)\b/.test(normMsg)) ||
    /\b(receita|entrou)\s*(?:vs\.?|x|versus)\s*(despesa|saiu)/i.test(normMsg) ||
    /\bultim\w*\s+\d+\s+mes/i.test(normMsg)
  ) {
    const mMatch = normMsg.match(/(\d+)\s*m\b|(\d+)\s*mes(?:es)?/);
    const monthsReq = mMatch ? Math.max(3, Math.min(12, Number(mMatch[1] || mMatch[2]))) : 6;
    const mc = await execTool('get_monthly_comparison', { months: monthsReq, period: activeFilters?.period });
    const monthly = buildMonthlyComparisonResponse(mc);
    return finish({
      reply: monthly.reply,
      queryPreview: monthly.queryPreview,
      uiBlocks: monthly.uiBlocks,
      suggestions: ['Projeção próximos 3 meses', 'Gastos por Categoria', 'Assinaturas e parcelas']
    });
  }

  // 9. ANÁLISE: Orçamentos, Metas e Termômetro de Saúde Financeira
  if (/\b(orcamentos?|metas?|tetos?|termometro|saude\s+financeira)\b/.test(normMsg) && !isInterpretiveIntent(rawMsg)) {
    const [data, ov] = await Promise.all([
      execTool('list_budgets_and_goals'),
      execTool('get_financial_overview', { period: activeFilters?.period })
    ]);
    const bLines = data.budgets.length > 0
      ? data.budgets.map((b) => `- **${b.category}**: ${formatBRL(b.spentCurrentMonth)} / ${formatBRL(b.monthlyLimit)} (**${fmtPctBR(b.usedPct)}%**)`).join('\n')
      : '- Nenhum orçamento mensal cadastrado ainda.';
    const gLines = data.goals.length > 0
      ? data.goals.map((g) => `- **${g.name}**: ${formatBRL(g.currentAmount)} / ${formatBRL(g.targetAmount)} (**${fmtPctBR(g.progressPct)}%**)`).join('\n')
      : '- Nenhuma meta cadastrada ainda.';

    let gaugeBlock;
    if (data.goals.length > 0) {
      const topGoal = data.goals[0];
      gaugeBlock = {
        type: 'goal_gauge',
        title: `Meta: ${topGoal.name}`,
        pct: Math.max(0, Math.min(100, topGoal.progressPct)),
        statusLabel: topGoal.progressPct >= 80 ? 'Reta Final' : (topGoal.progressPct >= 40 ? 'Em Evolução' : 'Início'),
        tone: topGoal.progressPct >= 60 ? 'positive' : 'info',
        rows: [
          { label: 'Alvo cadastrado', value: topGoal.targetAmount, format: 'currency', tone: 'neutral' },
          { label: 'Acumulado atual', value: topGoal.currentAmount, format: 'currency', tone: 'positive' },
          { label: 'Falta atingir', value: Math.max(0, round2(topGoal.targetAmount - topGoal.currentAmount)), format: 'currency', tone: 'info' }
        ]
      };
    } else if (data.budgets.length > 0) {
      const topBudget = [...data.budgets].sort((a, b) => b.usedPct - a.usedPct)[0];
      gaugeBlock = {
        type: 'goal_gauge',
        title: `Uso do Teto: ${topBudget.category}`,
        pct: Math.max(0, Math.min(100, topBudget.usedPct)),
        statusLabel: topBudget.usedPct > 100 ? 'Acima do Teto' : (topBudget.usedPct >= 80 ? 'Atenção' : 'Controlado'),
        tone: topBudget.usedPct > 100 ? 'negative' : (topBudget.usedPct >= 80 ? 'warning' : 'positive'),
        rows: [
          { label: 'Teto mensal', value: topBudget.monthlyLimit, format: 'currency', tone: 'neutral' },
          { label: 'Gasto no mês', value: topBudget.spentCurrentMonth, format: 'currency', tone: topBudget.usedPct > 100 ? 'negative' : 'positive' },
          { label: 'Saldo disponível', value: round2(topBudget.monthlyLimit - topBudget.spentCurrentMonth), format: 'currency', tone: 'info' }
        ]
      };
    } else {
      gaugeBlock = {
        type: 'goal_gauge',
        title: `Termômetro do Mês (${formatMonthLabel(ov.period)})`,
        pct: Math.max(0, Math.min(100, ov.committedPct)),
        statusLabel: ov.committedPct <= 70 ? 'Saudável' : (ov.committedPct <= 90 ? 'Atenção' : 'Crítico'),
        tone: ov.committedPct <= 70 ? 'positive' : (ov.committedPct <= 90 ? 'warning' : 'negative'),
        rows: [
          { label: 'Entradas do mês', value: ov.income, format: 'currency', tone: 'positive' },
          { label: 'Saídas comprometidas', value: ov.expense, format: 'currency', tone: 'warning' },
          { label: `Economia líquida (${fmtPctBR(ov.savingsRatePct)}%)`, value: ov.netSavings, format: 'currency', tone: ov.netSavings >= 0 ? 'positive' : 'negative' }
        ]
      };
    }

    const extraBlocks = [gaugeBlock];
    if (data.budgets.length > 0 || data.goals.length > 0) {
      extraBlocks.push({
        type: 'data_table',
        title: 'Orçamentos e Metas Ativas',
        columns: ['Item / Categoria', 'Realizado', 'Alvo / Teto', 'Progresso'],
        rows: [
          ...data.budgets.map((b) => ({
            cells: [`Orçamento: ${b.category}`, formatBRL(b.spentCurrentMonth), formatBRL(b.monthlyLimit), `${fmtPctBR(b.usedPct)}%`],
            tone: b.usedPct > 100 ? 'warning' : 'positive'
          })),
          ...data.goals.map((g) => ({
            cells: [`Meta: ${g.name}`, formatBRL(g.currentAmount), formatBRL(g.targetAmount), `${fmtPctBR(g.progressPct)}%`],
            tone: 'info'
          }))
        ]
      });
    }

    return finish({
      reply: [
        `**Saúde Financeira, Orçamentos e Metas (${formatMonthLabel(data.currentPeriod)}):**`,
        `- Comprometimento atual: **${fmtPctBR(ov.committedPct)}%** das entradas (**${formatBRL(ov.netSavings)}** economizados no mês).`,
        `\n**Orçamentos:**\n${bLines}\n\n**Metas Financeiras:**\n${gLines}`
      ].join('\n'),
      queryPreview: 'Fonte: seus orçamentos e metas no FiFlow.\nMétodo: comparei cada teto/meta com o gasto e o acumulado atuais.',
      uiBlocks: extraBlocks,
      suggestions: ['Defina orçamento de R$ 1.200 para Supermercado', 'Receita vs. Despesas (6M)']
    });
  }

  // 10. ANÁLISE: Assinaturas, recorrências e parcelamentos
  if (RECURRING_INTENT_RE.test(normMsg)) {
    const rec = await execTool('detect_recurring_and_subscriptions');
    const nextChargeText = (item) => (item.nextChargeDate
      ? `, próxima cobrança estimada em **${formatDateBR(item.nextChargeDate)}**`
      : (item.latestDate ? `, última cobrança em ${formatDateBR(item.latestDate)}` : ''));
    const topRec = rec.recurring.slice(0, 5)
      .map((r) => `- **${r.sampleDescription}** (${r.category}): média **${formatBRL(r.avgMonthlyAmount)}**/mês (${r.monthsCount} meses${nextChargeText(r)})`).join('\n');
    const topInst = rec.installments.slice(0, 4)
      .map((p) => `- **${p.sampleDescription}**: **${formatBRL(p.amount)}**/mês (parcela ${p.currentInstallment}/${p.totalInstallments}${nextChargeText(p)})`).join('\n');
    // Próximas cobranças: só datas futuras estimadas (computeNextChargeDate
    // devolve null para recorrência antiga), ordenadas da mais próxima.
    const todayISO = new Date().toISOString().slice(0, 10);
    const nextCharges = [
      ...rec.recurring.map((r) => ({ name: r.sampleDescription, amount: r.avgMonthlyAmount, date: r.nextChargeDate })),
      ...rec.installments.map((p) => ({ name: p.sampleDescription, amount: p.amount, date: p.nextChargeDate }))
    ]
      .filter((c) => c.date && c.date > todayISO)
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, 5)
      .map((c) => `- **${formatDateBR(c.date)}** — ${c.name}: **${formatBRL(c.amount)}**`).join('\n');
    const totalMonthlyCommitment = round2(rec.estimatedMonthlyFixedRecurring + rec.estimatedMonthlyInstallments);

    const tableRows = [
      ...rec.recurring.slice(0, 6).map((r) => ({
        cells: [r.sampleDescription, r.category, `${formatBRL(r.avgMonthlyAmount)}/mês`, r.nextChargeDate ? `Próx. ${formatDateBR(r.nextChargeDate)}` : `${r.monthsCount} meses`],
        tone: r.isFixedValue ? 'info' : 'neutral'
      })),
      ...rec.installments.slice(0, 4).map((p) => ({
        cells: [p.sampleDescription, p.category, `${formatBRL(p.amount)}/mês`, p.nextChargeDate ? `Parc. ${p.currentInstallment}/${p.totalInstallments} • ${formatDateBR(p.nextChargeDate)}` : `Parc. ${p.currentInstallment}/${p.totalInstallments}`],
        tone: 'warning'
      }))
    ];

    return finish({
      reply: [
        `Identifiquei **${rec.recurringCount} despesas recorrentes** e **${rec.installmentsCount} parcelamentos ativos**:`,
        (rec.recurringCount === 0 && rec.installmentsCount === 0)
          ? 'Não encontrei assinaturas, contas fixas nem parcelamentos nos lançamentos dos últimos 6 meses. Se você tem alguma assinatura, confira se ela aparece nos lançamentos (descrição e categoria) e tente de novo após sincronizar.'
          : `- Compromisso mensal recorrente fixo estimado: **${formatBRL(rec.estimatedMonthlyFixedRecurring)}** (**${formatBRL(rec.estimatedAnnualFixedRecurring)}/ano**).`,
        (rec.recurringCount > 0 || rec.installmentsCount > 0)
          ? `- Total mensal estimado (recorrências fixas + parcelamentos): **${formatBRL(totalMonthlyCommitment)}/mês**.`
          : '',
        nextCharges ? `\n**Próximas cobranças estimadas:**\n${nextCharges}` : '',
        rec.recurringCount > 0 ? `\n**Principais recorrências:**\n${topRec}` : '',
        rec.installmentsCount > 0 ? `\n**Parcelamentos identificados (${formatBRL(rec.estimatedMonthlyInstallments)}/mês):**\n${topInst}` : ''
      ].filter(Boolean).join('\n'),
      queryPreview: 'Fonte: seus lançamentos efetivados no FiFlow.\nMétodo: procurei cobranças que se repetem em meses diferentes para achar assinaturas e parcelamentos.',
      uiBlocks: [
        {
          type: 'kpi_grid',
          items: [
            { label: 'Recorrências Fixas/Mês', value: rec.estimatedMonthlyFixedRecurring, format: 'currency', deltaText: `${rec.recurringCount} ativas`, tone: 'info' },
            { label: 'Custo Anual Fixo', value: rec.estimatedAnnualFixedRecurring, format: 'currency', deltaText: 'Compromisso 12M', tone: 'warning' },
            { label: 'Parcelamentos/Mês', value: rec.estimatedMonthlyInstallments, format: 'currency', deltaText: `${rec.installmentsCount} parcelamentos`, tone: 'neutral' }
          ]
        },
        ...(tableRows.length > 0
          ? [{
              type: 'data_table',
              title: 'Recorrências & Parcelamentos Detectados',
              columns: ['Descrição', 'Categoria', 'Valor Médio', 'Frequência'],
              rows: tableRows
            }]
          : [])
      ],
      suggestions: ['Alertas de economia', 'Gastos por Categoria']
    });
  }

  // 11. ANÁLISE AVANÇADA: Previsão, projeção 3M, alertas e oportunidades de economia
  if (/\b(alerta\w*|economiz\w*|cort\w*|onde.*reduz\w*|previs\w*|projec\w*|tendencia|deficit|proximos\s+3\s+meses)\b/.test(normMsg) && !isInterpretiveIntent(rawMsg)) {
    const [forecast, catData] = await Promise.all([
      execTool('get_cashflow_forecast_and_alerts'),
      execTool('analyze_spending_by_category', { topN: 5 })
    ]);
    const alertBullets = forecast.alerts.length > 0
      ? forecast.alerts.map((a) => `- ${a}`).join('\n')
      : '- Nenhum desvio crítico detectado neste mês.';
    const topCats = catData.ranking.slice(0, 3)
      .map((c) => `- **${c.category}**: **${formatBRL(c.amount)}** (${fmtPctBR(c.sharePct)}% das saídas)`).join('\n');

    return finish({
      reply: [
        `**Previsão e Alertas (${formatMonthLabel(forecast.currentPeriod)}):**`,
        `- Média 6 meses: entradas de **${formatBRL(forecast.avgMonthlyIncome6m)}**, saídas de **${formatBRL(forecast.avgMonthlyExpense6m)}** e saldo projetado de **${formatBRL(forecast.projectedMonthlySavings)}**/mês.`,
        `\n**Pontos de atenção:**\n${alertBullets}`,
        `\n**Onde focar cortes / revisão:**\n${topCats}`
      ].join('\n'),
      queryPreview: 'Fonte: seu histórico efetivado no FiFlow.\nMétodo: projetei os próximos meses a partir de quanto entrou e saiu nos meses recentes.',
      uiBlocks: [
        ...(forecast.projectedNext3Months?.length
          ? [{
              type: 'projection_cards',
              title: 'Projeção Financeira (Próximos 3 Meses)',
              items: forecast.projectedNext3Months
            }]
          : []),
        ...(catData.ranking?.length
          ? [{
              type: 'category_bars',
              title: 'Principais Categorias para Otimização',
              subtitle: `Total no mês: ${formatBRL(catData.totalExpense)}`,
              totalAmount: catData.totalExpense,
              items: catData.ranking.slice(0, 5)
            }]
          : [])
      ],
      suggestions: ['Receita vs. Despesas (6M)', 'Assinaturas e parcelas']
    });
  }

  // 12. ANÁLISE: Ranking / Maiores gastos / Distribuição por Categorias
  if (/\b(ranking|maiores\s+(gastos|despesas)|top\s+\d*\s*categorias?|gastos?\s+por\s+categoria|distribuic\w*\s+por\s+categoria|onde\s+(eu\s+)?gast\w*|para onde\s+(foi|vai)\s+(meu\s+)?dinheiro)\b/.test(normMsg) &&
      !isInterpretiveIntent(rawMsg) &&
      !normMsg.includes('quanto gastei na ') &&
      !normMsg.includes('quanto gastei no ') &&
      !normMsg.includes('quanto gastei em ')) {
    const catData = await execTool('analyze_spending_by_category', { topN: 6, period: activeFilters?.period });
    const lines = catData.ranking.map((c, idx) => {
      const deltaStr = c.deltaVsPrevPct !== null && c.deltaVsPrevPct !== undefined ? ` (${fmtPctBR(c.deltaVsPrevPct, { signed: true })}% vs. anterior)` : '';
      return `${idx + 1}. **${c.category}**: **${formatBRL(c.amount)}** — ${fmtPctBR(c.sharePct)}% (${c.count} lanç.)${deltaStr}`;
    }).join('\n');

    return finish({
      reply: catData.ranking.length > 0
        ? `**Maiores gastos em ${formatMonthLabel(catData.periods[0])}** (total **${formatBRL(catData.totalExpense)}**):\n${lines}`
        : `Não há despesas registradas no período selecionado.`,
      queryPreview: `Fonte: seus lançamentos efetivados no FiFlow.
Método: somei as saídas por categoria em ${catData.periods[0] || 'o período'} e ordenei da maior para a menor.`,
      uiBlocks: catData.ranking.length > 0
        ? [{
            type: 'category_bars',
            title: `Distribuição por Categoria (${formatMonthLabel(catData.periods[0])})`,
            subtitle: `Total: ${formatBRL(catData.totalExpense)}`,
            totalAmount: catData.totalExpense,
            items: catData.ranking
          }]
        : [],
      suggestions: ['Receita vs. Despesas (6M)', 'Assinaturas e parcelas']
    });
  }

  // 13. ANÁLISE: Saldos, Contas e Faturas
  if ((/\bcarteira\b/.test(normMsg) || /\bsaldos?\b[^.]{0,25}\bcontas\b/.test(normMsg) || /\bsaldo\s+bancario\b/.test(normMsg)) &&
      !/\bresumo\b/.test(normMsg)) {
    const ov = await execTool('get_financial_overview');
    const accLines = ov.accounts.map((a) => {
      const tag = a.type === 'credit' ? 'Fatura' : 'Saldo';
      return `- **${a.name}** (${tag}): **${formatBRL(a.balance)}**`;
    }).join('\n');
    return finish({
      reply: [
        `**Posição consolidada das suas ${ov.accountsCount} contas:**`,
        `- Saldo disponível em contas bancárias: **${formatBRL(ov.consolidatedBankBalance)}**`,
        `- Total de faturas de cartão: **${formatBRL(ov.totalCreditBills)}**`,
        `\n${accLines}`
      ].join('\n'),
      queryPreview: 'Fonte: suas contas e cartões conectados no FiFlow.\nMétodo: li saldos e faturas atuais de cada conta/cartão.',
      uiBlocks: [
        {
          type: 'kpi_grid',
          items: [
            { label: 'Saldo Bancário', value: ov.consolidatedBankBalance, format: 'currency', deltaText: `${ov.accountsCount} conta(s)`, tone: 'positive' },
            { label: 'Faturas de Cartão', value: ov.totalCreditBills, format: 'currency', deltaText: 'Consolidado', tone: 'warning' },
            { label: 'Base Sincronizada', value: ov.totalTransactionsInBase, format: 'number', deltaText: `${ov.activeRulesCount} regras`, tone: 'info' }
          ]
        },
        ...(ov.accounts.length > 0
          ? [{
              type: 'data_table',
              title: `Contas & Cartões Conectados (${ov.accountsCount})`,
              columns: ['Conta', 'Instituição', 'Tipo', 'Valor'],
              rows: ov.accounts.map((a) => ({
                cells: [a.name, a.bank, a.type === 'credit' ? 'Cartão' : 'Conta', formatBRL(a.balance)],
                tone: a.type === 'credit' ? 'warning' : 'positive'
              }))
            }]
          : [])
      ],
      suggestions: ['Receita vs. Despesas (6M)', 'Gastos por Categoria']
    });
  }

  // 14. ANÁLISE: Busca específica / "Quanto gastei em X?" / "Mostre transações de X"
  const looksLikeSpecificQuery = /\b(quanto|gastei|comprei|paguei|busqu\w*|procur\w*|encontr\w*|mostr\w*|list\w*|transac\w*|lancament\w*)\b/.test(normMsg) &&
    !/\b(resumo|diagnostico|saude|geral|tudo|mes)\b/.test(normMsg);

  if (looksLikeSpecificQuery) {
    const cleanedQuery = rawMsg
      .replace(/[?!.]+$/g, '')
      .replace(/\b(quanto\s+(?:eu\s+)?gastei|quanto\s+paguei|quanto\s+foi|qual\s+(?:foi\s+)?o\s+gasto|busque|busca|procure|encontre|mostre|liste|ver)\b/gi, '')
      .replace(/\b(todas?\s+as?\s+transa[cç][oõ]es|todos?\s+os?\s+lan[cç]amentos|minhas?\s+compras|os\s+gastos|gastos|despesas|compras)\b/gi, '')
      .replace(/^\s*(?:com|em|na|no|nas|nos|de|da|do|das|dos|sobre|para)\s+/i, '')
      .replace(/^["'“”]+|["'“”]+$/g, '')
      .trim();

    if (cleanedQuery.length >= 2) {
      let searchRes = await execTool('search_transactions', { query: cleanedQuery, limit: 12 });
      if (searchRes.totalMatches === 0) {
        searchRes = await execTool('search_transactions', { category: cleanedQuery, limit: 12 });
      }
      if (searchRes.totalMatches > 0) {
        const sampleLines = searchRes.items.slice(0, 6)
          .map((t) => `- **${t.date}** — ${t.description} (**${formatBRL(Math.abs(t.amount))}**, _${t.category}_)`).join('\n');
        return finish({
          reply: [
            `Encontrei **${searchRes.totalMatches} lançamento(s)** para **"${cleanedQuery}"**:`,
            searchRes.totalExpense > 0 ? `- Total em saídas: **${formatBRL(searchRes.totalExpense)}**` : '',
            searchRes.totalIncome > 0 ? `- Total em entradas: **${formatBRL(searchRes.totalIncome)}**` : '',
            `\n**Mais recentes:**\n${sampleLines}`
          ].filter(Boolean).join('\n'),
          queryPreview: `Fonte: seus lançamentos no FiFlow.
Método: busquei descrições contendo "${cleanedQuery}" e mostrei as mais recentes.`,
          uiBlocks: [{
            type: 'data_table',
            title: `Lançamentos "${cleanedQuery}" (${searchRes.totalMatches})`,
            columns: ['Data', 'Descrição', 'Categoria', 'Valor'],
            rows: searchRes.items.slice(0, 8).map((it) => ({
              cells: [it.date, it.description, it.category, formatBRL(Math.abs(it.amount))],
              tone: it.type === 'income' ? 'positive' : 'neutral'
            }))
          }],
          suggestions: [`Recategorize "${cleanedQuery}" para "Assinaturas Digitais" e crie uma regra`, 'Receita vs. Despesas (6M)']
        });
      }
      return finish({
        reply: `Não encontrei transações para **"${cleanedQuery}"** na sua base (${ctxMessageFallbackHint(activeFilters)}). Tente outro termo da descrição ou peça o ranking de categorias.`,
        suggestions: ['Gastos por Categoria', 'Receita vs. Despesas (6M)']
      });
    }
  }

  // 15. DEFAULT / DIAGNÓSTICO COMPLETO DO MÊS / AJUDA
  const [ov, cats, alerts] = await Promise.all([
    execTool('get_financial_overview', { period: activeFilters?.period }),
    execTool('analyze_spending_by_category', { period: activeFilters?.period, topN: 3 }),
    execTool('get_cashflow_forecast_and_alerts')
  ]);

  const topCatText = cats.ranking.slice(0, 3)
    .map((c) => `**${c.category}** (${formatBRL(c.amount)}, ${fmtPctBR(c.sharePct)}%)`)
    .join(', ');
  const firstAlert = alerts.alerts[0] ? `\n- **Ponto de atenção:** ${alerts.alerts[0]}` : '';

  const diagBlocks = [
    {
      type: 'kpi_grid',
      items: [
        {
          label: `Entradas (${formatMonthLabel(ov.period)})`,
          value: ov.income,
          format: 'currency',
          deltaText: ov.incomeDeltaPct !== null ? `${ov.incomeDeltaPct >= 0 ? '↑ ' : '↓ '}${fmtPctBR(ov.incomeDeltaPct, { signed: true })}% vs. ant.` : 'Mês atual',
          tone: ov.incomeDeltaPct === null ? 'neutral' : (ov.incomeDeltaPct >= 0 ? 'positive' : 'negative')
        },
        {
          label: `Saídas (${formatMonthLabel(ov.period)})`,
          value: ov.expense,
          format: 'currency',
          deltaText: ov.expenseDeltaPct !== null ? `${ov.expenseDeltaPct <= 0 ? '↓ ' : '↑ '}${fmtPctBR(ov.expenseDeltaPct, { signed: true })}% vs. ant.` : `${fmtPctBR(ov.committedPct)}% da renda`,
          tone: ov.expenseDeltaPct === null ? 'warning' : (ov.expenseDeltaPct <= 0 ? 'positive' : 'warning')
        },
        {
          label: 'Economia Líquida',
          value: ov.netSavings,
          format: 'currency',
          deltaText: `${fmtPctBR(ov.savingsRatePct)}% poupado`,
          tone: ov.netSavings >= 0 ? 'positive' : 'negative'
        }
      ]
    }
  ];

  if (Array.isArray(ov.last6Months) && ov.last6Months.length > 0) {
    diagBlocks.push({
      type: 'monthly_chart',
      title: `Entrou vs. saiu por mês (${ov.window6m?.label || `${ov.last6Months.length} meses`})`,
      subtitle: `${ov.window6m?.isPartialCurrentMonth ? `${formatMonthLabel(ov.window6m.endPeriod)} parcial até ${formatDateBR(ov.window6m.partialThroughDate)} • ` : ''}linha azul = taxa de economia do mês • toque ou use o teclado nas barras para inspecionar cada mês`,
      series: ov.last6Months,
      highlightIndex: ov.highlightIndex6m ?? (ov.last6Months.length - 1),
      csvFilename: 'fiflow_diagnostico_6m.csv'
    });
  }

  return finish({
    reply: [
      `**Diagnóstico Financeiro (${formatMonthLabel(ov.period)}):**`,
      `- **Entradas:** **${formatBRL(ov.income)}** | **Saídas:** **${formatBRL(ov.expense)}**`,
      `- **Economia líquida:** **${formatBRL(ov.netSavings)}** (${fmtPctBR(ov.committedPct)}% comprometido)`,
      topCatText ? `- **Top 3 despesas:** ${topCatText}` : '',
      firstAlert,
      `\nVocê também pode pedir tarefas diretas, como: _"Recategorize todas as transações de Hostinger para Assinaturas Digitais e crie uma regra"_.`
    ].filter(Boolean).join('\n'),
    queryPreview: `Fonte: lançamentos efetivados da sua base no FiFlow (mesmo modelo do Painel).
Método: somei quanto entrou e saiu em ${formatMonthLabel(ov.period)} e nos meses da janela ${ov.window6m?.label || 'recente'}, sem transferências nem pagamento de fatura.`,
    uiBlocks: diagBlocks,
    suggestions: ['Gastos por Categoria', 'Saúde & Metas', 'Assinaturas e parcelas']
  });
}

function ctxMessageFallbackHint(activeFilters) {
  if (activeFilters?.period && activeFilters.period !== 'all') {
    return `filtro ativo: ${activeFilters.period}`;
  }
  return 'sua base financeira';
}

// ============================================================================
// INTEGRAÇÃO COM LLMs CONFIGURADOS NO BANCO (TOOL CALLING)
// ============================================================================
async function runExternalLlmAgent(user, message, history, activeFilters, cfg, reqJwt, mode = 'analytical') {
  const startedAt = Date.now();
  const llmDeadlineMs = startedAt + LLM_TOTAL_BUDGET_MS;
  const { provider, apiKey, model } = cfg;
  const systemPrompt = buildSystemPrompt(user, activeFilters, cfg.contextNote || '');
  const actionsExecuted = [];
  const toolsUsed = [];
  const toolSnapshots = {};
  let uiAction = null;
  let refreshRequired = false;

  const invokeTool = async (name, rawArgs) => {
    let args = {};
    try {
      args = typeof rawArgs === 'string' ? JSON.parse(rawArgs || '{}') : (rawArgs || {});
    } catch { args = {}; }
    toolsUsed.push(name);
    const result = await executeUserScopedTool(user, name, args, reqJwt);
    toolSnapshots[name] = result;
    const card = buildActionSummaryCard(name, result);
    if (card) actionsExecuted.push(card);
    if (result?.uiAction) uiAction = result.uiAction;
    if (result?.refreshRequired) refreshRequired = true;
    return result;
  };

  const finalizeExternal = (reply) => {
    const latencyMs = Math.max(1, Date.now() - startedAt);
    const queryPreview = describeCalculation('', toolsUsed);
    return {
      reply,
      actionsExecuted,
      uiAction,
      refreshRequired,
      latencyMs,
      uiBlocks: deriveUiBlocksFromToolSnapshots(toolSnapshots, mode, queryPreview),
      trace: buildTracePayload({
        engineLabel: `${provider} • ${model}`,
        latencyMs,
        toolsUsed,
        queryPreview
      })
    };
  };

  if (provider === 'gemini') {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const contents = (Array.isArray(history) ? history.slice(-6) : []).map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: String(m.content || '') }]
    }));
    contents.push({ role: 'user', parts: [{ text: String(message) }] });

    const tools = [{
      functionDeclarations: AI_TOOL_DEFINITIONS.map((t) => ({
        name: t.name,
        description: t.description,
        parameters: t.parameters
      }))
    }];

    for (let round = 0; round < 4; round++) {
      const data = await fetchLlmJsonWithDeadline(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents,
          tools
        })
      }, llmDeadlineMs);
      if (!data || data.__providerError) return null;
      const parts = data.candidates?.[0]?.content?.parts || [];
      const fnCalls = parts.filter((p) => p.functionCall);
      if (fnCalls.length === 0) {
        const text = parts.map((p) => p.text || '').join('').trim();
        if (!text) return null;
        return finalizeExternal(text);
      }

      contents.push({ role: 'model', parts });
      const fnResponses = [];
      for (const p of fnCalls) {
        const resObj = await invokeTool(p.functionCall.name, p.functionCall.args);
        fnResponses.push({
          functionResponse: {
            name: p.functionCall.name,
            response: { result: resObj }
          }
        });
      }
      contents.push({ role: 'user', parts: fnResponses });
    }
    return null;
  }

  if (provider === 'anthropic') {
    const messages = (Array.isArray(history) ? history.slice(-6) : []).map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: String(m.content || '')
    }));
    messages.push({ role: 'user', content: String(message) });
    const tools = AI_TOOL_DEFINITIONS.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters
    }));

    for (let round = 0; round < 4; round++) {
      const data = await fetchLlmJsonWithDeadline(PROVIDER_ENDPOINTS.anthropic, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model,
          max_tokens: 1024,
          system: systemPrompt,
          messages,
          tools
        })
      }, llmDeadlineMs);
      if (!data || data.__providerError) return null;
      const blocks = Array.isArray(data.content) ? data.content : [];
      const toolUses = blocks.filter((b) => b.type === 'tool_use');
      if (toolUses.length === 0) {
        const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
        if (!text) return null;
        return finalizeExternal(text);
      }

      messages.push({ role: 'assistant', content: blocks });
      const results = [];
      for (const tu of toolUses) {
        const resObj = await invokeTool(tu.name, tu.input);
        results.push({
          type: 'tool_result',
          tool_use_id: tu.id,
          content: JSON.stringify(resObj)
        });
      }
      messages.push({ role: 'user', content: results });
    }
    return null;
  }

  // OpenAI / Groq / DeepSeek / Ollama local chat completions with function calling
  const defaultEndpoint = PROVIDER_ENDPOINTS[provider] || PROVIDER_ENDPOINTS.openai;
  let endpoint = defaultEndpoint;
  if (provider === 'ollama') {
    const checked = validateByokBaseUrl('ollama', cfg.baseUrl);
    if (!checked.ok) return null;
    const resolved = await assertPublicHttpsUrlResolvesPublic(checked.url);
    if (!resolved.ok) return null;
    endpoint = `${resolved.url}/v1/chat/completions`;
    var ollamaPinnedEndpoint = endpoint;
  }
  const messages = [{ role: 'system', content: systemPrompt }];
  (Array.isArray(history) ? history.slice(-6) : []).forEach((m) => {
    messages.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '') });
  });
  messages.push({ role: 'user', content: String(message) });

  const tools = AI_TOOL_DEFINITIONS.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters
    }
  }));

  for (let round = 0; round < 4; round++) {
    const reqHeaders = { 'Content-Type': 'application/json' };
    if (apiKey) reqHeaders.Authorization = `Bearer ${apiKey}`;
    const payload = { model, messages, tools, tool_choice: 'auto', temperature: 0.3 };
    // GPT-6 Luna com tools no Chat Completions exige reasoning_effort
    // 'none' (log produção 27/12/2026: HTTP 400 invalid_request_error
    // param=reasoning_effort, caindo para o motor nativo).
    if (provider === 'openai' && /^gpt-6/i.test(String(model || ''))) payload.reasoning_effort = 'none';
    let data = typeof ollamaPinnedEndpoint !== 'undefined' && ollamaPinnedEndpoint
      ? await (async () => {
          const r = await fetchPublicHttpsPinned(ollamaPinnedEndpoint, { method: 'POST', headers: reqHeaders, body: JSON.stringify(payload) });
          if (!r.ok) return { __providerError: true, status: r.status || 0, code: '', param: '' };
          return r.json().catch(() => null);
        })()
      : await fetchLlmJsonWithDeadline(endpoint, {
          method: 'POST', headers: reqHeaders, body: JSON.stringify(payload)
        }, llmDeadlineMs);
    // HTTP 400 por parâmetro: ajusta só o parâmetro nomeado e retenta
    // (temperature removido; reasoning_effort='none'), sem trocar chave/modelo.
    for (let attempt = 0; attempt < 2 && data?.__providerError && data.status === 400 && provider === 'openai'; attempt++) {
      if (data.param === 'temperature' && 'temperature' in payload) delete payload.temperature;
      else if (data.param === 'reasoning_effort' && payload.reasoning_effort !== 'none') payload.reasoning_effort = 'none';
      else if (data.param && data.param in payload) delete payload[data.param];
      else break;
      data = await fetchLlmJsonWithDeadline(endpoint, {
        method: 'POST', headers: reqHeaders, body: JSON.stringify(payload)
      }, llmDeadlineMs);
    }
    if (!data || data.__providerError) return null;
    const msg = data.choices?.[0]?.message;
    if (!msg) return null;

    if (!Array.isArray(msg.tool_calls) || msg.tool_calls.length === 0) {
      const reply = String(msg.content || '').trim();
      if (!reply) return null;
      return finalizeExternal(reply);
    }

    messages.push(msg);
    for (const tc of msg.tool_calls) {
      const resObj = await invokeTool(tc.function?.name, tc.function?.arguments);
      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: JSON.stringify(resObj)
      });
    }
  }
  return null;
}


// ---- Contexto das conversas (híbrido): thread no Supabase + resumo
// rolante determinístico + preferências explícitas. Controle do
// usuário por comandos determinísticos; apagar exige confirmação
// digitada e tem desfazer (soft-delete). Nada aqui chama IA.
async function handleContextIntent(user, intent, body) {
  const base = {
    engineMode: 'native-agent', activeModel: 'fiflow-analytical', mode: 'agent',
    rlsEnforced: true, uiBlocks: [], actionsExecuted: [], contextStats: null,
    conversationId: body?.conversationId || null,
    suggestions: ['Resumo do mês', 'O que você lembra?', 'Minhas conversas']
  };
  try {
    if (intent.tool === 'context_list') {
      const convs = await listConversations(user.id, 10);
      const lines = convs.map((c, i) => `${i + 1}. ${c.title} — ${c.message_count || 0} mensagem(ns), última em ${formatDateBR(String(c.last_message_at || '').slice(0, 10))}`);
      return { ...base, reply: convs.length
        ? ['**Conversas guardadas do Copiloto** (cada chat tem seu contexto; conversa nova não mistura com a anterior)', ...lines, '', `Guardo por ${CONTEXT_LIMITS.retentionDays} dias, sem senha/cartão/CPF/chave. Preferências duráveis só as que você pediu com "lembre que...". Você pode exportar ou apagar quando quiser.`].join('\n')
        : 'Ainda não há conversa guardada. A partir de agora, cada chat guarda seu contexto por ' + CONTEXT_LIMITS.retentionDays + ' dias; conversa nova começa limpa, sem perder suas preferências.',
        interactiveActions: [
          { type: 'download_context', label: 'Exportar meu contexto' },
          ...(convs.length ? [{ type: 'send_prompt', label: 'Apagar todas as conversas', prompt: 'apague todas as minhas conversas' }] : [])
        ] };
    }
    if (intent.tool === 'context_export') {
      return { ...base, reply: 'Pronto: toque em **Exportar meu contexto** para baixar um arquivo com suas conversas guardadas e preferências. Nada foi alterado.',
        interactiveActions: [{ type: 'download_context', label: 'Exportar meu contexto', primary: true }] };
    }
    if (intent.tool === 'context_delete_all_preview' || intent.tool === 'context_delete_current_preview') {
      const all = intent.tool === 'context_delete_all_preview';
      const convs = await listConversations(user.id, CONTEXT_LIMITS.maxConversationsPerUser);
      const count = all ? convs.length : (body?.conversationId ? 1 : 0);
      if (!count) return { ...base, reply: all ? 'Não há conversa guardada para apagar.' : 'Esta conversa ainda não foi guardada, então não há o que apagar.' };
      const phrase = all ? 'APAGAR TODAS AS CONVERSAS' : 'APAGAR ESTA CONVERSA';
      return { ...base, reply: `**Prévia — nada foi apagado ainda.**\n\n${all ? `${count} conversa(s) guardada(s)` : 'Esta conversa'} sai${all ? 'm' : ''} do contexto do Copiloto. Suas preferências ("lembre que...") e seus dados financeiros não mudam. Dá para desfazer por ${CONTEXT_LIMITS.undoDeleteDays} dias.\n\nPara confirmar, toque no botão ou digite exatamente: ${phrase}`,
        interactiveActions: [{ type: 'send_prompt', label: all ? 'Confirmar: apagar todas' : 'Confirmar: apagar esta', prompt: phrase, primary: true }] };
    }
    if (intent.tool === 'context_delete_all_confirm' || intent.tool === 'context_delete_current_confirm') {
      const all = intent.tool === 'context_delete_all_confirm';
      const removed = await softDeleteConversations(user.id, all ? null : body?.conversationId);
      return { ...base, conversationId: null, reply: removed
        ? `Apaguei ${removed} conversa(s) do contexto. Suas preferências e dados financeiros continuam intactos. Se foi engano, peça "desfazer apagar conversas" em até ${CONTEXT_LIMITS.undoDeleteDays} dias.`
        : 'Não encontrei conversa guardada para apagar. Nada foi alterado.',
        interactiveActions: removed ? [{ type: 'send_prompt', label: 'Desfazer apagar conversas', prompt: 'desfazer apagar conversas' }] : [] };
    }
    if (intent.tool === 'context_undo_delete') {
      const restored = await undoDeleteConversations(user.id);
      return { ...base, reply: restored ? `Restaurei ${restored} conversa(s) apagada(s). O contexto voltou como estava.` : 'Não há conversa apagada recente para restaurar.' };
    }
    if (intent.tool === 'context_ephemeral_on') {
      return { ...base, reply: 'Combinado: **modo efêmero ligado** neste aparelho. As próximas conversas não serão guardadas; vale só o contexto da aba aberta. Suas preferências já guardadas continuam valendo. Para voltar, peça "volte a guardar as conversas".',
        interactiveActions: [{ type: 'set_context_mode', label: 'Ligar modo efêmero', mode: 'ephemeral', primary: true }] };
    }
    if (intent.tool === 'context_ephemeral_off') {
      return { ...base, reply: 'Pronto: volto a guardar o contexto de cada conversa neste aparelho, com retenção de ' + CONTEXT_LIMITS.retentionDays + ' dias e controle seu para listar, exportar e apagar.',
        interactiveActions: [{ type: 'set_context_mode', label: 'Guardar conversas', mode: 'persistent', primary: true }] };
    }
  } catch (err) {
    console.warn('[FiFlow Copiloto IA] Contexto indisponível:', err.message);
    return { ...base, degraded: true, reply: 'Não consegui acessar o contexto guardado agora. Seus dados e preferências não foram alterados; tente novamente em instantes.' };
  }
  return null;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-FiFlow-Signed-Out');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const signedOutHdr = String(req.headers?.['x-fiflow-signed-out'] || '').trim().toLowerCase();
    if (signedOutHdr === 'true' || signedOutHdr === '1') {
      return res.status(401).json({ error: 'Sessão encerrada pelo usuário' });
    }

    const reqJwt = extractBearerToken(req);
    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return res.status(401).json({ error: 'Usuário não autenticado' });
    }
    if (reqJwt && user.isLocalSession) {
      return res.status(401).json({ error: 'Token de autenticação inválido ou expirado' });
    }

    // Contexto guardado: leitura/exportação pelo próprio usuário.
    if (req.method === 'GET' && req.query?.context) {
      try {
        if (req.query.context === 'latest') {
          const latest = await latestConversation(user.id).catch(() => null);
          return res.status(200).json({ conversation: latest });
        }
        if (req.query.context === 'list') {
          return res.status(200).json({ conversations: await listConversations(user.id, 30) });
        }
        if (req.query.context === 'export') {
          const rawStore = await getUserStore(user.id).catch(() => null);
          const data = await exportContext(user.id, rawStore?.copilotPreferences || []);
          res.setHeader('Content-Disposition', 'attachment; filename="fiflow-copiloto-contexto.json"');
          return res.status(200).json(data);
        }
      } catch (err) {
        console.warn('[FiFlow Copiloto IA] Leitura de contexto falhou:', err.message);
        return res.status(200).json({ conversation: null, conversations: [], degraded: true });
      }
    }

    // Controle de contexto + gravação da troca. Comandos de contexto
    // não são gravados (apagar não pode recriar a conversa). Modo
    // efêmero não grava nada. Falha ao gravar nunca derruba a resposta.
    if (req.method === 'POST') {
      const ctxBody = req.body && typeof req.body === 'object' ? req.body : {};
      const ctxMessage = String(ctxBody.message || '').trim();
      const ctxIntent = ctxMessage && !ctxBody.copilotAction ? parseContextIntent(ctxMessage) : null;
      if (ctxIntent) {
        const payload = await handleContextIntent(user, ctxIntent, ctxBody);
        if (payload) return res.status(200).json(payload);
      }
      // Gate 0/comercial: Copiloto (determinístico ou IA) é recurso Pro.
      // Controles de privacidade/contexto acima continuam acessíveis para
      // qualquer plano; nenhuma leitura/escrita financeira roda sem gate.
      const gateStore = await getUserStore(user.id, false, {
        sharedReadOnly: true,
        staleFallback: true,
        timeoutMs: copilotReadStoreTimeoutMs()
      }).catch(() => ({}));
      await hydrateStoreEntitlementsFromDb(gateStore || {}, user);
      const copilotGate = checkFeatureAccess(gateStore || {}, user.id, 'ai_consultant');
      if (!copilotGate.allowed) {
        return res.status(403).json({
          error: copilotGate.reason,
          code: copilotGate.code,
          plan: copilotGate.plan,
          requiredPlan: copilotGate.requiredPlan
        });
      }
      if (ctxMessage && !ctxBody.copilotAction && ctxBody.contextMode !== 'ephemeral') {
        let conversation = null;
        try {
          conversation = await ensureConversation(user.id, ctxBody.conversationId, ctxMessage);
        } catch (err) {
          console.warn('[FiFlow Copiloto IA] Não abriu conversa p/ contexto:', err.message);
        }
        if (conversation?.id) {
          const originalJson = res.json.bind(res);
          let recorded = false;
          res.json = async (payload) => {
            if (!recorded && payload && typeof payload === 'object' && payload.reply && !payload.degraded
              && (!res.statusCode || res.statusCode === 200)) {
              recorded = true;
              payload = { ...payload, conversationId: conversation.id };
              try {
                await recordExchange(user.id, conversation, ctxMessage, payload.reply);
              } catch (err) {
                console.warn('[FiFlow Copiloto IA] Não gravou contexto:', err.message);
              }
            }
            return originalJson(payload);
          };
        }
      }
    }

    // Parcial Fase 1 (24/12/2026) — Recorrências é consulta determinística
    // sobre os dados do próprio usuário: responde direto pelo motor nativo,
    // SEM passar por config do provedor, entitlements/quota de IA, save do
    // store nem estatísticas de contexto. Antes, essa sequência de chamadas
    // sequenciais ao Supabase (cada uma com timeout próprio de 8–15s, com o
    // store completo transferido várias vezes) estourava o deadline da rota
    // com dados reais e o usuário recebia a mensagem degradada mesmo com a
    // aba "Assinaturas e recorrências" carregando normalmente — e uma chave
    // de IA inválida/quota esgotada também não pode bloquear um resumo que
    // não usa IA. Auth continua obrigatória (acima); se nem o motor nativo
    // conseguir carregar os dados, degrada com mensagem útil (200).

    // Copiloto agente determinístico: leitura executa direto; escrita vira
    // prévia exata e só executa após confirmação do usuário no cartão.
    // Não depende de provedor/chave de IA nem consome quota de IA.
    if (req.method === 'POST') {
      const agentBody = req.body && typeof req.body === 'object' ? req.body : {};
      const agentMessage = String(agentBody.message || '').trim();
      const copilotAction = agentBody.copilotAction && typeof agentBody.copilotAction === 'object' ? agentBody.copilotAction : null;
      const intent = copilotAction ? { tool: '__action__', args: {} } : parseCopilotIntent(agentMessage);
      if (intent) {
        const startedAt = Date.now();
        const respond = (payload) => res.status(200).json({
          engineMode: 'native-agent', activeModel: 'fiflow-analytical',
          mode: agentBody.mode === 'agent' ? 'agent' : 'analytical',
          rlsEnforced: true, latencyMs: Math.max(1, Date.now() - startedAt),
          uiBlocks: [], actionsExecuted: [], contextStats: null,
          suggestions: ['Resumo do mês', 'Contas a pagar', 'Pendências para organizar'],
          ...payload
        });
        try {
          if (intent.tool === 'forbidden') {
            return respond({ reply: 'Isso eu não faço pelo Copiloto: pagar no banco, conectar/desconectar banco, senha, 2FA e plano/cobrança têm fluxo próprio e seguro nas telas do FiFlow. Posso consultar, organizar e preparar ações aqui dentro com sua confirmação.' });
          }
          if (intent.tool === 'needs_clarity') {
            return respond({ reply: intent.args?.composite
              ? 'Entendi que são várias tarefas juntas, mas uma delas eu não reconheci — não executei nenhuma. Separe de 2 a 4 tarefas com ; usando pedidos completos, ex.: defina o orçamento de Supermercado em R$ 800; cadastre uma conta a pagar Luz de R$ 150 com vencimento 10/01/2027. Aí eu mostro um único cartão de prévia com Confirmar e Cancelar.'
              : 'Consigo fazer isso aqui dentro. Só preciso saber **qual lançamento e o que muda** para mostrar a prévia exata antes de executar. Toque num modelo e complete, ou escreva do seu jeito: “ajuste a categoria do Uber para Transporte”, “altere o valor do Mercado para R$ 180”, “marque a conta Luz como paga”.',
              interactiveActions: [
                {type:'send_prompt',label:'Ajustar categoria',prompt:'ajuste a categoria do '},
                {type:'send_prompt',label:'Organizar pendências',prompt:'organize minhas pendências com segurança'},
                {type:'send_prompt',label:'Identificar pessoas',prompt:'identificar pessoas'}
              ] });
          }
          // Leitura conhecida é sempre do motor local/agente, mesmo que o
          // cliente ainda mande model cloud de uma sessão antiga: IA externa
          // nunca é o padrão e nem é consultada aqui. Leitura usa o cache
          // (sem force), sem clone profundo e com timeout curto + fallback
          // para a cópia em cache. Escrita/prévia/confirmação mantém base
          // fresca (force) e clone profundo, porque muta e persiste.
          const isWritePath = Boolean(copilotAction) || COPILOT_WRITE_TOOLS.has(intent.tool) || ['confirm_latest','cancel_latest','undo_latest'].includes(intent.tool);
          if (intent.tool === 'ai_shadow_preview' && !copilotAction) {
            // Mesmo cálculo de POST safe-ops preview-ai-shadow, sobre clone
            // profundo de base fresca. buildShadowPreview pode preencher
            // cache/fila NO CLONE; nada é persistido, nenhum cartão de
            // aplicar é criado e nenhuma categoria muda.
            const rawShadowStore = await getUserStore(user.id, true);
            if (!rawShadowStore || !Array.isArray(rawShadowStore.transactions)) {
              return respond({ reply: 'Não encontrei sua base de transações agora para montar a prévia em sombra. Nada foi alterado.', degraded: true });
            }
            const shadowStore = normalizeStoreShape(JSON.parse(JSON.stringify(rawShadowStore)), user.id);
            if (!checkCopilotRateLimit(shadowStore)) {
              return res.status(429).json({ error: 'Muitas ações do Copiloto em pouco tempo. Aguarde um minuto e tente de novo.' });
            }
            const shadow = await buildShadowPreview(shadowStore);
            const formatted = formatAiShadowPreview(shadow);
            return respond({ reply: formatted.reply, copilotData: formatted.data, interactiveActions: [] });
          }
          if (!isWritePath) {
            let rawReadStore = null;
            try {
              // Frescor/lista de bancos: a store JSON não traz
              // _connections; hidrata de bank_connections em paralelo
              // (somente leitura) para Atenção hoje citar banco parado
              // (PicPay) e declarar totais parciais.
              const [loadedStore, bankConnections] = await Promise.all([
                getUserStore(user.id, false, {
                  sharedReadOnly: true,
                  staleFallback: true,
                  timeoutMs: copilotReadStoreTimeoutMs()
                }),
                getUserBankConnections(user.id).catch(() => [])
              ]);
              rawReadStore = loadedStore && typeof loadedStore === 'object'
                ? { ...loadedStore, _connections: bankConnections }
                : loadedStore;
            } catch (readStoreErr) {
              console.error('[FiFlow Copiloto IA] Leitura determinística sem store:', readStoreErr?.message || readStoreErr);
            }
            if (!rawReadStore || typeof rawReadStore !== 'object') {
              return respond({
                reply: 'Não consegui carregar seus dados agora para responder. Tente novamente em instantes.',
                degraded: true, errorCode: 'COPILOT_READ_STORE_UNAVAILABLE'
              });
            }
            const readStore = copilotReadStore(rawReadStore, user.id);
            if (!checkCopilotRateLimit(readStore)) {
              return res.status(429).json({ error: 'Muitas ações do Copiloto em pouco tempo. Aguarde um minuto e tente de novo.' });
            }
            // Dispensas/ajustes do Radar (localStorage do cliente) para a
            // contagem de pendências bater com a tela; validação/limites
            // ficam em runCopilotRead.
            const radarContext = agentBody.radarContext && typeof agentBody.radarContext === 'object'
              ? agentBody.radarContext
              : {};
            const read = runCopilotRead(readStore, intent.tool, {
              ...intent.args,
              radarDismissedIds: Array.isArray(radarContext.dismissedIds) ? radarContext.dismissedIds : undefined,
              radarSettings: radarContext.settings && typeof radarContext.settings === 'object'
                ? radarContext.settings
                : undefined
            });
            return respond({ reply: read.reply, copilotData: read.data || null, interactiveActions: Array.isArray(read.interactiveActions) ? read.interactiveActions : [] });
          }
          const rawAgentStore = await getUserStore(user.id, true);
          if (!rawAgentStore || typeof rawAgentStore !== 'object') {
            return respond({ reply: 'Não encontrei sua base de dados agora. Tente novamente em instantes.', degraded: true });
          }
          const agentStore = normalizeStoreShape(JSON.parse(JSON.stringify(rawAgentStore)), user.id);
          if (!checkCopilotRateLimit(agentStore)) {
            return res.status(429).json({ error: 'Muitas ações do Copiloto em pouco tempo. Aguarde um minuto e tente de novo.' });
          }
          const persistAgent = async () => {
            agentStore.meta = { ...(agentStore.meta || {}), lastCloudSavedAt: new Date().toISOString() };
            const saved = await persistFullUserDataToSupabase(user, agentStore);
            if (!saved.ok) throw new Error('Falha ao gravar a ação do Copiloto.');
          };
          if (['confirm_latest','cancel_latest','undo_latest'].includes(intent.tool)) {
            const wanted = intent.tool==='undo_latest' ? 'executed' : 'pending';
            const latest = (agentStore.copilotActions||[]).find(a=>a.status===wanted && String(a.userId)===String(user.id) && (wanted!=='pending' || Date.parse(a.expiresAt)>Date.now()));
            if (!latest) return respond({ reply: intent.tool==='undo_latest' ? 'Não há ação executada recente para desfazer. Posso preparar um novo ajuste agora: diga qual lançamento e o que muda.' : 'Não há prévia aguardando confirmação. Diga o ajuste que eu preparo o cartão na hora, ex.: “ajuste a categoria do Uber para Transporte”.' });
            if (intent.tool==='confirm_latest') {
              const {action,idempotent}=confirmCopilotAction(agentStore,latest.id,{userId:user.id,confirmationText:intent.args?.confirmationText||latest.preview?.requiresTypedConfirmation||''});
              await persistAgent();
              return respond({reply:`${action.result?.summary||'Ação executada.'}${idempotent?' (já estava executada; não repeti)':''} Registrado no histórico; dá para desfazer.`,copilotAction:publicCopilotAction(action),refreshRequired:true});
            }
            if (intent.tool==='cancel_latest') {
              const {action}=cancelCopilotAction(agentStore,latest.id,{userId:user.id});await persistAgent();
              return respond({reply:'Ação cancelada. Nada foi alterado.',copilotAction:publicCopilotAction(action)});
            }
            const {action}=undoCopilotAction(agentStore,latest.id,{userId:user.id});await persistAgent();
            return respond({reply:`Desfeito: ${action.preview?.title||'ação do Copiloto'}. Dados restaurados.`,copilotAction:publicCopilotAction(action),refreshRequired:true});
          }
          if (copilotAction) {
            const type = String(copilotAction.type || '');
            const actionId = String(copilotAction.actionId || '');
            if (type === 'confirm') {
              const { action, idempotent } = confirmCopilotAction(agentStore, actionId, {
                userId: user.id, confirmationText: String(copilotAction.confirmationText || '')
              });
              await persistAgent();
              return respond({
                reply: `${action.result?.summary || 'Ação executada.'}${idempotent ? ' (já estava executada; não repeti)' : ''} Ficou registrado no histórico do Copiloto e você pode desfazer no cartão abaixo.`,
                copilotAction: publicCopilotAction(action), refreshRequired: true,
                actionsExecuted: [{ title: action.preview?.title || 'Ação do Copiloto', subtitle: action.result?.summary || '' }]
              });
            }
            if (type === 'cancel') {
              const { action } = cancelCopilotAction(agentStore, actionId, { userId: user.id });
              await persistAgent();
              return respond({ reply: 'Ação cancelada. Nada foi alterado.', copilotAction: publicCopilotAction(action) });
            }
            if (type === 'undo') {
              const { action } = undoCopilotAction(agentStore, actionId, { userId: user.id });
              await persistAgent();
              return respond({ reply: `Desfeito: ${action.preview?.title || 'ação do Copiloto'}. Seus dados voltaram ao estado anterior.`, copilotAction: publicCopilotAction(action), refreshRequired: true });
            }
            return res.status(400).json({ error: 'Ação do Copiloto desconhecida.' });
          }
          if (COPILOT_WRITE_TOOLS.has(intent.tool)) {
            if (intent.tool === 'organize_safe_batch') {
              // Processa fila pós-sync (Luna só no resíduo, por comerciante).
              // Falha da IA degrada para determinístico; nunca bloqueia.
              try { await processAiCategorizationQueue(agentStore); } catch (e) { console.warn('[AI Categorization] Luna indisponível, prévia determinística:', e?.message || e); }
            }
            const action = proposeCopilotAction(agentStore, intent.tool, intent.args, user.id);
            await persistAgent();
            const p = action.preview;
            return respond({
              reply: `Preparei a ação, mas **ainda não executei**. Confira a prévia exata abaixo: ${p.count} item(ns), total ${formatBRL(p.total || 0)}. Confirme para executar ou cancele sem alterar nada.`,
              copilotAction: publicCopilotAction(action)
            });
          }
          return respond({ reply: 'Não reconheci essa tarefa do Copiloto. Posso resumir o mês, buscar lançamentos, listar contas a pagar e organizar pendências.', degraded: true });
        } catch (agentErr) {
          if (['AMBIGUOUS','NOT_FOUND','PLUGGY_PROTECTED'].includes(agentErr.code)) {
            return respond({ reply: agentErr.message, interactiveActions: (agentErr.candidates||[]).map(c=>({type:'send_prompt',label:c.label,prompt:c.prompt})) });
          }
          const status = ['PREVIEW_STALE', 'CONFIRMATION_MISMATCH', 'EXPIRED', 'NOT_PENDING'].includes(agentErr.code) ? 409
            : agentErr.code === 'FORBIDDEN' ? 403 : 400;
          return res.status(status).json({ error: agentErr.message || 'Não consegui preparar essa ação.', code: agentErr.code || null, expectedConfirmation: agentErr.expectedConfirmation || null });
        }
      }
    }

    if (req.method === 'POST') {
      const earlyBody = req.body && typeof req.body === 'object' ? req.body : {};
      const earlyMessage = String(earlyBody.message || '').trim();
      if (earlyMessage && isRecurringIntent(earlyMessage)) {
        const earlyMode = earlyBody.mode === 'agent' ? 'agent' : 'analytical';
        const earlyFilters = earlyBody.activeFilters && typeof earlyBody.activeFilters === 'object'
          ? earlyBody.activeFilters
          : {};
        try {
          const nativeRes = await runBuiltInFinancialAgent(user, earlyMessage, earlyFilters, reqJwt, {
            mode: earlyMode,
            engineLabel: 'Copiloto'
          });
          return res.status(200).json({
            reply: nativeRes.reply,
            engineMode: 'native-agent',
            activeModel: 'fiflow-analytical',
            mode: earlyMode,
            rlsEnforced: true,
            latencyMs: nativeRes.latencyMs,
            trace: nativeRes.trace,
            uiBlocks: nativeRes.uiBlocks || [],
            actionsExecuted: nativeRes.actionsExecuted || [],
            uiAction: nativeRes.uiAction || null,
            refreshRequired: Boolean(nativeRes.refreshRequired),
            contextStats: null,
            suggestions: nativeRes.suggestions || ['Receita vs. Despesas (6M)', 'Gastos por Categoria', 'Saúde & Metas']
          });
        } catch (nativeErr) {
          console.error('[FiFlow Copiloto IA] Motor nativo (Recorrências) falhou:', nativeErr);
          return res.status(200).json({
            reply: 'Não consegui consultar suas assinaturas e parcelamentos agora porque não foi possível carregar seus lançamentos. Tente novamente em instantes; se persistir, sincronize suas contas e tente de novo.',
            engineMode: 'native-agent',
            activeModel: 'fiflow-analytical',
            mode: earlyMode,
            rlsEnforced: true,
            degraded: true,
            uiBlocks: [],
            actionsExecuted: [],
            suggestions: ['Recorrências', 'Receita vs. Despesas (6M)', 'Gastos por Categoria']
          });
        }
      }
    }

    const [aiCfg, rawStore] = await Promise.all([
      getSystemConfig('ai_engine').catch(() => null),
      getUserStore(user.id).catch(() => null)
    ]);
    const store = rawStore && typeof rawStore === 'object' ? rawStore : {};
    await hydrateStoreEntitlementsFromDb(store, user);
    const effectiveSub = resolveEffectiveSubscription(store, user.id);
    const byokActive = hasActiveByok(store, effectiveSub.effectivePlan);
    const byokCfg = byokActive ? store.byokConfig : null;

    // Sem config salva/BYOK, infere o provedor pela chave presente no
    // ambiente. Antes o padrão era sempre 'openai' e a primeira chave
    // encontrada (ex.: GEMINI_API_KEY) era enviada ao endpoint da OpenAI,
    // que respondia 401 — o provedor configurado nunca era usado.
    const envProviderKey = {
      openai: process.env.OPENAI_API_KEY,
      gemini: process.env.GEMINI_API_KEY,
      anthropic: process.env.ANTHROPIC_API_KEY
    };
    const inferredProvider = envProviderKey.openai ? 'openai'
      : (envProviderKey.gemini ? 'gemini' : (envProviderKey.anthropic ? 'anthropic' : 'openai'));
    const provider = byokCfg
      ? String(byokCfg.provider || 'openai').toLowerCase()
      : String(process.env.AI_PROVIDER || aiCfg?.provider || inferredProvider).toLowerCase();
    const apiKey = byokCfg
      ? decryptByokKey(String(byokCfg.apiKey || '').trim())
      : String(aiCfg?.apiKey || envProviderKey[provider] || process.env.AI_API_KEY || '').trim();
    const cloudModel = byokCfg
      ? resolveModel(provider, byokCfg.model || (provider === 'ollama' ? 'llama3.1' : ''))
      : resolveModel(provider, process.env.AI_MODEL || aiCfg?.model || '');
    const hasProviderReady = Boolean(apiKey || (byokCfg && provider === 'ollama' && validateByokBaseUrl('ollama', byokCfg.baseUrl).ok));

    if (req.method === 'GET') {
      const rawId = String(user.id);
      const contextStats = await getUserAiContextStats(user, reqJwt).catch(() => null);
      const aiAllowance = checkAiRequestAllowance(store, user.id);
      const availableModels = [
        { id: 'fiflow-analytical', label: 'Copiloto FiFlow', provider: 'managed', badge: 'Sua base' }
      ];
      if (hasProviderReady && aiAllowance.allowed) {
        availableModels.push({
          id: `cloud:${cloudModel}`,
          label: `${cloudModel} (${byokActive ? `BYOK ${provider}` : provider})`,
          provider,
          badge: byokActive ? 'BYOK Ilimitado' : 'Nuvem'
        });
      }
      // Copiloto único, sem seletor: o padrão é sempre o motor local/agente.
      // IA externa configurada continua listada em availableModels, mas
      // nunca vira o padrão (era isso que fazia o front mandar model cloud
      // até para leitura conhecida como "resumo do mês").
      const defaultModel = 'fiflow-analytical';

      return res.status(200).json({
        active: aiAllowance.allowed,
        rlsEnforced: true,
        userIdMasked: `${rawId.slice(0, 6)}...${rawId.slice(-4)}`,
        engineMode: 'native-agent',
        defaultModel,
        availableModels,
        plan: effectiveSub.effectivePlan,
        aiAllowance,
        byokActive,
        contextStats
      });
    }

    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Método não permitido' });
    }

    const aiAllowance = checkAiRequestAllowance(store, user.id);
    if (!aiAllowance.allowed) {
      const statusCode = aiAllowance.code === 'AI_MONTHLY_QUOTA_REACHED' ? 429 : 403;
      return res.status(statusCode).json({
        error: aiAllowance.reason,
        ...aiAllowance
      });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const message = String(body.message || '').trim();
    const history = Array.isArray(body.history) ? body.history : [];
    const activeFilters = body.activeFilters && typeof body.activeFilters === 'object' ? body.activeFilters : {};
    const requestedMode = body.mode === 'agent' ? 'agent' : 'analytical';
    const requestedModel = String(body.model || '').trim();

    if (!message) {
      return res.status(400).json({ error: 'Informe uma mensagem ou tarefa para o Copiloto IA.' });
    }

    // 1. LLM em nuvem ou BYOK (OpenAI, Anthropic, Gemini, Ollama) com Tool Calling
    // Recorrências/assinaturas é consulta determinística: vai direto ao motor
    // nativo (passo 2), sem depender do provedor externo estar configurado,
    // responder a tempo ou acertar o loop de ferramentas.
    // Copiloto único: leitura/ação conhecida já foi resolvida acima pelo
    // motor determinístico (prévia/confirmação/undo) e recorrências também.
    // O que sobra é análise/interpretação livre: aí o modelo configurado
    // (padrão GPT-6 Luna) interpreta e redige usando só ferramentas do
    // servidor — números vêm das ferramentas canônicas e escrita continua
    // bloqueada sem confirmação. Falha do provedor cai para o motor nativo.
    const allowCloud = hasProviderReady && !isRecurringIntent(message);
    if (allowCloud) {
      try {
        // Janela limitada ao modelo: resumo da conversa + preferências
        // explícitas + últimas mensagens truncadas. Histórico inteiro
        // nunca vai (custo quadrático); conversa nova não mistura.
        // Em modo efêmero vale só a janela da aba, sanitizada.
        let modelContext = buildModelContext({
          preferences: store.copilotPreferences || [],
          messages: history
        });
        if (body.contextMode !== 'ephemeral' && body.conversationId) {
          const win = await loadConversationWindow(user.id, body.conversationId).catch(() => null);
          if (win && (win.summary || win.messages.length)) {
            modelContext = buildModelContext({
              summary: win.summary,
              preferences: store.copilotPreferences || [],
              messages: win.messages
            });
          }
        }
        const llmRes = await runExternalLlmAgent(
          user,
          message,
          modelContext.history,
          activeFilters,
          { provider, apiKey, model: cloudModel, baseUrl: byokCfg?.baseUrl || '', contextNote: modelContext.systemNote },
          reqJwt,
          requestedMode
        );
        if (llmRes && llmRes.reply) {
          try { recordUsageIncrement(store, byokActive ? 'aiByokRequestsCount' : 'aiManagedRequestsCount', 1); } catch { }
          if (rawStore) await saveUserStore(user.id, store).catch(() => {});
          const contextStats = await getUserAiContextStats(user, reqJwt).catch(() => null);
          return res.status(200).json({
            reply: llmRes.reply,
            engineMode: byokActive ? 'byok-agent' : 'llm-agent',
            activeModel: `cloud:${cloudModel}`,
            mode: requestedMode,
            rlsEnforced: true,
            bypassedByByok: byokActive,
            latencyMs: llmRes.latencyMs,
            trace: llmRes.trace,
            uiBlocks: llmRes.uiBlocks || [],
            actionsExecuted: llmRes.actionsExecuted || [],
            uiAction: llmRes.uiAction || null,
            refreshRequired: Boolean(llmRes.refreshRequired),
            contextStats,
            suggestions: ['Receita vs. Despesas (6M)', 'Gastos por Categoria', 'Saúde & Metas']
          });
        }
      } catch (llmErr) {
        console.warn('[FiFlow Copiloto IA] Fallback para motor do banco:', llmErr.message);
      }
    }

    // 2. Copiloto único (motor nativo/agente) sobre a base do usuário
    let nativeRes;
    try {
      nativeRes = await runBuiltInFinancialAgent(user, message, activeFilters, reqJwt, {
        mode: requestedMode,
        engineLabel: 'Copiloto'
      });
    } catch (nativeErr) {
      // Degrada com mensagem útil em vez de HTTP 500 genérico: o usuário
      // entende o que aconteceu e o que tentar, e o erro real fica no log.
      console.error('[FiFlow Copiloto IA] Motor nativo falhou:', nativeErr);
      return res.status(200).json({
        reply: isRecurringIntent(message)
          ? 'Não consegui consultar suas assinaturas e parcelamentos agora porque não foi possível carregar seus lançamentos. Tente novamente em instantes; se persistir, sincronize suas contas e tente de novo.'
          : 'Não consegui concluir essa consulta agora porque não foi possível carregar seus dados. Tente novamente em instantes.',
        engineMode: 'native-agent',
        activeModel: 'fiflow-analytical',
        mode: requestedMode,
        rlsEnforced: true,
        degraded: true,
        uiBlocks: [],
        actionsExecuted: [],
        suggestions: ['Recorrências', 'Receita vs. Despesas (6M)', 'Gastos por Categoria']
      });
    }
    try { recordUsageIncrement(store, byokActive ? 'aiByokRequestsCount' : 'aiManagedRequestsCount', 1); } catch { }
    if (rawStore) await saveUserStore(user.id, store).catch(() => {});
    // Estatísticas de contexto são acessórias: se a recarga falhar, a resposta
    // já pronta não pode virar erro 500 (era um dos caminhos do resíduo).
    const contextStats = await getUserAiContextStats(user, reqJwt).catch(() => null);
    return res.status(200).json({
      reply: nativeRes.reply,
      engineMode: 'native-agent',
      activeModel: 'fiflow-analytical',
      mode: requestedMode,
      rlsEnforced: true,
      latencyMs: nativeRes.latencyMs,
      trace: nativeRes.trace,
      uiBlocks: nativeRes.uiBlocks || [],
      actionsExecuted: nativeRes.actionsExecuted || [],
      uiAction: nativeRes.uiAction || null,
      refreshRequired: Boolean(nativeRes.refreshRequired),
      contextStats,
      suggestions: nativeRes.suggestions || ['Receita vs. Despesas (6M)', 'Gastos por Categoria', 'Saúde & Metas']
    });
  } catch (err) {
    console.error('[FiFlow Copiloto IA Error]:', err);
    if (req.method === 'POST') {
      const outerMessage = String((req.body && typeof req.body === 'object' ? req.body.message : '') || '');
      return res.status(200).json({
        reply: isRecurringIntent(outerMessage)
          ? 'Não consegui consultar suas assinaturas e parcelamentos agora porque não foi possível carregar seus lançamentos. Tente novamente em instantes; se persistir, sincronize suas contas e tente de novo.'
          : 'Não consegui consultar o Copiloto agora. Tente novamente em instantes.',
        engineMode: 'native-agent',
        activeModel: 'fiflow-analytical',
        rlsEnforced: true,
        degraded: true,
        uiBlocks: [],
        actionsExecuted: [],
        suggestions: ['Recorrências', 'Receita vs. Despesas (6M)', 'Gastos por Categoria']
      });
    }
    return res.status(500).json({ error: 'Não foi possível carregar o Copiloto IA agora. Tente novamente em instantes.' });
  }
}
