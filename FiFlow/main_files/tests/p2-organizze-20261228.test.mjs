// P2 Organizze→FiFlow (28/12/2026, asset 3.36): subcategorias.
// (3.36 porque a 3.35 foi usada pela guarda Sandbox da Malvo, a 3.34 pela correção da corrida entre syncs e a 3.33 pelo Sync Malvo, mergeados na main
// durante a execução da P2 — a tarefa partiu da main em 3.32.)
// Modelo aditivo e retrocompatível: categoria ganha `parentName` opcional
// (o FiFlow referencia categorias POR NOME em transações, regras e
// orçamentos — o vínculo segue o mesmo padrão). Sem pai = categoria raiz,
// exatamente como antes; NENHUMA subcategoria é criada automaticamente.
// Agregações por categoria pai somam as filhas (rollup); a transação
// guarda a subcategoria como sua categoria; orçamentos ficam por
// categoria pai nesta fase.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const tree = require('../assets/js/fiflow-category-tree.js');
const selectors = require('../assets/js/fiflow-selectors.js');
const { upsertRule, applyRulesToTransactions } = await import('../api/_lib/rules-engine.js');
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const data = read('assets/js/fiflow-data.js');
const handler = read('api/_lib/handlers/catalog-categories.js');
const build = read('build-vercel.mjs');

const catalog = [
  { nome: 'Alimentação', grupo: 'variaveis', parentName: null },
  { nome: 'Supermercado', grupo: 'variaveis', parentName: null },
  { nome: 'Padaria', grupo: 'variaveis', parentName: 'Alimentação' },
  { nome: 'Restaurante', grupo: 'variaveis', parentName: 'Alimentação' },
  { nome: 'Salário', grupo: 'receitas', parentName: null },
  { nome: 'Freelance / Renda Extra', grupo: 'receitas', parentName: 'Salário' },
  { nome: 'Outros', grupo: 'variaveis', parentName: null }
];

// ---------- Modelo ----------

test('P2 modelo: categoria sem pai é raiz (comportamento atual intocado)', () => {
  assert.equal(tree.rootNameOf(catalog, 'Supermercado'), 'Supermercado');
  assert.equal(tree.parentOf(catalog, 'Supermercado'), null);
  assert.equal(tree.isSubcategory(catalog, 'Supermercado'), false);
});

test('P2 modelo: subcategoria resolve a raiz e aparece como filha do pai', () => {
  assert.equal(tree.rootNameOf(catalog, 'Padaria'), 'Alimentação');
  assert.equal(tree.rootNameOf(catalog, 'Freelance / Renda Extra'), 'Salário');
  assert.equal(tree.isSubcategory(catalog, 'Padaria'), true);
  assert.deepEqual(tree.childrenOf(catalog, 'Alimentação').map((c) => c.nome), ['Padaria', 'Restaurante']);
});

test('P2 modelo: nome desconhecido resolve para ele mesmo (transação legada)', () => {
  assert.equal(tree.rootNameOf(catalog, 'Categoria Que Não Existe'), 'Categoria Que Não Existe');
  assert.equal(tree.rootNameOf([], 'Outros'), 'Outros');
  assert.equal(tree.parentOf(catalog, 'Inexistente'), null);
});

// ---------- Validação / ciclos ----------

test('P2 validação: vínculo válido passa; sem pai sempre passa', () => {
  assert.equal(tree.validateParent(catalog, { nome: 'Açougue / Hortifruti', grupo: 'variaveis' }, 'Alimentação'), null);
  assert.equal(tree.validateParent(catalog, { nome: 'Qualquer', grupo: 'variaveis' }, null), null);
  assert.equal(tree.validateParent(catalog, { nome: 'Qualquer', grupo: 'variaveis' }, ''), null);
});

test('P2 validação: pai inexistente, arquivado ou subcategoria são recusados', () => {
  assert.match(tree.validateParent(catalog, { nome: 'X', grupo: 'variaveis' }, 'Não Existe'), /não encontrada/);
  assert.match(tree.validateParent(catalog, { nome: 'X', grupo: 'variaveis' }, 'Padaria'), /categoria raiz/);
  const comArquivada = [...catalog, { nome: 'Antiga', grupo: 'variaveis', archived: true, parentName: null }];
  assert.match(tree.validateParent(comArquivada, { nome: 'X', grupo: 'variaveis' }, 'Antiga'), /arquivada/);
});

