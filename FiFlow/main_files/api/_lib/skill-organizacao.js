// api/_lib/skill-organizacao.js
// Piloto da skill Organização/anomalias (27/12/2026): especialidade
// INVISÍVEL dentro do Copiloto único — sem seletor, sem página nova, no
// máximo 3 chips contextuais. Contrato versionado: a skill só LÊ pelos
// seletores canônicos (mesma fonte de Painel/Radar/Contas), produz
// evidências auditáveis e prepara a próxima ação pelos fluxos que já
// existem (organizar com prévia/digest/confirmação/undo, identificar
// pessoas guiado). Nunca auto-aplica Luna/keyword, nunca identifica
// pessoa por IA e nunca muda natureza estrutural. Todo número exibido
// nasce das evidências deste módulo; a redação é determinística.

import { selectors, insights, buildCanonicalModel, canonicalPeriod } from './canonical-model.js';
import safeOps from '../../assets/js/fiflow-safe-operations.js';

export const ORGANIZATION_SKILL_CONTRACT = Object.freeze({
  id: 'organizacao-anomalias',
  version: 1,
  visible: false,
  maxChips: 3,
  intents: ['attention_today', 'organization_anomalies'],
  readTools: ['summary', 'bills', 'pendencies', 'ai_shadow_preview'],
  writeTools: [], // escrita só pelos fluxos existentes, com prévia/confirmação
  forbidden: [
    'auto_apply_ai_or_keyword',
    'identify_person_by_ai',
    'change_structural_nature',
    'budget_alert_on_generated_ceiling',
    'sum_raw_transactions'
  ],
  evidence: [
    'canonical_totals', 'radar_counts', 'generic_concentration',
    'structural_queue', 'bank_freshness', 'bills'
  ]
});

const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const fmtBRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const formatSkillBRL = (v) => fmtBRL.format(Number(v) || 0);
const fmtDate = (iso) => {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
};

export const STALE_BANK_HOURS = 48;

/**
 * Frescor por banco a partir das instituições canônicas. A data que vale
 * é a da última atualização dos DADOS no banco (metadata.lastUpdatedAt do
 * item), não a da última tentativa de sincronização — tentativa recente
 * com dado velho (caso PicPay parado desde 02/11/2026) é banco parado,
 * não banco saudável.
 */
export function bankFreshness(model, referenceDate) {
  const refMs = (referenceDate instanceof Date ? referenceDate : new Date()).getTime();
  const institutions = selectors.selectOpenFinanceInstitutions(model, referenceDate);
  return institutions
    .filter((inst) => !inst.isManual)
    .map((inst) => {
      const dataUpdatedAt = inst.dataUpdatedAt || inst.lastSyncAt || null;
      const parsedMs = dataUpdatedAt ? new Date(dataUpdatedAt).getTime() : NaN;
      const hoursSinceData = Number.isNaN(parsedMs) ? null : (refMs - parsedMs) / 3600000;
      const stale = inst.hasError || hoursSinceData === null || hoursSinceData > STALE_BANK_HOURS;
      return {
        bankName: inst.bankName,
        status: inst.status,
        hasError: Boolean(inst.hasError),
        dataUpdatedAt,
        lastAttemptAt: inst.lastAttemptAt || null,
        hoursSinceData: hoursSinceData === null ? null : round2(hoursSinceData),
        stale,
        staleReason: inst.hasError
          ? 'erro de sincronização'
          : hoursSinceData === null
            ? 'sem data de atualização dos dados'
            : hoursSinceData > STALE_BANK_HOURS
              ? `dados parados há ${Math.floor(hoursSinceData / 24)} dia(s)`
              : null
      };
    });
}

/**
 * Evidências da skill: só seletores canônicos e a prévia de
 * recategorização já existente (leitura; nada é aplicado aqui).
 */
