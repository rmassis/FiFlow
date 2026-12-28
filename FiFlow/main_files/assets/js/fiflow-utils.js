// assets/js/fiflow-utils.js — Utilitários puros do FiFlow (Fase 1 do
// fatiamento do fiflow-data.js). Sem estado, sem DOM, sem rede: as mesmas
// funções que viviam dentro do fiflow-data.js, agora num módulo próprio
// carregado ANTES dele (o build injeta a tag). O fiflow-data.js mantém
// aliases locais com os mesmos nomes, então nenhum consumidor muda.
(function (global) {
  'use strict';

function formatCount(val) {
  return (Number(val) || 0).toLocaleString('pt-BR');
}

function formatPercent(val) {
  const num = Number(val) || 0;
  return `${num.toFixed(1).replace('.', ',')}%`;
}

function formatDateBR(dateStr) {
  if (!dateStr) return '--/--/----';
  const clean = String(dateStr).slice(0, 10);
  const parts = clean.split('-');
  if (parts.length !== 3) return clean;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function extractMerchantFingerprint(desc) {
  if (!desc) return { tokens: new Set(), collapsed: '', parcela: '' };
  let s = String(desc).toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

  let parcela = '';
  const m = s.match(/PARCELA\s*(\d+)\s*(?:DE|\/)\s*(\d+)/i);
  if (m) parcela = `PARC_${m[1]}_${m[2]}`;

  s = s.replace(/\(?PARCELA.*?\)?/gi, '');
  s = s.replace(/[^A-Z0-9\s]/g, ' ');

  const noise = new Set([
    'SAO', 'PAULO', 'BELO', 'HORIZONTE', 'HORIZONT', 'SAN', 'FRANCISCO',
    'APARECIDA', 'DE', 'GOIANIA', 'BRASIL', 'BRA', 'BR', 'CA', 'EUA', 'USA',
    'LTDA', 'ME', 'EPP', 'CIA', 'S', 'A', 'COMPRA', 'CARTAO', 'DEB', 'MC',
    'PAGTO', 'PAGAMENTO', 'ON', 'LINE', 'ELETRON', 'COBRANCA'
  ]);

  const rawTokens = s.split(/\s+/).filter((w) => w.length > 1 && !noise.has(w));
  const collapsed = rawTokens.join('');
  return { tokens: new Set(rawTokens), collapsed, parcela };
}

function areDuplicateDescriptions(desc1, desc2) {
  if (!desc1 || !desc2) return false;
  if (desc1.trim().toUpperCase() === desc2.trim().toUpperCase()) return true;

  const f1 = extractMerchantFingerprint(desc1);
  const f2 = extractMerchantFingerprint(desc2);

  if (f1.parcela && f2.parcela && f1.parcela !== f2.parcela) return false;

  if (f1.collapsed && f2.collapsed && f1.collapsed === f2.collapsed && f1.collapsed.length >= 4) {
    return true;
  }

  if (f1.collapsed.length >= 6 && f2.collapsed.length >= 6) {
    if (f1.collapsed.includes(f2.collapsed) || f2.collapsed.includes(f1.collapsed)) {
      return true;
    }
  }

  if (f1.tokens.size > 0 && f2.tokens.size > 0) {
    let interCount = 0;
    for (const t of f1.tokens) {
      if (f2.tokens.has(t)) interCount++;
    }
    const unionSize = new Set([...f1.tokens, ...f2.tokens]).size;
    if (interCount >= 2 || (interCount === 1 && [...f1.tokens].some((t) => f2.tokens.has(t) && t.length >= 6))) {
      if (interCount / unionSize >= 0.4) return true;
    }
  }

  return false;
}

  global.FiFlowUtils = {
    formatCount,
    formatPercent,
    formatDateBR,
    escapeHtml,
    extractMerchantFingerprint,
    areDuplicateDescriptions
  };
})(typeof window !== 'undefined' ? window : globalThis);
