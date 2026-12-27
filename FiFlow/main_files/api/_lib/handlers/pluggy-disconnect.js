// api/pluggy/disconnect.js
// Desconecta uma instituição bancária, remove item na Pluggy e sincroniza todas as tabelas no Supabase

import { getAuthenticatedUser, supabaseRequest, getUserStore } from '..//supabase.js';
import { sanitizeStoreForClient } from '..//security-gate0.js';
import { deleteItem } from '..//pluggy.js';
import { normalizeStoreShape } from '..//openfinance-sync.js';
import { persistFullUserDataToSupabase } from '..//db-persistence.js';
import {
  applyRestrictedCors,
  assertItemOwnership,
  ItemOwnershipError,
  sanitizeUserFacingError
} from '..//pluggy-security.js';

export default async function handler(req, res) {
  applyRestrictedCors(req, res, 'POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return res.status(401).json({ error: 'Usuário não autenticado' });
    }

    const { itemId, purgeHistoricalData = false } = req.body || {};
    if (!itemId) {
      return res.status(400).json({ error: 'itemId é obrigatório' });
    }

    // Validação obrigatória de titularidade ANTES de qualquer chamada na Pluggy (previne IDOR)
    const ownership = await assertItemOwnership(user.id, itemId);
    const prevMetadata = ownership?.connection?.metadata || {};

    console.log(`[Disconnect] Desconectando item ${itemId} do usuário ${user.id}...`);
    const now = new Date().toISOString();

    // 1. Deletar na Pluggy
    try {
      await deleteItem(itemId);
    } catch (e) {
      console.warn(`[Disconnect] Aviso ao deletar na Pluggy: ${e.message}`);
    }

    // 2. Marcar conexão como desconectada no Supabase preservando rastreabilidade
    await supabaseRequest(
      `/bank_connections?user_id=eq.${encodeURIComponent(user.id)}&item_id=eq.${encodeURIComponent(itemId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          is_active: false,
          connection_status: 'disconnected',
          metadata: { ...prevMetadata, pluggyStatus: 'DISCONNECTED', disconnectedAt: now },
          updated_at: now
        })
      }
    );

    // 3. Preservar dados históricos por padrão (LGPD/Contabilidade); purgar apenas se solicitado explicitamente
    const rawStore = await getUserStore(user.id);
    const currentStore = rawStore ? normalizeStoreShape(rawStore, user.id) : null;
    if (currentStore) {
      const removedAccountIds = new Set(
        (currentStore.accounts || [])
          .filter(a => a.itemId === itemId)
          .map(a => a.id)
      );

      if (purgeHistoricalData === true) {
        currentStore.accounts = (currentStore.accounts || []).filter(a => a.itemId !== itemId);
        currentStore.transactions = (currentStore.transactions || []).filter(t => !removedAccountIds.has(t.accountId));
      } else {
        currentStore.accounts = (currentStore.accounts || []).map((a) => (
          a.itemId === itemId
            ? { ...a, isActive: false, status: 'disconnected', disconnectedAt: now }
            : a
        ));
      }
      currentStore.meta = { ...(currentStore.meta || {}), lastSyncedAt: now };

      await persistFullUserDataToSupabase(user, currentStore);
    }

    return res.status(200).json({
      success: true,
      preservedHistory: purgeHistoricalData !== true,
      message: 'Instituição desconectada com sucesso. Seu histórico financeiro foi preservado.',
      store: sanitizeStoreForClient(currentStore)
    });
  } catch (error) {
    if (error instanceof ItemOwnershipError || error?.code === 'ITEM_OWNERSHIP_FORBIDDEN') {
      return res.status(403).json({ error: error.message, code: 'ITEM_OWNERSHIP_FORBIDDEN' });
    }
    console.error('[Disconnect Error]:', error?.message || error);
    return res.status(500).json({
      error: sanitizeUserFacingError(error, 'Não foi possível desconectar a instituição no momento.')
    });
  }
}
