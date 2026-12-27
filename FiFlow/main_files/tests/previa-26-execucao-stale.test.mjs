// Regressão produção 27/12/2026: prévia de 26 idêntica, execução recusava
// "dados mudaram". Causa: fingerprint da base inteira (metadados derivados
// que sync/cache enriquecem entre prévia e confirmação) + digest incluindo
// sugestões em sombra NÃO aplicadas (fonte ai -> ai-cache após persistir).
// A confirmação deve amarrar a consequência aprovada (itens aplicar
// idênticos), sem afrouxar: item aprovado mudou => recusa.
import test from 'node:test';
import assert from 'node:assert/strict';
import safeOps from '../assets/js/fiflow-safe-operations.js';
import { proposeCopilotAction, confirmCopilotAction } from '../api/_lib/copilot-agent.js';

const tx = (id, description, cat, amount, extra = {}) => ({
  id, accountId: 'a', date: '2026-12-01', description, cat, amount,
  status: 'efetivado', pluggyTransactionId: `p${id}`, ...extra
});
const store26 = () => ({
  accounts: [{ id: 'a', name: 'Conta', type: 'checking' }],
  userRules: [], userCategories: [], savingsGoals: [], budgets: {}, contasPagar: [],
  copilotActions: [], copilotAudit: [],
  transactions: [
    ...Array.from({ length: 26 }, (_, i) => tx(String(i + 1), 'DROGASIL', 'Outros', -10 - i)),
    tx('99', 'SENDAS DISTRIBUIDORA SA', 'Outros', -892.81),
    tx('100', 'PIX ENVIADO Maria Silva', 'Outros', -100)
  ]
});
const aiMap = (source) => new Map([['SENDASDISTRIBUIDORASA|outflow', {
  category: 'Alimentação', subcategory: 'Atacado / Atacarejo',
  confidence: 0.72, source, shadow: true
}]]);

test('digest não muda quando só sugestão sombra muda de fonte (ai -> ai-cache)', () => {
  const s = store26();
  const p1 = safeOps.buildRecategorizationPreview(s, { aiSuggestionsByMerchantKey: aiMap('ai') });
  const p2 = safeOps.buildRecategorizationPreview(s, { aiSuggestionsByMerchantKey: aiMap('ai-cache') });
  assert.equal(p1.apply.count, 26);
  assert.equal(p2.apply.count, 26);
  assert.deepEqual(p2.apply.items, p1.apply.items);
  assert.equal(p2.previewDigest, p1.previewDigest);
});

test('aplicar 26 idênticos mesmo com metadado derivado/sync mudando fora do lote', () => {
  const s = store26();
  const preview = safeOps.buildRecategorizationPreview(s, { aiSuggestionsByMerchantKey: aiMap('ai') });
  assert.equal(preview.apply.count, 26);
  // Entre prévia e confirmação: sync enriquece metadados derivados de tx
  // fora do lote e o cache persiste (sugestão vira ai-cache). Consequência
  // aprovada continua exatamente a mesma.
  const outside = s.transactions.find((t) => t.id === '99');
  outside.merchantKey = 'SENDASDISTRIBUIDORASA';
  outside.subcategory = 'Atacado / Atacarejo';
  outside.categoryGroup = 'Alimentação';
  outside.direction = 'outflow';
  outside.categoryConfidence = 0.72;
  outside.needsIdentification = false;
  s.transactions.find((t) => t.id === '100').status = 'Liquidado';
  assert.notEqual(safeOps.baseFingerprint(s), preview.baseFingerprint);
  const result = safeOps.applyRecategorization(s, {
    confirmationText: 'APLICAR 26',
    baseFingerprint: preview.baseFingerprint,
    previewDigest: preview.previewDigest,
    aiSuggestionsByMerchantKey: aiMap('ai-cache')
  });
  assert.equal(result.appliedCount, 26);
  assert.ok(s.transactions.slice(0, 26).every((t) => t.cat === 'Farmácia'));
  assert.equal(outside.cat, 'Outros'); // sugestão sombra nunca aplicada
});

test('item aprovado mudou => digest recusa, nada aplica', () => {
  const s = store26();
  const preview = safeOps.buildRecategorizationPreview(s);
  s.transactions[0].cat = 'Mercado'; // origem do item aprovado mudou
  assert.throws(() => safeOps.applyRecategorization(s, {
    confirmationText: 'APLICAR 26',
    baseFingerprint: preview.baseFingerprint,
    previewDigest: preview.previewDigest
  }), (e) => e.code === 'PREVIEW_STALE');
  assert.equal((s.operationSnapshots || []).length, 0);
});

test('Copiloto: confirmar 26 após persistência/metadado, sem falso stale', () => {
  const s = store26();
  const action = proposeCopilotAction(s, 'organize_safe_batch', {}, 'u');
  assert.equal(action.preview.count, 26);
  // Roundtrip de persistência + enriquecimento fora do lote.
  const s2 = JSON.parse(JSON.stringify(s));
  const outside = s2.transactions.find((t) => t.id === '99');
  outside.merchantKey = 'SENDASDISTRIBUIDORASA';
  outside.categoryConfidence = 0.72;
  outside.needsIdentification = false;
  const { action: done } = confirmCopilotAction(s2, action.id, {
    userId: 'u', confirmationText: 'CONFIRMAR 26'
  });
  assert.equal(done.status, 'executed');
  assert.ok(s2.transactions.slice(0, 26).every((t) => t.cat === 'Farmácia'));
});
