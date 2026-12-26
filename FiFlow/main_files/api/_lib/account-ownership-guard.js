// api/_lib/account-ownership-guard.js
// Trava Enterprise Anti-Duplicidade de Contas Bancárias entre Cadastros Diferentes (Cross-Tenant Ownership Guard)
// Defesa em Profundidade (3 Camadas) + Conformidade LGPD (SHA-256 determinístico para CPF/CNPJ e mascaramento de e-mail):
//   Camada 1 (Pré-Consentimento): Bloqueia abertura de autorização quando o mesmo CPF/CNPJ + Instituição já pertence a outro usuário ativo.
//   Camada 2 (Pós-Consentimento Open Finance): Bloqueia ingestão por Fingerprint Canônico Físico da conta/cartão (mesmo quando itemId/pluggyAccountId mudam).
//   Camada 3 (Importação OFX/CSV e Sync de Store): Bloqueia importação de arquivos OFX (<BANKID>/<ACCTID>/<FITID>) e CSV (assinatura em lote de extrato) já vinculados a outro usuário.

import crypto from 'node:crypto';
import { supabaseRequest, supabaseAdminAuthRequest } from './supabase.js';

const DOC_HASH_DOMAIN = 'fiflow:doc:v1:';

/**
 * Mapa canônico de instituições financeiras brasileiras (COMPE <-> Slug <-> Pluggy Connector IDs)
 * Permite cruzar contas Open Finance com extratos OFX (<BANKID>) e nomes comerciais sem ambiguidade.
 */
const BANK_CANONICAL_CATALOG = [
  { slug: 'santander', codes: ['033', '353'], connectorIds: [608, 208], patterns: [/santander/i] },
  { slug: 'itau', codes: ['341', '184', '652'], connectorIds: [601], patterns: [/ita[uú]/i, /uniclass/i, /personnalit/i] },
  { slug: 'nubank', codes: ['260'], connectorIds: [612], patterns: [/nubank/i, /nu\s*pagamentos/i, /nu\s*invest/i] },
  { slug: 'bradesco', codes: ['237', '394'], connectorIds: [603], patterns: [/bradesco/i, /next\b/i] },
  { slug: 'bb', codes: ['001'], connectorIds: [611], patterns: [/banco\s*do\s*brasil/i, /\bbb\b/i] },
  { slug: 'caixa', codes: ['104'], connectorIds: [619], patterns: [/caixa\s*econ[oô]mica/i, /\bceff?\b/i, /\bcaixa\b/i] },
  { slug: 'inter', codes: ['077'], connectorIds: [823], patterns: [/\binter\b/i] },
  { slug: 'picpay', codes: ['380'], connectorIds: [651], patterns: [/pic\s*pay/i] },
  { slug: 'c6', codes: ['336'], connectorIds: [626], patterns: [/\bc6\b/i] },
  { slug: 'btg', codes: ['208'], connectorIds: [675], patterns: [/\bbtg\b/i] },
  { slug: 'xp', codes: ['102', '348'], connectorIds: [602], patterns: [/\bxp\b/i, /rico\b/i, /clear\b/i] },
  { slug: 'mercadopago', codes: ['323'], connectorIds: [606], patterns: [/mercado\s*pago/i] },
  { slug: 'sicredi', codes: ['748'], connectorIds: [661], patterns: [/sicredi/i] },
  { slug: 'sicoob', codes: ['756'], connectorIds: [658], patterns: [/sicoob/i, /bancoob/i] },
  { slug: 'safra', codes: ['422'], connectorIds: [], patterns: [/safra/i] },
  { slug: 'original', codes: ['212'], connectorIds: [], patterns: [/original/i] },
  { slug: 'pan', codes: ['623'], connectorIds: [], patterns: [/banco\s*pan/i, /\bpan\b/i] },
  { slug: 'bv', codes: ['655'], connectorIds: [], patterns: [/\bbv\b/i, /votorantim/i] },
  { slug: 'banrisul', codes: ['041'], connectorIds: [], patterns: [/banrisul/i] },
  { slug: 'brb', codes: ['070'], connectorIds: [], patterns: [/\bbrb\b/i] },
  { slug: 'pagbank', codes: ['290'], connectorIds: [], patterns: [/pagbank/i, /pagseguro/i] },
  { slug: 'neon', codes: ['735'], connectorIds: [], patterns: [/\bneon\b/i] },
  { slug: 'nomad', codes: [], connectorIds: [], patterns: [/\bnomad\b/i] }
];

const GENERIC_STATEMENT_MEMOS = new Set([
  'pix', 'ted', 'doc', 'tarifa', 'compra', 'debito', 'credito', 'estorno',
  'pagamento', 'transferencia', 'saldo', 'saldoanterior', 'rendimento', 'iof',
  'juros', 'multa', 'anuidade', 'saque', 'deposito', 'boleto'
]);

export class AccountOwnershipConflictError extends Error {
  constructor({ message, maskedOwnerEmail = null, conflictingBank = null, conflictingAccounts = [], layer = 'openfinance' }) {
    super(message);
    this.name = 'AccountOwnershipConflictError';
    this.status = 409;
    this.code = 'ACCOUNT_ALREADY_LINKED_OTHER_USER';
    this.maskedOwnerEmail = maskedOwnerEmail;
    this.conflictingBank = conflictingBank;
    this.conflictingAccounts = conflictingAccounts;
    this.layer = layer;
  }
}

/**
 * Gera hash SHA-256 determinístico (LGPD-safe) para CPF (11 dígitos) ou CNPJ (14 dígitos).
 */
