import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const S = require('../assets/js/fiflow-selectors.js');
const SP = require('../assets/js/fiflow-spaces.js');
const REF = new Date('2026-12-24T15:00:00Z');

function baseStore(extra = {}) {
  return {
    accounts: [
      { id: 'acc-casa', name: 'Conta Casa', bank: 'Banco A', type: 'checking' },
      { id: 'acc-neg', name: 'Conta Negócio', bank: 'Banco B', type: 'checking' }
    ],
    transactions: [
      { id: 'r1', contaId: 'acc-casa', data: '2026-12-05', period: '2026-12', amount: 5000, descricao: 'SALARIO', cat: 'Salário', status: 'efetivado' },
      { id: 'd1', contaId: 'acc-casa', data: '2026-12-06', period: '2026-12', amount: -1000, descricao: 'ALUGUEL', cat: 'Aluguel', status: 'efetivado' },
      { id: 'r2', contaId: 'acc-neg', data: '2026-12-07', period: '2026-12', amount: 3000, descricao: 'PIX CLIENTE', cat: 'Freelance / Renda Extra', status: 'efetivado' },
      { id: 'd2', contaId: 'acc-neg', data: '2026-12-08', period: '2026-12', amount: -200, descricao: 'DAS MEI', cat: 'DAS / MEI / Simples Nacional', status: 'efetivado' }
    ],
    contasPagar: [
      { id: 'cp1', descricao: 'Aluguel', valor: 1000, vencimento: '2026-12-20', categoriaId: 'Aluguel', contaId: 'acc-casa', status: 'aberta' },
      { id: 'cp2', descricao: 'DAS', valor: 82.05, vencimento: '2026-12-20', categoriaId: 'DAS / MEI / Simples Nacional', contaId: '', status: 'aberta' }
    ],
    orcamentos: [
      { id: 'orc1', categoriaId: 'Supermercado', mes: 'recorrente', valorLimite: 1500 },
      { id: 'orc2', categoriaId: 'DAS / MEI / Simples Nacional', mes: 'recorrente', valorLimite: 100 }
    ],
    ...extra
  };
}

test('sem atribuição, tudo cai em Casa e totais atuais são preservados', () => {
  const store = baseStore();
  const model = S.buildNormalizedModel(store, REF);
  const resumo = SP.summarizeSpaces(model, store, { period: '2026-12' });
  assert.equal(resumo.casa.receita, S.getReceitaMes(model, '2026-12', REF));
  assert.equal(resumo.casa.despesa, S.getDespesaMes(model, '2026-12', REF));
  assert.equal(resumo.casa.receita, 8000);
  assert.equal(resumo.casa.despesa, 1200);
  assert.equal(resumo.negocio.receita, 0);
  assert.equal(resumo.negocio.despesa, 0);
  assert.equal(resumo.negocio.temContas, false); // contas existem, mas sem atribuição são da Casa
  assert.equal(resumo.casa.contasCount, 2);
  assert.equal(resumo.negocio.contasCount, 0);
});

test('conta atribuída ao Negócio move seus lançamentos; override do lançamento vence', () => {
  const store = baseStore();
  const { store: next } = SP.applySpacesUpdate(store, { op: 'set-account-space', accountId: 'acc-neg', spaceId: 'negocio' });
  let model = S.buildNormalizedModel(next, REF);
  let resumo = SP.summarizeSpaces(model, next, { period: '2026-12' });
  assert.equal(resumo.casa.receita, 5000);
  assert.equal(resumo.negocio.receita, 3000);
  assert.equal(resumo.negocio.despesa, 200);
  assert.equal(resumo.negocio.sobrou, 2800);
  // total geral não muda
  assert.equal(resumo.casa.receita + resumo.negocio.receita, S.getReceitaMes(model, '2026-12', REF));

  const { store: next2 } = SP.applySpacesUpdate(next, { op: 'set-tx-space', txId: 'r2', spaceId: 'casa' });
  model = S.buildNormalizedModel(next2, REF);
  resumo = SP.summarizeSpaces(model, next2, { period: '2026-12' });
  assert.equal(resumo.casa.receita, 8000);
  assert.equal(resumo.negocio.receita, 0);
  const tx = model.lancamentos.find((l) => l.id === 'r2');
  const accountsById = new Map(model.contas.map((c) => [String(c.id), c]));
  assert.deepEqual(SP.getTxSpace(tx, next2, accountsById), { spaceId: 'casa', source: 'lancamento' });
});

