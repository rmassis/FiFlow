// api/_lib/copilot-agent.js
// Copiloto agente do FiFlow: entende pedido em pt-BR, consulta os dados do
// usuário autenticado, propõe ação com prévia exata e só executa escrita
// após confirmação na interface. Motor determinístico (funciona sem chave
// de IA externa); IA generativa, quando existir, só interpreta/redige —
// nunca executa direto. Toda escrita é auditável, idempotente e tem
// desfazer quando aplicável. Nenhum ID/valor vindo do cliente/modelo é
// confiado sem revalidação no servidor sobre a store do próprio usuário.

import { selectors, insights, buildCanonicalModel, canonicalPeriod, selectFourViews } from './canonical-model.js';
import safeOps from '../../assets/js/fiflow-safe-operations.js';
import quickAdd from '../../assets/js/fiflow-quick-add.js';
import { buildMerchantResidue, cachedSuggestions, AI_AUTO_THRESHOLD, AI_SUGGEST_THRESHOLD } from './ai-categorization.js';
import { buildOrganizationEvidence, renderOrganizationAnomalies, renderAttentionToday } from './skill-organizacao.js';
import { reconcileTransactions } from './reconciliation-engine.js';
import { todayInSaoPaulo } from './financial-model.js';

export const COPILOT_WRITE_TOOLS = new Set([
  'recategorize_pattern', 'create_rule', 'delete_rule', 'set_budget',
  'create_category', 'create_bill', 'update_bill_status',
  'create_transaction', 'soft_delete_transaction', 'create_goal', 'organize_safe_batch',
  'update_transaction', 'duplicate_transaction', 'split_transaction', 'restore_transaction',
  'update_bill', 'delete_bill', 'update_goal', 'delete_goal', 'rename_category', 'delete_category',
  'remember_preference', 'forget_preference', 'composite_action', 'apply_structural_nature'
]);

const PENDING_TTL_MS = 15 * 60 * 1000;
const MAX_PENDING = 20;
const MAX_AUDIT = 200;
const RATE_LIMIT_PER_MIN = 30;

export function normalizeText(s = '') {
  return String(s || '').toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
}
const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const fmtBRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const formatBRL = (v) => fmtBRL.format(Number(v) || 0);
export const formatPctBR = (v, { signed = false } = {}) => { const n = Number(v) || 0; const t = n.toFixed(1).replace('.', ','); return `${signed && n > 0 ? '+' : ''}${t}%`; };
const clone = (v) => JSON.parse(JSON.stringify(v ?? null));

