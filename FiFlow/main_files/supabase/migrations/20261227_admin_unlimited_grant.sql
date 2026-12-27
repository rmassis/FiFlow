-- Concessão admin Pro ilimitada (27/12/2026).
-- Aditiva: amplia o CHECK de grant_type para aceitar o novo tipo usado pelo
-- motor de entitlements (api/_lib/plans-entitlements.js). Nenhuma linha é
-- alterada por esta migração; a concessão é registrada separadamente.
-- Rollback: 20261227_admin_unlimited_grant.rollback.sql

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
        'support_comp',
        'admin_unlimited_lifetime'
      ]::text[]
    )
  );
