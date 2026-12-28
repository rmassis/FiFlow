// api/_lib/openfinance-malvo-sync.js
// Sync Malvo (segundo provedor Open Finance) para o MESMO motor do FiFlow.
//
// Espelha o pipeline de ingestão da Pluggy (openfinance-sync.js) trocando
// só a fonte: item/contas/transações/investimentos vêm do cliente Malvo
// (malvo.js), viram DTO canônico no malvoAdapter e entram na store pelo
// mesmo caminho de merge — normalizeProviderTransaction (regras do
// usuário + globais, motor, categoria do banco), passe de categorização,
// RAW append-only (provider='malvo'), enriquecimento Fase 3, conciliação
// entre contas e persistência fast/full de db-persistence.js.
//
// Diferenças deliberadas em relação à Pluggy:
// - Sem refresh/polling de provedor: a Malvo sincroniza por webhook e o
//   sync aqui é leitura do estado atual do item.
// - Sem trava de conta manual/fingerprints da Pluggy: a posse é
//   fail-closed — o clientUserId do item na Malvo precisa existir e ser
//   o usuário do sync; item purgado a pedido do titular nunca volta.
// - Investimentos NÃO viram telas nesta fase: só snapshot bruto + contagem
//   em store.meta.malvoInvestmentSnapshots[itemId].
// - Contas guardam providerAccountId próprio; o campo legado
//   pluggyAccountId recebe o mesmo id porque a persistência relacional o
//   usa como chave externa genérica de conta do provedor.

import { supabaseRequest, getUserStore } from './supabase.js';
import { checkOpenFinanceSyncAllowanceForUser } from './plans-entitlements.js';

/**
 * Gate de plano do sync Malvo (regra 28/12/2026: sync Open Finance só a
 * partir do Premium — até 3 conexões — e Pro — até 6; Freemium não
 * sincroniza). Implementação padrão: carrega a store do usuário, hidrata
 * os entitlements relacionais e aplica o mesmo gate do motor Pluggy.
 */
async function defaultCheckMalvoSyncAllowed(userId) {
  const store = await getUserStore(userId).catch(() => null);
  return checkOpenFinanceSyncAllowanceForUser(
    store || {},
    { id: userId, email: store?.userProfile?.email || null }
  );
}
import {
  getMalvoConfig, mapMalvoItemStatus,
  getMalvoItem, getMalvoAccounts, getMalvoTransactions, getMalvoInvestments
} from './malvo.js';
import { malvoAdapter } from './openfinance-malvo-adapter.js';
import {
  applyCategorizationPass, inferInstitutionBrand, normalizeHexColor,
  normalizeProviderTransaction, reconcileInterAccountTransfers
} from './categorizer.js';
import { normalizeStoreShape } from './openfinance-sync.js';
import { persistFullUserDataToSupabase, persistFastOpenFinanceDeltaToSupabase, persistOpenFinanceStoreWithRetry } from './db-persistence.js';
import { restoreStandbyInStore } from './connection-standby.js';
import {
  createOpenFinanceControl, incrementalFromDate, classifyProviderError,
  nextFailureState, successState
} from './openfinance-control.js';
import { enqueueAiCategorization } from './ai-categorization.js';
import {
  buildMalvoRawRecords, persistRawTransactions,
  enrichNewTransactionFase3, markPossibleDuplicatesForNew
} from './raw-ingestion.js';

function round2(val) {
  return Math.round((Number(val) || 0) * 100) / 100;
}

export class MalvoSyncError extends Error {
  constructor(message, { code = 'MALVO_SYNC_FAILED', status = 500 } = {}) {
    super(message);
    this.name = 'MalvoSyncError';
    this.code = code;
    this.status = status;
  }
}

/** Tipo FiFlow da conta a partir do payload Malvo (SDK: type BANK|CREDIT
 * + subtype CHECKING_ACCOUNT|SAVINGS_ACCOUNT|CREDIT_CARD). */
