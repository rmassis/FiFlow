// UI Casa + Negócio: Hoje (ação primeiro + Casa × Negócio + O que vem aí;
// o painel antigo vive recolhido em "Detalhes do mês" no index.html) e
// página do espaço (espaco.html?espaco=casa|negocio). Lê a mesma store e
// os mesmos seletores das outras telas — nenhum número inventado. Grava
// só pela ação spaces-update do servidor (leitura fresca lá), nunca
// sobrescrevendo a store inteira com a cópia da aba.
// Privacidade: na página de um espaço, valores do outro não aparecem
// (só a ponte); "ocultar valores" é lembrado por espaço no localStorage.
(function (global) {
  'use strict';

  var SP = global.FiFlowSpaces;
  var SEL = global.FiFlowSelectors;
  if (!SP || !SEL) return;

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function brl(value) {
    var n = Number(value) || 0;
    return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }

  function fmtDate(iso) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
    return m ? m[3] + '/' + m[2] + '/' + m[1] : String(iso || '');
  }

  // ---- Ocultar valores, lembrado por espaço ------------------------------
  function hideKey(spaceId) { return 'fiflow_hide_values_' + spaceId; }
  function valuesHidden(spaceId) {
    try { return localStorage.getItem(hideKey(spaceId)) === '1'; } catch (e) { return false; }
  }
  function setValuesHidden(spaceId, hidden) {
    try { localStorage.setItem(hideKey(spaceId), hidden ? '1' : '0'); } catch (e) { /* sem storage */ }
  }
  function money(spaceId, value) {
    return valuesHidden(spaceId) ? 'R$ ••••' : brl(value);
  }

  // ---- Identidade do espaço: acento + ícone + nome (nunca só cor) --------
  var SPACE_META = {
    casa: {
      icon: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 10 9-7 9 7v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/></svg>',
      entrou: 'Entrou', saiu: 'Saiu', sobrou: 'Sobrou no mês'
    },
    negocio: {
      icon: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/></svg>',
      entrou: 'Recebeu', saiu: 'Gastou', sobrou: 'Sobrou do negócio'
    }
  };
  function spaceBadge(spaceId, nome) {
    var meta = SPACE_META[spaceId] || SPACE_META.casa;
    return '<span class="fiflow-space-badge fiflow-space-badge--' + spaceId + '">'
      + meta.icon + '<span>' + esc(nome) + '</span></span>';
  }

  function authHeaders(extra) {
    var headers = Object.assign({}, extra || {});
    var token = global.FiFlowSupabaseAuth && global.FiFlowSupabaseAuth.getToken
      ? global.FiFlowSupabaseAuth.getToken() : null;
    if (token) headers.Authorization = 'Bearer ' + token;
    try {
      if (localStorage.getItem('fiflow_signed_out') === 'true') headers['X-FiFlow-Signed-Out'] = 'true';
    } catch (e) { /* sem storage */ }
    return headers;
  }

  function fetchStore() {
    return fetch('/api/store', { headers: authHeaders() }).then(function (res) {
      if (!res.ok) throw new Error('store-' + res.status);
      return res.json();
    });
  }

  function postSpacesUpdate(payload) {
    return fetch('/api/store', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(Object.assign({ action: 'spaces-update' }, payload))
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) throw new Error(data.error || ('Erro ' + res.status));
        return data;
      });
    });
  }

  var CARD = 'fiflow-card rounded-lg bg-white p-5 dark:border dark:border-darkblack-400 dark:bg-darkblack-600';
  var TITLE = 'text-lg font-semibold text-bgray-900 dark:text-white';
  var MUTED = 'fiflow-muted text-sm text-bgray-500 dark:text-bgray-50';
  var BIG = 'text-3xl font-bold tabular-nums text-bgray-900 dark:text-white';
  var BTN = 'fiflow-btn-primary inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-success-300 px-4 py-2 text-sm font-semibold text-white';
  var SELECT = 'min-h-[44px] rounded-lg border border-bgray-200 bg-white px-2 py-1 text-sm text-bgray-900 dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white';

  function spaceCard(summary, href, spaceId) {
    var meta = SPACE_META[spaceId] || SPACE_META.casa;
    var ponte = '';
    if (summary.ponteEntrada > 0) {
      ponte += '<p class="' + MUTED + '">Recebido do outro espaço: <strong>' + money(spaceId, summary.ponteEntrada) + '</strong> (não é receita)</p>';
    }
    if (summary.ponteSaida > 0) {
      ponte += '<p class="' + MUTED + '">Retirada para o outro espaço: <strong>' + money(spaceId, summary.ponteSaida) + '</strong> (não é despesa)</p>';
    }
    var empty = summary.temContas ? '' :
      '<p class="' + MUTED + ' mt-2">Ainda sem contas neste espaço. Atribua uma conta para começar a separar.</p>';
    return '<div class="' + CARD + ' fiflow-space-card fiflow-space-card--' + spaceId + '">'
      + '<div class="flex items-center justify-between gap-2"><h3 class="' + TITLE + '">'
      + spaceBadge(spaceId, summary.nome) + '</h3>'
      + '<a class="text-sm font-semibold text-success-300" href="' + href + '">Abrir ' + esc(summary.nome) + '</a></div>'
      + empty
      + '<p class="' + MUTED + ' mt-3">' + meta.sobrou + '</p>'
      + '<p class="' + BIG + '">' + money(spaceId, summary.sobrou) + '</p>'
      + '<p class="' + MUTED + '">' + meta.entrou + ' ' + money(spaceId, summary.receita)
      + ' · ' + meta.saiu + ' ' + money(spaceId, summary.despesa) + '</p>'
      + ponte
      + '<p class="' + MUTED + ' mt-2">Saldo em contas: ' + money(spaceId, summary.saldoContas)
      + (summary.faturaAberta > 0 ? ' · Fatura aberta: ' + money(spaceId, summary.faturaAberta) : '')
      + '</p>'
      + '<p class="' + MUTED + '">Contas a pagar abertas: ' + summary.contasPagarAbertasCount
      + ' (' + money(spaceId, summary.contasPagarAbertasTotal) + ')'
      + (summary.contasPagarAtrasadasCount > 0
        ? ' · <strong>' + summary.contasPagarAtrasadasCount + ' atrasada(s)</strong>' : '')
      + '</p></div>';
  }

  // Botão direto + esforço estimado, para a ação não ser só uma contagem.
  function actionCta(action) {
    var count = parseInt(String(action.title || ''), 10) || 0;
    if (action.kind === 'identificacao') {
      var minutos = Math.max(1, Math.ceil(count / 20));
      return { label: 'Identificar agora', effort: 'cerca de ' + minutos + ' min no total — dá para fazer aos poucos, sem pressa' };
    }
    if (action.kind === 'negocio-sem-contas') {
      return { label: 'Atribuir uma conta ao Negócio', effort: 'leva 1 minuto e dá para desfazer' };
    }
    return { label: 'Ver contas', effort: 'leva 1 minuto para conferir' };
  }

  function renderHoje(container, store) {
    var model = SEL.buildNormalizedModel(store);
    var period = model.today.period;
    var resumo = SP.summarizeSpaces(model, store, { period: period });
    var actions = SP.buildHojeActions(model, store, { period: period });
    var accountsById = new Map(model.contas.map(function (c) { return [String(c.id), c]; }));
    var upcoming = (model.contasPagarCanonicas || model.contasPagar || [])
      .filter(function (b) { return b.status !== 'paga' && b.vencimento >= model.today.iso; })
      .sort(function (a, b) { return String(a.vencimento).localeCompare(String(b.vencimento)); })
      .slice(0, 5);

    var actionsHtml = actions.length === 0
      ? '<p class="' + MUTED + '">Nada pendente agora. Tudo em dia por aqui.</p>'
      : '<ul class="mt-2 space-y-3">' + actions.map(function (a) {
        var cta = actionCta(a);
        return '<li class="fiflow-list-row flex flex-wrap items-center justify-between gap-2">'
          + '<span class="min-w-0"><span class="block text-bgray-900 dark:text-white">' + esc(a.title)
          + (a.total != null ? ' — <strong>' + brl(a.total) + '</strong>' : '') + '</span>'
          + '<span class="' + MUTED + '">' + esc(cta.effort) + '</span></span>'
          + '<a class="' + BTN + '" href="' + esc(a.href) + '">' + esc(cta.label) + '</a></li>';
      }).join('') + '</ul>';

    var upcomingHtml = upcoming.length === 0
      ? '<div class="' + CARD + ' mt-6"><h3 class="' + TITLE + '">O que vem aí</h3>'
        + '<p class="' + MUTED + ' mt-1">Nenhuma conta vencendo por enquanto.</p></div>'
      : '<div class="' + CARD + ' mt-6"><h3 class="' + TITLE + '">O que vem aí</h3><ul class="mt-2 space-y-1">'
      + upcoming.map(function (b) {
        var billSpace = 'casa';
        try { billSpace = SP.getBillSpace(b, store, accountsById).spaceId || 'casa'; } catch (e) { /* padrão casa */ }
        return '<li class="fiflow-list-row flex flex-wrap items-center justify-between gap-2"><span class="text-bgray-900 dark:text-white">'
          + esc(b.descricao) + '</span><span class="flex items-center gap-2">'
          + spaceBadge(billSpace, SP.spaceName(billSpace, store))
          + '<span class="' + MUTED + '">vence ' + fmtDate(b.vencimento)
          + ' · ' + money(billSpace, b.valor) + '</span></span></li>';
      }).join('') + '</ul></div>';

    container.innerHTML =
      '<div class="' + CARD + '"><h2 class="' + TITLE + '">Precisa da sua ação agora</h2>' + actionsHtml + '</div>'
      + '<h2 class="' + TITLE + ' mt-6 mb-3">Cenário geral — Casa × Negócio</h2>'
      + '<div class="grid grid-cols-1 gap-[24px] lg:grid-cols-2">'
      + spaceCard(resumo.casa, 'espaco.html?espaco=casa', 'casa')
      + spaceCard(resumo.negocio, 'espaco.html?espaco=negocio', 'negocio')
      + '</div>' + upcomingHtml;
  }

  function txRow(tx, spaceId, store) {
    var isBridge = SP.isBridgeTx(tx);
    var label = isBridge ? SP.bridgeLabel(tx, spaceId, store) : (tx.categoriaId || tx.cat || '');
    var amount = isBridge ? SP.bridgeAmount(tx) : tx.valor;
    var sign = isBridge ? '⇄ ' : (tx.tipo === 'receita' ? '+ ' : (tx.tipo === 'despesa' ? '− ' : ''));
    var override = SP.normalizeSpaceId(tx.spaceId) || '';
    var controls = '';
    if (!isBridge) {
      controls = '<select class="' + SELECT + '" data-tx-space="' + esc(tx.id) + '" aria-label="Espaço do lançamento">'
        + '<option value=""' + (override === '' ? ' selected' : '') + '>Segue a conta</option>'
        + '<option value="casa"' + (override === 'casa' ? ' selected' : '') + '>Casa</option>'
        + '<option value="negocio"' + (override === 'negocio' ? ' selected' : '') + '>Negócio</option>'
        + '</select>';
      if (tx.isTransfer) {
        controls += ' <button type="button" class="text-sm font-semibold text-success-300" data-mark-bridge="'
          + esc(tx.id) + '">Marcar como retirada</button>';
      }
    } else {
      controls = '<button type="button" class="text-sm font-semibold text-success-300" data-unmark-bridge="'
        + esc(tx.id) + '">Desfazer ponte</button>';
    }
    return '<li class="fiflow-list-row flex flex-wrap items-center justify-between gap-2 border-b border-bgray-100 py-2 dark:border-darkblack-500">'
      + '<span class="min-w-0"><span class="block truncate text-bgray-900 dark:text-white">' + esc(tx.descricao) + '</span>'
      + '<span class="' + MUTED + '">' + fmtDate(tx.data) + ' · ' + esc(label) + ' · ' + esc(tx.accountName || '') + '</span></span>'
      + '<span class="flex items-center gap-2"><strong class="tabular-nums text-bgray-900 dark:text-white">'
      + sign + money(spaceId, amount) + '</strong>' + controls + '</span></li>';
  }

  // Orçamento como ação: gasto/limite/% + o que falta para os dias restantes.
  function budgetRow(o, gasto, diasRestantes, spaceId) {
    var limite = Number(o.valorLimite) || 0;
    var pct = limite > 0 ? Math.round((gasto / limite) * 100) : 0;
    var falta = limite - gasto;
    var traducao = limite <= 0
      ? 'sem limite definido ainda'
      : (falta >= 0
        ? 'faltam ' + money(spaceId, falta) + ' para ' + diasRestantes + (diasRestantes === 1 ? ' dia' : ' dias')
        : 'passou ' + money(spaceId, Math.abs(falta)) + ' do limite que você definiu — dá para ajustar quando quiser');
    return '<li class="fiflow-list-row py-2"><div class="flex flex-wrap justify-between gap-2">'
      + '<span class="text-bgray-900 dark:text-white">' + esc(o.categoriaId) + '</span>'
      + '<span class="' + MUTED + '">' + money(spaceId, gasto) + ' de ' + money(spaceId, limite)
      + ' (' + pct + '%) · ' + traducao + '</span></div>'
      + '<div class="fiflow-progress" role="progressbar" aria-label="Orçamento de ' + esc(o.categoriaId)
      + '" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.min(100, pct) + '">'
      + '<span class="fiflow-progress__fill' + (pct >= 100 ? ' fiflow-progress__fill--over' : '')
      + '" style="width:' + Math.min(100, pct) + '%"></span></div></li>';
  }

  function renderEspaco(container, store, spaceId) {
    var model = SEL.buildNormalizedModel(store);
    var period = model.today.period;
    var resumo = SP.summarizeSpaces(model, store, { period: period });
    var summary = resumo[spaceId];
    var other = spaceId === 'casa' ? 'negocio' : 'casa';
    var filtered = SP.filterModelBySpace(model, store, spaceId);
    var hidden = valuesHidden(spaceId);
    document.title = summary.nome + ' - FiFlow';

    var emptyState = summary.temContas ? '' :
      '<div class="' + CARD + ' mt-6"><h3 class="' + TITLE + '">'
      + (spaceId === 'negocio' ? 'Seu Negócio ainda não tem contas' : 'Sua Casa ainda não tem contas')
      + '</h3><p class="' + MUTED + ' mt-1">Nada some: enquanto nenhuma conta for atribuída aqui, '
      + 'tudo continua na Casa e os totais de sempre são preservados. Atribua uma conta e veja '
      + (spaceId === 'negocio' ? 'o negócio separado da casa' : 'a casa separada do negócio')
      + ' — dá para mudar quando quiser.</p>'
      + '<a class="' + BTN + ' mt-3" href="#fiflow-contas-espaco">'
      + (spaceId === 'negocio' ? 'Atribuir uma conta ao Negócio' : 'Atribuir uma conta à Casa')
      + '</a></div>';

    // Privacidade: conta do outro espaço aparece só para atribuir, sem valor.
    var accountsHtml = model.contas.map(function (acc) {
      var current = SP.getAccountSpace(acc, store).spaceId;
      var amount = current !== spaceId
        ? 'valor do outro espaço — oculto aqui'
        : (acc.tipo === 'cartao'
          ? 'Fatura aberta ' + money(spaceId, acc.faturaAberta) : 'Saldo ' + money(spaceId, acc.saldo));
      return '<li class="fiflow-list-row flex flex-wrap items-center justify-between gap-2 border-b border-bgray-100 py-2 dark:border-darkblack-500">'
        + '<span><span class="block text-bgray-900 dark:text-white">' + esc(acc.nome) + '</span>'
        + '<span class="' + MUTED + '">' + esc(acc.bankLabel || '') + ' · ' + amount + '</span></span>'
        + '<span class="flex items-center gap-2">' + spaceBadge(current, SP.spaceName(current, store))
        + '<select class="' + SELECT + '" data-account-space="' + esc(acc.id) + '" aria-label="Espaço da conta">'
        + '<option value="casa"' + (current === 'casa' ? ' selected' : '') + '>Casa</option>'
        + '<option value="negocio"' + (current === 'negocio' ? ' selected' : '') + '>Negócio</option>'
        + '</select></span></li>';
    }).join('');

    // Recente é passado/presente; parcela futura pertence a "O que vem aí".
    var recentTx = filtered.lancamentos
      .filter(function (tx) { return String(tx.data || '') <= model.today.iso; })
      .slice()
      .sort(function (a, b) { return String(b.data).localeCompare(String(a.data)); })
      .slice(0, 20);
    var txHtml = recentTx.length === 0
      ? '<p class="' + MUTED + ' mt-2">Nenhum lançamento neste espaço ainda.</p>'
      : '<ul class="mt-2">' + recentTx.map(function (tx) { return txRow(tx, spaceId, store); }).join('') + '</ul>';

    var bills = filtered.contasPagar.filter(function (b) { return b.status !== 'paga'; })
      .sort(function (a, b) { return String(a.vencimento).localeCompare(String(b.vencimento)); });
    var billsHtml = bills.length === 0
      ? '<p class="' + MUTED + ' mt-2">Nenhuma conta a pagar aberta neste espaço.</p>'
      : '<ul class="mt-2 space-y-1">' + bills.slice(0, 10).map(function (b) {
        return '<li class="fiflow-list-row flex flex-wrap justify-between gap-2"><span class="text-bgray-900 dark:text-white">'
          + esc(b.descricao) + (b.status === 'atrasada' ? ' <strong>(atrasada)</strong>' : '')
          + '</span><span class="' + MUTED + '">vence ' + fmtDate(b.vencimento) + ' · ' + money(spaceId, b.valor) + '</span></li>';
      }).join('') + '</ul>';

    // Orçamentos: só os que pedem atenção abertos; zerados recolhidos.
    var gastoPorCategoria = {};
    filtered.lancamentos.forEach(function (tx) {
      if (tx.period !== period || tx.tipo !== 'despesa' || tx.status !== 'efetivado' || tx.isTransfer) return;
      var cat = tx.categoriaId || tx.cat || '';
      gastoPorCategoria[cat] = (gastoPorCategoria[cat] || 0) + (Number(tx.valor) || 0);
    });
    var diasNoMes = new Date(model.today.year, model.today.month, 0).getDate();
    var diasRestantes = Math.max(1, diasNoMes - model.today.day + 1);
    var budgetRows = filtered.orcamentos.map(function (o) {
      var gasto = gastoPorCategoria[o.categoriaId] || 0;
      var limite = Number(o.valorLimite) || 0;
      return { o: o, gasto: gasto, pct: limite > 0 ? (gasto / limite) * 100 : 0, zerado: limite <= 0 && gasto <= 0 };
    }).sort(function (a, b) { return b.pct - a.pct; });
    var atencao = budgetRows.filter(function (r) { return !r.zerado && r.pct >= 80; });
    var demais = budgetRows.filter(function (r) { return !r.zerado && r.pct < 80; });
    var zerados = budgetRows.filter(function (r) { return r.zerado; });
    function budgetList(rows) {
      return '<ul class="mt-2">' + rows.map(function (r) {
        return budgetRow(r.o, r.gasto, diasRestantes, spaceId);
      }).join('') + '</ul>';
    }
    var budgetsHtml = budgetRows.length === 0
      ? '<p class="' + MUTED + ' mt-2">Nenhum orçamento neste espaço.</p>'
      : (atencao.length > 0
          ? '<p class="' + MUTED + ' mt-1">Pedem sua atenção agora:</p>' + budgetList(atencao)
          : '<p class="' + MUTED + ' mt-1">Nenhum orçamento pedindo atenção agora.</p>')
        + (demais.length > 0
          ? '<details class="fiflow-collapsed-list"><summary>Ver os demais orçamentos (' + demais.length + ')</summary>'
            + budgetList(demais) + '</details>' : '')
        + (zerados.length > 0
          ? '<details class="fiflow-collapsed-list"><summary>Orçamentos zerados (' + zerados.length + ')</summary>'
            + budgetList(zerados) + '</details>' : '');

    var categories = Array.from(new Set(
      (model.orcamentos || []).map(function (o) { return o.categoriaId; })
        .concat(['DAS / MEI / Simples Nacional'])
    )).sort();
    var categoriesHtml = categories.map(function (cat) {
      var current = SP.getCategorySpace(cat, store).spaceId;
      return '<li class="fiflow-list-row flex flex-wrap items-center justify-between gap-2 border-b border-bgray-100 py-2 dark:border-darkblack-500">'
        + '<span class="text-bgray-900 dark:text-white">' + esc(cat) + '</span>'
        + '<select class="' + SELECT + '" data-category-space="' + esc(cat) + '" aria-label="Espaço da categoria">'
        + '<option value="casa"' + (current === 'casa' ? ' selected' : '') + '>Casa</option>'
        + '<option value="negocio"' + (current === 'negocio' ? ' selected' : '') + '>Negócio</option>'
        + '</select></li>';
    }).join('');

    var bridgeForm = '<form id="fiflow-bridge-form" class="mt-3 flex flex-wrap items-end gap-3">'
      + '<label class="' + MUTED + '">Valor da retirada<br>'
      + '<input required type="number" min="0.01" step="0.01" name="amount" class="' + SELECT + ' mt-1" placeholder="0,00"></label>'
      + '<label class="' + MUTED + '">Data<br>'
      + '<input required type="date" name="date" value="' + model.today.iso + '" class="' + SELECT + ' mt-1"></label>'
      + '<label class="' + MUTED + '">Tipo<br><select name="kind" class="' + SELECT + ' mt-1">'
      + '<option value="retirada">Retirada do dono</option><option value="pro-labore">Pró-labore</option></select></label>'
      + '<p id="fiflow-bridge-preview" class="' + MUTED + ' w-full" aria-live="polite">'
      + 'Informe o valor para ver o efeito antes de salvar.</p>'
      + '<button type="submit" class="' + BTN + '">Registrar retirada do Negócio para a Casa</button>'
      + '<p class="' + MUTED + ' w-full">A ponte é só um rótulo entre espaços: não vira receita da Casa '
      + 'nem despesa do Negócio, e não mexe no saldo das contas. Se a transferência já está no extrato, '
      + 'use “Marcar como retirada” no lançamento.</p></form>';

    container.innerHTML =
      '<div class="flex flex-wrap items-center justify-between gap-3">'
      + '<h2 class="text-2xl font-bold text-bgray-900 dark:text-white">'
      + spaceBadge(spaceId, summary.nome)
      + ' <span class="' + MUTED + '">(' + (spaceId === 'casa' ? 'pessoa física' : 'MEI / autônomo') + ')</span></h2>'
      + '<span class="flex flex-wrap gap-2">'
      + '<button type="button" id="fiflow-toggle-values" class="' + BTN + '" aria-pressed="' + hidden + '">'
      + (hidden ? 'Mostrar valores' : 'Ocultar valores') + '</button>'
      + '<a class="' + BTN + '" href="espaco.html?espaco=' + other + '">Ver ' + esc(SP.spaceName(other, store)) + '</a></span></div>'
      + '<p class="' + MUTED + ' mt-1">Nesta página você só vê os valores de ' + esc(summary.nome)
      + ' — do outro espaço, só a ponte.</p>'
      + emptyState
      + '<div class="mt-6 grid grid-cols-1 gap-[24px] lg:grid-cols-2">'
      + spaceCard(summary, 'espaco.html?espaco=' + spaceId, spaceId)
      + '<div class="' + CARD + '"><h3 class="' + TITLE + '">Ponte com o outro espaço</h3>'
      + '<p class="' + MUTED + ' mt-1">Retirada recebida: ' + money(spaceId, summary.ponteEntrada)
      + ' · Retirada enviada: ' + money(spaceId, summary.ponteSaida)
      + ' · Sobrou após a ponte: <strong>' + money(spaceId, summary.sobrouAposPonte) + '</strong></p>'
      + bridgeForm + '</div></div>'
      + '<div id="fiflow-contas-espaco" class="' + CARD + ' mt-6"><h3 class="' + TITLE + '">Contas e cartões — de qual espaço é cada um?</h3>'
      + '<ul class="mt-2">' + accountsHtml + '</ul></div>'
      + '<div class="' + CARD + ' mt-6"><h3 class="' + TITLE + '">Lançamentos recentes deste espaço</h3>' + txHtml + '</div>'
      + '<div class="mt-6 grid grid-cols-1 gap-[24px] lg:grid-cols-2">'
      + '<div class="' + CARD + '"><h3 class="' + TITLE + '">Contas a pagar deste espaço</h3>' + billsHtml + '</div>'
      + '<div class="' + CARD + '"><h3 class="' + TITLE + '">Orçamentos deste espaço</h3>' + budgetsHtml + '</div></div>'
      + '<div class="' + CARD + ' mt-6"><h3 class="' + TITLE + '">Categorias por espaço</h3>'
      + '<p class="' + MUTED + ' mt-1">Vale para orçamentos e contas a pagar da categoria. '
      + 'Lançamento segue a conta (ou o ajuste feito nele).</p><ul class="mt-2">' + categoriesHtml + '</ul></div>'
      + '<p id="fiflow-espaco-feedback" class="' + MUTED + ' mt-4" role="status"></p>';

    bindEspacoActions(container, store, spaceId, summary);
  }

  function feedback(container, message, isError) {
    var el = container.querySelector('#fiflow-espaco-feedback');
    if (el) {
      el.textContent = message;
      el.style.color = isError ? '#DC2626' : '';
    }
  }

  function bindEspacoActions(container, store, spaceId, summary) {
    function run(payload, doneMessage) {
      feedback(container, 'Salvando…');
      postSpacesUpdate(payload).then(function () {
        return fetchStore();
      }).then(function (fresh) {
        renderEspaco(container, fresh, spaceId);
        feedback(container, doneMessage);
      }).catch(function (err) {
        feedback(container, 'Algo falhou aqui. Seus dados estão salvos; tente de novo. (' + err.message + ')', true);
      });
    }
    var toggle = container.querySelector('#fiflow-toggle-values');
    if (toggle) {
      toggle.addEventListener('click', function () {
        setValuesHidden(spaceId, !valuesHidden(spaceId));
        renderEspaco(container, store, spaceId);
      });
    }
    container.querySelectorAll('[data-account-space]').forEach(function (sel) {
      sel.addEventListener('change', function () {
        run({ op: 'set-account-space', accountId: sel.getAttribute('data-account-space'), spaceId: sel.value },
          'Conta atribuída. Os lançamentos dela seguem o espaço da conta.');
      });
    });
    container.querySelectorAll('[data-tx-space]').forEach(function (sel) {
      sel.addEventListener('change', function () {
        run({ op: 'set-tx-space', txId: sel.getAttribute('data-tx-space'), spaceId: sel.value || null },
          'Espaço do lançamento atualizado.');
      });
    });
    container.querySelectorAll('[data-category-space]').forEach(function (sel) {
      sel.addEventListener('change', function () {
        run({ op: 'set-category-space', categoriaId: sel.getAttribute('data-category-space'), spaceId: sel.value },
          'Categoria atribuída ao espaço.');
      });
    });
    container.querySelectorAll('[data-mark-bridge]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        run({ op: 'mark-bridge', txId: btn.getAttribute('data-mark-bridge') },
          'Transferência marcada como retirada (fora de receita/despesa).');
      });
    });
    container.querySelectorAll('[data-unmark-bridge]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        run({ op: 'unmark-bridge', txId: btn.getAttribute('data-unmark-bridge') },
          'Ponte desfeita; o lançamento voltou ao comportamento anterior.');
      });
    });
    var form = container.querySelector('#fiflow-bridge-form');
    if (form) {
      var amountInput = form.querySelector('[name="amount"]');
      var preview = container.querySelector('#fiflow-bridge-preview');
      function updatePreview() {
        var amount = Number(amountInput && amountInput.value) || 0;
        if (!preview) return;
        if (amount <= 0) {
          preview.textContent = 'Informe o valor para ver o efeito antes de salvar.';
          return;
        }
        var efeitoNeste = spaceId === 'casa' ? amount : -amount;
        preview.textContent = 'Prévia: Casa +' + money('casa', amount)
          + ' · Negócio −' + money('negocio', amount)
          + ' · total geral não muda. Sobrou após a ponte aqui: '
          + money(spaceId, summary.sobrouAposPonte + efeitoNeste) + '.';
      }
      if (amountInput) amountInput.addEventListener('input', updatePreview);
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        var data = new FormData(form);
        run({
          op: 'create-bridge',
          amount: Number(data.get('amount')),
          date: String(data.get('date') || ''),
          kind: String(data.get('kind') || 'retirada'),
          fromSpaceId: 'negocio',
          toSpaceId: 'casa'
        }, 'Retirada registrada na ponte Negócio → Casa.');
      });
    }
  }

  function fixNavActive(spaceId) {
    document.querySelectorAll('#fiflow-mobile-bottom-nav a[data-nav-page]').forEach(function (link) {
      var href = link.getAttribute('href') || '';
      link.classList.toggle('is-active', href.indexOf('espaco=' + spaceId) !== -1);
    });
    document.querySelectorAll('.sidebar-wrapper li.item, .sidebar-wrapper-collapse li.item').forEach(function (li) {
      var link = li.querySelector('a[href*="espaco.html"]');
      if (link) li.classList.toggle('active', (link.getAttribute('href') || '').indexOf('espaco=' + spaceId) !== -1);
    });
  }

  function init() {
    var hoje = document.getElementById('fiflow-hoje');
    var espaco = document.getElementById('fiflow-espaco');
    // Gráficos hidratados dentro de "Detalhes do mês" nascem com largura 0
    // enquanto recolhidos; ao abrir, avisa quem desenha para recalcular.
    var detalhes = document.getElementById('fiflow-detalhes-mes');
    if (detalhes) {
      detalhes.addEventListener('toggle', function () {
        if (detalhes.open) {
          global.dispatchEvent(new Event('resize'));
          global.dispatchEvent(new CustomEvent('fiflow:layout-changed'));
        }
      });
    }
    if (!hoje && !espaco) return;
    var params = new URLSearchParams(global.location.search);
    var spaceId = SP.normalizeSpaceId(params.get('espaco')) || 'casa';
    if (espaco) fixNavActive(spaceId);
    fetchStore().then(function (store) {
      if (hoje) renderHoje(hoje, store);
      if (espaco) renderEspaco(espaco, store, spaceId);
    }).catch(function () {
      var msg = '<div class="' + CARD + '"><p class="' + MUTED + '">Não consegui carregar seus dados agora. '
        + 'Se a sessão expirou, <a class="font-semibold text-success-300" href="signin.html">entre de novo</a> '
        + 'e volte — nada foi alterado.</p></div>';
      if (hoje) hoje.innerHTML = msg;
      if (espaco) espaco.innerHTML = msg;
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})(window);
