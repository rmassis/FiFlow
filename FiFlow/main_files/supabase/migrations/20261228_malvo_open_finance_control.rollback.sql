-- Rollback da Missão Malvo — Fase 1 (20261228_malvo_open_finance_control.sql)
-- Remove SOMENTE o que a migration criou. bank_connections e os dados de
-- transactions (linhas) não são tocados; caem apenas as colunas aditivas.

drop index if exists public.transactions_user_dedup_hash_idx;
drop index if exists public.transactions_user_external_id_unique;

alter table public.transactions
  drop column if exists dedup_hash,
  drop column if exists data_source,
  drop column if exists external_id;

drop table if exists public.sync_runs;
drop table if exists public.open_finance_connections;
