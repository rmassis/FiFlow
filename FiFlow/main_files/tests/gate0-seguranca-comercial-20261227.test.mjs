import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  SERVER_ONLY_PLAN_ACTIONS,
  assertPublicHttpsUrlResolvesPublic,
  isCronAuthorized,
  preserveServerOwnedStoreFields,
  sanitizeStoreForClient,
  validateByokBaseUrl,
  validatePublicHttpsUrl
} from '../api/_lib/security-gate0.js';

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8');

test('sync: x-vercel-cron forjado não autoriza; CRON_SECRET exato autoriza', () => {
  assert.equal(isCronAuthorized({ headers: { 'x-vercel-cron': '1' } }, { CRON_SECRET: 'segredo' }), false);
  assert.equal(isCronAuthorized({ headers: { authorization: 'Bearer errado' } }, { CRON_SECRET: 'segredo' }), false);
  assert.equal(isCronAuthorized({ headers: { authorization: 'Bearer segredo' } }, { CRON_SECRET: 'segredo' }), true);
  assert.equal(isCronAuthorized({ headers: { authorization: 'Bearer segredo' } }, {}), false);
  const sync = read('../api/sync.js');
  assert.match(sync, /if \(!cronAuthorized\)/);
  assert.doesNotMatch(sync, /x-vercel-cron.*Boolean|DEFAULT_USER_ID/);
});

