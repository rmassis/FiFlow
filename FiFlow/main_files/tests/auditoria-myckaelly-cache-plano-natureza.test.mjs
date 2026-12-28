// Auditoria da conta nova (Myckaelly) — 2026-12-27/28.
// Achados: (1) Copiloto/cache mostravam dados da conta anterior após troca
// de login; (2) Configurações/badge exibiam Freemium para quem tem grant
// Pro ilimitado; (3) Painel de outubro com despesa R$ 0 porque TODAS as
// saídas eram Pix p/ o próprio titular marcados como transferência interna
// sem contraparte; (4) regras seed conferidas contra a taxonomia canônica.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { reconcileInterAccountTransfers, GLOBAL_SYSTEM_RULES } from '../api/_lib/categorizer.js';
import { flowNatureOf } from '../api/_lib/financial-model.js';

const require = createRequire(import.meta.url);
const S = require('../assets/js/fiflow-selectors.js');
const ENGINE = require('../assets/js/fiflow-categorization-engine.js');
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const REF = new Date('2026-10-20T15:00:00Z');

/* ---------- Achado 3: transferência p/ si mesmo sem contraparte ---------- */

function singleAccountStore(transactions) {
  return {
    accounts: [{ id: 'acc-inter', name: 'Inter', bank: 'Inter', type: 'checking' }],
    transactions
  };
}

test('outubro: Pix p/ próprio titular sem contraparte conta como despesa', () => {
  const store = singleAccountStore([
    { id: 'o1', accountId: 'acc-inter', date: '2026-10-03', amount: -355, description: 'Pix enviado MYCKAELLY BRAGA RODRIGUES', cat: 'Transferência Enviada', isTransfer: true, status: 'Liquidado' },
    { id: 'o2', accountId: 'acc-inter', date: '2026-10-12', amount: -97, description: 'Pix enviado MYCKAELLY BRAGA RODRIGUES', cat: 'Transferência Enviada', isTransfer: true, status: 'Liquidado' },
    { id: 'o3', accountId: 'acc-inter', date: '2026-10-02', amount: 300, description: 'Pix recebido ELIDA BRAGA', cat: 'PIX Recebido', status: 'Liquidado' }
  ]);
  const res = reconcileInterAccountTransfers(store);
  assert.equal(res.unpairedSelfTransfers, 2);
  const [o1, o2] = store.transactions;
  for (const t of [o1, o2]) {
    assert.equal(t.isTransfer, false);
    assert.equal(t.flowNature, 'OPERATIONAL_EXPENSE');
    assert.equal(t.selfTransferUnpaired, true);
    assert.equal(t.needsIdentification, true);
    assert.ok(t.contextTags.includes('self_transfer_unpaired'));
  }
  const model = S.buildNormalizedModel({
    accounts: store.accounts,
    transactions: store.transactions.map((t) => ({
      id: t.id, contaId: t.accountId, data: t.date, period: t.date.slice(0, 7),
      amount: t.amount, descricao: t.description, cat: t.cat, status: 'efetivado',
      isTransfer: t.isTransfer, flowNature: t.flowNature, selfTransferUnpaired: t.selfTransferUnpaired
    }))
  }, REF);
  assert.equal(S.getDespesaMes(model, '2026-10', REF), 452);
  assert.equal(S.getReceitaMes(model, '2026-10', REF), 300);
});

test('com contraparte em outra conta conectada, segue transferência neutra', () => {
  const store = {
    accounts: [
      { id: 'acc-a', name: 'A', bank: 'Banco A', type: 'checking' },
      { id: 'acc-b', name: 'B', bank: 'Banco B', type: 'checking' }
    ],
    transactions: [
      { id: 'p1', accountId: 'acc-a', date: '2026-10-05', amount: -500, description: 'Pix enviado TITULAR', cat: 'Transferência Enviada', isTransfer: true, status: 'Liquidado' },
      { id: 'p2', accountId: 'acc-b', date: '2026-10-05', amount: 500, description: 'Pix recebido TITULAR', cat: 'Transferência Recebida', isTransfer: true, status: 'Liquidado' }
    ]
  };
  const res = reconcileInterAccountTransfers(store);
  assert.equal(res.unpairedSelfTransfers, 0);
  assert.ok(store.transactions.every((t) => t.isTransfer && !t.selfTransferUnpaired));
});

