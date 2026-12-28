// api/malvo/sync.js
// Sincronização manual de UM item Malvo (botão "Testar Malvo (Sandbox)"
// da tela de Conexões e re-sync de item já conectado). Reusa o pipeline
// de ingestão openfinance-malvo-sync.js — o mesmo merge/categorização/
// RAW da Pluggy. A primeira chamada também REGISTRA a conexão
// (bank_connections) do item recém-conectado no Malvo Connect.

import { getAuthenticatedUser } from '..//supabase.js';
import { getMalvoConfig } from '..//malvo.js';
import { syncMalvoItemForUser, MalvoSyncError } from '..//openfinance-malvo-sync.js';
import { sanitizeStoreForClient } from '..//security-gate0.js';
import {
  applyRestrictedCors, acquireSyncLock, releaseSyncLock, sanitizeUserFacingError
} from '..//pluggy-security.js';

export default async function handler(req, res) {
  applyRestrictedCors(req, res, 'POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const cfg = getMalvoConfig();
  if (!cfg.enabled) {
    return res.status(503).json({
      error: 'Provedor Malvo desativado neste ambiente.',
      code: 'MALVO_DISABLED',
      provider: 'malvo'
    });
  }

  let lockKey = null;
  try {
    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return res.status(401).json({ error: 'Usuário não autenticado' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const itemId = String(body.itemId || '').trim();
    if (!itemId) {
      return res.status(400).json({ error: 'itemId é obrigatório para sincronizar a Malvo.', code: 'MALVO_ITEM_REQUIRED' });
    }

    lockKey = `sync-malvo:${user.id}:${itemId}`;
    const lock = acquireSyncLock(lockKey, 3000);
    if (!lock.acquired) {
      lockKey = null;
      return res.status(200).json({
        success: true,
        throttled: true,
        reason: lock.reason,
        message: lock.reason === 'in_progress'
          ? 'Uma sincronização Malvo já está em andamento.'
          : 'A Malvo acabou de ser sincronizada. Aguarde alguns segundos.'
      });
    }

    const result = await syncMalvoItemForUser(user.id, {
      itemId,
      fastPersist: body.fullSync !== true
    });

    return res.status(200).json({
      success: true,
      provider: 'malvo',
      message: `${result.bankName || 'Instituição'} sincronizada via Malvo com sucesso.`,
      itemId: result.itemId,
      connectionStatus: result.connectionStatus,
      providerStatus: result.providerStatus,
      bankName: result.bankName,
      syncedCount: result.syncedItemsCount,
      accountsCount: result.accountsCount,
      transactionsCount: result.transactionsCount,
      newTransactionsCount: result.newTransactionsCount,
      investmentsCount: result.investmentsCount,
      durationMs: result.durationMs,
      store: sanitizeStoreForClient(result.store)
    });
  } catch (error) {
    if (error instanceof MalvoSyncError) {
      return res.status(error.status || 500).json({ error: error.message, code: error.code });
    }
    console.error('[Malvo Sync Error]:', error?.message || error);
    return res.status(500).json({
      error: sanitizeUserFacingError(error, 'Não foi possível sincronizar a conexão Malvo agora.')
    });
  } finally {
    if (lockKey) releaseSyncLock(lockKey);
  }
}
