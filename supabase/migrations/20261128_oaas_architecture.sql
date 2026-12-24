-- ==============================================================================
-- FiFlow V2 — OaaS Architecture & Relational Persistence Migration
-- File: supabase/migrations/20261128_oaas_architecture.sql
-- Description:
--   1. Reconciliação Automática de Transferências Internas e Faturas (RPC + Trigger)
--   2. Escopo Tributário e Fiscal (tax_scope: personal, business, deductible_irpf)
--   3. Cofre de Economia FiFlow (savings_vault)
--   4. Snapshots Históricos de Raio-X de Vazamentos (financial_xray_snapshots)
--   5. Caixa de Aprovações Executivas e Alertas Proativos (proactive_insights)
--   6. Contas Recorrentes e Previsão de Despesas (recurring_bills)
--   7. Extensões de Perfil e Preferências do Usuário (user_profiles, user_settings)
--   8. Row Level Security (RLS) e Índices de Alta Performance
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. EXTENSÕES DE COLUNAS EM TABELAS EXISTENTES
-- ------------------------------------------------------------------------------

-- 1.1 Transactions: Reconciliação, Limpeza de Estabelecimento e Escopo Fiscal
ALTER TABLE IF EXISTS public.transactions
  ADD COLUMN IF NOT EXISTS is_internal_transfer BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS clean_merchant_name TEXT,
  ADD COLUMN IF NOT EXISTS tax_scope TEXT DEFAULT 'personal',
  ADD COLUMN IF NOT EXISTS matched_transfer_id INTEGER;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'transactions_tax_scope_check'
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT transactions_tax_scope_check
      CHECK (tax_scope IN ('personal', 'business', 'deductible_irpf'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'transactions_matched_transfer_fk'
  ) THEN
    ALTER TABLE public.transactions
      ADD CONSTRAINT transactions_matched_transfer_fk
      FOREIGN KEY (matched_transfer_id) REFERENCES public.transactions(id) ON DELETE SET NULL;
  END IF;
END $$;

-- 1.2 Categorization Rules: Escopo Fiscal Automático
ALTER TABLE IF EXISTS public.categorization_rules
  ADD COLUMN IF NOT EXISTS tax_scope TEXT DEFAULT 'personal';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'categorization_rules_tax_scope_check'
  ) THEN
    ALTER TABLE public.categorization_rules
      ADD CONSTRAINT categorization_rules_tax_scope_check
      CHECK (tax_scope IN ('personal', 'business', 'deductible_irpf'));
  END IF;
END $$;

-- 1.3 User Settings: Preferências Financeiras, Privacidade e IA
ALTER TABLE IF EXISTS public.user_settings
  ADD COLUMN IF NOT EXISTS privacy_hidden BOOLEAN DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS month_start_day INTEGER DEFAULT 1,
  ADD COLUMN IF NOT EXISTS notification_preferences JSONB DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS pro_labore_tax_rate NUMERIC(5,2) DEFAULT 6.0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'user_settings_month_start_day_check'
  ) THEN
    ALTER TABLE public.user_settings
      ADD CONSTRAINT user_settings_month_start_day_check
      CHECK (month_start_day BETWEEN 1 AND 31);
  END IF;
END $$;

-- 1.4 User Profiles: Dados Cadastrais e Fiscais Complementares
ALTER TABLE IF EXISTS public.user_profiles
  ADD COLUMN IF NOT EXISTS first_name TEXT,
  ADD COLUMN IF NOT EXISTS last_name TEXT,
  ADD COLUMN IF NOT EXISTS phone TEXT,
  ADD COLUMN IF NOT EXISTS cpf TEXT,
  ADD COLUMN IF NOT EXISTS country TEXT DEFAULT 'Brasil',
  ADD COLUMN IF NOT EXISTS city TEXT,
  ADD COLUMN IF NOT EXISTS address TEXT,
  ADD COLUMN IF NOT EXISTS postal_code TEXT;

-- ------------------------------------------------------------------------------
-- 2. NOVAS TABELAS RELACIONAIS OaaS
-- ------------------------------------------------------------------------------

-- 2.1 Cofre de Economia FiFlow (savings_vault)
CREATE TABLE IF NOT EXISTS public.savings_vault (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT NOT NULL,
  source_transaction_id INTEGER REFERENCES public.transactions(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  category_name TEXT,
  monthly_amount NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  annualized_amount NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  action_type TEXT DEFAULT 'subscription_cancel' CHECK (action_type IN ('subscription_cancel', 'fee_refund', 'interest_avoided', 'negotiation', 'other')),
  status TEXT DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'active', 'reverted')),
  resolution_details JSONB DEFAULT '{}'::jsonb,
  confirmed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2.2 Snapshots Históricos de Raio-X de Vazamentos (financial_xray_snapshots)
