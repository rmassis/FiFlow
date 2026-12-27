// Piloto skill Organização/anomalias (27/12/2026): invisível no Copiloto
// único, máx. 3 chips, evidências só dos seletores canônicos, frescor real
// por banco (PicPay parado não parece saudável), sem auto-aplicar
// Luna/pessoa/estrutural e sem alerta de teto gerado.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { parseCopilotIntent, runCopilotRead } from '../api/_lib/copilot-agent.js';
import { buildCanonicalModel, canonicalPeriod } from '../api/_lib/canonical-model.js';
import {
  ORGANIZATION_SKILL_CONTRACT, buildOrganizationEvidence,
  renderOrganizationAnomalies, renderAttentionToday
} from '../api/_lib/skill-organizacao.js';

const require = createRequire(import.meta.url);
const S = require('../assets/js/fiflow-selectors.js');
const REF = new Date('2026-12-27T20:00:00Z'); // 27/12/2026 17:00 -03

function store() {
  return {
    accounts: [
      { id: 'acc1', name: 'Conta Inter', bank: 'Inter', type: 'checking', openFinance: true },
      { id: 'acc2', name: 'Conta PicPay', bank: 'PicPay', type: 'checking', openFinance: true }
    ],
    _connections: [
      { id: 'c1', item_id: 'item-inter', bank_name: 'Inter', connection_status: 'connected',
        last_sync_at: '2026-12-27T19:00:00Z',
        metadata: { lastUpdatedAt: '2026-12-27T18:00:00Z' } },
      // PicPay: tentativa de sync hoje, dado parado desde 02/11/2026.
      { id: 'c2', item_id: 'item-picpay', bank_name: 'PicPay', connection_status: 'connected',
        last_sync_at: '2026-12-27T19:30:00Z',
        metadata: { lastUpdatedAt: '2026-11-02T12:00:00Z' } }
    ],
    transactions: [
      { id: 's1', accountId: 'acc1', date: '2026-12-05', period: '2026-12', description: 'SALARIO', cat: 'Salário', amount: 10000, status: 'efetivado' },
      { id: 'o1', accountId: 'acc1', date: '2026-12-07', period: '2026-12', description: 'PIX LOJA X', cat: 'Outros', amount: -2000, status: 'efetivado' },
      { id: 'm1', accountId: 'acc1', date: '2026-12-08', period: '2026-12', description: 'MERCADO', cat: 'Supermercado', amount: -1000, status: 'efetivado' },
      { id: 'e1', accountId: 'acc1', date: '2026-12-09', period: '2026-12', description: 'Crédito liberado - Pix No Crédito', cat: 'Outros Recebimentos', amount: 287.11, status: 'efetivado' }
    ],
    contasPagar: [], userRules: [], userCategories: [], savingsGoals: [],
    budgets: { Outros: 200 } // teto gerado irreal: skill não pode alertar
  };
}

test('contrato: invisível, máx 3 chips, sem escrita própria nem auto-aplicação', () => {
  assert.equal(ORGANIZATION_SKILL_CONTRACT.visible, false);
  assert.equal(ORGANIZATION_SKILL_CONTRACT.maxChips, 3);
  assert.deepEqual(ORGANIZATION_SKILL_CONTRACT.writeTools, []);
  for (const forbidden of ['auto_apply_ai_or_keyword', 'identify_person_by_ai', 'change_structural_nature']) {
    assert.ok(ORGANIZATION_SKILL_CONTRACT.forbidden.includes(forbidden), forbidden);
  }
  const evidence = buildOrganizationEvidence(store(), { referenceDate: REF });
  assert.ok(evidence.chips.length <= 3);
  assert.deepEqual(evidence.chips.map((c) => c.label),
    ['Organizar com segurança', 'Identificar pessoas', 'Atenção hoje']);
});

test('dourado: Painel × Copiloto × skill ao centavo', () => {
  const s = store();
  const model = buildCanonicalModel(s, REF);
  const period = canonicalPeriod(model, REF);
  const painel = {
    income: S.getReceitaMes(model, period, REF),
    expense: S.getDespesaMes(model, period, REF),
    net: S.getEconomiaMes(model, period, REF)
  };
  const evidence = buildOrganizationEvidence(s, { referenceDate: REF });
  assert.deepEqual(
    { income: evidence.totals.income, expense: evidence.totals.expense, net: evidence.totals.net },
    painel, 'skill = Painel');
  const summary = runCopilotRead(store(), 'summary', { referenceDate: REF });
  assert.deepEqual(
    { income: summary.data.income, expense: summary.data.expense, net: summary.data.net },
    painel, 'Copiloto = Painel');
  const attention = runCopilotRead(store(), 'attention_today', { referenceDate: REF });
  assert.deepEqual(
    { income: attention.data.totals.income, expense: attention.data.totals.expense, net: attention.data.totals.net },
    painel, 'atenção hoje (skill) = Painel');
  assert.ok(attention.interactiveActions.length <= 3);
});

