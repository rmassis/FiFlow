// api/pluggy.js
// Despachante consolidado de rotas Pluggy Open Finance
//
// Fase C (2026-12-28): log estruturado por requisição e rate limit na
// ação `sync` (preset `sync`) — sync é a operação cara desta família.

import { getSubroute } from './_lib/subroute.js';
import { withObservability } from './_lib/observability.js';
import { applyRateLimit } from './_lib/rate-limit.js';
import connectTokenHandler from './_lib/handlers/pluggy-connect-token.js';
import connectionsHandler from './_lib/handlers/pluggy-connections.js';
import customConnectHandler from './_lib/handlers/pluggy-custom-connect.js';
import disconnectHandler from './_lib/handlers/pluggy-disconnect.js';
import itemConnectedHandler from './_lib/handlers/pluggy-item-connected.js';
import syncHandler from './_lib/handlers/pluggy-sync.js';

async function pluggyHandler(req, res) {
  const action = getSubroute(req, 'pluggy', [
    'connect-token',
    'connections',
    'custom-connect',
    'disconnect',
    'item-connected',
    'sync'
  ]);

  switch (action) {
    case 'connect-token':
      return connectTokenHandler(req, res);
    case 'connections':
      return connectionsHandler(req, res);
    case 'custom-connect':
      return customConnectHandler(req, res);
    case 'disconnect':
      return disconnectHandler(req, res);
    case 'item-connected':
      return itemConnectedHandler(req, res);
    case 'sync': {
      const allowed = await applyRateLimit(req, res, { bucket: 'sync' });
      if (!allowed) return;
      return syncHandler(req, res);
    }
    default:
      return res.status(404).json({ error: `Rota Pluggy desconhecida: ${action || '(vazia)'}` });
  }
}

export default withObservability('pluggy', pluggyHandler);
