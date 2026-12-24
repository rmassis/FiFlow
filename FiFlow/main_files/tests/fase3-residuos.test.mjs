import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const S = require('../assets/js/fiflow-selectors.js');
const SP = require('../assets/js/fiflow-spaces.js');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const REF = new Date('2026-12-24T15:00:00Z');

function store() {
  return {
    accounts: [{ id: 'acc1', name: 'Conta', bank: 'Banco', type: 'checking' }],
    transactions: [],
    contasPagar: [
      // Projeção antiga da Fase 1: mensal, aberta, base em novembro.
      { id: 'amazon', descricao: 'AMAZONMKTPLC*LOIBRASIL', valor: 56.45, vencimento: '2026-11-02', recorrencia: 'mensal', categoriaId: 'Compras Online', contaId: '', status: 'aberta' },
      // Recorrência real vencida continua atrasada em todas as telas.
      { id: 'escola', descricao: 'Escola — mensalidade', valor: 500, vencimento: '2026-11-10', recorrencia: 'mensal', categoriaId: 'Escola / Mensalidade', contaId: 'acc1', status: 'aberta' },
      // Conta única vencida continua atrasada.
      { id: 'boleto', descricao: 'Boleto avulso', valor: 80, vencimento: '2026-12-01', recorrencia: 'unica', categoriaId: 'Outros', contaId: 'acc1', status: 'aberta' }
    ],
    orcamentos: []
  };
}

test('fonte única: projeção antiga não é atrasada no Hoje, Casa, Radar/bills', () => {
  const st = store();
  const model = S.buildNormalizedModel(st, REF);
  const canonicas = S.selectContasPagarCanonicas(model, REF);
  assert.deepEqual(canonicas.map((b) => b.id).sort(), ['boleto', 'escola']);
  assert.ok(canonicas.every((b) => b.status === 'atrasada'));

  const actions = SP.buildHojeActions(model, st, { period: '2026-12' });
  const overdueAction = actions.find((a) => a.kind === 'contas-atrasadas');
  assert.equal(overdueAction.title, '2 contas atrasadas');
  assert.equal(overdueAction.total, 580);

  const resumo = SP.summarizeSpaces(model, st, { period: '2026-12' });
  assert.equal(resumo.casa.contasPagarAtrasadasCount, 2);
  assert.equal(resumo.casa.contasPagarAtrasadasTotal, 580);

  const kpis = S.selectContasPagarKPIs(model, '2026-12', REF);
  assert.equal(kpis.overdueCount, 2);
  assert.equal(kpis.atrasadas, 580);

  const occ = S.getContasPagarOcorrencias(model, { monthsAhead: 2 }, REF);
  assert.ok(!occ.some((o) => o.contaPagarId === 'amazon'),
    'projeção antiga não pode voltar em nenhuma ocorrência');

  // Radar não varre mais a fonte bruta quando a canônica existe.
  const insights = read('assets/js/fiflow-insights.js');
  assert.match(insights, /selectContasPagarCanonicas/);
  assert.match(insights, /canonicalBills \? \[\]/);
});

test('links internos apontam para páginas existentes e legados redirecionam', () => {
  const known = new Set([
    '404.html', 'bills.html', 'budgets.html', 'categories.html', 'checkout.html',
    'empresa.html', 'espaco.html', 'home.html', 'index.html', 'integrations.html', 'my-wallet.html',
    'notifications.html', 'oauth-complete.html', 'privacidade.html',
    'privacy-policy.html', 'settings.html', 'signin.html', 'signup.html',
    'sobre.html', 'termos.html', 'transaction.html'
  ]);
  const files = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === 'public' || e.name === 'tests') continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(html|js|mjs)$/.test(e.name)) files.push(p);
    }
  };
  walk(root);
  const bad = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const m of text.matchAll(/href=["']\/?([a-z0-9-]+\.html)(?:\?[^"']*)?["']/gi)) {
      if (!known.has(m[1].toLowerCase())) bad.push(`${path.relative(root, file)} -> ${m[1]}`);
    }
    assert.doesNotMatch(text, /(?<!my-)wallet\.html|payables\.html|open-finance\.html|transactions\.html|categorias\.html/,
      `${path.relative(root, file)} contém link legado quebrado`);
  }
  assert.deepEqual(bad, []);

  const vercel = JSON.parse(read('vercel.json'));
  const redirects = Object.fromEntries((vercel.redirects || []).map((r) => [r.source, r.destination]));
  assert.equal(redirects['/wallet.html'], '/my-wallet.html');
  assert.equal(redirects['/payables.html'], '/bills.html');
  assert.equal(redirects['/open-finance.html'], '/integrations.html');
  assert.equal(redirects['/transactions.html'], '/transaction.html');
  assert.equal(redirects['/categorias.html'], '/categories.html');
});

test('barra inferior: só a página atual fica ativa', () => {
  const main = read('assets/js/main.js');
  assert.match(main, /searchParams\.get\("espaco"\)/);
  assert.match(main, /linkSpace\.toLowerCase\(\) === currentSpace/);
  assert.match(main, /aria-current/);
  const sidebar = read('partials/sidebar.html');
  // barra mobile original restaurada; Empresa vive no menu completo
  assert.match(sidebar, /href="index\.html" data-nav-page="index\.html"/);
  assert.match(sidebar, /href="transaction\.html" data-nav-page="transaction\.html"/);
  assert.doesNotMatch(sidebar, /espaco\.html/);
});
