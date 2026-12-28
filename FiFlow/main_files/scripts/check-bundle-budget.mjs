// scripts/check-bundle-budget.mjs
// Budget de bundle da Fase C (2026-12-28): mede o build publicado
// (public/, gerado por build-vercel.mjs) e FALHA (exit 1) se:
//   - gzip total da home do app (index.html + JS/CSS locais referenciados)
//   - gzip só de JS da home do app
//   - gzip do fiflow-data.js (proxy do payload/módulo da store no cliente)
//   - gzip total da landing (home.html + assets locais)
// passarem dos tetos de scripts/bundle-budgets.json (baseline + margem).
//
// Uso: node scripts/check-bundle-budget.mjs [diretorioPublic]
// Padrão: ./public. Rode DEPOIS de `node build-vercel.mjs`.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(process.argv[2] || path.join(__dirname, '..', 'public'));
const budgetsFile = path.join(__dirname, 'bundle-budgets.json');
const { budgets } = JSON.parse(fs.readFileSync(budgetsFile, 'utf8'));

function gzipSize(file) {
  return zlib.gzipSync(fs.readFileSync(file), { level: 9 }).length;
}

function localAssetsOf(htmlFile) {
  const html = fs.readFileSync(htmlFile, 'utf8');
  const refs = new Set();
  const re = /(?:src|href)="([^"]+)"/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const ref = m[1].split('?')[0];
    if (/^\.?\/?assets\/.+\.(js|css)$/.test(ref)) refs.add(ref.replace(/^\.\//, '').replace(/^\//, ''));
  }
  return [...refs];
}

function measurePage(pageName) {
  const pagePath = path.join(publicDir, pageName);
  if (!fs.existsSync(pagePath)) return null;
  let total = gzipSize(pagePath);
  let js = 0;
  const detail = [];
  for (const ref of localAssetsOf(pagePath)) {
    const p = path.join(publicDir, ref);
    if (!fs.existsSync(p)) continue;
    const gz = gzipSize(p);
    total += gz;
    if (ref.endsWith('.js')) js += gz;
    detail.push({ ref, gz });
  }
  detail.sort((a, b) => b.gz - a.gz);
  return { total, js, detail };
}

function fileGzip(rel) {
  const p = path.join(publicDir, rel);
  return fs.existsSync(p) ? gzipSize(p) : null;
}

const checks = [];
const app = measurePage('index.html');
if (app) {
  checks.push({ name: 'appIndexTotalGzipBytes', label: 'Home do app (index.html + assets) gzip', atual: app.total, teto: budgets.appIndexTotalGzipBytes });
  checks.push({ name: 'appIndexJsGzipBytes', label: 'Home do app — só JS gzip', atual: app.js, teto: budgets.appIndexJsGzipBytes });
  console.log('Maiores assets da home do app (gzip):');
  for (const d of app.detail.slice(0, 5)) console.log(`  ${String(d.gz).padStart(8)}  ${d.ref}`);
}
const dataGz = fileGzip('assets/js/fiflow-data.js');
if (dataGz !== null) {
  checks.push({ name: 'fiflowDataGzipBytes', label: 'fiflow-data.js (módulo da store) gzip', atual: dataGz, teto: budgets.fiflowDataGzipBytes });
}
const landing = measurePage('home.html');
if (landing) {
  checks.push({ name: 'landingTotalGzipBytes', label: 'Landing (home.html + assets) gzip', atual: landing.total, teto: budgets.landingTotalGzipBytes });
}

if (checks.length === 0) {
  console.error(`Nenhuma página medida em ${publicDir}. Rode antes: node build-vercel.mjs`);
  process.exit(2);
}

let failed = false;
console.log('\nOrçamento de bundle (Fase C):');
for (const c of checks) {
  const ok = c.atual <= c.teto;
  if (!ok) failed = true;
  console.log(`  ${ok ? 'OK  ' : 'FAIL'} ${c.label}: ${c.atual} / teto ${c.teto} bytes`);
}
if (failed) {
  console.error('\nBudget estourado. Reduza o bundle ou atualize baseline+teto em scripts/bundle-budgets.json no mesmo PR, com justificativa.');
  process.exit(1);
}
console.log('\nBudget de bundle dentro dos tetos.');
