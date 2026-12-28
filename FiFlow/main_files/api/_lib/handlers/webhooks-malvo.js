// api/webhooks/malvo.js
// Webhook de eventos da Malvo (segundo provedor Open Finance).
//
// Segurança (conforme o SDK oficial @malvo/server): os webhooks da Malvo
// NÃO carregam assinatura HMAC — o header Malvo-Signature não existe.
// Por isso este endpoint NÃO é um gate de HMAC: ele trata o webhook como
// GATILHO e a confiança vem do re-fetch autenticado no sync, que valida a
// posse do item (clientUserId do item == usuário da conexão) antes de
// ingerir qualquer dado. Quando um segredo é registrado como header
// customizado no Dashboard da Malvo (Authorization: Bearer <segredo> ou
// X-Malvo-Webhook-Secret), ele é conferido e marcado como verificado; o
// HMAC legado, se um dia aparecer, também é aceito.
// Idempotência: checkAndRecordWebhookIdempotency (prefixo `malvo:`).
// Eventos de dados enfileiram webhook_reprocess na fila existente; o
// worker roda o sync Malvo (openfinance-malvo-sync.js, provider=malvo).

import crypto from 'node:crypto';
import { supabaseRequest } from '../supabase.js';
import { defaultJobQueue, JOB_TYPES } from '../background-jobs.js';
import { checkAndRecordWebhookIdempotency } from '../pluggy-security.js';
import {
  getMalvoConfig,
  verifyMalvoWebhookSignature,
  parseMalvoWebhookEvent,
  getMalvoItem
} from '../malvo.js';

function rawBodyOf(req) {
  if (typeof req.body === 'string') return req.body;
  if (Buffer.isBuffer(req.body)) return req.body;
  try { return JSON.stringify(req.body || {}); } catch { return ''; }
}

