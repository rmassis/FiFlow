-- FiFlow — Backfill de provisionamento para contas já existentes (2026-12-28)
-- Contexto: ensureFullCategoryTaxonomy/origin+priority só rodavam no caminho
-- de persistência (POST/sync). Contas criadas antes das correções dos PRs
-- #110/#112 podiam logar por GET sem receber a taxonomia relacional, sem as
-- regras globais projetadas e com userProfile em branco na store.
-- Este backfill é aditivo/idempotente:
--   * insere apenas categorias da taxonomia canônica ainda ausentes;
--   * não apaga categorias personalizadas nem altera transações;
--   * insere as 3 regras globais apenas onde a projeção não tem o keyword;
--   * corrige category/origin/priority das regras globais já projetadas;
--   * preenche userRules SOMENTE em stores com array vazio e sem a marca
--     meta.userRulesCustomized=true;
--   * preenche fname/lname/email do userProfile SOMENTE quando ambos
--     fname e email estão em branco, usando meta.userName + Auth.
-- Rollback: ver 20261228_provisionamento_contas_existentes.rollback.sql.

begin;

with taxonomy(name, color) as (
  values
  ('Salário', '#0C4F41'),
  ('Décimo Terceiro', '#0C4F41'),
  ('Férias', '#0C4F41'),
  ('Pró-Labore / Rendimento PJ', '#059669'),
  ('Freelance / Renda Extra', '#0C4F41'),
  ('Reembolso', '#0C4F41'),
  ('Cashback', '#0C4F41'),
  ('Rendimento Financeiro', '#2563EB'),
  ('Dividendos', '#0C4F41'),
  ('Aluguel Recebido', '#0C4F41'),
  ('Transferência Recebida', '#64748B'),
  ('PIX Recebido', '#1D7A5F'),
  ('Outros Recebimentos', '#0C4F41'),
  ('Aluguel', '#7C3AED'),
  ('Condomínio', '#0C4F41'),
  ('IPTU', '#0C4F41'),
  ('Energia Elétrica', '#CA8A04'),
  ('Água e Esgoto', '#0284C7'),
  ('Gás', '#0C4F41'),
  ('Internet / TV a Cabo', '#4F46E5'),
  ('Telefone Fixo', '#0C4F41'),
  ('Seguro Residencial', '#0C4F41'),
  ('Limpeza e Produtos do Lar', '#FDBA74'),
  ('Manutenção e Reparos', '#0C4F41'),
  ('Jardinagem e Piscina', '#84CC16'),
  ('Segurança Residencial', '#64748B'),
  ('Mudança', '#0C4F41'),
  ('Supermercado', '#D97706'),
  ('Atacado / Atacarejo', '#B45309'),
  ('Feira Livre / Sacolão', '#D97706'),
  ('Açougue / Hortifruti', '#0C4F41'),
  ('Padaria', '#0C4F41'),
  ('Restaurante', '#EA580C'),
  ('Pizzaria', '#0C4F41'),
  ('Fast Food', '#0C4F41'),
  ('Delivery de Comida', '#F97316'),
  ('Café / Lanchonete', '#0C4F41'),
  ('Conveniência / Lanches', '#EA580C'),
  ('Bebidas', '#0C4F41'),
  ('Combustível', '#DC2626'),
  ('IPVA', '#0C4F41'),
  ('Seguro de Veículo', '#0C4F41'),
  ('Manutenção do Veículo', '#0C4F41'),
  ('Financiamento do Veículo', '#0C4F41'),
  ('Estacionamento', '#C4B5FD'),
  ('Pedágio', '#0C4F41'),
  ('Lavagem e Estética Automotiva', '#38BDF8'),
  ('Uber / 99 / Táxi', '#0C4F41'),
  ('Ônibus / Metrô', '#0C4F41'),
  ('Passagem Aérea', '#0C4F41'),
  ('Aluguel de Veículo', '#0C4F41'),
  ('Plano de Saúde', '#E11D48'),
  ('Consulta Médica', '#0C4F41'),
  ('Exames e Laboratório', '#0C4F41'),
  ('Farmácia', '#BE123C'),
  ('Dentista', '#0C4F41'),
  ('Psicólogo', '#0C4F41'),
  ('Fisioterapia', '#0C4F41'),
  ('Academia / Esporte', '#0C4F41'),
  ('Óculos e Ótica', '#0C4F41'),
  ('Suplementos', '#0C4F41'),
  ('Escola / Mensalidade', '#0C4F41'),
  ('Faculdade / Curso Superior', '#0C4F41'),
  ('Curso Livre / EAD', '#0C4F41'),
  ('Atividades Extracurriculares', '#0284C7'),
  ('Material Escolar', '#0C4F41'),
  ('Livros', '#0C4F41'),
  ('Transporte Escolar', '#0C4F41'),
  ('Telefone Celular', '#0C4F41'),
  ('Plano de Celular', '#0C4F41'),
  ('Streaming (Vídeo)', '#0C4F41'),
  ('Streaming (Música)', '#0C4F41'),
  ('Assinaturas Digitais', '#0C4F41'),
  ('Tech / IA / Software', '#0C4F41'),
  ('Roupas e Calçados', '#0C4F41'),
  ('Salão / Barbearia', '#0C4F41'),
  ('Cosméticos e Higiene', '#0C4F41'),
  ('Lavanderia e Tinturaria', '#818CF8'),
  ('Cinema / Teatro / Shows', '#0C4F41'),
  ('Viagem e Turismo', '#0C4F41'),
  ('Hospedagem', '#0C4F41'),
  ('Clube e Lazer', '#0C4F41'),
  ('Jogos e Hobbies', '#0C4F41'),
  ('Compras Online', '#0C4F41'),
  ('Eletrônicos', '#0C4F41'),
  ('Móveis e Decoração', '#0C4F41'),
  ('Joalheria e Relógios', '#0C4F41'),
  ('DAS / MEI / Simples Nacional', '#E11D48'),
  ('INSS / Previdência Social', '#BE123C'),
  ('Taxas Governamentais / Cartório', '#9F1239'),
  ('IR / Imposto de Renda', '#DC2626'),
  ('IOF', '#EF4444'),
  ('Tarifa Bancária', '#FCA5A5'),
  ('Multa', '#F87171'),
  ('Pagamento de Fatura', '#64748B'),
  ('Transferência Enviada', '#64748B'),
  ('Empréstimo / Financiamento', '#0C4F41'),
  ('Investimento / Aplicação', '#1D4ED8'),
  ('Previdência Privada', '#0C4F41'),
  ('Seguro de Vida', '#0C4F41'),
  ('Presente / Doação', '#0C4F41'),
  ('Pet / Veterinário', '#0C4F41'),
  ('Fraldas e Cuidados do Bebê', '#F472B6'),
  ('Filhos e Dependentes', '#0C4F41'),
  ('Pensão Alimentícia', '#DC2626'),
  ('Apoio Familiar e Idosos', '#C084FC'),
  ('Mesada / Transferência Familiar', '#0C4F41'),
  ('Serviço Doméstico', '#0C4F41'),
  ('Advogado / Contador', '#0C4F41'),
  ('Conserto / Manutenção', '#0C4F41'),
  ('Excepcional', '#0C4F41'),
  ('Outros', '#5F736C')
)
insert into public.categories (user_id, name, color, icon, is_default, category_type, is_ai_suggested, updated_at)
select s.user_id::text, t.name, t.color, '📌', true, 'main', false, now()
from public.fiflow_stores s
cross join taxonomy t
where not exists (
  select 1 from public.categories c
  where c.user_id = s.user_id::text and c.name = t.name
);

