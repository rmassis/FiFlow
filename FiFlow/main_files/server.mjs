// server.mjs — Servidor local full-stack para o FiFlow V2
// Serve os arquivos estáticos de FiFlow/main_files e todas as rotas /api/* conectadas ao Supabase e Pluggy.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = __dirname;
const API_DIR = path.join(ROOT_DIR, 'api');
const PORT = Number(process.env.PORT || 8080);

process.env.FIFLOW_LOCAL_DEV = process.env.FIFLOW_LOCAL_DEV || '1';

function loadEnvFile(envPath) {
  try {
    if (!fs.existsSync(envPath)) return;
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!val || val.includes('[SENSITIVE]')) continue;
      if (key && !(key in process.env)) {
        process.env[key] = val;
      }
    }
  } catch (err) {
    console.warn('[FiFlow Local Server] Aviso ao ler .env.local:', err.message);
  }
}

loadEnvFile('/Users/rodrigomagalhaesdeassis/Documents/Meus Aplicativos/FiFlow Oficial/FiFlow-App/.env.local');
loadEnvFile(path.join(ROOT_DIR, '.env.local'));

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.eot': 'application/vnd.ms-fontobject',
  '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8'
};

function parseRequestBody(req) {
  return new Promise((resolve, reject) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      resolve(undefined);
      return;
    }

    const chunks = [];
    let totalBytes = 0;
    const MAX_BODY = 15 * 1024 * 1024; // 15MB

    req.on('data', (chunk) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY) {
        reject(new Error('Payload muito grande'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8');
      const contentType = String(req.headers['content-type'] || '').toLowerCase();
      if (contentType.includes('application/json') || raw.trim().startsWith('{') || raw.trim().startsWith('[')) {
        try {
          resolve(JSON.parse(raw));
        } catch {
          resolve(raw);
        }
      } else {
        resolve(raw);
      }
    });

    req.on('error', reject);
  });
}

function enhanceResponse(res) {
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };

  res.json = (data) => {
    if (!res.headersSent) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    res.end(JSON.stringify(data));
    return res;
  };

  res.send = (data) => {
    if (data === undefined || data === null) {
      res.end();
      return res;
    }
    if (typeof data === 'object' && !Buffer.isBuffer(data)) {
      return res.json(data);
    }
    if (!res.headersSent && typeof data === 'string') {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    }
    res.end(data);
    return res;
  };

  return res;
}

function resolveApiHandlerFile(pathname) {
  const rel = pathname.replace(/^\/api\/?/, '').replace(/\/+$/, '').replace(/\.js$/, '');
  if (!rel || rel.startsWith('_')) return null;

  const candidateFile = path.resolve(API_DIR, `${rel}.js`);
  const candidateIndex = path.resolve(API_DIR, rel, 'index.js');

  for (const candidate of [candidateFile, candidateIndex]) {
    if (!candidate.startsWith(API_DIR + path.sep)) continue;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }

  const rewrites = {
    'categories': 'catalog.js',
    'rules': 'catalog.js',
    'notifications': 'settings.js',
    'ai-config': 'ai.js',
    'openfinance/store': 'store.js',
    'openfinance/sync': 'sync.js',
  };
  if (rewrites[rel]) {
    const target = path.resolve(API_DIR, rewrites[rel]);
    if (fs.existsSync(target)) return target;
  }

  const segments = rel.split('/');
  if (segments.length > 1) {
    const parentCandidate = path.resolve(API_DIR, `${segments[0]}.js`);
    if (parentCandidate.startsWith(API_DIR + path.sep) && fs.existsSync(parentCandidate) && fs.statSync(parentCandidate).isFile()) {
      return parentCandidate;
    }
  }

  return null;
}

