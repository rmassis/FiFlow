// api/ai-config.js
// Endpoint backend exclusivo para execução segura do Assistente Financeiro FiFlow.
// Nenhuma chave de API, endpoint externo ou configuração MCP é retornada ou aceita do frontend.
// Todas as credenciais e parâmetros de sistema residem exclusivamente em public.system_configurations (acesso service_role).

import { getAuthenticatedUser, getSystemConfig, getUserStore, saveUserStore } from '..//supabase.js';
import {
  checkAiRequestAllowance,
  hydrateStoreEntitlementsFromDb,
  recordUsageIncrement
} from '..//plans-entitlements.js';
import { assertPublicHttpsUrlResolvesPublic, fetchPublicHttpsPinned } from '..//security-gate0.js';

const PROVIDER_ENDPOINTS = {
  openai: 'https://api.openai.com/v1/chat/completions',
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  deepseek: 'https://api.deepseek.com/chat/completions',
  anthropic: 'https://api.anthropic.com/v1/messages'
};

// Modelos aposentados pela OpenAI em 14/01/2027: config antiga salva no
// banco (gpt-4o-mini) não pode continuar valendo; cai no padrão atual.
const RETIRED_OPENAI_MODELS = new Set(['gpt-4o', 'gpt-4o-mini', 'gpt-4.1', 'gpt-4.1-mini']);
function resolveModel(provider, model) {
  const m = String(model || '').trim();
  if (provider === 'openai' && RETIRED_OPENAI_MODELS.has(m)) return DEFAULT_MODELS.openai;
  return m || DEFAULT_MODELS[provider] || DEFAULT_MODELS.openai;
}

