import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const insights = require('../assets/js/fiflow-insights.js');

let seq = 0;
function tx(data, descricao, valor, categoriaId) {
  seq += 1;
  return {
    id: `t${seq}`,
    data,
    period: data.slice(0, 7),
    descricao,
    description: descricao,
    categoriaId,
    cat: categoriaId,
    valor,
    tipo: 'despesa',
    status: 'efetivado',
    isTransfer: false,
    contaId: 'acc1'
  };
}

function dupes(lancamentos) {
  const model = {
    today: { year: 2026, month: 12, day: 24, iso: '2026-12-24', period: '2026-12' },
    lancamentos,
    contas: [{ id: 'acc1' }],
    contasPagar: [],
    orcamentos: []
  };
  return insights.detectDuplicateOrIncreasedCharges(model)
    .filter((i) => i.type === 'duplicate_charge');
}

test('pedágio com mesmo valor em dias diferentes não é duplicidade', () => {
  const r = dupes([
    tx('2026-12-20', 'PEDAGIO SEM PARAR', 12.40, 'Pedágio'),
    tx('2026-12-22', 'PEDAGIO SEM PARAR', 12.40, 'Pedágio'),
    tx('2026-12-23', 'PEDAGIO SEM PARAR', 12.40, 'Pedágio')
  ]);
  assert.equal(r.length, 0);
});

test('Uber com mesmo valor em dias diferentes não é duplicidade', () => {
  const r = dupes([
    tx('2026-12-21', 'UBER *TRIP', 18.90, 'Uber / 99 / Táxi'),
    tx('2026-12-23', 'UBER *TRIP', 18.90, 'Uber / 99 / Táxi')
  ]);
  assert.equal(r.length, 0);
});

test('pedágio/Uber no mesmo dia com mesmo valor continua alerta de duplicidade', () => {
  const r = dupes([
    tx('2026-12-23', 'PEDAGIO SEM PARAR', 12.40, 'Pedágio'),
    tx('2026-12-23', 'PEDAGIO SEM PARAR', 12.40, 'Pedágio'),
    tx('2026-12-22', 'UBER *TRIP', 18.90, 'Uber / 99 / Táxi'),
    tx('2026-12-22', 'UBER *TRIP', 18.90, 'Uber / 99 / Táxi')
  ]);
  assert.equal(r.length, 2);
  assert.ok(r.every((i) => i.metrics.diffDays === 0));
  assert.ok(r.every((i) => i.message.includes('no mesmo dia')));
});

test('cobrança comum repetida em até 7 dias continua duplicidade; fora da janela, não', () => {
  const dentro = dupes([
    tx('2026-12-20', 'LOJA EXEMPLO', 99.90, 'Compras Online'),
    tx('2026-12-23', 'LOJA EXEMPLO', 99.90, 'Compras Online')
  ]);
  assert.equal(dentro.length, 1);

  const fora = dupes([
    tx('2026-12-10', 'LOJA EXEMPLO', 99.90, 'Compras Online'),
    tx('2026-12-20', 'LOJA EXEMPLO', 99.90, 'Compras Online')
  ]);
  assert.equal(fora.length, 0);
});
