// api/auth.js
// Despachante consolidado de rotas de Autenticação
//
// Fase C (2026-12-28): log estruturado por requisição (withObservability)
// e rate limit por IP nas ações sensíveis (register/password) — ver
// api/_lib/rate-limit.js (presets auth-register/auth-password).

import { getSubroute } from './_lib/subroute.js';
import { withObservability } from './_lib/observability.js';
import { applyRateLimit, rateKeyFor } from './_lib/rate-limit.js';
import registerHandler from './_lib/handlers/auth-register.js';
import passwordHandler from './_lib/handlers/auth-password.js';

async function authHandler(req, res) {
  const action = getSubroute(req, 'auth');

  switch (action) {
    case 'register': {
      const allowed = await applyRateLimit(req, res, { bucket: 'auth-register', key: rateKeyFor(req, 'ip') });
      if (!allowed) return;
      return registerHandler(req, res);
    }
    case 'password': {
      const allowed = await applyRateLimit(req, res, { bucket: 'auth-password', key: rateKeyFor(req, 'ip') });
      if (!allowed) return;
      return passwordHandler(req, res);
    }
    default:
      return res.status(404).json({ error: `Rota de autenticação desconhecida: ${action || '(vazia)'}` });
  }
}

export default withObservability('auth', authHandler);
