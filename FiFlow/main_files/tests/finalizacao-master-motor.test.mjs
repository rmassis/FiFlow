import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

import {
  buildLocalSimilarityCorpus,
  buildLocalSimilaritySuggestions,
  buildMerchantResidue,
  evaluateLunaGoldenResidue
} from '../api/_lib/ai-categorization.js';
import { reconcileTransactions } from '../api/_lib/reconciliation-engine.js';

const require = createRequire(import.meta.url);
const engine = require('../assets/js/fiflow-categorization-engine.js');
const safeOps = require('../assets/js/fiflow-safe-operations.js');

test('CACAU SHOW é Alimentação/Café e não Cinema por causa da palavra SHOW', () => {
  const result = engine.classifyTransaction({
    description: 'CACAU SHOW LOJA 123', amount: -25.9, accountType: 'checking'
  }, { transactions: [], rules: [], accounts: [] });
  assert.equal(result.category, 'Café / Lanchonete');
  assert.equal(result.source, 'dictionary');
});

test('fonte ml é sugestão sombra e nunca entra no lote aplicável', () => {
  const store = labeledStore();
  const residue = buildMerchantResidue(store);
  const suggestions = buildLocalSimilaritySuggestions(store, residue.aiCandidates);
  const preview = safeOps.buildRecategorizationPreview(store, { aiSuggestionsByMerchantKey: suggestions });
  assert.equal(preview.apply.count, 0);
  assert.equal(preview.suggestions.count, 1);
  assert.equal(preview.suggestions.items[0].source, 'ml');
  assert.equal(preview.suggestions.items[0].gate, 'shadow_suggestion_only');
});

function labeledStore() {
  return {
    userId: 'u1',
    accounts: [{ id: 'a1', type: 'checking', bankName: 'Banco' }],
    rules: [],
    transactions: [
      { id: 'v1', description: 'LOJA XYZ COMERCIO', merchantKey: 'LOJAXYZCOMERCIO', amount: -20, date: '2026-11-01', cat: 'Restaurante', categorySource: 'manual', userEditedCat: true, accountId: 'a1' },
      { id: 'v2', description: 'LOJA XYZ COMERCIO', merchantKey: 'LOJAXYZCOMERCIO', amount: -22, date: '2026-11-03', cat: 'Restaurante', categorySource: 'manual', userEditedCat: true, accountId: 'a1' },
      { id: 'n1', description: 'LOJA XYZ COMERCIOS', amount: -18, date: '2026-12-01', cat: 'Outros', accountId: 'a1' }
    ]
  };
}

test('similaridade local usa só o corpus do próprio usuário e sugere sem aplicar', () => {
  const store = labeledStore();
  const corpus = buildLocalSimilarityCorpus(store);
  assert.equal(corpus.length, 1);
  assert.equal(corpus[0].user_id, 'u1');
  const residue = buildMerchantResidue(store);
  const suggestions = buildLocalSimilaritySuggestions(store, residue.aiCandidates);
  assert.equal(suggestions.size, 1);
  const [s] = suggestions.values();
  assert.equal(s.source, 'ml');
  assert.equal(s.shadow, true);
  assert.ok(s.confidence <= 0.84);
  assert.equal(store.transactions.find((t) => t.id === 'n1').cat, 'Outros');
});

test('reconciliação confirma transferência em até 2 dias e não usa 3 dias', () => {
  const accounts = [{ id: 'a1', type: 'checking' }, { id: 'a2', type: 'savings' }];
  const ok = reconcileTransactions([
    { id: 'o', accountId: 'a1', amount: -100, date: '2026-12-01', description: 'PIX TRANSFERENCIA' },
    { id: 'i', accountId: 'a2', amount: 100, date: '2026-12-03', description: 'PIX RECEBIDO' }
  ], accounts, { todaySP: '2026-12-27' });
  assert.equal(ok.summary.confirmedTransfers, 1);
  const late = reconcileTransactions([
    { id: 'o', accountId: 'a1', amount: -100, date: '2026-12-01', description: 'PIX TRANSFERENCIA' },
    { id: 'i', accountId: 'a2', amount: 100, date: '2026-12-04', description: 'PIX RECEBIDO' }
  ], accounts, { todaySP: '2026-12-27' });
  assert.equal(late.summary.confirmedTransfers, 0);
});

test('reconciliação fecha fatura por cartão+ciclo, não por agregado global', () => {
  const accounts = [{ id: 'chk', type: 'checking' }, { id: 'gold', type: 'credit' }];
  const r = reconcileTransactions([
    { id: 'pay1', accountId: 'chk', amount: -500, date: '2026-12-10', description: 'PAGAMENTO FATURA CARTAO' },
    { id: 'cred1', accountId: 'gold', amount: -500, date: '2026-12-11', description: 'PAGAMENTO FATURA' },
    { id: 'pay2', accountId: 'chk', amount: -700, date: '2027-01-10', description: 'PAGAMENTO FATURA CARTAO' },
    { id: 'cred2', accountId: 'gold', amount: -700, date: '2027-01-11', description: 'PAGAMENTO FATURA' }
  ], accounts, { todaySP: '2027-01-20' });
  assert.equal(r.summary.confirmedBillPairs, 2);
  assert.equal(r.cardBills.byCycle.length, 2);
  assert.ok(r.cardBills.byCycle.every((c) => c.pairs === 1));
});

test('reconciliação liga estorno ao original e mantém sem original como pendente', () => {
  const accounts = [{ id: 'a1', type: 'checking' }];
  const r = reconcileTransactions([
    { id: 'buy', accountId: 'a1', amount: -80, date: '2026-12-01', description: 'LOJA EXEMPLO COMPRA' },
    { id: 'ref', accountId: 'a1', amount: 80, date: '2026-12-05', description: 'ESTORNO LOJA EXEMPLO' },
    { id: 'orphan', accountId: 'a1', amount: 33, date: '2026-12-06', description: 'REEMBOLSO DESCONHECIDO' }
  ], accounts, { todaySP: '2026-12-27' });
  assert.equal(r.summary.linkedRefunds, 1);
  assert.equal(r.summary.unlinkedRefunds, 1);
  assert.equal(r.refunds.find((x) => x.refundId === 'ref').originalId, 'buy');
});

test('calibração Luna sem chave permanece insuficiente e em sombra', async () => {
  const result = await evaluateLunaGoldenResidue(labeledStore(), { env: {} });
  assert.equal(result.shadowOnly, true);
  assert.equal(result.decision, 'insufficient_keep_shadow');
  assert.equal(result.gate.passed, false);
});
