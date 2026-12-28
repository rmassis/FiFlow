// api/lib/categorizer.js
// Motor de categorização inteligente, inferência institucional e regras contábeis DRE para Open Finance
// Fase 2: classificação vem da fonte única compartilhada com o front.
import categorizationEngine from '../../assets/js/fiflow-categorization-engine.js';
import { pluggyAdapter, extractBrazilDate as adapterExtractBrazilDate } from './openfinance-pluggy-adapter.js';
import { canonicalDirection } from './openfinance-canonical.js';

export const DEFAULT_USER_RULES = [
  { id: 'legacy-salary-name', pattern: 'JALLES MACHADO', cat: 'Salário', isRegex: false, isTransfer: false },
  { id: 'legacy-salary-cnpj', pattern: '002635522000195', cat: 'Salário', isRegex: false, isTransfer: false },
  { id: 'legacy-rent', pattern: 'DULCINEIA', cat: 'Aluguel', isRegex: false, isTransfer: false },
  { id: 'legacy-family', pattern: 'MYCKAELLY', cat: 'Mesada / Transferência Familiar', isRegex: false, isTransfer: true }
  // Sem padrão pessoal fixo (nome do titular): transferência própria é
  // detectada estruturalmente (mesmo documento, par débito/crédito,
  // mesma titularidade), não pelo nome de um usuário específico.
];

// Regras GLOBAIS do FiFlow: comerciantes/redes inequívocos que valem para
// TODA conta, inclusive conta nova sem nenhuma regra própria. Ficam atrás
// das regras do usuário (prioridade alta = avaliadas por último) e nunca
// contêm dado pessoal de nenhum usuário. Sem esta camada, conta nova
// importava com userRules vazio e comerciantes óbvios caíam em "Outros".
export const GLOBAL_SYSTEM_RULES = [
  { id: 'sys-sendas-supermercado', pattern: 'SENDAS DISTRIBUIDORA', cat: 'Supermercado', isRegex: false, isTransfer: false, origin: 'system', priority: 9001 },
  { id: 'sys-linq-internet', pattern: 'LINQ TELECOMUNICACOES', cat: 'Internet / TV a Cabo', isRegex: false, isTransfer: false, origin: 'system', priority: 9002 },
  { id: 'sys-samsung-eletronicos', pattern: 'SAMSUNG', cat: 'Eletrônicos', isRegex: false, isTransfer: false, origin: 'system', priority: 9003 }
];

export function isSystemRule(rule) {
  return Boolean(rule && (rule.origin === 'system' || String(rule.id || '').startsWith('sys-')));
}

// Lista efetiva de regras de um usuário: as dele primeiro (prioridade
// própria), depois as globais do sistema. Dedupe por id.
export function effectiveUserRules(userRules = []) {
  const seen = new Set();
  const out = [];
  for (const r of [...(Array.isArray(userRules) ? userRules : []), ...GLOBAL_SYSTEM_RULES]) {
    if (!r || !r.pattern) continue;
    const id = String(r.id || r.pattern);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(r);
  }
  return out;
}

export const VALID_CATEGORIES = new Set(categorizationEngine.VALID_CATEGORIES);
export const CATEGORY_TAXONOMY = categorizationEngine.CATEGORY_TAXONOMY;

const INVESTMENT_CATEGORIES = new Set(['Investimento / Aplicação', 'Rendimento Financeiro']);

function normalizeText(s = '') {
  return String(s).toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
}

export function normalizeHexColor(color, fallback = '#0C4F41') {
  if (!color || typeof color !== 'string') return fallback;
  const trimmed = color.trim();
  if (!trimmed) return fallback;
  if (trimmed.startsWith('#')) return trimmed;
  if (/^[0-9a-fA-F]{3,8}$/.test(trimmed)) return `#${trimmed}`;
  return fallback;
}

const INSTITUTION_PATTERNS = [
  { r: /SANTANDER/i, bankName: 'Santander', bankCode: '033', color: '#EC0000' },
  { r: /PIC\s*PAY/i, bankName: 'PicPay', bankCode: '380', color: '#00A94F' },
  { r: /NUBANK|NU PAGAMENTOS|ROXINHO/i, bankName: 'Nubank', bankCode: '260', color: '#820AD1' },
  { r: /ITA[UÚ]|UNICLASS|PERSONNALIT/i, bankName: 'Itaú', bankCode: '341', color: '#EC7000' },
  { r: /BRADESCO|\bNEXT\b/i, bankName: 'Bradesco', bankCode: '237', color: '#006699' },
  { r: /BANCO DO BRASIL|\bBB\b/i, bankName: 'Banco do Brasil', bankCode: '001', color: '#003366' },
  { r: /CAIXA ECON|\bCEF\b|\bCAIXA\b/i, bankName: 'Caixa Econômica', bankCode: '104', color: '#004A8D' },
  { r: /\bINTER\b/i, bankName: 'Inter', bankCode: '077', color: '#E56300' },
  { r: /C6\s*BANK|\bC6\b/i, bankName: 'C6 Bank', bankCode: '336', color: '#1A1A1A' },
  { r: /\bBTG\b/i, bankName: 'BTG Pactual', bankCode: '208', color: '#1A1A1A' },
  { r: /\bXP\b/i, bankName: 'XP Investimentos', bankCode: '102', color: '#1A1A2E' },
  { r: /MERCADO\s*PAGO/i, bankName: 'Mercado Pago', bankCode: '323', color: '#009EE3' },
  { r: /PAGBANK|PAGSEGURO/i, bankName: 'PagBank', bankCode: '290', color: '#00A94F' },
  { r: /ORIGINAL/i, bankName: 'Banco Original', bankCode: '212', color: '#6A2875' },
  { r: /SICREDI/i, bankName: 'Sicredi', bankCode: '748', color: '#3FA110' },
  { r: /SICOOB|BANCOOB/i, bankName: 'Sicoob', bankCode: '756', color: '#003641' },
  { r: /SAFRA/i, bankName: 'Banco Safra', bankCode: '422', color: '#1D252D' },
  { r: /\bNEON\b/i, bankName: 'Neon', bankCode: '735', color: '#00A4EF' },
  { r: /WILL\s*BANK/i, bankName: 'Will Bank', bankCode: '280', color: '#1F1F1F' },
  { r: /\bNOMAD\b/i, bankName: 'Nomad', bankCode: '000', color: '#1A1A1A' },
  { r: /BANRISUL/i, bankName: 'Banrisul', bankCode: '041', color: '#004B8D' },
  { r: /BANCO\s*PAN|\bPAN\b/i, bankName: 'Banco Pan', bankCode: '623', color: '#00A8E8' },
  { r: /\bBMG\b/i, bankName: 'Banco BMG', bankCode: '318', color: '#FF6600' },
  { r: /DAYCOVAL/i, bankName: 'Banco Daycoval', bankCode: '707', color: '#003366' },
  { r: /SOFISA/i, bankName: 'Banco Sofisa', bankCode: '637', color: '#00685E' },
  { r: /\bCORA\b/i, bankName: 'Cora', bankCode: '403', color: '#FE3E6D' },
  { r: /\bSTONE\b/i, bankName: 'Stone', bankCode: '197', color: '#00A868' },
  { r: /\bBRB\b/i, bankName: 'BRB', bankCode: '070', color: '#005CA9' },
  { r: /UNICRED/i, bankName: 'Unicred', bankCode: '136', color: '#0B5D3F' }
];

/**
 * Infere a marca real do banco mesmo quando o conector agregador retorna "MeuPluggy"
 */
