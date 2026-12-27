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
  ensureReferralState,
  getAnnualCapForPlan,
  settleMaturedReferrals
} from './_lib/referral-engine.js';
import { SERVER_ONLY_PLAN_ACTIONS, validateByokBaseUrl } from './_lib/security-gate0.js';
import { encryptByokKey, isEncryptedByok } from './_lib/byok-crypto.js';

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

      const checkedBaseUrl = validateByokBaseUrl(provider, b.baseUrl);
      if (!checkedBaseUrl.ok) {
        return res.status(400).json({ error: checkedBaseUrl.error, code: 'BYOK_BASE_URL_FORBIDDEN' });
      }

      const prevKey = String(store.byokConfig?.apiKey || '').trim();
      const incomingKey = typeof b.apiKey === 'string' ? b.apiKey.trim() : '';
      const rawFinalKey = b.clearKey ? '' : (incomingKey || prevKey);
      // BYOK em repouso: chave nova só entra cifrada (AES-256-GCM). Sem a
      // chave de criptografia do servidor, falha fechado — nunca grava
      // texto puro novo. Chave já cifrada é preservada como está.
      let finalKey = rawFinalKey;
      if (rawFinalKey && !isEncryptedByok(rawFinalKey)) {
        const encrypted = encryptByokKey(rawFinalKey);
        if (encrypted === null) {
          return res.status(503).json({
            error: 'Criptografia de chave BYOK não configurada no servidor. A chave não foi salva.',
            code: 'BYOK_ENCRYPTION_NOT_CONFIGURED'
          });
        }
        finalKey = encrypted;
      }

      store.byokConfig = {
        enabled: Boolean(b.enabled),
        provider,
        model: String(b.model || '').trim(),
        baseUrl: checkedBaseUrl.url,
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

    // Gate 0: plano e crédito de indicação só nascem de pagamento/webhook
    // verificado no servidor. Cliente autenticado não se auto-promove nem
    // forja conversão/liquidação/cancelamento de referral.
    if (SERVER_ONLY_PLAN_ACTIONS.has(action)) {
      return res.status(403).json({
        error: 'Alteração de plano/indicação exige pagamento confirmado no servidor.',
        code: 'PAYMENT_CONFIRMATION_REQUIRED'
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

    if (action === 'referral_preview_invoice') {
      const sub = resolveEffectiveSubscription(store, user.id);
      const cfg = getPlanConfig(req.body?.plan || sub.effectivePlan);
      const cycle = String(req.body?.billingCycle || sub.billingCycle || 'monthly') === 'annual' ? 'annual' : 'monthly';
      const defaultGross = cycle === 'annual' ? cfg.annualTotalPrice : cfg.monthlyPrice;
      const gross = req.body?.invoiceAmount !== undefined ? Number(req.body.invoiceAmount) : defaultGross;
      if (req.body?.commit) {
        return res.status(403).json({ error: 'Uso de crédito de indicação exige fatura/pagamento confirmado no servidor.', code: 'PAYMENT_CONFIRMATION_REQUIRED' });
      }
      const commit = false;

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
