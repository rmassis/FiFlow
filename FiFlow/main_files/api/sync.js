// api/sync.js
// Endpoint de sincronização Open Finance + Supabase (autenticado por usuário ou via Cron multitenant)

import { DEFAULT_USER_ID, getAuthenticatedUser, supabaseRequest } from './_lib/supabase.js';
import { syncPluggyItemsForUser } from './_lib/openfinance-sync.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const authHeader = req.headers?.authorization || req.headers?.Authorization;
    const isVercelCron = Boolean(req.headers?.['x-vercel-cron']);
    let user = null;
    if (authHeader && !isVercelCron) {
      user = await getAuthenticatedUser(req).catch(() => null);
    }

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
        store: result.store
      });
    }

    // Se passou Authorization explícito mas não é um usuário válido e nem cron do Vercel, 401
    if (authHeader && !user && !isVercelCron && !process.env.CRON_SECRET) {
      return res.status(401).json({ error: 'Usuário não autenticado' });
    }

    // Execução via Cron (sem Bearer de usuário ou x-vercel-cron): sincroniza todos os usuários com conexões ativas
    const connRes = await supabaseRequest('/bank_connections?is_active=eq.true&select=user_id');
    const connRows = connRes.ok ? await connRes.json() : [];
    const userIds = [...new Set((connRows || []).map(r => r.user_id).filter(Boolean))];
    if (userIds.length === 0) userIds.push(DEFAULT_USER_ID);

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
      newTransactionsCount: totalNewTransactions
    });
  } catch (error) {
    console.error('Error in sync:', error);
    return res.status(500).json({ error: error.message });
  }
}
