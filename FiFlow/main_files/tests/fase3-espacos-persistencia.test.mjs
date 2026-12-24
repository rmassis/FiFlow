import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { normalizeStoreShape } from '../api/_lib/openfinance-sync.js';

const require = createRequire(import.meta.url);
const SP = require('../assets/js/fiflow-spaces.js');
const SAFE = require('../assets/js/fiflow-safe-operations.js');

function store() {
  return {
    accounts: [
      { id: 'acc-casa', name: 'Conta Casa', bank: 'Banco A', type: 'checking' },
      { id: 'acc-neg', name: 'Conta Negócio', bank: 'Banco B', type: 'checking', spaceId: 'negocio' }
    ],
    transactions: [
      { id: 'r1', contaId: 'acc-casa', data: '2026-12-05', period: '2026-12', amount: 5000, descricao: 'SALARIO', cat: 'Salário', status: 'efetivado' },
      { id: 'r2', contaId: 'acc-neg', data: '2026-12-07', period: '2026-12', amount: 3000, descricao: 'PIX CLIENTE', cat: 'Freelance / Renda Extra', status: 'efetivado', spaceId: 'negocio', spaceSource: 'manual' }
    ],
    spaces: {
      version: 1,
      items: [{ id: 'casa', nome: 'Casa' }, { id: 'negocio', nome: 'Negócio' }],
      accountMap: { 'acc-neg': 'negocio' },
      txMap: { r2: 'negocio' },
      categoryMap: { 'DAS / MEI / Simples Nacional': 'negocio' }
    },
    txScopesMap: { r2: 'pj' }
  };
}

test('normalizeStoreShape (sync/leitura) preserva espaços, spaceId e ponte', () => {
  let s = store();
  s = SP.applySpacesUpdate(s, { op: 'create-bridge', amount: 800, date: '2026-12-10' }).store;
  const normalized = normalizeStoreShape(JSON.parse(JSON.stringify(s)), 'user-1');
  assert.equal(normalized.spaces.accountMap['acc-neg'], 'negocio');
  assert.equal(normalized.spaces.txMap.r2, 'negocio');
  assert.equal(normalized.accounts.find((a) => a.id === 'acc-neg').spaceId, 'negocio');
  assert.equal(normalized.transactions.find((t) => t.id === 'r2').spaceId, 'negocio');
  const ponte = normalized.transactions.find((t) => SP.isBridgeTx(t));
  assert.ok(ponte, 'ponte sobrevive à normalização');
  assert.equal(SP.bridgeAmount(ponte), 800);
  assert.equal(normalized.txScopesMap.r2, 'pj');
});

test('atribuir espaço não invalida prévia safe-ops; criar ponte invalida (base mudou)', () => {
  const s = store();
  const before = SAFE.baseFingerprint(s);

  const assigned = SP.applySpacesUpdate(s, { op: 'set-account-space', accountId: 'acc-casa', spaceId: 'casa' }).store;
  assert.equal(SAFE.baseFingerprint(assigned), before);

  const txAssigned = SP.applySpacesUpdate(s, { op: 'set-tx-space', txId: 'r1', spaceId: 'negocio' }).store;
  assert.equal(SAFE.baseFingerprint(txAssigned), before);

  const bridged = SP.applySpacesUpdate(s, { op: 'create-bridge', amount: 100, date: '2026-12-11' }).store;
  assert.notEqual(SAFE.baseFingerprint(bridged), before);
});

test('endpoint spaces-update existe no handler da store e usa leitura fresca', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../api/store.js', import.meta.url), 'utf8');
  assert.match(src, /action === 'spaces-update'/);
  assert.match(src, /getUserStore\(user\.id, true\)/);
  assert.match(src, /applySpacesUpdate\(currentStore, req\.body/);
  const mod = await import('../api/store.js');
  assert.equal(typeof mod.default, 'function');
});
