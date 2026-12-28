-- FiFlow — Monitoramento mensal Open Finance (Missão Malvo, 28/12/2026)
-- Uso: rodar no SQL Editor do Supabase (ou via Management API) 1x/mês.
-- Custo Malvo: R$ 4,00 por consentimento ATIVO/mês (faixa 1–1.000),
-- sem cobrança extra por sincronização/leitura (até 3x/dia incluso).
-- Limites por plano: Freemium 0 · Premium 1 · Pro 2 conexões ativas.

-- 1) Resumo do mês corrente ----------------------------------------------
with mes as (
  select date_trunc('month', now()) as inicio,
         date_trunc('month', now()) + interval '1 month' as fim
)
select
  (select count(distinct user_id) from public.open_finance_connections
    where status = 'active')                                   as usuarios_com_conexao_ativa,
  (select count(*) from public.open_finance_connections
    where status = 'active')                                   as conexoes_ativas_total,
  (select count(*) from public.open_finance_connections
    where status = 'active') * 4.00                           as custo_estimado_mensal_brl,
  (select count(*) from public.sync_runs, mes
    where started_at >= mes.inicio and started_at < mes.fim)  as syncs_no_mes,
  (select coalesce(sum(api_calls_count), 0) from public.sync_runs, mes
    where started_at >= mes.inicio and started_at < mes.fim)  as chamadas_api_no_mes,
  (select coalesce(sum(items_inserted), 0) from public.sync_runs, mes
    where started_at >= mes.inicio and started_at < mes.fim)  as lancamentos_inseridos_mes,
  (select count(*) from public.sync_runs, mes
    where started_at >= mes.inicio and started_at < mes.fim
      and status = 'failed')                                   as syncs_falhos_mes;

-- 2) Por usuário: conexões ativas x limite do plano x custo ----------------
select
  c.user_id,
  us.plan,
  case us.plan when 'pro' then 2 when 'premium' then 1 else 0 end as limite_plano,
  count(*) filter (where c.status = 'active')                  as conexoes_ativas,
  count(*) filter (where c.status = 'active') * 4.00           as custo_brl,
  (count(*) filter (where c.status = 'active')
     > case us.plan when 'pro' then 2 when 'premium' then 1 else 0 end)
                                                               as acima_do_limite,
  max(c.last_synced_at)                                        as ultima_sync
from public.open_finance_connections c
left join public.user_subscriptions us on us.user_id = c.user_id
group by c.user_id, us.plan
order by conexoes_ativas desc, custo_brl desc;

-- 3) Saúde dos ciclos (últimos 30 dias) ------------------------------------
select
  cycle_label,
  count(*)                                  as runs,
  count(*) filter (where status = 'success') as sucesso,
  count(*) filter (where status = 'partial') as parcial,
  count(*) filter (where status = 'failed')  as falha,
  coalesce(sum(api_calls_count), 0)          as chamadas_api,
  round(avg(extract(epoch from (finished_at - started_at)))::numeric, 2)
                                             as duracao_media_s
from public.sync_runs
where started_at >= now() - interval '30 days'
group by cycle_label
order by cycle_label;

-- 4) Conexões problemáticas (circuit breaker / reconexão) ------------------
select user_id, institution_name, status, consecutive_failures,
       last_synced_at, provider_connection_id
from public.open_finance_connections
where status in ('error', 'expired') or consecutive_failures >= 3
order by consecutive_failures desc, last_synced_at asc nulls first;

-- (Fase 1: pins de asset alinhados em 3.36 nos testes p0/observabilidade.)
