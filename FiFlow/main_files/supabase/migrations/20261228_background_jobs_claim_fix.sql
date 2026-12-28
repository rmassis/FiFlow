-- 20261228_background_jobs_claim_fix.sql
-- Corrige claim_background_jobs: a versão original combinava
-- FOR UPDATE ... SKIP LOCKED com row_number() (window function) na
-- MESMA subconsulta, o que o Postgres proíbe
-- ("FOR UPDATE is not allowed with window functions") — /api/jobs
-- falhava em toda invocação e nenhum job era reivindicado.
--
-- Correção: duas etapas na mesma instrução —
--   1) `locked`: trava as linhas reivindicáveis com FOR UPDATE SKIP
--      LOCKED (sem window function);
--   2) `ranked`: aplica o row_number() de fairness por usuário SOBRE
--      o conjunto já travado.
-- Semântica preservada: mesmos filtros de elegibilidade (queued/failed
-- vencidos + running com lease expirado), attempts < max_attempts
-- (retry/DLQ intactos), prioridade desc + created_at asc, fairness
-- p_per_user_limit por usuário (user_id nulo = balde próprio) e o
-- limite global p_limit. O UPDATE final é idêntico ao original.

create or replace function public.claim_background_jobs(
  p_worker_id text,
  p_limit integer default 5,
  p_per_user_limit integer default 1,
  p_lease_seconds integer default 300
)
returns setof public.background_jobs
language plpgsql
as $function$
begin
  return query
  with locked as (
    select j.id,
           j.user_id,
           j.priority,
           j.created_at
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
  ranked as (
    select l.id,
           row_number() over (
             partition by coalesce(l.user_id, '00000000-0000-0000-0000-000000000000'::uuid)
             order by l.priority desc, l.created_at asc
           ) as rn
    from locked l
  ),
  picked as (
    select r.id from ranked r
    where r.rn <= greatest(p_per_user_limit, 1)
    order by r.rn asc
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
end $function$;
