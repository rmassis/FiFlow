// api/pluggy/disconnect.js
// Revoga o consentimento e desconecta uma instituição bancária.
//
// Contrato de standby (27/12/2026): revogar NÃO apaga o histórico.
// - A conta some imediatamente da interface, das agregações, das análises
//   e do Copiloto (flag standby — ver connection-standby.js e o filtro em
//   buildNormalizedModel, fiflow-selectors.js).
// - Os dados ficam retidos em standby por 30 dias, sem uso.
// - Reconectar o mesmo item dentro do prazo restaura tudo (sync limpa o
//   standby). Sem reconexão, o job de purge (api/sync.js, cron) apaga os
//   dados da conexão após 30 dias, com auditoria em
//   connection_purge_audit.
// O purge imediato via parâmetro foi removido de propósito: apagar é
// papel exclusivo do job pós-30 dias.

import { getAuthenticatedUser, supabaseRequest, getUserStore } from '..//supabase.js';
import { sanitizeStoreForClient } from '..//security-gate0.js';
import { deleteItem } from '..//pluggy.js';
import { normalizeStoreShape } from '..//openfinance-sync.js';
import { persistFullUserDataToSupabase } from '..//db-persistence.js';
import { applyStandbyToStore, standbyPurgeAfter, STANDBY_RETENTION_DAYS } from '..//connection-standby.js';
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

    const { itemId } = req.body || {};
    if (!itemId) {
      return res.status(400).json({ error: 'itemId é obrigatório' });
    }

    // Validação obrigatória de titularidade ANTES de qualquer chamada na Pluggy (previne IDOR)
    const ownership = await assertItemOwnership(user.id, itemId);
    const prevMetadata = ownership?.connection?.metadata || {};

    console.log(`[Disconnect] Revogando item ${itemId} do usuário ${user.id} (standby ${STANDBY_RETENTION_DAYS} dias)...`);
    const now = new Date().toISOString();

    // 1. Deletar na Pluggy (revoga o consentimento na fonte)
    try {
      await deleteItem(itemId);
    } catch (e) {
      console.warn(`[Disconnect] Aviso ao deletar na Pluggy: ${e.message}`);
    }

    // 2. Marcar a conexão em standby no Supabase: inativa, com prazo de purge.
    // connection_status segue 'disconnected' (CHECK da tabela); o standby
    // vive no metadata, que é a fonte que sync/seletores consultam.
    const purgeAfter = standbyPurgeAfter(now);
    await supabaseRequest(
      `/bank_connections?user_id=eq.${encodeURIComponent(user.id)}&item_id=eq.${encodeURIComponent(itemId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          is_active: false,
          connection_status: 'disconnected',
          metadata: {
            ...prevMetadata,
            pluggyStatus: 'DISCONNECTED',
            disconnectedAt: now,
            standby: true,
            revokedAt: now,
            purgeAfter,
            standbyReason: 'consent_revoked'
          },
          updated_at: now
        })
      }
    );

    // 3. Store: contas e lançamentos do item entram em standby — somem de
    // todos os seletores sem apagar uma linha sequer do histórico.
    const rawStore = await getUserStore(user.id);
    const currentStore = rawStore ? normalizeStoreShape(rawStore, user.id) : null;
    let summary = { accountCount: 0, txCount: 0, purgeAfter };
    if (currentStore) {
      summary = applyStandbyToStore(currentStore, itemId, now);
      currentStore.meta = { ...(currentStore.meta || {}), lastSyncedAt: now };
      await persistFullUserDataToSupabase(user, currentStore);
    }

    return res.status(200).json({
      success: true,
      standby: true,
      retentionDays: STANDBY_RETENTION_DAYS,
      purgeAfter,
      accountsInStandby: summary.accountCount,
      transactionsInStandby: summary.txCount,
      message: `Instituição desconectada. Ela já não aparece nas suas contas, saldos e análises. O histórico fica guardado por ${STANDBY_RETENTION_DAYS} dias caso você reconecte; depois desse prazo, é apagado automaticamente.`,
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
