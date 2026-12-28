// api/_lib/plans-entitlements.js
// Fonte única da verdade (PLAN_CONFIGS) + PlanGuard / Entitlements Engine do FiFlow

import { DEFAULT_USER_ID, supabaseRequest } from './supabase.js';
import { sanitizeByokConfigForClient, validateByokBaseUrl } from './security-gate0.js';

const ENTITLEMENTS_CACHE_TTL_MS = 30 * 1000;
const entitlementsCache = new Map();
const PLAN_RANK = Object.freeze({ freemium: 0, premium: 1, pro: 2 });
const UNLIMITED_GRANT_TYPES = new Set(['admin_unlimited_lifetime']);

export function isUnlimitedGrant(grant) {
  return Boolean(
    grant &&
    !grant.revoked_at &&
    !grant.expires_at &&
    UNLIMITED_GRANT_TYPES.has(String(grant.grant_type || '').toLowerCase())
  );
}

export function getUnlimitedLimits() {
  return {
    maxBankConnections: null,
    maxMonthlyImportedTransactions: null,
    aiMonthlyQuota: null,
    byokEnabled: true
  };
}

function setNonEnumerableProp(target, key, value) {
  if (!target || typeof target !== 'object') return;
  Object.defineProperty(target, key, {
    value,
    writable: true,
    enumerable: false,
    configurable: true
  });
}

function pickBestActiveGrant(grants = [], nowMs = Date.now()) {
  if (!Array.isArray(grants) || grants.length === 0) return null;
  const active = grants.filter((g) => {
    if (!g || g.revoked_at) return false;
    const plan = String(g.granted_plan || '').toLowerCase();
    if (plan !== 'premium' && plan !== 'pro') return false;
    const startMs = g.starts_at ? Date.parse(g.starts_at) : 0;
    if (Number.isFinite(startMs) && startMs > nowMs) return false;
    if (!g.expires_at) return true;
    const endMs = Date.parse(g.expires_at);
    return Number.isFinite(endMs) && endMs > nowMs;
  });
  if (active.length === 0) return null;
  active.sort((a, b) => {
    const rankDiff = (PLAN_RANK[String(b.granted_plan).toLowerCase()] || 0) - (PLAN_RANK[String(a.granted_plan).toLowerCase()] || 0);
    if (rankDiff !== 0) return rankDiff;
    const aLife = a.expires_at ? 0 : 1;
    const bLife = b.expires_at ? 0 : 1;
    if (bLife !== aLife) return bLife - aLife;
    const unlimitedDiff = Number(isUnlimitedGrant(b)) - Number(isUnlimitedGrant(a));
    if (unlimitedDiff !== 0) return unlimitedDiff;
    return (Date.parse(b.expires_at || 0) || 0) - (Date.parse(a.expires_at || 0) || 0);
  });
  return active[0];
}

/**
 * Carrega assinatura relacional (user_subscriptions) e concessões temporárias/VIP (plan_access_grants)
 * do Supabase (best-effort, com cache de 30s). Nunca falha se as tabelas ainda não existirem.
 */
