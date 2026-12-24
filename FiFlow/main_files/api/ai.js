// api/ai.js
// Despachante consolidado de rotas do Assistente e Copiloto de IA

import { getSubroute } from './_lib/subroute.js';
import assistantHandler from './_lib/handlers/ai-assistant.js';
import configHandler from './_lib/handlers/ai-config.js';

export default async function handler(req, res) {
  const action = getSubroute(req, 'ai');

  switch (action) {
    case 'assistant':
      return assistantHandler(req, res);
    case 'config':
    default:
      if (!action || action === 'config') {
        return configHandler(req, res);
      }
      return assistantHandler(req, res);
  }
}
