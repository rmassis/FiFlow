-- ==============================================================================
-- FiFlow V2 — Gestão Profissional de Planos, Assinaturas e Concessões Temporárias
-- Arquivo: supabase/migrations/20261213_plan_access_grants_and_rls.sql
-- Padrão SaaS de Mercado:
--   1) public.user_subscriptions: assinatura base de cada usuário (freemium/premium/pro)
--   2) public.plan_access_grants: concessões temporárias (testes estendidos, beta, cortesia, VIP)
--      com precedência sobre a assinatura base e expiração automática sem perda de dados.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. TABELA DE ASSINATURAS BASE (user_subscriptions)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_subscriptions (
  user_id TEXT PRIMARY KEY,
  plan TEXT NOT NULL DEFAULT 'freemium' CHECK (plan IN ('freemium', 'premium', 'pro')),
  billing_cycle TEXT NOT NULL DEFAULT 'monthly' CHECK (billing_cycle IN ('monthly', 'annual')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'trialing', 'past_due', 'canceled', 'expired')),
  source TEXT NOT NULL DEFAULT 'default',
  current_period_start TIMESTAMPTZ,
  current_period_end TIMESTAMPTZ,
  trial_ends_at TIMESTAMPTZ,
  byok_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  auto_revert_to_freemium BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_user_subscriptions_plan ON public.user_subscriptions (plan, status);

-- ------------------------------------------------------------------------------
-- 2. TABELA DE CONCESSÕES TEMPORÁRIAS & VIP (plan_access_grants)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.plan_access_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT,
  user_email TEXT NOT NULL,
  granted_plan TEXT NOT NULL CHECK (granted_plan IN ('premium', 'pro')),
  grant_type TEXT NOT NULL DEFAULT 'trial_extension'
    CHECK (grant_type IN ('trial_extension', 'beta_tester', 'vip_lifetime', 'partner', 'support_comp')),
  starts_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ, -- NULL = vitalício; data futura = expira automaticamente
  revoked_at TIMESTAMPTZ, -- preenchido para revogar imediatamente mantendo auditoria
  granted_by TEXT NOT NULL DEFAULT 'admin',
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_plan_grants_user_id
  ON public.plan_access_grants (user_id)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_plan_grants_email_lower
  ON public.plan_access_grants (LOWER(user_email))
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_plan_grants_active_window
  ON public.plan_access_grants (granted_plan, expires_at)
  WHERE revoked_at IS NULL;

-- ------------------------------------------------------------------------------
-- 3. ROW LEVEL SECURITY (RLS)
-- ------------------------------------------------------------------------------
ALTER TABLE public.user_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plan_access_grants ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'user_subscriptions' AND policyname = 'users_read_own_subscription'
  ) THEN
    CREATE POLICY users_read_own_subscription
      ON public.user_subscriptions
      FOR SELECT
      TO authenticated
      USING (auth.uid()::text = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'plan_access_grants' AND policyname = 'users_read_own_plan_grants'
  ) THEN
    CREATE POLICY users_read_own_plan_grants
      ON public.plan_access_grants
      FOR SELECT
      TO authenticated
      USING (
        auth.uid()::text = user_id
        OR LOWER(COALESCE(auth.jwt() ->> 'email', '')) = LOWER(user_email)
      );
  END IF;
END $$;

-- ------------------------------------------------------------------------------
-- 4. CONCESSÕES INICIAIS VIP VITALÍCIO (Rodrigo & Paola Magalhães Ninck)
-- ------------------------------------------------------------------------------
INSERT INTO public.user_subscriptions (user_id, plan, billing_cycle, status, source, current_period_start, current_period_end)
VALUES
  ('75d64592-aac8-4098-b612-450a0bfde759', 'pro', 'annual', 'active', 'vip_lifetime', NOW(), NULL),
  ('c98e4df1-f307-4c62-93fd-34cc0a6f6c15', 'pro', 'annual', 'active', 'vip_lifetime', NOW(), NULL),
  ('23fedd68-76a5-4c81-9730-39cb1810a336', 'pro', 'annual', 'active', 'vip_lifetime', NOW(), NULL)
ON CONFLICT (user_id) DO UPDATE SET
  plan = EXCLUDED.plan,
  billing_cycle = EXCLUDED.billing_cycle,
  status = EXCLUDED.status,
  source = EXCLUDED.source,
  current_period_end = NULL,
  updated_at = NOW();

INSERT INTO public.plan_access_grants (user_id, user_email, granted_plan, grant_type, starts_at, expires_at, granted_by, reason)
SELECT v.user_id, v.user_email, 'pro', 'vip_lifetime', NOW(), NULL, 'rodrigo_owner', v.reason
FROM (
  VALUES
    ('75d64592-aac8-4098-b612-450a0bfde759', 'rmassis1@gmail.com', 'Acesso Pro Vitalício — Fundador / Titular'),
    ('c98e4df1-f307-4c62-93fd-34cc0a6f6c15', 'rodrigo-de-assis@hotmail.com', 'Acesso Pro Vitalício — Conta secundária Titular'),
    ('23fedd68-76a5-4c81-9730-39cb1810a336', 'eu.paolamagalhaes@gmail.com', 'Acesso Pro Vitalício — Paola Magalhães Ninck')
) AS v(user_id, user_email, reason)
WHERE NOT EXISTS (
  SELECT 1
  FROM public.plan_access_grants g
  WHERE LOWER(g.user_email) = LOWER(v.user_email)
    AND g.grant_type = 'vip_lifetime'
    AND g.revoked_at IS NULL
);

-- ==============================================================================
-- EXEMPLOS DE USO PARA CONCEDER ACESSOS TEMPORÁRIOS DE TESTE:
--
-- 1) Conceder 30 dias de plano PRO para um testador pelo e-mail:
-- INSERT INTO public.plan_access_grants (user_email, granted_plan, grant_type, expires_at, granted_by, reason)
-- VALUES ('convidado@exemplo.com', 'pro', 'trial_extension', NOW() + INTERVAL '30 days', 'rodrigo_owner', 'Teste estendido 30 dias Pro');
--
-- 2) Conceder 15 dias de plano PREMIUM:
-- INSERT INTO public.plan_access_grants (user_email, granted_plan, grant_type, expires_at, granted_by, reason)
-- VALUES ('convidado@exemplo.com', 'premium', 'beta_tester', NOW() + INTERVAL '15 days', 'rodrigo_owner', 'Teste Beta Premium');
--
-- 3) Revogar antes do prazo:
-- UPDATE public.plan_access_grants SET revoked_at = NOW(), updated_at = NOW()
-- WHERE LOWER(user_email) = LOWER('convidado@exemplo.com') AND revoked_at IS NULL;
-- ==============================================================================
