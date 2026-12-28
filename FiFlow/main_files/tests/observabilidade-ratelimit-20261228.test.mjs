// tests/observabilidade-ratelimit-20261228.test.mjs
// Fase C (2026-12-28): observabilidade (logs JSON, Sentry no-op sem DSN),
// rate limit (auth/IA/import/sync) e healthcheck.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  hashUserId,
  extractUserHash,
  scrubText,
  parseSentryDsn,
  sentryEnabled,
  captureError,
  withObservability
} from '../api/_lib/observability.js';
import {
  MemoryRateLimitStore,
  checkRateLimit,
  applyRateLimit,
  rateKeyFor,
  resolvePreset,
  RATE_LIMIT_PRESETS
} from '../api/_lib/rate-limit.js';
import healthHandler from '../api/health.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    ended: false,
    setHeader(k, v) { this.headers[String(k).toLowerCase()] = v; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; this.ended = true; return this; },
    end() { this.ended = true; return this; }
  };
}

function fakeJwt(sub) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub })}.assinatura-falsa`;
}

test('hashUserId: determinístico, curto e sem o id bruto', () => {
  const h = hashUserId('usuario-123-exemplo');
  assert.equal(h, hashUserId('usuario-123-exemplo'));
  assert.equal(h.length, 16);
  assert.ok(!h.includes('usuario'));
  assert.equal(hashUserId(''), null);
  assert.equal(hashUserId(null), null);
});

test('extractUserHash: lê sub do JWT e devolve só o hash', () => {
  const req = { headers: { authorization: `Bearer ${fakeJwt('user-abc-999')}` } };
  const h = extractUserHash(req);
  assert.equal(h, hashUserId('user-abc-999'));
  assert.equal(extractUserHash({ headers: {} }), null);
  assert.equal(extractUserHash({ headers: { authorization: 'Bearer lixo' } }), null);
});

test('scrubText: remove e-mail, bearer e JWT de mensagens', () => {
  const out = scrubText('falha para joao@exemplo.com com Bearer abc.def.ghi e eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig');
  assert.ok(!out.includes('joao@exemplo.com'));
  assert.ok(!out.includes('abc.def.ghi'));
  assert.ok(!out.includes('eyJhbGci'));
});

test('Sentry: sem DSN é no-op total (nenhuma chamada de rede)', async () => {
  assert.equal(sentryEnabled({}), false);
  assert.equal(parseSentryDsn(''), null);
  assert.equal(parseSentryDsn('lixo'), null);
  let called = false;
  const sent = await captureError(new Error('boom'), { route: 'store' }, {}, async () => { called = true; });
  assert.equal(sent, false);
  assert.equal(called, false);
});

test('Sentry: com DSN válido monta store endpoint sem vazar segredo no payload', async () => {
  const dsn = 'https://chavepublica@o123.ingest.sentry.io/456789';
  assert.equal(sentryEnabled({ SENTRY_DSN: dsn }), true);
  let seenUrl = '';
  let seenBody = '';
  const sent = await captureError(new Error('falha joao@exemplo.com'), { route: 'ai', requestId: 'r1' }, { SENTRY_DSN: dsn }, async (url, opts) => {
    seenUrl = url; seenBody = opts.body;
    return { ok: true };
  });
  assert.equal(sent, true);
  assert.match(seenUrl, /\/api\/456789\/store\//);
  assert.ok(!seenBody.includes('joao@exemplo.com'));
  assert.ok(seenBody.includes('"route":"ai"') || seenBody.includes('ai'));
});

test('withObservability: emite 1 log JSON com requestId/rota/status/duração e header X-Request-Id', async () => {
  const lines = [];
  const handler = withObservability('store', async (req, res) => res.status(201).json({ ok: true }), {
    log: (e) => lines.push(e),
    captureError: async () => false
  });
  const res = mockRes();
  await handler({ method: 'GET', headers: {}, url: '/api/store' }, res);
  assert.equal(res.statusCode, 201);
  assert.ok(res.headers['x-request-id']);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].route, 'store');
  assert.equal(lines[0].status, 201);
  assert.equal(typeof lines[0].durationMs, 'number');
  assert.equal(lines[0].userHash, null);
});

test('withObservability: handler que lança vira 500 genérico com requestId (sem detalhe interno)', async () => {
  const lines = [];
  const handler = withObservability('ai', async () => { throw new Error('detalhe interno secreto'); }, {
    log: (e) => lines.push(e),
    captureError: async () => false
  });
  const res = mockRes();
  await handler({ method: 'POST', headers: {}, url: '/api/ai' }, res);
  assert.equal(res.statusCode, 500);
  assert.ok(res.body.requestId);
  assert.ok(!JSON.stringify(res.body).includes('secreto'));
  assert.equal(lines[0].level, 'error');
});

test('rate limit: permite até o limite e bloqueia com retryAfter na janela', async () => {
  const store = new MemoryRateLimitStore();
  const now = 1_700_000_000_000;
  for (let i = 0; i < 3; i++) {
    const r = await checkRateLimit({ bucket: 'import', key: 'user:x', limit: 3, windowMs: 60_000, now, store });
    assert.equal(r.allowed, true);
  }
  const blocked = await checkRateLimit({ bucket: 'import', key: 'user:x', limit: 3, windowMs: 60_000, now, store });
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1 && blocked.retryAfterSec <= 60);
  const nextWindow = await checkRateLimit({ bucket: 'import', key: 'user:x', limit: 3, windowMs: 60_000, now: now + 61_000, store });
  assert.equal(nextWindow.allowed, true);
});

test('rate limit: chaves diferentes não se bloqueiam; store com erro é fail-open', async () => {
  const store = new MemoryRateLimitStore();
  const now = Date.now();
  await checkRateLimit({ bucket: 'ai', key: 'user:a', limit: 1, windowMs: 60_000, now, store });
  const other = await checkRateLimit({ bucket: 'ai', key: 'user:b', limit: 1, windowMs: 60_000, now, store });
  assert.equal(other.allowed, true);
  const brokenStore = { hit: async () => { throw new Error('store fora'); } };
  const degraded = await checkRateLimit({ bucket: 'ai', key: 'user:a', limit: 1, windowMs: 60_000, now, store: brokenStore });
  assert.equal(degraded.allowed, true);
  assert.equal(degraded.degraded, true);
});

test('applyRateLimit: 429 com Retry-After e corpo RATE_LIMITED ao exceder', async () => {
  const req = { method: 'POST', headers: { 'x-forwarded-for': '203.0.113.9' }, url: '/api/auth/register' };
  let res = mockRes();
  assert.equal(await applyRateLimit(req, res, { bucket: 'teste-429', limit: 1, windowMs: 60_000 }), true);
  assert.equal(res.headers['x-ratelimit-limit'], '1');
  res = mockRes();
  assert.equal(await applyRateLimit(req, res, { bucket: 'teste-429', limit: 1, windowMs: 60_000 }), false);
  assert.equal(res.statusCode, 429);
  assert.equal(res.body.code, 'RATE_LIMITED');
  assert.ok(Number(res.headers['retry-after']) >= 1);
});

test('presets conservadores: auth 5/h, IA 30/min, import 10/min, sync 6/min', () => {
  assert.equal(RATE_LIMIT_PRESETS['auth-register'].limit, 5);
  assert.equal(RATE_LIMIT_PRESETS['auth-password'].limit, 5);
  assert.equal(RATE_LIMIT_PRESETS.ai.limit, 30);
  assert.equal(RATE_LIMIT_PRESETS.import.limit, 10);
  assert.equal(RATE_LIMIT_PRESETS.sync.limit, 6);
  assert.equal(resolvePreset('ai', { FIFLOW_RL_AI_LIMIT: '7' }).limit, 7);
  assert.equal(resolvePreset('ai', {}).limit, 30);
});

test('rateKeyFor: usa hash (nunca IP/id bruto)', () => {
  const byIp = rateKeyFor({ headers: { 'x-forwarded-for': '198.51.100.7' } }, 'ip');
  assert.ok(byIp.startsWith('ip:'));
  assert.ok(!byIp.includes('198.51.100.7'));
  const byUser = rateKeyFor({ headers: { authorization: `Bearer ${fakeJwt('user-z-1')}` } });
  assert.ok(byUser.startsWith('user:'));
  assert.ok(!byUser.includes('user-z-1'));
});

test('health: 200 {status:ok} sem nenhum dado sensível', async () => {
  const res = mockRes();
  await healthHandler({ method: 'GET', headers: {}, url: '/api/health' }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, 'ok');
  assert.deepEqual(Object.keys(res.body).sort(), ['service', 'status', 'time', 'version']);
});

test('fase C ligada: build injeta analytics, vercel.json conhece health, docs existem', () => {
  const build = read('build-vercel.mjs');
  assert.ok(build.includes('/_vercel/insights/script.js'));
  assert.ok(build.includes('/_vercel/speed-insights/script.js'));
  assert.ok(build.includes("ASSET_VERSION = '3.35'"));
  const vercel = JSON.parse(read('vercel.json'));
  assert.ok(vercel.functions['api/health.js']);
  assert.ok(fs.existsSync(path.join(ROOT, 'docs/runbook-observabilidade.md')));
  assert.ok(fs.existsSync(path.join(ROOT, 'scripts/check-bundle-budget.mjs')));
  assert.ok(fs.existsSync(path.join(ROOT, 'tests/load/api-load.mjs')));
});
