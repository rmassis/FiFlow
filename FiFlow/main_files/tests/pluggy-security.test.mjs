import test from 'node:test';
import assert from 'node:assert/strict';

import {
  assertItemOwnership,
  ItemOwnershipError,
  normalizeConnectionState,
  sanitizeUserFacingError,
  acquireSyncLock,
  releaseSyncLock,
  validatePluggyWebhookAuth,
  checkAndRecordWebhookIdempotency,
  canFamilyMemberAccessAccount
} from '../api/_lib/pluggy-security.js';
import { getAuthenticatedUser } from '../api/_lib/supabase.js';
import { deduplicateTransactions } from '../api/_lib/categorizer.js';
import { mapPluggyStatusToDb } from '../api/_lib/openfinance-sync.js';

function makeMockSupabase(connections = []) {
  return async (path) => {
    if (path.startsWith('/bank_connections')) {
      const m = path.match(/item_id=eq\.([^&]+)/);
      const itemId = m ? decodeURIComponent(m[1]) : '';
      const rows = connections.filter((c) => c.item_id === itemId);
      return { ok: true, json: async () => rows };
    }
    if (path.startsWith('/pluggy_webhook_events')) {
      return { ok: true, json: async () => [] };
    }
    return { ok: true, json: async () => [] };
  };
}

test('1. Connect Token e vinculação pendente exigem clientUserId do usuário correto', async () => {
  const supabaseFn = makeMockSupabase([]);
  const res = await assertItemOwnership('user-a', 'item-new-1', {
    allowPendingPluggyItem: true,
    supabaseRequestFn: supabaseFn,
    getItemFn: async () => ({ id: 'item-new-1', clientUserId: 'user-a', status: 'UPDATED' })
  });
  assert.equal(res.owned, true);
  assert.equal(res.source, 'pluggy_pending');
});

test('2. Usuário não autenticado em produção é rejeitado (null)', async () => {
  const user = await getAuthenticatedUser({ headers: { host: 'app.fiflow.com.br' } });
  assert.equal(user, null);
});

test('3. IDOR bloqueado: Usuário A não pode acessar/desconectar/sincronizar itemId do Usuário B', async () => {
  const supabaseFn = makeMockSupabase([
    { id: 'conn-b', user_id: 'user-b', item_id: 'item-b-1', is_active: true, connection_status: 'connected' }
  ]);

  await assert.rejects(
    () => assertItemOwnership('user-a', 'item-b-1', { supabaseRequestFn: supabaseFn }),
    (err) => err instanceof ItemOwnershipError && err.status === 403 && err.code === 'ITEM_OWNERSHIP_FORBIDDEN'
  );
});

test('4. Separação estrita entre Usuário A e Usuário B no mesmo banco', async () => {
  const supabaseFn = makeMockSupabase([
    { id: 'conn-a', user_id: 'user-a', item_id: 'item-a-1', is_active: true },
    { id: 'conn-b', user_id: 'user-b', item_id: 'item-b-1', is_active: true }
  ]);

  const ownedA = await assertItemOwnership('user-a', 'item-a-1', { supabaseRequestFn: supabaseFn });
  assert.equal(ownedA.connection.user_id, 'user-a');

  await assert.rejects(
    () => assertItemOwnership('user-a', 'item-b-1', { supabaseRequestFn: supabaseFn }),
    ItemOwnershipError
  );
});

test('5. Sincronização controlada previne chamadas concorrentes e cooldown excessivo', () => {
  const lockKey = `sync:test:${Date.now()}`;
  const first = acquireSyncLock(lockKey, 10000);
  assert.equal(first.acquired, true);

  const concurrent = acquireSyncLock(lockKey, 10000);
  assert.equal(concurrent.acquired, false);
  assert.equal(concurrent.reason, 'in_progress');

  releaseSyncLock(lockKey, { markCooldown: true });
  const tooSoon = acquireSyncLock(lockKey, 10000);
  assert.equal(tooSoon.acquired, false);
  assert.equal(tooSoon.reason, 'cooldown');
});

test('6. Prevenção de transações duplicadas na ingestão', () => {
  const txs = [
    { id: 'p-1', pluggyTransactionId: 'p-1', accountId: 'acc-1', date: '2026-12-10', amount: -59.9, description: 'MERCADO' },
    { id: 'p-1', pluggyTransactionId: 'p-1', accountId: 'acc-1', date: '2026-12-10', amount: -59.9, description: 'MERCADO' }
  ];
  const deduped = deduplicateTransactions(txs);
  assert.equal(deduped.deduplicated.length, 1);
  assert.equal(deduped.removedCount, 1);
});

