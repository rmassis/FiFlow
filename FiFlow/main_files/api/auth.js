// api/auth.js
// Despachante consolidado de rotas de Autenticação

import { getSubroute } from './_lib/subroute.js';
import registerHandler from './_lib/handlers/auth-register.js';
import passwordHandler from './_lib/handlers/auth-password.js';

export default async function handler(req, res) {
  const action = getSubroute(req, 'auth');

  switch (action) {
    case 'register':
      return registerHandler(req, res);
    case 'password':
      return passwordHandler(req, res);
    default:
      return res.status(404).json({ error: `Rota de autenticação desconhecida: ${action || '(vazia)'}` });
  }
}
