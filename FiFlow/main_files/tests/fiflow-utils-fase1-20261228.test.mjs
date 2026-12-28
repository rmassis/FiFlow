// tests/fiflow-utils-fase1-20261228.test.mjs
// Fase 1 do fatiamento: utilitários puros vivem em fiflow-utils.js, o
// fiflow-data.js usa aliases com os mesmos nomes e o build carrega o
// módulo antes. Comportamento das funções é o de antes da extração.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dataSrc = readFileSync(new URL('../assets/js/fiflow-data.js', import.meta.url), 'utf8');
const buildSrc = readFileSync(new URL('../build-vercel.mjs', import.meta.url), 'utf8');

// Carrega o módulo como o navegador faria (window = globalThis aqui).
await import('../assets/js/fiflow-utils.js');
const U = globalThis.FiFlowUtils;

test('módulo expõe os 6 utilitários', () => {
  for (const name of ['formatCount', 'formatPercent', 'formatDateBR', 'escapeHtml', 'extractMerchantFingerprint', 'areDuplicateDescriptions']) {
    assert.equal(typeof U[name], 'function', name);
  }
});

test('comportamento idêntico ao original', () => {
  assert.equal(U.formatCount(1712), '1.712');
  assert.equal(U.formatPercent(9.06), '9,1%');
  assert.equal(U.formatDateBR('2026-12-27'), '27/12/2026');
  assert.equal(U.formatDateBR(''), '--/--/----');
  assert.equal(U.escapeHtml('<a href="x">&\''), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;');
  const f = U.extractMerchantFingerprint('COMPRA CARTAO DEB PADARIA DO BAIRRO PARCELA 2 DE 5');
  assert.equal(f.parcela, 'PARC_2_5');
  assert.ok(f.collapsed.includes('PADARIA'));
  assert.equal(U.areDuplicateDescriptions('UBER TRIP SAO PAULO', 'UBER TRIP SAO PAULO'), true);
  assert.equal(U.areDuplicateDescriptions('', 'x'), false);
});

test('fiflow-data.js não redefine os utilitários e usa aliases', () => {
  assert.ok(!/function formatCount\(/.test(dataSrc));
  assert.ok(!/function escapeHtml\(/.test(dataSrc));
  assert.ok(!/function extractMerchantFingerprint\(/.test(dataSrc));
  assert.match(dataSrc, /const formatCount = global\.FiFlowUtils\?\.formatCount/);
  assert.match(dataSrc, /const areDuplicateDescriptions = global\.FiFlowUtils\?\.areDuplicateDescriptions/);
});

test('build injeta fiflow-utils.js antes do fiflow-data.js', () => {
  assert.match(buildSrc, /fiflow-utils\.js\?v=\$\{ASSET_VERSION\}/);
  const utilsIdx = buildSrc.indexOf('fiflow-utils.js');
  const plansIdx = buildSrc.indexOf('fiflow-plans.js');
  assert.ok(utilsIdx > -1 && plansIdx > utilsIdx, 'bloco do utils precede o do plans (ambos antes do data)');
});
