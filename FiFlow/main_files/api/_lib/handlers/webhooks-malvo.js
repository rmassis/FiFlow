// api/webhooks/malvo.js
// Webhook de eventos da Malvo (segundo provedor Open Finance).
//
// Segurança: assinatura HMAC-SHA256 no header Malvo-Signature validada
// com MALVO_WEBHOOK_SECRET ANTES de qualquer processamento; sem segredo
// configurado o endpoint responde 503 (não processa nada às cegas).
// Idempotência: checkAndRecordWebhookIdempotency (mesma tabela/chave do
// Pluggy, com prefixo `malvo:` no eventKey). Eventos de dados enfileiram
// webhook_reprocess na fila background_jobs existente; o worker atual
// reconhece provider=malvo e marca o job como skipped até o sync Malvo
// entrar no motor (ver job-handlers.js e docs/runbook-malvo.md).

import { supabaseRequest } from '..//supabase.js';
import { defaultJobQueue, JOB_TYPES } from '..//background-jobs.js';
import { checkAndRecordWebhookIdempotency } from '..//pluggy-security.js';
import {
  getMalvoConfig,
  verifyMalvoWebhookSignature,
  parseMalvoWebhookEvent
} from '..//malvo.js';

function rawBodyOf(req) {
  if (typeof req.body === 'string') return req.body;
  if (Buffer.isBuffer(req.body)) return req.body;
  try { return JSON.stringify(req.body || {}); } catch { return ''; }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Malvo-Signature');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const cfg = getMalvoConfig();
  if (!cfg.webhookSecret) {
    console.warn('[Malvo Webhook] MALVO_WEBHOOK_SECRET não configurado; evento recusado.');
    return res.status(503).json({ error: 'Webhook Malvo não configurado.' });
  }

  const signature = req.headers?.['malvo-signature'] || req.headers?.['Malvo-Signature'];
  const check = verifyMalvoWebhookSignature(rawBodyOf(req), signature, cfg.webhookSecret);
  if (!check.valid) {
    console.warn(`[Malvo Webhook] Assinatura inválida (${check.reason}).`);
    return res.status(401).json({ error: 'Assinatura inválida.' });
  }

  const body = typeof req.body === 'object' && req.body ? req.body : (() => {
    try { return JSON.parse(rawBodyOf(req) || '{}'); } catch { return {}; }
  })();
  const parsed = parseMalvoWebhookEvent(body);
  const { event, itemId } = parsed;
  console.log(`[Malvo Webhook] Evento recebido: ${event} para item ${itemId}`);

  if (!itemId) {
    return res.status(200).json({ received: true, ignored: 'no itemId' });
  }

  try {
    const connRes = await supabaseRequest(`/bank_connections?item_id=eq.${encodeURIComponent(itemId)}&select=id,user_id,metadata&limit=10`);
    const connRows = connRes.ok ? await connRes.json() : [];
    const connectionId = connRows?.[0]?.id || null;
    const userId = connRows?.[0]?.user_id || null;
    const connectionMetadata = connRows?.[0]?.metadata || {};

    const eventKey = `malvo:${String(parsed.eventId || `${event}:${itemId}:${body?.data?.updatedAt || body?.updatedAt || ''}`)}`;
    const idem = await checkAndRecordWebhookIdempotency(eventKey, {
      supabaseRequestFn: supabaseRequest,
      payload: { event, itemId, userId }
    });
    if (idem.duplicate) {
      return res.status(200).json({ received: true, duplicate: true, event });
    }

    if (!userId) {
      // Item ainda não registrado no FiFlow (webhook chegou antes do
      // registro da conexão): responde 200 para a Malvo não retentar em
      // loop; o registro acontece no fluxo de conexão.
      console.warn(`[Malvo Webhook] Conexão ${itemId} não encontrada no Supabase.`);
      return res.status(200).json({ received: true, note: 'item not registered yet' });
    }

    const now = new Date().toISOString();

    if (parsed.isDataSync) {
      try {
        await defaultJobQueue.enqueue({
          type: JOB_TYPES.WEBHOOK_REPROCESS,
          userId,
          payload: { itemId, event, provider: 'malvo' },
          idempotencyKey: `webhook_reprocess:${eventKey}`
        });
      } catch (queueError) {
        // Sem fallback inline: o sync Malvo ainda não entrou no motor.
        // O evento já ficou registrado na idempotência; quando o sync
        // Malvo for ligado, uma sincronização completa cobre o período.
        console.warn('[Malvo Webhook] Fila indisponível:', queueError?.message || queueError);
      }
    } else if (connectionId && (event === 'item.error' || parsed.mappedStatus?.connectionStatus === 'error')) {
      await supabaseRequest(`/bank_connections?id=eq.${connectionId}&user_id=eq.${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          connection_status: 'error',
          error_message: 'Falha na conexão bancária (Malvo). Reconecte para tentar novamente.',
          metadata: { ...connectionMetadata, provider: 'malvo', malvoStatus: parsed.mappedStatus?.providerStatus || 'ERROR', lastErrorAt: now },
          updated_at: now
        })
      });
    } else if (connectionId && (event === 'item.disconnected' || parsed.mappedStatus?.connectionStatus === 'disconnected')) {
      await supabaseRequest(`/bank_connections?id=eq.${connectionId}&user_id=eq.${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          is_active: false,
          connection_status: 'disconnected',
          metadata: { ...connectionMetadata, provider: 'malvo', malvoStatus: 'DISCONNECTED', disconnectedAt: now },
          updated_at: now
        })
      });
    } else if (connectionId && parsed.mappedStatus) {
      await supabaseRequest(`/bank_connections?id=eq.${connectionId}&user_id=eq.${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          connection_status: parsed.mappedStatus.connectionStatus,
          metadata: { ...connectionMetadata, provider: 'malvo', malvoStatus: parsed.mappedStatus.providerStatus },
          updated_at: now
        })
      });
    }

    return res.status(200).json({ received: true, event });
  } catch (error) {
    console.error('[Malvo Webhook Error]:', error?.message || error);
    return res.status(500).json({ error: 'Erro interno ao processar evento de webhook.' });
  }
}