export function inferInstitutionBrand(item, pluggyAccounts = [], preferredBank = null) {
  const connectorName = item?.connector?.name || '';
  const connectorId = item?.connector?.id ? String(item.connector.id) : '0';
  const connectorColor = normalizeHexColor(item?.connector?.primaryColor, '#0C4F41');
  const isGenericAggregator = !connectorName || /MEU\s*PLUGGY|PLUGGY|SANDBOX|OPEN FINANCE/i.test(connectorName);

  const probeText = [
    isGenericAggregator ? '' : connectorName,
    ...(pluggyAccounts || []).map(a => `${a.name || ''} ${a.marketingName || ''} ${a.bankData?.transferNumber || ''}`)
  ].join(' ');

  for (const inst of INSTITUTION_PATTERNS) {
    if (inst.r.test(probeText)) {
      return {
        bankName: inst.bankName,
        bankCode: inst.bankCode,
        color: inst.color
      };
    }
  }

  if (isGenericAggregator) {
    if (preferredBank && preferredBank.name && !/MEU\s*PLUGGY|PLUGGY/i.test(preferredBank.name)) {
      return {
        bankName: String(preferredBank.name).trim(),
        bankCode: String(preferredBank.code || connectorId),
        color: normalizeHexColor(preferredBank.color, '#0C4F41')
      };
    }
    const firstAccLabel = (pluggyAccounts || [])
      .map(a => (a.marketingName || a.name || '').trim())
      .find(n => n && !/^(conta|cart[aã]o|credit|checking)/i.test(n));
    if (firstAccLabel) {
      return {
        bankName: firstAccLabel,
        bankCode: connectorId,
        color: '#0C4F41'
      };
    }
    return {
      bankName: 'Instituição Open Finance',
      bankCode: connectorId,
      color: '#0C4F41'
    };
  }

  return {
    bankName: connectorName || 'Instituição Financeira',
    bankCode: connectorId,
    color: connectorColor
  };
}

const FATURA_PATTERNS = [
  /PAGAMENTO.*FATURA/i, /PAGTO.*FATURA/i, /PAG.*FATURA/i, /LIQ.*FATURA/i,
  /LIQUIDACAO.*FATURA/i, /PGTO.*CARTAO/i, /PAG.*CARTAO/i, /FATURA.*CARTAO/i,
  /PAGAMENTO CARTAO/i, /PAGAMENTO DE FATURA/i, /DEBITO.*FATURA/i,
  /PAGAMENTO EFETUADO.*(FATURA|CARTAO)/i,
  /PGTO.*(TITULO|COBRANCA).*(CARTAO|INTER|NUBANK|ITAU|BRADESCO|SANTANDER|BB|CAIXA|C6)/i,
  /PAGAMENTO.*(TITULO|COBRANCA).*(CARTAO|INTER|NUBANK|ITAU|BRADESCO|SANTANDER|BB|CAIXA|C6)/i,
  /PAGTO ELETRON COBRANCA/i, /PGTO ELETRON COBRANCA/i, /INT PAG TITULO/i,
  /PAGTO\s+DEBITO\s+AUTOMATICO/i, /PAGAMENTO\s+DEBITO\s+AUTOMATICO/i, /PGTO\s+DEBITO\s+AUTOMATICO/i,
  /DEBITO AUTOMATICO.*(CARTAO|FATURA)/i, /DEB.*(AUTOMATICO|AUT).*CARTAO/i,
  /DEB\.? AUT\.? CARTAO/i, /DEB\.? AUTOMATICO FATURA/i,
  /PAGTO.*BOLETO.*CARTAO/i, /PGTO.*BOLETO.*(CARTAO|INTER|NUBANK)/i,
  /PAGAMENTO.*BOLETO.*(CARTAO|FATURA)/i, /CREDITO DE PAGAMENTO/i,
  /LIQ.*TITULO.*CARTAO/i, /LIQUIDACAO.*CARTAO/i, /AUTOPAGAMENTO.*FATURA/i,
  /PAGTO.*FATURA/i, /PGTO.*FATURA/i, /PAGAMENTO.*FATURA/i,
  /PAGTO.*CARTAO/i, /PGTO.*CARTAO/i, /PAGAMENTO.*CARTAO/i,
];

const INTER_ACCOUNT_PATTERNS = [
  /TRANSFERENCIA ENTRE CONTAS/i, /TRANSF\.? ?ENTRE CONTAS/i,
  /PIX.*PARA.*CONTA/i, /TRANSFERENCIA.*PROPRIA/i, /TRANSF.*PROPRIA/i,
  /MESMA TITULARIDADE/i, /MESMO TITULAR/i, /CONTA PROPRIA/i, /CONTAS PROPRIAS/i,
  /TRANSF.*MESMA TIT/i, /PIX.*MESMA TIT/i, /TED.*MESMA TIT/i, /TEF.*MESMA TIT/i, /DOC.*MESMA TIT/i,
  /PIX.*CONTA PROPRIA/i, /PIX.*MESMO TITULAR/i, /TRANSF.*ENTRE.*MINHAS.*CONTAS/i,
  /PIX.*(MESMA TIT|MESMO TIT|TITULARIDADE|CONTA PROPRIA|MINHAS CONTAS)/i,
  /TRANSF.*(MESMA TIT|MESMO TIT|TITULARIDADE|CONTA PROPRIA|MINHAS CONTAS)/i,
];

// Tradução das categorias em inglês retornadas pela API Pluggy v2 para a taxonomia oficial FiFlow
const PLUGGY_CATEGORY_MAP = {
  'eating out': 'Restaurante',
  'restaurants': 'Restaurante',
  'food and drinks': 'Café / Lanchonete',
  'food delivery': 'Delivery de Comida',
  'groceries': 'Supermercado',
  'supermarkets': 'Supermercado',
  'bakery': 'Padaria',
  'salary': 'Salário',
  'retirement': 'Previdência Privada',
  'pension': 'Previdência Privada',
  'proceeds interests and dividends': 'Rendimento Financeiro',
  'interests charged': 'Tarifa Bancária',
  'bank fees': 'Tarifa Bancária',
  'credit card fees': 'Tarifa Bancária',
  'taxes on financial operations': 'IOF',
  'taxes': 'IR / Imposto de Renda',
  'parking': 'Estacionamento',
  'tolls': 'Pedágio',
  'toll': 'Pedágio',
  'gas stations': 'Combustível',
  'taxi and ride-hailing': 'Uber / 99 / Táxi',
  'public transit': 'Ônibus / Metrô',
  'car rental': 'Aluguel de Veículo',
  'automotive': 'Manutenção do Veículo',
  'vehicle maintenance': 'Manutenção do Veículo',
  'vehicle insurance': 'Seguro de Veículo',
  'airlines': 'Passagem Aérea',
  'airline': 'Passagem Aérea',
  'travel': 'Viagem e Turismo',
  'accomodation': 'Hospedagem',
  'accommodation': 'Hospedagem',
  'hotels': 'Hospedagem',
  'school': 'Escola / Mensalidade',
  'university': 'Faculdade / Curso Superior',
  'college': 'Faculdade / Curso Superior',
  'education': 'Curso Livre / EAD',
  'bookstore': 'Livros',
  'books': 'Livros',
  'office supplies': 'Material Escolar',
  'water': 'Água e Esgoto',
  'electricity': 'Energia Elétrica',
  'gas': 'Gás',
  'rent': 'Aluguel',
  'housing': 'Aluguel',
  'condominium': 'Condomínio',
  'urban land and building tax': 'IPTU',
  'houseware': 'Móveis e Decoração',
  'furniture': 'Móveis e Decoração',
  'home maintenance': 'Manutenção e Reparos',
  'telecommunications': 'Internet / TV a Cabo',
  'internet': 'Internet / TV a Cabo',
  'cable tv': 'Internet / TV a Cabo',
  'mobile': 'Telefone Celular',
  'digital services': 'Assinaturas Digitais',
  'video streaming': 'Streaming (Vídeo)',
  'music streaming': 'Streaming (Música)',
  'software': 'Tech / IA / Software',
  'clothing': 'Roupas e Calçados',
  'apparel': 'Roupas e Calçados',
  'pharmacy': 'Farmácia',
  'healthcare': 'Consulta Médica',
  'doctor': 'Consulta Médica',
  'hospital clinics and labs': 'Consulta Médica',
  'dentist': 'Dentista',
  'health insurance': 'Plano de Saúde',
  'gyms and fitness centers': 'Academia / Esporte',
  'sports': 'Academia / Esporte',
  'optometry': 'Óculos e Ótica',
  'personal care': 'Cosméticos e Higiene',
  'beauty': 'Salão / Barbearia',
  'pet supplies and vet': 'Pet / Veterinário',
  'electronics': 'Eletrônicos',
  'online shopping': 'Compras Online',
  'cinema': 'Cinema / Teatro / Shows',
  'tickets': 'Cinema / Teatro / Shows',
  'entertainment': 'Cinema / Teatro / Shows',
  'leisure': 'Clube e Lazer',
  'gambling': 'Jogos e Hobbies',
  'games': 'Jogos e Hobbies',
  'donations': 'Presente / Doação',
  'gifts': 'Presente / Doação',
  'loans and financing': 'Empréstimo / Financiamento',
  'life insurance': 'Seguro de Vida',
  'insurance': 'Seguro Residencial',
  'investments': 'Investimento / Aplicação',
  'fixed income': 'Investimento / Aplicação',
  'variable income': 'Investimento / Aplicação',
  'mutual funds': 'Investimento / Aplicação',
  'automatic investment': 'Investimento / Aplicação',
  'laundry': 'Lavanderia e Tinturaria',
  'dry cleaning': 'Lavanderia e Tinturaria',
  'cleaning services': 'Limpeza e Produtos do Lar',
  'domestic services': 'Serviço Doméstico',
  'domestic service': 'Serviço Doméstico',
  'gardening': 'Jardinagem e Piscina',
  'pool services': 'Jardinagem e Piscina',
  'security': 'Segurança Residencial',
  'convenience store': 'Conveniência / Lanches',
  'convenience stores': 'Conveniência / Lanches',
  'convenience': 'Conveniência / Lanches',
  'farmers market': 'Feira Livre / Sacolão',
  'car wash': 'Lavagem e Estética Automotiva',
  'baby care': 'Fraldas e Cuidados do Bebê',
  'extracurricular': 'Atividades Extracurriculares',
  'alimony': 'Pensão Alimentícia',
  'elderly care': 'Apoio Familiar e Idosos',
  'payroll taxes': 'DAS / MEI / Simples Nacional',
  'social security': 'INSS / Previdência Social',
  'notary and registry': 'Taxas Governamentais / Cartório'
};