test('P2 validação: auto-vínculo e direção cruzada são recusados', () => {
  assert.match(tree.validateParent(catalog, { nome: 'Alimentação', grupo: 'variaveis' }, 'Alimentação'), /dela mesma/);
  assert.match(tree.validateParent(catalog, { nome: 'X', grupo: 'variaveis' }, 'Salário'), /mesma direção/);
  assert.match(tree.validateParent(catalog, { nome: 'X', grupo: 'receitas' }, 'Alimentação'), /mesma direção/);
});

test('P2 validação: quem já tem filhas não vira subcategoria (sem 3º nível/ciclo)', () => {
  assert.match(tree.validateParent(catalog, { nome: 'Alimentação', grupo: 'variaveis' }, 'Outros'), /já tem subcategorias/);
});

test('P2 ciclos: vínculo circular no dado bruto é ignorado na leitura, sem travar', () => {
  const ciclico = [
    { nome: 'A', grupo: 'variaveis', parentName: 'B' },
    { nome: 'B', grupo: 'variaveis', parentName: 'A' }
  ];
  assert.equal(tree.parentOf(ciclico, 'A'), null);
  assert.equal(tree.isSubcategory(ciclico, 'A'), false);
  const rolled = tree.rollupEntries(new Map([['A', 10], ['B', 5]]), ciclico);
  assert.equal([...rolled.values()].reduce((s, v) => s + v, 0), 15);
});

// ---------- Rollup ----------

test('P2 rollup: pai soma as filhas e o total geral é preservado', () => {
  const totals = new Map([
    ['Alimentação', 25], ['Padaria', 40], ['Restaurante', 30],
    ['Supermercado', 100], ['Salário', 3000], ['Freelance / Renda Extra', 500]
  ]);
  const rolled = tree.rollupEntries(totals, catalog);
  assert.equal(rolled.get('Alimentação'), 95);
  assert.equal(rolled.get('Salário'), 3500);
  assert.equal(rolled.get('Supermercado'), 100);
  assert.equal(rolled.has('Padaria'), false);
  const sum = (m) => [...m.values()].reduce((s, v) => s + v, 0);
  assert.equal(sum(rolled), sum(totals));
});

test('P2 retrocompat: catálogo sem nenhuma subcategoria deixa os totais idênticos', () => {
  const plano = catalog.map((c) => ({ ...c, parentName: null }));
  const totals = new Map([['Padaria', 40], ['Alimentação', 25]]);
  const rolled = tree.rollupEntries(totals, plano);
  assert.deepEqual([...rolled.entries()].sort(), [...totals.entries()].sort());
});

// ---------- Orçamentos: por categoria pai (rollup) ----------

const refDate = new Date('2026-12-15T12:00:00');
function storeComSub() {
  return {
    accounts: [{ id: 'acc1', name: 'Conta', type: 'checking', saldo: 0 }],
    transactions: [
      { id: 't1', contaId: 'acc1', data: '2026-12-10', valor: -100, cat: 'Supermercado', status: 'efetivado', descricao: 'mercado' },
      { id: 't2', contaId: 'acc1', data: '2026-12-11', valor: -40, cat: 'Padaria', status: 'efetivado', descricao: 'padaria' },
      { id: 't3', contaId: 'acc1', data: '2026-12-12', valor: -25, cat: 'Alimentação', status: 'efetivado', descricao: 'almoço' }
    ],
    userCategories: [{ nome: 'Padaria', grupo: 'variaveis', parentName: 'Alimentação' }],
    orcamentos: [{ id: 'o1', categoriaId: 'Alimentação', mes: 'recorrente', valorLimite: 500 }],
    budgets: {}
  };
}

test('P2 orçamentos: gasto da categoria pai soma a subcategoria', () => {
  const rows = selectors.selectOrcamentosMes(storeComSub(), '2026-12', refDate);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].categoriaId, 'Alimentação');
  assert.equal(rows[0].gasto, 65); // 25 da pai + 40 da Padaria; Supermercado fora
});

test('P2 orçamentos: gasto direto da subcategoria conta só ela', () => {
  const g = selectors.getGastoCategoriaMes(storeComSub(), 'Padaria', '2026-12', refDate);
  assert.equal(g.gasto, 40);
});

test('P2 orçamentos retrocompat: sem parentName, gasto é o de hoje', () => {
  const store = storeComSub();
  store.userCategories = [{ nome: 'Padaria', grupo: 'variaveis' }];
  const rows = selectors.selectOrcamentosMes(store, '2026-12', refDate);
  assert.equal(rows[0].gasto, 25);
});

// ---------- Regras podem apontar para subcategoria ----------

