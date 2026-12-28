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

  // Capacidades: só mostra o botão se o servidor habilitar a Malvo.
  fetch('/api/malvo/status', { headers: authHeaders() })
    .then(function (res) { return res.ok ? res.json() : null; })
    .then(function (data) {
      if (data && data.enabled) btn.hidden = false;
    })
    .catch(function () { /* provedor indisponível: botão segue oculto */ });
})();