export const extractBrazilDate = adapterExtractBrazilDate;

/**
 * Normaliza e classifica uma transação bruta do Pluggy
 */
export function normalizePluggyTransaction(rawTx, account, userRules = [], adapter = pluggyAdapter) {
  // Fronteira modular: payload do provedor vira DTO canônico no adapter;
  // daqui em diante o núcleo só conhece o DTO (trocar provedor = novo adapter).
  const dto = adapter.toCanonicalTransaction(rawTx, account);
  const desc = dto.description;
  const merchantName = dto.merchantName;
  const payerName = dto.payerName;
  const receiverName = dto.receiverName;
  const payerDoc = dto.payerDocument;
  const receiverDoc = dto.receiverDocument;
  const fullText = `${desc} ${merchantName} ${payerName} ${receiverName} ${payerDoc} ${receiverDoc}`.trim();
  const normalizedFull = normalizeText(fullText);
  const normalizedDesc = normalizeText(desc);
  const rawAmount = dto.rawAmount;
  const isCreditCard = dto.accountType === 'credit';
  const dateStr = dto.date;
  const period = dto.period;

  let assignedCat = null;
  let isTransfer = false;
  let isInvestment = false;
  let categorySource = 'auto';
  let categoryConfidence = null;
  let categoryJustification = null;
  let merchantKey = null;
  let merchantDisplayName = null;
  let needsIdentification = false;
  let ruleAppliedId = null;
  const normalizedMerchant = categorizationEngine.normalizeDescription(desc);
  merchantKey = normalizedMerchant.merchantKey;
  merchantDisplayName = normalizedMerchant.displayName;

  // 1. Regras do usuário + regras globais do sistema. Regra do usuário
  // SEMPRE vence a global (grupo do usuário primeiro; prioridade ordena
  // dentro de cada grupo) — sem isso, uma regra pessoal sem prioridade
  // explícita (default 9999) perderia para a global (9001+).
  // Conta nova tem userRules vazio, mas as globais rodam desde a primeira
  // importação — regra é o INÍCIO do pipeline, não um retoque posterior.
  const orderedRules = effectiveUserRules(userRules)
    .filter((r) => r && r.pattern)
    .sort((a, b) => (Number(isSystemRule(a)) - Number(isSystemRule(b))) ||
      ((Number(a.priority) || 9999) - (Number(b.priority) || 9999)));

  const absAmount = Math.abs(rawAmount);
  const accIdStr = String(account?.id || '');

  for (const rule of orderedRules) {
    if (rule.accountId && accIdStr && String(rule.accountId) !== accIdStr) continue;
    if (rule.minAmount !== null && rule.minAmount !== undefined && rule.minAmount !== '' && absAmount < Number(rule.minAmount)) continue;
    if (rule.maxAmount !== null && rule.maxAmount !== undefined && rule.maxAmount !== '' && absAmount > Number(rule.maxAmount)) continue;

    let match = false;
    if (rule.isRegex) {
      try {
        const re = new RegExp(rule.pattern, 'i');
        match = re.test(fullText) || re.test(normalizedFull);
      } catch (e) { }
    } else {
      const needle = normalizeText(rule.pattern);
      match = Boolean(needle) && normalizedFull.includes(needle);
    }
    const targetRuleCat = String(rule.cat || '').trim();
    if (match && targetRuleCat) {
      assignedCat = targetRuleCat;
      const lowerCat = targetRuleCat.toLowerCase();
      if (rule.isTransfer || lowerCat.includes('transferência') || lowerCat.includes('transferencia') || targetRuleCat === 'Pagamento de Fatura' || targetRuleCat === 'Mesada / Transferência Familiar') {
        isTransfer = true;
      }
      if (!isTransfer && INVESTMENT_CATEGORIES.has(targetRuleCat)) {
        isInvestment = true;
      }
      categorySource = 'rule';
      categoryConfidence = 0.99;
      categoryJustification = isSystemRule(rule)
        ? 'Regra global do FiFlow (vale para todas as contas).'
        : 'Regra manual do usuário.';
      ruleAppliedId = rule.id || null;
      break;
    }
  }

  // 2. Detecção de Pagamento de Fatura de Cartão (liquidação de passivo)
  const rawPluggyCat = dto.bankCategory;
  if (!assignedCat) {
    if (rawPluggyCat === 'credit card payment' || FATURA_PATTERNS.some(p => p.test(normalizedDesc))) {
      assignedCat = 'Pagamento de Fatura';
      isTransfer = true;
      categorySource = 'keyword';
      categoryConfidence = 0.95;
      categoryJustification = 'Pagamento de fatura identificado na descrição/categoria do banco.';
    }
  }

  // 3. Detecção de Transferências Próprias (mesmo CPF/CNPJ ou padrão explícito)
  const sameDocumentTransfer = Boolean(payerDoc && receiverDoc && payerDoc.length >= 11 && payerDoc === receiverDoc);
  if (!assignedCat) {
    if (sameDocumentTransfer || rawPluggyCat === 'same person transfer' || INTER_ACCOUNT_PATTERNS.some(p => p.test(normalizedFull))) {
      const isInflow = isCreditCard ? dto.providerDirection === 'credit' : rawAmount >= 0;
      assignedCat = isInflow ? 'Transferência Recebida' : 'Transferência Enviada';
      isTransfer = true;
      categorySource = 'keyword';
      categoryConfidence = 0.95;
      categoryJustification = 'Transferência própria identificada estruturalmente.';
    }
  }

  // 4. Detecção de Investimentos: rendimento (receita) vs aplicação/resgate (movimentação patrimonial)
  if (!assignedCat) {
    const isYield =
      dto.operationType === 'RENDIMENTO_APLIC_FINANCEIRA' ||
      /REMUNERACAO.*APLICAC|RENDIMENTO.*APLICAC|JUROS.*APLICAC|JUROS.*CREDIT|APLICACAO.*RENDEU|CDB.*VENCEU/i.test(normalizedDesc);
    if (isYield) {
      assignedCat = 'Rendimento Financeiro';
      isInvestment = true;
      categorySource = 'keyword';
      categoryConfidence = 0.92;
      categoryJustification = 'Rendimento de aplicação identificado na descrição.';
    } else if (/APLICACAO AUTOMATICA|RESGATE.*(APLICAC|CDB|RDB|INVEST|POUPANCA)|APLICACAO.*(CDB|RDB|LCI|LCA|POUPANCA|INVEST)/i.test(normalizedDesc)) {
      assignedCat = 'Investimento / Aplicação';
      isInvestment = true;
      categorySource = 'keyword';
      categoryConfidence = 0.92;
      categoryJustification = 'Movimentação de investimento identificada na descrição.';
    }
  }

  // 5. Motor único Fase 2: dicionário/palavras-chave com confiança.
  // Regra manual já venceu acima; pessoa física sem regra vira identificação,
  // nunca chute genérico. IA não é chamada na sincronização.
  let engineResult = null;
  if (!assignedCat) {
    engineResult = categorizationEngine.classifyTransaction(
      { description: desc, amount: rawAmount, accountType: dto.accountType, direction: dto.direction },
      { rules: [] }
    );
    merchantKey = engineResult.merchantKey;
    merchantDisplayName = engineResult.estabelecimento_normalizado;
    needsIdentification = Boolean(engineResult.needsIdentification);
    if (engineResult.category) {
      assignedCat = engineResult.category;
      categorySource = engineResult.source;
      categoryConfidence = engineResult.confidence;
      categoryJustification = engineResult.justification;
      if (assignedCat === 'Pagamento de Fatura' || assignedCat === 'Mesada / Transferência Familiar') isTransfer = true;
      else if (INVESTMENT_CATEGORIES.has(assignedCat)) isInvestment = true;
    }
  }

  // 6. Categoria do banco só como evidência média, sem sobrescrever
  // identificação de pessoa física nem virar chute genérico.
  // Correção conta nova (2026-12-27): o veto antigo era
  // `!needsIdentification`, mas o motor marca needsIdentification para
  // TODO resíduo sem categoria — o fallback do banco nunca rodava e até
  // comerciante com categoria Pluggy mapeada (SENDAS → "Groceries")
  // caía em "Outros" na primeira importação. O veto correto é apenas
  // pessoa física (nome de pessoa não vira categoria de banco).
  if (!assignedCat && !engineResult?.normalized?.isPersonLike && rawPluggyCat && PLUGGY_CATEGORY_MAP[rawPluggyCat]) {
    assignedCat = PLUGGY_CATEGORY_MAP[rawPluggyCat];
    if (INVESTMENT_CATEGORIES.has(assignedCat)) isInvestment = true;
    categorySource = 'bank';
    categoryConfidence = 0.72;
    categoryJustification = 'Categoria específica informada pela instituição via Open Finance.';
  }

  // 7. Placeholder de armazenamento, explicitamente pendente de identificação.
  if (!assignedCat) {
    if (!isCreditCard && /^PIX RECEBIDO/i.test(normalizedDesc) && rawAmount > 0) {
      assignedCat = 'PIX Recebido';
      categorySource = 'keyword';
      categoryConfidence = 0.88;
      categoryJustification = 'Pix recebido identificado na descrição.';
    } else if (!isCreditCard && /^TED RECEBIDA/i.test(normalizedDesc) && rawAmount > 0) {
      assignedCat = 'Outros Recebimentos';
      categorySource = 'identification';
      categoryConfidence = 0.3;
      categoryJustification = 'Recebimento sem evidência suficiente; precisa de identificação.';
      needsIdentification = true;
    } else {
      const isInflow = isCreditCard ? dto.providerDirection === 'credit' : rawAmount > 0;
      assignedCat = isInflow ? 'Outros Recebimentos' : 'Outros';
      categorySource = 'identification';
      categoryConfidence = engineResult?.confidence ?? 0.3;
      categoryJustification = engineResult?.justification || 'Sem evidência suficiente; precisa de identificação.';
      needsIdentification = true;
    }
  }

  // Garantia estrita de conformidade com CATEGORY_TAXONOMY
  if (!VALID_CATEGORIES.has(assignedCat)) {
    assignedCat = rawAmount > 0 && !isCreditCard ? 'Outros Recebimentos' : 'Outros';
    categorySource = 'identification';
    categoryConfidence = 0.3;
    categoryJustification = 'Categoria fora da taxonomia; precisa de identificação.';
    needsIdentification = true;
    ruleAppliedId = null;
  }

  // Convenção de valor FiFlow:
  // Em conta corrente: débito é negativo (-), crédito é positivo (+).
  // Em cartão de crédito: compra é positiva (+), estorno/pagamento de fatura é negativo (-).
  let amount = rawAmount;
  if (isCreditCard) {
    if (assignedCat === 'Pagamento de Fatura' || dto.providerDirection === 'credit') {
      amount = -Math.abs(rawAmount);
    } else if (dto.providerDirection === 'debit') {
      amount = Math.abs(rawAmount);
    } else {
      amount = rawAmount < 0 ? Math.abs(rawAmount) : -Math.abs(rawAmount);
    }
  }

  const cleanId = dto.externalId;

  return {
    id: `tx-of-${cleanId}`,
    accountId: account ? account.id : 'acc-default',
    date: dateStr,
    period: period,
    amount: Math.round(amount * 100) / 100,
    description: desc,
    cat: assignedCat,
    categorySource,
    categoryLayer: categorySource,
    categoryConfidence,
    categoryJustification,
    merchantKey,
    merchantDisplayName,
    needsIdentification,
    ruleAppliedId,
    isTransfer: Boolean(isTransfer),
    isInvestment: Boolean(isInvestment),
    hash: `of-${cleanId}`,
    dedupeKey: `of-${cleanId}`,
    status: dto.status === 'settled' ? 'Liquidado' : 'Pendente',
    openFinance: true,
    pluggyTransactionId: rawTx.id,
    provider: dto.provider,
    externalId: dto.externalId,
    canonicalId: dto.canonicalId,
    currency: dto.currency,
    direction: assignedCat === 'Pagamento de Fatura' ? 'bill_payment' : dto.direction,
    operationType: dto.operationType,
    // Resíduo 4: sem accountType na transação, compra de cartão órfã (conta
    // removida/reconectada) perdia a identidade de cartão na leitura.
    accountType: isCreditCard ? 'credit' : (account?.type || 'checking'),
    billId: dto.billId,
    billForecastDate: dto.billForecastDate,
    installmentNumber: dto.installmentNumber,
    totalInstallments: dto.totalInstallments
  };
}

