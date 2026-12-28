// api/_lib/ai-tools.js
// Camada de ferramentas financeiras analíticas e operacionais do Copiloto IA FiFlow.
// Segurança & RLS: nenhuma ferramenta aceita userId do cliente ou do modelo; o usuário autenticado
// é injetado exclusivamente pelo servidor e todas as queries/escritas são isoladas por usuário.

import {
  SUPABASE_URL,
  ANON_KEY,
  DEFAULT_USER_ID,
  getUserStore,
  stripSensitiveSystemFields,
  supabaseRequestHeaders
} from './supabase.js';
import {
  persistFullUserDataToSupabase,
  syncUserCategories
} from './db-persistence.js';
import {
  VALID_CATEGORIES,
  DEFAULT_USER_RULES,
  reconcileInterAccountTransfers
} from './categorizer.js';
import {
  upsertRule,
  deleteRule,
  sortRulesByPriority
} from './rules-engine.js';
import { selectors, buildCanonicalModel, canonicalPeriod } from './canonical-model.js';

const EXPENSE_GROUP_FIXAS = new Set([
  'Aluguel',
  'Água e Esgoto',
  'Energia Elétrica',
  'Internet / TV a Cabo',
  'Telefone Celular',
  'Escola / Mensalidade',
  'Curso Livre / EAD',
  'Plano de Saúde',
  'Empréstimo / Financiamento',
  'IPVA',
  'DAS / MEI / Simples Nacional',
  'IR / Imposto de Renda',
  'Seguro',
  'Seguros',
  'Condomínio'
]);

const EXPENSE_GROUP_LAZER = new Set([
  'Clube e Lazer',
  'Viagem e Turismo',
  'Hospedagem',
  'Entretenimento',
  'Cinema / Teatro / Shows',
  'Jogos e Hobbies'
]);

const CATEGORY_SYNONYMS = {
  assinatura: 'Assinaturas Digitais',
  assinaturas: 'Assinaturas Digitais',
  'assinaturas digitais': 'Assinaturas Digitais',
  saas: 'Tech / IA / Software',
  software: 'Tech / IA / Software',
  tecnologia: 'Tech / IA / Software',
  ia: 'Tech / IA / Software',
  'inteligencia artificial': 'Tech / IA / Software',
  hostinger: 'Tech / IA / Software',
  hospedagem: 'Hospedagem',
  streaming: 'Streaming (Vídeo)',
  netflix: 'Streaming (Vídeo)',
  youtube: 'Streaming (Vídeo)',
  musica: 'Streaming (Música)',
  spotify: 'Streaming (Música)',
  mercado: 'Supermercado',
  supermercado: 'Supermercado',
  supermercados: 'Supermercado',
  atacado: 'Atacado / Atacarejo',
  atacadao: 'Atacado / Atacarejo',
  feira: 'Feira Livre / Sacolão',
  hortifruti: 'Açougue / Hortifruti',
  acougue: 'Açougue / Hortifruti',
  padaria: 'Padaria',
  restaurante: 'Restaurante',
  pizzaria: 'Pizzaria',
  pizza: 'Pizzaria',
  joalheria: 'Joalheria e Relógios',
  joalheiros: 'Joalheria e Relógios',
  almoco: 'Restaurante',
  jantar: 'Restaurante',
  comida: 'Delivery de Comida',
  delivery: 'Delivery de Comida',
  ifood: 'Delivery de Comida',
  lanche: 'Conveniência / Lanches',
  lanches: 'Conveniência / Lanches',
  cafe: 'Café / Lanchonete',
  fastfood: 'Fast Food',
  'fast food': 'Fast Food',
  combustivel: 'Combustível',
  gasolina: 'Combustível',
  etanol: 'Combustível',
  posto: 'Combustível',
  uber: 'Uber / 99 / Táxi',
  '99': 'Uber / 99 / Táxi',
  taxi: 'Uber / 99 / Táxi',
  transporte: 'Uber / 99 / Táxi',
  onibus: 'Ônibus / Metrô',
  metro: 'Ônibus / Metrô',
  estacionamento: 'Estacionamento',
  pedagio: 'Pedágio',
  ipva: 'IPVA',
  aluguel: 'Aluguel',
  moradia: 'Aluguel',
  condominio: 'Condomínio',
  iptu: 'IPTU',
  luz: 'Energia Elétrica',
  energia: 'Energia Elétrica',
  eletrica: 'Energia Elétrica',
  agua: 'Água e Esgoto',
  esgoto: 'Água e Esgoto',
  gas: 'Gás',
  internet: 'Internet / TV a Cabo',
  wifi: 'Internet / TV a Cabo',
  tv: 'Internet / TV a Cabo',
  celular: 'Plano de Celular',
  telefone: 'Plano de Celular',
  saude: 'Plano de Saúde',
  'plano de saude': 'Plano de Saúde',
  farmacia: 'Farmácia',
  remedio: 'Farmácia',
  remedios: 'Farmácia',
  medico: 'Consulta Médica',
  consulta: 'Consulta Médica',
  exames: 'Exames e Laboratório',
  dentista: 'Dentista',
  psicologo: 'Psicólogo',
  academia: 'Academia / Esporte',
  esporte: 'Academia / Esporte',
  escola: 'Escola / Mensalidade',
  mensalidade: 'Escola / Mensalidade',
  colegio: 'Escola / Mensalidade',
  faculdade: 'Faculdade / Curso Superior',
  curso: 'Curso Livre / EAD',
  cursos: 'Curso Livre / EAD',
  livros: 'Livros',
  roupa: 'Roupas e Calçados',
  roupas: 'Roupas e Calçados',
  calcados: 'Roupas e Calçados',
  salao: 'Salão / Barbearia',
  barbearia: 'Salão / Barbearia',
  lazer: 'Clube e Lazer',
  clube: 'Clube e Lazer',
  viagem: 'Viagem e Turismo',
  cinema: 'Cinema / Teatro / Shows',
  shows: 'Cinema / Teatro / Shows',
  jogos: 'Jogos e Hobbies',
  compras: 'Compras Online',
  'compras online': 'Compras Online',
  eletronicos: 'Eletrônicos',
  moveis: 'Móveis e Decoração',
  imposto: 'DAS / MEI / Simples Nacional',
  das: 'DAS / MEI / Simples Nacional',
  mei: 'DAS / MEI / Simples Nacional',
  inss: 'INSS / Previdência Social',
  irpf: 'IR / Imposto de Renda',
  iof: 'IOF',
  tarifa: 'Tarifa Bancária',
  multa: 'Multa',
  fatura: 'Pagamento de Fatura',
  'pagamento de fatura': 'Pagamento de Fatura',
  emprestimo: 'Empréstimo / Financiamento',
  financiamento: 'Empréstimo / Financiamento',
  investimento: 'Investimento / Aplicação',
  aplicacao: 'Investimento / Aplicação',
  pet: 'Pet / Veterinário',
  veterinario: 'Pet / Veterinário',
  presente: 'Presente / Doação',
  salario: 'Salário',
  rendimento: 'Rendimento Financeiro',
  dividendos: 'Dividendos',
  reembolso: 'Reembolso',
  cashback: 'Cashback',
  pix: 'PIX Recebido',
  transferencia: 'Transferência Enviada',
  filhos: 'Filhos e Dependentes',
  filho: 'Filhos e Dependentes',
  filhoes: 'Filhos e Dependentes',
  dependentes: 'Filhos e Dependentes',
  outros: 'Outros'
};

export function normalizeText(s = '') {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function round2(val) {
  return Math.round((Number(val) || 0) * 100) / 100;
}

const fmtBRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export function formatBRL(val) {
  return fmtBRL.format(Number(val) || 0);
}

export function extractBearerToken(req) {
  const auth = req?.headers?.authorization || req?.headers?.Authorization || '';
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim() || null;
  }
  return null;
}

/**
 * Executa leitura no Supabase sob o contexto JWT do usuário quando há token Bearer real,
 * ativando integralmente as políticas de Row Level Security (RLS) no PostgreSQL.
 */
export async function supabaseUserRequest(path, jwt, options = {}) {
  if (!jwt) return null;
  // AbortController + setTimeout ref'd (nunca AbortSignal.timeout, cujo
  // timer é unref'd e pode nunca disparar se for a única pendência do loop —
  // ver defaultTimeoutSignal em supabase.js).
  function timeoutSignalRef(ms) {
    if (typeof AbortController === 'undefined') return undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    if (controller.signal && typeof controller.signal.addEventListener === 'function') {
      controller.signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    }
    return controller.signal;
  }
  const url = `${SUPABASE_URL}/rest/v1${path.startsWith('/') ? path : '/' + path}`;
  return fetch(url, {
    ...options,
    signal: options.signal || timeoutSignalRef(8000),
    // apikey = publishable (ou anon legada); Authorization = JWT do usuário (RLS).
    headers: supabaseRequestHeaders(ANON_KEY, options.headers, jwt)
  });
}

