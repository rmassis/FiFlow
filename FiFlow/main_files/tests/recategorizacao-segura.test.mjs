// Operações seguras: recategorização só específicas + soft-delete só manual.
// Nenhum teste toca dados reais; tudo é store sintética em memória.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { deduplicateTransactions, reconcileInterAccountTransfers } from '../api/_lib/categorizer.js';
import { computeProactiveInsights, detectFinancialLeaks } from '../api/_lib/oaas-engine.js';

const require = createRequire(import.meta.url);
const S = require('../assets/js/fiflow-safe-operations.js');
const selectors = require('../assets/js/fiflow-selectors.js');

function makeStore() {
  return {
    accounts: [
      { id: 'acc-bank', name: 'Santander', bank: 'Santander', type: 'checking', openFinance: true },
      { id: 'acc-manual', name: 'Carteira Manual', bank: 'Manual', type: 'checking' }
    ],
    userRules: [],
    transactions: [
      // Pluggy, categoria genérica, motor sabe específica (Farmácia ≥0,85)
      { id: 'tx-of-1', pluggyTransactionId: 'p1', openFinance: true, hash: 'of-p1', accountId: 'acc-bank', date: '2026-01-01', period: '2026-01', description: 'DROGASIL', amount: -50, cat: 'Outros', categorySource: 'auto', status: 'Liquidado' },
      // Pluggy com categoria MANUAL (tipo "177 manuais"): preservado e protegido
      { id: 'tx-of-2', pluggyTransactionId: 'p2', openFinance: true, hash: 'of-p2', accountId: 'acc-bank', date: '2026-01-02', period: '2026-01', description: 'UBER TRIP', amount: -30, cat: 'Uber / 99 / Táxi', userEditedCat: true, categorySource: 'manual', status: 'Liquidado' },
      // Criada manualmente, específica aplicável
      { id: 'tx-manual-1', accountId: 'acc-manual', date: '2026-01-03', period: '2026-01', description: 'Padaria do bairro', amount: -20, cat: 'Outros', status: 'efetivado' },
      // Sugestão 0,55–0,85 (MERCADO → Supermercado 0,68)
      { id: 'tx-manual-2', accountId: 'acc-manual', date: '2026-01-04', period: '2026-01', description: 'MERCADO CENTRAL', amount: -100, cat: 'Outros', status: 'efetivado' },
      // Pessoa física: pergunta, nunca chute
      { id: 'tx-of-3', pluggyTransactionId: 'p3', openFinance: true, hash: 'of-p3', accountId: 'acc-bank', date: '2026-01-05', period: '2026-01', description: 'MP.FELIPECASTRO', amount: -10, cat: 'Outros', needsIdentification: true, status: 'Liquidado' },
      // OFX/CSV
      { id: 'imp-ofx-abc-0', imported: true, origin: 'ofx', operationType: 'OFX_IMPORT', fitid: 'f1', accountId: 'acc-manual', date: '2026-01-06', period: '2026-01', description: 'NETFLIX', amount: -40, cat: 'Assinaturas Digitais', categorySource: 'keyword', status: 'efetivado' },
      // IA/Copiloto
      { id: 'tx-ai-1', accountId: 'acc-manual', date: '2026-01-07', period: '2026-01', description: 'Ajuste Copiloto', amount: 15, cat: 'Outros Recebimentos', userEditedCat: true, categorySource: 'ai', status: 'Liquidado' },
      // Ambíguo/legado
      { id: 'legacy-9', accountId: 'acc-manual', date: '2025-12-01', period: '2025-12', description: 'Lancamento antigo', amount: -5, cat: 'Outros', status: 'efetivado' }
    ]
  };
}

test('prévia recontada: total, manual preservada, perguntas, específicas vs sugestões, sem mutar', () => {
  const store = makeStore();
  const before = JSON.stringify(store);
  const p = S.buildRecategorizationPreview(store);
  assert.equal(JSON.stringify(store), before, 'prévia não muta');
  assert.equal(p.executed, false);
  assert.equal(p.totalAnalyzed, 8);
  // tx-of-2 (manual) + tx-ai-1 (userEditedCat) preservados
  assert.equal(p.preservedManualCategory.count, 2);
  assert.ok(p.identificationQuestions.count >= 1, 'pessoa física vira pergunta');
  const applyIds = p.apply.items.map((i) => i.id);
  // Gate P0: dicionário aplica; keyword solo (Padaria) é só sugestão.
  assert.ok(applyIds.includes('tx-of-1') && !applyIds.includes('tx-manual-1'));
  assert.ok(p.suggestions.items.some((i) => i.id === 'tx-manual-1'));
  assert.ok(!applyIds.includes('tx-of-2'), 'categoria manual nunca recategoriza');
  assert.ok(p.apply.items.every((i) => i.confidence >= 0.85 && S.isSpecificCategory(i.to)));
  assert.ok(p.suggestions.items.every((i) => i.confidence >= 0.55));
  assert.ok(p.suggestions.items.some((i) => i.id === 'tx-manual-2'));
  assert.ok(p.apply.byFromTo.length >= 1);
  assert.equal(p.confirmationText, `APLICAR ${p.apply.count}`);
  const accounted = p.preservedManualCategory.count + p.preservedRuleCategory.count +
    p.identificationQuestions.count + p.unchanged.count + p.apply.count + p.suggestions.count;
  assert.equal(accounted, p.totalAnalyzed, 'recontagem fecha');
});

