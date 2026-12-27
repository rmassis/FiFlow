// Regressão 27/12/2026 (validação em tela da skill Organização):
// Atenção hoje não citava PicPay parado/parciais e a página Open
// Finance listava vazia apesar de 3 bancos/7 contas. Causa: a store
// JSON não guarda _connections (removido por segurança) e o seletor só
// criava instituição Open Finance a partir de _connections; o Copiloto
// lia a store sem hidratar bank_connections.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import selectors from '../assets/js/fiflow-selectors.js';
import {
  buildOrganizationEvidence, renderAttentionToday
} from '../api/_lib/skill-organizacao.js';

const REF = new Date('2026-12-27T21:00:00Z');
const acc = (id, bank, type, itemId) => ({
  id, bank, name: bank, type, openFinance: true, itemId, pluggyBalance: 100
});
// Forma real: 3 bancos, 7 contas, nenhuma _connections na store.
const accounts = [
  acc('1', 'Santander', 'credit', 'i1'), acc('2', 'Santander', 'checking', 'i1'),
  acc('3', 'PicPay', 'credit', 'i2'), acc('4', 'PicPay', 'checking', 'i2'),
  acc('5', 'Inter', 'checking', 'i3'), acc('6', 'Inter', 'savings', 'i3'),
  acc('7', 'Inter', 'credit', 'i3')
];
const connections = [
  { item_id: 'i1', bank_name: 'Santander', connection_status: 'connected',
    last_sync_at: '2026-12-27T20:55:43Z', metadata: { lastUpdatedAt: '2026-12-26T21:42:16Z' } },
  { item_id: 'i2', bank_name: 'PicPay', connection_status: 'connected',
    last_sync_at: '2026-12-27T20:55:43Z', metadata: { lastUpdatedAt: '2026-11-02T10:18:34Z' } },
  { item_id: 'i3', bank_name: 'Inter', connection_status: 'connected',
    last_sync_at: '2026-12-27T20:55:43Z', metadata: { lastUpdatedAt: '2026-12-27T00:02:22Z' } }
];

test('sem _connections: lista Open Finance deriva 3 bancos/7 contas das contas', () => {
  const store = { accounts, transactions: [], contasPagar: [] };
  const institutions = selectors.selectOpenFinanceInstitutions(store, REF);
  assert.equal(institutions.length, 3);
  assert.deepEqual(institutions.map((i) => [i.bankName, i.linkedAccounts.length]),
    [['Santander', 2], ['PicPay', 2], ['Inter', 3]]);
  const counts = selectors.getContagemInstituicoes(store, REF);
  assert.equal(counts.conectadasOpenFinance, 3);
  assert.equal(counts.contasConectadas, 7);
  // Sem data real dos dados, frescor é desconhecido/desatualizado,
  // nunca saudável por omissão.
  assert.ok(institutions.every((i) => i.isStale && i.statusLabel === 'Desatualizado'));
});

test('sem _connections: Atenção hoje cita bancos sem data e totais parciais', () => {
  const evidence = buildOrganizationEvidence(
    { accounts, transactions: [], contasPagar: [] }, { referenceDate: REF });
  assert.equal(evidence.freshness.length, 3);
  assert.equal(evidence.totalsPartial, true);
  const reply = renderAttentionToday(evidence);
  assert.match(reply, /PicPay parado/);
  assert.match(reply, /parcial: há banco parado/);
  assert.doesNotMatch(reply, /Nada urgente hoje/);
});

test('com bank_connections hidratadas: só PicPay parado desde 02/11/2026', () => {
  const evidence = buildOrganizationEvidence(
    { accounts, transactions: [], contasPagar: [], _connections: connections },
    { referenceDate: REF });
  assert.deepEqual(evidence.staleBanks.map((b) => b.bankName), ['PicPay']);
  const reply = renderAttentionToday(evidence);
  assert.match(reply, /PicPay parado\*\* desde 02\/11\/2026/);
  assert.match(reply, /parcial: há banco parado/);
  assert.doesNotMatch(reply, /Santander parado|Inter parado/);
});

test('Copiloto hidrata bank_connections e UI preserva _connections no sync', () => {
  const assistant = fs.readFileSync(new URL('../api/_lib/handlers/ai-assistant.js', import.meta.url), 'utf8');
  assert.match(assistant, /getUserBankConnections\(user\.id\)/);
  assert.match(assistant, /_connections: bankConnections/);
  const supabase = fs.readFileSync(new URL('../api/_lib/supabase.js', import.meta.url), 'utf8');
  assert.match(supabase, /export async function getUserBankConnections/);
  const data = fs.readFileSync(new URL('../assets/js/fiflow-data.js', import.meta.url), 'utf8');
  assert.match(data, /function withPreservedConnections/);
  assert.ok((data.match(/withPreservedConnections\(data\.store, state\.store\)/g) || []).length >= 2);
  assert.match(data, /connKey/);
});
