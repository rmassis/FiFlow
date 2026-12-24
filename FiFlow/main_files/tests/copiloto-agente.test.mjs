// Copiloto agente: leitura direta, escrita só com prévia + confirmação,
// idempotência, desfazer, stale recusado, Pluggy protegido, isolamento.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCopilotIntent, runCopilotRead, proposeCopilotAction,
  confirmCopilotAction, cancelCopilotAction, undoCopilotAction,
  buildCopilotPreview, isPluggyProtected
} from '../api/_lib/copilot-agent.js';

function makeStore() {
  return {
    accounts: [{ id: 'acc1', name: 'Conta', bank: 'Banco', type: 'checking', initialBalance: 1000 }],
    transactions: [
      { id: 't1', accountId: 'acc1', date: '2026-12-10', period: '2026-12', description: 'HOSTINGER.COM', cat: 'Outros', amount: -62.31, openFinance: true, pluggyTransactionId: 'p1' },
      { id: 't2', accountId: 'acc1', date: '2026-11-10', period: '2026-11', description: 'HOSTINGER.COM', cat: 'Outros', amount: -62.31, openFinance: true, pluggyTransactionId: 'p2' },
      { id: 't3', accountId: 'acc1', date: '2026-12-05', period: '2026-12', description: 'SALARIO', cat: 'Salário', amount: 8000 },
      { id: 't4', accountId: 'acc1', date: '2026-12-06', period: '2026-12', description: 'Mercado manual', cat: 'Supermercado', amount: -200, operationType: 'MANUAL' },
      { id: 't5', accountId: 'acc1', date: '2026-12-07', period: '2026-12', description: 'Editado a mao HOSTINGER', cat: 'Restaurante', amount: -10, userEditedCat: true }
    ],
    contasPagar: [{ id: 'cp1', descricao: 'Luz', valor: 210.5, vencimento: '2026-12-20', status: 'aberta', recorrencia: 'mensal', pagamentosPorData: {} }],
    userRules: [], userCategories: [], savingsGoals: [], budgets: { Supermercado: 600 },
    copilotActions: [], copilotAudit: []
  };
}

test('intenções pt-BR de leitura e escrita', () => {
  assert.equal(parseCopilotIntent('resumo do mês').tool, 'summary');
  assert.equal(parseCopilotIntent('quanto gastei com Uber?').tool, 'search_transactions');
  assert.equal(parseCopilotIntent('contas a pagar').tool, 'bills');
  assert.equal(parseCopilotIntent('pendências para organizar').tool, 'pendencies');
  assert.deepEqual(parseCopilotIntent('recategorize "Hostinger" para "Assinaturas Digitais"').args.pattern, 'Hostinger');
  assert.equal(parseCopilotIntent('defina o orçamento de Supermercado em R$ 800').args.monthlyLimit, 800);
  assert.equal(parseCopilotIntent('marque a conta Luz como paga').tool, 'update_bill_status');
  assert.equal(parseCopilotIntent('pague o boleto no banco').tool, 'forbidden');
  assert.equal(parseCopilotIntent('conecte meu banco').tool, 'forbidden');
});

test('leitura usa dados reais sem mutar', () => {
  const store = makeStore();
  const before = JSON.stringify(store.transactions);
  const s = runCopilotRead(store, 'summary', {});
  assert.match(s.reply, /Sobrou/);
  const b = runCopilotRead(store, 'bills', {});
  assert.match(b.reply, /Luz/);
  assert.equal(JSON.stringify(store.transactions), before);
});

test('prévia não muta dados financeiros; confirmação executa uma vez; undo restaura', () => {
  const store = makeStore();
  const action = proposeCopilotAction(store, 'recategorize_pattern',
    { pattern: 'HOSTINGER', category: 'Assinaturas Digitais', createRule: true }, 'user-1');
  assert.equal(action.preview.count, 2, 'editado à mão fora do lote');
  assert.equal(action.preview.requiresTypedConfirmation, 'CONFIRMAR 2');
  assert.equal(store.transactions[0].cat, 'Outros', 'prévia não muta');
  assert.throws(() => confirmCopilotAction(store, action.id, { userId: 'user-1' }), /CONFIRMAR 2/);
  const { action: done } = confirmCopilotAction(store, action.id, { userId: 'user-1', confirmationText: 'CONFIRMAR 2' });
  assert.equal(done.status, 'executed');
  assert.equal(store.transactions[0].cat, 'Assinaturas Digitais');
  assert.equal(store.transactions[4].cat, 'Restaurante', 'manual preservado');
  assert.equal(store.userRules.length, 1);
  const again = confirmCopilotAction(store, action.id, { userId: 'user-1', confirmationText: 'CONFIRMAR 2' });
  assert.equal(again.idempotent, true);
  undoCopilotAction(store, action.id, { userId: 'user-1' });
  assert.equal(store.transactions[0].cat, 'Outros');
  assert.equal(store.userRules.length, 0);
  assert.ok(store.copilotAudit.length >= 3);
});

