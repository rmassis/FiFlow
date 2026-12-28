// api/_lib/openfinance-control.js
// Missão Malvo (28/12/2026) — camada de controle Open Finance sobre as
// tabelas open_finance_connections / sync_runs (migration
// 20261228_malvo_open_finance_control.sql).
//
// Responsabilidades:
// - Ciclos oficiais de sync: 3x/dia às 07h, 13h e 20h (America/Sao_Paulo),
//   rotulados morning/afternoon/evening. O disparo é da Vercel Cron +
//   fila background_jobs (arquitetura adaptada — sem Edge Functions).
// - sync_slot (0–59): minuto dentro da hora do ciclo em que a conexão
//   entra na fila — distribui a carga em lotes de ~10 min via run_after.
// - Incremental: janela = last_transaction_cursor − 5 dias (segurança
//   para pendentes/estornos); cursor só avança após sucesso completo.
// - Circuit breaker: 401/403 ⇒ expired sem retry; 429/5xx/timeout ⇒
//   retryável (a fila tenta de novo no próximo slot, máx. 2 retries);
//   >= 5 falhas consecutivas ⇒ status 'error' (pausada).
// - sync_runs: 1 linha por execução de sync de UMA conexão (auditoria e
//   monitoramento de custo — ver docs/malvo-monitoramento-mensal.sql).
//
// Funções puras testáveis + operações de banco com requestFn injetável
// (mesmo contrato do supabaseRequest). Toda operação de banco é
// best-effort: se a migration ainda não estiver aplicada, devolve null e
// o sync segue pelo caminho legado — nunca quebra a ingestão.

export const SYNC_CYCLES = Object.freeze([
  Object.freeze({ label: 'morning', hourBRT: 7, labelText: '7h' }),
  Object.freeze({ label: 'afternoon', hourBRT: 13, labelText: '13h' }),
  Object.freeze({ label: 'evening', hourBRT: 20, labelText: '20h' })
]);

export const CYCLE_MAX_ATTEMPTS = 3; // 1 tentativa + 2 retries (missão)
export const FAILURE_PAUSE_THRESHOLD = 5;
export const INCREMENTAL_SAFETY_DAYS = 5;

export function getBrtParts(date = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false
    }).formatToParts(date instanceof Date ? date : new Date(date));
    const hour = Number(parts.find((p) => p.type === 'hour')?.value || 0) % 24;
    const minute = Number(parts.find((p) => p.type === 'minute')?.value || 0);
    return { hour, minute };
  } catch {
    const d = date instanceof Date ? date : new Date(date);
    return { hour: d.getUTCHours(), minute: d.getUTCMinutes() };
  }
}

/** Ciclo vigente para um instante (o último ciclo cujo horário já passou hoje em BRT). */
export function cycleForInstant(date = new Date()) {
  const { hour } = getBrtParts(date);
  let current = SYNC_CYCLES[SYNC_CYCLES.length - 1];
  for (const c of SYNC_CYCLES) if (hour >= c.hourBRT) current = c;
  return current;
}

export function isCycleLabel(value) {
  return SYNC_CYCLES.some((c) => c.label === value);
}

/** Próximo ciclo a partir de um instante (para "Próxima atualização automática: 20h"). */
export function nextCycle(date = new Date()) {
  const { hour, minute } = getBrtParts(date);
  for (const c of SYNC_CYCLES) {
    if (hour < c.hourBRT || (hour === c.hourBRT && minute === 0)) return c;
  }
  return SYNC_CYCLES[0];
}

/** Slot determinístico 0–59 a partir de uma semente estável (item/usuário). */
export function assignSyncSlot(seed) {
  const s = String(seed || '');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h * 31) + s.charCodeAt(i)) >>> 0;
  return h % 60;
}

/**
 * Instante (ISO) em que a conexão entra na fila no ciclo: hora do ciclo
 * (BRT) + sync_slot minutos. BRT = UTC−3 (sem horário de verão desde 2019).
 */
export function cycleRunAfterIso(cycleLabel, syncSlot, now = new Date()) {
  const cycle = SYNC_CYCLES.find((c) => c.label === cycleLabel) || SYNC_CYCLES[0];
  const slot = Math.min(59, Math.max(0, Number(syncSlot) || 0));
  const brtNow = new Date(now.getTime() - 3 * 3600 * 1000);
  const y = brtNow.getUTCFullYear(), m = brtNow.getUTCMonth(), d = brtNow.getUTCDate();
  // Se o horário do ciclo+slot de hoje já passou há mais de 1h, agenda
  // mesmo assim para agora (o worker pega na próxima passada de 10 min).
  const runAtUtcMs = Date.UTC(y, m, d, cycle.hourBRT + 3, slot, 0);
  return new Date(Math.max(runAtUtcMs, now.getTime() - 60 * 1000)).toISOString();
}

/** Janela incremental: cursor − 5 dias. Sem cursor ⇒ null (carga completa). */
export function incrementalFromDate(cursorIso, now = new Date()) {
  if (!cursorIso) return null;
  const cursorMs = Date.parse(cursorIso);
  if (!Number.isFinite(cursorMs)) return null;
  return new Date(cursorMs - INCREMENTAL_SAFETY_DAYS * 86400 * 1000).toISOString().slice(0, 10);
}

