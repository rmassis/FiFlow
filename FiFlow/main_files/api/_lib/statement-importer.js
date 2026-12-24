// api/_lib/statement-importer.js
// Motor de importação e conciliação de extratos bancários (OFX e CSV) vinculado por conta no FiFlow

import crypto from 'node:crypto';
import {
  normalizePluggyTransaction,
  areDuplicateDescriptions,
  extractMerchantFingerprint
} from './categorizer.js';
import { assertNoSameUserOpenFinanceManualImportConflict } from './account-ownership-guard.js';

function round2(v) {
  return Math.round((Number(v) || 0) * 100) / 100;
}

function getTodayBrazilISO() {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {}
  return new Date().toISOString().slice(0, 10);
}

function normalizeHeaderText(str) {
  return String(str || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function normalizeDateString(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;

  // YYYYMMDD... (OFX)
  const ofxMatch = s.match(/^(\d{4})(\d{2})(\d{2})/);
  if (ofxMatch) {
    const [, y, m, d] = ofxMatch;
    if (Number(m) >= 1 && Number(m) <= 12 && Number(d) >= 1 && Number(d) <= 31) {
      return `${y}-${m}-${d}`;
    }
  }

  // YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (isoMatch) {
    const y = isoMatch[1];
    const m = isoMatch[2].padStart(2, '0');
    const d = isoMatch[3].padStart(2, '0');
    if (Number(m) >= 1 && Number(m) <= 12 && Number(d) >= 1 && Number(d) <= 31) {
      return `${y}-${m}-${d}`;
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD/MM/YY
  const brMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/);
  if (brMatch) {
    const d = brMatch[1].padStart(2, '0');
    const m = brMatch[2].padStart(2, '0');
    const rawY = brMatch[3];
    const y = rawY.length === 2 ? `20${rawY}` : rawY;
    if (Number(m) >= 1 && Number(m) <= 12 && Number(d) >= 1 && Number(d) <= 31) {
      return `${y}-${m}-${d}`;
    }
  }

  return null;
}

function parseMoneyValue(raw) {
  let s = String(raw ?? '').trim();
  if (!s) return null;

  let negativeByParen = false;
  if (/^\(.*\)$/.test(s)) {
    negativeByParen = true;
    s = s.slice(1, -1).trim();
  }

  s = s.replace(/R\$/gi, '').replace(/[\s\u00A0]/g, '');
  if (!s || s === '-' || s === '--') return null;

  const hasComma = s.includes(',');
  const hasDot = s.includes('.');

  if (hasComma && hasDot) {
    // O último separador indica a casa decimal
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      s = s.replace(/\./g, '').replace(',', '.');
    } else {
      s = s.replace(/,/g, '');
    }
  } else if (hasComma) {
    s = s.replace(',', '.');
  }

  const num = Number(s);
  if (!Number.isFinite(num)) return null;
  const signed = negativeByParen ? -Math.abs(num) : num;
  return round2(signed);
}

function extractOfxTagValue(block, tagName) {
  const re = new RegExp(`<${tagName}>\\s*([^<\\r\\n]+)`, 'i');
  const m = String(block || '').match(re);
  return m ? m[1].trim() : '';
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function combineDescriptionParts(parts) {
  const cleaned = [];
  for (const raw of parts) {
    const val = decodeHtmlEntities(String(raw || '').replace(/\s+/g, ' ').trim());
    if (!val) continue;
    const upper = val.toUpperCase();
    if (cleaned.some((existing) => existing.toUpperCase() === upper || existing.toUpperCase().includes(upper))) {
      continue;
    }
    cleaned.push(val);
  }
  return cleaned.join(' — ') || 'Movimentação importada';
}

export function parseOfxStatement(rawText) {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  const bankId = extractOfxTagValue(text, 'BANKID').replace(/\D/g, '').slice(0, 6) || null;
  const acctId = extractOfxTagValue(text, 'ACCTID').trim() || null;
  const acctTypeRaw = extractOfxTagValue(text, 'ACCTTYPE').toUpperCase();
  const isCreditCardOfx =
    /CREDITCARDMSGSRSV1|CCSTMTTRNRS/i.test(text) ||
    acctTypeRaw === 'CREDITCARD' ||
    acctTypeRaw === 'CREDIT';

  const balAmtRaw = extractOfxTagValue(text.split(/<LEDGERBAL>/i)[1] || '', 'BALAMT');
  const ledgerBalance = balAmtRaw ? parseMoneyValue(balAmtRaw) : null;

  const blocks = [];
  const blockRegex = /<STMTTRN>([\s\S]*?)(?:<\/STMTTRN>|(?=<STMTTRN>|<\/BANKTRANLIST>|<\/CCSTMTTRNRS>|<LEDGERBAL>|$))/gi;
  let match;
  while ((match = blockRegex.exec(text)) !== null) {
    blocks.push(match[1]);
  }

  const transactions = [];
  let skippedCount = 0;

  for (const block of blocks) {
    const date = normalizeDateString(extractOfxTagValue(block, 'DTPOSTED'));
    const rawAmount = parseMoneyValue(extractOfxTagValue(block, 'TRNAMT'));
    const fitid = extractOfxTagValue(block, 'FITID');
    const trnType = extractOfxTagValue(block, 'TRNTYPE').toUpperCase();
    const name = extractOfxTagValue(block, 'NAME');
    const memo = extractOfxTagValue(block, 'MEMO');
    const description = combineDescriptionParts([name, memo]);

    if (!date || rawAmount === null) {
      skippedCount += 1;
      continue;
    }

    transactions.push({
      date,
      rawAmount,
      fitid,
      trnType,
      description,
      rawCategory: ''
    });
  }

  return {
    format: 'ofx',
    ofxMeta: {
      bankId,
      acctId,
      acctType: acctTypeRaw || (isCreditCardOfx ? 'CREDITCARD' : 'CHECKING'),
      isCreditCardOfx,
      ledgerBalance
    },
    transactions,
    skippedCount
  };
}

function splitDelimitedLine(line, delimiter) {
  const out = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  out.push(current.trim());
  return out;
}

function detectCsvHeaderAndDelimiter(lines) {
  const delimiters = [';', ',', '\t'];
  const maxScan = Math.min(lines.length, 30);

  for (let idx = 0; idx < maxScan; idx += 1) {
    const line = lines[idx];
    if (!line || !line.trim()) continue;

    for (const delimiter of delimiters) {
      const cols = splitDelimitedLine(line, delimiter);
      if (cols.length < 2) continue;
      const normCols = cols.map(normalizeHeaderText);

      const dateIdx = normCols.findIndex((c) =>
        /^(data|dt|date|data lancamento|data do lancamento|data movimentacao|data da compra|data transacao|data operacao)$/.test(c) ||
        c.startsWith('data ')
      );
      const valIdx = normCols.findIndex((c) =>
        /^(valor|value|amount|valor r|valor rs|valor transacao|valor lancamento|quantia)$/.test(c) ||
        c.startsWith('valor ')
      );
      const creditIdx = normCols.findIndex((c) => /^(credito|entrada|receita|creditos|entradas)$/.test(c));
      const debitIdx = normCols.findIndex((c) => /^(debito|saida|despesa|debitos|saidas)$/.test(c));

      if (dateIdx !== -1 && (valIdx !== -1 || creditIdx !== -1 || debitIdx !== -1)) {
        const descIndices = [];
        normCols.forEach((c, i) => {
          if (i === dateIdx || i === valIdx || i === creditIdx || i === debitIdx) return;
          if (/^(historico|descricao|lancamento|estabelecimento|titulo|title|description|memo|detalhes|nome|identificacao|favorecido|observacao)/.test(c)) {
            descIndices.push(i);
          }
        });
        const catIdx = normCols.findIndex((c) => /^(categoria|category|grupo)$/.test(c));
        const typeIdx = normCols.findIndex((c) => /^(tipo|type|natureza|dc|d c)$/.test(c));
        const idIdx = normCols.findIndex((c) => /^(id|fitid|identificador|nsu|documento|doc)$/.test(c));

        return {
          delimiter,
          headerIdx: idx,
          dateIdx,
          valIdx,
          creditIdx,
          debitIdx,
          descIndices,
          catIdx,
          typeIdx,
          idIdx
        };
      }
    }
  }

  return null;
}

export function parseCsvStatement(rawText) {
  const cleanText = String(rawText || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = cleanText.split('\n');
  const layout = detectCsvHeaderAndDelimiter(lines);

  if (!layout) {
    throw new Error('Não foi possível identificar as colunas de Data e Valor no arquivo CSV. Verifique se o cabeçalho contém Data e Valor.');
  }

  const transactions = [];
  let skippedCount = 0;

  for (let i = layout.headerIdx + 1; i < lines.length; i += 1) {
    const rawLine = lines[i];
    if (!rawLine || !rawLine.trim()) continue;

    const cols = splitDelimitedLine(rawLine, layout.delimiter);
    const date = normalizeDateString(cols[layout.dateIdx]);
    if (!date) {
      skippedCount += 1;
      continue;
    }

    let rawAmount = null;
    if (layout.valIdx !== -1) {
      rawAmount = parseMoneyValue(cols[layout.valIdx]);
      if (rawAmount !== null && layout.typeIdx !== -1) {
        const typeText = normalizeHeaderText(cols[layout.typeIdx]);
        if (rawAmount > 0 && /\b(debito|deb|saida|d|compra|pagamento)\b/.test(typeText) && !/\b(pagamento de fatura|credito|entrada|estorno)\b/.test(typeText)) {
          rawAmount = -Math.abs(rawAmount);
        } else if (rawAmount < 0 && /\b(credito|cred|entrada|c)\b/.test(typeText)) {
          rawAmount = Math.abs(rawAmount);
        }
      }
    } else {
      const cr = layout.creditIdx !== -1 ? (parseMoneyValue(cols[layout.creditIdx]) || 0) : 0;
      const db = layout.debitIdx !== -1 ? (parseMoneyValue(cols[layout.debitIdx]) || 0) : 0;
      if (cr !== 0 || db !== 0) {
        rawAmount = round2(Math.abs(cr) - Math.abs(db));
      }
    }

    if (rawAmount === null || Math.abs(rawAmount) < 0.001) {
      skippedCount += 1;
      continue;
    }

    const descParts = layout.descIndices.length > 0
      ? layout.descIndices.map((idx) => cols[idx])
      : cols.filter((_, idx) => idx !== layout.dateIdx && idx !== layout.valIdx && idx !== layout.creditIdx && idx !== layout.debitIdx && idx !== layout.catIdx && idx !== layout.typeIdx);

    const description = combineDescriptionParts(descParts);
    if (/^(saldo anterior|saldo do dia|saldo final|total da fatura)$/i.test(description)) {
      skippedCount += 1;
      continue;
    }

    const rawCategory = layout.catIdx !== -1 ? String(cols[layout.catIdx] || '').trim() : '';
    const fitid = layout.idIdx !== -1 ? String(cols[layout.idIdx] || '').trim() : '';

    transactions.push({
      date,
      rawAmount,
      fitid,
      trnType: rawAmount >= 0 ? 'CREDIT' : 'DEBIT',
      description,
      rawCategory
    });
  }

  return {
    format: 'csv',
    ofxMeta: null,
    transactions,
    skippedCount
  };
}

function shouldAutoInvertCreditCardSigns(parsedTxs) {
  const nonPayments = parsedTxs.filter(
    (t) => !/PAGAMENTO\s+(ON\s*LINE|DE\s+FATURA|FATURA|DEBITO\s+AUTOMATICO)|ESTORNO|DEVOLUC/i.test(t.description)
  );
  const sample = nonPayments.length > 0 ? nonPayments : parsedTxs;
  if (sample.length === 0) return false;
  const negCount = sample.filter((t) => t.rawAmount < 0).length;
  return negCount > sample.length / 2;
}

function computeStatementTxHash(accountId, date, amount, description) {
  const fp = extractMerchantFingerprint(description);
  const core = `${accountId}|${date}|${round2(amount).toFixed(2)}|${fp.collapsed || String(description || '').toLowerCase().trim()}`;
  return crypto.createHash('sha1').update(core).digest('hex').slice(0, 12);
}

function resolveTargetAccount(store, { accountId, newAccount, ofxMeta }) {
  const accounts = Array.isArray(store?.accounts) ? store.accounts : [];

  if (accountId && accountId !== '__new__') {
    const existing = accounts.find((a) => a && String(a.id) === String(accountId));
    if (!existing) {
      const err = new Error('Conta de destino não encontrada no seu cadastro.');
      err.statusCode = 400;
      throw err;
    }
    if (existing.openFinance || existing.itemId || existing.origem === 'open_finance') {
      const err = new Error(
        'Contas conectadas via Open Finance sincronizam automaticamente e não aceitam importação manual de extratos, evitando duplicidade de transações.'
      );
      err.statusCode = 400;
      throw err;
    }
    const updatedAcc = { ...existing };
    if (ofxMeta?.bankId && !updatedAcc.ofxBankId) updatedAcc.ofxBankId = ofxMeta.bankId;
    if (ofxMeta?.acctId && !updatedAcc.ofxAcctId) updatedAcc.ofxAcctId = ofxMeta.acctId;
    return { targetAccount: updatedAcc, isNewAccount: false };
  }

  if (accountId === '__new__' && newAccount && typeof newAccount === 'object') {
    const bank = String(newAccount.bank || '').trim();
    const name = String(newAccount.name || '').trim();
    const rawType = String(newAccount.type || 'checking').toLowerCase();
    const type = rawType === 'credit' ? 'credit' : (rawType === 'savings' ? 'savings' : 'checking');
    if (!bank || !name) {
      const err = new Error('Informe o banco e o nome da nova conta manual.');
      err.statusCode = 400;
      throw err;
    }

    assertNoSameUserOpenFinanceManualImportConflict(store, {
      bankCode: ofxMeta?.bankId || null,
      bankName: bank
    });

    const slug = `${bank}-${name}`
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 28);
    const id = `acc-man-${slug}-${Date.now().toString(36).slice(-4)}`;

    const created = {
      id,
      bank,
      name,
      type,
      color: /inter/i.test(bank) ? '#FF7A00' : /nubank/i.test(bank) ? '#820AD1' : /itau/i.test(bank) ? '#EC7000' : '#0C4F41',
      origin: 'manual',
      openFinance: false,
      initialBalance: 0,
      ...(ofxMeta?.bankId ? { ofxBankId: ofxMeta.bankId } : {}),
      ...(ofxMeta?.acctId ? { ofxAcctId: ofxMeta.acctId } : {})
    };
    return { targetAccount: created, isNewAccount: true };
  }

  const err = new Error('Selecione a conta ou cartão de destino para importar o extrato.');
  err.statusCode = 400;
  throw err;
}

export function prepareStatementImport({
  store,
  fileName = '',
  content = '',
  accountId = '',
  newAccount = null,
  invertSigns = false
}) {
  const rawText = String(content || '');
  if (!rawText.trim()) {
    const err = new Error('O arquivo selecionado está vazio.');
    err.statusCode = 400;
    throw err;
  }

  const isOfx = /\.ofx$/i.test(String(fileName)) || /<OFX>|<STMTTRN>/i.test(rawText);
  const parsed = isOfx ? parseOfxStatement(rawText) : parseCsvStatement(rawText);

  if (!parsed.transactions || parsed.transactions.length === 0) {
    const err = new Error('Nenhum lançamento válido foi encontrado no arquivo.');
    err.statusCode = 400;
    throw err;
  }

  const { targetAccount, isNewAccount } = resolveTargetAccount(store, {
    accountId,
    newAccount,
    ofxMeta: parsed.ofxMeta
  });

  const isCredit = targetAccount.type === 'credit' || targetAccount.type === 'CREDIT';
  const autoInvertedCreditSigns = isCredit ? shouldAutoInvertCreditCardSigns(parsed.transactions) : false;

  const existingAccountTxs = (Array.isArray(store?.transactions) ? store.transactions : []).filter(
    (t) => t && !t.isDemo && String(t.accountId) === String(targetAccount.id)
  );
  const existingFitids = new Set(existingAccountTxs.map((t) => String(t.fitid || '').trim()).filter(Boolean));
  const existingHashes = new Set(
    existingAccountTxs.flatMap((t) => [String(t.hash || '').trim(), String(t.dedupeKey || '').trim()]).filter(Boolean)
  );
  const remainingExisting = [...existingAccountTxs];

  const todayIso = getTodayBrazilISO();
  const nowIso = new Date().toISOString();
  const newTransactions = [];
  let duplicateCount = 0;

  let inflowsTotal = 0;
  let outflowsTotal = 0;
  let inflowsCount = 0;
  let outflowsCount = 0;
  let minDate = null;
  let maxDate = null;

  parsed.transactions.forEach((rawTx, idx) => {
    let normalizedAmount = rawTx.rawAmount;
    if (isCredit && autoInvertedCreditSigns) {
      normalizedAmount = round2(-normalizedAmount);
    }
    if (invertSigns) {
      normalizedAmount = round2(-normalizedAmount);
    }

    const hash = computeStatementTxHash(targetAccount.id, rawTx.date, normalizedAmount, rawTx.description);
    const fitid = String(rawTx.fitid || '').trim();

    let isDup = false;
    if (fitid && existingFitids.has(fitid)) {
      isDup = true;
    } else if (existingHashes.has(hash)) {
      isDup = true;
    } else {
      const matchIdx = remainingExisting.findIndex((ex) => {
        if (String(ex.date || '').slice(0, 10) !== rawTx.date) return false;
        if (Math.abs(round2(ex.amount) - normalizedAmount) >= 0.01) return false;
        return areDuplicateDescriptions(ex.description, rawTx.description);
      });
      if (matchIdx !== -1) {
        isDup = true;
        remainingExisting.splice(matchIdx, 1);
      }
    }

    if (isDup) {
      duplicateCount += 1;
      return;
    }

    if (fitid) existingFitids.add(fitid);
    existingHashes.add(hash);

    const isInflow = isCredit ? normalizedAmount < 0 : normalizedAmount >= 0;
    const classified = normalizePluggyTransaction(
      {
        id: `imp-${hash}-${idx}`,
        description: rawTx.description,
        amount: normalizedAmount,
        date: `${rawTx.date}T12:00:00-03:00`,
        type: isInflow ? 'CREDIT' : 'DEBIT',
        category: rawTx.rawCategory || ''
      },
      targetAccount,
      store?.userRules || []
    );

    const excludedFromAnalytics = Boolean(
      classified.isTransfer || classified.cat === 'Investimento / Aplicação'
    );

    const txObj = {
      id: `imp-${isOfx ? 'ofx' : 'csv'}-${hash}-${idx}`,
      accountId: targetAccount.id,
      date: rawTx.date,
      period: rawTx.date.slice(0, 7),
      description: rawTx.description,
      amount: normalizedAmount,
      cat: classified.cat,
      categorySource: classified.categorySource || 'auto',
      isTransfer: Boolean(classified.isTransfer),
      isInvestment: Boolean(classified.isInvestment),
      excludedFromAnalytics,
      origin: isOfx ? 'ofx' : 'csv',
      imported: true,
      openFinance: false,
      operationType: isOfx ? 'OFX_IMPORT' : 'CSV_IMPORT',
      fitid,
      hash,
      dedupeKey: hash,
      status: rawTx.date > todayIso ? 'previsto' : 'efetivado',
      updatedAt: nowIso
    };

    newTransactions.push(txObj);

    if (isInflow) {
      inflowsCount += 1;
      inflowsTotal = round2(inflowsTotal + Math.abs(normalizedAmount));
    } else {
      outflowsCount += 1;
      outflowsTotal = round2(outflowsTotal + Math.abs(normalizedAmount));
    }
    if (!minDate || rawTx.date < minDate) minDate = rawTx.date;
    if (!maxDate || rawTx.date > maxDate) maxDate = rawTx.date;
  });

  return {
    format: parsed.format,
    targetAccount,
    isNewAccount,
    ofxMeta: parsed.ofxMeta,
    autoInvertedCreditSigns,
    totalParsed: parsed.transactions.length,
    newTransactions,
    duplicateCount,
    skippedCount: parsed.skippedCount,
    summary: {
      inflowsTotal,
      outflowsTotal,
      inflowsCount,
      outflowsCount,
      minDate,
      maxDate
    },
    sample: newTransactions.slice(0, 12).map((t) => ({
      date: t.date,
      description: t.description,
      cat: t.cat,
      amount: t.amount,
      isInflow: isCredit ? t.amount < 0 : t.amount >= 0,
      isTransfer: t.isTransfer
    }))
  };
}
