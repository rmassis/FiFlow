// FiFlow — Operações seguras em massa (recategorização específica + limpeza manual).
// Fonte única compartilhada: browser (window.FiFlowSafeOperations), Node/CommonJS
// (testes) e backend ESM (import default). Regras invioláveis:
//  - Prévia NUNCA muta; números são recontados da store real no servidor.
//  - Recategorização só aplica categoria ESPECÍFICA (nunca genérica/Identificar),
//    preserva categoria manual e grava a camada real do motor (nunca "manual").
//  - Soft-delete só em baldes explicitamente selecionados; Pluggy/Open Finance
//    é protegido no servidor mesmo se o ID vier na requisição. Sem purga.
//  - Toda aplicação grava snapshot (imagem anterior) antes de mutar; o lote
//    inteiro é restaurável. Snapshot nunca é apagado automaticamente.
(function (global) {
  'use strict';

  const engine = global.FiFlowCategorization ||
    (typeof require !== 'undefined' ? require('./fiflow-categorization-engine.js') : null);

  const GENERIC_CATEGORIES = new Set(['Serviços', 'Outros', 'Outros Recebimentos', 'Excepcional']);
  const APPLY_THRESHOLD = 0.85;
  const SUGGEST_THRESHOLD = 0.55;
  // Gates P0 (27/12/2026): só fonte validada entra no balde aplicar da
  // recategorização em massa. Keyword solo (precisão medida 71,9%) e IA/Luna
  // em sombra (ainda não medida no golden) são SEMPRE sugestão revisável,
  // qualquer que seja a confiança autorrelatada.
  const APPLY_SOURCES = new Set(['rule', 'history', 'dictionary']);
  const SHADOW_SOURCES = new Set(['keyword', 'ai', 'ai-cache', 'ai-shadow', 'ml', 'local_llm', 'external_ai']);
  // Natureza estrutural nunca muda em massa: virar transferência/fatura/
  // investimento mudaria totais e exclusões, não só a categoria.
  const STRUCTURAL_TARGETS = new Set([
    'Pagamento de Fatura', 'Transferência Enviada', 'Transferência Recebida',
    'PIX Enviado', 'PIX Recebido', 'Mesada / Transferência Familiar',
    'Investimento / Aplicação'
  ]);
  // Trava estrutural (27/12/2026): empréstimo liberado, resgate e aplicação
  // são NATUREZA patrimonial, não categoria comum. IA/Luna nunca os classifica
  // em Receitas/Financeiro comum (nem "Empréstimo / Financiamento" nem
  // "Rendimento Financeiro" como rótulo solto): vão para a fila estrutural da
  // prévia, com natureza proposta (loan/investment) e flags propostas.
  // Dado existente NUNCA muda sem prévia + confirmação digitada + snapshot.
  const AI_STRUCTURAL_TARGETS = new Set([
    'Empréstimo / Financiamento', 'Rendimento Financeiro', 'Investimento / Aplicação'
  ]);

  const BUCKETS = Object.freeze({
    MANUAL: 'manual_definite',
    OFX_CSV: 'ofx_csv',
    AI: 'ai_created',
    AMBIGUOUS: 'ambiguous_legacy',
    PLUGGY: 'pluggy_protected'
  });
  const DELETABLE_BUCKETS = Object.freeze([BUCKETS.MANUAL, BUCKETS.OFX_CSV, BUCKETS.AI, BUCKETS.AMBIGUOUS]);
  const BUCKET_LABELS = Object.freeze({
    manual_definite: 'Criados manualmente (evidência forte)',
    ofx_csv: 'Importados OFX/CSV',
    ai_created: 'Criados pela IA/Copiloto',
    ambiguous_legacy: 'Ambíguos/legados (origem não comprovada)',
    pluggy_protected: 'Pluggy/Open Finance (protegido — nunca apagado)'
  });

  function round2(v) { return Math.round((Number(v) || 0) * 100) / 100; }
  function fold(v) {
    return String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();
  }
  function isSoftDeleted(tx) { return Boolean(tx && tx.deletedAt); }

  function foldText(v) {
    return String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  }
  // Detector único de sinal estrutural (descrição/operação + direção).
  // Rendimento/remuneração/juros de aplicação é yield legítimo (Receitas) e
  // NÃO entra aqui; resgate devolve principal+ganho e entra. Parcela/
  // pagamento de empréstimo (saída) é despesa real e não entra; empréstimo
  // LIBERADO (entrada) é dívida nova, não receita, e entra.
  function structuralNatureOf(input, directionHint) {
    const tx = (input && typeof input === 'object') ? input : { description: input };
    const desc = foldText(tx.description || tx.descricao || tx.displayName || '');
    const op = foldText(tx.operationType || '');
    const dir = directionHint || tx.direction ||
      (txAmount(tx) >= 0 ? 'inflow' : 'outflow');
    const inflow = dir === 'inflow' || dir === 'bill_payment' || dir === 'income';
    const make = (nature, kind, label) => ({
      nature, kind, label,
      proposedCategory: nature === 'loan' ? 'Empréstimo / Financiamento' : 'Investimento / Aplicação',
      proposedCategoryGroup: 'Financeiro',
      proposedFlags: {
        structuralNature: nature, structuralKind: kind,
        excludedFromAnalytics: true,
        isInvestment: nature === 'investment', isLoan: nature === 'loan'
      },
      gate: 'structural_queue_preview_only', requiresPreview: true,
      reason: 'Natureza patrimonial: fora de Receitas/Financeiro comum; só muda com prévia e confirmação.'
    });
    const isYieldText = /\b(rendimento|remuneracao|juros|proventos|dividendos)\b/.test(desc) &&
      !/\bresgate\b/.test(desc);
    if (isYieldText) return null;
    if (inflow) {
      if (/\b(credito liberado|pix no credito|emprestimo (recebido|liberado|contratado|creditado)|financiamento (liberado|creditado|recebido)|credito pessoal liberado|liberacao de (credito|emprestimo|financiamento)|contratacao de emprestimo)\b/.test(desc) ||
          /\b(loan|credit disbursement|emprestimo liberado)\b/.test(op)) {
        return make('loan', 'loan_disbursement', 'Empréstimo liberado (dívida, não receita)');
      }
      if (/\bemprestimo\b/.test(desc) && !/\b(pagamento|parcela|prestacao|amortizacao|debito)\b/.test(desc)) {
        return make('loan', 'loan_disbursement', 'Empréstimo recebido (dívida, não receita)');
      }
      if (/\bresgate\b/.test(desc) ||
          /\b(credito|devolucao|vencimento|liquidacao) (de )?(aplicacao|investimento|fundo|cdb|rdb|lci|lca|tesouro)\b/.test(desc) ||
          /\b(redemption|resgate)\b/.test(op)) {
        return make('investment', 'investment_redemption', 'Resgate de investimento (principal+ganho, não rendimento)');
      }
    } else {
      if (/\b(aplicacao|aporte)\b/.test(desc) ||
          /\binvestimento\b.*\b(cdb|rdb|lci|lca|fundo|tesouro|poupanca)\b/.test(desc) ||
          /\b(application|investment application|aplicacao)\b/.test(op)) {
        return make('investment', 'investment_application', 'Aplicação em investimento (patrimônio, não despesa)');
      }
    }
    return null;
  }
  function alreadyStructural(tx, structural) {
    return Boolean(structural && tx?.structuralNature === structural.nature &&
      tx?.excludedFromAnalytics === true &&
      (structural.nature !== 'investment' || tx?.isInvestment === true) &&
      (structural.nature !== 'loan' || tx?.isLoan === true));
  }


  // Fingerprint determinístico da base que a prévia leu. A store inteira pode
  // ser sobrescrita entre a prévia e a aplicação (sync Pluggy automático a
  // cada poucos minutos, save de aba antiga), e a contagem pode coincidir
  // (28 = 28 com itens diferentes). Sem fingerprint, a confirmação digitada
  // aprovaria uma base que o usuário nunca viu. Hash FNV-1a 64-bit (dois
  // trilhos de 32) sobre forma canônica ordenada: mesma base => mesmo valor,
  // independente da ordem dos arrays.
  function fnv1a(str, seed) {
    let h = seed >>> 0;
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  }
  function canonicalTx(tx) {
    return [
      tx?.id || '', tx?.pluggyTransactionId || '', txDate(tx), txAmount(tx),
      String(tx?.description || tx?.descricao || ''), txCategory(tx),
      hasManualCategory(tx) ? 'manual' : '',
      String(tx?.categorySource || ''), String(tx?.ruleAppliedId || ''),
      tx?.deletedAt ? 'deleted' : '', tx?.isDemo ? 'demo' : '',
      String(tx?.accountId || tx?.contaId || ''), String(tx?.status || ''),
      String(tx?.merchantKey || ''), String(tx?.subcategory || ''),
      String(tx?.categoryGroup || ''), String(tx?.direction || ''),
      tx?.userEditedCat ? 'userEditedCat' : '',
      String(tx?.categoryConfidence ?? ''), tx?.needsIdentification ? 'needsId' : '',
      String(tx?.structuralNature || ''), String(tx?.structuralKind || ''),
      tx?.excludedFromAnalytics ? 'excluded' : '', tx?.isLoan ? 'loan' : '', tx?.isInvestment ? 'investment' : ''
    ].join('|');
  }
  function baseFingerprint(store) {
    const txs = (Array.isArray(store?.transactions) ? store.transactions : [])
      .map(canonicalTx).sort();
    const rules = (Array.isArray(store?.userRules) ? store.userRules : [])
      .map((r) => [r?.id || '', r?.pattern || '', r?.cat || r?.targetCategory || r?.category || '',
        r?.priority ?? '', r?.accountId || '', r?.minAmount ?? '', r?.maxAmount ?? '',
        r?.isRegex ? 'regex' : ''].join('|')).sort();
    const canonical = `tx:${txs.length}\n${txs.join('\n')}\nrules:${rules.length}\n${rules.join('\n')}`;
    return `bf-${fnv1a(canonical, 0x811c9dc5)}${fnv1a(canonical, 0x01000193)}`;
  }
  // Digest da CONSEQUÊNCIA aprovada: só os itens do balde aplicar, com
  // origem/destino/fonte/valor/data/descrição exatos. Sugestões em sombra
  // NÃO entram: não são aplicadas, e a fonte delas muda ao persistir o
  // cache (ai -> ai-cache), o que recusava execução com prévia idêntica.
  // Base inteira também não entra: sync enriquece metadados derivados
  // (merchantKey/subcategoria/confiança/status) fora do lote entre prévia
  // e confirmação. Item aprovado mudou/entrou/saiu => digest muda e a
  // confirmação antiga é recusada; mudança fora do lote não altera a
  // consequência que o usuário aprovou.
  function previewDigest(preview) {
    const line = (i) => [i.id || '', i.from || '', i.to || '', i.source || '',
      i.confidence ?? '', i.merchantKey || '', i.subcategory || '',
      i.categoryGroup || '', i.amount ?? '', i.date || '',
      i.description || '', i.accountId || ''].join('|');
    const canonical = `apply:${(preview?.apply?.items || []).map(line).sort().join('\n')}`;
    return `pd-${fnv1a(canonical, 0x811c9dc5)}${fnv1a(canonical, 0x01000193)}`;
  }
  function assertFreshPreview(store, options) {
    const expected = options?.baseFingerprint ? String(options.baseFingerprint) : '';
    if (!expected) return;
    const current = baseFingerprint(store);
    if (expected !== current) {
      const err = new Error(
        'A base mudou desde a prévia (sync ou outra aba salvou por cima). ' +
        'Nada foi aplicado. Reabra a prévia para ver os números atuais e confirme de novo.');
      err.code = 'PREVIEW_STALE';
      err.baseFingerprint = current;
      err.previewBaseFingerprint = expected;
      throw err;
    }
  }
  function activeTransactions(store) {
    return (Array.isArray(store?.transactions) ? store.transactions : [])
      .filter((t) => t && !t.isDemo && !isSoftDeleted(t));
  }
  function txAmount(tx) { return Number(tx?.amount ?? tx?.valor) || 0; }
  function txDate(tx) { return String(tx?.date || tx?.data || tx?.period || '').slice(0, 10); }
  function txCategory(tx) { return tx?.cat || tx?.categoria || tx?.categoriaId || tx?.category || ''; }

  // Categoria manual = decisão do usuário sobre a CATEGORIA. Não confundir com
  // transação criada manualmente: um lançamento Pluggy pode ter categoria
  // manual (os "177 manuais") e continua protegido e preservado.
  function hasManualCategory(tx) {
    if (!tx) return false;
    if (tx.userEditedCat === true) return true;
    const src = String(tx.categoryLayer || tx.categorySource || '').toLowerCase();
    return src === 'manual';
  }
  // Regra do usuário também é decisão dele: recategorização em massa não toca.
  function hasRuleCategory(tx) {
    if (!tx) return false;
    const src = String(tx.categoryLayer || tx.categorySource || '').toLowerCase();
    return src === 'rule' || Boolean(tx.ruleAppliedId);
  }

  function isPluggyProtected(tx) {
    if (!tx) return false;
    if (tx.pluggyTransactionId) return true;
    if (tx.openFinance === true) return true;
    const id = String(tx.id || '');
    if (id.startsWith('tx-of-')) return true;
    const hash = String(tx.hash || tx.dedupeKey || '');
    if (hash.startsWith('of-')) return true;
    return false;
  }

  function hasImportMarkers(tx) {
    if (!tx) return false;
    if (tx.imported === true) return true;
    const origin = fold(tx.origin || tx.origem || '');
    if (origin === 'OFX' || origin === 'CSV' || origin === 'IMPORTADO') return true;
    const op = fold(tx.operationType || '');
    if (op === 'OFX_IMPORT' || op === 'CSV_IMPORT') return true;
    if (/^imp-(ofx|csv)-/.test(String(tx.id || ''))) return true;
    if (tx.fitid || tx.ofxFitId) return true;
    return false;
  }

  function hasAiMarkers(tx) {
    if (!tx) return false;
    if (/^tx-ai-/.test(String(tx.id || ''))) return true;
    if (tx.aiGenerated === true) return true;
    const via = fold(tx.createdVia || tx.createdBy || tx.source || '');
    return via === 'AI' || via === 'IA' || via === 'COPILOTO' || via === 'COPILOT';
  }

  // Balde de origem da CRIAÇÃO do lançamento (não da categoria).
  function classifyOriginBucket(tx) {
    if (!tx) return BUCKETS.AMBIGUOUS;
    if (isPluggyProtected(tx)) return BUCKETS.PLUGGY;
    if (hasImportMarkers(tx)) return BUCKETS.OFX_CSV;
    if (hasAiMarkers(tx)) return BUCKETS.AI;
    const id = String(tx.id || '');
    if (/^tx-manual-/.test(id) && tx.openFinance !== true) return BUCKETS.MANUAL;
    return BUCKETS.AMBIGUOUS;
  }

  function isSpecificCategory(category) {
    if (!category) return false;
    if (GENERIC_CATEGORIES.has(category)) return false;
    if (fold(category) === 'IDENTIFICAR') return false;
    if (engine && Array.isArray(engine.VALID_CATEGORIES)) {
      return engine.VALID_CATEGORIES.some((c) => fold(c) === fold(category));
    }
    return true;
  }

  function summarizeGroup(items) {
    let signed = 0; let absolute = 0; let minDate = null; let maxDate = null;
    const accounts = new Map(); const descriptions = new Map();
    for (const tx of items) {
      const amt = txAmount(tx);
      signed = round2(signed + amt);
      absolute = round2(absolute + Math.abs(amt));
      const d = txDate(tx);
      if (d) {
        if (!minDate || d < minDate) minDate = d;
        if (!maxDate || d > maxDate) maxDate = d;
      }
      const acc = String(tx.accountId || tx.contaId || '(sem conta)');
      accounts.set(acc, (accounts.get(acc) || 0) + 1);
      const desc = String(tx.description || tx.descricao || '(sem descrição)').trim();
      const agg = descriptions.get(desc) || { description: desc, count: 0, absoluteTotal: 0 };
      agg.count += 1;
      agg.absoluteTotal = round2(agg.absoluteTotal + Math.abs(amt));
      descriptions.set(desc, agg);
    }
    return {
      count: items.length,
      signedTotal: signed,
      absoluteTotal: absolute,
      period: { from: minDate, to: maxDate },
      accounts: [...accounts.entries()].map(([accountId, count]) => ({ accountId, count }))
        .sort((a, b) => b.count - a.count || String(a.accountId).localeCompare(String(b.accountId))),
      topDescriptions: [...descriptions.values()]
        .sort((a, b) => b.count - a.count || b.absoluteTotal - a.absoluteTotal ||
          a.description.localeCompare(b.description)).slice(0, 10)
    };
  }

  // Escopo explícito e idêntico nas duas prévias: o total analisado inclui
  // pendentes/futuros (parcelas) e exclui soft-deletados e demonstração.
  // Sem isso, o total não bate com "efetivados" das outras telas.
  function previewScope(store, txs, now) {
    const all = Array.isArray(store?.transactions) ? store.transactions : [];
    const today = String(now || new Date().toISOString()).slice(0, 10);
    const byStatus = {};
    let futureDated = 0;
    for (const tx of txs) {
      const status = String(tx?.status || '(sem status)');
      byStatus[status] = (byStatus[status] || 0) + 1;
      if (txDate(tx) > today) futureDated += 1;
    }
    return {
      totalInStore: all.length,
      analyzed: txs.length,
      softDeletedExcluded: all.filter(isSoftDeleted).length,
      demoExcluded: all.filter((t) => t && t.isDemo && !isSoftDeleted(t)).length,
      byStatus,
      futureDated,
      includesPendingAndFuture: true,
      label: `Escopo: ${txs.length} lançamento(s) analisado(s) de ${all.length} na base, ` +
        'incluindo pendentes e parcelas futuras; excluídos apenas soft-deletados e demonstração. ' +
        'O mesmo escopo vale para recategorização e limpeza.'
    };
  }

  // ---------- Prévia de recategorização (pura, recontada) ----------
  function buildRecategorizationPreview(store, options = {}) {
    if (!engine) throw new Error('Motor de categorização indisponível.');
    const txs = activeTransactions(store);
    const rules = Array.isArray(store?.userRules) ? store.userRules : [];
    // Histórico = só decisões manuais de categoria (evidência do usuário).
    const history = txs.filter(hasManualCategory);

    // Gate pessoa OR: merchantKey|direção com qualquer tx pessoa/mista
    // perde a sugestão de IA para o grupo inteiro (defesa em profundidade;
    // o resíduo já exclui, mas cache/sugestão externa não pode vazar).
    const personGroups = new Set();
    for (const tx of txs) {
      const n = engine.normalizeDescription ? engine.normalizeDescription(tx.description || tx.descricao || '') : null;
      const mk = tx.merchantKey || n?.merchantKey;
      if (!mk) continue;
      const dir = tx.direction === 'outflow' ? 'outflow'
        : (tx.direction === 'inflow' || tx.direction === 'bill_payment') ? 'inflow'
        : (txAmount(tx) >= 0 ? 'inflow' : 'outflow');
      const desc = String(tx.description || tx.descricao || '');
      const personLike = Boolean(n?.isPersonLike) ||
        (/^(PIX|TED|DOC)\s+(ENVIADO|RECEBIDO|AGENDADO)?\s*/i.test(desc) && !n?.hasBusinessSignal);
      if (personLike) { personGroups.add(`${mk}|${dir}`); personGroups.add(mk); }
    }
    const preservedManual = [];
    const preservedRule = [];
    const questions = [];
    const unchanged = [];
    const applyChanges = [];
    const suggestions = [];
    const structuralQueue = [];

    for (const tx of txs) {
      if (hasManualCategory(tx)) { preservedManual.push(tx); continue; }
      if (hasRuleCategory(tx)) { preservedRule.push(tx); continue; }
      const from = txCategory(tx) || 'Outros';
      const aiMap = options.aiSuggestionsByMerchantKey;
      const merchantKey = tx.merchantKey ||
        (engine.normalizeDescription ? engine.normalizeDescription(tx.description || tx.descricao || '').merchantKey : null);
      const txDirection = tx.direction === 'outflow' ? 'outflow'
        : (tx.direction === 'inflow' || tx.direction === 'bill_payment') ? 'inflow'
        : (['credit', 'CREDIT', 'credit_card'].includes(tx.accountType)
          ? (txAmount(tx) >= 0 ? 'outflow' : 'inflow')
          : (txAmount(tx) >= 0 ? 'inflow' : 'outflow'));
      const aiGet = (k) => (aiMap ? (aiMap.get ? aiMap.get(k) : aiMap[k]) : null);
      const aiRaw = merchantKey && !personGroups.has(`${merchantKey}|${txDirection}`) && !personGroups.has(merchantKey)
        ? (aiGet(`${merchantKey}|${txDirection}`) || aiGet(merchantKey))
        : null;
      const aiSuggestion = aiRaw ? { ...aiRaw, category: aiRaw.subcategory || aiRaw.category } : null;
      const classified = engine.classifyTransaction(tx, { rules, history, aiSuggestion });
      const target = classified.category;
      // Trava estrutural antes de qualquer balde comum: sinal de
      // empréstimo liberado/resgate/aplicação (ou IA tentando categoria
      // estrutural comum) nunca vira aplicar/sugestão/pergunta genérica.
      const signalStructural = structuralNatureOf(tx, txDirection);
      const aiStructuralTarget = aiSuggestion && AI_STRUCTURAL_TARGETS.has(target)
        ? { nature: target === 'Empréstimo / Financiamento' ? 'loan' : 'investment',
            kind: 'ai_structural_suggestion',
            label: 'Sugestão de IA em categoria estrutural (revisar natureza)',
            proposedCategory: target === 'Rendimento Financeiro' ? 'Investimento / Aplicação' : target,
            proposedCategoryGroup: 'Financeiro',
            proposedFlags: { structuralNature: target === 'Empréstimo / Financiamento' ? 'loan' : 'investment',
              structuralKind: 'ai_structural_suggestion', excludedFromAnalytics: true,
              isInvestment: target !== 'Empréstimo / Financiamento',
              isLoan: target === 'Empréstimo / Financiamento' },
            gate: 'structural_queue_preview_only', requiresPreview: true,
            reason: 'IA não classifica natureza patrimonial em categoria comum.' }
        : null;
      const structural = signalStructural || aiStructuralTarget;
      if (structural) {
        if (alreadyStructural(tx, structural)) { unchanged.push(tx); continue; }
        structuralQueue.push({
          id: tx.id || null,
          description: tx.description || tx.descricao || '',
          displayName: classified.estabelecimento_normalizado || null,
          from, fromIsGeneric: GENERIC_CATEGORIES.has(from) || fold(from) === 'IDENTIFICAR',
          to: structural.proposedCategory,
          confidence: classified.confidence ?? null,
          source: aiStructuralTarget && !signalStructural ? classified.source : 'structural_signal',
          justification: structural.reason,
          merchantKey: merchantKey || classified.merchantKey || null,
          categoryGroup: structural.proposedCategoryGroup,
          subcategory: structural.proposedCategory,
          amount: txAmount(tx), date: txDate(tx),
          accountId: tx.accountId || tx.contaId || null,
          direction: txDirection,
          structuralNature: structural.nature, structuralKind: structural.kind,
          structuralLabel: structural.label, proposedFlags: structural.proposedFlags,
          gate: 'structural_queue_preview_only', requiresPreview: true
        });
        continue;
      }
      if (!target || classified.action === 'perguntar_usuario' ||
          classified.confidence < SUGGEST_THRESHOLD || !isSpecificCategory(target) ||
          STRUCTURAL_TARGETS.has(target)) {
        // Categoria específica atual sem evidência de troca = inalterado,
        // não pergunta. Pergunta só para genérico/identificar.
        if (isSpecificCategory(from)) unchanged.push(tx); else questions.push(tx);
        continue;
      }
      if (fold(target) === fold(from)) { unchanged.push(tx); continue; }
      const item = {
        id: tx.id || null,
        description: tx.description || tx.descricao || '',
        displayName: classified.estabelecimento_normalizado || null,
        from,
        fromIsGeneric: GENERIC_CATEGORIES.has(from) || fold(from) === 'IDENTIFICAR',
        to: target,
        confidence: classified.confidence,
        source: classified.source,
        justification: classified.justification,
        ruleId: classified.ruleId || null,
        merchantKey: classified.merchantKey || null,
        categoryGroup: classified.categoryGroup || null,
        subcategory: classified.subcategory || target,
        amount: txAmount(tx),
        date: txDate(tx),
        accountId: tx.accountId || tx.contaId || null
      };
      item.gate = APPLY_SOURCES.has(classified.source) ? 'validated_source'
        : SHADOW_SOURCES.has(classified.source) ? 'shadow_suggestion_only'
        : 'unvalidated_source_suggestion_only';
      if (APPLY_SOURCES.has(classified.source) && classified.confidence >= APPLY_THRESHOLD) {
        applyChanges.push(item);
      } else suggestions.push(item);
    }

    const aggregate = (items) => {
      const map = new Map();
      for (const item of items) {
        const key = `${item.from} → ${item.to}`;
        const agg = map.get(key) || {
          from: item.from, to: item.to, count: 0, signedTotal: 0, absoluteTotal: 0,
          minConfidence: 1, maxConfidence: 0, sources: {}, items: []
        };
        agg.count += 1;
        agg.signedTotal = round2(agg.signedTotal + item.amount);
        agg.absoluteTotal = round2(agg.absoluteTotal + Math.abs(item.amount));
        agg.minConfidence = Math.min(agg.minConfidence, item.confidence);
        agg.maxConfidence = Math.max(agg.maxConfidence, item.confidence);
        agg.sources[item.source] = (agg.sources[item.source] || 0) + 1;
        // Auditável: cada grupo carrega os itens individuais que o compõem,
        // com o destino exato que será gravado (item.to).
        agg.items.push({
          id: item.id, description: item.description, date: item.date,
          amount: item.amount, from: item.from, to: item.to,
          confidence: item.confidence, source: item.source,
          justification: item.justification
        });
        map.set(key, agg);
      }
      for (const agg of map.values()) {
        agg.items.sort((a, b) => String(a.date).localeCompare(String(b.date)) ||
          String(a.id).localeCompare(String(b.id)));
      }
      return [...map.values()].sort((a, b) => b.count - a.count ||
        b.absoluteTotal - a.absoluteTotal || a.from.localeCompare(b.from) ||
        a.to.localeCompare(b.to));
    };

    const total = (items) => ({
      count: items.length,
      signedTotal: round2(items.reduce((s, i) => s + (i.amount ?? txAmount(i)), 0)),
      absoluteTotal: round2(items.reduce((s, i) => s + Math.abs(i.amount ?? txAmount(i)), 0))
    });

    const byDateId = (a, b) => String(a.date).localeCompare(String(b.date)) ||
      String(a.id).localeCompare(String(b.id));
    applyChanges.sort(byDateId);
    suggestions.sort(byDateId);
    structuralQueue.sort(byDateId);
    const previewObj = {
      kind: 'recategorization_preview',
      baseFingerprint: baseFingerprint(store),
      executed: false,
      requiresConfirmation: true,
      generatedAt: options.now || new Date().toISOString(),
      thresholds: { apply: APPLY_THRESHOLD, suggest: SUGGEST_THRESHOLD },
      scope: previewScope(store, txs, options.now),
      totalAnalyzed: txs.length,
      softDeletedExcluded: (Array.isArray(store?.transactions) ? store.transactions : [])
        .filter(isSoftDeleted).length,
      preservedManualCategory: total(preservedManual),
      preservedRuleCategory: total(preservedRule),
      identificationQuestions: total(questions),
      unchanged: total(unchanged),
      apply: { ...total(applyChanges), byFromTo: aggregate(applyChanges), items: applyChanges },
      suggestions: { ...total(suggestions), byFromTo: aggregate(suggestions), items: suggestions },
      structuralQueue: {
        ...total(structuralQueue), items: structuralQueue,
        byNature: {
          loan: total(structuralQueue.filter((i) => i.structuralNature === 'loan')),
          investment: total(structuralQueue.filter((i) => i.structuralNature === 'investment'))
        },
        note: 'Empréstimo liberado/resgate/aplicação: natureza patrimonial, fora de Receitas/Financeiro comum. Nada muda sem prévia estrutural e confirmação digitada.'
      },
      gates: {
        applySources: [...APPLY_SOURCES],
        shadowSources: [...SHADOW_SOURCES],
        structuralTargetsBlocked: [...STRUCTURAL_TARGETS],
        aiStructuralTargetsBlocked: [...AI_STRUCTURAL_TARGETS],
        structuralQueue: 'preview_only_never_ai_common_category',
        aiMode: 'shadow_suggestion_only',
        keywordSolo: 'suggestion_only'
      },
      reconciliation: (() => {
        const parts = [preservedManual, preservedRule, questions, unchanged, applyChanges, suggestions, structuralQueue];
        const count = parts.reduce((n, a) => n + a.length, 0);
        const signed = round2(parts.flat().reduce((sum, i) => sum + (i.amount ?? txAmount(i)), 0));
        const analyzedSigned = round2(txs.reduce((sum, t) => sum + txAmount(t), 0));
        return {
          analyzed: txs.length, partsCount: count, countMatches: count === txs.length,
          analyzedSignedTotal: analyzedSigned, partsSignedTotal: signed,
          signedMatchesToCent: signed === analyzedSigned
        };
      })(),
      confirmationText: `APLICAR ${applyChanges.length}`,
      note: 'Prévia recontada no servidor a partir da store real. Nada foi alterado. ' +
        'Categoria manual é preservada; só categorias específicas entram; ' +
        'sugestões (0,55–0,85) só aplicam se você selecionar explicitamente.'
    };
    previewObj.previewDigest = previewDigest(previewObj);
    return previewObj;
  }

  // ---------- Prévia de exclusão por balde (pura) ----------
  function buildDeletionPreview(store, options = {}) {
    const txs = activeTransactions(store);
    const byBucket = new Map(Object.values(BUCKETS).map((b) => [b, []]));
    for (const tx of txs) byBucket.get(classifyOriginBucket(tx)).push(tx);
    const accountName = new Map((Array.isArray(store?.accounts) ? store.accounts : [])
      .map((a) => [String(a.id), a.name || a.nome || a.bank || String(a.id)]));
    const buckets = {};
    for (const [bucket, items] of byBucket.entries()) {
      const summary = summarizeGroup(items);
      summary.accounts = summary.accounts.map((a) => ({
        ...a, accountName: accountName.get(a.accountId) || a.accountId
      }));
      buckets[bucket] = {
        bucket,
        label: BUCKET_LABELS[bucket],
        deletable: DELETABLE_BUCKETS.includes(bucket),
        requiresExplicitSelection: bucket !== BUCKETS.MANUAL,
        ...summary
      };
    }
    return {
      kind: 'deletion_preview',
      baseFingerprint: baseFingerprint(store),
      executed: false,
      requiresConfirmation: true,
      generatedAt: options.now || new Date().toISOString(),
      scope: previewScope(store, txs, options.now),
      totalAnalyzed: txs.length,
      alreadySoftDeleted: (Array.isArray(store?.transactions) ? store.transactions : [])
        .filter(isSoftDeleted).length,
      buckets,
      defaultSelection: [BUCKETS.MANUAL],
      note: 'Prévia por balde de origem. Nada foi apagado. Pluggy/Open Finance é ' +
        'protegido e nunca entra. OFX/CSV, IA e ambíguos/legados só com seleção ' +
        'explícita após esta prévia numerada. Exclusão é soft-delete restaurável.'
    };
  }

  // ---------- Snapshot / undo ----------
  const RECAT_FIELDS = ['cat', 'categorySource', 'categoryLayer', 'categoryConfidence',
    'categoryJustification', 'userEditedCat', 'needsIdentification', 'ruleAppliedId',
    'merchantKey', 'merchantDisplayName', 'categoryGroup', 'subcategory', 'isTransfer', 'isInvestment',
    'excludedFromAnalytics', 'structuralNature', 'structuralKind', 'isLoan', 'updatedAt'];

  function clone(value) { return value === undefined ? undefined : JSON.parse(JSON.stringify(value)); }

  function snapshotFields(tx, fields) {
    const present = {}; const absent = [];
    for (const f of fields) {
      if (Object.prototype.hasOwnProperty.call(tx, f)) present[f] = clone(tx[f]);
      else absent.push(f);
    }
    return { present, absent };
  }

  function makeBatchId(type, now) {
    const stamp = String(now || new Date().toISOString()).replace(/[^0-9]/g, '').slice(0, 14);
    const rand = Math.random().toString(36).slice(2, 8);
    return `batch-${type}-${stamp}-${rand}`;
  }

  function ensureSnapshots(store) {
    if (!Array.isArray(store.operationSnapshots)) store.operationSnapshots = [];
    return store.operationSnapshots;
  }

  function recordSnapshot(store, snapshot) {
    ensureSnapshots(store).push(snapshot);
    return snapshot;
  }

  function listBatches(store) {
    return (Array.isArray(store?.operationSnapshots) ? store.operationSnapshots : [])
      .map((s) => ({
        batchId: s.batchId, type: s.type, createdAt: s.createdAt, userId: s.userId || null,
        itemCount: Array.isArray(s.items) ? s.items.length : 0,
        summary: s.summary || null,
        restoredAt: s.restoredAt || null, restoredBy: s.restoredBy || null
      }))
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) ||
        String(a.batchId).localeCompare(String(b.batchId)));
  }

  // ---------- Aplicar recategorização (só específicas) ----------
  // Recomputa a prévia no servidor; cliente só pode acrescentar sugestões
  // explicitamente selecionadas por ID. Confirmação amarrada ao número.
  function findAppliedBatch(store, options) {
    const snaps = Array.isArray(store?.operationSnapshots) ? store.operationSnapshots : [];
    return snaps.find((sn) => sn.type === 'recategorization' && (
      (options.idempotencyKey && sn.summary?.idempotencyKey === String(options.idempotencyKey)) ||
      (options.previewDigest && sn.summary?.previewDigest === String(options.previewDigest)) ||
      (options.batchId && sn.batchId === String(options.batchId))
    )) || null;
  }
  function applyRecategorization(store, options = {}) {
    // Idempotência: retry da MESMA prévia (digest/chave/lote) devolve o
    // lote já aplicado, sem snapshot novo e sem reaplicar — mesmo com a
    // base já mudada pelo próprio apply.
    const already = findAppliedBatch(store, options);
    if (already) {
      if (options.previewDigest && already.summary?.previewDigest &&
          String(options.previewDigest) !== already.summary.previewDigest) {
        const err = new Error('Chave de idempotência já usada com outra prévia. Nada foi aplicado.');
        err.code = 'IDEMPOTENCY_CONFLICT'; throw err;
      }
      return {
        appliedCount: already.summary?.appliedCount ?? (already.items || []).length,
        batchId: already.batchId, idempotent: true,
        snapshot: { batchId: already.batchId, itemCount: (already.items || []).length },
        preview: null, message: 'Prévia já aplicada; nada foi reaplicado.'
      };
    }
    const now = options.now || new Date().toISOString();
    const preview = buildRecategorizationPreview(store, { ...options, now });
    const suggestionIds = new Set((options.suggestionIds || []).map(String));
    if (options.previewDigest) {
      // Digest presente: a consequência aprovada é revalidada item a item
      // na base fresca. Idêntica => executa mesmo se metadado fora do lote
      // mudou; diferente => recusa. Sugestão selecionada não está no
      // digest, então seleção explícita continua exigindo base idêntica.
      if (String(options.previewDigest) !== preview.previewDigest) {
        const err = new Error('A prévia mudou desde a aprovação (digest diferente). Nada foi aplicado. Reabra a prévia e confirme de novo.');
        err.code = 'PREVIEW_STALE'; err.previewDigest = preview.previewDigest; err.preview = preview;
        throw err;
      }
      if (suggestionIds.size) assertFreshPreview(store, options);
    } else {
      // Legado sem digest: fingerprint da base inteira continua obrigatório.
      assertFreshPreview(store, options);
    }
    const selectedSuggestions = preview.suggestions.items.filter((i) => suggestionIds.has(String(i.id)));
    const toApply = [...preview.apply.items, ...selectedSuggestions];

    const expected = `APLICAR ${toApply.length}`;
    if (options.confirmationText !== expected) {
      const err = new Error(
        `Confirmação não confere com a prévia recontada. Esperado digitar exatamente: "${expected}" ` +
        `(${preview.apply.count} específicas ≥0,85 + ${selectedSuggestions.length} sugestões selecionadas). ` +
        'Reabra a prévia e confirme com o número atual.');
      err.code = 'CONFIRMATION_MISMATCH';
      err.expectedConfirmation = expected;
      err.preview = preview;
      throw err;
    }
    if (toApply.length === 0) {
      return { appliedCount: 0, batchId: null, preview, message: 'Nada a aplicar.' };
    }

    const byId = new Map((store.transactions || []).map((t) => [String(t.id), t]));
    const batchId = options.batchId || makeBatchId('recat', now);
    const items = [];
    // Snapshot ANTES de qualquer mutação.
    for (const change of toApply) {
      const tx = byId.get(String(change.id));
      if (!tx || isSoftDeleted(tx) || hasManualCategory(tx) || hasRuleCategory(tx)) continue;
      if (!isSpecificCategory(change.to)) continue;
      items.push({ id: tx.id, before: snapshotFields(tx, RECAT_FIELDS), change: clone(change) });
    }
    const snapshot = recordSnapshot(store, {
      batchId, type: 'recategorization', createdAt: now,
      userId: options.userId || null,
      summary: {
        baseFingerprint: preview.baseFingerprint,
        previewDigest: preview.previewDigest,
        idempotencyKey: options.idempotencyKey ? String(options.idempotencyKey) : null,
        confirmationText: expected,
        appliedCount: items.length,
        applyCount: preview.apply.count,
        suggestionCount: selectedSuggestions.length,
        byFromTo: preview.apply.byFromTo
      },
      items, restoredAt: null, restoredBy: null
    });

    let applied = 0;
    for (const item of items) {
      const tx = byId.get(String(item.id));
      const change = item.change;
      const source = change.source && change.source !== 'manual' ? change.source : 'keyword';
      tx.cat = change.to;
      tx.categorySource = source;
      tx.categoryLayer = source;
      tx.categoryConfidence = change.confidence;
      tx.categoryJustification = change.justification || 'Recategorização em massa segura (categoria específica).';
      tx.userEditedCat = false;
      tx.needsIdentification = false;
      tx.ruleAppliedId = change.ruleId || null;
      if (change.merchantKey) tx.merchantKey = change.merchantKey;
      if (change.categoryGroup) tx.categoryGroup = change.categoryGroup;
      if (change.subcategory) tx.subcategory = change.subcategory;
      if (change.displayName) tx.merchantDisplayName = change.displayName;
      // Invariante P0: recategorização em massa muda só categoria/proveniência.
      // isTransfer/isInvestment/excludedFromAnalytics são natureza estrutural
      // do extrato e nunca são derivados da nova categoria aqui.
      tx.updatedAt = now;
      applied += 1;
    }
    // Imagem POSTERIOR por item: o undo só restaura campo que ninguém
    // tocou depois do apply (edição posterior nunca é sobrescrita).
    for (const item of items) {
      const tx = byId.get(String(item.id));
      if (tx) item.after = snapshotFields(tx, RECAT_FIELDS);
    }
    return { appliedCount: applied, batchId, idempotent: false, previewDigest: preview.previewDigest, snapshot: { batchId, itemCount: items.length }, preview };
  }


  // ---------- Aplicar natureza estrutural (só após prévia) ----------
  // Único caminho que grava natureza empréstimo/investimento em dado
  // existente: recomputa a prévia, exige base idêntica (fingerprint) e
  // confirmação digitada com o número exato, grava snapshot antes e o lote
  // inteiro é restaurável. Sem isso, fila estrutural é só leitura.
  function structuralDigest(preview, transactionIds) {
    const line = (i) => [i.id || '', i.from || '', i.to || '',
      i.structuralNature || '', i.structuralKind || '', i.amount ?? '',
      i.date || '', i.description || '', i.accountId || ''].join('|');
    const idFilter = Array.isArray(transactionIds) && transactionIds.length
      ? new Set(transactionIds.map(String)) : null;
    const items = (preview?.structuralQueue?.items || [])
      .filter((i) => !idFilter || idFilter.has(String(i.id)));
    // Digest da consequência SELECIONADA: excluir poupança da seleção não
    // pode ser invalidado por mudança nela, e incluir item novo sem
    // aprovar muda o digest. Sem seleção, mantém o digest da fila inteira.
    const canonical = `structural:${items.map(line).sort().join('\n')}`;
    return `sd-${fnv1a(canonical, 0x811c9dc5)}${fnv1a(canonical, 0x01000193)}`;
  }
  function structuralSelection(preview, transactionIds) {
    const all = preview?.structuralQueue?.items || [];
    const requested = Array.isArray(transactionIds) ? transactionIds.map(String) : [];
    const uniqueRequested = [...new Set(requested)];
    const idFilter = uniqueRequested.length ? new Set(uniqueRequested) : null;
    const selected = all.filter((i) => !idFilter || idFilter.has(String(i.id)));
    const excluded = all.filter((i) => idFilter && !idFilter.has(String(i.id)));
    const found = new Set(selected.map((i) => String(i.id)));
    const missingIds = uniqueRequested.filter((id) => !found.has(id));
    const totalOf = (items) => ({
      count: items.length,
      signedTotal: round2(items.reduce((sum, i) => sum + (Number(i.amount) || 0), 0)),
      absoluteTotal: round2(items.reduce((sum, i) => sum + Math.abs(Number(i.amount) || 0), 0))
    });
    return {
      selected, excluded, missingIds,
      duplicateIds: requested.filter((id, idx) => requested.indexOf(id) !== idx),
      selectedTotal: totalOf(selected), excludedTotal: totalOf(excluded),
      byNature: {
        loan: totalOf(selected.filter((i) => i.structuralNature === 'loan')),
        investment: totalOf(selected.filter((i) => i.structuralNature === 'investment'))
      },
      structuralDigest: structuralDigest(preview, uniqueRequested.length ? uniqueRequested : undefined)
    };
  }
  function applyStructuralNature(store, options = {}) {
    const requestedIds = Array.isArray(options.transactionIds)
      ? options.transactionIds.map(String) : [];
    const uniqueRequestedIds = [...new Set(requestedIds)];
    const already = (Array.isArray(store?.operationSnapshots) ? store.operationSnapshots : [])
      .find((sn) => sn.type === 'structural_nature' && (
        (options.idempotencyKey && sn.summary?.idempotencyKey === String(options.idempotencyKey)) ||
        (options.structuralDigest && sn.summary?.structuralDigest === String(options.structuralDigest))));
    if (already) {
      if ((options.structuralDigest && already.summary?.structuralDigest &&
          String(options.structuralDigest) !== already.summary.structuralDigest) ||
          (uniqueRequestedIds.length && Array.isArray(already.summary?.transactionIds) &&
          JSON.stringify([...uniqueRequestedIds].sort()) !==
            JSON.stringify([...already.summary.transactionIds].map(String).sort()))) {
        const err = new Error('Chave de idempotência já usada com outra seleção estrutural. Nada foi aplicado.');
        err.code = 'IDEMPOTENCY_CONFLICT'; throw err;
      }
      return { appliedCount: already.summary?.appliedCount ?? (already.items || []).length,
        batchId: already.batchId, idempotent: true,
        structuralDigest: already.summary?.structuralDigest || null,
        selected: already.summary?.selected || null,
        excluded: already.summary?.excluded || null,
        snapshot: { batchId: already.batchId, itemCount: (already.items || []).length },
        message: 'Natureza estrutural já aplicada; nada foi reaplicado.' };
    }
    const now = options.now || new Date().toISOString();
    const preview = buildRecategorizationPreview(store, { ...options, now });
    const selection = structuralSelection(preview,
      uniqueRequestedIds.length ? uniqueRequestedIds : undefined);
    if (selection.missingIds.length) {
      const err = new Error('Seleção estrutural contém lançamento fora da fila atual. Nada foi aplicado. Reabra a prévia e selecione de novo.');
      err.code = 'PREVIEW_STALE'; err.missingIds = selection.missingIds;
      err.structuralDigest = selection.structuralDigest; err.preview = preview; throw err;
    }
    // Com digest, a consequência aprovada é só a seleção (ex.: Pix no
    // crédito + resgate, poupança fora): mudança fora dela não gera falso
    // stale; item selecionado mudou/entrou/saiu => digest muda e recusa.
    // Sem digest, legado continua exigindo fingerprint da base inteira.
    if (options.structuralDigest) {
      if (String(options.structuralDigest) !== selection.structuralDigest) {
        const err = new Error('A seleção estrutural mudou desde a prévia. Nada foi aplicado. Reabra a prévia e confirme de novo.');
        err.code = 'PREVIEW_STALE'; err.structuralDigest = selection.structuralDigest;
        err.preview = preview; throw err;
      }
    } else {
      assertFreshPreview(store, options);
    }
    const items0 = selection.selected;
    const expected = `APLICAR ESTRUTURAL ${items0.length}`;
    if (options.confirmationText !== expected) {
      const err = new Error(`Confirmação não confere com a prévia estrutural recontada. Esperado digitar exatamente: "${expected}". Nada foi aplicado.`);
      err.code = 'CONFIRMATION_MISMATCH'; err.expectedConfirmation = expected; err.preview = preview; throw err;
    }
    if (!items0.length) return { appliedCount: 0, batchId: null, preview,
      structuralDigest: selection.structuralDigest,
      selected: selection.selectedTotal, excluded: selection.excludedTotal,
      message: 'Nada estrutural a aplicar.' };
    const byId = new Map((store.transactions || []).map((t) => [String(t.id), t]));
    const batchId = options.batchId || makeBatchId('structural', now);
    const items = [];
    for (const change of items0) {
      const tx = byId.get(String(change.id));
      if (!tx || isSoftDeleted(tx) || hasManualCategory(tx) || hasRuleCategory(tx)) continue;
      items.push({ id: tx.id, before: snapshotFields(tx, RECAT_FIELDS), change: clone(change) });
    }
    if (items.length !== items0.length) {
      const err = new Error('Seleção estrutural mudou durante a validação. Nada foi aplicado. Reabra a prévia.');
      err.code = 'PREVIEW_STALE'; err.preview = preview; throw err;
    }
    recordSnapshot(store, {
      batchId, type: 'structural_nature', createdAt: now, userId: options.userId || null,
      summary: { baseFingerprint: preview.baseFingerprint,
        structuralDigest: selection.structuralDigest,
        transactionIds: items0.map((i) => String(i.id)),
        excludedTransactionIds: selection.excluded.map((i) => String(i.id)),
        selected: selection.selectedTotal, excluded: selection.excludedTotal,
        idempotencyKey: options.idempotencyKey ? String(options.idempotencyKey) : null,
        confirmationText: expected, appliedCount: items.length,
        byNature: selection.byNature },
      items, restoredAt: null, restoredBy: null
    });
    let applied = 0;
    for (const item of items) {
      const tx = byId.get(String(item.id)); const change = item.change;
      tx.cat = change.to;
      tx.categoryGroup = change.categoryGroup;
      tx.subcategory = change.subcategory;
      tx.categorySource = 'structural_preview';
      tx.categoryLayer = 'structural_preview';
      tx.categoryConfidence = 1;
      tx.categoryJustification = change.structuralLabel + '. Natureza aplicada após prévia e confirmação.';
      tx.userEditedCat = false;
      tx.needsIdentification = false;
      tx.structuralNature = change.structuralNature;
      tx.structuralKind = change.structuralKind;
      tx.excludedFromAnalytics = true;
      tx.isInvestment = change.structuralNature === 'investment';
      tx.isLoan = change.structuralNature === 'loan';
      tx.isTransfer = false;
      tx.updatedAt = now;
      applied += 1;
    }
    for (const item of items) {
      const tx = byId.get(String(item.id));
      if (tx) item.after = snapshotFields(tx, RECAT_FIELDS);
    }
    return { appliedCount: applied, batchId, idempotent: false,
      structuralDigest: selection.structuralDigest,
      selected: selection.selectedTotal, excluded: selection.excludedTotal,
      snapshot: { batchId, itemCount: items.length }, preview };
  }

  // ---------- Prévias de reconciliação (somente leitura) ----------
  // Poupança e DARF mudam natureza/sinal, não só categoria. Estas prévias
  // explicam pernas, impacto e proposta, mas NÃO têm caminho de aplicação:
  // aplicar exige decisão separada sobre a proposta exata.
  function accountLabel(store, accountId) {
    const acc = (Array.isArray(store?.accounts) ? store.accounts : [])
      .find((a) => String(a?.id) === String(accountId));
    return acc?.name || acc?.nome || acc?.bankLabel || acc?.bank || String(accountId || '(sem conta)');
  }
  function reconciliationItem(store, tx, extra = {}) {
    return {
      id: tx.id || null, date: txDate(tx),
      description: tx.description || tx.descricao || '',
      amount: txAmount(tx), absoluteAmount: Math.abs(txAmount(tx)),
      accountId: tx.accountId || tx.contaId || null,
      accountName: accountLabel(store, tx.accountId || tx.contaId),
      category: txCategory(tx) || 'Outros',
      isTransfer: tx.isTransfer === true, isInvestment: tx.isInvestment === true,
      excludedFromAnalytics: tx.excludedFromAnalytics === true,
      structuralNature: tx.structuralNature || null,
      structuralKind: tx.structuralKind || null,
      ...extra
    };
  }
  function buildSavingsReconciliationPreview(store, options = {}) {
    const actualAmount = options.actualAmount == null ? null : round2(options.actualAmount);
    const txs = activeTransactions(store);
    const applications = txs.filter((tx) => {
      const desc = foldText(tx.description || tx.descricao || '');
      return txAmount(tx) < 0 && /\bpoupanca\b/.test(desc) &&
        (/\b(aplicacao|aporte|transferencia|deposito)\b/.test(desc) ||
          tx.isInvestment === true || tx.structuralKind === 'investment_application');
    });
    const groups = new Map();
    for (const tx of applications) {
      const key = `${txDate(tx)}|${Math.abs(txAmount(tx)).toFixed(2)}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(tx);
    }
    const duplicateGroups = [...groups.values()]
      .filter((items) => new Set(items.map((t) => String(t.accountId || t.contaId || ''))).size > 1)
      .map((items) => {
        const sorted = [...items].sort((a, b) =>
          accountLabel(store, a.accountId || a.contaId)
            .localeCompare(accountLabel(store, b.accountId || b.contaId)) ||
          String(a.id).localeCompare(String(b.id)));
        const amount = Math.abs(txAmount(sorted[0]));
        const relatedInflows = txs.filter((tx) =>
          txDate(tx) === txDate(sorted[0]) &&
          Math.abs(Math.abs(txAmount(tx)) - amount) < 0.005 &&
          txAmount(tx) > 0 &&
          (tx.isTransfer === true || /\b(pix|transferencia|ted|doc)\b/.test(
            foldText(tx.description || tx.descricao || ''))));
        return {
          date: txDate(sorted[0]), amount,
          legs: sorted.map((tx) => reconciliationItem(store, tx, {
            role: 'application_leg',
            accountLooksSavings: /poupanca/i.test(foldText(accountLabel(store, tx.accountId || tx.contaId)))
          })),
          relatedInflows: relatedInflows.map((tx) => reconciliationItem(store, tx, {
            role: 'related_transfer_inflow'
          })),
          recordedApplicationTotal: round2(sorted.reduce((sum, t) => sum + Math.abs(txAmount(t)), 0)),
          economicApplicationAmount: amount,
          excessRecorded: round2(sorted.reduce((sum, t) => sum + Math.abs(txAmount(t)), 0) - amount)
        };
      })
      .sort((a, b) => a.date.localeCompare(b.date) || b.amount - a.amount);
    const recordedTotal = round2(duplicateGroups.reduce((s, g) => s + g.recordedApplicationTotal, 0));
    const economicTotal = round2(duplicateGroups.reduce((s, g) => s + g.economicApplicationAmount, 0));
    const matchesActual = actualAmount == null ? null : Math.abs(economicTotal - actualAmount) < 0.005;
    return {
      kind: 'savings_reconciliation_preview', executed: false, requiresConfirmation: true,
      baseFingerprint: baseFingerprint(store),
      actualAmount, recordedApplicationTotal: recordedTotal,
      economicApplicationTotal: economicTotal,
      excessRecorded: round2(recordedTotal - economicTotal), matchesActual,
      duplicateGroups,
      proposal: duplicateGroups.length ? {
        action: 'preview_only',
        keepOneApplicationLegPerAmount: true,
        reviewDuplicateOrSignInvertedSavingsLegs: true,
        reviewRelatedTransferInflows: true,
        impact: {
          investmentApplicationRecordedFrom: recordedTotal,
          investmentApplicationEconomicTo: economicTotal,
          enteredLeftRemainedImpactIfOnlyDuplicateInvestmentLegsExcluded: 0,
          note: 'Se as pernas duplicadas já estão como investimento/excluídas, corrigir a duplicidade não muda entrou/saiu/sobrou; muda patrimônio/aplicação registrada e saldo por conta. Corrigir sinal da perna da poupança exige proposta separada, porque altera saldo da conta.'
        }
      } : null,
      note: 'Prévia somente leitura: nenhuma perna foi alterada, excluída ou teve sinal invertido.'
    };
  }
  function buildDarfNaturePreview(store, options = {}) {
    const txs = activeTransactions(store).filter((tx) =>
      /\bdarf\b/.test(foldText(tx.description || tx.descricao || '')));
    const items = txs.map((tx) => {
      const amount = txAmount(tx);
      const expenseAmount = Math.abs(amount);
      return reconciliationItem(store, tx, {
        proposedCategory: 'IR / Imposto de Renda',
        proposedCategoryGroup: 'Impostos e Taxas',
        proposedFlags: { isTransfer: false, isInvestment: false, excludedFromAnalytics: false },
        currentTreatment: tx.isTransfer === true
          ? 'transferência (fora do saiu)' : 'despesa/categoria atual',
        proposedTreatment: 'imposto/despesa (entra no saiu)',
        period: txDate(tx).slice(0, 7),
        impact: tx.isTransfer === true
          ? { expenseDelta: expenseAmount, remainedDelta: -expenseAmount, enteredDelta: 0 }
          : { expenseDelta: 0, remainedDelta: 0, enteredDelta: 0 }
      });
    }).sort((a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id)));
    return {
      kind: 'darf_nature_preview', executed: false, requiresConfirmation: true,
      baseFingerprint: baseFingerprint(store), count: items.length,
      absoluteTotal: round2(items.reduce((s, i) => s + i.absoluteAmount, 0)),
      transferFlaggedCount: items.filter((i) => i.isTransfer).length,
      impact: {
        expenseDelta: round2(items.reduce((s, i) => s + i.impact.expenseDelta, 0)),
        remainedDelta: round2(items.reduce((s, i) => s + i.impact.remainedDelta, 0)),
        enteredDelta: 0
      },
      items,
      note: 'Prévia somente leitura: recategorizar sozinho não basta quando isTransfer=true; a natureza precisa mudar junto. Nada foi aplicado.'
    };
  }
  function buildStructuralReconciliationPreview(store, options = {}) {
    return {
      kind: 'structural_reconciliation_preview', executed: false,
      baseFingerprint: baseFingerprint(store),
      savings: buildSavingsReconciliationPreview(store, options),
      darf: buildDarfNaturePreview(store, options),
      note: 'Prévias de reconciliação sem aplicação. Poupança e DARF exigem aprovação separada da proposta exata.'
    };
  }

  // ---------- Soft-delete por balde (Pluggy nunca) ----------
  function softDeleteByBuckets(store, options = {}) {
    assertFreshPreview(store, options);
    const now = options.now || new Date().toISOString();
    const requested = Array.isArray(options.buckets) && options.buckets.length
      ? options.buckets : [BUCKETS.MANUAL];
    for (const b of requested) {
      if (b === BUCKETS.PLUGGY || !DELETABLE_BUCKETS.includes(b)) {
        const err = new Error(`Balde "${b}" não pode ser apagado. Pluggy/Open Finance é protegido; ` +
          `baldes apagáveis: ${DELETABLE_BUCKETS.join(', ')}.`);
        err.code = 'BUCKET_NOT_DELETABLE';
        throw err;
      }
    }
    const bucketSet = new Set(requested);
    const idFilter = Array.isArray(options.transactionIds) && options.transactionIds.length
      ? new Set(options.transactionIds.map(String)) : null;

    const targets = [];
    let refusedProtected = 0;
    let refusedOutOfBucket = 0;
    for (const tx of activeTransactions(store)) {
      const bucket = classifyOriginBucket(tx);
      const idMatch = !idFilter || idFilter.has(String(tx.id)) ||
        (tx.pluggyTransactionId && idFilter.has(String(tx.pluggyTransactionId))) ||
        (tx.hash && idFilter.has(String(tx.hash)));
      if (!idMatch) continue;
      if (bucket === BUCKETS.PLUGGY || isPluggyProtected(tx)) {
        if (idFilter) refusedProtected += 1;
        continue;
      }
      if (!bucketSet.has(bucket)) {
        if (idFilter) refusedOutOfBucket += 1;
        continue;
      }
      targets.push({ tx, bucket });
    }

    const expected = `APAGAR ${targets.length}`;
    if (options.confirmationText !== expected) {
      const err = new Error(
        `Confirmação não confere com a prévia recontada. Esperado digitar exatamente: "${expected}" ` +
        `para os baldes [${requested.join(', ')}]. Reabra a prévia numerada e confirme.`);
      err.code = 'CONFIRMATION_MISMATCH';
      err.expectedConfirmation = expected;
      err.preview = buildDeletionPreview(store, { now });
      throw err;
    }
    if (targets.length === 0) {
      return { deletedCount: 0, batchId: null, refusedProtected, refusedOutOfBucket, message: 'Nada a apagar.' };
    }

    const batchId = options.batchId || makeBatchId('delete', now);
    const items = targets.map(({ tx, bucket }) => ({ id: tx.id, bucket, before: clone(tx) }));
    recordSnapshot(store, {
      batchId, type: 'soft_delete', createdAt: now, userId: options.userId || null,
      summary: {
        baseFingerprint: baseFingerprint(store),
        deletedCount: items.length, buckets: requested,
        byBucket: requested.map((b) => ({
          bucket: b, count: items.filter((i) => i.bucket === b).length
        }))
      },
      items, restoredAt: null, restoredBy: null
    });

    for (const { tx } of targets) {
      tx.deletedAt = now;
      tx.deletedBy = options.userId || null;
      tx.deleteReason = options.reason || 'Limpeza segura de lançamentos criados manualmente (soft-delete restaurável)';
      tx.deleteBatchId = batchId;
      tx.updatedAt = now;
    }
    return { deletedCount: targets.length, batchId, refusedProtected, refusedOutOfBucket };
  }

  // ---------- Restaurar lote inteiro ----------
  // Undo seguro: idempotente (2ª chamada não reaplica) e nunca sobrescreve
  // edição posterior — campo tocado depois do apply é preservado e listado
  // como conflito, o restante restaura.
  function fieldValue(snap, f) {
    if (!snap) return { present: false, value: undefined };
    if (Object.prototype.hasOwnProperty.call(snap.present || {}, f)) return { present: true, value: snap.present[f] };
    return { present: false, value: undefined };
  }
  function sameValue(a, b) { return JSON.stringify(a ?? null) === JSON.stringify(b ?? null); }
  function restoreBatch(store, options = {}) {
    const now = options.now || new Date().toISOString();
    const batchId = String(options.batchId || '');
    const snapshot = (Array.isArray(store?.operationSnapshots) ? store.operationSnapshots : [])
      .find((sn) => sn.batchId === batchId);
    if (!snapshot) {
      const err = new Error(`Lote não encontrado: ${batchId || '(vazio)'}`);
      err.code = 'BATCH_NOT_FOUND';
      throw err;
    }
    if (options.confirmationText !== 'RESTAURAR') {
      const err = new Error('Para restaurar o lote inteiro, digite exatamente: "RESTAURAR".');
      err.code = 'CONFIRMATION_MISMATCH';
      err.expectedConfirmation = 'RESTAURAR';
      throw err;
    }
    if (snapshot.restoredAt) {
      return { batchId, type: snapshot.type, idempotent: true,
        restoredCount: snapshot.restoreResult?.restoredCount ?? 0,
        missingCount: snapshot.restoreResult?.missingCount ?? 0,
        skippedCount: snapshot.restoreResult?.skippedCount ?? 0,
        conflicts: snapshot.restoreResult?.conflicts || [],
        message: 'Lote já restaurado; nada foi reaplicado.' };
    }
    const byId = new Map((store.transactions || []).map((t, i) => [String(t.id), i]));
    let restored = 0; let missing = 0; const conflicts = [];
    for (const item of snapshot.items || []) {
      const idx = byId.get(String(item.id));
      if (idx === undefined) { missing += 1; continue; }
      const tx = store.transactions[idx];
      if (snapshot.type === 'soft_delete') {
        if (tx.deleteBatchId !== batchId || !tx.deletedAt) {
          conflicts.push({ id: item.id, reason: 'editado_ou_restaurado_depois' }); continue;
        }
        const expectedDeleted = { ...clone(item.before), deletedAt: snapshot.createdAt,
          deletedBy: snapshot.userId || null, deleteBatchId: batchId, updatedAt: snapshot.createdAt };
        const restoredTx = clone(item.before);
        for (const [f, v] of Object.entries(tx)) {
          if (['deletedAt', 'deletedBy', 'deleteReason', 'deleteBatchId'].includes(f)) continue;
          if (!sameValue(v, expectedDeleted[f])) restoredTx[f] = clone(v); // edição posterior preservada
        }
        store.transactions[idx] = restoredTx;
        restored += 1;
      } else {
        const fields = [...new Set([...Object.keys(item.before.present || {}), ...(item.before.absent || [])])];
        let touched = false; let keptLaterEdit = false;
        for (const f of fields) {
          const after = item.after ? fieldValue(item.after, f) : null;
          const currentPresent = Object.prototype.hasOwnProperty.call(tx, f);
          // Legado sem imagem posterior: só restaura se a categoria atual
          // ainda é a que o lote gravou; senão, edição posterior vence.
          const untouched = after
            ? (currentPresent === after.present && sameValue(tx[f], after.value))
            : (f !== 'cat' || !item.change?.to || fold(tx.cat) === fold(item.change.to));
          if (!untouched) { keptLaterEdit = true; continue; }
          const before = fieldValue(item.before, f);
          if (before.present) tx[f] = clone(before.value); else delete tx[f];
          touched = true;
        }
        if (keptLaterEdit) conflicts.push({ id: item.id, reason: 'edicao_posterior_preservada' });
        if (touched) restored += 1;
      }
    }
    snapshot.restoredAt = now;
    snapshot.restoredBy = options.userId || null;
    snapshot.restoreResult = { restoredCount: restored, missingCount: missing,
      skippedCount: conflicts.length, conflicts };
    return { batchId, type: snapshot.type, idempotent: false,
      restoredCount: restored, missingCount: missing,
      skippedCount: conflicts.length, conflicts };
  }

  const api = {
    BUCKETS, DELETABLE_BUCKETS, BUCKET_LABELS, GENERIC_CATEGORIES,
    APPLY_THRESHOLD, SUGGEST_THRESHOLD, APPLY_SOURCES, SHADOW_SOURCES, STRUCTURAL_TARGETS,
    isSoftDeleted, activeTransactions, hasManualCategory, isPluggyProtected,
    classifyOriginBucket, isSpecificCategory, previewScope, baseFingerprint, previewDigest,
    buildRecategorizationPreview, buildDeletionPreview,
    applyRecategorization, applyStructuralNature, structuralDigest, structuralSelection,
    buildSavingsReconciliationPreview, buildDarfNaturePreview,
    buildStructuralReconciliationPreview,
    structuralNatureOf, AI_STRUCTURAL_TARGETS,
    softDeleteByBuckets, restoreBatch, listBatches
  };
  global.FiFlowSafeOperations = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
