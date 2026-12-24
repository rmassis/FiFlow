// Casa + Empresa PR2: abas nas telas atuais, Carteira PF/PJ, categorias
// por mundo e Open Finance Pessoal=Casa / Empresas=Empresa pelo conector.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const require = createRequire(import.meta.url);
const SP = require('../assets/js/fiflow-spaces.js');

test('abas: Transações Casa|Empresa|Tudo; Contas e Orçamentos Casa|Empresa', () => {
  const tx = read('transaction.html');
  assert.match(tx, /id="fiflow-mundo-tabs"/);
  for (const m of ['casa', 'negocio', 'all']) assert.match(tx, new RegExp(`data-mundo-tab="${m}"`));
  assert.match(tx, /data-mundo-total="casa"/);
  for (const page of ['bills.html', 'budgets.html']) {
    const html = read(page);
    assert.match(html, /data-mundo-tab="casa"/, page);
    assert.match(html, /data-mundo-tab="negocio"/, page);
    assert.doesNotMatch(html, /data-mundo-tab="all"/, page);
    assert.match(html, /fiflow-casa-empresa-ui\.js/, page);
    assert.match(html, /fiflow-spaces\.js/, page);
  }
  assert.match(read('bills.html'), /DAS, fornecedores/);
  assert.match(read('budgets.html'), /centros de custo/);
});

test('filtro por mundo no fiflow-data preserva Painel unido', () => {
  const data = read('assets/js/fiflow-data.js');
  assert.match(data, /function currentSpaceFilter\(\)/);
  assert.match(data, /page === 'bills\.html' \|\| page === 'budgets\.html'\) return 'casa'/);
  assert.match(data, /currentPageName\(\) === 'transaction\.html' \? currentSpaceFilter\(\) : 'all'/);
  assert.match(data, /spaceFilteredModel\(analytics\?\.model \|\| store\)/);
  assert.match(data, /data-tx-space-move/);
});

test('Carteira agrupa Casa (PF) e Empresa (PJ) com selo e mover conta', () => {
  const data = read('assets/js/fiflow-data.js');
  assert.match(data, /Empresa \(PJ\)/);
  assert.match(data, /Casa \(PF\)/);
  assert.match(data, /data-account-space-move/);
  assert.match(data, /spaceBadgeHtml\(accSpace\)/);
});

test('categorias e regras sabem o mundo', () => {
  const data = read('assets/js/fiflow-data.js');
  assert.match(data, /data-cat-space-toggle/);
  assert.match(data, /spaceBadgeHtml\(categorySpaceId\(c\.nome\)\)/);
  assert.match(data, /spaceBadgeHtml\(categorySpaceId\(r\.cat\)\)/);
});

test('conector Pluggy define o mundo da conta nova; manual vence', () => {
  assert.equal(SP.connectorSpaceId('PERSONAL_BANK'), 'casa');
  assert.equal(SP.connectorSpaceId('BUSINESS_BANK'), 'negocio');
  assert.equal(SP.connectorSpaceId(''), null);
  assert.deepEqual(SP.getAccountSpace({ id: 'a1', connectorType: 'BUSINESS_BANK' }, {}),
    { spaceId: 'negocio', source: 'conector' });
  // conta PF usada no negócio pode ser movida e a decisão manual vence o conector
  assert.equal(SP.getAccountSpace(
    { id: 'a1', connectorType: 'PERSONAL_BANK', spaceId: 'negocio', spaceSource: 'manual' }, {}
  ).spaceId, 'negocio');
  const sync = read('api/_lib/openfinance-sync.js');
  assert.match(sync, /connectorType: item\.connector\?\.type/);
  assert.match(sync, /BUSINESS'\) \? 'negocio' : 'casa'/);
  const data = read('assets/js/fiflow-data.js');
  assert.match(data, /data-of-segment="PERSONAL_BANK"/);
  assert.match(data, /data-of-segment="BUSINESS_BANK"/);
  assert.match(data, /Pessoal — Casa/);
  assert.match(data, /Empresas — Empresa/);
});

test('mover lançamento/conta grava rastreabilidade (histórico)', () => {
  const store = {
    accounts: [{ id: 'acc1', spaceId: 'casa' }],
    transactions: [{ id: 'tx1', amount: -50, spaceId: 'casa' }],
    spaces: { version: 1, items: [], accountMap: {}, txMap: {}, categoryMap: {} }
  };
  const r1 = SP.applySpacesUpdate(store,
    { op: 'set-tx-space', txId: 'tx1', spaceId: 'negocio' }, '2026-12-24T22:00:00.000Z');
  const tx = r1.store.transactions[0];
  assert.equal(tx.spaceId, 'negocio');
  assert.equal(tx.spaceSource, 'manual');
  assert.deepEqual(tx.spaceHistory, [{ from: 'casa', to: 'negocio', at: '2026-12-24T22:00:00.000Z', source: 'manual' }]);
  const r2 = SP.applySpacesUpdate(store,
    { op: 'set-account-space', accountId: 'acc1', spaceId: 'negocio' }, '2026-12-24T22:00:00.000Z');
  assert.equal(r2.store.accounts[0].spaceHistory[0].to, 'negocio');
  assert.equal(r2.store.accounts[0].spaceMovedAt, '2026-12-24T22:00:00.000Z');
});
