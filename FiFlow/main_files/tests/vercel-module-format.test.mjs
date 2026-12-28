// Regressão 24/12/2026: prévias safe-ops retornavam Erro 500 em produção
// ("exports is not defined in ES module scope" nos logs da Vercel, em todas
// as funções da API). Causa: o builder da Vercel decide o formato de saída
// pelo package.json da RAIZ do projeto (FiFlow/main_files/package.json, sem
// "type" => CommonJS) e emite código CommonJS (exports.*); mas o runtime
// interpretava o arquivo pela package.json mais próxima da função
// (api/package.json com "type": "module") como ES module, onde `exports`
// não existe. Os dois lados precisam concordar: enquanto a raiz não
// declarar "type": "module", api/package.json também não pode declarar.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function packageType(rel) {
  const file = path.join(root, rel);
  if (!fs.existsSync(file)) return null;
  const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
  return pkg.type || null;
}

test('formato de módulo da API concorda com o da raiz (builder x runtime Vercel)', () => {
  const rootType = packageType('package.json');
  const apiType = packageType('api/package.json');
  assert.equal(
    apiType,
    rootType,
    `api/package.json type=${apiType} diverge da raiz type=${rootType}: ` +
    'o builder emite um formato e o runtime interpreta outro (Erro 500)'
  );
});

test('rotas da API importam sem erro de formato de módulo', async () => {
  for (const route of ['transactions', 'store', 'ai', 'pluggy', 'oaas', 'webhooks', 'plans', 'auth', 'catalog', 'settings', 'sync']) {
    const mod = await import(`../api/${route}.js`);
    assert.equal(typeof mod.default, 'function', `api/${route}.js sem handler default`);
  }
});
