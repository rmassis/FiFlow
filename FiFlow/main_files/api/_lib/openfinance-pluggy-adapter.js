// Adapter Pluggy → DTO canônico FiFlow.
// Único lugar (junto do cliente HTTP pluggy.js) que conhece campos Pluggy
// de transação/conta. O núcleo consome só o DTO.
import {
  canonicalIdentity, canonicalDirection, canonicalAmount,
  isCreditAccountType, validateCanonicalTransaction, CANONICAL_SCHEMA_VERSION,
} from './openfinance-canonical.js';

export function extractBrazilDate(rawDate) {
  if (!rawDate) return new Date().toISOString().slice(0, 10);
  const str = String(rawDate).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  if (/T00:00:00(\.000)?Z$/i.test(str)) return str.slice(0, 10);
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return str.slice(0, 10);
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(parsed);
  } catch { return str.slice(0, 10); }
}

export const pluggyAdapter = {
  provider: 'pluggy',

  toCanonicalAccount(rawAccount = {}, mappedAccount = {}) {
    const identity = canonicalIdentity('pluggy', rawAccount.id || mappedAccount.pluggy_account_id || '');
    return {
      schemaVersion: CANONICAL_SCHEMA_VERSION,
      provider: 'pluggy',
      externalId: identity.externalId,
      canonicalId: `acc:pluggy:${identity.externalId}`,
      accountId: mappedAccount.id || null,
      type: isCreditAccountType(mappedAccount.type || rawAccount.type) ? 'credit' : 'checking',
      currency: rawAccount.currencyCode || mappedAccount.currency || 'BRL',
      balance: rawAccount.balance ?? mappedAccount.pluggyBalance ?? null,
    };
  },

  toCanonicalTransaction(rawTx = {}, account = {}) {
    const identity = canonicalIdentity('pluggy', rawTx.id);
    const accountType = isCreditAccountType(account?.type) ? 'credit' : (account?.type || 'checking');
    const providerDirection = rawTx.type === 'DEBIT' ? 'debit' : rawTx.type === 'CREDIT' ? 'credit' : null;
    const rawCategory = String(rawTx.category || '').trim().toLowerCase();
    const isBillPayment = rawCategory === 'credit card payment';
    const direction = canonicalDirection({
      accountType, amount: rawTx.amount, providerDirection, isBillPayment,
    });
    const date = extractBrazilDate(rawTx.date);
    const dto = {
      schemaVersion: CANONICAL_SCHEMA_VERSION,
      ...identity,
      accountId: account?.id || 'acc-default',
      accountExternalId: account?.pluggy_account_id || null,
      accountType,
      date,
      period: date.slice(0, 7),
      amount: canonicalAmount({ accountType, amount: rawTx.amount, direction }),
      rawAmount: Number(rawTx.amount) || 0,
      direction,
      providerDirection,
      currency: rawTx.currencyCode || account?.currency || 'BRL',
      description: String(rawTx.description || rawTx.descriptionRaw || '').trim(),
      merchantName: rawTx.merchant?.businessName || rawTx.merchant?.name || '',
      payerName: rawTx.paymentData?.payer?.name || '',
      receiverName: rawTx.paymentData?.receiver?.name || '',
      payerDocument: String(rawTx.paymentData?.payer?.documentNumber?.value || '').replace(/\D/g, ''),
      receiverDocument: String(rawTx.paymentData?.receiver?.documentNumber?.value || '').replace(/\D/g, ''),
      bankCategory: rawCategory,
      operationType: rawTx.operationType || rawTx.paymentData?.paymentMethod || 'OUTROS',
      status: rawTx.status === 'POSTED' ? 'settled' : 'pending',
      billId: rawTx.creditCardMetadata?.billId || null,
      billForecastDate: rawTx.creditCardMetadata?.billForecastDate || null,
      installmentNumber: rawTx.creditCardMetadata?.installmentNumber ?? null,
      totalInstallments: rawTx.creditCardMetadata?.totalInstallments ?? null,
    };
    const check = validateCanonicalTransaction(dto);
    if (!check.ok) dto.validationErrors = check.errors;
    return dto;
  },
};
