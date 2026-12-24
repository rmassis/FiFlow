// api/transactions/update.js
// Atualização de categoria de transação com persistência relacional no Supabase e no fiflow_stores

import { getAuthenticatedUser, getUserStore, supabaseRequest } from '..//supabase.js';
import { persistFullUserDataToSupabase, syncUserCategories } from '..//db-persistence.js';
import { VALID_CATEGORIES } from '..//categorizer.js';
import categorizationEngine from '../../../assets/js/fiflow-categorization-engine.js';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-FiFlow-Signed-Out');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST' && req.method !== 'PUT') {
    return res.status(405).json({ error: 'Método não permitido' });
  }

  try {
    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return res.status(401).json({ error: 'Usuário não autenticado' });
    }

    const { transactionId, category, applyToSimilar, customPattern } = req.body || {};

    if (!transactionId || typeof transactionId !== 'string') {
      return res.status(400).json({ error: 'transactionId é obrigatório' });
    }

    const targetCat = String(category || '').trim();
    if (!targetCat) {
      return res.status(400).json({ error: 'Categoria é obrigatória' });
    }

    const rawStore = await getUserStore(user.id);
    if (!rawStore || !Array.isArray(rawStore.transactions)) {
      return res.status(404).json({ error: 'Base de transações não encontrada para o usuário' });
    }

    const txs = rawStore.transactions;
    const targetIdx = txs.findIndex(
      (t) => String(t.id) === transactionId || String(t.pluggyTransactionId) === transactionId || String(t.hash) === transactionId
    );

    if (targetIdx === -1) {
      return res.status(404).json({ error: 'Transação não encontrada' });
    }

    const targetTx = txs[targetIdx];
    const prevCat = targetTx.cat;
    targetTx.cat = targetCat;
    targetTx.userEditedCat = true;
    targetTx.categorySource = 'manual';
    targetTx.categoryLayer = 'manual';
    targetTx.categoryConfidence = 1;
    targetTx.categoryJustification = 'Categoria definida manualmente pelo usuário.';
    targetTx.updatedAt = new Date().toISOString();

    let updatedCount = 1;
    let ruleCreated = false;

    // Se o usuário marcou para aplicar em transações semelhantes
    if (applyToSimilar) {
      // Determina padrão de texto para correspondência
      const rawDesc = String(targetTx.description || '').trim();
      // Remove parênteses como "(Parcela 12 de 12)" e caracteres extras
      const learned = categorizationEngine.learnFromCorrection(targetTx, targetCat);
      const cleanDesc = customPattern || learned?.pattern || rawDesc;
      const pattern = cleanDesc.length >= 3 ? cleanDesc : rawDesc;

      if (pattern) {
        if (!Array.isArray(rawStore.userRules)) {
          rawStore.userRules = [];
        }

        // Atualiza ou insere regra de categorização
        const existingRuleIdx = rawStore.userRules.findIndex(
          (r) => String(r.pattern || '').toLowerCase() === pattern.toLowerCase()
        );

        if (existingRuleIdx >= 0) {
          rawStore.userRules[existingRuleIdx].cat = targetCat;
          rawStore.userRules[existingRuleIdx].updated_at = new Date().toISOString();
        } else {
          rawStore.userRules.push({
            id: `rule_${Date.now()}`,
            pattern,
            cat: targetCat,
            isRegex: false,
            origin: 'manual_correction',
            isTransfer: targetCat.toLowerCase().includes('transferência') || targetCat.toLowerCase().includes('fatura'),
            created_at: new Date().toISOString()
          });
        }
        ruleCreated = true;

        // Recategoriza todas as outras transações no store que casam com o padrão
        const normPattern = pattern.toLowerCase();
        for (let i = 0; i < txs.length; i++) {
          if (i === targetIdx) continue;
          const d = String(txs[i].description || '').toLowerCase();
          if (d.includes(normPattern) && txs[i].userEditedCat !== true) {
            txs[i].cat = targetCat;
            txs[i].categorySource = 'rule';
            txs[i].categoryLayer = 'rule';
            txs[i].categoryConfidence = 0.99;
            txs[i].categoryJustification = 'Regra aprendida de correção do usuário.';
            txs[i].updatedAt = new Date().toISOString();
            updatedCount++;
          }
        }
      }
    }

    // Persiste no Supabase (fiflow_stores + categories + public.transactions)
    const persistResult = await persistFullUserDataToSupabase(user, rawStore);
    if (!persistResult.ok) {
      console.warn('[Transactions Update] Aviso: persistência relacional retornou ok=false, mas fiflow_stores foi gravado.');
    }

    // Atualiza explicitamente a linha correspondente em public.transactions para garantia imediata
    try {
      const catMap = await syncUserCategories(user.id, [targetCat]);
      const catId = catMap.get(targetCat);
      if (catId) {
        const extKey = targetTx.pluggyTransactionId || `local:${targetTx.id || targetTx.hash}`;
        await supabaseRequest(
          `/transactions?user_id=eq.${encodeURIComponent(user.id)}&pluggy_transaction_id=eq.${encodeURIComponent(extKey)}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              category_id: catId,
              updated_at: new Date().toISOString()
            })
          }
        );
      }
    } catch (dbErr) {
      console.warn('[Transactions Update] Aviso ao fazer patch direto em public.transactions:', dbErr.message);
    }

    return res.status(200).json({
      success: true,
      message: `Categoria atualizada para "${targetCat}" com sucesso!`,
      updatedCount,
      category: targetCat,
      previousCategory: prevCat,
      ruleCreated,
      transaction: targetTx
    });
  } catch (err) {
    console.error('[Transactions Update Error]:', err);
    return res.status(500).json({ error: err.message || 'Erro ao atualizar categoria da transação' });
  }
}

