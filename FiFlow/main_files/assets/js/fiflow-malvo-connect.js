// assets/js/fiflow-malvo-connect.js
// Teste de conexão Open Finance com a Malvo (SEGUNDO provedor, Sandbox).
//
// Só atua na tela de Conexões (integrations.html): consulta
// GET /api/malvo/status e, se o provedor estiver habilitado no servidor,
// mostra o botão secundário "Testar Malvo (Sandbox)". O clique pede um
// connect token (POST /api/malvo/connect-token), abre o Malvo Connect
// hospedado (https://malvo.io/connect?token=...) num modal com iframe e
// escuta os eventos postMessage do widget. No sucesso, o itemId volta e
// disparamos POST /api/malvo/sync — que registra a conexão e ingere
// contas/transações pelo mesmo motor da Pluggy. Sem a flag no servidor,
// este script não mostra nada e nenhuma chamada extra é feita.
(function () {
  'use strict';

  var btn = document.getElementById('fiflowMalvoTestBtn');
  var statusEl = document.getElementById('fiflow-malvo-status');
  if (!btn) return;

  var CONNECT_ORIGIN = 'https://malvo.io';

  function authHeaders(extra) {
    var headers = Object.assign({}, extra || {});
    try {
      var token = window.FiFlowSupabaseAuth && window.FiFlowSupabaseAuth.getToken
        ? window.FiFlowSupabaseAuth.getToken()
        : null;
      if (token) headers['Authorization'] = 'Bearer ' + token;
      if (localStorage.getItem('fiflow_signed_out') === 'true') {
        headers['X-FiFlow-Signed-Out'] = 'true';
      }
    } catch (e) { /* sem token: a API responde 401 e tratamos abaixo */ }
    return headers;
  }

  function setStatus(text, isError) {
    if (!statusEl) return;
    statusEl.textContent = text || '';
    statusEl.classList.toggle('hidden', !text);
    statusEl.style.color = isError ? '#dc2626' : '';
  }

  // Mensagem pós-reload (o sync termina e a página recarrega para a store
  // nova aparecer nas telas, igual ao fluxo da Pluggy).
  try {
    var pendingMsg = sessionStorage.getItem('fiflow_malvo_sync_msg');
    if (pendingMsg) {
      sessionStorage.removeItem('fiflow_malvo_sync_msg');
      setStatus(pendingMsg, false);
    }
  } catch (e) { /* sessionStorage indisponível */ }

  function syncMalvoItem(itemId) {
    setStatus('Conexão Malvo concluída. Sincronizando contas e lançamentos...', false);
    return fetch('/api/malvo/sync', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ itemId: itemId })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) throw new Error(data.error || 'Falha ao sincronizar a conexão Malvo.');
        var msg = (data.bankName || 'Instituição') + ' conectada via Malvo: ' +
          (data.accountsCount || 0) + ' conta(s), ' +
          (data.newTransactionsCount || 0) + ' lançamento(s) novo(s). Status: ' +
          (data.connectionStatus || 'connected') + '.';
        try { sessionStorage.setItem('fiflow_malvo_sync_msg', msg); } catch (e) { /* segue sem reload msg */ }
        window.location.reload();
      });
    }).catch(function (err) {
      setStatus('Banco conectado na Malvo, mas a sincronização falhou: ' + err.message, true);
      btn.disabled = false;
    });
  }

  function closeModal(modal) {
    if (modal && modal.parentNode) modal.parentNode.removeChild(modal);
    window.removeEventListener('message', onWidgetMessage);
  }

  var activeModal = null;
  function onWidgetMessage(event) {
    if (event.origin !== CONNECT_ORIGIN) return;
    var data = event.data || {};
    // O widget hospedado encaminha eventos `malvo:*`; o sucesso carrega o
    // item criado. Formatos aceitos: {type:'malvo:success', item:{id}},
    // {event:'success', itemId} e variações com data aninhado.
    var payload = data.data && typeof data.data === 'object' ? data.data : data;
    var type = String(data.type || data.event || payload.type || payload.event || '').toLowerCase();
    var itemId = (payload.item && payload.item.id) || payload.itemId || payload.item_id || null;
    if (itemId && (type.indexOf('success') !== -1 || type.indexOf('item') !== -1 || type === '')) {
      closeModal(activeModal);
      activeModal = null;
      syncMalvoItem(String(itemId));
    } else if (type.indexOf('error') !== -1) {
      closeModal(activeModal);
      activeModal = null;
      setStatus('A conexão na Malvo foi encerrada com erro. Tente novamente.', true);
      btn.disabled = false;
    } else if (type.indexOf('close') !== -1 || type.indexOf('exit') !== -1) {
      closeModal(activeModal);
      activeModal = null;
      setStatus('Janela da Malvo fechada. Se você concluiu a autorização e nada sincronizou, clique de novo e finalize o fluxo.', false);
      btn.disabled = false;
    }
  }

  function openMalvoConnect(connectToken) {
    var modal = document.createElement('div');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-label', 'Conectar banco via Malvo');
    modal.style.cssText = 'position:fixed;inset:0;z-index:10000;background:rgba(0,0,0,0.55);display:flex;align-items:center;justify-content:center;padding:16px;';
    modal.innerHTML =
      '<div style="background:#fff;border-radius:16px;width:100%;max-width:480px;height:min(720px,92vh);display:flex;flex-direction:column;overflow:hidden;">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid #e5e7eb;">' +
      '<strong style="font-size:14px;">Conectar via Malvo (Sandbox)</strong>' +
      '<button type="button" data-malvo-close style="font-size:13px;font-weight:600;padding:6px 10px;">Fechar</button>' +
      '</div>' +
      '<iframe title="Malvo Connect" style="flex:1;border:0;width:100%;" allow="clipboard-write"></iframe>' +
      '</div>';
    modal.querySelector('iframe').src = CONNECT_ORIGIN + '/connect?token=' + encodeURIComponent(connectToken);
    modal.querySelector('[data-malvo-close]').addEventListener('click', function () {
      closeModal(modal);
      if (activeModal === modal) activeModal = null;
      btn.disabled = false;
      setStatus('Janela da Malvo fechada antes da sincronização.', false);
    });
    document.body.appendChild(modal);
    activeModal = modal;
    window.addEventListener('message', onWidgetMessage);
  }

  btn.addEventListener('click', function () {
    btn.disabled = true;
    setStatus('Gerando acesso seguro à Malvo...', false);
    fetch('/api/malvo/connect-token', {
      method: 'POST',
      headers: authHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({})
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok || !data.connectToken) {
          throw new Error(data.error || 'Não foi possível iniciar a conexão Malvo.');
        }
        setStatus('Conclua a autorização na janela da Malvo.', false);
        openMalvoConnect(data.connectToken);
      });
    }).catch(function (err) {
      setStatus(err.message, true);
      btn.disabled = false;
    });
  });

  // --- Selo Sandbox -----------------------------------------------------
  // Em ambiente Sandbox da Malvo, os dados são FICTÍCIOS (demonstração).
  // Sem um aviso bem visível, o usuário confunde saldo de teste com saldo
  // real (aconteceu em 28/12/2026: uma conexão demo "Bradesco" com saldo
  // de R$ 200 mil foi levada a sério). Banner fixo + selo por card de
  // conexão Malvo, reaplicados via MutationObserver porque o grid é
  // re-renderizado pelo fiflow-data.js.
  function collectMalvoItemIdsFromCache() {
    var ids = [];
    try {
      var raw = localStorage.getItem('fiflow_v2_store_cache_v5');
      var parsed = raw ? JSON.parse(raw) : null;
      var accounts = (parsed && (parsed.accounts || (parsed.store && parsed.store.accounts) || (parsed.data && parsed.data.accounts))) || [];
      accounts.forEach(function (a) {
        if (a && a.provider === 'malvo' && a.itemId) ids.push(String(a.itemId));
      });
    } catch (e) { /* cache indisponível: banner continua valendo */ }
    return ids;
  }

  function applySandboxBadges(itemIds) {
    var grid = document.getElementById('fiflow-connected-banks-grid');
    if (!grid || !grid.parentNode) return;
    if (!document.getElementById('fiflow-malvo-sandbox-banner')) {
      var banner = document.createElement('div');
      banner.id = 'fiflow-malvo-sandbox-banner';
      banner.setAttribute('role', 'alert');
      banner.style.cssText = 'margin-bottom:16px;border:1px solid #f59e0b;background:#fffbeb;color:#92400e;border-radius:12px;padding:12px 16px;font-size:13px;font-weight:600;';
      banner.textContent = 'Ambiente Sandbox da Malvo — dados de teste: as conexões feitas pela Malvo neste ambiente exibem dados fictícios de demonstração (saldos e lançamentos de exemplo), não os dados reais do seu banco.';
      grid.parentNode.insertBefore(banner, grid);
    }
    if (!itemIds || itemIds.length === 0) return;
    grid.querySelectorAll('[data-conn-id]').forEach(function (card) {
      var connId = card.getAttribute('data-conn-id');
      if (!connId || itemIds.indexOf(connId) === -1) return;
      if (card.querySelector('.fiflow-malvo-sandbox-badge')) return;
      var badge = document.createElement('div');
      badge.className = 'fiflow-malvo-sandbox-badge';
      badge.style.cssText = 'display:inline-flex;align-items:center;border-radius:9999px;background:#f59e0b;color:#451a03;font-size:11px;font-weight:800;padding:4px 10px;margin-bottom:10px;letter-spacing:0.02em;';
      badge.textContent = 'SANDBOX — DADOS DE TESTE (MALVO)';
      card.insertBefore(badge, card.firstChild);
    });
  }

  function initSandboxUi() {
    var run = function () { applySandboxBadges(collectMalvoItemIdsFromCache()); };
    run();
    var grid = document.getElementById('fiflow-connected-banks-grid');
    if (grid && window.MutationObserver) {
      var pending = false;
      var obs = new MutationObserver(function () {
        if (pending) return;
        pending = true;
        setTimeout(function () { pending = false; run(); }, 60);
      });
      obs.observe(grid, { childList: true });
    }
  }

  // Capacidades: só mostra o botão se o servidor habilitar a Malvo.
  fetch('/api/malvo/status', { headers: authHeaders() })
    .then(function (res) { return res.ok ? res.json() : null; })
    .then(function (data) {
      if (data && data.enabled) {
        btn.hidden = false;
        if (data.environment === 'sandbox') initSandboxUi();
      }
    })
    .catch(function () { /* provedor indisponível: botão segue oculto */ });
})();
