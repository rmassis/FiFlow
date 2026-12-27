// api/_lib/copilot-context.js
// Contexto das conversas do Copiloto — modelo híbrido (27/12/2026):
//
//  1. Conversa (thread) persistida no Supabase, uma por chat, com as
//     mensagens recentes e um resumo rolante determinístico (sem chamar
//     IA para resumir: custo zero de API, sem alucinação no resumo).
//  2. Memória durável só do que o usuário pediu explicitamente
//     ("lembre que..."), que já vive em store.copilotPreferences com
//     prévia/confirmação/desfazer — não é duplicada aqui.
//  3. Ao modelo vai só uma janela limitada: resumo da conversa +
//     preferências explícitas + últimas mensagens truncadas. Nunca o
//     histórico inteiro (custo de tokens cresce quadrático e mistura
//     assuntos; conversa nova não carrega o chat anterior).
//  4. Modo efêmero: cliente pode pedir contextMode='ephemeral' e nada
//     é gravado; vale só a janela da aba.
//
// Privacidade: texto é sanitizado antes de gravar e antes de ir ao
// modelo (CPF, cartão, senha/token/chave viram [removido]). Retenção
// de 180 dias por conversa, teto de conversas/mensagens por usuário,
// apagar é soft-delete com desfazer por 30 dias. Tabelas com RLS por
// usuário (ver supabase/migrations/20261227_copilot_context.sql);
// o backend também filtra user_id em toda consulta (defesa em
// profundidade, já que a chave de serviço ignora RLS).

import { supabaseRequest } from './supabase.js';

export const CONTEXT_LIMITS = {
  maxConversationsPerUser: 30,
  maxMessagesPerConversation: 200,
  maxMessageChars: 4000,
  summaryMaxChars: 1200,
  retentionDays: 180,
  undoDeleteDays: 30,
  // Janela enviada ao modelo: resumo + últimas mensagens truncadas.
  modelWindowMessages: 6,
  modelMessageChars: 600,
  modelPreferences: 10
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isConversationId = (v) => UUID_RE.test(String(v || '').trim());

// Remove segredos e identificadores sensíveis antes de gravar/enviar.
// Financeiro do próprio usuário (valores, categorias) pode ficar: é o
// contexto útil e já é dele. Senha/cartão/CPF/chave, nunca.
export function sanitizeContextText(raw, maxChars = CONTEXT_LIMITS.maxMessageChars) {
  let text = String(raw || '');
  text = text
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[CPF removido]')
    .replace(/\b(?:\d[ -]?){13,19}\b/g, '[cartão removido]')
    .replace(/\b(senha|password|token|chave|api[_ -]?key|secret|cvv)\b\s*(?:é|eh|:|=)?\s*\S+/gi, '$1 [removido]')
    .replace(/\b(?:sk|sb_secret|sb_publishable|eyJ)[A-Za-z0-9_\-.]{8,}\b/g, '[chave removida]')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length > maxChars) text = `${text.slice(0, maxChars - 1).trim()}…`;
  return text;
}

// Ordem cronológica estável da conversa restaurada/modelo. Pergunta e
// resposta gravadas no mesmo instante (batch antigo: created_at igual)
// nunca invertem: no empate, user vem antes de assistant. Se um dia
// houver seq monotônico, ele manda.
export function sortContextMessages(messages = []) {
  return (Array.isArray(messages) ? messages : [])
    .map((m, index) => ({ m, index }))
    .sort((a, b) => {
      const seqA = Number(a.m?.seq), seqB = Number(b.m?.seq);
      if (Number.isFinite(seqA) && Number.isFinite(seqB) && seqA !== seqB) return seqA - seqB;
      const timeA = Date.parse(a.m?.created_at || a.m?.ts || '') || Number(a.m?.ts) || 0;
      const timeB = Date.parse(b.m?.created_at || b.m?.ts || '') || Number(b.m?.ts) || 0;
      if (timeA !== timeB) return timeA - timeB;
      const roleA = a.m?.role === 'assistant' ? 1 : 0;
      const roleB = b.m?.role === 'assistant' ? 1 : 0;
      if (roleA !== roleB) return roleA - roleB;
      return a.index - b.index;
    })
    .map(({ m }) => m);
}

const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

