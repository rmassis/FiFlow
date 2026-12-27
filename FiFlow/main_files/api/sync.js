// api/sync.js
// Endpoint de sincronização Open Finance + Supabase (autenticado por usuário ou via Cron multitenant)

import { getAuthenticatedUser, supabaseRequest } from './_lib/supabase.js';
import { isCronAuthorized, sanitizeStoreForClient } from './_lib/security-gate0.js';
import { syncPluggyItemsForUser } from './_lib/openfinance-sync.js';
import { purgeExpiredStandbyConnections } from './_lib/standby-purge.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-FiFlow-Signed-Out');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    // Gate 0: ou JWT válido do próprio usuário, ou CRON_SECRET exato.
    // Header x-vercel-cron é forjável e, sozinho, nunca autoriza.
    const cronAuthorized = isCronAuthorized(req);
    const user = cronAuthorized ? null : await getAuthenticatedUser(req).catch(() => null);

    if (user && user.id) {
      const result = await syncPluggyItemsForUser(user.id, {
        triggerPluggyRefresh: true
      });

      return res.status(200).json({
        status: 'success',
        success: true,
        syncedItemsCount: result.syncedItemsCount,
        newTransactionsCount: result.newTransactionsCount,
        message: `${result.store.transactions?.length || 0} lançamentos sincronizados no Supabase.`,
        store: sanitizeStoreForClient(result.store)
      });
    }

    if (!cronAuthorized) {
      return res.status(401).json({ error: 'Usuário não autenticado' });
    }

    // Cron autenticado: primeiro purga standbys vencidos (>30 dias sem
    // reconectar), depois sincroniza usuários com conexões ativas.
    let standbyPurge = { expiredCount: 0, results: [] };
    try {
      standbyPurge = await purgeExpiredStandbyConnections();
      if (standbyPurge.expiredCount > 0) {
        console.log(`[Cron] Standby purge: ${standbyPurge.expiredCount} conexão(ões) expirada(s) processada(s).`);
      }
    } catch (purgeError) {
      console.error('[Cron] Standby purge falhou (sync segue):', purgeError?.message || purgeError);
    }

    const connRes = await supabaseRequest('/bank_connections?is_active=eq.true&select=user_id');
    const connRows = connRes.ok ? await connRes.json() : [];
    const userIds = [...new Set((connRows || []).map(r => r.user_id).filter(Boolean))];

    let totalSyncedItems = 0;
    let totalNewTransactions = 0;
    for (const uid of userIds) {
      const resSync = await syncPluggyItemsForUser(uid, { triggerPluggyRefresh: true });
      totalSyncedItems += resSync.syncedItemsCount;
      totalNewTransactions += resSync.newTransactionsCount;
    }

    return res.status(200).json({
      status: 'success',
      success: true,
      usersSynced: userIds.length,
      syncedItemsCount: totalSyncedItems,
      newTransactionsCount: totalNewTransactions,
      standbyPurged: standbyPurge.expiredCount
    });
  } catch (error) {
    console.error('Error in sync:', error);
    return res.status(500).json({ error: error.message });
  }
}
