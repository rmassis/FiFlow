// api/auth/register.js
// Cadastro enterprise de novos usuários no Supabase Auth + diagnóstico inteligente de acesso + sessão imediata

import { SUPABASE_URL, ANON_KEY, supabaseAdminAuthRequest } from '..//supabase.js';
import { sanitizeStoreForClient } from '..//security-gate0.js';
import { normalizeStoreShape } from '..//openfinance-sync.js';
import { persistFullUserDataToSupabase } from '..//db-persistence.js';

/**
 * Localiza usuário em auth.users pelo e-mail com paginação segura na Admin API do Supabase
 */
async function findAuthUserByEmail(cleanEmail) {
  for (let page = 1; page <= 10; page++) {
    const listRes = await supabaseAdminAuthRequest(`/admin/users?page=${page}&per_page=500`);
    if (!listRes.ok) break;
    const listData = await listRes.json().catch(() => ({}));
    const users = Array.isArray(listData?.users) ? listData.users : [];
    const match = users.find(u => String(u.email || '').trim().toLowerCase() === cleanEmail);
    if (match) return match;
    if (users.length < 500) break;
  }
  return null;
}

/**
 * Gera sessão GoTrue oficial (access_token + refresh_token) logo após criar a conta
 */
async function mintPasswordSession(email, password) {
  try {
    const tokenRes = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        apikey: ANON_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ email, password })
    });
    if (!tokenRes.ok) return null;
    const tokenData = await tokenRes.json().catch(() => null);
    if (tokenData?.access_token && tokenData?.refresh_token) {
      return {
        access_token: tokenData.access_token,
        refresh_token: tokenData.refresh_token,
        expires_in: tokenData.expires_in,
        token_type: tokenData.token_type || 'bearer'
      };
    }
  } catch (err) {
    console.warn('[Auth Register] Aviso ao emitir sessão imediata:', err.message);
  }
  return null;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const { action = 'register', fullName = '', email = '', password = '', errorReason = '' } = req.body || {};
    const cleanEmail = String(email).trim().toLowerCase();

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      return res.status(400).json({ error: 'Informe um endereço de e-mail válido.' });
    }

    // Diagnóstico seguro pós-falha de login: auto-confirma contas pendentes ou avisa se for conta exclusiva Google
    if (action === 'diagnose-login') {
      const existingUser = await findAuthUserByEmail(cleanEmail);
      if (!existingUser) {
        return res.status(200).json({ code: 'INVALID_CREDENTIALS' });
      }

      const lowerReason = String(errorReason || '').toLowerCase();
      if (!existingUser.email_confirmed_at && lowerReason.includes('not confirmed')) {
        const confirmRes = await supabaseAdminAuthRequest(`/admin/users/${encodeURIComponent(existingUser.id)}`, {
          method: 'PUT',
          body: JSON.stringify({ email_confirm: true })
        });
        if (confirmRes.ok) {
          return res.status(200).json({ code: 'CONFIRMED_NOW', retrySignIn: true });
        }
      }

      const providers = Array.isArray(existingUser?.app_metadata?.providers)
        ? existingUser.app_metadata.providers
        : (existingUser?.app_metadata?.provider ? [existingUser.app_metadata.provider] : []);

      if (providers.includes('google') && !providers.includes('email')) {
        return res.status(200).json({
          code: 'GOOGLE_ONLY_ACCOUNT',
          message: 'Esta conta foi criada com o Google. Clique em "Continuar com o Google" acima ou use "Esqueci / Criar senha" para cadastrar uma senha por e-mail.'
        });
      }

      return res.status(200).json({ code: 'INVALID_CREDENTIALS' });
    }

    // Fluxo principal: Criação manual de conta ("Criar Conta")
    const cleanName = String(fullName).replace(/\s+/g, ' ').trim();
    const rawPassword = String(password || '');

    if (!cleanName || cleanName.length < 2) {
      return res.status(400).json({ error: 'Informe seu nome (mínimo de 2 caracteres).' });
    }

    if (rawPassword.length < 8) {
      return res.status(400).json({ error: 'A senha deve ter no mínimo 8 caracteres.' });
    }

    const createRes = await supabaseAdminAuthRequest('/admin/users', {
      method: 'POST',
      body: JSON.stringify({
        email: cleanEmail,
        password: rawPassword,
        email_confirm: true,
        user_metadata: {
          full_name: cleanName,
          name: cleanName
        }
      })
    });

    if (!createRes.ok) {
      const errBody = await createRes.json().catch(() => ({}));
      const errMsg = String(errBody?.msg || errBody?.message || errBody?.error_description || '');

      if (createRes.status === 422 || /already|registered|exists|duplicate/i.test(errMsg)) {
        const existingUser = await findAuthUserByEmail(cleanEmail);
        const providers = existingUser?.app_metadata?.providers || [];
        if (providers.includes('google') && !providers.includes('email')) {
          return res.status(409).json({
            code: 'GOOGLE_ACCOUNT_EXISTS',
            error: 'Este e-mail já possui conta vinculada ao Google. Entre com "Continuar com o Google" ou clique em "Esqueci / Criar senha" para definir uma senha por e-mail.'
          });
        }

        return res.status(409).json({
          code: 'EMAIL_EXISTS',
          error: 'Este e-mail já está cadastrado. Faça login na aba "Entrar" ou clique em "Esqueci / Criar senha".'
        });
      }

      return res.status(400).json({
        error: errMsg || 'Não foi possível concluir o cadastro.'
      });
    }

    const createdUser = await createRes.json();
    const now = new Date().toISOString();

    const nameParts = cleanName.split(' ');
    const initialStore = normalizeStoreShape(
      {
        accounts: [],
        transactions: [],
        budgets: {},
        savingsGoals: [],
        userRules: [],
        // Perfil já nasce com nome/e-mail do cadastro (antes nascia vazio:
        // 0% completo e Configurações em branco no primeiro acesso).
        userProfile: {
          fname: nameParts[0] || '',
          lname: nameParts.slice(1).join(' '),
          email: cleanEmail
        },
        // Evidência do aceite exibido no formulário de cadastro.
        termsAcceptance: req.body?.termsAccepted
          ? { version: '1.0', acceptedAt: now }
          : { version: '1.0', acceptedAt: null },
        meta: {
          source: 'FiFlow Cloud',
          createdAt: now,
          userName: cleanName,
          migrationVersion: 2
        }
      },
      createdUser.id
    );

    // Falha de persistência da store NÃO derruba o cadastro: a conta Auth
    // já existe e o primeiro GET logado provisiona a store. Antes, um erro
    // aqui respondia 500 e a nova tentativa virava 409 EMAIL_EXISTS.
    let storeProvisioned = true;
    const [persistResult, session] = await Promise.all([
      persistFullUserDataToSupabase(createdUser, initialStore).catch((err) => {
        console.error('[Auth Register] persistência inicial falhou (segue p/ provisionamento no 1º GET):', err?.message || err);
        return { ok: false };
      }),
      mintPasswordSession(cleanEmail, rawPassword)
    ]);
    if (!persistResult || persistResult.ok === false) storeProvisioned = false;

    return res.status(201).json({
      success: true,
      storeProvisioned,
      user: {
        id: createdUser.id,
        email: createdUser.email,
        fullName: cleanName
      },
      session,
      store: sanitizeStoreForClient(initialStore)
    });
  } catch (error) {
    console.error('[Auth Register Error]:', error);
    return res.status(500).json({ error: 'Erro interno ao criar conta: ' + error.message });
  }
}
