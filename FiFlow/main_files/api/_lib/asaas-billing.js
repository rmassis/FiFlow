// api/_lib/asaas-billing.js
// Billing Asaas do FiFlow: checkout de assinatura (Premium/Pro), webhook com
// token, idempotência e ciclo de status. Regra de ouro (Gate 0): o plano do
// usuário SÓ muda quando um pagamento confirmado chega pelo webhook do Asaas
// validado no servidor — nenhum endpoint autenticado promove plano.
//
// Segredos vivem apenas em variáveis de ambiente do servidor:
//   ASAAS_API_KEY        (chave da API Asaas — nunca vai ao cliente nem ao log)
//   ASAAS_WEBHOOK_TOKEN  (token configurado no webhook do painel Asaas)
//   ASAAS_ENV            ('sandbox' opcional; padrão = produção da conta)
//   ASAAS_API_URL        (override opcional da base da API)
// Sem ASAAS_API_KEY o billing responde 503 (falha fechado), nunca cobra nada.

export const ASAAS_PLAN_PRICES = Object.freeze({
  premium: Object.freeze({ monthly: 14.9, annual: 118.8 }),
  pro: Object.freeze({ monthly: 24.9, annual: 199.0 })
});

export const BILLING_SOURCE = 'asaas';

export function getAsaasConfig(env = process.env) {
  const apiKey = String(env.ASAAS_API_KEY || '').trim();
  const webhookToken = String(env.ASAAS_WEBHOOK_TOKEN || '').trim();
  const explicitBase = String(env.ASAAS_API_URL || '').trim().replace(/\/+$/, '');
  const isSandbox = String(env.ASAAS_ENV || '').trim().toLowerCase() === 'sandbox';
  const baseUrl = explicitBase || (isSandbox ? 'https://sandbox.asaas.com/api/v3' : 'https://api.asaas.com/v3');
  return {
    apiKey,
    webhookToken,
    baseUrl,
    isSandbox,
    configured: Boolean(apiKey),
    webhookConfigured: Boolean(webhookToken)
  };
}

export function planPrice(plan, cycle) {
  const p = ASAAS_PLAN_PRICES[String(plan || '').toLowerCase()];
  if (!p) return null;
  return cycle === 'annual' ? p.annual : p.monthly;
}

export function buildExternalReference(userId, plan, cycle) {
  return `fiflow:${String(userId)}:${String(plan).toLowerCase()}:${cycle === 'annual' ? 'annual' : 'monthly'}`;
}

export function parseExternalReference(ref) {
  const parts = String(ref || '').split(':');
  if (parts.length !== 4 || parts[0] !== 'fiflow') return null;
  const [, userId, plan, cycle] = parts;
  if (!userId || !ASAAS_PLAN_PRICES[plan]) return null;
  return { userId, plan, cycle: cycle === 'annual' ? 'annual' : 'monthly' };
}

export function todayInSaoPaulo(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now);
}

export function buildSubscriptionPayload({ customerId, plan, cycle, userId, nextDueDate }) {
  const value = planPrice(plan, cycle);
  if (!customerId || value === null) return null;
  return {
    customer: String(customerId),
    billingType: 'UNDEFINED', // cliente escolhe Pix, boleto ou cartão na fatura Asaas
    value,
    nextDueDate: nextDueDate || todayInSaoPaulo(),
    cycle: cycle === 'annual' ? 'YEARLY' : 'MONTHLY',
    description: `FiFlow ${String(plan).toLowerCase() === 'pro' ? 'Pro' : 'Premium'} (${cycle === 'annual' ? 'anual' : 'mensal'})`,
    externalReference: buildExternalReference(userId, plan, cycle)
  };
}

