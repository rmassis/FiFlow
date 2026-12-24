#!/usr/bin/env node
// scripts/sync-site.mjs
// Sincroniza os arquivos compartilhados de Home e Checkout de FiFlow/main_files/ para site/

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const APP_DIR = path.join(ROOT, 'FiFlow', 'main_files');
const SITE_DIR = path.join(ROOT, 'site');

const SYNC_MAP = [
  ['home.html', 'index.html'],
  ['sobre.html', 'sobre.html'],
  ['termos.html', 'termos.html'],
  ['privacidade.html', 'privacidade.html'],
  ['checkout.html', 'checkout.html'],
  ['404.html', '404.html'],
  ['manifest.webmanifest', 'manifest.webmanifest'],
  ['assets/images/dashboard/fiflow-dashboard-real.png', 'assets/images/dashboard/fiflow-dashboard-real.png'],
  ['assets/images/dashboard/fiflow-openfinance-real.png', 'assets/images/dashboard/fiflow-openfinance-real.png'],
  ['assets/images/dashboard/fiflow-budgets-real.png', 'assets/images/dashboard/fiflow-budgets-real.png'],
  ['assets/images/dashboard/fiflow-ai-prolabore-real.png', 'assets/images/dashboard/fiflow-ai-prolabore-real.png'],
  ['assets/images/dashboard/fiflow-dashboard-real.webp', 'assets/images/dashboard/fiflow-dashboard-real.webp'],
  ['assets/images/dashboard/fiflow-openfinance-real.webp', 'assets/images/dashboard/fiflow-openfinance-real.webp'],
  ['assets/images/dashboard/fiflow-budgets-real.webp', 'assets/images/dashboard/fiflow-budgets-real.webp'],
  ['assets/images/dashboard/fiflow-ai-prolabore-real.webp', 'assets/images/dashboard/fiflow-ai-prolabore-real.webp'],
  ['assets/css/home-unified.css', 'assets/css/home-unified.css'],
  ['assets/js/app.js', 'assets/js/app.js'],
  ['assets/js/fiflow-home-init.js', 'assets/js/fiflow-home-init.js'],
  ['assets/js/fiflow-home-checkout.js', 'assets/js/fiflow-home-checkout.js'],
  ['assets/js/fiflow-home-motion.js', 'assets/js/fiflow-home-motion.js'],
  ['assets/js/vendor/motion.min.js', 'assets/js/vendor/motion.min.js']
];

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

for (const [srcRel, destRel] of SYNC_MAP) {
  const src = path.join(APP_DIR, srcRel);
  const dest = path.join(SITE_DIR, destRel);
  if (!fs.existsSync(src)) {
    throw new Error(`Arquivo de origem ausente: ${src}`);
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  const hSrc = sha256(src);
  const hDest = sha256(dest);
  if (hSrc !== hDest) {
    throw new Error(`Checksum divergente após cópia: ${destRel}`);
  }
  console.log(`✔ ${srcRel} -> site/${destRel} (${hDest.slice(0, 12)})`);
}

console.log('\nSincronização FiFlow Home/Checkout concluída com sucesso.');
