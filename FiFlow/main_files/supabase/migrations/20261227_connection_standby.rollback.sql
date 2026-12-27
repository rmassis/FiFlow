-- Rollback de 20261227_connection_standby.sql
-- Restaura a trigger append-only sem exceção e remove a auditoria.
-- ATENÇÃO: purges já executados não são desfeitos por este rollback
-- (os dados apagados pós-30 dias não voltam; a auditoria some junto).

create or replace function public.raw_transactions_append_only()
returns trigger language plpgsql as $$
begin
  raise exception 'raw_transactions é append-only: % proibido', tg_op;
end $$;

drop table if exists public.connection_purge_audit;
