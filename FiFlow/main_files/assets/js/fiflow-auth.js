// assets/js/fiflow-auth.js — Controlador dedicado de Login, Cadastro e Recuperação de Senha

(function (global, document) {
  'use strict';

  function getParams() {
    return new URLSearchParams(window.location.search || '');
  }

  function getSafeNextUrl() {
    const raw = String(getParams().get('next') || '').trim();
    if (
      raw &&
      !raw.startsWith('//') &&
      !/^https?:/i.test(raw) &&
      /^\/?[a-z0-9._-]+\.html(?:[?#].*)?$/i.test(raw)
    ) {
      const clean = raw.startsWith('/') ? raw.slice(1) : raw;
      if (!clean.startsWith('signin.html') && !clean.startsWith('signup.html')) {
        return clean;
      }
    }
    return 'index.html';
  }

  function setBanner(boxId, message, variant) {
    const el = document.getElementById(boxId);
    if (!el) return;
    if (!message) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    const styles = {
      error: 'background:#FEF2F2;border:1px solid #FECACA;color:#991B1B;',
      success: 'background:#EDFDF3;border:1px solid #BBF7D0;color:#14532D;',
      info: 'background:#EFF6FF;border:1px solid #BFDBFE;color:#1E3A8A;'
    };
    el.setAttribute('style', `${styles[variant] || styles.info}padding:12px 14px;border-radius:10px;font-size:13px;font-weight:600;line-height:1.45;margin-bottom:16px;`);
    el.textContent = message;
    el.classList.remove('hidden');
  }

  function setHtmlBanner(boxId, html, variant) {
    const el = document.getElementById(boxId);
    if (!el) return;
    const styles = {
      error: 'background:#FEF2F2;border:1px solid #FECACA;color:#991B1B;',
      success: 'background:#EDFDF3;border:1px solid #BBF7D0;color:#14532D;',
      info: 'background:#EFF6FF;border:1px solid #BFDBFE;color:#1E3A8A;'
    };
    el.setAttribute('style', `${styles[variant] || styles.info}padding:12px 14px;border-radius:10px;font-size:13px;font-weight:600;line-height:1.45;margin-bottom:16px;`);
    el.innerHTML = html;
    el.classList.remove('hidden');
  }

  function bindPasswordToggles(root) {
    (root || document).querySelectorAll('[data-toggle-password]').forEach((btn) => {
      if (btn.__ffPwdBound) return;
      btn.__ffPwdBound = true;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        const targetId = btn.getAttribute('data-toggle-password');
        const input = targetId ? document.getElementById(targetId) : btn.parentElement?.querySelector('input');
        if (!input) return;
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.setAttribute('aria-label', show ? 'Ocultar senha' : 'Mostrar senha');
      });
    });
  }

  function initGoogleButton() {
    const btn = document.getElementById('btnGoogleAuth');
    if (!btn) return;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      const nextUrl = getSafeNextUrl();
      if (global.FiFlowSupabaseAuth?.signInWithGoogle) {
        global.FiFlowSupabaseAuth.signInWithGoogle(nextUrl);
      }
    });
  }

  function initSignIn() {
    const form = document.getElementById('signinForm');
    if (!form) return;

    const params = getParams();
    const isRecovery =
      params.get('mode') === 'recovery' ||
      (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('fiflow_recovery_mode') === '1');

    if (!isRecovery && global.FiFlowSupabaseAuth?.hasValidSession?.()) {
      window.location.replace(getSafeNextUrl());
      return;
    }

    const emailEl = document.getElementById('signinEmail');
    const pwdEl = document.getElementById('signinPassword');
    const submitBtn = document.getElementById('btnSignInSubmit');

    const prefillEmail = String(params.get('email') || '').trim();
    if (prefillEmail && emailEl) {
      emailEl.value = prefillEmail;
    }

    if (params.get('created') === '1') {
      setBanner('authStatusBox', 'Conta criada com sucesso! Entre com seu e-mail e senha para abrir o painel.', 'success');
    } else if (params.get('paid') === '1') {
      setBanner('authStatusBox', 'Pagamento confirmado! Entre com o e-mail usado na assinatura para acessar seu plano.', 'success');
    } else if (params.get('reset') === '1') {
      setBanner('authStatusBox', 'Senha atualizada com sucesso! Faça login com sua nova senha.', 'success');
    }

    // Atalho local exibido exclusivamente em desenvolvimento local (localhost / 127.0.0.1)
    if (global.FiFlowSupabaseAuth?.isLocalHost?.() && !document.getElementById('fiflow-local-login-btn')) {
      const localBtn = document.createElement('button');
      localBtn.id = 'fiflow-local-login-btn';
      localBtn.type = 'button';
      localBtn.className = 'mt-3 flex w-full items-center justify-center rounded-lg border border-success-300 py-3 text-sm font-bold text-success-300 transition-all';
      localBtn.textContent = 'Acessar Conta Local (Desenvolvimento)';
      localBtn.addEventListener('click', () => {
        localStorage.removeItem('fiflow_signed_out');
        window.location.href = getSafeNextUrl();
      });
      form.insertAdjacentElement('afterend', localBtn);
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      setBanner('authStatusBox', '', 'info');

      const email = String(emailEl?.value || '').trim().toLowerCase();
      const password = String(pwdEl?.value || '');

      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        setBanner('authStatusBox', 'Informe um endereço de e-mail válido.', 'error');
        emailEl?.focus();
        return;
      }
      if (!password || password.length < 6) {
        setBanner('authStatusBox', 'Informe sua senha (mínimo de 6 caracteres).', 'error');
        pwdEl?.focus();
        return;
      }

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Entrando...';
      }

      try {
        await global.FiFlowSupabaseAuth.signInWithPassword(email, password);
        window.location.replace(getSafeNextUrl());
      } catch (err) {
        try {
          const diagRes = await fetch('/api/auth/register', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'diagnose-login',
              email,
              errorReason: err?.rawReason || err?.message || ''
            })
          });
          const diag = await diagRes.json().catch(() => ({}));
          if (diag?.code === 'CONFIRMED_NOW' && diag?.retrySignIn) {
            await global.FiFlowSupabaseAuth.signInWithPassword(email, password);
            window.location.replace(getSafeNextUrl());
            return;
          }
          if (diag?.code === 'GOOGLE_ONLY_ACCOUNT') {
            setBanner(
              'authStatusBox',
              diag.message || 'Esta conta foi criada com o Google. Clique em "Continuar com o Google" acima ou em "Esqueceu a senha?" para criar uma senha.',
              'info'
            );
            return;
          }
        } catch (_) {}

        setBanner('authStatusBox', err?.message || 'E-mail ou senha incorretos.', 'error');
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Entrar';
        }
      }
    });

    initRecoveryModal(isRecovery, emailEl);
  }

  function initRecoveryModal(startInResetMode, signinEmailEl) {
    const modal = document.getElementById('recoveryModal');
    if (!modal) return;

    const openBtn = document.getElementById('btnOpenRecovery');
    const closeBtns = modal.querySelectorAll('[data-close-recovery]');
    const overlay = document.getElementById('recoveryOverlay');

    const stepRequest = document.getElementById('recoveryStepRequest');
    const stepSent = document.getElementById('recoveryStepSent');
    const stepNewPwd = document.getElementById('recoveryStepNewPassword');

    const requestForm = document.getElementById('recoveryRequestForm');
    const reqEmailEl = document.getElementById('recoveryEmail');
    const reqSubmitBtn = document.getElementById('btnRecoveryRequestSubmit');
    const sentEmailEl = document.getElementById('recoverySentEmail');

    const resetForm = document.getElementById('recoveryResetForm');
    const newPwdEl = document.getElementById('recoveryNewPassword');
    const confirmPwdEl = document.getElementById('recoveryConfirmPassword');
    const resetSubmitBtn = document.getElementById('btnRecoveryResetSubmit');

    function showStep(which) {
      [stepRequest, stepSent, stepNewPwd].forEach((el) => {
        if (el) el.classList.add('hidden');
      });
      if (which) which.classList.remove('hidden');
      setBanner('recoveryStatusBox', '', 'info');
    }

    function openModal(mode) {
      modal.classList.remove('hidden');
      if (mode === 'reset') {
        showStep(stepNewPwd);
      } else {
        if (reqEmailEl && signinEmailEl?.value && !reqEmailEl.value) {
          reqEmailEl.value = signinEmailEl.value.trim();
        }
        showStep(stepRequest);
      }
    }

    function closeModal() {
      modal.classList.add('hidden');
      try {
        sessionStorage.removeItem('fiflow_recovery_mode');
      } catch {}
    }

    if (openBtn) {
      openBtn.addEventListener('click', (e) => {
        e.preventDefault();
        openModal('request');
      });
    }

    closeBtns.forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        closeModal();
      });
    });

    if (overlay) {
      overlay.addEventListener('click', closeModal);
    }

    if (requestForm) {
      requestForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        setBanner('recoveryStatusBox', '', 'info');
        const email = String(reqEmailEl?.value || '').trim().toLowerCase();
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          setBanner('recoveryStatusBox', 'Informe um endereço de e-mail válido.', 'error');
          return;
        }
        if (reqSubmitBtn) {
          reqSubmitBtn.disabled = true;
          reqSubmitBtn.textContent = 'Enviando link...';
        }
        try {
          await global.FiFlowSupabaseAuth.sendPasswordResetEmail(email);
          if (sentEmailEl) sentEmailEl.textContent = email;
          showStep(stepSent);
        } catch (err) {
          setBanner('recoveryStatusBox', err?.message || 'Não foi possível enviar o e-mail de redefinição.', 'error');
        } finally {
          if (reqSubmitBtn) {
            reqSubmitBtn.disabled = false;
            reqSubmitBtn.textContent = 'Enviar link de redefinição';
          }
        }
      });
    }

    if (resetForm) {
      resetForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        setBanner('recoveryStatusBox', '', 'info');
        const pwd = String(newPwdEl?.value || '');
        const confirmPwd = String(confirmPwdEl?.value || '');
        if (pwd.length < 8) {
          setBanner('recoveryStatusBox', 'A nova senha deve ter no mínimo 8 caracteres.', 'error');
          return;
        }
        if (pwd !== confirmPwd) {
          setBanner('recoveryStatusBox', 'As senhas digitadas não conferem.', 'error');
          return;
        }
        const token = global.FiFlowSupabaseAuth?.getToken?.();
        if (!token) {
          setBanner('recoveryStatusBox', 'Link expirado. Solicite um novo e-mail de redefinição.', 'error');
          showStep(stepRequest);
          return;
        }
        if (resetSubmitBtn) {
          resetSubmitBtn.disabled = true;
          resetSubmitBtn.textContent = 'Salvando nova senha...';
        }
        try {
          const res = await fetch('/api/auth/password', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({ password: pwd, confirmPassword: confirmPwd })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            throw new Error(data.error || 'Não foi possível atualizar a senha.');
          }
          try {
            sessionStorage.removeItem('fiflow_recovery_mode');
          } catch {}
          closeModal();
          setBanner('authStatusBox', 'Nova senha salva com sucesso! Redirecionando para o painel...', 'success');
          setTimeout(() => {
            window.location.replace(getSafeNextUrl());
          }, 900);
        } catch (err) {
          setBanner('recoveryStatusBox', err?.message || 'Erro ao redefinir a senha.', 'error');
        } finally {
          if (resetSubmitBtn) {
            resetSubmitBtn.disabled = false;
            resetSubmitBtn.textContent = 'Salvar nova senha';
          }
        }
      });
    }

    if (startInResetMode && global.FiFlowSupabaseAuth?.getToken?.()) {
      openModal('reset');
    }
  }

  function initSignUp() {
    const form = document.getElementById('signupForm');
    if (!form) return;

    if (global.FiFlowSupabaseAuth?.hasValidSession?.()) {
      window.location.replace(getSafeNextUrl());
      return;
    }

    const params = getParams();
    const firstEl = document.getElementById('signupFirstName');
    const lastEl = document.getElementById('signupLastName');
    const emailEl = document.getElementById('signupEmail');
    const pwdEl = document.getElementById('signupPassword');
    const confirmEl = document.getElementById('signupConfirmPassword');
    const refEl = document.getElementById('signupReferralCode');
    const termsEl = document.getElementById('signupTerms');
    const submitBtn = document.getElementById('btnSignUpSubmit');

    const prefillEmail = String(params.get('email') || '').trim();
    if (prefillEmail && emailEl) emailEl.value = prefillEmail;

    const prefillRef = String(params.get('ref') || localStorage.getItem('fiflow_referral_code') || '').trim();
    if (prefillRef && refEl) refEl.value = prefillRef;

    const plan = String(params.get('plan') || '').toLowerCase();
    if (params.get('paid') === '1') {
      const planLabel = plan === 'pro' ? 'Pro' : plan === 'premium' ? 'Premium' : 'FiFlow';
      setBanner(
        'authStatusBox',
        `Pagamento do plano ${planLabel} confirmado! Crie sua senha abaixo para liberar o acesso ao painel.`,
        'success'
      );
    }

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      setBanner('authStatusBox', '', 'info');

      const firstName = String(firstEl?.value || '').trim();
      const lastName = String(lastEl?.value || '').trim();
      const fullName = `${firstName} ${lastName}`.replace(/\s+/g, ' ').trim();
      const email = String(emailEl?.value || '').trim().toLowerCase();
      const password = String(pwdEl?.value || '');
      const confirmPwd = String(confirmEl?.value || '');
      const referralCode = String(refEl?.value || '').trim();

      if (firstName.length < 2) {
        setBanner('authStatusBox', 'Informe seu nome (mínimo de 2 caracteres).', 'error');
        firstEl?.focus();
        return;
      }
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        setBanner('authStatusBox', 'Informe um endereço de e-mail válido.', 'error');
        emailEl?.focus();
        return;
      }
      if (password.length < 8) {
        setBanner('authStatusBox', 'Crie uma senha com pelo menos 8 caracteres.', 'error');
        pwdEl?.focus();
        return;
      }
      if (password !== confirmPwd) {
        setBanner('authStatusBox', 'As senhas digitadas não conferem.', 'error');
        confirmEl?.focus();
        return;
      }
      if (termsEl && !termsEl.checked) {
        setBanner('authStatusBox', 'Marque a caixa concordando com os Termos de Uso e a Política de Privacidade.', 'error');
        termsEl.focus();
        return;
      }

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Criando conta...';
      }

      try {
        const res = await fetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'register',
            fullName,
            email,
            password,
            referralCode: referralCode || undefined,
            termsAccepted: Boolean(termsEl?.checked)
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (res.status === 409) {
            setHtmlBanner(
              'authStatusBox',
              `${data.error || 'Este e-mail já está cadastrado.'} <a href="signin.html?email=${encodeURIComponent(email)}" style="text-decoration:underline;font-weight:700;margin-left:4px;">Ir para Entrar</a>`,
              'info'
            );
            return;
          }
          throw new Error(data.error || 'Não foi possível concluir o cadastro.');
        }

        if (data?.session?.access_token && global.FiFlowSupabaseAuth?.setSession) {
          global.FiFlowSupabaseAuth.setSession(data.session);
          setBanner('authStatusBox', 'Conta criada com sucesso! Entrando no painel...', 'success');
          window.location.replace(getSafeNextUrl());
          return;
        }

        window.location.replace(`signin.html?email=${encodeURIComponent(email)}&created=1`);
      } catch (err) {
        setBanner('authStatusBox', err?.message || 'Erro ao criar conta. Tente novamente.', 'error');
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Criar minha conta';
        }
      }
    });
  }

  function init() {
    bindPasswordToggles(document);
    initGoogleButton();
    initSignIn();
    initSignUp();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window, document);