test('edição manual do usuário nunca é reclassificada pelo Pass 4', () => {
  const store = singleAccountStore([
    { id: 'm1', accountId: 'acc-inter', date: '2026-10-03', amount: -200, description: 'Pix enviado MYCKAELLY', cat: 'Transferência Enviada', isTransfer: true, userEditedCat: true, status: 'Liquidado' }
  ]);
  const res = reconcileInterAccountTransfers(store);
  assert.equal(res.unpairedSelfTransfers, 0);
  assert.equal(store.transactions[0].isTransfer, true);
});

test('seletor respeita a decisão selfTransferUnpaired mesmo com categoria de transferência', () => {
  assert.equal(S.isTransferTransaction({ cat: 'Transferência Enviada', selfTransferUnpaired: true }), false);
  assert.equal(S.isTransferTransaction({ cat: 'Transferência Enviada' }), true);
  assert.equal(flowNatureOf({ amount: -50, isTransfer: true, selfTransferUnpaired: true, description: 'Pix enviado' }), 'OPERATIONAL_EXPENSE');
});

/* ---------- Achado 1: cache/conversa amarrados ao user_id ---------- */

test('logout limpa cache v5 da store e conversa do Copiloto (supabase.js)', () => {
  const src = read('../assets/js/supabase.js');
  assert.match(src, /purgeUserScopedCaches\(\)/);
  assert.match(src, /'fiflow_v2_store_cache_v5'/);
  assert.match(src, /fiflow_copilot_conversation_id/);
  assert.match(src, /clearSession\(\) \{[\s\S]*?this\.purgeUserScopedCaches\(\)/);
  // Troca de conta sem logout limpo também invalida (setSession).
  assert.match(src, /setSession\(session\) \{[\s\S]*?prevUserId[\s\S]*?this\.purgeUserScopedCaches\(\)/);
});

test('cache da store é gravado e lido amarrado ao user_id (fiflow-data.js)', () => {
  const src = read('../assets/js/fiflow-data.js');
  assert.match(src, /userId: store\?\._user\?\.id \|\| currentAuthUserId\(\)/);
  assert.match(src, /String\(ownerId\) !== me/);
  assert.match(src, /clearStoredCache\(\);\s*\n\s*return null;/);
});

test('Copiloto: conversa retomada só do mesmo usuário e nome nunca vem de cache alheio', () => {
  const src = read('../assets/js/fiflow-ai-chat.js');
  assert.match(src, /parsedConv\.userId/);
  assert.match(src, /JSON\.stringify\(\{ id: conversationId, userId: currentCopilotUserId\(\) \}\)/);
  assert.match(src, /String\(ownerId\) === me/);
});

/* ---------- Achado 2: plano exibido = entitlements do usuário ---------- */

test('badge de plano só é sobrescrito com snapshot carregado (nada de Freemium provisório)', () => {
  const src = read('../assets/js/fiflow-data.js');
  assert.match(src, /planSnap\?\.loaded && planSnap\.planConfig/);
  assert.doesNotMatch(src, /global\.PlanGuard\?\.getPlanConfig\?\.\(\)/);
  assert.match(src, /fiflow:plans-updated/);
  assert.match(src, /refreshEntitlements\(true\)/);
});

test('PlanGuard reseta ao trocar de usuário e busca entitlements quando a store não traz', () => {
  const src = read('../assets/js/fiflow-plans.js');
  assert.match(src, /function bindUser\(userId\)/);
  assert.match(src, /state\.userId !== uid/);
  assert.match(src, /bindUser\(storePayload\?\._user\?\.id \|\| null\)/);
  assert.match(src, /refreshEntitlements\(true\)\.catch/);
});

/* ---------- Achado 4: regras seed canônicas ---------- */

test('regras globais seed usam categorias canônicas da taxonomia FiFlow', () => {
  const byId = Object.fromEntries(GLOBAL_SYSTEM_RULES.map((r) => [r.id, r.cat]));
  assert.equal(byId['sys-sendas-supermercado'], 'Supermercado');
  assert.equal(byId['sys-linq-internet'], 'Internet / TV a Cabo');
  assert.equal(byId['sys-samsung-eletronicos'], 'Eletrônicos');
  for (const r of GLOBAL_SYSTEM_RULES) {
    assert.ok(ENGINE.VALID_CATEGORIES.includes(r.cat), `categoria fora da taxonomia: ${r.cat}`);
  }
  // Grupos (pai) são rótulos de organização, não destino de regra:
  assert.equal(ENGINE.categoryGroupOf('Supermercado'), 'Alimentação');
  assert.equal(ENGINE.categoryGroupOf('Internet / TV a Cabo'), 'Moradia');
  assert.equal(ENGINE.categoryGroupOf('Eletrônicos'), 'Compras');
});
