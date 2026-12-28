-- FiFlow — origem das regras de categorização (auditoria de contas novas, 27/12/2026)
-- Antes: syncCategorizationRules gravava TODAS as regras (inclusive as
-- globais do sistema, ex.: SENDAS/LINQ/SAMSUNG) sem distinguir origem nem
-- preservar a prioridade original — na projeção relacional, regra de sistema
-- virava "regra pessoal" do usuário.
-- Aditiva e idempotente: coluna origin com default 'user' (comportamento
-- atual das linhas existentes) + backfill dos padrões globais conhecidos.

alter table public.categorization_rules
  add column if not exists origin text not null default 'user';

comment on column public.categorization_rules.origin is
  'Origem da regra: user = criada pelo usuário; system = regra global do FiFlow (GLOBAL_SYSTEM_RULES)';

create index if not exists categorization_rules_user_origin_idx
  on public.categorization_rules (user_id, origin);

update public.categorization_rules
   set origin = 'system'
 where origin = 'user'
   and keyword in ('SENDAS DISTRIBUIDORA', 'LINQ TELECOMUNICACOES', 'SAMSUNG');
