// tests/store-incremental-default-20261228.test.mjs
// Fase A (região + contrato incremental padrão):
// - funções Vercel em sfo1 (Supabase fica em us-west-1);
// - página de transações vinda da projeção relacional validada contra
//   a store, com fallback legado automático em erro/divergência;
// - front: boot = summary + 1ª página, hidratação progressiva em
//   segundo plano, escrita bloqueada sobre store parcial e rollback
//   documentado para o legado.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  resolveRelationalTxPage,
  storeTxExtKey,
  applyStoreReadContractWithSource,
  parseStoreReadQuery
} from '../api/_lib/store-read-contract.js';

const vercel = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const storeSrc = readFileSync(new URL('../api/store.js', import.meta.url), 'utf8');
const dataSrc = readFileSync(new URL('../assets/js/fiflow-data.js', import.meta.url), 'utf8');
const buildSrc = readFileSync(new URL('../build-vercel.mjs', import.meta.url), 'utf8');

function txs(n, kind = 'local') {
  return Array.from({ length: n }, (_, i) => kind === 'pluggy'
    ? { id: `s${i}`, pluggyTransactionId: `px-${i}`, amount: -i, date: '2026-12-01' }
    : { id: `t${i}`, amount: -i, date: '2026-12-01' });
}
function relRows(list) {
  return list.map((t) => ({ pluggy_transaction_id: storeTxExtKey(t), transaction_date: t.date }));
}

test('vercel: todas as funções da API em sfo1 (rollback = iad1)', () => {
  const fns = Object.entries(vercel.functions || {});
  assert.ok(fns.length >= 10);
  for (const [name, cfg] of fns) {
    assert.deepEqual(cfg.regions, ['sfo1'], `${name} deve rodar em sfo1`);
  }
});

test('asset: ASSET_VERSION definido e >= 3.28 (contrato incremental padrão)', () => {
  const m = buildSrc.match(/ASSET_VERSION = '(\d+)\.(\d+)'/);
  assert.ok(m, 'ASSET_VERSION deve estar definido no build');
  const [major, minor] = [Number(m[1]), Number(m[2])];
  assert.ok(major > 3 || (major === 3 && minor >= 28),
    `ASSET_VERSION ${major}.${minor} deve ser >= 3.28 (Fase A)`);
});

test('relacional: página validada usa objetos da store na ordem do banco', () => {
  const store = txs(10);
  const pageRows = relRows([store[9], store[8], store[7]]);
  const out = resolveRelationalTxPage(store, { rows: pageRows, total: 10 }, { txLimit: 3, txOffset: 0 });
  assert.equal(out.source, 'relational-db-page');
  assert.deepEqual(out.transactions.map((t) => t.id), ['t9', 't8', 't7']);
});

test('relacional: pluggy usa pluggyTransactionId como chave', () => {
  const store = txs(4, 'pluggy');
  const out = resolveRelationalTxPage(store, { rows: relRows(store.slice(0, 2)), total: 4 }, { txLimit: 2, txOffset: 0 });
  assert.equal(out.source, 'relational-db-page');
  assert.equal(out.transactions[0].pluggyTransactionId, 'px-0');
});

test('relacional: divergência de total cai no legado', () => {
  const store = txs(10);
  const out = resolveRelationalTxPage(store, { rows: relRows(store.slice(0, 3)), total: 9 }, { txLimit: 3, txOffset: 0 });
  assert.equal(out.source, 'store-jsonb-fallback');
  assert.equal(out.transactions, null);
});

test('relacional: soft-deletado/demo na store cai no legado', () => {
  const store = txs(5);
  store[2] = { ...store[2], deletedAt: '2026-12-01T00:00:00Z' };
  const out = resolveRelationalTxPage(store, { rows: relRows(store.slice(0, 2)), total: 5 }, { txLimit: 2, txOffset: 0 });
  assert.equal(out.source, 'store-jsonb-fallback');
});

test('relacional: erro/sem resposta e chave ausente caem no legado', () => {
  const store = txs(5);
  assert.equal(resolveRelationalTxPage(store, null, { txLimit: 2 }).source, 'store-jsonb-fallback');
  const bad = { rows: [{ pluggy_transaction_id: 'nao-existe', transaction_date: '2026-12-01' }], total: 5 };
  assert.equal(resolveRelationalTxPage(store, bad, { txLimit: 1, txOffset: 0 }).source, 'store-jsonb-fallback');
});

test('servidor: store.js pede a página relacional e marca a fonte', () => {
  assert.match(storeSrc, /fetchRelationalTransactionsPage\(user\.id/);
  assert.match(storeSrc, /resolveRelationalTxPage\(payload\.transactions, relPage, readQuery\)/);
  assert.match(storeSrc, /'store-jsonb-fallback'/);
  const out = applyStoreReadContractWithSource({ transactions: txs(3) }, parseStoreReadQuery({}), 'store-jsonb-fallback');
  assert.equal(out._readContract.source, 'store-jsonb-fallback');
});

test('front: boot pede summary + primeira página e não espera o resto', () => {
  assert.match(dataSrc, /fetchStoreReadPage\(\{ view: 'summary' \}\)/);
  const bootIdx = dataSrc.indexOf('async function fetchStoreIncremental()');
  const boot = dataSrc.slice(bootIdx, bootIdx + 2600);
  assert.match(boot, /_incrementalPartial: true/);
  assert.match(boot, /startFullHydration\(bootStore, first\);/);
  assert.doesNotMatch(boot, /await startFullHydration/);
});

test('front: hidratação remonta, recacheia e reidrata a página', () => {
  assert.match(dataSrc, /fiflow:store-hydrated/);
  assert.match(dataSrc, /delete store\._incrementalPartial/);
  assert.match(dataSrc, /ensureFullStore/);
});

test('front: salvar a partir de store parcial é bloqueado até hidratar', () => {
  const saveIdx = dataSrc.indexOf('async function saveStoreMutation');
  const save = dataSrc.slice(saveIdx, saveIdx + 700);
  assert.match(save, /isStorePartial\(updatedStore\)/);
  assert.match(save, /await ensureFullStore\(\)/);
});

test('front: rollback documentado desliga o incremental', () => {
  assert.match(dataSrc, /fiflow_incremental_read='0'/);
  assert.match(dataSrc, /FIFLOW_INCREMENTAL_READ=false/);
  assert.match(dataSrc, /fiflow_legacy_read=1/);
});