async function handleApiRequest(req, res, urlObj) {
  enhanceResponse(res);

  const handlerFile = resolveApiHandlerFile(urlObj.pathname);
  if (!handlerFile) {
    res.status(404).json({ error: `Rota API não encontrada: ${urlObj.pathname}` });
    return;
  }

  const query = {};
  for (const [k, v] of urlObj.searchParams.entries()) {
    if (k in query) {
      query[k] = Array.isArray(query[k]) ? [...query[k], v] : [query[k], v];
    } else {
      query[k] = v;
    }
  }
  req.query = query;
  req.body = await parseRequestBody(req);

  const mod = await import(pathToFileURL(handlerFile).href);
  if (typeof mod.default !== 'function') {
    res.status(500).json({ error: `Handler inválido em ${path.relative(ROOT_DIR, handlerFile)}` });
    return;
  }

  await mod.default(req, res);
}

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

function serveStaticFile(req, res, urlObj) {
  let reqPath = decodeURIComponent(urlObj.pathname);
  if (reqPath === '/' || reqPath === '') {
    reqPath = '/index.html';
  }

  const REDIRECT_MAP = {
    '/index-2.html': '/index.html',
    '/history.html': '/transaction.html',
    '/analytics.html': '/index.html',
    '/statistics.html': '/index.html',
    '/users.html': '/index.html',
    '/messages.html': '/index.html',
    '/support-ticket.html': '/settings.html',
    '/calender.html': '/bills.html',
    '/coming-soon.html': '/index.html'
  };

  if (REDIRECT_MAP[reqPath]) {
    res.writeHead(302, { Location: REDIRECT_MAP[reqPath] });
    res.end();
    return;
  }

  const safePath = path.resolve(ROOT_DIR, `.${reqPath}`);
  if (safePath !== ROOT_DIR && !safePath.startsWith(ROOT_DIR + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Acesso negado');
    return;
  }

  // Bloqueia exposição direta de código-fonte do servidor/backend ou arquivos ocultos
  const relToRoot = path.relative(ROOT_DIR, safePath);
  if (
    relToRoot.startsWith('api' + path.sep) ||
    relToRoot === 'server.mjs' ||
    relToRoot === '.env.local' ||
    relToRoot.startsWith('node_modules' + path.sep)
  ) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Acesso negado');
    return;
  }

  let targetFile = safePath;
  if (fs.existsSync(targetFile) && fs.statSync(targetFile).isDirectory()) {
    targetFile = path.join(targetFile, 'index.html');
  }

  if (!fs.existsSync(targetFile) || !fs.statSync(targetFile).isFile()) {
    const notFoundPage = path.join(ROOT_DIR, '404.html');
    if (fs.existsSync(notFoundPage)) {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      fs.createReadStream(notFoundPage).pipe(res);
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('404 - Página não encontrada');
    return;
  }

  const ext = path.extname(targetFile).toLowerCase();
  const mimeType = MIME_TYPES[ext] || 'application/octet-stream';
  if (ext === '.html') {
    const rawHtml = fs.readFileSync(targetFile, 'utf8');
    const resolvedHtml = resolveHtmlIncludes(rawHtml);
    res.writeHead(200, {
      'Content-Type': mimeType,
      'Cache-Control': 'no-cache'
    });
    res.end(resolvedHtml, 'utf8');
    return;
  }
  res.writeHead(200, {
    'Content-Type': mimeType,
    'Cache-Control': 'no-cache'
  });
  fs.createReadStream(targetFile).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const host = req.headers.host || `localhost:${PORT}`;
    const urlObj = new URL(req.url || '/', `http://${host}`);

    if (urlObj.pathname.startsWith('/api/')) {
      await handleApiRequest(req, res, urlObj);
      return;
    }

    serveStaticFile(req, res, urlObj);
  } catch (err) {
    console.error('[FiFlow Local Server Error]:', err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err.message || 'Erro interno no servidor local' }));
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

server.listen(PORT, () => {
  console.log(`FiFlow V2 servidor local full-stack ativo em http://localhost:${PORT}`);
});
