-- FiFlow — Rollback de 20261228_rls_dedupe_policies.sql
-- Recria as policies redundantes removidas, com os predicados exatos
-- registrados no snapshot pré-migração (policies.json da auditoria).

BEGIN;

CREATE POLICY "Users can manage their own accounts"
  ON public.accounts FOR ALL
  USING ((auth.uid())::text = user_id)
  WITH CHECK ((auth.uid())::text = user_id);

CREATE POLICY "Users can manage their own bank_connections"
  ON public.bank_connections FOR ALL
  USING ((auth.uid())::text = user_id)
  WITH CHECK ((auth.uid())::text = user_id);

CREATE POLICY "Users can manage their own transactions"
  ON public.transactions FOR ALL
  USING ((auth.uid())::text = user_id)
  WITH CHECK ((auth.uid())::text = user_id);

CREATE POLICY "Users can manage their own fiflow_stores"
  ON public.fiflow_stores FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Usuário acessa próprio fiflow_store"
  ON public.fiflow_stores FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

COMMIT;
