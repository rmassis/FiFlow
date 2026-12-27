-- FiFlow — Standby pós-revogação de consentimento (30 dias) + purge auditado
-- Data: 27/12/2026. Aditiva e reversível (ver .rollback.sql).
--
-- 1) Tabela de auditoria dos purges: registro permanente de cada apagamento
--    pós-30 dias (quem, qual item, quando revogou, quando purgou, quantos
--    registros saíram). RLS: dono só lê os próprios purges; escrita só via
--    backend (service role).
-- 2) raw_transactions continua append-only, com UMA exceção: DELETE de
--    linhas cuja conta pertence a uma conexão em standby com o prazo de
--    30 dias já vencido (é o purge). UPDATE segue proibido sempre.

create table if not exists public.connection_purge_audit (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  item_id text not null,
  connection_id text,
  revoked_at timestamptz,
  purge_after timestamptz,
  purged_at timestamptz not null default now(),
  accounts_removed integer not null default 0,
  transactions_removed integer not null default 0,
  raw_removed integer not null default 0,
  reason text not null default 'standby_expired_30d'
);
alter table public.connection_purge_audit enable row level security;
drop policy if exists connection_purge_audit_owner on public.connection_purge_audit;
create policy connection_purge_audit_owner on public.connection_purge_audit
  for select using (auth.uid() = user_id);
create index if not exists connection_purge_audit_user_idx
  on public.connection_purge_audit (user_id, purged_at desc);

create or replace function public.raw_transactions_append_only()
returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    -- Exceção única: purge do standby vencido. A conta (accounts) liga a
    -- linha raw à conexão (bank_connections) pelo item; só libera se o
    -- standby estiver vencido para ESTE usuário.
    if exists (
      select 1
      from public.accounts a
      join public.bank_connections bc
        on bc.item_id = a.item_id and bc.user_id = a.user_id
      where a.user_id = old.user_id
        and a.pluggy_account_id = old.account_id
        and bc.metadata ->> 'standby' = 'true'
        and (bc.metadata ->> 'purgeAfter')::timestamptz <= now()
    ) then
      return old;
    end if;
  end if;
  raise exception 'raw_transactions é append-only: % proibido', tg_op;
end $$;
