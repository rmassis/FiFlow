// FiFlow — contrato canônico de ingestão Open Finance.
//
// Fronteira do motor: nenhum campo/ID de provedor passa do adapter.
// Pluggy hoje, outro provedor amanhã: troca-se o adapter, não o motor.
// Convenção de sinal FiFlow (única em todo o sistema):
//   conta corrente: débito -, crédito +
//   cartão de crédito: compra +, estorno/pagamento de fatura -

export const CANONICAL_SCHEMA_VERSION = 1;

export function cleanExternalId(value) {
  return String(value ?? '').replace(/[^\w-]/g, '');
}

export function canonicalIdentity(provider, externalId) {
  const p = String(provider || 'unknown').toLowerCase().replace(/[^\w-]/g, '') || 'unknown';
  const ext = cleanExternalId(externalId);
  return {
    provider: p,
    externalId: ext,
    canonicalId: `tx:${p}:${ext}`,
    // IDs legados preservados: histórico atual não duplica nem muda de chave.
    legacyId: p === 'pluggy' ? `tx-of-${ext}` : `tx-${p}-${ext}`,
    legacyDedupeKey: p === 'pluggy' ? `of-${ext}` : `${p}-${ext}`,
  };
}

export function isCreditAccountType(type) {
  return type === 'credit' || type === 'CREDIT' || type === 'credit_card';
}

// Direção econômica canônica, independente do provedor.
// providerDirection: 'debit' | 'credit' | null (já traduzido pelo adapter)
export function canonicalDirection({ accountType, amount, providerDirection, isBillPayment } = {}) {
  const amt = Number(amount) || 0;
  if (isCreditAccountType(accountType)) {
    if (isBillPayment) return 'bill_payment';
    if (providerDirection === 'credit') return 'inflow';
    if (providerDirection === 'debit') return 'outflow';
    // Sem direção do provedor: bruto de cartão vem invertido (compra -).
    return amt < 0 ? 'outflow' : 'inflow';
  }
  if (providerDirection === 'debit') return 'outflow';
  if (providerDirection === 'credit') return 'inflow';
  return amt >= 0 ? 'inflow' : 'outflow';
}

// Valor já na convenção FiFlow a partir da direção canônica.
export function canonicalAmount({ accountType, amount, direction } = {}) {
  const abs = Math.round(Math.abs(Number(amount) || 0) * 100) / 100;
  if (isCreditAccountType(accountType)) {
    return direction === 'outflow' ? abs : -abs;
  }
  return direction === 'outflow' ? -abs : abs;
}

export function validateCanonicalTransaction(dto) {
  const errors = [];
  if (!dto || typeof dto !== 'object') return { ok: false, errors: ['dto ausente'] };
  if (!dto.provider) errors.push('provider ausente');
  if (!dto.externalId) errors.push('externalId ausente');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dto.date || ''))) errors.push('date inválida');
  if (!Number.isFinite(Number(dto.amount))) errors.push('amount inválido');
  if (!['inflow', 'outflow', 'bill_payment'].includes(dto.direction)) errors.push('direction inválida');
  if (!dto.currency) errors.push('currency ausente');
  if (!dto.accountExternalId && !dto.accountId) errors.push('conta ausente');
  return { ok: errors.length === 0, errors };
}

// Interface que todo adapter de provedor implementa. Novo provedor =
// novo adapter satisfazendo este contrato; núcleo/motor não mudam.
export function assertProviderAdapter(adapter) {
  const required = ['provider', 'toCanonicalTransaction', 'toCanonicalAccount'];
  const missing = required.filter((k) => !adapter || adapter[k] == null);
  if (missing.length) throw new Error(`Adapter de provedor incompleto: ${missing.join(', ')}`);
  return adapter;
}
