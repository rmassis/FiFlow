-- FiFlow — P2 subcategorias (Organizze→FiFlow, 28/12/2026)
-- Vínculo pai→filha no espelho relacional de categorias.
--
-- ADITIVA, idempotente e OPCIONAL nesta fase — NÃO aplicada em produção
-- na entrega da P2: a fonte da verdade das categorias é o store
-- (userCategories[].parentName, validado por
-- assets/js/fiflow-category-tree.js no front e na API). O espelho
-- relacional de public.categories hoje sincroniza apenas os NOMES das
-- categorias (syncUserCategories em api/_lib/db-persistence.js) e não
-- grava parent_id ainda; esta migração só prepara a coluna para a fase
-- em que a projeção relacional passar a carregar a hierarquia.
-- Sem ela, o código da P2 funciona integralmente (store é a fonte).
--
-- parent_id referencia a própria tabela (categoria pai do MESMO
-- usuário; a identidade da categoria continua (user_id, name)).
-- ON DELETE SET NULL: apagar o pai promove as filhas a raiz no espelho,
-- nunca apaga a filha junto.

alter table public.categories
  add column if not exists parent_id uuid references public.categories(id) on delete set null;

comment on column public.categories.parent_id is
  'P2 subcategorias: categoria pai (raiz) desta categoria no espelho relacional. NULL = categoria raiz. Fonte da verdade: store userCategories[].parentName.';

create index if not exists categories_parent_id_idx
  on public.categories (parent_id);