export function buildOrganizationEvidence(store, args = {}) {
  const referenceDate = args.referenceDate instanceof Date
    ? args.referenceDate
    : (args.referenceDate ? new Date(args.referenceDate) : undefined);
  const model = buildCanonicalModel(store, referenceDate);
  const period = canonicalPeriod(model, referenceDate);

  // Totais do Painel, ao centavo, pelos mesmos seletores da tela.
  const totals = {
    period,
    income: selectors.getReceitaMes(model, period, referenceDate),
    expense: selectors.getDespesaMes(model, period, referenceDate),
    net: selectors.getEconomiaMes(model, period, referenceDate)
  };

  // Radar: mesmos contadores da tela.
  const radarOptions = { referenceDate };
  if (Array.isArray(args.radarDismissedIds)) {
    radarOptions.dismissedMap = Object.fromEntries(
      args.radarDismissedIds.slice(0, 2000).map((id) => [String(id), true]));
  }
  if (args.radarSettings && typeof args.radarSettings === 'object') {
    for (const key of ['idleThreshold', 'idleInactivityDays', 'cdiAnnualRate',
      'burnRateLeadDay', 'burnRateThresholdPct', 'duplicateWindowDays',
      'silentIncreaseMinPct', 'silentIncreaseMinDiff', 'cashFlowHorizonDays']) {
      const v = Number(args.radarSettings[key]);
      if (Number.isFinite(v)) radarOptions[key] = v;
    }
  }
  const analysis = insights.runProactiveAnalysis(model, radarOptions);
  const organization = analysis.organizationInsights || [];
  const action = analysis.actionInsights || [];

  // Concentração em categoria genérica no período, sobre lançamentos
  // normalizados efetivados (transferência/fatura já fora pelo modelo).
  const generic = new Set([...(safeOps.GENERIC_CATEGORIES || [])].map((c) => String(c).toLowerCase()));
  let genericCount = 0; let genericExpense = 0; let genericIncome = 0;
  for (const l of model.lancamentos || []) {
    if (l.status !== 'efetivado' || l.period !== period) continue;
    if (!generic.has(String(l.cat || '').toLowerCase())) continue;
    genericCount += 1;
    if (l.tipo === 'despesa') genericExpense = round2(genericExpense + (Number(l.valor) || 0));
    if (l.tipo === 'receita') genericIncome = round2(genericIncome + (Number(l.valor) || 0));
  }
  const genericShareOfExpense = totals.expense > 0
    ? round2((genericExpense / totals.expense) * 100) : 0;

  // Fila estrutural e baldes da prévia existente — leitura, sem aplicar.
  // Pessoa e estrutural ficam fora de qualquer sugestão da skill.
  let preview = null;
  try { preview = safeOps.buildRecategorizationPreview(store, {}); } catch { preview = null; }
  const structuralQueue = preview?.structuralQueue || { count: 0, absoluteTotal: 0 };
  const personQueue = preview?.identificationQuestions || null;

  const billsPeriod = model.today.period;
  const billsKpis = selectors.selectContasPagarKPIs(model, billsPeriod, referenceDate);

  const freshness = bankFreshness(model, referenceDate);
  const staleBanks = freshness.filter((b) => b.stale);

  const anomalies = [];
  for (const bank of staleBanks) {
    anomalies.push({
      kind: 'stale_bank', bankName: bank.bankName,
      dataUpdatedAt: bank.dataUpdatedAt, reason: bank.staleReason,
      nextAction: 'Reconecte ou sincronize esse banco em Open Finance; até lá, trato os totais como parciais.'
    });
  }
  if (genericCount > 0 && genericShareOfExpense >= 20) {
    anomalies.push({
      kind: 'generic_concentration', count: genericCount,
      expense: genericExpense, shareOfExpense: genericShareOfExpense,
      nextAction: 'Peça "organize minhas pendências com segurança" que eu preparo só o lote confiável para sua confirmação.'
    });
  }
  if (structuralQueue.count > 0) {
    anomalies.push({
      kind: 'structural_queue', count: structuralQueue.count,
      absoluteTotal: structuralQueue.absoluteTotal,
      nextAction: 'Empréstimo/resgate/aplicação não vira categoria comum; só muda de natureza com prévia estrutural e sua confirmação.'
    });
  }
  if (organization.length > 0) {
    anomalies.push({
      kind: 'radar_organization', groups: organization.length,
      nextAction: 'Identifique os maiores grupos um a um; eu mostro a prévia antes de aplicar.'
    });
  }
  if (action.length > 0) {
    anomalies.push({
      kind: 'radar_action', alerts: action.length,
      nextAction: 'Revise os alertas do Radar Financeiro; cada um traz a próxima ação.'
    });
  }

  // Chips contextuais: no máximo 3, por resultado — nunca por tecnologia.
  const chips = [];
  if (organization.length > 0 || genericCount > 0) {
    chips.push({ type: 'send_prompt', label: 'Organizar com segurança', prompt: 'Organize minhas pendências com segurança' });
  }
  chips.push({ type: 'send_prompt', label: 'Identificar pessoas', prompt: 'identificar pessoas' });
  chips.push({ type: 'send_prompt', label: 'Atenção hoje', prompt: 'O que precisa da minha atenção hoje?' });

  return {
    contract: ORGANIZATION_SKILL_CONTRACT,
    period,
    totals,
    radar: { organization: organization.length, action: action.length },
    generic: { count: genericCount, expense: genericExpense, income: genericIncome, shareOfExpense: genericShareOfExpense },
    structuralQueue: { count: structuralQueue.count || 0, absoluteTotal: structuralQueue.absoluteTotal || 0 },
    personQueue: personQueue
      ? { count: personQueue.count || 0, absoluteTotal: personQueue.absoluteTotal || 0 }
      : null,
    bills: {
      period: billsPeriod, open: billsKpis.openCount, overdue: billsKpis.overdueCount,
      total: billsKpis.aPagarNoMes, overdueTotal: billsKpis.atrasadas
    },
    freshness,
    staleBanks,
    anomalies,
    chips: chips.slice(0, ORGANIZATION_SKILL_CONTRACT.maxChips),
    // Total que depende de banco material parado é parcial, nunca exato.
    totalsPartial: staleBanks.length > 0
  };
}

