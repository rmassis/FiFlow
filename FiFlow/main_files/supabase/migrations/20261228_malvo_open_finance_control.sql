-- Missão Malvo — Fase 1 (28/12/2026, decisão do Rodrigo)
-- Controle de conexões Open Finance + auditoria de sync + idempotência.
-- ADITIVA e REVERSÍVEL (rollback: 20261228_malvo_open_finance_control.rollback.sql)
--
-- Contexto/decisões:
-- * Malvo é o provedor oficial; custo = R$ 4,00 por consentimento ATIVO/mês.
--   Limites novos: Freemium 0, Premium 1, Pro 2 conexões ativas.
-- * Arquitetura adaptada: NADA de Edge Functions/pg_cron — o agendamento
--   3x/dia (07h/13h/20h BRT) roda na Vercel + fila background_jobs existente.
--   As tabelas abaixo são o registro de controle que essa fila consome.
-- * bank_connections continua sendo o registro operacional legado; esta
--   migration cria a tabela de controle da missão e faz backfill dela.
-- * RLS estrito: usuário autenticado só LÊ as próprias linhas; escrita só
--   via service role (backend), que ignora RLS.

-- 1) open_finance_connections ---------------------------------------------
create table if not exists public.open_finance_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null default 'malvo',
  provider_connection_id text not null,          -- consent_id / item_id do provedor
  institution_name text,
  status text not null default 'active'
    check (status in ('active', 'expired', 'error', 'revoked')),
  sync_slot smallint not null default 0
    check (sync_slot >= 0 and sync_slot <= 59),  -- minuto dentro da hora do ciclo
  last_synced_at timestamptz,
  last_transaction_cursor timestamptz,
  consecutive_failures int not null default 0,
  bank_connection_id bigint,                     -- vínculo com bank_connections (legado)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, provider_connection_id)
);

create index if not exists open_finance_connections_user_status_idx
  on public.open_finance_connections (user_id, status);
create index if not exists open_finance_connections_slot_idx
  on public.open_finance_connections (status, sync_slot)
  where status = 'active';

alter table public.open_finance_connections enable row level security;
drop policy if exists open_finance_connections_owner_select on public.open_finance_connections;
create policy open_finance_connections_owner_select on public.open_finance_connections
  for select using (auth.uid() = user_id);
-- Sem policies de INSERT/UPDATE/DELETE: escrita apenas via service role.

-- Backfill a partir de bank_connections (idempotente pelo unique).
-- sync_slot determinístico por hash do item/usuário: distribui 0–59.
insert into public.open_finance_connections
  (user_id, provider, provider_connection_id, institution_name, status,
   sync_slot, last_synced_at, bank_connection_id, created_at)
select
  bc.user_id,
  coalesce(nullif(bc.metadata ->> 'provider', ''), 'pluggy'),
  coalesce(nullif(bc.item_id, ''), nullif(bc.consent_id, ''), 'bc-' || bc.id::text),
  bc.bank_name,
  case
    when bc.is_active is false then 'revoked'
    when bc.connection_status in ('error', 'login_error') then 'error'
    when bc.connection_status in ('expired', 'disconnected') then 'expired'
    else 'active'
  end,
  abs(hashtext(coalesce(bc.item_id, bc.id::text) || ':' || bc.user_id::text)) % 60,
  bc.last_successful_sync_at,
  bc.id,
  bc.created_at
from public.bank_connections bc
where bc.user_id is not null
on conflict (provider, provider_connection_id) do nothing;

-- 2) sync_runs (auditoria + monitoramento de custo) ------------------------
create table if not exists public.sync_runs (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid references public.open_finance_connections (id) on delete set null,
  user_id uuid not null references auth.users (id) on delete cascade,
  cycle_label text not null check (cycle_label in ('morning', 'afternoon', 'evening')),
  status text not null default 'running'
    check (status in ('running', 'success', 'partial', 'failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  items_fetched int not null default 0,
  items_inserted int not null default 0,
  items_updated int not null default 0,
  api_calls_count int not null default 0,
  error_message text
);

create index if not exists sync_runs_user_started_idx
  on public.sync_runs (user_id, started_at desc);
create index if not exists sync_runs_connection_started_idx
  on public.sync_runs (connection_id, started_at desc);

alter table public.sync_runs enable row level security;
drop policy if exists sync_runs_owner_select on public.sync_runs;
create policy sync_runs_owner_select on public.sync_runs
  for select using (auth.uid() = user_id);
-- Escrita apenas via service role (backend).

-- 3) Idempotência em transactions ------------------------------------------
alter table public.transactions
  add column if not exists external_id text,
  add column if not exists data_source text not null default 'open_finance',
  add column if not exists dedup_hash text;

-- Backfill: a chave externa canônica legada é pluggy_transaction_id.
update public.transactions
   set external_id = pluggy_transaction_id
 where external_id is null
   and pluggy_transaction_id is not null;

-- dedup_hash: SHA-256 de conta + data + valor + descrição normalizada + tipo
-- (fallback da missão quando o provedor não entrega external_id estável).
create extension if not exists pgcrypto;
update public.transactions
   set dedup_hash = encode(
         digest(
           coalesce(account_id::text, '') || '|' ||
           coalesce(transaction_date::text, '') || '|' ||
           coalesce(amount::text, '') || '|' ||
           regexp_replace(lower(trim(coalesce(description, ''))), '\s+', ' ', 'g') || '|' ||
           coalesce(type, ''),
           'sha256'),
         'hex')
 where dedup_hash is null;

-- Índice único parcial: nenhuma transação de provedor duplica por usuário.
-- (Se existirem duplicatas legadas de external_id, o CREATE falha de forma
-- visível — tratar antes de reaplicar; NÃO apagar dados por esta migration.)
create unique index if not exists transactions_user_external_id_unique
  on public.transactions (user_id, external_id)
  where external_id is not null;

create index if not exists transactions_user_dedup_hash_idx
  on public.transactions (user_id, dedup_hash)
  where dedup_hash is not null;