function hashCanonical(value) {
  const text = JSON.stringify(value);
  let h1 = 0x811c9dc5; let h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    h1 ^= text.charCodeAt(i); h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ text.charCodeAt(i), 0x85ebca6b) >>> 0;
  }
  return `cp-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

// P1 (28/12/2026): a lógica pura de valor BRL foi extraída para o módulo
// compartilhado assets/js/fiflow-quick-add.js (mesma fonte do "Adicionar
// rápido" do navegador). parseBRL continua exportado daqui, delegando —
// sem duplicar lógica divergente.
export const parseBRL = quickAdd.parseBRLAmount;

function parseDateBR(raw) {
  const s = String(raw || '').trim();
  let m = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
  if (m) {
    const y = m[3] ? (m[3].length === 2 ? `20${m[3]}` : m[3]) : String(new Date().getUTCFullYear());
    return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return null;
}
const fmtDate = (iso) => {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
};
const quoted = (text) => {
  const out = [];
  const re = /["“”']([^"“”']{1,120})["“”']/g;
  let m; while ((m = re.exec(text))) out.push(m[1].trim());
  return out;
};

const FORBIDDEN_RE = /\b(pague|pagar)\b.*\b(boleto|banco|fatura no banco)\b|conect\w*.*\b(banco|open finance)\b|desconect\w*.*\b(banco|open finance)\b|\bsenha\b|\b2fa\b|dois fatores|\bplano\b.*\b(assinar|cancelar|trocar|mudar)\b|cobran[çc]a do plano/;
const WRITE_HINT_RE = /\b(recategoriz\w*|crie|criar|apague|exclua|excluir|defina|definir|ajuste|ajustar|altere|alterar|edite|editar|corrija|corrigir|mude|mudar|troque|trocar|marque|marcar|cadastre|cadastrar|registre|registrar|lance|lan[çc]ar|identifique|identificar|organize|mova|mover|adicione|adicionar|reabra|reabrir|duplique|duplicar|divida|dividir|restaure|restaurar|renomeie|renomear|adicione|some|subtraia|quite|paguei|recebi|confirme|confirmar|cancele|desfaca|desfazer)\b/;


const cleanTerm=(v='')=>String(v).trim().replace(/^["“”']|["“”']$/g,'').replace(/\s+(por favor|pra mim|para mim)$/i,'').trim();
function selectorFrom(raw){
  const q=quoted(raw); let query=q[0]||'';
  const date=(raw.match(/\b(?:do dia|de|em)\s+(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|\d{4}-\d{2}-\d{2})\b/i)||[])[1];
  const amount=(raw.match(/\bde\s+(?:r\$\s*)?([\d.,]+)\b/i)||[])[1];
  return {query:cleanTerm(query),dateHint:parseDateBR(date),amountHint:amount?parseBRL(amount):null};
}
function unquotedTarget(raw,verbs){
  let m=raw.match(new RegExp(`^(?:${verbs})\\s+(?:o\\s+|a\\s+)?(?:lançamento|lancamento|transação|transacao|compra|despesa|receita)?\\s*(.+?)\\s+(?:para|como|em|de|com|na categoria|para a categoria)\\s+(.+)$`,'i'));
  return m;
}
/** Interpretação determinística. Retorna null quando não reconhece. */
export function parseCopilotIntent(message, allowComposite = true) {
  const raw = String(message || '').trim();
  const text = normalizeText(raw);
  if (!text) return null;
  if (FORBIDDEN_RE.test(text)) return { tool: 'forbidden', args: {} };
  // Prévia completa em sombra: leitura auditável, sem cartão/aplicar.
  // Vence "organizar" para nunca cair no lote que persiste cache/fila.
  if (/\b(previa completa|recategorizacao completa|luna em sombra|ia em sombra|modo sombra|preview[- ]ai[- ]shadow)\b/.test(text)
      || (/\bprevia\b/.test(text) && /\b(sombra|shadow)\b/.test(text))) {
    return { tool: 'ai_shadow_preview', args: {} };
  }
  const q = quoted(raw);
  // Natureza estrutural selecionável: frase com "e" não pode virar tarefa
  // composta nem cair em recategorização comum. A seleção é por termos
  // auditáveis; IDs/digest são recalculados no servidor na prévia.
  if (/\b(natureza estrutural|estrutural parcial|fila estrutural)\b/.test(text) &&
      /\b(aplique|aplicar|aplica|execute|executar|confirme|confirmar)\b/.test(text)) {
    const includeTerms = [];
    const excludeTerms = [];
    if (/pix no credito/.test(text)) includeTerms.push('pix no credito');
    if (/resgate/.test(text)) includeTerms.push('resgate');
    if (/emprestimo|credito liberado/.test(text) && !includeTerms.length) includeTerms.push('emprestimo');
    if (/aplicacao/.test(text) && !/excluindo|sem|fora/.test(text)) includeTerms.push('aplicacao');
    for (const term of q) {
      if (!includeTerms.some((x) => normalizeText(x) === normalizeText(term))) includeTerms.push(term);
    }
    const excludeMatch = text.match(/\b(?:excluindo|sem|fora|nao aplicar(?: em)?)\b\s+(.+)$/);
    if (excludeMatch) {
      for (const part of excludeMatch[1].split(/\s+e\s+|,/)) {
        const term = part.trim().replace(/^(a|o|as|os)\s+/, '');
        if (term) excludeTerms.push(term);
      }
    }
    if (/poupanca/.test(text) && /excluindo|sem|fora|nao/.test(text) &&
        !excludeTerms.some((x) => /poupanca/.test(x))) excludeTerms.push('poupanca');
    return { tool: 'apply_structural_nature', args: { includeTerms, excludeTerms } };
  }
  // Prévias de reconciliação poupança/DARF: leitura, sem cartão/aplicar.
  if (/\b(previa|reconciliacao|reconciliar)\b/.test(text) &&
      /\b(poupanca|darf)\b/.test(text)) {
    const amountMatch = raw.match(/(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/i);
    return { tool: 'structural_reconciliation_preview', args: {
      actualAmount: amountMatch ? parseBRL(amountMatch[1]) : null,
      includeSavings: /poupanca/.test(text) || !/darf/.test(text),
      includeDarf: /darf/.test(text) || !/poupanca/.test(text)
    } };
  }
  if (allowComposite) {
    // Separadores naturais: ';', quebra de linha, 'e depois', 'e também' e
    // o ' e ' comum. Só vira composta se TODAS as partes forem tarefas de
    // escrita reconhecidas — assim 'lembre que prefiro curto e direto' ou
    // 'crie a categoria Casa e Jardim' não são fatiados por engano. Sem
    // isso, pedido composto com ' e ' caía numa tarefa única (ou no modelo
    // livre) e o usuário via prévia em texto, sem cartão/botões.
    const splitCandidates = [
      raw.split(/\s*;\s*|\s*\n+\s*|\s+e depois\s+|\s+e tamb[ée]m\s+|\s+depois\s+|\s+tamb[ée]m\s+/i),
      raw.split(/\s+e\s+/i)
    ];
    for (const candidate of splitCandidates) {
      const parts = candidate.map(x=>x.trim().replace(/^\d+[.)]\s*/, '')).filter(Boolean);
      if (parts.length < 2 || parts.length > 4) continue;
      const steps = parts.map(part => parseCopilotIntent(part, false));
      if (steps.every(st => st && COPILOT_WRITE_TOOLS.has(st.tool) && st.tool !== 'composite_action')) {
        return { tool: 'composite_action', args: { steps: steps.map(st=>({tool:st.tool,args:st.args})) } };
      }
      // Pedido claramente composto (';') com uma parte não reconhecida não
      // pode virar silenciosamente só a primeira tarefa.
      if (candidate === splitCandidates[0] && raw.includes(';')
        && steps.some(st => st && COPILOT_WRITE_TOOLS.has(st.tool))) {
        return { tool: 'needs_clarity', args: { composite: true } };
      }
    }
  }

  // ---- Escrita (sempre vira prévia + confirmação) ----
  let m = raw.match(/^(?:lembre que|guarde (?:esta )?prefer[êe]ncia:?|anote que)\s+(.+)$/i);
  if (m) return { tool: 'remember_preference', args: { text: m[1].trim().replace(/\.$/, '') } };
  if (/apague todas as (minhas )?preferencias|esqueca tudo que voce lembra/.test(text)) return { tool: 'forget_preference', args: { all: true } };
  m = raw.match(/(?:apague|exclua|esque[çc]a)(?: a)? prefer[êe]ncia\s+["“”']([^"“”']+)["“”']/i)
    || raw.match(/^esque[çc]a\s+["“”']([^"“”']+)["“”']$/i);
  if (m) return { tool: 'forget_preference', args: { query: m[1].trim() } };
  if (/o que voce lembra|minhas preferencias|preferencias lembradas|memoria do copiloto/.test(text)) return { tool: 'list_preferences', args: {} };
  if (/\b(organize|organizar|arrume|arrumar|limpe|limpar|corrija|corrigir)\b[^.]{0,50}\b(pendencias|categorizacao|categorias|base|lancamentos)\b|\b(aplique|aplicar)\b[^.]{0,40}\bcategorias seguras\b/.test(text)) {
    return { tool: 'organize_safe_batch', args: {} };
  }

  // Confirmação/cancelamento/desfazer pelo próprio chat (desktop e mobile).
  if (/^(confirmar|confirme|sim|pode executar|executar|aplica|aplicar)$/.test(text)) return {tool:'confirm_latest',args:{}};
  m=text.match(/^confirmar\s+(\d+)$/); if(m) return {tool:'confirm_latest',args:{confirmationText:`CONFIRMAR ${m[1]}`}};
  if (/^(cancelar|cancele|nao executar|não executar)$/.test(text)) return {tool:'cancel_latest',args:{}};
  if (/^(desfazer|desfaca|desfaça|reverter)$/.test(text)) return {tool:'undo_latest',args:{}};
  // Ajustes naturais sem aspas: categoria em lote ou lançamento específico.
  m=raw.match(/^(?:ajuste|ajustar|altere|alterar|edite|editar|corrija|corrigir|mude|mudar|troque|trocar|recategorize|recategorizar|coloque|colocar|ponha)\s+(?:a\s+)?categoria\s+(?:do|da|de|dos|das)?\s*(?:lançamento|lancamento|transação|transacao|compra)?\s*(.+?)\s+para\s+(.+)$/i)
    || raw.match(/^(?:ajuste|altere|edite|corrija|mude|troque|recategorize|coloque)\s+(.+?)\s+(?:na|para a|para)\s+categoria\s+(.+)$/i);
  if(m && !/orçamento|orcamento|regra/i.test(m[1])) {
    const sel=selectorFrom(m[1]); const query=sel.query||cleanTerm(m[1].replace(/\s+(do dia|de|em)\s+\d{1,2}\/\d{1,2}(?:\/\d{2,4})?$/i,''));
    if(sel.dateHint||sel.amountHint) return {tool:'update_transaction',args:{query,dateHint:sel.dateHint,amountHint:sel.amountHint,changes:{category:cleanTerm(m[2])}}};
    return {tool:'recategorize_pattern',args:{pattern:query,category:cleanTerm(m[2]),createRule:true}};
  }
  // Editar campos de um lançamento específico.
  m=raw.match(/^(?:ajuste|altere|edite|corrija|mude|troque)\s+(?:o\s+|a\s+)?(valor|data|descrição|descricao|nome|observação|observacao|nota|status|conta)\s+(?:do|da|de)?\s*(?:lançamento|lancamento|transação|transacao|compra)?\s*(.+?)\s+para\s+(.+)$/i);
  if(m){
    const field=normalizeText(m[1]); const sel=selectorFrom(m[2]); const query=sel.query||cleanTerm(m[2]); const val=cleanTerm(m[3]); const changes={};
    if(field==='valor') changes.amount=parseBRL(val);
    else if(field==='data') changes.date=parseDateBR(val);
    else if(field==='descricao'||field==='nome') changes.description=val;
    else if(field==='observacao'||field==='nota') changes.note=val;
    else if(field==='status') changes.status=/pago|recebido|efetivado/.test(normalizeText(val))?'efetivado':'previsto';
    else if(field==='conta'){ if(!/lançamento|lancamento|transação|transacao/i.test(raw) && !quoted(m[2]).length) return {tool:'update_bill',args:{query:cleanTerm(m[2]),amount:parseBRL(val)}}; changes.accountQuery=val; }
    return {tool:'update_transaction',args:{query,dateHint:sel.dateHint,amountHint:sel.amountHint,changes}};
  }
  m=raw.match(/^(?:marque|marcar)\s+(.+?)\s+como\s+(pago|paga|recebido|recebida|efetivado|efetivada|previsto|prevista|pendente)$/i);
  if(m && !/^a conta\b/i.test(m[1])){const sel=selectorFrom(m[1]);return {tool:'update_transaction',args:{query:sel.query||cleanTerm(m[1].replace(/^(o|a)\s+(lançamento|lancamento|transação|transacao)\s+/i,'')),dateHint:sel.dateHint,amountHint:sel.amountHint,changes:{status:/previsto|pendente/.test(normalizeText(m[2]))?'previsto':'efetivado'}}}}
  m=raw.match(/^(?:duplique|duplicar|copie|copiar)\s+(?:o\s+|a\s+)?(?:lançamento|lancamento|transação|transacao)?\s*(.+)$/i);
  if(m){const sel=selectorFrom(m[1]);return {tool:'duplicate_transaction',args:{query:sel.query||cleanTerm(m[1]),dateHint:sel.dateHint,amountHint:sel.amountHint}}}
  m=raw.match(/^(?:divida|dividir)\s+(?:o\s+|a\s+)?(?:lançamento|lancamento|transação|transacao)?\s*(.+?)\s+em\s+(\d+)\s*(?:partes|vezes)?$/i);
  if(m){const sel=selectorFrom(m[1]);return {tool:'split_transaction',args:{query:sel.query||cleanTerm(m[1]),dateHint:sel.dateHint,amountHint:sel.amountHint,parts:Number(m[2])}}}
  m=raw.match(/^(?:restaure|restaurar|recupere|recuperar)\s+(?:o\s+|a\s+)?(?:lançamento|lancamento|transação|transacao)?\s*(.+)$/i);
  if(m){const sel=selectorFrom(m[1]);return {tool:'restore_transaction',args:{query:sel.query||cleanTerm(m[1]),dateHint:sel.dateHint,amountHint:sel.amountHint}}}
  m=raw.match(/^(?:exclua|excluir|apague|remova)\s+(?:o\s+|a\s+)?(?:lançamento|lancamento|transação|transacao|compra)\s+(.+)$/i);
  if(m){const sel=selectorFrom(m[1]);return {tool:'soft_delete_transaction',args:{query:sel.query||cleanTerm(m[1]),dateHint:sel.dateHint,amountHint:sel.amountHint}}}
  // Conta a pagar: editar/excluir/recorrente/recebido.
  m=raw.match(/^(?:cadastre|crie|adicione)\s+(?:uma\s+)?conta\s+(?:recorrente\s+)?(.+?)\s+(?:de\s+)?(?:r\$\s*)?([\d.,]+)(?:\s+(?:todo mês|mensal|recorrente))?(?:\s+com vencimento\s+([\d/.-]+))?$/i);
  if(m && /recorrente|todo mes|mensal/.test(text)) return {tool:'create_bill',args:{description:cleanTerm(m[1]),amount:parseBRL(m[2]),dueDate:parseDateBR(m[3]),recurrence:'mensal'}};
  m=raw.match(/^(?:ajuste|altere|edite|mude|troque)\s+(?:a\s+)?conta\s+(.+?)\s+para\s+(?:r\$\s*)?([\d.,]+)(?:\s+com vencimento\s+([\d/.-]+))?$/i);
  if(m) return {tool:'update_bill',args:{query:cleanTerm(m[1]),amount:parseBRL(m[2]),dueDate:parseDateBR(m[3])}};
  m=raw.match(/^(?:exclua|apague|remova)\s+(?:a\s+)?conta\s+(.+)$/i);
  if(m) return {tool:'delete_bill',args:{query:cleanTerm(m[1])}};
  m=raw.match(/^(?:marque|marcar)\s+(?:a\s+)?conta\s+(.+?)\s+como\s+(paga|recebida|aberta|pendente)$/i);
  if(m) return {tool:'update_bill_status',args:{query:cleanTerm(m[1]),status:/paga|recebida/.test(normalizeText(m[2]))?'paga':'aberta'}};
  // Meta e categoria.
  m=raw.match(/^(?:adicione|some|deposite)\s+(?:r\$\s*)?([\d.,]+)\s+(?:na|à|a)\s+meta\s+(.+)$/i);
  if(m) return {tool:'update_goal',args:{query:cleanTerm(m[2]),addAmount:parseBRL(m[1])}};
  m=raw.match(/^(?:ajuste|altere|edite|mude)\s+(?:a\s+)?meta\s+(.+?)\s+para\s+(?:r\$\s*)?([\d.,]+)$/i);
  if(m) return {tool:'update_goal',args:{query:cleanTerm(m[1]),targetAmount:parseBRL(m[2])}};
  m=raw.match(/^(?:exclua|apague|remova)\s+(?:a\s+)?meta\s+(.+)$/i);
  if(m) return {tool:'delete_goal',args:{query:cleanTerm(m[1])}};
  m=raw.match(/^(?:renomeie|renomear|troque)\s+(?:a\s+)?categoria\s+(.+?)\s+para\s+(.+)$/i);
  if(m) return {tool:'rename_category',args:{query:cleanTerm(m[1]),name:cleanTerm(m[2])}};
  m=raw.match(/^(?:exclua|apague|arquive)\s+(?:a\s+)?categoria\s+(.+)$/i);
  if(m) return {tool:'delete_category',args:{query:cleanTerm(m[1])}};
  m=raw.match(/^(?:adicione|coloque|anote)\s+(?:uma\s+)?observa[çc][ãa]o\s+(?:no|na|em)\s+(.+?)\s+para\s+(.+)$/i);
  if(m){const sel=selectorFrom(m[1]);return {tool:'update_transaction',args:{query:sel.query||cleanTerm(m[1]),dateHint:sel.dateHint,amountHint:sel.amountHint,changes:{note:cleanTerm(m[2])}}}}
  m=raw.match(/^(?:crie|criar|adicione)\s+(?:uma\s+)?regra\s+(.+?)\s+(?:->|→|para)\s+(.+)$/i);
  if(m)return {tool:'create_rule',args:{pattern:cleanTerm(m[1]),category:cleanTerm(m[2])}};
  m = raw.match(/recategoriz\w*\s+(?:todas?\s+)?(?:as\s+)?(?:transa[çc][õo]es\s+)?(?:de\s+)?["“”']([^"“”']+)["“”']\s+para\s+["“”']?([^"“”']+?)["“”']?\s*$/i);
  if (m) return { tool: 'recategorize_pattern', args: { pattern: m[1].trim(), category: m[2].trim(), createRule: true } };
  // Identificar (fila guiada) tem escopo próprio: só os itens da fila que
  // foram contados na pergunta. Recategorizar pelo termo atinge todos.
  m = raw.match(/identifique\s+["“”']([^"“”']+)["“”']\s+como\s+["“”']?([^"“”']+?)["“”']?\s*$/i);
  if (m) return { tool: 'recategorize_pattern', args: { pattern: m[1].trim(), category: m[2].trim(), createRule: true, identification: true } };

  m = raw.match(/(?:crie|criar|adicione)\s+(?:uma\s+)?regra\s+["“”']([^"“”']+)["“”']\s*(?:->|→|para)\s+["“”']?([^"“”']+?)["“”']?\s*$/i);
  if (m) return { tool: 'create_rule', args: { pattern: m[1].trim(), category: m[2].trim() } };

  m = raw.match(/(?:apague|exclua|remova)\s+(?:a\s+)?regra\s+["“”']([^"“”']+)["“”']/i);
  if (m) return { tool: 'delete_rule', args: { pattern: m[1].trim() } };

  m = raw.match(/(?:defina|definir|ajuste|ajustar|crie|criar)\s+(?:o\s+)?or[çc]amento\s+(?:de\s+)?["“”']?(.+?)["“”']?\s+(?:em|para|de)\s+(?:r\$\s*)?([\d.,]+)/i);
  if (m) return { tool: 'set_budget', args: { category: m[1].trim(), monthlyLimit: parseBRL(m[2]) } };

  m = raw.match(/(?:crie|criar|adicione)\s+(?:uma\s+)?categoria\s+["“”']?([^"“”']+?)["“”']?\s*$/i);
  if (m) return { tool: 'create_category', args: { name: m[1].trim() } };

  m = raw.match(/(?:cadastre|cadastrar|crie|criar|adicione)\s+(?:uma\s+)?conta a pagar\s+["“”']?(.+?)["“”']?\s+(?:de\s+)?(?:r\$\s*)?([\d.,]+)(?:\s+(?:com\s+)?vencimento\s+(?:em\s+)?([\d/.-]+))?/i);
  if (m) return { tool: 'create_bill', args: { description: m[1].trim(), amount: parseBRL(m[2]), dueDate: parseDateBR(m[3]) } };

  m = raw.match(/marque\s+(?:a\s+)?conta\s+["“”']?(.+?)["“”']?\s+como\s+(paga|aberta|em aberto)/i)
    || raw.match(/(?:reabra|reabrir)\s+(?:a\s+)?conta\s+["“”']?(.+?)["“”']?\s*$/i);
  if (m) return { tool: 'update_bill_status', args: { query: m[1].trim(), status: /paga/i.test(m[2] || '') ? 'paga' : 'aberta' } };

  m = raw.match(/(?:registre|registrar|lance|lan[çc]ar|adicione)\s+(?:uma\s+)?(despesa|receita)\s+(?:de\s+)?(?:r\$\s*)?([\d.,]+)\s+(?:de\s+|em\s+)?["“”']?(.+?)["“”']?(?:\s+na categoria\s+["“”']?([^"“”']+?)["“”']?)?\s*$/i);
  if (m) return { tool: 'create_transaction', args: { type: /receita/i.test(m[1]) ? 'income' : 'expense', amount: parseBRL(m[2]), description: m[3].trim(), category: (m[4] || '').trim() } };

  m = raw.match(/(?:exclua|excluir|apague|remova)\s+(?:o\s+)?lan[çc]amento\s+(?:manual\s+)?["“”']([^"“”']+)["“”']/i);
  if (m) return { tool: 'soft_delete_transaction', args: { query: m[1].trim() } };

  m = raw.match(/(?:crie|criar)\s+(?:uma\s+)?meta\s+["“”']?(.+?)["“”']?\s+(?:de\s+)?(?:r\$\s*)?([\d.,]+)/i);
  if (m) return { tool: 'create_goal', args: { name: m[1].trim(), targetAmount: parseBRL(m[2]) } };

  // ---- Leitura (executa direto) ----
  if (/identificar pessoas|fila de identificacao|quem sao essas pessoas|proxima pessoa para identificar|identifique as pessoas/.test(text)) {
    return { tool: 'identify_next', args: { skipPatterns: q } };
  }
  if (/precisa.*minha atencao|o que.*fazer hoje|plano de acao|prioridades de hoje|atencao hoje/.test(text)) return { tool: 'attention_today', args: {} };
  // Skill Organização/anomalias (invisível): anomalia/organização da base
  // é leitura determinística da skill, não análise livre do modelo.
  if (/\b(anomalias?|fora do lugar|fora do padrao|o que esta estranho|organizacao da (minha )?base|base (esta )?organizada|banco parado|bancos parados|desatualizad\w*)\b/.test(text)) return { tool: 'organization_anomalies', args: {} };
  if (/\b(hist[óo]rico de a[çc][õo]es|o que voc[êe] fez|a[çc][õo]es do copiloto)\b/.test(text)) return { tool: 'history', args: {} };
  if (/\b(relat[óo]rio|exportar|exporta[çc][ãa]o|resumo para o contador)\b/.test(text)) return { tool: 'report', args: {} };
  // Resumo do mês (inclusive pedido longo citando contas/carteira/atenção)
  // é leitura determinística do Painel e vence as demais leituras.
  if (/\bresumo\b[^.]{0,40}\bmes\b|\bresumo\s+mensal\b|\bcomo\s+(esta|estou)\s+(meu\s+)?mes\b|\bvisao\s+geral\s+do\s+mes\b/.test(text)) return { tool: 'summary', args: {} };
  // Interpretiva livre (padrão de vida, onde prestar atenção, análise de
  // hábitos/comportamento) não é leitura conhecida: vai ao modelo (Luna).
  if (/padrao de vida|prestar atencao|pontos? de atencao|o que voce acha|como voce avalia|analis\w+.*\b(vida|habitos?|comportamento|estilo)\b|meu estilo de vida/.test(text)) return null;
  if (/\b(pend[êe]ncias|precisa(m)? de identifica[çc][ãa]o|identificar|radar|organizar)\b/.test(text) && !WRITE_HINT_RE.test(text)) return { tool: 'pendencies', args: {} };
  if (/\b(contas a pagar|vencimentos?|o que vence|contas vencidas|atrasadas)\b/.test(text)) return { tool: 'bills', args: {} };
  if (/\b(or[çc]amentos?|tetos? de gasto|limites? por categoria)\b/.test(text)) return { tool: 'budgets', args: {} };
  // Carteira só com pedido explícito de carteira/saldo das contas.
  if (/\bcarteira\b|\bsaldos?\b[^.]{0,25}\bcontas\b|\bsaldo\s+bancario\b|\bquanto\s+tenho\s+(em|nas|na)\s+contas?\b/.test(text)) return { tool: 'wallet', args: {} };
  if (/\b(categorias e regras|minhas regras|regras de categoriza[çc][ãa]o)\b/.test(text)) return { tool: 'categories_rules', args: {} };
  m = raw.match(/quanto\s+(?:gastei|paguei|recebi)\s+(?:com|de|em)\s+["“”']?(.+?)["“”']?\s*\??$/i)
    || raw.match(/(?:busque|buscar|procure|encontre|mostre)\s+(?:lan[çc]amentos?\s+(?:de\s+)?)?["“”']?(.+?)["“”']?\s*\??$/i);
  if (m && m[1].trim().length >= 2 && !/resumo|m[êe]s|categoria/i.test(m[1])) {
    return { tool: 'search_transactions', args: { query: m[1].trim() } };
  }
  if (/^resumo\b/.test(text) || /\bcomo estou\b/.test(text)) return { tool: 'summary', args: {} };
  if (WRITE_HINT_RE.test(text)) return { tool: 'needs_clarity', args: { quoted: q, message: raw } };
  return null;
}

function ensureCopilotLists(store) {
  if (!Array.isArray(store.copilotActions)) store.copilotActions = [];
  if (!Array.isArray(store.copilotAudit)) store.copilotAudit = [];
  if (!Array.isArray(store.transactions)) store.transactions = [];
  if (!Array.isArray(store.accounts)) store.accounts = [];
  if (!Array.isArray(store.contasPagar)) store.contasPagar = [];
  if (!Array.isArray(store.userRules)) store.userRules = [];
  if (!Array.isArray(store.userCategories)) store.userCategories = [];
  if (!Array.isArray(store.savingsGoals)) store.savingsGoals = [];
  if (!Array.isArray(store.copilotPreferences)) store.copilotPreferences = [];
  if (!store.budgets || typeof store.budgets !== 'object') store.budgets = {};
}
function audit(store, entry) {
  ensureCopilotLists(store);
  store.copilotAudit.unshift({ id: `cpa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, at: new Date().toISOString(), ...entry });
  store.copilotAudit = store.copilotAudit.slice(0, MAX_AUDIT);
}
export function checkCopilotRateLimit(store, now = Date.now()) {
  ensureCopilotLists(store);
  const recent = store.copilotAudit.filter((a) => now - Date.parse(a.at || 0) < 60000).length;
  return recent < RATE_LIMIT_PER_MIN;
}

