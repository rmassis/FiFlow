(function (window, document) {
  'use strict';

  const PLAN_CONFIGS = Object.freeze({
    freemium: Object.freeze({
      id: 'freemium',
      name: 'Freemium',
      tagline: 'Banco de dados em nuvem segura (Supabase)',
      monthlyPrice: 0,
      annualMonthlyEquivalent: 0,
      annualTotal: 0,
      maxBankConnections: 0,
      maxMonthlyTransactions: 200,
      aiMonthlyQuota: 0,
      byokEnabled: false,
      hasOpenFinance: false,
      hasEconomicIndicators: false,
      hasAiConsultant: false,
      hasAdvancedSimulators: false,
      highlights: [
        'Lançamentos manuais ilimitados',
        'Importação OFX/CSV até 200 transações/mês',
        'Dashboard e gráficos essenciais',
        'Banco de dados seguro em nuvem (Supabase + RLS) sincronizado em múltiplos dispositivos'
      ]
    }),
    premium: Object.freeze({
      id: 'premium',
      name: 'Premium',
      tagline: 'Open Finance automático + Indicadores',
      monthlyPrice: 14.9,
      annualMonthlyEquivalent: 9.9,
      annualTotal: 118.8,
      maxBankConnections: 3,
      maxMonthlyTransactions: null,
      aiMonthlyQuota: 0,
      byokEnabled: false,
      hasOpenFinance: true,
      hasEconomicIndicators: true,
      hasAiConsultant: false,
      hasAdvancedSimulators: false,
      highlights: [
        'Tudo do plano Freemium',
        'Importação de extratos (OFX/CSV) ilimitada',
        'Open Finance automatizado (até 3 conexões)',
        'Indicadores econômicos públicos (IPCA, Selic, CDI)'
      ]
    }),
    pro: Object.freeze({
      id: 'pro',
      name: 'Pro',
      tagline: 'Consultor IA + BYOK + Simuladores Avançados',
      monthlyPrice: 24.9,
      annualMonthlyEquivalent: 16.58,
      annualTotal: 199.0,
      maxBankConnections: 6,
      maxMonthlyTransactions: null,
      aiMonthlyQuota: 100,
      byokEnabled: true,
      hasOpenFinance: true,
      hasEconomicIndicators: true,
      hasAiConsultant: true,
      hasAdvancedSimulators: true,
      highlights: [
        'Tudo do plano Premium (até 6 conexões Open Finance)',
        'Consultor IA gerenciado (250 req/mês) ou ilimitado via BYOK',
        'Suporte BYOK: OpenAI, Anthropic, Gemini ou Ollama local',
        'Simuladores Avançados: Waterfall, Termômetro de Dívidas, Poder de Compra e Rentabilidade Real'
      ]
    })
  });

  const REFERRAL_RULES = Object.freeze({
    holdDays: 8,
    cdcWithdrawalDays: 7,
    maxFreeMonthsPerYear: 6,
    annualCapPremium: 299.4,
    annualCapPro: 599.4,
    freemiumPassDays: 30,
    referredTrialDays: 15,
    referredFirstInvoiceDiscountPct: 50,
    rewards: Object.freeze({
      premium: Object.freeze({ monthly: 49.9, annual: 99.8 }),
      pro: Object.freeze({ monthly: 99.9, annual: 199.8 })
    })
  });

  const CHECKOUT_BASE_URL = 'https://www.fiflow.com.br/#planos';

  const state = {
    loaded: false,
    loading: false,
    userId: null,
    subscription: {
      plan: 'freemium',
      billingCycle: 'monthly',
      status: 'active',
      source: 'default'
    },
    usage: {
      monthKey: '',
      ofxImportedCount: 0,
      aiManagedRequestsCount: 0,
      aiByokRequestsCount: 0
    },
    byok: {
      enabled: false,
      provider: 'openai',
      model: 'gpt-4o-mini',
      baseUrl: '',
      hasKey: false,
      maskedKey: '',
      active: false
    },
    activeOpenFinanceConnections: 0,
    allowances: {},
    referralWallet: {
      referralCode: '',
      availableBalance: 0,
      pendingBalance: 0,
      lifetimeEarned: 0,
      annualEarnedYear: new Date().getFullYear(),
      annualEarnedAmount: 0,
      annualCap: REFERRAL_RULES.annualCapPremium,
      annualRemaining: REFERRAL_RULES.annualCapPremium,
      affiliateEligible: false,
      ledger: []
    },
    referrals: [],
    billing: { provider: 'asaas', status: 'none', plan: null, cycle: null, cancelAtPeriodEnd: false },
    indicators: null,
    simulators: null,
    listeners: []
  };

  function brl(value) {
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: 'BRL'
    }).format(Number(value || 0));
  }

  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getAuthHeaders(extra) {
    const headers = Object.assign({ 'Content-Type': 'application/json' }, extra || {});
    try {
      const token =
        window.FiFlowAuth?.getAccessToken?.() ||
        localStorage.getItem('fiflow_supabase_access_token') ||
        '';
      if (token) headers.Authorization = `Bearer ${token}`;
      if (localStorage.getItem('fiflow_signed_out') === '1') {
        headers['X-FiFlow-Signed-Out'] = '1';
      }
    } catch (_) {}
    return headers;
  }

  function getCurrentPlanId() {
    const raw = String(state.subscription?.plan || 'freemium').toLowerCase();
    return PLAN_CONFIGS[raw] ? raw : 'freemium';
  }

  function getPlanConfig(planId) {
    return PLAN_CONFIGS[String(planId || '').toLowerCase()] || PLAN_CONFIGS.freemium;
  }

  function isUnlimitedSubscription() {
    return Boolean(
      state.subscription?.isUnlimited ||
      state.subscription?.activeGrant?.isUnlimited ||
      state.subscription?.source === 'plan_grant:admin_unlimited_lifetime'
    );
  }

  function getEffectivePlanConfig(planId) {
    const cfg = getPlanConfig(planId);
    if (!isUnlimitedSubscription()) return cfg;
    return {
      ...cfg,
      maxBankConnections: null,
      maxMonthlyTransactions: null,
      aiMonthlyQuota: null
    };
  }

  function emitChange() {
    state.listeners.forEach((fn) => {
      try {
        fn(getSnapshot());
      } catch (_) {}
    });
    try {
      window.dispatchEvent(new CustomEvent('fiflow:plans-updated', { detail: getSnapshot() }));
    } catch (_) {}
  }

  function getSnapshot() {
    const plan = getCurrentPlanId();
    return {
      loaded: state.loaded,
      plan,
      planConfig: getEffectivePlanConfig(plan),
      subscription: { ...state.subscription },
      usage: { ...state.usage },
      byok: { ...state.byok },
      activeOpenFinanceConnections: state.activeOpenFinanceConnections,
      allowances: { ...state.allowances },
      referralWallet: { ...state.referralWallet },
      billing: { ...state.billing },
      referrals: state.referrals.slice(),
      indicators: state.indicators,
      simulators: state.simulators
    };
  }

  // Entitlements são POR USUÁRIO: ao trocar de conta no mesmo navegador,
  // o estado volta ao padrão antes de aplicar o plano do novo usuário —
  // nunca exibe o plano (nem o Freemium provisório) da conta anterior
  // como se fosse do usuário atual.
  function bindUser(userId) {
    if (!userId) return;
    const uid = String(userId);
    if (state.userId && state.userId !== uid) {
      state.loaded = false;
      state.subscription = { plan: 'freemium', billingCycle: 'monthly', status: 'active', source: 'default' };
      state.usage = { monthKey: '', ofxImportedCount: 0, aiManagedRequestsCount: 0, aiByokRequestsCount: 0 };
      state.allowances = {};
      state.activeOpenFinanceConnections = 0;
      state.billing = { provider: 'asaas', status: 'none', plan: null, cycle: null, cancelAtPeriodEnd: false };
    }
    state.userId = uid;
  }

  function syncFromStore(storePayload) {
    bindUser(storePayload?._user?.id || null);
    const ent = storePayload?._entitlements;
    if (!ent || typeof ent !== 'object') {
      // Store sem entitlements (ex.: payload enxuto): busca do servidor
      // em vez de permanecer no padrão Freemium para um usuário Pro.
      if (state.userId && !state.loaded) refreshEntitlements(true).catch(() => null);
      return getSnapshot();
    }
    state.loaded = true;
    if (ent.subscription) state.subscription = { ...ent.subscription };
    if (ent.usage) state.usage = { ...ent.usage };
    if (ent.byok) state.byok = { ...ent.byok };
    if (typeof ent.activeOpenFinanceConnections === 'number') {
      state.activeOpenFinanceConnections = ent.activeOpenFinanceConnections;
    }
    if (ent.allowances) state.allowances = { ...ent.allowances };
    if (ent.referralWallet) state.referralWallet = { ...ent.referralWallet };
    if (Array.isArray(ent.referrals)) state.referrals = ent.referrals.slice();
    emitChange();
    return getSnapshot();
  }

  async function refreshEntitlements(force) {
    if (state.loading && !force) return getSnapshot();
    // Amarra ao dono do token atual: se a conta trocou, reseta antes de
    // buscar — a resposta é sempre do usuário do token, nunca da sessão
    // anterior que estava em memória.
    try {
      const token = window.FiFlowAuth?.getAccessToken?.()
        || window.FiFlowSupabaseAuth?.getToken?.()
        || localStorage.getItem('fiflow_access_token')
        || localStorage.getItem('fiflow_supabase_access_token') || '';
      const parts = String(token).split('.');
      if (parts.length === 3) {
        const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
        if (payload?.sub) bindUser(payload.sub);
      }
    } catch (_) {}
    state.loading = true;
    try {
      const resp = await fetch('/api/plans', {
        method: 'GET',
        headers: getAuthHeaders()
      });
      if (!resp.ok) return getSnapshot();
      const data = await resp.json().catch(() => null);
      if (data?.success) {
        state.loaded = true;
        if (data.subscription) state.subscription = { ...data.subscription };
        if (data.usage) state.usage = { ...data.usage };
        if (data.byok) state.byok = { ...data.byok };
        if (typeof data.activeOpenFinanceConnections === 'number') {
          state.activeOpenFinanceConnections = data.activeOpenFinanceConnections;
        }
        if (data.allowances) state.allowances = { ...data.allowances };
        if (data.referralWallet) state.referralWallet = { ...data.referralWallet };
        if (data.billing) state.billing = { ...data.billing };
        if (Array.isArray(data.referrals)) state.referrals = data.referrals.slice();
        emitChange();
      }
    } catch (_) {
      // fallback seguro para Freemium caso offline/não identificado
    } finally {
      state.loading = false;
    }
    return getSnapshot();
  }

  function checkFeature(featureKey, context) {
    const planId = getCurrentPlanId();
    const cfg = getEffectivePlanConfig(planId);
    const ctx = context || {};

    if (featureKey === 'openFinance') {
      if (!cfg.hasOpenFinance) {
        return {
          allowed: false,
          code: 'PLAN_UPGRADE_REQUIRED',
          requiredPlan: 'premium',
          plan: planId,
          limit: 0,
          current: 0,
          reason: 'O Open Finance automatizado está disponível a partir do plano Premium (até 3 conexões) e Pro (até 6 conexões).'
        };
      }
      const activeCount = Number(
        ctx.activeConnections != null ? ctx.activeConnections : state.activeOpenFinanceConnections
      );
      const isReauth = Boolean(ctx.existingItemId);
      if (!isReauth && cfg.maxBankConnections !== null && activeCount >= cfg.maxBankConnections) {
        return {
          allowed: false,
          code: 'OPEN_FINANCE_CONNECTION_LIMIT',
          requiredPlan: planId === 'premium' ? 'pro' : null,
          plan: planId,
          limit: cfg.maxBankConnections,
          current: activeCount,
          reason:
            planId === 'premium'
              ? `Você atingiu o limite de ${cfg.maxBankConnections} conexões bancárias do plano Premium. Faça upgrade para o Pro e conecte até 6 instituições.`
              : `Você atingiu o teto máximo de ${cfg.maxBankConnections} conexões bancárias ativas do plano Pro.`
        };
      }
      return { allowed: true, plan: planId, limit: cfg.maxBankConnections, current: activeCount };
    }

    if (featureKey === 'ofxImport') {
      const txToImport = Math.max(0, Number(ctx.incomingCount || 0));
      if (cfg.maxMonthlyTransactions === null) {
        return { allowed: true, plan: planId, limit: null, current: state.usage.ofxImportedCount || 0 };
      }
      const used = Number(state.usage.ofxImportedCount || 0);
      if (used + txToImport > cfg.maxMonthlyTransactions) {
        return {
          allowed: false,
          code: 'OFX_MONTHLY_LIMIT_REACHED',
          requiredPlan: 'premium',
          plan: planId,
          limit: cfg.maxMonthlyTransactions,
          current: used,
          incoming: txToImport,
          reason: `O plano Freemium permite importar até ${cfg.maxMonthlyTransactions} transações OFX/CSV por mês (usadas: ${used}, arquivo: ${txToImport}).`
        };
      }
      return {
        allowed: true,
        plan: planId,
        limit: cfg.maxMonthlyTransactions,
        current: used,
        remaining: Math.max(0, cfg.maxMonthlyTransactions - used)
      };
    }

    if (featureKey === 'economicIndicators') {
      if (!cfg.hasEconomicIndicators) {
        return {
          allowed: false,
          code: 'PLAN_UPGRADE_REQUIRED',
          requiredPlan: 'premium',
          plan: planId,
          reason: 'Os indicadores econômicos (IPCA, Selic e CDI) são liberados a partir do plano Premium.'
        };
      }
      return { allowed: true, plan: planId };
    }

    if (featureKey === 'aiConsultant') {
      if (!cfg.hasAiConsultant) {
        return {
          allowed: false,
          code: 'PLAN_UPGRADE_REQUIRED',
          requiredPlan: 'pro',
          plan: planId,
          reason: 'O Consultor IA FiFlow com diagnóstico financeiro e suporte a BYOK é exclusivo do plano Pro.'
        };
      }
      if (state.byok?.active) {
        return { allowed: true, plan: planId, mode: 'byok', limit: null };
      }
      const used = Number(state.usage.aiManagedRequestsCount || 0);
      if (cfg.aiMonthlyQuota !== null && used >= cfg.aiMonthlyQuota) {
        return {
          allowed: false,
          code: 'AI_MONTHLY_QUOTA_REACHED',
          requiredPlan: 'pro',
          plan: planId,
          limit: cfg.aiMonthlyQuota,
          current: used,
          byokEligible: true,
          reason: `Você atingiu a cota mensal de ${cfg.aiMonthlyQuota} requisições na IA gerenciada. Conecte sua própria chave (BYOK — OpenAI, Anthropic, Gemini ou Ollama local) para usar sem limites.`
        };
      }
      return {
        allowed: true,
        plan: planId,
        mode: 'managed',
        limit: cfg.aiMonthlyQuota,
        current: used
      };
    }

    if (featureKey === 'advancedSimulators') {
      if (!cfg.hasAdvancedSimulators) {
        return {
          allowed: false,
          code: 'PLAN_UPGRADE_REQUIRED',
          requiredPlan: 'pro',
          plan: planId,
          reason: 'Os Simuladores Avançados (Waterfall, Termômetro de Dívidas, Poder de Compra e Rentabilidade Real) são exclusivos do plano Pro.'
        };
      }
      return { allowed: true, plan: planId };
    }

    return { allowed: true, plan: planId };
  }

  function showToast(msg, type) {
    if (typeof window.showToast === 'function') {
      window.showToast(msg, type || 'info');
      return;
    }
    try {
      const el = document.createElement('div');
      el.className = 'fixed bottom-5 right-5 z-[9999] rounded-xl bg-darkblack-700 px-4 py-3 text-sm font-medium text-white shadow-xl';
      el.textContent = msg;
      document.body.appendChild(el);
      setTimeout(() => el.remove(), 4200);
    } catch (_) {}
  }

  function ensureModalRoot() {
    if (!document.getElementById('fiflowPlanGuardModalStyles')) {
      const style = document.createElement('style');
      style.id = 'fiflowPlanGuardModalStyles';
      style.textContent = `
        #fiflowPlanGuardModal { position: fixed; inset: 0; z-index: 99999; background: rgba(15, 23, 42, 0.62); backdrop-filter: blur(4px); padding: 20px; align-items: center; justify-content: center; }
        #fiflowPlanGuardModal.hidden { display: none !important; }
        #fiflowPlanGuardModal.flex { display: flex !important; }
        #fiflowPlanGuardModalCard { position: relative; z-index: 1; width: 100%; max-width: 980px; max-height: 90vh; overflow-y: auto; border-radius: 18px; border: 1px solid #E5E7EB; background: #FFFFFF; padding: 24px; box-shadow: 0 24px 60px rgba(0, 0, 0, 0.24); }
        html.dark #fiflowPlanGuardModalCard, .dark #fiflowPlanGuardModalCard { background: #1D1E24; border-color: #2E323D; color: #F9FAFB; }
        .ff-pg-grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
        .ff-pg-grid-4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; }
        .ff-pg-grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
        @media (max-width: 820px) {
          .ff-pg-grid-3, .ff-pg-grid-4, .ff-pg-grid-2 { grid-template-columns: 1fr; }
        }
      `;
      document.head.appendChild(style);
    }

    let modal = document.getElementById('fiflowPlanGuardModal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'fiflowPlanGuardModal';
    modal.className = 'hidden';
    modal.innerHTML = `
      <div id="fiflowPlanGuardModalCard">
        <div class="flex items-start justify-between gap-4 border-b border-bgray-200 pb-4 dark:border-darkblack-400">
          <div>
            <span id="ffPlanModalEyebrow" class="inline-flex items-center gap-1.5 rounded-full bg-success-50 px-3 py-1 text-xs font-semibold text-success-400 dark:bg-darkblack-500">Planos, Limites & Indique e Ganhe</span>
            <h3 id="ffPlanModalTitle" class="mt-2 text-xl font-bold text-bgray-900 dark:text-white">Seu Plano FiFlow</h3>
            <p id="ffPlanModalSubtitle" class="mt-1 text-sm text-bgray-600 dark:text-bgray-300"></p>
          </div>
          <button type="button" data-ff-plan-close class="flex h-9 w-9 items-center justify-center rounded-lg border border-bgray-200 text-bgray-600 hover:bg-bgray-100 dark:border-darkblack-400 dark:text-bgray-300 dark:hover:bg-darkblack-500" aria-label="Fechar modal">✕</button>
        </div>
        <div id="ffPlanModalTabs" class="mt-4 flex flex-wrap gap-2 border-b border-bgray-200 pb-3 dark:border-darkblack-400">
          <button type="button" data-ff-tab="plan" class="rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors">Meu Plano & Upgrade</button>
          <button type="button" data-ff-tab="referral" class="rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors">Indique e Ganhe</button>
          <button type="button" data-ff-tab="byok" class="rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors">Consultor IA (BYOK)</button>
          <button type="button" data-ff-tab="simulators" class="rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors">Indicadores & Simuladores</button>
        </div>
        <div id="ffPlanModalBody" class="mt-5"></div>
      </div>
    `;
    modal.addEventListener('click', (ev) => {
      if (ev.target === modal || ev.target.closest('[data-ff-plan-close]')) {
        modal.classList.add('hidden');
        modal.classList.remove('flex');
      }
    });
    document.body.appendChild(modal);
    return modal;
  }

  let activeModalTab = 'plan';
  let activeBillingCycle = 'annual';
  let activeBlockedContext = null;

  function renderModalTabButtons(modal) {
    modal.querySelectorAll('[data-ff-tab]').forEach((btn) => {
      const isActive = btn.getAttribute('data-ff-tab') === activeModalTab;
      btn.className = isActive
        ? 'rounded-lg bg-success-300 px-3.5 py-2 text-sm font-semibold text-white transition-colors'
        : 'rounded-lg bg-bgray-100 px-3.5 py-2 text-sm font-semibold text-bgray-700 hover:bg-bgray-200 dark:bg-darkblack-500 dark:text-bgray-200 dark:hover:bg-darkblack-400 transition-colors';
      btn.onclick = () => {
        activeModalTab = btn.getAttribute('data-ff-tab');
        renderModalContent(modal);
      };
    });
  }

  function renderPlanTab() {
    const currentId = getCurrentPlanId();
    const usedOfx = Number(state.usage.ofxImportedCount || 0);
    const ofxCap = getEffectivePlanConfig(currentId).maxMonthlyTransactions;
    const bankCap = getEffectivePlanConfig(currentId).maxBankConnections;
    const aiCap = getEffectivePlanConfig(currentId).aiMonthlyQuota;
    const usedAi = Number(state.usage.aiManagedRequestsCount || 0);

    const blockedHtml = activeBlockedContext?.reason
      ? `<div class="mb-5 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200">
          <div class="font-bold">Recurso protegido pelo plano atual (${esc(getPlanConfig(currentId).name)})</div>
          <p class="mt-1">${esc(activeBlockedContext.reason)}</p>
        </div>`
      : '';

    const cycleButtons = `
      <div class="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-bgray-100 p-3 dark:bg-darkblack-500">
        <div class="text-xs text-bgray-600 dark:text-bgray-300">
          <span class="font-semibold text-bgray-900 dark:text-white">Uso no ciclo atual:</span>
          OFX/CSV ${usedOfx}${ofxCap === null ? ' (ilimitado)' : `/${ofxCap}`} •
          Open Finance ${state.activeOpenFinanceConnections}${bankCap === null ? ' (ilimitado)' : `/${bankCap}`} •
          IA ${state.byok?.active ? 'BYOK ilimitado' : aiCap === null ? `${usedAi} (ilimitado)` : `${usedAi}/${aiCap}`}
        </div>
        <div class="inline-flex rounded-lg bg-white p-1 shadow-sm dark:bg-darkblack-600">
          <button type="button" data-ff-cycle="monthly" class="rounded-md px-3 py-1.5 text-xs font-semibold ${activeBillingCycle === 'monthly' ? 'bg-success-300 text-white' : 'text-bgray-600 dark:text-bgray-300'}">Mensal</button>
          <button type="button" data-ff-cycle="annual" class="rounded-md px-3 py-1.5 text-xs font-semibold ${activeBillingCycle === 'annual' ? 'bg-success-300 text-white' : 'text-bgray-600 dark:text-bgray-300'}">Anual (20% OFF)</button>
        </div>
      </div>
    `;

    const cards = ['freemium', 'premium', 'pro']
      .map((id) => {
        const cfg = PLAN_CONFIGS[id];
        const isCurrent = id === currentId;
        const price =
          id === 'freemium'
            ? 0
            : activeBillingCycle === 'annual'
              ? cfg.annualMonthlyEquivalent
              : cfg.monthlyPrice;
        const subNote =
          id === 'freemium'
            ? 'Grátis para sempre em nuvem segura'
            : activeBillingCycle === 'annual'
              ? `Cobrança anual de ${brl(cfg.annualTotal)}`
              : 'Cobrança mensal sem fidelidade';


        return `
          <div class="flex flex-col justify-between rounded-2xl border p-5 ${isCurrent ? 'border-success-300 bg-success-50/40 dark:border-success-300 dark:bg-darkblack-500' : 'border-bgray-200 bg-white dark:border-darkblack-400 dark:bg-darkblack-600'}">
            <div>
              <div class="flex items-center justify-between gap-2">
                <h4 class="text-lg font-bold text-bgray-900 dark:text-white">${esc(cfg.name)}</h4>
                ${isCurrent ? '<span class="rounded-full bg-success-300 px-2.5 py-0.5 text-[11px] font-bold text-white">Plano Atual</span>' : id === 'pro' ? '<span class="rounded-full bg-bgray-900 px-2.5 py-0.5 text-[11px] font-bold text-white dark:bg-white dark:text-bgray-900">Mais Completo</span>' : ''}
              </div>
              <p class="mt-1 text-xs text-bgray-600 dark:text-bgray-300">${esc(cfg.tagline)}</p>
              <div class="mt-4">
                <div class="text-2xl font-extrabold text-bgray-900 dark:text-white">${brl(price)}<span class="text-xs font-medium text-bgray-500">${id === 'freemium' ? '' : '/mês'}</span></div>
                <div class="mt-0.5 text-[11px] text-bgray-500 dark:text-bgray-400">${esc(subNote)}</div>
              </div>
              <ul class="mt-4 space-y-2 text-xs text-bgray-700 dark:text-bgray-200">
                ${cfg.highlights.map((item) => `<li class="flex items-start gap-2"><span class="mt-0.5 text-success-300">✓</span><span>${esc(item)}</span></li>`).join('')}
              </ul>
            </div>
            <div class="mt-5 pt-3">
              ${
                isCurrent
                  ? '<button type="button" disabled class="w-full rounded-xl border border-success-300/40 bg-success-50 py-2.5 text-xs font-bold text-success-400 dark:bg-darkblack-600">Plano Ativo</button>' + (state.billing?.provider === 'asaas' && state.billing?.status === 'canceling'
                      ? '<div class="mt-2 text-center text-[11px] text-bgray-500">Renovação cancelada: ativo até o fim do período pago.</div>'
                      : state.billing?.provider === 'asaas' && ['active', 'past_due'].includes(state.billing?.status)
                        ? '<button type="button" data-ff-cancel-billing class="mt-2 w-full rounded-xl border border-bgray-200 py-2 text-[11px] font-semibold text-bgray-500 hover:text-bgray-700 dark:border-darkblack-400">Cancelar renovação</button>'
                        : '')
                  : id === 'freemium'
                    ? '<span class="block text-center text-[11px] text-bgray-500">Plano base gratuito em nuvem segura</span>'
                    : `<button type="button" data-ff-checkout="${esc(id)}" class="block w-full rounded-xl bg-success-300 py-2.5 text-center text-xs font-bold text-white hover:bg-success-400 transition-colors">Assinar ${esc(cfg.name)}</button>`
              }
            </div>
          </div>
        `;
      })
      .join('');

    return `${blockedHtml}${cycleButtons}<div class="ff-pg-grid-3">${cards}</div>`;
  }

  function renderReferralTab() {
    const w = state.referralWallet || {};
    const code = w.referralCode || 'FIFLOW-CARREGANDO';
    const shareLink = `https://www.fiflow.com.br/?ref=${encodeURIComponent(code)}#planos`;
    const rows = (state.referrals || []).slice(0, 10);

    return `
      <div class="ff-pg-grid-4">
        <div class="rounded-xl border border-bgray-200 p-4 dark:border-darkblack-400">
          <div class="text-xs text-bgray-500">Crédito Disponível</div>
          <div class="mt-1 text-xl font-bold text-success-400">${brl(w.availableBalance)}</div>
        </div>
        <div class="rounded-xl border border-bgray-200 p-4 dark:border-darkblack-400">
          <div class="text-xs text-bgray-500">Em Carência (D+8)</div>
          <div class="mt-1 text-xl font-bold text-amber-600">${brl(w.pendingBalance)}</div>
        </div>
        <div class="rounded-xl border border-bgray-200 p-4 dark:border-darkblack-400">
          <div class="text-xs text-bgray-500">Acumulado no Ano</div>
          <div class="mt-1 text-xl font-bold text-bgray-900 dark:text-white">${brl(w.annualEarnedAmount)}</div>
          <div class="mt-0.5 text-[11px] text-bgray-500">Teto: ${brl(w.annualCap)} (6 meses)</div>
        </div>
        <div class="rounded-xl border border-bgray-200 p-4 dark:border-darkblack-400">
          <div class="text-xs text-bgray-500">Seu Código</div>
          <div class="mt-1 text-base font-extrabold tracking-wide text-bgray-900 dark:text-white">${esc(code)}</div>
        </div>
      </div>

      <div class="mt-4 rounded-xl border border-bgray-200 bg-bgray-100/60 p-4 dark:border-darkblack-400 dark:bg-darkblack-500">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div class="text-sm font-bold text-bgray-900 dark:text-white">Seu link exclusivo de indicação</div>
            <div class="mt-0.5 text-xs text-bgray-600 dark:text-bgray-300">
              Indicado ganha <strong>15 dias grátis</strong> (ou 50% OFF na 1ª fatura). Você ganha <strong>R$ 14,90</strong> (Premium), <strong>R$ 24,90</strong> (Pro) ou <strong>o dobro no plano Anual</strong> (R$ 29,80 / R$ 49,80).
            </div>
          </div>
          <button type="button" id="ffCopyReferralBtn" class="rounded-xl bg-success-300 px-4 py-2 text-xs font-bold text-white hover:bg-success-400">Copiar Link</button>
        </div>
        <input id="ffReferralLinkInput" type="text" readonly value="${esc(shareLink)}" class="mt-3 w-full rounded-lg border border-bgray-200 bg-white px-3 py-2 text-xs text-bgray-700 dark:border-darkblack-400 dark:bg-darkblack-600 dark:text-bgray-200" />
        <p class="mt-2 text-[11px] text-bgray-500 dark:text-bgray-400">
          Governança D+8 (Art. 49 CDC): créditos permanecem como <strong>PENDING</strong> até a compensação da 1ª fatura pós-trial + 8 dias corridos. Freemium com saldo suficiente ativa 30 dias automaticamente; assinantes recebem abatimento automático na renovação.
          ${w.affiliateEligible ? '<strong class="text-amber-600"> Você atingiu o teto anual de 6 meses grátis e já está elegível ao Programa de Afiliados/Parceiros via Pix/Asaas.</strong>' : ''}
        </p>
      </div>

      <div class="mt-4">
        <h5 class="text-sm font-bold text-bgray-900 dark:text-white">Histórico de Indicações</h5>
        ${
          rows.length === 0
            ? '<p class="mt-2 rounded-xl border border-dashed border-bgray-200 p-4 text-xs text-bgray-500 dark:border-darkblack-400">Nenhuma indicação registrada até o momento. Compartilhe seu link acima para começar a acumular créditos.</p>'
            : `<div class="mt-2 overflow-x-auto rounded-xl border border-bgray-200 dark:border-darkblack-400">
                <table class="w-full text-left text-xs">
                  <thead class="bg-bgray-100 text-bgray-600 dark:bg-darkblack-500 dark:text-bgray-300">
                    <tr><th class="px-3 py-2">Indicado</th><th class="px-3 py-2">Plano</th><th class="px-3 py-2">Crédito</th><th class="px-3 py-2">Status</th><th class="px-3 py-2">Liberação (D+8)</th></tr>
                  </thead>
                  <tbody>
                    ${rows
                      .map(
                        (r) => `<tr class="border-t border-bgray-200 dark:border-darkblack-400">
                          <td class="px-3 py-2">${esc(r.referredEmail || r.referredUserId || 'Convidado')}</td>
                          <td class="px-3 py-2 uppercase">${esc(r.subscribedPlan)} (${esc(r.billingCycle === 'annual' ? 'Anual' : 'Mensal')})</td>
                          <td class="px-3 py-2 font-semibold">${brl(r.rewardAmount)}</td>
                          <td class="px-3 py-2 font-semibold">${esc(r.status)}</td>
                          <td class="px-3 py-2">${(r.releaseAt || r.eligibleAt) ? esc(String(r.releaseAt || r.eligibleAt).slice(0, 10)) : '—'}</td>
                        </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </div>
    `;
  }

  function renderByokTab() {
    const cfg = getEffectivePlanConfig(getCurrentPlanId());
    const b = state.byok || {};
    if (!cfg.byokEnabled) {
      return `
        <div class="rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-900 dark:border-amber-700/60 dark:bg-darkblack-500 dark:text-amber-200">
          <div class="font-bold">BYOK (Bring Your Own Key) é exclusivo do Plano Pro</div>
          <p class="mt-1 text-xs">No Plano Pro, além da cota gerenciada de 250 requisições/mês, você pode conectar sua própria chave da OpenAI, Anthropic, Gemini ou servidor Ollama local para uso ilimitado.</p>
          <button type="button" id="ffGoUpgradeFromByok" class="mt-4 rounded-xl bg-success-300 px-4 py-2 text-xs font-bold text-white">Ver Planos e Fazer Upgrade</button>
        </div>
      `;
    }

    return `
      <form id="ffByokForm" class="space-y-4">
        <div class="rounded-xl bg-bgray-100 p-4 text-xs text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-200">
          Configure sua própria chave de API para ignorar o teto mensal da IA gerenciada (${Number(state.usage.aiManagedRequestsCount || 0)}${cfg.aiMonthlyQuota === null ? ' usadas no mês; IA gerenciada ilimitada nesta concessão' : `/${cfg.aiMonthlyQuota} usadas no mês`}).
          ${b.hasKey ? `<div class="mt-1 font-semibold text-success-400">Chave atual salva: ${esc(b.maskedKey || '••••••••')} (${esc(b.provider)} / ${esc(b.model)})</div>` : ''}
        </div>
        <label class="flex items-center gap-2 text-sm font-semibold text-bgray-900 dark:text-white">
          <input type="checkbox" id="ffByokEnabled" ${b.enabled ? 'checked' : ''} class="h-4 w-4 rounded accent-success-300" />
          Ativar modo BYOK (usar minha própria chave/endpoint no Consultor IA)
        </label>
        <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label class="mb-1 block text-xs font-semibold text-bgray-600 dark:text-bgray-300">Provedor</label>
            <select id="ffByokProvider" class="w-full rounded-xl border border-bgray-200 bg-white px-3 py-2.5 text-sm dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white">
              <option value="openai" ${b.provider === 'openai' ? 'selected' : ''}>OpenAI</option>
              <option value="anthropic" ${b.provider === 'anthropic' ? 'selected' : ''}>Anthropic (Claude)</option>
              <option value="gemini" ${b.provider === 'gemini' ? 'selected' : ''}>Google Gemini</option>
              <option value="ollama" ${b.provider === 'ollama' ? 'selected' : ''}>Ollama Local</option>
            </select>
          </div>
          <div>
            <label class="mb-1 block text-xs font-semibold text-bgray-600 dark:text-bgray-300">Modelo</label>
            <input id="ffByokModel" type="text" value="${esc(b.model || 'gpt-4o-mini')}" placeholder="ex: gpt-4o-mini, claude-3-5-sonnet-latest, gemini-2.5-flash" class="w-full rounded-xl border border-bgray-200 bg-white px-3 py-2.5 text-sm dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" />
          </div>
        </div>
        <div>
          <label class="mb-1 block text-xs font-semibold text-bgray-600 dark:text-bgray-300">API Key (deixe em branco para manter a chave atual)</label>
          <input id="ffByokApiKey" type="password" autocomplete="off" placeholder="${b.hasKey ? '•••••••• (salva no servidor)' : 'sk-...'}" class="w-full rounded-xl border border-bgray-200 bg-white px-3 py-2.5 text-sm dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" />
        </div>
        <div>
          <label class="mb-1 block text-xs font-semibold text-bgray-600 dark:text-bgray-300">Base URL (opcional — obrigatório para Ollama local)</label>
          <input id="ffByokBaseUrl" type="url" value="${esc(b.baseUrl || '')}" placeholder="http://localhost:11434/v1/chat/completions" class="w-full rounded-xl border border-bgray-200 bg-white px-3 py-2.5 text-sm dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" />
        </div>
        <div class="flex flex-wrap items-center gap-3">
          <button type="submit" class="rounded-xl bg-success-300 px-5 py-2.5 text-xs font-bold text-white hover:bg-success-400">Salvar Configuração BYOK</button>
          ${b.hasKey ? '<button type="button" id="ffByokClearBtn" class="rounded-xl border border-bgray-300 px-4 py-2.5 text-xs font-semibold text-bgray-700 dark:border-darkblack-400 dark:text-bgray-200">Remover Chave</button>' : ''}
        </div>
      </form>
    `;
  }

  function renderSimulatorsTab(modal) {
    const indCheck = checkFeature('economicIndicators');
    const simCheck = checkFeature('advancedSimulators');

    if (!indCheck.allowed && !simCheck.allowed) {
      return `
        <div class="rounded-xl border border-amber-300 bg-amber-50 p-5 text-sm text-amber-900 dark:border-amber-700/60 dark:bg-darkblack-500 dark:text-amber-200">
          <div class="font-bold">Indicadores Econômicos e Simuladores Avançados bloqueados no plano ${esc(getPlanConfig(getCurrentPlanId()).name)}</div>
          <p class="mt-1 text-xs">Indicadores IPCA, Selic e CDI são liberados a partir do plano Premium. Simuladores Avançados (Waterfall, Termômetro de Dívidas, Poder de Compra e Rentabilidade Real) são exclusivos do plano Pro.</p>
        </div>
      `;
    }

    const ind = state.indicators;
    const sim = state.simulators;

    if ((indCheck.allowed && !ind) || (simCheck.allowed && !sim)) {
      Promise.all([
        indCheck.allowed && !ind
          ? fetch('/api/plans?action=indicators', { headers: getAuthHeaders() })
              .then((r) => (r.ok ? r.json() : null))
              .then((d) => {
                if (d?.indicators) state.indicators = d.indicators;
              })
              .catch(() => {})
          : Promise.resolve(),
        simCheck.allowed && !sim
          ? fetch('/api/plans?action=simulators', { headers: getAuthHeaders() })
              .then((r) => (r.ok ? r.json() : null))
              .then((d) => {
                if (d?.simulators) state.simulators = d.simulators;
              })
              .catch(() => {})
          : Promise.resolve()
      ]).then(() => {
        if (activeModalTab === 'simulators' && !modal.classList.contains('hidden')) {
          renderModalContent(modal);
        }
      });
      return '<p class="text-sm text-bgray-500">Calculando indicadores econômicos e simuladores em tempo real...</p>';
    }

    const indicatorsHtml = indCheck.allowed && state.indicators
      ? `<div class="ff-pg-grid-4">
          <div class="rounded-xl border border-bgray-200 p-3 dark:border-darkblack-400"><div class="text-xs text-bgray-500">Selic (a.a.)</div><div class="mt-1 text-lg font-bold text-bgray-900 dark:text-white">${Number(state.indicators.selicAnnualPct || 0).toFixed(2)}%</div></div>
          <div class="rounded-xl border border-bgray-200 p-3 dark:border-darkblack-400"><div class="text-xs text-bgray-500">CDI (a.a.)</div><div class="mt-1 text-lg font-bold text-bgray-900 dark:text-white">${Number(state.indicators.cdiAnnualPct || 0).toFixed(2)}%</div></div>
          <div class="rounded-xl border border-bgray-200 p-3 dark:border-darkblack-400"><div class="text-xs text-bgray-500">IPCA (12m)</div><div class="mt-1 text-lg font-bold text-bgray-900 dark:text-white">${Number(state.indicators.ipca12mPct || 0).toFixed(2)}%</div></div>
          <div class="rounded-xl border border-bgray-200 p-3 dark:border-darkblack-400"><div class="text-xs text-bgray-500">Poupança (mês)</div><div class="mt-1 text-lg font-bold text-bgray-900 dark:text-white">${Number(state.indicators.poupancaMonthlyPct || 0).toFixed(2)}%</div></div>
        </div>`
      : '';

    const s = state.simulators;
    const simulatorsHtml = simCheck.allowed && s
      ? `<div class="mt-4 ff-pg-grid-2">
          <div class="rounded-xl border border-bgray-200 p-4 dark:border-darkblack-400">
            <div class="text-xs font-bold uppercase text-bgray-500">Waterfall de Caixa (${esc(s.period || 'mês atual')})</div>
            <div class="mt-2 space-y-1 text-xs">
              <div class="flex justify-between"><span>Receitas</span><strong>${brl(s.waterfall?.income)}</strong></div>
              <div class="flex justify-between"><span>Despesas</span><strong class="text-rose-500">-${brl(s.waterfall?.expenses)}</strong></div>
              <div class="flex justify-between border-t border-bgray-200 pt-1 dark:border-darkblack-400"><span>Saldo Líquido</span><strong class="text-success-400">${brl(s.waterfall?.netCashflow)}</strong></div>
            </div>
          </div>
          <div class="rounded-xl border border-bgray-200 p-4 dark:border-darkblack-400">
            <div class="text-xs font-bold uppercase text-bgray-500">Termômetro de Dívidas</div>
            <div class="mt-2 text-lg font-bold text-bgray-900 dark:text-white">${esc(s.debtThermometer?.status || 'SAUDAVEL')} (${Number(s.debtThermometer?.commitmentRatioPct || 0).toFixed(1)}%)</div>
            <div class="mt-1 text-xs text-bgray-500">Saldo líquido em conta: ${brl(s.debtThermometer?.liquidAccountsTotal)} • Faturas/Dívidas: ${brl(s.debtThermometer?.debtTotal)}</div>
          </div>
          <div class="rounded-xl border border-bgray-200 p-4 dark:border-darkblack-400">
            <div class="text-xs font-bold uppercase text-bgray-500">Poder de Compra (vs IPCA)</div>
            <div class="mt-2 text-lg font-bold text-bgray-900 dark:text-white">${brl(s.purchasingPower?.realValueIn12Months)}</div>
            <div class="mt-1 text-xs text-bgray-500">Erosão projetada em 12 meses: -${brl(s.purchasingPower?.projectedInflationLoss12m)}</div>
          </div>
          <div class="rounded-xl border border-bgray-200 p-4 dark:border-darkblack-400">
            <div class="text-xs font-bold uppercase text-bgray-500">Rentabilidade Real (CDI vs IPCA)</div>
            <div class="mt-2 text-lg font-bold text-success-400">${Number(s.realProfitability?.realAnnualYieldPct || 0).toFixed(2)}% a.a.</div>
            <div class="mt-1 text-xs text-bgray-500">Ganho real estimado em 12m: ${brl(s.realProfitability?.projectedRealGain12m)}</div>
          </div>
        </div>`
      : `<div class="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900 dark:border-amber-700/60 dark:bg-darkblack-500 dark:text-amber-200">
          Os Simuladores Avançados (Waterfall, Termômetro de Dívidas, Poder de Compra e Rentabilidade Real) exigem o Plano Pro.
        </div>`;

    return `${indicatorsHtml}${simulatorsHtml}`;
  }

  function renderModalContent(modal) {
    renderModalTabButtons(modal);
    const body = modal.querySelector('#ffPlanModalBody');
    const title = modal.querySelector('#ffPlanModalTitle');
    const subtitle = modal.querySelector('#ffPlanModalSubtitle');
    const cfg = getPlanConfig(getCurrentPlanId());

    title.textContent = `Plano ${cfg.name} • FiFlow`;
    subtitle.textContent = `${cfg.tagline}. Saldo de indicação disponível: ${brl(state.referralWallet?.availableBalance)}.`;

    if (activeModalTab === 'plan') {
      body.innerHTML = renderPlanTab();
      body.querySelectorAll('[data-ff-cycle]').forEach((btn) => {
        btn.onclick = () => {
          activeBillingCycle = btn.getAttribute('data-ff-cycle');
          renderModalContent(modal);
        };
      });
      body.querySelectorAll('[data-ff-checkout]').forEach((btn) => {
        btn.onclick = async () => {
          const plan = btn.getAttribute('data-ff-checkout');
          btn.disabled = true;
          const original = btn.textContent;
          btn.textContent = 'Gerando cobrança…';
          try {
            const resp = await fetch('/api/plans', {
              method: 'POST',
              headers: getAuthHeaders(),
              body: JSON.stringify({ action: 'billing_checkout', plan, billingCycle: activeBillingCycle })
            });
            const data = await resp.json().catch(() => ({}));
            if (!resp.ok || !data.checkoutUrl) {
              showToast(data.error || 'Não foi possível gerar a cobrança agora.', 'error');
              btn.disabled = false;
              btn.textContent = original;
              return;
            }
            showToast('Cobrança gerada! Conclua o pagamento para ativar o plano.', 'success');
            window.open(data.checkoutUrl, '_blank', 'noopener');
          } catch (_) {
            showToast('Falha de conexão ao gerar a cobrança.', 'error');
            btn.disabled = false;
            btn.textContent = original;
          }
        };
      });
      const cancelBtn = body.querySelector('[data-ff-cancel-billing]');
      if (cancelBtn) {
        cancelBtn.onclick = async () => {
          cancelBtn.disabled = true;
          try {
            const resp = await fetch('/api/plans', {
              method: 'POST',
              headers: getAuthHeaders(),
              body: JSON.stringify({ action: 'billing_cancel' })
            });
            const data = await resp.json().catch(() => ({}));
            if (!resp.ok || !data.success) {
              showToast(data.error || 'Não foi possível cancelar agora.', 'error');
              cancelBtn.disabled = false;
              return;
            }
            if (data.billing) state.billing = { ...data.billing };
            showToast(data.message || 'Renovação cancelada.', 'success');
            renderModalContent(modal);
          } catch (_) {
            showToast('Falha de conexão ao cancelar.', 'error');
            cancelBtn.disabled = false;
          }
        };
      }
    } else if (activeModalTab === 'referral') {
      body.innerHTML = renderReferralTab();
      const copyBtn = body.querySelector('#ffCopyReferralBtn');
      const linkInput = body.querySelector('#ffReferralLinkInput');
      if (copyBtn && linkInput) {
        copyBtn.onclick = async () => {
          try {
            await navigator.clipboard.writeText(linkInput.value);
            showToast('Link de indicação copiado!', 'success');
          } catch (_) {
            linkInput.select();
            document.execCommand('copy');
            showToast('Link de indicação selecionado!', 'success');
          }
        };
      }
    } else if (activeModalTab === 'byok') {
      body.innerHTML = renderByokTab();
      const upgBtn = body.querySelector('#ffGoUpgradeFromByok');
      if (upgBtn) {
        upgBtn.onclick = () => {
          activeModalTab = 'plan';
          renderModalContent(modal);
        };
      }
      const form = body.querySelector('#ffByokForm');
      if (form) {
        form.onsubmit = async (ev) => {
          ev.preventDefault();
          const payload = {
            action: 'save_byok',
            byok: {
              enabled: Boolean(body.querySelector('#ffByokEnabled')?.checked),
              provider: body.querySelector('#ffByokProvider')?.value || 'openai',
              model: body.querySelector('#ffByokModel')?.value || 'gpt-4o-mini',
              baseUrl: body.querySelector('#ffByokBaseUrl')?.value || '',
              apiKey: body.querySelector('#ffByokApiKey')?.value || ''
            }
          };
          const resp = await fetch('/api/plans', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify(payload)
          });
          const data = await resp.json().catch(() => ({}));
          if (!resp.ok || !data.success) {
            showToast(data.error || 'Falha ao salvar configuração BYOK.', 'error');
            return;
          }
          if (data.byok) state.byok = { ...data.byok };
          emitChange();
          showToast('Configuração BYOK atualizada!', 'success');
          renderModalContent(modal);
        };
      }
      const clearBtn = body.querySelector('#ffByokClearBtn');
      if (clearBtn) {
        clearBtn.onclick = async () => {
          const resp = await fetch('/api/plans', {
            method: 'POST',
            headers: getAuthHeaders(),
            body: JSON.stringify({ action: 'save_byok', byok: { clearKey: true } })
          });
          const data = await resp.json().catch(() => ({}));
          if (resp.ok && data.success) {
            state.byok = { ...data.byok };
            emitChange();
            showToast('Chave BYOK removida.', 'info');
            renderModalContent(modal);
          }
        };
      }
    } else {
      body.innerHTML = renderSimulatorsTab(modal);
    }
  }

  function openPlanAndReferralModal(tab, blockedContext) {
    activeModalTab = tab || 'plan';
    activeBlockedContext = blockedContext || null;
    const modal = ensureModalRoot();
    modal.classList.remove('hidden');
    modal.classList.add('flex');
    renderModalContent(modal);
    if (!state.loaded) {
      refreshEntitlements(true).then(() => {
        if (!modal.classList.contains('hidden')) renderModalContent(modal);
      });
    }
  }

  function openUpgradeModal(featureOrResult) {
    const blocked =
      typeof featureOrResult === 'string'
        ? checkFeature(featureOrResult)
        : featureOrResult && typeof featureOrResult === 'object'
          ? featureOrResult
          : null;
    const initialTab = blocked?.byokEligible ? 'byok' : 'plan';
    openPlanAndReferralModal(initialTab, blocked);
  }

  window.PLAN_CONFIGS = PLAN_CONFIGS;
  window.REFERRAL_RULES = REFERRAL_RULES;
  window.useFeatureAccess = function (featureKey, context) {
    return checkFeature(featureKey, context);
  };
  window.PlanGuard = {
    PLAN_CONFIGS,
    REFERRAL_RULES,
    getSnapshot,
    getPlanId: getCurrentPlanId,
    getPlanConfig,
    syncFromStore,
    refreshEntitlements,
    useFeatureAccess: checkFeature,
    canUseOpenFinance: (activeConnections, existingItemId) =>
      checkFeature('openFinance', { activeConnections, existingItemId }),
    canImportOfxTransactions: (incomingCount) => checkFeature('ofxImport', { incomingCount }),
    canUseEconomicIndicators: () => checkFeature('economicIndicators'),
    canUseAiConsultant: () => checkFeature('aiConsultant'),
    canUseAdvancedSimulators: () => checkFeature('advancedSimulators'),
    openUpgradeModal,
    openPlanAndReferralModal,
    onChange: (fn) => {
      if (typeof fn === 'function') state.listeners.push(fn);
    }
  };
})(window, document);
