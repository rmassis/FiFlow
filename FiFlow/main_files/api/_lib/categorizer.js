// api/lib/categorizer.js
// Motor de categorização inteligente, inferência institucional e regras contábeis DRE para Open Finance

export const DEFAULT_USER_RULES = [
  { id: 'legacy-salary-name', pattern: 'JALLES MACHADO', cat: 'Salário', isRegex: false, isTransfer: false },
  { id: 'legacy-salary-cnpj', pattern: '002635522000195', cat: 'Salário', isRegex: false, isTransfer: false },
  { id: 'legacy-rent', pattern: 'DULCINEIA', cat: 'Aluguel', isRegex: false, isTransfer: false },
  { id: 'legacy-family', pattern: 'MYCKAELLY', cat: 'Mesada / Transferência Familiar', isRegex: false, isTransfer: true }
  // Sem padrão pessoal fixo (nome do titular): transferência própria é
  // detectada estruturalmente (mesmo documento, par débito/crédito,
  // mesma titularidade), não pelo nome de um usuário específico.
];

export const VALID_CATEGORIES = new Set([
  // RECEITAS
  'Salário', 'Décimo Terceiro', 'Férias', 'Pró-Labore / Rendimento PJ', 'Freelance / Renda Extra', 'Reembolso', 'Cashback',
  'Rendimento Financeiro', 'Dividendos', 'Aluguel Recebido', 'Transferência Recebida', 'PIX Recebido', 'Outros Recebimentos',
  // MORADIA
  'Aluguel', 'Condomínio', 'IPTU', 'Energia Elétrica', 'Água e Esgoto', 'Gás', 'Internet / TV a Cabo',
  'Telefone Fixo', 'Seguro Residencial', 'Limpeza e Produtos do Lar', 'Manutenção e Reparos', 'Jardinagem e Piscina', 'Segurança Residencial', 'Mudança',
  // ALIMENTAÇÃO
  'Supermercado', 'Atacado / Atacarejo', 'Feira Livre / Sacolão', 'Açougue / Hortifruti', 'Padaria', 'Restaurante',
  'Fast Food', 'Delivery de Comida', 'Café / Lanchonete', 'Conveniência / Lanches', 'Bebidas',
  // TRANSPORTE
  'Combustível', 'IPVA', 'Seguro de Veículo', 'Manutenção do Veículo', 'Financiamento do Veículo',
  'Estacionamento', 'Pedágio', 'Lavagem e Estética Automotiva', 'Uber / 99 / Táxi', 'Ônibus / Metrô', 'Passagem Aérea', 'Aluguel de Veículo',
  // SAÚDE
  'Plano de Saúde', 'Consulta Médica', 'Exames e Laboratório', 'Farmácia', 'Dentista', 'Psicólogo',
  'Fisioterapia', 'Academia / Esporte', 'Óculos e Ótica', 'Suplementos',
  // EDUCAÇÃO
  'Escola / Mensalidade', 'Faculdade / Curso Superior', 'Curso Livre / EAD', 'Atividades Extracurriculares', 'Material Escolar', 'Livros', 'Transporte Escolar',
  // TELEFONIA E DIGITAL
  'Telefone Celular', 'Plano de Celular', 'Streaming (Vídeo)', 'Streaming (Música)', 'Assinaturas Digitais', 'Tech / IA / Software',
  // VESTUÁRIO E CUIDADO PESSOAL
  'Roupas e Calçados', 'Salão / Barbearia', 'Cosméticos e Higiene', 'Lavanderia e Tinturaria',
  // LAZER E ENTRETENIMENTO
  'Cinema / Teatro / Shows', 'Viagem e Turismo', 'Hospedagem', 'Clube e Lazer', 'Jogos e Hobbies',
  // COMPRAS E MARKETPLACE
  'Compras Online', 'Eletrônicos', 'Móveis e Decoração',
  // IMPOSTOS E TAXAS
  'DAS / MEI / Simples Nacional', 'INSS / Previdência Social', 'Taxas Governamentais / Cartório', 'IR / Imposto de Renda', 'IOF', 'Tarifa Bancária', 'Multa',
  // FINANCEIRO
  'Pagamento de Fatura', 'Transferência Enviada', 'Empréstimo / Financiamento', 'Investimento / Aplicação', 'Previdência Privada', 'Seguro de Vida',
  // FAMÍLIA E PETS
  'Presente / Doação', 'Pet / Veterinário', 'Fraldas e Cuidados do Bebê', 'Filhos e Dependentes', 'Pensão Alimentícia', 'Apoio Familiar e Idosos', 'Mesada / Transferência Familiar',
  // SERVIÇOS
  'Serviço Doméstico', 'Advogado / Contador', 'Conserto / Manutenção',
  // GENÉRICOS
  'Excepcional', 'Outros'
]);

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

