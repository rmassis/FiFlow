// api/pluggy/custom-connect.js
// Endpoint White-Label para a Popup Nativa de Integração Open Finance do FiFlow
// Suporta: listagem de instituições (GET ?action=connectors), status ao vivo (GET ?action=status&itemId=...),
// criação de conexão OAuth direta (POST action=create) e envio de MFA/código (POST action=mfa).

import { getAuthenticatedUser, getUserStore, supabaseRequest } from '..//supabase.js';
import {
  listOpenFinanceConnectors,
  getPluggyConnectionCapabilities,
  createCustomConnectItem,
  getItem,
  deleteItem,
  submitItemParameter,
  extractItemAuthAction
} from '..//pluggy.js';
import {
  assertNoPreConnectDocumentConflict,
  assertNoSameUserManualAccountConflict,
  AccountOwnershipConflictError,
  ManualOpenFinanceConflictError
} from '..//account-ownership-guard.js';
import { checkOpenFinanceConnectionAllowanceForUser } from '..//plans-entitlements.js';
import {
  applyRestrictedCors,
  assertItemOwnership,
  ItemOwnershipError,
  sanitizeUserFacingError
} from '..//pluggy-security.js';

export default async function handler(req, res) {
  applyRestrictedCors(req, res, 'GET, POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return res.status(401).json({ error: 'Sessão expirada ou não autenticada. Faça login novamente.' });
    }

    if (req.method === 'GET') {
      // A rewrite da Vercel (/api/pluggy/:action -> /api/pluggy?action=:action) colide com ?action=...
      // Extraímos op/action de req.query e da URL bruta, ignorando o segmento de rota 'custom-connect'.
      const urlParams = (() => {
        try {
          return new URL(req.url || '', 'http://localhost').searchParams;
        } catch {
          return new URLSearchParams();
        }
      })();
      const rawCandidates = [
        req.query?.op,
        urlParams.getAll('op'),
        req.query?.action,
        urlParams.getAll('action')
      ];
      const tokens = rawCandidates
        .flatMap((v) => (Array.isArray(v) ? v : [v]))
        .flatMap((v) => String(v || '').split(','))
        .map((v) => v.trim().toLowerCase())
        .filter((v) => v && v !== 'custom-connect');
      const itemId = String(req.query?.itemId || urlParams.get('itemId') || '').trim();
      const wantsStatus = tokens.includes('status') || tokens.includes('poll') || Boolean(itemId);

      if (wantsStatus) {
        if (!itemId) {
          return res.status(400).json({ error: 'Parâmetro itemId é obrigatório.' });
        }
        await assertItemOwnership(user.id, itemId, { allowPendingPluggyItem: true, getItemFn: getItem });
        const item = await getItem(itemId);
        const authAction = extractItemAuthAction(item);
        return res.status(200).json({
          itemId: item.id,
          connectorName: item.connector?.name || null,
          ...authAction
        });
      }

      const [connectors, capabilities] = await Promise.all([
        listOpenFinanceConnectors(),
        getPluggyConnectionCapabilities()
      ]);
      return res.status(200).json({ connectors, capabilities });
    }

    if (req.method === 'POST') {
      let body = {};
      if (typeof req.body === 'string') {
        try {
          body = JSON.parse(req.body || '{}');
        } catch {
          body = {};
        }
      } else if (req.body && typeof req.body === 'object') {
        body = req.body;
      }

      const { action: rawPostAction = 'create', connectorId, connectorName = null, itemId, previousItemId, parameters = {}, oauthRedirectUri } = body;

      // Normaliza aliases legados enviados pelo frontend ('init', 'connect', vazio, 'custom-connect') para 'create'
      const postAction = String(rawPostAction || 'create').trim().toLowerCase();
      const action = (!postAction || postAction === 'custom-connect' || postAction === 'init' || postAction === 'connect' || postAction === 'create') ? 'create' : postAction;

      if (action === 'create') {
        const store = await getUserStore(user.id).catch(() => null);
        if (!previousItemId) {
          const connRes = await supabaseRequest(`/bank_connections?user_id=eq.${encodeURIComponent(user.id)}&is_active=eq.true&select=id,item_id`).catch(() => null);
          const conns = connRes && connRes.ok ? await connRes.json() : [];
          const allowance = await checkOpenFinanceConnectionAllowanceForUser(store || {}, user, Array.isArray(conns) ? conns.length : 0);
          if (!allowance.allowed) {
            return res.status(403).json({
              error: allowance.reason,
              ...allowance
            });
          }
        }

        // Trava anti-duplicidade: impede conectar via Open Finance instituição que já possua conta manual do mesmo usuário
        assertNoSameUserManualAccountConflict(store || {}, {
          connectorId: Number(connectorId) || null,
          bankName: connectorName
        });

        // Sanitiza CPF/CNPJ removendo pontos, traços e barras antes de validar e enviar à instituição
        const cleanParams = {};
        for (const [key, val] of Object.entries(parameters || {})) {
          const strVal = String(val ?? '').trim();
          if (!strVal) continue;
          if (/^(cpf|cnpj)$/i.test(key)) {
            cleanParams[key] = strVal.replace(/\D/g, '');
          } else {
            cleanParams[key] = strVal;
          }
        }

        // Camada 1: Trava preventiva pré-consentimento (mesmo CPF/CNPJ + instituição já ativa em outro cadastro)
        await assertNoPreConnectDocumentConflict(user.id, {
          cpf: cleanParams.cpf || null,
          cnpj: cleanParams.cnpj || null,
          connectorId: Number(connectorId) || null,
          connectorName
        });

        if (previousItemId && typeof previousItemId === 'string') {
          try {
            const prevItem = await getItem(previousItemId);
            if (prevItem && prevItem.clientUserId === String(user.id) && prevItem.status !== 'UPDATED') {
              await deleteItem(previousItemId);
            }
          } catch {
            // Ignora se o rascunho anterior já expirou ou foi removido
          }
        }

        const { item, usedHubConnector } = await createCustomConnectItem({
          connectorId: Number(connectorId) || 200,
          parameters: cleanParams,
          clientUserId: user.id,
          oauthRedirectUri
        });

        const authAction = extractItemAuthAction(item);
        return res.status(200).json({
          success: true,
          itemId: item.id,
          usedHubConnector,
          ...authAction
        });
      }

      if (action === 'mfa') {
        if (!itemId) {
          return res.status(400).json({ error: 'itemId é obrigatório para envio do código.' });
        }
        await assertItemOwnership(user.id, itemId, { allowPendingPluggyItem: true, getItemFn: getItem });
        const updatedItem = await submitItemParameter(itemId, parameters || {});
        const authAction = extractItemAuthAction(updatedItem);
        return res.status(200).json({
          success: true,
          itemId: updatedItem.id,
          ...authAction
        });
      }

      return res.status(400).json({ error: 'Ação POST inválida.' });
    }

    return res.status(405).json({ error: 'Method Not Allowed' });
  } catch (error) {
    if (error instanceof ManualOpenFinanceConflictError || error?.code === 'MANUAL_ACCOUNT_OPENFINANCE_CONFLICT') {
      return res.status(409).json({
        error: error.message,
        code: error.code,
        conflictingBank: error.conflictingBank || null,
        conflictingAccounts: error.conflictingAccounts || []
      });
    }
    if (error instanceof AccountOwnershipConflictError || error?.code === 'ACCOUNT_ALREADY_LINKED_OTHER_USER') {
      return res.status(409).json({
        error: error.message,
        code: error.code,
        maskedOwnerEmail: error.maskedOwnerEmail || null,
        conflictingBank: error.conflictingBank || null
      });
    }
    if (error?.code === 'PLUGGY_WIDGET_REQUIRED' || /connect widget|free subscription|widget only/i.test(String(error?.message || ''))) {
      return res.status(200).json({
        success: false,
        requiresConnectWidget: true,
        code: 'PLUGGY_WIDGET_REQUIRED',
        error: error.message
      });
    }
    if (error instanceof ItemOwnershipError || error?.code === 'ITEM_OWNERSHIP_FORBIDDEN') {
      return res.status(403).json({ error: error.message, code: 'ITEM_OWNERSHIP_FORBIDDEN' });
    }
    console.error('[Custom Connect Error]:', error?.message || error);
    return res.status(500).json({
      error: sanitizeUserFacingError(error, 'Erro interno na conexão Open Finance.')
    });
  }
}

