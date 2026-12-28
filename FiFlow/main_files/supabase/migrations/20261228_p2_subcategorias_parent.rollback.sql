-- Rollback de 20261228_p2_subcategorias_parent.sql
drop index if exists public.categories_parent_id_idx;
alter table public.categories drop column if exists parent_id;