/** Redação determinística em linguagem de Casa, só com números da evidência. */
export function renderOrganizationAnomalies(evidence) {
  const { totals, radar, generic, structuralQueue, staleBanks, bills } = evidence;
  const lines = ['**Organização da sua Casa — o que está fora do lugar**', ''];
  if (staleBanks.length) {
    for (const bank of staleBanks) {
      lines.push(`- **${bank.bankName} parado**: dados atualizados pela última vez em ${fmtDate(bank.dataUpdatedAt) || 'data desconhecida'} (${bank.staleReason}). Não trato esse banco como saudável; os totais abaixo podem estar parciais.`);
    }
  }
  if (generic.count > 0) {
    lines.push(`- **Categoria genérica concentrada**: ${generic.count} lançamento(s) de ${totals.period} ainda em Outros, ${formatSkillBRL(generic.expense)} do saiu (${String(generic.shareOfExpense).replace('.', ',')}%). É o maior buraco para organizar primeiro.`);
  }
  if (radar.organization > 0 || radar.action > 0) {
    lines.push(`- **Radar Financeiro**: ${radar.organization} grupo(s) para organizar e ${radar.action} alerta(s) que precisam de ação (mesmos contadores da tela).`);
  }
  if (structuralQueue.count > 0) {
    lines.push(`- **Fila estrutural**: ${structuralQueue.count} lançamento(s), ${formatSkillBRL(structuralQueue.absoluteTotal)}, de empréstimo/resgate/aplicação. Não vira categoria comum nem receita; só muda de natureza com prévia estrutural e sua confirmação.`);
  }
  if (bills.overdue > 0) {
    lines.push(`- **Contas atrasadas**: ${bills.overdue} conta(s), ${formatSkillBRL(bills.overdueTotal)}.`);
  }
  if (lines.length === 2) {
    lines.push('- Nada fora do lugar agora: sem banco parado, sem concentração em Outros, sem pendência no Radar e sem fila estrutural.');
  }
  lines.push('', `Em ${totals.period} entrou ${formatSkillBRL(totals.income)}, saiu ${formatSkillBRL(totals.expense)} e sobrou ${formatSkillBRL(totals.net)} (mesmos números do Painel${evidence.totalsPartial ? '; parciais enquanto houver banco parado' : ''}).`,
    'Nada foi aplicado: sugestão da IA continua sugestão, pessoa só você identifica e escrita só com prévia e sua confirmação.');
  return lines.join('\n');
}

export function renderAttentionToday(evidence, preferences = []) {
  const { totals, radar, staleBanks, bills } = evidence;
  const priorities = [];
  for (const bank of staleBanks) {
    priorities.push(`${priorities.length + 1}. **${bank.bankName} parado** desde ${fmtDate(bank.dataUpdatedAt) || 'data desconhecida'} (${bank.staleReason}). Reconecte ou sincronize em Open Finance; até lá os totais são parciais.`);
  }
  if (bills.overdue > 0) priorities.push(`${priorities.length + 1}. Resolver ${bills.overdue} conta(s) atrasada(s), ${formatSkillBRL(bills.overdueTotal)}.`);
  else if (bills.open > 0) priorities.push(`${priorities.length + 1}. Acompanhar ${bills.open} conta(s) em aberto, ${formatSkillBRL(bills.total)}.`);
  if (radar.organization > 0 || radar.action > 0) {
    priorities.push(`${priorities.length + 1}. Organizar ${radar.organization} grupo(s) e revisar ${radar.action} alerta(s) do Radar. Peça: "organize minhas pendências com segurança" e eu preparo só o lote confiável para sua confirmação.`);
  }
  if (!priorities.length) priorities.push('Nada urgente hoje: sem banco parado, conta atrasada ou pendência no Radar.');
  const prefs = (preferences || []).slice(0, 3);
  return ['**O que precisa da sua atenção hoje**', ...priorities,
    ...(prefs.length ? ['', `Lembrando do que você pediu: ${prefs.map((x) => x.text).join('; ')}.`] : []),
    '', `Neste mês entrou ${formatSkillBRL(totals.income)}, saiu ${formatSkillBRL(totals.expense)} e sobrou ${formatSkillBRL(totals.net)}${evidence.totalsPartial ? ' (parcial: há banco parado)' : ''}.`].join('\n');
}
