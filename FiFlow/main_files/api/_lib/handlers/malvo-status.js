// api/malvo/status.js
// Endpoint de capacidades da Malvo para o frontend: diz apenas se o
// provedor está habilitado neste ambiente (flag + credenciais no
// servidor). NUNCA expõe clientId/secret/apiKey — só o booleano que a
// tela de Conexões usa para mostrar o botão "Testar Malvo (Sandbox)".

import { getAuthenticatedUser } from '..//supabase.js';
import { getMalvoConfig } from '..//malvo.js';
import { applyRestrictedCors } from '..//pluggy-security.js';

export default async function handler(req, res) {
  applyRestrictedCors(req, res, 'GET, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return res.status(401).json({ error: 'Usuário não autenticado' });
    }
    const cfg = getMalvoConfig();
    return res.status(200).json({
      provider: 'malvo',
      enabled: cfg.enabled,
      configured: cfg.configured,
      // 'sandbox' | 'production' — a tela de Conexões usa para exibir o
      // selo "Sandbox — dados de teste" nas conexões Malvo em sandbox.
      environment: cfg.environment || 'sandbox',
      connectUrl: 'https://malvo.io/connect'
    });
  } catch (error) {
    console.error('[Malvo Status Error]:', error?.message || error);
    return res.status(500).json({ error: 'Não foi possível verificar o provedor Malvo agora.' });
  }
}
