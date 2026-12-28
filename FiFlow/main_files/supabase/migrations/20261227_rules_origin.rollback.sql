-- Rollback de 20261227_rules_origin.sql
drop index if exists public.categorization_rules_user_origin_idx;
alter table public.categorization_rules drop column if exists origin;
