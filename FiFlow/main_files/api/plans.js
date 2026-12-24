// api/plans.js
// Endpoint Consolidado de Planos, Feature Gating (PlanGuard), BYOK, Indicadores, Simuladores e Programa "Indique e Ganhe" (D+8)

import { getAuthenticatedUser, getUserStore, saveUserStore, supabaseRequest } from './_lib/supabase.js';
import { normalizeStoreShape } from './_lib/openfinance-sync.js';
import {
  PLAN_CONFIGS,
  checkAiRequestAllowance,
  checkFeatureAccess,
  checkOfxImportAllowance,
  checkOpenFinanceConnectionAllowance,
  computeAdvancedSimulators,
  getEconomicIndicatorsSnapshot,
  getMonthlyUsage,
  getPlanConfig,
  hasActiveByok,
  hydrateStoreEntitlementsFromDb,
  recordUsageIncrement,
  resolveEffectiveSubscription,
  sanitizeByokForClient
} from './_lib/plans-entitlements.js';
import {
  REFERRAL_RULES,
  applyWalletToRenewalInvoice,
  cancelOrRefundReferral,
  ensureReferralState,
  getAnnualCapForPlan,
  registerConvertedReferral,
  settleMaturedReferrals
} from './_lib/referral-engine.js';

async function countActiveBankConnections(userId, store) {
  try {
    const res = await supabaseRequest(
      `/bank_connections?user_id=eq.${encodeURIComponent(userId)}&is_active=eq.true&select=id,item_id`
    );
    if (res.ok) {
      const rows = await res.json();
      if (Array.isArray(rows)) return rows.length;
    }
  } catch { }
  const openFinAccs = (store?.accounts || []).filter((a) => a?.openFinance && a?.itemId);
  return new Set(openFinAccs.map((a) => String(a.itemId))).size;
}

async function syncSubscriptionToRelationalTable(userId, subscription, byokConfig) {
  try {
    await supabaseRequest('/user_subscriptions', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        user_id: String(userId),
        plan: subscription?.plan || 'freemium',
        billing_cycle: subscription?.billingCycle || 'monthly',
        status: subscription?.status || 'active',
        source: subscription?.source || 'default',
        current_period_start: subscription?.currentPeriodStart || null,
        current_period_end: subscription?.currentPeriodEnd || null,
        auto_revert_to_freemium: Boolean(subscription?.autoRevertToFreemium),
        byok_config: byokConfig || {},
        updated_at: new Date().toISOString()
      })
    });
  } catch { }
}

