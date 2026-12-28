// api/store.js
// Leitura e persistência completa (fiflow_stores + tabelas relacionais) do usuário autenticado no Supabase

import { getAuthenticatedUser, getUserStore, getSystemConfig, supabaseRequest, hashStoreData } from './_lib/supabase.js';
import { getItem } from './_lib/pluggy.js';
import { normalizeStoreShape, discoverActiveItemIds, syncPluggyItemsForUser } from './_lib/openfinance-sync.js';
import { reconcileInterAccountTransfers } from './_lib/categorizer.js';
import { ensureExistingStoreProvisioning, ensureUserProfileAndSettings, persistFullUserDataToSupabase, reconcileStoreWithRelationalTables, fetchRelationalTransactionsPage } from './_lib/db-persistence.js';
import { prepareStatementImport } from './_lib/statement-importer.js';
import { parseStoreReadQuery, applyStoreReadContract, applyStoreReadContractWithSource, resolveRelationalTxPage, encodeTxCursor } from './_lib/store-read-contract.js';
import {
  assertNoCrossUserStoreImportConflict,
  AccountOwnershipConflictError,
  ManualOpenFinanceConflictError
} from './_lib/account-ownership-guard.js';
import {
  PLAN_CONFIGS,
  checkAiRequestAllowance,
  checkFeatureAccess,
  checkOfxImportAllowance,
  checkOpenFinanceConnectionAllowance,
  getMonthlyUsage,
  getPlanConfig,
  hasActiveByok,
  hydrateStoreEntitlementsFromDb,
  recordUsageIncrement,
  resolveEffectiveSubscription,
  sanitizeByokForClient
} from './_lib/plans-entitlements.js';
import {
  REFERRAL_RULES,
  ensureReferralState,
  getAnnualCapForPlan,
  settleMaturedReferrals
} from './_lib/referral-engine.js';
import { preserveServerOwnedStoreFields, sanitizeStoreForClient } from './_lib/security-gate0.js';
import { withObservability } from './_lib/observability.js';
import { applyRateLimit } from './_lib/rate-limit.js';

