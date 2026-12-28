// api/_lib/standby-purge.js
// Job de purge do standby pós-revogação (30 dias sem reconectar).
//
// Roda dentro do cron autenticado de /api/sync (CRON_SECRET) — vercel.json
// agenda o cron diário. Para cada conexão em standby com purge vencido:
// 1. Remove do store as contas do item e seus lançamentos.
// 2. Persiste o store (a persistência remove as linhas relacionais das
//    contas removidas: accounts, transactions e synced por local id).
// 3. Apaga o raw append-only daquelas contas e o restante de
//    synced_transactions da conexão.
// 4. Grava auditoria em connection_purge_audit e remove a linha de
//    bank_connections (a auditoria é o registro permanente do purge).
// Isolamento: todas as queries são filtradas por user_id da própria
// conexão; um usuário nunca purga dados de outro.

import { supabaseRequest, getUserStore } from './supabase.js';
import { normalizeStoreShape } from './openfinance-sync.js';
import { persistFullUserDataToSupabase } from './db-persistence.js';
import { selectExpiredStandbyConnections } from './connection-standby.js';

async function countDeleted(path) {
  const res = await supabaseRequest(path, {
    method: 'DELETE',
    headers: { Prefer: 'return=representation' }
  });
  if (!res.ok) return 0;
  const rows = await res.json().catch(() => []);
  return Array.isArray(rows) ? rows.length : 0;
}

export async function purgeOneExpiredStandby(expired, nowIso) {
  const { userId, itemId, connectionId } = expired;
  if (!userId || !itemId) return { skipped: true, reason: 'missing_identity' };

  const rawStore = await getUserStore(userId);
  const store = rawStore ? normalizeStoreShape(rawStore, userId) : null;

  let accountsRemoved = 0;
  let transactionsRemoved = 0;
  const pluggyAccountIds = [];

  if (store) {
    const removedAccounts = (store.accounts || []).filter((a) => String(a?.itemId || '') === String(itemId));
    const removedAccountIds = new Set(removedAccounts.map((a) => String(a.id)));
    for (const acc of removedAccounts) {
      if (acc.pluggyAccountId) pluggyAccountIds.push(String(acc.pluggyAccountId));
      if (acc.id) pluggyAccountIds.push(String(acc.id));
    }
    accountsRemoved = removedAccounts.length;
    transactionsRemoved = (store.transactions || [])
      .filter((t) => removedAccountIds.has(String(t?.accountId || t?.contaId || ''))).length;
  }

  // Raw append-only da conexão: o purge pós-30 dias é a ÚNICA deleção
  // permitida dele (a trigger anti-DELETE tem exceção exatamente para
  // standby vencido — ver migração 20261227_connection_standby.sql).
  // Precisa rodar ANTES da persistência, porque a exceção da trigger
  // resolve conta→item→conexão pelas linhas relacionais ainda presentes.
  let rawRemoved = 0;
  if (pluggyAccountIds.length > 0) {
    const inList = pluggyAccountIds.map((id) => encodeURIComponent(id)).join(',');
    rawRemoved = await countDeleted(
      `/raw_transactions?user_id=eq.${encodeURIComponent(userId)}&account_id=in.(${inList})`
    );
  }

  if (store && (accountsRemoved > 0 || transactionsRemoved > 0)) {
    const removedAccountIds = new Set(
      (store.accounts || []).filter((a) => String(a?.itemId || '') === String(itemId)).map((a) => String(a.id))
    );
    store.accounts = (store.accounts || []).filter((a) => String(a?.itemId || '') !== String(itemId));
    store.transactions = (store.transactions || [])
      .filter((t) => !removedAccountIds.has(String(t?.accountId || t?.contaId || '')));
    store.meta = { ...(store.meta || {}), lastSyncedAt: nowIso };
    await persistFullUserDataToSupabase({ id: userId }, store);
  }

  if (connectionId) {
    await countDeleted(
      `/synced_transactions?user_id=eq.${encodeURIComponent(userId)}&bank_connection_id=eq.${encodeURIComponent(connectionId)}`
    );
  }

  // Auditoria primeiro; só depois remove a conexão.
  await supabaseRequest('/connection_purge_audit', {
    method: 'POST',
    body: JSON.stringify({
      user_id: String(userId),
      item_id: String(itemId),
      connection_id: connectionId ? String(connectionId) : null,
      revoked_at: expired.revokedAt || null,
      purge_after: expired.purgeAfter || null,
      purged_at: nowIso,
      accounts_removed: accountsRemoved,
      transactions_removed: transactionsRemoved,
      raw_removed: rawRemoved,
      reason: 'standby_expired_30d'
    })
  });

  await supabaseRequest(
    `/bank_connections?user_id=eq.${encodeURIComponent(userId)}&item_id=eq.${encodeURIComponent(itemId)}`,
    { method: 'DELETE' }
  );

  return { userId, itemId, accountsRemoved, transactionsRemoved, rawRemoved };
}

export async function purgeExpiredStandbyConnections(nowIso = new Date().toISOString(), opts = {}) {
  // dryRun: só lista o que SERIA purgado (validação do cron sem apagar nada).
  // listExpiredFn injetável para teste/E2E sem tocar no banco.
  let rows;
  if (typeof opts.listConnectionsFn === 'function') {
    rows = await opts.listConnectionsFn();
  } else {
    // Filtro no servidor (só conexões em standby) + paginação: a versão
    // anterior lia 1000 linhas arbitrárias e filtrava em memória — acima
    // disso, vencidos fora da página nunca seriam purgados.
    rows = [];
    const nowEncoded = encodeURIComponent(nowIso);
    for (let offset = 0; ; offset += 1000) {
      const res = await supabaseRequest(
        `/bank_connections?select=id,user_id,item_id,metadata&metadata->>standby=eq.true&metadata->>purgeAfter=lte.${nowEncoded}&order=id.asc&limit=1000&offset=${offset}`
      );
      if (!res.ok) break;
      const page = await res.json().catch(() => []);
      if (!Array.isArray(page) || page.length === 0) break;
      rows.push(...page);
      if (page.length < 1000) break;
    }
  }
  const expired = selectExpiredStandbyConnections(rows || [], nowIso);
  if (opts.dryRun) return { dryRun: true, expiredCount: expired.length, wouldPurge: expired, results: [] };
  const results = [];
  for (const item of expired) {
    try {
      results.push(await purgeOneExpiredStandby(item, nowIso));
    } catch (error) {
      console.error(`[Standby Purge] Falha no item ${item.itemId} do usuário ${item.userId}:`, error?.message || error);
      results.push({ userId: item.userId, itemId: item.itemId, error: String(error?.message || error) });
    }
  }
  return { expiredCount: expired.length, results };
}