/**
 * Mesmo pipeline de normalização/categorização da Pluggy para OUTRO
 * provedor Open Finance: basta passar o adapter canônico dele (ex.:
 * malvoAdapter). O DTO define provider/externalId/canonicalId; o campo
 * legado pluggyTransactionId carrega o id do provedor por compatibilidade
 * com as chaves de merge/persistência existentes.
 */
export function normalizeProviderTransaction(rawTx, account, userRules = [], adapter) {
  if (!adapter || typeof adapter.toCanonicalTransaction !== 'function') {
    throw new Error('normalizeProviderTransaction: adapter canônico é obrigatório');
  }
  return normalizePluggyTransaction(rawTx, account, userRules, adapter);
}

const PASS_GENERIC_CATEGORIES = new Set(['Outros', 'Outros Recebimentos', 'Serviços', 'Excepcional']);

/**
 * Passe de categorização no INÍCIO de todo sync/import (conta nova e
 * pendentes antigos). O normalize da ingestão roda sem histórico e sem
 * regras quando a conta é nova; este passe fecha o buraco sobre a store
 * já montada:
 *  1. regras do usuário + regras globais do sistema;
 *  2. motor (dicionário/palavra-chave/histórico da própria store) com
 *     aplicação só em ação "aplicar" (confiança ≥ 0,85).
 * Preserva SEMPRE: categoria manual (userEditedCat), natureza estrutural
 * (structuralNature), soft-delete e lançamentos de demonstração.
 * Retorna { appliedCount, bySource, affectedTransactions }.
 */
