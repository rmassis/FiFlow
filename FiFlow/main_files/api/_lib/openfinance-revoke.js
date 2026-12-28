// api/_lib/openfinance-revoke.js
// Missão Malvo (28/12/2026) — revogação de consentimentos excedentes.
// Equivalente, na nossa stack (Vercel + Supabase), à Edge Function
// `open-finance-revoke` da missão original: quando o plano do usuário
// cai (downgrade, cancelamento, inadimplência que derruba o plano), os
// consentimentos Open Finance ALÉM do novo limite são revogados no
// provedor (DELETE do item) e marcados 'revoked' — um consentimento
// ativo custa R$ 4,00/mês na Malvo, então excedente não pode ficar
// vivo "esquecido".
//
// Regras:
// - Mantém as conexões MAIS ANTIGAS (created_at asc) até o limite.
// - Usuário com grant ilimitado (admin) NUNCA é revogado por aqui.
// - Falha ao revogar no provedor NÃO marca revoked local: registra o
//   erro e segue para a próxima (a linha continua ativa para nova
//   tentativa no próximo evento de billing).
// - bank_connections (legado) é marcado em conjunto: is_active=false,
//   connection_status='revoked', disconnected_at=agora.

import { supabaseRequest } from './supabase.js';
import { deleteMalvoItem } from './malvo.js';
import { deleteItem as deletePluggyItem } from './pluggy.js';

/** Seleção pura do excedente: as mais antigas ficam, o resto revoga. */
export function selectExcessConnections(connections, limit) {
  const sorted = [...(connections || [])].sort(
    (a, b) => String(a.created_at || '').localeCompare(String(b.created_at || ''))
  );
  if (limit === null || limit === undefined) return { keep: sorted, excess: [] };
  const keepCount = Math.max(0, Number(limit) || 0);
  return { keep: sorted.slice(0, keepCount), excess: sorted.slice(keepCount) };
}

export function createOpenFinanceRevoke(deps = {}) {
  const requestFn = deps.requestFn || supabaseRequest;
  const deleteByProvider = deps.deleteByProvider || {
    malvo: deleteMalvoItem,
    pluggy: deletePluggyItem
  };

  async function listActiveConnections(userId) {
    const res = await requestFn(
      `/open_finance_connections?user_id=eq.${encodeURIComponent(userId)}&status=eq.active&select=*&order=created_at.asc`
    ).catch(() => null);
    if (!res?.ok) return null;
    const rows = await res.json().catch(() => []);
    return Array.isArray(rows) ? rows : [];
  }

  async function markRevoked(conn, nowIso) {
    const patch = await requestFn(`/open_finance_connections?id=eq.${encodeURIComponent(conn.id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'revoked', updated_at: nowIso })
    }).catch(() => null);
    // Legado: bank_connections pelo item_id do provedor.
    await requestFn(
      `/bank_connections?user_id=eq.${encodeURIComponent(conn.user_id)}&item_id=eq.${encodeURIComponent(conn.provider_connection_id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          is_active: false,
          connection_status: 'revoked',
          disconnected_at: nowIso,
          updated_at: nowIso
        })
      }
    ).catch(() => null);
    return Boolean(patch?.ok);
  }

  /**
   * Revoga o excedente do usuário para o novo limite do plano.
   * Retorna { skipped, kept, revoked[], errors[] } — nunca lança.
   */
  async function revokeExcessForUser({ userId, newLimit, isUnlimited = false, reason = 'plan_change' }) {
    if (!userId) return { skipped: true, reason: 'no_user', kept: 0, revoked: [], errors: [] };
    if (isUnlimited) return { skipped: true, reason: 'admin_unlimited', kept: null, revoked: [], errors: [] };
    const active = await listActiveConnections(userId);
    if (!Array.isArray(active)) return { skipped: true, reason: 'control_unavailable', kept: 0, revoked: [], errors: [] };
    const { keep, excess } = selectExcessConnections(active, newLimit);
    if (excess.length === 0) return { skipped: false, kept: keep.length, revoked: [], errors: [] };
    const nowIso = new Date().toISOString();
    const revoked = [];
    const errors = [];
    for (const conn of excess) {
      const deleter = deleteByProvider[conn.provider] || deleteByProvider.malvo;
      try {
        await deleter(conn.provider_connection_id);
      } catch (e) {
        errors.push({ connectionId: conn.id, provider: conn.provider, error: String(e?.message || e).slice(0, 200) });
        continue; // não marca revoked se o provedor não confirmou
      }
      const marked = await markRevoked(conn, nowIso);
      if (marked) revoked.push({ connectionId: conn.id, provider: conn.provider, institution: conn.institution_name || null, reason });
      else errors.push({ connectionId: conn.id, provider: conn.provider, error: 'mark_revoked_failed' });
    }
    return { skipped: false, kept: keep.length, revoked, errors };
  }

  return { revokeExcessForUser, listActiveConnections };
}

export const defaultOpenFinanceRevoke = createOpenFinanceRevoke();
export const revokeExcessForUser = defaultOpenFinanceRevoke.revokeExcessForUser;
