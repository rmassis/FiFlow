// api/categories.js
// Criação, edição (com atualização de grupo) e arquivamento de categorias do usuário

import { getAuthenticatedUser, getUserStore } from '..//supabase.js';
import { persistFullUserDataToSupabase } from '..//db-persistence.js';
import { CATEGORY_TAXONOMY } from '..//categorizer.js';
import categoryTree from '../../../assets/js/fiflow-category-tree.js';

const VALID_GROUPS = new Set(['fixas', 'variaveis', 'lazer', 'receitas']);

// P2 subcategorias (28/12/2026): espelho mínimo do catálogo da tela para
// validar o vínculo pai↔filha no servidor com a MESMA lógica pura do
// front (assets/js/fiflow-category-tree.js). Categorias são referenciadas
// por nome em todo o FiFlow, então o vínculo é `parentName`.
// NEUTRAL_NAMES espelha NEUTRAL_CATEGORIES de fiflow-data.js.
const NEUTRAL_NAMES = new Set(['Pagamento de Fatura', 'Transferência Enviada', 'Transferência Recebida', 'Transferência']);

function buildServerCatalog(store) {
  const catalog = [];
  const byKey = new Map();
  for (const grp of CATEGORY_TAXONOMY || []) {
    for (const item of grp.items || []) {
      const entry = {
        nome: item,
        grupo: NEUTRAL_NAMES.has(item) ? 'neutras' : (grp.group === 'Receitas' ? 'receitas' : 'variaveis'),
        archived: false,
        parentName: null
      };
      catalog.push(entry);
      byKey.set(item.toLowerCase(), entry);
    }
  }
  for (const uc of Array.isArray(store?.userCategories) ? store.userCategories : []) {
    if (!uc || !uc.nome) continue;
    const key = String(uc.nome).trim().toLowerCase();
    const prev = byKey.get(key);
    const entry = {
      nome: String(uc.nome).trim(),
      grupo: ['fixas', 'variaveis', 'lazer', 'receitas', 'neutras'].includes(uc.grupo) ? uc.grupo : (prev?.grupo || 'variaveis'),
      archived: Boolean(uc.archived),
      parentName: uc.parentName ? String(uc.parentName).trim() : null
    };
    if (prev) catalog[catalog.indexOf(prev)] = entry;
    else catalog.push(entry);
    byKey.set(key, entry);
  }
  return catalog;
}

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
      // P2: decisão de segurança — arquivar um PAI com subcategorias
      // ATIVAS é BLOQUEADO (não promove filhas em silêncio): o usuário
      // promove cada filha a categoria raiz antes, de forma explícita.
      if (archived) {
        const activeKids = categoryTree.childrenOf(buildServerCatalog(store), nome);
        if (activeKids.length > 0) {
          return res.status(400).json({
            error: `"${nome}" tem subcategoria(s) ativa(s): ${activeKids.map((k) => k.nome).join(', ')}. Promova as subcategorias a categoria raiz antes de arquivar.`
          });
        }
      }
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

    // P2 subcategorias: parentName opcional. Quem não envia o campo
    // (chamadores antigos) mantém o vínculo já salvo; null explícito
    // promove a categoria a raiz.
    const parentName = category.parentName !== undefined
      ? (category.parentName ? String(category.parentName).trim() || null : null)
      : (existingIdx >= 0 && list[existingIdx].parentName ? String(list[existingIdx].parentName).trim() : null);
    if (parentName) {
      const parentError = categoryTree.validateParent(
        buildServerCatalog(store),
        { nome, grupo },
        parentName
      );
      if (parentError) {
        return res.status(400).json({ error: parentError });
      }
    }
    // Quem tem subcategorias não muda de direção: as filhas ficariam
    // apontando para um pai de outra direção.
    if (existingIdx >= 0) {
      const catalogNow = buildServerCatalog(store);
      const existingEntry = categoryTree.findCategory(catalogNow, list[existingIdx].nome);
      if (existingEntry
        && categoryTree.hasChildren(catalogNow, existingEntry.nome, { includeArchived: true })
        && categoryTree.directionOfGrupo(grupo) !== categoryTree.directionOfCategory(existingEntry)) {
        return res.status(400).json({ error: 'Categoria com subcategorias não pode mudar de direção (receita/despesa). Promova as subcategorias a categoria raiz antes.' });
      }
    }

    const record = {
      id: (existingIdx >= 0 ? list[existingIdx].id : null) || String(category.id || `cat-${Date.now()}`),
      nome,
      grupo,
      parentName,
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
      // P2: subcategorias da categoria renomeada acompanham o novo nome
      // do pai (o vínculo é por nome).
      for (const uc of list) {
        if (uc && uc.parentName && String(uc.parentName).trim() === oldName) {
          uc.parentName = nome;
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
