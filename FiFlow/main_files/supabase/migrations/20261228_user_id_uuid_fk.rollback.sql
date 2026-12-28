-- Rollback de 20261228_user_id_uuid_fk.sql
-- Reverte user_id uuid -> text nas 16 projeções, remove as FKs criadas e
-- restaura as policies com a comparação (auth.uid())::text = user_id.
-- ATENÇÃO: só rode com as tabelas vazias ou com valores uuid em texto;
-- qualquer outro conteúdo em user_id impede a volta para FK (não há FK no
-- estado anterior, então a conversão em si nunca falha).

BEGIN;

DROP POLICY IF EXISTS tenant_isolation_accounts ON public.accounts;
DROP POLICY IF EXISTS tenant_isolation_bank_connections ON public.bank_connections;
DROP POLICY IF EXISTS tenant_isolation_budgets ON public.budgets;
DROP POLICY IF EXISTS tenant_isolation_categories ON public.categories;
DROP POLICY IF EXISTS tenant_isolation_categorization_rules ON public.categorization_rules;
DROP POLICY IF EXISTS tenant_isolation_financial_goals ON public.financial_goals;
DROP POLICY IF EXISTS "Users manage own xray snapshots" ON public.financial_xray_snapshots;
DROP POLICY IF EXISTS users_read_own_plan_grants ON public.plan_access_grants;
DROP POLICY IF EXISTS "Users manage own proactive insights" ON public.proactive_insights;
DROP POLICY IF EXISTS "Users manage own recurring bills" ON public.recurring_bills;
DROP POLICY IF EXISTS "Users manage own savings vault" ON public.savings_vault;
DROP POLICY IF EXISTS tenant_isolation_synced_transactions ON public.synced_transactions;
DROP POLICY IF EXISTS tenant_isolation_transactions ON public.transactions;
DROP POLICY IF EXISTS tenant_isolation_user_profiles ON public.user_profiles;
DROP POLICY IF EXISTS tenant_isolation_user_settings ON public.user_settings;
DROP POLICY IF EXISTS users_read_own_subscription ON public.user_subscriptions;

ALTER TABLE public.accounts             DROP CONSTRAINT IF EXISTS accounts_user_id_fk;
ALTER TABLE public.bank_connections     DROP CONSTRAINT IF EXISTS bank_connections_user_id_fk;
ALTER TABLE public.budgets              DROP CONSTRAINT IF EXISTS budgets_user_id_fk;
ALTER TABLE public.categories           DROP CONSTRAINT IF EXISTS categories_user_id_fk;
ALTER TABLE public.categorization_rules DROP CONSTRAINT IF EXISTS categorization_rules_user_id_fk;
ALTER TABLE public.financial_goals      DROP CONSTRAINT IF EXISTS financial_goals_user_id_fk;
ALTER TABLE public.financial_xray_snapshots DROP CONSTRAINT IF EXISTS financial_xray_snapshots_user_id_fk;
ALTER TABLE public.plan_access_grants   DROP CONSTRAINT IF EXISTS plan_access_grants_user_id_fk;
ALTER TABLE public.proactive_insights   DROP CONSTRAINT IF EXISTS proactive_insights_user_id_fk;
ALTER TABLE public.recurring_bills      DROP CONSTRAINT IF EXISTS recurring_bills_user_id_fk;
ALTER TABLE public.savings_vault        DROP CONSTRAINT IF EXISTS savings_vault_user_id_fk;
ALTER TABLE public.synced_transactions  DROP CONSTRAINT IF EXISTS synced_transactions_user_id_fk;
ALTER TABLE public.transactions         DROP CONSTRAINT IF EXISTS transactions_user_id_fk;
ALTER TABLE public.user_profiles        DROP CONSTRAINT IF EXISTS user_profiles_user_id_fk;
ALTER TABLE public.user_settings        DROP CONSTRAINT IF EXISTS user_settings_user_id_fk;
ALTER TABLE public.user_subscriptions   DROP CONSTRAINT IF EXISTS user_subscriptions_user_id_fk;