export async function hydrateStoreEntitlementsFromDb(store = {}, user = null) {
  if (!store || typeof store !== 'object' || !user?.id) return store;
  const userId = String(user.id);
  const emailLower = String(user.email || store.userProfile?.email || '').trim().toLowerCase();
  const cacheKey = `${userId}|${emailLower}`;
  const nowMs = Date.now();
  const cached = entitlementsCache.get(cacheKey);
  if (cached && nowMs - cached.ts < ENTITLEMENTS_CACHE_TTL_MS) {
    setNonEnumerableProp(store, '_dbActiveGrant', cached.activeGrant);
    setNonEnumerableProp(store, '_dbSubscription', cached.dbSub);
    setNonEnumerableProp(store, '_entitlementsHydrated', true);
    return store;
  }

  // Se a leitura relacional falhar, preserva o que já estava hidratado nesta
  // store em vez de rebaixar o usuário para Freemium por erro transitório.
  let activeGrant = store._dbActiveGrant || null;
  let dbSub = store._dbSubscription || null;
  let grantRes = null;
  let subRes = null;

  try {
    const filterParts = [`user_id.eq.${userId}`];
    if (emailLower) {
      filterParts.push(`user_email.ilike.${emailLower}`);
    }
    const grantPath = `/plan_access_grants?or=(${encodeURIComponent(filterParts.join(','))})&revoked_at=is.null&select=id,user_id,user_email,granted_plan,grant_type,starts_at,expires_at,reason`;
    const subPath = `/user_subscriptions?user_id=eq.${encodeURIComponent(userId)}&select=user_id,plan,billing_cycle,status,source,current_period_start,current_period_end,trial_ends_at,auto_revert_to_freemium,updated_at`;

    [grantRes, subRes] = await Promise.all([
      supabaseRequest(grantPath).catch(() => null),
      supabaseRequest(subPath).catch(() => null)
    ]);

    if (grantRes && grantRes.ok) {
      const grants = await grantRes.json().catch(() => []);
      activeGrant = pickBestActiveGrant(grants, nowMs);
    }
    if (subRes && subRes.ok) {
      const subs = await subRes.json().catch(() => []);
      if (Array.isArray(subs) && subs.length > 0) {
        const row = subs[0];
        dbSub = {
          plan: row.plan,
          billingCycle: row.billing_cycle || 'monthly',
          status: row.status || 'active',
          source: row.source || 'relational_db',
          currentPeriodStart: row.current_period_start || null,
          currentPeriodEnd: row.current_period_end || null,
          trialEndsAt: row.trial_ends_at || null,
          autoRevertToFreemium: Boolean(row.auto_revert_to_freemium),
          updatedAt: row.updated_at || null
        };
      }
    }
  } catch { }

  // Falha total das leituras relacionais NÃO pode ser cacheada: congelaria
  // null/null por 30s e um usuário pago cairia em Freemium nesse intervalo.
  if ((grantRes && grantRes.ok) || (subRes && subRes.ok)) {
    entitlementsCache.set(cacheKey, { ts: nowMs, activeGrant, dbSub });
  }
  setNonEnumerableProp(store, '_dbActiveGrant', activeGrant);
  setNonEnumerableProp(store, '_dbSubscription', dbSub);
  setNonEnumerableProp(store, '_entitlementsHydrated', true);
  return store;
}

export const PLAN_IDS = Object.freeze(['freemium', 'premium', 'pro']);

export const PLAN_CONFIGS = Object.freeze({
  freemium: Object.freeze({
    id: 'freemium',
    name: 'Freemium',
    tagline: 'Essencial em Nuvem Segura (Supabase)',
    monthlyPrice: 0,
    annualMonthlyPrice: 0,
    annualTotalPrice: 0,
    annualDiscountPct: 0,
    limits: Object.freeze({
      maxBankConnections: 0,
      maxMonthlyImportedTransactions: 200,
      aiMonthlyQuota: 0,
      byokEnabled: false
    }),
    features: Object.freeze({
      hasManualTransactions: true,
      hasOfxCsvImport: true,
      hasEssentialDashboard: true,
      hasLocalFirstPrivacy: true,
      hasCloudDatabasePrivacy: true,
      hasOpenFinance: false,
      hasEconomicIndicators: false,
      hasAiConsultant: false,
      hasAdvancedSimulators: false
    })
  }),
  premium: Object.freeze({
    id: 'premium',
    name: 'Premium',
    tagline: 'Open Finance Automatizado',
    monthlyPrice: 14.90,
    annualMonthlyPrice: 9.90,
    annualTotalPrice: 118.80,
    annualDiscountPct: 33,
    limits: Object.freeze({
      maxBankConnections: 3,
      maxMonthlyImportedTransactions: null, // ilimitado
      aiMonthlyQuota: 0,
      byokEnabled: false
    }),
    features: Object.freeze({
      hasManualTransactions: true,
      hasOfxCsvImport: true,
      hasEssentialDashboard: true,
      hasLocalFirstPrivacy: true,
      hasOpenFinance: true,
      hasEconomicIndicators: true,
      hasAiConsultant: false,
      hasAdvancedSimulators: false
    })
  }),
  pro: Object.freeze({
    id: 'pro',
    name: 'Pro',
    tagline: 'IA + Simuladores Avançados',
    monthlyPrice: 24.90,
    annualMonthlyPrice: 16.58,
    annualTotalPrice: 199.00,
    annualDiscountPct: 33,
    limits: Object.freeze({
      maxBankConnections: 6,
      maxMonthlyImportedTransactions: null, // ilimitado
      aiMonthlyQuota: 100,
      byokEnabled: true
    }),
    features: Object.freeze({
      hasManualTransactions: true,
      hasOfxCsvImport: true,
      hasEssentialDashboard: true,
      hasLocalFirstPrivacy: true,
      hasOpenFinance: true,
      hasEconomicIndicators: true,
      hasAiConsultant: true,
      hasAdvancedSimulators: true
    })
  })
});

