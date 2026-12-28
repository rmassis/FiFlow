// api/oaas.js
// Endpoint Central OaaS (Outcome-as-a-Service) do FiFlow
// Integra motor determinístico proativo com o Supabase:
// - Insights Proativos e Aprovações Executivas com 1 clique (proactive_insights)
// - Cofre de Economia Confirmada (savings_vault)
// - Snapshots de Vazamentos 90d (financial_xray_snapshots)
// - Geração de Orçamentos Inteligentes em Lote (budgets)
// - Contas Recorrentes Previstas (recurring_bills)
// - Reconciliação Automática de Transferências Internas

import { getAuthenticatedUser, getUserStore, supabaseRequest } from './_lib/supabase.js';
import { normalizeStoreShape } from './_lib/openfinance-sync.js';
import { persistFullUserDataToSupabase, reconcileInternalTransfersRpc } from './_lib/db-persistence.js';
import { computeProactiveInsights, detectFinancialLeaks, cleanBankDescription } from './_lib/oaas-engine.js';
import { reconcileInterAccountTransfers } from './_lib/categorizer.js';
import { withObservability } from './_lib/observability.js';

function round2(val) {
  return Math.round((Number(val) || 0) * 100) / 100;
}

// Só conta como economia do Cofre o registro criado a partir da confirmação
// explícita do usuário ("Marcar como Cancelado / Economizado"), marcado pelo
// servidor com esta procedência. Registros antigos sem a marca (ex.: saldo
// fictício de R$ 670,80 em savingsVault/savings_vault) são preservados, mas
// não exibidos nem somados: migração por filtro, segura e idempotente.
const VAULT_PROVENANCE = 'explicit_user_confirmation_v1';

function isConfirmedVaultEntry(item) {
  if (!item || item.status === 'reverted') return false;
  const details = item.resolution_details || item.resolutionDetails || {};
  return details.provenance === VAULT_PROVENANCE;
}

function vaultEntryAnnualized(item) {
  return Number(item?.annualized_amount ?? item?.annualizedAmount
    ?? ((Number(item?.monthly_amount ?? item?.monthlyAmount ?? item?.amount) || 0) * 12)) || 0;
}

function confirmedVaultTotal(items) {
  return round2((Array.isArray(items) ? items : [])
    .filter(isConfirmedVaultEntry)
    .reduce((s, v) => s + vaultEntryAnnualized(v), 0));
}

