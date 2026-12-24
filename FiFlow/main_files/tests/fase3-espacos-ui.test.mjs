import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('navegação Hoje/Casa/Negócio/Mais no desktop e no mobile, telas atuais em Mais', () => {
  const sidebar = read('partials/sidebar.html');
  // expandido + recolhido + 2 barras mobile
  assert.ok((sidebar.match(/espaco\.html\?espaco=casa/g) || []).length >= 4);
  assert.ok((sidebar.match(/espaco\.html\?espaco=negocio/g) || []).length >= 4);
  assert.match(sidebar, />Hoje<\/span>/);
  assert.match(sidebar, />Casa<\/span>/);
  assert.match(sidebar, />Negócio<\/span>/);
  assert.match(sidebar, />Mais<\/span>/);
  // telas existentes continuam acessíveis (links profundos intactos)
  for (const page of ['transaction.html', 'my-wallet.html', 'bills.html', 'budgets.html',
    'categories.html', 'integrations.html', 'settings.html', 'index.html']) {
    assert.ok(sidebar.includes(`href="${page}"`), `link ${page} sumiu da navegação`);
  }
  // barra mobile tem exatamente os 4 lugares
  const navs = sidebar.match(/<nav id="fiflow-mobile-bottom-nav"[\s\S]*?<\/nav>/g) || [];
  assert.equal(navs.length, 2);
  for (const nav of navs) {
    assert.match(nav, /<span>Hoje<\/span>/);
    assert.match(nav, /<span>Casa<\/span>/);
    assert.match(nav, /<span>Negócio<\/span>/);
    assert.match(nav, /<span>Mais<\/span>/);
    assert.doesNotMatch(nav, /Transações|Carteira/);
  }
});

test('Hoje no topo do index: ação primeiro + Casa × Negócio, scripts na ordem', () => {
  const index = read('index.html');
  assert.match(index, /id="fiflow-hoje"/);
  assert.ok(index.indexOf('id="fiflow-hoje"') < index.indexOf('fiflow-dashboard-grid'));
  const ui = read('assets/js/fiflow-spaces-ui.js');
  assert.match(ui, /Precisa da sua ação agora/);
  assert.match(ui, /Cenário geral — Casa × Negócio/);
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

test('página do espaço: estado vazio claro, atribuição e ponte', () => {
  const page = read('espaco.html');
  assert.match(page, /id="fiflow-espaco"/);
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

test('build: asset version sobe e rotas hash casa/negocio/hoje existem', () => {
  const build = read('build-vercel.mjs');
  assert.match(build, /ASSET_VERSION = '2\.85'/);
  assert.match(build, /'casa': 'espaco\.html\?espaco=casa'/);
  assert.match(build, /'negocio': 'espaco\.html\?espaco=negocio'/);
  assert.match(build, /'hoje': 'index\.html'/);
  // links profundos antigos continuam mapeados
  assert.match(build, /'transacoes': 'transaction\.html'/);
  assert.match(build, /'contas-a-pagar': 'bills\.html'/);
});
