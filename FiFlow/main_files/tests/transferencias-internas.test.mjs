import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { normalizePluggyTransaction, DEFAULT_USER_RULES } from '../api/_lib/categorizer.js';

const require = createRequire(import.meta.url);
const S = require('../assets/js/fiflow-selectors.js');
const REF = new Date('2026-12-24T15:00:00Z');

function store(transactions) {
  return {
    accounts: [
      { id: 'acc-a', name: 'Conta A', bank: 'Banco A', type: 'checking' },
      { id: 'acc-b', name: 'Conta B', bank: 'Banco B', type: 'checking' }
    ],
    transactions
  };
}

test('flag estrutural exclui de receita/despesa mesmo com categoria genérica', () => {
  const model = S.buildNormalizedModel(store([
    { id: 'r1', contaId: 'acc-a', data: '2026-12-05', period: '2026-12', amount: 5000, descricao: 'SALARIO', cat: 'Salário', status: 'efetivado' },
    { id: 'd1', contaId: 'acc-a', data: '2026-12-06', period: '2026-12', amount: -1000, descricao: 'ALUGUEL', cat: 'Aluguel', status: 'efetivado' },
    { id: 'x1', contaId: 'acc-a', data: '2026-12-10', period: '2026-12', amount: -5819.36, descricao: 'PIX ENVIADO', cat: 'Outros', status: 'efetivado', isTransfer: true },
    { id: 'x2', contaId: 'acc-b', data: '2026-12-10', period: '2026-12', amount: 5819.36, descricao: 'PIX RECEBIDO', cat: 'Outros Recebimentos', status: 'efetivado', transferPairId: 'par-1' }
  ]), REF);
  assert.equal(S.getReceitaMes(model, '2026-12', REF), 5000);
  assert.equal(S.getDespesaMes(model, '2026-12', REF), 1000);
  const neutras = model.lancamentos.filter((l) => l.id.startsWith('x'));
  assert.ok(neutras.every((l) => l.tipo === 'transferencia' && l.flowType === 'neutral' && l.isTransfer));
});

test('grafia fora da lista exata (sem acento/caixa) também é neutra no legado sem flag', () => {
  assert.equal(S.isTransferTransaction({ cat: 'transferencia recebida' }), true);
  assert.equal(S.isTransferTransaction({ cat: 'TRANSFERÊNCIA  ENVIADA' }), true);
  assert.equal(S.isTransferTransaction({ cat: 'Pagamento de fatura' }), true);
  assert.equal(S.isTransferTransaction({ cat: 'Supermercado' }), false);
  assert.equal(S.isTransferTransaction({ cat: 'Outros', relatedAccountId: 'acc-b' }), true);
});

test('par débito/crédito entre contas próprias vira transferência estrutural', () => {
  const model = S.buildNormalizedModel(store([
    { id: 'o1', contaId: 'acc-a', data: '2026-12-10', period: '2026-12', amount: -2000, descricao: 'PIX ENVIADO', cat: 'Outros', status: 'efetivado' },
    { id: 'i1', contaId: 'acc-b', data: '2026-12-11', period: '2026-12', amount: 2000, descricao: 'PIX RECEBIDO', cat: 'PIX Recebido', status: 'efetivado' }
  ]), REF);
  assert.ok(model.lancamentos.every((l) => l.isTransfer && l.tipo === 'transferencia'));
  assert.equal(S.getReceitaMes(model, '2026-12', REF), 0);
  assert.equal(S.getDespesaMes(model, '2026-12', REF), 0);
});

test('salário e aluguel de mesmo valor não viram transferência', () => {
  const model = S.buildNormalizedModel(store([
    { id: 'r1', contaId: 'acc-a', data: '2026-12-05', period: '2026-12', amount: 2000, descricao: 'PIX SALARIO EMPRESA', cat: 'Salário', status: 'efetivado' },
    { id: 'd1', contaId: 'acc-b', data: '2026-12-05', period: '2026-12', amount: -2000, descricao: 'PIX ALUGUEL', cat: 'Aluguel', status: 'efetivado' }
  ]), REF);
  assert.ok(model.lancamentos.every((l) => !l.isTransfer));
  assert.equal(S.getReceitaMes(model, '2026-12', REF), 2000);
  assert.equal(S.getDespesaMes(model, '2026-12', REF), 2000);
});

test('categorizador sem padrão pessoal RODRIGO; mesmo documento continua transferência', () => {
  const src = readFileSync(new URL('../api/_lib/categorizer.js', import.meta.url), 'utf8');
  assert.ok(!/RODRIGO|MAGALHAES/i.test(src));
  assert.ok(!DEFAULT_USER_RULES.some((r) => /RODRIGO/i.test(r.pattern)));

  const account = { id: 'acc-a', type: 'checking' };
  const deTerceiro = normalizePluggyTransaction({
    id: 'p1', date: '2026-12-10', amount: 500, description: 'PIX RECEBIDO RODRIGO SILVA',
    paymentData: {
      payer: { name: 'RODRIGO SILVA', documentNumber: { value: '11111111111' } },
      receiver: { name: 'TITULAR', documentNumber: { value: '22222222222' } }
    }
  }, account, []);
  assert.equal(deTerceiro.isTransfer, false);

  const propria = normalizePluggyTransaction({
    id: 'p2', date: '2026-12-10', amount: 500, description: 'PIX RECEBIDO QUALQUER NOME',
    paymentData: {
      payer: { name: 'QUALQUER NOME', documentNumber: { value: '22222222222' } },
      receiver: { name: 'QUALQUER NOME', documentNumber: { value: '22222222222' } }
    }
  }, account, []);
  assert.equal(propria.isTransfer, true);
  assert.equal(propria.cat, 'Transferência Recebida');
});
