-- ==============================================================================
-- FiFlow V2 — SaaS Plans, Entitlements (Feature Gating) & Bilateral Referrals (D+8)
-- File: supabase/migrations/20261129_plans_and_referrals.sql
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. ASSINATURAS E CONFIGURAÇÃO DE PLANOS POR USUÁRIO (user_subscriptions)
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

-- Continuidade da conta titular padrão como Pro Anual (sem afetar demais contas, que assumem Freemium)
INSERT INTO public.user_subscriptions (
  user_id,
  plan,
  billing_cycle,
  status,
  source,
  current_period_start,
  current_period_end
)
VALUES (
  '75d64592-aac8-4098-b612-450a0bfde759',
  'pro',
  'annual',
  'active',
  'owner_default',
  NOW(),
  NOW() + INTERVAL '365 days'
)
ON CONFLICT (user_id) DO NOTHING;

-- ------------------------------------------------------------------------------
-- 2. CONTADORES MENSAIS DE USO (usage_counters)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.usage_counters (
  user_id TEXT NOT NULL,
  period_ym TEXT NOT NULL,
  ofx_csv_imported_count INTEGER NOT NULL DEFAULT 0,
  ai_managed_requests_count INTEGER NOT NULL DEFAULT 0,
  ai_byok_requests_count INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, period_ym)
);

-- ------------------------------------------------------------------------------
-- 3. CARTEIRA BILATERAL DE INDICAÇÕES (referral_wallets)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.referral_wallets (
  user_id TEXT PRIMARY KEY,
  referral_code TEXT UNIQUE NOT NULL,
  available_balance NUMERIC(12,2) NOT NULL DEFAULT 0,
  pending_balance NUMERIC(12,2) NOT NULL DEFAULT 0,
  lifetime_earned NUMERIC(12,2) NOT NULL DEFAULT 0,
  annual_earned_year INTEGER NOT NULL DEFAULT EXTRACT(YEAR FROM NOW())::INTEGER,
  annual_earned_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
  affiliate_eligible BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ------------------------------------------------------------------------------
-- 4. REGISTRO DE INDICAÇÕES CONVERTIDAS E CARÊNCIA D+8 (referrals)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.referrals (
  id BIGSERIAL PRIMARY KEY,
  referrer_user_id TEXT NOT NULL,
  referred_user_id TEXT NOT NULL,
  referred_email TEXT,
  referral_code TEXT NOT NULL,
  subscribed_plan TEXT NOT NULL CHECK (subscribed_plan IN ('premium', 'pro')),
  billing_cycle TEXT NOT NULL CHECK (billing_cycle IN ('monthly', 'annual')),
  reward_amount NUMERIC(12,2) NOT NULL,
  referred_benefit TEXT NOT NULL DEFAULT '15 dias grátis de teste (ou 50% OFF na 1ª fatura)',
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'AVAILABLE', 'CANCELLED', 'APPLIED')),
  first_invoice_paid_at TIMESTAMPTZ,
  release_at TIMESTAMPTZ,
  released_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  cancel_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ------------------------------------------------------------------------------
-- 5. EXTRATO IMUTÁVEL DE CRÉDITOS DE INDICAÇÃO (referral_ledger)
-- ------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.referral_ledger (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT NOT NULL,
  referral_id BIGINT REFERENCES public.referrals(id) ON DELETE SET NULL,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('CREDIT_PENDING', 'CREDIT_AVAILABLE', 'CREDIT_CANCELLED', 'DEBIT_INVOICE', 'DEBIT_FREEMIUM_PASS')),
  amount NUMERIC(12,2) NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ------------------------------------------------------------------------------
-- 6. ÍNDICES DE PERFORMANCE
-- ------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_user_subscriptions_plan ON public.user_subscriptions (plan, status);
CREATE INDEX IF NOT EXISTS idx_usage_counters_period ON public.usage_counters (user_id, period_ym);
CREATE INDEX IF NOT EXISTS idx_referrals_referrer_status ON public.referrals (referrer_user_id, status, release_at);
CREATE INDEX IF NOT EXISTS idx_referrals_referred ON public.referrals (referred_user_id);
CREATE INDEX IF NOT EXISTS idx_referral_ledger_user ON public.referral_ledger (user_id, created_at DESC);