function buildEntitlementsResponse(store, userId, activeOpenFinanceConnections = 0) {
  const settleResult = settleMaturedReferrals(store, userId);
  const sub = resolveEffectiveSubscription(store, userId);
  const planConfig = getPlanConfig(sub.effectivePlan);
  const usage = getMonthlyUsage(store);
  const byok = sanitizeByokForClient(store);
  const { referralWallet, referrals } = ensureReferralState(store, userId);

  return {
    subscription: sub,
    plan: sub.effectivePlan,
    planConfig,
    planConfigs: PLAN_CONFIGS,
    usage,
    byok: {
      ...byok,
      active: hasActiveByok(store, sub.effectivePlan)
    },
    activeOpenFinanceConnections,
    allowances: {
      openFinance: checkOpenFinanceConnectionAllowance(store, userId, activeOpenFinanceConnections),
      ofxImport: checkOfxImportAllowance(store, userId, 0),
      aiConsultant: checkAiRequestAllowance(store, userId),
      economicIndicators: checkFeatureAccess(store, userId, 'economic_indicators'),
      advancedSimulators: checkFeatureAccess(store, userId, 'advanced_simulators')
    },
    referralWallet: {
      ...referralWallet,
      annualCap: getAnnualCapForPlan(sub.effectivePlan),
      annualRemaining: Math.max(0, Math.round((getAnnualCapForPlan(sub.effectivePlan) - (referralWallet.annualEarnedAmount || 0)) * 100) / 100)
    },
    referrals,
    referralRules: REFERRAL_RULES,
    settledOnRead: settleResult.settledCount
  };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-FiFlow-Signed-Out');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return res.status(401).json({ error: 'Usuário não autenticado' });
    }

    const rawStore = await getUserStore(user.id);
    const store = normalizeStoreShape(rawStore || {}, user.id);
    await hydrateStoreEntitlementsFromDb(store, user);
    const action = String(req.query?.action || req.body?.action || '').trim();

    if (req.method === 'GET') {
      if (action === 'indicators') {
        const gate = checkFeatureAccess(store, user.id, 'economic_indicators');
        if (!gate.allowed) {
          return res.status(403).json({
            error: gate.reason,
            code: gate.code,
            plan: gate.plan,
            requiredPlan: gate.requiredPlan
          });
        }
        return res.status(200).json({
          success: true,
          plan: gate.plan,
          ...getEconomicIndicatorsSnapshot()
        });
      }

      if (action === 'simulators') {
        const gate = checkFeatureAccess(store, user.id, 'advanced_simulators');
        if (!gate.allowed) {
          return res.status(403).json({
            error: gate.reason,
            code: gate.code,
            plan: gate.plan,
            requiredPlan: gate.requiredPlan
          });
        }
        return res.status(200).json({
          success: true,
          plan: gate.plan,
          simulators: computeAdvancedSimulators(store, {
            period: req.query?.period,
            principal: req.query?.principal
          })
        });
      }

      const activeConns = await countActiveBankConnections(user.id, store);
      const snapshotBefore = JSON.stringify({
        sub: store.subscription,
        rw: store.referralWallet
      });
      const payload = buildEntitlementsResponse(store, user.id, activeConns);
      const snapshotAfter = JSON.stringify({
        sub: store.subscription,
        rw: store.referralWallet
      });

      if (snapshotBefore !== snapshotAfter && rawStore) {
        await saveUserStore(user.id, store).catch(() => {});
        await syncSubscriptionToRelationalTable(user.id, store.subscription, store.byokConfig).catch(() => {});
      }

      return res.status(200).json({
        success: true,
        ...payload
      });
    }

    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Method Not Allowed' });
    }

    // =========================================================================
    // POST ACTIONS
    // =========================================================================
    if (action === 'save_byok') {
      const gate = checkFeatureAccess(store, user.id, 'byok');
      if (!gate.allowed) {
        return res.status(403).json({
          error: gate.reason,
          code: gate.code,
          plan: gate.plan,
          requiredPlan: 'pro'
        });
      }

      const b = req.body?.byok || req.body || {};
      const provider = String(b.provider || 'openai').toLowerCase().trim();
      if (!['openai', 'anthropic', 'gemini', 'ollama', 'groq', 'deepseek'].includes(provider)) {
        return res.status(400).json({ error: 'Provedor BYOK inválido. Use openai, anthropic, gemini ou ollama.' });
      }

      const prevKey = String(store.byokConfig?.apiKey || '').trim();
      const incomingKey = typeof b.apiKey === 'string' ? b.apiKey.trim() : '';
      const finalKey = b.clearKey ? '' : (incomingKey || prevKey);

      store.byokConfig = {
        enabled: Boolean(b.enabled),
        provider,
        model: String(b.model || '').trim(),
        baseUrl: String(b.baseUrl || (provider === 'ollama' ? 'http://127.0.0.1:11434' : '')).trim(),
        apiKey: finalKey,
        updatedAt: new Date().toISOString()
      };

      await saveUserStore(user.id, store);
      await syncSubscriptionToRelationalTable(user.id, store.subscription, store.byokConfig);
      const activeConns = await countActiveBankConnections(user.id, store);

      return res.status(200).json({
        success: true,
        message: store.byokConfig.enabled
          ? 'Configuração BYOK salva! Suas requisições ao Consultor IA agora não consomem a cota mensal gerenciada.'
          : 'Configuração BYOK desativada.',
        ...buildEntitlementsResponse(store, user.id, activeConns)
      });
    }

    if (action === 'set_plan') {
      const targetPlan = String(req.body?.plan || 'freemium').toLowerCase().trim();
      const billingCycle = String(req.body?.billingCycle || 'monthly').toLowerCase() === 'annual' ? 'annual' : 'monthly';
      const status = String(req.body?.status || 'active').toLowerCase().trim();

      if (!PLAN_CONFIGS[targetPlan]) {
        return res.status(400).json({ error: 'Plano inválido. Use freemium, premium ou pro.' });
      }

      const now = new Date();
      const days = billingCycle === 'annual' ? 365 : 30;
      store.subscription = {
        plan: targetPlan,
        billingCycle,
        status: ['active', 'trialing', 'past_due', 'canceled', 'expired'].includes(status) ? status : 'active',
        source: String(req.body?.source || 'manual'),
        currentPeriodStart: now.toISOString(),
        currentPeriodEnd: targetPlan === 'freemium'
          ? null
          : new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString(),
        autoRevertToFreemium: false,
        updatedAt: now.toISOString()
      };

      await saveUserStore(user.id, store);
      await syncSubscriptionToRelationalTable(user.id, store.subscription, store.byokConfig);
      const activeConns = await countActiveBankConnections(user.id, store);

      return res.status(200).json({
        success: true,
        ...buildEntitlementsResponse(store, user.id, activeConns)
      });
    }

    if (action === 'record_ofx_import') {
      const count = Math.max(0, Number(req.body?.count) || 0);
      const allowance = checkOfxImportAllowance(store, user.id, count);
      if (!allowance.allowed) {
        return res.status(403).json({
          error: allowance.reason,
          ...allowance
        });
      }
      const usage = recordUsageIncrement(store, 'ofxImportedCount', count);
      await saveUserStore(user.id, store);
      return res.status(200).json({
        success: true,
        usage,
        allowance: checkOfxImportAllowance(store, user.id, 0)
      });
    }

    if (action === 'referral_register') {
      const {
        referredUserId = `usr_${Date.now()}`,
        referredEmail = null,
        subscribedPlan = 'premium',
        billingCycle = 'monthly',
        firstInvoicePaidAt = new Date().toISOString()
      } = req.body || {};

      const reg = registerConvertedReferral(store, user.id, {
        referredUserId,
        referredEmail,
        subscribedPlan,
        billingCycle,
        firstInvoicePaidAt
      });
      await saveUserStore(user.id, store);
      const activeConns = await countActiveBankConnections(user.id, store);

      return res.status(200).json({
        success: true,
        referral: reg.referral,
        ...buildEntitlementsResponse(store, user.id, activeConns)
      });
    }

    if (action === 'referral_settle') {
      const now = req.body?.now ? new Date(req.body.now) : new Date();
      const settled = settleMaturedReferrals(store, user.id, now);
      await saveUserStore(user.id, store);
      await syncSubscriptionToRelationalTable(user.id, store.subscription, store.byokConfig);
      const activeConns = await countActiveBankConnections(user.id, store);

      return res.status(200).json({
        success: true,
        settled,
        ...buildEntitlementsResponse(store, user.id, activeConns)
      });
    }

    if (action === 'referral_cancel') {
      const { referralId, reason = 'refund_within_7_days' } = req.body || {};
      if (!referralId) {
        return res.status(400).json({ error: 'referralId é obrigatório.' });
      }
      const cancelled = cancelOrRefundReferral(store, user.id, referralId, reason);
      await saveUserStore(user.id, store);
      const activeConns = await countActiveBankConnections(user.id, store);

      return res.status(200).json({
        success: true,
        cancelled,
        ...buildEntitlementsResponse(store, user.id, activeConns)
      });
    }

    if (action === 'referral_preview_invoice') {
      const sub = resolveEffectiveSubscription(store, user.id);
      const cfg = getPlanConfig(req.body?.plan || sub.effectivePlan);
      const cycle = String(req.body?.billingCycle || sub.billingCycle || 'monthly') === 'annual' ? 'annual' : 'monthly';
      const defaultGross = cycle === 'annual' ? cfg.annualTotalPrice : cfg.monthlyPrice;
      const gross = req.body?.invoiceAmount !== undefined ? Number(req.body.invoiceAmount) : defaultGross;
      const commit = Boolean(req.body?.commit);

      const preview = applyWalletToRenewalInvoice(store, user.id, gross, { commit });
      if (commit) {
        await saveUserStore(user.id, store);
      }

      return res.status(200).json({
        success: true,
        ...preview
      });
    }

    return res.status(400).json({ error: `Ação desconhecida em /api/plans: ${action || '(vazia)'}` });
  } catch (error) {
    console.error('[Plans API Error]:', error);
    return res.status(500).json({ error: error.message || 'Erro interno em /api/plans' });
  }
}