test('P2 regras: regra com destino em subcategoria é aceita e aplicada', () => {
  const store = {
    userCategories: [{ nome: 'Padaria', grupo: 'variaveis', parentName: 'Alimentação' }],
    userRules: [],
    transactions: []
  };
  const { rule } = upsertRule(store, { pattern: 'PADARIA DO BAIRRO', cat: 'Padaria' });
  assert.equal(rule.cat, 'Padaria');
  const txs = [{ id: 'x1', descricao: 'PADARIA DO BAIRRO LTDA', cat: 'Outros', valor: -30 }];
  const stats = applyRulesToTransactions(txs, [rule]);
  assert.equal(stats.affectedCount, 1);
  assert.equal(txs[0].cat, 'Padaria'); // transação guarda a subcategoria como sua categoria
});

// ---------- Fiação no front e no servidor (fonte) ----------

test('P2 front: catálogo carrega parentName e o modal oferece categoria pai', () => {
  assert.ok(data.includes('parentName: uc.parentName'), 'getCatalogCategories lê parentName do store');
  assert.ok(data.includes('parentName: null'), 'categorias padrão nascem raiz');
  assert.ok(data.includes('id="fiflowUserCatParent"'), 'modal tem o seletor de categoria pai');
  assert.ok(data.includes('tree.validateParent('), 'modal valida com a lógica pura compartilhada');
  assert.ok(data.includes('parentName,'), 'salvar envia parentName para a API');
});

test('P2 front: Painel/Eficiência agregam pelo pai e a tela de Categorias mostra a filha sob o pai', () => {
  assert.ok(data.includes('rollupCategoryMap(categoryExpenseMap, store)'), 'rollup nas despesas do Painel');
  assert.ok(data.includes('rollupCategoryMap(categoryIncomeMap, store)'), 'rollup nas receitas do Painel');
  assert.ok(data.includes('rootNameOf(effCatalog'), 'Eficiência agrega pela raiz');
  assert.ok(data.includes('Subcategoria de ${escapeHtml(c.parentName)}'), 'selo discreto de subcategoria no card');
  assert.ok(data.includes('margin-left: 1.25rem'), 'card da subcategoria indentado');
  assert.ok(data.includes('Promova as subcategorias a categoria raiz antes de arquivar'), 'UI bloqueia arquivar pai com filhas ativas');
});

test('P2 servidor: API valida o vínculo, bloqueia arquivar pai com filhas e propaga renomeação', () => {
  assert.ok(handler.includes("from '../../../assets/js/fiflow-category-tree.js'"), 'handler usa a mesma lógica pura do front');
  assert.ok(handler.includes('categoryTree.validateParent('), 'upsert valida o pai');
  assert.ok(handler.includes('categoryTree.childrenOf(buildServerCatalog(store), nome)'), 'arquivar pai com filhas ativas é bloqueado');
  assert.ok(handler.includes('uc.parentName = nome'), 'renomear o pai atualiza o parentName das filhas');
  assert.ok(handler.includes('parentName,'), 'registro salvo carrega parentName');
});

test('P2 build/migração: asset 3.36, módulo injetado e migração aditiva com rollback', () => {
  assert.ok(build.includes("const ASSET_VERSION = '3.36'"), 'asset bump 3.36');
  assert.ok(build.includes('fiflow-category-tree.js'), 'build injeta o módulo antes do fiflow-data.js');
  const mig = read('supabase/migrations/20261228_p2_subcategorias_parent.sql');
  assert.ok(mig.includes('add column if not exists parent_id'), 'migração aditiva parent_id');
  assert.ok(mig.includes('NÃO aplicada em produção'), 'migração documentada como não aplicada (store é a fonte)');
  const rb = read('supabase/migrations/20261228_p2_subcategorias_parent.rollback.sql');
  assert.ok(rb.includes('drop column if exists parent_id'), 'rollback remove a coluna');
  assert.ok(existsSync(new URL('../supabase/migrations/20261228_p2_subcategorias_parent.sql', import.meta.url)));
});

test('P2 seed: nenhuma subcategoria é provisionada automaticamente', () => {
  // O vínculo só nasce de ação explícita do usuário (modal/API com
  // parentName). Defaults do catálogo são raiz e o provisionamento
  // relacional (syncUserCategories) não foi alterado para criar filhas.
  assert.ok(!data.includes("parentName: '"), 'nenhum default com pai fixo no front');
  assert.ok(!handler.includes("parentName: '"), 'nenhum default com pai fixo na API');
});
