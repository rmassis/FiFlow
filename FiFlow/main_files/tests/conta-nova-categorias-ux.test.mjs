// Regressão UX — tela Categorias em conta nova (2026-12-27).
// Sintoma: conta nova com 62 lançamentos importados via grade vazia e a
// mensagem "Nenhuma categoria encontrada para os filtros selecionados"
// (o usuário não tinha aplicado filtro nenhum: a grade filtra pelo
// período "Mês atual" e recolhe categorias sem movimento), ao lado de
// botões confusos/perigosos ("Prévia do motor", "limpar criados
// manualmente"). Correção: estado vazio honesto com atalho "Ver todos os
// períodos", boas-vindas para conta sem lançamentos e rótulos claros.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const data = readFileSync(new URL('../assets/js/fiflow-data.js', import.meta.url), 'utf8');
const safeUi = readFileSync(new URL('../assets/js/fiflow-safe-operations-ui.js', import.meta.url), 'utf8');
const build = readFileSync(new URL('../build-vercel.mjs', import.meta.url), 'utf8');

test('grade vazia não culpa mais "filtros" que o usuário não aplicou', () => {
  assert.ok(!data.includes('Nenhuma categoria encontrada para os filtros selecionados'));
  assert.ok(data.includes('Nenhuma categoria com movimento em'));
  assert.ok(data.includes('fiflow-cat-show-all-periods'));
  assert.ok(data.includes('Ver todos os períodos'));
});

test('conta sem lançamentos recebe boas-vindas, não erro de filtro', () => {
  assert.ok(data.includes('Bem-vindo ao FiFlow'));
  assert.ok(data.includes('já estão prontas'));
});

test('botão de prévia tem nome compreensível', () => {
  assert.ok(data.includes('Prévia de recategorização'));
  assert.ok(!data.includes('>Prévia do motor<'));
  assert.ok(data.includes('Prévia de recategorização (nada foi aplicado)'));
});

test('operações perigosas têm rótulo explícito e aviso de soft-delete', () => {
  assert.ok(safeUi.includes('Apagar lançamentos manuais — ver prévia'));
  assert.ok(!safeUi.includes('limpar criados manualmente'));
  assert.ok(safeUi.includes('Histórico de lotes e restauração'));
  assert.ok(safeUi.includes('soft-delete restaurável'));
  assert.ok(safeUi.includes('nunca inclui lançamentos vindos do Open Finance'));
  assert.ok(safeUi.includes('Recategorizar específicas — ver prévia'));
});

test('asset versionado para furar cache do front alterado', () => {
  assert.match(build, /ASSET_VERSION = '\d+\.\d+/);
});
