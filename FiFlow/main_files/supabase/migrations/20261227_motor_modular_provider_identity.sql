-- Motor modular FiFlow: identidade com namespace de provedor.
-- ADITIVA e reversível. NÃO aplicada automaticamente: aplicar com backup
-- e aprovação separada. Fonte de verdade atual: fiflow_stores (JSON);
-- tabelas relacionais são projeção reconciliável.
alter table public.transactions add column if not exists provider text;
alter table public.transactions add column if not exists external_id text;
alter table public.transactions add column if not exists canonical_id text;
alter table public.accounts add column if not exists provider text;
alter table public.accounts add column if not exists external_id text;

create unique index if not exists transactions_user_provider_external_uidx
  on public.transactions (user_id, provider, external_id)
  where provider is not null and external_id is not null;

create unique index if not exists accounts_user_provider_external_uidx
  on public.accounts (user_id, provider, external_id)
  where provider is not null and external_id is not null;
