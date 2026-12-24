// Slice A da auditoria visual (24/12/2026): Hoje sem painel duplicado,
// Radar humanizado e separado, Espaço com privacidade e linguagem própria.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('Hoje: painel antigo recolhido em Detalhes do mês, fechado, IDs intactos', () => {
  const index = read('index.html');
  assert.match(index, /<details id="fiflow-detalhes-mes"[^>]*>/);
  assert.doesNotMatch(index, /<details id="fiflow-detalhes-mes"[^>]*\bopen\b/);
  assert.match(index, /Detalhes do mês/);
  // ordem de leitura: Hoje -> Radar (acessível, fora do details) -> painel
  const hoje = index.indexOf('id="fiflow-hoje"');
  const radar = index.indexOf('id="fiflow-proactive-radar"');
  const detalhes = index.indexOf('id="fiflow-detalhes-mes"');
  const grid = index.indexOf('fiflow-dashboard-grid');
  assert.ok(hoje >= 0 && hoje < radar && radar < detalhes && detalhes < grid,
    `ordem quebrada: ${hoje},${radar},${detalhes},${grid}`);
  assert.equal((index.match(/id="fiflow-proactive-radar"/g) || []).length, 1);
  // nenhum ID que o JS hidrata foi removido ao recolher
  for (const id of ['totalEarn', 'totalSpending', 'totalGoal', 'fiflow-ai-savings-vault',
    'fiflowCashflowChartContainer', 'fiflowEfficiencyContainer', 'fiflow-ai-chat-card',
    'fiflow-ai-messages', 'fiflow-ai-form', 'fiflow-active-filters-bar']) {
    assert.ok(index.includes(`id="${id}"`), `id ${id} sumiu`);
  }
  assert.match(index, /Guardado por você:/);
  assert.doesNotMatch(index, /Cofre FiFlow IA/);
});

test('Hoje: ação com botão direto e esforço, acento ícone+nome, O que vem aí', () => {
  const ui = read('assets/js/fiflow-spaces-ui.js');
  assert.match(ui, /Identificar agora/);
  assert.match(ui, /dá para fazer aos poucos/);
  assert.match(ui, /fiflow-space-badge--/);
  assert.match(ui, /fiflow-space-card--/);
  assert.match(ui, /O que vem aí/);
  // gráficos dentro do details recalculam ao abrir
  assert.match(ui, /fiflow-detalhes-mes/);
  assert.match(ui, /fiflow:layout-changed/);
});

test('Radar: precisa de você separado de organização, sem culpa nem medo', () => {
  const insights = read('assets/js/fiflow-insights.js');
  assert.match(insights, /Duas cobranças iguais — foi você mesmo\?/);
  assert.doesNotMatch(insights, /Cobrança Duplicada/);
  assert.doesNotMatch(insights, /Alerta Crítico|estourou o teto|Risco de Fluxo de Caixa/);
  assert.match(insights, /Precisa de você/);
  assert.match(insights, /Para organizar quando quiser/);
  assert.match(insights, /para organizar sem pressa/);
  assert.match(insights, /Nada precisa de você agora/);
  assert.match(insights, /Você já resolveu/);
  // dinheiro parado é organização, não urgência
  assert.match(insights, /'idle_balance'\]\.includes\(ins\.type\) \? 'organization'/);
  // fato + valor + data no banner prioritário (mensagem completa)
  assert.match(insights, /Comece por aqui:/);
  assert.match(insights, /escapeHtml\(priority\.message\)/);
});

test('Espaço: linguagem Casa × Negócio e privacidade do outro espaço', () => {
  const ui = read('assets/js/fiflow-spaces-ui.js');
  assert.match(ui, /entrou: 'Entrou', saiu: 'Saiu', sobrou: 'Sobrou no mês'/);
  assert.match(ui, /entrou: 'Recebeu', saiu: 'Gastou', sobrou: 'Sobrou do negócio'/);
  assert.match(ui, /valor do outro espaço — oculto aqui/);
  assert.match(ui, /só vê os valores de/);
  // ocultar valores lembrado por espaço
  assert.match(ui, /fiflow_hide_values_/);
  assert.match(ui, /id="fiflow-toggle-values"|fiflow-toggle-values/);
  assert.match(ui, /Ocultar valores/);
  assert.match(ui, /aria-pressed/);
});

test('Espaço: recentes só passado/presente, orçamentos atenção + zerados recolhidos', () => {
  const ui = read('assets/js/fiflow-spaces-ui.js');
  assert.match(ui, /String\(tx\.data \|\| ''\) <= model\.today\.iso/);
  assert.match(ui, /Pedem sua atenção agora/);
  assert.match(ui, /Orçamentos zerados \(/);
  assert.match(ui, /role="progressbar"/);
  assert.match(ui, /faltam .* para .* dias|faltam '/);
  assert.match(ui, /limite que você definiu/);
});

test('Espaço: estado vazio do Negócio com CTA único e ponte com prévia', () => {
  const ui = read('assets/js/fiflow-spaces-ui.js');
  assert.match(ui, /Atribuir uma conta ao Negócio/);
  assert.match(ui, /href="#fiflow-contas-espaco"/);
  assert.match(ui, /fiflow-bridge-preview/);
  assert.match(ui, /Prévia: Casa \+/);
  assert.match(ui, /total geral não muda/);
  assert.match(ui, /Sobrou após a ponte aqui:/);
});

test('Design tokens, contraste secundário, foco visível e acentos no Tailwind', () => {
  const css = read('assets/css/style.css');
  for (const token of ['--fiflow-text-secondary: #475569', '--fiflow-casa: #B7FFD1',
    '--fiflow-negocio: #F59E0B', '--fiflow-radius-card: 20px']) {
    assert.ok(css.includes(token), `token ${token} ausente`);
  }
  assert.match(css, /:focus-visible/);
  assert.match(css, /\.fiflow-space-card--casa/);
  assert.match(css, /\.fiflow-space-card--negocio/);
  assert.match(css, /prefers-reduced-motion/);
  const tw = read('tailwind.config.js');
  assert.match(tw, /casa: \{ DEFAULT: "#B7FFD1"/);
  assert.match(tw, /negocio: \{ DEFAULT: "#F59E0B"/);
  assert.match(tw, /basicWhite: "#FFFFFF"/);
  assert.equal((tw.match(/basicInterface:/g) || []).length, 1);
  assert.equal((tw.match(/220:/g) || []).length, 1);
});

test('build: ASSET_VERSION 2.87', () => {
  assert.match(read('build-vercel.mjs'), /ASSET_VERSION = '2\.87'/);
});
