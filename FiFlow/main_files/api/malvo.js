// api/malvo.js
// Despachante consolidado de rotas Malvo (segundo provedor Open Finance).
// Espelha api/pluggy.js: rewrite /api/malvo/:action -> ?action=:action.
// Ações: `connect-token` (abre o Malvo Connect), `status` (capacidades
// p/ o frontend) e `sync` (sincronização manual de um item). A Pluggy
// continua sendo o provedor padrão e, com MALVO_ENABLED desligado, os
// handlers respondem 503 sem chamar a Malvo.

import { getSubroute } from './_lib/subroute.js';
import { withObservability } from './_lib/observability.js';
import connectTokenHandler from './_lib/handlers/malvo-connect-token.js';
import statusHandler from './_lib/handlers/malvo-status.js';
import syncHandler from './_lib/handlers/malvo-sync.js';

async function malvoHandler(req, res) {
  const action = getSubroute(req, 'malvo', ['connect-token', 'status', 'sync']);

  switch (action) {
    case 'connect-token':
      return connectTokenHandler(req, res);
    case 'status':
      return statusHandler(req, res);
    case 'sync':
      return syncHandler(req, res);
    default:
      return res.status(404).json({ error: `Rota Malvo desconhecida: ${action || '(vazia)'}` });
  }
}

export default withObservability('malvo', malvoHandler);
