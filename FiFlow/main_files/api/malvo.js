// api/malvo.js
// Despachante consolidado de rotas Malvo (segundo provedor Open Finance).
// Espelha api/pluggy.js: rewrite /api/malvo/:action -> ?action=:action.
// Hoje só `connect-token`; a Pluggy continua sendo o provedor padrão e
// nada aqui é chamado com MALVO_ENABLED desligado (o handler responde 503).

import { getSubroute } from './_lib/subroute.js';
import { withObservability } from './_lib/observability.js';
import connectTokenHandler from './_lib/handlers/malvo-connect-token.js';

async function malvoHandler(req, res) {
  const action = getSubroute(req, 'malvo', ['connect-token']);

  switch (action) {
    case 'connect-token':
      return connectTokenHandler(req, res);
    default:
      return res.status(404).json({ error: `Rota Malvo desconhecida: ${action || '(vazia)'}` });
  }
}

export default withObservability('malvo', malvoHandler);
