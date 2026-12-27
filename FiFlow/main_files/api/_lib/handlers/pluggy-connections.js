// api/pluggy/connections.js
// Lista conexões ativas do usuário com status de consentimento e sincronização

import { getAuthenticatedUser, supabaseRequest } from '..//supabase.js';
import { getItem } from '..//pluggy.js';
import { inferInstitutionBrand, normalizeHexColor } from '..//categorizer.js';
import { discoverActiveItemIds, syncPluggyItemsForUser } from '..//openfinance-sync.js';
import { applyRestrictedCors, normalizeConnectionState, sanitizeUserFacingError } from '..//pluggy-security.js';

export default async function handler(req, res) {
  applyRestrictedCors(req, res, 'GET, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return res.status(401).json({ error: 'Usuário não autenticado' });
    }

    let connRes = await supabaseRequest(`/bank_connections?user_id=eq.${user.id}&is_active=eq.true&order=created_at.desc`);
    if (!connRes.ok) throw new Error(`Supabase error: ${connRes.status}`);
    let connections = await connRes.json();

    // Auto-recuperação caso existam itens em accounts/fiflow_stores ainda não registrados em bank_connections
    if (!connections || connections.length === 0) {
      const discovered = await discoverActiveItemIds(user.id);
      if (discovered.length > 0) {
        await syncPluggyItemsForUser(user.id, { itemIds: discovered, triggerPluggyRefresh: false });
        connRes = await supabaseRequest(`/bank_connections?user_id=eq.${user.id}&is_active=eq.true&order=created_at.desc`);
        connections = connRes.ok ? await connRes.json() : [];
      }
    }

    const forceLiveRefresh = req.query?.refresh === 'true';
    const LIVE_CACHE_MS = 15 * 60 * 1000;

    const results = await Promise.all((connections || []).map(async (c) => {
      let liveStatus = c.metadata?.pluggyStatus || (c.connection_status === 'connected' ? 'UPDATED' : c.connection_status) || 'UPDATED';
      let connectorData = c.metadata?.connector || null;

      const lastSyncMs = c.last_sync_at ? new Date(c.last_sync_at).getTime() : 0;
      const shouldFetchItem = Boolean(c.item_id) && (forceLiveRefresh || !lastSyncMs || Date.now() - lastSyncMs > LIVE_CACHE_MS);

      // Buscar contas vinculadas e (somente se necessário) status ao vivo na Pluggy
      const [accRes, item] = await Promise.all([
        supabaseRequest(`/accounts?user_id=eq.${user.id}&item_id=eq.${c.item_id}&is_active=eq.true&select=id,name,type,balance`),
        shouldFetchItem ? getItem(c.item_id).catch(e => {
          console.warn(`[Connections] Falha ao consultar status de ${c.item_id}:`, e.message);
          return null;
        }) : Promise.resolve(null)
      ]);

      const accounts = accRes.ok ? await accRes.json() : [];
      if (item) {
        liveStatus = item.status || liveStatus;
        connectorData = item.connector || connectorData;
      }

      const brand = inferInstitutionBrand(item || { connector: connectorData }, accounts);
      const bankName = (c.bank_name && !/MEU\s*PLUGGY/i.test(c.bank_name)) ? c.bank_name : brand.bankName;

      const lastError = item?.error?.message || item?.statusDetail?.description || c.error_message || c.metadata?.errorMessage || null;
      const expiresAt = item?.consentExpiresAt || c.expires_at || c.metadata?.consentExpiresAt || null;

      const stateInfo = normalizeConnectionState(liveStatus, c.connection_status);

      return {
        id: c.id,
        itemId: c.item_id,
        bankName,
        bankCode: c.bank_code || brand.bankCode,
        connectorId: c.connector_id,
        status: liveStatus,
        state: stateInfo.state,
        stateLabel: stateInfo.label,
        requiresAction: stateInfo.requiresAction,
        // Frescor = última atualização dos dados no banco, não a
        // última tentativa (last_sync_at). Banco parado aparece parado.
        lastSyncAt: item?.lastUpdatedAt || c.metadata?.lastUpdatedAt || null,
        dataUpdatedAt: item?.lastUpdatedAt || c.metadata?.lastUpdatedAt || null,
        lastAttemptAt: c.last_sync_at || c.created_at || null,
        expiresAt,
        lastError,
        accountsCount: accounts.length,
        accounts: accounts,
        connector: {
          ...(connectorData || {}),
          primaryColor: normalizeHexColor(brand.color || connectorData?.primaryColor, '#0C4F41')
        }
      };
    }));

    return res.status(200).json({ connections: results });
  } catch (error) {
    console.error('[Connections Error]:', error?.message || error);
    return res.status(500).json({
      error: sanitizeUserFacingError(error, 'Não foi possível carregar suas conexões bancárias.')
    });
  }
}
