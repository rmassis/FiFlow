-- FiFlow — Rollback de 20261228_drop_family_tables.sql
-- Recria o cluster do Plano Familiar EXATAMENTE como criado pela migração
-- original supabase/migrations/20261220_pluggy_hardening_and_family.sql
-- (seção 3). As tabelas foram removidas com 0 linhas; o rollback restaura a
-- estrutura vazia (nenhum dado é perdido ou precisa ser restaurado).

BEGIN;

CREATE TABLE IF NOT EXISTS public.family_groups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT NOT NULL DEFAULT 'Família FiFlow',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.family_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_group_id UUID NOT NULL REFERENCES public.family_groups(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('invited', 'active', 'revoked')),
  invited_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  joined_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  UNIQUE (family_group_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.family_account_shares (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  family_group_id UUID NOT NULL REFERENCES public.family_groups(id) ON DELETE CASCADE,
  owner_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  member_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  UNIQUE (family_group_id, member_user_id, account_id)
);

CREATE INDEX IF NOT EXISTS idx_family_members_user_id ON public.family_members (user_id, status);
CREATE INDEX IF NOT EXISTS idx_family_account_shares_member ON public.family_account_shares (member_user_id, is_active);

ALTER TABLE public.family_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.family_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.family_account_shares ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "family_groups_owner_or_member" ON public.family_groups;
CREATE POLICY "family_groups_owner_or_member"
  ON public.family_groups
  FOR SELECT
  USING (
    auth.uid() = owner_user_id
    OR EXISTS (
      SELECT 1 FROM public.family_members fm
      WHERE fm.family_group_id = family_groups.id
        AND fm.user_id = auth.uid()
        AND fm.status = 'active'
        AND fm.revoked_at IS NULL
    )
  );

DROP POLICY IF EXISTS "family_groups_owner_manage" ON public.family_groups;
CREATE POLICY "family_groups_owner_manage"
  ON public.family_groups
  FOR ALL
  USING (auth.uid() = owner_user_id)
  WITH CHECK (auth.uid() = owner_user_id);

DROP POLICY IF EXISTS "family_members_self_or_owner" ON public.family_members;
CREATE POLICY "family_members_self_or_owner"
  ON public.family_members
  FOR SELECT
  USING (
    auth.uid() = user_id
    OR EXISTS (
      SELECT 1 FROM public.family_groups fg
      WHERE fg.id = family_members.family_group_id
        AND fg.owner_user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "family_account_shares_owner_manage" ON public.family_account_shares;
CREATE POLICY "family_account_shares_owner_manage"
  ON public.family_account_shares
  FOR ALL
  USING (auth.uid() = owner_user_id)
  WITH CHECK (auth.uid() = owner_user_id);

DROP POLICY IF EXISTS "family_account_shares_member_read" ON public.family_account_shares;
CREATE POLICY "family_account_shares_member_read"
  ON public.family_account_shares
  FOR SELECT
  USING (auth.uid() = member_user_id AND is_active = TRUE AND revoked_at IS NULL);

COMMIT;
