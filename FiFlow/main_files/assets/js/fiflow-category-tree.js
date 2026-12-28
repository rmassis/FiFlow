// assets/js/fiflow-category-tree.js — Subcategorias (P2 Organizze→FiFlow,
// 28/12/2026).
//
// Fonte ÚNICA e pura da hierarquia de categorias do FiFlow. Compartilhada por:
//   - browser: window.FiFlowCategoryTree (fiflow-data.js: catálogo, tela de
//     Categorias, agregações do Painel e orçamentos);
//   - Node/CommonJS: testes unitários (require);
//   - backend ESM: api/_lib/handlers/catalog-categories.js importa a MESMA
//     validação usada na tela (sem segunda lógica divergente).
//
// Modelo (retrocompatível, aditivo):
//   - O FiFlow referencia categorias POR NOME em todo o sistema (transações
//     usam tx.cat = nome; regras usam rule.cat = nome; orçamentos usam
//     categoriaId = nome). Por isso o vínculo é `parentName` (nome da
//     categoria pai), e não um id novo: segue o padrão real do modelo.
//   - Categoria SEM parentName = categoria raiz, exatamente como hoje.
//     Nenhuma categoria existente muda; nenhuma subcategoria é criada
//     automaticamente (só a capacidade).
//   - Subcategoria = categoria com parentName apontando para uma categoria
//     RAIZ da MESMA direção (receitas × despesas × neutras). Profundidade
//     máxima: 2 níveis (raiz → subcategoria). Ciclos são impossíveis por
//     construção e ainda assim defendidos na leitura (sanitize).
//   - A transação guarda a SUBCATEGORIA como sua categoria (tx.cat = nome
//     da subcategoria). Agregações por categoria PAI somam as filhas
//     (rollup via rootNameOf/rollupEntries); o detalhe continua mostrando
//     o nome da subcategoria.
//   - Orçamentos seguem por categoria PAI nesta fase: o gasto do orçamento
//     da raiz soma os lançamentos das subcategorias (rollup em
//     fiflow-selectors.getGastoCategoriaMes).
//
// Sem DOM, sem rede, sem estado.
(function (global) {
  'use strict';

  function foldName(value) {
    return String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Direção da categoria a partir do grupo do catálogo:
  // receitas | despesas (fixas/variaveis/lazer) | neutras.
  function directionOfGrupo(grupo) {
    if (grupo === 'receitas') return 'receitas';
    if (grupo === 'neutras') return 'neutras';
    return 'despesas';
  }

  function directionOfCategory(cat) {
    return directionOfGrupo(cat && cat.grupo);
  }

  function findCategory(catalog, name) {
    const key = foldName(name);
    if (!key) return null;
    for (const c of Array.isArray(catalog) ? catalog : []) {
      if (c && foldName(c.nome) === key) return c;
    }
    return null;
  }

  // Pai VÁLIDO de uma categoria do catálogo (ou null). Leitura defensiva:
  // parentName que aponta para categoria inexistente, para ela mesma ou
  // que fecha um ciclo é ignorado — a categoria se comporta como raiz,
  // nunca quebra agregação nem tela.
  function parentOf(catalog, name) {
    const start = findCategory(catalog, name);
    if (!start || !start.parentName) return null;
    const visited = new Set([foldName(start.nome)]);
    let current = start;
    let parent = null;
    while (current && current.parentName) {
      const p = findCategory(catalog, current.parentName);
      if (!p) return null;
      if (visited.has(foldName(p.nome))) return null; // ciclo: ignora o vínculo
      visited.add(foldName(p.nome));
      if (!parent) parent = p;
      current = p;
    }
    return parent;
  }

  // Nome da categoria RAIZ de um nome qualquer (rollup). Nome desconhecido
  // ou sem pai devolve ele mesmo — transação sem subcategoria fica
  // exatamente como hoje.
  function rootNameOf(catalog, name) {
    const cat = findCategory(catalog, name);
    if (!cat) return String(name || '').trim();
    const visited = new Set([foldName(cat.nome)]);
    let current = cat;
    while (current && current.parentName) {
      const p = findCategory(catalog, current.parentName);
      if (!p || visited.has(foldName(p.nome))) break;
      visited.add(foldName(p.nome));
      current = p;
    }
    return current.nome;
  }

  function isSubcategory(catalog, name) {
    return Boolean(parentOf(catalog, name));
  }

  // Filhas DIRETAS de uma categoria (por parentName válido).
  function childrenOf(catalog, parentName, options = {}) {
    const key = foldName(parentName);
    if (!key) return [];
    return (Array.isArray(catalog) ? catalog : []).filter((c) => {
      if (!c || !c.parentName) return false;
      if (options.includeArchived !== true && c.archived) return false;
      const p = parentOf(catalog, c.nome);
      return p && foldName(p.nome) === key;
    });
  }

  function hasChildren(catalog, name, options = {}) {
    return childrenOf(catalog, name, options).length > 0;
  }

  // Validação de vínculo usada na tela E no servidor. Retorna null quando
  // válido, ou a mensagem de erro em pt-BR.
  // candidate: { nome, grupo } da categoria sendo criada/editada.
  function validateParent(catalog, candidate, parentName) {
    const parent = String(parentName || '').trim();
    if (!parent) return null; // sem pai = categoria raiz (comportamento atual)
    const list = Array.isArray(catalog) ? catalog : [];
    const nome = String((candidate && candidate.nome) || '').trim();
    if (foldName(parent) === foldName(nome)) {
      return 'Uma categoria não pode ser subcategoria dela mesma.';
    }
    const parentCat = findCategory(list, parent);
    if (!parentCat) {
      return 'Categoria pai não encontrada.';
    }
    if (parentCat.archived) {
      return 'A categoria pai está arquivada e não pode receber subcategorias.';
    }
    if (parentOf(list, parentCat.nome)) {
      return 'A categoria pai precisa ser uma categoria raiz (sem categoria pai).';
    }
    const candidateDir = directionOfGrupo(candidate && candidate.grupo);
    if (directionOfCategory(parentCat) !== candidateDir) {
      return 'A categoria pai precisa ser da mesma direção (receita ou despesa) da subcategoria.';
    }
    // Quem já tem filhas não vira subcategoria: manteria 3 níveis e
    // criaria caminho para ciclo. As filhas precisam ser promovidas a
    // raiz (ou reatribuídas) antes.
    if (nome && hasChildren(list, nome, { includeArchived: true })) {
      return 'Esta categoria já tem subcategorias. Promova as subcategorias a categoria raiz antes de torná-la subcategoria de outra.';
    }
    return null;
  }

  // Soma entradas [nome, valor] na categoria pai (rollup): a filha some da
  // lista agregada e o valor dela entra no pai. Usado nas agregações do
  // Painel (categoriesSorted/incomeCategoriesSorted), cujos consumidores
  // SOMAM a lista — manter pai+filha duplicaria o total.
  function rollupEntries(entries, catalog) {
    const out = new Map();
    for (const [name, value] of entries || []) {
      const root = rootNameOf(catalog, name);
      out.set(root, (out.get(root) || 0) + (Number(value) || 0));
    }
    return out;
  }

  const api = {
    foldName,
    directionOfGrupo,
    directionOfCategory,
    findCategory,
    parentOf,
    rootNameOf,
    isSubcategory,
    childrenOf,
    hasChildren,
    validateParent,
    rollupEntries
  };
  global.FiFlowCategoryTree = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
