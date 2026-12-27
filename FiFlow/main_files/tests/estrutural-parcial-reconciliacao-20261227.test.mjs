import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import safeOps from '../assets/js/fiflow-safe-operations.js';
import {
  parseCopilotIntent, proposeCopilotAction, confirmCopilotAction,
  undoCopilotAction, runCopilotRead
} from '../api/_lib/copilot-agent.js';

const tx = (id, description, cat, amount, extra = {}) => ({
  id, accountId: 'corrente', date: '2026-12-01', description, cat, amount,
  direction: amount >= 0 ? 'inflow' : 'outflow', status: 'efetivado', ...extra
});
const store = () => ({
  userRules: [], copilotActions: [], copilotAudit: [], accounts: [
    { id: 'corrente', name: 'Inter Conta Corrente' },
    { id: 'poupanca', name: 'Inter Poupança' }
  ],
  transactions: [
    tx('pix1', 'Crédito liberado - Pix No Crédito', 'Outros Recebimentos', 230),
    tx('pix2', 'Crédito liberado - Pix No Crédito', 'Outros Recebimentos', 20),
    tx('pix3', 'Crédito liberado - Pix No Crédito', 'Outros Recebimentos', 37.11),
    tx('resgate', 'Crédito Resgate Fundo - Inter Hedge', 'Outros Recebimentos', 114.29),
    tx('poup-c1', 'Aplicação Poupança Inter', 'Investimento / Aplicação', -3000,
      { date: '2026-11-18', isInvestment: true, excludedFromAnalytics: true }),
    tx('poup-c2', 'Aplicação Poupança Inter', 'Investimento / Aplicação', -500,
      { date: '2026-11-18', isInvestment: true, excludedFromAnalytics: true }),
    tx('poup-p1', 'Aplicação Poupança Inter', 'Investimento / Aplicação', -3000,
      { accountId: 'poupanca', date: '2026-11-18', isInvestment: true, excludedFromAnalytics: true }),
    tx('poup-p2', 'Aplicação Poupança Inter', 'Investimento / Aplicação', -500,
      { accountId: 'poupanca', date: '2026-11-18', isInvestment: true, excludedFromAnalytics: true }),
    tx('pix-in1', 'Pix recebido', 'Transferência Recebida', 3000,
      { date: '2026-11-18', isTransfer: true }),
    tx('pix-in2', 'Pix recebido', 'Transferência Recebida', 500,
      { date: '2026-11-18', isTransfer: true }),
    tx('darf', 'PAGAMENTO DARF', 'Transferência Enviada', -175.96,
      { date: '2026-01-04', isTransfer: true })
  ]
});

test('seleção parcial: digest só Pix crédito+resgate, poupança fora, undo', () => {
  const s = store();
  const before = JSON.stringify(s.transactions);
  const pv = safeOps.buildRecategorizationPreview(s);
  assert.equal(pv.structuralQueue.count, 8);
  const ids = ['pix1', 'pix2', 'pix3', 'resgate'];
  const selection = safeOps.structuralSelection(pv, ids);
  assert.equal(selection.selectedTotal.count, 4);
  assert.equal(selection.selectedTotal.absoluteTotal, 401.4);
  assert.equal(selection.excludedTotal.count, 4);
  assert.equal(selection.excludedTotal.absoluteTotal, 7000);
  assert.notEqual(selection.structuralDigest, safeOps.structuralDigest(pv));
  // Mudança fora da seleção não invalida a consequência aprovada.
  s.transactions.find((t) => t.id === 'poup-p1').description = 'Aplicação Poupança Inter ajustada';
  const r = safeOps.applyStructuralNature(s, {
    transactionIds: ids, structuralDigest: selection.structuralDigest,
    baseFingerprint: pv.baseFingerprint,
    confirmationText: 'APLICAR ESTRUTURAL 4', idempotencyKey: 'partial-1'
  });
  assert.equal(r.appliedCount, 4);
  assert.equal(r.excluded.count, 4);
  const byId = Object.fromEntries(s.transactions.map((t) => [t.id, t]));
  assert.equal(byId.pix1.structuralNature, 'loan');
  assert.equal(byId.resgate.structuralNature, 'investment');
  assert.equal(byId['poup-p1'].structuralNature, undefined);
  assert.equal(safeOps.applyStructuralNature(s, {
    transactionIds: ids, structuralDigest: selection.structuralDigest,
    confirmationText: 'APLICAR ESTRUTURAL 4', idempotencyKey: 'partial-1'
  }).idempotent, true);
  assert.throws(() => safeOps.applyStructuralNature(s, {
    transactionIds: ['poup-p1'], structuralDigest: selection.structuralDigest,
    confirmationText: 'APLICAR ESTRUTURAL 1', idempotencyKey: 'partial-1'
  }), /outra seleção/);
  const undo = safeOps.restoreBatch(s, { batchId: r.batchId, confirmationText: 'RESTAURAR' });
  assert.equal(undo.restoredCount, 4);
  const restored = JSON.parse(before);
  restored.find((t) => t.id === 'poup-p1').description = 'Aplicação Poupança Inter ajustada';
  assert.equal(JSON.stringify(s.transactions), JSON.stringify(restored));
});