test('frescor: PicPay parado desde 02/11 aparece parado, Inter saudável', () => {
  const evidence = buildOrganizationEvidence(store(), { referenceDate: REF });
  const picpay = evidence.freshness.find((b) => b.bankName === 'PicPay');
  const inter = evidence.freshness.find((b) => b.bankName === 'Inter');
  assert.equal(picpay.stale, true);
  assert.equal(picpay.dataUpdatedAt, '2026-11-02T12:00:00Z');
  assert.equal(picpay.lastAttemptAt, '2026-12-27T19:30:00Z', 'tentativa recente não mascara dado velho');
  assert.equal(inter.stale, false);
  assert.equal(evidence.totalsPartial, true, 'total com banco parado é parcial');

  const reply = renderOrganizationAnomalies(evidence);
  assert.match(reply, /PicPay parado/);
  assert.match(reply, /02\/11\/2026/);
  assert.match(reply, /parciais/);
  assert.doesNotMatch(reply, /teto|orçamento/i, 'sem alerta de teto gerado');

  const attention = renderAttentionToday(evidence, []);
  assert.match(attention, /PicPay parado/);
  assert.doesNotMatch(attention, /teto|orçamento/i);
});

test('seletor de instituições: Desatualizado pelo dado, não pela tentativa', () => {
  const model = buildCanonicalModel(store(), REF);
  const institutions = S.selectOpenFinanceInstitutions(model, REF);
  const picpay = institutions.find((i) => i.bankName === 'PicPay');
  const inter = institutions.find((i) => i.bankName === 'Inter');
  assert.equal(picpay.statusLabel, 'Desatualizado');
  assert.equal(picpay.isStale, true);
  assert.equal(picpay.dataUpdatedAt, '2026-11-02T12:00:00Z');
  assert.equal(inter.statusLabel, 'Conectado');
  assert.equal(inter.isStale, false);
});

test('anomalias: Outros concentrado e fila estrutural, nada aplicado', () => {
  const s = store();
  const before = JSON.stringify(s.transactions);
  const evidence = buildOrganizationEvidence(s, { referenceDate: REF });
  assert.equal(JSON.stringify(s.transactions), before, 'skill só lê');
  assert.equal(evidence.generic.expense, 2000);
  assert.ok(evidence.structuralQueue.count >= 1, 'Pix no crédito vai à fila estrutural');
  const kinds = evidence.anomalies.map((a) => a.kind);
  assert.ok(kinds.includes('stale_bank'));
  assert.ok(kinds.includes('generic_concentration'));
  assert.ok(kinds.includes('structural_queue'));
  const reply = renderOrganizationAnomalies(evidence);
  assert.match(reply, /Nada foi aplicado/);
  assert.match(reply, /pessoa só você identifica/);
});

test('intenção natural cai na skill, sem seletor', () => {
  for (const phrase of [
    'o que está fora do lugar na minha base?',
    'tem alguma anomalia nas minhas contas?',
    'algum banco parado ou desatualizado?'
  ]) {
    assert.equal(parseCopilotIntent(phrase)?.tool, 'organization_anomalies', phrase);
  }
  assert.equal(parseCopilotIntent('O que precisa da minha atenção hoje?')?.tool, 'attention_today');
  const read = runCopilotRead(store(), 'organization_anomalies', { referenceDate: REF });
  assert.equal(read.data.skill, 'organizacao-anomalias');
  assert.ok(read.interactiveActions.length <= 3);
});

test('chips padrão da tela: no máximo 3', () => {
  const src = fs.readFileSync(new URL('../assets/js/fiflow-ai-chat.js', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf('const DEFAULT_CHIPS'), src.indexOf('];', src.indexOf('const DEFAULT_CHIPS')));
  assert.equal((block.match(/label:/g) || []).length, 3);
  assert.match(src, /quickChips\.slice\(0, 3\)/);
});
