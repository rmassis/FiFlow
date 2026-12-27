// api/_lib/canonical-model.js
// Fonte única de verdade do Copiloto (26/12/2026): o backend lê EXATAMENTE
// como as telas — deduplicação do Painel + buildNormalizedModel +
// seletores (fiflow-selectors.js) e Radar (fiflow-insights.js), os mesmos
// arquivos servidos ao navegador. Antes o Copiloto tinha uma soma própria
// simplificada (só flag isTransfer, tipo de cartão exato 'credit', store
// crua sem dedupe, pendências contando lançamentos, contas a pagar raw) e
// divergia do Painel/Radar/Contas a pagar ao centavo e na contagem.
//
// Os módulos de assets são UMD (module.exports no Node, global no browser);
// o import default abaixo resolve nas duas formas (ESM local e CJS emitido
// pelo builder da Vercel).

import selectorsPkg from '../../assets/js/fiflow-selectors.js';
import insightsPkg from '../../assets/js/fiflow-insights.js';

const unwrap = (pkg) => (pkg && typeof pkg === 'object' && pkg.default && typeof pkg.default === 'object'
  ? pkg.default
  : pkg);

export const selectors = unwrap(selectorsPkg);
export const insights = unwrap(insightsPkg);

/**
 * Modelo normalizado canônico a partir da store crua, sem mutar a store:
 * transações são clonadas (raso) antes do dedupe, que pode herdar
 * categoria no registro canônico — a leitura do Copiloto usa store
 * compartilhada somente-leitura e não pode alterá-la.
 */
export function buildCanonicalModel(store, referenceDate) {
  const rawTransactions = Array.isArray(store?.transactions) ? store.transactions : [];
  const cloned = rawTransactions.map((t) => (t && typeof t === 'object' ? { ...t } : t));
  const dedup = selectors.deduplicateTransactions(cloned);
  const dedupStore = { ...(store || {}), transactions: dedup.deduplicated };
  return selectors.buildNormalizedModel(dedupStore, referenceDate);
}

/** Período dos KPIs do Painel (lastPeriod), para o resumo bater com a tela. */
export function canonicalPeriod(model, referenceDate) {
  return selectors.selectPainelPeriodo(model, referenceDate);
}

/**
 * Fase 3: as 4 visões do motor (Fluxo de Caixa, Resultado Econômico,
 * Patrimônio, Compromissos Futuros) calculadas pelo MESMO seletor que o
 * Painel usa no navegador (buildNormalizedModel anexa `fourViews`).
 * Uso interno do Copiloto/skills — não muda nenhuma resposta exibida.
 */
export function selectFourViews(model) {
  return model?.fourViews || null;
}
