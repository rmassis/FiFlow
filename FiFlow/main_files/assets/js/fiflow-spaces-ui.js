// UI da Fase 3 Casa + Negócio: Hoje (ação primeiro + Casa × Negócio) e
// página do espaço (espaco.html?espaco=casa|negocio). Lê a mesma store e
// os mesmos seletores das outras telas — nenhum número inventado. Grava
// só pela ação spaces-update do servidor (leitura fresca lá), nunca
// sobrescrevendo a store inteira com a cópia da aba.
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

  var CARD = 'rounded-lg bg-white p-5 dark:border dark:border-darkblack-400 dark:bg-darkblack-600';
  var TITLE = 'text-lg font-semibold text-bgray-900 dark:text-white';
  var MUTED = 'text-sm text-bgray-500 dark:text-bgray-50';
  var BIG = 'text-3xl font-bold tabular-nums text-bgray-900 dark:text-white';
  var BTN = 'inline-flex items-center gap-2 rounded-xl bg-success-300 px-4 py-2 text-sm font-semibold text-white';
  var SELECT = 'rounded-lg border border-bgray-200 bg-white px-2 py-1 text-sm text-bgray-900 dark:border-darkblack-400 dark:bg-darkblack-500 dark:text-white';

  function spaceCard(summary, href) {
    var ponte = '';
    if (summary.ponteEntrada > 0) {
      ponte += '<p class="' + MUTED + '">Retirada recebida do outro espaço: <strong>' + brl(summary.ponteEntrada) + '</strong> (não é receita)</p>';
    }
    if (summary.ponteSaida > 0) {
      ponte += '<p class="' + MUTED + '">Retirada para o outro espaço: <strong>' + brl(summary.ponteSaida) + '</strong> (não é despesa)</p>';
    }
    var empty = summary.temContas ? '' :
      '<p class="' + MUTED + '">Ainda sem contas neste espaço. Atribua uma conta para começar a separar.</p>';
    return '<div class="' + CARD + '">'
      + '<div class="flex items-center justify-between gap-2"><h3 class="' + TITLE + '">' + esc(summary.nome) + '</h3>'
      + '<a class="text-sm font-semibold text-success-300" href="' + href + '">Abrir</a></div>'
      + empty
      + '<p class="' + MUTED + ' mt-3">Sobrou no mês</p>'
      + '<p class="' + BIG + '">' + brl(summary.sobrou) + '</p>'
      + '<p class="' + MUTED + '">Entrou ' + brl(summary.receita) + ' · Saiu ' + brl(summary.despesa) + '</p>'
      + ponte
      + '<p class="' + MUTED + ' mt-2">Saldo em contas: ' + brl(summary.saldoContas)
      + (summary.faturaAberta > 0 ? ' · Fatura aberta: ' + brl(summary.faturaAberta) : '')
      + '</p>'
      + '<p class="' + MUTED + '">Contas a pagar abertas: ' + summary.contasPagarAbertasCount
      + ' (' + brl(summary.contasPagarAbertasTotal) + ')'
      + (summary.contasPagarAtrasadasCount > 0
        ? ' · <strong>' + summary.contasPagarAtrasadasCount + ' atrasada(s)</strong>' : '')
      + '</p></div>';
  }

  function renderHoje(container, store) {
    var model = SEL.buildNormalizedModel(store);
    var period = model.today.period;
    var resumo = SP.summarizeSpaces(model, store, { period: period });
    var actions = SP.buildHojeActions(model, store, { period: period });
    var upcoming = (model.contasPagarCanonicas || model.contasPagar || [])
      .filter(function (b) { return b.status !== 'paga' && b.vencimento >= model.today.iso; })
      .sort(function (a, b) { return String(a.vencimento).localeCompare(String(b.vencimento)); })
      .slice(0, 5);

    var actionsHtml = actions.length === 0
      ? '<p class="' + MUTED + '">Nada pendente agora. Tudo em dia por aqui.</p>'
      : '<ul class="mt-2 space-y-2">' + actions.map(function (a) {
        return '<li class="flex flex-wrap items-center justify-between gap-2">'
          + '<span class="text-bgray-900 dark:text-white">' + esc(a.title)
          + (a.total != null ? ' — <strong>' + brl(a.total) + '</strong>' : '') + '</span>'
          + '<a class="' + BTN + '" href="' + esc(a.href) + '">Resolver</a></li>';
      }).join('') + '</ul>';

    var upcomingHtml = upcoming.length === 0 ? '' :
      '<div class="' + CARD + ' mt-6"><h3 class="' + TITLE + '">O que vem aí</h3><ul class="mt-2 space-y-1">'
      + upcoming.map(function (b) {
        return '<li class="flex flex-wrap justify-between gap-2"><span class="text-bgray-900 dark:text-white">'
          + esc(b.descricao) + '</span><span class="' + MUTED + '">' + fmtDate(b.vencimento)
          + ' · ' + brl(b.valor) + '</span></li>';
      }).join('') + '</ul></div>';

    container.innerHTML =
      '<div class="' + CARD + '"><h2 class="' + TITLE + '">Precisa da sua ação agora</h2>' + actionsHtml + '</div>'
      + '<h2 class="' + TITLE + ' mt-6 mb-3">Cenário geral — Casa × Negócio</h2>'
      + '<div class="grid grid-cols-1 gap-[24px] lg:grid-cols-2">'
      + spaceCard(resumo.casa, 'espaco.html?espaco=casa')
      + spaceCard(resumo.negocio, 'espaco.html?espaco=negocio')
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
    return '<li class="flex flex-wrap items-center justify-between gap-2 border-b border-bgray-100 py-2 dark:border-darkblack-500">'
      + '<span class="min-w-0"><span class="block truncate text-bgray-900 dark:text-white">' + esc(tx.descricao) + '</span>'
      + '<span class="' + MUTED + '">' + fmtDate(tx.data) + ' · ' + esc(label) + ' · ' + esc(tx.accountName || '') + '</span></span>'
      + '<span class="flex items-center gap-2"><strong class="tabular-nums text-bgray-900 dark:text-white">'
      + sign + brl(amount) + '</strong>' + controls + '</span></li>';
  }

  function renderEspaco(container, store, spaceId) {
    var model = SEL.buildNormalizedModel(store);
    var period = model.today.period;
    var resumo = SP.summarizeSpaces(model, store, { period: period });
    var summary = resumo[spaceId];
    var other = spaceId === 'casa' ? 'negocio' : 'casa';
    var filtered = SP.filterModelBySpace(model, store, spaceId);
    var accountsById = new Map(model.contas.map(function (c) { return [String(c.id), c]; }));
    document.title = summary.nome + ' - FiFlow';

    var emptyState = summary.temContas ? '' :
      '<div class="' + CARD + ' mt-6"><h3 class="' + TITLE + '">'
      + (spaceId === 'negocio' ? 'Seu Negócio ainda não tem contas' : 'Sua Casa ainda não tem contas')
      + '</h3><p class="' + MUTED + ' mt-1">Nada some: enquanto nenhuma conta for atribuída aqui, '
      + 'tudo continua na Casa e os totais de sempre são preservados. Para separar, escolha o espaço '
      + 'de cada conta na lista abaixo — dá para mudar quando quiser.</p></div>';

    var accountsHtml = model.contas.map(function (acc) {
      var current = SP.getAccountSpace(acc, store).spaceId;
      var amount = acc.tipo === 'cartao'
        ? 'Fatura aberta ' + brl(acc.faturaAberta) : 'Saldo ' + brl(acc.saldo);
      return '<li class="flex flex-wrap items-center justify-between gap-2 border-b border-bgray-100 py-2 dark:border-darkblack-500">'
        + '<span><span class="block text-bgray-900 dark:text-white">' + esc(acc.nome) + '</span>'
        + '<span class="' + MUTED + '">' + esc(acc.bankLabel || '') + ' · ' + amount + '</span></span>'
        + '<select class="' + SELECT + '" data-account-space="' + esc(acc.id) + '" aria-label="Espaço da conta">'
        + '<option value="casa"' + (current === 'casa' ? ' selected' : '') + '>Casa</option>'
        + '<option value="negocio"' + (current === 'negocio' ? ' selected' : '') + '>Negócio</option>'
        + '</select></li>';
    }).join('');

    var recentTx = filtered.lancamentos.slice(0, 20);
    var txHtml = recentTx.length === 0
      ? '<p class="' + MUTED + ' mt-2">Nenhum lançamento neste espaço ainda.</p>'
      : '<ul class="mt-2">' + recentTx.map(function (tx) { return txRow(tx, spaceId, store); }).join('') + '</ul>';

    var bills = filtered.contasPagar.filter(function (b) { return b.status !== 'paga'; })
      .sort(function (a, b) { return String(a.vencimento).localeCompare(String(b.vencimento)); });
    var billsHtml = bills.length === 0
      ? '<p class="' + MUTED + ' mt-2">Nenhuma conta a pagar aberta neste espaço.</p>'
      : '<ul class="mt-2 space-y-1">' + bills.slice(0, 10).map(function (b) {
        return '<li class="flex flex-wrap justify-between gap-2"><span class="text-bgray-900 dark:text-white">'
          + esc(b.descricao) + (b.status === 'atrasada' ? ' <strong>(atrasada)</strong>' : '')
          + '</span><span class="' + MUTED + '">' + fmtDate(b.vencimento) + ' · ' + brl(b.valor) + '</span></li>';
      }).join('') + '</ul>';

    var budgetsHtml = filtered.orcamentos.length === 0
      ? '<p class="' + MUTED + ' mt-2">Nenhum orçamento neste espaço.</p>'
      : '<ul class="mt-2 space-y-1">' + filtered.orcamentos.map(function (o) {
        return '<li class="flex flex-wrap justify-between gap-2"><span class="text-bgray-900 dark:text-white">'
          + esc(o.categoriaId) + '</span><span class="' + MUTED + '">limite ' + brl(o.valorLimite) + '</span></li>';
      }).join('') + '</ul>';

    var categories = Array.from(new Set(
      (model.orcamentos || []).map(function (o) { return o.categoriaId; })
        .concat(['DAS / MEI / Simples Nacional'])
    )).sort();
    var categoriesHtml = categories.map(function (cat) {
      var current = SP.getCategorySpace(cat, store).spaceId;
      return '<li class="flex flex-wrap items-center justify-between gap-2 border-b border-bgray-100 py-2 dark:border-darkblack-500">'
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
      + '<button type="submit" class="' + BTN + '">Registrar retirada do Negócio para a Casa</button>'
      + '<p class="' + MUTED + ' w-full">A ponte é só um rótulo entre espaços: não vira receita da Casa '
      + 'nem despesa do Negócio, e não mexe no saldo das contas. Se a transferência já está no extrato, '
      + 'use “Marcar como retirada” no lançamento.</p></form>';

    container.innerHTML =
      '<div class="flex flex-wrap items-center justify-between gap-3">'
      + '<h2 class="text-2xl font-bold text-bgray-900 dark:text-white">' + esc(summary.nome)
      + ' <span class="' + MUTED + '">(' + (spaceId === 'casa' ? 'pessoa física' : 'MEI / autônomo') + ')</span></h2>'
      + '<a class="' + BTN + '" href="espaco.html?espaco=' + other + '">Ver ' + esc(SP.spaceName(other, store)) + '</a></div>'
      + emptyState
      + '<div class="mt-6 grid grid-cols-1 gap-[24px] lg:grid-cols-2">'
      + spaceCard(summary, 'espaco.html?espaco=' + spaceId)
      + '<div class="' + CARD + '"><h3 class="' + TITLE + '">Ponte com o outro espaço</h3>'
      + '<p class="' + MUTED + ' mt-1">Retirada recebida: ' + brl(summary.ponteEntrada)
      + ' · Retirada enviada: ' + brl(summary.ponteSaida)
      + ' · Sobrou após a ponte: <strong>' + brl(summary.sobrouAposPonte) + '</strong></p>'
      + bridgeForm + '</div></div>'
      + '<div class="' + CARD + ' mt-6"><h3 class="' + TITLE + '">Contas e cartões — de qual espaço é cada um?</h3>'
      + '<ul class="mt-2">' + accountsHtml + '</ul></div>'
      + '<div class="' + CARD + ' mt-6"><h3 class="' + TITLE + '">Lançamentos recentes deste espaço</h3>' + txHtml + '</div>'
      + '<div class="mt-6 grid grid-cols-1 gap-[24px] lg:grid-cols-2">'
      + '<div class="' + CARD + '"><h3 class="' + TITLE + '">Contas a pagar deste espaço</h3>' + billsHtml + '</div>'
      + '<div class="' + CARD + '"><h3 class="' + TITLE + '">Orçamentos deste espaço</h3>' + budgetsHtml + '</div></div>'
      + '<div class="' + CARD + ' mt-6"><h3 class="' + TITLE + '">Categorias por espaço</h3>'
      + '<p class="' + MUTED + ' mt-1">Vale para orçamentos e contas a pagar da categoria. '
      + 'Lançamento segue a conta (ou o ajuste feito nele).</p><ul class="mt-2">' + categoriesHtml + '</ul></div>'
      + '<p id="fiflow-espaco-feedback" class="' + MUTED + ' mt-4" role="status"></p>';

    void accountsById;
    bindEspacoActions(container, spaceId);
  }

  function feedback(container, message, isError) {
    var el = container.querySelector('#fiflow-espaco-feedback');
    if (el) {
      el.textContent = message;
      el.style.color = isError ? '#DC2626' : '';
    }
  }

  function bindEspacoActions(container, spaceId) {
    function run(payload, doneMessage) {
      feedback(container, 'Salvando…');
      postSpacesUpdate(payload).then(function () {
        return fetchStore();
      }).then(function (store) {
        renderEspaco(container, store, spaceId);
        feedback(container, doneMessage);
      }).catch(function (err) {
        feedback(container, 'Não consegui salvar: ' + err.message, true);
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
