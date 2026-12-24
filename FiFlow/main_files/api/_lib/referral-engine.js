// api/_lib/referral-engine.js
// Motor Bilateral de Indicações ("Indique e Ganhe") do FiFlow
// Governança: D+8 (7 dias CDC), Bônus Anual Dobrado, Conversão Automática Freemium (30d), Abatimento em Fatura e Teto Anual (6 meses/ano).

import { resolveEffectiveSubscription } from './plans-entitlements.js';

export const REFERRAL_RULES = Object.freeze({
  holdDays: 8, // D+8 cobrindo o prazo legal de 7 dias de arrependimento (Art. 49 CDC)
  freemiumPassDays: 30,
  annualCapMonths: 6,
  referredBenefitLabel: '15 dias grátis de teste (ou 50% OFF na 1ª fatura)',
  rewards: Object.freeze({
    monthly: Object.freeze({
      premium: 14.90,
      pro: 24.90
    }),
    annual: Object.freeze({
      premium: 29.80,
      pro: 49.80
    })
  }),
  annualCaps: Object.freeze({
    freemium: 89.40, // 6x R$ 14,90
    premium: 89.40,  // 6x R$ 14,90
    pro: 149.40      // 6x R$ 24,90
  })
});

function round2(val) {
  return Math.round((Number(val) || 0) * 100) / 100;
}

export function buildReferralCode(userId = '') {
  const clean = String(userId || 'fiflow').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const suffix = (clean.slice(0, 6) + clean.slice(-2)).padEnd(8, 'F');
  return `FF-${suffix}`;
}

export function getAnnualCapForPlan(planId = 'freemium') {
  const key = String(planId || 'freemium').toLowerCase();
  return REFERRAL_RULES.annualCaps[key] ?? REFERRAL_RULES.annualCaps.freemium;
}

export function computeReferralRewardAmount(subscribedPlan, billingCycle = 'monthly') {
  const plan = String(subscribedPlan || '').toLowerCase();
  const cycle = String(billingCycle || 'monthly').toLowerCase() === 'annual' ? 'annual' : 'monthly';
  return REFERRAL_RULES.rewards[cycle]?.[plan] || 0;
}

export function ensureReferralState(store = {}, userId = null, now = new Date()) {
  if (!store || typeof store !== 'object') return { referralWallet: null, referrals: [] };
  const curYear = (now instanceof Date ? now : new Date(now)).getUTCFullYear();

  if (!store.referralWallet || typeof store.referralWallet !== 'object') {
    store.referralWallet = {
      referralCode: buildReferralCode(userId),
      availableBalance: 0,
      pendingBalance: 0,
      lifetimeEarned: 0,
      annualEarnedYear: curYear,
      annualEarnedAmount: 0,
      affiliateEligible: false,
      ledger: []
    };
  }

  const rw = store.referralWallet;
  if (!rw.referralCode) rw.referralCode = buildReferralCode(userId);
  if (rw.annualEarnedYear !== curYear) {
    rw.annualEarnedYear = curYear;
    rw.annualEarnedAmount = 0;
    rw.affiliateEligible = false;
  }
  rw.availableBalance = round2(Math.max(0, Number(rw.availableBalance) || 0));
  rw.pendingBalance = round2(Math.max(0, Number(rw.pendingBalance) || 0));
  rw.lifetimeEarned = round2(Math.max(0, Number(rw.lifetimeEarned) || 0));
  rw.annualEarnedAmount = round2(Math.max(0, Number(rw.annualEarnedAmount) || 0));
  if (!Array.isArray(rw.ledger)) rw.ledger = [];
  if (!Array.isArray(store.referrals)) store.referrals = [];

  return { referralWallet: rw, referrals: store.referrals };
}

/**
 * Registra uma nova indicação convertida com status PENDING e trava D+8.
 */
export function registerConvertedReferral(store, userId, {
  referredUserId,
  referredEmail = null,
  subscribedPlan = 'premium',
  billingCycle = 'monthly',
  firstInvoicePaidAt = new Date()
} = {}) {
  const plan = String(subscribedPlan || '').toLowerCase();
  if (plan !== 'premium' && plan !== 'pro') {
    throw new Error('Plano inválido para recompensa de indicação (use premium ou pro).');
  }
  const cycle = String(billingCycle || 'monthly').toLowerCase() === 'annual' ? 'annual' : 'monthly';
  const paidDate = firstInvoicePaidAt instanceof Date ? firstInvoicePaidAt : new Date(firstInvoicePaidAt);
  const releaseDate = new Date(paidDate.getTime() + REFERRAL_RULES.holdDays * 24 * 60 * 60 * 1000);

  const rewardAmount = computeReferralRewardAmount(plan, cycle);
  const { referralWallet, referrals } = ensureReferralState(store, userId, paidDate);

  const referral = {
    id: `ref_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    referrerUserId: String(userId || ''),
    referredUserId: String(referredUserId || ''),
    referredEmail: referredEmail ? String(referredEmail).trim() : null,
    referralCode: referralWallet.referralCode,
    subscribedPlan: plan,
    billingCycle: cycle,
    rewardAmount,
    referredBenefit: REFERRAL_RULES.referredBenefitLabel,
    status: 'PENDING',
    firstInvoicePaidAt: paidDate.toISOString(),
    releaseAt: releaseDate.toISOString(),
    releasedAt: null,
    cancelledAt: null,
    cancelReason: null,
    createdAt: new Date().toISOString()
  };

  referrals.unshift(referral);
  referralWallet.pendingBalance = round2(referralWallet.pendingBalance + rewardAmount);
  referralWallet.ledger.unshift({
    id: `led_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    referralId: referral.id,
    type: 'CREDIT_PENDING',
    amount: rewardAmount,
    description: `Indicação ${plan.toUpperCase()} (${cycle === 'annual' ? 'Anual 2x' : 'Mensal'}) em carência D+8`,
    createdAt: new Date().toISOString()
  });
  referralWallet.ledger = referralWallet.ledger.slice(0, 100);

  return { referral, referralWallet };
}