async function storeHandler(req, res) {
  const _t0 = Date.now();
  const _timings = [];
  const _mark = (name, since) => _timings.push(`${name};dur=${Math.max(0, Date.now() - since)}`);
  const _sendTiming = () => {
    try { res.setHeader('Server-Timing', [..._timings, `total;dur=${Date.now() - _t0}`].join(', ')); } catch {}
  };
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-FiFlow-Signed-Out');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const _tAuth = Date.now();
    const user = await getAuthenticatedUser(req);
    _mark('auth', _tAuth);
    if (!user || !user.id) {
      return res.status(401).json({ error: 'Usuário não autenticado' });
    }

    if (req.method === 'POST' || req.method === 'PUT') {
      // Pré-validação dedicada para importação de arquivos OFX/CSV antes de gravar no navegador
      if (req.body?.action === 'validate-import') {
        const candidateAccounts = Array.isArray(req.body.accounts) ? req.body.accounts : [];
        const candidateTransactions = Array.isArray(req.body.transactions) ? req.body.transactions : [];
        const requestedCount = Math.max(candidateTransactions.length, Number(req.body.count) || 0);
        const currentStore = await getUserStore(user.id).catch(() => ({}));
        await hydrateStoreEntitlementsFromDb(currentStore || {}, user);
        const ofxAllowance = checkOfxImportAllowance(currentStore || {}, user.id, requestedCount);
        if (!ofxAllowance.allowed) {
          return res.status(403).json({
            error: ofxAllowance.reason,
            ...ofxAllowance
          });
        }
        await assertNoCrossUserStoreImportConflict(user.id, {
          accounts: candidateAccounts,
          transactions: candidateTransactions
        });
        return res.status(200).json({ success: true, valid: true, allowance: ofxAllowance });
      }

      if (req.body?.action === 'preview-import') {
        const { fileName = '', content = '', accountId = '', newAccount = null, invertSigns = false } = req.body || {};
        const rawCurrent = await getUserStore(user.id).catch(() => null);
        const currentStore = normalizeStoreShape(rawCurrent, user.id);
        const prepared = prepareStatementImport({
          store: currentStore,
          fileName,
          content,
          accountId,
          newAccount,
          invertSigns: Boolean(invertSigns)
        });
        await hydrateStoreEntitlementsFromDb(currentStore, user);
        const ofxAllowance = checkOfxImportAllowance(currentStore, user.id, prepared.newTransactions.length);
        return res.status(200).json({
          success: true,
          preview: {
            format: prepared.format,
            targetAccount: {
              id: prepared.targetAccount.id,
              bank: prepared.targetAccount.bank,
              name: prepared.targetAccount.name,
              type: prepared.targetAccount.type
            },
            isNewAccount: prepared.isNewAccount,
            totalParsed: prepared.totalParsed,
            newCount: prepared.newTransactions.length,
            duplicateCount: prepared.duplicateCount,
            skippedCount: prepared.skippedCount,
            summary: prepared.summary,
            sample: prepared.sample,
            autoInvertedCreditSigns: prepared.autoInvertedCreditSigns
          },
          allowance: ofxAllowance
        });
      }

      if (req.body?.action === 'delete-manual-account') {
        const accountId = String(req.body?.accountId || '').trim();
        if (!accountId) {
          return res.status(400).json({ error: 'Informe o identificador da conta manual a ser excluída.' });
        }

        const rawCurrent = await getUserStore(user.id).catch(() => null);
        const currentStore = normalizeStoreShape(rawCurrent, user.id);
        const targetAcc = (currentStore.accounts || []).find((a) => a && String(a.id) === accountId);

        if (!targetAcc) {
          return res.status(404).json({ error: 'Conta manual não encontrada ou já excluída.' });
        }

        if (targetAcc.openFinance || targetAcc.itemId || targetAcc.origem === 'open_finance') {
          return res.status(400).json({
            error: 'Esta conta está conectada via Open Finance. Para removê-la, use a opção "Revogar consentimento".'
          });
        }

        const isTargetTx = (t) => t && String(t.accountId || t.contaId || '') === accountId;
        const deletedTxIds = new Set(
          (currentStore.transactions || [])
            .filter(isTargetTx)
            .map((t) => String(t.id || t.hash || ''))
            .filter(Boolean)
        );
        const deletedTransactionsCount = (currentStore.transactions || []).filter(isTargetTx).length;

        currentStore.accounts = (currentStore.accounts || []).filter((a) => a && String(a.id) !== accountId);
        currentStore.transactions = (currentStore.transactions || [])
          .filter((t) => !isTargetTx(t))
          .map((t) => {
            if (!t) return t;
            const pairId = String(t.transferPairId || t.transferenciaParId || '');
            const relAccId = String(t.relatedAccountId || '');
            if (relAccId !== accountId && !(pairId && deletedTxIds.has(pairId))) {
              return t;
            }
            const nextTx = { ...t };
            if (relAccId === accountId) delete nextTx.relatedAccountId;
            if (pairId && deletedTxIds.has(pairId)) {
              delete nextTx.transferPairId;
              delete nextTx.transferenciaParId;
            }
            return nextTx;
          });

        if (Array.isArray(currentStore.installmentGroups)) {
          currentStore.installmentGroups = currentStore.installmentGroups.filter(
            (g) => g && String(g.contaId || g.accountId || '') !== accountId
          );
        }
        if (Array.isArray(currentStore.contasPagar)) {
          currentStore.contasPagar = currentStore.contasPagar.map((cp) =>
            cp && String(cp.contaId || '') === accountId ? { ...cp, contaId: '' } : cp
          );
        }
        if (Array.isArray(currentStore.savingsGoals)) {
          currentStore.savingsGoals = currentStore.savingsGoals.map((g) => {
            if (!g) return g;
            const linkedId = String(g.contaId || g.accountId || '');
            if (linkedId !== accountId) return g;
            return { ...g, contaId: '', accountId: '' };
          });
        }

        reconcileInterAccountTransfers(currentStore);
        currentStore.meta = {
          ...(currentStore.meta || {}),
          source: currentStore.meta?.source || 'FiFlow Cloud',
          lastCloudSavedAt: new Date().toISOString()
        };

        const result = await persistFullUserDataToSupabase(user, currentStore);
        if (!result.ok) {
          return res.status(500).json({ error: 'Falha ao excluir conta manual e transações no Supabase.' });
        }

        return res.status(200).json({
          success: true,
          deletedAccount: {
            id: targetAcc.id,
            name: targetAcc.name || targetAcc.nome || 'Conta manual',
            bank: targetAcc.bank || targetAcc.institution || 'Conta Manual'
          },
          deletedTransactionsCount,
          totalAccounts: result.accountsCount,
          totalTransactions: result.transactionsCount,
          relationalSync: {
            inserted: result.txSyncResult.insertedCount,
            updated: result.txSyncResult.updatedCount,
            deleted: result.txSyncResult.deletedCount
          }
        });
      }

      if (req.body?.action === 'import-statement') {
        const { fileName = '', content = '', accountId = '', newAccount = null, invertSigns = false } = req.body || {};
        const rawCurrent = await getUserStore(user.id).catch(() => null);
        const currentStore = normalizeStoreShape(rawCurrent, user.id);
        const prepared = prepareStatementImport({
          store: currentStore,
          fileName,
          content,
          accountId,
          newAccount,
          invertSigns: Boolean(invertSigns)
        });

        if (prepared.newTransactions.length === 0) {
          return res.status(200).json({
            success: true,
            importedCount: 0,
            duplicateCount: prepared.duplicateCount,
            account: {
              id: prepared.targetAccount.id,
              bank: prepared.targetAccount.bank,
              name: prepared.targetAccount.name,
              type: prepared.targetAccount.type
            },
            message: 'Todos os lançamentos deste arquivo já constavam na conta selecionada.'
          });
        }

        await hydrateStoreEntitlementsFromDb(currentStore, user);
        const ofxAllowance = checkOfxImportAllowance(currentStore, user.id, prepared.newTransactions.length);
        if (!ofxAllowance.allowed) {
          return res.status(403).json({
            error: ofxAllowance.reason,
            allowance: ofxAllowance,
            ...ofxAllowance
          });
        }

        await assertNoCrossUserStoreImportConflict(user.id, {
          accounts: [prepared.targetAccount],
          transactions: prepared.newTransactions
        });

        if (prepared.isNewAccount) {
          currentStore.accounts.push(prepared.targetAccount);
        } else {
          const accIdx = currentStore.accounts.findIndex((a) => a && String(a.id) === String(prepared.targetAccount.id));
          if (accIdx !== -1) {
            currentStore.accounts[accIdx] = prepared.targetAccount;
          }
        }

        currentStore.transactions = [...prepared.newTransactions, ...(currentStore.transactions || [])];
        reconcileInterAccountTransfers(currentStore);
        recordUsageIncrement(currentStore, 'ofxImportedCount', prepared.newTransactions.length);
        currentStore.meta = {
          ...(currentStore.meta || {}),
          source: currentStore.meta?.source || 'FiFlow Cloud',
          lastCloudSavedAt: new Date().toISOString()
        };

        const result = await persistFullUserDataToSupabase(user, currentStore);
        if (!result.ok) {
          return res.status(500).json({ error: 'Falha ao persistir os lançamentos importados no Supabase.' });
        }

        return res.status(200).json({
          success: true,
          importedCount: prepared.newTransactions.length,
          duplicateCount: prepared.duplicateCount,
          account: {
            id: prepared.targetAccount.id,
            bank: prepared.targetAccount.bank,
            name: prepared.targetAccount.name,
            type: prepared.targetAccount.type
          },
          relationalSync: {
            inserted: result.txSyncResult.insertedCount,
            updated: result.txSyncResult.updatedCount,
            deleted: result.txSyncResult.deletedCount
          }
        });
      }

      const incoming = req.body?.store || req.body;
      if (!incoming || !Array.isArray(incoming.accounts) || !Array.isArray(incoming.transactions)) {
        return res.status(400).json({ error: 'Payload de store inválido' });
      }

      if (incoming.meta && incoming.meta.demoSeed) {
        return res.status(400).json({ error: 'Dados de demonstração não podem sobrescrever a nuvem' });
      }

      if (incoming.meta && incoming.meta.unhydrated) {
        return res.status(200).json({ success: true, ignoredUnhydratedStore: true });
      }

      const normalized = normalizeStoreShape(incoming, user.id);
      normalized.accounts = normalized.accounts.filter(a => !a?.isDemo);
      normalized.transactions = normalized.transactions.filter(t => !t?.isDemo);

      // Standby pós-revogação é estado do SERVIDOR: se o cliente salvou
      // uma cópia sem a conta revogada (ela some da UI ao revogar), o
      // servidor reinjeta contas e lançamentos em standby para o prazo
      // de 30 dias não ser furado por um save comum.
      try {
        const serverStore = await getUserStore(user.id);
        const serverStandbyAccounts = (serverStore?.accounts || [])
          .filter((a) => a && (a.standby === true || a.status === 'standby'));
        if (serverStandbyAccounts.length > 0) {
          const incomingIds = new Set(normalized.accounts.map((a) => String(a?.id || '')));
          const missing = serverStandbyAccounts.filter((a) => !incomingIds.has(String(a.id)));
          if (missing.length > 0) {
            const missingIds = new Set(missing.map((a) => String(a.id)));
            normalized.accounts.push(...missing);
            const incomingTxIds = new Set(normalized.transactions.map((t) => String(t?.id || '')));
            for (const tx of serverStore.transactions || []) {
              if (tx && missingIds.has(String(tx.accountId || tx.contaId || '')) && !incomingTxIds.has(String(tx.id))) {
                normalized.transactions.push(tx);
              }
            }
          } else {
            // Presentes no payload: garante as flags do servidor.
            const serverById = new Map(serverStandbyAccounts.map((a) => [String(a.id), a]));
            normalized.accounts = normalized.accounts.map((a) => {
              const srv = a && serverById.get(String(a.id));
              return srv ? { ...a, standby: true, status: 'standby', standbyRevokedAt: srv.standbyRevokedAt, standbyPurgeAfter: srv.standbyPurgeAfter, excludedFromAnalytics: true } : a;
            });
          }
        }
      } catch (standbyGuardError) {
        console.warn('[Store] Guarda de standby indisponível:', standbyGuardError?.message || standbyGuardError);
      }

      // Proteção contra sobrescrita acidental por cliente ainda não hidratado no boot:
      // Se o payload recebido está completamente vazio (0 contas e 0 transações) e não houve
      // comando explícito de reset pelo usuário (meta.explicitReset), preserva o banco de dados.
      if (normalized.accounts.length === 0 && normalized.transactions.length === 0 && !incoming.meta?.explicitReset) {
        const existingStore = await getUserStore(user.id);
        const hasExistingAccounts = Array.isArray(existingStore?.accounts) && existingStore.accounts.length > 0;
        const hasExistingTransactions = Array.isArray(existingStore?.transactions) && existingStore.transactions.length > 0;
        if (hasExistingAccounts || hasExistingTransactions) {
          return res.status(200).json({
            success: true,
            ignoredEmptyOverwrite: true,
            totalAccounts: existingStore.accounts?.length || 0,
            totalTransactions: existingStore.transactions?.length || 0
          });
        }
      }

      // Camada 3: Trava anti-duplicidade entre cadastros (OFX <BANKID>/<ACCTID>/<FITID> + assinatura de extrato CSV)
      await assertNoCrossUserStoreImportConflict(user.id, {
        accounts: normalized.accounts,
        transactions: normalized.transactions
      });

      if (Array.isArray(incoming.userRules)) {
        normalized.userRules = incoming.userRules;
        normalized.meta = { ...(normalized.meta || {}), userRulesCustomized: true };
      }

      normalized.meta = {
        ...(normalized.meta || {}),
        source: normalized.meta?.source || 'FiFlow Cloud',
        lastCloudSavedAt: new Date().toISOString()
      };

      // Gate 0: campos de servidor enviados pelo cliente são rejeitados
      // como fonte de verdade (descartados), mesmo quando presentes.
      // Plano, cota, BYOK, 2FA, referral, snapshots/auditoria e cache IA
      // só sobrevivem na cópia anterior gravada pelo servidor.
      const prevCloudStore = await getUserStore(user.id).catch(() => null);
      preserveServerOwnedStoreFields(normalized, prevCloudStore);
      // Soft-delete é decisão do servidor: save de aba antiga não ressuscita
      // nem remove de vez o lançamento apagado (restauração é por lote).
      if (Array.isArray(prevCloudStore?.transactions)) {
        const prevDeleted = prevCloudStore.transactions.filter((t) => t && t.deletedAt);
        if (prevDeleted.length > 0) {
          const incomingById = new Map(normalized.transactions.map((t) => [String(t?.id), t]));
          for (const prevTx of prevDeleted) {
            const cur = incomingById.get(String(prevTx.id));
            if (!cur) normalized.transactions.push(prevTx);
            else if (!cur.deletedAt) {
              cur.deletedAt = prevTx.deletedAt;
              cur.deletedBy = prevTx.deletedBy || null;
              cur.deleteReason = prevTx.deleteReason || null;
              cur.deleteBatchId = prevTx.deleteBatchId || null;
            }
          }
        }
      }
      if (Number(req.body?.ofxImportedCount) > 0) {
        await hydrateStoreEntitlementsFromDb(normalized, user);
        const ofxCheck = checkOfxImportAllowance(normalized, user.id, Number(req.body.ofxImportedCount));
        if (!ofxCheck.allowed) {
          return res.status(403).json({ error: ofxCheck.reason, ...ofxCheck });
        }
        recordUsageIncrement(normalized, 'ofxImportedCount', Number(req.body.ofxImportedCount));
      }

      // Versionamento otimista: cliente que informa a versão base da store
      // e está defasado recebe 409 em vez de sobrescrever outra aba/sessão.
      // Cliente legado (sem versão) segue no caminho compatível de sempre.
      const clientBaseVersion = req.body?.storeVersion != null
        ? Number(req.body.storeVersion)
        : (incoming.meta?.storeVersion != null ? Number(incoming.meta.storeVersion) : null);
      const prevStoreVersion = prevCloudStore?.meta?.storeVersion != null
        ? Number(prevCloudStore.meta.storeVersion) : null;
      if (clientBaseVersion != null && Number.isFinite(clientBaseVersion) &&
          prevStoreVersion != null && clientBaseVersion !== prevStoreVersion) {
        return res.status(409).json({
          error: 'STORE_VERSION_CONFLICT',
          code: 'STORE_VERSION_CONFLICT',
          currentStoreVersion: prevStoreVersion,
          message: 'Esta cópia estava desatualizada e não sobrescreveu a nuvem. Recarregue para ver a versão atual.'
        });
      }

      // Encontro de Contas automático: neutraliza faturas e transferências entre contas próprias
      reconcileInterAccountTransfers(normalized);

      const _tPersist = Date.now();
      const result = await persistFullUserDataToSupabase(user, normalized, {
        expectedStoreVersion: clientBaseVersion != null && prevStoreVersion != null ? prevStoreVersion : null
      });
      _mark('persist', _tPersist);
      _sendTiming();
      if (!result.ok) {
        if (result.code === 'STORE_VERSION_CONFLICT') {
          return res.status(409).json({
            error: 'STORE_VERSION_CONFLICT', code: 'STORE_VERSION_CONFLICT',
            message: 'Esta cópia estava desatualizada e não sobrescreveu a nuvem. Recarregue para ver a versão atual.'
          });
        }
        return res.status(500).json({ error: 'Falha ao persistir dados no Supabase' });
      }

      return res.status(200).json({
        success: true,
        storeVersion: prevStoreVersion != null && clientBaseVersion != null ? prevStoreVersion + 1 : (prevStoreVersion ?? null),
        totalAccounts: result.accountsCount,
        totalTransactions: result.transactionsCount,
        relationalSync: {
          inserted: result.txSyncResult.insertedCount,
          updated: result.txSyncResult.updatedCount,
          deleted: result.txSyncResult.deletedCount
        }
      });
    }

    if (req.method !== 'GET') {
      return res.status(405).json({ error: 'Method Not Allowed' });
    }

    const [rawStore] = await Promise.all([
      getUserStore(user.id),
      ensureUserProfileAndSettings(user)
    ]);

    let store = normalizeStoreShape(rawStore, user.id);

    // Se o usuário acabou de entrar pela 1ª vez (ex: Google OAuth ou Link Mágico), provisiona store inicial limpo
    if (!rawStore) {
      const provName = user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split('@')[0] || 'Usuário';
      store.meta = {
        ...(store.meta || {}),
        source: 'FiFlow Cloud',
        createdAt: new Date().toISOString(),
        userName: provName
      };
      // Perfil nasce preenchido com o que a conta já informou (nome/e-mail):
      // sem isso a conta nova abria 0% completo e Configurações em branco.
      if (store.userProfile && !store.userProfile.fname && !store.userProfile.email) {
        const parts = String(provName).replace(/\s+/g, ' ').trim().split(' ');
        store.userProfile = {
          ...store.userProfile,
          fname: parts[0] || '',
          lname: parts.slice(1).join(' '),
          email: user.email || ''
        };
      }
      await persistFullUserDataToSupabase(user, store);
    } else {
      // Contas criadas antes do seed completo não podem depender de um POST
      // futuro para receber categorias/regras/perfil: o GET é o login/boot,
      // então o reparo idempotente roda aqui antes de devolver a store.
      await ensureExistingStoreProvisioning(user, store);
      await reconcileStoreWithRelationalTables(user.id, store);
    }

    // Auto-recuperação: se o usuário possui conexões Open Finance mas o store está sem lançamentos,
    // ou quando ?sync=true foi solicitado explicitamente pelo usuário, sincroniza com a Pluggy
    const shouldSyncPluggy = req.query?.sync === 'true' || store.transactions.length === 0;
    if (shouldSyncPluggy) {
      // Sync explícito (?sync=true) sempre descobre ao vivo; o carregamento
      // comum de conta vazia reaproveita o resultado vazio recente (cache
      // negativo de 5 min) em vez de repetir 2 consultas a cada GET.
      const activeItems = await discoverActiveItemIds(user.id, store, {
        useEmptyCache: req.query?.sync !== 'true'
      });
      if (activeItems.length > 0) {
        const synced = await syncPluggyItemsForUser(user.id, {
          itemIds: activeItems,
          triggerPluggyRefresh: req.query?.sync === 'true'
        });
        store = synced.store;
      }
    }

    const [connRes, ofCfg, aiCfg, mcpCfg] = await Promise.all([
      supabaseRequest(`/bank_connections?user_id=eq.${encodeURIComponent(user.id)}&is_active=eq.true&select=id,item_id,bank_name,bank_code,connector_id,connection_status,last_sync_at,expires_at,error_message,metadata,created_at,updated_at&order=created_at.desc&limit=1000`).catch(() => null),
      getSystemConfig('openfinance_provider').catch(() => null),
      getSystemConfig('ai_engine').catch(() => null),
      getSystemConfig('mcp_server').catch(() => null)
    ]);

    const connections = connRes && connRes.ok ? await connRes.json() : [];

    // Consulta de validade ao vivo na Pluggy executada SOMENTE quando solicitado explicitamente com ?sync=true,
    // evitando timeouts (504 Gateway Timeout) e latência de 8+ segundos no carregamento normal do dashboard.
    if (req.query?.sync === 'true' && Array.isArray(connections) && connections.length > 0 && ofCfg?.clientId && ofCfg?.clientSecret) {
      await Promise.all(
        connections.map(async (conn) => {
          if (!conn?.item_id || conn.expires_at) return;
          try {
            const liveItem = await getItem(conn.item_id);
            const consentExpiresAt = liveItem?.consentExpiresAt || null;
            const itemErr = liveItem?.error?.message || liveItem?.statusDetail?.description || null;
            if (consentExpiresAt) conn.expires_at = consentExpiresAt;
            if (itemErr) conn.error_message = itemErr;
            if (consentExpiresAt || itemErr) {
              await supabaseRequest(`/bank_connections?id=eq.${conn.id}`, {
                method: 'PATCH',
                body: JSON.stringify({
                  ...(consentExpiresAt ? { expires_at: consentExpiresAt } : {}),
                  ...(itemErr ? { error_message: itemErr } : {}),
                  metadata: {
                    ...(conn.metadata || {}),
                    ...(consentExpiresAt ? { consentExpiresAt } : {}),
                    ...(itemErr ? { errorMessage: itemErr } : {}),
                    ...(liveItem?.lastUpdatedAt ? { lastUpdatedAt: liveItem.lastUpdatedAt } : {})
                  }
                })
              }).catch(() => {});
            }
          } catch { }
        })
      );
    }

    // Liquidação automática D+8 de indicações amadurecidas + resolução de plano com Fallback Freemium
    await hydrateStoreEntitlementsFromDb(store, user);
    settleMaturedReferrals(store, user.id);
    const effectiveSub = resolveEffectiveSubscription(store, user.id);
    const activeConnsCount = Array.isArray(connections) ? connections.length : 0;
    const { referralWallet, referrals } = ensureReferralState(store, user.id);
    const planConfig = getPlanConfig(effectiveSub.effectivePlan);
    const safeByok = sanitizeByokForClient(store);

    // Encontro de Contas e Deduplicação Inteligente garantidos na resposta
    reconcileInterAccountTransfers(store);

    const profName = `${store.userProfile?.fname || ''} ${store.userProfile?.lname || ''}`.trim();
    const resolvedFullName = profName || store.meta?.userName || user.user_metadata?.full_name || user.user_metadata?.name || user.email?.split('@')[0] || 'Usuário';
    const resolvedEmail = store.userProfile?.email || user.email || '';
    const resolvedAvatar = store.userProfile?.avatarUrl ?? user.user_metadata?.avatar_url ?? null;

    // Nunca expõe o segredo 2FA bruto ou a chave BYOK bruta no payload geral do store
    const safeSecuritySettings = {
      twoFactorEnabled: Boolean(store.securitySettings?.twoFactorEnabled),
      twoFactorEnabledAt: store.securitySettings?.twoFactorEnabledAt || null,
      backupCodesCount: Number(store.securitySettings?.backupCodesCount) || 0
    };

    const payload = {
      ...sanitizeStoreForClient(store),
      byokConfig: safeByok,
      subscription: effectiveSub,
      referralWallet: {
        ...referralWallet,
        annualCap: getAnnualCapForPlan(effectiveSub.effectivePlan)
      },
      referrals,
      securitySettings: safeSecuritySettings,
      _entitlements: {
        plan: effectiveSub.effectivePlan,
        subscription: effectiveSub,
        planConfig,
        planConfigs: PLAN_CONFIGS,
        usage: getMonthlyUsage(store),
        byok: {
          ...safeByok,
          active: hasActiveByok(store, effectiveSub.effectivePlan)
        },
        activeOpenFinanceConnections: activeConnsCount,
        allowances: {
          openFinance: checkOpenFinanceConnectionAllowance(store, user.id, activeConnsCount),
          ofxImport: checkOfxImportAllowance(store, user.id, 0),
          aiConsultant: checkAiRequestAllowance(store, user.id),
          economicIndicators: checkFeatureAccess(store, user.id, 'economic_indicators'),
          advancedSimulators: checkFeatureAccess(store, user.id, 'advanced_simulators')
        },
        referralRules: REFERRAL_RULES
      },
      _user: {
        id: user.id,
        email: resolvedEmail,
        fullName: resolvedFullName,
        avatarUrl: resolvedAvatar,
        authProvider: user.app_metadata?.provider || null,
        isLocalSession: Boolean(user.isLocalSession)
      },
      _connections: Array.isArray(connections) ? connections : [],
      _systemStatus: {
        openFinance: Boolean(ofCfg?.clientId && ofCfg?.clientSecret),
        aiActive: Boolean(aiCfg?.apiKey || process.env.OPENAI_API_KEY || process.env.AI_API_KEY),
        aiProvider: aiCfg?.provider || null,
        aiModel: aiCfg?.model || null,
        mcpActive: Boolean(mcpCfg?.enabled && mcpCfg?.serverUrl),
        identityVerificationAvailable: false
      }
    };

    // Contrato incremental de leitura (v1): sem parâmetros, devolve a
    // store completa legada; ?view=summary / ?txLimit / ?txCursor fatiam
    // as transações sob demanda. O ETag é do corpo já contratado.
    // Fase A: com txLimit, a página é primeiro pedida à projeção
    // relacional (LIMIT/OFFSET + count no banco); validada contra a
    // store, ela define a página. Erro/divergência -> fatiamento legado
    // automático (source marca qual caminho serviu a resposta).
    const readQuery = parseStoreReadQuery(req.query || {});
    let contractedPayload;
    if (readQuery.view !== 'summary' && readQuery.txLimit) {
      const relPage = await fetchRelationalTransactionsPage(user.id, {
        limit: readQuery.txLimit,
        offset: readQuery.txOffset
      }).catch(() => null);
      const resolved = resolveRelationalTxPage(payload.transactions, relPage, readQuery);
      if (resolved.source === 'relational-db-page') {
        contractedPayload = applyStoreReadContractWithSource(
          { ...payload, transactions: resolved.transactions },
          { view: 'full', txLimit: null, txOffset: 0 },
          'relational-db-page'
        );
        // Totais/cursor seguem o contrato sobre a store completa:
        contractedPayload._readContract = {
          ...contractedPayload._readContract,
          transactionsTotal: Array.isArray(payload.transactions) ? payload.transactions.length : 0,
          transactionsReturned: resolved.transactions.length,
          nextCursor: null
        };
        const totalTx = contractedPayload._readContract.transactionsTotal;
        const end = readQuery.txOffset + resolved.transactions.length;
        contractedPayload._readContract.nextCursor = end < totalTx ? encodeTxCursor(end) : null;
      } else {
        contractedPayload = applyStoreReadContractWithSource(payload, readQuery, 'store-jsonb-fallback');
      }
    } else {
      contractedPayload = applyStoreReadContractWithSource(payload, readQuery, readQuery.view === 'summary' ? 'summary' : 'store');
    }

    // ETag/304: cliente com store em cache manda If-None-Match; se nada
    // mudou, responde 304 sem transferir ~1.6MB de novo.
    const body = JSON.stringify(contractedPayload);
    const etag = `W/"${hashStoreData(body)}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, no-cache');
    _sendTiming();
    const ifNoneMatch = req.headers?.['if-none-match'] || req.headers?.['If-None-Match'];
    if (req.query?.sync !== 'true' && ifNoneMatch && String(ifNoneMatch).includes(etag.replace('W/', ''))) {
      return res.status(304).end();
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.status(200).send(body);
  } catch (error) {
    if (
      error instanceof ManualOpenFinanceConflictError ||
      error?.code === 'MANUAL_ACCOUNT_OPENFINANCE_CONFLICT' ||
      error?.code === 'OPENFINANCE_MANUAL_IMPORT_CONFLICT'
    ) {
      return res.status(409).json({
        error: error.message,
        code: error.code,
        conflictingBank: error.conflictingBank || null,
        conflictingAccounts: error.conflictingAccounts || []
      });
    }
    if (error instanceof AccountOwnershipConflictError || error?.code === 'ACCOUNT_ALREADY_LINKED_OTHER_USER') {
      return res.status(409).json({
        error: error.message,
        code: error.code,
        maskedOwnerEmail: error.maskedOwnerEmail || null,
        conflictingBank: error.conflictingBank || null,
        conflictingAccounts: error.conflictingAccounts || []
      });
    }
    console.error('Error handling /api/store:', error);
    const status = Number(error?.statusCode) >= 400 && Number(error?.statusCode) < 500 ? Number(error.statusCode) : 500;
    return res.status(status).json({ error: error.message });
  }
}

// Fase C (2026-12-28): log estruturado por requisição em toda a rota e
// rate limit SOMENTE nas ações de importação de extrato (preset `import`:
// validate-import/preview-import/import-statement). Leitura e salvamento
// normal da store NÃO são limitados — uso legítimo não pode ser bloqueado.
const STORE_IMPORT_ACTIONS = new Set(['validate-import', 'preview-import', 'import-statement']);

async function storeWithRateLimit(req, res) {
  if (req.method === 'POST' && STORE_IMPORT_ACTIONS.has(req.body?.action)) {
    const allowed = await applyRateLimit(req, res, { bucket: 'import' });
    if (!allowed) return;
  }
  return storeHandler(req, res);
}

export default withObservability('store', storeWithRateLimit);