const DEFAULT_MODELS = {
  openai: 'gpt-6-luna',
  groq: 'llama-3.3-70b-versatile',
  deepseek: 'deepseek-chat',
  gemini: 'gemini-2.5-flash',
  anthropic: 'claude-3-5-sonnet-latest'
};

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-FiFlow-Signed-Out');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return res.status(401).json({ error: 'Usuário não autenticado' });
    }

    // Gate 0: proxy LLM gerenciado é recurso Pro com cota. Sem plano/cota,
    // nenhuma chamada externa (MCP ou provedor) é feita.
    const rawStore = await getUserStore(user.id).catch(() => null);
    const store = rawStore && typeof rawStore === 'object' ? rawStore : {};
    await hydrateStoreEntitlementsFromDb(store, user);
    const aiAllowance = checkAiRequestAllowance(store, user.id);

    if (req.method === 'GET') {
      return res.status(200).json({
        active: aiAllowance.allowed,
        mode: 'managed',
        plan: aiAllowance.plan,
        aiAllowance
      });
    }
    if (req.method === 'POST' && !aiAllowance.allowed) {
      return res.status(aiAllowance.code === 'AI_MONTHLY_QUOTA_REACHED' ? 429 : 403).json({
        error: aiAllowance.reason,
        ...aiAllowance
      });
    }
    const sendReply = async (reply) => {
      try {
        recordUsageIncrement(store, aiAllowance.bypassedByByok ? 'aiByokRequestsCount' : 'aiManagedRequestsCount', 1);
        if (rawStore) await saveUserStore(user.id, store);
      } catch { }
      return res.status(200).json({ reply });
    };

    if (req.method === 'POST') {
      const { systemPrompt, userPrompt, history = [] } = req.body || {};
      if (!userPrompt || typeof userPrompt !== 'string') {
        return res.status(400).json({ error: 'Mensagem inválida' });
      }

      const [aiEngineCfg, mcpCfg] = await Promise.all([
        getSystemConfig('ai_engine'),
        getSystemConfig('mcp_server')
      ]);

      // 1. Execução via servidor MCP interno (se habilitado no banco de dados)
      const checkedMcpUrl = mcpCfg?.enabled && mcpCfg?.serverUrl
        ? await assertPublicHttpsUrlResolvesPublic(mcpCfg.serverUrl)
        : { ok: false };
      if (checkedMcpUrl.ok) {
        const mcpHeaders = { 'Content-Type': 'application/json' };
        if (mcpCfg.apiKey) mcpHeaders['Authorization'] = `Bearer ${mcpCfg.apiKey}`;
        const mcpUrl = checkedMcpUrl.url;
        const mcpEndpoint = mcpUrl.endsWith('/chat') || mcpUrl.endsWith('/mcp') ? mcpUrl : `${mcpUrl}/chat`;

        const mcpRes = await fetchPublicHttpsPinned(mcpEndpoint, {
          method: 'POST',
          headers: mcpHeaders,
          body: JSON.stringify({
            provider: aiEngineCfg?.provider || 'openai',
            model: resolveModel('openai', aiEngineCfg?.model || ''),
            systemPrompt: String(systemPrompt || ''),
            userPrompt: String(userPrompt || ''),
            history: Array.isArray(history) ? history.slice(-6) : []
          })
        });

        if (mcpRes.ok) {
          const mcpData = await mcpRes.json();
          const reply = mcpData.reply || mcpData.content || mcpData.choices?.[0]?.message?.content || '';
          if (reply) return sendReply(reply);
        }
      }

      // 2. Execução via provedor de IA configurado no banco/ambiente do servidor
      const requestedProvider = String(process.env.AI_PROVIDER || aiEngineCfg?.provider || 'openai').toLowerCase();
      const provider = ['openai', 'groq', 'deepseek', 'gemini', 'anthropic'].includes(requestedProvider) ? requestedProvider : 'openai';
      const apiKey = String(aiEngineCfg?.apiKey || process.env.OPENAI_API_KEY || process.env.AI_API_KEY || '').trim();
      const model = resolveModel(provider, process.env.AI_MODEL || aiEngineCfg?.model || '');

      if (!apiKey) {
        // Sem chave externa no banco: sinaliza para uso transparente do motor analítico integrado
        return res.status(200).json({ useLocalEngine: true });
      }

      if (provider === 'gemini') {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const contents = (Array.isArray(history) ? history.slice(-6) : []).map(m => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: String(m.content || '') }]
        }));
        contents.push({ role: 'user', parts: [{ text: `${systemPrompt || ''}\n\nPergunta: ${userPrompt}` }] });
        const r = await fetch(url, {
          method: 'POST', redirect: 'error',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ contents })
        });
        if (!r.ok) return res.status(200).json({ useLocalEngine: true });
        const data = await r.json();
        const reply = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
        return reply ? sendReply(reply) : res.status(200).json({ useLocalEngine: true });
      }

      if (provider === 'anthropic') {
        const messages = (Array.isArray(history) ? history.slice(-6) : []).map(m => ({
          role: m.role,
          content: String(m.content || '')
        }));
        messages.push({ role: 'user', content: userPrompt });
        const r = await fetch(PROVIDER_ENDPOINTS.anthropic, {
          method: 'POST', redirect: 'error',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': apiKey,
            'anthropic-version': '2023-06-01'
          },
          body: JSON.stringify({
            model,
            max_tokens: 1024,
            system: String(systemPrompt || ''),
            messages
          })
        });
        if (!r.ok) return res.status(200).json({ useLocalEngine: true });
        const data = await r.json();
        const reply = data.content?.[0]?.text || '';
        return reply ? sendReply(reply) : res.status(200).json({ useLocalEngine: true });
      }

      const endpoint = PROVIDER_ENDPOINTS[provider] || PROVIDER_ENDPOINTS.openai;
      const messages = [{ role: 'system', content: String(systemPrompt || '') }];
      (Array.isArray(history) ? history.slice(-6) : []).forEach(m => {
        messages.push({ role: m.role, content: String(m.content || '') });
      });
      messages.push({ role: 'user', content: userPrompt });

      const r = await fetch(endpoint, {
        method: 'POST', redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`
        },
        body: JSON.stringify({ model, messages, temperature: 0.4 })
      });

      if (!r.ok) {
        return res.status(200).json({ useLocalEngine: true });
      }
      const data = await r.json();
      const reply = data.choices?.[0]?.message?.content || '';
      return reply ? sendReply(reply) : res.status(200).json({ useLocalEngine: true });
    }

    return res.status(405).json({ error: 'Method Not Allowed' });
  } catch (err) {
    console.error('[AI Engine API Error]:', err.message);
    return res.status(200).json({ useLocalEngine: true });
  }
}
