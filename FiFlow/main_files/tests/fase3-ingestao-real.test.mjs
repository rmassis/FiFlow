// Fase 3 ligada na ingestão real: RAW append-only do adapter Pluggy,
// flow_nature/tags/proveniência SOMENTE em transações novas do sync e
// seletor interno das 4 visões no modelo canônico (Painel + Copiloto).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildPluggyRawRecords, persistRawTransactions, enrichNewTransactionFase3,
  markPossibleDuplicatesForNew, mapClassificationSource, FASE3_MODEL_VERSION,
} from '../api/_lib/raw-ingestion.js';
import { fourViews as modelFourViews } from '../api/_lib/financial-model.js';
import selectorsPkg from '../assets/js/fiflow-selectors.js';

const selectors = selectorsPkg.default || selectorsPkg;
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const rawTx = (over = {}) => ({
  id: 'pluggy-tx-1', description: 'COMPRA LOJA', amount: -50.25,
  date: '2026-12-20T03:00:00.000Z', type: 'DEBIT', status: 'POSTED',
  ...over,
});

test('RAW: registro congelado, hash estável e identidade composta', () => {
  const [a] = buildPluggyRawRecords({ userId: 'u1', pluggyAccountId: 'accP1', rawTxs: [rawTx()] });
  const [b] = buildPluggyRawRecords({ userId: 'u1', pluggyAccountId: 'accP1', rawTxs: [rawTx()] });
  assert.equal(a.payload_hash, b.payload_hash);
  assert.match(a.payload_hash, /^[0-9a-f]{64}$/);
  assert.equal(a.raw_amount, '-50.25');
  assert.equal(a.account_id, 'accP1');
  const [otherUser] = buildPluggyRawRecords({ userId: 'u2', pluggyAccountId: 'accP1', rawTxs: [rawTx()] });
  assert.notEqual(a.identity, otherUser.identity);
});

test('RAW: pares iguais no mesmo dia viram possible_duplicate sem apagar', () => {
  const recs = buildPluggyRawRecords({
    userId: 'u1', pluggyAccountId: 'accP1',
    rawTxs: [
      rawTx({ id: 'a1', description: 'Aplicação Poupança -', amount: -3000, date: '2026-11-18' }),
      rawTx({ id: 'a2', description: 'Aplicação Poupança -', amount: -3000, date: '2026-11-18' }),
      rawTx({ id: 'a3', description: 'Aplicação Poupança -', amount: -500, date: '2026-11-18' }),
    ],
  });
  assert.equal(recs.length, 3); // nada deletado
  assert.equal(recs[0].possible_duplicate, false);
  assert.equal(recs[1].possible_duplicate, true);
  assert.equal(recs[2].possible_duplicate, false);
});

test('RAW: persistência é insert com ignore-duplicates e nunca lança', async () => {
  const calls = [];
  const okReq = async (path, opts) => { calls.push({ path, opts }); return { ok: true }; };
  const recs = buildPluggyRawRecords({ userId: 'u1', pluggyAccountId: 'accP1', rawTxs: [rawTx(), rawTx({ id: 'x2' })] });
  const r = await persistRawTransactions('u1', recs, okReq);
  assert.equal(r.attempted, 2);
  assert.equal(calls.length, 1);
  assert.match(calls[0].path, /raw_transactions\?on_conflict=user_id,account_id,provider,external_id/);
  assert.match(calls[0].opts.headers.Prefer, /resolution=ignore-duplicates/);
  const failReq = async () => { throw new Error('rede'); };
  const r2 = await persistRawTransactions('u1', recs, failReq);
  assert.equal(r2.failed, 2); // engole o erro: sync não pode cair por causa do RAW
  const wrongUser = await persistRawTransactions('u2', recs, okReq);
  assert.equal(wrongUser.attempted, 0); // registro de outro usuário não vaza
});

test('enriquecimento: natureza vem da direção canônica, não do sinal cru', () => {
  const compraCartao = enrichNewTransactionFase3({
    description: 'COMPRA LOJA', amount: 120, direction: 'outflow', accountType: 'credit',
    categorySource: 'keyword', categoryConfidence: 0.8, categoryJustification: 'kw',
  });
  assert.equal(compraCartao.flowNature, 'OPERATIONAL_EXPENSE'); // compra de cartão é despesa, não receita
  const fatura = enrichNewTransactionFase3({
    description: 'PAGAMENTO FATURA', amount: -120, direction: 'bill_payment',
    cat: 'Pagamento de Fatura', isTransfer: true, categorySource: 'keyword', categoryConfidence: 0.95,
  });
  assert.equal(fatura.flowNature, 'CARD_BILL_PAYMENT');
  const transf = enrichNewTransactionFase3({
    description: 'PIX ENVIADO', amount: -10, direction: 'outflow', isTransfer: true,
    categorySource: 'keyword', categoryConfidence: 0.95,
  });
  assert.equal(transf.flowNature, 'INTERNAL_TRANSFER');
  const aporte = enrichNewTransactionFase3({
    description: 'APLICACAO CDB', amount: -500, direction: 'outflow', isInvestment: true,
    categorySource: 'keyword', categoryConfidence: 0.92,
  });
  assert.equal(aporte.flowNature, 'INVESTMENT_CONTRIBUTION');
  const resgate = enrichNewTransactionFase3({
    description: 'RESGATE CDB', amount: 500, direction: 'inflow', isInvestment: true,
    categorySource: 'keyword', categoryConfidence: 0.92,
  });
  assert.equal(resgate.flowNature, 'INVESTMENT_REDEMPTION');
});