const FEATURE_REQUIREMENTS = Object.freeze({
  manual_transactions: { flag: 'hasManualTransactions', requiredPlan: 'freemium', label: 'Lançamentos manuais' },
  ofx_csv_import: { flag: 'hasOfxCsvImport', requiredPlan: 'freemium', label: 'Importação OFX/CSV' },
  essential_dashboard: { flag: 'hasEssentialDashboard', requiredPlan: 'freemium', label: 'Dashboard essencial' },
  local_first_privacy: { flag: 'hasLocalFirstPrivacy', requiredPlan: 'freemium', label: 'Banco de dados em nuvem segura (Supabase RLS)' },
  open_finance: { flag: 'hasOpenFinance', requiredPlan: 'premium', label: 'Open Finance automatizado' },
  economic_indicators: { flag: 'hasEconomicIndicators', requiredPlan: 'premium', label: 'Indicadores econômicos (IPCA, Selic, CDI)' },
  ai_consultant: { flag: 'hasAiConsultant', requiredPlan: 'pro', label: 'Consultor IA FiFlow' },
  advanced_simulators: { flag: 'hasAdvancedSimulators', requiredPlan: 'pro', label: 'Simuladores Avançados' },
  byok: { limitKey: 'byokEnabled', requiredPlan: 'pro', label: 'Chave Própria de IA (BYOK)' }
});

export function getPeriodYM(now = new Date()) {
  const dt = now instanceof Date ? now : new Date(now);
  // Mês de uso (cotas) no fuso do usuário — toISOString (UTC) virava o mês
  // às 21h do último dia em America/Sao_Paulo.
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit'
    }).formatToParts(dt);
    const y = parts.find((x) => x.type === 'year')?.value;
    const m = parts.find((x) => x.type === 'month')?.value;
    if (y && m) return `${y}-${m}`;
  } catch { }
  return dt.toISOString().slice(0, 7);
}

export function getPlanConfig(planId) {
  const key = String(planId || '').toLowerCase().trim();
  return PLAN_CONFIGS[key] || PLAN_CONFIGS.freemium;
}

/**
 * Resolve a assinatura efetiva do usuário com Fallback Seguro para Freemium.
 * Nunca apaga dados locais se a assinatura expirar ou não for identificada.
 */