test('aplicar só específicas: confirmação numerada, camada real, snapshot e undo', () => {
  const store = makeStore();
  const preview = S.buildRecategorizationPreview(store);
  assert.throws(
    () => S.applyRecategorization(store, { confirmationText: 'APLICAR', userId: 'u1' }),
    /APLICAR \d+/);
  const r = S.applyRecategorization(store, {
    confirmationText: preview.confirmationText, userId: 'u1'
  });
  assert.equal(r.appliedCount, preview.apply.count);
  const tx = store.transactions.find((t) => t.id === 'tx-of-1');
  assert.equal(tx.cat, 'Farmácia');
  assert.notEqual(tx.categorySource, 'manual');
  assert.equal(tx.categoryLayer, tx.categorySource);
  assert.equal(tx.userEditedCat, false);
  assert.equal(tx.needsIdentification, false);
  // Sugestão não selecionada não aplica; manual intacta
  assert.equal(store.transactions.find((t) => t.id === 'tx-manual-2').cat, 'Outros');
  assert.equal(store.transactions.find((t) => t.id === 'tx-of-2').cat, 'Uber / 99 / Táxi');
  // Snapshot gravado antes, com imagem anterior
  assert.equal(store.operationSnapshots.length, 1);
  const snap = store.operationSnapshots[0];
  assert.equal(snap.batchId, r.batchId);
  assert.equal(snap.type, 'recategorization');
  assert.equal(snap.userId, 'u1');
  const item = snap.items.find((i) => i.id === 'tx-of-1');
  assert.equal(item.before.present.cat, 'Outros');
  // Undo do lote inteiro
  const undo = S.restoreBatch(store, { batchId: r.batchId, confirmationText: 'RESTAURAR', userId: 'u1' });
  assert.equal(undo.restoredCount, r.appliedCount);
  assert.equal(store.transactions.find((t) => t.id === 'tx-of-1').cat, 'Outros');
  assert.ok(store.operationSnapshots[0].restoredAt, 'snapshot permanece, marcado restaurado');
});

test('sugestão só com seleção explícita e número somado na confirmação', () => {
  const store = makeStore();
  const preview = S.buildRecategorizationPreview(store);
  const sugg = preview.suggestions.items.find((i) => i.id === 'tx-manual-2');
  assert.throws(() => S.applyRecategorization(store, {
    confirmationText: preview.confirmationText, suggestionIds: [sugg.id]
  }), new RegExp(`APLICAR ${preview.apply.count + 1}`));
  const r = S.applyRecategorization(store, {
    confirmationText: `APLICAR ${preview.apply.count + 1}`, suggestionIds: [sugg.id]
  });
  assert.equal(r.appliedCount, preview.apply.count + 1);
  assert.equal(store.transactions.find((t) => t.id === 'tx-manual-2').cat, sugg.to);
});

test('baldes de origem: manual forte, OFX/CSV, IA, ambíguo, Pluggy protegido', () => {
  const store = makeStore();
  const p = S.buildDeletionPreview(store);
  assert.equal(p.executed, false);
  assert.equal(p.buckets.manual_definite.count, 2);
  assert.equal(p.buckets.ofx_csv.count, 1);
  assert.equal(p.buckets.ai_created.count, 1);
  assert.equal(p.buckets.ambiguous_legacy.count, 1);
  assert.equal(p.buckets.pluggy_protected.count, 3);
  assert.equal(p.buckets.pluggy_protected.deletable, false);
  assert.equal(p.buckets.manual_definite.signedTotal, -120);
  assert.equal(p.buckets.manual_definite.absoluteTotal, 120);
  assert.equal(p.buckets.manual_definite.period.from, '2026-01-03');
  assert.ok(p.buckets.manual_definite.accounts[0].accountName);
  assert.ok(p.buckets.manual_definite.topDescriptions.length >= 1);
  // Categoria manual em Pluggy NÃO vira "criada manualmente"
  assert.equal(S.classifyOriginBucket(store.transactions.find((t) => t.id === 'tx-of-2')),
    'pluggy_protected');
});

