// api/_lib/financial-model.js
// Fase 3 — Motor de Inteligência Financeira (blocos de código, sem migração aplicada).
// Conceitos separados, nunca misturados:
//   1) RAW append-only: o payload bruto do provedor é preservado e hasheado;
//      nenhuma função deste módulo sobrescreve raw_*.
//   2) Identidade composta: (user_id, account_id, provider, external_id).
//      Hash composto serve só como flag possible_duplicate — nunca deleta.
//   3) flow_nature: natureza contábil (transferência, fatura, investimento...),
//      independente de category/subcategory (consumo) e de context_tags.
//   4) Dinheiro: tudo em centavos inteiros (equivalente JS de NUMERIC(14,2)).
//      Nenhuma soma usa float de reais.

import { createHash } from 'node:crypto';

export const FLOW_NATURES = Object.freeze([
  'OPERATIONAL_INCOME',
  'OPERATIONAL_EXPENSE',
  'INTERNAL_TRANSFER',
  'CARD_BILL_PAYMENT',
  'INVESTMENT_CONTRIBUTION',
  'INVESTMENT_REDEMPTION',
  'LOAN_DEBT',
  'REFUND_CHARGEBACK',
  'EXTRAORDINARY_EVENT',
]);

export const CLASSIFICATION_SOURCES = Object.freeze([
  'rule', 'user', 'ml', 'local_llm', 'external_ai', 'bank_fallback',
]);

/** Reais (number|string) -> centavos inteiros, sem float acumulado. */
export function toCents(value) {
  if (value == null) return 0;
  if (typeof value === 'number') return Math.round(value * 100);
  const s = String(value).trim().replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}
export const centsToDecimalString = (cents) => {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(cents));
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
};

/** Identidade composta — a ÚNICA chave de idempotência da ingestão. */
export function compositeIdentity({ userId, accountId, provider, externalId }) {
  return [userId, accountId, provider || 'pluggy', externalId].join('|');
}
export function compositeHash(identity) {
  return createHash('sha256').update(String(identity)).digest('hex');
}

/**
 * Registro RAW append-only (modelo de código para a tabela
 * raw_transactions da migração 20261227_fase3_motor.sql).
 * buildRawRecord nunca altera um registro existente: mesma identidade =>
 * mesmo hash de payload => duplicata de ingestão (ignorar); payload
 * divergente com mesma identidade => conflito registrado, raw preservado.
 */
export function buildRawRecord({ userId, accountId, provider = 'pluggy', externalId, rawDescription, rawAmountCents, rawDate, rawPayload }) {
  const identity = compositeIdentity({ userId, accountId, provider, externalId });
  const payloadJson = JSON.stringify(rawPayload ?? null);
  return Object.freeze({
    identity,
    user_id: userId,
    account_id: accountId,
    provider,
    external_id: externalId,
    raw_description: rawDescription ?? null,
    raw_amount: centsToDecimalString(rawAmountCents ?? 0),
    raw_date: rawDate ?? null,
    raw_payload: rawPayload ?? null,
    payload_hash: createHash('sha256').update(payloadJson).digest('hex'),
  });
}

/**
 * Flag de possível duplicidade: mesmo usuário/conta, mesmo valor absoluto,
 * mesma data e descrição normalizada igual — mas external_id DIFERENTE.
 * Nunca deleta: duas compras iguais no mesmo dia podem ser legítimas
 * (caso golden: Aplicação Poupança 18/11/2026, pares -3000/-500 repetidos).
 */
export function flagPossibleDuplicates(records) {
  const seen = new Map();
  return records.map((r) => {
    const key = [r.user_id, r.account_id, r.raw_date, r.raw_amount, normalizeText(r.raw_description || '')].join('|');
    const first = seen.get(key);
    if (first && first.external_id !== r.external_id) return { ...r, possible_duplicate: true };
    if (!first) seen.set(key, r);
    return { ...r, possible_duplicate: Boolean(r.possible_duplicate) };
  });
}

const stripAccents = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
export function normalizeText(s) {
  return stripAccents(s).toUpperCase().replace(/\s+/g, ' ').trim();
}

const ACQUIRER_PREFIX = /^(MP|EC|PAG|PICPAY|STONE|CIELO|REDE|GETNET|SAFRA|BIN)\s*\*\s*/;
const CITY_UF = /\b([A-Z][A-Z ]{2,30}?)\s+(AC|AL|AP|AM|BA|CE|DF|ES|GO|MA|MT|MS|MG|PA|PB|PR|PE|PI|RJ|RN|RS|RO|RR|SC|SP|SE|TO)\b/;
const INSTALLMENT = /\b(?:PARC(?:ELA)?\s*)?(\d{1,2})\s*\/\s*(\d{1,2})\b/;

/** Normalização determinística: merchant_norm, adquirente, cidade/UF, parcela. */
export function normalizeMerchant(rawDescription) {
  let text = normalizeText(rawDescription);
  let acquirer = null;
  const m = text.match(ACQUIRER_PREFIX);
  if (m) { acquirer = m[1]; text = text.slice(m[0].length).trim(); }
  let installment = null;
  const im = text.match(INSTALLMENT);
  if (im) installment = { current: Number(im[1]), total: Number(im[2]) };
  let city = null; let uf = null;
  const cm = text.match(CITY_UF);
  if (cm) { city = cm[1].trim(); uf = cm[2]; }
  return { merchant_norm: text, acquirer, city, uf, installment };
}

