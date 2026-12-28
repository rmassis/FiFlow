// Adapter Malvo → DTO canônico FiFlow.
// Único lugar (junto do cliente HTTP malvo.js) que conhece campos Malvo
// de transação/conta. O núcleo consome só o DTO — mesmo contrato do
// adapter Pluggy (openfinance-pluggy-adapter.js), validado por
// assertProviderAdapter em openfinance-canonical.js.
import {
  canonicalIdentity, canonicalDirection, canonicalAmount,
  isCreditAccountType, validateCanonicalTransaction, CANONICAL_SCHEMA_VERSION,
} from './openfinance-canonical.js';
import { extractBrazilDate } from './openfinance-pluggy-adapter.js';

function malvoDirection(rawTx = {}) {
  const t = String(rawTx.type || rawTx.direction || '').trim().toUpperCase();
  if (t === 'DEBIT' || t === 'OUTFLOW' || t === 'EXPENSE') return 'debit';
  if (t === 'CREDIT' || t === 'INFLOW' || t === 'INCOME') return 'credit';
  return null;
}

export const malvoAdapter = {
  provider: 'malvo',

  toCanonicalAccount(rawAccount = {}, mappedAccount = {}) {
    const identity = canonicalIdentity('malvo', rawAccount.id || mappedAccount.external_id || '');
    return {
      schemaVersion: CANONICAL_SCHEMA_VERSION,
      provider: 'malvo',
      externalId: identity.externalId,
      canonicalId: `acc:malvo:${identity.externalId}`,
      accountId: mappedAccount.id || null,
      type: isCreditAccountType(mappedAccount.type || rawAccount.type) ? 'credit' : 'checking',
      currency: rawAccount.currencyCode || rawAccount.currency || mappedAccount.currency || 'BRL',
      balance: rawAccount.balance ?? mappedAccount.balance ?? null,
    };
  },

  toCanonicalTransaction(rawTx = {}, account = {}) {
    const identity = canonicalIdentity('malvo', rawTx.id);
    const accountType = isCreditAccountType(account?.type) ? 'credit' : (account?.type || 'checking');
    const providerDirection = malvoDirection(rawTx);
    const rawCategory = String(rawTx.category || rawTx.categoryName || '').trim().toLowerCase();
    const isBillPayment = rawCategory === 'credit card payment' || rawCategory === 'pagamento de fatura';
    const direction = canonicalDirection({
      accountType, amount: rawTx.amount, providerDirection, isBillPayment,
    });
    const date = extractBrazilDate(rawTx.date);
    const dto = {
      schemaVersion: CANONICAL_SCHEMA_VERSION,
      ...identity,
      accountId: account?.id || 'acc-default',
      accountExternalId: account?.external_id || rawTx.accountId || null,
      accountType,
      date,
      period: date.slice(0, 7),
      amount: canonicalAmount({ accountType, amount: rawTx.amount, direction }),
      rawAmount: Number(rawTx.amount) || 0,
      direction,
      providerDirection,
      currency: rawTx.currencyCode || rawTx.currency || account?.currency || 'BRL',
      description: String(rawTx.description || rawTx.descriptionRaw || '').trim(),
      merchantName: rawTx.merchant?.businessName || rawTx.merchant?.name || rawTx.merchantName || '',
      payerName: rawTx.paymentData?.payer?.name || '',
      receiverName: rawTx.paymentData?.receiver?.name || '',
      payerDocument: String(rawTx.paymentData?.payer?.documentNumber?.value || '').replace(/\D/g, ''),
      receiverDocument: String(rawTx.paymentData?.receiver?.documentNumber?.value || '').replace(/\D/g, ''),
      bankCategory: rawCategory,
      operationType: rawTx.operationType || rawTx.paymentData?.paymentMethod || 'OUTROS',
      status: /POSTED|SETTLED|COMPLETED/i.test(String(rawTx.status || 'POSTED')) ? 'settled' : 'pending',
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