const CAT_RULES = [
  // 1. IMPOSTOS ESPECÍFICOS & TRIBUTOS BRASILEIROS
  { r: /\bDAS\b.*(MEI|SIMPLES)|PGMEI|SIMPLES NACIONAL|GUIA DAS\b|DAS-SIMPLES|PAGAMENTO DAS\b|IMPOSTO DAS\b/i, cat: 'DAS / MEI / Simples Nacional' },
  { r: /\bGPS\b.*(INSS|PREVID)|GUIA DA PREVIDENCIA|CARNE INSS|CONTRIBUICAO PREVIDENCIARIA|\bINSS\b(?!.*(REEMBOLSO|RESTITUICAO))/i, cat: 'INSS / Previdência Social' },
  { r: /\bCARTORIO\b|TABELIA[OÓ]|TABELIONATO|REGISTRO DE IMOVEIS|CUSTAS JUDICIAIS|EMOLUMENTOS|CERTIDAO|GRU.*POLICIA FEDERAL|TAXA.*PASSAPORTE|DETRAN.*(TAXA|LICENCIAMENTO|TRANSFERENCIA|CNH|SEGUNDA VIA)|TAXA.*CONSULAR/i, cat: 'Taxas Governamentais / Cartório' },
  { r: /RECEITA FEDERAL|IRPF|SEFAZ.*IR|IMPOSTO RENDA|\bDARF\b/i, cat: 'IR / Imposto de Renda' },
  { r: /\bIOF\b|CONTRIB.*FINANC/i, cat: 'IOF' },
  { r: /TARIFA|MANUTENCAO.*CONTA|ANUIDADE.*CARTAO|MENSALIDADE.*CARTAO|PACOTE DE SERVICOS/i, cat: 'Tarifa Bancária' },
  { r: /\bMULTAS?\b|INFRACAO|AUTO.*INFRAC/i, cat: 'Multa' },

  // 2. RECEITAS PROFISSIONAIS / PJ
  { r: /PR[OÓ]-?LABORE|DISTRIBUI[CÇ][AÃ]O DE LUCROS?|RETIRADA DE LUCRO|FATURAMENTO PJ|HONORARIOS PJ|DIVIDENDOS PJ/i, cat: 'Pró-Labore / Rendimento PJ' },

  // 3. MORADIA & CONCESSIONÁRIAS
  { r: /EQUATORIAL|CEMIG|COPEL|COELBA|COELCE|ENERGISA|\bLIGHT\b|\bENEL\b|CELPE|COELB|CELESC|ELETROPAULO|CPFL|\bRGE\b|\bAES\b|\bAMPLA\b|CELG|CEMAT|CEAL|CERON|ELETROACRE|ELETRONORTE|ENELGO|ENERGIA ELETRICA|DEBITO AUT.*ENERGIA|DEBITO AUT.*ELETRIC/i, cat: 'Energia Elétrica' },
  { r: /BRK AMBIENTAL|SANASA|SABESP|SANEAGO|CAESB|\bCASAL\b|CASAN|AGESPISA|COSANPA|CAEMA|CAERN|CEDAE|CORSAN|EMBASA|SANEPAR|AGEBAR|AGUA E ESGOTO|DEBITO AUT.*AGUA|DEBITO AUT.*SANEAM/i, cat: 'Água e Esgoto' },
  { r: /GAS NATURAL|COMGAS|CEGAS|BAHIAGAS|GASMAR|GASPETRO|SUPERGASBRAS|LIQUIGAS|ULTRAGAZ|\bGLP\b|DEBITO AUT.*GAS/i, cat: 'Gás' },
  { r: /CLIENT CO|VIVO FIXO|CLARO RESIDENCIAL|OI FIXO|TIM FIXO|NET COMBO|CLARO NET|\bSKY\b|DIRECTV|OI TV|GVT|ALGAR|DEBITO AUT.*INTERNET|DEBITO AUT.*BANDA LARGA|DEBITO AUT.*TV A CABO/i, cat: 'Internet / TV a Cabo' },
  { r: /CLARO MOVEL|\bVIVO\b|\bTIM\b|OI MOVEL|NEXTEL|ALGAR CELULAR|DEBITO AUT.*CELULAR|DEBITO AUT.*MOVEL|CLARO S\.A|TELEFONICA/i, cat: 'Telefone Celular' },
  { r: /CONDOMIN|TAXA CONDO|SINDICO/i, cat: 'Condomínio' },
  { r: /ALUGUEL(?! ?DE ?(VEICULO|CARRO))|LOCACAO|IMOBILIARIA|ADMINISTRADORA.*IMOVEL/i, cat: 'Aluguel' },
  { r: /IPTU|DIVIDA ATIVA.*IMOVEL/i, cat: 'IPTU' },
  { r: /\bVERISURE\b|INTELBRAS.*MONITORAMENTO|PORTARIA REMOTA|PORTARIA VIRTUAL|ALARME RESIDENCIAL|CERCA ELETRICA|SEGURANCA RESIDENCIAL|MONITORAMENTO 24H|HAGAN[AÁ]|GRUPO PROTEGE.*RESID/i, cat: 'Segurança Residencial' },
  { r: /JARDINEIRO|JARDINAGEM|PISCINEIRO|TRATAMENTO PISCINA|CLORO PISCINA|LOJA DA PISCINA|PAISAGISMO|PODA DE ARVORE/i, cat: 'Jardinagem e Piscina' },
  { r: /\bDAISO\b|\bMINISO\b|ARMARINHOS FERNANDO|LOJAS MEL|\bMULTICOISAS\b|PRODUTOS DE LIMPEZA|CASA DO SAB[AÃ]O|UTILIDADES DOMESTICAS|LOJA 1 99|LOJA DE 1 99/i, cat: 'Limpeza e Produtos do Lar' },

  // 4. ALIMENTAÇÃO & DIA A DIA
  { r: /\bOXXO\b|CARREFOUR EXPRESS|HIROTA FOOD EXPRESS|SELECT.*POSTO|\bSHELL SELECT\b|BR MANIA(?!.*(GASOLINA|COMBUSTIVEL))|\bAM\/?PM\b|MINUTO P[AÃ]O DE A[CÇ][UÚ]CAR|VENDING MACHINE|POP LOJA CONVENIENCIA|LOJA DE CONVENIENCIA/i, cat: 'Conveniência / Lanches' },
  { r: /FEIRA LIVRE|BARRACA DA FEIRA|SACOL[AÃ]O|VAREJ[AÃ]O|QUITANDA|CEAGESP|\bCEASA\b|HORTIFRUTI NATURAL DA TERRA|OBA HORTIFRUTI|FRUTARIA/i, cat: 'Feira Livre / Sacolão' },
  { r: /ASSAI|ATACADAO|ATACADI|ATACADO.*DISTRIB|MAKRO|TENDA.*ATACADO|ROLDAO/i, cat: 'Atacado / Atacarejo' },
  { r: /CARREFOUR|\bEXTRA\b|PAO DE ACUCAR|GRUPO GPA|WALMART|\bBIG\b|\bCONDOR\b|PREZUNIC|ZAFFARI|\bMAMBO\b|SAO JULIAO|BRETAS|\bEPA\b|ANGELONI|SAVEGNAGO|\bSONDA\b|SUPERMERCADO|SUPERMERC|SUPERCOUTO|\bMERCADO(?! ?(LIVRE|PAGO))|HORTIFRUTI|VAREJAO|ATACAREJO|MX COMERCIO|PRADO E SILVA|EMPORIO|MERCEARIA|HOME ESPERANCA|PR MERCEARIA/i, cat: 'Supermercado' },
  { r: /CASINHA DO PAO|PADARIA|PANIFICADORA|PANIFIC|TRADIO|CONFEITARIA|BOULANGERIE|TUTTO PANE/i, cat: 'Padaria' },
  { r: /IFOOD|RAPPI|ZE DELIVERY|99 FOOD|UBER EATS/i, cat: 'Delivery de Comida' },
  { r: /MCDONALDS|BURGER KING|SUBWAY|\bBOBS\b|BOB'S|HABIB|KFC|POPEYES|MADERO|FRANGO.*ASSADO|SPOLETO|CHINA IN BOX|PIZZA HUT|DOMINOS|GIRAFFAS|CHURRASCO|SALGADO/i, cat: 'Fast Food' },
  { r: /OUTBACK|VIVENDA|COCO BAMBU|RESTAURANTE|RESTAURAN\b|LANCHONETE|CANTINA|JANTINHA|COMIDA.*CASEIRA|BISTRO|BANDEJAO|SELF.*SERVICE|BAR E REST|RVS BAR|SABOR.*MILHO|ACAI PIMPOLHO|ACAITERIA|DUO GELATTO/i, cat: 'Restaurante' },
  { r: /STARBUCKS|COFFEE|CAFE\b|ESPRESSO|CAFETERIA|PAMONHARIA/i, cat: 'Café / Lanchonete' },
  { r: /ACAI\b|SORVETE|GELATO|SORVETERIA|JUICE|\bSUCOS?\b|NOVA ERA BEBIDAS|BEBIDAS|DISTRIBUIDORA.*BEB/i, cat: 'Bebidas' },

  // 5. TRANSPORTE & DIA A DIA
  { r: /LAVA[- ]?RAPIDO|LAVA[- ]?JATO|ESTETICA AUTOMOTIVA|POLIMENTO AUTOMOTIVO|CRISTALIZACAO.*CARRO|DUCHA CAR|HIGIENIZACAO AUTOMOTIVA|LAVA CAR/i, cat: 'Lavagem e Estética Automotiva' },
  { r: /\bSHELL\b|IPIRANGA|PETROBRAS|\bPOSTO\b|GASOLINA|COMBUSTIVEL|ETANOL|ALCOOL AUTOMOTIVO|AUTO POSTO/i, cat: 'Combustível' },
  { r: /\bUBER\b(?! ?EATS)|\b99 ?(TAXI|POP|APP|TECNOLOGIA)\b|\b99APP\b|CABIFY|INDRIVER|\bTAXI\b|LALAMOVE|LOGGI/i, cat: 'Uber / 99 / Táxi' },
  { r: /PEDAGIO|CONCEBRA|ECORODOVIAS|SEM PARAR|VELOE|CONNECT CAR|SERVICO.*PEDAGIO|JARAGUA/i, cat: 'Pedágio' },
  { r: /ESTAPAR|ESTACION|MULTIPARK|GOLDENPARK|PAREBEM|INDIGO PARK|\bPARK\b|ROTATIVO|ZONA AZUL|CARTAO DIGITAL.*ESTAC|VALET|BURITI PARTICIPAC/i, cat: 'Estacionamento' },
  { r: /IPVA|DETRAN.*PLACA|DPVAT|DIVIDA ATIVA.*VEICULO|EMPLACAMENTO|RENAVE/i, cat: 'IPVA' },
  { r: /SEGURO.*AUTO|PORTO SEGURO.*AUTO|ALLIANZ.*AUTO|BRADESCO.*AUTO|\bHDI\b.*AUTO/i, cat: 'Seguro de Veículo' },
  { r: /REVISAO.*CARRO|MECANICA|AUTO.*PECAS|OFICINA|PNEUS|BORRACHARIA|LUBRIFIC|VIDRO.*AUTO|FUNILARIA/i, cat: 'Manutenção do Veículo' },
  { r: /FINANCIAMENTO.*VEICULO|BANCO.*VEICULOS?|BV FINANC|SANTANDER AUTO|ITAUCARD AUTO/i, cat: 'Financiamento do Veículo' },
  { r: /PASSAGEM(?!.*AEREA)|ONIBUS|\bMETRO\b|\bBRT\b|\bTREM\b|SPTRANS|BILHETE.*UNICO|CARTAO.*TRANSPORTE/i, cat: 'Ônibus / Metrô' },
  { r: /\bGOL\b|LATAM|\bAZUL\b|PASSAGEM.*AEREA|VIA[GV].*(AEREO|AVIAO)|AEROPORTO|EMBARQUE/i, cat: 'Passagem Aérea' },
  { r: /LOCALIZA|\bUNIDAS\b|\bMOVIDA\b|ALUGUEL ?DE ?(VEICULO|CARRO)/i, cat: 'Aluguel de Veículo' },

  // 6. CUIDADO PESSOAL & VESTUÁRIO
  { r: /5ASEC|OMO LAVANDERIA|LAVPOP|PRIMA CLEAN|LAVANDERIA 60 MINUTOS|LAVANDERIA COMPARTILHADA|TINTURARIA|LAVANDERIA EXPRESS/i, cat: 'Lavanderia e Tinturaria' },
  { r: /RENNER|RIACHUELO|C&A|\bCEA\b|MARISA|ZARA|H&M|SHEIN|\bAMARO\b|\bFARM\b|ANIMALE|\bRESERVA\b|ARAMIS|BROOKSFIELD|DUDALINA|LUPO|HERING|MALWEE|CENTAURO/i, cat: 'Roupas e Calçados' },
  { r: /SALAO|CABELEIREIRO|BARBEARIA|HAIR|STUDIO.*BELEZA|SALON|ESPACOLASER|DEPILACAO|MANICURE|PEDICURE/i, cat: 'Salão / Barbearia' },
  { r: /BOTICARIO|\bNATURA\b|\bAVON\b|MARY KAY|SEPHORA|PERFUMARIA|COSMETICO|HIGIENE/i, cat: 'Cosméticos e Higiene' },

  // 7. FAMÍLIA, CRIANÇAS E DEPENDENTES
  { r: /AL[OÔ] BEB[EÊ]|PAMPERS|HUGGIES|FRALDA|APTAMIL|\bNAN\b.*(SUPREME|COMFORT)|NESTOGENO|LENCO UMEDECIDO|MUNDO DO BEBE|LOJA DO BEBE|ENXOVAL BEBE|BERCARIO.*ITENS/i, cat: 'Fraldas e Cuidados do Bebê' },
  { r: /PENS[AÃ]O ALIMENTICIA|PENSAO JUDICIAL|PENSAO FILHOS?|PAGAMENTO DE PENSAO/i, cat: 'Pensão Alimentícia' },
  { r: /CUIDADOR DE IDOSOS?|CASA DE REPOUSO|RESIDENCIAL SENIOR|GERIATRIA|APOIO FAMILIAR|ASSISTENCIA IDOSO/i, cat: 'Apoio Familiar e Idosos' },
  { r: /\bKUMON\b|\bWIZARD\b|\bCNA\b|\bFISK\b|CULTURA INGLESA|CCAA\b|AULA DE INGLES|NATACAO INFANTIL|BALLET INFANTIL|\bBALE\b INFANTIL|JUDO INFANTIL|\bJUD[OÔ]\b|ESCOLINHA DE FUTEBOL|AULA DE MUSICA|REFORCO ESCOLAR|AULA PARTICULAR/i, cat: 'Atividades Extracurriculares' },
  { r: /PETZ|COBASI|PETSHOP|PET SHOP|VETERINAR|CLINICA.*VET|RACAO\b|PETLOVE|VETCARE|BANHO E TOSA|HOTEL.*PET|ADESTRA|ROYAL CANIN|PREMIER PET/i, cat: 'Pet / Veterinário' },
  { r: /PRESENTE|FLORICULT|BUQUE|CESTA BASICA|DOACAO|FILANTROPIA/i, cat: 'Presente / Doação' },
  { r: /MESADA|PIX.*FILHO|PIX.*ESPOSA|PIX.*MARIDO|PIX.*MAE\b|PIX.*PAI\b/i, cat: 'Mesada / Transferência Familiar' },

  // 8. EDUCAÇÃO
  { r: /ESCOLA TIP TOY|ESCOLA DE ENSINO|ESCOLA\b|COLEGIO|INSTITUTO.*EDUC|CENTRO EDUCACIONAL/i, cat: 'Escola / Mensalidade' },
  { r: /FACULDADE|UNIVERSIDADE|ANHANGUERA|\bUNIP\b|UNINOVE|ESTACIO|KROTON|MACKENZIE|\bUSP\b|UNICAMP|UFMG|SENAC|SENAI/i, cat: 'Faculdade / Curso Superior' },
  { r: /CURSO|\bEAD\b|UDEMY|ALURA|GEEKIE|HOTMART|COURSERA|DIGITALHOUSE|ROCKETSEAT|DIO\.ME/i, cat: 'Curso Livre / EAD' },
  { r: /LIVRARIA|LIVROSABIA|TRAVESSA|SARAIVA|AMAZON.*BOOK|AMAZON.*LIVRO/i, cat: 'Livros' },
  { r: /PAPELARIA|MATERIAL ESCOLAR|KALUNGA/i, cat: 'Material Escolar' },
  { r: /TRANSPORTE ESCOLAR|VAN ESCOLAR/i, cat: 'Transporte Escolar' },

  // 9. SAÚDE
  { r: /PLANO.*SAUDE|AMIL|BRADESCO.*SAUDE|SULAMERICA.*SAUDE|NOTREDAME|HAPVIDA|UNIMED|PREVENT.*SENIOR|CAREPLUS|SAO LUCAS/i, cat: 'Plano de Saúde' },
  { r: /DROGASIL|RAIA DROGASIL|DROGA RAIA|PAGUE MENOS|DROGARIAS?|FARMAC|PACHECO|ULTRAFARMA|PANVEL|DPSP|COOP FARMAC|ECONOMIZE FARMA/i, cat: 'Farmácia' },
  { r: /LABORAT|EXAME|RAIO.*X|ULTRASSOM|RESSONANCIA|TOMOGRAFIA|ANALISES CLINICAS/i, cat: 'Exames e Laboratório' },
  { r: /CONSULTA|CLINICA|DR\.|DRA\.|MEDICO|HOSPITAL|\bUPA\b|CRM\d|DASA|FLEURY|EINSTEIN|SIRIO|SAMARITANO|OSWALDO/i, cat: 'Consulta Médica' },
  { r: /DENTIST|ODONTO|SORRISO/i, cat: 'Dentista' },
  { r: /PSICOL|TERAPEUTA|PSIQUIATR/i, cat: 'Psicólogo' },
  { r: /FISIOTERAPI|REABILITAC|ORTOPED/i, cat: 'Fisioterapia' },
  { r: /SMART FIT|ACADEMIA|GYM|CROSSFIT|BLUEFIT|BIOFORMA|TOPFIT|NATACAO/i, cat: 'Academia / Esporte' },
  { r: /OTICA|OCULOS|LENTES.*CONTATO|MULTIFOCAL/i, cat: 'Óculos e Ótica' },
  { r: /SUPLEMENTO|WHEY|CREATINA|PROTEINA.*PO|VITAMINA.*CAP|GROWTH|PROBIOTICA/i, cat: 'Suplementos' },

  // 10. COMPRAS, ASSINATURAS & TECNOLOGIA
  { r: /NETFLIX|DISNEY|HBO|PRIME VIDEO|GLOBOPLAY|TELECINE|APPLE TV|MUBI|CRUNCHYROLL|PARAMOUNT/i, cat: 'Streaming (Vídeo)' },
  { r: /SPOTIFY|DEEZER|APPLE MUSIC|AMAZON MUSIC|YOUTUBE PREMIUM|TIDAL|NAPSTER/i, cat: 'Streaming (Música)' },
  { r: /DROPBOX|GOOGLE ONE|ICLOUD|APPLE\.COM\/BILL|APPLE SERVICES|EVERNOTE|OFFICE.*365|MICROSOFT.*365|ADOBE|CANVA|FIGMA|NOTION/i, cat: 'Assinaturas Digitais' },
  { r: /OPENAI|CHATGPT|CLAUDE|ANTHROPIC|GEMINI.*PLAN|COPILOT|CURSOR\.SH|MIDJOURNEY|VERCEL|SUPABASE|GITHUB/i, cat: 'Tech / IA / Software' },
  { r: /AMAZON|MERCADO LIVRE|MERCADOLIVRE|SHOPEE|ALIEXPRESS|AMERICANAS|MAGALU|CASAS BAHIA|SUBMARINO|NETSHOES|DAFITI|\bOLX\b|ENJOEI/i, cat: 'Compras Online' },
  { r: /APPLE STORE|SAMSUNG.*LOJA|LG.*STORE|\bDELL\b|LENOVO|HP.*STORE|KABUM|PICHAU|TERABYTE|FAST.*SHOP|BEMOL/i, cat: 'Eletrônicos' },
  { r: /IKEA|LEROY MERLIN|HAVAN|MOBLY|\bETNA\b|TOKSTOK|TOK&STOK|CAMICADO/i, cat: 'Móveis e Decoração' },

  // 11. LAZER & TURISMO
  { r: /CINEMA|TEATRO|\bSHOW\b|INGRESSO|EVENTIM|BILHETERIAS|SYMPLA|TICKET/i, cat: 'Cinema / Teatro / Shows' },
  { r: /AIRBNB|BOOKING|TRIVAGO|HOTEL|POUSADA|RESORT|HOSTEL|MELOS HOTEL/i, cat: 'Hospedagem' },
  { r: /STEAM|PLAYSTATION|XBOX|NINTENDO|EPIC GAMES|\bGOG\b|\bJOGOS?\b|RAZER|BATTLENET|GARENA|RIOT GAMES|LOTERIA|APOSTA|\bBET\b/i, cat: 'Jogos e Hobbies' },
  { r: /VIAGEM|TURISMO|CVC|DECOLAR|CRUZEIRO/i, cat: 'Viagem e Turismo' },
  { r: /CLUBE|ASSOCIAC|CIRCULO MILITAR|GREMIO|\bARENA\b|ESTADIO/i, cat: 'Clube e Lazer' },

  // 12. SEGUROS & PREVIDÊNCIA
  { r: /SEGURO.*VIDA|BRADESCO.*VIDA|SULAMERICA.*VIDA|PORTO.*VIDA|ICATU/i, cat: 'Seguro de Vida' },
  { r: /PORTO SEGURO|\bHDI\b|ALLIANZ|MAPFRE|LIBERTY SEG|TOKIO MARINE|\bAXA\b/i, cat: 'Seguro Residencial' },
  { r: /BRASILPREV|VGBL|PGBL|PREVIDENCIA.*PRIV|FUNCEF|\bPREVI\b|\bPETROS\b/i, cat: 'Previdência Privada' },

  // 13. SERVIÇOS
  { r: /SERVICO.*DOMESTICO|DIARISTA|PASSADEIRA|FAXINEIRA|FAXINA|EMPREGADA DOMESTICA|ZELADOR/i, cat: 'Serviço Doméstico' },
  { r: /ADVOGAD|CONTABILID|CONTADOR|ESCRITORIO.*CONTABIL/i, cat: 'Advogado / Contador' },
  { r: /CONSERTO|DESENTUPID|ELETRICISTA|ENCANADOR|MARCENEIRO|REFRIGERAC/i, cat: 'Conserto / Manutenção' },

  // 14. FINANCEIRO
  { r: /EMPRESTIMO|FINANCIAMENTO(?!.*VEIC)|\bCDC\b|CRED.*CONSIG|PORTOCRED|SANTANDER.*CRED/i, cat: 'Empréstimo / Financiamento' },

  // 15. RENDIMENTOS E RECEITAS
  { r: /LIQUIDO.*VENCIMENTO|PAGAMENTO DE SALARIO|CREDITO SALARIO|\bSALARIO\b/i, cat: 'Salário' },
  { r: /13.*SALARIO|DECIMO.*TERCEIRO/i, cat: 'Décimo Terceiro' },
  { r: /\bFERIAS\b|ABONO.*PECU/i, cat: 'Férias' },
  { r: /REEMBOLSO|RESSARCIMENTO|DEVOLUCAO|ESTORNO/i, cat: 'Reembolso' },
  { r: /CASHBACK|BONUS.*CASHBACK/i, cat: 'Cashback' },
  { r: /DIVIDENDO|\bJCP\b|JUROS.*CAPITAL/i, cat: 'Dividendos' },
];

const FATURA_PATTERNS = [
  /PAGAMENTO.*FATURA/i, /PAGTO.*FATURA/i, /PAG.*FATURA/i, /LIQ.*FATURA/i,
  /LIQUIDACAO.*FATURA/i, /PGTO.*CARTAO/i, /PAG.*CARTAO/i, /FATURA.*CARTAO/i,
  /PAGAMENTO CARTAO/i, /PAGAMENTO DE FATURA/i, /DEBITO.*FATURA/i,
  /PAGAMENTO ON ?LINE/i, /PAGAMENTO RECEBIDO/i, /PAGAMENTO EFETUADO.*(FATURA|CARTAO)/i,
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
  /PAGAMENTO ON LINE/i, /PAGTO ON LINE/i, /PGTO ON LINE/i,
];

const INTER_ACCOUNT_PATTERNS = [
  /TRANSFERENCIA ENTRE CONTAS/i, /TRANSF\.? ?ENTRE CONTAS/i,
  /PIX.*PARA.*CONTA/i, /TRANSFERENCIA.*PROPRIA/i, /TRANSF.*PROPRIA/i,
  /MESMA TITULARIDADE/i, /MESMO TITULAR/i, /CONTA PROPRIA/i, /CONTAS PROPRIAS/i,
  /TRANSF.*MESMA TIT/i, /PIX.*MESMA TIT/i, /TED.*MESMA TIT/i, /TEF.*MESMA TIT/i, /DOC.*MESMA TIT/i,
  /PIX.*CONTA PROPRIA/i, /PIX.*MESMO TITULAR/i, /TRANSF.*ENTRE.*MINHAS.*CONTAS/i,
  /PIX.*TRANSF.*(INTER|NUBANK|NU PAGAMENTOS|ITAU|BRADESCO|SANTANDER|BANCO DO BRASIL|BB|CAIXA|C6|BTG|XP|CLEAR|RICO)/i,
  /TRANSF.*(INTER|NUBANK|ITAU|BRADESCO|SANTANDER|BANCO DO BRASIL|BB|CAIXA|C6|BTG|XP|CLEAR|RICO)/i,
  /TED.*(INTER|NUBANK|ITAU|BRADESCO|SANTANDER|BB|CAIXA|C6|BTG|XP)/i,
  /DOC.*(INTER|NUBANK|ITAU|BRADESCO|SANTANDER|BB|CAIXA|C6|BTG|XP)/i,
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

/**
 * Converte data ISO da Pluggy para YYYY-MM-DD no fuso de Brasília (America/Sao_Paulo)
 * preservando datas puras em meia-noite UTC (T00:00:00.000Z).
 */
export function extractBrazilDate(rawDate) {
  if (!rawDate) return new Date().toISOString().slice(0, 10);
  const str = String(rawDate).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  if (/T00:00:00(\.000)?Z$/i.test(str)) return str.slice(0, 10);
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return str.slice(0, 10);
  try {
    // en-CA produz YYYY-MM-DD
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(parsed);
  } catch {
    return str.slice(0, 10);
  }
}

/**
 * Normaliza e classifica uma transação bruta do Pluggy
 */
export function normalizePluggyTransaction(rawTx, account, userRules = []) {
  const desc = (rawTx.description || rawTx.descriptionRaw || '').trim();
  const merchantName = rawTx.merchant?.businessName || rawTx.merchant?.name || '';
  const payerName = rawTx.paymentData?.payer?.name || '';
  const receiverName = rawTx.paymentData?.receiver?.name || '';
  const payerDoc = (rawTx.paymentData?.payer?.documentNumber?.value || '').replace(/\D/g, '');
  const receiverDoc = (rawTx.paymentData?.receiver?.documentNumber?.value || '').replace(/\D/g, '');

  const fullText = `${desc} ${merchantName} ${payerName} ${receiverName} ${payerDoc} ${receiverDoc}`.trim();
  const normalizedFull = normalizeText(fullText);
  const normalizedDesc = normalizeText(desc);

  const rawAmount = Number(rawTx.amount) || 0;
  const isCreditCard = account?.type === 'credit' || account?.type === 'CREDIT';

  // Data e Período no calendário brasileiro
  const dateStr = extractBrazilDate(rawTx.date);
  const period = dateStr.slice(0, 7);

  let assignedCat = null;
  let isTransfer = false;
  let isInvestment = false;
  let categorySource = 'auto';

  // 1. Regras do Usuário personalizadas (ordenadas por prioridade, com condições opcionais)
  const orderedRules = [...(Array.isArray(userRules) ? userRules : [])]
    .filter((r) => r && r.pattern)
    .sort((a, b) => (Number(a.priority) || 9999) - (Number(b.priority) || 9999));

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
      break;
    }
  }

  // 2. Detecção de Pagamento de Fatura de Cartão (liquidação de passivo)
  const rawPluggyCat = String(rawTx.category || '').trim().toLowerCase();
  if (!assignedCat) {
    if (rawPluggyCat === 'credit card payment' || FATURA_PATTERNS.some(p => p.test(normalizedDesc))) {
      assignedCat = 'Pagamento de Fatura';
      isTransfer = true;
    }
  }

  // 3. Detecção de Transferências Próprias (mesmo CPF/CNPJ ou padrão explícito)
  const sameDocumentTransfer = Boolean(payerDoc && receiverDoc && payerDoc.length >= 11 && payerDoc === receiverDoc);
  if (!assignedCat) {
    if (sameDocumentTransfer || rawPluggyCat === 'same person transfer' || INTER_ACCOUNT_PATTERNS.some(p => p.test(normalizedFull))) {
      const isInflow = isCreditCard ? rawTx.type === 'CREDIT' : rawAmount >= 0;
      assignedCat = isInflow ? 'Transferência Recebida' : 'Transferência Enviada';
      isTransfer = true;
    }
  }

  // 4. Detecção de Investimentos: rendimento (receita) vs aplicação/resgate (movimentação patrimonial)
  if (!assignedCat) {
    const isYield =
      rawTx.operationType === 'RENDIMENTO_APLIC_FINANCEIRA' ||
      /REMUNERACAO.*APLICAC|RENDIMENTO.*APLICAC|JUROS.*APLICAC|JUROS.*CREDIT|APLICACAO.*RENDEU|CDB.*VENCEU/i.test(normalizedDesc);
    if (isYield) {
      assignedCat = 'Rendimento Financeiro';
      isInvestment = true;
    } else if (/APLICACAO AUTOMATICA|RESGATE.*(APLICAC|CDB|RDB|INVEST|POUPANCA)|APLICACAO.*(CDB|RDB|LCI|LCA|POUPANCA|INVEST)/i.test(normalizedDesc)) {
      assignedCat = 'Investimento / Aplicação';
      isInvestment = true;
    }
  }

  // 5. Categorização por regras brasileiras (CAT_RULES)
  if (!assignedCat) {
    for (const rule of CAT_RULES) {
      if (rule.r.test(fullText) || rule.r.test(normalizedFull)) {
        assignedCat = rule.cat;
        if (rule.cat === 'Pagamento de Fatura' || rule.cat === 'Mesada / Transferência Familiar') {
          isTransfer = true;
        } else if (INVESTMENT_CATEGORIES.has(rule.cat)) {
          isInvestment = true;
        }
        break;
      }
    }
  }

  // 6. Tradução da categoria Pluggy (Inglês -> Português na taxonomia FiFlow)
  if (!assignedCat && rawPluggyCat && PLUGGY_CATEGORY_MAP[rawPluggyCat]) {
    assignedCat = PLUGGY_CATEGORY_MAP[rawPluggyCat];
    if (INVESTMENT_CATEGORIES.has(assignedCat)) isInvestment = true;
    categorySource = 'bank';
  }

  // 7. Fallbacks semânticos por descrição / sinal
  if (!assignedCat) {
    if (!isCreditCard && /^PIX RECEBIDO/i.test(normalizedDesc) && rawAmount > 0) {
      assignedCat = 'PIX Recebido';
    } else if (!isCreditCard && /^TED RECEBIDA/i.test(normalizedDesc) && rawAmount > 0) {
      assignedCat = 'Outros Recebimentos';
    } else {
      const isInflow = isCreditCard ? rawTx.type === 'CREDIT' : rawAmount > 0;
      assignedCat = isInflow ? 'Outros Recebimentos' : 'Outros';
    }
  }

  // Garantia estrita de conformidade com CATEGORY_TAXONOMY
  if (!VALID_CATEGORIES.has(assignedCat)) {
    assignedCat = rawAmount > 0 && !isCreditCard ? 'Outros Recebimentos' : 'Outros';
  }

  // Convenção de valor FiFlow:
  // Em conta corrente: débito é negativo (-), crédito é positivo (+).
  // Em cartão de crédito: compra é positiva (+), estorno/pagamento de fatura é negativo (-).
  let amount = rawAmount;
  if (isCreditCard) {
    if (assignedCat === 'Pagamento de Fatura' || rawTx.type === 'CREDIT') {
      amount = -Math.abs(rawAmount);
    } else if (rawTx.type === 'DEBIT') {
      amount = Math.abs(rawAmount);
    } else {
      amount = rawAmount < 0 ? Math.abs(rawAmount) : -Math.abs(rawAmount);
    }
  }

  const cleanId = String(rawTx.id).replace(/[^\w-]/g, '');

  return {
    id: `tx-of-${cleanId}`,
    accountId: account ? account.id : 'acc-default',
    date: dateStr,
    period: period,
    amount: Math.round(amount * 100) / 100,
    description: desc,
    cat: assignedCat,
    categorySource,
    isTransfer: Boolean(isTransfer),
    isInvestment: Boolean(isInvestment),
    hash: `of-${cleanId}`,
    dedupeKey: `of-${cleanId}`,
    status: rawTx.status === 'POSTED' ? 'Liquidado' : 'Pendente',
    openFinance: true,
    pluggyTransactionId: rawTx.id,
    operationType: rawTx.operationType || (rawTx.paymentData?.paymentMethod || 'OUTROS'),
    // Resíduo 4: sem accountType na transação, compra de cartão órfã (conta
    // removida/reconectada) perdia a identidade de cartão na leitura.
    accountType: isCreditCard ? 'credit' : (account?.type || 'checking'),
    billId: rawTx.creditCardMetadata?.billId || null,
    billForecastDate: rawTx.creditCardMetadata?.billForecastDate || null,
    installmentNumber: rawTx.creditCardMetadata?.installmentNumber ?? null,
    totalInstallments: rawTx.creditCardMetadata?.totalInstallments ?? null
  };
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
          if (!canonical.userEditedCat && candidate.userEditedCat) {
            canonical.cat = candidate.cat;
            canonical.userEditedCat = true;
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

  // 0. Deduplicação Bancária Preventiva
  const dedupResult = deduplicateTransactions(store.transactions);
  store.transactions = dedupResult.deduplicated;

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

    // Preserva regras/edições manuais explícitas exceto se forem categorias de transferência/fatura
    if (t.userEditedCat && !['Transferência Enviada', 'Transferência Recebida', 'Transferência', 'Pagamento de Fatura'].includes(t.cat)) {
      continue;
    }

    if (FATURA_PATTERNS.some(p => p.test(desc) || p.test(norm))) {
      t.cat = 'Pagamento de Fatura';
      t.isTransfer = true;
      t.isInvestment = false;
      reconciledInvoices++;
    } else if (INTER_ACCOUNT_PATTERNS.some(p => p.test(desc) || p.test(norm))) {
      t.cat = isCredit ? 'Pagamento de Fatura' : (amount < 0 ? 'Transferência Enviada' : 'Transferência Recebida');
      t.isTransfer = true;
      t.isInvestment = false;
      reconciledTransfers++;
    }
  }

  // Pass 2: Reconciliação Débito x Cartão de Crédito (Encontro de Contas & Liquidação de Fatura)
  // Contempla transferências com mesmo valor ou com tolerância de saldo residual em conta
  const creditPayments = txs.filter(t => creditAccIds.has(t.accountId) && (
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
    if (debitTx.cat === 'Pagamento de Fatura') continue;
    const descNorm = normalizeText(debitTx.description || '').toLowerCase();
    const isTransferOrPayWord = /PIX|TED|DOC|TEF|TRANSF|TRANSFERENCIA|PAGTO|PAGAMENTO|PGTO|ENVIO|LIQUIDACAO/i.test(descNorm);

    // Detecta no débito pagamentos destinados a cartões conhecidos do usuário
    for (const cardAcc of cardAccounts) {
      const cardBankNorm = normalizeText(cardAcc.bank || '').toLowerCase();
      const cardNameNorm = normalizeText(cardAcc.name || '').toLowerCase();
      const cardLastDigits = cardAcc.lastDigits ? String(cardAcc.lastDigits).trim() : '';

      const mentionsCardWord = /FATURA|CARTAO|BOLETO.*CARTAO|TITULO.*CARTAO|COBRANCA.*CARTAO|INT PAG TITULO|PAGTO ELETRON COBRANCA|PAGAMENTO TITULO/i.test(descNorm);
      const mentionsThisCardBank = (cardBankNorm.length >= 3 && descNorm.includes(cardBankNorm)) || (cardNameNorm.length >= 3 && descNorm.includes(cardNameNorm));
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
        const mentionsChkBank = (chkBankNorm.length >= 3 && descNorm.includes(chkBankNorm)) || (chkNameNorm.length >= 3 && descNorm.includes(chkNameNorm));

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
      if (usedInflowIds.has(inTx.id)) continue;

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

    if (bestInflow && bestScore >= 5) {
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

  return { reconciledTransfers, reconciledInvoices };
}
