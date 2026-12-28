// api/_lib/store-read-contract.js
// Contrato incremental de leitura do GET /api/store (versão 1).
//
// Compatibilidade total com o legado: sem parâmetros novos, a resposta é
// exatamente a store completa de sempre. Quem optar pelo contrato pode:
//   ?view=summary            -> tudo da store, mas transactions: [] e o
//                               total em _readContract.transactionsTotal
//                               (resumo leve p/ boot, plano e KPIs de contagem)
//   ?txLimit=500             -> transactions fatiada (máx. 1000)
//   ?txCursor=<opaco>        -> continua a fatia anterior; o cursor é
//                               base64url de { v: 1, o: <offset> } e só é
//                               válido junto do _readContract.nextCursor
// A resposta sempre traz _readContract { version, view, transactionsTotal,
// transactionsReturned, nextCursor }. O ETag continua sendo calculado sobre
// o corpo final já contratado, então visões diferentes têm ETags diferentes
// e o 304 legado segue intacto.

export const STORE_READ_CONTRACT_VERSION = 1;
export const STORE_READ_MAX_TX_LIMIT = 1000;
export const STORE_READ_DEFAULT_TX_LIMIT = 500;

export function encodeTxCursor(offset) {
  const o = Math.max(0, Math.trunc(Number(offset) || 0));
  return Buffer.from(JSON.stringify({ v: STORE_READ_CONTRACT_VERSION, o }), 'utf8').toString('base64url');
}

export function decodeTxCursor(cursor) {
  if (cursor === undefined || cursor === null || cursor === '') return 0;
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(String(cursor), 'base64url').toString('utf8'));
  } catch {
    const err = new Error('Cursor de paginação inválido.');
    err.statusCode = 400;
    throw err;
  }
  if (!parsed || parsed.v !== STORE_READ_CONTRACT_VERSION || !Number.isFinite(parsed.o) || parsed.o < 0) {
    const err = new Error('Cursor de paginação inválido.');
    err.statusCode = 400;
    throw err;
  }
  return Math.trunc(parsed.o);
}

export function parseStoreReadQuery(query = {}) {
  const view = query.view === 'summary' ? 'summary' : 'full';
  let txLimit = null;
  if (query.txLimit !== undefined && query.txLimit !== null && query.txLimit !== '') {
    const n = Number(query.txLimit);
    if (Number.isFinite(n) && n > 0) {
      txLimit = Math.min(STORE_READ_MAX_TX_LIMIT, Math.max(1, Math.trunc(n)));
    }
  }
  const txOffset = decodeTxCursor(query.txCursor);
  return { view, txLimit, txOffset };
}

export function applyStoreReadContract(payload, opts = {}) {
  const source = payload && typeof payload === 'object' ? payload : {};
  const all = Array.isArray(source.transactions) ? source.transactions : [];
  const total = all.length;
  const view = opts.view === 'summary' ? 'summary' : 'full';
  if (view === 'summary') {
    return {
      ...source,
      transactions: [],
      _readContract: {
        version: STORE_READ_CONTRACT_VERSION,
        view,
        transactionsTotal: total,
        transactionsReturned: 0,
        nextCursor: null
      }
    };
  }
  if (opts.txLimit) {
    const offset = Math.min(Math.max(0, Math.trunc(opts.txOffset || 0)), total);
    const slice = all.slice(offset, offset + opts.txLimit);
    const end = offset + slice.length;
    return {
      ...source,
      transactions: slice,
      _readContract: {
        version: STORE_READ_CONTRACT_VERSION,
        view,
        transactionsTotal: total,
        transactionsReturned: slice.length,
        nextCursor: end < total ? encodeTxCursor(end) : null
      }
    };
  }
  return {
    ...source,
    _readContract: {
      version: STORE_READ_CONTRACT_VERSION,
      view,
      transactionsTotal: total,
      transactionsReturned: total,
      nextCursor: null
    }
  };
}

// ---- Página relacional (Fase A: paginação no banco) --------------------
// A projeção public.transactions NÃO guarda todos os campos da store
// (status, subcategoria, deletedAt etc.), então ela nunca é servida
// crua: ela define, no BANCO (LIMIT/OFFSET + count), QUAIS lançamentos
// formam a página e em que ordem; os objetos servidos são os da store
// (fidelidade total), localizados pela chave externa. Qualquer erro ou
// divergência cai no fatiamento legado da store JSONB (fallback).
export function storeTxExtKey(tx) {
  if (!tx || typeof tx !== 'object') return null;
  if (tx.pluggyTransactionId) return String(tx.pluggyTransactionId);
  const id = tx.id || tx.hash;
  return id ? `local:${id}` : null;
}

export function resolveRelationalTxPage(storeTransactions, relPage, opts = {}) {
  const all = Array.isArray(storeTransactions) ? storeTransactions : [];
  const fallback = { source: 'store-jsonb-fallback', transactions: null };
  if (!relPage || !Array.isArray(relPage.rows)) return fallback;
  const total = Number(relPage.total);
  if (!Number.isFinite(total) || total !== all.length) return fallback;
  // O espelho relacional exclui soft-deletados/demo: se a store tem
  // algum, os totais/ordem não são comparáveis -> legado.
  if (all.some((t) => t && (t.deletedAt || t.isDemo))) return fallback;
  const byKey = new Map();
  for (const tx of all) {
    const k = storeTxExtKey(tx);
    if (k && !byKey.has(k)) byKey.set(k, tx);
  }
  const page = [];
  for (const row of relPage.rows) {
    const key = row?.pluggy_transaction_id ? String(row.pluggy_transaction_id) : null;
    const tx = key ? byKey.get(key) : null;
    if (!tx) return fallback;
    page.push(tx);
  }
  const offset = Math.max(0, Math.trunc(opts.txOffset || 0));
  const expected = Math.max(0, Math.min(Number(opts.txLimit) || 0, total - offset));
  if (page.length !== expected) return fallback;
  return { source: 'relational-db-page', transactions: page };
}

export function applyStoreReadContractWithSource(payload, opts = {}, source = 'store') {
  const out = applyStoreReadContract(payload, opts);
  out._readContract = { ...out._readContract, source };
  return out;
}
