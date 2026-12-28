// api/pluggy/sync.js
// Sincronização sob demanda ou automática (pós-login) de uma ou todas as instituições conectadas

import { getAuthenticatedUser } from '..//supabase.js';
import { sanitizeStoreForClient } from '..//security-gate0.js';
import { syncPluggyItemsForUser } from '..//openfinance-sync.js';
import {
  applyRestrictedCors,
  assertItemOwnership,
  ItemOwnershipError,
  acquireSyncLock,
  releaseSyncLock,
  sanitizeUserFacingError
} from '..//pluggy-security.js';

export default async function handler(req, res) {
  applyRestrictedCors(req, res, 'GET, POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  let lockKey = null;
  try {
    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return res.status(401).json({ error: 'Usuário não autenticado' });
    }

    // Missão Malvo (28/12/2026): NÃO existe sincronização manual. Os
    // dados atualizam automaticamente 3x ao dia (7h, 13h e 20h) pelos
    // ciclos agendados — cada chamada fora de ciclo custa chamada de
    // API no provedor. A primeira sincronização pós-conexão NÃO passa
    // por aqui (é o handler item-connected, server-side).
    return res.status(403).json({
      error: 'A sincronização é automática, 3x ao dia (7h, 13h e 20h). Não é possível sincronizar manualmente.',
      code: 'MANUAL_SYNC_DISABLED'
    });

    const {
      itemId,
      triggerPluggyRefresh = true,
      fullSync = false,
      incremental = !fullSync,
      fastPersist = !fullSync
    } = req.body || {};

    if (itemId) {
      await assertItemOwnership(user.id, itemId);
    }

    lockKey = `sync:${user.id}:${itemId || 'all'}`;
    const cooldownMs = triggerPluggyRefresh ? 12000 : 3000;
    const lock = acquireSyncLock(lockKey, cooldownMs);
    if (!lock.acquired) {
      lockKey = null;
      return res.status(200).json({
        success: true,
        throttled: true,
        reason: lock.reason,
        message: lock.reason === 'in_progress'
          ? 'Uma sincronização já está em andamento.'
          : 'Seus dados acabaram de ser atualizados. Aguarde alguns segundos antes de sincronizar novamente.'
      });
    }

    const result = await syncPluggyItemsForUser(user.id, {
      itemIds: itemId ? [itemId] : null,
      triggerPluggyRefresh: Boolean(triggerPluggyRefresh),
      incremental: Boolean(incremental),
      fastPersist: Boolean(fastPersist)
    });

    if (result.planBlocked) {
      return res.status(403).json({
        error: result.syncAllowance?.reason || 'Sincronização Open Finance não incluída no plano atual.',
        code: result.syncAllowance?.code || 'OPEN_FINANCE_SYNC_LOCKED',
        plan: result.syncAllowance?.plan || null,
        requiredPlan: result.syncAllowance?.requiredPlan || 'premium'
      });
    }

    if (result.syncedItemsCount === 0) {
      return res.status(200).json({
        success: true,
        message: 'Nenhuma conexão ativa encontrada para sincronizar.',
        syncedCount: 0,
        newTransactionsCount: 0,
        mode: result.mode || 'incremental',
        durationMs: result.durationMs || 0,
        store: sanitizeStoreForClient(result.store)
      });
    }

    return res.status(200).json({
      success: true,
      message: `${result.syncedItemsCount} instituição(ões) sincronizada(s) com sucesso.`,
      syncedCount: result.syncedItemsCount,
      accountsCount: result.accountsCount,
      transactionsCount: result.transactionsCount,
      newTransactionsCount: result.newTransactionsCount,
      mode: result.mode || 'incremental',
      durationMs: result.durationMs || 0,
      store: sanitizeStoreForClient(result.store)
    });
  } catch (error) {
    if (error instanceof ItemOwnershipError || error?.code === 'ITEM_OWNERSHIP_FORBIDDEN') {
      return res.status(403).json({ error: error.message, code: 'ITEM_OWNERSHIP_FORBIDDEN' });
    }
    console.error('[Sync Error]:', error?.message || error);
    return res.status(500).json({
      error: sanitizeUserFacingError(error, 'Não foi possível sincronizar suas contas bancárias agora.')
    });
  } finally {
    if (lockKey) releaseSyncLock(lockKey);
  }
}
