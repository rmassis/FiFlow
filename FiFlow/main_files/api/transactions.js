// api/transactions.js
// Despachante consolidado de rotas de Transações
//
// Fase C (2026-12-28): log estruturado por requisição e rate limit na
// ação `batch` (caminho de importação em lote) — preset `import`.

import { getSubroute } from './_lib/subroute.js';
import { withObservability } from './_lib/observability.js';
import { applyRateLimit } from './_lib/rate-limit.js';
import batchHandler from './_lib/handlers/transactions-batch.js';
import updateHandler from './_lib/handlers/transactions-update.js';
import safeOpsHandler from './_lib/handlers/transactions-safe-ops.js';

async function transactionsHandler(req, res) {
  const action = getSubroute(req, 'transactions');

  switch (action) {
    case 'batch': {
      const allowed = await applyRateLimit(req, res, { bucket: 'import' });
      if (!allowed) return;
      return batchHandler(req, res);
    }
    case 'update':
      return updateHandler(req, res);
    case 'safe-ops':
      return safeOpsHandler(req, res);
    default:
      return res.status(404).json({ error: `Rota de transações desconhecida: ${action || '(vazia)'}` });
  }
}

export default withObservability('transactions', transactionsHandler);
