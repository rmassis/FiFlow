-- Fase 3 — Motor de Inteligência Financeira (ADITIVO, REVERSÍVEL)
-- APLICADA em 2026-12-27 com aprovação do Rodrigo, após backup conferido
-- (backup-pre-fase3-migracao-2026-12-27). Adaptada ao schema real auditado:
-- synced_transactions não tem account_id (vínculo é bank_connection_id) e
-- não existe user_merchant_rules (regras vivem em categorization_rules).
-- Rollback: 20261227_fase3_motor.rollback.sql
-- Princípios: raw append-only, identidade composta, NUMERIC(14,2),
-- flow_nature separado de categoria, RLS por user_id em tudo.

create extension if not exists pg_trgm;

-- 1) RAW append-only -------------------------------------------------------
create table if not exists public.raw_transactions (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  account_id text not null,
  provider text not null default 'pluggy',
  external_id text not null,
  raw_description text,
  raw_amount numeric(14,2) not null,
  raw_date date,
  raw_payload jsonb,
  payload_hash text not null,
  possible_duplicate boolean not null default false,
  ingested_at timestamptz not null default now(),
  unique (user_id, account_id, provider, external_id)
);
alter table public.raw_transactions enable row level security;
drop policy if exists raw_transactions_owner on public.raw_transactions;
create policy raw_transactions_owner on public.raw_transactions
  for select using (auth.uid() = user_id);
-- Escrita só via backend (service role); UPDATE/DELETE bloqueados até para ele:
create or replace function public.raw_transactions_append_only()
returns trigger language plpgsql as $$
begin
  raise exception 'raw_transactions é append-only: % proibido', tg_op;
end $$;
drop trigger if exists raw_transactions_no_update on public.raw_transactions;
create trigger raw_transactions_no_update before update or delete
  on public.raw_transactions for each row
  execute function public.raw_transactions_append_only();

-- 2) Dimensões na transação processada (aditivo, legado preservado) --------
alter table public.synced_transactions
  add column if not exists flow_nature text
    check (flow_nature in ('OPERATIONAL_INCOME','OPERATIONAL_EXPENSE',
      'INTERNAL_TRANSFER','CARD_BILL_PAYMENT','INVESTMENT_CONTRIBUTION',
      'INVESTMENT_REDEMPTION','LOAN_DEBT','REFUND_CHARGEBACK','EXTRAORDINARY_EVENT')),
  add column if not exists context_tags text[] not null default '{}',
  add column if not exists merchant_norm text,
  add column if not exists classification_source text
    check (classification_source in ('rule','user','ml','local_llm','external_ai','bank_fallback')),
  add column if not exists classification_rule_id text,
  add column if not exists classification_model_version text,
  add column if not exists classification_confidence numeric(5,4),
  add column if not exists classification_reason text,
  add column if not exists possible_duplicate boolean not null default false;

-- Identidade composta: a unique global legada de external_id colide entre
-- usuários (Fase 1: 919 IDs repetidos). A composta passa a ser a referência;
-- a remoção da unique legada é passo separado, fora deste arquivo.
create unique index if not exists synced_transactions_identity_composite
  on public.synced_transactions (user_id, bank_connection_id, external_transaction_id)
  where external_transaction_id is not null;

-- 3) Similaridade local (Camada 2) -----------------------------------------
create index if not exists categorization_rules_keyword_trgm
  on public.categorization_rules using gin (keyword gin_trgm_ops);
-- Uso: select *, similarity(keyword, $1) from public.categorization_rules
--      where user_id = $2 order by 2 desc limit 1;  -- isolamento por usuário
