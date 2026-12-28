// api/_lib/raw-ingestion.js
// Fase 3 ligada na ingestão real (27/12/2026): captura RAW append-only do
// adapter Pluggy + derivação de flow_nature/tags/proveniência SOMENTE para
// transações novas do sync. Histórico nunca é reclassificado por este
// módulo: quem já está na store não passa pelo enriquecimento.
//
// - RAW: buildRawRecord (financial-model) congela descrição/valor/data/
//   payload do provedor + hash sha256; a escrita em raw_transactions usa
//   ignore-duplicates sobre a unique composta — UPDATE/DELETE são
//   bloqueados por trigger no banco, então raw é append-only de verdade.
// - A captura é best-effort: falha de raw NUNCA derruba o sync (o extrato
//   continua fluindo para a store, fonte de verdade declarada).

import { supabaseRequest } from './supabase.js';
import {
  buildRawRecord, flagPossibleDuplicates, flowNatureOf, contextTagsOf,
  normalizeMerchant, normalizeText, toCents, classificationEvidence,
} from './financial-model.js';

export const FASE3_MODEL_VERSION = 'fase3-motor-v1';

/** categorySource nativo da store -> enum de proveniência da Missão Master. */
export function mapClassificationSource(categorySource) {
  switch (String(categorySource || '').toLowerCase()) {
    case 'rule': return 'rule';
    case 'bank': return 'bank_fallback';
    case 'manual': case 'user': return 'user';
    case 'ai': case 'external_ai': return 'external_ai';
    case 'ml': return 'ml';
    case 'local_llm': return 'local_llm';
    // keyword/identification/auto: motor determinístico local sem enum
    // próprio — a proveniência nativa fica preservada em categorySource e
    // a relacional fica nula em vez de gravar um source mentiroso.
    default: return null;
  }
}

/**
 * Registros RAW de um lote de transações Pluggy de UMA conta.
 * account_id do raw = id da conta NO PROVEDOR (camada bruta); a identidade
 * composta (user, conta, provider, external) é a chave de idempotência.
 */
export function buildPluggyRawRecords({ userId, pluggyAccountId, rawTxs } = {}) {
  return buildProviderRawRecords({ userId, providerAccountId: pluggyAccountId, provider: 'pluggy', rawTxs });
}

/**
 * Registros RAW de um lote de transações de QUALQUER provedor (mesma
 * identidade composta e append-only do caminho Pluggy).
 */
export function buildProviderRawRecords({ userId, providerAccountId, provider, rawTxs } = {}) {
  const records = [];
  for (const rawTx of Array.isArray(rawTxs) ? rawTxs : []) {
    if (!rawTx || !rawTx.id) continue;
    records.push(buildRawRecord({
      userId,
      accountId: String(providerAccountId || ''),
      provider: String(provider || ''),
      externalId: String(rawTx.id),
      rawDescription: rawTx.description || rawTx.descriptionRaw || null,
      rawAmountCents: toCents(rawTx.amount ?? 0),
      rawDate: rawTx.date ? String(rawTx.date).slice(0, 10) : null,
      rawPayload: rawTx,
    }));
  }
  return flagPossibleDuplicates(records);
}

/** RAW append-only das transações Malvo (provider='malvo'). */
export function buildMalvoRawRecords({ userId, malvoAccountId, rawTxs } = {}) {
  return buildProviderRawRecords({ userId, providerAccountId: malvoAccountId, provider: 'malvo', rawTxs });
}

/**
 * Persiste registros RAW em raw_transactions (append-only).
 * Conflito de identidade = ingestão repetida: ignora sem tocar no raw
 * já gravado. Nunca lança: retorna contagens para log/telemetria.
 */
export async function persistRawTransactions(userId, records, requester = supabaseRequest) {
  const rows = (Array.isArray(records) ? records : [])
    .filter((r) => r && r.user_id === userId && r.external_id);
  if (rows.length === 0) return { attempted: 0, inserted: 0, failed: 0 };
  let inserted = 0;
  let failed = 0;
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200).map((r) => ({
      user_id: r.user_id,
      account_id: r.account_id,
      provider: r.provider,
      external_id: r.external_id,
      raw_description: r.raw_description,
      raw_amount: r.raw_amount,
      raw_date: r.raw_date,
      raw_payload: r.raw_payload,
      payload_hash: r.payload_hash,
      possible_duplicate: Boolean(r.possible_duplicate),
    }));
    try {
      const res = await requester(
        '/raw_transactions?on_conflict=user_id,account_id,provider,external_id',
        {
          method: 'POST',
          headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
          body: JSON.stringify(chunk),
        }
      );
      if (res && res.ok) inserted += chunk.length;
      else failed += chunk.length;
    } catch {
      failed += chunk.length;
    }
  }
  return { attempted: rows.length, inserted, failed };
}

