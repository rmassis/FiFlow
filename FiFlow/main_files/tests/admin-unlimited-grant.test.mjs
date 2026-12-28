// Concessão admin Pro ilimitada: somente grant_type admin_unlimited_lifetime,
// sem expires_at, remove os tetos diferenciados (conexões e IA gerenciada).
// VIP lifetime comum continua com os tetos normais do Pro.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  resolveEffectiveSubscription,
  checkOpenFinanceConnectionAllowance,
  checkAiRequestAllowance,
  checkOfxImportAllowance,
  isUnlimitedGrant
} from '../api/_lib/plans-entitlements.js';

const now = new Date();
const ym = now.toISOString().slice(0, 7);

function storeFor(grantType, aiUsed = 0) {
  return {
    _dbActiveGrant: {
      id: 'grant-test',
      granted_plan: 'pro',
      grant_type: grantType,
      starts_at: '2026-01-01T00:00:00.000Z',
      expires_at: null,
      revoked_at: null,
      reason: 'teste'
    },
    usage: {
      [ym]: {
        ofxImportedCount: 0,
        aiManagedRequestsCount: aiUsed,
        aiByokRequestsCount: 0
      }
    },
    transactions: [],
    accounts: []
  };
}

test('resolver: admin_unlimited_lifetime é Pro lifetime e ilimitado no futuro', () => {
  const store = storeFor('admin_unlimited_lifetime');
  const sub = resolveEffectiveSubscription(store, 'user-test', new Date('2035-01-01T00:00:00Z'));
  assert.equal(sub.plan, 'pro');
  assert.equal(sub.effectivePlan, 'pro');
  assert.equal(sub.status, 'active');
  assert.equal(sub.isLifetime, true);
  assert.equal(sub.isUnlimited, true);
  assert.equal(sub.currentPeriodEnd, null);
  assert.deepEqual(sub.limitsOverride, {
    maxBankConnections: null,
    maxMonthlyImportedTransactions: null,
    aiMonthlyQuota: null,
    byokEnabled: true
  });
  assert.equal(isUnlimitedGrant(store._dbActiveGrant), true);
});

test('cotas diferenciadas: conexões, IA gerenciada e importação sem teto', () => {
  const store = storeFor('admin_unlimited_lifetime', 100000);
  const openFinance = checkOpenFinanceConnectionAllowance(store, 'user-test', 100, now);
  assert.equal(openFinance.allowed, true);
  assert.equal(openFinance.limit, null);
  assert.equal(openFinance.remaining, null);
  assert.equal(openFinance.code, 'OK_ADMIN_UNLIMITED');

  const ai = checkAiRequestAllowance(store, 'user-test', now);
  assert.equal(ai.allowed, true);
  assert.equal(ai.quota, null);
  assert.equal(ai.remaining, null);
  assert.equal(ai.code, 'OK_ADMIN_UNLIMITED');

  const ofx = checkOfxImportAllowance(store, 'user-test', 100000, now);
  assert.equal(ofx.allowed, true);
  assert.equal(ofx.limit, null);
});

test('vip_lifetime comum não ganha cotas ilimitadas', () => {
  const store = storeFor('vip_lifetime', 100);
  const sub = resolveEffectiveSubscription(store, 'user-test', now);
  assert.equal(sub.isLifetime, true);
  assert.equal(sub.isUnlimited, false);
  assert.equal(isUnlimitedGrant(store._dbActiveGrant), false);

  const openFinance = checkOpenFinanceConnectionAllowance(store, 'user-test', 6, now);
  assert.equal(openFinance.allowed, false);
  assert.equal(openFinance.limit, 2); // Missão Malvo 28/12/2026: Pro = até 2 conexões

  const ai = checkAiRequestAllowance(store, 'user-test', now);
  assert.equal(ai.allowed, false);
  assert.equal(ai.quota, 100);
});

test('front reconhece a concessão ilimitada e protege comparações com null', () => {
  const front = readFileSync(new URL('../assets/js/fiflow-plans.js', import.meta.url), 'utf8');
  assert.match(front, /admin_unlimited_lifetime/);
  assert.match(front, /maxBankConnections !== null/);
  assert.match(front, /aiMonthlyQuota !== null/);
  assert.match(front, /getEffectivePlanConfig/);
});
