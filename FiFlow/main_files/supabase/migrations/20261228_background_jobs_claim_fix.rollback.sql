-- 20261228_background_jobs_claim_fix.rollback.sql
-- Reverte 20261228_background_jobs_claim_fix.sql: restaura a versão
-- ORIGINAL de claim_background_jobs (com o bug de window function +
-- FOR UPDATE na mesma subconsulta). Só use em rollback consciente —
-- a fila volta a falhar com "FOR UPDATE is not allowed with window
-- functions".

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
end $function$;
