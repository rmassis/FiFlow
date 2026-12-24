// api/webhooks.js
// Despachante consolidado de Webhooks

import { getSubroute } from './_lib/subroute.js';
import pluggyWebhookHandler from './_lib/handlers/webhooks-pluggy.js';

export default async function handler(req, res) {
  const provider = getSubroute(req, 'webhooks');

  switch (provider) {
    case 'pluggy':
    default:
      return pluggyWebhookHandler(req, res);
  }
}