-- ------------------------------------------------------------------------------
-- 7. FUNÇÃO POSTGRESQL DE LIQUIDAÇÃO D+8 E TETO ANUAL (settle_matured_referrals)
-- ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.settle_matured_referrals(p_user_id TEXT DEFAULT NULL)
RETURNS TABLE(settled_count INTEGER, total_released NUMERIC)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  rec RECORD;
  v_plan TEXT;
  v_cap NUMERIC(12,2);
  v_cur_year INTEGER := EXTRACT(YEAR FROM NOW())::INTEGER;
  v_year_amt NUMERIC(12,2);
  v_allow NUMERIC(12,2);
  v_count INTEGER := 0;
  v_sum NUMERIC(12,2) := 0;
BEGIN
  FOR rec IN
    SELECT *
    FROM public.referrals
    WHERE status = 'PENDING'
      AND first_invoice_paid_at IS NOT NULL
      AND release_at IS NOT NULL
      AND NOW() >= release_at
      AND (p_user_id IS NULL OR referrer_user_id = p_user_id)
    ORDER BY created_at ASC
  LOOP
    SELECT COALESCE(us.plan, 'freemium')
      INTO v_plan
      FROM public.user_subscriptions us
     WHERE us.user_id = rec.referrer_user_id;

    v_cap := CASE WHEN v_plan = 'pro' THEN 599.40 ELSE 299.40 END;

    INSERT INTO public.referral_wallets (user_id, referral_code, annual_earned_year)
    VALUES (
      rec.referrer_user_id,
      'FF-' || UPPER(SUBSTRING(MD5(rec.referrer_user_id), 1, 8)),
      v_cur_year
    )
    ON CONFLICT (user_id) DO NOTHING;

    SELECT CASE WHEN rw.annual_earned_year = v_cur_year THEN rw.annual_earned_amount ELSE 0 END
      INTO v_year_amt
      FROM public.referral_wallets rw
     WHERE rw.user_id = rec.referrer_user_id;

    v_allow := LEAST(rec.reward_amount, GREATEST(0, v_cap - COALESCE(v_year_amt, 0)));

    UPDATE public.referrals
       SET status = 'AVAILABLE',
           released_at = NOW()
     WHERE id = rec.id;

    UPDATE public.referral_wallets
       SET pending_balance = GREATEST(0, pending_balance - rec.reward_amount),
           available_balance = available_balance + v_allow,
           lifetime_earned = lifetime_earned + v_allow,
           annual_earned_year = v_cur_year,
           annual_earned_amount = COALESCE(v_year_amt, 0) + v_allow,
           affiliate_eligible = (COALESCE(v_year_amt, 0) + v_allow >= v_cap),
           updated_at = NOW()
     WHERE user_id = rec.referrer_user_id;

    INSERT INTO public.referral_ledger (user_id, referral_id, entry_type, amount, description)
    VALUES (
      rec.referrer_user_id,
      rec.id,
      'CREDIT_AVAILABLE',
      v_allow,
      'Liberação D+8 concluída após confirmação e prazo CDC'
    );

    v_count := v_count + 1;
    v_sum := v_sum + v_allow;
  END LOOP;

  RETURN QUERY SELECT v_count, v_sum;
END;
$$;

-- ------------------------------------------------------------------------------
-- 8. ROW LEVEL SECURITY (RLS) EM TODAS AS TABELAS NOVAS
-- ------------------------------------------------------------------------------
ALTER TABLE public.user_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usage_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.referral_ledger ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'user_subscriptions' AND policyname = 'user_subscriptions_own_all') THEN
    CREATE POLICY user_subscriptions_own_all ON public.user_subscriptions
      FOR ALL USING (auth.uid()::text = user_id) WITH CHECK (auth.uid()::text = user_id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'usage_counters' AND policyname = 'usage_counters_own_all') THEN
    CREATE POLICY usage_counters_own_all ON public.usage_counters
      FOR ALL USING (auth.uid()::text = user_id) WITH CHECK (auth.uid()::text = user_id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'referral_wallets' AND policyname = 'referral_wallets_own_all') THEN
    CREATE POLICY referral_wallets_own_all ON public.referral_wallets
      FOR ALL USING (auth.uid()::text = user_id) WITH CHECK (auth.uid()::text = user_id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'referrals' AND policyname = 'referrals_own_select') THEN
    CREATE POLICY referrals_own_select ON public.referrals
      FOR SELECT USING (auth.uid()::text = referrer_user_id OR auth.uid()::text = referred_user_id);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'referral_ledger' AND policyname = 'referral_ledger_own_select') THEN
    CREATE POLICY referral_ledger_own_select ON public.referral_ledger
      FOR SELECT USING (auth.uid()::text = user_id);
  END IF;
END $$;