export function resolveEffectiveSubscription(store = {}, userId = null, now = new Date()) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = nowDate.getTime();

  // 1. Concessão ativa em plan_access_grants (VIP vitalício, trial estendido, beta tester) tem precedência
  const grant = store?._dbActiveGrant;
  if (grant && !grant.revoked_at) {
    const grantPlan = String(grant.granted_plan || '').toLowerCase();
    const startMs = grant.starts_at ? Date.parse(grant.starts_at) : 0;
    const endMs = grant.expires_at ? Date.parse(grant.expires_at) : null;
    const isActiveWindow = (!Number.isFinite(startMs) || startMs <= nowMs) && (endMs === null || (Number.isFinite(endMs) && endMs > nowMs));
    if ((grantPlan === 'premium' || grantPlan === 'pro') && isActiveWindow) {
      const unlimited = isUnlimitedGrant(grant);
      return {
        plan: grantPlan,
        effectivePlan: grantPlan,
        billingCycle: 'annual',
        status: 'active',
        source: `plan_grant:${grant.grant_type || 'grant'}`,
        currentPeriodStart: grant.starts_at || null,
        currentPeriodEnd: grant.expires_at || null,
        isLifetime: !grant.expires_at,
        isUnlimited: unlimited,
        limitsOverride: unlimited ? getUnlimitedLimits() : null,
        expiredFallback: false,
        activeGrant: {
          id: grant.id || null,
          grantType: grant.grant_type || 'grant',
          expiresAt: grant.expires_at || null,
          isUnlimited: unlimited,
          reason: grant.reason || null
        }
      };
    }
  }

  // 2. Assinatura relacional (user_subscriptions) ou fallback para store.subscription (JSONB)
  let sub = store?._dbSubscription && typeof store._dbSubscription === 'object'
    ? { ...store._dbSubscription }
    : (store?.subscription && typeof store.subscription === 'object' ? { ...store.subscription } : null);

  // Continuidade para o titular proprietário quando o campo ainda não existia no snapshot antigo
  if (!sub && userId && String(userId) === String(DEFAULT_USER_ID)) {
    const start = nowDate.toISOString();
    const end = new Date(nowDate.getTime() + 365 * 24 * 60 * 60 * 1000).toISOString();
    sub = {
      plan: 'pro',
      billingCycle: 'annual',
      status: 'active',
      source: 'owner_default',
      currentPeriodStart: start,
      currentPeriodEnd: end,
      autoRevertToFreemium: false,
      updatedAt: start
    };
    if (store && typeof store === 'object') {
      store.subscription = sub;
    }
    return {
      ...sub,
      effectivePlan: 'pro',
      expiredFallback: false
    };
  }

  if (!sub || !PLAN_CONFIGS[String(sub.plan || '').toLowerCase()]) {
    return {
      plan: 'freemium',
      effectivePlan: 'freemium',
      billingCycle: 'monthly',
      status: 'active',
      source: 'fallback_freemium',
      currentPeriodStart: null,
      currentPeriodEnd: null,
      expiredFallback: false
    };
  }

  const normalizedPlan = String(sub.plan).toLowerCase();
  const status = String(sub.status || 'active').toLowerCase();
  const isPaidPlan = normalizedPlan === 'premium' || normalizedPlan === 'pro';

  if (isPaidPlan) {
    const endMs = sub.currentPeriodEnd ? Date.parse(sub.currentPeriodEnd) : NaN;
    const isPastEnd = Number.isFinite(endMs) && nowDate.getTime() > endMs;
    // past_due mantém o acesso até o fim do período já pago (regra do
    // webhook Asaas); cancelamento com cancelAtPeriodEnd idem. 'expired' e
    // cancelamento imediato revertem na hora.
    const isCanceledOrExpired = status === 'expired'
      || (status === 'canceled' && !sub.cancelAtPeriodEnd)
      || (status === 'past_due' && isPastEnd);

    if (isCanceledOrExpired || isPastEnd) {
      const reverted = {
        ...sub,
        previousPlan: normalizedPlan,
        plan: 'freemium',
        effectivePlan: 'freemium',
        status: 'expired',
        expiredFallback: true,
        revertedAt: nowDate.toISOString()
      };
      if (store && typeof store === 'object') {
        store.subscription = {
          ...reverted,
          status: 'active',
          source: 'expired_fallback_freemium'
        };
      }
      return reverted;
    }
  }

  return {
    ...sub,
    plan: normalizedPlan,
    effectivePlan: normalizedPlan,
    billingCycle: sub.billingCycle === 'annual' ? 'annual' : 'monthly',
    status,
    expiredFallback: false
  };
}