CREATE TABLE IF NOT EXISTS public.financial_xray_snapshots (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT NOT NULL,
  fees_quarterly NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  subscriptions_annualized NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  micro_quarterly NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  total_annual_savings NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  idle_cash NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  idle_cash_monthly_loss NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  actions_payload JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2.3 Caixa de Aprovações Executivas e Alertas Proativos (proactive_insights)
CREATE TABLE IF NOT EXISTS public.proactive_insights (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  impact_amount NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  impact_period TEXT NOT NULL DEFAULT 'monthly' CHECK (impact_period IN ('one_off', 'monthly', 'annual')),
  action_label TEXT,
  action_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

-- 2.4 Contas Recorrentes e Previsão de Despesas (recurring_bills)
CREATE TABLE IF NOT EXISTS public.recurring_bills (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  clean_merchant_name TEXT,
  amount NUMERIC(15,2) NOT NULL DEFAULT 0.00,
  due_day INTEGER CHECK (due_day BETWEEN 1 AND 31),
  category_name TEXT DEFAULT 'Outros',
  category_id INTEGER REFERENCES public.categories(id) ON DELETE SET NULL,
  source TEXT NOT NULL DEFAULT 'open_finance' CHECK (source IN ('open_finance', 'manual', 'ai_predicted')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'paid', 'dismissed')),
  last_paid_at DATE,
  next_due_date DATE,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ------------------------------------------------------------------------------
-- 3. FUNÇÃO POSTGRESQL & RPC: RECONCILIAÇÃO AUTOMÁTICA DE TRANSFERÊNCIAS (reconcile_internal_transfers)
-- ------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.reconcile_internal_transfers(p_user_id TEXT)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_count INTEGER := 0;
  v_rec RECORD;
  v_match RECORD;
BEGIN
  -- Percorre transações de saída (débito / amount negativo) ainda não marcadas como transferência interna
  FOR v_rec IN
    SELECT id, user_id, account_id, amount, transaction_date, description
    FROM public.transactions
    WHERE user_id = p_user_id
      AND amount < 0
      AND is_internal_transfer = FALSE
    ORDER BY transaction_date DESC, id DESC
  LOOP
    -- Busca contraparte de entrada (crédito / amount positivo) de mesmo valor (margem 0.05) em até 2 dias de intervalo
    SELECT id, user_id, account_id, amount, transaction_date
    INTO v_match
    FROM public.transactions
    WHERE user_id = p_user_id
      AND id <> v_rec.id
      AND (account_id IS DISTINCT FROM v_rec.account_id OR account_id IS NULL)
      AND is_internal_transfer = FALSE
      AND amount > 0
      AND ABS(ABS(amount) - ABS(v_rec.amount)) <= 0.05
      AND ABS(transaction_date - v_rec.transaction_date) <= 2
    LIMIT 1;

    IF FOUND THEN
      -- Atualiza ambas as pontas para neutralizar impacto em Receitas/Despesas
      UPDATE public.transactions
      SET is_internal_transfer = TRUE,
          matched_transfer_id = v_match.id,
          affects_income = FALSE,
          affects_expenses = FALSE,
          updated_at = NOW()
      WHERE id = v_rec.id;

      UPDATE public.transactions
      SET is_internal_transfer = TRUE,
          matched_transfer_id = v_rec.id,
          affects_income = FALSE,
          affects_expenses = FALSE,
          updated_at = NOW()
      WHERE id = v_match.id;

      v_count := v_count + 1;
    END IF;
  END LOOP;

  -- Reconciliação específica de pagamentos de fatura de cartão de crédito
  UPDATE public.transactions
  SET is_internal_transfer = TRUE,
      affects_income = FALSE,
      affects_expenses = FALSE,
      updated_at = NOW()
  WHERE user_id = p_user_id
    AND is_internal_transfer = FALSE
    AND (
      description ~* '(PAGTO|PAGAMENTO|PGTO|LIQUIDACAO).*(FATURA|CARTAO|CREDITO)'
      OR description ~* 'FATURA.*(PAGA|LIQUIDADA)'
    );

  RETURN jsonb_build_object(
    'success', true,
    'user_id', p_user_id,
    'reconciled_pairs', v_count,
    'timestamp', NOW()
  );
END;
$$;

-- 3.1 Trigger pós-inserção/atualização para disparar reconciliação quando transação for criada
CREATE OR REPLACE FUNCTION public.trg_transactions_auto_reconcile_fn()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  -- Se for uma transação com indício de transferência ou pagamento entre contas, tenta reconciliar
  IF NEW.is_transfer = TRUE OR NEW.description ~* '(TRANSF|TRANSFERENCIA|PIX|TED|DOC|FATURA|PAGTO)' THEN
    PERFORM public.reconcile_internal_transfers(NEW.user_id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_transactions_auto_reconcile ON public.transactions;
CREATE TRIGGER trg_transactions_auto_reconcile
  AFTER INSERT OR UPDATE OF amount, transaction_date, is_transfer
  ON public.transactions
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_transactions_auto_reconcile_fn();

-- ------------------------------------------------------------------------------
-- 4. ÍNDICES DE ALTA PERFORMANCE
-- ------------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_transactions_user_date
  ON public.transactions (user_id, transaction_date DESC);

CREATE INDEX IF NOT EXISTS idx_transactions_user_category
  ON public.transactions (user_id, category_id);

CREATE INDEX IF NOT EXISTS idx_transactions_user_account
  ON public.transactions (user_id, account_id);

CREATE INDEX IF NOT EXISTS idx_transactions_user_internal_transfer
  ON public.transactions (user_id, is_internal_transfer)
  WHERE is_internal_transfer = TRUE;

CREATE INDEX IF NOT EXISTS idx_transactions_user_tax_scope
  ON public.transactions (user_id, tax_scope);

CREATE INDEX IF NOT EXISTS idx_savings_vault_user_status
  ON public.savings_vault (user_id, status);

CREATE INDEX IF NOT EXISTS idx_xray_snapshots_user_created
  ON public.financial_xray_snapshots (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_proactive_insights_user_status
  ON public.proactive_insights (user_id, status, priority);

CREATE INDEX IF NOT EXISTS idx_recurring_bills_user_status
  ON public.recurring_bills (user_id, status, due_day);

-- ------------------------------------------------------------------------------
-- 5. SEGURANÇA: HABILITAÇÃO DE ROW LEVEL SECURITY (RLS) E POLÍTICAS EXPLÍCITAS
-- ------------------------------------------------------------------------------

ALTER TABLE public.transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categorization_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.budgets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financial_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.synced_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.savings_vault ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financial_xray_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.proactive_insights ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_bills ENABLE ROW LEVEL SECURITY;

-- Políticas de Acesso Seguro para savings_vault
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'savings_vault' AND policyname = 'Users can manage own savings_vault'
  ) THEN
    CREATE POLICY "Users can manage own savings_vault" ON public.savings_vault
      FOR ALL
      USING (auth.uid()::text = user_id)
      WITH CHECK (auth.uid()::text = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'savings_vault' AND policyname = 'Service role full access to savings_vault'
  ) THEN
    CREATE POLICY "Service role full access to savings_vault" ON public.savings_vault
      FOR ALL
      USING (auth.jwt() ->> 'role' = 'service_role')
      WITH CHECK (auth.jwt() ->> 'role' = 'service_role');
  END IF;
END $$;

-- Políticas de Acesso Seguro para financial_xray_snapshots
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'financial_xray_snapshots' AND policyname = 'Users can manage own financial_xray_snapshots'
  ) THEN
    CREATE POLICY "Users can manage own financial_xray_snapshots" ON public.financial_xray_snapshots
      FOR ALL
      USING (auth.uid()::text = user_id)
      WITH CHECK (auth.uid()::text = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'financial_xray_snapshots' AND policyname = 'Service role full access to financial_xray_snapshots'
  ) THEN
    CREATE POLICY "Service role full access to financial_xray_snapshots" ON public.financial_xray_snapshots
      FOR ALL
      USING (auth.jwt() ->> 'role' = 'service_role')
      WITH CHECK (auth.jwt() ->> 'role' = 'service_role');
  END IF;
END $$;

-- Políticas de Acesso Seguro para proactive_insights
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'proactive_insights' AND policyname = 'Users can manage own proactive_insights'
  ) THEN
    CREATE POLICY "Users can manage own proactive_insights" ON public.proactive_insights
      FOR ALL
      USING (auth.uid()::text = user_id)
      WITH CHECK (auth.uid()::text = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'proactive_insights' AND policyname = 'Service role full access to proactive_insights'
  ) THEN
    CREATE POLICY "Service role full access to proactive_insights" ON public.proactive_insights
      FOR ALL
      USING (auth.jwt() ->> 'role' = 'service_role')
      WITH CHECK (auth.jwt() ->> 'role' = 'service_role');
  END IF;
END $$;

-- Políticas de Acesso Seguro para recurring_bills
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'recurring_bills' AND policyname = 'Users can manage own recurring_bills'
  ) THEN
    CREATE POLICY "Users can manage own recurring_bills" ON public.recurring_bills
      FOR ALL
      USING (auth.uid()::text = user_id)
      WITH CHECK (auth.uid()::text = user_id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'recurring_bills' AND policyname = 'Service role full access to recurring_bills'
  ) THEN
    CREATE POLICY "Service role full access to recurring_bills" ON public.recurring_bills
      FOR ALL
      USING (auth.jwt() ->> 'role' = 'service_role')
      WITH CHECK (auth.jwt() ->> 'role' = 'service_role');
  END IF;
END $$;
