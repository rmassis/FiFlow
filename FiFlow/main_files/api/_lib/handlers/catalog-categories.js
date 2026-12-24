// api/categories.js
// Criação, edição (com atualização de grupo) e arquivamento de categorias do usuário

import { getAuthenticatedUser, getUserStore } from '..//supabase.js';
import { persistFullUserDataToSupabase } from '..//db-persistence.js';

const VALID_GROUPS = new Set(['fixas', 'variaveis', 'lazer', 'receitas']);

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-FiFlow-Signed-Out');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido' });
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

    const { action = 'upsert', category = null, previousName = '' } = req.body || {};
    if (!category || typeof category !== 'object') {
      return res.status(400).json({ error: 'Dados da categoria são obrigatórios' });
    }

    const nome = String(category.nome || category.name || '').trim();
    if (!nome) {
      return res.status(400).json({ error: 'Nome da categoria é obrigatório' });
    }
    const grupo = VALID_GROUPS.has(category.grupo) ? category.grupo : 'variaveis';
    const list = Array.isArray(store.userCategories) ? [...store.userCategories] : [];

    if (action === 'archive' || action === 'unarchive') {
      const archived = action === 'archive';
      const idx = list.findIndex((c) => (category.id && String(c.id) === String(category.id)) || String(c.nome || '').toLowerCase() === nome.toLowerCase());
      if (idx >= 0) {
        list[idx] = { ...list[idx], archived, updatedAt: new Date().toISOString() };
      } else {
        list.push({
          id: String(category.id || `cat-${Date.now()}`),
          nome,
          grupo,
          archived,
          isCustom: Boolean(category.isCustom),
          updatedAt: new Date().toISOString()
        });
      }
      store.userCategories = list;
      const persistRes = await persistFullUserDataToSupabase(user, store);
      if (!persistRes.ok) {
        return res.status(500).json({ error: 'Falha ao atualizar status da categoria' });
      }
      return res.status(200).json({ success: true, userCategories: store.userCategories });
    }

    // Upsert (criar ou editar nome/grupo)
    const oldName = String(previousName || '').trim();
    const existingIdx = list.findIndex((c) =>
      (category.id && String(c.id) === String(category.id)) ||
      (oldName && String(c.nome || '').toLowerCase() === oldName.toLowerCase()) ||
      String(c.nome || '').toLowerCase() === nome.toLowerCase()
    );

    const record = {
      id: (existingIdx >= 0 ? list[existingIdx].id : null) || String(category.id || `cat-${Date.now()}`),
      nome,
      grupo,
      archived: Boolean(category.archived),
      isCustom: existingIdx >= 0 ? Boolean(list[existingIdx].isCustom) : (category.isCustom !== false),
      updatedAt: new Date().toISOString()
    };

    if (existingIdx >= 0) {
      list[existingIdx] = record;
    } else {
      list.push(record);
    }

    // Se renomeou categoria existente, atualiza referências sem apagar dados
    if (oldName && oldName !== nome) {
      for (const tx of store.transactions || []) {
        if (tx && String(tx.cat || '').trim() === oldName) {
          tx.cat = nome;
        }
      }
      for (const r of store.userRules || []) {
        if (r && String(r.cat || '').trim() === oldName) {
          r.cat = nome;
        }
      }
      for (const o of store.orcamentos || []) {
        if (o && String(o.categoriaId || '').trim() === oldName) {
          o.categoriaId = nome;
        }
      }
      for (const cp of store.contasPagar || []) {
        if (cp && String(cp.categoriaId || '').trim() === oldName) {
          cp.categoriaId = nome;
        }
      }
      if (store.budgets && typeof store.budgets === 'object' && oldName in store.budgets) {
        store.budgets[nome] = store.budgets[oldName];
        delete store.budgets[oldName];
      }
    }

    store.userCategories = list;
    const persistRes = await persistFullUserDataToSupabase(user, store);
    if (!persistRes.ok) {
      return res.status(500).json({ error: 'Falha ao salvar categoria no banco de dados' });
    }

    return res.status(200).json({
      success: true,
      category: record,
      userCategories: store.userCategories
    });
  } catch (err) {
    console.error('[API Categories Error]:', err);
    return res.status(500).json({ error: err.message || 'Erro interno ao salvar categoria' });
  }
}
