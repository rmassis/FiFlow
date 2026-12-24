// Casa + Empresa: abas Casa|Empresa(|Tudo) nas telas atuais, totais por
// aba e mover lançamento/conta/categoria entre mundos com rastreabilidade
// (spaces-update no servidor). Mesmo layout/componentes: só a barra de
// abas no padrão das abas internas que já existem (Contas a pagar).
(function (global) {
  'use strict';
  var SP = global.FiFlowSpaces;
  var SEL = global.FiFlowSelectors;
  if (!SP || !SEL) return;

  function brl(v) {
    return (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  }
  function page() {
    return (global.location.pathname.split('/').pop() || 'index.html').toLowerCase();
  }
  function mundoAtual() {
    var m = '';
    try { m = String(new URLSearchParams(global.location.search).get('mundo') || '').toLowerCase(); } catch (e) { /* sem URL */ }
    if (m === 'casa' || m === 'pf') return 'casa';
    if (m === 'empresa' || m === 'negocio' || m === 'pj') return 'negocio';
    if (m === 'tudo' || m === 'all') return 'all';
    return (page() === 'bills.html' || page() === 'budgets.html') ? 'casa' : 'all';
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
  function refresh() {
    if (global.FiFlowApp && global.FiFlowApp.refreshData) {
      return global.FiFlowApp.refreshData({ syncPluggy: false });
    }
    global.location.reload();
    return Promise.resolve();
  }
  function mover(payload, mensagem) {
    postSpacesUpdate(payload).then(refresh).catch(function (err) {
      global.alert('Algo falhou aqui. Seus dados estão salvos; tente de novo. (' + err.message + ')');
    });
    void mensagem;
  }

  // Mover entre mundos (delegação: sobrevive à re-hidratação das listas)
  document.addEventListener('change', function (e) {
    var sel = e.target.closest && e.target.closest('[data-tx-space-move]');
    if (!sel) return;
    mover({ op: 'set-tx-space', txId: sel.getAttribute('data-tx-space-move'), spaceId: sel.value || null });
  });
  document.addEventListener('click', function (e) {
    var acc = e.target.closest && e.target.closest('[data-account-space-move]');
    if (acc) {
      e.preventDefault(); e.stopPropagation();
      mover({
        op: 'set-account-space',
        accountId: acc.getAttribute('data-account-space-move'),
        spaceId: acc.getAttribute('data-account-space-target')
      });
      return;
    }
    var cat = e.target.closest && e.target.closest('[data-cat-space-toggle]');
    if (cat) {
      e.preventDefault(); e.stopPropagation();
      mover({
        op: 'set-category-space',
        categoriaId: cat.getAttribute('data-cat-space-toggle'),
        spaceId: cat.getAttribute('data-cat-space-current') === 'negocio' ? 'casa' : 'negocio'
      });
    }
  }, true);

  // Totais por aba a partir da mesma store/seletores (mês atual)
  function totaisPorAba(store) {
    var model = SEL.buildNormalizedModel(store);
    var resumo = SP.summarizeSpaces(model, store, { period: model.today.period });
    var p = page();
    if (p === 'bills.html') {
      return {
        casa: resumo.casa.contasPagarAbertasCount + ' abertas · ' + brl(resumo.casa.contasPagarAbertasTotal),
        negocio: resumo.negocio.contasPagarAbertasCount + ' abertas · ' + brl(resumo.negocio.contasPagarAbertasTotal)
      };
    }
    if (p === 'budgets.html') {
      return {
        casa: resumo.casa.orcamentosCount + ' orçamentos · limite ' + brl(resumo.casa.orcamentosLimiteTotal),
        negocio: resumo.negocio.orcamentosCount + ' orçamentos · limite ' + brl(resumo.negocio.orcamentosLimiteTotal)
      };
    }
    return {
      casa: 'Sobrou ' + brl(resumo.casa.sobrou),
      negocio: 'Sobrou ' + brl(resumo.negocio.sobrou),
      all: 'Casa + Empresa'
    };
  }

  function initAbas() {
    var bar = document.getElementById('fiflow-mundo-tabs');
    if (!bar) return;
    var atual = mundoAtual();
    bar.querySelectorAll('[data-mundo-tab]').forEach(function (link) {
      var mundo = link.getAttribute('data-mundo-tab');
      var active = mundo === atual;
      link.className = active
        ? 'rounded-lg bg-success-300 px-5 py-2.5 text-sm font-bold text-white transition'
        : 'inline-flex items-center gap-2 rounded-lg border border-bgray-300 px-5 py-2.5 text-sm font-semibold text-bgray-700 transition hover:bg-bgray-50 dark:border-darkblack-400 dark:text-white dark:hover:bg-darkblack-500';
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
      var url = new URL(global.location.href);
      url.searchParams.set('mundo', mundo === 'negocio' ? 'empresa' : (mundo === 'all' ? 'tudo' : 'casa'));
      link.href = url.pathname.split('/').pop() + url.search;
    });
    fetch('/api/store', { headers: authHeaders() })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (store) {
        if (!store) return;
        var totais = totaisPorAba(store);
        bar.querySelectorAll('[data-mundo-total]').forEach(function (el) {
          var mundo = el.getAttribute('data-mundo-total');
          if (totais[mundo]) el.textContent = totais[mundo];
        });
      })
      .catch(function () { /* totais são apoio; a tela já mostra os números */ });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initAbas);
  else initAbas();
})(window);
