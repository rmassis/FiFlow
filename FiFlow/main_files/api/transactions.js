// api/transactions.js
// Despachante consolidado de rotas de Transações

import { getSubroute } from './_lib/subroute.js';
import batchHandler from './_lib/handlers/transactions-batch.js';
import updateHandler from './_lib/handlers/transactions-update.js';

export default async function handler(req, res) {
  const action = getSubroute(req, 'transactions');

  switch (action) {
    case 'batch':
      return batchHandler(req, res);
    case 'update':
      return updateHandler(req, res);
    default:
      return res.status(404).json({ error: `Rota de transações desconhecida: ${action || '(vazia)'}` });
  }
}
