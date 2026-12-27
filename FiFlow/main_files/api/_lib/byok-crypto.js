// Criptografia de BYOK em repouso (Missão Master — finalização).
// Envelope AES-256-GCM: `enc:v1:<iv_b64>:<tag_b64>:<cipher_b64>`.
// A chave de criptografia vem SOMENTE de FIFLOW_BYOK_ENCRYPTION_KEY
// (base64 de 32 bytes) no ambiente do servidor — nunca do banco, do
// cliente ou de log. Sem a chave configurada:
// - salvar chave BYOK nova FALHA FECHADO (nada de texto puro novo);
// - ler chave cifrada devolve vazio (o recurso fica indisponível, sem vazar).

import crypto from 'node:crypto';

const PREFIX = 'enc:v1:';

export function byokEncryptionConfigured(env = process.env) {
  const raw = String(env?.FIFLOW_BYOK_ENCRYPTION_KEY || '').trim();
  if (!raw) return false;
  try { return Buffer.from(raw, 'base64').length === 32; } catch { return false; }
}

function key(env) {
  const raw = String(env?.FIFLOW_BYOK_ENCRYPTION_KEY || '').trim();
  const buf = Buffer.from(raw, 'base64');
  return buf.length === 32 ? buf : null;
}

export function isEncryptedByok(value) {
  return typeof value === 'string' && value.startsWith(PREFIX);
}

export function encryptByokKey(plain, env = process.env) {
  const k = key(env);
  const value = String(plain || '');
  if (!value) return '';
  if (!k) return null; // fail-closed: chamador deve recusar a gravação
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', k, iv);
  const enc = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`;
}

export function decryptByokKey(value, env = process.env) {
  const v = String(value || '');
  if (!v) return '';
  if (!isEncryptedByok(v)) return v; // legado em texto puro: uso transitório, sem regravar
  const k = key(env);
  if (!k) return '';
  try {
    const [, , ivB64, tagB64, dataB64] = v.split(':');
    const decipher = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}