async function routeHandler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-FiFlow-Signed-Out');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return res.status(401).json({ error: 'Usuário não autenticado' });
    }

    const rawStore = await getUserStore(user.id);
    if (!rawStore) {
      return res.status(404).json({ error: 'Dados do usuário não encontrados' });
    }
    const store = normalizeStoreShape(rawStore, user.id);

    // =========================================================================
    // GET: LEITURA DE VIEWS OaaS
    // =========================================================================
    if (req.method === 'GET') {
      const view = req.query?.view || 'insights';

      // 1. View: Insights Proativos e Aprovações Executivas
      if (view === 'insights') {
        const engineResult = computeProactiveInsights(store);

        // Mescla com aprovações já salvas no banco
        const dbRes = await supabaseRequest(
          `/proactive_insights?user_id=eq.${encodeURIComponent(user.id)}&status=eq.pending&order=created_at.desc&limit=20`
        );
        let activeInsights = engineResult.insights;
        if (dbRes.ok) {
          const dbRows = await dbRes.json();
          if (Array.isArray(dbRows) && dbRows.length > 0) {
            // Unifica por ID
            const existingIds = new Set(activeInsights.map(i => i.id));
            for (const r of dbRows) {
              if (!existingIds.has(r.id) && !existingIds.has(r.type)) {
                activeInsights.push({
                  id: r.id,
                  type: r.type,
                  priority: r.priority,
                  title: r.title,
                  description: r.description,
                  impact_amount: r.impact_amount,
                  impact_period: r.impact_period,
                  action_label: r.action_label,
                  action_payload: r.action_payload,
                  status: r.status
                });
              }
            }
          }
        }

        return res.status(200).json({
          success: true,
          priorityInsight: engineResult.priorityInsight || activeInsights[0] || null,
          insights: activeInsights,
          leaksCount: engineResult.leaksCount,
          totalCheckingBalance: engineResult.totalCheckingBalance,
          currentMonthExpenses: engineResult.currentMonthExpenses
        });
      }

      // 2. View: Cofre de Economia (savings_vault)
      if (view === 'vault') {
        const storeItems = Array.isArray(store.savingsVault) ? [...store.savingsVault] : [];
        let vaultItems = storeItems;
        const dbRes = await supabaseRequest(
          `/savings_vault?user_id=eq.${encodeURIComponent(user.id)}&order=confirmed_at.desc&limit=100`
        );
        if (dbRes.ok) {
          const rows = await dbRes.json();
          if (Array.isArray(rows) && rows.length > 0) {
            vaultItems = rows;
          }
        }

        // Total só de economias com confirmação explícita, unindo store e
        // tabela sem contar duas vezes o mesmo registro (vault_entry_id).
        const confirmedById = new Map();
        for (const item of [...storeItems, ...vaultItems].filter(isConfirmedVaultEntry)) {
          const details = item.resolution_details || item.resolutionDetails || {};
          const key = details.vault_entry_id || item.id || `${item.title}|${item.confirmed_at || item.confirmedAt || ''}|${vaultEntryAnnualized(item)}`;
          if (!confirmedById.has(key)) confirmedById.set(key, item);
        }
        const totalAnnualized = confirmedVaultTotal([...confirmedById.values()]);
        const totalMonthly = round2(totalAnnualized / 12);

        return res.status(200).json({
          success: true,
          vaultItems,
          totalAnnualized,
          totalMonthly
        });
      }

      // 3. View: Snapshots do Raio-X de Vazamentos (financial_xray_snapshots)
      if (view === 'xray') {
        let snapshots = Array.isArray(store.financialXraySnapshots) ? [...store.financialXraySnapshots] : [];
        const dbRes = await supabaseRequest(
          `/financial_xray_snapshots?user_id=eq.${encodeURIComponent(user.id)}&order=created_at.desc&limit=10`
        );
        if (dbRes.ok) {
          const rows = await dbRes.json();
          if (Array.isArray(rows) && rows.length > 0) {
            snapshots = rows;
          }
        }

        return res.status(200).json({
          success: true,
          snapshots
        });
      }

      // 4. View: Contas Recorrentes (recurring_bills)
      if (view === 'recurring') {
        let recurring = Array.isArray(store.recurringBills) ? [...store.recurringBills] : [];
        const dbRes = await supabaseRequest(
          `/recurring_bills?user_id=eq.${encodeURIComponent(user.id)}&order=due_day.asc`
        );
        if (dbRes.ok) {
          const rows = await dbRes.json();
          if (Array.isArray(rows) && rows.length > 0) {
            recurring = rows;
          }
        }

        return res.status(200).json({
          success: true,
          recurringBills: recurring
        });
      }

      return res.status(400).json({ error: `View desconhecida: ${view}` });
    }

    // =========================================================================
    // POST: AÇÕES EXECUTIVAS E PERSISTÊNCIA OaaS
    // =========================================================================
    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Método não permitido' });
    }

    const { action } = req.body || {};

    // 1. AÇÃO: Gravar Economia Confirmada no Cofre (savings_vault)
    if (action === 'save_vault') {
      const { title, categoryName, monthlyAmount, annualizedAmount, actionType, details, sourceTransactionId } = req.body;
      if (!title) {
        return res.status(400).json({ error: 'Título da economia é obrigatório' });
      }

      const mAmount = round2(monthlyAmount || 0);
      const aAmount = round2(annualizedAmount || (mAmount * 12));

      store.savingsVault = Array.isArray(store.savingsVault) ? store.savingsVault : [];

      // Idempotente: confirmar de novo a mesma cobrança não credita duas vezes.
      const sourceTxId = sourceTransactionId ? Number(sourceTransactionId) : null;
      const alreadyConfirmed = sourceTxId
        ? store.savingsVault.find(v => isConfirmedVaultEntry(v)
          && Number(v.source_transaction_id ?? v.sourceTransactionId) === sourceTxId
          && v.title === String(title).slice(0, 200))
        : null;
      if (alreadyConfirmed) {
        return res.status(200).json({
          success: true,
          item: alreadyConfirmed,
          totalAnnualized: confirmedVaultTotal(store.savingsVault),
          alreadyConfirmed: true
        });
      }

      const vaultEntryId = `vault_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const vaultEntry = {
        id: vaultEntryId,
        user_id: user.id,
        source_transaction_id: sourceTxId,
        title: String(title).slice(0, 200),
        category_name: categoryName || 'Outros',
        monthly_amount: mAmount,
        annualized_amount: aAmount,
        action_type: actionType || 'subscription_cancel',
        status: 'confirmed',
        resolution_details: {
          ...(details && typeof details === 'object' ? details : {}),
          provenance: VAULT_PROVENANCE,
          vault_entry_id: vaultEntryId
        },
        confirmed_at: new Date().toISOString()
      };

      store.savingsVault.unshift(vaultEntry);
      store.savingsVault = store.savingsVault.slice(0, 100);

      await persistFullUserDataToSupabase(user, store);

      const totalAnnualized = confirmedVaultTotal(store.savingsVault);

      return res.status(200).json({
        success: true,
        item: vaultEntry,
        totalAnnualized
      });
    }

    // 2. AÇÃO: Aprovação Executiva de Regra / Insight Proativo (1-Click)
    if (action === 'approve_insight') {
      const { insightId, ruleProposal } = req.body;
      if (!insightId) {
        return res.status(400).json({ error: 'insightId é obrigatório' });
      }

      let affectedCount = 0;

      // Se for proposta de regra de categorização
      if (ruleProposal && ruleProposal.pattern && ruleProposal.cat) {
        store.userRules = Array.isArray(store.userRules) ? store.userRules : [];
        const existingIdx = store.userRules.findIndex(r => r.pattern.toLowerCase() === ruleProposal.pattern.toLowerCase());
        if (existingIdx >= 0) {
          store.userRules[existingIdx].cat = ruleProposal.cat;
        } else {
          store.userRules.unshift({
            pattern: ruleProposal.pattern,
            cat: ruleProposal.cat,
            scope: ruleProposal.scope || 'personal'
          });
        }

        // Aplica imediatamente sobre transações locais correspondentes
        const regex = new RegExp(ruleProposal.pattern, 'i');
        for (const t of store.transactions) {
          if (!t.userEditedCat && regex.test(t.description || '')) {
            t.cat = ruleProposal.cat;
            affectedCount++;
          }
        }
      }

      // Registra como aprovado nos insights proativos
      store.proactiveInsights = Array.isArray(store.proactiveInsights) ? store.proactiveInsights : [];
      const insIdx = store.proactiveInsights.findIndex(i => i.id === insightId);
      if (insIdx >= 0) {
        store.proactiveInsights[insIdx].status = 'approved';
        store.proactiveInsights[insIdx].resolved_at = new Date().toISOString();
      }

      await persistFullUserDataToSupabase(user, store);

      return res.status(200).json({
        success: true,
        approvedId: insightId,
        affectedTransactionsCount: affectedCount
      });
    }

    // 3. AÇÃO: Ignorar / Descartar Insight Proativo
    if (action === 'dismiss_insight') {
      const { insightId } = req.body;
      if (!insightId) {
        return res.status(400).json({ error: 'insightId é obrigatório' });
      }

      store.proactiveInsights = Array.isArray(store.proactiveInsights) ? store.proactiveInsights : [];
      const insIdx = store.proactiveInsights.findIndex(i => i.id === insightId);
      if (insIdx >= 0) {
        store.proactiveInsights[insIdx].status = 'dismissed';
        store.proactiveInsights[insIdx].resolved_at = new Date().toISOString();
      } else {
        store.proactiveInsights.push({
          id: insightId,
          status: 'dismissed',
          resolved_at: new Date().toISOString()
        });
      }

      await persistFullUserDataToSupabase(user, store);

      return res.status(200).json({
        success: true,
        dismissedId: insightId
      });
    }

    // 4. AÇÃO: Salvar Snapshot do Raio-X de Vazamentos 90d
    if (action === 'save_xray') {
      const { feesQuarterly, subscriptionsAnnualized, microQuarterly, totalAnnualSavings, idleCash, idleCashMonthlyLoss, actionsPayload } = req.body;

      const snapshot = {
        id: `xray_${Date.now()}`,
        feesQuarterly: round2(feesQuarterly || 0),
        subscriptionsAnnualized: round2(subscriptionsAnnualized || 0),
        microQuarterly: round2(microQuarterly || 0),
        totalAnnualSavings: round2(totalAnnualSavings || 0),
        idleCash: round2(idleCash || 0),
        idleCashMonthlyLoss: round2(idleCashMonthlyLoss || 0),
        actionsPayload: Array.isArray(actionsPayload) ? actionsPayload : [],
        createdAt: new Date().toISOString()
      };

      store.financialXraySnapshots = Array.isArray(store.financialXraySnapshots) ? store.financialXraySnapshots : [];
      store.financialXraySnapshots.unshift(snapshot);
      store.financialXraySnapshots = store.financialXraySnapshots.slice(0, 30);

      await persistFullUserDataToSupabase(user, store);

      return res.status(200).json({
        success: true,
        snapshot
      });
    }

    // 5. AÇÃO: Geração de Orçamentos Inteligentes em Lote (Média 3 meses)
    if (action === 'generate_budgets') {
      const txs = (store.transactions || []).filter(t => !t.isDemo && !t.isTransfer && !t.isInvestment && Number(t.amount) < 0);
      const catTotals = new Map();
      const periodsSet = new Set();

      for (const t of txs) {
        if (!t.period) continue;
        periodsSet.add(t.period);
        const cat = t.cat || 'Outros';
        const cur = catTotals.get(cat) || 0;
        catTotals.set(cat, cur + Math.abs(Number(t.amount) || 0));
      }

      const numPeriods = Math.max(1, periodsSet.size);
      const generatedBudgets = {};

      for (const [cat, total] of catTotals.entries()) {
        const monthlyAvg = total / numPeriods;
        if (monthlyAvg >= 20) {
          // Arredonda para múltiplo de 50 com 10% de margem prudencial
          const suggested = Math.ceil((monthlyAvg * 1.1) / 50) * 50;
          generatedBudgets[cat] = suggested;
        }
      }

      store.budgets = {
        ...(store.budgets || {}),
        ...generatedBudgets
      };

      await persistFullUserDataToSupabase(user, store);

      return res.status(200).json({
        success: true,
        budgets: store.budgets,
        categoriesCount: Object.keys(generatedBudgets).length
      });
    }

    // 6. AÇÃO: Reconciliação de Transferências e Pagamento de Faturas
    if (action === 'reconcile') {
      reconcileInterAccountTransfers(store);
      await persistFullUserDataToSupabase(user, store);
      const rpcResult = await reconcileInternalTransfersRpc(user.id);

      return res.status(200).json({
        success: true,
        rpcResult
      });
    }

    return res.status(400).json({ error: `Ação desconhecida: ${action}` });
  } catch (err) {
    console.error('[API OaaS] Erro inesperado:', err);
    return res.status(500).json({ error: 'Erro interno ao processar inteligência OaaS', details: err.message });
  }
}

// Fase C (2026-12-28): log estruturado por requisição (withObservability).
export default withObservability('oaas', routeHandler);
