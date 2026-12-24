// Espaços Casa + Negócio do FiFlow (Fase 3).
// Fonte compartilhada: browser (window.FiFlowSpaces), Node/CommonJS
// (testes/front) e backend ESM (import default), no mesmo padrão do
// motor de categorização.
//
// Modelo (compatível com a base atual, sem migração):
// - Dois espaços fixos: 'casa' (PF) e 'negocio' (MEI/autônomo).
// - Nada precisa ser migrado: sem nenhuma atribuição, tudo cai em Casa
//   e os totais atuais são preservados exatamente.
// - Atribuições vivem no store JSON (fiflow_stores.data), sem tabela nova:
//     store.spaces = { version:1, items:[{id,nome}], accountMap:{},
//                      txMap:{}, categoryMap:{} }
//   e, quando a entidade carrega o campo, account.spaceId / tx.spaceId /
//   contasPagar.spaceId / orcamento.spaceId (override rastreável).
// - Precedência do lançamento: override do lançamento > mapa de
//   lançamentos > escopo PF/PJ explícito já existente (txScopesMap,
//   decisão do usuário; a auto-sugestão NUNCA move lançamento sozinha)
//   > espaço da conta > Casa (padrão).
// - Ponte de retirada/pró-labore: lançamento com spaceBridge
//   { kind:'retirada', fromSpaceId, toSpaceId, amount } é transferência
//   entre espaços: fora de receita/despesa dos dois lados, sem dupla
//   contagem; aparece só como ponte de entrada/saída de cada espaço.
(function (global) {
  'use strict';

  const DEFAULT_SPACE_ID = 'casa';
  const SPACE_DEFS = Object.freeze([
    Object.freeze({ id: 'casa', nome: 'Casa', descricao: 'Pessoa física' }),
    Object.freeze({ id: 'negocio', nome: 'Empresa', descricao: 'MEI / autônomo' })
  ]);
  const SPACE_IDS = SPACE_DEFS.map((s) => s.id);

  // Categorias que por natureza são do negócio. Lista curta e explícita:
  // todo o resto é Casa por padrão (preserva orçamentos/totais atuais) e
  // o usuário pode remapear em store.spaces.categoryMap.
  const DEFAULT_CATEGORY_SPACE = Object.freeze({
    'DAS / MEI / Simples Nacional': 'negocio'
  });

  function round2(v) {
    return Math.round((Number(v) || 0) * 100) / 100;
  }

  function normalizeSpaceId(value) {
    const raw = String(value || '').trim().toLowerCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (raw === 'casa' || raw === 'pf' || raw === 'irpf' || raw === 'pessoal') return 'casa';
    if (raw === 'negocio' || raw === 'pj' || raw === 'mei' || raw === 'empresa' || raw === 'autonomo') return 'negocio';
    return null;
  }

  function isSpaceId(value) {
    return SPACE_IDS.includes(String(value || ''));
  }

  function spaceName(spaceId, store) {
    const id = normalizeSpaceId(spaceId) || DEFAULT_SPACE_ID;
    const custom = (store?.spaces?.items || []).find((s) => s && s.id === id);
    if (custom && String(custom.nome || '').trim()) return String(custom.nome).trim();
    return SPACE_DEFS.find((s) => s.id === id).nome;
  }

  // Configuração efetiva dos espaços a partir do store (sem mutar o store).
  function getSpacesConfig(store) {
    const raw = (store && typeof store.spaces === 'object' && store.spaces) || {};
    const items = SPACE_DEFS.map((def) => {
      const custom = (Array.isArray(raw.items) ? raw.items : []).find((s) => s && s.id === def.id);
      return {
        id: def.id,
        nome: custom && String(custom.nome || '').trim() ? String(custom.nome).trim() : def.nome,
        descricao: def.descricao
      };
    });
    const cleanMap = (map) => {
      const out = {};
      if (map && typeof map === 'object' && !Array.isArray(map)) {
        for (const [k, v] of Object.entries(map)) {
          const id = normalizeSpaceId(v);
          if (k && id) out[String(k)] = id;
        }
      }
      return out;
    };
    return {
      version: 1,
      items,
      accountMap: cleanMap(raw.accountMap),
      txMap: cleanMap(raw.txMap),
      categoryMap: cleanMap(raw.categoryMap)
    };
  }

  function accountsByIdFrom(modelOrStore) {
    const list = modelOrStore?.contas || modelOrStore?.accounts || [];
    const map = new Map();
    for (const acc of list) {
      if (acc && acc.id !== undefined && acc.id !== null) map.set(String(acc.id), acc);
    }
    return map;
  }

  // Retorna { spaceId, source } — source explica de onde veio (rastreável).
  // Pluggy: conector Pessoal (PERSONAL_BANK) = Casa; Empresas
  // (BUSINESS_BANK) = Empresa. Conta nova cai no mundo do conector;
  // movimentacao manual do usuario sempre vence (spaceId/mapa acima).
  function connectorSpaceId(connectorType) {
    const t = String(connectorType || '').toUpperCase();
    if (t.includes('BUSINESS') || t.includes('EMPRESA') || t === 'PJ') return 'negocio';
    if (t.includes('PERSONAL') || t.includes('PESSOAL') || t === 'PF') return 'casa';
    return null;
  }

  function getAccountSpace(account, store) {
    if (!account) return { spaceId: DEFAULT_SPACE_ID, source: 'padrao' };
    const own = normalizeSpaceId(account.spaceId);
    if (own) return { spaceId: own, source: account.spaceSource || 'conta' };
    const cfg = getSpacesConfig(store);
    const mapped = cfg.accountMap[String(account.id || '')];
    if (mapped) return { spaceId: mapped, source: 'mapa-contas' };
    const fromConnector = connectorSpaceId(account.connectorType || account.connector_type);
    if (fromConnector) return { spaceId: fromConnector, source: 'conector' };
    return { spaceId: DEFAULT_SPACE_ID, source: 'padrao' };
  }

  function getTxSpace(tx, store, accountsById) {
    if (!tx) return { spaceId: DEFAULT_SPACE_ID, source: 'padrao' };
    const own = normalizeSpaceId(tx.spaceId);
    if (own) return { spaceId: own, source: 'lancamento' };
    const cfg = getSpacesConfig(store);
    const txId = String(tx.id || tx.txId || '');
    if (txId && cfg.txMap[txId]) return { spaceId: cfg.txMap[txId], source: 'mapa-lancamentos' };
    // Escopo PF/PJ explícito já gravado pelo usuário (txScopesMap) é
    // decisão dele e vale como espaço; auto-sugestão não entra aqui.
    const legacy = txId && store?.txScopesMap ? normalizeSpaceId(store.txScopesMap[txId]) : null;
    if (legacy) return { spaceId: legacy, source: 'escopo-pf-pj' };
    const contaId = String(tx.contaId || tx.accountId || '');
    const acc = contaId && accountsById ? accountsById.get(contaId) : null;
    if (acc) {
      const fromAccount = getAccountSpace(acc, store);
      if (fromAccount.source !== 'padrao') return { spaceId: fromAccount.spaceId, source: 'conta' };
    }
    return { spaceId: DEFAULT_SPACE_ID, source: 'padrao' };
  }

  function getCategorySpace(categoriaId, store) {
    const cat = String(categoriaId || '').trim();
    if (!cat) return { spaceId: DEFAULT_SPACE_ID, source: 'padrao' };
    const cfg = getSpacesConfig(store);
    if (cfg.categoryMap[cat]) return { spaceId: cfg.categoryMap[cat], source: 'mapa-categorias' };
    if (DEFAULT_CATEGORY_SPACE[cat]) return { spaceId: DEFAULT_CATEGORY_SPACE[cat], source: 'categoria-negocio' };
    return { spaceId: DEFAULT_SPACE_ID, source: 'padrao' };
  }

  function getBillSpace(item, store, accountsById) {
    if (!item) return { spaceId: DEFAULT_SPACE_ID, source: 'padrao' };
    const own = normalizeSpaceId(item.spaceId);
    if (own) return { spaceId: own, source: 'conta-pagar' };
    const contaId = String(item.contaId || item.accountId || '');
    const acc = contaId && accountsById ? accountsById.get(contaId) : null;
    if (acc) {
      const fromAccount = getAccountSpace(acc, store);
      if (fromAccount.source !== 'padrao') return { spaceId: fromAccount.spaceId, source: 'conta' };
    }
    const fromCategory = getCategorySpace(item.categoriaId || item.category, store);
    if (fromCategory.source !== 'padrao') return fromCategory;
    return { spaceId: DEFAULT_SPACE_ID, source: 'padrao' };
  }

  function getBudgetSpace(item, store) {
    if (!item) return { spaceId: DEFAULT_SPACE_ID, source: 'padrao' };
    const own = normalizeSpaceId(item.spaceId);
    if (own) return { spaceId: own, source: 'orcamento' };
    return getCategorySpace(item.categoriaId || item.category, store);
  }

  // ---- Ponte de retirada / pró-labore -------------------------------------

  function isBridgeTx(tx) {
    return Boolean(tx && tx.spaceBridge && typeof tx.spaceBridge === 'object'
      && normalizeSpaceId(tx.spaceBridge.fromSpaceId)
      && normalizeSpaceId(tx.spaceBridge.toSpaceId)
      && normalizeSpaceId(tx.spaceBridge.fromSpaceId) !== normalizeSpaceId(tx.spaceBridge.toSpaceId));
  }

  function bridgeAmount(tx) {
    if (!isBridgeTx(tx)) return 0;
    const explicit = Number(tx.spaceBridge.amount);
    if (Number.isFinite(explicit) && explicit > 0) return round2(explicit);
    return round2(Math.abs(Number(tx.valor ?? tx.amount ?? 0)));
  }

  function bridgeLabel(tx, viewingSpaceId, store) {
    if (!isBridgeTx(tx)) return '';
    const from = normalizeSpaceId(tx.spaceBridge.fromSpaceId);
    const to = normalizeSpaceId(tx.spaceBridge.toSpaceId);
    const kind = String(tx.spaceBridge.kind || 'retirada').toLowerCase();
    const base = kind === 'pro-labore' || kind === 'prolabore' ? 'Pró-labore' : 'Retirada do dono';
    if (viewingSpaceId === to) return `${base} — entrada vinda do ${spaceName(from, store)}`;
    if (viewingSpaceId === from) return `${base} — saída para a ${spaceName(to, store)}`;
    return `${base} — ${spaceName(from, store)} → ${spaceName(to, store)}`;
  }

  // ---- Resumo por espaço sobre o modelo normalizado dos seletores --------
  // model: saída de FiFlowSelectors.buildNormalizedModel (contas,
  // lancamentos, contasPagar, orcamentos). store: store bruto (mapas).
  // Sem atribuição nenhuma, Casa == totais atuais e Negócio == zerado.

  function emptySummary(spaceId, store) {
    return {
      spaceId,
      nome: spaceName(spaceId, store),
      receita: 0,
      despesa: 0,
      sobrou: 0,
      ponteEntrada: 0,
      ponteSaida: 0,
      sobrouAposPonte: 0,
      saldoContas: 0,
      faturaAberta: 0,
      contasCount: 0,
      lancamentosCount: 0,
      contasPagarAbertasCount: 0,
      contasPagarAbertasTotal: 0,
      contasPagarAtrasadasCount: 0,
      contasPagarAtrasadasTotal: 0,
      orcamentosCount: 0,
      orcamentosLimiteTotal: 0,
      temContas: false
    };
  }

  function summarizeSpaces(model, store, options = {}) {
    const period = options.period || model?.today?.period || '';
    const accountsById = accountsByIdFrom(model);
    const summaries = {};
    for (const def of SPACE_DEFS) summaries[def.id] = emptySummary(def.id, store);

    for (const acc of model?.contas || []) {
      const { spaceId } = getAccountSpace(acc, store);
      const s = summaries[spaceId];
      s.contasCount += 1;
      s.temContas = true;
      if (acc.tipo === 'cartao') s.faturaAberta = round2(s.faturaAberta + (Number(acc.faturaAberta) || 0));
      else s.saldoContas = round2(s.saldoContas + (Number(acc.saldo) || 0));
    }

    for (const tx of model?.lancamentos || []) {
      if (period && tx.period && tx.period !== period) continue;
      if (isBridgeTx(tx)) {
        if (tx.status === 'previsto') continue;
        const amount = bridgeAmount(tx);
        const from = normalizeSpaceId(tx.spaceBridge.fromSpaceId);
        const to = normalizeSpaceId(tx.spaceBridge.toSpaceId);
        summaries[from].ponteSaida = round2(summaries[from].ponteSaida + amount);
        summaries[to].ponteEntrada = round2(summaries[to].ponteEntrada + amount);
        continue; // ponte nunca é receita/despesa de nenhum dos lados
      }
      const { spaceId } = getTxSpace(tx, store, accountsById);
      const s = summaries[spaceId];
      s.lancamentosCount += 1;
      if (tx.status !== 'efetivado' || tx.isTransfer) continue;
      if (tx.tipo === 'receita') s.receita = round2(s.receita + (Number(tx.valor) || 0));
      else if (tx.tipo === 'despesa') s.despesa = round2(s.despesa + (Number(tx.valor) || 0));
    }

    for (const item of model?.contasPagarCanonicas || model?.contasPagar || []) {
      if (item.status === 'paga') continue;
      const { spaceId } = getBillSpace(item, store, accountsById);
      const s = summaries[spaceId];
      s.contasPagarAbertasCount += 1;
      s.contasPagarAbertasTotal = round2(s.contasPagarAbertasTotal + (Number(item.valor) || 0));
      if (item.status === 'atrasada') {
        s.contasPagarAtrasadasCount += 1;
        s.contasPagarAtrasadasTotal = round2(s.contasPagarAtrasadasTotal + (Number(item.valor) || 0));
      }
    }

    for (const item of model?.orcamentos || []) {
      if (period && item.mes && item.mes !== 'recorrente' && item.mes !== period) continue;
      const { spaceId } = getBudgetSpace(item, store);
      const s = summaries[spaceId];
      s.orcamentosCount += 1;
      s.orcamentosLimiteTotal = round2(s.orcamentosLimiteTotal + (Number(item.valorLimite) || 0));
    }

    for (const s of Object.values(summaries)) {
      s.sobrou = round2(s.receita - s.despesa);
      s.sobrouAposPonte = round2(s.sobrou + s.ponteEntrada - s.ponteSaida);
    }
    return { period, casa: summaries.casa, negocio: summaries.negocio };
  }

  function filterModelBySpace(model, store, spaceId) {
    const target = normalizeSpaceId(spaceId) || DEFAULT_SPACE_ID;
    const accountsById = accountsByIdFrom(model);
    return {
      spaceId: target,
      contas: (model?.contas || []).filter((acc) => getAccountSpace(acc, store).spaceId === target),
      lancamentos: (model?.lancamentos || []).filter((tx) => {
        if (isBridgeTx(tx)) {
          return normalizeSpaceId(tx.spaceBridge.fromSpaceId) === target
            || normalizeSpaceId(tx.spaceBridge.toSpaceId) === target;
        }
        return getTxSpace(tx, store, accountsById).spaceId === target;
      }),
      contasPagar: (model?.contasPagarCanonicas || model?.contasPagar || []).filter((item) => getBillSpace(item, store, accountsById).spaceId === target),
      orcamentos: (model?.orcamentos || []).filter((item) => getBudgetSpace(item, store).spaceId === target)
    };
  }

  // ---- "Precisa da sua ação agora" (Hoje) ---------------------------------
  // Só fatos dos dados: contas atrasadas, vencendo em até 7 dias e fila de
  // identificação. Sem número inventado; lista vazia = nada pendente.

  function buildHojeActions(model, store, options = {}) {
    const todayIso = options.todayIso || model?.today?.iso || '';
    const accountsById = accountsByIdFrom(model);
    const actions = [];
    const bills = (model?.contasPagarCanonicas || model?.contasPagar || []).filter((b) => b.status !== 'paga');
    const overdue = bills.filter((b) => b.status === 'atrasada');
    if (overdue.length > 0) {
      actions.push({
        kind: 'contas-atrasadas',
        priority: 1,
        title: overdue.length === 1 ? '1 conta atrasada' : `${overdue.length} contas atrasadas`,
        total: round2(overdue.reduce((sum, b) => sum + (Number(b.valor) || 0), 0)),
        href: 'bills.html'
      });
    }
    if (todayIso) {
      const soon = bills.filter((b) => {
        if (b.status === 'atrasada' || !b.vencimento) return false;
        const diff = Math.round((Date.parse(`${b.vencimento}T00:00:00Z`) - Date.parse(`${todayIso}T00:00:00Z`)) / 86400000);
        return diff >= 0 && diff <= 7;
      });
      if (soon.length > 0) {
        actions.push({
          kind: 'contas-vencendo',
          priority: 2,
          title: soon.length === 1 ? '1 conta vence nos próximos 7 dias' : `${soon.length} contas vencem nos próximos 7 dias`,
          total: round2(soon.reduce((sum, b) => sum + (Number(b.valor) || 0), 0)),
          href: 'bills.html'
        });
      }
    }
    const identification = (model?.lancamentos || []).filter((tx) => tx.needsIdentification && !tx.deletedAt);
    if (identification.length > 0) {
      actions.push({
        kind: 'identificacao',
        priority: 3,
        title: identification.length === 1
          ? '1 lançamento precisa de identificação'
          : `${identification.length} lançamentos precisam de identificação`,
        total: null,
        href: 'categories.html'
      });
    }
    const negocio = summarizeSpaces(model, store, { period: options.period }).negocio;
    if (!negocio.temContas) {
      actions.push({
        kind: 'negocio-sem-contas',
        priority: 4,
        title: 'Empresa ainda sem contas — atribua uma conta quando quiser separar',
        total: null,
        href: 'empresa.html'
      });
    }
    void accountsById;
    return actions.sort((a, b) => a.priority - b.priority);
  }

  // ---- Mutação pura (servidor aplica sobre store fresco e persiste) -------
  // Nunca apaga lançamento/conta; só grava atribuição/ponte. Lança Error
  // com .code em entrada inválida para o handler responder 400.

  function spacesError(code, message) {
    const err = new Error(message);
    err.code = code;
    return err;
  }

  function applySpacesUpdate(store, payload, nowIso) {
    if (!store || typeof store !== 'object') throw spacesError('STORE_INVALIDO', 'Store inválido.');
    const op = String(payload?.op || '').trim();
    const now = nowIso || new Date().toISOString();
    const next = { ...store };
    const cfg = getSpacesConfig(store);
    const nextSpaces = {
      version: 1,
      items: cfg.items.map(({ id, nome }) => ({ id, nome })),
      accountMap: { ...cfg.accountMap },
      txMap: { ...cfg.txMap },
      categoryMap: { ...cfg.categoryMap }
    };
    let changed = null;

    if (op === 'set-account-space') {
      const accountId = String(payload.accountId || '').trim();
      const spaceId = normalizeSpaceId(payload.spaceId);
      if (!accountId || !spaceId) throw spacesError('ENTRADA_INVALIDA', 'Informe conta e espaço (casa ou negocio).');
      const accounts = Array.isArray(store.accounts) ? store.accounts : [];
      if (!accounts.some((a) => a && String(a.id) === accountId)) {
        throw spacesError('CONTA_NAO_ENCONTRADA', 'Conta não encontrada.');
      }
      next.accounts = accounts.map((a) => {
        if (!a || String(a.id) !== accountId) return a;
        const from = getAccountSpace(a, store).spaceId;
        const history = Array.isArray(a.spaceHistory) ? a.spaceHistory.slice(-9) : [];
        history.push({ from, to: spaceId, at: now, source: 'manual' });
        return { ...a, spaceId, spaceSource: 'manual', spaceMovedAt: now, spaceHistory: history };
      });
      nextSpaces.accountMap[accountId] = spaceId;
      changed = { op, accountId, spaceId };
    } else if (op === 'set-tx-space') {
      const txId = String(payload.txId || '').trim();
      if (!txId) throw spacesError('ENTRADA_INVALIDA', 'Informe o lançamento.');
      const spaceId = payload.spaceId === null || payload.spaceId === '' ? null : normalizeSpaceId(payload.spaceId);
      if (payload.spaceId && !spaceId) throw spacesError('ENTRADA_INVALIDA', 'Espaço inválido (casa ou negocio).');
      const transactions = Array.isArray(store.transactions) ? store.transactions : [];
      if (!transactions.some((t) => t && String(t.id) === txId)) {
        throw spacesError('LANCAMENTO_NAO_ENCONTRADO', 'Lançamento não encontrado.');
      }
      next.transactions = transactions.map((t) => {
        if (!t || String(t.id) !== txId) return t;
        const copy = { ...t };
        if (spaceId) copy.spaceId = spaceId;
        else delete copy.spaceId;
        copy.spaceSource = spaceId ? 'manual' : undefined;
        const history = Array.isArray(copy.spaceHistory) ? copy.spaceHistory.slice(-9) : [];
        history.push({ from: normalizeSpaceId(t.spaceId) || null, to: spaceId, at: now, source: 'manual' });
        copy.spaceHistory = history;
        copy.spaceMovedAt = now;
        if (!spaceId) delete copy.spaceSource;
        return copy;
      });
      if (spaceId) nextSpaces.txMap[txId] = spaceId;
      else delete nextSpaces.txMap[txId];
      changed = { op, txId, spaceId };
    } else if (op === 'set-category-space') {
      const categoriaId = String(payload.categoriaId || '').trim();
      const spaceId = normalizeSpaceId(payload.spaceId);
      if (!categoriaId || !spaceId) throw spacesError('ENTRADA_INVALIDA', 'Informe categoria e espaço (casa ou negocio).');
      nextSpaces.categoryMap[categoriaId] = spaceId;
      changed = { op, categoriaId, spaceId };
    } else if (op === 'create-bridge') {
      const amount = round2(Math.abs(Number(payload.amount) || 0));
      const fromSpaceId = normalizeSpaceId(payload.fromSpaceId) || 'negocio';
      const toSpaceId = normalizeSpaceId(payload.toSpaceId) || 'casa';
      const date = String(payload.date || now.slice(0, 10)).slice(0, 10);
      if (!(amount > 0)) throw spacesError('ENTRADA_INVALIDA', 'Informe um valor de retirada maior que zero.');
      if (fromSpaceId === toSpaceId) throw spacesError('ENTRADA_INVALIDA', 'A ponte precisa ligar espaços diferentes.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw spacesError('ENTRADA_INVALIDA', 'Data inválida (AAAA-MM-DD).');
      const kind = String(payload.kind || 'retirada').toLowerCase() === 'pro-labore' ? 'pro-labore' : 'retirada';
      const description = String(payload.description || '').trim()
        || (kind === 'pro-labore' ? 'Pró-labore' : 'Retirada do dono');
      const tx = {
        id: `ponte-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        contaId: String(payload.accountId || ''),
        accountId: String(payload.accountId || ''),
        data: date,
        dateStr: date,
        period: date.slice(0, 7),
        // Registro de alocação entre espaços: amount 0 para não distorcer
        // saldo de conta nem receita/despesa; o valor vive em spaceBridge.
        amount: 0,
        descricao: description,
        description,
        cat: kind === 'pro-labore' ? 'Pró-Labore / Rendimento PJ' : 'Transferência Recebida',
        categoriaId: kind === 'pro-labore' ? 'Pró-Labore / Rendimento PJ' : 'Transferência Recebida',
        status: 'efetivado',
        origem: 'manual',
        isTransfer: true,
        spaceBridge: { kind, fromSpaceId, toSpaceId, amount, createdAt: now }
      };
      next.transactions = [...(Array.isArray(store.transactions) ? store.transactions : []), tx];
      changed = { op, txId: tx.id, amount, fromSpaceId, toSpaceId, kind };
    } else if (op === 'mark-bridge' || op === 'unmark-bridge') {
      const txId = String(payload.txId || '').trim();
      if (!txId) throw spacesError('ENTRADA_INVALIDA', 'Informe o lançamento.');
      const transactions = Array.isArray(store.transactions) ? store.transactions : [];
      const target = transactions.find((t) => t && String(t.id) === txId);
      if (!target) throw spacesError('LANCAMENTO_NAO_ENCONTRADO', 'Lançamento não encontrado.');
      if (op === 'mark-bridge') {
        const fromSpaceId = normalizeSpaceId(payload.fromSpaceId) || 'negocio';
        const toSpaceId = normalizeSpaceId(payload.toSpaceId) || 'casa';
        if (fromSpaceId === toSpaceId) throw spacesError('ENTRADA_INVALIDA', 'A ponte precisa ligar espaços diferentes.');
        const amount = round2(Math.abs(Number(payload.amount ?? target.amount ?? target.valor ?? 0)));
        if (!(amount > 0)) throw spacesError('ENTRADA_INVALIDA', 'Lançamento sem valor para virar ponte.');
        const kind = String(payload.kind || 'retirada').toLowerCase() === 'pro-labore' ? 'pro-labore' : 'retirada';
        next.transactions = transactions.map((t) => (t && String(t.id) === txId
          ? { ...t, isTransfer: true, spaceBridge: { kind, fromSpaceId, toSpaceId, amount, createdAt: now, wasTransfer: Boolean(t.isTransfer) } }
          : t));
        changed = { op, txId, amount, fromSpaceId, toSpaceId, kind };
      } else {
        next.transactions = transactions.map((t) => {
          if (!t || String(t.id) !== txId) return t;
          const copy = { ...t };
          const wasTransfer = Boolean(copy.spaceBridge?.wasTransfer);
          delete copy.spaceBridge;
          if (!wasTransfer) delete copy.isTransfer;
          return copy;
        });
        changed = { op, txId };
      }
    } else {
      throw spacesError('OPERACAO_INVALIDA', 'Operação de espaços desconhecida.');
    }

    next.spaces = nextSpaces;
    next.meta = { ...(store.meta || {}), spacesUpdatedAt: now };
    return { store: next, changed };
  }

  const api = {
    DEFAULT_SPACE_ID,
    SPACE_DEFS,
    SPACE_IDS,
    DEFAULT_CATEGORY_SPACE,
    normalizeSpaceId,
    connectorSpaceId,
    isSpaceId,
    spaceName,
    getSpacesConfig,
    getAccountSpace,
    getTxSpace,
    getCategorySpace,
    getBillSpace,
    getBudgetSpace,
    isBridgeTx,
    bridgeAmount,
    bridgeLabel,
    summarizeSpaces,
    filterModelBySpace,
    buildHojeActions,
    applySpacesUpdate
  };
  global.FiFlowSpaces = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
