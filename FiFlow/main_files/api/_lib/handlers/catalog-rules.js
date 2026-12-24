// api/rules.js
// API única de gerenciamento e aplicação de regras de categorização (usada pela tela Categorias e Regras e pelo Copiloto)

import { getAuthenticatedUser, getUserStore } from '..//supabase.js';
import { persistFullUserDataToSupabase } from '..//db-persistence.js';
import {
  sortRulesByPriority,
  previewRuleMatches,
  applyRulesToTransactions,
  upsertRule,
  deleteRule
} from '..//rules-engine.js';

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

    const store = await getUserStore(user.id);
    if (!store) {
      return res.status(404).json({ error: 'Base do usuário não encontrada' });
    }

    if (req.method === 'GET') {
      return res.status(200).json({
        success: true,
        rules: sortRulesByPriority(store.userRules || []),
        userCategories: Array.isArray(store.userCategories) ? store.userCategories : []
      });
    }

    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Método não permitido' });
    }

    const { action = 'upsert', rule = null, applyRetroactive = false, ruleId = null, orderedIds = null } = req.body || {};

    if (action === 'preview') {
      const preview = previewRuleMatches(store, rule);
      return res.status(200).json({ success: true, ...preview });
    }

    if (action === 'upsert') {
      const result = upsertRule(store, rule, { applyRetroactive: Boolean(applyRetroactive) });
      const persistRes = await persistFullUserDataToSupabase(user, store);
      if (!persistRes.ok) {
        return res.status(500).json({ error: 'Falha ao salvar regra no banco de dados' });
      }
      return res.status(200).json({
        success: true,
        rules: store.userRules,
        ...result
      });
    }

    if (action === 'reorder' && Array.isArray(orderedIds)) {
      const byId = new Map(sortRulesByPriority(store.userRules || []).map((r) => [String(r.id), r]));
      const reordered = [];
      let prio = 10;
      for (const id of orderedIds) {
        const item = byId.get(String(id));
        if (item) {
          reordered.push({ ...item, priority: prio, updated_at: new Date().toISOString() });
          byId.delete(String(id));
          prio += 10;
        }
      }
      for (const rem of byId.values()) {
        reordered.push({ ...rem, priority: prio });
        prio += 10;
      }
      store.userRules = reordered;
      store.meta = { ...(store.meta || {}), userRulesCustomized: true };
      const persistRes = await persistFullUserDataToSupabase(user, store);
      if (!persistRes.ok) {
        return res.status(500).json({ error: 'Falha ao reordenar regras' });
      }
      return res.status(200).json({ success: true, rules: store.userRules });
    }

    if (action === 'apply_all') {
      const ordered = sortRulesByPriority(store.userRules || []);
      const applyRes = applyRulesToTransactions(store.transactions || [], ordered);
      const persistRes = await persistFullUserDataToSupabase(user, store);
      if (!persistRes.ok) {
        return res.status(500).json({ error: 'Falha ao aplicar regras retroativamente' });
      }
      return res.status(200).json({ success: true, rules: ordered, ...applyRes });
    }

    if (action === 'delete') {
      const delRes = deleteRule(store, ruleId || rule?.id || rule?.pattern || '');
      const persistRes = await persistFullUserDataToSupabase(user, store);
      if (!persistRes.ok) {
        return res.status(500).json({ error: 'Falha ao excluir regra' });
      }
      return res.status(200).json({ success: true, rules: store.userRules, ...delRes });
    }

    return res.status(400).json({ error: 'Ação inválida em /api/rules' });
  } catch (err) {
    console.error('[API Rules Error]:', err);
    return res.status(500).json({ error: err.message || 'Erro interno em regras' });
  }
}
