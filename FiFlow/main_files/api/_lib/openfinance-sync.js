// api/lib/openfinance-sync.js
// Orquestrador centralizado de ingestão, conciliação e persistência Open Finance (Pluggy + Supabase)

import { DEFAULT_USER_ID, supabaseRequest, getUserStore } from './supabase.js';
import { getItem, syncItem, deleteItem, getAccounts, getItemIdentity, getAllTransactions, getCreditCardBills } from './pluggy.js';
import {
  DEFAULT_USER_RULES,
  GLOBAL_SYSTEM_RULES,
  applyCategorizationPass,
  inferInstitutionBrand,
  normalizeHexColor,
  normalizePluggyTransaction,
  reconcileInterAccountTransfers,
  deduplicateTransactions
} from './categorizer.js';
import { persistFullUserDataToSupabase, persistFastOpenFinanceDeltaToSupabase, persistOpenFinanceStoreWithRetry } from './db-persistence.js';
import { restoreStandbyInStore } from './connection-standby.js';
import { enqueueAiCategorization } from './ai-categorization.js';
import {
  buildPluggyRawRecords, persistRawTransactions,
  enrichNewTransactionFase3, markPossibleDuplicatesForNew
} from './raw-ingestion.js';
import {
  assertNoCrossUserOpenFinanceConflict,
  assertNoSameUserManualAccountConflict,
  buildPluggyItemOwnershipProfile,
  findSameUserOpenFinanceAccountMatch,
  AccountOwnershipConflictError,
  ManualOpenFinanceConflictError
} from './account-ownership-guard.js';
import { checkOpenFinanceSyncAllowanceForUser } from './plans-entitlements.js';

function round2(val) {
  return Math.round((Number(val) || 0) * 100) / 100;
}