const isCreditAccount = (acc) => acc && (acc.type === 'credit' || acc.type === 'CREDIT');
function liveTx(store) { return (store.transactions || []).filter((t) => t && !t.deletedAt && !t.isDemo); }
export function isPluggyProtected(tx) {
  return Boolean(tx && (tx.pluggyTransactionId || tx.openFinance === true
    || String(tx.id || '').startsWith('tx-of-') || String(tx.hash || '').startsWith('of-')
    || String(tx.dedupeKey || '').startsWith('of-')));
}

// ---------------- Leitura ----------------
// Fonte única (26/12/2026): toda leitura passa pelo modelo canônico das
// telas (dedupe do Painel + buildNormalizedModel + seletores + Radar).
// Nada de soma própria: transferência interna, pagamento de fatura,
// rendimento, previsto/futuro, tipo de cartão e categorias são decididos
// pelos mesmos seletores do Painel/Radar/Contas a pagar, e os números
// batem com a tela ao centavo e na contagem.
// Fila guiada: uma pessoa por vez. Só lê; escolher categoria gera a prévia
// existente de recategorizar+regra (confirmação e desfazer), nada aplica aqui.
const GENERIC_CATS = new Set(['outros', 'outros recebimentos', 'servicos', 'excepcional', 'identificar', '']);
export function personPattern(description = '') {
  let d = String(description || '').trim();
  d = d.replace(/^(pix|transferencia|transf\.?|ted|doc|deposito|pagamento|recebimento)\b[\s:.-]*/i, '');
  d = d.replace(/^(enviado|recebido|enviada|recebida|para|de)\b[\s:.-]*/i, '');
  d = d.replace(/\s+\d{2}\/\d{2}(\/\d{2,4})?.*$/, '').trim();
  return d.length >= 2 ? d : String(description || '').trim();
}
// Direção canônica do lançamento: compra de cartão de crédito vem com
// valor positivo na store e é DESPESA (mesma regra dos seletores do
// Painel). Usar só o sinal sugeria categoria de receita (PIX Recebido,
// Reembolso...) para gasto de cartão, ex.: pedágio JARAGUA.
export function txDirection(store, t) {
  const acc = (store.accounts || []).find((a) => String(a?.id) === String(t?.accountId)) || null;
  const isCard = typeof selectors.isCreditCardPurchaseTx === 'function'
    ? selectors.isCreditCardPurchaseTx(t, null, acc)
    : isCreditAccount(acc);
  const amount = Number(t?.amount) || 0;
  if (isCard) return amount >= 0 ? 'expense' : 'income';
  return amount >= 0 ? 'income' : 'expense';
}
export function identificationQueue(store, skipPatterns = []) {
  const skip = new Set((skipPatterns || []).map((x) => normalizeText(x)));
  const groups = new Map();
  for (const t of liveTx(store)) {
    if (t.userEditedCat) continue;
    const generic = GENERIC_CATS.has(normalizeText(t.cat || ''));
    const transferLike = /\b(pix|transferencia|ted|doc|deposito)\b/.test(normalizeText(t.description || ''));
    if (!t.needsIdentification && !(generic && transferLike)) continue;
    const pattern = personPattern(t.description || '');
    const key = normalizeText(pattern);
    if (!key || skip.has(key)) continue;
    const g = groups.get(key) || { pattern, items: [], total: 0, income: 0, expense: 0, incomeTotal: 0, expenseTotal: 0, transferLike: false };
    const abs = Math.abs(Number(t.amount) || 0);
    g.items.push(t); g.total = round2(g.total + abs);
    if (transferLike) g.transferLike = true;
    if (txDirection(store, t) === 'income') { g.income += 1; g.incomeTotal = round2(g.incomeTotal + abs); }
    else { g.expense += 1; g.expenseTotal = round2(g.expenseTotal + abs); }
    groups.set(key, g);
  }
  for (const g of groups.values()) g.direction = g.expenseTotal >= g.incomeTotal ? 'expense' : 'income';
  return [...groups.values()].sort((a, b) => b.items.length - a.items.length || b.total - a.total || a.pattern.localeCompare(b.pattern));
}
// Itens que uma recategorização atinge. Na identificação guiada são
// EXATAMENTE os itens contados na fila (mesma contagem/total da pergunta);
// recategorizar pelo termo atinge todos os lançamentos com o termo. Antes
// os dois escopos se misturavam: fila dizia 20/R$ 312 e a prévia 32/R$ 499,20.
export function recategorizeHits(store, args = {}) {
  const q = normalizeText(args.pattern || '');
  if (args.identification) {
    const group = identificationQueue(store).find((g) => normalizeText(g.pattern) === q);
    return group ? group.items : null;
  }
  return liveTx(store).filter((t) => normalizeText(t.description || '').includes(q) && !t.userEditedCat);
}


// Resumo da prévia completa em sombra (preview-ai-shadow). Só formata o
// resultado já calculado: não persiste cache/fila, não cria cartão e não
// aplica nada. Grupos/sugestões/abstenções/reconciliação vêm do motor.
export function formatAiShadowPreview(shadow = {}) {
  const preview = shadow.preview || {};
  const rec = preview.reconciliation || {};
  const groups = Array.isArray(shadow.groups) ? shadow.groups : [];
  const suggested = groups.filter((g) => g?.luna && !g.luna.abstained);
  const abstained = groups.filter((g) => g?.luna?.abstained);
  const bucket = (b) => `${b?.count || 0} lançamento(s) · ${formatBRL(b?.absoluteTotal || 0)}`;
  const groupLine = (g) => `- ${g.displayName}: ${g.count} lançamento(s) · ${formatBRL(g.absoluteTotal || 0)}`;
  const lines = [
    '**Prévia completa em sombra — nada aplicado**',
    '',
    `- Analisados: **${preview.totalAnalyzed || 0}** lançamento(s)`,
    `- Preservados: manual **${preview.preservedManualCategory?.count || 0}** · regra **${preview.preservedRuleCategory?.count || 0}** · inalterados **${preview.unchanged?.count || 0}**`,
    `- Aplicar determinístico validado (não aplicado): **${bucket(preview.apply)}**`,
    `- Sugestões em sombra: **${bucket(preview.suggestions)}**`,
    `- Perguntas de identificação: **${bucket(preview.identificationQuestions)}**`,
    `- Fila estrutural (empréstimo/resgate/aplicação, fora da IA): **${bucket(preview.structuralQueue)}**`,
    '',
    `**Luna em sombra:** ${shadow.candidateGroups || 0} grupo(s) comercial(is) · ${shadow.candidateTx || 0} lançamento(s); resolvidos **${shadow.resolvedGroups || 0}**, abstenções **${shadow.abstainedGroups || 0}**. Pessoas fora da IA: **${shadow.personQueueGroups || 0} grupo(s) · ${shadow.personQueueTx || 0} lançamento(s)**.`
  ];
  if (shadow.skipped) lines.push(`- Luna não consultada (${shadow.skipped}); sugestões acima são só do motor/cache já existente, sem gravar nada novo.`);
  if (suggested.length) {
    lines.push('', '**Sugestões por grupo**');
    for (const g of suggested.slice(0, 10)) {
      lines.push(`${groupLine(g)} → ${g.luna.category} / ${g.luna.subcategory} (${formatPctBR((g.luna.confidence || 0) * 100)})`);
    }
    if (suggested.length > 10) lines.push(`- …e mais ${suggested.length - 10} grupo(s) sugerido(s).`);
  }
  const structuralGroups = Array.isArray(shadow.structuralGroups) ? shadow.structuralGroups : [];
  if (structuralGroups.length) {
    lines.push('', '**Fila estrutural — natureza, não categoria comum**');
    for (const g of structuralGroups.slice(0, 10)) {
      lines.push(`${groupLine(g)} → ${g.structuralLabel || g.structuralNature} (só muda com prévia estrutural e confirmação)`);
    }
    if (structuralGroups.length > 10) lines.push(`- …e mais ${structuralGroups.length - 10} grupo(s) estrutural(is).`);
  }
  if (abstained.length) {
    lines.push('', '**Abstenções comerciais**');
    for (const g of abstained.slice(0, 10)) lines.push(`${groupLine(g)} → sem sugestão segura`);
    if (abstained.length > 10) lines.push(`- …e mais ${abstained.length - 10} grupo(s) sem sugestão segura.`);
  }
  lines.push('', `**Reconciliação:** ${rec.partsCount || 0}/${rec.analyzed || 0} lançamento(s), total assinado ${formatBRL(rec.analyzedSignedTotal || 0)} — ${rec.countMatches && rec.signedMatchesToCent ? 'bate ao centavo' : 'NÃO bate; não aprovar'}. Invariantes: ${shadow.invariants?.ok ? 'ok' : 'verificar'}.`,
    '', 'Não gravei cache nem fila, não criei cartão de aplicar e não alterei categoria nenhuma. Próximo passo é adjudicar os grupos e aprovar o lote exato.');
  return {
    reply: lines.join('\n'),
    data: {
      kind: 'ai_shadow_preview', executed: false, persisted: false,
      candidateGroups: shadow.candidateGroups || 0, candidateTx: shadow.candidateTx || 0,
      resolvedGroups: shadow.resolvedGroups || 0, abstainedGroups: shadow.abstainedGroups || 0,
      personQueueGroups: shadow.personQueueGroups || 0, personQueueTx: shadow.personQueueTx || 0,
      structuralQueueGroups: shadow.structuralQueueGroups || 0, structuralQueueTx: shadow.structuralQueueTx || 0,
      structuralQueue: { count: preview.structuralQueue?.count || 0, absoluteTotal: preview.structuralQueue?.absoluteTotal || 0 },
      apply: { count: preview.apply?.count || 0, absoluteTotal: preview.apply?.absoluteTotal || 0 },
      suggestions: { count: preview.suggestions?.count || 0, absoluteTotal: preview.suggestions?.absoluteTotal || 0 },
      reconciliation: rec, invariantsOk: Boolean(shadow.invariants?.ok),
      baseFingerprint: preview.baseFingerprint || null, previewDigest: preview.previewDigest || null
    }
  };
}

