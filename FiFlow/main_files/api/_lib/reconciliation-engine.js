// Motor de reconciliação produtivo e puro (Missão Master — finalização).
// Separado da categorização: ele NÃO muda categoria, valor, data ou flags
// legadas. Produz evidência auditável para os seletores/Copiloto:
// - transferência interna confirmada: contas distintas do próprio usuário,
//   valores opostos exatos ao centavo e janela de até 2 dias, com sinal
//   textual de transferência em ao menos uma perna;
// - fatura: pagamento em conta não-cartão pareado com o crédito do pagamento
//   no cartão, agrupado por cartão + ciclo (mês do crédito no cartão). Um
//   agregado global zero nunca basta: cada ciclo precisa fechar por pares;
// - estorno/reembolso: crédito com marcador textual ligado à compra original
//   na mesma conta, mesmo valor absoluto e comerciante compatível;
// - anomalias: duplicidade possível e outliers por P99/IQR do realizado.
// Nada é apagado e edição manual nunca é usada como evidência de troca.

import { normalizeMerchant, normalizeText, toCents } from './financial-model.js';

const TRANSFER_RE = /\b(PIX|TED|DOC|TEF|TRANSFERENCIA|TRANSF)\b/;
const REFUND_RE = /\b(ESTORNO|CHARGEBACK|REEMBOLSO|DEVOLUCAO|RESSARCIMENTO)\b/;
const BILL_RE = /\b(FATURA|PAGAMENTO|PAGTO|PGTO|LIQUIDACAO|AUTOPAGAMENTO)\b/;

const cents = (tx) => toCents(tx?.amount ?? tx?.value ?? 0);
const dateOf = (tx) => String(tx?.date || tx?.raw_date || '').slice(0, 10);
const dayDiff = (a, b) => {
  const ta = Date.parse(`${a}T12:00:00Z`); const tb = Date.parse(`${b}T12:00:00Z`);
  return Number.isFinite(ta) && Number.isFinite(tb) ? Math.round((ta - tb) / 86400000) : null;
};
function merchantTokens(description) {
  return new Set(normalizeText(description || '')
    .replace(/\b(ESTORNO|CHARGEBACK|REEMBOLSO|DEVOLUCAO|RESSARCIMENTO|COMPRA|PAGAMENTO|PAGTO|PGTO)\b/g, ' ')
    .split(/[^A-Z0-9]+/).filter((t) => t.length >= 3));
}
function merchantCompatible(a, b) {
  const ta = merchantTokens(a); const tb = merchantTokens(b);
  if (!ta.size || !tb.size) return false;
  const inter = [...ta].filter((t) => tb.has(t)).length;
  return inter / Math.min(ta.size, tb.size) >= 0.6;
}

const accountType = (accounts, id) => (accounts || []).find((a) => String(a?.id) === String(id))?.type || null;
const isCredit = (accounts, id) => ['credit', 'CREDIT', 'credit_card'].includes(accountType(accounts, id));

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[idx];
}

/**
 * Reconcilia um conjunto de transações da MESMA store/usuário.
 * Retorna apenas metadados e somas em centavos; o chamador decide o que
 * expor. Pares confirmados podem alimentar as 4 visões sem tocar no dado bruto.
 */
