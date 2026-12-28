// api/_lib/job-handlers.js
// Handlers registrados da fila background_jobs (ver background-jobs.js).
//
// - sync_user: reusa syncPluggyItemsForUser (mesmo motor do /api/sync
//   autenticado por usuário) para UM usuário por job.
// - purge_standby: reusa purgeExpiredStandbyConnections (purge auditado
//   pós-30 dias). O job é global (user_id null); a função já é paginada e
//   isolada por usuário internamente.
// - webhook_reprocess: trabalho pesado pós-resposta dos webhooks Pluggy de
//   dados (item/transactions/accounts) — reprocessa o item de forma
//   incremental e idempotente via syncPluggyItemsForUser, igual ao que o
//   webhook fazia inline. A resposta rápida do webhook NÃO muda: ele só
//   enfileira (com fallback inline se a fila estiver indisponível).
// - import_reprocess: reprocessamento de importação/import — delega ao
//   mesmo caminho incremental idempotente (syncPluggyItemsForUser com
//   fastPersist) para o usuário/item do payload; importações por arquivo
//   continuam síncronas no endpoint próprio, pois dependem do conteúdo
//   enviado na requisição (que nunca vai para o payload da fila).
//
// As dependências são injetáveis (deps) para teste por fixture sem tocar
// no banco nem na Pluggy; em produção os imports são preguiçosos.

import { JOB_TYPES } from './background-jobs.js';
import { MALVO_DATA_SYNC_EVENTS, isMalvoDataSyncEvent } from './malvo.js';

const DATA_SYNC_EVENTS = new Set([
  'item/updated',
  'item/created',
  'item/login_succeeded',
  'transactions/created',
  'transactions/updated',
  'transactions/deleted',
  'accounts/updated',
  'accounts/created'
]);

export function isDataSyncEvent(event) {
  return DATA_SYNC_EVENTS.has(String(event || ''));
}

// Eventos de dados do segundo provedor (Malvo). O reprocesso entra na
// MESMA fila/tipo webhook_reprocess, com payload.provider = 'malvo'.
// A fonte única dos nomes (com barra, SDK oficial) é malvo.js —
// reexportado aqui para compatibilidade dos testes/consumidores.
export { MALVO_DATA_SYNC_EVENTS };

export function isProviderDataSyncEvent(event, provider) {
  if (provider === 'malvo') return isMalvoDataSyncEvent(event);
  return isDataSyncEvent(event);
}

