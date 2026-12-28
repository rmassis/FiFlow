// Missão Malvo — Fase 1 (28/12/2026): limites novos Freemium 0 /
// Premium 1 / Pro 2 em TODAS as superfícies (backend, front do app,
// site) + migration de controle/idempotência + query administrativa.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  getPlanConfig,
  checkOpenFinanceConnectionAllowance,
  checkOpenFinanceSyncAllowance,
  OPEN_FINANCE_SYNC_RULE_REASON
} from '../api/_lib/plans-entitlements.js';

const now = new Date('2026-12-28T15:00:00Z');
const storeFor = (plan) => ({
  userProfile: { id: 'user-test' },
  subscription: { plan, status: 'active', billingCycle: 'monthly' },
  usage: {}
});

test('PLAN_CONFIGS: limites da Missão Malvo (0/1/2)', () => {
  assert.equal(getPlanConfig('freemium').limits.maxBankConnections, 0);
  assert.equal(getPlanConfig('premium').limits.maxBankConnections, 1);
  assert.equal(getPlanConfig('pro').limits.maxBankConnections, 2);
});

test('gate de conexão: Premium bloqueia a 2ª, Pro bloqueia a 3ª', () => {
  const premium = storeFor('premium');
  assert.equal(checkOpenFinanceConnectionAllowance(premium, 'user-test', 0, now).allowed, true);
  const p2 = checkOpenFinanceConnectionAllowance(premium, 'user-test', 1, now);
  assert.equal(p2.allowed, false);
  assert.equal(p2.limit, 1);
  assert.equal(p2.requiredPlan, 'pro');
  assert.match(p2.reason, /até 2 bancos\/cartões/);

  const pro = storeFor('pro');
  assert.equal(checkOpenFinanceConnectionAllowance(pro, 'user-test', 1, now).allowed, true);
  const pro3 = checkOpenFinanceConnectionAllowance(pro, 'user-test', 2, now);
  assert.equal(pro3.allowed, false);
  assert.equal(pro3.limit, 2);

  const free = checkOpenFinanceConnectionAllowance(storeFor('freemium'), 'user-test', 0, now);
  assert.equal(free.allowed, false);
  assert.equal(free.code, 'OPEN_FINANCE_LOCKED');
  assert.match(free.reason, /Premium \(1 conexão\) e Pro \(até 2 conexões\)/);
});

test('gate de sync usa a nova regra 1/2', () => {
  assert.match(OPEN_FINANCE_SYNC_RULE_REASON, /Premium \(1 conexão\) e Pro \(até 2 conexões\)/);
  const blocked = checkOpenFinanceSyncAllowance(storeFor('freemium'), 'user-test', now);
  assert.equal(blocked.allowed, false);
  assert.equal(checkOpenFinanceSyncAllowance(storeFor('premium'), 'user-test', now).allowed, true);
});

test('front do app (fiflow-plans.js) espelha 1/2 e o texto genérico', () => {
  const front = readFileSync(new URL('../assets/js/fiflow-plans.js', import.meta.url), 'utf8');
  assert.match(front, /maxBankConnections: 1/);
  assert.match(front, /maxBankConnections: 2/);
  assert.match(front, /Conexão automática via Open Finance \(1 banco\)/);
  assert.doesNotMatch(front, /até 3 conexões|até 6 conexões|maxBankConnections: [36][,\n]/);
});

test('migration de controle: tabelas, RLS, slot, idempotência', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261228_malvo_open_finance_control.sql', import.meta.url), 'utf8');
  assert.match(sql, /create table if not exists public\.open_finance_connections/);
  assert.match(sql, /create table if not exists public\.sync_runs/);
  assert.match(sql, /sync_slot smallint/);
  assert.match(sql, /last_transaction_cursor timestamptz/);
  assert.match(sql, /consecutive_failures int/);
  assert.match(sql, /open_finance_connections_owner_select/);
  assert.match(sql, /sync_runs_owner_select/);
  assert.match(sql, /add column if not exists external_id text/);
  assert.match(sql, /add column if not exists dedup_hash text/);
  assert.match(sql, /create unique index if not exists transactions_user_external_id_unique/);
  assert.match(sql, /where external_id is not null/);
});

test('query administrativa de monitoramento existe com custo R$ 4,00', () => {
  const q = readFileSync(new URL('../docs/malvo-monitoramento-mensal.sql', import.meta.url), 'utf8');
  assert.match(q, /4\.00/);
  assert.match(q, /open_finance_connections/);
  assert.match(q, /sync_runs/);
  assert.match(q, /acima_do_limite/);
});