test('enriquecimento: proveniência auditável e tags independentes', () => {
  const byRule = enrichNewTransactionFase3({
    description: 'LOJA X PARC 01/10', amount: -100, direction: 'outflow',
    categorySource: 'rule', categoryConfidence: 0.99, categoryJustification: 'Regra manual do usuário.', ruleAppliedId: 'r1',
  });
  assert.equal(byRule.classificationProvenance.source, 'rule');
  assert.equal(byRule.classificationProvenance.rule_id, 'r1');
  assert.equal(byRule.classificationProvenance.model_version, FASE3_MODEL_VERSION);
  assert.ok(byRule.contextTags.includes('installment'));
  const byBank = enrichNewTransactionFase3({
    description: 'LOJA', amount: -10, direction: 'outflow',
    categorySource: 'bank', categoryConfidence: 0.72, categoryJustification: 'Categoria do banco.',
  });
  assert.equal(byBank.classificationProvenance.source, 'bank_fallback');
  const byKeyword = enrichNewTransactionFase3({
    description: 'LOJA', amount: -10, direction: 'outflow',
    categorySource: 'keyword', categoryConfidence: 0.8, categoryJustification: 'kw',
  });
  assert.equal(byKeyword.classificationProvenance, null); // sem enum honesto, não inventa source
  assert.equal(mapClassificationSource('identification'), null);
});

test('possible_duplicate: só marca a nova contra existente/lote, sem apagar', () => {
  const existing = [{ id: 'tx-of-e1', externalId: 'e1', accountId: 'acc1', date: '2026-11-18', amount: -3000, description: 'Aplicação Poupança -' }];
  const fresh = { id: 'tx-of-e2', externalId: 'e2', accountId: 'acc1', date: '2026-11-18', amount: -3000, description: 'APLICACAO POUPANCA -', contextTags: [] };
  const other = { id: 'tx-of-e3', externalId: 'e3', accountId: 'acc1', date: '2026-11-19', amount: -3000, description: 'Aplicação Poupança -', contextTags: [] };
  markPossibleDuplicatesForNew([fresh, other], [...existing, fresh, other]);
  assert.equal(fresh.possibleDuplicate, true);
  assert.ok(fresh.contextTags.includes('possible_duplicate'));
  assert.equal(other.possibleDuplicate, undefined);
  assert.equal(existing.length, 1); // nada removido
});

test('4 visões no modelo canônico: transferência fora do resultado, futuro fora do realizado', () => {
  const store = {
    accounts: [{ id: 'acc1', name: 'Inter', bank: 'Inter', type: 'checking', initialBalance: 0 }],
    transactions: [
      { id: 't1', accountId: 'acc1', date: '2026-12-10', amount: 1000, description: 'SALARIO', cat: 'Salário', status: 'Liquidado' },
      { id: 't2', accountId: 'acc1', date: '2026-12-11', amount: -200, description: 'MERCADO', cat: 'Supermercado', status: 'Liquidado' },
      { id: 't3', accountId: 'acc1', date: '2026-12-12', amount: -300, description: 'PIX ENVIADO', cat: 'Transferência Enviada', isTransfer: true, status: 'Liquidado' },
      { id: 't4', accountId: 'acc1', date: '2026-12-13', amount: -150, description: 'APLICACAO CDB', cat: 'Investimento / Aplicação', isInvestment: true, status: 'Liquidado' },
      { id: 't5', accountId: 'acc1', date: '2027-01-05', amount: -90, description: 'COMPRA FUTURA', cat: 'Outros', status: 'Pendente' },
    ],
  };
  const ref = new Date('2026-12-27T12:00:00-03:00');
  const model = selectors.buildNormalizedModel(store, ref);
  assert.ok(model.fourViews, 'modelo carrega fourViews');
  assert.equal(model.fourViews.cashFlow, 350); // 1000-200-300-150
  assert.equal(model.fourViews.economicResult, 800); // só operacional: 1000-200
  assert.equal(model.fourViews.patrimony, -150);
  assert.equal(model.fourViews.futureCommitments, -90);
  assert.equal(model.fourViews.counts.realized, 4);
  // Consistência com o motor puro (financial-model) sobre as mesmas linhas:
  const pure = modelFourViews(store.transactions.map((t) => ({
    ...t, status: t.status === 'Pendente' ? 'pending' : 'settled',
  })), '2026-12-27');
  assert.equal(pure.cashFlow, model.fourViews.cashFlow * 100);
  assert.equal(pure.economicResult, model.fourViews.economicResult * 100);
  assert.equal(pure.patrimony, model.fourViews.patrimony * 100);
});

test('sync: RAW capturado no lote e enriquecimento só no ramo de transação nova', () => {
  const sync = read('api/_lib/openfinance-sync.js');
  assert.match(sync, /buildPluggyRawRecords\(\{ userId, pluggyAccountId: pa\.id, rawTxs \}\)/);
  assert.match(sync, /await persistRawTransactions\(userId, rawRecordsPending\)/);
  const newBranch = sync.slice(sync.indexOf('const enrichedTx = enrichNewTransactionFase3(normTx);'));
  assert.ok(newBranch.length > 0);
  // O ramo de transação EXISTENTE (updatedTx) não pode ganhar flowNature:
  const existingBranch = sync.slice(sync.indexOf('const updatedTx = {'), sync.indexOf('const enrichedTx'));
  assert.ok(!/flowNature/.test(existingBranch), 'histórico não é enriquecido no resync');
});

test('dual-write relacional: colunas Fase 3 só quando a tx carrega flowNature', () => {
  const dbp = read('api/_lib/db-persistence.js');
  assert.match(dbp, /flow_nature: tx\.flowNature/);
  assert.match(dbp, /classification_source: tx\.classificationProvenance\?\.source/);
  assert.match(dbp, /\.\.\.\(tx\.flowNature \? \{/);
});
