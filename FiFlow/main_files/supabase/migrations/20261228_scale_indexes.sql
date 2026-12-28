-- FiFlow — Escala/alto volume: índices das queries quentes (ADITIVA)
-- Data: 28/12/2026. NÃO aplicada automaticamente: aplicar com backup e
-- aprovação separada (sistema pós-reset está vazio; em tabela grande,
-- recriar os mesmos índices com CREATE INDEX CONCURRENTLY fora de
-- transação). Rollback: 20261228_scale_indexes.rollback.sql
--
-- Auditoria (migrations existentes + api/_lib): JÁ EXISTIAM e NÃO são
-- recriados aqui —
--   transactions (user_id, transaction_date DESC)      idx_transactions_user_date (20261128)
--   transactions (user_id, category_id / account_id)   idem
--   transactions unique (user_id, account_id, pluggy_transaction_id)
--   transactions unique (user_id, provider, external_id)
--   synced_transactions unique (user_id, bank_connection_id, external_transaction_id)
--   raw_transactions unique (user_id, account_id, provider, external_id)
--   pluggy_webhook_events.event_key UNIQUE + (item_id)
--   asaas_webhook_events.event_key UNIQUE
--   billing_subscriptions (asaas_subscription_id / asaas_customer_id)
--   bank_connections (item_id) e (user_id, is_active)
--   categorization_rules (user_id, origin) + GIN trgm em keyword
--   connection_purge_audit (user_id, purged_at DESC)
--
-- Abaixo, SOMENTE os que faltavam, cada um com a query que serve:

-- 1) synced_transactions por usuário+data.
--    Query: syncOpenFinanceAuditTransactions (db-persistence.js) varre as
--    synced do usuário paginado; seletores/Copiloto filtram por período.
create index if not exists synced_transactions_user_date_idx
  on public.synced_transactions (user_id, transaction_date desc, id desc);

-- 2) synced_transactions por local_transaction_id.
--    Query: DELETE /synced_transactions?local_transaction_id=in.(...) em
--    syncRelationalTransactions — sem user_id no filtro, nenhum índice
--    existente serve (a unique composta começa por user_id).
create index if not exists synced_transactions_local_tx_idx
  on public.synced_transactions (local_transaction_id)
  where local_transaction_id is not null;

-- 3) raw_transactions por usuário+data bruta.
--    Query: reingestão/dedupe e auditoria leem o raw do usuário ordenado
--    por raw_date; a unique existente ordena por conta/provedor, não data.
create index if not exists raw_transactions_user_date_idx
  on public.raw_transactions (user_id, raw_date desc, id desc);

-- 4) transactions por usuário+pluggy_transaction_id.
--    Query: fetchUserDbTransactionsByExtKeys filtra
--    user_id=eq + pluggy_transaction_id=in.(...) SEM account_id; a unique
--    composta (user, account, pluggy) não cobre esse acesso.
create index if not exists transactions_user_pluggy_idx
  on public.transactions (user_id, pluggy_transaction_id)
  where pluggy_transaction_id is not null;

-- 5) accounts por usuário+ativa.
--    Queries: syncAccountsRelational / reconcileStoreWithRelationalTables /
--    openfinance-sync filtram user_id (+ is_active=eq.true) sem índice.
create index if not exists accounts_user_active_idx
  on public.accounts (user_id, is_active);

-- 6) accounts por item_id.
--    Query: fallback do webhook Pluggy — /accounts?item_id=eq...&limit=1.
create index if not exists accounts_item_idx
  on public.accounts (item_id)
  where item_id is not null;

-- 7) accounts por usuário+pluggy_account_id.
--    Query: trigger raw_transactions_append_only() (purge do standby) faz
--    join accounts(user_id, pluggy_account_id); sync também casa por ele.
create index if not exists accounts_user_pluggy_idx
  on public.accounts (user_id, pluggy_account_id)
  where pluggy_account_id is not null;

-- 8) bank_connections em standby com purge vencido (expressão sobre JSONB).
--    Query: purgeExpiredStandbyConnections filtra
--    metadata->>standby=eq.true & metadata->>purgeAfter=lte.<now> ordenando
--    por id — sem índice, é seq scan na tabela inteira a cada cron diário.
--    ATENÇÃO: índice sobre o TEXTO ISO-8601 de purgeAfter (o cast para
--    timestamptz não é IMMUTABLE e o Postgres recusa em expressão de
--    índice — erro 42P17 na primeira tentativa de aplicação, 28/12/2026).
--    A comparação lexicográfica de ISO-8601 UTC equivale à cronológica,
--    que é o formato que o app grava via standbyPurgeAfter().
create index if not exists bank_connections_standby_purge_idx
  on public.bank_connections ((metadata ->> 'purgeAfter'))
  where metadata ->> 'standby' = 'true' and metadata ->> 'purgeAfter' is not null;

-- 9) Retenção/limpeza de eventos de webhook por idade (idempotência já é
--    coberta pela UNIQUE de event_key; faltava o acesso por received_at).
create index if not exists pluggy_webhook_events_received_idx
  on public.pluggy_webhook_events (received_at desc);
create index if not exists asaas_webhook_events_received_idx
  on public.asaas_webhook_events (received_at desc);

-- 10) budgets por usuário+período.
--     Query: syncBudgets filtra user_id=eq & month=eq & year=eq.
create index if not exists budgets_user_period_idx
  on public.budgets (user_id, year, month);

-- 11) financial_goals por usuário+status.
--     Query: syncFinancialGoals filtra user_id=eq e separa is_achieved.
create index if not exists financial_goals_user_achieved_idx
  on public.financial_goals (user_id, is_achieved);
