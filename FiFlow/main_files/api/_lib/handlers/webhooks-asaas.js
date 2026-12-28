// api/_lib/handlers/webhooks-asaas.js
// Webhook Asaas: ativa/renova/cancela plano SOMENTE a partir de evento com
// token válido. É a única porta de entrada de mudança de plano paga (Gate 0).

import { supabaseRequest, getUserStore, saveUserStore, invalidateUserStoreCache } from '../supabase.js';
import { normalizeStoreShape } from '../openfinance-sync.js';
import {
  getAsaasConfig,
  validateAsaasWebhookToken,
  parseExternalReference,
  applyAsaasBillingEvent,
  ensureBillingState
} from '../asaas-billing.js';
import { resolveEffectiveSubscription, getPlanConfig } from '../plans-entitlements.js';
import { revokeExcessForUser } from '../openfinance-revoke.js';

const PLAN_RANK = { freemium: 0, premium: 1, pro: 2 };

/**
 * Missão Malvo: se o evento de billing REBAIXOU o plano efetivo
 * (downgrade, cancelamento, estorno, fim de período), revoga na hora os
 * consentimentos Open Finance além do limite do novo plano — cada
 * consentimento ativo custa R$ 4,00/mês. Grant admin ilimitado nunca é
 * revogado. Best-effort: falha aqui não derruba o webhook (o evento já
 * foi aplicado e a resposta ao Asaas não pode virar erro por isso).
 */
async function revokeExcessAfterPlanChange(userId, store, prevPlan) {
  try {
    const sub = resolveEffectiveSubscription(store, userId);
    const newPlan = sub.effectivePlan || 'freemium';
    if (sub.isUnlimited) return { skipped: true, reason: 'admin_unlimited' };
    const dropped = (PLAN_RANK[newPlan] ?? 0) < (PLAN_RANK[prevPlan] ?? 0);
    if (!dropped) return { skipped: true, reason: 'no_downgrade' };
    const newLimit = getPlanConfig(newPlan).limits.maxBankConnections;
    const result = await revokeExcessForUser({ userId, newLimit, reason: `plan_${prevPlan}_to_${newPlan}` });
    if (result.revoked?.length) {
      console.log(`[Asaas Webhook] Missão Malvo: ${result.revoked.length} consentimento(s) excedente(s) revogado(s) para ${userId} (${prevPlan} → ${newPlan}).`);
    }
    if (result.errors?.length) {
      console.warn('[Asaas Webhook] Missão Malvo: falhas ao revogar excedentes:', JSON.stringify(result.errors).slice(0, 400));
    }
    return result;
  } catch (e) {
    console.warn('[Asaas Webhook] Revogação de excedentes falhou (webhook segue):', e?.message || e);
    return { skipped: true, reason: 'revoke_failed' };
  }
}

async function recordWebhookEvent(eventKey, payload) {
  // Tabela aditiva (migração 20261227_billing_asaas). Best-effort: se ainda
  // não existir, a idempotência cai para a store do usuário.
  try {
    const check = await supabaseRequest(`/asaas_webhook_events?event_key=eq.${encodeURIComponent(eventKey)}&select=id&limit=1`);
    if (check.ok) {
      const rows = await check.json().catch(() => []);
      if (Array.isArray(rows) && rows.length > 0) return { duplicate: true };
      await supabaseRequest('/asaas_webhook_events', {
        method: 'POST',
        body: JSON.stringify({ event_key: eventKey, event_type: payload.event || 'unknown', user_id: payload.userId || null, received_at: new Date().toISOString() })
      }).catch(() => {});
    }
  } catch { }
  return { duplicate: false };
}

