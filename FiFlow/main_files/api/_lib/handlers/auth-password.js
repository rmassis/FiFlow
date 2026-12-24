// api/auth/password.js
// Criação/atualização segura de senha e perfil para usuários autenticados (incluindo contas Google/Magic Link/Recovery)

import { getAuthenticatedUser, getUserStore, supabaseAdminAuthRequest, ANON_KEY, SUPABASE_URL } from '..//supabase.js';
import { normalizeStoreShape } from '..//openfinance-sync.js';
import { ensureUserProfileAndSettings, persistFullUserDataToSupabase } from '..//db-persistence.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-FiFlow-Signed-Out');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST' && req.method !== 'PUT') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return res.status(401).json({ error: 'Sessão inválida ou expirada. Faça login novamente.' });
    }

    const { password, confirmPassword, currentPassword, fullName } = req.body || {};
    const hasPassword = password !== undefined && password !== null && String(password) !== '';
    const hasFullName = fullName !== undefined && fullName !== null && String(fullName).trim() !== '';

    if (!hasPassword && !hasFullName) {
      return res.status(400).json({ error: 'Informe a nova senha ou o nome de exibição.' });
    }

    if (hasPassword && String(password).length < 8) {
      return res.status(400).json({ error: 'A senha deve ter no mínimo 8 caracteres.' });
    }

    if (hasPassword && confirmPassword !== undefined && String(confirmPassword) !== String(password)) {
      return res.status(400).json({ error: 'A confirmação da nova senha não confere.' });
    }

    if (hasPassword && currentPassword && !user.isLocalSession && user.email) {
      const checkRes = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: { apikey: ANON_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: user.email, password: String(currentPassword) })
      }).catch(() => null);
      if (checkRes && !checkRes.ok) {
        return res.status(400).json({ error: 'A senha atual informada está incorreta.' });
      }
    }

    const updatePayload = {};
    if (hasPassword) {
      updatePayload.password = String(password);
      updatePayload.email_confirm = true;
    }

    if (hasFullName) {
      const cleanName = String(fullName).trim();
      updatePayload.user_metadata = {
        ...(user.user_metadata || {}),
        full_name: cleanName,
        name: cleanName
      };
    }

    const updRes = await supabaseAdminAuthRequest(`/admin/users/${encodeURIComponent(user.id)}`, {
      method: 'PUT',
      body: JSON.stringify(updatePayload)
    });

    if (!updRes.ok) {
      const errBody = await updRes.json().catch(() => ({}));
      return res.status(400).json({
        error: errBody?.msg || errBody?.message || 'Não foi possível atualizar suas credenciais.'
      });
    }

    const updatedUser = await updRes.json();
    await ensureUserProfileAndSettings(
      updatedUser,
      hasFullName ? { meta: { userName: String(fullName).trim() } } : null
    );

    if (hasPassword) {
      const rawStore = await getUserStore(user.id).catch(() => null);
      if (rawStore) {
        const store = normalizeStoreShape(rawStore, user.id);
        store.accessHistory = [
          {
            id: `acc-${Date.now()}`,
            event: 'Alteração de senha',
            device: String(req.headers?.['user-agent'] || 'Navegador').slice(0, 80),
            status: 'Sucesso',
            at: new Date().toISOString()
          },
          ...(store.accessHistory || [])
        ].slice(0, 100);
        await persistFullUserDataToSupabase(updatedUser, store).catch(() => {});
      }
    }

    return res.status(200).json({
      success: true,
      message: hasPassword ? 'Senha alterada com sucesso!' : 'Perfil atualizado com sucesso!',
      user: {
        id: updatedUser.id,
        email: updatedUser.email,
        fullName: updatedUser.user_metadata?.full_name || ''
      }
    });
  } catch (error) {
    console.error('[Auth Password Update Error]:', error);
    return res.status(500).json({ error: 'Erro interno ao atualizar credenciais: ' + error.message });
  }
}

