// Regressão — conta nova, primeira importação Open Finance (2026-12-27).
// Bug: conta nova nascia com userRules vazio (só o usuário padrão recebia
// regras, e eram as pessoais dele), o normalize da ingestão rodava sem
// histórico e o fallback da categoria do banco era vetado por
// `!needsIdentification` (verdadeiro para todo resíduo) — comerciantes
// óbvios caíam em "Outros" sem regra aplicada.
// Correção: GLOBAL_SYSTEM_RULES no pipeline desde a primeira importação,
// fallback do banco vetado só para pessoa física, seed das globais em
// normalizeStoreShape e passe de categorização no início de todo sync.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  GLOBAL_SYSTEM_RULES,
  effectiveUserRules,
  normalizePluggyTransaction,
  applyCategorizationPass
} from '../api/_lib/categorizer.js';
import { normalizeStoreShape } from '../api/_lib/openfinance-sync.js';

const ACCOUNT = { id: 'acc-nova', type: 'checking', name: 'Banco Novo' };
const raw = (id, description, category = '') => ({
  id, description, category, amount: -150.32, type: 'DEBIT',
  date: '2026-12-20', status: 'POSTED'
});

test('conta nova (userRules vazio): SENDAS vira Supermercado por regra global', () => {
  const tx = normalizePluggyTransaction(raw('n1', 'SENDAS DISTRIBUIDORA SA', 'Groceries'), ACCOUNT, []);
  assert.equal(tx.cat, 'Supermercado');
  assert.equal(tx.categorySource, 'rule');
  assert.equal(tx.ruleAppliedId, 'sys-sendas-supermercado');
  assert.match(tx.categoryJustification, /Regra global do FiFlow/);
  assert.equal(tx.needsIdentification, false);
});

test('conta nova: LINQ vira Internet / TV a Cabo por regra global', () => {
  const tx = normalizePluggyTransaction(raw('n2', 'LINQ TELECOMUNICACOES LTDA', 'Services'), ACCOUNT, []);
  assert.equal(tx.cat, 'Internet / TV a Cabo');
  assert.equal(tx.categorySource, 'rule');
});

test('conta nova: fallback da categoria do banco roda para comerciante sem regra/dicionário', () => {
  const tx = normalizePluggyTransaction(raw('n3', 'VESTUARIO GENERICO LTDA', 'Clothing'), ACCOUNT, []);
  assert.equal(tx.cat, 'Roupas e Calçados');
  assert.equal(tx.categorySource, 'bank');
});

test('conta nova: pessoa física NÃO recebe categoria do banco — segue para identificação', () => {
  const tx = normalizePluggyTransaction(raw('n4', 'JOAO DA SILVA', 'Transfers'), ACCOUNT, []);
  assert.equal(tx.needsIdentification, true);
  assert.notEqual(tx.categorySource, 'bank');
});

test('regra do usuário vence a regra global', () => {
  const userRules = [{ id: 'u-sendas', pattern: 'SENDAS', cat: 'Restaurante', isRegex: false }];
  const tx = normalizePluggyTransaction(raw('n5', 'SENDAS DISTRIBUIDORA SA', 'Groceries'), ACCOUNT, userRules);
  assert.equal(tx.cat, 'Restaurante');
  assert.equal(tx.ruleAppliedId, 'u-sendas');
  assert.match(tx.categoryJustification, /Regra manual do usuário/);
});

test('effectiveUserRules: globais sempre presentes, sem duplicar e sem dado pessoal', () => {
  const eff = effectiveUserRules([]);
  assert.equal(eff.length, GLOBAL_SYSTEM_RULES.length);
  for (const r of GLOBAL_SYSTEM_RULES) assert.ok(eff.some((e) => e.id === r.id));
  const blob = JSON.stringify(GLOBAL_SYSTEM_RULES);
  assert.doesNotMatch(blob, /JALLES|DULCINEIA|MYCKAELLY/i);
});

