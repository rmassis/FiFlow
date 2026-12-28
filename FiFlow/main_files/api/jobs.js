// api/jobs.js
// Worker fatiado da fila background_jobs (Fase B — performance de stack).
//
// Invocado pelo cron frequente do Vercel (ver vercel.json) ou manualmente
// com CRON_SECRET. Cada invocação:
//   - reivindica no máximo WORKER_MAX_JOBS jobs (claim atômico no Postgres,
//     fairness de 1 job por usuário por lote);
//   - executa dentro de um orçamento de tempo seguro (WORKER_BUDGET_MS),
//     bem abaixo do maxDuration da função;
//   - o restante fica na fila para a próxima invocação — nunca processa
//     todos os usuários sequencialmente sem limite.
// Se a migração da fila ainda não foi aplicada, responde 200 com
// queueReady=false (sem quebrar o cron) e o /api/sync usa o fallback
// inline legado até a tabela existir.

import { isCronAuthorized } from './_lib/security-gate0.js';
import { runJobWorker } from './_lib/background-jobs.js';
import { defaultJobHandlers } from './_lib/job-handlers.js';

export const WORKER_MAX_JOBS = 5;
export const WORKER_PER_USER_LIMIT = 1;
export const WORKER_BUDGET_MS = 45_000;

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (!isCronAuthorized(req)) {
    return res.status(401).json({ error: 'Não autorizado' });
  }

  try {
    const summary = await runJobWorker({
      handlers: defaultJobHandlers,
      workerId: `vercel-${process.env.VERCEL_REGION || 'local'}-${Date.now().toString(36)}`,
      maxJobs: WORKER_MAX_JOBS,
      perUserLimit: WORKER_PER_USER_LIMIT,
      budgetMs: WORKER_BUDGET_MS,
      leaseSeconds: 300
    });
    return res.status(200).json({ status: 'success', queueReady: true, ...summary });
  } catch (error) {
    if (error?.missingTable) {
      console.warn('[Jobs Worker] Fila background_jobs indisponível (migração pendente?):', error.message);
      return res.status(200).json({ status: 'success', queueReady: false, claimed: 0 });
    }
    console.error('[Jobs Worker] Erro:', error?.message || error);
    return res.status(500).json({ error: 'Erro interno do worker de jobs.' });
  }
}