/** Classificação de erro do provedor para o circuit breaker. */
export function classifyProviderError(error) {
  const status = Number(error?.status || error?.statusCode || 0) || 0;
  const msg = String(error?.message || error || '');
  if (status === 401 || status === 403) return { kind: 'expired', status, retryable: false };
  if (status === 429 || status >= 500 || status === 408) return { kind: 'retryable', status, retryable: true };
  if (/timeout|timed out|ETIMEDOUT|ECONNRESET|fetch failed|network/i.test(msg)) {
    return { kind: 'retryable', status, retryable: true };
  }
  if (status === 404) return { kind: 'fatal', status, retryable: false };
  return { kind: 'fatal', status, retryable: false };
}

/**
 * Próximo estado da conexão após uma falha, dado o estado atual.
 * expired ⇒ status 'expired' (Reconectar), sem contar para pausa.
 * retryable/fatal ⇒ +1 falha; >= 5 ⇒ 'error' (pausada).
 */
export function nextFailureState(current = {}, classification = {}) {
  const failures = Math.max(0, Number(current.consecutive_failures) || 0);
  if (classification.kind === 'expired') {
    return { status: 'expired', consecutive_failures: failures, paused: false, expired: true };
  }
  const next = failures + 1;
  if (next >= FAILURE_PAUSE_THRESHOLD) {
    return { status: 'error', consecutive_failures: next, paused: true, expired: false };
  }
  return { status: current.status === 'error' ? 'error' : 'active', consecutive_failures: next, paused: false, expired: false };
}

export function successState() {
  return { status: 'active', consecutive_failures: 0, paused: false, expired: false };
}

// ---------------------------------------------------------------------------
// Operações de banco (best-effort, requestFn injetável)
// ---------------------------------------------------------------------------

async function readJson(res) {
  try { return await res.json(); } catch { return null; }
}

export function createOpenFinanceControl(requestFn) {
  if (typeof requestFn !== 'function') throw new Error('requestFn required');

  async function getConnection({ userId, provider = 'malvo', providerConnectionId }) {
    const q = `/open_finance_connections?user_id=eq.${encodeURIComponent(userId)}&provider=eq.${encodeURIComponent(provider)}&provider_connection_id=eq.${encodeURIComponent(providerConnectionId)}&select=*&limit=1`;
    const res = await requestFn(q).catch(() => null);
    if (!res?.ok) return null;
    const rows = await readJson(res);
    return Array.isArray(rows) ? rows[0] || null : null;
  }

  async function ensureConnection({ userId, provider = 'malvo', providerConnectionId, institutionName = null, bankConnectionId = null }) {
    const existing = await getConnection({ userId, provider, providerConnectionId });
    if (existing) return existing;
    const row = {
      user_id: String(userId),
      provider,
      provider_connection_id: String(providerConnectionId),
      institution_name: institutionName,
      status: 'active',
      sync_slot: assignSyncSlot(`${providerConnectionId}:${userId}`),
      bank_connection_id: bankConnectionId
    };
    const res = await requestFn('/open_finance_connections', {
      method: 'POST',
      headers: { Prefer: 'return=representation,resolution=ignore-duplicates' },
      body: JSON.stringify(row)
    }).catch(() => null);
    if (!res?.ok) return null;
    const rows = await readJson(res);
    return (Array.isArray(rows) ? rows[0] : null) || await getConnection({ userId, provider, providerConnectionId });
  }

  async function patchConnection(id, patch) {
    if (!id) return false;
    const res = await requestFn(`/open_finance_connections?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() })
    }).catch(() => null);
    return Boolean(res?.ok);
  }

  async function startSyncRun({ connectionId = null, userId, cycleLabel }) {
    const res = await requestFn('/sync_runs', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        connection_id: connectionId,
        user_id: String(userId),
        cycle_label: isCycleLabel(cycleLabel) ? cycleLabel : cycleForInstant().label,
        status: 'running',
        started_at: new Date().toISOString()
      })
    }).catch(() => null);
    if (!res?.ok) return null;
    const rows = await readJson(res);
    return Array.isArray(rows) ? rows[0]?.id || null : null;
  }

  async function finishSyncRun(runId, { status, itemsFetched = 0, itemsInserted = 0, itemsUpdated = 0, apiCallsCount = 0, errorMessage = null } = {}) {
    if (!runId) return false;
    const res = await requestFn(`/sync_runs?id=eq.${encodeURIComponent(runId)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        status,
        finished_at: new Date().toISOString(),
        items_fetched: Math.max(0, Number(itemsFetched) || 0),
        items_inserted: Math.max(0, Number(itemsInserted) || 0),
        items_updated: Math.max(0, Number(itemsUpdated) || 0),
        api_calls_count: Math.max(0, Number(apiCallsCount) || 0),
        error_message: errorMessage ? String(errorMessage).slice(0, 500) : null
      })
    }).catch(() => null);
    return Boolean(res?.ok);
  }

  async function listActiveConnections() {
    const res = await requestFn('/open_finance_connections?status=eq.active&select=*&order=created_at.asc').catch(() => null);
    if (!res?.ok) return null; // null = tabela indisponível (fallback legado)
    const rows = await readJson(res);
    return Array.isArray(rows) ? rows : [];
  }

  return { getConnection, ensureConnection, patchConnection, startSyncRun, finishSyncRun, listActiveConnections };
}
