// Contrato do motor modular: adapter -> DTO canônico -> núcleo.
// Trocar de provedor = novo adapter; números/sinal não mudam.
import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalIdentity, canonicalDirection, canonicalAmount, validateCanonicalTransaction, assertProviderAdapter } from '../api/_lib/openfinance-canonical.js';
import { pluggyAdapter } from '../api/_lib/openfinance-pluggy-adapter.js';
import { normalizePluggyTransaction, reconcileInterAccountTransfers } from '../api/_lib/categorizer.js';
import categorizationEngine from '../assets/js/fiflow-categorization-engine.js';

const checking = { id: 'acc-1', type: 'checking' };
const credit = { id: 'acc-2', type: 'credit' };

test('identidade canônica tem namespace e preserva legado Pluggy', () => {
  const id = canonicalIdentity('pluggy', 'abc.123/x');
  assert.equal(id.canonicalId, 'tx:pluggy:abc123x');
  assert.equal(id.legacyId, 'tx-of-abc123x');
  assert.equal(id.legacyDedupeKey, 'of-abc123x');
  const other = canonicalIdentity('outro', 'abc123x');
  assert.notEqual(other.canonicalId, id.canonicalId);
});

test('sinal canônico: compra cartão vira +, estorno/fatura -, conta intacta', () => {
  const compra = pluggyAdapter.toCanonicalTransaction(
    { id: '1', description: 'MERCADO X', amount: -100, type: 'DEBIT', date: '2026-12-01', status: 'POSTED' }, credit);
  assert.equal(compra.direction, 'outflow');
  assert.equal(compra.amount, 100);
  const estorno = pluggyAdapter.toCanonicalTransaction(
    { id: '2', description: 'ESTORNO', amount: 50, type: 'CREDIT', date: '2026-12-01' }, credit);
  assert.equal(estorno.amount, -50);
  const semTipo = pluggyAdapter.toCanonicalTransaction(
    { id: '3', description: 'LOJA', amount: -80, date: '2026-12-01' }, credit);
  assert.equal(semTipo.amount, 80);
  const debito = pluggyAdapter.toCanonicalTransaction(
    { id: '4', description: 'PIX ENVIADO', amount: -30, type: 'DEBIT', date: '2026-12-01' }, checking);
  assert.equal(debito.amount, -30);
  assert.equal(validateCanonicalTransaction(compra).ok, true);
});

test('normalize mantém IDs legados e adiciona identidade canônica', () => {
  const tx = normalizePluggyTransaction(
    { id: 'tx9', description: 'JARAGUA JARAGUA BRA', amount: -15.6, type: 'DEBIT', date: '2026-12-02', status: 'POSTED' }, credit);
  assert.equal(tx.id, 'tx-of-tx9');
  assert.equal(tx.hash, 'of-tx9');
  assert.equal(tx.provider, 'pluggy');
  assert.equal(tx.externalId, 'tx9');
  assert.equal(tx.canonicalId, 'tx:pluggy:tx9');
  assert.equal(tx.amount, 15.6);
  assert.equal(tx.direction, 'outflow');
  assert.equal(tx.currency, 'BRL');
});

test('motor de categorias entende compra de cartão positiva como saída', () => {
  const r = categorizationEngine.classifyTransaction(
    { description: 'JARAGUA JARAGUA BRA', amount: 15.6, accountType: 'credit', direction: 'outflow' }, { rules: [] });
  assert.equal(r.category, 'Pedágio');
});

test('PAGAMENTO ON LINE em conta corrente não vira fatura nem transferência', () => {
  const tx = normalizePluggyTransaction(
    { id: 'p1', description: 'PAGAMENTO ON LINE LOJA XYZ', amount: -200, type: 'DEBIT', date: '2026-12-03', status: 'POSTED' }, checking);
  assert.notEqual(tx.cat, 'Pagamento de Fatura');
  assert.equal(tx.isTransfer, false);
});

test('PIX citando banco não vira transferência própria sem titularidade', () => {
  const tx = normalizePluggyTransaction(
    { id: 'p2', description: 'PIX TRANSF INTER JOAO SILVA', amount: -500, type: 'DEBIT', date: '2026-12-03', status: 'POSTED' }, checking);
  assert.equal(tx.isTransfer, false);
});

test('reconciliação não sobrescreve edição manual', () => {
  const store = {
    accounts: [checking, credit],
    transactions: [{
      id: 'm1', accountId: 'acc-1', date: '2026-12-03', amount: -300,
      description: 'PAGAMENTO FATURA CARTAO', cat: 'Outros', userEditedCat: true,
    }],
  };
  reconcileInterAccountTransfers(store);
  assert.equal(store.transactions[0].cat, 'Outros');
});

test('fake de segundo provedor satisfaz o contrato sem tocar o motor', () => {
  const fake = assertProviderAdapter({
    provider: 'fake',
    toCanonicalAccount: () => ({ provider: 'fake' }),
    toCanonicalTransaction: (raw, account) => {
      const identity = canonicalIdentity('fake', raw.id);
      const direction = canonicalDirection({ accountType: account.type, amount: raw.valor, providerDirection: raw.natureza });
      return {
        ...identity, accountId: account.id, accountType: account.type,
        date: raw.data, period: raw.data.slice(0, 7),
        amount: canonicalAmount({ accountType: account.type, amount: raw.valor, direction }),
        direction, currency: 'BRL', description: raw.historico,
      };
    },
  });
  const dto = fake.toCanonicalTransaction(
    { id: 'f1', valor: -100, natureza: 'debit', data: '2026-12-01', historico: 'MERCADO' }, credit);
  assert.equal(dto.amount, 100);
  assert.equal(validateCanonicalTransaction(dto).ok, true);
});

test('compra cartão com texto de salário não vira receita', () => {
  const r = categorizationEngine.classifyTransaction(
    { description: 'PAGAMENTO DE SALARIO LOJA', amount: 80, accountType: 'credit', direction: 'outflow' }, { rules: [] });
  assert.notEqual(r.category, 'Salário');
});

test('reconciliação não rouba aluguel manual para fatura residual', () => {
  const store = {
    accounts: [checking, credit],
    transactions: [
      { id: 'a1', accountId: 'acc-1', date: '2026-12-01', amount: -850, description: 'ALUGUEL', cat: 'Aluguel', userEditedCat: true },
      { id: 'c1', accountId: 'acc-2', date: '2026-12-05', amount: -1000, description: 'PAGAMENTO RECEBIDO', cat: 'Pagamento de Fatura', isTransfer: true },
    ],
  };
  reconcileInterAccountTransfers(store);
  assert.equal(store.transactions[0].cat, 'Aluguel');
});

test('PIX INTERNET não vira transferência para conta Inter', () => {
  const store = {
    accounts: [
      { id: 'acc-1', type: 'checking', bank: 'Santander' },
      { id: 'acc-9', type: 'checking', bank: 'Inter' },
    ],
    transactions: [
      { id: 'i1', accountId: 'acc-1', date: '2026-12-01', amount: -100, description: 'PIX INTERNET FIBRA', cat: 'Internet / TV a Cabo' },
    ],
  };
  reconcileInterAccountTransfers(store);
  assert.equal(store.transactions[0].cat, 'Internet / TV a Cabo');
});
