-- Rollback da 20261227_fase3_motor.sql — reverte na ordem inversa.
-- Apaga a tabela raw criada pela migração (só rodar antes de qualquer
-- backfill aprovado; depois de backfill, exportar antes de reverter).
drop index if exists public.categorization_rules_keyword_trgm;
drop index if exists public.synced_transactions_identity_composite;
alter table public.synced_transactions
  drop column if exists flow_nature,
  drop column if exists context_tags,
  drop column if exists merchant_norm,
  drop column if exists classification_source,
  drop column if exists classification_rule_id,
  drop column if exists classification_model_version,
  drop column if exists classification_confidence,
  drop column if exists classification_reason,
  drop column if exists possible_duplicate;
drop trigger if exists raw_transactions_no_update on public.raw_transactions;
drop function if exists public.raw_transactions_append_only();
drop table if exists public.raw_transactions;
-- pg_trgm não é removida: pode ser usada por outros objetos.
