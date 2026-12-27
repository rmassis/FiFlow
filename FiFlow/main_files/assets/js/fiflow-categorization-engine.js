// Motor único de categorização FiFlow (Fase 2).
// Fonte compartilhada: browser (window.FiFlowCategorization), Node/CommonJS
// (testes/front) e backend ESM (import default). Precisão > cobertura:
// regra manual > histórico do usuário > dicionário > palavras-chave > IA.
// Nunca chuta "Serviços"/"Outros"; abaixo do limiar, pergunta ao usuário.
(function (global) {
  'use strict';

  const THRESHOLDS = Object.freeze({ apply: 0.85, suggest: 0.55 });
  const GENERIC_CATEGORIES = new Set(['Serviços', 'Outros', 'Outros Recebimentos', 'Excepcional']);

  const CATEGORY_TAXONOMY = [
    { group: 'Receitas', items: ['Salário','Décimo Terceiro','Férias','Pró-Labore / Rendimento PJ','Freelance / Renda Extra','Reembolso','Cashback','Rendimento Financeiro','Dividendos','Aluguel Recebido','Transferência Recebida','PIX Recebido','Outros Recebimentos'] },
    { group: 'Moradia', items: ['Aluguel','Condomínio','IPTU','Energia Elétrica','Água e Esgoto','Gás','Internet / TV a Cabo','Telefone Fixo','Seguro Residencial','Limpeza e Produtos do Lar','Manutenção e Reparos','Jardinagem e Piscina','Segurança Residencial','Mudança'] },
    { group: 'Alimentação', items: ['Supermercado','Atacado / Atacarejo','Feira Livre / Sacolão','Açougue / Hortifruti','Padaria','Restaurante','Pizzaria','Fast Food','Delivery de Comida','Café / Lanchonete','Conveniência / Lanches','Bebidas'] },
    { group: 'Transporte', items: ['Combustível','IPVA','Seguro de Veículo','Manutenção do Veículo','Financiamento do Veículo','Estacionamento','Pedágio','Lavagem e Estética Automotiva','Uber / 99 / Táxi','Ônibus / Metrô','Passagem Aérea','Aluguel de Veículo'] },
    { group: 'Saúde', items: ['Plano de Saúde','Consulta Médica','Exames e Laboratório','Farmácia','Dentista','Psicólogo','Fisioterapia','Academia / Esporte','Óculos e Ótica','Suplementos'] },
    { group: 'Educação', items: ['Escola / Mensalidade','Faculdade / Curso Superior','Curso Livre / EAD','Atividades Extracurriculares','Material Escolar','Livros','Transporte Escolar'] },
    { group: 'Telefonia e Digital', items: ['Telefone Celular','Plano de Celular','Streaming (Vídeo)','Streaming (Música)','Assinaturas Digitais','Tech / IA / Software'] },
    { group: 'Vestuário e Cuidado Pessoal', items: ['Roupas e Calçados','Salão / Barbearia','Cosméticos e Higiene','Lavanderia e Tinturaria'] },
    { group: 'Lazer e Entretenimento', items: ['Cinema / Teatro / Shows','Viagem e Turismo','Hospedagem','Clube e Lazer','Jogos e Hobbies'] },
    { group: 'Compras', items: ['Compras Online','Eletrônicos','Móveis e Decoração','Joalheria e Relógios'] },
    { group: 'Impostos e Taxas', items: ['DAS / MEI / Simples Nacional','INSS / Previdência Social','Taxas Governamentais / Cartório','IR / Imposto de Renda','IOF','Tarifa Bancária','Multa'] },
    { group: 'Financeiro', items: ['Pagamento de Fatura','Transferência Enviada','Empréstimo / Financiamento','Investimento / Aplicação','Previdência Privada','Seguro de Vida'] },
    { group: 'Família e Pets', items: ['Presente / Doação','Pet / Veterinário','Fraldas e Cuidados do Bebê','Filhos e Dependentes','Pensão Alimentícia','Apoio Familiar e Idosos','Mesada / Transferência Familiar'] },
    { group: 'Serviços', items: ['Serviço Doméstico','Advogado / Contador','Conserto / Manutenção'] },
    { group: 'Outros', items: ['Excepcional','Outros'] }
  ];
  const VALID_CATEGORIES = CATEGORY_TAXONOMY.flatMap((g) => g.items);
  // Categoria = grupo, subcategoria = item (mesma árvore, dois níveis).
  function categoryGroupOf(subcategory) {
    const found = CATEGORY_TAXONOMY.find((g) => g.items.some((i) => fold(i) === fold(subcategory)));
    return found ? found.group : null;
  }
  function taxonomyPair(subcategory) {
    const item = VALID_CATEGORIES.find((c) => fold(c) === fold(subcategory)) || null;
    return item ? { category: categoryGroupOf(item), subcategory: item } : null;
  }

  function fold(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
  }
  function compact(value) { return fold(value).replace(/[^A-Z0-9]+/g, ''); }
  function titleCase(value) {
    return String(value || '').toLowerCase().replace(/(^|\s)\S/g, (m) => m.toUpperCase());
  }
  function splitGluedWords(value) {
    return String(value || '')
      .replace(/([a-zà-ÿ])([A-ZÀ-Þ])/g, '$1 $2')
      .replace(/([A-ZÀ-Þ]+)([A-ZÀ-Þ][a-zà-ÿ])/g, '$1 $2');
  }

  // Sinais comerciais casam no INÍCIO de um token (ou, para radicais longos,
  // dentro de nome colado). Substring curta dentro de outra palavra não é
  // sinal: "PET" dentro de outra palavra, "RACAO" no fim de "REMUNERACAO".
  const BUSINESS_SIGNAL_STEMS = ['PIZZA','RESTAURANT','REST','BUFFET','LANCHONETE','PADARIA','FARMA','DROGA','MERCADO','ATACAD','ATACA','SUPERMERC','LOJA','SHOP','STORE','COMERCIO','DISTRIBUIDORA','POSTO','HOTEL','ESCOLA','CLINICA','HOSPITAL','SALAO','BARBEARIA','NAIL','JOALHER','JOALHEIR','RELOJO','PET','ACADE','CURSO','SOFTWARE','SUBSCRIPTION','ASSINATURA','UBER','IFOOD','PEDAGIO','CONCEBRA','JARAGUA','SALARIO','REEMBOLSO'];

  function normalizeDescription(rawDescription) {
    const original = String(rawDescription || '').trim();
    let s = splitGluedWords(original);
    let acquirerPrefix = null;
    let machineCode = null;

    const prefixMatch = s.match(/^(DL|MP|PG|CAPPTA|PDV|RP3|IFD|PAGSEGURO|STONE|CIELO|REDE|GETNET)(?:\s*[.*\-]\s*|\s+)/i) || s.match(/^(PAG)\s*\*\s*/i);
    if (prefixMatch) {
      acquirerPrefix = prefixMatch[1].toUpperCase();
      s = s.slice(prefixMatch[0].length);
    }
    s = s
      .replace(/^(?:COMPRA\s+)?(?:CARTAO|CARTÃO)\s+(?:DEB|CRED|DEBITO|DÉBITO|CREDITO|CRÉDITO)\s+(?:MC|VISA|ELO|AMEX|HIPER)?\s*/i, '')
      .replace(/^(?:COMPRA\s+NO\s+(?:DEBITO|DÉBITO|CREDITO|CRÉDITO)|PAGAMENTO\s+EFETUADO|PIX\s+(?:ENVIADO|AGENDADO|RECEBIDO)|TED\s+ENVIADA?|DOC\s+ENVIADO?)\s*/i, '')
      .replace(/\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g, ' ')
      .replace(/\b(?:MC|VISA|ELO|AMEX)\b/gi, ' ');

    const attachedCode = s.match(/^\s*(\d{5,})\s*([A-Za-zÀ-ÿ].*)$/);
    if (attachedCode) {
      machineCode = attachedCode[1];
      s = attachedCode[2];
    } else {
      const leadingCode = s.match(/^\s*(\d{5,})\b\s*/);
      if (leadingCode) { machineCode = leadingCode[1]; s = s.slice(leadingCode[0].length); }
    }

    s = s
      .replace(/\s*\(?\s*parcela\s+\d+\s+(?:de|\/)\s*\d+\s*\)?/gi, ' ')
      .replace(/\s+(?:SAO PAULO|SÃO PAULO|RIO DE JANEIRO|GOIANIA|GOIÂNIA|BRASILIA|BRASÍLIA|BELO HORIZONTE|CURITIBA|PORTO ALEGRE|BRA|BRASIL|CYP|USA)\s*$/i, ' ')
      .replace(/[._*]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const clean = s || original;
    const folded = fold(clean);
    const tokens = folded.split(/[^A-Z0-9]+/).filter(Boolean);
    const merchantKey = compact(clean);
    const hasBusinessSignal = tokens.some((t) => BUSINESS_SIGNAL_STEMS.some((s) => t.startsWith(s))) ||
      BUSINESS_SIGNAL_STEMS.filter((s) => s.length >= 5).some((s) => merchantKey.includes(s));
    // Prefixo de adquirente + nome sem sinal comercial = recebedor pessoa
    // física provável. Nome colado (FELIPECASTRO) também entra aqui.
    const isPersonLike = Boolean(acquirerPrefix && !hasBusinessSignal && tokens.length >= 1 && tokens.length <= 4 && !/\d/.test(clean));
    return {
      original,
      clean,
      displayName: isPersonLike ? titleCase(clean) : clean,
      merchantKey,
      tokens,
      acquirerPrefix,
      machineCode,
      hasBusinessSignal,
      isPersonLike
    };
  }

  // Dicionário curado de estabelecimentos/sinais inequívocos (extensível).
  // Antonia NÃO entra aqui: só vira Restaurante por regra/histórico do usuário.
  const MERCHANT_DICTIONARY = [
    { keys: ['DROGASHOP','ECONOMIZEFARMA','DROGAMARYS','DROGASIL','RAIADROGASIL','PAGUEMENOS','PANVEL','ULTRAFARMA'], cat: 'Farmácia', evidence: 'farmácia conhecida no nome' },
    { keys: ['DELLICATAPAES','PICANHANATABUA','RESTPICANHANATA','VESUVIANAPIZZA','BUFFETEREFEICOES','PADRIMREST'], cat: null, evidence: 'estabelecimento de alimentação conhecido' },
    { keys: ['MOCHAPROSUBSCRIPTION'], cat: 'Assinaturas Digitais', evidence: 'assinatura digital conhecida' },
    { keys: ['MERCATTOATACA','MERCATTOATACADO'], cat: 'Atacado / Atacarejo', evidence: 'atacarejo conhecido' },
    { keys: ['BOLSHOIPUB'], cat: 'Bebidas', evidence: 'pub conhecido' },
    { keys: ['ACAIPIMPOLHOAV','PAMONHAREZEND'], cat: 'Café / Lanchonete', evidence: 'lanchonete conhecida' },
    { keys: ['MAGAZINEDAECONOMI','GNTEMU','PAYPALENVATO'], cat: 'Compras Online', evidence: 'marketplace/loja online conhecida' },
    { keys: ['ATRATIVABEACHWEAR'], cat: 'Roupas e Calçados', evidence: 'loja de vestuário conhecida' },
    { keys: ['STUDIOVANESSANAIL'], cat: 'Salão / Barbearia', evidence: 'estúdio de unhas conhecido' },
    { keys: ['JARAGUAJARAGUA','CONCEBRACONCEBRA'], cat: 'Pedágio', evidence: 'concessionária de pedágio conhecida' },
    { keys: ['DLUBERRIDES','UBERRIDES'], cat: 'Uber / 99 / Táxi', evidence: 'corrida por aplicativo conhecida' },
    { keys: ['CACAUSHOW'], cat: 'Café / Lanchonete', evidence: 'Cacau Show é chocolateria/café do grupo Alimentação; SHOW aqui é nome da marca, não espetáculo' }
  ];
  const DICTIONARY_CATEGORY_BY_KEY = {
    DELLICATAPAES: 'Padaria', PICANHANATABUA: 'Restaurante', RESTPICANHANATA: 'Restaurante',
    VESUVIANAPIZZA: 'Pizzaria', BUFFETEREFEICOES: 'Restaurante', PADRIMREST: 'Restaurante'
  };

  const KEYWORD_RULES = [
    { r: /PIZZARIA|PIZZA/, cat: 'Pizzaria', confidence: 0.92, evidence: "contém 'pizza'" },
    { r: /JOALHER|JOALHEIR|RELOJOARIA|OURIVES/, cat: 'Joalheria e Relógios', confidence: 0.92, evidence: "contém 'joalher'" },
    { r: /DROGASHOP|DROGARIA|DROGA|FARMAC|FARMA/, cat: 'Farmácia', confidence: 0.9, evidence: "contém sinal de farmácia" },
    { r: /PADARIA|PANIFICADORA|PAES E DOCES|PAES & DOCES|CASA DE PAES/, cat: 'Padaria', confidence: 0.9, evidence: "contém sinal de padaria" },
    { r: /ATACAREJO|ATACADAO|ATACADO|ATACA$/, cat: 'Atacado / Atacarejo', confidence: 0.9, evidence: "contém 'atacado/atacarejo'" },
    { r: /RESTAURANTE|RESTAURAN|CHURRASCARIA|BUFFET|LANCHONETE|CANTINA|BISTRO/, cat: 'Restaurante', confidence: 0.9, evidence: 'contém sinal de restaurante' },
    { r: /IFOOD|RAPPI|DELIVERY/, cat: 'Delivery de Comida', confidence: 0.9, evidence: 'delivery conhecido' },
    { r: /PEDAGIO|CONCEBRA|JARAGUA|ECORODOVIAS|SEM PARAR|VELOE|CONECTCAR/, cat: 'Pedágio', confidence: 0.9, evidence: 'sinal de pedágio' },
    { r: /UBER|99APP|CABIFY|INDRIVER/, cat: 'Uber / 99 / Táxi', confidence: 0.9, evidence: 'transporte por aplicativo' },
    { r: /SUBSCRIPTION|ASSINATURA.*DIGITAL|GOOGLE ONE|ICLOUD|NETFLIX|SPOTIFY/, cat: 'Assinaturas Digitais', confidence: 0.88, evidence: 'assinatura digital' },
    { r: /TEMU|SHOPEE|ALIEXPRESS|MERCADO LIVRE|MERCADOLIVRE|AMAZON|MAGAZINE|MAGALU/, cat: 'Compras Online', confidence: 0.88, evidence: 'loja online conhecida' },
    { r: /NAIL|BARBEARIA|SALAO|CABELEIREIRO|MANICURE/, cat: 'Salão / Barbearia', confidence: 0.88, evidence: 'sinal de salão/barbearia' },
    { r: /SUPERMERCADO|SUPERMERC|HIPERMERCADO|MERCEARIA/, cat: 'Supermercado', confidence: 0.88, evidence: 'sinal de supermercado' },
    { r: /POSTO|COMBUSTIVEL|GASOLINA|ETANOL|SHELL|IPIRANGA/, cat: 'Combustível', confidence: 0.88, evidence: 'sinal de combustível' },
    { r: /SALARIO|PAGAMENTO DE SALARIO|CREDITO SALARIO/, cat: 'Salário', confidence: 0.92, evidence: "contém 'salário'" },
    { r: /REEMBOLSO|RESSARCIMENTO|ESTORNO|DEVOLUCAO/, cat: 'Reembolso', confidence: 0.9, evidence: 'sinal de reembolso/estorno' },
    { r: /\bBAR\b|PUB\b|CERVEJARIA/, cat: 'Bebidas', confidence: 0.72, evidence: "contém 'bar/pub' (sinal médio)" },
    { r: /CAFE|CAFETERIA|PAMONHA|ACAI|SORVETE/, cat: 'Café / Lanchonete', confidence: 0.72, evidence: 'sinal de café/lanche (médio)' },
    { r: /\bMERCADO\b/, cat: 'Supermercado', confidence: 0.68, evidence: "contém 'mercado' (sinal médio)" }
  ];

  // Regras brasileiras ricas que já viviam no backend, agora na fonte única.
  const LEGACY_KEYWORD_RULES = [
    { r: /\bDAS\b.*(MEI|SIMPLES)|PGMEI|SIMPLES NACIONAL|GUIA DAS\b|DAS-SIMPLES|PAGAMENTO DAS\b|IMPOSTO DAS\b/i, cat: 'DAS / MEI / Simples Nacional', confidence: 0.88, source: 'keyword' },
    { r: /\bGPS\b.*(INSS|PREVID)|GUIA DA PREVIDENCIA|CARNE INSS|CONTRIBUICAO PREVIDENCIARIA|\bINSS\b(?!.*(REEMBOLSO|RESTITUICAO))/i, cat: 'INSS / Previdência Social', confidence: 0.88, source: 'keyword' },
    { r: /\bCARTORIO\b|TABELIA[OÓ]|TABELIONATO|REGISTRO DE IMOVEIS|CUSTAS JUDICIAIS|EMOLUMENTOS|CERTIDAO|GRU.*POLICIA FEDERAL|TAXA.*PASSAPORTE|DETRAN.*(TAXA|LICENCIAMENTO|TRANSFERENCIA|CNH|SEGUNDA VIA)|TAXA.*CONSULAR/i, cat: 'Taxas Governamentais / Cartório', confidence: 0.88, source: 'keyword' },
    { r: /RECEITA FEDERAL|IRPF|SEFAZ.*IR|IMPOSTO RENDA|\bDARF\b/i, cat: 'IR / Imposto de Renda', confidence: 0.88, source: 'keyword' },
    { r: /\bIOF\b|CONTRIB.*FINANC/i, cat: 'IOF', confidence: 0.88, source: 'keyword' },
    { r: /TARIFA|MANUTENCAO.*CONTA|ANUIDADE.*CARTAO|MENSALIDADE.*CARTAO|PACOTE DE SERVICOS/i, cat: 'Tarifa Bancária', confidence: 0.88, source: 'keyword' },
    { r: /\bMULTAS?\b|INFRACAO|AUTO.*INFRAC/i, cat: 'Multa', confidence: 0.88, source: 'keyword' },
    { r: /PR[OÓ]-?LABORE|DISTRIBUI[CÇ][AÃ]O DE LUCROS?|RETIRADA DE LUCRO|FATURAMENTO PJ|HONORARIOS PJ|DIVIDENDOS PJ/i, cat: 'Pró-Labore / Rendimento PJ', confidence: 0.88, source: 'keyword' },
    { r: /EQUATORIAL|CEMIG|COPEL|COELBA|COELCE|ENERGISA|\bLIGHT\b|\bENEL\b|CELPE|COELB|CELESC|ELETROPAULO|CPFL|\bRGE\b|\bAES\b|\bAMPLA\b|CELG|CEMAT|CEAL|CERON|ELETROACRE|ELETRONORTE|ENELGO|ENERGIA ELETRICA|DEBITO AUT.*ENERGIA|DEBITO AUT.*ELETRIC/i, cat: 'Energia Elétrica', confidence: 0.88, source: 'keyword' },
    { r: /BRK AMBIENTAL|SANASA|SABESP|SANEAGO|CAESB|\bCASAL\b|CASAN|AGESPISA|COSANPA|CAEMA|CAERN|CEDAE|CORSAN|EMBASA|SANEPAR|AGEBAR|AGUA E ESGOTO|DEBITO AUT.*AGUA|DEBITO AUT.*SANEAM/i, cat: 'Água e Esgoto', confidence: 0.88, source: 'keyword' },
    { r: /GAS NATURAL|COMGAS|CEGAS|BAHIAGAS|GASMAR|GASPETRO|SUPERGASBRAS|LIQUIGAS|ULTRAGAZ|\bGLP\b|DEBITO AUT.*GAS/i, cat: 'Gás', confidence: 0.88, source: 'keyword' },
    { r: /CLIENT CO|VIVO FIXO|CLARO RESIDENCIAL|OI FIXO|TIM FIXO|NET COMBO|CLARO NET|\bSKY\b|DIRECTV|OI TV|GVT|ALGAR|DEBITO AUT.*INTERNET|DEBITO AUT.*BANDA LARGA|DEBITO AUT.*TV A CABO/i, cat: 'Internet / TV a Cabo', confidence: 0.88, source: 'keyword' },
    { r: /CLARO MOVEL|\bVIVO\b|\bTIM\b|OI MOVEL|NEXTEL|ALGAR CELULAR|DEBITO AUT.*CELULAR|DEBITO AUT.*MOVEL|CLARO S\.A|TELEFONICA/i, cat: 'Telefone Celular', confidence: 0.88, source: 'keyword' },
    { r: /CONDOMIN|TAXA CONDO|SINDICO/i, cat: 'Condomínio', confidence: 0.88, source: 'keyword' },
    { r: /ALUGUEL(?! ?DE ?(VEICULO|CARRO))|LOCACAO|IMOBILIARIA|ADMINISTRADORA.*IMOVEL/i, cat: 'Aluguel', confidence: 0.88, source: 'keyword' },
    { r: /IPTU|DIVIDA ATIVA.*IMOVEL/i, cat: 'IPTU', confidence: 0.88, source: 'keyword' },
    { r: /\bVERISURE\b|INTELBRAS.*MONITORAMENTO|PORTARIA REMOTA|PORTARIA VIRTUAL|ALARME RESIDENCIAL|CERCA ELETRICA|SEGURANCA RESIDENCIAL|MONITORAMENTO 24H|HAGAN[AÁ]|GRUPO PROTEGE.*RESID/i, cat: 'Segurança Residencial', confidence: 0.88, source: 'keyword' },
    { r: /JARDINEIRO|JARDINAGEM|PISCINEIRO|TRATAMENTO PISCINA|CLORO PISCINA|LOJA DA PISCINA|PAISAGISMO|PODA DE ARVORE/i, cat: 'Jardinagem e Piscina', confidence: 0.88, source: 'keyword' },
    { r: /\bDAISO\b|\bMINISO\b|ARMARINHOS FERNANDO|LOJAS MEL|\bMULTICOISAS\b|PRODUTOS DE LIMPEZA|CASA DO SAB[AÃ]O|UTILIDADES DOMESTICAS|LOJA 1 99|LOJA DE 1 99/i, cat: 'Limpeza e Produtos do Lar', confidence: 0.88, source: 'keyword' },
    { r: /\bOXXO\b|CARREFOUR EXPRESS|HIROTA FOOD EXPRESS|SELECT.*POSTO|\bSHELL SELECT\b|BR MANIA(?!.*(GASOLINA|COMBUSTIVEL))|\bAM\/?PM\b|MINUTO P[AÃ]O DE A[CÇ][UÚ]CAR|VENDING MACHINE|POP LOJA CONVENIENCIA|LOJA DE CONVENIENCIA/i, cat: 'Conveniência / Lanches', confidence: 0.88, source: 'keyword' },
    { r: /FEIRA LIVRE|BARRACA DA FEIRA|SACOL[AÃ]O|VAREJ[AÃ]O|QUITANDA|CEAGESP|\bCEASA\b|HORTIFRUTI NATURAL DA TERRA|OBA HORTIFRUTI|FRUTARIA/i, cat: 'Feira Livre / Sacolão', confidence: 0.88, source: 'keyword' },
    { r: /ASSAI|ATACADAO|ATACADI|ATACADO.*DISTRIB|MAKRO|TENDA.*ATACADO|ROLDAO/i, cat: 'Atacado / Atacarejo', confidence: 0.88, source: 'keyword' },
    { r: /CARREFOUR|\bEXTRA\b|PAO DE ACUCAR|GRUPO GPA|WALMART|\bBIG\b|\bCONDOR\b|PREZUNIC|ZAFFARI|\bMAMBO\b|SAO JULIAO|BRETAS|\bEPA\b|ANGELONI|SAVEGNAGO|\bSONDA\b|SUPERMERCADO|SUPERMERC|SUPERCOUTO|\bMERCADO(?! ?(LIVRE|PAGO))|HORTIFRUTI|VAREJAO|ATACAREJO|MX COMERCIO|PRADO E SILVA|EMPORIO|MERCEARIA|HOME ESPERANCA|PR MERCEARIA/i, cat: 'Supermercado', confidence: 0.88, source: 'keyword' },
    { r: /CASINHA DO PAO|PADARIA|PANIFICADORA|PANIFIC|TRADIO|CONFEITARIA|BOULANGERIE|TUTTO PANE/i, cat: 'Padaria', confidence: 0.88, source: 'keyword' },
    { r: /IFOOD|RAPPI|ZE DELIVERY|99 FOOD|UBER EATS/i, cat: 'Delivery de Comida', confidence: 0.88, source: 'keyword' },
    { r: /MCDONALDS|BURGER KING|SUBWAY|\bBOBS\b|BOB'S|HABIB|KFC|POPEYES|MADERO|FRANGO.*ASSADO|SPOLETO|CHINA IN BOX|PIZZA HUT|DOMINOS|GIRAFFAS|CHURRASCO|SALGADO/i, cat: 'Fast Food', confidence: 0.88, source: 'keyword' },
    { r: /OUTBACK|VIVENDA|COCO BAMBU|RESTAURANTE|RESTAURAN\b|LANCHONETE|CANTINA|JANTINHA|COMIDA.*CASEIRA|BISTRO|BANDEJAO|SELF.*SERVICE|BAR E REST|RVS BAR|SABOR.*MILHO|ACAI PIMPOLHO|ACAITERIA|DUO GELATTO/i, cat: 'Restaurante', confidence: 0.88, source: 'keyword' },
    { r: /STARBUCKS|COFFEE|CAFE\b|ESPRESSO|CAFETERIA|PAMONHARIA/i, cat: 'Café / Lanchonete', confidence: 0.88, source: 'keyword' },
    { r: /ACAI\b|SORVETE|GELATO|SORVETERIA|JUICE|\bSUCOS?\b|NOVA ERA BEBIDAS|BEBIDAS|DISTRIBUIDORA.*BEB/i, cat: 'Bebidas', confidence: 0.88, source: 'keyword' },
    { r: /LAVA[- ]?RAPIDO|LAVA[- ]?JATO|ESTETICA AUTOMOTIVA|POLIMENTO AUTOMOTIVO|CRISTALIZACAO.*CARRO|DUCHA CAR|HIGIENIZACAO AUTOMOTIVA|LAVA CAR/i, cat: 'Lavagem e Estética Automotiva', confidence: 0.88, source: 'keyword' },
    { r: /\bSHELL\b|IPIRANGA|PETROBRAS|\bPOSTO\b|GASOLINA|COMBUSTIVEL|ETANOL|ALCOOL AUTOMOTIVO|AUTO POSTO/i, cat: 'Combustível', confidence: 0.88, source: 'keyword' },
    { r: /\bUBER\b(?! ?EATS)|\b99 ?(TAXI|POP|APP|TECNOLOGIA)\b|\b99APP\b|CABIFY|INDRIVER|\bTAXI\b|LALAMOVE|LOGGI/i, cat: 'Uber / 99 / Táxi', confidence: 0.88, source: 'keyword' },
    { r: /PEDAGIO|CONCEBRA|ECORODOVIAS|SEM PARAR|VELOE|CONNECT CAR|SERVICO.*PEDAGIO|JARAGUA/i, cat: 'Pedágio', confidence: 0.88, source: 'keyword' },
    { r: /ESTAPAR|ESTACION|MULTIPARK|GOLDENPARK|PAREBEM|INDIGO PARK|\bPARK\b|ROTATIVO|ZONA AZUL|CARTAO DIGITAL.*ESTAC|VALET|BURITI PARTICIPAC/i, cat: 'Estacionamento', confidence: 0.88, source: 'keyword' },
    { r: /IPVA|DETRAN.*PLACA|DPVAT|DIVIDA ATIVA.*VEICULO|EMPLACAMENTO|RENAVE/i, cat: 'IPVA', confidence: 0.88, source: 'keyword' },
    { r: /SEGURO.*AUTO|PORTO SEGURO.*AUTO|ALLIANZ.*AUTO|BRADESCO.*AUTO|\bHDI\b.*AUTO/i, cat: 'Seguro de Veículo', confidence: 0.88, source: 'keyword' },
    { r: /REVISAO.*CARRO|MECANICA|AUTO.*PECAS|OFICINA|PNEUS|BORRACHARIA|LUBRIFIC|VIDRO.*AUTO|FUNILARIA/i, cat: 'Manutenção do Veículo', confidence: 0.88, source: 'keyword' },
    { r: /FINANCIAMENTO.*VEICULO|BANCO.*VEICULOS?|BV FINANC|SANTANDER AUTO|ITAUCARD AUTO/i, cat: 'Financiamento do Veículo', confidence: 0.88, source: 'keyword' },
    { r: /PASSAGEM(?!.*AEREA)|ONIBUS|\bMETRO\b|\bBRT\b|\bTREM\b|SPTRANS|BILHETE.*UNICO|CARTAO.*TRANSPORTE/i, cat: 'Ônibus / Metrô', confidence: 0.88, source: 'keyword' },
    { r: /\bGOL\b|LATAM|\bAZUL\b|PASSAGEM.*AEREA|VIA[GV].*(AEREO|AVIAO)|AEROPORTO|EMBARQUE/i, cat: 'Passagem Aérea', confidence: 0.88, source: 'keyword' },
    { r: /LOCALIZA|\bUNIDAS\b|\bMOVIDA\b|ALUGUEL ?DE ?(VEICULO|CARRO)/i, cat: 'Aluguel de Veículo', confidence: 0.88, source: 'keyword' },
    { r: /5ASEC|OMO LAVANDERIA|LAVPOP|PRIMA CLEAN|LAVANDERIA 60 MINUTOS|LAVANDERIA COMPARTILHADA|TINTURARIA|LAVANDERIA EXPRESS/i, cat: 'Lavanderia e Tinturaria', confidence: 0.88, source: 'keyword' },
    { r: /RENNER|RIACHUELO|C&A|\bCEA\b|MARISA|ZARA|H&M|SHEIN|\bAMARO\b|\bFARM\b|ANIMALE|\bRESERVA\b|ARAMIS|BROOKSFIELD|DUDALINA|LUPO|HERING|MALWEE|CENTAURO/i, cat: 'Roupas e Calçados', confidence: 0.88, source: 'keyword' },
    { r: /SALAO|CABELEIREIRO|BARBEARIA|HAIR|STUDIO.*BELEZA|SALON|ESPACOLASER|DEPILACAO|MANICURE|PEDICURE/i, cat: 'Salão / Barbearia', confidence: 0.88, source: 'keyword' },
    { r: /BOTICARIO|\bNATURA\b|\bAVON\b|MARY KAY|SEPHORA|PERFUMARIA|COSMETICO|HIGIENE/i, cat: 'Cosméticos e Higiene', confidence: 0.88, source: 'keyword' },
    { r: /AL[OÔ] BEB[EÊ]|PAMPERS|HUGGIES|FRALDA|APTAMIL|\bNAN\b.*(SUPREME|COMFORT)|NESTOGENO|LENCO UMEDECIDO|MUNDO DO BEBE|LOJA DO BEBE|ENXOVAL BEBE|BERCARIO.*ITENS/i, cat: 'Fraldas e Cuidados do Bebê', confidence: 0.88, source: 'keyword' },
    { r: /PENS[AÃ]O ALIMENTICIA|PENSAO JUDICIAL|PENSAO FILHOS?|PAGAMENTO DE PENSAO/i, cat: 'Pensão Alimentícia', confidence: 0.88, source: 'keyword' },
    { r: /CUIDADOR DE IDOSOS?|CASA DE REPOUSO|RESIDENCIAL SENIOR|GERIATRIA|APOIO FAMILIAR|ASSISTENCIA IDOSO/i, cat: 'Apoio Familiar e Idosos', confidence: 0.88, source: 'keyword' },
    { r: /\bKUMON\b|\bWIZARD\b|\bCNA\b|\bFISK\b|CULTURA INGLESA|CCAA\b|AULA DE INGLES|NATACAO INFANTIL|BALLET INFANTIL|\bBALE\b INFANTIL|JUDO INFANTIL|\bJUD[OÔ]\b|ESCOLINHA DE FUTEBOL|AULA DE MUSICA|REFORCO ESCOLAR|AULA PARTICULAR/i, cat: 'Atividades Extracurriculares', confidence: 0.88, source: 'keyword' },
    { r: /PETZ|COBASI|PETSHOP|PET SHOP|VETERINAR|CLINICA.*VET|RACAO\b|PETLOVE|VETCARE|BANHO E TOSA|HOTEL.*PET|ADESTRA|ROYAL CANIN|PREMIER PET/i, cat: 'Pet / Veterinário', confidence: 0.88, source: 'keyword' },
    { r: /PRESENTE|FLORICULT|BUQUE|CESTA BASICA|DOACAO|FILANTROPIA/i, cat: 'Presente / Doação', confidence: 0.88, source: 'keyword' },
    { r: /MESADA|PIX.*FILHO|PIX.*ESPOSA|PIX.*MARIDO|PIX.*MAE\b|PIX.*PAI\b/i, cat: 'Mesada / Transferência Familiar', confidence: 0.88, source: 'keyword' },
    { r: /ESCOLA TIP TOY|ESCOLA DE ENSINO|ESCOLA\b|COLEGIO|INSTITUTO.*EDUC|CENTRO EDUCACIONAL/i, cat: 'Escola / Mensalidade', confidence: 0.88, source: 'keyword' },
    { r: /FACULDADE|UNIVERSIDADE|ANHANGUERA|\bUNIP\b|UNINOVE|ESTACIO|KROTON|MACKENZIE|\bUSP\b|UNICAMP|UFMG|SENAC|SENAI/i, cat: 'Faculdade / Curso Superior', confidence: 0.88, source: 'keyword' },
    { r: /CURSO|\bEAD\b|UDEMY|ALURA|GEEKIE|HOTMART|COURSERA|DIGITALHOUSE|ROCKETSEAT|DIO\.ME/i, cat: 'Curso Livre / EAD', confidence: 0.88, source: 'keyword' },
    { r: /LIVRARIA|LIVROSABIA|TRAVESSA|SARAIVA|AMAZON.*BOOK|AMAZON.*LIVRO/i, cat: 'Livros', confidence: 0.88, source: 'keyword' },
    { r: /PAPELARIA|MATERIAL ESCOLAR|KALUNGA/i, cat: 'Material Escolar', confidence: 0.88, source: 'keyword' },
    { r: /TRANSPORTE ESCOLAR|VAN ESCOLAR/i, cat: 'Transporte Escolar', confidence: 0.88, source: 'keyword' },
    { r: /PLANO.*SAUDE|AMIL|BRADESCO.*SAUDE|SULAMERICA.*SAUDE|NOTREDAME|HAPVIDA|UNIMED|PREVENT.*SENIOR|CAREPLUS|SAO LUCAS/i, cat: 'Plano de Saúde', confidence: 0.88, source: 'keyword' },
    { r: /DROGASIL|RAIA DROGASIL|DROGA RAIA|PAGUE MENOS|DROGARIAS?|FARMAC|PACHECO|ULTRAFARMA|PANVEL|DPSP|COOP FARMAC|ECONOMIZE FARMA/i, cat: 'Farmácia', confidence: 0.88, source: 'keyword' },
    { r: /LABORAT|EXAME|RAIO.*X|ULTRASSOM|RESSONANCIA|TOMOGRAFIA|ANALISES CLINICAS/i, cat: 'Exames e Laboratório', confidence: 0.88, source: 'keyword' },
    { r: /CONSULTA|CLINICA|DR\.|DRA\.|MEDICO|HOSPITAL|\bUPA\b|CRM\d|DASA|FLEURY|EINSTEIN|SIRIO|SAMARITANO|OSWALDO/i, cat: 'Consulta Médica', confidence: 0.88, source: 'keyword' },
    { r: /DENTIST|ODONTO|SORRISO/i, cat: 'Dentista', confidence: 0.88, source: 'keyword' },
    { r: /PSICOL|TERAPEUTA|PSIQUIATR/i, cat: 'Psicólogo', confidence: 0.88, source: 'keyword' },
    { r: /FISIOTERAPI|REABILITAC|ORTOPED/i, cat: 'Fisioterapia', confidence: 0.88, source: 'keyword' },
    { r: /SMART FIT|ACADEMIA|GYM|CROSSFIT|BLUEFIT|BIOFORMA|TOPFIT|NATACAO/i, cat: 'Academia / Esporte', confidence: 0.88, source: 'keyword' },
    { r: /OTICA|OCULOS|LENTES.*CONTATO|MULTIFOCAL/i, cat: 'Óculos e Ótica', confidence: 0.88, source: 'keyword' },
    { r: /SUPLEMENTO|WHEY|CREATINA|PROTEINA.*PO|VITAMINA.*CAP|GROWTH|PROBIOTICA/i, cat: 'Suplementos', confidence: 0.88, source: 'keyword' },
    { r: /NETFLIX|DISNEY|HBO|PRIME VIDEO|GLOBOPLAY|TELECINE|APPLE TV|MUBI|CRUNCHYROLL|PARAMOUNT/i, cat: 'Streaming (Vídeo)', confidence: 0.88, source: 'keyword' },
    { r: /SPOTIFY|DEEZER|APPLE MUSIC|AMAZON MUSIC|YOUTUBE PREMIUM|TIDAL|NAPSTER/i, cat: 'Streaming (Música)', confidence: 0.88, source: 'keyword' },
    { r: /DROPBOX|GOOGLE ONE|ICLOUD|APPLE\.COM\/BILL|APPLE SERVICES|EVERNOTE|OFFICE.*365|MICROSOFT.*365|ADOBE|CANVA|FIGMA|NOTION/i, cat: 'Assinaturas Digitais', confidence: 0.88, source: 'keyword' },
    { r: /OPENAI|CHATGPT|CLAUDE|ANTHROPIC|GEMINI.*PLAN|COPILOT|CURSOR\.SH|MIDJOURNEY|VERCEL|SUPABASE|GITHUB/i, cat: 'Tech / IA / Software', confidence: 0.88, source: 'keyword' },
    { r: /AMAZON|MERCADO LIVRE|MERCADOLIVRE|SHOPEE|ALIEXPRESS|AMERICANAS|MAGALU|CASAS BAHIA|SUBMARINO|NETSHOES|DAFITI|\bOLX\b|ENJOEI/i, cat: 'Compras Online', confidence: 0.88, source: 'keyword' },
    { r: /APPLE STORE|SAMSUNG.*LOJA|LG.*STORE|\bDELL\b|LENOVO|HP.*STORE|KABUM|PICHAU|TERABYTE|FAST.*SHOP|BEMOL/i, cat: 'Eletrônicos', confidence: 0.88, source: 'keyword' },
    { r: /IKEA|LEROY MERLIN|HAVAN|MOBLY|\bETNA\b|TOKSTOK|TOK&STOK|CAMICADO/i, cat: 'Móveis e Decoração', confidence: 0.88, source: 'keyword' },
    { r: /CINEMA|TEATRO|\bSHOW\b|INGRESSO|EVENTIM|BILHETERIAS|SYMPLA|TICKET/i, cat: 'Cinema / Teatro / Shows', confidence: 0.88, source: 'keyword' },
    { r: /AIRBNB|BOOKING|TRIVAGO|HOTEL|POUSADA|RESORT|HOSTEL|MELOS HOTEL/i, cat: 'Hospedagem', confidence: 0.88, source: 'keyword' },
    { r: /STEAM|PLAYSTATION|XBOX|NINTENDO|EPIC GAMES|\bGOG\b|\bJOGOS?\b|RAZER|BATTLENET|GARENA|RIOT GAMES|LOTERIA|APOSTA|\bBET\b/i, cat: 'Jogos e Hobbies', confidence: 0.88, source: 'keyword' },
    { r: /VIAGEM|TURISMO|CVC|DECOLAR|CRUZEIRO/i, cat: 'Viagem e Turismo', confidence: 0.88, source: 'keyword' },
    { r: /CLUBE|ASSOCIAC|CIRCULO MILITAR|GREMIO|\bARENA\b|ESTADIO/i, cat: 'Clube e Lazer', confidence: 0.88, source: 'keyword' },
    { r: /SEGURO.*VIDA|BRADESCO.*VIDA|SULAMERICA.*VIDA|PORTO.*VIDA|ICATU/i, cat: 'Seguro de Vida', confidence: 0.88, source: 'keyword' },
    { r: /PORTO SEGURO|\bHDI\b|ALLIANZ|MAPFRE|LIBERTY SEG|TOKIO MARINE|\bAXA\b/i, cat: 'Seguro Residencial', confidence: 0.88, source: 'keyword' },
    { r: /BRASILPREV|VGBL|PGBL|PREVIDENCIA.*PRIV|FUNCEF|\bPREVI\b|\bPETROS\b/i, cat: 'Previdência Privada', confidence: 0.88, source: 'keyword' },
    { r: /SERVICO.*DOMESTICO|DIARISTA|PASSADEIRA|FAXINEIRA|FAXINA|EMPREGADA DOMESTICA|ZELADOR/i, cat: 'Serviço Doméstico', confidence: 0.88, source: 'keyword' },
    { r: /ADVOGAD|CONTABILID|CONTADOR|ESCRITORIO.*CONTABIL/i, cat: 'Advogado / Contador', confidence: 0.88, source: 'keyword' },
    { r: /CONSERTO|DESENTUPID|ELETRICISTA|ENCANADOR|MARCENEIRO|REFRIGERAC/i, cat: 'Conserto / Manutenção', confidence: 0.88, source: 'keyword' },
    { r: /EMPRESTIMO|FINANCIAMENTO(?!.*VEIC)|\bCDC\b|CRED.*CONSIG|PORTOCRED|SANTANDER.*CRED/i, cat: 'Empréstimo / Financiamento', confidence: 0.88, source: 'keyword' },
    { r: /LIQUIDO.*VENCIMENTO|PAGAMENTO DE SALARIO|CREDITO SALARIO|\bSALARIO\b/i, cat: 'Salário', confidence: 0.88, source: 'keyword' },
    { r: /13.*SALARIO|DECIMO.*TERCEIRO/i, cat: 'Décimo Terceiro', confidence: 0.88, source: 'keyword' },
    { r: /\bFERIAS\b|ABONO.*PECU/i, cat: 'Férias', confidence: 0.88, source: 'keyword' },
    { r: /REEMBOLSO|RESSARCIMENTO|DEVOLUCAO|ESTORNO/i, cat: 'Reembolso', confidence: 0.88, source: 'keyword' },
    { r: /CASHBACK|BONUS.*CASHBACK/i, cat: 'Cashback', confidence: 0.88, source: 'keyword' },
    { r: /DIVIDENDO|\bJCP\b|JUROS.*CAPITAL/i, cat: 'Dividendos', confidence: 0.88, source: 'keyword' }
  ];

  // ---------- Guardas de precisão (falsos positivos da prévia 24/12/2026) ----------
  const INCOME_CATEGORIES = new Set(CATEGORY_TAXONOMY.find((g) => g.group === 'Receitas').items);
  const FINANCIAL_CATEGORIES = new Set(CATEGORY_TAXONOMY.find((g) => g.group === 'Financeiro').items);
  // Palavra genérica isolada é sinal médio: sugere, nunca aplica sozinha.
  const GENERIC_SINGLE_TOKENS = new Set(['ACAI','CAFE','BAR','PUB','MERCADO','POSTO','HOTEL','ESCOLA','CURSO','CLINICA','CONSULTA','OFICINA','LOJA','SHOP','PIZZA','SORVETE','BEBIDAS','SEGURO','MULTA','TARIFA','SALAO','HAIR','GYM','EXAME','MEDICO','HOSPITAL','JOGOS','JOGO','APOSTA','LOTERIA','INGRESSO','TICKET','BUFFET','CANTINA','BISTRO','EMPORIO','CONVENIENCIA','PERFUMARIA','COSMETICO','HIGIENE','FRALDA','MESADA','PRESENTE','DOACAO','SUPLEMENTO','VITAMINA','CREATINA','MARCENEIRO','ELETRICISTA','ENCANADOR','CONSERTO','DIARISTA','FAXINA','ADVOGADO','CONTADOR','EMPRESTIMO','FINANCIAMENTO','PREVIDENCIA','DIVIDENDO','CASHBACK','REEMBOLSO','ESTORNO','SALARIO','FERIAS','HONORARIOS','DIVIDENDOS']);

  // Match válido só se começa em fronteira de token: o caractere anterior não
  // pode ser letra. Mata "RACAO\b" no fim de REMUNERACAO/APLICACAO, "POSTO"
  // dentro de IMPOSTO/COMPOSTO e afins. Radical no início do token continua
  // valendo (FARMAC em FARMACIA, JOALHER em JOALHEIROS, DROGASHOP).
  function boundaryMatch(rule, texts) {
    for (const text of texts) {
      if (!text) continue;
      const flags = rule.r.flags.includes('g') ? rule.r.flags : `${rule.r.flags}g`;
      const re = new RegExp(rule.r.source, flags);
      let m;
      while ((m = re.exec(text)) !== null) {
        const before = m.index > 0 ? text[m.index - 1] : '';
        if (!/[A-ZÀ-Þ]/.test(before)) return m[0];
        if (m.index === re.lastIndex) re.lastIndex += 1;
      }
    }
    return null;
  }

  function currentCategoryOf(tx) {
    const current = tx?.cat || tx?.categoria || tx?.categoriaId || tx?.category || '';
    return current && !GENERIC_CATEGORIES.has(current) && fold(current) !== 'IDENTIFICAR' ? current : null;
  }
  function txAmountOf(tx) {
    const raw = tx?.amount ?? tx?.valor;
    return raw == null || raw === '' ? null : Number(raw);
  }

  // Receita reconhecível pela descrição: nunca vira despesa de consumo.
  const INCOME_PATTERNS = [
    { r: /(^|[^A-Z])(REMUNERACAO|RENDIMENTO|RENDIMENTOS|APLICACAO AUTOMATICA|JUROS DE APLICACAO|PROVENTOS)([^A-Z]|$)/, cat: 'Rendimento Financeiro' },
    { r: /(^|[^A-Z])(FGTS|TED RECEBIDA|DOC RECEBIDO|TRANSFERENCIA RECEBIDA)([^A-Z]|$)/, cat: 'Transferência Recebida' },
    { r: /(^|[^A-Z])PIX RECEBIDO([^A-Z]|$)/, cat: 'PIX Recebido' },
    { r: /(^|[^A-Z])(SALARIO|CREDITO SALARIO|PAGAMENTO DE SALARIO)([^A-Z]|$)/, cat: 'Salário' },
    { r: /(^|[^A-Z])(ESTORNO|REEMBOLSO|RESSARCIMENTO|DEVOLUCAO)([^A-Z]|$)/, cat: 'Reembolso' },
    { r: /(^|[^A-Z])CASHBACK([^A-Z]|$)/, cat: 'Cashback' },
    { r: /(^|[^A-Z])(DIVIDENDOS?|JCP)([^A-Z]|$)/, cat: 'Dividendos' }
  ];
  function economicAmount(tx) {
    const raw = txAmountOf(tx);
    if (raw == null) return null;
    if (tx?.direction === 'outflow') return -Math.abs(raw);
    if (tx?.direction === 'inflow' || tx?.direction === 'bill_payment') return Math.abs(raw);
    if (['credit', 'CREDIT', 'credit_card'].includes(tx?.accountType)) return -raw;
    return raw;
  }
  function incomeCategoryFor(normalized, tx) {
    const amount = economicAmount(tx);
    if (amount != null && amount < 0) return null;
    const text = `${fold(normalized.original)} ${fold(normalized.clean)}`;
    for (const p of INCOME_PATTERNS) if (p.r.test(text)) return p.cat;
    return null;
  }

  function actionFor(confidence) {
    if (confidence >= THRESHOLDS.apply) return 'aplicar';
    if (confidence >= THRESHOLDS.suggest) return 'sugerir';
    return 'perguntar_usuario';
  }
  function result({ category, confidence, source, justification, normalized, extra = {} }) {
    const action = category ? actionFor(confidence) : 'perguntar_usuario';
    return {
      categoria: action === 'perguntar_usuario' ? null : category,
      category: action === 'perguntar_usuario' ? null : category,
      confianca: confidence,
      confidence,
      acao: action,
      action,
      source,
      categorySource: source,
      justificativa: justification,
      justification,
      estabelecimento_normalizado: normalized.displayName || null,
      merchantKey: normalized.merchantKey,
      categoryGroup: category ? categoryGroupOf(category) : null,
      subcategory: category || null,
      normalized,
      ...extra
    };
  }
  function ruleMatches(rule, normalized, tx) {
    if (!rule || !(rule.pattern || rule.descriptionPattern)) return false;
    if (rule.isActive === false || rule.active === false) return false;
    const amount = Math.abs(Number(tx?.amount ?? tx?.valor) || 0);
    if (rule.minAmount != null && rule.minAmount !== '' && amount < Number(rule.minAmount)) return false;
    if (rule.maxAmount != null && rule.maxAmount !== '' && amount > Number(rule.maxAmount)) return false;
    const pattern = String(rule.pattern || rule.descriptionPattern);
    if (rule.isRegex) {
      try { return new RegExp(pattern, 'i').test(normalized.original) || new RegExp(pattern, 'i').test(normalized.clean); } catch { return false; }
    }
    const needleFold = fold(pattern);
    const needleCompact = compact(pattern);
    return Boolean(needleFold) && (
      fold(normalized.original).includes(needleFold) ||
      fold(normalized.clean).includes(needleFold) ||
      (needleCompact.length >= 4 && normalized.merchantKey.includes(needleCompact))
    );
  }
  // Índice do histórico por merchantKey, cacheado pela identidade do array.
  // Antes cada classifyTransaction renormalizava TODO o histórico
  // (clusters do Radar × 1,6 mil lançamentos = bloco dominante do boot).
  // Chamadores montam o array 1x por análise/prévia e reusam nas chamadas.
  const _historyIndexCache = new WeakMap();
  function historyIndex(history) {
    let index = _historyIndexCache.get(history);
    if (index) return index;
    index = new Map();
    for (const item of history) {
      const desc = item?.description || item?.descricao || '';
      const cat = item?.cat || item?.categoria || item?.categoriaId || item?.category;
      if (!desc || !cat || GENERIC_CATEGORIES.has(cat)) continue;
      const other = normalizeDescription(desc);
      if (!other.merchantKey) continue;
      if (!index.has(other.merchantKey)) index.set(other.merchantKey, new Map());
      const counts = index.get(other.merchantKey);
      const manual = Boolean(item.userEditedCat || item.categorySource === 'manual');
      const info = counts.get(cat) || { score: 0, manualCount: 0 };
      info.score += manual ? 3 : 1;
      if (manual) info.manualCount += 1;
      counts.set(cat, info);
    }
    _historyIndexCache.set(history, index);
    return index;
  }
  function historyCategory(normalized, history) {
    if (!Array.isArray(history)) return null;
    const counts = historyIndex(history).get(normalized.merchantKey);
    if (!counts) return null;
    const ranked = [...counts.entries()].sort((a, b) => b[1].score - a[1].score);
    if (!ranked.length) return null;
    const [category, info] = ranked[0];
    const total = ranked.reduce((s, [, v]) => s + v.score, 0);
    if (info.score / total < 0.6) return null;
    return { category, confidence: info.score >= 3 ? 0.96 : 0.9, score: info.score, manualCount: info.manualCount };
  }
  function validCategory(category, categories) {
    const list = Array.isArray(categories) && categories.length ? categories : VALID_CATEGORIES;
    return list.find((c) => fold(c) === fold(category)) || null;
  }
  function classifyTransaction(tx = {}, options = {}) {
    const description = tx.description || tx.descricao || tx.descriptionRaw || '';
    const normalized = normalizeDescription(description);
    const categories = options.categories;

    // 1) Regra manual do usuário vence tudo, inclusive pessoa física.
    const rules = [...(options.rules || tx.rules || [])]
      .filter(Boolean)
      .sort((a, b) => (Number(a.priority) || 9999) - (Number(b.priority) || 9999));
    for (const rule of rules) {
      const category = validCategory(rule.cat || rule.targetCategory || rule.category, categories) || rule.cat || rule.targetCategory;
      if (category && ruleMatches(rule, normalized, tx)) {
        return result({ category, confidence: 0.99, source: 'rule', justification: 'Regra manual do usuário para este estabelecimento.', normalized, extra: { ruleId: rule.id || null } });
      }
    }

    const current = currentCategoryOf(tx);
    // Sinal econômico único (economicAmount): direção canônica manda;
    // cartão sem direção usa a convenção FiFlow (compra + = saída).
    const amount = economicAmount(tx);
    // Sinal incompatível com a categoria sugerida (receita virando consumo ou
    // despesa virando receita): mantém a atual específica ou pergunta.
    const guardSign = (category, confidence, source, justification, extra = {}) => {
      const incompatible = category && (
        (amount != null && amount > 0 && !INCOME_CATEGORIES.has(category) && !FINANCIAL_CATEGORIES.has(category)) ||
        (amount != null && amount < 0 && INCOME_CATEGORIES.has(category))
      );
      if (!incompatible) return result({ category, confidence, source, justification, normalized, extra });
      if (current) {
        return result({ category: current, confidence: 0.9, source, justification: 'Sinal do lançamento incompatível com a categoria sugerida; categoria atual mantida.', normalized, extra });
      }
      return result({ category: null, confidence: 0.3, source: 'identification', justification: 'Sinal do lançamento incompatível com a categoria sugerida; precisa de identificação.', normalized, extra: { needsIdentification: true } });
    };
    // Troca entre categorias específicas: keyword/IA/histórico fraco vira
    // sugestão, nunca aplicação automática. Dicionário e regra podem aplicar.
    const capSwap = (category, confidence) => (
      current && fold(category) !== fold(current) ? Math.min(confidence, 0.8) : confidence
    );

    // 2) Receita reconhecível é protegida antes de histórico/keyword: nunca
    // vira despesa de consumo. Subtipo de receita já específico é mantido.
    const incomeCat = incomeCategoryFor(normalized, tx);
    if (incomeCat) {
      if (current && INCOME_CATEGORIES.has(current)) {
        return result({ category: current, confidence: 0.92, source: 'keyword', justification: 'Receita reconhecida na descrição; categoria de receita atual mantida.', normalized });
      }
      return result({ category: incomeCat, confidence: 0.92, source: 'keyword', justification: 'Receita reconhecida na descrição (remuneração/rendimento/transferência recebida).', normalized });
    }

    // 3) Histórico/correção do usuário para o mesmo estabelecimento. Uma única
    // correção manual não sobrescreve categoria específica diferente em
    // aplicação automática: vira sugestão. Duas ou mais, aplica.
    const history = historyCategory(normalized, options.history || tx.history);
    if (history) {
      const confidence = current && fold(history.category) !== fold(current) && history.manualCount < 2
        ? Math.min(history.confidence, 0.8)
        : history.confidence;
      return guardSign(history.category, confidence, 'history', 'Você já categorizou este estabelecimento assim antes.');
    }

    // Pessoa física sem regra/histórico: pergunta, nunca chute.
    if (normalized.isPersonLike) {
      return result({ category: null, confidence: 0.2, source: 'identification', justification: 'Recebedor pessoa física não identificado; nome de pessoa não é categoria.', normalized, extra: { needsIdentification: true } });
    }

    // 4) Dicionário de estabelecimentos conhecidos (específico: pode aplicar
    // mesmo trocando categoria específica).
    for (const entry of MERCHANT_DICTIONARY) {
      if (entry.keys.some((k) => normalized.merchantKey.includes(k))) {
        const category = entry.cat || DICTIONARY_CATEGORY_BY_KEY[entry.keys.find((k) => normalized.merchantKey.includes(k))];
        if (category) return guardSign(category, 0.94, 'dictionary', `Dicionário: ${entry.evidence}.`);
      }
    }

    // 5) Palavras-chave: só fronteira de token, sem a chave compacta (que
    // criava substring entre palavras, ex.: ECONOMICA+FEDERAL => "CAFE").
    // Coleta todos os sinais e escolhe o mais forte/específico; sinal que
    // sustenta a categoria atual impede a troca.
    const texts = [fold(normalized.clean), fold(normalized.original)];
    const matches = [];
    for (const rule of [...KEYWORD_RULES, ...LEGACY_KEYWORD_RULES]) {
      if (GENERIC_CATEGORIES.has(rule.cat)) continue;
      const matched = boundaryMatch(rule, texts);
      if (!matched) continue;
      let confidence = rule.confidence || 0.88;
      const matchedTokens = fold(matched).split(/[^A-Z0-9]+/).filter(Boolean);
      if (matchedTokens.length === 1 && GENERIC_SINGLE_TOKENS.has(matchedTokens[0])) {
        confidence = Math.min(confidence, 0.72);
      }
      matches.push({ rule, matched, confidence });
    }
    if (matches.length) {
      matches.sort((a, b) => b.confidence - a.confidence || b.matched.length - a.matched.length);
      const best = matches[0];
      if (current && fold(best.rule.cat) !== fold(current) &&
          matches.some((m) => fold(m.rule.cat) === fold(current))) {
        return result({ category: current, confidence: 0.9, source: 'keyword', justification: 'A descrição também sustenta a categoria atual; mantida sem evidência decisiva de troca.', normalized });
      }
      return guardSign(
        best.rule.cat,
        capSwap(best.rule.cat, best.confidence),
        'keyword',
        `Palavra-chave: ${best.rule.evidence || 'sinal reconhecido na descrição'}.`
      );
    }

    // 6) IA só como fallback validado, com limiar e sem sobrescrever
    // categoria específica em aplicação automática.
    const ai = options.aiSuggestion || tx.aiSuggestion;
    if (ai) {
      const category = validCategory(ai.categoria || ai.category, categories);
      const confidence = Math.max(0, Math.min(1, Number(ai.confianca ?? ai.confidence) || 0));
      if (category && !GENERIC_CATEGORIES.has(category) && confidence >= THRESHOLDS.suggest) {
        const suggestionSource = ['ai', 'ml', 'local_llm', 'external_ai'].includes(ai.source) ? ai.source : 'ai';
        return guardSign(category, capSwap(category, confidence), suggestionSource, ai.justificativa || ai.justification || 'Sugestão com evidência na descrição.');
      }
    }

    return result({ category: null, confidence: 0.3, source: 'identification', justification: 'Sem evidência suficiente para categorizar sem chutar.', normalized, extra: { needsIdentification: true } });
  }

  function groupIdentificationQuestions(transactions = [], options = {}) {
    const groups = new Map();
    for (const tx of transactions) {
      const current = tx.cat || tx.categoria || tx.categoriaId || tx.category || '';
      if (current && !GENERIC_CATEGORIES.has(current) && !options.includeCategorized) continue;
      const classified = classifyTransaction(tx, options);
      if (classified.action !== 'perguntar_usuario') continue;
      const key = classified.merchantKey || compact(tx.description || tx.descricao || '');
      if (!key) continue;
      if (!groups.has(key)) {
        groups.set(key, {
          merchantKey: key,
          displayName: classified.estabelecimento_normalizado,
          originalDescription: tx.description || tx.descricao || '',
          count: 0,
          total: 0,
          lastDate: null,
          question: `Quem é ${classified.estabelecimento_normalizado}?`,
          justification: classified.justification,
          transactionIds: []
        });
      }
      const group = groups.get(key);
      group.count += 1;
      group.total = Math.round((group.total + Math.abs(Number(tx.amount ?? tx.valor) || 0)) * 100) / 100;
      const date = tx.date || tx.data || null;
      if (date && (!group.lastDate || date > group.lastDate)) group.lastDate = date;
      if (tx.id) group.transactionIds.push(tx.id);
    }
    return [...groups.values()].sort((a, b) => b.total - a.total);
  }

  function buildCategorizationPreview(transactions = [], options = {}) {
    const changes = [];
    const byFromTo = new Map();
    let questions = 0;
    let unchanged = 0;
    let skippedManual = 0;
    for (const tx of transactions) {
      if (tx.userEditedCat === true || tx.categorySource === 'manual') { skippedManual += 1; continue; }
      const from = tx.cat || tx.categoria || tx.categoriaId || tx.category || 'Outros';
      const classified = classifyTransaction(tx, options);
      if (!classified.category) { questions += 1; continue; }
      if (fold(classified.category) === fold(from)) { unchanged += 1; continue; }
      const item = {
        id: tx.id || null,
        description: tx.description || tx.descricao || '',
        displayName: classified.estabelecimento_normalizado,
        from,
        to: classified.category,
        confidence: classified.confidence,
        action: classified.action,
        source: classified.source,
        justification: classified.justification,
        amount: Math.abs(Number(tx.amount ?? tx.valor) || 0)
      };
      changes.push(item);
      const key = `${from} → ${classified.category}`;
      const agg = byFromTo.get(key) || { from, to: classified.category, count: 0, total: 0 };
      agg.count += 1;
      agg.total = Math.round((agg.total + item.amount) * 100) / 100;
      byFromTo.set(key, agg);
    }
    return {
      executed: false,
      requiresApproval: true,
      totalTransactions: transactions.length,
      changeCount: changes.length,
      questionCount: questions,
      unchangedCount: unchanged,
      skippedManualCount: skippedManual,
      byFromTo: [...byFromTo.values()].sort((a, b) => b.count - a.count),
      changes,
      identificationQuestions: groupIdentificationQuestions(transactions, options)
    };
  }

  function categorySourceStats(transactions = []) {
    const stats = { total: 0, manual: 0, rule: 0, history: 0, dictionary: 0, keyword: 0, ai: 0, bank: 0, auto: 0, identification: 0 };
    for (const tx of transactions) {
      if (!tx || (tx.status && tx.status !== 'efetivado' && tx.status !== 'Liquidado')) continue;
      stats.total += 1;
      let source = String(tx.categoryLayer || tx.categorySource || '').toLowerCase();
      if (tx.userEditedCat === true && source !== 'rule') source = 'manual';
      if (source === 'auto' && tx.categoryLayer) source = String(tx.categoryLayer).toLowerCase();
      if (!Object.prototype.hasOwnProperty.call(stats, source)) source = 'auto';
      stats[source] += 1;
    }
    return stats;
  }

  function visibleCategories(catalog = [], usageByName = {}, options = {}) {
    return catalog.filter((cat) => {
      const name = cat.nome || cat.name || cat;
      const usage = Number(usageByName[name] ?? usageByName[fold(name)] ?? cat.txCount ?? 0) || 0;
      if (options.search && fold(name).includes(fold(options.search))) return true;
      if (options.selected && fold(name) === fold(options.selected)) return true;
      if (cat.archived && !options.showArchived) return false;
      if (usage === 0 && !options.showZero && !options.search) return false;
      return true;
    });
  }

  function learnFromCorrection(tx = {}, category) {
    const normalized = normalizeDescription(tx.description || tx.descricao || '');
    if (!category || !normalized.merchantKey) return null;
    return {
      pattern: normalized.displayName,
      descriptionPattern: normalized.displayName,
      merchantKey: normalized.merchantKey,
      cat: category,
      targetCategory: category,
      matchType: 'contains',
      source: 'manual',
      confidence: 0.99,
      justification: 'Correção do usuário vira regra do estabelecimento; não reaprende chute automático.'
    };
  }

  const api = {
    THRESHOLDS,
    GENERIC_CATEGORIES,
    CATEGORY_TAXONOMY,
    VALID_CATEGORIES,
    MERCHANT_DICTIONARY,
    KEYWORD_RULES,
    LEGACY_KEYWORD_RULES,
    fold,
    compact,
    categoryGroupOf,
    taxonomyPair,
    normalizeDescription,
    classifyTransaction,
    groupIdentificationQuestions,
    buildCategorizationPreview,
    categorySourceStats,
    visibleCategories,
    learnFromCorrection,
    actionFor
  };
  global.FiFlowCategorization = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
