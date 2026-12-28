// assets/js/fiflow-data.js — Motor de hidratação PFM, Open Finance (Pluggy) e Supabase para o FiFlow V2 Local

(function (global) {
  'use strict';

  const CACHE_KEY = 'fiflow_v2_store_cache_v5';
  const CACHE_TTL_MS = 60 * 1000;
  // URL deste script (com ?v= do build) p/ derivar os assets lazy na mesma
  // versão/cache immutable, sem hardcode de versão aqui.
  const SELF_SCRIPT_SRC = (typeof document !== 'undefined' && document.currentScript?.src) || '';

  function purgeLegacyCaches() {
    const legacyKeys = [
      'fiflow_v2_store_cache',
      'fiflow_v2_store_cache_v1',
      'fiflow_v2_store_cache_v2',
      'fiflow_v2_store_cache_v3',
      'fiflow_v2_store_cache_v4'
    ];
    legacyKeys.forEach((k) => {
      try { localStorage.removeItem(k); } catch { }
      try { sessionStorage.removeItem(k); } catch { }
    });
  }
  purgeLegacyCaches();
  const MONTH_LABELS_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
  const MONTH_FULL_PT = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
  ];

  // Captura instâncias do FullCalendar assim que são criadas na página calender.html
  global.__fiflowCalendars = global.__fiflowCalendars || [];
  if (global.FullCalendar && global.FullCalendar.Calendar && !global.FullCalendar.Calendar.__fiflowPatched) {
    const OrigCalendar = global.FullCalendar.Calendar;
    const WrappedCalendar = function (el, opts) {
      const instance = new OrigCalendar(el, opts);
      global.__fiflowCalendars.push(instance);
      return instance;
    };
    WrappedCalendar.prototype = OrigCalendar.prototype;
    Object.setPrototypeOf(WrappedCalendar, OrigCalendar);
    WrappedCalendar.__fiflowPatched = true;
    global.FullCalendar.Calendar = WrappedCalendar;
  }

  const state = {
    store: null,
    analytics: null,
    page: 1,
    perPage: 10,
    searchQuery: '',
    txAmountSort: null, // null | 'desc' | 'asc' (ordenação por Valor em Transações)
    categoryFilter: 'all',
    selectedCategories: new Set(),
    typeFilter: 'all',
    statusFilter: 'efetivado',
    periodFilter: 'all',
    selectedPeriods: new Set(),
    amountFilter: 'all',
    amountMin: null,
    amountMax: null,
    originFilter: 'all',
    selectedAccountId: 'all',
    selectedTxIds: new Set(),
    efficiencyScope: 'mensal',
    expandedInstallmentGroups: new Set(),
    billsPeriod: 'current',
    billsAccount: 'all',
    billsCategory: 'all',
    billsStatus: 'all',
    billsSearch: '',
    billsPage: 1,
    billsPerPage: 10,
    budgetsPeriod: 'current',
    budgetsType: 'all',
    budgetsStatus: 'all',
    emittedMetaGastoKeys: new Set(),
    calendarSelectedDate: null,
    calendarViewPeriod: null,
    calendarEvents: [],
    categoriesTab: 'categories',
    categoriesPeriod: 'current',
    categoriesGroupFilter: 'all',
    categoriesStatusFilter: 'ativas',
    categoriesSearch: '',
    showArchivedCategories: false,
    activeCategoryDetail: null,
    catDetailSearch: '',
    catDetailSelectedIds: new Set(),
    notiTypeFilter: 'all',
    notiPeriodFilter: 'all',
    notiStatusFilter: 'all',
    rulesSearch: '',
    rulesPage: 1,
    rulesPerPage: 15,
    walletTab: 'overview',
    walletCardsChartFilter: 'all',
    walletInstallmentsCardFilter: 'all',
    billsTab: 'payables',
    subsSearch: ''
  };

  const fmtBRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const fmtBRLCompact = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
  const MASKED_BRL = 'R$ •••••';
  const MASKED_BRL_AXIS = 'R$ •••';

  function isPrivacyHidden() {
    if (global.FiFlowPrivacy && typeof global.FiFlowPrivacy.isHidden === 'function') {
      return Boolean(global.FiFlowPrivacy.isHidden());
    }
    if (document.documentElement.classList.contains('fiflow-privacy-hidden')) return true;
    try {
      return localStorage.getItem('fiflow_privacy_mode') === 'true';
    } catch {
      return false;
    }
  }

  function formatBRLRaw(val) {
    const num = Number(val) || 0;
    return fmtBRL.format(num);
  }

  function formatBRL(val) {
    if (isPrivacyHidden()) return MASKED_BRL;
    return formatBRLRaw(val);
  }

  // Utilitários puros extraídos para fiflow-utils.js (Fase 1 do
  // fatiamento): o build carrega o módulo antes deste arquivo. Os aliases
  // mantêm os mesmos nomes locais; os fallbacks de uma linha só existem
  // para o caso patológico de o módulo não carregar.
  const formatCount = global.FiFlowUtils?.formatCount || ((val) => (Number(val) || 0).toLocaleString('pt-BR'));
  const formatPercent = global.FiFlowUtils?.formatPercent || ((val) => `${(Number(val) || 0).toFixed(1).replace('.', ',')}%`);
  const formatDateBR = global.FiFlowUtils?.formatDateBR || ((dateStr) => (dateStr ? String(dateStr).slice(0, 10).split('-').reverse().join('/') : '--/--/----'));
  const escapeHtml = global.FiFlowUtils?.escapeHtml || ((str) => String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'));
  const extractMerchantFingerprint = global.FiFlowUtils?.extractMerchantFingerprint || (() => ({ tokens: new Set(), collapsed: '', parcela: '' }));
  const areDuplicateDescriptions = global.FiFlowUtils?.areDuplicateDescriptions || (() => false);

  function maskInitialPlaceholdersIfHidden() {
    global.FiFlowPrivacy?.applyMoneyMasks?.(document.body);
    if (!isPrivacyHidden()) return;
    document.querySelectorAll('.rounded-lg.bg-white p.text-3xl, .rounded-xl.bg-white p.text-3xl').forEach((el) => {
      if (el.textContent.trim() === 'R$ 0,00') {
        el.textContent = MASKED_BRL;
        el.setAttribute('title', 'Valor oculto');
      }
    });
    const payFilter = document.getElementById('paymentFilter');
    const walletContainer = payFilter ? (payFilter.closest('.payment-select') || payFilter.parentElement) : null;
    const walletBtnAmt = walletContainer?.querySelector('button[onclick*="paymentFilter"] span.font-bold');
    if (walletBtnAmt && walletBtnAmt.textContent.trim() === 'R$ 0,00') {
      walletBtnAmt.textContent = MASKED_BRL;
    }
    if (currentPageName() === 'my-wallet.html') {
      ['fiflow-kpi-networth-val', 'fiflow-kpi-available-val', 'fiflow-kpi-bills-val'].forEach((id) => {
        const el = document.getElementById(id);
        if (el && /R\$\s*0,00/.test(el.textContent)) {
          el.textContent = MASKED_BRL;
          el.setAttribute('title', 'Valor oculto');
        }
      });
    }
  }

  // Contagem com separador de milhar pt-BR (1.712, não 1712) em todas as telas.

  // Rótulo único efetivados x total x previstos (mesma base em toda tela).
  function lancamentosCountLabel(counts) {
    if (global.FiFlowSelectors?.buildLancamentosCountLabel) {
      return global.FiFlowSelectors.buildLancamentosCountLabel(
        counts?.lancamentosEfetivados, counts?.totalLancamentos, counts?.lancamentosPrevistos);
    }
    const ef = Number(counts?.lancamentosEfetivados) || 0;
    const tot = Number(counts?.totalLancamentos) || ef;
    const prev = Math.max(0, tot - ef);
    return prev > 0
      ? `${formatCount(ef)} efetivados de ${formatCount(tot)} lançamentos (${formatCount(prev)} previstos)`
      : `${formatCount(ef)} lançamentos efetivados`;
  }




  const isFileProtocol = typeof window !== 'undefined' && window.location.protocol === 'file:';
  const API_BASE = isFileProtocol ? 'http://127.0.0.1:8080' : '';
  function apiUrl(path) {
    if (!path.startsWith('/')) path = '/' + path;
    return `${API_BASE}${path}`;
  }

  function currentPageName() {
    const path = window.location.pathname.split('/').pop() || 'index.html';
    return path.toLowerCase();
  }

  // ---------------------------------------------------------------------
  // Boot em fases (Painel): KPIs/header primeiro, resto em idle.
  // scheduleIdle roda depois da pintura dos valores críticos; o timeout
  // garante execução mesmo sem folga real (aba ocupada, Safari sem rIC).
  // ---------------------------------------------------------------------
  function scheduleIdle(fn, timeout = 900) {
    if (typeof global.requestIdleCallback === 'function') {
      return global.requestIdleCallback(() => fn(), { timeout });
    }
    return setTimeout(fn, Math.min(timeout, 300));
  }

  function lazyAssetUrl(fileName) {
    if (SELF_SCRIPT_SRC && SELF_SCRIPT_SRC.includes('fiflow-data.js')) {
      return SELF_SCRIPT_SRC.replace(/fiflow-data\.js/, fileName);
    }
    return `./assets/js/${fileName}`;
  }

  const _lazyScriptPromises = new Map();
  function loadScriptOnce(fileName) {
    if (!_lazyScriptPromises.has(fileName)) {
      _lazyScriptPromises.set(fileName, new Promise((resolve) => {
        try {
          const script = document.createElement('script');
          script.src = lazyAssetUrl(fileName);
          script.async = true;
          script.onload = () => resolve(true);
          script.onerror = () => resolve(false);
          (document.head || document.body).appendChild(script);
        } catch {
          resolve(false);
        }
      }));
    }
    return _lazyScriptPromises.get(fileName);
  }

  // ECharts (1 MB) fora do caminho crítico: carrega quando o gráfico se
  // aproxima da viewport (IntersectionObserver) ou em idle como rede de
  // segurança. O build remove a tag síncrona/defer do index.
  let _echartsLoadStarted = false;
  function ensureEchartsLoaded() {
    if (typeof global.echarts !== 'undefined' || _echartsLoadStarted) return;
    _echartsLoadStarted = true;
    const load = () => loadScriptOnce('echarts.min.js').then((ok) => {
      if (ok && _lastCashflowAnalytics) renderCashflowStackedChart(_lastCashflowAnalytics);
    });
    const chartDom = document.getElementById('fiflowCashflowChartContainer');
    if (chartDom && typeof global.IntersectionObserver === 'function') {
      const io = new global.IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          load();
        }
      }, { rootMargin: '600px 0px' });
      io.observe(chartDom);
      scheduleIdle(load, 4000);
    } else {
      scheduleIdle(load, 1200);
    }
  }

  // Insights/Radar fora do caminho crítico nas páginas que o incluíam
  // (index/my-wallet/transaction). No Painel o motor de categorização vai
  // antes (insights captura FiFlowCategorization na carga), como no HTML
  // original; nas demais páginas ele não era incluído e segue ausente.
  const INSIGHTS_PAGES = new Set(['index.html', 'my-wallet.html', 'transaction.html']);
  let _insightsLoadStarted = false;
  function ensureInsightsLoaded() {
    if (global.FiFlowInsights || _insightsLoadStarted) return;
    if (!INSIGHTS_PAGES.has(currentPageName())) return;
    _insightsLoadStarted = true;
    scheduleIdle(async () => {
      if (currentPageName() === 'index.html' && !global.FiFlowCategorization) {
        await loadScriptOnce('fiflow-categorization-engine.js');
      }
      await loadScriptOnce('fiflow-insights.js');
    }, 1500);
  }

  function getAuthHeaders(extra = {}) {
    const headers = { ...extra };
    const token = global.FiFlowSupabaseAuth?.getToken?.();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    if (localStorage.getItem('fiflow_signed_out') === 'true') {
      headers['X-FiFlow-Signed-Out'] = 'true';
    }
    return headers;
  }

  function showToast(message, variant = 'success') {
    let container = document.getElementById('fiflow-toast-container');
    if (!container) {
      container = document.createElement('div');
      container.id = 'fiflow-toast-container';
      container.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:9999;display:flex;flex-direction:column;gap:8px;max-width:360px;';
      document.body.appendChild(container);
    }
    const toast = document.createElement('div');
    const bg = variant === 'error' ? '#DC2626' : variant === 'info' ? '#2563EB' : '#16A34A';
    toast.style.cssText = `background:${bg};color:#fff;padding:12px 16px;border-radius:10px;font-size:13px;font-weight:600;box-shadow:0 10px 25px rgba(0,0,0,0.2);transition:opacity .25s ease;`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      setTimeout(() => toast.remove(), 300);
    }, 3600);
  }

  // Diálogo de confirmação próprio (Fase 1, item 8): toda ação destrutiva
  // ou irreversível mostra a consequência escrita ANTES de executar.
  // Nunca usa o confirm nativo (que navegador automatizado cancela em
  // silêncio). Resolve true só no clique explícito em confirmar;
  // Cancelar, clique fora e Esc resolvem false e nada é executado.
  function confirmActionDialog({ title, message, confirmLabel = 'Confirmar', cancelLabel = 'Cancelar', danger = true } = {}) {
    return new Promise((resolve) => {
      let modal = document.getElementById('fiflowConfirmActionModal');
      if (!modal) {
        modal = document.createElement('div');
        modal.id = 'fiflowConfirmActionModal';
        modal.className = 'fixed inset-0 z-[100] hidden items-center justify-center bg-black/60 p-4 backdrop-blur-sm';
        modal.setAttribute('role', 'alertdialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'fiflowConfirmActionTitle');
        modal.setAttribute('aria-describedby', 'fiflowConfirmActionMessage');
        modal.innerHTML = `
          <div class="w-full max-w-md rounded-2xl border border-bgray-200 bg-white p-6 shadow-2xl dark:border-darkblack-400 dark:bg-darkblack-600">
            <h3 id="fiflowConfirmActionTitle" class="text-lg font-bold text-bgray-900 dark:text-white"></h3>
            <p id="fiflowConfirmActionMessage" class="mt-2 text-sm leading-relaxed text-bgray-600 dark:text-bgray-50"></p>
            <div class="mt-5 flex items-center gap-2.5">
              <button type="button" id="fiflowConfirmActionCancel"
                class="flex-1 rounded-xl border border-bgray-300 py-2.5 text-sm font-semibold text-bgray-700 transition hover:bg-bgray-50 dark:border-darkblack-400 dark:text-white dark:hover:bg-darkblack-500"></button>
              <button type="button" id="fiflowConfirmActionConfirm"
                class="flex-1 rounded-xl py-2.5 text-sm font-bold text-white shadow-sm transition hover:opacity-90"></button>
            </div>
          </div>`;
        document.body.appendChild(modal);
      }
      const titleEl = modal.querySelector('#fiflowConfirmActionTitle');
      const messageEl = modal.querySelector('#fiflowConfirmActionMessage');
      const cancelBtn = modal.querySelector('#fiflowConfirmActionCancel');
      const confirmBtn = modal.querySelector('#fiflowConfirmActionConfirm');
      titleEl.textContent = title || 'Confirmar ação';
      messageEl.textContent = message || '';
      cancelBtn.textContent = cancelLabel;
      confirmBtn.textContent = confirmLabel;
      confirmBtn.className = 'flex-1 rounded-xl py-2.5 text-sm font-bold text-white shadow-sm transition hover:opacity-90 '
        + (danger ? 'bg-error-300 hover:bg-error-400' : 'bg-success-300 hover:bg-success-400');

      const previouslyFocused = document.activeElement;
      const close = (result) => {
        modal.classList.add('hidden');
        modal.classList.remove('flex');
        document.removeEventListener('keydown', onKeydown, true);
        modal.removeEventListener('click', onBackdrop);
        cancelBtn.onclick = null;
        confirmBtn.onclick = null;
        if (previouslyFocused?.focus) previouslyFocused.focus();
        resolve(result);
      };
      const onKeydown = (ev) => {
        if (ev.key === 'Escape') { ev.preventDefault(); close(false); }
      };
      const onBackdrop = (ev) => { if (ev.target === modal) close(false); };
      cancelBtn.onclick = () => close(false);
      confirmBtn.onclick = () => close(true);
      document.addEventListener('keydown', onKeydown, true);
      modal.addEventListener('click', onBackdrop);
      modal.classList.remove('hidden');
      modal.classList.add('flex');
      // Foco inicial no Cancelar: Enter acidental não executa a ação.
      cancelBtn.focus();
    });
  }
  global.FiFlowConfirmAction = confirmActionDialog;

  // Grupos macro de despesas para o Gráfico Apache ECharts (Fixas, Variáveis, Lazer)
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
    'Passagem Aérea',
    'Cinema / Teatro / Shows',
    'Jogos e Hobbies',
    'Streaming (Música)',
    'Streaming (Vídeo)',
    'Presente / Doação',
    'Roupas e Calçados',
    'Salão / Barbearia'
  ]);

  function classifyExpenseGroup(cat) {
    if (!cat) return 'variaveis';
    const userCats = Array.isArray(state.store?.userCategories) ? state.store.userCategories : [];
    const custom = userCats.find((c) => String(c.nome || '').trim().toLowerCase() === String(cat).trim().toLowerCase());
    if (custom && ['fixas', 'variaveis', 'lazer'].includes(custom.grupo)) {
      return custom.grupo;
    }
    if (EXPENSE_GROUP_FIXAS.has(cat)) return 'fixas';
    if (EXPENSE_GROUP_LAZER.has(cat)) return 'lazer';
    return 'variaveis';
  }

  // Deduplicação Bancária Inteligente Preventiva


  function deduplicateTransactions(transactions) {
    if (!Array.isArray(transactions) || transactions.length === 0) {
      return { deduplicated: [], removedCount: 0, removedIds: [] };
    }

    const groups = new Map();
    for (const t of transactions) {
      if (!t) continue;
      const aid = String(t.accountId || 'unassigned');
      const d = String(t.date || t.dateStr || '').slice(0, 10);
      const amt = Number(t.amount) || 0;
      const sign = amt >= 0 ? 'pos' : 'neg';
      const absAmt = (Math.round(Math.abs(amt) * 100) / 100).toFixed(2);
      const key = `${aid}::${d}::${absAmt}::${sign}`;

      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(t);
    }

    const removedIds = [];
    const keptTransactions = [];

    for (const [key, group] of groups.entries()) {
      if (group.length === 1) {
        keptTransactions.push(group[0]);
        continue;
      }

      group.sort((a, b) => {
        const aUser = Boolean(a.userEditedCat);
        const bUser = Boolean(b.userEditedCat);
        if (aUser !== bUser) return bUser ? 1 : -1;

        const aOf = Boolean(a.openFinance);
        const bOf = Boolean(b.openFinance);
        if (aOf !== bOf) return bOf ? 1 : -1;

        const aDescLen = String(a.description || '').length;
        const bDescLen = String(b.description || '').length;
        return bDescLen - aDescLen;
      });

      const keptInGroup = [group[0]];
      for (let i = 1; i < group.length; i++) {
        const candidate = group[i];
        let isDuplicate = false;

        for (const canonical of keptInGroup) {
          if (areDuplicateDescriptions(canonical.description, candidate.description)) {
            isDuplicate = true;
            removedIds.push(candidate.id);
            if (!canonical.userEditedCat && candidate.userEditedCat) {
              canonical.cat = candidate.cat;
              canonical.userEditedCat = true;
            }
            break;
          }
        }

        if (!isDuplicate) {
          keptInGroup.push(candidate);
        }
      }

      keptTransactions.push(...keptInGroup);
    }

    return {
      deduplicated: keptTransactions,
      removedCount: removedIds.length,
      removedIds
    };
  }

  // Retorno do sync/cache pode vir sem _connections (a store JSON não
  // guarda conexões); preservar as conhecidas evita a página Open
  // Finance esvaziar com bancos/contas conectados.
  function withPreservedConnections(nextStore, prevStore) {
    if (!nextStore || typeof nextStore !== 'object') return nextStore;
    if (Array.isArray(nextStore._connections) && nextStore._connections.length > 0) return nextStore;
    const prev = Array.isArray(prevStore?._connections) ? prevStore._connections : [];
    return prev.length > 0 ? { ...nextStore, _connections: prev } : nextStore;
  }

  // Motor analítico centralizado via FiFlowSelectors (camada única de dados)
  function computeAnalytics(store) {
    const rawTransactions = Array.isArray(store?.transactions) ? store.transactions : [];
    // Dedupe canônico (fiflow-selectors.js): Painel e Copiloto deduplicam
    // igual; a cópia local abaixo é só fallback se os seletores não carregarem.
    const dedupResult = (global.FiFlowSelectors?.deduplicateTransactions || deduplicateTransactions)(rawTransactions);
    const dedupStore = { ...(store || {}), transactions: dedupResult.deduplicated };
    const selectors = global.FiFlowSelectors;
    const model = selectors ? selectors.buildNormalizedModel(dedupStore) : null;

    const connections = Array.isArray(store?._connections) ? store._connections : [];
    const enrichedAccounts = model
      ? model.contas.map((c) => ({
        ...c,
        computedBalance: c.tipo === 'cartao' ? (c.faturaAberta > 0 ? -c.faturaAberta : 0) : c.saldo
      }))
      : (Array.isArray(dedupStore.accounts) ? dedupStore.accounts : []);

    const accountMap = new Map();
    for (const acc of enrichedAccounts) {
      accountMap.set(acc.id, acc);
    }

    const consolidatedBalance = selectors ? selectors.getSaldoContas(model) : 0;
    const totalCreditBills = selectors ? selectors.getFaturasAbertas(model) : 0;
    const netWorth = selectors ? selectors.getPatrimonioLiquido(model) : consolidatedBalance - totalCreditBills;
    const counts = selectors ? selectors.getContagemInstituicoes(model) : {
      conectadasOpenFinance: connections.length,
      manuais: 0,
      contasConectadas: 0,
      contasManuais: 0,
      totalContas: enrichedAccounts.length
    };

    const periodsSet = new Set();
    const monthlyMap = new Map();
    const categoryExpenseMap = new Map();
    const categoryIncomeMap = new Map();
    const institutionMap = new Map();

    for (const acc of enrichedAccounts) {
      const bName = acc.bankLabel || acc.bank || 'Instituição';
      if (!institutionMap.has(bName)) {
        institutionMap.set(bName, {
          name: bName,
          color: acc.color || '#22C55E',
          balance: 0,
          volume: 0,
          txCount: 0,
          accountsCount: 0
        });
      }
      const entry = institutionMap.get(bName);
      entry.accountsCount += 1;
      if (acc.type !== 'credit' && acc.tipo !== 'cartao') entry.balance += Number(acc.saldo ?? acc.computedBalance ?? 0);
    }

    let totalIncomeAll = 0;
    let totalExpenseAll = 0;
    const sourceLancamentos = model ? model.lancamentos : [];

    const normalizedTx = sourceLancamentos.map((l) => {
      const acc = accountMap.get(l.contaId || l.accountId);
      const dateStr = String(l.data || l.dateStr || '').slice(0, 10);
      const period = String(l.period || dateStr.slice(0, 7) || '');
      const isRealized = l.status === 'efetivado';
      const flowType = l.flowType || (l.tipo === 'receita' ? 'income' : (l.tipo === 'despesa' ? 'expense' : 'neutral'));
      const flowValue = Number(l.flowValue ?? l.valor ?? 0);

      // Regra inviolável: previsto nunca entra em receita, despesa, economia ou saldo realizados
      if (isRealized && period && /^\d{4}-\d{2}$/.test(period)) {
        periodsSet.add(period);
        if (!monthlyMap.has(period)) {
          monthlyMap.set(period, { period, income: 0, expense: 0, net: 0, count: 0, fixas: 0, variaveis: 0, lazer: 0 });
        }
        const m = monthlyMap.get(period);
        m.count += 1;
        if (flowType === 'income') {
          m.income += flowValue;
          totalIncomeAll += flowValue;
        } else if (flowType === 'expense') {
          m.expense += flowValue;
          totalExpenseAll += flowValue;
          const grp = classifyExpenseGroup(l.cat);
          if (grp === 'fixas') m.fixas += flowValue;
          else if (grp === 'lazer') m.lazer += flowValue;
          else m.variaveis += flowValue;
        }
        m.net = m.income - m.expense;
      }

      if (isRealized) {
        if (flowType === 'expense') {
          const cat = l.cat || 'Outros';
          categoryExpenseMap.set(cat, (categoryExpenseMap.get(cat) || 0) + flowValue);
        } else if (flowType === 'income') {
          const cat = l.cat || 'Receitas Diversas';
          categoryIncomeMap.set(cat, (categoryIncomeMap.get(cat) || 0) + flowValue);
        }
      }

      const instName = acc?.bankLabel || l.bankName || (l.openFinance ? 'Open Finance' : 'Manual');
      if (!institutionMap.has(instName)) {
        institutionMap.set(instName, {
          name: instName,
          color: acc?.color || '#22C55E',
          balance: 0,
          volume: 0,
          txCount: 0,
          accountsCount: 0
        });
      }
      if (isRealized) {
        const inst = institutionMap.get(instName);
        inst.volume += Math.abs(flowValue);
        inst.txCount += 1;
      }

      return {
        ...l,
        dateStr,
        period,
        accountName: acc?.name || l.accountName || instName,
        bankName: acc?.bankLabel || l.bankName || instName,
        bankColor: acc?.color || l.bankColor || '#1A202C',
        accountType: acc?.type || l.accountType || 'checking',
        flowType,
        flowValue,
        signedDisplayAmount: l.signedDisplayAmount,
        // Perf: chave de busca 1x por transação (antes: montar+lowercase
        // a cada tecla, em 3 passadas separadas).
        searchKey: `${l.description || l.descricao || ''} ${l.cat || ''} ${acc?.bankLabel || l.bankName || instName} ${l.operationType || ''}`.toLowerCase()
      };
    });

    normalizedTx.sort((a, b) => String(b.dateStr).localeCompare(String(a.dateStr)));

    const sortedPeriods = Array.from(periodsSet).sort();
    const nowPeriod = model?.today?.period || new Date().toISOString().slice(0, 7);
    const historicalPeriods = sortedPeriods.filter((p) => p <= nowPeriod);
    const effectiveHistory = historicalPeriods.length >= 2 ? historicalPeriods : sortedPeriods;

    const recent12Periods = effectiveHistory.slice(-12);
    const chartSeries12 = recent12Periods.map((p) => {
      const [y, m] = p.split('-');
      const idx = Math.max(0, Math.min(11, Number(m) - 1));
      const item = monthlyMap.get(p) || { income: 0, expense: 0, net: 0, fixas: 0, variaveis: 0, lazer: 0 };
      return {
        period: p,
        label: `${MONTH_LABELS_PT[idx]}/${y.slice(2)}`,
        shortLabel: MONTH_LABELS_PT[idx],
        fullLabel: `${MONTH_FULL_PT[idx]} ${y}`,
        income: Math.round(item.income * 100) / 100,
        expense: Math.round(item.expense * 100) / 100,
        net: Math.round((item.income - item.expense) * 100) / 100,
        fixas: Math.round((item.fixas || 0) * 100) / 100,
        variaveis: Math.round((item.variaveis || 0) * 100) / 100,
        lazer: Math.round((item.lazer || 0) * 100) / 100
      };
    });

    const lastPeriod = effectiveHistory[effectiveHistory.length - 1] || nowPeriod;
    const prevPeriod = effectiveHistory.length > 1 ? effectiveHistory[effectiveHistory.length - 2] : null;
    const lastMonthData = monthlyMap.get(lastPeriod) || { income: 0, expense: 0, net: 0 };
    const prevMonthData = (prevPeriod && monthlyMap.get(prevPeriod)) || { income: 0, expense: 0, net: 0 };

    const pctDelta = (curr, prev) => {
      if (!prev || prev === 0) return curr > 0 ? 100 : 0;
      return ((curr - prev) / Math.abs(prev)) * 100;
    };

    const categoriesSorted = Array.from(rollupCategoryMap(categoryExpenseMap, store).entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);

    const incomeCategoriesSorted = Array.from(rollupCategoryMap(categoryIncomeMap, store).entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);

    const institutionsSorted = Array.from(institutionMap.values()).sort((a, b) => b.volume - a.volume);
    const totalVolumeAll = institutionsSorted.reduce((s, i) => s + i.volume, 0) || 1;
    institutionsSorted.forEach((inst) => {
      inst.sharePct = Math.round((inst.volume / totalVolumeAll) * 100);
    });

    const netSavingsAll = totalIncomeAll - totalExpenseAll;
    const efficiencyPct = totalIncomeAll > 0 ? Math.max(0, Math.round((netSavingsAll / totalIncomeAll) * 100)) : 0;
    const displayIncome = selectors ? selectors.getReceitaMes(model, lastPeriod) : lastMonthData.income;
    const displayExpense = selectors ? selectors.getDespesaMes(model, lastPeriod) : lastMonthData.expense;
    const displaySavings = selectors ? selectors.getEconomiaMes(model, lastPeriod) : lastMonthData.net;

    return {
      model,
      counts,
      accounts: enrichedAccounts,
      accountMap,
      connections,
      transactions: normalizedTx,
      consolidatedBalance,
      totalCreditBills,
      netWorth,
      totalIncomeAll,
      totalExpenseAll,
      netSavingsAll,
      displayIncome,
      displayExpense,
      displaySavings,
      efficiencyPct,
      lastPeriod,
      lastMonthData,
      prevMonthData,
      incomeDeltaPct: pctDelta(displayIncome, prevMonthData.income),
      expenseDeltaPct: pctDelta(displayExpense, prevMonthData.expense),
      netDeltaPct: pctDelta(displaySavings, prevMonthData.net),
      sortedPeriods,
      monthlyMap,
      chartSeries12,
      categoriesSorted,
      incomeCategoriesSorted,
      institutionsSorted,
      isFiltered: false
    };
  }

  // Helper para cálculo seguro de delta percentual
  const pctDelta = (curr, prev) => {
    if (prev === 0 || prev === undefined || prev === null) {
      return curr > 0 ? 100 : (curr < 0 ? -100 : 0);
    }
    return ((curr - prev) / Math.abs(prev)) * 100;
  };

  // Formatador monetário inteiro (sem centavos para valor principal de KPIs)
  const fmtBRLInteger = new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0
  });
  const formatBRLInteger = (v) => {
    if (isPrivacyHidden()) return MASKED_BRL;
    return fmtBRLInteger.format(Math.round(v || 0));
  };

  // Função utilitária centralizada de semântica financeira (Item 2)
  // - A seta segue o sinal matemático do número (positivo = para cima, negativo = para baixo)
  // - A cor segue se o resultado é bom ou ruim:
  //   * Receita e Economia: subindo = verde, descendo = vermelho
  //   * Despesa: caindo = verde, subindo = vermelho
  function getMetricSemanticProps(deltaPct, isExpense = false) {
    const isUp = deltaPct >= 0;
    const isGood = isExpense ? deltaPct <= 0 : deltaPct >= 0;
    const colorClass = isGood ? 'text-success-300' : 'text-error-300';
    const hexColor = isGood ? '#22C55E' : '#EF4444';
    const badgeClass = isGood ? 'positive' : 'negative';
    const sign = deltaPct > 0 ? '+' : '';
    const formattedPct = `${sign}${formatPercent(deltaPct)}`;
    // Seta perfeitamente simétrica desenhada em viewBox 0 0 16 16
    const arrowSvgPath = isUp
      ? 'M8 2.5L2.5 9H6V13.5H10V9H13.5L8 2.5Z'
      : 'M8 13.5L13.5 7H10V2.5H6V7H2.5L8 13.5Z';

    return {
      isUp,
      isGood,
      colorClass,
      hexColor,
      badgeClass,
      sign,
      formattedPct,
      arrowSvgPath
    };
  }

  // Helper de label descritivo do filtro de categoria (múltipla seleção)
  function getCategoryFilterLabel() {
    if (!state.selectedCategories || state.selectedCategories.size === 0) {
      if (state.categoryFilter && state.categoryFilter !== 'all' && state.categoryFilter !== 'multiple') {
        return state.categoryFilter;
      }
      return 'Todas as Categorias';
    }
    if (state.selectedCategories.size === 1) {
      return Array.from(state.selectedCategories)[0];
    }
    return `${state.selectedCategories.size} Categorias`;
  }

  // Sincroniza visualmente todos os seletores de categoria do DOM com o estado atual
  function syncCategoryCheckboxes() {
    const isAll = !state.selectedCategories || state.selectedCategories.size === 0;
    const currentLabel = getCategoryFilterLabel();

    document.querySelectorAll('#category-filter, #province-filter').forEach((catDd) => {
      // 1. Atualiza visual de "Todas as Categorias"
      const allCheck = catDd.querySelector('.fiflow-all-check');
      if (allCheck) {
        if (isAll) {
          allCheck.className = 'fiflow-all-check inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border border-success-300 bg-success-300 text-white';
          allCheck.innerHTML = '<svg class="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"></path></svg>';
        } else {
          allCheck.className = 'fiflow-all-check inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border border-bgray-400 bg-transparent';
          allCheck.innerHTML = '';
        }
      }

      // 2. Atualiza os checkboxes individuais
      catDd.querySelectorAll('.fiflow-cat-checkbox').forEach((chk) => {
        chk.checked = Boolean(state.selectedCategories && state.selectedCategories.has(chk.value));
      });

      // 3. Atualiza o label do botão
      const lbl = catDd.parentElement?.querySelector('button span');
      if (lbl) {
        lbl.textContent = currentLabel;
      }
    });
  }

  // Helper de label descritivo do filtro de período/mês (múltipla seleção)
  function getPeriodFilterLabel() {
    if (!state.selectedPeriods || state.selectedPeriods.size === 0) {
      if (state.periodFilter && state.periodFilter !== 'all' && state.periodFilter !== 'multiple') {
        const [y, m] = state.periodFilter.split('-');
        const idx = Math.max(0, Math.min(11, Number(m) - 1));
        return `${MONTH_FULL_PT[idx]} ${y}`;
      }
      return 'Todos os Períodos';
    }
    if (state.selectedPeriods.size === 1) {
      const [y, m] = Array.from(state.selectedPeriods)[0].split('-');
      const idx = Math.max(0, Math.min(11, Number(m) - 1));
      return `${MONTH_FULL_PT[idx]} ${y}`;
    }
    return `${state.selectedPeriods.size} Meses`;
  }

  // Sincroniza visualmente todos os seletores de período do DOM com o estado atual
  function syncPeriodCheckboxes() {
    const isAll = !state.selectedPeriods || state.selectedPeriods.size === 0;
    const currentLabel = getPeriodFilterLabel();

    document.querySelectorAll('#date-filter-table').forEach((dateDd) => {
      // 1. Atualiza visual de "Todos os Períodos"
      const allCheck = dateDd.querySelector('.fiflow-all-period-check');
      if (allCheck) {
        if (isAll) {
          allCheck.className = 'fiflow-all-period-check inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border border-success-300 bg-success-300 text-white';
          allCheck.innerHTML = '<svg class="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"></path></svg>';
        } else {
          allCheck.className = 'fiflow-all-period-check inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border border-bgray-400 bg-transparent';
          allCheck.innerHTML = '';
        }
      }

      // 2. Atualiza os checkboxes individuais
      dateDd.querySelectorAll('.fiflow-period-checkbox').forEach((chk) => {
        chk.checked = Boolean(state.selectedPeriods && state.selectedPeriods.has(chk.value));
      });

      // 3. Atualiza o label do botão
      const lbl = dateDd.parentElement?.querySelector('button span#date-filter-label, button span');
      if (lbl) {
        lbl.textContent = currentLabel;
      }
    });
  }

  function hasActiveFilters() {
    return (
      (state.selectedCategories && state.selectedCategories.size > 0) ||
      (state.categoryFilter && state.categoryFilter !== 'all' && state.categoryFilter !== 'multiple') ||
      (state.selectedPeriods && state.selectedPeriods.size > 0) ||
      (state.periodFilter && state.periodFilter !== 'all' && state.periodFilter !== 'multiple') ||
      (state.amountFilter && state.amountFilter !== 'all') ||
      (state.typeFilter && state.typeFilter !== 'all') ||
      Boolean(state.searchQuery) ||
      (state.selectedAccountId && state.selectedAccountId !== 'all')
    );
  }

  // Calcula conjunto de métricas e séries temporais filtradas de forma estrita e contextual
  function getEffectiveAnalytics(store, baseAnalytics) {
    if (!baseAnalytics || !baseAnalytics.transactions) return baseAnalytics;
    if (!hasActiveFilters()) {
      return {
        ...baseAnalytics,
        displayIncome: baseAnalytics.lastMonthData.income,
        displayExpense: baseAnalytics.lastMonthData.expense,
        displaySavings: baseAnalytics.lastMonthData.net,
        isFiltered: false
      };
    }

    const hasCatSet = state.selectedCategories && state.selectedCategories.size > 0;
    const hasCategory = hasCatSet || (state.categoryFilter && state.categoryFilter !== 'all' && state.categoryFilter !== 'multiple');
    const hasPeriodSet = state.selectedPeriods && state.selectedPeriods.size > 0;
    const hasPeriod = hasPeriodSet || (state.periodFilter && state.periodFilter !== 'all' && state.periodFilter !== 'multiple');
    const hasAmount = state.amountFilter && state.amountFilter !== 'all';
    const hasType = state.typeFilter && state.typeFilter !== 'all';
    const hasSearch = Boolean(state.searchQuery);
    const searchLower = hasSearch ? state.searchQuery.toLowerCase() : '';
    const hasAccount = state.selectedAccountId && state.selectedAccountId !== 'all';

    const activePeriodsList = hasPeriodSet
      ? Array.from(state.selectedPeriods)
      : (hasPeriod ? [state.periodFilter] : []);

    // 1. Transações com TODOS os filtros (inclusive período se houver)
    const strictlyFilteredTx = filterTransactions(baseAnalytics.transactions);

    // 2. Transações contextuais (apenas efetivadas; todos os filtros EXCETO período)
    // Permite que o gráfico de 12 meses (Fluxo de Caixa e Sparklines) mostre a evolução temporal da categoria/tipo/valor filtrado
    const contextualTx = baseAnalytics.transactions.filter((t) => {
      if (t.status === 'previsto') return false;
      if (hasAccount && t.accountId !== state.selectedAccountId) return false;
      if (hasCatSet) {
        if (!state.selectedCategories.has(t.cat || 'Outros')) return false;
      } else if (hasCategory && (t.cat || 'Outros') !== state.categoryFilter) {
        return false;
      }
      if (state.typeFilter === 'income' && t.flowType !== 'income') return false;
      if (state.typeFilter === 'expense' && t.flowType !== 'expense') return false;
      if (state.typeFilter === 'pix' && String(t.operationType || '').toUpperCase() !== 'PIX') return false;
      if (state.typeFilter === 'credit' && t.accountType !== 'credit') return false;

      const amt = Math.abs(t.signedDisplayAmount);
      if (state.amountFilter === '0-100' && amt > 100) return false;
      if (state.amountFilter === '100-500' && (amt <= 100 || amt > 500)) return false;
      if (state.amountFilter === '500-1000' && (amt <= 500 || amt > 1000)) return false;
      if (state.amountFilter === '1000-5000' && (amt <= 1000 || amt > 5000)) return false;
      if (state.amountFilter === '5000+' && amt <= 5000) return false;
      if (state.amountFilter === 'high' && amt < 500) return false;
      if (state.amountFilter === 'low' && amt >= 500) return false;

      if (hasSearch) {
        const hay = t.searchKey || `${t.description || ''} ${t.cat || ''} ${t.bankName || ''} ${t.operationType || ''}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });

    // 3. Monta mapa mensal das transações contextuais filtradas (por categoria/tipo/etc.)
    const filteredMonthlyMap = new Map();
    for (const t of contextualTx) {
      const p = t.period;
      if (p && /^\d{4}-\d{2}$/.test(p)) {
        if (!filteredMonthlyMap.has(p)) {
          filteredMonthlyMap.set(p, { period: p, income: 0, expense: 0, net: 0, count: 0, fixas: 0, variaveis: 0, lazer: 0 });
        }
        const m = filteredMonthlyMap.get(p);
        m.count += 1;
        if (t.flowType === 'income') {
          m.income += t.flowValue;
        } else if (t.flowType === 'expense') {
          m.expense += t.flowValue;
          const grp = classifyExpenseGroup(t.cat);
          if (grp === 'fixas') m.fixas += t.flowValue;
          else if (grp === 'lazer') m.lazer += t.flowValue;
          else m.variaveis += t.flowValue;
        }
        m.net = m.income - m.expense;
      }
    }

    // 4. Totais dos cards:
    const targetTx = hasPeriod ? strictlyFilteredTx : contextualTx;

    let displayIncome = 0;
    let displayExpense = 0;
    const categoryExpenseMap = new Map();
    const categoryIncomeMap = new Map();

    for (const t of targetTx) {
      if (t.flowType === 'income') {
        const c = t.cat || 'Receitas Diversas';
        categoryIncomeMap.set(c, (categoryIncomeMap.get(c) || 0) + t.flowValue);
      } else if (t.flowType === 'expense') {
        displayExpense += t.flowValue;
        const c = t.cat || 'Outros';
        categoryExpenseMap.set(c, (categoryExpenseMap.get(c) || 0) + t.flowValue);
      }
    }

    // Regra financeira:
    // Quando categorias estiverem selecionadas, a Receita Total reflete os meses selecionados (ou o acumulado se nenhum mês)
    // Despesa reflete os gastos das categorias selecionadas.
    // Economia reflete Receita - Despesa.
    if (hasCategory) {
      if (hasPeriod) {
        displayIncome = activePeriodsList.reduce((acc, p) => acc + (baseAnalytics.monthlyMap.get(p)?.income || 0), 0);
      } else {
        displayIncome = baseAnalytics.totalIncomeAll;
      }
    } else {
      if (hasPeriod) {
        displayIncome = activePeriodsList.reduce((acc, p) => acc + (baseAnalytics.monthlyMap.get(p)?.income || 0), 0);
        displayExpense = activePeriodsList.reduce((acc, p) => acc + (baseAnalytics.monthlyMap.get(p)?.expense || 0), 0);
      } else if (state.typeFilter === 'income') {
        displayIncome = baseAnalytics.totalIncomeAll;
        displayExpense = 0;
      } else if (state.typeFilter === 'expense') {
        displayIncome = 0;
        displayExpense = baseAnalytics.totalExpenseAll;
      } else {
        for (const t of targetTx) {
          if (t.flowType === 'income') displayIncome += t.flowValue;
        }
      }
    }

    const displaySavings = displayIncome - displayExpense;

    // 5. Monta monthlyMap e série de 12 meses para os gráficos (Fluxo de Caixa e Sparklines)
    const monthlyMap = new Map();
    for (const [p, baseM] of baseAnalytics.monthlyMap.entries()) {
      const fM = filteredMonthlyMap.get(p) || { income: 0, expense: 0, net: 0, count: 0, fixas: 0, variaveis: 0, lazer: 0 };
      if (hasCategory) {
        const inc = baseM.income || 0;
        const exp = fM.expense || 0;
        monthlyMap.set(p, {
          period: p,
          income: inc,
          expense: exp,
          net: inc - exp,
          count: fM.count,
          fixas: fM.fixas || 0,
          variaveis: fM.variaveis || 0,
          lazer: fM.lazer || 0
        });
      } else if (state.typeFilter === 'income') {
        monthlyMap.set(p, { period: p, income: baseM.income || 0, expense: 0, net: baseM.income || 0, count: fM.count, fixas: 0, variaveis: 0, lazer: 0 });
      } else if (state.typeFilter === 'expense') {
        monthlyMap.set(p, {
          period: p,
          income: 0,
          expense: baseM.expense || 0,
          net: -(baseM.expense || 0),
          count: fM.count,
          fixas: baseM.fixas || 0,
          variaveis: baseM.variaveis || 0,
          lazer: baseM.lazer || 0
        });
      } else {
        monthlyMap.set(p, {
          period: p,
          income: fM.income,
          expense: fM.expense,
          net: fM.net,
          count: fM.count,
          fixas: fM.fixas || 0,
          variaveis: fM.variaveis || 0,
          lazer: fM.lazer || 0
        });
      }
    }

    const chartSeries12 = baseAnalytics.chartSeries12.map((s) => {
      const m = monthlyMap.get(s.period) || { income: 0, expense: 0, net: 0, fixas: 0, variaveis: 0, lazer: 0 };
      return {
        ...s,
        income: Math.round(m.income * 100) / 100,
        expense: Math.round(m.expense * 100) / 100,
        net: Math.round(m.net * 100) / 100,
        fixas: Math.round((m.fixas || 0) * 100) / 100,
        variaveis: Math.round((m.variaveis || 0) * 100) / 100,
        lazer: Math.round((m.lazer || 0) * 100) / 100
      };
    });

    // 6. Cálculo dos deltas percentuais comparativos
    let incomeDeltaPct = 0;
    let expenseDeltaPct = 0;
    let netDeltaPct = 0;

    if (hasPeriod) {
      const sortedSel = [...activePeriodsList].sort();
      const k = sortedSel.length;
      const [firstY, firstM] = sortedSel[0].split('-').map(Number);
      const prevPeriodsList = [];
      for (let i = 1; i <= k; i++) {
        const d = new Date(firstY, firstM - 1 - i, 1);
        const pStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        prevPeriodsList.push(pStr);
      }

      const currIncome = displayIncome;
      const prevIncome = prevPeriodsList.reduce((acc, p) => acc + (baseAnalytics.monthlyMap.get(p)?.income || 0), 0);

      const currExpense = displayExpense;
      let prevExpense = 0;
      if (hasCategory) {
        prevExpense = prevPeriodsList.reduce((acc, p) => acc + (filteredMonthlyMap.get(p)?.expense || 0), 0);
      } else {
        prevExpense = prevPeriodsList.reduce((acc, p) => acc + (baseAnalytics.monthlyMap.get(p)?.expense || 0), 0);
      }

      const currSavings = currIncome - currExpense;
      const prevSavings = prevIncome - prevExpense;

      incomeDeltaPct = pctDelta(currIncome, prevIncome);
      expenseDeltaPct = pctDelta(currExpense, prevExpense);
      netDeltaPct = pctDelta(currSavings, prevSavings);
    } else {
      // Sem mês específico (visão geral ou filtro de categoria acumulado):
      const currPeriodStr = baseAnalytics.lastPeriod;
      const prevPeriodStr = baseAnalytics.prevMonthData?.period;
      const currData = monthlyMap.get(currPeriodStr) || baseAnalytics.lastMonthData || { income: 0, expense: 0, net: 0 };
      const prevData = monthlyMap.get(prevPeriodStr) || baseAnalytics.prevMonthData || { income: 0, expense: 0, net: 0 };

      incomeDeltaPct = pctDelta(currData.income, prevData.income);
      expenseDeltaPct = pctDelta(currData.expense, prevData.expense);
      netDeltaPct = pctDelta(currData.net, prevData.net);
    }

    const categoriesSorted = Array.from(rollupCategoryMap(categoryExpenseMap, store).entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);

    const incomeCategoriesSorted = Array.from(rollupCategoryMap(categoryIncomeMap, store).entries())
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);

    const efficiencyPct = displayIncome > 0 ? Math.max(0, Math.round((displaySavings / displayIncome) * 100)) : 0;

    return {
      ...baseAnalytics,
      transactions: strictlyFilteredTx,
      totalIncomeAll: displayIncome,
      totalExpenseAll: displayExpense,
      netSavingsAll: displaySavings,
      displayIncome,
      displayExpense,
      displaySavings,
      efficiencyPct,
      incomeDeltaPct,
      expenseDeltaPct,
      netDeltaPct,
      monthlyMap,
      chartSeries12,
      categoriesSorted,
      incomeCategoriesSorted,
      isFiltered: true
    };
  }

  // Cache da store (~1,6 MB): parse/stringify uma vez por versão. O boot
  // lia o cache, o fetchStore relia p/ ETag e o write relia p/ preservar o
  // ETag — 3 parses + stringify + 2 setItem (local+session) do mesmo blob.
  // Memo por string bruta; escrita só no localStorage (session é fallback
  // de quota/privado e legado de leitura).
  let _cacheMemo = null; // { raw, parsed }

  // Dono atual da sessão (para amarrar o cache da store ao user_id):
  // fiflow_auth_user gravado no login; fallback: sub do JWT de acesso.
  function currentAuthUserId() {
    try {
      const u = JSON.parse(localStorage.getItem('fiflow_auth_user') || 'null');
      if (u?.id) return String(u.id);
    } catch { }
    try {
      const token = global.FiFlowSupabaseAuth?.getToken?.() || localStorage.getItem('fiflow_access_token') || '';
      const parts = String(token).split('.');
      if (parts.length === 3) {
        const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
        if (payload?.sub) return String(payload.sub);
      }
    } catch { }
    return null;
  }

  function readStoredCache() {
    try {
      const raw = localStorage.getItem(CACHE_KEY) || sessionStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      if (_cacheMemo && _cacheMemo.raw === raw) return _cacheMemo.parsed;
      const parsed = JSON.parse(raw);
      // Conta nova (0 transações) também usa o cache: a validade vem do
      // dono (checagem abaixo), não de haver lançamentos.
      let valid = parsed?.store && Array.isArray(parsed.store.transactions)
        ? parsed
        : null;
      // Cache é POR USUÁRIO: payload de outra conta (ou sem dono
      // identificável havendo sessão) é descartado e apagado — nunca
      // renderiza número/nome de outra pessoa após troca de login.
      if (valid) {
        const ownerId = parsed.userId || parsed.store?._user?.id || null;
        const me = currentAuthUserId();
        if (me && (!ownerId || String(ownerId) !== me)) {
          clearStoredCache();
          return null;
        }
      }
      _cacheMemo = { raw, parsed: valid };
      return valid;
    } catch { }
    return null;
  }

  function writeStoredCache(store, etag = null) {
    if (!store) return;
    const parsed = { ts: Date.now(), store, etag: etag || _cacheMemo?.parsed?.etag || null, userId: store?._user?.id || currentAuthUserId() };
    let payload = '';
    try {
      payload = JSON.stringify(parsed);
    } catch {
      return;
    }
    _cacheMemo = { raw: payload, parsed };
    try {
      localStorage.setItem(CACHE_KEY, payload);
    } catch {
      try { sessionStorage.setItem(CACHE_KEY, payload); } catch { }
    }
  }

  function clearStoredCache() {
    _cacheMemo = null;
    try { localStorage.removeItem(CACHE_KEY); } catch { }
    try { sessionStorage.removeItem(CACHE_KEY); } catch { }
  }

  // Disparador central de reidratação reativa de filtros para Cards, Gráficos e Tabela
  function applyFiltersAndRehydrate(options = {}) {
    const effectiveAnalytics = getEffectiveAnalytics(state.store, state.analytics);
    const page = currentPageName();
    if (page === 'my-wallet.html') hydrateWalletPage(state.store, effectiveAnalytics);
    if (TABLE_CONTROL_PAGES.has(page)) hydrateTransactionTable(state.store, effectiveAnalytics);
    if (KPI_PAGES.has(page)) hydrateKPIsAndSidebarWidgets(state.store, effectiveAnalytics);
    // Busca por tecla não redesenha gráficos (ECharts/Chart são o custo
    // dominante); eles atualizam no debounce final / troca de filtro.
    if (!options.skipCharts && page === 'index.html') hydrateCharts(effectiveAnalytics);
    if (page === 'calender.html') hydrateCalendarPage(effectiveAnalytics);
    syncAllFilterTriggerLabels();
    syncFloatingFiltersUi();
  }

  async function fetchStore(forceRefresh = false, syncPluggy = false) {
    if (!forceRefresh && !syncPluggy) {
      const cached = readStoredCache();
      if (cached?.ts && Date.now() - cached.ts < CACHE_TTL_MS && cached.store) {
        // Boot já computou analytics deste mesmo objeto: não recomputar.
        if (state.store !== cached.store || !state.analytics) {
          state.store = cached.store;
          state.analytics = computeAnalytics(cached.store);
        }
        global.PlanGuard?.syncFromStore?.(cached.store);
        return state.store;
      }
    }

    // Leitura incremental: PADRÃO desde a Fase A (região+contrato).
    // Rollback imediato p/ o legado: localStorage
    // fiflow_incremental_read='0', window.FIFLOW_INCREMENTAL_READ=false
    // ou ?fiflow_legacy_read=1 na URL.
    if (!syncPluggy && isIncrementalReadEnabled()) {
      return fetchStoreIncremental();
    }

    const endpoint = syncPluggy ? '/api/store?sync=true' : '/api/store';
    const cachedForEtag = !syncPluggy ? readStoredCache() : null;
    const etagHeaders = cachedForEtag?.etag ? { 'If-None-Match': cachedForEtag.etag } : {};
    let res;
    try {
      res = await fetch(apiUrl(endpoint), {
        headers: getAuthHeaders(etagHeaders)
      });
    } catch (netErr) {
      // Fallback se estiver usando file:// ou localhost
      if (isFileProtocol || window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
        res = await fetch(`http://127.0.0.1:8080${endpoint}`);
      } else {
        throw netErr;
      }
    }

    if (res.status === 401) {
      if (global.FiFlowSupabaseAuth?.isLocalHost?.()) {
        try {
          res = await fetch(apiUrl(endpoint));
        } catch {}
        if (res.status === 401) return null;
      } else {
        const refreshed = await global.FiFlowSupabaseAuth?.refreshSession?.();
        if (refreshed?.access_token) {
          res = await fetch(apiUrl(endpoint), { headers: getAuthHeaders() });
        }
        if (res.status === 401) {
          const isPublicStatic = ['privacy-policy.html', '404.html', 'home.html', 'checkout.html'].includes(currentPageName());
          if (!isPublicStatic) {
            global.FiFlowSupabaseAuth?.clearSession?.();
            global.FiFlowSupabaseAuth?.redirectToSignIn?.();
          }
          return null;
        }
      }
    }

    if (res.status === 304 && cachedForEtag?.store) {
      // Nada mudou no servidor: reaproveita cache local, zero download,
      // sem recomputar analytics nem re-stringify de 1,6 MB só p/ bump de ts
      // (o próximo boot refaz o 304 barato se o ts estiver velho).
      if (state.store !== cachedForEtag.store || !state.analytics) {
        state.store = cachedForEtag.store;
        state.analytics = computeAnalytics(cachedForEtag.store);
      }
      global.PlanGuard?.syncFromStore?.(cachedForEtag.store);
      return state.store;
    }

    if (!res.ok) {
      throw new Error(`Erro ao carregar dados (${res.status})`);
    }

    const store = await res.json();
    if (!store || typeof store !== 'object') return null;

    state.store = store;
    state.analytics = computeAnalytics(store);
    writeStoredCache(store, res.headers?.get?.('ETag') || null);
    global.PlanGuard?.syncFromStore?.(store);

    return store;
  }

  // ---- Contrato incremental de leitura do store (v1) -------------------
  // O servidor aceita ?view=summary (resumo leve sem transações) e
  // ?txLimit/?txCursor (transações paginadas no banco quando viável).
  // Fase A: o incremental é o PADRÃO do boot — summary + primeira página
  // liberam a tela sem baixar a store inteira; as páginas restantes
  // carregam em segundo plano (progressivo) e remontam a MESMA store
  // completa, com reidratação da página ao final. Rollback p/ o legado:
  // localStorage fiflow_incremental_read='0',
  // window.FIFLOW_INCREMENTAL_READ=false ou ?fiflow_legacy_read=1.
  const STORE_READ_PAGE_SIZE = 500;

  function isIncrementalReadEnabled() {
    if (global.FIFLOW_INCREMENTAL_READ === false) return false;
    try {
      if (new URLSearchParams(global.location?.search || '').get('fiflow_legacy_read') === '1') return false;
    } catch { }
    try {
      const flag = localStorage.getItem('fiflow_incremental_read');
      if (flag === '0') return false;
      if (flag === '1') return true;
    } catch { }
    if (global.FIFLOW_INCREMENTAL_READ === true) return true;
    return true; // padrão Fase A
  }

  async function fetchStoreReadPage({ view = 'full', txLimit = null, txCursor = null } = {}) {
    const params = new URLSearchParams();
    if (view === 'summary') params.set('view', 'summary');
    if (txLimit) params.set('txLimit', String(txLimit));
    if (txCursor) params.set('txCursor', String(txCursor));
    const qs = params.toString();
    let res = await fetch(apiUrl(`/api/store${qs ? `?${qs}` : ''}`), { headers: getAuthHeaders() });
    if (res.status === 401) {
      const refreshed = await global.FiFlowSupabaseAuth?.refreshSession?.();
      if (refreshed?.access_token) {
        res = await fetch(apiUrl(`/api/store${qs ? `?${qs}` : ''}`), { headers: getAuthHeaders() });
      }
    }
    if (!res.ok) throw new Error(`Erro ao carregar dados (${res.status})`);
    return res.json();
  }

  let _fullHydrationPromise = null;
  let _bootPartialStore = null;

  function isStorePartial(store) {
    return Boolean(store && store._incrementalPartial);
  }

  // Completa a store em segundo plano a partir do cursor do boot e
  // remonta a store completa (mesmo formato de sempre), atualizando
  // estado, analytics, cache e a página já renderizada.
  function startFullHydration(bootStore, firstPage) {
    if (_fullHydrationPromise) return _fullHydrationPromise;
    const allTransactions = Array.isArray(firstPage.transactions) ? [...firstPage.transactions] : [];
    let cursor = firstPage._readContract?.nextCursor || null;
    _fullHydrationPromise = (async () => {
      try {
        while (cursor) {
          const page = await fetchStoreReadPage({ txLimit: STORE_READ_PAGE_SIZE, txCursor: cursor });
          if (Array.isArray(page?.transactions)) allTransactions.push(...page.transactions);
          cursor = page?._readContract?.nextCursor || null;
        }
        const store = { ...bootStore, transactions: allTransactions };
        delete store._readContract;
        delete store._incrementalPartial;
        state.store = store;
        state.analytics = computeAnalytics(store);
        writeStoredCache(store);
        global.PlanGuard?.syncFromStore?.(store);
        try { applyFiltersAndRehydrate(); } catch { }
        try { global.dispatchEvent(new CustomEvent('fiflow:store-hydrated', { detail: { transactionsTotal: allTransactions.length } })); } catch { }
        return store;
      } catch (err) {
        // Falha na hidratação progressiva: a store parcial segue na
        // tela e a próxima navegação/refresh tenta de novo (o cache
        // completo nunca é gravado com dados parciais).
        console.warn('[FiFlow] Hidratação progressiva falhou; mantendo página parcial.', err);
        return state.store;
      } finally {
        _fullHydrationPromise = null;
        _bootPartialStore = null;
      }
    })();
    return _fullHydrationPromise;
  }

  // Quem precisa da store COMPLETA (ex.: Copiloto, exportações) chama
  // isto e espera a hidratação progressiva terminar.
  async function ensureFullStore() {
    if (_fullHydrationPromise) return _fullHydrationPromise;
    if (state.store && !isStorePartial(state.store)) return state.store;
    if (_bootPartialStore) return state.store;
    return state.store;
  }

  async function fetchStoreIncremental() {
    // Boot Fase A: summary (sem transações) + primeira página. A tela é
    // liberada com esse conjunto; o restante chega progressivamente.
    let summary = null;
    try { summary = await fetchStoreReadPage({ view: 'summary' }); } catch { summary = null; }
    const first = await fetchStoreReadPage({ txLimit: STORE_READ_PAGE_SIZE });
    if (!first || typeof first !== 'object') return null;
    const contract = first._readContract || {};
    if (!contract.nextCursor) {
      // Store pequena ou servidor sem o contrato: já é a store completa.
      const store = summary && typeof summary === 'object'
        ? { ...summary, ...first, transactions: Array.isArray(first.transactions) ? first.transactions : [] }
        : first;
      delete store._readContract;
      state.store = store;
      state.analytics = computeAnalytics(store);
      writeStoredCache(store);
      global.PlanGuard?.syncFromStore?.(store);
      return store;
    }
    const bootStore = {
      ...(summary && typeof summary === 'object' ? summary : {}),
      ...first,
      transactions: Array.isArray(first.transactions) ? [...first.transactions] : [],
      _incrementalPartial: true,
      _readContract: contract
    };
    _bootPartialStore = bootStore;
    state.store = bootStore;
    state.analytics = computeAnalytics(bootStore);
    global.PlanGuard?.syncFromStore?.(bootStore);
    // Progressivo: NÃO await — o boot não baixa a store inteira.
    startFullHydration(bootStore, first);
    return bootStore;
  }

  global.FiFlowStoreRead = {
    version: 1,
    isEnabled: isIncrementalReadEnabled,
    isPartial: () => isStorePartial(state.store),
    ensureFullStore,
    fetchSummary: () => fetchStoreReadPage({ view: 'summary' }),
    fetchTransactionsPage: (txCursor = null, txLimit = STORE_READ_PAGE_SIZE) =>
      fetchStoreReadPage({ txLimit, txCursor }),
    fetchStoreIncremental
  };

  async function saveStoreMutation(updatedStore) {
    // Nunca salvar a partir da store parcial do boot: espera a
    // hidratação progressiva completar antes de qualquer escrita.
    if (isStorePartial(updatedStore) || isStorePartial(state.store)) {
      const full = await ensureFullStore();
      if (full && !isStorePartial(full)) {
        updatedStore = full;
      } else {
        throw new Error('Aguarde o carregamento completo dos dados antes de salvar.');
      }
    }
    const cleanStore = { ...updatedStore };
    delete cleanStore._incrementalPartial;
    delete cleanStore._user;
    delete cleanStore._connections;
    delete cleanStore._systemStatus;

    const res = await fetch(apiUrl('/api/store'), {
      method: 'POST',
      headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ store: cleanStore })
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Falha ao salvar alterações no Supabase');
    }
    state.store = updatedStore;
    state.analytics = computeAnalytics(updatedStore);
    writeStoredCache(updatedStore);
    return data;
  }

  // Hidrata Cabeçalho, Perfil, Foto, Notificações e Links de Sair em todas as 10 páginas PFM
  function hydrateHeaderAndNav(store, analytics) {
    const user = store?._user || {};
    const fullName = user.fullName || user.email?.split('@')[0] || 'Usuário';
    const email = user.email || '';
    const avatarUrl = user.avatarUrl;
    const initials = global.FiFlowSelectors?.getUserInitials
      ? global.FiFlowSelectors.getUserInitials(fullName, email)
      : 'RM';
    // analytics.model já é o modelo normalizado: passar a store crua fazia
    // selectHeaderSubtitle reconstruir o modelo inteiro (1789 tx) no boot.
    const headerSubtitle = global.FiFlowSelectors?.selectHeaderSubtitle
      ? global.FiFlowSelectors.selectHeaderSubtitle(analytics?.model || store)
      : (analytics.connections.length > 0 ? `Open Finance • ${analytics.connections.length} bancos` : email);

    // Substitui textos padrão do perfil no cabeçalho desktop e mobile
    document.querySelectorAll('header h3').forEach((h3) => {
      if (h3.textContent.trim() === 'Minha Conta' || h3.getAttribute('data-fiflow-header-name') === 'true') {
        h3.setAttribute('data-fiflow-header-name', 'true');
        h3.textContent = fullName;
      }
    });
    document.querySelectorAll('header p').forEach((p) => {
      const txt = p.textContent.trim();
      if (txt === 'Conta Pessoal' || p.getAttribute('data-fiflow-header-sub') === 'true') {
        p.setAttribute('data-fiflow-header-sub', 'true');
        p.textContent = headerSubtitle;
      }
    });

    // Atualiza imagem de avatar ou mostra iniciais reais quando não houver foto
    const hasCustomAvatar = Boolean(
      avatarUrl &&
      !String(avatarUrl).includes('profile-52x52.png') &&
      !String(avatarUrl).endsWith('/profile.png')
    );
    document.querySelectorAll('img[src*="profile-52x52.png"], img[data-fiflow-header-avatar="true"]').forEach((img) => {
      img.setAttribute('data-fiflow-header-avatar', 'true');
      const wrap = img.parentElement;
      let initialsEl = wrap?.querySelector('.fiflow-header-initials');
      if (!initialsEl && wrap) {
        initialsEl = document.createElement('span');
        initialsEl.className = 'fiflow-header-initials hidden flex h-full w-full items-center justify-center bg-success-50 text-sm font-bold text-success-300 dark:bg-darkblack-500 dark:text-white';
        wrap.appendChild(initialsEl);
      }
      if (initialsEl) initialsEl.textContent = initials;

      if (hasCustomAvatar) {
        img.src = avatarUrl;
        img.alt = fullName;
        img.referrerPolicy = 'no-referrer';
        img.classList.remove('hidden');
        img.classList.add('h-full', 'w-full', 'object-cover');
        if (initialsEl) initialsEl.classList.add('hidden');
        img.onerror = function () {
          this.onerror = null;
          this.classList.add('hidden');
          if (initialsEl) initialsEl.classList.remove('hidden');
        };
      } else {
        img.classList.add('hidden');
        if (initialsEl) initialsEl.classList.remove('hidden');
      }
    });

    // Popula notificações reais (exclui previstos, datas futuras e status saudável de conexão)
    const notiBox = document.getElementById('notification-box');
    const notiBtn = document.getElementById('notification-btn');
    if (notiBox) {
      const list = notiBox.querySelector('ul.scroll-style-1');
      const rawNotifs = global.FiFlowSelectors?.getNotificacoes
        ? global.FiFlowSelectors.getNotificacoes(analytics?.model || store)
        : [];
      const items = rawNotifs.map((it) => {
        if (!it.tx) return it;
        const sign = it.signedDisplayAmount >= 0 ? '+' : '-';
        const amtLabel = isPrivacyHidden()
          ? MASKED_BRL
          : `${sign}${formatBRLRaw(Math.abs(it.signedDisplayAmount))}`;
        return {
          ...it,
          subtitle: `${it.bankName} • ${formatDateBR(it.dateStr)} • ${amtLabel}`
        };
      });

      // Busca propostas de aprovação executiva do motor proativo (OaaS)
      let proactiveApprovals = [];
      try {
        if (global.FiFlowInsights?.useProactiveFinancialInsights) {
          const pResult = global.FiFlowInsights.useProactiveFinancialInsights({
            store,
            referenceDate: getTodayCategoryPeriod() ? new Date(getTodayCategoryPeriod() + '-15') : new Date()
          });
          const actList = (pResult?.insights || []).filter((ins) => ins.type === 'orphan_expenses');
          proactiveApprovals = actList.map((ins) => ({
            id: ins.id,
            isApproval: true,
            type: 'proactive_approval',
            badge: 'Aprovação IA',
            title: ins.title,
            subtitle: ins.message,
            ruleProposal: ins.ruleProposal,
            totalAmount: ins.totalAmount,
            read: false,
            color: '#10B981'
          }));
        }
      } catch (e) {
        console.warn('[FiFlow]: erro ao carregar aprovações do motor proativo:', e);
      }

      const combinedItems = [...proactiveApprovals, ...items];

      // Badge do item Notificações no menu do avatar mobile (mesma contagem do sino)
      const syncNotiCountBadges = (total) => {
        document.querySelectorAll('[data-fiflow-noti-count]').forEach((el) => {
          el.textContent = total > 99 ? '99+' : String(total);
          el.hidden = !(total > 0);
        });
      };

      const updateBellBadge = () => {
        if (!notiBtn) return;
        const remainingApprovals = notiBox.querySelectorAll('li[data-approval-id]').length;
        const remainingItems = notiBox.querySelectorAll('a.fiflow-bell-item:not(.is-read)').length;
        const total = remainingApprovals + remainingItems;
        let badge = notiBtn.querySelector('.fiflow-noti-badge');
        if (total > 0) {
          if (!badge) {
            badge = document.createElement('span');
            badge.className = 'fiflow-noti-badge absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-success-300 text-[10px] font-bold text-white';
            notiBtn.appendChild(badge);
          }
          badge.textContent = total > 99 ? '99+' : String(total);
        } else if (badge) {
          badge.remove();
        }
        syncNotiCountBadges(total);
      };

      if (list) {
        if (combinedItems.length > 0) {
          list.innerHTML = combinedItems
            .map((it) => {
              if (it.isApproval) {
                return `
                <li class="border-b border-bgray-100 px-5 py-3.5 transition-colors bg-success-50/30 hover:bg-bgray-100 dark:border-darkblack-500 dark:bg-darkblack-500/50 dark:hover:bg-darkblack-500" data-approval-id="${escapeHtml(it.id)}">
                  <div class="flex items-start space-x-3">
                    <span class="mt-1 h-2.5 w-2.5 shrink-0 rounded-full bg-success-300"></span>
                    <div class="min-w-0 flex-1">
                      <div class="flex items-center justify-between gap-1">
                        <p class="break-words text-sm font-bold text-bgray-900 dark:text-white">${escapeHtml(it.title)}</p>
                        <span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-success-100 text-success-400 dark:bg-darkblack-400 dark:text-success-300">${escapeHtml(it.badge || 'Aprovação')}</span>
                      </div>
                      <p data-money="true" class="mt-0.5 break-words text-xs text-bgray-600 dark:text-bgray-50">${escapeHtml(it.subtitle)}</p>
                      <div class="mt-2.5 flex items-center space-x-2">
                        <button type="button" class="fiflow-bell-approve-btn flex items-center space-x-1 rounded bg-success-300 hover:bg-success-400 px-2.5 py-1 text-xs font-semibold text-white shadow-sm transition-colors" data-insight-id="${escapeHtml(it.id)}">
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                            <polyline points="20 6 9 17 4 12"/>
                          </svg>
                          <span>Aprovar</span>
                        </button>
                        <button type="button" class="fiflow-bell-dismiss-btn rounded border border-bgray-300 dark:border-darkblack-400 bg-white dark:bg-darkblack-600 px-2.5 py-1 text-xs font-medium text-bgray-600 dark:text-bgray-50 hover:bg-bgray-100 dark:hover:bg-darkblack-500 transition-colors" data-insight-id="${escapeHtml(it.id)}">
                          Ignorar
                        </button>
                      </div>
                    </div>
                  </div>
                </li>`;
              }
              return `
              <li class="border-b border-bgray-100 px-6 py-3.5 transition-colors hover:bg-bgray-100 dark:border-darkblack-500 dark:hover:bg-darkblack-500 ${it.read ? '' : 'bg-bgray-50 dark:bg-darkblack-500'}">
                <a href="${escapeHtml(it.href || 'notifications.html')}" data-noti-id="${escapeHtml(it.id)}" class="fiflow-bell-item ${it.read ? 'is-read' : ''} flex items-start space-x-3">
                  <span class="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style="background:${it.read ? '#CBD5E1' : escapeHtml(it.color || '#22C55E')}"></span>
                  <div class="min-w-0 flex-1">
                    <p class="break-words text-sm ${it.read ? 'font-medium text-bgray-700 dark:text-bgray-50' : 'font-bold text-bgray-900 dark:text-white'}">${escapeHtml(it.title)}</p>
                    <p data-money="true" class="mt-0.5 break-words text-xs text-bgray-600 dark:text-bgray-50">${escapeHtml(it.subtitle)}</p>
                  </div>
                </a>
              </li>`;
            })
            .join('');

          list.querySelectorAll('.fiflow-bell-approve-btn').forEach((btn) => {
            btn.addEventListener('click', async (e) => {
              e.preventDefault();
              e.stopPropagation();
              const nid = btn.getAttribute('data-insight-id');
              const target = proactiveApprovals.find((p) => p.id === nid);
              if (!target || !target.ruleProposal) return;

              const okApprove = await confirmActionDialog({
                title: 'Aprovar esta regra?',
                message: `A regra "${target.ruleProposal.descriptionPattern || target.ruleProposal.pattern || ''}" será criada e aplicada retroativamente à categoria "${target.ruleProposal.targetCategory || target.ruleProposal.cat || ''}", recategorizando os lançamentos atingidos. Você pode editar ou excluir a regra depois em Categorias e regras.`,
                confirmLabel: 'Aprovar regra',
                danger: false
              });
              if (!okApprove) return;

              btn.disabled = true;
              btn.innerHTML = `<span>Aplicando...</span>`;

              try {
                // Sincroniza aprovação executiva diretamente no Supabase em tempo real
                fetch('/api/oaas', {
                  method: 'POST',
                  headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
                  body: JSON.stringify({
                    action: 'approve_insight',
                    insightId: nid,
                    ruleProposal: target.ruleProposal
                  })
                }).catch(() => { });

                await global.FiFlowInsights.approveOrphanRule(target.ruleProposal, target.totalAmount);
                btn.innerHTML = `<span>✓ Aprovado</span>`;
                btn.classList.remove('bg-success-300', 'hover:bg-success-400');
                btn.classList.add('bg-success-400', 'cursor-default');
                const row = btn.closest('li[data-approval-id]');
                if (row) {
                  setTimeout(() => {
                    row.remove();
                    updateBellBadge();
                  }, 500);
                }
              } catch (err) {
                btn.disabled = false;
                btn.innerHTML = `<span>Tentar novamente</span>`;
                alert(`Erro ao aprovar: ${err.message}`);
              }
            });
          });

          list.querySelectorAll('.fiflow-bell-dismiss-btn').forEach((btn) => {
            btn.addEventListener('click', async (e) => {
              e.preventDefault();
              e.stopPropagation();
              const nid = btn.getAttribute('data-insight-id');
              const okDismiss = await confirmActionDialog({
                title: 'Dispensar este alerta?',
                message: 'O alerta sai da sua lista e a regra sugerida não será criada. Nenhum lançamento é alterado.',
                confirmLabel: 'Dispensar alerta'
              });
              if (!okDismiss) return;
              if (nid) {
                fetch('/api/oaas', {
                  method: 'POST',
                  headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
                  body: JSON.stringify({
                    action: 'dismiss_insight',
                    insightId: nid
                  })
                }).catch(() => { });
                if (global.FiFlowInsights?.persistDismissal) {
                  global.FiFlowInsights.persistDismissal(nid);
                }
              }
              const row = btn.closest('li[data-approval-id]');
              if (row) {
                row.remove();
                updateBellBadge();
              }
            });
          });

          list.querySelectorAll('a.fiflow-bell-item').forEach((linkEl) => {
            linkEl.addEventListener('click', () => {
              const nid = linkEl.getAttribute('data-noti-id');
              if (nid) markNotificationReadState(nid, true);
            });
          });
        } else {
          list.innerHTML = `<li class="px-6 py-6 text-center text-xs text-bgray-500 dark:text-bgray-50">Nenhuma notificação no momento. Quando houver alertas de contas, metas ou conexões, eles aparecerão aqui.</li>`;
        }
      }

      const markAllLink = document.getElementById('fiflow-noti-mark-all');
      if (markAllLink) {
        markAllLink.onclick = async (e) => {
          e.preventDefault();
          await markAllNotificationsRead(items.map((it) => it.id));
        };
      }

      const unreadCount = combinedItems.filter((it) => !it.read).length;
      if (notiBtn) {
        let badge = notiBtn.querySelector('.fiflow-noti-badge');
        if (unreadCount > 0) {
          if (!badge) {
            badge = document.createElement('span');
            badge.className = 'fiflow-noti-badge absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-success-300 text-[10px] font-bold text-white';
            notiBtn.appendChild(badge);
          }
          badge.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
        } else if (badge) {
          badge.remove();
        }
      }
      syncNotiCountBadges(unreadCount);
    }

    // Fio para "Sair"
    document.querySelectorAll('a[href="signin.html"]').forEach((link) => {
      if (link.textContent.trim().includes('Sair') && !link.__fiflowBound) {
        link.__fiflowBound = true;
        link.addEventListener('click', () => {
          global.FiFlowSupabaseAuth?.clearSession?.();
        });
      }
    });

    if (store?._entitlements) {
      global.PlanGuard?.syncFromStore?.(store);
    }

    document.querySelectorAll('[data-fiflow-open-plans]').forEach((btn) => {
      if (!btn.__fiflowPlanBound) {
        btn.__fiflowPlanBound = true;
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          const tab = btn.getAttribute('data-fiflow-open-plans') || 'plan';
          if (typeof global.profileAction === 'function') {
            const box = document.querySelector('.profile-box');
            if (box && box.classList.contains('block')) global.profileAction();
          }
          global.PlanGuard?.openPlanAndReferralModal?.(tab);
        });
      }
    });

    // Badge de plano: só sobrescreve com entitlements CARREGADOS deste
    // usuário. getPlanConfig() sem argumento devolvia sempre Freemium e
    // apagava o plano real (Pro/Premium) em toda hidratação do cabeçalho.
    const planSnap = global.PlanGuard?.getSnapshot?.();
    if (planSnap?.loaded && planSnap.planConfig) {
      document.querySelectorAll('[data-fiflow-plan-badge]').forEach((badge) => {
        badge.textContent = planSnap.planConfig.name;
      });
    }

    // Busca global no header (#search) -> filtra tabela local ou redireciona para transaction.html?q=...
    const globalSearch = document.getElementById('search');
    if (globalSearch && !globalSearch.__fiflowBound) {
      globalSearch.__fiflowBound = true;
      globalSearch.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          const val = globalSearch.value.trim();
          const listSearch = document.getElementById('listSearch');
          if (listSearch) {
            listSearch.value = val;
            state.searchQuery = val;
            state.page = 1;
            hydrateTransactionTable(state.store, state.analytics);
          } else if (val) {
            window.location.href = `transaction.html?q=${encodeURIComponent(val)}`;
          }
        }
      });
    }

    // Banner Open Finance na sidebar: visível apenas se houver pendência (0 bancos conectados via Open Finance)
    const ofBanner = document.getElementById('fiflow-open-finance-sidebar-banner');
    if (ofBanner) {
      const counts = global.FiFlowSelectors?.getContagemInstituicoes
        ? global.FiFlowSelectors.getContagemInstituicoes(analytics.model || store)
        : {
          conectadasOpenFinance: (analytics.connections || []).filter((c) => !c.isManual && c.origem !== 'manual').length
        };
      ofBanner.classList.toggle('hidden', Number(counts.conectadasOpenFinance || 0) > 0);
    }

    global.FiFlowPrivacy?.applyMoneyMasks?.(document.body);
  }

  // FiFlow V2 — Renderizador Nativo do Fluxo de Caixa (Entradas vs. Saídas com Apache ECharts)
  let _fiflowCashflowEChartInstance = null;
  let _lastCashflowAnalytics = null;

  function renderCashflowStackedChart(analytics) {
    _lastCashflowAnalytics = analytics;
    const chartDom = document.getElementById('fiflowCashflowChartContainer');
    if (!chartDom) return;

    if (typeof echarts === 'undefined') {
      // Lazy: mantém o skeleton "Carregando gráfico…" (sem valores falsos)
      // e dispara a carga; ao chegar, re-renderiza com o analytics atual.
      if (!chartDom.querySelector('[data-fiflow-chart-loading="true"]')) {
        chartDom.innerHTML = '<div data-fiflow-chart-loading="true" class="flex h-full min-h-[280px] items-center justify-center text-sm text-bgray-500 dark:text-bgray-400">Carregando gráfico…</div>';
      }
      ensureEchartsLoaded();
      return;
    }

    const s12 = analytics?.chartSeries12 || [];
    const footnoteEl = document.getElementById('fiflowCashflowFootnote');
    const subEl = document.getElementById('fiflowCashflowSubtitle');

    if (!s12.length) {
      chartDom.innerHTML = `
        <div class="flex h-[320px] items-center justify-center text-sm text-bgray-500 dark:text-bgray-400">
          Nenhum dado financeiro para o período selecionado.
        </div>`;
      if (footnoteEl) footnoteEl.innerHTML = '';
      if (subEl) subEl.textContent = 'Entradas vs. Saídas';
      return;
    }

    const firstPeriod = s12[0];
    const lastPeriod = s12[s12.length - 1];
    if (subEl && firstPeriod && lastPeriod) {
      const startLbl = firstPeriod.fullLabel || firstPeriod.label || firstPeriod.shortLabel;
      const endLbl = lastPeriod.fullLabel || lastPeriod.label || lastPeriod.shortLabel;
      subEl.textContent = `Entradas vs. Saídas (${startLbl} – ${endLbl})`;
    }

    const months = s12.map((m) => m.shortLabel);
    const receita = s12.map((m) => Math.round((Number(m.income) || 0) * 100) / 100);
    const despesas = s12.map((m) => Math.round((Number(m.expense) || 0) * 100) / 100);

    const avgIncome = receita.reduce((s, v) => s + v, 0) / (receita.length || 1);
    const avgExpense = despesas.reduce((s, v) => s + v, 0) / (despesas.length || 1);
    const avgNet = avgIncome - avgExpense;

    if (footnoteEl) {
      footnoteEl.innerHTML = `
        <span>Média Entradas: <strong>${formatBRL(avgIncome)}</strong> · Média Saídas: <strong>${formatBRL(avgExpense)}</strong></span>
        <span>Resultado Médio/Mês: <strong>${avgNet >= 0 ? '+' : ''}${formatBRL(avgNet)}</strong></span>
      `;
    }

    const isDark =
      document.documentElement.classList.contains('dark') || localStorage.theme === 'dark';

    const option = {
      backgroundColor: 'transparent',
      textStyle: { fontFamily: 'Plus Jakarta Sans, Urbanist, Inter, sans-serif' },
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'shadow' },
        backgroundColor: isDark ? '#0f172a' : '#ffffff',
        borderColor: isDark ? '#334155' : '#e2e8f0',
        borderWidth: 1,
        padding: [10, 14],
        textStyle: { color: isDark ? '#f8fafc' : '#0f172a', fontSize: 12 },
        formatter: (params) => {
          if (!Array.isArray(params) || params.length === 0) return '';
          const idx = params[0].dataIndex;
          const m = s12[idx];
          if (!m) return '';
          const inc = Number(m.income) || 0;
          const exp = Number(m.expense) || 0;
          const net = inc - exp;
          const savePct = inc > 0 ? Math.round((net / inc) * 100) : 0;
          const netColor = net >= 0 ? '#10B981' : '#F43F5E';
          return `
            <div style="min-width:190px;">
              <div style="font-weight:700;margin-bottom:6px;font-size:12.5px;">${escapeHtml(m.fullLabel || m.label || m.shortLabel)}</div>
              <div style="display:flex;justify-content:space-between;gap:14px;margin-bottom:3px;">
                <span style="color:#64748B;">● Entradas</span>
                <strong style="color:#10B981;font-variant-numeric:tabular-nums;">${formatBRL(inc)}</strong>
              </div>
              <div style="display:flex;justify-content:space-between;gap:14px;margin-bottom:6px;">
                <span style="color:#64748B;">● Saídas</span>
                <strong style="color:#F43F5E;font-variant-numeric:tabular-nums;">${formatBRL(exp)}</strong>
              </div>
              <div style="border-top:1px solid ${isDark ? '#334155' : '#E2E8F0'};padding-top:5px;display:flex;justify-content:space-between;gap:14px;">
                <span style="color:#64748B;">Resultado</span>
                <strong style="color:${netColor};font-variant-numeric:tabular-nums;">${net >= 0 ? '+' : ''}${formatBRL(net)} (${savePct}%)</strong>
              </div>
            </div>
          `;
        }
      },
      legend: {
        top: 0,
        right: 0,
        itemWidth: 12,
        itemHeight: 8,
        itemGap: 14,
        textStyle: { color: isDark ? '#94a3b8' : '#64748b', fontSize: 12 },
        data: ['Entradas', 'Saídas']
      },
      grid: {
        left: 8,
        right: 14,
        top: 36,
        bottom: 10,
        containLabel: true,
      },
      xAxis: {
        type: 'category',
        data: months,
        axisLine: { lineStyle: { color: isDark ? '#334155' : '#e2e8f0' } },
        axisTick: { show: false },
        axisLabel: { color: isDark ? '#94a3b8' : '#64748b', margin: 10, fontWeight: 500 },
      },
      yAxis: {
        type: 'value',
        splitNumber: 4,
        splitLine: { lineStyle: { color: isDark ? '#1e293b' : '#f1f5f9', type: 'dashed' } },
        axisLabel: {
          color: isDark ? '#64748b' : '#94a3b8',
          formatter: (val) => {
            if (isPrivacyHidden()) return MASKED_BRL_AXIS;
            if (val === 0) return 'R$ 0';
            if (Math.abs(val) >= 1000000) return `R$ ${(val / 1000000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}M`;
            if (Math.abs(val) >= 1000) return `R$ ${(val / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 0 })}k`;
            return `R$ ${val}`;
          },
        },
      },
      series: [
        {
          name: 'Entradas',
          type: 'bar',
          barMaxWidth: 24,
          barGap: '22%',
          itemStyle: { color: '#10b981', borderRadius: [6, 6, 0, 0] },
          emphasis: { focus: 'series' },
          data: receita,
        },
        {
          name: 'Saídas',
          type: 'bar',
          barMaxWidth: 24,
          itemStyle: { color: '#f43f5e', borderRadius: [6, 6, 0, 0] },
          emphasis: { focus: 'series' },
          markLine: avgExpense > 0 ? {
            symbol: ['none', 'none'],
            silent: true,
            lineStyle: { color: isDark ? '#64748b' : '#94a3b8', type: 'dashed', width: 1.5 },
            label: {
              show: true,
              position: 'insideStartTop',
              formatter: () => (isPrivacyHidden() ? 'Média' : `Média ${formatBRL(avgExpense)}`),
              color: isDark ? '#CBD5E1' : '#475569',
              backgroundColor: isDark ? 'rgba(29,30,36,0.9)' : 'rgba(255,255,255,0.92)',
              padding: [2, 6],
              borderRadius: 4,
              fontSize: 10.5
            },
            data: [{ yAxis: Math.round(avgExpense) }]
          } : undefined,
          data: despesas,
        }
      ],
    };

    let myChart = echarts.getInstanceByDom(chartDom);
    if (!myChart) {
      chartDom.innerHTML = '';
      myChart = echarts.init(chartDom, null, { renderer: 'canvas' });
      _fiflowCashflowEChartInstance = myChart;

      const resizeObserver = new ResizeObserver(() => {
        if (myChart && !myChart.isDisposed()) {
          myChart.resize();
        }
      });
      resizeObserver.observe(chartDom);

      myChart.on('click', (params) => {
        const curSeries = (_lastCashflowAnalytics?.chartSeries12 || []);
        if (params && params.name) {
          const target = curSeries.find((m) => m.shortLabel === params.name || m.label === params.name);
          if (target && target.period) {
            const period = target.period;
            if (!state.selectedPeriods) state.selectedPeriods = new Set();
            if (state.selectedPeriods.has(period) && state.selectedPeriods.size === 1) {
              state.selectedPeriods.clear();
              state.periodFilter = 'all';
            } else {
              state.selectedPeriods.clear();
              state.selectedPeriods.add(period);
              state.periodFilter = period;
            }
            applyFiltersAndRehydrate();
          }
        }
      });
    }

    myChart.setOption(option, true);
    myChart.resize();
  }

  // Sincroniza tema Dark / Light com o Apache ECharts e Eficiência Financeira
  if (typeof window !== 'undefined' && !window.__fiflowEChartsThemeListenerAttached) {
    window.__fiflowEChartsThemeListenerAttached = true;
    const themeObserver = new MutationObserver(() => {
      const eff = typeof getEffectiveAnalytics === 'function' ? getEffectiveAnalytics(state.store, state.analytics) : state.analytics;
      const chartDom = document.getElementById('fiflowCashflowChartContainer');
      if (chartDom && typeof echarts !== 'undefined' && echarts.getInstanceByDom(chartDom)) {
        renderCashflowStackedChart(eff);
      }
      if (document.getElementById('fiflowEfficiencyContainer')) {
        renderEfficiencyCard(eff);
      }
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  }

  // FiFlow V2 — Card Nativo de Eficiência Financeira (Altura Fixa, Top 4 + Demais Categorias)
  let _effPinnedId = null;

  function renderEfficiencyCard(analytics) {
    const container = document.getElementById('fiflowEfficiencyContainer');
    if (!container) return;

    const entradas = Math.max(0, analytics?.displayIncome || 0);
    const saidas = Math.max(0, analytics?.displayExpense || 0);
    const sobra = entradas - saidas;
    const incomeDelta = analytics?.incomeDeltaPct || 0;
    const expenseDelta = analytics?.expenseDeltaPct || 0;

    let cats = [];
    const effScope = state.efficiencyScope || 'mensal';
    const hasCustomPeriod = (state.selectedPeriods && state.selectedPeriods.size > 0) ||
      (state.periodFilter && state.periodFilter !== 'all' && state.periodFilter !== 'multiple');
    const allTxs = Array.isArray(analytics?.transactions) ? analytics.transactions : [];

    // Drill-down P0 (Organizze→FiFlow): os lançamentos por categoria são
    // coletados na MESMA passada e com os MESMOS predicados da agregação
    // exibida (efetivados — nunca 'previsto' —, flowType expense, sem
    // transferência interna e sem excludedFromAnalytics). Clicar numa
    // categoria só expande essa lista; nenhum número novo é calculado.
    const effTxsByCat = new Map();
    // P2 subcategorias: o card agrega pela categoria PAI (rollup) e o
    // drill-down da raiz mostra também os lançamentos das subcategorias
    // (cada lançamento continua exibindo sua subcategoria no detalhe).
    const effCatalog = getCatalogCategories(state.store);
    const effRootName = (t) => global.FiFlowCategoryTree
      ? global.FiFlowCategoryTree.rootNameOf(effCatalog, t.cat || 'Outros')
      : (t.cat || 'Outros');
    const pushEffTx = (t) => {
      const catName = effRootName(t);
      if (!effTxsByCat.has(catName)) effTxsByCat.set(catName, []);
      effTxsByCat.get(catName).push(t);
    };
    let effTargetPeriod = null;

    if (effScope === 'mensal' && !hasCustomPeriod && allTxs.length > 0) {
      const targetPeriod = analytics?.latestPeriod ||
        (global.FiFlowSelectors?.getTodayParts ? global.FiFlowSelectors.getTodayParts().period : new Date().toISOString().slice(0, 7));
      effTargetPeriod = targetPeriod;
      const byCat = new Map();
      for (const t of allTxs) {
        if (!t || t.status === 'previsto' || t.flowType !== 'expense' || t.isTransfer || t.excludedFromAnalytics) continue;
        if (targetPeriod && t.period !== targetPeriod) continue;
        const catName = effRootName(t);
        byCat.set(catName, (byCat.get(catName) || 0) + Math.abs(Number(t.flowValue ?? t.valor ?? t.amount) || 0));
        pushEffTx(t);
      }
      cats = Array.from(byCat.entries())
        .map(([name, value]) => ({ name, value: Math.round(value * 100) / 100 }))
        .filter((c) => c.value > 0)
        .sort((a, b) => b.value - a.value);
    }
    if (cats.length === 0) {
      cats = (analytics?.categoriesSorted && analytics.categoriesSorted.length > 0)
        ? analytics.categoriesSorted
        : [];
      // Fallback (período customizado/acumulado): mesma base de predicados
      // do motor (efetivado, despesa, sem transferência interna), restrita
      // aos períodos selecionados quando houver seleção.
      if (effTxsByCat.size === 0 && allTxs.length > 0) {
        const selPeriods = hasCustomPeriod
          ? new Set([
            ...(state.selectedPeriods ? Array.from(state.selectedPeriods) : []),
            ...(state.periodFilter && state.periodFilter !== 'all' && state.periodFilter !== 'multiple' ? [state.periodFilter] : [])
          ])
          : null;
        for (const t of allTxs) {
          if (!t || t.status === 'previsto' || t.flowType !== 'expense' || t.isTransfer || t.excludedFromAnalytics) continue;
          if (selPeriods && selPeriods.size > 0 && !selPeriods.has(t.period)) continue;
          pushEffTx(t);
        }
      }
    }

    const CAT_COLORS = ['#10B981', '#3B82F6', '#8B5CF6', '#F59E0B', '#64748B'];
    const sumCats = cats.reduce((s, c) => s + c.value, 0) || saidas || 1;

    // Altura fixa: no máximo 5 linhas (Top 4 categorias + Demais Categorias quando > 4)
    let displayCats = [];
    if (cats.length > 4) {
      const top4 = cats.slice(0, 4);
      const restVal = Math.round(cats.slice(4).reduce((s, c) => s + c.value, 0) * 100) / 100;
      displayCats = [...top4, { name: 'Demais Categorias', value: restVal, isRest: true }];
    } else {
      displayCats = cats.slice(0, 4);
    }

    const consumoPercentual = entradas > 0 ? (saidas / entradas) * 100 : (saidas > 0 ? 100 : 0);
    const isOverLimit = consumoPercentual > 100;
    const comprometidoLabel = consumoPercentual.toFixed(1).replace('.', ',');
    const taxaEconomia = entradas > 0 ? Math.max(-999, ((entradas - saidas) / entradas) * 100) : 0;
    const taxaEconomiaLabel = taxaEconomia.toFixed(1).replace('.', ',');
    const limitMarkerPercent = isOverLimit ? (100 / consumoPercentual) * 100 : 100;

    const incomeProps = getMetricSemanticProps(incomeDelta, false);
    const expenseProps = getMetricSemanticProps(expenseDelta, true);

    // Lista expandida da categoria fixada (drill-down): lançamentos da
    // mesma base da agregação acima, mais recentes primeiro.
    let drillHtml = '';
    if (_effPinnedId) {
      const pinned = displayCats.find((c) => c.name === _effPinnedId);
      if (pinned) {
        let drillTxs = [];
        if (pinned.isRest) {
          const topNames = new Set(displayCats.filter((c) => !c.isRest).map((c) => c.name));
          for (const [catName, txs] of effTxsByCat.entries()) {
            if (!topNames.has(catName)) drillTxs.push(...txs.map((t) => ({ ...t, __catName: catName })));
          }
        } else {
          drillTxs = (effTxsByCat.get(pinned.name) || []).slice();
        }
        drillTxs.sort((a, b) => String(b.dateStr || b.data || '').localeCompare(String(a.dateStr || a.data || '')));
        const DRILL_LIMIT = 50;
        const shown = drillTxs.slice(0, DRILL_LIMIT);
        const rowsHtml = shown.map((t) => `
          <div class="fiflow-eff-drill-row">
            <div class="min-w-0 flex-1">
              <p class="fiflow-eff-drill-desc" title="${escapeHtml(t.description || t.descricao || t.cat || 'Movimentação')}">${escapeHtml(t.description || t.descricao || t.cat || 'Movimentação')}</p>
              <p class="fiflow-eff-drill-meta">${formatDateBR(t.dateStr || t.data)} • ${escapeHtml(t.bankName || t.accountName || 'Conta')}${pinned.isRest ? ` • ${escapeHtml(t.__catName || t.cat || 'Outros')}` : ''}</p>
            </div>
            <span data-money="true" class="fiflow-eff-drill-amt">${formatBRL(Math.abs(Number(t.flowValue ?? t.valor ?? t.amount) || 0))}</span>
          </div>`).join('');
        drillHtml = `
          <div class="fiflow-eff-drill" data-eff-drill="${escapeHtml(pinned.name)}">
            <p class="fiflow-eff-drill-title">Lançamentos de ${escapeHtml(pinned.name)}${effTargetPeriod ? ` • ${escapeHtml(effTargetPeriod)}` : ''} (${formatCount(drillTxs.length)})</p>
            ${drillTxs.length === 0
              ? '<p class="fiflow-eff-drill-empty">Nenhum lançamento nesta categoria no período.</p>'
              : rowsHtml}
            ${drillTxs.length > DRILL_LIMIT ? `<p class="fiflow-eff-drill-empty">Mostrando ${DRILL_LIMIT} de ${formatCount(drillTxs.length)} lançamentos (mais recentes primeiro).</p>` : ''}
          </div>`;
      }
    }

    container.innerHTML = `
      <div class="fiflow-eff-card">
        <div class="fiflow-chart-card-header">
          <h3 class="fiflow-chart-card-title">Eficiência Financeira</h3>
          <p class="fiflow-chart-card-subtitle">Comprometimento das receitas e saídas no período</p>
        </div>

        <div class="fiflow-eff-body">
          <!-- KPIs Entradas e Saídas -->
          <div class="fiflow-kpi-row">
            <div class="fiflow-kpi-subcard">
              <div class="fiflow-kpi-subcard-head">
                <span class="fiflow-kpi-subcard-title">ENTRADAS</span>
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#22C55E" stroke-width="2.5"><path d="M7 17L17 7M17 7H7M17 7V17"/></svg>
              </div>
              <p class="fiflow-kpi-subcard-val is-income">${formatBRL(entradas)}</p>
              <div class="fiflow-kpi-badge ${incomeProps.badgeClass}">
                <svg width="8" height="8" viewBox="0 0 16 16" fill="currentColor"><path d="${incomeProps.arrowSvgPath}"/></svg>
                <span>${incomeProps.formattedPct} vs. anterior</span>
              </div>
            </div>

            <div class="fiflow-kpi-subcard">
              <div class="fiflow-kpi-subcard-head">
                <span class="fiflow-kpi-subcard-title">SAÍDAS</span>
              </div>
              <p class="fiflow-kpi-subcard-val is-expense">${formatBRL(saidas)}</p>
              <div class="fiflow-kpi-badge ${expenseProps.badgeClass}">
                <svg width="8" height="8" viewBox="0 0 16 16" fill="currentColor"><path d="${expenseProps.arrowSvgPath}"/></svg>
                <span>${expenseProps.formattedPct} vs. anterior</span>
              </div>
            </div>
          </div>

          <!-- Barra de Consumo das Entradas -->
          <div class="fiflow-consumption-box">
            <div class="fiflow-consumption-top">
              <span class="fiflow-consumption-label">Consumo das Entradas pelas Saídas</span>
              <span class="fiflow-consumption-pct ${isOverLimit ? 'is-over' : 'is-good'}">${comprometidoLabel}%</span>
            </div>
            <div class="fiflow-threshold-track">
              ${isOverLimit ? `
                <div class="fiflow-threshold-fill-covered" style="width: ${limitMarkerPercent.toFixed(2)}%;"></div>
                <div class="fiflow-threshold-fill-deficit" style="width: ${Math.max(0, 100 - limitMarkerPercent).toFixed(2)}%;"></div>
              ` : `
                <div class="fiflow-threshold-fill-safe" style="width: ${Math.min(100, consumoPercentual).toFixed(2)}%;"></div>
              `}
            </div>
            <div class="fiflow-consumption-scale">
              <span>${sobra >= 0 ? 'Sobra livre' : 'Déficit'}: <strong>${sobra >= 0 ? '+' : ''}${formatBRL(sobra)}</strong></span>
              <span class="fiflow-consumption-limit"><span class="fiflow-limit-dot"></span>Limite (100%)</span>
            </div>
          </div>

          <!-- Composição das Saídas (Fixa em até 5 linhas) -->
          <div class="flex flex-1 flex-col justify-center">
            <div class="fiflow-comp-header">
              <h4 class="fiflow-comp-title">COMPOSIÇÃO DAS SAÍDAS</h4>
              <span class="fiflow-comp-hint">Principais categorias</span>
            </div>

            ${displayCats.length === 0 ? `
              <p class="py-4 text-center text-xs text-bgray-500">Nenhuma despesa registrada no período.</p>
            ` : `
              <div class="fiflow-comp-list">
                ${displayCats.map((c, idx) => {
                  const color = c.isRest ? '#64748B' : CAT_COLORS[idx % 4];
                  const sharePct = Math.round((c.value / sumCats) * 100);
                  const isActive = _effPinnedId === c.name;
                  return `
                    <button type="button" data-eff-cat="${escapeHtml(c.name)}" aria-expanded="${isActive ? 'true' : 'false'}" title="Ver lançamentos de ${escapeHtml(c.name)}" class="fiflow-cat-row ${isActive ? 'active' : ''}">
                      <span class="flex flex-1 items-center gap-2 min-w-0 pr-2">
                        <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background-color:${color};"></span>
                        <span class="fiflow-cat-name">${escapeHtml(c.name)}</span>
                      </span>
                      <span class="flex items-center gap-2 shrink-0">
                        <span class="fiflow-cat-amt">${formatBRL(c.value)}</span>
                        <span class="fiflow-cat-pct">${sharePct}%</span>
                        <span class="fiflow-cat-chevron" aria-hidden="true">${isActive ? '▴' : '▾'}</span>
                      </span>
                    </button>
                  `;
                }).join('')}
              </div>
              ${drillHtml}
            `}
          </div>
        </div>

        <div class="fiflow-chart-footnote">
          <span>Taxa de economia: <strong>${taxaEconomiaLabel}%</strong></span>
          <span>${cats.length} ${cats.length === 1 ? 'categoria' : 'categorias'} no período</span>
        </div>
      </div>
    `;

    container.querySelectorAll('[data-eff-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const catName = btn.getAttribute('data-eff-cat');
        _effPinnedId = (_effPinnedId === catName) ? null : catName;
        renderEfficiencyCard(analytics);
      });
    });

    global.FiFlowPrivacy?.applyMoneyMasks?.(container);
  }

  // Atualiza todos os gráficos Chart.js v3.8.0 com dados reais
  function hydrateCharts(analytics) {
    // 1. Renderiza novo gráfico de Fluxo de Caixa (Barras Empilhadas com Teto de Receita)
    renderCashflowStackedChart(analytics);

    // 2. Renderiza novo card de Eficiência Financeira (Rosca SVG + Barra de Consumo + Composição)
    renderEfficiencyCard(analytics);

    requestAnimationFrame(() => {
      if (_fiflowCashflowEChartInstance && !_fiflowCashflowEChartInstance.isDisposed()) {
        _fiflowCashflowEChartInstance.resize();
      }
    });

    if (!global.Chart || !global.Chart.instances) return;
    const instances = Object.values(global.Chart.instances);
    if (!instances.length) return;

    const s12 = analytics.chartSeries12;
    const isDark =
      document.documentElement.classList.contains('dark') || localStorage.theme === 'dark';

    const incomeSeries = s12.map((m) => m.income);
    const expenseSeries = s12.map((m) => m.expense);
    const netSeries = s12.map((m) => Math.max(0, m.net));
    const labels12 = s12.map((m) => m.shortLabel);
    const last6 = s12.slice(-6);
    const labels6 = last6.map((m) => m.shortLabel);

    for (const chart of instances) {
      const id = chart?.canvas?.id;
      if (!id) continue;

      if (id === 'totalEarn' || id === 'totalEarnBar') {
        const sliceLen = chart.data.labels?.length || 12;
        const series = sliceLen <= 6 ? last6 : s12;
        chart.data.labels = series.map((m) => m.shortLabel);
        chart.data.datasets[0].data = series.map((m) => m.income);
        // Ponto marcador no último valor para indicar o momento atual (Item 12)
        const count = series.length;
        chart.data.datasets[0].pointRadius = series.map((_, i) => (i === count - 1 ? 4 : 0));
        chart.data.datasets[0].pointHoverRadius = series.map((_, i) => (i === count - 1 ? 6 : 4));
        chart.data.datasets[0].pointBackgroundColor = '#22C55E';
        if (chart.data.datasets[1]) {
          chart.data.datasets[1].data = series.map((m) => m.income);
        }
        chart.update();
      } else if (id === 'totalSpending' || id === 'totalSpendingBar' || id === 'monthSpendingBar') {
        const sliceLen = chart.data.labels?.length || 12;
        const series = sliceLen <= 6 ? last6 : s12;
        chart.data.labels = series.map((m) => m.shortLabel);
        chart.data.datasets[0].data = series.map((m) => m.expense);
        // Ponto marcador no último valor com vermelho semântico unificado (Item 5 e Item 12)
        const count = series.length;
        chart.data.datasets[0].borderColor = '#EF4444';
        chart.data.datasets[0].pointBorderColor = '#EF4444';
        chart.data.datasets[0].pointRadius = series.map((_, i) => (i === count - 1 ? 4 : 0));
        chart.data.datasets[0].pointHoverRadius = series.map((_, i) => (i === count - 1 ? 6 : 4));
        chart.data.datasets[0].pointBackgroundColor = '#EF4444';
        if (chart.data.datasets[1]) {
          chart.data.datasets[1].data = series.map((m) => m.expense);
        }
        chart.update();
      } else if (id === 'totalGoal' || id === 'totalGoalBar') {
        const sliceLen = chart.data.labels?.length || 12;
        const series = sliceLen <= 6 ? last6 : s12;
        chart.data.labels = series.map((m) => m.shortLabel);
        chart.data.datasets[0].data = series.map((m) => Math.max(0, m.net));
        // Ponto marcador no último valor para indicar o momento atual (Item 12)
        const count = series.length;
        chart.data.datasets[0].pointRadius = series.map((_, i) => (i === count - 1 ? 4 : 0));
        chart.data.datasets[0].pointHoverRadius = series.map((_, i) => (i === count - 1 ? 6 : 4));
        chart.data.datasets[0].pointBackgroundColor = '#22C55E';
        if (chart.data.datasets[1]) {
          chart.data.datasets[1].data = series.map((m) => Math.max(0, m.net));
        }
        chart.update();
      } else if (id === 'overAllBalance' || id === 'revenueFlowLine') {
        chart.data.labels = labels12;
        if (chart.data.datasets[0]) {
          chart.data.datasets[0].label = 'Receitas';
          chart.data.datasets[0].data = incomeSeries;
        }
        if (chart.data.datasets[1]) {
          chart.data.datasets[1].label = 'Despesas';
          chart.data.datasets[1].data = expenseSeries;
        }
        if (chart.options?.scales?.y?.ticks) {
          chart.options.scales.y.ticks.callback = (v) => {
            if (isPrivacyHidden()) return MASKED_BRL_AXIS;
            if (Math.abs(v) >= 1000) return `R$ ${(v / 1000).toFixed(0)}k`;
            return `R$ ${v}`;
          };
        }
        if (chart.options?.plugins?.tooltip) {
          chart.options.plugins.tooltip.callbacks = {
            label: (ctx) => `${ctx.dataset.label}: ${formatBRL(ctx.parsed.y)}`
          };
        }
        chart.update();
      } else if (id === 'pie_chart') {
        let cats = analytics.categoriesSorted;
        if ((!cats || cats.length === 0) && analytics.incomeCategoriesSorted && analytics.incomeCategoriesSorted.length > 0) {
          cats = analytics.incomeCategoriesSorted;
        }

        const totalVal = cats && cats.length ? cats.reduce((s, c) => s + c.value, 0) : 0;
        const pieLabels = [];
        const pieData = [];

        if (totalVal > 0 && cats.length > 0) {
          if (cats.length === 1) {
            pieLabels.push(cats[0].name);
            pieData.push(100);
          } else {
            const top3 = cats.slice(0, 3);
            const top3Sum = top3.reduce((s, c) => s + c.value, 0);
            const othersVal = Math.max(0, totalVal - top3Sum);

            top3.forEach((c) => {
              pieLabels.push(c.name);
              pieData.push(Math.max(1, Math.round((c.value / totalVal) * 100)));
            });
            if (othersVal > 0) {
              pieLabels.push('Outros');
              const currentSum = pieData.reduce((a, b) => a + b, 0);
              pieData.push(Math.max(1, 100 - currentSum));
            }
          }
        } else {
          pieLabels.push('Sem dados');
          pieData.push(100);
        }

        const dotColors = ['#22C55E', '#F8CC4B', '#1A202C', '#CBD5E1'];
        chart.data.labels = pieLabels;
        chart.data.datasets[0].label = 'Categorias (%)';
        chart.data.datasets[0].data = pieData;
        chart.data.datasets[0].backgroundColor = dotColors.slice(0, pieLabels.length);
        chart.data.datasets[0].borderColor = pieLabels.map(() => (isDark ? '#1A202C' : '#ffffff'));
        chart.update();

        // Atualiza legenda de categorias logo abaixo do gráfico #pie_chart
        const statusBox = chart.canvas.closest('.rounded-lg, .rounded-xl')?.querySelector('.status');
        if (statusBox) {
          const rows = statusBox.querySelectorAll('.flex.items-center.justify-between');
          rows.forEach((row, idx) => {
            if (idx < pieLabels.length && totalVal > 0) {
              row.style.display = 'flex';
              const labelSpan = row.querySelector('.flex.items-center.space-x-3 span');
              const valP = row.querySelector('p');
              if (labelSpan) labelSpan.textContent = pieLabels[idx];
              if (valP) valP.textContent = `${pieData[idx]}%`;
            } else {
              row.style.display = 'none';
            }
          });
        }
      }
    }
  }

  function updateCardKPI(cardEl, rawAmount, deltaPct, periodLabel, isExpense = false) {
    if (!cardEl) return;
    const valEl = cardEl.querySelector('p.text-3xl, h2.text-3xl');
    if (!valEl) return;
    if (valEl) {
      valEl.setAttribute('title', isPrivacyHidden() ? 'Valor oculto' : formatBRLRaw(rawAmount));
      const integerFormatted = formatBRLInteger(rawAmount);
      const spanChild = valEl.querySelector('span');
      if (spanChild) {
        valEl.innerHTML = `${integerFormatted} ${spanChild.outerHTML}`;
      } else {
        valEl.textContent = integerFormatted;
      }
    }

    const { isUp, isGood, colorClass, hexColor, formattedPct, arrowSvgPath } = getMetricSemanticProps(deltaPct, isExpense);

    cardEl.querySelectorAll('span').forEach((sp) => {
      const text = sp.textContent.trim();
      if (sp.hasAttribute('data-fiflow-kpi-delta') || text === '0,0%' || text === '0%' || /^[+-]?\d+([.,]\d+)?%$/.test(text)) {
        sp.textContent = formattedPct;
        sp.classList.remove('text-success-300', 'text-error-300', 'text-warning-300');
        sp.classList.add(colorClass);
      } else if (
        periodLabel &&
        (text.includes('última semana') ||
          text.includes('último período') ||
          text.includes('vs.') ||
          text.includes('saldo acumulado'))
      ) {
        sp.textContent = periodLabel;
      }
    });

    // Atualiza o SVG da seta de variação com traçado semântico perfeito (Item 2)
    const svg = cardEl.querySelector('svg');
    if (svg) {
      svg.setAttribute('viewBox', '0 0 16 16');
      svg.style.transform = 'none';
      svg.innerHTML = `<path d="${arrowSvgPath}" fill="${hexColor}" />`;
    }
  }

  let _walletActiveSlideIdx = 0;
  const WALLET_ACCOUNTS_COLLAPSED_KEY = 'fiflow_wallet_accounts_collapsed';
  let _walletAlignObserverBound = false;

  function isWalletAccountsCollapsed() {
    try {
      const saved = localStorage.getItem(WALLET_ACCOUNTS_COLLAPSED_KEY);
      if (saved === 'true') return true;
      if (saved === 'false') return false;
    } catch { }
    return currentPageName() === 'index.html';
  }

  function syncWalletBaseAlignment() {
    const walletBox = document.querySelector('[data-fiflow-wallet-align="kpi"]');
    const aiCard = document.querySelector('[data-fiflow-ai-align="charts"]');

    if (walletBox) {
      walletBox.style.minHeight = '';
    }
    if (aiCard && !aiCard.classList.contains('fiflow-ai-card--expanded')) {
      aiCard.style.height = '';
    }
  }

  function bindWalletBaseAlignment() {
    syncWalletBaseAlignment();
    setTimeout(syncWalletBaseAlignment, 120);
    if (_walletAlignObserverBound) return;
    _walletAlignObserverBound = true;

    window.addEventListener('resize', () => {
      syncWalletBaseAlignment();
    });
    window.addEventListener('fiflow:layout-changed', () => {
      requestAnimationFrame(syncWalletBaseAlignment);
    });
    window.addEventListener('fiflow:store-updated', () => {
      requestAnimationFrame(syncWalletBaseAlignment);
    });

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => syncWalletBaseAlignment());
      const topAnchor = document.querySelector('[data-fiflow-top-anchor="true"]');
      const radarBox = document.getElementById('fiflow-proactive-radar');
      const kpiRow = document.querySelector('[data-fiflow-kpi-row="true"]');
      const chartsRow = document.querySelector('[data-fiflow-charts-row="true"]');
      if (topAnchor) ro.observe(topAnchor);
      if (radarBox) ro.observe(radarBox);
      if (kpiRow) ro.observe(kpiRow);
      if (chartsRow) ro.observe(chartsRow);
    }
  }

  function formatAccountDisplayNumber(acc, isCredit) {
    if (isCredit) {
      const candidates = [acc.lastDigits, acc.ofxAcctId, acc.accountNumber, acc.number];
      let last4 = '';
      for (const raw of candidates) {
        const digits = String(raw || '').replace(/\D/g, '');
        if (digits.length >= 4) {
          last4 = digits.slice(-4);
          break;
        }
      }
      if (!last4) {
        const idDigits = String(acc.id || '').replace(/\D/g, '');
        last4 = idDigits.length >= 4 ? idDigits.slice(-4) : '••••';
      }
      return `•••• •••• •••• ${escapeHtml(last4)}`;
    }

    const formatCcNumber = (rawCc, compe) => {
      const cleanRaw = String(rawCc || '').trim();
      if (!cleanRaw) return '';
      if (cleanRaw.includes('-')) {
        const [mainPart, dv] = cleanRaw.split('-');
        const trimmed = mainPart.replace(/^0+/, '') || '0';
        const finalMain = compe === '033' && trimmed.length < 8 ? trimmed.padStart(8, '0') : trimmed;
        return `${finalMain}-${dv}`;
      }
      const trimmed = cleanRaw.replace(/^0+/, '') || '0';
      return compe === '033' && trimmed.length < 8 ? trimmed.padStart(8, '0') : trimmed;
    };

    const agencyStr = String(acc.agency || '').trim();
    if (agencyStr.includes('/')) {
      const parts = agencyStr.split('/').map((p) => p.trim()).filter(Boolean);
      if (parts.length >= 3) {
        const compe = parts[0];
        const ag = parts[1].replace(/^0+(?=\d{4})/, '') || parts[1];
        const cc = formatCcNumber(parts[2], compe);
        return `Ag ${escapeHtml(ag)} • Cc ${escapeHtml(cc)}`;
      }
      if (parts.length === 2) {
        return `Ag ${escapeHtml(parts[0])} • Cc ${escapeHtml(formatCcNumber(parts[1], ''))}`;
      }
    }

    const rawCc = String(acc.accountNumber || acc.number || '').trim();
    if (rawCc) {
      const isSantander = String(acc.bank || acc.name || '').toLowerCase().includes('santander');
      const cleanCc = formatCcNumber(rawCc, isSantander ? '033' : '');
      return agencyStr ? `Ag ${escapeHtml(agencyStr)} • Cc ${escapeHtml(cleanCc)}` : `Cc ${escapeHtml(cleanCc)}`;
    }
    return 'Open Finance';
  }

  function resolveOfficialCardModel(acc) {
    const isCredit = acc.type === 'credit';
    const rawName = String(acc.name || '').toLowerCase();
    const rawBank = String(acc.bank || acc.institution || acc.bankLabel || '').toLowerCase();
    const combined = `${rawBank} ${rawName}`
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');

    let network = 'mastercard';
    if (combined.includes('visa')) network = 'visa';
    else if (combined.includes('elo')) network = 'elo';
    else if (combined.includes('amex') || combined.includes('american express')) network = 'amex';

    // Santander (Elite Prata Metálico, Black/Unlimited, Conta Corrente Vermelha)
    if (combined.includes('santander')) {
      if (combined.includes('elite')) {
        return {
          themeClass: 'fiflow-card--santander-elite fiflow-card--light-surface',
          isLightSurface: true,
          brandKey: 'santander-wordmark',
          logoColor: '#EC0000',
          hasWordmarkLogo: true,
          brandLabel: 'Santander',
          productTag: 'ELITE',
          subtitle: 'Santander Elite Mastercard',
          network,
          tierLabel: network === 'visa' ? 'signature' : 'platinum',
          chipStyle: 'silver'
        };
      }
      if (combined.includes('unlimited') || combined.includes('black') || combined.includes('unique')) {
        return {
          themeClass: 'fiflow-card--santander-black',
          isLightSurface: false,
          brandKey: 'santander-wordmark',
          logoColor: '#FFFFFF',
          hasWordmarkLogo: true,
          brandLabel: 'Santander',
          productTag: combined.includes('unlimited') ? 'UNLIMITED' : 'UNIQUE',
          subtitle: acc.name || 'Santander Black',
          network,
          tierLabel: network === 'visa' ? 'infinite' : 'black',
          chipStyle: 'graphite'
        };
      }
      return {
        themeClass: 'fiflow-card--santander-pf',
        isLightSurface: false,
        brandKey: 'santander-wordmark',
        logoColor: '#FFFFFF',
        hasWordmarkLogo: true,
        brandLabel: 'Santander',
        productTag: isCredit ? 'CRÉDITO' : 'CONTA CORRENTE',
        subtitle: isCredit ? (acc.name || 'Santander Crédito') : 'Banco 033 • Pessoa Física',
        network: isCredit ? network : 'none',
        tierLabel: isCredit ? 'mastercard' : '',
        bankBadge: 'Pix • 033',
        chipStyle: 'gold'
      };
    }

    // PicPay (PicPay Card Black / Epic / Conta Digital)
    if (combined.includes('picpay') || combined.includes('pic pay')) {
      if (combined.includes('black') || combined.includes('epic')) {
        return {
          themeClass: 'fiflow-card--picpay-black',
          isLightSurface: false,
          brandKey: 'picpay-wordmark',
          logoColor: '#21C25E',
          hasWordmarkLogo: true,
          brandLabel: 'PicPay',
          productTag: combined.includes('epic') ? 'EPIC BLACK' : 'BLACK',
          subtitle: 'PicPay Card Mastercard Black',
          network: 'mastercard',
          tierLabel: 'black',
          chipStyle: 'graphite'
        };
      }
      return {
        themeClass: 'fiflow-card--picpay-account',
        isLightSurface: false,
        brandKey: 'picpay-wordmark',
        logoColor: '#FFFFFF',
        hasWordmarkLogo: true,
        brandLabel: 'PicPay',
        productTag: isCredit ? 'CARD' : 'CONTA DIGITAL',
        subtitle: isCredit ? (acc.name || 'PicPay Card') : 'Banco 380 • Conta Digital',
        network: 'mastercard',
        tierLabel: isCredit ? 'mastercard' : 'débito',
        chipStyle: 'silver'
      };
    }

    // Banco Inter (Black / Orange Crédito / Conta)
    if (combined.includes('inter')) {
      if (combined.includes('black')) {
        return {
          themeClass: 'fiflow-card--inter-black',
          isLightSurface: false,
          brandKey: 'inter-wordmark',
          logoColor: '#FFFFFF',
          hasWordmarkLogo: true,
          brandLabel: 'inter',
          productTag: 'BLACK',
          subtitle: 'Banco Inter • Black',
          network: 'mastercard',
          tierLabel: 'black',
          chipStyle: 'graphite'
        };
      }
      return {
        themeClass: 'fiflow-card--inter-orange',
        isLightSurface: false,
        brandKey: 'inter-wordmark',
        logoColor: '#FFFFFF',
        hasWordmarkLogo: true,
        brandLabel: 'inter',
        productTag: isCredit ? 'CRÉDITO' : 'CONTA DIGITAL',
        subtitle: isCredit ? 'Banco Inter • Crédito' : 'Banco 077 • Conta Digital',
        network: 'mastercard',
        tierLabel: isCredit ? 'mastercard' : 'débito',
        chipStyle: 'silver'
      };
    }

    // Nubank (Ultravioleta / Roxo clássico)
    if (combined.includes('nubank') || combined.includes('nu pagamentos') || combined.includes('roxinho')) {
      const isUv = combined.includes('ultravioleta') || combined.includes('black');
      return {
        themeClass: isUv ? 'fiflow-card--nubank-uv' : 'fiflow-card--nubank',
        isLightSurface: false,
        brandKey: 'nubank',
        logoColor: '#FFFFFF',
        hasWordmarkLogo: false,
        brandLabel: 'Nubank',
        productTag: isUv ? 'ULTRAVIOLETA' : (isCredit ? 'CRÉDITO' : 'CONTA'),
        subtitle: acc.name || 'Nubank',
        network: 'mastercard',
        tierLabel: isUv ? 'black' : (isCredit ? 'gold' : 'débito'),
        chipStyle: isUv ? 'graphite' : 'silver'
      };
    }

    // Itaú (Personnalité / Uniclass / Itaú)
    if (combined.includes('itau')) {
      const isPers = combined.includes('personnalit') || combined.includes('black') || combined.includes('infinite');
      return {
        themeClass: isPers ? 'fiflow-card--itau-personnalite' : 'fiflow-card--itau',
        isLightSurface: false,
        brandKey: 'itau',
        logoColor: '#FFFFFF',
        hasWordmarkLogo: false,
        brandLabel: isPers ? 'Personnalité' : 'Itaú',
        productTag: isPers ? 'BLACK' : (isCredit ? 'CRÉDITO' : 'CONTA'),
        subtitle: acc.name || 'Itaú',
        network: isCredit ? network : 'none',
        tierLabel: isPers ? (network === 'visa' ? 'infinite' : 'black') : (isCredit ? 'platinum' : ''),
        bankBadge: 'Banco 341 • Pix',
        chipStyle: 'gold'
      };
    }

    // Bradesco
    if (combined.includes('bradesco')) {
      return {
        themeClass: 'fiflow-card--bradesco',
        isLightSurface: false,
        brandKey: 'bradesco',
        logoColor: '#FFFFFF',
        hasWordmarkLogo: false,
        brandLabel: 'Bradesco',
        productTag: isCredit ? 'CRÉDITO' : 'CONTA',
        subtitle: acc.name || 'Bradesco',
        network: isCredit ? network : 'none',
        tierLabel: isCredit ? 'platinum' : '',
        bankBadge: 'Banco 237 • Pix',
        chipStyle: 'gold'
      };
    }

    // Banco do Brasil
    if (combined.includes('banco do brasil') || combined.includes('ourocard')) {
      return {
        themeClass: 'fiflow-card--bb',
        isLightSurface: false,
        brandKey: 'bb',
        logoColor: '#FFFFFF',
        hasWordmarkLogo: false,
        brandLabel: 'Banco do Brasil',
        productTag: isCredit ? 'OUROCARD' : 'CONTA',
        subtitle: acc.name || 'Banco do Brasil',
        network: isCredit ? network : 'none',
        tierLabel: isCredit ? 'platinum' : '',
        bankBadge: 'Banco 001 • Pix',
        chipStyle: 'gold'
      };
    }

    // BTG Pactual / XP / C6 / Caixa
    if (combined.includes('btg')) {
      return {
        themeClass: 'fiflow-card--btg',
        isLightSurface: false,
        brandKey: 'btg',
        logoColor: '#FFFFFF',
        hasWordmarkLogo: false,
        brandLabel: 'BTG Pactual',
        productTag: isCredit ? 'BLACK' : 'CONTA',
        subtitle: acc.name || 'BTG Pactual',
        network: isCredit ? 'mastercard' : 'none',
        tierLabel: isCredit ? 'black' : '',
        bankBadge: 'Banco 208 • Pix',
        chipStyle: 'graphite'
      };
    }
    if (combined.includes('xp')) {
      return {
        themeClass: 'fiflow-card--xp',
        isLightSurface: false,
        brandKey: 'xp',
        logoColor: '#FFFFFF',
        hasWordmarkLogo: false,
        brandLabel: 'XP',
        productTag: isCredit ? 'VISA INFINITE' : 'CONTA',
        subtitle: acc.name || 'XP',
        network: isCredit ? 'visa' : 'none',
        tierLabel: isCredit ? 'infinite' : '',
        bankBadge: 'XP • Open Finance',
        chipStyle: 'graphite'
      };
    }
    if (combined.includes('c6')) {
      return {
        themeClass: 'fiflow-card--c6',
        isLightSurface: false,
        brandKey: 'c6',
        logoColor: '#FFFFFF',
        hasWordmarkLogo: false,
        brandLabel: 'C6 Bank',
        productTag: combined.includes('carbon') ? 'CARBON' : (isCredit ? 'CRÉDITO' : 'CONTA'),
        subtitle: acc.name || 'C6 Bank',
        network: 'mastercard',
        tierLabel: combined.includes('carbon') ? 'black' : (isCredit ? 'platinum' : 'débito'),
        chipStyle: 'silver'
      };
    }
    if (combined.includes('caixa')) {
      return {
        themeClass: 'fiflow-card--caixa',
        isLightSurface: false,
        brandKey: 'caixa',
        logoColor: '#FFFFFF',
        hasWordmarkLogo: false,
        brandLabel: 'CAIXA',
        productTag: isCredit ? 'CRÉDITO' : 'CONTA',
        subtitle: acc.name || 'CAIXA',
        network: isCredit ? network : 'none',
        tierLabel: isCredit ? 'platinum' : '',
        bankBadge: 'Banco 104 • Pix',
        chipStyle: 'gold'
      };
    }

    return {
      themeClass: isCredit ? 'fiflow-card--default-credit' : 'fiflow-card--default-bank',
      isLightSurface: false,
      brandKey: 'default',
      logoColor: '#FFFFFF',
      hasWordmarkLogo: false,
      brandLabel: acc.bankLabel || 'Instituição',
      productTag: isCredit ? 'CRÉDITO' : 'CONTA',
      subtitle: acc.name || acc.bankLabel || 'Open Finance',
      network: isCredit ? network : 'none',
      tierLabel: isCredit ? 'mastercard' : '',
      bankBadge: 'Open Finance',
      chipStyle: 'silver'
    };
  }

  function getBankBrandLogoSvg(brandKey, logoColor = '#FFFFFF') {
    const fill = escapeHtml(logoColor || '#FFFFFF');
    switch (brandKey) {
      case 'santander-wordmark':
        return `
          <svg height="19" viewBox="0 0 238.2 41.5" fill="none" aria-label="Santander">
            <g transform="translate(0,-0.4)">
              <path fill="${fill}" d="M 31.5,19.5 C 31.4,18 31,16.5 30.2,15.2 L 23.4,3.3 C 22.9,2.4 22.5,1.4 22.3,0.4 L 22,0.9 c -1.7,2.9 -1.7,6.6 0,9.5 l 5.5,9.5 c 1.7,2.9 1.7,6.6 0,9.5 l -0.3,0.5 c -0.2,-1 -0.6,-2 -1.1,-2.9 l -5,-8.7 -3.2,-5.6 C 17.4,11.8 17,10.8 16.8,9.8 l -0.3,0.5 c -1.7,2.9 -1.7,6.5 0,9.5 v 0 l 5.5,9.5 c 1.7,2.9 1.7,6.6 0,9.5 l -0.3,0.5 c -0.2,-1 -0.6,-2 -1.1,-2.9 L 13.7,24.5 C 12.8,22.9 12.4,21.1 12.4,19.3 5.1,21.2 0,25.3 0,30 0,36.6 9.8,41.9 21.9,41.9 34,41.9 43.8,36.6 43.8,30 43.9,25.5 38.9,21.4 31.5,19.5 Z m 20.7,20.3 c 0.1,-1.7 0.3,-2.8 0.8,-4.2 2.3,1.1 5.3,1.6 7.5,1.6 3.8,0 6,-1.2 6,-3.7 0,-2.4 -1.6,-3.5 -5.4,-5.2 L 59,27.5 c -3.9,-1.7 -6.5,-3.9 -6.5,-8.2 0,-4.7 3.3,-7.7 9.9,-7.7 2.7,0 5.2,0.4 7.5,1.2 -0.1,1.6 -0.4,2.9 -0.8,4.1 -2.2,-0.8 -4.9,-1.2 -6.8,-1.2 -3.6,0 -5.2,1.4 -5.2,3.6 0,2.1 1.6,3.4 4.5,4.6 l 2.2,0.9 c 5.2,2.2 7.4,4.6 7.4,8.6 0,4.7 -3.6,8 -10.6,8 -3.3,0 -6.1,-0.5 -8.4,-1.6 z M 93.3,20.1 v 20.6 h -4.2 l -0.2,-2.5 c -1.2,1.8 -2.9,3 -5.8,3 -5.4,0 -9.1,-4 -9.1,-10.9 0,-7.2 3.9,-11.4 11.5,-11.4 3,0.1 5.5,0.4 7.8,1.2 z M 88.8,36 V 23.1 c -0.9,-0.2 -2,-0.2 -3.3,-0.2 -4.7,0 -6.9,2.9 -6.9,7.5 0,4.2 1.7,7.2 5.7,7.2 1.9,-0.1 3.3,-0.7 4.5,-1.6 z m 27.7,-9.1 V 40.7 H 112 v -13 c 0,-3.3 -1.1,-4.8 -5.6,-4.8 -1.1,0 -2.3,0.1 -3.6,0.3 V 40.7 H 98.3 V 20.1 c 2.9,-0.7 6.1,-1.2 8.2,-1.2 7.6,0.1 10,3 10,8 z m 12.6,10.5 c 1.3,0 2.6,-0.2 3.5,-0.6 -0.1,1.2 -0.3,2.6 -0.5,3.8 -1.2,0.5 -2.6,0.7 -3.8,0.7 -4.4,0 -7.2,-2 -7.2,-7 V 12.6 c 1.4,-0.5 3.1,-0.7 4.5,-0.7 v 7.8 h 7.2 c -0.1,1.4 -0.2,2.7 -0.4,3.9 h -6.8 v 10.1 c 0,2.6 1.3,3.7 3.5,3.7 z m 24.3,-17.3 v 20.6 h -4.2 L 149,38.2 c -1.2,1.8 -2.9,3 -5.8,3 -5.4,0 -9.1,-4 -9.1,-10.9 0,-7.2 3.9,-11.4 11.5,-11.4 3,0.1 5.4,0.4 7.8,1.2 z M 148.8,36 V 23.1 c -0.9,-0.2 -2,-0.2 -3.3,-0.2 -4.7,0 -6.9,2.9 -6.9,7.5 0,4.2 1.7,7.2 5.7,7.2 1.9,-0.1 3.4,-0.7 4.5,-1.6 z m 27.8,-9.1 V 40.7 H 172 v -13 c 0,-3.3 -1.1,-4.8 -5.6,-4.8 -1.1,0 -2.3,0.1 -3.6,0.3 v 17.5 h -4.5 V 20.1 c 2.9,-0.7 6.1,-1.2 8.2,-1.2 7.6,0.1 10.1,3 10.1,8 z m 22.9,-15 v 28.8 h -4.2 l -0.2,-2.6 c -1.2,1.9 -2.9,3.1 -5.9,3.1 -5.4,0 -9.1,-4 -9.1,-10.9 0,-7.2 3.9,-11.4 11.5,-11.4 1.2,0 2.3,0.1 3.4,0.3 v -6.8 c 1.4,-0.4 3,-0.5 4.5,-0.5 z M 195,36 V 23.3 c -1.2,-0.2 -2.4,-0.4 -3.6,-0.4 -4.5,0 -6.6,2.8 -6.6,7.5 0,4.2 1.7,7.2 5.7,7.2 1.8,-0.1 3.3,-0.7 4.5,-1.6 z m 27.3,-4.1 h -14.5 c 0.6,3.7 2.7,5.4 6.8,5.4 2.5,0 5,-0.5 7.2,-1.6 -0.2,1.2 -0.4,2.8 -0.7,4.1 -2.1,0.9 -4.2,1.3 -6.7,1.3 -7.6,0 -11.2,-4.2 -11.2,-11.2 0,-6.1 2.8,-11 10,-11 6.5,0 9.3,4.2 9.3,9.4 0,1.4 0,2.4 -0.2,3.6 z M 207.8,28.1 H 218 c 0,-3.4 -1.8,-5.4 -4.9,-5.4 -3.3,0.1 -5,1.9 -5.3,5.4 z m 30.4,-8.9 c 0,1.4 -0.2,3 -0.4,3.9 -1.1,-0.1 -2.1,-0.2 -3.4,-0.2 -1.1,0 -2.2,0.1 -3.3,0.2 v 17.6 h -4.5 V 20.1 c 1.9,-0.7 5.2,-1.2 7.7,-1.2 1.3,0.1 2.9,0.1 3.9,0.3 z"/>
            </g>
          </svg>`;
      case 'picpay-wordmark':
        return `
          <svg height="22" viewBox="0 0 500 163" fill="none" aria-label="PicPay">
            <path fill="${fill}" d="m102.82 131.51h23.386v-68.708h-23.386zm31.45-115.46h-15.725v15.856h15.725zm-88.307 7.7246h-22.579v19.921h20.967c13.306 0 20.967 6.5049 20.967 18.702 0 12.197-7.6607 19.108-20.967 19.108h-20.967v-37.403h-23.389v87.41h23.389v-30.085h22.175c27.019 0 42.744-14.636 42.744-39.843 0-23.58-15.324-37.81-42.34-37.81zm104.03-23.58h-47.175v47.567h47.175zm-7.6607 39.436h-31.45v-31.712h31.45zm137.1-15.856h-21.373v19.921h20.162c13.306 0 20.97 6.5049 20.97 18.702 0 12.197-7.6636 19.108-20.967 19.108h-20.162v-37.403h-23.389v87.41h23.389v-30.085h21.37c27.016 0 42.741-14.636 42.741-39.843 0-23.58-15.725-37.81-42.741-37.81zm196.37 25.207-20.162 51.226-20.159-51.226h-24.193l32.258 82.531-12.502 31.305h24.597l44.356-113.84zm-104.84-0.40656c-14.11 0-24.998 3.2525-37.096 9.3508l7.2571 16.262c8.468-4.8787 16.936-7.318 24.597-7.318 11.291 0 16.936 4.8787 16.936 13.823v1.6262h-22.581c-20.159 0-31.047 9.3508-31.047 24.8 0 15.043 10.483 25.613 28.224 25.613 11.291 0 19.355-4.0656 25.808-10.977v8.9443h22.985v-53.666c-0.80731-17.482-13.309-28.459-35.083-28.459zm13.71 55.292c-2.419 6.9115-9.2724 12.603-18.951 12.603-8.0644 0-12.902-4.0656-12.902-10.571 0-6.5049 4.4344-9.3508 13.306-9.3508h18.548zm-198.79 9.7574c-11.291 0-19.355-8.9443-19.355-22.361 0-13.01 8.0644-21.954 19.355-21.954 8.0644 0 14.113 3.2525 18.548 8.9443l15.728-11.384c-7.26-10.977-19.759-17.482-35.487-17.482-24.597-0.40656-41.53 16.669-41.53 41.876 0 25.207 16.936 41.876 41.533 41.876 16.933 0 29.435-6.9115 36.288-18.295l-16.129-10.977c-4.0307 6.5049-10.483 9.7574-18.951 9.7574z"/>
          </svg>`;
      case 'inter-wordmark':
        return `
          <svg height="20" viewBox="55 184 402 143" fill="none" aria-label="Banco Inter">
            <path fill="${fill}" d="M243.737 299.079H266.58V323.666H247.596C227.615 323.666 215.353 316.757 215.353 291.423V236.524H201.784C199.419 236.524 198.174 233.66 199.792 231.918L239.068 187.351C240.749 185.546 243.799 186.728 243.799 189.218V211.937H266.456V236.524H243.799V299.079H243.737ZM162.321 210.132C148.69 210.132 138.481 217.975 133.502 230.299H132.568V211.875H105.492V323.666H133.938V237.022H152.922C161.201 237.022 164.251 238.765 164.251 247.603V323.666H192.696V242.063C192.634 219.593 181.866 210.132 162.321 210.132ZM56.3188 323.666H84.7645V211.875H56.3188V323.666ZM428.478 231.669H427.295V211.875H399.036V323.666H429.163V238.578H455.679V210.132H452.006C438.064 210.132 431.901 216.294 428.478 231.669ZM385.841 264.907V273.372H300.566C302.122 289.992 312.517 301.009 328.576 301.009C342.954 301.009 353.349 293.353 355.465 283.892H385.778C379.429 307.482 357.768 325.533 328.14 325.533C293.594 325.533 270.128 300.947 270.128 268.704C270.128 236.461 292.785 210.132 328.887 210.132C362.997 210.132 385.841 233.598 385.841 264.907ZM301.437 252.769H356.461C352.166 241.566 343.079 233.536 329.012 233.536C316.687 233.598 305.857 240.072 301.437 252.769Z"/>
          </svg>`;
      case 'nubank':
        return `
          <svg width="26" height="22" viewBox="0 0 26 22" fill="none" aria-hidden="true">
            <path d="M3.2 17.5V7.2C3.2 5.3 4.6 4 6.5 4C8.4 4 9.7 5.3 9.7 7.2V17.5" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round"/>
            <path d="M16.3 4.5V14.8C16.3 16.7 17.6 18 19.5 18C21.4 18 22.8 16.7 22.8 14.8V4.5" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round"/>
          </svg>`;
      case 'itau':
        return `
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="2" y="2" width="20" height="20" rx="5" fill="#003399" stroke="rgba(255,255,255,0.35)" stroke-width="1"/>
            <rect x="10.8" y="6.2" width="2.4" height="2.2" rx="0.6" fill="#FFEC00"/>
            <rect x="10.8" y="9.8" width="2.4" height="8" rx="0.8" fill="#FFEC00"/>
          </svg>`;
      case 'bradesco':
        return `
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M5 17.5C6.5 11.2 10.6 7 16.8 6.2C13.7 8.4 11.8 12.2 11.2 17.5H5Z" fill="#FFFFFF"/>
            <circle cx="16.5" cy="14.5" r="2.3" fill="#FFFFFF"/>
          </svg>`;
      case 'bb':
        return `
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="2" y="2" width="20" height="20" rx="5" fill="#F7D117"/>
            <path d="M7.5 16.5L16.5 7.5M12 7.5L16.5 12M7.5 12L12 16.5" stroke="#0038A8" stroke-width="2.2" stroke-linecap="round"/>
          </svg>`;
      default:
        return `
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="2" y="5" width="20" height="14" rx="3" stroke="#FFFFFF" stroke-width="1.8"/>
            <path d="M2 10H22" stroke="#FFFFFF" stroke-width="1.8"/>
          </svg>`;
    }
  }

  function getEmvChipSvg(chipStyle) {
    const palette = chipStyle === 'gold'
      ? { bg1: '#F7DF8D', bg2: '#CFA03D', stroke: '#926B1B' }
      : chipStyle === 'graphite'
        ? { bg1: '#A1A9B4', bg2: '#525B68', stroke: '#CBD5E1' }
        : { bg1: '#E5E7EB', bg2: '#9CA3AF', stroke: '#6B7280' };
    const gradId = `fiflowChip_${chipStyle || 'silver'}`;
    return `
      <svg width="36" height="26" viewBox="0 0 36 26" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="${gradId}" x1="0" y1="0" x2="36" y2="26" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="${palette.bg1}"/>
            <stop offset="100%" stop-color="${palette.bg2}"/>
          </linearGradient>
        </defs>
        <rect x="0.75" y="0.75" width="34.5" height="24.5" rx="5" fill="url(#${gradId})" stroke="${palette.stroke}" stroke-width="1"/>
        <path d="M0.75 9.5H12.5M0.75 16.5H12.5M23.5 9.5H35.25M23.5 16.5H35.25M12.5 0.75V25.25M23.5 0.75V25.25" stroke="${palette.stroke}" stroke-width="0.9" stroke-opacity="0.72"/>
        <rect x="12.5" y="7.5" width="11" height="11" rx="2" stroke="${palette.stroke}" stroke-width="0.9" stroke-opacity="0.72"/>
      </svg>`;
  }

  function getContactlessSvg() {
    return `
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M6.5 9.5C7.6 11 7.6 13 6.5 14.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
        <path d="M10 7.5C11.8 10 11.8 14 10 16.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
        <path d="M13.5 5.5C16.1 9.2 16.1 14.8 13.5 18.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
        <path d="M17 3.5C20.4 8.4 20.4 15.6 17 20.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
      </svg>`;
  }

  function getCardNetworkSvg(network, tierLabel, bankBadge) {
    if (network === 'none') {
      return `
        <span class="fiflow-card-bank-badge">
          ${escapeHtml(bankBadge || 'Open Finance')}
        </span>`;
    }

    let brandMark = '';
    if (network === 'visa') {
      brandMark = `
        <svg width="46" height="16" viewBox="0 0 46 16" fill="none" aria-hidden="true">
          <text x="45" y="13.5" text-anchor="end" fill="currentColor" font-family="Arial, sans-serif" font-weight="900" font-style="italic" font-size="14" letter-spacing="0.8">VISA</text>
        </svg>`;
    } else if (network === 'elo') {
      brandMark = `
        <svg width="44" height="18" viewBox="0 0 44 18" fill="none" aria-hidden="true">
          <circle cx="9" cy="9" r="5" stroke="#FFCB05" stroke-width="2.2"/>
          <circle cx="19" cy="9" r="5" stroke="#00A4E0" stroke-width="2.2"/>
          <circle cx="29" cy="9" r="5" stroke="#EF4123" stroke-width="2.2"/>
        </svg>`;
    } else {
      brandMark = `
        <svg width="38" height="24" viewBox="0 0 999.2 618" fill="none" aria-hidden="true">
          <rect x="364" y="66.1" fill="#FF5A00" width="270.4" height="485.8"/>
          <path fill="#EB001B" d="M382,309c0-98.7,46.4-186.3,117.6-242.9C447.2,24.9,381.1,0,309,0C138.2,0,0,138.2,0,309s138.2,309,309,309c72.1,0,138.2-24.9,190.6-66.1C428.3,496.1,382,407.7,382,309z"/>
          <path fill="#F79E1B" d="M999.2,309c0,170.8-138.2,309-309,309c-72.1,0-138.2-24.9-190.6-66.1c72.1-56.7,117.6-144.2,117.6-242.9S570.8,122.7,499.6,66.1C551.9,24.9,618,0,690.1,0C861,0,999.2,139.1,999.2,309z"/>
        </svg>`;
    }
    return `
      <div class="fiflow-card-network">
        ${brandMark}
        ${tierLabel ? `<span class="fiflow-card-network-tier">${escapeHtml(tierLabel)}</span>` : ''}
      </div>`;
  }

  function syncActiveAccountHighlight(activeIdx) {
    _walletActiveSlideIdx = Number(activeIdx) || 0;
    const summary = document.getElementById('fiflow-wallet-accounts-summary');
    if (!summary) return;
    summary.querySelectorAll('.fiflow-wallet-account-item').forEach((btn, idx) => {
      if (idx === _walletActiveSlideIdx) {
        btn.classList.add('is-active');
      } else {
        btn.classList.remove('is-active');
      }
    });
  }

  function goToWalletCardSlide(idx) {
    const targetIdx = Math.max(0, Number(idx) || 0);
    _walletActiveSlideIdx = targetIdx;
    syncActiveAccountHighlight(targetIdx);
    document.querySelectorAll('.card-slider').forEach((sliderEl) => {
      if (window.$ && window.$(sliderEl).hasClass('slick-initialized')) {
        try {
          window.$(sliderEl).slick('slickGoTo', targetIdx);
        } catch { }
      }
    });
  }

  function hydrateKPIsAndSidebarWidgets(store, analytics, options = {}) {
    const { preserveSlider = false } = options;
    const hasPeriodSet = state.selectedPeriods && state.selectedPeriods.size > 0;
    const isPeriodFiltered = hasPeriodSet || (state.periodFilter && state.periodFilter !== 'all' && state.periodFilter !== 'multiple');
    const hasCatSet = state.selectedCategories && state.selectedCategories.size > 0;
    const hasOtherFilter = hasCatSet ||
      (state.categoryFilter && state.categoryFilter !== 'all' && state.categoryFilter !== 'multiple') ||
      (state.amountFilter && state.amountFilter !== 'all') ||
      (state.typeFilter && state.typeFilter !== 'all') ||
      Boolean(state.searchQuery);

    const displayIncome = analytics.displayIncome !== undefined ? analytics.displayIncome : analytics.lastMonthData.income;
    const displayExpense = analytics.displayExpense !== undefined ? analytics.displayExpense : analytics.lastMonthData.expense;
    const displaySavings = analytics.displaySavings !== undefined ? analytics.displaySavings : analytics.lastMonthData.net;

    const periodTag = (hasPeriodSet && state.selectedPeriods.size > 1) ? 'vs. período anterior' : 'vs. mês anterior';
    const getCornerBadgeText = (defaultText) => {
      if (hasPeriodSet) {
        if (state.selectedPeriods.size === 1) {
          const [y, m] = Array.from(state.selectedPeriods)[0].split('-');
          const idx = Math.max(0, Math.min(11, Number(m) - 1));
          return `${MONTH_FULL_PT[idx].slice(0, 3)} ${y}`;
        }
        return `${state.selectedPeriods.size} Meses`;
      }
      if (state.periodFilter && state.periodFilter !== 'all' && state.periodFilter !== 'multiple') {
        const [y, m] = state.periodFilter.split('-');
        const idx = Math.max(0, Math.min(11, Number(m) - 1));
        return `${MONTH_FULL_PT[idx].slice(0, 3)} ${y}`;
      }
      if (hasOtherFilter) return 'Filtro Ativo';
      return defaultText;
    };

    // 1. Cards de KPI principais (Receita, Despesa, Meta/Economia, Gasto Mensal)
    document.querySelectorAll('.rounded-lg.bg-white, .rounded-xl.bg-white').forEach((card) => {
      // Ignora containers dos gráficos grandes, barra de filtros e card do Copiloto IA
      if (
        card.id === 'fiflow-ai-chat-card' ||
        card.closest('#fiflow-ai-chat-card') ||
        card.closest('#fiflow-tx-summary-row') ||
        card.closest('#fiflow-wallet-kpi-row') ||
        card.closest('#fiflow-wallet-page-header') ||
        card.closest('#fiflow-bills-kpi-row') ||
        card.closest('#fiflow-budgets-kpi-row') ||
        card.querySelector('#fiflowCashflowChartContainer, #fiflowEfficiencyContainer, #filter-category-btn, #filter-type-btn, #fiflow-ai-messages')
      ) return;
      const txt = card.textContent || '';
      if (txt.includes('Receita') || txt.includes('Ganhos')) {
        updateCardKPI(card, displayIncome, analytics.incomeDeltaPct, periodTag, false);
        const badge = card.querySelector('.text-xs.font-semibold.px-2');
        if (badge) badge.textContent = getCornerBadgeText('Mês Vigente');
        const titleEl = card.querySelector('.kpi-card-title');
        if (titleEl) {
          titleEl.textContent = (hasPeriodSet && state.selectedPeriods.size > 1) ? 'Receita (Período)' : 'Receita do Mês';
        }
      } else if (txt.includes('Despesa') || txt.includes('Gastos Totais')) {
        updateCardKPI(card, displayExpense, analytics.expenseDeltaPct, periodTag, true);
        const badge = card.querySelector('.text-xs.font-semibold.px-2');
        if (badge) badge.textContent = getCornerBadgeText('Mês Vigente');
        const titleEl = card.querySelector('.kpi-card-title');
        if (titleEl) {
          titleEl.textContent = (hasPeriodSet && state.selectedPeriods.size > 1) ? 'Despesa (Período)' : 'Despesa do Mês';
        }
      } else if (
        txt.includes('Economia') ||
        txt.includes('Meta de Gastos') ||
        txt.includes('Metas') ||
        card.querySelector('#totalGoal') ||
        card.querySelector('#totalGoalBar')
      ) {
        updateCardKPI(card, displaySavings, analytics.netDeltaPct, periodTag, false);
        const badge = card.querySelector('.text-xs.font-semibold.px-2');
        if (badge) badge.textContent = getCornerBadgeText('Mês Vigente');
        const titleEl = card.querySelector('.kpi-card-title');
        if (titleEl) {
          titleEl.textContent = (hasPeriodSet && state.selectedPeriods.size > 1) ? 'Economia (Período)' : 'Economia do Mês';
        }
        let vaultEl = card.querySelector('#fiflow-ai-savings-vault') || document.getElementById('fiflow-ai-savings-vault');
        if (!vaultEl && card.querySelector('.counting')) {
          const container = card.querySelector('.counting');
          const row = document.createElement('div');
          row.className = 'mt-1.5 flex items-center gap-1.5 text-xs text-success-300 font-medium';
          row.innerHTML = `<span class="h-1.5 w-1.5 rounded-full bg-success-300"></span><span>Cofre FiFlow:</span> <span id="fiflow-ai-savings-vault" class="font-bold">R$ 0,00</span><span>/ano</span>`;
          container.appendChild(row);
          vaultEl = row.querySelector('#fiflow-ai-savings-vault');
        }
        if (vaultEl) {
          // Cofre exibe só economia confirmada explicitamente pelo usuário
          // (botão "Marcar como Cancelado / Economizado"), identificada pela
          // procedência gravada pelo servidor em resolution_details.
          // Registros antigos de savingsVault/savings_vault sem essa marca
          // (ex.: saldo fictício de R$ 670,80) e saldos de localStorage
          // (fiFlow_savings_vault, fiflow_confirmed_ai_savings_v1) não são
          // exibidos nem apagados: migração por filtro, segura e idempotente.
          const storeVaultSum = (Array.isArray(store?.savingsVault) ? store.savingsVault : [])
            .filter((item) => item?.status !== 'reverted'
              && (item?.resolution_details?.provenance === 'explicit_user_confirmation_v1'
                || item?.resolutionDetails?.provenance === 'explicit_user_confirmation_v1'))
            .reduce((acc, item) => acc + (Number(item?.annualized_amount ?? item?.annualizedAmount) || 0), 0);
          const val = storeVaultSum;
          vaultEl.textContent = formatBRL(val);

          // Hidratação remota de background via Supabase (savings_vault)
          if (!card.__vaultFetched) {
            card.__vaultFetched = true;
            fetch('/api/oaas?view=vault')
              .then(r => r.json())
              .then(d => {
                if (d?.totalAnnualized !== undefined) {
                  const finalVal = Math.max(val, Number(d.totalAnnualized) || 0);
                  vaultEl.textContent = formatBRL(finalVal);
                }
              }).catch(() => { });
          }
        }
      } else if (txt.includes('Gasto Mensal')) {
        updateCardKPI(card, displayExpense, analytics.expenseDeltaPct, periodTag, true);
      } else if (txt.includes('Eficiência Financeira') || (txt.includes('Eficiência') && card.querySelector('#pie_chart'))) {
        const ps = card.querySelectorAll('.counting p.text-lg.font-bold');
        if (ps[0]) ps[0].textContent = formatBRL(displayIncome);
        if (ps[1]) ps[1].textContent = formatBRL(displayExpense);
      } else if (txt.includes('Saldo Geral')) {
        const h3 = card.querySelector('h3');
        if (h3) h3.textContent = formatBRL(hasOtherFilter || isPeriodFiltered ? displaySavings : analytics.consolidatedBalance);
        card.querySelectorAll('span').forEach((sp) => {
          if (sp.textContent.trim() === '0%' || sp.textContent.trim() === '0,0%') {
            sp.textContent = `${analytics.efficiencyPct}%`;
          }
        });
      } else if (txt.includes('Saldo Total') && card.querySelector('h2')) {
        const h2 = card.querySelector('h2');
        if (h2) h2.innerHTML = `${formatBRL(hasOtherFilter || isPeriodFiltered ? displaySavings : analytics.consolidatedBalance)} <span class="text-base font-medium uppercase text-bgray-500">BRL</span>`;
        card.querySelectorAll('span').forEach((sp) => {
          if (sp.textContent.trim() === '0%' || sp.textContent.trim() === '0,0%') {
            sp.textContent = `${analytics.incomeDeltaPct >= 0 ? '+' : ''}${formatPercent(analytics.incomeDeltaPct)}`;
          }
        });
      }
    });

    // 2. Painel "Minha Carteira" & Seletor de Conta em Transferência Rápida
    const payFilter = document.getElementById('paymentFilter');
    const walletContainer = payFilter ? (payFilter.closest('.payment-select') || payFilter.parentElement) : null;
    if (walletContainer && analytics.accounts.length > 0) {
      const btn = walletContainer.querySelector('button[onclick*="paymentFilter"]');
      const selectedId = btn?.getAttribute('data-selected-account-id');
      const activeAcc = (selectedId && analytics.accountMap?.get(selectedId)) || analytics.accounts[0];
      if (btn && activeAcc) {
        const amtSpan = btn.querySelector('span.font-bold');
        const labelSpan = btn.querySelector('span.text-sm.font-medium');
        if (amtSpan) amtSpan.textContent = formatBRL(activeAcc.computedBalance);
        if (labelSpan) labelSpan.textContent = `${activeAcc.bankLabel}`;
      }
      const ul = payFilter.querySelector('ul');
      if (ul) {
        ul.innerHTML = analytics.accounts
          .map(
            (acc) => `
          <li data-account-id="${escapeHtml(acc.id)}"
              class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600 flex items-center justify-between gap-2">
            <span class="truncate">${escapeHtml(acc.bankLabel)} (${acc.type === 'credit' ? 'Cartão' : 'Conta'})</span>
            <span class="shrink-0 font-bold">${formatBRL(acc.computedBalance)}</span>
          </li>`
          )
          .join('');

        ul.querySelectorAll('li[data-account-id]').forEach((li) => {
          li.addEventListener('click', () => {
            const acc = analytics.accountMap.get(li.getAttribute('data-account-id'));
            if (acc && btn) {
              const amtSpan = btn.querySelector('span.font-bold');
              const labelSpan = btn.querySelector('span.text-sm.font-medium');
              if (amtSpan) amtSpan.textContent = formatBRL(acc.computedBalance);
              if (labelSpan) labelSpan.textContent = acc.bankLabel;
              btn.setAttribute('data-selected-account-id', acc.id);
            }
            if (typeof global.dateFilterAction === 'function') {
              global.dateFilterAction('#paymentFilter');
            }
          });
        });
      }
    }

    const selectorModel = analytics.model || store;
    const carouselAccounts = global.FiFlowSelectors?.selectWalletCarouselAccounts
      ? global.FiFlowSelectors.selectWalletCarouselAccounts(selectorModel).map((c) => ({
        ...c,
        computedBalance: c.tipo === 'cartao' ? (c.faturaAberta > 0 ? -c.faturaAberta : 0) : c.saldo
      }))
      : analytics.accounts;
    const countsSummary = global.FiFlowSelectors?.getContagemInstituicoes
      ? global.FiFlowSelectors.getContagemInstituicoes(selectorModel)
      : {
        conectadasOpenFinance: analytics.connections.length,
        manuais: 0,
        totalContas: analytics.accounts.length
      };

    // Popula dinamicamente os cards reais do Open Finance nos carrosséis .card-slider (cartões ordenados pela fatura mais próxima)
    document.querySelectorAll('.card-slider').forEach((sliderEl) => {
      const holderEl = sliderEl.closest('.fiflow-wallet-card-holder');
      const prevBtn = holderEl?.querySelector('[data-wallet-nav="prev"]');
      const nextBtn = holderEl?.querySelector('[data-wallet-nav="next"]');

      if (holderEl && !holderEl.__fiflowWalletNavBound) {
        holderEl.__fiflowWalletNavBound = true;
        prevBtn?.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (window.$ && window.$(sliderEl).hasClass('slick-initialized')) {
            window.$(sliderEl).slick('slickPrev');
          }
        });
        nextBtn?.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          if (window.$ && window.$(sliderEl).hasClass('slick-initialized')) {
            window.$(sliderEl).slick('slickNext');
          }
        });
      }

      const showArrows = carouselAccounts.length > 1;
      prevBtn?.classList.toggle('is-hidden', !showArrows);
      nextBtn?.classList.toggle('is-hidden', !showArrows);

      if (preserveSlider && sliderEl.querySelector('[data-fiflow-balance]')) {
        sliderEl.querySelectorAll('[data-fiflow-balance]').forEach((el) => {
          const val = Number(el.getAttribute('data-fiflow-balance')) || 0;
          el.textContent = formatBRL(val);
        });
        return;
      }

      const isSlickInit = window.$ && window.$(sliderEl).hasClass('slick-initialized');
      if (isSlickInit) {
        try {
          window.$(sliderEl).slick('unslick');
        } catch { }
      }

      if (carouselAccounts.length > 0) {
        const safeInitialSlide = Math.min(_walletActiveSlideIdx, carouselAccounts.length - 1);
        _walletActiveSlideIdx = Math.max(0, safeInitialSlide);

        sliderEl.innerHTML = carouselAccounts
          .map((acc) => {
            const isCredit = acc.type === 'credit';
            const model = resolveOfficialCardModel(acc);
            const balanceLabel = isCredit ? 'Fatura Atual' : 'Saldo Disponível';
            const subtitle = escapeHtml(model.subtitle || acc.name || acc.bankLabel || 'Conta');
            const displayNumber = formatAccountDisplayNumber(acc, isCredit);
            const brandHtml = model.hasWordmarkLogo
              ? `<span class="fiflow-card-brand-wordmark">${getBankBrandLogoSvg(model.brandKey, model.logoColor)}</span>`
              : `${getBankBrandLogoSvg(model.brandKey, model.logoColor)}<span class="fiflow-card-brand-text">${escapeHtml(model.brandLabel)}</span>`;

            return `
            <div class="w-full">
              <div class="fiflow-bank-card ${model.themeClass}" data-account-id="${escapeHtml(acc.id)}" data-is-credit="${isCredit ? '1' : '0'}" style="cursor:${isCredit ? 'pointer' : 'default'};" title="${isCredit ? 'Clique para ver detalhes da fatura' : ''}">
                <div class="fiflow-card-top">
                  <div class="fiflow-card-brand">
                    ${brandHtml}
                  </div>
                  <span class="fiflow-card-product-pill">
                    ${escapeHtml(model.productTag)}
                  </span>
                </div>

                <div class="fiflow-card-mid">
                  <div class="fiflow-card-hardware">
                    ${getEmvChipSvg(model.chipStyle)}
                    ${getContactlessSvg()}
                  </div>
                  <div class="fiflow-card-balance-wrap">
                    <p class="fiflow-card-balance-label">${balanceLabel}</p>
                    <h3 class="fiflow-card-balance" data-fiflow-balance="${acc.computedBalance}">${formatBRL(acc.computedBalance)}</h3>
                  </div>
                </div>

                <div class="fiflow-card-bottom">
                  <div class="fiflow-card-number-block">
                    <span class="fiflow-card-number">${displayNumber}</span>
                    <span class="fiflow-card-account-title" title="${subtitle}">${subtitle}</span>
                  </div>
                  ${getCardNetworkSvg(model.network, model.tierLabel, model.bankBadge)}
                </div>
              </div>
            </div>`;
          })
          .join('');

        if (window.$ && carouselAccounts.length > 1) {
          try {
            window.$(sliderEl).slick({
              dots: true,
              infinite: true,
              autoplay: false,
              initialSlide: _walletActiveSlideIdx,
              speed: 350,
              fade: true,
              cssEase: 'ease',
              arrows: false
            });
            window.$(sliderEl)
              .off('afterChange.fiflow')
              .on('afterChange.fiflow', (_event, _slick, currentSlide) => {
                syncActiveAccountHighlight(currentSlide);
              });
          } catch { }
        }

        if (!sliderEl.__fiflowCardDrawerBound) {
          sliderEl.__fiflowCardDrawerBound = true;
          let downX = 0;
          let downY = 0;
          sliderEl.addEventListener('pointerdown', (ev) => {
            downX = ev.clientX || 0;
            downY = ev.clientY || 0;
          });
          sliderEl.addEventListener('click', (ev) => {
            const dx = Math.abs((ev.clientX || 0) - downX);
            const dy = Math.abs((ev.clientY || 0) - downY);
            if (dx > 8 || dy > 8) return;
            const cardEl = ev.target.closest?.('.fiflow-bank-card[data-account-id]');
            if (!cardEl) return;
            if (cardEl.getAttribute('data-is-credit') === '1') {
              openBillDetailDrawer(cardEl.getAttribute('data-account-id'));
            }
          });
        }
      } else {
        sliderEl.innerHTML = `
          <div class="w-full">
            <div class="fiflow-bank-card fiflow-card--empty">
              <span class="mb-2 flex h-9 w-9 items-center justify-center rounded-full text-success-300" style="background: rgba(34, 197, 94, 0.16);">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 4v16m8-8H4"/></svg>
              </span>
              <h4 class="text-sm font-semibold text-white">Nenhum cartão conectado</h4>
              <p class="mt-1 text-xs text-bgray-300">Conecte seus bancos para sincronizar cartões reais.</p>
              <a href="integrations.html" class="mt-2.5 inline-block rounded-lg bg-success-300 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-success-400">
                Conectar via Open Finance
              </a>
            </div>
          </div>`;
      }
    });

    // Limpeza defensiva: remove os resumos e a lista de contas abaixo dos cartões em Minha Carteira
    document.getElementById('fiflow-wallet-mini-kpis')?.remove();
    document.getElementById('fiflow-wallet-accounts-group')?.remove();
    document.getElementById('fiflow-wallet-accounts-summary')?.remove();

    // Atualiza opções do menu dropdown #cardsOptions com as contas reais e navega para o cartão escolhido
    document.querySelectorAll('#cardsOptions ul').forEach((ul) => {
      if (carouselAccounts.length > 0) {
        ul.innerHTML = carouselAccounts
          .map(
            (acc, idx) => `
          <li data-account-index="${idx}" onclick="dateFilterAction('#cardsOptions')" class="cursor-pointer px-4 py-2 text-xs font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600 truncate">
            ${escapeHtml(acc.name)}
          </li>`
          )
          .join('');
        ul.querySelectorAll('li[data-account-index]').forEach((li) => {
          li.addEventListener('click', () => {
            const targetIdx = Number(li.getAttribute('data-account-index')) || 0;
            goToWalletCardSlide(targetIdx);
          });
        });
      }
    });

    // 3. Card "Distribuição por Instituição" (statistics.html & index-2.html)
    document.querySelectorAll('h3').forEach((h3) => {
      if (!h3.textContent.includes('Distribuição por Instituição')) return;
      const box = h3.closest('.rounded-lg');
      if (!box) return;

      const totalEl = box.querySelector('h1, span.text-2xl.font-bold');
      if (totalEl) totalEl.textContent = formatBRL(analytics.consolidatedBalance);

      const listContainer = box.querySelector('.flex.flex-col.space-y-2\\.5');
      if (listContainer && analytics.institutionsSorted.length > 0) {
        listContainer.innerHTML = analytics.institutionsSorted
          .slice(0, 4)
          .map(
            (inst, idx) => `
          <div class="flex h-[36px] w-full items-center justify-between rounded-lg ${idx % 2 === 0 ? 'bg-bgray-100 dark:bg-darkblack-500' : ''} px-3">
            <div class="flex items-center space-x-2 min-w-0">
              <div class="h-2.5 w-2.5 shrink-0 rounded-full" style="background:${escapeHtml(inst.color || '#22C55E')}"></div>
              <span class="truncate text-sm font-semibold text-bgray-900 dark:text-white">${escapeHtml(inst.name)}</span>
            </div>
            <span class="shrink-0 text-xs font-semibold text-bgray-600 dark:text-bgray-50">${formatBRL(inst.volume)} (${inst.sharePct}%)</span>
          </div>`
          )
          .join('');
      }
    });

    // 4. Cards de Saldo/Receita removidos da estrutura anterior — página my-wallet.html usa hydrateWalletPage()

    bindWalletBaseAlignment();
    requestAnimationFrame(() => syncWalletBaseAlignment());
  }

  // Modal padrão para Registrar despesa / Nova receita em Minha Carteira
  function ensureWalletTransactionModal() {
    let modal = document.getElementById('fiflowWalletTxModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'fiflowWalletTxModal';
    modal.className = 'fixed inset-0 z-50 hidden items-center justify-center bg-black/60 p-4 transition-all duration-300 backdrop-blur-sm';
    modal.innerHTML = `
      <div class="w-full max-w-lg rounded-2xl border border-bgray-200 bg-white p-6 shadow-2xl dark:border-darkblack-400 dark:bg-darkblack-600">
        <div class="mb-4 flex items-center justify-between border-b border-bgray-200 pb-3.5 dark:border-darkblack-400">
          <div>
            <h3 id="fiflowWalletTxModalTitle" class="text-xl font-bold text-bgray-900 dark:text-white">Novo lançamento</h3>
            <p class="mt-0.5 text-xs text-bgray-500 dark:text-bgray-50">Salve uma despesa ou receita diretamente na conta escolhida</p>
          </div>
          <button type="button" id="fiflowWalletTxClose" class="flex h-9 w-9 items-center justify-center rounded-xl bg-bgray-100 text-bgray-700 transition hover:bg-bgray-200 dark:bg-darkblack-500 dark:text-white">
            <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
          </button>
        </div>

        <form id="fiflowWalletTxForm" class="space-y-4">
          <input type="hidden" id="fiflowWalletTxKind" value="expense" />
          <div>
            <label for="fiflowWalletTxAccount" class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Conta ou cartão</label>
            <select id="fiflowWalletTxAccount" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" required></select>
          </div>
          <div>
            <label for="fiflowWalletTxDesc" class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Descrição</label>
            <input type="text" id="fiflowWalletTxDesc" placeholder="Ex.: Supermercado, Salário, Transferência" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" required />
          </div>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label for="fiflowWalletTxAmount" class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Valor (R$)</label>
              <input type="text" id="fiflowWalletTxAmount" placeholder="0,00" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" required />
            </div>
            <div>
              <label for="fiflowWalletTxDate" class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Data</label>
              <input type="date" id="fiflowWalletTxDate" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" required />
            </div>
          </div>
          <div>
            <label for="fiflowWalletTxCategory" class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Categoria</label>
            <select id="fiflowWalletTxCategory" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white"></select>
          </div>
          <div id="fiflowWalletTxError" class="hidden text-center text-xs font-semibold text-error-300"></div>
          <div class="flex items-center gap-2.5 pt-2">
            <button type="button" id="fiflowWalletTxCancel" class="flex-1 rounded-xl border border-bgray-300 py-3 text-sm font-semibold text-bgray-700 transition hover:bg-bgray-50 dark:border-darkblack-400 dark:text-white dark:hover:bg-darkblack-500">Cancelar</button>
            <button type="submit" id="fiflowWalletTxSubmit" class="flex-1 rounded-xl bg-success-300 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-success-400">Salvar lançamento</button>
          </div>
        </form>
      </div>
    `;
    document.body.appendChild(modal);

    const closeModal = () => {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    };
    document.getElementById('fiflowWalletTxClose').onclick = closeModal;
    document.getElementById('fiflowWalletTxCancel').onclick = closeModal;
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });
    return modal;
  }

  function openWalletTransactionModal(kind = 'expense', store, analytics, prefill = null) {
    const modal = ensureWalletTransactionModal();
    const isExpense = kind !== 'income';
    document.getElementById('fiflowWalletTxKind').value = isExpense ? 'expense' : 'income';
    document.getElementById('fiflowWalletTxModalTitle').textContent = isExpense ? 'Registrar despesa' : 'Nova receita';
    document.getElementById('fiflowWalletTxSubmit').textContent = isExpense ? 'Salvar despesa' : 'Salvar receita';
    document.getElementById('fiflowWalletTxDesc').value = '';
    document.getElementById('fiflowWalletTxAmount').value = '';
    document.getElementById('fiflowWalletTxDate').value = new Date().toISOString().slice(0, 10);
    // P1: prévia do "Adicionar rápido" — preenche os campos para o usuário
    // revisar e confirmar. Nada é salvo até ele clicar em Salvar aqui.
    if (prefill && typeof prefill === 'object') {
      if (prefill.description) document.getElementById('fiflowWalletTxDesc').value = String(prefill.description);
      if (Number(prefill.amount) > 0) {
        document.getElementById('fiflowWalletTxAmount').value = Number(prefill.amount)
          .toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      }
    }
    const errEl = document.getElementById('fiflowWalletTxError');
    errEl.classList.add('hidden');

    const accSel = document.getElementById('fiflowWalletTxAccount');
    const items = global.FiFlowSelectors?.selectWalletAccountItems
      ? global.FiFlowSelectors.selectWalletAccountItems(analytics?.model || store)
      : (analytics.accounts || []);
    accSel.innerHTML = items.map((a) => `
      <option value="${escapeHtml(a.id)}" ${String(a.id) === String(state.selectedAccountId) ? 'selected' : ''}>
        ${escapeHtml(a.name)} (${escapeHtml(a.bankLabel || 'Instituição')} • ${a.originLabel || (a.openFinance ? 'Open Finance' : 'Manual')})
      </option>
    `).join('');

    const catSel = document.getElementById('fiflowWalletTxCategory');
    catSel.innerHTML = buildCategorySelectOptionsHtml(isExpense ? 'Outros' : 'Outros Recebimentos', store);

    // P1: aplica a prévia do "Adicionar rápido" (categoria sugerida pelas
    // regras existentes e conta pela forma de pagamento citada na frase).
    // Continua sendo só pré-preenchimento: salvar exige o clique do usuário.
    if (prefill && typeof prefill === 'object') {
      if (prefill.category) {
        const wanted = [...catSel.options].find((o) => o.value === prefill.category);
        if (wanted) catSel.value = prefill.category;
      }
      if (prefill.accountHint) {
        const isCreditAcc = (a) => a.type === 'credit' || a.tipo === 'cartao' || a.isCredit === true;
        const hinted = items.find((a) => prefill.accountHint === 'credit' ? isCreditAcc(a) : !isCreditAcc(a));
        if (hinted) accSel.value = String(hinted.id);
      }
    }

    modal.classList.remove('hidden');
    modal.classList.add('flex');

    const form = document.getElementById('fiflowWalletTxForm');
    form.onsubmit = async (e) => {
      e.preventDefault();
      errEl.classList.add('hidden');
      const accountId = accSel.value;
      const description = document.getElementById('fiflowWalletTxDesc').value.trim();
      const rawAmt = document.getElementById('fiflowWalletTxAmount').value.replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, '');
      const absVal = Math.abs(parseFloat(rawAmt) || 0);
      const dateStr = document.getElementById('fiflowWalletTxDate').value || new Date().toISOString().slice(0, 10);
      const category = catSel.value || (isExpense ? 'Outros' : 'Outros Recebimentos');
      if (!accountId || !description || absVal <= 0) {
        errEl.textContent = 'Preencha conta, descrição e um valor maior que zero.';
        errEl.classList.remove('hidden');
        return;
      }

      const acc = items.find((a) => String(a.id) === String(accountId));
      const isCredit = acc?.type === 'credit';
      const signedAmount = isCredit ? (isExpense ? absVal : -absVal) : (isExpense ? -absVal : absVal);

      const submitBtn = document.getElementById('fiflowWalletTxSubmit');
      submitBtn.disabled = true;
      submitBtn.textContent = 'Salvando...';
      try {
        const newTx = {
          id: `tx-manual-${Date.now()}`,
          description,
          cat: category,
          date: dateStr,
          period: dateStr.slice(0, 7),
          amount: signedAmount,
          status: 'Liquidado',
          accountId,
          operationType: isCredit ? 'CARTAO' : 'MANUAL',
          openFinance: false
        };
        const nextStore = {
          ...state.store,
          transactions: [newTx, ...(state.store.transactions || [])]
        };
        await saveStoreMutation(nextStore);
        modal.classList.add('hidden');
        modal.classList.remove('flex');
        showToast(`${isExpense ? 'Despesa' : 'Receita'} de ${formatBRL(absVal)} registrada com sucesso!`);
        await bootHydration(true);
      } catch (err) {
        errEl.textContent = err.message || 'Erro ao salvar lançamento.';
        errEl.classList.remove('hidden');
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = isExpense ? 'Salvar despesa' : 'Salvar receita';
      }
    };
  }

  // ===== P1 Organizze→FiFlow (28/12/2026) ==============================
  // 1) Personalizar o Painel: liga/desliga os cards reais do Painel,
  //    persistido por usuário em store.preferences.dashboardCards
  //    (aditivo; fallback = todos ligados). O Radar é crítico (alertas
  //    proativos com severity danger/warning) e nunca é escondido —
  //    ver DASHBOARD_CARDS em fiflow-selectors.js.
  // 2) Adicionar rápido: frase curta em linguagem natural vira PRÉVIA no
  //    modal de novo lançamento (parser puro FiFlowQuickAdd + categoria
  //    pelo motor existente). NUNCA salva sem o clique de confirmar.
  // =====================================================================

  function dashboardCardElement(key) {
    switch (key) {
      case 'radar': return document.getElementById('fiflow-proactive-radar');
      case 'kpis': return document.querySelector('[data-fiflow-kpi-row="true"]');
      case 'carteira': return document.querySelector('.fiflow-dash-wallet');
      case 'fluxo': return document.getElementById('fiflowCashflowChartContainer')?.closest('.fiflow-chart-card') || null;
      case 'eficiencia': {
        const box = document.getElementById('fiflowEfficiencyContainer');
        return box?.parentElement || box;
      }
      case 'copiloto': {
        const card = document.getElementById('fiflow-ai-chat-card');
        return card?.closest('.fiflow-dash-ai') || card;
      }
      default: return null;
    }
  }

  function applyDashboardPreferences(store) {
    if (currentPageName() !== 'index.html') return;
    const sel = global.FiFlowSelectors;
    if (!sel?.resolveDashboardCards) return;
    const visible = sel.resolveDashboardCards(store?.preferences);
    for (const card of sel.DASHBOARD_CARDS) {
      const el = dashboardCardElement(card.key);
      if (el) el.style.display = visible[card.key] ? '' : 'none';
    }
    // Linha de gráficos some inteira quando Fluxo e Eficiência estão off.
    const chartsRow = document.querySelector('[data-fiflow-charts-row="true"]');
    if (chartsRow) chartsRow.style.display = (!visible.fluxo && !visible.eficiencia) ? 'none' : '';
    syncDashboardCustomizePanel(store);
  }

  function syncDashboardCustomizePanel(store) {
    const list = document.getElementById('fiflow-dash-customize-list');
    const sel = global.FiFlowSelectors;
    if (!list || !sel?.resolveDashboardCards) return;
    const visible = sel.resolveDashboardCards((store || state.store)?.preferences);
    list.querySelectorAll('input[data-dash-card]').forEach((input) => {
      input.checked = visible[input.getAttribute('data-dash-card')] !== false;
    });
  }

  async function persistDashboardCards(nextCards) {
    const sel = global.FiFlowSelectors;
    if (!sel?.normalizeDashboardCards) return;
    // Escrita sempre a partir da store completa (leitura incremental).
    if (typeof ensureFullStore === 'function' && isStorePartial(state.store)) {
      await ensureFullStore();
    }
    const prev = state.store;
    const preferences = {
      ...(prev?.preferences || {}),
      dashboardCards: sel.normalizeDashboardCards(nextCards)
    };
    const nextStore = { ...prev, preferences };
    applyDashboardPreferences(nextStore);
    try {
      await saveStoreMutation(nextStore);
      showToast('Painel personalizado salvo.');
    } catch (err) {
      applyDashboardPreferences(prev);
      showToast(err.message || 'Não foi possível salvar a personalização do Painel.', 'error');
    }
  }

  function bindDashboardPersonalize() {
    const btn = document.getElementById('fiflow-dash-customize-btn');
    const panel = document.getElementById('fiflow-dash-customize-panel');
    const list = document.getElementById('fiflow-dash-customize-list');
    const sel = global.FiFlowSelectors;
    if (!btn || !panel || !list || !sel?.DASHBOARD_CARDS) return;
    if (!list.__fiflowBuilt) {
      list.__fiflowBuilt = true;
      list.innerHTML = sel.DASHBOARD_CARDS.map((card) => `
        <label class="flex items-center justify-between gap-3 py-1.5 ${card.critical ? 'opacity-70' : 'cursor-pointer'}">
          <span class="text-sm font-medium text-bgray-700 dark:text-bgray-50">${escapeHtml(card.label)}${card.critical ? ' <span class="text-xs font-semibold text-bgray-500 dark:text-bgray-400">(sempre visível — alertas)</span>' : ''}</span>
          <input type="checkbox" data-dash-card="${escapeHtml(card.key)}" ${card.critical ? 'checked disabled' : ''} class="h-4 w-4 shrink-0 accent-emerald-500" />
        </label>`).join('');
      list.querySelectorAll('input[data-dash-card]').forEach((input) => {
        input.addEventListener('change', () => {
          const next = {};
          list.querySelectorAll('input[data-dash-card]').forEach((i) => {
            next[i.getAttribute('data-dash-card')] = i.checked;
          });
          persistDashboardCards(next);
        });
      });
      const resetBtn = document.getElementById('fiflow-dash-customize-reset');
      if (resetBtn && !resetBtn.__fiflowBound) {
        resetBtn.__fiflowBound = true;
        resetBtn.addEventListener('click', () => persistDashboardCards({}));
      }
    }
    syncDashboardCustomizePanel(state.store);
    if (!btn.__fiflowBound) {
      btn.__fiflowBound = true;
      btn.addEventListener('click', () => {
        panel.hidden = !panel.hidden;
        btn.setAttribute('aria-expanded', panel.hidden ? 'false' : 'true');
      });
    }
  }

  // Categoria sugerida pelas regras EXISTENTES: motor de categorização
  // (regras do usuário > histórico > dicionário/palavras-chave), carregado
  // sob demanda fora do caminho crítico de boot.
  async function ensureQuickAddEngine() {
    if (!global.FiFlowCategorization) await loadScriptOnce('fiflow-categorization-engine.js');
  }

  function quickAddCategorySuggestion({ description, type, amount }) {
    const engine = global.FiFlowCategorization;
    if (!engine?.classifyTransaction) return null;
    const signed = type === 'income' ? Math.abs(amount) : -Math.abs(amount);
    const history = (state.store?.transactions || []).filter((t) => t && t.cat && !t.deletedAt);
    const res = engine.classifyTransaction(
      { description, amount: signed },
      { rules: state.store?.userRules || [], history }
    );
    return res?.category || null;
  }

  function bindQuickAdd() {
    const form = document.getElementById('fiflow-quick-add-form');
    if (!form || form.__fiflowBound) return;
    form.__fiflowBound = true;
    const input = document.getElementById('fiflow-quick-add-input');
    const errorEl = document.getElementById('fiflow-quick-add-error');
    const showError = (msg) => {
      if (!errorEl) return;
      errorEl.textContent = msg || '';
      errorEl.classList.toggle('hidden', !msg);
    };
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showError('');
      if (!global.FiFlowQuickAdd?.parseQuickAdd) {
        showError('Adicionar rápido indisponível no momento. Use o lançamento manual.');
        return;
      }
      await ensureQuickAddEngine();
      const preview = global.FiFlowQuickAdd.parseQuickAdd(input.value, {
        suggestCategory: quickAddCategorySuggestion
      });
      if (!preview.ok) {
        showError(preview.error);
        input.focus();
        return;
      }
      // Só prévia: abre o modal de novo lançamento preenchido; salvar
      // continua exigindo a confirmação do usuário dentro do modal.
      openWalletTransactionModal(preview.type, state.store, state.analytics, preview);
      input.value = '';
    });
  }

  // Hidrata Minha Carteira (my-wallet.html) usando exclusivamente os seletores da Fase 1
  function hydrateWalletPage(store, analytics) {
    if (currentPageName() !== 'my-wallet.html' || !global.FiFlowSelectors) return;

    const selectorModel = analytics?.model || store;
    const summary = global.FiFlowSelectors.selectWalletSummary(selectorModel);
    const counts = global.FiFlowSelectors.getContagemInstituicoes(selectorModel);
    const accountItems = global.FiFlowSelectors.selectWalletAccountItems(selectorModel);
    const upcomingBills = global.FiFlowSelectors.selectUpcomingBills30Days(selectorModel);

    // Mantém 'all' como padrão na Carteira para permitir limpar o filtro Conta / Cartão
    const hasSelected = accountItems.some((a) => String(a.id) === String(state.selectedAccountId));
    if (state.selectedAccountId && state.selectedAccountId !== 'all' && !hasSelected) {
      state.selectedAccountId = 'all';
    }

    // 1. Cabeçalho da página (contagens vindas dos seletores)
    const connBadge = document.getElementById('fiflow-wallet-conn-badge');
    if (connBadge) {
      const bankTxt = counts.conectadasOpenFinance === 1 ? 'banco conectado' : 'bancos conectados';
      connBadge.textContent = counts.manuais > 0
        ? `${counts.conectadasOpenFinance} ${bankTxt} • ${counts.manuais} manual`
        : `${counts.conectadasOpenFinance} ${bankTxt}`;
    }
    const accBadge = document.getElementById('fiflow-wallet-acc-badge');
    if (accBadge) {
      const accBadgeText = `${formatCount(counts.totalContas)} contas • ${lancamentosCountLabel(counts)}`;
      accBadge.textContent = accBadgeText;
      // Selo quebra em duas linhas no mobile (style.css); legenda completa
      // continua acessível via title/aria-label.
      accBadge.title = accBadgeText;
      accBadge.setAttribute('aria-label', accBadgeText);
    }

    const expBtn = document.getElementById('fiflowWalletExpenseBtn');
    if (expBtn) expBtn.onclick = () => openWalletTransactionModal('expense', store, analytics);
    const incBtn = document.getElementById('fiflowWalletIncomeBtn');
    if (incBtn) incBtn.onclick = () => openWalletTransactionModal('income', store, analytics);

    // 2. Linha de 3 cards KPI
    const netEl = document.getElementById('fiflow-kpi-networth-val');
    if (netEl) netEl.textContent = formatBRL(summary.netWorth);
    const netBadge = document.getElementById('fiflow-kpi-networth-badge');
    if (netBadge) netBadge.textContent = `${counts.totalContas} contas`;

    const availEl = document.getElementById('fiflow-kpi-available-val');
    if (availEl) availEl.textContent = formatBRL(summary.availableInAccounts);
    const availBadge = document.getElementById('fiflow-kpi-available-badge');
    if (availBadge) availBadge.textContent = `${summary.bankAccountsCount} ${summary.bankAccountsCount === 1 ? 'conta' : 'contas'}`;

    const billsEl = document.getElementById('fiflow-kpi-bills-val');
    if (billsEl) billsEl.textContent = formatBRL(summary.openBillsTotal);
    const billsBadge = document.getElementById('fiflow-kpi-bills-badge');
    if (billsBadge) billsBadge.textContent = `${summary.cardsCount} ${summary.cardsCount === 1 ? 'cartão' : 'cartões'}`;

    // 3. Card de lista: contas e cartões (com barra de limite usado no padrão Consumo e vencimento)
    const listCountEl = document.getElementById('fiflow-wallet-list-count');
    if (listCountEl) {
      listCountEl.textContent = `${counts.totalContas} itens`;
    }

    const accountsListEl = document.getElementById('fiflow-wallet-accounts-list');
    if (accountsListEl) {
      if (accountItems.length === 0) {
        accountsListEl.innerHTML = `<p class="py-4 text-center text-sm text-bgray-500 dark:text-bgray-50">Nenhuma conta ou cartão cadastrado. Clique em "+ Nova conta" ou conecte um banco em Open Finance.</p>`;
      } else {
        accountsListEl.innerHTML = accountItems.map((acc) => {
          const isSelected = String(acc.id) === String(state.selectedAccountId);
          const originBadgeClass = acc.isOpenFinance
            ? 'bg-success-50 text-success-300 dark:bg-success-300/10'
            : 'bg-bgray-100 text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50';
          const valueLabel = acc.isCredit ? 'Fatura' : 'Saldo';
          const isOverLimit = acc.hasUsableLimit && acc.limitUsedPct > 100;
          const pctValue = acc.hasUsableLimit ? acc.limitUsedPct : 0;
          const limitMarkerPercent = isOverLimit ? (100 / pctValue) * 100 : 100;
          const limitLabel = acc.isCredit
            ? (acc.hasUsableLimit ? `Limite: ${formatBRL(acc.creditLimit)}` : 'Limite não informado')
            : 'Conta bancária';
          const dueText = acc.isCredit
            ? (acc.dueInfo?.hasDueDate
              ? `Vencimento: ${acc.dueInfo.dueDateFormatted}`
              : 'Vencimento não informado')
            : `${formatCount(acc.txCount)} ${acc.txCount === 1 ? 'lançamento' : 'lançamentos'}`;

          const isChecking = !acc.isCredit && (acc.tipo === 'conta' || acc.tipo === 'corrente' || !acc.tipo || acc.type === 'checking' || acc.type === 'corrente');
          const hasIdleBalance = isChecking && (Number(acc.displayAmount) > 500);
          const monthlyYield = hasIdleBalance ? Math.round(acc.displayAmount * (Math.pow(1 + 0.1125, 1 / 12) - 1) * 100) / 100 : 0;

          return `
            <button type="button" data-wallet-account-id="${escapeHtml(acc.id)}"
              class="fiflow-wallet-account-item flex-col items-stretch ${isSelected ? 'is-active' : ''}"
              style="padding: 12px 14px; gap: 8px;">
              <div class="flex w-full items-start justify-between gap-2">
                <div class="flex min-w-0 items-center space-x-2">
                  <span class="h-2.5 w-2.5 shrink-0 rounded-full" style="background:${escapeHtml(acc.color || '#22C55E')}"></span>
                  <div class="min-w-0 text-left">
                    <p class="truncate text-sm font-bold text-bgray-900 dark:text-white">${escapeHtml(acc.name)}${acc.lastDigits ? ` ••${escapeHtml(acc.lastDigits)}` : ''}</p>
                    <p class="truncate text-xs text-bgray-500 dark:text-bgray-50">${escapeHtml(acc.bankLabel)}${acc.accountNumber ? ` • Ag/Cc ${escapeHtml(acc.accountNumber)}` : ''}</p>
                  </div>
                </div>
                <div class="shrink-0 text-right">
                  <div class="flex items-center justify-end gap-1.5">
                    <span class="inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${originBadgeClass}">${escapeHtml(acc.originLabel)}</span>
                    ${!acc.isOpenFinance ? `
                      <span role="button" tabindex="0" data-delete-acc-id="${escapeHtml(acc.id)}"
                        class="fiflow-wallet-delete-acc-btn inline-flex items-center justify-center rounded-full border border-error-200 px-1.5 py-0.5 text-[10px] font-bold text-error-300 transition hover:bg-error-50 dark:border-error-300/30 dark:hover:bg-error-500/10"
                        title="Excluir conta manual e todas as suas transações">Excluir</span>
                    ` : ''}
                  </div>
                  <p class="mt-1 text-sm font-bold tabular-nums ${acc.isCredit && acc.displayAmount > 0 ? 'text-error-300' : 'text-bgray-900 dark:text-white'}">${valueLabel}: ${formatBRL(acc.displayAmount)}</p>
                </div>
              </div>

              ${acc.isCredit ? `
                <div class="fiflow-consumption-box w-full">
                  <div class="fiflow-consumption-top">
                    <span class="fiflow-consumption-label">Limite usado</span>
                    <span class="fiflow-consumption-pct ${isOverLimit ? 'is-over' : 'is-good'}">${pctValue.toFixed(1).replace('.', ',')}%</span>
                  </div>
                  <div class="fiflow-threshold-track">
                    ${isOverLimit ? `
                      <div class="fiflow-threshold-fill-covered" style="width: ${limitMarkerPercent.toFixed(2)}%;"></div>
                      <div class="fiflow-threshold-fill-deficit" style="width: ${Math.max(0, 100 - limitMarkerPercent).toFixed(2)}%;"></div>
                    ` : `
                      <div class="fiflow-threshold-fill-safe" style="width: ${Math.min(100, pctValue).toFixed(2)}%;"></div>
                    `}
                  </div>
                  <div class="fiflow-consumption-scale">
                    <span>${escapeHtml(dueText)}</span>
                    <span>${escapeHtml(limitLabel)}</span>
                  </div>
                </div>
              ` : `
                <div class="flex w-full items-center justify-between border-t border-bgray-100 pt-2 text-xs text-bgray-500 dark:border-darkblack-400 dark:text-bgray-50">
                  <span>Conta bancária</span>
                  <span class="font-semibold">${escapeHtml(dueText)}</span>
                </div>
              `}

              ${hasIdleBalance ? `
                <div class="fiflow-wallet-idle-alert mt-2 flex w-full items-center justify-between gap-1.5 rounded-lg border border-bamber-200 bg-bamber-50/70 px-2.5 py-1.5 text-xs text-bamber-800 dark:border-bamber-500/20 dark:bg-darkblack-500 dark:text-bamber-300">
                  <div class="flex min-w-0 items-center gap-1.5 text-left">
                    <span class="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-bamber-500"></span>
                    <span class="truncate font-medium">Rendimento estimado perdido: ~${formatBRL(monthlyYield)}/mês no CDI</span>
                  </div>
                  <button type="button" class="fiflow-wallet-simulate-idle-btn shrink-0 text-xs font-bold text-success-300 hover:underline" data-account-name="${escapeHtml(acc.name)}" data-account-balance="${acc.displayAmount}" data-monthly-yield="${monthlyYield}">
                    Simular com IA &rarr;
                  </button>
                </div>
              ` : ''}
            </button>
          `;
        }).join('');

        accountsListEl.querySelectorAll('button[data-wallet-account-id]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const targetId = btn.getAttribute('data-wallet-account-id');
            if (!targetId) return;
            state.selectedAccountId = (String(state.selectedAccountId) === String(targetId)) ? 'all' : targetId;
            state.page = 1;
            applyFiltersAndRehydrate();
          });
        });

        accountsListEl.querySelectorAll('.fiflow-wallet-delete-acc-btn').forEach((delBtn) => {
          delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            e.preventDefault();
            const targetId = delBtn.getAttribute('data-delete-acc-id');
            if (!targetId) return;
            openDeleteManualAccountModal({ accountId: targetId });
          });
        });

        accountsListEl.querySelectorAll('.fiflow-wallet-simulate-idle-btn').forEach((idleBtn) => {
          idleBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            e.preventDefault();
            const accName = idleBtn.getAttribute('data-account-name') || 'Conta Corrente';
            const accBal = Number(idleBtn.getAttribute('data-account-balance')) || 0;
            const mYield = Number(idleBtn.getAttribute('data-monthly-yield')) || 0;
            const prompt = `Detectei um saldo ocioso na conta "${accName}":\n- Saldo disponível parado: ${formatBRL(accBal)}\n- Perda estimada frente a 100% do CDI (11,25% a.a.): ~${formatBRL(mYield)}/mês (~${formatBRL(mYield * 12)}/ano)\n\nQuais as melhores opções seguras de liquidez diária (CDB 100%+ CDI, contas remuneradas, Tesouro Selic) para aplicar esse saldo sem comprometer meu fluxo de caixa imediato?`;
            if (global.FiFlowInsights?.triggerAiAnalysis) {
              global.FiFlowInsights.triggerAiAnalysis(prompt);
            } else if (global.FiFlowAiChat?.openWithPrompt) {
              global.FiFlowAiChat.openWithPrompt(prompt, { immediate: true });
            } else {
              sessionStorage.setItem('fiflow_pending_ai_prompt', prompt);
              window.location.href = 'index.html?copilot=open';
            }
          });
        });
      }
    }

    // Cabeçalho da tabela de lançamentos do item selecionado
    const activeItem = accountItems.find((a) => String(a.id) === String(state.selectedAccountId)) || null;
    const selTitleEl = document.getElementById('fiflow-wallet-selected-account-title');
    const selMetaEl = document.getElementById('fiflow-wallet-selected-account-meta');
    if (selTitleEl) {
      selTitleEl.textContent = activeItem ? `Lançamentos — ${activeItem.name}` : 'Todos os lançamentos da carteira';
    }
    if (selMetaEl) {
      selMetaEl.textContent = activeItem
        ? `${activeItem.bankLabel} • ${activeItem.originLabel} • ${formatCount(activeItem.txCount)} ${activeItem.txCount === 1 ? 'lançamento' : 'lançamentos'}`
        : 'Todas as contas e cartões consolidados (clique em uma conta ao lado ou use Filtros para isolar)';
    }

    const editInitBtn = document.getElementById('fiflowWalletEditInitialBalanceBtn');
    if (editInitBtn) {
      if (activeItem && !activeItem.isOpenFinance) {
        editInitBtn.classList.remove('hidden');
        editInitBtn.onclick = () => {
          const modal = document.getElementById('fiflowManualBalanceModal');
          const accObj = (state.store?.accounts || []).find((a) => String(a.id) === String(activeItem.id));
          if (!modal || !accObj) return;
          const nameEl = document.getElementById('fiflowManualBalanceAccountName');
          const inputEl = document.getElementById('fiflowManualBalanceInput');
          if (nameEl) nameEl.textContent = `${accObj.name || activeItem.name} • ${accObj.bank || activeItem.bankLabel}`;
          if (inputEl) inputEl.value = (Number(accObj.initialBalance) || 0).toFixed(2).replace('.', ',');
          modal.setAttribute('data-target-acc-id', String(accObj.id));
          modal.classList.remove('hidden');
          modal.classList.add('flex');
          inputEl?.focus();
        };
      } else {
        editInitBtn.classList.add('hidden');
      }
    }

    const deleteManualBtn = document.getElementById('fiflowWalletDeleteManualAccountBtn');
    if (deleteManualBtn) {
      if (activeItem && !activeItem.isOpenFinance) {
        deleteManualBtn.classList.remove('hidden');
        deleteManualBtn.onclick = () => openDeleteManualAccountModal({ accountId: activeItem.id });
      } else {
        deleteManualBtn.classList.add('hidden');
        deleteManualBtn.onclick = null;
      }
    }

    const recentTbody = document.getElementById('fiflow-wallet-recent-tbody');
    const recentCountEl = document.getElementById('fiflow-wallet-recent-count');
    if (recentTbody) {
      const recentSource = (analytics?.transactions || []).filter((t) => {
        if (!t) return false;
        if (state.selectedAccountId && state.selectedAccountId !== 'all' && String(t.accountId) !== String(state.selectedAccountId)) {
          return false;
        }
        return true;
      });
      const recentTop = recentSource.slice(0, 8);
      if (recentCountEl) {
        recentCountEl.textContent = recentSource.length > 0
          ? `Exibindo ${formatCount(recentTop.length)} de ${formatCount(recentSource.length)} lançamentos`
          : 'Nenhum lançamento encontrado';
      }
      if (recentTop.length === 0) {
        recentTbody.innerHTML = `
          <tr>
            <td colspan="4" class="py-10 px-4 text-center text-sm font-medium text-bgray-500 dark:text-bgray-50">
              Nenhuma movimentação encontrada para os filtros selecionados.
            </td>
          </tr>`;
      } else {
        recentTbody.innerHTML = recentTop.map((t) => {
          const val = Number(t.valor ?? t.amount ?? 0);
          const isIn = t.flowType === 'income' || val > 0;
          const absVal = Math.abs(val);
          const valStr = `${isIn ? '+' : '-'}${formatBRL(absVal)}`;
          const valCls = isIn ? 'text-success-300' : 'text-bgray-900 dark:text-white';
          return `
            <tr class="border-b border-bgray-100 dark:border-darkblack-400">
              <td class="py-3 pr-2">
                <p class="truncate text-sm font-semibold text-bgray-900 dark:text-white max-w-[190px]">${escapeHtml(t.desc || t.description || 'Lançamento')}</p>
                <p class="truncate text-[11px] text-bgray-500 dark:text-bgray-50 max-w-[190px]">${escapeHtml(t.accountName || t.bankName || '')}</p>
              </td>
              <td class="px-2 py-3">
                <span class="inline-flex whitespace-nowrap rounded-lg bg-bgray-100 px-2 py-0.5 text-xs font-semibold text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50">${escapeHtml(t.cat || 'Outros')}</span>
              </td>
              <td class="px-2 py-3 text-xs font-medium text-bgray-600 dark:text-bgray-50 whitespace-nowrap">${t.date ? formatDateBR(t.date) : '--'}</td>
              <td class="py-3 pl-2 text-right text-sm font-bold tabular-nums whitespace-nowrap ${valCls}" data-money="true">${valStr}</td>
            </tr>
          `;
        }).join('');
      }
    }

    const mbModal = document.getElementById('fiflowManualBalanceModal');
    if (mbModal && !mbModal.__fiflowBound) {
      mbModal.__fiflowBound = true;
      const closeMb = () => {
        mbModal.classList.add('hidden');
        mbModal.classList.remove('flex');
      };
      document.getElementById('fiflowManualBalanceClose')?.addEventListener('click', closeMb);
      document.getElementById('fiflowManualBalanceCancel')?.addEventListener('click', closeMb);
      mbModal.addEventListener('click', (ev) => {
        if (ev.target === mbModal) closeMb();
      });
      document.getElementById('fiflowManualBalanceForm')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const targetId = mbModal.getAttribute('data-target-acc-id');
        const rawInput = document.getElementById('fiflowManualBalanceInput')?.value || '0';
        const cleaned = String(rawInput).trim().replace(/\./g, '').replace(',', '.').replace(/[^0-9.-]/g, '');
        const parsed = Number(cleaned);
        if (!Number.isFinite(parsed)) {
          showToast('Informe um valor numérico válido para o saldo inicial.', 'error');
          return;
        }
        const saveBtn = document.getElementById('fiflowManualBalanceSave');
        if (saveBtn) saveBtn.disabled = true;
        try {
          const nextStore = {
            ...state.store,
            accounts: (state.store?.accounts || []).map((a) =>
              String(a.id) === String(targetId) ? { ...a, initialBalance: Math.round(parsed * 100) / 100 } : a
            )
          };
          const res = await fetch('/api/store', {
            method: 'POST',
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ store: nextStore })
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Erro ao salvar saldo inicial');
          clearStoredCache();
          closeMb();
          await bootHydration(true);
          showToast('Saldo inicial da conta manual atualizado!');
        } catch (err) {
          showToast(err.message || 'Erro ao salvar saldo inicial', 'error');
        } finally {
          if (saveBtn) saveBtn.disabled = false;
        }
      });
    }

    // 4. Card de lista: faturas que vencem nos próximos 30 dias
    const billsCountBadge = document.getElementById('fiflow-upcoming-bills-badge');
    if (billsCountBadge) {
      billsCountBadge.textContent = `${upcomingBills.length}`;
    }
    const upcomingListEl = document.getElementById('fiflow-upcoming-bills-list');
    if (upcomingListEl) {
      if (upcomingBills.length === 0) {
        upcomingListEl.innerHTML = `<p class="py-4 text-center text-sm text-bgray-500 dark:text-bgray-50">Nenhuma fatura com vencimento nos próximos 30 dias. Conecte seu cartão em Open Finance ou cadastre em Contas a pagar.</p>`;
      } else {
        upcomingListEl.innerHTML = upcomingBills.map((bill) => {
          const daysText = bill.daysUntilDue === 0
            ? 'Vence hoje'
            : (bill.daysUntilDue === 1 ? 'Vence em 1 dia' : `Vence em ${bill.daysUntilDue} dias`);
          return `
            <button type="button" data-bill-account-id="${escapeHtml(bill.accountId)}"
              class="fiflow-wallet-account-item ${String(bill.accountId) === String(state.selectedAccountId) ? 'is-active' : ''}"
              style="padding: 10px 12px;">
              <div class="flex min-w-0 items-center space-x-2.5">
                <span class="h-2.5 w-2.5 shrink-0 rounded-full" style="background:${escapeHtml(bill.color)}"></span>
                <div class="min-w-0 text-left">
                  <p class="truncate text-sm font-semibold text-bgray-900 dark:text-white">${escapeHtml(bill.name)}</p>
                  <p class="truncate text-xs text-bgray-500 dark:text-bgray-50">${escapeHtml(bill.dueDateFormatted)} • ${escapeHtml(daysText)} • ${escapeHtml(bill.originLabel)}</p>
                </div>
              </div>
              <span class="ml-2 shrink-0 text-sm font-bold tabular-nums text-error-300">${formatBRL(bill.amount)}</span>
            </button>
          `;
        }).join('');

        upcomingListEl.querySelectorAll('button[data-bill-account-id]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const targetId = btn.getAttribute('data-bill-account-id');
            if (!targetId) return;
            state.selectedAccountId = targetId;
            state.page = 1;
            hydrateWalletPage(state.store, state.analytics);
            hydrateTransactionTable(state.store, getEffectiveAnalytics(state.store, state.analytics));
            openBillDetailDrawer(targetId);
          });
        });
      }
    }

    // 5. Abas internas: Contas e lançamentos / Cartões e faturas / Parcelamentos
    const tabOverviewBtn = document.getElementById('fiflow-wallet-tab-overview');
    const tabCardsBtn = document.getElementById('fiflow-wallet-tab-cards');
    const tabInstBtn = document.getElementById('fiflow-wallet-tab-installments');
    const panelOverview = document.getElementById('fiflow-wallet-panel-overview');
    const panelCards = document.getElementById('fiflow-wallet-panel-cards');
    const panelInst = document.getElementById('fiflow-wallet-panel-installments');

    const syncWalletTabsUI = () => {
      const activeTab = state.walletTab || 'overview';
      const activeCls = 'rounded-lg bg-success-300 px-5 py-2.5 text-sm font-bold text-white transition';
      const inactiveCls = 'rounded-lg border border-bgray-300 px-5 py-2.5 text-sm font-semibold text-bgray-700 transition hover:bg-bgray-50 dark:border-darkblack-400 dark:text-white dark:hover:bg-darkblack-500';
      if (tabOverviewBtn) tabOverviewBtn.className = activeTab === 'overview' ? activeCls : inactiveCls;
      if (tabCardsBtn) tabCardsBtn.className = activeTab === 'cards' ? activeCls : inactiveCls;
      if (tabInstBtn) tabInstBtn.className = activeTab === 'installments' ? activeCls : inactiveCls;

      if (panelOverview) panelOverview.classList.toggle('hidden', activeTab !== 'overview');
      if (panelCards) panelCards.classList.toggle('hidden', activeTab !== 'cards');
      if (panelInst) panelInst.classList.toggle('hidden', activeTab !== 'installments');

      if (activeTab === 'cards') {
        renderWalletCardsTab(selectorModel);
      } else if (activeTab === 'installments') {
        renderWalletInstallmentsTab(selectorModel);
      }
    };

    if (tabOverviewBtn && !tabOverviewBtn.__fiflowBound) {
      tabOverviewBtn.__fiflowBound = true;
      tabOverviewBtn.addEventListener('click', () => {
        state.walletTab = 'overview';
        syncWalletTabsUI();
      });
    }
    if (tabCardsBtn && !tabCardsBtn.__fiflowBound) {
      tabCardsBtn.__fiflowBound = true;
      tabCardsBtn.addEventListener('click', () => {
        state.walletTab = 'cards';
        syncWalletTabsUI();
      });
    }
    if (tabInstBtn && !tabInstBtn.__fiflowBound) {
      tabInstBtn.__fiflowBound = true;
      tabInstBtn.addEventListener('click', () => {
        state.walletTab = 'installments';
        syncWalletTabsUI();
      });
    }

    syncWalletTabsUI();
  }

  let walletCardsChartInstance = null;
  let walletInstallmentsChartInstance = null;

  function renderWalletCardsTab(model) {
    if (!global.FiFlowSelectors?.selectCreditCardsOverview) return;
    const overview = global.FiFlowSelectors.selectCreditCardsOverview(model);
    const gridEl = document.getElementById('fiflow-cards-detail-grid');
    const chartFilterEl = document.getElementById('fiflowCardsChartFilter');
    const historyBody = document.getElementById('fiflow-cards-bills-history-tbody');

    const fallbackCardId = (state.selectedAccountId && state.selectedAccountId !== 'all' && overview.cards.some((c) => String(c.id) === String(state.selectedAccountId)))
      ? state.selectedAccountId
      : 'all';
    const activeCardFilterId = chartFilterEl ? (state.walletCardsChartFilter || 'all') : fallbackCardId;
    const visibleCards = activeCardFilterId !== 'all'
      ? overview.cards.filter((c) => String(c.id) === String(activeCardFilterId))
      : overview.cards;

    if (gridEl) {
      if (visibleCards.length === 0) {
        gridEl.innerHTML = `
          <div class="col-span-full rounded-lg bg-white p-8 text-center text-sm text-bgray-500 dark:bg-darkblack-600 dark:text-bgray-50">
            Nenhum cartão de crédito cadastrado. Conecte um banco em Open Finance ou importe uma fatura OFX/CSV.
          </div>`;
      } else {
        gridEl.innerHTML = visibleCards.map((c) => {
          const pct = Math.min(100, Math.max(0, Number(c.percentualUtilizado) || 0));
          const isOver = c.hasUsableLimit && c.percentualUtilizado > 100;
          const statusLabel = c.faturaAtualStatus === 'paga' ? 'Paga' : (c.faturaAtualStatus === 'fechada' ? 'Fechada' : 'Estimada');
          return `
            <div class="rounded-lg bg-white p-6 shadow-sm dark:bg-darkblack-600 border border-bgray-200 dark:border-darkblack-400">
              <div class="mb-4 flex items-start justify-between gap-3">
                <div class="flex items-center gap-3 min-w-0">
                  <span class="h-10 w-10 shrink-0 rounded-xl flex items-center justify-center text-xs font-bold text-white" style="background:${escapeHtml(c.cor)}">${escapeHtml((c.bancoNome || 'CC').slice(0, 2).toUpperCase())}</span>
                  <div class="min-w-0">
                    <h4 class="truncate text-lg font-bold text-bgray-900 dark:text-white">${escapeHtml(c.nome)}${c.lastDigits ? ` ••${escapeHtml(c.lastDigits)}` : ''}</h4>
                    <p class="truncate text-xs text-bgray-500 dark:text-bgray-50">${escapeHtml(c.bancoNome)} • ${escapeHtml(c.originLabel)}</p>
                  </div>
                </div>
                <div class="flex flex-col items-end gap-1 shrink-0">
                  <span class="inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${escapeHtml(c.trustState.badgeClass)}" title="${escapeHtml(c.trustState.detail)}">${escapeHtml(c.trustState.label)}</span>
                  <span class="text-[11px] font-medium text-bgray-500 dark:text-bgray-50">Vence em ${escapeHtml(c.vencimentoFormatado)}</span>
                </div>
              </div>

              <div class="mb-4 grid grid-cols-2 gap-3">
                <div class="rounded-lg bg-bgray-50 p-3 dark:bg-darkblack-500">
                  <span class="text-[11px] text-bgray-500 dark:text-bgray-50">Fatura (${escapeHtml(statusLabel)})</span>
                  <p class="mt-0.5 text-sm font-bold text-error-300 tabular-nums">${formatBRL(c.faturaAtualValor)}</p>
                </div>
                <div class="rounded-lg bg-bgray-50 p-3 dark:bg-darkblack-500">
                  <span class="text-[11px] text-bgray-500 dark:text-bgray-50">Limite total</span>
                  <p class="mt-0.5 text-sm font-bold text-bgray-900 dark:text-white tabular-nums">${c.hasUsableLimit ? formatBRL(c.limiteTotal) : 'Não informado'}</p>
                </div>
                <div class="rounded-lg bg-bgray-50 p-3 dark:bg-darkblack-500">
                  <span class="text-[11px] text-bgray-500 dark:text-bgray-50">Limite disponível</span>
                  <p class="mt-0.5 text-sm font-bold text-success-300 tabular-nums">${c.hasUsableLimit ? formatBRL(c.limiteDisponivel) : '--'}</p>
                </div>
                <div class="rounded-lg bg-bgray-50 p-3 dark:bg-darkblack-500">
                  <span class="text-[11px] text-bgray-500 dark:text-bgray-50">Parcelado futuro</span>
                  <p class="mt-0.5 text-sm font-bold text-bgray-900 dark:text-white tabular-nums">${formatBRL(c.saldoParceladoFuturo)}</p>
                </div>
              </div>

              <div class="mb-3">
                <div class="mb-1 flex items-center justify-between text-xs">
                  <span class="font-semibold text-bgray-600 dark:text-bgray-50">Limite utilizado</span>
                  <span class="font-bold ${isOver ? 'text-error-300' : 'text-bgray-900 dark:text-white'}">${c.hasUsableLimit ? `${c.percentualUtilizado.toFixed(1).replace('.', ',')}%` : '0%'}</span>
                </div>
                <div class="h-2 w-full overflow-hidden rounded-full bg-bgray-100 dark:bg-darkblack-500">
                  <div class="h-full rounded-full ${isOver ? 'bg-error-300' : 'bg-success-300'}" style="width:${pct.toFixed(1)}%;"></div>
                </div>
              </div>

              <div class="flex flex-wrap items-center justify-between gap-2 border-t border-bgray-100 pt-3 text-[11px] text-bgray-500 dark:border-darkblack-400 dark:text-bgray-50">
                <span>Sync: <strong class="text-bgray-700 dark:text-bgray-50">${escapeHtml(c.ultimaSyncFormatada)}</strong> • Compras até <strong class="text-bgray-700 dark:text-bgray-50">${escapeHtml(c.ultimaTransacaoFormatada)}</strong></span>
                <button type="button" data-open-card-drawer="${escapeHtml(c.id)}" class="whitespace-nowrap font-bold text-success-300 hover:underline">Ver detalhes da fatura &rarr;</button>
              </div>
              ${c.isOpenFinance ? `<p class="mt-1.5 text-[10px] text-bgray-400 dark:text-bgray-300">Compras recentes podem levar até 48h para aparecer na sincronização Open Finance.</p>` : ''}
            </div>
          `;
        }).join('');

        gridEl.querySelectorAll('button[data-open-card-drawer]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const cid = btn.getAttribute('data-open-card-drawer');
            if (cid) openBillDetailDrawer(cid);
          });
        });
      }
    }

    if (chartFilterEl) {
      const currentVal = state.walletCardsChartFilter || 'all';
      chartFilterEl.innerHTML = `<option value="all">Todos os cartões</option>` +
        overview.cards.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.nome)}</option>`).join('');
      chartFilterEl.value = overview.cards.some((c) => String(c.id) === String(currentVal)) ? currentVal : 'all';
      chartFilterEl.onchange = () => {
        state.walletCardsChartFilter = chartFilterEl.value || 'all';
        renderWalletCardsTab(model);
      };
    }

    const canvas = document.getElementById('fiflowCardsEvolutionChart');
    if (canvas && global.Chart) {
      const selectedCard = (activeCardFilterId && activeCardFilterId !== 'all')
        ? overview.cards.find((c) => String(c.id) === String(activeCardFilterId))
        : null;
      const series = selectedCard ? selectedCard.evolucao6Meses : overview.evolucaoMensalConsolidada;
      const labels = series.map((s) => s.label);
      const values = series.map((s) => s.total);

      if (walletCardsChartInstance) {
        walletCardsChartInstance.destroy();
        walletCardsChartInstance = null;
      }
      walletCardsChartInstance = new global.Chart(canvas.getContext('2d'), {
        type: 'bar',
        data: {
          labels,
          datasets: [{
            label: selectedCard ? selectedCard.nome : 'Faturas consolidadas',
            data: values,
            backgroundColor: selectedCard?.cor || '#22C55E',
            borderRadius: 6
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            y: {
              beginAtZero: true,
              suggestedMax: values.every((v) => v === 0) ? 1000 : undefined,
              ticks: {
                callback: (v) => (isPrivacyHidden() ? MASKED_BRL_AXIS : `R$ ${Number(v).toLocaleString('pt-BR')}`)
              }
            }
          }
        }
      });
    }

    if (historyBody) {
      const allBills = visibleCards.flatMap((c) => c.faturas || [])
        .filter((f) => f.total > 0 || f.status === 'aberta')
        .sort((a, b) => String(b.mes).localeCompare(String(a.mes)))
        .slice(0, 18);

      if (allBills.length === 0) {
        historyBody.innerHTML = `<tr><td colspan="5" class="py-8 text-center text-sm text-bgray-500 dark:text-bgray-50">Nenhuma fatura registrada para os cartões.</td></tr>`;
      } else {
        const statusCls = {
          paga: 'bg-success-50 text-success-300 dark:bg-success-300/10',
          fechada: 'bg-amber-50 text-amber-700 dark:bg-amber-400/10 dark:text-amber-300',
          aberta: 'bg-bgray-100 text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50'
        };
        const statusLbl = { paga: 'Paga', fechada: 'Fechada', aberta: 'Aberta' };
        historyBody.innerHTML = allBills.map((f) => `
          <tr data-bill-card="${escapeHtml(f.cartaoId)}" data-bill-mes="${escapeHtml(f.mes)}"
            class="cursor-pointer border-b border-bgray-100 transition hover:bg-bgray-50 dark:border-darkblack-400 dark:hover:bg-darkblack-500">
            <td class="py-3 pr-3 text-sm font-semibold text-bgray-900 dark:text-white">${escapeHtml(f.cartaoNome)}</td>
            <td class="px-3 py-3 text-xs font-medium text-bgray-600 dark:text-bgray-50 whitespace-nowrap">${escapeHtml(f.mes)}</td>
            <td class="px-3 py-3 text-xs font-medium text-bgray-600 dark:text-bgray-50 whitespace-nowrap">${f.vencimento ? formatDateBR(f.vencimento) : '--'}</td>
            <td class="px-3 py-3 whitespace-nowrap">
              <span class="inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${statusCls[f.status] || statusCls.aberta}">${statusLbl[f.status] || 'Aberta'}</span>
            </td>
            <td class="py-3 pl-3 text-right text-sm font-bold text-bgray-900 dark:text-white tabular-nums whitespace-nowrap">${formatBRL(f.total)}</td>
          </tr>
        `).join('');

        historyBody.querySelectorAll('tr[data-bill-card]').forEach((tr) => {
          tr.addEventListener('click', () => {
            openBillDetailDrawer(tr.getAttribute('data-bill-card'), tr.getAttribute('data-bill-mes'));
          });
        });
      }
    }
  }

  function renderWalletInstallmentsTab(model) {
    if (!global.FiFlowSelectors?.selectInstallmentsOverview) return;
    const overview = global.FiFlowSelectors.selectInstallmentsOverview(model);
    const cards = (model.contas || []).filter((c) => c.tipo === 'cartao');

    const remEl = document.getElementById('fiflow-inst-kpi-remaining');
    const nextEl = document.getElementById('fiflow-inst-kpi-next-month');
    const pctBadgeEl = document.getElementById('fiflow-inst-kpi-pct-badge');
    const endEl = document.getElementById('fiflow-inst-kpi-end-month');

    if (remEl) remEl.textContent = formatBRL(overview.saldoParceladoTotal);
    if (nextEl) nextEl.textContent = formatBRL(overview.comprometimentoProximoMes);
    if (pctBadgeEl) {
      pctBadgeEl.textContent = overview.pctRendaProximoMes !== null
        ? `${overview.pctRendaProximoMes.toFixed(1).replace('.', ',')}% da renda`
        : 'Renda não estimada';
    }
    if (endEl) {
      if (overview.mesQuitacaoFinal) {
        const [y, m] = overview.mesQuitacaoFinal.split('-');
        endEl.textContent = `${MONTH_LABELS_PT[Number(m) - 1] || m}/${y}`;
      } else {
        endEl.textContent = 'Quitado';
      }
    }

    const canvas = document.getElementById('fiflowInstallmentsChart');
    if (canvas && global.Chart) {
      const labels = overview.projecaoMensal.map((p) => p.label);
      const values = overview.projecaoMensal.map((p) => p.totalParcelas);
      if (walletInstallmentsChartInstance) {
        walletInstallmentsChartInstance.destroy();
        walletInstallmentsChartInstance = null;
      }
      walletInstallmentsChartInstance = new global.Chart(canvas.getContext('2d'), {
        type: 'bar',
        data: {
          labels,
          datasets: [{
            label: 'Parcelas previstas',
            data: values,
            backgroundColor: '#0CAF60',
            borderRadius: 6
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } },
          scales: {
            y: {
              beginAtZero: true,
              suggestedMax: values.every((v) => v === 0) ? 1000 : undefined,
              ticks: {
                callback: (v) => (isPrivacyHidden() ? MASKED_BRL_AXIS : `R$ ${Number(v).toLocaleString('pt-BR')}`)
              }
            }
          }
        }
      });
    }

    const filterEl = document.getElementById('fiflowInstallmentsCardFilter');
    if (filterEl) {
      const curVal = state.walletInstallmentsCardFilter || 'all';
      filterEl.innerHTML = `<option value="all">Todos os cartões</option>` +
        cards.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.nome)}</option>`).join('');
      filterEl.value = cards.some((c) => String(c.id) === String(curVal)) ? curVal : 'all';
      filterEl.onchange = () => {
        state.walletInstallmentsCardFilter = filterEl.value || 'all';
        renderWalletInstallmentsTab(model);
      };
    }

    const tbody = document.getElementById('fiflow-installments-tbody');
    if (tbody) {
      const fallbackCardId = (state.selectedAccountId && state.selectedAccountId !== 'all' && cards.some((c) => String(c.id) === String(state.selectedAccountId)))
        ? state.selectedAccountId
        : 'all';
      const selectedCardId = filterEl ? (state.walletInstallmentsCardFilter || 'all') : fallbackCardId;
      const filteredItems = selectedCardId === 'all'
        ? overview.itens
        : overview.itens.filter((it) => String(it.cartaoId) === String(selectedCardId));

      if (filteredItems.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" class="py-8 text-center text-sm text-bgray-500 dark:text-bgray-50">Nenhum parcelamento ativo identificado para o filtro atual.</td></tr>`;
      } else {
        tbody.innerHTML = filteredItems.map((it) => {
          const [y, m] = String(it.mesConclusao || '').split('-');
          const endFmt = (y && m) ? `${MONTH_LABELS_PT[Number(m) - 1] || m}/${y}` : '--';
          // Fatura futura: pagas/total desconhecidos — mostra só as
          // restantes conhecidas, sem inventar "1/N" nem total = saldo.
          const parcelaBadge = (it.parcelaAtual === null || it.parcelaAtual === undefined || !it.totalParcelas)
            ? `${Number(it.parcelasRestantes || 0).toLocaleString('pt-BR')} restante${it.parcelasRestantes === 1 ? '' : 's'}`
            : `${it.parcelaAtual}/${it.totalParcelas}`;
          const totalCompraTxt = (it.valorTotal === null || it.valorTotal === undefined)
            ? 'Total da compra: não informado (só parcelas futuras)'
            : `Total da compra: ${formatBRL(it.valorTotal)}`;
          // Linhas parecidas (ex.: vários contratos MOVIDA no mesmo
          // cartão) precisam se distinguir: origem, cartão, próxima
          // parcela e parcela atual/total vêm do selector.
          const detalheTxt = it.detalheDistincao || '';
          return `
            <tr class="border-b border-bgray-100 dark:border-darkblack-400">
              <td class="py-3 pr-3" data-label="Estabelecimento">
                <p class="text-sm font-bold text-bgray-900 dark:text-white">${escapeHtml(it.estabelecimento)}</p>
                ${detalheTxt ? `<p class="text-[11px] font-medium text-bgray-600 dark:text-bgray-50">${escapeHtml(detalheTxt)}</p>` : ''}
                <p class="text-[11px] text-bgray-500 dark:text-bgray-50">${totalCompraTxt}</p>
              </td>
              <td class="px-3 py-3 text-xs font-medium text-bgray-700 dark:text-bgray-50" data-label="Cartão">${escapeHtml(it.cartaoNome)}</td>
              <td class="px-3 py-3" data-label="Progresso">
                <span class="inline-flex rounded-full bg-bgray-100 px-2.5 py-0.5 text-xs font-bold text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50">${parcelaBadge}</span>
              </td>
              <td class="px-3 py-3 text-right text-sm font-semibold text-bgray-900 dark:text-white tabular-nums" data-label="Parcela">${formatBRL(it.valorParcela)}</td>
              <td class="px-3 py-3 text-right text-sm font-bold text-error-300 tabular-nums" data-label="Saldo restante">${formatBRL(it.saldoRestante)}</td>
              <td class="py-3 pl-3 text-right text-xs font-semibold text-bgray-600 dark:text-bgray-50" data-label="Conclusão">${escapeHtml(endFmt)}</td>
            </tr>
          `;
        }).join('');
      }
    }
  }

  function filterTransactions(transactions) {
    const q = state.searchQuery.toLowerCase();
    const hasCatSet = state.selectedCategories && state.selectedCategories.size > 0;
    const hasPeriodSet = state.selectedPeriods && state.selectedPeriods.size > 0;
    const statusMode = state.statusFilter || 'efetivado';
    return transactions.filter((t) => {
      const txStatus = t.status === 'previsto' ? 'previsto' : 'efetivado';
      if (statusMode === 'efetivado' && txStatus !== 'efetivado') return false;
      if (statusMode === 'previsto' && txStatus !== 'previsto') return false;
      if (state.selectedAccountId !== 'all' && t.accountId !== state.selectedAccountId) return false;
      if (hasCatSet) {
        if (!state.selectedCategories.has(t.cat || 'Outros')) return false;
      } else if (state.categoryFilter && state.categoryFilter !== 'all' && state.categoryFilter !== 'multiple' && (t.cat || 'Outros') !== state.categoryFilter) {
        return false;
      }
      if (state.typeFilter === 'income' && t.flowType !== 'income') return false;
      if (state.typeFilter === 'expense' && t.flowType !== 'expense') return false;
      if (state.typeFilter === 'pix' && String(t.operationType || '').toUpperCase() !== 'PIX') return false;
      if (state.typeFilter === 'credit' && t.accountType !== 'credit') return false;
      if (state.typeFilter === 'transfer' && t.tipo !== 'transferencia' && !t.isTransfer) return false;

      if (state.originFilter === 'open_finance' && !t.openFinance) return false;
      if (state.originFilter === 'manual' && t.openFinance) return false;

      if (hasPeriodSet) {
        if (!state.selectedPeriods.has(t.period)) return false;
      } else if (state.periodFilter && state.periodFilter !== 'all' && state.periodFilter !== 'multiple' && t.period !== state.periodFilter) {
        return false;
      }

      const amt = Math.abs(t.signedDisplayAmount);
      if (state.amountFilter === 'custom') {
        if (state.amountMin !== null && amt < state.amountMin) return false;
        if (state.amountMax !== null && amt > state.amountMax) return false;
      } else {
        if (state.amountFilter === '0-100' && amt > 100) return false;
        if (state.amountFilter === '100-500' && (amt <= 100 || amt > 500)) return false;
        if (state.amountFilter === '500-1000' && (amt <= 500 || amt > 1000)) return false;
        if (state.amountFilter === '1000-5000' && (amt <= 1000 || amt > 5000)) return false;
        if (state.amountFilter === '5000+' && amt <= 5000) return false;
        if (state.amountFilter === 'high' && amt < 500) return false;
        if (state.amountFilter === 'low' && amt >= 500) return false;
      }

      if (q) {
        const hay = t.searchKey || `${t.description || ''} ${t.cat || ''} ${t.bankName || ''} ${t.operationType || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  // Grupos Oficiais de Categorias do FiFlow V2
  const CATEGORY_GROUPS = [
    {
      group: '💰 Receitas',
      items: [
        'Salário', 'Décimo Terceiro', 'Férias', 'Pró-Labore / Rendimento PJ', 'Freelance / Renda Extra',
        'Rendimento Financeiro', 'Dividendos', 'Aluguel Recebido', 'Transferência Recebida', 'PIX Recebido',
        'Reembolso', 'Cashback', 'Outros Recebimentos'
      ]
    },
    {
      group: '🏠 Moradia & Casa',
      items: [
        'Aluguel', 'Condomínio', 'IPTU', 'Energia Elétrica', 'Água e Esgoto', 'Gás',
        'Internet / TV a Cabo', 'Telefone Fixo', 'Seguro Residencial', 'Limpeza e Produtos do Lar',
        'Manutenção e Reparos', 'Jardinagem e Piscina', 'Segurança Residencial', 'Mudança'
      ]
    },
    {
      group: '🍔 Alimentação',
      items: [
        'Supermercado', 'Atacado / Atacarejo', 'Feira Livre / Sacolão', 'Açougue / Hortifruti',
        'Padaria', 'Restaurante', 'Pizzaria', 'Fast Food', 'Delivery de Comida', 'Café / Lanchonete',
        'Conveniência / Lanches', 'Bebidas'
      ]
    },
    {
      group: '🚗 Transporte & Mobilidade',
      items: [
        'Combustível', 'Uber / 99 / Táxi', 'Ônibus / Metrô', 'Estacionamento', 'Pedágio',
        'IPVA', 'Seguro de Veículo', 'Manutenção do Veículo', 'Financiamento do Veículo',
        'Lavagem e Estética Automotiva', 'Passagem Aérea', 'Aluguel de Veículo'
      ]
    },
    {
      group: '💊 Saúde & Bem-estar',
      items: [
        'Farmácia', 'Consulta Médica', 'Exames e Laboratório', 'Plano de Saúde', 'Dentista',
        'Psicólogo', 'Fisioterapia', 'Academia / Esporte', 'Óculos e Ótica', 'Suplementos'
      ]
    },
    {
      group: '🎓 Educação & Conhecimento',
      items: [
        'Escola / Mensalidade', 'Faculdade / Curso Superior', 'Curso Livre / EAD',
        'Material Escolar', 'Livros', 'Atividades Extracurriculares', 'Transporte Escolar'
      ]
    },
    {
      group: '💻 Tecnologia, IA & Assinaturas',
      items: [
        'Tech / IA / Software', 'Assinaturas Digitais', 'Streaming (Vídeo)', 'Streaming (Música)',
        'Plano de Celular', 'Telefone Celular'
      ]
    },
    {
      group: '👕 Vestuário & Cuidados Pessoais',
      items: [
        'Roupas e Calçados', 'Salão / Barbearia', 'Cosméticos e Higiene', 'Lavanderia e Tinturaria'
      ]
    },
    {
      group: '🏖️ Lazer & Entretenimento',
      items: [
        'Viagem e Turismo', 'Hospedagem', 'Cinema / Teatro / Shows', 'Clube e Lazer', 'Jogos e Hobbies'
      ]
    },
    {
      group: '🛒 Compras & Marketplace',
      items: [
        'Compras Online', 'Eletrônicos', 'Móveis e Decoração', 'Joalheria e Relógios'
      ]
    },
    {
      group: '🏛️ Impostos, Taxas & Tributos',
      items: [
        'DAS / MEI / Simples Nacional', 'INSS / Previdência Social', 'Taxas Governamentais / Cartório',
        'IR / Imposto de Renda', 'IOF', 'Tarifa Bancária', 'Multa'
      ]
    },
    {
      group: '💳 Financeiro & Investimentos',
      items: [
        'Pagamento de Fatura', 'Transferência Enviada', 'Investimento / Aplicação',
        'Previdência Privada', 'Empréstimo / Financiamento', 'Seguro de Vida'
      ]
    },
    {
      group: '🐾 Família & Pets',
      items: [
        'Pet / Veterinário', 'Presente / Doação', 'Filhos e Dependentes', 'Fraldas e Cuidados do Bebê',
        'Pensão Alimentícia', 'Apoio Familiar e Idosos', 'Mesada / Transferência Familiar'
      ]
    },
    {
      group: '🛠️ Serviços Gerais',
      items: [
        'Serviço Doméstico', 'Advogado / Contador', 'Conserto / Manutenção'
      ]
    },
    {
      group: '📌 Outros & Excepcionais',
      items: [
        'Excepcional', 'Outros'
      ]
    }
  ];

  const NEUTRAL_CATEGORIES = new Set([
    'Pagamento de Fatura',
    'Transferência Enviada',
    'Transferência Recebida',
    'Transferência'
  ]);

  const EXPENSE_GROUP_DISPLAY_LABELS = {
    fixas: 'Despesas fixas',
    variaveis: 'Despesas variáveis',
    lazer: 'Lazer e extras',
    receitas: 'Receitas',
    neutras: 'Movimentações neutras'
  };

  function getCatalogCategories(store = state.store) {
    const map = new Map();
    for (const grp of CATEGORY_GROUPS) {
      const isIncomeGroup = String(grp.group || '').includes('Receitas');
      for (const item of grp.items) {
        const defaultGrupo = Array.from(NEUTRAL_CATEGORIES).some((n) => normalizeSearchFold(n) === normalizeSearchFold(item))
          ? 'neutras'
          : (isIncomeGroup
            ? 'receitas'
            : (EXPENSE_GROUP_FIXAS.has(item) ? 'fixas' : EXPENSE_GROUP_LAZER.has(item) ? 'lazer' : 'variaveis'));
        map.set(item.toLowerCase(), {
          id: `builtin-${item.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          nome: item,
          grupo: defaultGrupo,
          sectionLabel: grp.group,
          archived: false,
          isCustom: false,
          parentName: null
        });
      }
    }
    const userCats = Array.isArray(store?.userCategories) ? store.userCategories : [];
    for (const uc of userCats) {
      if (!uc || !uc.nome) continue;
      const key = String(uc.nome).trim().toLowerCase();
      const prev = map.get(key);
      map.set(key, {
        id: uc.id || prev?.id || `cat-${key}`,
        nome: String(uc.nome).trim(),
        grupo: ['fixas', 'variaveis', 'lazer', 'receitas', 'neutras'].includes(uc.grupo) ? uc.grupo : (prev?.grupo || 'variaveis'),
        sectionLabel: prev?.sectionLabel || (uc.grupo === 'receitas' ? '💰 Receitas' : (uc.grupo === 'neutras' ? '🔄 Movimentações Neutras' : '📌 Personalizadas')),
        archived: Boolean(uc.archived),
        isCustom: prev ? Boolean(uc.isCustom) : true,
        parentName: uc.parentName ? String(uc.parentName).trim() : null
      });
    }
    const catalogArr = Array.from(map.values());
    // P2 subcategorias: leitura defensiva do vínculo. parentName que aponta
    // para categoria inexistente, fecha ciclo ou criaria 3º nível é
    // ignorado (a categoria se comporta como raiz) — dado legado ou editado
    // à mão nunca quebra catálogo, tela ou agregação.
    const tree = global.FiFlowCategoryTree;
    if (tree) {
      for (const c of catalogArr) {
        if (c.parentName && !tree.parentOf(catalogArr, c.nome)) c.parentName = null;
      }
      for (const c of catalogArr) {
        const p = c.parentName ? tree.findCategory(catalogArr, c.parentName) : null;
        if (p && p.parentName) c.parentName = null;
      }
    }
    return catalogArr;
  }

  // P2 subcategorias: dobra os totais das subcategorias na categoria pai
  // (rollup) para as listas agregadas do Painel (categoriesSorted e
  // incomeCategoriesSorted), cujos consumidores SOMAM a lista — manter
  // pai + filha separados duplicaria o total. O detalhe por subcategoria
  // continua na tela de Categorias e nos lançamentos (tx.cat = nome da
  // subcategoria). Sem subcategoria no catálogo, devolve o mapa intacto.
  function rollupCategoryMap(map, store) {
    const tree = global.FiFlowCategoryTree;
    if (!tree || !map || map.size === 0) return map;
    const catalog = getCatalogCategories(store);
    if (!catalog.some((c) => c.parentName)) return map;
    return tree.rollupEntries(map.entries(), catalog);
  }

  function buildCategorySelectOptionsHtml(selectedCat, store = state.store) {
    const catalog = getCatalogCategories(store);
    const activeSet = new Set();
    const selLower = String(selectedCat || '').trim().toLowerCase();
    const bySection = new Map();

    for (const cat of catalog) {
      if (cat.archived && cat.nome.toLowerCase() !== selLower) continue;
      activeSet.add(cat.nome.toLowerCase());
      const sec = cat.isCustom ? '✨ Categorias Personalizadas' : (cat.sectionLabel || '📌 Outros & Excepcionais');
      if (!bySection.has(sec)) bySection.set(sec, []);
      bySection.get(sec).push(cat);
    }

    let html = '';
    for (const [sec, items] of bySection.entries()) {
      html += `<optgroup label="${escapeHtml(sec)}">`;
      // P2 subcategorias: dentro da seção, a subcategoria aparece logo
      // depois da categoria pai, com marcador "↳" — regras, orçamentos e
      // lançamentos podem apontar direto para a subcategoria.
      const itemKeys = new Set(items.map((c) => c.nome.toLowerCase()));
      const ordered = [];
      for (const c of items) {
        if (c.parentName && itemKeys.has(c.parentName.toLowerCase())) continue; // entra junto do pai
        ordered.push(c);
        for (const child of items) {
          if (child.parentName && child.parentName.toLowerCase() === c.nome.toLowerCase()) ordered.push(child);
        }
      }
      for (const c of ordered) {
        const isSel = c.nome.toLowerCase() === selLower;
        const label = c.parentName ? `↳ ${c.nome}` : c.nome;
        html += `<option value="${escapeHtml(c.nome)}" ${isSel ? 'selected' : ''}>${escapeHtml(label)}</option>`;
      }
      html += '</optgroup>';
    }
    if (selectedCat && !activeSet.has(selLower)) {
      html = `<option value="${escapeHtml(selectedCat)}" selected>${escapeHtml(selectedCat)} (Atual)</option>` + html;
    }
    return html;
  }

  // Modal de Edição de Categoria de Transação
  function ensureCategoryEditModal() {
    let modal = document.getElementById('fiflowEditCategoryModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'fiflowEditCategoryModal';
    modal.className = 'fixed inset-0 z-50 hidden items-center justify-center bg-black/60 p-4 transition-all duration-300 backdrop-blur-sm';
    modal.innerHTML = `
      <div class="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl dark:bg-darkblack-600 border border-bgray-200 dark:border-darkblack-400">
        <div class="mb-4 flex items-center justify-between border-b border-bgray-200 pb-3.5 dark:border-darkblack-400">
          <div>
            <h3 class="text-xl font-bold text-bgray-900 dark:text-white">Editar Categoria</h3>
            <p class="text-xs text-bgray-500 dark:text-bgray-50 mt-0.5">Altere a classificação e salve diretamente no banco de dados</p>
          </div>
          <button type="button" id="fiflowEditCatClose" class="flex h-9 w-9 items-center justify-center rounded-xl bg-bgray-100 text-bgray-700 hover:bg-bgray-200 dark:bg-darkblack-500 dark:text-white transition">
            <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
          </button>
        </div>

        <!-- Resumo da Transação Selecionada -->
        <div class="mb-4 rounded-xl bg-bgray-50 p-4 dark:bg-darkblack-500 border border-bgray-200/60 dark:border-darkblack-400">
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0 flex-1">
              <p id="fiflowEditCatDesc" class="text-sm font-bold text-bgray-900 dark:text-white break-words">Descrição da Transação</p>
              <p id="fiflowEditCatMeta" class="text-xs text-bgray-500 dark:text-bgray-50 mt-1">Banco • Data</p>
            </div>
            <span id="fiflowEditCatAmount" class="shrink-0 text-sm font-bold text-bgray-900 dark:text-white">- R$ 0,00</span>
          </div>
        </div>

        <!-- Box de Encontro de Contas & Conciliação -->
        <div id="fiflowEditCatReconciledBox" class="hidden mb-4 rounded-xl bg-blue-50 p-3.5 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 text-xs text-blue-700 dark:text-blue-300"></div>

        <!-- Ficha Open Finance: selo + campos automáticos travados (P0) -->
        <div id="fiflowEditCatOpenFinanceBox" class="hidden mb-4 rounded-xl bg-success-50 p-3.5 dark:bg-success-300/10 border border-success-200 dark:border-success-300/30 text-xs text-bgray-700 dark:text-bgray-50"></div>

        <!-- Seleção da Categoria -->
        <div class="space-y-4">
          <div>
            <label class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Selecionar Nova Categoria</label>
            <div class="relative">
              <select id="fiflowEditCatSelect" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white">
                <!-- Preenchido dinamicamente -->
              </select>
            </div>
          </div>

          <!-- Opção de Regra Inteligente (Aplicar a semelhantes) -->
          <div class="rounded-xl border border-bgray-200 bg-white p-3.5 dark:border-darkblack-400 dark:bg-darkblack-500">
            <label class="flex items-start space-x-2.5 cursor-pointer">
              <input type="checkbox" id="fiflowEditCatApplySimilar" class="mt-0.5 h-4 w-4 rounded border-bgray-300 text-success-300 focus:ring-success-300 dark:border-darkblack-400" checked />
              <div class="text-xs">
                <span class="font-bold text-bgray-900 dark:text-white">Aplicar a todas as transações semelhantes</span>
                <p id="fiflowEditCatRuleHelp" class="text-bgray-500 dark:text-bgray-50 mt-0.5">Cria uma regra inteligente para categorizar outros lançamentos iguais automaticamente.</p>
              </div>
            </label>
          </div>

          <div id="fiflowEditCatStatus" class="hidden text-center text-xs font-semibold py-1"></div>

          <!-- Botões de Ação -->
          <div class="flex items-center gap-2.5 pt-2">
            <button type="button" id="fiflowEditCatCancel" class="flex-1 rounded-xl border border-bgray-300 py-3 text-sm font-semibold text-bgray-700 hover:bg-bgray-50 dark:border-darkblack-400 dark:text-white dark:hover:bg-darkblack-500 transition">
              Cancelar
            </button>
            <button type="button" id="fiflowEditCatSave" class="flex-1 rounded-xl bg-success-300 py-3 text-sm font-bold text-white hover:bg-success-400 shadow-sm transition flex items-center justify-center gap-2">
              <span>Salvar Categoria</span>
            </button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    const closeModal = () => {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    };

    document.getElementById('fiflowEditCatClose').onclick = closeModal;
    document.getElementById('fiflowEditCatCancel').onclick = closeModal;
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });

    return modal;
  }

  function openCategoryEditModal(txId) {
    const tx = (state.analytics?.transactions || []).find((t) => String(t.id) === String(txId)) ||
      (state.store?.transactions || []).find((t) => String(t.id) === String(txId));
    if (!tx) {
      showToast('Transação não encontrada para edição', 'error');
      return;
    }

    const modal = ensureCategoryEditModal();
    modal.classList.remove('hidden');
    modal.classList.add('flex');

    const descEl = document.getElementById('fiflowEditCatDesc');
    const metaEl = document.getElementById('fiflowEditCatMeta');
    const amtEl = document.getElementById('fiflowEditCatAmount');
    const selectEl = document.getElementById('fiflowEditCatSelect');
    const applyChk = document.getElementById('fiflowEditCatApplySimilar');
    const ruleHelpEl = document.getElementById('fiflowEditCatRuleHelp');
    const saveBtn = document.getElementById('fiflowEditCatSave');
    const statusEl = document.getElementById('fiflowEditCatStatus');

    statusEl.classList.add('hidden');
    saveBtn.disabled = false;
    saveBtn.innerHTML = '<span>Salvar Categoria</span>';

    descEl.textContent = tx.description || tx.cat || 'Lançamento';
    metaEl.textContent = `${tx.bankName || 'Instituição'} • ${formatDateBR(tx.dateStr || tx.date)} • ${tx.operationType || 'Conta'}`;

    const recBox = document.getElementById('fiflowEditCatReconciledBox');
    if (recBox) {
      if (tx.isReconciled || (tx.transferPairId && tx.transferPairId.includes('encontro'))) {
        recBox.classList.remove('hidden');
        recBox.innerHTML = `
          <div class="flex items-center gap-2 font-bold text-blue-800 dark:text-blue-200 mb-1">
            <svg class="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4"></path></svg>
            <span>Encontro de Contas & Conciliação Bancária</span>
          </div>
          <p class="text-blue-600 dark:text-blue-300">${escapeHtml(tx.reconciliationNote || 'Lançamento conciliado entre contas próprias e liquidação de fatura.')}</p>
        `;
      } else {
        recBox.classList.add('hidden');
        recBox.innerHTML = '';
      }
    }

    // Ficha do lançamento (P0 Organizze→FiFlow): lançamento de origem
    // Open Finance/Pluggy ganha selo e cadeado nos campos automáticos.
    // O que o código já trava: a rota /api/transactions/update só aceita
    // categoria (+ regra p/ semelhantes) — descrição original, valor, data
    // e conta são exibidos como texto e nunca viram input neste modal.
    const ofBox = document.getElementById('fiflowEditCatOpenFinanceBox');
    if (ofBox) {
      const isOpenFinanceTx = Boolean(tx.openFinance || tx.origem === 'open_finance' || tx.itemId || tx.pluggyAccountId);
      if (isOpenFinanceTx) {
        const lockSvg = '<svg class="h-3.5 w-3.5 shrink-0 text-bgray-400 dark:text-bgray-50" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"></path></svg>';
        const lockedRow = (label) => `
          <span class="inline-flex items-center gap-1.5 rounded-lg bg-white px-2 py-1 font-semibold text-bgray-600 dark:bg-darkblack-500 dark:text-bgray-50">${lockSvg}${label}</span>`;
        ofBox.classList.remove('hidden');
        ofBox.innerHTML = `
          <div class="mb-2 flex flex-wrap items-center gap-2">
            <span class="inline-flex items-center rounded-full bg-success-300 px-2.5 py-0.5 text-[11px] font-bold text-white">Open Finance</span>
            <span class="font-semibold text-bgray-900 dark:text-white">Lançamento automático do seu banco — dados originais protegidos</span>
          </div>
          <div class="flex flex-wrap gap-1.5">
            ${lockedRow('Descrição original')}
            ${lockedRow('Valor')}
            ${lockedRow('Data')}
            ${lockedRow('Conta')}
          </div>
          <p class="mt-2">Esses campos vêm do banco via Open Finance e não podem ser alterados aqui. Você pode alterar a <strong>categoria</strong> abaixo (e aplicar a semelhantes, se quiser).</p>
        `;
      } else {
        ofBox.classList.add('hidden');
        ofBox.innerHTML = '';
      }
    }

    const rawSigned = tx.signedDisplayAmount !== undefined ? tx.signedDisplayAmount : tx.amount;
    const isPos = rawSigned >= 0;
    const sign = isPos ? '+' : '-';
    amtEl.textContent = isPrivacyHidden() ? MASKED_BRL : `${sign} ${formatBRLRaw(Math.abs(rawSigned))}`;
    amtEl.className = `shrink-0 text-sm font-bold ${isPos ? 'text-success-300' : 'text-bgray-900 dark:text-white'}`;

    const rawDesc = String(tx.description || '').trim();
    const learned = global.FiFlowCategorization?.learnFromCorrection?.(tx, tx.cat);
    const displayPattern = learned?.pattern || rawDesc;
    ruleHelpEl.innerHTML = `Cria uma regra inteligente para categorizar outros lançamentos e futuros contendo "<strong>${escapeHtml(displayPattern)}</strong>".`;
    applyChk.checked = true;

    // Popula o select com categorias agrupadas (incluindo personalizadas e ocultando arquivadas)
    const currentCat = tx.cat || 'Outros';
    selectEl.innerHTML = buildCategorySelectOptionsHtml(currentCat, state.store);

    saveBtn.onclick = async () => {
      const newCat = selectEl.value;
      if (!newCat) return;

      saveBtn.disabled = true;
      saveBtn.innerHTML = `
        <svg class="h-4 w-4 animate-spin text-white" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path></svg>
        <span>Salvando no banco...</span>
      `;

      try {
        const res = await fetch('/api/transactions/update', {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            transactionId: tx.id,
            category: newCat,
            applyToSimilar: applyChk.checked,
            customPattern: displayPattern
          })
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao salvar categoria');

        // Atualiza in-memory store
        tx.cat = newCat;
        tx.userEditedCat = true;
        tx.categorySource = 'manual';
        tx.categoryLayer = 'manual';

        if (state.store && Array.isArray(state.store.transactions)) {
          const storeTx = state.store.transactions.find((t) => String(t.id) === String(tx.id));
          if (storeTx) {
            storeTx.cat = newCat;
            storeTx.userEditedCat = true;
            storeTx.categorySource = 'manual';
            storeTx.categoryLayer = 'manual';
          }

          if (applyChk.checked && displayPattern) {
            const patLower = displayPattern.toLowerCase();
            state.store.transactions.forEach((t) => {
              if (String(t.description || '').toLowerCase().includes(patLower) && String(t.id) !== String(tx.id) && t.userEditedCat !== true) {
                t.cat = newCat;
                t.categorySource = 'rule';
                t.categoryLayer = 'rule';
              }
            });
          }
        }

        // Atualiza in-memory analytics
        if (state.analytics && Array.isArray(state.analytics.transactions)) {
          const aTx = state.analytics.transactions.find((t) => String(t.id) === String(tx.id));
          if (aTx) {
            aTx.cat = newCat;
            aTx.userEditedCat = true;
            aTx.categorySource = 'manual';
            aTx.categoryLayer = 'manual';
          }

          if (applyChk.checked && displayPattern) {
            const patLower = displayPattern.toLowerCase();
            state.analytics.transactions.forEach((t) => {
              if (String(t.description || '').toLowerCase().includes(patLower) && String(t.id) !== String(tx.id) && t.userEditedCat !== true) {
                t.cat = newCat;
                t.categorySource = 'rule';
                t.categoryLayer = 'rule';
              }
            });
          }
        }

        // Invalida cache local de sessão e localStorage
        clearStoredCache();

        // Recomputa analytics e atualiza tabelas/gráficos
        state.analytics = computeAnalytics(state.store);
        hydrateTransactionTable(state.store, state.analytics);
        hydrateKPIsAndSidebarWidgets(state.store, state.analytics);
        hydrateCharts(state.analytics);

        modal.classList.add('hidden');
        modal.classList.remove('flex');

        const toastMsg = data.updatedCount > 1
          ? `Categoria "${newCat}" salva no banco! (${data.updatedCount} lançamentos semelhantes atualizados).`
          : `Categoria "${newCat}" salva no banco com sucesso!`;
        showToast(toastMsg, 'success');
      } catch (err) {
        saveBtn.disabled = false;
        saveBtn.innerHTML = '<span>Salvar Categoria</span>';
        statusEl.className = 'text-center text-xs font-semibold py-1 text-error-300';
        statusEl.textContent = `Erro: ${err.message}`;
        statusEl.classList.remove('hidden');
      }
    };
  }

  // =========================================================================
  // KIT DE RESOLUÇÃO 90% PRONTO (OAAS) — CANCELAMENTO & ESTORNO COM IA / CDC
  // =========================================================================
  function getCancellationUrl(cleanName = '', rawDesc = '') {
    const combined = `${cleanName} ${rawDesc}`.toLowerCase();
    if (combined.includes('netflix')) return 'https://www.netflix.com/youraccount';
    if (combined.includes('spotify')) return 'https://www.spotify.com/account/overview/';
    if (combined.includes('openai') || combined.includes('chatgpt')) return 'https://chatgpt.com/#settings/Subscription';
    if (combined.includes('claude') || combined.includes('anthropic')) return 'https://claude.ai/settings/billing';
    if (combined.includes('apple') || combined.includes('itunes')) return 'https://reportaproblem.apple.com/';
    if (combined.includes('google') || combined.includes('gsuite') || combined.includes('youtube')) return 'https://play.google.com/store/account/subscriptions';
    if (combined.includes('prime') || combined.includes('amazon')) return 'https://www.amazon.com.br/mc/pipelines/cancellation';
    if (combined.includes('hostinger')) return 'https://hpanel.hostinger.com/billing/subscriptions';
    if (combined.includes('alura')) return 'https://cursos.alura.com.br/user/financeiro';
    if (combined.includes('deezer')) return 'https://www.deezer.com/account';
    if (combined.includes('disney')) return 'https://www.disneyplus.com/account';
    if (combined.includes('globo')) return 'https://minhaconta.globo.com/';
    if (combined.includes('canva')) return 'https://www.canva.com/settings/billing-and-teams';
    if (combined.includes('notion')) return 'https://www.notion.so/settings';
    if (combined.includes('github')) return 'https://github.com/settings/billing';
    if (combined.includes('smart fit') || combined.includes('smartfit')) return 'https://www.smartfit.com.br/area-do-cliente';
    if (combined.includes('bluefit')) return 'https://bluefit.com.br/minha-conta';
    if (combined.includes('tarifa') || combined.includes('anuidade') || combined.includes('cesta')) {
      return 'https://www.bcb.gov.br/acessoinformacao/perguntasfrequentes-respostas/faq_tarifas';
    }
    if (combined.includes('iof') || combined.includes('juros')) {
      return 'https://www.consumidor.gov.br/';
    }
    return `https://www.google.com/search?q=${encodeURIComponent('como cancelar assinatura ' + cleanName)}`;
  }

  function generateLegalMessageTemplate(tx, leak) {
    const userName = state.store?.user?.name || 'Cliente';
    const cleanName = leak?.cleanName || tx?.description || 'Fornecedor';
    const rawDesc = tx?.description || tx?.cat || '';
    const amt = Math.abs(Number(tx?.signedDisplayAmount ?? tx?.amount ?? tx?.valor) || 0);
    const amtFormatted = formatBRL(amt);
    const bankName = tx?.bankName || 'Instituição Financeira';
    const type = leak?.type || 'subscription';

    if (type === 'bank_fee') {
      return `À Gerência / Ouvidoria do ${bankName},

Venho por meio desta solicitar formalmente o cancelamento e estorno integral do valor de ${amtFormatted}, debitado sob a rubrica "${rawDesc}", bem como o imediato cancelamento de qualquer cobrança de pacote de tarifas ou taxa de manutenção mensal.

Fundamentação Legal:
1. Resolução CMN/Bacen nº 3.919/2010 (Art. 2º, I), que assegura a todo correntista pessoa física o direito inalienável ao Pacote de Serviços Essenciais Gratuitos (sem taxa mensal de manutenção);
2. Artigo 39, incisos I e III do Código de Defesa do Consumidor (Lei nº 8.078/1990), que veda práticas abusivas como cobrança ou débito em conta sem autorização prévia e expressa;
3. Artigo 42, parágrafo único do CDC, que garante o direito à devolução em dobro do valor pago indevidamente.

Requeiro o reenquadramento imediato da minha conta no Pacote de Serviços Essenciais Gratuitos (Resolução Bacen 3.919) e o crédito do estorno em minha conta.

Solicito o número de protocolo desta solicitação.

Atenciosamente,
${userName}`;
    }

    if (type === 'interest_tax') {
      return `À Gerência / Atendimento do ${bankName},

Venho por meio desta solicitar a revisão e o estorno amigável dos encargos de "${rawDesc}" no valor de ${amtFormatted}, debitados em minha conta/fatura.

Fundamentação Legal:
1. Artigo 6º, inciso III do Código de Defesa do Consumidor (CDC), que impõe a informação adequada e clara sobre diferentes produtos e serviços, com especificação correta de preços e tributos;
2. Artigo 52 do CDC, que exige prévia e pormenorizada informação sobre taxas anuais efetivas de juros e encargos moratórios;
3. Artigo 51, IV do CDC, que fulmina cláusulas contratuais que coloquem o consumidor em desvantagem exagerada.

Solicito a revisão detalhada do cálculo dos encargos e o estorno proporcional em minha conta ou próxima fatura.

Aguardo manifestação e número de protocolo.

Atenciosamente,
${userName}`;
    }

    // Assinatura padrão
    return `Prezados responsáveis pelo atendimento da ${cleanName},

Venho por meio desta solicitar o cancelamento imediato e definitivo da minha assinatura/plano identificado na fatura como "${rawDesc}".

Fundamentação Legal:
1. Artigo 39, inciso V do Código de Defesa do Consumidor (Lei nº 8.078/1990), que veda a exigência de vantagem manifestamente excessiva ou manutenção de cobrança residual após pedido de desligamento;
2. Artigo 51, incisos IV e XI do CDC, que proíbem cláusulas que imponham barreiras desmedidas ao cancelamento ou renúncia de direitos;
3. Artigo 42, parágrafo único do CDC, no que concerne à cobrança indevida após a presente manifestação inequívoca de rescisão.

Requeiro a confirmação formal por escrito do cancelamento, a interrupção imediata de débitos recorrentes nos meus meios de pagamento e o fornecimento do número de protocolo deste atendimento.

Atenciosamente,
${userName}`;
  }

  function ensureResolutionKitModal() {
    let modal = document.getElementById('fiflowResolutionKitModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'fiflowResolutionKitModal';
    modal.className = 'fixed inset-0 z-50 hidden items-center justify-center overflow-y-auto bg-black/60 p-4 transition-all duration-300 backdrop-blur-sm';
    modal.innerHTML = `
      <div class="relative w-full max-w-xl my-auto rounded-2xl bg-white p-6 shadow-2xl dark:bg-darkblack-600 border border-bgray-200 dark:border-darkblack-400">
        <!-- Cabeçalho -->
        <div class="mb-4 flex items-center justify-between border-b border-bgray-200 pb-3 dark:border-darkblack-400">
          <div class="flex items-center gap-3">
            <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 text-amber-600 dark:bg-amber-400/10 dark:text-amber-400">
              <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z"/></svg>
            </div>
            <div>
              <h3 class="text-lg font-bold text-bgray-900 dark:text-white" id="fiflowResKitTitle">Kit de Resolução Financeira</h3>
              <p class="text-xs text-bgray-500 dark:text-bgray-50" id="fiflowResKitSubtitle">Cancele cobranças e peça estorno fundamentado no CDC e Bacen</p>
            </div>
          </div>
          <button type="button" id="fiflowResKitClose" class="flex h-9 w-9 items-center justify-center rounded-xl bg-bgray-100 text-bgray-700 hover:bg-bgray-200 dark:bg-darkblack-500 dark:text-white transition" aria-label="Fechar modal de resolução">
            <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>
          </button>
        </div>

        <div class="space-y-3.5">
          <!-- 1. Card de Impacto Anualizado / Vazamento -->
          <div class="rounded-xl bg-amber-50/70 p-3.5 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-800/40">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div class="min-w-0 flex-1">
                <span class="inline-block rounded-full px-2.5 py-0.5 text-[11px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300" id="fiflowResKitBadge">Assinatura</span>
                <h4 class="mt-1 text-base font-bold text-bgray-900 dark:text-white truncate" id="fiflowResKitCleanName">Nome do Serviço</h4>
                <p class="text-xs text-bgray-500 dark:text-bgray-50 mt-0.5 truncate" id="fiflowResKitMeta">Banco • Data • Bruto</p>
              </div>
              <div class="text-right shrink-0">
                <p class="text-xs font-semibold text-amber-700 dark:text-amber-400" id="fiflowResKitImpactLabel">Economia Anualizada Potencial</p>
                <p class="text-xl font-extrabold text-amber-600 dark:text-amber-300 tabular-nums" id="fiflowResKitAnnualVal">R$ 0,00/ano</p>
                <p class="text-[11px] text-bgray-500 dark:text-bgray-50" id="fiflowResKitSingleVal">R$ 0,00 por cobrança</p>
              </div>
            </div>
          </div>

          <!-- 2. Gerador de Mensagem Jurídica/Comercial -->
          <div>
            <div class="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <label class="text-xs font-bold text-bgray-700 dark:text-bgray-50 flex items-center gap-1.5">
                <svg class="h-3.5 w-3.5 text-success-300 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
                <span>Notificação Pronta (CDC & Bacen)</span>
              </label>
              <div class="flex items-center gap-1.5">
                <button type="button" id="fiflowResKitAiRefineBtn" class="inline-flex items-center gap-1 rounded-lg bg-bgray-100 hover:bg-bgray-200 dark:bg-darkblack-500 dark:hover:bg-darkblack-400 px-2 py-1 text-xs font-semibold text-bgray-700 dark:text-bgray-50 transition border border-transparent hover:border-bgray-300 dark:hover:border-darkblack-400" title="Refinar redação com IA">
                  <svg class="h-3.5 w-3.5 text-amber-500 shrink-0" fill="currentColor" viewBox="0 0 20 20"><path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z"/></svg>
                  <span>✨ Refinar com IA</span>
                </button>
                <button type="button" id="fiflowResKitCopyBtn" class="inline-flex items-center gap-1 rounded-lg bg-success-50 hover:bg-success-100 dark:bg-success-900/30 dark:hover:bg-success-900/50 px-2.5 py-1 text-xs font-bold text-success-300 transition" title="Copiar texto para colar no chat de suporte">
                  <svg class="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 5H6a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2v-1M8 5a2 2 0 002 2h2a2 2 0 002-2M8 5a2 2 0 012-2h2a2 2 0 012 2m0 0h2a2 2 0 012 2v3m2 4H10m0 0l3-3m-3 3l3 3"/></svg>
                  <span id="fiflowResKitCopyText">Copiar texto</span>
                </button>
              </div>
            </div>
            <textarea id="fiflowResKitMessageText" rows="4" class="w-full rounded-xl border border-bgray-300 bg-white p-3 text-xs leading-relaxed font-sans text-bgray-800 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white transition resize-y"></textarea>
            <p class="mt-1 text-[11px] text-bgray-500 dark:text-bgray-50">Edite livremente antes de enviar no canal de atendimento, SAC, chat de suporte ou Reclame Aqui.</p>
          </div>

          <!-- 3. Atalho de Cancelamento -->
          <div class="rounded-xl border border-bgray-200 bg-bgray-50/60 p-3 dark:border-darkblack-400 dark:bg-darkblack-500">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span class="text-xs font-bold text-bgray-900 dark:text-white">Atalho de Cancelamento / SAC</span>
                <p class="text-[11px] text-bgray-500 dark:text-bgray-50">Abre o portal oficial de gerenciamento ou página de suporte</p>
              </div>
              <a id="fiflowResKitCancelLink" href="#" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1.5 rounded-lg border border-bgray-300 bg-white px-3 py-1.5 text-xs font-bold text-bgray-800 hover:bg-bgray-100 dark:border-darkblack-400 dark:bg-darkblack-600 dark:text-white dark:hover:bg-darkblack-400 transition">
                <svg class="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"/></svg>
                <span>Abrir página de cancelamento &rarr;</span>
              </a>
            </div>
          </div>

          <!-- 4. Botões de Ação Final (Marcar como Cancelado / Economizado) -->
          <div class="flex items-center gap-2.5 border-t border-bgray-200 pt-3.5 dark:border-darkblack-400">
            <button type="button" id="fiflowResKitDismiss" class="flex-1 rounded-xl border border-bgray-300 py-2.5 text-xs font-semibold text-bgray-700 hover:bg-bgray-50 dark:border-darkblack-400 dark:text-white dark:hover:bg-darkblack-500 transition">
              Fechar
            </button>
            <button type="button" id="fiflowResKitMarkSavedBtn" class="flex-[1.5] rounded-xl bg-success-300 py-2.5 text-xs font-bold text-white hover:bg-success-400 shadow-sm transition flex items-center justify-center gap-2">
              <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 13l4 4L19 7"/></svg>
              <span>Marcar como Cancelado / Economizado</span>
            </button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    const closeModal = () => {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    };

    document.getElementById('fiflowResKitClose').onclick = closeModal;
    document.getElementById('fiflowResKitDismiss').onclick = closeModal;
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });

    return modal;
  }

  function openResolutionKitModal(tx, leak) {
    if (!tx) {
      showToast('Lançamento não encontrado.', 'error');
      return;
    }

    const modal = ensureResolutionKitModal();
    modal.classList.remove('hidden');
    modal.classList.add('flex');

    const allTxs = (state.analytics && Array.isArray(state.analytics.transactions))
      ? state.analytics.transactions
      : (state.store?.transactions || []);

    const effectiveLeak = leak || (global.FiFlowSelectors?.detectFinancialLeak
      ? global.FiFlowSelectors.detectFinancialLeak(tx, allTxs)
      : null) || {
      type: 'subscription',
      categoryLabel: 'Assinatura',
      badgeText: 'Assinatura',
      badgeCls: 'bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/40',
      cleanName: global.FiFlowSelectors?.cleanBankDescription ? global.FiFlowSelectors.cleanBankDescription(tx.description || tx.cat).cleanName : (tx.description || 'Assinatura'),
      rawName: tx.description || tx.cat || '',
      amount: Math.abs(Number(tx.signedDisplayAmount ?? tx.amount ?? tx.valor) || 0),
      annualImpact: Math.round(Math.abs(Number(tx.signedDisplayAmount ?? tx.amount ?? tx.valor) || 0) * 12 * 100) / 100,
      isRecurrent: true,
      note: 'Assinatura recorrente identificada'
    };

    const titleEl = document.getElementById('fiflowResKitTitle');
    const subtitleEl = document.getElementById('fiflowResKitSubtitle');
    const badgeEl = document.getElementById('fiflowResKitBadge');
    const cleanNameEl = document.getElementById('fiflowResKitCleanName');
    const metaEl = document.getElementById('fiflowResKitMeta');
    const impactLabelEl = document.getElementById('fiflowResKitImpactLabel');
    const annualValEl = document.getElementById('fiflowResKitAnnualVal');
    const singleValEl = document.getElementById('fiflowResKitSingleVal');
    const messageArea = document.getElementById('fiflowResKitMessageText');
    const cancelLink = document.getElementById('fiflowResKitCancelLink');
    const copyBtn = document.getElementById('fiflowResKitCopyBtn');
    const copyTextSpan = document.getElementById('fiflowResKitCopyText');
    const aiRefineBtn = document.getElementById('fiflowResKitAiRefineBtn');
    const markSavedBtn = document.getElementById('fiflowResKitMarkSavedBtn');

    if (titleEl) {
      titleEl.textContent = effectiveLeak.type === 'bank_fee'
        ? 'Estorno de Tarifa Bancária'
        : (effectiveLeak.type === 'interest_tax' ? 'Contestação de Juros / IOF' : 'Cancelamento de Assinatura');
    }
    if (subtitleEl) {
      subtitleEl.textContent = effectiveLeak.type === 'bank_fee'
        ? 'Solicite devolução fundamentada na Resolução Bacen 3.919 e no CDC'
        : (effectiveLeak.type === 'interest_tax' ? 'Revise e conteste encargos abusivos ou débitos moratórios' : 'Encerre assinaturas e recupere seu orçamento anual');
    }
    if (badgeEl) {
      badgeEl.textContent = effectiveLeak.categoryLabel || 'Assinatura';
      badgeEl.className = `inline-block rounded-full px-2.5 py-0.5 text-[11px] font-bold ${effectiveLeak.badgeCls}`;
    }
    if (cleanNameEl) cleanNameEl.textContent = effectiveLeak.cleanName || tx.description || 'Serviço';
    if (metaEl) {
      metaEl.textContent = `${tx.bankName || 'Instituição'} • ${formatDateBR(tx.dateStr || tx.date)} • Descrição original: "${effectiveLeak.rawName || tx.description || ''}"`;
    }
    if (impactLabelEl) {
      impactLabelEl.textContent = effectiveLeak.isRecurrent ? 'Economia Anualizada Potencial' : 'Impacto Financeiro Direto';
    }
    if (annualValEl) {
      annualValEl.textContent = effectiveLeak.isRecurrent
        ? `${formatBRL(effectiveLeak.annualImpact)}/ano`
        : formatBRL(effectiveLeak.annualImpact);
    }
    if (singleValEl) {
      singleValEl.textContent = effectiveLeak.isRecurrent
        ? `${formatBRL(effectiveLeak.amount)} por cobrança`
        : 'Cobrança pontual identificada';
    }

    if (messageArea) {
      messageArea.value = generateLegalMessageTemplate(tx, effectiveLeak);
    }

    if (cancelLink) {
      cancelLink.href = getCancellationUrl(effectiveLeak.cleanName, effectiveLeak.rawName);
    }

    if (copyBtn) {
      copyBtn.onclick = async () => {
        const text = messageArea?.value || '';
        try {
          await navigator.clipboard.writeText(text);
          if (copyTextSpan) copyTextSpan.textContent = 'Copiado!';
          showToast('Notificação copiada para a área de transferência!', 'success');
          setTimeout(() => {
            if (copyTextSpan) copyTextSpan.textContent = 'Copiar texto';
          }, 2500);
        } catch {
          showToast('Selecione e copie o texto manualmente.', 'info');
        }
      };
    }

    if (aiRefineBtn) {
      aiRefineBtn.onclick = async () => {
        if (!messageArea) return;
        const currentMsg = messageArea.value.trim();
        aiRefineBtn.disabled = true;
        const prevHtml = aiRefineBtn.innerHTML;
        aiRefineBtn.innerHTML = `
          <svg class="h-3.5 w-3.5 animate-spin text-amber-500" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path></svg>
          <span>Refinando...</span>
        `;
        try {
          const resp = await fetch('/api/ai/assistant', {
            method: 'POST',
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
              message: `Você é um advogado especialista em Direito do Consumidor e Bancário brasileiro. Refine a seguinte notificação formal para torná-la extremamente concisa, assertiva, irrefutável e profissional, mantendo as citações legais do CDC e da Resolução 3.919 Bacen:\n\n"${currentMsg}"\n\nResponda APENAS com a mensagem jurídica refinada, sem introdução, explicações ou notas complementares.`,
              mode: 'agent'
            })
          });
          const data = await resp.json().catch(() => ({}));
          if (resp.ok && data?.reply) {
            messageArea.value = data.reply.trim();
            showToast('Mensagem refinada com sucesso pelo Copiloto IA!', 'success');
          } else {
            showToast('Refinamento local padrão mantido.', 'info');
          }
        } catch (e) {
          showToast('Refinamento local padrão mantido.', 'info');
        } finally {
          aiRefineBtn.disabled = false;
          aiRefineBtn.innerHTML = prevHtml;
        }
      };
    }

    if (markSavedBtn) {
      markSavedBtn.onclick = async () => {
        const savedAmount = Math.max(0.01, Number(effectiveLeak.annualImpact || (effectiveLeak.amount * 12)) || 0);

        // Sem acumular saldos antigos de localStorage (podem conter crédito
        // fictício): o total exibido é só o retornado pelo servidor, que
        // soma apenas economias com confirmação explícita registrada.
        let serverVaultTotal = null;
        try {
          const resp = await fetch('/api/oaas', {
            method: 'POST',
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
              action: 'save_vault',
              title: `Cancelamento / Estorno: ${effectiveLeak.cleanName}`,
              categoryName: effectiveLeak.categoryLabel,
              monthlyAmount: round2(effectiveLeak.amount),
              annualizedAmount: round2(savedAmount),
              actionType: effectiveLeak.type === 'bank_fee' ? 'fee_refund' : (effectiveLeak.type === 'interest_tax' ? 'interest_avoided' : 'subscription_cancel'),
              sourceTransactionId: tx.id || null,
              details: {
                cleanName: effectiveLeak.cleanName,
                rawDescription: effectiveLeak.rawName || tx.description,
                date: tx.date
              }
            })
          });
          const data = await resp.json().catch(() => null);
          if (resp.ok && data?.totalAnnualized !== undefined) {
            serverVaultTotal = Number(data.totalAnnualized) || 0;
          }
        } catch { }

        window.dispatchEvent(new CustomEvent('fiflow:ai-savings-updated', {
          detail: { total: serverVaultTotal, amount: savedAmount, item: tx, leak: effectiveLeak }
        }));

        const vaultEl = document.getElementById('fiflow-ai-savings-vault');
        if (vaultEl && serverVaultTotal !== null) {
          vaultEl.textContent = formatBRL(serverVaultTotal);
        }

        showToast(`🎉 Economia de ${formatBRL(savedAmount)}${effectiveLeak.isRecurrent ? '/ano' : ''} garantida no seu Cofre FiFlow!`, 'success');
        modal.classList.add('hidden');
        modal.classList.remove('flex');
      };
    }
  }

  // Exporta globalmente para fácil acesso e testes
  global.openResolutionKitModal = openResolutionKitModal;

  // ==================== RAIO-X DE VAZAMENTOS (OPEN FINANCE 90 DIAS) ====================
  function ensureLeakRadarModal() {
    let modal = document.getElementById('fiflowLeakRadarModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'fiflowLeakRadarModal';
    modal.className = 'fixed inset-0 z-50 hidden items-center justify-center overflow-y-auto bg-black/60 p-4 transition-all duration-300 backdrop-blur-sm';
    modal.innerHTML = `
      <div class="relative w-full max-w-2xl my-auto rounded-2xl bg-white p-6 shadow-2xl dark:bg-darkblack-600 border border-bgray-200 dark:border-darkblack-400 max-h-[92vh] flex flex-col">
        <!-- Cabeçalho -->
        <div class="mb-4 flex items-center justify-between border-b border-bgray-200 pb-3 dark:border-darkblack-400 shrink-0">
          <div class="flex items-center gap-3">
            <div class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 text-amber-600 dark:bg-amber-400/10 dark:text-amber-400">
              <svg class="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z" />
              </svg>
            </div>
            <div>
              <div class="flex items-center gap-2">
                <h3 class="text-lg font-bold text-bgray-900 dark:text-white">Raio-X de Vazamentos Financeiros (90 Dias)</h3>
                <span class="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">Open Finance</span>
              </div>
              <p class="text-xs text-bgray-500 dark:text-bgray-50">Diagnóstico proativo em tempo real sobre seu extrato bancário sincronizado</p>
            </div>
          </div>
          <button type="button" id="fiflowLeakRadarClose" class="flex h-9 w-9 items-center justify-center rounded-xl bg-bgray-100 text-bgray-700 hover:bg-bgray-200 dark:bg-darkblack-500 dark:text-white transition" aria-label="Fechar modal Raio-X">
            <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>
          </button>
        </div>

        <!-- Conteúdo Rolável -->
        <div class="space-y-4 overflow-y-auto pr-1 flex-1">
          <!-- Card Hero de Economia Anual -->
          <div class="rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50/90 to-emerald-50/70 p-5 dark:border-amber-800/40 dark:from-amber-950/30 dark:to-emerald-950/20">
            <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <span class="inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-bold text-amber-700 dark:bg-amber-400/10 dark:text-amber-300">
                  <span class="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse"></span>
                  Potencial de Economia Detectado
                </span>
                <p class="mt-2 text-sm text-bgray-700 dark:text-bgray-50">
                  Encontramos <strong id="fiflowLeakTotalSavings" class="text-2xl font-black text-amber-600 dark:text-amber-400 tabular-nums">R$ 0,00</strong><span class="text-base font-bold text-amber-600 dark:text-amber-400">/ano</span> em potencial de economia no seu extrato.
                </p>
              </div>
              <div class="shrink-0 rounded-xl bg-white/80 p-3 text-right backdrop-blur dark:bg-darkblack-500/80 border border-bgray-200 dark:border-darkblack-400">
                <p class="text-[11px] font-semibold text-bgray-500 dark:text-bgray-50">Antes vs. Depois do FiFlow</p>
                <p id="fiflowLeakComparisonText" class="mt-0.5 text-xs font-bold text-success-300">Primeiro diagnóstico registrado</p>
              </div>
            </div>
          </div>

          <!-- 3 Pilares -->
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <!-- Pilar 1: Tarifas e Juros -->
            <div class="rounded-xl border border-bgray-200 bg-bgray-50 p-3.5 dark:border-darkblack-400 dark:bg-darkblack-500">
              <div class="flex items-center justify-between">
                <span class="text-xs font-semibold text-bgray-500 dark:text-bgray-50">Tarifas & Juros (90d)</span>
                <span class="text-rose-500 dark:text-rose-400 text-xs font-bold" id="fiflowLeakFeesCount">0 itens</span>
              </div>
              <p class="mt-1 text-lg font-black text-bgray-900 dark:text-white tabular-nums" id="fiflowLeakPillarFees">R$ 0,00</p>
              <p class="mt-1 text-[11px] text-bgray-500 dark:text-bgray-50">Tarifas de conta, TED/DOC, IOF e juros passíveis de isenção ou estorno</p>
            </div>

            <!-- Pilar 2: Assinaturas Recorrentes -->
            <div class="rounded-xl border border-bgray-200 bg-bgray-50 p-3.5 dark:border-darkblack-400 dark:bg-darkblack-500">
              <div class="flex items-center justify-between">
                <span class="text-xs font-semibold text-bgray-500 dark:text-bgray-50">Assinaturas (Anual)</span>
                <span class="text-amber-600 dark:text-amber-400 text-xs font-bold" id="fiflowLeakSubsCount">0 ativas</span>
              </div>
              <p class="mt-1 text-lg font-black text-bgray-900 dark:text-white tabular-nums" id="fiflowLeakPillarSubs">R$ 0,00/ano</p>
              <p class="mt-1 text-[11px] text-bgray-500 dark:text-bgray-50">Custo anualizado total de serviços recorrentes e streamings</p>
            </div>

            <!-- Pilar 3: Gastos Formiga -->
            <div class="rounded-xl border border-bgray-200 bg-bgray-50 p-3.5 dark:border-darkblack-400 dark:bg-darkblack-500">
              <div class="flex items-center justify-between">
                <span class="text-xs font-semibold text-bgray-500 dark:text-bgray-50">Gastos Formiga (90d)</span>
                <span class="text-blue-500 dark:text-blue-400 text-xs font-bold" id="fiflowLeakMicroCount">0 compras</span>
              </div>
              <p class="mt-1 text-lg font-black text-bgray-900 dark:text-white tabular-nums" id="fiflowLeakPillarMicro">R$ 0,00</p>
              <p class="mt-1 text-[11px] text-bgray-500 dark:text-bgray-50">Lançamentos ≤ R$ 40 que somados geram um dreno expressivo</p>
            </div>
          </div>

          <!-- Ações Priorizadas -->
          <div>
            <div class="mb-2 flex items-center justify-between">
              <h4 class="text-sm font-bold text-bgray-900 dark:text-white">Ações Recomendadas de Alto Impacto</h4>
              <span class="text-xs text-bgray-500 dark:text-bgray-50">Priorizadas por economia potencial</span>
            </div>
            <div id="fiflowLeakActionsList" class="space-y-2.5">
              <!-- Injetado dinamicamente -->
            </div>
          </div>
        </div>

        <!-- Rodapé -->
        <div class="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-bgray-200 pt-3 dark:border-darkblack-400 shrink-0">
          <button type="button" id="fiflowLeakSaveSnapshotBtn" class="inline-flex items-center gap-1.5 rounded-xl border border-bgray-300 px-3.5 py-2 text-xs font-semibold text-bgray-700 hover:bg-bgray-100 dark:border-darkblack-400 dark:text-bgray-50 dark:hover:bg-darkblack-500 transition">
            <svg class="h-4 w-4 text-bgray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M8 7H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-3m-1 4l-3 3m0 0l-3-3m3 3V4"/></svg>
            Salvar Snapshot no Histórico
          </button>
          <div class="flex items-center gap-2">
            <button type="button" id="fiflowLeakDoneBtn" class="rounded-xl bg-success-300 px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-success-400 transition">
              Concluir Diagnóstico
            </button>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    const closeModal = () => {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    };

    document.getElementById('fiflowLeakRadarClose')?.addEventListener('click', closeModal);
    document.getElementById('fiflowLeakDoneBtn')?.addEventListener('click', closeModal);
    modal.addEventListener('click', (ev) => {
      if (ev.target === modal) closeModal();
    });

    return modal;
  }

  function openLeakRadarModal(store, analytics) {
    const modal = ensureLeakRadarModal();
    modal.classList.remove('hidden');
    modal.classList.add('flex');

    const eff = getEffectiveAnalytics(store || state.store, analytics || state.analytics);
    const targetModel = eff?.model || store || state.store;

    const data = global.FiFlowSelectors?.computeLeakRadar90Days
      ? global.FiFlowSelectors.computeLeakRadar90Days(targetModel)
      : {
        totalAnnualSavings: 0,
        feesQuarterly: 0,
        feesCount: 0,
        subscriptionsAnnualized: 0,
        subscriptionsCount: 0,
        microtransactionsQuarterly: 0,
        microtransactionsCount: 0,
        actions: []
      };

    const totalSavingsEl = document.getElementById('fiflowLeakTotalSavings');
    const compTextEl = document.getElementById('fiflowLeakComparisonText');
    const feesPillarEl = document.getElementById('fiflowLeakPillarFees');
    const feesCountEl = document.getElementById('fiflowLeakFeesCount');
    const subsPillarEl = document.getElementById('fiflowLeakPillarSubs');
    const subsCountEl = document.getElementById('fiflowLeakSubsCount');
    const microPillarEl = document.getElementById('fiflowLeakPillarMicro');
    const microCountEl = document.getElementById('fiflowLeakMicroCount');
    const actionsListEl = document.getElementById('fiflowLeakActionsList');
    const saveSnapshotBtn = document.getElementById('fiflowLeakSaveSnapshotBtn');

    if (totalSavingsEl) totalSavingsEl.textContent = formatBRL(data.totalAnnualSavings);
    if (feesPillarEl) feesPillarEl.textContent = formatBRL(data.feesQuarterly);
    if (feesCountEl) feesCountEl.textContent = `${data.feesCount} ${data.feesCount === 1 ? 'item' : 'itens'}`;
    if (subsPillarEl) subsPillarEl.textContent = `${formatBRL(data.subscriptionsAnnualized)}/ano`;
    if (subsCountEl) subsCountEl.textContent = `${data.subscriptionsCount} ${data.subscriptionsCount === 1 ? 'ativa' : 'ativas'}`;
    if (microPillarEl) microPillarEl.textContent = formatBRL(data.microtransactionsQuarterly);
    if (microCountEl) microCountEl.textContent = `${data.microtransactionsCount} ${data.microtransactionsCount === 1 ? 'compra' : 'compras'}`;

    // Comparativo com snapshot anterior
    let prevSnapshot = null;
    try {
      const rawSnap = localStorage.getItem('fiFlow_leak_radar_snapshot');
      if (rawSnap) prevSnapshot = JSON.parse(rawSnap);
    } catch { }

    if (compTextEl) {
      if (prevSnapshot && typeof prevSnapshot.totalAnnualSavings === 'number') {
        const diff = Math.round((data.totalAnnualSavings - prevSnapshot.totalAnnualSavings) * 100) / 100;
        const prevDate = prevSnapshot.dateStr ? formatDateBR(prevSnapshot.dateStr) : 'anterior';
        if (diff < -5) {
          compTextEl.textContent = `Economia ampliada em ${formatBRL(Math.abs(diff))}/ano vs. ${prevDate}`;
          compTextEl.className = 'mt-0.5 text-xs font-bold text-success-300';
        } else if (diff > 5) {
          compTextEl.textContent = `+${formatBRL(diff)} em novos vazamentos vs. ${prevDate}`;
          compTextEl.className = 'mt-0.5 text-xs font-bold text-amber-500';
        } else {
          compTextEl.textContent = `Estável em relação a ${prevDate}`;
          compTextEl.className = 'mt-0.5 text-xs font-bold text-bgray-500 dark:text-bgray-50';
        }
      } else {
        compTextEl.textContent = 'Primeiro diagnóstico registrado hoje';
        compTextEl.className = 'mt-0.5 text-xs font-bold text-success-300';
      }
    }

    if (saveSnapshotBtn) {
      saveSnapshotBtn.onclick = () => {
        try {
          const snapshot = {
            timestamp: Date.now(),
            dateStr: new Date().toISOString().slice(0, 10),
            totalAnnualSavings: data.totalAnnualSavings,
            feesTotal: data.feesQuarterly,
            subsAnnual: data.subscriptionsAnnualized,
            microQuarterly: data.microtransactionsQuarterly
          };
          localStorage.setItem('fiFlow_leak_radar_snapshot', JSON.stringify(snapshot));

          // Persistência relacional direta no Supabase (tabela financial_xray_snapshots)
          fetch('/api/oaas', {
            method: 'POST',
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
              action: 'save_xray',
              feesQuarterly: data.feesQuarterly,
              subscriptionsAnnualized: data.subscriptionsAnnualized,
              microQuarterly: data.microtransactionsQuarterly,
              totalAnnualSavings: data.totalAnnualSavings,
              idleCash: 0,
              idleCashMonthlyLoss: 0,
              actionsPayload: data.actions || []
            })
          }).catch(() => { });

          if (compTextEl) {
            compTextEl.textContent = `Snapshot salvo em ${formatDateBR(snapshot.dateStr)}`;
            compTextEl.className = 'mt-0.5 text-xs font-bold text-success-300';
          }
          showToast('Snapshot de vazamentos salvo com sucesso no seu histórico!', 'success');
        } catch {
          showToast('Falha ao salvar snapshot no navegador.', 'error');
        }
      };
    }

    // Renderiza até 3 ações recomendadas
    if (actionsListEl) {
      if (!data.actions || data.actions.length === 0) {
        actionsListEl.innerHTML = `
          <div class="rounded-xl border border-dashed border-bgray-200 p-4 text-center text-xs text-bgray-500 dark:border-darkblack-400 dark:text-bgray-50">
            Nenhum vazamento financeiro crítico identificado nos últimos 90 dias. Parabéns pelo controle!
          </div>
        `;
      } else {
        actionsListEl.innerHTML = data.actions.map((act) => {
          const priorityCls = act.priority === 'P1'
            ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300'
            : (act.priority === 'P2'
              ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'
              : 'bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300');
          return `
            <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-bgray-200 bg-white p-3.5 dark:border-darkblack-400 dark:bg-darkblack-500 transition hover:border-amber-300 dark:hover:border-amber-600">
              <div class="min-w-0 flex-1">
                <div class="flex items-center gap-2">
                  <span class="rounded px-2 py-0.5 text-[11px] font-bold ${priorityCls}">${escapeHtml(act.priority)}</span>
                  <h5 class="text-sm font-bold text-bgray-900 dark:text-white truncate">${escapeHtml(act.title)}</h5>
                </div>
                <p class="mt-1 text-xs text-bgray-600 dark:text-bgray-50">${escapeHtml(act.description)}</p>
                <p class="mt-1 text-xs font-semibold text-amber-600 dark:text-amber-400">Economia potencial: <strong>${formatBRL(act.savingsValue)}</strong></p>
              </div>
              <div class="flex items-center gap-2 shrink-0">
                <button type="button" data-leak-copilot="${escapeHtml(act.copilotPrompt || '')}"
                  class="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white transition shadow-sm">
                  <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z"/></svg>
                  Copiloto IA
                </button>
              </div>
            </div>
          `;
        }).join('');

        actionsListEl.querySelectorAll('button[data-leak-copilot]').forEach((btn) => {
          btn.onclick = () => {
            const prompt = btn.getAttribute('data-leak-copilot');
            modal.classList.add('hidden');
            modal.classList.remove('flex');
            if (global.FiFlowAiChat && document.getElementById('fiflow-ai-chat-card')) {
              global.FiFlowAiChat.openWithPrompt(prompt, { immediate: true });
            } else {
              window.location.href = `index.html?copilotPrompt=${encodeURIComponent(prompt)}`;
            }
          };
        });
      }
    }
  }

  // ==================== PACOTE DO CONTADOR E RELATÓRIO IRPF (DOCUMENTOS) ====================
  function ensureAccountantPrintModal() {
    let modal = document.getElementById('fiflowAccountantPrintModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'fiflowAccountantPrintModal';
    modal.className = 'fixed inset-0 z-50 hidden items-center justify-center overflow-y-auto bg-black/60 p-4 transition-all duration-300 backdrop-blur-sm print:p-0 print:bg-white print:static';
    modal.innerHTML = `
      <div class="relative w-full max-w-4xl my-auto rounded-2xl bg-white p-6 shadow-2xl dark:bg-darkblack-600 border border-bgray-200 dark:border-darkblack-400 max-h-[92vh] flex flex-col print:max-h-none print:shadow-none print:border-none print:p-0">
        <!-- Cabeçalho (Oculto na impressão) -->
        <div class="mb-4 flex items-center justify-between border-b border-bgray-200 pb-3 dark:border-darkblack-400 shrink-0 print:hidden">
          <div class="flex items-center gap-3">
            <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-success-50 text-success-300 dark:bg-success-300/10">
              <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 17v-2m3 2v-4m3 4v-6m2 10H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
            </div>
            <div>
              <h3 class="text-lg font-bold text-bgray-900 dark:text-white">Relatório Fiscal e Pacote Contábil</h3>
              <p class="text-xs text-bgray-500 dark:text-bgray-50">Separação PF vs. PJ, despesas dedutíveis do IRPF e saldos consolidados</p>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <button type="button" id="fiflowAccountantPrintTriggerBtn" class="flex items-center gap-1.5 rounded-xl bg-success-300 px-4 py-2 text-xs font-bold text-white shadow hover:bg-success-400 transition">
              <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z"/></svg>
              Imprimir / Salvar PDF
            </button>
            <button type="button" id="fiflowAccountantPrintClose" class="flex h-9 w-9 items-center justify-center rounded-xl bg-bgray-100 text-bgray-700 hover:bg-bgray-200 dark:bg-darkblack-500 dark:text-white transition" aria-label="Fechar modal de impressão">
              <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>
            </button>
          </div>
        </div>

        <!-- Área de Conteúdo Imprimível -->
        <div id="fiflowAccountantPrintContent" class="space-y-6 overflow-y-auto pr-1 flex-1 print:overflow-visible">
          <!-- Injetado dinamicamente -->
        </div>
      </div>
    `;

    document.body.appendChild(modal);

    const closeModal = () => {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    };

    document.getElementById('fiflowAccountantPrintClose')?.addEventListener('click', closeModal);
    document.getElementById('fiflowAccountantPrintTriggerBtn')?.addEventListener('click', () => {
      window.print();
    });
    modal.addEventListener('click', (ev) => {
      if (ev.target === modal) closeModal();
    });

    return modal;
  }

  function openAccountantPrintModal(store, analytics) {
    const modal = ensureAccountantPrintModal();
    modal.classList.remove('hidden');
    modal.classList.add('flex');

    const eff = getEffectiveAnalytics(store || state.store, analytics || state.analytics);
    const targetModel = eff?.model || store || state.store;
    const year = new Date().getFullYear();

    const data = global.FiFlowSelectors?.buildAccountantPackageData
      ? global.FiFlowSelectors.buildAccountantPackageData(targetModel, { year, txScopesMap: state.store?.txScopesMap })
      : null;

    const contentEl = document.getElementById('fiflowAccountantPrintContent');
    if (!contentEl) return;

    if (!data) {
      contentEl.innerHTML = `<p class="p-6 text-center text-sm text-bgray-500">Dados não disponíveis para geração do relatório.</p>`;
      return;
    }

    contentEl.innerHTML = `
      <!-- Cabeçalho Fiscal -->
      <div class="border-b border-bgray-200 pb-4 dark:border-darkblack-400">
        <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 class="text-xl font-black text-bgray-900 dark:text-white">FiFlow V2 • Relatório Fiscal & Pacote do Contador</h2>
            <p class="text-xs text-bgray-500 dark:text-bgray-50 mt-0.5">Demostrativo Financeiro Integrado — Open Finance Brasil</p>
          </div>
          <div class="text-right text-xs text-bgray-600 dark:text-bgray-50">
            <p><strong>Exercício Fiscal:</strong> ${escapeHtml(String(data.year))}</p>
            <p><strong>Emissão:</strong> ${formatDateBR(new Date().toISOString().slice(0, 10))}</p>
          </div>
        </div>
        <div class="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs bg-bgray-50 dark:bg-darkblack-500 p-3 rounded-xl border border-bgray-200 dark:border-darkblack-400">
          <p><span class="text-bgray-500 dark:text-bgray-50">Titular da Conta:</span> <strong class="text-bgray-900 dark:text-white">${escapeHtml(data.titularName)}</strong></p>
          <p><span class="text-bgray-500 dark:text-bgray-50">Documento:</span> <strong class="text-bgray-900 dark:text-white">${escapeHtml(data.titularDoc)}</strong></p>
        </div>
      </div>

      <!-- Resumo Executivo em 4 KPIs -->
      <div>
        <h4 class="text-xs font-bold uppercase tracking-wider text-bgray-500 dark:text-bgray-50 mb-2.5">Resumo Consolidado Anual</h4>
        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div class="p-3 rounded-xl bg-blue-50/60 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-900/40">
            <p class="text-[11px] font-semibold text-blue-700 dark:text-blue-300">Receitas Pessoais (PF)</p>
            <p class="text-base font-black text-blue-800 dark:text-blue-200 mt-1 tabular-nums">${formatBRL(data.incomes.totalPf)}</p>
            <p class="text-[10px] text-bgray-500 dark:text-bgray-50 mt-0.5">${data.incomes.countPf} entradas</p>
          </div>
          <div class="p-3 rounded-xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/40">
            <p class="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">Receitas PJ / Profissional</p>
            <p class="text-base font-black text-emerald-800 dark:text-emerald-200 mt-1 tabular-nums">${formatBRL(data.incomes.totalPj)}</p>
            <p class="text-[10px] text-bgray-500 dark:text-bgray-50 mt-0.5">${data.incomes.countPj} entradas</p>
          </div>
          <div class="p-3 rounded-xl bg-rose-50/60 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-900/40">
            <p class="text-[11px] font-semibold text-rose-700 dark:text-rose-300">Despesas Operacionais PJ</p>
            <p class="text-base font-black text-rose-800 dark:text-rose-200 mt-1 tabular-nums">${formatBRL(data.expensesPj.total)}</p>
            <p class="text-[10px] text-bgray-500 dark:text-bgray-50 mt-0.5">${data.expensesPj.count} pagamentos</p>
          </div>
          <div class="p-3 rounded-xl bg-purple-50/60 dark:bg-purple-950/20 border border-purple-200 dark:border-purple-900/40">
            <p class="text-[11px] font-semibold text-purple-700 dark:text-purple-300">Dedutíveis IRPF (PF)</p>
            <p class="text-base font-black text-purple-800 dark:text-purple-200 mt-1 tabular-nums">${formatBRL(data.deductibleIrpf.total)}</p>
            <p class="text-[10px] text-bgray-500 dark:text-bgray-50 mt-0.5">${data.deductibleIrpf.count} deduções</p>
          </div>
        </div>
      </div>

      <!-- Saldos Bancários Consolidados -->
      <div>
        <h4 class="text-xs font-bold uppercase tracking-wider text-bgray-500 dark:text-bgray-50 mb-2">Saldos Bancários Consolidados</h4>
        <div class="overflow-x-auto rounded-xl border border-bgray-200 dark:border-darkblack-400">
          <table class="w-full text-left text-xs">
            <thead class="bg-bgray-100 text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50">
              <tr>
                <th class="p-2.5 font-bold">Instituição</th>
                <th class="p-2.5 font-bold">Conta</th>
                <th class="p-2.5 font-bold">Tipo</th>
                <th class="p-2.5 font-bold text-right">Saldo Atual (R$)</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-bgray-100 dark:divide-darkblack-400">
              ${data.bankAccounts.map((acc) => `
                <tr class="text-bgray-900 dark:text-white">
                  <td class="p-2.5 font-semibold">${escapeHtml(acc.bankName)}</td>
                  <td class="p-2.5">${escapeHtml(acc.accountName)}</td>
                  <td class="p-2.5 text-bgray-500 dark:text-bgray-50">${escapeHtml(acc.type)}</td>
                  <td class="p-2.5 text-right font-bold tabular-nums">${formatBRL(acc.balance)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <!-- Despesas Dedutíveis IRPF Detalhadas -->
      <div>
        <div class="flex items-center justify-between mb-2">
          <h4 class="text-xs font-bold uppercase tracking-wider text-bgray-500 dark:text-bgray-50">Despesas Pessoais Dedutíveis IRPF (Saúde, Educação, PGBL)</h4>
          <span class="text-xs font-bold text-purple-600 dark:text-purple-400">${formatBRL(data.deductibleIrpf.total)}</span>
        </div>
        <div class="overflow-x-auto rounded-xl border border-bgray-200 dark:border-darkblack-400">
          <table class="w-full text-left text-xs">
            <thead class="bg-bgray-100 text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50">
              <tr>
                <th class="p-2.5 font-bold">Data</th>
                <th class="p-2.5 font-bold">Subtipo</th>
                <th class="p-2.5 font-bold">Estabelecimento / Descrição</th>
                <th class="p-2.5 font-bold">Banco</th>
                <th class="p-2.5 font-bold text-right">Valor (R$)</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-bgray-100 dark:divide-darkblack-400">
              ${data.deductibleIrpf.list.length === 0 ? `
                <tr><td colspan="5" class="p-4 text-center text-bgray-500">Nenhuma despesa dedutível identificada no período.</td></tr>
              ` : data.deductibleIrpf.list.slice(0, 30).map((t) => `
                <tr class="text-bgray-900 dark:text-white">
                  <td class="p-2.5">${formatDateBR(t.dateStr)}</td>
                  <td class="p-2.5"><span class="rounded bg-purple-100 dark:bg-purple-900/30 px-1.5 py-0.5 text-[10px] font-bold text-purple-700 dark:text-purple-300">${escapeHtml(t.subType || 'Dedutível')}</span></td>
                  <td class="p-2.5 font-medium">${escapeHtml(t.description || t.cat)}</td>
                  <td class="p-2.5 text-bgray-500 dark:text-bgray-50">${escapeHtml(t.bankName || '')}</td>
                  <td class="p-2.5 text-right font-bold text-purple-600 dark:text-purple-400 tabular-nums">${formatBRL(t.amount)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <!-- Resumo Mensal Consolidado -->
      <div>
        <h4 class="text-xs font-bold uppercase tracking-wider text-bgray-500 dark:text-bgray-50 mb-2">Demonstrativo Mensal Consolidado</h4>
        <div class="overflow-x-auto rounded-xl border border-bgray-200 dark:border-darkblack-400">
          <table class="w-full text-left text-xs">
            <thead class="bg-bgray-100 text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50">
              <tr>
                <th class="p-2.5 font-bold">Mês</th>
                <th class="p-2.5 font-bold text-right">Receitas PF</th>
                <th class="p-2.5 font-bold text-right">Receitas PJ</th>
                <th class="p-2.5 font-bold text-right">Despesas PJ</th>
                <th class="p-2.5 font-bold text-right">Dedutíveis IRPF</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-bgray-100 dark:divide-darkblack-400">
              ${data.monthlySummary.map((m) => `
                <tr class="text-bgray-900 dark:text-white">
                  <td class="p-2.5 font-semibold">${escapeHtml(m.month)}</td>
                  <td class="p-2.5 text-right tabular-nums">${formatBRL(m.incomePf)}</td>
                  <td class="p-2.5 text-right tabular-nums text-emerald-600 dark:text-emerald-400">${formatBRL(m.incomePj)}</td>
                  <td class="p-2.5 text-right tabular-nums text-rose-600 dark:text-rose-400">${formatBRL(m.expensesPj)}</td>
                  <td class="p-2.5 text-right tabular-nums text-purple-600 dark:text-purple-400 font-bold">${formatBRL(m.deductibleIrpf)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  function downloadAccountantPackageCSV(store, analytics) {
    const eff = getEffectiveAnalytics(store || state.store, analytics || state.analytics);
    const targetModel = eff?.model || store || state.store;
    const year = new Date().getFullYear();

    const data = global.FiFlowSelectors?.buildAccountantPackageData
      ? global.FiFlowSelectors.buildAccountantPackageData(targetModel, { year, txScopesMap: state.store?.txScopesMap })
      : null;

    if (!data) {
      showToast('Dados contábeis insuficientes para exportação.', 'error');
      return;
    }

    const lines = [];

    // Seção 1: Identificação
    lines.push('=== FIFLOW V2 - PACOTE CONTÁBIL E FISCAL ===');
    lines.push(`Titular;${data.titularName}`);
    lines.push(`Documento;${data.titularDoc}`);
    lines.push(`Ano-Calendário;${data.year}`);
    lines.push(`Data de Emissão;${formatDateBR(new Date().toISOString().slice(0, 10))}`);
    lines.push('');

    // Seção 2: Saldos Bancários Consolidados
    lines.push('=== SALDOS BANCÁRIOS CONSOLIDADOS ===');
    lines.push('Instituição;Conta;Tipo;Saldo (R$)');
    data.bankAccounts.forEach((acc) => {
      lines.push(`"${acc.bankName}";"${acc.accountName}";"${acc.type}";${acc.balance.toFixed(2).replace('.', ',')}`);
    });
    lines.push('');

    // Seção 3: Resumo Executivo
    lines.push('=== RESUMO EXECUTIVO ANUAL ===');
    lines.push(`Receitas Pessoais (PF);${data.incomes.totalPf.toFixed(2).replace('.', ',')};${data.incomes.countPf} lançamentos`);
    lines.push(`Receitas Profissionais / PJ;${data.incomes.totalPj.toFixed(2).replace('.', ',')};${data.incomes.countPj} lançamentos`);
    lines.push(`Despesas Operacionais PJ;${data.expensesPj.total.toFixed(2).replace('.', ',')};${data.expensesPj.count} lançamentos`);
    lines.push(`Despesas Dedutíveis IRPF;${data.deductibleIrpf.total.toFixed(2).replace('.', ',')};${data.deductibleIrpf.count} lançamentos`);
    lines.push('');

    // Seção 4: Despesas Dedutíveis IRPF detalhadas
    lines.push('=== DESPESAS DEDUTÍVEIS DO IRPF (SAÚDE, EDUCAÇÃO, PREVIDÊNCIA PGBL) ===');
    lines.push('Data;Subcategoria;Descrição;Categoria Original;Banco / Conta;Valor (R$)');
    data.deductibleIrpf.list.forEach((t) => {
      lines.push(`${formatDateBR(t.dateStr)};"${t.subType || 'Dedutível'}";"${String(t.description || '').replace(/"/g, '""')}";"${String(t.cat || '').replace(/"/g, '""')}";"${String(t.bankName || '').replace(/"/g, '""')}";${Number(t.amount || 0).toFixed(2).replace('.', ',')}`);
    });
    lines.push('');

    // Seção 5: Despesas Operacionais PJ
    lines.push('=== DESPESAS OPERACIONAIS PJ (DEDUTÍVEIS NA EMPRESA) ===');
    lines.push('Data;Descrição;Categoria;Banco / Conta;Valor (R$)');
    data.expensesPj.list.forEach((t) => {
      lines.push(`${formatDateBR(t.dateStr)};"${String(t.description || '').replace(/"/g, '""')}";"${String(t.cat || '').replace(/"/g, '""')}";"${String(t.bankName || '').replace(/"/g, '""')}";${Number(t.amount || 0).toFixed(2).replace('.', ',')}`);
    });
    lines.push('');

    // Seção 6: Receitas PF e PJ
    lines.push('=== RECEITAS E ENTRADAS (PF E PJ) ===');
    lines.push('Data;Escopo;Descrição;Categoria;Banco / Conta;Valor (R$)');
    data.incomes.pj.forEach((t) => {
      lines.push(`${formatDateBR(t.dateStr)};"PJ / Profissional";"${String(t.description || '').replace(/"/g, '""')}";"${String(t.cat || '').replace(/"/g, '""')}";"${String(t.bankName || '').replace(/"/g, '""')}";${Number(t.amount || 0).toFixed(2).replace('.', ',')}`);
    });
    data.incomes.pf.forEach((t) => {
      lines.push(`${formatDateBR(t.dateStr)};"PF / Pessoal";"${String(t.description || '').replace(/"/g, '""')}";"${String(t.cat || '').replace(/"/g, '""')}";"${String(t.bankName || '').replace(/"/g, '""')}";${Number(t.amount || 0).toFixed(2).replace('.', ',')}`);
    });
    lines.push('');

    // Seção 7: Resumo Mensal Consolidado
    lines.push('=== RESUMO MENSAL CONSOLIDADO ===');
    lines.push('Mês;Receitas PF (R$);Receitas PJ (R$);Despesas PJ (R$);Dedutíveis IRPF (R$)');
    data.monthlySummary.forEach((m) => {
      lines.push(`"${m.month}";${m.incomePf.toFixed(2).replace('.', ',')};${m.incomePj.toFixed(2).replace('.', ',')};${m.expensesPj.toFixed(2).replace('.', ',')};${m.deductibleIrpf.toFixed(2).replace('.', ',')}`);
    });

    const csv = '\uFEFF' + lines.join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fiflow-pacote-contador-${data.year}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`Pacote do Contador (${data.year}) exportado com sucesso!`, 'success');
  }

  // Exportações globais de utilitários OaaS
  global.openLeakRadarModal = openLeakRadarModal;
  global.openAccountantPrintModal = openAccountantPrintModal;
  global.downloadAccountantPackageCSV = downloadAccountantPackageCSV;
  global.FiFlowLeakRadar = {
    open: (st, an) => openLeakRadarModal(st || state.store, an || state.analytics),
    compute: (st) => global.FiFlowSelectors?.computeLeakRadar90Days(st || state.store)
  };


  // Renderiza Tabela de Transações (e Contas & Faturas em history.html) + Filtros + Paginação
  function hydrateTransactionTable(store, analytics) {
    // Mantém os 4 filtros superiores sincronizados mesmo em páginas sem tabela (ex.: index.html)
    bindTableControls(analytics);

    const txPages = new Set(['index.html', 'index-2.html', 'transaction.html', 'my-wallet.html', 'history.html']);
    if (!txPages.has(currentPageName())) return;

    const table = document.querySelector('.table-content table.w-full');
    if (!table) return;
    table.classList.add('fiflow-tx-table');

    const isHistory = currentPageName() === 'history.html';
    const headerRow = table.querySelector('tr');
    if (!headerRow) return;

    // Preserva somente o cabeçalho original da tabela
    Array.from(table.querySelectorAll('tr')).slice(1).forEach((tr) => tr.remove());

    const filtered = filterTransactions(analytics.transactions);
    const validIds = new Set(filtered.map((t) => String(t.id)));
    state.selectedTxIds = new Set(Array.from(state.selectedTxIds || []).filter((id) => validIds.has(String(id))));

    const sumEl = document.getElementById('fiflow-tx-summary-sum');
    const countEl = document.getElementById('fiflow-tx-summary-count');
    const avgEl = document.getElementById('fiflow-tx-summary-avg');
    const sumBadgeEl = document.getElementById('fiflow-tx-summary-sum-badge');
    const countBadgeEl = document.getElementById('fiflow-tx-summary-count-badge');
    const avgBadgeEl = document.getElementById('fiflow-tx-summary-avg-badge');
    if (sumEl || countEl || avgEl) {
      const sumTotal = filtered.reduce((acc, t) => acc + (Number(t.signedDisplayAmount) || 0), 0);
      const txCount = filtered.length;
      const totalAll = Array.isArray(analytics.transactions) ? analytics.transactions.length : 0;
      const avgVal = txCount > 0 ? sumTotal / txCount : 0;
      if (sumEl) {
        sumEl.removeAttribute('data-money-raw');
        sumEl.textContent = formatBRL(sumTotal);
      }
      if (sumBadgeEl) {
        sumBadgeEl.textContent =
          state.statusFilter === 'efetivado'
            ? 'Efetivados'
            : state.statusFilter === 'previsto'
              ? 'Previstos'
              : 'Todos';
      }
      if (countEl) {
        countEl.textContent = formatCount(txCount);
      }
      if (countBadgeEl) {
        // Selo sempre "filtrados de total": percentual solto ("100%"/"96%")
        // sem legenda era incorreto/confuso em busca e filtros.
        countBadgeEl.textContent = global.FiFlowSelectors?.txCountBadgeLabel
          ? global.FiFlowSelectors.txCountBadgeLabel(txCount, totalAll)
          : `${txCount.toLocaleString('pt-BR')} de ${totalAll.toLocaleString('pt-BR')}`;
        countBadgeEl.title = 'Lançamentos exibidos com os filtros atuais, de um total de '
          + `${totalAll.toLocaleString('pt-BR')} lançamentos.`;
      }
      if (avgEl) {
        avgEl.removeAttribute('data-money-raw');
        avgEl.textContent = formatBRL(avgVal);
      }
      if (avgBadgeEl) {
        avgBadgeEl.textContent =
          txCount > 0
            ? (sumTotal >= 0 ? 'Positiva' : 'Negativa')
            : 'Média';
      }
      if (countBadgeEl && txCount > 0 && totalAll > 0) {
        // Percentual do recorte sobre a base (efetivados + previstos), sem
        // arredondar para 100% quando falta lançamento fora do recorte.
        const pct = global.FiFlowSelectors?.percentOfTotal
          ? global.FiFlowSelectors.percentOfTotal(txCount, totalAll)
          : (txCount < totalAll
            ? Math.min(99, Math.max(1, Math.round((txCount / totalAll) * 100)))
            : 100);
        countBadgeEl.textContent = `${countBadgeEl.textContent} (${pct}% do total)`;
        const previstosAll = (analytics.transactions || []).filter((t) => t.status === 'previsto').length;
        countBadgeEl.title = `Base: ${formatCount(totalAll - previstosAll)} efetivados + ${formatCount(previstosAll)} previstos = ${formatCount(totalAll)} lançamentos`;
      }
    }

    const groupedRows = (!isHistory && global.FiFlowSelectors?.buildTransactionDisplayRows)
      ? global.FiFlowSelectors.buildTransactionDisplayRows(filtered, analytics.model, state.statusFilter || 'efetivado')
      : filtered.map((tx) => ({ rowType: 'single', tx }));

    // Ordenação por Valor sobre o conjunto filtrado INTEIRO (não só a página),
    // aplicada antes do corte de paginação logo abaixo.
    const displayRows = (state.txAmountSort && global.FiFlowSelectors?.sortTransactionRowsByAmount)
      ? global.FiFlowSelectors.sortTransactionRowsByAmount(groupedRows, state.txAmountSort)
      : groupedRows;

    // Cabeçalho "Valor" clicável: alterna maior->menor / menor->maior com
    // indicador visual e aria-sort (antes era apenas decorativo).
    const amountHeaderCell = Array.from(headerRow.children || []).find((cell) =>
      cell.hasAttribute?.('data-fiflow-sort-amount')
      || String(cell.textContent || '').trim().startsWith('Valor'));
    if (amountHeaderCell) {
      const labelSpan = amountHeaderCell.querySelector('span');
      if (labelSpan) {
        const arrow = state.txAmountSort === 'desc' ? ' ↓' : state.txAmountSort === 'asc' ? ' ↑' : '';
        labelSpan.textContent = `Valor${arrow}`;
      }
      amountHeaderCell.setAttribute('data-fiflow-sort-amount', state.txAmountSort || 'none');
      amountHeaderCell.setAttribute('aria-sort',
        state.txAmountSort === 'desc' ? 'descending' : state.txAmountSort === 'asc' ? 'ascending' : 'none');
      amountHeaderCell.title = state.txAmountSort === 'desc'
        ? 'Ordenado do maior para o menor valor. Clique para inverter.'
        : state.txAmountSort === 'asc'
          ? 'Ordenado do menor para o maior valor. Clique para inverter.'
          : 'Clique para ordenar por valor (maior para o menor).';
      amountHeaderCell.style.cursor = 'pointer';
      if (!amountHeaderCell.__fiflowSortBound) {
        amountHeaderCell.__fiflowSortBound = true;
        amountHeaderCell.addEventListener('click', () => {
          state.txAmountSort = state.txAmountSort === 'desc' ? 'asc' : 'desc';
          state.page = 1;
          applyFiltersAndRehydrate();
        });
      }
    }

    const totalCount = displayRows.length;
    const totalPages = Math.max(1, Math.ceil(totalCount / state.perPage));
    if (state.page > totalPages) state.page = totalPages;

    const startIdx = (state.page - 1) * state.perPage;
    const pageRows = displayRows.slice(startIdx, startIdx + state.perPage);

    const renderSingleRow = (tx) => {
      const tr = document.createElement('tr');
      tr.className = 'border-b border-bgray-300 dark:border-darkblack-400 hover:bg-bgray-50 dark:hover:bg-darkblack-500 transition-colors';
      const isPos = tx.signedDisplayAmount >= 0;
      const valColor = isPos ? 'text-success-300' : 'text-bgray-900 dark:text-white';
      const sign = isPos ? '+' : '-';
      const formattedAmt = isPrivacyHidden() ? MASKED_BRL : `${sign} ${formatBRLRaw(Math.abs(tx.signedDisplayAmount))}`;
      const initials = (tx.bankName || 'OF').slice(0, 2).toUpperCase();
      const badgeBg = tx.bankColor || '#1A202C';
      const isRowSelected = state.selectedTxIds.has(String(tx.id));

      const isReconciled = Boolean(tx.isReconciled || (tx.transferPairId && tx.transferPairId.includes('encontro')));
      const isPrevisto = tx.status === 'previsto';
      const subTitleHtml = isReconciled
        ? `<p class="fiflow-tx-subtitle font-semibold text-blue-500 dark:text-blue-400" title="${escapeHtml(tx.reconciliationNote || 'Encontro de Contas')}"><span class="inline-block w-1.5 h-1.5 rounded-full bg-blue-500 mr-1"></span>${escapeHtml(tx.bankName)} • ${escapeHtml(tx.reconciliationNote || 'Encontro de Contas')}</p>`
        : `<p class="fiflow-tx-subtitle text-bgray-500 dark:text-bgray-50">${escapeHtml(tx.bankName)} • ${escapeHtml(tx.operationType || 'Conta')}${isPrevisto ? ' • Previsto' : ''}</p>`;
      const originText = tx.openFinance ? 'Open Finance' : 'Manual';
      const statusBadge = isPrevisto
        ? `<span class="rounded-full bg-bgray-100 px-2 py-0.5 text-[10px] font-semibold text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50">Previsto</span>`
        : '';
      const reconciledBadgeHtml = isReconciled
        ? `<span class="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-300" title="${escapeHtml(tx.reconciliationNote || 'Encontro de Contas')}">Encontro de Contas</span>`
        : `${statusBadge}<span class="text-xs font-medium text-success-300">${originText}</span>`;

      const rawDescText = String(tx.description || tx.cat || 'Movimentação').trim();
      const cleanInfo = global.FiFlowSelectors?.cleanBankDescription
        ? global.FiFlowSelectors.cleanBankDescription(rawDescText)
        : { cleanName: rawDescText, rawName: rawDescText, wasCleaned: false };
      const cleanName = cleanInfo.cleanName || rawDescText;
      const rawSubtitleHtml = (cleanInfo.wasCleaned || cleanName.toLowerCase() !== rawDescText.toLowerCase())
        ? `<p class="fiflow-tx-raw-desc text-[11px] text-bgray-400 dark:text-bgray-300 truncate max-w-[240px] sm:max-w-[320px]" title="Descrição bancária original: ${escapeHtml(rawDescText)}">${escapeHtml(rawDescText)}</p>`
        : '';

      const leak = global.FiFlowSelectors?.detectFinancialLeak
        ? global.FiFlowSelectors.detectFinancialLeak(tx, analytics.transactions || [])
        : null;

      const leakBadgeHtml = leak
        ? `<button type="button" class="fiflow-leak-badge inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold transition cursor-pointer hover:opacity-90 ${leak.badgeCls}" data-tx-id="${escapeHtml(tx.id)}" title="${escapeHtml(leak.note)} — Clique para abrir o Kit de Resolução"><svg class="h-3 w-3 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z"/></svg><span>${escapeHtml(leak.badgeText)}</span></button>`
        : '';

      const leakActionHtml = leak
        ? `<button type="button" class="fiflow-resolution-kit-btn p-1.5 rounded-lg text-amber-600 hover:text-amber-700 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-300 dark:hover:bg-amber-900/50 transition" title="Abrir Kit de Cancelamento / Resolução" aria-label="Abrir Kit de Resolução de ${escapeHtml(cleanName)}" data-tx-id="${escapeHtml(tx.id)}"><svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg></button>`
        : '';

      const catSourceMeta = global.FiFlowSelectors?.resolveCategorySourceMeta
        ? global.FiFlowSelectors.resolveCategorySourceMeta(tx)
        : { label: 'Auto', badgeClass: 'bg-bgray-100 text-bgray-600 dark:bg-darkblack-500 dark:text-bgray-300', tooltip: 'Classificação automática.' };
      const catSourceBadgeHtml = `<span class="inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${catSourceMeta.badgeClass}" title="${escapeHtml(catSourceMeta.tooltip)}">${escapeHtml(catSourceMeta.label)}</span>`;

      if (isHistory) {
        tr.innerHTML = `
          <td class="fiflow-tx-col-check">
            <label class="text-center">
              <input type="checkbox" data-tx-select="${escapeHtml(tx.id)}" ${isRowSelected ? 'checked' : ''} class="fiflow-tx-row-check h-5 w-5 cursor-pointer rounded-full border border-bgray-400 bg-transparent text-success-300 focus:outline-none focus:ring-0" />
            </label>
          </td>
          <td class="fiflow-tx-col-desc">
            <div class="fiflow-tx-desc-wrap">
              <div class="fiflow-tx-avatar" style="background:${escapeHtml(badgeBg)}">${escapeHtml(initials)}</div>
              <div class="fiflow-tx-desc-body">
                <p class="fiflow-tx-desc-title font-semibold text-bgray-900 dark:text-white" title="${escapeHtml(cleanName)}">${escapeHtml(cleanName)}</p>
                ${rawSubtitleHtml}
                ${subTitleHtml}
              </div>
            </div>
          </td>
          <td class="fiflow-tx-col-date">
            <span class="text-sm font-medium text-bgray-900 dark:text-white">${formatDateBR(tx.dateStr)}</span>
          </td>
          <td class="fiflow-tx-col-val">
            <span class="text-sm font-bold ${valColor}" data-money="true">${formattedAmt}</span>
          </td>
          <td class="px-6 py-4 xl:px-0">
            <span class="text-sm font-medium text-bgray-700 dark:text-bgray-50">${escapeHtml(tx.bankName)}</span>
          </td>
          <td class="px-6 py-4 xl:px-0">
            <span class="inline-flex rounded-full ${isPos ? 'bg-success-50 text-success-300' : 'bg-bgray-100 text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50'} px-3 py-1 text-xs font-semibold">${escapeHtml(isPrevisto ? 'Previsto' : 'Efetivado')}</span>
          </td>
          <td class="fiflow-tx-col-actions text-right">
            <div class="flex items-center justify-end space-x-2">
              ${leakActionHtml}
              ${reconciledBadgeHtml}
              <button type="button" class="fiflow-edit-cat-icon-btn p-1.5 rounded-lg text-bgray-400 hover:text-success-300 hover:bg-bgray-100 dark:hover:bg-darkblack-400 transition" title="Editar categoria" aria-label="Editar categoria de ${escapeHtml(cleanName)}" data-tx-id="${escapeHtml(tx.id)}">
                <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"></path></svg>
              </button>
            </div>
          </td>
        `;
      } else {
        tr.innerHTML = `
          <td class="fiflow-tx-col-check">
            <label class="text-center">
              <input type="checkbox" data-tx-select="${escapeHtml(tx.id)}" ${isRowSelected ? 'checked' : ''} class="fiflow-tx-row-check h-5 w-5 cursor-pointer rounded-full border border-bgray-400 bg-transparent text-success-300 focus:outline-none focus:ring-0" />
            </label>
          </td>
          <td class="fiflow-tx-col-desc">
            <div class="fiflow-tx-desc-wrap">
              <div class="fiflow-tx-avatar" style="background:${escapeHtml(badgeBg)}">${escapeHtml(initials)}</div>
              <div class="fiflow-tx-desc-body">
                <p class="fiflow-tx-desc-title font-semibold text-bgray-900 dark:text-white" title="${escapeHtml(cleanName)}">${escapeHtml(cleanName)}</p>
                ${rawSubtitleHtml}
                ${subTitleHtml}
              </div>
            </div>
          </td>
          <td class="fiflow-tx-col-cat">
            <div class="flex flex-wrap items-center gap-1.5">
              <button type="button" class="fiflow-edit-cat-btn group inline-flex items-center gap-1.5 rounded-lg bg-bgray-100 hover:bg-success-50 dark:bg-darkblack-500 dark:hover:bg-darkblack-400 px-2.5 py-1 text-xs font-medium text-bgray-700 hover:text-success-300 dark:text-bgray-50 transition border border-transparent hover:border-success-300/40" title="Clique para editar a categoria" data-tx-id="${escapeHtml(tx.id)}">
                <span>${escapeHtml(tx.cat || 'Outros')}</span>
                <svg class="h-3 w-3 text-bgray-400 group-hover:text-success-300 transition" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"></path></svg>
              </button>
              ${catSourceBadgeHtml}
              ${leakBadgeHtml}
            </div>
          </td>
          <td class="fiflow-tx-col-date">
            <span class="text-sm font-medium text-bgray-900 dark:text-white">${formatDateBR(tx.dateStr)}</span>
          </td>
          <td class="fiflow-tx-col-val">
            <span class="text-sm font-bold ${valColor}" data-money="true">${formattedAmt}</span>
          </td>
          <td class="fiflow-tx-col-actions text-right">
            <div class="flex items-center justify-end space-x-2">
              ${leakActionHtml}
              ${reconciledBadgeHtml}
              <button type="button" class="fiflow-edit-cat-icon-btn p-1.5 rounded-lg text-bgray-400 hover:text-success-300 hover:bg-bgray-100 dark:hover:bg-darkblack-400 transition" title="Editar categoria" aria-label="Editar categoria de ${escapeHtml(cleanName)}" data-tx-id="${escapeHtml(tx.id)}">
                <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"></path></svg>
              </button>
            </div>
          </td>
        `;
      }
      return tr;
    };

    if (pageRows.length === 0) {
      const emptyTr = document.createElement('tr');
      emptyTr.innerHTML = `<td colspan="${isHistory ? 7 : 6}" class="py-12 px-4 text-center text-sm font-medium text-bgray-500 dark:text-bgray-50">Nenhuma movimentação encontrada para os filtros selecionados. Ajuste os filtros ou registre um novo lançamento.</td>`;
      table.appendChild(emptyTr);
    } else {
      for (const row of pageRows) {
        if (row.rowType === 'installment_group') {
          const group = row.group;
          const rep = row.representative;
          const isExpanded = state.expandedInstallmentGroups.has(row.groupId);
          const matching = row.matchingParcelas || [];
          const allParcelas = row.allParcelas || [];
          const realizedCount = allParcelas.filter((p) => p.status === 'efetivado').length;
          const plannedCount = allParcelas.filter((p) => p.status === 'previsto').length;
          const matchingTotal = matching.reduce((s, p) => s + Math.abs(p.signedDisplayAmount || p.valor || 0), 0);
          const formattedParcelAmt = isPrivacyHidden() ? MASKED_BRL : `- ${formatBRLRaw(group.valorParcela)}`;
          const formattedMatchedTotal = isPrivacyHidden() ? MASKED_BRL : `- ${formatBRLRaw(matchingTotal)}`;
          const initials = (rep.bankName || 'IN').slice(0, 2).toUpperCase();
          const badgeBg = rep.bankColor || '#FF7A00';

          const repClean = global.FiFlowSelectors?.cleanBankDescription
            ? global.FiFlowSelectors.cleanBankDescription(group.descricao)
            : { cleanName: group.descricao, rawName: group.descricao, wasCleaned: false };
          const repCleanName = repClean.cleanName || group.descricao;
          const repRawSubtitleHtml = (repClean.wasCleaned || repCleanName.toLowerCase() !== group.descricao.toLowerCase())
            ? `<p class="fiflow-tx-raw-desc text-[11px] text-bgray-400 dark:text-bgray-300 truncate max-w-[240px] sm:max-w-[320px]" title="Descrição bancária original: ${escapeHtml(group.descricao)}">${escapeHtml(group.descricao)}</p>`
            : '';
          const groupLeak = global.FiFlowSelectors?.detectFinancialLeak
            ? global.FiFlowSelectors.detectFinancialLeak(rep, analytics.transactions || [])
            : null;
          const groupLeakBadgeHtml = groupLeak
            ? `<button type="button" class="fiflow-leak-badge inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold transition cursor-pointer hover:opacity-90 ${groupLeak.badgeCls}" data-tx-id="${escapeHtml(rep.id)}" title="${escapeHtml(groupLeak.note)} — Clique para abrir o Kit de Resolução"><svg class="h-3 w-3 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 10V3L4 14h7v7l9-11h-7z"/></svg><span>${escapeHtml(groupLeak.badgeText)}</span></button>`
            : '';
          const groupLeakActionHtml = groupLeak
            ? `<button type="button" class="fiflow-resolution-kit-btn p-1.5 rounded-lg text-amber-600 hover:text-amber-700 bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/40 dark:text-amber-300 dark:hover:bg-amber-900/50 transition" title="Abrir Kit de Cancelamento / Resolução" aria-label="Abrir Kit de Resolução de ${escapeHtml(repCleanName)}" data-tx-id="${escapeHtml(rep.id)}"><svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg></button>`
            : '';

          const groupTr = document.createElement('tr');
          groupTr.className = 'cursor-pointer border-b border-bgray-300 dark:border-darkblack-400 hover:bg-bgray-50 dark:hover:bg-darkblack-500 transition-colors';
          groupTr.innerHTML = `
            <td class="fiflow-tx-col-check">
              <button type="button" data-toggle-group="${escapeHtml(row.groupId)}" class="flex h-6 w-6 items-center justify-center rounded-lg bg-bgray-100 text-bgray-700 dark:bg-darkblack-500 dark:text-white" title="${isExpanded ? 'Recolher parcelas' : 'Expandir parcelas'}">
                <svg class="h-3.5 w-3.5 transition-transform ${isExpanded ? 'rotate-180' : ''}" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M19 9l-7 7-7-7"></path></svg>
              </button>
            </td>
            <td class="fiflow-tx-col-desc">
              <div class="fiflow-tx-desc-wrap">
                <div class="fiflow-tx-avatar" style="background:${escapeHtml(badgeBg)}">${escapeHtml(initials)}</div>
                <div class="fiflow-tx-desc-body">
                  <p class="fiflow-tx-desc-title font-semibold text-bgray-900 dark:text-white" title="${escapeHtml(repCleanName)}">${escapeHtml(repCleanName)}</p>
                  ${repRawSubtitleHtml}
                  <p class="fiflow-tx-subtitle text-bgray-500 dark:text-bgray-50">${escapeHtml(rep.bankName)} • ${group.totalParcelas}x de ${formattedParcelAmt} (${realizedCount} efetivadas, ${plannedCount} previstas)</p>
                </div>
              </div>
            </td>
            <td class="fiflow-tx-col-cat">
              <div class="flex flex-wrap items-center gap-1.5">
                <button type="button" class="fiflow-edit-cat-btn group inline-flex items-center gap-1.5 rounded-lg bg-bgray-100 hover:bg-success-50 dark:bg-darkblack-500 dark:hover:bg-darkblack-400 px-2.5 py-1 text-xs font-medium text-bgray-700 hover:text-success-300 dark:text-bgray-50 transition border border-transparent hover:border-success-300/40" title="Clique para editar a categoria" data-tx-id="${escapeHtml(rep.id)}">
                  <span>${escapeHtml(rep.cat || group.categoriaId || 'Tech / IA / Software')}</span>
                  <svg class="h-3 w-3 text-bgray-400 group-hover:text-success-300 transition" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"></path></svg>
                </button>
                ${groupLeakBadgeHtml}
              </div>
            </td>
            <td class="fiflow-tx-col-date">
              <span class="text-sm font-medium text-bgray-900 dark:text-white">Todo dia ${String(group.dia).padStart(2, '0')}</span>
            </td>
            <td class="fiflow-tx-col-val">
              <span class="text-sm font-bold text-bgray-900 dark:text-white" title="Total no filtro atual: ${formattedMatchedTotal}">${formattedParcelAmt}/mês</span>
            </td>
            <td class="fiflow-tx-col-actions text-right">
              <div class="flex items-center justify-end space-x-2">
                ${groupLeakActionHtml}
                <span class="rounded-full bg-bgray-100 px-2.5 py-0.5 text-xs font-semibold text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50">Parcelado (${matching.length}/${group.totalParcelas})</span>
              </div>
            </td>
          `;
          groupTr.addEventListener('click', (e) => {
            if (e.target.closest('.fiflow-edit-cat-btn')) return;
            if (state.expandedInstallmentGroups.has(row.groupId)) {
              state.expandedInstallmentGroups.delete(row.groupId);
            } else {
              state.expandedInstallmentGroups.add(row.groupId);
            }
            hydrateTransactionTable(state.store, analytics);
          });
          table.appendChild(groupTr);

          if (isExpanded) {
            const detailTr = document.createElement('tr');
            detailTr.className = 'border-b border-bgray-200 bg-bgray-50 dark:border-darkblack-400 dark:bg-darkblack-500';
            detailTr.innerHTML = `
              <td colspan="6" class="px-6 py-4">
                <div class="space-y-2">
                  <div class="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-bgray-200 dark:border-darkblack-400">
                    <span class="text-xs font-bold text-bgray-900 dark:text-white">Cronograma de Parcelas — ${escapeHtml(group.descricao)} (${group.totalParcelas}x)</span>
                    <span class="text-xs font-semibold text-bgray-500 dark:text-bgray-50">1ª parcela: ${formatDateBR(group.primeiraData)} • Valor total: ${isPrivacyHidden() ? MASKED_BRL : formatBRLRaw(group.valorParcela * group.totalParcelas)}</span>
                  </div>
                  <div class="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
                    ${allParcelas.map((p) => {
              const isPPrevisto = p.status === 'previsto';
              return `
                        <div class="flex items-center justify-between rounded-xl border border-bgray-200 bg-white px-3 py-2 dark:border-darkblack-400 dark:bg-darkblack-600">
                          <div>
                            <p class="text-xs font-bold text-bgray-900 dark:text-white">Parcela ${String(p.numeroParcela || '?').padStart(2, '0')}/${group.totalParcelas}</p>
                            <p class="text-[11px] text-bgray-500 dark:text-bgray-50">${formatDateBR(p.data || p.dateStr)}</p>
                          </div>
                          <div class="text-right">
                            <p class="text-xs font-bold text-bgray-900 dark:text-white">${isPrivacyHidden() ? MASKED_BRL : `- ${formatBRLRaw(p.valor ?? Math.abs(p.signedDisplayAmount))}`}</p>
                            <span class="inline-block rounded-full px-2 py-0.5 text-[10px] font-bold ${isPPrevisto ? 'bg-bgray-100 text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50' : 'bg-success-50 text-success-300 dark:bg-success-300/10'}">${isPPrevisto ? 'Previsto' : 'Efetivado'}</span>
                          </div>
                        </div>
                      `;
            }).join('')}
                  </div>
                </div>
              </td>
            `;
            table.appendChild(detailTr);
          }
        } else {
          table.appendChild(renderSingleRow(row.tx));
        }
      }

      // Conecta botões do Kit de Resolução OaaS (badges e botão de ação)
      table.querySelectorAll('.fiflow-leak-badge, .fiflow-resolution-kit-btn').forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const txId = btn.getAttribute('data-tx-id');
          if (!txId) return;
          const allTxs = (analytics && Array.isArray(analytics.transactions)) ? analytics.transactions : (state.store?.transactions || []);
          const tx = allTxs.find((t) => String(t.id) === String(txId)) || filtered.find((t) => String(t.id) === String(txId));
          if (!tx) return;
          const leak = global.FiFlowSelectors?.detectFinancialLeak
            ? global.FiFlowSelectors.detectFinancialLeak(tx, allTxs)
            : null;
          openResolutionKitModal(tx, leak);
        };
      });

      // Conecta botões de edição de categoria da tabela
      table.querySelectorAll('.fiflow-edit-cat-btn, .fiflow-edit-cat-icon-btn').forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const txId = btn.getAttribute('data-tx-id');
          if (txId) openCategoryEditModal(txId);
        };
      });

      // Conecta checkboxes de seleção em lote das linhas
      table.querySelectorAll('.fiflow-tx-row-check').forEach((chk) => {
        chk.onchange = () => {
          const txId = chk.getAttribute('data-tx-select');
          if (!txId) return;
          if (chk.checked) {
            state.selectedTxIds.add(txId);
          } else {
            state.selectedTxIds.delete(txId);
          }
          updateTxBatchBar(filtered);
        };
      });
    }

    // Checkbox mestre "Selecionar página" e barra de lote
    const selectAllChk = document.getElementById('fiflow-tx-select-all');
    if (selectAllChk) {
      const visibleChecks = Array.from(table.querySelectorAll('.fiflow-tx-row-check'));
      selectAllChk.checked = visibleChecks.length > 0 && visibleChecks.every((c) => c.checked);
      selectAllChk.onchange = () => {
        const checks = Array.from(table.querySelectorAll('.fiflow-tx-row-check'));
        checks.forEach((chk) => {
          const id = chk.getAttribute('data-tx-select');
          if (!id) return;
          chk.checked = selectAllChk.checked;
          if (selectAllChk.checked) {
            state.selectedTxIds.add(id);
          } else {
            state.selectedTxIds.delete(id);
          }
        });
        updateTxBatchBar(filtered);
      };
    }
    updateTxBatchBar(filtered);
    global.FiFlowPrivacy?.applyMoneyMasks?.(document.body);

    // Atualiza paginação e contador "Mostrar resultados: X"
    const pagination = table.closest('.flex.flex-col')?.querySelector('.pagination-content');
    if (pagination) {
      const countBtn = pagination.querySelector('button[onclick*="result-filter"] span.font-semibold');
      if (countBtn) {
        countBtn.textContent = `${totalCount} (${state.perPage}/pág)`;
      }

      const resultFilterUl = pagination.querySelector('#result-filter ul');
      if (resultFilterUl && !resultFilterUl.__fiflowBound) {
        resultFilterUl.__fiflowBound = true;
        resultFilterUl.innerHTML = [10, 20, 50, 100]
          .map(
            (n) => `<li data-per-page="${n}" class="cursor-pointer px-4 py-2 text-sm font-medium text-bgray-900 hover:bg-bgray-100">${n} itens</li>`
          )
          .join('');
        resultFilterUl.querySelectorAll('li[data-per-page]').forEach((li) => {
          li.addEventListener('click', () => {
            state.perPage = Number(li.getAttribute('data-per-page')) || 10;
            state.page = 1;
            document.getElementById('result-filter')?.classList.add('hidden');
            hydrateTransactionTable(state.store, state.analytics);
          });
        });
      }

      const navGroup = pagination.querySelector('.flex.items-center.space-x-5');
      if (navGroup) {
        const navBtns = navGroup.querySelectorAll(':scope > button');
        const pageNumbersContainer = navGroup.querySelector(':scope > div.flex.items-center');

        if (navBtns[0]) {
          navBtns[0].onclick = () => {
            if (state.page > 1) {
              state.page -= 1;
              hydrateTransactionTable(state.store, getEffectiveAnalytics(state.store, state.analytics));
            }
          };
        }
        if (navBtns[1]) {
          navBtns[1].onclick = () => {
            if (state.page < totalPages) {
              state.page += 1;
              hydrateTransactionTable(state.store, getEffectiveAnalytics(state.store, state.analytics));
            }
          };
        }
        if (pageNumbersContainer) {
          const maxBtns = Math.min(totalPages, 5);
          let startP = Math.max(1, state.page - 2);
          if (startP + maxBtns - 1 > totalPages) startP = Math.max(1, totalPages - maxBtns + 1);
          const pagesHtml = [];
          for (let p = startP; p < startP + maxBtns; p++) {
            const active = p === state.page;
            pagesHtml.push(
              `<button type="button" data-goto-page="${p}" class="rounded-lg ${active ? 'bg-success-50 text-success-300 dark:bg-darkblack-500' : 'text-bgray-500 hover:text-bgray-900 dark:text-bgray-50'} px-3.5 py-1.5 text-xs font-bold lg:px-5 lg:py-2 lg:text-sm">${p}</button>`
            );
          }
          pageNumbersContainer.innerHTML = pagesHtml.join('');
          pageNumbersContainer.querySelectorAll('button[data-goto-page]').forEach((b) => {
            b.addEventListener('click', () => {
              state.page = Number(b.getAttribute('data-goto-page')) || 1;
              hydrateTransactionTable(state.store, getEffectiveAnalytics(state.store, state.analytics));
            });
          });
        }
      }
    }
  }

  const AMOUNT_FILTER_LABELS = {
    all: 'Todos os Valores',
    '0-100': 'Até R$ 100',
    '100-500': 'R$ 100 a R$ 500',
    '500-1000': 'R$ 500 a R$ 1.000',
    '1000-5000': 'R$ 1.000 a R$ 5.000',
    '5000+': 'Acima de R$ 5.000'
  };

  const TYPE_FILTER_LABELS = {
    all: 'Todas as Transações',
    income: 'Receitas / Entradas (+)',
    expense: 'Despesas / Saídas (-)',
    pix: 'Somente PIX',
    credit: 'Cartão de Crédito',
    transfer: 'Transferências'
  };

  function getAmountFilterLabel() {
    if (state.amountFilter === 'custom' || state.amountMin !== null || state.amountMax !== null) {
      const minTxt = state.amountMin !== null ? formatBRL(state.amountMin) : 'R$ 0,00';
      const maxTxt = state.amountMax !== null ? formatBRL(state.amountMax) : '∞';
      return `${minTxt} – ${maxTxt}`;
    }
    return AMOUNT_FILTER_LABELS[state.amountFilter] || 'Todos os Valores';
  }

  function getTypeFilterLabel() {
    return TYPE_FILTER_LABELS[state.typeFilter] || 'Todas as Transações';
  }

  function syncAllFilterTriggerLabels() {
    document.querySelectorAll('#category-filter, #province-filter').forEach((dd) => {
      const lbl = dd.parentElement?.querySelector('button span');
      if (lbl) lbl.textContent = getCategoryFilterLabel();
    });

    const amtText = getAmountFilterLabel();
    document.querySelectorAll('#amount-filter').forEach((dd) => {
      const lbl = dd.parentElement?.querySelector('button span');
      if (lbl) lbl.textContent = amtText;
    });

    document.querySelectorAll('#date-filter-table').forEach((dd) => {
      const lbl = dd.parentElement?.querySelector('button span#date-filter-label, button span');
      if (lbl) lbl.textContent = getPeriodFilterLabel();
    });

    const typeText = getTypeFilterLabel();
    document.querySelectorAll('#trans-filter-tb').forEach((dd) => {
      const lbl = dd.parentElement?.querySelector('button span');
      if (lbl) lbl.textContent = typeText;
    });
  }

  function getActiveDashboardFilters() {
    const active = [];
    const page = currentPageName();

    if (page === 'bills.html') {
      if (state.billsPeriod && state.billsPeriod !== 'current') {
        const lbl = document.getElementById('bills-period-label')?.textContent?.trim() || state.billsPeriod;
        active.push({ key: 'billsPeriod', label: 'Período', valueText: lbl });
      }
      if (state.billsAccount && state.billsAccount !== 'all') {
        const lbl = document.getElementById('bills-account-label')?.textContent?.trim() || state.billsAccount;
        active.push({ key: 'billsAccount', label: 'Conta / Cartão', valueText: lbl });
      }
      if (state.billsCategory && state.billsCategory !== 'all') {
        active.push({ key: 'billsCategory', label: 'Categoria', valueText: state.billsCategory });
      }
      if (state.billsStatus && state.billsStatus !== 'all') {
        const statusMap = { aberta: 'Aberta', paga: 'Paga', atrasada: 'Atrasada' };
        active.push({ key: 'billsStatus', label: 'Status', valueText: statusMap[state.billsStatus] || state.billsStatus });
      }
      return active;
    }

    if (page === 'budgets.html') {
      if (state.budgetsPeriod && state.budgetsPeriod !== 'current') {
        const lbl = document.getElementById('budgets-month-label')?.textContent?.trim() || state.budgetsPeriod;
        active.push({ key: 'budgetsPeriod', label: 'Período', valueText: lbl });
      }
      if (state.budgetsType && state.budgetsType !== 'all') {
        const typeMap = { categoria: 'Orçamento por categoria', meta: 'Metas de economia' };
        active.push({ key: 'budgetsType', label: 'Tipo', valueText: typeMap[state.budgetsType] || state.budgetsType });
      }
      if (state.budgetsStatus && state.budgetsStatus !== 'all') {
        const stMap = { dentro: 'Dentro do limite', perto_limite: 'Perto do limite', estourado: 'Estourado' };
        active.push({ key: 'budgetsStatus', label: 'Status', valueText: stMap[state.budgetsStatus] || state.budgetsStatus });
      }
      return active;
    }

    if (page === 'categories.html') {
      if (state.categoriesPeriod && state.categoriesPeriod !== 'current') {
        const lbl = document.getElementById('cat-period-label')?.textContent?.trim() || state.categoriesPeriod;
        active.push({ key: 'catPeriod', label: 'Período', valueText: lbl });
      }
      if (state.categoriesGroupFilter && state.categoriesGroupFilter !== 'all') {
        const grpLbl = EXPENSE_GROUP_DISPLAY_LABELS[state.categoriesGroupFilter] || state.categoriesGroupFilter;
        active.push({ key: 'catGroup', label: 'Grupo', valueText: grpLbl });
      }
      if (state.categoriesStatusFilter && state.categoriesStatusFilter !== 'ativas') {
        const stLbl = state.categoriesStatusFilter === 'arquivadas' ? 'Arquivadas' : 'Todas';
        active.push({ key: 'catStatus', label: 'Status', valueText: stLbl });
      }
      return active;
    }

    if (page === 'notifications.html') {
      if (state.notiTypeFilter && state.notiTypeFilter !== 'all') {
        const lbl = document.getElementById('noti-type-label')?.textContent?.trim() || state.notiTypeFilter;
        active.push({ key: 'notiType', label: 'Tipo', valueText: lbl });
      }
      if (state.notiPeriodFilter && state.notiPeriodFilter !== 'all') {
        const lbl = document.getElementById('noti-period-label')?.textContent?.trim() || state.notiPeriodFilter;
        active.push({ key: 'notiPeriod', label: 'Período', valueText: lbl });
      }
      if (state.notiStatusFilter && state.notiStatusFilter !== 'all') {
        const lbl = document.getElementById('noti-status-label')?.textContent?.trim() || state.notiStatusFilter;
        active.push({ key: 'notiStatus', label: 'Status', valueText: lbl });
      }
      return active;
    }

    if (page === 'index.html' || page === 'transaction.html' || page === 'my-wallet.html') {
      if ((state.originFilter && state.originFilter !== 'all') || (state.selectedAccountId && state.selectedAccountId !== 'all')) {
        const originLbl = document.getElementById('account-origin-label')?.textContent?.trim() || 'Filtrado';
        const accLabel = page === 'my-wallet.html' ? 'Conta / Cartão' : 'Conta / Instituição';
        active.push({ key: 'accountOrigin', label: accLabel, valueText: originLbl.replace(/^Conta ou origem:\s*/i, '') });
      }
      if ((page === 'transaction.html' || page === 'my-wallet.html') && state.statusFilter && state.statusFilter !== 'efetivado') {
        const statusTxt = state.statusFilter === 'previsto' ? 'Previsto' : 'Todos';
        active.push({ key: 'status', label: 'Status', valueText: statusTxt });
      }
    }

    const hasPeriod =
      (state.selectedPeriods && state.selectedPeriods.size > 0) ||
      (state.periodFilter && state.periodFilter !== 'all' && state.periodFilter !== 'multiple');
    if (hasPeriod) {
      active.push({ key: 'period', label: 'Período', valueText: getPeriodFilterLabel() });
    }

    const hasCategory =
      (state.selectedCategories && state.selectedCategories.size > 0) ||
      (state.categoryFilter && state.categoryFilter !== 'all' && state.categoryFilter !== 'multiple');
    if (hasCategory) {
      active.push({ key: 'category', label: 'Categoria', valueText: getCategoryFilterLabel() });
    }

    if (state.typeFilter && state.typeFilter !== 'all') {
      active.push({ key: 'type', label: 'Tipo', valueText: getTypeFilterLabel() });
    }

    const hasAmount =
      (state.amountFilter && state.amountFilter !== 'all') ||
      state.amountMin !== null ||
      state.amountMax !== null;
    if (hasAmount) {
      active.push({ key: 'amount', label: 'Valor', valueText: getAmountFilterLabel() });
    }
    return active;
  }

  function syncFloatingFiltersUi() {
    const popover = document.getElementById('fiflow-filters-popover');
    const bar = document.getElementById('fiflow-active-filters-bar');
    if (!popover && !bar) return;

    const active = getActiveDashboardFilters();
    const count = active.length;

    document.querySelectorAll('[data-fiflow-filter-trigger="true"][data-fiflow-filter-enabled="true"]').forEach((btn) => {
      btn.classList.toggle('has-active-filters', count > 0);
      const badge = btn.querySelector('[data-fiflow-filter-count="true"]');
      if (badge) {
        badge.textContent = String(count);
        badge.hidden = count === 0;
      }
    });

    const metaEl = document.getElementById('fiflow-filters-popover-meta');
    if (metaEl) {
      metaEl.textContent =
        count === 0
          ? 'Nenhum filtro ativo'
          : `${count} ${count === 1 ? 'filtro ativo' : 'filtros ativos'}`;
    }

    const clearBtn = document.getElementById('fiflow-filters-clear-btn');
    if (clearBtn) {
      clearBtn.disabled = count === 0;
    }

    if (bar) {
      if (count === 0) {
        bar.hidden = true;
        bar.innerHTML = '';
      } else {
        bar.hidden = false;
        bar.innerHTML = `
          <span class="fiflow-active-filters-label">Filtros aplicados:</span>
          ${active
            .map(
              (item) => `
            <span class="fiflow-filter-chip">
              <span>${escapeHtml(item.label)}: <strong>${escapeHtml(item.valueText)}</strong></span>
              <button type="button" class="fiflow-filter-chip-remove" data-clear-filter="${escapeHtml(item.key)}"
                aria-label="Remover filtro ${escapeHtml(item.label)}" title="Remover filtro">
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M18 6L6 18M6 6l12 12"/>
                </svg>
              </button>
            </span>`
            )
            .join('')}
          <button type="button" class="fiflow-filter-clear-all" data-clear-all-filters="true">Limpar tudo</button>
        `;
      }
    }
  }

  function resetDashboardFilter(filterKey, skipRehydrate = false) {
    const page = currentPageName();

    if (filterKey === 'billsPeriod') {
      state.billsPeriod = 'current';
      state.billsPage = 1;
    } else if (filterKey === 'billsAccount') {
      state.billsAccount = 'all';
      state.billsPage = 1;
    } else if (filterKey === 'billsCategory') {
      state.billsCategory = 'all';
      state.billsPage = 1;
    } else if (filterKey === 'billsStatus') {
      state.billsStatus = 'all';
      state.billsPage = 1;
    } else if (filterKey === 'budgetsPeriod') {
      state.budgetsPeriod = 'current';
    } else if (filterKey === 'budgetsType') {
      state.budgetsType = 'all';
    } else if (filterKey === 'budgetsStatus') {
      state.budgetsStatus = 'all';
    } else if (filterKey === 'catPeriod') {
      state.categoriesPeriod = 'current';
      const lbl = document.getElementById('cat-period-label');
      if (lbl) lbl.textContent = 'Mês atual';
    } else if (filterKey === 'catGroup') {
      state.categoriesGroupFilter = 'all';
      const lbl = document.getElementById('cat-group-label');
      if (lbl) lbl.textContent = 'Todos os grupos';
    } else if (filterKey === 'catStatus' || filterKey === 'catArchived') {
      state.categoriesStatusFilter = 'ativas';
      state.showArchivedCategories = false;
      const lbl = document.getElementById('cat-status-label');
      if (lbl) lbl.textContent = 'Ativas';
      const chk = document.getElementById('fiflowShowArchivedCats');
      if (chk) chk.checked = false;
    } else if (filterKey === 'notiType') {
      state.notiTypeFilter = 'all';
      const lbl = document.getElementById('noti-type-label');
      if (lbl) lbl.textContent = 'Todos os tipos';
    } else if (filterKey === 'notiPeriod') {
      state.notiPeriodFilter = 'all';
      const lbl = document.getElementById('noti-period-label');
      if (lbl) lbl.textContent = 'Todos os períodos';
    } else if (filterKey === 'notiStatus') {
      state.notiStatusFilter = 'all';
      const lbl = document.getElementById('noti-status-label');
      if (lbl) lbl.textContent = 'Todas';
    } else if (filterKey === 'accountOrigin') {
      state.originFilter = 'all';
      state.selectedAccountId = 'all';
      const originLbl = document.getElementById('account-origin-label');
      if (originLbl) {
        originLbl.textContent = page === 'my-wallet.html' ? 'Todas as contas e cartões' : 'Todas as contas';
      }
      state.page = 1;
    } else if (filterKey === 'status') {
      state.statusFilter = 'efetivado';
      const statusBtnSpan = document.querySelector('#table-filter')?.previousElementSibling?.querySelector('.text-success-300, span.truncate');
      if (statusBtnSpan) statusBtnSpan.textContent = 'Status: Efetivado';
      state.page = 1;
    } else if (filterKey === 'period') {
      state.selectedPeriods?.clear();
      state.periodFilter = 'all';
      syncPeriodCheckboxes();
      state.page = 1;
    } else if (filterKey === 'category') {
      state.selectedCategories?.clear();
      state.categoryFilter = 'all';
      syncCategoryCheckboxes();
      state.page = 1;
    } else if (filterKey === 'type') {
      state.typeFilter = 'all';
      state.page = 1;
    } else if (filterKey === 'amount') {
      state.amountFilter = 'all';
      state.amountMin = null;
      state.amountMax = null;
      document.querySelectorAll('#amount-filter .fiflow-amt-min, #amount-filter .fiflow-amt-max').forEach((inp) => {
        inp.value = '';
      });
      state.page = 1;
    }

    if (skipRehydrate) return;

    if (page === 'bills.html') {
      hydrateBillsPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
      syncFloatingFiltersUi();
    } else if (page === 'budgets.html') {
      hydrateBudgetsPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
      syncFloatingFiltersUi();
    } else if (page === 'categories.html') {
      hydrateCategoriesAndRulesPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
      syncFloatingFiltersUi();
    } else if (page === 'notifications.html') {
      hydrateNotificationsPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
      syncFloatingFiltersUi();
    } else {
      syncAllFilterTriggerLabels();
      applyFiltersAndRehydrate();
    }
  }

  function resetAllDashboardFilters() {
    const page = currentPageName();
    if (page === 'bills.html') {
      resetDashboardFilter('billsPeriod', true);
      resetDashboardFilter('billsAccount', true);
      resetDashboardFilter('billsCategory', true);
      resetDashboardFilter('billsStatus', true);
      hydrateBillsPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
      syncFloatingFiltersUi();
      return;
    }
    if (page === 'budgets.html') {
      resetDashboardFilter('budgetsPeriod', true);
      resetDashboardFilter('budgetsType', true);
      resetDashboardFilter('budgetsStatus', true);
      hydrateBudgetsPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
      syncFloatingFiltersUi();
      return;
    }
    if (page === 'categories.html') {
      resetDashboardFilter('catPeriod', true);
      resetDashboardFilter('catGroup', true);
      resetDashboardFilter('catStatus', true);
      hydrateCategoriesAndRulesPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
      syncFloatingFiltersUi();
      return;
    }
    if (page === 'notifications.html') {
      resetDashboardFilter('notiType', true);
      resetDashboardFilter('notiPeriod', true);
      resetDashboardFilter('notiStatus', true);
      hydrateNotificationsPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
      syncFloatingFiltersUi();
      return;
    }

    resetDashboardFilter('accountOrigin', true);
    resetDashboardFilter('status', true);
    resetDashboardFilter('period', true);
    resetDashboardFilter('category', true);
    resetDashboardFilter('type', true);
    resetDashboardFilter('amount', true);
    syncAllFilterTriggerLabels();
    applyFiltersAndRehydrate();
  }

  let _activeFilterTriggerEl = null;

  function positionDesktopFiltersPopover(triggerEl) {
    const popover = document.getElementById('fiflow-filters-popover');
    if (!popover) return;
    if (window.innerWidth < 768) {
      popover.setAttribute('aria-modal', 'true');
      popover.style.top = '';
      popover.style.left = '';
      return;
    }

    popover.setAttribute('aria-modal', 'false');
    const anchor = triggerEl || document.getElementById('fiflow-header-filter-btn-desktop');
    const popWidth = Math.min(680, window.innerWidth - 32);
    if (!anchor) {
      popover.style.top = '118px';
      popover.style.left = `${Math.max(16, window.innerWidth - popWidth - 24)}px`;
      return;
    }
    const r = anchor.getBoundingClientRect();
    const top = Math.max(16, Math.round(r.bottom + 10));
    const left = Math.max(16, Math.min(window.innerWidth - popWidth - 16, Math.round(r.right - popWidth)));
    popover.style.top = `${top}px`;
    popover.style.left = `${left}px`;
  }

  function closeFloatingFilters() {
    const popover = document.getElementById('fiflow-filters-popover');
    const backdrop = document.getElementById('fiflow-filters-backdrop');
    if (popover) {
      popover.hidden = true;
      popover
        .querySelectorAll('.fiflow-filter-dropdown')
        .forEach((dd) => {
          dd.classList.add('hidden');
          dd.style.display = 'none';
        });
    }
    if (backdrop) backdrop.hidden = true;
    document.body.style.overflow = '';
    document.querySelectorAll('[data-fiflow-filter-trigger="true"]').forEach((btn) => {
      btn.classList.remove('is-open');
      btn.setAttribute('aria-expanded', 'false');
    });
    _activeFilterTriggerEl = null;
  }

  function openFloatingFilters(triggerEl) {
    const popover = document.getElementById('fiflow-filters-popover');
    const backdrop = document.getElementById('fiflow-filters-backdrop');
    if (!popover) return;

    // Fecha outros menus do header caso estejam abertos
    ['#notification-box', '#message-box', '.profile-box', '#noti-outside', '#mes-outside', '.profile-outside'].forEach(
      (sel) => {
        document.querySelectorAll(sel).forEach((el) => {
          el.style.display = 'none';
        });
      }
    );

    _activeFilterTriggerEl = triggerEl || null;
    if (backdrop) backdrop.hidden = false;
    popover.hidden = false;
    positionDesktopFiltersPopover(_activeFilterTriggerEl);

    if (window.innerWidth < 768) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }

    document.querySelectorAll('[data-fiflow-filter-trigger="true"]').forEach((btn) => {
      const isActive = !triggerEl || btn === triggerEl;
      btn.classList.toggle('is-open', isActive);
      btn.setAttribute('aria-expanded', String(isActive));
    });
    syncFloatingFiltersUi();
  }

  function bindFloatingFiltersPopover() {
    const popover = document.getElementById('fiflow-filters-popover');
    if (!popover || popover.__fiflowPopoverBound) return;
    popover.__fiflowPopoverBound = true;

    document.querySelectorAll('[data-fiflow-filter-trigger="true"]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (popover.hidden) {
          openFloatingFilters(btn);
        } else {
          closeFloatingFilters();
        }
      });
    });

    document.getElementById('fiflow-filters-backdrop')?.addEventListener('click', () => {
      closeFloatingFilters();
    });
    document.getElementById('fiflow-filters-close-btn')?.addEventListener('click', () => {
      closeFloatingFilters();
    });
    document.getElementById('fiflow-filters-done-btn')?.addEventListener('click', () => {
      closeFloatingFilters();
    });
    document.getElementById('fiflow-filters-clear-btn')?.addEventListener('click', () => {
      resetAllDashboardFilters();
    });

    const bar = document.getElementById('fiflow-active-filters-bar');
    if (bar && !bar.__fiflowChipBound) {
      bar.__fiflowChipBound = true;
      bar.addEventListener('click', (e) => {
        const removeBtn = e.target.closest?.('[data-clear-filter]');
        if (removeBtn) {
          resetDashboardFilter(removeBtn.getAttribute('data-clear-filter'));
          return;
        }
        const clearAllBtn = e.target.closest?.('[data-clear-all-filters]');
        if (clearAllBtn) {
          resetAllDashboardFilters();
        }
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !popover.hidden) {
        closeFloatingFilters();
      }
    });

    window.addEventListener('resize', () => {
      if (!popover.hidden) {
        if (window.innerWidth < 768) {
          document.body.style.overflow = 'hidden';
        } else {
          document.body.style.overflow = '';
        }
        positionDesktopFiltersPopover(_activeFilterTriggerEl);
      }
    });

    syncFloatingFiltersUi();
  }

  function bindTableControls(analytics) {
    const searchInput = document.getElementById('listSearch');
    if (searchInput && !searchInput.__fiflowBound) {
      searchInput.__fiflowBound = true;
      const urlQ = new URLSearchParams(window.location.search).get('q');
      if (urlQ) {
        searchInput.value = urlQ;
        state.searchQuery = urlQ;
      }
      let searchDebounce = null;
      searchInput.addEventListener('input', () => {
        state.searchQuery = searchInput.value.trim();
        state.page = 1;
        // Debounce 160ms: digitar não dispara 3 passadas + gráficos/tecla.
        clearTimeout(searchDebounce);
        searchDebounce = setTimeout(() => applyFiltersAndRehydrate(), 160);
      });
    }

    const baseTx = state.analytics?.transactions || analytics?.transactions || [];
    const totalTxCount = baseTx.length;

    // Atualização imediata dos labels dos 4 botões de filtro no carregamento
    syncAllFilterTriggerLabels();
    bindFloatingFiltersPopover();
    syncFloatingFiltersUi();

    // Filtro de Conta / Instituição (#account-origin-filter)
    const originLbl = document.getElementById('account-origin-label');
    const originDropdown = document.getElementById('account-origin-filter');
    if (originLbl) {
      if (state.originFilter === 'open_finance') {
        originLbl.textContent = 'Open Finance';
      } else if (state.originFilter === 'manual') {
        originLbl.textContent = 'Manual';
      } else if (state.selectedAccountId && state.selectedAccountId !== 'all') {
        const acc = (state.store?.accounts || []).find((a) => String(a.id) === String(state.selectedAccountId));
        originLbl.textContent = acc ? acc.name : 'Conta selecionada';
      } else {
        originLbl.textContent = currentPageName() === 'my-wallet.html' ? 'Todas as contas e cartões' : 'Todas as contas';
      }
    }
    if (originDropdown) {
      const accs = Array.isArray(state.store?.accounts) ? state.store.accounts : [];
      const accSig = accs.map((a) => `${a.id}:${a.name}`).join('|');
      if (originDropdown.__fiflowSig !== accSig) {
        originDropdown.__fiflowSig = accSig;
        const ul = originDropdown.querySelector('ul');
        if (ul) {
          ul.innerHTML = `
            <li data-origin-mode="all" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">Todas as contas e origens</li>
            <li data-origin-mode="origin:open_finance" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-success-300 hover:bg-bgray-100 dark:hover:dark:bg-darkblack-600">Somente Open Finance</li>
            <li data-origin-mode="origin:manual" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">Somente Manual</li>
            ${accs.map((a) => `<li data-origin-mode="acc:${escapeHtml(a.id)}" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">${escapeHtml(a.name)} (${escapeHtml(a.bankName || 'Banco')})</li>`).join('')}
          `;
          ul.querySelectorAll('li[data-origin-mode]').forEach((li) => {
            li.addEventListener('click', () => {
              const mode = li.getAttribute('data-origin-mode') || 'all';
              if (mode === 'all') {
                state.originFilter = 'all';
                state.selectedAccountId = 'all';
              } else if (mode === 'origin:open_finance') {
                state.originFilter = 'open_finance';
                state.selectedAccountId = 'all';
              } else if (mode === 'origin:manual') {
                state.originFilter = 'manual';
                state.selectedAccountId = 'all';
              } else if (mode.startsWith('acc:')) {
                state.originFilter = 'all';
                state.selectedAccountId = mode.slice(4);
              }
              state.page = 1;
              originDropdown.classList.add('hidden');
              originDropdown.style.display = 'none';
              applyFiltersAndRehydrate();
            });
          });
        }
      }
    }

    // 1. Filtro de Categoria (#category-filter / #province-filter) com Múltipla Seleção
    document.querySelectorAll('#category-filter, #province-filter').forEach((catDropdown) => {
      if (catDropdown.__fiflowTxCount === totalTxCount && catDropdown.querySelectorAll('li').length > 1) {
        syncCategoryCheckboxes();
        return;
      }
      catDropdown.__fiflowTxCount = totalTxCount;
      const ul = catDropdown.querySelector('ul');
      if (ul) {
        const catMap = new Map();
        baseTx.forEach((t) => {
          const c = t.cat || 'Outros';
          catMap.set(c, (catMap.get(c) || 0) + 1);
        });
        const sortedCats = Array.from(catMap.entries()).sort((a, b) => b[1] - a[1]);

        const isAll = !state.selectedCategories || state.selectedCategories.size === 0;

        ul.innerHTML =
          `<li data-cat="all" class="fiflow-all-cat-item cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600 flex items-center justify-between border-b border-bgray-100 dark:border-darkblack-400">
            <div class="flex items-center space-x-2.5 truncate">
              <span class="fiflow-all-check inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border ${isAll ? 'border-success-300 bg-success-300 text-white' : 'border-bgray-400 bg-transparent'}">
                ${isAll ? '<svg class="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"></path></svg>' : ''}
              </span>
              <span>Todas as Categorias</span>
            </div>
            <span class="text-xs text-bgray-400 font-normal ml-2">${baseTx.length}</span>
          </li>` +
          sortedCats
            .map(([catName, count]) => {
              const isSelected = Boolean(state.selectedCategories && state.selectedCategories.has(catName));
              return `<li data-cat="${escapeHtml(catName)}" class="fiflow-cat-row cursor-pointer px-4 py-2 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600 flex items-center justify-between transition-colors">
                <label class="flex items-center space-x-2.5 truncate cursor-pointer w-full py-0.5">
                  <input type="checkbox" value="${escapeHtml(catName)}" class="fiflow-cat-checkbox h-4 w-4 rounded border-bgray-400 text-success-300 focus:ring-0 focus:ring-offset-0 bg-transparent dark:border-darkblack-400 cursor-pointer shrink-0" ${isSelected ? 'checked' : ''} />
                  <span class="truncate">${escapeHtml(catName)}</span>
                </label>
                <span class="text-xs text-bgray-400 font-normal ml-2 shrink-0">${count}</span>
              </li>`;
            })
            .join('');

        // Clique em "Todas as Categorias" limpa todas as seleções
        const allLi = ul.querySelector('li[data-cat="all"]');
        if (allLi) {
          allLi.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            state.selectedCategories.clear();
            state.categoryFilter = 'all';
            state.page = 1;
            syncCategoryCheckboxes();
            applyFiltersAndRehydrate();
          });
        }

        // Toggle dos checkboxes individuais
        ul.querySelectorAll('.fiflow-cat-checkbox').forEach((chk) => {
          chk.addEventListener('change', (e) => {
            e.stopPropagation();
            const catName = chk.value;
            if (chk.checked) {
              state.selectedCategories.add(catName);
            } else {
              state.selectedCategories.delete(catName);
            }
            if (state.selectedCategories.size === 0) {
              state.categoryFilter = 'all';
            } else if (state.selectedCategories.size === 1) {
              state.categoryFilter = Array.from(state.selectedCategories)[0];
            } else {
              state.categoryFilter = 'multiple';
            }
            state.page = 1;
            syncCategoryCheckboxes();
            applyFiltersAndRehydrate();
          });
        });

        // Clique na linha fora do label
        ul.querySelectorAll('.fiflow-cat-row').forEach((row) => {
          row.addEventListener('click', (e) => {
            if (e.target.closest('label') || e.target.closest('input')) return;
            const chk = row.querySelector('.fiflow-cat-checkbox');
            if (chk) {
              chk.checked = !chk.checked;
              chk.dispatchEvent(new Event('change'));
            }
          });
        });
      }
    });

    // 2. Filtro de Tipo (#trans-filter-tb)
    document.querySelectorAll('#trans-filter-tb').forEach((typeDropdown) => {
      if (typeDropdown.__fiflowBound && typeDropdown.querySelector('li')) return;
      typeDropdown.__fiflowBound = true;
      const ul = typeDropdown.querySelector('ul');
      if (ul) {
        ul.innerHTML = `
          <li data-type="all" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">Todas as Transações</li>
          <li data-type="income" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-success-300 hover:bg-bgray-100">Receitas / Entradas (+)</li>
          <li data-type="expense" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-error-300 hover:bg-bgray-100">Despesas / Saídas (-)</li>
          <li data-type="pix" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">Somente PIX</li>
          <li data-type="credit" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">Cartão de Crédito</li>
          <li data-type="transfer" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">Transferências</li>
        `;
        ul.querySelectorAll('li[data-type]').forEach((li) => {
          li.addEventListener('click', () => {
            state.typeFilter = li.getAttribute('data-type');
            state.page = 1;
            typeDropdown.classList.add('hidden');
            typeDropdown.style.display = 'none';
            const label = typeDropdown.parentElement?.querySelector('button span');
            if (label) label.textContent = li.textContent.trim();
            applyFiltersAndRehydrate();
          });
        });
      }
    });

    // 2b. Filtro de Status (#table-filter): Efetivado (padrão) | Previsto | Todos
    const statusLabelsMap = {
      efetivado: 'Status: Efetivado',
      previsto: 'Status: Previsto',
      all: 'Status: Todos'
    };
    document.querySelectorAll('#table-filter').forEach((statusDropdown) => {
      const lbl = statusDropdown.parentElement?.querySelector('button span.text-success-300, button span:last-child');
      if (lbl) lbl.textContent = statusLabelsMap[state.statusFilter || 'efetivado'] || 'Status: Efetivado';
      if (statusDropdown.__fiflowBound && statusDropdown.querySelector('li[data-status]')) return;
      statusDropdown.__fiflowBound = true;
      const ul = statusDropdown.querySelector('ul');
      if (ul) {
        ul.innerHTML = `
          <li data-status="efetivado" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">Efetivado</li>
          <li data-status="previsto" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">Previsto</li>
          <li data-status="all" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">Todos</li>
        `;
        ul.querySelectorAll('li[data-status]').forEach((li) => {
          li.addEventListener('click', () => {
            state.statusFilter = li.getAttribute('data-status') || 'efetivado';
            state.page = 1;
            statusDropdown.classList.add('hidden');
            statusDropdown.style.display = 'none';
            if (lbl) lbl.textContent = statusLabelsMap[state.statusFilter] || 'Status: Efetivado';
            applyFiltersAndRehydrate();
          });
        });
      }
    });

    // 3. Filtro de Data / Período (#date-filter-table) com Múltipla Seleção
    document.querySelectorAll('#date-filter-table').forEach((dateDropdown) => {
      if (dateDropdown.__fiflowTxCount === totalTxCount && dateDropdown.querySelectorAll('li').length > 1) {
        syncPeriodCheckboxes();
        return;
      }
      dateDropdown.__fiflowTxCount = totalTxCount;
      const ul = dateDropdown.querySelector('ul');
      if (ul) {
        const nowPeriod = new Date().toISOString().slice(0, 7);
        const sortedPeriods = state.analytics?.sortedPeriods || analytics?.sortedPeriods || [];
        const activePeriods = sortedPeriods
          .filter((p) => p <= nowPeriod)
          .reverse();

        const isAll = !state.selectedPeriods || state.selectedPeriods.size === 0;

        ul.innerHTML =
          `<li data-period="all" class="fiflow-all-period-item cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600 flex items-center justify-between border-b border-bgray-100 dark:border-darkblack-400">
            <div class="flex items-center space-x-2.5 truncate">
              <span class="fiflow-all-period-check inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border ${isAll ? 'border-success-300 bg-success-300 text-white' : 'border-bgray-400 bg-transparent'}">
                ${isAll ? '<svg class="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7"></path></svg>' : ''}
              </span>
              <span>Todos os Períodos</span>
            </div>
          </li>` +
          activePeriods
            .map((p) => {
              const [y, m] = p.split('-');
              const idx = Math.max(0, Math.min(11, Number(m) - 1));
              const label = `${MONTH_FULL_PT[idx]} ${y}`;
              const isCurrent = p === nowPeriod ? ' <span class="text-xs text-success-300 ml-1 font-bold">(Mês Atual)</span>' : '';
              const isSelected = Boolean(state.selectedPeriods && state.selectedPeriods.has(p));
              return `<li data-period="${p}" class="fiflow-period-row cursor-pointer px-4 py-2 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600 flex items-center justify-between transition-colors">
                <label class="flex items-center space-x-2.5 truncate cursor-pointer w-full py-0.5">
                  <input type="checkbox" value="${p}" class="fiflow-period-checkbox h-4 w-4 rounded border-bgray-400 text-success-300 focus:ring-0 focus:ring-offset-0 bg-transparent dark:border-darkblack-400 cursor-pointer shrink-0" ${isSelected ? 'checked' : ''} />
                  <span class="truncate">${label}</span>
                </label>
                <span>${isCurrent}</span>
              </li>`;
            })
            .join('');

        // Clique em "Todos os Períodos" limpa as seleções
        const allLi = ul.querySelector('li[data-period="all"]');
        if (allLi) {
          allLi.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            state.selectedPeriods.clear();
            state.periodFilter = 'all';
            state.page = 1;
            syncPeriodCheckboxes();
            applyFiltersAndRehydrate();
          });
        }

        // Toggle dos checkboxes individuais de período
        ul.querySelectorAll('.fiflow-period-checkbox').forEach((chk) => {
          chk.addEventListener('change', (e) => {
            e.stopPropagation();
            const period = chk.value;
            if (chk.checked) {
              state.selectedPeriods.add(period);
            } else {
              state.selectedPeriods.delete(period);
            }
            if (state.selectedPeriods.size === 0) {
              state.periodFilter = 'all';
            } else if (state.selectedPeriods.size === 1) {
              state.periodFilter = Array.from(state.selectedPeriods)[0];
            } else {
              state.periodFilter = 'multiple';
            }
            state.page = 1;
            syncPeriodCheckboxes();
            applyFiltersAndRehydrate();
          });
        });

        // Clique na linha fora do label
        ul.querySelectorAll('.fiflow-period-row').forEach((row) => {
          row.addEventListener('click', (e) => {
            if (e.target.closest('label') || e.target.closest('input')) return;
            const chk = row.querySelector('.fiflow-period-checkbox');
            if (chk) {
              chk.checked = !chk.checked;
              chk.dispatchEvent(new Event('change'));
            }
          });
        });
      }
    });

    // 4. Filtro de Faixa de valor (#amount-filter) com opção De/Até
    document.querySelectorAll('#amount-filter').forEach((amountDropdown) => {
      if (amountDropdown.__fiflowBound && amountDropdown.querySelector('li')) return;
      amountDropdown.__fiflowBound = true;
      const ul = amountDropdown.querySelector('ul');
      if (ul) {
        const minStr = state.amountMin !== null ? String(state.amountMin) : '';
        const maxStr = state.amountMax !== null ? String(state.amountMax) : '';
        ul.innerHTML = `
          <li class="px-4 py-3 border-b border-bgray-100 dark:border-darkblack-400">
            <p class="mb-2 text-xs font-bold text-bgray-600 dark:text-bgray-50">Faixa personalizada (R$)</p>
            <div class="flex items-center gap-2">
              <input type="number" step="0.01" min="0" placeholder="De" value="${escapeHtml(minStr)}" class="fiflow-amt-min h-9 w-full rounded-lg border border-bgray-300 bg-bgray-50 px-2.5 text-xs font-semibold text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-600 dark:text-white" />
              <input type="number" step="0.01" min="0" placeholder="Até" value="${escapeHtml(maxStr)}" class="fiflow-amt-max h-9 w-full rounded-lg border border-bgray-300 bg-bgray-50 px-2.5 text-xs font-semibold text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-600 dark:text-white" />
              <button type="button" class="fiflow-amt-apply shrink-0 rounded-lg bg-success-300 px-3 py-2 text-xs font-bold text-white hover:bg-success-400">Aplicar</button>
            </div>
          </li>
          <li data-amt="all" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">Todos os Valores</li>
          <li data-amt="0-100" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">Até R$ 100</li>
          <li data-amt="100-500" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">R$ 100 a R$ 500</li>
          <li data-amt="500-1000" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">R$ 500 a R$ 1.000</li>
          <li data-amt="1000-5000" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">R$ 1.000 a R$ 5.000</li>
          <li data-amt="5000+" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">Acima de R$ 5.000</li>
        `;
        const minInp = ul.querySelector('.fiflow-amt-min');
        const maxInp = ul.querySelector('.fiflow-amt-max');
        const applyBtn = ul.querySelector('.fiflow-amt-apply');
        [minInp, maxInp].forEach((inp) => {
          if (inp) inp.addEventListener('click', (e) => e.stopPropagation());
        });
        if (applyBtn) {
          applyBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const minV = minInp?.value !== '' ? parseFloat(minInp.value) : null;
            const maxV = maxInp?.value !== '' ? parseFloat(maxInp.value) : null;
            state.amountMin = Number.isFinite(minV) ? Math.max(0, minV) : null;
            state.amountMax = Number.isFinite(maxV) ? Math.max(0, maxV) : null;
            state.amountFilter = (state.amountMin !== null || state.amountMax !== null) ? 'custom' : 'all';
            state.page = 1;
            amountDropdown.classList.add('hidden');
            amountDropdown.style.display = 'none';
            applyFiltersAndRehydrate();
          });
        }
        ul.querySelectorAll('li[data-amt]').forEach((li) => {
          li.addEventListener('click', () => {
            state.amountFilter = li.getAttribute('data-amt');
            state.amountMin = null;
            state.amountMax = null;
            if (minInp) minInp.value = '';
            if (maxInp) maxInp.value = '';
            state.page = 1;
            amountDropdown.classList.add('hidden');
            amountDropdown.style.display = 'none';
            const label = amountDropdown.parentElement?.querySelector('button span');
            if (label) label.textContent = li.textContent.trim();
            applyFiltersAndRehydrate();
          });
        });
      }
    });

    // Fechamento de dropdown ao clicar fora
    if (!document.__fiflowFilterDismissBound) {
      document.__fiflowFilterDismissBound = true;
      document.addEventListener('click', (e) => {
        const isTrigger = e.target.closest('button[onclick*="dateFilterAction"]');
        const isMenu = e.target.closest('#category-filter, #province-filter, #amount-filter, #date-filter-table, #trans-filter-tb, #date-filter-body, #month-filter, #table-filter, #bills-period-filter, #bills-account-filter, #bills-category-filter, #bills-status-filter, #budgets-month-filter, #budgets-type-filter, #budgets-status-filter, #date-selector-filter, #account-origin-filter, #cat-group-filter, #cat-period-filter, #cat-status-filter, #noti-type-filter, #noti-period-filter, #noti-status-filter');
        if (!isTrigger && !isMenu) {
          document
            .querySelectorAll('#category-filter, #province-filter, #amount-filter, #date-filter-table, #trans-filter-tb, #date-filter-body, #month-filter, #table-filter, #bills-period-filter, #bills-account-filter, #bills-category-filter, #bills-status-filter, #budgets-month-filter, #budgets-type-filter, #budgets-status-filter, #date-selector-filter, #account-origin-filter, #cat-group-filter, #cat-period-filter, #cat-status-filter, #noti-type-filter, #noti-period-filter, #noti-status-filter')
            .forEach((dd) => {
              dd.classList.add('hidden');
              dd.style.display = 'none';
            });
        }
      });
    }
  }

  // ==================== PAINEL LATERAL DE DETALHE DA FATURA ====================
  function ensureBillDetailDrawer() {
    let drawer = document.getElementById('fiflowBillDetailDrawer');
    if (drawer) return drawer;

    drawer = document.createElement('div');
    drawer.id = 'fiflowBillDetailDrawer';
    drawer.className = 'fixed inset-0 z-50 hidden justify-end bg-black/60 backdrop-blur-sm';
    drawer.innerHTML = `
      <aside role="dialog" aria-modal="true" aria-labelledby="fiflowBillDrawerTitle"
        class="flex h-full w-full max-w-md flex-col overflow-y-auto border-l border-bgray-200 bg-white p-6 shadow-2xl dark:border-darkblack-400 dark:bg-darkblack-600">
        <div class="mb-4 flex items-start justify-between border-b border-bgray-200 pb-4 dark:border-darkblack-400">
          <div class="min-w-0 pr-3">
            <div class="flex flex-wrap items-center gap-2">
              <h3 id="fiflowBillDrawerTitle" class="truncate text-lg font-bold text-bgray-900 dark:text-white">Detalhe da Fatura</h3>
              <span id="fiflowBillDrawerOriginBadge" class="rounded-full bg-bgray-100 px-2.5 py-0.5 text-[10px] font-bold text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50">Manual</span>
            </div>
            <p id="fiflowBillDrawerSubtitle" class="mt-0.5 text-xs text-bgray-500 dark:text-bgray-50">Cartão de crédito</p>
          </div>
          <button type="button" id="fiflowBillDrawerClose"
            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-bgray-100 text-bgray-700 transition hover:bg-bgray-200 dark:bg-darkblack-500 dark:text-white"
            aria-label="Fechar detalhes da fatura">
            <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
          </button>
        </div>

        <div class="mb-4">
          <label for="fiflowBillDrawerMonthSelect" class="mb-1.5 block text-xs font-semibold text-bgray-600 dark:text-bgray-50">Mês da fatura</label>
          <select id="fiflowBillDrawerMonthSelect"
            class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white"></select>
        </div>

        <div id="fiflowBillDrawerSummary" class="mb-5 space-y-4"></div>

        <div class="flex-1">
          <div class="mb-3 flex items-center justify-between">
            <h4 class="text-sm font-bold text-bgray-900 dark:text-white">Compras da fatura</h4>
            <span id="fiflowBillDrawerTxCount" class="rounded-full bg-bgray-100 px-2.5 py-0.5 text-xs font-semibold text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50">0 compras</span>
          </div>
          <div id="fiflowBillDrawerTxList" class="space-y-2.5"></div>
        </div>
      </aside>
    `;
    document.body.appendChild(drawer);

    const closeDrawer = () => {
      drawer.classList.add('hidden');
      drawer.classList.remove('flex');
      drawer.removeAttribute('data-active-card-id');
      drawer.removeAttribute('data-active-month');
    };
    document.getElementById('fiflowBillDrawerClose').onclick = closeDrawer;
    drawer.addEventListener('click', (e) => {
      if (e.target === drawer) closeDrawer();
    });
    if (!global.__fiflowBillDrawerEscBound) {
      global.__fiflowBillDrawerEscBound = true;
      global.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          const d = document.getElementById('fiflowBillDetailDrawer');
          if (d && !d.classList.contains('hidden')) closeDrawer();
        }
      });
    }
    return drawer;
  }

  function renderBillDetailDrawerContent(faturas, targetMes) {
    const selected = (targetMes && faturas.find((f) => f.mes === targetMes)) || faturas[0];
    if (!selected) return;

    const drawer = document.getElementById('fiflowBillDetailDrawer');
    if (drawer) {
      drawer.setAttribute('data-active-card-id', selected.cartaoId);
      drawer.setAttribute('data-active-month', selected.mes);
    }

    const titleEl = document.getElementById('fiflowBillDrawerTitle');
    const subEl = document.getElementById('fiflowBillDrawerSubtitle');
    const originBadge = document.getElementById('fiflowBillDrawerOriginBadge');
    const monthSelect = document.getElementById('fiflowBillDrawerMonthSelect');
    const summaryEl = document.getElementById('fiflowBillDrawerSummary');
    const txCountEl = document.getElementById('fiflowBillDrawerTxCount');
    const txListEl = document.getElementById('fiflowBillDrawerTxList');

    if (titleEl) titleEl.textContent = selected.cartaoNome;
    if (subEl) subEl.textContent = `${selected.bancoNome} • Fecha dia ${selected.diaFechamento} • Vence dia ${selected.diaVencimento}`;
    if (originBadge) {
      originBadge.textContent = selected.origem === 'open_finance' ? 'Open Finance' : 'Calculada';
      originBadge.className = selected.origem === 'open_finance'
        ? 'rounded-full bg-success-50 px-2.5 py-0.5 text-[10px] font-bold text-success-300 dark:bg-success-300/10'
        : 'rounded-full bg-bgray-100 px-2.5 py-0.5 text-[10px] font-bold text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50';
    }

    if (monthSelect) {
      monthSelect.innerHTML = faturas
        .map((f) => {
          const parts = f.mes.split('-');
          const mLabel = MONTH_FULL_PT[Math.max(0, Number(parts[1]) - 1)] || f.mes;
          const statusLbl = f.status === 'paga' ? 'Paga' : (f.status === 'fechada' ? 'Fechada' : 'Aberta');
          return `<option value="${escapeHtml(f.mes)}" ${f.mes === selected.mes ? 'selected' : ''}>${escapeHtml(mLabel)} ${escapeHtml(parts[0])} (${statusLbl})</option>`;
        })
        .join('');
      monthSelect.onchange = () => renderBillDetailDrawerContent(faturas, monthSelect.value);
    }

    const statusLabelMap = { aberta: 'Aberta', fechada: 'Fechada', paga: 'Paga' };
    const statusBadgeClass = selected.status === 'paga'
      ? 'bg-success-50 text-success-300 dark:bg-success-300/10'
      : (selected.status === 'fechada'
        ? 'bg-bgray-100 text-bgray-900 dark:bg-darkblack-500 dark:text-white'
        : 'bg-error-50 text-error-300 dark:bg-darkblack-500');

    const isOverLimit = selected.hasUsableLimit && selected.limitUsedPct > 100;
    const pctValue = selected.hasUsableLimit ? selected.limitUsedPct : 0;
    const limitMarkerPercent = isOverLimit ? (100 / pctValue) * 100 : 100;
    const limitLabel = selected.hasUsableLimit ? formatBRL(selected.limite) : 'Não informado';

    if (summaryEl) {
      summaryEl.innerHTML = `
        <div class="rounded-xl border border-bgray-200 bg-bgray-50 p-4 dark:border-darkblack-400 dark:bg-darkblack-500">
          <div class="mb-3 flex items-center justify-between">
            <span class="text-xs font-semibold text-bgray-500 dark:text-bgray-50">Total da fatura</span>
            <span class="rounded-full px-2.5 py-0.5 text-[11px] font-bold ${statusBadgeClass}">${escapeHtml(statusLabelMap[selected.status] || 'Aberta')}</span>
          </div>
          <p id="fiflowBillDrawerTotal" data-money="true" class="text-2xl font-bold tabular-nums text-bgray-900 dark:text-white">${formatBRL(selected.total)}</p>
          <div class="mt-3 grid grid-cols-2 gap-3 border-t border-bgray-200 pt-3 text-xs dark:border-darkblack-400">
            <div>
              <span class="block text-bgray-500 dark:text-bgray-50">Fechamento</span>
              <strong id="fiflowBillDrawerClosingDate" class="text-bgray-900 dark:text-white">${formatDateBR(selected.fechamento)}</strong>
            </div>
            <div>
              <span class="block text-bgray-500 dark:text-bgray-50">Vencimento</span>
              <strong id="fiflowBillDrawerDueDate" class="text-bgray-900 dark:text-white">${formatDateBR(selected.vencimento)}</strong>
            </div>
          </div>
        </div>

        <div class="fiflow-consumption-box w-full">
          <div class="fiflow-consumption-top">
            <span class="fiflow-consumption-label">Limite usado</span>
            <span class="fiflow-consumption-pct ${isOverLimit ? 'is-over' : 'is-good'}">${pctValue.toFixed(1).replace('.', ',')}%</span>
          </div>
          <div class="fiflow-threshold-track">
            ${isOverLimit ? `
              <div class="fiflow-threshold-fill-covered" style="width: ${limitMarkerPercent.toFixed(2)}%;"></div>
              <div class="fiflow-threshold-fill-deficit" style="width: ${Math.max(0, 100 - limitMarkerPercent).toFixed(2)}%;"></div>
            ` : `
              <div class="fiflow-threshold-fill-safe" style="width: ${Math.min(100, pctValue).toFixed(2)}%;"></div>
            `}
          </div>
          <div class="fiflow-consumption-scale">
            <span data-money="true">Usado: ${formatBRL(selected.limiteUsado)}</span>
            <span data-money="true">Limite: ${limitLabel}</span>
          </div>
        </div>
      `;
    }

    if (txCountEl) {
      txCountEl.textContent = `${selected.compras.length} ${selected.compras.length === 1 ? 'compra' : 'compras'}`;
    }

    if (txListEl) {
      if (selected.compras.length === 0) {
        txListEl.innerHTML = `<p class="rounded-xl border border-bgray-200 p-6 text-center text-sm text-bgray-500 dark:border-darkblack-400 dark:text-bgray-50">Nenhuma compra lançada neste ciclo de fatura.</p>`;
      } else {
        const rowsHtml = selected.compras
          .map((tx) => {
            const isCredit = tx.tipo === 'receita';
            const valLabel = `${isCredit ? '-' : ''}${formatBRL(tx.valor)}`;
            return `
              <div class="flex items-center justify-between rounded-xl border border-bgray-200 px-3.5 py-2.5 dark:border-darkblack-400">
                <div class="min-w-0 pr-2">
                  <p class="truncate text-sm font-semibold text-bgray-900 dark:text-white" title="${escapeHtml(tx.descricao)}">${escapeHtml(tx.descricao)}</p>
                  <p class="mt-0.5 text-xs text-bgray-500 dark:text-bgray-50">${formatDateBR(tx.data)} • ${escapeHtml(tx.categoriaId || tx.cat || 'Outros')}${tx.status === 'previsto' ? ' • Previsto' : ''}</p>
                </div>
                <span data-money="true" class="shrink-0 text-sm font-bold tabular-nums ${isCredit ? 'text-success-300' : 'text-bgray-900 dark:text-white'}">${valLabel}</span>
              </div>
            `;
          })
          .join('');
        txListEl.innerHTML = `${rowsHtml}
          <div class="flex items-center justify-between border-t border-bgray-200 pt-3 text-sm font-bold dark:border-darkblack-400">
            <span class="text-bgray-600 dark:text-bgray-50">Soma das compras</span>
            <span id="fiflowBillDrawerComprasSum" data-money="true" class="tabular-nums text-bgray-900 dark:text-white">${formatBRL(selected.totalCalculadoCompras)}</span>
          </div>`;
      }
    }

    global.FiFlowPrivacy?.applyMoneyMasks?.(drawer || document.body);
  }

  function openBillDetailDrawer(cartaoId, targetMes = null) {
    if (!cartaoId || !global.FiFlowSelectors?.getFaturasCartao || !state.store) return;
    const model = state.analytics?.model || state.store;
    const faturas = global.FiFlowSelectors.getFaturasCartao(model, cartaoId);
    if (!faturas || faturas.length === 0) return;

    const drawer = ensureBillDetailDrawer();
    const defaultMes = targetMes || (global.FiFlowSelectors.getFaturaAtualCartao(model, cartaoId)?.mes) || faturas[0].mes;
    renderBillDetailDrawerContent(faturas, defaultMes);
    drawer.classList.remove('hidden');
    drawer.classList.add('flex');
  }

  // ==================== CONTAS A PAGAR (MODAL & PÁGINA bills.html) ====================
  function ensureBillPayableModal() {
    let modal = document.getElementById('fiflowBillPayableModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'fiflowBillPayableModal';
    modal.className = 'fixed inset-0 z-50 hidden items-center justify-center bg-black/60 p-4 transition-all duration-300 backdrop-blur-sm';
    modal.innerHTML = `
      <div class="w-full max-w-lg rounded-2xl border border-bgray-200 bg-white p-6 shadow-2xl dark:border-darkblack-400 dark:bg-darkblack-600">
        <div class="mb-4 flex items-center justify-between border-b border-bgray-200 pb-3.5 dark:border-darkblack-400">
          <div>
            <h3 id="fiflowBillPayableModalTitle" class="text-xl font-bold text-bgray-900 dark:text-white">Nova conta a pagar</h3>
            <p class="mt-0.5 text-xs text-bgray-500 dark:text-bgray-50">Cadastre vencimentos únicos, mensais ou anuais</p>
          </div>
          <button type="button" id="fiflowBillPayableClose" class="flex h-9 w-9 items-center justify-center rounded-xl bg-bgray-100 text-bgray-700 transition hover:bg-bgray-200 dark:bg-darkblack-500 dark:text-white">
            <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
          </button>
        </div>

        <form id="fiflowBillPayableForm" class="space-y-4">
          <input type="hidden" id="fiflowBillPayableId" value="" />
          <div>
            <label for="fiflowBillPayableDesc" class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Descrição</label>
            <input type="text" id="fiflowBillPayableDesc" placeholder="Ex.: Aluguel, Internet, Energia Elétrica" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" required />
          </div>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label for="fiflowBillPayableAmount" class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Valor (R$)</label>
              <input type="text" id="fiflowBillPayableAmount" placeholder="0,00" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" required />
            </div>
            <div>
              <label for="fiflowBillPayableDueDate" class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Vencimento</label>
              <input type="date" id="fiflowBillPayableDueDate" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" required />
            </div>
          </div>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label for="fiflowBillPayableRecurrence" class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Recorrência</label>
              <select id="fiflowBillPayableRecurrence" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white">
                <option value="unica">Única</option>
                <option value="mensal">Mensal</option>
                <option value="anual">Anual</option>
              </select>
            </div>
            <div>
              <label for="fiflowBillPayableStatus" class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Status</label>
              <select id="fiflowBillPayableStatus" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white">
                <option value="aberta">Aberta</option>
                <option value="paga">Paga</option>
                <option value="atrasada">Atrasada</option>
              </select>
            </div>
          </div>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label for="fiflowBillPayableCategory" class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Categoria</label>
              <select id="fiflowBillPayableCategory" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white"></select>
            </div>
            <div>
              <label for="fiflowBillPayableAccount" class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Conta vinculada</label>
              <select id="fiflowBillPayableAccount" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white"></select>
            </div>
          </div>
          <div id="fiflowBillPayableError" class="hidden text-center text-xs font-semibold text-error-300"></div>
          <div class="flex items-center gap-2.5 pt-2">
            <button type="button" id="fiflowBillPayableCancel" class="flex-1 rounded-xl border border-bgray-300 py-3 text-sm font-semibold text-bgray-700 transition hover:bg-bgray-50 dark:border-darkblack-400 dark:text-white dark:hover:bg-darkblack-500">Cancelar</button>
            <button type="submit" id="fiflowBillPayableSubmit" class="flex-1 rounded-xl bg-success-300 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-success-400">Salvar conta</button>
          </div>
        </form>
      </div>
    `;
    document.body.appendChild(modal);

    const closeModal = () => {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    };
    document.getElementById('fiflowBillPayableClose').onclick = closeModal;
    document.getElementById('fiflowBillPayableCancel').onclick = closeModal;
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });
    return modal;
  }

  function openBillPayableModal(billId = null) {
    if (!state.store) return;
    const modal = ensureBillPayableModal();
    const list = Array.isArray(state.store.contasPagar) ? state.store.contasPagar : [];
    const existing = billId ? list.find((b) => String(b.id) === String(billId)) : null;
    const todayIso = global.FiFlowSelectors?.getTodayParts ? global.FiFlowSelectors.getTodayParts().iso : new Date().toISOString().slice(0, 10);

    document.getElementById('fiflowBillPayableId').value = existing ? existing.id : '';
    document.getElementById('fiflowBillPayableModalTitle').textContent = existing ? 'Editar conta a pagar' : 'Nova conta a pagar';
    document.getElementById('fiflowBillPayableSubmit').textContent = existing ? 'Salvar alterações' : 'Salvar conta';
    document.getElementById('fiflowBillPayableDesc').value = existing ? existing.descricao : '';
    document.getElementById('fiflowBillPayableAmount').value = existing
      ? Number(existing.valor || 0).toFixed(2).replace('.', ',')
      : '';
    document.getElementById('fiflowBillPayableDueDate').value = existing ? existing.vencimento : todayIso;
    document.getElementById('fiflowBillPayableRecurrence').value = existing ? (existing.recorrencia || 'unica') : 'unica';
    document.getElementById('fiflowBillPayableStatus').value = existing ? (existing.status || 'aberta') : 'aberta';
    const errEl = document.getElementById('fiflowBillPayableError');
    errEl.classList.add('hidden');

    const catSel = document.getElementById('fiflowBillPayableCategory');
    const selectedCat = existing ? existing.categoriaId : 'Outros';
    catSel.innerHTML = buildCategorySelectOptionsHtml(selectedCat, state.store);

    const accSel = document.getElementById('fiflowBillPayableAccount');
    const accountItems = global.FiFlowSelectors?.selectWalletAccountItems
      ? global.FiFlowSelectors.selectWalletAccountItems(state.analytics?.model || state.store)
      : (state.store.accounts || []);
    const selectedAccId = existing ? String(existing.contaId || '') : '';
    accSel.innerHTML = `<option value="">Sem conta vinculada</option>` + accountItems
      .map((a) => `<option value="${escapeHtml(a.id)}" ${String(a.id) === selectedAccId ? 'selected' : ''}>${escapeHtml(a.name)} (${escapeHtml(a.bankLabel || 'Instituição')})</option>`)
      .join('');

    modal.classList.remove('hidden');
    modal.classList.add('flex');

    const form = document.getElementById('fiflowBillPayableForm');
    form.onsubmit = async (e) => {
      e.preventDefault();
      errEl.classList.add('hidden');
      const desc = document.getElementById('fiflowBillPayableDesc').value.trim();
      const rawAmt = document.getElementById('fiflowBillPayableAmount').value.replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, '');
      const valor = Math.round(Math.abs(parseFloat(rawAmt) || 0) * 100) / 100;
      const vencimento = document.getElementById('fiflowBillPayableDueDate').value || todayIso;
      const recorrencia = document.getElementById('fiflowBillPayableRecurrence').value || 'unica';
      const status = document.getElementById('fiflowBillPayableStatus').value || 'aberta';
      const categoriaId = catSel.value || 'Outros';
      const contaId = accSel.value || '';

      if (!desc || valor <= 0 || !vencimento) {
        errEl.textContent = 'Preencha descrição, vencimento e valor maior que zero.';
        errEl.classList.remove('hidden');
        return;
      }

      const submitBtn = document.getElementById('fiflowBillPayableSubmit');
      submitBtn.disabled = true;
      submitBtn.textContent = 'Salvando...';

      try {
        const currentList = Array.isArray(state.store.contasPagar) ? [...state.store.contasPagar] : [];
        if (existing) {
          const idx = currentList.findIndex((b) => String(b.id) === String(existing.id));
          const updatedItem = {
            ...existing,
            descricao: desc,
            valor,
            vencimento,
            recorrencia,
            categoriaId,
            contaId,
            status
          };
          if (idx >= 0) currentList[idx] = updatedItem;
          else currentList.unshift(updatedItem);
        } else {
          currentList.unshift({
            id: `cp-${Date.now()}`,
            descricao: desc,
            valor,
            vencimento,
            recorrencia,
            categoriaId,
            contaId,
            status,
            pagamentosPorData: status === 'paga' ? { [vencimento]: 'paga' } : {}
          });
        }
        await saveStoreMutation({ ...state.store, contasPagar: currentList });
        modal.classList.add('hidden');
        modal.classList.remove('flex');
        showToast(existing ? 'Conta a pagar atualizada com sucesso!' : 'Conta a pagar cadastrada com sucesso!');
        await bootHydration(true);
      } catch (err) {
        errEl.textContent = err.message || 'Erro ao salvar conta a pagar.';
        errEl.classList.remove('hidden');
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = existing ? 'Salvar alterações' : 'Salvar conta';
      }
    };
  }

  async function toggleBillPayableOccurrenceStatus(contaPagarId, occDate) {
    if (!state.store) return;
    const list = Array.isArray(state.store.contasPagar) ? [...state.store.contasPagar] : [];
    const idx = list.findIndex((b) => String(b.id) === String(contaPagarId));
    if (idx === -1) return;
    const item = { ...list[idx] };
    const map = (item.pagamentosPorData && typeof item.pagamentosPorData === 'object') ? { ...item.pagamentosPorData } : {};
    const curState = map[occDate] || (occDate === item.vencimento ? item.status : 'aberta');
    const nextState = curState === 'paga' ? 'aberta' : 'paga';
    const okToggle = await confirmActionDialog({
      title: nextState === 'paga' ? 'Marcar como paga?' : 'Reabrir esta conta?',
      message: nextState === 'paga'
        ? `"${item.descricao}" (${formatBRL(item.valor)}, vencimento ${formatDateBR(occDate)}) será marcada como paga e sai das contas em aberto/atrasadas. Isso não paga o boleto no banco; é só o registro no FiFlow.`
        : `"${item.descricao}" (${formatBRL(item.valor)}, vencimento ${formatDateBR(occDate)}) volta para em aberto e pode aparecer como atrasada.`,
      confirmLabel: nextState === 'paga' ? 'Marcar como paga' : 'Reabrir conta',
      danger: false
    });
    if (!okToggle) return;
    map[occDate] = nextState;
    item.pagamentosPorData = map;
    if (occDate === item.vencimento || item.recorrencia === 'unica') {
      item.status = nextState;
    }
    list[idx] = item;
    await saveStoreMutation({ ...state.store, contasPagar: list });
    showToast(nextState === 'paga' ? 'Conta marcada como paga!' : 'Conta reaberta com sucesso!');
    await bootHydration(true);
  }

  async function deleteBillPayable(contaPagarId) {
    if (!state.store) return;
    const target = (Array.isArray(state.store.contasPagar) ? state.store.contasPagar : [])
      .find((b) => String(b.id) === String(contaPagarId));
    if (!target) return;
    const recorrente = target.recorrencia && target.recorrencia !== 'unica';
    const okDelete = await confirmActionDialog({
      title: 'Excluir esta conta a pagar?',
      message: `"${target.descricao}" (${formatBRL(target.valor)}, vencimento ${formatDateBR(target.vencimento)}) será removida${recorrente ? ' com todas as ocorrências futuras da recorrência' : ''} e deixa de aparecer em Contas a pagar, atrasadas e lembretes. Os lançamentos já efetivados no banco não são apagados. Esta exclusão não tem desfazer.`,
      confirmLabel: 'Excluir conta'
    });
    if (!okDelete) return;
    const list = (Array.isArray(state.store.contasPagar) ? state.store.contasPagar : [])
      .filter((b) => String(b.id) !== String(contaPagarId));
    await saveStoreMutation({ ...state.store, contasPagar: list });
    showToast('Conta a pagar removida!');
    await bootHydration(true);
  }

  function hydrateBillsPage(store, analytics) {
    if (currentPageName() !== 'bills.html' || !global.FiFlowSelectors) return;
    const model = analytics?.model || store;
    const today = global.FiFlowSelectors.getTodayParts();
    const activePeriodo = state.billsPeriod === 'current' ? today.period : state.billsPeriod;

    // Detecta contas recorrentes previstas via Open Finance
    const predictedBills = global.FiFlowSelectors?.detectRecurringBillsForecast
      ? global.FiFlowSelectors.detectRecurringBillsForecast(model, { activePeriod: activePeriodo })
      : [];

    // 1. KPIs do período selecionado (contas confirmadas separadas das sugestões Open Finance)
    const kpis = global.FiFlowSelectors.selectContasPagarKPIs(model, activePeriodo);
    const openEl = document.getElementById('fiflow-bills-kpi-open');
    const openBadge = document.getElementById('fiflow-bills-kpi-open-badge');
    const paidEl = document.getElementById('fiflow-bills-kpi-paid');
    const paidBadge = document.getElementById('fiflow-bills-kpi-paid-badge');
    const overdueEl = document.getElementById('fiflow-bills-kpi-overdue');
    const overdueBadge = document.getElementById('fiflow-bills-kpi-overdue-badge');

    const openSum = kpis.aPagarNoMes;
    const openCount = kpis.openCount;
    const paidSum = kpis.pago;
    const paidCount = kpis.paidCount;
    const predictedOpenCount = (activePeriodo === today.period || activePeriodo === 'all')
      ? predictedBills.filter((pb) => pb.status === 'aberta').length
      : 0;

    if (openEl) openEl.textContent = formatBRL(openSum);
    if (openBadge) {
      openBadge.textContent = predictedOpenCount > 0
        ? `${openCount} ${openCount === 1 ? 'conta' : 'contas'} (+${predictedOpenCount} sug.)`
        : `${openCount} ${openCount === 1 ? 'conta' : 'contas'}`;
    }
    if (paidEl) paidEl.textContent = formatBRL(paidSum);
    if (paidBadge) paidBadge.textContent = `${paidCount} ${paidCount === 1 ? 'conta' : 'contas'}`;
    if (overdueEl) overdueEl.textContent = formatBRL(kpis.atrasadas);
    if (overdueBadge) overdueBadge.textContent = `${kpis.overdueCount} ${kpis.overdueCount === 1 ? 'conta' : 'contas'}`;

    // 2. Popula filtros Período e Categoria
    const periodDd = document.querySelector('#bills-period-filter ul');
    const periodLbl = document.getElementById('bills-period-label');
    const periodOptions = [];
    const baseParts = today.period.split('-');
    const baseTotalMonths = Number(baseParts[0]) * 12 + (Number(baseParts[1]) - 1);
    for (let offset = -1; offset <= 12; offset++) {
      const t = baseTotalMonths + offset;
      const y = Math.floor(t / 12);
      const m = (t % 12) + 1;
      const ym = `${y}-${String(m).padStart(2, '0')}`;
      const label = `${MONTH_LABELS_PT[m - 1]}/${y}${offset === 0 ? ' (Mês atual)' : ''}`;
      periodOptions.push({ ym, label });
    }
    if (periodDd) {
      periodDd.innerHTML = `<li data-bill-period="all" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">Todos os Períodos</li>` +
        periodOptions.map((o) => `<li data-bill-period="${o.ym}" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">${escapeHtml(o.label)}</li>`).join('');
      periodDd.querySelectorAll('li[data-bill-period]').forEach((li) => {
        li.onclick = () => {
          state.billsPeriod = li.getAttribute('data-bill-period') || 'current';
          state.billsPage = 1;
          const menu = document.getElementById('bills-period-filter');
          if (menu) { menu.classList.add('hidden'); menu.style.display = 'none'; }
          hydrateBillsPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
        };
      });
    }
    if (periodLbl) {
      const found = periodOptions.find((o) => o.ym === activePeriodo);
      periodLbl.textContent = activePeriodo === 'all' ? 'Todos os Períodos' : (found ? found.label : activePeriodo);
    }

    const catDd = document.querySelector('#bills-category-filter ul');
    const catLbl = document.getElementById('bills-category-label');
    const allOccForCats = global.FiFlowSelectors.getContasPagarOcorrencias(model, { monthsAhead: 12 });

    const accDd = document.querySelector('#bills-account-filter ul');
    const accLbl = document.getElementById('bills-account-label');
    const accOptionsMap = new Map();
    [...allOccForCats, ...predictedBills].forEach((item) => {
      const key = item.contaId ? String(item.contaId) : (item.contaNome || '');
      if (key && item.contaNome && item.contaNome !== 'Sem conta vinculada') {
        accOptionsMap.set(key, item.contaNome);
      }
    });
    if (accDd) {
      accDd.innerHTML = `<li data-bill-acc="all" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">Todas as contas e cartões</li>` +
        Array.from(accOptionsMap.entries())
          .sort((a, b) => a[1].localeCompare(b[1], 'pt-BR'))
          .map(([val, label]) => `<li data-bill-acc="${escapeHtml(val)}" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">${escapeHtml(label)}</li>`)
          .join('');
      accDd.querySelectorAll('li[data-bill-acc]').forEach((li) => {
        li.onclick = () => {
          state.billsAccount = li.getAttribute('data-bill-acc') || 'all';
          state.billsPage = 1;
          const menu = document.getElementById('bills-account-filter');
          if (menu) { menu.classList.add('hidden'); menu.style.display = 'none'; }
          hydrateBillsPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
        };
      });
    }
    if (accLbl) {
      accLbl.textContent = state.billsAccount === 'all'
        ? 'Todas as contas e cartões'
        : (accOptionsMap.get(String(state.billsAccount)) || state.billsAccount);
    }
    const distinctCats = Array.from(new Set([
      ...allOccForCats.map((o) => o.categoriaId),
      ...predictedBills.map((pb) => pb.categoriaId)
    ].filter(Boolean))).sort();
    if (catDd) {
      catDd.innerHTML = `<li data-bill-cat="all" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">Todas as Categorias</li>` +
        distinctCats.map((c) => `<li data-bill-cat="${escapeHtml(c)}" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">${escapeHtml(c)}</li>`).join('');
      catDd.querySelectorAll('li[data-bill-cat]').forEach((li) => {
        li.onclick = () => {
          state.billsCategory = li.getAttribute('data-bill-cat') || 'all';
          state.billsPage = 1;
          const menu = document.getElementById('bills-category-filter');
          if (menu) { menu.classList.add('hidden'); menu.style.display = 'none'; }
          hydrateBillsPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
        };
      });
    }
    if (catLbl) {
      catLbl.textContent = state.billsCategory === 'all' ? 'Todas as Categorias' : state.billsCategory;
    }

    const statusMapLabel = { all: 'Todos os Status', aberta: 'Aberta', paga: 'Paga', atrasada: 'Atrasada' };
    const statusLbl = document.getElementById('bills-status-label');
    if (statusLbl) statusLbl.textContent = statusMapLabel[state.billsStatus] || 'Todos os Status';
    syncFloatingFiltersUi();
    document.querySelectorAll('#bills-status-filter li[data-bill-status]').forEach((li) => {
      if (!li.__fiflowBound) {
        li.__fiflowBound = true;
        li.addEventListener('click', () => {
          state.billsStatus = li.getAttribute('data-bill-status') || 'all';
          state.billsPage = 1;
          const menu = document.getElementById('bills-status-filter');
          if (menu) { menu.classList.add('hidden'); menu.style.display = 'none'; }
          hydrateBillsPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
        });
      }
    });

    const newBtn = document.getElementById('fiflowNewBillBtn');
    if (newBtn && !newBtn.__fiflowBound) {
      newBtn.__fiflowBound = true;
      newBtn.addEventListener('click', () => openBillPayableModal(null));
    }

    const searchInput = document.getElementById('billsSearch');
    if (searchInput && !searchInput.__fiflowBound) {
      searchInput.__fiflowBound = true;
      searchInput.addEventListener('input', () => {
        state.billsSearch = searchInput.value.trim();
        state.billsPage = 1;
        hydrateBillsPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
      });
    }

    // 3. Lista filtrada e paginada
    const rawRows = global.FiFlowSelectors.getContasPagarOcorrencias(model, {
      monthsAhead: 12,
      periodo: activePeriodo,
      categoriaId: state.billsCategory,
      status: state.billsStatus,
      search: state.billsSearch
    });
    const rows = state.billsAccount === 'all'
      ? rawRows
      : rawRows.filter((r) => String(r.contaId || '') === String(state.billsAccount) || r.contaNome === state.billsAccount);

    // Filtra previsões do Open Finance para o período atual
    const filteredPredicted = (activePeriodo === today.period || activePeriodo === 'all')
      ? predictedBills.filter((pb) => {
        if (state.billsAccount !== 'all' && String(pb.contaId || '') !== String(state.billsAccount) && pb.contaNome !== state.billsAccount) return false;
        if (state.billsCategory !== 'all' && pb.categoriaId !== state.billsCategory) return false;
        if (state.billsStatus !== 'all' && pb.status !== state.billsStatus) return false;
        if (state.billsSearch) {
          const q = state.billsSearch.toLowerCase();
          const matches = pb.descricao.toLowerCase().includes(q) ||
            pb.categoriaId.toLowerCase().includes(q) ||
            (pb.contaNome && pb.contaNome.toLowerCase().includes(q));
          if (!matches) return false;
        }
        return true;
      })
      : [];

    const allRows = [...rows, ...filteredPredicted].sort((a, b) => a.vencimento.localeCompare(b.vencimento));

    const totalPages = Math.max(1, Math.ceil(allRows.length / state.billsPerPage));
    if (state.billsPage > totalPages) state.billsPage = totalPages;
    const startIdx = (state.billsPage - 1) * state.billsPerPage;
    const pageRows = allRows.slice(startIdx, startIdx + state.billsPerPage);

    const totalCountEl = document.getElementById('fiflow-bills-total-count');
    if (totalCountEl) totalCountEl.textContent = String(allRows.length);
    const pageBadgeEl = document.getElementById('fiflow-bills-page-badge');
    if (pageBadgeEl) pageBadgeEl.textContent = `${state.billsPage} / ${totalPages}`;
    const prevBtn = document.getElementById('fiflow-bills-prev-page');
    const nextBtn = document.getElementById('fiflow-bills-next-page');
    if (prevBtn) {
      prevBtn.disabled = state.billsPage <= 1;
      prevBtn.onclick = () => {
        if (state.billsPage > 1) {
          state.billsPage -= 1;
          hydrateBillsPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
        }
      };
    }
    if (nextBtn) {
      nextBtn.disabled = state.billsPage >= totalPages;
      nextBtn.onclick = () => {
        if (state.billsPage < totalPages) {
          state.billsPage += 1;
          hydrateBillsPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
        }
      };
    }

    const recLabels = { unica: 'Única', mensal: 'Mensal', anual: 'Anual' };
    const statusBadgeCfg = {
      aberta: { text: 'Aberta', cls: 'bg-bgray-100 text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50' },
      paga: { text: 'Paga', cls: 'bg-success-50 text-success-300 dark:bg-success-300/10' },
      atrasada: { text: 'Atrasada', cls: 'bg-error-50 text-error-300 dark:bg-darkblack-500' }
    };

    const tbody = document.getElementById('fiflow-bills-tbody');
    if (tbody) {
      if (pageRows.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="6" class="px-4 py-12 text-center text-sm font-medium text-bgray-500 dark:text-bgray-50">
              Nenhuma conta a pagar encontrada para os filtros selecionados. Ajuste os filtros ou clique em "+ Nova conta a pagar".
            </td>
          </tr>`;
      } else {
        tbody.innerHTML = pageRows
          .map((occ) => {
            const st = statusBadgeCfg[occ.status] || statusBadgeCfg.aberta;
            if (occ.isPredicted) {
              return `
                <tr class="border-b border-bgray-200 dark:border-darkblack-400 bg-sky-50/20 dark:bg-sky-950/10">
                  <td class="py-3 pr-2.5">
                    <p class="text-sm font-bold text-bgray-900 dark:text-white">${escapeHtml(occ.descricao)}</p>
                    <p class="text-xs font-semibold text-sky-600 dark:text-sky-400 flex items-center gap-1 mt-0.5">
                      <span class="h-1.5 w-1.5 rounded-full bg-sky-500 animate-pulse"></span>
                      ${escapeHtml(occ.badgeLabel)}
                    </p>
                  </td>
                  <td class="px-2.5 py-3">
                    <span class="rounded-lg bg-bgray-100 px-2 py-0.5 text-xs font-semibold text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50">${escapeHtml(occ.categoriaId)}</span>
                  </td>
                  <td class="px-2 py-3 text-xs font-medium text-bgray-900 dark:text-white whitespace-nowrap">${formatDateBR(occ.vencimento)}</td>
                  <td class="hidden px-2 py-3 text-xs font-semibold text-bgray-600 dark:text-bgray-50 whitespace-nowrap xl:table-cell">Sugerida</td>
                  <td class="px-2 py-3 text-right text-sm font-bold tabular-nums text-bgray-900 dark:text-white whitespace-nowrap" data-money="true">${formatBRL(occ.valor)}</td>
                  <td class="py-3 pl-2.5 text-right whitespace-nowrap">
                    <div class="inline-flex items-center justify-end gap-1.5">
                      <span class="rounded-full px-2 py-0.5 text-xs font-bold ${st.cls}">${st.text}</span>
                      <button type="button" data-bill-confirm-predicted="${escapeHtml(occ.predictedKey)}"
                        class="fiflow-bill-confirm-predicted-btn whitespace-nowrap rounded-lg bg-success-300 hover:bg-success-400 px-2.5 py-1 text-xs font-bold text-white shadow-sm transition-colors" title="Confirmar esta conta recorrente">
                        Confirmar
                      </button>
                      <button type="button" data-bill-discard-predicted="${escapeHtml(occ.predictedKey)}"
                        class="fiflow-bill-discard-predicted-btn whitespace-nowrap rounded-lg border border-bgray-300 dark:border-darkblack-400 px-2 py-1 text-xs font-medium text-bgray-600 hover:bg-bgray-100 dark:text-bgray-50 dark:hover:bg-darkblack-500 transition-colors" title="Descartar previsão">
                        Descartar
                      </button>
                    </div>
                  </td>
                </tr>`;
            }
            return `
              <tr class="border-b border-bgray-200 dark:border-darkblack-400">
                <td class="py-3 pr-2.5">
                  <p class="text-sm font-bold text-bgray-900 dark:text-white">${escapeHtml(occ.descricao)}</p>
                  <p class="text-xs text-bgray-500 dark:text-bgray-50">${escapeHtml(occ.contaNome)}</p>
                </td>
                <td class="px-2.5 py-3">
                  <span class="rounded-lg bg-bgray-100 px-2 py-0.5 text-xs font-semibold text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50">${escapeHtml(occ.categoriaId)}</span>
                </td>
                <td class="px-2 py-3 text-xs font-medium text-bgray-900 dark:text-white whitespace-nowrap">${formatDateBR(occ.vencimento)}</td>
                <td class="hidden px-2 py-3 text-xs font-semibold text-bgray-600 dark:text-bgray-50 whitespace-nowrap xl:table-cell">${escapeHtml(recLabels[occ.recorrencia] || 'Única')}</td>
                <td class="px-2 py-3 text-right text-sm font-bold tabular-nums text-bgray-900 dark:text-white whitespace-nowrap" data-money="true">${formatBRL(occ.valor)}</td>
                <td class="py-3 pl-2.5 text-right whitespace-nowrap">
                  <div class="inline-flex items-center justify-end gap-1.5">
                    <span class="rounded-full px-2 py-0.5 text-xs font-bold ${st.cls}">${st.text}</span>
                    <button type="button" data-bill-toggle="${escapeHtml(occ.contaPagarId)}" data-bill-date="${escapeHtml(occ.vencimento)}"
                      class="whitespace-nowrap rounded-lg border border-bgray-300 px-2 py-1 text-xs font-semibold text-bgray-700 hover:bg-bgray-100 dark:border-darkblack-400 dark:text-white dark:hover:bg-darkblack-500">
                      ${occ.status === 'paga' ? 'Reabrir' : 'Pagar'}
                    </button>
                    <button type="button" data-bill-edit="${escapeHtml(occ.contaPagarId)}"
                      class="whitespace-nowrap rounded-lg border border-bgray-300 px-2 py-1 text-xs font-semibold text-bgray-700 hover:bg-bgray-100 dark:border-darkblack-400 dark:text-white dark:hover:bg-darkblack-500">
                      Editar
                    </button>
                    <button type="button" data-bill-delete="${escapeHtml(occ.contaPagarId)}"
                      class="whitespace-nowrap rounded-lg border border-bgray-300 px-2 py-1 text-xs font-semibold text-error-300 hover:bg-bgray-100 dark:border-darkblack-400 dark:hover:bg-darkblack-500">
                      Excluir
                    </button>
                  </div>
                </td>
              </tr>`;
          })
          .join('');

        tbody.querySelectorAll('button[data-bill-confirm-predicted]').forEach((btn) => {
          btn.onclick = async () => {
            const key = btn.getAttribute('data-bill-confirm-predicted');
            const item = predictedBills.find((b) => b.predictedKey === key);
            if (!item) return;

            // Compra no cartão nunca vira conta a pagar persistida: ela já
            // entra na fatura do cartão (que é a conta). A detecção de
            // previstas já exclui cartão; esta é a trava na persistência.
            const predictedAcc = (state.store.accounts || []).find((a) => String(a.id) === String(item.contaId || ''));
            if (predictedAcc && (predictedAcc.type === 'credit' || predictedAcc.tipo === 'cartao')) {
              showToast('Compra no cartão já entra na fatura do cartão — não precisa virar conta a pagar.', 'error');
              return;
            }

            const okConfirmPredicted = await confirmActionDialog({
              title: 'Confirmar esta conta recorrente?',
              message: `"${item.descricao}" (${formatBRL(item.valor)}/mês) passa a ser uma conta a pagar cadastrada, com vencimento mensal e lembretes. Você pode editar ou excluir depois.`,
              confirmLabel: 'Confirmar conta',
              danger: false
            });
            if (!okConfirmPredicted) return;

            btn.disabled = true;
            btn.textContent = 'Salvando...';

            try {
              const currentList = Array.isArray(state.store.contasPagar) ? [...state.store.contasPagar] : [];
              const newBill = {
                id: `cp-${Date.now()}`,
                descricao: item.descricao,
                valor: item.valor,
                vencimento: item.vencimento,
                recorrencia: 'mensal',
                categoriaId: item.categoriaId || 'Outros',
                contaId: item.contaId || '',
                status: item.status || 'aberta',
                pagamentosPorData: item.status === 'paga' ? { [item.vencimento]: 'paga' } : {}
              };
              currentList.unshift(newBill);
              await saveStoreMutation({ ...state.store, contasPagar: currentList });
              showToast('Conta recorrente confirmada e cadastrada!');
              await bootHydration(true);
            } catch (err) {
              btn.disabled = false;
              btn.textContent = 'Confirmar';
              alert('Erro ao confirmar conta: ' + err.message);
            }
          };
        });

        tbody.querySelectorAll('button[data-bill-discard-predicted]').forEach((btn) => {
          btn.onclick = async () => {
            const key = btn.getAttribute('data-bill-discard-predicted');
            if (!key) return;
            const item = predictedBills.find((b) => b.predictedKey === key);
            const okDiscard = await confirmActionDialog({
              title: 'Descartar esta previsão?',
              message: `A previsão "${item?.descricao || 'conta recorrente'}"${item ? ` (${formatBRL(item.valor)}/mês)` : ''} deixa de ser sugerida em Contas a pagar. Nenhum lançamento é apagado e nenhuma conta é criada.`,
              confirmLabel: 'Descartar previsão'
            });
            if (!okDiscard) return;
            try {
              const raw = localStorage.getItem('fiflow_discarded_predicted_bills');
              const list = raw ? JSON.parse(raw) : [];
              if (!list.includes(key)) list.push(key);
              localStorage.setItem('fiflow_discarded_predicted_bills', JSON.stringify(list));
            } catch { }
            showToast('Previsão de conta descartada.');
            hydrateBillsPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
          };
        });

        tbody.querySelectorAll('button[data-bill-toggle]').forEach((btn) => {
          btn.onclick = () => toggleBillPayableOccurrenceStatus(btn.getAttribute('data-bill-toggle'), btn.getAttribute('data-bill-date'));
        });
        tbody.querySelectorAll('button[data-bill-edit]').forEach((btn) => {
          btn.onclick = () => openBillPayableModal(btn.getAttribute('data-bill-edit'));
        });
        tbody.querySelectorAll('button[data-bill-delete]').forEach((btn) => {
          btn.onclick = () => deleteBillPayable(btn.getAttribute('data-bill-delete'));
        });
      }
    }

    // Abas internas: Contas a pagar / Assinaturas e recorrências
    const tabPayablesBtn = document.getElementById('fiflow-bills-tab-payables');
    const tabSubsBtn = document.getElementById('fiflow-bills-tab-subscriptions');
    const panelPayables = document.getElementById('fiflow-bills-panel-payables');
    const panelSubs = document.getElementById('fiflow-bills-panel-subscriptions');
    const subsOverview = global.FiFlowSelectors?.selectSubscriptionsOverview
      ? global.FiFlowSelectors.selectSubscriptionsOverview(model)
      : { totalMensal: 0, totalAnual: 0, count: 0, priceIncreaseCount: 0, duplicateCount: 0, items: [] };

    const subsTabBadge = document.getElementById('fiflow-subs-tab-badge');
    if (subsTabBadge) subsTabBadge.textContent = String(subsOverview.count || 0);

    const syncBillsTabsUI = () => {
      const activeTab = state.billsTab || 'payables';
      const activeCls = 'rounded-lg bg-success-300 px-5 py-2.5 text-sm font-bold text-white transition';
      const inactiveCls = 'inline-flex items-center gap-2 rounded-lg border border-bgray-300 px-5 py-2.5 text-sm font-semibold text-bgray-700 transition hover:bg-bgray-50 dark:border-darkblack-400 dark:text-white dark:hover:bg-darkblack-500';
      if (tabPayablesBtn) tabPayablesBtn.className = activeTab === 'payables' ? activeCls : inactiveCls;
      if (tabSubsBtn) {
        tabSubsBtn.className = activeTab === 'subscriptions'
          ? 'inline-flex items-center gap-2 rounded-lg bg-success-300 px-5 py-2.5 text-sm font-bold text-white transition'
          : inactiveCls;
      }
      if (panelPayables) panelPayables.classList.toggle('hidden', activeTab !== 'payables');
      if (panelSubs) panelSubs.classList.toggle('hidden', activeTab !== 'subscriptions');
      if (activeTab === 'subscriptions') {
        renderSubscriptionsTab(store, model, subsOverview);
      }
    };

    if (tabPayablesBtn && !tabPayablesBtn.__fiflowBound) {
      tabPayablesBtn.__fiflowBound = true;
      tabPayablesBtn.addEventListener('click', () => {
        state.billsTab = 'payables';
        syncBillsTabsUI();
      });
    }
    if (tabSubsBtn && !tabSubsBtn.__fiflowBound) {
      tabSubsBtn.__fiflowBound = true;
      tabSubsBtn.addEventListener('click', () => {
        state.billsTab = 'subscriptions';
        syncBillsTabsUI();
      });
    }
    syncBillsTabsUI();

    global.FiFlowPrivacy?.applyMoneyMasks?.(document.body);
  }

  function renderSubscriptionsTab(store, model, precomputedOverview = null) {
    const overview = precomputedOverview || (global.FiFlowSelectors?.selectSubscriptionsOverview
      ? global.FiFlowSelectors.selectSubscriptionsOverview(model)
      : { totalMensal: 0, totalAnual: 0, count: 0, priceIncreaseCount: 0, duplicateCount: 0, items: [] });

    const monthlyEl = document.getElementById('fiflow-subs-kpi-monthly');
    const annualEl = document.getElementById('fiflow-subs-kpi-annual');
    const countBadgeEl = document.getElementById('fiflow-subs-kpi-count-badge');
    const alertsEl = document.getElementById('fiflow-subs-kpi-alerts');
    const alertsDescEl = document.getElementById('fiflow-subs-kpi-alerts-desc');

    if (monthlyEl) monthlyEl.textContent = formatBRL(overview.totalMensal);
    if (annualEl) annualEl.textContent = formatBRL(overview.totalAnual);
    if (countBadgeEl) countBadgeEl.textContent = `${overview.count} ${overview.count === 1 ? 'assinatura' : 'assinaturas'}`;
    const totalAlerts = (overview.priceIncreaseCount || 0) + (overview.duplicateCount || 0);
    if (alertsEl) alertsEl.textContent = String(totalAlerts);
    if (alertsDescEl) {
      alertsDescEl.textContent = `${overview.priceIncreaseCount || 0} reajuste(s) • ${overview.duplicateCount || 0} possível(is) duplicidade(s)`;
    }

    const searchInput = document.getElementById('subsSearch');
    if (searchInput && !searchInput.__fiflowBound) {
      searchInput.__fiflowBound = true;
      searchInput.value = state.subsSearch || '';
      searchInput.addEventListener('input', () => {
        state.subsSearch = searchInput.value || '';
        renderSubscriptionsTab(store, model, overview);
      });
    }

    const tbody = document.getElementById('fiflow-subs-tbody');
    if (!tbody) return;
    const q = String(state.subsSearch || '').trim().toLowerCase();
    const filtered = (overview.items || []).filter((it) => {
      if (!q) return true;
      return `${it.nome} ${it.categoria} ${it.contaNome} ${it.bancoNome}`.toLowerCase().includes(q);
    });

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" class="py-10 text-center text-sm text-bgray-500 dark:text-bgray-50">Nenhuma assinatura encontrada para os filtros atuais.</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map((it) => {
      const reajusteBadge = it.houveReajuste
        ? `<span class="ml-1.5 inline-flex rounded-full bg-error-50 px-2 py-0.5 text-[10px] font-bold text-error-300 dark:bg-error-500/10" title="Subiu de ${formatBRLRaw(it.valorAnterior)} para ${formatBRLRaw(it.ultimoValor)}">+${it.variacaoPct.toFixed(0)}%</span>`
        : '';
      const dupBadge = it.possivelDuplicidade
        ? `<span class="mt-1 inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-700 dark:bg-amber-400/10 dark:text-amber-300">Possível duplicidade</span>`
        : '';
      return `
        <tr class="border-b border-bgray-100 dark:border-darkblack-400">
          <td class="py-3 pr-3">
            <p class="text-sm font-bold text-bgray-900 dark:text-white">${escapeHtml(it.nome)}</p>
            <p class="text-[11px] text-bgray-500 dark:text-bgray-50">${escapeHtml(it.categoria)} • ${it.ocorrencias} cobranças</p>
            ${dupBadge}
          </td>
          <td class="px-2.5 py-3 text-xs font-medium text-bgray-700 dark:text-bgray-50">${escapeHtml(it.contaNome)}</td>
          <td class="px-2.5 py-3 whitespace-nowrap">
            <span class="inline-flex rounded-full bg-bgray-100 px-2.5 py-0.5 text-xs font-semibold text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50">${it.periodicidade === 'anual' ? 'Anual' : 'Mensal'}</span>
          </td>
          <td class="px-2.5 py-3 text-right text-sm font-bold text-bgray-900 dark:text-white tabular-nums whitespace-nowrap">
            ${formatBRL(it.ultimoValor)}${reajusteBadge}
          </td>
          <td class="px-2.5 py-3 text-right text-sm font-semibold text-error-300 tabular-nums whitespace-nowrap">${formatBRL(it.custoAnual)}</td>
          <td class="px-2.5 py-3 text-xs font-medium text-bgray-700 dark:text-bgray-50 whitespace-nowrap">${formatDateBR(it.proximaCobrancaISO)}</td>
          <td class="py-3 pl-2.5 text-right whitespace-nowrap">
            <div class="inline-flex items-center justify-end gap-1.5">
              <button type="button" data-sub-remind="${escapeHtml(it.key)}"
                class="whitespace-nowrap rounded-lg border border-success-300 px-2.5 py-1 text-xs font-semibold text-success-300 transition hover:bg-success-50 dark:hover:bg-success-300/10">
                Criar lembrete
              </button>
              <button type="button" data-sub-ignore="${escapeHtml(it.key)}"
                class="whitespace-nowrap rounded-lg border border-bgray-300 px-2.5 py-1 text-xs font-semibold text-bgray-600 transition hover:bg-bgray-50 dark:border-darkblack-400 dark:text-bgray-50 dark:hover:bg-darkblack-500">
                Ignorar
              </button>
            </div>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('button[data-sub-remind]').forEach((btn) => {
      btn.onclick = async () => {
        const key = btn.getAttribute('data-sub-remind');
        const item = filtered.find((x) => x.key === key);
        if (!item) return;
        btn.disabled = true;
        try {
          const currentList = Array.isArray(state.store?.contasPagar) ? [...state.store.contasPagar] : [];
          currentList.unshift({
            id: `cp-sub-${Date.now()}`,
            descricao: item.nome,
            valor: item.ultimoValor,
            vencimento: item.proximaCobrancaISO,
            recorrencia: item.periodicidade === 'anual' ? 'anual' : 'mensal',
            categoriaId: item.categoria || 'Assinaturas Digitais',
            contaId: item.contaId || '',
            status: 'aberta'
          });
          await saveStoreMutation({ ...state.store, contasPagar: currentList });
          showToast(`Lembrete de ${item.nome} adicionado em Contas a pagar!`, 'success');
          await bootHydration(true);
        } catch (err) {
          btn.disabled = false;
          showToast(err.message || 'Erro ao criar lembrete.', 'error');
        }
      };
    });

    tbody.querySelectorAll('button[data-sub-ignore]').forEach((btn) => {
      btn.onclick = async () => {
        const key = btn.getAttribute('data-sub-ignore');
        if (!key) return;
        const item = filtered.find((x) => x.key === key);
        const okIgnore = await confirmActionDialog({
          title: 'Ignorar esta assinatura?',
          message: `"${item?.nome || 'Assinatura'}" sai da lista de recorrências e dos alertas de reajuste/duplicidade. A cobrança real não é cancelada no banco ou no serviço.`,
          confirmLabel: 'Ignorar assinatura'
        });
        if (!okIgnore) return;
        btn.disabled = true;
        try {
          const prevIgnored = Array.isArray(state.store?.subscriptionPrefs?.ignoredKeys)
            ? state.store.subscriptionPrefs.ignoredKeys
            : [];
          const nextIgnored = Array.from(new Set([...prevIgnored, key]));
          await saveStoreMutation({
            ...state.store,
            subscriptionPrefs: { ...(state.store?.subscriptionPrefs || {}), ignoredKeys: nextIgnored }
          });
          showToast('Assinatura ignorada da lista de recorrências.', 'info');
          await bootHydration(true);
        } catch (err) {
          btn.disabled = false;
          showToast(err.message || 'Erro ao ignorar assinatura.', 'error');
        }
      };
    });
  }

  function syncCalendarSummary(viewPeriodYYYYMM, selectedDateISO) {
    if (currentPageName() !== 'calender.html' || !global.FiFlowSelectors) return;
    const today = global.FiFlowSelectors.getTodayParts();
    const targetPeriod = String(viewPeriodYYYYMM || state.calendarViewPeriod || today.period).slice(0, 7);
    const targetDate = String(selectedDateISO || state.calendarSelectedDate || today.iso).slice(0, 10);
    state.calendarViewPeriod = targetPeriod;
    state.calendarSelectedDate = targetDate;

    const resumo = global.FiFlowSelectors.getResumoCalendario(state.calendarEvents, targetDate, targetPeriod);
    const pParts = targetPeriod.split('-');
    const mIdx = Math.max(0, Math.min(11, (Number(pParts[1]) || 1) - 1));
    const mFull = MONTH_FULL_PT[mIdx] || targetPeriod;
    const mShort = MONTH_LABELS_PT[mIdx] || targetPeriod;

    const monthLbl = document.getElementById('fiflow-cal-month-label');
    if (monthLbl) monthLbl.textContent = `${mFull} ${pParts[0] || ''}`.trim();

    const dayLbl = document.getElementById('fiflow-cal-day-label');
    const dayTotalEl = document.getElementById('fiflow-cal-day-total');
    const monthSumLbl = document.getElementById('fiflow-cal-month-summary-label');
    const monthTotalEl = document.getElementById('fiflow-cal-month-total');

    if (dayLbl) dayLbl.textContent = `Total do dia (${formatDateBR(targetDate)})`;
    if (dayTotalEl) {
      dayTotalEl.removeAttribute('data-money-raw');
      dayTotalEl.textContent = formatBRL(resumo.totalDia);
    }
    if (monthSumLbl) monthSumLbl.textContent = `Total do mês (${mShort}/${pParts[0] || ''})`;
    if (monthTotalEl) {
      monthTotalEl.removeAttribute('data-money-raw');
      monthTotalEl.textContent = formatBRL(resumo.totalMes);
    }

    if (global.__fiflowMiniCalendar && !state.__syncingMiniCalendar) {
      state.__syncingMiniCalendar = true;
      try {
        global.__fiflowMiniCalendar.jumpToDate(`${targetPeriod}-01`);
      } catch { }
      state.__syncingMiniCalendar = false;
    }

    const summaryBox = document.getElementById('fiflow-cal-summary-box');
    if (summaryBox) global.FiFlowPrivacy?.applyMoneyMasks?.(summaryBox);
  }

  // ==================== ORÇAMENTOS, METAS DE ECONOMIA & EVENTO meta_gasto ====================
  function emitBudgetThresholdEvents(model, periodo) {
    if (!model || !global.FiFlowSelectors?.selectOrcamentosMes || !global.FiFlowSelectors?.evaluateMetaGastoEvents) return;
    const rows = global.FiFlowSelectors.selectOrcamentosMes(model, periodo);
    const events = global.FiFlowSelectors.evaluateMetaGastoEvents(rows);
    global.__fiflowMetaGastoEvents = global.__fiflowMetaGastoEvents || [];

    for (const ev of events) {
      if (state.emittedMetaGastoKeys.has(ev.key)) continue;
      state.emittedMetaGastoKeys.add(ev.key);
      global.__fiflowMetaGastoEvents.push(ev);
      global.dispatchEvent(new CustomEvent('meta_gasto', { detail: ev }));
    }
  }

  function syncLegacyBudgetsMap(orcamentosList) {
    const map = {};
    for (const o of orcamentosList || []) {
      if (o && o.categoriaId && Number(o.valorLimite) > 0) {
        map[o.categoriaId] = Number(o.valorLimite);
      }
    }
    return map;
  }

  function ensureBudgetModal() {
    let modal = document.getElementById('fiflowBudgetModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'fiflowBudgetModal';
    modal.className = 'fixed inset-0 z-50 hidden items-center justify-center bg-black/60 p-4 transition-all duration-300 backdrop-blur-sm';
    modal.innerHTML = `
      <div class="w-full max-w-lg rounded-2xl border border-bgray-200 bg-white p-6 shadow-2xl dark:border-darkblack-400 dark:bg-darkblack-600">
        <div class="mb-4 flex items-center justify-between border-b border-bgray-200 pb-3.5 dark:border-darkblack-400">
          <div>
            <h3 id="fiflowBudgetModalTitle" class="text-xl font-bold text-bgray-900 dark:text-white">Novo orçamento</h3>
            <p class="mt-0.5 text-xs text-bgray-500 dark:text-bgray-50">Defina um limite mensal ou recorrente para a categoria</p>
          </div>
          <button type="button" id="fiflowBudgetClose" class="flex h-9 w-9 items-center justify-center rounded-xl bg-bgray-100 text-bgray-700 transition hover:bg-bgray-200 dark:bg-darkblack-500 dark:text-white">
            <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
          </button>
        </div>

        <form id="fiflowBudgetForm" class="space-y-4">
          <input type="hidden" id="fiflowBudgetId" value="" />
          <div>
            <label for="fiflowBudgetCategory" class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Categoria</label>
            <select id="fiflowBudgetCategory" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" required></select>
          </div>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label for="fiflowBudgetMonth" class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Vigência</label>
              <select id="fiflowBudgetMonth" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white"></select>
            </div>
            <div>
              <label for="fiflowBudgetLimit" class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Valor limite (R$)</label>
              <input type="text" id="fiflowBudgetLimit" placeholder="0,00" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" required />
            </div>
          </div>
          <div id="fiflowBudgetError" class="hidden text-center text-xs font-semibold text-error-300"></div>
          <div class="flex items-center gap-2.5 pt-2">
            <button type="button" id="fiflowBudgetCancel" class="flex-1 rounded-xl border border-bgray-300 py-3 text-sm font-semibold text-bgray-700 transition hover:bg-bgray-50 dark:border-darkblack-400 dark:text-white dark:hover:bg-darkblack-500">Cancelar</button>
            <button type="submit" id="fiflowBudgetSubmit" class="flex-1 rounded-xl bg-success-300 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-success-400">Salvar orçamento</button>
          </div>
        </form>
      </div>
    `;
    document.body.appendChild(modal);

    const closeModal = () => {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    };
    document.getElementById('fiflowBudgetClose').onclick = closeModal;
    document.getElementById('fiflowBudgetCancel').onclick = closeModal;
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });
    return modal;
  }

  // Modal para Gerador Inteligente de Orçamentos (Média 3 meses + 8% redução em variáveis)
  function ensureSmartBudgetsModal() {
    let modal = document.getElementById('fiflowSmartBudgetsModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'fiflowSmartBudgetsModal';
    modal.className = 'fixed inset-0 z-50 hidden items-center justify-center bg-black/60 p-4 backdrop-blur-sm overflow-y-auto';
    modal.innerHTML = `
      <div class="relative w-full max-w-2xl max-h-[85vh] flex flex-col rounded-2xl border border-bgray-200 bg-white shadow-2xl dark:border-darkblack-400 dark:bg-darkblack-600">
        <!-- Cabeçalho -->
        <div class="shrink-0 flex items-center justify-between border-b border-bgray-200 p-5 dark:border-darkblack-400">
          <div class="flex items-center gap-3">
            <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-success-300/10 text-success-300 dark:bg-success-300/20">
              <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
              </svg>
            </div>
            <div>
              <h3 class="text-lg font-bold text-bgray-900 dark:text-white">Orçamentos Inteligentes Sugeridos</h3>
              <p class="text-xs text-bgray-500 dark:text-bgray-50">Baseados na média dos últimos 3 meses com meta de redução de 8% em gastos variáveis.</p>
            </div>
          </div>
          <button type="button" id="fiflowSmartBudgetsClose" class="flex h-9 w-9 items-center justify-center rounded-xl bg-bgray-100 text-bgray-700 transition hover:bg-bgray-200 dark:bg-darkblack-500 dark:text-white">
            <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
          </button>
        </div>

        <!-- Lista de sugestões com scroll -->
        <div class="flex-1 min-h-0 overflow-y-auto p-5 space-y-3" id="fiflowSmartBudgetsList">
          <!-- Conteúdo dinâmico -->
        </div>

        <!-- Rodapé com resumo e ações -->
        <div class="shrink-0 border-t border-bgray-200 p-5 dark:border-darkblack-400 bg-bgray-50/50 dark:bg-darkblack-500/50 rounded-b-2xl">
          <div class="mb-3 flex items-center justify-between text-xs font-semibold text-bgray-600 dark:text-bgray-50">
            <span id="fiflowSmartBudgetsCountLabel">0 categorias selecionadas</span>
            <span id="fiflowSmartBudgetsTotalLabel">Teto mensal total: R$ 0,00</span>
          </div>
          <div class="flex items-center gap-3">
            <button type="button" id="fiflowSmartBudgetsCancel" class="flex-1 rounded-xl border border-bgray-300 py-3 text-sm font-semibold text-bgray-700 transition hover:bg-bgray-100 dark:border-darkblack-400 dark:text-white dark:hover:bg-darkblack-500">
              Cancelar
            </button>
            <button type="button" id="fiflowSmartBudgetsSubmit" class="flex-1 rounded-xl bg-success-300 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-success-400">
              Salvar orçamentos sugeridos
            </button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    const closeModal = () => {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    };
    document.getElementById('fiflowSmartBudgetsClose').onclick = closeModal;
    document.getElementById('fiflowSmartBudgetsCancel').onclick = closeModal;
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });
    return modal;
  }

  function openSmartBudgetsModal(model) {
    if (!state.store) return;
    const modal = ensureSmartBudgetsModal();
    const effectiveModel = model || state.analytics?.model || global.FiFlowSelectors?.buildNormalizedModel(state.store);
    const suggestions = global.FiFlowSelectors?.calculateSmartBudgetsSuggestion(effectiveModel) || [];
    const listContainer = document.getElementById('fiflowSmartBudgetsList');
    const countLabel = document.getElementById('fiflowSmartBudgetsCountLabel');
    const totalLabel = document.getElementById('fiflowSmartBudgetsTotalLabel');
    const submitBtn = document.getElementById('fiflowSmartBudgetsSubmit');

    if (suggestions.length === 0) {
      listContainer.innerHTML = `
        <div class="py-8 text-center text-sm text-bgray-500 dark:text-bgray-50">
          Não foram identificadas despesas suficientes nos últimos 3 meses para calcular sugestões automáticas.
        </div>
      `;
      countLabel.textContent = '0 categorias';
      totalLabel.textContent = 'Teto mensal total: R$ 0,00';
      submitBtn.disabled = true;
      modal.classList.remove('hidden');
      modal.classList.add('flex');
      return;
    }

    submitBtn.disabled = false;
    submitBtn.textContent = 'Salvar orçamentos sugeridos';

    listContainer.innerHTML = suggestions.map((s, idx) => {
      const badgeCls = s.isVariable
        ? 'bg-amber-50 text-amber-600 dark:bg-amber-900/20 dark:text-amber-400'
        : 'bg-blue-50 text-blue-600 dark:bg-blue-900/20 dark:text-blue-400';
      const badgeText = s.isVariable ? 'Variável (-8%)' : 'Essencial / Fixa';
      return `
        <div class="fiflow-smart-budget-row flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-bgray-200 p-3.5 transition hover:border-success-300 dark:border-darkblack-400 dark:hover:border-success-300" data-category="${escapeHtml(s.categoriaId)}">
          <div class="flex items-start gap-3 min-w-0">
            <input type="checkbox" checked class="fiflow-smart-budget-chk mt-1 h-4 w-4 rounded border-bgray-300 text-success-300 focus:ring-success-300 dark:border-darkblack-400 dark:bg-darkblack-500" data-cat="${escapeHtml(s.categoriaId)}" id="smart-chk-${idx}" />
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <label for="smart-chk-${idx}" class="cursor-pointer font-bold text-sm text-bgray-900 dark:text-white truncate">${escapeHtml(s.categoriaId)}</label>
                <span class="rounded-full px-2 py-0.5 text-[10px] font-bold ${badgeCls}">${badgeText}</span>
              </div>
              <p class="text-xs text-bgray-500 dark:text-bgray-50 mt-0.5">
                Média 3m: <span class="font-semibold text-bgray-700 dark:text-bgray-100">${formatBRL(s.avgMonthly)}</span> • ${escapeHtml(s.note)}
              </p>
            </div>
          </div>
          <div class="flex items-center gap-2 shrink-0 self-end sm:self-center">
            <span class="text-xs font-semibold text-bgray-500 dark:text-bgray-50">Teto: R$</span>
            <input type="text" class="fiflow-smart-budget-val h-9 w-28 rounded-lg border border-bgray-300 bg-white px-2.5 text-right text-sm font-bold text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" data-cat="${escapeHtml(s.categoriaId)}" value="${s.suggestedLimit.toFixed(2).replace('.', ',')}" />
          </div>
        </div>
      `;
    }).join('');

    function updateSummary() {
      const rows = listContainer.querySelectorAll('.fiflow-smart-budget-row');
      let activeCount = 0;
      let totalAmount = 0;
      rows.forEach((r) => {
        const chk = r.querySelector('.fiflow-smart-budget-chk');
        const input = r.querySelector('.fiflow-smart-budget-val');
        if (chk && chk.checked && input) {
          activeCount++;
          const val = parseFloat(input.value.replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, '')) || 0;
          totalAmount += val;
        }
      });
      countLabel.textContent = `${activeCount} ${activeCount === 1 ? 'categoria selecionada' : 'categorias selecionadas'}`;
      totalLabel.textContent = `Teto mensal total: ${formatBRL(totalAmount)}`;
      submitBtn.disabled = activeCount === 0;
    }

    listContainer.querySelectorAll('.fiflow-smart-budget-chk, .fiflow-smart-budget-val').forEach((el) => {
      el.addEventListener('input', updateSummary);
      el.addEventListener('change', updateSummary);
    });

    updateSummary();

    modal.classList.remove('hidden');
    modal.classList.add('flex');

    submitBtn.onclick = async () => {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Salvando orçamentos...';
      try {
        const rows = listContainer.querySelectorAll('.fiflow-smart-budget-row');
        const nextBudgets = Array.isArray(state.store.orcamentos) ? [...state.store.orcamentos] : [];
        let savedCount = 0;

        rows.forEach((r) => {
          const chk = r.querySelector('.fiflow-smart-budget-chk');
          const input = r.querySelector('.fiflow-smart-budget-val');
          if (chk && chk.checked && input) {
            const cat = chk.getAttribute('data-cat');
            const val = Math.round((parseFloat(input.value.replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, '')) || 0) * 100) / 100;
            if (cat && val > 0) {
              const existingIdx = nextBudgets.findIndex((o) => o.categoriaId === cat && (o.mes === 'recorrente' || !o.mes));
              if (existingIdx >= 0) {
                nextBudgets[existingIdx] = { ...nextBudgets[existingIdx], valorLimite: val, mes: 'recorrente' };
              } else {
                const slug = String(cat).toLowerCase().replace(/[^a-z0-9]/g, '-');
                nextBudgets.push({
                  id: `orc-smart-${slug}-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
                  categoriaId: cat,
                  mes: 'recorrente',
                  valorLimite: val
                });
              }
              savedCount++;
            }
          }
        });

        const nextStore = { ...state.store, orcamentos: nextBudgets };
        await saveStoreMutation(nextStore);
        modal.classList.add('hidden');
        modal.classList.remove('flex');
        showToast(`${savedCount} orçamentos inteligentes definidos com sucesso!`);
        await bootHydration(true);
      } catch (err) {
        showToast(err.message || 'Erro ao salvar orçamentos sugeridos.', 'error');
        submitBtn.disabled = false;
        submitBtn.textContent = 'Salvar orçamentos sugeridos';
      }
    };
  }

  function openBudgetModal(budgetId = null) {
    if (!state.store) return;
    const modal = ensureBudgetModal();
    const model = state.analytics?.model || global.FiFlowSelectors?.buildNormalizedModel(state.store);
    const list = Array.isArray(model?.orcamentos) ? model.orcamentos : [];
    const existing = budgetId ? list.find((o) => String(o.id) === String(budgetId)) : null;
    const today = global.FiFlowSelectors?.getTodayParts ? global.FiFlowSelectors.getTodayParts() : { period: new Date().toISOString().slice(0, 7) };

    document.getElementById('fiflowBudgetId').value = existing ? existing.id : '';
    document.getElementById('fiflowBudgetModalTitle').textContent = existing ? 'Editar orçamento' : 'Novo orçamento';
    document.getElementById('fiflowBudgetSubmit').textContent = existing ? 'Salvar alterações' : 'Salvar orçamento';
    document.getElementById('fiflowBudgetLimit').value = existing
      ? Number(existing.valorLimite || 0).toFixed(2).replace('.', ',')
      : '';
    const errEl = document.getElementById('fiflowBudgetError');
    errEl.classList.add('hidden');

    const catSel = document.getElementById('fiflowBudgetCategory');
    const selectedCat = existing ? existing.categoriaId : 'Supermercado';
    catSel.innerHTML = buildCategorySelectOptionsHtml(selectedCat, state.store);

    const monthSel = document.getElementById('fiflowBudgetMonth');
    const activePeriod = state.budgetsPeriod === 'current' ? today.period : state.budgetsPeriod;
    const selectedMes = existing ? existing.mes : 'recorrente';
    const mParts = today.period.split('-');
    const baseTotal = Number(mParts[0]) * 12 + (Number(mParts[1]) - 1);
    let mOpts = `<option value="recorrente" ${selectedMes === 'recorrente' ? 'selected' : ''}>Recorrente (todos os meses)</option>`;
    for (let offset = -2; offset <= 6; offset++) {
      const t = baseTotal + offset;
      const y = Math.floor(t / 12);
      const m = (t % 12) + 1;
      const ym = `${y}-${String(m).padStart(2, '0')}`;
      const sel = selectedMes === ym ? 'selected' : (!existing && selectedMes !== 'recorrente' && ym === activePeriod ? 'selected' : '');
      mOpts += `<option value="${ym}" ${sel}>${MONTH_LABELS_PT[m - 1]}/${y}</option>`;
    }
    monthSel.innerHTML = mOpts;

    modal.classList.remove('hidden');
    modal.classList.add('flex');

    const form = document.getElementById('fiflowBudgetForm');
    form.onsubmit = async (e) => {
      e.preventDefault();
      errEl.classList.add('hidden');
      const categoriaId = catSel.value;
      const mes = monthSel.value || 'recorrente';
      const rawAmt = document.getElementById('fiflowBudgetLimit').value.replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, '');
      const valorLimite = Math.round(Math.abs(parseFloat(rawAmt) || 0) * 100) / 100;

      if (!categoriaId || valorLimite <= 0) {
        errEl.textContent = 'Informe categoria e valor limite maior que zero.';
        errEl.classList.remove('hidden');
        return;
      }

      const submitBtn = document.getElementById('fiflowBudgetSubmit');
      submitBtn.disabled = true;
      submitBtn.textContent = 'Salvando...';

      try {
        const baseList = Array.isArray(state.store.orcamentos) && state.store.orcamentos.length > 0
          ? [...state.store.orcamentos]
          : [...list];
        const targetId = existing ? existing.id : `orc-${Date.now()}`;
        const updated = { id: targetId, categoriaId, mes, valorLimite };

        const idx = baseList.findIndex((o) => String(o.id) === String(targetId));
        if (idx >= 0) {
          baseList[idx] = updated;
        } else {
          const sameSlotIdx = baseList.findIndex((o) => o.categoriaId === categoriaId && (o.mes || 'recorrente') === mes);
          if (sameSlotIdx >= 0) baseList[sameSlotIdx] = { ...baseList[sameSlotIdx], valorLimite };
          else baseList.push(updated);
        }

        const nextBudgetsMap = syncLegacyBudgetsMap(baseList);
        await saveStoreMutation({ ...state.store, orcamentos: baseList, budgets: nextBudgetsMap });
        modal.classList.add('hidden');
        modal.classList.remove('flex');
        showToast(existing ? 'Orçamento atualizado com sucesso!' : 'Orçamento criado com sucesso!');
        await bootHydration(true);
      } catch (err) {
        errEl.textContent = err.message || 'Erro ao salvar orçamento.';
        errEl.classList.remove('hidden');
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = existing ? 'Salvar alterações' : 'Salvar orçamento';
      }
    };
  }

  async function deleteBudgetItem(budgetId) {
    if (!state.store) return;
    const model = state.analytics?.model || global.FiFlowSelectors?.buildNormalizedModel(state.store);
    const currentList = Array.isArray(state.store.orcamentos) && state.store.orcamentos.length > 0
      ? [...state.store.orcamentos]
      : [...(model?.orcamentos || [])];
    const targetBudget = currentList.find((o) => String(o.id) === String(budgetId));
    const okDeleteBudget = await confirmActionDialog({
      title: 'Excluir este orçamento?',
      message: `O orçamento de "${targetBudget?.categoriaId || targetBudget?.categoria || 'categoria'}"${targetBudget?.valorLimite ? ` (${formatBRL(targetBudget.valorLimite)})` : ''} será removido e os alertas de teto dessa categoria param. Os lançamentos não são apagados.`,
      confirmLabel: 'Excluir orçamento'
    });
    if (!okDeleteBudget) return;
    const nextList = currentList.filter((o) => String(o.id) !== String(budgetId));
    const nextMap = syncLegacyBudgetsMap(nextList);
    await saveStoreMutation({ ...state.store, orcamentos: nextList, budgets: nextMap });
    showToast('Orçamento removido!');
    await bootHydration(true);
  }

  function ensureGoalModal() {
    let modal = document.getElementById('fiflowGoalModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'fiflowGoalModal';
    modal.className = 'fixed inset-0 z-50 hidden items-center justify-center bg-black/60 p-4 transition-all duration-300 backdrop-blur-sm';
    modal.innerHTML = `
      <div class="w-full max-w-lg rounded-2xl border border-bgray-200 bg-white p-6 shadow-2xl dark:border-darkblack-400 dark:bg-darkblack-600">
        <div class="mb-4 flex items-center justify-between border-b border-bgray-200 pb-3.5 dark:border-darkblack-400">
          <div>
            <h3 id="fiflowGoalModalTitle" class="text-xl font-bold text-bgray-900 dark:text-white">Nova meta de economia</h3>
            <p class="mt-0.5 text-xs text-bgray-500 dark:text-bgray-50">Acompanhe reservas, valor alvo e prazo</p>
          </div>
          <button type="button" id="fiflowGoalClose" class="flex h-9 w-9 items-center justify-center rounded-xl bg-bgray-100 text-bgray-700 transition hover:bg-bgray-200 dark:bg-darkblack-500 dark:text-white">
            <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
          </button>
        </div>

        <form id="fiflowGoalForm" class="space-y-4">
          <input type="hidden" id="fiflowGoalId" value="" />
          <div>
            <label for="fiflowGoalName" class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Nome da meta</label>
            <input type="text" id="fiflowGoalName" placeholder="Ex.: Reserva de Emergência, Viagem" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" required />
          </div>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label for="fiflowGoalCurrent" class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Valor atual (R$)</label>
              <input type="text" id="fiflowGoalCurrent" placeholder="0,00" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" />
            </div>
            <div>
              <label for="fiflowGoalTarget" class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Valor alvo (R$)</label>
              <input type="text" id="fiflowGoalTarget" placeholder="0,00" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" required />
            </div>
          </div>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label for="fiflowGoalDeadline" class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Prazo</label>
              <input type="date" id="fiflowGoalDeadline" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" />
            </div>
            <div>
              <label for="fiflowGoalAccount" class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Conta vinculada (opcional)</label>
              <select id="fiflowGoalAccount" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white"></select>
            </div>
          </div>
          <div id="fiflowGoalError" class="hidden text-center text-xs font-semibold text-error-300"></div>
          <div class="flex items-center gap-2.5 pt-2">
            <button type="button" id="fiflowGoalCancel" class="flex-1 rounded-xl border border-bgray-300 py-3 text-sm font-semibold text-bgray-700 transition hover:bg-bgray-50 dark:border-darkblack-400 dark:text-white dark:hover:bg-darkblack-500">Cancelar</button>
            <button type="submit" id="fiflowGoalSubmit" class="flex-1 rounded-xl bg-success-300 py-3 text-sm font-bold text-white shadow-sm transition hover:bg-success-400">Salvar meta</button>
          </div>
        </form>
      </div>
    `;
    document.body.appendChild(modal);

    const closeModal = () => {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    };
    document.getElementById('fiflowGoalClose').onclick = closeModal;
    document.getElementById('fiflowGoalCancel').onclick = closeModal;
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });
    return modal;
  }

  function openGoalModal(goalId = null) {
    if (!state.store) return;
    const modal = ensureGoalModal();
    const goals = Array.isArray(state.store.savingsGoals) ? state.store.savingsGoals : [];
    const existing = goalId ? goals.find((g) => String(g.id) === String(goalId)) : null;

    document.getElementById('fiflowGoalId').value = existing ? existing.id : '';
    document.getElementById('fiflowGoalModalTitle').textContent = existing ? 'Editar meta de economia' : 'Nova meta de economia';
    document.getElementById('fiflowGoalSubmit').textContent = existing ? 'Salvar alterações' : 'Salvar meta';
    document.getElementById('fiflowGoalName').value = existing ? (existing.nome || existing.name || '') : '';
    document.getElementById('fiflowGoalCurrent').value = existing
      ? Number(existing.valorAtual ?? existing.current ?? 0).toFixed(2).replace('.', ',')
      : '0,00';
    document.getElementById('fiflowGoalTarget').value = existing
      ? Number(existing.valorAlvo ?? existing.target ?? 0).toFixed(2).replace('.', ',')
      : '';
    document.getElementById('fiflowGoalDeadline').value = existing ? (existing.prazo || existing.deadline || '') : '';
    const errEl = document.getElementById('fiflowGoalError');
    errEl.classList.add('hidden');

    const accSel = document.getElementById('fiflowGoalAccount');
    const accountItems = global.FiFlowSelectors?.selectWalletAccountItems
      ? global.FiFlowSelectors.selectWalletAccountItems(state.analytics?.model || state.store)
      : (state.store.accounts || []);
    const selectedAcc = existing ? String(existing.contaId || existing.accountId || '') : '';
    accSel.innerHTML = `<option value="">Geral (todas as contas)</option>` + accountItems
      .map((a) => `<option value="${escapeHtml(a.id)}" ${String(a.id) === selectedAcc ? 'selected' : ''}>${escapeHtml(a.name)}</option>`)
      .join('');

    modal.classList.remove('hidden');
    modal.classList.add('flex');

    const form = document.getElementById('fiflowGoalForm');
    form.onsubmit = async (e) => {
      e.preventDefault();
      errEl.classList.add('hidden');
      const nome = document.getElementById('fiflowGoalName').value.trim();
      const rawCur = document.getElementById('fiflowGoalCurrent').value.replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, '');
      const rawTgt = document.getElementById('fiflowGoalTarget').value.replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, '');
      const valorAtual = Math.round(Math.max(0, parseFloat(rawCur) || 0) * 100) / 100;
      const valorAlvo = Math.round(Math.max(0, parseFloat(rawTgt) || 0) * 100) / 100;
      const prazo = document.getElementById('fiflowGoalDeadline').value || '';
      const contaId = accSel.value || '';

      if (!nome || valorAlvo <= 0) {
        errEl.textContent = 'Preencha o nome da meta e valor alvo maior que zero.';
        errEl.classList.remove('hidden');
        return;
      }

      const submitBtn = document.getElementById('fiflowGoalSubmit');
      submitBtn.disabled = true;
      submitBtn.textContent = 'Salvando...';

      try {
        const list = [...goals];
        const targetId = existing ? existing.id : `goal-${Date.now()}`;
        const goalRecord = {
          ...(existing || {}),
          id: targetId,
          nome,
          name: nome,
          valorAlvo,
          target: valorAlvo,
          valorAtual,
          current: valorAtual,
          prazo,
          contaId
        };
        const idx = list.findIndex((g) => String(g.id) === String(targetId));
        if (idx >= 0) list[idx] = goalRecord;
        else list.unshift(goalRecord);

        await saveStoreMutation({ ...state.store, savingsGoals: list });
        modal.classList.add('hidden');
        modal.classList.remove('flex');
        showToast(existing ? 'Meta atualizada com sucesso!' : 'Meta criada com sucesso!');
        await bootHydration(true);
      } catch (err) {
        errEl.textContent = err.message || 'Erro ao salvar meta.';
        errEl.classList.remove('hidden');
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = existing ? 'Salvar alterações' : 'Salvar meta';
      }
    };
  }

  async function deleteGoalItem(goalId) {
    if (!state.store) return;
    const targetGoal = (Array.isArray(state.store.savingsGoals) ? state.store.savingsGoals : [])
      .find((g) => String(g.id) === String(goalId));
    const okDeleteGoal = await confirmActionDialog({
      title: 'Excluir esta meta?',
      message: `A meta "${targetGoal?.nome || targetGoal?.name || 'de economia'}"${targetGoal?.valorAlvo ? ` (${formatBRL(targetGoal.valorAlvo)})` : ''} e seu acompanhamento serão removidos. Nenhum dinheiro é movimentado e os lançamentos não são apagados.`,
      confirmLabel: 'Excluir meta'
    });
    if (!okDeleteGoal) return;
    const list = (Array.isArray(state.store.savingsGoals) ? state.store.savingsGoals : [])
      .filter((g) => String(g.id) !== String(goalId));
    await saveStoreMutation({ ...state.store, savingsGoals: list });
    showToast('Meta removida!');
    await bootHydration(true);
  }

  function hydrateBudgetsPage(store, analytics) {
    if (currentPageName() !== 'budgets.html' || !global.FiFlowSelectors) return;
    const model = analytics?.model || store;
    const today = global.FiFlowSelectors.getTodayParts();
    const targetPeriod = state.budgetsPeriod === 'current' ? today.period : state.budgetsPeriod;

    // 1. Filtros Mês e Tipo
    const monthUl = document.querySelector('#budgets-month-filter ul');
    const monthLbl = document.getElementById('budgets-month-label');
    const mParts = today.period.split('-');
    const baseTotal = Number(mParts[0]) * 12 + (Number(mParts[1]) - 1);
    const monthOpts = [];
    for (let offset = -5; offset <= 3; offset++) {
      const t = baseTotal + offset;
      const y = Math.floor(t / 12);
      const m = (t % 12) + 1;
      const ym = `${y}-${String(m).padStart(2, '0')}`;
      monthOpts.push({
        ym,
        label: `${MONTH_FULL_PT[m - 1]}/${y}${offset === 0 ? ' (Mês atual)' : ''}`
      });
    }
    if (monthUl) {
      monthUl.innerHTML = monthOpts
        .map((o) => `<li data-budget-month="${o.ym}" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">${escapeHtml(o.label)}</li>`)
        .join('');
      monthUl.querySelectorAll('li[data-budget-month]').forEach((li) => {
        li.onclick = () => {
          state.budgetsPeriod = li.getAttribute('data-budget-month') || 'current';
          const menu = document.getElementById('budgets-month-filter');
          if (menu) { menu.classList.add('hidden'); menu.style.display = 'none'; }
          hydrateBudgetsPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
        };
      });
    }
    if (monthLbl) {
      const found = monthOpts.find((o) => o.ym === targetPeriod);
      monthLbl.textContent = found ? found.label : targetPeriod;
    }

    const typeLabels = { all: 'Todos (Categorias e Metas)', categoria: 'Orçamento por categoria', meta: 'Metas de economia' };
    const typeLbl = document.getElementById('budgets-type-label');
    if (typeLbl) typeLbl.textContent = typeLabels[state.budgetsType] || typeLabels.all;
    const budgetStatusLabels = { all: 'Todos os status', dentro: 'Dentro do limite', perto_limite: 'Perto do limite', estourado: 'Estourado' };
    const budgetStatusLbl = document.getElementById('budgets-status-label');
    if (budgetStatusLbl) budgetStatusLbl.textContent = budgetStatusLabels[state.budgetsStatus] || budgetStatusLabels.all;
    syncFloatingFiltersUi();
    document.querySelectorAll('#budgets-type-filter li[data-budget-type]').forEach((li) => {
      if (!li.__fiflowBound) {
        li.__fiflowBound = true;
        li.addEventListener('click', () => {
          state.budgetsType = li.getAttribute('data-budget-type') || 'all';
          const menu = document.getElementById('budgets-type-filter');
          if (menu) { menu.classList.add('hidden'); menu.style.display = 'none'; }
          hydrateBudgetsPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
        });
      }
    });
    document.querySelectorAll('#budgets-status-filter li[data-budget-status]').forEach((li) => {
      if (!li.__fiflowBound) {
        li.__fiflowBound = true;
        li.addEventListener('click', () => {
          state.budgetsStatus = li.getAttribute('data-budget-status') || 'all';
          const menu = document.getElementById('budgets-status-filter');
          if (menu) { menu.classList.add('hidden'); menu.style.display = 'none'; }
          hydrateBudgetsPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
        });
      }
    });

    const newBudgetBtn = document.getElementById('fiflowNewBudgetBtn');
    if (newBudgetBtn && !newBudgetBtn.__fiflowBound) {
      newBudgetBtn.__fiflowBound = true;
      newBudgetBtn.addEventListener('click', () => openBudgetModal(null));
    }
    const newGoalBtn = document.getElementById('fiflowNewGoalBtn');
    if (newGoalBtn && !newGoalBtn.__fiflowBound) {
      newGoalBtn.__fiflowBound = true;
      newGoalBtn.addEventListener('click', () => openGoalModal(null));
    }

    // 2. Visibilidade por tipo
    const catCard = document.getElementById('fiflow-budgets-categories-card');
    const goalCard = document.getElementById('fiflow-budgets-goals-card');
    if (catCard) catCard.classList.toggle('hidden', state.budgetsType === 'meta');
    if (goalCard) goalCard.classList.toggle('hidden', state.budgetsType === 'categoria');

    // 3. KPIs (Orçado, Gasto, Disponível)
    const kpis = global.FiFlowSelectors.selectOrcamentosKPIs(model, targetPeriod);
    const limitEl = document.getElementById('fiflow-budgets-kpi-limit');
    const limitBadge = document.getElementById('fiflow-budgets-kpi-limit-badge');
    const spentEl = document.getElementById('fiflow-budgets-kpi-spent');
    const spentBadge = document.getElementById('fiflow-budgets-kpi-spent-badge');
    const plannedNoteEl = document.getElementById('fiflow-budgets-kpi-planned-note');
    const availEl = document.getElementById('fiflow-budgets-kpi-avail');
    const availBadge = document.getElementById('fiflow-budgets-kpi-avail-badge');

    if (limitEl) limitEl.textContent = formatBRL(kpis.orcado);
    if (limitBadge) limitBadge.textContent = `${kpis.totalOrcamentos} ${kpis.totalOrcamentos === 1 ? 'categoria' : 'categorias'}`;
    if (spentEl) spentEl.textContent = formatBRL(kpis.gasto);
    const totalPct = kpis.orcado > 0 ? Math.round((kpis.gasto / kpis.orcado) * 100) : 0;
    if (spentBadge) spentBadge.textContent = `${totalPct}%`;
    if (plannedNoteEl) {
      plannedNoteEl.textContent = kpis.previsto > 0
        ? `Previsto separado: ${formatBRL(kpis.previsto)} (não entra no gasto)`
        : 'Despesas efetivadas nas categorias orçadas';
    }
    if (availEl) availEl.textContent = formatBRL(kpis.disponivel);
    if (availBadge) {
      availBadge.textContent = kpis.disponivel < 0
        ? 'Estourado'
        : (kpis.estouradoCount > 0 ? `${kpis.estouradoCount} cat. acima` : (kpis.pertoLimiteCount > 0 ? 'Perto do limite' : 'Dentro'));
    }

    // 4. Tabela de Orçamentos por Categoria
    const rawBudgetRows = global.FiFlowSelectors.selectOrcamentosMes(model, targetPeriod);
    const budgetRows = (state.budgetsStatus && state.budgetsStatus !== 'all')
      ? rawBudgetRows.filter((row) => row.status === state.budgetsStatus)
      : rawBudgetRows;
    emitBudgetThresholdEvents(model, targetPeriod);

    // Banner de Orçamentos Inteligentes (quando <= 2 categorias orçadas)
    const bannerContainer = document.getElementById('fiflow-smart-budget-banner-container');
    if (bannerContainer) {
      if (budgetRows.length <= 2) {
        bannerContainer.innerHTML = `
          <div id="fiflow-smart-budget-banner" class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 rounded-2xl border border-success-200 bg-gradient-to-r from-success-50/80 via-white to-success-50/40 p-5 shadow-sm dark:border-success-300/20 dark:bg-darkblack-600 dark:from-darkblack-600 dark:to-darkblack-600">
            <div class="flex items-center gap-3.5">
              <div class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-success-300/10 text-success-300 dark:bg-success-300/20">
                <svg class="h-6 w-6" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
                </svg>
              </div>
              <div>
                <h4 class="text-sm font-bold text-bgray-900 dark:text-white">✨ Gerar orçamentos inteligentes baseados nos últimos 3 meses</h4>
                <p class="text-xs text-bgray-500 dark:text-bgray-50">O FiFlow analisou suas despesas reais no Open Finance e calculou tetos automáticos com 8% de redução em categorias de consumo.</p>
              </div>
            </div>
            <button type="button" id="fiflowTriggerSmartBudgetsBtn" class="shrink-0 inline-flex items-center gap-2 rounded-xl bg-success-300 px-4 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-success-400">
              <span>Gerar orçamentos agora</span>
              <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14 5l7 7m0 0l-7 7m7-7H3"/></svg>
            </button>
          </div>
        `;
        const triggerBtn = document.getElementById('fiflowTriggerSmartBudgetsBtn');
        if (triggerBtn) {
          triggerBtn.onclick = () => openSmartBudgetsModal(model);
        }
      } else {
        bannerContainer.innerHTML = '';
      }
    }

    const catCountEl = document.getElementById('fiflow-budgets-cat-count');
    if (catCountEl) catCountEl.textContent = `${budgetRows.length} ${budgetRows.length === 1 ? 'categoria' : 'categorias'}`;

    const statusBadgeMap = {
      dentro: { label: 'Dentro', cls: 'bg-success-50 text-success-300 dark:bg-success-300/10' },
      perto_limite: { label: 'Perto do limite', cls: 'bg-bamber-50 text-bamber-500 dark:bg-darkblack-500' },
      estourado: { label: 'Estourado', cls: 'bg-error-50 text-error-300 dark:bg-darkblack-500' }
    };

    const catTbody = document.getElementById('fiflow-budgets-cat-tbody');
    if (catTbody) {
      if (budgetRows.length === 0) {
        catTbody.innerHTML = `
          <tr>
            <td colspan="6" class="px-4 py-10 text-center text-sm font-medium text-bgray-500 dark:text-bgray-50">
              Nenhum orçamento por categoria definido. Clique em "+ Novo orçamento" para começar.
            </td>
          </tr>`;
      } else {
        catTbody.innerHTML = budgetRows
          .map((row) => {
            const st = statusBadgeMap[row.status] || statusBadgeMap.dentro;
            const isOver = row.percentual >= 100;
            const markerPct = isOver && row.percentual > 0 ? (100 / row.percentual) * 100 : 100;
            const pctStr = `${row.percentual.toFixed(1).replace('.', ',')}%`;
            return `
              <tr class="border-b border-bgray-200 dark:border-darkblack-400">
                <td class="py-4 pr-4">
                  <p class="text-sm font-bold text-bgray-900 dark:text-white">${escapeHtml(row.categoriaId)}</p>
                  <p class="text-xs text-bgray-500 dark:text-bgray-50">${row.isRecorrente ? 'Recorrente (mensal)' : `Mês ${escapeHtml(row.mes)}`}</p>
                </td>
                <td class="px-4 py-4 text-sm font-bold tabular-nums text-bgray-900 dark:text-white" data-money="true">${formatBRL(row.valorLimite)}</td>
                <td class="px-4 py-4">
                  <p class="text-sm font-bold tabular-nums text-bgray-900 dark:text-white" data-money="true">${formatBRL(row.gasto)}</p>
                  ${row.previsto > 0 ? `<p class="text-xs font-medium text-bgray-500 dark:text-bgray-50" data-money="true">Previsto: ${formatBRL(row.previsto)}</p>` : ''}
                </td>
                <td class="min-w-[200px] px-4 py-4">
                  <div class="fiflow-consumption-box w-full">
                    <div class="fiflow-consumption-top">
                      <span class="fiflow-consumption-label">Consumo</span>
                      <span class="fiflow-consumption-pct ${isOver ? 'is-over' : 'is-good'}">${pctStr}</span>
                    </div>
                    <div class="fiflow-threshold-track">
                      ${isOver ? `
                        <div class="fiflow-threshold-fill-covered" style="width: ${markerPct.toFixed(2)}%;"></div>
                        <div class="fiflow-threshold-fill-deficit" style="width: ${Math.max(0, 100 - markerPct).toFixed(2)}%;"></div>
                      ` : `
                        <div class="fiflow-threshold-fill-safe" style="width: ${Math.min(100, row.percentual).toFixed(2)}%;"></div>
                      `}
                    </div>
                  </div>
                </td>
                <td class="px-4 py-4">
                  <span class="rounded-full px-2.5 py-0.5 text-xs font-bold ${st.cls}">${st.label}</span>
                </td>
                <td class="py-4 pl-4 text-right">
                  <div class="inline-flex items-center justify-end gap-2">
                    <button type="button" data-budget-edit="${escapeHtml(row.id)}"
                      class="rounded-lg border border-bgray-300 px-2.5 py-1 text-xs font-semibold text-bgray-700 hover:bg-bgray-100 dark:border-darkblack-400 dark:text-white dark:hover:bg-darkblack-500">
                      Editar
                    </button>
                    <button type="button" data-budget-delete="${escapeHtml(row.id)}"
                      class="rounded-lg border border-bgray-300 px-2.5 py-1 text-xs font-semibold text-error-300 hover:bg-bgray-100 dark:border-darkblack-400 dark:hover:bg-darkblack-500">
                      Excluir
                    </button>
                  </div>
                </td>
              </tr>`;
          })
          .join('');

        catTbody.querySelectorAll('button[data-budget-edit]').forEach((btn) => {
          btn.onclick = () => openBudgetModal(btn.getAttribute('data-budget-edit'));
        });
        catTbody.querySelectorAll('button[data-budget-delete]').forEach((btn) => {
          btn.onclick = () => deleteBudgetItem(btn.getAttribute('data-budget-delete'));
        });
      }
    }

    // 5. Tabela de Metas de Economia
    const goals = global.FiFlowSelectors.selectMetasEconomia(model);
    const goalCountEl = document.getElementById('fiflow-budgets-goal-count');
    if (goalCountEl) goalCountEl.textContent = `${goals.length} ${goals.length === 1 ? 'meta' : 'metas'}`;

    const goalsTbody = document.getElementById('fiflow-budgets-goals-tbody');
    if (goalsTbody) {
      if (goals.length === 0) {
        goalsTbody.innerHTML = `
          <tr>
            <td colspan="6" class="px-4 py-10 text-center text-sm font-medium text-bgray-500 dark:text-bgray-50">
              Nenhuma meta de economia cadastrada. Clique em "+ Nova meta" para começar.
            </td>
          </tr>`;
      } else {
        goalsTbody.innerHTML = goals
          .map((g) => {
            const pctStr = `${g.percentualReal.toFixed(1).replace('.', ',')}%`;
            return `
              <tr class="border-b border-bgray-200 dark:border-darkblack-400">
                <td class="py-4 pr-4">
                  <p class="text-sm font-bold text-bgray-900 dark:text-white">${escapeHtml(g.nome)}</p>
                  <p class="text-xs text-bgray-500 dark:text-bgray-50">${escapeHtml(g.contaNome)}</p>
                </td>
                <td class="px-4 py-4 text-sm font-bold tabular-nums text-success-300" data-money="true">${formatBRL(g.valorAtual)}</td>
                <td class="px-4 py-4 text-sm font-bold tabular-nums text-bgray-900 dark:text-white" data-money="true">${formatBRL(g.valorAlvo)}</td>
                <td class="px-4 py-4 text-sm font-medium text-bgray-900 dark:text-white">${g.prazo ? formatDateBR(g.prazo) : 'Sem prazo'}</td>
                <td class="min-w-[180px] px-4 py-4">
                  <div class="fiflow-consumption-box w-full">
                    <div class="fiflow-consumption-top">
                      <span class="fiflow-consumption-label">Concluído</span>
                      <span class="fiflow-consumption-pct is-good">${pctStr}</span>
                    </div>
                    <div class="fiflow-threshold-track">
                      <div class="fiflow-threshold-fill-safe" style="width: ${g.percentualConcluido.toFixed(2)}%;"></div>
                    </div>
                  </div>
                </td>
                <td class="py-4 pl-4 text-right">
                  <div class="inline-flex items-center justify-end gap-2">
                    <button type="button" data-goal-edit="${escapeHtml(g.id)}"
                      class="rounded-lg border border-bgray-300 px-2.5 py-1 text-xs font-semibold text-bgray-700 hover:bg-bgray-100 dark:border-darkblack-400 dark:text-white dark:hover:bg-darkblack-500">
                      Editar
                    </button>
                    <button type="button" data-goal-delete="${escapeHtml(g.id)}"
                      class="rounded-lg border border-bgray-300 px-2.5 py-1 text-xs font-semibold text-error-300 hover:bg-bgray-100 dark:border-darkblack-400 dark:hover:bg-darkblack-500">
                      Excluir
                    </button>
                  </div>
                </td>
              </tr>`;
          })
          .join('');

        goalsTbody.querySelectorAll('button[data-goal-edit]').forEach((btn) => {
          btn.onclick = () => openGoalModal(btn.getAttribute('data-goal-edit'));
        });
        goalsTbody.querySelectorAll('button[data-goal-delete]').forEach((btn) => {
          btn.onclick = () => deleteGoalItem(btn.getAttribute('data-goal-delete'));
        });
      }
    }

    global.FiFlowPrivacy?.applyMoneyMasks?.(document.body);
  }

  // ==================== AÇÕES EM LOTE EM TRANSAÇÕES ====================
  function ensureBatchModals() {
    if (!document.getElementById('fiflowBatchRecatModal')) {
      const m1 = document.createElement('div');
      m1.id = 'fiflowBatchRecatModal';
      m1.className = 'fixed inset-0 z-50 hidden items-center justify-center bg-black/60 p-4 backdrop-blur-sm';
      m1.innerHTML = `
        <div class="w-full max-w-md rounded-2xl border border-bgray-200 bg-white p-6 shadow-2xl dark:border-darkblack-400 dark:bg-darkblack-600">
          <div class="mb-4 flex items-center justify-between border-b border-bgray-200 pb-3 dark:border-darkblack-400">
            <h3 class="text-lg font-bold text-bgray-900 dark:text-white">Recategorizar em lote</h3>
            <button type="button" id="fiflowBatchRecatClose" class="flex h-8 w-8 items-center justify-center rounded-lg bg-bgray-100 text-bgray-700 dark:bg-darkblack-500 dark:text-white">×</button>
          </div>
          <p id="fiflowBatchRecatInfo" class="mb-4 text-xs text-bgray-500 dark:text-bgray-50">0 lançamentos selecionados</p>
          <div class="mb-4">
            <label class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Nova categoria</label>
            <select id="fiflowBatchRecatSelect" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white"></select>
          </div>
          <div class="flex items-center gap-2.5">
            <button type="button" id="fiflowBatchRecatCancel" class="flex-1 rounded-xl border border-bgray-300 py-2.5 text-sm font-semibold text-bgray-700 dark:border-darkblack-400 dark:text-white">Cancelar</button>
            <button type="button" id="fiflowBatchRecatConfirm" class="flex-1 rounded-xl bg-success-300 py-2.5 text-sm font-bold text-white hover:bg-success-400">Aplicar</button>
          </div>
        </div>`;
      document.body.appendChild(m1);
      const close1 = () => { m1.classList.add('hidden'); m1.classList.remove('flex'); };
      document.getElementById('fiflowBatchRecatClose').onclick = close1;
      document.getElementById('fiflowBatchRecatCancel').onclick = close1;
      m1.addEventListener('click', (e) => { if (e.target === m1) close1(); });
    }

    if (!document.getElementById('fiflowBatchDeleteModal')) {
      const m2 = document.createElement('div');
      m2.id = 'fiflowBatchDeleteModal';
      m2.className = 'fixed inset-0 z-50 hidden items-center justify-center bg-black/60 p-4 backdrop-blur-sm';
      m2.innerHTML = `
        <div class="w-full max-w-md rounded-2xl border border-bgray-200 bg-white p-6 shadow-2xl dark:border-darkblack-400 dark:bg-darkblack-600">
          <div class="mb-4 flex items-center justify-between border-b border-bgray-200 pb-3 dark:border-darkblack-400">
            <h3 class="text-lg font-bold text-bgray-900 dark:text-white">Confirmar exclusão em lote</h3>
            <button type="button" id="fiflowBatchDeleteClose" class="flex h-8 w-8 items-center justify-center rounded-lg bg-bgray-100 text-bgray-700 dark:bg-darkblack-500 dark:text-white">×</button>
          </div>
          <p id="fiflowBatchDeleteInfo" class="mb-5 text-sm text-bgray-700 dark:text-bgray-50">Deseja excluir os lançamentos selecionados? Essa ação remove os registros da sua base.</p>
          <div class="flex items-center gap-2.5">
            <button type="button" id="fiflowBatchDeleteCancel" class="flex-1 rounded-xl border border-bgray-300 py-2.5 text-sm font-semibold text-bgray-700 dark:border-darkblack-400 dark:text-white">Cancelar</button>
            <button type="button" id="fiflowBatchDeleteConfirm" class="flex-1 rounded-xl bg-error-300 py-2.5 text-sm font-bold text-white hover:opacity-90">Excluir selecionados</button>
          </div>
        </div>`;
      document.body.appendChild(m2);
      const close2 = () => { m2.classList.add('hidden'); m2.classList.remove('flex'); };
      document.getElementById('fiflowBatchDeleteClose').onclick = close2;
      document.getElementById('fiflowBatchDeleteCancel').onclick = close2;
      m2.addEventListener('click', (e) => { if (e.target === m2) close2(); });
    }
  }

  async function executeTxBatchAction(action, extraPayload = {}) {
    const ids = Array.from(state.selectedTxIds || []);
    if (ids.length === 0) return;
    try {
      const res = await fetch('/api/transactions/batch', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ action, transactionIds: ids, ...extraPayload })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Falha na ação em lote');
      state.selectedTxIds.clear();
      showToast(`${data.affectedCount || ids.length} lançamento(s) atualizado(s)!`, 'success');
      await fetchStore(true, false);
      await bootHydration(false);
    } catch (err) {
      showToast(err.message || 'Erro ao executar ação em lote', 'error');
    }
  }

  function openBatchRecatModal() {
    ensureBatchModals();
    const modal = document.getElementById('fiflowBatchRecatModal');
    const info = document.getElementById('fiflowBatchRecatInfo');
    const sel = document.getElementById('fiflowBatchRecatSelect');
    const confirmBtn = document.getElementById('fiflowBatchRecatConfirm');
    info.textContent = `${state.selectedTxIds.size} lançamento(s) selecionado(s). Lançamentos editados preservam sua escolha.`;
    sel.innerHTML = buildCategorySelectOptionsHtml('Outros', state.store);
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    confirmBtn.onclick = async () => {
      confirmBtn.disabled = true;
      await executeTxBatchAction('recategorize', { category: sel.value });
      confirmBtn.disabled = false;
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    };
  }

  function openBatchDeleteConfirmModal() {
    ensureBatchModals();
    const modal = document.getElementById('fiflowBatchDeleteModal');
    const info = document.getElementById('fiflowBatchDeleteInfo');
    const confirmBtn = document.getElementById('fiflowBatchDeleteConfirm');
    info.textContent = `${state.selectedTxIds.size} lançamento(s) selecionado(s) serão excluídos permanentemente e deixam de entrar em saldos, gráficos e relatórios. Esta exclusão não tem desfazer.`;
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    confirmBtn.onclick = async () => {
      confirmBtn.disabled = true;
      await executeTxBatchAction('delete');
      confirmBtn.disabled = false;
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    };
  }

  function updateTxBatchBar(filteredList = []) {
    const bar = document.getElementById('fiflow-tx-batch-bar');
    if (!bar) return;
    const count = state.selectedTxIds ? state.selectedTxIds.size : 0;
    const countEl = document.getElementById('fiflow-tx-batch-count');
    if (count > 0) {
      bar.classList.remove('hidden');
      bar.classList.add('flex');
      if (countEl) countEl.textContent = `${count} selecionado${count === 1 ? '' : 's'}`;
    } else {
      bar.classList.add('hidden');
      bar.classList.remove('flex');
    }

    const selFilteredBtn = document.getElementById('fiflow-tx-batch-select-filtered');
    const clearBtn = document.getElementById('fiflow-tx-batch-clear');
    const recatBtn = document.getElementById('fiflow-tx-batch-recat');
    const transferBtn = document.getElementById('fiflow-tx-batch-transfer');
    const deleteBtn = document.getElementById('fiflow-tx-batch-delete');

    if (selFilteredBtn) {
      selFilteredBtn.onclick = () => {
        filteredList.forEach((t) => state.selectedTxIds.add(String(t.id)));
        document.querySelectorAll('.fiflow-tx-row-check').forEach((c) => { c.checked = true; });
        const sa = document.getElementById('fiflow-tx-select-all');
        if (sa) sa.checked = true;
        updateTxBatchBar(filteredList);
      };
    }
    if (clearBtn) {
      clearBtn.onclick = () => {
        state.selectedTxIds.clear();
        document.querySelectorAll('.fiflow-tx-row-check').forEach((c) => { c.checked = false; });
        const sa = document.getElementById('fiflow-tx-select-all');
        if (sa) sa.checked = false;
        updateTxBatchBar(filteredList);
      };
    }
    if (recatBtn) recatBtn.onclick = () => openBatchRecatModal();
    if (transferBtn) transferBtn.onclick = () => executeTxBatchAction('mark_transfer');
    if (deleteBtn) deleteBtn.onclick = () => openBatchDeleteConfirmModal();
  }

  // ==================== PÁGINA CATEGORIAS E REGRAS ====================
  function ensureCategoryAdminModal() {
    let modal = document.getElementById('fiflowUserCategoryModal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'fiflowUserCategoryModal';
    modal.className = 'fixed inset-0 z-50 hidden items-center justify-center bg-black/60 p-4 backdrop-blur-sm';
    modal.innerHTML = `
      <div class="w-full max-w-md rounded-2xl border border-bgray-200 bg-white p-6 shadow-2xl dark:border-darkblack-400 dark:bg-darkblack-600">
        <div class="mb-4 flex items-center justify-between border-b border-bgray-200 pb-3 dark:border-darkblack-400">
          <h3 id="fiflowUserCatModalTitle" class="text-lg font-bold text-bgray-900 dark:text-white">Nova categoria</h3>
          <button type="button" id="fiflowUserCatClose" class="flex h-8 w-8 items-center justify-center rounded-lg bg-bgray-100 text-bgray-700 dark:bg-darkblack-500 dark:text-white">×</button>
        </div>
        <form id="fiflowUserCatForm" class="space-y-4">
          <input type="hidden" id="fiflowUserCatId" value="" />
          <input type="hidden" id="fiflowUserCatPrevName" value="" />
          <input type="hidden" id="fiflowUserCatIsCustom" value="true" />
          <div>
            <label class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Nome da categoria</label>
            <input type="text" id="fiflowUserCatName" required placeholder="Ex.: Academia, Saúde, Consultoria"
              class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" />
          </div>
          <div>
            <label class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Grupo no Painel</label>
            <select id="fiflowUserCatGroup" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white">
              <option value="fixas">Despesas fixas</option>
              <option value="variaveis">Despesas variáveis</option>
              <option value="lazer">Lazer e extras</option>
              <option value="receitas">Receitas</option>
              <option value="neutras">Movimentações neutras (fora de receitas/despesas)</option>
            </select>
          </div>
          <div>
            <label class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Categoria pai (opcional)</label>
            <select id="fiflowUserCatParent" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white">
              <option value="">Nenhuma (categoria raiz)</option>
            </select>
            <p id="fiflowUserCatParentHint" class="mt-1 text-[11px] font-medium text-bgray-500 dark:text-bgray-50">Sem categoria pai, é uma categoria comum. Como subcategoria, os lançamentos somam na categoria pai nos relatórios e orçamentos.</p>
          </div>
          <p id="fiflowUserCatError" class="hidden text-xs font-semibold text-error-300"></p>
          <div class="flex items-center gap-2.5 pt-2">
            <button type="button" id="fiflowUserCatCancel" class="flex-1 rounded-xl border border-bgray-300 py-2.5 text-sm font-semibold text-bgray-700 dark:border-darkblack-400 dark:text-white">Cancelar</button>
            <button type="submit" id="fiflowUserCatSubmit" class="flex-1 rounded-xl bg-success-300 py-2.5 text-sm font-bold text-white hover:bg-success-400">Salvar</button>
          </div>
        </form>
      </div>`;
    document.body.appendChild(modal);
    const closeM = () => { modal.classList.add('hidden'); modal.classList.remove('flex'); };
    document.getElementById('fiflowUserCatClose').onclick = closeM;
    document.getElementById('fiflowUserCatCancel').onclick = closeM;
    modal.addEventListener('click', (e) => { if (e.target === modal) closeM(); });
    return modal;
  }

  function openUserCategoryModal(existingCat = null) {
    const modal = ensureCategoryAdminModal();
    const titleEl = document.getElementById('fiflowUserCatModalTitle');
    const idEl = document.getElementById('fiflowUserCatId');
    const prevEl = document.getElementById('fiflowUserCatPrevName');
    const customEl = document.getElementById('fiflowUserCatIsCustom');
    const nameEl = document.getElementById('fiflowUserCatName');
    const groupEl = document.getElementById('fiflowUserCatGroup');
    const parentEl = document.getElementById('fiflowUserCatParent');
    const parentHintEl = document.getElementById('fiflowUserCatParentHint');
    const errEl = document.getElementById('fiflowUserCatError');
    const submitBtn = document.getElementById('fiflowUserCatSubmit');

    errEl.classList.add('hidden');
    submitBtn.disabled = false;

    // P2 subcategorias: opções de pai = categorias RAIZ, ativas, da mesma
    // direção do grupo escolhido (receitas × despesas × neutras), sem a
    // própria categoria. Quem já tem subcategorias não pode virar
    // subcategoria (evita 3º nível/ciclo): o campo fica desabilitado com
    // a explicação.
    const fillParentOptions = () => {
      if (!parentEl) return;
      const tree = global.FiFlowCategoryTree;
      const catalog = getCatalogCategories(state.store);
      const editingHasChildren = Boolean(existingCat && tree && tree.hasChildren(catalog, existingCat.nome, { includeArchived: true }));
      const selfKey = (existingCat?.nome || '').trim().toLowerCase();
      const opts = ['<option value="">Nenhuma (categoria raiz)</option>'];
      if (!editingHasChildren) {
        for (const c of catalog) {
          if (c.archived || c.parentName) continue;
          if (selfKey && c.nome.toLowerCase() === selfKey) continue;
          if (tree && tree.directionOfGrupo(groupEl.value) !== tree.directionOfCategory(c)) continue;
          opts.push(`<option value="${escapeHtml(c.nome)}">${escapeHtml(c.nome)}</option>`);
        }
      }
      parentEl.innerHTML = opts.join('');
      parentEl.disabled = editingHasChildren;
      parentEl.value = editingHasChildren ? '' : (existingCat?.parentName || '');
      if (parentHintEl) {
        parentHintEl.textContent = editingHasChildren
          ? 'Esta categoria já tem subcategorias. Promova as subcategorias a categoria raiz antes de torná-la subcategoria de outra.'
          : 'Sem categoria pai, é uma categoria comum. Como subcategoria, os lançamentos somam na categoria pai nos relatórios e orçamentos.';
      }
    };
    groupEl.onchange = fillParentOptions;

    if (existingCat) {
      titleEl.textContent = 'Editar categoria';
      idEl.value = existingCat.id || '';
      prevEl.value = existingCat.nome || '';
      customEl.value = existingCat.isCustom ? 'true' : 'false';
      nameEl.value = existingCat.nome || '';
      groupEl.value = existingCat.grupo || 'variaveis';
    } else {
      titleEl.textContent = 'Nova categoria';
      idEl.value = '';
      prevEl.value = '';
      customEl.value = 'true';
      nameEl.value = '';
      groupEl.value = 'variaveis';
    }
    fillParentOptions();

    modal.classList.remove('hidden');
    modal.classList.add('flex');

    document.getElementById('fiflowUserCatForm').onsubmit = async (e) => {
      e.preventDefault();
      errEl.classList.add('hidden');
      const nome = nameEl.value.trim();
      if (!nome) {
        errEl.textContent = 'Informe o nome da categoria.';
        errEl.classList.remove('hidden');
        return;
      }
      const parentName = parentEl && !parentEl.disabled ? (parentEl.value || null) : null;
      const tree = global.FiFlowCategoryTree;
      if (tree) {
        const parentError = tree.validateParent(
          getCatalogCategories(state.store),
          { nome, grupo: groupEl.value },
          parentName
        );
        if (parentError) {
          errEl.textContent = parentError;
          errEl.classList.remove('hidden');
          return;
        }
      }
      submitBtn.disabled = true;
      try {
        const res = await fetch('/api/categories', {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            action: 'upsert',
            previousName: prevEl.value,
            category: {
              id: idEl.value || undefined,
              nome,
              grupo: groupEl.value,
              parentName,
              isCustom: customEl.value === 'true'
            }
          })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao salvar categoria');
        modal.classList.add('hidden');
        modal.classList.remove('flex');
        showToast('Categoria salva com sucesso!', 'success');
        await fetchStore(true, false);
        await bootHydration(false);
      } catch (err) {
        errEl.textContent = err.message || 'Erro ao salvar categoria';
        errEl.classList.remove('hidden');
      } finally {
        submitBtn.disabled = false;
      }
    };
  }

  function ensureRuleModal() {
    let modal = document.getElementById('fiflowRuleModal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'fiflowRuleModal';
    modal.className = 'fixed inset-0 z-50 hidden items-center justify-center bg-black/60 p-4 backdrop-blur-sm';
    modal.innerHTML = `
      <div class="w-full max-w-lg rounded-2xl border border-bgray-200 bg-white p-6 shadow-2xl dark:border-darkblack-400 dark:bg-darkblack-600">
        <div class="mb-4 flex items-center justify-between border-b border-bgray-200 pb-3 dark:border-darkblack-400">
          <h3 id="fiflowRuleModalTitle" class="text-lg font-bold text-bgray-900 dark:text-white">Nova regra automática</h3>
          <button type="button" id="fiflowRuleClose" class="flex h-8 w-8 items-center justify-center rounded-lg bg-bgray-100 text-bgray-700 dark:bg-darkblack-500 dark:text-white">×</button>
        </div>
        <form id="fiflowRuleForm" class="space-y-4">
          <input type="hidden" id="fiflowRuleId" value="" />
          <div>
            <div class="mb-1.5 flex items-center justify-between gap-2">
              <label class="block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Se a descrição contém</label>
              <button type="button" id="fiflowRuleCleanPatternBtn"
                class="hidden text-[11px] font-bold text-success-300 hover:underline">
                Limpar prefixo/data
              </button>
            </div>
            <input type="text" id="fiflowRulePattern" required placeholder="Ex.: IFOOD, UBER, HOSTINGER"
              class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" />
          </div>
          <div>
            <label class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Aplicar categoria</label>
            <select id="fiflowRuleCategory" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-medium text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white"></select>
          </div>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Conta (opcional)</label>
              <select id="fiflowRuleAccount" class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3 text-xs font-medium text-bgray-900 dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white"></select>
            </div>
            <div>
              <label class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Valor mín. (opcional)</label>
              <input type="number" step="0.01" min="0" id="fiflowRuleMinAmt" placeholder="0,00"
                class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3 text-xs font-medium text-bgray-900 dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" />
            </div>
            <div>
              <label class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Valor máx. (opcional)</label>
              <input type="number" step="0.01" min="0" id="fiflowRuleMaxAmt" placeholder="Sem teto"
                class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3 text-xs font-medium text-bgray-900 dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" />
            </div>
          </div>
          <div id="fiflowRulePreviewBox" class="rounded-xl border border-bgray-200 bg-bgray-50 p-3.5 dark:border-darkblack-400 dark:bg-darkblack-500">
            <p id="fiflowRulePreviewText" class="text-xs font-semibold text-bgray-700 dark:text-bgray-50">Digite o texto para visualizar os lançamentos atingidos.</p>
            <ul id="fiflowRulePreviewList" class="mt-2 space-y-1 text-xs text-bgray-500 dark:text-bgray-50"></ul>
          </div>
          <label class="flex cursor-pointer items-center space-x-2.5 text-xs font-semibold text-bgray-700 dark:text-bgray-50">
            <input type="checkbox" id="fiflowRuleApplyRetro" checked class="h-4 w-4 rounded border-bgray-300 text-success-300 focus:ring-0" />
            <span>Aplicar retroativamente aos lançamentos não editados manualmente</span>
          </label>
          <p id="fiflowRuleError" class="hidden text-xs font-semibold text-error-300"></p>
          <div class="flex items-center gap-2.5 pt-2">
            <button type="button" id="fiflowRuleCancel" class="flex-1 rounded-xl border border-bgray-300 py-2.5 text-sm font-semibold text-bgray-700 dark:border-darkblack-400 dark:text-white">Cancelar</button>
            <button type="submit" id="fiflowRuleSubmit" class="flex-1 rounded-xl bg-success-300 py-2.5 text-sm font-bold text-white hover:bg-success-400">Salvar regra</button>
          </div>
        </form>
      </div>`;
    document.body.appendChild(modal);
    const closeM = () => { modal.classList.add('hidden'); modal.classList.remove('flex'); };
    document.getElementById('fiflowRuleClose').onclick = closeM;
    document.getElementById('fiflowRuleCancel').onclick = closeM;
    modal.addEventListener('click', (e) => { if (e.target === modal) closeM(); });
    return modal;
  }

  function sanitizeRulePattern(rawText) {
    let s = String(rawText || '').trim();
    if (!s) return '';
    s = s
      .replace(/^(?:COMPRA\s+CARTAO\s+(?:DEB|CRED|DEBITO|CREDITO)(?:\s+MC)?|COMPRA\s+NO\s+DEBITO|PAGAMENTO\s+EFETUADO|PIX\s+(?:ENVIADO|AGENDADO|RECEBIDO)|TED\s+ENVIADA?|DOC\s+ENVIADO?)\s*/i, '')
      .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, ' ')
      .replace(/\*+/g, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim();
    return s;
  }

  function openRuleModal(existingRule = null) {
    const modal = ensureRuleModal();
    const titleEl = document.getElementById('fiflowRuleModalTitle');
    const idEl = document.getElementById('fiflowRuleId');
    const patEl = document.getElementById('fiflowRulePattern');
    const catEl = document.getElementById('fiflowRuleCategory');
    const accEl = document.getElementById('fiflowRuleAccount');
    const minEl = document.getElementById('fiflowRuleMinAmt');
    const maxEl = document.getElementById('fiflowRuleMaxAmt');
    const retroEl = document.getElementById('fiflowRuleApplyRetro');
    const prevTxt = document.getElementById('fiflowRulePreviewText');
    const prevList = document.getElementById('fiflowRulePreviewList');
    const errEl = document.getElementById('fiflowRuleError');
    const submitBtn = document.getElementById('fiflowRuleSubmit');

    errEl.classList.add('hidden');
    submitBtn.disabled = false;

    const accounts = Array.isArray(state.store?.accounts) ? state.store.accounts : [];
    accEl.innerHTML = `<option value="">Qualquer conta</option>` + accounts
      .map((a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)}</option>`)
      .join('');

    if (existingRule) {
      titleEl.textContent = 'Editar regra automática';
      idEl.value = existingRule.id || '';
      patEl.value = existingRule.pattern || '';
      catEl.innerHTML = buildCategorySelectOptionsHtml(existingRule.cat || 'Outros', state.store);
      accEl.value = existingRule.accountId || '';
      minEl.value = existingRule.minAmount !== null && existingRule.minAmount !== undefined ? existingRule.minAmount : '';
      maxEl.value = existingRule.maxAmount !== null && existingRule.maxAmount !== undefined ? existingRule.maxAmount : '';
      retroEl.checked = true;
    } else {
      titleEl.textContent = 'Nova regra automática';
      idEl.value = '';
      patEl.value = '';
      catEl.innerHTML = buildCategorySelectOptionsHtml('Outros', state.store);
      accEl.value = '';
      minEl.value = '';
      maxEl.value = '';
      retroEl.checked = true;
    }

    const collectRulePayload = () => ({
      id: idEl.value || undefined,
      pattern: patEl.value.trim(),
      cat: catEl.value,
      accountId: accEl.value || null,
      minAmount: minEl.value !== '' ? parseFloat(minEl.value) : null,
      maxAmount: maxEl.value !== '' ? parseFloat(maxEl.value) : null,
      priority: existingRule?.priority
    });

    let previewTimer = null;
    const refreshRulePreview = async () => {
      const rulePayload = collectRulePayload();
      if (!rulePayload.pattern) {
        prevTxt.textContent = 'Digite o texto para visualizar os lançamentos atingidos.';
        prevList.innerHTML = '';
        return;
      }
      try {
        const res = await fetch('/api/rules', {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ action: 'preview', rule: rulePayload })
        });
        const data = await res.json();
        if (!res.ok) return;
        prevTxt.textContent = `Prévia: ${data.affectedCount || 0} lançamento(s) serão atualizados (${data.skippedManualCount || 0} editados manualmente serão preservados).`;
        prevList.innerHTML = (data.sample || [])
          .slice(0, 4)
          .map((item) => `<li class="flex justify-between gap-2 truncate"><span>${escapeHtml(item.description)}</span><span class="shrink-0 font-semibold">${escapeHtml(item.currentCategory || 'Outros')} → ${escapeHtml(rulePayload.cat)}</span></li>`)
          .join('');
      } catch { }
    };

    const schedulePreview = () => {
      const cleanBtn = document.getElementById('fiflowRuleCleanPatternBtn');
      if (cleanBtn) {
        const cur = patEl.value.trim();
        const cleaned = sanitizeRulePattern(cur);
        cleanBtn.classList.toggle('hidden', !cur || !cleaned || cleaned === cur);
        cleanBtn.onclick = () => {
          patEl.value = cleaned;
          schedulePreview();
        };
      }
      if (previewTimer) clearTimeout(previewTimer);
      previewTimer = setTimeout(refreshRulePreview, 180);
    };

    patEl.oninput = schedulePreview;
    catEl.onchange = schedulePreview;
    accEl.onchange = schedulePreview;
    minEl.oninput = schedulePreview;
    maxEl.oninput = schedulePreview;

    modal.classList.remove('hidden');
    modal.classList.add('flex');
    refreshRulePreview();

    document.getElementById('fiflowRuleForm').onsubmit = async (e) => {
      e.preventDefault();
      errEl.classList.add('hidden');
      const rulePayload = collectRulePayload();
      if (!rulePayload.pattern) {
        errEl.textContent = 'Informe o texto para correspondência na descrição.';
        errEl.classList.remove('hidden');
        return;
      }
      submitBtn.disabled = true;
      try {
        const res = await fetch('/api/rules', {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            action: 'upsert',
            rule: rulePayload,
            applyRetroactive: retroEl.checked
          })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Erro ao salvar regra');
        modal.classList.add('hidden');
        modal.classList.remove('flex');
        const msg = retroEl.checked
          ? `Regra salva (${data.affectedCount || 0} lançamento(s) atualizado(s), ${data.skippedManualCount || 0} manuais preservados)!`
          : 'Regra salva com sucesso!';
        showToast(msg, 'success');
        await fetchStore(true, false);
        await bootHydration(false);
      } catch (err) {
        errEl.textContent = err.message || 'Erro ao salvar regra';
        errEl.classList.remove('hidden');
      } finally {
        submitBtn.disabled = false;
      }
    };
  }

  function normalizeSearchFold(str) {
    return String(str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  function getTodayCategoryPeriod() {
    if (global.FiFlowSelectors?.getTodayParts) {
      return global.FiFlowSelectors.getTodayParts().period;
    }
    return new Date().toISOString().slice(0, 7);
  }

  function subtractMonthsYYYYMM(ym, monthsBack) {
    const [yStr, mStr] = String(ym).split('-');
    const y = Number(yStr) || new Date().getFullYear();
    const m = Number(mStr) || (new Date().getMonth() + 1);
    const total = y * 12 + (m - 1) - Math.max(0, monthsBack);
    const ry = Math.floor(total / 12);
    const rm = (total % 12) + 1;
    return `${ry}-${String(rm).padStart(2, '0')}`;
  }

  function filterTransactionsByCategoryPeriod(transactions, periodMode = 'current') {
    const list = Array.isArray(transactions) ? transactions : [];
    const todayPeriod = getTodayCategoryPeriod();
    return list.filter((t) => {
      if (!t || t.status === 'previsto') return false;
      const p = String(t.period || '');
      if (periodMode === 'all') return true;
      if (periodMode === 'current') return p === todayPeriod;
      if (periodMode === 'last_3') {
        const minP = subtractMonthsYYYYMM(todayPeriod, 2);
        return p >= minP && p <= todayPeriod;
      }
      if (periodMode === 'last_6') {
        const minP = subtractMonthsYYYYMM(todayPeriod, 5);
        return p >= minP && p <= todayPeriod;
      }
      if (periodMode === 'last_12') {
        const minP = subtractMonthsYYYYMM(todayPeriod, 11);
        return p >= minP && p <= todayPeriod;
      }
      return p === periodMode;
    });
  }

  function getCategoriesPeriodLabel(periodMode = 'current') {
    if (periodMode === 'current') return 'Mês atual';
    if (periodMode === 'last_3') return 'Últimos 3 meses';
    if (periodMode === 'last_6') return 'Últimos 6 meses';
    if (periodMode === 'last_12') return 'Últimos 12 meses';
    if (periodMode === 'all') return 'Todos os períodos';
    const [y, m] = String(periodMode).split('-');
    const idx = Math.max(0, Math.min(11, (Number(m) || 1) - 1));
    return `${MONTH_FULL_PT[idx] || m} ${y || ''}`.trim();
  }

  function ensureCategoryDetailModal() {
    let modal = document.getElementById('fiflowCategoryDetailModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'fiflowCategoryDetailModal';
    modal.className = 'fixed inset-0 z-50 hidden items-center justify-center bg-black/60 p-4 backdrop-blur-sm';
    modal.innerHTML = `
      <div class="flex w-full max-w-3xl flex-col rounded-2xl border border-bgray-200 bg-white p-6 shadow-2xl dark:border-darkblack-400 dark:bg-darkblack-600" style="max-height: 85vh;">
        <!-- Cabeçalho -->
        <div class="mb-4 flex items-start justify-between gap-4 border-b border-bgray-200 pb-4 dark:border-darkblack-400">
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-2">
              <h3 id="fiflowCatDetailName" class="text-xl font-bold text-bgray-900 dark:text-white">Categoria</h3>
              <span id="fiflowCatDetailGroupBadge" class="rounded-lg bg-bgray-100 px-2.5 py-0.5 text-xs font-semibold text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50">Grupo</span>
            </div>
            <p id="fiflowCatDetailMeta" class="mt-1 text-xs font-medium text-bgray-500 dark:text-bgray-50">0 lançamentos</p>
          </div>
          <div class="flex items-center gap-4 shrink-0">
            <div class="text-right">
              <p class="text-xs font-medium text-bgray-500 dark:text-bgray-50">Valor total no período</p>
              <p id="fiflowCatDetailTotal" data-money="true" class="text-2xl font-bold text-bgray-900 dark:text-white">R$ 0,00</p>
            </div>
            <button type="button" id="fiflowCatDetailClose" class="flex h-9 w-9 items-center justify-center rounded-xl bg-bgray-100 text-lg font-bold text-bgray-700 hover:bg-bgray-200 dark:bg-darkblack-500 dark:text-white" title="Fechar">×</button>
          </div>
        </div>

        <!-- Barra de pesquisa -->
        <div class="mb-3">
          <div class="flex h-11 w-full items-center space-x-3 rounded-xl border border-transparent bg-bgray-100 px-4 focus-within:border-success-300 dark:bg-darkblack-500">
            <svg class="h-4 w-4 shrink-0 stroke-bgray-500 dark:stroke-white" fill="none" viewBox="0 0 21 22" xmlns="http://www.w3.org/2000/svg">
              <circle cx="9.80204" cy="10.6761" r="8.98856" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
              <path d="M16.0537 17.3945L19.5777 20.9094" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <input type="text" id="fiflowCatDetailSearch" placeholder="Pesquisar por descrição ou valor..."
              class="w-full border-none bg-transparent px-0 text-sm text-bgray-900 placeholder:text-sm placeholder:font-medium placeholder:text-bgray-500 focus:outline-none focus:ring-0 dark:text-white" />
          </div>
          <p id="fiflowCatDetailFilterNote" class="mt-1.5 hidden text-xs font-medium text-bgray-500 dark:text-bgray-50"></p>
        </div>

        <!-- Barra de seleção e recategorização em lote -->
        <div class="mb-3 flex flex-col gap-2.5 rounded-xl border border-bgray-200 bg-bgray-50 px-4 py-3 dark:border-darkblack-400 dark:bg-darkblack-500 sm:flex-row sm:items-center sm:justify-between">
          <div class="flex flex-wrap items-center gap-3">
            <label class="flex cursor-pointer items-center space-x-2 text-xs font-semibold text-bgray-700 dark:text-bgray-50">
              <input type="checkbox" id="fiflowCatDetailSelectAll" class="h-4 w-4 rounded border-bgray-400 bg-transparent text-success-300 focus:ring-0" />
              <span>Selecionar todas visíveis</span>
            </label>
            <span id="fiflowCatDetailSelCount" class="text-xs font-bold text-bgray-900 dark:text-white">0 selecionadas</span>
          </div>
          <div id="fiflowCatDetailBatchControls" class="flex flex-wrap items-center gap-2">
            <select id="fiflowCatDetailBatchSelect" class="h-9 rounded-lg border border-bgray-300 bg-white px-2.5 text-xs font-semibold text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-600 dark:text-white"></select>
            <button type="button" id="fiflowCatDetailBatchApply" disabled
              class="rounded-lg bg-success-300 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-success-400 disabled:cursor-not-allowed disabled:opacity-40">
              Recategorizar selecionadas
            </button>
          </div>
        </div>

        <!-- Lista de transações -->
        <div id="fiflowCatDetailList" class="flex-1 space-y-2.5 overflow-y-auto pr-1" style="max-height: 46vh;"></div>
      </div>`;
    document.body.appendChild(modal);

    const closeModal = () => {
      state.activeCategoryDetail = null;
      state.catDetailSearch = '';
      state.catDetailSelectedIds.clear();
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    };

    document.getElementById('fiflowCatDetailClose').onclick = closeModal;
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });
    if (!document.__fiflowCatDetailEscBound) {
      document.__fiflowCatDetailEscBound = true;
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && state.activeCategoryDetail) {
          const m = document.getElementById('fiflowCategoryDetailModal');
          if (m && !m.classList.contains('hidden')) closeModal();
        }
      });
    }

    const searchInp = document.getElementById('fiflowCatDetailSearch');
    if (searchInp) {
      searchInp.addEventListener('input', () => {
        state.catDetailSearch = searchInp.value;
        renderCategoryDetailModal();
      });
    }

    return modal;
  }

  function renderCategoryDetailModal() {
    const modal = document.getElementById('fiflowCategoryDetailModal');
    if (!modal || modal.classList.contains('hidden') || !state.activeCategoryDetail) return;

    const catName = state.activeCategoryDetail;
    const store = state.store || {};
    const analytics = getEffectiveAnalytics(store, state.analytics);
    const catalog = getCatalogCategories(store);
    const catMeta = catalog.find((c) => c.nome.toLowerCase() === catName.toLowerCase()) || {
      nome: catName,
      grupo: classifyExpenseGroup(catName)
    };

    const periodTxs = filterTransactionsByCategoryPeriod(analytics?.transactions || [], state.categoriesPeriod);
    // P2 subcategorias: o detalhe da categoria PAI inclui os lançamentos
    // das subcategorias (mesmo total do card, rollup); cada lançamento
    // continua exibindo a própria subcategoria na lista.
    const detailNames = new Set([catMeta.nome.toLowerCase()]);
    const treeDetail = global.FiFlowCategoryTree;
    if (treeDetail && !catMeta.parentName) {
      for (const k of treeDetail.childrenOf(catalog, catMeta.nome, { includeArchived: true })) {
        detailNames.add(k.nome.toLowerCase());
      }
    }
    const catTxs = periodTxs
      .filter((t) => detailNames.has(String(t.cat || 'Outros').trim().toLowerCase()))
      .sort((a, b) => String(b.dateStr || '').localeCompare(String(a.dateStr || '')));

    const signedSumRaw = catTxs.reduce((acc, t) => acc + (Number(t.signedDisplayAmount) || 0), 0);
    const signedSum = Math.abs(signedSumRaw) < 0.005 ? 0 : signedSumRaw;
    const isPositiveTotal = (catMeta.grupo === 'receitas' && signedSum >= 0) || signedSum > 0;

    const nameEl = document.getElementById('fiflowCatDetailName');
    const grpBadgeEl = document.getElementById('fiflowCatDetailGroupBadge');
    const metaEl = document.getElementById('fiflowCatDetailMeta');
    const totalEl = document.getElementById('fiflowCatDetailTotal');
    const searchInp = document.getElementById('fiflowCatDetailSearch');
    const filterNoteEl = document.getElementById('fiflowCatDetailFilterNote');
    const selectAllChk = document.getElementById('fiflowCatDetailSelectAll');
    const selCountEl = document.getElementById('fiflowCatDetailSelCount');
    const batchSelEl = document.getElementById('fiflowCatDetailBatchSelect');
    const batchBtn = document.getElementById('fiflowCatDetailBatchApply');
    const listEl = document.getElementById('fiflowCatDetailList');

    if (nameEl) nameEl.textContent = catMeta.nome;
    if (grpBadgeEl) grpBadgeEl.textContent = EXPENSE_GROUP_DISPLAY_LABELS[catMeta.grupo] || 'Despesas variáveis';
    if (metaEl) {
      const pLabel = getCategoriesPeriodLabel(state.categoriesPeriod);
      const neutralSuffix = catMeta.grupo === 'neutras' ? ' • Neutra (não entra nas despesas)' : '';
      metaEl.textContent = `${formatCount(catTxs.length)} ${catTxs.length === 1 ? 'lançamento' : 'lançamentos'} • ${pLabel}${neutralSuffix}`;
    }
    if (totalEl) {
      totalEl.removeAttribute('data-money-raw');
      totalEl.className = `text-2xl font-bold ${isPositiveTotal ? 'text-success-300' : 'text-bgray-900 dark:text-white'}`;
      totalEl.textContent = formatBRL(Math.abs(signedSum));
    }
    if (searchInp && searchInp.value !== state.catDetailSearch) {
      searchInp.value = state.catDetailSearch;
    }
    if (metaEl && catMeta.grupo === 'neutras') {
      // Transferência neutra não entra em receitas nem em despesas.
      metaEl.textContent = metaEl.textContent.replace('não entra nas despesas', 'não entra em receitas/despesas');
    }

    const qFold = normalizeSearchFold(state.catDetailSearch);
    const qNoCur = qFold.replace(/\br\$/g, '').replace(/\s+/g, ' ').trim();
    const isNumericQuery = Boolean(qNoCur) && !/[a-z]/i.test(qNoCur);
    const qDigits = isNumericQuery ? qNoCur.replace(/[^\d.,]/g, '') : '';
    const visibleTxs = qFold
      ? catTxs.filter((t) => {
        const hayDesc = normalizeSearchFold(`${t.description || ''} ${t.bankName || ''} ${t.operationType || ''}`);
        if (hayDesc.includes(qFold)) return true;
        if (!isNumericQuery) return false;
        const absVal = Math.abs(Number(t.signedDisplayAmount) || 0);
        const brVal = absVal.toFixed(2).replace('.', ',');
        const dotVal = absVal.toFixed(2);
        const rawFormatted = normalizeSearchFold(formatBRLRaw(absVal));
        if (rawFormatted.includes(qNoCur) || brVal.includes(qNoCur) || dotVal.includes(qNoCur)) return true;
        if (qDigits && (brVal.includes(qDigits) || dotVal.includes(qDigits) || String(Math.round(absVal)).includes(qDigits))) return true;
        return false;
      })
      : catTxs;

    // Mantém somente IDs existentes na categoria atual
    const catIdSet = new Set(catTxs.map((t) => String(t.id)));
    state.catDetailSelectedIds = new Set(Array.from(state.catDetailSelectedIds || []).filter((id) => catIdSet.has(String(id))));

    if (filterNoteEl) {
      if (qFold) {
        const subSum = visibleTxs.reduce((acc, t) => acc + Math.abs(Number(t.signedDisplayAmount) || 0), 0);
        filterNoteEl.textContent = `Mostrando ${formatCount(visibleTxs.length)} de ${formatCount(catTxs.length)} lançamento(s) • Subtotal filtrado: ${isPrivacyHidden() ? MASKED_BRL : formatBRL(subSum)}`;
        filterNoteEl.classList.remove('hidden');
      } else {
        filterNoteEl.classList.add('hidden');
      }
    }

    if (batchSelEl) {
      batchSelEl.innerHTML = buildCategorySelectOptionsHtml(catMeta.nome, store);
    }

    const syncDetailBatchControls = () => {
      const selSize = state.catDetailSelectedIds.size;
      if (selCountEl) selCountEl.textContent = `${formatCount(selSize)} selecionada${selSize === 1 ? '' : 's'}`;
      if (batchBtn) batchBtn.disabled = selSize === 0;
      if (selectAllChk) {
        selectAllChk.checked = visibleTxs.length > 0 && visibleTxs.every((t) => state.catDetailSelectedIds.has(String(t.id)));
      }
    };
    syncDetailBatchControls();

    if (selectAllChk) {
      selectAllChk.onchange = () => {
        visibleTxs.forEach((t) => {
          const idStr = String(t.id);
          if (selectAllChk.checked) state.catDetailSelectedIds.add(idStr);
          else state.catDetailSelectedIds.delete(idStr);
        });
        listEl?.querySelectorAll('.fiflow-cat-detail-check').forEach((chk) => {
          chk.checked = selectAllChk.checked;
        });
        syncDetailBatchControls();
      };
    }

    if (batchBtn) {
      batchBtn.onclick = async () => {
        const ids = Array.from(state.catDetailSelectedIds || []);
        const destCat = batchSelEl?.value;
        if (ids.length === 0 || !destCat) return;
        batchBtn.disabled = true;
        const prevTxt = batchBtn.textContent;
        batchBtn.textContent = 'Salvando...';
        try {
          const res = await fetch('/api/transactions/batch', {
            method: 'POST',
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
              action: 'recategorize',
              transactionIds: ids,
              category: destCat
            })
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Erro ao recategorizar selecionadas');
          state.catDetailSelectedIds.clear();
          showToast(`${data.affectedCount || ids.length} lançamento(s) movido(s) para "${destCat}"!`, 'success');
          await fetchStore(true, false);
          await bootHydration(false);
        } catch (err) {
          showToast(err.message || 'Erro ao recategorizar em lote', 'error');
        } finally {
          batchBtn.textContent = prevTxt;
          syncDetailBatchControls();
        }
      };
    }

    if (listEl) {
      if (visibleTxs.length === 0) {
        listEl.innerHTML = `<div class="rounded-xl border border-bgray-200 p-8 text-center text-sm text-bgray-500 dark:border-darkblack-400 dark:text-bgray-50">Nenhuma transação encontrada para os filtros atuais.</div>`;
      } else {
        const rowOptsHtml = buildCategorySelectOptionsHtml(catMeta.nome, store);
        listEl.innerHTML = visibleTxs.map((tx) => {
          const idStr = String(tx.id);
          const isChecked = state.catDetailSelectedIds.has(idStr);
          const isPos = tx.signedDisplayAmount >= 0;
          const sign = isPos ? '+' : '-';
          const amtText = isPrivacyHidden() ? MASKED_BRL : `${sign} ${formatBRLRaw(Math.abs(tx.signedDisplayAmount))}`;
          const amtCls = isPos ? 'text-success-300' : 'text-bgray-900 dark:text-white';
          const originTxt = tx.openFinance ? 'Open Finance' : 'Manual';
          const isRec = Boolean(tx.isReconciled || tx.transferPairId);
          const recBadge = isRec
            ? `<span class="ml-1.5 inline-flex items-center rounded-full bg-success-50 px-2 py-0.5 text-[10px] font-bold text-success-300 dark:bg-success-300/15" title="${escapeHtml(tx.reconciliationNote || 'Encontro de contas conciliado')}">Conciliada</span>`
            : '';
          const recNoteLine = tx.reconciliationNote
            ? `<p class="mt-0.5 truncate text-[11px] font-medium text-success-300" title="${escapeHtml(tx.reconciliationNote)}">${escapeHtml(tx.reconciliationNote)}</p>`
            : '';
          return `
            <div class="flex flex-col gap-3 rounded-xl border border-bgray-200 px-3.5 py-3 dark:border-darkblack-400 sm:flex-row sm:items-center sm:justify-between">
              <div class="flex min-w-0 flex-1 items-start gap-3">
                <input type="checkbox" data-tx-id="${escapeHtml(idStr)}" ${isChecked ? 'checked' : ''}
                  class="fiflow-cat-detail-check mt-1 h-4 w-4 shrink-0 cursor-pointer rounded border-bgray-400 bg-transparent text-success-300 focus:ring-0" />
                <div class="min-w-0 flex-1">
                  <p class="truncate text-sm font-semibold text-bgray-900 dark:text-white" title="${escapeHtml(tx.description || tx.cat || 'Movimentação')}">${escapeHtml(tx.description || tx.cat || 'Movimentação')}${recBadge}</p>
                  <p class="mt-0.5 text-xs text-bgray-500 dark:text-bgray-50">${formatDateBR(tx.dateStr)} • ${escapeHtml(tx.bankName || 'Conta')} • ${originTxt}</p>
                  ${recNoteLine}
                </div>
              </div>
              <div class="flex flex-wrap items-center justify-end gap-2 shrink-0">
                <span data-money="true" class="text-sm font-bold ${amtCls}">${amtText}</span>
                <select data-tx-id="${escapeHtml(idStr)}" aria-label="Alterar categoria de ${escapeHtml(tx.description || 'transação')}"
                  class="fiflow-cat-detail-row-select h-9 rounded-lg border border-bgray-300 bg-white px-2.5 text-xs font-semibold text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white">
                  ${rowOptsHtml}
                </select>
                <button type="button" data-tx-adv="${escapeHtml(idStr)}" title="Editar categoria e criar regra"
                  class="fiflow-cat-detail-advanced-btn rounded-lg border border-bgray-300 p-1.5 text-bgray-500 hover:border-success-300 hover:text-success-300 dark:border-darkblack-400 dark:text-bgray-50">
                  <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"></path></svg>
                </button>
              </div>
            </div>`;
        }).join('');

        listEl.querySelectorAll('.fiflow-cat-detail-check').forEach((chk) => {
          chk.onchange = () => {
            const idStr = chk.getAttribute('data-tx-id');
            if (!idStr) return;
            if (chk.checked) state.catDetailSelectedIds.add(idStr);
            else state.catDetailSelectedIds.delete(idStr);
            syncDetailBatchControls();
          };
        });

        listEl.querySelectorAll('.fiflow-cat-detail-row-select').forEach((sel) => {
          sel.onchange = async () => {
            const txId = sel.getAttribute('data-tx-id');
            const newCat = sel.value;
            if (!txId || !newCat || newCat.toLowerCase() === catMeta.nome.toLowerCase()) return;
            sel.disabled = true;
            try {
              const res = await fetch('/api/transactions/update', {
                method: 'POST',
                headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
                body: JSON.stringify({
                  transactionId: txId,
                  category: newCat,
                  applyToSimilar: false
                })
              });
              const data = await res.json();
              if (!res.ok) throw new Error(data.error || 'Erro ao recategorizar lançamento');
              state.catDetailSelectedIds.delete(String(txId));
              showToast(`Lançamento movido para "${newCat}"!`, 'success');
              await fetchStore(true, false);
              await bootHydration(false);
            } catch (err) {
              sel.value = catMeta.nome;
              sel.disabled = false;
              showToast(err.message || 'Erro ao recategorizar lançamento', 'error');
            }
          };
        });

        listEl.querySelectorAll('.fiflow-cat-detail-advanced-btn').forEach((btn) => {
          btn.onclick = (e) => {
            e.stopPropagation();
            const txId = btn.getAttribute('data-tx-adv');
            if (txId) openCategoryEditModal(txId);
          };
        });
      }
    }

    global.FiFlowPrivacy?.applyMoneyMasks?.(modal);
  }

  function openCategoryDetailModal(catName) {
    if (!catName) return;
    const modal = ensureCategoryDetailModal();
    state.activeCategoryDetail = catName;
    state.catDetailSearch = '';
    state.catDetailSelectedIds.clear();
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    renderCategoryDetailModal();
  }

  function hydrateCategoriesAndRulesPage(store, analytics) {
    if (currentPageName() !== 'categories.html') return;

    const catTabBtn = document.getElementById('fiflow-cat-tab-btn');
    const rulesTabBtn = document.getElementById('fiflow-rules-tab-btn');
    const catPanel = document.getElementById('fiflow-panel-categories');
    const rulesPanel = document.getElementById('fiflow-panel-rules');
    const newCatBtn = document.getElementById('fiflowNewCategoryBtn');
    const newRuleBtn = document.getElementById('fiflowNewRuleBtn');
    const applyAllBtn = document.getElementById('fiflowApplyAllRulesBtn');

    const syncTabsUI = () => {
      const isRules = state.categoriesTab === 'rules';
      const activeCls = 'rounded-lg bg-success-300 px-5 py-2.5 text-sm font-bold text-white transition';
      const inactiveCls = 'rounded-lg border border-bgray-300 px-5 py-2.5 text-sm font-semibold text-bgray-700 transition hover:bg-bgray-50 dark:border-darkblack-400 dark:text-white dark:hover:bg-darkblack-500';
      if (catTabBtn) catTabBtn.className = isRules ? inactiveCls : activeCls;
      if (rulesTabBtn) rulesTabBtn.className = isRules ? activeCls : inactiveCls;
      if (catPanel) catPanel.classList.toggle('hidden', isRules);
      if (rulesPanel) rulesPanel.classList.toggle('hidden', !isRules);
      if (newCatBtn) newCatBtn.classList.toggle('hidden', isRules);
      if (newRuleBtn) newRuleBtn.classList.toggle('hidden', !isRules);
      if (applyAllBtn) applyAllBtn.classList.toggle('hidden', !isRules);
      document.querySelectorAll('[data-fiflow-filter-trigger="true"]').forEach((btn) => {
        btn.classList.toggle('hidden', isRules);
      });
      const activeBar = document.getElementById('fiflow-active-filters-bar');
      if (activeBar && isRules) activeBar.hidden = true;
    };
    syncTabsUI();

    if (global.FiFlowSelectors?.selectCategorySourceStats && catPanel) {
      const stats = global.FiFlowSelectors.selectCategorySourceStats(analytics?.model || store);
      let summaryBar = document.getElementById('fiflow-cat-source-summary');
      if (!summaryBar) {
        summaryBar = document.createElement('div');
        summaryBar.id = 'fiflow-cat-source-summary';
        summaryBar.className = 'mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-bgray-200 bg-bgray-50 px-4 py-2.5 text-xs text-bgray-700 dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-bgray-50';
        catPanel.parentElement?.insertBefore(summaryBar, catPanel);
      }
      summaryBar.innerHTML = `
        <span class="font-semibold text-bgray-900 dark:text-white">Rastreabilidade da classificação (${formatCount(stats.total)} lançamentos efetivados):</span>
        <div class="flex flex-wrap items-center gap-3 font-medium">
          <span>Manual: <strong>${formatCount(stats.manual)}</strong></span>
          <span>Regras: <strong class="text-success-300">${formatCount(stats.rule)}</strong></span>
          <span>Histórico: <strong>${formatCount(stats.history || 0)}</strong></span>
          <span>Dicionário: <strong>${formatCount(stats.dictionary || 0)}</strong></span>
          <span>Palavra-chave: <strong>${formatCount(stats.keyword || 0)}</strong></span>
          <span>IA: <strong class="text-purple">${formatCount(stats.ai)}</strong></span>
          <span>Banco: <strong>${formatCount(stats.bank)}</strong></span>
          <span>Identificar: <strong>${formatCount(stats.identification || 0)}</strong></span>
          <span>Automática antiga: <strong>${formatCount(stats.auto)}</strong></span>
          <button type="button" id="fiflow-cat-preview-btn" class="rounded-lg border border-success-300 px-2.5 py-1 font-bold text-success-300 hover:bg-success-50">Prévia de recategorização</button>
        </div>
      `;
      const previewBtn = summaryBar.querySelector('#fiflow-cat-preview-btn');
      if (previewBtn && !previewBtn.__fiflowBound) {
        previewBtn.__fiflowBound = true;
        previewBtn.onclick = async () => {
          const engine = global.FiFlowCategorization;
          if (!engine) { showToast('Motor de categorização indisponível', 'error'); return; }
          const txs = (analytics?.transactions || store.transactions || []).filter((t) => t.status !== 'previsto');
          const history = txs.filter((t) => t.cat && !['Outros','Outros Recebimentos','Serviços'].includes(t.cat));
          const preview = engine.buildCategorizationPreview(txs, { rules: store.userRules || [], history });
          const lines = preview.byFromTo.slice(0, 12).map((x) => `${x.from} → ${x.to}: ${formatCount(x.count)} (${formatBRL(x.total)})`).join('\n');
          await confirmActionDialog({
            title: 'Prévia de recategorização (nada foi aplicado)',
            message: `${formatCount(preview.changeCount)} lançamento(s) mudariam de categoria; ${formatCount(preview.questionCount)} precisam de identificação; ${formatCount(preview.skippedManualCount)} manuais preservados.\n${lines || 'Nenhuma mudança proposta.'}\n\nNada foi aplicado. A aplicação em massa exige sua aprovação separada.`,
            confirmLabel: 'Entendi',
            cancelLabel: 'Fechar',
            danger: false
          });
        };
      }
    }

    if (catTabBtn && !catTabBtn.__fiflowBound) {
      catTabBtn.__fiflowBound = true;
      catTabBtn.addEventListener('click', () => {
        state.categoriesTab = 'categories';
        syncTabsUI();
      });
    }
    if (rulesTabBtn && !rulesTabBtn.__fiflowBound) {
      rulesTabBtn.__fiflowBound = true;
      rulesTabBtn.addEventListener('click', () => {
        state.categoriesTab = 'rules';
        syncTabsUI();
      });
    }
    if (newCatBtn && !newCatBtn.__fiflowBound) {
      newCatBtn.__fiflowBound = true;
      newCatBtn.addEventListener('click', () => openUserCategoryModal(null));
    }
    if (newRuleBtn && !newRuleBtn.__fiflowBound) {
      newRuleBtn.__fiflowBound = true;
      newRuleBtn.addEventListener('click', () => openRuleModal(null));
    }
    if (applyAllBtn && !applyAllBtn.__fiflowBound) {
      applyAllBtn.__fiflowBound = true;
      applyAllBtn.addEventListener('click', async () => {
        applyAllBtn.disabled = true;
        try {
          const res = await fetch('/api/rules', {
            method: 'POST',
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ action: 'apply_all' })
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Erro ao aplicar regras');
          showToast(`${data.affectedCount || 0} lançamento(s) categorizado(s) (${data.skippedManualCount || 0} manuais mantidos).`, 'success');
          await fetchStore(true, false);
          await bootHydration(false);
        } catch (err) {
          showToast(err.message || 'Erro ao aplicar regras', 'error');
        } finally {
          applyAllBtn.disabled = false;
        }
      });
    }

    const catSearchInp = document.getElementById('catSearch');
    if (catSearchInp && !catSearchInp.__fiflowBound) {
      catSearchInp.__fiflowBound = true;
      catSearchInp.addEventListener('input', () => {
        state.categoriesSearch = catSearchInp.value.trim();
        hydrateCategoriesAndRulesPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
      });
    }
    const catStatusLabels = { ativas: 'Ativas', arquivadas: 'Arquivadas', todas: 'Todas' };
    const catStatusLbl = document.getElementById('cat-status-label');
    if (catStatusLbl) catStatusLbl.textContent = catStatusLabels[state.categoriesStatusFilter || 'ativas'] || 'Ativas';
    const catStatusDropdown = document.getElementById('cat-status-filter');
    if (catStatusDropdown && !catStatusDropdown.__fiflowBound) {
      catStatusDropdown.__fiflowBound = true;
      catStatusDropdown.querySelectorAll('li[data-cat-status]').forEach((li) => {
        li.addEventListener('click', () => {
          state.categoriesStatusFilter = li.getAttribute('data-cat-status') || 'ativas';
          state.showArchivedCategories = state.categoriesStatusFilter !== 'ativas';
          if (catStatusLbl) catStatusLbl.textContent = li.textContent.trim();
          catStatusDropdown.classList.add('hidden');
          catStatusDropdown.style.display = 'none';
          hydrateCategoriesAndRulesPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
        });
      });
    }

    const periodLbl = document.getElementById('cat-period-label');
    if (periodLbl) periodLbl.textContent = getCategoriesPeriodLabel(state.categoriesPeriod);
    const catPeriodDropdown = document.getElementById('cat-period-filter');
    if (catPeriodDropdown) {
      const todayPeriod = getTodayCategoryPeriod();
      const sortedPeriods = (analytics?.sortedPeriods || state.analytics?.sortedPeriods || [])
        .filter((p) => p <= todayPeriod)
        .slice()
        .reverse();
      const sig = `${todayPeriod}|${sortedPeriods.join(',')}`;
      if (catPeriodDropdown.__fiflowSig !== sig) {
        catPeriodDropdown.__fiflowSig = sig;
        const ul = catPeriodDropdown.querySelector('ul');
        if (ul) {
          const quickOpts = [
            { val: 'current', label: 'Mês atual' },
            { val: 'last_3', label: 'Últimos 3 meses' },
            { val: 'last_6', label: 'Últimos 6 meses' },
            { val: 'last_12', label: 'Últimos 12 meses' },
            { val: 'all', label: 'Todos os períodos' }
          ];
          const monthOpts = sortedPeriods.map((p) => ({
            val: p,
            label: getCategoriesPeriodLabel(p)
          }));
          ul.innerHTML = [...quickOpts, ...monthOpts]
            .map((opt) => `<li data-cat-period="${escapeHtml(opt.val)}" class="cursor-pointer px-4 py-2.5 text-sm font-semibold text-bgray-900 hover:bg-bgray-100 dark:text-white hover:dark:bg-darkblack-600">${escapeHtml(opt.label)}</li>`)
            .join('');
          ul.querySelectorAll('li[data-cat-period]').forEach((li) => {
            li.addEventListener('click', () => {
              state.categoriesPeriod = li.getAttribute('data-cat-period') || 'current';
              if (periodLbl) periodLbl.textContent = getCategoriesPeriodLabel(state.categoriesPeriod);
              catPeriodDropdown.classList.add('hidden');
              catPeriodDropdown.style.display = 'none';
              hydrateCategoriesAndRulesPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
            });
          });
        }
      }
    }

    const groupDropdown = document.getElementById('cat-group-filter');
    if (groupDropdown && !groupDropdown.__fiflowBound) {
      groupDropdown.__fiflowBound = true;
      groupDropdown.querySelectorAll('li[data-cat-group]').forEach((li) => {
        li.addEventListener('click', () => {
          state.categoriesGroupFilter = li.getAttribute('data-cat-group') || 'all';
          const lbl = document.getElementById('cat-group-label');
          if (lbl) lbl.textContent = li.textContent.trim();
          groupDropdown.classList.add('hidden');
          groupDropdown.style.display = 'none';
          hydrateCategoriesAndRulesPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
        });
      });
    }

    const ruleSearchInp = document.getElementById('ruleSearch');
    if (ruleSearchInp && !ruleSearchInp.__fiflowBound) {
      ruleSearchInp.__fiflowBound = true;
      ruleSearchInp.addEventListener('input', () => {
        state.rulesSearch = ruleSearchInp.value.trim();
        state.rulesPage = 1;
        hydrateCategoriesAndRulesPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
      });
    }

    // Agrega transações efetivadas do período selecionado por categoria
    const periodTxs = filterTransactionsByCategoryPeriod(analytics?.transactions || [], state.categoriesPeriod);
    const aggByCat = new Map();
    for (const t of periodTxs) {
      // Transferência interna é flag estrutural: mesmo com categoria
      // genérica ('Outros'), não infla receita/despesa da categoria —
      // agrega na neutra canônica pelo sinal.
      const isNeutralTx = Boolean(t.isTransfer || t.tipo === 'transferencia' || t.flowType === 'neutral');
      const rawCat = String(t.cat || 'Outros').trim();
      const alreadyNeutralCat = Array.from(NEUTRAL_CATEGORIES)
        .some((n) => normalizeSearchFold(n) === normalizeSearchFold(rawCat));
      const catName = (isNeutralTx && !alreadyNeutralCat)
        ? ((Number(t.signedDisplayAmount) || 0) >= 0 ? 'Transferência Recebida' : 'Transferência Enviada')
        : rawCat;
      const k = catName.toLowerCase();
      if (!aggByCat.has(k)) aggByCat.set(k, { txs: [], signedSum: 0 });
      const entry = aggByCat.get(k);
      entry.txs.push(t);
      entry.signedSum += (Number(t.signedDisplayAmount) || 0);
    }

    const catalog = getCatalogCategories(store)
      .filter((c) => {
        const statusMode = state.categoriesStatusFilter || (state.showArchivedCategories ? 'todas' : 'ativas');
        if (statusMode === 'ativas' && c.archived) return false;
        if (statusMode === 'arquivadas' && !c.archived) return false;
        if (state.categoriesGroupFilter !== 'all' && c.grupo !== state.categoriesGroupFilter) return false;
        if (state.categoriesSearch) {
          if (!normalizeSearchFold(c.nome).includes(normalizeSearchFold(state.categoriesSearch))) return false;
        }
        return true;
      })
      .map((c) => {
        // P2 subcategorias: o card da categoria PAI mostra o total com as
        // filhas somadas (rollup, a partir do catálogo completo, sem
        // depender dos filtros da lista); o card da subcategoria mostra
        // só o movimento dela.
        const own = aggByCat.get(c.nome.toLowerCase()) || { txs: [], signedSum: 0 };
        let entry = own;
        const tree = global.FiFlowCategoryTree;
        if (tree && !c.parentName) {
          const kids = tree.childrenOf(getCatalogCategories(store), c.nome, { includeArchived: true });
          if (kids.length > 0) {
            let signedSum = own.signedSum;
            let txs = own.txs;
            for (const k of kids) {
              const ke = aggByCat.get(k.nome.toLowerCase());
              if (ke) { signedSum += ke.signedSum; txs = txs.concat(ke.txs); }
            }
            entry = { txs, signedSum };
          }
        }
        const signedSum = Math.abs(entry.signedSum) < 0.005 ? 0 : entry.signedSum;
        return {
          ...c,
          txCount: entry.txs.length,
          signedSum,
          absSum: Math.abs(signedSum)
        };
      });

    // P2 subcategorias: raízes ordenadas pelo total (rollup), com as
    // subcategorias encaixadas logo abaixo do pai (indentadas no card).
    const catalogByKey = new Map(catalog.map((c) => [c.nome.toLowerCase(), c]));
    const catalogRoots = catalog.filter((c) => !c.parentName || !catalogByKey.has(String(c.parentName).toLowerCase()));
    catalogRoots.sort((a, b) => {
      const aNeutral = a.grupo === 'neutras' ? 1 : 0;
      const bNeutral = b.grupo === 'neutras' ? 1 : 0;
      if (aNeutral !== bNeutral) return aNeutral - bNeutral;
      return (b.absSum - a.absSum) || a.nome.localeCompare(b.nome, 'pt-BR');
    });
    const orderedCatalog = [];
    for (const r of catalogRoots) {
      orderedCatalog.push(r);
      const kids = catalog.filter((c) => c.parentName && String(c.parentName).toLowerCase() === r.nome.toLowerCase());
      kids.sort((a, b) => (b.absSum - a.absSum) || a.nome.localeCompare(b.nome, 'pt-BR'));
      orderedCatalog.push(...kids);
    }

    const catGrid = document.getElementById('fiflow-categories-grid');
    const periodLabel = getCategoriesPeriodLabel(state.categoriesPeriod);
    const statusModeForZero = state.categoriesStatusFilter || 'ativas';
    const hideZeroCategories = !state.categoriesSearch && statusModeForZero === 'ativas';
    const visibleCatalog = hideZeroCategories ? orderedCatalog.filter((c) => c.txCount > 0) : orderedCatalog;
    const hiddenZeroCount = orderedCatalog.length - visibleCatalog.length;
    syncFloatingFiltersUi();
    if (catGrid) {
      if (visibleCatalog.length === 0) {
        // Estado vazio honesto (conta nova, 2026-12-27): a grade é filtrada
        // pelo período selecionado, mas a mensagem antiga culpava "filtros"
        // que o usuário nunca tocou e sugeria criar categoria — quando na
        // verdade as categorias padrão já existem e só não há movimento
        // NESTE período. Diferencia busca sem resultado, movimento em
        // outros períodos (com atalho) e conta ainda sem lançamentos.
        const allPeriodTxCount = filterTransactionsByCategoryPeriod(analytics?.transactions || [], 'all').length;
        if (state.categoriesSearch) {
          catGrid.innerHTML = `<div class="rounded-lg border border-bgray-200 bg-bgray-50 p-8 text-center text-sm text-bgray-500 dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-bgray-50" style="grid-column: 1 / -1;">Nenhuma categoria encontrada para a busca "${escapeHtml(state.categoriesSearch)}". Limpe a busca para ver todas.</div>`;
        } else if (allPeriodTxCount > 0) {
          catGrid.innerHTML = `<div class="rounded-lg border border-bgray-200 bg-bgray-50 p-8 text-center text-sm text-bgray-500 dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-bgray-50" style="grid-column: 1 / -1;">
            <p>Nenhuma categoria com movimento em <strong>${escapeHtml(periodLabel)}</strong>.</p>
            <p class="mt-2">Você tem ${formatCount(allPeriodTxCount)} lançamento(s) em outros períodos. As categorias padrão do FiFlow já vêm prontas — nada foi apagado.</p>
            <button type="button" id="fiflow-cat-show-all-periods" class="mt-4 rounded-lg bg-success-300 px-4 py-2 font-bold text-white hover:bg-success-400">Ver todos os períodos</button>
          </div>`;
          document.getElementById('fiflow-cat-show-all-periods')?.addEventListener('click', () => {
            state.categoriesPeriod = 'all';
            if (periodLbl) periodLbl.textContent = getCategoriesPeriodLabel('all');
            hydrateCategoriesAndRulesPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
          });
        } else {
          catGrid.innerHTML = `<div class="rounded-lg border border-bgray-200 bg-bgray-50 p-8 text-center text-sm text-bgray-500 dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-bgray-50" style="grid-column: 1 / -1;">
            <p><strong>Bem-vindo ao FiFlow.</strong> Suas categorias padrão já estão prontas — você não precisa criar nenhuma para começar.</p>
            <p class="mt-2">Conecte um banco em Open Finance ou importe um extrato e os lançamentos aparecem aqui já categorizados pelas regras automáticas.</p>
          </div>`;
        }
      } else {
        catGrid.innerHTML = (hiddenZeroCount > 0 ? `<div class="rounded-lg border border-bgray-200 bg-white p-3 text-xs text-bgray-500 dark:border-darkblack-400 dark:bg-darkblack-600 dark:text-bgray-50" style="grid-column: 1 / -1;">${formatCount(hiddenZeroCount)} categoria(s) sem movimento no período recolhida(s). Busque pelo nome para ver ou editar; nada foi apagado.</div>` : '') + visibleCatalog.map((c) => {
          const isNeutral = c.grupo === 'neutras';
          const groupLabel = EXPENSE_GROUP_DISPLAY_LABELS[c.grupo] || 'Despesas variáveis';
          const isPositive = !isNeutral && ((c.grupo === 'receitas' && c.signedSum >= 0) || c.signedSum > 0);
          const valCls = isNeutral ? 'text-bgray-600 dark:text-bgray-50' : (isPositive ? 'text-success-300' : 'text-bgray-900 dark:text-white');
          const neutralNote = isNeutral ? ' • fora de receitas/despesas' : '';
          const archivedBadge = c.archived
            ? `<span class="rounded-full bg-bgray-200 px-2 py-0.5 text-xs font-bold text-bgray-700 dark:bg-darkblack-400 dark:text-bgray-50">Arquivada</span>`
            : '';
          const subBadge = c.parentName
            ? `<span class="rounded-full bg-success-50 px-2 py-0.5 text-xs font-bold text-success-300 dark:bg-success-300/10">Subcategoria de ${escapeHtml(c.parentName)}</span>`
            : '';
          return `
            <div data-cat-card="${escapeHtml(c.nome)}" role="button" tabindex="0" ${c.parentName ? 'style="margin-left: 1.25rem;"' : ''}
              class="flex cursor-pointer flex-col justify-between rounded-lg border border-bgray-200 bg-bgray-50 p-5 transition hover:border-success-300 dark:border-darkblack-400 dark:bg-darkblack-500">
              <div>
                <div class="flex items-start justify-between gap-2">
                  <div class="min-w-0 flex-1">
                    <p class="truncate text-base font-bold text-bgray-900 dark:text-white" title="${escapeHtml(c.nome)}">${escapeHtml(c.nome)}</p>
                    <p class="text-xs text-bgray-500 dark:text-bgray-50">${c.isCustom ? 'Personalizada' : 'Padrão FiFlow'}</p>
                  </div>
                  <div class="flex flex-col items-end gap-1 shrink-0">
                    <span class="rounded-lg border border-bgray-200 bg-white px-2.5 py-1 text-xs font-semibold text-bgray-700 dark:border-darkblack-400 dark:bg-darkblack-600 dark:text-bgray-50">${escapeHtml(groupLabel)}</span>
                    ${archivedBadge}
                    ${subBadge}
                  </div>
                </div>
                <div class="mt-4 mb-4">
                  <p data-money="true" class="text-2xl font-bold ${valCls}">${formatBRL(c.absSum)}</p>
                  <p class="mt-1 text-xs font-medium text-bgray-500 dark:text-bgray-50">${formatCount(c.txCount)} ${c.txCount === 1 ? 'lançamento' : 'lançamentos'} • ${escapeHtml(periodLabel)}${neutralNote}</p>
                </div>
              </div>
              <div class="flex items-center justify-between border-t border-bgray-200 pt-3 dark:border-darkblack-400">
                <span class="text-xs font-bold text-success-300">Ver transações →</span>
                <div class="inline-flex items-center gap-2">
                  <button type="button" data-cat-edit="${escapeHtml(c.nome)}"
                    class="rounded-lg border border-bgray-300 bg-white px-2.5 py-1 text-xs font-semibold text-bgray-700 hover:bg-bgray-100 dark:border-darkblack-400 dark:bg-darkblack-600 dark:text-white dark:hover:bg-darkblack-500">
                    Editar
                  </button>
                  <button type="button" data-cat-archive="${escapeHtml(c.nome)}" data-cat-archived="${c.archived ? 'true' : 'false'}"
                    class="rounded-lg border border-bgray-300 bg-white px-2.5 py-1 text-xs font-semibold text-bgray-700 hover:bg-bgray-100 dark:border-darkblack-400 dark:bg-darkblack-600 dark:text-white dark:hover:bg-darkblack-500">
                    ${c.archived ? 'Reativar' : 'Arquivar'}
                  </button>
                </div>
              </div>
            </div>`;
        }).join('');

        catGrid.querySelectorAll('[data-cat-card]').forEach((card) => {
          const catName = card.getAttribute('data-cat-card');
          card.addEventListener('click', (e) => {
            if (e.target.closest('button[data-cat-edit], button[data-cat-archive]')) return;
            openCategoryDetailModal(catName);
          });
          card.addEventListener('keydown', (e) => {
            if ((e.key === 'Enter' || e.key === ' ') && !e.target.closest('button')) {
              e.preventDefault();
              openCategoryDetailModal(catName);
            }
          });
        });

        catGrid.querySelectorAll('button[data-cat-edit]').forEach((btn) => {
          btn.onclick = (e) => {
            e.stopPropagation();
            const name = btn.getAttribute('data-cat-edit');
            const found = getCatalogCategories(state.store).find((c) => c.nome === name);
            if (found) openUserCategoryModal(found);
          };
        });
        catGrid.querySelectorAll('button[data-cat-archive]').forEach((btn) => {
          btn.onclick = async (e) => {
            e.stopPropagation();
            const name = btn.getAttribute('data-cat-archive');
            const isArchived = btn.getAttribute('data-cat-archived') === 'true';
            const found = getCatalogCategories(state.store).find((c) => c.nome === name);
            if (!found) return;
            if (!isArchived) {
              // P2 subcategorias: arquivar um pai com subcategorias ATIVAS
              // quebraria o vínculo delas. Bloqueia com a saída clara:
              // promover as filhas a categoria raiz (editar → categoria
              // pai "Nenhuma") antes de arquivar. O servidor impõe a
              // mesma regra (catalog-categories.js).
              const tree = global.FiFlowCategoryTree;
              const activeKids = tree ? tree.childrenOf(getCatalogCategories(state.store), name) : [];
              if (activeKids.length > 0) {
                showToast(`"${name}" tem subcategoria(s) ativa(s): ${activeKids.map((k) => k.nome).join(', ')}. Promova as subcategorias a categoria raiz antes de arquivar.`, 'error');
                return;
              }
              const okArchive = await confirmActionDialog({
                title: 'Arquivar esta categoria?',
                message: `"${name}" sai das listas de seleção e dos orçamentos ativos. Os lançamentos já categorizados continuam existindo e você pode reativar a categoria depois.`,
                confirmLabel: 'Arquivar categoria'
              });
              if (!okArchive) return;
            }
            try {
              const res = await fetch('/api/categories', {
                method: 'POST',
                headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
                body: JSON.stringify({
                  action: isArchived ? 'unarchive' : 'archive',
                  category: found
                })
              });
              const data = await res.json();
              if (!res.ok) throw new Error(data.error || 'Erro ao atualizar categoria');
              showToast(isArchived ? 'Categoria reativada!' : 'Categoria arquivada!', 'success');
              await fetchStore(true, false);
              await bootHydration(false);
            } catch (err) {
              showToast(err.message || 'Erro ao atualizar categoria', 'error');
            }
          };
        });
      }
    }

    global.FiFlowPrivacy?.applyMoneyMasks?.(document.body);
    if (state.activeCategoryDetail) {
      const detailModal = document.getElementById('fiflowCategoryDetailModal');
      if (detailModal && !detailModal.classList.contains('hidden')) {
        renderCategoryDetailModal();
      }
    }

    // Tabela de Regras Automáticas
    const rulesRaw = Array.isArray(store.userRules) ? [...store.userRules] : [];
    const rulesSorted = rulesRaw.sort((a, b) => (Number(a.priority) || 100) - (Number(b.priority) || 100));
    const accMap = new Map((store.accounts || []).map((a) => [String(a.id), a.name]));
    const rulesFiltered = rulesSorted.filter((r) => {
      if (!state.rulesSearch) return true;
      // Substring sem acento/caixa (e forma compacta sem pontuação):
      // "47659919", "rp3" e termos acentuados encontram a regra existente.
      if (global.FiFlowSelectors?.ruleMatchesSearch) {
        return global.FiFlowSelectors.ruleMatchesSearch(r, state.rulesSearch, accMap.get(String(r.accountId)) || '');
      }
      const q = normalizeSearchFold(state.rulesSearch);
      return normalizeSearchFold(r.pattern).includes(q) || normalizeSearchFold(r.cat).includes(q);
    });

    const rulesTbody = document.getElementById('fiflow-rules-tbody');
    const rulesPerPage = state.rulesPerPage || 15;
    const rulesTotalPages = Math.max(1, Math.ceil(rulesFiltered.length / rulesPerPage));
    if (!state.rulesPage || state.rulesPage < 1) state.rulesPage = 1;
    if (state.rulesPage > rulesTotalPages) state.rulesPage = rulesTotalPages;
    const rulesStartIdx = (state.rulesPage - 1) * rulesPerPage;
    const rulesPageItems = rulesFiltered.slice(rulesStartIdx, rulesStartIdx + rulesPerPage);

    const rulesCountLbl = document.getElementById('fiflow-rules-count-label');
    const rulesPageBadge = document.getElementById('fiflow-rules-page-badge');
    const rulesPrevBtn = document.getElementById('fiflow-rules-prev-page');
    const rulesNextBtn = document.getElementById('fiflow-rules-next-page');
    if (rulesCountLbl) rulesCountLbl.textContent = `${formatCount(rulesFiltered.length)} ${rulesFiltered.length === 1 ? 'regra' : 'regras'}`;
    if (rulesPageBadge) rulesPageBadge.textContent = `${state.rulesPage} / ${rulesTotalPages}`;
    if (rulesPrevBtn) {
      rulesPrevBtn.disabled = state.rulesPage <= 1;
      rulesPrevBtn.onclick = () => {
        if (state.rulesPage > 1) {
          state.rulesPage -= 1;
          hydrateCategoriesAndRulesPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
        }
      };
    }
    if (rulesNextBtn) {
      rulesNextBtn.disabled = state.rulesPage >= rulesTotalPages;
      rulesNextBtn.onclick = () => {
        if (state.rulesPage < rulesTotalPages) {
          state.rulesPage += 1;
          hydrateCategoriesAndRulesPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
        }
      };
    }

    if (rulesTbody) {
      if (rulesPageItems.length === 0) {
        rulesTbody.innerHTML = state.rulesSearch
          ? `<tr><td colspan="5" class="px-4 py-10 text-center text-sm text-bgray-500 dark:text-bgray-50">Nenhuma regra encontrada para "${escapeHtml(state.rulesSearch)}". Confira o trecho digitado ou limpe a busca para ver todas as regras.</td></tr>`
          : `<tr><td colspan="5" class="px-4 py-10 text-center text-sm text-bgray-500 dark:text-bgray-50">Nenhuma regra automática cadastrada. Clique em "+ Nova regra" para automatizar a categorização.</td></tr>`;
      } else {
        rulesTbody.innerHTML = rulesPageItems.map((r, pageIdx) => {
          const idx = rulesStartIdx + pageIdx;
          const rId = r.id || r.pattern;
          const condParts = [];
          if (r.accountId) condParts.push(`Conta: ${accMap.get(String(r.accountId)) || r.accountId}`);
          if (r.minAmount !== null && r.minAmount !== undefined) condParts.push(`Mín.: ${formatBRL(Number(r.minAmount))}`);
          if (r.maxAmount !== null && r.maxAmount !== undefined) condParts.push(`Máx.: ${formatBRL(Number(r.maxAmount))}`);
          const condText = condParts.length > 0 ? condParts.join(' • ') : 'Todas as contas e valores';
          return `
            <tr class="border-b border-bgray-200 dark:border-darkblack-400">
              <td class="py-3.5 pr-4">
                <div class="inline-flex items-center gap-1.5">
                  <span class="text-xs font-bold tabular-nums text-bgray-600 dark:text-bgray-50">#${idx + 1}</span>
                  <button type="button" data-rule-up="${escapeHtml(rId)}" ${idx === 0 ? 'disabled' : ''}
                    class="rounded border border-bgray-300 px-1.5 py-0.5 text-xs font-bold text-bgray-700 disabled:opacity-40 dark:border-darkblack-400 dark:text-white" title="Subir prioridade">↑</button>
                  <button type="button" data-rule-down="${escapeHtml(rId)}" ${idx === rulesFiltered.length - 1 ? 'disabled' : ''}
                    class="rounded border border-bgray-300 px-1.5 py-0.5 text-xs font-bold text-bgray-700 disabled:opacity-40 dark:border-darkblack-400 dark:text-white" title="Descer prioridade">↓</button>
                </div>
              </td>
              <td class="px-4 py-3.5">
                <span class="text-sm font-bold text-bgray-900 dark:text-white">${escapeHtml(r.pattern)}</span>
              </td>
              <td class="px-4 py-3.5 text-xs font-medium text-bgray-600 dark:text-bgray-50">${escapeHtml(condText)}</td>
              <td class="px-4 py-3.5">
                <span class="whitespace-nowrap rounded-lg bg-success-50 px-2.5 py-1 text-xs font-bold text-success-300 dark:bg-success-300/10">${escapeHtml(r.cat)}</span>
              </td>
              <td class="py-3.5 pl-4 text-right whitespace-nowrap">
                <div class="inline-flex items-center justify-end gap-2">
                  <button type="button" data-rule-edit="${escapeHtml(rId)}"
                    class="rounded-lg border border-bgray-300 px-2.5 py-1 text-xs font-semibold text-bgray-700 hover:bg-bgray-100 dark:border-darkblack-400 dark:text-white dark:hover:bg-darkblack-500">
                    Editar
                  </button>
                  <button type="button" data-rule-delete="${escapeHtml(rId)}"
                    class="rounded-lg border border-bgray-300 px-2.5 py-1 text-xs font-semibold text-error-300 hover:bg-bgray-100 dark:border-darkblack-400 dark:hover:bg-darkblack-500">
                    Excluir
                  </button>
                </div>
              </td>
            </tr>`;
        }).join('');

        const sendReorder = async (orderedIds) => {
          try {
            const res = await fetch('/api/rules', {
              method: 'POST',
              headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
              body: JSON.stringify({ action: 'reorder', orderedIds })
            });
            if (!res.ok) throw new Error('Erro ao reordenar');
            await fetchStore(true, false);
            await bootHydration(false);
          } catch (err) {
            showToast(err.message || 'Erro ao reordenar regras', 'error');
          }
        };

        rulesTbody.querySelectorAll('button[data-rule-up], button[data-rule-down]').forEach((btn) => {
          btn.onclick = () => {
            const isUp = btn.hasAttribute('data-rule-up');
            const targetId = btn.getAttribute(isUp ? 'data-rule-up' : 'data-rule-down');
            const ids = rulesSorted.map((x) => String(x.id || x.pattern));
            const i = ids.indexOf(String(targetId));
            const swapIdx = isUp ? i - 1 : i + 1;
            if (i < 0 || swapIdx < 0 || swapIdx >= ids.length) return;
            [ids[i], ids[swapIdx]] = [ids[swapIdx], ids[i]];
            sendReorder(ids);
          };
        });

        rulesTbody.querySelectorAll('button[data-rule-edit]').forEach((btn) => {
          btn.onclick = () => {
            const rId = btn.getAttribute('data-rule-edit');
            const found = rulesSorted.find((x) => String(x.id || x.pattern) === String(rId));
            if (found) openRuleModal(found);
          };
        });

        rulesTbody.querySelectorAll('button[data-rule-delete]').forEach((btn) => {
          btn.onclick = async () => {
            const rId = btn.getAttribute('data-rule-delete');
            const rule = rulesSorted.find((x) => String(x.id || x.pattern) === String(rId));
            const okDeleteRule = await confirmActionDialog({
              title: 'Excluir esta regra?',
              message: `A regra "${rule?.pattern || rId}" -> "${rule?.cat || ''}" para de categorizar novos lançamentos automaticamente. Os lançamentos já categorizados por ela não mudam.`,
              confirmLabel: 'Excluir regra'
            });
            if (!okDeleteRule) return;
            try {
              const res = await fetch('/api/rules', {
                method: 'POST',
                headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
                body: JSON.stringify({ action: 'delete', ruleId: rId })
              });
              const data = await res.json();
              if (!res.ok) throw new Error(data.error || 'Erro ao excluir regra');
              showToast('Regra removida.', 'info');
              await fetchStore(true, false);
              await bootHydration(false);
            } catch (err) {
              showToast(err.message || 'Erro ao excluir regra', 'error');
            }
          };
        });
      }
    }
  }

  function selectCalendarDate(isoDate) {
    if (!isoDate) return;
    const clean = String(isoDate).slice(0, 10);
    state.calendarSelectedDate = clean;
    if (global.__fiflowMiniCalendar && !state.__syncingMiniCalendar) {
      state.__syncingMiniCalendar = true;
      try {
        global.__fiflowMiniCalendar.setDate(clean, false);
      } catch { }
      state.__syncingMiniCalendar = false;
    }
    const cal = (global.__fiflowCalendars || [])[0];
    const viewDate = cal?.getDate ? cal.getDate() : new Date();
    const ym = `${viewDate.getFullYear()}-${String(viewDate.getMonth() + 1).padStart(2, '0')}`;
    syncCalendarSummary(ym, clean);
  }

  // Hidrata Calendário (calender.html) com vencimentos de faturas, contas a pagar e parcelas previstas
  function hydrateCalendarPage(analytics) {
    if (currentPageName() !== 'calender.html') return;
    const calendars = global.__fiflowCalendars || [];
    if (calendars.length === 0) return;

    const rawEvents = global.FiFlowSelectors?.getEventosCalendario
      ? global.FiFlowSelectors.getEventosCalendario(analytics.model || state.store)
      : [];
    state.calendarEvents = rawEvents;

    const today = global.FiFlowSelectors?.getTodayParts ? global.FiFlowSelectors.getTodayParts() : {
      iso: new Date().toISOString().slice(0, 10),
      period: new Date().toISOString().slice(0, 7)
    };
    if (!state.calendarSelectedDate) state.calendarSelectedDate = today.iso;
    if (!state.calendarViewPeriod) state.calendarViewPeriod = today.period;

    const events = rawEvents.map((ev) => {
      const isPaid = ev.status === 'paga';
      const color = ev.backgroundColor || (isPaid ? '#22C55E' : '#F97316');
      const rawTitle = String(ev.title || ev.descricao || 'Vencimento');
      const displayTitle = isPrivacyHidden()
        ? rawTitle.replace(/(?:[+-]\s*)?R\$\s*[\d.]+(?:,\d{1,2})?/g, MASKED_BRL_AXIS)
        : rawTitle;
      const fullTitle = isPrivacyHidden()
        ? String(ev.fullTitle || rawTitle).replace(/(?:[+-]\s*)?R\$\s*[\d.]+(?:,\d{1,2})?/g, MASKED_BRL_AXIS)
        : String(ev.fullTitle || rawTitle);

      return {
        id: ev.id,
        title: displayTitle,
        start: ev.dateStr || ev.data,
        allDay: true,
        display: 'block',
        backgroundColor: color,
        borderColor: color,
        textColor: '#FFFFFF',
        extendedProps: {
          kind: ev.kind,
          cartaoId: ev.cartaoId || null,
          faturaMes: ev.faturaMes || null,
          contaPagarId: ev.contaPagarId || null,
          ocorrenciaData: ev.ocorrenciaData || null,
          fullTitle
        }
      };
    });

    for (const cal of calendars) {
      cal.removeAllEvents();
      cal.addEventSource(events);
    }

    syncCalendarSummary(state.calendarViewPeriod, state.calendarSelectedDate);

    requestAnimationFrame(() => {
      const calEl = document.getElementById('calendar');
      if (calEl) global.FiFlowPrivacy?.applyMoneyMasks?.(calEl);
    });
  }

  // Modal White-Label Open Finance (Pluggy Custom Connect)
  function closeOpenFinanceModal() {
    const m = document.getElementById('fiflowOpenFinanceModal');
    if (!m) return;
    m.classList.add('hidden');
    m.classList.remove('flex');
  }

  function ensureOpenFinanceModal() {
    let modal = document.getElementById('fiflowOpenFinanceModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'fiflowOpenFinanceModal';
    modal.className = 'fixed inset-0 z-50 hidden items-center justify-center bg-black/60 p-4 transition-all duration-300 backdrop-blur-sm';
    modal.innerHTML = `
      <div class="w-full max-w-4xl rounded-2xl bg-white p-6 shadow-2xl dark:bg-darkblack-600 border border-bgray-200 dark:border-darkblack-400">
        <div class="mb-5 flex items-center justify-between border-b border-bgray-200 pb-4 dark:border-darkblack-400">
          <div>
            <h3 class="text-xl font-bold text-bgray-900 dark:text-white">Conectar Instituição Financeira</h3>
            <p class="text-xs text-bgray-500 dark:text-bgray-50 mt-0.5">Selecione seu banco ou corretora via Pluggy Open Finance Brasil • Criptografia ponta a ponta</p>
          </div>
          <button type="button" id="fiflowOfClose" class="flex h-9 w-9 items-center justify-center rounded-xl bg-bgray-100 text-bgray-700 hover:bg-bgray-200 dark:bg-darkblack-500 dark:text-white transition">
            <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
          </button>
        </div>
        <div id="fiflowOfBody" class="space-y-4">
          <div id="fiflowOfModeBanner" class="hidden"></div>
          <div class="relative">
            <svg class="pointer-events-none absolute left-4 top-3.5 h-4 w-4 text-bgray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"></path></svg>
            <input type="text" id="fiflowOfSearch" placeholder="Buscar por banco ou corretora (ex: Santander, Itaú, Nubank, Bradesco, BB, Inter, XP...)"
              class="h-11 w-full rounded-xl border border-bgray-300 bg-bgray-50 pl-11 pr-4 text-sm text-bgray-900 focus:border-success-300 focus:bg-white focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" />
          </div>
          <div id="fiflowOfConnectorsList" class="grid grid-cols-1 sm:grid-cols-2 gap-3.5 max-h-[62vh] overflow-y-auto p-1 pr-2">
            <div class="col-span-full py-10 text-center text-sm text-bgray-500">Carregando instituições autorizadas via Pluggy...</div>
          </div>
          <div id="fiflowOfStepForm" class="hidden space-y-4 rounded-xl border border-bgray-200 p-5 dark:border-darkblack-400 bg-bgray-50/50 dark:bg-darkblack-500"></div>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    document.getElementById('fiflowOfClose').onclick = () => {
      closeOpenFinanceModal();
    };
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        closeOpenFinanceModal();
      }
    });
    return modal;
  }

  const CLIENT_BANK_CATALOG = [
    { slug: 'santander', codes: ['033', '353'], connectorIds: [608, 208], patterns: [/santander/i] },
    { slug: 'itau', codes: ['341', '184', '652'], connectorIds: [601], patterns: [/ita[uú]/i, /uniclass/i, /personnalit/i] },
    { slug: 'nubank', codes: ['260'], connectorIds: [612], patterns: [/nubank/i, /nu\s*pagamentos/i, /nu\s*invest/i] },
    { slug: 'bradesco', codes: ['237', '394'], connectorIds: [603], patterns: [/bradesco/i, /next\b/i] },
    { slug: 'bb', codes: ['001'], connectorIds: [611], patterns: [/banco\s*do\s*brasil/i, /\bbb\b/i] },
    { slug: 'caixa', codes: ['104'], connectorIds: [619], patterns: [/caixa\s*econ[oô]mica/i, /\bceff?\b/i, /\bcaixa\b/i] },
    { slug: 'inter', codes: ['077'], connectorIds: [823], patterns: [/\binter\b/i] },
    { slug: 'picpay', codes: ['380'], connectorIds: [651], patterns: [/pic\s*pay/i] },
    { slug: 'c6', codes: ['336'], connectorIds: [626], patterns: [/\bc6\b/i] },
    { slug: 'btg', codes: ['208'], connectorIds: [675], patterns: [/\bbtg\b/i] },
    { slug: 'xp', codes: ['102', '348'], connectorIds: [602], patterns: [/\bxp\b/i, /rico\b/i, /clear\b/i] },
    { slug: 'mercadopago', codes: ['323'], connectorIds: [606], patterns: [/mercado\s*pago/i] },
    { slug: 'sicredi', codes: ['748'], connectorIds: [661], patterns: [/sicredi/i] },
    { slug: 'sicoob', codes: ['756'], connectorIds: [658], patterns: [/sicoob/i, /bancoob/i] },
    { slug: 'safra', codes: ['422'], connectorIds: [], patterns: [/safra/i] },
    { slug: 'original', codes: ['212'], connectorIds: [], patterns: [/original/i] },
    { slug: 'pan', codes: ['623'], connectorIds: [], patterns: [/banco\s*pan/i, /\bpan\b/i] },
    { slug: 'bv', codes: ['655'], connectorIds: [], patterns: [/\bbv\b/i, /votorantim/i] },
    { slug: 'banrisul', codes: ['041'], connectorIds: [], patterns: [/banrisul/i] },
    { slug: 'brb', codes: ['070'], connectorIds: [], patterns: [/\bbrb\b/i] },
    { slug: 'pagbank', codes: ['290'], connectorIds: [], patterns: [/pagbank/i, /pagseguro/i] },
    { slug: 'neon', codes: ['735'], connectorIds: [], patterns: [/\bneon\b/i] },
    { slug: 'nomad', codes: [], connectorIds: [], patterns: [/\bnomad\b/i] },
    { slug: 'will', codes: ['280'], connectorIds: [], patterns: [/will\s*bank/i] },
    { slug: 'bmg', codes: ['318'], connectorIds: [], patterns: [/\bbmg\b/i] },
    { slug: 'daycoval', codes: ['707'], connectorIds: [], patterns: [/daycoval/i] },
    { slug: 'sofisa', codes: ['637'], connectorIds: [], patterns: [/sofisa/i] },
    { slug: 'cora', codes: ['403'], connectorIds: [], patterns: [/\bcora\b/i] },
    { slug: 'stone', codes: ['197'], connectorIds: [], patterns: [/\bstone\b/i] },
    { slug: 'unicred', codes: ['136'], connectorIds: [], patterns: [/unicred/i] }
  ];

  function resolveClientBankCanonicalKeys({ bankCode = null, connectorId = null, bankName = '' } = {}) {
    const keys = new Set();
    const digits = String(bankCode || '').replace(/\D/g, '');
    const trimmedCode = digits.length === 4 && digits.startsWith('0') ? digits.slice(1) : digits;
    const normCode = trimmedCode && trimmedCode.length <= 3 && trimmedCode !== '000' ? trimmedCode.padStart(3, '0') : null;
    const numConn = Number(connectorId) || null;
    const nameStr = String(bankName || '').trim();

    if (normCode) keys.add(normCode);
    for (const entry of CLIENT_BANK_CATALOG) {
      const byCode = normCode && entry.codes.includes(normCode);
      const byConn = numConn && numConn !== 200 && entry.connectorIds.includes(numConn);
      const byName = nameStr && entry.patterns.some((rx) => rx.test(nameStr));
      if (byCode || byConn || byName) {
        keys.add(entry.slug);
        entry.codes.forEach((c) => keys.add(c));
      }
    }
    if (keys.size === 0 && nameStr && !/meu\s*pluggy|open\s*finance|outros|carteira|manual/i.test(nameStr)) {
      const slug = nameStr
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
        .slice(0, 20);
      if (slug.length >= 3) keys.add(slug);
    }
    return [...keys];
  }

  function findConflictingManualAccounts(store, { connectorId = null, bankName = '' } = {}) {
    const accounts = Array.isArray(store?.accounts) ? store.accounts : [];
    const manualAccounts = accounts.filter(
      (a) => a && !a.isDemo && !a.openFinance && !a.itemId && a.origem !== 'open_finance'
    );
    if (manualAccounts.length === 0) return [];

    const numConn = Number(connectorId) || null;
    const cleanName = String(bankName || '').trim();
    if (numConn === 200 && (!cleanName || /meu\s*pluggy|pluggy|open\s*finance/i.test(cleanName))) {
      return [];
    }

    const targetKeys = new Set(resolveClientBankCanonicalKeys({ connectorId: numConn, bankName: cleanName }));
    if (targetKeys.size === 0) return [];

    return manualAccounts.filter((acc) => {
      const accKeys = resolveClientBankCanonicalKeys({
        bankCode: acc.ofxBankId || acc.bankCode || null,
        bankName: acc.bank || acc.institution || ''
      });
      return accKeys.some((k) => targetKeys.has(k));
    });
  }

  function ensureDeleteManualAccountModal() {
    let modal = document.getElementById('fiflowDeleteManualAccountModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'fiflowDeleteManualAccountModal';
    modal.className = 'fixed inset-0 z-50 hidden items-center justify-center bg-black/60 p-4 backdrop-blur-sm';
    modal.innerHTML = `
      <div class="w-full max-w-md rounded-2xl border border-bgray-200 bg-white p-6 shadow-2xl dark:border-darkblack-400 dark:bg-darkblack-600">
        <div class="mb-4 flex items-start justify-between border-b border-bgray-200 pb-3 dark:border-darkblack-400">
          <div>
            <h3 class="text-lg font-bold text-bgray-900 dark:text-white">Excluir conta manual</h3>
            <p id="fiflowDeleteManualAccountSub" class="mt-0.5 text-xs text-bgray-500 dark:text-bgray-50">
              Esta ação remove a conta e todas as suas transações manuais/importadas.
            </p>
          </div>
          <button type="button" id="fiflowDeleteManualClose"
            class="flex h-8 w-8 items-center justify-center rounded-lg bg-bgray-100 text-base font-bold text-bgray-700 hover:bg-bgray-200 dark:bg-darkblack-500 dark:text-white"
            title="Fechar">×</button>
        </div>

        <div class="space-y-4">
          <div id="fiflowDeleteManualSelectWrap" class="hidden">
            <label for="fiflowDeleteManualSelect" class="mb-1.5 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">
              Escolha a conta manual a excluir
            </label>
            <select id="fiflowDeleteManualSelect"
              class="h-11 w-full rounded-xl border border-bgray-300 bg-white px-3.5 text-sm font-semibold text-bgray-900 focus:border-error-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white"></select>
          </div>

          <div class="rounded-xl border border-error-200 bg-error-50 p-3.5 text-xs text-error-300 dark:border-error-300/30 dark:bg-error-500/10">
            <p id="fiflowDeleteManualSummary" class="font-semibold leading-relaxed"></p>
            <p class="mt-1.5 leading-relaxed">
              Todos os lançamentos manuais e importados via OFX/CSV vinculados a esta conta serão removidos permanentemente.
            </p>
          </div>

          <div class="flex items-center gap-2.5 pt-1">
            <button type="button" id="fiflowDeleteManualCancel"
              class="flex-1 rounded-xl border border-bgray-300 py-2.5 text-sm font-semibold text-bgray-700 transition hover:bg-bgray-50 dark:border-darkblack-400 dark:text-white dark:hover:bg-darkblack-500">
              Cancelar
            </button>
            <button type="button" id="fiflowDeleteManualConfirm"
              class="flex-1 rounded-xl bg-error-300 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-error-400">
              Excluir conta e transações
            </button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    const closeModal = () => {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    };
    document.getElementById('fiflowDeleteManualClose')?.addEventListener('click', closeModal);
    document.getElementById('fiflowDeleteManualCancel')?.addEventListener('click', closeModal);
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeModal();
    });
    return modal;
  }

  function openDeleteManualAccountModal({ accountId = null, bankName = '', linkedAccounts = [] } = {}) {
    const manualAccounts = (Array.isArray(state.store?.accounts) ? state.store.accounts : []).filter(
      (a) => a && !a.isDemo && !a.openFinance && !a.itemId && a.origem !== 'open_finance'
    );
    const candidates = accountId
      ? manualAccounts.filter((a) => String(a.id) === String(accountId))
      : (Array.isArray(linkedAccounts) && linkedAccounts.length > 0
          ? manualAccounts.filter((a) => linkedAccounts.some((la) => String(la.id) === String(a.id)))
          : manualAccounts);

    if (candidates.length === 0) {
      showToast('Conta manual não encontrada.', 'error');
      return;
    }

    const modal = ensureDeleteManualAccountModal();
    const selectWrap = document.getElementById('fiflowDeleteManualSelectWrap');
    const selectEl = document.getElementById('fiflowDeleteManualSelect');
    const subEl = document.getElementById('fiflowDeleteManualAccountSub');
    const summaryEl = document.getElementById('fiflowDeleteManualSummary');
    const confirmBtn = document.getElementById('fiflowDeleteManualConfirm');

    const countTxsForAccount = (accId) =>
      (Array.isArray(state.store?.transactions) ? state.store.transactions : []).filter(
        (t) => t && !t.isDemo && String(t.accountId || t.contaId || '') === String(accId)
      ).length;

    const updateSummary = (accId) => {
      const acc = candidates.find((c) => String(c.id) === String(accId)) || candidates[0];
      const txCount = countTxsForAccount(acc.id);
      const label = `${acc.bank || acc.institution || bankName || 'Manual'} — ${acc.name || acc.nome || 'Conta Manual'}`;
      if (subEl) subEl.textContent = label;
      if (summaryEl) {
        const txTxt = txCount === 1 ? '1 lançamento vinculado será excluído' : `${txCount} lançamentos vinculados serão excluídos`;
        summaryEl.textContent = `Conta: ${label} • ${txTxt}.`;
      }
    };

    if (candidates.length > 1 && !accountId && selectWrap && selectEl) {
      selectWrap.classList.remove('hidden');
      selectEl.innerHTML = candidates
        .map((c) => {
          const txCount = countTxsForAccount(c.id);
          return `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name || c.nome || 'Conta Manual')} (${txCount} ${txCount === 1 ? 'lançamento' : 'lançamentos'})</option>`;
        })
        .join('');
      selectEl.value = String(candidates[0].id);
      selectEl.onchange = () => updateSummary(selectEl.value);
      updateSummary(selectEl.value);
    } else {
      if (selectWrap) selectWrap.classList.add('hidden');
      updateSummary(candidates[0].id);
    }

    if (confirmBtn) {
      confirmBtn.disabled = false;
      confirmBtn.textContent = 'Excluir conta e transações';
      confirmBtn.onclick = async () => {
        const targetAccId =
          candidates.length > 1 && !accountId && selectEl ? selectEl.value : String(candidates[0].id);
        confirmBtn.disabled = true;
        confirmBtn.textContent = 'Excluindo...';
        try {
          const res = await fetch(apiUrl('/api/store'), {
            method: 'POST',
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ action: 'delete-manual-account', accountId: targetAccId })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || 'Erro ao excluir conta manual.');

          if (String(state.selectedAccountId) === String(targetAccId)) {
            state.selectedAccountId = 'all';
          }
          modal.classList.add('hidden');
          modal.classList.remove('flex');
          clearStoredCache();
          await bootHydration(true);
          const delName = data.deletedAccount?.name || 'Conta manual';
          const delCount = Number(data.deletedTransactionsCount || 0);
          showToast(
            `${delName} excluída junto com ${delCount} ${delCount === 1 ? 'lançamento manual' : 'lançamentos manuais'}.`,
            'success'
          );
        } catch (err) {
          showToast(err.message || 'Falha ao excluir conta manual.', 'error');
          confirmBtn.disabled = false;
          confirmBtn.textContent = 'Excluir conta e transações';
        }
      };
    }

    modal.classList.remove('hidden');
    modal.classList.add('flex');
  }

  async function openAddBankModal(preselectBankName = '') {
    // Sem entitlements carregados, o gate local cairia no Freemium: busca o
    // plano efetivo no servidor antes de decidir (grant relacional incluso).
    if (global.PlanGuard && !global.PlanGuard.getSnapshot?.().loaded) {
      await global.PlanGuard.refreshEntitlements(true).catch(() => null);
    }
    if (preselectBankName) {
      const manualConflicts = findConflictingManualAccounts(state.store, { bankName: preselectBankName });
      if (manualConflicts.length > 0) {
        showToast(
          `Você já possui conta manual em ${preselectBankName}. Exclua a conta manual antes de conectar via Open Finance para não duplicar transações.`,
          'error'
        );
        return;
      }
    }

    const connections = state.store?._connections || state.store?.connections || [];
    const activeCount = Array.isArray(connections)
      ? connections.filter((c) => c && (c.pluggyItemId || String(c.source || '').toUpperCase().includes('PLUGGY')) && String(c.status || '').toUpperCase() !== 'REVOKED').length
      : 0;
    const access = global.PlanGuard?.canUseOpenFinance?.(activeCount);
    if (access && !access.allowed) {
      global.PlanGuard.openUpgradeModal(access);
      return;
    }

    const modal = ensureOpenFinanceModal();
    modal.classList.remove('hidden');
    modal.classList.add('flex');

    const modeBanner = document.getElementById('fiflowOfModeBanner');
    const listEl = document.getElementById('fiflowOfConnectorsList');
    const stepEl = document.getElementById('fiflowOfStepForm');
    const searchEl = document.getElementById('fiflowOfSearch');
    if (modeBanner) {
      modeBanner.className = 'hidden';
      modeBanner.innerHTML = '';
    }
    stepEl.classList.add('hidden');
    listEl.classList.remove('hidden');
    listEl.innerHTML = '<div class="col-span-full py-10 text-center text-sm text-bgray-500">Carregando instituições autorizadas via Pluggy...</div>';
    searchEl.value = preselectBankName || '';

    try {
      const res = await fetch(apiUrl('/api/pluggy/custom-connect?op=connectors'), {
        headers: getAuthHeaders()
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao carregar conectores');

      const caps = data.capabilities || {};
      const manualConflictsSummary = Array.from(
        new Set(
          (Array.isArray(state.store?.accounts) ? state.store.accounts : [])
            .filter((a) => a && !a.isDemo && !a.openFinance && !a.itemId && a.origem !== 'open_finance')
            .map((a) => String(a.bank || a.institution || '').trim())
            .filter(Boolean)
        )
      );
      if (caps.hubConnectorOnly && modeBanner) {
        modeBanner.className = 'rounded-xl border border-success-200 dark:border-success-300/40 bg-success-50 p-3.5 dark:bg-success-300/10 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3';
        modeBanner.innerHTML = `
          <div class="space-y-1">
            <p class="text-xs text-bgray-700 dark:text-bgray-50 leading-relaxed">
              Conexão segura via <strong>MeuPluggy (Open Finance Brasil)</strong>: escolha seu banco abaixo ou abra diretamente o MeuPluggy para autorizar e sincronizar suas contas.
            </p>
            ${manualConflictsSummary.length > 0 ? `<p class="text-[11px] font-semibold text-amber-600 dark:text-amber-400">Trava anti-duplicidade: exclua antes a(s) conta(s) manual(is) de ${escapeHtml(manualConflictsSummary.join(', '))} caso deseje conectá-las via Open Finance.</p>` : ''}
          </div>
          <button type="button" id="fiflowOfDirectHubBtn" class="shrink-0 rounded-lg bg-success-300 px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-success-400">
            Conectar via MeuPluggy
          </button>
        `;
        document.getElementById('fiflowOfDirectHubBtn')?.addEventListener('click', () => {
          closeOpenFinanceModal();
          openPluggyConnectWidget({ connectorId: 200, connectorName: preselectBankName || null, capabilities: caps });
        });
      }

      const connectors = data.connectors || [];
      const renderList = (query = '') => {
        const q = query.trim().toLowerCase();
        const filtered = connectors.filter((c) => !q || String(c.name || '').toLowerCase().includes(q));
        const displayList = q ? filtered : filtered.slice(0, 60);

        if (displayList.length === 0) {
          listEl.innerHTML = `<div class="col-span-full py-10 text-center text-sm text-bgray-500">Nenhuma instituição encontrada para "${escapeHtml(query)}".</div>`;
          return;
        }
        listEl.innerHTML = displayList
          .map((c) => {
            const conflicts = findConflictingManualAccounts(state.store, { connectorId: c.id, bankName: c.name });
            const hasManualConflict = conflicts.length > 0;
            const btnHtml = hasManualConflict
              ? `<button type="button" data-blocked-manual-bank="${escapeHtml(c.name)}" class="ml-3 shrink-0 rounded-lg border border-amber-400/80 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-700 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-300">
                   Bloqueado (Conta Manual)
                 </button>`
              : `<button type="button" data-connector-id="${c.id}" class="ml-3 shrink-0 rounded-lg bg-success-300 px-4 py-2 text-xs font-semibold text-white transition hover:bg-success-400 shadow-sm">
                   Conectar
                 </button>`;
            return `
          <div class="flex items-center justify-between rounded-xl border border-bgray-200 bg-white p-3.5 shadow-sm transition hover:border-success-300 dark:border-darkblack-400 dark:bg-darkblack-600">
            <div class="flex items-center space-x-3 min-w-0 flex-1">
              <img src="${escapeHtml(c.imageUrl || './icons/icon-192.png')}" alt="${escapeHtml(c.name)}" class="h-10 w-10 shrink-0 rounded-lg object-contain bg-white p-1 border border-bgray-100 dark:border-darkblack-400" onerror="this.src='./icons/icon-192.png'" />
              <div class="min-w-0 flex-1">
                <p class="truncate text-sm font-bold text-bgray-900 dark:text-white">${escapeHtml(c.name)}</p>
                <p class="truncate text-xs ${hasManualConflict ? 'text-amber-600 dark:text-amber-400 font-medium' : 'text-bgray-500 dark:text-bgray-50'}">
                  ${hasManualConflict ? 'Exclua a conta manual para conectar' : (c.isOpenFinance ? 'Open Finance Regulado' : 'Conector Pluggy')}
                </p>
              </div>
            </div>
            ${btnHtml}
          </div>`;
          })
          .join('');

        listEl.querySelectorAll('button[data-blocked-manual-bank]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const bName = btn.getAttribute('data-blocked-manual-bank') || 'esta instituição';
            showToast(
              `Já existe uma conta manual cadastrada para ${bName}. Exclua a conta manual antes de conectar via Open Finance para não duplicar transações.`,
              'error'
            );
          });
        });

        listEl.querySelectorAll('button[data-connector-id]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const c = connectors.find((x) => String(x.id) === btn.getAttribute('data-connector-id'));
            if (!c) return;
            if (caps.widgetOnly) {
              closeOpenFinanceModal();
              showToast(`Abrindo conexão segura Pluggy para ${c.name}...`, 'info');
              openPluggyConnectWidget({ connectorId: c.id, connectorName: c.name, capabilities: caps });
              return;
            }
            startConnectorFlow(c, caps);
          });
        });
      };

      renderList(preselectBankName);
      searchEl.oninput = () => renderList(searchEl.value);
    } catch (err) {
      listEl.innerHTML = `<div class="col-span-full py-8 text-center text-sm text-error-300">${escapeHtml(err.message)}</div>`;
    }
  }

  async function startConnectorFlow(connector, capabilities = null) {
    const listEl = document.getElementById('fiflowOfConnectorsList');
    const stepEl = document.getElementById('fiflowOfStepForm');
    listEl.classList.add('hidden');
    stepEl.classList.remove('hidden');

    const creds = Array.isArray(connector.credentials) ? connector.credentials : [];
    const fieldsHtml = creds
      .map(
        (cred) => `
      <div>
        <label class="mb-1 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">${escapeHtml(cred.label || cred.name)}</label>
        <input type="${cred.type === 'password' ? 'password' : 'text'}" name="${escapeHtml(cred.name)}"
          placeholder="${escapeHtml(cred.placeholder || cred.label || cred.name)}"
          class="h-10 w-full rounded-lg border border-bgray-300 px-3 text-sm dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" required />
      </div>`
      )
      .join('');

    stepEl.innerHTML = `
      <div class="flex items-center justify-between">
        <div class="flex items-center space-x-3">
          <img src="${escapeHtml(connector.imageUrl || './icons/icon-192.png')}" class="h-10 w-10 rounded-lg bg-white p-1" />
          <div>
            <h4 class="text-base font-bold text-bgray-900 dark:text-white">${escapeHtml(connector.name)}</h4>
            <p class="text-xs text-bgray-500">Autorize o compartilhamento de dados com segurança</p>
          </div>
        </div>
        <button type="button" id="fiflowOfBackBtn" class="text-xs font-semibold text-bgray-600 underline dark:text-bgray-50">Voltar</button>
      </div>
      <form id="fiflowOfInitForm" class="space-y-3">
        ${fieldsHtml || '<p class="text-xs text-bgray-600 dark:text-bgray-50">Clique abaixo para iniciar o redirecionamento seguro ao banco.</p>'}
        <button type="submit" class="w-full rounded-lg bg-success-300 py-3 text-sm font-bold text-white hover:bg-success-400">
          Autorizar Conexão em ${escapeHtml(connector.name)}
        </button>
      </form>
      <div id="fiflowOfProgress" class="hidden text-center text-sm font-medium text-bgray-700 dark:text-bgray-50"></div>
    `;

    document.getElementById('fiflowOfBackBtn').onclick = () => {
      stepEl.classList.add('hidden');
      listEl.classList.remove('hidden');
    };

    document.getElementById('fiflowOfInitForm').onsubmit = async (e) => {
      e.preventDefault();
      const formData = new FormData(e.target);
      const parameters = {};
      for (const [k, v] of formData.entries()) parameters[k] = v;

      const prog = document.getElementById('fiflowOfProgress');
      prog.classList.remove('hidden');
      prog.textContent = 'Criando solicitação Open Finance na Pluggy...';

      try {
        const res = await fetch(apiUrl('/api/pluggy/custom-connect'), {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            action: 'create',
            connectorId: connector.id,
            connectorName: connector.name || null,
            parameters,
            oauthRedirectUri: `${window.location.origin}/oauth-complete.html`
          })
        });
        const data = await res.json().catch(() => ({}));
        const msg = String(data.error || '');
        // Assinatura Pluggy sem permissão de criação direta via API -> usa o Connect Widget oficial
        if (data.requiresConnectWidget || (!res.ok && /connect widget|free subscription|widget only/i.test(msg))) {
          prog.textContent = 'Abrindo conexão segura Pluggy...';
          closeOpenFinanceModal();
          await openPluggyConnectWidget({ connectorId: connector.id, connectorName: connector.name, capabilities, progEl: prog });
          return;
        }
        if (!res.ok) {
          throw new Error(msg || 'Falha ao iniciar conexão');
        }

        const oauthUrl = data.oauthUrl || data.item?.parameter?.data;
        if (oauthUrl && String(oauthUrl).startsWith('http')) {
          prog.innerHTML = `Abrindo página do banco para autorização... <a href="${escapeHtml(oauthUrl)}" target="_blank" class="text-success-300 underline">Abrir novamente</a>`;
          window.open(oauthUrl, 'fiflow_oauth', 'width=520,height=720');
        } else {
          prog.textContent = 'Sincronizando contas e transações no Supabase...';
        }

        // Polling de status
        const itemId = data.itemId || data.item?.id;
        if (itemId) {
          await pollOpenFinanceItem(itemId, prog, connector.name);
        }
      } catch (err) {
        prog.textContent = `Erro: ${err.message}`;
      }
    };
  }

  const PLUGGY_CONNECT_SDK = 'https://cdn.pluggy.ai/pluggy-connect/v2.8.2/pluggy-connect.js';
  let pluggySdkPromise = null;

  function loadPluggyConnectSdk() {
    if (global.PluggyConnect) return Promise.resolve(global.PluggyConnect);
    if (pluggySdkPromise) return pluggySdkPromise;
    pluggySdkPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = PLUGGY_CONNECT_SDK;
      script.async = true;
      script.onload = () => (global.PluggyConnect ? resolve(global.PluggyConnect) : reject(new Error('Pluggy Connect indisponível.')));
      script.onerror = () => {
        pluggySdkPromise = null;
        reject(new Error('Não foi possível carregar o conector Pluggy. Verifique sua conexão.'));
      };
      document.head.appendChild(script);
    });
    return pluggySdkPromise;
  }

  async function openPluggyConnectWidget({ connectorId = null, connectorName = null, updateItemId = null, capabilities = null, progEl = null } = {}) {
    try {
      const tokenRes = await fetch(apiUrl('/api/pluggy/connect-token'), {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' })
      });
      const tokenData = await tokenRes.json().catch(() => ({}));
      if (!tokenRes.ok || !tokenData.connectToken) {
        if (tokenRes.status === 403 && global.PlanGuard && (tokenData.allowance || String(tokenData.code || '').startsWith('OPEN_FINANCE'))) {
          global.PlanGuard.openUpgradeModal(tokenData.allowance || tokenData);
          return;
        }
        throw new Error(tokenData.error || 'Não foi possível gerar o acesso seguro ao Open Finance.');
      }

      const PluggyConnect = await loadPluggyConnectSdk();
      const options = {
        connectToken: tokenData.connectToken,
        includeSandbox: false,
        onSuccess: async (payload) => {
          const itemId = payload?.item?.id;
          if (!itemId) return;
          try {
            showToast('Sincronizando contas e lançamentos do banco...', 'info');
            const syncRes = await fetch(apiUrl('/api/pluggy/item-connected'), {
              method: 'POST',
              headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
              body: JSON.stringify({
                itemId,
                preferredBank: connectorName || null
              })
            });
            const syncData = await syncRes.json().catch(() => ({}));
            if (!syncRes.ok) {
              if (syncRes.status === 403 && global.PlanGuard && (syncData.allowance || String(syncData.code || '').startsWith('OPEN_FINANCE'))) {
                global.PlanGuard.openUpgradeModal(syncData.allowance || syncData);
                return;
              }
              throw new Error(syncData.error || 'Falha ao registrar conexão bancária.');
            }
            clearStoredCache();
            await bootHydration(true);
            showToast(`${syncData.bankName || connectorName || 'Instituição'} conectada e sincronizada com sucesso!`, 'success');
          } catch (err) {
            showToast(`Banco conectado, mas a sincronização falhou: ${err.message}`, 'error');
          }
        },
        onError: (err) => {
          const msg = err?.message || err?.data?.message || 'Falha na conexão com a instituição.';
          showToast(`Open Finance: ${msg}`, 'error');
        }
      };

      const numId = Number(connectorId);
      const allowedIds = Array.isArray(capabilities?.allowedWidgetConnectorIds) ? capabilities.allowedWidgetConnectorIds : [];
      if (numId && numId !== 200 && allowedIds.includes(numId)) {
        options.selectedConnectorId = numId;
      }
      if (updateItemId) options.updateItem = updateItemId;

      new PluggyConnect(options).init();
      if (progEl) progEl.textContent = 'Conclua a autorização na janela da Pluggy.';
    } catch (err) {
      if (progEl) progEl.textContent = `Erro: ${err.message}`;
      showToast(err.message, 'error');
    }
  }

  global.FiFlowOpenPluggyConnect = openPluggyConnectWidget;

  async function pollOpenFinanceItem(itemId, progEl, connectorName = null) {
    for (let i = 0; i < 72; i++) {
      await new Promise((r) => setTimeout(r, 2500));
      const res = await fetch(apiUrl(`/api/pluggy/custom-connect?op=status&itemId=${encodeURIComponent(itemId)}`), {
        headers: getAuthHeaders()
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401) {
          progEl.textContent = data.error || 'Sessão expirada. Faça login novamente.';
          return;
        }
        continue;
      }
      const st = data.status;
      progEl.textContent = `Status Open Finance: ${st || 'PROCESSANDO'}...`;
      if (st !== 'WAITING_USER_INPUT') {
        document.getElementById('fiflowOfMfaForm')?.remove();
      }
      if (st === 'WAITING_USER_INPUT' && data.mfaParameter) {
        const existingMfa = document.getElementById('fiflowOfMfaForm');
        if (!existingMfa && progEl?.parentElement) {
          const mfaWrap = document.createElement('form');
          mfaWrap.id = 'fiflowOfMfaForm';
          mfaWrap.className = 'mt-3 space-y-2.5 text-left rounded-xl border border-bgray-200 bg-white p-3.5 dark:border-darkblack-400 dark:bg-darkblack-600';
          const paramName = data.mfaParameter.name || 'token';
          const paramLabel = data.mfaParameter.label || 'Código de verificação';
          const paramInstructions = data.mfaParameter.instructions || 'Informe o código solicitado pela sua instituição.';
          mfaWrap.innerHTML = `
            <p class="text-xs font-semibold text-bgray-700 dark:text-bgray-50">${escapeHtml(paramInstructions)}</p>
            <label class="block text-xs font-semibold text-bgray-700 dark:text-bgray-50">${escapeHtml(paramLabel)}</label>
            <div class="flex gap-2">
              <input type="${data.mfaParameter.type === 'password' ? 'password' : 'text'}" name="mfaCode" required
                placeholder="Digite o código"
                class="h-10 w-full rounded-lg border border-bgray-300 px-3 text-sm dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" />
              <button type="submit" class="shrink-0 rounded-lg bg-success-300 px-4 py-2 text-xs font-bold text-white hover:bg-success-400">
                Enviar
              </button>
            </div>
          `;
          progEl.insertAdjacentElement('afterend', mfaWrap);
          mfaWrap.onsubmit = async (ev) => {
            ev.preventDefault();
            const code = String(mfaWrap.querySelector('input[name="mfaCode"]')?.value || '').trim();
            if (!code) return;
            const submitBtn = mfaWrap.querySelector('button[type="submit"]');
            if (submitBtn) submitBtn.disabled = true;
            progEl.textContent = 'Enviando código de verificação ao banco...';
            try {
              const mfaRes = await fetch(apiUrl('/api/pluggy/custom-connect'), {
                method: 'POST',
                headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
                body: JSON.stringify({
                  action: 'mfa',
                  itemId,
                  parameters: { [paramName]: code }
                })
              });
              const mfaData = await mfaRes.json().catch(() => ({}));
              if (!mfaRes.ok) {
                throw new Error(mfaData.error || 'Não foi possível enviar o código.');
              }
              mfaWrap.remove();
              progEl.textContent = 'Código enviado! Aguardando confirmação do banco...';
            } catch (err) {
              if (submitBtn) submitBtn.disabled = false;
              progEl.textContent = `Erro ao enviar código: ${err.message}`;
            }
          };
        }
        continue;
      }
      if (st === 'UPDATED') {
        document.getElementById('fiflowOfMfaForm')?.remove();
        const connRes = await fetch(apiUrl('/api/pluggy/item-connected'), {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ itemId, preferredBank: connectorName || null })
        });
        const connData = await connRes.json().catch(() => ({}));
        if (!connRes.ok) {
          if (connRes.status === 403 && connData.allowance && global.PlanGuard) {
            closeOpenFinanceModal();
            global.PlanGuard.openUpgradeModal(connData.allowance);
            return;
          }
          progEl.textContent = `Erro ao sincronizar conta: ${connData.error || 'Tente novamente.'}`;
          showToast(connData.error || 'Falha ao salvar conexão bancária.', 'error');
          return;
        }
        closeOpenFinanceModal();
        clearStoredCache();
        await bootHydration(true);
        showToast(`${connData.bankName || connectorName || 'Banco'} conectado e sincronizado com sucesso!`, 'success');
        return;
      }
      if (st === 'LOGIN_ERROR' || st === 'OUTDATED' || st === 'ERROR') {
        document.getElementById('fiflowOfMfaForm')?.remove();
        progEl.textContent = data.errorMessage
          ? `Conexão não concluída: ${data.errorMessage}`
          : `Conexão não concluída (${st}). Verifique os dados e tente novamente.`;
        return;
      }
    }
  }

  async function syncAllConnections() {
    showToast('Sincronizando contas e transações via Pluggy...', 'info');
    try {
      const res = await fetch(apiUrl('/api/pluggy/sync'), {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ triggerPluggyRefresh: true, incremental: true, fastPersist: true })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao sincronizar');
      try {
        localStorage.setItem('fiflow_last_auto_of_sync_at', String(Date.now()));
      } catch { }
      if (data.store && typeof data.store === 'object') {
        state.store = withPreservedConnections(data.store, state.store);
        writeStoredCache(state.store);
        state.analytics = computeAnalytics(state.store);
        renderAllPageComponents(state.store, state.analytics);
      } else {
        clearStoredCache();
        await bootHydration(true);
      }
      const newCount = Number(data.newTransactionsCount) || 0;
      const secs = data.durationMs ? ` em ${(Number(data.durationMs) / 1000).toFixed(1)}s` : '';
      const msg = newCount > 0
        ? `Open Finance atualizado (${newCount} ${newCount === 1 ? 'nova transação' : 'novas transações'}${secs})!`
        : (data.message || `Open Finance atualizado${secs}!`);
      showToast(msg);
      // Dispara automaticamente o Raio-X de Vazamentos pós-sincronização
      setTimeout(() => {
        openLeakRadarModal(state.store, state.analytics);
      }, 450);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  // Ação direta por item (P0): sincroniza SOMENTE o item da conexão —
  // /api/pluggy/sync aceita itemId e valida a posse antes de sincronizar.
  async function syncConnectionItem(itemId, bankName) {
    if (!itemId) return;
    showToast(`Sincronizando ${bankName || 'instituição'}...`, 'info');
    try {
      const res = await fetch(apiUrl('/api/pluggy/sync'), {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ itemId, triggerPluggyRefresh: true, incremental: true, fastPersist: true })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Erro ao sincronizar');
      try {
        localStorage.setItem('fiflow_last_auto_of_sync_at', String(Date.now()));
      } catch { }
      if (data.store && typeof data.store === 'object') {
        state.store = withPreservedConnections(data.store, state.store);
        writeStoredCache(state.store);
        state.analytics = computeAnalytics(state.store);
        renderAllPageComponents(state.store, state.analytics);
      } else {
        clearStoredCache();
        await bootHydration(true);
      }
      const newCount = Number(data.newTransactionsCount) || 0;
      showToast(newCount > 0
        ? `${bankName || 'Instituição'} atualizada (${newCount} ${newCount === 1 ? 'nova transação' : 'novas transações'})!`
        : (data.message || `${bankName || 'Instituição'} atualizada!`));
    } catch (err) {
      showToast(err.message || 'Erro ao sincronizar', 'error');
    }
  }

  // Ação direta por item (P0): reconecta o item no banco abrindo o widget
  // Pluggy em modo de atualização (updateItem) — mesmo item, sem duplicar.
  function reconnectConnectionItem(itemId, bankName) {
    if (!itemId) return;
    openPluggyConnectWidget({ updateItemId: itemId, connectorName: bankName || null });
  }

  async function disconnectConnection(itemId, bankName) {
    if (!itemId) return;
    const okDisconnect = await confirmActionDialog({
      title: 'Revogar consentimento e desconectar?',
      message: `A conexão Open Finance com ${bankName || 'esta instituição'} será encerrada e ela some na hora das suas contas, saldos e análises. O histórico já sincronizado fica guardado por 30 dias, sem entrar em nenhum cálculo: se você reconectar esta conta nesse prazo, tudo volta; depois de 30 dias sem reconectar, os dados dela são apagados de vez.`,
      confirmLabel: 'Revogar e desconectar'
    });
    if (!okDisconnect) return;
    showToast(`Desconectando ${bankName || 'instituição'}...`, 'info');
    try {
      const res = await fetch(apiUrl('/api/pluggy/disconnect'), {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ itemId })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Erro ao desconectar');
      clearStoredCache();
      await bootHydration(true);
      showToast(`${bankName || 'Banco'} desconectado com sucesso.`);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function exportTransactionsCSV(analytics) {
    const header = ['Data', 'Descrição', 'Categoria', 'Banco', 'Conta', 'Tipo Operação', 'Valor (R$)', 'Origem'];
    const rows = analytics.transactions.map((t) => [
      formatDateBR(t.dateStr),
      `"${String(t.description || '').replace(/"/g, '""')}"`,
      `"${String(t.cat || 'Outros').replace(/"/g, '""')}"`,
      `"${String(t.bankName || '').replace(/"/g, '""')}"`,
      `"${String(t.accountName || '').replace(/"/g, '""')}"`,
      t.operationType || 'Conta',
      t.signedDisplayAmount.toFixed(2).replace('.', ','),
      t.openFinance ? 'Open Finance' : 'Manual'
    ]);
    const csv = '\uFEFF' + [header.join(';'), ...rows.map((r) => r.join(';'))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fiflow-extrato-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`Exportação concluída com ${analytics.transactions.length} movimentações!`);
  }

  // Hidrata integrations.html (Open Finance + Instituições Conectadas e Manuais via FiFlowSelectors)
  function hydrateIntegrationsPage(store, analytics) {
    if (currentPageName() !== 'integrations.html') return;

    const selectors = global.FiFlowSelectors;
    const selectorModel = analytics.model || store;
    const counts = selectors ? selectors.getContagemInstituicoes(selectorModel) : {
      conectadasOpenFinance: (analytics.connections || []).length,
      manuais: 0,
      contasConectadas: 0,
      contasManuais: 0,
      lancamentosEfetivados: (analytics.transactions || []).filter((t) => t.status !== 'previsto').length,
      lancamentosPrevistos: (analytics.transactions || []).filter((t) => t.status === 'previsto').length,
      totalLancamentos: (analytics.transactions || []).length
    };
    const institutions = selectors ? selectors.selectOpenFinanceInstitutions(selectorModel) : [];

    // Atualiza contadores do banner sem "(Produção)"
    const connBadge = document.getElementById('fiflow-conn-count-badge');
    if (connBadge) {
      const bankTxt = counts.conectadasOpenFinance === 1 ? 'banco conectado' : 'bancos conectados';
      connBadge.textContent = counts.manuais > 0
        ? `${counts.conectadasOpenFinance} ${bankTxt} • ${counts.manuais} manual`
        : `${counts.conectadasOpenFinance} ${bankTxt}`;
    }
    const accBadge = document.getElementById('fiflow-acc-count-badge');
    if (accBadge) {
      accBadge.textContent = `${counts.contasConectadas} contas conectadas • ${counts.contasManuais} manuais • ${lancamentosCountLabel(counts)}`;
    }
    const statusText = document.getElementById('fiflow-of-status-text');
    if (statusText) {
      statusText.textContent = counts.conectadasOpenFinance > 0
        ? 'Conectado via Open Finance Brasil'
        : 'Aguardando conexão Open Finance';
    }

    // Botões do banner
    const syncAllBtn = document.getElementById('fiflowSyncAllBtn');
    if (syncAllBtn) {
      syncAllBtn.onclick = syncAllConnections;
    }
    const leakBtn = document.getElementById('fiflowLeakRadarBtn');
    if (leakBtn) {
      leakBtn.onclick = () => openLeakRadarModal(state.store, state.analytics);
    }
    const openModalBtn = document.getElementById('fiflowOpenModalAllBtn');
    if (openModalBtn) {
      openModalBtn.onclick = () => openAddBankModal('');
    }

    function readStatementFileText(file) {
      return file.arrayBuffer().then((buf) => {
        const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(buf);
        if (!utf8.includes('\uFFFD')) return utf8;
        try {
          return new TextDecoder('windows-1252').decode(buf);
        } catch {
          return utf8;
        }
      });
    }

    function ensureOfxImportModal() {
      let modal = document.getElementById('fiflowOfxImportModal');
      if (modal) return modal;

      modal = document.createElement('div');
      modal.id = 'fiflowOfxImportModal';
      modal.className = 'fixed inset-0 z-50 hidden items-center justify-center overflow-y-auto bg-black/60 p-4 transition-all duration-300 backdrop-blur-sm';
      modal.innerHTML = `
        <div class="relative w-full max-w-4xl my-auto rounded-2xl bg-white p-6 shadow-2xl dark:bg-darkblack-600 border border-bgray-200 dark:border-darkblack-400 flex flex-col" style="max-width: 780px; max-height: 92vh;">
          <div class="mb-4 flex items-center justify-between border-b border-bgray-200 pb-4 dark:border-darkblack-400 shrink-0">
            <div>
              <h3 class="text-xl font-bold text-bgray-900 dark:text-white">Importar Extrato Bancário (OFX / CSV)</h3>
              <p id="fiflowOfxModalSubtitle" class="text-xs text-bgray-500 dark:text-bgray-50 mt-0.5">Selecione a conta ou cartão de destino para gravar os lançamentos no banco de dados com categorização automática</p>
            </div>
            <button type="button" id="fiflowOfxModalClose" class="flex h-9 w-9 items-center justify-center rounded-xl bg-bgray-100 text-bgray-700 hover:bg-bgray-200 dark:bg-darkblack-500 dark:text-white transition" aria-label="Fechar importação">
              <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
            </button>
          </div>

          <div class="space-y-4 overflow-y-auto pr-1 flex-1">
            <div>
              <label for="fiflowOfxAccountSelect" class="mb-1.5 block text-xs font-bold text-bgray-700 dark:text-bgray-50">Conta ou Cartão de Destino</label>
              <select id="fiflowOfxAccountSelect" style="padding-right: 28px;"
                class="h-11 w-full rounded-xl border border-bgray-300 bg-bgray-50 px-3.5 text-sm font-semibold text-bgray-900 focus:border-success-300 focus:bg-white focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white"></select>
            </div>

            <div id="fiflowOfxNewAccountWrap" class="hidden grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-bgray-200 bg-bgray-50 p-3.5 dark:border-darkblack-400 dark:bg-darkblack-500">
              <div>
                <label for="fiflowOfxNewBank" class="mb-1 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Banco / Instituição</label>
                <input type="text" id="fiflowOfxNewBank" placeholder="Ex: Banco Inter, Nubank..."
                  class="h-10 w-full rounded-lg border border-bgray-300 bg-white px-3 text-sm text-bgray-900 dark:border-darkblack-400 dark:bg-darkblack-600 dark:text-white" />
              </div>
              <div>
                <label for="fiflowOfxNewName" class="mb-1 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Nome da Conta / Cartão</label>
                <input type="text" id="fiflowOfxNewName" placeholder="Ex: Conta Corrente, Fatura..."
                  class="h-10 w-full rounded-lg border border-bgray-300 bg-white px-3 text-sm text-bgray-900 dark:border-darkblack-400 dark:bg-darkblack-600 dark:text-white" />
              </div>
              <div>
                <label for="fiflowOfxNewType" class="mb-1 block text-xs font-semibold text-bgray-700 dark:text-bgray-50">Tipo</label>
                <select id="fiflowOfxNewType"
                  class="h-10 w-full rounded-lg border border-bgray-300 bg-white px-3 text-sm text-bgray-900 dark:border-darkblack-400 dark:bg-darkblack-600 dark:text-white">
                  <option value="checking">Conta Corrente</option>
                  <option value="credit">Cartão de Crédito</option>
                  <option value="savings">Poupança</option>
                </select>
              </div>
            </div>

            <div class="rounded-xl border border-bgray-200 bg-bgray-50 p-4 dark:border-darkblack-400 dark:bg-darkblack-500">
              <label for="fiflowOfxFileInput" class="mb-1.5 block text-xs font-bold text-bgray-700 dark:text-bgray-50">Arquivo do Extrato (.OFX ou .CSV)</label>
              <input type="file" id="fiflowOfxFileInput" accept=".ofx,.csv"
                class="block w-full text-sm text-bgray-700 dark:text-bgray-50" />
              <label class="mt-3 inline-flex items-center gap-2 text-xs font-medium text-bgray-600 dark:text-bgray-50 cursor-pointer">
                <input type="checkbox" id="fiflowOfxInvertSigns" class="h-4 w-4 rounded border-bgray-300 text-success-300" />
                <span>Inverter sinais (use se compras e entradas aparecerem invertidas na pré-visualização abaixo)</span>
              </label>
            </div>

            <div id="fiflowOfxPreviewStatus" class="hidden rounded-xl border border-bgray-200 bg-white p-3.5 text-sm dark:border-darkblack-400 dark:bg-darkblack-500"></div>
            <div id="fiflowOfxPreviewBox" class="hidden space-y-3"></div>
          </div>

          <div class="mt-5 flex items-center justify-end gap-3 border-t border-bgray-200 pt-4 dark:border-darkblack-400 shrink-0">
            <button type="button" id="fiflowOfxCancelBtn"
              class="rounded-lg border border-bgray-300 px-4 py-2.5 text-sm font-semibold text-bgray-700 hover:bg-bgray-50 dark:border-darkblack-400 dark:text-white dark:hover:bg-darkblack-500 transition">
              Cancelar
            </button>
            <button type="button" id="fiflowOfxConfirmImportBtn" disabled
              class="rounded-lg bg-success-300 px-5 py-2.5 text-sm font-bold text-white hover:bg-success-400 shadow-sm transition opacity-50">
              Confirmar e Salvar no Banco de Dados
            </button>
          </div>
        </div>
      `;
      document.body.appendChild(modal);

      const closeOfxModal = () => {
        modal.classList.add('hidden');
        modal.classList.remove('flex');
      };
      document.getElementById('fiflowOfxModalClose')?.addEventListener('click', closeOfxModal);
      document.getElementById('fiflowOfxCancelBtn')?.addEventListener('click', closeOfxModal);
      modal.addEventListener('click', (e) => {
        if (e.target === modal) closeOfxModal();
      });

      return modal;
    }

    function openOfxImportModal({ institutionName = '', linkedAccountIds = [] } = {}) {
      const modal = ensureOfxImportModal();
      modal.classList.remove('hidden');
      modal.classList.add('flex');

      const subtitleEl = document.getElementById('fiflowOfxModalSubtitle');
      const selectEl = document.getElementById('fiflowOfxAccountSelect');
      const newWrapEl = document.getElementById('fiflowOfxNewAccountWrap');
      const newBankEl = document.getElementById('fiflowOfxNewBank');
      const newNameEl = document.getElementById('fiflowOfxNewName');
      const newTypeEl = document.getElementById('fiflowOfxNewType');
      const fileEl = document.getElementById('fiflowOfxFileInput');
      const invertEl = document.getElementById('fiflowOfxInvertSigns');
      const statusEl = document.getElementById('fiflowOfxPreviewStatus');
      const previewBox = document.getElementById('fiflowOfxPreviewBox');
      const confirmBtn = document.getElementById('fiflowOfxConfirmImportBtn');

      const linkedSet = new Set((linkedAccountIds || []).map((id) => String(id)));
      const rawAccounts = Array.isArray(state.store?.accounts)
        ? state.store.accounts.filter((a) => a && !a.isDemo && !a.openFinance && !a.itemId && a.origem !== 'open_finance')
        : [];
      const instLower = String(institutionName || '').trim().toLowerCase();

      const matchesInstitution = (acc) => {
        if (linkedSet.has(String(acc.id))) return true;
        if (!instLower) return false;
        const b = String(acc.bank || acc.institution || '').toLowerCase();
        const n = String(acc.name || acc.nome || '').toLowerCase();
        return (b && (b.includes(instLower) || instLower.includes(b))) || n.includes(instLower);
      };

      const prioritized = [
        ...rawAccounts.filter(matchesInstitution),
        ...rawAccounts.filter((a) => !matchesInstitution(a))
      ];

      const typeLabel = (t) => (t === 'credit' ? 'Cartão de Crédito' : t === 'savings' ? 'Poupança' : 'Conta Corrente');
      if (selectEl) {
        selectEl.innerHTML =
          prioritized
            .map((a) => {
              const bank = a.bank || a.institution || 'Instituição';
              const name = a.name || a.nome || 'Conta';
              return `<option value="${escapeHtml(a.id)}">${escapeHtml(bank)} — ${escapeHtml(name)} (${typeLabel(a.type)})</option>`;
            })
            .join('') +
          `<option value="__new__">+ Criar nova conta manual...</option>`;

        if (prioritized.length > 0) {
          selectEl.value = String(prioritized[0].id);
        } else {
          selectEl.value = '__new__';
        }
      }

      if (subtitleEl) {
        subtitleEl.textContent = institutionName
          ? `Vinculado a ${institutionName} • Os lançamentos serão gravados diretamente na conta selecionada no banco de dados`
          : 'Selecione a conta ou cartão de destino para gravar os lançamentos no banco de dados com categorização automática';
      }

      let currentFileName = '';
      let currentFileContent = '';
      let currentAllowance = null;
      let currentPreview = null;

      if (fileEl) fileEl.value = '';
      if (invertEl) invertEl.checked = false;
      if (newBankEl) newBankEl.value = institutionName || '';
      if (newNameEl) newNameEl.value = '';
      if (newTypeEl) newTypeEl.value = 'checking';
      if (statusEl) {
        statusEl.classList.add('hidden');
        statusEl.innerHTML = '';
      }
      if (previewBox) {
        previewBox.classList.add('hidden');
        previewBox.innerHTML = '';
      }
      if (confirmBtn) {
        confirmBtn.disabled = true;
        confirmBtn.textContent = 'Confirmar e Salvar no Banco de Dados';
      }

      const syncNewAccountVisibility = () => {
        if (!newWrapEl || !selectEl) return;
        const isNew = selectEl.value === '__new__';
        newWrapEl.classList.toggle('hidden', !isNew);
      };
      syncNewAccountVisibility();

      const buildPayload = (action) => ({
        action,
        fileName: currentFileName,
        content: currentFileContent,
        accountId: selectEl?.value || '',
        newAccount:
          selectEl?.value === '__new__'
            ? {
                bank: newBankEl?.value?.trim() || '',
                name: newNameEl?.value?.trim() || '',
                type: newTypeEl?.value || 'checking'
              }
            : null,
        invertSigns: Boolean(invertEl?.checked)
      });

      const runPreview = async () => {
        syncNewAccountVisibility();
        if (!currentFileContent) return;
        if (selectEl?.value === '__new__' && (!newBankEl?.value?.trim() || !newNameEl?.value?.trim())) {
          if (statusEl) {
            statusEl.classList.remove('hidden');
            statusEl.innerHTML = `<p class="text-xs font-semibold text-amber-600">Informe o Banco e o Nome da nova conta manual para gerar a pré-visualização.</p>`;
          }
          if (confirmBtn) confirmBtn.disabled = true;
          return;
        }

        if (statusEl) {
          statusEl.classList.remove('hidden');
          statusEl.innerHTML = `<p class="text-xs font-semibold text-bgray-600 dark:text-bgray-50">Analisando arquivo, categorizando e verificando duplicidades...</p>`;
        }
        if (previewBox) previewBox.classList.add('hidden');
        if (confirmBtn) confirmBtn.disabled = true;

        try {
          const res = await fetch(apiUrl('/api/store'), {
            method: 'POST',
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify(buildPayload('preview-import'))
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            throw new Error(data.error || 'Erro ao analisar extrato.');
          }

          const pv = data.preview || {};
          currentPreview = pv;
          currentAllowance = data.allowance || null;

          statusEl.classList.add('hidden');
          previewBox.classList.remove('hidden');

          const quotaAlertHtml =
            currentAllowance && !currentAllowance.allowed
              ? `<div class="rounded-xl border border-error-200 bg-error-50 p-3 text-xs text-error-300 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                   <span><strong>Limite do plano atingido:</strong> ${escapeHtml(currentAllowance.reason || 'Faça upgrade para importar este volume.')}</span>
                   <button type="button" id="fiflowOfxUpgradeBtn" class="shrink-0 rounded-lg bg-success-300 px-3 py-1.5 text-xs font-bold text-white hover:bg-success-400">Ver planos</button>
                 </div>`
              : '';

          const sampleRowsHtml = (pv.sample || []).slice(0, 8)
            .map(
              (tx) => `
              <tr class="border-b border-bgray-100 dark:border-darkblack-400">
                <td class="py-2 pr-2 text-xs text-bgray-600 dark:text-bgray-50" style="white-space: nowrap;">${formatDateBR(tx.date)}</td>
                <td class="py-2 px-2 text-xs font-medium text-bgray-900 dark:text-white">${escapeHtml(tx.description)}</td>
                <td class="py-2 px-2 text-xs text-bgray-600 dark:text-bgray-50">${escapeHtml(tx.cat)}</td>
                <td class="py-2 pl-2 text-right text-xs font-bold ${tx.isInflow ? 'text-success-300' : 'text-error-300'}" style="white-space: nowrap;">
                  ${tx.isInflow ? '+' : '-'}${formatBRL(Math.abs(tx.amount))}
                </td>
              </tr>`
            )
            .join('');

          previewBox.innerHTML = `
            ${quotaAlertHtml}
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div class="rounded-xl border border-bgray-200 bg-bgray-50 p-3 dark:border-darkblack-400 dark:bg-darkblack-500">
                <span class="text-[11px] text-bgray-500">Lidos no arquivo</span>
                <p class="text-base font-bold text-bgray-900 dark:text-white">${Number(pv.totalParsed || 0)}</p>
              </div>
              <div class="rounded-xl border border-success-200 bg-success-50 p-3 dark:bg-success-300/10">
                <span class="text-[11px] text-success-300 font-semibold">Novos a gravar</span>
                <p class="text-base font-bold text-success-300">${Number(pv.newCount || 0)}</p>
              </div>
              <div class="rounded-xl border border-bgray-200 bg-bgray-50 p-3 dark:border-darkblack-400 dark:bg-darkblack-500">
                <span class="text-[11px] text-bgray-500">Duplicados ignorados</span>
                <p class="text-base font-bold text-bgray-900 dark:text-white">${Number(pv.duplicateCount || 0)}</p>
              </div>
              <div class="rounded-xl border border-bgray-200 bg-bgray-50 p-3 dark:border-darkblack-400 dark:bg-darkblack-500">
                <span class="text-[11px] text-bgray-500">Entradas / Saídas</span>
                <p class="text-xs font-bold text-bgray-900 dark:text-white mt-0.5">+${formatBRL(pv.summary?.inflowsTotal || 0)}<br/><span class="text-error-300">-${formatBRL(pv.summary?.outflowsTotal || 0)}</span></p>
              </div>
            </div>
            ${
              pv.newCount > 0
                ? `<div class="rounded-xl border border-bgray-200 dark:border-darkblack-400 overflow-x-auto">
                     <table class="w-full text-left">
                       <thead class="bg-bgray-100 dark:bg-darkblack-500">
                         <tr>
                           <th class="py-2 px-2 text-xs font-bold text-bgray-700 dark:text-bgray-50">Data</th>
                           <th class="py-2 px-2 text-xs font-bold text-bgray-700 dark:text-bgray-50">Descrição</th>
                           <th class="py-2 px-2 text-xs font-bold text-bgray-700 dark:text-bgray-50">Categoria</th>
                           <th class="py-2 px-2 text-right text-xs font-bold text-bgray-700 dark:text-bgray-50">Valor</th>
                         </tr>
                       </thead>
                       <tbody>${sampleRowsHtml}</tbody>
                     </table>
                   </div>
                   ${pv.newCount > 8 ? `<p class="text-[11px] text-bgray-500">Exibindo os primeiros 8 de ${pv.newCount} novos lançamentos.</p>` : ''}`
                : `<p class="rounded-xl border border-bgray-200 bg-bgray-50 p-3.5 text-xs font-semibold text-bgray-700 dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-bgray-50">Todos os ${pv.totalParsed} lançamentos deste arquivo já existem na conta selecionada (nenhuma duplicata será criada).</p>`
            }
          `;

          document.getElementById('fiflowOfxUpgradeBtn')?.addEventListener('click', () => {
            if (global.PlanGuard && currentAllowance) {
              global.PlanGuard.openUpgradeModal(currentAllowance);
            }
          });

          if (confirmBtn) {
            const canSave = Number(pv.newCount || 0) > 0 && (!currentAllowance || currentAllowance.allowed);
            confirmBtn.disabled = !canSave;
            confirmBtn.classList.toggle('opacity-50', !canSave);
            confirmBtn.textContent = pv.newCount > 0
              ? `Confirmar e Salvar ${pv.newCount} ${pv.newCount === 1 ? 'Lançamento' : 'Lançamentos'}`
              : 'Nada Novo para Salvar';
          }
        } catch (err) {
          if (statusEl) {
            statusEl.classList.remove('hidden');
            statusEl.innerHTML = `<p class="text-xs font-semibold text-error-300">${escapeHtml(err.message || 'Falha ao ler arquivo.')}</p>`;
          }
          if (confirmBtn) {
            confirmBtn.disabled = true;
            confirmBtn.classList.add('opacity-50');
          }
        }
      };

      if (selectEl) selectEl.onchange = runPreview;
      if (invertEl) invertEl.onchange = runPreview;
      if (newBankEl) newBankEl.oninput = runPreview;
      if (newNameEl) newNameEl.oninput = runPreview;
      if (newTypeEl) newTypeEl.onchange = runPreview;

      if (fileEl) {
        fileEl.onchange = async () => {
          const f = fileEl.files?.[0];
          if (!f) return;
          currentFileName = f.name;
          currentFileContent = await readStatementFileText(f);
          await runPreview();
        };
      }

      if (confirmBtn) {
        confirmBtn.onclick = async () => {
          if (!currentFileContent || !currentPreview || currentPreview.newCount <= 0) return;
          confirmBtn.disabled = true;
          confirmBtn.textContent = 'Salvando no banco de dados...';
          try {
            const res = await fetch(apiUrl('/api/store'), {
              method: 'POST',
              headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
              body: JSON.stringify(buildPayload('import-statement'))
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
              if (res.status === 403 && (data.allowance || data.code) && global.PlanGuard) {
                global.PlanGuard.openUpgradeModal(data.allowance || data);
                return;
              }
              throw new Error(data.error || 'Erro ao gravar extrato no banco de dados.');
            }
            modal.classList.add('hidden');
            modal.classList.remove('flex');
            clearStoredCache();
            await bootHydration(true);
            const accLabel = data.account ? `${data.account.bank} — ${data.account.name}` : 'conta selecionada';
            showToast(
              `${Number(data.importedCount || 0)} lançamentos salvos em ${accLabel}${data.duplicateCount ? ` (${data.duplicateCount} duplicados ignorados)` : ''}.`,
              'success'
            );
          } catch (err) {
            showToast(err.message || 'Erro ao importar extrato.', 'error');
            confirmBtn.disabled = false;
            confirmBtn.textContent = `Confirmar e Salvar ${currentPreview?.newCount || ''} ${currentPreview?.newCount === 1 ? 'Lançamento' : 'Lançamentos'}`;
          }
        };
      }
    }

    // Renderiza grid de instituições (Open Finance verdadeiras + Manuais verdadeiras)
    const banksGrid = document.getElementById('fiflow-connected-banks-grid');
    if (banksGrid) {
      if (institutions.length === 0) {
        banksGrid.innerHTML = `
          <div class="col-span-full flex flex-col items-center justify-center rounded-2xl border border-dashed border-bgray-300 bg-white p-10 text-center dark:border-darkblack-400 dark:bg-darkblack-600">
            <div class="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-success-50 text-success-300 dark:bg-success-300/10">
              <svg class="h-8 w-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z"></path></svg>
            </div>
            <h4 class="text-lg font-bold text-bgray-900 dark:text-white">Nenhum banco conectado ainda</h4>
            <p class="mt-1 max-w-md text-sm text-bgray-500 dark:text-bgray-50">
              Conecte sua conta corrente, poupança ou cartões de crédito via Open Finance para sincronizar extratos, saldos e faturas automaticamente.
            </p>
            <button type="button" class="fiflow-empty-connect-btn mt-6 flex items-center gap-2 rounded-xl bg-success-300 px-6 py-3 text-sm font-bold text-white transition hover:bg-success-400 shadow-sm">
              <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 4v16m8-8H4"></path></svg>
              <span>+ Conectar Meu Primeiro Banco</span>
            </button>
          </div>
        `;
        banksGrid.querySelector('.fiflow-empty-connect-btn')?.addEventListener('click', () => openAddBankModal(''));
      } else {
        // Missão Malvo: contador de conexões do plano (X de N bancos).
        const connectedCount = institutions.filter((i) => !i.isManual).length;
        const planSnap = global.PlanGuard?.getSnapshot?.();
        const rawBankLimit = planSnap?.planConfig?.maxBankConnections;
        const bankLimit = rawBankLimit === null || rawBankLimit === undefined ? 'ilimitado' : rawBankLimit;
        const counterHtml = connectedCount > 0
          ? `<div class="col-span-full flex items-center justify-between rounded-2xl border border-bgray-200 bg-white px-5 py-3.5 shadow-sm dark:border-darkblack-400 dark:bg-darkblack-600">
               <span class="text-sm font-semibold text-bgray-700 dark:text-bgray-50">${connectedCount} de ${bankLimit} ${bankLimit === 1 ? 'banco conectado' : 'bancos conectados'} <span class="font-normal text-bgray-500 dark:text-bgray-50">(limite do plano atual)</span></span>
               <span class="text-xs font-semibold text-bgray-500 dark:text-bgray-50">Atualização automática 3x ao dia (7h, 13h e 20h)</span>
             </div>`
          : '';
        banksGrid.innerHTML = counterHtml + institutions.map((inst) => {
          const bankName = inst.bankName || 'Instituição';
          const initials = bankName.slice(0, 2).toUpperCase();
          const linkedAccs = inst.linkedAccounts || [];
          const cardColor = inst.primaryColor || (bankName.toLowerCase().includes('santander') ? '#EC0000' : bankName.toLowerCase().includes('picpay') ? '#11C76F' : '#FF7A00');
          const logoUrl = inst.logoUrl || '';

          const iconHtml = logoUrl
            ? `<img src="${escapeHtml(logoUrl)}" alt="${escapeHtml(bankName)}" class="h-12 w-12 rounded-xl object-contain bg-white p-1.5 shadow-sm border border-bgray-200 dark:border-darkblack-400" onerror="this.outerHTML='<div class=\'flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white shadow-sm\' style=\'background-color:${escapeHtml(cardColor)}\'>${escapeHtml(initials)}</div>'" />`
            : `<div class="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white shadow-sm" style="background-color: ${escapeHtml(cardColor)};">${escapeHtml(initials)}</div>`;

          const accDetailsHtml = linkedAccs.length > 0
            ? linkedAccs.map((a) => `
                <div class="flex items-center justify-between gap-2 text-xs py-1.5 border-b border-bgray-100 last:border-b-0 dark:border-darkblack-400">
                  <span class="text-bgray-600 dark:text-bgray-50 truncate max-w-[155px]">${escapeHtml(a.nome || a.name)}</span>
                  <div class="flex items-center gap-2 shrink-0">
                    ${!inst.isManual && a.itemStatus ? `<span class="inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold ${a.itemStatus.badgeClass}" title="Status do item na Pluggy${inst.pluggyStatus ? ` (${escapeHtml(inst.pluggyStatus)})` : ''}">${escapeHtml(a.itemStatus.label)}</span>` : ''}
                    ${!inst.isManual && a.semDatas ? `<span class="inline-flex items-center rounded-full bg-bgray-100 px-2 py-0.5 text-[10px] font-semibold text-bgray-600 dark:bg-darkblack-400 dark:text-bgray-50" title="O banco não informou datas de fechamento/vencimento deste cartão">Cartão sem datas</span>` : ''}
                    <strong class="${a.tipo === 'cartao' && a.faturaAberta > 0 ? 'text-error-300' : 'text-bgray-900 dark:text-white'}">${a.tipo === 'cartao' ? 'Fatura: ' + formatBRL(a.faturaAberta || 0) : formatBRL(a.saldo || 0)}</strong>
                    ${!inst.isManual && a.itemStatus && a.itemStatus.action === 'reconnect' && inst.itemId ? `
                      <button type="button" data-item-reconnect="${escapeHtml(inst.itemId)}"
                        class="fiflow-item-reconnect-btn inline-flex items-center gap-1 rounded-md border border-amber-300 px-2 py-0.5 text-[11px] font-semibold text-amber-700 transition hover:bg-amber-50 dark:border-amber-400/40 dark:text-amber-300 dark:hover:bg-amber-400/10"
                        title="Reconectar este item no banco (Pluggy em modo de atualização)">
                        Reconectar
                      </button>
                    ` : ''}
                    <!-- Missão Malvo: sem sincronização manual por item — atualização automática 3x ao dia (7h, 13h e 20h). -->
                    ${inst.isManual ? `
                      <button type="button" data-account-id="${escapeHtml(a.id)}"
                        class="fiflow-delete-manual-acc-btn inline-flex items-center gap-1 rounded-md border border-error-200 px-2 py-0.5 text-[11px] font-semibold text-error-300 transition hover:bg-error-50 dark:border-error-300/30 dark:hover:bg-error-500/10"
                        title="Excluir esta conta manual e todas as suas transações">
                        <svg class="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"></path></svg>
                        <span>Excluir</span>
                      </button>
                    ` : ''}
                  </div>
                </div>
              `).join('')
            : `<p class="text-xs text-bgray-500 dark:text-bgray-50">Sem contas vinculadas.</p>`;

          const badgeClass = inst.isManual
            ? 'bg-bgray-100 text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50'
            : (inst.hasError ? 'bg-error-50 text-error-300' : 'bg-success-50 text-success-300 dark:bg-success-300/10');

          const subtitleText = inst.isManual
            ? 'Conta manual • Sem conexão Open Finance'
            : 'Open Finance Brasil • Somente leitura';

          const metadataRowsHtml = inst.isManual
            ? `<div class="mt-2.5 space-y-1 text-xs text-bgray-500 dark:text-bgray-50">
                 <p>Origem: <strong class="text-bgray-900 dark:text-white">Controle manual</strong></p>
                 <p>Atualização: <strong class="text-bgray-900 dark:text-white">Via lançamento ou arquivo OFX/CSV</strong></p>
                 <p class="pt-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400">Trava anti-duplicidade: Open Finance indisponível para contas manuais.</p>
               </div>`
            : `<div class="mt-2.5 space-y-1 text-xs text-bgray-500 dark:text-bgray-50">
                 <p>Status: <strong class="text-bgray-900 dark:text-white">${escapeHtml(inst.missionStatus?.label || inst.statusLabel)}</strong></p>
                 <p>Última atualização: <strong class="text-bgray-900 dark:text-white">${escapeHtml(inst.lastSyncFormatted)}</strong></p>
                 <p>Próxima atualização automática: <strong class="text-bgray-900 dark:text-white">${escapeHtml(inst.missionStatus?.nextSyncLabel || global.FiFlowSelectors?.resolveNextOpenFinanceCycle?.()?.label || 'nos ciclos de 7h, 13h e 20h')}</strong></p>
                 <p>Validade do consentimento: <strong class="text-bgray-900 dark:text-white">${escapeHtml(inst.expiresFormatted)}</strong></p>
                 ${inst.lastError ? `<p class="text-error-300 font-semibold">Último erro: ${escapeHtml(inst.lastError)}</p>` : ''}
               </div>`;

          const actionsHtml = inst.isManual
            ? `<button type="button" class="fiflow-manual-ofx-btn flex-1 rounded-xl border border-bgray-300 px-3 py-2.5 text-xs font-semibold text-bgray-700 transition hover:bg-bgray-50 dark:border-darkblack-400 dark:text-white dark:hover:bg-darkblack-500">
                 Importar OFX ou CSV
               </button>
               <button type="button" class="fiflow-delete-manual-inst-btn rounded-xl border border-error-200 px-3.5 py-2.5 text-xs font-semibold text-error-300 transition hover:bg-error-50 dark:border-error-300/30 dark:hover:bg-error-500/10">
                 ${linkedAccs.length > 1 ? 'Excluir conta...' : 'Excluir conta'}
               </button>`
            : `<span class="flex-1 rounded-xl border border-bgray-200 px-3 py-2.5 text-[11px] font-semibold leading-snug text-bgray-500 dark:border-darkblack-400 dark:text-bgray-50">
                 Atualização automática 3x ao dia (7h, 13h e 20h) — refresh fora de ciclo está DESLIGADO.
               </span>
               <button type="button" class="fiflow-disc-card-btn rounded-xl border border-error-200 px-3 py-2.5 text-xs font-semibold text-error-300 transition hover:bg-error-50 dark:border-error-300/30 dark:hover:bg-error-500/10">
                 Revogar consentimento
               </button>`;

          const trustMeta = !inst.isManual && global.FiFlowSelectors?.resolveDataTrustState
            ? global.FiFlowSelectors.resolveDataTrustState({
                isOpenFinance: true,
                lastSyncAt: inst.lastSyncAt,
                hasError: inst.hasError,
                isPending: inst.status === 'pendente'
              })
            : null;
          const trustBadgeHtml = trustMeta
            ? `<span class="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${trustMeta.badgeClass}" title="${escapeHtml(trustMeta.detail)}">${escapeHtml(trustMeta.label)}</span>`
            : '';

          return `
            <div class="rounded-2xl border border-bgray-200 bg-white p-6 shadow-sm transition hover:shadow-md dark:border-darkblack-400 dark:bg-darkblack-600 flex flex-col justify-between" data-inst-id="${escapeHtml(inst.id)}" data-conn-id="${escapeHtml(inst.itemId || inst.id)}">
              <div>
                <div class="mb-4 flex items-start justify-between gap-2">
                  <div class="flex min-w-0 flex-1 items-center space-x-3.5">
                    ${iconHtml}
                    <div class="min-w-0 flex-1">
                      <h4 class="truncate text-lg font-bold text-bgray-900 dark:text-white">${escapeHtml(bankName)}</h4>
                      <span class="block truncate text-xs text-bgray-500 dark:text-bgray-50">${subtitleText}</span>
                    </div>
                  </div>
                  <div class="flex flex-col items-end gap-1 shrink-0">
                    <span class="inline-flex items-center rounded-full px-3 py-1 text-xs font-bold ${badgeClass}">
                      ${escapeHtml(inst.statusLabel)}
                    </span>
                    ${trustBadgeHtml}
                  </div>
                </div>

                <div class="mb-5 rounded-xl bg-bgray-50 p-3.5 dark:bg-darkblack-500">
                  <div class="mb-2 flex items-center justify-between gap-2">
                    <span class="text-xs font-semibold text-bgray-600 dark:text-bgray-50 whitespace-nowrap">${linkedAccs.length} ${linkedAccs.length === 1 ? 'conta vinculada' : 'contas vinculadas'}</span>
                    <span class="text-xs font-bold text-success-300 whitespace-nowrap">Saldo: ${formatBRL(inst.totalBalance)}</span>
                  </div>
                  <div class="space-y-0.5">
                    ${accDetailsHtml}
                  </div>
                  ${metadataRowsHtml}
                </div>
              </div>

              <div class="flex items-center gap-2.5 pt-3 border-t border-bgray-100 dark:border-darkblack-400">
                ${actionsHtml}
              </div>
            </div>
          `;
        }).join('');

        banksGrid.querySelectorAll('[data-inst-id]').forEach((card) => {
          const instId = card.getAttribute('data-inst-id');
          const connId = card.getAttribute('data-conn-id');
          const inst = institutions.find((i) => i.id === instId);
          const bankName = inst?.bankName || 'Banco';

          card.querySelectorAll('.fiflow-item-reconnect-btn').forEach((btn) => {
            btn.addEventListener('click', () => reconnectConnectionItem(btn.getAttribute('data-item-reconnect'), bankName));
          });
          card.querySelector('.fiflow-disc-card-btn')?.addEventListener('click', () => disconnectConnection(connId, bankName));
          card.querySelector('.fiflow-manual-ofx-btn')?.addEventListener('click', () => {
            openOfxImportModal({
              institutionName: bankName,
              linkedAccountIds: (inst?.linkedAccounts || []).map((a) => a.id)
            });
          });
          card.querySelectorAll('.fiflow-delete-manual-acc-btn').forEach((delBtn) => {
            delBtn.addEventListener('click', () => {
              const targetId = delBtn.getAttribute('data-account-id');
              if (!targetId) return;
              openDeleteManualAccountModal({ accountId: targetId, bankName });
            });
          });
          card.querySelector('.fiflow-delete-manual-inst-btn')?.addEventListener('click', () => {
            const linked = inst?.linkedAccounts || [];
            openDeleteManualAccountModal({
              accountId: linked.length === 1 ? linked[0].id : null,
              bankName,
              linkedAccounts: linked
            });
          });
        });
      }
    }

    // Botões de Importação OFX / Exportação XLS
    const ofxBtn = document.getElementById('fiflowOfxImportBtn');
    if (ofxBtn) {
      ofxBtn.onclick = () => openOfxImportModal({});
    }

    const xlsBtn = document.getElementById('fiflowXlsExportBtn');
    const xlsBtnText = document.getElementById('fiflowXlsExportBtnText');
    if (xlsBtn) {
      if (xlsBtnText) {
        xlsBtnText.textContent = `Exportar Dados Consolidados (${lancamentosCountLabel(counts)})`;
      }
      xlsBtn.onclick = () => exportTransactionsCSV(analytics);
    }
  }

  function getOrCreateDeviceSessionId() {
    try {
      let sid = localStorage.getItem('fiflow_device_session_id');
      if (!sid) {
        sid = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        localStorage.setItem('fiflow_device_session_id', sid);
      }
      return sid;
    } catch {
      return 'sess-local';
    }
  }

  function resizeAvatarFile(file, maxSize = 320) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Não foi possível ler a imagem selecionada.'));
      reader.onload = () => {
        const rawUrl = String(reader.result || '');
        const img = new Image();
        img.onerror = () => resolve(rawUrl);
        img.onload = () => {
          try {
            const scale = Math.min(1, maxSize / Math.max(img.width || maxSize, img.height || maxSize));
            const w = Math.max(1, Math.round((img.width || maxSize) * scale));
            const h = Math.max(1, Math.round((img.height || maxSize) * scale));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (!ctx) return resolve(rawUrl);
            ctx.drawImage(img, 0, 0, w, h);
            resolve(canvas.toDataURL('image/jpeg', 0.86));
          } catch {
            resolve(rawUrl);
          }
        };
        img.src = rawUrl;
      };
      reader.readAsDataURL(file);
    });
  }

  function formatDocSize(bytes) {
    const b = Number(bytes) || 0;
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${Math.max(1, Math.round(b / 1024))} KB`;
    return `${(b / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
  }

  function exportIrpfSummaryCSV(store, analytics) {
    const year = new Date().getFullYear();
    const summary = global.FiFlowSelectors?.buildIrpfAnnualSummaryRows
      ? global.FiFlowSelectors.buildIrpfAnnualSummaryRows(analytics?.model || store, year)
      : { year, transactionsCount: 0, rows: [] };
    const header = ['Seção IRPF', 'Categoria / Conta', 'Quantidade', 'Valor Consolidado (R$)'];
    const lines = summary.rows.map((r) => [
      `"${String(r.section || '').replace(/"/g, '""')}"`,
      `"${String(r.label || '').replace(/"/g, '""')}"`,
      String(r.count || 0),
      (Number(r.total) || 0).toFixed(2).replace('.', ',')
    ]);
    const csv = '\uFEFF' + [header.join(';'), ...lines.map((r) => r.join(';'))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fiflow-relatorio-irpf-${summary.year}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`Relatório anual IRPF ${summary.year} gerado com ${summary.rows.length} linhas!`);
  }

  function updateProfileCompletenessCard(storeOverride = null) {
    const card = document.getElementById('fiflow-complete-profile-card');
    if (!card) return;
    const s = storeOverride || state.store || {};
    const tab1 = document.getElementById('tab1');
    const saved = s.userProfile || {};
    const pendingAvatar = tab1 && Object.prototype.hasOwnProperty.call(tab1, '__fiflowPendingAvatar')
      ? tab1.__fiflowPendingAvatar
      : (saved.avatarUrl ?? s._user?.avatarUrl ?? null);

    const readInput = (id, fallback) => {
      const el = document.getElementById(id);
      return el ? String(el.value || '').trim() : String(fallback || '').trim();
    };

    const snapshot = {
      fname: readInput('profile-fname', saved.fname),
      lname: readInput('profile-lname', saved.lname),
      email: readInput('profile-email', saved.email || s._user?.email),
      cpf: readInput('profile-cpf', saved.cpf),
      phone: readInput('profile-phone', saved.phone),
      city: readInput('profile-city', saved.city),
      postcode: readInput('profile-postcode', saved.postcode),
      avatarUrl: pendingAvatar
    };

    const comp = global.FiFlowSelectors?.computeProfileCompleteness
      ? global.FiFlowSelectors.computeProfileCompleteness(snapshot)
      : { filled: 0, total: 8, pct: 0, missingFields: [] };

    card.classList.toggle('hidden', comp.pct >= 100);
    const pctEl = document.getElementById('fiflow-complete-profile-pct');
    if (pctEl) pctEl.textContent = `${comp.pct}%`;
    const circle = document.getElementById('fiflow-complete-profile-circle');
    if (circle) {
      const circumference = 215;
      circle.setAttribute('stroke-dashoffset', String((circumference * (100 - comp.pct)) / 100));
    }
    const descEl = document.getElementById('fiflow-complete-profile-desc');
    if (descEl) {
      const remaining = comp.total - comp.filled;
      descEl.textContent = remaining > 0
        ? `Falta${remaining === 1 ? '' : 'm'} ${remaining} campo${remaining === 1 ? '' : 's'} para completar seu perfil.`
        : 'Perfil completo.';
    }

    const completeBtn = document.getElementById('fiflow-complete-profile-btn');
    if (completeBtn) {
      const canVerify = Boolean(s._systemStatus?.identityVerificationAvailable);
      completeBtn.classList.toggle('hidden', !canVerify);
    }
  }

  function hydrateSettingsPersonalInfo(store) {
    const tab1 = document.getElementById('tab1');
    if (!tab1 || currentPageName() !== 'settings.html') return;

    const p = store?.userProfile || {};
    const user = store?._user || {};
    const fallbackParts = String(user.fullName || '').trim().split(/\s+/).filter(Boolean);
    const fname = p.fname || fallbackParts[0] || '';
    const lname = p.lname || fallbackParts.slice(1).join(' ') || '';

    const setInputVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.value = val !== undefined && val !== null ? String(val) : '';
    };

    setInputVal('profile-fname', fname);
    setInputVal('profile-lname', lname);
    setInputVal('profile-email', p.email || user.email || '');
    setInputVal('profile-phone', global.FiFlowSelectors?.formatPhoneBR ? global.FiFlowSelectors.formatPhoneBR(p.phone || '') : (p.phone || ''));
    setInputVal('profile-cpf', global.FiFlowSelectors?.formatCPF ? global.FiFlowSelectors.formatCPF(p.cpf || '') : (p.cpf || ''));
    setInputVal('profile-country', p.country || '');
    setInputVal('profile-city', p.city || '');
    setInputVal('profile-address', p.address || '');
    setInputVal('profile-postcode', global.FiFlowSelectors?.formatCepBR ? global.FiFlowSelectors.formatCepBR(p.postcode || '') : (p.postcode || ''));
    setInputVal('profile-currency', p.currency || 'BRL');
    setInputVal('profile-timezone', p.timezone || 'America/Sao_Paulo');
    setInputVal('profile-language', p.language || 'pt-BR');
    setInputVal('profile-month-start-day', String(p.financialMonthStartDay || 1));

    const avatarUrl = Object.prototype.hasOwnProperty.call(tab1, '__fiflowPendingAvatar')
      ? tab1.__fiflowPendingAvatar
      : (p.avatarUrl ?? user.avatarUrl ?? null);

    const renderProfileAvatarPreview = (url) => {
      const img = document.getElementById('fiflowProfileAvatarImg');
      const initEl = document.getElementById('fiflowProfileAvatarInitials');
      const remBtn = document.getElementById('fiflowProfileAvatarRemoveBtn');
      const curName = `${document.getElementById('profile-fname')?.value || fname} ${document.getElementById('profile-lname')?.value || lname}`.trim();
      const curEmail = document.getElementById('profile-email')?.value || p.email || user.email || '';
      const initials = global.FiFlowSelectors?.getUserInitials
        ? global.FiFlowSelectors.getUserInitials(curName, curEmail)
        : 'FF';
      if (initEl) initEl.textContent = initials;

      const hasImg = Boolean(url && !String(url).includes('profile.png') && !String(url).includes('profile-52x52.png'));
      if (hasImg && img) {
        img.src = url;
        img.classList.remove('hidden');
        if (initEl) initEl.classList.add('hidden');
        if (remBtn) remBtn.classList.remove('hidden');
        img.onerror = () => {
          img.classList.add('hidden');
          if (initEl) initEl.classList.remove('hidden');
        };
      } else {
        if (img) {
          img.src = '';
          img.classList.add('hidden');
        }
        if (initEl) initEl.classList.remove('hidden');
        if (remBtn) remBtn.classList.add('hidden');
      }
    };

    renderProfileAvatarPreview(avatarUrl);
    updateProfileCompletenessCard(store);

    if (!tab1.__fiflowProfileBound) {
      tab1.__fiflowProfileBound = true;

      const cpfEl = document.getElementById('profile-cpf');
      const cpfErr = document.getElementById('fiflowCpfError');
      const validateCpfField = () => {
        if (!cpfEl || !cpfErr) return true;
        const val = String(cpfEl.value || '').trim();
        if (!val) {
          cpfErr.classList.add('hidden');
          return true;
        }
        const ok = global.FiFlowSelectors?.isValidCPF ? global.FiFlowSelectors.isValidCPF(val) : true;
        cpfErr.classList.toggle('hidden', ok);
        return ok;
      };

      if (cpfEl) {
        cpfEl.addEventListener('input', (ev) => {
          ev.target.value = global.FiFlowSelectors?.formatCPF
            ? global.FiFlowSelectors.formatCPF(ev.target.value)
            : ev.target.value;
          if (cpfErr && (!ev.target.value || global.FiFlowSelectors?.isValidCPF?.(ev.target.value))) {
            cpfErr.classList.add('hidden');
          }
          updateProfileCompletenessCard();
        });
        cpfEl.addEventListener('blur', validateCpfField);
      }

      const phoneEl = document.getElementById('profile-phone');
      if (phoneEl) {
        phoneEl.addEventListener('input', () => {
          if (global.FiFlowSelectors?.formatPhoneBR) phoneEl.value = global.FiFlowSelectors.formatPhoneBR(phoneEl.value);
        });
      }
      const cepEl = document.getElementById('profile-postcode');
      if (cepEl) {
        cepEl.addEventListener('input', () => {
          if (global.FiFlowSelectors?.formatCepBR) cepEl.value = global.FiFlowSelectors.formatCepBR(cepEl.value);
        });
      }

      ['profile-fname', 'profile-lname', 'profile-email', 'profile-phone', 'profile-city', 'profile-postcode'].forEach((id) => {
        document.getElementById(id)?.addEventListener('input', () => {
          if (!tab1.__fiflowPendingAvatar && !state.store?.userProfile?.avatarUrl) {
            renderProfileAvatarPreview(null);
          }
          updateProfileCompletenessCard();
        });
      });

      const editAvatarBtn = document.getElementById('fiflowProfileAvatarEditBtn');
      const fileInput = document.getElementById('fiflowProfileAvatarInput');
      const removeAvatarBtn = document.getElementById('fiflowProfileAvatarRemoveBtn');

      if (editAvatarBtn && fileInput) {
        editAvatarBtn.addEventListener('click', () => fileInput.click());
        fileInput.addEventListener('change', async () => {
          const file = fileInput.files?.[0];
          if (!file) return;
          if (file.size > 5 * 1024 * 1024) {
            showToast('A imagem deve ter no máximo 5 MB.', 'error');
            return;
          }
          try {
            const resizedDataUrl = await resizeAvatarFile(file, 320);
            tab1.__fiflowPendingAvatar = resizedDataUrl;
            renderProfileAvatarPreview(resizedDataUrl);
            updateProfileCompletenessCard();
          } catch (err) {
            showToast(err.message || 'Erro ao carregar imagem.', 'error');
          } finally {
            fileInput.value = '';
          }
        });
      }

      if (removeAvatarBtn) {
        removeAvatarBtn.addEventListener('click', () => {
          tab1.__fiflowPendingAvatar = null;
          renderProfileAvatarPreview(null);
          updateProfileCompletenessCard();
        });
      }

      const form = document.getElementById('fiflowProfileForm');
      if (form) {
        form.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          if (!validateCpfField()) {
            showToast('Informe um CPF válido antes de salvar.', 'error');
            cpfEl?.focus();
            return;
          }
          const saveBtn = document.getElementById('fiflowSaveProfileBtn');
          if (saveBtn) saveBtn.disabled = true;

          const payloadProfile = {
            fname: document.getElementById('profile-fname')?.value?.trim() || '',
            lname: document.getElementById('profile-lname')?.value?.trim() || '',
            email: document.getElementById('profile-email')?.value?.trim() || '',
            phone: document.getElementById('profile-phone')?.value?.trim() || '',
            cpf: document.getElementById('profile-cpf')?.value?.trim() || '',
            country: document.getElementById('profile-country')?.value?.trim() || '',
            city: document.getElementById('profile-city')?.value?.trim() || '',
            address: document.getElementById('profile-address')?.value?.trim() || '',
            postcode: document.getElementById('profile-postcode')?.value?.trim() || '',
            currency: document.getElementById('profile-currency')?.value || 'BRL',
            timezone: document.getElementById('profile-timezone')?.value || 'America/Sao_Paulo',
            language: document.getElementById('profile-language')?.value || 'pt-BR',
            financialMonthStartDay: Number(document.getElementById('profile-month-start-day')?.value) || 1
          };
          if (Object.prototype.hasOwnProperty.call(tab1, '__fiflowPendingAvatar')) {
            payloadProfile.avatarUrl = tab1.__fiflowPendingAvatar;
          }

          try {
            const res = await fetch('/api/settings', {
              method: 'POST',
              headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
              body: JSON.stringify({ action: 'save_profile', profile: payloadProfile })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Erro ao salvar perfil');

            delete tab1.__fiflowPendingAvatar;
            if (state.store) {
              state.store.userProfile = data.userProfile;
              if (data._user) state.store._user = { ...state.store._user, ...data._user };
              writeStoredCache(state.store);
            }
            const eff = getEffectiveAnalytics(state.store, state.analytics);
            hydrateHeaderAndNav(state.store, eff);
            updateProfileCompletenessCard(state.store);
            const statusEl = document.getElementById('fiflowProfileSaveStatus');
            if (statusEl) {
              statusEl.classList.remove('hidden');
              setTimeout(() => statusEl.classList.add('hidden'), 2600);
            }
            showToast('Informações pessoais salvas!');
          } catch (err) {
            showToast(err.message || 'Erro ao salvar informações pessoais', 'error');
          } finally {
            if (saveBtn) saveBtn.disabled = false;
          }
        });
      }
    }
  }

  function hydrateSettingsDocuments(store, analytics) {
    const tab3 = document.getElementById('tab3');
    if (!tab3 || currentPageName() !== 'settings.html') return;

    const TYPE_LABELS = {
      comprovante: 'Comprovante',
      nota_fiscal: 'Nota fiscal',
      extrato: 'Extrato importado',
      irpf: 'Relatório IRPF',
      relatorio_consolidado: 'Relatório Consolidado'
    };

    const renderDocsTable = () => {
      const tbody = document.getElementById('fiflow-documents-tbody');
      if (!tbody) return;
      const query = document.getElementById('fiflowDocsSearch')?.value || '';
      const type = document.getElementById('fiflowDocsTypeFilter')?.value || 'all';
      const period = document.getElementById('fiflowDocsPeriodFilter')?.value || 'all';
      const docs = state.store?.userDocuments || store?.userDocuments || [];
      const filtered = global.FiFlowSelectors?.filterUserDocuments
        ? global.FiFlowSelectors.filterUserDocuments(docs, { query, type, period })
        : docs;

      if (filtered.length === 0) {
        tbody.innerHTML = `
          <tr>
            <td colspan="5" class="px-4 py-10 text-center text-sm text-bgray-500 dark:text-bgray-50">
              Nenhum documento encontrado para os filtros atuais. Ajuste os filtros ou clique em "Enviar documento".
            </td>
          </tr>`;
        return;
      }

      tbody.innerHTML = filtered.map((doc) => {
        const typeLabel = TYPE_LABELS[doc.type] || 'Documento';
        const linkedSub = doc.transactionLabel
          ? `<p class="mt-0.5 text-xs text-bgray-500 dark:text-darkblack-300">Lançamento: ${escapeHtml(doc.transactionLabel)}</p>`
          : '';
        return `
          <tr class="border-b border-bgray-200 dark:border-darkblack-400">
            <td class="py-4 pr-4">
              <p class="text-sm font-bold text-bgray-900 dark:text-white">${escapeHtml(doc.name)}</p>
              ${linkedSub}
            </td>
            <td class="px-4 py-4">
              <span style="white-space: nowrap;" class="inline-block rounded-lg bg-bgray-100 px-2.5 py-1 text-xs font-semibold text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50">${escapeHtml(typeLabel)}</span>
            </td>
            <td class="px-4 py-4 text-sm font-medium text-bgray-900 dark:text-white" style="white-space: nowrap;">${formatDateBR(doc.dateStr || String(doc.uploadedAt || '').slice(0, 10))}</td>
            <td class="px-4 py-4 text-sm text-bgray-600 dark:text-bgray-50" style="white-space: nowrap;">${escapeHtml(formatDocSize(doc.sizeBytes))}</td>
            <td class="py-4 pl-4 text-right">
              <div class="inline-flex items-center justify-end gap-2">
                <button type="button" data-doc-download="${escapeHtml(doc.id)}" style="white-space: nowrap;"
                  class="rounded-lg border border-bgray-300 px-2.5 py-1 text-xs font-semibold text-success-300 hover:bg-bgray-100 dark:border-darkblack-400 dark:hover:bg-darkblack-500">
                  Baixar
                </button>
                <button type="button" data-doc-delete="${escapeHtml(doc.id)}" style="white-space: nowrap;"
                  class="rounded-lg border border-error-200 px-2.5 py-1 text-xs font-semibold text-error-300 hover:bg-error-50">
                  Excluir
                </button>
              </div>
            </td>
          </tr>`;
      }).join('');

      tbody.querySelectorAll('button[data-doc-download]').forEach((btn) => {
        btn.onclick = () => {
          const id = btn.getAttribute('data-doc-download');
          const doc = (state.store?.userDocuments || []).find((d) => String(d.id) === String(id));
          if (!doc || !doc.dataUrl) {
            showToast('Arquivo indisponível para download.', 'error');
            return;
          }
          const a = document.createElement('a');
          a.href = doc.dataUrl;
          a.download = doc.name || 'documento';
          document.body.appendChild(a);
          a.click();
          a.remove();
        };
      });

      tbody.querySelectorAll('button[data-doc-delete]').forEach((btn) => {
        btn.onclick = async () => {
          const id = btn.getAttribute('data-doc-delete');
          if (!id) return;
          const doc = (state.store?.userDocuments || []).find((d) => String(d.id) === String(id));
          const okDeleteDoc = await confirmActionDialog({
            title: 'Excluir este documento?',
            message: `"${doc?.name || 'Documento'}" será removido permanentemente da sua conta. Baixe uma cópia antes se ainda precisar dele.`,
            confirmLabel: 'Excluir documento'
          });
          if (!okDeleteDoc) return;
          try {
            const res = await fetch('/api/settings', {
              method: 'POST',
              headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
              body: JSON.stringify({ action: 'delete_document', id })
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Erro ao excluir documento');
            if (state.store) {
              state.store.userDocuments = data.userDocuments;
              writeStoredCache(state.store);
            }
            renderDocsTable();
            showToast('Documento removido.');
          } catch (err) {
            showToast(err.message || 'Erro ao excluir documento', 'error');
          }
        };
      });
    };

    renderDocsTable();

    if (!tab3.__fiflowDocsBound) {
      tab3.__fiflowDocsBound = true;
      document.getElementById('fiflowDocsSearch')?.addEventListener('input', renderDocsTable);
      document.getElementById('fiflowDocsTypeFilter')?.addEventListener('change', renderDocsTable);
      document.getElementById('fiflowDocsPeriodFilter')?.addEventListener('change', renderDocsTable);

      document.getElementById('fiflowDocsExportExcelBtn')?.addEventListener('click', () => {
        const eff = getEffectiveAnalytics(state.store, state.analytics);
        exportTransactionsCSV(eff);
      });

      document.getElementById('fiflowDocsExportIrpfBtn')?.addEventListener('click', () => {
        const eff = getEffectiveAnalytics(state.store, state.analytics);
        exportIrpfSummaryCSV(state.store, eff);
      });

      // Calculadora de Pró-Labore Seguro (PF vs. PJ)
      const taxRateSelInit = document.getElementById('fiflowProLaboreTaxRate');
      if (taxRateSelInit && state.store?.userProfile?.proLaboreTaxRate !== undefined && state.store?.userProfile?.proLaboreTaxRate !== null) {
        const savedRate = String(state.store.userProfile.proLaboreTaxRate);
        if (Array.from(taxRateSelInit.options).some((o) => o.value === savedRate)) {
          taxRateSelInit.value = savedRate;
        }
      }

      const updateProLaboreUI = () => {
        const periodEl = document.getElementById('fiflowProLaborePeriod');
        const taxRateEl = document.getElementById('fiflowProLaboreTaxRate');
        const incomeEl = document.getElementById('fiflowProLaboreIncome');
        const expensesEl = document.getElementById('fiflowProLaboreExpenses');
        const taxReserveEl = document.getElementById('fiflowProLaboreTaxReserve');
        const rateBadgeEl = document.getElementById('fiflowProLaboreRateBadge');
        const safeWithdrawalEl = document.getElementById('fiflowProLaboreSafeWithdrawal');
        if (!periodEl || !incomeEl || !global.FiFlowSelectors?.computeProLaboreCalculation) return;

        const period = periodEl.value || 'month';
        const taxRatePct = Number(taxRateEl?.value ?? 6);
        const eff = getEffectiveAnalytics(state.store, state.analytics);
        const res = global.FiFlowSelectors.computeProLaboreCalculation(eff?.model || state.store, {
          taxRatePct,
          period,
          txScopesMap: state.store?.txScopesMap
        });

        incomeEl.textContent = formatBRL(res.operationalIncome);
        if (expensesEl) expensesEl.textContent = formatBRL(res.operationalExpenses);
        if (rateBadgeEl) rateBadgeEl.textContent = `${res.taxRatePct}%`;
        if (taxReserveEl) taxReserveEl.textContent = formatBRL(res.taxReserveAmount);
        if (safeWithdrawalEl) {
          safeWithdrawalEl.textContent = formatBRL(res.safeWithdrawal);
          safeWithdrawalEl.className = res.safeWithdrawal > 0
            ? 'mt-1.5 text-xl font-extrabold text-success-300 dark:text-success-400 tabular-nums'
            : 'mt-1.5 text-xl font-extrabold text-amber-600 dark:text-amber-400 tabular-nums';
        }
      };

      updateProLaboreUI();
      document.getElementById('fiflowProLaborePeriod')?.addEventListener('change', updateProLaboreUI);
      document.getElementById('fiflowProLaboreTaxRate')?.addEventListener('change', () => {
        updateProLaboreUI();
        const nextRate = Number(document.getElementById('fiflowProLaboreTaxRate')?.value ?? 6);
        if (state.store?.userProfile) {
          state.store.userProfile.proLaboreTaxRate = nextRate;
          writeStoredCache(state.store);
          fetch('/api/settings', {
            method: 'POST',
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ action: 'save_profile', profile: { ...state.store.userProfile, proLaboreTaxRate: nextRate } })
          }).catch(() => {});
        }
      });

      document.getElementById('fiflowDocsAccountantPkgBtn')?.addEventListener('click', () => {
        downloadAccountantPackageCSV(state.store, state.analytics);
      });

      document.getElementById('fiflowDocsAccountantPrintBtn')?.addEventListener('click', () => {
        openAccountantPrintModal(state.store, state.analytics);
      });

      document.getElementById('fiflowDocsConsolidatedReportBtn')?.addEventListener('click', () => {
        if (global.FiFlowConsolidatedReport?.openModal) {
          global.FiFlowConsolidatedReport.openModal({
            store: state.store,
            analytics: state.analytics,
            getAuthHeaders,
            apiUrl,
            showToast,
            onDocumentSaved: (userDocuments) => {
              if (state.store && Array.isArray(userDocuments)) {
                state.store.userDocuments = userDocuments;
                writeStoredCache(state.store);
              }
              renderDocsTable();
            }
          });
        } else {
          showToast('Módulo de Relatório Consolidado indisponível.', 'error');
        }
      });

      const modal = document.getElementById('fiflowDocUploadModal');
      const closeModal = () => {
        if (!modal) return;
        modal.classList.add('hidden');
        modal.classList.remove('flex');
      };

      document.getElementById('fiflowUploadDocBtn')?.addEventListener('click', () => {
        if (!modal) return;
        const form = document.getElementById('fiflowDocUploadForm');
        form?.reset();
        const dateEl = document.getElementById('fiflowDocDateInput');
        if (dateEl) dateEl.value = new Date().toISOString().slice(0, 10);
        const txSel = document.getElementById('fiflowDocTxSelect');
        if (txSel) {
          const eff = getEffectiveAnalytics(state.store, state.analytics);
          const txs = (eff?.transactions || []).slice(0, 120);
          txSel.innerHTML = `<option value="">Sem vínculo específico</option>` + txs.map((t) =>
            `<option value="${escapeHtml(t.id)}" data-label="${escapeHtml(`${formatDateBR(t.dateStr)} • ${t.description}`)}">${escapeHtml(`${formatDateBR(t.dateStr)} — ${String(t.description || '').slice(0, 42)} (${formatBRL(t.signedDisplayAmount)})`)}</option>`
          ).join('');
        }
        modal.classList.remove('hidden');
        modal.classList.add('flex');
      });

      document.getElementById('fiflowDocUploadClose')?.addEventListener('click', closeModal);
      document.getElementById('fiflowDocUploadCancel')?.addEventListener('click', closeModal);
      modal?.addEventListener('click', (ev) => {
        if (ev.target === modal) closeModal();
      });

      document.getElementById('fiflowDocFileInput')?.addEventListener('change', (ev) => {
        const f = ev.target.files?.[0];
        const nameEl = document.getElementById('fiflowDocNameInput');
        if (f && nameEl && !nameEl.value.trim()) {
          nameEl.value = f.name;
        }
      });

      document.getElementById('fiflowDocUploadForm')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const fileEl = document.getElementById('fiflowDocFileInput');
        const file = fileEl?.files?.[0];
        const docName = document.getElementById('fiflowDocNameInput')?.value?.trim() || file?.name || '';
        const docType = document.getElementById('fiflowDocTypeSelect')?.value || 'comprovante';
        const docDate = document.getElementById('fiflowDocDateInput')?.value || new Date().toISOString().slice(0, 10);
        const txSel = document.getElementById('fiflowDocTxSelect');
        const transactionId = txSel?.value || null;
        const transactionLabel = transactionId ? (txSel.selectedOptions?.[0]?.getAttribute('data-label') || null) : null;

        if (!file) {
          showToast('Selecione um arquivo para enviar.', 'error');
          return;
        }
        if (file.size > 2.5 * 1024 * 1024) {
          showToast('O arquivo ultrapassa o limite de 2,5 MB.', 'error');
          return;
        }
        if (!docName) {
          showToast('Informe um nome para o documento.', 'error');
          return;
        }

        const submitBtn = document.getElementById('fiflowDocUploadSubmit');
        if (submitBtn) submitBtn.disabled = true;
        try {
          const dataUrl = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('Falha ao ler arquivo selecionado.'));
            reader.readAsDataURL(file);
          });
          const res = await fetch('/api/settings', {
            method: 'POST',
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
              action: 'add_document',
              document: {
                name: docName,
                type: docType,
                mimeType: file.type || 'application/octet-stream',
                sizeBytes: file.size,
                dateStr: docDate,
                transactionId,
                transactionLabel,
                dataUrl
              }
            })
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Erro ao salvar documento');
          if (state.store) {
            state.store.userDocuments = data.userDocuments;
            writeStoredCache(state.store);
          }
          closeModal();
          renderDocsTable();
          showToast('Documento enviado com sucesso!');
        } catch (err) {
          showToast(err.message || 'Erro ao enviar documento', 'error');
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
      });
    }
  }

  function hydrateSettingsFaq() {
    const tab5 = document.getElementById('tab5');
    const searchEl = document.getElementById('fiflowFaqSearchInput');
    if (!tab5 || !searchEl || tab5.__fiflowFaqBound) return;
    tab5.__fiflowFaqBound = true;

    const norm = (str) => String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    searchEl.addEventListener('input', () => {
      const q = norm(searchEl.value);
      const items = tab5.querySelectorAll('.fiflow-faq-item');
      let visible = 0;
      items.forEach((item) => {
        const text = norm(item.textContent);
        const match = !q || text.includes(q);
        item.classList.toggle('hidden', !match);
        if (match) visible += 1;
      });
      const emptyEl = document.getElementById('fiflowFaqEmpty');
      if (emptyEl) emptyEl.classList.toggle('hidden', visible > 0);
    });
  }

  function renderSecurityTables(store, analytics) {
    const s = store || state.store || {};
    const sec = s.securitySettings || {};
    const twoFaEnabled = Boolean(sec.twoFactorEnabled);

    const badge = document.getElementById('fiflowSec2faBadge');
    const desc = document.getElementById('fiflowSec2faDesc');
    const setupBtn = document.getElementById('fiflowSetup2faBtn');
    const disableBtn = document.getElementById('fiflowDisable2faBtn');
    if (badge) {
      badge.textContent = twoFaEnabled ? 'Ativada' : 'Desativada';
      badge.className = twoFaEnabled
        ? 'inline-block rounded-full bg-success-50 px-2.5 py-0.5 text-xs font-bold text-success-300 dark:bg-success-300/10'
        : 'inline-block rounded-full bg-bgray-200 px-2.5 py-0.5 text-xs font-bold text-bgray-700 dark:bg-darkblack-600 dark:text-bgray-50';
    }
    if (badge && !twoFaEnabled) badge.textContent = 'Desativada — recomendado ativar';
    if (desc) {
      desc.textContent = twoFaEnabled && sec.twoFactorEnabledAt
        ? `Ativada desde ${global.FiFlowSelectors?.formatDateTimeBR ? global.FiFlowSelectors.formatDateTimeBR(sec.twoFactorEnabledAt) : sec.twoFactorEnabledAt}. Guarde os códigos de recuperação em local seguro: sem o aplicativo autenticador, são eles que recuperam o acesso.`
        : 'Recomendado: clique em "Configurar 2FA", cadastre a chave num aplicativo autenticador (Google Authenticator, Authy ou 1Password), confirme com o código de 6 dígitos e guarde os códigos de recuperação. Atenção: hoje o código ainda não é exigido na tela de login; ativar registra a chave na sua conta, mas a exigência no login é um passo seguinte da nossa equipe — não conte só com isso e mantenha a senha da conta Google/e-mail forte e única.';
    }
    if (setupBtn) setupBtn.classList.toggle('hidden', twoFaEnabled);
    if (disableBtn) disableBtn.classList.toggle('hidden', !twoFaEnabled);

    // Sessões ativas
    const sessionsTbody = document.getElementById('fiflowSecSessionsTbody');
    const curSessionId = getOrCreateDeviceSessionId();
    if (sessionsTbody) {
      const sessions = Array.isArray(s.activeSessions) ? s.activeSessions : [];
      // Linhas repetidas do mesmo dispositivo são consolidadas na exibição
      // (cada navegador/perfil gera um registro; nada é apagado sem você
      // clicar em Encerrar). O contador mostra quantos registros foram agrupados.
      const groups = global.FiFlowSelectors?.consolidateActiveSessions
        ? global.FiFlowSelectors.consolidateActiveSessions(sessions, curSessionId)
        : sessions.map((sess) => ({
            device: sess.device || 'Navegador Web', ids: [String(sess.id)], count: 1,
            lastActiveAt: sess.lastActiveAt || sess.createdAt,
            isCurrent: String(sess.id) === String(curSessionId)
          }));
      if (groups.length === 0) {
        sessionsTbody.innerHTML = `<tr><td colspan="4" class="py-6 text-center text-sm text-bgray-500 dark:text-bgray-50">Nenhuma sessão ativa registrada.</td></tr>`;
      } else {
        sessionsTbody.innerHTML = groups.map((grp, grpIdx) => {
          const dtLabel = global.FiFlowSelectors?.formatDateTimeBR
            ? global.FiFlowSelectors.formatDateTimeBR(grp.lastActiveAt)
            : (grp.lastActiveAt || '---');
          const dupNote = grp.count > 1
            ? `<span class="block text-xs font-normal text-bgray-500 dark:text-bgray-50">${grp.count} registros deste dispositivo agrupados</span>`
            : '';
          return `
            <tr class="border-b border-bgray-200 dark:border-darkblack-400">
              <td class="py-3 pr-4 text-sm font-semibold text-bgray-900 dark:text-white">${escapeHtml(grp.device)}${dupNote}</td>
              <td class="px-4 py-3 text-sm text-bgray-600 dark:text-bgray-50">${escapeHtml(dtLabel)}</td>
              <td class="px-4 py-3">
                <span class="inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${grp.isCurrent ? 'bg-success-50 text-success-300 dark:bg-success-300/10' : 'bg-bgray-100 text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50'}">
                  ${grp.isCurrent ? 'Sessão atual' : 'Ativa'}
                </span>
              </td>
              <td class="py-3 pl-4 text-right">
                <button type="button" data-revoke-session-group="${grpIdx}"
                  class="rounded-lg border border-bgray-300 px-3 py-1 text-xs font-semibold text-bgray-700 hover:bg-bgray-100 dark:border-darkblack-400 dark:text-white dark:hover:bg-darkblack-500">
                  Encerrar
                </button>
              </td>
            </tr>`;
        }).join('');

        sessionsTbody.querySelectorAll('button[data-revoke-session-group]').forEach((btn) => {
          btn.onclick = async () => {
            const grp = groups[Number(btn.getAttribute('data-revoke-session-group'))];
            if (!grp) return;
            const okRevoke = await confirmActionDialog({
              title: 'Encerrar esta sessão?',
              message: grp.isCurrent
                ? `Esta é a sessão atual (${grp.device}). Encerrar remove ${grp.count > 1 ? `os ${grp.count} registros agrupados deste dispositivo` : 'este registro'} da lista de sessões ativas; você pode precisar entrar de novo neste navegador.`
                : `Os acessos de ${grp.device}${grp.count > 1 ? ` (${grp.count} registros agrupados)` : ''} serão encerrados e esse dispositivo precisará entrar de novo para usar a conta.`,
              confirmLabel: 'Encerrar sessão'
            });
            if (!okRevoke) return;
            btn.disabled = true;
            try {
              let data = null;
              for (const sessionId of grp.ids) {
                const res = await fetch('/api/settings', {
                  method: 'POST',
                  headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
                  body: JSON.stringify({ action: 'revoke_session', sessionId })
                });
                data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Erro ao encerrar sessão');
              }
              if (state.store && data) {
                state.store.activeSessions = data.activeSessions;
                state.store.accessHistory = data.accessHistory;
              }
              renderSecurityTables(state.store, analytics);
              showToast('Sessão encerrada.');
            } catch (err) {
              btn.disabled = false;
              showToast(err.message || 'Erro ao encerrar sessão', 'error');
            }
          };
        });
      }
    }

    // Histórico de acessos
    const histTbody = document.getElementById('fiflowSecAccessHistoryTbody');
    if (histTbody) {
      const history = Array.isArray(s.accessHistory) ? s.accessHistory.slice(0, 25) : [];
      if (history.length === 0) {
        histTbody.innerHTML = `<tr><td colspan="4" class="py-6 text-center text-sm text-bgray-500 dark:text-bgray-50">Nenhum evento registrado ainda. Novos acessos e alterações de segurança aparecerão aqui automaticamente.</td></tr>`;
      } else {
        histTbody.innerHTML = history.map((h) => {
          const dtLabel = global.FiFlowSelectors?.formatDateTimeBR
            ? global.FiFlowSelectors.formatDateTimeBR(h.at)
            : (h.at || '---');
          return `
            <tr class="border-b border-bgray-200 dark:border-darkblack-400">
              <td class="py-3 pr-4 text-sm font-semibold text-bgray-900 dark:text-white">${escapeHtml(h.event)}</td>
              <td class="px-4 py-3 text-sm text-bgray-600 dark:text-bgray-50">${escapeHtml(h.device || 'Navegador')}</td>
              <td class="px-4 py-3 text-sm text-bgray-600 dark:text-bgray-50">${escapeHtml(dtLabel)}</td>
              <td class="py-3 pl-4 text-right">
                <span class="inline-block rounded-full bg-success-50 px-2.5 py-0.5 text-xs font-bold text-success-300 dark:bg-success-300/10">${escapeHtml(h.status || 'Sucesso')}</span>
              </td>
            </tr>`;
        }).join('');
      }
    }

    // Consentimentos Open Finance
    const consentsTbody = document.getElementById('fiflowSecConsentsTbody');
    if (consentsTbody) {
      const conns = Array.isArray(s._connections) ? s._connections : (analytics?.connections || []);
      if (conns.length === 0) {
        consentsTbody.innerHTML = `<tr><td colspan="4" class="py-6 text-center text-sm text-bgray-500 dark:text-bgray-50">Nenhum consentimento Open Finance ativo. Acesse a página Open Finance para conectar um banco.</td></tr>`;
      } else {
        consentsTbody.innerHTML = conns.map((c) => {
          const expRaw = c.expires_at || c.metadata?.consentExpiresAt || null;
          const expLabel = expRaw ? formatDateBR(String(expRaw).slice(0, 10)) : 'Não informada';
          const isErr = c.connection_status === 'error';
          return `
            <tr class="border-b border-bgray-200 dark:border-darkblack-400">
              <td class="py-3 pr-4 text-sm font-bold text-bgray-900 dark:text-white">${escapeHtml(c.bank_name || c.connector_name || 'Instituição')}</td>
              <td class="px-4 py-3">
                <span class="inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${isErr ? 'bg-error-50 text-error-300' : 'bg-success-50 text-success-300 dark:bg-success-300/10'}">
                  ${isErr ? 'Atenção' : 'Ativo'}
                </span>
              </td>
              <td class="px-4 py-3 text-sm text-bgray-600 dark:text-bgray-50">${escapeHtml(expLabel)}</td>
              <td class="py-3 pl-4 text-right">
                <button type="button" data-sec-revoke-consent="${escapeHtml(c.item_id || '')}" data-sec-revoke-bank="${escapeHtml(c.bank_name || '')}"
                  class="rounded-lg border border-error-200 px-3 py-1 text-xs font-semibold text-error-300 hover:bg-error-50">
                  Revogar
                </button>
              </td>
            </tr>`;
        }).join('');

        consentsTbody.querySelectorAll('button[data-sec-revoke-consent]').forEach((btn) => {
          btn.onclick = () => {
            const itemId = btn.getAttribute('data-sec-revoke-consent');
            const bankName = btn.getAttribute('data-sec-revoke-bank');
            if (itemId) disconnectConnection(itemId, bankName);
          };
        });
      }
    }
  }

  function hydrateSettingsSecurity(store, analytics) {
    const tab6 = document.getElementById('tab6');
    if (!tab6 || currentPageName() !== 'settings.html') return;

    // Login com Google não tem "senha atual" do FiFlow: explicar em vez de
    // pedir um campo que a pessoa não tem como preencher.
    const pwHint = document.getElementById('fiflowPasswordProviderHint');
    if (pwHint) {
      let provider = String(store?._user?.authProvider || '').toLowerCase();
      if (!provider) {
        try {
          const authUser = JSON.parse(localStorage.getItem('fiflow_auth_user') || 'null');
          provider = String(authUser?.app_metadata?.provider || '').toLowerCase();
        } catch { }
      }
      if (provider === 'google') {
        pwHint.textContent = 'Você entra com o Google, então provavelmente não tem uma senha do FiFlow: deixe "Senha atual" em branco. Preencha a nova senha só se quiser também entrar com e-mail e senha; o login com o Google continua funcionando do mesmo jeito.';
        const oldPwEl = document.getElementById('sec-old-password');
        if (oldPwEl) oldPwEl.placeholder = 'Deixe em branco (login com Google)';
      }
    }

    renderSecurityTables(store, analytics);

    // Registra a sessão atual do dispositivo uma vez por carga de página
    if (!tab6.__fiflowSessionRegistered) {
      tab6.__fiflowSessionRegistered = true;
      fetch('/api/settings', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ action: 'register_session', sessionId: getOrCreateDeviceSessionId() })
      })
        .then((r) => r.json())
        .then((data) => {
          if (data?.success && state.store) {
            state.store.activeSessions = data.activeSessions;
            state.store.accessHistory = data.accessHistory;
            renderSecurityTables(state.store, getEffectiveAnalytics(state.store, state.analytics));
          }
        })
        .catch(() => { });
    }

    if (!tab6.__fiflowSecurityBound) {
      tab6.__fiflowSecurityBound = true;

      tab6.querySelectorAll('button[data-toggle-password]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const targetId = btn.getAttribute('data-toggle-password');
          const input = targetId ? document.getElementById(targetId) : null;
          if (input) input.type = input.type === 'password' ? 'text' : 'password';
        });
      });

      document.getElementById('fiflowChangePasswordForm')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const curEl = document.getElementById('sec-old-password');
        const newEl = document.getElementById('sec-new-password');
        const confEl = document.getElementById('sec-confirm-password');
        const newPass = String(newEl?.value || '');
        const confPass = String(confEl?.value || '');

        if (newPass.length < 8) {
          showToast('A nova senha deve ter no mínimo 8 caracteres.', 'error');
          newEl?.focus();
          return;
        }
        if (newPass !== confPass) {
          showToast('A confirmação da nova senha não confere.', 'error');
          confEl?.focus();
          return;
        }

        const btn = document.getElementById('fiflowChangePasswordBtn');
        if (btn) btn.disabled = true;
        try {
          const res = await fetch('/api/auth/password', {
            method: 'POST',
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
              currentPassword: String(curEl?.value || ''),
              password: newPass,
              confirmPassword: confPass
            })
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Erro ao alterar senha');
          if (curEl) curEl.value = '';
          if (newEl) newEl.value = '';
          if (confEl) confEl.value = '';
          clearStoredCache();
          await bootHydration(true);
          showToast('Senha alterada com sucesso!');
        } catch (err) {
          showToast(err.message || 'Erro ao alterar senha', 'error');
        } finally {
          if (btn) btn.disabled = false;
        }
      });

      document.getElementById('fiflowSetup2faBtn')?.addEventListener('click', async () => {
        try {
          const res = await fetch('/api/settings', {
            method: 'POST',
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ action: 'setup_2fa' })
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Erro ao iniciar 2FA');
          const box = document.getElementById('fiflow2faSetupBox');
          const secEl = document.getElementById('fiflow2faSecretDisplay');
          const uriEl = document.getElementById('fiflow2faUriInput');
          if (secEl) secEl.textContent = data.secret || '---';
          if (uriEl) uriEl.value = data.otpauthUrl || '';
          box?.classList.remove('hidden');
          document.getElementById('fiflow2faCodeInput')?.focus();
        } catch (err) {
          showToast(err.message || 'Erro ao iniciar 2FA', 'error');
        }
      });

      document.getElementById('fiflowVerify2faBtn')?.addEventListener('click', async () => {
        const code = document.getElementById('fiflow2faCodeInput')?.value || '';
        try {
          const res = await fetch('/api/settings', {
            method: 'POST',
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ action: 'verify_2fa', code })
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Código inválido');
          if (state.store) {
            state.store.securitySettings = data.securitySettings;
            state.store.accessHistory = data.accessHistory;
          }
          document.getElementById('fiflow2faSetupBox')?.classList.add('hidden');
          const recBox = document.getElementById('fiflow2faRecoveryBox');
          const recTxt = document.getElementById('fiflow2faRecoveryCodes');
          if (recTxt && Array.isArray(data.recoveryCodes)) {
            recTxt.textContent = data.recoveryCodes.join('  •  ');
            recBox?.classList.remove('hidden');
          }
          renderSecurityTables(state.store, getEffectiveAnalytics(state.store, state.analytics));
          showToast('Autenticação em duas etapas ativada!');
        } catch (err) {
          showToast(err.message || 'Erro ao verificar código 2FA', 'error');
        }
      });

      document.getElementById('fiflowDisable2faBtn')?.addEventListener('click', async () => {
        const okDisable = await confirmActionDialog({
          title: 'Desativar a autenticação em duas etapas?',
          message: 'A chave do aplicativo autenticador e os códigos de recuperação serão removidos da sua conta. Para reativar, será preciso configurar de novo e guardar novos códigos.',
          confirmLabel: 'Desativar 2FA'
        });
        if (!okDisable) return;
        try {
          const res = await fetch('/api/settings', {
            method: 'POST',
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ action: 'disable_2fa' })
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Erro ao desativar 2FA');
          if (state.store) {
            state.store.securitySettings = data.securitySettings;
            state.store.accessHistory = data.accessHistory;
          }
          document.getElementById('fiflow2faRecoveryBox')?.classList.add('hidden');
          renderSecurityTables(state.store, getEffectiveAnalytics(state.store, state.analytics));
          showToast('Autenticação em duas etapas desativada.');
        } catch (err) {
          showToast(err.message || 'Erro ao desativar 2FA', 'error');
        }
      });

      document.getElementById('fiflowRevokeOtherSessionsBtn')?.addEventListener('click', async () => {
        const okRevokeOthers = await confirmActionDialog({
          title: 'Encerrar as outras sessões?',
          message: 'Todos os outros dispositivos/navegadores serão desconectados da lista de sessões ativas e precisarão entrar de novo. Esta sessão atual continua ativa.',
          confirmLabel: 'Encerrar outras sessões'
        });
        if (!okRevokeOthers) return;
        try {
          const res = await fetch('/api/settings', {
            method: 'POST',
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
              action: 'revoke_other_sessions',
              currentSessionId: getOrCreateDeviceSessionId()
            })
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Erro ao encerrar sessões');
          if (state.store) {
            state.store.activeSessions = data.activeSessions;
            state.store.accessHistory = data.accessHistory;
          }
          renderSecurityTables(state.store, getEffectiveAnalytics(state.store, state.analytics));
          showToast('Outras sessões encerradas.');
        } catch (err) {
          showToast(err.message || 'Erro ao encerrar sessões', 'error');
        }
      });

      document.getElementById('fiflowExportMyDataBtn')?.addEventListener('click', async () => {
        try {
          const res = await fetch('/api/settings?action=export_data', {
            headers: getAuthHeaders()
          });
          const bundle = await res.json();
          if (!res.ok) throw new Error(bundle.error || 'Erro ao exportar dados');
          const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json;charset=utf-8;' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `fiflow-meus-dados-${new Date().toISOString().slice(0, 10)}.json`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
          showToast('Cópia completa dos seus dados exportada!');
        } catch (err) {
          showToast(err.message || 'Erro ao exportar seus dados', 'error');
        }
      });

      const delModal = document.getElementById('fiflowDeleteAccountModal');
      const delInput = document.getElementById('fiflowDeleteConfirmInput');
      const delConfirmBtn = document.getElementById('fiflowDeleteAccountConfirmBtn');
      const closeDelModal = () => {
        delModal?.classList.add('hidden');
        delModal?.classList.remove('flex');
      };

      document.getElementById('fiflowDeleteAccountBtn')?.addEventListener('click', () => {
        if (delInput) delInput.value = '';
        if (delConfirmBtn) {
          delConfirmBtn.disabled = true;
          delConfirmBtn.classList.add('opacity-50');
        }
        delModal?.classList.remove('hidden');
        delModal?.classList.add('flex');
        delInput?.focus();
      });
      document.getElementById('fiflowDeleteAccountClose')?.addEventListener('click', closeDelModal);
      document.getElementById('fiflowDeleteAccountCancel')?.addEventListener('click', closeDelModal);
      delModal?.addEventListener('click', (ev) => {
        if (ev.target === delModal) closeDelModal();
      });

      delInput?.addEventListener('input', () => {
        const match = String(delInput.value || '').trim().toUpperCase() === 'EXCLUIR';
        if (delConfirmBtn) {
          delConfirmBtn.disabled = !match;
          delConfirmBtn.classList.toggle('opacity-50', !match);
        }
      });

      delConfirmBtn?.addEventListener('click', async () => {
        if (String(delInput?.value || '').trim().toUpperCase() !== 'EXCLUIR') return;
        delConfirmBtn.disabled = true;
        try {
          const res = await fetch('/api/settings', {
            method: 'POST',
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ action: 'delete_account', confirmation: 'EXCLUIR' })
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Não foi possível encerrar a conta');
          global.FiFlowSupabaseAuth?.clearSession?.();
          showToast('Conta encerrada com sucesso.');
          setTimeout(() => (window.location.href = 'signin.html'), 1200);
        } catch (err) {
          showToast(err.message || 'Erro ao excluir conta', 'error');
        } finally {
          delConfirmBtn.disabled = false;
        }
      });
    }
  }

  function hydrateSettingsTerms(store) {
    const tab7 = document.getElementById('tab7');
    if (!tab7 || currentPageName() !== 'settings.html') return;

    const statusEl = document.getElementById('fiflowTermsAcceptanceStatus');
    const acceptBtn = document.getElementById('fiflowAcceptTermsBtn');
    const acceptedAt = store?.termsAcceptance?.acceptedAt || null;

    if (statusEl) {
      statusEl.textContent = acceptedAt
        ? `Aceito em ${global.FiFlowSelectors?.formatDateTimeBR ? global.FiFlowSelectors.formatDateTimeBR(acceptedAt) : acceptedAt}`
        : 'Aceite pendente';
    }
    if (acceptBtn) {
      acceptBtn.textContent = acceptedAt ? 'Aceite registrado' : 'Registrar aceite';
    }

    if (!tab7.__fiflowTermsBound) {
      tab7.__fiflowTermsBound = true;
      acceptBtn?.addEventListener('click', async () => {
        acceptBtn.disabled = true;
        try {
          const res = await fetch('/api/settings', {
            method: 'POST',
            headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ action: 'accept_terms', version: '1.0' })
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Erro ao registrar aceite');
          if (state.store) {
            state.store.termsAcceptance = data.termsAcceptance;
            state.store.accessHistory = data.accessHistory;
            writeStoredCache(state.store);
          }
          hydrateSettingsTerms(state.store);
          renderSecurityTables(state.store, getEffectiveAnalytics(state.store, state.analytics));
          showToast('Aceite dos Termos e Condições registrado!');
        } catch (err) {
          showToast(err.message || 'Erro ao registrar aceite', 'error');
        } finally {
          acceptBtn.disabled = false;
        }
      });
    }
  }

  function hydrateSettingsPage(store, analytics) {
    if (currentPageName() !== 'settings.html') return;

    // Roteamento por hash/query entre abas de Configurações
    if (!document.body.__fiflowSettingsHashApplied) {
      document.body.__fiflowSettingsHashApplied = true;
      const hashMap = {
        '#perfil': 'tab1',
        '#notificacoes': 'tab2',
        '#documentos': 'tab3',
        '#faq': 'tab5',
        '#seguranca': 'tab6',
        '#termos': 'tab7'
      };
      const qTab = new URLSearchParams(window.location.search).get('tab');
      const targetTab = hashMap[window.location.hash] || (qTab && hashMap[`#${qTab}`]) || null;
      if (targetTab) {
        const el = document.querySelector(`.tab[data-tab="${targetTab}"]`);
        if (el) el.click();
      }
    }

    // Garante subtítulo inicial do cabeçalho igual à aba ativa em Configurações
    const activeTabTitle = document.querySelector('.tab.active h4')?.textContent?.trim();
    if (activeTabTitle) {
      document.querySelectorAll('[data-fiflow-page-subtitle="true"]').forEach((el) => {
        el.textContent = activeTabTitle;
      });
    }

    hydrateSettingsPersonalInfo(store);
    hydrateSettingsNotifications(store);
    hydrateSettingsDocuments(store, analytics);
    hydrateSettingsFaq();
    hydrateSettingsSecurity(store, analytics);
    hydrateSettingsTerms(store);
  }

  // ==================== NOTIFICAÇÕES REAIS E PREFERÊNCIAS ====================
  function syncNotificationStateInMemory(notificationState, notificationPrefs) {
    if (!state.store) return;
    if (notificationState) {
      state.store.notificationState = notificationState;
      if (state.analytics?.model) state.analytics.model.notificationState = notificationState;
    }
    if (notificationPrefs) {
      state.store.notificationPrefs = notificationPrefs;
      if (state.analytics?.model) state.analytics.model.notificationPrefs = notificationPrefs;
    }
    writeStoredCache(state.store);
  }

  async function markNotificationReadState(notificationId, isRead = true) {
    if (!notificationId || !state.store) return;
    const prevIds = Array.isArray(state.store.notificationState?.readIds) ? state.store.notificationState.readIds : [];
    const nextSet = new Set(prevIds.map((x) => String(x)));
    if (isRead) nextSet.add(String(notificationId));
    else nextSet.delete(String(notificationId));
    syncNotificationStateInMemory({ readIds: Array.from(nextSet) }, null);
    const eff = getEffectiveAnalytics(state.store, state.analytics);
    hydrateHeaderAndNav(state.store, eff);
    hydrateNotificationsPage(state.store, eff);
    try {
      const res = await fetch('/api/notifications', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          action: isRead ? 'mark_read' : 'mark_unread',
          notificationId: String(notificationId)
        })
      });
      const data = await res.json();
      if (res.ok && data?.notificationState) {
        syncNotificationStateInMemory(data.notificationState, data.notificationPrefs);
      }
    } catch { }
  }

  async function markAllNotificationsRead(notificationIds = []) {
    if (!state.store) return;
    const ids = Array.isArray(notificationIds) ? notificationIds.filter(Boolean).map((x) => String(x)) : [];
    if (ids.length === 0) return;
    const prevIds = Array.isArray(state.store.notificationState?.readIds) ? state.store.notificationState.readIds : [];
    const nextSet = new Set([...prevIds.map((x) => String(x)), ...ids]);
    syncNotificationStateInMemory({ readIds: Array.from(nextSet) }, null);
    const eff = getEffectiveAnalytics(state.store, state.analytics);
    hydrateHeaderAndNav(state.store, eff);
    hydrateNotificationsPage(state.store, eff);
    try {
      const res = await fetch('/api/notifications', {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ action: 'mark_all_read', notificationIds: ids })
      });
      const data = await res.json();
      if (res.ok && data?.notificationState) {
        syncNotificationStateInMemory(data.notificationState, data.notificationPrefs);
        showToast('Todas as notificações foram marcadas como lidas.', 'success');
      }
    } catch { }
  }


  function hydrateNotificationsPage(store, analytics) {
    if (currentPageName() !== 'notifications.html') return;
    const tbody = document.getElementById('fiflow-notifications-tbody');
    if (!tbody) return;

    const allNotifs = global.FiFlowSelectors?.getNotificacoes
      ? global.FiFlowSelectors.getNotificacoes(analytics?.model || store)
      : [];
    const todayIso = getTodayCategoryPeriod() ? (global.FiFlowSelectors?.getTodayParts ? global.FiFlowSelectors.getTodayParts().iso : new Date().toISOString().slice(0, 10)) : new Date().toISOString().slice(0, 10);
    const todayPeriod = todayIso.slice(0, 7);

    const shiftDays = (iso, d) => {
      const [y, m, day] = iso.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, day + d));
      return dt.toISOString().slice(0, 10);
    };

    const filtered = allNotifs.filter((it) => {
      if (state.notiTypeFilter !== 'all' && it.type !== state.notiTypeFilter) return false;
      if (state.notiStatusFilter === 'unread' && it.read) return false;
      if (state.notiStatusFilter === 'read' && !it.read) return false;
      const d = String(it.dateStr || todayIso).slice(0, 10);
      if (state.notiPeriodFilter === 'today' && d !== todayIso) return false;
      if (state.notiPeriodFilter === '7d' && d < shiftDays(todayIso, -6)) return false;
      if (state.notiPeriodFilter === '30d' && d < shiftDays(todayIso, -29)) return false;
      if (state.notiPeriodFilter === 'month' && d.slice(0, 7) !== todayPeriod) return false;
      return true;
    });

    const summaryEl = document.getElementById('fiflow-noti-page-summary');
    if (summaryEl) {
      const unreadFiltered = filtered.filter((it) => !it.read).length;
      summaryEl.textContent = `${filtered.length} ${filtered.length === 1 ? 'notificação' : 'notificações'} • ${unreadFiltered} ${unreadFiltered === 1 ? 'não lida' : 'não lidas'}`;
    }

    const typeDropdown = document.getElementById('noti-type-filter');
    if (typeDropdown && !typeDropdown.__fiflowBound) {
      typeDropdown.__fiflowBound = true;
      typeDropdown.querySelectorAll('li[data-noti-type]').forEach((li) => {
        li.addEventListener('click', () => {
          state.notiTypeFilter = li.getAttribute('data-noti-type') || 'all';
          const lbl = document.getElementById('noti-type-label');
          if (lbl) lbl.textContent = li.textContent.trim();
          typeDropdown.classList.add('hidden');
          typeDropdown.style.display = 'none';
          hydrateNotificationsPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
        });
      });
    }

    const periodDropdown = document.getElementById('noti-period-filter');
    if (periodDropdown && !periodDropdown.__fiflowBound) {
      periodDropdown.__fiflowBound = true;
      periodDropdown.querySelectorAll('li[data-noti-period]').forEach((li) => {
        li.addEventListener('click', () => {
          state.notiPeriodFilter = li.getAttribute('data-noti-period') || 'all';
          const lbl = document.getElementById('noti-period-label');
          if (lbl) lbl.textContent = li.textContent.trim();
          periodDropdown.classList.add('hidden');
          periodDropdown.style.display = 'none';
          hydrateNotificationsPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
        });
      });
    }

    const statusDropdown = document.getElementById('noti-status-filter');
    if (statusDropdown && !statusDropdown.__fiflowBound) {
      statusDropdown.__fiflowBound = true;
      statusDropdown.querySelectorAll('li[data-noti-status]').forEach((li) => {
        li.addEventListener('click', () => {
          state.notiStatusFilter = li.getAttribute('data-noti-status') || 'all';
          const lbl = document.getElementById('noti-status-label');
          if (lbl) lbl.textContent = li.textContent.trim();
          statusDropdown.classList.add('hidden');
          statusDropdown.style.display = 'none';
          hydrateNotificationsPage(state.store, getEffectiveAnalytics(state.store, state.analytics));
        });
      });
    }

    const markAllBtn = document.getElementById('fiflowNotiPageMarkAllBtn');
    syncFloatingFiltersUi();
    if (markAllBtn) {
      markAllBtn.onclick = () => markAllNotificationsRead(filtered.map((it) => it.id));
    }

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan=\"5\" class=\"px-4 py-10 text-center text-sm text-bgray-500 dark:text-bgray-50\">Nenhuma notificação encontrada para os filtros selecionados.</td></tr>`;
    } else {
      tbody.innerHTML = filtered.map((it) => {
        const subLine = it.tx
          ? `${it.bankName || 'Conta'} • ${formatDateBR(it.dateStr)} • ${isPrivacyHidden() ? MASKED_BRL : `${it.signedDisplayAmount >= 0 ? '+' : '-'}${formatBRLRaw(Math.abs(it.signedDisplayAmount))}`}`
          : it.subtitle;
        const statusBadge = it.read
          ? `<span style=\"white-space: nowrap;\" class=\"inline-block rounded-full bg-bgray-100 px-2.5 py-0.5 text-xs font-bold text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50\">Lida</span>`
          : `<span style=\"white-space: nowrap;\" class=\"inline-block rounded-full bg-success-50 px-2.5 py-0.5 text-xs font-bold text-success-300 dark:bg-success-300/10\">Não lida</span>`;
        return `
          <tr class=\"border-b border-bgray-200 dark:border-darkblack-400\">
            <td class=\"py-4 pr-4\">
              <div class=\"flex items-start gap-3\">
                <span class=\"mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full\" style=\"background:${it.read ? '#CBD5E1' : escapeHtml(it.color || '#22C55E')}\"></span>
                <div class=\"min-w-0\">
                  <p class=\"break-words text-sm ${it.read ? 'font-medium text-bgray-700 dark:text-bgray-50' : 'font-bold text-bgray-900 dark:text-white'}\">${escapeHtml(it.title)}</p>
                  <p data-money=\"true\" class=\"mt-0.5 break-words text-xs text-bgray-500 dark:text-bgray-50\">${escapeHtml(subLine)}</p>
                </div>
              </div>
            </td>
            <td class=\"px-4 py-4\">
              <span style=\"white-space: nowrap;\" class=\"inline-block rounded-lg bg-bgray-100 px-2.5 py-1 text-xs font-semibold text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50\">${escapeHtml(it.typeLabel || it.type)}</span>
            </td>
            <td class=\"px-4 py-4 text-sm font-medium text-bgray-900 dark:text-white\" style=\"white-space: nowrap;\">${formatDateBR(it.dateStr)}</td>
            <td class=\"px-4 py-4\">${statusBadge}</td>
            <td class=\"py-4 pl-4 text-right\">
              <div class=\"inline-flex items-center justify-end gap-2\">
                <button type=\"button\" data-noti-toggle-read=\"${escapeHtml(it.id)}\" data-noti-read=\"${it.read ? 'true' : 'false'}\"
                  style=\"white-space: nowrap;\"
                  class=\"rounded-lg border border-bgray-300 px-2.5 py-1 text-xs font-semibold text-bgray-700 hover:bg-bgray-100 dark:border-darkblack-400 dark:text-white dark:hover:bg-darkblack-500\">
                  ${it.read ? 'Marcar como não lida' : 'Marcar como lida'}
                </button>
                <a href=\"${escapeHtml(it.href || 'index.html')}\" data-noti-open=\"${escapeHtml(it.id)}\"
                  style=\"white-space: nowrap;\"
                  class=\"rounded-lg border border-bgray-300 px-2.5 py-1 text-xs font-semibold text-success-300 hover:bg-bgray-100 dark:border-darkblack-400 dark:hover:bg-darkblack-500\">
                  Abrir
                </a>
              </div>
            </td>
          </tr>`;
      }).join('');

      tbody.querySelectorAll('button[data-noti-toggle-read]').forEach((btn) => {
        btn.onclick = () => {
          const id = btn.getAttribute('data-noti-toggle-read');
          const currentlyRead = btn.getAttribute('data-noti-read') === 'true';
          markNotificationReadState(id, !currentlyRead);
        };
      });
      tbody.querySelectorAll('a[data-noti-open]').forEach((a) => {
        a.onclick = () => {
          const id = a.getAttribute('data-noti-open');
          if (id) markNotificationReadState(id, true);
        };
      });
    }

    global.FiFlowPrivacy?.applyMoneyMasks?.(document.body);
  }

  function hydrateSettingsNotifications(store) {
    const tab2 = document.getElementById('tab2');
    if (!tab2 || currentPageName() !== 'settings.html') return;

    if ((window.location.hash === '#notificacoes' || new URLSearchParams(window.location.search).get('tab') === 'notificacoes') && !tab2.__fiflowAutoTabDone) {
      tab2.__fiflowAutoTabDone = true;
      const notiTab = document.querySelector('.tab[data-tab=\"tab2\"]');
      if (notiTab) notiTab.click();
    }

    const prefs = global.FiFlowSelectors?.normalizeNotificationPrefs
      ? global.FiFlowSelectors.normalizeNotificationPrefs(store?.notificationPrefs)
      : (store?.notificationPrefs || {});

    const allToggle = tab2.querySelector('[data-noti-toggle=\"all\"]');
    const indivKeys = ['lancamento_novo', 'meta_gasto', 'conta_vencer', 'relatorio_semanal'];
    const indivBtns = indivKeys.map((k) => tab2.querySelector(`[data-noti-toggle=\"${k}\"]`)).filter(Boolean);

    const syncToggleUiFromState = () => {
      const allActive = indivBtns.length > 0 && indivBtns.every((b) => b.classList.contains('active'));
      if (allToggle) {
        allToggle.classList.toggle('active', allActive);
        allToggle.setAttribute('aria-checked', allActive ? 'true' : 'false');
      }
      indivBtns.forEach((b) => {
        b.setAttribute('aria-checked', b.classList.contains('active') ? 'true' : 'false');
      });
    };

    indivKeys.forEach((k) => {
      const btn = tab2.querySelector(`[data-noti-toggle=\"${k}\"]`);
      if (btn) {
        const enabled = prefs[k]?.enabled !== false;
        btn.classList.toggle('active', enabled);
        btn.setAttribute('aria-checked', enabled ? 'true' : 'false');
      }
      const chSel = tab2.querySelector(`[data-noti-channel=\"${k}\"]`);
      if (chSel && prefs[k]?.channel) chSel.value = prefs[k].channel;
    });

    const thSel = tab2.querySelector('[data-noti-threshold=\"meta_gasto\"]');
    if (thSel) thSel.value = String(prefs.meta_gasto?.thresholdPct ?? 80);

    const leadSel = tab2.querySelector('[data-noti-lead=\"conta_vencer\"]');
    if (leadSel) leadSel.value = String(prefs.conta_vencer?.leadDays ?? 3);

    const consentLeadSel = tab2.querySelector('[data-noti-consent-lead=\"conta_vencer\"]');
    if (consentLeadSel) consentLeadSel.value = String(prefs.conta_vencer?.consentLeadDays ?? prefs.consentimento_expirando?.leadDays ?? 7);

    syncToggleUiFromState();

    const collectPrefsFromUI = (forceAllState = null) => {
      const prev = global.FiFlowSelectors?.normalizeNotificationPrefs
        ? global.FiFlowSelectors.normalizeNotificationPrefs(state.store?.notificationPrefs)
        : {};
      const isOn = (k) => {
        if (forceAllState !== null) return Boolean(forceAllState);
        const btn = tab2.querySelector(`[data-noti-toggle=\"${k}\"]`);
        return btn ? btn.classList.contains('active') : true;
      };
      const chan = (k) => tab2.querySelector(`[data-noti-channel=\"${k}\"]`)?.value === 'email' ? 'email' : 'app';
      const thresholdPct = Number(thSel?.value) || 80;
      const leadDays = Number(leadSel?.value) || 3;
      const consentLeadDays = Number(consentLeadSel?.value) || 7;
      const billOn = isOn('conta_vencer');

      return {
        lancamento_novo: { enabled: isOn('lancamento_novo'), channel: chan('lancamento_novo') },
        meta_gasto: { enabled: isOn('meta_gasto'), channel: chan('meta_gasto'), thresholdPct },
        conta_vencer: { enabled: billOn, channel: chan('conta_vencer'), leadDays, consentLeadDays },
        fatura_fechando: { enabled: billOn, channel: chan('conta_vencer'), leadDays },
        consentimento_expirando: {
          enabled: forceAllState !== null ? Boolean(forceAllState) : (prev.consentimento_expirando?.enabled !== false && billOn),
          channel: chan('conta_vencer'),
          leadDays: consentLeadDays
        },
        sincronizacao_erro: {
          enabled: forceAllState !== null ? Boolean(forceAllState) : (prev.sincronizacao_erro?.enabled !== false),
          channel: prev.sincronizacao_erro?.channel || 'app'
        },
        relatorio_semanal: { enabled: isOn('relatorio_semanal'), channel: chan('relatorio_semanal') }
      };
    };

    const persistPrefs = async (forceAllState = null, showFeedback = true) => {
      const payloadPrefs = collectPrefsFromUI(forceAllState);
      const statusEl = document.getElementById('fiflowNotiPrefsStatus');
      try {
        const res = await fetch('/api/notifications', {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ action: 'save_prefs', prefs: payloadPrefs })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Falha ao salvar preferências');
        syncNotificationStateInMemory(data.notificationState, data.notificationPrefs);
        const eff = getEffectiveAnalytics(state.store, state.analytics);
        hydrateHeaderAndNav(state.store, eff);
        if (showFeedback && statusEl) {
          statusEl.classList.remove('hidden');
          setTimeout(() => statusEl.classList.add('hidden'), 2500);
        }
      } catch (err) {
        showToast(err.message || 'Erro ao salvar preferências de notificações', 'error');
      }
    };

    if (!tab2.__fiflowNotiBound) {
      tab2.__fiflowNotiBound = true;

      if (allToggle) {
        allToggle.addEventListener('click', () => {
          // main.js já alternou .active em allToggle antes deste listener
          const turnAllOn = allToggle.classList.contains('active');
          indivBtns.forEach((b) => {
            b.classList.toggle('active', turnAllOn);
            b.setAttribute('aria-checked', turnAllOn ? 'true' : 'false');
          });
          allToggle.setAttribute('aria-checked', turnAllOn ? 'true' : 'false');
          persistPrefs(turnAllOn, true);
        });
      }

      indivBtns.forEach((b) => {
        b.addEventListener('click', () => {
          syncToggleUiFromState();
          persistPrefs(null, true);
        });
      });

      tab2.querySelectorAll('select[data-noti-channel], select[data-noti-threshold], select[data-noti-lead], select[data-noti-consent-lead]').forEach((sel) => {
        sel.addEventListener('change', () => persistPrefs(null, true));
      });

      const saveBtn = document.getElementById('fiflowSaveNotiPrefsBtn');
      if (saveBtn) {
        saveBtn.addEventListener('click', async () => {
          saveBtn.disabled = true;
          await persistPrefs(null, true);
          showToast('Preferências de notificações salvas!', 'success');
          saveBtn.disabled = false;
        });
      }
    }
  }

  // signin.html/signup.html NÃO carregam este arquivo: login, cadastro,
  // Google OAuth, toggle de senha e botão local são do fiflow-auth.js
  // (controlador dedicado). O handler legado que vivia aqui (posicional,
  // sem termos e sem usar a sessão do register) era código morto — ele só
  // executaria nestas duas páginas — e foi removido na auditoria de
  // contas novas (27/12/2026). Não reintroduzir auth neste arquivo.

  // Render por página em duas fases. Antes TODOS os hydrators rodavam em
  // toda página (bindTableControls 2x, gráficos ECharts e o dispatch que
  // dispara a análise do Radar no mesmo bloco síncrono dos KPIs), então os
  // valores do Painel só pintavam depois de tudo. Agora:
  // - Crítico (síncrono): header + KPIs + componentes da página atual.
  // - Deferred (idle, coalescido — só o mais recente roda): gráficos,
  //   filtros do Painel (popover fechado), eventos de orçamento e o
  //   fiflow:store-updated (Radar/Copiloto), sem mudar o layout final.
  // Cards Receita/Despesa/Economia + slider da carteira: Painel; distribuição
  // por instituição: Carteira. Resumo de Transações é do hydrator da tabela.
  const KPI_PAGES = new Set(['index.html', 'my-wallet.html']);
  const TABLE_CONTROL_PAGES = new Set(['index.html', 'transaction.html', 'my-wallet.html', 'bills.html', 'history.html']);
  let _deferredRenderToken = 0;

  function renderAllPageComponents(store, analytics, options = {}) {
    if (!store || !analytics) return;
    try {
      const page = currentPageName();
      const effectiveAnalytics = getEffectiveAnalytics(store, analytics);

      // --- Fase crítica: valores visíveis primeiro ---
      hydrateHeaderAndNav(store, analytics);
      // P1: personalização do Painel aplica já na fase crítica (sem flash
      // de cards que o usuário desligou).
      if (page === 'index.html') applyDashboardPreferences(store);
      if (KPI_PAGES.has(page)) {
        hydrateKPIsAndSidebarWidgets(store, effectiveAnalytics, options);
      }
      if (page === 'my-wallet.html') hydrateWalletPage(store, effectiveAnalytics);
      else if (page === 'bills.html') hydrateBillsPage(store, effectiveAnalytics);
      else if (page === 'budgets.html') hydrateBudgetsPage(store, effectiveAnalytics);
      else if (page === 'categories.html') hydrateCategoriesAndRulesPage(store, effectiveAnalytics);
      else if (page === 'integrations.html') hydrateIntegrationsPage(store, analytics);
      else if (page === 'settings.html') hydrateSettingsPage(store, analytics);
      else if (page === 'notifications.html') hydrateNotificationsPage(store, effectiveAnalytics);
      else if (page === 'calender.html') hydrateCalendarPage(effectiveAnalytics);

      // Tabela/controles 1x (hydrateTransactionTable já chama
      // bindTableControls). No Painel não há tabela e os filtros ficam num
      // popover fechado: vão p/ a fase deferred.
      if (TABLE_CONTROL_PAGES.has(page) && page !== 'index.html') {
        hydrateTransactionTable(store, effectiveAnalytics);
      }

      // --- Fase deferred: gráficos/insights/eventos em idle ---
      const token = ++_deferredRenderToken;
      const runDeferred = () => {
        if (token !== _deferredRenderToken) return; // supersedido
        try {
          if (page === 'index.html') {
            bindTableControls(analytics);
            hydrateCharts(effectiveAnalytics);
            bindDashboardPersonalize();
          }
          if (page === 'transaction.html') bindQuickAdd();
          emitBudgetThresholdEvents(effectiveAnalytics?.model || store);
          ensureInsightsLoaded();
          global.dispatchEvent(new CustomEvent('fiflow:store-updated', {
            detail: { store, analytics: effectiveAnalytics }
          }));
        } catch (err) {
          console.warn('[FiFlow Render Error]:', err.message);
        }
      };
      if (options.immediate) runDeferred();
      else scheduleIdle(runDeferred, 900);
    } catch (err) {
      console.warn('[FiFlow Render Error]:', err.message);
    }
  }

  // Fingerprint leve p/ detectar store idêntica sem stringify de 1.6MB:
  // contagens + soma de valores + último sync + ids das pontas.
  function storeFingerprint(store) {
    if (!store || typeof store !== 'object') return '';
    const txs = Array.isArray(store.transactions) ? store.transactions : [];
    const accs = Array.isArray(store.accounts) ? store.accounts : [];
    let sum = 0;
    for (const t of txs) sum += Number(t?.amount ?? t?.valor) || 0;
    const conns = Array.isArray(store._connections) ? store._connections : [];
    const connKey = conns.map((c) => [
      c.item_id || c.itemId || c.id || '', c.connection_status || c.status || '',
      c.metadata?.lastUpdatedAt || c.dataUpdatedAt || '', c.error_message || ''
    ].join(':')).join(',');
    return [txs.length, accs.length, Math.round(sum * 100),
      store.meta?.lastSyncedAt || store.meta?.lastCloudSavedAt || '',
      txs[0]?.id || '', txs[txs.length - 1]?.id || '', connKey].join('|');
  }

  async function bootHydration(forceRefresh = false) {
    const page = currentPageName();

    // Plano exibido segue os entitlements quando eles chegam/mudam
    // (refresh assíncrono do PlanGuard): re-sincroniza o cabeçalho em vez
    // de ficar com o rótulo provisório da primeira hidratação.
    if (!document.body.__fiflowPlansBadgeBound) {
      document.body.__fiflowPlansBadgeBound = true;
      window.addEventListener('fiflow:plans-updated', () => {
        if (state.store) hydrateHeaderAndNav(state.store, state.analytics);
      });
    }

    // 1. FAST PATH: Hidratação instantânea a partir de cache local (< 10ms)
    const cached = readStoredCache();
    if (cached?.store && !state.store) {
      state.store = cached.store;
      state.analytics = computeAnalytics(cached.store);
      global.PlanGuard?.syncFromStore?.(cached.store);
      renderAllPageComponents(state.store, state.analytics);
    }

    // 2. FRESH PATH: Sincronização em segundo plano com Supabase / Pluggy
    const isStale = !cached || (Date.now() - (cached.ts || 0) > 45 * 1000);
    if (!state.store || forceRefresh || isStale) {
      const renderedFingerprint = storeFingerprint(state.store);
      try {
        const store = await fetchStore(forceRefresh);
        // Sem re-render idêntico: cache local == servidor => boot 1x só.
        if (store && storeFingerprint(store) !== renderedFingerprint) {
          renderAllPageComponents(store, state.analytics);
        }
        // Entitlements deste usuário: se o PlanGuard ainda não carregou
        // (ex.: store veio sem _entitlements), busca do servidor para a
        // exibição do plano não ficar no padrão Freemium.
        if (store && global.PlanGuard && !global.PlanGuard.getSnapshot?.().loaded) {
          await global.PlanGuard.refreshEntitlements(true).catch(() => null);
          if (state.store) hydrateHeaderAndNav(state.store, state.analytics);
        }
      } catch (err) {
        console.warn('[FiFlow V2 Hydration]:', err.message);
      }
    }

    scheduleNearRealtimeOpenFinanceRefresh();
  }

  let _autoOfSyncInFlight = false;
  let _autoOfRefreshBound = false;
  const AUTO_OF_SYNC_COOLDOWN_MS = 3 * 60 * 1000;

  async function runSilentNearRealtimeOpenFinanceSync() {
    if (_autoOfSyncInFlight) return;
    if (document.visibilityState === 'hidden') return;
    const hasOfAccounts = (state.store?.accounts || []).some((a) => a && a.openFinance && !a.isDemo);
    if (!hasOfAccounts) return;

    const lastLocalTs = (() => {
      try {
        return Number(localStorage.getItem('fiflow_last_auto_of_sync_at') || 0);
      } catch {
        return 0;
      }
    })();
    const lastMetaTs = state.store?.meta?.lastSyncedAt ? Date.parse(state.store.meta.lastSyncedAt) : 0;
    const lastTs = Math.max(lastLocalTs || 0, Number.isFinite(lastMetaTs) ? lastMetaTs : 0);
    if (lastTs && Date.now() - lastTs < AUTO_OF_SYNC_COOLDOWN_MS) return;

    _autoOfSyncInFlight = true;
    try {
      localStorage.setItem('fiflow_last_auto_of_sync_at', String(Date.now()));
    } catch { }

    try {
      const res = await fetch(apiUrl('/api/pluggy/sync'), {
        method: 'POST',
        headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ triggerPluggyRefresh: true, incremental: true, fastPersist: true })
      });
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (data?.store && typeof data.store === 'object') {
        const changed = storeFingerprint(withPreservedConnections(data.store, state.store)) !== storeFingerprint(state.store);
        state.store = withPreservedConnections(data.store, state.store);
        writeStoredCache(state.store);
        // Sync sem mudança: sem recomputo de analytics nem re-render total.
        if (changed || !state.analytics) {
          state.analytics = computeAnalytics(state.store);
          renderAllPageComponents(state.store, state.analytics);
        }
        const newCount = Number(data.newTransactionsCount) || 0;
        if (newCount > 0) {
          showToast(`${newCount} ${newCount === 1 ? 'nova transação sincronizada' : 'novas transações sincronizadas'} via Open Finance.`);
        }
      }
    } catch {
      // Silencioso em background para não interromper a navegação
    } finally {
      _autoOfSyncInFlight = false;
    }
  }

  function scheduleNearRealtimeOpenFinanceRefresh() {
    if (!_autoOfRefreshBound) {
      _autoOfRefreshBound = true;
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          runSilentNearRealtimeOpenFinanceSync();
        }
      });
      setInterval(() => {
        if (document.visibilityState === 'visible') {
          runSilentNearRealtimeOpenFinanceSync();
        }
      }, 2 * 60 * 1000);
    }
    // Auto-sync em idle (antes: 1,2s fixo competindo com o boot/gráficos).
    // Cooldown de 3min dentro da função continua valendo.
    scheduleIdle(() => {
      runSilentNearRealtimeOpenFinanceSync();
    }, 6000);
  }

  function getActiveFilters() {
    const period = state.selectedPeriods && state.selectedPeriods.size === 1
      ? Array.from(state.selectedPeriods)[0]
      : (state.periodFilter && state.periodFilter !== 'multiple' ? state.periodFilter : 'all');
    const category = state.selectedCategories && state.selectedCategories.size === 1
      ? Array.from(state.selectedCategories)[0]
      : (state.categoryFilter && state.categoryFilter !== 'multiple' ? state.categoryFilter : 'all');
    return {
      period,
      category,
      type: state.typeFilter || 'all',
      origin: state.originFilter || 'all',
      amount: state.amountFilter || 'all',
      amountMin: state.amountMin,
      amountMax: state.amountMax,
      searchQuery: state.searchQuery || ''
    };
  }

  function applyFiltersFromAI(filters = {}) {
    if (!filters || typeof filters !== 'object') return;
    if (filters.reset) {
      state.selectedCategories.clear();
      state.categoryFilter = 'all';
      state.selectedPeriods.clear();
      state.periodFilter = 'all';
      state.typeFilter = 'all';
      state.originFilter = 'all';
      state.selectedAccountId = 'all';
      state.amountFilter = 'all';
      state.amountMin = null;
      state.amountMax = null;
      state.searchQuery = '';
    } else {
      if (filters.category !== undefined) {
        state.selectedCategories.clear();
        if (filters.category && filters.category !== 'all') {
          state.selectedCategories.add(filters.category);
          state.categoryFilter = filters.category;
        } else {
          state.categoryFilter = 'all';
        }
      }
      if (filters.period !== undefined) {
        state.selectedPeriods.clear();
        if (filters.period && filters.period !== 'all') {
          state.selectedPeriods.add(filters.period);
          state.periodFilter = filters.period;
        } else {
          state.periodFilter = 'all';
        }
      }
      if (filters.type !== undefined && filters.type !== null) {
        state.typeFilter = filters.type || 'all';
      }
      if (filters.searchQuery !== undefined && filters.searchQuery !== null) {
        state.searchQuery = String(filters.searchQuery);
      }
    }
    state.page = 1;

    syncCategoryCheckboxes();
    syncPeriodCheckboxes();
    const searchInput = document.getElementById('listSearch');
    if (searchInput) searchInput.value = state.searchQuery;
    const typeMap = {
      all: 'Todas as Transações',
      income: 'Receitas / Entradas (+)',
      expense: 'Despesas / Saídas (-)',
      pix: 'Somente PIX',
      credit: 'Cartão de Crédito',
      transfer: 'Transferências'
    };
    document.querySelectorAll('#trans-filter-tb').forEach((dd) => {
      const lbl = dd.parentElement?.querySelector('button span');
      if (lbl) lbl.textContent = typeMap[state.typeFilter] || 'Todas as Transações';
    });

    if (state.store && state.analytics) {
      applyFiltersAndRehydrate();
    }
  }

  function applyPrivacyRehydrate() {
    if (!state.store || !state.analytics) {
      maskInitialPlaceholdersIfHidden();
      return;
    }
    // Mesmo render escopado por página, mas imediato: gráfico/Radar não
    // podem ficar com valor visível esperando idle após ocultar valores.
    renderAllPageComponents(state.store, state.analytics, { immediate: true, preserveSlider: true });
    global.FiFlowPrivacy?.applyMoneyMasks?.(document.querySelector('main') || document.body);
  }

  global.FiFlowApp = {
    refreshData: ({ syncPluggy = false } = {}) =>
      fetchStore(true, syncPluggy).then(() => bootHydration(false)),
    openAddBankModal,
    openBillDetailDrawer,
    openBillPayableModal,
    openBudgetModal,
    openGoalModal,
    openUserCategoryModal,
    openCategoryDetailModal,
    openRuleModal,
    selectCalendarDate,
    syncCalendarSummary,
    syncAllConnections,
    syncConnectionItem,
    reconnectConnectionItem,
    disconnectConnection,
    getState: () => state,
    getAuthHeaders,
    getActiveFilters,
    applyFiltersFromAI,
    selectors: global.FiFlowSelectors,
    insights: global.FiFlowInsights,
    useProactiveFinancialInsights: global.useProactiveFinancialInsights
  };

  function initPrivacyBoot() {
    maskInitialPlaceholdersIfHidden();
    // Sem o atraso fixo de 60ms: scripts defer já executaram e o DOM está
    // pronto; valores do cache pintam no mesmo frame do boot.
    bootHydration(false);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initPrivacyBoot);
  } else {
    initPrivacyBoot();
  }

  window.addEventListener('fiflow:privacy-change', () => applyPrivacyRehydrate());

  // Reaplica dados reais nos gráficos caso o toggle de tema (desktop/mobile) troque o dataset inline
  document.addEventListener('click', (e) => {
    const toggle = e.target.closest?.('[data-fiflow-theme-toggle]');
    if (toggle && state.analytics) {
      setTimeout(() => hydrateCharts(getEffectiveAnalytics(state.store, state.analytics)), 40);
    }
  });
})(window);
