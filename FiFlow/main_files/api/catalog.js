// api/catalog.js
// Despachante consolidado de Categorias e Regras

import { getSubroute } from './_lib/subroute.js';
import categoriesHandler from './_lib/handlers/catalog-categories.js';
import rulesHandler from './_lib/handlers/catalog-rules.js';

export default async function handler(req, res) {
  const resource = getSubroute(req, 'catalog') || req.query?.resource;

  if (resource === 'rules' || (req.url && req.url.includes('/rules'))) {
    return rulesHandler(req, res);
  }

  return categoriesHandler(req, res);
}
