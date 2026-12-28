-- 20261228_user_id_uuid_fk.sql
-- Unifica user_id text -> uuid nas 16 projeções legadas e adiciona as FKs
-- restantes para auth.users(id), completando a integridade referencial
-- iniciada em 20261228_user_fk_cascade.sql (6 tabelas uuid).
--
-- Auditoria prévia (28/12/2026, sistema vazio pós-reset):
-- - As 16 tabelas estavam vazias; qualquer valor futuro é um auth UUID.
-- - DEFAULT_USER_ID (api/_lib/supabase.js) é o UUID legado do antigo
--   titular, usado SOMENTE em comparações (regras padrão do titular,
--   continuidade de assinatura legada) e na leitura do perfil local —
--   nenhum write de projeção usa esse id sem autenticação. O modo local
--   do front vive em localStorage e não persiste nas projeções sem auth
--   (POST /api/store sem auth = 401), logo a FK não quebra o modo local.
-- - As policies RLS comparavam (auth.uid())::text = user_id; com a coluna
--   uuid elas são recriadas como auth.uid() = user_id na mesma transação.
--
-- ON DELETE: CASCADE nas projeções do usuário (mesmo padrão das 6 tabelas
-- uuid já migradas); plan_access_grants também CASCADE (grant é do usuário;
-- eventos Asaas já usam SET NULL na própria tabela de eventos).

BEGIN;

-- Guarda: aborta se existir qualquer user_id não conversível para uuid.
DO $$
DECLARE t text; n int;
BEGIN
  FOREACH t IN ARRAY ARRAY['accounts','bank_connections','budgets','categories',
    'categorization_rules','financial_goals','financial_xray_snapshots',
    'plan_access_grants','proactive_insights','recurring_bills','savings_vault',
    'synced_transactions','transactions','user_profiles','user_settings',
    'user_subscriptions'] LOOP
    EXECUTE format('SELECT count(*) FROM public.%I WHERE user_id IS NOT NULL AND user_id !~* %L', t,
      '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') INTO n;
    IF n > 0 THEN RAISE EXCEPTION 'user_id nao-uuid em %: % linhas', t, n; END IF;
  END LOOP;
END $$;

-- 1) Remove as policies que dependem da comparação text.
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

-- 2) Converte o tipo.
ALTER TABLE public.accounts              ALTER COLUMN user_id TYPE uuid USING user_id::uuid;
ALTER TABLE public.bank_connections      ALTER COLUMN user_id TYPE uuid USING user_id::uuid;
ALTER TABLE public.budgets               ALTER COLUMN user_id TYPE uuid USING user_id::uuid;
ALTER TABLE public.categories            ALTER COLUMN user_id TYPE uuid USING user_id::uuid;
ALTER TABLE public.categorization_rules  ALTER COLUMN user_id TYPE uuid USING user_id::uuid;
ALTER TABLE public.financial_goals       ALTER COLUMN user_id TYPE uuid USING user_id::uuid;
ALTER TABLE public.financial_xray_snapshots ALTER COLUMN user_id TYPE uuid USING user_id::uuid;
ALTER TABLE public.plan_access_grants    ALTER COLUMN user_id TYPE uuid USING user_id::uuid;
ALTER TABLE public.proactive_insights    ALTER COLUMN user_id TYPE uuid USING user_id::uuid;
ALTER TABLE public.recurring_bills       ALTER COLUMN user_id TYPE uuid USING user_id::uuid;
ALTER TABLE public.savings_vault         ALTER COLUMN user_id TYPE uuid USING user_id::uuid;
ALTER TABLE public.synced_transactions   ALTER COLUMN user_id TYPE uuid USING user_id::uuid;
ALTER TABLE public.transactions          ALTER COLUMN user_id TYPE uuid USING user_id::uuid;
ALTER TABLE public.user_profiles         ALTER COLUMN user_id TYPE uuid USING user_id::uuid;
ALTER TABLE public.user_settings         ALTER COLUMN user_id TYPE uuid USING user_id::uuid;
ALTER TABLE public.user_subscriptions    ALTER COLUMN user_id TYPE uuid USING user_id::uuid;

-- 3) FKs restantes para auth.users.
ALTER TABLE public.accounts             ADD CONSTRAINT accounts_user_id_fk             FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.bank_connections     ADD CONSTRAINT bank_connections_user_id_fk     FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.budgets              ADD CONSTRAINT budgets_user_id_fk              FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.categories           ADD CONSTRAINT categories_user_id_fk           FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.categorization_rules ADD CONSTRAINT categorization_rules_user_id_fk FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.financial_goals      ADD CONSTRAINT financial_goals_user_id_fk      FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.financial_xray_snapshots ADD CONSTRAINT financial_xray_snapshots_user_id_fk FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.plan_access_grants   ADD CONSTRAINT plan_access_grants_user_id_fk   FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.proactive_insights   ADD CONSTRAINT proactive_insights_user_id_fk   FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.recurring_bills      ADD CONSTRAINT recurring_bills_user_id_fk      FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.savings_vault        ADD CONSTRAINT savings_vault_user_id_fk        FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.synced_transactions  ADD CONSTRAINT synced_transactions_user_id_fk  FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.transactions         ADD CONSTRAINT transactions_user_id_fk         FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.user_profiles        ADD CONSTRAINT user_profiles_user_id_fk        FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.user_settings        ADD CONSTRAINT user_settings_user_id_fk        FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.user_subscriptions   ADD CONSTRAINT user_subscriptions_user_id_fk   FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- 4) Recria as policies já comparando uuid com uuid.
CREATE POLICY tenant_isolation_accounts ON public.accounts FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY tenant_isolation_bank_connections ON public.bank_connections FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY tenant_isolation_budgets ON public.budgets FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY tenant_isolation_categories ON public.categories FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY tenant_isolation_categorization_rules ON public.categorization_rules FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY tenant_isolation_financial_goals ON public.financial_goals FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users manage own xray snapshots" ON public.financial_xray_snapshots FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY users_read_own_plan_grants ON public.plan_access_grants FOR SELECT USING (auth.uid() = user_id OR lower(coalesce(auth.jwt() ->> 'email', '')) = lower(user_email));
CREATE POLICY "Users manage own proactive insights" ON public.proactive_insights FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users manage own recurring bills" ON public.recurring_bills FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "Users manage own savings vault" ON public.savings_vault FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY tenant_isolation_synced_transactions ON public.synced_transactions FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY tenant_isolation_transactions ON public.transactions FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY tenant_isolation_user_profiles ON public.user_profiles FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY tenant_isolation_user_settings ON public.user_settings FOR ALL USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY users_read_own_subscription ON public.user_subscriptions FOR SELECT USING (auth.uid() = user_id);

COMMIT;
