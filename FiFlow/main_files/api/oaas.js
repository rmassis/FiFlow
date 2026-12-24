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

function round2(val) {
  return Math.round((Number(val) || 0) * 100) / 100;
}

export default async function handler(req, res) {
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
        let vaultItems = Array.isArray(store.savingsVault) ? [...store.savingsVault] : [];
        const dbRes = await supabaseRequest(
          `/savings_vault?user_id=eq.${encodeURIComponent(user.id)}&order=confirmed_at.desc&limit=100`
        );
        if (dbRes.ok) {
          const rows = await dbRes.json();
          if (Array.isArray(rows) && rows.length > 0) {
            vaultItems = rows;
          }
        }

        const totalAnnualized = round2(
          vaultItems
            .filter(v => v.status !== 'reverted')
            .reduce((s, v) => s + (Number(v.annualized_amount || v.annualizedAmount || (Number(v.monthly_amount || v.amount || 0) * 12)) || 0), 0)
        );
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

      const vaultEntry = {
        id: `vault_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        user_id: user.id,
        source_transaction_id: sourceTransactionId ? Number(sourceTransactionId) : null,
        title: String(title).slice(0, 200),
        category_name: categoryName || 'Outros',
        monthly_amount: mAmount,
        annualized_amount: aAmount,
        action_type: actionType || 'subscription_cancel',
        status: 'confirmed',
        resolution_details: details || {},
        confirmed_at: new Date().toISOString()
      };

      store.savingsVault = Array.isArray(store.savingsVault) ? store.savingsVault : [];
      store.savingsVault.unshift(vaultEntry);
      store.savingsVault = store.savingsVault.slice(0, 100);

      await persistFullUserDataToSupabase(user, store);

      const totalAnnualized = round2(
        store.savingsVault
          .filter(v => v.status !== 'reverted')
          .reduce((s, v) => s + (Number(v.annualized_amount || v.annualizedAmount || 0) || 0), 0)
      );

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
