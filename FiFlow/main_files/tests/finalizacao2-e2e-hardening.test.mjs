// Finalização 2 — E2E (mocks) das jornadas principais + hardening:
// 1) Billing Asaas ponta a ponta: checkout (API mockada) -> webhook com
//    token -> plano ativo -> status -> cancelamento ao fim do período.
// 2) BYOK dummy: cifrar/decifrar em memória, sem salvar chave real.
// 3) P99: anomalia vira TAG na ingestão, sem mudar flow_nature.
// 4) SSRF: fetch com IP pinado — privado recusado, público conecta no IP
//    validado, redirect não é seguido.
// 5) Cron de purge em dry-run: lista vencidos sem apagar nada.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  getAsaasConfig, buildSubscriptionPayload, asaasRequest,
  validateAsaasWebhookToken, applyAsaasBillingEvent, ensureBillingState
} from '../api/_lib/asaas-billing.js';
import { resolveEffectiveSubscription } from '../api/_lib/plans-entitlements.js';
import { encryptByokKey, decryptByokKey, isEncryptedByok, byokEncryptionConfigured } from '../api/_lib/byok-crypto.js';
import { enrichNewTransactionFase3, p99ThresholdCents } from '../api/_lib/raw-ingestion.js';
import { fetchPublicHttpsPinned, isPrivateOrReservedIp } from '../api/_lib/security-gate0.js';
import { purgeExpiredStandbyConnections } from '../api/_lib/standby-purge.js';