test('escopo PF/PJ explícito existente vale como espaço; auto-sugestão não move nada', () => {
  const store = baseStore({ txScopesMap: { r2: 'pj' } });
  const model = S.buildNormalizedModel(store, REF);
  const resumo = SP.summarizeSpaces(model, store, { period: '2026-12' });
  assert.equal(resumo.negocio.receita, 3000);
  // d2 tem cara de PJ (DAS MEI) mas sem decisão explícita continua em Casa
  assert.equal(resumo.casa.despesa, 1200);
  assert.equal(resumo.negocio.despesa, 0);
});

test('ponte de retirada é neutra dos dois lados, sem dupla contagem', () => {
  let store = baseStore();
  store = SP.applySpacesUpdate(store, { op: 'set-account-space', accountId: 'acc-neg', spaceId: 'negocio' }).store;
  const before = S.buildNormalizedModel(store, REF);
  const receitaAntes = S.getReceitaMes(before, '2026-12', REF);
  const despesaAntes = S.getDespesaMes(before, '2026-12', REF);

  store = SP.applySpacesUpdate(store, {
    op: 'create-bridge', amount: 1500, date: '2026-12-10', kind: 'retirada'
  }).store;
  const model = S.buildNormalizedModel(store, REF);
  assert.equal(S.getReceitaMes(model, '2026-12', REF), receitaAntes);
  assert.equal(S.getDespesaMes(model, '2026-12', REF), despesaAntes);

  const resumo = SP.summarizeSpaces(model, store, { period: '2026-12' });
  assert.equal(resumo.negocio.receita, 3000);
  assert.equal(resumo.negocio.despesa, 200);
  assert.equal(resumo.negocio.ponteSaida, 1500);
  assert.equal(resumo.negocio.sobrouAposPonte, 1300);
  assert.equal(resumo.casa.receita, 5000);
  assert.equal(resumo.casa.ponteEntrada, 1500);
  assert.equal(resumo.casa.sobrouAposPonte, 5500);

  const ponte = model.lancamentos.find((l) => SP.isBridgeTx(l));
  assert.ok(ponte);
  assert.equal(ponte.tipo, 'transferencia');
  assert.match(SP.bridgeLabel(ponte, 'casa', store), /Retirada do dono/);
  // ponte aparece na visão dos dois espaços
  assert.ok(SP.filterModelBySpace(model, store, 'casa').lancamentos.some((l) => l.id === ponte.id));
  assert.ok(SP.filterModelBySpace(model, store, 'negocio').lancamentos.some((l) => l.id === ponte.id));
});

test('marcar transferência existente como ponte tira de receita/despesa; desmarcar restaura', () => {
  const store = baseStore();
  store.transactions.push({
    id: 'x1', contaId: 'acc-neg', data: '2026-12-11', period: '2026-12',
    amount: -900, descricao: 'PIX PARA CONTA PESSOAL', cat: 'Outros', status: 'efetivado'
  });
  let model = S.buildNormalizedModel(store, REF);
  assert.equal(S.getDespesaMes(model, '2026-12', REF), 2100);

  const marked = SP.applySpacesUpdate(store, { op: 'mark-bridge', txId: 'x1' }).store;
  model = S.buildNormalizedModel(marked, REF);
  assert.equal(S.getDespesaMes(model, '2026-12', REF), 1200);
  const resumo = SP.summarizeSpaces(model, marked, { period: '2026-12' });
  assert.equal(resumo.negocio.ponteSaida, 900);
  assert.equal(resumo.casa.ponteEntrada, 900);

  const unmarked = SP.applySpacesUpdate(marked, { op: 'unmark-bridge', txId: 'x1' }).store;
  model = S.buildNormalizedModel(unmarked, REF);
  assert.equal(S.getDespesaMes(model, '2026-12', REF), 2100);
});

