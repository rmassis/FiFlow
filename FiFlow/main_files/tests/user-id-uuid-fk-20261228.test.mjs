// tests/user-id-uuid-fk-20261228.test.mjs
// Contrato da migração 20261228_user_id_uuid_fk: as 16 projeções legadas
// com user_id text viram uuid, ganham FK para auth.users e têm as policies
// recriadas comparando uuid com uuid. Rollback precisa existir e reverter
// os três movimentos.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const mig = readFileSync(new URL('../supabase/migrations/20261228_user_id_uuid_fk.sql', import.meta.url), 'utf8');
const rollback = readFileSync(new URL('../supabase/migrations/20261228_user_id_uuid_fk.rollback.sql', import.meta.url), 'utf8');

const TABLES = ['accounts', 'bank_connections', 'budgets', 'categories',
  'categorization_rules', 'financial_goals', 'financial_xray_snapshots',
  'plan_access_grants', 'proactive_insights', 'recurring_bills', 'savings_vault',
  'synced_transactions', 'transactions', 'user_profiles', 'user_settings',
  'user_subscriptions'];

test('migração cobre exatamente as 16 tabelas text restantes', () => {
  assert.equal(TABLES.length, 16);
  for (const t of TABLES) {
    assert.match(mig, new RegExp(`ALTER TABLE public\\.${t}\\s+ALTER COLUMN user_id TYPE uuid USING user_id::uuid;`), t);
    assert.match(mig, new RegExp(`ADD CONSTRAINT ${t}_user_id_fk\\s+FOREIGN KEY \\(user_id\\) REFERENCES auth\\.users\\(id\\) ON DELETE CASCADE`), t);
  }
});

test('guarda anti-valor-não-uuid presente e transacional', () => {
  assert.match(mig, /BEGIN;/);
  assert.match(mig, /COMMIT;/);
  assert.match(mig, /RAISE EXCEPTION 'user_id nao-uuid em %/);
});

test('policies são derrubadas antes e recriadas como auth.uid() = user_id', () => {
  const dropIdx = mig.indexOf('DROP POLICY IF EXISTS tenant_isolation_transactions');
  const alterIdx = mig.indexOf('ALTER TABLE public.transactions');
  assert.ok(dropIdx > -1 && alterIdx > dropIdx, 'drop da policy precede o ALTER TYPE');
  assert.match(mig, /CREATE POLICY tenant_isolation_transactions ON public\.transactions FOR ALL USING \(auth\.uid\(\) = user_id\) WITH CHECK \(auth\.uid\(\) = user_id\);/);
  assert.match(mig, /CREATE POLICY users_read_own_plan_grants ON public\.plan_access_grants FOR SELECT USING \(auth\.uid\(\) = user_id OR/);
  assert.match(mig, /CREATE POLICY users_read_own_subscription ON public\.user_subscriptions FOR SELECT USING \(auth\.uid\(\) = user_id\);/);
  assert.ok(!/CREATE POLICY[^;]*::text = user_id/.test(mig), 'nenhuma policy nova compara ::text');
});

test('rollback reverte tipo, FKs e policies das 16 tabelas', () => {
  for (const t of TABLES) {
    assert.match(rollback, new RegExp(`ALTER TABLE public\\.${t}\\s+ALTER COLUMN user_id TYPE text USING user_id::text;`), t);
    assert.match(rollback, new RegExp(`DROP CONSTRAINT IF EXISTS ${t}_user_id_fk`), t);
  }
  assert.match(rollback, /\(auth\.uid\(\)\)::text = user_id/);
});
