// api/catalog.js
// Despachante consolidado de Categorias e Regras
// Fase C (2026-12-28): log estruturado por requisição (withObservability).

import { getSubroute } from './_lib/subroute.js';
import { withObservability } from './_lib/observability.js';
import categoriesHandler from './_lib/handlers/catalog-categories.js';
import rulesHandler from './_lib/handlers/catalog-rules.js';

async function catalogDispatcher(req, res) {
  const resource = getSubroute(req, 'catalog') || req.query?.resource;

  if (resource === 'rules' || (req.url && req.url.includes('/rules'))) {
    return rulesHandler(req, res);
  }

  return categoriesHandler(req, res);
}

export default withObservability('catalog', catalogDispatcher);
