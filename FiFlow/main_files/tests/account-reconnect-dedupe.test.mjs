import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildPluggyItemOwnershipProfile,
  findSameUserOpenFinanceAccountMatch
} from '../api/_lib/account-ownership-guard.js';

// Documento fictício (só formato); nenhum dado real.
const FAKE_DOC = '11144477735';
const INTER_ITEM = { id: 'item-novo', connector: { id: 823, name: 'Banco Inter' } };
const INTER_BRAND = { bankName: 'Banco Inter', bankCode: '077' };

function incomingFingerprints(pluggyAccount, { identityDoc = FAKE_DOC } = {}) {
  const profile = buildPluggyItemOwnershipProfile({
    item: INTER_ITEM,
    pluggyAccounts: [pluggyAccount],
    brand: INTER_BRAND,
    identityDoc
  });
  return profile.fingerprintsByAccountId.get(pluggyAccount.id) || [];
}

function storedFingerprints(pluggyAccount) {
  return incomingFingerprints(pluggyAccount);
}

const OLD_CHECKING_PA = {
  id: 'pluggy-conta-antiga',
  type: 'BANK',
  subtype: 'CHECKING_ACCOUNT',
  name: 'Conta Inter',
  number: '1234567-8',
  branchNumber: '0001',
  bankData: { transferNumber: '077/0001/1234567-8' }
};

function existingChecking(overrides = {}) {
  return {
    id: 'acc-of-antiga01',
    name: 'Conta Inter',
    bank: 'Banco Inter',
    type: 'checking',
    accountNumber: '1234567-8',
    agency: '0001',
    itemId: 'item-antigo',
    pluggyAccountId: OLD_CHECKING_PA.id,
    accountFingerprints: storedFingerprints(OLD_CHECKING_PA),
    openFinance: true,
    ...overrides
  };
}

test('reconexão do mesmo banco com novo pluggyAccountId reutiliza a conta existente', () => {
  const reconnectedPa = { ...OLD_CHECKING_PA, id: 'pluggy-conta-nova' };
  const match = findSameUserOpenFinanceAccountMatch([existingChecking()], {
    pluggyAccount: reconnectedPa,
    accountType: 'checking',
    incomingFingerprints: incomingFingerprints(reconnectedPa)
  });
  assert.equal(match.ambiguous, false);
  assert.equal(match.account.id, 'acc-of-antiga01');
  assert.ok(match.matchedBy.includes('bankacct'));
});

test('conta distinta do mesmo banco (outro número) não é fundida', () => {
  const otherPa = {
    ...OLD_CHECKING_PA,
    id: 'pluggy-outra-conta',
    number: '7654321-0',
    bankData: { transferNumber: '077/0001/7654321-0' }
  };
  const match = findSameUserOpenFinanceAccountMatch([existingChecking()], {
    pluggyAccount: otherPa,
    accountType: 'checking',
    incomingFingerprints: incomingFingerprints(otherPa)
  });
  assert.equal(match, null);
});

test('mesmo número em agência diferente não é fundido', () => {
  const otherAgencyPa = {
    ...OLD_CHECKING_PA,
    id: 'pluggy-outra-agencia',
    branchNumber: '0002',
    bankData: { transferNumber: '077/0002/1234567-8' }
  };
  const match = findSameUserOpenFinanceAccountMatch([existingChecking()], {
    pluggyAccount: otherAgencyPa,
    accountType: 'checking',
    incomingFingerprints: incomingFingerprints(otherAgencyPa)
  });
  assert.equal(match, null);
});

test('poupança com o mesmo número da corrente não é fundida', () => {
  const savingsPa = { ...OLD_CHECKING_PA, id: 'pluggy-poupanca', subtype: 'SAVINGS_ACCOUNT' };
  const match = findSameUserOpenFinanceAccountMatch([existingChecking()], {
    pluggyAccount: savingsPa,
    accountType: 'savings',
    incomingFingerprints: incomingFingerprints(savingsPa)
  });
  assert.equal(match, null);
});