export function createJobHandlers(deps = {}) {
  async function loadDefaults() {
    if (!deps.syncPluggyItemsForUser || !deps.purgeExpiredStandbyConnections) {
      const [syncMod, purgeMod] = await Promise.all([
        import('./openfinance-sync.js'),
        import('./standby-purge.js')
      ]);
      deps.syncPluggyItemsForUser = deps.syncPluggyItemsForUser || syncMod.syncPluggyItemsForUser;
      deps.purgeExpiredStandbyConnections = deps.purgeExpiredStandbyConnections || purgeMod.purgeExpiredStandbyConnections;
    }
    if (!deps.syncMalvoItemForUser) {
      const malvoSyncMod = await import('./openfinance-malvo-sync.js');
      deps.syncMalvoItemForUser = malvoSyncMod.syncMalvoItemForUser;
    }
    return deps;
  }

  // Gate de plano do sync (regra 28/12/2026): o motor devolve
  // planBlocked para Freemium — o job termina como skipped, sem erro
  // nem retentativa, e nada é sincronizado.
  function planBlockedResult(result) {
    if (!result?.planBlocked) return null;
    return {
      skipped: true,
      reason: 'open_finance_sync_locked',
      plan: result.syncAllowance?.plan || null,
      code: result.syncAllowance?.code || 'OPEN_FINANCE_SYNC_LOCKED'
    };
  }

  return {
    [JOB_TYPES.SYNC_USER]: async (job) => {
      const d = await loadDefaults();
      const userId = job.user_id || job.payload?.userId;
      if (!userId) throw new Error('sync_user job without user_id');
      const result = await d.syncPluggyItemsForUser(userId, {
        triggerPluggyRefresh: job.payload?.triggerPluggyRefresh !== false,
        ...(job.payload?.itemId ? { itemIds: [job.payload.itemId] } : {})
      });
      const blockedSync = planBlockedResult(result);
      if (blockedSync) return blockedSync;
      return {
        syncedItemsCount: result?.syncedItemsCount || 0,
        newTransactionsCount: result?.newTransactionsCount || 0
      };
    },

    // Missão Malvo: sync de UMA conexão por job (isolamento por banco).
    // Erros definitivos (consentimento expirado/revogado, item purgado,
    // plano sem Open Finance) terminam como skipped — a fila NÃO retenta
    // o que o circuit breaker marcou como final. Erros temporários
    // sobem como exceção e a fila retenta com backoff (maxAttempts=3 do
    // plano do ciclo = 1 tentativa + 2 retries).
    [JOB_TYPES.SYNC_CONNECTION]: async (job) => {
      const d = await loadDefaults();
      const userId = job.user_id || job.payload?.userId;
      const itemId = job.payload?.itemId;
      const provider = job.payload?.provider || 'malvo';
      if (!userId) throw new Error('sync_connection job without user_id');
      if (!itemId) throw new Error('sync_connection job without itemId');
      if (provider === 'malvo') {
        try {
          const r = await d.syncMalvoItemForUser(userId, {
            itemId,
            cycleLabel: job.payload?.cycleLabel || null
          });
          return {
            provider: 'malvo',
            syncedItemsCount: r?.syncedItemsCount || 0,
            newTransactionsCount: r?.newTransactionsCount || 0,
            updatedTransactionsCount: r?.updatedTransactionsCount || 0
          };
        } catch (e) {
          const code = e?.code || '';
          if (code === 'OPEN_FINANCE_SYNC_LOCKED') {
            return { skipped: true, reason: 'open_finance_sync_locked', provider, code };
          }
          if (code === 'CONNECTION_EXPIRED' || code === 'CONNECTION_REVOKED' || code === 'ITEM_PURGED_BLOCKED' || e?.circuitBreaker === 'expired') {
            return { skipped: true, reason: 'connection_final_state', provider, code: code || 'CONNECTION_EXPIRED' };
          }
          throw e;
        }
      }
      const result = await d.syncPluggyItemsForUser(userId, {
        itemIds: [itemId],
        triggerPluggyRefresh: false,
        incremental: true,
        fastPersist: true
      });
      const blockedConn = planBlockedResult(result);
      if (blockedConn) return blockedConn;
      return {
        provider,
        syncedItemsCount: result?.syncedItemsCount || 0,
        newTransactionsCount: result?.newTransactionsCount || 0
      };
    },

    [JOB_TYPES.PURGE_STANDBY]: async () => {
      const d = await loadDefaults();
      const result = await d.purgeExpiredStandbyConnections();
      return { expiredCount: result?.expiredCount || 0 };
    },

    [JOB_TYPES.WEBHOOK_REPROCESS]: async (job) => {
      const d = await loadDefaults();
      const userId = job.user_id || job.payload?.userId;
      const itemId = job.payload?.itemId;
      const event = job.payload?.event;
      if (!userId) throw new Error('webhook_reprocess job without user_id');
      const provider = job.payload?.provider || 'pluggy';
      if (!isProviderDataSyncEvent(event, provider)) return { skipped: true, reason: 'not_data_sync_event' };
      if (provider === 'malvo') {
        // Sync Malvo ligado ao motor (openfinance-malvo-sync.js): busca
        // item/contas/transações na Malvo e ingere pelo mesmo pipeline
        // de merge/categorização/RAW da Pluggy.
        if (!itemId) throw new Error('webhook_reprocess malvo job without itemId');
        let malvoResult;
        try {
          malvoResult = await d.syncMalvoItemForUser(userId, { itemId });
        } catch (malvoError) {
          if (malvoError?.code === 'OPEN_FINANCE_SYNC_LOCKED') {
            return { skipped: true, reason: 'open_finance_sync_locked', provider: 'malvo', code: malvoError.code };
          }
          if (malvoError?.code === 'ITEM_PURGED_BLOCKED') {
            return { skipped: true, reason: 'item_purged_blocked', provider: 'malvo', code: malvoError.code };
          }
          if (malvoError?.code === 'ITEM_OWNERSHIP_FORBIDDEN' || malvoError?.code === 'ITEM_OWNERSHIP_UNVERIFIED') {
            return { skipped: true, reason: 'item_ownership_blocked', provider: 'malvo', code: malvoError.code };
          }
          throw malvoError;
        }
        return {
          provider: 'malvo',
          syncedItemsCount: malvoResult?.syncedItemsCount || 0,
          newTransactionsCount: malvoResult?.newTransactionsCount || 0,
          investmentsCount: malvoResult?.investmentsCount || 0
        };
      }
      const result = await d.syncPluggyItemsForUser(userId, {
        ...(itemId ? { itemIds: [itemId] } : {}),
        triggerPluggyRefresh: false,
        incremental: true,
        fastPersist: true
      });
      const blockedWebhook = planBlockedResult(result);
      if (blockedWebhook) return blockedWebhook;
      return {
        syncedItemsCount: result?.syncedItemsCount || 0,
        newTransactionsCount: result?.newTransactionsCount || 0
      };
    },

    [JOB_TYPES.IMPORT_REPROCESS]: async (job) => {
      const d = await loadDefaults();
      const userId = job.user_id || job.payload?.userId;
      const itemId = job.payload?.itemId;
      if (!userId) throw new Error('import_reprocess job without user_id');
      const result = await d.syncPluggyItemsForUser(userId, {
        ...(itemId ? { itemIds: [itemId] } : {}),
        triggerPluggyRefresh: false,
        incremental: true,
        fastPersist: true
      });
      const blockedImport = planBlockedResult(result);
      if (blockedImport) return blockedImport;
      return {
        reprocessed: true,
        syncedItemsCount: result?.syncedItemsCount || 0,
        newTransactionsCount: result?.newTransactionsCount || 0
      };
    }
  };
}

export const defaultJobHandlers = createJobHandlers();
