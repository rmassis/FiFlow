-- Rollback for 20261228_reset_total_categories_unique.sql
ALTER TABLE public.categories
  DROP CONSTRAINT IF EXISTS categories_user_id_name_key;