export function getMonthlyUsage(store = {}, now = new Date()) {
  const ym = getPeriodYM(now);
  const raw = store?.usage?.[ym] || {};
  return {
    periodYm: ym,
    ofxImportedCount: Math.max(0, Number(raw.ofxImportedCount) || 0),
    aiManagedRequestsCount: Math.max(0, Number(raw.aiManagedRequestsCount) || 0),
    aiByokRequestsCount: Math.max(0, Number(raw.aiByokRequestsCount) || 0)
  };
}

export function recordUsageIncrement(store = {}, counterKey, delta = 1, now = new Date()) {
  if (!store || typeof store !== 'object') return getMonthlyUsage(store, now);
  const ym = getPeriodYM(now);
  if (!store.usage || typeof store.usage !== 'object') {
    store.usage = {};
  }
  const prev = store.usage[ym] || {
    ofxImportedCount: 0,
    aiManagedRequestsCount: 0,
    aiByokRequestsCount: 0
  };
  const inc = Math.max(0, Number(delta) || 0);
  store.usage[ym] = {
    ...prev,
    [counterKey]: Math.max(0, Number(prev[counterKey]) || 0) + inc,
    updatedAt: (now instanceof Date ? now : new Date(now)).toISOString()
  };
  return getMonthlyUsage(store, now);
}

export function hasActiveByok(store = {}, effectivePlan = 'freemium') {
  if (effectivePlan !== 'pro') return false;
  const cfg = store?.byokConfig;
  if (!cfg || !cfg.enabled) return false;
  const provider = String(cfg.provider || '').toLowerCase().trim();
  if (provider === 'ollama') {
    return validateByokBaseUrl('ollama', cfg.baseUrl || cfg.endpoint).ok;
  }
  if (['openai', 'anthropic', 'gemini', 'groq', 'deepseek'].includes(provider)) {
    return Boolean(String(cfg.apiKey || '').trim());
  }
  return false;
}

export function checkFeatureAccess(store = {}, userId = null, featureKey = '', now = new Date()) {
  const sub = resolveEffectiveSubscription(store, userId, now);
  const cfg = getPlanConfig(sub.effectivePlan);
  const reqSpec = FEATURE_REQUIREMENTS[featureKey];

  if (!reqSpec) {
    return {
      allowed: false,
      plan: cfg.id,
      requiredPlan: 'pro',
      code: 'UNKNOWN_FEATURE',
      reason: 'Recurso não reconhecido.'
    };
  }

  const allowed = reqSpec.flag
    ? Boolean(cfg.features[reqSpec.flag])
    : Boolean(cfg.limits[reqSpec.limitKey]);

  return {
    allowed,
    plan: cfg.id,
    planConfig: cfg,
    requiredPlan: allowed ? null : reqSpec.requiredPlan,
    code: allowed ? 'OK' : `FEATURE_LOCKED_${String(featureKey).toUpperCase()}`,
    reason: allowed
      ? null
      : `${reqSpec.label} disponível a partir do plano ${getPlanConfig(reqSpec.requiredPlan).name}.`
  };
}

export function checkOfxImportAllowance(store = {}, userId = null, incomingCount = 0, now = new Date()) {
  const sub = resolveEffectiveSubscription(store, userId, now);
  const cfg = getPlanConfig(sub.effectivePlan);
  const usage = getMonthlyUsage(store, now);
  const limit = cfg.limits.maxMonthlyImportedTransactions;
  const inc = Math.max(0, Number(incomingCount) || 0);

  if (limit === null || limit === undefined) {
    return {
      allowed: true,
      plan: cfg.id,
      limit: null,
      used: usage.ofxImportedCount,
      remaining: null,
      incomingCount: inc,
      requiredPlan: null,
      code: 'OK'
    };
  }

  const remaining = Math.max(0, limit - usage.ofxImportedCount);
  const allowed = usage.ofxImportedCount + inc <= limit;

  return {
    allowed,
    plan: cfg.id,
    limit,
    used: usage.ofxImportedCount,
    remaining,
    incomingCount: inc,
    requiredPlan: allowed ? null : 'premium',
    code: allowed ? 'OK' : 'OFX_MONTHLY_LIMIT_REACHED',
    reason: allowed
      ? null
      : `O plano Freemium permite importar até ${limit} transações/mês via OFX/CSV (usadas: ${usage.ofxImportedCount}/${limit}). Faça upgrade para Premium ou Pro para importação ilimitada.`
  };
}

