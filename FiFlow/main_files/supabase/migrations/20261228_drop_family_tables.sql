-- FiFlow — Remoção do cluster de tabelas do Plano Familiar não utilizado (2026-12-28)
-- Contexto: auditoria completa das 28 tabelas de public (28/12/2026).
-- family_groups, family_members e family_account_shares:
--   * 0 linhas nas três tabelas (contagem exata pré-drop);
--   * nenhuma referência em código vivo (app, site, APIs, testes) — apenas na
--     migração original 20261220_pluggy_hardening_and_family.sql e na
--     documentação PLUGGY_ARCHITECTURE.md;
--   * formam um cluster fechado de 6 FKs (entre si e auth.users); nenhuma
--     outra tabela referencia o cluster.
-- Ordem de drop respeita as FKs internas: filhas (shares, members) antes da
-- pai (groups). Sem CASCADE: qualquer dependência inesperada aborta.
-- Única dependência cruzada: a policy family_groups_owner_or_member (em
-- family_groups) lê family_members num EXISTS — ela é removida antes,
-- explicitamente, para o drop seguir sem CASCADE.
-- Snapshot pré-drop (DDL, policies, índices, constraints e contagens):
--   hidden_files/db-audit-pos-limpeza-2026-12-28/family-cluster-snapshot.json
-- Rollback: 20261228_drop_family_tables.rollback.sql (recria as 3 tabelas
-- vazias exatamente como na migração original de 20261220).

BEGIN;

-- Guarda: aborta se qualquer tabela do cluster tiver linhas.
DO $$
BEGIN
  IF (SELECT count(*) FROM public.family_account_shares) > 0
     OR (SELECT count(*) FROM public.family_members) > 0
     OR (SELECT count(*) FROM public.family_groups) > 0 THEN
    RAISE EXCEPTION 'Cluster family_* não está vazio — drop abortado.';
  END IF;
END $$;

DROP POLICY IF EXISTS "family_groups_owner_or_member" ON public.family_groups;

DROP TABLE IF EXISTS public.family_account_shares;
DROP TABLE IF EXISTS public.family_members;
DROP TABLE IF EXISTS public.family_groups;

COMMIT;
