// assets/js/fiflow-insights.js — Motor de Análise Proativa FiFlow (Proactive Insights Engine)
// Executa análises determinísticas em segundo plano sobre dados sincronizados do Open Finance.
// Compatível com Browser (window.FiFlowInsights) e Node.js (module.exports) para testes unitários.

(function (global) {
  'use strict';

  const STORAGE_DISMISSED_KEY = 'fiflow_dismissed_insights_v1';
  const STORAGE_LAST_RUN_KEY = 'fiflow_last_insights_run_ts';
  const STORAGE_SETTINGS_KEY = 'fiflow_insights_settings_v1';
  const STORAGE_CONFIRMED_SAVINGS_KEY = 'fiflow_confirmed_ai_savings_v1';
  const STORAGE_CONFIRMED_SAVINGS_LOG_KEY = 'fiflow_confirmed_ai_savings_log_v1';

  const DEFAULT_SETTINGS = {
    idleThreshold: 300.00,
    idleInactivityDays: 7,
    cdiAnnualRate: 0.1125, // 11,25% a.a. de referência para 100% do CDI
    burnRateLeadDay: 20,
    burnRateThresholdPct: 80,
    duplicateWindowDays: 7,
    silentIncreaseMinPct: 3.0,
    silentIncreaseMinDiff: 2.00,
    cashFlowHorizonDays: 7
  };

  const categorizationEngine = global.FiFlowCategorization ||
    (typeof require !== 'undefined' ? require('./fiflow-categorization-engine.js') : null);

  const MONTH_NAMES_PT = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
  ];

  // Armazenamento em memória (para ambientes sem localStorage como Node.js ou SSR)
  const inMemoryStorage = {};

  const storageAdapter = {
    getItem: (k) => {
      try {
        if (typeof localStorage !== 'undefined') {
          const val = localStorage.getItem(k);
          if (val !== null) return val;
        }
        return inMemoryStorage[k] ?? null;
      } catch {
        return inMemoryStorage[k] ?? null;
      }
    },
    setItem: (k, v) => {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(k, String(v));
        }
      } catch {
        // quota exceeded ou inacessível
      }
      inMemoryStorage[k] = String(v);
    },
    removeItem: (k) => {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.removeItem(k);
        }
      } catch {
        // ignora
      }
      delete inMemoryStorage[k];
    }
  };

  function round2(val) {
    return Math.round((Number(val) || 0) * 100) / 100;
  }

  function formatBRL(val) {
    const num = Number(val) || 0;
    try {
      return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(num);
    } catch {
      return `R$ ${num.toFixed(2).replace('.', ',')}`;
    }
  }

  function formatDateBR(isoStr) {
    if (!isoStr) return '--/--/----';
    const clean = String(isoStr).slice(0, 10);
    const parts = clean.split('-');
    if (parts.length !== 3) return clean;
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }

  function escapeHtml(str = '') {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getDaysInMonth(year, month1Based) {
    return new Date(year, month1Based, 0).getDate();
  }

  function parseDateIso(str) {
    if (!str) return null;
    const clean = String(str).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
    const [y, m, d] = clean.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function dateDiffInDays(isoA, isoB) {
    const da = parseDateIso(isoA);
    const db = parseDateIso(isoB);
    if (!da || !db) return 9999;
    return Math.round(Math.abs((da - db) / 86400000));
  }

  function addDaysIso(isoStr, days) {
    const d = parseDateIso(isoStr) || new Date();
    d.setDate(d.getDate() + days);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function shiftMonth(periodStr, shift) {
    const clean = String(periodStr || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(clean)) return clean;
    const [y, m] = clean.split('-').map(Number);
    const target = new Date(y, m - 1 + shift, 1);
    const ty = target.getFullYear();
    const tm = String(target.getMonth() + 1).padStart(2, '0');
    return `${ty}-${tm}`;
  }

  function getStoredSettings() {
    try {
      const raw = storageAdapter.getItem(STORAGE_SETTINGS_KEY);
      if (!raw) return { ...DEFAULT_SETTINGS };
      const parsed = JSON.parse(raw);
      return { ...DEFAULT_SETTINGS, ...parsed };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  function saveStoredSettings(newSettings) {
    try {
      const merged = { ...getStoredSettings(), ...newSettings };
      storageAdapter.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(merged));
      return merged;
    } catch {
      return getStoredSettings();
    }
  }

  function getDismissedMap() {
    try {
      const raw = storageAdapter.getItem(STORAGE_DISMISSED_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  function persistDismissal(insightId) {
    try {
      const map = getDismissedMap();
      map[String(insightId)] = Date.now();
      storageAdapter.setItem(STORAGE_DISMISSED_KEY, JSON.stringify(map));
    } catch (e) {
      console.warn('[FiFlow Insights]: erro ao gravar dispensa local:', e);
    }
  }

  function clearAllDismissals() {
    try {
      storageAdapter.removeItem(STORAGE_DISMISSED_KEY);
    } catch (e) {
      console.warn('[FiFlow Insights]: erro ao limpar dispensas locais:', e);
    }
  }

  function cleanMerchantDescription(rawDesc) {
    if (categorizationEngine) return categorizationEngine.normalizeDescription(rawDesc).displayName;
    return String(rawDesc || '').trim();
  }

  function resolveModel(input, referenceDate) {
    const rawInput = input || (typeof window !== 'undefined' && global.FiFlowApp?.getState?.()?.store) || {};
    if (rawInput && rawInput.today && Array.isArray(rawInput.lancamentos) && Array.isArray(rawInput.contas)) {
      return rawInput;
    }
    const selectors = global.FiFlowSelectors || (typeof require !== 'undefined' ? require('./fiflow-selectors.js') : null);
    if (selectors && typeof selectors.buildNormalizedModel === 'function') {
      return selectors.buildNormalizedModel(rawInput, referenceDate);
    }
    // Fallback básico caso FiFlowSelectors ainda não esteja carregado
    const ref = referenceDate instanceof Date ? referenceDate : new Date();
    const y = ref.getFullYear();
    const m = ref.getMonth() + 1;
    const d = ref.getDate();
    return {
      today: {
        year: y,
        month: m,
        day: d,
        iso: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        period: `${y}-${String(m).padStart(2, '0')}`
      },
      lancamentos: Array.isArray(rawInput?.transactions) ? rawInput.transactions.filter((t) => t && !t.deletedAt) : [],
      contas: Array.isArray(rawInput?.accounts) ? rawInput.accounts : [],
      contasPagar: Array.isArray(rawInput?.contasPagar) ? rawInput.contasPagar : [],
      orcamentos: Array.isArray(rawInput?.orcamentos) ? rawInput.orcamentos : []
    };
  }

  // =========================================================================
  // DETECTOR 1: ALERTA DE RITMO DE GASTOS (BURN RATE)
  // Compara o gasto acumulado da categoria no mês atual contra a média dos últimos
  // 3 meses proporcional ao dia do mês. Dispara se ultrapassar 80% do teto antes do dia 20.
  // =========================================================================
  function detectBurnRate(inputModel, options = {}) {
    const settings = { ...getStoredSettings(), ...options };
    const model = resolveModel(inputModel, options.referenceDate);
    const today = model.today;
    const pCurr = today.period;
    const daysInCurrMonth = getDaysInMonth(today.year, today.month);
    const dayThreshold = Number(settings.burnRateLeadDay || 20);
    const ratioThreshold = Number(settings.burnRateThresholdPct || 80) / 100;

    const pHist1 = shiftMonth(pCurr, -1);
    const pHist2 = shiftMonth(pCurr, -2);
    const pHist3 = shiftMonth(pCurr, -3);
    const histPeriods = [pHist1, pHist2, pHist3];

    // Mapeia categorias únicas de despesa
    const catSet = new Set();
    for (const l of model.lancamentos || []) {
      if (l.tipo === 'despesa' && l.categoriaId) {
        catSet.add(String(l.categoriaId).trim());
      }
    }

    const budgetsByCat = new Map();
    for (const b of model.orcamentos || []) {
      if (b && b.categoriaId) {
        const lim = Number(b.valorLimite || b.limite || b.valorPlanejado || b.amount || 0);
        if (lim > 0) budgetsByCat.set(String(b.categoriaId).trim(), lim);
      }
    }

    const insights = [];

    for (const cat of catSet) {
      if (!cat || cat.toLowerCase() === 'transferência' || cat.toLowerCase() === 'transferências') continue;

      // Gastos efetivados no mês atual
      const currTxs = (model.lancamentos || []).filter(
        (l) => l.tipo === 'despesa' && l.status === 'efetivado' && String(l.categoriaId).trim() === cat && l.period === pCurr
      );
      const spendCurrTotal = round2(currTxs.reduce((acc, l) => acc + (Number(l.valor) || 0), 0));

      // Gastos até o dia 20 no mês atual
      const spendBeforeDay20 = round2(
        currTxs.filter((l) => {
          const dayNum = Number(String(l.data).slice(8, 10)) || 1;
          return dayNum < dayThreshold;
        }).reduce((acc, l) => acc + (Number(l.valor) || 0), 0)
      );

      // Gastos nos 3 meses históricos
      const histTotals = histPeriods.map((p) => {
        return (model.lancamentos || [])
          .filter((l) => l.tipo === 'despesa' && l.status === 'efetivado' && String(l.categoriaId).trim() === cat && l.period === p)
          .reduce((acc, l) => acc + (Number(l.valor) || 0), 0);
      });

      const histNonZero = histTotals.filter((v) => v > 0);
      const histAverage = histNonZero.length > 0
        ? round2(histNonZero.reduce((a, b) => a + b, 0) / histNonZero.length)
        : 0;

      // Teto: orçamento cadastrado ou média histórica
      const budgetedCeiling = budgetsByCat.get(cat) || 0;
      const ceiling = budgetedCeiling > 0 ? budgetedCeiling : histAverage;

      if (ceiling < 40) continue; // Desconsidera categorias de valor irrisório

      const isCurrentBeforeDay20 = today.day < dayThreshold;
      const evaluatedSpend = isCurrentBeforeDay20 ? spendCurrTotal : spendBeforeDay20;

      // Condição inviolável: ultrapassar 80% do teto antes do dia 20
      if (evaluatedSpend >= ceiling * ratioThreshold) {
        const burnPct = round2((evaluatedSpend / ceiling) * 100);
        const refDay = isCurrentBeforeDay20 ? today.day : (dayThreshold - 1);
        const projected = round2((spendCurrTotal / Math.max(1, today.day)) * daysInCurrMonth);
        const monthName = MONTH_NAMES_PT[today.month - 1] || pCurr;
        const severity = burnPct >= 100 ? 'danger' : 'warning';

        const title = burnPct >= 100
          ? `Alerta Crítico de Ritmo: ${cat} estourou o teto`
          : `Alerta de Ritmo: ${cat} acelerado (${burnPct.toFixed(0)}%)`;

        const message = isCurrentBeforeDay20
          ? `Você já consumiu ${burnPct.toFixed(0)}% do teto mensal de ${formatBRL(ceiling)} até o dia ${refDay} de ${monthName} (gasto acumulado de ${formatBRL(evaluatedSpend)}). No ritmo atual, a projeção é fechar o mês em ${formatBRL(projected)}.`
          : `A categoria consumiu ${burnPct.toFixed(0)}% do teto de ${formatBRL(ceiling)} antes do dia ${dayThreshold} de ${monthName} (totalizou ${formatBRL(evaluatedSpend)}). Total acumulado atual: ${formatBRL(spendCurrTotal)}.`;

        const aiPrompt = `Detectei um alerta de ritmo de gastos acelerado (Burn Rate) no Radar Financeiro FiFlow:\n- Categoria: "${cat}"\n- Gasto acumulado no mês de ${monthName}: ${formatBRL(spendCurrTotal)} (sendo ${formatBRL(evaluatedSpend)} consumidos antes do dia 20)\n- Teto de referência (${budgetedCeiling > 0 ? 'Orçamento planejado' : 'Média dos últimos 3 meses'}): ${formatBRL(ceiling)}\n- Percentual consumido: ${burnPct.toFixed(1)}%\n- Projeção de fechamento: ${formatBRL(projected)}\n\nComo posso reequilibrar esses gastos e evitar um estouro maior até o fim do mês? Apresente sugestões práticas de corte ou contingência.`;

        insights.push({
          id: `burn_rate_${cat.replace(/\s+/g, '_')}_${pCurr}`,
          type: 'burn_rate',
          category: cat,
          severity,
          badgeLabel: 'Ritmo de Gastos',
          title,
          message,
          aiPrompt,
          metrics: {
            spent: evaluatedSpend,
            spentTotal: spendCurrTotal,
            ceiling,
            burnPct,
            projected,
            day: refDay,
            period: pCurr
          },
          createdAt: Date.now()
        });
      }
    }

    insights.sort((a, b) => b.metrics.burnPct - a.metrics.burnPct);
    return insights;
  }

  // Pedágio e corrida de aplicativo são cobranças frequentes de valor
  // repetido por natureza (mesma praça, mesma tarifa, dias diferentes):
  // tratá-las como duplicidade gerava alerta falso no Radar. Para elas, só
  // o mesmo dia com mesmo valor continua sendo suspeita de duplicidade.
  function isFrequentTransportCharge(tx, merchant) {
    const fold = (v) => String(v || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    const cat = fold(tx?.categoriaId || tx?.cat).trim();
    if (cat === 'pedagio' || cat === 'uber / 99 / taxi' || cat === 'onibus / metro') return true;
    const hay = fold(`${merchant || ''} ${tx?.descricao || tx?.description || ''}`);
    return /\b(pedagio|sem parar|conectcar|veloe|uber|99app|99 pop|cabify|indrive)\b/.test(hay);
  }

  // =========================================================================
  // DETECTOR 2: COBRANÇA DUPLICADA OU AUMENTO SILENCIOSO
  // Identifica transações com mesmo estabelecimento/descrição semelhante que
  // sofreram aumento de valor em relação ao mês anterior ou foram cobradas 2x em < 7 dias.
  // =========================================================================
  function detectDuplicateOrIncreasedCharges(inputModel, options = {}) {
    const settings = { ...getStoredSettings(), ...options };
    const model = resolveModel(inputModel, options.referenceDate);
    const today = model.today;
    const pCurr = today.period;
    const pPrev = shiftMonth(pCurr, -1);
    const dupWindow = Number(settings.duplicateWindowDays || 7);
    const minPctIncrease = Number(settings.silentIncreaseMinPct || 3.0);
    const minDiffIncrease = Number(settings.silentIncreaseMinDiff || 2.00);

    const insights = [];

    // --- Sub-detector 2A: Cobranças Duplicadas (< 7 dias) ---
    // Analisa despesas realizadas nos últimos 45 dias
    const horizonRecentIso = addDaysIso(today.iso, -45);
    const recentExpenses = (model.lancamentos || []).filter((l) => {
      return l.tipo === 'despesa' && l.status === 'efetivado' && l.data >= horizonRecentIso && !l.isTransfer;
    });

    const seenDupePairs = new Set();

    for (let i = 0; i < recentExpenses.length; i++) {
      const tA = recentExpenses[i];
      const merchantA = cleanMerchantDescription(tA.descricao);
      if (!merchantA || merchantA.length < 3) continue;

      for (let j = i + 1; j < recentExpenses.length; j++) {
        const tB = recentExpenses[j];
        if (tA.id === tB.id) continue;

        // Se ambos pertencerem a um parcelamento em grupo com números de parcelas distintos, não é duplicidade
        if (tA.grupoParcelaId && tB.grupoParcelaId && tA.grupoParcelaId === tB.grupoParcelaId && tA.numeroParcela !== tB.numeroParcela) {
          continue;
        }

        const merchantB = cleanMerchantDescription(tB.descricao);
        const isSameMerchant = merchantA.toLowerCase() === merchantB.toLowerCase() ||
          merchantA.toLowerCase().includes(merchantB.toLowerCase()) ||
          merchantB.toLowerCase().includes(merchantA.toLowerCase());

        if (!isSameMerchant) continue;

        // Mesmo valor (tolerância de R$ 0,02 para arredondamentos)
        const isSameAmount = Math.abs((Number(tA.valor) || 0) - (Number(tB.valor) || 0)) <= 0.02;
        if (!isSameAmount) continue;

        // Intervalo de dias <= 7; pedágio/Uber (cobrança frequente de valor
        // repetido) só é suspeita no mesmo dia — dias diferentes é uso normal.
        const diffDays = dateDiffInDays(tA.data, tB.data);
        const effectiveWindow = (isFrequentTransportCharge(tA, merchantA) || isFrequentTransportCharge(tB, merchantB))
          ? 0
          : dupWindow;
        if (diffDays <= effectiveWindow) {
          const pairKey = [tA.id, tB.id].sort().join('::');
          if (seenDupePairs.has(pairKey)) continue;
          seenDupePairs.add(pairKey);

          const title = `Possível cobrança duplicada: ${merchantA}`;
          const message = diffDays === 0
            ? `Identificamos duas cobranças de ${formatBRL(tA.valor)} para "${merchantA}" no mesmo dia (${formatDateBR(tA.data)}).`
            : `Identificamos duas cobranças de ${formatBRL(tA.valor)} para "${merchantA}" com intervalo de apenas ${diffDays} dia(s) (${formatDateBR(tA.data)} e ${formatDateBR(tB.data)}).`;
          const aiPrompt = `Identifiquei uma suspeita de cobrança duplicada no Radar Financeiro FiFlow:\n- Estabelecimento: "${merchantA}"\n- Valor da cobrança: ${formatBRL(tA.valor)}\n- Transação 1: ${formatDateBR(tA.data)} (ID: ${tA.id})\n- Transação 2: ${formatDateBR(tB.data)} (ID: ${tB.id})\n- Intervalo: ${diffDays} dia(s)\n\nComo devo verificar se isso foi um erro de processamento ou pré-autorização duplicada, e como proceder para contestar junto ao banco/cartão se necessário?`;

          insights.push({
            id: `dupe_${pairKey}`,
            type: 'duplicate_charge',
            severity: 'danger',
            badgeLabel: 'Cobrança Duplicada',
            title,
            message,
            aiPrompt,
            metrics: {
              merchant: merchantA,
              valor: tA.valor,
              diffDays,
              data1: tA.data,
              data2: tB.data,
              id1: tA.id,
              id2: tB.id
            },
            createdAt: Date.now()
          });
        }
      }
    }

    // --- Sub-detector 2B: Aumento Silencioso de Serviço/Assinatura Recorrente ---
    const txsCurr = (model.lancamentos || []).filter((l) => l.period === pCurr && l.tipo === 'despesa' && l.status === 'efetivado' && !l.isTransfer);
    const txsPrev = (model.lancamentos || []).filter((l) => l.period === pPrev && l.tipo === 'despesa' && l.status === 'efetivado' && !l.isTransfer);

    const prevByMerchant = new Map();
    for (const p of txsPrev) {
      const clean = cleanMerchantDescription(p.descricao).toLowerCase();
      if (!clean || clean.length < 3) continue;
      // Registra a maior ocorrência representativa do mês anterior
      if (!prevByMerchant.has(clean) || (prevByMerchant.get(clean).valor < p.valor)) {
        prevByMerchant.set(clean, p);
      }
    }

    const seenIncreaseMerchants = new Set();

    for (const curr of txsCurr) {
      if (curr.grupoParcelaId) continue; // Parcelas de financiamento têm valor fixo contratual
      const merchantClean = cleanMerchantDescription(curr.descricao);
      const merchantKey = merchantClean.toLowerCase();
      if (!merchantKey || merchantKey.length < 3 || seenIncreaseMerchants.has(merchantKey)) continue;

      const prev = prevByMerchant.get(merchantKey);
      if (prev && !prev.grupoParcelaId && (Number(prev.valor) || 0) > 0) {
        const vCurr = Number(curr.valor) || 0;
        const vPrev = Number(prev.valor) || 0;

        if (vCurr > vPrev) {
          const diffVal = round2(vCurr - vPrev);
          const diffPct = round2(((vCurr - vPrev) / vPrev) * 100);

          if (diffPct >= minPctIncrease && diffVal >= minDiffIncrease) {
            seenIncreaseMerchants.add(merchantKey);

            const mCurrName = MONTH_NAMES_PT[today.month - 1] || pCurr;
            const mPrevIdx = today.month === 1 ? 11 : today.month - 2;
            const mPrevName = MONTH_NAMES_PT[mPrevIdx] || pPrev;

            const title = `Aumento identificado: ${merchantClean}`;
            const message = `A cobrança de "${merchantClean}" subiu ${diffPct}%: era ${formatBRL(vPrev)} em ${mPrevName} e passou para ${formatBRL(vCurr)} em ${mCurrName} (+${formatBRL(diffVal)}).`;
            const aiPrompt = `Detectei um aumento de preço silencioso no Radar Financeiro FiFlow:\n- Serviço/Estabelecimento: "${merchantClean}"\n- Valor anterior (${mPrevName}): ${formatBRL(vPrev)}\n- Valor atual (${mCurrName}): ${formatBRL(vCurr)}\n- Variação: +${diffPct}% (+${formatBRL(diffVal)})\n\nEsse tipo de serviço costuma ter margem de negociação ou alternativas equivalentes mais econômicas no mercado? Como posso avaliar ou renegociar?`;

            insights.push({
              id: `silent_inc_${merchantKey.replace(/\s+/g, '_')}_${pCurr}`,
              type: 'silent_increase',
              severity: 'warning',
              badgeLabel: 'Aumento Silencioso',
              title,
              message,
              aiPrompt,
              metrics: {
                merchant: merchantClean,
                valorAnterior: vPrev,
                valorAtual: vCurr,
                diferenca: diffVal,
                percentual: diffPct,
                periodoAtual: pCurr,
                periodoAnterior: pPrev
              },
              createdAt: Date.now()
            });
          }
        }
      }
    }

    return insights;
  }

  // =========================================================================
  // DETECTOR 3: SALDO OCIOSO
  // Detecta saldo parado em conta corrente acima de limite configurável (padrão R$ 300,00)
  // sem movimentação há mais de 7 dias, calculando a perda estimada frente ao CDI atual.
  // =========================================================================
  function detectIdleBalances(inputModel, options = {}) {
    const settings = { ...getStoredSettings(), ...options };
    const model = resolveModel(inputModel, options.referenceDate);
    const today = model.today;
    const threshold = Number(settings.idleThreshold || 300.00);
    const inactivityDays = Number(settings.idleInactivityDays || 7);
    const cdiRate = Number(settings.cdiAnnualRate || 0.1125); // Ex: 11,25% a.a.

    const insights = [];

    const checkingAccounts = (model.contas || []).filter((c) => {
      const tipo = String(c.tipo || c.type || '').toLowerCase();
      return tipo === 'corrente' || tipo === 'checking';
    });

    for (const acc of checkingAccounts) {
      const saldo = round2(Number(acc.saldo ?? acc.computedBalance ?? acc.pluggyBalance ?? 0));
      if (saldo <= threshold) continue;

      // Busca a última saída (débito) realizada nesta conta
      const accountDebits = (model.lancamentos || []).filter((l) => {
        return String(l.contaId) === String(acc.id) && l.tipo === 'despesa' && l.status === 'efetivado' && l.data <= today.iso;
      });

      let daysIdle = 999;
      let lastDebitDate = null;

      if (accountDebits.length > 0) {
        accountDebits.sort((a, b) => String(b.data).localeCompare(String(a.data)));
        lastDebitDate = accountDebits[0].data;
        daysIdle = dateDiffInDays(today.iso, lastDebitDate);
      }

      if (daysIdle >= inactivityDays) {
        // Cálculo do rendimento equivalente a 100% do CDI
        const monthlyYield = round2(saldo * (Math.pow(1 + cdiRate, 1 / 12) - 1));
        const annualYield = round2(saldo * cdiRate);
        const cdiPctFormatted = `${(cdiRate * 100).toFixed(2).replace('.', ',')}% a.a.`;

        const title = `Saldo ocioso: ${acc.nome || acc.bankLabel}`;
        const message = `Você possui ${formatBRL(saldo)} parado na conta corrente sem movimentação de saída há ${daysIdle >= 999 ? 'mais de 30' : daysIdle} dias. Deixando esse valor aplicado a 100% do CDI (${cdiPctFormatted}), você renderia cerca de ${formatBRL(monthlyYield)} por mês (${formatBRL(annualYield)} ao ano).`;
        const aiPrompt = `Detectei um saldo ocioso no Radar Financeiro FiFlow:\n- Conta: "${acc.nome || acc.bankLabel}" (${acc.originLabel || 'Conta Corrente'})\n- Saldo parado: ${formatBRL(saldo)}\n- Dias sem débito: ${daysIdle >= 999 ? 'mais de 30' : daysIdle} dias\n- Perda estimada frente a 100% do CDI (${cdiPctFormatted}): ${formatBRL(monthlyYield)}/mês (~${formatBRL(annualYield)}/ano)\n\nQuais são as melhores opções de investimento de liquidez diária e baixo risco (CDB 100%+ CDI com resgate imediato, Caixinhas/Cofrinhos remunerados, Tesouro Selic) para rentabilizar esse dinheiro sem perder poder de pagamento quando eu precisar?`;

        insights.push({
          id: `idle_balance_${acc.id}`,
          type: 'idle_balance',
          severity: 'info',
          badgeLabel: 'Saldo Ocioso',
          title,
          message,
          aiPrompt,
          metrics: {
            contaId: acc.id,
            contaNome: acc.nome || acc.bankLabel,
            saldo,
            daysIdle,
            lastDebitDate,
            monthlyYield,
            annualYield,
            cdiRate
          },
          createdAt: Date.now()
        });
      }
    }

    insights.sort((a, b) => b.metrics.saldo - a.metrics.saldo);
    return insights;
  }

  // =========================================================================
  // DETECTOR 4: RISCO DE FLUXO DE CAIXA (PRÓXIMOS 7 DIAS)
  // Cruza o saldo líquido atual com as contas e faturas recorrentes previstas para os próximos 7 dias.
  // =========================================================================
  function detectCashFlowRisk(inputModel, options = {}) {
    const settings = { ...getStoredSettings(), ...options };
    const model = resolveModel(inputModel, options.referenceDate);
    const today = model.today;
    const horizonDays = Number(settings.cashFlowHorizonDays || 7);
    const horizonIso = addDaysIso(today.iso, horizonDays);

    // Saldo líquido disponível em contas à vista (corrente + poupança, exclui cartão e investimentos)
    const liquidBalance = round2(
      (model.contas || []).filter((c) => {
        const tipo = String(c.tipo || c.type || '').toLowerCase();
        return tipo === 'corrente' || tipo === 'checking' || tipo === 'poupanca' || tipo === 'savings';
      }).reduce((acc, c) => acc + Math.max(0, Number(c.saldo ?? c.computedBalance ?? c.pluggyBalance ?? 0)), 0)
    );

    const upcomingCommitments = [];

    // 1. Contas a pagar no período de 7 dias via FiFlowSelectors
    const selectors = global.FiFlowSelectors || (typeof require !== 'undefined' ? require('./fiflow-selectors.js') : null);
    if (selectors && typeof selectors.getContasPagarOcorrencias === 'function') {
      try {
        const allCp = selectors.getContasPagarOcorrencias(model, { monthsAhead: 2 }, options.referenceDate);
        for (const cp of allCp) {
          if (cp.vencimento >= today.iso && cp.vencimento <= horizonIso && cp.status !== 'paga') {
            upcomingCommitments.push({
              tipo: 'conta_pagar',
              descricao: cp.descricao,
              vencimento: cp.vencimento,
              valor: Number(cp.valor) || 0
            });
          }
        }
      } catch (err) {
        // Fallback para varredura direta caso o seletor falhe
      }
    }

    // 1B. Varredura direta em model.contasPagar (garante cobertura de mocks e itens únicos)
    for (const cp of model.contasPagar || []) {
      const v = String(cp.vencimento || '').slice(0, 10);
      if (v >= today.iso && v <= horizonIso && cp.status !== 'paga') {
        const val = Number(cp.valor) || 0;
        const already = upcomingCommitments.some(
          (c) => c.descricao === (cp.descricao || 'Conta a pagar') && Math.abs(c.valor - val) < 0.01 && c.vencimento === v
        );
        if (!already) {
          upcomingCommitments.push({
            tipo: 'conta_pagar',
            descricao: cp.descricao || 'Conta a pagar',
            vencimento: v,
            valor: val
          });
        }
      }
    }

    // 2. Faturas de cartão de crédito vencendo nos próximos 7 dias
    if (selectors && typeof selectors.getTodasFaturas === 'function') {
      try {
        const faturas = selectors.getTodasFaturas(model, options.referenceDate);
        for (const f of faturas) {
          if (f.vencimento >= today.iso && f.vencimento <= horizonIso && f.status !== 'paga' && Number(f.total) > 0) {
            upcomingCommitments.push({
              tipo: 'fatura_cartao',
              descricao: `Fatura ${f.cartaoNome || 'Cartão'} (${f.mes})`,
              vencimento: f.vencimento,
              valor: Number(f.total) || 0
            });
          }
        }
      } catch {
        // fallback
      }
    }

    // 3. Lançamentos previstos agendados (despesas) nos próximos 7 dias
    for (const l of model.lancamentos || []) {
      if (l.status === 'previsto' && l.tipo === 'despesa' && l.data >= today.iso && l.data <= horizonIso) {
        // Evita duplicar com contas a pagar já listadas
        const val = Number(l.valor) || 0;
        const alreadyListed = upcomingCommitments.some(
          (c) => c.descricao === l.descricao && Math.abs(c.valor - val) < 0.01 && c.vencimento === l.data
        );
        if (!alreadyListed) {
          upcomingCommitments.push({
            tipo: 'lancamento_previsto',
            descricao: l.descricao,
            vencimento: l.data,
            valor: val
          });
        }
      }
    }

    const totalCommitments7d = round2(upcomingCommitments.reduce((acc, c) => acc + c.valor, 0));
    const insights = [];

    if (totalCommitments7d > 0) {
      if (liquidBalance < totalCommitments7d) {
        const deficit = round2(totalCommitments7d - liquidBalance);
        const topBills = upcomingCommitments
          .slice()
          .sort((a, b) => b.valor - a.valor)
          .slice(0, 3)
          .map((c) => `${c.descricao} (${formatBRL(c.valor)}, em ${formatDateBR(c.vencimento)})`)
          .join(', ');

        const title = `Risco de Fluxo de Caixa: Déficit nos próximos 7 dias`;
        const message = `Compromissos de ${formatBRL(totalCommitments7d)} vencem até ${formatDateBR(horizonIso)}, mas seu saldo disponível é de ${formatBRL(liquidBalance)}. Déficit previsto de ${formatBRL(deficit)}. Principais contas: ${topBills}.`;
        const aiPrompt = `ALERTA DE RISCO DE FLUXO DE CAIXA no Radar Financeiro FiFlow:\n- Saldo líquido disponível: ${formatBRL(liquidBalance)}\n- Total de contas/faturas nos próximos 7 dias (até ${formatDateBR(horizonIso)}): ${formatBRL(totalCommitments7d)}\n- Déficit previsto: ${formatBRL(deficit)}\n- Contas críticas do período: ${topBills}\n\nQuais contas devo priorizar, adiar ou negociar para evitar entrar no cheque especial, pagar juros abusivos de cartão ou ter serviços interrompidos? Apresente um plano de emergência escalonado.`;

        insights.push({
          id: `cash_flow_deficit_${today.iso}`,
          type: 'cash_flow_risk',
          severity: 'danger',
          badgeLabel: 'Risco de Fluxo de Caixa',
          title,
          message,
          aiPrompt,
          metrics: {
            liquidBalance,
            totalCommitments7d,
            deficit,
            commitmentsCount: upcomingCommitments.length,
            horizonIso
          },
          createdAt: Date.now()
        });
      } else if (liquidBalance < totalCommitments7d * 1.15) {
        // Margem de segurança muito apertada (< 15%)
        const margin = round2(liquidBalance - totalCommitments7d);
        const title = `Atenção ao Fluxo de Caixa: Margem estreita em 7 dias`;
        const message = `Você tem ${formatBRL(totalCommitments7d)} a pagar até ${formatDateBR(horizonIso)}. Seu saldo de ${formatBRL(liquidBalance)} cobre as contas, mas deixará uma folga de apenas ${formatBRL(margin)}.`;
        const aiPrompt = `O Radar Financeiro FiFlow identificou uma margem de fluxo de caixa muito apertada nos próximos 7 dias:\n- Saldo disponível: ${formatBRL(liquidBalance)}\n- Contas a pagar até ${formatDateBR(horizonIso)}: ${formatBRL(totalCommitments7d)}\n- Margem restante: ${formatBRL(margin)}\n\nQuais cuidados devo tomar nesta semana para não comprometer essa margem com compras impulsivas ou imprevistos?`;

        insights.push({
          id: `cash_flow_tight_${today.iso}`,
          type: 'cash_flow_risk',
          severity: 'warning',
          badgeLabel: 'Atenção ao Fluxo',
          title,
          message,
          aiPrompt,
          metrics: {
            liquidBalance,
            totalCommitments7d,
            margin,
            commitmentsCount: upcomingCommitments.length,
            horizonIso
          },
          createdAt: Date.now()
        });
      }
    }

    return insights;
  }

  // =========================================================================
  // DETECTOR 5: LANÇAMENTOS ÓRFÃOS EM "OUTROS"
  // Identifica clusters de transações em "Outros" compartilhando padrões de
  // estabelecimento e sugere regra automática com execução em 1 clique.
  // =========================================================================
  function inferSuggestedCategory(merchant, txs = [], options = {}) {
    if (!categorizationEngine) return { category: null, confidence: 0, source: 'identification', justification: 'Motor de categorização indisponível.' };
    const representative = txs[0] || { description: merchant };
    return categorizationEngine.classifyTransaction(
      { ...representative, description: representative.descricao || representative.description || merchant },
      options
    );
  }

  function insightSection(ins) {
    if (ins.section) return ins.section;
    return ['orphan_expenses', 'identification_queue'].includes(ins.type) ? 'organization' : 'action';
  }

  function detectOrphanExpensesInOthers(inputModel, options = {}) {
    const model = resolveModel(inputModel, options.referenceDate);
    if (!categorizationEngine) return [];
    const generic = new Set(['', 'outros', 'outro', 'outros recebimentos', 'serviços', 'servicos', 'sem categoria', 'sem_categoria', 'geral', 'não categorizado', 'nao categorizado']);
    const history = (model.lancamentos || []).filter((l) => {
      const cat = String(l.categoriaId || l.cat || '').trim().toLowerCase();
      return cat && !generic.has(cat);
    }).map((l) => ({ description: l.descricao || l.description, cat: l.categoriaId || l.cat, userEditedCat: l.userEditedCat, categorySource: l.categorySource }));
    const rules = options.rules || model.userRules || [];
    const clusters = new Map();

    for (const l of model.lancamentos || []) {
      if (l.status !== 'efetivado' || l.isTransfer || l.tipo === 'transferencia') continue;
      const cat = String(l.categoriaId || l.cat || '').trim().toLowerCase();
      if (!generic.has(cat)) continue;
      const normalized = categorizationEngine.normalizeDescription(l.descricao || l.description || '');
      if (!normalized.merchantKey) continue;
      if (!clusters.has(normalized.merchantKey)) {
        clusters.set(normalized.merchantKey, {
          key: normalized.merchantKey,
          cleanMerchant: normalized.displayName,
          originalDescription: l.descricao || l.description || '',
          transactions: [],
          total: 0,
          lastDate: null
        });
      }
      const cluster = clusters.get(normalized.merchantKey);
      cluster.transactions.push(l);
      cluster.total = round2(cluster.total + (Number(l.valor) || 0));
      if (l.data && (!cluster.lastDate || l.data > cluster.lastDate)) cluster.lastDate = l.data;
    }

    const insights = [];
    for (const cluster of clusters.values()) {
      if (cluster.transactions.length < 2 && cluster.total < 50) continue;
      const classified = inferSuggestedCategory(cluster.originalDescription, cluster.transactions, { rules, history });
      const isQuestion = !classified.category;
      const confidencePct = Math.round((classified.confidence || 0) * 100);
      const title = isQuestion
        ? `Precisa da sua identificação: ${cluster.cleanMerchant}`
        : `Regra sugerida: ${cluster.cleanMerchant}`;
      const message = isQuestion
        ? `${cluster.transactions.length} lançamento(s) de "${cluster.cleanMerchant}" (${formatBRL(cluster.total)}${cluster.lastDate ? `, último em ${formatDateBR(cluster.lastDate)}` : ''}) precisam da sua identificação. ${classified.justification}`
        : `${cluster.transactions.length} lançamento(s) de "${cluster.cleanMerchant}" (${formatBRL(cluster.total)}) podem ir para "${classified.category}" com ${confidencePct}% de confiança. ${classified.justification}`;
      insights.push({
        id: `${isQuestion ? 'identify' : 'orphan'}_${cluster.key.toLowerCase()}`,
        type: isQuestion ? 'identification_queue' : 'orphan_expenses',
        section: 'organization',
        severity: 'info',
        badgeLabel: isQuestion ? 'Precisa da sua identificação' : 'Organização',
        title,
        message,
        aiPrompt: isQuestion
          ? `Ajude-me a identificar "${cluster.cleanMerchant}" (${cluster.transactions.length} lançamento(s), ${formatBRL(cluster.total)}). Não chute categoria pelo nome; pergunte o que é.`
          : `Avalie a sugestão de categorizar "${cluster.cleanMerchant}" como "${classified.category}" (${confidencePct}% de confiança). Evidência: ${classified.justification}`,
        suggestedCategory: classified.category,
        confidence: classified.confidence,
        justification: classified.justification,
        categorySource: classified.source,
        pattern: cluster.cleanMerchant,
        merchantKey: cluster.key,
        clusterCount: cluster.transactions.length,
        totalAmount: cluster.total,
        lastDate: cluster.lastDate,
        ruleProposal: isQuestion ? null : {
          descriptionPattern: cluster.cleanMerchant,
          targetCategory: classified.category,
          matchType: 'contains',
          confidence: classified.confidence,
          justification: classified.justification,
          source: classified.source
        },
        actions: isQuestion
          ? [{ label: 'Identificar', type: 'identify', primary: true }, { label: 'Ignorar', type: 'dismiss', primary: false }]
          : [{ label: 'Aprovar Regra', type: 'approve_rule', primary: true }, { label: 'Ignorar', type: 'dismiss', primary: false }],
        metrics: { merchant: cluster.cleanMerchant, count: cluster.transactions.length, total: cluster.total, suggestedCategory: classified.category, confidence: classified.confidence },
        createdAt: Date.now()
      });
    }
    insights.sort((a, b) => b.totalAmount - a.totalAmount);
    return insights;
  }

  // =========================================================================
  // COFRE DE ECONOMIA GERADA PELO FIFLOW (VALOR DESBLOQUEADO / APROVADO PELA IA)
  // =========================================================================
  function getConfirmedAiSavings() {
    try {
      const raw = storageAdapter.getItem(STORAGE_CONFIRMED_SAVINGS_KEY);
      return round2(Number(raw) || 0);
    } catch {
      return 0;
    }
  }

  function addConfirmedAiSavings(amount, description = 'Economia identificada pela IA') {
    const delta = round2(Number(amount) || 0);
    if (delta <= 0) return getConfirmedAiSavings();
    const current = getConfirmedAiSavings();
    const nextTotal = round2(current + delta);
    storageAdapter.setItem(STORAGE_CONFIRMED_SAVINGS_KEY, String(nextTotal));

    try {
      const logRaw = storageAdapter.getItem(STORAGE_CONFIRMED_SAVINGS_LOG_KEY);
      const list = logRaw ? JSON.parse(logRaw) : [];
      list.push({
        amount: delta,
        description,
        total: nextTotal,
        ts: Date.now()
      });
      storageAdapter.setItem(STORAGE_CONFIRMED_SAVINGS_LOG_KEY, JSON.stringify(list));
    } catch {
      // quota
    }

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('fiflow:ai-savings-updated', {
        detail: { total: nextTotal, delta, description }
      }));
    }
    return nextTotal;
  }

  // =========================================================================
  // EXECUÇÃO EM 1 CLIQUE: APROVAR REGRA AUTOMÁTICA
  // =========================================================================
  async function approveOrphanRule(ruleProposal, confirmedSavingsAmount = 0) {
    if (!ruleProposal || !ruleProposal.descriptionPattern || !ruleProposal.targetCategory) {
      throw new Error('Proposta de regra inválida');
    }

    const payload = {
      action: 'upsert',
      rule: {
        descriptionPattern: ruleProposal.descriptionPattern,
        targetCategory: ruleProposal.targetCategory,
        matchType: ruleProposal.matchType || 'contains',
        isActive: true
      },
      applyRetroactive: true
    };

    let headers = { 'Content-Type': 'application/json' };
    if (typeof window !== 'undefined' && global.FiFlowApp?.getAuthHeaders) {
      headers = global.FiFlowApp.getAuthHeaders({ 'Content-Type': 'application/json' });
    }

    const resp = await fetch('/api/rules', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    });

    if (!resp.ok) {
      const errData = await resp.json().catch(() => ({}));
      throw new Error(errData.error || 'Falha ao salvar regra na API');
    }

    const data = await resp.json();

    // Categorizar lançamentos não é economia: nenhum valor é creditado no
    // Cofre ao aprovar uma regra. O parâmetro confirmedSavingsAmount é
    // mantido apenas por compatibilidade com os chamadores e é ignorado.
    void confirmedSavingsAmount;

    // Marca o alerta como resolvido
    const insightKey = `orphan_${ruleProposal.descriptionPattern.toLowerCase().replace(/[^a-z0-9]/gi, '_')}`;
    persistDismissal(insightKey);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('fiflow:rule-applied', {
        detail: { rule: ruleProposal, affectedCount: data.affectedCount }
      }));
      if (global.FiFlowApp?.refreshStore) {
        await global.FiFlowApp.refreshStore();
      }
    }

    return { success: true, ...data };
  }

  // =========================================================================
  // SELETOR DO INSIGHT PRIORITÁRIO DO DIA (PARA O COPILOTO IA)
  // =========================================================================
  // Escolhe o prioritário de uma lista já analisada. renderRadar chamava
  // getPriorityInsight(model), que rodava a análise INTEIRA de novo
  // (detectores O(N) + órfãos) só p/ escolher 1 item do banner.
  function pickPriorityInsight(activeInsights) {
    const active = activeInsights || [];
    if (active.length === 0) return null;

    // 1. Prioridade Crítica (Perigo imediato)
    const dangerCashFlow = active.find((i) => i.type === 'cash_flow_risk' && i.severity === 'danger');
    if (dangerCashFlow) return dangerCashFlow;

    const dangerDupes = active.find((i) => i.type === 'duplicate_charge');
    if (dangerDupes) return dangerDupes;

    const criticalBurn = active.find((i) => i.type === 'burn_rate' && i.severity === 'danger');
    if (criticalBurn) return criticalBurn;

    // Organização nunca passa na frente de ação.
    // 2. Saldo Ocioso com Potencial de Remuneração
    const idle = active.find((i) => i.type === 'idle_balance');
    if (idle) return idle;

    // 4. Alertas de Ritmo ou Aumento
    const burn = active.find((i) => i.type === 'burn_rate');
    if (burn) return burn;

    const inc = active.find((i) => i.type === 'silent_increase');
    if (inc) return inc;

    return active.find((i) => insightSection(i) === 'action') || active[0];
  }

  function getPriorityInsight(inputModel, options = {}) {
    // Sem input, usa o modelo já computado pelo boot (não reconstrói).
    const input = inputModel || global.FiFlowApp?.getState?.()?.analytics?.model || undefined;
    const analysis = runProactiveAnalysis(input, options);
    return pickPriorityInsight(analysis.insights);
  }

  // =========================================================================
  // SERVIÇO / HOOK CENTRAL: useProactiveFinancialInsights
  // Executa os detectores determinísticos, sincroniza com localStorage e
  // expõe interface reativa para a UI e o Copiloto IA.
  // =========================================================================
  // Memo por identidade do modelo: boot disparava a análise 2-3x sobre o
  // mesmo modelo (autoHydrate + store-updated cache + store-updated fresh).
  // Assinatura cobre dispensados/settings; modelo novo = análise nova.
  const _analysisMemo = new WeakMap();
  function runProactiveAnalysis(storeOrModel, options = {}) {
    const model = resolveModel(storeOrModel, options.referenceDate);
    // Copiloto (servidor) recebe as dispensas do cliente para contar o
    // Radar igual à tela; sem a opção, vale o localStorage como sempre.
    const dismissedMap = (options.dismissedMap && typeof options.dismissedMap === 'object')
      ? options.dismissedMap
      : getDismissedMap();
    const memoizable = !options.referenceDate && model && typeof model === 'object';
    const memoSig = memoizable
      ? `${Object.keys(dismissedMap).sort().join(',')}|${JSON.stringify(getStoredSettings())}|${(options.rules || storeOrModel?.userRules || model.userRules || []).length}`
      : null;
    if (memoizable) {
      const hit = _analysisMemo.get(model);
      if (hit && hit.sig === memoSig) return hit.result;
    }

    const burnInsights = detectBurnRate(model, options);
    const dupeOrIncreaseInsights = detectDuplicateOrIncreasedCharges(model, options);
    const idleInsights = detectIdleBalances(model, options);
    const cashFlowInsights = detectCashFlowRisk(model, options);
    const orphanInsights = detectOrphanExpensesInOthers(model, { ...options, rules: options.rules || storeOrModel?.userRules || model.userRules || [] });

    const allInsights = [
      ...cashFlowInsights,
      ...burnInsights,
      ...dupeOrIncreaseInsights,
      ...orphanInsights,
      ...idleInsights
    ].map((ins) => ({ ...ins, section: insightSection(ins) }));

    // Separa ativos vs resolvidos (dispensados pelo usuário)
    const activeInsights = allInsights.filter((ins) => !dismissedMap[ins.id]);
    const resolvedInsights = allInsights.filter((ins) => Boolean(dismissedMap[ins.id]));

    // Grava timestamp da execução
    try {
      storageAdapter.setItem(STORAGE_LAST_RUN_KEY, String(Date.now()));
    } catch {
      // Ignora erro de cota
    }

    const actionInsights = activeInsights.filter((ins) => insightSection(ins) === 'action');
    const organizationInsights = activeInsights.filter((ins) => insightSection(ins) === 'organization');
    const result = {
      model,
      allInsights,
      insights: activeInsights,
      actionInsights,
      organizationInsights,
      counts: { action: actionInsights.length, organization: organizationInsights.length, total: activeInsights.length },
      resolvedInsights,
      activeCount: activeInsights.length,
      resolvedCount: resolvedInsights.length,
      timestamp: Date.now()
    };
    if (memoizable) _analysisMemo.set(model, { sig: memoSig, result });
    return result;
  }

  function useProactiveFinancialInsights(options = {}) {
    // Modelo já normalizado pelo boot evita rebuild completo por chamada.
    const store = options.store || global.FiFlowApp?.getState?.()?.analytics?.model || global.FiFlowApp?.getState?.()?.store || {};
    const result = runProactiveAnalysis(store, options);

    return {
      ...result,
      markAsResolved: (insightId) => {
        persistDismissal(insightId);
        return runProactiveAnalysis(store, options);
      },
      clearResolved: () => {
        clearAllDismissals();
        return runProactiveAnalysis(store, options);
      },
      settings: getStoredSettings(),
      updateSettings: (newSet) => saveStoredSettings(newSet),
      analyze: () => runProactiveAnalysis(store, options)
    };
  }

  // =========================================================================
  // RENDERIZADOR DO COMPONENTE "RADAR FINANCEIRO FIFLOW" (BANNER SLIM + MODAL POPUP)
  // No painel principal (index.html), exibe um banner slim executivo de 1 linha.
  // Ao clicar em "Ver todos os alertas", abre uma janela popup modal com a lista
  // completa filtrável e ações de 1 clique, com link para notifications.html.
  // =========================================================================
  let activeRadarModalTab = 'all';
  let activeRadarModalSearch = '';

  function renderRadarCard(ins) {
    const isDanger = ins.severity === 'danger';
    const isWarning = ins.severity === 'warning';
    const borderClass = isDanger
      ? 'border-l-4 border-l-rose-500 border-bgray-200 dark:border-darkblack-400'
      : (isWarning
          ? 'border-l-4 border-l-amber-500 border-bgray-200 dark:border-darkblack-400'
          : 'border-l-4 border-l-sky-500 border-bgray-200 dark:border-darkblack-400');

    const badgeBg = isDanger
      ? 'bg-rose-50 text-rose-600 dark:bg-rose-950/40 dark:text-rose-300'
      : (isWarning
          ? 'bg-amber-50 text-amber-600 dark:bg-amber-950/40 dark:text-amber-300'
          : 'bg-sky-50 text-sky-600 dark:bg-sky-950/40 dark:text-sky-300');

    return `
      <div class="fiflow-radar-card flex flex-col justify-between rounded-xl bg-white p-4 sm:p-5 shadow-sm dark:bg-darkblack-500 border ${borderClass} transition-all duration-300 hover:shadow-md" data-insight-id="${escapeHtml(ins.id)}" data-insight-type="${escapeHtml(ins.type)}" data-insight-severity="${escapeHtml(ins.severity)}">
        <div>
          <div class="flex items-center justify-between gap-2 mb-2">
            <span class="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold ${badgeBg}">
              ${escapeHtml(ins.badgeLabel)}
            </span>
            <span class="text-[11px] font-medium text-bgray-500 dark:text-bgray-50">
              Detectado hoje
            </span>
          </div>
          <h4 class="text-sm font-bold text-bgray-900 dark:text-white leading-tight mb-2">
            ${escapeHtml(ins.title)}
          </h4>
          <p class="text-xs text-bgray-600 dark:text-bgray-50 leading-relaxed mb-4">
            ${escapeHtml(ins.message)}
          </p>
          ${ins.confidence != null ? `<p class="text-[11px] text-bgray-500 dark:text-bgray-50 mb-3">Confiança: <strong>${Math.round(ins.confidence * 100)}%</strong>${ins.justification ? ` • ${escapeHtml(ins.justification)}` : ''}</p>` : ''}
        </div>
        <div class="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-bgray-100 dark:border-darkblack-400">
          ${ins.type === 'orphan_expenses' && ins.ruleProposal ? `
            <button type="button" class="fiflow-radar-approve-rule-btn flex items-center space-x-1.5 rounded-lg bg-success-300 hover:bg-success-400 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors" data-insight-id="${escapeHtml(ins.id)}">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="20 6 9 17 4 12"/>
              </svg>
              <span>Aprovar Regra</span>
            </button>
          ` : `
            <button type="button" class="fiflow-radar-ai-btn flex items-center space-x-1.5 rounded-lg bg-success-300 hover:bg-success-400 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors" data-insight-id="${escapeHtml(ins.id)}">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/>
              </svg>
              <span>Analisar com IA</span>
            </button>
          `}
          <button type="button" class="fiflow-radar-resolve-btn flex items-center space-x-1 rounded-lg border border-bgray-300 dark:border-darkblack-400 px-2.5 py-1.5 text-xs font-medium text-bgray-600 dark:text-bgray-50 hover:bg-bgray-100 dark:hover:bg-darkblack-600 transition-colors" data-insight-id="${escapeHtml(ins.id)}" title="Ocultar este alerta e marcar como resolvido">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="20 6 9 17 4 12"/>
            </svg>
            <span>Marcar como resolvido</span>
          </button>
        </div>
      </div>
    `;
  }

  function ensureRadarModalElement() {
    if (typeof document === 'undefined') return null;
    let modal = document.getElementById('fiflow-radar-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'fiflow-radar-modal';
      modal.className = 'fixed inset-0 z-50 hidden items-center justify-center bg-black/60 p-4 backdrop-blur-sm transition-opacity duration-300';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-labelledby', 'fiflowRadarModalTitle');
      modal.innerHTML = `
        <div class="relative flex flex-col w-full max-w-4xl max-h-[90vh] rounded-2xl border border-bgray-200 bg-white shadow-2xl dark:border-darkblack-400 dark:bg-darkblack-600 overflow-hidden">
          <!-- Modal Header -->
          <div class="flex items-center justify-between border-b border-bgray-100 dark:border-darkblack-400 px-6 py-4">
            <div class="flex items-center space-x-3">
              <div class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-50 dark:bg-darkblack-500 text-amber-500">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <circle cx="12" cy="12" r="10"/>
                  <path d="m4.93 4.93 4.24 4.24"/>
                  <path d="m14.83 9.17 4.24-4.24"/>
                  <path d="m14.83 14.83 4.24 4.24"/>
                  <path d="m9.17 14.83-4.24 4.24"/>
                  <circle cx="12" cy="12" r="3"/>
                </svg>
              </div>
              <div>
                <div class="flex flex-wrap items-center gap-2">
                  <h3 id="fiflowRadarModalTitle" class="text-base font-bold text-bgray-900 dark:text-white">Radar Financeiro FiFlow</h3>
                  <span id="fiflowRadarModalCountBadge" class="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                    0 alertas
                  </span>
                </div>
                <p class="text-xs text-bgray-500 dark:text-bgray-50 mt-0.5">
                  Diagnósticos matemáticos proativos calculados sobre dados do Open Finance
                </p>
              </div>
            </div>
            <button type="button" id="fiflowRadarModalClose" class="flex h-8 w-8 items-center justify-center rounded-lg bg-bgray-100 text-base font-bold text-bgray-700 hover:bg-bgray-200 dark:bg-darkblack-500 dark:text-white transition-colors" title="Fechar (ESC)">
              ×
            </button>
          </div>

          <!-- Modal Filter Toolbar -->
          <div class="border-b border-bgray-100 dark:border-darkblack-400 px-6 py-3 bg-bgray-50/50 dark:bg-darkblack-500/30">
            <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <!-- Search Input -->
              <div class="relative flex-1">
                <span class="absolute inset-y-0 left-0 flex items-center pl-3 pointer-events-none text-bgray-400">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <circle cx="11" cy="11" r="8"/>
                    <line x1="21" y1="21" x2="16.65" y2="16.65"/>
                  </svg>
                </span>
                <input type="text" id="fiflowRadarSearchInput" placeholder="Buscar por estabelecimento, categoria ou mensagem..." class="h-9 w-full rounded-lg border border-bgray-200 bg-white pl-9 pr-3 text-xs font-medium text-bgray-900 placeholder:text-bgray-400 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" />
              </div>

              <!-- Filter Pills -->
              <div id="fiflowRadarFilterTabs" class="flex flex-wrap items-center gap-1.5 shrink-0">
                <button type="button" data-radar-tab="all" class="fiflow-radar-tab-btn rounded-lg px-2.5 py-1 text-xs font-semibold bg-success-300 text-white transition-colors">
                  Todos (<span id="fiflowTabCountAll">0</span>)
                </button>
                <button type="button" data-radar-tab="critical" class="fiflow-radar-tab-btn rounded-lg px-2.5 py-1 text-xs font-semibold bg-bgray-100 text-bgray-600 hover:bg-bgray-200 dark:bg-darkblack-500 dark:text-bgray-50 transition-colors">
                  Críticos (<span id="fiflowTabCountCritical">0</span>)
                </button>
                <button type="button" data-radar-tab="warning" class="fiflow-radar-tab-btn rounded-lg px-2.5 py-1 text-xs font-semibold bg-bgray-100 text-bgray-600 hover:bg-bgray-200 dark:bg-darkblack-500 dark:text-bgray-50 transition-colors">
                  Atenção (<span id="fiflowTabCountWarning">0</span>)
                </button>
                <button type="button" data-radar-tab="orphan" class="fiflow-radar-tab-btn rounded-lg px-2.5 py-1 text-xs font-semibold bg-bgray-100 text-bgray-600 hover:bg-bgray-200 dark:bg-darkblack-500 dark:text-bgray-50 transition-colors">
                  Organizar (<span id="fiflowTabCountOrphan">0</span>)
                </button>
                <button type="button" data-radar-tab="idle" class="fiflow-radar-tab-btn rounded-lg px-2.5 py-1 text-xs font-semibold bg-bgray-100 text-bgray-600 hover:bg-bgray-200 dark:bg-darkblack-500 dark:text-bgray-50 transition-colors">
                  Saldos (<span id="fiflowTabCountIdle">0</span>)
                </button>
              </div>
            </div>
          </div>

          <!-- Modal Body (Cards Container) -->
          <div id="fiflowRadarCardsContainer" class="flex-1 overflow-y-auto p-4 sm:p-6" style="max-height: calc(88vh - 190px);">
            <!-- Cards rendered dynamically -->
          </div>

          <!-- Modal Footer -->
          <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-t border-bgray-100 dark:border-darkblack-400 px-6 py-3.5 bg-bgray-50/40 dark:bg-darkblack-500/20">
            <a href="notifications.html" class="flex items-center space-x-1.5 text-xs font-semibold text-bgray-600 hover:text-success-300 dark:text-bgray-50 dark:hover:text-success-300 transition-colors">
              <span>Gerenciar histórico completo em Notificações</span>
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M5 12h14M12 5l7 7-7 7"/>
              </svg>
            </a>
            <div class="flex items-center space-x-2 self-end sm:self-center">
              <button type="button" id="fiflowRadarModalClearBtn" class="hidden text-xs font-semibold text-bgray-500 hover:text-bgray-900 dark:text-bgray-50 dark:hover:text-white transition-colors underline mr-2">
                Restaurar resolvidos
              </button>
              <button type="button" id="fiflowRadarModalCloseFooter" class="rounded-lg border border-bgray-300 dark:border-darkblack-400 px-4 py-1.5 text-xs font-semibold text-bgray-700 hover:bg-bgray-100 dark:text-white dark:hover:bg-darkblack-500 transition-colors">
                Fechar
              </button>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(modal);

      // Eventos de fechamento
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeRadarModal();
      });
      const closeBtn = modal.querySelector('#fiflowRadarModalClose');
      if (closeBtn) closeBtn.addEventListener('click', () => closeRadarModal());
      const closeFooterBtn = modal.querySelector('#fiflowRadarModalCloseFooter');
      if (closeFooterBtn) closeFooterBtn.addEventListener('click', () => closeRadarModal());

      // ESC listener
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          const m = document.getElementById('fiflow-radar-modal');
          if (m && !m.classList.contains('hidden')) {
            closeRadarModal();
          }
        }
      });

      // Busca e filtros
      const searchInput = modal.querySelector('#fiflowRadarSearchInput');
      if (searchInput) {
        searchInput.addEventListener('input', (e) => {
          activeRadarModalSearch = e.target.value.trim().toLowerCase();
          updateRadarModalCards();
        });
      }

      modal.querySelectorAll('.fiflow-radar-tab-btn').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          activeRadarModalTab = btn.getAttribute('data-radar-tab') || 'all';
          updateRadarModalTabButtons();
          updateRadarModalCards();
        });
      });

      const clearBtn = modal.querySelector('#fiflowRadarModalClearBtn');
      if (clearBtn) {
        clearBtn.addEventListener('click', (e) => {
          e.preventDefault();
          clearAllDismissals();
          renderRadar();
          openRadarModal(activeRadarModalTab, activeRadarModalSearch);
        });
      }
    }
    return modal;
  }

  function updateRadarModalTabButtons() {
    const modal = document.getElementById('fiflow-radar-modal');
    if (!modal) return;
    modal.querySelectorAll('.fiflow-radar-tab-btn').forEach((btn) => {
      const tab = btn.getAttribute('data-radar-tab');
      if (tab === activeRadarModalTab) {
        btn.className = 'fiflow-radar-tab-btn rounded-lg px-2.5 py-1 text-xs font-semibold bg-success-300 text-white shadow-sm transition-colors';
      } else {
        btn.className = 'fiflow-radar-tab-btn rounded-lg px-2.5 py-1 text-xs font-semibold bg-bgray-100 text-bgray-600 hover:bg-bgray-200 dark:bg-darkblack-500 dark:text-bgray-50 transition-colors';
      }
    });
  }

  function updateRadarModalCards() {
    const modal = document.getElementById('fiflow-radar-modal');
    if (!modal) return;
    const cardsContainer = modal.querySelector('#fiflowRadarCardsContainer');
    if (!cardsContainer) return;

    const data = useProactiveFinancialInsights();
    const activeInsights = data.insights || [];
    const resolvedCount = data.resolvedCount || 0;

    // Atualiza contadores dos tabs
    const dangerCount = activeInsights.filter((i) => i.severity === 'danger').length;
    const warningCount = activeInsights.filter((i) => i.severity === 'warning').length;
    const orphanCount = activeInsights.filter((i) => insightSection(i) === 'organization').length;
    const idleCount = activeInsights.filter((i) => i.type === 'idle_balance').length;

    const countAllEl = modal.querySelector('#fiflowTabCountAll');
    if (countAllEl) countAllEl.textContent = String(activeInsights.length);
    const countCritEl = modal.querySelector('#fiflowTabCountCritical');
    if (countCritEl) countCritEl.textContent = String(dangerCount);
    const countWarnEl = modal.querySelector('#fiflowTabCountWarning');
    if (countWarnEl) countWarnEl.textContent = String(warningCount);
    const countOrphEl = modal.querySelector('#fiflowTabCountOrphan');
    if (countOrphEl) countOrphEl.textContent = String(orphanCount);
    const countIdleEl = modal.querySelector('#fiflowTabCountIdle');
    if (countIdleEl) countIdleEl.textContent = String(idleCount);

    const countBadge = modal.querySelector('#fiflowRadarModalCountBadge');
    if (countBadge) {
      countBadge.textContent = `${activeInsights.length} ${activeInsights.length === 1 ? 'alerta ativo' : 'alertas ativos'}`;
      if (dangerCount > 0) {
        countBadge.className = 'inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300';
      } else {
        countBadge.className = 'inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300';
      }
    }

    const clearBtn = modal.querySelector('#fiflowRadarModalClearBtn');
    if (clearBtn) {
      if (resolvedCount > 0) {
        clearBtn.classList.remove('hidden');
        clearBtn.textContent = `Restaurar resolvidos (${resolvedCount})`;
      } else {
        clearBtn.classList.add('hidden');
      }
    }

    // Filtra insights de acordo com o tab ativo e busca textual
    let filtered = activeInsights;

    if (activeRadarModalTab === 'critical') {
      filtered = filtered.filter((i) => i.severity === 'danger');
    } else if (activeRadarModalTab === 'warning') {
      filtered = filtered.filter((i) => i.severity === 'warning');
    } else if (activeRadarModalTab === 'orphan') {
      filtered = filtered.filter((i) => insightSection(i) === 'organization');
    } else if (activeRadarModalTab === 'idle') {
      filtered = filtered.filter((i) => i.type === 'idle_balance');
    }

    if (activeRadarModalSearch) {
      const q = activeRadarModalSearch.toLowerCase();
      filtered = filtered.filter((i) => {
        return (
          (i.title && i.title.toLowerCase().includes(q)) ||
          (i.message && i.message.toLowerCase().includes(q)) ||
          (i.badgeLabel && i.badgeLabel.toLowerCase().includes(q)) ||
          (i.pattern && i.pattern.toLowerCase().includes(q))
        );
      });
    }

    if (activeInsights.length === 0) {
      cardsContainer.innerHTML = `
        <div class="flex flex-col items-center justify-center py-16 text-center">
          <div class="flex h-12 w-12 items-center justify-center rounded-full bg-success-50 text-success-300 dark:bg-darkblack-500 mb-3">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="20 6 9 17 4 12"/>
            </svg>
          </div>
          <h4 class="text-base font-bold text-bgray-900 dark:text-white">Tudo em dia!</h4>
          <p class="text-xs text-bgray-500 dark:text-bgray-50 mt-1 max-w-sm">
            Nenhum alerta pendente no momento. Todos os diagnósticos foram verificados ou resolvidos.
          </p>
        </div>
      `;
      return;
    }

    if (filtered.length === 0) {
      cardsContainer.innerHTML = `
        <div class="flex flex-col items-center justify-center py-12 text-center">
          <p class="text-sm font-medium text-bgray-500 dark:text-bgray-50">
            Nenhum alerta encontrado com os filtros atuais.
          </p>
          <button type="button" class="mt-3 text-xs font-semibold text-success-300 hover:underline" onclick="window.FiFlowInsights.openModal('all', '')">
            Limpar filtros e busca
          </button>
        </div>
      `;
      return;
    }

    cardsContainer.innerHTML = `
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        ${filtered.map(renderRadarCard).join('')}
      </div>
    `;

    bindRadarCardActions(cardsContainer);
    if (global.FiFlowPrivacy?.applyMoneyMasks) {
      global.FiFlowPrivacy.applyMoneyMasks(cardsContainer);
    }
  }

  function openRadarModal(filterTab = 'all', searchQuery = '') {
    if (typeof document === 'undefined') return;
    const modal = ensureRadarModalElement();
    if (!modal) return;

    activeRadarModalTab = filterTab || 'all';
    activeRadarModalSearch = searchQuery || '';

    const searchInput = modal.querySelector('#fiflowRadarSearchInput');
    if (searchInput) searchInput.value = activeRadarModalSearch;

    updateRadarModalTabButtons();
    updateRadarModalCards();

    modal.classList.remove('hidden');
    modal.classList.add('flex');
    document.body.classList.add('overflow-hidden');
  }

  function closeRadarModal() {
    if (typeof document === 'undefined') return;
    const modal = document.getElementById('fiflow-radar-modal');
    if (modal) {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    }
    document.body.classList.remove('overflow-hidden');
  }

  function bindRadarCardActions(container) {
    if (!container) return;

    // Ação: Analisar com IA
    container.querySelectorAll('.fiflow-radar-ai-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const id = btn.getAttribute('data-insight-id');
        const list = useProactiveFinancialInsights().allInsights;
        const target = list.find((ins) => ins.id === id);
        if (target && target.aiPrompt) {
          closeRadarModal();
          triggerAiAnalysis(target.aiPrompt);
        }
      });
    });

    // Ação: Aprovar Regra (Lançamentos Órfãos)
    container.querySelectorAll('.fiflow-radar-approve-rule-btn').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.preventDefault();
        const id = btn.getAttribute('data-insight-id');
        const list = useProactiveFinancialInsights().allInsights;
        const target = list.find((ins) => ins.id === id);
        if (!target || !target.ruleProposal) return;

        if (global.FiFlowConfirmAction) {
          const okApprove = await global.FiFlowConfirmAction({
            title: 'Aprovar esta regra?',
            message: `A regra "${target.ruleProposal.descriptionPattern || target.ruleProposal.pattern || ''}" será criada e aplicada retroativamente à categoria "${target.ruleProposal.targetCategory || target.ruleProposal.cat || ''}", recategorizando os lançamentos atingidos. Você pode editar ou excluir a regra depois em Categorias e regras.`,
            confirmLabel: 'Aprovar regra',
            danger: false
          });
          if (!okApprove) return;
        }

        btn.disabled = true;
        const origHtml = btn.innerHTML;
        btn.innerHTML = `<span>Aplicando...</span>`;

        try {
          await approveOrphanRule(target.ruleProposal, target.totalAmount);
          btn.innerHTML = `<span>✓ Regra Aprovada</span>`;
          btn.classList.remove('bg-success-300', 'hover:bg-success-400');
          btn.classList.add('bg-success-400', 'cursor-default');

          const card = btn.closest('.fiflow-radar-card');
          if (card) {
            setTimeout(() => {
              card.style.opacity = '0';
              card.style.transform = 'translateY(-6px)';
              card.style.transition = 'opacity 0.25s ease, transform 0.25s ease';
              setTimeout(() => {
                updateRadarModalCards();
                renderRadar();
              }, 260);
            }, 600);
          }
        } catch (err) {
          btn.disabled = false;
          btn.innerHTML = origHtml;
          alert(`Erro ao aprovar regra: ${err.message}`);
        }
      });
    });

    // Ação: Marcar como resolvido
    container.querySelectorAll('.fiflow-radar-resolve-btn').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.preventDefault();
        const id = btn.getAttribute('data-insight-id');
        if (!id) return;
        if (global.FiFlowConfirmAction) {
          const okDismiss = await global.FiFlowConfirmAction({
            title: 'Dispensar este alerta?',
            message: 'O alerta sai da sua lista e não volta a ser exibido. Nenhum lançamento é alterado e nenhuma regra é criada.',
            confirmLabel: 'Dispensar alerta'
          });
          if (!okDismiss) return;
        }
        const card = btn.closest('.fiflow-radar-card');
        if (card) {
          card.style.opacity = '0';
          card.style.transform = 'translateY(-6px)';
          card.style.transition = 'opacity 0.25s ease, transform 0.25s ease';
        }
        setTimeout(() => {
          persistDismissal(id);
          updateRadarModalCards();
          renderRadar();
        }, 260);
      });
    });
  }

  function renderRadar(targetContainerOrId, insightsResult) {
    let container = typeof targetContainerOrId === 'string'
      ? document.getElementById(targetContainerOrId)
      : targetContainerOrId;

    if (!container && typeof document !== 'undefined') {
      container = document.getElementById('fiflow-proactive-radar');
    }

    // Se ainda não existir no DOM da index.html, injeta acima do bloco de KPIs
    if (!container && typeof document !== 'undefined') {
      const kpiRow = document.querySelector('[data-fiflow-kpi-row="true"]');
      if (kpiRow && kpiRow.parentNode) {
        container = document.createElement('div');
        container.id = 'fiflow-proactive-radar';
        container.className = 'mb-[24px] w-full';
        container.setAttribute('data-fiflow-radar', 'true');
        kpiRow.parentNode.insertBefore(container, kpiRow);
      } else {
        return;
      }
    }

    if (!container) return;
    container.removeAttribute('aria-busy');

    const data = insightsResult || useProactiveFinancialInsights();
    const activeInsights = data.insights || [];
    const resolvedCount = data.resolvedCount || 0;

    // Garante que a estrutura modal exista pronta no DOM
    ensureRadarModalElement();

    // Se não há alertas ativos e nenhum resolvido, ou tudo em ordem
    if (activeInsights.length === 0) {
      container.innerHTML = `
        <div class="w-full rounded-lg bg-white p-5 dark:bg-darkblack-600 dark:border dark:border-darkblack-400 transition-all duration-300">
          <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div class="flex items-center space-x-3">
              <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-success-50 dark:bg-darkblack-500 text-success-300">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
                  <path d="M9 12l2 2 4-4"/>
                </svg>
              </div>
              <div>
                <div class="flex items-center space-x-2">
                  <h3 class="text-base font-bold text-bgray-900 dark:text-white">Radar Financeiro FiFlow</h3>
                  <span class="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-success-50 text-success-400 dark:bg-darkblack-500 dark:text-success-300">
                    <span class="mr-1.5 h-1.5 w-1.5 rounded-full bg-success-300 animate-pulse"></span>
                    Em dia
                  </span>
                </div>
                <p class="text-xs text-bgray-500 dark:text-bgray-50 mt-0.5">
                  Nenhum alerta crítico ou desvio detectado no Open Finance. Gastos, faturas e saldo sob controle.
                </p>
              </div>
            </div>
            <div class="flex items-center space-x-2 self-end sm:self-center">
              ${resolvedCount > 0 ? `
                <button type="button" class="fiflow-radar-clear-btn text-xs font-semibold text-bgray-600 hover:text-bgray-900 dark:text-bgray-50 dark:hover:text-white transition-colors underline">
                  Restaurar alertas resolvidos (${resolvedCount})
                </button>
              ` : ''}
              <button type="button" class="fiflow-radar-recheck-btn flex items-center space-x-1.5 rounded-lg border border-bgray-200 dark:border-darkblack-400 bg-bgray-100 dark:bg-darkblack-500 px-3 py-1.5 text-xs font-medium text-bgray-700 dark:text-bgray-50 hover:bg-bgray-200 dark:hover:bg-darkblack-400 transition-colors" title="Recalcular diagnósticos">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0 1 18.8-4.3M22 12.5a10 10 0 0 1-18.8 4.2"/>
                </svg>
                <span>Verificar agora</span>
              </button>
            </div>
          </div>
        </div>
      `;

      bindRadarBannerEvents(container);
      if (global.FiFlowPrivacy?.applyMoneyMasks) {
        global.FiFlowPrivacy.applyMoneyMasks(container);
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('fiflow:layout-changed'));
      }
      return;
    }

    // Identifica o insight prioritário para exibir no banner resumido
    const priority = pickPriorityInsight(activeInsights) || activeInsights[0];
    const hasDanger = activeInsights.some((i) => i.severity === 'danger');

    container.innerHTML = `
      <div class="w-full rounded-lg bg-white p-5 dark:bg-darkblack-600 dark:border dark:border-darkblack-400 transition-all duration-300">
        <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div class="flex items-center space-x-3.5 min-w-0">
            <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${hasDanger ? 'bg-rose-50 text-rose-500 dark:bg-rose-950/50 dark:text-rose-400' : 'bg-amber-50 text-amber-500 dark:bg-darkblack-500 dark:text-amber-400'}">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="10"/>
                <path d="m4.93 4.93 4.24 4.24"/>
                <path d="m14.83 9.17 4.24-4.24"/>
                <path d="m14.83 14.83 4.24 4.24"/>
                <path d="m9.17 14.83-4.24 4.24"/>
                <circle cx="12" cy="12" r="3"/>
              </svg>
            </div>
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-2">
                <h3 class="text-base font-bold text-bgray-900 dark:text-white leading-none">Radar Financeiro FiFlow</h3>
                <span class="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold ${hasDanger ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300' : 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'}">
                  ${data.counts?.action ?? activeInsights.length} precisam de ação • ${data.counts?.organization ?? 0} para organizar
                </span>
                ${resolvedCount > 0 ? `
                  <span class="text-[11px] font-medium text-bgray-400 dark:text-bgray-50">
                    (${resolvedCount} resolvidos)
                  </span>
                ` : ''}
              </div>
              <p class="text-xs text-bgray-600 dark:text-bgray-50 mt-1 truncate max-w-2xl">
                <strong class="font-semibold text-bgray-800 dark:text-white">Alerta prioritário:</strong> ${escapeHtml(priority.title)}
                <span class="mx-1 text-bgray-400">•</span>
                <span class="text-bgray-500 dark:text-bgray-50">${escapeHtml(priority.badgeLabel)}</span>
              </p>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2.5 shrink-0 self-start lg:self-center">
            ${resolvedCount > 0 ? `
              <button type="button" class="fiflow-radar-clear-btn text-xs font-semibold text-bgray-500 hover:text-bgray-900 dark:text-bgray-50 dark:hover:text-white transition-colors underline mr-1">
                Restaurar (${resolvedCount})
              </button>
            ` : ''}
            <button type="button" class="fiflow-radar-recheck-btn flex items-center space-x-1.5 rounded-lg border border-bgray-200 dark:border-darkblack-400 bg-bgray-100 dark:bg-darkblack-500 px-3 py-2 text-xs font-medium text-bgray-700 dark:text-bgray-50 hover:bg-bgray-200 dark:hover:bg-darkblack-400 transition-colors" title="Recalcular diagnósticos">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21.5 2v6h-6M2.5 22v-6h6M2 11.5a10 10 0 0 1 18.8-4.3M22 12.5a10 10 0 0 1-18.8 4.2"/>
              </svg>
              <span>Recalcular</span>
            </button>
            <button type="button" class="fiflow-radar-open-modal-btn flex items-center space-x-2 rounded-lg bg-success-300 hover:bg-success-400 px-4 py-2 text-xs font-bold text-white shadow-sm transition-colors">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M15 3h6v6"/>
                <path d="M9 21H3v-6"/>
                <path d="M21 3l-7 7"/>
                <path d="M3 21l7-7"/>
              </svg>
              <span>Ver Radar (${data.counts?.action ?? 0} ação • ${data.counts?.organization ?? 0} organização)</span>
            </button>
          </div>
        </div>
      </div>
    `;

    bindRadarBannerEvents(container);
    if (global.FiFlowPrivacy?.applyMoneyMasks) {
      global.FiFlowPrivacy.applyMoneyMasks(container);
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('fiflow:layout-changed'));
    }
  }

  function bindRadarBannerEvents(container) {
    if (!container) return;

    // Ação: Abrir modal do Radar
    container.querySelectorAll('.fiflow-radar-open-modal-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        openRadarModal('all');
      });
    });

    // Ação: Restaurar resolvidos
    container.querySelectorAll('.fiflow-radar-clear-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        clearAllDismissals();
        renderRadar(container);
      });
    });

    // Ação: Recalcular
    container.querySelectorAll('.fiflow-radar-recheck-btn').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const icon = btn.querySelector('svg');
        if (icon) icon.classList.add('animate-spin');
        setTimeout(() => {
          renderRadar(container);
        }, 300);
      });
    });
  }

  function triggerAiAnalysis(promptText) {
    if (!promptText) return;

    // Se Copiloto IA já possui método openWithPrompt, utiliza diretamente
    if (global.FiFlowAiChat && typeof global.FiFlowAiChat.openWithPrompt === 'function') {
      global.FiFlowAiChat.openWithPrompt(promptText, { immediate: true });
      return;
    }

    // Fallback: expande o card do Copiloto, preenche o input e envia
    if (global.FiFlowAiChat?.toggleExpand) {
      global.FiFlowAiChat.toggleExpand(true);
    }
    const card = typeof document !== 'undefined' ? document.getElementById('fiflow-ai-chat-card') : null;
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    const input = typeof document !== 'undefined' ? document.getElementById('fiflow-ai-input') : null;
    if (input) {
      input.value = promptText;
      input.style.height = 'auto';
      input.style.height = `${Math.min(84, input.scrollHeight)}px`;
      input.focus();
    }
    if (global.FiFlowAiChat?.sendMessage) {
      global.FiFlowAiChat.sendMessage(promptText);
    }
  }

  // =========================================================================
  // BOOTSTRAP E ESCUTA DE EVENTOS AUTOMÁTICOS
  // =========================================================================
  // Radar em idle e coalescido: análise é o bloco mais pesado do boot e
  // não pode competir com a pintura dos KPIs. Sem dados ainda, mantém o
  // skeleton "Carregando análise…" — nunca o falso "Em dia" pré-boot.
  let _radarScheduleToken = 0;
  function scheduleRadarRender(modelOrStore) {
    const token = ++_radarScheduleToken;
    const run = () => {
      if (token !== _radarScheduleToken) return;
      const res = runProactiveAnalysis(modelOrStore);
      renderRadar(null, res);
    };
    if (typeof global.requestIdleCallback === 'function') {
      global.requestIdleCallback(run, { timeout: 1500 });
    } else {
      setTimeout(run, 200);
    }
  }

  function autoHydrateRadar() {
    if (typeof window === 'undefined') return;
    const isDashboard = window.location.pathname.endsWith('index.html') ||
      window.location.pathname === '/' ||
      window.location.pathname.endsWith('/');
    if (!isDashboard) return;

    const radarContainer = document.getElementById('fiflow-proactive-radar') ||
      document.querySelector('[data-fiflow-radar="true"]');
    if (!radarContainer && !document.querySelector('[data-fiflow-kpi-row="true"]')) return;
    const state = global.FiFlowApp?.getState?.();
    const model = state?.analytics?.model;
    if (!model && !(state?.store?.transactions?.length > 0)) return; // skeleton até o store-updated
    scheduleRadarRender(model || state.store);
  }

  if (typeof window !== 'undefined') {
    // Escuta novas sincronizações e alterações do store do Supabase / Open Finance
    window.addEventListener('fiflow:store-updated', (e) => {
      const store = e?.detail?.store;
      const analytics = e?.detail?.analytics;
      scheduleRadarRender(analytics?.model || store);
    });

    window.addEventListener('fiflow:privacy-change', () => {
      const el = document.getElementById('fiflow-proactive-radar');
      if (el && global.FiFlowPrivacy?.applyMoneyMasks) {
        global.FiFlowPrivacy.applyMoneyMasks(el);
      }
    });

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => {
        setTimeout(autoHydrateRadar, 150);
      });
    } else {
      setTimeout(autoHydrateRadar, 150);
    }
  }

  const api = {
    detectBurnRate,
    detectDuplicateOrIncreasedCharges,
    detectIdleBalances,
    detectCashFlowRisk,
    detectOrphanExpensesInOthers,
    inferSuggestedCategory,
    insightSection,
    getPriorityInsight,
    pickPriorityInsight,
    getConfirmedAiSavings,
    addConfirmedAiSavings,
    approveOrphanRule,
    runProactiveAnalysis,
    useProactiveFinancialInsights,
    useProactiveInsights: useProactiveFinancialInsights,
    renderRadar,
    openRadarModal,
    openModal: openRadarModal,
    closeRadarModal,
    closeModal: closeRadarModal,
    triggerAiAnalysis,
    getStoredSettings,
    saveStoredSettings,
    getDismissedMap,
    persistDismissal,
    clearAllDismissals,
    cleanMerchantDescription,
    hydrateRadar: (store, analytics) => {
      const res = runProactiveAnalysis(analytics?.model || store);
      renderRadar(null, res);
    }
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (global) {
    global.FiFlowInsights = api;
    global.useProactiveFinancialInsights = useProactiveFinancialInsights;
    global.useProactiveInsights = useProactiveFinancialInsights;
  }
})(typeof window !== 'undefined' ? window : globalThis);
