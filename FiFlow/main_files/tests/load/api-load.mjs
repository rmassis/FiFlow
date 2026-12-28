// tests/load/api-load.mjs
// Teste de carga HTTP da Fase C (2026-12-28) — SOMENTE staging/local.
//
// Cenários (contra a API real do ambiente apontado):
//   1) store-summary    GET  /api/store?view=summary
//   2) store-paginado   GET  /api/store?view=transactions&limit=100&offset=<n>
//   3) sync             POST /api/sync   (custa caro: usar VU baixo)
//
// Segurança (mesma postura do scale-load.mjs):
// - Exige FIFLOW_LOAD_BASE_URL e FIFLOW_LOAD_TOKEN (JWT de usuário FIXTURE
//   do ambiente de staging — nunca um usuário real).
// - Recusa hosts de produção (fiflow.com.br, supabase.co) com exit 2,
//   salvo override explícito FIFLOW_LOAD_ALLOW_PROD=1 (não use).
// - Padrões conservadores: 5 usuários virtuais, 30s, sync com 1 VU.
//
// Uso:
//   FIFLOW_LOAD_BASE_URL=https://staging.exemplo.app FIFLOW_LOAD_TOKEN=<jwt-fixture> \
//     node tests/load/api-load.mjs
//   Ajustes: LOAD_VUS=5 LOAD_DURATION_S=30 LOAD_P95_MS=3000
//
// Saída: por cenário, nº de respostas, taxa de erro e p50/p95/máx.
// Exit 1 se p95 passar de LOAD_P95_MS ou erro > 5% em qualquer cenário.

const base = (process.env.FIFLOW_LOAD_BASE_URL || '').replace(/\/$/, '');
const token = process.env.FIFLOW_LOAD_TOKEN || '';

if (!base || !token) {
  console.error('Defina FIFLOW_LOAD_BASE_URL (staging/local) e FIFLOW_LOAD_TOKEN (JWT de usuário fixture).');
  process.exit(2);
}
if (/fiflow\.com\.br|supabase\.co/i.test(base) && process.env.FIFLOW_LOAD_ALLOW_PROD !== '1') {
  console.error('RECUSADO: teste de carga proibido contra produção.');
  process.exit(2);
}

const VUS = Math.max(1, Number(process.env.LOAD_VUS || 5));
const DURATION_MS = Math.max(1000, Number(process.env.LOAD_DURATION_S || 30) * 1000);
const P95_BUDGET = Number(process.env.LOAD_P95_MS || 3000);

const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

const scenarios = [
  { name: 'store-summary', vus: VUS, run: () => fetch(`${base}/api/store?view=summary`, { headers }) },
  {
    name: 'store-paginado', vus: VUS, run: (i) =>
      fetch(`${base}/api/store?view=transactions&limit=100&offset=${(i % 10) * 100}`, { headers })
  },
  { name: 'sync', vus: 1, run: () => fetch(`${base}/api/sync`, { method: 'POST', headers, body: '{}' }) }
];

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
}

async function runScenario(scenario) {
  const latencies = [];
  let errors = 0;
  let count = 0;
  const deadline = Date.now() + DURATION_MS;
  async function worker() {
    let i = 0;
    while (Date.now() < deadline) {
      const t0 = Date.now();
      try {
        const res = await scenario.run(i++);
        await res.arrayBuffer(); // drena o corpo (mede payload de verdade)
        if (!res.ok) errors += 1;
      } catch {
        errors += 1;
      }
      latencies.push(Date.now() - t0);
      count += 1;
    }
  }
  await Promise.all(Array.from({ length: scenario.vus }, worker));
  latencies.sort((a, b) => a - b);
  return {
    name: scenario.name,
    count,
    errors,
    errorRate: count ? errors / count : 0,
    p50: percentile(latencies, 50),
    p95: percentile(latencies, 95),
    max: latencies[latencies.length - 1] || 0
  };
}

let failed = false;
for (const scenario of scenarios) {
  const r = await runScenario(scenario);
  const bad = r.p95 > P95_BUDGET || r.errorRate > 0.05;
  if (bad) failed = true;
  console.log(
    `${bad ? 'FAIL' : 'OK  '} ${r.name}: ${r.count} reqs, erro ${(r.errorRate * 100).toFixed(1)}%, ` +
    `p50 ${r.p50}ms, p95 ${r.p95}ms (teto ${P95_BUDGET}ms), máx ${r.max}ms`
  );
}
process.exit(failed ? 1 : 0);