async function findUserId(event) {
  const ref = parseExternalReference(event?.payment?.externalReference) || parseExternalReference(event?.subscription?.externalReference);
  if (ref?.userId) return ref.userId;
  const subId = event?.payment?.subscription || event?.subscription?.id;
  const customerId = event?.payment?.customer || event?.subscription?.customer;
  try {
    if (subId) {
      const res = await supabaseRequest(`/billing_subscriptions?asaas_subscription_id=eq.${encodeURIComponent(subId)}&select=user_id&limit=1`);
      if (res.ok) { const rows = await res.json().catch(() => []); if (rows?.[0]?.user_id) return String(rows[0].user_id); }
    }
    if (customerId) {
      const res = await supabaseRequest(`/billing_subscriptions?asaas_customer_id=eq.${encodeURIComponent(customerId)}&select=user_id&limit=1`);
      if (res.ok) { const rows = await res.json().catch(() => []); if (rows?.[0]?.user_id) return String(rows[0].user_id); }
    }
  } catch { }
  return null;
}

async function syncBillingTables(userId, store) {
  const sub = store.subscription || {};
  const billing = ensureBillingState(store);
  try {
    await supabaseRequest('/user_subscriptions', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        user_id: String(userId),
        plan: sub.plan || 'freemium',
        billing_cycle: sub.billingCycle || 'monthly',
        status: sub.status || 'active',
        source: sub.source || 'asaas',
        current_period_start: sub.currentPeriodStart || null,
        current_period_end: sub.currentPeriodEnd || null,
        auto_revert_to_freemium: Boolean(sub.autoRevertToFreemium),
        updated_at: new Date().toISOString()
      })
    });
  } catch { }
  try {
    await supabaseRequest('/billing_subscriptions', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        user_id: String(userId),
        provider: 'asaas',
        asaas_customer_id: billing.asaasCustomerId || null,
        asaas_subscription_id: billing.asaasSubscriptionId || null,
        plan: billing.plan || sub.plan || null,
        cycle: billing.cycle || sub.billingCycle || null,
        status: billing.status || 'none',
        cancel_at_period_end: Boolean(billing.cancelAtPeriodEnd),
        current_period_end: sub.currentPeriodEnd || null,
        updated_at: new Date().toISOString()
      })
    });
  } catch { }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, asaas-access-token');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  const config = getAsaasConfig();
  const auth = validateAsaasWebhookToken(req, config.webhookToken);
  if (!auth.valid) {
    console.warn(`[Asaas Webhook] Rejeitado (${auth.reason}).`);
    return res.status(401).json({ error: 'Webhook não autorizado.' });
  }

  const event = req.body || {};
  const type = String(event.event || '');
  if (!type) return res.status(200).json({ received: true, ignored: 'no event type' });

  try {
    const userId = await findUserId(event);
    if (!userId) {
      console.warn(`[Asaas Webhook] Evento ${type} sem usuário identificável; ignorado.`);
      return res.status(200).json({ received: true, ignored: 'user not found' });
    }

    const eventKey = `${type}:${event.payment?.id || event.subscription?.id || ''}:${userId}`;
    const idem = await recordWebhookEvent(eventKey, { event: type, userId });
    if (idem.duplicate) return res.status(200).json({ received: true, duplicate: true });

    const rawStore = await getUserStore(userId, true);
    if (!rawStore) return res.status(200).json({ received: true, ignored: 'store not found' });
    const store = normalizeStoreShape(rawStore, userId);
    const prevPlan = resolveEffectiveSubscription(store, userId).effectivePlan || 'freemium';
    const result = applyAsaasBillingEvent(store, event);
    let revokeResult = null;
    if (result.applied) {
      await saveUserStore(userId, store);
      invalidateUserStoreCache?.(userId);
      await syncBillingTables(userId, store);
      revokeResult = await revokeExcessAfterPlanChange(userId, store, prevPlan);
    }
    return res.status(200).json({ received: true, applied: result.applied, reason: result.reason, revoke: revokeResult });
  } catch (error) {
    console.error('[Asaas Webhook Error]:', error?.message || error);
    return res.status(500).json({ error: 'Erro interno ao processar webhook Asaas.' });
  }
}
