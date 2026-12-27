-- Rollback de 20261227_admin_unlimited_grant.sql
-- Só rodar depois de revogar/remover concessões com
-- grant_type = 'admin_unlimited_lifetime'; caso contrário o CHECK antigo
-- rejeita as linhas existentes.

alter table public.plan_access_grants
  drop constraint if exists plan_access_grants_grant_type_check;

alter table public.plan_access_grants
  add constraint plan_access_grants_grant_type_check
  check (
    grant_type = any (
      array[
        'trial_extension',
        'beta_tester',
        'vip_lifetime',
        'partner',
        'support_comp'
      ]::text[]
    )
  );