/**
 * Marca possible_duplicate em transações NOVAS que repetem conta+data+
 * valor+descrição normalizada de outra transação (existente ou do lote)
 * com external_id diferente. Nunca remove nada — só sinaliza.
 */
export function markPossibleDuplicatesForNew(newTxs, allTxs) {
  const keyOf = (t) => [
    t.accountId || '',
    String(t.date || '').slice(0, 10),
    Math.round(Math.abs(Number(t.amount) || 0) * 100),
    normalizeText(t.description || ''),
  ].join('|');
  const byKey = new Map();
  for (const t of Array.isArray(allTxs) ? allTxs : []) {
    if (!t) continue;
    const k = keyOf(t);
    if (!byKey.has(k)) byKey.set(k, new Set());
    byKey.get(k).add(String(t.externalId || t.pluggyTransactionId || t.id || ''));
  }
  for (const t of Array.isArray(newTxs) ? newTxs : []) {
    if (!t) continue;
    const ids = byKey.get(keyOf(t));
    const myId = String(t.externalId || t.pluggyTransactionId || t.id || '');
    if (ids && [...ids].some((id) => id && id !== myId)) {
      t.possibleDuplicate = true;
      const tags = Array.isArray(t.contextTags) ? t.contextTags : [];
      if (!tags.includes('possible_duplicate')) t.contextTags = [...tags, 'possible_duplicate'];
    }
  }
  return newTxs;
}

/**
 * Enriquece UMA transação nova do sync com as dimensões da Fase 3:
 * flowNature (natureza contábil, separada da categoria de consumo),
 * contextTags, merchantNorm e proveniência de classificação auditável.
 * A natureza é derivada da direção canônica do DTO (não do sinal cru:
 * compra de cartão é + na convenção FiFlow, mas é despesa operacional).
 */
/** P99 (centavos) de uma amostra de valores absolutos; null sem amostra mínima. */
export function p99ThresholdCents(amountsCents, minSample = 50) {
  const vals = (Array.isArray(amountsCents) ? amountsCents : [])
    .map((v) => Math.abs(Math.trunc(Number(v) || 0))).filter((v) => v > 0).sort((a, b) => a - b);
  if (vals.length < minSample) return null;
  return vals[Math.min(vals.length - 1, Math.ceil(0.99 * vals.length) - 1)];
}

export function enrichNewTransactionFase3(tx, opts = {}) {
  if (!tx || typeof tx !== 'object') return tx;
  const abs = Math.abs(Number(tx.amount) || 0);
  const natureInput = {
    ...tx,
    amount: tx.direction === 'outflow' ? -abs : tx.direction === 'inflow' ? abs : tx.amount,
    isCardBillPayment: tx.direction === 'bill_payment' || tx.cat === 'Pagamento de Fatura',
  };
  const nature = flowNatureOf(natureInput);
  // P99 sobre o histórico do próprio usuário (opts.historyAmountsCents):
  // marca anomalia como tag/campo de alerta SEM trocar flowNature.
  const absCents = Math.round(Math.abs(Number(tx.amount) || 0) * 100);
  const p99 = opts.p99ThresholdCents != null ? opts.p99ThresholdCents
    : p99ThresholdCents(opts.historyAmountsCents);
  const anomalyP99 = p99 != null && absCents >= p99;
  const tags = contextTagsOf(tx, nature, { anomaly: anomalyP99 ? 'p99' : null });
  if (tx.possibleDuplicate && !tags.includes('possible_duplicate')) tags.push('possible_duplicate');
  const merchant = normalizeMerchant(tx.description || '');

  let provenance = null;
  const source = mapClassificationSource(tx.categorySource);
  if (source) {
    try {
      provenance = {
        ...classificationEvidence({
          source,
          ruleId: tx.ruleAppliedId || null,
          modelVersion: FASE3_MODEL_VERSION,
          confidence: typeof tx.categoryConfidence === 'number' ? tx.categoryConfidence : 0.5,
          reason: tx.categoryJustification || 'Classificação determinística na ingestão Open Finance.',
        }),
      };
    } catch { provenance = null; }
  }

  return {
    ...tx,
    ...(anomalyP99 ? { anomalyP99: true, anomalyThresholdCents: p99 } : {}),
    flowNature: nature,
    contextTags: tags,
    merchantNorm: merchant.merchant_norm || null,
    classificationProvenance: provenance,
    fase3ModelVersion: FASE3_MODEL_VERSION,
  };
}