export function mapMalvoAccountType(rawAccount = {}) {
  const t = String(rawAccount.type || rawAccount.accountType || '').trim().toUpperCase();
  const st = String(rawAccount.subtype || rawAccount.subType || '').trim().toUpperCase();
  if (t === 'CREDIT' || t === 'CREDIT_CARD' || t === 'CREDITCARD' || st === 'CREDIT_CARD') return 'credit';
  if (t.includes('SAVING') || st.includes('SAVING') || t.includes('POUPANCA') || t.includes('POUPANÇA')) return 'savings';
  return 'checking';
}

/** Id da conta na store (prefixo próprio para não colidir com Pluggy). */
export function malvoStoreAccountId(rawAccountId) {
  return `acc-mv-${String(rawAccountId || '').slice(0, 8)}`;
}

function defaultDeps() {
  return {
    client: {
      getItem: getMalvoItem,
      getAccounts: getMalvoAccounts,
      getTransactions: getMalvoTransactions,
      getInvestments: getMalvoInvestments
    },
    getUserStore,
    supabaseRequest,
    persistFast: persistFastOpenFinanceDeltaToSupabase,
    persistFull: persistFullUserDataToSupabase,
    persistWithRetry: persistOpenFinanceStoreWithRetry,
    persistRaw: persistRawTransactions,
    getConfig: () => getMalvoConfig()
  };
}

/**
 * Fábrica com dependências injetáveis (testes por fixture, sem rede nem
 * banco). `syncMalvoItemForUser(userId, { itemId, fastPersist })`.
 */
