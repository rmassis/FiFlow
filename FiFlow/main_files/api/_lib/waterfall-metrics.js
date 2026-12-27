// api/_lib/waterfall-metrics.js
// Fase 3 — métricas do waterfall de classificação e similaridade local.
// Nada aqui chama LLM: Camada 2 é similaridade local (trigramas, equivalente
// JS do pg_trgm) sobre merchants já validados PELO MESMO usuário.
// Isolamento multi-tenant: similaridade só enxerga o corpus do próprio
// user_id — regra privada do usuário B nunca sugere para o usuário A.

/** Trigramas com padding, como o pg_trgm do Postgres. */
export function trigrams(text) {
  const t = `  ${String(text || '').toLowerCase()} `;
  const set = new Set();
  for (let i = 0; i + 3 <= t.length; i += 1) set.add(t.slice(i, i + 3));
  return set;
}
export function trigramSimilarity(a, b) {
  const A = trigrams(a); const B = trigrams(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const g of A) if (B.has(g)) inter += 1;
  return inter / (A.size + B.size - inter); // Jaccard — comparável ao pg_trgm
}

/**
 * Camada 2 (ML/similaridade local, custo 0): sugere categoria do merchant
 * validado mais parecido NO MESMO usuário. Abaixo do limiar, abstém —
 * quem decide o resíduo é a revisão/IA em lote, nunca um chute local.
 */
export function localSimilaritySuggestion(merchantNorm, validatedByUser, { userId, threshold = 0.45 } = {}) {
  const corpus = (validatedByUser || []).filter((v) => v.user_id === userId);
  let best = null;
  for (const v of corpus) {
    const score = trigramSimilarity(merchantNorm, v.merchant_norm);
    if (!best || score > best.score) best = { ...v, score };
  }
  if (!best || best.score < threshold) return { abstained: true, reason: 'sem similar validado acima do limiar' };
  return {
    abstained: false,
    category: best.category,
    subcategory: best.subcategory ?? null,
    confidence: Number(best.score.toFixed(3)),
    source: 'ml',
    reason: `similaridade local ${best.score.toFixed(2)} com "${best.merchant_norm}" (mesmo usuário)`,
  };
}

/**
 * Métricas por camada sobre um golden rotulado:
 * accuracy, precision/recall/F1 macro por categoria prevista, taxa de
 * abstenção e % que termina em Outros. Medido, nunca estimado.
 */
export function layerMetrics(rows) {
  // rows: { layer, expected|null, predicted|null, abstained }
  const layers = new Map();
  for (const r of rows) {
    if (!layers.has(r.layer)) layers.set(r.layer, { total: 0, answered: 0, correct: 0, abstained: 0, outros: 0, tp: new Map(), fp: new Map(), fn: new Map() });
    const m = layers.get(r.layer);
    m.total += 1;
    if (r.abstained || r.predicted == null) { m.abstained += 1; continue; }
    m.answered += 1;
    if (r.predicted === 'Outros') m.outros += 1;
    if (r.predicted === r.expected) { m.correct += 1; bump(m.tp, r.expected); }
    else { bump(m.fp, r.predicted); bump(m.fn, r.expected); }
  }
  const out = {};
  for (const [layer, m] of layers) {
    const cats = new Set([...m.tp.keys(), ...m.fp.keys(), ...m.fn.keys()]);
    let pSum = 0; let rSum = 0; let fSum = 0; let n = 0;
    for (const c of cats) {
      const tp = m.tp.get(c) || 0; const fp = m.fp.get(c) || 0; const fn = m.fn.get(c) || 0;
      const p = tp + fp ? tp / (tp + fp) : 0; const r = tp + fn ? tp / (tp + fn) : 0;
      pSum += p; rSum += r; fSum += (p + r ? (2 * p * r) / (p + r) : 0); n += 1;
    }
    out[layer] = {
      total: m.total,
      accuracy: m.answered ? round(m.correct / m.answered) : null,
      precisionMacro: n ? round(pSum / n) : null,
      recallMacro: n ? round(rSum / n) : null,
      f1Macro: n ? round(fSum / n) : null,
      abstentionRate: m.total ? round(m.abstained / m.total) : null,
      outrosRate: m.answered ? round(m.outros / m.answered) : null,
    };
  }
  return out;
}
const bump = (map, k) => map.set(k, (map.get(k) || 0) + 1);
const round = (x) => Number(x.toFixed(4));