// Título curto a partir da primeira mensagem do usuário (sem IA).
export function conversationTitle(firstUserText) {
  const clean = sanitizeContextText(firstUserText, 80);
  return clean.length > 60 ? `${clean.slice(0, 57).trim()}…` : (clean || 'Conversa com o Copiloto');
}

// Resumo rolante determinístico: guarda os pedidos do usuário e as
// conclusões curtas do Copiloto, descartando o meio quando estoura o
// teto. Não inventa fato novo: é extrato do que foi dito.
export function rollSummary(previousSummary, userText, assistantText) {
  const parts = [];
  const prev = String(previousSummary || '').trim();
  if (prev) parts.push(prev);
  const u = sanitizeContextText(userText, 240);
  const a = sanitizeContextText(assistantText, 240);
  if (u) parts.push(`Você pediu: ${u}`);
  if (a) parts.push(`Copiloto: ${a}`);
  let summary = parts.join(' | ');
  const max = CONTEXT_LIMITS.summaryMaxChars;
  if (summary.length > max) {
    // Mantém o começo (assunto da conversa) e o fim (estado atual).
    const head = summary.slice(0, 300);
    const tail = summary.slice(-(max - 320));
    summary = `${head} … ${tail}`;
  }
  return summary;
}

// Janela limitada para o modelo: nunca o histórico inteiro.
export function buildModelContext({ summary = '', preferences = [], messages = [] } = {}) {
  const prefs = (Array.isArray(preferences) ? preferences : [])
    .slice(0, CONTEXT_LIMITS.modelPreferences)
    .map((p) => sanitizeContextText(p?.text || p, 240))
    .filter(Boolean);
  const window = (Array.isArray(messages) ? messages : [])
    .slice(-CONTEXT_LIMITS.modelWindowMessages)
    .map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: sanitizeContextText(m.content ?? m.text ?? '', CONTEXT_LIMITS.modelMessageChars)
    }))
    .filter((m) => m.content);
  const systemNote = [
    summary ? `Resumo desta conversa até aqui (extrato, não recalcule números a partir dele): ${sanitizeContextText(summary, CONTEXT_LIMITS.summaryMaxChars)}` : '',
    prefs.length ? `Preferências que o usuário pediu para lembrar: ${prefs.join('; ')}.` : ''
  ].filter(Boolean).join('\n');
  return { systemNote, history: window };
}

// Comandos de controle do contexto (determinísticos, sem IA).
export function parseContextIntent(message) {
  const raw = String(message || '').trim();
  const text = fold(raw);
  if (!text) return null;
  if (raw === 'APAGAR TODAS AS CONVERSAS') return { tool: 'context_delete_all_confirm' };
  if (raw === 'APAGAR ESTA CONVERSA') return { tool: 'context_delete_current_confirm' };
  if (/^(desfazer|desfaca|restore|restaurar).*(apagar|excluir|conversas?)/.test(text)
    || /^(desfazer|desfaca) (o )?apagamento/.test(text)) return { tool: 'context_undo_delete' };
  if (/apague|exclua|apagar|excluir/.test(text) && /todas as (minhas )?conversas|historico de conversas|contexto das conversas/.test(text)) {
    return { tool: 'context_delete_all_preview' };
  }
  if (/apague|exclua|apagar|excluir/.test(text) && /(esta|essa) conversa/.test(text)) {
    return { tool: 'context_delete_current_preview' };
  }
  if (/minhas conversas|conversas guardadas|historico de conversas|o que voce guarda (de|das) conversas|contexto guardado/.test(text)) {
    return { tool: 'context_list' };
  }
  if (/exporte|exportar|baixar|download/.test(text) && /contexto|conversas|memoria/.test(text)) {
    return { tool: 'context_export' };
  }
  if (/nao guarde (esta|essa) conversa|conversa efemera|modo efemero|sem guardar (esta )?conversa/.test(text)) {
    return { tool: 'context_ephemeral_on' };
  }
  if (/volte a guardar|guardar (as )?conversas de novo|modo normal de conversa/.test(text)) {
    return { tool: 'context_ephemeral_off' };
  }
  return null;
}

async function sb(path, options = {}) {
  const res = await supabaseRequest(path, options);
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw Object.assign(new Error(`Contexto do Copiloto indisponível (${res.status})`), { code: 'CONTEXT_DB', detail: detail.slice(0, 200) });
  }
  if (res.status === 204) return null;
  return res.json().catch(() => null);
}

