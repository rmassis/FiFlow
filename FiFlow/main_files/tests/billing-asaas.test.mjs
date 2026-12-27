// Billing Asaas — testes com mocks (nenhuma chamada real, nenhum valor cobrado).
// Cobre: preços oficiais, payload de assinatura, token do webhook,
// ativação de plano SOMENTE com pagamento confirmado, idempotência,
// renovação, atraso, reembolso e cancelamento ao fim do período.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ASAAS_PLAN_PRICES,
  getAsaasConfig,
  buildSubscriptionPayload,
  buildExternalReference,
  parseExternalReference,
  validateAsaasWebhookToken,
  applyAsaasBillingEvent,
  asaasRequest
} from '../api/_lib/asaas-billing.js';

test('preços: Premium 14,90 e Pro 24,90 no mensal; anual fecha com PLAN_CONFIGS', () => {
  assert.equal(ASAAS_PLAN_PRICES.premium.monthly, 14.9);
  assert.equal(ASAAS_PLAN_PRICES.pro.monthly, 24.9);
  assert.equal(ASAAS_PLAN_PRICES.premium.annual, 118.8);
  assert.equal(ASAAS_PLAN_PRICES.pro.annual, 199.0);
});

test('config: sem ASAAS_API_KEY o billing está desconfigurado (falha fechado)', () => {
  const cfg = getAsaasConfig({});
  assert.equal(cfg.configured, false);
  const sandbox = getAsaasConfig({ ASAAS_API_KEY: 'k', ASAAS_ENV: 'sandbox' });
  assert.equal(sandbox.configured, true);
  assert.match(sandbox.baseUrl, /sandbox\.asaas\.com/);
});

test('payload de assinatura: valor, ciclo e referência externa rastreável', () => {
  const payload = buildSubscriptionPayload({
    customerId: 'cus_123', plan: 'premium', cycle: 'monthly', userId: 'user-1', nextDueDate: '2026-12-28'
  });
  assert.equal(payload.value, 14.9);
  assert.equal(payload.cycle, 'MONTHLY');
  assert.equal(payload.billingType, 'UNDEFINED');
  assert.equal(payload.externalReference, 'fiflow:user-1:premium:monthly');
  assert.deepEqual(parseExternalReference(payload.externalReference), { userId: 'user-1', plan: 'premium', cycle: 'monthly' });
  const annual = buildSubscriptionPayload({ customerId: 'cus_123', plan: 'pro', cycle: 'annual', userId: 'user-1' });
  assert.equal(annual.value, 199.0);
  assert.equal(annual.cycle, 'YEARLY');
  assert.equal(buildSubscriptionPayload({ customerId: '', plan: 'premium', cycle: 'monthly', userId: 'u' }), null);
  assert.equal(buildExternalReference('u', 'gold', 'monthly'), 'fiflow:u:gold:monthly');
  assert.equal(parseExternalReference('fiflow:u:gold:monthly'), null);
});

test('asaasRequest usa mock de fetch e nunca expõe a chave no erro', async () => {
  const calls = [];
  const fakeFetch = async (url, opts) => {
    calls.push({ url, opts });
    return { ok: true, status: 200, json: async () => ({ id: 'sub_1' }) };
  };
  const cfg = getAsaasConfig({ ASAAS_API_KEY: 'segredo-teste', ASAAS_ENV: 'sandbox' });
  const out = await asaasRequest(cfg, '/subscriptions', { method: 'POST', body: { a: 1 } }, fakeFetch);
  assert.equal(out.id, 'sub_1');
  assert.equal(calls[0].opts.headers.access_token, 'segredo-teste');
  const failFetch = async () => ({ ok: false, status: 400, json: async () => ({ errors: [{ code: 'invalid', description: 'valor inválido' }] }) });
  await assert.rejects(() => asaasRequest(cfg, '/subscriptions', { method: 'POST', body: {} }, failFetch), (err) => {
    assert.equal(err.message, 'valor inválido');
    assert.ok(!String(err.message).includes('segredo-teste'));
    return true;
  });
});

test('webhook: token válido passa; ausente/errado é rejeitado', () => {
  const req = (token) => ({ headers: token ? { 'asaas-access-token': token } : {} });
  assert.equal(validateAsaasWebhookToken(req('tok-123'), 'tok-123').valid, true);
  assert.equal(validateAsaasWebhookToken(req('tok-errado'), 'tok-123').valid, false);
  assert.equal(validateAsaasWebhookToken(req(null), 'tok-123').valid, false);
  assert.equal(validateAsaasWebhookToken(req('tok-123'), '').valid, false);
});