with global_rules(keyword, category_name, priority) as (
  values
  ('SENDAS DISTRIBUIDORA', 'Supermercado', 9001),
  ('LINQ TELECOMUNICACOES', 'Internet / TV a Cabo', 9002),
  ('SAMSUNG', 'Eletrônicos', 9003)
)
insert into public.categorization_rules (user_id, keyword, category_name, priority, origin, is_active, updated_at)
select s.user_id::text, g.keyword, g.category_name, g.priority, 'system', true, now()
from public.fiflow_stores s
cross join global_rules g
where jsonb_array_length(coalesce(s.data->'userRules', '[]'::jsonb)) = 0
  and coalesce(s.data->'meta'->>'userRulesCustomized', 'false') <> 'true'
  and not exists (
    select 1 from public.categorization_rules r
    where r.user_id = s.user_id::text and r.keyword = g.keyword
  );

with global_rules(keyword, category_name, priority) as (
  values
  ('SENDAS DISTRIBUIDORA', 'Supermercado', 9001),
  ('LINQ TELECOMUNICACOES', 'Internet / TV a Cabo', 9002),
  ('SAMSUNG', 'Eletrônicos', 9003)
)
update public.categorization_rules r
set category_name = g.category_name,
    priority = g.priority,
    origin = 'system',
    is_active = true,
    updated_at = now()
