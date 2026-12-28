// api/sync.js
// Endpoint de sincronização Open Finance + Supabase (autenticado por usuário ou via Cron multitenant)

import { getAuthenticatedUser, supabaseRequest } from './_lib/supabase.js';
import { isCronAuthorized, sanitizeStoreForClient } from './_lib/security-gate0.js';
import { syncPluggyItemsForUser } from './_lib/openfinance-sync.js';
import { purgeExpiredStandbyConnections } from './_lib/standby-purge.js';
import { defaultJobQueue, buildSyncCronEnqueuePlan } from './_lib/background-jobs.js';
import { withObservability } from './_lib/observability.js';
import { applyRateLimit } from './_lib/rate-limit.js';

async function syncHandler(req, res) {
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

    // Cron autenticado (Fase B — fila persistente): NÃO executa mais o
    // fan-out sequencial de todos os usuários nesta invocação. Só lista
    // quem tem conexão ativa e ENFILEIRA 1 job sync_user por usuário +
    // 1 job purge_standby (idempotentes por bucket diário); quem executa
    // é o worker fatiado /api/jobs.
    const connRes = await supabaseRequest('/bank_connections?is_active=eq.true&select=user_id');
    const connRows = connRes.ok ? await connRes.json() : [];
    const userIds = [...new Set((connRows || []).map(r => r.user_id).filter(Boolean))];
    const bucket = new Date().toISOString().slice(0, 10);
    const plan = buildSyncCronEnqueuePlan(userIds, bucket);

    try {
      let enqueued = 0;
      let alreadyQueued = 0;
      for (const jobDef of plan) {
        const { created } = await defaultJobQueue.enqueue(jobDef);
        if (created) enqueued += 1; else alreadyQueued += 1;
      }
      return res.status(200).json({
        status: 'success',
        success: true,
        mode: 'queued',
        usersEnqueued: userIds.length,
        jobsEnqueued: enqueued,
        jobsAlreadyQueued: alreadyQueued
      });
    } catch (enqueueError) {
      // Fila indisponível (ex.: migração 20261228_background_jobs ainda
      // não aplicada): fallback legado inline para o cron não ficar sem
      // sincronizar ninguém até a tabela existir.
      console.warn('[Cron] Fila indisponível, usando fan-out legado:', enqueueError?.message || enqueueError);
      let standbyPurge = { expiredCount: 0, results: [] };
      try {
        standbyPurge = await purgeExpiredStandbyConnections();
      } catch (purgeError) {
        console.error('[Cron] Standby purge falhou (sync segue):', purgeError?.message || purgeError);
      }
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
        mode: 'inline_fallback',
        usersSynced: userIds.length,
        syncedItemsCount: totalSyncedItems,
        newTransactionsCount: totalNewTransactions,
        standbyPurged: standbyPurge.expiredCount
      });
    }
  } catch (error) {
    console.error('Error in sync:', error);
    return res.status(500).json({ error: error.message });
  }
}

// Fase C (2026-12-28): log estruturado por requisição + rate limit do
// sync disparado por usuário (preset `sync`). O cron da Vercel (com
// CRON_SECRET válido) NÃO é limitado — é tráfego interno programado.
async function syncWithRateLimit(req, res) {
  if (req.method !== 'OPTIONS' && !isCronAuthorized(req)) {
    const allowed = await applyRateLimit(req, res, { bucket: 'sync' });
    if (!allowed) return;
  }
  return syncHandler(req, res);
}

export default withObservability('sync', syncWithRateLimit);
