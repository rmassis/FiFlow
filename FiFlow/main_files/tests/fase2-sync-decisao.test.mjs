import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizePluggyTransaction, deduplicateTransactions } from '../api/_lib/categorizer.js';

const syncSrc = readFileSync(new URL('../api/_lib/openfinance-sync.js', import.meta.url), 'utf8');
const aiSrc = readFileSync(new URL('../api/_lib/ai-tools.js', import.meta.url), 'utf8');

test('regra na importação grava ruleAppliedId e chave limpa', () => {
  const tx = normalizePluggyTransaction(
    { id: '1', description: 'COMPRA CARTAO DEB MC 02/11 47659919Antonia', amount: -66, date: '2026-11-02', type: 'DEBIT' },
    { id: 'acc1', type: 'checking' },
    [{ id: 'rule-antonia', pattern: '47659919Antonia', cat: 'Restaurante', priority: 1 }]
  );
  assert.equal(tx.cat, 'Restaurante');
  assert.equal(tx.categorySource, 'rule');
  assert.equal(tx.ruleAppliedId, 'rule-antonia');
  assert.equal(tx.merchantKey, 'ANTONIA');
  assert.equal(tx.needsIdentification, false);
});

test('pessoa física importada fica para identificação, sem chute', () => {
  const tx = normalizePluggyTransaction(
    { id: '2', description: 'MP.FELIPECASTRO', amount: -800, date: '2026-11-03', type: 'DEBIT' },
    { id: 'acc1', type: 'checking' },
    []
  );
  assert.equal(tx.cat, 'Outros');
  assert.equal(tx.categorySource, 'identification');
  assert.equal(tx.needsIdentification, true);
  assert.equal(tx.merchantKey, 'FELIPECASTRO');
});

test('dedupe herda decisão manual completa', () => {
  const { deduplicated, removedCount } = deduplicateTransactions([
    { id: 'a', accountId: 'acc1', date: '2026-11-02', amount: -66, description: '47659919Antonia compra', openFinance: true, cat: 'Outros', categorySource: 'identification' },
    { id: 'b', accountId: 'acc1', date: '2026-11-02', amount: -66, description: '47659919Antonia', cat: 'Restaurante', userEditedCat: true, categorySource: 'manual', categoryLayer: 'manual', categoryConfidence: 1, categoryJustification: 'manual', merchantKey: 'ANTONIA' }
  ]);
  assert.equal(removedCount, 1);
  assert.equal(deduplicated[0].cat, 'Restaurante');
  assert.equal(deduplicated[0].categorySource, 'manual');
  assert.equal(deduplicated[0].needsIdentification, false);
});

test('sync atualiza categoria e decisão juntas e preserva manual/estrutural', () => {
  assert.match(syncSrc, /preserveStructural = Boolean\(existingTx\.structuralNature\)/);
  assert.match(syncSrc, /categorySource: preserveCat/);
  assert.match(syncSrc, /categoryConfidence: preserveCat/);
  assert.match(syncSrc, /needsIdentification: preserveCat \? false/);
  assert.match(syncSrc, /ruleAppliedId: preserveCat/);
});

test('Bebidas fora do macrogrupo Lazer também no Copiloto', () => {
  const lazer = aiSrc.slice(aiSrc.indexOf('const EXPENSE_GROUP_LAZER'), aiSrc.indexOf('const CATEGORY_SYNONYMS'));
  assert.doesNotMatch(lazer, /'Bebidas'|'Restaurante'|'Fast Food'|'Café \/ Lanchonete'/);
});