function getTodayBrazilIso() {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

// Data ISO plausível em volta de hoje; fora da janela (ex.: vencimento em
// 2027 ou passado distante) é dado absurdo da fonte e vira null na ingestão,
// para a exibição recalcular pelo ciclo em vez de mostrar a data errada.
function saneIsoDateOrNull(value, todayIso, minDays, maxDays) {
  const clean = String(value || '').slice(0, 10);
  const m = clean.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const check = new Date(ms);
  if (check.getUTCFullYear() !== Number(m[1]) || check.getUTCMonth() + 1 !== Number(m[2]) || check.getUTCDate() !== Number(m[3])) return null;
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
  if (Number.isNaN(todayMs)) return clean;
  const days = Math.round((ms - todayMs) / 86400000);
  return days >= minDays && days <= maxDays ? clean : null;
}

function addMonthsToPeriodStr(period, months) {
  const [y, m] = String(period).split('-').map(Number);
  const total = y * 12 + (m - 1) + months;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

export function normalizePluggyBills(rawBills = [], todayIso = getTodayBrazilIso()) {
  if (!Array.isArray(rawBills) || rawBills.length === 0) return [];
  const normalized = [];
  for (const b of rawBills) {
    if (!b || typeof b !== 'object') continue;
    const dueDate = saneIsoDateOrNull(b.dueDate, todayIso, -1825, 92);
    const closeDate = saneIsoDateOrNull(b.billClosingDate || b.closeDate, todayIso, -1825, 62);
    const mes = (dueDate || closeDate || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(mes)) continue;
    const todayPeriod = String(todayIso).slice(0, 7);
    if (mes < addMonthsToPeriodStr(todayPeriod, -60) || mes > addMonthsToPeriodStr(todayPeriod, 3)) continue;

    const totalAmount = round2(Math.max(0, Number(b.totalAmount) || 0));
    const minimumPaymentAmount = round2(Math.max(0, Number(b.minimumPaymentAmount) || 0));
    const payments = Array.isArray(b.payments) ? b.payments : [];
    const paidAmount = round2(payments.reduce((s, p) => s + Math.abs(Number(p?.amount) || 0), 0));
    const hasFullPayment = payments.some((p) => String(p?.valueType || '').toUpperCase() === 'FULL_PAYMENT');

    let status = 'aberta';
    if (hasFullPayment || (totalAmount > 0 && paidAmount >= totalAmount - 0.05) || (paidAmount > 0 && dueDate && dueDate <= todayIso)) {
      status = 'paga';
    } else if (closeDate && todayIso > closeDate) {
      status = 'fechada';
    }

    normalized.push({
      id: b.id ? String(b.id) : null,
      mes,
      dueDate,
      closeDate,
      totalAmount,
      minimumPaymentAmount,
      paidAmount,
      status
    });
  }

  return normalized.sort((a, b) => String(b.mes).localeCompare(String(a.mes)));
}

/**
 * Converte o status nativo da Pluggy para os valores aceitos pela constraint
 * bank_connections_connection_status_check ('connected' | 'pending' | 'error' | 'disconnected')
 */
export function mapPluggyStatusToDb(pluggyStatus) {
  const s = String(pluggyStatus || 'UPDATED').toUpperCase();
  if (s === 'UPDATED') return 'connected';
  if (s === 'UPDATING' || s === 'WAITING_USER_INPUT' || s === 'CREATED') return 'pending';
  if (s === 'DISCONNECTED' || s === 'DELETED') return 'disconnected';
  if (s === 'LOGIN_ERROR' || s === 'ERROR' || s === 'OUTDATED') return 'error';
  return 'connected';
}

/**
 * Normaliza a estrutura do store do usuário garantindo compatibilidade com o motor v3
 */
export function normalizeStoreShape(rawStore, userId) {
  const store = rawStore && typeof rawStore === 'object' ? { ...rawStore } : {};
  store.accounts = Array.isArray(store.accounts) ? store.accounts : [];
  store.transactions = Array.isArray(store.transactions) ? store.transactions : [];
  store.savingsGoals = Array.isArray(store.savingsGoals) ? store.savingsGoals : [];
  store.installmentGroups = Array.isArray(store.installmentGroups) ? store.installmentGroups : [];
  store.contasPagar = Array.isArray(store.contasPagar) ? store.contasPagar : [];
  store.orcamentos = Array.isArray(store.orcamentos) ? store.orcamentos : [];
  store.userCategories = Array.isArray(store.userCategories) ? store.userCategories : [];
  store.savingsVault = Array.isArray(store.savingsVault) ? store.savingsVault : [];
  store.financialXraySnapshots = Array.isArray(store.financialXraySnapshots) ? store.financialXraySnapshots : [];
  store.proactiveInsights = Array.isArray(store.proactiveInsights) ? store.proactiveInsights : [];
  store.recurringBills = Array.isArray(store.recurringBills) ? store.recurringBills : [];
  // Snapshots de operações seguras (undo): nunca descartar na normalização.
  store.operationSnapshots = Array.isArray(store.operationSnapshots) ? store.operationSnapshots : [];
  store.aiCategoryCache = store.aiCategoryCache && typeof store.aiCategoryCache === 'object' && !Array.isArray(store.aiCategoryCache) ? store.aiCategoryCache : {};
  store.aiCategorizationQueue = store.aiCategorizationQueue && typeof store.aiCategorizationQueue === 'object' ? store.aiCategorizationQueue : null;
  const rawSubPrefs = store.subscriptionPrefs && typeof store.subscriptionPrefs === 'object' ? store.subscriptionPrefs : {};
  store.subscriptionPrefs = {
    ignoredKeys: Array.isArray(rawSubPrefs.ignoredKeys)
      ? Array.from(new Set(rawSubPrefs.ignoredKeys.map((k) => String(k).trim()).filter(Boolean)))
      : []
  };
  store.budgets = (store.budgets && typeof store.budgets === 'object' && !Array.isArray(store.budgets))
    ? store.budgets
    : {};

  const rawPrefs = store.notificationPrefs && typeof store.notificationPrefs === 'object' ? store.notificationPrefs : {};
  const normChan = (v) => (v === 'email' ? 'email' : 'app');
  const clampInt = (v, min, max, fallback) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  const consentLead = clampInt(rawPrefs.consentimento_expirando?.leadDays ?? rawPrefs.conta_vencer?.consentLeadDays, 1, 60, 7);
  const billLead = clampInt(rawPrefs.conta_vencer?.leadDays, 1, 60, 3);
  store.notificationPrefs = {
    lancamento_novo: {
      enabled: rawPrefs.lancamento_novo?.enabled !== false,
      channel: normChan(rawPrefs.lancamento_novo?.channel)
    },
    meta_gasto: {
      enabled: rawPrefs.meta_gasto?.enabled !== false,
      channel: normChan(rawPrefs.meta_gasto?.channel),
      thresholdPct: clampInt(rawPrefs.meta_gasto?.thresholdPct, 50, 100, 80)
    },
    conta_vencer: {
      enabled: rawPrefs.conta_vencer?.enabled !== false,
      channel: normChan(rawPrefs.conta_vencer?.channel),
      leadDays: billLead,
      consentLeadDays: consentLead
    },
    fatura_fechando: {
      enabled: rawPrefs.fatura_fechando?.enabled !== false,
      channel: normChan(rawPrefs.fatura_fechando?.channel || rawPrefs.conta_vencer?.channel),
      leadDays: clampInt(rawPrefs.fatura_fechando?.leadDays ?? billLead, 1, 60, billLead)
    },
    consentimento_expirando: {
      enabled: rawPrefs.consentimento_expirando?.enabled !== false,
      channel: normChan(rawPrefs.consentimento_expirando?.channel || rawPrefs.conta_vencer?.channel),
      leadDays: consentLead
    },
    sincronizacao_erro: {
      enabled: rawPrefs.sincronizacao_erro?.enabled !== false,
      channel: normChan(rawPrefs.sincronizacao_erro?.channel)
    },
    relatorio_semanal: {
      enabled: rawPrefs.relatorio_semanal?.enabled !== false,
      channel: normChan(rawPrefs.relatorio_semanal?.channel)
    }
  };

  const rawReadIds = Array.isArray(store.notificationState?.readIds) ? store.notificationState.readIds : [];
  store.notificationState = {
    readIds: Array.from(new Set(rawReadIds.map((x) => String(x)).filter(Boolean))).slice(-500)
  };

  const rawProfile = store.userProfile && typeof store.userProfile === 'object' ? store.userProfile : {};
  const parsedDay = Math.round(Number(rawProfile.financialMonthStartDay));
  const cleanCurrency = ['BRL', 'USD', 'EUR'].includes(rawProfile.currency) ? rawProfile.currency : 'BRL';
  const cleanLang = ['pt-BR', 'en-US'].includes(rawProfile.language) ? rawProfile.language : 'pt-BR';
  store.userProfile = {
    fname: String(rawProfile.fname || '').trim(),
    lname: String(rawProfile.lname || '').trim(),
    email: String(rawProfile.email || '').trim(),
    phone: String(rawProfile.phone || '').trim(),
    cpf: String(rawProfile.cpf || '').trim(),
    country: String(rawProfile.country || '').trim(),
    city: String(rawProfile.city || '').trim(),
    address: String(rawProfile.address || '').trim(),
    postcode: String(rawProfile.postcode || '').trim(),
    currency: cleanCurrency,
    timezone: String(rawProfile.timezone || 'America/Sao_Paulo').trim() || 'America/Sao_Paulo',
    language: cleanLang,
    financialMonthStartDay: Number.isFinite(parsedDay) ? Math.min(28, Math.max(1, parsedDay)) : 1,
    privacyHidden: Boolean(rawProfile.privacyHidden),
    proLaboreTaxRate: Number(rawProfile.proLaboreTaxRate) || 6.0,
    avatarUrl: rawProfile.avatarUrl === null ? null : (typeof rawProfile.avatarUrl === 'string' && rawProfile.avatarUrl.trim() ? rawProfile.avatarUrl.trim() : null)
  };

  store.userDocuments = (Array.isArray(store.userDocuments) ? store.userDocuments : [])
    .filter((d) => d && typeof d === 'object' && d.id && d.name)
    .slice(0, 100);

  const rawSec = store.securitySettings && typeof store.securitySettings === 'object' ? store.securitySettings : {};
  store.securitySettings = {
    twoFactorEnabled: Boolean(rawSec.twoFactorEnabled),
    twoFactorSecret: rawSec.twoFactorSecret ? String(rawSec.twoFactorSecret) : null,
    pendingSecret: rawSec.pendingSecret ? String(rawSec.pendingSecret) : null,
    twoFactorEnabledAt: rawSec.twoFactorEnabledAt ? String(rawSec.twoFactorEnabledAt) : null,
    backupCodesCount: Number(rawSec.backupCodesCount) || 0
  };

  store.activeSessions = (Array.isArray(store.activeSessions) ? store.activeSessions : [])
    .filter((s) => s && typeof s === 'object' && s.id)
    .slice(0, 20);

  store.accessHistory = (Array.isArray(store.accessHistory) ? store.accessHistory : [])
    .filter((h) => h && typeof h === 'object' && h.id && h.event)
    .slice(0, 100);

  const rawTerms = store.termsAcceptance && typeof store.termsAcceptance === 'object' ? store.termsAcceptance : {};
  store.termsAcceptance = {
    version: String(rawTerms.version || '1.0'),
    acceptedAt: rawTerms.acceptedAt ? String(rawTerms.acceptedAt) : null
  };

  store.hashes = [];
  store.meta = store.meta && typeof store.meta === 'object' ? store.meta : {};

  // Segurança: remove quaisquer chaves de API, configurações MCP ou credenciais de sistema do store do usuário
  delete store.aiConfig;
  delete store.credentials;

  // Seed de regras de conta nova: TODA conta sem regras próprias (e que
  // nunca customizou) recebe as regras GLOBAIS do FiFlow — antes só o
  // usuário padrão recebia regras (e eram as pessoais dele), então conta
  // nova importava com userRules vazio e nada casava na primeira sync.
  // As regras pessoais legadas continuam exclusivas do usuário padrão.
  // Quem já tem regras ou marcou userRulesCustomized não é tocado; o
  // pipeline aplica as globais mesmo assim (effectiveUserRules).
  if (!Array.isArray(store.userRules)) {
    store.userRules = userId === DEFAULT_USER_ID
      ? [...DEFAULT_USER_RULES, ...GLOBAL_SYSTEM_RULES]
      : [...GLOBAL_SYSTEM_RULES];
  } else if (store.userRules.length === 0 && !store.meta.userRulesCustomized) {
    store.userRules = userId === DEFAULT_USER_ID
      ? [...DEFAULT_USER_RULES, ...GLOBAL_SYSTEM_RULES]
      : [...GLOBAL_SYSTEM_RULES];
  }

  // Deduplicação Bancária Inteligente defensiva
  const dedup = deduplicateTransactions(store.transactions);
  store.transactions = dedup.deduplicated;

  return store;
}

/**
 * Cache negativo de descoberta (por instância quente): conta vazia sem
 * nenhuma conexão fazia o GET /api/store repetir as consultas a
 * bank_connections + accounts a cada carregamento, sempre com o mesmo
 * resultado vazio. Com options.useEmptyCache, um resultado vazio é
 * reaproveitado por 5 min; resultado NÃO vazio nunca é cacheado e limpa o
 * cache. Quem chama sem a opção (integrações, sync explícito) sempre
 * descobre ao vivo — a auto-recuperação não é afetada.
 */
const _emptyDiscoveryCache = new Map();
const EMPTY_DISCOVERY_TTL_MS = 5 * 60 * 1000;
export function __resetEmptyDiscoveryCacheForTests() {
  _emptyDiscoveryCache.clear();
}

/**
 * Descobre todos os itemIds conectados do usuário (incluindo auto-recuperação de itens
 * presentes em accounts ou fiflow_stores caso bank_connections esteja desatualizada)
 */
export async function discoverActiveItemIds(userId, currentStore = null, options = {}) {
  if (options.useEmptyCache) {
    const hitAt = _emptyDiscoveryCache.get(String(userId));
    if (hitAt && Date.now() - hitAt < EMPTY_DISCOVERY_TTL_MS) return [];
  }
  const connRes = await supabaseRequest(`/bank_connections?user_id=eq.${encodeURIComponent(userId)}&select=id,item_id,is_active&limit=1000`);
  const connRows = connRes.ok ? await connRes.json() : [];

  const disconnectedSet = new Set(
    (connRows || [])
      .filter(r => r.is_active === false && r.item_id)
      .map(r => r.item_id)
  );

  const activeSet = new Set(
    (connRows || [])
      .filter(r => r.is_active !== false && r.item_id)
      .map(r => r.item_id)
  );

  // Auto-recuperação a partir da tabela relacional accounts
  const accRes = await supabaseRequest(`/accounts?user_id=eq.${encodeURIComponent(userId)}&is_active=eq.true&select=item_id&limit=1000`);
  const accRows = accRes.ok ? await accRes.json() : [];
  for (const row of accRows || []) {
    if (row.item_id && !disconnectedSet.has(row.item_id)) {
      activeSet.add(row.item_id);
    }
  }

  // Auto-recuperação a partir do JSON store
  const store = currentStore || await getUserStore(userId);
  if (store && Array.isArray(store.accounts)) {
    for (const acc of store.accounts) {
      if (acc.itemId && !disconnectedSet.has(acc.itemId)) {
        activeSet.add(acc.itemId);
      }
    }
  }

  const discovered = [...activeSet];
  if (options.useEmptyCache) {
    if (discovered.length === 0) _emptyDiscoveryCache.set(String(userId), Date.now());
    else _emptyDiscoveryCache.delete(String(userId));
  }
  return discovered;
}

/**
 * Sincroniza um conjunto de conexões Pluggy (ou todas as ativas) para o usuário:
 * - Atualiza bank_connections respeitando CHECK constraints
 * - Mescla contas e transações no store preservando customizações do usuário
 * - Calibra initialBalance a partir do saldo real reportado pelo banco (evitando dupla contagem)
 * - Persiste store + todas as tabelas relacionais (accounts, categories, transactions, synced_transactions, goals, budgets, rules)
 */
export async function syncPluggyItemsForUser(userId, options = {}) {
  const syncStartMs = Date.now();
  const {
    itemIds: requestedItemIds = null,
    triggerPluggyRefresh = false,
    preferredBank = null,
    holderDocs = [],
    incremental = true,
    fastPersist = true,
    incrementalOverlapDays = 14
  } = options;
  const now = new Date().toISOString();
  const todayIso = getTodayBrazilIso();

  let currentStore = normalizeStoreShape(await getUserStore(userId), userId);

  // Gate de plano da SINCRONIZAÇÃO Open Finance (regra 28/12/2026):
  // sync automático/manual só a partir do Premium (até 3 conexões) e Pro
  // (até 6); Freemium não sincroniza mesmo com conexões ativas guardadas
  // (downgrade) — os dados ficam preservados, apenas não atualizam. Este
  // motor é o ponto único por onde passam cron, fila, webhooks, sync
  // manual, pós-login e auto-recuperação, então o gate aqui cobre todos.
  const syncAllowance = await checkOpenFinanceSyncAllowanceForUser(
    currentStore,
    { id: userId, email: currentStore.userProfile?.email || null }
  ).catch(() => null);
  if (syncAllowance && !syncAllowance.allowed) {
    console.log(`[OpenFinance Sync] Sync bloqueado pelo plano (${syncAllowance.plan}) para o usuário ${userId}: ${syncAllowance.code}`);
    return {
      syncedItemsCount: 0,
      accountsCount: 0,
      transactionsCount: 0,
      newTransactionsCount: 0,
      categorizationPassCount: 0,
      bankNames: [],
      mode: incremental ? 'incremental' : 'full',
      durationMs: Date.now() - syncStartMs,
      store: currentStore,
      planBlocked: true,
      syncAllowance
    };
  }

  // Remover contas/transações de demonstração caso existissem
  currentStore.accounts = currentStore.accounts.filter(a => !a?.isDemo);
  currentStore.transactions = currentStore.transactions.filter(t => !t?.isDemo);

  const targetItemIds = Array.isArray(requestedItemIds) && requestedItemIds.length > 0
    ? requestedItemIds
    : await discoverActiveItemIds(userId, currentStore);

  // Reconexão dentro do standby de 30 dias: sincronizar um item que estava
  // em standby pós-revogação restaura contas e histórico (o upsert de
  // bank_connections mais abaixo já limpa o metadata de standby).
  for (const targetItemId of targetItemIds) {
    const restored = restoreStandbyInStore(currentStore, targetItemId, now);
    if (restored.accountCount > 0) {
      console.log(`[OpenFinance Sync] Standby restaurado na reconexão do item ${targetItemId}: ${restored.accountCount} contas, ${restored.txCount} lançamentos.`);
    }
  }

  // Passe de categorização no INÍCIO do sync: regras (usuário + globais) e
  // motor com histórico sobre pendentes de importações anteriores — conta
  // nova ou antiga, mesmo que este sync não traga nada novo. Preserva
  // categoria manual e natureza estrutural (applyCategorizationPass).
  let categorizationPassCount = 0;
  const passAffectedById = new Map();
  const runCategorizationPass = () => {
    try {
      const pass = applyCategorizationPass(currentStore.transactions, currentStore.userRules || []);
      if (pass.appliedCount > 0) {
        categorizationPassCount += pass.appliedCount;
        for (const tx of pass.affectedTransactions) passAffectedById.set(tx.id, tx);
        console.log(`[OpenFinance Sync] Passe de categorização: ${pass.appliedCount} lançamento(s) categorizado(s) por ${JSON.stringify(pass.bySource)}.`);
      }
    } catch (e) {
      console.warn('[OpenFinance Sync] Passe de categorização falhou (sync segue):', e?.message || e);
    }
  };
  runCategorizationPass();

  if (targetItemIds.length === 0) {
    if (categorizationPassCount > 0) {
      const passPersisted = await persistOpenFinanceStoreWithRetry({
        user: { id: userId },
        store: currentStore,
        options: {
          connIdByItemId: new Map(),
          touchedTransactions: [...passAffectedById.values()],
          accountIds: []
        },
        persist: persistFullUserDataToSupabase,
        reloadStore: (uid) => getUserStore(uid, true)
      });
      if (passPersisted?.store) currentStore = passPersisted.store;
    }
    return {
      syncedItemsCount: 0,
      accountsCount: 0,
      transactionsCount: 0,
      newTransactionsCount: 0,
      categorizationPassCount,
      bankNames: [],
      mode: incremental ? 'incremental' : 'full',
      durationMs: Date.now() - syncStartMs,
      store: currentStore
    };
  }

  const connListRes = await supabaseRequest(`/bank_connections?user_id=eq.${encodeURIComponent(userId)}&select=id,item_id,connector_id,bank_name,metadata&limit=1000`);
  const existingConnRows = (connListRes.ok ? await connListRes.json() : []) || [];
  const existingConnByItem = new Map(existingConnRows.map(c => [c.item_id, c.id]));
  const existingConnectorIdByItem = new Map(existingConnRows.map(c => [c.item_id, Number(c.connector_id) || null]));
  const existingBrandByItem = new Map(
    existingConnRows
      .filter(c => c.item_id && c.bank_name && !/MEU\s*PLUGGY/i.test(c.bank_name))
      .map(c => [c.item_id, { name: c.bank_name, color: c.metadata?.connector?.primaryColor || null }])
  );

  // Pré-calcula a data mais recente (<= hoje) por conta para paginação incremental (early-exit)
  const latestDateByAccountId = new Map();
  const txCountByAccountId = new Map();
  const storeTxByKey = new Map();
  for (let i = 0; i < currentStore.transactions.length; i++) {
    const t = currentStore.transactions[i];
    for (const key of [t.canonicalId, t.pluggyTransactionId, t.hash, t.id].filter(Boolean)) {
      if (!storeTxByKey.has(key)) storeTxByKey.set(key, i);
    }
    if (t.accountId && t.openFinance) {
      txCountByAccountId.set(t.accountId, (txCountByAccountId.get(t.accountId) || 0) + 1);
      const d = String(t.date || '').slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(d) && d <= todayIso) {
        const prevD = latestDateByAccountId.get(t.accountId);
        if (!prevD || d > prevD) latestDateByAccountId.set(t.accountId, d);
      }
    }
  }

  function computeStopBeforeDate(accountId) {
    if (!incremental) return null;
    if ((txCountByAccountId.get(accountId) || 0) === 0) return null;
    const latest = latestDateByAccountId.get(accountId);
    if (!latest) return null;
    const dt = new Date(`${latest}T12:00:00Z`);
    if (Number.isNaN(dt.getTime())) return null;
    dt.setUTCDate(dt.getUTCDate() - Math.max(7, Number(incrementalOverlapDays) || 14));
    return dt.toISOString().slice(0, 10);
  }

  // Fase A: Trigger paralelo de refresh na Pluggy + polling conjunto rápido (máx ~3.2s total)
  if (triggerPluggyRefresh) {
    const directItemIds = targetItemIds.filter((id) => {
      const connTypeId = existingConnectorIdByItem.get(id);
      return connTypeId && connTypeId !== 200;
    });
    if (directItemIds.length > 0) {
      const refreshResults = await Promise.allSettled(directItemIds.map((id) => syncItem(id)));
      let updatingIds = directItemIds.filter((_, idx) => {
        const r = refreshResults[idx];
        return r.status === 'fulfilled' && r.value?.status === 'UPDATING';
      });
      const backoffMs = [700, 1100, 1400];
      for (const waitMs of backoffMs) {
        if (updatingIds.length === 0) break;
        await new Promise((r) => setTimeout(r, waitMs));
        const polls = await Promise.allSettled(updatingIds.map((id) => getItem(id)));
        updatingIds = updatingIds.filter((_, idx) => {
          const p = polls[idx];
          return p.status === 'fulfilled' && p.value?.status === 'UPDATING';
        });
      }
    }
  }

  // Fase B: Busca paralela de metadados, contas, faturas e transações em todos os bancos
  const fetchedBundles = await Promise.all(
    targetItemIds.map(async (itemId) => {
      const isAlreadyConnectedItem =
        existingConnByItem.has(itemId) ||
        currentStore.accounts.some((a) => a && String(a.itemId) === String(itemId));
      try {
        const [item, pluggyAccounts, identity] = await Promise.all([
          getItem(itemId),
          getAccounts(itemId),
          isAlreadyConnectedItem ? Promise.resolve(null) : getItemIdentity(itemId)
        ]);
        const fallbackBrand = (targetItemIds.length === 1 && preferredBank)
          ? preferredBank
          : (existingBrandByItem.get(itemId) || null);
        const brand = inferInstitutionBrand(item, pluggyAccounts, fallbackBrand);
        // Perfil só para resolver a identidade na reconexão (novo item/pluggyAccountId
        // para a mesma conta física): sem isso a janela incremental ignorava o histórico
        // da conta existente e a Fase C criava uma conta duplicada. Nenhum dado é gravado
        // aqui; as travas manual/cross-user da Fase C continuam valendo antes de persistir.
        const fetchProfile = buildPluggyItemOwnershipProfile({
          item,
          pluggyAccounts,
          brand,
          identityDoc: identity?.document || identity?.taxNumber || null,
          extraDocs: Array.isArray(holderDocs) ? holderDocs : []
        });
        const claimedFetchAccountIds = new Set();
        const accountPayloads = await Promise.all(
          (pluggyAccounts || []).map(async (pa) => {
            const isCard = pa.type === 'CREDIT';
            const isSavings = pa.type === 'BANK' && pa.subtype === 'SAVINGS_ACCOUNT';
            const fetchAccountType = isCard ? 'credit' : isSavings ? 'savings' : 'checking';
            let prevAcc = currentStore.accounts.find(
              a => a.id === `acc-of-${pa.id.slice(0, 8)}` || a.pluggyAccountId === pa.id
            );
            if (!prevAcc) {
              const reconnectMatch = findSameUserOpenFinanceAccountMatch(currentStore.accounts, {
                pluggyAccount: pa,
                accountType: fetchAccountType,
                incomingFingerprints: fetchProfile.fingerprintsByAccountId.get(pa.id) || [],
                excludeAccountIds: claimedFetchAccountIds
              });
              if (reconnectMatch && !reconnectMatch.ambiguous) {
                prevAcc = reconnectMatch.account;
              } else if (reconnectMatch?.ambiguous) {
                console.warn(
                  `[OpenFinance Sync] Reconexão ambígua sem fusão (item ${itemId}): candidatas ${reconnectMatch.candidateIds.join(', ')} via ${reconnectMatch.matchedBy.join('/')}.`
                );
              }
            }
            if (prevAcc?.id) claimedFetchAccountIds.add(prevAcc.id);
            const accKey = prevAcc?.id || `acc-of-${pa.id.slice(0, 8)}`;
            const stopBeforeDate = computeStopBeforeDate(accKey);
            const [rawBills, rawTxs] = await Promise.all([
              isCard ? getCreditCardBills(pa.id) : Promise.resolve([]),
              getAllTransactions(pa.id, stopBeforeDate ? { stopBeforeDate } : {})
            ]);
            return { pa, rawBills, rawTxs };
          })
        );
        return { itemId, item, pluggyAccounts, identity, accountPayloads, brand, error: null };
      } catch (err) {
        return { itemId, item: null, pluggyAccounts: [], identity: null, accountPayloads: [], brand: null, error: err };
      }
    })
  );

  let totalAccountsSynced = 0;
  let totalTransactionsFetched = 0;
  let newTransactionsCount = 0;
  const touchedTransactions = [];
  // Fase 3: RAW append-only acumulado do lote + transações novas que
  // receberão flow_nature/tags/proveniência (histórico nunca entra aqui).
  const rawRecordsPending = [];
  const newTransactionsFase3 = [];
  const syncedBankNames = [];
  const ownershipConflicts = [];

  for (const bundle of fetchedBundles) {
    const { itemId, item, pluggyAccounts, identity, accountPayloads, brand: fetchedBrand, error: fetchError } = bundle;
    let loadedItem = item;
    try {
      if (fetchError) throw fetchError;

      const brand = fetchedBrand || inferInstitutionBrand(item, pluggyAccounts, null);

      // Trava anti-duplicidade: impede conectar via Open Finance instituição que já possua conta manual do mesmo usuário
      const isAlreadyConnectedItem =
        existingConnByItem.has(itemId) ||
        currentStore.accounts.some((a) => a && String(a.itemId) === String(itemId));
      if (!isAlreadyConnectedItem) {
        assertNoSameUserManualAccountConflict(currentStore, {
          bankCode: brand.bankCode,
          connectorId: item?.connector?.id,
          bankName: brand.bankName,
          pluggyAccounts
        });
      }

      // Camada 2: Trava Canônica Anti-Duplicidade de Contas entre Cadastros Diferentes
      const existingMeta = existingConnRows.find(c => c.item_id === itemId)?.metadata || {};
      const identityDoc = identity?.document || identity?.taxNumber || null;
      const ownershipProfile = await assertNoCrossUserOpenFinanceConflict(userId, {
        item,
        pluggyAccounts,
        brand,
        identityDoc,
        extraDocs: Array.isArray(holderDocs) ? holderDocs : []
      });

      const mergedHolderDocHashes = [
        ...new Set([
          ...(Array.isArray(existingMeta.holderDocHashes) ? existingMeta.holderDocHashes : []),
          ...ownershipProfile.holderDocHashes
        ])
      ];
      const mergedAccountFingerprints = [
        ...new Set([
          ...(Array.isArray(existingMeta.accountFingerprints) ? existingMeta.accountFingerprints : []),
          ...ownershipProfile.accountFingerprints
        ])
      ];

      syncedBankNames.push(brand.bankName);

      const hasChecking = pluggyAccounts.some(pa => pa.type === 'BANK' && pa.subtype !== 'SAVINGS_ACCOUNT');
      const hasSavings = pluggyAccounts.some(pa => pa.type === 'BANK' && pa.subtype === 'SAVINGS_ACCOUNT');
      const primaryAccountType = hasChecking ? 'checking' : hasSavings ? 'savings' : 'credit';
      const dbConnStatus = mapPluggyStatusToDb(item.status);

      // 1. Upsert em bank_connections (com fingerprints canônicos + hash LGPD do CPF/CNPJ do titular)
      const connectionError = item.error?.message || item.statusDetail?.description || null;
      const consentExpiresAt = item.consentExpiresAt || null;
      const connectionPayload = {
        user_id: String(userId),
        item_id: itemId,
        bank_name: brand.bankName,
        bank_code: brand.bankCode,
        account_type: primaryAccountType,
        connector_id: item.connector?.id || null,
        connector_name: item.connector?.name || brand.bankName,
        connection_status: dbConnStatus,
        expires_at: consentExpiresAt,
        error_message: connectionError,
        last_sync_at: now,
        updated_at: now,
        is_active: true,
        metadata: {
          connector: {
            ...(item.connector || {}),
            name: brand.bankName,
            rawConnectorName: item.connector?.name || null,
            primaryColor: brand.color
          },
          pluggyStatus: item.status || 'UPDATED',
          // Frescor real: sem lastUpdatedAt do item, preserva o
          // anterior; nunca carimba "agora" como dado atualizado.
          lastUpdatedAt: item.lastUpdatedAt
            || (existingConnRows.find((c) => c.item_id === itemId)?.metadata?.lastUpdatedAt ?? null),
          consentExpiresAt,
          errorMessage: connectionError,
          holderDocHashes: mergedHolderDocHashes,
          accountFingerprints: mergedAccountFingerprints
        }
      };

      if (existingConnByItem.has(itemId)) {
        const connId = existingConnByItem.get(itemId);
        const patchRes = await supabaseRequest(`/bank_connections?id=eq.${connId}`, {
          method: 'PATCH',
          body: JSON.stringify(connectionPayload)
        });
        if (!patchRes.ok) {
          console.warn(`[OpenFinance Sync] Erro PATCH bank_connections (${itemId}):`, await patchRes.text());
        }
      } else {
        const postRes = await supabaseRequest('/bank_connections', {
          method: 'POST',
          headers: { Prefer: 'return=representation' },
          body: JSON.stringify(connectionPayload)
        });
        if (postRes.ok) {
          const inserted = await postRes.json().catch(() => []);
          if (inserted?.[0]?.id) existingConnByItem.set(itemId, inserted[0].id);
        } else {
          console.warn(`[OpenFinance Sync] Erro POST bank_connections (${itemId}):`, await postRes.text());
        }
      }

      // 2. Processar cada conta bancária / cartão de crédito já buscada em paralelo
      const claimedAccountIds = new Set();
      for (const { pa, rawBills, rawTxs } of accountPayloads) {
        totalAccountsSynced++;
        const isCard = pa.type === 'CREDIT';
        const isSavings = pa.type === 'BANK' && pa.subtype === 'SAVINGS_ACCOUNT';
        const accountType = isCard ? 'credit' : isSavings ? 'savings' : 'checking';
        const accId = `acc-of-${pa.id.slice(0, 8)}`;
        const liveBalance = round2(Number(pa.balance) || 0);
        const creditLimit = round2(Number(pa.creditData?.creditLimit) || 0);

        let prevAccIdx = currentStore.accounts.findIndex(
          a => a.id === accId || a.pluggyAccountId === pa.id
        );
        if (prevAccIdx === -1) {
          // Reconexão com novo pluggyAccountId: casa pela conta física (instituição +
          // agência/número ou titular/produto + final do cartão) e reutiliza a conta
          // existente do próprio usuário, em vez de criar uma duplicada. Match ambíguo
          // (fraco, várias candidatas) não funde: registra e segue o caminho atual.
          const reconnectMatch = findSameUserOpenFinanceAccountMatch(currentStore.accounts, {
            pluggyAccount: pa,
            accountType,
            incomingFingerprints: ownershipProfile.fingerprintsByAccountId.get(pa.id) || [],
            excludeAccountIds: claimedAccountIds
          });
          if (reconnectMatch?.ambiguous) {
            console.warn(
              `[OpenFinance Sync] Reconexão ambígua sem fusão (item ${itemId}): candidatas ${reconnectMatch.candidateIds.join(', ')} via ${reconnectMatch.matchedBy.join('/')}.`
            );
          } else if (reconnectMatch?.account) {
            prevAccIdx = reconnectMatch.index;
            if (reconnectMatch.candidateIds.length > 1) {
              console.warn(
                `[OpenFinance Sync] Duplicatas legadas da mesma conta física (item ${itemId}): reutilizando ${reconnectMatch.account.id}; demais candidatas não migradas/apagadas: ${reconnectMatch.candidateIds.join(', ')}.`
              );
            } else {
              console.info(
                `[OpenFinance Sync] Reconexão casada por fingerprint (${reconnectMatch.matchedBy.join('/')}): reutilizando conta ${reconnectMatch.account.id} e atualizando pluggyAccountId/itemId.`
              );
            }
          }
        }
        const prevAcc = prevAccIdx > -1 ? currentStore.accounts[prevAccIdx] : null;
        if (prevAcc?.id) claimedAccountIds.add(prevAcc.id);

        const rawAvailableCredit = pa.creditData?.availableCreditLimit;
        const availableCreditLimit = isCard && rawAvailableCredit !== undefined && rawAvailableCredit !== null && !Number.isNaN(Number(rawAvailableCredit))
          ? round2(Math.max(0, Number(rawAvailableCredit)))
          : (prevAcc?.availableCreditLimit ?? null);
        const rawUsedCredit = pa.creditData?.disaggregatedCreditLimits?.[0]?.usedAmount;
        const usedCreditLimit = isCard
          ? round2(Math.max(0, Number(rawUsedCredit !== undefined && rawUsedCredit !== null ? rawUsedCredit : liveBalance) || 0))
          : null;
        const normalizedBills = isCard ? normalizePluggyBills(rawBills) : [];

        const cleanAcc = {
          ...(prevAcc || {}),
          id: prevAcc?.id || accId,
          name: (pa.name && String(pa.name).trim()) || `${brand.bankName} ${isCard ? 'Cartão' : 'Conta'}`,
          bank: brand.bankName,
          type: accountType,
          initialBalance: liveBalance, // calibrado após mesclar transações
          pluggyBalance: liveBalance,
          color: normalizeHexColor(brand.color, '#0C4F41'),
          creditLimit: creditLimit,
          availableCreditLimit: isCard ? availableCreditLimit : null,
          usedCreditLimit: isCard ? usedCreditLimit : null,
          bills: isCard ? (normalizedBills.length > 0 ? normalizedBills : (prevAcc?.bills || [])) : undefined,
          balanceDueDate: isCard
            ? (saneIsoDateOrNull(pa.creditData?.balanceDueDate, getTodayBrazilIso(), -62, 92)
              || saneIsoDateOrNull(prevAcc?.balanceDueDate, getTodayBrazilIso(), -62, 92))
            : null,
          balanceCloseDate: isCard
            ? (saneIsoDateOrNull(pa.creditData?.balanceCloseDate, getTodayBrazilIso(), -92, 62)
              || normalizedBills[0]?.closeDate
              || saneIsoDateOrNull(prevAcc?.balanceCloseDate, getTodayBrazilIso(), -92, 62))
            : null,
          lastDigits: isCard && pa.number ? String(pa.number).replace(/\D/g, '').slice(-4) : (prevAcc?.lastDigits || ''),
          itemId: itemId,
          pluggyAccountId: pa.id,
          accountNumber: pa.number || prevAcc?.accountNumber || '',
          agency: pa.branchNumber || pa.bankData?.transferNumber || prevAcc?.agency || '',
          // União com os fingerprints já persistidos: preserva a identidade física
          // (incl. pluggyAccountId anterior) para futuras reconexões e para a
          // persistência relacional atualizar a mesma linha em vez de duplicá-la.
          accountFingerprints: [...new Set([
            ...(Array.isArray(prevAcc?.accountFingerprints) ? prevAcc.accountFingerprints : []),
            ...(ownershipProfile.fingerprintsByAccountId.get(pa.id) || [])
          ])],
          openFinance: true,
          isDemo: false
        };

        if (prevAccIdx > -1) currentStore.accounts[prevAccIdx] = cleanAcc;
        else currentStore.accounts.push(cleanAcc);

        // 3. Mesclar transações buscadas (incremental ou completo) preservando edições manuais
        totalTransactionsFetched += rawTxs.length;
        // Fase 3: captura RAW append-only do payload como veio do provedor
        // (antes de qualquer normalização); persistida ao fim do sync.
        rawRecordsPending.push(...buildPluggyRawRecords({ userId, pluggyAccountId: pa.id, rawTxs }));

        for (const rawTx of rawTxs) {
          const normTx = normalizePluggyTransaction(rawTx, cleanAcc, currentStore.userRules || []);
          const lookupKeys = [normTx.canonicalId, normTx.pluggyTransactionId, normTx.hash, normTx.id].filter(Boolean);
          let existingIdx = -1;
          for (const k of lookupKeys) {
            if (storeTxByKey.has(k)) {
              existingIdx = storeTxByKey.get(k);
              break;
            }
          }

          if (existingIdx > -1) {
            const existingTx = currentStore.transactions[existingIdx];
            // Natureza estrutural aprovada em prévia sobrevive ao resync:
            // extrato não desfaz empréstimo/resgate/aplicação adjudicado.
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
              existingTx.billId !== (normTx.billId || existingTx.billId || null) ||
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
              provider: normTx.provider,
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
            if (changed) touchedTransactions.push(updatedTx);
          } else {
            // Fase 3: só transação NOVA ganha flow_nature/tags/
            // proveniência na ingestão — histórico não é reclassificado.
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

        // 4. Calibrar initialBalance para que calcAccountBalance(acc.id) reproduza o saldo exato do banco
        const accTxs = currentStore.transactions.filter(
          t => t.accountId === cleanAcc.id && !t.excludeFromBalance
        );
        if (isCard) {
          const creditMovement = accTxs.reduce((s, t) => s - (Number(t.amount) || 0), 0);
          cleanAcc.initialBalance = round2(Math.max(0, liveBalance) - creditMovement);
        } else {
          const debitMovement = accTxs.reduce((s, t) => s + (Number(t.amount) || 0), 0);
          cleanAcc.initialBalance = round2(liveBalance - debitMovement);
        }
      }
    } catch (err) {
      if (err instanceof ManualOpenFinanceConflictError || err?.code === 'MANUAL_ACCOUNT_OPENFINANCE_CONFLICT') {
        console.warn(`[OpenFinance Sync] Bloqueio conta manual vs Open Finance para item ${itemId}:`, err.message);
        const connTypeId = Number(loadedItem?.connector?.id) || null;
        if (connTypeId && connTypeId !== 200 && !existingConnByItem.has(itemId)) {
          await deleteItem(itemId).catch(() => {});
        }
        if (targetItemIds.length === 1) {
          throw err;
        }
        continue;
      }
      if (err instanceof AccountOwnershipConflictError || err?.code === 'ACCOUNT_ALREADY_LINKED_OTHER_USER') {
        console.warn(`[OpenFinance Sync] Bloqueio de propriedade cruzada para item ${itemId}:`, err.message);
        // Se for um conector direto (não MeuPluggy Hub 200) e não pertencer a outro usuário ativo, remove o item órfão na Pluggy
        const connTypeId = Number(loadedItem?.connector?.id) || null;
        if (connTypeId && connTypeId !== 200 && !err.otherActiveItemIds?.has(itemId) && !existingConnByItem.has(itemId)) {
          await deleteItem(itemId).catch(() => {});
        }
        if (existingConnByItem.has(itemId)) {
          const dupConnId = existingConnByItem.get(itemId);
          await supabaseRequest(`/bank_connections?id=eq.${dupConnId}`, {
            method: 'PATCH',
            body: JSON.stringify({
              is_active: false,
              connection_status: 'disconnected',
              error_message: err.message,
              updated_at: now
            })
          }).catch(() => {});
        }
        if (targetItemIds.length === 1) {
          throw err;
        }
        ownershipConflicts.push({ itemId, message: err.message, maskedOwnerEmail: err.maskedOwnerEmail });
        continue;
      }
      console.error(`[OpenFinance Sync] Erro ao processar item ${itemId}:`, err);
    }
  }

  // Ordenar transações por data decrescente
  currentStore.transactions.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));

  currentStore.meta = {
    ...(currentStore.meta || {}),
    lastSyncedAt: now,
    source: 'Pluggy Open Finance Brasil',
    migrationVersion: 2
  };

  // Segundo passe: cobre as transações recém-mergedas que o normalize não
  // categorizou (agora com histórico da store completa, incluindo as
  // categorizadas neste mesmo sync) e qualquer pendente restante.
  runCategorizationPass();
  for (const tx of passAffectedById.values()) {
    if (!touchedTransactions.some((t) => t && t.id === tx.id)) touchedTransactions.push(tx);
  }

  // Encontro de Contas automático: neutraliza faturas e transferências entre contas próprias
  reconcileInterAccountTransfers(currentStore);
  // IA de categorização é pós-sync e assíncrona: enfileira resíduo por
  // comerciante; nunca bloqueia nem altera categoria sem prévia/confirmação.
  try { enqueueAiCategorization(currentStore, now); } catch (e) { console.warn('[AI Categorization] enqueue falhou:', e?.message || e); }

  // Fase 3: sinaliza possível duplicidade só nas novas (nunca apaga) e
  // grava o RAW append-only. Best-effort: falha aqui não derruba o sync.
  if (newTransactionsFase3.length > 0) {
    try { markPossibleDuplicatesForNew(newTransactionsFase3, currentStore.transactions); } catch (e) { console.warn('[Fase3] possible_duplicate falhou:', e?.message || e); }
  }
  let rawIngestion = { attempted: 0, inserted: 0, failed: 0 };
  try {
    rawIngestion = await persistRawTransactions(userId, rawRecordsPending);
    if (rawIngestion.failed > 0) console.warn(`[Fase3] RAW append-only: ${rawIngestion.failed}/${rawIngestion.attempted} registros não gravados.`);
  } catch (e) { console.warn('[Fase3] RAW append-only falhou (sync segue):', e?.message || e); }

  // Persistência Fast-Path (incremental) ou Completa, com proteção contra
  // corrida entre syncs simultâneos: save versionado e, em conflito,
  // reload fresco + reaplicação do delta destes itens (o save sem versão
  // de um sync apagava o merge do outro — incidente de 28/12/2026).
  const syncedAccountIds = [...new Set(
    (currentStore.accounts || []).filter((a) => a && targetItemIds.includes(a.itemId)).map((a) => a.id)
  )];
  const persisted = await persistOpenFinanceStoreWithRetry({
    user: { id: userId },
    store: currentStore,
    options: { connIdByItemId: existingConnByItem, newTransactionsCount, touchedTransactions, accountIds: syncedAccountIds },
    persist: fastPersist ? persistFastOpenFinanceDeltaToSupabase : persistFullUserDataToSupabase,
    reloadStore: (uid) => getUserStore(uid, true)
  });
  if (persisted?.store) currentStore = persisted.store;

  return {
    syncedItemsCount: targetItemIds.length,
    accountsCount: totalAccountsSynced,
    transactionsCount: totalTransactionsFetched,
    newTransactionsCount,
    categorizationPassCount,
    bankNames: syncedBankNames,
    mode: incremental ? 'incremental' : 'full',
    durationMs: Date.now() - syncStartMs,
    rawTransactionsSeen: rawIngestion.attempted,
    store: currentStore
  };
}
