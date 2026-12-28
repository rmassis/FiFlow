// assets/js/fiflow-selectors.js — Camada única de modelo normalizado e seletores (Fase 1)
// Compatível com Browser (window.FiFlowSelectors) e Node.js (module.exports) para testes unitários.

(function (global) {
  'use strict';

  function round2(val) {
    return Math.round((Number(val) || 0) * 100) / 100;
  }

  // Contagem sempre com separador de milhar pt-BR (1.712, não 1712).
  function formatCountBR(val) {
    return (Number(val) || 0).toLocaleString('pt-BR');
  }

  // Rótulo único da base de lançamentos: efetivados x total x previstos.
  // Era a origem do "1.712 vs 1.781" sem explicação entre telas.
  function buildLancamentosCountLabel(efetivados, total, previstos) {
    const ef = Number(efetivados) || 0;
    const tot = Number(total) || 0;
    const prev = previstos === undefined || previstos === null
      ? Math.max(0, tot - ef)
      : (Number(previstos) || 0);
    if (tot <= 0) return '0 lançamentos';
    if (prev <= 0) return `${formatCountBR(ef)} lançamentos efetivados`;
    return `${formatCountBR(ef)} efetivados de ${formatCountBR(tot)} lançamentos (${formatCountBR(prev)} previstos)`;
  }

  // Percentual de recorte sem arredondar para 100% (nem 0%) incorreto:
  // 1.775 de 1.781 é 99%, não 100%.
  function percentOfTotal(part, total) {
    const p = Number(part) || 0;
    const t = Number(total) || 0;
    if (t <= 0 || p <= 0) return 0;
    if (p >= t) return 100;
    return Math.min(99, Math.max(1, Math.round((p / t) * 100)));
  }

  function getTodayParts(referenceDate) {
    const ref = referenceDate instanceof Date ? referenceDate : new Date();
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).formatToParts(ref);
      const year = Number(parts.find((p) => p.type === 'year')?.value) || ref.getFullYear();
      const month = Number(parts.find((p) => p.type === 'month')?.value) || (ref.getMonth() + 1);
      const day = Number(parts.find((p) => p.type === 'day')?.value) || ref.getDate();
      return {
        year,
        month,
        day,
        iso: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        period: `${year}-${String(month).padStart(2, '0')}`
      };
    } catch {
      const year = ref.getFullYear();
      const month = ref.getMonth() + 1;
      const day = ref.getDate();
      return {
        year,
        month,
        day,
        iso: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        period: `${year}-${String(month).padStart(2, '0')}`
      };
    }
  }

  function formatIsoDateBR(isoStr) {
    if (!isoStr) return '--/--/----';
    const clean = String(isoStr).slice(0, 10);
    const parts = clean.split('-');
    if (parts.length !== 3) return clean;
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }

  function formatDateTimeBR(isoStr) {
    if (!isoStr) return 'Não sincronizado';
    const dt = new Date(isoStr);
    if (Number.isNaN(dt.getTime())) return String(isoStr);
    try {
      return new Intl.DateTimeFormat('pt-BR', {
        timeZone: 'America/Sao_Paulo',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      }).format(dt);
    } catch {
      return formatIsoDateBR(isoStr);
    }
  }

  function buildUtcDayMs(year, month, day) {
    return Date.UTC(year, month - 1, day);
  }

  function slugify(str) {
    return String(str || 'instituicao')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'instituicao';
  }

  function isOpenFinanceAccount(acc) {
    return Boolean(acc && (acc.openFinance === true || acc.origem === 'open_finance' || acc.itemId));
  }

  function mapContaTipo(acc) {
    const raw = String(acc?.tipo || acc?.type || 'corrente').toLowerCase();
    // Resíduo 4: variantes reais de tipo ('credit_card', 'cartao_credito',
    // 'CREDIT') caíam em 'corrente' e a compra perdia a identidade de cartão.
    if (raw.includes('credit') || raw.includes('cartao') || raw.includes('cartão')) return 'cartao';
    if (raw === 'savings' || raw === 'poupanca') return 'poupanca';
    if (raw === 'investment' || raw === 'investimento') return 'investimento';
    return 'corrente';
  }

  function isYieldCategoryOrDescription(tx) {
    // Natureza estrutural aplicada (empréstimo/resgate/aplicação) nunca é
    // yield, mesmo se o rótulo legado disser Rendimento Financeiro.
    if (tx?.structuralNature) return false;
    const cat = String(tx?.cat || tx?.categoriaId || '').trim();
    const desc = String(tx?.description || tx?.descricao || '');
    if (cat === 'Rendimento Financeiro' || cat === 'Dividendos') return true;
    if (/REMUNERAC[AÃ]O\s+APLICAC[AÃ]O|RENDIMENTO\s+(POUPANCA|CDB|APLICACAO|DI)/i.test(desc)) return true;
    return false;
  }

  // Transferência interna é decisão estrutural (flag/par/tipo), não grafia
  // de categoria: a categoria só entra como fallback dobrado (sem acento,
  // caixa ou espaço duplicado), para legado sem flag não inflar
  // receita/despesa por uma grafia fora da lista exata.
  function isTransferTransaction(tx, isYield) {
    if (isYield) return false;
    if (!tx) return false;
    // Decisão explícita do motor: transferência p/ si mesmo sem
    // contraparte em conta conectada conta pelo sinal (não é neutra).
    if (tx.selfTransferUnpaired) return false;
    if (tx.isTransfer || tx.transferenciaParId || tx.transferPairId || tx.relatedAccountId) return true;
    if (tx.isInvestment || tx.excludedFromAnalytics || tx.isReconciled) return true;
    const tipo = foldSearchText(tx.tipo || tx.type);
    if (tipo === 'transferencia' || tipo === 'transfer') return true;
    if (foldSearchText(tx.flowType) === 'neutral') return true;
    const reconciliation = String(tx.reconciliationType || '').toUpperCase();
    if (reconciliation === 'OWN_ACCOUNT_TRANSFER' || reconciliation === 'INVOICE_SETTLEMENT') return true;
    const cat = foldSearchText(tx.cat || tx.categoriaId);
    if (
      cat === 'pagamento de fatura' ||
      cat === 'fatura de cartao' ||
      cat === 'transferencia' ||
      cat === 'transferencia enviada' ||
      cat === 'transferencia recebida' ||
      cat === 'mesada transferencia familiar' ||
      cat === 'investimento aplicacao'
    ) {
      return true;
    }
    const desc = foldSearchText(tx.descricao || tx.description);
    if (/\b(transferencia entre contas|mesma titularidade|mesmo titular|conta propria|contas proprias)\b/.test(desc)) return true;
    return false;
  }

  // Dobra única de texto para busca/comparação (definição canônica — não
  // duplicar: uma segunda definição posterior vence por hoisting e já
  // quebrou este contrato uma vez): minúsculas, sem acento e qualquer
  // sequência de espaços/pontuação vira um espaço só, sem sobras nas
  // pontas. É o que faz "TRANSFERÊNCIA  ENVIADA" e "Mesada /
  // Transferência Familiar" casarem com a lista exata de
  // isTransferTransaction, e "47.659.919" / "R.P.3" virarem tokens
  // comparáveis na busca de regras (ruleMatchesSearch, forma compacta).
  function foldSearchText(value) {
    return String(value || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  // Fatura/pagamento de fatura de cartão de crédito (não confundir com fatura
  // de energia/telecom, que é conta real). O PR #5 excluiu a compra no cartão
  // da detecção de previstas, mas o PAGAMENTO da fatura sai da conta corrente
  // e, com categoria fora do texto exato 'Pagamento de Fatura', continuava
  // virando conta prevista — e, ao ser confirmado, conta a pagar persistida
  // duplicada que depois aparecia como 'atrasada'.
  const CARD_BILL_BANKS_RX = 'inter|santander|nubank|itau|bradesco|banco do brasil|caixa|c6|btg|xp|porto|will|neon|original|pan|picpay|mercado pago|renner|riachuelo|cea|magalu|amazon';
  function isCardBillPaymentText(descricao, categoriaId) {
    const desc = foldSearchText(descricao);
    const cat = foldSearchText(categoriaId);
    if (cat === 'pagamento de fatura' || cat === 'fatura de cartao' || cat === 'cartao de credito') return true;
    if (/\b(pagamento|pagto|pgto|debito automatico|deb aut|autopagamento|liquidacao|credito de pagamento)\b.{0,40}\b(fatura|cartao)\b/.test(desc)) return true;
    if (new RegExp('\\bfatura\\s+(?:do\\s+|da\\s+)?(?:cartao|' + CARD_BILL_BANKS_RX + ')\\b').test(desc)) return true;
    if (/\bcartao de credito\b/.test(desc) && /\b(fatura|pagamento|pagto|pgto)\b/.test(desc)) return true;
    return false;
  }

  // Reconciliação na leitura (sem apagar nada do store): ocorrência já vencida
  // de conta a pagar que é fatura/pagamento de fatura de cartão E já tem o
  // pagamento lançado no extrato (mesmo valor, mesmo período ou ±15 dias) é
  // duplicidade do lançamento — não aparece na lista nem nos KPIs. Conta real
  // continua: fatura futura, fatura vencida ainda sem pagamento lançado e
  // contas como 'Fatura de energia' (sem casamento com pagamento de cartão)
  // seguem aparecendo normalmente. Idempotente e reversível: o dado
  // persistido não é alterado; reverter este commit restaura a exibição.
  function isSettledCardBillDuplicate(item, occDate, todayIso, settlementTxs, conta) {
    if (!item || !occDate || occDate > todayIso) return false;
    const descFold = foldSearchText(item.descricao);
    const strongDesc = isCardBillPaymentText(item.descricao, null)
      || (conta?.tipo === 'cartao' && /\bfatura\b/.test(descFold));
    const catIndicates = isCardBillPaymentText(null, item.categoriaId) || conta?.tipo === 'cartao';
    const stopwords = new Set(['fatura', 'pagamento', 'pagto', 'pgto', 'cartao', 'credito', 'debito', 'automatico', 'conta', 'de', 'do', 'da']);
    const itemTokens = descFold.split(' ').filter((t) => t.length >= 3 && !stopwords.has(t));
    const occParts = parseIsoDayParts(occDate);

    for (const tx of settlementTxs || []) {
      if (round2(tx.valor) !== round2(item.valor)) continue;
      const txPeriod = tx.period || String(tx.data || '').slice(0, 7);
      const samePeriod = txPeriod === occDate.slice(0, 7);
      const txParts = parseIsoDayParts(tx.data);
      const nearDue = occParts && txParts
        && Math.abs(Math.round((txParts.ms - occParts.ms) / 86400000)) <= 15;
      if (!samePeriod && !nearDue) continue;

      if (strongDesc) return true;
      const txHay = foldSearchText(`${tx.descricao || ''} ${tx.accountName || ''} ${tx.bankName || ''}`);
      if (catIndicates && (itemTokens.length === 0 || itemTokens.some((t) => txHay.includes(t)))) return true;
      if (!catIndicates && itemTokens.length > 0 && itemTokens.every((t) => txHay.includes(t))) return true;
    }
    return false;
  }

  // Reconciliação na leitura (sem apagar nada do store) — resíduo 2/3: conta a
  // pagar persistida que é uma COMPRA INDIVIDUAL no cartão de crédito já
  // lançada (ex.: DECOLAR.COM, AMAZON, HOSTINGER, LANCHONETE, STP PAY em
  // "Atrasadas") duplica a fatura: a compra já está na fatura, e a fatura é a
  // conta a pagar.
  //
  // Resíduo 3: a versão anterior exigia, do LADO DO ITEM, conta vinculada
  // classificada como cartão (ou categoria de cartão) e janela curta de
  // datas — e as 5 linhas persistiram idênticas no app real. O caminho de
  // leitura foi rastreado (bills.html -> hydrateBillsPage ->
  // getContasPagarOcorrencias + previstas; prevista nunca é "atrasada"), ou
  // seja, as linhas são ocorrências de store.contasPagar cuja evidência
  // falhava em alguma dessas travas frágeis: contaId vazio/órfão (conta
  // removida/reconectada zera o vínculo), conta duplicada não classificada
  // como cartão, categoria comum ("Compras"), vencimento rolante (item sem
  // vencimento cai no "hoje" da normalização — exibido 23/12) estourando a
  // janela de 15 dias da conta mensal, comerciante divergente no extrato
  // ("AMZN MKTP" x "AMAZON") ou operationType do Pluggy diferente de
  // "CARTAO" (ex.: "CREDIT_CARD").
  //
  // Regra estrutural agora: quem prova que é compra de cartão é a TRANSAÇÃO
  // (conta de crédito, billId da fatura ou operationType de cartão — ver
  // isCardPurchaseTx), não o cadastro do item. A ocorrência só some com
  // compra de cartão lançada de mesmo valor ao centavo (ou valor total das
  // parcelas), comerciante compatível e proximidade de datas (mesmo período
  // em conta mensal; 45 dias nas demais; sem janela quando o vencimento do
  // item é fabricado/ausente ou há vínculo direto com a transação). Conta
  // real continua: fatura (futura ou vencida sem pagamento — tratada em
  // isSettledCardBillDuplicate), energia/escola/aluguel sem compra de cartão
  // correspondente e item sem lançamento correspondente seguem aparecendo.
  // Em conta mensal, só a ocorrência do mês já lançado some; o mês futuro
  // permanece como lembrete. Nada é apagado do store; reverter o commit
  // restaura a exibição.
  // Auditoria 27/12/2026 — compra no DÉBITO não é compra no crédito.
  // "COMPRA CARTAO DEB ..." em conta corrente (checking) vem com
  // operationType "CARTAO" e amount NEGATIVO (já saiu da conta). Tratar
  // operationType CARTAO como cartão de crédito invertia o sinal e a
  // despesa virava receita (213 lançamentos jul–dez/2026, R$ 12.410,50).
  //
  // Duas perguntas diferentes, duas funções:
  // - isCreditCardPurchaseTx: só isto inverte o sinal (convenção do cartão
  //   de crédito: compra positiva = despesa, estorno negativo = receita).
  //   Prova de crédito é conta de cartão, billId/metadata de fatura ou
  //   operationType explicitamente de crédito (CREDIT_CARD, CREDITO...).
  //   operationType "CARTAO" sozinho NÃO prova crédito: em conta corrente
  //   é débito (despesa pelo sinal bancário) e, órfão sem conta, segue o
  //   sinal do amount como qualquer lançamento de conta.
  // - isCardPurchaseTx (ampla): evidência de compra com cartão (crédito OU
  //   débito) para a reconciliação de contas a pagar/previstas — compra já
  //   lançada no extrato/fatura nunca vira conta a pagar duplicada. Essa
  //   reconciliação continua valendo para o débito.
  function hasCreditCardMetadata(l) {
    if (!l) return false;
    if (l.billId || l.creditCardMetadata?.billId) return true;
    const meta = l.creditCardMetadata;
    return Boolean(meta && typeof meta === 'object' && Object.keys(meta).length > 0);
  }

  function isCreditCardPurchaseTx(l, contaById, acc) {
    if (!l) return false;
    const linkedAcc = acc || (contaById
      ? contaById.get(String(l.contaId || l.accountId || ''))
      : null);
    if (linkedAcc && mapContaTipo(linkedAcc) === 'cartao') return true;
    if (hasCreditCardMetadata(l)) return true;
    const accType = String(l.accountType || l.account_type || '').toLowerCase();
    if (accType.includes('credit') || accType.includes('cartao') || accType.includes('cartão')) return true;
    const op = String(l.operationType || l.paymentMethod || l.paymentData?.paymentMethod || '').toUpperCase();
    return op.includes('CREDIT') || op.includes('CREDITO') || op.includes('CRÉDITO');
  }

  function isCardPurchaseTx(l, contaById) {
    if (!l) return false;
    if (isCreditCardPurchaseTx(l, contaById)) return true;
    const op = String(l.operationType || l.paymentMethod || l.paymentData?.paymentMethod || '').toUpperCase();
    return op.includes('CARTAO') || op.includes('CARTÃO');
  }

  // Resíduo 4: evidência de cartão gravada no próprio item de contas a pagar
  // (criado a partir da compra). A normalização descartava esses campos, então
  // item sem transação correspondente nunca reconciliava.
  function itemHasCardEvidence(item) {
    if (!item) return false;
    if (item.billId || item.creditCardMetadata?.billId) return true;
    const markers = [item.accountType, item.operationType, item.paymentMethod, item.origem, item.source]
      .map((v) => String(v || '').toUpperCase()).join(' ');
    return markers.includes('CARTAO') || markers.includes('CREDIT');
  }

  function merchantTokens(descricao) {
    const stopwords = new Set(['com', 'cartao', 'credito', 'debito', 'conta', 'pagamento', 'fatura', 'compra', 'parcela']);
    const raw = `${descricao || ''} ${cleanMerchantDescription(descricao || '')}`;
    return Array.from(new Set(foldSearchText(raw).split(' ')
      .filter((t) => t.length >= 3 && !stopwords.has(t))));
  }

  function tokenSkeleton(token) {
    return token.replace(/[aeiou]/g, '');
  }

  function merchantTokenMatches(itemToken, txTokens, txHay) {
    if (txHay.includes(itemToken)) return true;
    const itemSkel = tokenSkeleton(itemToken);
    return txTokens.some((tt) => {
      if (itemToken.length >= 4 && tt.length >= 4
        && (tt.startsWith(itemToken) || itemToken.startsWith(tt))) return true;
      // Grafia truncada do extrato: AMAZON -> AMZN, MARKETPLACE -> MKTP.
      const txSkel = tokenSkeleton(tt);
      return itemSkel.length >= 3 && txSkel.length >= 3
        && (txSkel === itemSkel || itemSkel.startsWith(txSkel) || txSkel.startsWith(itemSkel));
    });
  }

  function isIndividualCardPurchaseDuplicate(item, occDate, cardPurchasesByValor, cardPurchaseIds, launchedExpensesByValor, occStatus) {
    if (!item || !occDate) return false;
    const descFold = foldSearchText(item.descricao);
    // Fatura/pagamento de fatura é a conta real do cartão, não compra
    // individual: quem reconcilia é isSettledCardBillDuplicate.
    if (/\bfatura\b/.test(descFold) || isCardBillPaymentText(item.descricao, null)) return false;
    // Vínculo direto item -> transação de cartão: evidência estrutural
    // máxima, dispensa casamento de nome/valor/data.
    if (item.transacaoId && cardPurchaseIds && cardPurchaseIds.has(String(item.transacaoId))) return true;
    // Item que nasceu da compra no cartão (evidência no próprio cadastro):
    // nunca é conta a pagar, mesmo sem transação correspondente no modelo
    // (conta removida/reconectada, compra fora da janela sincronizada).
    if (itemHasCardEvidence(item)) return true;
    const itemTokens = merchantTokens(item.descricao);
    if (itemTokens.length === 0) return false;
    const occParts = parseIsoDayParts(occDate);
    if (!occParts) return false;
    const candidates = cardPurchasesByValor.get(Math.round(round2(item.valor) * 100)) || [];
    for (const tx of candidates) {
      const txParts = parseIsoDayParts(tx.data);
      if (!txParts) continue;
      // Mensal: compra no mesmo período da ocorrência (cobre vencimento
      // rolante dentro do mês, ex.: compra dia 02 e ocorrência dia 23) ou
      // até 15 dias — sem apagar o lembrete do mês seguinte. Única/anual:
      // 45 dias (vencimento pode ser o da fatura, semanas depois da compra).
      // Vencimento ausente/fabricado não é evidência de data: sem janela.
      if (!item.vencimentoAusente) {
        const samePeriod = txParts.iso.slice(0, 7) === occDate.slice(0, 7);
        const diffDays = Math.abs(Math.round((txParts.ms - occParts.ms) / 86400000));
        const windowDays = item.recorrencia === 'mensal' ? 15 : 45;
        const dateOk = item.recorrencia === 'mensal'
          ? (samePeriod || diffDays <= windowDays)
          : diffDays <= windowDays;
        if (!dateOk) continue;
      }
      const txDesc = tx.descricao || tx.description || '';
      const txHay = foldSearchText(`${txDesc} ${cleanMerchantDescription(txDesc)} ${tx.merchantName || ''}`);
      if (!txHay) continue;
      const txTokens = merchantTokens(txDesc);
      const matched = itemTokens.filter((t) => merchantTokenMatches(t, txTokens, txHay)).length;
      if (matched >= 1 && matched / itemTokens.length >= 0.5) return true;
    }
    // Resíduo 4 (prova no app real): código servido era o novo, previstas
    // nunca são 'atrasada' e lista/KPI usam esta mesma função — logo as 5
    // linhas são ocorrências persistidas cuja transação correspondente não
    // estava classificada como cartão no modelo (órfã após reconexão/remoção
    // de conta — o sync não gravava accountType na transação —, conta com
    // tipo fora do vocabulário exato, ou compra no débito). Casamento exato
    // com despesa já lançada no extrato (mesmo valor ao centavo, comerciante
    // compatível, data próxima) é evidência de que já foi lançada/paga:
    // duplicar como 'atrasada' é o erro. Ocorrência 'paga' é preservada
    // (conta real paga continua na lista e no KPI Pago).
    if (occStatus !== 'paga' && launchedExpensesByValor) {
      const launched = launchedExpensesByValor.get(Math.round(round2(item.valor) * 100)) || [];
      for (const tx of launched) {
        const txParts = parseIsoDayParts(tx.data);
        if (!txParts) continue;
        if (!item.vencimentoAusente) {
          const diffDays = Math.abs(Math.round((txParts.ms - occParts.ms) / 86400000));
          const samePeriod = txParts.iso.slice(0, 7) === occDate.slice(0, 7);
          const dateOk = item.recorrencia === 'mensal' ? (samePeriod || diffDays <= 15) : diffDays <= 45;
          if (!dateOk) continue;
        }
        const txDesc = tx.descricao || tx.description || '';
        const txHay = foldSearchText(`${txDesc} ${cleanMerchantDescription(txDesc)} ${tx.merchantName || ''}`);
        if (!txHay) continue;
        const txTokens = merchantTokens(txDesc);
        const matched = itemTokens.filter((t) => merchantTokenMatches(t, txTokens, txHay)).length;
        if (matched >= 1 && matched / itemTokens.length >= 0.5) return true;
      }
    }
    return false;
  }

  // Conclusão da Fase 1 (24/12/2026) — projeção de recorrência não é dívida.
  //
  // Causa raiz final das 5 linhas (R$ 390,82): os itens persistidos em
  // store.contasPagar têm recorrência "mensal" e vencimento-base em
  // nov/2026 (4 com status interno "paga"). getContasPagarOcorrencias
  // expande a recorrência mês a mês e resolveContaPagarOccurrenceStatus
  // marca a ocorrência projetada de dez/2026 como "atrasada" só porque o
  // dia projetado já passou — sem lançamento de dez correspondente e sem
  // confirmação do usuário para aquela data. As reconciliações anteriores
  // (resíduos 2–4) só escondiam a ocorrência que casava com uma compra já
  // lançada NO MÊS da ocorrência; a projeção para o mês seguinte, sem
  // lançamento, escapava e virava "atrasada" pelo calendário.
  //
  // Regra estrutural: ocorrência PROJETADA (depois do vencimento-base) de
  // recorrência cuja origem é compra/despesa já lançada — ou, em geral,
  // sem evidência de obrigação real futura — não entra na lista nem nos
  // KPIs. Só projeta quem tem evidência de obrigação recorrente real
  // (aluguel, escola/mensalidade, energia/água, internet/telefone,
  // condomínio, seguro, financiamento, fatura etc., pela descrição ou
  // categoria) ou confirmação explícita do usuário para aquela data
  // (pagamentosPorData). A ocorrência-base nunca é afetada: o registro
  // persistido continua visível no mês dele e nada é apagado do store;
  // reverter este commit restaura a projeção.
  const REAL_RECURRING_DESC_RX = /\b(aluguel|locacao|arrendamento|condominio|condominial|escola|creche|faculdade|universidade|mensalidade|curso|educacao|energia|eletricidade|luz|agua|esgoto|saneamento|gas|comgas|ultragaz|equatorial|enel|cemig|copel|sabesp|sanepar|copasa|internet|fibra|banda larga|telecom|telefone|celular|tv a cabo|seguro|seguros|plano de saude|plano odontologico|unimed|sulamerica|hapvida|amil|financiamento|emprestimo|prestacao|consorcio|previdencia|imposto|tributo|iptu|ipva|inss|das mei|fatura|assinatura|streaming|netflix|spotify|disney|hbo|youtube|icloud|academia|pilates|clube|diarista|domestica|baba|cuidador|jardineiro|terapia|psicolog\w*|fisioterapia|pensao|mesada|contabilidade|contador|honorarios|dominio|certificado digital|moradia|habitacao|utilidades)\b/;
  const REAL_RECURRING_CAT_RX = /\b(moradia|habitacao|educacao|seguros|utilidades|cartao de credito|contas e servicos)\b/;

  function hasRealRecurringObligationEvidence(item) {
    if (!item) return false;
    if (REAL_RECURRING_DESC_RX.test(foldSearchText(item.descricao))) return true;
    return REAL_RECURRING_CAT_RX.test(foldSearchText(item.categoriaId));
  }

  function isProjectedOccurrenceWithoutRealObligation(item, occDate, occStatus) {
    if (!item || !occDate) return false;
    if (item.recorrencia !== 'mensal' && item.recorrencia !== 'anual') return false;
    // Ocorrência-base (vencimento persistido) nunca é projeção.
    if (occDate <= item.vencimento) return false;
    // Confirmação explícita do usuário para esta data (paga/aberta) vale.
    if (item.pagamentosPorData && item.pagamentosPorData[occDate]) return false;
    if (occStatus === 'paga') return false;
    return !hasRealRecurringObligationEvidence(item);
  }

  // Data ISO válida de calendário (rejeita 2026-02-31, texto solto etc.)
  function parseIsoDayParts(value) {
    const cleanIso = String(value || '').slice(0, 10);
    const m = cleanIso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    const ms = buildUtcDayMs(y, mo, d);
    const check = new Date(ms);
    if (check.getUTCFullYear() !== y || check.getUTCMonth() + 1 !== mo || check.getUTCDate() !== d) return null;
    return { y, mo, d, iso: cleanIso, ms };
  }

  // Vencimento de fatura vigente só é plausível numa janela curta em volta de
  // hoje; fora dela (ex.: 2027) é dado absurdo da fonte e deve ser rejeitado.
  function saneDueDateParts(value, referenceDate, minDays = -62, maxDays = 92) {
    const parts = parseIsoDayParts(value);
    if (!parts) return null;
    const today = getTodayParts(referenceDate);
    const days = Math.round((parts.ms - buildUtcDayMs(today.year, today.month, today.day)) / 86400000);
    if (days < minDays || days > maxDays) return null;
    return { ...parts, daysUntilDue: days };
  }

  // Timestamp de sincronização nunca pode estar no futuro (além de tolerância
  // de relógio de 1 dia) nem ser absurdo; retorna null nesses casos.
  function sanitizeSyncTimestamp(value, referenceDate) {
    if (!value) return null;
    const dt = new Date(value);
    if (Number.isNaN(dt.getTime())) return null;
    const refMs = (referenceDate instanceof Date ? referenceDate : new Date()).getTime();
    if (dt.getTime() > refMs + 86400000) return null;
    if (dt.getTime() < Date.UTC(2000, 0, 1)) return null;
    return value;
  }

  function firstSaneSyncTimestamp(values, referenceDate) {
    for (const v of values || []) {
      const sane = sanitizeSyncTimestamp(v, referenceDate);
      if (sane) return sane;
    }
    return null;
  }

  function resolveNextDueDateInfo(acc, referenceDate) {
    const tipo = mapContaTipo(acc);
    if (!acc || tipo !== 'cartao') {
      return {
        hasDueDate: false,
        dueDateISO: null,
        dueDateFormatted: null,
        daysUntilDue: null,
        dueDay: null,
        source: null
      };
    }

    const today = getTodayParts(referenceDate);
    const todayMs = buildUtcDayMs(today.year, today.month, today.day);

    // Fonte Pluggy só vale se plausível (janela de um ciclo em volta de hoje);
    // data absurda (passado distante ou 2027) é rejeitada e o vencimento é
    // recalculado pelo dia de vencimento, como nas demais telas.
    const pluggyDue = saneDueDateParts(acc.balanceDueDate, referenceDate);
    if (pluggyDue) {
      return {
        hasDueDate: true,
        dueDateISO: pluggyDue.iso,
        dueDateFormatted: formatIsoDateBR(pluggyDue.iso),
        daysUntilDue: pluggyDue.daysUntilDue,
        dueDay: pluggyDue.d,
        source: 'pluggy'
      };
    }

    const pluggyDueDay = parseIsoDayParts(acc.balanceDueDate)?.d;
    const dueDayNum = Number(acc.diaVencimento ?? acc.dueDay ?? pluggyDueDay);
    if (Number.isFinite(dueDayNum) && dueDayNum >= 1 && dueDayNum <= 31) {
      let targetYear = today.year;
      let targetMonth = today.month;
      if (dueDayNum < today.day) {
        targetMonth += 1;
        if (targetMonth > 12) {
          targetMonth = 1;
          targetYear += 1;
        }
      }
      const lastDayOfMonth = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
      const clampedDay = Math.min(dueDayNum, lastDayOfMonth);
      const dueDateISO = `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
      const dueMs = buildUtcDayMs(targetYear, targetMonth, clampedDay);
      const daysUntilDue = Math.round((dueMs - todayMs) / 86400000);
      return {
        hasDueDate: true,
        dueDateISO,
        dueDateFormatted: formatIsoDateBR(dueDateISO),
        daysUntilDue,
        dueDay: clampedDay,
        source: 'dueDay'
      };
    }

    return {
      hasDueDate: false,
      dueDateISO: null,
      dueDateFormatted: null,
      daysUntilDue: null,
      dueDay: null,
      source: null
    };
  }

  function resolveRawStoreAndAnalytics(input) {
    if (!input || typeof input !== 'object') {
      return { store: {}, analytics: null };
    }
    if (input.store || input.analytics) {
      return {
        store: input.store || {},
        analytics: input.analytics || null
      };
    }
    return { store: input, analytics: null };
  }

  function resolveCreditOpenBillAmount(conta, saldo) {
    if (!conta || conta.tipo !== 'cartao') return 0;
    if (conta.origem === 'open_finance') {
      return round2(Math.max(0, Number(saldo) || 0));
    }
    return saldo < 0 ? round2(Math.abs(saldo)) : round2(Math.max(0, Number(saldo) || 0));
  }

  function buildNormalizedModel(input, referenceDate) {
    const today = getTodayParts(referenceDate);
    const { store, analytics } = resolveRawStoreAndAnalytics(input);

    const rawAccounts = Array.isArray(store?.accounts)
      ? store.accounts
      : (Array.isArray(analytics?.accounts) ? analytics.accounts : []);
    const rawConnections = Array.isArray(store?._connections)
      ? store._connections
      : (Array.isArray(analytics?.connections) ? analytics.connections : []);
    const rawTransactions = Array.isArray(analytics?.transactions)
      ? analytics.transactions
      : (Array.isArray(store?.transactions) ? store.transactions : []);
    const rawGroups = Array.isArray(store?.installmentGroups)
      ? store.installmentGroups
      : (Array.isArray(store?.gruposParcela) ? store.gruposParcela : []);
    const rawContasPagar = Array.isArray(store?.contasPagar) ? store.contasPagar : [];
    const rawOrcamentos = Array.isArray(store?.orcamentos) ? store.orcamentos : [];
    const rawBudgetsObj = (store?.budgets && typeof store.budgets === 'object' && !Array.isArray(store.budgets)) ? store.budgets : {};
    const rawMetas = Array.isArray(store?.savingsGoals)
      ? store.savingsGoals
      : (Array.isArray(store?.metas) ? store.metas : []);

    // Standby pós-revogação (30 dias): conta revogada some de TODOS os
    // seletores — Painel, Radar, Contas, análises e Copiloto leem deste
    // modelo — sem apagar o histórico, que fica guardado no store até a
    // reconexão (restaura) ou o purge pós-30 dias. Espelho server-side:
    // api/_lib/connection-standby.js.
    const standbyItemIds = new Set();
    for (const conn of rawConnections) {
      if (conn?.metadata?.standby === true || String(conn?.connection_status || conn?.status || '').toLowerCase() === 'standby') {
        const cid = conn.item_id || conn.itemId || conn.id;
        if (cid) standbyItemIds.add(String(cid));
      }
    }
    const standbyAccountIds = new Set();
    for (const acc of rawAccounts) {
      if (!acc) continue;
      const isStandby = acc.standby === true || acc.status === 'standby'
        || (acc.itemId && standbyItemIds.has(String(acc.itemId)));
      if (isStandby && acc.id) standbyAccountIds.add(String(acc.id));
      if (isStandby && acc.itemId) standbyItemIds.add(String(acc.itemId));
    }
    const visibleAccounts = standbyAccountIds.size === 0
      ? rawAccounts
      : rawAccounts.filter((acc) => acc && !standbyAccountIds.has(String(acc.id)));
    const visibleTransactions = standbyAccountIds.size === 0
      ? rawTransactions.filter((t) => !(t && t.standbyConnection === true))
      : rawTransactions.filter((t) => t && t.standbyConnection !== true
          && !standbyAccountIds.has(String(t.accountId || t.contaId || '')));

    // 1. Instituições (Open Finance ativas + Manuais — sempre isoladas entre si)
    const instituicoes = [];
    const instByItemId = new Map();
    const ofInstByNameLower = new Map();
    const manualInstByNameLower = new Map();

    for (const conn of rawConnections) {
      if (conn.is_active === false) continue;
      if (conn?.metadata?.standby === true) continue; // standby pós-revogação: fora da lista de instituições
      if (standbyItemIds.has(String(conn.item_id || conn.itemId || conn.id || ''))) continue;
      const itemId = conn.item_id || conn.itemId || conn.id;
      const nome = conn.bank_name || conn.bankName || conn.nome || 'Instituição Conectada';
      const ultimoErro = conn.error_message || conn.lastError || conn.metadata?.errorMessage || null;
      const rawStatus = String(conn.connection_status || conn.status || 'connected').toLowerCase();
      let status = 'ativo';
      if (ultimoErro || rawStatus === 'error' || rawStatus === 'login_error' || rawStatus === 'outdated') {
        status = 'erro';
      } else if (rawStatus === 'pending' || rawStatus === 'updating' || rawStatus === 'waiting_user_input') {
        status = 'pendente';
      } else if (rawStatus === 'disconnected' || rawStatus === 'deleted') {
        status = 'inativo';
      }

      const connectorMeta = conn.metadata?.connector || conn.connector || {};
      const inst = {
        id: String(itemId || `inst-of-${conn.id}`),
        itemId: itemId || null,
        nome,
        origem: 'open_finance',
        status,
        // Status nativo do item na Pluggy (metadata.pluggyStatus, gravado
        // pelo sync a partir de item.status) e o status mapeado da conexão:
        // base real para o selo por item na tela de Integrações — sem eles,
        // nenhum status é exibido (nunca inventado).
        pluggyStatus: conn.metadata?.pluggyStatus || conn.pluggyStatus || null,
        connectionStatus: rawStatus || null,
        // Frescor real (27/12/2026): vale a última atualização dos DADOS
        // no banco (lastUpdatedAt do item), não a última tentativa de
        // sincronização (last_sync_at é carimbado a cada sync e fazia
        // banco parado — PicPay desde 02/11/2026 — parecer saudável).
        ultimaSync: firstSaneSyncTimestamp(
          [conn.metadata?.lastUpdatedAt, conn.dataUpdatedAt, conn.lastUpdatedAt],
          referenceDate
        ),
        ultimaTentativaSync: firstSaneSyncTimestamp(
          [conn.last_sync_at, conn.lastSyncAt, conn.created_at],
          referenceDate
        ),
        consentimentoExpiraEm: conn.expires_at || conn.expiresAt || conn.metadata?.consentExpiresAt || null,
        ultimoErro,
        primaryColor: connectorMeta.primaryColor || '#22C55E',
        logoUrl: connectorMeta.imageUrl || ''
      };
      instituicoes.push(inst);
      if (itemId) instByItemId.set(String(itemId), inst);
      ofInstByNameLower.set(nome.toLowerCase(), inst);
    }

    // Fallback de fonte única: conta Open Finance sem _connections na
    // store (cache local, retorno do sync ou store lida pelo Copiloto,
    // onde _connections é removido por segurança) continua sendo banco
    // conectado. Deriva a instituição da própria conta; sem data real
    // dos dados, o frescor fica desconhecido/desatualizado — nunca
    // saudável por omissão e nunca lista vazia com contas conectadas.
    for (const acc of visibleAccounts) {
      if (!isOpenFinanceAccount(acc) || acc.isDemo) continue;
      const itemId = acc.itemId || acc.pluggyItemId || null;
      if (itemId && instByItemId.has(String(itemId))) continue;
      const nome = String(acc.bankLabel || acc.bank || acc.institution || 'Instituição Conectada').trim();
      if (!itemId && ofInstByNameLower.has(nome.toLowerCase())) continue;
      const inst = {
        id: String(itemId || `inst-of-${slugify(nome)}`),
        itemId: itemId || null,
        nome,
        origem: 'open_finance',
        status: 'ativo',
        ultimaSync: firstSaneSyncTimestamp(
          [acc.metadata?.lastUpdatedAt, acc.dataUpdatedAt, acc.lastUpdatedAt],
          referenceDate
        ),
        ultimaTentativaSync: firstSaneSyncTimestamp(
          [acc.lastAttemptAt, acc.metadata?.lastAttemptAt],
          referenceDate
        ),
        consentimentoExpiraEm: acc.expiresAt || acc.metadata?.consentExpiresAt || null,
        ultimoErro: acc.lastError || acc.errorMessage || null,
        pluggyStatus: acc.metadata?.pluggyStatus || null,
        connectionStatus: null,
        primaryColor: acc.color || '#22C55E',
        logoUrl: ''
      };
      instituicoes.push(inst);
      if (itemId) instByItemId.set(String(itemId), inst);
      ofInstByNameLower.set(nome.toLowerCase(), inst);
    }

    for (const acc of visibleAccounts) {
      if (isOpenFinanceAccount(acc)) continue;
      const bankName = String(acc.bankLabel || acc.bank || acc.institution || 'Conta Manual').trim();
      const lower = bankName.toLowerCase();
      const matched = Array.from(manualInstByNameLower.keys()).find(
        (k) => k === lower || k.includes(lower) || lower.includes(k)
      );
      if (matched) continue;

      const inst = {
        id: `inst-manual-${slugify(bankName)}`,
        itemId: null,
        nome: bankName,
        origem: 'manual',
        status: 'manual',
        ultimaSync: null,
        ultimaTentativaSync: null,
        consentimentoExpiraEm: null,
        ultimoErro: null,
        primaryColor: acc.color || '#FF7A00',
        logoUrl: ''
      };
      instituicoes.push(inst);
      manualInstByNameLower.set(lower, inst);
    }

    // 2. Pré-mapeamento básico das contas para classificar lançamentos
    const rawAccById = new Map();
    for (const acc of visibleAccounts) {
      if (acc?.id) rawAccById.set(String(acc.id), acc);
    }

    // 3. Lançamentos normalizados (efetivado vs previsto, transferencia vs receita/despesa, rendimento = receita)
    const lancamentos = [];
    const realizedTxSumByAccount = new Map();
    const allTxCountByAccount = new Map();
    const realizedTxCountByAccount = new Map();

    for (const t of visibleTransactions) {
      if (!t || t.isDemo || t.deletedAt) continue; // soft-delete: fora de seletores/Radar/contas/parcelamentos
      const contaId = String(t.contaId || t.accountId || '');
      const acc = rawAccById.get(contaId);
      // Só prova de CRÉDITO inverte o sinal; compra no débito em conta
      // corrente (operationType CARTAO, amount negativo) é despesa comum
      // e mantém accountType da conta (nunca vira 'credit').
      const isCard = isCreditCardPurchaseTx(t, null, acc);
      const data = String(t.data || t.dateStr || t.date || t.period || '').slice(0, 10);
      const periodo = String(t.period || data.slice(0, 7) || '');

      // Regra inviolável: lançamento com data futura é previsto
      const status = (t.status === 'previsto' || (data && /^\d{4}-\d{2}-\d{2}$/.test(data) && data > today.iso))
        ? 'previsto'
        : 'efetivado';

      const origem = t.openFinance
        ? 'open_finance'
        : ((t.origem === 'importado' || t.imported || t.ofxFitId) ? 'importado' : (t.origem || 'manual'));

      const rawAmount = Number(t.amount ?? t.valorRaw ?? t.signedDisplayAmount ?? t.valor ?? 0);
      const isYield = isYieldCategoryOrDescription(t);
      const isTransfer = isTransferTransaction(t, isYield);
      const categorySource = resolveCategorySourceCode(t);

      let tipo = 'despesa';
      if (isTransfer) {
        tipo = 'transferencia';
      } else if (isYield) {
        tipo = 'receita';
      } else if (isCard) {
        tipo = rawAmount >= 0 ? 'despesa' : 'receita';
      } else {
        tipo = rawAmount >= 0 ? 'receita' : 'despesa';
      }

      const valor = round2(Math.abs(rawAmount));
      const signedDisplayAmount = isCard ? -rawAmount : rawAmount;
      const grupoParcelaId = t.grupoParcelaId || t.installmentGroupId || null;
      const numeroParcela = t.numeroParcela || t.installmentNumber || null;
      const transferenciaParId = t.transferenciaParId || t.transferPairId || null;

      if (contaId) {
        allTxCountByAccount.set(contaId, (allTxCountByAccount.get(contaId) || 0) + 1);
        if (status === 'efetivado') {
          realizedTxCountByAccount.set(contaId, (realizedTxCountByAccount.get(contaId) || 0) + 1);
          if (!t.excludeFromBalance) {
            realizedTxSumByAccount.set(contaId, (realizedTxSumByAccount.get(contaId) || 0) + rawAmount);
          }
        }
      }

      lancamentos.push({
        ...t,
        id: String(t.id || t.pluggyTransactionId || t.hash || `${contaId}-${data}-${valor}`),
        contaId,
        accountId: contaId,
        data,
        dateStr: data,
        period: periodo,
        valor,
        rawAmount,
        signedDisplayAmount,
        descricao: t.descricao || t.description || t.cat || 'Movimentação',
        description: t.description || t.descricao || t.cat || 'Movimentação',
        categoriaId: t.categoriaId || t.cat || 'Outros',
        cat: t.cat || t.categoriaId || 'Outros',
        categorySource,
        tipo,
        flowType: tipo === 'receita' ? 'income' : (tipo === 'despesa' ? 'expense' : 'neutral'),
        flowValue: valor,
        status,
        origem,
        isYield,
        isTransfer,
        grupoParcelaId,
        numeroParcela,
        transferenciaParId,
        accountName: acc?.name || t.accountName || acc?.bank || 'Conta',
        bankName: acc?.bank || acc?.institution || t.bankName || 'Instituição',
        bankColor: acc?.color || t.bankColor || '#1A202C',
        accountType: isCard ? 'credit' : (t.accountType || acc?.type || 'checking')
      });
    }

    // Par estrutural débito/crédito: saída numa conta e entrada de mesmo
    // valor em outra conta do usuário, em até 2 dias, ambas com descrição
    // de transferência e sem categoria forte de receita/despesa, é
    // transferência interna mesmo sem flag/categoria canônica na origem.
    // Salário x aluguel de mesmo valor não casa: categoria forte barra.
    {
      const strongCat = (l) => {
        const cat = foldSearchText(l.cat || l.categoriaId);
        return cat && !['outros', 'outros recebimentos', 'pix recebido', 'transferencia', 'transferencia enviada', 'transferencia recebida', 'sem categoria'].includes(cat);
      };
      const transferWord = (l) => /\b(pix|ted|doc|tef|transf|transferencia)\b/.test(foldSearchText(l.descricao || l.description))
        || ['PIX', 'TED', 'DOC', 'TEF'].includes(String(l.operationType || '').toUpperCase());
      const candidates = lancamentos.filter((l) =>
        !l.isTransfer && l.accountType !== 'credit' && l.contaId && l.valor > 0 && transferWord(l) && !strongCat(l));
      const used = new Set();
      const dayMs = (l) => {
        const parts = parseIsoDayParts(l.data);
        return parts ? parts.ms : null;
      };
      for (const out of candidates) {
        if (used.has(out.id) || !(out.rawAmount < 0)) continue;
        const match = candidates.find((inn) =>
          inn.id !== out.id && !used.has(inn.id) && inn.rawAmount > 0
          && inn.contaId !== out.contaId
          && round2(inn.valor) === round2(out.valor)
          && dayMs(out) !== null && dayMs(inn) !== null
          && Math.abs(Math.round((dayMs(inn) - dayMs(out)) / 86400000)) <= 2);
        if (!match) continue;
        const pairId = `par-estrutural-${out.id}-${match.id}`;
        for (const l of [out, match]) {
          l.isTransfer = true;
          l.tipo = 'transferencia';
          l.flowType = 'neutral';
          l.transferenciaParId = pairId;
          l.transferPairId = pairId;
          used.add(l.id);
        }
      }
    }

    lancamentos.sort((a, b) => String(b.data).localeCompare(String(a.data)));

    // 4. Contas normalizadas (saldo apenas realizado; previsto nunca entra em saldo realizado)
    const contas = visibleAccounts.map((acc) => {
      const tipo = mapContaTipo(acc);
      const isOf = isOpenFinanceAccount(acc);
      const bankLabel = acc.bankLabel || acc.bank || acc.institution || 'Instituição';
      let inst = isOf && acc.itemId ? instByItemId.get(String(acc.itemId)) : null;
      if (!inst) {
        const lower = bankLabel.toLowerCase();
        const targetOrigin = isOf ? 'open_finance' : 'manual';
        for (const candidate of instituicoes) {
          if (candidate.origem !== targetOrigin) continue;
          const candLower = candidate.nome.toLowerCase();
          if (candLower === lower || candLower.includes(lower) || lower.includes(candLower)) {
            inst = candidate;
            break;
          }
        }
      }

      let saldo = 0;
      if (isOf && acc.pluggyBalance !== undefined && acc.pluggyBalance !== null && !Number.isNaN(Number(acc.pluggyBalance))) {
        saldo = round2(acc.pluggyBalance);
      } else if (acc.saldo !== undefined && acc.saldo !== null && !Number.isNaN(Number(acc.saldo)) && !store?.transactions) {
        saldo = round2(acc.saldo);
      } else {
        const init = Number(acc.initialBalance || 0);
        const sumRealized = realizedTxSumByAccount.get(String(acc.id)) || 0;
        saldo = round2(tipo === 'cartao' ? init - sumRealized : init + sumRealized);
      }

      const origem = isOf ? 'open_finance' : 'manual';
      const limite = round2(Number(acc.creditLimit ?? acc.limite) || 0);
      const hasUsableLimit = tipo === 'cartao' && limite >= 1;
      const limiteUtilizado = tipo === 'cartao'
        ? (acc.usedCreditLimit !== undefined && acc.usedCreditLimit !== null && !Number.isNaN(Number(acc.usedCreditLimit))
          ? round2(Math.max(0, Number(acc.usedCreditLimit)))
          : (hasUsableLimit && acc.availableCreditLimit !== undefined && acc.availableCreditLimit !== null && !Number.isNaN(Number(acc.availableCreditLimit))
            ? round2(Math.max(0, limite - Number(acc.availableCreditLimit)))
            : (origem === 'open_finance' ? round2(Math.max(0, saldo)) : round2(Math.max(0, Math.abs(saldo))))))
        : 0;
      const limiteDisponivel = tipo === 'cartao'
        ? (acc.availableCreditLimit !== undefined && acc.availableCreditLimit !== null && !Number.isNaN(Number(acc.availableCreditLimit))
          ? round2(Math.max(0, Number(acc.availableCreditLimit)))
          : (hasUsableLimit ? round2(Math.max(0, limite - limiteUtilizado)) : 0))
        : 0;
      const faturaAberta = limiteUtilizado;
      const limitUsedPct = hasUsableLimit ? round2((limiteUtilizado / limite) * 100) : 0;
      const diaFechamento = acc.closingDay ?? acc.diaFechamento ?? null;
      const diaVencimento = acc.dueDay ?? acc.diaVencimento ?? null;
      const dueInfo = resolveNextDueDateInfo({ ...acc, tipo, type: tipo === 'cartao' ? 'credit' : acc.type, diaVencimento }, referenceDate);

      return {
        ...acc,
        id: String(acc.id),
        instituicaoId: inst?.id || (isOf ? `inst-of-${slugify(bankLabel)}` : `inst-manual-${slugify(bankLabel)}`),
        instituicaoAtiva: inst ? (inst.origem === 'open_finance' && inst.status === 'ativo') : false,
        tipo,
        nome: acc.nome || acc.name || bankLabel,
        name: acc.name || acc.nome || bankLabel,
        bankLabel,
        origem,
        originLabel: origem === 'open_finance' ? 'Open Finance' : 'Manual',
        isOpenFinance: isOf,
        isCredit: tipo === 'cartao',
        saldo,
        computedBalance: saldo,
        faturaAberta,
        displayAmount: tipo === 'cartao' ? faturaAberta : saldo,
        limite,
        creditLimit: limite,
        limiteUtilizado,
        limiteDisponivel,
        hasUsableLimit,
        limitUsedPct,
        diaFechamento,
        diaVencimento,
        dueInfo,
        txCount: allTxCountByAccount.get(String(acc.id)) || 0,
        totalTxCount: allTxCountByAccount.get(String(acc.id)) || 0,
        realizedTxCount: realizedTxCountByAccount.get(String(acc.id)) || 0
      };
    });

    // Calibra faturaAberta de cada cartão com base na fatura do ciclo vigente (sem confundir com limiteUtilizado)
    const partialCardModel = { today, contas, lancamentos };
    for (const c of contas) {
      if (c.tipo !== 'cartao') continue;
      const faturaAtual = getFaturaAtualCartao(partialCardModel, c.id, referenceDate);
      const hasRealBillData = Boolean(faturaAtual) && (
        faturaAtual.compras.length > 0 ||
        faturaAtual.origem === 'open_finance' ||
        c.totalTxCount > 0 ||
        (Array.isArray(c.bills) && c.bills.length > 0)
      );
      if (hasRealBillData) {
        c.faturaAberta = round2(Math.max(0, Number(faturaAtual.total) || 0));
        c.displayAmount = c.faturaAberta;
      }
      // Fonte única de vencimento: Carteira (dueInfo), Próximos 30 dias e
      // Cartões mostram o vencimento da MESMA fatura atual. Cartão Open
      // Finance conectado também adota o vencimento do ciclo mesmo sem
      // lançamentos/faturas sincronizados (ex.: Santander/PicPay recém-
      // conectados): era esse o resíduo em que a lista "Contas e
      // lançamentos" dizia "Vencimento não informado" e as outras telas
      // mostravam a data. Sem nenhuma fonte derivável (ex.: cartão manual
      // sem dia de vencimento nem dados de fatura), mantém o dueInfo
      // saneado — e aí sim "não informado" é o correto em todas as telas.
      // Obs.: isOpenFinance/currentBill entram só no vencimento, não em
      // hasRealBillData, para não zerar faturaAberta/displayAmount de
      // cartão conectado ainda sem compras sincronizadas.
      const faturaDue = (hasRealBillData || c.dueInfo?.hasDueDate || c.isOpenFinance || c.currentBill)
        ? saneDueDateParts(faturaAtual?.vencimento, referenceDate, -1825, 92)
        : null;
      if (faturaDue) {
        c.dueInfo = {
          hasDueDate: true,
          dueDateISO: faturaDue.iso,
          dueDateFormatted: formatIsoDateBR(faturaDue.iso),
          daysUntilDue: faturaDue.daysUntilDue,
          dueDay: faturaDue.d,
          source: 'fatura'
        };
      }
    }

    // 5. Grupos de Parcelas
    const gruposMap = new Map();
    for (const g of rawGroups) {
      if (!g || !g.id) continue;
      gruposMap.set(String(g.id), {
        id: String(g.id),
        descricao: g.descricao || g.description || 'Compra parcelada',
        valorParcela: round2(g.valorParcela),
        totalParcelas: Number(g.totalParcelas) || 1,
        primeiraData: String(g.primeiraData || '').slice(0, 10),
        dia: Number(g.dia) || Number(String(g.primeiraData || '').slice(8, 10)) || 1,
        contaId: String(g.contaId || g.accountId || ''),
        categoriaId: g.categoriaId || g.cat || 'Outros',
        parcelas: []
      });
    }
    for (const l of lancamentos) {
      if (l.grupoParcelaId && gruposMap.has(String(l.grupoParcelaId))) {
        gruposMap.get(String(l.grupoParcelaId)).parcelas.push(l);
      }
    }
    for (const g of gruposMap.values()) {
      g.parcelas.sort((a, b) => (Number(a.numeroParcela) || 0) - (Number(b.numeroParcela) || 0) || String(a.data).localeCompare(String(b.data)));
    }

    // 6. Contas a Pagar normalizadas (ContaPagar)
    // Conta vinculada a lançamento soft-deletado some junto com ele.
    const softDeletedTxIds = new Set(visibleTransactions.filter((t) => t && t.deletedAt).map((t) => String(t.id)));
    const contasPagar = rawContasPagar
      .filter((item) => {
        const linked = String(item?.transactionId || item?.transacaoId || item?.lancamentoId || item?.txId || '');
        return !linked || !softDeletedTxIds.has(linked);
      })
      .filter((item) => {
        // Conta a pagar de conta em standby pós-revogação também some.
        const accId = String(item?.accountId || item?.contaId || '');
        return !accId || !standbyAccountIds.has(accId);
      })
      .filter((item) => item && typeof item === 'object')
      .map((item, idx) => {
        const vencimentoRaw = item.vencimento || item.dataVencimento || item.dueDate || item.vencimentoEm || item.data_vencimento || '';
        const vencimento = String(vencimentoRaw || today.iso).slice(0, 10);
        const recRaw = String(item.recorrencia || 'unica').toLowerCase();
        const recorrencia = (recRaw === 'mensal' || recRaw === 'anual') ? recRaw : 'unica';
        const rawStatus = String(item.status || 'aberta').toLowerCase();
        let status = 'aberta';
        if (rawStatus === 'paga') {
          status = 'paga';
        } else if (/^\d{4}-\d{2}-\d{2}$/.test(vencimento) && vencimento < today.iso) {
          status = 'atrasada';
        } else if (rawStatus === 'atrasada') {
          status = 'atrasada';
        }
        const pagamentosPorData = (item.pagamentosPorData && typeof item.pagamentosPorData === 'object' && !Array.isArray(item.pagamentosPorData))
          ? { ...item.pagamentosPorData }
          : {};
        if (rawStatus === 'paga' && /^\d{4}-\d{2}-\d{2}$/.test(vencimento) && !pagamentosPorData[vencimento]) {
          pagamentosPorData[vencimento] = 'paga';
        }
        return {
          id: String(item.id || `cp-${idx + 1}`),
          descricao: String(item.descricao || 'Conta a pagar').trim(),
          valor: round2(Math.abs(Number(item.valor) || 0)),
          vencimento,
          recorrencia,
          categoriaId: String(item.categoriaId || 'Outros').trim() || 'Outros',
          contaId: String(item.contaId || '').trim(),
          status,
          pagamentosPorData,
          // Resíduo 3: sem vencimento persistido, a data acima é fabricada
          // (hoje, rolante) e não pode barrar a reconciliação de compra de
          // cartão; o vínculo direto com a transação também é preservado.
          vencimentoAusente: !vencimentoRaw,
          transacaoId: String(item.transactionId || item.transacaoId || item.lancamentoId || item.txId || '').trim(),
          // Resíduo 4: preserva evidência de cartão do cadastro (era descartada)
          accountType: item.accountType || item.account_type || '',
          operationType: item.operationType || '',
          paymentMethod: item.paymentMethod || item.paymentData?.paymentMethod || '',
          billId: item.billId || item.creditCardMetadata?.billId || null,
          origem: item.origem || '',
          source: item.source || ''
        };
      });

    // 7. Orçamentos normalizados (Orcamento)
    let orcamentos = rawOrcamentos
      .filter((o) => o && typeof o === 'object' && (o.categoriaId || o.category))
      .map((o, idx) => {
        const mesRaw = String(o.mes || 'recorrente').trim();
        const mes = /^\d{4}-\d{2}$/.test(mesRaw) ? mesRaw : 'recorrente';
        return {
          id: String(o.id || `orc-${idx + 1}`),
          categoriaId: String(o.categoriaId || o.category).trim(),
          mes,
          valorLimite: round2(Math.max(0, Number(o.valorLimite ?? o.limit ?? 0)))
        };
      });
    if (orcamentos.length === 0) {
      orcamentos = Object.entries(rawBudgetsObj)
        .filter(([cat, lim]) => cat && Number(lim) > 0)
        .map(([cat, lim], idx) => ({
          id: `orc-legacy-${idx + 1}`,
          categoriaId: String(cat).trim(),
          mes: 'recorrente',
          valorLimite: round2(Number(lim))
        }));
    }

    // 8. Metas de economia normalizadas (Meta)
    const metas = rawMetas
      .filter((g) => g && typeof g === 'object' && (g.nome || g.name))
      .map((g, idx) => ({
        id: String(g.id || `meta-${idx + 1}`),
        nome: String(g.nome || g.name || 'Meta de economia').trim(),
        valorAlvo: round2(Math.max(0, Number(g.valorAlvo ?? g.target ?? g.targetAmount ?? 0))),
        valorAtual: round2(Math.max(0, Number(g.valorAtual ?? g.current ?? g.currentAmount ?? 0))),
        prazo: g.prazo ? String(g.prazo).slice(0, 10) : (g.deadline ? String(g.deadline).slice(0, 10) : ''),
        contaId: String(g.contaId || g.accountId || '').trim()
      }));

    return {
      today,
      instituicoes,
      contas,
      lancamentos,
      // Fase 3: as 4 visões do motor financeiro sobre os MESMOS
      // lançamentos normalizados que alimentam Painel e Copiloto —
      // seletor interno, não renderizado (layout intacto).
      fourViews: computeFourViews(lancamentos),
      contasPagar,
      orcamentos,
      // P2 subcategorias: o modelo carrega as categorias do usuário para
      // o rollup de orçamentos (gasto da categoria pai soma as filhas).
      userCategories: Array.isArray(store?.userCategories) ? store.userCategories : [],
      metas,
      notificationPrefs: normalizeNotificationPrefs(store?.notificationPrefs),
      notificationState: {
        readIds: Array.isArray(store?.notificationState?.readIds)
          ? Array.from(new Set(store.notificationState.readIds.map((x) => String(x)).filter(Boolean)))
          : []
      },
      gruposParcela: Array.from(gruposMap.values()),
      gruposMap,
      subscriptionPrefs: {
        ignoredKeys: Array.isArray(store?.subscriptionPrefs?.ignoredKeys)
          ? store.subscriptionPrefs.ignoredKeys.map((k) => String(k))
          : []
      },
      user: store?._user || {}
    };
  }

  // Fase 3 — 4 visões do Motor de Inteligência Financeira (interno).
  // Natureza contábil separada da categoria de consumo: usa a natureza
  // gravada na ingestão (flowNature) quando existe e deriva das flags
  // estruturais do lançamento quando não — leitura nunca reclassifica
  // nem grava nada. Valores na convenção FiFlow (rawAmount assinado).
  const FLOW_NATURES = [
    'OPERATIONAL_INCOME', 'OPERATIONAL_EXPENSE', 'INTERNAL_TRANSFER',
    'CARD_BILL_PAYMENT', 'INVESTMENT_CONTRIBUTION', 'INVESTMENT_REDEMPTION',
    'LOAN_DEBT', 'REFUND_CHARGEBACK', 'EXTRAORDINARY_EVENT'
  ];

  function flowNatureOfLancamento(l) {
    if (l.flowNature && FLOW_NATURES.includes(l.flowNature)) return l.flowNature;
    if (l.structuralNature === 'loan') return 'LOAN_DEBT';
    if (l.structuralNature === 'investment') {
      return (Number(l.rawAmount) || 0) >= 0 ? 'INVESTMENT_REDEMPTION' : 'INVESTMENT_CONTRIBUTION';
    }
    if (l.direction === 'bill_payment' || l.cat === 'Pagamento de Fatura') return 'CARD_BILL_PAYMENT';
    if (l.isYield) return 'OPERATIONAL_INCOME';
    // No modelo normalizado, investimento TAMBÉM vem com isTransfer=true
    // (isTransferTransaction) — a natureza patrimonial vence a de
    // transferência para não jogar aplicação/resgate no caixa interno.
    if (l.isInvestment) {
      return (Number(l.rawAmount) || 0) >= 0 ? 'INVESTMENT_REDEMPTION' : 'INVESTMENT_CONTRIBUTION';
    }
    if (l.isTransfer || l.tipo === 'transferencia') return 'INTERNAL_TRANSFER';
    if (/\b(estorno|chargeback|reembolso)\b/.test(foldSearchText(l.descricao || l.description || ''))) {
      return 'REFUND_CHARGEBACK';
    }
    return (Number(l.rawAmount) || 0) >= 0 ? 'OPERATIONAL_INCOME' : 'OPERATIONAL_EXPENSE';
  }

  function computeFourViews(lancamentos) {
    const v = {
      cashFlow: 0, economicResult: 0, patrimony: 0, futureCommitments: 0,
      counts: { realized: 0, scheduled: 0, pending: 0 }
    };
    for (const l of Array.isArray(lancamentos) ? lancamentos : []) {
      const amount = round2(Number(l.rawAmount) || 0);
      if (l.status !== 'efetivado') {
        v.counts.scheduled += 1;
        v.futureCommitments = round2(v.futureCommitments + amount);
        continue;
      }
      v.counts.realized += 1;
      v.cashFlow = round2(v.cashFlow + amount);
      const nature = flowNatureOfLancamento(l);
      if (nature === 'OPERATIONAL_INCOME' || nature === 'OPERATIONAL_EXPENSE'
        || nature === 'REFUND_CHARGEBACK' || nature === 'EXTRAORDINARY_EVENT') {
        v.economicResult = round2(v.economicResult + amount);
      }
      if (nature.startsWith('INVESTMENT_') || nature === 'LOAN_DEBT') {
        v.patrimony = round2(v.patrimony + amount);
      }
    }
    return v;
  }

  const DEFAULT_NOTIFICATION_PREFS = {
    lancamento_novo: { enabled: true, channel: 'app' },
    meta_gasto: { enabled: true, channel: 'app', thresholdPct: 80 },
    conta_vencer: { enabled: true, channel: 'app', leadDays: 3, consentLeadDays: 7 },
    fatura_fechando: { enabled: true, channel: 'app', leadDays: 3 },
    consentimento_expirando: { enabled: true, channel: 'app', leadDays: 7 },
    sincronizacao_erro: { enabled: true, channel: 'app' },
    relatorio_semanal: { enabled: true, channel: 'app' }
  };

  function normalizeNotificationPrefs(rawPrefs) {
    const src = rawPrefs && typeof rawPrefs === 'object' ? rawPrefs : {};
    const normChan = (v) => (v === 'email' ? 'email' : 'app');
    const clampInt = (v, min, max, fallback) => {
      const n = Math.round(Number(v));
      return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
    };
    const billLead = clampInt(src.conta_vencer?.leadDays, 1, 60, DEFAULT_NOTIFICATION_PREFS.conta_vencer.leadDays);
    const consentLead = clampInt(
      src.consentimento_expirando?.leadDays ?? src.conta_vencer?.consentLeadDays,
      1,
      60,
      DEFAULT_NOTIFICATION_PREFS.consentimento_expirando.leadDays
    );
    return {
      lancamento_novo: {
        enabled: src.lancamento_novo?.enabled !== false,
        channel: normChan(src.lancamento_novo?.channel)
      },
      meta_gasto: {
        enabled: src.meta_gasto?.enabled !== false,
        channel: normChan(src.meta_gasto?.channel),
        thresholdPct: clampInt(src.meta_gasto?.thresholdPct, 50, 100, 80)
      },
      conta_vencer: {
        enabled: src.conta_vencer?.enabled !== false,
        channel: normChan(src.conta_vencer?.channel),
        leadDays: billLead,
        consentLeadDays: consentLead
      },
      fatura_fechando: {
        enabled: src.fatura_fechando?.enabled !== false,
        channel: normChan(src.fatura_fechando?.channel || src.conta_vencer?.channel),
        leadDays: clampInt(src.fatura_fechando?.leadDays ?? billLead, 1, 60, billLead)
      },
      consentimento_expirando: {
        enabled: src.consentimento_expirando?.enabled !== false,
        channel: normChan(src.consentimento_expirando?.channel || src.conta_vencer?.channel),
        leadDays: consentLead
      },
      sincronizacao_erro: {
        enabled: src.sincronizacao_erro?.enabled !== false,
        channel: normChan(src.sincronizacao_erro?.channel)
      },
      relatorio_semanal: {
        enabled: src.relatorio_semanal?.enabled !== false,
        channel: normChan(src.relatorio_semanal?.channel)
      }
    };
  }

  function resolvePeriodoFilter(model, periodo) {
    if (periodo instanceof Set) {
      return periodo.size > 0 ? periodo : null;
    }
    if (Array.isArray(periodo)) {
      const s = new Set(periodo.filter(Boolean));
      return s.size > 0 ? s : null;
    }
    if (typeof periodo === 'string' && periodo && periodo !== 'all') {
      return new Set([periodo]);
    }
    // Padrão: último período realizado disponível (<= today.period)
    const realizedPeriods = Array.from(
      new Set(
        model.lancamentos
          .filter((l) => l.status === 'efetivado' && l.period && /^\d{4}-\d{2}$/.test(l.period) && l.period <= model.today.period)
          .map((l) => l.period)
      )
    ).sort();
    const latest = realizedPeriods[realizedPeriods.length - 1] || model.today.period;
    return new Set([latest]);
  }

  // ==================== OS 7 SELETORES OBRIGATÓRIOS (FASE 1) ====================

  function getSaldoContas(state, referenceDate) {
    const model = state?.contas ? state : buildNormalizedModel(state, referenceDate);
    return round2(
      model.contas
        .filter((c) => c.tipo !== 'cartao')
        .reduce((sum, c) => sum + (Number(c.saldo) || 0), 0)
    );
  }

  function getFaturasAbertas(state, referenceDate) {
    const model = state?.contas ? state : buildNormalizedModel(state, referenceDate);
    return round2(
      model.contas
        .filter((c) => c.tipo === 'cartao')
        .reduce((sum, c) => sum + (Number(c.faturaAberta) || 0), 0)
    );
  }

  function getPatrimonioLiquido(state, referenceDate) {
    const model = state?.contas ? state : buildNormalizedModel(state, referenceDate);
    return round2(getSaldoContas(model, referenceDate) - getFaturasAbertas(model, referenceDate));
  }

  function getReceitaMes(state, periodo, referenceDate) {
    const model = state?.lancamentos ? state : buildNormalizedModel(state, referenceDate);
    const periodSet = resolvePeriodoFilter(model, periodo);
    return round2(
      model.lancamentos
        .filter((l) => l.status === 'efetivado' && l.tipo === 'receita' && !l.isTransfer && (!periodSet || periodSet.has(l.period)))
        .reduce((sum, l) => sum + (Number(l.valor) || 0), 0)
    );
  }

  function getDespesaMes(state, periodo, referenceDate) {
    const model = state?.lancamentos ? state : buildNormalizedModel(state, referenceDate);
    const periodSet = resolvePeriodoFilter(model, periodo);
    return round2(
      model.lancamentos
        .filter((l) => l.status === 'efetivado' && l.tipo === 'despesa' && !l.isTransfer && (!periodSet || periodSet.has(l.period)))
        .reduce((sum, l) => sum + (Number(l.valor) || 0), 0)
    );
  }

  function getEconomiaMes(state, periodo, referenceDate) {
    const model = state?.lancamentos ? state : buildNormalizedModel(state, referenceDate);
    return round2(getReceitaMes(model, periodo, referenceDate) - getDespesaMes(model, periodo, referenceDate));
  }

  function getContagemInstituicoes(state, referenceDate) {
    const model = state?.instituicoes ? state : buildNormalizedModel(state, referenceDate);
    let conectadasOpenFinance = model.instituicoes.filter(
      (i) => i.origem === 'open_finance' && i.status === 'ativo'
    ).length;
    const openFinanceTotal = model.instituicoes.filter((i) => i.origem === 'open_finance').length;
    const manuais = model.instituicoes.filter((i) => i.origem === 'manual').length;
    const openFinanceContas = model.contas.filter((c) => c.origem === 'open_finance');
    if (conectadasOpenFinance === 0 && openFinanceContas.length > 0) {
      conectadasOpenFinance = new Set(
        openFinanceContas.map((c) => String(c.instituicaoId || c.bankLabel || c.nome || 'open_finance'))
      ).size;
    }
    // Conta conectada = origem open_finance com status ativo. Conta manual nunca entra nessa contagem.
    const contasConectadas = model.contas.filter(
      (c) => c.origem === 'open_finance' && (c.instituicaoAtiva || c.isOpenFinance)
    ).length;
    const contasManuais = model.contas.filter((c) => c.origem === 'manual').length;
    const lancamentosEfetivados = model.lancamentos.filter((l) => l.status === 'efetivado').length;
    const lancamentosPrevistos = model.lancamentos.filter((l) => l.status === 'previsto').length;

    return {
      conectadasOpenFinance,
      openFinanceTotal,
      manuais,
      totalInstituicoes: model.instituicoes.length,
      contasConectadas,
      contasManuais,
      totalContas: model.contas.length,
      bancosContas: model.contas.filter((c) => c.tipo !== 'cartao').length,
      cartoes: model.contas.filter((c) => c.tipo === 'cartao').length,
      lancamentosEfetivados,
      lancamentosPrevistos,
      totalLancamentos: model.lancamentos.length,
      lancamentosLabel: buildLancamentosCountLabel(
        lancamentosEfetivados, model.lancamentos.length, lancamentosPrevistos)
    };
  }

  // ==================== SELETORES DERIVADOS PARA UI ====================

  function selectWalletSummary(state, referenceDate) {
    const model = state?.contas ? state : buildNormalizedModel(state, referenceDate);
    const counts = getContagemInstituicoes(model, referenceDate);
    return {
      netWorth: getPatrimonioLiquido(model, referenceDate),
      availableInAccounts: getSaldoContas(model, referenceDate),
      openBillsTotal: getFaturasAbertas(model, referenceDate),
      bankAccountsCount: counts.bancosContas,
      cardsCount: counts.cartoes,
      totalAccounts: counts.totalContas
    };
  }

  function selectWalletAccountItems(state, referenceDate) {
    const model = state?.contas ? state : buildNormalizedModel(state, referenceDate);
    return model.contas.map((c) => ({
      ...c,
      txCount: c.realizedTxCount
    }));
  }

  function selectWalletCarouselAccounts(state, referenceDate) {
    const items = selectWalletAccountItems(state, referenceDate);
    const creditCards = items
      .filter((a) => a.tipo === 'cartao')
      .sort((a, b) => {
        const aHas = a.dueInfo?.hasDueDate;
        const bHas = b.dueInfo?.hasDueDate;
        if (aHas && bHas) {
          if (a.dueInfo.daysUntilDue !== b.dueInfo.daysUntilDue) {
            return a.dueInfo.daysUntilDue - b.dueInfo.daysUntilDue;
          }
          return b.faturaAberta - a.faturaAberta;
        }
        if (aHas !== bHas) return aHas ? -1 : 1;
        return b.faturaAberta - a.faturaAberta;
      });
    const bankAccounts = items.filter((a) => a.tipo !== 'cartao');
    return [...creditCards, ...bankAccounts];
  }

  function selectUpcomingBills30Days(state, referenceDate) {
    const model = state?.contas ? state : buildNormalizedModel(state, referenceDate);
    const today = model.today || getTodayParts(referenceDate);
    const items = selectWalletAccountItems(model, referenceDate);
    return items
      .filter((a) => a.tipo === 'cartao')
      .map((a) => {
        const faturaAtual = getFaturaAtualCartao(model, a.id, referenceDate);
        const faturaDueISO = saneDueDateParts(faturaAtual?.vencimento, referenceDate, -1825, 92)?.iso || null;
        // Fonte única: dueInfo decide se há vencimento derivável; sem ele,
        // não inventar data pelo ciclo (mesma regra da lista da Carteira).
        const dueISO = (a.dueInfo && !a.dueInfo.hasDueDate)
          ? null
          : (faturaDueISO || a.dueInfo?.dueDateISO || null);
        let days = a.dueInfo?.daysUntilDue;
        if (dueISO) {
          const diff = diffIsoDays(dueISO, today.iso);
          if (diff !== null) days = diff;
        }
        const amount = round2(faturaAtual?.total ?? a.faturaAberta ?? 0);
        return { a, dueISO, days, amount };
      })
      .filter(({ a, dueISO, days, amount }) => {
        if (!dueISO || days === null || days === undefined) return amount > 0;
        return (days >= 0 && days <= 30) || (amount > 0 && days >= -5 && days <= 35);
      })
      .sort((x, y) => (x.days ?? 999) - (y.days ?? 999))
      .map(({ a, dueISO, days, amount }) => ({
        accountId: a.id,
        name: a.nome,
        bankLabel: a.bankLabel,
        color: a.color || '#FF7A00',
        originLabel: a.originLabel,
        isOpenFinance: a.isOpenFinance,
        amount,
        dueDateISO: dueISO,
        dueDateFormatted: dueISO ? formatIsoDateBR(dueISO) : (a.dueInfo?.dueDateFormatted || 'Não informado'),
        daysUntilDue: days ?? 0,
        creditLimit: a.limite,
        hasUsableLimit: a.hasUsableLimit,
        limitUsedPct: a.limitUsedPct
      }));
  }

  function selectOpenFinanceInstitutions(state, referenceDate) {
    const model = state?.instituicoes ? state : buildNormalizedModel(state, referenceDate);
    return model.instituicoes.map((inst) => {
      const rawLinkedAccounts = model.contas.filter((c) => c.instituicaoId === inst.id);
      const isManual = inst.origem === 'manual';
      const hasError = inst.status === 'erro';
      const totalBalance = round2(
        rawLinkedAccounts.filter((a) => a.tipo !== 'cartao').reduce((s, a) => s + (Number(a.saldo) || 0), 0)
      );
      const openBillsTotal = round2(
        rawLinkedAccounts.filter((a) => a.tipo === 'cartao').reduce((s, a) => s + (Number(a.faturaAberta) || 0), 0)
      );
      const dataUpdatedAt = sanitizeSyncTimestamp(inst.ultimaSync, referenceDate);
      const refMs = (referenceDate instanceof Date ? referenceDate : new Date()).getTime();
      const dataAgeHours = dataUpdatedAt ? (refMs - new Date(dataUpdatedAt).getTime()) / 3600000 : null;
      const isStale = !isManual && (hasError || dataAgeHours === null || dataAgeHours > 48);
      // Status por item (conta/cartão): mesmo item Pluggy da instituição,
      // com o recorte real de cada conta. semDatas NÃO usa dueInfo: o motor
      // deriva vencimento com dia padrão (10) quando o banco não informa
      // datas, então o sinal honesto de "cartão sem datas" é a ausência
      // das datas reais da Pluggy (creditData balanceDueDate/
      // balanceCloseDate) e de dia de fechamento/vencimento na conta.
      const itemStatus = isManual ? null : resolvePluggyItemStatus({
        pluggyStatus: inst.pluggyStatus,
        connectionStatus: inst.connectionStatus,
        status: inst.status,
        hasError,
        lastError: inst.ultimoErro,
        isStale
      });
      const linkedAccounts = rawLinkedAccounts.map((a) => ({
        ...a,
        itemStatus,
        semDatas: a.tipo === 'cartao'
          && !a.balanceDueDate && !a.balanceCloseDate
          && !(a.dueDay ?? a.diaVencimento) && !(a.closingDay ?? a.diaFechamento)
      }));
      return {
        id: inst.id,
        itemId: inst.itemId,
        bankName: inst.nome,
        isManual,
        origem: inst.origem,
        originLabel: isManual ? 'Manual' : 'Open Finance',
        status: inst.status,
        statusLabel: isManual ? 'Manual' : (isStale ? 'Desatualizado' : (inst.status === 'pendente' ? 'Sincronizando' : 'Conectado')),
        pluggyStatus: inst.pluggyStatus || null,
        connectionStatus: inst.connectionStatus || null,
        itemStatus,
        missionStatus: isManual ? null : resolveMissionConnectionStatus({
          itemStatus,
          connectionStatus: inst.connectionStatus,
          referenceDate
        }),
        hasError,
        lastSyncAt: dataUpdatedAt,
        dataUpdatedAt,
        lastAttemptAt: sanitizeSyncTimestamp(inst.ultimaTentativaSync, referenceDate),
        isStale,
        dataAgeHours: dataAgeHours === null ? null : round2(dataAgeHours),
        lastSyncFormatted: isManual
          ? 'Sem sincronização automática'
          : formatDateTimeBR(sanitizeSyncTimestamp(inst.ultimaSync, referenceDate)),
        expiresAt: inst.consentimentoExpiraEm,
        expiresFormatted: isManual
          ? 'Não aplicável (conta manual)'
          : (inst.consentimentoExpiraEm ? formatIsoDateBR(inst.consentimentoExpiraEm) : 'Não informada pelo banco'),
        lastError: inst.ultimoErro,
        primaryColor: inst.primaryColor,
        logoUrl: inst.logoUrl,
        linkedAccounts,
        totalBalance,
        openBillsTotal
      };
    });
  }

  function selectHeaderSubtitle(state, referenceDate) {
    const model = state?.instituicoes ? state : buildNormalizedModel(state, referenceDate);
    const counts = getContagemInstituicoes(model, referenceDate);
    const email = model.user?.email || '';
    if (counts.totalInstituicoes > 0 || counts.totalContas > 0) {
      const bankTxt = counts.conectadasOpenFinance === 1 ? 'banco conectado' : 'bancos conectados';
      const accTxt = counts.contasConectadas === 1 ? 'conta conectada' : 'contas conectadas';
      if (counts.manuais > 0) {
        return `${counts.conectadasOpenFinance} ${bankTxt} (${counts.contasConectadas} ${accTxt}) • ${counts.manuais} manual`;
      }
      return `${counts.conectadasOpenFinance} ${bankTxt} • ${counts.contasConectadas} ${accTxt}`;
    }
    return email || 'Conta Pessoal';
  }

  function diffIsoDays(targetIso, fromIso) {
    const a = String(targetIso || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const b = String(fromIso || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!a || !b) return null;
    const msA = buildUtcDayMs(Number(a[1]), Number(a[2]), Number(a[3]));
    const msB = buildUtcDayMs(Number(b[1]), Number(b[2]), Number(b[3]));
    return Math.round((msA - msB) / 86400000);
  }

  function addDaysToIso(isoDate, deltaDays) {
    const m = String(isoDate || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return isoDate;
    const d = new Date(buildUtcDayMs(Number(m[1]), Number(m[2]), Number(m[3])) + (Number(deltaDays) || 0) * 86400000);
    return d.toISOString().slice(0, 10);
  }

  function getIsoWeekKey(isoDate) {
    const m = String(isoDate || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return String(isoDate || '').slice(0, 10);
    const d = new Date(buildUtcDayMs(Number(m[1]), Number(m[2]), Number(m[3])));
    const dayNum = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
    return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
  }

  function getNotificacoes(state, referenceDate) {
    const model = (state?.lancamentos && state?.notificationPrefs)
      ? state
      : buildNormalizedModel(state, referenceDate);
    const todayIso = model.today.iso;
    const prefs = normalizeNotificationPrefs(model.notificationPrefs);
    const readSet = new Set((model.notificationState?.readIds || []).map((x) => String(x)));
    const items = [];

    const pushItem = (entry) => {
      if (!entry || !entry.id) return;
      // Regra inviolável: nunca gerar notificação com data futura
      const d = String(entry.dateStr || todayIso).slice(0, 10);
      if (d > todayIso) return;
      items.push({
        ...entry,
        dateStr: d,
        read: readSet.has(String(entry.id)),
        channel: prefs[entry.type]?.channel || 'app'
      });
    };

    // 1. Erros de sincronização Open Finance (status saudável nunca gera notificação)
    if (prefs.sincronizacao_erro.enabled) {
      for (const inst of model.instituicoes || []) {
        if (inst.origem !== 'open_finance') continue;
        const hasErr = inst.status === 'erro' || Boolean(inst.ultimoErro);
        if (!hasErr) continue;
        const errText = inst.ultimoErro || 'Falha ao sincronizar conexão bancária.';
        pushItem({
          id: `sincronizacao_erro:${inst.id}:${errText.slice(0, 32)}`,
          type: 'sincronizacao_erro',
          typeLabel: 'Erro de sincronização',
          title: `Erro ao sincronizar ${inst.nome}`,
          subtitle: errText,
          dateStr: todayIso,
          color: '#EF4444',
          href: 'integrations.html',
          severity: 1
        });
      }
    }

    // 2. Consentimento Open Finance expirando ou expirado (N dias antes, padrão 7)
    if (prefs.consentimento_expirando.enabled) {
      const leadDays = prefs.consentimento_expirando.leadDays;
      for (const inst of model.instituicoes || []) {
        if (inst.origem !== 'open_finance' || !inst.consentimentoExpiraEm) continue;
        const expIso = String(inst.consentimentoExpiraEm).slice(0, 10);
        const daysLeft = diffIsoDays(expIso, todayIso);
        if (daysLeft === null || daysLeft > leadDays) continue;
        const whenTxt = daysLeft < 0
          ? `Consentimento expirado em ${formatIsoDateBR(expIso)}`
          : (daysLeft === 0
            ? 'Consentimento expira hoje'
            : (daysLeft === 1 ? 'Consentimento expira em 1 dia' : `Consentimento expira em ${daysLeft} dias`));
        pushItem({
          id: `consentimento_expirando:${inst.id}:${expIso}`,
          type: 'consentimento_expirando',
          typeLabel: 'Consentimento Open Finance',
          title: `Renove a autorização com ${inst.nome}`,
          subtitle: `${whenTxt} (${formatIsoDateBR(expIso)})`,
          dateStr: todayIso,
          color: daysLeft <= 0 ? '#EF4444' : '#F59E0B',
          href: 'integrations.html',
          severity: 1
        });
      }
    }

    // 3. Metas de gasto (orçamentos atingindo limite configurado e/ou 100%)
    if (prefs.meta_gasto.enabled) {
      const thresholdPct = prefs.meta_gasto.thresholdPct || 80;
      const budgets = selectOrcamentosMes(model, model.today.period, referenceDate);
      for (const b of budgets) {
        if (b.valorLimite <= 0 || b.percentual < thresholdPct) continue;
        if (b.percentual >= 100) {
          pushItem({
            id: `meta_gasto:${model.today.period}:${b.categoriaId}:100`,
            type: 'meta_gasto',
            typeLabel: 'Meta de gasto',
            title: `Orçamento estourado em ${b.categoriaId}`,
            subtitle: `Você atingiu ${b.percentual.toFixed(0)}% (${formatBRLInline(b.gasto)} de ${formatBRLInline(b.valorLimite)})`,
            dateStr: todayIso,
            color: '#EF4444',
            href: 'budgets.html',
            severity: 1
          });
        } else {
          pushItem({
            id: `meta_gasto:${model.today.period}:${b.categoriaId}:${thresholdPct}`,
            type: 'meta_gasto',
            typeLabel: 'Meta de gasto',
            title: `Orçamento perto do limite em ${b.categoriaId}`,
            subtitle: `Você atingiu ${b.percentual.toFixed(0)}% (${formatBRLInline(b.gasto)} de ${formatBRLInline(b.valorLimite)})`,
            dateStr: todayIso,
            color: '#F59E0B',
            href: 'budgets.html',
            severity: 2
          });
        }
      }
    }

    // 4. Contas a pagar próximas do vencimento ou atrasadas (N dias antes, padrão 3)
    if (prefs.conta_vencer.enabled) {
      const leadDays = prefs.conta_vencer.leadDays;
      const occs = getContasPagarOcorrencias(model, { monthsAhead: 2 }, referenceDate);
      for (const occ of occs) {
        if (occ.status === 'paga') continue;
        const daysLeft = diffIsoDays(occ.vencimento, todayIso);
        if (daysLeft === null || daysLeft > leadDays) continue;
        const whenTxt = daysLeft < 0
          ? `Atrasada há ${Math.abs(daysLeft)} ${Math.abs(daysLeft) === 1 ? 'dia' : 'dias'}`
          : (daysLeft === 0
            ? 'Vence hoje'
            : (daysLeft === 1 ? 'Vence amanhã' : `Vence em ${daysLeft} dias`));
        pushItem({
          id: `conta_vencer:${occ.occurrenceId}`,
          type: 'conta_vencer',
          typeLabel: 'Conta a vencer',
          title: `${occ.descricao} (${whenTxt})`,
          subtitle: `${formatBRLInline(occ.valor)} • Vencimento ${formatIsoDateBR(occ.vencimento)}`,
          dateStr: todayIso,
          color: daysLeft < 0 ? '#EF4444' : '#F59E0B',
          href: 'bills.html',
          severity: daysLeft < 0 ? 1 : 2
        });
      }
    }

    // 5. Fatura de cartão fechando em breve (N dias antes, padrão 3)
    if (prefs.fatura_fechando.enabled) {
      const leadDays = prefs.fatura_fechando.leadDays;
      const faturas = getTodasFaturas(model, referenceDate);
      for (const fat of faturas) {
        if (fat.status !== 'aberta' || fat.total <= 0 || !fat.fechamento) continue;
        const daysToClose = diffIsoDays(fat.fechamento, todayIso);
        if (daysToClose === null || daysToClose < 0 || daysToClose > leadDays) continue;
        const whenTxt = daysToClose === 0
          ? 'Fecha hoje'
          : (daysToClose === 1 ? 'Fecha amanhã' : `Fecha em ${daysToClose} dias`);
        pushItem({
          id: `fatura_fechando:${fat.cartaoId}:${fat.mes}`,
          type: 'fatura_fechando',
          typeLabel: 'Fatura fechando',
          title: `Fatura ${fat.cartaoNome} fechando em breve`,
          subtitle: `${whenTxt} (${formatIsoDateBR(fat.fechamento)}) • Parcial: ${formatBRLInline(fat.total)}`,
          dateStr: todayIso,
          color: '#F59E0B',
          href: 'my-wallet.html',
          severity: 2
        });
      }
    }

    // 6. Novos lançamentos (apenas efetivados e nunca com data futura)
    if (prefs.lancamento_novo.enabled) {
      const realized = (model.lancamentos || [])
        .filter((l) => l.status === 'efetivado' && l.data && l.data <= todayIso)
        .sort((a, b) => String(b.data).localeCompare(String(a.data)));
      for (const tx of realized.slice(0, 15)) {
        pushItem({
          id: `lancamento_novo:${tx.id}`,
          type: 'lancamento_novo',
          typeLabel: 'Novo lançamento',
          tx,
          title: tx.descricao,
          bankName: tx.bankName,
          dateStr: tx.data,
          signedDisplayAmount: tx.signedDisplayAmount,
          subtitle: `${tx.bankName} • ${formatIsoDateBR(tx.data)}`,
          color: tx.signedDisplayAmount >= 0 ? '#16A34A' : '#F97316',
          href: 'transaction.html',
          severity: 3
        });
      }
    }

    // 7. Relatório semanal (últimos 7 dias efetivados)
    if (prefs.relatorio_semanal.enabled) {
      const minWeekIso = addDaysToIso(todayIso, -6);
      const weekTxs = (model.lancamentos || []).filter(
        (l) => l.status === 'efetivado' && !l.isTransfer && l.data && l.data >= minWeekIso && l.data <= todayIso
      );
      if (weekTxs.length > 0) {
        const weekIn = round2(weekTxs.filter((l) => l.tipo === 'receita').reduce((s, l) => s + l.valor, 0));
        const weekOut = round2(weekTxs.filter((l) => l.tipo === 'despesa').reduce((s, l) => s + l.valor, 0));
        const weekKey = getIsoWeekKey(todayIso);
        pushItem({
          id: `relatorio_semanal:${weekKey}`,
          type: 'relatorio_semanal',
          typeLabel: 'Relatório semanal',
          title: `Resumo semanal (${formatIsoDateBR(minWeekIso)} a ${formatIsoDateBR(todayIso)})`,
          subtitle: `Entradas: ${formatBRLInline(weekIn)} • Saídas: ${formatBRLInline(weekOut)}`,
          summaryIncome: weekIn,
          summaryExpense: weekOut,
          dateStr: todayIso,
          color: '#22C55E',
          href: 'index.html',
          severity: 4
        });
      }
    }

    return items.sort((a, b) => {
      if (a.read !== b.read) return a.read ? 1 : -1;
      const dateCmp = String(b.dateStr).localeCompare(String(a.dateStr));
      if (dateCmp !== 0) return dateCmp;
      return (a.severity || 5) - (b.severity || 5);
    });
  }

  function getNotificacoesUnreadCount(state, referenceDate) {
    return getNotificacoes(state, referenceDate).filter((n) => !n.read).length;
  }

  function clampIsoDay(year, month, targetDay) {
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const day = Math.min(Math.max(1, Number(targetDay) || 1), lastDay);
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  function addMonthsToPeriod(periodStr, monthsToAdd) {
    const m = String(periodStr || '').match(/^(\d{4})-(\d{2})$/);
    if (!m) return periodStr;
    const baseTotal = Number(m[1]) * 12 + (Number(m[2]) - 1) + Number(monthsToAdd || 0);
    const y = Math.floor(baseTotal / 12);
    const mo = (baseTotal % 12) + 1;
    return `${y}-${String(mo).padStart(2, '0')}`;
  }

  function addMonthsClamped(isoDate, monthsToAdd) {
    const m = String(isoDate || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return isoDate;
    const origDay = Number(m[3]);
    const totalMonths = Number(m[1]) * 12 + (Number(m[2]) - 1) + Number(monthsToAdd || 0);
    const y = Math.floor(totalMonths / 12);
    const mo = (totalMonths % 12) + 1;
    return clampIsoDay(y, mo, origDay);
  }

  function addYearsClamped(isoDate, yearsToAdd) {
    const m = String(isoDate || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return isoDate;
    return clampIsoDay(Number(m[1]) + Number(yearsToAdd || 0), Number(m[2]), Number(m[3]));
  }

  function formatBRLInline(val) {
    const num = Number(val) || 0;
    try {
      return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(num);
    } catch {
      return `R$ ${num.toFixed(2).replace('.', ',')}`;
    }
  }

  function resolveContaPagarOccurrenceStatus(item, occDate, todayIso) {
    const perDate = item.pagamentosPorData && item.pagamentosPorData[occDate];
    if (perDate === 'paga') return 'paga';
    if (perDate === 'aberta') {
      return occDate < todayIso ? 'atrasada' : 'aberta';
    }
    if (occDate === item.vencimento && item.status === 'paga') return 'paga';
    return occDate < todayIso ? 'atrasada' : 'aberta';
  }

  function getContasPagarOcorrencias(state, options = {}, referenceDate) {
    const model = (state?.today && state?.contasPagar) ? state : buildNormalizedModel(state, referenceDate);
    const monthsAhead = Number.isFinite(Number(options.monthsAhead)) ? Number(options.monthsAhead) : 12;
    const todayIso = model.today.iso;
    const maxPeriod = addMonthsToPeriod(model.today.period, monthsAhead);
    const contaById = new Map((model.contas || []).map((c) => [String(c.id), c]));
    const ocorrencias = [];

    for (const item of model.contasPagar || []) {
      const m = String(item.vencimento || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!m) continue;
      const conta = item.contaId ? contaById.get(String(item.contaId)) : null;
      const contaNome = conta ? conta.nome : 'Sem conta vinculada';

      if (item.recorrencia === 'mensal') {
        for (let step = 0; step < 48; step++) {
          const occDate = addMonthsClamped(item.vencimento, step);
          const occPeriod = occDate.slice(0, 7);
          if (step >= monthsAhead && occPeriod > maxPeriod) break;
          const occStatus = resolveContaPagarOccurrenceStatus(item, occDate, todayIso);
          ocorrencias.push({
            occurrenceId: `${item.id}::${occDate}`,
            contaPagarId: item.id,
            id: item.id,
            descricao: item.descricao,
            valor: item.valor,
            vencimento: occDate,
            periodo: occPeriod,
            recorrencia: item.recorrencia,
            categoriaId: item.categoriaId,
            contaId: item.contaId,
            contaNome,
            status: occStatus,
            isBaseOccurrence: occDate === item.vencimento
          });
          if (occPeriod >= maxPeriod && step + 1 >= monthsAhead) break;
        }
      } else if (item.recorrencia === 'anual') {
        const maxYear = model.today.year + 2;
        for (let step = 0; step < 10; step++) {
          const occDate = addYearsClamped(item.vencimento, step);
          const occYear = Number(occDate.slice(0, 4));
          if (step > 0 && occYear > maxYear) break;
          const occStatus = resolveContaPagarOccurrenceStatus(item, occDate, todayIso);
          ocorrencias.push({
            occurrenceId: `${item.id}::${occDate}`,
            contaPagarId: item.id,
            id: item.id,
            descricao: item.descricao,
            valor: item.valor,
            vencimento: occDate,
            periodo: occDate.slice(0, 7),
            recorrencia: item.recorrencia,
            categoriaId: item.categoriaId,
            contaId: item.contaId,
            contaNome,
            status: occStatus,
            isBaseOccurrence: occDate === item.vencimento
          });
        }
      } else {
        const occStatus = resolveContaPagarOccurrenceStatus(item, item.vencimento, todayIso);
        ocorrencias.push({
          occurrenceId: `${item.id}::${item.vencimento}`,
          contaPagarId: item.id,
          id: item.id,
          descricao: item.descricao,
          valor: item.valor,
          vencimento: item.vencimento,
          periodo: item.vencimento.slice(0, 7),
          recorrencia: 'unica',
          categoriaId: item.categoriaId,
          contaId: item.contaId,
          contaNome,
          status: occStatus,
          isBaseOccurrence: true
        });
      }
    }

    // Pagamentos de fatura já lançados no extrato (qualquer conta/categoria):
    // são a evidência para reconciliar contas a pagar duplicadas de cartão.
    const settlementTxs = (model.lancamentos || []).filter((l) => l.status === 'efetivado'
      && isCardBillPaymentText(l.descricao || l.description, l.categoriaId || l.cat));
    // Compras individuais já lançadas no cartão (evidência para reconciliar
    // contas a pagar duplicadas de compra no cartão), indexadas por valor.
    // Estrutural (resíduo 3): conta de crédito, billId ou operationType de
    // cartão provam a compra — sem exigir tipo/status/flag ideais do
    // lançamento (estorno, pendente, operationType "CREDIT_CARD" do Pluggy
    // ou conta duplicada não classificada também contam). Pagamento de
    // fatura nunca é compra individual.
    const cardPurchasesByValor = new Map();
    const cardPurchaseIds = new Set();
    for (const l of model.lancamentos || []) {
      if (!isCardPurchaseTx(l, contaById)) continue;
      if (isCardBillPaymentText(l.descricao || l.description, l.categoriaId || l.cat)) continue;
      if (!(round2(l.valor) > 0)) continue;
      cardPurchaseIds.add(String(l.id));
      if (l.pluggyTransactionId) cardPurchaseIds.add(String(l.pluggyTransactionId));
      const keys = [Math.round(round2(l.valor) * 100)];
      const totalParcelas = Number(l.totalInstallments) || 0;
      if (totalParcelas > 1) keys.push(Math.round(round2(l.valor * totalParcelas) * 100));
      for (const key of keys) {
        if (!cardPurchasesByValor.has(key)) cardPurchasesByValor.set(key, []);
        cardPurchasesByValor.get(key).push(l);
      }
    }
    // Despesas já lançadas no extrato (qualquer conta): evidência de
    // lançamento/pagamento para o fallback do resíduo 4. Receita,
    // transferência e pagamento de fatura não contam.
    const launchedExpensesByValor = new Map();
    for (const l of model.lancamentos || []) {
      // Órfã (conta removida): compra de cartão de crédito sem prova de
      // crédito (só operationType CARTAO) tem amount positivo e a
      // normalização a classifica como receita sem a conta — continua sendo
      // evidência de compra lançada para a reconciliação.
      const orphanTx = !contaById.has(String(l.contaId || ''));
      if ((l.tipo !== 'despesa' && !orphanTx) || l.status !== 'efetivado' || l.isTransfer) continue;
      if (isCardBillPaymentText(l.descricao || l.description, l.categoriaId || l.cat)) continue;
      if (!(round2(l.valor) > 0)) continue;
      const key = Math.round(round2(l.valor) * 100);
      if (!launchedExpensesByValor.has(key)) launchedExpensesByValor.set(key, []);
      launchedExpensesByValor.get(key).push(l);
    }
    const itemById = new Map((model.contasPagar || []).map((cp) => [String(cp.id), cp]));

    const filterPeriodo = options.periodo && options.periodo !== 'all' ? String(options.periodo) : null;
    const filterCat = options.categoriaId && options.categoriaId !== 'all' ? String(options.categoriaId) : null;
    const filterStatus = options.status && options.status !== 'all' ? String(options.status) : null;
    const filterSearch = String(options.search || '').trim().toLowerCase();

    return ocorrencias
      .filter((o) => {
        if (isSettledCardBillDuplicate(itemById.get(String(o.contaPagarId)), o.vencimento, todayIso, settlementTxs, o.contaId ? contaById.get(String(o.contaId)) : null)) return false;
        if (isIndividualCardPurchaseDuplicate(itemById.get(String(o.contaPagarId)), o.vencimento, cardPurchasesByValor, cardPurchaseIds, launchedExpensesByValor, o.status)) return false;
        if (isProjectedOccurrenceWithoutRealObligation(itemById.get(String(o.contaPagarId)), o.vencimento, o.status)) return false;
        if (filterPeriodo && o.periodo !== filterPeriodo) return false;
        if (filterCat && o.categoriaId !== filterCat) return false;
        if (filterStatus && o.status !== filterStatus) return false;
        if (filterSearch) {
          const hay = `${o.descricao} ${o.categoriaId} ${o.contaNome}`.toLowerCase();
          if (!hay.includes(filterSearch)) return false;
        }
        return true;
      })
      .sort((a, b) => String(a.vencimento).localeCompare(String(b.vencimento)) || a.descricao.localeCompare(b.descricao));
  }

  function selectContasPagarKPIs(state, periodo, referenceDate) {
    const model = (state?.today && state?.contasPagar) ? state : buildNormalizedModel(state, referenceDate);
    const targetPeriodo = periodo && periodo !== 'all' ? String(periodo) : (periodo === 'all' ? null : model.today.period);
    const allOcc = getContasPagarOcorrencias(model, { monthsAhead: 12 }, referenceDate);
    const inPeriod = targetPeriodo ? allOcc.filter((o) => o.periodo === targetPeriodo) : allOcc;

    const openItems = inPeriod.filter((o) => o.status === 'aberta' || o.status === 'atrasada');
    const paidItems = inPeriod.filter((o) => o.status === 'paga');
    const overdueItems = inPeriod.filter((o) => o.status === 'atrasada');

    // Coerência KPI × lista: a lista mistura contas cadastradas com sugestões
    // previstas (Open Finance). Prevista ABERTA é só sugestão — nunca entra em
    // aPagar/atrasadas sem confirmação. Já a prevista PAGA exibida na lista é
    // pagamento observado no extrato neste mês; incluí-la no KPI "Pago" faz o
    // KPI bater com as linhas "Paga" da lista (antes: Pago R$ 0 com "Escola —
    // Paga" na lista). Ao confirmar a sugestão ela vira conta cadastrada e sai
    // da detecção, sem dupla contagem.
    let predictedPaidItems = [];
    if (!targetPeriodo || targetPeriodo === model.today.period) {
      predictedPaidItems = detectRecurringBillsForecast(model, { activePeriod: model.today.period }, referenceDate)
        .filter((pb) => pb.status === 'paga');
    }

    return {
      periodo: targetPeriodo || 'all',
      aPagarNoMes: round2(openItems.reduce((s, o) => s + o.valor, 0)),
      pago: round2(paidItems.reduce((s, o) => s + o.valor, 0) + predictedPaidItems.reduce((s, o) => s + o.valor, 0)),
      atrasadas: round2(overdueItems.reduce((s, o) => s + o.valor, 0)),
      openCount: openItems.length,
      paidCount: paidItems.length + predictedPaidItems.length,
      overdueCount: overdueItems.length
    };
  }

  function resolveCardClosingAndDueDays(acc) {
    let diaVencimento = Number(acc?.diaVencimento ?? acc?.dueDay);
    if (!Number.isFinite(diaVencimento) || diaVencimento < 1 || diaVencimento > 31) {
      const mDue = String(acc?.balanceDueDate || '').slice(0, 10).match(/^\d{4}-\d{2}-(\d{2})$/);
      diaVencimento = mDue ? Number(mDue[1]) : 10;
    }
    let diaFechamento = Number(acc?.diaFechamento ?? acc?.closingDay);
    if (!Number.isFinite(diaFechamento) || diaFechamento < 1 || diaFechamento > 31) {
      const mClose = String(acc?.balanceCloseDate || '').slice(0, 10).match(/^\d{4}-\d{2}-(\d{2})$/);
      if (mClose) {
        diaFechamento = Number(mClose[1]);
      } else {
        diaFechamento = ((diaVencimento - 7 + 30) % 30) || 30;
      }
    }
    return { diaFechamento, diaVencimento };
  }

  function getCyclePeriodForDate(isoDate, diaFechamento) {
    const m = String(isoDate || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    const ym = `${m[1]}-${m[2]}`;
    const d = Number(m[3]);
    return d <= diaFechamento ? ym : addMonthsToPeriod(ym, 1);
  }

  function buildCycleClosingAndDueDates(cycleMes, diaFechamento, diaVencimento) {
    const m = String(cycleMes || '').match(/^(\d{4})-(\d{2})$/);
    if (!m) return { fechamento: '', vencimento: '' };
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const fechamento = clampIsoDay(y, mo, diaFechamento);
    const duePeriod = diaVencimento >= diaFechamento ? cycleMes : addMonthsToPeriod(cycleMes, 1);
    const md = duePeriod.match(/^(\d{4})-(\d{2})$/);
    const vencimento = clampIsoDay(Number(md[1]), Number(md[2]), diaVencimento);
    return { fechamento, vencimento };
  }

  function getFaturasCartao(state, cartaoId, referenceDate) {
    const model = state?.contas ? state : buildNormalizedModel(state, referenceDate);
    const acc = (model.contas || []).find((c) => String(c.id) === String(cartaoId) && c.tipo === 'cartao');
    if (!acc) return [];

    const today = model.today;
    const { diaFechamento, diaVencimento } = resolveCardClosingAndDueDays(acc);
    const currentCycleMes = getCyclePeriodForDate(today.iso, diaFechamento) || today.period;

    const cardLancamentos = (model.lancamentos || []).filter((l) => String(l.contaId) === String(acc.id));
    const purchasesByMes = new Map();
    const paidMonths = new Set();

    // Faturas explícitas vindas do Open Finance (/bills) mapeadas antes de agrupar transações
    const ofBillsByMes = new Map();
    const billIdToMes = new Map();
    const rawOfBills = Array.isArray(acc.bills)
      ? acc.bills
      : (acc.currentBill ? [acc.currentBill] : []);
    for (const b of rawOfBills) {
      if (!b || typeof b !== 'object') continue;
      // Datas absurdas da fonte (ex.: vencimento em 2027) são rejeitadas e a
      // fatura usa o ciclo calculado; fatura com mês absurdo é ignorada.
      const dueIso = saneDueDateParts(b.dueDate || b.vencimento, referenceDate, -1825, 92)?.iso || '';
      const closeIso = saneDueDateParts(b.billClosingDate || b.closeDate || b.fechamento, referenceDate, -1825, 62)?.iso || '';
      const mes = String(b.mes || dueIso.slice(0, 7) || closeIso.slice(0, 7) || '');
      if (!/^\d{4}-\d{2}$/.test(mes)) continue;
      if (mes < addMonthsToPeriod(today.period, -60) || mes > addMonthsToPeriod(today.period, 3)) continue;
      if (b.id) billIdToMes.set(String(b.id), mes);
      ofBillsByMes.set(mes, {
        mes,
        fechamento: closeIso || null,
        vencimento: dueIso || null,
        total: b.totalAmount !== undefined ? round2(Math.max(0, Number(b.totalAmount) || 0))
          : (b.total !== undefined ? round2(Math.max(0, Number(b.total) || 0)) : null),
        status: b.status || null
      });
      if (!purchasesByMes.has(mes)) purchasesByMes.set(mes, []);
    }

    for (const l of cardLancamentos) {
      if (l.tipo === 'transferencia') {
        const catLower = String(l.categoriaId || l.cat || '').toLowerCase();
        const descLower = String(l.descricao || '').toLowerCase();
        if (catLower.includes('pagamento de fatura') || descLower.includes('pagamento on line') || descLower.includes('pagamento fatura')) {
          const pMes = String(l.data || '').slice(0, 7);
          if (/^\d{4}-\d{2}$/.test(pMes)) paidMonths.add(pMes);
        }
        continue;
      }
      let cycMes = null;
      if (l.billId && billIdToMes.has(String(l.billId))) {
        cycMes = billIdToMes.get(String(l.billId));
      } else if (l.billForecastDate && /^\d{4}-\d{2}$/.test(String(l.billForecastDate))) {
        cycMes = String(l.billForecastDate);
      } else {
        cycMes = getCyclePeriodForDate(l.data, diaFechamento);
      }
      if (!cycMes) continue;
      if (!purchasesByMes.has(cycMes)) purchasesByMes.set(cycMes, []);
      purchasesByMes.get(cycMes).push(l);
    }

    if (!purchasesByMes.has(currentCycleMes)) {
      purchasesByMes.set(currentCycleMes, []);
    }

    const monthsSorted = Array.from(purchasesByMes.keys()).sort().reverse();
    const faturas = [];

    for (const mes of monthsSorted) {
      const compras = (purchasesByMes.get(mes) || [])
        .slice()
        .sort((a, b) => String(b.data).localeCompare(String(a.data)));

      const { fechamento: calcFechamento, vencimento: calcVencimento } = buildCycleClosingAndDueDates(mes, diaFechamento, diaVencimento);
      const calcTotal = round2(Math.max(
        0,
        compras.reduce((s, l) => s + (l.tipo === 'despesa' ? (Number(l.valor) || 0) : -(Number(l.valor) || 0)), 0)
      ));

      const ofOverride = ofBillsByMes.get(mes);
      const isOf = Boolean(ofOverride && (ofOverride.total !== null || ofOverride.vencimento || ofOverride.fechamento));
      const fechamento = (ofOverride && ofOverride.fechamento) || calcFechamento;
      const vencimento = (ofOverride && ofOverride.vencimento) || calcVencimento;
      const total = (ofOverride && ofOverride.total !== null) ? ofOverride.total : calcTotal;

      let status = 'aberta';
      if (ofOverride && (ofOverride.status === 'paga' || ofOverride.status === 'fechada' || ofOverride.status === 'aberta')) {
        status = ofOverride.status;
      } else if (paidMonths.has(mes) || (vencimento && paidMonths.has(vencimento.slice(0, 7)) && mes < currentCycleMes)) {
        status = 'paga';
      } else if (mes < currentCycleMes || (fechamento && today.iso > fechamento)) {
        status = 'fechada';
      }

      const limite = acc.limite || 0;
      const hasUsableLimit = acc.hasUsableLimit;
      const limiteUsado = round2(Math.max(acc.limiteUtilizado || 0, total));
      const limitUsedPct = hasUsableLimit ? round2((limiteUsado / limite) * 100) : 0;

      faturas.push({
        cartaoId: acc.id,
        cartaoNome: acc.nome,
        bancoNome: acc.bankLabel,
        cor: acc.color || '#FF7A00',
        contaOrigem: acc.originLabel,
        mes,
        fechamento,
        vencimento,
        total,
        totalCalculadoCompras: calcTotal,
        limiteUsado,
        limite,
        hasUsableLimit,
        limitUsedPct,
        status,
        origem: isOf ? 'open_finance' : 'calculada',
        diaFechamento,
        diaVencimento,
        compras
      });
    }

    return faturas;
  }

  function getFaturaAtualCartao(state, cartaoId, referenceDate) {
    const model = (state?.today && state?.contas) ? state : buildNormalizedModel(state, referenceDate);
    const acc = (model.contas || []).find((c) => String(c.id) === String(cartaoId) && c.tipo === 'cartao');
    if (!acc) return null;
    const { diaFechamento } = resolveCardClosingAndDueDays(acc);
    const currentCycleMes = getCyclePeriodForDate(model.today.iso, diaFechamento) || model.today.period;
    const faturas = getFaturasCartao(model, cartaoId, referenceDate);

    // 1. Fatura fechada ainda não paga com vencimento vigente ou futuro
    const closedDue = faturas.find((f) => f.status === 'fechada' && (!f.vencimento || f.vencimento >= model.today.iso));
    if (closedDue) return closedDue;

    // 2. Fatura do ciclo atual ainda não paga
    const currentOpen = faturas.find((f) => f.mes === currentCycleMes && f.status !== 'paga');
    if (currentOpen) return currentOpen;

    // 3. Próxima fatura em aberto (menor mês >= ciclo atual)
    const nextOpen = faturas
      .filter((f) => f.status !== 'paga' && f.mes >= currentCycleMes)
      .sort((a, b) => String(a.mes).localeCompare(String(b.mes)))[0];
    if (nextOpen) return nextOpen;

    return faturas.find((f) => f.mes === currentCycleMes) || faturas[0] || null;
  }

  function getTodasFaturas(state, referenceDate) {
    const model = state?.contas ? state : buildNormalizedModel(state, referenceDate);
    const all = [];
    for (const c of model.contas || []) {
      if (c.tipo !== 'cartao') continue;
      all.push(...getFaturasCartao(model, c.id, referenceDate));
    }
    return all;
  }

  function getEventosCalendario(state, options = {}, referenceDate) {
    const model = state?.lancamentos ? state : buildNormalizedModel(state, referenceDate);
    const minPeriod = addMonthsToPeriod(model.today.period, -6);
    const maxPeriod = addMonthsToPeriod(model.today.period, 12);
    const events = [];

    // 1. Vencimentos de fatura dos cartões
    const faturas = getTodasFaturas(model, referenceDate);
    for (const fat of faturas) {
      if (!fat.vencimento || fat.total <= 0) continue;
      const p = fat.vencimento.slice(0, 7);
      if (p < minPeriod || p > maxPeriod) continue;
      const isPaid = fat.status === 'paga';
      const title = `Fatura ${fat.cartaoNome} • ${formatBRLInline(fat.total)}`;
      events.push({
        id: `fat-${fat.cartaoId}-${fat.mes}`,
        kind: 'fatura',
        cartaoId: fat.cartaoId,
        faturaMes: fat.mes,
        title,
        fullTitle: `${title} (${fat.status})`,
        dateStr: fat.vencimento,
        data: fat.vencimento,
        period: p,
        amount: fat.total,
        signedDisplayAmount: isPaid ? fat.total : -fat.total,
        status: fat.status,
        color: isPaid ? '#22C55E' : '#F97316',
        backgroundColor: isPaid ? '#22C55E' : '#F97316',
        borderColor: isPaid ? '#22C55E' : '#F97316',
        textColor: '#FFFFFF'
      });
    }

    // 2. Contas a pagar (com recorrências)
    const contasOcorrencias = getContasPagarOcorrencias(model, { monthsAhead: 12 }, referenceDate);
    for (const occ of contasOcorrencias) {
      if (!occ.vencimento) continue;
      const p = occ.periodo;
      if (p < minPeriod || p > maxPeriod) continue;
      const isPaid = occ.status === 'paga';
      const prefix = occ.status === 'atrasada' ? '[Atrasada] ' : '';
      const title = `${prefix}${occ.descricao} • ${formatBRLInline(occ.valor)}`;
      const bg = isPaid ? '#22C55E' : '#F97316';
      events.push({
        id: `cp-${occ.occurrenceId}`,
        kind: 'conta_pagar',
        contaPagarId: occ.contaPagarId,
        ocorrenciaData: occ.vencimento,
        title,
        fullTitle: `${occ.descricao} — ${formatBRLInline(occ.valor)} (${occ.status})`,
        dateStr: occ.vencimento,
        data: occ.vencimento,
        period: p,
        amount: occ.valor,
        signedDisplayAmount: isPaid ? occ.valor : -occ.valor,
        status: occ.status,
        color: bg,
        backgroundColor: bg,
        borderColor: bg,
        textColor: '#FFFFFF'
      });
    }

    // 3. Parcelas previstas
    const planned = model.lancamentos.filter((l) => l.status === 'previsto');
    for (const tx of planned) {
      if (!tx.data) continue;
      const isPos = tx.signedDisplayAmount >= 0;
      const amtStr = `${isPos ? '+' : '-'}${formatBRLInline(Math.abs(tx.signedDisplayAmount))}`;
      const title = `${tx.descricao} • ${amtStr}`;
      const bg = isPos ? '#22C55E' : '#F97316';
      events.push({
        id: `prev-${tx.id}`,
        kind: 'parcela_prevista',
        txId: tx.id,
        title,
        fullTitle: `[Previsto] ${tx.descricao} — ${amtStr}`,
        dateStr: tx.data,
        data: tx.data,
        period: tx.period || tx.data.slice(0, 7),
        amount: Math.abs(tx.signedDisplayAmount || tx.valor || 0),
        signedDisplayAmount: tx.signedDisplayAmount,
        status: 'previsto',
        color: bg,
        backgroundColor: bg,
        borderColor: bg,
        textColor: '#FFFFFF'
      });
    }

    return events.sort((a, b) => String(a.dateStr).localeCompare(String(b.dateStr)));
  }

  function getResumoCalendario(events, selectedDateISO, viewPeriodYYYYMM) {
    const list = Array.isArray(events) ? events : [];
    const dayStr = String(selectedDateISO || '').slice(0, 10);
    const monthStr = String(viewPeriodYYYYMM || dayStr.slice(0, 7)).slice(0, 7);

    const eventosDia = list.filter((e) => String(e.dateStr || e.data || '').slice(0, 10) === dayStr);
    const eventosMes = list.filter((e) => String(e.period || String(e.dateStr || e.data || '').slice(0, 7)) === monthStr);

    const sumAbs = (arr) => round2(arr.reduce((s, e) => s + Math.abs(Number(e.amount ?? e.signedDisplayAmount) || 0), 0));
    return {
      selectedDateISO: dayStr,
      viewPeriod: monthStr,
      totalDia: sumAbs(eventosDia),
      countDia: eventosDia.length,
      totalMes: sumAbs(eventosMes),
      countMes: eventosMes.length,
      eventosDia
    };
  }

  // ===== Fase 1 (itens 4 e 5): ordenação por valor, selo de contagem e busca de regras =====

  // foldSearchText: definição canônica única no topo deste arquivo.

  // Busca de regra por trecho: cada termo digitado precisa aparecer (sem
  // acento/caixa) no padrão, na categoria ou na conta da regra. Também casa
  // na forma compacta (sem espaços/pontuação), para "47659919" encontrar
  // "47.659.919 Antonia" e "rp3" encontrar "RP 3 ..." / "R.P.3 ...".
  function ruleMatchesSearch(rule, query, accountName = '') {
    const q = foldSearchText(query);
    if (!q) return true;
    const r = rule || {};
    const haystack = foldSearchText([
      r.pattern, r.cat, r.categoriaId, r.category, r.descricao, r.term, r.keyword, accountName
    ].filter(Boolean).join(' '));
    if (!haystack) return false;
    const compactHay = haystack.replace(/[^a-z0-9]/g, '');
    return q.split(/\s+/).filter(Boolean).every((token) => {
      if (haystack.includes(token)) return true;
      const compactToken = token.replace(/[^a-z0-9]/g, '');
      return compactToken.length > 0 && compactHay.includes(compactToken);
    });
  }

  // Valor exibido de uma linha da tabela de Transações: lançamento avulso usa
  // o valor com sinal; grupo de parcelas usa o valor da parcela (despesa).
  function transactionRowAmount(row) {
    if (!row) return 0;
    if (row.rowType === 'installment_group') {
      const parcela = Number(row.group?.valorParcela);
      if (Number.isFinite(parcela) && parcela !== 0) return -Math.abs(parcela);
      return Number(row.representative?.signedDisplayAmount) || 0;
    }
    return Number(row.tx?.signedDisplayAmount ?? row.tx?.amount) || 0;
  }

  // Ordena o conjunto filtrado INTEIRO (antes da paginação) por valor.
  // dir: 'desc' = maior -> menor; 'asc' = menor -> maior. Não muta a entrada.
  function sortTransactionRowsByAmount(rows, dir) {
    const list = Array.isArray(rows) ? [...rows] : [];
    if (dir !== 'asc' && dir !== 'desc') return list;
    const sign = dir === 'asc' ? 1 : -1;
    return list
      .map((row, idx) => ({ row, idx }))
      .sort((a, b) => {
        const diff = (transactionRowAmount(a.row) - transactionRowAmount(b.row)) * sign;
        if (diff !== 0) return diff;
        const dateA = String(a.row.tx?.dateStr || a.row.representative?.dateStr || '');
        const dateB = String(b.row.tx?.dateStr || b.row.representative?.dateStr || '');
        if (dateA !== dateB) return dateB.localeCompare(dateA);
        return a.idx - b.idx;
      })
      .map((entry) => entry.row);
  }

  // Selo de contagem de Transações: sempre "filtrados de total", nunca um
  // percentual solto (o "100%"/"96%" sem legenda confundia em busca filtrada).
  function txCountBadgeLabel(filteredCount, totalCount) {
    const filtered = Math.max(0, Number(filteredCount) || 0);
    const total = Math.max(0, Number(totalCount) || 0);
    if (filtered === 0) return '0 itens';
    if (total > 0) return `${filtered.toLocaleString('pt-BR')} de ${total.toLocaleString('pt-BR')}`;
    return `${filtered.toLocaleString('pt-BR')} ${filtered === 1 ? 'item' : 'itens'}`;
  }

  function buildTransactionDisplayRows(transactions, model, statusFilter = 'efetivado') {
    const gruposMap = model?.gruposMap || new Map();
    const result = [];
    const seenGroups = new Set();
    // Perf: 1 passada pré-agrupa parcelas do filtro (antes: filter O(N) por
    // grupo => O(grupos*N) a cada render da tabela).
    const matchingByGroup = new Map();
    for (const item of transactions) {
      const g = item.grupoParcelaId ? String(item.grupoParcelaId) : null;
      if (g && gruposMap.has(g)) {
        if (!matchingByGroup.has(g)) matchingByGroup.set(g, []);
        matchingByGroup.get(g).push(item);
      }
    }

    for (const tx of transactions) {
      const gid = tx.grupoParcelaId ? String(tx.grupoParcelaId) : null;
      if (gid && gruposMap.has(gid)) {
        if (seenGroups.has(gid)) continue;
        seenGroups.add(gid);
        const group = gruposMap.get(gid);
        const matchingInFilter = matchingByGroup.get(gid) || [];
        const allParcelas = group.parcelas.length > 0 ? group.parcelas : matchingInFilter;
        result.push({
          rowType: 'installment_group',
          groupId: gid,
          group,
          matchingParcelas: matchingInFilter,
          allParcelas,
          statusFilter,
          representative: matchingInFilter[0] || tx
        });
      } else {
        result.push({
          rowType: 'single',
          tx
        });
      }
    }
    return result;
  }

  // ==================== ORÇAMENTOS POR CATEGORIA & METAS DE ECONOMIA ====================

  function getGastoCategoriaMes(state, categoriaId, periodo, referenceDate) {
    const model = (state?.today && state?.lancamentos) ? state : buildNormalizedModel(state, referenceDate);
    const targetPeriod = (periodo && /^\d{4}-\d{2}$/.test(String(periodo))) ? String(periodo) : model.today.period;
    const cat = String(categoriaId || '').trim();

    // P2 subcategorias: nesta fase o orçamento é por categoria PAI — o
    // gasto da raiz soma os lançamentos apontados para as subcategorias
    // dela (parentName). Orçamento criado direto numa subcategoria segue
    // contando só ela (nenhuma categoria aponta para ela como pai).
    const childNames = new Set();
    for (const uc of Array.isArray(model?.userCategories) ? model.userCategories : []) {
      if (uc && uc.parentName && String(uc.parentName).trim().toLowerCase() === cat.toLowerCase()) {
        const childName = String(uc.nome || '').trim();
        if (childName) childNames.add(childName);
      }
    }

    let gasto = 0;
    let previsto = 0;
    for (const l of model.lancamentos || []) {
      if (l.period !== targetPeriod) continue;
      if (l.tipo !== 'despesa') continue; // transferências e receitas excluídas
      if (l.categoriaId !== cat && !childNames.has(l.categoriaId)) continue;
      if (l.status === 'efetivado') gasto += Number(l.valor) || 0;
      else if (l.status === 'previsto') previsto += Number(l.valor) || 0;
    }

    return {
      categoriaId: cat,
      periodo: targetPeriod,
      gasto: round2(gasto),
      previsto: round2(previsto)
    };
  }

  function selectOrcamentosMes(state, periodo, referenceDate) {
    const model = (state?.today && state?.orcamentos) ? state : buildNormalizedModel(state, referenceDate);
    const targetPeriod = (periodo && /^\d{4}-\d{2}$/.test(String(periodo))) ? String(periodo) : model.today.period;

    // Se houver orçamento específico do mês e recorrente para a mesma categoria, prefere o específico do mês
    const chosenByCat = new Map();
    for (const o of model.orcamentos || []) {
      if (o.mes !== targetPeriod && o.mes !== 'recorrente') continue;
      const existing = chosenByCat.get(o.categoriaId);
      if (!existing || (existing.mes === 'recorrente' && o.mes === targetPeriod)) {
        chosenByCat.set(o.categoriaId, o);
      }
    }

    const items = [];
    for (const o of chosenByCat.values()) {
      const { gasto, previsto } = getGastoCategoriaMes(model, o.categoriaId, targetPeriod, referenceDate);
      const valorLimite = round2(o.valorLimite);
      const percentual = valorLimite > 0 ? round2((gasto / valorLimite) * 100) : 0;
      const disponivel = round2(valorLimite - gasto);
      let status = 'dentro';
      if (percentual >= 100) status = 'estourado';
      else if (percentual >= 80) status = 'perto_limite';

      items.push({
        id: o.id,
        categoriaId: o.categoriaId,
        mes: o.mes,
        isRecorrente: o.mes === 'recorrente',
        periodo: targetPeriod,
        valorLimite,
        gasto,
        previsto,
        disponivel,
        percentual,
        status
      });
    }

    return items.sort((a, b) => b.percentual - a.percentual || a.categoriaId.localeCompare(b.categoriaId));
  }

  function selectOrcamentosKPIs(state, periodo, referenceDate) {
    const model = (state?.today && state?.orcamentos) ? state : buildNormalizedModel(state, referenceDate);
    const targetPeriod = (periodo && /^\d{4}-\d{2}$/.test(String(periodo))) ? String(periodo) : model.today.period;
    const rows = selectOrcamentosMes(model, targetPeriod, referenceDate);

    const orcado = round2(rows.reduce((s, r) => s + r.valorLimite, 0));
    const gasto = round2(rows.reduce((s, r) => s + r.gasto, 0));
    const previsto = round2(rows.reduce((s, r) => s + r.previsto, 0));
    const disponivel = round2(orcado - gasto);

    return {
      periodo: targetPeriod,
      orcado,
      gasto,
      disponivel,
      previsto,
      totalOrcamentos: rows.length,
      dentroCount: rows.filter((r) => r.status === 'dentro').length,
      pertoLimiteCount: rows.filter((r) => r.status === 'perto_limite').length,
      estouradoCount: rows.filter((r) => r.status === 'estourado').length
    };
  }

  function selectMetasEconomia(state, referenceDate) {
    const model = (state?.today && state?.metas) ? state : buildNormalizedModel(state, referenceDate);
    const contaById = new Map((model.contas || []).map((c) => [String(c.id), c]));

    return (model.metas || []).map((m) => {
      const conta = m.contaId ? contaById.get(String(m.contaId)) : null;
      const pctReal = m.valorAlvo > 0 ? round2((m.valorAtual / m.valorAlvo) * 100) : 0;
      const pctClamped = Math.min(100, Math.max(0, pctReal));
      const restante = round2(Math.max(0, m.valorAlvo - m.valorAtual));
      return {
        id: m.id,
        nome: m.nome,
        valorAlvo: m.valorAlvo,
        valorAtual: m.valorAtual,
        prazo: m.prazo,
        contaId: m.contaId,
        contaNome: conta ? conta.nome : 'Geral (todas as contas)',
        percentualConcluido: pctClamped,
        percentualReal: pctReal,
        restante,
        atingida: m.valorAlvo > 0 && m.valorAtual >= m.valorAlvo
      };
    });
  }

  function evaluateMetaGastoEvents(orcamentosMes) {
    const list = Array.isArray(orcamentosMes) ? orcamentosMes : [];
    const events = [];
    for (const o of list) {
      if (o.percentual >= 80) {
        events.push({
          tipo: 'meta_gasto',
          limiar: 80,
          key: `${o.id}:${o.periodo}:80`,
          orcamentoId: o.id,
          categoriaId: o.categoriaId,
          mes: o.periodo,
          valorLimite: o.valorLimite,
          gasto: o.gasto,
          percentual: o.percentual,
          status: o.status
        });
      }
      if (o.percentual >= 100) {
        events.push({
          tipo: 'meta_gasto',
          limiar: 100,
          key: `${o.id}:${o.periodo}:100`,
          orcamentoId: o.id,
          categoriaId: o.categoriaId,
          mes: o.periodo,
          valorLimite: o.valorLimite,
          gasto: o.gasto,
          percentual: o.percentual,
          status: o.status
        });
      }
    }
    return events;
  }

  // ==================== CONFIGURAÇÕES, PERFIL, DOCUMENTOS E IRPF ====================
  function formatCPF(raw) {
    const digits = String(raw || '').replace(/\D/g, '').slice(0, 11);
    if (digits.length <= 3) return digits;
    if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
    if (digits.length <= 9) return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9, 11)}`;
  }

  function isValidCPF(raw) {
    const digits = String(raw || '').replace(/\D/g, '');
    if (digits.length !== 11) return false;
    if (/^(\d)\1{10}$/.test(digits)) return false;
    let sum = 0;
    for (let i = 0; i < 9; i++) sum += Number(digits[i]) * (10 - i);
    let d1 = (sum * 10) % 11;
    if (d1 === 10) d1 = 0;
    if (d1 !== Number(digits[9])) return false;
    sum = 0;
    for (let i = 0; i < 10; i++) sum += Number(digits[i]) * (11 - i);
    let d2 = (sum * 10) % 11;
    if (d2 === 10) d2 = 0;
    return d2 === Number(digits[10]);
  }

  function getUserInitials(fullName, email) {
    const cleanName = String(fullName || '').trim();
    if (cleanName) {
      const parts = cleanName.split(/\s+/).filter(Boolean);
      if (parts.length >= 2) {
        return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
      }
      if (parts.length === 1 && parts[0].length >= 2) {
        return parts[0].slice(0, 2).toUpperCase();
      }
      if (parts.length === 1) {
        return parts[0][0].toUpperCase();
      }
    }
    const local = String(email || '').split('@')[0].replace(/[^A-Za-z0-9]/g, '');
    if (local.length >= 2) return local.slice(0, 2).toUpperCase();
    if (local.length === 1) return local.toUpperCase();
    return 'FF';
  }

  function isTemplateAvatarPath(url) {
    const s = String(url || '').trim().toLowerCase();
    if (!s) return true;
    return s.includes('profile-52x52.png') || s.endsWith('/profile.png') || s === 'assets/images/avatar/profile.png';
  }

  function computeProfileCompleteness(profile = {}) {
    const p = profile && typeof profile === 'object' ? profile : {};
    const checks = [
      { key: 'fname', label: 'Primeiro nome', ok: String(p.fname || '').trim().length > 0 },
      { key: 'lname', label: 'Sobrenome', ok: String(p.lname || '').trim().length > 0 },
      { key: 'email', label: 'E-mail', ok: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(p.email || '').trim()) },
      { key: 'cpf', label: 'CPF', ok: isValidCPF(p.cpf) },
      { key: 'phone', label: 'Telefone', ok: String(p.phone || '').replace(/\D/g, '').length >= 8 },
      { key: 'city', label: 'Cidade', ok: String(p.city || '').trim().length > 0 },
      { key: 'postcode', label: 'CEP', ok: String(p.postcode || '').replace(/\D/g, '').length >= 5 },
      { key: 'avatarUrl', label: 'Foto de perfil', ok: !isTemplateAvatarPath(p.avatarUrl) }
    ];
    const filled = checks.filter((c) => c.ok).length;
    const total = checks.length;
    const pct = total > 0 ? Math.round((filled / total) * 100) : 0;
    const missingFields = checks.filter((c) => !c.ok).map((c) => c.label);
    return { filled, total, pct, missingFields };
  }

  function filterUserDocuments(documents = [], filters = {}, referenceDate = new Date()) {
    const list = Array.isArray(documents) ? documents : [];
    const query = String(filters.query || '').trim().toLowerCase();
    const type = String(filters.type || 'all');
    const period = String(filters.period || 'all');
    const today = getTodayParts(referenceDate);
    const shiftIso = (days) => {
      const dt = new Date(Date.UTC(today.year, today.month - 1, today.day + days));
      return dt.toISOString().slice(0, 10);
    };
    const cutoff30 = shiftIso(-30);
    const currentYear = String(today.year);

    return list.filter((doc) => {
      if (!doc) return false;
      if (type !== 'all' && String(doc.type || '') !== type) return false;
      const dStr = String(doc.dateStr || doc.uploadedAt || '').slice(0, 10);
      if (period === 'month' && dStr.slice(0, 7) !== today.period) return false;
      if (period === '30d' && dStr < cutoff30) return false;
      if (period === 'year' && dStr.slice(0, 4) !== currentYear) return false;
      if (query) {
        const hay = `${doc.name || ''} ${doc.transactionLabel || ''} ${doc.type || ''}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }

  function buildIrpfAnnualSummaryRows(state, year, referenceDate) {
    const m = state?.lancamentos && state?.contas ? state : buildNormalizedModel(state, referenceDate);
    const targetYear = String(year || getTodayParts(referenceDate).year);
    const byCategory = new Map();
    const txs = (m.lancamentos || []).filter((t) => {
      if (!t || t.status !== 'efetivado' || t.isTransfer) return false;
      return String(t.data || t.dateStr || '').startsWith(`${targetYear}-`);
    });

    for (const t of txs) {
      const cat = t.cat || t.categoriaId || 'Outros';
      const key = `${cat}__${t.flowType || 'expense'}`;
      if (!byCategory.has(key)) {
        byCategory.set(key, {
          section: t.flowType === 'income' ? 'Rendimentos / Entradas' : 'Pagamentos / Despesas',
          label: cat,
          count: 0,
          total: 0
        });
      }
      const entry = byCategory.get(key);
      entry.count += 1;
      entry.total = round2(entry.total + Math.abs(t.valor ?? t.signedDisplayAmount ?? 0));
    }

    const categoryRows = Array.from(byCategory.values()).sort((a, b) => {
      if (a.section !== b.section) return a.section.localeCompare(b.section);
      return b.total - a.total;
    });

    const accountRows = (m.contas || []).map((acc) => ({
      section: 'Bens e Direitos / Dívidas (Posição Atual)',
      label: `${acc.nome || acc.name} (${acc.bankLabel || acc.bank || 'Conta'})`,
      count: 1,
      total: round2(acc.saldo || 0)
    }));

    return {
      year: targetYear,
      transactionsCount: txs.length,
      rows: [...categoryRows, ...accountRows]
    };
  }

  // =========================================================================
  // DETECTOR AUTOMÁTICO DE CONTAS RECORRENTES (PREVISÃO OPEN FINANCE)
  // Varre os últimos 90 a 120 dias de transações, identifica despesas mensais
  // recorrentes em pelo menos 2 meses distintos e gera previsões para o mês vigente.
  // =========================================================================
  // =========================================================================
  // NORMALIZAÇÃO INTELIGENTE DE DESCRIÇÕES BANCÁRIAS (OPEN FINANCE)
  // Remove prefixos bancários poluídos, datas embutidas, códigos e sufixos,
  // destacando o nome limpo do estabelecimento e preservando a descrição original.
  // =========================================================================
  const _cleanDescCache = new Map();
  function cleanBankDescription(rawDesc) {
    const cacheKey = String(rawDesc || '');
    const hit = _cleanDescCache.get(cacheKey);
    if (hit) return { ...hit };
    const result = cleanBankDescriptionUncached(rawDesc);
    if (_cleanDescCache.size >= 4096) _cleanDescCache.clear();
    _cleanDescCache.set(cacheKey, result);
    return { ...result };
  }

  function cleanBankDescriptionUncached(rawDesc) {
    const raw = String(rawDesc || '').trim();
    if (!raw) return { cleanName: 'Movimentação', rawName: '', wasCleaned: false };

    let s = raw;

    // 1. Remove prefixos bancários comuns de transações com cartão / pix / pagamentos
    s = s.replace(/^(?:COMPRA\s+(?:CARTAO\s+)?(?:DEB|CRED)\s+(?:MC|VISA|ELO|AMEX|HIPER)?\s*)/i, '');
    s = s.replace(/^(?:PAGTO|PAGAMENTO)\s+(?:DE\s+)?(?:BOLETO\s+)?(?:OUTROS\s+BANCOS|TITULOS|COBRANCA)?\s*/i, '');
    s = s.replace(/^(?:PG\s*\*|PAG\s*\*|MP\s*\*|DL\s+)/i, '');
    s = s.replace(/^(?:PIX\s+(?:ENVIADO|RECEBIDO|AGENDADO|TRANSF)\s+)/i, '');
    s = s.replace(/^(?:TRANSFERENCIA\s+(?:PIX|TEF|DOC|TED)\s+)/i, '');
    s = s.replace(/^(?:TED\s+(?:RECEBIDA|ENVIADA)\s+)/i, '');
    s = s.replace(/^(?:DEBITO\s+AUT(?:\.|\s+)?(?:\s+TELEFONE\s+CELULAR)?\s*)/i, '');
    s = s.replace(/^(?:LIQUIDO\s+DE\s+VENCIMENTO\s+)/i, '');

    // 2. Remove datas embutidas no meio do texto bancário (ex: "27/11", "10/05/2026")
    s = s.replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, '');

    // 3. Remove sufixos de parcelas bancárias (ex: "(Parcela 12 de 12)", "PARC 02/05")
    s = s.replace(/\s*\(?\s*Parcela\s+\d+\s+de\s+\d+\s*\)?/gi, '');
    s = s.replace(/\s+PARC\s+\d+\/\d+/gi, '');

    // 4. Remove cidades e países padronizados no extrato (ex: "SAO PAULO BRA", "BARUERI BRA", "SAN FRANCISCO CA")
    s = s.replace(/\s+(?:SAO PAULO|RIO DE JANEIRO|GOIANIA|BRASILIA|BELO HORIZONTE|CURITIBA|PORTO ALEGRE|CAMPINAS|OSASCO|BARUERI|APARECIDA DE|SAN FRANCISCO|PALO ALTO)\s+(?:BRA|USA|CA|CYP|IRL|GBR)?\b/gi, '');
    s = s.replace(/\s+(?:BRA|USA|CYP|IRL|GBR)\b/gi, '');

    // 5. Remove prefixos de processadoras como "DM ", "STP*", "IFD*", "GOOGLE *"
    s = s.replace(/^DM\s+/i, '');
    s = s.replace(/^STP\s*\*/i, '');
    s = s.replace(/^IFD\s*\*\s*/i, '');

    // 6. Remove CNPJ / CPF soltos no final da string (ex: "CNPJ 002635522000195")
    s = s.replace(/\s+(?:CNPJ|CPF)\s+\d{11,14}\b/gi, '');

    // 7. Normaliza espaços múltiplos
    s = s.replace(/\s+/g, ' ').trim();

    // 8. Se após a limpeza o resultado for muito curto ou vazio, volta ao original
    if (!s || s.length < 2) s = raw;

    // 9. Mapeamento amigável para serviços conhecidos com grafia truncada pelo banco
    const lower = s.toLowerCase();
    if (lower.includes('openai') || lower.includes('chatgpt')) s = 'OpenAI (ChatGPT)';
    else if (lower.includes('anthropic') || lower.includes('claude')) s = 'Anthropic (Claude)';
    else if (lower.includes('apple.com') || lower.includes('apple com')) s = 'Apple Services';
    else if (lower.includes('google') && lower.includes('one')) s = 'Google One';
    else if (lower.includes('hostinger')) s = 'Hostinger Brasil';
    else if (lower.includes('amazonmktplc') || lower.includes('amazon mkt')) s = 'Amazon Marketplace';
    else if (lower.includes('ifood')) s = 'iFood';
    else if (lower.includes('netflix')) s = 'Netflix';
    else if (lower.includes('spotify')) s = 'Spotify';
    else if (lower.includes('alura')) s = 'Alura Cursos';
    else if (lower.includes('claro movel')) s = 'Claro Móvel';
    else if (lower.includes('equatorial goias')) s = 'Equatorial Goiás Energia';
    else if (lower.includes('brk ambiental')) s = 'BRK Ambiental Saneamento';
    else if (lower.includes('linq telecom')) s = 'Linq Telecomunicações';

    const wasCleaned = s !== raw;
    return {
      cleanName: s,
      rawName: raw,
      wasCleaned
    };
  }

  function cleanMerchantDescription(rawDesc) {
    return cleanBankDescription(rawDesc).cleanName;
  }

  // =========================================================================
  // DETECTOR DE ASSINATURAS, TARIFAS BANCÁRIAS E JUROS/IOF (VAZAMENTOS FINANCEIROS)
  // =========================================================================
  const _recurrenceIndexCache = new WeakMap();
  function getRecurrenceMonthsIndex(allTransactions) {
    const cached = _recurrenceIndexCache.get(allTransactions);
    const fingerprint = `${allTransactions.length}:${allTransactions[0]?.id || ''}:${allTransactions[allTransactions.length - 1]?.id || ''}`;
    if (cached && cached.fingerprint === fingerprint) return cached.index;
    const index = new Map();
    const cleanByRaw = new Map();
    for (const t of allTransactions) {
      if (!t || t.isTransfer || t.tipo === 'receita' || t.tipo === 'transferencia' || t.flowType === 'income' || t.flowType === 'neutral') continue;
      const raw = String(t.description || t.descricao || '');
      let c = cleanByRaw.get(raw);
      if (c === undefined) {
        c = cleanBankDescription(raw).cleanName.toLowerCase();
        cleanByRaw.set(raw, c);
      }
      const month = String(t.date || t.dateStr || '').slice(0, 7);
      if (!index.has(c)) index.set(c, new Map());
      const months = index.get(c);
      months.set(month, (months.get(month) || 0) + 1);
    }
    _recurrenceIndexCache.set(allTransactions, { fingerprint, index });
    return index;
  }

  function detectFinancialLeak(tx, allTransactions = []) {
    if (!tx) return null;
    const desc = String(tx.description || tx.descricao || '').trim();
    const cat = String(tx.cat || tx.categoriaId || '').trim();
    const cleanInfo = cleanBankDescription(desc);
    const cleanName = cleanInfo.cleanName;
    const cleanLower = cleanName.toLowerCase();
    const descLower = desc.toLowerCase();
    const catLower = cat.toLowerCase();
    const amount = Math.abs(Number(tx.signedDisplayAmount ?? tx.amount ?? tx.valor) || 0);

    if (amount <= 0) return null;

    // Vazamento é sempre uma saída: receita/transferência (salário, reembolso,
    // estorno, rendimento) nunca vira assinatura/tarifa, mesmo repetindo todo mês.
    if (tx.isTransfer || tx.tipo === 'receita' || tx.tipo === 'transferencia' || tx.flowType === 'income' || tx.flowType === 'neutral') return null;
    const isExpense = tx.tipo === 'despesa' || tx.flowType === 'expense'
      || (tx.signedDisplayAmount !== undefined && tx.signedDisplayAmount !== null && Number(tx.signedDisplayAmount) < 0)
      || (isCreditCardPurchaseTx(tx, null) && Number(tx.amount) > 0)
      || (tx.signedDisplayAmount === undefined && Number(tx.amount) < 0);
    if (!isExpense) return null;
    if (/\b(?:salario|sal[aá]rio|pro\s*-?\s*labore|reembolso|estorno|rendimento|pix\s+recebido|transferencia\s+recebida|transfer[eê]ncia\s+recebida)\b/i.test(descLower)
      || /\b(?:salario|sal[aá]rio|receita|reembolso|rendimento)\b/i.test(catLower)) return null;

    // 1. Tarifa Bancária / Anuidade
    const isBankFee = /\b(?:tarifa|tar\b|anuidade|taxa de manutencao|cesta de servicos|tar pacote|ted\s*\/|doc\s*\/)\b/i.test(descLower)
      || /\b(?:tarifa banc[aá]ria|taxa banc[aá]ria)\b/i.test(catLower);
    if (isBankFee) {
      const isMonthlyFee = /\b(?:pacote|mensalidade|cesta|manutencao)\b/i.test(descLower);
      const annualImpact = isMonthlyFee ? round2(amount * 12) : round2(amount);
      return {
        type: 'bank_fee',
        categoryLabel: 'Tarifa Bancária',
        badgeText: 'Tarifa Bancária',
        badgeCls: 'bg-rose-50 text-rose-700 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800/40',
        cleanName,
        rawName: desc,
        amount,
        annualImpact,
        isRecurrent: isMonthlyFee,
        note: 'Cobrança bancária passível de isenção e estorno pelo Pacote Essencial do Bacen (Res. 3.919)'
      };
    }

    // 2. Juros de Rotativo / Multa / IOF
    const isInterestOrTax = /\b(?:juros|iof|encargos|multa por atraso|rotativo)\b/i.test(descLower)
      || /\b(?:iof|juros)\b/i.test(catLower);
    if (isInterestOrTax) {
      return {
        type: 'interest_tax',
        categoryLabel: 'Tarifa / Juros',
        badgeText: 'Tarifa / Juros',
        badgeCls: 'bg-orange-50 text-orange-700 border border-orange-200 dark:bg-orange-950/40 dark:text-orange-300 dark:border-orange-800/40',
        cleanName,
        rawName: desc,
        amount,
        annualImpact: round2(amount),
        isRecurrent: false,
        note: 'Juros ou impostos incidentes sobre operações financeiras'
      };
    }

    // 3. Assinaturas Recorrentes
    const knownSubscriptionRegex = /\b(?:netflix|spotify|openai|chatgpt|claude|anthropic|google\s*one|apple(?:\.com)?|hostinger|alura|deezer|disney|prime|amazon\s*prime|youtube|globo\s*play|max\b|paramount|crunchyroll|adobe|canva|notion|github|midjourney|smart\s*fit|bluefit)\b/i;
    const isKnownSub = knownSubscriptionRegex.test(descLower) || knownSubscriptionRegex.test(cleanLower) || catLower.includes('assinaturas digitais');

    // Pedágio/transporte variável repete todo mês, mas não é assinatura cancelável.
    const isVariableTransport = /\b(?:pedagio|ped[aá]gio|sem\s*parar|veloe|conectcar|estacionamento|uber|99\s*app|99app|taxi|t[aá]xi|combustivel|combust[ií]vel)\b/i.test(descLower)
      || /\b(?:pedagio|ped[aá]gio|estacionamento|uber|taxi|t[aá]xi|combustivel|combust[ií]vel)\b/i.test(catLower);
    if (isVariableTransport) return null;

    // Verifica também se o merchant se repete em múltiplos meses (só despesas)
    let isRecurrentSub = isKnownSub;
    if (!isRecurrentSub && Array.isArray(allTransactions) && allTransactions.length > 0) {
      // Perf: índice merchant->meses construído 1x por array (WeakMap).
      // Antes cada linha da página varria N transações limpando descrição
      // (O(perPage*N) + regex) — ~110ms p/ 25 linhas com N=1781.
      const months = getRecurrenceMonthsIndex(allTransactions).get(cleanLower);
      if (months) {
        // Exclui o próprio tx da contagem, como o filtro original fazia.
        const ownMonth = String(tx.date || tx.dateStr || '').slice(0, 7);
        let distinct = months.size;
        if (ownMonth && months.has(ownMonth) && (months.get(ownMonth) || 0) <= 1) distinct -= 1;
        if (distinct >= 2) isRecurrentSub = true;
      }
    }

    if (isRecurrentSub) {
      const annualImpact = round2(amount * 12);
      return {
        type: 'subscription',
        categoryLabel: 'Assinatura',
        badgeText: `Assinatura • ${formatBRLInline(annualImpact)}/ano`,
        badgeCls: 'bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/40',
        cleanName,
        rawName: desc,
        amount,
        annualImpact,
        isRecurrent: true,
        note: `Assinatura recorrente com impacto anual de ${formatBRLInline(annualImpact)}`
      };
    }

    return null;
  }

  function detectRecurringBillsForecast(state, options = {}, referenceDate) {
    const model = (state?.today && state?.contasPagar && state?.lancamentos)
      ? state
      : buildNormalizedModel(state, referenceDate);
    const today = model.today;
    const activePeriod = options.activePeriod || today.period;
    const monthsBack = Number.isFinite(options.monthsBack) ? options.monthsBack : 4; // 120 dias
    const minPeriod = addMonthsToPeriod(today.period, -monthsBack);

    // Mapeamento de contas bancárias por ID
    const contaById = new Map((model.contas || []).map((c) => [String(c.id), c]));

    const NON_RECURRING_DESC_RX = /\b(?:JUROS|IOF|TARIFA|MULTA|ENCARGO|ROTATIVO|CREDITO\s*PARCELADO|REMUNERACAO\s*APLICACAO|RENDIMENTO|SALARIO|PRO\s*LABORE|DECOLAR|AMAZONMKTPLC|AMAZON\s*MARKET|MERCADOLIVRE|MERCADO\s*LIVRE|ALIEXPRESS|SHOPEE|SHEIN|TIKTOK\s*SHOP|MAGALU|MAGAZINE\s*LUIZA|MOVIDA|RENTCARS|UNIDAS|LANCHONETE|CONVENIENCIA|SUPERMERCADO|ATACAD|SHOPPING|SAMSUNG|UBER|99APP|IFOOD|PIX\s*ENVIADO|PIX\s*AGENDADO|PIX\s*RECEBIDO)|LOCALIZA(?:FAST|BR|RAC|_|\b)|^\d{6,}/i;

    // Compra com cartão (crédito: já está na fatura, que é a conta a pagar;
    // débito: já saiu da conta corrente) nunca vira conta prevista. Sem
    // isso, compra repetida no cartão aparecia duplicada como conta
    // prevista/atrasada. Aqui vale a evidência ampla (isCardPurchaseTx),
    // não a prova de crédito que inverte o sinal.
    const isCardPurchase = (l) => isCardPurchaseTx(l, contaById);

    // Despesas efetivadas nos últimos 90 a 120 dias (excluindo transferências, cartão e varejo/juros)
    const recentExpenses = (model.lancamentos || []).filter((l) => {
      if (l.tipo !== 'despesa' || l.status !== 'efetivado' || l.isTransfer) return false;
      if (isCardPurchase(l)) return false;
      const rawDesc = String(l.descricao || l.description || '');
      // Pagamento de fatura sai da conta corrente (não é compra no cartão) e
      // também nunca vira conta prevista: a fatura já é acompanhada no cartão.
      if (isCardBillPaymentText(rawDesc, l.categoriaId || l.cat)) return false;
      if (NON_RECURRING_DESC_RX.test(rawDesc)) return false;
      const p = l.period || String(l.data || '').slice(0, 7);
      return p >= minPeriod && p <= today.period && Number(l.valor) > 5.00;
    });

    // Agrupa por merchant normalizado
    const clusters = new Map();
    for (const l of recentExpenses) {
      const clean = cleanMerchantDescription(l.descricao);
      const key = clean.toLowerCase();
      if (!key || key.length < 3) continue;

      if (!clusters.has(key)) {
        clusters.set(key, {
          key,
          cleanMerchant: clean,
          transactions: [],
          months: new Set(),
          categories: new Map(),
          accounts: new Map()
        });
      }
      const entry = clusters.get(key);
      entry.transactions.push(l);
      const p = l.period || String(l.data || '').slice(0, 7);
      entry.months.add(p);

      const cat = l.categoriaId || 'Outros';
      entry.categories.set(cat, (entry.categories.get(cat) || 0) + 1);

      if (l.contaId) {
        entry.accounts.set(String(l.contaId), (entry.accounts.get(String(l.contaId)) || 0) + 1);
      }
    }

    // Lê descartes salvos pelo usuário no localStorage
    let discardedKeys = new Set();
    if (typeof localStorage !== 'undefined') {
      try {
        const raw = localStorage.getItem('fiflow_discarded_predicted_bills');
        if (raw) {
          const arr = JSON.parse(raw);
          if (Array.isArray(arr)) discardedKeys = new Set(arr);
        }
      } catch {}
    }

    // Contas a pagar existentes cadastradas pelo usuário
    const existingDescList = (model.contasPagar || []).map((cp) => cleanMerchantDescription(cp.descricao).toLowerCase());

    const predicted = [];

    for (const [key, cluster] of clusters.entries()) {
      // Regra: pelo menos 2 meses distintos
      if (cluster.months.size < 2) continue;

      // Se já existe conta a pagar cadastrada com esse merchant, pula
      const alreadyExists = existingDescList.some((d) => d === key || (d.length >= 4 && (key.includes(d) || d.includes(key))));
      if (alreadyExists) continue;
      // Se descartada pelo usuário, pula
      if (discardedKeys.has(key)) continue;

      // Verifica se é uma despesa com padrão recorrente mensal:
      // Média de ocorrências por mês deve ser moderada (ex.: <= 3.5 transações/mês)
      // OU pertencer a categorias/palavras-chave típicas de contas/recorrência
      const avgTxsPerMonth = cluster.transactions.length / cluster.months.size;
      const isUtilityOrSubscription = /\b(?:aluguel|condominio|condom[ií]nio|energia|luz|enel|equatorial|copel|cemig|light|agua|[aá]gua|sabesp|sanepar|copasa|embasa|gas|g[aá]s|comgas|ultragaz|internet|fibra|telecom|claro|vivo|tim|oi|net|escola|faculdade|mensalidade|curso|udemy|alura|netflix|spotify|amazon|prime|disney|hbo|max|apple|youtube|deezer|globo|paramount|seguro|porto|unimed|sulamerica|bradesco\s*saude|plano\s*de\s*sa[uú]de|fatura|cartao|cart[aã]o|prestacao|presta[cç][aã]o|financiamento)\b/i.test(cluster.cleanMerchant);

      if (avgTxsPerMonth > 3.5 && !isUtilityOrSubscription) continue;

      // Calcula o dia de vencimento típico (mediana)
      const days = cluster.transactions.map((t) => Number(String(t.data || '').slice(8, 10)) || 10).sort((a, b) => a - b);
      const medianDay = days[Math.floor(days.length / 2)] || 10;

      // Calcula o valor médio
      const sum = cluster.transactions.reduce((acc, t) => acc + (Number(t.valor) || 0), 0);
      const avgAmount = Math.round((sum / cluster.transactions.length) * 100) / 100;

      // Categoria mais frequente
      let topCategory = 'Outros';
      let maxCatCount = 0;
      for (const [cat, cnt] of cluster.categories.entries()) {
        if (cnt > maxCatCount) {
          maxCatCount = cnt;
          topCategory = cat;
        }
      }

      // Conta mais frequente
      let topContaId = '';
      let maxAccCount = 0;
      for (const [accId, cnt] of cluster.accounts.entries()) {
        if (cnt > maxAccCount) {
          maxAccCount = cnt;
          topContaId = accId;
        }
      }
      const conta = topContaId ? contaById.get(String(topContaId)) : null;
      const contaNome = conta ? conta.nome : 'Sem conta vinculada';

      // Data de vencimento no período ativo (ex: 2026-11)
      const pParts = activePeriod.split('-');
      const y = Number(pParts[0]);
      const m = Number(pParts[1]);
      const lastDayOfMonth = new Date(y, m, 0).getDate();
      const clampedDay = Math.min(medianDay, lastDayOfMonth);
      const dueDateIso = `${activePeriod}-${String(clampedDay).padStart(2, '0')}`;

      // Verifica se já houve pagamento efetuado deste merchant neste período ativo
      const alreadyPaidThisMonth = (model.lancamentos || []).some((l) => {
        if (l.tipo !== 'despesa' || l.status !== 'efetivado') return false;
        if (isCardPurchase(l)) return false;
        if (isCardBillPaymentText(l.descricao || l.description, l.categoriaId || l.cat)) return false;
        const p = l.period || String(l.data || '').slice(0, 7);
        if (p !== activePeriod) return false;
        const c = cleanMerchantDescription(l.descricao).toLowerCase();
        return c === key || c.includes(key) || key.includes(c);
      });

      // Sugestão prevista nunca é 'atrasada': sem confirmação do usuário ela é
      // só 'aberta' (mesmo se o dia típico já passou) ou 'paga' quando o
      // pagamento já foi observado no extrato neste período.
      const predictedStatus = alreadyPaidThisMonth ? 'paga' : 'aberta';

      predicted.push({
        isPredicted: true,
        predictedKey: key,
        occurrenceId: `predicted::${key}::${dueDateIso}`,
        contaPagarId: `predicted-${key}`,
        id: `predicted-${key}`,
        descricao: cluster.cleanMerchant,
        valor: avgAmount,
        vencimento: dueDateIso,
        periodo: activePeriod,
        recorrencia: 'mensal',
        categoriaId: topCategory,
        contaId: topContaId,
        contaNome,
        status: predictedStatus,
        isBaseOccurrence: true,
        badgeLabel: 'Previsto via Open Finance',
        historyMonthsCount: cluster.months.size
      });
    }

    predicted.sort((a, b) => a.vencimento.localeCompare(b.vencimento));
    return predicted;
  }

  // =========================================================================
  // GERADOR INTELIGENTE DE ORÇAMENTOS (MÉDIA DE 3 MESES + REDUÇÃO VARIÁVEL)
  // =========================================================================
  function calculateSmartBudgetsSuggestion(state, referenceDate) {
    const model = (state?.today && state?.lancamentos) ? state : buildNormalizedModel(state, referenceDate);
    const today = model.today;
    const p1 = addMonthsToPeriod(today.period, -1);
    const p2 = addMonthsToPeriod(today.period, -2);
    const p3 = addMonthsToPeriod(today.period, -3);
    const targetMonths = [p1, p2, p3];

    // Agrupa gastos por categoria nos últimos 3 meses fechados
    const expensesByCategory = new Map();
    for (const l of model.lancamentos || []) {
      if (l.tipo !== 'despesa' || l.status !== 'efetivado' || l.isTransfer) continue;
      const p = l.period || String(l.data || '').slice(0, 7);
      if (!targetMonths.includes(p)) continue;
      const cat = l.categoriaId || 'Outros';

      if (!expensesByCategory.has(cat)) {
        expensesByCategory.set(cat, {
          categoriaId: cat,
          totalsByMonth: { [p1]: 0, [p2]: 0, [p3]: 0 },
          total3m: 0
        });
      }
      const entry = expensesByCategory.get(cat);
      const v = Number(l.valor) || 0;
      entry.totalsByMonth[p] = round2(entry.totalsByMonth[p] + v);
      entry.total3m = round2(entry.total3m + v);
    }

    const variableCategoriesRegex = /\b(?:alimenta[cç][aã]o|restaurante|bar|lanchonete|delivery|ifood|lazer|compras|vestu[aá]rio|viagem|turismo|streaming|tecnologia|tech|app|entretenimento|jogos)\b/i;

    const suggestions = [];

    for (const [cat, data] of expensesByCategory.entries()) {
      if (data.total3m <= 10.00) continue; // ignora categorias insignificantes

      const avgMonthly = round2(data.total3m / 3);
      const isVariable = variableCategoriesRegex.test(cat);

      let suggestedLimit = avgMonthly;
      let reductionPct = 0;
      let note = 'Limite baseado na média dos últimos 3 meses';

      if (isVariable) {
        // Redução sugerida de 8% (entre 5% e 10%) nas variáveis
        reductionPct = 8;
        suggestedLimit = round2(avgMonthly * 0.92);
        // Arredonda para dezenas mais próximas (ex: R$ 342 -> R$ 340)
        suggestedLimit = Math.max(50, Math.round(suggestedLimit / 10) * 10);
        note = `Redução sugerida de ${reductionPct}% sobre a média de ${formatBRLInline(avgMonthly)}`;
      } else {
        // Categorias essenciais/fixas: margem de arredondamento superior
        suggestedLimit = Math.max(50, Math.ceil(avgMonthly / 10) * 10);
        note = `Teto de proteção alinhado à média de ${formatBRLInline(avgMonthly)}`;
      }

      suggestions.push({
        categoriaId: cat,
        avgMonthly,
        suggestedLimit,
        isVariable,
        reductionPct,
        note,
        total3m: data.total3m
      });
    }

    suggestions.sort((a, b) => b.suggestedLimit - a.suggestedLimit);
    return suggestions;
  }

  // =========================================================================
  // OaaS: Auto-Sugestão e Gestão de Escopo (PF vs. PJ vs. Dedutível IRPF)
  // =========================================================================

  function autoSuggestTxScope(tx) {
    if (!tx) return 'pf';
    const raw = String(tx.description || tx.descricao || tx.rawDescription || '').toLowerCase();
    const cat = String(tx.category || tx.cat || tx.categoriaId || '').toLowerCase();
    
    // 1. Dedutível IRPF (Saúde, Educação, Previdência, Doações legais)
    const isDeductible = /\b(saude|saúde|medic|médic|dentist|odonto|hospital|laborat|clinica|clínica|farmac|farmácia|exame|terapia|psicolog|psiquiatr|fisioterap|oftalmo|educac|educação|escola|colegio|colégio|faculdade|universidade|pos-graduacao|pós-graduação|curso|mensalidade escolar|previdencia|previdência|pgbl|pensao alimenticia|pensão alimentícia)\b/i.test(cat) ||
      /\b(hospital|clinica|laboratorio|medico|dentista|farmacia|colegio|faculdade|escola|unimed|bradesco saude|sulamerica|previdencia|pgbl|drogamarys|farma)\b/i.test(raw);
    if (isDeductible) return 'irpf';

    // 2. Profissional / PJ (Despesas e receitas da atividade profissional, MEI, freelancers, ferramentas)
    const isProfessional = /\b(pj|profissional|honorario|honorário|consultoria|prestacao de servico|prestação de serviço|prestacao de servicos|prestação de serviços|nota fiscal|nf-e|nfe|das\s*mei|simples nacional|servidor|hospedagem|hostinger|hostgator|aws|azure|google cloud|meta ads|google ads|dominio|domínio|ferramenta de trabalho|escritorio|coworking|contabilidade|contador)\b/i.test(cat) ||
      /\b(honorarios|honorários|consultoria|nf-e|nfe|das mei|simples nacional|hostinger|hostgator|hospedagem|aws|azure|google ads|meta ads|github|topmediai|contabilidade|contador|prestacao de servico|prestação de serviço|prestacao de servicos|prestação de serviços|pro-labore|pró-labore)\b/i.test(raw);
    if (isProfessional) return 'pj';

    return 'pf';
  }

  function getTxEffectiveScope(tx, txScopesMap = {}) {
    const txId = String(tx.id || tx.txId || '');
    if (txScopesMap && txScopesMap[txId]) {
      return txScopesMap[txId];
    }
    return autoSuggestTxScope(tx);
  }

  // =========================================================================
  // OaaS: Raio-X de Vazamentos Financeiros (90 dias)
  // =========================================================================

  function computeLeakRadar90Days(state, referenceDate) {
    const m = state?.lancamentos && state?.contas ? state : buildNormalizedModel(state, referenceDate);
    const today = getTodayParts(referenceDate);
    const todayIso = today.iso;

    // Data de 90 dias atrás
    const [y, mon, d] = todayIso.split('-').map(Number);
    const dt90 = new Date(Date.UTC(y, mon - 1, d - 90));
    const date90Iso = dt90.toISOString().slice(0, 10);

    const txs90 = (m.lancamentos || []).filter((t) => {
      if (!t || t.status !== 'efetivado' || t.isTransfer) return false;
      const dStr = String(t.data || t.dateStr || '').slice(0, 10);
      return dStr >= date90Iso && dStr <= todayIso;
    });

    let feesAndInterestTotal = 0;
    let expenses90Total = 0;
    const feesItems = [];
    // Fonte única das assinaturas: a mesma lista exibida na aba
    // "Assinaturas e recorrências" (selectSubscriptionsOverview), com os
    // critérios estritos do PR #3 — só despesa recorrente real (valor
    // estável, periodicidade mensal/anual), fora salário/pró-labore/
    // reembolso/estorno/rendimento, pedágio/transporte variável, mercado,
    // restaurante e demais gastos variáveis. Antes o Raio-X usava o
    // detectFinancialLeak frouxo (qualquer comerciante em 2+ meses virava
    // "assinatura" anualizada x12), gerando dezenas de assinaturas falsas
    // e economia potencial de ~90% do gasto.
    const subsOverview = selectSubscriptionsOverview(m, referenceDate);
    const activeSubscriptions = (subsOverview.items || []).map((it) => ({
      cleanName: it.nome,
      rawName: it.nome,
      amount: it.custoMensal,
      annualImpact: it.custoAnual,
      latestDate: it.ultimaCobrancaISO,
      bank: it.bancoNome || it.contaNome || 'Cartão/Conta',
      category: it.categoria || 'Assinatura',
      periodicidade: it.periodicidade,
      ocorrencias: it.ocorrencias
    })).filter((sub) => !/\b(?:salario|pro labore|reembolso|estorno|rendimento|pedagio|sem parar|veloe|conectcar)\b/.test(
      foldSearchText(`${sub.cleanName} ${sub.category}`)
    )).sort((a, b) => b.annualImpact - a.annualImpact);
    const subMerchantKeys = new Set(activeSubscriptions.map((sub) => String(sub.cleanName || '').toLowerCase()));
    let microExpensesTotal = 0;
    let microExpensesCount = 0;
    const microCategoryMap = new Map();

    for (const t of txs90) {
      const leak = detectFinancialLeak(t, m.lancamentos);
      const amt = Math.abs(Number(t.valor ?? t.signedDisplayAmount ?? 0));
      if (t.tipo === 'despesa' || t.flowType === 'expense') expenses90Total += amt;

      if (leak) {
        if (leak.type === 'bank_fee' || leak.type === 'interest_tax') {
          feesAndInterestTotal += amt;
          feesItems.push({
            id: t.id,
            description: t.descricao || t.description,
            cleanName: leak.cleanName,
            amount: amt,
            date: t.data || t.dateStr,
            type: leak.type,
            bank: t.bankLabel || t.bank || 'Banco'
          });
        }
        // Assinaturas não vêm mais daqui: ver subsOverview acima.
      }

      // Microtransações (<= R$ 40) sem duplicar tarifas/assinaturas da lista
      // oficial e sem pedágio/transporte variável nem pagamento de fatura.
      if (t.flowType === 'expense' && amt > 0 && amt <= 40) {
        const microDesc = String(t.descricao || t.description || '');
        const microCat = String(t.cat || t.categoriaId || '');
        const isVariableTransport = /\b(?:pedagio|ped[aá]gio|sem\s*parar|veloe|conectcar|estacionamento|uber|99\s*app|99app|taxi|t[aá]xi|combustivel|combust[ií]vel)\b/i.test(microDesc)
          || /\b(?:pedagio|ped[aá]gio|estacionamento|uber|taxi|t[aá]xi|combustivel|combust[ií]vel)\b/i.test(microCat);
        const isSubCharge = subMerchantKeys.has(cleanBankDescription(microDesc).cleanName.toLowerCase())
          || microCat.toLowerCase().includes('assinaturas digitais');
        if ((!leak || (leak.type !== 'bank_fee' && leak.type !== 'interest_tax'))
          && !isSubCharge && !isVariableTransport
          && !isCardBillPaymentText(microDesc, microCat)) {
          microExpensesTotal += amt;
          microExpensesCount += 1;
          const cName = t.cat || 'Outros';
          microCategoryMap.set(cName, (microCategoryMap.get(cName) || 0) + amt);
        }
      }
    }

    const subscriptionsAnnualizedTotal = round2(activeSubscriptions.reduce((acc, sub) => acc + sub.annualImpact, 0));
    const subscriptionsMonthlyTotal = round2(activeSubscriptions.reduce((acc, sub) => acc + sub.amount, 0));

    feesAndInterestTotal = round2(feesAndInterestTotal);
    microExpensesTotal = round2(microExpensesTotal);
    const feesAnnualized = round2(feesAndInterestTotal * 4);
    const microMonthlyAvg = round2(microExpensesTotal / 3);
    const microPotentialSavingsAnnual = round2(microMonthlyAvg * 12 * 0.40);
    // Teto de sanidade: a economia potencial nunca passa do gasto anualizado
    // observado nos próprios 90 dias (evita totais irreais tipo R$ 300 mil/ano).
    const annualizedExpensesCap = round2(expenses90Total * 4);
    const totalAnnualSavings = Math.min(
      round2(feesAnnualized + subscriptionsAnnualizedTotal + microPotentialSavingsAnnual),
      annualizedExpensesCap
    );

    const prioritizedActions = [];

    if (activeSubscriptions.length > 0 && subscriptionsAnnualizedTotal > 0) {
      const topSubsNames = activeSubscriptions.slice(0, 3).map((s) => s.cleanName).join(', ');
      prioritizedActions.push({
        id: 'action_subscriptions',
        pillar: 'subscriptions',
        savingsValue: subscriptionsAnnualizedTotal,
        title: `Revisar ou cancelar ${activeSubscriptions.length} assinaturas ativas`,
        badge: `${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(subscriptionsAnnualizedTotal)}/ano`,
        description: `Detectamos serviços como ${topSubsNames} que somam ${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(subscriptionsMonthlyTotal)}/mês.`,
        icon: 'subscription',
        copilotPrompt: `Analise minhas assinaturas ativas encontradas no extrato (${topSubsNames}). Quais delas têm planos gratuitos ou opções de cancelamento/renegociação mais vantajosas? Me ajude a cortar despesas recorrentes.`,
        itemsCount: activeSubscriptions.length,
        sampleItems: activeSubscriptions.slice(0, 4)
      });
    }

    if (feesAndInterestTotal > 0 && feesAnnualized > 0) {
      prioritizedActions.push({
        id: 'action_fees',
        pillar: 'fees',
        savingsValue: feesAnnualized,
        title: 'Pedir estorno de tarifas e migrar para Serviços Essenciais Bacen',
        badge: `${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(feesAnnualized)}/ano`,
        description: `Você pagou ${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(feesAndInterestTotal)} em tarifas/juros nos últimos 90 dias (${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(feesAnnualized)} ao ano).`,
        icon: 'bank',
        copilotPrompt: `Gere um pedido formal embasado na Resolução Bacen nº 3.919/2010 e no Código de Defesa do Consumidor solicitando ao meu banco o estorno de tarifas de conta e a alteração da minha conta para o pacote de Serviços Essenciais gratuitos sem tarifa mensal.`,
        itemsCount: feesItems.length,
        sampleItems: feesItems.slice(0, 3)
      });
    }

    if (microExpensesCount > 0 && microPotentialSavingsAnnual > 0) {
      prioritizedActions.push({
        id: 'action_micro',
        pillar: 'micro',
        savingsValue: microPotentialSavingsAnnual,
        title: 'Plano de contenção para gastos formiga (< R$ 40)',
        badge: `${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(microPotentialSavingsAnnual)}/ano`,
        description: `${microExpensesCount} microcompras somaram ${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(microExpensesTotal)} no trimestre (~${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(microMonthlyAvg)}/mês). Cortar 40% poupa ${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(microPotentialSavingsAnnual)}/ano.`,
        icon: 'micro',
        copilotPrompt: `Meus gastos formiga (compras abaixo de R$ 40) somaram ${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(microExpensesTotal)} nos últimos 3 meses (~${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(microMonthlyAvg)}/mês). Sugira uma estratégia prática para economizar 40% desses microgastos sem perder qualidade de vida.`,
        itemsCount: microExpensesCount,
        topCategories: Array.from(microCategoryMap.entries()).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([c, v]) => ({ category: c, total: v }))
      });
    }

    // Contrato com o modal (fiflow-data.js): ele lê act.priority ('P1'|'P2'|
    // 'P3') e act.savingsValue. Antes as ações só traziam badge/pillar, por
    // isso o selo saía "—" e a economia "R$ 0,00". Ordena pela economia
    // real de cada pilar, aplica o teto de sanidade proporcionalmente
    // (soma das ações == totalAnnualSavings, nunca acima dele) e só mantém
    // ação com economia > 0.
    prioritizedActions.sort((a, b) => b.savingsValue - a.savingsValue);
    const rawActionsTotal = round2(prioritizedActions.reduce((acc, act) => acc + act.savingsValue, 0));
    if (rawActionsTotal > 0 && totalAnnualSavings < rawActionsTotal) {
      const factor = totalAnnualSavings / rawActionsTotal;
      for (const act of prioritizedActions) act.savingsValue = round2(act.savingsValue * factor);
      const scaledTotal = round2(prioritizedActions.reduce((acc, act) => acc + act.savingsValue, 0));
      if (prioritizedActions.length > 0 && scaledTotal !== totalAnnualSavings) {
        prioritizedActions[0].savingsValue = round2(prioritizedActions[0].savingsValue + (totalAnnualSavings - scaledTotal));
      }
    }
    const rankedActions = prioritizedActions.filter((act) => act.savingsValue > 0).slice(0, 3);
    const priorityLabels = ['Alta', 'Média', 'Baixa'];
    rankedActions.forEach((act, idx) => {
      act.priority = `P${idx + 1}`;
      act.priorityLabel = `P${idx + 1} • ${priorityLabels[idx] || 'Baixa'}`;
      act.badge = `${new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 }).format(act.savingsValue)}/ano`;
    });

    return {
      referenceDate: todayIso,
      period90Days: { start: date90Iso, end: todayIso },
      totalTransactionsAnalyzed: txs90.length,
      feesAndInterestTotal,
      feesQuarterly: feesAndInterestTotal,
      feesAnnualized,
      feesCount: feesItems.length,
      feeItems: feesItems.slice(0, 10),
      activeSubscriptions,
      subscriptionsMonthlyTotal,
      subscriptionsAnnualizedTotal,
      subscriptionsAnnualized: subscriptionsAnnualizedTotal,
      subscriptionsCount: activeSubscriptions.length,
      microExpensesTotal,
      microtransactionsQuarterly: microExpensesTotal,
      microExpensesCount,
      microtransactionsCount: microExpensesCount,
      microMonthlyAvg,
      microPotentialSavingsAnnual,
      totalAnnualSavings,
      prioritizedActions: rankedActions,
      actions: rankedActions
    };
  }

  // =========================================================================
  // OaaS: Calculadora de Pró-Labore Seguro (PF vs. PJ)
  // =========================================================================

  function computeProLaboreCalculation(state, { taxRatePct = 6, period = 'month', txScopesMap = {} } = {}) {
    const m = state?.lancamentos && state?.contas ? state : buildNormalizedModel(state);
    const today = getTodayParts();
    const currentPeriod = today.period;
    const currentYear = String(today.year);

    const txs = (m.lancamentos || []).filter((t) => {
      if (!t || t.status !== 'efetivado' || t.isTransfer) return false;
      const dStr = String(t.data || t.dateStr || '');
      if (period === 'month' || period === 'current_month') return dStr.startsWith(currentPeriod);
      if (period === '30d' || period === 'last_30_days') {
        const dt30 = new Date(Date.UTC(today.year, today.month - 1, today.day - 30)).toISOString().slice(0, 10);
        return dStr >= dt30 && dStr <= today.iso;
      }
      if (period === '3m' || period === 'last_90_days') {
        const dt3m = new Date(Date.UTC(today.year, today.month - 1, today.day - 90)).toISOString().slice(0, 10);
        return dStr >= dt3m && dStr <= today.iso;
      }
      if (period === 'year' || period === 'year_to_date') return dStr.startsWith(currentYear);
      return true;
    });

    let receitasPJ = 0;
    let despesasPJ = 0;
    let despesasDedutíveisIRPF = 0;

    for (const t of txs) {
      const scope = getTxEffectiveScope(t, txScopesMap);
      const amt = Math.abs(Number(t.valor ?? t.signedDisplayAmount ?? 0));

      if (t.flowType === 'income') {
        if (scope === 'pj') {
          receitasPJ += amt;
        }
      } else {
        if (scope === 'pj') {
          despesasPJ += amt;
        } else if (scope === 'irpf') {
          despesasDedutíveisIRPF += amt;
        }
      }
    }

    let hasExplicitIncomePJ = receitasPJ > 0;
    if (!hasExplicitIncomePJ) {
      const totalIncomes = txs.filter((t) => t.flowType === 'income').reduce((acc, t) => acc + Math.abs(Number(t.valor || 0)), 0);
      receitasPJ = totalIncomes * 0.70;
    }

    const lucroOperacional = Math.max(0, receitasPJ - despesasPJ);
    const rate = Math.max(0, Math.min(100, Number(taxRatePct) || 6));
    const reservaImposto = Math.round(receitasPJ * (rate / 100) * 100) / 100;
    const proLaboreSeguro = Math.max(0, Math.round((lucroOperacional - reservaImposto) * 100) / 100);

    return {
      period,
      taxRatePct: rate,
      hasExplicitIncomePJ,
      receitasPJ: Math.round(receitasPJ * 100) / 100,
      despesasPJ: Math.round(despesasPJ * 100) / 100,
      despesasDedutíveisIRPF: Math.round(despesasDedutíveisIRPF * 100) / 100,
      lucroOperacional: Math.round(lucroOperacional * 100) / 100,
      reservaImposto,
      proLaboreSeguro,
      operationalIncome: Math.round(receitasPJ * 100) / 100,
      operationalExpenses: Math.round(despesasPJ * 100) / 100,
      taxReserveAmount: reservaImposto,
      safeWithdrawal: proLaboreSeguro
    };
  }

  // =========================================================================
  // OaaS: Pacote do Contador & Relatório Fiscal IRPF Estruturado
  // =========================================================================

  function buildAccountantPackageData(state, { year, txScopesMap = {} } = {}) {
    const m = state?.lancamentos && state?.contas ? state : buildNormalizedModel(state);
    const targetYear = String(year || getTodayParts().year);

    const txsYear = (m.lancamentos || []).filter((t) => {
      if (!t || t.status !== 'efetivado' || t.isTransfer) return false;
      return String(t.data || t.dateStr || '').startsWith(`${targetYear}-`);
    });

    const rendimentosPF = [];
    const rendimentosPJ = [];
    const despesasOperacionaisPJ = [];
    const despesasDedutíveisIRPF = [];
    const despesasPessoaisPF = [];

    const monthlyBreakdown = new Map();
    for (let i = 1; i <= 12; i++) {
      const ym = `${targetYear}-${String(i).padStart(2, '0')}`;
      monthlyBreakdown.set(ym, { ym, mesNum: i, entradasPF: 0, entradasPJ: 0, despesasOperacionais: 0, despesasDedutíveis: 0, despesasPF: 0 });
    }

    for (const t of txsYear) {
      const scope = getTxEffectiveScope(t, txScopesMap);
      const amt = Math.abs(Number(t.valor ?? t.signedDisplayAmount ?? 0));
      const ym = String(t.data || t.dateStr || '').slice(0, 7);
      const mData = monthlyBreakdown.get(ym);

      const row = {
        id: t.id,
        date: t.data || t.dateStr,
        dateStr: t.data || t.dateStr,
        description: t.descricao || t.description,
        cleanName: cleanBankDescription(t.descricao || t.description).cleanName,
        category: t.cat || t.categoriaId || 'Outros',
        cat: t.cat || t.categoriaId || 'Outros',
        scope,
        bank: t.bankLabel || t.bank || t.bankName || 'Conta',
        bankName: t.bankLabel || t.bank || t.bankName || 'Conta',
        amount: amt
      };

      if (t.flowType === 'income') {
        if (scope === 'pj') {
          rendimentosPJ.push(row);
          if (mData) mData.entradasPJ = round2(mData.entradasPJ + amt);
        } else {
          rendimentosPF.push(row);
          if (mData) mData.entradasPF = round2(mData.entradasPF + amt);
        }
      } else {
        if (scope === 'pj') {
          despesasOperacionaisPJ.push(row);
          if (mData) mData.despesasOperacionais = round2(mData.despesasOperacionais + amt);
        } else if (scope === 'irpf') {
          despesasDedutíveisIRPF.push(row);
          if (mData) mData.despesasDedutíveis = round2(mData.despesasDedutíveis + amt);
        } else {
          despesasPessoaisPF.push(row);
          if (mData) mData.despesasPF = round2(mData.despesasPF + amt);
        }
      }
    }

    const totalEntradasPF = rendimentosPF.reduce((a, b) => a + b.amount, 0);
    const totalEntradasPJ = rendimentosPJ.reduce((a, b) => a + b.amount, 0);
    const totalOperacionalPJ = despesasOperacionaisPJ.reduce((a, b) => a + b.amount, 0);
    const totalDedutivelIRPF = despesasDedutíveisIRPF.reduce((a, b) => a + b.amount, 0);
    const totalPessoalPF = despesasPessoaisPF.reduce((a, b) => a + b.amount, 0);

    const bankBalances = (m.contas || []).map((acc) => ({
      name: acc.nome || acc.name,
      bank: acc.bankLabel || acc.bank || 'Instituição',
      balance: round2(acc.saldo || 0),
      isCredit: Boolean(acc.isCredit)
    }));

    const monthlySummary = Array.from(monthlyBreakdown.values()).map((mb) => ({
      month: mb.ym,
      incomePf: mb.entradasPF,
      incomePj: mb.entradasPJ,
      expensesPj: mb.despesasOperacionais,
      deductibleIrpf: mb.despesasDedutíveis
    }));

    return {
      year: targetYear,
      generatedAt: new Date().toISOString(),
      titularName: m.titular || 'Titular da Conta',
      titularDoc: m.documento || 'Cadastro Pessoa Física / Jurídica',
      totals: {
        totalEntradasPF: round2(totalEntradasPF),
        totalEntradasPJ: round2(totalEntradasPJ),
        totalOperacionalPJ: round2(totalOperacionalPJ),
        totalDedutivelIRPF: round2(totalDedutivelIRPF),
        totalPessoalPF: round2(totalPessoalPF)
      },
      rendimentosPF,
      rendimentosPJ,
      despesasOperacionaisPJ,
      despesasDedutíveisIRPF,
      despesasPessoaisPF,
      monthlyBreakdown: Array.from(monthlyBreakdown.values()),
      monthlySummary,
      bankBalances,
      incomes: {
        pf: rendimentosPF,
        pj: rendimentosPJ,
        totalPf: round2(totalEntradasPF),
        totalPj: round2(totalEntradasPJ),
        countPf: rendimentosPF.length,
        countPj: rendimentosPJ.length
      },
      expensesPj: {
        list: despesasOperacionaisPJ,
        total: round2(totalOperacionalPJ),
        count: despesasOperacionaisPJ.length
      },
      deductibleIrpf: {
        list: despesasDedutíveisIRPF,
        total: round2(totalDedutivelIRPF),
        count: despesasDedutíveisIRPF.length
      },
      bankAccounts: bankBalances.map((b) => ({
        bankName: b.bank,
        accountName: b.name,
        balance: b.balance,
        type: b.isCredit ? 'Cartão de Crédito' : 'Conta Corrente'
      }))
    };
  }

  function resolveCategorySourceCode(tx) {
    if (tx?.userEditedCat === true) return 'manual';
    const raw = String(tx?.categoryLayer || tx?.categorySource || '').trim().toLowerCase();
    if (['manual','rule','history','dictionary','keyword','ai','bank','auto','identification'].includes(raw)) return raw;
    if (tx?.ruleAppliedId) return 'rule';
    return 'auto';
  }

  function resolveCategorySourceMeta(tx) {
    const code = resolveCategorySourceCode(tx);
    const meta = {
      manual: ['Manual', 'Categoria definida ou ajustada manualmente por você.'],
      rule: ['Regra', 'Categoria aplicada por uma regra sua.'],
      history: ['Histórico', 'Categoria repetida do seu histórico para este estabelecimento.'],
      dictionary: ['Dicionário', 'Estabelecimento conhecido do dicionário FiFlow.'],
      keyword: ['Palavra-chave', 'Sinal reconhecido na descrição do lançamento.'],
      ai: ['IA', 'Categoria sugerida ou aplicada pelo Copiloto IA.'],
      bank: ['Banco', 'Categoria importada da instituição via Open Finance.'],
      identification: ['Identificar', 'Sem evidência suficiente; precisa da sua identificação.'],
      auto: ['Auto', 'Classificação automática antiga, sem camada registrada.']
    }[code];
    return {
      code,
      label: meta[0],
      badgeClass: code === 'ai' ? 'bg-purple/10 text-purple' : 'bg-bgray-100 text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50',
      tooltip: tx?.categoryJustification || meta[1],
      confidence: tx?.categoryConfidence ?? null,
      justification: tx?.categoryJustification || meta[1]
    };
  }

  function selectCategorySourceStats(state, referenceDate) {
    const model = state?.lancamentos ? state : buildNormalizedModel(state, referenceDate);
    const stats = { total: 0, manual: 0, rule: 0, history: 0, dictionary: 0, keyword: 0, ai: 0, bank: 0, auto: 0, identification: 0 };
    for (const tx of model.lancamentos || []) {
      if (!tx || tx.status !== 'efetivado') continue;
      stats.total += 1;
      const code = resolveCategorySourceCode(tx);
      stats[code] = (stats[code] || 0) + 1;
    }
    return stats;
  }

  // Status por item (conta/cartão) de uma conexão Open Finance, derivado
  // SOMENTE de dados reais já persistidos do item Pluggy:
  // - pluggyStatus: status nativo do item (metadata.pluggyStatus, gravado
  //   pelo sync a partir de item.status: UPDATED, UPDATING,
  //   WAITING_USER_INPUT, LOGIN_ERROR, OUTDATED, ERROR, CREATED...);
  // - connectionStatus: status mapeado em bank_connections
  //   (connected | pending | error | disconnected);
  // - status interno da instituição + hasError/isStale do seletor.
  // Sem nenhum desses dados, retorna 'sem_dados' — a UI mostra "Status não
  // informado" e nenhuma ação, em vez de inventar um estado saudável.
  // action: 'reconnect' (widget Pluggy em modo update), 'sync'
  // (POST /api/pluggy/sync com itemId) ou null.
  // ------------------------------------------------------------------
  // P1 Organizze→FiFlow (28/12/2026): personalização do Painel.
  // Registro dos cards REAIS do Painel (index.html), na ordem da tela.
  // Persistência: store.preferences.dashboardCards = { <key>: boolean }
  // (campo aditivo; ausência = padrão). Fallback é TODOS ligados.
  //
  // Card crítico: 'radar' é a superfície de ALERTAS proativos do Painel —
  // os insights dele carregam severity 'danger'/'warning' (ex.:
  // cash_flow_risk e burn_rate 'danger' em fiflow-insights.js). Esconder
  // o Radar esconderia alertas de risco, então ele é marcado critical e
  // NUNCA é desligado pela preferência (resolve força true e a UI mostra
  // o toggle travado). Nenhum outro card do Painel carrega alerta de
  // segurança/risco — KPIs, carteira, gráficos e Copiloto são informativos.
  const DASHBOARD_CARDS = Object.freeze([
    { key: 'radar', label: 'Radar Financeiro', critical: true },
    { key: 'kpis', label: 'Receita, Despesa e Economia do mês', critical: false },
    { key: 'carteira', label: 'Minha Carteira (contas e cartões)', critical: false },
    { key: 'fluxo', label: 'Fluxo de Caixa Mensal', critical: false },
    { key: 'eficiencia', label: 'Eficiência Financeira', critical: false },
    { key: 'copiloto', label: 'Copiloto IA', critical: false }
  ]);

  // Sanitiza o mapa salvo: só chaves conhecidas, só booleanos. Crítico
  // nunca é persistido como desligado.
  function normalizeDashboardCards(input) {
    const out = {};
    if (!input || typeof input !== 'object') return out;
    for (const card of DASHBOARD_CARDS) {
      if (card.critical) continue;
      if (typeof input[card.key] === 'boolean') out[card.key] = input[card.key];
    }
    return out;
  }

  // Mapa efetivo key->visível a partir de store.preferences (ou direto do
  // mapa dashboardCards). Sem preferência válida = todos ligados.
  function resolveDashboardCards(preferences) {
    const saved = normalizeDashboardCards(
      preferences && typeof preferences === 'object' ? preferences.dashboardCards : preferences
    );
    const out = {};
    for (const card of DASHBOARD_CARDS) {
      out[card.key] = card.critical ? true : (saved[card.key] !== undefined ? saved[card.key] : true);
    }
    return out;
  }

  function resolvePluggyItemStatus(opts = {}) {
    const pluggy = String(opts.pluggyStatus || '').trim().toUpperCase();
    const conn = String(opts.connectionStatus || '').trim().toLowerCase();
    const internal = String(opts.status || '').trim().toLowerCase();
    const hasError = Boolean(opts.hasError || opts.lastError);
    const isStale = Boolean(opts.isStale);

    const erro = { key: 'erro', label: 'Erro', badgeClass: 'bg-error-50 text-error-300 dark:bg-error-500/10', action: 'reconnect' };
    const acao = { key: 'acao_necessaria', label: 'Ação necessária', badgeClass: 'bg-amber-50 text-amber-700 dark:bg-amber-400/10 dark:text-amber-300', action: 'reconnect' };
    const sincronizando = { key: 'sincronizando', label: 'Sincronizando', badgeClass: 'bg-bgray-100 text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50', action: null };
    const atualizado = isStale
      ? { key: 'desatualizado', label: 'Desatualizado', badgeClass: 'bg-error-50 text-error-300 dark:bg-error-500/10', action: 'sync' }
      : { key: 'atualizado', label: 'Atualizado', badgeClass: 'bg-success-50 text-success-300 dark:bg-success-300/10', action: 'sync' };

    if (pluggy) {
      if (pluggy === 'LOGIN_ERROR' || pluggy === 'ERROR') return erro;
      if (pluggy === 'OUTDATED' || pluggy === 'WAITING_USER_INPUT') return acao;
      if (pluggy === 'UPDATING' || pluggy === 'CREATED' || pluggy === 'UPDATING_LOGIN' || pluggy === 'UPDATING_ACCOUNTS') return sincronizando;
      if (pluggy === 'UPDATED') return hasError ? erro : atualizado;
      // Status nativo desconhecido: cai para os demais sinais reais.
    }
    if (hasError || conn === 'error' || internal === 'erro') return erro;
    if (conn === 'disconnected' || internal === 'inativo') {
      return { key: 'desconectado', label: 'Desconectado', badgeClass: 'bg-error-50 text-error-300 dark:bg-error-500/10', action: 'reconnect' };
    }
    if (conn === 'pending' || internal === 'pendente') return sincronizando;
    if (conn === 'connected' || internal === 'ativo') return atualizado;
    return { key: 'sem_dados', label: 'Status não informado', badgeClass: 'bg-bgray-100 text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50', action: null };
  }

  // Missão Malvo (28/12/2026): ciclos oficiais de sincronização Open
  // Finance — 3x ao dia, às 7h, 13h e 20h (horário de Brasília). Não há
  // sincronização manual: o card de conexão mostra o status da missão,
  // a última atualização e a previsão do próximo ciclo.
  const OPEN_FINANCE_CYCLE_HOURS_BRT = [7, 13, 20];

  function resolveNextOpenFinanceCycle(referenceDate) {
    const ref = referenceDate instanceof Date ? referenceDate : new Date();
    let brtHour = null;
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Sao_Paulo',
        hour: 'numeric',
        hourCycle: 'h23'
      }).formatToParts(ref);
      const h = parts.find((p) => p.type === 'hour');
      brtHour = h ? Number(h.value) % 24 : null;
    } catch { brtHour = null; }
    if (brtHour === null || Number.isNaN(brtHour)) brtHour = ref.getHours();
    for (const hour of OPEN_FINANCE_CYCLE_HOURS_BRT) {
      if (brtHour < hour) return { hour, dayLabel: 'hoje', label: `hoje às ${hour}h` };
    }
    return { hour: OPEN_FINANCE_CYCLE_HOURS_BRT[0], dayLabel: 'amanhã', label: `amanhã às ${OPEN_FINANCE_CYCLE_HOURS_BRT[0]}h` };
  }

  function resolveMissionConnectionStatus(opts = {}) {
    const itemStatus = opts.itemStatus || null;
    const conn = String(opts.connectionStatus || '').trim().toLowerCase();
    const nextSyncLabel = resolveNextOpenFinanceCycle(opts.referenceDate).label;
    if (conn === 'expired' || conn === 'revoked' || conn === 'error' || itemStatus?.action === 'reconnect') {
      return { key: 'reconexao_necessaria', label: 'Reconexão necessária', nextSyncLabel };
    }
    if (itemStatus?.key === 'sincronizando' || conn === 'pending') {
      return { key: 'sincronizando', label: 'Sincronizando', nextSyncLabel };
    }
    return { key: 'atualizado', label: 'Atualizado', nextSyncLabel };
  }

  function resolveDataTrustState(opts = {}, referenceDate) {
    const {
      isOpenFinance = false,
      lastSyncAt = null,
      hasError = false,
      isPending = false,
      isEstimated = false,
      isClosedOrPaid = false
    } = opts || {};

    const refMs = (referenceDate instanceof Date ? referenceDate : new Date()).getTime();
    let hoursSinceSync = null;
    let hasAbsurdSyncDate = false;
    if (lastSyncAt) {
      const parsedMs = new Date(lastSyncAt).getTime();
      if (!Number.isNaN(parsedMs)) {
        if (parsedMs > refMs + 86400000) {
          hasAbsurdSyncDate = true;
        } else {
          hoursSinceSync = (refMs - parsedMs) / 3600000;
        }
      }
    }
    if (isOpenFinance && hasAbsurdSyncDate && !hasError && !isPending) {
      return {
        state: 'desatualizado',
        label: 'Desatualizado',
        badgeClass: 'bg-error-50 text-error-300 dark:bg-error-500/10',
        detail: 'Data de sincronização inválida recebida da fonte.'
      };
    }

    if (hasError || (isOpenFinance && hoursSinceSync !== null && hoursSinceSync > 48)) {
      return {
        state: 'desatualizado',
        label: 'Desatualizado',
        badgeClass: 'bg-error-50 text-error-300 dark:bg-error-500/10',
        detail: hasError
          ? 'Conexão com erro de sincronização.'
          : 'Última sincronização há mais de 48h.'
      };
    }
    if (isPending) {
      return {
        state: 'pendente',
        label: 'Pendente',
        badgeClass: 'bg-bgray-100 text-bgray-700 dark:bg-darkblack-500 dark:text-bgray-50',
        detail: 'Aguardando confirmação ou conclusão da sincronização.'
      };
    }
    if (isEstimated && !isClosedOrPaid) {
      return {
        state: 'estimado',
        label: 'Estimado',
        badgeClass: 'bg-amber-50 text-amber-700 dark:bg-amber-400/10 dark:text-amber-300',
        detail: 'Valor calculado com base nos lançamentos sincronizados até o momento.'
      };
    }
    return {
      state: 'confirmado',
      label: 'Confirmado',
      badgeClass: 'bg-success-50 text-success-300 dark:bg-success-300/10',
      detail: 'Dado validado e atualizado.'
    };
  }

  function extractInstallmentInfoFromDesc(desc) {
    const clean = String(desc || '')
      .toUpperCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '');
    const match = clean.match(/\b(?:PARC(?:ELA)?\s*)?(\d{1,2})\s*(?:\/|DE)\s*(\d{1,2})\b/);
    if (!match) return null;
    const current = Number(match[1]);
    const total = Number(match[2]);
    if (!Number.isFinite(current) || !Number.isFinite(total)) return null;
    if (current < 1 || total < 2 || total > 48 || current > total) return null;
    const baseName = String(desc || '')
      .replace(/\s*\(?(?:PARC(?:ELA)?\s*)?\d{1,2}\s*(?:\/|DE)\s*\d{1,2}\)?/gi, '')
      .replace(/[-–—\s]+$/g, '')
      .trim();
    return {
      current,
      total,
      baseName: baseName || String(desc || 'Compra parcelada').trim()
    };
  }

  function selectInstallmentsOverview(state, referenceDate) {
    const model = (state?.contas && state?.lancamentos) ? state : buildNormalizedModel(state, referenceDate);
    const today = model.today || getTodayParts(referenceDate);
    const accById = new Map((model.contas || []).map((c) => [String(c.id), c]));

    // Base de receita mensal média (últimos 3 meses efetivados) para calcular % de comprometimento
    const incomeByMonth = new Map();
    for (const l of model.lancamentos || []) {
      if (l.status !== 'efetivado' || l.tipo !== 'receita' || !l.period) continue;
      incomeByMonth.set(l.period, (incomeByMonth.get(l.period) || 0) + (Number(l.valor) || 0));
    }
    const recentIncomeMonths = Array.from(incomeByMonth.keys()).sort().slice(-3);
    const avgMonthlyIncome = recentIncomeMonths.length > 0
      ? round2(recentIncomeMonths.reduce((s, m) => s + (incomeByMonth.get(m) || 0), 0) / recentIncomeMonths.length)
      : 0;

    const itemsMap = new Map();

    // Dedupe entre origens: o mesmo parcelamento pode vir como grupo
    // explícito, detecção "X/Y" e cluster de fatura futura (ex.: MOVIDA
    // aparecia duas vezes e dobrava o saldo); a origem mais confiável
    // (explícito > detectado > fatura futura) é a que fica. Mas mesmo
    // cartão + nome contido + mesmo valor NÃO basta quando há evidência
    // que distingue contratos (total de parcelas ou parcela atual
    // diferentes; na mesma origem, também próximo mês ou restantes
    // diferentes): contratos mensais sucessivos do mesmo estabelecimento
    // (ex.: locação MOVIDA renovada todo mês) são distintos e não podem
    // colapsar nem sumir do saldo.
    // Grafias-alias do mesmo estabelecimento ("MOVIDA RAC GOT6" x
    // "MOVIDA PARTICIPACOES": nenhuma contém a outra, só o primeiro token
    // coincide) só deduplicam com evidência forte entre origens
    // diferentes: mesmo cartão, mesmo valor, mesmo próximo mês e mesmos
    // restantes (ou mesma parcela atual/total). Sem isso, ficam as duas
    // linhas, distinguidas pelo detalheDistincao — nunca apagar saldo
    // por semelhança de nome/valor.
    const foldName = (v) => foldSearchText(v);
    const ORIGEM_LABELS = {
      grupo: 'Grupo explícito',
      detectado: 'Detectado na fatura (X/Y)',
      fatura_futura: 'Fatura futura'
    };
    const MESES_PT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
    const fmtMes = (period) => {
      const m = /^(\d{4})-(\d{2})$/.exec(String(period || ''));
      return m ? `${MESES_PT[Number(m[2]) - 1] || m[2]}/${m[1]}` : null;
    };
    // Rótulo que distingue linhas parecidas na tela: origem, cartão,
    // próximo vencimento e parcela atual/total (ou restantes).
    const installmentDetail = (it) => {
      const parts = [ORIGEM_LABELS[it.origem] || it.origem || 'Origem não informada'];
      if (it.cartaoNome) parts.push(it.cartaoNome);
      const prox = fmtMes(it.proximaParcelaMes);
      if (prox) parts.push(`próxima parcela ${prox}`);
      if (it.parcelaAtual !== null && it.parcelaAtual !== undefined && it.totalParcelas) {
        parts.push(`parcela ${it.parcelaAtual}/${it.totalParcelas} (${it.parcelasRestantes} restante${it.parcelasRestantes === 1 ? '' : 's'})`);
      } else {
        parts.push(`${it.parcelasRestantes} restante${it.parcelasRestantes === 1 ? '' : 's'}`);
      }
      return parts.join(' · ');
    };
    const isSameInstallment = (existing, candidate) => {
      if (String(existing.cartaoId || '') !== String(candidate.cartaoId || '')) return false;
      const va = Number(existing.valorParcela) || 0;
      const vb = Number(candidate.valorParcela) || 0;
      if (!(va > 0 && vb > 0 && Math.abs(va - vb) <= Math.max(0.02, va * 0.01))) return false;
      const a = foldName(existing.estabelecimento);
      const b = foldName(candidate.estabelecimento);
      if (!a || !b) return false;
      const containedName = a === b || (a.length >= 4 && b.includes(a)) || (b.length >= 4 && a.includes(b));
      const firstToken = (v) => v.split(' ')[0] || '';
      const aliasName = !containedName
        && firstToken(a).length >= 4 && firstToken(a) === firstToken(b);
      if (!containedName && !aliasName) return false;
      const known = (v) => v !== null && v !== undefined && v !== '';
      // Evidência que distingue contratos: não colapsar.
      if (known(existing.totalParcelas) && known(candidate.totalParcelas)
        && Number(existing.totalParcelas) !== Number(candidate.totalParcelas)) return false;
      if (known(existing.parcelaAtual) && known(candidate.parcelaAtual)
        && Number(existing.parcelaAtual) !== Number(candidate.parcelaAtual)) return false;
      if (existing.origem && existing.origem === candidate.origem) {
        // Mesma origem usa a mesma convenção de datas/contagem: próximo
        // mês ou restantes diferentes são contratos distintos (ids/chaves
        // distintos já nasceram separados nessa origem).
        if (known(existing.proximaParcelaMes) && known(candidate.proximaParcelaMes)
          && existing.proximaParcelaMes !== candidate.proximaParcelaMes) return false;
        if (known(existing.parcelasRestantes) && known(candidate.parcelasRestantes)
          && Number(existing.parcelasRestantes) !== Number(candidate.parcelasRestantes)) return false;
      }
      if (containedName) return true;
      // Alias: só com evidência forte entre origens diferentes.
      if (!existing.origem || !candidate.origem || existing.origem === candidate.origem) return false;
      if (!known(existing.proximaParcelaMes) || existing.proximaParcelaMes !== candidate.proximaParcelaMes) return false;
      const sameRestantes = known(existing.parcelasRestantes) && known(candidate.parcelasRestantes)
        && Number(existing.parcelasRestantes) === Number(candidate.parcelasRestantes);
      const sameParcela = known(existing.totalParcelas) && known(candidate.totalParcelas)
        && known(existing.parcelaAtual) && known(candidate.parcelaAtual);
      return sameRestantes || sameParcela;
    };
    const alreadyListed = (candidate) =>
      Array.from(itemsMap.values()).some((it) => isSameInstallment(it, candidate));

    // 1. Grupos explícitos (store.installmentGroups)
    for (const g of model.gruposParcela || []) {
      const acc = accById.get(String(g.contaId));
      const totalParcelas = Math.max(2, Number(g.totalParcelas) || 2);
      const parcelas = Array.isArray(g.parcelas) ? g.parcelas : [];
      // Parcela paga = efetivada até hoje, sem contar o mesmo número duas
      // vezes. Sem nenhuma paga, parcelaAtual é 0 (antes assumia 1 e o
      // saldo restante perdia uma parcela).
      const paidByNumero = new Map();
      for (const p of parcelas) {
        if (p.status !== 'efetivado' || (p.data && p.data > today.iso)) continue;
        const numero = Number(p.numeroParcela) || (paidByNumero.size + 1);
        if (!paidByNumero.has(numero)) paidByNumero.set(numero, p);
      }
      const paidList = Array.from(paidByNumero.values())
        .sort((a, b) => (Number(a.numeroParcela) || 0) - (Number(b.numeroParcela) || 0));
      const latestPaid = paidList[paidList.length - 1] || null;
      const parcelaAtual = latestPaid
        ? Math.min(totalParcelas, Math.max(...paidList.map((p) => Number(p.numeroParcela) || 0), paidList.length))
        : 0;
      const parcelasRestantes = Math.max(0, totalParcelas - parcelaAtual);
      const valorParcela = round2(g.valorParcela || latestPaid?.valor || parcelas[0]?.valor || 0);
      if (valorParcela <= 0) continue;

      const basePeriod = (latestPaid?.period && /^\d{4}-\d{2}$/.test(latestPaid.period))
        ? latestPaid.period
        : ((g.primeiraData && /^\d{4}-\d{2}/.test(g.primeiraData))
          ? addMonthsToPeriod(g.primeiraData.slice(0, 7), Math.max(0, parcelaAtual - 1))
          : today.period);
      const mesConclusao = addMonthsToPeriod(basePeriod, parcelasRestantes);
      const estClean = cleanBankDescription(g.descricao || 'Compra parcelada').cleanName || g.descricao;
      // Próxima parcela: mês seguinte à última paga; sem nenhuma paga,
      // o mês da primeira parcela (basePeriod já é esse mês). Sem data
      // conhecida, null — não inventar vencimento.
      const proximaParcelaMes = parcelasRestantes <= 0 ? null
        : (latestPaid ? addMonthsToPeriod(basePeriod, 1)
          : ((g.primeiraData && /^\d{4}-\d{2}/.test(g.primeiraData)) ? basePeriod : null));
      const candidate = {
        cartaoId: String(g.contaId || ''), estabelecimento: estClean, valorParcela,
        parcelaAtual, totalParcelas, parcelasRestantes, proximaParcelaMes, origem: 'grupo'
      };
      if (alreadyListed(candidate)) continue;
      const key = `${g.contaId}::${estClean.toLowerCase()}::${totalParcelas}::${g.id || proximaParcelaMes || ''}`;

      itemsMap.set(key, {
        id: g.id,
        estabelecimento: estClean,
        cartaoId: String(g.contaId || ''),
        cartaoNome: acc?.nome || 'Cartão',
        bancoNome: acc?.bankLabel || 'Instituição',
        cor: acc?.color || '#FF7A00',
        parcelaAtual,
        totalParcelas,
        parcelasRestantes,
        valorParcela,
        valorTotal: round2(valorParcela * totalParcelas),
        saldoRestante: round2(valorParcela * parcelasRestantes),
        ultimoMesLancado: basePeriod,
        mesConclusao,
        proximaParcelaMes,
        origem: 'grupo',
        origemLabel: ORIGEM_LABELS.grupo
      });
    }

    // 2. Detecção automática em lançamentos de cartão de crédito
    const detectedGroups = new Map();
    for (const l of model.lancamentos || []) {
      if (l.accountType !== 'credit' || l.tipo !== 'despesa' || l.isTransfer) continue;
      if (l.grupoParcelaId) continue;
      const info = extractInstallmentInfoFromDesc(l.descricao || l.description);
      if (!info) continue;

      const estClean = cleanBankDescription(info.baseName).cleanName || info.baseName;
      const key = `${l.contaId}::${estClean.toLowerCase()}::${info.total}`;
      if (!detectedGroups.has(key)) detectedGroups.set(key, []);
      detectedGroups.get(key).push({ tx: l, info, estClean });
    }

    for (const [key, list] of detectedGroups.entries()) {
      if (itemsMap.has(key)) continue;
      // Mesmo número de parcela lançado duas vezes (reconexão/duplicidade
      // de fatura) não pode inflar restantes nem saldo: fica uma por número.
      const dedupeByNumero = (entries) => {
        const byNumero = new Map();
        for (const e of entries) {
          if (!byNumero.has(e.info.current)) byNumero.set(e.info.current, e);
        }
        return Array.from(byNumero.values());
      };
      const realizedList = dedupeByNumero(list
        .filter((e) => e.tx.status === 'efetivado' && (!e.tx.data || e.tx.data <= today.iso)))
        .sort((a, b) => (b.info.current - a.info.current) || String(b.tx.data).localeCompare(String(a.tx.data)));
      const totalParcelas = Math.max(...list.map((e) => e.info.total));
      const parcelaAtual = realizedList.length > 0 ? realizedList[0].info.current : 0;
      // Restantes sai da conta paga/total — não do tamanho da lista futura,
      // que pode trazer duplicadas ou parcelas já pagas como "previsto".
      const parcelasRestantes = Math.max(0, totalParcelas - parcelaAtual);
      if (parcelasRestantes <= 0) continue;
      const futureList = dedupeByNumero(list
        .filter((e) => (e.tx.status === 'previsto' || (e.tx.data && e.tx.data > today.iso)) && e.info.current > parcelaAtual))
        .sort((a, b) => (a.info.current - b.info.current) || String(a.tx.data).localeCompare(String(b.tx.data)));

      const refEntry = realizedList[0] || futureList[0] || list[0];
      const tx = refEntry.tx;
      const acc = accById.get(String(tx.contaId));
      const valorParcela = round2(tx.valor || 0);
      if (valorParcela <= 0) continue;

      const futureByMes = {};
      let futureSum = 0;
      let maxFutureMes = null;
      for (const fe of futureList) {
        const fMes = (fe.tx.period && /^\d{4}-\d{2}$/.test(fe.tx.period))
          ? fe.tx.period
          : String(fe.tx.data || '').slice(0, 7);
        const fVal = round2(fe.tx.valor || valorParcela);
        if (/^\d{4}-\d{2}$/.test(fMes)) {
          futureByMes[fMes] = round2((futureByMes[fMes] || 0) + fVal);
          if (!maxFutureMes || fMes > maxFutureMes) maxFutureMes = fMes;
        }
        futureSum = round2(futureSum + fVal);
      }

      const missingFutureCount = Math.max(0, parcelasRestantes - futureList.length);
      const saldoRestante = round2(futureSum + missingFutureCount * valorParcela);

      let ultimoMesLancado = today.period;
      if (realizedList.length > 0 && realizedList[0].tx.period && /^\d{4}-\d{2}$/.test(realizedList[0].tx.period)) {
        ultimoMesLancado = realizedList[0].tx.period;
      } else if (futureList.length > 0) {
        const firstFutMes = (futureList[0].tx.period && /^\d{4}-\d{2}$/.test(futureList[0].tx.period))
          ? futureList[0].tx.period
          : today.period;
        ultimoMesLancado = addMonthsToPeriod(firstFutMes, -1);
      }

      const calcEndMes = addMonthsToPeriod(ultimoMesLancado, parcelasRestantes);
      const mesConclusao = (maxFutureMes && maxFutureMes > calcEndMes) ? maxFutureMes : calcEndMes;
      const proximaParcelaMes = futureList.length > 0
        ? ((futureList[0].tx.period && /^\d{4}-\d{2}$/.test(futureList[0].tx.period))
          ? futureList[0].tx.period
          : (String(futureList[0].tx.data || '').slice(0, 7) || addMonthsToPeriod(ultimoMesLancado, 1)))
        : addMonthsToPeriod(ultimoMesLancado, 1);
      if (alreadyListed({
        cartaoId: String(tx.contaId || ''), estabelecimento: refEntry.estClean, valorParcela,
        parcelaAtual, totalParcelas, parcelasRestantes, proximaParcelaMes, origem: 'detectado'
      })) continue;

      itemsMap.set(key, {
        id: `auto-inst-${tx.id}`,
        estabelecimento: refEntry.estClean,
        cartaoId: String(tx.contaId || ''),
        cartaoNome: acc?.nome || tx.accountName || 'Cartão',
        bancoNome: acc?.bankLabel || tx.bankName || 'Instituição',
        cor: acc?.color || tx.bankColor || '#FF7A00',
        parcelaAtual,
        totalParcelas,
        parcelasRestantes,
        valorParcela,
        valorTotal: round2(valorParcela * totalParcelas),
        saldoRestante,
        ultimoMesLancado,
        futureByMes,
        futureCount: futureList.length,
        maxFutureMes,
        mesConclusao,
        proximaParcelaMes,
        origem: 'detectado',
        origemLabel: ORIGEM_LABELS.detectado
      });
    }

    // 3. Fallback para lançamentos futuros de cartão de crédito sem marcador explícito "X/Y" (faturas futuras Pluggy)
    const futureCreditClusters = new Map();
    const capturedTxIds = new Set();
    for (const list of detectedGroups.values()) {
      for (const e of list) capturedTxIds.add(String(e.tx.id));
    }
    for (const l of model.lancamentos || []) {
      if (l.accountType !== 'credit' || l.tipo !== 'despesa' || l.isTransfer) continue;
      if (l.grupoParcelaId || capturedTxIds.has(String(l.id))) continue;
      const p = (l.period && /^\d{4}-\d{2}$/.test(l.period)) ? l.period : String(l.data || '').slice(0, 7);
      if (!p || p <= today.period) continue;
      const val = round2(l.valor || 0);
      if (val <= 0) continue;
      const estClean = cleanBankDescription(l.descricao || l.description).cleanName || String(l.descricao || l.description || 'Parcela futura').trim();
      const cKey = `${l.contaId}::${estClean.toLowerCase()}::${Math.round(val * 100)}`;
      if (!futureCreditClusters.has(cKey)) futureCreditClusters.set(cKey, []);
      futureCreditClusters.get(cKey).push({ tx: l, period: p, val, estClean });
    }
    for (const [cKey, rawFList] of futureCreditClusters.entries()) {
      // Uma parcela por mês: o mesmo lançamento futuro duplicado na fatura
      // não vira duas parcelas restantes.
      const byPeriod = new Map();
      for (const fe of rawFList) {
        if (!byPeriod.has(fe.period)) byPeriod.set(fe.period, fe);
      }
      const fList = Array.from(byPeriod.values());
      fList.sort((a, b) => a.period.localeCompare(b.period));
      const first = fList[0];
      if (alreadyListed({
        cartaoId: String(first.tx.contaId || ''), estabelecimento: first.estClean, valorParcela: first.val,
        parcelaAtual: null, totalParcelas: null, parcelasRestantes: fList.length,
        proximaParcelaMes: first.period, origem: 'fatura_futura'
      })) continue;
      const acc = accById.get(String(first.tx.contaId));
      const futureByMes = {};
      let saldoRestante = 0;
      let maxFutureMes = first.period;
      for (const fe of fList) {
        futureByMes[fe.period] = round2((futureByMes[fe.period] || 0) + fe.val);
        saldoRestante = round2(saldoRestante + fe.val);
        if (fe.period > maxFutureMes) maxFutureMes = fe.period;
      }
      const parcelasRestantes = fList.length;
      const key = `fut-${cKey}`;
      if (itemsMap.has(key)) continue;
      itemsMap.set(key, {
        id: `fut-inst-${first.tx.id}`,
        estabelecimento: first.estClean,
        cartaoId: String(first.tx.contaId || ''),
        cartaoNome: acc?.nome || first.tx.accountName || 'Cartão',
        bancoNome: acc?.bankLabel || first.tx.bankName || 'Instituição',
        cor: acc?.color || first.tx.bankColor || '#FF7A00',
        // Só as parcelas futuras são conhecidas: pagas/total/total da
        // compra são desconhecidos (null), não "1/N" com total = saldo.
        parcelaAtual: null,
        totalParcelas: null,
        parcelasRestantes,
        valorParcela: first.val,
        valorTotal: null,
        saldoRestante,
        ultimoMesLancado: today.period,
        futureByMes,
        futureCount: parcelasRestantes,
        maxFutureMes,
        mesConclusao: maxFutureMes,
        proximaParcelaMes: first.period,
        origem: 'fatura_futura',
        origemLabel: ORIGEM_LABELS.fatura_futura
      });
    }

    const itens = Array.from(itemsMap.values())
      .filter((it) => it.parcelasRestantes > 0)
      .sort((a, b) => b.saldoRestante - a.saldoRestante || b.valorParcela - a.valorParcela);
    for (const it of itens) it.detalheDistincao = installmentDetail(it);

    const saldoParceladoTotal = round2(itens.reduce((s, it) => s + it.saldoRestante, 0));
    const saldoRestantePorCartao = {};
    let mesQuitacaoFinal = null;

    for (const it of itens) {
      saldoRestantePorCartao[it.cartaoId] = round2((saldoRestantePorCartao[it.cartaoId] || 0) + it.saldoRestante);
      if (!mesQuitacaoFinal || it.mesConclusao > mesQuitacaoFinal) {
        mesQuitacaoFinal = it.mesConclusao;
      }
    }

    // Projeção dos próximos 6 meses (a partir do próximo mês)
    const MONTH_NAMES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
    const projecaoMensal = [];
    for (let offset = 1; offset <= 6; offset++) {
      const targetMes = addMonthsToPeriod(today.period, offset);
      const parts = targetMes.split('-');
      const mIdx = Math.max(0, Math.min(11, Number(parts[1]) - 1));
      const label = `${MONTH_NAMES[mIdx]}/${parts[0].slice(2)}`;

      let totalMes = 0;
      for (const it of itens) {
        if (it.futureByMes && it.futureByMes[targetMes] !== undefined) {
          totalMes += it.futureByMes[targetMes];
        } else {
          const firstFuture = addMonthsToPeriod(it.ultimoMesLancado, 1);
          const beyondKnownFuture = !it.maxFutureMes || targetMes > it.maxFutureMes;
          if ((it.futureCount || 0) === 0 || beyondKnownFuture) {
            if (targetMes >= firstFuture && targetMes <= it.mesConclusao) {
              totalMes += it.valorParcela;
            }
          }
        }
      }
      totalMes = round2(totalMes);
      const pctRenda = avgMonthlyIncome > 0 ? round2((totalMes / avgMonthlyIncome) * 100) : null;
      projecaoMensal.push({ mes: targetMes, label, totalParcelas: totalMes, pctRenda });
    }

    return {
      saldoParceladoTotal,
      comprometimentoProximoMes: projecaoMensal[0]?.totalParcelas || 0,
      pctRendaProximoMes: projecaoMensal[0]?.pctRenda ?? null,
      mesQuitacaoFinal,
      avgMonthlyIncome,
      projecaoMensal,
      saldoRestantePorCartao,
      itens
    };
  }

  function selectCreditCardsOverview(state, referenceDate) {
    const model = (state?.contas && state?.lancamentos) ? state : buildNormalizedModel(state, referenceDate);
    const today = model.today || getTodayParts(referenceDate);
    const instById = new Map((model.instituicoes || []).map((i) => [String(i.id), i]));
    const instOverview = selectInstallmentsOverview(model, referenceDate);
    const cards = (model.contas || []).filter((c) => c.tipo === 'cartao');

    const MONTH_NAMES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
    const months6 = [];
    for (let off = -5; off <= 0; off++) {
      const ym = addMonthsToPeriod(today.period, off);
      const p = ym.split('-');
      months6.push({ mes: ym, label: `${MONTH_NAMES[Number(p[1]) - 1]}/${p[0].slice(2)}` });
    }

    const cardItems = cards.map((acc) => {
      const faturas = getFaturasCartao(model, acc.id, referenceDate);
      const faturaAtual = getFaturaAtualCartao(model, acc.id, referenceDate) || faturas[0] || null;
      const inst = instById.get(String(acc.instituicaoId)) || null;
      const cardTxs = (model.lancamentos || []).filter((l) => String(l.contaId) === String(acc.id));
      // Última compra é lançamento efetivado até hoje — parcela futura (2027)
      // não é "última transação" nem serve de fallback de sincronização.
      const ultimaTransacaoISO = cardTxs.find(
        (l) => l.status === 'efetivado' && l.data && l.data <= today.iso
      )?.data || null;
      const ultimaSyncSaneada = firstSaneSyncTimestamp(
        [inst?.ultimaSync, acc.ultimaSync, acc.updatedAt, ultimaTransacaoISO],
        referenceDate
      );
      // Fonte única: dueInfo decide se há vencimento derivável; sem ele,
      // não inventar data pelo ciclo (mesma regra da lista da Carteira).
      const vencimentoSaneadoISO = (acc.dueInfo && !acc.dueInfo.hasDueDate)
        ? null
        : (saneDueDateParts(faturaAtual?.vencimento, referenceDate, -1825, 92)?.iso
          || acc.dueInfo?.dueDateISO
          || null);

      const faturaValor = round2(faturaAtual?.total ?? acc.faturaAberta ?? 0);
      const limiteTotal = round2(acc.limite || 0);
      const limiteUtilizado = round2(Math.max(acc.limiteUtilizado ?? 0, faturaAtual?.limiteUsado ?? 0, faturaValor));
      const limiteDisponivel = acc.availableCreditLimit !== undefined && acc.availableCreditLimit !== null && !Number.isNaN(Number(acc.availableCreditLimit))
        ? round2(Math.max(0, Number(acc.availableCreditLimit)))
        : (acc.hasUsableLimit ? round2(Math.max(0, limiteTotal - limiteUtilizado)) : 0);
      const percentualUtilizado = acc.hasUsableLimit ? round2((limiteUtilizado / limiteTotal) * 100) : 0;
      const saldoParceladoFuturo = round2(instOverview.saldoRestantePorCartao[acc.id] || 0);

      const trustState = resolveDataTrustState({
        isOpenFinance: acc.isOpenFinance,
        lastSyncAt: inst?.ultimaSync || null,
        hasError: inst?.status === 'erro',
        isPending: inst?.status === 'pendente',
        isEstimated: !faturaAtual || faturaAtual.status === 'aberta',
        isClosedOrPaid: faturaAtual?.status === 'fechada' || faturaAtual?.status === 'paga'
      }, referenceDate);

      const billsByMes = new Map(faturas.map((f) => [f.mes, f.total]));
      const evolucao6Meses = months6.map((m) => ({
        mes: m.mes,
        label: m.label,
        total: round2(billsByMes.get(m.mes) || 0)
      }));

      return {
        id: acc.id,
        nome: acc.nome,
        bancoNome: acc.bankLabel,
        lastDigits: acc.lastDigits || '',
        cor: acc.color || '#FF7A00',
        isOpenFinance: acc.isOpenFinance,
        originLabel: acc.originLabel,
        faturaAtualValor: faturaValor,
        faturaAtualMes: faturaAtual?.mes || today.period,
        faturaAtualStatus: faturaAtual?.status || 'aberta',
        vencimentoISO: vencimentoSaneadoISO,
        vencimentoFormatado: vencimentoSaneadoISO
          ? formatIsoDateBR(vencimentoSaneadoISO)
          : 'Não informado',
        limiteTotal,
        limiteUtilizado,
        limiteDisponivel,
        hasUsableLimit: acc.hasUsableLimit,
        percentualUtilizado,
        saldoParceladoFuturo,
        ultimaTransacaoISO,
        ultimaTransacaoFormatada: ultimaTransacaoISO ? formatIsoDateBR(ultimaTransacaoISO) : 'Sem lançamentos',
        ultimaSync: ultimaSyncSaneada,
        ultimaSyncFormatada: acc.isOpenFinance
          ? (ultimaSyncSaneada
            ? (/^\d{4}-\d{2}-\d{2}$/.test(String(ultimaSyncSaneada))
              ? formatIsoDateBR(ultimaSyncSaneada)
              : formatDateTimeBR(ultimaSyncSaneada))
            : 'Não informado')
          : 'Controle manual',
        trustState,
        faturas,
        evolucao6Meses
      };
    });

    const evolucaoMensalConsolidada = months6.map((m, idx) => ({
      mes: m.mes,
      label: m.label,
      total: round2(cardItems.reduce((s, c) => s + (c.evolucao6Meses[idx]?.total || 0), 0))
    }));

    return {
      cards: cardItems,
      months6,
      evolucaoMensalConsolidada,
      totalFaturasAbertas: round2(cardItems.reduce((s, c) => s + c.faturaAtualValor, 0)),
      totalLimiteDisponivel: round2(cardItems.reduce((s, c) => s + c.limiteDisponivel, 0)),
      totalParceladoFuturo: instOverview.saldoParceladoTotal
    };
  }

  function selectSubscriptionsOverview(state, referenceDate) {
    const model = (state?.contas && state?.lancamentos) ? state : buildNormalizedModel(state, referenceDate);
    const today = model.today || getTodayParts(referenceDate);
    const ignoredSet = new Set((model.subscriptionPrefs?.ignoredKeys || []).map((k) => String(k).toLowerCase()));
    const minIso = addMonthsToPeriod(today.period, -12) + '-01';

    const byMerchant = new Map();
    for (const l of model.lancamentos || []) {
      if (l.status !== 'efetivado' || l.tipo !== 'despesa' || l.isTransfer || l.isInvestment) continue;
      if (isCardBillPaymentText(l.descricao || l.description, l.categoriaId || l.cat)) continue;
      if (!l.data || l.data < minIso) continue;
      if (extractInstallmentInfoFromDesc(l.descricao || l.description)) continue;

      const clean = cleanBankDescription(l.descricao || l.description);
      const nome = String(clean.cleanName || l.descricao || '').trim();
      if (!nome || nome.length < 2) continue;
      const key = nome.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
      if (!key) continue;

      if (!byMerchant.has(key)) byMerchant.set(key, []);
      byMerchant.get(key).push({ tx: l, nome });
    }

    const KNOWN_SUB_RX = /NETFLIX|SPOTIFY|AMAZON\s*PRIME|PRIME\s*VIDEO|KINDLE|AWS|DISNEY|GLOBOPLAY|HBO|MAX\b|APPLE|ICLOUD|GOOGLE\s*ONE|YOUTUBE|OPENAI|CHATGPT|CLAUDE|CURSOR|ADOBE|CANVA|NOTION|MICROSOFT|OFFICE|SMART\s*FIT|GYMPASS|WELLHUB|TOTALPASS|BLUEFIT|VIVO|CLARO|TIM\b|OI\b|INTERNET|SEGURO|MELI\+|XBOX|PLAYSTATION|STEAM|ALURA|HOSTINGER/i;
    // Pedágio/transporte variável não é assinatura, mesmo repetindo todo mês
    const VARIABLE_TRANSPORT_CATEGORIES = new Set(['Pedágio', 'Estacionamento', 'Uber / 99 / Táxi', 'Combustível']);
    const VARIABLE_TRANSPORT_RX = /\b(?:PEDAGIO|PED[AÁ]GIO|SEM\s*PARAR|VELOE|CONECTCAR|ESTACIONAMENTO)\b/i;
    const NON_SUBSCRIPTION_DESC_RX = /\b(?:JUROS|IOF|TARIFA|MULTA|ENCARGO|ROTATIVO|CREDITO\s*PARCELADO|REMUNERACAO\s*APLICACAO|RENDIMENTO|SALARIO|PRO\s*LABORE|DECOLAR|AMAZONMKTPLC|AMAZON\s*MARKET|MERCADOLIVRE|MERCADO\s*LIVRE|ALIEXPRESS|SHOPEE|SHEIN|TIKTOK\s*SHOP|MAGALU|MAGAZINE\s*LUIZA|MOVIDA|RENTCARS|UNIDAS|LANCHONETE|CONVENIENCIA|SUPERMERCADO|ATACAD|SHOPPING|SAMSUNG|UBER|99APP|IFOOD|PIX\s*ENVIADO|PIX\s*AGENDADO|PIX\s*RECEBIDO)|LOCALIZA(?:FAST|BR|RAC|_|\b)|^\d{6,}/i;
    const NON_SUBSCRIPTION_CATEGORIES = new Set([
      'Supermercado', 'Atacado / Atacarejo', 'Feira Livre / Sacolão', 'Açougue / Hortifruti', 'Padaria',
      'Restaurante', 'Fast Food', 'Delivery de Comida', 'Café / Lanchonete', 'Conveniência / Lanches', 'Bebidas',
      'Combustível', 'Estacionamento', 'Pedágio', 'Uber / 99 / Táxi', 'Farmácia', 'Compras Online',
      'Roupas e Calçados', 'Salão / Barbearia', 'Cosméticos e Higiene', 'Pet / Veterinário',
      'Presente / Doação', 'Manutenção do Veículo'
    ]);

    const items = [];
    for (const [key, list] of byMerchant.entries()) {
      if (ignoredSet.has(key)) continue;
      if (list.some((e) => NON_SUBSCRIPTION_DESC_RX.test(String(e.tx.descricao || e.tx.description || '')))) continue;
      if (list.some((e) => VARIABLE_TRANSPORT_RX.test(String(e.tx.descricao || e.tx.description || '')))) continue;
      if (list.some((e) => VARIABLE_TRANSPORT_CATEGORIES.has(e.tx.cat || ''))) continue;
      list.sort((a, b) => String(a.tx.data).localeCompare(String(b.tx.data)));
      const distinctMonths = Array.from(new Set(list.map((e) => String(e.tx.data).slice(0, 7))));
      const isKnownSub = KNOWN_SUB_RX.test(key);
      const latestCat = list[list.length - 1]?.tx?.cat || '';

      if (list.length < 2) continue;
      if (!isKnownSub && distinctMonths.length < 2) continue;
      if (!isKnownSub) {
        if (NON_SUBSCRIPTION_CATEGORIES.has(latestCat) && distinctMonths.length < 3) continue;
        const vals = list.map((e) => Number(e.tx.valor) || 0).filter((v) => v > 0);
        const meanVal = vals.reduce((s, v) => s + v, 0) / (vals.length || 1);
        const maxDev = vals.reduce((m, v) => Math.max(m, Math.abs(v - meanVal) / (meanVal || 1)), 0);
        if (maxDev > (NON_SUBSCRIPTION_CATEGORIES.has(latestCat) ? 0.1 : 0.25)) continue;
      }

      // Calcula intervalos em dias entre ocorrências em datas distintas
      const intervals = [];
      for (let i = 1; i < list.length; i++) {
        const dDiff = diffIsoDays(list[i].tx.data, list[i - 1].tx.data);
        if (dDiff !== null && dDiff >= 1) intervals.push(dDiff);
      }

      const avgInterval = intervals.length > 0 ? intervals.reduce((s, d) => s + d, 0) / intervals.length : 30;
      const isAnnual = avgInterval >= 330 && avgInterval <= 395;
      const isMonthly = distinctMonths.length >= 2 && avgInterval >= 18 && avgInterval <= 45;
      if (!isAnnual && !isMonthly && !isKnownSub) continue;

      const periodicidade = isAnnual ? 'anual' : 'mensal';
      const latestEntry = list[list.length - 1];
      const latestTx = latestEntry.tx;
      const daysSinceLast = diffIsoDays(today.iso, latestTx.data);
      if (daysSinceLast !== null && daysSinceLast > (periodicidade === 'anual' ? 400 : 65)) continue;
      const ultimoValor = round2(latestTx.valor || 0);
      if (ultimoValor <= 0) continue;

      const prevList = list.slice(0, -1);
      const avgPrev = prevList.length > 0
        ? round2(prevList.reduce((s, e) => s + (Number(e.tx.valor) || 0), 0) / prevList.length)
        : ultimoValor;
      const variacaoPct = avgPrev > 0 ? round2(((ultimoValor - avgPrev) / avgPrev) * 100) : 0;
      const houveReajuste = variacaoPct >= 5 && Math.abs(ultimoValor - avgPrev) >= 1;

      // Possível duplicidade: 2+ cobranças no mesmo mês com valor semelhante ou em contas diferentes
      const countByMonth = new Map();
      const accountsSet = new Set();
      for (const e of list) {
        const m = String(e.tx.data).slice(0, 7);
        countByMonth.set(m, (countByMonth.get(m) || 0) + 1);
        if (e.tx.contaId) accountsSet.add(String(e.tx.contaId));
      }
      const sameMonthMulti = Array.from(countByMonth.values()).some((cnt) => cnt >= 2);
      const possivelDuplicidade = sameMonthMulti || accountsSet.size > 1;

      const custoMensal = periodicidade === 'anual' ? round2(ultimoValor / 12) : ultimoValor;
      const custoAnual = periodicidade === 'anual' ? ultimoValor : round2(ultimoValor * 12);
      // Próxima cobrança sempre hoje ou no futuro: avança ciclos até sair do passado
      let proximaCobrancaISO = periodicidade === 'anual'
        ? addYearsClamped(latestTx.data, 1)
        : addMonthsClamped(latestTx.data, 1);
      for (let ciclo = 2; proximaCobrancaISO < today.iso && ciclo <= 24; ciclo++) {
        proximaCobrancaISO = periodicidade === 'anual'
          ? addYearsClamped(latestTx.data, ciclo)
          : addMonthsClamped(latestTx.data, ciclo);
      }

      items.push({
        key,
        nome: latestEntry.nome,
        categoria: latestTx.cat || 'Assinaturas Digitais',
        contaId: String(latestTx.contaId || ''),
        contaNome: latestTx.accountName || 'Conta',
        bancoNome: latestTx.bankName || 'Instituição',
        periodicidade,
        ultimoValor,
        valorAnterior: avgPrev,
        variacaoPct,
        houveReajuste,
        custoMensal,
        custoAnual,
        ultimaCobrancaISO: latestTx.data,
        proximaCobrancaISO,
        ocorrencias: list.length,
        possivelDuplicidade
      });
    }

    items.sort((a, b) => b.custoMensal - a.custoMensal);
    const totalAnual = round2(items.reduce((s, it) => s + it.custoAnual, 0));
    const totalMensal = round2(totalAnual / 12);
    const priceIncreaseCount = items.filter((it) => it.houveReajuste).length;
    const duplicateCount = items.filter((it) => it.possivelDuplicidade).length;

    return {
      totalMensal,
      totalAnual,
      count: items.length,
      priceIncreaseCount,
      duplicateCount,
      items
    };
  }

  // ===== Fase 1 (item 9): máscaras de perfil e sessões consolidadas =====

  // Telefone BR: (00) 00000-0000 (celular) ou (00) 0000-0000 (fixo).
  // Só formata a exibição/digitação; não altera o dado salvo além do texto
  // que o próprio usuário confirma ao salvar o perfil.
  function formatPhoneBR(raw) {
    let digits = String(raw || '').replace(/\D/g, '');
    if (digits.startsWith('55') && digits.length > 11) digits = digits.slice(2);
    digits = digits.slice(0, 11);
    if (digits.length <= 2) return digits ? `(${digits}` : '';
    const ddd = digits.slice(0, 2);
    const rest = digits.slice(2);
    if (rest.length <= 4) return `(${ddd}) ${rest}`;
    const cut = rest.length > 8 ? 5 : 4;
    return `(${ddd}) ${rest.slice(0, cut)}-${rest.slice(cut)}`;
  }

  // CEP: 00000-000.
  function formatCepBR(raw) {
    const digits = String(raw || '').replace(/\D/g, '').slice(0, 8);
    if (digits.length <= 5) return digits;
    return `${digits.slice(0, 5)}-${digits.slice(5)}`;
  }

  // Consolida sessões repetidas do mesmo dispositivo/navegador/SO numa linha
  // só (a lista chegava a 20 linhas iguais: cada navegador/perfil/limpeza de
  // dados gera um id novo). Apenas exibição: nenhum dado é apagado aqui;
  // encerrar continua sendo ação explícita do usuário, por grupo.
  function consolidateActiveSessions(sessions, currentSessionId = '') {
    const groups = new Map();
    for (const sess of Array.isArray(sessions) ? sessions : []) {
      if (!sess) continue;
      const device = String(sess.device || 'Navegador Web').trim() || 'Navegador Web';
      const key = [device, sess.browser || '', sess.os || '']
        .map((part) => String(part).trim().toLowerCase()).join('|');
      const lastActiveAt = sess.lastActiveAt || sess.createdAt || null;
      const existing = groups.get(key);
      if (!existing) {
        groups.set(key, {
          key,
          device,
          browser: sess.browser || '',
          os: sess.os || '',
          ids: [String(sess.id)],
          count: 1,
          lastActiveAt,
          isCurrent: String(sess.id) === String(currentSessionId)
        });
      } else {
        existing.ids.push(String(sess.id));
        existing.count += 1;
        if (String(sess.id) === String(currentSessionId)) existing.isCurrent = true;
        if (lastActiveAt && (!existing.lastActiveAt || lastActiveAt > existing.lastActiveAt)) {
          existing.lastActiveAt = lastActiveAt;
        }
      }
    }
    return Array.from(groups.values()).sort((a, b) => {
      if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
      return String(b.lastActiveAt || '').localeCompare(String(a.lastActiveAt || ''));
    });
  }

  // Deduplicação bancária do Painel (computeAnalytics em fiflow-data.js),
  // promovida à camada canônica em 26/12/2026: Painel, Radar, Contas a
  // pagar e Copiloto (servidor + fallback local) deduplicam IGUAL antes de
  // buildNormalizedModel. Antes o Copiloto somava a store crua e divergia
  // dos KPIs da tela. Algoritmo idêntico ao de fiflow-data.js.
  function extractMerchantFingerprint(desc) {
    if (!desc) return { tokens: new Set(), collapsed: '', parcela: '' };
    let s = String(desc).toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

    let parcela = '';
    const m = s.match(/PARCELA\s*(\d+)\s*(?:DE|\/)\s*(\d+)/i);
    if (m) parcela = `PARC_${m[1]}_${m[2]}`;

    s = s.replace(/\(?PARCELA.*?\)?/gi, '');
    s = s.replace(/[^A-Z0-9\s]/g, ' ');

    const noise = new Set([
      'SAO', 'PAULO', 'BELO', 'HORIZONTE', 'HORIZONT', 'SAN', 'FRANCISCO',
      'APARECIDA', 'DE', 'GOIANIA', 'BRASIL', 'BRA', 'BR', 'CA', 'EUA', 'USA',
      'LTDA', 'ME', 'EPP', 'CIA', 'S', 'A', 'COMPRA', 'CARTAO', 'DEB', 'MC',
      'PAGTO', 'PAGAMENTO', 'ON', 'LINE', 'ELETRON', 'COBRANCA'
    ]);

    const rawTokens = s.split(/\s+/).filter((w) => w.length > 1 && !noise.has(w));
    const collapsed = rawTokens.join('');
    return { tokens: new Set(rawTokens), collapsed, parcela };
  }

  function areDuplicateDescriptions(desc1, desc2) {
    if (!desc1 || !desc2) return false;
    if (desc1.trim().toUpperCase() === desc2.trim().toUpperCase()) return true;

    const f1 = extractMerchantFingerprint(desc1);
    const f2 = extractMerchantFingerprint(desc2);

    if (f1.parcela && f2.parcela && f1.parcela !== f2.parcela) return false;

    if (f1.collapsed && f2.collapsed && f1.collapsed === f2.collapsed && f1.collapsed.length >= 4) {
      return true;
    }

    if (f1.collapsed.length >= 6 && f2.collapsed.length >= 6) {
      if (f1.collapsed.includes(f2.collapsed) || f2.collapsed.includes(f1.collapsed)) {
        return true;
      }
    }

    if (f1.tokens.size > 0 && f2.tokens.size > 0) {
      let interCount = 0;
      for (const t of f1.tokens) {
        if (f2.tokens.has(t)) interCount++;
      }
      const unionSize = new Set([...f1.tokens, ...f2.tokens]).size;
      if (interCount >= 2 || (interCount === 1 && [...f1.tokens].some((t) => f2.tokens.has(t) && t.length >= 6))) {
        if (interCount / unionSize >= 0.4) return true;
      }
    }

    return false;
  }

  function deduplicateTransactions(transactions) {
    if (!Array.isArray(transactions) || transactions.length === 0) {
      return { deduplicated: [], removedCount: 0, removedIds: [] };
    }
    // Soft-deletado nunca elimina lançamento vivo na leitura (paridade server).
    const softDeleted = transactions.filter((t) => t && t.deletedAt);
    if (softDeleted.length > 0) {
      const inner = deduplicateTransactions(transactions.filter((t) => !(t && t.deletedAt)));
      return { deduplicated: [...inner.deduplicated, ...softDeleted], removedCount: inner.removedCount, removedIds: inner.removedIds };
    }

    const groups = new Map();
    for (const t of transactions) {
      if (!t) continue;
      const aid = String(t.accountId || 'unassigned');
      const d = String(t.date || t.dateStr || '').slice(0, 10);
      const amt = Number(t.amount) || 0;
      const sign = amt >= 0 ? 'pos' : 'neg';
      const absAmt = (Math.round(Math.abs(amt) * 100) / 100).toFixed(2);
      const key = `${aid}::${d}::${absAmt}::${sign}`;

      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(t);
    }

    const removedIds = [];
    const keptTransactions = [];

    for (const [key, group] of groups.entries()) {
      if (group.length === 1) {
        keptTransactions.push(group[0]);
        continue;
      }

      group.sort((a, b) => {
        const aUser = Boolean(a.userEditedCat);
        const bUser = Boolean(b.userEditedCat);
        if (aUser !== bUser) return bUser ? 1 : -1;

        const aOf = Boolean(a.openFinance);
        const bOf = Boolean(b.openFinance);
        if (aOf !== bOf) return bOf ? 1 : -1;

        const aDescLen = String(a.description || '').length;
        const bDescLen = String(b.description || '').length;
        return bDescLen - aDescLen;
      });

      const keptInGroup = [group[0]];
      for (let i = 1; i < group.length; i++) {
        const candidate = group[i];
        let isDuplicate = false;

        for (const canonical of keptInGroup) {
          if (areDuplicateDescriptions(canonical.description, candidate.description)) {
            isDuplicate = true;
            removedIds.push(candidate.id);
            if (!canonical.userEditedCat && candidate.userEditedCat) {
              canonical.cat = candidate.cat;
              canonical.userEditedCat = true;
            }
            break;
          }
        }

        if (!isDuplicate) {
          keptInGroup.push(candidate);
        }
      }

      keptTransactions.push(...keptInGroup);
    }

    return {
      deduplicated: keptTransactions,
      removedCount: removedIds.length,
      removedIds
    };
  }

  // Período exibido nos KPIs do Painel (lastPeriod de computeAnalytics):
  // último período efetivado até o mês atual; com menos de 2 períodos
  // históricos, o último período efetivado existente. Copiloto usa este
  // mesmo período no "resumo do mês" para bater com a tela ao centavo.
  function selectPainelPeriodo(state, referenceDate) {
    const model = state?.lancamentos ? state : buildNormalizedModel(state, referenceDate);
    const periods = Array.from(new Set(
      (model.lancamentos || [])
        .filter((l) => l.status === 'efetivado' && l.period && /^\d{4}-\d{2}$/.test(l.period))
        .map((l) => l.period)
    )).sort();
    const historical = periods.filter((per) => per <= model.today.period);
    const effective = historical.length >= 2 ? historical : periods;
    return effective[effective.length - 1] || model.today.period;
  }

  const api = {
    autoSuggestTxScope,
    getTxEffectiveScope,
    computeLeakRadar90Days,
    computeProLaboreCalculation,
    buildAccountantPackageData,
    cleanBankDescription,
    detectFinancialLeak,
    cleanMerchantDescription,
    detectRecurringBillsForecast,
    calculateSmartBudgetsSuggestion,
    buildNormalizedModel,
    computeFourViews,
    flowNatureOfLancamento,
    deduplicateTransactions,
    selectPainelPeriodo,
    getSaldoContas,
    getFaturasAbertas,
    getPatrimonioLiquido,
    getReceitaMes,
    getDespesaMes,
    getEconomiaMes,
    getContagemInstituicoes,
    selectWalletSummary,
    selectWalletAccountItems,
    selectWalletCarouselAccounts,
    selectUpcomingBills30Days,
    selectOpenFinanceInstitutions,
    selectHeaderSubtitle,
    getNotificacoes,
    getNotificacoesUnreadCount,
    DEFAULT_NOTIFICATION_PREFS,
    normalizeNotificationPrefs,
    getContasPagarOcorrencias,
    selectContasPagarKPIs,
    getFaturasCartao,
    getFaturaAtualCartao,
    getTodasFaturas,
    getEventosCalendario,
    getResumoCalendario,
    getGastoCategoriaMes,
    selectOrcamentosMes,
    selectOrcamentosKPIs,
    selectMetasEconomia,
    evaluateMetaGastoEvents,
    buildTransactionDisplayRows,
    foldSearchText,
    ruleMatchesSearch,
    sortTransactionRowsByAmount,
    txCountBadgeLabel,
    resolveNextDueDateInfo,
    isYieldCategoryOrDescription,
    isTransferTransaction,
    isCardPurchaseTx,
    isCreditCardPurchaseTx,
    formatIsoDateBR,
    formatDateTimeBR,
    getTodayParts,
    formatCPF,
    isValidCPF,
    getUserInitials,
    computeProfileCompleteness,
    filterUserDocuments,
    buildIrpfAnnualSummaryRows,
    resolveCategorySourceCode,
    resolveCategorySourceMeta,
    selectCategorySourceStats,
    resolveDataTrustState,
    resolvePluggyItemStatus,
    resolveNextOpenFinanceCycle,
    resolveMissionConnectionStatus,
    DASHBOARD_CARDS,
    normalizeDashboardCards,
    resolveDashboardCards,
    formatCountBR,
    buildLancamentosCountLabel,
    percentOfTotal,
    selectInstallmentsOverview,
    selectCreditCardsOverview,
    selectSubscriptionsOverview,
    formatPhoneBR,
    formatCepBR,
    consolidateActiveSessions
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (global) {
    global.FiFlowSelectors = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
