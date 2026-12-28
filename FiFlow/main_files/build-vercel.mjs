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
const ASSET_VERSION = '3.38'; // 3.38: Missão Malvo Fase 3 — revogação automática de consentimentos excedentes quando o plano cai (webhook Asaas chama openfinance-revoke: DELETE no provedor + status revoked, grant admin nunca revogado), fim da sincronização manual (endpoints de usuário respondem 403 MANUAL_SYNC_DISABLED, botões Sincronizar removidos das telas) e card de conexão com status da missão (Atualizado/Sincronizando/Reconexão necessária), última atualização, próxima atualização automática (ciclos 7h/13h/20h) e contador X de N do plano; 3.37: Missão Malvo Fase 1 — limites novos de conexões Open Finance (Freemium 0, Premium 1, Pro 2) no backend, no front e no site; projeção relacional transactions ganha external_id/data_source/dedup_hash (migration 20261228_malvo_open_finance_control com open_finance_connections + sync_runs); 3.36: P2 Organizze→FiFlow — subcategorias (parentName opcional no modelo de categorias, retrocompatível: sem pai = categoria raiz de hoje; validação pura compartilhada assets/js/fiflow-category-tree.js no front e na API; tela de Categorias com seletor de categoria pai, filhas indentadas sob o pai com selo e bloqueio de arquivar pai com filhas ativas; rollup nas agregações por categoria pai — Painel/Eficiência e orçamentos por categoria pai somando as filhas; regras podem apontar para subcategoria; migração relacional aditiva parent_id entregue SEM aplicar — store segue a fonte); 3.35: Malvo Sandbox identificado e posse fail-closed — selo 'Sandbox — dados de teste' (banner + card) nas conexões Malvo em sandbox (MALVO_ENVIRONMENT, default sandbox), /api/malvo/status expõe environment, sync Malvo recusa item sem clientUserId confirmado ou de outro usuário (ITEM_OWNERSHIP_UNVERIFIED/FORBIDDEN) e item purgado pelo titular (ITEM_PURGED_BLOCKED via connection_purge_audit), webhook Malvo não confia mais no clientUserId do corpo (dono resolvido pela API autenticada) e ignora item purgado; 3.34: Correção da corrida entre syncs simultâneos — persistência Open Finance (Pluggy e Malvo) versionada com reload fresco + reaplicação do delta em conflito (STORE_VERSION_CONFLICT), sem sobrescrever o merge de outro sync; sync Malvo também reconhece contas legadas pré-SDK pelo pluggyAccountId (sem duplicar conta); 3.33: Sync Malvo no motor — worker webhook_reprocess provider=malvo ingere item/contas/transações pelo mesmo pipeline da Pluggy (merge/categorização/RAW append-only), investimentos só snapshot bruto em store.meta, POST /api/malvo/sync + GET /api/malvo/status e botão 'Testar Malvo (Sandbox)' em Conexões (atrás de MALVO_ENABLED); 3.32: P1 Organizze→FiFlow — Painel personalizável por usuário (store.preferences.dashboardCards, fallback todos ligados, Radar crítico sempre visível) e "Adicionar rápido" em linguagem natural em Transações (parser puro compartilhado assets/js/fiflow-quick-add.js, Copiloto delega parseBRL a ele; só prévia no modal de novo lançamento, nunca salva direto); 3.31: P0 Organizze→FiFlow — drill-down de lançamentos por categoria no card Eficiência do Painel (mesma base do motor), ficha do lançamento Open Finance com selo/cadeados e status por item (conta/cartão) com sincronizar/reconectar na tela de Integrações; 3.30: Fase C stack — observabilidade/rate-limit nas APIs (sem mudança visual) + scripts oficiais Vercel Analytics/Speed Insights injetados no build; 3.29: 3.29: Fase B stack — fila persistente background_jobs no Postgres + worker fatiado /api/jobs; cron de /api/sync só enfileira (sync_user por usuário + purge_standby) e webhooks Pluggy de dados enfileiram webhook_reprocess pós-resposta (sobre a 3.28 da Fase A: funções sfo1 + contrato incremental padrão)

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
        'notificacoes': 'notifications.html'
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