export function applyCategorizationPass(transactions = [], userRules = []) {
  const list = Array.isArray(transactions) ? transactions : [];
  const rules = effectiveUserRules(userRules)
    .filter((r) => r && r.pattern)
    .sort((a, b) => (Number(isSystemRule(a)) - Number(isSystemRule(b))) ||
      ((Number(a.priority) || 9999) - (Number(b.priority) || 9999)));
  // Histórico congelado (cópia rasa) para a camada de histórico do motor:
  // mutar a lista durante o passe não pode contaminar o índice.
  const historySnapshot = list
    .filter((t) => t && t.cat && !PASS_GENERIC_CATEGORIES.has(t.cat))
    .map((t) => ({ description: t.description, cat: t.cat, userEditedCat: Boolean(t.userEditedCat), categorySource: t.categorySource }));

  const affected = [];
  const bySource = {};
  const isPending = (t) => Boolean(
    t.needsIdentification ||
    t.categorySource === 'identification' ||
    PASS_GENERIC_CATEGORIES.has(String(t.cat || 'Outros'))
  );

  for (const tx of list) {
    if (!tx || tx.deletedAt || tx.isDemo || tx.userEditedCat || tx.structuralNature) continue;
    if (!isPending(tx)) continue;
    const desc = String(tx.description || '');
    if (!desc) continue;
    const normalizedFull = normalizeText([desc, tx.merchantDisplayName || ''].join(' '));
    const absAmount = Math.abs(Number(tx.amount) || 0);

    let applied = null;
    for (const rule of rules) {
      if (rule.accountId && tx.accountId && String(rule.accountId) !== String(tx.accountId)) continue;
      if (rule.minAmount !== null && rule.minAmount !== undefined && rule.minAmount !== '' && absAmount < Number(rule.minAmount)) continue;
      if (rule.maxAmount !== null && rule.maxAmount !== undefined && rule.maxAmount !== '' && absAmount > Number(rule.maxAmount)) continue;
      let match = false;
      if (rule.isRegex) {
        try { match = new RegExp(rule.pattern, 'i').test(normalizedFull); } catch (e) { match = false; }
      } else {
        const needle = normalizeText(rule.pattern);
        match = Boolean(needle) && normalizedFull.includes(needle);
      }
      const target = String(rule.cat || '').trim();
      if (match && target && VALID_CATEGORIES.has(target) && target !== tx.cat) {
        applied = {
          cat: target, source: 'rule', confidence: 0.99,
          justification: isSystemRule(rule)
            ? 'Regra global do FiFlow (vale para todas as contas).'
            : 'Regra manual do usuário.',
          ruleAppliedId: rule.id || null,
          isTransfer: Boolean(rule.isTransfer) || target === 'Pagamento de Fatura' || target === 'Mesada / Transferência Familiar',
          isInvestment: INVESTMENT_CATEGORIES.has(target)
        };
        break;
      }
    }

    if (!applied) {
      const result = categorizationEngine.classifyTransaction(
        { description: desc, amount: Number(tx.amount) || 0, accountType: tx.accountType || 'checking', direction: tx.direction },
        { rules: [], historyTransactions: historySnapshot }
      );
      if (result && result.action === 'aplicar' && result.category &&
          VALID_CATEGORIES.has(result.category) && !PASS_GENERIC_CATEGORIES.has(result.category) &&
          result.category !== tx.cat) {
        applied = {
          cat: result.category, source: result.source, confidence: result.confidence,
          justification: result.justification, ruleAppliedId: null,
          isTransfer: result.category === 'Pagamento de Fatura' || result.category === 'Mesada / Transferência Familiar',
          isInvestment: INVESTMENT_CATEGORIES.has(result.category)
        };
        tx.merchantKey = result.merchantKey || tx.merchantKey;
        tx.merchantDisplayName = result.estabelecimento_normalizado || tx.merchantDisplayName;
      }
    }

    if (!applied) continue;
    tx.cat = applied.cat;
    tx.categorySource = applied.source;
    tx.categoryLayer = applied.source;
    tx.categoryConfidence = applied.confidence;
    tx.categoryJustification = applied.justification;
    tx.ruleAppliedId = applied.ruleAppliedId;
    tx.isTransfer = applied.isTransfer;
    tx.isInvestment = applied.isInvestment;
    tx.needsIdentification = false;
    bySource[applied.source] = (bySource[applied.source] || 0) + 1;
    affected.push(tx);
  }

  return { appliedCount: affected.length, bySource, affectedTransactions: affected };
}

/**
 * Extrai tokens e radical normalizado do estabelecimento para deduplicação segura
 */
export function extractMerchantFingerprint(desc) {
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

  const rawTokens = s.split(/\s+/).filter(w => w.length > 1 && !noise.has(w));
  const collapsed = rawTokens.join('');
  return { tokens: new Set(rawTokens), collapsed, parcela };
}

/**
 * Avalia se duas descrições de transação na mesma conta e mesma data representam o mesmo lançamento
 */
export function areDuplicateDescriptions(desc1, desc2) {
  if (!desc1 || !desc2) return false;
  if (desc1.trim().toUpperCase() === desc2.trim().toUpperCase()) return true;

  const f1 = extractMerchantFingerprint(desc1);
  const f2 = extractMerchantFingerprint(desc2);

  // Se ambas possuem indicação de parcela e as parcelas forem diferentes, não são duplicatas
  if (f1.parcela && f2.parcela && f1.parcela !== f2.parcela) return false;

  // Radical colapsado idêntico (ex.: DL*UberRides e DL UberRides)
  if (f1.collapsed && f2.collapsed && f1.collapsed === f2.collapsed && f1.collapsed.length >= 4) {
    return true;
  }

  // Se um radical contém o outro (ex.: LOCALIZA COBRANCA vs LOCALIZA COBRANCA B)
  if (f1.collapsed.length >= 6 && f2.collapsed.length >= 6) {
    if (f1.collapsed.includes(f2.collapsed) || f2.collapsed.includes(f1.collapsed)) {
      return true;
    }
  }

  // Interseção de tokens significativos
  if (f1.tokens.size > 0 && f2.tokens.size > 0) {
    let interCount = 0;
    for (const t of f1.tokens) {
      if (f2.tokens.has(t)) interCount++;
    }
    const unionSize = new Set([...f1.tokens, ...f2.tokens]).size;
    if (interCount >= 2 || (interCount === 1 && [...f1.tokens].some(t => f2.tokens.has(t) && t.length >= 6))) {
      if (interCount / unionSize >= 0.4) return true;
    }
  }

  return false;
}

/**
 * Mecanismo de Deduplicação Bancária Inteligente
 * Remove transações idênticas ou redundantes na mesma conta, mesma data e mesmo valor
 */