export function checkOpenFinanceConnectionAllowance(store = {}, userId = null, activeConnectionsCount = 0, now = new Date()) {
  const sub = resolveEffectiveSubscription(store, userId, now);
  const cfg = getPlanConfig(sub.effectivePlan);
  const current = Math.max(0, Number(activeConnectionsCount) || 0);
  if (sub.isUnlimited) {
    return {
      allowed: true,
      plan: cfg.id,
      limit: null,
      activeCount: current,
      remaining: null,
      requiredPlan: null,
      code: 'OK_ADMIN_UNLIMITED',
      reason: null
    };
  }
  const limit = cfg.limits.maxBankConnections;

  if (!cfg.features.hasOpenFinance || limit <= 0) {
    return {
      allowed: false,
      plan: cfg.id,
      limit: 0,
      activeCount: current,
      remaining: 0,
      requiredPlan: 'premium',
      code: 'OPEN_FINANCE_LOCKED',
      reason: 'A sincronização automática via Open Finance está disponível a partir do plano Premium (até 3 conexões) e Pro (até 6 conexões).'
    };
  }

  const allowed = current < limit;
  const requiredPlan = allowed ? null : (cfg.id === 'premium' ? 'pro' : null);

  return {
    allowed,
    plan: cfg.id,
    limit,
    activeCount: current,
    remaining: Math.max(0, limit - current),
    requiredPlan,
    code: allowed ? 'OK' : 'OPEN_FINANCE_LIMIT_REACHED',
    reason: allowed
      ? null
      : cfg.id === 'premium'
        ? `Você atingiu o limite máximo de ${limit} conexões ativas no plano Premium. Faça upgrade para o plano Pro para conectar até 6 bancos/cartões.`
        : `Você atingiu o limite máximo de ${limit} conexões bancárias/cartões ativas no plano Pro.`
  };
}

// Gate usado pelos endpoints que partem da store JSON (getUserStore): a
// assinatura/grant relacional NÃO está nessa store, então sem hidratar antes
// um usuário pago só por plan_access_grants (ex.: admin_unlimited_lifetime)
// cai no fallback Freemium. Todos os gates de conexão Open Finance devem
// passar por aqui — nunca pela checagem síncrona com a store crua.
export async function checkOpenFinanceConnectionAllowanceForUser(
  store = {},
  user = null,
  activeConnectionsCount = 0,
  now = new Date(),
  hydrateFn = hydrateStoreEntitlementsFromDb
) {
  const target = store && typeof store === 'object' ? store : {};
  if (user?.id && !target._entitlementsHydrated) {
    await hydrateFn(target, user);
  }
  return checkOpenFinanceConnectionAllowance(target, user?.id || null, activeConnectionsCount, now);
}

export const OPEN_FINANCE_SYNC_RULE_REASON = 'A sincronização automática via Open Finance está disponível a partir do plano Premium (até 3 conexões) e Pro (até 6 conexões).';

/**
 * Gate da SINCRONIZAÇÃO Open Finance (automática ou manual) — regra de
 * 28/12/2026 definida por Rodrigo: sync só a partir do Premium (até 3
 * conexões) e Pro (até 6). Freemium NÃO sincroniza, mesmo que ainda tenha
 * conexões ativas guardadas (ex.: downgrade) — os dados ficam preservados,
 * apenas não atualizam. A contagem de conexões é a do gate de conexão
 * (bank_connections ativas somando TODOS os provedores); aqui só importa
 * a feature hasOpenFinance do plano efetivo (+ grant ilimitado).
 */
