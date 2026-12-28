// api/webhooks/pluggy.js
// Webhook para recepção de eventos da Pluggy Open Finance em tempo real

import { supabaseRequest, getSystemConfig } from '..//supabase.js';
import { syncPluggyItemsForUser } from '..//openfinance-sync.js';
import { defaultJobQueue, JOB_TYPES } from '..//background-jobs.js';
import {
  validatePluggyWebhookAuth,
  checkAndRecordWebhookIdempotency,
  recordUnregisteredPluggyWebhookEvent,
  sanitizeUserFacingError
} from '..//pluggy-security.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-API-KEY, X-Pluggy-Webhook-Secret, Authorization');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const dbConfig = await getSystemConfig('openfinance_provider').catch(() => null);
  const expectedSecret = process.env.PLUGGY_WEBHOOK_SECRET || dbConfig?.webhookSecret || '';
  const authCheck = validatePluggyWebhookAuth(req, expectedSecret);
  if (!authCheck.valid) {
    console.warn(`[Pluggy Webhook] Rejeitado por falha de autenticação (${authCheck.reason}).`);
    return res.status(401).json({ error: 'Webhook não autorizado.' });
  }

  const { event, itemId, eventId, id: rawBodyId, data } = req.body || {};
  console.log(`[Pluggy Webhook] Evento recebido: ${event} para item ${itemId}`);

  if (!itemId) {
    return res.status(200).json({ received: true, ignored: 'no itemId' });
  }

  try {
    // 1. Localizar usuário dono da conexão no Supabase (em bank_connections ou accounts)
    let userId = null;
    let connectionId = null;
    let connectionMetadata = {};

    const connRes = await supabaseRequest(`/bank_connections?item_id=eq.${encodeURIComponent(itemId)}&select=id,user_id,metadata&limit=10`);
    const connRows = connRes.ok ? await connRes.json() : [];
    if (connRows && connRows.length > 0) {
      connectionId = connRows[0].id;
      userId = connRows[0].user_id;
      connectionMetadata = connRows[0].metadata || {};
    } else {
      const accRes = await supabaseRequest(`/accounts?item_id=eq.${encodeURIComponent(itemId)}&select=user_id&limit=1`);
      const accRows = accRes.ok ? await accRes.json() : [];
      if (accRows && accRows.length > 0) {
        userId = accRows[0].user_id;
      }
    }

    // 2. Idempotência por chave única de evento
    const eventKey = String(eventId || rawBodyId || `${event}:${itemId}:${data?.updatedAt || data?.createdAt || new Date().toISOString().slice(0, 16)}`);

    if (!userId) {
      // Observabilidade do item ainda não registrado: grava somente o resumo
      // sanitizado (itemId, evento, error.code, executionStatus/status e
      // mensagem segura) em pluggy_webhook_events.error_message — nunca o
      // payload bruto, credenciais ou dados bancários.
      await recordUnregisteredPluggyWebhookEvent({
        eventKey,
        payload: req.body || {},
        supabaseRequestFn: supabaseRequest
      });
      console.warn(`[Pluggy Webhook] Conexão ${itemId} não encontrada no Supabase.`);
      return res.status(200).json({ received: true, note: 'item not registered yet' });
    }
    const idem = await checkAndRecordWebhookIdempotency(eventKey, {
      supabaseRequestFn: supabaseRequest,
      payload: { event, itemId, userId }
    });
    if (idem.duplicate) {
      return res.status(200).json({ received: true, duplicate: true, event });
    }

    const now = new Date().toISOString();

    const dataSyncEvents = new Set([
      'item/updated',
      'item/created',
      'item/login_succeeded',
      'transactions/created',
      'transactions/updated',
      'transactions/deleted',
      'accounts/updated',
      'accounts/created'
    ]);

    if (dataSyncEvents.has(event)) {
      // Trabalho pesado pós-resposta: enfileira webhook_reprocess
      // (idempotente pela eventKey já registrada acima) e o worker
      // /api/jobs reprocessa o item de forma incremental. Se a fila
      // estiver indisponível, mantém o comportamento inline anterior.
      let queued = false;
      try {
        await defaultJobQueue.enqueue({
          type: JOB_TYPES.WEBHOOK_REPROCESS,
          userId,
          payload: { itemId, event },
          idempotencyKey: `webhook_reprocess:${eventKey}`
        });
        queued = true;
      } catch (queueError) {
        console.warn('[Pluggy Webhook] Fila indisponível, sync inline:', queueError?.message || queueError);
      }
      if (!queued) {
        await syncPluggyItemsForUser(userId, {
          itemIds: [itemId],
          triggerPluggyRefresh: false,
          incremental: true,
          fastPersist: true
        });
      }
    } else if (event === 'item/waiting_user_input' && connectionId) {
      await supabaseRequest(`/bank_connections?id=eq.${connectionId}&user_id=eq.${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          connection_status: 'pending',
          metadata: { ...connectionMetadata, pluggyStatus: 'WAITING_USER_INPUT' },
          updated_at: now
        })
      });
    } else if (event === 'item/error' && connectionId) {
      await supabaseRequest(`/bank_connections?id=eq.${connectionId}&user_id=eq.${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          connection_status: 'error',
          error_message: sanitizeUserFacingError({ message: data?.error?.message || 'LOGIN_ERROR' }, 'Falha de autenticação bancária.'),
          metadata: { ...connectionMetadata, pluggyStatus: 'LOGIN_ERROR', lastErrorAt: now },
          updated_at: now
        })
      });
    } else if (event === 'item/deleted' && connectionId) {
      await supabaseRequest(`/bank_connections?id=eq.${connectionId}&user_id=eq.${encodeURIComponent(userId)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          is_active: false,
          connection_status: 'disconnected',
          metadata: { ...connectionMetadata, pluggyStatus: 'DISCONNECTED', disconnectedAt: now },
          updated_at: now
        })
      });
    }

    return res.status(200).json({ received: true, event });
  } catch (error) {
    if (error?.code === 'ACCOUNT_ALREADY_LINKED_OTHER_USER') {
      console.warn(`[Pluggy Webhook] Bloqueio anti-duplicidade entre cadastros para item ${itemId}:`, error.message);
      return res.status(200).json({ received: true, blocked: error.code });
    }
    console.error('[Pluggy Webhook Error]:', error?.message || error);
    return res.status(500).json({ error: 'Erro interno ao processar evento de webhook.' });
  }
}