test('filtro por espaço: contas, contas a pagar e orçamentos (categoria DAS é Negócio)', () => {
  let store = baseStore();
  store = SP.applySpacesUpdate(store, { op: 'set-account-space', accountId: 'acc-neg', spaceId: 'negocio' }).store;
  const model = S.buildNormalizedModel(store, REF);
  const negocio = SP.filterModelBySpace(model, store, 'negocio');
  assert.deepEqual(negocio.contas.map((c) => c.id), ['acc-neg']);
  assert.deepEqual(negocio.contasPagar.map((b) => b.id), ['cp2']);
  assert.deepEqual(negocio.orcamentos.map((o) => o.id), ['orc2']);
  const casa = SP.filterModelBySpace(model, store, 'casa');
  assert.deepEqual(casa.contasPagar.map((b) => b.id), ['cp1']);
  assert.deepEqual(casa.orcamentos.map((o) => o.id), ['orc1']);

  // remapear categoria muda orçamento/conta a pagar sem tocar lançamento
  const remapped = SP.applySpacesUpdate(store, {
    op: 'set-category-space', categoriaId: 'Supermercado', spaceId: 'negocio'
  }).store;
  const model2 = S.buildNormalizedModel(remapped, REF);
  assert.deepEqual(
    SP.filterModelBySpace(model2, remapped, 'negocio').orcamentos.map((o) => o.id).sort(),
    ['orc1', 'orc2']
  );
});

test('persistência: espaço sobrevive a JSON round-trip (store/sync) sem perda', () => {
  let store = baseStore();
  store = SP.applySpacesUpdate(store, { op: 'set-account-space', accountId: 'acc-neg', spaceId: 'negocio' }).store;
  store = SP.applySpacesUpdate(store, { op: 'set-tx-space', txId: 'd1', spaceId: 'negocio' }).store;
  store = SP.applySpacesUpdate(store, { op: 'create-bridge', amount: 500, date: '2026-12-12' }).store;

  const revived = JSON.parse(JSON.stringify(store));
  const model = S.buildNormalizedModel(revived, REF);
  const resumo = SP.summarizeSpaces(model, revived, { period: '2026-12' });
  assert.equal(resumo.negocio.receita, 3000);
  assert.equal(resumo.negocio.despesa, 1200); // DAS 200 + aluguel movido 1000
  assert.equal(resumo.negocio.ponteSaida, 500);
  assert.equal(resumo.casa.ponteEntrada, 500);
  assert.equal(model.spaces.accountMap['acc-neg'], 'negocio');
});

test('applySpacesUpdate valida entrada e nunca apaga entidade', () => {
  const store = baseStore();
  assert.throws(
    () => SP.applySpacesUpdate(store, { op: 'set-account-space', accountId: 'nada', spaceId: 'negocio' }),
    (err) => err.code === 'CONTA_NAO_ENCONTRADA'
  );
  assert.throws(
    () => SP.applySpacesUpdate(store, { op: 'create-bridge', amount: 0 }),
    (err) => err.code === 'ENTRADA_INVALIDA'
  );
  assert.throws(
    () => SP.applySpacesUpdate(store, { op: 'apagar-tudo' }),
    (err) => err.code === 'OPERACAO_INVALIDA'
  );
  const { store: next } = SP.applySpacesUpdate(store, { op: 'set-tx-space', txId: 'r1', spaceId: null });
  assert.equal(next.transactions.length, store.transactions.length);
  assert.equal(next.accounts.length, store.accounts.length);
});

test('Hoje: ação primeiro (atrasadas, vencendo, identificação, negócio sem contas)', () => {
  const store = baseStore();
  store.contasPagar[0].vencimento = '2026-12-01'; // atrasada em 24/12
  store.contasPagar[1].vencimento = '2026-12-28'; // vence em 4 dias
  store.transactions.push({
    id: 'q1', contaId: 'acc-casa', data: '2026-12-15', period: '2026-12',
    amount: -50, descricao: 'MP.FULANO', cat: 'Outros', status: 'efetivado', needsIdentification: true
  });
  const model = S.buildNormalizedModel(store, REF);
  const actions = SP.buildHojeActions(model, store, { period: '2026-12' });
  assert.deepEqual(actions.map((a) => a.kind), [
    'contas-atrasadas', 'contas-vencendo', 'identificacao', 'negocio-sem-contas'
  ]);
  assert.equal(actions[0].total, 1000);
  assert.equal(actions[1].total, 82.05);
});