function timingSafeStringEqual(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length === 0 || ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

/** Como o chamado foi autenticado: 'header' | 'hmac' | 'none'. */
export function malvoWebhookAuthMode(req, cfg) {
  const secret = String(cfg?.webhookSecret || '').trim();
  if (!secret) return 'none';
  const headers = req.headers || {};
  const auth = String(headers['authorization'] || '');
  if (auth.toLowerCase().startsWith('bearer ') && timingSafeStringEqual(auth.slice(7).trim(), secret)) {
    return 'header';
  }
  if (timingSafeStringEqual(headers['x-malvo-webhook-secret'] || '', secret)) {
    return 'header';
  }
  const signature = headers['malvo-signature'] || headers['Malvo-Signature'];
  if (signature && verifyMalvoWebhookSignature(rawBodyOf(req), signature, secret).valid) {
    return 'hmac';
  }
  return 'none';
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Malvo-Signature, Authorization, X-Malvo-Webhook-Secret');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const cfg = getMalvoConfig();
  const authMode = malvoWebhookAuthMode(req, cfg);
  if (authMode === 'none') {
    // Sem assinatura na Malvo: segue como gatilho não verificado. O sync
    // re-busca tudo pela API autenticada e confere a posse do item.
    console.warn('[Malvo Webhook] Chamada sem header de segredo reconhecido; tratando como gatilho (sync valida a posse).');
  }

  const body = typeof req.body === 'object' && req.body ? req.body : (() => {
    try { return JSON.parse(rawBodyOf(req) || '{}'); } catch { return {}; }
  })();
  const parsed = parseMalvoWebhookEvent(body);
  const { event, itemId } = parsed;
  console.log(`[Malvo Webhook] Evento recebido: ${event} para item ${itemId} (auth=${authMode})`);

  if (!itemId) {
    return res.status(200).json({ received: true, ignored: 'no itemId' });
  }

  try {
    // Item purgado a pedido do titular (connection_purge_audit com
    // purged_at): nunca reprocessar nem re-registrar. Sem esta trava, um
    // webhook posterior da Malvo ressuscitaria a conexão removida.
    const purgeRes = await supabaseRequest(`/connection_purge_audit?item_id=eq.${encodeURIComponent(itemId)}&purged_at=not.is.null&select=id&limit=1`);
    const purgeRows = purgeRes.ok ? await purgeRes.json() : [];
    if (Array.isArray(purgeRows) && purgeRows.length > 0) {
      console.warn(`[Malvo Webhook] Item ${itemId} está purgado (removido pelo titular); evento ${event} ignorado.`);
      return res.status(200).json({ received: true, blocked: 'purged_item', event });
    }

    const connRes = await supabaseRequest(`/bank_connections?item_id=eq.${encodeURIComponent(itemId)}&select=id,user_id,metadata&limit=10`);
    const connRows = connRes.ok ? await connRes.json() : [];
    const connectionId = connRows?.[0]?.id || null;
    let userId = connRows?.[0]?.user_id || null;
    if (!userId) {
      // Sem conexão registrada, o dono é resolvido pela API autenticada
      // da Malvo (clientUserId/customerId DO ITEM), nunca pelo corpo do
      // webhook: o webhook é um gatilho não autenticado e o clientUserId
      // do evento pode ser forjado. Se a API não confirmar o dono, o
      // evento é ignorado (um sync manual posterior cobre o item).
      try {
        const item = await getMalvoItem(itemId);
        const apiOwnerId = String(item?.customerId || item?.clientUserId || item?.customer?.id || '').trim();
        if (apiOwnerId) {
          userId = apiOwnerId;
          if (parsed.clientUserId && parsed.clientUserId !== apiOwnerId) {
            console.warn(`[Malvo Webhook] clientUserId do evento diverge do dono na API para o item ${itemId}; usando o da API.`);
          }
        }
      } catch (e) {
        console.warn(`[Malvo Webhook] Não foi possível confirmar o dono do item ${itemId} na API:`, e?.message || e);
      }
    }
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
      console.warn(`[Malvo Webhook] Item ${itemId} sem usuário identificável; evento ignorado.`);
      return res.status(200).json({ received: true, note: 'item not registered yet' });
    }

    const now = new Date().toISOString();
    const isErrorEvent = event === 'item/error' || event === 'item.error';
    const isDeletedEvent = event === 'item/deleted' || event === 'item.disconnected';

    if (parsed.isDataSync) {
      try {
        await defaultJobQueue.enqueue({
          type: JOB_TYPES.WEBHOOK_REPROCESS,
          userId,
          payload: { itemId, event, provider: 'malvo' },
          idempotencyKey: `webhook_reprocess:${eventKey}`
        });
      } catch (queueError) {
        // Sem fallback inline: o evento já ficou registrado na
        // idempotência e uma sincronização manual/completa posterior
        // cobre o período.
        console.warn('[Malvo Webhook] Fila indisponível:', queueError?.message || queueError);
      }
    } else if (connectionId && (isErrorEvent || parsed.mappedStatus?.connectionStatus === 'error')) {
      await supabaseRequest(`/bank_connections?id=eq.${connectionId}&user_id=eq.${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          connection_status: 'error',
          error_message: 'Falha na conexão bancária (Malvo). Reconecte para tentar novamente.',
          metadata: { ...connectionMetadata, provider: 'malvo', malvoStatus: parsed.mappedStatus?.providerStatus || 'LOGIN_ERROR', lastErrorAt: now },
          updated_at: now
        })
      });
    } else if (connectionId && (isDeletedEvent || parsed.mappedStatus?.connectionStatus === 'disconnected')) {
      await supabaseRequest(`/bank_connections?id=eq.${connectionId}&user_id=eq.${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          is_active: false,
          connection_status: 'disconnected',
          metadata: { ...connectionMetadata, provider: 'malvo', malvoStatus: 'DELETED', disconnectedAt: now },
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