export function createMalvoSync(deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  const client = { ...defaultDeps().client, ...(deps.client || {}) };

  async function syncMalvoItemForUserInner(userId, options = {}) {
    const syncStartMs = Date.now();
    const itemId = String(options.itemId || '').trim();
    if (!userId) throw new MalvoSyncError('sync Malvo sem user_id', { code: 'MALVO_SYNC_NO_USER', status: 400 });
    if (!itemId) throw new MalvoSyncError('sync Malvo sem itemId', { code: 'MALVO_SYNC_NO_ITEM', status: 400 });
    const cfg = d.getConfig();
    if (!cfg.enabled) {
      throw new MalvoSyncError('Provedor Malvo desativado neste ambiente.', { code: 'MALVO_DISABLED', status: 503 });
    }

    // Gate de plano (só quando a fábrica recebeu checkSyncAllowed — a
    // instância padrão de produção sempre recebe; fixtures de teste que
    // injetam as dependências de dados sem o gate não são afetadas).
    if (typeof d.checkSyncAllowed === 'function') {
      const allowance = await d.checkSyncAllowed(userId);
      if (allowance && !allowance.allowed) {
        throw new MalvoSyncError(allowance.reason || 'Sincronização Open Finance não incluída no plano atual.', {
          code: allowance.code || 'OPEN_FINANCE_SYNC_LOCKED',
          status: 403
        });
      }
    }
    const fastPersist = options.fastPersist !== false;
    const now = new Date().toISOString();

    // Bloqueio de item purgado: item que o titular mandou remover (linha
    // em connection_purge_audit com purged_at) NUNCA volta a sincronizar
    // — nem por sync manual, nem por webhook. Sem esta trava, um webhook
    // posterior da Malvo re-registraria a conexão removida.
    try {
      const purgeRes = await d.supabaseRequest(
        `/connection_purge_audit?user_id=eq.${encodeURIComponent(userId)}&item_id=eq.${encodeURIComponent(itemId)}&purged_at=not.is.null&select=id&limit=1`
      );
      const purgeRows = purgeRes.ok ? await purgeRes.json() : [];
      if (Array.isArray(purgeRows) && purgeRows.length > 0) {
        throw new MalvoSyncError('Este item Malvo foi removido a pedido do titular e não pode ser sincronizado novamente.', { code: 'ITEM_PURGED_BLOCKED', status: 403 });
      }
    } catch (e) {
      if (e instanceof MalvoSyncError) throw e;
      console.warn('[Malvo Sync] Checagem de purge falhou (sync segue):', e?.message || e);
    }

    // 1. Fonte: item + contas + transações (+ investimentos p/ snapshot).
    const [item, rawAccounts, rawTransactions] = await Promise.all([
      client.getItem(itemId),
      client.getAccounts(itemId),
      client.getTransactions(itemId, { fromDate: options.fromDate || null })
    ]);
    if (!item || typeof item !== 'object') {
      throw new MalvoSyncError('Item Malvo não encontrado.', { code: 'MALVO_ITEM_NOT_FOUND', status: 404 });
    }
    let investments = [];
    let investmentsError = null;
    try {
      investments = await client.getInvestments(itemId);
    } catch (e) {
      investmentsError = e?.message || String(e);
      console.warn(`[Malvo Sync] Investimentos do item ${itemId} indisponíveis (snapshot vazio):`, investmentsError);
    }
    if (!Array.isArray(investments)) investments = [];

    // Posse FAIL-CLOSED: o clientUserId/customerId do item na Malvo TEM
    // de existir e ser exatamente o usuário que está sincronizando. Se a
    // Malvo não devolver o dono do item, o sync é recusado — nunca
    // presumir posse (foi assim que um item de teste do Sandbox entrou
    // na conta sem verificação efetiva do dono).
    const itemCustomerId = String(item.customerId || item.clientUserId || item.customer?.id || '').trim();
    if (!itemCustomerId) {
      throw new MalvoSyncError('Não foi possível confirmar o dono deste item Malvo; sincronização recusada.', { code: 'ITEM_OWNERSHIP_UNVERIFIED', status: 403 });
    }
    if (itemCustomerId !== String(userId)) {
      throw new MalvoSyncError('Este item Malvo pertence a outro usuário.', { code: 'ITEM_OWNERSHIP_FORBIDDEN', status: 403 });
    }

    // 2. Store + standby + passe inicial de categorização (igual Pluggy).
    let currentStore = normalizeStoreShape(await d.getUserStore(userId), userId);
    currentStore.accounts = currentStore.accounts.filter((a) => !a?.isDemo);
    currentStore.transactions = currentStore.transactions.filter((t) => !t?.isDemo);
    restoreStandbyInStore(currentStore, itemId, now);

    let categorizationPassCount = 0;
    const passAffectedById = new Map();
    const runCategorizationPass = () => {
      try {
        const pass = applyCategorizationPass(currentStore.transactions, currentStore.userRules || []);
        if (pass.appliedCount > 0) {
          categorizationPassCount += pass.appliedCount;
          for (const tx of pass.affectedTransactions) passAffectedById.set(tx.id, tx);
        }
      } catch (e) {
        console.warn('[Malvo Sync] Passe de categorização falhou (sync segue):', e?.message || e);
      }
    };
    runCategorizationPass();

    // 3. Conexão (bank_connections, provider='malvo').
    const mappedStatus = mapMalvoItemStatus(item.status);
    const brand = inferInstitutionBrand(
      {
        connector: {
          name: item.connector?.name || item.connectorName || item.institution?.name || item.institutionName || '',
          id: item.connector?.id || item.connectorId || 0,
          primaryColor: item.connector?.primaryColor || item.institution?.primaryColor || null
        }
      },
      Array.isArray(rawAccounts) ? rawAccounts : [],
      null
    );

    const connRes = await d.supabaseRequest(
      `/bank_connections?user_id=eq.${encodeURIComponent(userId)}&item_id=eq.${encodeURIComponent(itemId)}&select=id,metadata&limit=1`
    );
    const existingConn = connRes.ok ? (await connRes.json())?.[0] || null : null;
    // Item já registrado para OUTRO usuário: nunca sequestrar a conexão.
    if (!existingConn) {
      const otherRes = await d.supabaseRequest(
        `/bank_connections?item_id=eq.${encodeURIComponent(itemId)}&select=id,user_id&limit=1`
      );
      const other = otherRes.ok ? (await otherRes.json())?.[0] || null : null;
      if (other && String(other.user_id) !== String(userId)) {
        throw new MalvoSyncError('Este item Malvo já está conectado a outro usuário.', { code: 'ITEM_OWNERSHIP_FORBIDDEN', status: 403 });
      }
    }

    const accountsList = Array.isArray(rawAccounts) ? rawAccounts : [];
    const hasChecking = accountsList.some((a) => mapMalvoAccountType(a) === 'checking');
    const hasSavings = accountsList.some((a) => mapMalvoAccountType(a) === 'savings');
    const primaryAccountType = hasChecking ? 'checking' : hasSavings ? 'savings' : 'credit';
    const connectionError = item.error?.message || item.errorMessage || null;
    const connIdByItemId = new Map();
    const connectionPayload = {
      user_id: String(userId),
      item_id: itemId,
      bank_name: brand.bankName,
      bank_code: brand.bankCode,
      account_type: primaryAccountType,
      connector_id: Number(item.connector?.id || item.connectorId) || null,
      connector_name: item.connector?.name || item.connectorName || brand.bankName,
      connection_status: mappedStatus.connectionStatus,
      expires_at: item.consentExpiresAt || null,
      error_message: connectionError,
      last_sync_at: now,
      updated_at: now,
      is_active: mappedStatus.connectionStatus !== 'disconnected',
      metadata: {
        ...(existingConn?.metadata || {}),
        provider: 'malvo',
        environment: cfg.environment || 'sandbox',
        malvoStatus: mappedStatus.providerStatus,
        connector: {
          id: item.connector?.id || item.connectorId || null,
          name: brand.bankName,
          rawConnectorName: item.connector?.name || item.connectorName || null,
          primaryColor: brand.color
        },
        lastUpdatedAt: item.updatedAt || item.lastUpdatedAt || null,
        consentExpiresAt: item.consentExpiresAt || null,
        errorMessage: connectionError
      }
    };
    if (existingConn?.id) {
      connIdByItemId.set(itemId, existingConn.id);
      const patchRes = await d.supabaseRequest(`/bank_connections?id=eq.${existingConn.id}`, {
        method: 'PATCH',
        body: JSON.stringify(connectionPayload)
      });
      if (!patchRes.ok) console.warn(`[Malvo Sync] Erro PATCH bank_connections (${itemId}):`, await patchRes.text().catch(() => ''));
    } else {
      const postRes = await d.supabaseRequest('/bank_connections', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(connectionPayload)
      });
      if (postRes.ok) {
        const inserted = await postRes.json().catch(() => []);
        if (inserted?.[0]?.id) connIdByItemId.set(itemId, inserted[0].id);
      } else {
        console.warn(`[Malvo Sync] Erro POST bank_connections (${itemId}):`, await postRes.text().catch(() => ''));
      }
    }

    // 4. Contas + merge de transações (mesma semântica do sync Pluggy).
    const storeTxByKey = new Map();
    for (let i = 0; i < currentStore.transactions.length; i++) {
      const t = currentStore.transactions[i];
      for (const key of [t.canonicalId, t.pluggyTransactionId, t.hash, t.id].filter(Boolean)) {
        if (!storeTxByKey.has(key)) storeTxByKey.set(key, i);
      }
    }
    const txsByAccountId = new Map();
    for (const rawTx of Array.isArray(rawTransactions) ? rawTransactions : []) {
      const key = String(rawTx?.accountId || rawTx?.account?.id || '');
      if (!txsByAccountId.has(key)) txsByAccountId.set(key, []);
      txsByAccountId.get(key).push(rawTx);
    }

    let totalTransactionsFetched = 0;
    let newTransactionsCount = 0;
    let updatedTransactionsCount = 0;
    const touchedTransactions = [];
    const rawRecordsPending = [];
    const newTransactionsFase3 = [];

    for (const rawAcc of accountsList) {
      if (!rawAcc || !rawAcc.id) continue;
      const accountType = mapMalvoAccountType(rawAcc);
      const isCard = accountType === 'credit';
      const accId = malvoStoreAccountId(rawAcc.id);
      const liveBalance = round2(Number(rawAcc.balance ?? rawAcc.availableBalance) || 0);
      const creditLimit = round2(Number(rawAcc.creditLimit ?? rawAcc.limit ?? rawAcc.creditData?.creditLimit) || 0);

      let prevAccIdx = currentStore.accounts.findIndex(
        (a) => a && (
          a.id === accId ||
          (a.provider === 'malvo' && String(a.providerAccountId || '') === String(rawAcc.id)) ||
          // Contas criadas pela 1ª versão do sync Malvo (pré-SDK): id era o
          // próprio UUID do provedor e não havia provider/providerAccountId;
          // o vínculo legado é o pluggyAccountId. Sem este ramo, um re-sync
          // criaria uma conta duplicada e órfã da original.
          String(a.pluggyAccountId || '') === String(rawAcc.id)
        )
      );
      const prevAcc = prevAccIdx > -1 ? currentStore.accounts[prevAccIdx] : null;

      const cleanAcc = {
        ...(prevAcc || {}),
        id: prevAcc?.id || accId,
        name: (rawAcc.name && String(rawAcc.name).trim()) || rawAcc.marketingName || `${brand.bankName} ${isCard ? 'Cartão' : 'Conta'}`,
        bank: brand.bankName,
        type: accountType,
        initialBalance: liveBalance,
        pluggyBalance: liveBalance,
        color: normalizeHexColor(rawAcc.primaryColor || brand.color, '#0C4F41'),
        creditLimit,
        availableCreditLimit: isCard ? ((rawAcc.creditData?.availableCreditLimit ?? rawAcc.availableCreditLimit) != null ? round2(Number(rawAcc.creditData?.availableCreditLimit ?? rawAcc.availableCreditLimit) || 0) : (prevAcc?.availableCreditLimit ?? null)) : null,
        usedCreditLimit: isCard ? round2(Math.max(0, liveBalance)) : null,
        bills: isCard ? (prevAcc?.bills || []) : undefined,
        balanceDueDate: isCard ? (rawAcc.creditData?.balanceDueDate || rawAcc.balanceDueDate || prevAcc?.balanceDueDate || null) : null,
        balanceCloseDate: isCard ? (rawAcc.creditData?.balanceCloseDate || rawAcc.balanceCloseDate || prevAcc?.balanceCloseDate || null) : null,
        lastDigits: rawAcc.number ? String(rawAcc.number).replace(/\D/g, '').slice(-4) : (prevAcc?.lastDigits || ''),
        itemId,
        pluggyAccountId: rawAcc.id,
        providerAccountId: rawAcc.id,
        provider: 'malvo',
        accountNumber: rawAcc.number || prevAcc?.accountNumber || '',
        agency: rawAcc.bankData?.transferNumber || rawAcc.branchNumber || rawAcc.agency || prevAcc?.agency || '',
        openFinance: true,
        isDemo: false
      };
      if (prevAccIdx > -1) currentStore.accounts[prevAccIdx] = cleanAcc;
      else currentStore.accounts.push(cleanAcc);

      const rawTxs = txsByAccountId.get(String(rawAcc.id)) || [];
      totalTransactionsFetched += rawTxs.length;
      rawRecordsPending.push(...buildMalvoRawRecords({ userId, malvoAccountId: rawAcc.id, rawTxs }));

      for (const rawTx of rawTxs) {
        if (!rawTx || !rawTx.id) continue;
        const normTx = normalizeProviderTransaction(rawTx, cleanAcc, currentStore.userRules || [], malvoAdapter);
        const lookupKeys = [normTx.canonicalId, normTx.pluggyTransactionId, normTx.hash, normTx.id].filter(Boolean);
        let existingIdx = -1;
        for (const k of lookupKeys) {
          if (storeTxByKey.has(k)) { existingIdx = storeTxByKey.get(k); break; }
        }
        if (existingIdx > -1) {
          const existingTx = currentStore.transactions[existingIdx];
          const preserveStructural = Boolean(existingTx.structuralNature);
          const preserveCat = existingTx.userEditedCat || preserveStructural;
          const nextCat = preserveCat ? existingTx.cat : normTx.cat;
          const changed =
            existingTx.date !== normTx.date ||
            Number(existingTx.amount) !== Number(normTx.amount) ||
            existingTx.description !== normTx.description ||
            existingTx.status !== normTx.status ||
            existingTx.cat !== nextCat ||
            (!preserveCat && (
              existingTx.categorySource !== normTx.categorySource ||
              existingTx.categoryConfidence !== normTx.categoryConfidence ||
              Boolean(existingTx.needsIdentification) !== Boolean(normTx.needsIdentification) ||
              String(existingTx.ruleAppliedId || '') !== String(normTx.ruleAppliedId || '')
            )) ||
            existingTx.canonicalId !== normTx.canonicalId;
          const updatedTx = {
            ...existingTx,
            accountId: cleanAcc.id,
            date: normTx.date,
            period: normTx.period,
            amount: normTx.amount,
            description: normTx.description,
            status: normTx.status,
            openFinance: true,
            pluggyTransactionId: normTx.pluggyTransactionId,
            provider: 'malvo',
            externalId: normTx.externalId,
            canonicalId: normTx.canonicalId,
            currency: normTx.currency,
            direction: normTx.direction,
            operationType: normTx.operationType,
            billId: normTx.billId || existingTx.billId || null,
            billForecastDate: normTx.billForecastDate || existingTx.billForecastDate || null,
            installmentNumber: normTx.installmentNumber ?? existingTx.installmentNumber ?? null,
            totalInstallments: normTx.totalInstallments ?? existingTx.totalInstallments ?? null,
            cat: nextCat,
            categorySource: preserveCat ? (existingTx.categorySource || 'manual') : normTx.categorySource,
            categoryLayer: preserveCat ? (existingTx.categoryLayer || existingTx.categorySource || 'manual') : normTx.categoryLayer,
            categoryConfidence: preserveCat ? (existingTx.categoryConfidence ?? 1) : normTx.categoryConfidence,
            categoryJustification: preserveCat ? (existingTx.categoryJustification || 'Categoria definida manualmente pelo usuário.') : normTx.categoryJustification,
            merchantKey: normTx.merchantKey || existingTx.merchantKey || null,
            merchantDisplayName: normTx.merchantDisplayName || existingTx.merchantDisplayName || null,
            needsIdentification: preserveCat ? false : Boolean(normTx.needsIdentification),
            ruleAppliedId: preserveCat ? (existingTx.ruleAppliedId || null) : (normTx.ruleAppliedId || null),
            isTransfer: preserveCat ? Boolean(existingTx.isTransfer) : normTx.isTransfer,
            isInvestment: preserveCat ? Boolean(existingTx.isInvestment) : normTx.isInvestment
          };
          currentStore.transactions[existingIdx] = updatedTx;
          if (changed) { touchedTransactions.push(updatedTx); updatedTransactionsCount++; }
        } else {
          const enrichedTx = enrichNewTransactionFase3(normTx, {
            historyAmountsCents: (currentStore.transactions || []).map((t) => Math.round(Math.abs(Number(t.amount) || 0) * 100))
          });
          const newIdx = currentStore.transactions.length;
          currentStore.transactions.push(enrichedTx);
          for (const k of lookupKeys) storeTxByKey.set(k, newIdx);
          newTransactionsCount++;
          touchedTransactions.push(enrichedTx);
          newTransactionsFase3.push(enrichedTx);
        }
      }

      // Calibra initialBalance p/ o saldo calculado reproduzir o do banco.
      const accTxs = currentStore.transactions.filter((t) => t.accountId === cleanAcc.id && !t.excludeFromBalance);
      if (isCard) {
        const creditMovement = accTxs.reduce((s, t) => s - (Number(t.amount) || 0), 0);
        cleanAcc.initialBalance = round2(Math.max(0, liveBalance) - creditMovement);
      } else {
        const debitMovement = accTxs.reduce((s, t) => s + (Number(t.amount) || 0), 0);
        cleanAcc.initialBalance = round2(liveBalance - debitMovement);
      }
    }

    currentStore.transactions.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

    // 5. Snapshot de investimentos: bruto + contagem, sem telas novas.
    const investmentsTotalBalance = round2(
      investments.reduce((s, inv) => s + (Number(inv?.balance ?? inv?.amount ?? inv?.totalAmount) || 0), 0)
    );
    currentStore.meta = {
      ...(currentStore.meta || {}),
      lastSyncedAt: now,
      malvoLastSyncAt: now,
      malvoInvestmentSnapshots: {
        ...((currentStore.meta && currentStore.meta.malvoInvestmentSnapshots) || {}),
        [itemId]: {
          capturedAt: now,
          count: investments.length,
          totalBalance: investmentsTotalBalance,
          error: investmentsError,
          positions: investments.slice(0, 500)
        }
      }
    };

    // 6. Pós-processamento idêntico ao Pluggy + RAW append-only.
    runCategorizationPass();
    for (const tx of passAffectedById.values()) {
      if (!touchedTransactions.some((t) => t && t.id === tx.id)) touchedTransactions.push(tx);
    }
    reconcileInterAccountTransfers(currentStore);
    // Missão Malvo: recategorização/IA só dispara se o ciclo trouxe
    // inserção ou atualização — ciclo sem novidade não gasta IA.
    if (newTransactionsCount > 0 || updatedTransactionsCount > 0) {
      try { enqueueAiCategorization(currentStore, now); } catch (e) { console.warn('[Malvo Sync] enqueue IA falhou:', e?.message || e); }
    }
    if (newTransactionsFase3.length > 0) {
      try { markPossibleDuplicatesForNew(newTransactionsFase3, currentStore.transactions); } catch (e) { console.warn('[Malvo Sync] possible_duplicate falhou:', e?.message || e); }
    }
    let rawIngestion = { attempted: 0, inserted: 0, failed: 0 };
    try {
      rawIngestion = await d.persistRaw(userId, rawRecordsPending);
      if (rawIngestion.failed > 0) console.warn(`[Malvo Sync] RAW append-only: ${rawIngestion.failed}/${rawIngestion.attempted} registros não gravados.`);
    } catch (e) { console.warn('[Malvo Sync] RAW append-only falhou (sync segue):', e?.message || e); }

    // 7. Persistência (fast-path incremental ou completa) com proteção
    // contra corrida entre syncs simultâneos: save versionado e, em
    // conflito, reload fresco + reaplicação do delta deste item.
    const syncedAccountIds = [...new Set(
      currentStore.accounts.filter((a) => a && a.itemId === itemId).map((a) => a.id)
    )];
    const persisted = await d.persistWithRetry({
      user: { id: userId },
      store: currentStore,
      options: { connIdByItemId, newTransactionsCount, touchedTransactions, accountIds: syncedAccountIds },
      persist: fastPersist ? d.persistFast : d.persistFull,
      reloadStore: (uid) => d.getUserStore(uid, true)
    });
    if (persisted?.store) currentStore = persisted.store;

    return {
      provider: 'malvo',
      syncedItemsCount: 1,
      itemId,
      connectionStatus: mappedStatus.connectionStatus,
      providerStatus: mappedStatus.providerStatus,
      bankName: brand.bankName,
      accountsCount: accountsList.length,
      transactionsCount: totalTransactionsFetched,
      newTransactionsCount,
      updatedTransactionsCount,
      categorizationPassCount,
      investmentsCount: investments.length,
      investmentsTotalBalance,
      rawTransactionsSeen: rawIngestion.attempted,
      durationMs: Date.now() - syncStartMs,
      store: currentStore
    };
  }

  /**
   * Missão Malvo: wrapper de controle sobre o sync interno.
   * - Garante a linha em open_finance_connections (slot/cursor/falhas).
   * - Janela incremental: fromDate = cursor − 5 dias (1ª vez: completa).
   * - Registra sync_runs (running → success/failed) com contadores.
   * - Circuit breaker: sucesso zera falhas; 401/403 ⇒ expired;
   *   demais erros somam falha e, em >= 5, a conexão pausa ('error').
   * - Conexão 'revoked' NUNCA sincroniza. Tudo best-effort: sem a
   *   tabela de controle, o sync segue pelo caminho interno puro.
   */
  async function syncMalvoItemForUser(userId, options = {}) {
    let control = null;
    try { control = deps.control || createOpenFinanceControl(d.supabaseRequest); } catch { control = null; }
    let conn = null;
    let runId = null;
    let effectiveOptions = options;
    if (control && userId && options.itemId) {
      try {
        conn = await control.ensureConnection({
          userId,
          provider: 'malvo',
          providerConnectionId: String(options.itemId),
          institutionName: options.institutionName || null,
          bankConnectionId: options.bankConnectionId || null
        });
        if (conn?.status === 'revoked') {
          throw new MalvoSyncError('Conexão Open Finance revogada; reconecte para voltar a sincronizar.', { code: 'CONNECTION_REVOKED', status: 403 });
        }
        if (conn && !options.fromDate) {
          const fromDate = incrementalFromDate(conn.last_transaction_cursor);
          if (fromDate) effectiveOptions = { ...options, fromDate };
        }
        runId = await control.startSyncRun({ connectionId: conn?.id || null, userId, cycleLabel: options.cycleLabel });
      } catch (e) {
        if (e instanceof MalvoSyncError) throw e;
        console.warn('[Malvo Sync] Controle indisponível (sync segue):', e?.message || e);
      }
    }
    try {
      const result = await syncMalvoItemForUserInner(userId, effectiveOptions);
      if (control) {
        const nowIso = new Date().toISOString();
        await control.finishSyncRun(runId, {
          status: 'success',
          itemsFetched: result.transactionsCount || 0,
          itemsInserted: result.newTransactionsCount || 0,
          itemsUpdated: result.updatedTransactionsCount || 0,
          apiCallsCount: 3 + (result.accountsCount || 0)
        }).catch(() => {});
        if (conn?.id) {
          await control.patchConnection(conn.id, {
            ...successState(),
            last_synced_at: nowIso,
            last_transaction_cursor: nowIso,
            institution_name: result.bankName || conn.institution_name || null
          }).catch(() => {});
        }
      }
      return result;
    } catch (error) {
      if (control) {
        const classification = classifyProviderError(error);
        await control.finishSyncRun(runId, {
          status: 'failed',
          errorMessage: error?.message || String(error)
        }).catch(() => {});
        if (conn?.id) {
          const next = nextFailureState(conn, classification);
          await control.patchConnection(conn.id, {
            status: next.status,
            consecutive_failures: next.consecutive_failures
          }).catch(() => {});
          if (next.expired && error && typeof error === 'object') {
            error.code = error.code || 'CONNECTION_EXPIRED';
            error.circuitBreaker = 'expired';
          }
          if (next.paused && error && typeof error === 'object') error.circuitBreaker = 'paused';
        }
      }
      throw error;
    }
  }

  return { syncMalvoItemForUser };
}

const defaultMalvoSync = createMalvoSync({ checkSyncAllowed: defaultCheckMalvoSyncAllowed });
export const syncMalvoItemForUser = defaultMalvoSync.syncMalvoItemForUser;
