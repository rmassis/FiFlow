// Fase 1, itens 4 e 5: ordenação por Valor em Transações (conjunto filtrado
// inteiro), selo de contagem sem percentual incorreto e busca de regra por
// trecho sem acento (47659919, rp3, termos acentuados).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const S = require('../assets/js/fiflow-selectors.js');

function row(id, amount, dateStr = '2026-12-01') {
  return { rowType: 'single', tx: { id, signedDisplayAmount: amount, dateStr } };
}

test('ordenação por valor desc/asc cobre o conjunto inteiro, sem mutar a entrada', () => {
  const rows = [row('a', -50), row('b', 8000), row('c', -7000), row('d', 15.6), row('e', -50, '2026-12-20')];
  const desc = S.sortTransactionRowsByAmount(rows, 'desc').map((r) => r.tx.id);
  const asc = S.sortTransactionRowsByAmount(rows, 'asc').map((r) => r.tx.id);
  assert.deepEqual(desc, ['b', 'd', 'e', 'a', 'c']); // empate -50: data mais recente primeiro
  assert.deepEqual(asc, ['c', 'e', 'a', 'd', 'b']);
  assert.deepEqual(rows.map((r) => r.tx.id), ['a', 'b', 'c', 'd', 'e']); // entrada intacta
  assert.deepEqual(S.sortTransactionRowsByAmount(rows, null).map((r) => r.tx.id), ['a', 'b', 'c', 'd', 'e']);
});

test('grupo de parcelas ordena pelo valor da parcela exibido', () => {
  const group = { rowType: 'installment_group', group: { valorParcela: 900 }, representative: { signedDisplayAmount: -900, dateStr: '2026-12-15' } };
  const rows = [row('x', -100), group, row('y', 2000)];
  assert.deepEqual(S.sortTransactionRowsByAmount(rows, 'asc').map((r) => r.tx?.id || 'grupo'), ['grupo', 'x', 'y']);
  assert.deepEqual(S.sortTransactionRowsByAmount(rows, 'desc').map((r) => r.tx?.id || 'grupo'), ['y', 'x', 'grupo']);
});

test('selo de contagem nunca é percentual solto: sempre "filtrados de total"', () => {
  assert.equal(S.txCountBadgeLabel(37, 1781), '37 de 1.781'); // busca filtrada: nada de 100%
  assert.equal(S.txCountBadgeLabel(1712, 1781), '1.712 de 1.781'); // efetivados de total
  assert.equal(S.txCountBadgeLabel(1781, 1781), '1.781 de 1.781');
  assert.equal(S.txCountBadgeLabel(0, 1781), '0 itens');
  assert.ok(!S.txCountBadgeLabel(37, 1781).includes('%'));
});

test('busca de regra por trecho encontra 47659919, rp3 e termos acentuados', () => {
  const antonia = { pattern: '47.659.919 Antonia', cat: 'Restaurante' };
  assert.equal(S.ruleMatchesSearch(antonia, '47659919'), true);
  assert.equal(S.ruleMatchesSearch(antonia, 'antonia'), true);
  assert.equal(S.ruleMatchesSearch(antonia, 'ANTÔNIA'), true);
  assert.equal(S.ruleMatchesSearch({ pattern: 'RP 3 DISTRIBUIDORA', cat: 'Atacado' }, 'rp3'), true);
  assert.equal(S.ruleMatchesSearch({ pattern: 'R.P.3 DISTRIBUIDORA', cat: 'Atacado' }, 'rp3'), true);
  assert.equal(S.ruleMatchesSearch({ pattern: 'Padaria do Zé', cat: 'Alimentação' }, 'alimentacao'), true);
  assert.equal(S.ruleMatchesSearch({ pattern: 'Padaria do Zé', cat: 'Alimentação' }, 'pão'), false);
  assert.equal(S.ruleMatchesSearch({ pattern: 'NETFLIX', cat: 'Assinaturas Digitais' }, 'net assinaturas'), true);
  assert.equal(S.ruleMatchesSearch({ pattern: 'NETFLIX', cat: 'Assinaturas Digitais' }, ''), true);
  assert.equal(S.ruleMatchesSearch({ pattern: 'UBER', cat: 'Transporte' }, 'uber', 'Conta Santander'), true);
  assert.equal(S.ruleMatchesSearch({ pattern: 'UBER', cat: 'Transporte' }, 'santander', 'Conta Santander'), true);
  // Consulta digitada com a pontuação do padrão também encontra.
  assert.equal(S.ruleMatchesSearch(antonia, '47.659.919'), true);
  assert.equal(S.ruleMatchesSearch({ pattern: 'R.P.3 DISTRIBUIDORA', cat: 'Atacado' }, 'rp.3'), true);
});

test('foldSearchText é a dobra canônica: sem acento/caixa, espaços e pontuação colapsados', () => {
  assert.equal(S.foldSearchText('TRANSFERÊNCIA  ENVIADA'), 'transferencia enviada');
  assert.equal(S.foldSearchText('Mesada / Transferência Familiar'), 'mesada transferencia familiar');
  assert.equal(S.foldSearchText('  47.659.919 Antonia '), '47 659 919 antonia');
  assert.equal(S.foldSearchText('R.P.3'), 'r p 3');
  assert.equal(S.foldSearchText('Alimentação'), 'alimentacao');
  assert.equal(S.foldSearchText(null), '');
  assert.equal(S.foldSearchText(undefined), '');
});
