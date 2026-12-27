import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

import {
  byokEncryptionConfigured, encryptByokKey, decryptByokKey, isEncryptedByok
} from '../api/_lib/byok-crypto.js';

const ENV = { FIFLOW_BYOK_ENCRYPTION_KEY: crypto.randomBytes(32).toString('base64') };

test('BYOK: cifra AES-256-GCM, decifra, adulteração falha fechado', () => {
  assert.equal(byokEncryptionConfigured(ENV), true);
  const enc = encryptByokKey('sk-teste-123', ENV);
  assert.ok(isEncryptedByok(enc));
  assert.ok(!enc.includes('sk-teste-123'));
  assert.equal(decryptByokKey(enc, ENV), 'sk-teste-123');
  const tampered = `${enc.slice(0, -2)}AA`;
  assert.equal(decryptByokKey(tampered, ENV), '');
  assert.equal(decryptByokKey(enc, {}), '');
});

test('BYOK: sem chave de criptografia, salvar falha fechado', () => {
  assert.equal(byokEncryptionConfigured({}), false);
  assert.equal(encryptByokKey('sk-teste-123', {}), null);
  assert.equal(encryptByokKey('', ENV), '');
  // Legado em texto puro continua legível na transição (não é regravado).
  assert.equal(decryptByokKey('sk-legado', {}), 'sk-legado');
});

test('store: PATCH condicional por versão e conflito explícito', async () => {
  process.env.SUPABASE_SECRET_KEY = 'test-secret';
  let dbVersion = 3;
  const calls = [];
  const originalFetch = global.fetch;
  global.fetch = async (url, opts = {}) => {
    calls.push({ url: String(url), method: opts.method || 'GET', body: opts.body || '' });
    if ((opts.method || 'GET') === 'PATCH') {
      const m = String(url).match(/store_version=eq\.(\d+)/);
      if (m && Number(m[1]) !== dbVersion) {
        return { ok: true, json: async () => [], text: async () => '[]' };
      }
      const payload = JSON.parse(opts.body);
      if (payload.store_version) dbVersion = payload.store_version;
      return { ok: true, json: async () => [{ user_id: 'u1', store_version: dbVersion }], text: async () => 'ok' };
    }
    return { ok: true, json: async () => [], text: async () => '[]' };
  };
  try {
    const { saveUserStore } = await import('../api/_lib/supabase.js');
    const store = { transactions: [], accounts: [], meta: {} };
    assert.equal(await saveUserStore('u1', store, { expectedVersion: 3 }), true);
    assert.equal(dbVersion, 4);
    assert.equal(store.meta.storeVersion, undefined); // strip/mutação não vaza p/ chamador
    await assert.rejects(
      () => saveUserStore('u1', { transactions: [], accounts: [], meta: {} }, { expectedVersion: 3 }),
      (err) => err.code === 'STORE_VERSION_CONFLICT'
    );
    assert.ok(calls.some((c) => c.url.includes('store_version=eq.3')));
  } finally {
    global.fetch = originalFetch;
    delete process.env.SUPABASE_SECRET_KEY;
  }
});