export function formatStructuralReconciliationPreview(preview = {}, args = {}) {
  const savings = preview.savings || {};
  const darf = preview.darf || {};
  const lines = ['**Prévia de reconciliação — nada aplicado**', ''];
  if (args.includeSavings !== false) {
    lines.push(`**Poupança:** aplicação econômica informada ${savings.actualAmount == null ? 'não informada' : formatBRL(savings.actualAmount)}; registrado nas pernas duplicadas ${formatBRL(savings.recordedApplicationTotal || 0)}; econômico detectado ${formatBRL(savings.economicApplicationTotal || 0)}; excesso ${formatBRL(savings.excessRecorded || 0)}${savings.matchesActual == null ? '' : savings.matchesActual ? ' — bate com o valor real informado' : ' — NÃO bate com o valor real informado'}.`);
    for (const group of savings.duplicateGroups || []) {
      lines.push(`- ${fmtDate(group.date)} · ${formatBRL(group.amount)}: ${group.legs.map((leg) => `${leg.accountName} ${formatBRL(leg.amount)} (${leg.description})`).join(' × ')}${group.relatedInflows?.length ? `; entradas relacionadas: ${group.relatedInflows.map((leg) => `${leg.accountName} ${formatBRL(leg.amount)}`).join(', ')}` : ''}.`);
    }
    if (!(savings.duplicateGroups || []).length) lines.push('- Nenhuma perna duplicada de aplicação em poupança detectada.');
    lines.push('- Proposta em prévia: manter uma perna de aplicação por valor e revisar a perna duplicada/sinal invertido e as entradas relacionadas. Não alterei sinal, categoria nem excluí lançamento.');
  }
  if (args.includeDarf !== false) {
    lines.push('', `**DARF:** ${darf.count || 0} lançamento(s) · ${formatBRL(darf.absoluteTotal || 0)}; ${darf.transferFlaggedCount || 0} marcado(s) como transferência.`);
    for (const item of darf.items || []) {
      lines.push(`- ${fmtDate(item.date)} · ${item.description} · ${formatBRL(item.absoluteAmount)}: ${item.currentTreatment} → ${item.proposedCategory}, ${item.proposedTreatment}.`);
    }
    lines.push(`- Impacto se a natureza for aprovada depois: saiu ${formatBRL(darf.impact?.expenseDelta || 0)} a mais; sobrou ${formatBRL(Math.abs(darf.impact?.remainedDelta || 0))} a menos; entrou sem mudança. Nada foi aplicado.`);
  }
  return {
    reply: lines.join('\n'),
    data: { kind: 'structural_reconciliation_preview', executed: false,
      baseFingerprint: preview.baseFingerprint || null,
      savings: { actualAmount: savings.actualAmount ?? null,
        recordedApplicationTotal: savings.recordedApplicationTotal || 0,
        economicApplicationTotal: savings.economicApplicationTotal || 0,
        excessRecorded: savings.excessRecorded || 0,
        duplicateGroupCount: (savings.duplicateGroups || []).length },
      darf: { count: darf.count || 0, absoluteTotal: darf.absoluteTotal || 0,
        transferFlaggedCount: darf.transferFlaggedCount || 0, impact: darf.impact || null } }
  };
}

