// api/_lib/rules-engine.js
// Motor único de regras de categorização automática (usado por Categorias/Regras, Sync Open Finance e Copiloto IA)

export function normalizeRuleText(s = '') {
  return String(s)
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeRule(rawRule, fallbackIdx = 0) {
  if (!rawRule || typeof rawRule !== 'object') return null;
  const pattern = String(rawRule.pattern || '').trim();
  const cat = String(rawRule.cat || rawRule.category || '').trim();
  if (!pattern || !cat) return null;

  const minRaw = rawRule.minAmount;
  const maxRaw = rawRule.maxAmount;
  const minAmount = (minRaw !== null && minRaw !== undefined && minRaw !== '' && Number.isFinite(Number(minRaw)))
    ? Math.max(0, Number(minRaw))
    : null;
  const maxAmount = (maxRaw !== null && maxRaw !== undefined && maxRaw !== '' && Number.isFinite(Number(maxRaw)))
    ? Math.max(0, Number(maxRaw))
    : null;

  const priorityNum = Number(rawRule.priority);
  const priority = Number.isFinite(priorityNum) ? priorityNum : (fallbackIdx + 1) * 10;

  const catLower = cat.toLowerCase();
  const isTransfer = Boolean(
    rawRule.isTransfer ||
    catLower.includes('transferência') ||
    catLower.includes('transferencia') ||
    cat === 'Pagamento de Fatura' ||
    cat === 'Mesada / Transferência Familiar'
  );

  return {
    id: String(rawRule.id || `rule_${Date.now()}_${fallbackIdx}`),
    pattern,
    cat,
    accountId: rawRule.accountId ? String(rawRule.accountId).trim() : '',
    minAmount,
    maxAmount,
    priority,
    isRegex: Boolean(rawRule.isRegex),
    isTransfer,
    created_at: rawRule.created_at || new Date().toISOString(),
    updated_at: rawRule.updated_at || new Date().toISOString()
  };
}

export function sortRulesByPriority(rules = []) {
  return (Array.isArray(rules) ? rules : [])
    .map((r, idx) => ({ r: normalizeRule(r, idx), idx }))
    .filter((entry) => Boolean(entry.r))
    .sort((a, b) => (a.r.priority - b.r.priority) || (a.idx - b.idx))
    .map((entry) => entry.r);
}

export function matchesRule(tx, rule, extraText = '') {
  if (!tx || !rule || !rule.pattern) return false;

  if (rule.accountId) {
    const txAccId = String(tx.accountId || tx.contaId || '');
    if (txAccId !== String(rule.accountId)) return false;
  }

  const absAmt = Math.abs(Number(tx.amount ?? tx.valor ?? 0));
  if (rule.minAmount !== null && rule.minAmount !== undefined && absAmt < Number(rule.minAmount)) {
    return false;
  }
  if (rule.maxAmount !== null && rule.maxAmount !== undefined && absAmt > Number(rule.maxAmount)) {
    return false;
  }

  const rawText = [
    tx.description || tx.descricao || '',
    extraText || ''
  ].join(' ').trim();
  const normText = normalizeRuleText(rawText);

  if (rule.isRegex) {
    try {
      const re = new RegExp(rule.pattern, 'i');
      return re.test(rawText) || re.test(normText);
    } catch {
      return false;
    }
  }

  const needle = normalizeRuleText(rule.pattern);
  return Boolean(needle) && normText.includes(needle);
}

export function previewRuleMatches(store, candidateRule) {
  const normalizedCandidate = normalizeRule(candidateRule, 0);
  if (!normalizedCandidate) {
    return { affectedCount: 0, skippedManualCount: 0, sample: [] };
  }

  const existingOrdered = sortRulesByPriority(store?.userRules || []);
  const txs = Array.isArray(store?.transactions) ? store.transactions : [];
  let affectedCount = 0;
  let skippedManualCount = 0;
  const sample = [];

  for (const tx of txs) {
    if (!tx || tx.isDemo) continue;
    if (!matchesRule(tx, normalizedCandidate)) continue;

    if (tx.userEditedCat === true) {
      skippedManualCount++;
      continue;
    }

    // Respeita regras existentes com prioridade estritamente maior (menor número) que a candidata
    const blockedByHigher = existingOrdered.some(
      (other) => String(other.id) !== String(normalizedCandidate.id) &&
        other.priority < normalizedCandidate.priority &&
        matchesRule(tx, other)
    );
    if (blockedByHigher) continue;

    affectedCount++;
    if (sample.length < 5) {
      sample.push({
        id: tx.id,
        description: tx.description,
        date: String(tx.date || tx.period || '').slice(0, 10),
        amount: Number(tx.amount) || 0,
        currentCategory: tx.cat || 'Outros'
      });
    }
  }

  return { affectedCount, skippedManualCount, sample };
}

export function applyRulesToTransactions(transactions = [], rules = [], options = {}) {
  const { onlyRuleId = null } = options || {};
  const orderedRules = sortRulesByPriority(rules);
  const nowIso = new Date().toISOString();
  let affectedCount = 0;
  let skippedManualCount = 0;
  const affectedIds = [];

  for (const tx of transactions || []) {
    if (!tx || tx.isDemo) continue;

    const matchedRule = orderedRules.find((r) => matchesRule(tx, r));
    if (!matchedRule) continue;
    if (onlyRuleId && String(matchedRule.id) !== String(onlyRuleId)) continue;

    // Regra inviolável: lançamento editado à mão nunca é sobrescrito por regra
    if (tx.userEditedCat === true) {
      skippedManualCount++;
      continue;
    }

    const catLower = matchedRule.cat.toLowerCase();
    const isTransfer = Boolean(
      matchedRule.isTransfer ||
      catLower.includes('transferência') ||
      catLower.includes('transferencia') ||
      matchedRule.cat === 'Pagamento de Fatura' ||
      matchedRule.cat === 'Mesada / Transferência Familiar'
    );
    const isInvestment = matchedRule.cat === 'Investimento / Aplicação' || matchedRule.cat === 'Rendimento Financeiro';

    tx.cat = matchedRule.cat;
    tx.categorySource = 'rule';
    tx.isTransfer = isTransfer;
    tx.isInvestment = isInvestment;
    tx.excludedFromAnalytics = Boolean(isTransfer || matchedRule.cat === 'Investimento / Aplicação');
    tx.ruleAppliedId = matchedRule.id;
    tx.updatedAt = nowIso;

    affectedCount++;
    affectedIds.push(tx.id);
  }

  return { affectedCount, skippedManualCount, affectedIds };
}

export function upsertRule(store, rawRule, options = {}) {
  if (!store || typeof store !== 'object') {
    throw new Error('Store inválido para gravar regra.');
  }
  const { applyRetroactive = false } = options || {};
  const existingRules = Array.isArray(store.userRules) ? store.userRules : [];
  const nextIdx = existingRules.length;
  const candidate = normalizeRule(rawRule, nextIdx);
  if (!candidate) {
    throw new Error('Informe padrão da descrição e categoria destino.');
  }

  const nowIso = new Date().toISOString();
  const normPattern = normalizeRuleText(candidate.pattern);

  let foundIdx = -1;
  if (rawRule.id) {
    foundIdx = existingRules.findIndex((r) => String(r.id) === String(rawRule.id));
  }
  if (foundIdx === -1) {
    foundIdx = existingRules.findIndex(
      (r) => normalizeRuleText(r.pattern) === normPattern &&
        String(r.accountId || '') === String(candidate.accountId || '') &&
        (r.minAmount ?? null) === candidate.minAmount &&
        (r.maxAmount ?? null) === candidate.maxAmount
    );
  }

  let ruleCreated = false;
  let ruleUpdated = false;
  let savedRule;

  if (foundIdx >= 0) {
    const prev = normalizeRule(existingRules[foundIdx], foundIdx);
    savedRule = {
      ...prev,
      ...candidate,
      id: prev.id,
      priority: rawRule.priority !== undefined ? Number(rawRule.priority) : prev.priority,
      created_at: prev.created_at || nowIso,
      updated_at: nowIso
    };
    existingRules[foundIdx] = savedRule;
    ruleUpdated = true;
  } else {
    const maxPrio = existingRules.reduce((m, r, idx) => Math.max(m, Number(r?.priority) || (idx + 1) * 10), 0);
    savedRule = {
      ...candidate,
      priority: rawRule.priority !== undefined ? Number(rawRule.priority) : (maxPrio + 10),
      created_at: nowIso,
      updated_at: nowIso
    };
    existingRules.push(savedRule);
    ruleCreated = true;
  }

  store.userRules = sortRulesByPriority(existingRules);
  store.meta = { ...(store.meta || {}), userRulesCustomized: true };

  let applyResult = { affectedCount: 0, skippedManualCount: 0, affectedIds: [] };
  if (applyRetroactive && Array.isArray(store.transactions)) {
    applyResult = applyRulesToTransactions(store.transactions, store.userRules, { onlyRuleId: savedRule.id });
  }

  return {
    rule: savedRule,
    ruleCreated,
    ruleUpdated,
    ...applyResult
  };
}

export function deleteRule(store, ruleIdOrPattern) {
  if (!store || typeof store !== 'object') return { removedCount: 0 };
  const list = Array.isArray(store.userRules) ? store.userRules : [];
  const needleStr = String(ruleIdOrPattern || '').trim();
  const normNeedle = normalizeRuleText(needleStr);

  const kept = list.filter((r) => {
    if (!r) return false;
    if (String(r.id) === needleStr) return false;
    if (normNeedle && normalizeRuleText(r.pattern) === normNeedle) return false;
    if (normNeedle && !needleStr.startsWith('rule_') && !needleStr.startsWith('legacy-') && normalizeRuleText(r.pattern).includes(normNeedle)) {
      return false;
    }
    return true;
  });

  const removedCount = list.length - kept.length;
  store.userRules = sortRulesByPriority(kept);
  store.meta = { ...(store.meta || {}), userRulesCustomized: true };
  return { removedCount };
}
