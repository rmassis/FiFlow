import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  checkOpenFinanceConnectionAllowance,
  checkOpenFinanceConnectionAllowanceForUser
} from '../api/_lib/plans-entitlements.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(root, rel), 'utf8');

const USER_ID = '860075db-2821-437d-948f-add5e4e15acc';
const USER = { id: USER_ID, email: 'rodriguesmyckaelly@gmail.com' };
const GRANT = {
  id: 'cafba0ce-1b5f-4d61-bfdf-3b286157cd26',
  user_id: USER_ID,
  granted_plan: 'pro',
  grant_type: 'admin_unlimited_lifetime',
  starts_at: '2026-12-27T23:10:45Z',
  expires_at: null,
  revoked_at: null
};

test('regressão: store crua sem subscription cai no Freemium e bloqueia (causa do banner)', () => {
  const allowance = checkOpenFinanceConnectionAllowance({}, USER_ID, 0, new Date('2026-12-27T23:20:00Z'));
  assert.equal(allowance.allowed, false);
  assert.equal(allowance.code, 'OPEN_FINANCE_LOCKED');
  assert.match(allowance.reason, /a partir do plano Premium/);
});

test('gate assíncrono hidrata o grant relacional antes de checar a cota', async () => {
  const store = { transactions: [], accounts: [] }; // sem subscription, como getUserStore devolve
  let hydrateCalls = 0;
  const hydrateFn = async (target, user) => {
    hydrateCalls += 1;
    assert.equal(user.id, USER_ID);
    target._dbActiveGrant = GRANT;
    target._entitlementsHydrated = true;
    return target;
  };

  const allowance = await checkOpenFinanceConnectionAllowanceForUser(
    store, USER, 0, new Date('2026-12-27T23:20:00Z'), hydrateFn
  );
  assert.equal(hydrateCalls, 1);
  assert.equal(allowance.allowed, true);
  assert.equal(allowance.plan, 'pro');
  assert.equal(allowance.limit, null);
  assert.equal(allowance.remaining, null);
  assert.equal(allowance.code, 'OK_ADMIN_UNLIMITED');

  // Segunda checagem na mesma store não reidrata.
  const again = await checkOpenFinanceConnectionAllowanceForUser(
    store, USER, 5, new Date('2026-12-27T23:21:00Z'), hydrateFn
  );
  assert.equal(hydrateCalls, 1);
  assert.equal(again.allowed, true);
  assert.equal(again.code, 'OK_ADMIN_UNLIMITED');
});

test('handlers Pluggy usam o gate hidratado, nunca a checagem síncrona na store crua', () => {
  for (const rel of [
    'api/_lib/handlers/pluggy-connect-token.js',
    'api/_lib/handlers/pluggy-custom-connect.js',
    'api/_lib/handlers/pluggy-item-connected.js'
  ]) {
    const src = read(rel);
    assert.match(src, /checkOpenFinanceConnectionAllowanceForUser/, rel);
    assert.match(src, /await checkOpenFinanceConnectionAllowanceForUser\(store \|\| \{\}, user,/, rel);
    assert.doesNotMatch(src, /const allowance = checkOpenFinanceConnectionAllowance\(/, rel);
  }
});

test('front sincroniza o PlanGuard em todos os caminhos de cache da store', () => {
  const data = read('assets/js/fiflow-data.js');
  assert.match(data, /global\.PlanGuard\?\.syncFromStore\?\.\(cached\.store\)/);
  assert.match(data, /global\.PlanGuard\?\.syncFromStore\?\.\(cachedForEtag\.store\)/);
  assert.match(data, /if \(global\.PlanGuard && !global\.PlanGuard\.getSnapshot\?\.\(\)\.loaded\) \{\s*await global\.PlanGuard\.refreshEntitlements\(true\)/);
  assert.match(data, /tokenData\.allowance \|\| tokenData/);
  assert.match(data, /syncData\.allowance \|\| syncData/);
});

test('asset bump para furar o cache do front corrigido', () => {
  assert.match(read('build-vercel.mjs'), /ASSET_VERSION = '\d+\.\d+/);
});
