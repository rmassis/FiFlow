// api/pluggy/connect-token.js
// Gera token temporário para inicialização do Pluggy Connect Widget no frontend

import { getAuthenticatedUser, getUserStore, supabaseRequest } from '..//supabase.js';
import { createConnectToken } from '..//pluggy.js';
import { checkOpenFinanceConnectionAllowanceForUser } from '..//plans-entitlements.js';
import {
  applyRestrictedCors,
  assertItemOwnership,
  ItemOwnershipError,
  sanitizeUserFacingError
} from '..//pluggy-security.js';

export default async function handler(req, res) {
  applyRestrictedCors(req, res, 'GET, POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return res.status(401).json({ error: 'Usuário não autenticado' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const updateItemId = String(body.updateItemId || body.itemId || req.query?.itemId || req.query?.updateItemId || '').trim() || null;

    if (updateItemId) {
      await assertItemOwnership(user.id, updateItemId);
    } else {
      const [store, connRes] = await Promise.all([
        getUserStore(user.id).catch(() => null),
        supabaseRequest(`/bank_connections?user_id=eq.${encodeURIComponent(user.id)}&is_active=eq.true&select=id,item_id`).catch(() => null)
      ]);
      const conns = connRes && connRes.ok ? await connRes.json() : [];
      const allowance = await checkOpenFinanceConnectionAllowanceForUser(store || {}, user, Array.isArray(conns) ? conns.length : 0);
      if (!allowance.allowed) {
        return res.status(403).json({
          error: allowance.reason,
          ...allowance
        });
      }
    }

    const connectToken = await createConnectToken({
      clientUserId: user.id,
      itemId: updateItemId || undefined,
      webhookUrl: process.env.PLUGGY_WEBHOOK_URL || undefined
    });
    return res.status(200).json({
      connectToken,
      clientUserId: user.id
    });
  } catch (error) {
    if (error instanceof ItemOwnershipError || error?.code === 'ITEM_OWNERSHIP_FORBIDDEN') {
      return res.status(403).json({ error: error.message, code: 'ITEM_OWNERSHIP_FORBIDDEN' });
    }
    console.error('[Connect Token Error]:', error?.message || error);
    return res.status(500).json({
      error: sanitizeUserFacingError(error, 'Não foi possível iniciar a conexão bancária segura agora.')
    });
  }
}
