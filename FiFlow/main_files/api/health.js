// api/health.js
// Healthcheck público e seguro: confirma que a camada de API está de pé
// SEM expor dado nenhum (sem usuário, sem store, sem segredo, sem status
// de provedor). Serve para uptime/alertas externos (ex.: UptimeRobot,
// Better Stack, cron de monitoramento) e para o smoke pós-deploy.
//
// Resposta: { status: 'ok', service: 'fiflow-api', time, version }
// `version` é só o SHA curto do commit (env da Vercel), nunca uma env de
// negócio.

import { withObservability } from './_lib/observability.js';

async function healthHandler(req, res) {
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(405).json({ error: 'Método não permitido' });
  }
  return res.status(200).json({
    status: 'ok',
    service: 'fiflow-api',
    time: new Date().toISOString(),
    version: String(process.env.VERCEL_GIT_COMMIT_SHA || 'dev').slice(0, 7)
  });
}

export default withObservability('health', healthHandler);
