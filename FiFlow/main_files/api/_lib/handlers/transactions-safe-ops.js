// api/transactions/safe-ops — Operações seguras em massa.
// Prévias são recontadas no servidor a partir da store real e NÃO mutam.
// Aplicar/apagar exige confirmação digitada amarrada ao número recontado
// ("APLICAR N" / "APAGAR N"); restaurar exige "RESTAURAR".
// Snapshot (imagem anterior) é gravado antes de qualquer mutação e nunca
// é apagado automaticamente. Pluggy/Open Finance nunca é apagado.
import { getAuthenticatedUser, getUserStore } from '../supabase.js';
import { normalizeStoreShape } from '../openfinance-sync.js';
import { persistFullUserDataToSupabase } from '../db-persistence.js';
import safeOps from '../../../assets/js/fiflow-safe-operations.js';
import { buildShadowPreview } from '../ai-categorization.js';

const MUTATING = new Set(['apply-recategorization', 'apply-structural-nature', 'soft-delete', 'restore-batch']);

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-FiFlow-Signed-Out');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Método não permitido' });

  try {
    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) return res.status(401).json({ error: 'Usuário não autenticado' });

    const body = req.body || {};
    const action = String(body.action || '');
    // Fonte única autoritativa e fresca: nunca o cache em memória de 6s, que
    // devolve a MESMA referência compartilhada entre handlers de uma instância
    // quente — mutações de outro handler (ou uma versão anterior à última
    // gravação) vazariam para a prévia e ela oscilaria entre chamadas.
    const rawStore = await getUserStore(user.id, true);
    if (!rawStore || !Array.isArray(rawStore.transactions)) {
      return res.status(404).json({ error: 'Base de transações não encontrada.' });
    }
    const store = normalizeStoreShape(JSON.parse(JSON.stringify(rawStore)), user.id);

    // Aplicar/apagar sem fingerprint da prévia é recusado: UI antiga em cache
    // não pode aprovar uma base que mudou desde a leitura.
    if (MUTATING.has(action) && action !== 'restore-batch' && !body.baseFingerprint) {
      return res.status(409).json({
        error: 'Prévia sem versão da base. Reabra a prévia e confirme de novo; nada foi aplicado.',
        code: 'PREVIEW_STALE'
      });
    }

    let result;
    switch (action) {
      case 'preview-recategorization':
        result = { success: true, preview: safeOps.buildRecategorizationPreview(store) };
        break;
      case 'preview-ai-shadow':
        // Sombra pura: store é clone, nada é persistido (fora de MUTATING),
        // Luna só sugere e sugestão nunca entra no balde aplicar.
        result = { success: true, shadowPreview: await buildShadowPreview(store) };
        break;
      case 'preview-structural-reconciliation':
        // Somente leitura: poupança duplicada e natureza DARF. Não existe
        // ação de aplicar aqui; proposta exata exige aprovação separada.
        result = { success: true, reconciliationPreview:
          safeOps.buildStructuralReconciliationPreview(store, {
            actualAmount: body.actualAmount == null ? undefined : Number(body.actualAmount)
          }) };
        break;
      case 'preview-deletion':
        result = { success: true, preview: safeOps.buildDeletionPreview(store) };
        break;
      case 'list-batches':
        result = { success: true, batches: safeOps.listBatches(store) };
        break;
      case 'apply-recategorization':
        result = {
          success: true,
          ...safeOps.applyRecategorization(store, {
            userId: user.id,
            confirmationText: String(body.confirmationText || ''),
            baseFingerprint: body.baseFingerprint ? String(body.baseFingerprint) : undefined,
            previewDigest: body.previewDigest ? String(body.previewDigest) : undefined,
            idempotencyKey: body.idempotencyKey ? String(body.idempotencyKey).slice(0, 128) : undefined,
            batchId: body.batchId ? String(body.batchId).slice(0, 128) : undefined,
            suggestionIds: Array.isArray(body.suggestionIds) ? body.suggestionIds : []
          })
        };
        break;
      case 'apply-structural-nature':
        // Natureza empréstimo/investimento só após prévia: fingerprint da
        // base + digest da fila + confirmação digitada, com snapshot/undo.
        result = {
          success: true,
          ...safeOps.applyStructuralNature(store, {
            userId: user.id,
            confirmationText: String(body.confirmationText || ''),
            baseFingerprint: body.baseFingerprint ? String(body.baseFingerprint) : undefined,
            structuralDigest: body.structuralDigest ? String(body.structuralDigest) : undefined,
            idempotencyKey: body.idempotencyKey ? String(body.idempotencyKey).slice(0, 128) : undefined,
            batchId: body.batchId ? String(body.batchId).slice(0, 128) : undefined,
            transactionIds: Array.isArray(body.transactionIds) ? body.transactionIds : undefined
          })
        };
        break;
      case 'soft-delete':
        result = {
          success: true,
          ...safeOps.softDeleteByBuckets(store, {
            userId: user.id,
            confirmationText: String(body.confirmationText || ''),
            baseFingerprint: body.baseFingerprint ? String(body.baseFingerprint) : undefined,
            buckets: Array.isArray(body.buckets) ? body.buckets : undefined,
            transactionIds: Array.isArray(body.transactionIds) ? body.transactionIds : undefined,
            reason: body.reason ? String(body.reason).slice(0, 300) : undefined
          })
        };
        break;
      case 'restore-batch':
        result = {
          success: true,
          ...safeOps.restoreBatch(store, {
            userId: user.id,
            batchId: String(body.batchId || ''),
            confirmationText: String(body.confirmationText || '')
          })
        };
        break;
      default:
        return res.status(400).json({
          error: `Ação segura desconhecida: ${action || '(vazia)'}. ` +
            'Use preview-recategorization, preview-ai-shadow, preview-structural-reconciliation, preview-deletion, apply-recategorization, ' +
            'apply-structural-nature, soft-delete, list-batches ou restore-batch.'
        });
    }

    if (MUTATING.has(action)) {
      store.meta = {
        ...(store.meta || {}),
        source: store.meta?.source || 'FiFlow Cloud',
        lastCloudSavedAt: new Date().toISOString()
      };
      const persistRes = await persistFullUserDataToSupabase(user, store);
      if (!persistRes.ok) {
        return res.status(500).json({ error: 'Falha ao persistir operação segura no Supabase.' });
      }
      result.persisted = true;
    }
    // Prévia completa pode ser grande: itens individuais só quando pedido.
    if (result.preview && body.includeItems !== true) {
      const { apply, suggestions, structuralQueue, ...rest } = result.preview;
      result.preview = {
        ...rest,
        ...(apply ? { apply: { ...apply, items: undefined } } : {}),
        ...(suggestions ? { suggestions: { ...suggestions, items: undefined } } : {}),
        ...(structuralQueue ? { structuralQueue: { ...structuralQueue, items: undefined } } : {})
      };
    }
    return res.status(200).json(result);
  } catch (err) {
    const status = err?.code === 'CONFIRMATION_MISMATCH' || err?.code === 'BUCKET_NOT_DELETABLE' ||
      err?.code === 'PREVIEW_STALE'
      ? 409
      : err?.code === 'BATCH_NOT_FOUND' ? 404 : 500;
    console.error('[Transactions Safe Ops Error]:', err);
    return res.status(status).json({
      error: err.message || 'Erro na operação segura',
      code: err.code || null,
      expectedConfirmation: err.expectedConfirmation || null,
      baseFingerprint: err.baseFingerprint || null
    });
  }
}
