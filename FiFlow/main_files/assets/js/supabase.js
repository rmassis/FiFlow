// assets/js/supabase.js — Autenticação e controle de sessão Supabase para o FiFlow

(function (global) {
  const SUPABASE_URL = 'https://atgqpekjpjmopyaedajt.supabase.co';
  const SUPABASE_ANON_KEY =
    'sb_publishable_a9_PqNkBBeI7vvx7GCU8Bw_7rdS6JjM';
  const DEFAULT_USER_ID = '75d64592-aac8-4098-b612-450a0bfde759';

  const PUBLIC_PAGES = new Set([
    'signin.html',
    'signup.html',
    'home.html',
    'checkout.html',
    'privacy-policy.html',
    '404.html',
    'oauth-complete.html'
  ]);

  global.FIFLOW_SUPABASE_CONFIG = {
    url: SUPABASE_URL,
    anonKey: SUPABASE_ANON_KEY,
    defaultUserId: DEFAULT_USER_ID
  };

  function currentPage() {
    const seg = String(window.location.pathname || '').split('/').pop() || 'index.html';
    return seg.toLowerCase();
  }

  function decodeJwtPayload(token) {
    try {
      const parts = String(token || '').split('.');
      if (parts.length !== 3) return null;
      const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const pad = b64.length % 4 ? '='.repeat(4 - (b64.length % 4)) : '';
      return JSON.parse(atob(b64 + pad));
    } catch {
      return null;
    }
  }

  function translateAuthError(rawMsg) {
    const msg = String(rawMsg || '').trim();
    const low = msg.toLowerCase();
    if (low.includes('invalid login credentials')) {
      return 'E-mail ou senha incorretos. Confira seus dados e tente novamente.';
    }
    if (low.includes('email not confirmed')) {
      return 'Seu e-mail ainda não foi confirmado. Verifique sua caixa de entrada ou tente novamente.';
    }
    if (low.includes('user already registered')) {
      return 'Este e-mail já está cadastrado. Faça login ou clique em "Esqueceu a senha?".';
    }
    if (low.includes('password should be at least')) {
      return 'A senha deve ter pelo menos 8 caracteres.';
    }
    if (low.includes('rate limit') || low.includes('too many requests')) {
      return 'Muitas tentativas seguidas. Aguarde alguns instantes e tente novamente.';
    }
    return msg || 'Não foi possível concluir a autenticação. Tente novamente.';
  }

  global.FiFlowSupabaseAuth = {
    isLocalHost() {
      const proto = String(window.location.protocol || '').toLowerCase();
      const host = String(window.location.hostname || '').toLowerCase();
      return proto === 'file:' || host === 'localhost' || host === '127.0.0.1';
    },

    getToken() {
      const explicit = localStorage.getItem('fiflow_access_token');
      if (explicit) return explicit;
      const sbKey = 'sb-atgqpekjpjmopyaedajt-auth-token';
      const raw = localStorage.getItem(sbKey) || (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(sbKey) : null);
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          return parsed?.access_token || parsed?.currentSession?.access_token || null;
        } catch {}
      }
      return localStorage.getItem('sb-atgqpekjpjmopyaedajt-auth-token-access') || null;
    },

    getRefreshToken() {
      const explicit = localStorage.getItem('fiflow_refresh_token');
      if (explicit) return explicit;
      const sbKey = 'sb-atgqpekjpjmopyaedajt-auth-token';
      const raw = localStorage.getItem(sbKey) || (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(sbKey) : null);
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          return parsed?.refresh_token || parsed?.currentSession?.refresh_token || null;
        } catch {}
      }
      return null;
    },

    isTokenExpired(token) {
      if (!token) return true;
      const payload = decodeJwtPayload(token);
      if (!payload || !payload.exp) return false;
      const nowSec = Math.floor(Date.now() / 1000);
      return Number(payload.exp) <= nowSec + 30;
    },

    hasValidSession() {
      if (localStorage.getItem('fiflow_signed_out') === 'true') return false;
      const token = this.getToken();
      return Boolean(token) && !this.isTokenExpired(token);
    },

    // Caches com dados de UMA conta (store, conversa do Copiloto, contexto
    // do Radar) nunca podem sobreviver à troca de usuário no mesmo
    // navegador: vazam números/nome da conta anterior para a próxima.
    purgeUserScopedCaches() {
      const localKeys = [
        'fiflow_v2_store_cache',
        'fiflow_v2_store_cache_v1',
        'fiflow_v2_store_cache_v2',
        'fiflow_v2_store_cache_v3',
        'fiflow_v2_store_cache_v4',
        'fiflow_v2_store_cache_v5',
        'fiflow_dismissed_insights_v1',
        'fiflow_insights_settings_v1',
        'fiFlow_leak_radar_snapshot',
        'fiflow_discarded_predicted_bills'
      ];
      for (const k of localKeys) {
        try { localStorage.removeItem(k); } catch {}
        try { sessionStorage.removeItem(k); } catch {}
      }
      try { sessionStorage.removeItem('fiflow_copilot_conversation_id'); } catch {}
    },

    setSession(session) {
      if (!session) return;
      // Troca de conta (login de outro usuário sem logout limpo): invalida
      // tudo que era do usuário anterior ANTES de gravar a nova sessão.
      const newUserId = session.user?.id || decodeJwtPayload(session.access_token || '')?.sub || null;
      if (newUserId) {
        let prevUserId = null;
        try { prevUserId = JSON.parse(localStorage.getItem('fiflow_auth_user') || 'null')?.id || null; } catch {}
        if (prevUserId && String(prevUserId) !== String(newUserId)) {
          this.purgeUserScopedCaches();
        }
      }
      if (session.access_token) localStorage.setItem('fiflow_access_token', session.access_token);
      if (session.refresh_token) localStorage.setItem('fiflow_refresh_token', session.refresh_token);
      if (session.user) localStorage.setItem('fiflow_auth_user', JSON.stringify(session.user));
      localStorage.removeItem('fiflow_signed_out');
    },

    clearSession() {
      localStorage.removeItem('fiflow_access_token');
      localStorage.removeItem('fiflow_refresh_token');
      localStorage.removeItem('fiflow_auth_user');
      localStorage.removeItem('sb-atgqpekjpjmopyaedajt-auth-token');
      localStorage.removeItem('sb-atgqpekjpjmopyaedajt-auth-token-access');
      localStorage.setItem('fiflow_signed_out', 'true');
      this.purgeUserScopedCaches();
    },

    async refreshSession() {
      const refreshToken = this.getRefreshToken();
      if (!refreshToken) return null;
      try {
        const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
          method: 'POST',
          headers: {
            apikey: SUPABASE_ANON_KEY,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ refresh_token: refreshToken })
        });
        if (!res.ok) return null;
        const data = await res.json();
        if (data?.access_token) {
          this.setSession(data);
          return data;
        }
      } catch {}
      return null;
    },

    async signInWithPassword(email, password) {
      const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: {
          apikey: SUPABASE_ANON_KEY,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ email, password })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const rawErr = data.error_description || data.msg || data.message || 'Falha ao autenticar';
        const err = new Error(translateAuthError(rawErr));
        err.rawReason = rawErr;
        throw err;
      }
      this.setSession(data);
      return data;
    },

    async sendPasswordResetEmail(email) {
      const redirectTo = `${window.location.origin}/signin.html?mode=recovery`;
      const res = await fetch(`${SUPABASE_URL}/auth/v1/recover`, {
        method: 'POST',
        headers: {
          apikey: SUPABASE_ANON_KEY,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          email: String(email || '').trim().toLowerCase(),
          redirect_to: redirectTo
        })
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(translateAuthError(data.msg || data.message || data.error_description));
      }
      return true;
    },

    signInWithGoogle(nextPath) {
      if (nextPath && /^[a-z0-9._-]+\.html(?:[?#].*)?$/i.test(nextPath)) {
        try {
          sessionStorage.setItem('fiflow_post_login_next', nextPath);
        } catch {}
      }
      const redirectTo = encodeURIComponent(window.location.origin + '/index.html');
      window.location.href = `${SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${redirectTo}`;
    },

    consumeHashSession() {
      const hash = window.location.hash || '';
      if (!hash || !hash.includes('access_token=')) return false;
      const params = new URLSearchParams(hash.slice(1));
      const accessToken = params.get('access_token');
      const refreshToken = params.get('refresh_token');
      const flowType = String(params.get('type') || '').toLowerCase();
      if (accessToken) {
        this.setSession({ access_token: accessToken, refresh_token: refreshToken });
        if (flowType === 'recovery') {
          try {
            sessionStorage.setItem('fiflow_recovery_mode', '1');
          } catch {}
          if (currentPage() !== 'signin.html') {
            window.location.replace('/signin.html?mode=recovery');
            return true;
          }
        }
        try {
          const postNext = sessionStorage.getItem('fiflow_post_login_next');
          if (postNext && currentPage() === 'index.html' && postNext !== 'index.html') {
            sessionStorage.removeItem('fiflow_post_login_next');
            window.location.replace(postNext);
            return true;
          }
        } catch {}
        history.replaceState(null, '', window.location.pathname + window.location.search);
        return true;
      }
      return false;
    },

    redirectToSignIn() {
      const page = currentPage();
      const target = (page || 'index.html') + (window.location.search || '');
      const loginUrl = `/signin.html?next=${encodeURIComponent(target)}`;
      window.location.replace(loginUrl);
    },

    enforceProductionAuthGuard() {
      if (this.isLocalHost()) return;
      const page = currentPage();
      if (PUBLIC_PAGES.has(page)) return;

      const token = this.getToken();
      const signedOut = localStorage.getItem('fiflow_signed_out') === 'true';

      if (!token || signedOut) {
        this.clearSession();
        this.redirectToSignIn();
        return;
      }

      if (this.isTokenExpired(token)) {
        const refreshToken = this.getRefreshToken();
        if (!refreshToken) {
          this.clearSession();
          this.redirectToSignIn();
          return;
        }
        this.refreshSession().then((refreshed) => {
          if (!refreshed || !refreshed.access_token) {
            this.clearSession();
            this.redirectToSignIn();
          }
        });
      }
    }
  };

  global.FiFlowSupabaseAuth.consumeHashSession();
  global.FiFlowSupabaseAuth.enforceProductionAuthGuard();
})(window);
