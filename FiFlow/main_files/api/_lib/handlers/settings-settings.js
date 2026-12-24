// api/settings.js
// Endpoints de Configurações: Perfil Pessoal, Documentos/Anexos, 2FA TOTP, Sessões, Histórico de Acessos, Aceite de Termos, Exportação LGPD e Encerramento de Conta

import crypto from 'node:crypto';
import { getAuthenticatedUser, getUserStore, supabaseRequest, supabaseAdminAuthRequest } from '..//supabase.js';
import { normalizeStoreShape } from '..//openfinance-sync.js';
import { persistFullUserDataToSupabase } from '..//db-persistence.js';
import { deleteItem } from '..//pluggy.js';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function isValidCPF(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(digits[i]) * (10 - i);
  let d1 = (sum * 10) % 11;
  if (d1 === 10) d1 = 0;
  if (d1 !== Number(digits[9])) return false;
  sum = 0;
  for (let i = 0; i < 10; i++) sum += Number(digits[i]) * (11 - i);
  let d2 = (sum * 10) % 11;
  if (d2 === 10) d2 = 0;
  return d2 === Number(digits[10]);
}

function encodeBase32(buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

function decodeBase32(str) {
  const clean = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpCode(secret, timeMs = Date.now(), stepSec = 30) {
  const key = decodeBase32(secret);
  const counter = Math.floor(timeMs / 1000 / stepSec);
  const msg = Buffer.alloc(8);
  msg.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  msg.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1000000).padStart(6, '0');
}

export function verifyTotpCode(secret, token, nowMs = Date.now()) {
  const cleanToken = String(token || '').replace(/\D/g, '');
  if (!secret || cleanToken.length !== 6) return false;
  for (const delta of [-1, 0, 1]) {
    if (generateTotpCode(secret, nowMs + delta * 30000) === cleanToken) {
      return true;
    }
  }
  return false;
}

function parseDeviceLabel(uaRaw) {
  const ua = String(uaRaw || '');
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Chrome\//.test(ua)
      ? 'Chrome'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Navegador Web';
  const os = /Mac OS X|Macintosh/.test(ua)
    ? 'macOS'
    : /Windows/.test(ua)
      ? 'Windows'
      : /Android/.test(ua)
        ? 'Android'
        : /iPhone|iPad|iOS/.test(ua)
          ? 'iOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'Dispositivo';
  return { browser, os, device: `${browser} • ${os}` };
}

function appendAccessEvent(store, event, device, status = 'Sucesso') {
  const list = Array.isArray(store.accessHistory) ? store.accessHistory : [];
  store.accessHistory = [
    {
      id: `acc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      event,
      device: String(device || 'Navegador').slice(0, 80),
      status,
      at: new Date().toISOString()
    },
    ...list
  ].slice(0, 100);
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-FiFlow-Signed-Out');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  try {
    const user = await getAuthenticatedUser(req);
    if (!user || !user.id) {
      return res.status(401).json({ error: 'Usuário não autenticado' });
    }

    const rawStore = await getUserStore(user.id);
    const store = normalizeStoreShape(rawStore, user.id);

    if (req.method === 'GET') {
      const action = String(req.query?.action || '');
      if (action === 'export_data') {
        const exportBundle = {
          exportedAt: new Date().toISOString(),
          lgpdNote: 'Exportação integral dos dados pessoais e financeiros vinculados à conta FiFlow.',
          user: {
            id: user.id,
            email: store.userProfile?.email || user.email || '',
            fullName: `${store.userProfile?.fname || ''} ${store.userProfile?.lname || ''}`.trim() || user.user_metadata?.full_name || ''
          },
          userProfile: store.userProfile,
          accounts: store.accounts,
          transactions: store.transactions,
          contasPagar: store.contasPagar,
          orcamentos: store.orcamentos,
          savingsGoals: store.savingsGoals,
          userCategories: store.userCategories,
          userRules: store.userRules,
          userDocuments: (store.userDocuments || []).map((d) => ({
            id: d.id,
            name: d.name,
            type: d.type,
            mimeType: d.mimeType,
            sizeBytes: d.sizeBytes,
            dateStr: d.dateStr,
            uploadedAt: d.uploadedAt,
            transactionId: d.transactionId || null,
            transactionLabel: d.transactionLabel || null
          })),
          notificationPrefs: store.notificationPrefs,
          securitySettings: {
            twoFactorEnabled: Boolean(store.securitySettings?.twoFactorEnabled),
            twoFactorEnabledAt: store.securitySettings?.twoFactorEnabledAt || null
          },
          activeSessions: store.activeSessions,
          accessHistory: store.accessHistory,
          termsAcceptance: store.termsAcceptance
        };
        return res.status(200).json(exportBundle);
      }

      return res.status(200).json({
        userProfile: store.userProfile,
        userDocuments: store.userDocuments,
        securitySettings: {
          twoFactorEnabled: Boolean(store.securitySettings?.twoFactorEnabled),
          twoFactorEnabledAt: store.securitySettings?.twoFactorEnabledAt || null,
          backupCodesCount: Number(store.securitySettings?.backupCodesCount) || 0
        },
        activeSessions: store.activeSessions,
        accessHistory: store.accessHistory,
        termsAcceptance: store.termsAcceptance
      });
    }

    if (req.method !== 'POST') {
      return res.status(405).json({ error: 'Method Not Allowed' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const action = String(body.action || '');
    const uaInfo = parseDeviceLabel(req.headers?.['user-agent']);

    if (action === 'save_profile') {
      const incoming = body.profile && typeof body.profile === 'object' ? body.profile : body;
      const cleanCpf = String(incoming.cpf || '').trim();
      if (cleanCpf && !isValidCPF(cleanCpf)) {
        return res.status(400).json({ error: 'CPF inválido. Verifique os dígitos informados.' });
      }
      const cleanEmail = String(incoming.email || store.userProfile.email || user.email || '').trim();
      if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return res.status(400).json({ error: 'E-mail inválido.' });
      }
      let avatarUrl = store.userProfile.avatarUrl ?? null;
      if (Object.prototype.hasOwnProperty.call(incoming, 'avatarUrl')) {
        const rawAv = incoming.avatarUrl;
        if (!rawAv) {
          avatarUrl = null;
        } else if (typeof rawAv === 'string') {
          if (rawAv.length > 450 * 1024) {
            return res.status(400).json({ error: 'A imagem selecionada é muito grande (máx 350 KB após compressão).' });
          }
          if (!/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(rawAv) && !/^https?:\/\//i.test(rawAv)) {
            return res.status(400).json({ error: 'Formato de foto não suportado.' });
          }
          avatarUrl = rawAv;
        }
      }

      const startDay = Math.round(Number(incoming.financialMonthStartDay));
      const nextProfile = {
        fname: String(incoming.fname || '').trim(),
        lname: String(incoming.lname || '').trim(),
        email: cleanEmail,
        phone: String(incoming.phone || '').trim(),
        cpf: cleanCpf ? cleanCpf.replace(/\D/g, '').replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : '',
        country: String(incoming.country || '').trim(),
        city: String(incoming.city || '').trim(),
        address: String(incoming.address || '').trim(),
        postcode: String(incoming.postcode || '').trim(),
        currency: ['BRL', 'USD', 'EUR'].includes(incoming.currency) ? incoming.currency : 'BRL',
        timezone: String(incoming.timezone || 'America/Sao_Paulo').trim() || 'America/Sao_Paulo',
        language: ['pt-BR', 'en-US'].includes(incoming.language) ? incoming.language : 'pt-BR',
        financialMonthStartDay: Number.isFinite(startDay) ? Math.min(28, Math.max(1, startDay)) : 1,
        avatarUrl
      };

      store.userProfile = nextProfile;
      const composedName = `${nextProfile.fname} ${nextProfile.lname}`.trim();
      if (composedName) {
        store.meta = { ...(store.meta || {}), userName: composedName };
      }

      const persistRes = await persistFullUserDataToSupabase(user, store);
      if (!persistRes.ok) {
        return res.status(500).json({ error: 'Não foi possível salvar os dados do perfil no Supabase.' });
      }

      return res.status(200).json({
        success: true,
        userProfile: store.userProfile,
        _user: {
          id: user.id,
          email: nextProfile.email || user.email || '',
          fullName: composedName || user.user_metadata?.full_name || 'Usuário',
          avatarUrl: nextProfile.avatarUrl
        }
      });
    }

    if (action === 'add_document') {
      const docIn = body.document && typeof body.document === 'object' ? body.document : body;
      const name = String(docIn.name || '').trim();
      const type = ['comprovante', 'nota_fiscal', 'extrato', 'irpf', 'relatorio_consolidado'].includes(docIn.type) ? docIn.type : 'comprovante';
      const dataUrl = String(docIn.dataUrl || '');
      if (!name) return res.status(400).json({ error: 'Informe o nome do documento.' });
      if (dataUrl.length > 3.5 * 1024 * 1024) {
        return res.status(400).json({ error: 'Arquivo excede o limite permitido (2,5 MB).' });
      }
      const doc = {
        id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: name.slice(0, 140),
        type,
        mimeType: String(docIn.mimeType || 'application/octet-stream').slice(0, 100),
        sizeBytes: Math.max(0, Number(docIn.sizeBytes) || 0),
        uploadedAt: new Date().toISOString(),
        dateStr: String(docIn.dateStr || new Date().toISOString().slice(0, 10)).slice(0, 10),
        transactionId: docIn.transactionId ? String(docIn.transactionId) : null,
        transactionLabel: docIn.transactionLabel ? String(docIn.transactionLabel).slice(0, 120) : null,
        dataUrl
      };
      store.userDocuments = [doc, ...(store.userDocuments || [])].slice(0, 100);
      await persistFullUserDataToSupabase(user, store);
      return res.status(200).json({ success: true, document: doc, userDocuments: store.userDocuments });
    }

    if (action === 'delete_document') {
      const id = String(body.id || '').trim();
      if (!id) return res.status(400).json({ error: 'ID do documento é obrigatório.' });
      store.userDocuments = (store.userDocuments || []).filter((d) => String(d.id) !== id);
      await persistFullUserDataToSupabase(user, store);
      return res.status(200).json({ success: true, userDocuments: store.userDocuments });
    }

    if (action === 'setup_2fa') {
      const secret = encodeBase32(crypto.randomBytes(20));
      const label = encodeURIComponent(`FiFlow:${store.userProfile?.email || user.email || 'conta'}`);
      const otpauthUrl = `otpauth://totp/${label}?secret=${secret}&issuer=FiFlow&digits=6&period=30`;
      store.securitySettings = {
        ...(store.securitySettings || {}),
        pendingSecret: secret
      };
      await persistFullUserDataToSupabase(user, store);
      return res.status(200).json({ success: true, secret, otpauthUrl });
    }

    if (action === 'verify_2fa') {
      const pending = store.securitySettings?.pendingSecret;
      if (!pending) {
        return res.status(400).json({ error: 'Inicie a configuração da autenticação em duas etapas primeiro.' });
      }
      if (!verifyTotpCode(pending, body.code)) {
        return res.status(400).json({ error: 'Código de 6 dígitos inválido ou expirado.' });
      }
      const recoveryCodes = Array.from({ length: 6 }, () =>
        crypto.randomBytes(4).toString('hex').toUpperCase()
      );
      store.securitySettings = {
        twoFactorEnabled: true,
        twoFactorSecret: pending,
        pendingSecret: null,
        twoFactorEnabledAt: new Date().toISOString(),
        backupCodesCount: recoveryCodes.length
      };
      appendAccessEvent(store, 'Autenticação em duas etapas ativada', uaInfo.device);
      await persistFullUserDataToSupabase(user, store);
      return res.status(200).json({
        success: true,
        recoveryCodes,
        securitySettings: {
          twoFactorEnabled: true,
          twoFactorEnabledAt: store.securitySettings.twoFactorEnabledAt,
          backupCodesCount: recoveryCodes.length
        },
        accessHistory: store.accessHistory
      });
    }

    if (action === 'disable_2fa') {
      store.securitySettings = {
        twoFactorEnabled: false,
        twoFactorSecret: null,
        pendingSecret: null,
        twoFactorEnabledAt: null,
        backupCodesCount: 0
      };
      appendAccessEvent(store, 'Autenticação em duas etapas desativada', uaInfo.device);
      await persistFullUserDataToSupabase(user, store);
      return res.status(200).json({
        success: true,
        securitySettings: {
          twoFactorEnabled: false,
          twoFactorEnabledAt: null,
          backupCodesCount: 0
        },
        accessHistory: store.accessHistory
      });
    }

    if (action === 'register_session') {
      const sessionId = String(body.sessionId || '').trim();
      if (!sessionId) return res.status(400).json({ error: 'sessionId é obrigatório.' });
      const nowIso = new Date().toISOString();
      const existingIdx = (store.activeSessions || []).findIndex((s) => String(s.id) === sessionId);
      let shouldPersist = false;
      if (existingIdx === -1) {
        store.activeSessions = [
          {
            id: sessionId,
            device: uaInfo.device,
            browser: uaInfo.browser,
            os: uaInfo.os,
            createdAt: nowIso,
            lastActiveAt: nowIso
          },
          ...(store.activeSessions || [])
        ].slice(0, 20);
        appendAccessEvent(store, 'Acesso à conta', uaInfo.device);
        shouldPersist = true;
      } else {
        const cur = store.activeSessions[existingIdx];
        const diffMs = Date.now() - new Date(cur.lastActiveAt || 0).getTime();
        if (!Number.isFinite(diffMs) || diffMs > 15 * 60 * 1000) {
          store.activeSessions[existingIdx] = { ...cur, device: uaInfo.device, browser: uaInfo.browser, os: uaInfo.os, lastActiveAt: nowIso };
          shouldPersist = true;
        }
      }
      if (shouldPersist) {
        await persistFullUserDataToSupabase(user, store);
      }
      return res.status(200).json({
        success: true,
        activeSessions: store.activeSessions,
        accessHistory: store.accessHistory
      });
    }

    if (action === 'revoke_session') {
      const sessionId = String(body.sessionId || '').trim();
      if (!sessionId) return res.status(400).json({ error: 'sessionId é obrigatório.' });
      const target = (store.activeSessions || []).find((s) => String(s.id) === sessionId);
      store.activeSessions = (store.activeSessions || []).filter((s) => String(s.id) !== sessionId);
      appendAccessEvent(store, `Sessão encerrada (${target?.device || sessionId})`, uaInfo.device);
      await persistFullUserDataToSupabase(user, store);
      return res.status(200).json({
        success: true,
        activeSessions: store.activeSessions,
        accessHistory: store.accessHistory
      });
    }

    if (action === 'revoke_other_sessions') {
      const currentSessionId = String(body.currentSessionId || '').trim();
      store.activeSessions = currentSessionId
        ? (store.activeSessions || []).filter((s) => String(s.id) === currentSessionId)
        : [];
      appendAccessEvent(store, 'Outras sessões encerradas', uaInfo.device);
      await persistFullUserDataToSupabase(user, store);
      return res.status(200).json({
        success: true,
        activeSessions: store.activeSessions,
        accessHistory: store.accessHistory
      });
    }

    if (action === 'accept_terms') {
      const version = String(body.version || '1.0').trim() || '1.0';
      store.termsAcceptance = {
        version,
        acceptedAt: new Date().toISOString()
      };
      appendAccessEvent(store, `Aceite dos Termos e Condições v${version}`, uaInfo.device);
      await persistFullUserDataToSupabase(user, store);
      return res.status(200).json({
        success: true,
        termsAcceptance: store.termsAcceptance,
        accessHistory: store.accessHistory
      });
    }

    if (action === 'delete_account') {
      const confirmation = String(body.confirmation || '').trim().toUpperCase();
      if (confirmation !== 'EXCLUIR') {
        return res.status(400).json({ error: 'Digite EXCLUIR para confirmar o encerramento da conta.' });
      }
      if (user.isLocalSession) {
        return res.status(403).json({
          error: 'Exclusão definitiva protegida em sessão local de desenvolvimento. Use um ambiente autenticado com login ativo para encerrar a conta.'
        });
      }
      // Em produção/sessão JWT real: revoga conexões Pluggy, limpa registros e exclui conta Auth
      const connRes = await supabaseRequest(
        `/bank_connections?user_id=eq.${encodeURIComponent(user.id)}&is_active=eq.true&select=id,item_id`
      ).catch(() => null);
      const conns = connRes && connRes.ok ? await connRes.json().catch(() => []) : [];
      for (const c of conns || []) {
        if (c.item_id) await deleteItem(c.item_id).catch(() => {});
      }
      await supabaseRequest(`/fiflow_stores?user_id=eq.${encodeURIComponent(user.id)}`, { method: 'DELETE' }).catch(() => {});
      await supabaseRequest(`/bank_connections?user_id=eq.${encodeURIComponent(user.id)}`, { method: 'DELETE' }).catch(() => {});
      await supabaseRequest(`/user_profiles?user_id=eq.${encodeURIComponent(user.id)}`, { method: 'DELETE' }).catch(() => {});
      await supabaseRequest(`/user_settings?user_id=eq.${encodeURIComponent(user.id)}`, { method: 'DELETE' }).catch(() => {});
      await supabaseAdminAuthRequest(`/admin/users/${encodeURIComponent(user.id)}`, { method: 'DELETE' }).catch(() => {});
      return res.status(200).json({ success: true, deleted: true });
    }

    return res.status(400).json({ error: `Ação desconhecida: ${action}` });
  } catch (err) {
    console.error('[API Settings Error]:', err);
    return res.status(500).json({ error: err.message || 'Erro interno em configurações' });
  }
}