test('E2E billing sandbox/mock: checkout -> webhook confirmado -> status -> cancelamento', async () => {
  const cfg = getAsaasConfig({ ASAAS_API_KEY: 'dummy-sandbox-key', ASAAS_WEBHOOK_TOKEN: 'tok-e2e', ASAAS_ENV: 'sandbox' });
  assert.equal(cfg.isSandbox, true);
  const calls = [];
  const fakeAsaas = async (url, opts) => {
    calls.push({ url, opts });
    if (url.endsWith('/customers')) return { ok: true, status: 200, json: async () => ({ id: 'cus_e2e' }) };
    if (url.endsWith('/subscriptions')) return { ok: true, status: 201, json: async () => ({ id: 'sub_e2e', invoiceUrl: 'https://sandbox.asaas.com/i/e2e' }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const customer = await asaasRequest(cfg, '/customers', { method: 'POST', body: { name: 'E2E', email: 'e2e@example.com' } }, fakeAsaas);
  const payload = buildSubscriptionPayload({ customerId: customer.id, plan: 'pro', cycle: 'monthly', userId: 'user-e2e', nextDueDate: '2026-12-28' });
  const sub = await asaasRequest(cfg, '/subscriptions', { method: 'POST', body: payload }, fakeAsaas);
  assert.equal(sub.id, 'sub_e2e');
  assert.ok(sub.invoiceUrl.includes('sandbox.asaas.com'));

  const store = {};
  ensureBillingState(store).asaasSubscriptionId = sub.id;
  // Webhook sem token NÃO ativa.
  const badReq = { headers: { 'asaas-access-token': 'errado' } };
  assert.equal(validateAsaasWebhookToken(badReq, cfg.webhookToken).valid, false);
  assert.equal(store.subscription, undefined);
  // Webhook com token + PAYMENT_CONFIRMED ativa.
  const goodReq = { headers: { 'asaas-access-token': 'tok-e2e' } };
  assert.equal(validateAsaasWebhookToken(goodReq, cfg.webhookToken).valid, true);
  const applied = applyAsaasBillingEvent(store, {
    event: 'PAYMENT_CONFIRMED',
    payment: { id: 'pay_e2e', subscription: sub.id, customer: customer.id, externalReference: payload.externalReference }
  }, new Date('2026-12-27T12:00:00Z'));
  assert.equal(applied.applied, true);
  const status = resolveEffectiveSubscription(store, 'user-e2e', new Date('2026-12-28T12:00:00Z'));
  assert.equal(status.effectivePlan, 'pro');
  // Cancelamento ao fim do período mantém acesso até o fim.
  applyAsaasBillingEvent(store, { event: 'SUBSCRIPTION_DELETED', subscription: { id: sub.id } }, new Date('2026-12-29T12:00:00Z'));
  assert.equal(store.billing.cancelAtPeriodEnd, true);
  const still = resolveEffectiveSubscription(store, 'user-e2e', new Date('2026-12-30T12:00:00Z'));
  assert.equal(still.effectivePlan, 'pro');
  const after = resolveEffectiveSubscription(store, 'user-e2e', new Date('2027-02-01T12:00:00Z'));
  assert.equal(after.effectivePlan, 'freemium');
});

test('E2E BYOK dummy: cifrar/decifrar em memória; adulteração e chave errada falham fechado', () => {
  const env = { FIFLOW_BYOK_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64') };
  assert.equal(byokEncryptionConfigured(env), true);
  const enc = encryptByokKey('sk-dummy-e2e-nao-real', env);
  assert.ok(isEncryptedByok(enc));
  assert.ok(!enc.includes('sk-dummy'));
  assert.equal(decryptByokKey(enc, env), 'sk-dummy-e2e-nao-real');
  const tampered = enc.slice(0, -4) + 'AAAA';
  assert.equal(decryptByokKey(tampered, env), '');
  const other = { FIFLOW_BYOK_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64') };
  assert.equal(decryptByokKey(enc, other), '');
  assert.equal(encryptByokKey('x', {}), null); // sem chave de ambiente: fail-closed
});

test('P99: valor extremo ganha tag de anomalia sem mudar a natureza operacional', () => {
  const history = Array.from({ length: 100 }, (_, i) => 1000 + i * 100); // R$10..R$109 em centavos
  const p99 = p99ThresholdCents(history);
  assert.ok(p99 > 0);
  const normal = enrichNewTransactionFase3(
    { description: 'Padaria do bairro', amount: -50, direction: 'outflow', categorySource: 'bank' },
    { historyAmountsCents: history }
  );
  assert.equal(normal.anomalyP99, undefined);
  const outlier = enrichNewTransactionFase3(
    { description: 'Boleto grande', amount: -9000, direction: 'outflow', categorySource: 'bank' },
    { historyAmountsCents: history }
  );
  assert.equal(outlier.anomalyP99, true);
  assert.equal(outlier.flowNature, 'OPERATIONAL_EXPENSE'); // natureza NÃO vira extraordinária
  assert.ok(outlier.contextTags.includes('anomaly_p99'));
  assert.ok(outlier.contextTags.includes('outlier'));
  // Sem amostra mínima, nada é marcado.
  const few = enrichNewTransactionFase3(
    { description: 'X', amount: -9000, direction: 'outflow', categorySource: 'bank' },
    { historyAmountsCents: [100, 200] }
  );
  assert.equal(few.anomalyP99, undefined);
});

test('SSRF pinned: privado recusado; público conecta no IP validado; redirect não seguido', async () => {
  const pubLookup = async () => [{ address: '93.184.216.34' }];
  const privLookup = async () => [{ address: '10.0.0.5' }];
  const mixedLookup = async () => [{ address: '93.184.216.34' }, { address: '169.254.169.254' }];
  let seen = null;
  const transport = async (opts) => { seen = opts; return { status: 200, headers: {}, bodyText: '{"ok":true}' }; };
  const okRes = await fetchPublicHttpsPinned('https://ollama.example.com:8443/v1/chat/completions', { method: 'POST', body: '{}', lookupFn: pubLookup, transportFn: transport });
  assert.equal(okRes.ok, true);
  assert.equal(seen.ip, '93.184.216.34');
  assert.equal(seen.hostname, 'ollama.example.com');
  assert.deepEqual(await okRes.json(), { ok: true });
  const priv = await fetchPublicHttpsPinned('https://ollama.example.com:8443/x', { lookupFn: privLookup, transportFn: transport });
  assert.equal(priv.ok, false);
  const mixed = await fetchPublicHttpsPinned('https://ollama.example.com:8443/x', { lookupFn: mixedLookup, transportFn: transport });
  assert.equal(mixed.ok, false); // qualquer IP privado no conjunto recusa tudo
  const redir = await fetchPublicHttpsPinned('https://ollama.example.com:8443/x', { lookupFn: pubLookup, transportFn: async () => ({ status: 302, headers: { location: 'https://169.254.169.254/' }, bodyText: '' }) });
  assert.equal(redir.ok, false);
  assert.equal(redir.status, 302); // devolvido, não seguido
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
});

test('Cron purge dry-run: seleciona só vencidos >30d, sem apagar nada', async () => {
  const rows = [
    { id: 'c1', user_id: 'user-a', item_id: 'item-vencido', metadata: { standby: true, revokedAt: '2026-11-20T00:00:00Z', purgeAfter: '2026-12-20T00:00:00Z' } },
    { id: 'c2', user_id: 'user-a', item_id: 'item-recente', metadata: { standby: true, revokedAt: '2026-12-20T00:00:00Z', purgeAfter: '2027-01-19T00:00:00Z' } },
    { id: 'c3', user_id: 'user-b', item_id: 'item-ativo', metadata: { standby: false } }
  ];
  const out = await purgeExpiredStandbyConnections('2026-12-27T12:00:00Z', { dryRun: true, listConnectionsFn: async () => rows });
  assert.equal(out.dryRun, true);
  assert.equal(out.expiredCount, 1);
  assert.equal(out.wouldPurge[0].itemId, 'item-vencido');
  assert.deepEqual(out.results, []);
});
