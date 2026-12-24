(function (window, document) {
  'use strict';

  const PLAN_CATALOG = {
    freemium: {
      id: 'freemium',
      name: 'Freemium',
      badge: 'Gratuito para Começar',
      monthlyPrice: 0,
      annualMonthlyPrice: 0,
      annualTotalPrice: 0,
      summarySubtitle: 'Grátis para sempre na nuvem protegida para organizar suas contas',
      features: [
        'Lançamentos manuais ilimitados sincronizados na nuvem',
        'Importação de extratos do banco (até 200 lançamentos/mês)',
        'Painel principal com gráficos essenciais de receitas e gastos',
        'Seus dados guardados com segurança mesmo se mudar de plano'
      ]
    },
    premium: {
      id: 'premium',
      name: 'Premium',
      badge: 'Lote Fundador • Bancos no Automático',
      monthlyPrice: 14.9,
      annualMonthlyPrice: 9.9,
      annualTotalPrice: 118.8,
      summarySubtitle: 'Conexão automática (até 3 bancos) + extratos ilimitados + inflação e juros',
      features: [
        'Tudo do plano gratuito Freemium na nuvem protegida',
        'Importação ilimitada de extratos do seu banco',
        'Conexão automática com até 3 bancos ou cartões (Open Finance)',
        'Inflação (IPCA) e juros (Selic e CDI) atualizados em tempo real'
      ]
    },
    pro: {
      id: 'pro',
      name: 'Pro',
      badge: 'Lote Fundador • Assistente IA + Simuladores',
      monthlyPrice: 24.9,
      annualMonthlyPrice: 16.58,
      annualTotalPrice: 199.0,
      summarySubtitle: 'Até 6 bancos conectados + Assistente com IA + 4 Simuladores de Dinheiro',
      features: [
        'Tudo do plano Premium + até 6 bancos ou cartões conectados',
        'Assistente Financeiro com IA: 100 perguntas/mês ou ilimitado com sua própria conta de IA',
        'Alertas inteligentes de gastos e cobranças repetidas no cartão',
        '4 Simuladores: Mapa de Gastos, Termômetro de Dívidas, Poder de Compra e Ganho Real'
      ]
    }
  };

  function brl(val) {
    return Number(val || 0).toLocaleString('pt-BR', {
      style: 'currency',
      currency: 'BRL'
    });
  }

  function showToast(message, type) {
    let container = document.getElementById('fiHomeToastContainer');
    if (!container) {
      container = document.createElement('div');
      container.id = 'fiHomeToastContainer';
      container.style.cssText =
        'position:fixed;bottom:24px;right:24px;z-index:999999;display:flex;flex-direction:column;gap:8px;pointer-events:none;';
      document.body.appendChild(container);
    }
    const toast = document.createElement('div');
    const bg = type === 'success' ? '#15803D' : type === 'error' ? '#DC2626' : '#0F172A';
    toast.style.cssText = `background:${bg};color:#fff;padding:12px 18px;border-radius:12px;font-size:14px;font-weight:600;box-shadow:0 10px 28px rgba(0,0,0,0.2);pointer-events:auto;max-width:380px;`;
    toast.textContent = message;
    container.appendChild(toast);
    setTimeout(() => toast.remove(), 4500);
  }

  function maskCpf(v) {
    v = String(v || '').replace(/\D/g, '').slice(0, 14);
    if (v.length > 11) {
      return v.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
    }
    return v
      .replace(/(\d{3})(\d)/, '$1.$2')
      .replace(/(\d{3})(\d)/, '$1.$2')
      .replace(/(\d{3})(\d{1,2})$/, '$1-$2');
  }

  function maskPhone(v) {
    v = String(v || '').replace(/\D/g, '').slice(0, 11);
    if (v.length > 10) {
      return v.replace(/^(\d{2})(\d{5})(\d{4})$/, '($1) $2-$3');
    }
    return v.replace(/^(\d{2})(\d{4})(\d{0,4})$/, '($1) $2-$3');
  }

  function maskCep(v) {
    v = String(v || '').replace(/\D/g, '').slice(0, 8);
    return v.length > 5 ? `${v.slice(0, 5)}-${v.slice(5)}` : v;
  }

  function maskCard(v) {
    return String(v || '').replace(/\D/g, '').slice(0, 16).replace(/(\d{4})(?=\d)/g, '$1 ');
  }

  function maskExpiry(v) {
    v = String(v || '').replace(/\D/g, '').slice(0, 4);
    return v.length >= 2 ? `${v.slice(0, 2)}/${v.slice(2)}` : v;
  }

  function drawFallbackQrCanvas(canvasEl, text) {
    if (!canvasEl) return;
    const ctx = canvasEl.getContext('2d');
    const size = canvasEl.width || 220;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, size, size);
    let hash = 0;
    for (let i = 0; i < text.length; i++) {
      hash = (hash << 5) - hash + text.charCodeAt(i);
      hash |= 0;
    }
    const modules = 25;
    const cell = Math.floor(size / (modules + 4));
    const offset = Math.floor((size - modules * cell) / 2);
    const drawFinder = (r, c) => {
      ctx.fillStyle = '#0C4F41';
      ctx.fillRect(offset + c * cell, offset + r * cell, 7 * cell, 7 * cell);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(offset + (c + 1) * cell, offset + (r + 1) * cell, 5 * cell, 5 * cell);
      ctx.fillStyle = '#0C4F41';
      ctx.fillRect(offset + (c + 2) * cell, offset + (r + 2) * cell, 3 * cell, 3 * cell);
    };
    drawFinder(0, 0);
    drawFinder(0, modules - 7);
    drawFinder(modules - 7, 0);
    for (let r = 0; r < modules; r++) {
      for (let c = 0; c < modules; c++) {
        if ((r < 8 && c < 8) || (r < 8 && c >= modules - 8) || (r >= modules - 8 && c < 8)) continue;
        if (Math.abs(Math.sin(r * 17 + c * 31 + hash) * 10000) % 2 > 0.95) {
          ctx.fillStyle = '#0C4F41';
          ctx.fillRect(offset + c * cell, offset + r * cell, cell, cell);
        }
      }
    }
  }

  function isSalesSiteHost() {
    const host = String(window.location.hostname || '').toLowerCase();
    return host === 'www.fiflow.com.br' || host === 'fiflow.com.br';
  }

  function getCheckoutApiBase() {
    return isSalesSiteHost() ? '' : 'https://www.fiflow.com.br';
  }

  function getAuthRegisterUrl() {
    const host = String(window.location.hostname || '').toLowerCase();
    if (host === 'app.fiflow.com.br' || host === 'localhost' || host === '127.0.0.1') {
      return '/api/auth/register';
    }
    return 'https://app.fiflow.com.br/api/auth/register';
  }

  const FiFlowHomeCheckout = {
    PLAN_CATALOG,
    selectedPlan: 'premium',
    selectedCycle: 'annual',
    selectedMethod: 'PIX',
    referralCode: '',
    pollTimer: null,
    isCheckoutPage: false,

    init() {
      this.isCheckoutPage = Boolean(document.getElementById('checkoutPaidForm'));
      this.readUrlParams();
      this.syncSiteBackLinks();
      this.bindInputs();
      this.bindPlanButtons();
      this.bindNavigationEnhancements();
      this.initScreenshotTabs();
      this.setBillingCycle(this.selectedCycle);
      if (this.isCheckoutPage) {
        this.selectPlan(this.selectedPlan, this.selectedCycle, { skipScroll: true });
        this.selectMethod(this.selectedMethod);
      }
    },

    syncSiteBackLinks() {
      if (isSalesSiteHost()) return;
      document.querySelectorAll('.ff-back-home-link').forEach((a) => {
        const href = a.getAttribute('href') || '/';
        if (href === '/') a.setAttribute('href', './home.html');
        else if (href === '/#planos') a.setAttribute('href', './home.html#planos');
      });
    },

    buildCheckoutUrl(planId, cycle) {
      const p = PLAN_CATALOG[planId] ? planId : 'premium';
      const c = cycle === 'monthly' ? 'monthly' : 'annual';
      const qs = new URLSearchParams();
      qs.set('plan', p);
      if (p !== 'freemium') qs.set('cycle', c);
      if (this.referralCode) qs.set('ref', this.referralCode);
      const base = isSalesSiteHost() ? '/checkout' : './checkout.html';
      return `${base}?${qs.toString()}`;
    },

    bindNavigationEnhancements() {
      const menu = document.querySelector('.m-menu');
      const xmark = document.querySelector('.xmark');
      const bars = document.querySelector('.bars');
      const overlay = document.querySelector('.overlay');

      if (menu) {
        menu.querySelectorAll('a').forEach((link) => {
          link.addEventListener('click', () => {
            if (menu.classList.contains('left-0')) {
              menu.classList.remove('left-0');
              menu.classList.add('-left-[100%]');
              if (xmark) {
                xmark.classList.add('hidden');
                xmark.classList.remove('block');
              }
              if (bars) {
                bars.classList.remove('hidden');
                bars.classList.add('block');
              }
              if (overlay) {
                overlay.classList.remove('w-full');
                overlay.classList.add('w-0');
              }
            }
          });
        });
      }

      document.querySelectorAll('.accordion-header').forEach((header) => {
        header.addEventListener('click', () => {
          setTimeout(() => {
            const body = header.nextElementSibling;
            const expanded = body ? !body.classList.contains('hidden') : false;
            header.setAttribute('aria-expanded', expanded ? 'true' : 'false');
          }, 0);
        });
      });
    },

    readUrlParams() {
      try {
        const params = new URLSearchParams(window.location.search || '');
        const p = String(params.get('plan') || '').toLowerCase().trim();
        const c = String(params.get('cycle') || '').toLowerCase().trim();
        const ref = String(params.get('ref') || '').trim();
        if (p === 'freemium' || p === 'premium' || p === 'pro') {
          this.selectedPlan = p;
        }
        if (c === 'monthly' || c === 'annual') {
          this.selectedCycle = c;
        }
        if (ref) {
          this.referralCode = ref.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
          localStorage.setItem('fiflow_referral_code', this.referralCode);
        } else {
          this.referralCode = localStorage.getItem('fiflow_referral_code') || '';
        }
        ['checkoutReferralCode', 'freemiumReferralCode'].forEach((id) => {
          const el = document.getElementById(id);
          if (el && this.referralCode) el.value = this.referralCode;
        });
        const banner = document.getElementById('referralAppliedBanner');
        const codeSpan = document.getElementById('referralAppliedCodeText');
        if (banner && codeSpan && this.referralCode) {
          codeSpan.textContent = this.referralCode;
          banner.classList.remove('hidden');
        }
      } catch (_) {}
    },

    bindInputs() {
      const bindMask = (id, fn) => {
        const el = document.getElementById(id);
        if (el && !el.__ffMaskBound) {
          el.__ffMaskBound = true;
          el.addEventListener('input', (e) => {
            e.target.value = fn(e.target.value);
          });
        }
      };
      bindMask('checkoutCpf', maskCpf);
      bindMask('checkoutPhone', maskPhone);
      bindMask('freemiumPhone', maskPhone);
      bindMask('cardCep', maskCep);
      bindMask('cardNum', maskCard);
      bindMask('cardExpiry', maskExpiry);

      ['checkoutReferralCode', 'freemiumReferralCode'].forEach((id) => {
        const el = document.getElementById(id);
        if (el) {
          el.addEventListener('input', (e) => {
            this.referralCode = e.target.value.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
          });
        }
      });
    },

    bindPlanButtons() {
      document.querySelectorAll('[data-home-cycle]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.setBillingCycle(btn.getAttribute('data-home-cycle'));
        });
      });

      document.querySelectorAll('[data-choose-plan]').forEach((btn) => {
        const planId = btn.getAttribute('data-choose-plan');
        if (!this.isCheckoutPage && btn.tagName === 'A') {
          btn.setAttribute('href', this.buildCheckoutUrl(planId, this.selectedCycle));
        }
        btn.addEventListener('click', (e) => {
          if (!this.isCheckoutPage) {
            e.preventDefault();
            window.location.href = this.buildCheckoutUrl(planId, this.selectedCycle);
            return;
          }
          e.preventDefault();
          const noScroll = btn.getAttribute('data-no-scroll') === '1';
          this.selectPlan(planId, this.selectedCycle, { skipScroll: noScroll });
        });
      });

      document.querySelectorAll('[data-checkout-method]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.selectMethod(btn.getAttribute('data-checkout-method'));
        });
      });

      const paidForm = document.getElementById('checkoutPaidForm');
      if (paidForm) {
        paidForm.addEventListener('submit', (e) => {
          e.preventDefault();
          this.submitPaidOrder();
        });
      }

      const freemiumForm = document.getElementById('checkoutFreemiumForm');
      if (freemiumForm) {
        freemiumForm.addEventListener('submit', (e) => {
          e.preventDefault();
          this.submitFreemiumOrder();
        });
      }
    },

    initScreenshotTabs() {
      const tabs = document.querySelectorAll('[data-screen-tab]');
      const imgEl = document.getElementById('heroRealSystemImg');
      const titleEl = document.getElementById('heroRealCaptionTitle');
      const descEl = document.getElementById('heroRealCaptionDesc');

      if (!tabs.length || !imgEl) return;

      const screens = {
        dashboard: {
          src: './assets/images/dashboard/fiflow-dashboard-real.webp?v=2.81',
          title: 'Painel Principal FiFlow',
          desc: 'Veja saldo, receitas, despesas e alertas importantes em uma única tela.'
        },
        openfinance: {
          src: './assets/images/dashboard/fiflow-openfinance-real.webp?v=2.81',
          title: 'Conexão Automática com Bancos (Open Finance)',
          desc: 'Integração oficial autorizada pelo Banco Central para até 3 bancos no Premium e 6 no Pro.'
        },
        ai: {
          src: './assets/images/dashboard/fiflow-ai-prolabore-real.webp?v=2.81',
          title: 'Assistente com IA e 4 Simuladores (Pro)',
          desc: 'Respostas sobre seus gastos + Mapa de Gastos, Termômetro de Dívidas, Poder de Compra e Ganho Real.'
        }
      };

      tabs.forEach((btn) => {
        const key = btn.getAttribute('data-screen-tab');
        const data = screens[key];
        if (!data) return;
        btn.addEventListener('mouseenter', () => {
          const preload = new Image();
          preload.src = data.src;
        }, { once: true });
      });

      tabs.forEach((btn) => {
        btn.addEventListener('click', () => {
          const key = btn.getAttribute('data-screen-tab');
          const data = screens[key];
          if (!data || !imgEl) return;
          tabs.forEach((t) => {
            const active = t.getAttribute('data-screen-tab') === key;
            t.classList.toggle('ff-screen-tab-active', active);
          });
          imgEl.src = data.src;
          if (titleEl) titleEl.textContent = data.title;
          if (descEl) descEl.textContent = data.desc;
        });
      });
    },

    getSelectedPricing() {
      const plan = PLAN_CATALOG[this.selectedPlan] || PLAN_CATALOG.premium;
      const isAnnual = this.selectedCycle === 'annual';
      const chargeAmount = plan.id === 'freemium' ? 0 : isAnnual ? plan.annualTotalPrice : plan.monthlyPrice;
      const monthlyDisplay = plan.id === 'freemium' ? 0 : isAnnual ? plan.annualMonthlyPrice : plan.monthlyPrice;
      return {
        plan,
        cycle: isAnnual ? 'annual' : 'monthly',
        cycleLabel: plan.id === 'freemium' ? 'Gratuito na Nuvem' : isAnnual ? 'Anual (33% OFF)' : 'Mensal',
        chargeAmount,
        monthlyDisplay
      };
    },

    setBillingCycle(cycle) {
      this.selectedCycle = cycle === 'monthly' ? 'monthly' : 'annual';
      const isAnnual = this.selectedCycle === 'annual';

      document.querySelectorAll('[data-home-cycle]').forEach((btn) => {
        const active = btn.getAttribute('data-home-cycle') === this.selectedCycle;
        btn.classList.toggle('ff-cycle-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });

      if (!this.isCheckoutPage) {
        document.querySelectorAll('a[data-choose-plan]').forEach((a) => {
          a.setAttribute('href', this.buildCheckoutUrl(a.getAttribute('data-choose-plan'), this.selectedCycle));
        });
      }

      const premPrice = document.getElementById('homePremiumPrice');
      const premSub = document.getElementById('homePremiumSub');
      if (premPrice) premPrice.textContent = isAnnual ? 'R$ 9,90' : 'R$ 14,90';
      if (premSub) {
        premSub.textContent = isAnnual
          ? 'Cobrança anual de R$ 118,80 (economize 33%)'
          : 'Cobrança mensal flexível (ou R$ 9,90/mês no anual)';
      }

      const proPrice = document.getElementById('homeProPrice');
      const proSub = document.getElementById('homeProSub');
      if (proPrice) proPrice.textContent = isAnnual ? 'R$ 16,58' : 'R$ 24,90';
      if (proSub) {
        proSub.textContent = isAnnual
          ? 'Cobrança anual de R$ 199,00 (economize 33%)'
          : 'Cobrança mensal flexível (ou R$ 16,58/mês no anual)';
      }

      if (this.isCheckoutPage) {
        this.refreshCheckoutUI();
      }
    },

    selectPlan(planId, cycle, opts) {
      this.selectedPlan = PLAN_CATALOG[planId] ? planId : 'premium';
      if (cycle) {
        this.selectedCycle = cycle === 'monthly' ? 'monthly' : 'annual';
      }
      this.setBillingCycle(this.selectedCycle);
      if (this.isCheckoutPage) {
        this.refreshCheckoutUI();
        if (!opts?.skipScroll) {
          const sec = document.getElementById('checkout');
          if (sec) sec.scrollIntoView({ behavior: 'smooth' });
        }
      }
    },

    refreshCheckoutUI() {
      const { plan, cycle, cycleLabel, chargeAmount, monthlyDisplay } = this.getSelectedPricing();
      const isFree = plan.id === 'freemium';

      document.querySelectorAll('[data-checkout-plan-tab]').forEach((btn) => {
        const active = btn.getAttribute('data-checkout-plan-tab') === plan.id;
        btn.classList.toggle('ff-tab-active', active);
      });

      const cycleBar = document.getElementById('checkoutCycleSwitchRow');
      if (cycleBar) cycleBar.classList.toggle('hidden', isFree);

      const summaryTitle = document.getElementById('summaryPlanTitle');
      const summaryBadge = document.getElementById('summaryPlanBadge');
      const summaryCycle = document.getElementById('summaryCycleLabel');
      const summaryTotal = document.getElementById('summaryTotalValue');
      const summaryEquiv = document.getElementById('summaryMonthlyEquiv');
      const summarySub = document.getElementById('summaryPlanSubtitle');
      const summaryList = document.getElementById('summaryFeaturesList');

      if (summaryTitle) summaryTitle.textContent = `FiFlow ${plan.name}`;
      if (summaryBadge) summaryBadge.textContent = plan.badge;
      if (summaryCycle) summaryCycle.textContent = cycleLabel;
      if (summaryTotal) summaryTotal.textContent = brl(chargeAmount);
      if (summaryEquiv) {
        summaryEquiv.textContent = isFree
          ? 'Sem cartão de crédito • Ativação na hora'
          : cycle === 'annual'
            ? `Equivalente a ${brl(monthlyDisplay)}/mês • Cobrança única anual`
            : 'Renovação mensal sem fidelidade';
      }
      if (summarySub) summarySub.textContent = plan.summarySubtitle;
      if (summaryList) {
        summaryList.innerHTML = plan.features
          .map(
            (item) =>
              `<li><svg width="16" height="16" style="flex-shrink:0;margin-top:3px;" viewBox="0 0 24 24" fill="none" stroke="#15803D" stroke-width="2.4" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg><span>${item}</span></li>`
          )
          .join('');
      }

      const freeBox = document.getElementById('checkoutFreemiumWrap');
      const paidBox = document.getElementById('checkoutPaidWrap');
      const resultBox = document.getElementById('checkoutResultWrap');
      if (resultBox && !resultBox.classList.contains('hidden')) {
        resultBox.classList.add('hidden');
      }
      if (freeBox) freeBox.classList.toggle('hidden', !isFree);
      if (paidBox) paidBox.classList.toggle('hidden', isFree);

      this.updateInstallmentOptions(chargeAmount);
      this.selectMethod(this.selectedMethod);
    },

    updateInstallmentOptions(chargeAmount) {
      const sel = document.getElementById('cardInstallments');
      if (!sel) return;
      const total = Number(chargeAmount || 0);
      if (total <= 0) {
        sel.innerHTML = '<option value="1">Gratuito</option>';
        return;
      }
      const counts = this.selectedCycle === 'annual' ? [1, 2, 3, 6, 10, 12] : [1];
      sel.innerHTML = counts
        .map((n) => `<option value="${n}">${n}x de ${brl(total / n)}${n === 1 ? ' (à vista)' : ''}</option>`)
        .join('');
    },

    selectMethod(method) {
      this.selectedMethod = ['PIX', 'CREDIT_CARD'].includes(method) ? method : 'PIX';
      document.querySelectorAll('[data-checkout-method]').forEach((btn) => {
        const active = btn.getAttribute('data-checkout-method') === this.selectedMethod;
        btn.classList.toggle('ff-method-active', active);
      });

      const cardWrap = document.getElementById('cardFieldsWrap');
      if (cardWrap) {
        cardWrap.classList.toggle('hidden', this.selectedMethod !== 'CREDIT_CARD');
      }

      const { plan, chargeAmount } = this.getSelectedPricing();
      const submitBtn = document.getElementById('btnSubmitPaidOrder');
      if (submitBtn) {
        const priceLabel = brl(chargeAmount);
        if (this.selectedMethod === 'CREDIT_CARD') {
          submitBtn.textContent = `Assinar ${plan.name} no Cartão (${priceLabel})`;
        } else {
          submitBtn.textContent = `Assinar ${plan.name} via PIX (${priceLabel})`;
        }
      }
    },

    async submitFreemiumOrder() {
      const fullName = String(document.getElementById('freemiumName')?.value || '').trim();
      const email = String(document.getElementById('freemiumEmail')?.value || '').trim();
      const password = String(document.getElementById('freemiumPassword')?.value || '');
      const refCode = String(document.getElementById('freemiumReferralCode')?.value || this.referralCode || '').trim();

      if (fullName.length < 3) {
        showToast('Informe seu nome completo para criar sua conta.', 'error');
        return;
      }
      if (!email.includes('@') || !email.includes('.')) {
        showToast('Informe um e-mail válido.', 'error');
        return;
      }
      if (password.length < 6) {
        showToast('A senha precisa ter pelo menos 6 caracteres.', 'error');
        return;
      }

      const btn = document.getElementById('btnSubmitFreemiumOrder');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Criando sua conta segura na nuvem...';
      }

      try {
        const res = await fetch(getAuthRegisterUrl(), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'register',
            fullName,
            email,
            password,
            referralCode: refCode || undefined
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Não foi possível criar a conta agora.');
        }

        const freeWrap = document.getElementById('checkoutFreemiumWrap');
        const resultWrap = document.getElementById('checkoutResultWrap');
        if (freeWrap) freeWrap.classList.add('hidden');
        if (resultWrap) {
          resultWrap.classList.remove('hidden');
          resultWrap.innerHTML = `
            <div style="border-radius:16px;border:1px solid #BBF7D0;background:#F6FBF8;padding:32px;text-align:center;">
              <div style="margin:0 auto 16px;display:flex;height:60px;width:60px;align-items:center;justify-content:center;border-radius:9999px;background:#15803D;color:#FFFFFF;" aria-hidden="true">
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>
              </div>
              <h3 style="margin:0;font-size:1.45rem;font-weight:700;color:#0F172A;">Conta Gratuita Criada com Sucesso!</h3>
              <p style="margin:10px 0 0;font-size:1rem;color:#475569;">Sua conta protegida na nuvem já está pronta para <strong>${email}</strong>.</p>
              <div style="margin-top:24px;display:flex;justify-content:center;">
                <a href="https://app.fiflow.com.br/signin.html?email=${encodeURIComponent(email)}&created=1" class="ff-btn-primary">Acessar Painel FiFlow</a>
              </div>
            </div>
          `;
        }
        showToast('Conta gratuita ativada com sucesso!', 'success');
      } catch (err) {
        showToast(err.message || 'Erro ao criar conta.', 'error');
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'Ativar Conta Gratuita Freemium (R$ 0,00)';
        }
      }
    },

    async submitPaidOrder() {
      const name = String(document.getElementById('checkoutName')?.value || '').trim();
      const email = String(document.getElementById('checkoutEmail')?.value || '').trim();
      const cpf = String(document.getElementById('checkoutCpf')?.value || '').replace(/\D/g, '');
      const phone = String(document.getElementById('checkoutPhone')?.value || '').replace(/\D/g, '');
      const refCode = String(document.getElementById('checkoutReferralCode')?.value || this.referralCode || '').trim();

      if (name.length < 3) {
        showToast('Informe seu nome completo.', 'error');
        return;
      }
      if (!email.includes('@') || !email.includes('.')) {
        showToast('Informe um e-mail válido.', 'error');
        return;
      }
      if (cpf.length !== 11 && cpf.length !== 14) {
        showToast('Informe um CPF (11 dígitos) ou CNPJ (14 dígitos) válido.', 'error');
        return;
      }

      let creditCard = null;
      let creditCardHolderInfo = null;
      if (this.selectedMethod === 'CREDIT_CARD') {
        const cardNum = String(document.getElementById('cardNum')?.value || '').replace(/\s/g, '');
        const cardHolder = String(document.getElementById('cardHolder')?.value || '').trim();
        const cardExpiry = String(document.getElementById('cardExpiry')?.value || '').trim();
        const cardCvv = String(document.getElementById('cardCvv')?.value || '').trim();
        const cardCep = String(document.getElementById('cardCep')?.value || '').replace(/\D/g, '');
        const cardNumber = String(document.getElementById('cardAddressNumber')?.value || '').trim();

        const [expM, expY] = cardExpiry.split('/');
        if (cardNum.length < 15 || !cardHolder || !expM || !expY || cardCvv.length < 3) {
          showToast('Preencha todos os dados do cartão corretamente.', 'error');
          return;
        }
        creditCard = {
          holderName: cardHolder,
          number: cardNum,
          expiryMonth: expM,
          expiryYear: expY.length === 2 ? `20${expY}` : expY,
          ccv: cardCvv
        };
        creditCardHolderInfo = {
          name: cardHolder,
          email,
          cpfCnpj: cpf,
          postalCode: cardCep || '01310100',
          addressNumber: cardNumber || '100',
          phone
        };
      }

      const btn = document.getElementById('btnSubmitPaidOrder');
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Processando pagamento protegido...';
      }

      try {
        const installmentCount = parseInt(document.getElementById('cardInstallments')?.value || '1', 10) || 1;
        const apiBase = getCheckoutApiBase();
        const res = await fetch(`${apiBase}/api/create-payment`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name,
            email,
            cpf,
            phone,
            method: this.selectedMethod,
            plan: this.selectedPlan,
            billingCycle: this.selectedCycle,
            referralCode: refCode,
            installmentCount,
            creditCard,
            creditCardHolderInfo
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Não foi possível gerar o pagamento agora.');
        }

        if (this.selectedMethod === 'PIX' && data.pix) {
          this.renderPixResult(data.pix.payload, data.pix.encodedImage, data.value, data.paymentId, email, name);
          this.startPolling(data.paymentId, email, name);
        } else if (this.selectedMethod === 'CREDIT_CARD') {
          if (data.status === 'CONFIRMED' || data.status === 'RECEIVED') {
            this.renderConfirmedResult(email, name, data.paymentId);
          } else if (data.invoiceUrl) {
            window.location.href = data.invoiceUrl;
          } else {
            this.startPolling(data.paymentId, email, name);
          }
        }
      } catch (err) {
        showToast(err.message || 'Erro temporário ao finalizar pagamento. Tente novamente.', 'error');
      } finally {
        if (btn) {
          btn.disabled = false;
          this.selectMethod(this.selectedMethod);
        }
      }
    },

    renderPixResult(payload, base64Img, value, paymentId, email) {
      const paidWrap = document.getElementById('checkoutPaidWrap');
      const resultWrap = document.getElementById('checkoutResultWrap');
      if (paidWrap) paidWrap.classList.add('hidden');
      if (!resultWrap) return;

      const { plan, cycleLabel, chargeAmount } = this.getSelectedPricing();
      resultWrap.classList.remove('hidden');
      resultWrap.innerHTML = `
        <div style="border-radius:16px;border:1px solid #BBF7D0;background:#F6FBF8;padding:28px;text-align:center;">
          <span class="ff-badge">PIX Imediato • Plano ${plan.name} (${cycleLabel})</span>
          <h3 style="margin:14px 0 0;font-size:1.4rem;font-weight:700;color:#0F172A;">Pague ${brl(value ?? chargeAmount)} para ativar agora</h3>
          <p style="margin:6px 0 0;font-size:0.94rem;color:#475569;">Escaneie o código no app do seu banco ou copie a chave PIX abaixo.</p>
          <div style="margin:20px 0;display:flex;justify-content:center;">
            <div style="border-radius:14px;border:1px solid #E2E8F0;background:#FFFFFF;padding:16px;">
              ${
                base64Img
                  ? `<img src="data:image/png;base64,${base64Img}" alt="Código PIX para pagamento" style="width:208px;height:208px;display:block;" />`
                  : `<canvas id="homePixQrCanvas" width="210" height="210"></canvas>`
              }
            </div>
          </div>
          <div style="margin:0 auto;display:flex;max-width:420px;gap:8px;">
            <input id="homePixCopyInput" type="text" readonly value="${String(payload || '').replace(/"/g, '&quot;')}" class="ff-input" style="font-size:12px;" />
            <button type="button" id="homeCopyPixBtn" class="ff-btn-primary" style="flex-shrink:0;padding:0 18px;">Copiar</button>
          </div>
          <p style="margin:14px 0 0;font-size:0.82rem;color:#475569;">Aguardando confirmação automática para <strong>${email}</strong>...</p>
        </div>
      `;

      if (!base64Img) {
        drawFallbackQrCanvas(document.getElementById('homePixQrCanvas'), payload || '');
      }
      const copyBtn = document.getElementById('homeCopyPixBtn');
      const copyInput = document.getElementById('homePixCopyInput');
      if (copyBtn && copyInput) {
        copyBtn.onclick = () => {
          navigator.clipboard?.writeText(copyInput.value).catch(() => {});
          showToast('Código PIX copiado!', 'success');
        };
      }
    },

    startPolling(paymentId, email, name) {
      if (this.pollTimer) clearInterval(this.pollTimer);
      const apiBase = getCheckoutApiBase();
      this.pollTimer = setInterval(async () => {
        try {
          const r = await fetch(`${apiBase}/api/check-payment?id=${encodeURIComponent(paymentId)}`);
          if (r.ok) {
            const d = await r.json();
            if (d.isPaid) {
              clearInterval(this.pollTimer);
              this.renderConfirmedResult(email, name, d.subscriptionRef || paymentId);
            }
          }
        } catch (_) {}
      }, 4500);
    },

    renderConfirmedResult(email, name, refCode) {
      if (this.pollTimer) clearInterval(this.pollTimer);
      const paidWrap = document.getElementById('checkoutPaidWrap');
      const resultWrap = document.getElementById('checkoutResultWrap');
      if (paidWrap) paidWrap.classList.add('hidden');
      if (!resultWrap) return;

      const { plan, cycleLabel } = this.getSelectedPricing();
      const encEmail = encodeURIComponent(email);
      const encPlan = encodeURIComponent(plan.id);
      const encRef = encodeURIComponent(this.referralCode || '');
      resultWrap.classList.remove('hidden');
      resultWrap.innerHTML = `
        <div style="border-radius:16px;border:1px solid #BBF7D0;background:#F6FBF8;padding:32px;text-align:center;">
          <div style="margin:0 auto 16px;display:flex;height:60px;width:60px;align-items:center;justify-content:center;border-radius:9999px;background:#15803D;color:#FFFFFF;" aria-hidden="true">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path stroke-linecap="round" stroke-linejoin="round" d="M5 13l4 4L19 7"/></svg>
          </div>
          <h3 style="margin:0;font-size:1.45rem;font-weight:700;color:#0F172A;">Assinatura FiFlow ${plan.name} Confirmada!</h3>
          <p style="margin:10px 0 0;font-size:1rem;color:#475569;">Obrigado, <strong>${name || 'Assinante'}</strong>! Seu plano <strong>${plan.name} (${cycleLabel})</strong> já está liberado para <strong>${email}</strong>.</p>
          <div style="margin-top:24px;display:flex;flex-wrap:wrap;justify-content:center;gap:12px;">
            <a href="https://app.fiflow.com.br/signup.html?email=${encEmail}&plan=${encPlan}&ref=${encRef}&paid=1" class="ff-btn-primary">Criar senha e acessar o FiFlow</a>
            <a href="https://app.fiflow.com.br/signin.html?email=${encEmail}&plan=${encPlan}&paid=1" class="ff-btn-outline">Já tenho conta — Entrar</a>
          </div>
          <p style="margin:14px 0 0;font-size:0.82rem;color:#64748B;">Código do pedido: ${refCode || 'CONFIRMADO'}</p>
        </div>
      `;
      showToast('Pagamento confirmado com sucesso!', 'success');
    }
  };

  window.FiFlowHomeCheckout = FiFlowHomeCheckout;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => FiFlowHomeCheckout.init());
  } else {
    FiFlowHomeCheckout.init();
  }
})(window, document);