const nowIso = () => new Date().toISOString();
const daysFromNow = (days) => new Date(Date.now() + days * 86400000).toISOString();

// Cria ou reaproveita a conversa do usuário. ID vindo do cliente só é
// aceito se pertencer ao próprio usuário e não estiver apagado/expirado.
export async function ensureConversation(userId, conversationId, firstUserText) {
  if (isConversationId(conversationId)) {
    const rows = await sb(`/copilot_conversations?id=eq.${conversationId}&user_id=eq.${encodeURIComponent(userId)}&deleted_at=is.null&select=id,title,summary,message_count,expires_at`);
    const row = Array.isArray(rows) ? rows[0] : null;
    if (row && (!row.expires_at || Date.parse(row.expires_at) > Date.now())) return row;
  }
  const created = await sb('/copilot_conversations', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      user_id: userId,
      title: conversationTitle(firstUserText),
      summary: '',
      message_count: 0,
      last_message_at: nowIso(),
      expires_at: daysFromNow(CONTEXT_LIMITS.retentionDays)
    })
  });
  const row = Array.isArray(created) ? created[0] : created;
  if (!row?.id) throw Object.assign(new Error('Não consegui abrir a conversa.'), { code: 'CONTEXT_DB' });
  return row;
}

export async function loadConversationWindow(userId, conversationId) {
  if (!isConversationId(conversationId)) return { summary: '', messages: [] };
  const [convRows, msgRows] = await Promise.all([
    sb(`/copilot_conversations?id=eq.${conversationId}&user_id=eq.${encodeURIComponent(userId)}&deleted_at=is.null&select=id,summary`),
    sb(`/copilot_messages?conversation_id=eq.${conversationId}&user_id=eq.${encodeURIComponent(userId)}&select=role,content,created_at&order=created_at.desc,role.asc&limit=${CONTEXT_LIMITS.modelWindowMessages}`)
  ]);
  const conv = Array.isArray(convRows) ? convRows[0] : null;
  if (!conv) return { summary: '', messages: [] };
  return {
    summary: conv.summary || '',
    messages: sortContextMessages(msgRows)
  };
}

