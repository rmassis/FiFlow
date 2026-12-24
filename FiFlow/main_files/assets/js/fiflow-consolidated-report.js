// assets/js/fiflow-consolidated-report.js
// Gerador do Relatório Consolidado de Entradas, Saídas e Saldo (Modelo Contábil-Financeiro A4 / PDF)
// Compatível com Browser (window.FiFlowConsolidatedReport) e Node.js (module.exports) para testes unitários.

(function (global) {
  'use strict';

  const MONTH_NAMES_FULL = [
    'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
    'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'
  ];

  const MONTH_NAMES_SHORT = [
    'JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN',
    'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'
  ];

  const EXECUTIVE_GROUPS = [
    {
      key: 'transporte',
      label: 'Transporte e Mobilidade',
      subtitle: 'Locação de veículos, combustível, Uber/99, IPVA, pedágio, estacionamento e manutenção',
      cats: new Set([
        'Combustível', 'Uber / 99 / Táxi', 'Estacionamento', 'Pedágio',
        'Aluguel de Veículo', 'IPVA', 'Lavagem e Estética Automotiva',
        'Manutenção do Veículo', 'Transporte', 'Transporte e Mobilidade'
      ])
    },
    {
      key: 'educacao',
      label: 'Educação e Dependentes',
      subtitle: 'Mensalidade escolar, transferências a dependentes, cursos e material',
      cats: new Set([
        'Escola / Mensalidade', 'Filhos e Dependentes', 'Material Escolar',
        'Curso Livre / EAD', 'Educação', 'Educação e Dependentes'
      ])
    },
    {
      key: 'alimentacao',
      label: 'Alimentação',
      subtitle: 'Supermercado, atacadista, panificação e refeições',
      cats: new Set([
        'Supermercado', 'Atacado / Atacarejo', 'Padaria', 'Restaurante',
        'Delivery de Comida', 'Fast Food', 'Café / Lanchonete', 'Bebidas',
        'Feira Livre / Sacolão', 'Alimentação'
      ])
    },
    {
      key: 'moradia',
      label: 'Moradia e Utilidades',
      subtitle: 'Aluguel, energia, água/esgoto, internet e telefonia',
      cats: new Set([
        'Aluguel', 'Energia Elétrica', 'Água e Esgoto', 'Internet / TV a Cabo',
        'Telefone Celular', 'Condomínio', 'Gás', 'Moradia', 'Moradia e Utilidades'
      ])
    },
    {
      key: 'consumo',
      label: 'Bens de Consumo e Despesas Pessoais',
      subtitle: 'Vestuário, eletrônicos, compras online, pet e diversos',
      cats: new Set([
        'Roupas e Calçados', 'Eletrônicos', 'Compras Online', 'Pet / Veterinário',
        'Salão / Barbearia', 'Conserto / Manutenção', 'Casa / Decoração',
        'Serviços Pessoais', 'Beleza e Cuidados'
      ])
    },
    {
      key: 'tributos',
      label: 'Tributos e Encargos',
      subtitle: 'DAS/Simples Nacional, IRPF, IOF e encargos',
      cats: new Set([
        'DAS / MEI / Simples Nacional', 'IR / Imposto de Renda', 'IOF',
        'Impostos', 'Taxas e Impostos', 'Tarifas Bancárias', 'Multas / Juros'
      ])
    },
    {
      key: 'software',
      label: 'Ferramentas Digitais e Software',
      subtitle: 'Assinaturas de IA, nuvem, software e aplicativos',
      cats: new Set([
        'Tech / IA / Software', 'Assinaturas Digitais', 'Streaming / TV',
        'Software e Assinaturas'
      ])
    },
    {
      key: 'lazer',
      label: 'Lazer, Viagens e Doações',
      subtitle: 'Viagens, aeroporto, hospedagem, entretenimento e presentes',
      cats: new Set([
        'Viagem e Turismo', 'Passagem Aérea', 'Hospedagem',
        'Cinema / Teatro / Shows', 'Clube e Lazer', 'Jogos e Hobbies',
        'Presente / Doação', 'Lazer'
      ])
    },
    {
      key: 'saude',
      label: 'Saúde e Medicamentos',
      subtitle: 'Farmácia, plano de saúde e cuidados médicos',
      cats: new Set([
        'Farmácia', 'Plano de Saúde', 'Consultas / Exames',
        'Saúde', 'Academia / Bem-estar'
      ])
    },
    {
      key: 'outros',
      label: 'Outros Lançamentos Diversos',
      subtitle: 'PIX e compras sem categoria específica',
      cats: new Set(['Outros', 'Empréstimo / Financiamento'])
    }
  ];

  function round2(v) {
    return Math.round((Number(v) || 0) * 100) / 100;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtNum(val) {
    const num = round2(val);
    return num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function fmtSignedNum(val) {
    const num = round2(val);
    if (Math.abs(num) < 0.005) return '0,00';
    const absStr = Math.abs(num).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return num > 0 ? `+${absStr}` : `-${absStr}`;
  }

  function fmtBRL(val) {
    const num = round2(val);
    const absStr = Math.abs(num).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return num < 0 ? `-R$ ${absStr}` : `R$ ${absStr}`;
  }

  function fmtPct(val) {
    const num = round2(val);
    return `${num.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
  }

  function formatDateBR(iso) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(String(iso))) return '--/--/----';
    const [y, m, d] = String(iso).slice(0, 10).split('-');
    return `${d}/${m}/${y}`;
  }

  function formatDateLongBR(iso) {
    if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(String(iso))) return '--';
    const [y, m, d] = String(iso).slice(0, 10).split('-');
    const monthIdx = Math.max(0, Math.min(11, Number(m) - 1));
    return `${Number(d)} de ${MONTH_NAMES_FULL[monthIdx]} de ${y}`;
  }

  function formatCpf(rawCpf) {
    const digits = String(rawCpf || '').replace(/\D/g, '');
    if (digits.length === 11) {
      return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9, 11)}`;
    }
    if (digits.length === 14) {
      return `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12, 14)}`;
    }
    return String(rawCpf || '').trim() || 'Não informado no perfil';
  }

  function getTodayISO(referenceDate) {
    const ref = referenceDate instanceof Date ? referenceDate : new Date();
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).formatToParts(ref);
      const y = parts.find((p) => p.type === 'year')?.value || String(ref.getFullYear());
      const m = parts.find((p) => p.type === 'month')?.value || String(ref.getMonth() + 1).padStart(2, '0');
      const d = parts.find((p) => p.type === 'day')?.value || String(ref.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    } catch {
      return ref.toISOString().slice(0, 10);
    }
  }

  function resolvePeriodRange(options = {}, todayIso) {
    const preset = String(options.periodPreset || 'ytd').toLowerCase();
    const [ty, tm] = todayIso.split('-').map(Number);

    let startDate = `${ty}-01-01`;
    let endDate = todayIso;

    if (preset === 'prev_year') {
      const py = ty - 1;
      startDate = `${py}-01-01`;
      endDate = `${py}-12-31`;
    } else if (preset === 'month') {
      startDate = `${ty}-${String(tm).padStart(2, '0')}-01`;
      endDate = todayIso;
    } else if (preset === '12m') {
      const dt = new Date(Date.UTC(ty, tm - 1, 1));
      dt.setUTCMonth(dt.getUTCMonth() - 11);
      startDate = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-01`;
      endDate = todayIso;
    } else if (preset === 'custom' && options.startDate && options.endDate) {
      startDate = String(options.startDate).slice(0, 10);
      endDate = String(options.endDate).slice(0, 10);
      if (startDate > endDate) {
        const tmp = startDate;
        startDate = endDate;
        endDate = tmp;
      }
    }

    const months = [];
    const [sy, sm] = startDate.slice(0, 7).split('-').map(Number);
    const [ey, em] = endDate.slice(0, 7).split('-').map(Number);
    let cy = sy;
    let cm = sm;
    let guard = 0;
    while ((cy < ey || (cy === ey && cm <= em)) && guard < 60) {
      months.push(`${cy}-${String(cm).padStart(2, '0')}`);
      cm += 1;
      if (cm > 12) {
        cm = 1;
        cy += 1;
      }
      guard += 1;
    }

    const startLabel = months[0]
      ? `${MONTH_NAMES_SHORT[Number(months[0].slice(5, 7)) - 1]}`
      : MONTH_NAMES_SHORT[0];
    const endLabel = months[months.length - 1]
      ? `${MONTH_NAMES_SHORT[Number(months[months.length - 1].slice(5, 7)) - 1]}/${months[months.length - 1].slice(0, 4)}`
      : `${ty}`;

    return {
      preset,
      startDate,
      endDate,
      months,
      monthCount: Math.max(1, months.length),
      shortSpanLabel: months.length === 1 ? endLabel : `${startLabel}–${endLabel}`
    };
  }

  function daysBetweenISO(isoA, isoB) {
    const a = Date.parse(`${String(isoA).slice(0, 10)}T00:00:00Z`);
    const b = Date.parse(`${String(isoB).slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(a) || Number.isNaN(b)) return 999;
    return Math.abs(Math.round((a - b) / 86400000));
  }

  function cleanDescriptionFallback(rawDesc) {
    if (global.FiFlowSelectors?.cleanBankDescription) {
      return global.FiFlowSelectors.cleanBankDescription(rawDesc).cleanName;
    }
    return String(rawDesc || 'Movimentação').trim() || 'Movimentação';
  }

  function mapNaturezaConta(acc) {
    if (acc.tipo === 'cartao' || acc.isCredit) return 'Cartão de Crédito';
    if (acc.tipo === 'poupanca') return 'Poupança';
    if (acc.tipo === 'investimento') return 'Aplicação Financeira';
    return 'Conta Corrente';
  }

  function mapCategoryToExecutiveGroup(tx) {
    const cat = String(tx.cat || tx.categoriaId || 'Outros').trim();
    const desc = String(tx.description || tx.descricao || '');
    for (const grp of EXECUTIVE_GROUPS) {
      if (grp.key === 'outros') continue;
      if (grp.cats.has(cat)) return grp;
    }
    if (/uber|99|combust|posto|ipva|pedag|estacion|localiza|movida|unidas/i.test(desc)) return EXECUTIVE_GROUPS[0];
    if (/escola|mensalidade|colegio|faculdade|curso/i.test(desc)) return EXECUTIVE_GROUPS[1];
    if (/supermerc|atacad|padaria|restaur|ifood|lanch|cafe/i.test(desc)) return EXECUTIVE_GROUPS[2];
    if (/aluguel|energia|equatorial|agua|brk|saneamento|internet|vivo|claro|tim/i.test(desc)) return EXECUTIVE_GROUPS[3];
    if (/hostinger|openai|anthropic|claude|google|adobe|microsoft|aws|vercel|supabase/i.test(desc)) return EXECUTIVE_GROUPS[6];
    if (/farmac|drogaria|hospital|clinic|unimed|saude/i.test(desc)) return EXECUTIVE_GROUPS[8];
    return EXECUTIVE_GROUPS[9];
  }

  function detectNeutralizedPairs(realizedNonTransfer) {
    const neutralizedIds = new Set();
    const candidates = realizedNonTransfer.filter((t) => t && t.valor > 0);
    const byAcc = new Map();

    for (const t of candidates) {
      const k = String(t.contaId || 'default');
      if (!byAcc.has(k)) byAcc.set(k, []);
      byAcc.get(k).push(t);
    }

    let pairsCount = 0;
    let neutralizedTotal = 0;
    const sampleNotes = [];

    for (const list of byAcc.values()) {
      const inflows = list.filter((t) => t.flowType === 'income');
      const outflows = list.filter((t) => t.flowType === 'expense');

      for (const inf of inflows) {
        if (neutralizedIds.has(inf.id)) continue;
        const infDesc = String(inf.description || '').toUpperCase();
        const isExplicitReversal = /ESTORN|DEVOLV|DEVOLUC|REVERS|CANCEL|CHARGEBACK/.test(infDesc);

        const matchOut = outflows.find((out) => {
          if (neutralizedIds.has(out.id)) return false;
          if (Math.abs(out.valor - inf.valor) > 0.01) return false;
          if (daysBetweenISO(inf.data, out.data) > 4) return false;
          if (isExplicitReversal) return true;
          const outDesc = String(out.description || '').toUpperCase();
          if (/ESTORN|DEVOLV|DEVOLUC|REVERS|CANCEL/.test(outDesc)) return true;
          const cleanA = cleanDescriptionFallback(inf.description).toLowerCase();
          const cleanB = cleanDescriptionFallback(out.description).toLowerCase();
          return cleanA && cleanB && (cleanA === cleanB || (infDesc.includes('PIX') && outDesc.includes('PIX') && inf.data === out.data));
        });

        if (matchOut) {
          neutralizedIds.add(inf.id);
          neutralizedIds.add(matchOut.id);
          pairsCount += 1;
          neutralizedTotal = round2(neutralizedTotal + inf.valor);
          if (sampleNotes.length < 3) {
            sampleNotes.push(`${cleanDescriptionFallback(inf.description)} de ${fmtBRL(inf.valor)} em ${formatDateBR(inf.data)}`);
          }
        }
      }
    }

    return { neutralizedIds, pairsCount, neutralizedTotal, sampleNotes };
  }

  function extractSalaryPayerName(txList) {
    for (const t of txList) {
      const desc = String(t.description || '').trim();
      const cnpjMatch = desc.match(/CNPJ\s+(\d{11,16})\b/i);
      if (cnpjMatch) {
        const d = cnpjMatch[1];
        const formattedCnpj = d.length === 14
          ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12, 14)}`
          : d;
        return `Fonte Pagadora (CNPJ ${formattedCnpj})`;
      }
      const clean = cleanDescriptionFallback(desc);
      if (clean && !/^liquido de vencimento$/i.test(clean)) {
        return clean;
      }
    }
    return 'Crédito em Folha de Pagamento';
  }

  function extractPayerFromReimbursement(txList) {
    const counts = new Map();
    for (const t of txList) {
      const clean = cleanDescriptionFallback(t.description);
      if (clean) counts.set(clean, (counts.get(clean) || 0) + 1);
    }
    let best = '';
    let bestCount = 0;
    for (const [k, v] of counts.entries()) {
      if (v > bestCount) {
        best = k;
        bestCount = v;
      }
    }
    return best || 'Verba indenizatória / Reembolsos';
  }

  function buildConsolidatedReportData(rawInput, options = {}) {
    const selectors = global.FiFlowSelectors;
    const rawStore = rawInput?.store || rawInput || {};
    const m = selectors?.buildNormalizedModel
      ? (rawInput?.lancamentos && rawInput?.contas ? rawInput : selectors.buildNormalizedModel(rawInput))
      : { contas: [], lancamentos: [], instituicoes: [], gruposParcela: [] };

    const todayIso = getTodayISO(options.referenceDate);
    const period = resolvePeriodRange(options, todayIso);
    const { startDate, endDate, months, monthCount } = period;

    const userProfile = rawStore?.userProfile || {};
    const rawFullName = `${userProfile.fname || ''} ${userProfile.lname || ''}`.trim()
      || rawStore?._user?.fullName
      || m.titular
      || 'Titular da Conta';
    const titularName = rawFullName.toUpperCase();
    const cpf = formatCpf(userProfile.cpf || m.documento || '');
    const city = String(userProfile.city || '').trim() || 'Brasil';

    const allTxs = Array.isArray(m.lancamentos) ? m.lancamentos : [];
    const contas = Array.isArray(m.contas) ? m.contas : [];

    // 1. Particionamento de lançamentos no período e futuros
    const inPeriodAll = allTxs.filter((t) => t && t.data >= startDate && t.data <= endDate);
    const inPeriodRealized = inPeriodAll.filter((t) => t.status === 'efetivado');
    const futureParcelas = allTxs.filter((t) => t && (t.status === 'previsto' || t.data > endDate));

    let transfersOutTotal = 0;
    let transfersInTotal = 0;
    let investmentsOutTotal = 0;
    const investmentTransfers = [];
    const realizedNonTransfer = [];

    for (const t of inPeriodRealized) {
      const cat = String(t.cat || t.categoriaId || '').trim();
      const isInv = Boolean(t.isInvestment || cat === 'Investimento / Aplicação');
      const isTransf = Boolean(t.isTransfer && !isInv);

      if (isInv) {
        if (t.rawAmount < 0 || t.flowType === 'expense') {
          investmentsOutTotal = round2(investmentsOutTotal + Math.abs(t.rawAmount || t.valor));
          investmentTransfers.push({
            date: t.data,
            amount: round2(Math.abs(t.rawAmount || t.valor)),
            description: cleanDescriptionFallback(t.description)
          });
        }
        continue;
      }
      if (isTransf) {
        if (t.rawAmount < 0) transfersOutTotal = round2(transfersOutTotal + Math.abs(t.rawAmount || t.valor));
        else if (t.rawAmount > 0) transfersInTotal = round2(transfersInTotal + Math.abs(t.rawAmount || t.valor));
        continue;
      }
      realizedNonTransfer.push(t);
    }

    const { neutralizedIds, pairsCount: neutralizedPairsCount, neutralizedTotal, sampleNotes: neutralizedNotes } =
      detectNeutralizedPairs(realizedNonTransfer);

    const effectiveInflows = [];
    const effectiveOutflows = [];
    for (const t of realizedNonTransfer) {
      if (neutralizedIds.has(t.id) || t.excludedFromAnalytics) continue;
      if (t.flowType === 'income') effectiveInflows.push(t);
      else if (t.flowType === 'expense') effectiveOutflows.push(t);
    }

    // 2. Posição Patrimonial na Data-Base (Seção 1)
    const contasSnapshot = contas.map((acc) => {
      const natureza = mapNaturezaConta(acc);
      if (acc.tipo === 'cartao' || acc.isCredit) {
        const fatura = round2(acc.faturaAberta || 0);
        return {
          id: acc.id,
          instituicao: acc.bankLabel || acc.bank || 'Instituição',
          produto: acc.nome || acc.name || 'Cartão de Crédito',
          natureza,
          isCredit: true,
          isInvestmentAccount: false,
          saldo: fatura > 0 ? -fatura : 0
        };
      }
      const postEndDelta = allTxs
        .filter((t) => t.contaId === acc.id && t.status === 'efetivado' && !t.excludeFromBalance && t.data > endDate)
        .reduce((s, t) => s + (Number(t.rawAmount) || 0), 0);
      const saldoDataBase = round2((Number(acc.saldo) || 0) - postEndDelta);
      return {
        id: acc.id,
        instituicao: acc.bankLabel || acc.bank || 'Instituição',
        produto: acc.nome || acc.name || 'Conta Corrente',
        natureza,
        isCredit: false,
        isInvestmentAccount: acc.tipo === 'investimento',
        saldo: saldoDataBase
      };
    });

    const hasExplicitInvestmentAccount = contasSnapshot.some((c) => c.isInvestmentAccount && Math.abs(c.saldo) > 0);
    const extraInvestmentRow = !hasExplicitInvestmentAccount && investmentsOutTotal > 0
      ? {
          id: 'virtual-investment-transfer',
          instituicao: 'Aplicação identificada¹',
          produto: `Aplicação / Investimento (${investmentTransfers[0] ? `PIX de ${formatDateBR(investmentTransfers[0].date)}` : 'no período'})`,
          natureza: 'Aplicação Financeira',
          isCredit: false,
          isInvestmentAccount: true,
          saldo: investmentsOutTotal
        }
      : null;

    const positionRows = extraInvestmentRow ? [...contasSnapshot, extraInvestmentRow] : [...contasSnapshot];
    const saldoLiquidoContasCartoes = round2(
      contasSnapshot.filter((c) => !c.isInvestmentAccount).reduce((s, c) => s + c.saldo, 0)
    );
    const patrimonioFinanceiroIdentificado = round2(
      positionRows.reduce((s, c) => s + c.saldo, 0)
    );

    // 3. Seleção da Conta Corrente Principal & Reconciliação Reversa (Seções 2 e 5.1)
    const checkingAccounts = contasSnapshot.filter((c) => c.natureza === 'Conta Corrente');
    let primaryChecking = null;
    if (checkingAccounts.length > 0) {
      primaryChecking = checkingAccounts
        .map((c) => ({
          acc: c,
          txCount: inPeriodRealized.filter((t) => t.contaId === c.id).length
        }))
        .sort((a, b) => b.txCount - a.txCount || Math.abs(b.acc.saldo) - Math.abs(a.acc.saldo))[0].acc;
    }

    // Classificação das Entradas Efetivas (para Seção 2 e Seção 3)
    const salaryTxs = [];
    const reimbursementTxs = [];
    const otherInflowTxs = [];

    for (const t of effectiveInflows) {
      const cat = String(t.cat || t.categoriaId || '').trim();
      const desc = String(t.description || '').toUpperCase();
      if (cat === 'Reembolso' || /REEMBOLSO/.test(desc)) {
        reimbursementTxs.push(t);
      } else if (cat === 'Salário' || /LIQUIDO DE VENCIMENTO|SALARIO|FOLHA DE PAGAMENTO/.test(desc)) {
        salaryTxs.push(t);
      } else {
        otherInflowTxs.push(t);
      }
    }

    // Separar salário regular mensal vs créditos adicionais de folha
    const salaryByMonth = new Map();
    for (const t of salaryTxs) {
      const ym = String(t.data).slice(0, 7);
      if (!salaryByMonth.has(ym)) salaryByMonth.set(ym, []);
      salaryByMonth.get(ym).push(t);
    }

    const regularSalaries = [];
    const additionalSalaryCredits = [];
    for (const list of salaryByMonth.values()) {
      list.sort((a, b) => String(a.data).localeCompare(String(b.data)));
      const nonBonus = list.filter((t) => !/BONUS|PLR|13|DECIMO|FERIAS|ADICIONAL|PREMIO|COMISSAO/i.test(String(t.description || '')));
      const chosen = nonBonus[0] || list[0];
      if (chosen) regularSalaries.push(chosen);
      for (const item of list) {
        if (item !== chosen) additionalSalaryCredits.push(item);
      }
    }
    regularSalaries.sort((a, b) => String(a.data).localeCompare(String(b.data)));

    const yieldTxs = [];
    const extraordinaryInflows = [];
    const regularOtherInflows = [];
    const nonExtraAvgBase = otherInflowTxs.reduce((s, t) => s + t.valor, 0) / monthCount;

    for (const t of otherInflowTxs) {
      const desc = String(t.description || '').toUpperCase();
      const isFgtsOrIndemnity = /FGTS|RESCIS|SAQUE EXTRA|RESTITUIC/.test(desc);
      const isSpike = t.valor >= 5000 && t.valor >= Math.max(3000, nonExtraAvgBase * 2.5);
      if (t.isYield) {
        yieldTxs.push(t);
      } else if (isFgtsOrIndemnity || isSpike) {
        extraordinaryInflows.push(t);
      } else {
        regularOtherInflows.push(t);
      }
    }

    // Map mensal (Seção 2)
    const monthlyMap = new Map();
    for (const ym of months) {
      monthlyMap.set(ym, {
        ym,
        salarioLiquido: 0,
        reembolsosCorp: 0,
        outrasEntradas: 0,
        totalEntradas: 0,
        totalSaidas: 0,
        saldoMensal: 0,
        primaryDelta: 0,
        saldoCCFim: 0
      });
    }

    for (const t of salaryTxs) {
      const row = monthlyMap.get(String(t.data).slice(0, 7));
      if (row) row.salarioLiquido = round2(row.salarioLiquido + t.valor);
    }
    for (const t of reimbursementTxs) {
      const row = monthlyMap.get(String(t.data).slice(0, 7));
      if (row) row.reembolsosCorp = round2(row.reembolsosCorp + t.valor);
    }
    for (const t of otherInflowTxs) {
      const row = monthlyMap.get(String(t.data).slice(0, 7));
      if (row) row.outrasEntradas = round2(row.outrasEntradas + t.valor);
    }
    for (const t of effectiveOutflows) {
      const row = monthlyMap.get(String(t.data).slice(0, 7));
      if (row) row.totalSaidas = round2(row.totalSaidas + t.valor);
    }

    // Movimentação bruta da conta corrente principal para reconciliação reversa exata
    let primaryCredits = 0;
    let primaryExpenseDebits = 0;
    let primaryTransfersOut = 0;
    let primaryInvestmentsOut = 0;

    if (primaryChecking) {
      const primaryTxs = inPeriodRealized.filter((t) => t.contaId === primaryChecking.id && !t.excludeFromBalance);
      for (const t of primaryTxs) {
        const raw = Number(t.rawAmount) || 0;
        const mRow = monthlyMap.get(String(t.data).slice(0, 7));
        if (mRow) mRow.primaryDelta = round2(mRow.primaryDelta + raw);

        const cat = String(t.cat || t.categoriaId || '').trim();
        const isInv = Boolean(t.isInvestment || cat === 'Investimento / Aplicação');
        const isTransf = Boolean(t.isTransfer && !isInv);
        if (raw >= 0) {
          primaryCredits = round2(primaryCredits + raw);
        } else if (isInv) {
          primaryInvestmentsOut = round2(primaryInvestmentsOut + Math.abs(raw));
        } else if (isTransf) {
          primaryTransfersOut = round2(primaryTransfersOut + Math.abs(raw));
        } else {
          primaryExpenseDebits = round2(primaryExpenseDebits + Math.abs(raw));
        }
      }
    }

    const monthlyRows = Array.from(monthlyMap.values());
    let runningClosing = primaryChecking ? round2(primaryChecking.saldo) : 0;
    for (let i = monthlyRows.length - 1; i >= 0; i -= 1) {
      const r = monthlyRows[i];
      r.totalEntradas = round2(r.salarioLiquido + r.reembolsosCorp + r.outrasEntradas);
      r.saldoMensal = round2(r.totalEntradas - r.totalSaidas);
      r.saldoCCFim = round2(runningClosing);
      runningClosing = round2(runningClosing - r.primaryDelta);
    }
    const primaryOpeningBalance = round2(runningClosing);
    const primaryClosingBalance = primaryChecking ? round2(primaryChecking.saldo) : 0;

    const totalEntradas = round2(monthlyRows.reduce((s, r) => s + r.totalEntradas, 0));
    const totalSaidas = round2(monthlyRows.reduce((s, r) => s + r.totalSaidas, 0));
    const totalSalarioCol = round2(monthlyRows.reduce((s, r) => s + r.salarioLiquido, 0));
    const totalReembolsosCol = round2(monthlyRows.reduce((s, r) => s + r.reembolsosCorp, 0));
    const totalOutrasCol = round2(monthlyRows.reduce((s, r) => s + r.outrasEntradas, 0));
    const fluxoLiquido = round2(totalEntradas - totalSaidas);

    // 4. Composição das Entradas Efetivas (Seção 3)
    const inflowBreakdown = [];
    if (regularSalaries.length > 0) {
      const tot = round2(regularSalaries.reduce((s, t) => s + t.valor, 0));
      inflowBreakdown.push({
        origem: 'Salário Líquido Mensal',
        descricao: `${extractSalaryPayerName(regularSalaries)} — créditos regulares`,
        qtd: regularSalaries.length,
        total: tot,
        particPct: totalEntradas > 0 ? round2((tot / totalEntradas) * 100) : 0
      });
    }
    if (additionalSalaryCredits.length > 0) {
      const tot = round2(additionalSalaryCredits.reduce((s, t) => s + t.valor, 0));
      const datesList = additionalSalaryCredits.slice(0, 4).map((t) => formatDateBR(t.data)).join(', ');
      inflowBreakdown.push({
        origem: 'Créditos Adicionais de Folha',
        descricao: `${extractSalaryPayerName(additionalSalaryCredits)} — ${datesList}${additionalSalaryCredits.length > 4 ? '...' : ''}`,
        qtd: additionalSalaryCredits.length,
        total: tot,
        particPct: totalEntradas > 0 ? round2((tot / totalEntradas) * 100) : 0
      });
    }
    if (reimbursementTxs.length > 0) {
      const tot = round2(reimbursementTxs.reduce((s, t) => s + t.valor, 0));
      inflowBreakdown.push({
        origem: 'Reembolso de Despesas Corporativas',
        descricao: `${extractPayerFromReimbursement(reimbursementTxs)} (verba indenizatória)`,
        qtd: reimbursementTxs.length,
        total: tot,
        particPct: totalEntradas > 0 ? round2((tot / totalEntradas) * 100) : 0
      });
    }
    if (extraordinaryInflows.length > 0) {
      const tot = round2(extraordinaryInflows.reduce((s, t) => s + t.valor, 0));
      const descSample = extraordinaryInflows.slice(0, 2).map((t) => `${cleanDescriptionFallback(t.description)} (${formatDateBR(t.data)})`).join('; ');
      inflowBreakdown.push({
        origem: 'Eventos Extraordinários / Resgates',
        descricao: descSample,
        qtd: extraordinaryInflows.length,
        total: tot,
        particPct: totalEntradas > 0 ? round2((tot / totalEntradas) * 100) : 0
      });
    }
    const miscInflows = [...yieldTxs, ...regularOtherInflows];
    if (miscInflows.length > 0) {
      const totYield = round2(yieldTxs.reduce((s, t) => s + t.valor, 0));
      const totPix = round2(regularOtherInflows.reduce((s, t) => s + t.valor, 0));
      const tot = round2(totYield + totPix);
      const descParts = [];
      if (totYield > 0) descParts.push(`Remuneração de aplicação automática (${fmtBRL(totYield)})`);
      if (totPix > 0) descParts.push(`PIX e créditos de terceiros (${fmtBRL(totPix)})`);
      inflowBreakdown.push({
        origem: 'Rendimentos e PIX Recebidos',
        descricao: descParts.join(' e ') || 'Outros créditos identificados',
        qtd: miscInflows.length,
        total: tot,
        particPct: totalEntradas > 0 ? round2((tot / totalEntradas) * 100) : 0
      });
    }

    const totalExtraordinaryInflows = round2(extraordinaryInflows.reduce((s, t) => s + t.valor, 0));
    const rendaLiquidaSemReembExtra = round2(totalEntradas - totalReembolsosCol - totalExtraordinaryInflows);
    const totalRegularSalaries = round2(regularSalaries.reduce((s, t) => s + t.valor, 0));
    const lastRegularSalary = regularSalaries[regularSalaries.length - 1] || null;

    // 5. Composição das Saídas Efetivas por Grupo (Seção 4)
    const extraordinaryOutflows = [];
    const regularOutflows = [];

    for (const t of effectiveOutflows) {
      if (totalSaidas > 0 && t.valor >= 10000 && t.valor >= totalSaidas * 0.15) {
        extraordinaryOutflows.push(t);
      } else {
        regularOutflows.push(t);
      }
    }

    const groupedOutflows = [];
    if (extraordinaryOutflows.length > 0) {
      const tot = round2(extraordinaryOutflows.reduce((s, t) => s + t.valor, 0));
      const firstEx = extraordinaryOutflows[0];
      groupedOutflows.push({
        key: 'extraordinario',
        label: extraordinaryOutflows.length === 1
          ? cleanDescriptionFallback(firstEx.description)
          : 'Saídas Extraordinárias de Alto Valor',
        subtitle: extraordinaryOutflows.length === 1
          ? `${firstEx.bankName || 'Instituição'} — ${formatDateBR(firstEx.data)}`
          : `${extraordinaryOutflows.length} pagamentos pontuais de alto valor`,
        count: extraordinaryOutflows.length,
        total: tot,
        avgMonth: round2(tot / monthCount),
        pctTotal: totalSaidas > 0 ? round2((tot / totalSaidas) * 100) : 0,
        isExtraordinary: true
      });
    }

    const execMap = new Map();
    for (const g of EXECUTIVE_GROUPS) {
      execMap.set(g.key, {
        key: g.key,
        label: g.label,
        subtitle: g.subtitle,
        count: 0,
        total: 0,
        avgMonth: 0,
        pctTotal: 0,
        isExtraordinary: false
      });
    }

    for (const t of regularOutflows) {
      const grp = mapCategoryToExecutiveGroup(t);
      const bucket = execMap.get(grp.key);
      bucket.count += 1;
      bucket.total = round2(bucket.total + t.valor);
    }

    const sortedExec = Array.from(execMap.values())
      .filter((b) => b.count > 0)
      .map((b) => ({
        ...b,
        avgMonth: round2(b.total / monthCount),
        pctTotal: totalSaidas > 0 ? round2((b.total / totalSaidas) * 100) : 0
      }))
      .sort((a, b) => b.total - a.total);

    const outflowGroups = [...groupedOutflows, ...sortedExec].map((g, idx) => ({
      ...g,
      rank: idx + 1
    }));

    // 6. Indicadores e Conciliações (Seção 5)
    const totalExtraordinaryOutflows = round2(extraordinaryOutflows.reduce((s, t) => s + t.valor, 0));
    const ordinaryOutflowsTotal = round2(totalSaidas - totalExtraordinaryOutflows);
    const recurringInflowsTotal = round2(totalEntradas - totalExtraordinaryInflows);
    const recurringNetResult = round2(recurringInflowsTotal - ordinaryOutflowsTotal);

    const essentialKeys = new Set(['educacao', 'alimentacao', 'moradia', 'saude']);
    const essentialGroups = outflowGroups.filter((g) => essentialKeys.has(g.key));
    const essentialMonthlyTotal = round2(essentialGroups.reduce((s, g) => s + g.avgMonth, 0));
    const avgRegularSalary = regularSalaries.length > 0 ? round2(totalRegularSalaries / regularSalaries.length) : 0;
    const essentialPctLastSalary = lastRegularSalary && lastRegularSalary.valor > 0
      ? round2((essentialMonthlyTotal / lastRegularSalary.valor) * 100)
      : 0;
    const essentialPctAvgSalary = avgRegularSalary > 0
      ? round2((essentialMonthlyTotal / avgRegularSalary) * 100)
      : 0;

    const mobilityGroup = outflowGroups.find((g) => g.key === 'transporte') || null;
    const futureExcludedTotal = round2(futureParcelas.reduce((s, t) => s + t.valor, 0));
    const openBillsTotal = round2(contasSnapshot.filter((c) => c.isCredit && c.saldo < 0).reduce((s, c) => s + Math.abs(c.saldo), 0));

    const futureDates = futureParcelas.map((t) => String(t.data)).filter(Boolean).sort();
    const futureSpanText = futureDates.length > 0
      ? `${futureDates[0].slice(5, 7)}/${futureDates[0].slice(0, 4)} a ${futureDates[futureDates.length - 1].slice(5, 7)}/${futureDates[futureDates.length - 1].slice(0, 4)}`
      : '';

    // Lista única de instituições para campo Fontes
    const connectedNames = Array.from(new Set(contas.map((c) => c.bankLabel || c.bank).filter(Boolean)));
    const endDateIso = endDate;
    const endDateBR = formatDateBR(endDateIso);
    const startDateBR = formatDateBR(startDate);

    // Notas Metodológicas dinâmicas
    const methodologicalNotes = [];
    if (transfersOutTotal > 0 || transfersInTotal > 0) {
      const diff = round2(transfersOutTotal - transfersInTotal);
      methodologicalNotes.push(
        `(${methodologicalNotes.length + 1}) Transferências entre contas de mesma titularidade e pagamentos de fatura foram eliminados para evitar dupla contagem (${fmtBRL(transfersOutTotal)} em saídas e ${fmtBRL(transfersInTotal)} em contrapartidas identificadas${Math.abs(diff) > 0.01 ? `; diferença líquida de ${fmtBRL(diff)} referente a faturas ou contas não vinculadas` : ''}).`
      );
    }
    if (investmentsOutTotal > 0) {
      methodologicalNotes.push(
        `(${methodologicalNotes.length + 1}) ¹Os ${fmtBRL(investmentsOutTotal)} enviados para conta/aplicação financeira foram tratados como movimentação patrimonial; eventuais rendimentos posteriores não importados não constam das fontes.`
      );
    }
    if (neutralizedPairsCount > 0) {
      methodologicalNotes.push(
        `(${methodologicalNotes.length + 1}) ${neutralizedPairsCount} ${neutralizedPairsCount === 1 ? 'par de lançamento que se anula' : 'pares de lançamentos que se anulam'} (estornos/devoluções totalizando ${fmtBRL(neutralizedTotal)}) ${neutralizedPairsCount === 1 ? 'foi neutralizado' : 'foram neutralizados'}${neutralizedNotes.length ? ` (${neutralizedNotes.join('; ')})` : ''}.`
      );
    }
    if (futureParcelas.length > 0) {
      methodologicalNotes.push(
        `(${methodologicalNotes.length + 1}) Excluídas ${futureParcelas.length} parcelas futuras (${futureSpanText}) totalizando ${fmtBRL(futureExcludedTotal)}.`
      );
    }
    methodologicalNotes.push(
      `(${methodologicalNotes.length + 1}) Lançamentos conciliados automaticamente pela base do FiFlow (${connectedNames.join(', ') || 'contas cadastradas'}) até a data-base ${endDateBR}.`
    );

    const reconciliationBalanceCheck = primaryChecking
      ? round2(primaryOpeningBalance + primaryCredits - primaryExpenseDebits - primaryTransfersOut - primaryInvestmentsOut - primaryClosingBalance)
      : 0;

    return {
      period: {
        ...period,
        startDateBR,
        endDateBR,
        dataBaseLong: formatDateLongBR(endDateIso)
      },
      meta: {
        titularName,
        cpf,
        city,
        finalidade: 'Demonstrativo Contábil e Conciliação Financeira',
        dataBaseLong: formatDateLongBR(endDateIso),
        sourcesText: `Base FiFlow em ${endDateBR}: ${connectedNames.join(', ') || 'Contas pessoais'} — ${inPeriodRealized.length.toLocaleString('pt-BR')} lançamentos realizados no período (${effectiveOutflows.length.toLocaleString('pt-BR')} saídas e ${effectiveInflows.length.toLocaleString('pt-BR')} entradas efetivas após saneamento).`
      },
      executiveSummary: {
        totalEntradas,
        totalSaidas,
        fluxoLiquido,
        primaryCheckingName: primaryChecking ? primaryChecking.produto : 'Conta Corrente Principal',
        primaryOpeningBalance,
        saldoLiquidoContasCartoes,
        investmentsOutTotal,
        extraordinaryOutflow: extraordinaryOutflows[0] || null,
        futureExcludedTotal,
        futureParcelasCount: futureParcelas.length
      },
      section1: {
        rows: positionRows,
        saldoLiquidoContasCartoes,
        patrimonioFinanceiroIdentificado,
        notes: methodologicalNotes
      },
      section2: {
        rows: monthlyRows,
        primaryCheckingName: primaryChecking ? primaryChecking.instituicao : 'Principal',
        totals: {
          salarioLiquido: totalSalarioCol,
          reembolsosCorp: totalReembolsosCol,
          outrasEntradas: totalOutrasCol,
          totalEntradas,
          totalSaidas,
          saldoMensal: fluxoLiquido
        },
        averages: {
          salarioLiquido: round2(totalSalarioCol / monthCount),
          reembolsosCorp: round2(totalReembolsosCol / monthCount),
          outrasEntradas: round2(totalOutrasCol / monthCount),
          totalEntradas: round2(totalEntradas / monthCount),
          totalSaidas: round2(totalSaidas / monthCount),
          saldoMensal: round2(fluxoLiquido / monthCount)
        },
        primaryOpeningBalance,
        footnote: `*Valores em R$. Período apurado de ${startDateBR} a ${endDateBR}.${primaryChecking ? ` Saldo de ${primaryChecking.produto} em ${startDateBR}: ${fmtBRL(primaryOpeningBalance)}.` : ''}`
      },
      section3: {
        rows: inflowBreakdown,
        totalCount: effectiveInflows.length,
        totalEntradas,
        rendaLiquidaSemReembExtra,
        rendaLiquidaMedia: round2(rendaLiquidaSemReembExtra / monthCount),
        totalReembolsosCol,
        totalExtraordinaryInflows,
        totalRegularSalaries,
        avgRegularSalary,
        lastRegularSalary: lastRegularSalary ? { date: formatDateBR(lastRegularSalary.data), amount: lastRegularSalary.valor } : null
      },
      section4: {
        rows: outflowGroups,
        totalCount: effectiveOutflows.length,
        totalSaidas,
        avgMonthTotal: round2(totalSaidas / monthCount)
      },
      section5: {
        primaryChecking,
        reconciliation: {
          openingBalance: primaryOpeningBalance,
          credits: primaryCredits,
          expenseDebits: primaryExpenseDebits,
          transfersOut: primaryTransfersOut,
          investmentsOut: primaryInvestmentsOut,
          closingBalance: primaryClosingBalance,
          diffCheck: reconciliationBalanceCheck
        },
        indicators: {
          extraordinaryOutflows,
          extraordinaryInflows,
          ordinaryOutflowsTotal,
          ordinaryOutflowsAvg: round2(ordinaryOutflowsTotal / monthCount),
          recurringInflowsTotal,
          recurringInflowsAvg: round2(recurringInflowsTotal / monthCount),
          recurringNetResult,
          recurringNetAvg: round2(recurringNetResult / monthCount),
          futureParcelasCount: futureParcelas.length,
          futureExcludedTotal,
          futureSpanText,
          openBillsTotal,
          essentialGroups,
          essentialMonthlyTotal,
          essentialPctLastSalary,
          essentialPctAvgSalary,
          lastRegularSalaryAmount: lastRegularSalary ? lastRegularSalary.valor : 0,
          mobilityMonthlyAvg: mobilityGroup ? mobilityGroup.avgMonth : 0,
          reimbursementsTotal: totalReembolsosCol
        }
      },
      scopeFootnote: `Escopo: este demonstrativo abrange exclusivamente as contas e cartões relacionados no item 1 (${connectedNames.join(', ') || 'contas cadastradas'}). Não integram a apuração bens não financeiros, eventuais contas externas não conectadas ao FiFlow nem lançamentos posteriores à data-base (${endDateBR}).`
    };
  }

  function getReportStyles(standalone, periodSpanText = '') {
    const safePeriod = String(periodSpanText || '').replace(/"/g, '\\"');
    return `
      ${standalone ? `
      @page {
        size: A4 portrait;
        margin: 15mm 14mm 17mm 14mm;
        @bottom-left {
          content: "Relatório Consolidado de Entradas, Saídas e Saldo | Período: ${safePeriod}";
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif;
          font-size: 7.5pt;
          color: #64748B;
          border-top: 0.5pt solid #CBD5E1;
          padding-top: 4pt;
          white-space: nowrap;
        }
        @bottom-right {
          content: "Página " counter(page);
          font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Arial, sans-serif;
          font-size: 7.5pt;
          color: #64748B;
          border-top: 0.5pt solid #CBD5E1;
          padding-top: 4pt;
          white-space: nowrap;
        }
      }
      html, body {
        margin: 0;
        padding: 0;
        background: #FFFFFF;
        color: #1E293B;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      ` : ''}
      .cr-sheet {
        font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif;
        color: #1E293B;
        background: #FFFFFF;
        font-size: 9.2pt;
        line-height: 1.45;
        font-variant-numeric: tabular-nums;
        box-sizing: border-box;
        ${standalone ? 'width: 100%; padding: 0;' : 'max-width: 794px; margin: 0 auto; padding: 38px 42px; border: 1px solid #CBD5E1; box-shadow: 0 12px 32px rgba(15, 23, 42, 0.14);'}
      }
      .cr-sheet *, .cr-sheet *::before, .cr-sheet *::after {
        box-sizing: border-box;
      }
      .cr-overline {
        font-size: 8.2pt;
        font-weight: 700;
        letter-spacing: 0.11em;
        text-transform: uppercase;
        color: #1B2A4A;
        margin: 0 0 4px 0;
      }
      .cr-main-title {
        font-family: Georgia, 'Times New Roman', Times, serif;
        font-size: 20.5pt;
        font-weight: 700;
        line-height: 1.15;
        color: #0F172A;
        margin: 0 0 5px 0;
      }
      .cr-subtitle {
        font-size: 9.6pt;
        color: #475569;
        margin: 0 0 12px 0;
      }
      .cr-top-rule {
        border: 0;
        border-top: 2px solid #1B2A4A;
        margin: 0 0 14px 0;
      }
      .cr-meta-table {
        width: 100%;
        border-collapse: collapse;
        margin-bottom: 16px;
        font-size: 8.5pt;
        border: 1px solid #CBD5E1;
      }
      .cr-meta-table td {
        border: 1px solid #D6DCE5;
        padding: 5px 8px;
        vertical-align: top;
      }
      .cr-meta-label {
        background-color: #F3F5F8;
        color: #1B2A4A;
        font-weight: 700;
        width: 12%;
        white-space: nowrap;
      }
      .cr-meta-value {
        background-color: #FFFFFF;
        color: #0F172A;
      }
      .cr-callout {
        background-color: #F3F5F8;
        border-left: 3.5px solid #1B2A4A;
        padding: 11px 14px;
        margin-bottom: 18px;
        break-inside: avoid;
      }
      .cr-callout-title {
        font-size: 8.8pt;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        color: #1B2A4A;
        margin: 0 0 6px 0;
      }
      .cr-callout-body {
        font-family: Georgia, 'Times New Roman', Times, serif;
        font-size: 9.4pt;
        line-height: 1.48;
        color: #1E293B;
        margin: 0;
      }
      .cr-section-head {
        font-size: 10.6pt;
        font-weight: 700;
        text-transform: uppercase;
        color: #1B2A4A;
        margin: 18px 0 8px 0;
        letter-spacing: 0.015em;
        break-after: avoid;
      }
      .cr-sub-head {
        font-size: 9.6pt;
        font-weight: 700;
        color: #0F172A;
        margin: 10px 0 7px 0;
        break-after: avoid;
      }
      .cr-table {
        width: 100%;
        border-collapse: collapse;
        margin-bottom: 8px;
        font-size: 8.3pt;
      }
      .cr-table thead {
        display: table-header-group;
      }
      .cr-table tr {
        break-inside: avoid;
      }
      .cr-table thead th {
        background-color: #1B2A4A;
        color: #FFFFFF;
        font-weight: 700;
        padding: 6px 7px;
        text-align: left;
        border: 1px solid #1B2A4A;
        vertical-align: middle;
      }
      .cr-table thead th.num,
      .cr-table tbody td.num {
        text-align: right;
        white-space: nowrap;
      }
      .cr-table thead th.ctr,
      .cr-table tbody td.ctr {
        text-align: center;
      }
      .cr-table tbody td {
        padding: 5.5px 7px;
        border-bottom: 1px solid #E2E8F0;
        vertical-align: top;
        color: #1E293B;
      }
      .cr-table tbody tr.cr-row-alt td {
        background-color: #FAFBFD;
      }
      .cr-table tbody tr.cr-row-total td {
        background-color: #F3F5F8;
        font-weight: 700;
        color: #0F172A;
        border-top: 1.2px solid #94A3B8;
        border-bottom: 1.2px solid #94A3B8;
      }
      .cr-table tbody tr.cr-row-avg td {
        background-color: #F8FAFC;
        font-weight: 700;
        color: #1E293B;
        border-bottom: 1.4px solid #94A3B8;
      }
      .cr-pos { color: #15803D !important; font-weight: 600; }
      .cr-neg { color: #C62828 !important; font-weight: 600; }
      .cr-muted { color: #475569; }
      .cr-notes {
        font-size: 7.7pt;
        line-height: 1.42;
        color: #475569;
        margin: 6px 0 14px 0;
        text-align: justify;
      }
      .cr-narrative {
        font-family: Georgia, 'Times New Roman', Times, serif;
        font-size: 9.2pt;
        line-height: 1.48;
        color: #1E293B;
        margin: 8px 0 16px 0;
      }
      .cr-bullets {
        margin: 10px 0 14px 18px;
        padding: 0;
        font-family: Georgia, 'Times New Roman', Times, serif;
        font-size: 9.1pt;
        line-height: 1.5;
        color: #1E293B;
      }
      .cr-bullets li {
        margin-bottom: 7px;
        break-inside: avoid;
      }
      .cr-scope {
        font-size: 7.8pt;
        line-height: 1.42;
        color: #475569;
        margin: 14px 0 16px 0;
        break-inside: avoid;
      }
      .cr-signature {
        margin-top: 14px;
        break-inside: avoid;
      }
      .cr-city-date {
        font-family: Georgia, 'Times New Roman', Times, serif;
        font-size: 9.4pt;
        color: #0F172A;
        margin: 0 0 28px 0;
      }
      .cr-sig-line {
        width: 340px;
        max-width: 100%;
        border-top: 1px solid #334155;
        padding-top: 6px;
      }
      .cr-sig-name {
        font-family: Georgia, 'Times New Roman', Times, serif;
        font-size: 9.4pt;
        font-weight: 700;
        color: #0F172A;
        margin: 0;
      }
      .cr-sig-cpf {
        font-family: Georgia, 'Times New Roman', Times, serif;
        font-size: 9pt;
        color: #334155;
        margin: 2px 0 0 0;
      }
      .cr-preview-footer {
        margin-top: 28px;
        padding-top: 8px;
        border-top: 1px solid #CBD5E1;
        display: flex;
        justify-content: space-between;
        font-size: 7.8pt;
        color: #64748B;
      }
      @media print {
        .cr-preview-footer {
          display: none !important;
        }
      }
    `;
  }

  function valueClass(val) {
    const n = round2(val);
    if (n > 0.005) return 'cr-pos';
    if (n < -0.005) return 'cr-neg';
    return '';
  }

  function renderConsolidatedReportHTML(report, { standalone = false } = {}) {
    const { period, meta, executiveSummary: ex, section1: s1, section2: s2, section3: s3, section4: s4, section5: s5, scopeFootnote } = report;
    const periodSpanText = `${period.startDateBR} a ${period.endDateBR}`;

    const exFlowWord = ex.fluxoLiquido >= 0 ? 'superávit líquido' : 'fluxo líquido negativo';
    const exExtraSentence = ex.extraordinaryOutflow
      ? ` O maior desembolso isolado foi ${cleanDescriptionFallback(ex.extraordinaryOutflow.description)} em ${formatDateBR(ex.extraordinaryOutflow.data)} (<strong>${fmtBRL(ex.extraordinaryOutflow.valor)}</strong>), coberto pelo saldo inicial de <strong>${fmtBRL(ex.primaryOpeningBalance)}</strong> em ${escapeHtml(ex.primaryCheckingName)} (${period.startDateBR}).`
      : ` A conta principal (${escapeHtml(ex.primaryCheckingName)}) iniciou o período em ${period.startDateBR} com saldo de <strong>${fmtBRL(ex.primaryOpeningBalance)}</strong>.`;

    const section1RowsHtml = s1.rows.length === 0
      ? `<tr><td colspan="4" class="ctr cr-muted">Nenhuma conta ou produto financeiro cadastrado na data-base.</td></tr>`
      : s1.rows.map((r, i) => `
          <tr class="${i % 2 === 1 ? 'cr-row-alt' : ''}">
            <td>${escapeHtml(r.instituicao)}</td>
            <td>${escapeHtml(r.produto)}</td>
            <td>${escapeHtml(r.natureza)}</td>
            <td class="num ${valueClass(r.saldo)}">${fmtSignedNum(r.saldo)}</td>
          </tr>
        `).join('');

    const section2RowsHtml = s2.rows.map((r, i) => `
      <tr class="${i % 2 === 1 ? 'cr-row-alt' : ''}">
        <td style="white-space: nowrap;">${escapeHtml(r.ym)}${i === s2.rows.length - 1 ? '*' : ''}</td>
        <td class="num">${fmtNum(r.salarioLiquido)}</td>
        <td class="num">${fmtNum(r.reembolsosCorp)}</td>
        <td class="num">${fmtNum(r.outrasEntradas)}</td>
        <td class="num"><strong>${fmtNum(r.totalEntradas)}</strong></td>
        <td class="num cr-neg">${r.totalSaidas > 0 ? `-${fmtNum(r.totalSaidas)}` : '0,00'}</td>
        <td class="num ${valueClass(r.saldoMensal)}">${fmtSignedNum(r.saldoMensal)}</td>
        <td class="num">${fmtNum(r.saldoCCFim)}</td>
      </tr>
    `).join('');

    const section3RowsHtml = s3.rows.length === 0
      ? `<tr><td colspan="5" class="ctr cr-muted">Nenhuma entrada efetiva registrada no período selecionado.</td></tr>`
      : s3.rows.map((r, i) => `
          <tr class="${i % 2 === 1 ? 'cr-row-alt' : ''}">
            <td><strong>${escapeHtml(r.origem)}</strong></td>
            <td>${escapeHtml(r.descricao)}</td>
            <td class="num">${r.qtd.toLocaleString('pt-BR')}</td>
            <td class="num">${fmtNum(r.total)}</td>
            <td class="num">${fmtPct(r.particPct)}</td>
          </tr>
        `).join('');

    const section4RowsHtml = s4.rows.length === 0
      ? `<tr><td colspan="5" class="ctr cr-muted">Nenhuma saída efetiva registrada no período selecionado.</td></tr>`
      : s4.rows.map((r, i) => `
          <tr class="${i % 2 === 1 ? 'cr-row-alt' : ''}">
            <td><strong>${r.rank}. ${escapeHtml(r.label)}</strong> <span class="cr-muted">(${escapeHtml(r.subtitle)})</span></td>
            <td class="num">${r.count.toLocaleString('pt-BR')}</td>
            <td class="num cr-neg">-${fmtNum(r.total)}</td>
            <td class="num cr-neg">-${fmtNum(r.avgMonth)}</td>
            <td class="num">${fmtPct(r.pctTotal)}</td>
          </tr>
        `).join('');

    const rec = s5.reconciliation;
    const ind = s5.indicators;
    const checkingTitle = s5.primaryChecking
      ? `${s5.primaryChecking.produto} (${periodSpanText})`
      : `Conta Corrente Principal (${periodSpanText})`;

    const recBullets = [];
    if (ind.futureParcelasCount > 0 || ind.openBillsTotal > 0) {
      const parts = [];
      if (ind.futureParcelasCount > 0) {
        parts.push(`${ind.futureParcelasCount} parcelas futuras previstas (${ind.futureSpanText || 'a vencer'}) somando <strong>${fmtBRL(ind.futureExcludedTotal)}</strong>`);
      }
      if (ind.openBillsTotal > 0) {
        parts.push(`faturas de cartão de crédito em aberto totalizando <strong>${fmtBRL(ind.openBillsTotal)}</strong>`);
      }
      recBullets.push(`<li><strong>Passivo Vincendo e Parcelamentos:</strong> constam ${parts.join(' e ')}.</li>`);
    }

    const expurgatedNotes = [];
    if (ind.extraordinaryOutflows.length > 0) {
      expurgatedNotes.push(`saídas extraordinárias de ${fmtBRL(ind.extraordinaryOutflows.reduce((s, x) => s + x.valor, 0))}`);
    }
    if (ind.extraordinaryInflows.length > 0) {
      expurgatedNotes.push(`entradas extraordinárias de ${fmtBRL(ind.extraordinaryInflows.reduce((s, x) => s + x.valor, 0))}`);
    }
    const recWord = ind.recurringNetResult >= 0 ? 'superávit recorrente' : 'déficit recorrente';
    recBullets.push(
      `<li><strong>Resultado Recorrente:</strong> ${expurgatedNotes.length ? `expurgados os eventos extraordinários (${expurgatedNotes.join(' e ')}), ` : ''}as saídas ordinárias somaram <strong>${fmtBRL(ind.ordinaryOutflowsTotal)}</strong> (média de ${fmtBRL(ind.ordinaryOutflowsAvg)}/mês) e as entradas recorrentes <strong>${fmtBRL(ind.recurringInflowsTotal)}</strong> (média de ${fmtBRL(ind.recurringInflowsAvg)}/mês), resultando em <strong>${recWord} de ${fmtBRL(Math.abs(ind.recurringNetResult))}</strong> (média de ${fmtBRL(Math.abs(ind.recurringNetAvg))}/mês).</li>`
    );

    if (ind.essentialGroups.length > 0) {
      const grpText = ind.essentialGroups.map((g) => `${g.label} (${fmtBRL(g.avgMonth)}/mês)`).join(', ');
      const pctText = ind.lastRegularSalaryAmount > 0
        ? `, equivalentes a <strong>${fmtPct(ind.essentialPctLastSalary)}</strong> do último salário líquido regular (${fmtBRL(ind.lastRegularSalaryAmount)}) e ${fmtPct(ind.essentialPctAvgSalary)} da média salarial regular`
        : '';
      recBullets.push(
        `<li><strong>Peso das Despesas Essenciais:</strong> ${escapeHtml(grpText)} somam <strong>${fmtBRL(ind.essentialMonthlyTotal)}/mês</strong>${pctText}.${ind.mobilityMonthlyAvg > 0 ? ` A mobilidade representa ${fmtBRL(ind.mobilityMonthlyAvg)}/mês${ind.reimbursementsTotal > 0 ? ', parcialmente compensada por reembolsos' : ''}.` : ''}</li>`
      );
    }

    const bodyHtml = `
      <div class="cr-sheet" data-period="${escapeHtml(periodSpanText)}">
        <p class="cr-overline">DEMONSTRATIVO CONTÁBIL-FINANCEIRO · PESSOA FÍSICA</p>
        <h1 class="cr-main-title">Relatório Consolidado de Entradas, Saídas e Saldo</h1>
        <p class="cr-subtitle">Fluxo de Caixa, Conciliação Bancária e Posição Patrimonial — Período de ${escapeHtml(periodSpanText)}</p>
        <hr class="cr-top-rule" />

        <table class="cr-meta-table">
          <tbody>
            <tr>
              <td class="cr-meta-label">Titular:</td>
              <td class="cr-meta-value" style="width: 44%;"><strong>${escapeHtml(meta.titularName)}</strong></td>
              <td class="cr-meta-label">CPF:</td>
              <td class="cr-meta-value" style="width: 32%;">${escapeHtml(meta.cpf)}</td>
            </tr>
            <tr>
              <td class="cr-meta-label">Finalidade:</td>
              <td class="cr-meta-value">${escapeHtml(meta.finalidade)}</td>
              <td class="cr-meta-label">Data-Base:</td>
              <td class="cr-meta-value">${escapeHtml(meta.dataBaseLong)}</td>
            </tr>
            <tr>
              <td class="cr-meta-label">Fontes:</td>
              <td class="cr-meta-value" colspan="3">${escapeHtml(meta.sourcesText)}</td>
            </tr>
          </tbody>
        </table>

        <div class="cr-callout">
          <p class="cr-callout-title">SÍNTESE EXECUTIVA (${escapeHtml(period.shortSpanLabel)})</p>
          <p class="cr-callout-body">
            No período, as <strong>entradas efetivas somaram ${fmtBRL(ex.totalEntradas)}</strong> e as <strong>saídas efetivas ${fmtBRL(ex.totalSaidas)}</strong>, resultando em <strong>${exFlowWord} de ${fmtBRL(Math.abs(ex.fluxoLiquido))}</strong>.${exExtraSentence} Na data-base (${period.endDateBR}), os saldos em contas e cartões somam <strong>${fmtBRL(ex.saldoLiquidoContasCartoes)}</strong>${ex.investmentsOutTotal > 0 ? `, além de <strong>${fmtBRL(ex.investmentsOutTotal)}</strong> transferidos para aplicação financeira no período` : ''}.${ex.futureParcelasCount > 0 ? ` Constam ainda ${ex.futureParcelasCount} parcelas futuras previstas somando <strong>${fmtBRL(ex.futureExcludedTotal)}</strong>.` : ''}
          </p>
        </div>

        <h2 class="cr-section-head">1. POSIÇÃO PATRIMONIAL FINANCEIRA NA DATA-BASE (${escapeHtml(period.endDateBR)})</h2>
        <table class="cr-table">
          <thead>
            <tr>
              <th style="width: 24%;">Instituição</th>
              <th style="width: 38%;">Conta / Produto Financeiro</th>
              <th style="width: 22%;">Natureza</th>
              <th class="num" style="width: 16%;">Saldo (R$)</th>
            </tr>
          </thead>
          <tbody>
            ${section1RowsHtml}
            <tr class="cr-row-total">
              <td colspan="3">Saldo Líquido em Contas e Cartões</td>
              <td class="num">${fmtNum(s1.saldoLiquidoContasCartoes)}</td>
            </tr>
            <tr class="cr-row-total">
              <td colspan="3">Patrimônio Financeiro Identificado (incl. aplicação)</td>
              <td class="num">${fmtNum(s1.patrimonioFinanceiroIdentificado)}</td>
            </tr>
          </tbody>
        </table>
        <p class="cr-notes">
          <strong>Notas Metodológicas:</strong> ${escapeHtml(s1.notes.join(' '))}
        </p>

        <h2 class="cr-section-head">2. DEMONSTRATIVO MENSAL DE ENTRADAS, SAÍDAS E SALDO (${escapeHtml(period.shortSpanLabel)})</h2>
        <table class="cr-table">
          <thead>
            <tr>
              <th>Compet.</th>
              <th class="num">Salário Líquido</th>
              <th class="num">Reembolsos Corp.</th>
              <th class="num">Outras Entradas</th>
              <th class="num">Total Entradas</th>
              <th class="num">Total Saídas</th>
              <th class="num">Saldo Mensal</th>
              <th class="num">Saldo C/C (${escapeHtml(s2.primaryCheckingName)})</th>
            </tr>
          </thead>
          <tbody>
            ${section2RowsHtml}
            <tr class="cr-row-total">
              <td>Total</td>
              <td class="num">${fmtNum(s2.totals.salarioLiquido)}</td>
              <td class="num">${fmtNum(s2.totals.reembolsosCorp)}</td>
              <td class="num">${fmtNum(s2.totals.outrasEntradas)}</td>
              <td class="num">${fmtNum(s2.totals.totalEntradas)}</td>
              <td class="num cr-neg">${s2.totals.totalSaidas > 0 ? `-${fmtNum(s2.totals.totalSaidas)}` : '0,00'}</td>
              <td class="num ${valueClass(s2.totals.saldoMensal)}">${fmtSignedNum(s2.totals.saldoMensal)}</td>
              <td class="num"></td>
            </tr>
            <tr class="cr-row-avg">
              <td>Média</td>
              <td class="num">${fmtNum(s2.averages.salarioLiquido)}</td>
              <td class="num">${fmtNum(s2.averages.reembolsosCorp)}</td>
              <td class="num">${fmtNum(s2.averages.outrasEntradas)}</td>
              <td class="num">${fmtNum(s2.averages.totalEntradas)}</td>
              <td class="num cr-neg">${s2.averages.totalSaidas > 0 ? `-${fmtNum(s2.averages.totalSaidas)}` : '0,00'}</td>
              <td class="num ${valueClass(s2.averages.saldoMensal)}">${fmtSignedNum(s2.averages.saldoMensal)}</td>
              <td class="num"></td>
            </tr>
          </tbody>
        </table>
        <p class="cr-notes">${escapeHtml(s2.footnote)}</p>

        <h2 class="cr-section-head">3. COMPOSIÇÃO DAS ENTRADAS EFETIVAS (${escapeHtml(fmtBRL(s3.totalEntradas))})</h2>
        <table class="cr-table">
          <thead>
            <tr>
              <th style="width: 26%;">Origem / Natureza</th>
              <th style="width: 40%;">Fonte Pagadora / Descrição</th>
              <th class="num" style="width: 8%;">Qtd.</th>
              <th class="num" style="width: 14%;">Total (R$)</th>
              <th class="num" style="width: 12%;">Partic. (%)</th>
            </tr>
          </thead>
          <tbody>
            ${section3RowsHtml}
            <tr class="cr-row-total">
              <td colspan="2">Total de Entradas Efetivas</td>
              <td class="num">${s3.totalCount.toLocaleString('pt-BR')}</td>
              <td class="num">${fmtNum(s3.totalEntradas)}</td>
              <td class="num">${s3.totalEntradas > 0 ? '100,00%' : '0,00%'}</td>
            </tr>
          </tbody>
        </table>
        <p class="cr-narrative">
          ${s3.totalReembolsosCol > 0 || s3.totalExtraordinaryInflows > 0
            ? `Excluídos os reembolsos corporativos (${fmtBRL(s3.totalReembolsosCol)}, de natureza indenizatória)${s3.totalExtraordinaryInflows > 0 ? ` e eventos extraordinários (${fmtBRL(s3.totalExtraordinaryInflows)})` : ''}, a <strong>renda líquida do período foi de ${fmtBRL(s3.rendaLiquidaSemReembExtra)}</strong> (média de <strong>${fmtBRL(s3.rendaLiquidaMedia)}/mês</strong>).`
            : `A <strong>renda líquida efetiva do período somou ${fmtBRL(s3.totalEntradas)}</strong> (média de <strong>${fmtBRL(s2.averages.totalEntradas)}/mês</strong>).`
          }${s3.totalRegularSalaries > 0 ? ` O salário líquido mensal regular soma ${fmtBRL(s3.totalRegularSalaries)} (média de ${fmtBRL(s3.avgRegularSalary)})${s3.lastRegularSalary ? `; o último crédito regular, em ${s3.lastRegularSalary.date}, foi de <strong>${fmtBRL(s3.lastRegularSalary.amount)}</strong>` : ''}.` : ''}
        </p>

        <h2 class="cr-section-head">4. COMPOSIÇÃO DAS SAÍDAS EFETIVAS POR GRUPO (${escapeHtml(fmtBRL(s4.totalSaidas))})</h2>
        <table class="cr-table">
          <thead>
            <tr>
              <th style="width: 56%;">Grupo de Despesa</th>
              <th class="num" style="width: 9%;">Lanç.</th>
              <th class="num" style="width: 13%;">Total (R$)</th>
              <th class="num" style="width: 12%;">Média/Mês</th>
              <th class="num" style="width: 10%;">% Total</th>
            </tr>
          </thead>
          <tbody>
            ${section4RowsHtml}
            <tr class="cr-row-total">
              <td>Total de Saídas Efetivas</td>
              <td class="num">${s4.totalCount.toLocaleString('pt-BR')}</td>
              <td class="num cr-neg">${s4.totalSaidas > 0 ? `-${fmtNum(s4.totalSaidas)}` : '0,00'}</td>
              <td class="num cr-neg">${s4.avgMonthTotal > 0 ? `-${fmtNum(s4.avgMonthTotal)}` : '0,00'}</td>
              <td class="num">${s4.totalSaidas > 0 ? '100,00%' : '0,00%'}</td>
            </tr>
          </tbody>
        </table>

        <h2 class="cr-section-head">5. CONCILIAÇÕES E INDICADORES CONTÁBEIS</h2>
        <h3 class="cr-sub-head">5.1 Conciliação da conta corrente ${escapeHtml(checkingTitle)}</h3>
        <table class="cr-table">
          <thead>
            <tr>
              <th style="width: 80%;">Movimentação</th>
              <th class="num" style="width: 20%;">Valor (R$)</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Saldo inicial em ${escapeHtml(period.startDateBR)} (apurado por reconciliação reversa do extrato)</td>
              <td class="num">${fmtNum(rec.openingBalance)}</td>
            </tr>
            <tr class="cr-row-alt">
              <td>(+) Créditos no período</td>
              <td class="num">${fmtNum(rec.credits)}</td>
            </tr>
            <tr>
              <td>(−) Débitos de despesas (cartão de débito, PIX, boletos, convênios)</td>
              <td class="num cr-neg">${rec.expenseDebits > 0 ? `-${fmtNum(rec.expenseDebits)}` : '0,00'}</td>
            </tr>
            <tr class="cr-row-alt">
              <td>(−) Transferências a contas próprias (faturas e outras)</td>
              <td class="num cr-neg">${rec.transfersOut > 0 ? `-${fmtNum(rec.transfersOut)}` : '0,00'}</td>
            </tr>
            ${rec.investmentsOut > 0 ? `
            <tr>
              <td>(−) Transferências para aplicação financeira</td>
              <td class="num cr-neg">-${fmtNum(rec.investmentsOut)}</td>
            </tr>` : ''}
            <tr class="cr-row-total">
              <td>(=) Saldo final em ${escapeHtml(period.endDateBR)} (confere com o extrato)</td>
              <td class="num">${fmtNum(rec.closingBalance)}</td>
            </tr>
          </tbody>
        </table>

        <ul class="cr-bullets">
          ${recBullets.join('')}
        </ul>

        <p class="cr-scope">${escapeHtml(scopeFootnote)}</p>

        <div class="cr-signature">
          <p class="cr-city-date">${escapeHtml(meta.city)}, ${escapeHtml(meta.dataBaseLong)}.</p>
          <div class="cr-sig-line">
            <p class="cr-sig-name">${escapeHtml(meta.titularName)}</p>
            <p class="cr-sig-cpf">CPF nº ${escapeHtml(meta.cpf)}</p>
          </div>
        </div>

        <div class="cr-preview-footer">
          <span>Relatório Consolidado de Entradas, Saídas e Saldo | Período: ${escapeHtml(periodSpanText)}</span>
          <span>Formato A4 · Página Única / Impressão Multipágina</span>
        </div>
      </div>
    `;

    if (!standalone) {
      return `<style>${getReportStyles(false, periodSpanText)}</style>${bodyHtml}`;
    }

    return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <title>Relatório Consolidado FiFlow — ${escapeHtml(periodSpanText)}</title>
  <style>${getReportStyles(true, periodSpanText)}</style>
</head>
<body data-period="${escapeHtml(periodSpanText)}">
  ${bodyHtml}
</body>
</html>`;
  }

  function printStandaloneHtml(fullHtml) {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;opacity:0;pointer-events:none;';
    document.body.appendChild(iframe);

    const cleanup = () => {
      setTimeout(() => {
        try { iframe.remove(); } catch {}
      }, 1500);
    };

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc) {
      cleanup();
      return;
    }
    doc.open();
    doc.write(fullHtml);
    doc.close();

    setTimeout(() => {
      try {
        iframe.contentWindow.focus();
        iframe.contentWindow.print();
      } catch {
        window.print();
      } finally {
        cleanup();
      }
    }, 250);
  }

  function encodeUtf8Base64(str) {
    const bytes = new TextEncoder().encode(String(str || ''));
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function ensureConsolidatedModal() {
    let modal = document.getElementById('fiflowConsolidatedReportModal');
    if (modal) return modal;

    modal = document.createElement('div');
    modal.id = 'fiflowConsolidatedReportModal';
    modal.className = 'fixed inset-0 z-50 hidden items-center justify-center overflow-y-auto bg-black/60 p-3 sm:p-5 transition-all duration-300 backdrop-blur-sm';
    modal.innerHTML = `
      <div class="relative w-full max-w-4xl my-auto rounded-2xl bg-white shadow-2xl dark:bg-darkblack-600 border border-bgray-200 dark:border-darkblack-400 flex flex-col overflow-hidden" style="max-width: 1020px; max-height: 92vh;">
        <div class="flex flex-col gap-3 border-b border-bgray-200 bg-white px-5 py-4 dark:border-darkblack-400 dark:bg-darkblack-600 shrink-0 lg:flex-row lg:items-center lg:justify-between">
          <div class="min-w-0">
            <h3 class="text-lg font-bold text-bgray-900 dark:text-white">Relatório Consolidado de Entradas, Saídas e Saldo</h3>
            <p class="text-xs text-bgray-500 dark:text-bgray-50">Demonstrativo contábil-financeiro formatado em A4 pronto para impressão ou PDF</p>
          </div>
          <div class="flex flex-wrap items-center gap-2 shrink-0">
            <select id="fiflowCrPeriodPreset" style="padding-right: 28px;"
              class="rounded-lg border border-bgray-300 bg-bgray-50 px-3 py-2 text-xs font-bold text-bgray-900 focus:border-success-300 focus:outline-none dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white">
              <option value="ytd">Ano Vigente (YTD)</option>
              <option value="12m">Últimos 12 Meses</option>
              <option value="prev_year">Ano Anterior</option>
              <option value="month">Mês Vigente</option>
              <option value="custom">Personalizado</option>
            </select>
            <div id="fiflowCrCustomDates" class="hidden items-center gap-1.5">
              <input type="date" id="fiflowCrStartDate" class="rounded-lg border border-bgray-300 bg-bgray-50 px-2 py-1.5 text-xs text-bgray-900 dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" />
              <span class="text-xs text-bgray-500">a</span>
              <input type="date" id="fiflowCrEndDate" class="rounded-lg border border-bgray-300 bg-bgray-50 px-2 py-1.5 text-xs text-bgray-900 dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white" />
            </div>
            <button type="button" id="fiflowCrSaveDocBtn"
              class="rounded-lg border border-success-300 bg-success-50 px-3.5 py-2 text-xs font-bold text-success-300 hover:bg-success-100 dark:bg-success-300/10 transition">
              Salvar em Documentos
            </button>
            <button type="button" id="fiflowCrPrintPdfBtn"
              class="rounded-lg bg-success-300 px-4 py-2 text-xs font-bold text-white hover:bg-success-400 shadow-sm transition">
              🖨️ Imprimir / Salvar PDF
            </button>
            <button type="button" id="fiflowCrCloseBtn"
              class="flex h-9 w-9 items-center justify-center rounded-xl bg-bgray-100 text-bgray-700 hover:bg-bgray-200 dark:bg-darkblack-500 dark:text-white transition"
              aria-label="Fechar pré-visualização">
              <svg class="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"></path></svg>
            </button>
          </div>
        </div>
        <div id="fiflowCrPreviewViewport" class="flex-1 overflow-y-auto bg-bgray-200 p-4 sm:p-6 dark:bg-darkblack-500"></div>
      </div>
    `;
    document.body.appendChild(modal);

    const closeModal = () => {
      modal.classList.add('hidden');
      modal.classList.remove('flex');
    };
    document.getElementById('fiflowCrCloseBtn')?.addEventListener('click', closeModal);
    modal.addEventListener('click', (ev) => {
      if (ev.target === modal) closeModal();
    });

    return modal;
  }

  function openConsolidatedReportModal({ store, analytics, getAuthHeaders, apiUrl, showToast, onDocumentSaved } = {}) {
    const modal = ensureConsolidatedModal();
    modal.classList.remove('hidden');
    modal.classList.add('flex');

    const presetEl = document.getElementById('fiflowCrPeriodPreset');
    const customWrap = document.getElementById('fiflowCrCustomDates');
    const startInput = document.getElementById('fiflowCrStartDate');
    const endInput = document.getElementById('fiflowCrEndDate');
    const viewport = document.getElementById('fiflowCrPreviewViewport');
    const saveBtn = document.getElementById('fiflowCrSaveDocBtn');
    const printBtn = document.getElementById('fiflowCrPrintPdfBtn');

    const todayIso = getTodayISO();
    if (startInput && !startInput.value) startInput.value = `${todayIso.slice(0, 4)}-01-01`;
    if (endInput && !endInput.value) endInput.value = todayIso;

    let currentReport = null;

    const renderPreview = () => {
      const preset = presetEl?.value || 'ytd';
      if (customWrap) {
        customWrap.classList.toggle('hidden', preset !== 'custom');
        customWrap.classList.toggle('flex', preset === 'custom');
      }
      currentReport = buildConsolidatedReportData(
        { store, analytics },
        {
          periodPreset: preset,
          startDate: startInput?.value,
          endDate: endInput?.value
        }
      );
      if (viewport) {
        viewport.innerHTML = renderConsolidatedReportHTML(currentReport, { standalone: false });
      }
    };

    if (presetEl) presetEl.onchange = renderPreview;
    if (startInput) startInput.onchange = renderPreview;
    if (endInput) endInput.onchange = renderPreview;

    if (printBtn) {
      printBtn.onclick = () => {
        if (!currentReport) renderPreview();
        const standaloneHtml = renderConsolidatedReportHTML(currentReport, { standalone: true });
        printStandaloneHtml(standaloneHtml);
      };
    }

    if (saveBtn) {
      saveBtn.onclick = async () => {
        if (!currentReport) renderPreview();
        const standaloneHtml = renderConsolidatedReportHTML(currentReport, { standalone: true });
        const b64 = encodeUtf8Base64(standaloneHtml);
        const dataUrl = `data:text/html;charset=utf-8;base64,${b64}`;
        const fileName = `Relatorio-Consolidado-${currentReport.period.startDate}-a-${currentReport.period.endDate}.html`;

        saveBtn.disabled = true;
        saveBtn.textContent = 'Salvando...';
        try {
          const endpoint = typeof apiUrl === 'function' ? apiUrl('/api/settings') : '/api/settings';
          const headers = typeof getAuthHeaders === 'function'
            ? getAuthHeaders({ 'Content-Type': 'application/json' })
            : { 'Content-Type': 'application/json' };
          const res = await fetch(endpoint, {
            method: 'POST',
            headers,
            body: JSON.stringify({
              action: 'add_document',
              document: {
                name: fileName,
                type: 'relatorio_consolidado',
                mimeType: 'text/html',
                sizeBytes: standaloneHtml.length,
                dateStr: currentReport.period.endDate,
                dataUrl
              }
            })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || 'Erro ao salvar relatório em Documentos.');
          if (typeof onDocumentSaved === 'function') {
            onDocumentSaved(data.userDocuments);
          }
          if (typeof showToast === 'function') {
            showToast('Relatório Consolidado salvo na aba Documentos!', 'success');
          }
        } catch (err) {
          if (typeof showToast === 'function') {
            showToast(err.message || 'Erro ao salvar relatório.', 'error');
          }
        } finally {
          saveBtn.disabled = false;
          saveBtn.textContent = 'Salvar em Documentos';
        }
      };
    }

    renderPreview();
  }

  const api = {
    buildConsolidatedReportData,
    renderConsolidatedReportHTML,
    openModal: openConsolidatedReportModal
  };

  if (global) {
    global.FiFlowConsolidatedReport = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