export function resolveCanonicalCategory(rawInput) {
  const raw = String(rawInput || '').trim();
  if (!raw) return 'Outros';

  const normInput = normalizeText(raw);
  const validList = Array.from(VALID_CATEGORIES);

  // 1. Match exato (ignorando acentos e caixa)
  const exact = validList.find((c) => normalizeText(c) === normInput);
  if (exact) return exact;

  // 2. Sinônimo direto
  if (CATEGORY_SYNONYMS[normInput]) {
    return CATEGORY_SYNONYMS[normInput];
  }

  // 3. Match parcial nos sinônimos
  for (const [synKey, canonical] of Object.entries(CATEGORY_SYNONYMS)) {
    if (synKey.length >= 4 && (normInput === synKey || normInput.includes(synKey))) {
      return canonical;
    }
  }

  // 4. Match parcial nas categorias oficiais
  const partial = validList.find((c) => {
    const nc = normalizeText(c);
    return nc.includes(normInput) || normInput.includes(nc);
  });
  if (partial) return partial;

  // 5. Correção leve de erro de digitação (ex.: "Filhoes e Dependentes" -> "Filhos e Dependentes")
  const normChars = normInput.length;
  if (normChars >= 5) {
    let bestCat = null;
    let bestDist = 3;
    for (const c of validList) {
      const nc = normalizeText(c);
      if (Math.abs(nc.length - normChars) > 2) continue;
      const m = nc.length;
      const n = normChars;
      const dp = Array.from({ length: n + 1 }, (_, i) => i);
      for (let i = 1; i <= m; i++) {
        let prev = dp[0];
        dp[0] = i;
        for (let j = 1; j <= n; j++) {
          const tmp = dp[j];
          dp[j] = nc[i - 1] === normInput[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
          prev = tmp;
        }
      }
      if (dp[n] < bestDist) {
        bestDist = dp[n];
        bestCat = c;
      }
    }
    if (bestCat) return bestCat;
  }

  // 6. Nunca inventa categoria fora da taxonomia.
  return 'Outros';
}

function buildWritableStoreShape(rawStore, userId) {
  const store = stripSensitiveSystemFields(rawStore && typeof rawStore === 'object' ? { ...rawStore } : {});
  store.accounts = Array.isArray(store.accounts) ? store.accounts.filter((a) => a && !a.isDemo) : [];
  store.transactions = Array.isArray(store.transactions) ? store.transactions.filter((t) => t && !t.isDemo) : [];
  store.installmentGroups = Array.isArray(store.installmentGroups) ? store.installmentGroups.map((g) => ({ ...g })) : [];
  store.savingsGoals = Array.isArray(store.savingsGoals) ? store.savingsGoals : [];
  store.budgets = (store.budgets && typeof store.budgets === 'object' && !Array.isArray(store.budgets))
    ? { ...store.budgets }
    : {};
  store.hashes = [];
  store.meta = store.meta && typeof store.meta === 'object' ? { ...store.meta } : {};
  if (!Array.isArray(store.userRules)) {
    store.userRules = [];
  } else {
    store.userRules = store.userRules.map((r) => ({ ...r }));
  }
  return store;
}

export async function getUserAiContextStats(user, reqJwt = null) {
  const ctx = await loadUserFinancialContext(user, reqJwt);
  const fullName = String(
    user?.user_metadata?.full_name || user?.user_metadata?.name || user?.user_metadata?.given_name
    || ctx.store?.userProfile?.fname || ''
  ).trim();
  // Sem nome conhecido, devolve vazio: o front saúda sem nome, nunca "Titular".
  const userFirstName = fullName ? fullName.split(/\s+/)[0] : '';
  return {
    userFirstName,
    transactionsCount: ctx.transactions.length,
    transactionsEfetivadosCount: ctx.transactions.length - ctx.transactions.filter((t) => t.status === 'previsto').length,
    transactionsPrevistosCount: ctx.transactions.filter((t) => t.status === 'previsto').length,
    rulesCount: Array.isArray(ctx.store.userRules) ? ctx.store.userRules.length : 0,
    accountsCount: ctx.accounts.length
  };
}

/**
 * Carrega e computa os dados financeiros isolados exclusivamente para user.id.
 * Espelha exatamente as regras contábeis do frontend (fiflow-data.js).
 */
export async function loadUserFinancialContext(user, reqJwt = null) {
  if (!user || !user.id) {
    throw new Error('Usuário não autenticado para consulta financeira');
  }

  let rawStore = null;
  // Quando houver JWT real do usuário, tenta carregar o store primeiro pelo endpoint RLS do usuário
  if (reqJwt) {
    try {
      const rlsRes = await supabaseUserRequest('/fiflow_stores?select=data&limit=1', reqJwt);
      if (rlsRes && rlsRes.ok) {
        const rows = await rlsRes.json();
        if (Array.isArray(rows) && rows.length > 0 && rows[0].data) {
          rawStore = stripSensitiveSystemFields(rows[0].data);
        }
      }
    } catch { }
  }

  if (!rawStore) {
    rawStore = await getUserStore(user.id);
  }

  const store = buildWritableStoreShape(rawStore, user.id);

  // Fonte única (26/12/2026): mesmo modelo canônico das telas (dedupe do
  // Painel + buildNormalizedModel + seletores). A classificação própria
  // anterior (só flag isTransfer, cartão só 'credit' exato, rendimento por
  // substring) divergia do Painel; agora receita/despesa/categoria/saldo
  // das ferramentas do Copiloto são os da tela.
  const model = buildCanonicalModel(store);
  const period = canonicalPeriod(model);

  const enrichedAccounts = (model.contas || []).map((c) => ({
    ...c,
    isCredit: c.tipo === 'cartao',
    type: c.tipo === 'cartao' ? 'credit' : (c.type || 'checking'),
    computedBalance: c.tipo === 'cartao' ? (c.faturaAberta > 0 ? -c.faturaAberta : 0) : c.saldo,
    bankLabel: c.bankLabel || c.bank || c.institution || 'Instituição'
  }));
  const consolidatedBalance = selectors.getSaldoContas(model);
  const totalCreditBills = selectors.getFaturasAbertas(model);

  const classifyExpenseGroup = (cat) => {
    const userCats = Array.isArray(store?.userCategories) ? store.userCategories : [];
    const custom = userCats.find((c) => String(c.nome || '').trim().toLowerCase() === String(cat || '').trim().toLowerCase());
    if (custom && ['fixas', 'variaveis', 'lazer'].includes(custom.grupo)) return custom.grupo;
    if (EXPENSE_GROUP_FIXAS.has(cat)) return 'fixas';
    if (EXPENSE_GROUP_LAZER.has(cat)) return 'lazer';
    return 'variaveis';
  };

  const monthlyMap = new Map();
  const periodsSet = new Set();
  const normalizedTx = (model.lancamentos || []).map((l) => {
    const isRealized = l.status === 'efetivado';
    if (isRealized && l.period && /^\d{4}-\d{2}$/.test(l.period)) {
      periodsSet.add(l.period);
      if (!monthlyMap.has(l.period)) {
        monthlyMap.set(l.period, {
          period: l.period, income: 0, expense: 0, net: 0, count: 0,
          fixas: 0, variaveis: 0, lazer: 0
        });
      }
      const m = monthlyMap.get(l.period);
      m.count += 1;
      if (l.flowType === 'income') {
        m.income = round2(m.income + l.flowValue);
      } else if (l.flowType === 'expense') {
        m.expense = round2(m.expense + l.flowValue);
        const grp = classifyExpenseGroup(l.cat);
        if (grp === 'fixas') m.fixas = round2(m.fixas + l.flowValue);
        else if (grp === 'lazer') m.lazer = round2(m.lazer + l.flowValue);
        else m.variaveis = round2(m.variaveis + l.flowValue);
      }
      m.net = round2(m.income - m.expense);
    }
    return {
      ...l,
      dateStr: l.data,
      normDesc: normalizeText(l.descricao || ''),
      accountType: l.accountType || 'checking',
      flowValue: round2(l.flowValue),
      signedDisplayAmount: round2(l.signedDisplayAmount)
    };
  });
  normalizedTx.sort((a, b) => String(b.dateStr).localeCompare(String(a.dateStr)));

  const sortedPeriods = Array.from(periodsSet).sort();
  const nowPeriod = model.today.period;
  const historicalPeriods = sortedPeriods.filter((p) => p <= nowPeriod);
  const effectiveHistory = historicalPeriods.length >= 2 ? historicalPeriods : sortedPeriods;
  const currentPeriod = period;
  const previousPeriod = effectiveHistory.length >= 2
    ? effectiveHistory[effectiveHistory.length - 2]
    : null;

  return {
    user,
    rawStore,
    store,
    model,
    accounts: enrichedAccounts,
    consolidatedBalance: round2(consolidatedBalance),
    totalCreditBills: round2(totalCreditBills),
    transactions: normalizedTx,
    monthlyMap,
    sortedPeriods,
    historicalPeriods: effectiveHistory,
    currentPeriod,
    previousPeriod
  };
}

// ============================================================================
// SCHEMAS DAS TOOLS EXPOSTAS AO LLM (OpenAI / Gemini / Anthropic)
// Nenhuma tool declara userId; o servidor injeta o usuário autenticado.
// ============================================================================
export const AI_TOOL_DEFINITIONS = [
  {
    name: 'get_financial_overview',
    description: 'Retorna visão geral financeira do usuário autenticado: receitas, despesas, economia líquida, taxa de poupança, comprometimento da renda e saldo das contas/faturas.',
    parameters: {
      type: 'object',
      properties: {
        period: { type: 'string', description: 'Período YYYY-MM opcional (padrão: mês atual consolidado)' }
      }
    }
  },
  {
    name: 'get_monthly_comparison',
    description: 'Compara quanto entrou, saiu e sobrou nos últimos meses de calendário (padrão: 6, meses sem lançamento zerados, mês atual parcial sinalizado), só com lançamentos efetivados e sem transferências/pagamento de fatura. Devolve janela exata, janela anterior de mesma duração (com flag de incompleta), taxa de economia do período ponderada (sobrou ÷ entrou, não média simples) e outliers dominantes que distorcem a comparação.',
    parameters: {
      type: 'object',
      properties: {
        months: { type: 'number', description: 'Quantidade de meses recentes (3 a 12, padrão: 6)' },
        period: { type: 'string', description: 'Período final YYYY-MM opcional' }
      }
    }
  },
  {
    name: 'analyze_spending_by_category',
    description: 'Analisa e ranqueia despesas por categoria do usuário, incluindo participação percentual, quantidade de lançamentos e comparação com mês anterior.',
    parameters: {
      type: 'object',
      properties: {
        period: { type: 'string', description: 'Período YYYY-MM opcional (padrão: mês atual)' },
        months: { type: 'number', description: 'Quantidade de meses recentes caso queira análise acumulada (1 a 12)' },
        topN: { type: 'number', description: 'Quantidade máxima de categorias no ranking (padrão: 8)' }
      }
    }
  },
  {
    name: 'search_transactions',
    description: 'Busca transações do usuário por texto na descrição, categoria, período, tipo (income/expense) ou faixa de valor.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Termo de busca na descrição ou banco (ex: Hostinger, Uber, PicPay)' },
        category: { type: 'string', description: 'Nome da categoria' },
        period: { type: 'string', description: 'Período YYYY-MM opcional' },
        type: { type: 'string', enum: ['all', 'income', 'expense'], description: 'Filtro de entrada ou saída' },
        minAmount: { type: 'number', description: 'Valor mínimo absoluto' },
        maxAmount: { type: 'number', description: 'Valor máximo absoluto' },
        limit: { type: 'number', description: 'Limite de amostras retornadas (padrão: 12)' }
      }
    }
  },
  {
    name: 'detect_recurring_and_subscriptions',
    description: 'Detecta assinaturas digitais, contas fixas recorrentes e parcelamentos ativos com custo mensal e projeção anual.',
    parameters: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'get_cashflow_forecast_and_alerts',
    description: 'Analisa série histórica de fluxo de caixa (déficits, picos, fixas vs variáveis vs lazer, orçamentos e concentração em Outros) e gera alertas de economia.',
    parameters: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'list_categorization_rules',
    description: 'Lista as regras automáticas de categorização configuradas para futuras transações do usuário.',
    parameters: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'list_budgets_and_goals',
    description: 'Lista todos os orçamentos mensais por categoria (com % utilizado no mês atual) e as metas financeiras cadastradas pelo usuário.',
    parameters: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'recategorize_transactions_and_create_rule',
    description: 'Recategoriza em lote transações que contenham um termo/padrão na descrição, grava no banco de dados Supabase e cria automaticamente a regra de categorização para futuras entradas semelhantes.',
    parameters: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'Trecho da descrição das transações (ex: hostingercomb, Uber, Netflix)' },
        category: { type: 'string', description: 'Categoria de destino (ex: Assinaturas Digitais, Tech / IA / Software, Supermercado)' },
        createRule: { type: 'boolean', description: 'Se true (padrão), salva regra permanente para futuras importações/Open Finance' },
        period: { type: 'string', description: 'Período YYYY-MM opcional caso o usuário restrinja a um mês' }
      },
      required: ['pattern', 'category']
    }
  },
  {
    name: 'manage_categorization_rule',
    description: 'Cria, atualiza ou remove uma regra automática de categorização para futuras transações.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['create', 'delete'] },
        pattern: { type: 'string', description: 'Texto-chave correspondente na descrição da transação' },
        category: { type: 'string', description: 'Categoria alvo (obrigatório quando action=create)' }
      },
      required: ['action', 'pattern']
    }
  },
  {
    name: 'set_category_budget',
    description: 'Define ou atualiza o teto mensal de orçamento (limite de gastos) para uma categoria no Supabase.',
    parameters: {
      type: 'object',
      properties: {
        category: { type: 'string', description: 'Nome da categoria' },
        monthlyLimit: { type: 'number', description: 'Valor limite mensal em BRL' }
      },
      required: ['category', 'monthlyLimit']
    }
  },
  {
    name: 'manage_financial_goal',
    description: 'Cria, atualiza ou remove uma meta financeira do usuário no Supabase (tabela financial_goals).',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['create', 'update', 'delete'] },
        name: { type: 'string', description: 'Nome da meta (ex: Reserva de Emergência, Viagem)' },
        targetAmount: { type: 'number', description: 'Valor alvo da meta em BRL' },
        currentAmount: { type: 'number', description: 'Valor já acumulado em BRL' }
      },
      required: ['action', 'name']
    }
  },
  {
    name: 'create_manual_transaction',
    description: 'Registra um novo lançamento financeiro manual (despesa ou receita) na conta do usuário e salva no Supabase.',
    parameters: {
      type: 'object',
      properties: {
        description: { type: 'string', description: 'Descrição do lançamento' },
        amount: { type: 'number', description: 'Valor positivo em BRL' },
        type: { type: 'string', enum: ['expense', 'income'], description: 'Tipo do lançamento' },
        category: { type: 'string', description: 'Categoria da transação' },
        date: { type: 'string', description: 'Data YYYY-MM-DD (padrão: hoje)' },
        accountName: { type: 'string', description: 'Nome opcional do banco/conta' }
      },
      required: ['description', 'amount', 'type']
    }
  },
  {
    name: 'apply_dashboard_filter',
    description: 'Aplica ou limpa filtros visuais no painel do usuário (categoria, período YYYY-MM, tipo ou busca).',
    parameters: {
      type: 'object',
      properties: {
        category: { type: 'string', description: 'Categoria para filtrar ou null' },
        period: { type: 'string', description: 'Período YYYY-MM para filtrar ou null' },
        type: { type: 'string', enum: ['all', 'income', 'expense', 'pix', 'credit'] },
        searchQuery: { type: 'string' },
        reset: { type: 'boolean', description: 'Se true, limpa todos os filtros do painel' }
      }
    }
  }
];