/**
 * Converte automaticamente créditos disponíveis de usuários Freemium em 30 dias de acesso Premium/Pro.
 */
export function applyReferralWalletBenefits(store, userId, now = new Date()) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const { referralWallet } = ensureReferralState(store, userId, nowDate);
  const sub = resolveEffectiveSubscription(store, userId, nowDate);

  // Somente converte automaticamente quando o usuário efetivo está no Freemium
  if (sub.effectivePlan !== 'freemium') {
    return { activated: false, plan: sub.effectivePlan, referralWallet };
  }

  if (referralWallet.availableBalance >= 24.90) {
    referralWallet.availableBalance = round2(referralWallet.availableBalance - 24.90);
    const periodEnd = new Date(nowDate.getTime() + REFERRAL_RULES.freemiumPassDays * 24 * 60 * 60 * 1000).toISOString();
    store.subscription = {
      plan: 'pro',
      billingCycle: 'monthly',
      status: 'active',
      source: 'referral_wallet',
      currentPeriodStart: nowDate.toISOString(),
      currentPeriodEnd: periodEnd,
      autoRevertToFreemium: true,
      updatedAt: nowDate.toISOString()
    };
    referralWallet.ledger.unshift({
      id: `led_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      referralId: null,
      type: 'DEBIT_FREEMIUM_PASS',
      amount: -24.90,
      description: 'Ativação automática de 30 dias do Plano Pro via saldo Indique e Ganhe',
      createdAt: nowDate.toISOString()
    });
    return { activated: true, plan: 'pro', currentPeriodEnd: periodEnd, referralWallet };
  }

  if (referralWallet.availableBalance >= 14.90) {
    referralWallet.availableBalance = round2(referralWallet.availableBalance - 14.90);
    const periodEnd = new Date(nowDate.getTime() + REFERRAL_RULES.freemiumPassDays * 24 * 60 * 60 * 1000).toISOString();
    store.subscription = {
      plan: 'premium',
      billingCycle: 'monthly',
      status: 'active',
      source: 'referral_wallet',
      currentPeriodStart: nowDate.toISOString(),
      currentPeriodEnd: periodEnd,
      autoRevertToFreemium: true,
      updatedAt: nowDate.toISOString()
    };
    referralWallet.ledger.unshift({
      id: `led_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      referralId: null,
      type: 'DEBIT_FREEMIUM_PASS',
      amount: -14.90,
      description: 'Ativação automática de 30 dias do Plano Premium via saldo Indique e Ganhe',
      createdAt: nowDate.toISOString()
    });
    return { activated: true, plan: 'premium', currentPeriodEnd: periodEnd, referralWallet };
  }

  return { activated: false, plan: 'freemium', referralWallet };
}

/**
 * Liquida indicações que cumpriram integralmente a trava anti-fraude D+8 + respeita teto anual de 6 meses.
 */