export function checkOpenFinanceSyncAllowance(store = {}, userId = null, now = new Date()) {
  const sub = resolveEffectiveSubscription(store, userId, now);
  const cfg = getPlanConfig(sub.effectivePlan);
  if (sub.isUnlimited) {
    return {
      allowed: true,
      plan: cfg.id,
      requiredPlan: null,
      code: 'OK_ADMIN_UNLIMITED',
      reason: null
    };
  }
  const allowed = Boolean(cfg.features.hasOpenFinance);
  return {
    allowed,
    plan: cfg.id,
    requiredPlan: allowed ? null : 'premium',
    code: allowed ? 'OK' : 'OPEN_FINANCE_SYNC_LOCKED',
    reason: allowed ? null : OPEN_FINANCE_SYNC_RULE_REASON
  };
}

/** Igual ao gate de conexão: hidrata a store relacional antes de checar. */
export async function checkOpenFinanceSyncAllowanceForUser(
  store = {},
  user = null,
  now = new Date(),
  hydrateFn = hydrateStoreEntitlementsFromDb
) {
  const target = store && typeof store === 'object' ? store : {};
  if (user?.id && !target._entitlementsHydrated) {
    await hydrateFn(target, user);
  }
  return checkOpenFinanceSyncAllowance(target, user?.id || null, now);
}

export function checkAiRequestAllowance(store = {}, userId = null, now = new Date()) {
  const sub = resolveEffectiveSubscription(store, userId, now);
  const cfg = getPlanConfig(sub.effectivePlan);
  const usage = getMonthlyUsage(store, now);

  if (!cfg.features.hasAiConsultant) {
    return {
      allowed: false,
      plan: cfg.id,
      bypassedByByok: false,
      quota: 0,
      used: usage.aiManagedRequestsCount,
      remaining: 0,
      requiredPlan: 'pro',
      code: 'AI_CONSULTANT_LOCKED',
      reason: 'O Consultor IA (categorização automática, diagnóstico financeiro e alertas) é exclusivo do plano Pro.'
    };
  }

  if (hasActiveByok(store, cfg.id)) {
    return {
      allowed: true,
      plan: cfg.id,
      bypassedByByok: true,
      quota: null,
      used: usage.aiManagedRequestsCount,
      byokUsed: usage.aiByokRequestsCount,
      remaining: null,
      requiredPlan: null,
      code: 'OK_BYOK'
    };
  }

  if (sub.isUnlimited) {
    return {
      allowed: true,
      plan: cfg.id,
      bypassedByByok: false,
      bypassedByAdminGrant: true,
      quota: null,
      used: usage.aiManagedRequestsCount,
      byokUsed: usage.aiByokRequestsCount,
      remaining: null,
      requiredPlan: null,
      code: 'OK_ADMIN_UNLIMITED'
    };
  }

  const quota = cfg.limits.aiMonthlyQuota || 250;
  const remaining = Math.max(0, quota - usage.aiManagedRequestsCount);
  const allowed = usage.aiManagedRequestsCount < quota;

  return {
    allowed,
    plan: cfg.id,
    bypassedByByok: false,
    quota,
    used: usage.aiManagedRequestsCount,
    remaining,
    requiredPlan: null,
    code: allowed ? 'OK' : 'AI_MONTHLY_QUOTA_REACHED',
    reason: allowed
      ? null
      : `Cota mensal de ${quota} requisições na IA gerenciada atingida. Configure sua chave própria (BYOK: OpenAI, Anthropic, Gemini ou Ollama local) para continuar com uso ilimitado.`
  };
}

export function sanitizeByokForClient(store = {}) {
  return sanitizeByokConfigForClient(store?.byokConfig);
}

export function getEconomicIndicatorsSnapshot() {
  return {
    updatedAt: new Date().toISOString().slice(0, 10),
    source: 'Banco Central do Brasil / IBGE (Referência)',
    indicators: {
      selicAnnualPct: 14.25,
      cdiAnnualPct: 14.15,
      ipca12mPct: 4.87,
      poupancaMonthlyPct: 0.50
    }
  };
}

