// api/webhooks.js
// Despachante consolidado de Webhooks
// Fase C (2026-12-28): log estruturado por requisição (withObservability).
// Sem rate limit aqui: webhooks de provedor têm retry próprio e assinatura;
// limitar poderia descartar eventos legítimos de billing/sync.

import { getSubroute } from './_lib/subroute.js';
import { withObservability } from './_lib/observability.js';
import pluggyWebhookHandler from './_lib/handlers/webhooks-pluggy.js';
import asaasWebhookHandler from './_lib/handlers/webhooks-asaas.js';
import malvoWebhookHandler from './_lib/handlers/webhooks-malvo.js';

async function webhooksDispatcher(req, res) {
  const provider = getSubroute(req, 'webhooks');

  switch (provider) {
    case 'asaas':
      return asaasWebhookHandler(req, res);
    case 'malvo':
      return malvoWebhookHandler(req, res);
    case 'pluggy':
    default:
      return pluggyWebhookHandler(req, res);
  }
}

export default withObservability('webhooks', webhooksDispatcher);