/**
 * Próxima cobrança mensal estimada a partir da última cobrança conhecida.
 * Retorna a primeira data mensal (mesmo dia, com clamp de fim de mês)
 * estritamente futura. Se a última cobrança é antiga demais (> 62 dias),
 * retorna null em vez de inventar uma data futura para algo que pode ter
 * sido cancelado — quem chama exibe a última cobrança nesse caso.
 */
export function computeNextChargeDate(latestDate, todayISO = new Date().toISOString().slice(0, 10)) {
  const m = String(latestDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  const t = String(todayISO || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m || !t) return null;
  const latest = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const today = Date.UTC(Number(t[1]), Number(t[2]) - 1, Number(t[3]));
  if (Number.isNaN(latest) || Number.isNaN(today)) return null;
  if (latest > today) return new Date(latest).toISOString().slice(0, 10);
  if (today - latest > 62 * 24 * 60 * 60 * 1000) return null;
  const day = Number(m[3]);
  let year = Number(m[1]);
  let month = Number(m[2]) - 1;
  for (let i = 0; i < 4; i++) {
    month += 1;
    if (month > 11) { month = 0; year += 1; }
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const candidate = Date.UTC(year, month, Math.min(day, lastDay));
    if (candidate > today) return new Date(candidate).toISOString().slice(0, 10);
  }
  return null;
}

function buildMerchantRoot(desc = '') {
  const cleaned = normalizeText(desc)
    .replace(/\s*\(parcela\s*\d+\s*de\s*\d+\)/gi, '')
    .replace(/\b\d{2}\/\d{2}\b/g, '')
    .replace(/\s+\d{4,}$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const tokens = cleaned.split(' ').filter((w) => w.length >= 2 && !/^\d+$/.test(w));
  return tokens.slice(0, 3).join(' ') || cleaned.slice(0, 30);
}

const MONTH_ABBR_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const MONTH_FULL_PT = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

function formatPeriodShort(period, withYear = false) {
  if (!period || !/^\d{4}-\d{2}$/.test(period)) return period || '';
  const [y, m] = period.split('-');
  const idx = Math.max(0, Math.min(11, Number(m) - 1));
  return withYear ? `${MONTH_ABBR_PT[idx]}/${y}` : MONTH_ABBR_PT[idx];
}

function formatPeriodFull(period) {
  if (!period || !/^\d{4}-\d{2}$/.test(period)) return period || '';
  const [y, m] = period.split('-');
  const idx = Math.max(0, Math.min(11, Number(m) - 1));
  return `${MONTH_FULL_PT[idx]}/${y}`;
}

function addMonthsToPeriod(period, offset) {
  if (!period || !/^\d{4}-\d{2}$/.test(period)) return period;
  const [yStr, mStr] = period.split('-');
  const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 1 + offset, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

// Série mensal do Copiloto (auditoria 27/12/2026).
//
// Antes: "últimos 6 meses" eram os últimos 6 períodos PRESENTES na base —
// mês sem lançamento sumia da janela, a comparação anterior tinha duração
// variável e o mês atual parcial não era sinalizado. Agora a janela é de
// CALENDÁRIO: n meses seguidos terminando no período final (meses sem
// lançamento entram zerados), a janela anterior tem a mesma duração e a
// incompletude dela (base que começa depois do início da janela) é
// exposta em vez de virar delta enganoso.
//
// A taxa do período é PONDERADA (sobrou do período ÷ entrou do período),
// não média simples das taxas mensais — por isso o nome é
// savingsRatePct ("taxa de economia do período"); avgMarginPct/marginPct
// ficam só como aliases de compatibilidade para consumidores antigos.
//
// Outlier dominante (ex.: empréstimo de R$ 71.600,36 em fev/2026 = 57,25%
// do que saiu na janela anterior) NÃO é excluído dos totais, mas é
// detectado e devolvido em `outliers`/`warnings` para a resposta não
// vender a variação da janela como eficiência recorrente.
const OUTLIER_SHARE_THRESHOLD_PCT = 25;

function periodRange(startPeriod, count) {
  return Array.from({ length: count }, (_, i) => addMonthsToPeriod(startPeriod, i));
}

function windowLabel(startPeriod, endPeriod) {
  if (!startPeriod || !endPeriod) return '';
  if (startPeriod === endPeriod) return formatPeriodShort(startPeriod, true);
  return `${formatPeriodShort(startPeriod, true)} a ${formatPeriodShort(endPeriod, true)}`;
}

function sumMonthlyWindow(ctx, periods) {
  let income = 0;
  let expense = 0;
  for (const p of periods) {
    const m = ctx.monthlyMap.get(p);
    if (!m) continue;
    income += Number(m.income) || 0;
    expense += Number(m.expense) || 0;
  }
  income = round2(income);
  expense = round2(expense);
  const net = round2(income - expense);
  return {
    income,
    expense,
    net,
    savingsRatePct: income > 0 ? round2((net / income) * 100) : null
  };
}

function detectDominantOutliers(ctx, windowPeriods, totals, windowKind) {
  const periodSet = new Set(windowPeriods);
  const found = [];
  for (const tx of ctx.transactions || []) {
    if (!tx || tx.status === 'previsto') continue;
    const period = tx.period || String(tx.dateStr || tx.data || '').slice(0, 7);
    if (!periodSet.has(period)) continue;
    const flow = tx.flowType === 'income' ? 'income' : (tx.flowType === 'expense' ? 'expense' : null);
    if (!flow) continue;
    const amount = round2(Math.abs(Number(tx.flowValue ?? tx.valor) || 0));
    const flowTotal = flow === 'income' ? totals.income : totals.expense;
    if (amount <= 0 || flowTotal <= 0) continue;
    const sharePct = round2((amount / flowTotal) * 100);
    if (sharePct < OUTLIER_SHARE_THRESHOLD_PCT) continue;
    found.push({
      window: windowKind,
      period,
      fullLabel: formatPeriodFull(period),
      label: formatPeriodShort(period, true),
      flow,
      amount,
      sharePct,
      category: tx.cat || tx.categoriaId || 'Outros',
      description: String(tx.descricao || tx.description || '').slice(0, 80)
    });
  }
  // No máximo o dominante de cada fluxo por janela (o maior), para o aviso
  // não virar lista; ordenado do mais dominante para o menos.
  const byFlow = new Map();
  for (const item of found.sort((a, b) => b.sharePct - a.sharePct)) {
    if (!byFlow.has(item.flow)) byFlow.set(item.flow, item);
  }
  return Array.from(byFlow.values()).sort((a, b) => b.sharePct - a.sharePct);
}

export function buildMonthlySeries(ctx, endPeriod = null, monthsCount = 6) {
  const n = Math.max(1, Math.min(12, Number(monthsCount) || 6));
  const today = ctx.model?.today || null;
  const todayPeriod = today?.period || null;

  let end = endPeriod && /^\d{4}-\d{2}$/.test(endPeriod)
    ? endPeriod
    : (ctx.currentPeriod && /^\d{4}-\d{2}$/.test(ctx.currentPeriod)
      ? ctx.currentPeriod
      : (ctx.historicalPeriods?.[ctx.historicalPeriods.length - 1] || todayPeriod));
  // Janela nunca entra no futuro: mês que ainda não começou não é "zerado".
  if (end && todayPeriod && end > todayPeriod) end = todayPeriod;
  if (!end) end = todayPeriod || new Date().toISOString().slice(0, 7);

  const start = addMonthsToPeriod(end, -(n - 1));
  const windowPeriods = periodRange(start, n);
  const prevEnd = addMonthsToPeriod(start, -1);
  const prevStart = addMonthsToPeriod(prevEnd, -(n - 1));
  const prevPeriods = periodRange(prevStart, n);

  const isCurrentMonthPartial = Boolean(today && end === todayPeriod
    && today.day < new Date(Date.UTC(today.year, today.month, 0)).getUTCDate());
  const partialThroughDate = isCurrentMonthPartial ? today.iso : null;

  const series = windowPeriods.map((p) => {
    const m = ctx.monthlyMap.get(p) || { income: 0, expense: 0, net: 0, fixas: 0, variaveis: 0, lazer: 0, count: 0 };
    const inc = round2(m.income);
    const exp = round2(m.expense);
    const net = round2(inc - exp);
    const savingsRatePct = inc > 0 ? round2((net / inc) * 100) : 0;
    return {
      period: p,
      label: formatPeriodShort(p, false),
      fullLabel: formatPeriodFull(p),
      income: inc,
      expense: exp,
      net,
      fixas: round2(m.fixas),
      variaveis: round2(m.variaveis),
      lazer: round2(m.lazer),
      count: Number(m.count) || 0,
      hasData: Boolean(ctx.monthlyMap.has(p)),
      isPartial: Boolean(isCurrentMonthPartial && p === end),
      savingsRatePct,
      marginPct: savingsRatePct
    };
  });

  const totalsWindow = sumMonthlyWindow(ctx, windowPeriods);
  const totIncome = totalsWindow.income;
  const totExpense = totalsWindow.expense;
  const totNet = totalsWindow.net;
  const savingsRatePct = totalsWindow.savingsRatePct ?? 0;

  // Comparação anterior: mesma duração, meses de calendário. Completa só
  // se a base já existia no início da janela anterior; senão o delta é
  // suprimido (null) e a incompletude vai exposta para a resposta.
  const earliestPeriod = (ctx.sortedPeriods && ctx.sortedPeriods[0])
    || (ctx.historicalPeriods && ctx.historicalPeriods[0])
    || null;
  const previousComplete = Boolean(earliestPeriod && earliestPeriod <= prevStart);
  const prevTotals = sumMonthlyWindow(ctx, prevPeriods);
  let incomeDeltaPct = null;
  let expenseDeltaPct = null;
  let savingsRateDeltaPp = null;
  if (previousComplete) {
    if (prevTotals.income > 0) incomeDeltaPct = round2(((totIncome - prevTotals.income) / prevTotals.income) * 100);
    if (prevTotals.expense > 0) expenseDeltaPct = round2(((totExpense - prevTotals.expense) / prevTotals.expense) * 100);
    if (prevTotals.savingsRatePct !== null && totalsWindow.savingsRatePct !== null) {
      savingsRateDeltaPp = round2(savingsRatePct - prevTotals.savingsRatePct);
    }
  }

  const outliers = [
    ...detectDominantOutliers(ctx, prevPeriods, prevTotals, 'previous'),
    ...detectDominantOutliers(ctx, windowPeriods, totalsWindow, 'current')
  ];
  const warnings = outliers.map((o) => {
    const janela = o.window === 'previous'
      ? `a janela anterior (${windowLabel(prevStart, prevEnd)})`
      : `esta janela (${windowLabel(start, end)})`;
    const fluxo = o.flow === 'expense' ? 'do que saiu' : 'do que entrou';
    return `${janela} é dominada por ${o.flow === 'expense' ? 'uma saída' : 'uma entrada'} de ${formatBRL(o.amount)} em ${o.fullLabel} (${o.category}), ${String(o.sharePct).replace('.', ',')}% ${fluxo} na janela — a variação entre as janelas não deve ser lida como eficiência recorrente.`;
  });
  if (!previousComplete) {
    warnings.push(`a comparação com ${windowLabel(prevStart, prevEnd)} está incompleta${earliestPeriod ? ` (sua base começa em ${formatPeriodFull(earliestPeriod)})` : ''}, então não calculo a variação contra ela.`);
  }

  let peakMarginMonth = null;
  let peakIdx = -1;
  series.forEach((item, idx) => {
    if (item.income > 0 && (peakMarginMonth === null || item.savingsRatePct > peakMarginMonth.savingsRatePct)) {
      peakMarginMonth = item;
      peakIdx = idx;
    }
  });
  // Ressalvas do melhor mês: parcial e/ou entrada dominante não recorrente
  // dentro do próprio mês (ex.: empréstimo/reembolso grande).
  const bestMonthCaveats = [];
  if (peakMarginMonth) {
    if (peakMarginMonth.isPartial) bestMonthCaveats.push('partial');
    const peakOutlier = detectDominantOutliers(
      ctx, [peakMarginMonth.period],
      { income: peakMarginMonth.income, expense: peakMarginMonth.expense }, 'current'
    ).find((o) => o.flow === 'income');
    if (peakOutlier) {
      bestMonthCaveats.push('dominant_income');
      peakMarginMonth = { ...peakMarginMonth, dominantIncome: peakOutlier };
    }
  }

  const windowInfo = {
    startPeriod: start,
    endPeriod: end,
    monthsCount: n,
    label: windowLabel(start, end),
    isPartialCurrentMonth: isCurrentMonthPartial,
    partialThroughDate,
    currentPeriod: todayPeriod,
    source: 'efetivados',
    excludes: ['transferencias', 'pagamento_fatura']
  };
  const previousWindow = {
    startPeriod: prevStart,
    endPeriod: prevEnd,
    monthsCount: n,
    label: windowLabel(prevStart, prevEnd),
    complete: previousComplete,
    earliestPeriod,
    income: prevTotals.income,
    expense: prevTotals.expense,
    net: prevTotals.net,
    savingsRatePct: prevTotals.savingsRatePct
  };

  return {
    series,
    window: windowInfo,
    previousWindow,
    outliers,
    warnings,
    highlightIndex: peakIdx >= 0 ? peakIdx : Math.max(0, series.length - 1),
    peakMarginMonth,
    bestMonth: peakMarginMonth,
    bestMonthCaveats,
    totals: {
      monthsCount: n,
      startPeriod: start,
      endPeriod: end,
      income: totIncome,
      expense: totExpense,
      net: totNet,
      savingsRatePct,
      avgMarginPct: savingsRatePct,
      incomeDeltaPct,
      expenseDeltaPct,
      savingsRateDeltaPp,
      marginDeltaPp: savingsRateDeltaPp,
      previousComplete
    }
  };
}

// ============================================================================
// EXECUTOR CENTRAL DE TOOLS ISOLADAS POR USUÁRIO
// ============================================================================
const WRITE_TOOLS_REQUIRE_CONFIRMATION = new Set([
  'recategorize_transactions_and_create_rule', 'manage_categorization_rule',
  'set_category_budget', 'manage_financial_goal', 'create_manual_transaction'
]);

// Categorias/percentuais do Copiloto usam só efetivados, mesma base do
// Painel/resumo. Antes analyze/forecast somavam previstos do mês:
// Outros dez/2026 virava R$ 6.325,31/54,11% sobre R$ 11.689,26,
// enquanto saídas efetivadas eram R$ 8.122,10 e Outros R$ 2.950,96.
const isRealizedTx = (tx) => tx && tx.status !== 'previsto';

export async function executeUserScopedTool(user, toolName, args = {}, reqJwt = null) {
  if (!user || !user.id) {
    throw new Error('Sessão inválida ou expirada');
  }
  // Copiloto agente: IA/modelo nunca escreve direto. Escrita só pelo fluxo
  // prévia -> confirmação do usuário -> execução auditável (copilot-agent.js).
  if (WRITE_TOOLS_REQUIRE_CONFIRMATION.has(toolName)) {
    return {
      success: false,
      requiresConfirmation: true,
      tool: toolName,
      message: 'Esta ação altera seus dados e precisa da sua confirmação. Peça em linguagem direta (ex.: recategorize "Hostinger" para "Assinaturas Digitais") para eu mostrar a prévia exata antes de executar.'
    };
  }

  const safeArgs = args && typeof args === 'object' ? args : {};
  // Segurança: remove explicitamente qualquer userId injetado por engano
  delete safeArgs.userId;
  delete safeArgs.user_id;

  const ctx = await loadUserFinancialContext(user, reqJwt);

  switch (toolName) {
    case 'get_financial_overview': {
      const targetPeriod = safeArgs.period && /^\d{4}-\d{2}$/.test(safeArgs.period)
        ? safeArgs.period
        : ctx.currentPeriod;
      const cur = ctx.monthlyMap.get(targetPeriod) || { income: 0, expense: 0, net: 0, fixas: 0, variaveis: 0, lazer: 0, count: 0 };
      const prevIdx = ctx.historicalPeriods.indexOf(targetPeriod) - 1;
      const prevPeriod = prevIdx >= 0 ? ctx.historicalPeriods[prevIdx] : ctx.previousPeriod;
      const prev = prevPeriod ? (ctx.monthlyMap.get(prevPeriod) || { income: 0, expense: 0, net: 0 }) : null;

      const committedPct = cur.income > 0 ? round2((cur.expense / cur.income) * 100) : (cur.expense > 0 ? 100 : 0);
      const savingsRatePct = cur.income > 0 ? round2(((cur.income - cur.expense) / cur.income) * 100) : 0;

      const incomeDeltaPct = prev && prev.income > 0 ? round2(((cur.income - prev.income) / prev.income) * 100) : null;
      const expenseDeltaPct = prev && prev.expense > 0 ? round2(((cur.expense - prev.expense) / prev.expense) * 100) : null;
      const monthly6m = buildMonthlySeries(ctx, targetPeriod, 6);

      return {
        period: targetPeriod,
        previousPeriod: prevPeriod,
        income: round2(cur.income),
        expense: round2(cur.expense),
        netSavings: round2(cur.net),
        committedPct,
        savingsRatePct,
        incomeDeltaPct,
        expenseDeltaPct,
        composition: {
          fixas: round2(cur.fixas),
          variaveis: round2(cur.variaveis),
          lazer: round2(cur.lazer)
        },
        last6Months: monthly6m.series,
        totals6m: monthly6m.totals,
        window6m: monthly6m.window,
        previousWindow6m: monthly6m.previousWindow,
        outliers6m: monthly6m.outliers,
        warnings6m: monthly6m.warnings,
        peakMarginMonth6m: monthly6m.peakMarginMonth,
        highlightIndex6m: monthly6m.highlightIndex,
        consolidatedBankBalance: ctx.consolidatedBalance,
        totalCreditBills: ctx.totalCreditBills,
        accountsCount: ctx.accounts.length,
        accounts: ctx.accounts.map((a) => ({
          name: a.name,
          bank: a.bankLabel,
          type: a.isCredit ? 'credit' : 'bank',
          balance: a.computedBalance
        })),
        totalTransactionsInBase: ctx.transactions.length,
        transactionsEfetivadosInBase: ctx.transactions.filter((t) => t.status !== 'previsto').length,
        transactionsPrevistosInBase: ctx.transactions.filter((t) => t.status === 'previsto').length,
        activeRulesCount: (ctx.store.userRules || []).length
      };
    }

    case 'get_monthly_comparison': {
      const targetPeriod = safeArgs.period && /^\d{4}-\d{2}$/.test(safeArgs.period)
        ? safeArgs.period
        : ctx.currentPeriod;
      const months = Math.max(3, Math.min(12, Number(safeArgs.months) || 6));
      return buildMonthlySeries(ctx, targetPeriod, months);
    }

    case 'analyze_spending_by_category': {
      const monthsBack = Math.max(1, Math.min(12, Number(safeArgs.months) || 1));
      const topN = Math.max(1, Math.min(20, Number(safeArgs.topN) || 8));
      let targetPeriods = [];

      if (safeArgs.period && /^\d{4}-\d{2}$/.test(safeArgs.period)) {
        targetPeriods = [safeArgs.period];
      } else {
        targetPeriods = ctx.historicalPeriods.slice(-monthsBack);
      }

      const periodSet = new Set(targetPeriods);
      const catTotals = new Map();
      let totalExpense = 0;

      for (const tx of ctx.transactions) {
        if (!isRealizedTx(tx) || tx.flowType !== 'expense' || !periodSet.has(tx.period)) continue;
        const cat = tx.cat || 'Outros';
        if (!catTotals.has(cat)) {
          catTotals.set(cat, { category: cat, amount: 0, count: 0 });
        }
        const entry = catTotals.get(cat);
        entry.amount += tx.flowValue;
        entry.count += 1;
        totalExpense += tx.flowValue;
      }

      // Compara contra período imediatamente anterior quando analisando 1 mês
      const prevCatMap = new Map();
      let prevPeriod = null;
      if (targetPeriods.length === 1) {
        const idx = ctx.historicalPeriods.indexOf(targetPeriods[0]);
        if (idx > 0) {
          prevPeriod = ctx.historicalPeriods[idx - 1];
          for (const tx of ctx.transactions) {
            if (!isRealizedTx(tx) || tx.flowType !== 'expense' || tx.period !== prevPeriod) continue;
            const cat = tx.cat || 'Outros';
            prevCatMap.set(cat, (prevCatMap.get(cat) || 0) + tx.flowValue);
          }
        }
      }

      const ranking = Array.from(catTotals.values())
        .sort((a, b) => b.amount - a.amount)
        .slice(0, topN)
        .map((c) => {
          const prevAmt = prevCatMap.get(c.category) || 0;
          const deltaPct = prevPeriod && prevAmt > 0 ? round2(((c.amount - prevAmt) / prevAmt) * 100) : null;
          return {
            category: c.category,
            amount: round2(c.amount),
            sharePct: totalExpense > 0 ? round2((c.amount / totalExpense) * 100) : 0,
            count: c.count,
            avgTicket: round2(c.amount / Math.max(1, c.count)),
            deltaVsPrevPct: deltaPct
          };
        });

      return {
        periods: targetPeriods,
        previousPeriod: prevPeriod,
        totalExpense: round2(totalExpense),
        categoriesCount: catTotals.size,
        ranking
      };
    }

    case 'search_transactions': {
      const q = normalizeText(safeArgs.query || '');
      const catTarget = safeArgs.category ? resolveCanonicalCategory(safeArgs.category) : null;
      const catNorm = catTarget ? normalizeText(catTarget) : null;
      const period = safeArgs.period && /^\d{4}-\d{2}$/.test(safeArgs.period) ? safeArgs.period : null;
      const type = safeArgs.type || 'all';
      const minAmt = safeArgs.minAmount !== undefined && safeArgs.minAmount !== null ? Number(safeArgs.minAmount) : null;
      const maxAmt = safeArgs.maxAmount !== undefined && safeArgs.maxAmount !== null ? Number(safeArgs.maxAmount) : null;
      const limit = Math.max(1, Math.min(200, Number(safeArgs.limit) || 12));

      const matches = ctx.transactions.filter((tx) => {
        if (!isRealizedTx(tx)) return false;
        if (q) {
          const hay = normalizeText(`${tx.description} ${tx.cat} ${tx.bankName} ${tx.operationType || ''}`);
          if (!hay.includes(q)) return false;
        }
        if (catNorm && normalizeText(tx.cat) !== catNorm) return false;
        if (period && tx.period !== period) return false;
        if (type === 'income' && tx.flowType !== 'income') return false;
        if (type === 'expense' && tx.flowType !== 'expense') return false;
        const absVal = Math.abs(tx.signedDisplayAmount);
        if (minAmt !== null && !Number.isNaN(minAmt) && absVal < minAmt) return false;
        if (maxAmt !== null && !Number.isNaN(maxAmt) && absVal > maxAmt) return false;
        return true;
      });

      const totalIncome = round2(matches.filter((t) => t.flowType === 'income').reduce((s, t) => s + t.flowValue, 0));
      const totalExpense = round2(matches.filter((t) => t.flowType === 'expense').reduce((s, t) => s + t.flowValue, 0));

      const catBreakdownMap = new Map();
      for (const m of matches) {
        const c = m.cat || 'Outros';
        const cur = catBreakdownMap.get(c) || { category: c, count: 0, totalAmount: 0 };
        cur.count += 1;
        cur.totalAmount += m.flowValue;
        catBreakdownMap.set(c, cur);
      }
      const categoryBreakdown = Array.from(catBreakdownMap.values())
        .map((c) => ({ ...c, totalAmount: round2(c.totalAmount) }))
        .sort((a, b) => b.count - a.count);

      return {
        totalMatches: matches.length,
        totalIncome,
        totalExpense,
        categoryBreakdown,
        items: matches.slice(0, limit).map((t) => ({
          id: t.id,
          date: t.dateStr,
          description: t.description,
          category: t.cat,
          bank: t.bankName,
          account: t.accountName,
          type: t.flowType,
          amount: t.signedDisplayAmount
        }))
      };
    }

    case 'detect_recurring_and_subscriptions': {
      const recentSet = new Set(ctx.historicalPeriods.slice(-6));
      const groups = new Map();
      const installments = new Map();

      for (const tx of ctx.transactions) {
        if (!isRealizedTx(tx) || tx.flowType !== 'expense') continue;
        const parcelaMatch = String(tx.description || '').match(/\(Parcela\s*(\d+)\s*de\s*(\d+)\)/i);
        const root = buildMerchantRoot(tx.description);
        if (!root) continue;

        if (parcelaMatch) {
          const curP = Number(parcelaMatch[1]);
          const totP = Number(parcelaMatch[2]);
          const prev = installments.get(root);
          if (!prev || tx.dateStr > prev.latestDate) {
            installments.set(root, {
              merchant: root,
              sampleDescription: tx.description,
              category: tx.cat,
              amount: tx.flowValue,
              currentInstallment: curP,
              totalInstallments: totP,
              remainingInstallments: Math.max(0, totP - curP),
              latestDate: tx.dateStr
            });
          }
          continue;
        }

        if (!recentSet.has(tx.period)) continue;
        if (!groups.has(root)) {
          groups.set(root, {
            merchant: root,
            sampleDescription: tx.description,
            category: tx.cat,
            months: new Set(),
            amounts: [],
            latestDate: tx.dateStr
          });
        }
        const g = groups.get(root);
        g.months.add(tx.period);
        g.amounts.push(tx.flowValue);
        if (tx.dateStr > g.latestDate) {
          g.latestDate = tx.dateStr;
          g.sampleDescription = tx.description;
          g.category = tx.cat;
        }
      }

      const recurring = Array.from(groups.values())
        .filter((g) => g.months.size >= 2)
        .map((g) => {
          const avg = round2(g.amounts.reduce((s, v) => s + v, 0) / g.amounts.length);
          const min = Math.min(...g.amounts);
          const max = Math.max(...g.amounts);
          const isFixedValue = max > 0 ? ((max - min) / max) <= 0.2 : true;
          return {
            merchant: g.merchant,
            sampleDescription: g.sampleDescription,
            category: g.category,
            monthsCount: g.months.size,
            avgMonthlyAmount: avg,
            isFixedValue,
            latestDate: g.latestDate,
            nextChargeDate: computeNextChargeDate(g.latestDate)
          };
        })
        .sort((a, b) => (b.isFixedValue - a.isFixedValue) || (b.monthsCount - a.monthsCount) || (b.avgMonthlyAmount - a.avgMonthlyAmount))
        .slice(0, 10);

      const installmentList = Array.from(installments.values())
        // Parcela final já lançada (restante 0) não é parcelamento ativo.
        .filter((i) => i.remainingInstallments > 0)
        .map((i) => ({ ...i, nextChargeDate: computeNextChargeDate(i.latestDate) }))
        .sort((a, b) => b.amount - a.amount)
        .slice(0, 8);

      const monthlyFixedRecurring = round2(
        recurring.filter((r) => r.isFixedValue).reduce((s, r) => s + r.avgMonthlyAmount, 0)
      );
      const monthlyInstallments = round2(
        installmentList.reduce((s, i) => s + i.amount, 0)
      );

      return {
        recurringCount: recurring.length,
        installmentsCount: installmentList.length,
        estimatedMonthlyFixedRecurring: monthlyFixedRecurring,
        estimatedAnnualFixedRecurring: round2(monthlyFixedRecurring * 12),
        estimatedMonthlyInstallments: monthlyInstallments,
        recurring,
        installments: installmentList
      };
    }

    case 'get_cashflow_forecast_and_alerts': {
      const recent6 = ctx.historicalPeriods.slice(-6).map((p) => ctx.monthlyMap.get(p)).filter(Boolean);
      const avgIncome6 = recent6.length ? round2(recent6.reduce((s, m) => s + m.income, 0) / recent6.length) : 0;
      const avgExpense6 = recent6.length ? round2(recent6.reduce((s, m) => s + m.expense, 0) / recent6.length) : 0;
      const avgNet6 = round2(avgIncome6 - avgExpense6);

      const cur = ctx.monthlyMap.get(ctx.currentPeriod) || { income: 0, expense: 0, net: 0, fixas: 0, variaveis: 0, lazer: 0 };
      const deficitMonths = ctx.historicalPeriods
        .slice(-12)
        .map((p) => ctx.monthlyMap.get(p))
        .filter((m) => m && m.net < 0)
        .sort((a, b) => a.net - b.net);

      // Verifica "Outros" e orçamentos estourados
      let outrosCur = 0;
      const curExpenseByCat = new Map();
      for (const tx of ctx.transactions) {
        if (!isRealizedTx(tx) || tx.flowType !== 'expense' || tx.period !== ctx.currentPeriod) continue;
        const cat = tx.cat || 'Outros';
        curExpenseByCat.set(cat, (curExpenseByCat.get(cat) || 0) + tx.flowValue);
        if (cat === 'Outros') outrosCur += tx.flowValue;
      }

      const exceededBudgets = [];
      for (const [cat, limit] of Object.entries(ctx.store.budgets || {})) {
        const limNum = Number(limit) || 0;
        if (limNum <= 0) continue;
        const spent = round2(curExpenseByCat.get(cat) || 0);
        if (spent > limNum) {
          exceededBudgets.push({ category: cat, limit: limNum, spent, exceededBy: round2(spent - limNum) });
        }
      }

      const alerts = [];
      if (cur.income > 0 && cur.expense > cur.income) {
        alerts.push(`Déficit no mês (${ctx.currentPeriod}): despesas excedem receitas em ${formatBRL(cur.expense - cur.income)}.`);
      } else if (cur.income > 0 && (cur.expense / cur.income) > 0.8) {
        alerts.push(`Comprometimento elevado em ${ctx.currentPeriod}: ${round2((cur.expense / cur.income) * 100)}% da receita já consumida.`);
      }
      if (exceededBudgets.length > 0) {
        alerts.push(`${exceededBudgets.length} orçamento(s) acima do teto definido neste mês.`);
      }
      if (outrosCur > 0 && cur.expense > 0 && (outrosCur / cur.expense) >= 0.08) {
        alerts.push(`${formatBRL(outrosCur)} (${round2((outrosCur / cur.expense) * 100)}%) dos gastos de ${ctx.currentPeriod} estão em "Outros" e podem ser recategorizados com regra automática.`);
      }
      if (deficitMonths.length > 0) {
        const worst = deficitMonths[0];
        alerts.push(`Maior déficit dos últimos 12 meses ocorreu em ${worst.period} (${formatBRL(worst.net)}).`);
      }

      // Projeção dos próximos 3 meses usando médias reais recentes (tendência limitada para evitar distorção por outliers)
      const recent3 = recent6.slice(-3);
      const prev3 = recent6.slice(0, Math.max(0, recent6.length - recent3.length));
      const avgInc3 = recent3.length ? (recent3.reduce((s, m) => s + m.income, 0) / recent3.length) : avgIncome6;
      const avgExp3 = recent3.length ? (recent3.reduce((s, m) => s + m.expense, 0) / recent3.length) : avgExpense6;
      const prevInc3 = prev3.length ? (prev3.reduce((s, m) => s + m.income, 0) / prev3.length) : avgInc3;
      const prevExp3 = prev3.length ? (prev3.reduce((s, m) => s + m.expense, 0) / prev3.length) : avgExp3;

      const rawIncStep = prevInc3 > 0 ? ((avgInc3 - prevInc3) / prevInc3) / 3 : 0;
      const rawExpStep = prevExp3 > 0 ? ((avgExp3 - prevExp3) / prevExp3) / 3 : 0;
      const incStep = Math.max(-0.04, Math.min(0.04, rawIncStep));
      const expStep = Math.max(-0.04, Math.min(0.04, rawExpStep));

      const baseInc = avgInc3 > 0 ? avgInc3 : avgIncome6;
      const baseExp = avgExp3 > 0 ? avgExp3 : avgExpense6;
      const projectedNext3Months = [1, 2, 3].map((step) => {
        const p = addMonthsToPeriod(ctx.currentPeriod, step);
        const pInc = round2(baseInc * Math.pow(1 + incStep, step));
        const pExp = round2(baseExp * Math.pow(1 + expStep, step));
        const pNet = round2(pInc - pExp);
        const pMargin = pInc > 0 ? round2((pNet / pInc) * 100) : 0;
        return {
          period: p,
          label: formatPeriodFull(p),
          shortLabel: formatPeriodShort(p, true),
          projectedIncome: pInc,
          projectedExpense: pExp,
          projectedNet: pNet,
          projectedMarginPct: pMargin
        };
      });

      return {
        currentPeriod: ctx.currentPeriod,
        avgMonthlyIncome6m: avgIncome6,
        avgMonthlyExpense6m: avgExpense6,
        projectedMonthlySavings: avgNet6,
        projectedNext3Months,
        currentMonthBreakdown: {
          fixas: round2(cur.fixas),
          variaveis: round2(cur.variaveis),
          lazer: round2(cur.lazer)
        },
        exceededBudgets,
        deficitMonthsCount12m: deficitMonths.length,
        alerts
      };
    }

    case 'list_categorization_rules': {
      const rules = (ctx.store.userRules || []).map((r) => ({
        id: r.id,
        pattern: r.pattern,
        category: r.cat,
        isRegex: Boolean(r.isRegex)
      }));
      return {
        totalRules: rules.length,
        rules
      };
    }

    case 'list_budgets_and_goals': {
      const curSpentByCat = new Map();
      for (const tx of ctx.transactions) {
        if (isRealizedTx(tx) && tx.flowType === 'expense' && tx.period === ctx.currentPeriod) {
          curSpentByCat.set(tx.cat, (curSpentByCat.get(tx.cat) || 0) + tx.flowValue);
        }
      }
      const budgets = Object.entries(ctx.store.budgets || {}).map(([cat, limit]) => {
        const lim = round2(limit);
        const spent = round2(curSpentByCat.get(cat) || 0);
        return {
          category: cat,
          monthlyLimit: lim,
          spentCurrentMonth: spent,
          usedPct: lim > 0 ? round2((spent / lim) * 100) : 0
        };
      });
      const goals = (ctx.store.savingsGoals || []).map((g) => {
        const target = round2(g.target);
        const current = round2(g.current);
        return {
          id: g.id,
          name: g.name,
          targetAmount: target,
          currentAmount: current,
          progressPct: target > 0 ? round2((current / target) * 100) : 0
        };
      });
      return { currentPeriod: ctx.currentPeriod, budgets, goals };
    }

    case 'recategorize_transactions_and_create_rule': {
      const rawPattern = String(safeArgs.pattern || '').trim().replace(/^["'“”]+|["'“”]+$/g, '');
      const cleanPattern = rawPattern
        .replace(/\s*\(Parcela\s*\d+\s*de\s*\d+\)/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (cleanPattern.length < 2) {
        return { success: false, error: 'Informe um termo com pelo menos 2 caracteres para identificar as transações.' };
      }

      const targetCategory = resolveCanonicalCategory(safeArgs.category);
      const createRule = safeArgs.createRule !== false;
      const periodFilter = safeArgs.period && /^\d{4}-\d{2}$/.test(safeArgs.period) ? safeArgs.period : null;

      const normPattern = normalizeText(cleanPattern);
      const txs = ctx.store.transactions;
      const nowIso = new Date().toISOString();

      const matched = [];
      const prevCatsSet = new Set();
      let totalVolume = 0;

      for (let i = 0; i < txs.length; i++) {
        const t = txs[i];
        if (!t) continue;
        if (t.userEditedCat === true) continue; // lançamento editado à mão nunca é sobrescrito por regra
        if (periodFilter) {
          const p = String(t.period || String(t.date || '').slice(0, 7));
          if (p !== periodFilter) continue;
        }
        const dNorm = normalizeText(t.description || '');
        if (!dNorm.includes(normPattern)) continue;

        if (t.cat) prevCatsSet.add(t.cat);
        t.cat = targetCategory;
        t.categorySource = 'ai';
        t.categoryLayer = 'ai';
        t.categoryConfidence = 0.9;
        t.categoryJustification = 'Recategorização solicitada pelo usuário ao Copiloto.';
        t.isTransfer = targetCategory.toLowerCase().includes('transferência') || targetCategory === 'Pagamento de Fatura';
        t.isInvestment = targetCategory === 'Investimento / Aplicação' || targetCategory === 'Rendimento Financeiro';
        t.excludedFromAnalytics = Boolean(t.isTransfer || t.isInvestment);
        t.updatedAt = nowIso;

        matched.push({
          id: t.id,
          description: t.description,
          date: String(t.date || t.period || '').slice(0, 10),
          amount: Number(t.amount) || 0
        });
        totalVolume += Math.abs(Number(t.amount) || 0);
      }

      if (
        matched.length === 0 &&
        (
          cleanPattern.split(/\s+/).length > 5 ||
          /\b(verifique|confira|cheque|transacoes|classificadas|categorizadas)\b/.test(normPattern)
        )
      ) {
        return {
          success: false,
          affectedCount: 0,
          pattern: cleanPattern,
          category: targetCategory,
          message: 'Não identifiquei um estabelecimento válido para criar regra automática. Informe o nome curto entre aspas, ex.: Recategorize "Hostinger" para "Assinaturas Digitais".'
        };
      }

      let ruleCreated = false;
      let ruleUpdated = false;
      if (createRule) {
        const ruleRes = upsertRule(ctx.store, {
          pattern: cleanPattern,
          cat: targetCategory,
          isRegex: false
        }, { applyRetroactive: false });
        ruleCreated = ruleRes.ruleCreated;
        ruleUpdated = ruleRes.ruleUpdated;
      }

      if (matched.length === 0 && !createRule) {
        return {
          success: false,
          affectedCount: 0,
          pattern: cleanPattern,
          category: targetCategory,
          message: `Nenhuma transação encontrada contendo "${cleanPattern}".`
        };
      }

      const persistRes = await persistFullUserDataToSupabase(user, ctx.store);
      if (!persistRes.ok) {
        throw new Error('Falha ao gravar recategorização no Supabase');
      }

      return {
        success: true,
        actionType: 'recategorize_and_rule',
        pattern: cleanPattern,
        category: targetCategory,
        affectedCount: matched.length,
        totalVolume: round2(totalVolume),
        previousCategories: Array.from(prevCatsSet),
        ruleCreated,
        ruleUpdated,
        sampleDescriptions: matched.slice(0, 5),
        refreshRequired: true
      };
    }

    case 'manage_categorization_rule': {
      const action = safeArgs.action;
      const cleanPattern = String(safeArgs.pattern || '').trim().replace(/^["'“”]+|["'“”]+$/g, '');
      if (!cleanPattern) {
        return { success: false, error: 'Padrão de texto da regra é obrigatório.' };
      }
      const normPattern = normalizeText(cleanPattern);
      const nowIso = new Date().toISOString();

      if (action === 'delete') {
        const delRes = deleteRule(ctx.store, cleanPattern);
        if (delRes.removedCount === 0) {
          return { success: false, removedCount: 0, pattern: cleanPattern, message: `Nenhuma regra encontrada para "${cleanPattern}".` };
        }
        await persistFullUserDataToSupabase(user, ctx.store);
        return {
          success: true,
          actionType: 'delete_rule',
          pattern: cleanPattern,
          removedCount: delRes.removedCount,
          refreshRequired: true
        };
      }

      const targetCategory = resolveCanonicalCategory(safeArgs.category);
      upsertRule(ctx.store, { pattern: cleanPattern, cat: targetCategory, isRegex: false }, { applyRetroactive: false });
      await persistFullUserDataToSupabase(user, ctx.store);
      return {
        success: true,
        actionType: 'create_rule',
        pattern: cleanPattern,
        category: targetCategory,
        refreshRequired: true
      };
    }

    case 'set_category_budget': {
      const targetCategory = resolveCanonicalCategory(safeArgs.category);
      const monthlyLimit = round2(safeArgs.monthlyLimit);
      if (!(monthlyLimit >= 0)) {
        return { success: false, error: 'Informe um limite mensal válido em BRL.' };
      }

      if (monthlyLimit === 0) {
        delete ctx.store.budgets[targetCategory];
      } else {
        ctx.store.budgets[targetCategory] = monthlyLimit;
      }

      await persistFullUserDataToSupabase(user, ctx.store);

      const spentCurrentMonth = round2(
        ctx.transactions
          .filter((t) => isRealizedTx(t) && t.flowType === 'expense' && t.period === ctx.currentPeriod && t.cat === targetCategory)
          .reduce((s, t) => s + t.flowValue, 0)
      );

      return {
        success: true,
        actionType: 'set_budget',
        category: targetCategory,
        monthlyLimit,
        spentCurrentMonth,
        currentPeriod: ctx.currentPeriod,
        refreshRequired: true
      };
    }

    case 'manage_financial_goal': {
      const action = safeArgs.action || 'create';
      const name = String(safeArgs.name || '').trim();
      if (!name) {
        return { success: false, error: 'Nome da meta financeira é obrigatório.' };
      }
      const normName = normalizeText(name);
      const existingIdx = ctx.store.savingsGoals.findIndex((g) => normalizeText(g.name) === normName);

      if (action === 'delete') {
        if (existingIdx === -1) {
          return { success: false, error: `Meta "${name}" não encontrada.` };
        }
        ctx.store.savingsGoals.splice(existingIdx, 1);
        await persistFullUserDataToSupabase(user, ctx.store);
        return {
          success: true,
          actionType: 'delete_goal',
          name,
          refreshRequired: true
        };
      }

      const targetAmount = round2(safeArgs.targetAmount);
      const currentAmount = round2(safeArgs.currentAmount || 0);

      if (existingIdx >= 0) {
        if (targetAmount > 0) ctx.store.savingsGoals[existingIdx].target = targetAmount;
        if (safeArgs.currentAmount !== undefined) ctx.store.savingsGoals[existingIdx].current = currentAmount;
      } else {
        ctx.store.savingsGoals.push({
          id: `goal-${Date.now()}`,
          name,
          target: targetAmount > 0 ? targetAmount : 1000,
          current: currentAmount,
          icon: '🎯',
          color: '#22C55E'
        });
      }

      await persistFullUserDataToSupabase(user, ctx.store);
      const saved = ctx.store.savingsGoals.find((g) => normalizeText(g.name) === normName);
      return {
        success: true,
        actionType: existingIdx >= 0 ? 'update_goal' : 'create_goal',
        goal: saved,
        refreshRequired: true
      };
    }

    case 'create_manual_transaction': {
      const desc = String(safeArgs.description || '').trim();
      const rawAmt = Math.abs(Number(safeArgs.amount) || 0);
      const type = safeArgs.type === 'income' ? 'income' : 'expense';
      if (!desc || rawAmt <= 0) {
        return { success: false, error: 'Informe descrição e valor maior que zero para registrar o lançamento.' };
      }

      const category = safeArgs.category ? resolveCanonicalCategory(safeArgs.category) : (type === 'income' ? 'Outros Recebimentos' : 'Outros');
      const dateStr = safeArgs.date && /^\d{4}-\d{2}-\d{2}$/.test(safeArgs.date)
        ? safeArgs.date
        : new Date().toISOString().slice(0, 10);

      let targetAcc = ctx.accounts[0];
      if (safeArgs.accountName) {
        const accNorm = normalizeText(safeArgs.accountName);
        targetAcc = ctx.accounts.find((a) => normalizeText(`${a.name} ${a.bankLabel}`).includes(accNorm)) || targetAcc;
      }

      if (!targetAcc) {
        targetAcc = {
          id: `acc-manual-${Date.now()}`,
          name: 'Carteira Manual FiFlow',
          bank: 'FiFlow Manual',
          type: 'checking',
          color: '#22C55E',
          initialBalance: 0
        };
        ctx.store.accounts.push(targetAcc);
      }

      const isCredit = targetAcc.type === 'credit' || targetAcc.type === 'CREDIT';
      const signedStoredAmount = isCredit
        ? (type === 'expense' ? rawAmt : -rawAmt)
        : (type === 'income' ? rawAmt : -rawAmt);

      const newId = `tx-ai-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const newTx = {
        id: newId,
        hash: newId,
        dedupeKey: newId,
        description: desc,
        cat: category,
        date: dateStr,
        period: dateStr.slice(0, 7),
        amount: round2(signedStoredAmount),
        status: 'Liquidado',
        accountId: targetAcc.id,
        operationType: isCredit ? 'CARTAO' : 'MANUAL',
        openFinance: false,
        userEditedCat: true,
        categorySource: 'ai',
        isTransfer: category.toLowerCase().includes('transferência') || category === 'Pagamento de Fatura',
        isInvestment: category === 'Investimento / Aplicação' || category === 'Rendimento Financeiro',
        excludedFromAnalytics: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };

      ctx.store.transactions.unshift(newTx);
      await persistFullUserDataToSupabase(user, ctx.store);
      await syncUserCategories(user.id, [category]);

      return {
        success: true,
        actionType: 'create_transaction',
        transaction: {
          id: newTx.id,
          description: desc,
          amount: rawAmt,
          type,
          category,
          date: dateStr,
          account: targetAcc.name
        },
        refreshRequired: true
      };
    }

    case 'apply_dashboard_filter': {
      const filters = {
        reset: Boolean(safeArgs.reset),
        category: safeArgs.category ? resolveCanonicalCategory(safeArgs.category) : null,
        period: safeArgs.period && /^\d{4}-\d{2}$/.test(safeArgs.period) ? safeArgs.period : null,
        type: safeArgs.type || null,
        searchQuery: safeArgs.searchQuery || null
      };
      return {
        success: true,
        actionType: 'apply_filter',
        uiAction: { type: 'apply_filter', filters },
        refreshRequired: false
      };
    }

    default:
      throw new Error(`Ferramenta não suportada: ${toolName}`);
  }
}
