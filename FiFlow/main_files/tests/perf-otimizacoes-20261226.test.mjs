import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const S = require('../assets/js/fiflow-selectors.js');
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

function synthTxs(n = 1781) {
  const txs = [];
  for (let i = 0; i < n; i++) {
    const m = i % 220;
    txs.push({
      id: 't' + i,
      description: `COMPRA CARTAO DEB MC LOJA EXEMPLO ${m} SAO PAULO BRA`,
      cat: 'Compras', tipo: 'despesa', flowType: 'expense',
      amount: -(10 + m), signedDisplayAmount: -(10 + m),
      date: `2026-${String(1 + (i % 12)).padStart(2, '0')}-10`,
      grupoParcelaId: i % 3 ? null : 'g' + (i % 90)
    });
  }
  return txs;
}

test('perf: cleanBankDescription memoizado e idêntico', () => {
  const a = S.cleanBankDescription('COMPRA CARTAO DEB MC NETFLIX.COM SAO PAULO BRA');
  const b = S.cleanBankDescription('COMPRA CARTAO DEB MC NETFLIX.COM SAO PAULO BRA');
  assert.deepEqual(a, b);
  const txs = synthTxs();
  const t0 = performance.now();
  for (const t of txs) S.cleanBankDescription(t.description);
  const ms = performance.now() - t0;
  assert.ok(ms < 50, `clean x1781 levou ${ms}ms`);
});

test('perf: detectFinancialLeak página 25 sem O(perPage*N) repetido', () => {
  const txs = synthTxs();
  const first = txs.slice(0, 25).map((t) => S.detectFinancialLeak(t, txs));
  assert.equal(first.filter(Boolean).length, 25);
  const t0 = performance.now();
  const second = txs.slice(25, 50).map((t) => S.detectFinancialLeak(t, txs));
  const ms = performance.now() - t0;
  assert.equal(second.filter(Boolean).length, 25);
  assert.ok(ms < 250, `leak warm 25 levou ${ms}ms`);
});

test('perf: detectFinancialLeak recorrência exige 2 meses distintos (sem contar o próprio)', () => {
  const base = { cat: 'Compras', tipo: 'despesa', flowType: 'expense', amount: -50, signedDisplayAmount: -50, description: 'LOJA UNICA XYZ' };
  const one = [{ ...base, id: 'a', date: '2026-01-10' }];
  assert.equal(S.detectFinancialLeak(one[0], one), null);
  const two = [...one, { ...base, id: 'b', date: '2026-02-10' }];
  assert.equal(S.detectFinancialLeak(two[0], two), null);
  const three = [...two, { ...base, id: 'c', date: '2026-03-10' }];
  assert.equal(S.detectFinancialLeak(three[0], three)?.type, 'subscription');
});

test('perf: buildTransactionDisplayRows 1 passada, mesmo resultado', () => {
  const txs = synthTxs();
  const gruposMap = new Map();
  for (let g = 0; g < 90; g++) gruposMap.set('g' + g, { parcelas: txs.filter((t) => t.grupoParcelaId === 'g' + g) });
  const t0 = performance.now();
  const rows = S.buildTransactionDisplayRows(txs, { gruposMap });
  const ms = performance.now() - t0;
  assert.ok(rows.length > 1000);
  assert.ok(rows.filter((r) => r.rowType === 'installment_group').every((r) => r.matchingParcelas.length > 0));
  assert.ok(ms < 50, `displayRows levou ${ms}ms`);
});

test('perf: build remove peso morto, versiona tudo, defer seguro, immutable', () => {
  const build = read('build-vercel.mjs');
  assert.match(build, /ASSET_VERSION = '\d+\.\d+/);
  assert.ok(build.includes('d3'));
  assert.ok(build.includes('quill'));
  assert.match(build, /card-slider/);
  assert.match(build, /data-aos/);
  assert.match(build, /lastInlineEnd/);
  assert.match(build, /fonts\.gstatic\.com/);
  const vercel = JSON.parse(read('vercel.json'));
  const immutable = vercel.headers.find((h) => JSON.stringify(h).includes('immutable'));
  assert.ok(immutable, 'header immutable ausente');
  assert.equal(vercel.functions['api/store.js'].maxDuration, 60);
  assert.equal(vercel.functions['api/pluggy.js'].maxDuration, 60);
});

test('perf: busca debounce+searchKey, boot sem re-render, capabilities TTL', () => {
  const data = read('assets/js/fiflow-data.js');
  assert.match(data, /searchKey:/);
  assert.match(data, /searchDebounce/);
  assert.match(data, /storeFingerprint/);
  assert.match(data, /If-None-Match/);
  const chat = read('assets/js/fiflow-ai-chat.js');
  assert.match(chat, /force \? 60000 : 800/);
});

test('perf: backend save 1 chamada/hash, categories in, guard projeção, pluggy timeout, etag', () => {
  const supa = read('api/_lib/supabase.js');
  assert.match(supa, /return=representation/);
  assert.match(supa, /hashStoreData/);
  assert.match(supa, /_authCache/);
  const db = read('api/_lib/db-persistence.js');
  assert.match(db, /name=in\./);
  assert.match(db, /runPatchPool/);
  assert.match(db, /sectionUnchanged/);
  const guard = read('api/_lib/account-ownership-guard.js');
  assert.match(guard, /accounts:data->accounts/);
  assert.ok(!guard.includes('select=user_id,data'), 'guard ainda baixa data completo');
  const pluggy = read('api/_lib/pluggy.js');
  assert.match(pluggy, /AbortSignal\.timeout/);
  assert.ok(!pluggy.includes('await fetch('), 'fetch Pluggy sem timeout');
  const store = read('api/store.js');
  assert.match(store, /ETag/);
  assert.match(store, /Server-Timing/);
  assert.match(store, /304/);
});