// ---------------------------------------------------------------------------
// Perf (2026-12-26): otimização de assets no build, sem tocar layout/menu.
// - Remove peso morto confirmado por busca no código: d3 e quill não têm uso
//   (nenhum #editor/#editor2, nenhum d3.*); AOS só onde há data-aos (home);
//   slick só onde há .card-slider (index, via wallet-widget).
// - Versiona TODOS os js/css locais com ?v=ASSET_VERSION (antes só fiflow-*,
//   supabase e main), habilitando cache immutable no vercel.json.
// - defer nos scripts externos DEPOIS do último script inline da página:
//   preserva a ordem entre eles e não quebra inline que usa $/Chart/AOS.
//   fiflow-theme-privacy (tema sem FOUC) e fiflow-home-init ficam síncronos.
// - Fontes: preconnect + <link> em paralelo em vez do @import serial do
//   output.css (removido da cópia publicada, abaixo).
// ---------------------------------------------------------------------------
const FONT_HREF = 'https://fonts.googleapis.com/css2?family=Poppins:wght@300;400;500;600;700&family=Urbanist:wght@300;400;500;600;700&display=swap';
function optimizeHtmlAssets(content) {
  let html = String(content || '');
  const hasAos = /data-aos\s*=/.test(html);
  const hasCardSlider = /card-slider/.test(html);
  const dropScript = (name) => {
    html = html.replace(new RegExp(`\\s*<script[^>]*src=(["'])(?:\\./|/)?assets/js/${name}(?:\\?v=[^"']*)?\\1[^>]*></script>`, 'gi'), '');
  };
  dropScript('d3\\.min\\.js');
  dropScript('quill\\.min\\.js');
  // Boot do Painel (2.87): ECharts (1 MB) e Insights/Radar saem do caminho
  // crítico — fiflow-data.js carrega em idle/IntersectionObserver depois
  // dos KPIs, na mesma versão ?v= (cache immutable). O motor de
  // categorização só é usado pelo Radar na página que tem o container
  // dele (index); em categories.html ele continua síncrono/defer normal.
  dropScript('echarts\\.min\\.js');
  dropScript('fiflow-insights\\.js');
  if (/id="fiflow-proactive-radar"/.test(html)) {
    dropScript('fiflow-categorization-engine\\.js');
  }
  if (!hasAos) {
    dropScript('aos\\.js');
    html = html.replace(/\s*<link[^>]*href=(["'])(?:\.\/|\/)?assets\/css\/aos\.css(?:\?v=[^"']*)?\1[^>]*>/gi, '');
    html = html.replace(/\s*<script>\s*AOS\.init\(\);\s*<\/script>/gi, '');
  }
  if (!hasCardSlider) {
    dropScript('slick\\.min\\.js');
    html = html.replace(/\s*<link[^>]*href=(["'])(?:\.\/|\/)?assets\/css\/slick\.css(?:\?v=[^"']*)?\1[^>]*>/gi, '');
  }
  // Versiona todos os assets locais js/css (inclui vendor/ e subpastas).
  html = html.replace(
    /(["'])((?:\.\/|\/)assets\/(?:js|css)\/[^"'?#]+\.(?:js|css))(?:\?v=[^"'#]*)?\1/g,
    `$1$2?v=${ASSET_VERSION}$1`
  );
  // defer seguro: só externos após o último inline executável.
  let lastInlineEnd = -1;
  const inlineRe = /<script(?![^>]*\bsrc=)(?![^>]*type=["']application\/ld\+json["'])[^>]*>[\s\S]*?<\/script>/gi;
  let m;
  while ((m = inlineRe.exec(html)) !== null) lastInlineEnd = m.index + m[0].length;
  html = html.replace(/<script\b([^>]*\bsrc=(["'])(?:\.\/|\/)assets\/js\/([^"']+)\2[^>]*)>/gi,
    (tag, attrs, _q, file, offset) => {
      if (/\bdefer\b|\basync\b/i.test(attrs)) return tag;
      if (/fiflow-theme-privacy\.js|fiflow-home-init\.js/.test(file)) return tag;
      if (offset < lastInlineEnd) return tag;
      return `<script defer${attrs}>`;
    });
  // Fontes em paralelo (só páginas que usam output.css, dono do @import).
  if (/assets\/css\/output\.css/.test(html) && !html.includes('fonts.googleapis.com')) {
    html = html.replace('</head>',
      `  <link rel="preconnect" href="https://fonts.googleapis.com">\n` +
      `  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n` +
      `  <link rel="stylesheet" href="${FONT_HREF}">\n</head>`);
  }
  return html;
}

// Fase C (2026-12-28): Vercel Analytics + Speed Insights (método oficial
// para sites estáticos/multipágina: scripts servidos pela própria Vercel
// em /_vercel/insights e /_vercel/speed-insights). São defer, sem layout
// nem bloqueio de renderização. Só coletam depois que o recurso é ATIVADO
// no painel da Vercel (Project → Analytics / Speed Insights → Enable);
// sem ativação, a Vercel responde 404 nesses caminhos e nada é coletado.
// Desligar a injeção: FIFLOW_VERCEL_ANALYTICS=0 no build.
const VERCEL_ANALYTICS_SCRIPTS = `
  <script defer src="/_vercel/insights/script.js"></script>
  <script defer src="/_vercel/speed-insights/script.js"></script>
`;
function injectVercelAnalytics(content) {
  if (process.env.FIFLOW_VERCEL_ANALYTICS === '0') return content;
  const html = String(content || '');
  if (html.includes('/_vercel/insights/script.js')) return html;
  if (html.includes('</body>')) return html.replace('</body>', `${VERCEL_ANALYTICS_SCRIPTS}</body>`);
  if (html.includes('</head>')) return html.replace('</head>', `${VERCEL_ANALYTICS_SCRIPTS}</head>`);
  return html + VERCEL_ANALYTICS_SCRIPTS;
}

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
// Fontes saem do @import serial do output.css publicado (viram <link> no HTML).
try {
  const outCss = path.join(PUBLIC_DIR, 'assets', 'css', 'output.css');
  if (fs.existsSync(outCss)) {
    fs.writeFileSync(outCss, fs.readFileSync(outCss, 'utf8').replace(/^@import url\('https:\/\/fonts\.googleapis\.com[^']*'\);\s*/m, ''), 'utf8');
  }
} catch {}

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

    // Garante carregamento de fiflow-utils.js antes de fiflow-data.js
    // (utilitários puros extraídos na Fase 1 do fatiamento).
    if (content.includes('fiflow-data.js') && !content.includes('fiflow-utils.js')) {
      content = content.replace(
        /(<script\s+src=(["'])\.\/assets\/js\/fiflow-data\.js(?:\?v=[^"']*)?\2><\/script>)/i,
        `<script src="./assets/js/fiflow-utils.js?v=${ASSET_VERSION}"></script>\n  $1`
      );
    }

    // Garante carregamento de fiflow-category-tree.js antes de fiflow-data.js
    // (árvore pura de subcategorias da P2, compartilhada com a API).
    if (content.includes('fiflow-data.js') && !content.includes('fiflow-category-tree.js')) {
      content = content.replace(
        /(<script\s+src=(["'])\.\/assets\/js\/fiflow-data\.js(?:\?v=[^"']*)?\2><\/script>)/i,
        `<script src="./assets/js/fiflow-category-tree.js?v=${ASSET_VERSION}"></script>\n  $1`
      );
    }

    // Garante carregamento de fiflow-quick-add.js antes de fiflow-data.js
    // (parser puro do "Adicionar rápido" da P1, compartilhado com a API).
    if (content.includes('fiflow-data.js') && !content.includes('fiflow-quick-add.js')) {
      content = content.replace(
        /(<script\s+src=(["'])\.\/assets\/js\/fiflow-data\.js(?:\?v=[^"']*)?\2><\/script>)/i,
        `<script src="./assets/js/fiflow-quick-add.js?v=${ASSET_VERSION}"></script>\n  $1`
      );
    }

    // Garante carregamento de fiflow-plans.js antes de fiflow-data.js
    if (content.includes('fiflow-data.js') && !content.includes('fiflow-plans.js')) {
      content = content.replace(
        /(<script\s+src=(["'])\.\/assets\/js\/fiflow-data\.js(?:\?v=[^"']*)?\2><\/script>)/i,
        `<script src="./assets/js/fiflow-plans.js?v=${ASSET_VERSION}"></script>\n  $1`
      );
    }

    content = optimizeHtmlAssets(content);

    // Fase C: Analytics/Speed Insights (scripts oficiais, defer, sem visual).
    content = injectVercelAnalytics(content);
    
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