function confirmedEvent(overrides = {}) {
  return {
    event: 'PAYMENT_CONFIRMED',
    payment: {
      id: 'pay_1',
      subscription: 'sub_1',
      customer: 'cus_1',
      externalReference: 'fiflow:user-1:premium:monthly',
      ...overrides
    }
  };
}

test('plano NÃO muda em PAYMENT_CREATED; muda em PAYMENT_CONFIRMED', () => {
  const store = {};
  const created = applyAsaasBillingEvent(store, { event: 'PAYMENT_CREATED', payment: { id: 'pay_1', subscription: 'sub_1', externalReference: 'fiflow:user-1:premium:monthly' } }, new Date('2026-12-27T12:00:00Z'));
  assert.equal(created.applied, true);
  assert.equal(store.subscription, undefined); // checkout criado não promove ninguém
  const confirmed = applyAsaasBillingEvent(store, confirmedEvent(), new Date('2026-12-27T12:05:00Z'));
  assert.equal(confirmed.applied, true);
  assert.equal(store.subscription.plan, 'premium');
  assert.equal(store.subscription.status, 'active');
  assert.equal(store.subscription.source, 'asaas');
  assert.equal(store.subscription.currentPeriodEnd, '2027-01-27T12:05:00.000Z');
  assert.equal(store.billing.status, 'active');
});

test('idempotência: mesmo evento de pagamento não estende o período duas vezes', () => {
  const store = {};
  applyAsaasBillingEvent(store, confirmedEvent(), new Date('2026-12-27T12:00:00Z'));
  const endAfterFirst = store.subscription.currentPeriodEnd;
  const dup = applyAsaasBillingEvent(store, confirmedEvent(), new Date('2026-12-27T13:00:00Z'));
  assert.equal(dup.applied, false);
  assert.equal(dup.reason, 'duplicate_event');
  assert.equal(store.subscription.currentPeriodEnd, endAfterFirst);
});

test('renovação: novo pagamento estende a partir do fim do período vigente', () => {
  const store = {};
  applyAsaasBillingEvent(store, confirmedEvent(), new Date('2026-12-27T12:00:00Z'));
  const renewal = applyAsaasBillingEvent(store, confirmedEvent({ id: 'pay_2' }), new Date('2027-01-20T12:00:00Z'));
  assert.equal(renewal.applied, true);
  assert.equal(store.subscription.currentPeriodEnd, '2027-02-27T12:00:00.000Z');
});

test('atraso marca past_due sem derrubar o plano; reembolso cancela', () => {
  const store = {};
  applyAsaasBillingEvent(store, confirmedEvent(), new Date('2026-12-27T12:00:00Z'));
  const overdue = applyAsaasBillingEvent(store, { event: 'PAYMENT_OVERDUE', payment: { id: 'pay_9', subscription: 'sub_1' } }, new Date('2027-01-05T12:00:00Z'));
  assert.equal(overdue.applied, true);
  assert.equal(store.billing.status, 'past_due');
  assert.equal(store.subscription.plan, 'premium');
  assert.equal(store.subscription.status, 'active');
  const refund = applyAsaasBillingEvent(store, { event: 'PAYMENT_REFUNDED', payment: { id: 'pay_1', subscription: 'sub_1' } }, new Date('2027-01-06T12:00:00Z'));
  assert.equal(refund.applied, true);
  assert.equal(store.subscription.status, 'canceled');
  assert.equal(store.billing.status, 'canceled');
});

test('SUBSCRIPTION_DELETED = cancelamento ao fim do período (não corta na hora)', () => {
  const store = {};
  applyAsaasBillingEvent(store, confirmedEvent(), new Date('2026-12-27T12:00:00Z'));
  const endBefore = store.subscription.currentPeriodEnd;
  const del = applyAsaasBillingEvent(store, { event: 'SUBSCRIPTION_DELETED', subscription: { id: 'sub_1' } }, new Date('2026-12-28T12:00:00Z'));
  assert.equal(del.applied, true);
  assert.equal(store.billing.cancelAtPeriodEnd, true);
  assert.equal(store.subscription.status, 'active');
  assert.equal(store.subscription.currentPeriodEnd, endBefore);
});
