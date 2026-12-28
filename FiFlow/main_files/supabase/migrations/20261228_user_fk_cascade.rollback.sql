-- Rollback de 20261228_user_fk_cascade.sql
-- Remove apenas as FKs criadas (a limpeza de órfãos não é reversível —
-- eram linhas sem usuário no Auth, inacessíveis pelo app).
begin;
alter table public.asaas_webhook_events drop constraint if exists asaas_webhook_events_user_id_fk;
alter table public.connection_purge_audit drop constraint if exists connection_purge_audit_user_id_fk;
alter table public.billing_subscriptions drop constraint if exists billing_subscriptions_user_id_fk;
alter table public.raw_transactions drop constraint if exists raw_transactions_user_id_fk;
alter table public.copilot_messages drop constraint if exists copilot_messages_user_id_fk;
alter table public.copilot_conversations drop constraint if exists copilot_conversations_user_id_fk;
commit;
