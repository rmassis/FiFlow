import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePaginationParams, paginatedPath, DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT } from '../api/_lib/pagination.js';

const mig = readFileSync(new URL('../supabase/migrations/20261228_scale_indexes.sql', import.meta.url), 'utf8');
const rollback = readFileSync(new URL('../supabase/migrations/20261228_scale_indexes.rollback.sql', import.meta.url), 'utf8');
const dbp = readFileSync(new URL('../api/_lib/db-persistence.js', import.meta.url), 'utf8');
const load = readFileSync(new URL('./load/scale-load.mjs', import.meta.url), 'utf8');

const INDEXES = [
  'synced_transactions_user_date_idx', 'synced_transactions_local_tx_idx',
  'raw_transactions_user_date_idx', 'transactions_user_pluggy_idx',
  'accounts_user_active_idx', 'accounts_item_idx', 'accounts_user_pluggy_idx',
  'bank_connections_standby_purge_idx', 'pluggy_webhook_events_received_idx',
  'asaas_webhook_events_received_idx', 'budgets_user_period_idx',
  'financial_goals_user_achieved_idx'
];
test('migração de escala cria só índices faltantes, com rollback 1:1', () => {
  for (const name of INDEXES) {
    assert.match(mig, new RegExp(`create index if not exists ${name}`), name);
    assert.match(rollback, new RegExp(`drop index if exists public\\.${name}`), name);
  }
  // já existiam — não podem ser recriados
  assert.doesNotMatch(mig, /create index if not exists idx_transactions_user_date/);
  assert.doesNotMatch(mig, /synced_transactions_identity_composite/);
});

test('parsePaginationParams: padrão seguro, teto e cursor retrocompatível', () => {
  assert.deepEqual(parsePaginationParams({}), { limit: DEFAULT_PAGE_LIMIT, offset: 0 });
  assert.deepEqual(parsePaginationParams({ limit: '50', offset: '100' }), { limit: 50, offset: 100 });
  assert.equal(parsePaginationParams({ limit: '999999' }).limit, MAX_PAGE_LIMIT);
  assert.equal(parsePaginationParams({ cursor: '200' }).offset, 200);
  assert.deepEqual(parsePaginationParams({ limit: '-1', offset: 'x' }), { limit: DEFAULT_PAGE_LIMIT, offset: 0 });
});

test('paginatedPath: order determinístico + limit/offset', () => {
  assert.equal(paginatedPath('/transactions?user_id=eq.u', { limit: 1000, offset: 2000 }),
    '/transactions?user_id=eq.u&order=id.asc&limit=1000&offset=2000');
  assert.equal(paginatedPath('/accounts?user_id=eq.u', { order: null }),
    '/accounts?user_id=eq.u&limit=1000&offset=0');
});

test('db-persistence: varreduras paginadas usam paginatedPath e listas têm teto', () => {
  assert.match(dbp, /paginatedPath\(`\/transactions\?user_id=eq\./);
  assert.match(dbp, /paginatedPath\(`\/synced_transactions\?user_id=eq\./);
  assert.match(dbp, /pluggy_transaction_id=in\.\(\$\{encodeURIComponent\(quoted\)\}\)&select=[^`]*&limit=500`/);
});

test('script de carga é sintético e recusa produção', () => {
  assert.match(load, /fiflow\\\.com\\\.br\|supabase\\\.co/);
  assert.match(load, /RECUSADO: teste de carga proibido contra produção/);
  assert.match(load, /10000/);
});
