// api/transactions/batch.js
// Ações em lote (Recategorizar, Marcar como transferência, Excluir) em O(N) com única persistência

import { getAuthenticatedUser, getUserStore } from '..//supabase.js';
import { persistFullUserDataToSupabase } from '..//db-persistence.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-FiFlow-Signed-Out');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método não permitido' });
  }

  try {
    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return res.status(401).json({ error: 'Usuário não autenticado' });
    }

    const { action, transactionIds, category } = req.body || {};
    if (!Array.isArray(transactionIds) || transactionIds.length === 0) {
      return res.status(400).json({ error: 'Selecione ao menos um lançamento.' });
    }

    const store = await getUserStore(user.id);
    if (!store || !Array.isArray(store.transactions)) {
      return res.status(404).json({ error: 'Base de transações não encontrada.' });
    }

    const idSet = new Set(transactionIds.map((id) => String(id)));
    const accTypeById = new Map((store.accounts || []).map((a) => [String(a.id), String(a.type || '')]));
    const nowIso = new Date().toISOString();
    let affectedCount = 0;

    if (action === 'recategorize') {
      const targetCat = String(category || '').trim();
      if (!targetCat) {
        return res.status(400).json({ error: 'Categoria é obrigatória para recategorizar.' });
      }
      const catLower = targetCat.toLowerCase();
      const isTransferCat = catLower.includes('transferência') || catLower.includes('transferencia') || targetCat === 'Pagamento de Fatura' || targetCat === 'Mesada / Transferência Familiar';
      const isInvCat = targetCat === 'Investimento / Aplicação' || targetCat === 'Rendimento Financeiro';

      for (const tx of store.transactions) {
        if (!tx) continue;
        const match = idSet.has(String(tx.id)) || (tx.pluggyTransactionId && idSet.has(String(tx.pluggyTransactionId))) || (tx.hash && idSet.has(String(tx.hash)));
        if (!match) continue;
        tx.cat = targetCat;
        tx.userEditedCat = true;
        tx.categorySource = 'manual';
        tx.isTransfer = isTransferCat;
        tx.isInvestment = isInvCat;
        tx.excludedFromAnalytics = Boolean(isTransferCat || targetCat === 'Investimento / Aplicação');
        tx.updatedAt = nowIso;
        affectedCount++;
      }
    } else if (action === 'mark_transfer') {
      for (const tx of store.transactions) {
        if (!tx) continue;
        const match = idSet.has(String(tx.id)) || (tx.pluggyTransactionId && idSet.has(String(tx.pluggyTransactionId))) || (tx.hash && idSet.has(String(tx.hash)));
        if (!match) continue;
        const isCard = accTypeById.get(String(tx.accountId)) === 'credit';
        const rawAmt = Number(tx.amount) || 0;
        const isInflow = isCard ? rawAmt < 0 : rawAmt >= 0;
        tx.isTransfer = true;
        tx.isInvestment = false;
        tx.excludedFromAnalytics = true;
        tx.cat = isCard ? 'Pagamento de Fatura' : (isInflow ? 'Transferência Recebida' : 'Transferência Enviada');
        tx.userEditedCat = true;
        tx.categorySource = 'manual';
        tx.updatedAt = nowIso;
        affectedCount++;
      }
    } else if (action === 'delete') {
      const before = store.transactions.length;
      store.transactions = store.transactions.filter((tx) => {
        if (!tx) return false;
        const match = idSet.has(String(tx.id)) || (tx.pluggyTransactionId && idSet.has(String(tx.pluggyTransactionId))) || (tx.hash && idSet.has(String(tx.hash)));
        return !match;
      });
      affectedCount = before - store.transactions.length;
    } else {
      return res.status(400).json({ error: 'Ação em lote inválida.' });
    }

    const persistRes = await persistFullUserDataToSupabase(user, store);
    if (!persistRes.ok) {
      return res.status(500).json({ error: 'Falha ao persistir alterações em lote no Supabase' });
    }

    return res.status(200).json({
      success: true,
      action,
      affectedCount
    });
  } catch (err) {
    console.error('[Transactions Batch Error]:', err);
    return res.status(500).json({ error: err.message || 'Erro ao executar ação em lote' });
  }
}
