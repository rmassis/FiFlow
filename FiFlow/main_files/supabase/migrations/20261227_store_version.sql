-- Missão Master — finalização: versionamento otimista da store.
-- Aditiva e reversível: coluna nova com default; nenhuma linha é alterada
-- além do preenchimento automático do default.
-- Rollback: alter table public.fiflow_stores drop column store_version;

alter table public.fiflow_stores
  add column if not exists store_version bigint not null default 1;

comment on column public.fiflow_stores.store_version is
  'Versão otimista da store JSON: PATCH condicional incrementa; conflito = 409 STORE_VERSION_CONFLICT.';