// Grava o par pergunta/resposta sanitizado, atualiza o resumo rolante
// e aplica retenção/tetos. Falha aqui nunca derruba a resposta ao
// usuário: quem chama trata como acessório.
export async function recordExchange(userId, conversation, userText, assistantText) {
  const u = sanitizeContextText(userText);
  const a = sanitizeContextText(assistantText);
  if (!conversation?.id || (!u && !a)) return conversation;
  // created_at explícito e distinto: batch com now() igual fazia a
  // restauração ordenar resposta acima da pergunta.
  const baseMs = Date.now();
  const rows = [];
  if (u) rows.push({ conversation_id: conversation.id, user_id: userId, role: 'user', content: u, created_at: new Date(baseMs).toISOString() });
  if (a) rows.push({ conversation_id: conversation.id, user_id: userId, role: 'assistant', content: a, created_at: new Date(baseMs + 1).toISOString() });
  const summary = rollSummary(conversation.summary, u, a);
  const messageCount = (Number(conversation.message_count) || 0) + rows.length;
  // Sequencial (pergunta, depois resposta), nunca batch simultâneo.
  for (const row of rows) {
    await sb('/copilot_messages', { method: 'POST', body: JSON.stringify([row]) });
  }
  await Promise.all([
    sb(`/copilot_conversations?id=eq.${conversation.id}&user_id=eq.${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        summary,
        message_count: messageCount,
        last_message_at: nowIso(),
        updated_at: nowIso(),
        expires_at: daysFromNow(CONTEXT_LIMITS.retentionDays)
      })
    })
  ]);
  // Limpeza de retenção/tetos só de vez em quando, fora do caminho quente.
  if (messageCount <= rows.length || messageCount % 20 < rows.length) {
    await pruneUserContext(userId, conversation.id, messageCount).catch(() => {});
  }
  return { ...conversation, summary, message_count: messageCount };
}

async function pruneUserContext(userId, conversationId, messageCount) {
  // Expiradas e apagadas há mais de 30 dias somem de vez (cascade).
  await sb(`/copilot_conversations?user_id=eq.${encodeURIComponent(userId)}&expires_at=lt.${encodeURIComponent(nowIso())}`, { method: 'DELETE' }).catch(() => {});
  await sb(`/copilot_conversations?user_id=eq.${encodeURIComponent(userId)}&deleted_at=lt.${encodeURIComponent(daysFromNow(-CONTEXT_LIMITS.undoDeleteDays))}`, { method: 'DELETE' }).catch(() => {});
  if (messageCount > CONTEXT_LIMITS.maxMessagesPerConversation) {
    const excess = messageCount - CONTEXT_LIMITS.maxMessagesPerConversation;
    const old = await sb(`/copilot_messages?conversation_id=eq.${conversationId}&user_id=eq.${encodeURIComponent(userId)}&select=id&order=created_at.asc,role.desc&limit=${excess}`);
    const ids = (Array.isArray(old) ? old : []).map((r) => r.id).filter(isConversationId);
    if (ids.length) {
      await sb(`/copilot_messages?id=in.(${ids.join(',')})&user_id=eq.${encodeURIComponent(userId)}`, { method: 'DELETE' });
    }
  }
  const convs = await sb(`/copilot_conversations?user_id=eq.${encodeURIComponent(userId)}&deleted_at=is.null&select=id&order=last_message_at.desc&offset=${CONTEXT_LIMITS.maxConversationsPerUser}&limit=50`);
  const extra = (Array.isArray(convs) ? convs : []).map((r) => r.id).filter(isConversationId);
  if (extra.length) {
    await sb(`/copilot_conversations?id=in.(${extra.join(',')})&user_id=eq.${encodeURIComponent(userId)}`, { method: 'DELETE' });
  }
}

export async function listConversations(userId, limit = 10) {
  const rows = await sb(`/copilot_conversations?user_id=eq.${encodeURIComponent(userId)}&deleted_at=is.null&select=id,title,message_count,last_message_at,expires_at&order=last_message_at.desc&limit=${Math.min(30, Math.max(1, limit))}`);
  return Array.isArray(rows) ? rows : [];
}

export async function latestConversation(userId) {
  const rows = await listConversations(userId, 1);
  const conv = rows[0] || null;
  if (!conv) return null;
  const msgs = await sb(`/copilot_messages?conversation_id=eq.${conv.id}&user_id=eq.${encodeURIComponent(userId)}&select=role,content,created_at&order=created_at.desc,role.asc&limit=30`);
  return { ...conv, messages: sortContextMessages(msgs) };
}

export async function exportContext(userId, preferences = []) {
  const conversations = await listConversations(userId, CONTEXT_LIMITS.maxConversationsPerUser);
  const out = [];
  for (const conv of conversations) {
    const msgs = await sb(`/copilot_messages?conversation_id=eq.${conv.id}&user_id=eq.${encodeURIComponent(userId)}&select=role,content,created_at&order=created_at.asc,role.desc&limit=${CONTEXT_LIMITS.maxMessagesPerConversation}`);
    out.push({ id: conv.id, title: conv.title, lastMessageAt: conv.last_message_at, messages: sortContextMessages(msgs) });
  }
  return {
    exportedAt: nowIso(),
    retentionDays: CONTEXT_LIMITS.retentionDays,
    preferences: (preferences || []).map((p) => ({ text: p.text, createdAt: p.createdAt || null })),
    conversations: out
  };
}

// Apagar = soft-delete com janela de desfazer. Retorna quantas foram.
export async function softDeleteConversations(userId, conversationId = null) {
  const filter = conversationId && isConversationId(conversationId)
    ? `id=eq.${conversationId}&user_id=eq.${encodeURIComponent(userId)}&deleted_at=is.null`
    : `user_id=eq.${encodeURIComponent(userId)}&deleted_at=is.null`;
  const rows = await sb(`/copilot_conversations?${filter}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ deleted_at: nowIso(), updated_at: nowIso() })
  });
  return Array.isArray(rows) ? rows.length : 0;
}

export async function undoDeleteConversations(userId) {
  const since = daysFromNow(-CONTEXT_LIMITS.undoDeleteDays);
  const rows = await sb(`/copilot_conversations?user_id=eq.${encodeURIComponent(userId)}&deleted_at=gte.${encodeURIComponent(since)}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ deleted_at: null, updated_at: nowIso(), expires_at: daysFromNow(CONTEXT_LIMITS.retentionDays) })
  });
  return Array.isArray(rows) ? rows.length : 0;
}
