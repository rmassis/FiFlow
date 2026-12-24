// Casa + Empresa (aprovado 24/12/2026 19:01): menu original exato +
// Empresa único item novo; Painel Principal com resumo no topo e painel
// atual visível; URLs Hoje/Casa/Negócio/Mais compatíveis sem 404.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('menu exato + Empresa; sem Hoje/Casa/Negócio/Mais na navegação', () => {
  const sidebar = read('partials/sidebar.html');
  const labels = [...sidebar.matchAll(/item-text[^>]*>([^<]+)</g)].map((m) => m[1]);
  assert.deepEqual(labels, ['Painel Principal', 'Transações', 'Minha Carteira',
    'Contas a pagar', 'Orçamentos', 'Categorias e regras', 'Open Finance',
    'Configurações', 'Empresa', 'Sair']);
  assert.doesNotMatch(sidebar, /espaco\.html|NAV_CASA|NAV_NEGOCIO/);
  assert.match(sidebar, /\{\{NAV_EMPRESA_ACTIVE\}\}/);
});

test('Painel: resumo Casa × Empresa no topo, ação primeiro, painel atual abaixo', () => {
  const index = read('index.html');
  assert.ok(index.indexOf('id="fiflow-painel-resumo"') < index.indexOf('fiflow-dashboard-grid'));
  assert.doesNotMatch(index, /<details id="fiflow-detalhes-mes"/);
  const ui = read('assets/js/fiflow-spaces-ui.js');
  assert.match(ui, /Precisa da sua ação agora/);
  assert.match(ui, /Resumo — Casa × Empresa/);
  assert.match(ui, /empresa\.html/);
  assert.match(ui, /transaction\.html\?mundo=casa/);
});

test('compatibilidade: espaco.html, hashes e redirects legados sem 404', () => {
  const espaco = read('espaco.html');
  assert.match(espaco, /empresa\.html/);
  assert.match(espaco, /index\.html/);
  assert.ok(fs.existsSync(path.join(root, 'empresa.html')));
  const build = read('build-vercel.mjs');
  assert.match(build, /'hoje': 'index\.html'/);
  assert.match(build, /'negocio': 'empresa\.html'/);
  assert.match(build, /'empresa': 'empresa\.html'/);
  const vercel = JSON.parse(read('vercel.json'));
  const redirects = Object.fromEntries(vercel.redirects.map((r) => [r.source, r.destination]));
  assert.equal(redirects['/negocio.html'], '/empresa.html');
  assert.equal(redirects['/casa.html'], '/index.html');
  assert.equal(redirects['/hoje.html'], '/index.html');
  assert.equal(redirects['/mais.html'], '/index.html');
});
