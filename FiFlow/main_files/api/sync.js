// api/sync.js
// Endpoint de sincronização Open Finance + Supabase (autenticado por usuário ou via Cron multitenant)

import { getAuthenticatedUser, getUserStore, supabaseRequest } from './_lib/supabase.js';
import { checkOpenFinanceSyncAllowanceForUser } from './_lib/plans-entitlements.js';
import { isCronAuthorized, sanitizeStoreForClient } from './_lib/security-gate0.js';
import { syncPluggyItemsForUser } from './_lib/openfinance-sync.js';
import { purgeExpiredStandbyConnections } from './_lib/standby-purge.js';
import { defaultJobQueue, buildSyncCronEnqueuePlan, buildOpenFinanceCyclePlan, JOB_TYPES } from './_lib/background-jobs.js';
import { createOpenFinanceControl, cycleForInstant, isCycleLabel, cycleRunAfterIso } from './_lib/openfinance-control.js';
import { checkOpenFinanceConnectionAllowanceForUser } from './_lib/plans-entitlements.js';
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

      if (result.planBlocked) {
        return res.status(403).json({
          error: result.syncAllowance?.reason || 'Sincronização Open Finance não incluída no plano atual.',
          code: result.syncAllowance?.code || 'OPEN_FINANCE_SYNC_LOCKED',
          plan: result.syncAllowance?.plan || null,
          requiredPlan: result.syncAllowance?.requiredPlan || 'premium'
        });
      }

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

    // Missão Malvo — ciclos 07h/13h/20h BRT: o cron enfileira 1 job
    // sync_connection por conexão ATIVA da tabela de controle, com
    // run_after = hora do ciclo + sync_slot (lotes de ~10 min). Gate de
    // plano por usuário e teto de conexões do plano: conexões além do
    // limite NÃO entram na fila (contadas em connectionsOverLimit) —
    // a revogação do excedente é do webhook de billing, não do cron.
    // Sem a tabela de controle (migration não aplicada), cai no fluxo
    // legado por usuário logo abaixo.
    const cycleLabel = isCycleLabel(req.query?.cycle) ? req.query.cycle : cycleForInstant().label;
    try {
      const control = createOpenFinanceControl(supabaseRequest);
      const activeConns = await control.listActiveConnections();
      if (Array.isArray(activeConns)) {
        const byUser = new Map();
        for (const c of activeConns) {
          if (!byUser.has(c.user_id)) byUser.set(c.user_id, []);
          byUser.get(c.user_id).push(c);
        }
        const eligible = [];
        let cycleBlockedByPlan = 0;
        let connectionsOverLimit = 0;
        for (const [uid, conns] of byUser) {
          try {
            const userStore = await getUserStore(uid);
            const syncAllowance = await checkOpenFinanceSyncAllowanceForUser(userStore || {}, { id: uid, email: userStore?.userProfile?.email || null });
            if (!syncAllowance.allowed) { cycleBlockedByPlan += 1; continue; }
            const connAllowance = await checkOpenFinanceConnectionAllowanceForUser(userStore || {}, { id: uid, email: userStore?.userProfile?.email || null }, 0);
            const limit = connAllowance.limit; // null = ilimitado (admin)
            const sorted = [...conns].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
            const within = limit === null || limit === undefined ? sorted : sorted.slice(0, limit);
            connectionsOverLimit += sorted.length - within.length;
            eligible.push(...within);
          } catch {
            eligible.push(...conns);
          }
        }
        const bucket = `${new Date().toISOString().slice(0, 10)}:${cycleLabel}`;
        const cyclePlan = buildOpenFinanceCyclePlan(eligible, {
          cycleLabel,
          bucket,
          runAfterFor: (conn) => cycleRunAfterIso(cycleLabel, conn.sync_slot)
        });
        cyclePlan.push({
          type: JOB_TYPES.PURGE_STANDBY,
          userId: null,
          payload: { bucket },
          idempotencyKey: `purge_standby:${bucket}`,
          priority: 10
        });
        let enqueued = 0;
        let alreadyQueued = 0;
        for (const jobDef of cyclePlan) {
          const { created } = await defaultJobQueue.enqueue(jobDef);
          if (created) enqueued += 1; else alreadyQueued += 1;
        }
        return res.status(200).json({
          status: 'success',
          success: true,
          mode: 'cycle_queued',
          cycle: cycleLabel,
          connectionsEligible: eligible.length,
          connectionsOverLimit,
          usersBlockedByPlan: cycleBlockedByPlan,
          jobsEnqueued: enqueued,
          jobsAlreadyQueued: alreadyQueued
        });
      }
    } catch (cycleError) {
      console.warn('[Cron] Ciclo por conexão indisponível, usando fluxo legado:', cycleError?.message || cycleError);
    }

    // Cron autenticado (Fase B — fila persistente): NÃO executa mais o
    // fan-out sequencial de todos os usuários nesta invocação. Só lista
    // quem tem conexão ativa e ENFILEIRA 1 job sync_user por usuário +
    // 1 job purge_standby (idempotentes por bucket diário); quem executa
    // é o worker fatiado /api/jobs.
    const connRes = await supabaseRequest('/bank_connections?is_active=eq.true&select=user_id');
    const connRows = connRes.ok ? await connRes.json() : [];
    const candidateUserIds = [...new Set((connRows || []).map(r => r.user_id).filter(Boolean))];
    // Gate de plano do cron (regra 28/12/2026): sync automático só a
    // partir do Premium (até 3 conexões) e Pro (até 6). Freemium com
    // conexão ativa guardada (downgrade) NÃO entra na fila; se a leitura
    // do plano falhar de forma transitória, o usuário entra e o gate do
    // motor decide com autoridade — nunca sincroniza sem passar por ele.
    const userIds = [];
    let usersBlockedByPlan = 0;
    for (const uid of candidateUserIds) {
      try {
        const userStore = await getUserStore(uid);
        const allowance = await checkOpenFinanceSyncAllowanceForUser(userStore || {}, { id: uid, email: userStore?.userProfile?.email || null });
        if (allowance.allowed) userIds.push(uid);
        else usersBlockedByPlan += 1;
      } catch {
        userIds.push(uid);
      }
    }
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
        usersBlockedByPlan,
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
      let fallbackBlockedByPlan = 0;
      for (const uid of userIds) {
        const resSync = await syncPluggyItemsForUser(uid, { triggerPluggyRefresh: true });
        if (resSync.planBlocked) { fallbackBlockedByPlan += 1; continue; }
        totalSyncedItems += resSync.syncedItemsCount;
        totalNewTransactions += resSync.newTransactionsCount;
      }
      return res.status(200).json({
        status: 'success',
        success: true,
        mode: 'inline_fallback',
        usersSynced: userIds.length - fallbackBlockedByPlan,
        usersBlockedByPlan: usersBlockedByPlan + fallbackBlockedByPlan,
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