export function settleMaturedReferrals(store, userId, now = new Date()) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const { referralWallet, referrals } = ensureReferralState(store, userId, nowDate);
  const sub = resolveEffectiveSubscription(store, userId, nowDate);
  const annualCap = getAnnualCapForPlan(sub.effectivePlan);

  let settledCount = 0;
  let totalReleased = 0;

  // Ordena cronologicamente da mais antiga para a mais recente
  const pendingMatured = referrals
    .filter((r) => {
      if (!r || r.status !== 'PENDING' || !r.firstInvoicePaidAt || !r.releaseAt) return false;
      return nowDate.getTime() >= Date.parse(r.releaseAt);
    })
    .sort((a, b) => Date.parse(a.createdAt || 0) - Date.parse(b.createdAt || 0));

  for (const ref of pendingMatured) {
    const remainingCap = round2(Math.max(0, annualCap - referralWallet.annualEarnedAmount));
    const credited = round2(Math.min(Number(ref.rewardAmount) || 0, remainingCap));

    ref.status = 'AVAILABLE';
    ref.releasedAt = nowDate.toISOString();
    ref.creditedAmount = credited;

    referralWallet.pendingBalance = round2(Math.max(0, referralWallet.pendingBalance - (Number(ref.rewardAmount) || 0)));
    referralWallet.availableBalance = round2(referralWallet.availableBalance + credited);
    referralWallet.lifetimeEarned = round2(referralWallet.lifetimeEarned + credited);
    referralWallet.annualEarnedAmount = round2(referralWallet.annualEarnedAmount + credited);
    referralWallet.affiliateEligible = referralWallet.annualEarnedAmount >= annualCap;

    referralWallet.ledger.unshift({
      id: `led_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      referralId: ref.id,
      type: 'CREDIT_AVAILABLE',
      amount: credited,
      description: credited < ref.rewardAmount
        ? `Crédito liberado D+8 com teto anual de ${REFERRAL_RULES.annualCapMonths} meses/ano atingido`
        : `Crédito liberado após carência D+8 (${ref.subscribedPlan.toUpperCase()})`,
      createdAt: nowDate.toISOString()
    });

    settledCount += 1;
    totalReleased = round2(totalReleased + credited);
  }

  referralWallet.affiliateEligible = referralWallet.annualEarnedAmount >= annualCap;
  referralWallet.ledger = referralWallet.ledger.slice(0, 100);

  const autoActivation = applyReferralWalletBenefits(store, userId, nowDate);

  return {
    settledCount,
    totalReleased,
    annualCap,
    autoActivation,
    referralWallet
  };
}

/**
 * Cancela/estorna automaticamente créditos em caso de reembolso nos 7 dias (CDC) ou chargeback.
 */
export function cancelOrRefundReferral(store, userId, referralId, reason = 'refund_within_7_days', now = new Date()) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const { referralWallet, referrals } = ensureReferralState(store, userId, nowDate);
  const target = referrals.find((r) => String(r.id) === String(referralId));
  if (!target) {
    throw new Error('Indicação não encontrada para cancelamento/estorno.');
  }
  if (target.status === 'CANCELLED') {
    return { referral: target, referralWallet, alreadyCancelled: true };
  }

  const prevStatus = target.status;
  const amt = round2(Number(target.creditedAmount ?? target.rewardAmount) || 0);

  target.status = 'CANCELLED';
  target.cancelledAt = nowDate.toISOString();
  target.cancelReason = String(reason || 'refund_within_7_days');

  if (prevStatus === 'PENDING') {
    referralWallet.pendingBalance = round2(Math.max(0, referralWallet.pendingBalance - (Number(target.rewardAmount) || 0)));
  } else if (prevStatus === 'AVAILABLE') {
    referralWallet.availableBalance = round2(Math.max(0, referralWallet.availableBalance - amt));
    referralWallet.annualEarnedAmount = round2(Math.max(0, referralWallet.annualEarnedAmount - amt));
    referralWallet.lifetimeEarned = round2(Math.max(0, referralWallet.lifetimeEarned - amt));
    const sub = resolveEffectiveSubscription(store, userId, nowDate);
    referralWallet.affiliateEligible = referralWallet.annualEarnedAmount >= getAnnualCapForPlan(sub.effectivePlan);
  }

  referralWallet.ledger.unshift({
    id: `led_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    referralId: target.id,
    type: 'CREDIT_CANCELLED',
    amount: -amt,
    description: `Crédito estornado automaticamente (${target.cancelReason})`,
    createdAt: nowDate.toISOString()
  });
  referralWallet.ledger = referralWallet.ledger.slice(0, 100);

  return { referral: target, referralWallet };
}

/**
 * Abate automaticamente o saldo disponível da referral_wallet na próxima fatura de renovação (Premium/Pro).
 */
export function applyWalletToRenewalInvoice(store, userId, invoiceAmount, { commit = false, now = new Date() } = {}) {
  const nowDate = now instanceof Date ? now : new Date(now);
  const { referralWallet } = ensureReferralState(store, userId, nowDate);
  const gross = round2(Math.max(0, Number(invoiceAmount) || 0));
  const creditApplied = round2(Math.min(referralWallet.availableBalance, gross));
  const netAmountDue = round2(Math.max(0, gross - creditApplied));

  if (commit && creditApplied > 0) {
    referralWallet.availableBalance = round2(referralWallet.availableBalance - creditApplied);
    referralWallet.ledger.unshift({
      id: `led_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      referralId: null,
      type: 'DEBIT_INVOICE',
      amount: -creditApplied,
      description: netAmountDue === 0
        ? 'Fatura de renovação 100% quitada com créditos Indique e Ganhe'
        : `Abatimento automático de créditos na fatura (restante: R$ ${netAmountDue.toFixed(2)})`,
      createdAt: nowDate.toISOString()
    });
    referralWallet.ledger = referralWallet.ledger.slice(0, 100);
  }

  return {
    grossAmount: gross,
    creditApplied,
    netAmountDue,
    remainingWalletBalance: referralWallet.availableBalance,
    referralWallet
  };
}
