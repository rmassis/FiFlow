// api/webhooks.js
// Despachante consolidado de Webhooks

import { getSubroute } from './_lib/subroute.js';
import pluggyWebhookHandler from './_lib/handlers/webhooks-pluggy.js';
import asaasWebhookHandler from './_lib/handlers/webhooks-asaas.js';

export default async function handler(req, res) {
  const provider = getSubroute(req, 'webhooks');

  switch (provider) {
    case 'asaas':
      return asaasWebhookHandler(req, res);
    case 'pluggy':
    default:
      return pluggyWebhookHandler(req, res);
  }
}
