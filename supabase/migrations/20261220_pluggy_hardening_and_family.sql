-- 20261220_pluggy_hardening_and_family.sql
-- Migração não-destrutiva e reversível para rastreabilidade Open Finance (Pluggy),
-- idempotência de webhooks e estrutura multi-titular do Plano Familiar com RLS.

-- 1. Rastreabilidade do ciclo de vida em public.bank_connections
ALTER TABLE IF EXISTS public.bank_connections
  ADD COLUMN IF NOT EXISTS disconnected_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_successful_sync_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_error_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_bank_connections_item_id
  ON public.bank_connections (item_id);

CREATE INDEX IF NOT EXISTS idx_bank_connections_user_active
  ON public.bank_connections (user_id, is_active);

-- 2. Auditoria e idempotência de eventos de webhook Pluggy
CREATE TABLE IF NOT EXISTS public.pluggy_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_key TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  item_id TEXT,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'processed',
  error_message TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pluggy_webhook_events_item_id
  ON public.pluggy_webhook_events (item_id);

ALTER TABLE public.pluggy_webhook_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "pluggy_webhook_events_service_only" ON public.pluggy_webhook_events;
CREATE POLICY "pluggy_webhook_events_service_only"
  ON public.pluggy_webhook_events
  FOR ALL
  USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

-- 3. Estrutura do Plano Familiar (múltiplos titulares com autorização explícita por conta)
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
