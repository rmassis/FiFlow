// api/settings.js
// Despachante consolidado de Configurações e Notificações
// Fase C (2026-12-28): log estruturado por requisição (withObservability).

import { getSubroute } from './_lib/subroute.js';
import { withObservability } from './_lib/observability.js';
import settingsHandler from './_lib/handlers/settings-settings.js';
import notificationsHandler from './_lib/handlers/settings-notifications.js';

async function settingsDispatcher(req, res) {
  const resource = getSubroute(req, 'settings') || req.query?.resource;

  if (resource === 'notifications' || (req.url && req.url.includes('/notifications'))) {
    return notificationsHandler(req, res);
  }

  return settingsHandler(req, res);
}

export default withObservability('settings', settingsDispatcher);
