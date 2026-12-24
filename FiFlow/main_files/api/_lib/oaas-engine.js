// api/_lib/oaas-engine.js
// Motor Determinístico de Decisão OaaS (Outcome-as-a-Service) do FiFlow
// Roda sobre os dados do Open Finance / Supabase para gerar diagnósticos,
import categorizationEngine from '../../assets/js/fiflow-categorization-engine.js';
// alertas executivos com 1 clique, detecção de vazamentos e orçamentos sugeridos.

function round2(val) {
  return Math.round((Number(val) || 0) * 100) / 100;
}

function getTodayParts() {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date());
    const y = parts.find(p => p.type === 'year')?.value;
    const m = parts.find(p => p.type === 'month')?.value;
    const d = parts.find(p => p.type === 'day')?.value;
    if (y && m && d) {
      return {
        iso: `${y}-${m}-${d}`,
        year: Number(y),
        month: Number(m),
        day: Number(d),
        period: `${y}-${m}`
      };
    }
  } catch {}
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return {
    iso: `${y}-${m}-${d}`,
    year: y,
    month: Number(m),
    day: Number(d),
    period: `${y}-${m}`
  };
}

export function cleanBankDescription(rawDesc) {
  const original = String(rawDesc || '').trim();
  if (!original) return { cleanName: 'Lançamento', raw: '' };

  let text = original
    .replace(/\b(COMPRA\s+(?:CARTAO|DEB|CRED|NO\s+DEBITO|NO\s+CREDITO)|PAGTO|PAGAMENTO|PGT|DEBITO\s+AUTOMATICO|PGTO|PIX\s+(?:ENVIADO|RECEBIDO|TRANSFERENCIA)|DOC\/TED|TED|DOC|TRANSF|TRANSFERENCIA)\b/gi, ' ')
    .replace(/\b(MC|MASTERCARD|VISA|ELO|AMEX|HIPERCARD|CABAL)\b/gi, ' ')
    .replace(/\b\d{1,2}[\/\-\.]\d{1,2}(?:[\/\-\.]\d{2,4})?\b/g, ' ')
    .replace(/\b(?:PARC|PARCELA)\s*\d+[\/\-]\d+\b/gi, ' ')
    .replace(/[*#_~]/g, ' ')
    .replace(/\b[A-Z0-9]{10,}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (/uber/i.test(text)) text = 'Uber';
  else if (/ifood/i.test(text)) text = 'iFood';
  else if (/netflix/i.test(text)) text = 'Netflix';
  else if (/spotify/i.test(text)) text = 'Spotify';
  else if (/amazon/i.test(text)) text = 'Amazon Prime';
  else if (/sem\s*parar/i.test(text)) text = 'Sem Parar';
  else if (/veloe/i.test(text)) text = 'Veloe';
  else if (/gympass|wellhub/i.test(text)) text = 'Wellhub (Gympass)';
  else if (/totalpass/i.test(text)) text = 'TotalPass';
  else if (/mercado\s*livre|mercadopago/i.test(text)) text = 'Mercado Livre';
  else if (/smart\s*fit/i.test(text)) text = 'Smart Fit';
  else if (/tarifa|tar\s*mensalidade|pacote\s*servicos/i.test(text)) text = 'Tarifa Bancária de Pacote';
  else if (/anuidade/i.test(text)) text = 'Anuidade de Cartão';
  else if (/iof/i.test(text)) text = 'IOF';
  else if (/juros/i.test(text)) text = 'Juros de Financiamento / Rotativo';

  if (!text || text.length < 2) {
    text = original;
  } else {
    text = text.charAt(0).toUpperCase() + text.slice(1);
  }

  return { cleanName: text, raw: original };
}

export function detectFinancialLeaks(transactions = []) {
  const leaks = [];
  const valid = (Array.isArray(transactions) ? transactions : []).filter(t => t && !t.isDemo && !t.deletedAt);

  const SUBSCRIPTION_PATTERNS = [
    /netflix/i, /spotify/i, /prime\s*video|amazon\s*prime/i, /youtube\s*premium/i,
    /disney|star\s*plus|hbo|max/i, /apple\s*music|apple\.com\/bill|icloud/i,
    /sem\s*parar|veloe|conectcar/i, /gympass|wellhub|totalpass|smart\s*fit|bluefit/i,
    /chatgpt|openai|midjourney|claude\.ai|github/i, /globo\s*play|deezer/i
  ];

  const FEE_PATTERNS = [
    /tarifa|tar\s*(?:mens|conta|extrato|ted|doc|pix|saque)|pacote\s*padronizado|cesta\s*servicos/i,
    /manutencao\s*conta/i
  ];

  const INTEREST_PATTERNS = [
    /juros(?:\s+(?:de\s+)?(?:mora|atraso|rotativo|remuneratorios))?/i,
    /multa\s*(?:de\s+atraso)?/i,
    /iof(?:\s+(?:diario|adicional|rotativo))?/i,
    /encargos\s*(?:de\s+financiamento|fatura)?/i
  ];

  for (const t of valid) {
    const desc = t.description || t.cat || '';
    const clean = cleanBankDescription(desc).cleanName;
    const cat = String(t.cat || '');
    const amt = Math.abs(Number(t.amount || t.valor) || 0);
    if (amt <= 0) continue;

    if (t.amount > 0 && !t.type?.includes('credit')) continue; // ignora receitas em conta corrente

    let leakType = null;
    let label = '';
    if (INTEREST_PATTERNS.some(p => p.test(desc) || p.test(cat))) {
      leakType = 'interest_tax';
      label = 'Juros & IOF';
    } else if (FEE_PATTERNS.some(p => p.test(desc) || p.test(cat))) {
      leakType = 'bank_fee';
      label = 'Tarifa Bancária';
    } else if (SUBSCRIPTION_PATTERNS.some(p => p.test(desc) || p.test(clean))) {
      leakType = 'subscription';
      label = 'Assinatura';
    }

    if (leakType) {
      leaks.push({
        id: t.id || t.pluggyTransactionId || `leak_${Math.random()}`,
        transactionId: t.id,
        type: leakType,
        categoryLabel: label,
        cleanName: clean,
        rawDescription: desc,
        amount: round2(amt),
        annualImpact: round2(amt * 12),
        date: t.date || t.transaction_date,
        accountId: t.accountId || t.account_id
      });
    }
  }

  return leaks;
}

export function computeProactiveInsights(store = {}) {
  const { iso: todayIso, year, month, day, period: currentPeriod } = getTodayParts();
  const txs = (Array.isArray(store.transactions) ? store.transactions : []).filter(t => t && !t.isDemo && !t.deletedAt);
  const accounts = (Array.isArray(store.accounts) ? store.accounts : []).filter(a => a && !a.isDemo && a.isActive !== false);

  const insights = [];

  // 1. BURN RATE DE GASTOS
  // Compara o gasto do mês atual até o dia de hoje contra a média dos últimos 3 meses
  const past3Periods = [];
  for (let i = 1; i <= 3; i++) {
    let m = month - i;
    let y = year;
    if (m <= 0) {
      m += 12;
      y -= 1;
    }
    past3Periods.push(`${y}-${String(m).padStart(2, '0')}`);
  }

  const currentMonthExpenses = txs
    .filter(t => t.period === currentPeriod && Number(t.amount) < 0 && !t.isTransfer && !t.isInvestment)
    .reduce((sum, t) => sum + Math.abs(Number(t.amount) || 0), 0);

  const past3ExpensesTotal = txs
    .filter(t => past3Periods.includes(t.period) && Number(t.amount) < 0 && !t.isTransfer && !t.isInvestment)
    .reduce((sum, t) => sum + Math.abs(Number(t.amount) || 0), 0);

  const avg3MonthsExpense = past3Periods.length > 0 ? (past3ExpensesTotal / past3Periods.length) : 0;

  if (avg3MonthsExpense > 500 && day <= 20) {
    const paceThreshold = avg3MonthsExpense * 0.8;
    if (currentMonthExpenses > paceThreshold) {
      const pctOver = Math.round((currentMonthExpenses / avg3MonthsExpense) * 100);
      insights.push({
        id: `burn_rate_${currentPeriod}`,
        type: 'burn_rate',
        priority: 'high',
        title: `Ritmo Acelerado de Gastos (${pctOver}% da média no dia ${day})`,
        description: `Seus gastos variáveis em ${currentPeriod} já somam R$ ${currentMonthExpenses.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}, atingindo 80% da média histórica antes do dia 20.`,
        impact_amount: round2(currentMonthExpenses - (avg3MonthsExpense * (day / 30))),
        impact_period: 'monthly',
        action_label: 'Ver plano de ajuste de despesas',
        action_payload: {
          currentExpense: round2(currentMonthExpenses),
          avgExpense: round2(avg3MonthsExpense),
          suggestedCap: round2(avg3MonthsExpense * 0.9)
        },
        status: 'pending'
      });
    }
  }

  // 2. SALDO OCIOSO EM CONTA CORRENTE (IDLE CASH)
  // Contas correntes com saldo > R$ 500 sem remuneração
  const checkingAccounts = accounts.filter(a => a.type !== 'credit' && a.type !== 'savings');
  const totalCheckingBalance = checkingAccounts.reduce((sum, a) => sum + Math.max(0, Number(a.balance) || 0), 0);

  if (totalCheckingBalance >= 500) {
    const cdiMonthlyRate = 0.0105; // ~13.25% a.a. / 12 ~ 1.05% a.m.
    const monthlyOpportunityLoss = round2(totalCheckingBalance * cdiMonthlyRate);
    const annualOpportunityLoss = round2(totalCheckingBalance * 0.1325);

    insights.push({
      id: `idle_cash_${todayIso.slice(0, 7)}`,
      type: 'idle_cash',
      priority: totalCheckingBalance > 3000 ? 'high' : 'medium',
      title: `R$ ${totalCheckingBalance.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} Ociosos em Conta`,
      description: `Seu saldo em conta corrente está perdendo R$ ${monthlyOpportunityLoss.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}/mês (R$ ${annualOpportunityLoss.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}/ano) frente ao CDI de liquidez diária.`,
      impact_amount: annualOpportunityLoss,
      impact_period: 'annual',
      action_label: 'Mover para Reserva com Liquidez Diária',
      action_payload: {
        idleBalance: round2(totalCheckingBalance),
        monthlyYield: monthlyOpportunityLoss,
        annualYield: annualOpportunityLoss
      },
      status: 'pending'
    });
  }

  // 3. VAZAMENTOS FINANCEIROS (TARIFAS, JUROS E ASSINATURAS)
  const leaks = detectFinancialLeaks(txs);
  const bankFees = leaks.filter(l => l.type === 'bank_fee');
  const interestLeaks = leaks.filter(l => l.type === 'interest_tax');
  const subscriptions = leaks.filter(l => l.type === 'subscription');

  if (bankFees.length > 0) {
    const totalFees90d = bankFees.reduce((s, f) => s + f.amount, 0);
    insights.push({
      id: `fees_leak_${todayIso.slice(0, 7)}`,
      type: 'fee_leak',
      priority: 'high',
      title: `R$ ${totalFees90d.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} em Tarifas Bancárias Detectadas`,
      description: `Identificamos ${bankFees.length} cobrança(s) de tarifas de manutenção/pacote passíveis de estorno integral via Resolução 3.919 do Banco Central.`,
      impact_amount: round2(totalFees90d * 4), // anualizado
      impact_period: 'annual',
      action_label: 'Abrir Kit de Estorno com 1 Clique',
      action_payload: {
        leaks: bankFees.slice(0, 5),
        totalFees: round2(totalFees90d)
      },
      status: 'pending'
    });
  }

  if (interestLeaks.length > 0) {
    const totalInterest = interestLeaks.reduce((s, i) => s + i.amount, 0);
    insights.push({
      id: `interest_leak_${todayIso.slice(0, 7)}`,
      type: 'interest_leak',
      priority: 'critical',
      title: `R$ ${totalInterest.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} em Juros / IOF de Rotativo`,
      description: `Foram debitados encargos de rotativo ou atraso. Liquidar ou renegociar essa dívida evita perdas compostas de mais de 400% ao ano.`,
      impact_amount: round2(totalInterest),
      impact_period: 'one_off',
      action_label: 'Simular Quitação Antecipada',
      action_payload: {
        interestAmount: round2(totalInterest)
      },
      status: 'pending'
    });
  }

  // 4. ORGANIZAÇÃO: sugestões e fila de identificação pelo motor único.
  // Sem chute genérico e sem misturar com alertas de ação.
  const genericCats = new Set(['outros', 'outros recebimentos', 'serviços', 'servicos', 'sem categoria', '']);
  const history = txs.filter((t) => t.cat && !genericCats.has(String(t.cat).toLowerCase()))
    .map((t) => ({ description: t.description, cat: t.cat, userEditedCat: t.userEditedCat, categorySource: t.categorySource }));
  const clusters = new Map();
  for (const t of txs) {
    if (t.isTransfer || !genericCats.has(String(t.cat || '').trim().toLowerCase())) continue;
    const normalized = categorizationEngine.normalizeDescription(t.description || '');
    if (!normalized.merchantKey) continue;
    if (!clusters.has(normalized.merchantKey)) clusters.set(normalized.merchantKey, { normalized, count: 0, total: 0, sampleTx: t, lastDate: null });
    const grp = clusters.get(normalized.merchantKey);
    grp.count += 1;
    grp.total += Math.abs(Number(t.amount) || 0);
    const date = t.date || t.transaction_date || null;
    if (date && (!grp.lastDate || date > grp.lastDate)) grp.lastDate = date;
  }
  for (const grp of clusters.values()) {
    if (grp.count < 2 && grp.total < 50) continue;
    const classified = categorizationEngine.classifyTransaction(
      { description: grp.sampleTx.description, amount: grp.sampleTx.amount },
      { rules: store.userRules || [], history }
    );
    const isQuestion = !classified.category;
    insights.push({
      id: `${isQuestion ? 'identify' : 'orphan'}_${grp.normalized.merchantKey.toLowerCase()}`,
      type: isQuestion ? 'identification_queue' : 'orphan_expenses',
      section: 'organization',
      priority: 'low',
      title: isQuestion ? `Precisa da sua identificação: ${grp.normalized.displayName}` : `Categorizar ${grp.count} gasto(s) em "${grp.normalized.displayName}"`,
      description: isQuestion
        ? `${grp.count} lançamento(s), R$ ${grp.total.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}. ${classified.justification}`
        : `Sugestão "${classified.category}" com ${Math.round(classified.confidence * 100)}% de confiança. ${classified.justification}`,
      impact_amount: round2(grp.total),
      impact_period: 'monthly',
      action_label: isQuestion ? 'Identificar' : `Aprovar Regra: ${grp.normalized.displayName} → ${classified.category}`,
      action_payload: {
        keyword: grp.normalized.displayName,
        categoryName: classified.category,
        confidence: classified.confidence,
        justification: classified.justification,
        source: classified.source,
        totalAmount: round2(grp.total),
        affectedTransactionsCount: grp.count,
        lastDate: grp.lastDate
      },
      status: 'pending'
    });
  }

  // Define insight prioritário do dia (ordem: critical > high > medium > low)
  const priorityOrder = { critical: 4, high: 3, medium: 2, low: 1 };
  insights.sort((a, b) => ((a.section === 'organization') - (b.section === 'organization')) || ((priorityOrder[b.priority] || 0) - (priorityOrder[a.priority] || 0)));
  const priorityInsight = insights.length > 0 ? insights[0] : null;

  return {
    priorityInsight,
    insights,
    leaksCount: leaks.length,
    totalCheckingBalance: round2(totalCheckingBalance),
    currentMonthExpenses: round2(currentMonthExpenses)
  };
}
