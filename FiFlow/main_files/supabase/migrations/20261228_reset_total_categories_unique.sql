-- FiFlow total reset (authorized 2026-12-27): categories identity correction.
-- Apply only after a verified full backup and after categories has been
-- emptied (or independently deduplicated). The reset sequence truncates the
-- user-data tables before applying this constraint.
-- A category is identified inside a user's taxonomy by its name; repeated
-- provisioning must update/reuse that row instead of creating duplicates.
ALTER TABLE public.categories
  ADD CONSTRAINT categories_user_id_name_key UNIQUE (user_id, name);