test('7. Tratamento de falhas da API Pluggy sem vazar detalhes técnicos internos', () => {
  const friendlyLogin = sanitizeUserFacingError(new Error('Falha Pluggy LOGIN_ERROR clientSecret redacted'));
  assert.equal(friendlyLogin.includes('clientSecret'), false);
  assert.match(friendlyLogin, /autenticar no banco/i);

  const friendlyRate = sanitizeUserFacingError(new Error('Falha (429) rate limit'));
  assert.match(friendlyRate, /Aguarde alguns segundos/i);
});

test('8. Reconexão bancária (updateItemId) só permitida ao proprietário do itemId', async () => {
  const supabaseFn = makeMockSupabase([
    { id: 'conn-a', user_id: 'user-a', item_id: 'item-a-1', is_active: true, connection_status: 'error' }
  ]);
  const ok = await assertItemOwnership('user-a', 'item-a-1', { supabaseRequestFn: supabaseFn });
  assert.equal(ok.owned, true);

  await assert.rejects(
    () => assertItemOwnership('user-c', 'item-a-1', { supabaseRequestFn: supabaseFn }),
    ItemOwnershipError
  );
});

test('9. Desconexão preserva dados históricos em standby de 30 dias (soft disconnect)', async () => {
  const mod = await import('../api/_lib/handlers/pluggy-disconnect.js');
  assert.equal(typeof mod.default, 'function');
  // Garantia estrutural (27/12/2026): revogar nunca apaga — marca standby
  // de 30 dias; o apagamento é exclusivo do job de purge pós-prazo.
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../api/_lib/handlers/pluggy-disconnect.js', import.meta.url), 'utf8');
  assert.match(src, /assertItemOwnership\(user\.id,\s*itemId\)/);
  assert.match(src, /applyStandbyToStore/);
  assert.doesNotMatch(src, /purgeHistoricalData/);
});

test('10. Webhooks validam segredo e garantem idempotência em eventos duplicados', async () => {
  const bad = validatePluggyWebhookAuth({ headers: { 'x-pluggy-webhook-secret': 'errado' } }, 'segredo-oficial');
  assert.equal(bad.valid, false);

  const good = validatePluggyWebhookAuth({ headers: { 'x-pluggy-webhook-secret': 'segredo-oficial' } }, 'segredo-oficial');
  assert.equal(good.valid, true);

  const key = `evt:test:${Date.now()}`;
  const first = await checkAndRecordWebhookIdempotency(key, { supabaseRequestFn: null });
  assert.equal(first.duplicate, false);

  const second = await checkAndRecordWebhookIdempotency(key, { supabaseRequestFn: null });
  assert.equal(second.duplicate, true);
});

test('11. Atualização e normalização de status do ciclo de vida da conexão', () => {
  assert.equal(mapPluggyStatusToDb('UPDATED'), 'connected');
  assert.equal(mapPluggyStatusToDb('WAITING_USER_INPUT'), 'pending');
  assert.equal(mapPluggyStatusToDb('LOGIN_ERROR'), 'error');
  assert.equal(mapPluggyStatusToDb('DISCONNECTED'), 'disconnected');

  const expired = normalizeConnectionState('WAITING_USER_INPUT', 'pending');
  assert.equal(expired.state, 'expired');
  assert.equal(expired.requiresAction, true);
});

test('12. Permissões familiares isolam contas privadas e respeitam revogação', () => {
  const shares = [
    { ownerUserId: 'titular-1', memberUserId: 'conjuge-2', accountId: 'acc-shared', isActive: true, revokedAt: null },
    { ownerUserId: 'titular-1', memberUserId: 'conjuge-2', accountId: 'acc-revoked', isActive: false, revokedAt: '2026-12-20T00:00:00Z' }
  ];

  assert.equal(canFamilyMemberAccessAccount({ viewerUserId: 'titular-1', accountOwnerId: 'titular-1', accountId: 'acc-privada', familyShares: shares }), true);
  assert.equal(canFamilyMemberAccessAccount({ viewerUserId: 'conjuge-2', accountOwnerId: 'titular-1', accountId: 'acc-shared', familyShares: shares }), true);
  assert.equal(canFamilyMemberAccessAccount({ viewerUserId: 'conjuge-2', accountOwnerId: 'titular-1', accountId: 'acc-privada', familyShares: shares }), false);
  assert.equal(canFamilyMemberAccessAccount({ viewerUserId: 'conjuge-2', accountOwnerId: 'titular-1', accountId: 'acc-revoked', familyShares: shares }), false);
});