export function runCopilotRead(store, tool, args = {}) {
  ensureCopilotLists(store);
  const referenceDate = args.referenceDate instanceof Date
    ? args.referenceDate
    : (args.referenceDate ? new Date(args.referenceDate) : undefined);
  const model = buildCanonicalModel(store, referenceDate);
  const period = canonicalPeriod(model, referenceDate);
  const lancamentos = model.lancamentos || [];

  if (tool === 'reconciliation_preview') {
    // Ferramenta interna de leitura: reconciliação produtiva pura sobre a
    // mesma store/modelo, sem mutar categoria, valor ou flags.
    const reconciliation = reconcileTransactions(
      store.transactions || [], store.accounts || [],
      { todaySP: todayInSaoPaulo(referenceDate || new Date()) });
    const s = reconciliation.summary;
    return {
      reply: [`Reconciliação interna (somente leitura): **${s.confirmedTransfers} transferência(s)** confirmada(s), **${s.confirmedBillPairs} pagamento(s) de fatura** fechado(s) por cartão/ciclo, **${s.linkedRefunds} estorno(s)** ligado(s) ao original e **${s.unlinkedRefunds} sem original** compatível.`,
        'Nada foi alterado: pares e ciclos são evidência para as visões internas, não uma edição dos lançamentos.'].join('\n'),
      data: { reconciliation }
    };
  }
  if (tool === 'structural_reconciliation_preview') {
    return formatStructuralReconciliationPreview(
      safeOps.buildStructuralReconciliationPreview(store, args), args);
  }
  if (tool === 'summary') {
    const income = selectors.getReceitaMes(model, period, referenceDate);
    const expense = selectors.getDespesaMes(model, period, referenceDate);
    const net = selectors.getEconomiaMes(model, period, referenceDate);
    // Mesma composição das saídas do Painel: despesa efetivada do período
    // por categoria (transferência/fatura fora, como nos KPIs).
    const byCat = new Map();
    for (const l of lancamentos) {
      if (l.status !== 'efetivado' || l.tipo !== 'despesa' || l.period !== period) continue;
      const cat = l.cat || 'Outros';
      byCat.set(cat, round2((byCat.get(cat) || 0) + (Number(l.valor) || 0)));
    }
    const top = [...byCat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    return {
      reply: [`Resumo de **${period}** (mesmos números do Painel Principal — receita, despesa e economia do mês, só efetivados; transferência entre suas contas e pagamento de fatura não contam como entrada/saída):`,
        `- Entrou: **${formatBRL(income)}**`, `- Saiu: **${formatBRL(expense)}**`,
        `- Sobrou: **${formatBRL(net)}**`,
        top.length ? `- Maiores gastos: ${top.map(([c, v]) => `${c} ${formatBRL(v)}`).join(' · ')}` : '- Sem gastos no período.',
        'Posso detalhar uma categoria, buscar um lançamento ou organizar pendências — é só pedir.'].join('\n'),
      data: {
        period, income, expense, net,
        categories: top.map(([cat, value]) => ({ cat, value })),
        // Fase 3: 4 visões do motor sobre o mesmo modelo canônico
        // (dado estruturado interno; o texto da resposta não muda).
        fourViews: selectFourViews(model)
      }
    };
  }
  if (tool === 'search_transactions') {
    const q = normalizeText(args.query);
    const hits = lancamentos.filter((l) => normalizeText(`${l.descricao || ''} ${l.cat || ''}`).includes(q))
      .sort((a, b) => String(b.data || '').localeCompare(String(a.data || '')));
    const total = round2(hits.reduce((sum, l) => sum + (Number(l.valor) || 0), 0));
    const lines = hits.slice(0, 8).map((l) => `- ${fmtDate(l.data)} · ${l.descricao || '(sem descrição)'} · ${l.cat || 'Outros'} · **${formatBRL(l.valor)}**`);
    return {
      reply: hits.length
        ? [`Encontrei **${hits.length} lançamento(s)** com "${args.query}", total **${formatBRL(total)}** (fonte: Transações):`, ...lines,
          hits.length > 8 ? `- …e mais ${hits.length - 8}.` : '',
          `Quer que eu recategorize esses lançamentos? Peça: recategorize "${args.query}" para "Categoria".`].filter(Boolean).join('\n')
        : `Não encontrei lançamentos com "${args.query}" na sua base (Transações). Confira a grafia ou sincronize suas contas.`,
      data: { count: hits.length, total }
    };
  }
  if (tool === 'bills') {
    // Mesma tela Contas a pagar: ocorrências canônicas do mês corrente
    // (reconciliação de compra/fatura de cartão e projeção sem obrigação
    // real já filtradas) + KPIs do mesmo seletor.
    const billsPeriod = model.today.period;
    const kpis = selectors.selectContasPagarKPIs(model, billsPeriod, referenceDate);
    const occurrences = selectors.getContasPagarOcorrencias(
      model, { periodo: billsPeriod, monthsAhead: 12 }, referenceDate);
    const open = occurrences.filter((o) => o.status === 'aberta' || o.status === 'atrasada');
    const lines = open.slice(0, 8).map((o) => `- ${fmtDate(o.vencimento)} · ${o.descricao} · **${formatBRL(o.valor)}**${o.status === 'atrasada' ? ' · atrasada' : ''}`);
    return {
      reply: open.length
        ? [`Você tem **${kpis.openCount} conta(s) em aberto** em **${billsPeriod}**, total **${formatBRL(kpis.aPagarNoMes)}**${kpis.overdueCount ? `, sendo **${kpis.overdueCount} atrasada(s)** (${formatBRL(kpis.atrasadas)})` : ', nenhuma atrasada'} (mesmos números da tela Contas a pagar):`, ...lines,
          open.length > 8 ? `- …e mais ${open.length - 8}.` : '',
          'Posso marcar uma como paga aqui no FiFlow (não paga no banco) ou cadastrar uma nova.'].filter(Boolean).join('\n')
        : `Nenhuma conta em aberto em **${billsPeriod}** e nenhuma atrasada (mesmos números da tela Contas a pagar). Posso cadastrar uma nova se quiser.`,
      data: {
        period: billsPeriod, open: kpis.openCount, overdue: kpis.overdueCount,
        total: kpis.aPagarNoMes, overdueTotal: kpis.atrasadas, paid: kpis.pago
      }
    };
  }
  if (tool === 'budgets') {
    const spent = new Map();
    for (const l of lancamentos) {
      if (l.status !== 'efetivado' || l.tipo !== 'despesa' || l.period !== period) continue;
      const cat = l.cat || 'Outros';
      spent.set(cat, round2((spent.get(cat) || 0) + (Number(l.valor) || 0)));
    }
    const entries = Object.entries(store.budgets || {});
    const lines = entries.map(([cat, limit]) => {
      const s = round2(spent.get(cat) || 0); const pct = limit > 0 ? (s / limit) * 100 : 0;
      return `- ${cat}: **${formatBRL(s)}** de ${formatBRL(limit)} (${formatPctBR(pct)})`;
    });
    return {
      reply: entries.length
        ? [`Orçamentos de **${period}** (fonte: Orçamentos):`, ...lines, 'Posso ajustar um teto: peça "defina o orçamento de Supermercado em R$ 800".'].join('\n')
        : 'Você ainda não tem orçamentos definidos. Peça, por exemplo: "defina o orçamento de Supermercado em R$ 800" e eu mostro a prévia antes de salvar.',
      data: { count: entries.length, period }
    };
  }
  if (tool === 'wallet') {
    const lines = (model.contas || []).map((c) => {
      const isCard = c.tipo === 'cartao';
      const amount = isCard ? c.faturaAberta : c.saldo;
      return `- ${c.nome || c.bankLabel || 'Conta'} (${c.bankLabel || 'FiFlow'}): **${formatBRL(amount)}**${isCard ? ' · fatura aberta do cartão' : ''}`;
    });
    return { reply: lines.length ? ['Sua carteira (fonte: Minha Carteira):', ...lines].join('\n') : 'Nenhuma conta na carteira ainda. Conecte um banco em Open Finance.', data: { count: lines.length } };
  }
  if (tool === 'pendencies') {
    // Mesmos contadores do Radar Financeiro da tela: grupos para organizar
    // (clusters em categoria genérica acima do limiar do Radar) + alertas
    // que precisam de ação — não a contagem crua de lançamentos. Dispensas
    // e ajustes do Radar vêm do cliente (localStorage) para bater exato.
    const radarOptions = { referenceDate };
    if (Array.isArray(args.radarDismissedIds)) {
      radarOptions.dismissedMap = Object.fromEntries(
        args.radarDismissedIds.slice(0, 2000).map((id) => [String(id), true]));
    }
    if (args.radarSettings && typeof args.radarSettings === 'object') {
      for (const key of ['idleThreshold', 'idleInactivityDays', 'cdiAnnualRate',
        'burnRateLeadDay', 'burnRateThresholdPct', 'duplicateWindowDays',
        'silentIncreaseMinPct', 'silentIncreaseMinDiff', 'cashFlowHorizonDays']) {
        const v = Number(args.radarSettings[key]);
        if (Number.isFinite(v)) radarOptions[key] = v;
      }
    }
    const analysis = insights.runProactiveAnalysis(model, radarOptions);
    const organization = analysis.organizationInsights || [];
    const action = analysis.actionInsights || [];
    const top = organization.slice(0, 8);
    const lines = top.map((ins) => {
      const merchant = ins.metrics?.merchant || ins.title;
      const count = ins.clusterCount || ins.metrics?.count || 0;
      const total = ins.totalAmount ?? ins.metrics?.total ?? 0;
      return `- "${merchant}": ${count} lançamento(s) · **${formatBRL(total)}**`;
    });
    return {
      reply: (organization.length || action.length)
        ? [`No Radar Financeiro há **${organization.length} grupo(s) para organizar** e **${action.length} alerta(s) que precisam de ação** (mesmos contadores da tela; grupo reúne vários lançamentos do mesmo estabelecimento):`,
          ...(lines.length ? ['Maiores grupos para organizar:', ...lines] : []),
          organization.length > 8 ? `- …e mais ${organization.length - 8} grupo(s).` : '',
          'Me diga o que cada um é, ex.: identifique "Nome" como Restaurante — eu mostro a prévia e só aplico com sua confirmação.'].filter(Boolean).join('\n')
        : 'Nada pendente no Radar Financeiro agora: nenhum grupo para organizar e nenhum alerta de ação. Sua base está organizada.',
      data: {
        count: organization.length,
        organization: organization.length,
        action: action.length,
        total: organization.length + action.length,
        groups: top.length
      }
    };
  }
  if (tool === 'categories_rules') {
    const rules = store.userRules || [];
    const lines = rules.slice(0, 10).map((r) => `- "${r.pattern}" → ${r.cat}`);
    return {
      reply: [`Você tem **${rules.length} regra(s)** de categorização e **${(store.userCategories || []).length} categoria(s) personalizada(s)** (fonte: Categorias e regras):`,
        ...lines, rules.length > 10 ? `- …e mais ${rules.length - 10}.` : '',
        'Posso criar ou apagar uma regra com prévia e confirmação.'].filter(Boolean).join('\n'),
      data: { rules: rules.length }
    };
  }

  if (tool === 'list_preferences') {
    const prefs = store.copilotPreferences || [];
    return { reply: prefs.length ? ['**O que eu lembro porque você pediu**', ...prefs.map((x,i)=>`${i+1}. ${x.text}`), '', 'Para apagar: apague a preferência "texto" — eu mostro a prévia e só apago com sua confirmação.'].join('\n') : 'Ainda não guardei nenhuma preferência sua. Peça: lembre que ... e eu mostro a prévia antes de guardar. O contexto de cada conversa fica guardado por 180 dias; peça "minhas conversas" para listar, exportar ou apagar.', data:{count:prefs.length}, interactiveActions: [...(prefs.length?[{type:'send_prompt',label:'Apagar todas as preferências',prompt:'apague todas as minhas preferências'}]:[]),{type:'send_prompt',label:'Minhas conversas',prompt:'minhas conversas'}] };
  }
  if (tool === 'identify_next') {
    const queue = identificationQueue(store, args.skipPatterns || []);
    if (!queue.length) return { reply: 'Nenhuma pessoa aguardando identificação agora. A fila está limpa.', data: { groups: 0 }, interactiveActions: [] };
    const g = queue[0];
    const cats = g.direction === 'income'
      ? (g.transferLike
        ? ['PIX Recebido', 'Transferência Recebida', 'Freelance / Renda Extra', 'Reembolso', 'Aluguel Recebido', 'Presente / Doação']
        : ['Salário', 'Freelance / Renda Extra', 'Reembolso', 'Outros Recebimentos'])
      : (g.transferLike
        ? ['Mesada / Transferência Familiar', 'Apoio Familiar e Idosos', 'Presente / Doação', 'Empréstimo / Financiamento', 'Serviço Doméstico', 'Aluguel']
        : ['Pedágio', 'Transporte', 'Restaurante', 'Mercado', 'Compras', 'Assinaturas']);
    const skipped = [...(args.skipPatterns || []), g.pattern];
    const sample = g.items.slice(0, 3).map((t) => `- ${fmtDate(t.date)} · ${t.description} · **${formatBRL(Math.abs(Number(t.amount) || 0))}**`);
    return {
      reply: [`**Identificar pessoas — uma por vez** (${queue.length} grupo(s) na fila)`, '', `Quem é **"${g.pattern}"**? São ${g.items.length} lançamento(s), total **${formatBRL(g.total)}**.`, ...sample, '', 'Toque numa categoria ou responda: identifique "' + g.pattern + '" como Categoria. Eu mostro a prévia com a regra aprendida e só aplico com sua confirmação; dá para desfazer.'].join('\n'),
      data: { groups: queue.length, pattern: g.pattern, count: g.items.length, total: g.total, direction: g.direction },
      interactiveActions: [...cats.map((c) => ({ type: 'send_prompt', label: c, prompt: `identifique "${g.pattern}" como ${c}` })), { type: 'send_prompt', label: 'Pular esta pessoa', prompt: `identificar pessoas pulando ${skipped.map((x) => `"${x}"`).join(' e ')}` }]
    };
  }
  if (tool === 'attention_today' || tool === 'organization_anomalies') {
    // Skill Organização/anomalias invisível: evidências só dos seletores
    // canônicos; sem alerta de teto gerado, sem auto-aplicar Luna/pessoa/
    // estrutural. Chips contextuais no máximo 3.
    const evidence = buildOrganizationEvidence(store, args);
    const reply = tool === 'attention_today'
      ? renderAttentionToday(evidence, store.copilotPreferences || [])
      : renderOrganizationAnomalies(evidence);
    return {
      reply,
      data: {
        skill: evidence.contract.id, skillVersion: evidence.contract.version,
        period: evidence.period, totals: evidence.totals,
        totalsPartial: evidence.totalsPartial,
        radar: evidence.radar, generic: evidence.generic,
        structuralQueue: evidence.structuralQueue,
        bills: evidence.bills,
        staleBanks: evidence.staleBanks.map((b) => ({ bankName: b.bankName, dataUpdatedAt: b.dataUpdatedAt, reason: b.staleReason })),
        anomalies: evidence.anomalies.map((a) => a.kind)
      },
      interactiveActions: evidence.chips
    };
  }
  if (tool === 'report') {
    const s = runCopilotRead(store, 'summary', args);
    const b = runCopilotRead(store, 'bills', args);
    return { reply: `Relatório rápido do FiFlow:\n\n${s.reply}\n\n${b.reply}\n\nPara o arquivo completo, use a exportação em Configurações (LGPD) ou o pacote em Categorias e regras.`, data: { period } };
  }
  if (tool === 'history') {
    const items = (store.copilotAudit || []).slice(0, 10);
    return {
      reply: items.length
        ? ['Últimas ações do Copiloto:', ...items.map((a) => `- ${fmtDate(a.at)} · ${a.summary || a.tool} · ${a.status}`)].join('\n')
        : 'Ainda não executei nenhuma ação nesta conta. Peça uma tarefa e eu mostro a prévia antes de fazer.',
      data: { count: items.length }
    };
  }
  return { reply: 'Não reconheci essa consulta. Posso resumir o mês, buscar lançamentos, listar contas a pagar, orçamentos, carteira e pendências.', data: {} };
}

// ---------------- Prévia de escrita ----------------

function ambiguous(kind,query,hits,fmt){
 const e=new Error(`Encontrei ${hits.length} ${kind} com "${query}". Toque em uma opção ou refine com data/valor; nada foi alterado.`);
 e.code='AMBIGUOUS'; e.candidates=hits.slice(0,6).map(fmt); return e;
}
export function selectTransaction(store,args={},deleted=false){
 const q=normalizeText(args.query||'');
 let hits=(store.transactions||[]).filter(t=>t&&!t.isDemo&&(deleted?Boolean(t.deletedAt):!t.deletedAt));
 if(args.txId) hits=hits.filter(t=>String(t.id)===String(args.txId));
 else if(q) hits=hits.filter(t=>normalizeText(`${t.description||''} ${t.displayDescription||''}`).includes(q));
 if(args.dateHint) hits=hits.filter(t=>String(t.date||'').slice(0,10)===args.dateHint);
 if(args.amountHint!=null) hits=hits.filter(t=>Math.abs(Math.abs(Number(t.amount)||0)-Number(args.amountHint))<0.005);
 const exact=hits.filter(t=>normalizeText(t.description||'')===q);
 if(exact.length===1) return exact[0];
 if(!hits.length){const e=new Error(`Não encontrei lançamento com "${args.query||''}". Confira o nome ou peça "busque ${args.query||'...'}" para eu listar opções; nada foi alterado.`);e.code='NOT_FOUND';throw e;}
 if(hits.length>1) throw ambiguous('lançamentos',args.query,hits,t=>({id:t.id,label:`${fmtDate(t.date)} · ${t.description} · ${formatBRL(Math.abs(Number(t.amount)||0))}`,prompt:`ajuste o lançamento "${t.description}" do dia ${fmtDate(t.date)}`}));
 return hits[0];
}
function selectOne(list,query,getText,kind){
 const q=normalizeText(query||'');let hits=(list||[]).filter(x=>normalizeText(getText(x)).includes(q));
 const exact=hits.filter(x=>normalizeText(getText(x))===q);if(exact.length===1)return exact[0];
 if(!hits.length){const e=new Error(`Não encontrei ${kind} com "${query}". Nada foi alterado.`);e.code='NOT_FOUND';throw e;}
 if(hits.length>1)throw ambiguous(kind,query,hits,x=>({id:x.id,label:getText(x),prompt:`${kind} "${getText(x)}"`}));
 return hits[0];
}
const txLabel=t=>`${fmtDate(t.date)} · ${t.displayDescription||t.description} · ${t.cat||'Outros'} · ${formatBRL(Math.abs(Number(t.amount)||0))}`;
function relevantSlice(store, tool, args) {
  const q = normalizeText(args.pattern || args.query || '');
  if (tool === 'recategorize_pattern') {
    return (recategorizeHits(store, args) || [])
      .map((t) => [t.id, t.cat, t.deletedAt || '', t.userEditedCat ? 1 : 0]);
  }
  if (tool === 'soft_delete_transaction') {
    return liveTx(store).filter((t) => normalizeText(t.description || '').includes(q))
      .map((t) => [t.id, t.cat, t.deletedAt || '', t.userEditedCat ? 1 : 0]);
  }
  if (tool === 'create_rule' || tool === 'delete_rule') {
    return (store.userRules || []).filter((r) => normalizeText(r.pattern || '').includes(q)).map((r) => [r.id, r.pattern, r.cat]);
  }
  if (tool === 'set_budget') return [[args.category, store.budgets?.[args.category] ?? null]];
  if (tool === 'create_category') return (store.userCategories || []).map((c) => c.nome);
  if (tool === 'create_bill') return (store.contasPagar || []).map((b) => b.id);
  if (tool === 'update_bill_status') {
    return (store.contasPagar || []).filter((b) => normalizeText(b.descricao || '').includes(q))
      .map((b) => [b.id, b.status, b.vencimento, b.valor]);
  }
  if (tool === 'create_transaction') return (store.transactions || []).length;
  if (tool === 'create_goal') return (store.savingsGoals || []).map((g) => g.name);
  // Organizar: o vínculo é o digest da consequência aprovada (itens
  // aplicar idênticos), não a base inteira — metadado derivado fora do
  // lote muda no sync/cache entre prévia e confirmação e gerava falso
  // "dados mudaram" com prévia idêntica.
  if (tool === 'organize_safe_batch') return [args.previewDigest || ''];
  if (tool === 'apply_structural_nature') return [args.structuralDigest || '', ...(args.transactionIds || [])];
  if (tool === 'remember_preference' || tool === 'forget_preference') return (store.copilotPreferences||[]).map(x=>[x.id,x.text]);
  if (tool === 'composite_action') return (args.steps||[]).map(st=>[st.tool, relevantSlice(store, st.tool, st.args||{})]);
  if (['update_transaction','duplicate_transaction','split_transaction','restore_transaction'].includes(tool)) {
    try { const t=selectTransaction(store,args,tool==='restore_transaction'); return [[t.id,t.description,t.displayDescription||'',t.cat,t.amount,t.date,t.status,t.accountId,t.note||'',t.deletedAt||'']]; } catch { return ['missing',args.query]; }
  }
  if (['update_bill','delete_bill'].includes(tool)) return (store.contasPagar||[]).filter(b=>normalizeText(b.descricao||'').includes(q)).map(b=>[b.id,b.descricao,b.valor,b.vencimento,b.status]);
  if (['update_goal','delete_goal'].includes(tool)) return (store.savingsGoals||[]).filter(g=>normalizeText(g.name||'').includes(q)).map(g=>[g.id,g.name,g.target,g.current]);
  if (['rename_category','delete_category'].includes(tool)) return [liveTx(store).filter(t=>normalizeText(t.cat||'')===q).length,(store.userCategories||[]).map(c=>c.nome),store.budgets?.[args.query]??null];
  return [];
}

export function buildCopilotPreview(store, tool, args = {}) {
  ensureCopilotLists(store);
  if (!COPILOT_WRITE_TOOLS.has(tool)) throw Object.assign(new Error('Ferramenta de escrita desconhecida.'), { code: 'UNKNOWN_TOOL' });
  const clean = clone(args);
  let title; let before; let after; let count = 1; let total = 0; let sample = [];
  const q = normalizeText(clean.pattern || clean.query || '');

  if (tool === 'recategorize_pattern') {
    if (q.length < 2 || !clean.category) throw new Error('Informe o termo e a categoria de destino.');
    const hits = recategorizeHits(store, clean);
    if (hits === null) throw Object.assign(new Error(`"${clean.pattern}" não está mais na fila de identificação. Peça "identificar pessoas" para ver a fila atual; nada foi alterado.`), { code: 'NOT_FOUND' });
    if (clean.identification && hits.length) {
      const expenseTotal = round2(hits.filter((t) => txDirection(store, t) === 'expense').reduce((sum, t) => sum + Math.abs(Number(t.amount) || 0), 0));
      const incomeTotal = round2(hits.filter((t) => txDirection(store, t) === 'income').reduce((sum, t) => sum + Math.abs(Number(t.amount) || 0), 0));
      const cat = normalizeText(clean.category);
      const incomeOnly = ['pix recebido', 'transferencia recebida', 'freelance / renda extra', 'reembolso', 'aluguel recebido', 'salario', 'outros recebimentos'].includes(cat);
      const expenseOnly = ['mesada / transferencia familiar', 'apoio familiar e idosos', 'servico domestico', 'pedagio', 'transporte', 'restaurante', 'mercado', 'compras', 'assinaturas'].includes(cat);
      if (expenseTotal >= incomeTotal && incomeOnly) throw new Error(`Esses lançamentos são saídas (despesa), e "${clean.category}" é categoria de entrada. Escolha uma categoria de despesa; nada foi alterado.`);
      if (incomeTotal > expenseTotal && expenseOnly) throw new Error(`Esses lançamentos são entradas (receita), e "${clean.category}" é categoria de saída. Escolha uma categoria de receita; nada foi alterado.`);
    }
    count = hits.length; total = round2(hits.reduce((s, t) => s + Math.abs(Number(t.amount) || 0), 0));
    sample = hits.slice(0, 5).map((t) => `${fmtDate(t.date)} · ${t.description} · ${t.cat || 'Outros'} → ${clean.category} · ${formatBRL(Math.abs(Number(t.amount) || 0))}`);
    title = `Recategorizar "${clean.pattern}" para ${clean.category}`;
    before = clean.identification
      ? `${count} lançamento(s) da fila de identificação, nas categorias atuais (outros lançamentos com o mesmo termo fora da fila não mudam; editados à mão ficam intactos)`
      : `${count} lançamento(s) nas categorias atuais (editados à mão ficam intactos)`;
    after = `${count} lançamento(s) em ${clean.category}${clean.createRule ? ` + regra automática para os próximos` : ''}`;
  } else if (tool === 'create_rule') {
    if (q.length < 2 || !clean.category) throw new Error('Informe o termo e a categoria da regra.');
    const hits = liveTx(store).filter((t) => normalizeText(t.description || '').includes(q));
    count = hits.length; total = round2(hits.reduce((s, t) => s + Math.abs(Number(t.amount) || 0), 0));
    title = `Criar regra "${clean.pattern}" → ${clean.category}`;
    before = 'Sem regra para esse termo'; after = `Regra ativa para futuras entradas (${count} lançamento(s) existentes não mudam)`;
  } else if (tool === 'delete_rule') {
    const hits = (store.userRules || []).filter((r) => normalizeText(r.pattern || '') === q);
    count = hits.length;
    title = `Apagar regra "${clean.pattern}"`;
    before = hits.length ? hits.map((r) => `"${r.pattern}" → ${r.cat}`).join('; ') : 'Regra não encontrada';
    after = 'Regra removida (lançamentos já categorizados não mudam)';
  } else if (tool === 'set_budget') {
    if (!clean.category || !(Number(clean.monthlyLimit) >= 0)) throw new Error('Informe categoria e limite válido.');
    total = round2(clean.monthlyLimit);
    title = `Orçamento de ${clean.category}: ${formatBRL(total)}/mês`;
    before = store.budgets?.[clean.category] !== undefined ? formatBRL(store.budgets[clean.category]) : 'Sem orçamento';
    after = total === 0 ? 'Orçamento removido' : formatBRL(total);
  } else if (tool === 'create_category') {
    if (!clean.name || clean.name.length < 2) throw new Error('Informe o nome da categoria.');
    title = `Criar categoria "${clean.name}"`; before = 'Não existe'; after = 'Categoria personalizada disponível';
  } else if (tool === 'create_bill') {
    if (!clean.description || !(Number(clean.amount) > 0)) throw new Error('Informe descrição e valor da conta.');
    clean.dueDate = clean.dueDate || new Date().toISOString().slice(0, 10);
    total = round2(clean.amount);
    title = `Cadastrar conta a pagar "${clean.description}"`;
    before = 'Não cadastrada'; after = `${formatBRL(total)} · vencimento ${fmtDate(clean.dueDate)} · em aberto`;
  } else if (tool === 'update_bill_status') {
    const hits = (store.contasPagar || []).filter((b) => normalizeText(b.descricao || '').includes(q));
    if (hits.length !== 1) {
      throw Object.assign(new Error(hits.length === 0
        ? `Não encontrei conta a pagar com "${clean.query}".`
        : `Encontrei ${hits.length} contas com "${clean.query}": ${hits.slice(0, 5).map((b) => `"${b.descricao}" (${fmtDate(b.vencimento)})`).join(', ')}. Seja mais específico.`),
      { code: 'AMBIGUOUS' });
    }
    const bill = hits[0]; clean.billId = bill.id; total = round2(bill.valor);
    title = `Marcar "${bill.descricao}" como ${clean.status}`;
    before = `${bill.status || 'aberta'} · ${formatBRL(bill.valor)} · vencimento ${fmtDate(bill.vencimento)}`;
    after = clean.status === 'paga' ? 'paga (registro no FiFlow; não paga no banco)' : 'em aberto';
  } else if (tool === 'create_transaction') {
    if (!clean.description || !(Number(clean.amount) > 0)) throw new Error('Informe descrição e valor do lançamento.');
    clean.category = clean.category || (clean.type === 'income' ? 'Outros Recebimentos' : 'Outros');
    clean.date = clean.date || new Date().toISOString().slice(0, 10);
    total = round2(clean.amount);
    title = `Registrar ${clean.type === 'income' ? 'receita' : 'despesa'} "${clean.description}"`;
    before = 'Não registrado'; after = `${formatBRL(total)} · ${clean.category} · ${fmtDate(clean.date)} · lançamento manual`;
  } else if (tool === 'soft_delete_transaction') {
    const hits = liveTx(store).filter((t) => normalizeText(t.description || '').includes(q));
    const deletable = hits.filter((t) => !isPluggyProtected(t));
    const protectedCount = hits.length - deletable.length;
    count = deletable.length; total = round2(deletable.reduce((s, t) => s + Math.abs(Number(t.amount) || 0), 0));
    sample = deletable.slice(0, 5).map((t) => `${fmtDate(t.date)} · ${t.description} · ${formatBRL(Math.abs(Number(t.amount) || 0))}`);
    title = `Excluir ${count} lançamento(s) manual(is) "${clean.query}"`;
    before = `${hits.length} encontrado(s)${protectedCount ? `, ${protectedCount} do Open Finance/Pluggy protegido(s) e NÃO será(ão) excluído(s)` : ''}`;
    after = 'Exclusão suave (soft-delete) com desfazer; nada é apagado definitivamente';
  } else if (tool === 'organize_safe_batch') {
    const residue = buildMerchantResidue(store);
    const { suggestions: aiSuggestions } = cachedSuggestions(store, residue.aiCandidates);
    const safe = safeOps.buildRecategorizationPreview(store, { aiSuggestionsByMerchantKey: aiSuggestions, aiAutoThreshold: AI_AUTO_THRESHOLD, aiSuggestThreshold: AI_SUGGEST_THRESHOLD });
    clean.baseFingerprint = safe.baseFingerprint; clean.previewDigest = safe.previewDigest;
    count = safe.apply.count; total = safe.apply.absoluteTotal;
    sample = safe.apply.byFromTo.slice(0, 6).map((g) => `${g.count} lançamento(s): ${g.from} → ${g.to} · ${formatBRL(g.absoluteTotal)}`);
    title = 'Organizar pendências com segurança';
    before = `${safe.identificationQuestions.count} lançamento(s) precisam da sua identificação e ficam de fora; ${safe.suggestions.count} sugestão(ões) incerta(s) e ${safe.structuralQueue?.count || 0} estrutural(is) (empréstimo/resgate/aplicação) também ficam de fora`;
    after = count ? `${count} lançamento(s) em categoria específica de alta confiança, com desfazer do lote inteiro` : 'Nada seguro para aplicar agora; o que resta precisa da sua identificação';
  } else if (tool === 'apply_structural_nature') {
    const safe = safeOps.buildRecategorizationPreview(store);
    const queue = safe.structuralQueue?.items || [];
    const includeTerms = (Array.isArray(clean.includeTerms) ? clean.includeTerms : [])
      .map((x) => normalizeText(x)).filter(Boolean);
    const excludeTerms = (Array.isArray(clean.excludeTerms) ? clean.excludeTerms : [])
      .map((x) => normalizeText(x)).filter(Boolean);
    const haystack = (item) => normalizeText([
      item.description, item.displayName, item.merchantKey, item.structuralLabel,
      item.structuralKind, item.structuralNature, item.to
    ].filter(Boolean).join(' '));
    const selected = queue.filter((item) => {
      const textItem = haystack(item);
      const included = !includeTerms.length || includeTerms.some((term) => textItem.includes(term));
      const excluded = excludeTerms.some((term) => textItem.includes(term));
      return included && !excluded;
    });
    const excluded = queue.filter((item) => !selected.includes(item));
    if (!selected.length) {
      throw Object.assign(new Error('Não encontrei item estrutural com essa seleção. Peça "prévia completa em sombra" para ver a fila; nada foi alterado.'), { code: 'NOT_FOUND' });
    }
    clean.transactionIds = selected.map((item) => String(item.id));
    clean.excludedTransactionIds = excluded.map((item) => String(item.id));
    clean.baseFingerprint = safe.baseFingerprint;
    clean.structuralDigest = safeOps.structuralDigest(safe, clean.transactionIds);
    clean.selectedTotal = round2(selected.reduce((sum, i) => sum + Math.abs(Number(i.amount) || 0), 0));
    clean.excludedTotal = round2(excluded.reduce((sum, i) => sum + Math.abs(Number(i.amount) || 0), 0));
    count = selected.length; total = clean.selectedTotal;
    sample = selected.map((item) =>
      `${fmtDate(item.date)} · ${item.description} · ${item.from} → ${item.to} · ${formatBRL(Math.abs(Number(item.amount) || 0))}`);
    title = 'Aplicar natureza estrutural selecionada';
    before = `${queue.length} lançamento(s) na fila estrutural; ${excluded.length} fora desta seleção (${formatBRL(clean.excludedTotal)}), incluindo poupança quando excluída`;
    after = `${count} lançamento(s) (${formatBRL(total)}) como natureza empréstimo/investimento, fora de entrou/saiu comum, com snapshot e desfazer do lote`;
  } else if (tool === 'remember_preference') {
    clean.text = String(clean.text||'').trim().slice(0,240);
    if (clean.text.length < 3) throw new Error('Diga o que devo lembrar.');
    if (/\b(senha|cartao|cpf|cvv|token|chave)\b/.test(normalizeText(clean.text))) throw new Error('Não guardo senha, cartão, CPF ou chave na memória do Copiloto.');
    const exists=(store.copilotPreferences||[]).some(x=>normalizeText(x.text)===normalizeText(clean.text));
    count=exists?0:1; title='Guardar preferência no Copiloto'; before=exists?'Já está guardada':'Ainda não guardada'; after=`"${clean.text}" (você pode listar e apagar quando quiser)`;
    sample=[clean.text];
  } else if (tool === 'forget_preference') {
    const hits=clean.all?(store.copilotPreferences||[]):(store.copilotPreferences||[]).filter(x=>normalizeText(x.text).includes(normalizeText(clean.query||'')));
    if(!hits.length) throw Object.assign(new Error('Não encontrei essa preferência guardada.'),{code:'NOT_FOUND'});
    clean.ids=hits.map(x=>x.id); count=hits.length; sample=hits.slice(0,5).map(x=>x.text);
    title=clean.all?'Apagar todas as preferências do Copiloto':'Apagar preferência do Copiloto'; before=`${count} preferência(s) guardada(s)`; after='Removida(s) da memória, com desfazer';
  } else if (tool === 'composite_action') {
    const steps = Array.isArray(clean.steps) ? clean.steps : [];
    if (steps.length < 2 || steps.length > 4) throw new Error('Junte de 2 a 4 tarefas com ; para um único cartão.');
    const sim = clone(store); ensureCopilotLists(sim);
    const previews = [];
    for (const st of steps) {
      if (!COPILOT_WRITE_TOOLS.has(st.tool) || st.tool === 'composite_action') throw new Error('Tarefa composta contém ação não permitida.');
      const pv = buildCopilotPreview(sim, st.tool, st.args || {});
      previews.push(pv);
      executeWrite(sim, { tool: st.tool, args: pv.args, preview: pv, userId: '' });
    }
    clean.steps = previews.map(pv=>({tool:pv.tool,args:pv.args}));
    count = previews.reduce((sum,pv)=>sum+(pv.count||0),0);
    total = round2(previews.reduce((sum,pv)=>sum+(pv.total||0),0));
    sample = previews.map((pv,i)=>`${i+1}. ${pv.title} — ${pv.after}`);
    title = `Executar ${previews.length} tarefas juntas`;
    before = 'Nenhuma das tarefas executada ainda';
    after = previews.map(pv=>pv.title).join(' + ') + ' (tudo ou nada, com desfazer do conjunto)';

  } else if (['update_transaction','duplicate_transaction','split_transaction','restore_transaction'].includes(tool)) {
    const t=selectTransaction(store,clean,tool==='restore_transaction'); clean.txId=t.id; count=1; total=Math.abs(Number(t.amount)||0); sample=[txLabel(t)];
    if(tool==='update_transaction'){
      const ch=clean.changes||{}; if(!Object.keys(ch).length) throw new Error('Diga o que ajustar: categoria, valor, data, descrição, conta, status ou observação.');
      if(isPluggyProtected(t)){
        const blocked=['amount','date','accountQuery','status'].filter(k=>ch[k]!=null);
        if(blocked.length) throw Object.assign(new Error('Esse lançamento veio do banco/Open Finance: valor, data, conta e status são a verdade do banco e não altero aqui para não quebrar a sincronização. Posso ajustar categoria, descrição de exibição e observação, ou criar um lançamento manual de ajuste. Nada foi alterado.'),{code:'PLUGGY_PROTECTED'});
      }
      if(ch.amount!=null&&!(Number(ch.amount)>0))throw new Error('Informe um valor maior que zero.');
      if(ch.date&&!/^\d{4}-\d{2}-\d{2}$/.test(ch.date))throw new Error('Informe a data como DD/MM/AAAA.');
      if(ch.accountQuery){const acc=selectOne(store.accounts,ch.accountQuery,a=>a.name||a.bankLabel||a.bank||'','conta');clean.changes.accountId=acc.id;clean.changes.accountName=acc.name||acc.bankLabel||acc.bank;}
      title=`Ajustar lançamento "${t.description}"`; before=txLabel(t);
      after=Object.entries(ch).map(([k,v])=>({category:`categoria → ${v}`,amount:`valor → ${formatBRL(v)}`,date:`data → ${fmtDate(v)}`,description:`descrição → ${v}`,note:`observação → ${v}`,status:`status → ${v}`,accountQuery:`conta → ${clean.changes.accountName||v}`}[k]||`${k} → ${v}`)).join('; ');
    } else if(tool==='duplicate_transaction'){
      title=`Duplicar lançamento "${t.description}"`;before=txLabel(t);after='Nova cópia manual idêntica, com desfazer (original intacto)';
    } else if(tool==='split_transaction'){
      if(isPluggyProtected(t))throw Object.assign(new Error('Não divido lançamento do banco/Open Finance para não falsificar o extrato. Posso recategorizar, anotar ou criar lançamentos manuais de rateio. Nada foi alterado.'),{code:'PLUGGY_PROTECTED'});
      clean.parts=Math.max(2,Math.min(12,Number(clean.parts)||2));count=clean.parts;
      title=`Dividir "${t.description}" em ${clean.parts} partes`;before=txLabel(t);after=`${clean.parts} lançamentos manuais somando ${formatBRL(total)}, com desfazer`;
    } else {title=`Restaurar lançamento "${t.description}"`;before='Excluído (soft-delete)';after=txLabel(t);}
  } else if (['update_bill','delete_bill'].includes(tool)) {
    const b=selectOne(store.contasPagar,clean.query,x=>x.descricao||'','conta a pagar');clean.billId=b.id;total=round2(b.valor);sample=[`${b.descricao} · ${formatBRL(b.valor)} · ${fmtDate(b.vencimento)}`];
    title=tool==='delete_bill'?`Excluir conta "${b.descricao}"`:`Ajustar conta "${b.descricao}"`;before=sample[0];after=tool==='delete_bill'?'Removida com desfazer':`${formatBRL(clean.amount??b.valor)} · vencimento ${fmtDate(clean.dueDate||b.vencimento)}`;
  } else if (['update_goal','delete_goal'].includes(tool)) {
    const g=selectOne(store.savingsGoals,clean.query,x=>x.name||'','meta');clean.goalId=g.id;total=round2(clean.addAmount??clean.targetAmount??g.target);
    title=tool==='delete_goal'?`Excluir meta "${g.name}"`:`Ajustar meta "${g.name}"`;before=`${formatBRL(g.current||0)} de ${formatBRL(g.target||0)}`;after=tool==='delete_goal'?'Removida com desfazer':(clean.addAmount?`${formatBRL((g.current||0)+clean.addAmount)} de ${formatBRL(g.target||0)}`:`${formatBRL(g.current||0)} de ${formatBRL(clean.targetAmount)}`);
  } else if (['rename_category','delete_category'].includes(tool)) {
    const hits=liveTx(store).filter(t=>normalizeText(t.cat||'')===q);count=hits.length;total=round2(hits.reduce((sum,t)=>sum+Math.abs(Number(t.amount)||0),0));
    title=tool==='rename_category'?`Renomear categoria "${clean.query}" para "${clean.name}"`:`Arquivar categoria "${clean.query}"`;
    before=`${count} lançamento(s) em ${clean.query}`;after=tool==='rename_category'?`${count} lançamento(s), regras e orçamento em ${clean.name}`:'Categoria personalizada arquivada; lançamentos preservados';
    if(tool==='delete_category'&&!(store.userCategories||[]).some(c=>normalizeText(c.nome||'')===q))throw new Error('Só arquivio categoria personalizada. Categoria padrão continua disponível; nada foi alterado.');
  } else if (tool === 'create_goal') {
    if (!clean.name || !(Number(clean.targetAmount) > 0)) throw new Error('Informe nome e valor da meta.');
    total = round2(clean.targetAmount);
    title = `Criar meta "${clean.name}"`; before = 'Não existe'; after = `Meta de ${formatBRL(total)}`;
  }

  const requiresTyped = tool === 'delete_bill' || tool === 'delete_goal' || tool === 'soft_delete_transaction' || tool === 'organize_safe_batch' || tool === 'apply_structural_nature' || tool === 'composite_action' || (tool === 'recategorize_pattern' && count > 1);
  // baseFingerprint da base inteira fica fora do hash do organizar (e de
  // composta que o contenha): quem amarra é o previewDigest dos itens.
  const fingerprintArgs = (t, a) => {
    if (t === 'organize_safe_batch') return { previewDigest: a.previewDigest || '' };
    if (t === 'apply_structural_nature') return {
      structuralDigest: a.structuralDigest || '',
      transactionIds: a.transactionIds || [],
      excludedTransactionIds: a.excludedTransactionIds || []
    };
    if (t === 'composite_action') {
      return { steps: (a.steps || []).map((st) => ({ tool: st.tool, args: fingerprintArgs(st.tool, st.args || {}) })) };
    }
    return a;
  };
  return {
    tool, args: clean, title, before, after, count, total, sample,
    fingerprint: hashCanonical({ tool, args: fingerprintArgs(tool, clean), slice: relevantSlice(store, tool, clean) }),
    requiresTypedConfirmation: requiresTyped ? `CONFIRMAR ${count}` : null
  };
}

export function proposeCopilotAction(store, tool, args, userId) {
  ensureCopilotLists(store);
  const pending = store.copilotActions.filter((a) => a.status === 'pending' && Date.parse(a.expiresAt) > Date.now());
  if (pending.length >= MAX_PENDING) throw new Error('Há muitas ações aguardando confirmação. Confirme ou cancele alguma antes.');
  const preview = buildCopilotPreview(store, tool, args);
  const action = {
    id: `cact-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    userId: String(userId || ''), tool, args: preview.args, preview,
    status: 'pending', createdAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + PENDING_TTL_MS).toISOString(),
    result: null, undo: null
  };
  store.copilotActions.unshift(action);
  store.copilotActions = store.copilotActions.slice(0, 100);
  audit(store, { tool, status: 'preview', summary: preview.title, actionId: action.id });
  return action;
}

function executeWrite(store, action) {
  const { tool, args } = action;
  const now = new Date().toISOString();
  const q = normalizeText(args.pattern || args.query || '');
  if (tool === 'recategorize_pattern') {
    const hits = recategorizeHits(store, args) || [];
    const undoTx = hits.map((t) => ({ id: t.id, cat: t.cat, categorySource: t.categorySource || null, needsIdentification: Boolean(t.needsIdentification) }));
    for (const t of hits) {
      t.cat = args.category; t.categorySource = 'copilot'; t.categoryLayer = 'copilot';
      t.needsIdentification = false; t.updatedAt = now;
    }
    let ruleUndo = null;
    if (args.createRule) {
      const existing = (store.userRules || []).find((r) => normalizeText(r.pattern || '') === q);
      ruleUndo = existing ? { existing: clone(existing) } : { createdPattern: args.pattern };
      if (existing) { existing.cat = args.category; existing.active = true; }
      else store.userRules.unshift({ id: `rule-copilot-${Date.now()}`, pattern: args.pattern, cat: args.category, isRegex: false, active: true, source: 'copilot', createdAt: now });
    }
    return { summary: `${hits.length} lançamento(s) recategorizado(s) para ${args.category}${args.createRule ? ' e regra criada/atualizada' : ''}.`, undo: { tx: undoTx, ruleUndo } };
  }
  if (tool === 'create_rule') {
    const existing = (store.userRules || []).find((r) => normalizeText(r.pattern || '') === q);
    const undo = existing ? { existing: clone(existing) } : { createdPattern: args.pattern };
    if (existing) { existing.cat = args.category; existing.active = true; }
    else store.userRules.unshift({ id: `rule-copilot-${Date.now()}`, pattern: args.pattern, cat: args.category, isRegex: false, active: true, source: 'copilot', createdAt: now });
    return { summary: `Regra "${args.pattern}" → ${args.category} ativa.`, undo };
  }
  if (tool === 'delete_rule') {
    const removed = (store.userRules || []).filter((r) => normalizeText(r.pattern || '') === q);
    store.userRules = (store.userRules || []).filter((r) => normalizeText(r.pattern || '') !== q);
    return { summary: `${removed.length} regra(s) apagada(s).`, undo: { removedRules: clone(removed) } };
  }
  if (tool === 'set_budget') {
    const prev = store.budgets?.[args.category] ?? null;
    if (Number(args.monthlyLimit) === 0) delete store.budgets[args.category];
    else store.budgets[args.category] = round2(args.monthlyLimit);
    return { summary: Number(args.monthlyLimit) === 0 ? `Orçamento de ${args.category} removido.` : `Orçamento de ${args.category} definido em ${formatBRL(args.monthlyLimit)}/mês.`, undo: { category: args.category, prev } };
  }
  if (tool === 'create_category') {
    const exists = (store.userCategories || []).some((c) => normalizeText(c.nome || '') === normalizeText(args.name));
    if (!exists) store.userCategories.unshift({ id: `cat-copilot-${Date.now()}`, nome: args.name, grupo: 'variaveis', isCustom: true, archived: false });
    return { summary: exists ? `Categoria "${args.name}" já existia.` : `Categoria "${args.name}" criada.`, undo: { createdName: exists ? null : args.name } };
  }
  if (tool === 'create_bill') {
    const bill = { id: `cp-copilot-${Date.now()}`, descricao: args.description, valor: round2(args.amount), vencimento: args.dueDate, recorrencia: args.recurrence || 'unica', categoriaId: args.category || 'Outros', contaId: '', status: 'aberta', pagamentosPorData: {}, source: 'copilot' };
    store.contasPagar.unshift(bill);
    return { summary: `Conta "${args.description}" cadastrada: ${formatBRL(args.amount)}, vencimento ${fmtDate(args.dueDate)}.`, undo: { createdBillId: bill.id } };
  }
  if (tool === 'update_bill_status') {
    const bill = (store.contasPagar || []).find((b) => String(b.id) === String(args.billId));
    if (!bill) throw Object.assign(new Error('Conta não encontrada; nada foi alterado.'), { code: 'NOT_FOUND' });
    const undo = { billId: bill.id, status: bill.status || 'aberta', pagamentosPorData: clone(bill.pagamentosPorData || {}) };
    bill.status = args.status;
    bill.pagamentosPorData = { ...(bill.pagamentosPorData || {}), [bill.vencimento]: args.status };
    return { summary: `"${bill.descricao}" marcada como ${args.status}${args.status === 'paga' ? ' no FiFlow (não paga no banco)' : ''}.`, undo };
  }
  if (tool === 'create_transaction') {
    const acc = (store.accounts || []).find((a) => a && !a.isDemo && !isCreditAccount(a)) || (store.accounts || [])[0] || null;
    const signed = args.type === 'income' ? round2(args.amount) : -round2(args.amount);
    const tx = {
      id: `tx-manual-copilot-${Date.now()}`, description: args.description, cat: args.category,
      date: args.date, period: String(args.date).slice(0, 7), amount: signed, status: 'efetivado',
      accountId: acc?.id || '', operationType: 'MANUAL', openFinance: false,
      userEditedCat: true, categorySource: 'copilot', createdAt: now, updatedAt: now
    };
    store.transactions.unshift(tx);
    return { summary: `${args.type === 'income' ? 'Receita' : 'Despesa'} "${args.description}" registrada: ${formatBRL(args.amount)} em ${args.category}.`, undo: { createdTxId: tx.id } };
  }
  if (tool === 'soft_delete_transaction') {
    const hits = liveTx(store).filter((t) => normalizeText(t.description || '').includes(q) && !isPluggyProtected(t));
    for (const t of hits) { t.deletedAt = now; t.deletedBy = 'copilot'; t.deleteReason = 'Exclusão solicitada ao Copiloto'; }
    return { summary: `${hits.length} lançamento(s) manual(is) excluído(s) de forma suave. Lançamentos do Open Finance nunca são excluídos.`, undo: { txIds: hits.map((t) => t.id) } };
  }
  if (tool === 'organize_safe_batch') {
    const residue = buildMerchantResidue(store);
    const { suggestions: aiSuggestions } = cachedSuggestions(store, residue.aiCandidates);
    const result = safeOps.applyRecategorization(store, {
      confirmationText: `APLICAR ${action.preview.count}`,
      baseFingerprint: args.baseFingerprint,
      previewDigest: args.previewDigest,
      idempotencyKey: action.id,
      userId: action.userId,
      aiSuggestionsByMerchantKey: aiSuggestions,
      aiAutoThreshold: AI_AUTO_THRESHOLD, aiSuggestThreshold: AI_SUGGEST_THRESHOLD
    });
    return { summary: result.appliedCount ? `${result.appliedCount} lançamento(s) organizado(s) em categorias específicas. Sugestões incertas e pessoas para identificar ficaram de fora.` : 'Nada seguro para organizar agora.', undo: { safeBatchId: result.batchId } };
  }
  if (tool === 'apply_structural_nature') {
    const result = safeOps.applyStructuralNature(store, {
      confirmationText: `APLICAR ESTRUTURAL ${action.preview.count}`,
      baseFingerprint: args.baseFingerprint,
      structuralDigest: args.structuralDigest,
      transactionIds: args.transactionIds,
      idempotencyKey: action.id,
      userId: action.userId
    });
    return {
      summary: result.appliedCount
        ? `${result.appliedCount} lançamento(s) estrutural(is) aplicado(s) (${formatBRL(result.selected?.absoluteTotal || action.preview.total)}). ${result.excluded?.count || 0} lançamento(s) ficaram fora da seleção.`
        : 'Nada estrutural selecionado para aplicar.',
      undo: { safeBatchId: result.batchId }
    };
  }
  if (tool === 'remember_preference') {
    const exists=(store.copilotPreferences||[]).some(x=>normalizeText(x.text)===normalizeText(args.text));
    if(exists) return {summary:'Essa preferência já estava guardada.',undo:{preferenceId:null}};
    if((store.copilotPreferences||[]).length>=50) throw new Error('Memória cheia (50 preferências). Apague alguma antes.');
    const pref={id:`pref-copilot-${Date.now()}`,text:args.text,createdAt:now}; store.copilotPreferences.unshift(pref);
    return {summary:`Guardei: "${args.text}". Você pode pedir "o que você lembra?" ou apagar quando quiser.`,undo:{preferenceId:pref.id}};
  }
  if (tool === 'forget_preference') {
    const ids=new Set((args.ids||[]).map(String)); const removed=(store.copilotPreferences||[]).filter(x=>ids.has(String(x.id)));
    store.copilotPreferences=(store.copilotPreferences||[]).filter(x=>!ids.has(String(x.id)));
    return {summary:`${removed.length} preferência(s) apagada(s) da memória do Copiloto.`,undo:{removedPreferences:clone(removed)}};
  }
  if (tool === 'composite_action') {
    const done = [];
    try {
      for (const st of args.steps || []) {
        const pv = buildCopilotPreview(store, st.tool, st.args || {});
        const r = executeWrite(store, { tool: st.tool, args: pv.args, preview: pv, userId: action.userId });
        done.push({ tool: st.tool, undo: r.undo, summary: r.summary });
      }
    } catch (err) {
      for (const d of [...done].reverse()) applyUndo(store, d.undo, action.userId);
      throw err;
    }
    return { summary: done.map(d=>d.summary).join(' '), undo: { compositeSteps: done.map(d=>({tool:d.tool,undo:d.undo})) } };
  }

  if (['update_transaction','duplicate_transaction','split_transaction','restore_transaction'].includes(tool)) {
    const t=selectTransaction(store,args,tool==='restore_transaction'); const beforeTx=clone(t);
    if(tool==='update_transaction'){
      const ch=args.changes||{};
      if(ch.category){t.cat=ch.category;t.userEditedCat=true;t.categorySource='copilot';t.categoryLayer='copilot';t.needsIdentification=false;}
      if(ch.amount!=null){const sign=Number(t.amount)<0?-1:1;t.amount=sign*round2(ch.amount);}
      if(ch.date){t.date=ch.date;t.period=ch.date.slice(0,7);}
      if(ch.description){if(isPluggyProtected(t))t.displayDescription=ch.description;else t.description=ch.description;}
      if(ch.note!=null)t.note=ch.note;
      if(ch.status)t.status=ch.status;
      if(ch.accountId)t.accountId=ch.accountId;
      t.updatedAt=now;t.copilotEditedAt=now;
      return {summary:`Lançamento "${beforeTx.description}" ajustado.`,undo:{restoreTransactions:[beforeTx]}};
    }
    if(tool==='duplicate_transaction'){
      const copy={...clone(t),id:`tx-manual-copilot-${Date.now()}`,operationType:'MANUAL',openFinance:false,pluggyTransactionId:null,hash:null,dedupeKey:null,createdAt:now,updatedAt:now,source:'copilot-duplicate'};
      delete copy.deletedAt;store.transactions.unshift(copy);
      return {summary:`Lançamento "${t.description}" duplicado como cópia manual.`,undo:{createdTxIds:[copy.id]}};
    }
    if(tool==='split_transaction'){
      const parts=args.parts;const cents=Math.round(Math.abs(Number(t.amount)||0)*100);const sign=Number(t.amount)<0?-1:1;const created=[];
      for(let i=0;i<parts;i++){const c=Math.floor(cents/parts)+(i< cents%parts?1:0);const copy={...clone(t),id:`tx-manual-copilot-split-${Date.now()}-${i}`,description:`${t.description} (${i+1}/${parts})`,amount:sign*c/100,operationType:'MANUAL',openFinance:false,pluggyTransactionId:null,hash:null,dedupeKey:null,createdAt:now,updatedAt:now,source:'copilot-split'};created.push(copy);}
      t.deletedAt=now;t.deletedBy='copilot';t.deleteReason='Dividido pelo Copiloto';store.transactions.unshift(...created);
      return {summary:`Lançamento dividido em ${parts} partes somando ${formatBRL(Math.abs(Number(beforeTx.amount)||0))}.`,undo:{restoreTransactions:[beforeTx],createdTxIds:created.map(x=>x.id)}};
    }
    delete t.deletedAt;delete t.deletedBy;delete t.deleteReason;t.updatedAt=now;
    return {summary:`Lançamento "${t.description}" restaurado.`,undo:{restoreTransactions:[beforeTx]}};
  }
  if (['update_bill','delete_bill'].includes(tool)) {
    const idx=(store.contasPagar||[]).findIndex(b=>String(b.id)===String(args.billId));if(idx<0)throw new Error('Conta não encontrada; nada foi alterado.');
    const beforeBill=clone(store.contasPagar[idx]);
    if(tool==='delete_bill')store.contasPagar.splice(idx,1);else{if(args.amount!=null)store.contasPagar[idx].valor=round2(args.amount);if(args.dueDate)store.contasPagar[idx].vencimento=args.dueDate;}
    return {summary:tool==='delete_bill'?`Conta "${beforeBill.descricao}" excluída.`:`Conta "${beforeBill.descricao}" ajustada.`,undo:{restoreBills:[beforeBill]}};
  }
  if (['update_goal','delete_goal'].includes(tool)) {
    const idx=(store.savingsGoals||[]).findIndex(g=>String(g.id)===String(args.goalId));if(idx<0)throw new Error('Meta não encontrada; nada foi alterado.');
    const beforeGoal=clone(store.savingsGoals[idx]);
    if(tool==='delete_goal')store.savingsGoals.splice(idx,1);else{if(args.addAmount)store.savingsGoals[idx].current=round2((store.savingsGoals[idx].current||0)+args.addAmount);if(args.targetAmount)store.savingsGoals[idx].target=round2(args.targetAmount);}
    return {summary:tool==='delete_goal'?`Meta "${beforeGoal.name}" excluída.`:`Meta "${beforeGoal.name}" ajustada.`,undo:{restoreGoals:[beforeGoal]}};
  }
  if (['rename_category','delete_category'].includes(tool)) {
    const beforeTx=liveTx(store).filter(t=>normalizeText(t.cat||'')===q).map(clone);
    const undo={restoreTransactions:beforeTx,restoreCategories:clone(store.userCategories||[]),restoreRules:clone(store.userRules||[]),restoreBudgets:clone(store.budgets||{})};
    if(tool==='rename_category'){
      for(const t of liveTx(store))if(normalizeText(t.cat||'')===q)t.cat=args.name;
      for(const r of store.userRules||[])if(normalizeText(r.cat||'')===q)r.cat=args.name;
      const oldKey=Object.keys(store.budgets||{}).find(k=>normalizeText(k)===q);if(oldKey){store.budgets[args.name]=store.budgets[oldKey];delete store.budgets[oldKey];}
      const c=(store.userCategories||[]).find(x=>normalizeText(x.nome||'')===q);if(c)c.nome=args.name;else store.userCategories.unshift({id:`cat-copilot-${Date.now()}`,nome:args.name,grupo:'variaveis',isCustom:true,archived:false});
      return {summary:`Categoria renomeada para "${args.name}" em ${beforeTx.length} lançamento(s).`,undo};
    }
    const c=(store.userCategories||[]).find(x=>normalizeText(x.nome||'')===q);if(c)c.archived=true;
    return {summary:`Categoria "${args.query}" arquivada; lançamentos preservados.`,undo};
  }
  if (tool === 'create_goal') {
    const goal = { id: `goal-copilot-${Date.now()}`, name: args.name, target: round2(args.targetAmount), current: 0, icon: '🎯', color: '#22C55E' };
    store.savingsGoals.unshift(goal);
    return { summary: `Meta "${args.name}" criada: ${formatBRL(args.targetAmount)}.`, undo: { createdGoalId: goal.id } };
  }
  throw new Error('Ferramenta desconhecida.');
}

export function confirmCopilotAction(store, actionId, { userId, confirmationText = '' } = {}) {
  ensureCopilotLists(store);
  const action = store.copilotActions.find((a) => a.id === actionId);
  if (!action) throw Object.assign(new Error('Ação não encontrada. Peça de novo ao Copiloto.'), { code: 'NOT_FOUND' });
  if (String(action.userId) !== String(userId || '')) throw Object.assign(new Error('Ação de outro usuário.'), { code: 'FORBIDDEN' });
  if (action.status === 'executed') return { action, idempotent: true };
  if (action.status !== 'pending') throw Object.assign(new Error(`Ação já ${action.status}; nada foi executado.`), { code: 'NOT_PENDING' });
  if (Date.parse(action.expiresAt) <= Date.now()) {
    action.status = 'expired';
    throw Object.assign(new Error('A prévia expirou. Peça de novo para eu recontar antes de executar.'), { code: 'EXPIRED' });
  }
  const expected = action.preview?.requiresTypedConfirmation;
  if (expected && normalizeText(confirmationText) !== normalizeText(expected)) {
    throw Object.assign(new Error(`Para lote/exclusão, digite "${expected}" no cartão de confirmação.`), { code: 'CONFIRMATION_MISMATCH', expectedConfirmation: expected });
  }
  const fresh = buildCopilotPreview(store, action.tool, action.args);
  if (fresh.fingerprint !== action.preview.fingerprint) {
    action.status = 'expired';
    audit(store, { tool: action.tool, status: 'stale', summary: action.preview.title, actionId: action.id });
    throw Object.assign(new Error('Os dados mudaram desde a prévia. Nada foi executado; peça de novo para ver os números atuais.'), { code: 'PREVIEW_STALE' });
  }
  const { summary, undo } = executeWrite(store, action);
  action.status = 'executed'; action.executedAt = new Date().toISOString();
  action.result = { summary }; action.undo = undo;
  audit(store, { tool: action.tool, status: 'executed', summary, actionId: action.id });
  return { action, idempotent: false };
}

export function cancelCopilotAction(store, actionId, { userId } = {}) {
  ensureCopilotLists(store);
  const action = store.copilotActions.find((a) => a.id === actionId);
  if (!action) throw Object.assign(new Error('Ação não encontrada.'), { code: 'NOT_FOUND' });
  if (String(action.userId) !== String(userId || '')) throw Object.assign(new Error('Ação de outro usuário.'), { code: 'FORBIDDEN' });
  if (action.status === 'pending') {
    action.status = 'cancelled';
    audit(store, { tool: action.tool, status: 'cancelled', summary: action.preview?.title, actionId: action.id });
  }
  return { action };
}

function applyUndo(store, u, userId) {
  if (!u) return;
  if (Array.isArray(u.compositeSteps)) { for (const st of [...u.compositeSteps].reverse()) applyUndo(store, st.undo, userId); return; }

  if (Array.isArray(u.createdTxIds)) store.transactions=(store.transactions||[]).filter(t=>!u.createdTxIds.map(String).includes(String(t.id)));
  if (Array.isArray(u.restoreTransactions)) { const byId=new Map((store.transactions||[]).map(t=>[String(t.id),t])); for(const prev of u.restoreTransactions){const cur=byId.get(String(prev.id)); if(cur){for(const k of Object.keys(cur))if(!(k in prev))delete cur[k];Object.assign(cur,clone(prev));} else store.transactions.unshift(clone(prev));} }
  if (Array.isArray(u.restoreBills)) for(const prev of u.restoreBills){const cur=(store.contasPagar||[]).find(b=>String(b.id)===String(prev.id)); if(cur)Object.assign(cur,clone(prev)); else store.contasPagar.unshift(clone(prev));}
  if (Array.isArray(u.restoreGoals)) for(const prev of u.restoreGoals){const cur=(store.savingsGoals||[]).find(g=>String(g.id)===String(prev.id)); if(cur)Object.assign(cur,clone(prev)); else store.savingsGoals.unshift(clone(prev));}
  if (Array.isArray(u.restoreCategories)) store.userCategories=clone(u.restoreCategories);
  if (Array.isArray(u.restoreRules)) store.userRules=clone(u.restoreRules);
  if (u.restoreBudgets) store.budgets=clone(u.restoreBudgets);
  if (Array.isArray(u.tx)) {
    const byId = new Map((store.transactions || []).map((t) => [String(t.id), t]));
    for (const prev of u.tx) {
      const t = byId.get(String(prev.id)); if (!t) continue;
      t.cat = prev.cat; t.categorySource = prev.categorySource; t.needsIdentification = prev.needsIdentification;
    }
  }
  const ruleUndo = u.ruleUndo || (u.existing || u.createdPattern ? u : null);
  if (ruleUndo?.existing) {
    const idx = (store.userRules || []).findIndex((r) => String(r.id) === String(ruleUndo.existing.id));
    if (idx >= 0) store.userRules[idx] = clone(ruleUndo.existing);
  } else if (ruleUndo?.createdPattern) {
    store.userRules = (store.userRules || []).filter((r) => normalizeText(r.pattern || '') !== normalizeText(ruleUndo.createdPattern));
  }
  if (Array.isArray(u.removedRules)) store.userRules = [...clone(u.removedRules), ...(store.userRules || [])];
  if (u.category && 'prev' in u) {
    if (u.prev === null) delete store.budgets[u.category]; else store.budgets[u.category] = u.prev;
  }
  if (u.createdName) store.userCategories = (store.userCategories || []).filter((c) => normalizeText(c.nome || '') !== normalizeText(u.createdName));
  if (u.createdBillId) store.contasPagar = (store.contasPagar || []).filter((b) => String(b.id) !== String(u.createdBillId));
  if (u.billId) {
    const bill = (store.contasPagar || []).find((b) => String(b.id) === String(u.billId));
    if (bill) { bill.status = u.status; bill.pagamentosPorData = clone(u.pagamentosPorData || {}); }
  }
  if (u.createdTxId) store.transactions = (store.transactions || []).filter((t) => String(t.id) !== String(u.createdTxId));
  if (Array.isArray(u.txIds)) {
    const ids = new Set(u.txIds.map(String));
    for (const t of store.transactions || []) if (ids.has(String(t.id))) { delete t.deletedAt; delete t.deletedBy; delete t.deleteReason; }
  }
  if (u.safeBatchId) safeOps.restoreBatch(store, { batchId: u.safeBatchId, confirmationText: 'RESTAURAR', userId });
  if (u.preferenceId) store.copilotPreferences=(store.copilotPreferences||[]).filter(x=>String(x.id)!==String(u.preferenceId));
  if (Array.isArray(u.removedPreferences)) store.copilotPreferences=[...clone(u.removedPreferences),...(store.copilotPreferences||[])];
  if (u.createdGoalId) store.savingsGoals = (store.savingsGoals || []).filter((g) => String(g.id) !== String(u.createdGoalId));
}


export function undoCopilotAction(store, actionId, { userId } = {}) {
  ensureCopilotLists(store);
  const action = store.copilotActions.find((a) => a.id === actionId);
  if (!action) throw Object.assign(new Error('Ação não encontrada.'), { code: 'NOT_FOUND' });
  if (String(action.userId) !== String(userId || '')) throw Object.assign(new Error('Ação de outro usuário.'), { code: 'FORBIDDEN' });
  if (action.status === 'undone') return { action, idempotent: true };
  if (action.status !== 'executed' || !action.undo) throw Object.assign(new Error('Essa ação não tem desfazer disponível.'), { code: 'NOT_UNDOABLE' });
  applyUndo(store, action.undo, userId);
  action.status = 'undone'; action.undoneAt = new Date().toISOString();
  audit(store, { tool: action.tool, status: 'undone', summary: `Desfeito: ${action.preview?.title || action.tool}`, actionId: action.id });
  return { action, idempotent: false };
}

export function publicCopilotAction(action) {
  if (!action) return null;
  return {
    id: action.id, tool: action.tool, status: action.status,
    title: action.preview?.title, before: action.preview?.before, after: action.preview?.after,
    count: action.preview?.count, total: action.preview?.total, sample: action.preview?.sample || [],
    requiresTypedConfirmation: action.preview?.requiresTypedConfirmation || null,
    expiresAt: action.expiresAt, result: action.result || null
  };
}