test('stale: base mudou desde a prévia, nada executa', () => {
  const store = makeStore();
  const action = proposeCopilotAction(store, 'set_budget', { category: 'Supermercado', monthlyLimit: 800 }, 'user-1');
  store.budgets.Supermercado = 999;
  assert.throws(() => confirmCopilotAction(store, action.id, { userId: 'user-1' }), /mudaram desde a prévia/);
  assert.equal(store.budgets.Supermercado, 999);
});

test('isolamento: outro usuário não confirma/cancela/desfaz', () => {
  const store = makeStore();
  const action = proposeCopilotAction(store, 'create_category', { name: 'Pets da Família' }, 'user-1');
  assert.throws(() => confirmCopilotAction(store, action.id, { userId: 'user-2' }), /outro usuário/);
  assert.throws(() => cancelCopilotAction(store, action.id, { userId: 'user-2' }), /outro usuário/);
  cancelCopilotAction(store, action.id, { userId: 'user-1' });
  assert.equal(store.userCategories.length, 0);
});

test('soft-delete nunca exclui Pluggy e tem desfazer', () => {
  const store = makeStore();
  assert.equal(isPluggyProtected(store.transactions[0]), true);
  const preview = buildCopilotPreview(store, 'soft_delete_transaction', { query: 'HOSTINGER' });
  assert.equal(preview.count, 1, 'só o manual/editado, Pluggy protegido fora');
  const action = proposeCopilotAction(store, 'soft_delete_transaction', { query: 'Mercado manual' }, 'user-1');
  confirmCopilotAction(store, action.id, { userId: 'user-1', confirmationText: 'CONFIRMAR 1' });
  assert.ok(store.transactions[3].deletedAt);
  undoCopilotAction(store, action.id, { userId: 'user-1' });
  assert.equal(store.transactions[3].deletedAt, undefined);
});

test('conta a pagar: marcar paga e desfazer; ambiguidade recusa', () => {
  const store = makeStore();
  const action = proposeCopilotAction(store, 'update_bill_status', { query: 'Luz', status: 'paga' }, 'user-1');
  confirmCopilotAction(store, action.id, { userId: 'user-1' });
  assert.equal(store.contasPagar[0].status, 'paga');
  undoCopilotAction(store, action.id, { userId: 'user-1' });
  assert.equal(store.contasPagar[0].status, 'aberta');
  store.contasPagar.push({ id: 'cp2', descricao: 'Luz da loja', valor: 90, vencimento: '2026-12-21', status: 'aberta' });
  assert.throws(() => proposeCopilotAction(store, 'update_bill_status', { query: 'Luz', status: 'paga' }, 'user-1'), /mais específico/);
});

test('criar lançamento manual, conta, categoria, meta e orçamento com undo', () => {
  const store = makeStore();
  for (const [tool, args] of [
    ['create_transaction', { type: 'expense', amount: 50, description: 'Padaria', category: 'Padaria' }],
    ['create_bill', { description: 'Internet', amount: 119.9, dueDate: '2027-01-10' }],
    ['create_category', { name: 'Filhos Escola' }],
    ['create_goal', { name: 'Reserva', targetAmount: 10000 }],
    ['set_budget', { category: 'Restaurante', monthlyLimit: 400 }]
  ]) {
    const a = proposeCopilotAction(store, tool, args, 'user-1');
    confirmCopilotAction(store, a.id, { userId: 'user-1' });
    assert.equal(a.status, 'executed', tool);
    undoCopilotAction(store, a.id, { userId: 'user-1' });
    assert.equal(a.status, 'undone', tool);
  }
  assert.equal(store.transactions.length, 5);
  assert.equal(store.contasPagar.length, 1);
  assert.equal(store.budgets.Restaurante, undefined);
});
