-- Missão Master — finalização: troca da unique global legada de
-- transactions(pluggy_transaction_id) por unique composta por usuário/conta.
-- Aplicada em produção em 2026-12-27 após checagem: 1.811 IDs distintos,
-- nenhum duplicado na chave composta.
-- Rollback: recriar a constraint global (só é possível sem duplicados
-- entre usuários) e remover o índice composto.

create unique index if not exists transactions_user_account_pluggy_uidx
  on public.transactions (user_id, account_id, pluggy_transaction_id)
  where pluggy_transaction_id is not null;

alter table public.transactions
  drop constraint if exists transactions_pluggy_transaction_id_key;
