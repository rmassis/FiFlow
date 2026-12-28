-- FiFlow — Rollback de 20261228_scale_indexes.sql (só remove os índices
-- criados por ela; nenhum dado é tocado)
drop index if exists public.synced_transactions_user_date_idx;
drop index if exists public.synced_transactions_local_tx_idx;
drop index if exists public.raw_transactions_user_date_idx;
drop index if exists public.transactions_user_pluggy_idx;
drop index if exists public.accounts_user_active_idx;
drop index if exists public.accounts_item_idx;
drop index if exists public.accounts_user_pluggy_idx;
drop index if exists public.bank_connections_standby_purge_idx;
drop index if exists public.pluggy_webhook_events_received_idx;
drop index if exists public.asaas_webhook_events_received_idx;
drop index if exists public.budgets_user_period_idx;
drop index if exists public.financial_goals_user_achieved_idx;
