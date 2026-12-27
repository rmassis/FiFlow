// api/_lib/connection-standby.js
// Revogação de consentimento Open Finance — standby de 30 dias.
//
// Contrato (pedido do Rodrigo, 27/12/2026):
// - Ao revogar, a conta some NA HORA da interface, das agregações, das
//   análises e do Copiloto — mas o histórico NÃO é apagado.
// - Os dados ficam em standby por 30 dias, sem entrar em nenhum cálculo.
// - Se o usuário reconectar o mesmo item dentro do prazo, o standby é
//   desfeito e o histórico volta a contar.
// - Sem reconexão em 30 dias, um job de purge apaga os dados da conexão
//   (store, relacional e raw) gravando auditoria do purge.
//
// Este módulo é puro (sem I/O): quem persiste é o handler de disconnect,
// o sync (restore) e o job de purge. O espelho desta regra no navegador
// vive em fiflow-selectors.js (buildNormalizedModel), que exclui contas
// em standby de todos os seletores — Painel, Radar, Contas e Copiloto
// leem do mesmo modelo.

export const STANDBY_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export function standbyPurgeAfter(nowIso, retentionDays = STANDBY_RETENTION_DAYS) {
  const base = Date.parse(nowIso || new Date().toISOString());
  return new Date(base + retentionDays * DAY_MS).toISOString();
}

export function isStandbyAccount(acc) {
  return Boolean(acc && (acc.standby === true || acc.status === 'standby'));
}

export function isStandbyConnection(conn) {
  if (!conn || typeof conn !== 'object') return false;
  if (conn.metadata?.standby === true) return true;
  return String(conn.connection_status || conn.status || '').toLowerCase() === 'standby';
}

/**
 * Marca no store todas as contas do item e seus lançamentos como standby.
 * Retorna o resumo do que foi marcado (ids, contagens, purgeAfter).
 * Não remove nada.
 */
export function applyStandbyToStore(store, itemId, nowIso = new Date().toISOString()) {
  const purgeAfter = standbyPurgeAfter(nowIso);
  const accountIds = new Set();
  let txCount = 0;

  if (!store || typeof store !== 'object') {
    return { accountIds: [], accountCount: 0, txCount: 0, purgeAfter };
  }

  store.accounts = (store.accounts || []).map((acc) => {
    if (!acc || String(acc.itemId || '') !== String(itemId)) return acc;
    accountIds.add(String(acc.id));
    return {
      ...acc,
      isActive: false,
      status: 'standby',
      standby: true,
      standbyRevokedAt: nowIso,
      standbyPurgeAfter: purgeAfter,
      standbyReason: 'consent_revoked',
      excludedFromAnalytics: true,
      disconnectedAt: nowIso
    };
  });

  if (accountIds.size > 0) {
    store.transactions = (store.transactions || []).map((tx) => {
      if (!tx || !accountIds.has(String(tx.accountId || tx.contaId || ''))) return tx;
      txCount += 1;
      return {
        ...tx,
        standbyConnection: true,
        standbyExcludedBefore: Boolean(tx.excludedFromAnalytics),
        excludedFromAnalytics: true
      };
    });
  }

  return { accountIds: [...accountIds], accountCount: accountIds.size, txCount, purgeAfter };
}

/**
 * Desfaz o standby das contas do item (reconexão dentro do prazo).
 * Lançamentos voltam exatamente ao excludedFromAnalytics anterior.
 */
export function restoreStandbyInStore(store, itemId, nowIso = new Date().toISOString()) {
  const accountIds = new Set();
  let txCount = 0;
  if (!store || typeof store !== 'object') {
    return { accountIds: [], accountCount: 0, txCount: 0 };
  }

  store.accounts = (store.accounts || []).map((acc) => {
    if (!acc || String(acc.itemId || '') !== String(itemId) || !isStandbyAccount(acc)) return acc;
    accountIds.add(String(acc.id));
    const next = { ...acc };
    delete next.standby;
    delete next.standbyRevokedAt;
    delete next.standbyPurgeAfter;
    delete next.standbyReason;
    next.isActive = true;
    next.status = 'active';
    next.excludedFromAnalytics = false;
    next.restoredAt = nowIso;
    return next;
  });

  if (accountIds.size > 0) {
    store.transactions = (store.transactions || []).map((tx) => {
      if (!tx || !accountIds.has(String(tx.accountId || tx.contaId || '')) || tx.standbyConnection !== true) return tx;
      txCount += 1;
      const next = { ...tx };
      delete next.standbyConnection;
      next.excludedFromAnalytics = Boolean(next.standbyExcludedBefore);
      delete next.standbyExcludedBefore;
      return next;
    });
  }

  return { accountIds: [...accountIds], accountCount: accountIds.size, txCount };
}

/**
 * Conjunto de exclusão (contas + itens) em standby de um store — usado
 * por testes e por qualquer leitura server-side fora do modelo canônico.
 */
export function standbyExclusionForStore(store) {
  const accountIds = new Set();
  const itemIds = new Set();
  for (const acc of store?.accounts || []) {
    if (isStandbyAccount(acc)) {
      if (acc.id) accountIds.add(String(acc.id));
      if (acc.itemId) itemIds.add(String(acc.itemId));
    }
  }
  for (const conn of store?._connections || []) {
    if (isStandbyConnection(conn)) {
      const itemId = conn.item_id || conn.itemId || conn.id;
      if (itemId) itemIds.add(String(itemId));
    }
  }
  if (itemIds.size > 0) {
    for (const acc of store?.accounts || []) {
      if (acc?.itemId && itemIds.has(String(acc.itemId)) && acc.id) accountIds.add(String(acc.id));
    }
  }
  return { accountIds, itemIds };
}

export function isTransactionInStandby(tx, exclusion) {
  if (!tx || !exclusion) return false;
  if (tx.standbyConnection === true) return true;
  const accId = String(tx.accountId || tx.contaId || '');
  return accId !== '' && exclusion.accountIds.has(accId);
}

/**
 * Seleciona, entre linhas de bank_connections, as que estão em standby
 * com purge vencido. Puro — o job de purge executa a deleção e audita.
 */
export function selectExpiredStandbyConnections(connRows, nowIso = new Date().toISOString()) {
  const nowMs = Date.parse(nowIso);
  const expired = [];
  for (const row of connRows || []) {
    if (!row || row.metadata?.standby !== true) continue;
    const purgeAfter = row.metadata?.purgeAfter || row.metadata?.standbyPurgeAfter;
    if (!purgeAfter) continue;
    const when = Date.parse(purgeAfter);
    if (Number.isFinite(when) && when <= nowMs) {
      expired.push({
        userId: row.user_id || row.userId,
        itemId: row.item_id || row.itemId,
        connectionId: row.id || null,
        revokedAt: row.metadata?.revokedAt || null,
        purgeAfter
      });
    }
  }
  return expired;
}