test('soft-delete padrão só manual definitivo; Pluggy recusado mesmo com ID; undo restaura objeto', () => {
  const store = makeStore();
  assert.throws(() => S.softDeleteByBuckets(store, {
    buckets: ['pluggy_protected'], confirmationText: 'APAGAR 3'
  }), /protegido/);
  assert.throws(() => S.softDeleteByBuckets(store, { confirmationText: 'APAGAR' }), /APAGAR 2/);
  const r = S.softDeleteByBuckets(store, {
    confirmationText: 'APAGAR 2', userId: 'u1',
    transactionIds: ['tx-manual-1', 'tx-manual-2', 'tx-of-1', 'p2']
  });
  assert.equal(r.deletedCount, 2);
  assert.equal(r.refusedProtected, 2);
  const deleted = store.transactions.find((t) => t.id === 'tx-manual-1');
  assert.ok(deleted.deletedAt && deleted.deleteBatchId === r.batchId && deleted.deletedBy === 'u1');
  assert.ok(!store.transactions.find((t) => t.id === 'tx-of-1').deletedAt);
  assert.ok(!store.transactions.find((t) => t.id === 'imp-ofx-abc-0').deletedAt, 'OFX fora do padrão');
  const snap = store.operationSnapshots.find((s) => s.batchId === r.batchId);
  assert.equal(snap.items[0].before.description, 'Padaria do bairro', 'objeto completo no snapshot');
  const undo = S.restoreBatch(store, { batchId: r.batchId, confirmationText: 'RESTAURAR' });
  assert.equal(undo.restoredCount, 2);
  assert.ok(!store.transactions.find((t) => t.id === 'tx-manual-1').deletedAt);
});

test('OFX/CSV, IA e ambíguos só com seleção explícita do balde', () => {
  const store = makeStore();
  const r = S.softDeleteByBuckets(store, {
    buckets: ['ofx_csv', 'ai_created', 'ambiguous_legacy'],
    confirmationText: 'APAGAR 3', userId: 'u1'
  });
  assert.equal(r.deletedCount, 3);
  assert.ok(store.transactions.find((t) => t.id === 'imp-ofx-abc-0').deletedAt);
  assert.ok(!store.transactions.find((t) => t.id === 'tx-manual-1').deletedAt);
});

test('soft-deletado é ignorado por seletores, Radar/OaaS e Copiloto (leitura)', () => {
  const store = makeStore();
  S.softDeleteByBuckets(store, { confirmationText: 'APAGAR 2', userId: 'u1' });
  const model = selectors.buildNormalizedModel(store, new Date('2026-01-15T12:00:00Z'));
  const ids = (model.lancamentos || []).map((l) => l.id);
  assert.ok(!ids.includes('tx-manual-1') && !ids.includes('tx-manual-2'));
  assert.ok(ids.includes('tx-of-1'));
  const leaks = detectFinancialLeaks(store.transactions);
  assert.ok(leaks.every((l) => l.transactionId !== 'tx-manual-1'));
  const insights = computeProactiveInsights(store);
  assert.ok(!JSON.stringify(insights).includes('tx-manual-1'));
  assert.equal(S.activeTransactions(store).length, 6);
});

test('sync/dedupe/reconcile não ressuscita manual soft-deletado nem apaga Pluggy', () => {
  const store = makeStore();
  // Manual soft-deletado duplicando um Pluggy (mesma conta/data/valor/descrição)
  store.transactions.push({
    id: 'tx-manual-dup', accountId: 'acc-bank', date: '2026-01-01', period: '2026-01',
    description: 'DROGASIL', amount: -50, cat: 'Farmácia', status: 'efetivado'
  });
  S.softDeleteByBuckets(store, {
    buckets: ['manual_definite'], transactionIds: ['tx-manual-dup'],
    confirmationText: 'APAGAR 1', userId: 'u1'
  });
  const dedup = deduplicateTransactions(store.transactions);
  assert.ok(dedup.deduplicated.some((t) => t.id === 'tx-of-1'), 'Pluggy canônico preservado');
  const dup = dedup.deduplicated.find((t) => t.id === 'tx-manual-dup');
  assert.ok(dup && dup.deletedAt, 'soft-deletado intacto, não ressuscitado nem purgado');
  reconcileInterAccountTransfers(store);
  assert.ok(store.transactions.some((t) => t.id === 'tx-of-1' && !t.deletedAt));
  assert.ok(store.transactions.find((t) => t.id === 'tx-manual-dup').deletedAt);
});

test('listBatches expõe lotes restauráveis sem apagar snapshot', () => {
  const store = makeStore();
  const r = S.softDeleteByBuckets(store, { confirmationText: 'APAGAR 2', userId: 'u1' });
  const batches = S.listBatches(store);
  assert.equal(batches.length, 1);
  assert.equal(batches[0].batchId, r.batchId);
  assert.equal(batches[0].itemCount, 2);
  assert.equal(batches[0].restoredAt, null);
});