export async function asaasRequest(config, path, { method = 'GET', body } = {}, fetchImpl = fetch) {
  if (!config?.configured) {
    const err = new Error('Billing Asaas não configurado no servidor.');
    err.code = 'BILLING_NOT_CONFIGURED';
    throw err;
  }
  const res = await fetchImpl(`${config.baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      access_token: config.apiKey,
      'User-Agent': 'FiFlow/1.0 (billing)'
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const first = Array.isArray(data?.errors) ? data.errors[0] : null;
    const err = new Error(first?.description || `Asaas respondeu HTTP ${res.status}`);
    err.code = first?.code || `ASAAS_HTTP_${res.status}`;
    err.status = res.status;
    throw err;
  }
  return data;
}

// O Asaas envia o token do webhook no header 'asaas-access-token'.
// Comparação em tempo constante para não vazar o token por timing.
export function validateAsaasWebhookToken(req, expectedToken) {
  const expected = String(expectedToken || '').trim();
  if (!expected) return { valid: false, reason: 'webhook_token_not_configured' };
  const headers = req?.headers || {};
  const provided = String(headers['asaas-access-token'] || headers['Asaas-Access-Token'] || '').trim();
  if (!provided) return { valid: false, reason: 'missing_token' };
  if (provided.length !== expected.length) return { valid: false, reason: 'token_mismatch' };
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0 ? { valid: true } : { valid: false, reason: 'token_mismatch' };
}

export function addCyclePeriod(fromIso, cycle) {
  const d = new Date(fromIso);
  if (cycle === 'annual') d.setUTCFullYear(d.getUTCFullYear() + 1);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString();
}

export function ensureBillingState(store) {
  if (!store.billing || typeof store.billing !== 'object') {
    store.billing = {
      provider: 'asaas',
      status: 'none',
      plan: null,
      cycle: null,
      asaasCustomerId: null,
      asaasSubscriptionId: null,
      processedEventKeys: [],
      updatedAt: null
    };
  }
  if (!Array.isArray(store.billing.processedEventKeys)) store.billing.processedEventKeys = [];
  return store.billing;
}

// Aplica um evento de webhook à store do usuário (função pura/testável).
// Retorna { applied, reason }. Idempotente por chave de evento
// (evento + payment/subscription id): reenvio do Asaas não duplica efeito.
export function applyAsaasBillingEvent(store, event, now = new Date()) {
  const billing = ensureBillingState(store);
  const type = String(event?.event || '').trim();
  const payment = event?.payment || {};
  const subscriptionId = String(payment.subscription || event?.subscription?.id || billing.asaasSubscriptionId || '');
  const paymentId = String(payment.id || '');
  const eventKey = `${type}:${paymentId || subscriptionId || 'na'}`;
  if (billing.processedEventKeys.includes(eventKey)) {
    return { applied: false, reason: 'duplicate_event' };
  }

  const ref = parseExternalReference(payment.externalReference) || parseExternalReference(event?.subscription?.externalReference);
  const plan = ref?.plan || billing.plan;
  const cycle = ref?.cycle || billing.cycle || 'monthly';
  const nowIso = now.toISOString();
  let applied = false;
  let reason = 'ignored_event';

  const markProcessed = () => {
    billing.processedEventKeys = [...billing.processedEventKeys.slice(-99), eventKey];
    billing.updatedAt = nowIso;
  };

  if (type === 'PAYMENT_CONFIRMED' || type === 'PAYMENT_RECEIVED') {
    if (!plan || !ASAAS_PLAN_PRICES[plan]) return { applied: false, reason: 'unknown_plan' };
    // Renovação: estende a partir do fim do período vigente se ele ainda
    // estiver no futuro; senão, a partir do pagamento.
    const prevEndMs = store.subscription?.currentPeriodEnd ? Date.parse(store.subscription.currentPeriodEnd) : NaN;
    const baseIso = Number.isFinite(prevEndMs) && prevEndMs > now.getTime() && store.subscription?.plan === plan
      ? store.subscription.currentPeriodEnd
      : nowIso;
    store.subscription = {
      plan,
      billingCycle: cycle,
      status: 'active',
      source: BILLING_SOURCE,
      currentPeriodStart: baseIso,
      currentPeriodEnd: addCyclePeriod(baseIso, cycle),
      autoRevertToFreemium: true,
      updatedAt: nowIso
    };
    billing.status = 'active';
    billing.plan = plan;
    billing.cycle = cycle;
    if (subscriptionId) billing.asaasSubscriptionId = subscriptionId;
    if (payment.customer) billing.asaasCustomerId = String(payment.customer);
    billing.lastPaymentId = paymentId || billing.lastPaymentId || null;
    billing.lastPaymentAt = nowIso;
    billing.cancelAtPeriodEnd = false;
    applied = true;
    reason = 'payment_confirmed_plan_activated';
  } else if (type === 'PAYMENT_OVERDUE') {
    // Atraso não derruba o plano na hora: marca past_due no billing e mantém
    // o acesso até o fim do período já pago (o resolvedor expira depois).
    billing.status = 'past_due';
    billing.lastOverdueAt = nowIso;
    applied = true;
    reason = 'marked_past_due';
  } else if (type === 'PAYMENT_REFUNDED' || type === 'PAYMENT_DELETED') {
    if (store.subscription?.source === BILLING_SOURCE) {
      store.subscription = {
        ...store.subscription,
        status: 'canceled',
        autoRevertToFreemium: true,
        updatedAt: nowIso
      };
    }
    billing.status = 'canceled';
    billing.canceledAt = nowIso;
    applied = true;
    reason = 'payment_reversed_plan_canceled';
  } else if (type === 'SUBSCRIPTION_DELETED' || type === 'SUBSCRIPTION_INACTIVATED') {
    // Cancelamento no Asaas = não renova. O acesso continua até o fim do
    // período pago; o resolvedor de entitlements reverte depois disso.
    billing.status = 'canceling';
    billing.cancelAtPeriodEnd = true;
    billing.canceledAt = nowIso;
    applied = true;
    reason = 'subscription_canceled_at_period_end';
  } else if (type === 'SUBSCRIPTION_CREATED' || type === 'SUBSCRIPTION_UPDATED' || type === 'PAYMENT_CREATED') {
    if (subscriptionId) billing.asaasSubscriptionId = subscriptionId;
    if (plan) { billing.plan = plan; billing.cycle = cycle; }
    if (billing.status === 'none') billing.status = 'pending';
    applied = true;
    reason = 'billing_state_synced';
  }

  if (applied) markProcessed();
  return { applied, reason };
}

export function sanitizeBillingForClient(store) {
  const b = store?.billing;
  if (!b || typeof b !== 'object') return { provider: 'asaas', status: 'none' };
  return {
    provider: 'asaas',
    status: b.status || 'none',
    plan: b.plan || null,
    cycle: b.cycle || null,
    cancelAtPeriodEnd: Boolean(b.cancelAtPeriodEnd),
    lastPaymentAt: b.lastPaymentAt || null,
    updatedAt: b.updatedAt || null
  };
}