from global_rules g
where r.keyword = g.keyword
  and exists (
    select 1 from public.fiflow_stores s
    where s.user_id::text = r.user_id
      and exists (
        select 1 from jsonb_array_elements(coalesce(s.data->'userRules', '[]'::jsonb)) jr
        where jr->>'pattern' = g.keyword
      )
  )
  and (r.category_name is distinct from g.category_name
       or r.priority is distinct from g.priority
       or r.origin is distinct from 'system');

update public.fiflow_stores s
set data = jsonb_set(s.data, '{userRules}', '[{"id":"sys-sendas-supermercado","pattern":"SENDAS DISTRIBUIDORA","cat":"Supermercado","isRegex":false,"isTransfer":false,"origin":"system","priority":9001},{"id":"sys-linq-internet","pattern":"LINQ TELECOMUNICACOES","cat":"Internet / TV a Cabo","isRegex":false,"isTransfer":false,"origin":"system","priority":9002},{"id":"sys-samsung-eletronicos","pattern":"SAMSUNG","cat":"Eletrônicos","isRegex":false,"isTransfer":false,"origin":"system","priority":9003}]'::jsonb, false),
    updated_at = now()
where jsonb_array_length(coalesce(s.data->'userRules', '[]'::jsonb)) = 0
  and coalesce(s.data->'meta'->>'userRulesCustomized', 'false') <> 'true';

-- Stores legadas podem nem ter a chave userProfile: jsonb_set NÃO cria o
-- objeto intermediário, então primeiro materializamos o objeto padrão.
update public.fiflow_stores s
set data = jsonb_set(s.data, '{userProfile}',
      '{"fname":"","lname":"","email":"","phone":"","cpf":"","country":"","city":"","address":"","postcode":"","currency":"BRL","timezone":"America/Sao_Paulo","language":"pt-BR","financialMonthStartDay":1,"privacyHidden":false,"proLaboreTaxRate":6,"avatarUrl":null}'::jsonb,
      true),
    updated_at = now()
where jsonb_typeof(s.data->'userProfile') is distinct from 'object';

update public.fiflow_stores s
set data = jsonb_set(
      jsonb_set(
        jsonb_set(s.data, '{userProfile,fname}',
          to_jsonb(split_part(coalesce(s.data->'meta'->>'userName', u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', split_part(u.email, '@', 1)), ' ', 1)), true),
        '{userProfile,lname}',
        to_jsonb(trim(substr(coalesce(s.data->'meta'->>'userName', u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', split_part(u.email, '@', 1)), length(split_part(coalesce(s.data->'meta'->>'userName', u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', split_part(u.email, '@', 1)), ' ', 1)) + 1))), true),
      '{userProfile,email}', to_jsonb(u.email), true),
    updated_at = now()
from auth.users u
where u.id = s.user_id
  and coalesce(s.data->'userProfile'->>'fname', '') = ''
  and coalesce(s.data->'userProfile'->>'email', '') = '';

commit;