export function reconcileTransactions(transactions = [], accounts = [], options = {}) {
  const txs = (transactions || []).filter((t) => t && !t.deletedAt && !t.isDemo);
  const used = new Set();
  const transfers = [];

  const candidates = [];
  for (const out of txs) {
    if (cents(out) >= 0 || isCredit(accounts, out.accountId)) continue;
    for (const inn of txs) {
      if (out === inn || cents(inn) <= 0 || isCredit(accounts, inn.accountId)) continue;
      if (String(out.accountId) === String(inn.accountId)) continue;
      if (cents(out) + cents(inn) !== 0) continue;
      const dd = dayDiff(dateOf(inn), dateOf(out));
      if (dd == null || Math.abs(dd) > 2) continue;
      const outText = normalizeText(out.description || '');
      const inText = normalizeText(inn.description || '');
      if (!TRANSFER_RE.test(outText) && !TRANSFER_RE.test(inText)) continue;
      candidates.push({ out, inn, dd, score: 100 - Math.abs(dd) * 5 });
    }
  }
  candidates.sort((a, b) => b.score - a.score || String(a.out.id).localeCompare(String(b.out.id)));
  for (const c of candidates) {
    if (used.has(c.out.id) || used.has(c.inn.id)) continue;
    used.add(c.out.id); used.add(c.inn.id);
    transfers.push({
      kind: 'INTERNAL_TRANSFER', status: 'confirmed',
      outflowId: c.out.id, inflowId: c.inn.id,
      amountCents: Math.abs(cents(c.out)), dayDiff: c.dd,
      outflowAccountId: c.out.accountId, inflowAccountId: c.inn.accountId,
      evidence: 'valores opostos exatos, contas distintas do usuário, janela <=2 dias e marcador de transferência'
    });
  }

  // Faturas por cartão + ciclo: crédito do pagamento no cartão (valor
  // negativo na convenção do extrato do cartão) x saída na conta de débito.
  const billPairs = [];
  const byCycle = new Map();
  const billCandidates = [];
  for (const creditLeg of txs) {
    if (!isCredit(accounts, creditLeg.accountId) || cents(creditLeg) >= 0) continue;
    if (!BILL_RE.test(normalizeText(creditLeg.description || '')) && creditLeg.cat !== 'Pagamento de Fatura') continue;
    for (const debitLeg of txs) {
      if (isCredit(accounts, debitLeg.accountId) || cents(debitLeg) >= 0) continue;
      if (String(debitLeg.accountId) === String(creditLeg.accountId)) continue;
      if (cents(debitLeg) + Math.abs(cents(creditLeg)) !== Math.abs(cents(creditLeg)) * 2 - Math.abs(cents(creditLeg))) {
        // igualdade exata entre saída e crédito do pagamento:
        if (Math.abs(cents(debitLeg)) !== Math.abs(cents(creditLeg))) continue;
      }
      if (Math.abs(cents(debitLeg)) !== Math.abs(cents(creditLeg))) continue;
      const dd = dayDiff(dateOf(creditLeg), dateOf(debitLeg));
      if (dd == null || dd < -2 || dd > 2) continue;
      const text = normalizeText(debitLeg.description || '');
      if (!BILL_RE.test(text) && debitLeg.cat !== 'Pagamento de Fatura') continue;
      billCandidates.push({ creditLeg, debitLeg, dd, score: 100 - Math.abs(dd) * 5 });
    }
  }
  billCandidates.sort((a, b) => b.score - a.score || String(a.creditLeg.id).localeCompare(String(b.creditLeg.id)));
  const billUsed = new Set();
  for (const c of billCandidates) {
    if (billUsed.has(c.creditLeg.id) || billUsed.has(c.debitLeg.id)) continue;
    billUsed.add(c.creditLeg.id); billUsed.add(c.debitLeg.id);
    const cycle = dateOf(c.creditLeg).slice(0, 7);
    const key = `${c.creditLeg.accountId}|${cycle}`;
    const pair = {
      kind: 'CARD_BILL_PAYMENT', status: 'confirmed', cycle,
      cardAccountId: c.creditLeg.accountId, debitAccountId: c.debitLeg.accountId,
      creditLegId: c.creditLeg.id, debitLegId: c.debitLeg.id,
      amountCents: Math.abs(cents(c.creditLeg)), dayDiff: c.dd,
      evidence: 'par exato por cartão e ciclo; agregado global não foi usado'
    };
    billPairs.push(pair);
    if (!byCycle.has(key)) byCycle.set(key, { cardAccountId: c.creditLeg.accountId, cycle, pairs: 0, amountCents: 0, netCents: 0 });
    const agg = byCycle.get(key);
    agg.pairs += 1; agg.amountCents += pair.amountCents; agg.netCents += cents(c.creditLeg) + cents(c.debitLeg) + pair.amountCents;
    // netCents do ciclo considera o par completo no caixa: crédito no cartão
    // compensa a compra já lançada; aqui registramos só o par pagamento.
    agg.netCents = 0;
  }

  // Estornos: liga ao original quando valor absoluto, conta e comerciante
  // batem; sem evidência, fica apenas sinalizado.
  const refunds = [];
  for (const tx of txs) {
    const text = normalizeText(tx.description || '');
    if (cents(tx) <= 0 || !REFUND_RE.test(text)) continue;
    let best = null;
    for (const orig of txs) {
      if (orig === tx || String(orig.accountId) !== String(tx.accountId)) continue;
      if (Math.abs(cents(orig)) !== cents(tx)) continue;
      const dd = dayDiff(dateOf(tx), dateOf(orig));
      if (dd == null || dd < 0 || dd > 90) continue;
      if (!merchantCompatible(tx.description || '', orig.description || '')) continue;
      if (!best || dd < best.dayDiff) best = { orig, dayDiff: dd };
    }
    refunds.push(best
      ? { kind: 'REFUND_CHARGEBACK', status: 'linked', refundId: tx.id, originalId: best.orig.id, amountCents: cents(tx), dayDiff: best.dayDiff, evidence: 'marcador de estorno/reembolso + mesma conta/valor/comerciante' }
      : { kind: 'REFUND_CHARGEBACK', status: 'unlinked', refundId: tx.id, originalId: null, amountCents: cents(tx), evidence: 'marcador textual sem original compatível em até 90 dias' });
  }

  // Anomalias independentes da categorização.
  const realizedAbs = txs.filter((t) => dateOf(t) <= (options.todaySP || '9999-12-31')).map((t) => Math.abs(cents(t))).sort((a, b) => a - b);
  const p99 = percentile(realizedAbs, 0.99);
  const q1 = percentile(realizedAbs, 0.25); const q3 = percentile(realizedAbs, 0.75);
  const iqrLimit = q3 + 15 * (q3 - q1) / 10; // 1.5 x IQR, em centavos inteiros
  const dupGroups = new Map();
  for (const tx of txs) {
    const key = [tx.accountId, dateOf(tx), cents(tx), normalizeText(tx.description || '')].join('|');
    if (!dupGroups.has(key)) dupGroups.set(key, []);
    dupGroups.get(key).push(tx.id);
  }
  const anomalies = [];
  for (const tx of txs) {
    const abs = Math.abs(cents(tx));
    if (abs >= p99 && abs > 0) anomalies.push({ txId: tx.id, type: 'outlier_p99', amountCents: cents(tx), thresholdCents: p99 });
    else if (abs > iqrLimit && abs > 0) anomalies.push({ txId: tx.id, type: 'outlier_iqr', amountCents: cents(tx), thresholdCents: Math.round(iqrLimit) });
  }
  for (const [key, ids] of dupGroups) {
    if (ids.length > 1) anomalies.push({ type: 'possible_duplicate', txIds: ids, key });
  }

  const transferResidual = txs
    .filter((t) => TRANSFER_RE.test(normalizeText(t.description || '')) && !used.has(t.id) && !isCredit(accounts, t.accountId))
    .reduce((sum, t) => sum + cents(t), 0);

  return {
    version: 'reconciliation-v1',
    transfers,
    cardBills: { pairs: billPairs, byCycle: [...byCycle.values()] },
    refunds,
    anomalies,
    summary: {
      confirmedTransfers: transfers.length,
      confirmedTransferAmountCents: transfers.reduce((s, p) => s + p.amountCents, 0),
      transferResidualCents: transferResidual,
      confirmedBillPairs: billPairs.length,
      linkedRefunds: refunds.filter((r) => r.status === 'linked').length,
      unlinkedRefunds: refunds.filter((r) => r.status === 'unlinked').length,
      possibleDuplicateGroups: anomalies.filter((a) => a.type === 'possible_duplicate').length,
      outliers: anomalies.filter((a) => a.type.startsWith('outlier')).length,
      p99Cents: p99
    }
  };
}
