-- FiFlow — Fila persistente de jobs em background (Postgres como fila)
-- Data: 28/12/2026. Aditiva e reversível (ver .rollback.sql).
--
-- Fase B da performance de stack: substitui o fan-out sequencial do cron
-- /api/sync (todos os usuários, um atrás do outro, dentro de uma única
-- invocação de 60s) por uma fila durável:
--   * o cron só ENFILEIRA (1 job sync_user por usuário + 1 purge_standby);
--   * o worker (/api/jobs, cron frequente) reivindica poucos jobs por
--     invocação, com orçamento de tempo, claim atômico e fairness.
--
-- Desenho:
--   * payload jsonb guarda SOMENTE referências (user_id, item_id, eventKey)
--     — nunca credenciais, tokens ou dados bancários brutos.
--   * last_error é sanitizado na aplicação (sem stack, tamanho limitado).
--   * idempotency_key única: enqueue repetido é no-op (ON CONFLICT).
--   * Claim atômico via claim_background_jobs(): SELECT ... FOR UPDATE
--     SKIP LOCKED dentro da função — dois workers nunca pegam o mesmo job,
--     e um job preso em 'running' além do lease volta a ser reivindicável.
--   * Fairness: no máximo p_per_user_limit jobs do mesmo usuário por claim.
--   * Retry com backoff exponencial é calculado na aplicação e gravado em
--     run_after; attempts >= max_attempts => 'dead' (DLQ lógica).
--   * RLS habilitada SEM policies para anon/authenticated: acesso só via
--     service role (backend), que ignora RLS. Nada exposto ao cliente.

create table if not exists public.background_jobs (
  id uuid primary key default gen_random_uuid(),
  type text not null,
  user_id uuid references auth.users (id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'succeeded', 'failed', 'dead')),
  priority integer not null default 0,
  attempts integer not null default 0,
  max_attempts integer not null default 5,
  run_after timestamptz not null default now(),
  locked_at timestamptz,
  locked_by text,
  last_error text,
  idempotency_key text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.background_jobs enable row level security;
-- Sem policies de propósito: somente o service role (backend) acessa a fila.

-- Claim: jobs vencidos (queued/failed com run_after <= now) + presos em
-- running além do lease, ordenados por prioridade/idade.
create index if not exists background_jobs_claim_idx
  on public.background_jobs (status, run_after, priority desc, created_at asc)
  where status in ('queued', 'failed', 'running');

create index if not exists background_jobs_user_idx
  on public.background_jobs (user_id, status, created_at desc);

create index if not exists background_jobs_type_idx
  on public.background_jobs (type, status, created_at desc);

create or replace function public.background_jobs_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists background_jobs_touch_updated_at on public.background_jobs;
create trigger background_jobs_touch_updated_at
  before update on public.background_jobs
  for each row execute function public.background_jobs_touch_updated_at();

-- Claim atômico com fairness por usuário.
-- Retorna os jobs já marcados como running (attempts incrementado).
create or replace function public.claim_background_jobs(
  p_worker_id text,
  p_limit integer default 5,
  p_per_user_limit integer default 1,
  p_lease_seconds integer default 300
)
returns setof public.background_jobs
language plpgsql
as $$
begin
  return query
  with candidates as (
    select j.id,
           row_number() over (
             partition by coalesce(j.user_id, '00000000-0000-0000-0000-000000000000'::uuid)
             order by j.priority desc, j.created_at asc
           ) as rn
    from public.background_jobs j
    where (
            (j.status in ('queued', 'failed') and j.run_after <= now())
            or (j.status = 'running'
                and j.locked_at is not null
                and j.locked_at < now() - make_interval(secs => p_lease_seconds))
          )
      and j.attempts < j.max_attempts
    order by j.priority desc, j.created_at asc
    for update of j skip locked
  ),
  picked as (
    select c.id from candidates c
    where c.rn <= greatest(p_per_user_limit, 1)
    order by c.rn asc
    limit greatest(p_limit, 1)
  )
  update public.background_jobs j
     set status = 'running',
         attempts = j.attempts + 1,
         locked_at = now(),
         locked_by = p_worker_id,
         last_error = null
    from picked
   where j.id = picked.id
  returning j.*;
end $$;

-- Enqueue idempotente via RPC (alternativa ao insert PostgREST com
-- ON CONFLICT): retorna a linha existente quando a chave já existe.
create or replace function public.enqueue_background_job(
  p_type text,
  p_user_id uuid,
  p_payload jsonb default '{}'::jsonb,
  p_idempotency_key text default null,
  p_priority integer default 0,
  p_max_attempts integer default 5,
  p_run_after timestamptz default null
)
returns public.background_jobs
language plpgsql
as $$
declare
  v_row public.background_jobs;
begin
  insert into public.background_jobs
    (type, user_id, payload, idempotency_key, priority, max_attempts, run_after)
  values
    (p_type, p_user_id, coalesce(p_payload, '{}'::jsonb), p_idempotency_key,
     coalesce(p_priority, 0), coalesce(p_max_attempts, 5),
     coalesce(p_run_after, now()))
  on conflict (idempotency_key) do nothing
  returning * into v_row;

  if v_row.id is null and p_idempotency_key is not null then
    select * into v_row from public.background_jobs
     where idempotency_key = p_idempotency_key;
  end if;
  return v_row;
end $$;
