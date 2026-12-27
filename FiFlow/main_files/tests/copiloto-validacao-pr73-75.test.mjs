import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { parseCopilotIntent, runCopilotRead, proposeCopilotAction, confirmCopilotAction, cancelCopilotAction, undoCopilotAction, publicCopilotAction } from '../api/_lib/copilot-agent.js';

// Reproduz a validação em tela: pedágio de cartão (valor positivo na store)
// com 20 itens na fila (R$ 312,00) e 12 já categorizados fora da fila.
const jaraguaStore = () => ({
  accounts: [{ id: 'card', type: 'credit' }, { id: 'cc', type: 'checking' }],
  transactions: [
    ...Array.from({ length: 20 }, (_, i) => ({ id: `q${i}`, accountId: 'card', date: '2026-12-01', description: 'JARAGUA JARAGUA', cat: 'Outros', amount: 15.60, status: 'efetivado', needsIdentification: true })),
    ...Array.from({ length: 12 }, (_, i) => ({ id: `x${i}`, accountId: 'card', date: '2026-11-01', description: 'JARAGUA JARAGUA', cat: 'Transporte', amount: 15.60, status: 'efetivado' }))
  ],
  contasPagar: [], userRules: [], userCategories: [], savingsGoals: [], budgets: {}, copilotActions: [], copilotAudit: [], copilotPreferences: []
});

test('fila x prévia: mesma contagem/total; só itens da fila mudam', () => {
  const s = jaraguaStore();
  const r = runCopilotRead(s, 'identify_next', {});
  assert.equal(r.data.count, 20); assert.equal(r.data.total, 312);
  const intent = parseCopilotIntent('identifique "JARAGUA JARAGUA" como Pedágio');
  assert.equal(intent.args.identification, true);
  const a = proposeCopilotAction(s, intent.tool, intent.args, 'u');
  assert.equal(a.preview.count, 20); assert.equal(a.preview.total, 312);
  confirmCopilotAction(s, a.id, { userId: 'u', confirmationText: 'CONFIRMAR 20' });
  assert.equal(s.transactions.filter((t) => t.cat === 'Pedágio').length, 20);
  assert.equal(s.transactions.filter((t) => t.cat === 'Transporte').length, 12);
  undoCopilotAction(s, a.id, { userId: 'u' });
  assert.equal(s.transactions.filter((t) => t.cat === 'Outros').length, 20);
  // Recategorizar pelo termo continua atingindo todos os 32.
  const s2 = jaraguaStore();
  const all = parseCopilotIntent('recategorize "JARAGUA JARAGUA" para Pedágio');
  const a2 = proposeCopilotAction(s2, all.tool, all.args, 'u');
  assert.equal(a2.preview.count, 32); assert.equal(a2.preview.total, 499.20);
});

test('despesa de cartão não recebe categoria de receita', () => {
  const s = jaraguaStore();
  const r = runCopilotRead(s, 'identify_next', {});
  assert.equal(r.data.direction, 'expense');
  const labels = r.interactiveActions.map((a) => a.label);
  assert.ok(labels.includes('Pedágio'));
  assert.ok(!labels.some((l) => /PIX Recebido|Reembolso|Transferência Recebida/.test(l)));
  const bad = parseCopilotIntent('identifique "JARAGUA JARAGUA" como PIX Recebido');
  assert.throws(() => proposeCopilotAction(s, bad.tool, bad.args, 'u'), /saídas \(despesa\)/);
  assert.equal(s.transactions[0].cat, 'Outros');
});

test('composta natural vira um cartão pending com botões; incompleta não executa parcial', () => {
  for (const prompt of [
    'defina o orçamento de Supermercado em R$ 800 e cadastre uma conta a pagar Luz de R$ 150',
    'defina o orçamento de Supermercado em R$ 800\ncadastre uma conta a pagar Luz de R$ 150',
    'defina o orçamento de Supermercado em R$ 800; cadastre uma conta a pagar Luz de R$ 150; lembre que prefiro resumo curto'
  ]) {
    const i = parseCopilotIntent(prompt);
    assert.equal(i.tool, 'composite_action', prompt);
    const s = jaraguaStore();
    const a = proposeCopilotAction(s, i.tool, i.args, 'u');
    assert.equal(publicCopilotAction(a).status, 'pending');
    assert.ok(publicCopilotAction(a).requiresTypedConfirmation);
    const { action } = cancelCopilotAction(s, a.id, { userId: 'u' });
    assert.equal(action.status, 'cancelled');
    assert.equal(s.budgets.Supermercado, undefined); assert.equal(s.contasPagar.length, 0);
  }
  assert.equal(parseCopilotIntent('defina o orçamento de Supermercado em R$ 800; faça algo aí').tool, 'needs_clarity');
  assert.equal(parseCopilotIntent('lembre que prefiro resumo curto e direto').tool, 'remember_preference');
  const chat = fs.readFileSync(new URL('../assets/js/fiflow-ai-chat.js', import.meta.url), 'utf8');
  assert.match(chat, /data-copilot-type="confirm"[^>]*>Confirmar e executar/);
  assert.match(chat, /data-copilot-type="cancel"[^>]*>Cancelar/);
});

test('cancelar não duplica o cartão de prévia', () => {
  const chat = fs.readFileSync(new URL('../assets/js/fiflow-ai-chat.js', import.meta.url), 'utf8');
  const send = chat.slice(chat.indexOf('async function sendCopilotAction'), chat.indexOf('function renderChips'));
  assert.match(send, /msg\.copilotAction = data\.copilotAction/);
  assert.match(send, /copilotAction: null/);
  assert.doesNotMatch(send, /copilotAction: data\.copilotAction \|\| null/);
  assert.match(chat, /renderedActionIds/);
});