export function deduplicateTransactions(transactions) {
  if (!Array.isArray(transactions) || transactions.length === 0) {
    return { deduplicated: [], removedCount: 0, removedIds: [] };
  }
  // Soft-deletados ficam fora da deduplicação: nunca são removidos de vez
  // (undo precisa deles) e nunca eliminam o registro Pluggy canônico.
  const softDeleted = transactions.filter((t) => t && t.deletedAt);
  if (softDeleted.length > 0) {
    const active = transactions.filter((t) => !(t && t.deletedAt));
    const inner = deduplicateTransactions(active);
    return {
      deduplicated: [...inner.deduplicated, ...softDeleted],
      removedCount: inner.removedCount,
      removedIds: inner.removedIds
    };
  }

  const groups = new Map();
  for (const t of transactions) {
    if (!t) continue;
    const aid = String(t.accountId || 'unassigned');
    const d = String(t.date || t.dateStr || '').slice(0, 10);
    const amt = Number(t.amount) || 0;
    const sign = amt >= 0 ? 'pos' : 'neg';
    const absAmt = (Math.round(Math.abs(amt) * 100) / 100).toFixed(2);
    const key = `${aid}::${d}::${absAmt}::${sign}`;

    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }

  const removedIds = [];
  const keptTransactions = [];

  for (const [key, group] of groups.entries()) {
    if (group.length === 1) {
      keptTransactions.push(group[0]);
      continue;
    }

    // Ordena para priorizar o registro canônico mais completo:
    // 1. Transação editada pelo usuário
    // 2. Transação com metadados de Open Finance
    // 3. Descrição mais detalhada/longa
    group.sort((a, b) => {
      const aUser = Boolean(a.userEditedCat);
      const bUser = Boolean(b.userEditedCat);
      if (aUser !== bUser) return bUser ? 1 : -1;

      const aOf = Boolean(a.openFinance);
      const bOf = Boolean(b.openFinance);
      if (aOf !== bOf) return bOf ? 1 : -1;

      const aDescLen = String(a.description || '').length;
      const bDescLen = String(b.description || '').length;
      return bDescLen - aDescLen;
    });

    const keptInGroup = [group[0]];
    for (let i = 1; i < group.length; i++) {
      const candidate = group[i];
      let isDuplicate = false;

      for (const canonical of keptInGroup) {
        if (areDuplicateDescriptions(canonical.description, candidate.description)) {
          isDuplicate = true;
          removedIds.push(candidate.id);
          // Herda tags/metadados se o canônico não tiver
          if (canonical.userEditedCat) {
            canonical.categorySource = canonical.categorySource || 'manual';
            canonical.categoryLayer = canonical.categoryLayer || canonical.categorySource;
            canonical.categoryConfidence = canonical.categoryConfidence ?? 1;
            canonical.categoryJustification = canonical.categoryJustification || 'Categoria definida manualmente pelo usuário.';
            canonical.needsIdentification = false;
          }
          if (!canonical.userEditedCat && candidate.userEditedCat) {
            canonical.cat = candidate.cat;
            canonical.userEditedCat = true;
            canonical.categorySource = candidate.categorySource || 'manual';
            canonical.categoryLayer = candidate.categoryLayer || canonical.categorySource;
            canonical.categoryConfidence = candidate.categoryConfidence ?? 1;
            canonical.categoryJustification = candidate.categoryJustification || 'Categoria definida manualmente pelo usuário.';
            canonical.ruleAppliedId = candidate.ruleAppliedId || null;
            canonical.merchantKey = candidate.merchantKey || canonical.merchantKey || null;
            canonical.merchantDisplayName = candidate.merchantDisplayName || canonical.merchantDisplayName || null;
            canonical.needsIdentification = false;
          }
          break;
        }
      }

      if (!isDuplicate) {
        keptInGroup.push(candidate);
      }
    }

    keptTransactions.push(...keptInGroup);
  }

  return {
    deduplicated: keptTransactions,
    removedCount: removedIds.length,
    removedIds
  };
}

/**
 * Reconciliação inteligente de Encontro de Contas (inter-account transfers & liquidações de cartão).
 * - Executa deduplicação bancária inteligente para eliminar lançamentos redundantes.
 * - Neutraliza saídas de conta corrente para pagamento de fatura, evitando duplicidade na DRE.
 * - Considera data de transferência e tolerância de saldo residual em conta para conciliação contábil.
 * - Neutraliza transferências entre contas próprias (ex.: Santander Open Finance -> Banco Inter).
 * - Vincula as transações correspondentes com transferPairId e relatedAccountId.
 */
