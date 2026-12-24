// api/notifications.js
// Gerencia preferências de notificação e estado persistente de leitura (readIds) no Supabase

import { getAuthenticatedUser, getUserStore } from '..//supabase.js';
import { persistFullUserDataToSupabase } from '..//db-persistence.js';
import { normalizeStoreShape } from '..//openfinance-sync.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-FiFlow-Signed-Out');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return res.status(401).json({ error: 'Usuário não autenticado' });
    }

    const rawStore = await getUserStore(user.id);
    if (!rawStore) {
      return res.status(404).json({ error: 'Base do usuário não encontrada' });
    }
    const store = normalizeStoreShape(rawStore, user.id);

    if (req.method === 'GET') {
      return res.status(200).json({
        success: true,
        notificationPrefs: store.notificationPrefs,
        notificationState: store.notificationState
      });
    }

    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Método não permitido' });
    }

    const { action, prefs, notificationId, notificationIds, state } = req.body || {};

    if (action === 'save_prefs') {
      if (!prefs || typeof prefs !== 'object') {
        return res.status(400).json({ error: 'Preferências inválidas.' });
      }
      store.notificationPrefs = prefs;
      const normalized = normalizeStoreShape(store, user.id);
      store.notificationPrefs = normalized.notificationPrefs;
    } else if (action === 'mark_read') {
      const id = String(notificationId || '').trim();
      if (!id) {
        return res.status(400).json({ error: 'ID da notificação é obrigatório.' });
      }
      const nextSet = new Set(store.notificationState.readIds || []);
      nextSet.add(id);
      store.notificationState = { readIds: Array.from(nextSet).slice(-500) };
    } else if (action === 'mark_unread') {
      const id = String(notificationId || '').trim();
      if (!id) {
        return res.status(400).json({ error: 'ID da notificação é obrigatório.' });
      }
      store.notificationState = {
        readIds: (store.notificationState.readIds || []).filter((x) => String(x) !== id)
      };
    } else if (action === 'mark_all_read') {
      const incomingIds = Array.isArray(notificationIds) ? notificationIds : [];
      const nextSet = new Set(store.notificationState.readIds || []);
      for (const item of incomingIds) {
        const s = String(item || '').trim();
        if (s) nextSet.add(s);
      }
      store.notificationState = { readIds: Array.from(nextSet).slice(-500) };
    } else if (action === 'replace_state') {
      if (prefs && typeof prefs === 'object') {
        store.notificationPrefs = prefs;
      }
      if (state && typeof state === 'object') {
        const readArr = Array.isArray(state.readIds) ? state.readIds : [];
        store.notificationState = {
          readIds: Array.from(new Set(readArr.map((x) => String(x)).filter(Boolean))).slice(-500)
        };
      }
      const normalized = normalizeStoreShape(store, user.id);
      store.notificationPrefs = normalized.notificationPrefs;
      store.notificationState = normalized.notificationState;
    } else {
      return res.status(400).json({ error: 'Ação inválida em /api/notifications' });
    }

    const persistRes = await persistFullUserDataToSupabase(user, store);
    if (!persistRes.ok) {
      return res.status(500).json({ error: 'Falha ao salvar notificações no banco de dados' });
    }

    return res.status(200).json({
      success: true,
      notificationPrefs: store.notificationPrefs,
      notificationState: store.notificationState
    });
  } catch (err) {
    console.error('[API Notifications Error]:', err);
    return res.status(500).json({ error: err.message || 'Erro interno em notificações' });
  }
}
