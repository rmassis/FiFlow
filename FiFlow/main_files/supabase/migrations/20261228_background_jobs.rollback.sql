-- Rollback de 20261228_background_jobs.sql
-- Apaga a fila de jobs e as funções de claim/enqueue. Jobs pendentes são
-- perdidos no rollback (o cron volta ao fan-out inline de /api/sync, que
-- permanece como fallback no código quando a tabela não existe).
drop function if exists public.enqueue_background_job(text, uuid, jsonb, text, integer, integer, timestamptz);
drop function if exists public.claim_background_jobs(text, integer, integer, integer);
drop trigger if exists background_jobs_touch_updated_at on public.background_jobs;
drop function if exists public.background_jobs_touch_updated_at();
drop table if exists public.background_jobs;
