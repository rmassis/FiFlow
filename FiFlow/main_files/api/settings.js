// api/settings.js
// Despachante consolidado de Configurações e Notificações

import { getSubroute } from './_lib/subroute.js';
import settingsHandler from './_lib/handlers/settings-settings.js';
import notificationsHandler from './_lib/handlers/settings-notifications.js';

export default async function handler(req, res) {
  const resource = getSubroute(req, 'settings') || req.query?.resource;

  if (resource === 'notifications' || (req.url && req.url.includes('/notifications'))) {
    return notificationsHandler(req, res);
  }

  return settingsHandler(req, res);
}
