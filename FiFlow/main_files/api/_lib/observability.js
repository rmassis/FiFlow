// api/_lib/observability.js
// Observabilidade da Fase C (2026-12-28): logs estruturados JSON por
// requisição + envio opcional de erros ao Sentry.
//
// Regras de privacidade (inegociáveis):
// - NUNCA loga corpo da requisição/resposta, valores, descrições de
//   lançamentos, e-mails, tokens ou qualquer dado financeiro.
// - userId só aparece como HASH SHA-256 truncado (correlação sem identidade).
// - O IP nunca é logado (o rate-limit usa hash em memória, ver rate-limit.js).
//
// Sentry: SOMENTE ativo se a env SENTRY_DSN existir (configurada por quem
// opera, na Vercel). Sem DSN, captureError é no-op total — nenhuma conta é
// criada, nenhuma chamada de rede é feita. Com DSN, usa a API HTTP pública
// do Sentry (store endpoint) sem SDK e sem dependência nova, enviando só
// mensagem de erro higienizada + requestId/rota.

import { createHash, randomUUID } from 'node:crypto';

export function hashUserId(userId) {
  if (!userId) return null;
  return createHash('sha256').update(String(userId)).digest('hex').slice(0, 16);
}

// Extrai o `sub` do JWT do Supabase SEM verificar assinatura — serve apenas
// como dica de correlação para o log/rate-limit (a autenticação de verdade
// continua sendo getAuthenticatedUser). O valor bruto nunca sai daqui:
// retorna só o hash.
export function extractUserHash(req) {
  try {
    const auth = req?.headers?.authorization || req?.headers?.Authorization || '';
    const token = String(auth).replace(/^Bearer\s+/i, '').trim();
    if (!token || token.split('.').length !== 3) return null;
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    return payload?.sub ? hashUserId(payload.sub) : null;
  } catch {
    return null;
  }
}

export function newRequestId() {
  try {
    return randomUUID();
  } catch {
    return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

// Remove padrões sensíveis de mensagens de erro antes de logar/enviar.
export function scrubText(value, maxLen = 300) {
  let s = String(value ?? '');
  s = s.replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]');
  s = s.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [token]');
  s = s.replace(/eyJ[A-Za-z0-9._-]{20,}/g, '[jwt]');
  s = s.replace(/\b\d{11,}\b/g, '[numero]');
  return s.slice(0, maxLen);
}

export function logStructured(entry) {
  const line = {
    ts: new Date().toISOString(),
    level: entry.level || 'info',
    event: entry.event || 'http_request',
    service: 'fiflow-api',
    requestId: entry.requestId || null,
    route: entry.route || null,
    method: entry.method || null,
    status: typeof entry.status === 'number' ? entry.status : null,
    durationMs: typeof entry.durationMs === 'number' ? Math.round(entry.durationMs) : null,
    userHash: entry.userHash || null
  };
  if (entry.error) line.error = scrubText(entry.error);
  // Uma única linha JSON por requisição: a Vercel indexa e permite filtrar
  // por requestId/route/status no painel de Logs.
  console.log(JSON.stringify(line));
  return line;
}

// --- Sentry (opcional, via env) -------------------------------------------

export function parseSentryDsn(dsn) {
  if (!dsn) return null;
  try {
    const u = new URL(String(dsn));
    const projectId = u.pathname.replace(/\//g, '');
    const publicKey = u.username;
    if (!publicKey || !projectId) return null;
    return { host: u.host, protocol: u.protocol, publicKey, projectId };
  } catch {
    return null;
  }
}

export function sentryEnabled(env = process.env) {
  return !!parseSentryDsn(env.SENTRY_DSN);
}

// Envia um erro ao Sentry se (e somente se) SENTRY_DSN estiver configurada.
// Fire-and-forget com timeout curto: nunca bloqueia nem quebra a resposta.
export async function captureError(err, context = {}, env = process.env, fetchFn = globalThis.fetch) {
  const parsed = parseSentryDsn(env.SENTRY_DSN);
  if (!parsed || typeof fetchFn !== 'function') return false;
  try {
    const eventId = newRequestId().replace(/-/g, '');
    const payload = {
      event_id: eventId,
      timestamp: Date.now() / 1000,
      platform: 'node',
      level: 'error',
      message: scrubText(err?.message || err || 'erro desconhecido', 500),
      tags: { route: context.route || 'unknown' },
      extra: { requestId: context.requestId || null, route: context.route || null, status: context.status || null }
    };
    const url = `${parsed.protocol}//${parsed.host}/api/${parsed.projectId}/store/?sentry_key=${encodeURIComponent(parsed.publicKey)}&sentry_version=7`;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 1500) : null;
    if (timer && typeof timer.unref === 'function') timer.unref();
    await fetchFn(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=fiflow-api/1.0, sentry_key=${parsed.publicKey}`
      },
      body: JSON.stringify(payload),
      signal: controller?.signal
    });
    if (timer) clearTimeout(timer);
    return true;
  } catch {
    return false; // observabilidade nunca derruba a API
  }
}

// --- Wrapper de handler ----------------------------------------------------

// Envolve um handler (req,res) das Serverless Functions: gera requestId,
// expõe X-Request-Id, mede duração, captura o status final e emite UMA
// linha JSON estruturada. Se o handler lançar e nada tiver sido enviado,
// responde 500 genérico (sem detalhe interno) e registra o erro.
export function withObservability(route, handlerFn, deps = {}) {
  const log = deps.log || logStructured;
  const capture = deps.captureError || captureError;
  return async function observedHandler(req, res) {
    const startedAt = Date.now();
    const requestId = newRequestId();
    const userHash = extractUserHash(req);
    let status = 200;
    let finished = false;
    let sent = false;

    const finish = (err) => {
      if (finished) return;
      finished = true;
      log({
        level: err || status >= 500 ? 'error' : 'info',
        event: 'http_request',
        requestId,
        route,
        method: req?.method || null,
        status,
        durationMs: Date.now() - startedAt,
        userHash,
        error: err ? (err?.message || String(err)) : undefined
      });
      if (err || status >= 500) {
        // sem await: não atrasa a resposta; captureError já é seguro.
        Promise.resolve(capture(err || new Error(`HTTP ${status} em ${route}`), { requestId, route, status })).catch(() => {});
      }
    };

    try { res.setHeader('X-Request-Id', requestId); } catch { /* res mínimo em testes */ }

    const wrappedRes = new Proxy(res, {
      get(target, prop) {
        if (prop === 'status') {
          return (code) => { status = Number(code) || status; target.status(code); return wrappedRes; };
        }
        if (prop === 'json') {
          return (payload) => { sent = true; const out = target.json(payload); finish(); return out; };
        }
        if (prop === 'end') {
          return (...args) => { sent = true; const out = target.end(...args); finish(); return out; };
        }
        if (prop === 'send') {
          return (...args) => { sent = true; const out = target.send(...args); finish(); return out; };
        }
        const value = target[prop];
        return typeof value === 'function' ? value.bind(target) : value;
      },
      set(target, prop, value) {
        target[prop] = value;
        return true;
      }
    });

    try {
      return await handlerFn(req, wrappedRes);
    } catch (err) {
      finish(err);
      // Se nada foi enviado, devolve 500 genérico com requestId para suporte.
      try {
        if (!sent && typeof res.status === 'function') {
          status = 500;
          res.status(500).json({ error: 'Erro interno. Tente novamente em instantes.', requestId });
        }
      } catch { /* resposta já enviada */ }
      return undefined;
    }
  };
}
