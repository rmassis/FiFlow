// Fase 3 — os 8 testes de agregação/isolamento da Missão Master + golden CSV.
// Dinheiro sempre em centavos inteiros. Golden: tests/fixtures/golden-2026-12-27.json
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildRawRecord, compositeIdentity, flagPossibleDuplicates, flowNatureOf,
  fourViews, temporalPartition, classificationEvidence, toCents,
} from '../api/_lib/financial-model.js';
import { layerMetrics, localSimilaritySuggestion, trigramSimilarity } from '../api/_lib/waterfall-metrics.js';

const golden = JSON.parse(readFileSync(new URL('./fixtures/golden-2026-12-27.json', import.meta.url), 'utf8'));
const TODAY = '2026-12-27';
const tx = (over) => ({ date: '2026-12-10', amount: -10, description: 'COMPRA', ...over });

// 1) Invariância temporal: realizado + futuro == total
test('1. SUM(realizado)+SUM(futuro)==SUM(total)', () => {
  const rows = [tx({ amount: -100 }), tx({ amount: 250 }), tx({ date: '2027-01-05', amount: -40 })];
  const v = fourViews(rows, TODAY);
  assert.equal(v.cashFlow + v.futureCommitments, -10000 + 25000 - 4000);
  assert.equal(v.counts.realized, 2); assert.equal(v.counts.scheduled, 1);
});

// 2) Idempotência por identidade composta
test('2. identidade composta única por (user, conta, provedor, external)', () => {
  const a = buildRawRecord({ userId: 'u1', accountId: 'c1', externalId: 'e1', rawAmountCents: -100, rawPayload: { x: 1 } });
  const b = buildRawRecord({ userId: 'u2', accountId: 'c1', externalId: 'e1', rawAmountCents: -100, rawPayload: { x: 1 } });
  assert.notEqual(a.identity, b.identity); // mesmo external_id, usuários distintos: sem colisão
  assert.equal(a.payload_hash, b.payload_hash);
  assert.ok(Object.isFrozen(a)); // raw imutável no modelo
  assert.equal(compositeIdentity({ userId: 'u1', accountId: 'c1', provider: 'pluggy', externalId: 'e1' }), a.identity);
});

// 3) Fatura conciliada por ciclo, não só no global
test('3. fatura por ciclo/cartão: global zero não basta', () => {
  const legs = [
    tx({ description: 'PAGAMENTO FATURA', amount: -1000, isCardBillPayment: true, accountId: 'gold', cycle: '2026-12' }),
    tx({ description: 'COMPRA FATURA', amount: 1000, isCardBillPayment: true, accountId: 'gold', cycle: '2026-12' }),
    tx({ description: 'PAGAMENTO FATURA', amount: -500, isCardBillPayment: true, accountId: 'gold', cycle: '2027-01' }),
    tx({ description: 'COMPRA FATURA', amount: 500, isCardBillPayment: true, accountId: 'black', cycle: '2026-12' }),
  ];
  const byCycle = {};
  for (const l of legs) { const k = `${l.accountId}|${l.cycle}`; byCycle[k] = (byCycle[k] || 0) + toCents(l.amount); }
  assert.equal(Object.values(byCycle).reduce((a, b) => a + b, 0), 0); // global fecha…
  assert.notEqual(byCycle['gold|2027-01'], 0); // …mas o ciclo 2027-01 NÃO está conciliado
  assert.equal(flowNatureOf(legs[0]), 'CARD_BILL_PAYMENT');
});

// 4) Sinal coerente com flow_nature
test('4. sinal × natureza', () => {
  assert.equal(flowNatureOf(tx({ amount: 3000, description: 'SALARIO' })), 'OPERATIONAL_INCOME');
  assert.equal(flowNatureOf(tx({ amount: -200, description: 'SENDAS DISTRIBUIDORA' })), 'OPERATIONAL_EXPENSE');
  assert.equal(flowNatureOf(tx({ amount: 50, description: 'ESTORNO COMPRA' })), 'REFUND_CHARGEBACK');
});

// 5) Transferência interna: fora do Resultado Econômico, dentro do Fluxo de Caixa
test('5. transferência confirmada fora do resultado, no caixa', () => {
  const rows = [tx({ amount: -1000, isTransfer: true }), tx({ amount: 1000, isTransfer: true, accountId: 'c2' }), tx({ amount: -100 })];
  const v = fourViews(rows, TODAY);
  assert.equal(v.cashFlow, -10000);
  assert.equal(v.economicResult, -10000);
});

// 6) Aplicação/resgate fora de consumo/receita operacional
test('6. investimento fora do resultado operacional, no patrimônio', () => {
  const rows = [tx({ amount: -3500, isInvestment: true }), tx({ amount: 114.29, structuralNature: 'investment' })];
  const v = fourViews(rows, TODAY);
  assert.equal(v.economicResult, 0);
  assert.equal(v.patrimony, -350000 + 11429);
});

// 7) Precisão por camada medida + golden CACAU/Outros/futuros
test('7. métricas por camada e casos golden', () => {
  const m = layerMetrics([
    { layer: 'rule', expected: 'Alimentação', predicted: 'Alimentação' },
    { layer: 'rule', expected: 'Alimentação', predicted: 'Cinema' },
    { layer: 'external_ai', expected: null, predicted: null, abstained: true },
  ]);
  assert.equal(m.rule.accuracy, 0.5); assert.equal(m.external_ai.abstentionRate, 1);
  assert.equal(golden.cases.cacauShow.amountCents, -3294);
  assert.equal(golden.cases.outrosExato.count, 226);
  assert.equal(golden.cases.futuros.count, 69);
  assert.equal(temporalPartition({ date: '2026-12-31' }, TODAY), 'scheduled');
});

// 8) Isolamento multi-tenant na similaridade local
test('8. usuário A não infere regra privada do usuário B', () => {
  const corpus = [{ user_id: 'B', merchant_norm: 'SENDAS DISTRIBUIDORA', category: 'Alimentação', subcategory: 'Atacado' }];
  const forA = localSimilaritySuggestion('SENDAS DISTRIBUIDORA', corpus, { userId: 'A' });
  assert.equal(forA.abstained, true);
  const forB = localSimilaritySuggestion('SENDAS DISTRIBUIDORA', corpus, { userId: 'B' });
  assert.equal(forB.abstained, false); assert.equal(forB.source, 'ml');
  assert.ok(trigramSimilarity('SENDAS DISTRIBUIDORA', 'SENDAS DISTRIBUIDORA') > 0.9);
});

// Golden: poupança 18/11 — flag sem apagar; evidência obrigatória
test('golden poupança: pares viram possible_duplicate, nada é apagado', () => {
  const mk = (id, cents) => buildRawRecord({ userId: 'u1', accountId: 'inter', externalId: id, rawDescription: 'Aplicação Poupança -', rawAmountCents: cents, rawDate: '2026-11-18', rawPayload: {} });
  const flagged = flagPossibleDuplicates([mk('a', -300000), mk('b', -300000), mk('c', -50000), mk('d', -50000), mk('e', -10000)]);
  assert.equal(flagged.length, 5);
  assert.equal(flagged.filter((r) => r.possible_duplicate).length, 2);
  assert.throws(() => classificationEvidence({ source: 'ml', confidence: 0.9 }), /reason/);
  const ev = classificationEvidence({ source: 'rule', ruleId: 'r1', confidence: 0.99, reason: 'regra do usuário' });
  assert.equal(ev.source, 'rule');
});