test('conta manual com o mesmo número nunca é fundida pelo dedupe de reconexão', () => {
  const manual = existingChecking({
    id: 'acc-manual-1',
    itemId: undefined,
    pluggyAccountId: undefined,
    accountFingerprints: [],
    openFinance: false
  });
  const reconnectedPa = { ...OLD_CHECKING_PA, id: 'pluggy-conta-nova' };
  const match = findSameUserOpenFinanceAccountMatch([manual], {
    pluggyAccount: reconnectedPa,
    accountType: 'checking',
    incomingFingerprints: incomingFingerprints(reconnectedPa)
  });
  assert.equal(match, null);
});

test('duplicatas legadas fortes: reutiliza a primeira e registra as candidatas, sem apagar nada', () => {
  const duplicate = existingChecking({ id: 'acc-of-duplicada', itemId: 'item-duplicado' });
  const reconnectedPa = { ...OLD_CHECKING_PA, id: 'pluggy-conta-nova' };
  const match = findSameUserOpenFinanceAccountMatch([existingChecking(), duplicate], {
    pluggyAccount: reconnectedPa,
    accountType: 'checking',
    incomingFingerprints: incomingFingerprints(reconnectedPa)
  });
  assert.equal(match.ambiguous, false);
  assert.equal(match.account.id, 'acc-of-antiga01');
  assert.deepEqual(match.candidateIds, ['acc-of-antiga01', 'acc-of-duplicada']);
});

const OLD_CARD_PA = {
  id: 'pluggy-cartao-antigo',
  type: 'CREDIT',
  name: 'Inter Gold',
  number: '**** **** **** 4321'
};

function existingCard(overrides = {}) {
  return {
    id: 'acc-of-cartao01',
    name: 'Inter Gold',
    bank: 'Banco Inter',
    type: 'credit',
    lastDigits: '4321',
    accountNumber: '**** **** **** 4321',
    itemId: 'item-antigo',
    pluggyAccountId: OLD_CARD_PA.id,
    accountFingerprints: storedFingerprints(OLD_CARD_PA),
    openFinance: true,
    ...overrides
  };
}

test('reconexão de cartão com novo pluggyAccountId reutiliza o cartão existente', () => {
  const reconnectedPa = { ...OLD_CARD_PA, id: 'pluggy-cartao-novo' };
  const match = findSameUserOpenFinanceAccountMatch([existingCard()], {
    pluggyAccount: reconnectedPa,
    accountType: 'credit',
    incomingFingerprints: incomingFingerprints(reconnectedPa)
  });
  assert.equal(match.ambiguous, false);
  assert.equal(match.account.id, 'acc-of-cartao01');
  assert.ok(match.matchedBy.includes('doccard') || match.matchedBy.includes('cardprod'));
});

test('cartão distinto (outro final) não é fundido', () => {
  const otherPa = { ...OLD_CARD_PA, id: 'pluggy-cartao-outro', number: '**** **** **** 9876' };
  const match = findSameUserOpenFinanceAccountMatch([existingCard()], {
    pluggyAccount: otherPa,
    accountType: 'credit',
    incomingFingerprints: incomingFingerprints(otherPa)
  });
  assert.equal(match, null);
});

test('match fraco de cartão com duas candidatas é ambíguo e não funde', () => {
  // Sem documento do titular chegando, resta só cardprod (produto + final).
  // Duas candidatas com o mesmo produto/final: não dá para saber qual é a mesma.
  const second = existingCard({ id: 'acc-of-cartao02', itemId: 'item-outro' });
  const reconnectedPa = { ...OLD_CARD_PA, id: 'pluggy-cartao-novo' };
  const match = findSameUserOpenFinanceAccountMatch([existingCard(), second], {
    pluggyAccount: reconnectedPa,
    accountType: 'credit',
    incomingFingerprints: incomingFingerprints(reconnectedPa, { identityDoc: null })
  });
  assert.equal(match.ambiguous, true);
  assert.equal(match.account, null);
  assert.deepEqual(match.candidateIds, ['acc-of-cartao01', 'acc-of-cartao02']);
});

