// tests/store-read-contract-20261228.test.mjs
// Contrato incremental de leitura do store (v1): legado intacto sem
// parâmetros, resumo leve, paginação por cursor e cliente opt-in no front.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  STORE_READ_CONTRACT_VERSION,
  encodeTxCursor,
  decodeTxCursor,
  parseStoreReadQuery,
  applyStoreReadContract
} from '../api/_lib/store-read-contract.js';

const storeSrc = readFileSync(new URL('../api/store.js', import.meta.url), 'utf8');
const dataSrc = readFileSync(new URL('../assets/js/fiflow-data.js', import.meta.url), 'utf8');

function payload(n) {
  return { transactions: Array.from({ length: n }, (_, i) => ({ id: i })), accounts: [], meta: {} };
}

test('cursor: roundtrip e rejeição de cursor inválido', () => {
  assert.equal(decodeTxCursor(encodeTxCursor(1500)), 1500);
  assert.equal(decodeTxCursor(''), 0);
  assert.equal(decodeTxCursor(undefined), 0);
  assert.throws(() => decodeTxCursor('!!!'), (e) => e.statusCode === 400);
  const wrongVersion = Buffer.from(JSON.stringify({ v: 99, o: 1 })).toString('base64url');
  assert.throws(() => decodeTxCursor(wrongVersion), (e) => e.statusCode === 400);
});

test('parse: default é o legado; limites são clampados', () => {
  assert.deepEqual(parseStoreReadQuery({}), { view: 'full', txLimit: null, txOffset: 0 });
  assert.equal(parseStoreReadQuery({ view: 'summary' }).view, 'summary');
  assert.equal(parseStoreReadQuery({ view: 'qualquer' }).view, 'full');
  assert.equal(parseStoreReadQuery({ txLimit: '99999' }).txLimit, 1000);
  assert.equal(parseStoreReadQuery({ txLimit: '0' }).txLimit, null);
  assert.equal(parseStoreReadQuery({ txLimit: 'abc' }).txLimit, null);
});

test('legado: sem parâmetros, devolve tudo e só adiciona _readContract', () => {
  const out = applyStoreReadContract(payload(7), parseStoreReadQuery({}));
  assert.equal(out.transactions.length, 7);
  assert.deepEqual(out._readContract, {
    version: STORE_READ_CONTRACT_VERSION, view: 'full',
    transactionsTotal: 7, transactionsReturned: 7, nextCursor: null
  });
});

test('summary: zera transações e informa o total', () => {
  const out = applyStoreReadContract(payload(42), parseStoreReadQuery({ view: 'summary' }));
  assert.deepEqual(out.transactions, []);
  assert.equal(out._readContract.transactionsTotal, 42);
  assert.equal(out._readContract.transactionsReturned, 0);
});

test('paginação: fatias completas, sem buracos nem repetições', () => {
  const p = payload(1250);
  const seen = [];
  let cursor = null;
  let pages = 0;
  do {
    const out = applyStoreReadContract(p, { view: 'full', txLimit: 500, txOffset: decodeTxCursor(cursor) });
    seen.push(...out.transactions.map((t) => t.id));
    cursor = out._readContract.nextCursor;
    pages++;
  } while (cursor);
  assert.equal(pages, 3);
  assert.deepEqual(seen, Array.from({ length: 1250 }, (_, i) => i));
});

test('servidor aplica o contrato antes do ETag/stringify', () => {
  const applyIdx = storeSrc.indexOf('parseStoreReadQuery(req.query || {})');
  const stringifyIdx = storeSrc.indexOf('JSON.stringify(contractedPayload)');
  assert.ok(applyIdx > -1 && stringifyIdx > applyIdx);
  assert.match(storeSrc, /applyStoreReadContractWithSource\(payload, readQuery/);
});

test('front: cliente exposto e incremental ligado por padrão (Fase A)', () => {
  assert.match(dataSrc, /global\.FiFlowStoreRead = \{/);
  assert.match(dataSrc, /fetchSummary: \(\) => fetchStoreReadPage\(\{ view: 'summary' \}\)/);
  assert.match(dataSrc, /if \(!syncPluggy && isIncrementalReadEnabled\(\)\) \{\s*return fetchStoreIncremental\(\);\s*\}/);
  // Padrão Fase A com rollback documentado:
  assert.match(dataSrc, /flag === '0'\) return false/);
  assert.match(dataSrc, /fiflow_legacy_read/);
  assert.match(dataSrc, /return true; \/\/ padrão Fase A/);
});
