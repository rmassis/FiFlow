import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseCopilotIntent, formatAiShadowPreview } from '../api/_lib/copilot-agent.js';
import { buildShadowPreview } from '../api/_lib/ai-categorization.js';

const tx = (id, description, cat, amount, extra = {}) => ({
  id, accountId: 'a', date: '2026-12-01', description, cat, amount,
  direction: amount >= 0 ? 'inflow' : 'outflow', status: 'efetivado', ...extra
});

test('comando natural de prévia completa/Luna em sombra não cai no lote aplicar', () => {
  for (const msg of [
    'prévia completa em sombra',
    'mostre a prévia completa da recategorização em sombra',
    'Luna em sombra',
    'rode a IA em sombra sem aplicar',
    'preview-ai-shadow'
  ]) assert.equal(parseCopilotIntent(msg).tool, 'ai_shadow_preview', msg);
  assert.equal(parseCopilotIntent('Organize minhas pendências com segurança').tool, 'organize_safe_batch');
});

test('resumo sombra: grupos, sugestões, abstenções e reconciliação, sem mutar store', async () => {
  const store = { userRules: [], accounts: [], transactions: [
    tx('1', 'LOJA XYZ COMERCIO', 'Outros', -120, { merchantKey: 'LOJAXYZCOMERCIO' }),
    tx('2', 'COMERCIO SEM SINAL', 'Outros', -80, { merchantKey: 'COMERCIOSEMSINAL' }),
    tx('3', 'PIX ENVIADO Maria Silva', 'Outros', -100)
  ]};
  const before = JSON.stringify(store);
  const fetchFn = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ results: [
    { id: 0, category: 'Compras', subcategory: 'Compras Online', confidence: 0.99 },
    { id: 1, abstain: true, confidence: 0 }
  ] }) } }] }) });
  // Handler trabalha sobre clone profundo; aqui o clone prova a fronteira.
  const clone = JSON.parse(JSON.stringify(store));
  const shadow = await buildShadowPreview(clone, { apiKey: 'test', fetchFn });
  const out = formatAiShadowPreview(shadow);
  assert.match(out.reply, /Prévia completa em sombra — nada aplicado/);
  assert.match(out.reply, /Sugestões por grupo/);
  assert.match(out.reply, /LOJA XYZ COMERCIO.*Compras \/ Compras Online/);
  assert.match(out.reply, /Abstenções comerciais/);
  assert.match(out.reply, /Pessoas fora da IA: \*\*1 grupo/);
  assert.match(out.reply, /Reconciliação:.*bate ao centavo/);
  assert.match(out.reply, /Não gravei cache nem fila, não criei cartão/);
  assert.equal(out.data.executed, false);
  assert.equal(out.data.persisted, false);
  assert.equal(out.data.reconciliation.countMatches, true);
  assert.equal(JSON.stringify(store), before);
});

test('handler sombra: clone fresco, sem persistir nem cartão de aplicar', () => {
  const src = fs.readFileSync(new URL('../api/_lib/handlers/ai-assistant.js', import.meta.url), 'utf8');
  const start = src.indexOf("intent.tool === 'ai_shadow_preview'");
  const end = src.indexOf('if (!isWritePath)', start);
  const block = src.slice(start, end);
  assert.ok(start > 0 && end > start);
  assert.match(block, /getUserStore\(user\.id, true\)/);
  assert.match(block, /JSON\.parse\(JSON\.stringify\(rawShadowStore\)\)/);
  assert.match(block, /buildShadowPreview\(shadowStore\)/);
  assert.match(block, /formatAiShadowPreview\(shadow\)/);
  assert.doesNotMatch(block, /persistAgent|persistFull|proposeCopilotAction|copilotAction:/);
});
