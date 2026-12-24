// api/pluggy.js
// Despachante consolidado de rotas Pluggy Open Finance

import { getSubroute } from './_lib/subroute.js';
import connectTokenHandler from './_lib/handlers/pluggy-connect-token.js';
import connectionsHandler from './_lib/handlers/pluggy-connections.js';
import customConnectHandler from './_lib/handlers/pluggy-custom-connect.js';
import disconnectHandler from './_lib/handlers/pluggy-disconnect.js';
import itemConnectedHandler from './_lib/handlers/pluggy-item-connected.js';
import syncHandler from './_lib/handlers/pluggy-sync.js';

export default async function handler(req, res) {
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
    case 'sync':
      return syncHandler(req, res);
    default:
      return res.status(404).json({ error: `Rota Pluggy desconhecida: ${action || '(vazia)'}` });
  }
}
