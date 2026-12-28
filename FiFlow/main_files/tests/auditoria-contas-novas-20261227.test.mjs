// Auditoria de criação de contas novas (27/12/2026): regressões dos achados
// corrigidos no PR da auditoria. Fixture 100% sintética, sem dados reais.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveEffectiveSubscription, getPeriodYM } from '../api/_lib/plans-entitlements.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('identidade: nenhum fallback com nome/e-mail de pessoa real no caminho do usuário', () => {
  const store = read('api/store.js');
  assert.ok(!store.includes("|| 'Rodrigo Magalhães'"), 'api/store.js ainda cai para nome do titular');
  assert.ok(!store.includes("|| 'rmassis1@gmail.com'"), 'api/store.js ainda cai para e-mail do titular');
  const data = read('assets/js/fiflow-data.js');
  assert.ok(!data.includes("user.fullName || 'Rodrigo Magalhães'"));
  assert.ok(!data.includes("user.email || 'rmassis1@gmail.com'"));
});

test('cadastro: register semeia userProfile, registra aceite e não derruba por falha de persistência', () => {
  const reg = read('api/_lib/handlers/auth-register.js');
  assert.match(reg, /userProfile:\s*\{\s*fname:/);
  assert.match(reg, /termsAcceptance/);
  assert.match(reg, /storeProvisioned/);
  assert.match(reg, /rawPassword\.length < 8/);
});

test('cadastro Google: primeiro GET semeia userProfile a partir da conta', () => {
  const store = read('api/store.js');
  assert.match(store, /store\.userProfile = \{\s*\.\.\.store\.userProfile,\s*fname:/);
});

test('billing_status é alcançável dentro do bloco GET de /api/plans', () => {
  const plans = read('api/plans.js');
  const getIdx = plans.indexOf("if (req.method === 'GET') {");
  const billingIdx = plans.indexOf("action === 'billing_status'");
  const retIdx = plans.indexOf('buildEntitlementsResponse(store, user.id, activeConns)');
  assert.ok(getIdx >= 0 && billingIdx > getIdx && billingIdx < retIdx, 'billing_status fora do caminho GET');
  assert.equal(plans.split("action === 'billing_status'").length - 1, 1, 'billing_status duplicado');
});

test('PlanGuard usa a chave de token real e signed-out=true; cota de IA anunciada = servidor (100)', () => {
  const plans = read('assets/js/fiflow-plans.js');
  assert.match(plans, /fiflow_access_token/);
  assert.ok(!plans.includes('fiflow_supabase_access_token'));
  assert.match(plans, /fiflow_signed_out'\) === 'true'/);
  assert.ok(!plans.includes('250 req/mês') && !plans.includes('250 requisições/mês'));
});

test('gates de importação OFX/CSV hidratam entitlements antes da cota', () => {
  const store = read('api/store.js');
  const hyd = store.split('hydrateStoreEntitlementsFromDb(').length - 1;
  assert.ok(hyd >= 5, `esperava >=5 hidratações (GET + 4 gates), achei ${hyd}`);
});

test('purge de caches inclui snapshot do Radar e descartes de contas previstas', () => {
  const supa = read('assets/js/supabase.js');
  assert.match(supa, /fiFlow_leak_radar_snapshot/);
  assert.match(supa, /fiflow_discarded_predicted_bills/);
});

test('cache da store vale para conta vazia do próprio dono', () => {
  const data = read('assets/js/fiflow-data.js');
  assert.ok(!data.includes('parsed.store.transactions.length > 0'));
  assert.ok(!data.includes('cached.store.transactions?.length > 0'));
});

test('past_due mantém o plano até o fim do período pago; depois reverte', () => {
  const store = { subscription: { plan: 'pro', status: 'past_due', currentPeriodStart: '2026-12-01T00:00:00Z', currentPeriodEnd: '2027-01-01T00:00:00Z' } };
  const during = resolveEffectiveSubscription(store, 'user-novo', new Date('2026-12-27T12:00:00Z'));
  assert.equal(during.effectivePlan, 'pro');
  const after = resolveEffectiveSubscription(store, 'user-novo', new Date('2027-01-02T12:00:00Z'));
  assert.equal(after.effectivePlan, 'freemium');
});

test('cancelamento ao fim do período mantém até o fim; cancelamento imediato reverte', () => {
  const base = { plan: 'premium', currentPeriodStart: '2026-12-01T00:00:00Z', currentPeriodEnd: '2027-01-01T00:00:00Z' };
  const atEnd = resolveEffectiveSubscription({ subscription: { ...base, status: 'canceled', cancelAtPeriodEnd: true } }, 'u', new Date('2026-12-27T12:00:00Z'));
  assert.equal(atEnd.effectivePlan, 'premium');
  const now = resolveEffectiveSubscription({ subscription: { ...base, status: 'canceled' } }, 'u', new Date('2026-12-27T12:00:00Z'));
  assert.equal(now.effectivePlan, 'freemium');
});

test('getPeriodYM usa o fuso America/Sao_Paulo (virada do mês às 00h local)', () => {
  // 2027-01-01T01:30Z = 2026-12-31 22:30 em São Paulo → ainda dezembro
  assert.equal(getPeriodYM(new Date('2027-01-01T01:30:00Z')), '2026-12');
  // 2027-01-01T04:00Z = 2027-01-01 01:00 em São Paulo → janeiro
  assert.equal(getPeriodYM(new Date('2027-01-01T04:00:00Z')), '2027-01');
});

test('purge de standby filtra no servidor e pagina (sem teto de 1000)', () => {
  const purge = read('api/_lib/standby-purge.js');
  assert.match(purge, /metadata->>standby=eq\.true/);
  assert.match(purge, /offset=\$\{offset\}/);
});

test('Radar: aumento sem base anterior positiva não gera Infinity%', () => {
  const ins = read('assets/js/fiflow-insights.js');
  assert.match(ins, /\(Number\(prev\.valor\) \|\| 0\) > 0/);
});

test('senha de criação unificada em 8 (register, signup, checkout, tradução)', () => {
  assert.match(read('assets/js/fiflow-auth.js'), /password\.length < 8/);
  assert.match(read('assets/js/fiflow-home-checkout.js'), /password\.length < 8/);
  assert.match(read('assets/js/supabase.js'), /pelo menos 8 caracteres/);
});
