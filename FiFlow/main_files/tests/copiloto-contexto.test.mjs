import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  sanitizeContextText, rollSummary, buildModelContext, parseContextIntent,
  conversationTitle, CONTEXT_LIMITS
} from '../api/_lib/copilot-context.js';

test('sanitiza segredos antes de guardar/enviar', () => {
  const out = sanitizeContextText('meu cpf 123.456.789-09, cartão 4111 1111 1111 1111, senha abc123, chave sk-1234567890abcdef');
  assert.doesNotMatch(out, /123\.456|4111|abc123|sk-1234/);
  assert.match(out, /removid/);
  // Valor financeiro do próprio usuário fica (é o contexto útil).
  assert.match(sanitizeContextText('gastei R$ 1.250,00 no mercado'), /1\.250,00/);
});

test('resumo rolante é extrato limitado, sem IA', () => {
  let summary = '';
  for (let i = 0; i < 40; i++) summary = rollSummary(summary, `pergunta número ${i} sobre orçamento`, `resposta ${i}`);
  assert.ok(summary.length <= CONTEXT_LIMITS.summaryMaxChars + 10, summary.length);
  assert.match(summary, /pergunta número 0/); // assunto inicial preservado
  assert.match(summary, /resposta 39/); // estado atual preservado
});

test('janela ao modelo é limitada: resumo + preferências + últimas mensagens', () => {
  const messages = Array.from({ length: 50 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `msg ${i} ${'x'.repeat(2000)}` }));
  const ctx = buildModelContext({ summary: 'assunto: orçamento', preferences: [{ text: 'resumo curto' }], messages });
  assert.equal(ctx.history.length, CONTEXT_LIMITS.modelWindowMessages);
  assert.ok(ctx.history.every((m) => m.content.length <= CONTEXT_LIMITS.modelMessageChars + 1));
  assert.match(ctx.systemNote, /assunto: orçamento/);
  assert.match(ctx.systemNote, /resumo curto/);
  const totalChars = ctx.systemNote.length + ctx.history.reduce((s, m) => s + m.content.length, 0);
  assert.ok(totalChars < 6000, `janela estourou: ${totalChars}`);
});

test('comandos de controle do contexto', () => {
  assert.equal(parseContextIntent('minhas conversas').tool, 'context_list');
  assert.equal(parseContextIntent('apague todas as minhas conversas').tool, 'context_delete_all_preview');
  assert.equal(parseContextIntent('APAGAR TODAS AS CONVERSAS').tool, 'context_delete_all_confirm');
  assert.equal(parseContextIntent('apague esta conversa').tool, 'context_delete_current_preview');
  assert.equal(parseContextIntent('desfazer apagar conversas').tool, 'context_undo_delete');
  assert.equal(parseContextIntent('exporte meu contexto').tool, 'context_export');
  assert.equal(parseContextIntent('não guarde esta conversa').tool, 'context_ephemeral_on');
  assert.equal(parseContextIntent('resumo do mês'), null);
});

test('título da conversa sanitizado e curto', () => {
  assert.equal(conversationTitle('Como está meu mês?'), 'Como está meu mês?');
  assert.ok(conversationTitle('x'.repeat(200)).length <= 61);
});

test('migração: RLS por usuário, sem anon, retenção e soft-delete', () => {
  const sql = fs.readFileSync(new URL('../supabase/migrations/20261227_copilot_context.sql', import.meta.url), 'utf8');
  assert.match(sql, /enable row level security/);
  assert.match(sql, /auth\.uid\(\) = user_id/);
  assert.match(sql, /revoke all .* from anon/);
  assert.match(sql, /deleted_at/);
  assert.match(sql, /180 days/);
});

test('handler: efêmero não grava, Luna recebe janela limitada', () => {
  const src = fs.readFileSync(new URL('../api/_lib/handlers/ai-assistant.js', import.meta.url), 'utf8');
  assert.match(src, /contextMode !== 'ephemeral'/);
  assert.match(src, /buildModelContext/);
  assert.match(src, /loadConversationWindow/);
  assert.doesNotMatch(src, /history\.slice\(-8\)/);
  const front = fs.readFileSync(new URL('../assets/js/fiflow-ai-chat.js', import.meta.url), 'utf8');
  assert.match(front, /fiflow_copilot_conversation_id/);
  assert.match(front, /loadLatestConversation/);
  assert.match(front, /download_context/);
});

test('restauração: ordem cronológica estável, resposta nunca acima da pergunta', async () => {
  const { sortContextMessages } = await import('../api/_lib/copilot-context.js');
  const t = '2026-12-27T17:30:00.000Z';
  // Batch antigo: pergunta e resposta com o MESMO created_at, vindas
  // invertidas do banco (desc + reverse) — regressão do reload.
  const inverted = [
    { role: 'assistant', content: 'resposta 1', created_at: t },
    { role: 'user', content: 'pergunta 1', created_at: t },
    { role: 'assistant', content: 'resposta 2', created_at: '2026-12-27T17:31:00.000Z' },
    { role: 'user', content: 'pergunta 2', created_at: '2026-12-27T17:31:00.000Z' }
  ];
  assert.deepEqual(sortContextMessages(inverted).map((m) => m.content),
    ['pergunta 1', 'resposta 1', 'pergunta 2', 'resposta 2']);
  // Idempotente e não muta a entrada.
  assert.deepEqual(sortContextMessages(sortContextMessages(inverted)).map((m) => m.content),
    ['pergunta 1', 'resposta 1', 'pergunta 2', 'resposta 2']);
  assert.equal(inverted[0].content, 'resposta 1');
  const ctx = fs.readFileSync(new URL('../api/_lib/copilot-context.js', import.meta.url), 'utf8');
  assert.match(ctx, /order=created_at\.desc,role\.asc/); // desempate no banco
  assert.match(ctx, /baseMs \+ 1/); // resposta 1ms depois da pergunta
  assert.doesNotMatch(ctx, /\.reverse\(\)/); // sem reverse instável
});

test('restauração: saudação volta no topo e atualiza com os dados', () => {
  const front = fs.readFileSync(new URL('../assets/js/fiflow-ai-chat.js', import.meta.url), 'utf8');
  assert.match(front, /messages = \[buildWelcomeMessage\(\), \.\.\.sortRestoredMessages\(conv\.messages\)/);
  assert.match(front, /else if \(messages\[0\]\?\.isWelcome\) \{/); // refresh mesmo restaurada
  assert.match(front, /filter\(\(m\) => !m\.isWelcome\)/); // saudação fora do histórico do modelo
});