test('seed: normalizeStoreShape semeia regras globais para usuário novo', () => {
  const store = normalizeStoreShape({ accounts: [], transactions: [], userRules: [] }, 'usuario-novo-qualquer');
  const ids = store.userRules.map((r) => r.id);
  for (const r of GLOBAL_SYSTEM_RULES) assert.ok(ids.includes(r.id), `faltou ${r.id}`);
});

test('seed: quem customizou regras não é tocado', () => {
  const mine = [{ id: 'minha', pattern: 'ABC', cat: 'Outros' }];
  const store = normalizeStoreShape(
    { accounts: [], transactions: [], userRules: mine, meta: { userRulesCustomized: true } },
    'usuario-novo-qualquer'
  );
  assert.deepEqual(store.userRules, mine);
});

test('passe de categorização: pendente antigo pega regra global; manual e estrutural preservados', () => {
  const txs = [
    { id: 'p1', description: 'SENDAS DISTRIBUIDORA SA', cat: 'Outros', categorySource: 'identification', needsIdentification: true, amount: -200, accountType: 'checking' },
    { id: 'p2', description: 'SENDAS DISTRIBUIDORA SA', cat: 'Restaurante', categorySource: 'manual', needsIdentification: false, amount: -90, accountType: 'checking', userEditedCat: true },
    { id: 'p3', description: 'RESGATE FUNDO', cat: 'Outros', categorySource: 'identification', needsIdentification: true, amount: 1000, accountType: 'checking', structuralNature: 'investment_redemption' }
  ];
  const pass = applyCategorizationPass(txs, []);
  assert.equal(txs[0].cat, 'Supermercado');
  assert.equal(txs[0].categorySource, 'rule');
  assert.equal(txs[0].needsIdentification, false);
  assert.equal(txs[1].cat, 'Restaurante', 'categoria manual nunca é sobrescrita');
  assert.equal(txs[2].cat, 'Outros', 'natureza estrutural nunca é tocada pelo passe');
  assert.equal(pass.appliedCount, 1);
});

test('passe: histórico da própria store propaga categoria específica (≥85%)', () => {
  const txs = [
    { id: 'h1', description: 'PADARIA DO BAIRRO LTDA', cat: 'Padaria', categorySource: 'dictionary', needsIdentification: false, amount: -30, accountType: 'checking' },
    { id: 'h2', description: 'PADARIA DO BAIRRO LTDA', cat: 'Outros', categorySource: 'identification', needsIdentification: true, amount: -42, accountType: 'checking' }
  ];
  applyCategorizationPass(txs, []);
  assert.equal(txs[1].cat, 'Padaria');
  assert.equal(txs[1].needsIdentification, false);
});

test('fixture ponta a ponta (store vazia → normalize da ingestão → passe): conhecidos não caem em Outros', () => {
  const store = normalizeStoreShape({ accounts: [], transactions: [], userRules: [] }, 'usuario-novo-qualquer');
  const batch = [
    raw('f1', 'SENDAS DISTRIBUIDORA SA', 'Groceries'),
    raw('f2', 'LINQ TELECOMUNICACOES LTDA', 'Services'),
    raw('f3', 'NETFLIX.COM', ''),
    raw('f4', 'UBER DO BRASIL', ''),
    raw('f5', 'POSTO IPIRANGA', '')
  ];
  store.transactions = batch.map((r) => normalizePluggyTransaction(r, ACCOUNT, store.userRules));
  applyCategorizationPass(store.transactions, store.userRules);
  const byDesc = Object.fromEntries(store.transactions.map((t) => [t.description, t]));
  assert.equal(byDesc['SENDAS DISTRIBUIDORA SA'].cat, 'Supermercado');
  assert.equal(byDesc['LINQ TELECOMUNICACOES LTDA'].cat, 'Internet / TV a Cabo');
  assert.equal(byDesc['NETFLIX.COM'].cat, 'Assinaturas Digitais');
  assert.notEqual(byDesc['UBER DO BRASIL'].cat, 'Outros');
  assert.notEqual(byDesc['POSTO IPIRANGA'].cat, 'Outros');
  assert.ok(store.transactions.every((t) => !t.needsIdentification), 'nenhum conhecido pode restar pendente');
});
