-- FiFlow — Billing Asaas (migração aditiva, 27/12/2026)
-- Tabelas de apoio ao billing: vínculo usuário × assinatura Asaas e
-- idempotência de eventos de webhook. Nenhuma tabela existente é alterada.
-- O plano continua resolvido de user_subscriptions/store; estas tabelas são
-- índice operacional do provedor, não fonte de entitlement.

create table if not exists public.billing_subscriptions (
  user_id uuid primary key,
  provider text not null default 'asaas',
  asaas_customer_id text,
  asaas_subscription_id text,
  plan text,
  cycle text,
  status text not null default 'none',
  cancel_at_period_end boolean not null default false,
  current_period_end timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists billing_subscriptions_asaas_sub_idx
  on public.billing_subscriptions (asaas_subscription_id);
create index if not exists billing_subscriptions_asaas_customer_idx
  on public.billing_subscriptions (asaas_customer_id);

create table if not exists public.asaas_webhook_events (
  id bigint generated always as identity primary key,
  event_key text not null unique,
  event_type text not null,
  user_id uuid,
  received_at timestamptz not null default now()
);

alter table public.billing_subscriptions enable row level security;
alter table public.asaas_webhook_events enable row level security;

-- Acesso somente via service role (API serverless). Sem policies públicas:
-- nenhum cliente lê/escreve billing diretamente.
-- Rollback:
--   drop table if exists public.asaas_webhook_events;
--   drop table if exists public.billing_subscriptions;
