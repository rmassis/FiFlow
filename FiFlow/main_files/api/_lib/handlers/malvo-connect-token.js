// api/malvo/connect-token.js
// Gera connect token temporário para abrir o Malvo Connect no frontend.
// SEGUNDO provedor: só responde quando MALVO_ENABLED=true e as
// credenciais estão configuradas — sem a flag, 503 e nenhuma chamada
// sai para a Malvo. A Pluggy segue como provedor padrão.

import { getAuthenticatedUser, getUserStore, supabaseRequest } from '..//supabase.js';
import { getMalvoConfig, createMalvoConnectToken, MALVO_DEFAULT_SCOPES } from '..//malvo.js';
import { checkOpenFinanceConnectionAllowanceForUser } from '..//plans-entitlements.js';
import { applyRestrictedCors, sanitizeUserFacingError } from '..//pluggy-security.js';

export default async function handler(req, res) {
  applyRestrictedCors(req, res, 'GET, POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const cfg = getMalvoConfig();
  if (!cfg.enabled) {
    return res.status(503).json({
      error: 'Provedor Malvo desativado neste ambiente.',
      code: 'MALVO_DISABLED',
      provider: 'malvo'
    });
  }

  try {
    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return res.status(401).json({ error: 'Usuário não autenticado' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const updateItemId = String(body.updateItemId || body.itemId || '').trim() || null;

    if (!updateItemId) {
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

    const scopes = Array.isArray(body.scopes) && body.scopes.length
      ? body.scopes.map((s) => String(s)).filter((s) => MALVO_DEFAULT_SCOPES.includes(s))
      : undefined;

    const connectToken = await createMalvoConnectToken(user.id, {
      itemId: updateItemId || undefined,
      redirectUrl: cfg.redirectUrl,
      ...(scopes && scopes.length ? { scopes } : {})
    });
    return res.status(200).json({
      connectToken,
      provider: 'malvo',
      clientUserId: user.id,
      expiresInSeconds: 30 * 60
    });
  } catch (error) {
    console.error('[Malvo Connect Token Error]:', error?.message || error);
    return res.status(500).json({
      error: sanitizeUserFacingError(error, 'Não foi possível iniciar a conexão bancária segura agora.')
    });
  }
}