export function computeAdvancedSimulators(store = {}, params = {}) {
  const txs = Array.isArray(store?.transactions) ? store.transactions : [];
  const accs = Array.isArray(store?.accounts) ? store.accounts : [];
  const ym = String(params.period || new Date().toISOString().slice(0, 7));

  let income = 0;
  let fixedExpenses = 0;
  let variableExpenses = 0;
  let debtPayments = 0;
  const fixedCats = new Set(['Aluguel', 'Água e Esgoto', 'Energia Elétrica', 'Internet / TV a Cabo', 'Telefone Celular', 'Escola / Mensalidade', 'Plano de Saúde', 'Seguro', 'Seguros', 'Condomínio']);

  for (const t of txs) {
    if (!t || t.isTransfer || t.isInternalTransfer || t.status === 'previsto') continue;
    const dStr = String(t.date || t.period || '');
    if (!dStr.startsWith(ym)) continue;
    const amt = Number(t.amount ?? t.signedDisplayAmount ?? 0);
    const cat = String(t.cat || t.category || '');
    if (amt > 0 && !/despesa|gasto/i.test(cat)) {
      income += Math.abs(amt);
    } else if (amt !== 0) {
      const absAmt = Math.abs(amt);
      if (/empréstimo|financiamento|juros|fatura|dívida/i.test(cat)) {
        debtPayments += absAmt;
      } else if (fixedCats.has(cat)) {
        fixedExpenses += absAmt;
      } else {
        variableExpenses += absAmt;
      }
    }
  }

  const totalDebtBalance = accs
    .filter((a) => a?.type === 'credit' && Number(a.balance || 0) < 0)
    .reduce((acc, a) => acc + Math.abs(Number(a.balance || 0)), 0);

  const debtRatioPct = income > 0 ? Math.round(((debtPayments + totalDebtBalance) / income) * 1000) / 10 : 0;
  const macro = getEconomicIndicatorsSnapshot().indicators;
  const investedAmount = Number(params.principal) || Math.max(1000, accs.filter(a => a?.type !== 'credit' && Number(a.balance || 0) > 0).reduce((s, a) => s + Number(a.balance || 0), 0));
  const nominalRate = (macro.cdiAnnualPct || 14.15) / 100;
  const inflationRate = (macro.ipca12mPct || 4.87) / 100;
  const realReturnPct = Math.round((((1 + nominalRate) / (1 + inflationRate)) - 1) * 10000) / 100;
  const purchasingPower12m = Math.round((investedAmount / (1 + inflationRate)) * 100) / 100;

  return {
    period: ym,
    waterfall: {
      income: Math.round(income * 100) / 100,
      fixedExpenses: Math.round(fixedExpenses * 100) / 100,
      variableExpenses: Math.round(variableExpenses * 100) / 100,
      debtPayments: Math.round(debtPayments * 100) / 100,
      netBalance: Math.round((income - fixedExpenses - variableExpenses - debtPayments) * 100) / 100
    },
    debtThermometer: {
      monthlyDebtCommitment: Math.round(debtPayments * 100) / 100,
      openCardDebt: Math.round(totalDebtBalance * 100) / 100,
      commitmentPct: debtRatioPct,
      level: debtRatioPct <= 20 ? 'saudavel' : (debtRatioPct <= 35 ? 'atencao' : 'critico')
    },
    purchasingPower: {
      baseAmount: Math.round(investedAmount * 100) / 100,
      ipcaAnnualPct: macro.ipca12mPct,
      realValueAfter12m: purchasingPower12m,
      erosionAmount: Math.round((investedAmount - purchasingPower12m) * 100) / 100
    },
    realProfitability: {
      nominalCdiPct: macro.cdiAnnualPct,
      ipcaPct: macro.ipca12mPct,
      realYieldPct: realReturnPct,
      projectedRealGain12m: Math.round(investedAmount * (realReturnPct / 100) * 100) / 100
    }
  };
}