test('seleção inválida ou digest divergente recusa sem mutar', () => {
  const s = store();
  const before = JSON.stringify(s.transactions);
  const pv = safeOps.buildRecategorizationPreview(s);
  assert.throws(() => safeOps.applyStructuralNature(s, {
    transactionIds: ['pix1', 'inexistente'],
    structuralDigest: safeOps.structuralDigest(pv, ['pix1', 'inexistente']),
    confirmationText: 'APLICAR ESTRUTURAL 2'
  }), /fora da fila/);
  assert.throws(() => safeOps.applyStructuralNature(s, {
    transactionIds: ['pix1'], structuralDigest: 'sd-errado',
    confirmationText: 'APLICAR ESTRUTURAL 1'
  }), /mudou desde a prévia/);
  assert.equal(JSON.stringify(s.transactions), before);
  assert.equal(s.operationSnapshots, undefined);
});

test('Copiloto: comando natural parcial vira cartão, confirma e desfaz', () => {
  const intent = parseCopilotIntent(
    'aplique a natureza estrutural do Pix no crédito e do resgate do fundo, excluindo a poupança');
  assert.equal(intent.tool, 'apply_structural_nature');
  assert.deepEqual(intent.args.includeTerms, ['pix no credito', 'resgate']);
  assert.ok(intent.args.excludeTerms.some((x) => x.includes('poupanca')));
  const s = store();
  const before = JSON.stringify(s.transactions);
  const action = proposeCopilotAction(s, intent.tool, intent.args, 'u1');
  assert.equal(action.preview.count, 4);
  assert.equal(action.preview.total, 401.4);
  assert.equal(action.preview.requiresTypedConfirmation, 'CONFIRMAR 4');
  assert.match(action.preview.before, /4 fora desta seleção/);
  assert.equal(JSON.stringify(s.transactions), before);
  assert.throws(() => confirmCopilotAction(s, action.id,
    { userId: 'u1', confirmationText: 'CONFIRMAR 8' }), /CONFIRMAR 4/);
  const done = confirmCopilotAction(s, action.id,
    { userId: 'u1', confirmationText: 'CONFIRMAR 4' });
  assert.equal(done.action.status, 'executed');
  assert.match(done.action.result.summary, /4 lançamento/);
  assert.equal(s.transactions.find((t) => t.id === 'poup-p1').structuralNature, undefined);
  const undone = undoCopilotAction(s, action.id, { userId: 'u1' });
  assert.equal(undone.action.status, 'undone');
  assert.equal(JSON.stringify(s.transactions), before);
});

test('prévia poupança: real 3500, pernas 7000, sem aplicar', () => {
  const s = store();
  const before = JSON.stringify(s);
  const pv = safeOps.buildSavingsReconciliationPreview(s, { actualAmount: 3500 });
  assert.equal(pv.executed, false);
  assert.equal(pv.recordedApplicationTotal, 7000);
  assert.equal(pv.economicApplicationTotal, 3500);
  assert.equal(pv.excessRecorded, 3500);
  assert.equal(pv.matchesActual, true);
  assert.equal(pv.duplicateGroups.length, 2);
  assert.deepEqual(pv.duplicateGroups.map((g) => g.amount), [3000, 500]);
  assert.ok(pv.duplicateGroups.every((g) => g.legs.length === 2));
  assert.ok(pv.duplicateGroups.every((g) => g.relatedInflows.length === 1));
  assert.equal(JSON.stringify(s), before);
});

test('prévia DARF: natureza imposto e impacto, sem aplicar', () => {
  const s = store();
  const before = JSON.stringify(s);
  const pv = safeOps.buildDarfNaturePreview(s);
  assert.equal(pv.executed, false);
  assert.equal(pv.count, 1);
  assert.equal(pv.absoluteTotal, 175.96);
  assert.equal(pv.transferFlaggedCount, 1);
  assert.equal(pv.items[0].proposedCategory, 'IR / Imposto de Renda');
  assert.deepEqual(pv.items[0].proposedFlags,
    { isTransfer: false, isInvestment: false, excludedFromAnalytics: false });
  assert.equal(pv.impact.expenseDelta, 175.96);
  assert.equal(pv.impact.remainedDelta, -175.96);
  assert.equal(JSON.stringify(s), before);
});

test('Copiloto: prévia reconciliação poupança e DARF é leitura', () => {
  const intent = parseCopilotIntent('prévia de reconciliação da poupança de 3.500 e do DARF');
  assert.equal(intent.tool, 'structural_reconciliation_preview');
  assert.equal(intent.args.actualAmount, 3500);
  const s = store();
  const before = JSON.stringify(s.transactions);
  const out = runCopilotRead(s, intent.tool, intent.args);
  assert.match(out.reply, /nada aplicado/);
  assert.match(out.reply, /bate com o valor real/);
  assert.match(out.reply, /DARF/);
  assert.equal(out.data.executed, false);
  assert.equal(out.data.savings.economicApplicationTotal, 3500);
  assert.equal(out.data.darf.impact.expenseDelta, 175.96);
  assert.equal(JSON.stringify(s.transactions), before);
});

test('handler expõe prévia reconciliação somente leitura', () => {
  const src = fs.readFileSync(
    new URL('../api/_lib/handlers/transactions-safe-ops.js', import.meta.url), 'utf8');
  assert.match(src, /preview-structural-reconciliation/);
  assert.match(src, /buildStructuralReconciliationPreview/);
  assert.doesNotMatch(src, /MUTATING = new Set\(\[[^\]]*preview-structural-reconciliation/);
});