export function reconcileInterAccountTransfers(store) {
  if (!store || !Array.isArray(store.transactions) || !Array.isArray(store.accounts)) {
    return { reconciledTransfers: 0, reconciledInvoices: 0, removedDuplicates: 0 };
  }

  // 0. Deduplicação Bancária Preventiva (soft-deletados isolados, intactos)
  const softDeletedTxs = store.transactions.filter((t) => t && t.deletedAt);
  const dedupResult = deduplicateTransactions(store.transactions);
  store.transactions = dedupResult.deduplicated.filter((t) => !(t && t.deletedAt));

  const accounts = store.accounts;
  const txs = store.transactions;
  const accMap = new Map(accounts.map(a => [a.id, a]));
  const creditAccIds = new Set(accounts.filter(a => a.type === 'credit' || a.type === 'CREDIT').map(a => a.id));
  const debitAccIds = new Set(accounts.filter(a => a.type !== 'credit' && a.type !== 'CREDIT').map(a => a.id));

  let reconciledTransfers = 0;
  let reconciledInvoices = 0;

  // Pass 1: Recategorização de segurança por padrões de texto
  for (const t of txs) {
    const desc = t.description || '';
    const norm = normalizeText(desc);
    const amount = Number(t.amount) || 0;
    const isCredit = creditAccIds.has(t.accountId);

    // Edição manual é verdade do usuário: reconciliação nunca sobrescreve.
    if (t.userEditedCat) continue;

    if (FATURA_PATTERNS.some(p => p.test(desc) || p.test(norm))) {
      t.cat = 'Pagamento de Fatura';
      t.isTransfer = true;
      t.isInvestment = false;
      t.categorySource = 'keyword';
      t.categoryLayer = 'keyword';
      t.categoryConfidence = 0.95;
      t.categoryJustification = 'Pagamento de fatura identificado estruturalmente.';
      t.needsIdentification = false;
      reconciledInvoices++;
    } else if (INTER_ACCOUNT_PATTERNS.some(p => p.test(desc) || p.test(norm))) {
      t.cat = isCredit ? 'Pagamento de Fatura' : (amount < 0 ? 'Transferência Enviada' : 'Transferência Recebida');
      t.isTransfer = true;
      t.isInvestment = false;
      t.categorySource = 'keyword';
      t.categoryLayer = 'keyword';
      t.categoryConfidence = 0.95;
      t.categoryJustification = 'Transferência própria identificada estruturalmente.';
      t.needsIdentification = false;
      reconciledTransfers++;
    }
  }

  // Pass 2: Reconciliação Débito x Cartão de Crédito (Encontro de Contas & Liquidação de Fatura)
  // Contempla transferências com mesmo valor ou com tolerância de saldo residual em conta
  const creditPayments = txs.filter(t => creditAccIds.has(t.accountId) && Number(t.amount) < 0 && !t.userEditedCat && (
    t.isTransfer ||
    t.cat === 'Pagamento de Fatura' ||
    FATURA_PATTERNS.some(p => p.test(t.description || '')) ||
    /PAGAMENTO|PAGTO|PGTO|CREDITO DE PAGAMENTO|LIQUIDACAO|RECEBIDO|COMPENSACAO|DEPOSITO|AUTOPAGAMENTO/i.test(t.description || '')
  ));

  const debitOutflows = txs.filter(t => debitAccIds.has(t.accountId) && Number(t.amount) < 0);
  const cardAccounts = accounts.filter(a => a.type === 'credit' || a.type === 'CREDIT');
  const checkingAccounts = accounts.filter(a => a.type !== 'credit' && a.type !== 'CREDIT');

  // 2.1: Detecção preventiva no débito: pagamentos/transferências para contas conhecidas do usuário
  for (const debitTx of debitOutflows) {
    if (debitTx.userEditedCat) continue;
    if (debitTx.cat === 'Pagamento de Fatura') continue;
    const descNorm = normalizeText(debitTx.description || '').toLowerCase();
    const isTransferOrPayWord = /PIX|TED|DOC|TEF|TRANSF|TRANSFERENCIA|PAGTO|PAGAMENTO|PGTO|ENVIO|LIQUIDACAO/i.test(descNorm);

    // Detecta no débito pagamentos destinados a cartões conhecidos do usuário
    for (const cardAcc of cardAccounts) {
      const cardBankNorm = normalizeText(cardAcc.bank || '').toLowerCase();
      const cardNameNorm = normalizeText(cardAcc.name || '').toLowerCase();
      const cardLastDigits = cardAcc.lastDigits ? String(cardAcc.lastDigits).trim() : '';

      const mentionsCardWord = /FATURA|CARTAO|BOLETO.*CARTAO|TITULO.*CARTAO|COBRANCA.*CARTAO|INT PAG TITULO|PAGTO ELETRON COBRANCA|PAGAMENTO TITULO/i.test(descNorm);
      const mentionsThisCardBank = [cardBankNorm, cardNameNorm].some(n => n.length >= 3 && new RegExp(`(^|[^a-z0-9])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(descNorm));
      const mentionsLastDigits = cardLastDigits.length === 4 && descNorm.includes(cardLastDigits);

      if ((mentionsCardWord && mentionsThisCardBank) || (mentionsCardWord && mentionsLastDigits) || (isTransferOrPayWord && mentionsThisCardBank && cardAccounts.length === 1 && !accounts.some(a => a.id !== debitTx.accountId && a.type !== 'credit' && a.bank && normalizeText(a.bank).toLowerCase() === cardBankNorm))) {
        debitTx.cat = 'Pagamento de Fatura';
        debitTx.isTransfer = true;
        debitTx.isInvestment = false;
        debitTx.relatedAccountId = cardAcc.id;
        reconciledInvoices++;
        break;
      }
    }

    // Detecta transferências para outras contas correntes cadastradas do usuário (mesmo antes do extrato delas chegar)
    if (!debitTx.isTransfer) {
      for (const chkAcc of checkingAccounts) {
        if (chkAcc.id === debitTx.accountId) continue;
        const chkBankNorm = normalizeText(chkAcc.bank || '').toLowerCase();
        const chkNameNorm = normalizeText(chkAcc.name || '').toLowerCase();
        const mentionsChkBank = [chkBankNorm, chkNameNorm].some(n => n.length >= 3 && new RegExp(`(^|[^a-z0-9])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`).test(descNorm));

        if (isTransferOrPayWord && mentionsChkBank) {
          debitTx.cat = 'Transferência Enviada';
          debitTx.isTransfer = true;
          debitTx.isInvestment = false;
          debitTx.relatedAccountId = chkAcc.id;
          reconciledTransfers++;
          break;
        }
      }
    }
  }

  // 2.2: Pareamento Débito <-> Cartão (Encontro de Contas & Conciliação de Saldos com Tolerância Residual)
  const candidateCardPairs = [];
  for (const cTx of creditPayments) {
    const cAmt = Math.abs(Number(cTx.amount) || 0);
    if (cAmt <= 0) continue;
    const cTime = new Date(cTx.date).getTime();
    if (isNaN(cTime)) continue;

    const cardAcc = accMap.get(cTx.accountId);
    const cardBankNorm = normalizeText(cardAcc?.bank || '').toLowerCase();
    const cardNameNorm = normalizeText(cardAcc?.name || '').toLowerCase();
    const cardLastDigits = cardAcc?.lastDigits ? String(cardAcc.lastDigits).trim() : '';

    for (const debitTx of debitOutflows) {
      if (debitTx.userEditedCat) continue;
      if (debitTx.accountId === cTx.accountId) continue;
      const debitAmt = Math.abs(Number(debitTx.amount) || 0);
      if (debitAmt <= 0) continue;
      const debitTime = new Date(debitTx.date).getTime();
      if (isNaN(debitTime)) continue;

      // Débito da transferência ocorre tipicamente no mesmo dia ou até 4 dias antes da fatura (ou 1 dia depois)
      const diffMs = cTime - debitTime;
      const diffDays = diffMs / 86400000;
      if (diffDays < -1.0 || diffDays > 5.0) continue;

      const valDiff = Math.round((cAmt - debitAmt) * 100) / 100;
      const absValDiff = Math.abs(valDiff);

      // Critério de Valor:
      // 1. Exato (diferença < R$ 0,01)
      // 2. Saldo residual coberto na conta destino (transferência menor que fatura em até R$ 500 ou 20%)
      // 3. Arredondamento para cima (transferência maior que fatura em até R$ 300 ou 15%)
      const isExact = absValDiff < 0.01;
      const isResidualCoverage = valDiff > 0 && valDiff <= 500 && (cAmt > 0 && valDiff / cAmt <= 0.20);
      const isRoundingCoverage = valDiff < 0 && absValDiff <= 300 && (cAmt > 0 && absValDiff / cAmt <= 0.15);

      if (!isExact && !isResidualCoverage && !isRoundingCoverage) continue;

      const descNorm = normalizeText(debitTx.description || '').toLowerCase();
      let score = 0;

      if (isExact) score += 25;
      else if (isResidualCoverage) score += 18;
      else score += 15;

      const absDays = Math.abs(diffDays);
      if (absDays <= 0.5) score += 15;
      else if (absDays <= 1.5) score += 12;
      else if (absDays <= 3.0) score += 8;
      else score += 4;

      const hasFaturaPattern = FATURA_PATTERNS.some(p => p.test(debitTx.description || '') || p.test(descNorm));
      if (hasFaturaPattern) score += 12;

      const mentionsCardWord = /FATURA|CARTAO|BOLETO.*CARTAO|TITULO.*CARTAO|COBRANCA.*CARTAO|INT PAG TITULO|PAGTO ELETRON COBRANCA|PAGAMENTO TITULO/i.test(descNorm);
      if (mentionsCardWord) score += 8;

      const mentionsCardBank = (cardBankNorm.length >= 3 && descNorm.includes(cardBankNorm)) || (cardNameNorm.length >= 3 && descNorm.includes(cardNameNorm));
      if (mentionsCardBank) score += 15;

      if (cardLastDigits.length === 4 && descNorm.includes(cardLastDigits)) score += 15;

      // Transferência para si mesmo para cobertura do cartão (sem nome
      // pessoal fixo: vale a marca estrutural de titularidade)
      const mentionsSelfTransfer = /TITULARIDADE|MESMO TITULAR|CONTA PROPRIA|TRANSFERENCIA ENVIADA/i.test(descNorm);
      if (mentionsSelfTransfer) score += 15;

      const hasTextEvidence = hasFaturaPattern || mentionsCardWord || mentionsCardBank || mentionsSelfTransfer ||
        (cardLastDigits.length === 4 && descNorm.includes(cardLastDigits));
      // Valor+data sozinhos não neutralizam saída: exige exato ou evidência.
      if (!isExact && !hasTextEvidence) continue;
      if (score < 40) continue;
      candidateCardPairs.push({ cTx, debitTx, score, diffDays, valDiff, cAmt, debitAmt });
    }
  }

  candidateCardPairs.sort((a, b) => b.score - a.score || Math.abs(a.diffDays) - Math.abs(b.diffDays));

  const usedCardTxIds = new Set();
  const usedDebitCardTxIds = new Set();

  for (const { cTx, debitTx, valDiff } of candidateCardPairs) {
    if (usedCardTxIds.has(cTx.id) || usedDebitCardTxIds.has(debitTx.id)) continue;
    usedCardTxIds.add(cTx.id);
    usedDebitCardTxIds.add(debitTx.id);

    const pairId = debitTx.transferPairId || cTx.transferPairId || `encontro-fatura-${debitTx.id}-${cTx.id}`;
    const dAcc = accMap.get(debitTx.accountId);
    const cAcc = accMap.get(cTx.accountId);
    const routeLabel = `${dAcc?.bank || dAcc?.name || 'Conta'} → ${cAcc?.bank || cAcc?.name || 'Cartão'}`;

    // Nota contábil de conciliação
    const note = valDiff > 0
      ? `Encontro de Contas (${routeLabel}): Cobertura de Fatura com R$ ${valDiff.toFixed(2).replace('.', ',')} de saldo residual`
      : (valDiff < 0
        ? `Encontro de Contas (${routeLabel}): Pagamento com R$ ${Math.abs(valDiff).toFixed(2).replace('.', ',')} de saldo remanescente`
        : `Encontro de Contas (${routeLabel}): Pagamento integral de fatura`);

    debitTx.cat = 'Pagamento de Fatura';
    debitTx.isTransfer = true;
    debitTx.isInvestment = false;
    debitTx.isReconciled = true;
    debitTx.reconciliationType = 'INVOICE_SETTLEMENT';
    debitTx.transferPairId = pairId;
    debitTx.relatedAccountId = cTx.accountId;
    debitTx.reconciledResidual = valDiff > 0 ? valDiff : 0;
    debitTx.reconciliationNote = note;

    cTx.cat = 'Pagamento de Fatura';
    cTx.isTransfer = true;
    cTx.isInvestment = false;
    cTx.isReconciled = true;
    cTx.reconciliationType = 'INVOICE_SETTLEMENT';
    cTx.transferPairId = pairId;
    cTx.relatedAccountId = debitTx.accountId;
    cTx.reconciledResidual = valDiff > 0 ? valDiff : 0;
    cTx.reconciliationNote = note;

    reconciledInvoices++;
  }

  // Pass 3: Reconciliação Débito x Débito (Transferências entre Contas Próprias / Open Finance x Manual)
  const usedInflowIds = new Set();
  const debitInflows = txs.filter(t => debitAccIds.has(t.accountId) && Number(t.amount) > 0);

  for (const outTx of debitOutflows) {
    if (outTx.userEditedCat) continue;
    if (outTx.cat === 'Pagamento de Fatura') continue;
    const outAmt = Math.abs(Number(outTx.amount) || 0);
    if (outAmt <= 0) continue;
    const outTime = new Date(outTx.date).getTime();
    if (isNaN(outTime)) continue;

    const outAcc = accMap.get(outTx.accountId);
    const outBankNorm = normalizeText(outAcc?.bank || '').toLowerCase();
    const outDescNorm = normalizeText(outTx.description || '').toLowerCase();

    let bestInflow = null;
    let bestScore = -1;

    for (const inTx of debitInflows) {
      if (inTx.accountId === outTx.accountId) continue;
      if (usedInflowIds.has(inTx.id) || inTx.userEditedCat) continue;

      const inAmt = Math.abs(Number(inTx.amount) || 0);
      if (Math.abs(inAmt - outAmt) >= 0.01) continue;

      const inTime = new Date(inTx.date).getTime();
      if (isNaN(inTime)) continue;
      const diffDays = Math.abs(outTime - inTime) / 86400000;
      if (diffDays > 4) continue;

      const inAcc = accMap.get(inTx.accountId);
      const inBankNorm = normalizeText(inAcc?.bank || '').toLowerCase();
      const inDescNorm = normalizeText(inTx.description || '').toLowerCase();

      let score = 0;
      if (diffDays < 0.5) score += 6;
      else if (diffDays <= 1.5) score += 4;
      else score += 2;

      const outHasPattern = INTER_ACCOUNT_PATTERNS.some(p => p.test(outTx.description || '') || p.test(outDescNorm));
      const inHasPattern = INTER_ACCOUNT_PATTERNS.some(p => p.test(inTx.description || '') || p.test(inDescNorm));
      if (outHasPattern) score += 8;
      if (inHasPattern) score += 8;

      if (inBankNorm.length >= 3 && outDescNorm.includes(inBankNorm)) score += 10;
      if (outBankNorm.length >= 3 && inDescNorm.includes(outBankNorm)) score += 10;

      const isTransferKeyword = s => /PIX|TED|DOC|TEF|TRANSF|TRANSFERENCIA/i.test(s);
      if (isTransferKeyword(outDescNorm)) score += 3;
      if (isTransferKeyword(inDescNorm)) score += 3;

      if (score > bestScore) {
        bestScore = score;
        bestInflow = inTx;
      }
    }

    if (bestInflow && bestScore >= 14) {
      usedInflowIds.add(bestInflow.id);
      const pairId = outTx.transferPairId || bestInflow.transferPairId || `transf-pair-${outTx.id}-${bestInflow.id}`;
      const bestInAcc = accMap.get(bestInflow.accountId);
      const transferNote = `Encontro de Contas (${outAcc?.bank || outAcc?.name || 'Origem'} → ${bestInAcc?.bank || bestInAcc?.name || 'Destino'}): Transferência entre contas próprias`;

      outTx.cat = 'Transferência Enviada';
      outTx.isTransfer = true;
      outTx.isInvestment = false;
      outTx.isReconciled = true;
      outTx.reconciliationType = 'OWN_ACCOUNT_TRANSFER';
      outTx.reconciledResidual = 0;
      outTx.reconciliationNote = transferNote;
      outTx.transferPairId = pairId;
      outTx.relatedAccountId = bestInflow.accountId;

      bestInflow.cat = 'Transferência Recebida';
      bestInflow.isTransfer = true;
      bestInflow.isInvestment = false;
      bestInflow.isReconciled = true;
      bestInflow.reconciliationType = 'OWN_ACCOUNT_TRANSFER';
      bestInflow.reconciledResidual = 0;
      bestInflow.reconciliationNote = transferNote;
      bestInflow.transferPairId = pairId;
      bestInflow.relatedAccountId = outTx.accountId;

      reconciledTransfers++;
    }
  }

  // Pass 4: transferência para si mesmo SEM contraparte não some do
  // Painel. Pix/TED para o próprio titular (evidência do banco/Pluggy)
  // só é transferência interna NEUTRA quando existe perna oposta em
  // OUTRA conta conectada (par do Pass 3). Sem par — caso típico de quem
  // tem uma conta só conectada — o dinheiro saiu/entrou da visão do
  // FiFlow: volta a contar pelo sinal como despesa/receita operacional,
  // com tag e pendência de identificação para o usuário confirmar.
  let unpairedSelfTransfers = 0;
  for (const t of txs) {
    if (t.userEditedCat) continue;
    if (creditAccIds.has(t.accountId)) continue; // lado do cartão é do Pass 2
    if (!t.isTransfer || t.isInvestment) continue;
    if (t.transferPairId || t.isReconciled) continue;
    if (t.cat === 'Pagamento de Fatura') continue;
    if (t.reconciliationType === 'INVOICE_SETTLEMENT') continue;
    const amt = Number(t.amount) || 0;
    if (!amt) continue;
    // Existe contraparte (mesmo valor absoluto, sinal oposto, outra
    // conta, ±4 dias)? Então é transferência real entre contas vistas.
    const tTime = new Date(t.date).getTime();
    const hasCounterpart = txs.some((o) => o !== t
      && o.accountId !== t.accountId
      && Math.abs(Math.abs(Number(o.amount) || 0) - Math.abs(amt)) < 0.01
      && Math.sign(Number(o.amount) || 0) === -Math.sign(amt)
      && !isNaN(tTime)
      && Math.abs(new Date(o.date).getTime() - tTime) <= 4 * 86400000);
    if (hasCounterpart) continue;
    t.isTransfer = false;
    t.flowNature = amt >= 0 ? 'OPERATIONAL_INCOME' : 'OPERATIONAL_EXPENSE';
    t.selfTransferUnpaired = true;
    t.contextTags = [...new Set([...(Array.isArray(t.contextTags) ? t.contextTags : []), 'self_transfer_unpaired'])];
    t.needsIdentification = true;
    t.categoryJustification = 'Transferência para o próprio titular sem contraparte em conta conectada: conta pelo sinal até o usuário confirmar a conta de destino.';
    unpairedSelfTransfers++;
  }

  // Soft-deletados voltam intactos: sync/reconcile não ressuscita nem apaga.
  if (softDeletedTxs.length > 0) store.transactions.push(...softDeletedTxs);
  return { reconciledTransfers, reconciledInvoices, unpairedSelfTransfers };
}