test('documento do titular desambigua cartões com mesmo produto/final', () => {
  const second = existingCard({
    id: 'acc-of-cartao02',
    itemId: 'item-outro',
    // Segunda candidata sem fingerprint de titular persistido.
    accountFingerprints: storedFingerprints(OLD_CARD_PA).filter((fp) => !fp.startsWith('doccard:'))
  });
  const reconnectedPa = { ...OLD_CARD_PA, id: 'pluggy-cartao-novo' };
  const match = findSameUserOpenFinanceAccountMatch([existingCard(), second], {
    pluggyAccount: reconnectedPa,
    accountType: 'credit',
    incomingFingerprints: incomingFingerprints(reconnectedPa)
  });
  assert.equal(match.ambiguous, false);
  assert.equal(match.account.id, 'acc-of-cartao01');
});

test('conta já reivindicada neste sync não é reutilizada para outra conta do item', () => {
  const reconnectedPa = { ...OLD_CHECKING_PA, id: 'pluggy-conta-nova' };
  const match = findSameUserOpenFinanceAccountMatch([existingChecking()], {
    pluggyAccount: reconnectedPa,
    accountType: 'checking',
    incomingFingerprints: incomingFingerprints(reconnectedPa),
    excludeAccountIds: new Set(['acc-of-antiga01'])
  });
  assert.equal(match, null);
});

// --- Cobertura complementar (Fase 1, item 11): proteções anunciadas no PR #6
// que ainda não tinham teste, e a segunda reconexão em cadeia.

test('final de cartão sozinho (sem titular nem mesmo produto) não é fundido', () => {
  const reconnectedPa = { ...OLD_CARD_PA, id: 'pluggy-cartao-novo', name: 'Outro Produto' };
  const match = findSameUserOpenFinanceAccountMatch([existingCard()], {
    pluggyAccount: reconnectedPa,
    accountType: 'credit',
    incomingFingerprints: incomingFingerprints(reconnectedPa, { identityDoc: null })
  });
  assert.equal(match, null);
});

test('reconexão sem agência informada na chegada casa pelo número da conta', () => {
  const reconnectedPa = {
    ...OLD_CHECKING_PA,
    id: 'pluggy-conta-nova',
    branchNumber: undefined,
    bankData: undefined
  };
  const match = findSameUserOpenFinanceAccountMatch([existingChecking()], {
    pluggyAccount: reconnectedPa,
    accountType: 'checking',
    incomingFingerprints: incomingFingerprints(reconnectedPa)
  });
  assert.equal(match.ambiguous, false);
  assert.equal(match.account.id, 'acc-of-antiga01');
});

test('segunda reconexão em cadeia: fingerprints em união ainda casam com terceiro id', () => {
  const secondPa = { ...OLD_CHECKING_PA, id: 'pluggy-conta-segunda' };
  const afterFirstReconnect = existingChecking({
    itemId: 'item-segundo',
    pluggyAccountId: secondPa.id,
    accountFingerprints: [
      ...new Set([...storedFingerprints(OLD_CHECKING_PA), ...storedFingerprints(secondPa)])
    ]
  });
  const thirdPa = { ...OLD_CHECKING_PA, id: 'pluggy-conta-terceira' };
  const match = findSameUserOpenFinanceAccountMatch([afterFirstReconnect], {
    pluggyAccount: thirdPa,
    accountType: 'checking',
    incomingFingerprints: incomingFingerprints(thirdPa)
  });
  assert.equal(match.ambiguous, false);
  assert.equal(match.account.id, 'acc-of-antiga01');
  assert.ok(match.matchedBy.includes('bankacct'));
});

test('conta demo e chegada sem fingerprints nunca casam', () => {
  const reconnectedPa = { ...OLD_CHECKING_PA, id: 'pluggy-conta-nova' };
  assert.equal(
    findSameUserOpenFinanceAccountMatch([existingChecking({ isDemo: true })], {
      pluggyAccount: reconnectedPa,
      accountType: 'checking',
      incomingFingerprints: incomingFingerprints(reconnectedPa)
    }),
    null
  );
  assert.equal(
    findSameUserOpenFinanceAccountMatch([existingChecking()], {
      pluggyAccount: reconnectedPa,
      accountType: 'checking',
      incomingFingerprints: []
    }),
    null
  );
});
