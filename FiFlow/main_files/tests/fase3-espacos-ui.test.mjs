import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('navegação original restaurada + Empresa único item novo (Casa+Empresa 24/12 19:01)', () => {
  const sidebar = read('partials/sidebar.html');
  // menu atual exato, na ordem, + Empresa; sem Hoje/Casa/Negócio/Mais
  const labels = [...sidebar.matchAll(/item-text[^>]*>([^<]+)</g)].map((m) => m[1]);
  assert.deepEqual(labels, ['Painel Principal', 'Transações', 'Minha Carteira',
    'Contas a pagar', 'Orçamentos', 'Categorias e regras', 'Open Finance',
    'Configurações', 'Empresa', 'Sair']);
  assert.doesNotMatch(sidebar, /espaco\.html/);
  assert.ok((sidebar.match(/href="empresa\.html"/g) || []).length >= 2);
  // telas existentes continuam acessíveis (links profundos intactos)
  for (const page of ['transaction.html', 'my-wallet.html', 'bills.html', 'budgets.html',
    'categories.html', 'integrations.html', 'settings.html', 'index.html']) {
    assert.ok(sidebar.includes(`href="${page}"`), `link ${page} sumiu da navegação`);
  }
  // barra mobile original: Painel/Transações/Carteira/Contas/Menu
  const navs = sidebar.match(/<nav id="fiflow-mobile-bottom-nav"[\s\S]*?<\/nav>/g) || [];
  assert.equal(navs.length, 2);
  for (const nav of navs) {
    for (const label of ['Painel', 'Transações', 'Carteira', 'Contas', 'Menu']) {
      assert.match(nav, new RegExp('<span>' + label + '<\\/span>'));
    }
    assert.doesNotMatch(nav, /Hoje|Casa|Negócio|Mais|espaco/);
  }
});

test('Painel Principal: resumo Casa × Empresa no topo, ação primeiro, scripts na ordem', () => {
  const index = read('index.html');
  assert.match(index, /id="fiflow-painel-resumo"/);
  assert.match(index, /PAGE_TITLE="Painel Principal"/);
  assert.doesNotMatch(index, /fiflow-detalhes-mes|Detalhes do mês/);
  assert.ok(index.indexOf('id="fiflow-painel-resumo"') < index.indexOf('fiflow-dashboard-grid'));
  const ui = read('assets/js/fiflow-spaces-ui.js');
  assert.match(ui, /Precisa da sua ação agora/);
  assert.match(ui, /Resumo — Casa × Empresa/);
  assert.match(ui, /buildHojeActions/);
  assert.match(ui, /summarizeSpaces/);
  // grava só pela ação do servidor, nunca sobrescreve a store da aba
  assert.match(ui, /action: 'spaces-update'/);
  assert.doesNotMatch(ui, /body: JSON\.stringify\(\{ store/);
  const order = ['fiflow-selectors.js', 'fiflow-spaces.js', 'fiflow-data.js', 'fiflow-spaces-ui.js']
    .map((name) => index.indexOf(`assets/js/${name}`));
  assert.ok(order.every((pos, i) => pos >= 0 && (i === 0 || pos > order[i - 1])),
    `ordem de scripts quebrada: ${order}`);
});

test('módulo Empresa: estado vazio claro, atribuição e ponte; espaco.html compatível', () => {
  const page = read('empresa.html');
  assert.match(page, /id="fiflow-empresa"/);
  assert.match(read('espaco.html'), /empresa\.html/);
  assert.match(read('espaco.html'), /index\.html/);
  assert.match(page, /partials\/sidebar\.html/);
  const ui = read('assets/js/fiflow-spaces-ui.js');
  assert.match(ui, /ainda não tem contas/);
  assert.match(ui, /data-account-space/);
  assert.match(ui, /data-tx-space/);
  assert.match(ui, /data-category-space/);
  assert.match(ui, /create-bridge/);
  assert.match(ui, /mark-bridge/);
  assert.match(ui, /não vira receita da Casa/);
});

test('build: asset version sobe e rotas hash casa/negocio/empresa/hoje existem', () => {
  const build = read('build-vercel.mjs');
  assert.match(build, /ASSET_VERSION = '2\.88'/);
  assert.match(build, /'casa': 'transaction\.html\?mundo=casa'/);
  assert.match(build, /'negocio': 'empresa\.html'/);
  assert.match(build, /'empresa': 'empresa\.html'/);
  assert.match(build, /'hoje': 'index\.html'/);
  // links profundos antigos continuam mapeados
  assert.match(build, /'transacoes': 'transaction\.html'/);
  assert.match(build, /'contas-a-pagar': 'bills\.html'/);
});
