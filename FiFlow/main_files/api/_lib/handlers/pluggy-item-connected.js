// api/pluggy/item-connected.js
// Registra nova conexão concluída no widget, busca contas e histórico completo de lançamentos

import { getAuthenticatedUser, getUserStore, supabaseRequest } from '..//supabase.js';
import { sanitizeStoreForClient } from '..//security-gate0.js';
import { syncPluggyItemsForUser } from '..//openfinance-sync.js';
import { getItem } from '..//pluggy.js';
import { AccountOwnershipConflictError, ManualOpenFinanceConflictError } from '..//account-ownership-guard.js';
import { checkOpenFinanceConnectionAllowanceForUser } from '..//plans-entitlements.js';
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

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return res.status(401).json({ error: 'Usuário não autenticado' });
    }

    const { itemId, preferredBank = null, holderDocs = [] } = req.body || {};
    if (!itemId) {
      return res.status(400).json({ error: 'Parâmetro itemId é obrigatório' });
    }

    // Garante que o itemId pertence ao usuário autenticado (ou foi recém-criado com clientUserId === user.id)
    await assertItemOwnership(user.id, itemId, { allowPendingPluggyItem: true, getItemFn: getItem });

    const [store, connRes] = await Promise.all([
      getUserStore(user.id).catch(() => null),
      supabaseRequest(`/bank_connections?user_id=eq.${encodeURIComponent(user.id)}&is_active=eq.true&select=id,item_id`).catch(() => null)
    ]);
    const conns = connRes && connRes.ok ? await connRes.json() : [];
    const isExistingItem = Array.isArray(conns) && conns.some((c) => String(c.item_id) === String(itemId));
    if (!isExistingItem) {
      const allowance = await checkOpenFinanceConnectionAllowanceForUser(store || {}, user, Array.isArray(conns) ? conns.length : 0);
      if (!allowance.allowed) {
        return res.status(403).json({
          error: allowance.reason,
          ...allowance
        });
      }
    }

    console.log(`[Item Connected] Processando nova conexão ${itemId} para o usuário ${user.id}...`);

    const result = await syncPluggyItemsForUser(user.id, {
      itemIds: [itemId],
      triggerPluggyRefresh: false,
      preferredBank,
      holderDocs: Array.isArray(holderDocs) ? holderDocs : []
    });

    if (result.planBlocked) {
      return res.status(403).json({
        error: result.syncAllowance?.reason || 'Sincronização Open Finance não incluída no plano atual.',
        code: result.syncAllowance?.code || 'OPEN_FINANCE_SYNC_LOCKED',
        plan: result.syncAllowance?.plan || null,
        requiredPlan: result.syncAllowance?.requiredPlan || 'premium'
      });
    }

    return res.status(200).json({
      success: true,
      bankName: result.bankNames[0] || 'Instituição Financeira',
      accountsCount: result.accountsCount,
      transactionsCount: result.transactionsCount,
      newTransactionsCount: result.newTransactionsCount,
      store: sanitizeStoreForClient(result.store)
    });
  } catch (error) {
    if (error instanceof ManualOpenFinanceConflictError || error?.code === 'MANUAL_ACCOUNT_OPENFINANCE_CONFLICT') {
      console.warn(`[Item Connected] Bloqueio conta manual vs Open Finance:`, error.message);
      return res.status(409).json({
        error: error.message,
        code: error.code,
        conflictingBank: error.conflictingBank || null,
        conflictingAccounts: error.conflictingAccounts || []
      });
    }
    if (error instanceof AccountOwnershipConflictError || error?.code === 'ACCOUNT_ALREADY_LINKED_OTHER_USER') {
      console.warn(`[Item Connected] Bloqueio anti-duplicidade entre cadastros (${error.layer}):`, error.message);
      return res.status(409).json({
        error: error.message,
        code: error.code,
        maskedOwnerEmail: error.maskedOwnerEmail || null,
        conflictingBank: error.conflictingBank || null,
        conflictingAccounts: error.conflictingAccounts || []
      });
    }
    if (error instanceof ItemOwnershipError || error?.code === 'ITEM_OWNERSHIP_FORBIDDEN') {
      return res.status(403).json({ error: error.message, code: 'ITEM_OWNERSHIP_FORBIDDEN' });
    }
    console.error('[Item Connected Error]:', error?.message || error);
    return res.status(500).json({
      error: sanitizeUserFacingError(error, 'Não foi possível concluir a vinculação da conta bancária.')
    });
  }
}
