-- FiFlow — Deduplicação de policies RLS redundantes (2026-12-28)
-- Contexto: auditoria RLS de 28/12/2026 encontrou policies permissivas
-- DUPLICADAS (mesmo predicado auth.uid() = user_id, FOR ALL) em 4 tabelas:
--   accounts:          "Users can manage their own accounts" (public)
--                      + tenant_isolation_accounts (authenticated)
--   bank_connections:  "Users can manage their own bank_connections" (public)
--                      + tenant_isolation_bank_connections (authenticated)
--   transactions:      "Users can manage their own transactions" (public)
--                      + tenant_isolation_transactions (authenticated)
--   fiflow_stores:     "Users can manage their own fiflow_stores" (public)
--                      + "Usuário acessa próprio fiflow_store" (authenticated)
--                      + tenant_isolation_fiflow_stores (authenticated)
-- Policies permissivas são combinadas por OR: remover a cópia não altera o
-- acesso efetivo. As cópias removidas são as de role "public" (que inclui
-- anon, mas auth.uid() é NULL para anon — acesso efetivo zero) e a cópia
-- legada de fiflow_stores. Permanece, em cada tabela, a policy
-- tenant_isolation_* (authenticated, mesmo predicado e WITH CHECK).
-- O backend usa a chave secret (service_role, BYPASSRLS) e não é afetado.
-- Rollback: 20261228_rls_dedupe_policies.rollback.sql.

BEGIN;

DROP POLICY IF EXISTS "Users can manage their own accounts" ON public.accounts;
DROP POLICY IF EXISTS "Users can manage their own bank_connections" ON public.bank_connections;
DROP POLICY IF EXISTS "Users can manage their own transactions" ON public.transactions;
DROP POLICY IF EXISTS "Users can manage their own fiflow_stores" ON public.fiflow_stores;
DROP POLICY IF EXISTS "Usuário acessa próprio fiflow_store" ON public.fiflow_stores;

COMMIT;