ALTER TABLE public.accounts              ALTER COLUMN user_id TYPE text USING user_id::text;
ALTER TABLE public.bank_connections      ALTER COLUMN user_id TYPE text USING user_id::text;
ALTER TABLE public.budgets               ALTER COLUMN user_id TYPE text USING user_id::text;
ALTER TABLE public.categories            ALTER COLUMN user_id TYPE text USING user_id::text;
ALTER TABLE public.categorization_rules  ALTER COLUMN user_id TYPE text USING user_id::text;
ALTER TABLE public.financial_goals       ALTER COLUMN user_id TYPE text USING user_id::text;
ALTER TABLE public.financial_xray_snapshots ALTER COLUMN user_id TYPE text USING user_id::text;
ALTER TABLE public.plan_access_grants    ALTER COLUMN user_id TYPE text USING user_id::text;
ALTER TABLE public.proactive_insights    ALTER COLUMN user_id TYPE text USING user_id::text;
ALTER TABLE public.recurring_bills       ALTER COLUMN user_id TYPE text USING user_id::text;
ALTER TABLE public.savings_vault         ALTER COLUMN user_id TYPE text USING user_id::text;
ALTER TABLE public.synced_transactions   ALTER COLUMN user_id TYPE text USING user_id::text;
ALTER TABLE public.transactions          ALTER COLUMN user_id TYPE text USING user_id::text;
ALTER TABLE public.user_profiles         ALTER COLUMN user_id TYPE text USING user_id::text;
ALTER TABLE public.user_settings         ALTER COLUMN user_id TYPE text USING user_id::text;
ALTER TABLE public.user_subscriptions    ALTER COLUMN user_id TYPE text USING user_id::text;

CREATE POLICY tenant_isolation_accounts ON public.accounts FOR ALL USING ((auth.uid())::text = user_id) WITH CHECK ((auth.uid())::text = user_id);
CREATE POLICY tenant_isolation_bank_connections ON public.bank_connections FOR ALL USING ((auth.uid())::text = user_id) WITH CHECK ((auth.uid())::text = user_id);
CREATE POLICY tenant_isolation_budgets ON public.budgets FOR ALL USING ((auth.uid())::text = user_id) WITH CHECK ((auth.uid())::text = user_id);
CREATE POLICY tenant_isolation_categories ON public.categories FOR ALL USING ((auth.uid())::text = user_id) WITH CHECK ((auth.uid())::text = user_id);
CREATE POLICY tenant_isolation_categorization_rules ON public.categorization_rules FOR ALL USING ((auth.uid())::text = user_id) WITH CHECK ((auth.uid())::text = user_id);
CREATE POLICY tenant_isolation_financial_goals ON public.financial_goals FOR ALL USING ((auth.uid())::text = user_id) WITH CHECK ((auth.uid())::text = user_id);
CREATE POLICY "Users manage own xray snapshots" ON public.financial_xray_snapshots FOR ALL USING ((auth.uid())::text = user_id) WITH CHECK ((auth.uid())::text = user_id);
CREATE POLICY users_read_own_plan_grants ON public.plan_access_grants FOR SELECT USING (((auth.uid())::text = user_id) OR (lower(COALESCE((auth.jwt() ->> 'email'::text), ''::text)) = lower(user_email))));
CREATE POLICY "Users manage own proactive insights" ON public.proactive_insights FOR ALL USING ((auth.uid())::text = user_id) WITH CHECK ((auth.uid())::text = user_id);
CREATE POLICY "Users manage own recurring bills" ON public.recurring_bills FOR ALL USING ((auth.uid())::text = user_id) WITH CHECK ((auth.uid())::text = user_id);
CREATE POLICY "Users manage own savings vault" ON public.savings_vault FOR ALL USING ((auth.uid())::text = user_id) WITH CHECK ((auth.uid())::text = user_id);
CREATE POLICY tenant_isolation_synced_transactions ON public.synced_transactions FOR ALL USING ((auth.uid())::text = user_id) WITH CHECK ((auth.uid())::text = user_id);
CREATE POLICY tenant_isolation_transactions ON public.transactions FOR ALL USING ((auth.uid())::text = user_id) WITH CHECK ((auth.uid())::text = user_id);
CREATE POLICY tenant_isolation_user_profiles ON public.user_profiles FOR ALL USING ((auth.uid())::text = user_id) WITH CHECK ((auth.uid())::text = user_id);
CREATE POLICY tenant_isolation_user_settings ON public.user_settings FOR ALL USING ((auth.uid())::text = user_id) WITH CHECK ((auth.uid())::text = user_id);
CREATE POLICY users_read_own_subscription ON public.user_subscriptions FOR SELECT USING ((auth.uid())::text = user_id);

COMMIT;
