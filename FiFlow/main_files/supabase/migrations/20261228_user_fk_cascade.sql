-- FiFlow — FKs de user_id para auth.users onde a coluna já é uuid + limpeza de órfãos
-- Data: 28/12/2026. Achado do smoke pós-reset: apagar um usuário deixava
-- órfãos nas tabelas de projeção. Escopo seguro desta migração:
--  * Limpeza de órfãos em TODAS as tabelas com user_id (comparação por texto).
--  * FK para auth.users SOMENTE nas tabelas cuja user_id já é uuid
--    (asaas_webhook_events SET NULL; billing_subscriptions,
--    connection_purge_audit, copilot_conversations, copilot_messages e
--    raw_transactions CASCADE).
--  * As 16 tabelas com user_id TEXT (projeções legadas) NÃO ganham FK aqui:
--    unificar text->uuid exige auditar os writes com DEFAULT_USER_ID
--    (uuid fixo do modo local) antes — registrado como fase própria.
-- Aplicada com o sistema VAZIO (0 usuários). Rollback correspondente.
begin;

-- 1) Limpa órfãos pré-existentes (user_id sem usuário no Auth).
delete from public.accounts a where a.user_id is not null and not exists (select 1 from auth.users u where u.id::text = a.user_id);
delete from public.bank_connections a where a.user_id is not null and not exists (select 1 from auth.users u where u.id::text = a.user_id);
delete from public.budgets a where a.user_id is not null and not exists (select 1 from auth.users u where u.id::text = a.user_id);
delete from public.categories a where a.user_id is not null and not exists (select 1 from auth.users u where u.id::text = a.user_id);
delete from public.categorization_rules a where a.user_id is not null and not exists (select 1 from auth.users u where u.id::text = a.user_id);
delete from public.financial_goals a where a.user_id is not null and not exists (select 1 from auth.users u where u.id::text = a.user_id);
delete from public.financial_xray_snapshots a where a.user_id is not null and not exists (select 1 from auth.users u where u.id::text = a.user_id);
delete from public.plan_access_grants a where a.user_id is not null and not exists (select 1 from auth.users u where u.id::text = a.user_id);
delete from public.proactive_insights a where a.user_id is not null and not exists (select 1 from auth.users u where u.id::text = a.user_id);
delete from public.recurring_bills a where a.user_id is not null and not exists (select 1 from auth.users u where u.id::text = a.user_id);
delete from public.savings_vault a where a.user_id is not null and not exists (select 1 from auth.users u where u.id::text = a.user_id);
delete from public.synced_transactions a where a.user_id is not null and not exists (select 1 from auth.users u where u.id::text = a.user_id);
delete from public.transactions a where a.user_id is not null and not exists (select 1 from auth.users u where u.id::text = a.user_id);
delete from public.user_profiles a where a.user_id is not null and not exists (select 1 from auth.users u where u.id::text = a.user_id);
delete from public.user_settings a where a.user_id is not null and not exists (select 1 from auth.users u where u.id::text = a.user_id);
delete from public.user_subscriptions a where a.user_id is not null and not exists (select 1 from auth.users u where u.id::text = a.user_id);
delete from public.copilot_conversations a where a.user_id is not null and not exists (select 1 from auth.users u where u.id = a.user_id);
delete from public.copilot_messages a where a.user_id is not null and not exists (select 1 from auth.users u where u.id = a.user_id);
delete from public.raw_transactions a where a.user_id is not null and not exists (select 1 from auth.users u where u.id = a.user_id);
delete from public.billing_subscriptions a where a.user_id is not null and not exists (select 1 from auth.users u where u.id = a.user_id);
delete from public.connection_purge_audit a where a.user_id is not null and not exists (select 1 from auth.users u where u.id = a.user_id);
update public.asaas_webhook_events set user_id = null where user_id is not null and not exists (select 1 from auth.users u where u.id = user_id);

-- 2) FKs nas tabelas uuid.
alter table public.copilot_conversations add constraint copilot_conversations_user_id_fk foreign key (user_id) references auth.users(id) on delete cascade;
alter table public.copilot_messages add constraint copilot_messages_user_id_fk foreign key (user_id) references auth.users(id) on delete cascade;
alter table public.raw_transactions add constraint raw_transactions_user_id_fk foreign key (user_id) references auth.users(id) on delete cascade;
alter table public.billing_subscriptions add constraint billing_subscriptions_user_id_fk foreign key (user_id) references auth.users(id) on delete cascade;
alter table public.connection_purge_audit add constraint connection_purge_audit_user_id_fk foreign key (user_id) references auth.users(id) on delete cascade;
alter table public.asaas_webhook_events add constraint asaas_webhook_events_user_id_fk foreign key (user_id) references auth.users(id) on delete set null;

commit;
