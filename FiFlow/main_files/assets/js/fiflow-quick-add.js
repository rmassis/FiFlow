// assets/js/fiflow-quick-add.js — "Adicionar rápido" em linguagem natural
// (P1 Organizze→FiFlow, 28/12/2026).
//
// Fonte ÚNICA e pura do parser determinístico de valor em BRL e de frases
// curtas de lançamento ("almoço 45", "recebi 3000 salário", "uber 32,90 no
// cartão"). Compartilhada por:
//   - browser: window.FiFlowQuickAdd (tela de Transações monta a PRÉVIA e
//     abre o modal de novo lançamento já preenchido — NUNCA salva direto);
//   - Node/CommonJS: testes unitários (require);
//   - backend ESM: api/_lib/copilot-agent.js importa parseBRLAmount como o
//     seu parseBRL (a lógica de valor morava lá; foi extraída para cá sem
//     duplicar — o Copiloto delega a este módulo).
//
// Sem DOM, sem rede, sem estado. A sugestão de categoria NÃO mora aqui:
// quem chama injeta options.suggestCategory (no cliente, o motor existente
// FiFlowCategorization.classifyTransaction com as regras do usuário), para
// não existir segunda lógica de categorização divergente. As regexes são
// flexíveis a acento e rodam sobre o texto ORIGINAL, para a descrição
// manter os acentos que o usuário digitou ("almoço", não "almoco").
(function (global) {
  'use strict';

  function normalizeText(s = '') {
    return String(s || '').toLowerCase().normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
  }

  const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

  // Extração de valor BRL — algoritmo idêntico ao parseBRL que vivia em
  // api/_lib/copilot-agent.js (extraído na P1, sem mudança de comportamento):
  // aceita "3000", "32,90", "32.90", "1.234,56" e "R$ 1.234,56".
  function parseBRLAmount(raw) {
    const m = String(raw || '').replace(/\s/g, '').match(/(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/);
    if (!m) return null;
    const n = Number(m[1].replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(n) ? round2(n) : null;
  }

  // Localiza o PRIMEIRO valor monetário no texto original (para poder
  // removê-lo da descrição). Não casa número seguido de "/" (data 12/01).
  const AMOUNT_RE = /(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)(?![\d/])/i;

  function findAmount(text) {
    const m = String(text || '').match(AMOUNT_RE);
    if (!m) return null;
    const amount = parseBRLAmount(m[1]);
    if (amount == null) return null;
    return { amount, index: m.index, length: m[0].length };
  }

  // Forma de pagamento citada na frase: vira dica de conta (cartão de
  // crédito x conta/débito), nunca uma conta inventada.
  const ACCOUNT_HINT_RE = /\b(?:no|na|pelo|pela|via|com)\s+(cart[aã]o\s+de\s+cr[eé]dito|cart[aã]o|cr[eé]dito|d[eé]bito|pix|conta)\b/i;

  function detectAccountHint(text) {
    const m = String(text || '').match(ACCOUNT_HINT_RE);
    if (!m) return { hint: null, phrase: null, index: -1 };
    const isCredit = /cart|cr[eé]dito/i.test(m[1]);
    return { hint: isCredit ? 'credit' : 'debit', phrase: m[0], index: m.index };
  }

  // Verbos/palavras que marcam RECEITA. Sem nenhum deles, a frase curta é
  // despesa (é o caso de uso dominante: "almoço 45", "uber 32,90").
  const INCOME_RE = /\b(recebi|recebeu|recebemos|ganhei|ganhou|entrou|caiu|sal[aá]rio|pr[oó]-?labore|rendimentos?|freela(?:ncer)?|comiss[aã]o|reembolso)\b/i;
  const LEADING_VERB_RE = /^(recebi|recebeu|ganhei|ganhou|paguei|gastei|comprei|adicione|adicionar|lance|registre|registrar|anote)\s+/i;
  const LEADING_TYPE_RE = /^(despesa|receita|gasto|entrada)\s+(?:de\s+)?/i;

  function cleanDescription(text) {
    let d = ` ${text} `;
    d = d.replace(/\s+(?:no valor de)\s+/gi, ' ');
    d = d.replace(/\br\$\s*/gi, ' ');
    d = d.replace(/\s+/g, ' ').trim();
    d = d.replace(/^(de|do|da|em|no|na)\s+/i, '').replace(/\s+(de|do|da)$/i, '');
    d = d.replace(/^[\s:;,-]+|[\s:;,.]+$/g, '').trim();
    if (d) d = d.charAt(0).toUpperCase() + d.slice(1);
    return d;
  }

  /**
   * Interpreta uma frase curta de lançamento.
   * @param {string} input  Ex.: "almoço 45", "recebi 3000 salário",
   *                        "uber 32,90 no cartão", "paguei 1.234,56 aluguel"
   * @param {object} [options]
   * @param {function} [options.suggestCategory] ({description,type,amount})
   *                        => nome da categoria sugerida pelas regras
   *                        existentes do usuário (ou null).
   * @returns {{ok:true,type:'income'|'expense',amount:number,description:string,
   *            category:string|null,accountHint:'credit'|'debit'|null,raw:string}
   *          | {ok:false,error:string,raw:string}}
   * NUNCA lança exceção e NUNCA persiste nada: só monta a prévia.
   */
  function parseQuickAdd(input, options = {}) {
    const raw = String(input || '').trim();
    if (!raw) {
      return { ok: false, error: 'Digite o lançamento, ex.: "almoço 45" ou "recebi 3000 salário".', raw };
    }

    // 1) Forma de pagamento (dica de conta) sai da frase antes do resto.
    const { hint, phrase, index } = detectAccountHint(raw);
    let work = phrase ? `${raw.slice(0, index)} ${raw.slice(index + phrase.length)}` : raw;
    work = work.replace(/\s+/g, ' ').trim();

    // 2) Tipo: receita só com sinal explícito; padrão é despesa.
    let type = INCOME_RE.test(work) ? 'income' : 'expense';
    const typeMatch = work.match(LEADING_TYPE_RE);
    if (typeMatch) {
      type = (typeMatch[1].toLowerCase() === 'receita' || typeMatch[1].toLowerCase() === 'entrada') ? 'income' : 'expense';
      work = work.slice(typeMatch[0].length).trim();
    }

    // 3) Valor é obrigatório: sem valor, erro claro (nada é montado).
    const found = findAmount(work);
    if (!found || !(found.amount > 0)) {
      return {
        ok: false,
        error: 'Não encontrei o valor do lançamento. Inclua o valor na frase, ex.: "almoço 45" ou "uber 32,90".',
        raw
      };
    }
    let rest = `${work.slice(0, found.index)} ${work.slice(found.index + found.length)}`;

    // 4) Descrição: fora o verbo inicial ("recebi", "paguei"...) e o valor.
    rest = rest.replace(LEADING_VERB_RE, '');
    let description = cleanDescription(rest);
    if (!description) description = type === 'income' ? 'Receita' : 'Despesa';

    // 5) Categoria sugerida pelas regras de quem chama (motor existente).
    let category = null;
    if (typeof options.suggestCategory === 'function') {
      try {
        category = options.suggestCategory({ description, type, amount: found.amount }) || null;
      } catch {
        category = null;
      }
    }

    return { ok: true, type, amount: found.amount, description, category, accountHint: hint, raw };
  }

  const api = { normalizeText, parseBRLAmount, findAmount, parseQuickAdd };
  global.FiFlowQuickAdd = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