const hasWord = (text, word) => new RegExp(`\\b${word}\\b`).test(text);

/**
 * flow_nature a partir de evidência estrutural (tipo de operação, flags
 * legadas, natureza estrutural já aprovada) — NUNCA de keyword de consumo.
 * Ordem: estrutural explícito > fatura > transferência > investimento >
 * empréstimo > estorno > extraordinário (P99) > operacional pelo sinal.
 */
export function flowNatureOf(tx, opts = {}) {
  const text = normalizeText(tx.description || tx.desc || '');
  const amount = toCents(tx.amount ?? tx.value ?? 0);
  if (tx.structuralNature === 'loan' || tx.structuralKind === 'loan') return 'LOAN_DEBT';
  if (tx.structuralNature === 'investment') {
    return amount >= 0 ? 'INVESTMENT_REDEMPTION' : 'INVESTMENT_CONTRIBUTION';
  }
  if (tx.isCardBillPayment || /PAGAMENTO.*FATURA|FATURA.*PAGAMENTO/.test(text)) return 'CARD_BILL_PAYMENT';
  // Sem contraparte em conta conectada, "transferência p/ si mesmo"
  // não é neutra: conta pelo sinal (decisão do Pass 4 da reconciliação).
  if (tx.selfTransferUnpaired) return amount >= 0 ? 'OPERATIONAL_INCOME' : 'OPERATIONAL_EXPENSE';
  if (tx.isTransfer) return 'INTERNAL_TRANSFER';
  if (tx.isInvestment) return amount >= 0 ? 'INVESTMENT_REDEMPTION' : 'INVESTMENT_CONTRIBUTION';
  if (/CREDITO LIBERADO|PIX NO CREDITO|EMPRESTIMO LIBERADO/.test(text)) return 'LOAN_DEBT';
  if (/ESTORNO|CHARGEBACK|REEMBOLSO/.test(text)) return 'REFUND_CHARGEBACK';
  if (opts.extraordinaryThresholdCents != null && Math.abs(amount) >= opts.extraordinaryThresholdCents) {
    return 'EXTRAORDINARY_EVENT';
  }
  return amount >= 0 ? 'OPERATIONAL_INCOME' : 'OPERATIONAL_EXPENSE';
}

/** Tags de contexto independentes de categoria e natureza. */
export function contextTagsOf(tx, nature, opts = {}) {
  const tags = [];
  const norm = normalizeMerchant(tx.description || tx.desc || '');
  if (norm.installment) tags.push('installment');
  if (tx.isRecurring || tx.recurring) tags.push('recurring');
  if (tx.possible_duplicate) tags.push('possible_duplicate');
  if (nature === 'EXTRAORDINARY_EVENT') tags.push('outlier');
  if (nature === 'REFUND_CHARGEBACK') tags.push('reimbursable');
  // Anomalia P99 é TAG de contexto, nunca natureza: um valor alto continua
  // operacional/estrutural conforme a evidência — só ganha o alerta.
  if (opts.anomaly === 'p99' || tx.anomalyP99) { tags.push('outlier'); tags.push('anomaly_p99'); }
  return tags;
}

/** Partição temporal em America/Sao_Paulo: realized | scheduled | pending. */
export function temporalPartition(tx, todaySP) {
  const date = String(tx.date || tx.raw_date || '').slice(0, 10);
  if (tx.status === 'pending' || tx.pending) return 'pending';
  return date > todaySP ? 'scheduled' : 'realized';
}
export function todayInSaoPaulo(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now);
}

/**
 * As 4 visões sobre o mesmo conjunto — somas em centavos:
 * - cashFlow: tudo que mexeu no caixa (inclui transferência e fatura);
 * - economicResult: só operacional (transf./fatura/invest./empréstimo fora);
 * - patrimony: investimentos + empréstimos (variação patrimonial);
 * - futureCommitments: scheduled/pending, nunca vazando para realizado.
 */
export function fourViews(transactions, todaySP) {
  const v = {
    cashFlow: 0, economicResult: 0, patrimony: 0, futureCommitments: 0,
    counts: { realized: 0, scheduled: 0, pending: 0 },
  };
  for (const tx of transactions) {
    const amount = toCents(tx.amount ?? tx.value ?? 0);
    const nature = tx.flow_nature || flowNatureOf(tx);
    const part = temporalPartition(tx, todaySP);
    v.counts[part] += 1;
    if (part !== 'realized') { v.futureCommitments += amount; continue; }
    v.cashFlow += amount;
    if (nature === 'OPERATIONAL_INCOME' || nature === 'OPERATIONAL_EXPENSE'
      || nature === 'REFUND_CHARGEBACK' || nature === 'EXTRAORDINARY_EVENT') {
      v.economicResult += amount;
    }
    if (nature.startsWith('INVESTMENT_') || nature === 'LOAN_DEBT') v.patrimony += amount;
  }
  return v;
}

/** Evidência obrigatória de toda classificação (regra 3 da missão). */
export function classificationEvidence({ source, ruleId = null, modelVersion = null, confidence, reason }) {
  if (!CLASSIFICATION_SOURCES.includes(source)) throw new Error(`source inválida: ${source}`);
  if (typeof confidence !== 'number' || confidence < 0 || confidence > 1) throw new Error('confidence fora de [0,1]');
  if (!reason) throw new Error('reason é obrigatória — incerteza vai para revisão');
  return Object.freeze({ source, rule_id: ruleId, model_version: modelVersion, confidence, reason });
}
