// tests/load/scale-load.mjs
// Teste de carga SINTÉTICO do FiFlow — NUNCA rodar contra produção.
//
// Uso:
//   node tests/load/scale-load.mjs --dry-run          (padrão: só gera a fixture e mede em memória)
//   FIFLOW_LOAD_BASE_URL=http://localhost:8787 node tests/load/scale-load.mjs --http
//
// O modo --http exige FIFLOW_LOAD_TOKEN (JWT de um usuário FIXTURE local) e
// só aceita host local (localhost/127.0.0.1). Qualquer URL contendo
// fiflow.com.br ou supabase.co é recusada explicitamente.
// Volume padrão: 10.000 transações de 1 usuário fixture (env TXS=50000 p/ mais).
const TXS = Number(process.env.TXS || 10000);
const base = process.env.FIFLOW_LOAD_BASE_URL || '';
if (/fiflow\.com\.br|supabase\.co/i.test(base)) {
  console.error('RECUSADO: teste de carga proibido contra produção.');
  process.exit(2);
}
export function buildFixtureStore(txs = TXS) {
  const transactions = [];
  for (let i = 0; i < txs; i++) {
    const day = String((i % 28) + 1).padStart(2, '0');
    const month = String((i % 12) + 1).padStart(2, '0');
    transactions.push({
      id: `load-fixture-${i}`,
      accountId: 'load-fixture-account',
      date: `2026-${month}-${day}`,
      description: `LOAD FIXTURE ${i % 97}`,
      amount: -((i % 500) + 1),
      cat: 'Outros'
    });
  }
  return {
    accounts: [{ id: 'load-fixture-account', name: 'Conta Fixture Carga', type: 'checking', balance: 0 }],
    transactions
  };
}
function pct(sorted, p) { return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)]; }
async function measureContract(store) {
  // Mede o contrato incremental (lib real do servidor) sobre a fixture:
  // payload completo x resumo leve x primeira página de transações.
  try {
    const { applyStoreReadContract, parseStoreReadQuery } = await import('../../api/_lib/store-read-contract.js');
    const fullKb = Math.round(JSON.stringify(store).length / 1024);
    const summaryKb = Math.round(JSON.stringify(applyStoreReadContract(store, parseStoreReadQuery({ view: 'summary' }))).length / 1024);
    const pageKb = Math.round(JSON.stringify(applyStoreReadContract(store, { view: 'full', txLimit: 500, txOffset: 0 })).length / 1024);
    return { fullKb, summaryKb, pageKb };
  } catch {
    return null;
  }
}

async function main() {
  const t0 = Date.now();
  const store = buildFixtureStore();
  const payloadKb = Math.round(JSON.stringify(store).length / 1024);
  // Caminho quente em memória: serializar + varrer (espelha o custo de CPU
  // do GET /api/store e dos seletores sobre 10k lançamentos).
  const times = [];
  for (let r = 0; r < 20; r++) {
    const s = Date.now();
    const parsed = JSON.parse(JSON.stringify(store));
    let total = 0; for (const t of parsed.transactions) total += t.amount;
    if (!Number.isFinite(total)) throw new Error('fixture inválida');
    times.push(Date.now() - s);
  }
  times.sort((a, b) => a - b);
  console.log(JSON.stringify({ mode: 'dry-run', txs: store.transactions.length, payloadKb, buildMs: Date.now() - t0, roundtripP50Ms: pct(times, .5), roundtripP95Ms: pct(times, .95) }, null, 2));
  const contract = await measureContract(store);
  if (contract) console.log(JSON.stringify({ mode: 'contract', ...contract }, null, 2));
  // Cenário maior (opt-in): USERS usuários x TXS transações, só parse+scan
  // agregado em memória — mede o custo do caminho quente em lote sem rede.
  const users = Number(process.env.USERS || 0);
  if (users > 0) {
    const started = Date.now();
    let scanned = 0;
    for (let u = 0; u < users; u++) {
      const parsed = JSON.parse(JSON.stringify(store));
      for (const t of parsed.transactions) scanned += t.amount ? 1 : 0;
    }
    console.log(JSON.stringify({ mode: 'multi-user', users, txsPerUser: store.transactions.length, scanned, totalMs: Date.now() - started, msPerUser: Math.round(((Date.now() - started) / users) * 10) / 10 }, null, 2));
  }
  if (process.argv.includes('--http')) {
    if (!/^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(base)) {
      console.error('RECUSADO: --http só aceita host local.'); process.exit(2);
    }
    if (!process.env.FIFLOW_LOAD_TOKEN) { console.error('FIFLOW_LOAD_TOKEN ausente (usuário fixture local).'); process.exit(2); }
    const lat = [];
    for (let i = 0; i < 30; i++) {
      const s = Date.now();
      const res = await fetch(`${base}/api/store`, { headers: { Authorization: `Bearer ${process.env.FIFLOW_LOAD_TOKEN}` } });
      if (!res.ok) { console.error('GET /api/store falhou:', res.status); process.exit(1); }
      await res.arrayBuffer(); lat.push(Date.now() - s);
    }
    lat.sort((a, b) => a - b);
    console.log(JSON.stringify({ mode: 'http-local', requests: lat.length, p50Ms: pct(lat, .5), p95Ms: pct(lat, .95) }, null, 2));
  }
}
if (import.meta.url === `file://${process.argv[1]}`) main();