test('set_plan/referral mutável são server-only', () => {
  for (const action of ['set_plan', 'referral_register', 'referral_settle', 'referral_cancel']) {
    assert.equal(SERVER_ONLY_PLAN_ACTIONS.has(action), true, action);
  }
  const plans = read('../api/plans.js');
  assert.match(plans, /PAYMENT_CONFIRMATION_REQUIRED/);
  assert.doesNotMatch(plans, /registerConvertedReferral\(|cancelOrRefundReferral\(/);
  assert.match(plans, /if \(req\.body\?\.commit\)/);
});

test('store: cliente não forja plano, cota, BYOK, 2FA nem referral', () => {
  const incoming = {
    accounts: [], transactions: [],
    subscription: { plan: 'pro', status: 'active' },
    usage: { '2026-12': { aiManagedRequestsCount: 0 } },
    byokConfig: { enabled: true, provider: 'openai', apiKey: 'forjada' },
    securitySettings: { twoFactorEnabled: true, twoFactorSecret: 'forjado' },
    referralWallet: { balance: 9999 }, referrals: [{ id: 'fake' }],
    copilotActions: [{ id: 'fake' }], _entitlements: { plan: 'pro' }
  };
  const previous = {
    subscription: { plan: 'freemium', status: 'active' },
    usage: { '2026-12': { aiManagedRequestsCount: 7 } },
    byokConfig: { enabled: false, provider: 'openai', apiKey: 'real' },
    securitySettings: { twoFactorEnabled: false, twoFactorSecret: null },
    referralWallet: { balance: 0 }, referrals: [], copilotActions: []
  };
  preserveServerOwnedStoreFields(incoming, previous);
  assert.equal(incoming.subscription.plan, 'freemium');
  assert.equal(incoming.usage['2026-12'].aiManagedRequestsCount, 7);
  assert.equal(incoming.byokConfig.apiKey, 'real');
  assert.equal(incoming.securitySettings.twoFactorSecret, null);
  assert.equal(incoming.referralWallet.balance, 0);
  assert.deepEqual(incoming.referrals, []);
  assert.equal('_entitlements' in incoming, false);

  const fresh = { subscription: { plan: 'pro' }, referralWallet: { balance: 10 } };
  preserveServerOwnedStoreFields(fresh, null);
  assert.equal('subscription' in fresh, false);
  assert.equal('referralWallet' in fresh, false);
});

test('sync/store: BYOK e 2FA nunca voltam crus', () => {
  const store = {
    transactions: [{ id: '1', apiKey: 'nested-secret' }],
    byokConfig: { enabled: true, provider: 'openai', model: 'x', apiKey: 'sk-1234567890' },
    securitySettings: {
      twoFactorEnabled: true,
      twoFactorSecret: 'TOTPSECRET',
      pendingSecret: 'PENDING',
      backupCodes: ['1111'],
      backupCodesCount: 1
    },
    credentials: { clientSecret: 'x' }
  };
  const clean = sanitizeStoreForClient(store);
  const serialized = JSON.stringify(clean);
  assert.equal(serialized.includes('sk-1234567890'), false);
  assert.equal(serialized.includes('TOTPSECRET'), false);
  assert.equal(serialized.includes('PENDING'), false);
  assert.equal(serialized.includes('nested-secret'), false);
  assert.equal(clean.byokConfig.hasKey, true);
  assert.equal(clean.securitySettings.twoFactorEnabled, true);
  assert.equal(store.byokConfig.apiKey, 'sk-1234567890', 'sanitização não muta a store do servidor');

  for (const path of [
    '../api/sync.js',
    '../api/_lib/handlers/pluggy-sync.js',
    '../api/_lib/handlers/pluggy-item-connected.js',
    '../api/_lib/handlers/pluggy-disconnect.js',
    '../api/_lib/handlers/auth-register.js'
  ]) {
    assert.match(read(path), /sanitizeStoreForClient\(/, path);
  }
});

test('SSRF BYOK: localhost, privado, metadata e HTTP são recusados', () => {
  for (const url of [
    'http://ollama.example.com:11434',
    'https://localhost:11434',
    'https://127.0.0.1:11434',
    'https://10.0.0.5:11434',
    'https://169.254.169.254/latest/meta-data',
    'https://[::1]:11434',
    'https://ollama.internal:11434',
    'https://user:pass@ollama.example.com',
    'https://ollama.example.com:22'
  ]) {
    assert.equal(validateByokBaseUrl('ollama', url).ok, false, url);
  }
  assert.equal(validateByokBaseUrl('ollama', 'https://ollama.example.com:11434').ok, true);
  assert.equal(validateByokBaseUrl('openai', 'https://evil.example.com').ok, false);
  assert.equal(validateByokBaseUrl('openai', '').ok, true);
  assert.equal(validatePublicHttpsUrl('https://api.example.com/path?x=1').ok, false);
});

test('SSRF DNS: domínio público resolvendo para privado é recusado no uso', async () => {
  const privateLookup = async () => [{ address: '10.1.2.3', family: 4 }];
  const publicLookup = async () => [{ address: '8.8.8.8', family: 4 }];
  assert.equal((await assertPublicHttpsUrlResolvesPublic('https://ollama.example.com', privateLookup)).ok, false);
  assert.equal((await assertPublicHttpsUrlResolvesPublic('https://ollama.example.com', publicLookup)).ok, true);
});

test('ai-config e Copiloto têm gate de plano antes de IA/leitura financeira', () => {
  const config = read('../api/_lib/handlers/ai-config.js');
  assert.match(config, /checkAiRequestAllowance\(store, user\.id\)/);
  assert.ok(config.indexOf('checkAiRequestAllowance') < config.indexOf("getSystemConfig('ai_engine')"));
  assert.match(config, /assertPublicHttpsUrlResolvesPublic/);
  assert.match(config, /redirect: 'error'/);

  const assistant = read('../api/_lib/handlers/ai-assistant.js');
  assert.match(assistant, /checkFeatureAccess\(gateStore \|\| \{\}, user\.id, 'ai_consultant'\)/);
  assert.ok(assistant.indexOf('copilotGate') < assistant.indexOf('parseCopilotIntent(agentMessage)'));
  assert.match(assistant, /validateByokBaseUrl\('ollama', cfg\.baseUrl\)/);
  assert.match(assistant, /assertPublicHttpsUrlResolvesPublic\(checked\.url\)/);
});
