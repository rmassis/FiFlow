// build-vercel.mjs
// Compila os templates HTML com os includes de partials para a pasta public/ pronta para deploy na Vercel

import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

function parseIncludeAttributes(attrString = '') {
  const vars = {};
  const attrRegex = /([A-Za-z0-9_]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match;
  while ((match = attrRegex.exec(attrString)) !== null) {
    vars[match[1]] = match[2] !== undefined ? match[2] : (match[3] || '');
  }
  return vars;
}

function resolveHtmlIncludes(html, depth = 0) {
  if (!html || depth > 5) return html;
  const includeRegex = /<!--\s*@include\s+([^\s>]+)([\s\S]*?)-->/g;
  return String(html).replace(includeRegex, (fullMatch, relPath, rawAttrs) => {
    const cleanRel = String(relPath || '').replace(/^\/+/, '');
    const partialPath = path.resolve(ROOT_DIR, cleanRel);
    if (!partialPath.startsWith(ROOT_DIR + path.sep) || !fs.existsSync(partialPath)) {
      return fullMatch;
    }
    const vars = parseIncludeAttributes(rawAttrs || '');
    let partialContent = fs.readFileSync(partialPath, 'utf8');
    partialContent = partialContent.replace(/\{\{([A-Za-z0-9_]+)\}\}/g, (_, key) =>
      Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : ''
    );
    return resolveHtmlIncludes(partialContent, depth + 1);
  });
}

// Resíduo 3: bump obrigatório a cada mudança de JS/CSS — a versão estava
// congelada em 2.75 desde antes dos PRs #11/#13, então clientes/proxies
// podiam seguir servindo fiflow-selectors.js/fiflow-data.js antigos.
const ASSET_VERSION = '2.89';

const HASH_ROUTER_SCRIPT = `
  <!-- FiFlow V2 Hash Router e Limpeza de Service Workers Legados -->
  <script>
    (function () {
      // 1. Remove qualquer Service Worker legado da v3 e caches CacheStorage antigos
      if ('caches' in window && window.caches && typeof window.caches.keys === 'function') {
        window.caches.keys().then(function (keys) {
          return Promise.all(keys.map(function (k) { return window.caches.delete(k); }));
        }).catch(function () {});
      }
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistrations().then(function (regs) {
          if (regs && regs.length > 0) {
            Promise.all(regs.map(function (reg) { return reg.unregister(); })).then(function () {
              try {
                if (sessionStorage.getItem('fiflow_sw_purged') !== '1') {
                  sessionStorage.setItem('fiflow_sw_purged', '1');
                  window.location.reload();
                }
              } catch (e) {}
            });
          }
        }).catch(function () {});
      }

      // 2. Hash Router para compatibilidade retroativa
      var h = window.location.hash || '';
      if (!h) return;
      var clean = h.replace(/^#\\/?/, '').toLowerCase().split('?')[0];
      var search = window.location.search || '';
      var map = {
        'transacoes': 'transaction.html',
        'lancamentos': 'transaction.html',
        'transactions': 'transaction.html',
        'carteira': 'my-wallet.html',
        'wallet': 'my-wallet.html',
        'payables': 'bills.html',
        'open-finance': 'integrations.html',
        'contas': 'bills.html',
        'contas-a-pagar': 'bills.html',
        'faturas': 'bills.html',
        'orcamento': 'budgets.html',
        'orcamentos': 'budgets.html',
        'categorias': 'categories.html',
        'openfinance': 'integrations.html',
        'conexoes': 'integrations.html',
        'integracoes': 'integrations.html',
        'configuracoes': 'settings.html',
        'perfil': 'settings.html',
        'notificacoes': 'notifications.html',
        'hoje': 'index.html',
        'painel': 'index.html',
        'casa': 'transaction.html?mundo=casa',
        'negocio': 'empresa.html',
        'empresa': 'empresa.html'
      };
      if (map[clean]) {
        window.location.replace(map[clean] + search);
      } else if (clean === 'dashboard' || clean === 'visao-geral') {
        if (window.history && window.history.replaceState) {
          window.history.replaceState(null, '', window.location.pathname + search);
        }
      }
    })();
  </script>
`;

function copyFolderRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyFolderRecursive(srcPath, destPath);
    } else {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

console.log('Compilando projeto FiFlow V2 para deploy na Vercel...');

// 1. Prepara pasta public/
if (!fs.existsSync(PUBLIC_DIR)) {
  fs.mkdirSync(PUBLIC_DIR, { recursive: true });
}

// 2. Recria public/assets de forma limpa para não manter arquivos removidos
console.log('Sincronizando assets limpos para public/assets...');
fs.rmSync(path.join(PUBLIC_DIR, 'assets'), { recursive: true, force: true });
execSync('cp -R assets public/assets', { cwd: ROOT_DIR });

// 3. Processa e compila todos os arquivos HTML
const files = fs.readdirSync(ROOT_DIR);
let count = 0;

for (const file of files) {
  if (file.endsWith('.html')) {
    const filePath = path.join(ROOT_DIR, file);
    let content = fs.readFileSync(filePath, 'utf8');
    
    // Resolve includes
    content = resolveHtmlIncludes(content);
    
    // Remove qualquer tag de template não resolvida
    content = content.replace(/\{\{[A-Za-z0-9_]+\}\}/g, '');

    // Garante carregamento de fiflow-plans.js antes de fiflow-data.js
    if (content.includes('fiflow-data.js') && !content.includes('fiflow-plans.js')) {
      content = content.replace(
        /(<script\s+src=(["'])\.\/assets\/js\/fiflow-data\.js(?:\?v=[^"']*)?\2><\/script>)/i,
        `<script src="./assets/js/fiflow-plans.js?v=${ASSET_VERSION}"></script>\n  $1`
      );
    }

    // Padroniza query strings de cache-busting para todos os assets da aplicação FiFlow V2
    content = content.replace(
      /(["'])(\.\/assets\/js\/(?:fiflow-[^"'?]+|supabase|main)\.js)(?:\?v=[^"'#]*)?\1/g,
      `$1$2?v=${ASSET_VERSION}$1`
    );
    content = content.replace(
      /(["'])(\.\/assets\/css\/(?:style|output|home-unified)\.css)(?:\?v=[^"'#]*)?\1/g,
      `$1$2?v=${ASSET_VERSION}$1`
    );
    
    // Injeta script de roteador de hash antes de </head>
    if (content.includes('</head>')) {
      content = content.replace('</head>', `${HASH_ROUTER_SCRIPT}\n</head>`);
    } else {
      content = HASH_ROUTER_SCRIPT + '\n' + content;
    }
    
    fs.writeFileSync(path.join(PUBLIC_DIR, file), content, 'utf8');
    count++;
    console.log(` ✔ ${file} compilado`);
  }
}

// 4. Copia arquivos estáticos avulsos se existirem
for (const extra of ['manifest.webmanifest', 'favicon.ico', 'robots.txt', 'sitemap.xml', 'llms.txt', 'llms-full.txt', 'service-worker.js']) {
  const p = path.join(ROOT_DIR, extra);
  if (fs.existsSync(p)) {
    fs.copyFileSync(p, path.join(PUBLIC_DIR, extra));
  }
}

console.log(`\nCompilação concluída com sucesso! ${count} páginas processadas na pasta public/.`);