export function hashHolderDocument(rawDoc) {
  if (!rawDoc) return null;
  const digits = String(rawDoc).replace(/\D/g, '');
  if (digits.length !== 11 && digits.length !== 14) return null;
  if (/^(\d)\1+$/.test(digits)) return null;
  const digest = crypto.createHash('sha256').update(`${DOC_HASH_DOMAIN}${digits}`).digest('hex');
  return `doc:v1:${digest}`;
}

/**
 * Mascara endereço de e-mail preservando privacidade (LGPD) e permitindo que o próprio titular reconheça seu outro cadastro.
 * Ex: "rmassis1@gmail.com" -> "rm***1@gmail.com"
 */
export function maskEmailAddress(email) {
  const clean = String(email || '').trim().toLowerCase();
  const atIdx = clean.indexOf('@');
  if (atIdx <= 0) return null;
  const local = clean.slice(0, atIdx);
  const domain = clean.slice(atIdx + 1);
  if (!domain) return null;
  if (local.length <= 2) {
    return `${local.charAt(0)}***@${domain}`;
  }
  if (local.length <= 4) {
    return `${local.charAt(0)}***${local.slice(-1)}@${domain}`;
  }
  return `${local.slice(0, 2)}***${local.slice(-1)}@${domain}`;
}

function normalizeAsciiSlug(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function normalizeBankCode3(rawCode) {
  if (!rawCode) return null;
  const digits = String(rawCode).replace(/\D/g, '');
  if (!digits || digits.length > 4) return null;
  // OFX frequentemente traz 4 dígitos com zero à esquerda (ex: "0033" -> "033", "0341" -> "341")
  const trimmed = digits.length === 4 && digits.startsWith('0') ? digits.slice(1) : digits;
  if (trimmed.length > 3) return null;
  const padded = trimmed.padStart(3, '0');
  return padded === '000' ? null : padded;
}

/**
 * Resolve chaves canônicas da instituição (ex: ['santander', '033']) a partir de código COMPE, connectorId ou nome.
 */
export function resolveCanonicalBankKeys({ bankCode = null, connectorId = null, bankName = null, transferNumber = null } = {}) {
  const keys = new Set();
  const transferBankPart = transferNumber && String(transferNumber).includes('/')
    ? String(transferNumber).split('/')[0]
    : null;
  const normCode = normalizeBankCode3(transferBankPart) || normalizeBankCode3(bankCode);
  const numConn = Number(connectorId) || null;
  const nameStr = String(bankName || '').trim();

  if (normCode) keys.add(normCode);

  for (const entry of BANK_CANONICAL_CATALOG) {
    const matchByCode = normCode && entry.codes.includes(normCode);
    const matchByConn = numConn && numConn !== 200 && entry.connectorIds.includes(numConn);
    const matchByName = nameStr && entry.patterns.some(rx => rx.test(nameStr));
    if (matchByCode || matchByConn || matchByName) {
      keys.add(entry.slug);
      for (const c of entry.codes) keys.add(c);
    }
  }

  if (keys.size === 0 && nameStr && !/meu\s*pluggy|open\s*finance|outros|carteira/i.test(nameStr)) {
    const fallbackSlug = normalizeAsciiSlug(nameStr).slice(0, 20);
    if (fallbackSlug.length >= 3) keys.add(fallbackSlug);
  }

  return [...keys];
}

/**
 * Normaliza dígitos significativos do número da conta corrente/poupança/investimento.
 * Remove pontuação e zeros à esquerda; exige no mínimo 5 dígitos para nunca colidir com final de cartão (4 dígitos).
 */
export function normalizeSignificantAccountDigits(rawNumber) {
  if (!rawNumber) return null;
  const str = String(rawNumber).trim();
  // Se vier no formato transferNumber "033/2032/00001038596-1", extrai apenas o bloco final da conta
  const acctPart = str.includes('/') ? str.split('/').pop() : str;
  const digits = String(acctPart || '').replace(/\D/g, '').replace(/^0+/, '');
  if (digits.length < 5) return null;
  return digits;
}

function extractLast4CardDigits(rawNumber) {
  if (!rawNumber) return null;
  const digits = String(rawNumber).replace(/\D/g, '');
  if (digits.length < 4) return null;
  return digits.slice(-4);
}

/**
 * Constrói perfil completo de propriedade e fingerprints canônicos para um Item Open Finance (Pluggy).
 */
export function buildPluggyItemOwnershipProfile({ item, pluggyAccounts = [], brand = {}, identityDoc = null, extraDocs = [] }) {
  const docHashes = new Set();
  for (const d of [identityDoc, ...(Array.isArray(extraDocs) ? extraDocs : [])]) {
    const h = hashHolderDocument(d);
    if (h) docHashes.add(h);
  }

  for (const pa of pluggyAccounts || []) {
    const h = hashHolderDocument(pa?.taxNumber);
    if (h) docHashes.add(h);
  }

  const sampleTransfer = (pluggyAccounts || []).map(pa => pa?.bankData?.transferNumber).find(Boolean) || null;
  const institutionKeys = resolveCanonicalBankKeys({
    bankCode: brand?.bankCode,
    connectorId: item?.connector?.id,
    bankName: brand?.bankName || item?.connector?.name,
    transferNumber: sampleTransfer
  });

  const allFingerprints = new Set();
  const fingerprintsByAccountId = new Map();

  for (const pa of pluggyAccounts || []) {
    const paFps = new Set();
    if (pa?.id) {
      paFps.add(`pluggyacct:${String(pa.id).trim().toLowerCase()}`);
    }

    const paBankKeys = resolveCanonicalBankKeys({
      bankCode: brand?.bankCode,
      connectorId: item?.connector?.id,
      bankName: brand?.bankName || pa?.name,
      transferNumber: pa?.bankData?.transferNumber
    });
    const effectiveBankKeys = paBankKeys.length > 0 ? paBankKeys : institutionKeys;

    const isCard = pa?.type === 'CREDIT';
    if (!isCard) {
      const acctDigits =
        normalizeSignificantAccountDigits(pa?.bankData?.transferNumber) ||
        normalizeSignificantAccountDigits(pa?.number);

      if (acctDigits) {
        for (const bk of effectiveBankKeys) {
          paFps.add(`bankacct:${bk}:${acctDigits}`);
          for (const dh of docHashes) {
            paFps.add(`docacct:${dh}:${bk}:${acctDigits}`);
          }
        }
      }
    } else {
      const last4 = extractLast4CardDigits(pa?.number);
      const normCardName = normalizeAsciiSlug(pa?.name);
      if (last4) {
        for (const bk of effectiveBankKeys) {
          for (const dh of docHashes) {
            paFps.add(`doccard:${dh}:${bk}:${last4}`);
          }
          if (normCardName.length >= 5) {
            paFps.add(`cardprod:${bk}:${normCardName}:${last4}`);
          }
        }
      }
    }

    const list = [...paFps];
    for (const fp of list) allFingerprints.add(fp);
    if (pa?.id) fingerprintsByAccountId.set(pa.id, list);
  }

  return {
    holderDocHashes: [...docHashes],
    institutionKeys,
    accountFingerprints: [...allFingerprints],
    fingerprintsByAccountId
  };
}

/**
 * Extrai fingerprints canônicos de uma conta persistida em fiflow_stores (Open Finance ou enriquecida via OFX).
 */
export function buildStoreAccountFingerprints(acc, extraDocHashes = []) {
  if (!acc || typeof acc !== 'object' || acc.isDemo) return [];
  const fps = new Set();

  if (Array.isArray(acc.accountFingerprints)) {
    for (const f of acc.accountFingerprints) {
      if (typeof f === 'string' && f) fps.add(f);
    }
  }

  if (acc.pluggyAccountId) {
    fps.add(`pluggyacct:${String(acc.pluggyAccountId).trim().toLowerCase()}`);
  }

  const bankKeys = resolveCanonicalBankKeys({
    bankCode: acc.ofxBankId || acc.bankCode || null,
    bankName: acc.bank || acc.name || null,
    transferNumber: acc.agency && String(acc.agency).includes('/') ? acc.agency : null
  });

  const isCard = acc.type === 'credit';
  if (!isCard) {
    const acctDigits =
      normalizeSignificantAccountDigits(acc.ofxAcctId) ||
      normalizeSignificantAccountDigits(acc.accountNumber) ||
      (acc.agency && String(acc.agency).includes('/') ? normalizeSignificantAccountDigits(acc.agency) : null);

    if (acctDigits && bankKeys.length > 0) {
      for (const bk of bankKeys) {
        fps.add(`bankacct:${bk}:${acctDigits}`);
        for (const dh of extraDocHashes) {
          fps.add(`docacct:${dh}:${bk}:${acctDigits}`);
        }
      }
    }
  } else {
    const last4 =
      extractLast4CardDigits(acc.lastDigits) ||
      extractLast4CardDigits(acc.ofxAcctId) ||
      extractLast4CardDigits(acc.accountNumber);

    // Só gera fingerprint de cartão por nome+final quando vier de Open Finance ou OFX (evita falso positivo em conta manual genérica)
    if (last4 && bankKeys.length > 0 && (acc.openFinance || acc.ofxAcctId || acc.pluggyAccountId)) {
      const normName = normalizeAsciiSlug(acc.name);
      for (const bk of bankKeys) {
        for (const dh of extraDocHashes) {
          fps.add(`doccard:${dh}:${bk}:${last4}`);
        }
        if (normName.length >= 5) {
          fps.add(`cardprod:${bk}:${normName}:${last4}`);
        }
      }
    }
  }

  return [...fps];
}

/**
 * Gera assinatura determinística de transação bancária real para detecção de duplicidade de extrato OFX/CSV entre cadastros.
 */
export function buildTransactionBatchSignature(tx) {
  if (!tx || typeof tx !== 'object' || tx.isDemo) return null;
  const date = String(tx.date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const absAmt = Math.abs(Number(tx.amount) || 0);
  if (!Number.isFinite(absAmt) || absAmt <= 0) return null;

  const normDesc = normalizeAsciiSlug(tx.description);
  if (normDesc.length < 8 || GENERIC_STATEMENT_MEMOS.has(normDesc)) {
    return null;
  }

  return `txsig:${date}|${absAmt.toFixed(2)}|${normDesc.slice(0, 64)}`;
}

export function normalizeFitidKey(fitid) {
  if (!fitid) return null;
  const clean = String(fitid).trim();
  if (clean.length < 8) return null;
  if (/^0+$/.test(clean)) return null;
  return `fitid:${clean.toLowerCase()}`;
}

async function lookupMaskedOwnerEmail(ownerUserId) {
  if (!ownerUserId) return null;
  try {
    const res = await supabaseAdminAuthRequest(`/admin/users/${encodeURIComponent(ownerUserId)}`);
    if (res.ok) {
      const data = await res.json();
      const email = data?.email || data?.user?.email || null;
      if (email) return maskEmailAddress(email);
    }
  } catch {
    // fallback silencioso
  }
  return null;
}

function buildConflictUserMessage({ bankLabel, maskedOwnerEmail, channel = 'openfinance' }) {
  const ownerHint = maskedOwnerEmail ? ` (${maskedOwnerEmail})` : '';
  const targetLabel = bankLabel ? `A conta ${bankLabel}` : 'Esta conta bancária';
  if (channel === 'import') {
    return `${targetLabel} ou este extrato já está vinculado a outro cadastro no FiFlow${ownerHint}. Por segurança e governança dos dados, não é permitido importar a mesma conta bancária em dois cadastros diferentes. Acesse sua conta principal${ownerHint} ou desconecte a instituição lá antes de prosseguir.`;
  }
  return `${targetLabel} já está conectada a outro cadastro no FiFlow${ownerHint}. Por segurança, a mesma conta bancária não pode ser vinculada a dois e-mails diferentes no sistema. Faça login no cadastro titular${ownerHint} para visualizar seus dados.`;
}

/**
 * CAMADA 1 — Bloqueio Preventivo Pré-Consentimento (antes de abrir OAuth na instituição)
 * Verifica se o CPF/CNPJ informado + instituição selecionada já possui conexão ativa em outro usuário FiFlow.
 */
export async function assertNoPreConnectDocumentConflict(userId, { cpf = null, cnpj = null, connectorId = null, connectorName = null } = {}) {
  const docHashes = [hashHolderDocument(cpf), hashHolderDocument(cnpj)].filter(Boolean);
  if (docHashes.length === 0) return { ok: true };

  const targetBankKeys = new Set(
    resolveCanonicalBankKeys({ connectorId, bankName: connectorName })
  );
  if (targetBankKeys.size === 0) return { ok: true };

  const connRes = await supabaseRequest(
    `/bank_connections?is_active=eq.true&user_id=neq.${encodeURIComponent(userId)}&select=id,user_id,bank_name,bank_code,connector_id,metadata,created_at&order=created_at.asc`
  );
  const otherConns = (connRes.ok ? await connRes.json() : []) || [];

  for (const conn of otherConns) {
    if (!conn?.user_id || String(conn.user_id) === String(userId)) continue;
    const otherDocHashes = Array.isArray(conn.metadata?.holderDocHashes) ? conn.metadata.holderDocHashes : [];
    const hasSameHolderDoc = docHashes.some(dh => otherDocHashes.includes(dh));
    if (!hasSameHolderDoc) continue;

    const otherBankKeys = resolveCanonicalBankKeys({
      bankCode: conn.bank_code,
      connectorId: conn.connector_id,
      bankName: conn.bank_name
    });

    const sameInstitution = otherBankKeys.some(k => targetBankKeys.has(k));
    if (sameInstitution) {
      const maskedOwnerEmail = await lookupMaskedOwnerEmail(conn.user_id);
      const bankLabel = conn.bank_name || connectorName || 'selecionada';
      throw new AccountOwnershipConflictError({
        message: buildConflictUserMessage({ bankLabel, maskedOwnerEmail, channel: 'openfinance' }),
        maskedOwnerEmail,
        conflictingBank: bankLabel,
        conflictingAccounts: [bankLabel],
        layer: 'pre-connect-document'
      });
    }
  }

  return { ok: true, holderDocHashes: docHashes };
}

/**
 * CAMADA 2 — Bloqueio Canônico Pós-Consentimento Open Finance
 * Impede que qualquer conta física ou cartão já ativo em outro usuário seja sincronizado/importado em um segundo cadastro,
 * mesmo quando conectado via MeuPluggy Hub ou novo itemId.
 * Respeita precedência cronológica (First-Owner Precedence): o titular original nunca é bloqueado ao atualizar sua própria conexão.
 */
export async function assertNoCrossUserOpenFinanceConflict(userId, {
  item,
  pluggyAccounts = [],
  brand = {},
  identityDoc = null,
  extraDocs = []
}) {
  const profile = buildPluggyItemOwnershipProfile({
    item,
    pluggyAccounts,
    brand,
    identityDoc,
    extraDocs
  });

  if (profile.accountFingerprints.length === 0) {
    return profile;
  }

  // Consulta conexões e stores para verificar propriedade existente
  const [allConnsRes, otherStoresRes] = await Promise.all([
    supabaseRequest('/bank_connections?is_active=eq.true&select=id,user_id,item_id,bank_name,bank_code,connector_id,metadata,created_at&order=created_at.asc'),
    supabaseRequest(`/fiflow_stores?user_id=neq.${encodeURIComponent(userId)}&select=user_id,updated_at,accounts:data->accounts`)
  ]);

  const allActiveConns = (allConnsRes.ok ? await allConnsRes.json() : []) || [];
  const otherStores = (otherStoresRes.ok ? await otherStoresRes.json() : []) || [];

  // Verifica se o usuário atual já possui conexão mais antiga deste item/instituição (precedência do titular original)
  const myExistingConn = allActiveConns.find(
    c => String(c.user_id) === String(userId) && c.item_id === item?.id
  );
  const myConnCreatedAt = myExistingConn?.created_at ? new Date(myExistingConn.created_at).getTime() : Infinity;

  const candidateFpSet = new Set(profile.accountFingerprints);
  const otherActiveItemIds = new Set();
  const docHashesByOtherUser = new Map();

  // 1. Checar fingerprints já indexados nas conexões ativas de outros usuários
  for (const conn of allActiveConns) {
    if (!conn?.user_id || String(conn.user_id) === String(userId)) continue;
    if (conn.item_id) otherActiveItemIds.add(conn.item_id);

    const otherDocs = Array.isArray(conn.metadata?.holderDocHashes) ? conn.metadata.holderDocHashes : [];
    if (otherDocs.length > 0) {
      const prev = docHashesByOtherUser.get(conn.user_id) || [];
      docHashesByOtherUser.set(conn.user_id, [...new Set([...prev, ...otherDocs])]);
    }

    const connCreatedAt = conn.created_at ? new Date(conn.created_at).getTime() : 0;
    if (myExistingConn && connCreatedAt > myConnCreatedAt) {
      // Caso legado onde o usuário atual é o titular mais antigo: não bloqueia o titular original
      continue;
    }

    const connFps = Array.isArray(conn.metadata?.accountFingerprints) ? conn.metadata.accountFingerprints : [];
    const matched = connFps.filter(fp => candidateFpSet.has(fp));
    if (matched.length > 0) {
      const maskedOwnerEmail = await lookupMaskedOwnerEmail(conn.user_id);
      const bankLabel = brand?.bankName || conn.bank_name || 'selecionada';
      const err = new AccountOwnershipConflictError({
        message: buildConflictUserMessage({ bankLabel, maskedOwnerEmail, channel: 'openfinance' }),
        maskedOwnerEmail,
        conflictingBank: bankLabel,
        conflictingAccounts: (pluggyAccounts || []).map(pa => pa.name || pa.number).filter(Boolean),
        layer: 'openfinance-connection-fingerprint'
      });
      err.otherActiveItemIds = otherActiveItemIds;
      throw err;
    }
  }

  // 2. Checar contra todas as contas ativas persistidas nos stores dos demais usuários (cobre contas Open Finance antigas e contas OFX!)
  const activeConnUsers = new Set(
    allActiveConns.filter(c => String(c.user_id) !== String(userId)).map(c => String(c.user_id))
  );

  for (const row of otherStores) {
    const otherUserId = String(row?.user_id || '');
    if (!otherUserId || otherUserId === String(userId)) continue;

    // Verificar precedência caso o usuário atual já seja o dono original registrado anteriormente
    const otherEarliestConn = allActiveConns.find(c => String(c.user_id) === otherUserId);
    const otherEarliestTime = otherEarliestConn?.created_at ? new Date(otherEarliestConn.created_at).getTime() : Infinity;
    if (myExistingConn && myConnCreatedAt < otherEarliestTime) {
      continue;
    }

    const otherAccs = Array.isArray(row.accounts) ? row.accounts : (Array.isArray(row.data?.accounts) ? row.data.accounts : []);
    const otherDocs = docHashesByOtherUser.get(otherUserId) || [];

    for (const acc of otherAccs) {
      if (!acc || acc.isDemo) continue;
      // Se era uma conta Open Finance cujo usuário já desconectou todas as conexões, ignora conta órfã inativa
      if (acc.openFinance && acc.itemId && !allActiveConns.some(c => String(c.user_id) === otherUserId && c.item_id === acc.itemId)) {
        continue;
      }
      const otherFps = buildStoreAccountFingerprints(acc, otherDocs);
      if (otherFps.some(fp => candidateFpSet.has(fp))) {
        const maskedOwnerEmail = await lookupMaskedOwnerEmail(otherUserId);
        const bankLabel = brand?.bankName || acc.bank || acc.name || 'selecionada';
        const err = new AccountOwnershipConflictError({
          message: buildConflictUserMessage({ bankLabel, maskedOwnerEmail, channel: 'openfinance' }),
          maskedOwnerEmail,
          conflictingBank: bankLabel,
          conflictingAccounts: [acc.name || bankLabel],
          layer: 'openfinance-store-fingerprint'
        });
        err.otherActiveItemIds = otherActiveItemIds;
        throw err;
      }
    }
  }

  return profile;
}

/**
 * CAMADA 3 — Bloqueio em Importação de Extratos OFX / CSV e Persistência de Store (/api/store)
 * Verifica:
 *   1) Fingerprints físicos de contas (<BANKID>/<ACCTID> do OFX, agência/conta ou pluggyAccountId);
 *   2) FITIDs bancários únicos do protocolo OFX;
 *   3) Assinaturas canônicas de lote de transações (data + valor exato + histórico normalizado) para cobrir arquivos CSV sem cabeçalho de conta.
 */
export async function assertNoCrossUserStoreImportConflict(userId, {
  accounts = [],
  transactions = []
} = {}) {
  const candidateAccountFps = new Set();
  const accountLabelByFp = new Map();

  for (const acc of accounts || []) {
    const fps = buildStoreAccountFingerprints(acc);
    for (const fp of fps) {
      candidateAccountFps.add(fp);
      accountLabelByFp.set(fp, acc.bank || acc.name || 'Conta Bancária');
    }
  }

  const candidateFitids = new Set();
  const candidateTxSigs = new Set();
  for (const tx of transactions || []) {
    const fk = normalizeFitidKey(tx?.fitid);
    if (fk) candidateFitids.add(fk);
    const sig = buildTransactionBatchSignature(tx);
    if (sig) candidateTxSigs.add(sig);
  }

  if (candidateAccountFps.size === 0 && candidateFitids.size === 0 && candidateTxSigs.size === 0) {
    return { ok: true };
  }

  // Perf: cache por (candidato + updated_at das outras stores). Save
  // repetido sem mudança de contas/transações e sem outra store mexer
  // não baixa stores alheias inteiras de novo. 1ª vez / mudou algo:
  // projeção mínima via PostgREST (só accounts e, se preciso, transactions),
  // nunca o data completo (categorias/regras/snapshots/etc).
  let sigHash = 0;
  for (const sig of candidateTxSigs) {
    for (let i = 0; i < sig.length; i++) sigHash = ((sigHash * 31) + sig.charCodeAt(i)) | 0;
  }
  let fitidHash = 0;
  for (const fk of candidateFitids) {
    for (let i = 0; i < fk.length; i++) fitidHash = ((fitidHash * 31) + fk.charCodeAt(i)) | 0;
  }
  const candidateKey = [
    [...candidateAccountFps].sort().join(','),
    candidateFitids.size, fitidHash, candidateTxSigs.size, sigHash
  ].join('|');
  const metaRes = await supabaseRequest(
    `/fiflow_stores?user_id=neq.${encodeURIComponent(userId)}&select=user_id,updated_at`
  ).catch(() => null);
  const otherMeta = (metaRes && metaRes.ok ? await metaRes.json().catch(() => []) : []) || [];
  const metaKey = otherMeta.map(r => `${r.user_id}:${r.updated_at || ''}`).sort().join('|');
  const guardCacheKey = `${userId}|${candidateKey}|${metaKey}`;
  if (_storeImportGuardCache.has(guardCacheKey)) return { ok: true, cached: true };

  const needTx = candidateFitids.size > 0 || candidateTxSigs.size > 0;
  const [allConnsRes, otherStoresRes] = await Promise.all([
    supabaseRequest('/bank_connections?is_active=eq.true&select=id,user_id,item_id,bank_name,metadata,created_at&order=created_at.asc'),
    supabaseRequest(`/fiflow_stores?user_id=neq.${encodeURIComponent(userId)}&select=user_id,updated_at,accounts:data->accounts${needTx ? ',transactions:data->transactions' : ''}`)
  ]);

  const allActiveConns = (allConnsRes.ok ? await allConnsRes.json() : []) || [];
  const otherStores = (otherStoresRes.ok ? await otherStoresRes.json() : []) || [];

  const myEarliestConn = allActiveConns.find(c => String(c.user_id) === String(userId));
  const myEarliestTime = myEarliestConn?.created_at ? new Date(myEarliestConn.created_at).getTime() : Infinity;

  // 1. Checar contra fingerprints de bank_connections ativas de outros usuários
  if (candidateAccountFps.size > 0) {
    for (const conn of allActiveConns) {
      if (!conn?.user_id || String(conn.user_id) === String(userId)) continue;
      const connTime = conn.created_at ? new Date(conn.created_at).getTime() : 0;
      if (myEarliestConn && myEarliestTime < connTime) continue;

      const connFps = Array.isArray(conn.metadata?.accountFingerprints) ? conn.metadata.accountFingerprints : [];
      const hitFp = connFps.find(fp => candidateAccountFps.has(fp));
      if (hitFp) {
        const maskedOwnerEmail = await lookupMaskedOwnerEmail(conn.user_id);
        const bankLabel = conn.bank_name || accountLabelByFp.get(hitFp) || 'Conta Bancária';
        throw new AccountOwnershipConflictError({
          message: buildConflictUserMessage({ bankLabel, maskedOwnerEmail, channel: 'import' }),
          maskedOwnerEmail,
          conflictingBank: bankLabel,
          conflictingAccounts: [bankLabel],
          layer: 'import-connection-fingerprint'
        });
      }
    }
  }

  // 2. Checar contra contas e transações de outros usuários em fiflow_stores
  for (const row of otherStores) {
    const otherUserId = String(row?.user_id || '');
    if (!otherUserId || otherUserId === String(userId)) continue;

    const otherEarliestConn = allActiveConns.find(c => String(c.user_id) === otherUserId);
    const otherEarliestTime = otherEarliestConn?.created_at ? new Date(otherEarliestConn.created_at).getTime() : Infinity;
    if (myEarliestConn && myEarliestTime < otherEarliestTime) continue;

    const otherAccs = Array.isArray(row.accounts) ? row.accounts : (Array.isArray(row.data?.accounts) ? row.data.accounts : []);
    const activeOtherAccIds = new Set();

    for (const acc of otherAccs) {
      if (!acc || acc.isDemo) continue;
      if (acc.openFinance && acc.itemId && !allActiveConns.some(c => String(c.user_id) === otherUserId && c.item_id === acc.itemId)) {
        continue;
      }
      activeOtherAccIds.add(acc.id);

      if (candidateAccountFps.size > 0) {
        const otherFps = buildStoreAccountFingerprints(acc);
        const hitFp = otherFps.find(fp => candidateAccountFps.has(fp));
        if (hitFp) {
          const maskedOwnerEmail = await lookupMaskedOwnerEmail(otherUserId);
          const bankLabel = acc.bank || acc.name || accountLabelByFp.get(hitFp) || 'Conta Bancária';
          throw new AccountOwnershipConflictError({
            message: buildConflictUserMessage({ bankLabel, maskedOwnerEmail, channel: 'import' }),
            maskedOwnerEmail,
            conflictingBank: bankLabel,
            conflictingAccounts: [acc.name || bankLabel],
            layer: 'import-account-fingerprint'
          });
        }
      }
    }

    // 3. Checar FITIDs e sobreposição de lote de transações (essencial para extratos CSV sem número da conta)
    if (candidateFitids.size > 0 || candidateTxSigs.size > 0) {
      const otherTxs = Array.isArray(row.transactions) ? row.transactions : (Array.isArray(row.data?.transactions) ? row.data.transactions : []);
      let fitidMatches = 0;
      let txSigMatches = 0;
      let matchedAccId = null;

      for (const otx of otherTxs) {
        if (!otx || otx.isDemo) continue;
        if (otx.accountId && activeOtherAccIds.size > 0 && !activeOtherAccIds.has(otx.accountId)) {
          continue;
        }
        if (candidateFitids.size > 0) {
          const fk = normalizeFitidKey(otx.fitid || otx.pluggyTransactionId);
          if (fk && candidateFitids.has(fk)) {
            fitidMatches++;
            matchedAccId = matchedAccId || otx.accountId;
          }
        }
        if (candidateTxSigs.size > 0) {
          const sig = buildTransactionBatchSignature(otx);
          if (sig && candidateTxSigs.has(sig)) {
            txSigMatches++;
            matchedAccId = matchedAccId || otx.accountId;
          }
        }
        if (fitidMatches >= 2 || txSigMatches >= 3) break;
      }

      // Critério calibrado contra falsos positivos:
      // - Pelo menos 2 FITIDs bancários idênticos (ou 1 FITID longo >= 14 chars), OU
      // - Pelo menos 3 lançamentos distintos (data exata + valor exato em centavos + descrição bancária completa)
      //   (ou 2 lançamentos quando o arquivo inteiro possui apenas 2 lançamentos específicos e 100% batem).
      const singleLongFitidMatch = fitidMatches === 1 && [...candidateFitids].some(k => k.length >= 20);
      const smallExactBatchMatch = candidateTxSigs.size === 2 && txSigMatches === 2;

      if (fitidMatches >= 2 || singleLongFitidMatch || txSigMatches >= 3 || smallExactBatchMatch) {
        const maskedOwnerEmail = await lookupMaskedOwnerEmail(otherUserId);
        const matchedAcc = otherAccs.find(a => a.id === matchedAccId);
        const bankLabel = matchedAcc?.bank || matchedAcc?.name || 'deste extrato';
        throw new AccountOwnershipConflictError({
          message: buildConflictUserMessage({ bankLabel, maskedOwnerEmail, channel: 'import' }),
          maskedOwnerEmail,
          conflictingBank: bankLabel,
          conflictingAccounts: matchedAcc ? [matchedAcc.name] : [],
          layer: 'import-statement-transactions'
        });
      }
    }
  }

  if (_storeImportGuardCache.size >= 64) _storeImportGuardCache.clear();
  _storeImportGuardCache.add(guardCacheKey);
  return { ok: true };
}

const _storeImportGuardCache = new Set();

export class ManualOpenFinanceConflictError extends Error {
  constructor({ message, conflictingBank = null, conflictingAccounts = [] } = {}) {
    super(message);
    this.name = 'ManualOpenFinanceConflictError';
    this.status = 409;
    this.statusCode = 409;
    this.code = 'MANUAL_ACCOUNT_OPENFINANCE_CONFLICT';
    this.conflictingBank = conflictingBank;
    this.conflictingAccounts = conflictingAccounts;
  }
}

export function isManualStoreAccount(acc) {
  return Boolean(acc && !acc.isDemo && !acc.openFinance && !acc.itemId && acc.origem !== 'open_finance');
}

function isOpenFinanceStoreAccount(acc) {
  return Boolean(acc && !acc.isDemo && (acc.openFinance || acc.itemId || acc.origem === 'open_finance'));
}

export function assertNoSameUserManualAccountConflict(
  store,
  { bankCode = null, connectorId = null, bankName = null, pluggyAccounts = [] } = {}
) {
  const manualAccounts = (Array.isArray(store?.accounts) ? store.accounts : []).filter(isManualStoreAccount);
  if (manualAccounts.length === 0) return null;

  const numConn = Number(connectorId) || null;
  const cleanName = String(bankName || '').trim();
  const isGenericHub = numConn === 200 && (!cleanName || /meu\s*pluggy|pluggy|open\s*finance/i.test(cleanName));

  const targetKeys = new Set();
  if (!isGenericHub) {
    for (const k of resolveCanonicalBankKeys({ bankCode, connectorId: numConn, bankName: cleanName })) {
      targetKeys.add(k);
    }
  }

  for (const pa of Array.isArray(pluggyAccounts) ? pluggyAccounts : []) {
    const transferNumber = pa?.bankData?.transferNumber || null;
    for (const k of resolveCanonicalBankKeys({ bankCode, connectorId: numConn, bankName: cleanName, transferNumber })) {
      targetKeys.add(k);
    }
  }

  if (targetKeys.size === 0) return null;

  const conflicting = [];
  for (const acc of manualAccounts) {
    const accKeys = resolveCanonicalBankKeys({
      bankCode: acc.ofxBankId || acc.bankCode || null,
      bankName: acc.bank || acc.institution || ''
    });
    if (accKeys.some((k) => targetKeys.has(k))) {
      conflicting.push(acc);
    }
  }

  if (conflicting.length > 0) {
    const bankLabel = cleanName || conflicting[0].bank || conflicting[0].institution || 'esta instituição';
    const accountNames = conflicting
      .map((a) => a.name || a.nome || a.bank || 'Conta Manual')
      .filter(Boolean)
      .join(', ');
    throw new ManualOpenFinanceConflictError({
      message: `Você já possui conta manual cadastrada para ${bankLabel} (${accountNames}). Para evitar duplicidade de transações, exclua a conta manual antes de conectar esta instituição via Open Finance.`,
      conflictingBank: bankLabel,
      conflictingAccounts: conflicting.map((a) => ({
        id: a.id,
        name: a.name || a.nome || 'Conta Manual',
        bank: a.bank || a.institution || bankLabel
      }))
    });
  }

  return null;
}

export function assertNoSameUserOpenFinanceManualImportConflict(store, { bankCode = null, bankName = null } = {}) {
  const ofAccounts = (Array.isArray(store?.accounts) ? store.accounts : []).filter(isOpenFinanceStoreAccount);
  if (ofAccounts.length === 0) return null;

  const targetKeys = new Set(resolveCanonicalBankKeys({ bankCode, bankName }));
  if (targetKeys.size === 0) return null;

  const conflicting = ofAccounts.filter((acc) => {
    const accKeys = resolveCanonicalBankKeys({
      bankCode: acc.bankCode || acc.ofxBankId || null,
      bankName: acc.bank || acc.institution || ''
    });
    return accKeys.some((k) => targetKeys.has(k));
  });

  if (conflicting.length > 0) {
    const bankLabel = bankName || conflicting[0].bank || conflicting[0].institution || 'esta instituição';
    const err = new Error(
      `A instituição ${bankLabel} já está conectada via Open Finance. Para evitar duplicidade de transações, não é permitido criar ou importar conta manual para um banco já conectado.`
    );
    err.statusCode = 409;
    err.status = 409;
    err.code = 'OPENFINANCE_MANUAL_IMPORT_CONFLICT';
    throw err;
  }

  return null;
}


/**
 * Extrai os dígitos significativos da agência de um branchNumber ("0001") ou de um
 * transferNumber completo ("077/0001/1234567-8" -> "1"). Retorna null quando ausente.
 */
function parseAgencyDigits(rawAgency) {
  if (!rawAgency) return null;
  const str = String(rawAgency).trim();
  const agencyPart = str.includes('/') ? (str.split('/')[1] || '') : str;
  const digits = agencyPart.replace(/\D/g, '').replace(/^0+/, '');
  return digits || null;
}

const STRONG_RECONNECT_FINGERPRINT_PREFIXES = ['pluggyacct:', 'bankacct:', 'docacct:', 'doccard:'];
const KNOWN_STORE_ACCOUNT_TYPES = new Set(['checking', 'savings', 'credit']);

/**
 * Dedupe de reconexão do PRÓPRIO usuário (Fase 1 P0, item 6).
 *
 * Quando o banco é reconectado, a Pluggy pode emitir novo itemId/pluggyAccountId para a
 * MESMA conta física. Identificar a conta existente só pelo pluggyAccountId (ou pelo id
 * truncado acc-of-<8 chars>) criava uma conta duplicada no store. Esta função casa a conta
 * que está chegando com uma conta Open Finance já existente do mesmo usuário pelos
 * fingerprints canônicos físicos:
 *   - conta bancária: bankacct/docacct = instituição + número significativo (>= 5 dígitos),
 *     com agência compatível quando os dois lados informam agência;
 *   - cartão: doccard = titular (hash) + instituição + final, ou cardprod = instituição +
 *     nome do produto + final (mesmos fingerprints já usados contra outros usuários).
 *
 * Segurança contra fundir contas distintas legítimas:
 *   - só considera contas Open Finance do próprio store (manual/OFX nunca é fundida aqui;
 *     o conflito manual x Open Finance continua bloqueado por
 *     assertNoSameUserManualAccountConflict);
 *   - tipo incompatível (checking x savings x credit) nunca casa;
 *   - agência divergente (ambas informadas) nunca casa;
 *   - final de cartão sozinho (sem titular nem produto) nunca casa;
 *   - se o melhor match disponível for fraco (cardprod) e houver mais de uma candidata,
 *     retorna { ambiguous: true, account: null } para o chamador NÃO fundir e registrar;
 *   - se houver mais de uma candidata com match forte, são duplicatas legadas da mesma
 *     conta física: reutiliza a primeira (a mais antiga no store), sem apagar/migrar as
 *     demais, e devolve candidateIds para registro e futura migração assistida.
 *
 * Não altera dados: apenas resolve qual conta existente deve ser reutilizada/atualizada.
 */
export function findSameUserOpenFinanceAccountMatch(accounts, {
  pluggyAccount = null,
  accountType = null,
  incomingFingerprints = [],
  excludeAccountIds = null
} = {}) {
  const incoming = new Set(
    (Array.isArray(incomingFingerprints) ? incomingFingerprints : [])
      .filter((fp) => typeof fp === 'string' && fp)
  );
  if (incoming.size === 0 || !Array.isArray(accounts)) return null;

  const excluded = excludeAccountIds instanceof Set
    ? excludeAccountIds
    : new Set(Array.isArray(excludeAccountIds) ? excludeAccountIds : []);
  const incomingAgency = parseAgencyDigits(
    pluggyAccount?.branchNumber || pluggyAccount?.bankData?.transferNumber || null
  );
  const isCard = accountType === 'credit' || pluggyAccount?.type === 'CREDIT';

  const candidates = [];
  accounts.forEach((acc, index) => {
    if (!acc || acc.isDemo || excluded.has(acc.id)) return;
    if (!isOpenFinanceStoreAccount(acc)) return;
    if (
      KNOWN_STORE_ACCOUNT_TYPES.has(accountType) &&
      KNOWN_STORE_ACCOUNT_TYPES.has(acc.type) &&
      acc.type !== accountType
    ) return;
    if (!isCard && incomingAgency) {
      const existingAgency = parseAgencyDigits(acc.agency || null);
      if (existingAgency && existingAgency !== incomingAgency) return;
    }

    // Sem extraDocHashes de propósito: docacct/doccard só casam se o hash do titular já
    // estava persistido na conta existente (passar o hash que está chegando tornaria o
    // match circular e reduziria doccard a instituição+final).
    const matched = buildStoreAccountFingerprints(acc).filter((fp) => incoming.has(fp));
    if (matched.length === 0) return;

    const strong = matched.filter((fp) =>
      STRONG_RECONNECT_FINGERPRINT_PREFIXES.some((prefix) => fp.startsWith(prefix))
    );
    const weak = matched.filter((fp) => fp.startsWith('cardprod:'));
    if (strong.length === 0 && weak.length === 0) return;

    candidates.push({
      account: acc,
      index,
      tier: strong.length > 0 ? 2 : 1,
      matchedBy: [...new Set(matched.map((fp) => fp.split(':')[0]))]
    });
  });

  if (candidates.length === 0) return null;

  const bestTier = Math.max(...candidates.map((c) => c.tier));
  const best = candidates.filter((c) => c.tier === bestTier);
  const candidateIds = candidates.map((c) => c.account.id);

  if (best.length > 1 && bestTier === 1) {
    return { account: null, index: -1, matchedBy: best[0].matchedBy, candidateIds, ambiguous: true };
  }

  return {
    account: best[0].account,
    index: best[0].index,
    matchedBy: best[0].matchedBy,
    candidateIds,
    ambiguous: false
  };
}
