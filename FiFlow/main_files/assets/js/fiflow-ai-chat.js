// assets/js/fiflow-ai-chat.js — Copiloto IA FiFlow (Generative UI + Dual-Mode conectado diretamente ao banco de dados)

(function (global) {
  'use strict';

  // Máximo 3 chips contextuais (decisão 27/12/2026): o restante das
  // especialidades roda por dentro, acionado por conversa natural.
  const DEFAULT_CHIPS = [
    { label: 'Atenção hoje', prompt: 'O que precisa da minha atenção hoje?', immediate: true },
    { label: 'Organizar com segurança', prompt: 'Organize minhas pendências com segurança', immediate: true },
    { label: 'Identificar pessoas', prompt: 'identificar pessoas', immediate: true }
  ];

  const CATEGORY_BAR_COLORS = ['#10B981', '#0EA5E9', '#8B5CF6', '#F59E0B', '#EC4899', '#64748B'];

  const brlFmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
  const brlCompactFmt = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

  let liveContextStats = {
    userFirstName: '',
    transactionsCount: 0,
    rulesCount: 0,
    accountsCount: 0
  };
  let messages = [];
  // Contexto híbrido: cada chat é uma conversa guardada no servidor
  // (resumo + mensagens recentes, 180 dias). "Nova" começa outra sem
  // apagar a anterior nem perder preferências. Modo efêmero não grava.
  let conversationId = null;
  let contextMode = 'persistent';
  // Conversa do Copiloto é POR USUÁRIO: o id guardado carrega o dono e só
  // é retomado se a sessão atual for do mesmo user_id. Sem isso, a troca
  // de login no mesmo navegador retomava a conversa (e o contexto) da
  // conta anterior.
  function currentCopilotUserId() {
    try {
      const u = JSON.parse(localStorage.getItem('fiflow_auth_user') || 'null');
      if (u?.id) return String(u.id);
    } catch { }
    try {
      const token = global.FiFlowSupabaseAuth?.getToken?.() || localStorage.getItem('fiflow_access_token') || '';
      const parts = String(token).split('.');
      if (parts.length === 3) {
        const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
        if (payload?.sub) return String(payload.sub);
      }
    } catch { }
    return null;
  }
  try {
    const rawConv = sessionStorage.getItem('fiflow_copilot_conversation_id') || null;
    if (rawConv) {
      try {
        const parsedConv = JSON.parse(rawConv);
        const me = currentCopilotUserId();
        if (parsedConv && parsedConv.id && me && String(parsedConv.userId || '') === me) {
          conversationId = String(parsedConv.id);
        } else {
          sessionStorage.removeItem('fiflow_copilot_conversation_id');
        }
      } catch {
        // Formato antigo (id puro, sem dono): não é seguro retomar.
        sessionStorage.removeItem('fiflow_copilot_conversation_id');
      }
    }
    contextMode = localStorage.getItem('fiflow_copilot_context_mode') === 'ephemeral' ? 'ephemeral' : 'persistent';
  } catch { }
  function setConversationId(id) {
    conversationId = id || null;
    try {
      if (conversationId) {
        sessionStorage.setItem('fiflow_copilot_conversation_id', JSON.stringify({ id: conversationId, userId: currentCopilotUserId() }));
      } else sessionStorage.removeItem('fiflow_copilot_conversation_id');
    } catch { }
  }
  function setContextMode(mode) {
    contextMode = mode === 'ephemeral' ? 'ephemeral' : 'persistent';
    try { localStorage.setItem('fiflow_copilot_context_mode', contextMode); } catch { }
    showAiToast(contextMode === 'ephemeral' ? 'Modo efêmero: conversas não serão guardadas.' : 'Conversas voltarão a ser guardadas.');
  }
  async function downloadContextExport() {
    try {
      const headers = global.FiFlowApp?.getAuthHeaders ? global.FiFlowApp.getAuthHeaders() : {};
      const resp = await fetch('/api/ai/assistant?context=export', { headers });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = 'fiflow-copiloto-contexto.json';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      showAiToast('Contexto exportado.');
    } catch (err) {
      showAiToast('Não consegui exportar agora. Tente de novo em instantes.');
    }
  }
  // Mesma ordem estável do backend: cronológica e, no empate de
  // horário (pergunta/resposta gravadas juntas), user antes de assistant.
  function sortRestoredMessages(list = []) {
    return (Array.isArray(list) ? list : [])
      .map((m, index) => ({ m, index }))
      .sort((a, b) => {
        const seqA = Number(a.m?.seq), seqB = Number(b.m?.seq);
        if (Number.isFinite(seqA) && Number.isFinite(seqB) && seqA !== seqB) return seqA - seqB;
        const timeA = Date.parse(a.m?.created_at || '') || Number(a.m?.ts) || 0;
        const timeB = Date.parse(b.m?.created_at || '') || Number(b.m?.ts) || 0;
        if (timeA !== timeB) return timeA - timeB;
        const roleA = a.m?.role === 'assistant' ? 1 : 0;
        const roleB = b.m?.role === 'assistant' ? 1 : 0;
        if (roleA !== roleB) return roleA - roleB;
        return a.index - b.index;
      })
      .map(({ m }) => m);
  }
  let latestContextLoaded = false;
  async function loadLatestConversation() {
    if (latestContextLoaded || contextMode === 'ephemeral') return;
    latestContextLoaded = true;
    try {
      const headers = global.FiFlowApp?.getAuthHeaders ? global.FiFlowApp.getAuthHeaders() : {};
      const resp = await fetch('/api/ai/assistant?context=latest', { headers });
      if (!resp.ok) return;
      const data = await resp.json().catch(() => ({}));
      const conv = data.conversation;
      if (!conv?.id || !Array.isArray(conv.messages) || !conv.messages.length) return;
      if (messages.some((m) => !m.isWelcome)) return; // usuário já começou
      setConversationId(conv.id);
      // Saudação volta no topo da conversa restaurada (estado coerente
      // com conversa nova); ela não entra no histórico enviado ao modelo.
      messages = [buildWelcomeMessage(), ...sortRestoredMessages(conv.messages).map((m) => ({
        role: m.role === 'assistant' ? 'assistant' : 'user',
        text: String(m.content || ''),
        actions: [], uiBlocks: [], interactiveActions: [],
        ts: Date.parse(m.created_at) || Date.now()
      }))];
      renderMessages();
    } catch { }
  }
  let isSending = false;
  let quickChips = [...DEFAULT_CHIPS];
  const currentMode = 'agent'; // Copiloto único: agente sempre ativo, sem seletor de modo
  let selectedModel = 'fiflow-analytical';
  let toastTimer = null;
  let lastCapLoadTs = 0;
  const chartSeriesRegistry = new Map();

  function escapeHtml(str = '') {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBRL(val) {
    return brlFmt.format(Number(val) || 0);
  }

  function formatBRLShort(val) {
    const n = Number(val) || 0;
    return Math.abs(n) >= 1000 ? brlCompactFmt.format(n) : brlFmt.format(n);
  }

  function wrapMoneyHtml(formattedText) {
    const safe = escapeHtml(formattedText);
    return `<span class="fiflow-ai-money" data-money="true" data-money-raw="${safe}">${safe}</span>`;
  }

  // Normaliza espaços ao redor de valores e datas para o texto do Copiloto
  // nunca sair colado ("deR$ 15,60para", "em10/01/2027"): espaço não-quebrável
  // do Intl vira espaço comum e falta de espaço é corrigida dos dois lados.
  function normalizeCopilotText(text = '') {
    return String(text || '')
      .replace(/[\u00a0\u202f]/g, ' ')
      .replace(/([A-Za-zÀ-ÿ0-9])(R\$)/g, '$1 $2')
      .replace(/(R\$)(\d)/g, '$1 $2')
      .replace(/(R\$\s*[\d.]+,\d{2})([A-Za-zÀ-ÿ])/g, '$1 $2')
      .replace(/([A-Za-zÀ-ÿ])(\d{2}\/\d{2}\/\d{4})/g, '$1 $2')
      .replace(/(\d{2}\/\d{2}\/\d{4})([A-Za-zÀ-ÿ])/g, '$1 $2')
      .replace(/[ \t]{2,}/g, ' ');
  }

  function maskMoneyInEscapedHtml(escaped = '') {
    // O espaço ANTES do valor fica fora do span: se ele entrar no span, a
    // máscara de privacidade apaga o espaço e o texto cola ("deR$ •••••para").
    return String(escaped || '').replace(
      /(^|\s)(-?R\$\s*[\d.]+(?:,\d{1,2})?(?:[kKmMbB])?)/g,
      '$1<span class="fiflow-ai-money" data-money="true" data-money-raw="$2">$2</span>'
    );
  }

  function formatInlineRich(rawLine) {
    let escaped = escapeHtml(normalizeCopilotText(rawLine));
    escaped = escaped.replace(/`([^`]+)`/g, '<code class="fiflow-ai-inline-code">$1</code>');
    escaped = escaped.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    escaped = escaped.replace(/(^|[\s(])_([^_]+)_([\s).,;!?]|$)/g, '$1<em>$2</em>$3');
    return maskMoneyInEscapedHtml(escaped);
  }

  function renderRichMarkdown(text = '') {
    const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
    const htmlParts = [];
    let listItems = [];
    let listType = null;

    const flushList = () => {
      if (listItems.length > 0 && listType) {
        htmlParts.push(`<${listType} class="fiflow-ai-list">${listItems.join('')}</${listType}>`);
        listItems = [];
        listType = null;
      }
    };

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) {
        flushList();
        continue;
      }
      const bulletMatch = trimmed.match(/^[-•]\s+(.+)$/);
      const numMatch = trimmed.match(/^\d+\.\s+(.+)$/);
      if (bulletMatch) {
        if (listType !== 'ul') flushList();
        listType = 'ul';
        listItems.push(`<li>${formatInlineRich(bulletMatch[1])}</li>`);
      } else if (numMatch) {
        if (listType !== 'ol') flushList();
        listType = 'ol';
        listItems.push(`<li>${formatInlineRich(numMatch[1])}</li>`);
      } else {
        flushList();
        htmlParts.push(`<p class="fiflow-ai-p">${formatInlineRich(trimmed)}</p>`);
      }
    }
    flushList();
    return htmlParts.join('');
  }

  // Primeiro nome válido: nunca o genérico "Titular". Aceita nome completo
  // ou primeiro nome; rejeita vazio, e-mail e o placeholder antigo.
  function cleanFirstName(raw) {
    const first = String(raw || '').trim().split(/\s+/)[0] || '';
    if (!first || first.includes('@') || foldName(first) === 'titular') return '';
    return first;
  }
  function foldName(str) {
    return String(str || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  // Fontes síncronas do nome (sem esperar o backend): sessão salva no login,
  // cache do store e nome já exibido no cabeçalho. É isso que evita a
  // saudação oscilar conforme a corrida com /api/ai/assistant.
  function resolveFirstNameFromLocalSources() {
    try {
      const authUser = JSON.parse(localStorage.getItem('fiflow_auth_user') || 'null');
      const fromAuth = cleanFirstName(
        authUser?.user_metadata?.full_name || authUser?.user_metadata?.name
        || authUser?.user_metadata?.given_name || authUser?.fullName || authUser?.name
      );
      if (fromAuth) return fromAuth;
    } catch { }
    try {
      const cache = JSON.parse(
        localStorage.getItem('fiflow_v2_store_cache_v5')
        || sessionStorage.getItem('fiflow_v2_store_cache_v5') || 'null'
      );
      const store = cache?.store || cache;
      // Só usa o cache se ele for DESTA conta: nome de outra pessoa aqui
      // foi o vazamento visto na troca de login (saudação com nome/dados
      // do usuário anterior).
      const ownerId = cache?.userId || store?._user?.id || null;
      const me = currentCopilotUserId();
      if (store && me && ownerId && String(ownerId) === me) {
        const fromStore = cleanFirstName(store?.userProfile?.fname || store?._user?.fullName);
        if (fromStore) return fromStore;
      }
    } catch { }
    try {
      const headerName = document.querySelector('header h3[data-fiflow-header-name="true"]')?.textContent;
      const fromHeader = cleanFirstName(headerName);
      if (fromHeader && foldName(fromHeader) !== 'minha') return fromHeader;
    } catch { }
    return '';
  }

  function getFirstName() {
    return cleanFirstName(liveContextStats.userFirstName) || resolveFirstNameFromLocalSources();
  }

  function greetingForHour(hour) {
    if (hour >= 5 && hour < 12) return 'Bom dia';
    if (hour >= 12 && hour < 18) return 'Boa tarde';
    return 'Boa noite';
  }

  // Resumo da Casa na mesma fonte determinística do Painel (seletores),
  // nunca de modelo generativo. Sem modelo carregado, não inventa número.
  function welcomeCasaSummary(now = new Date()) {
    try {
      const selectors = global.FiFlowSelectors;
      const state = global.FiFlowApp?.getState?.();
      const model = state?.analytics?.model || state?.store;
      if (!selectors?.getReceitaMes || !model) return null;
      const period = selectors.selectPainelPeriodo
        ? selectors.selectPainelPeriodo(model, now)
        : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const entrou = selectors.getReceitaMes(model, period, now);
      const saiu = selectors.getDespesaMes(model, period, now);
      if (!Number.isFinite(entrou) || !Number.isFinite(saiu)) return null;
      if (entrou === 0 && saiu === 0) return null;
      const [year, month] = String(period).split('-').map(Number);
      const monthName = new Date(year, (month || 1) - 1, 1)
        .toLocaleDateString('pt-BR', { month: 'long' });
      const isCurrent = period === `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      return { period, monthName, isCurrent, entrou, saiu, sobrou: Math.round((entrou - saiu) * 100) / 100 };
    } catch {
      return null;
    }
  }

  // Atenção real, sem alarmismo: risco de caixa e orçamento estourado vêm
  // antes; duplicidade pequena não vira manchete. Contagens do Radar.
  function welcomeAttention() {
    try {
      const analysis = global.FiFlowInsights?.runProactiveAnalysis?.();
      const insights = analysis?.insights || [];
      const strong = insights.find((i) => i.type === 'cash_flow_risk' && i.severity === 'danger')
        || insights.find((i) => i.type === 'burn_rate' && i.severity === 'danger')
        || insights.find((i) => i.type === 'duplicate_charge' && Math.abs(Number(i.totalAmount) || 0) >= 100)
        || insights.find((i) => i.type === 'burn_rate')
        || insights.find((i) => i.type === 'silent_increase')
        || null;
      const action = Number(analysis?.counts?.action) || 0;
      const organization = Number(analysis?.counts?.organization) || 0;
      return { strong, action, organization };
    } catch {
      return { strong: null, action: 0, organization: 0 };
    }
  }

  // A saudação traduz o insight para linguagem de Casa: orçamento acima do
  // teto é um convite para revisar teto/lançamentos, não um alarme. Título
  // bruto do Radar ("Alerta Crítico de Ritmo…") e percentual gritante
  // (ex.: 1319% de um teto irreal) nunca aparecem aqui. Só risco real de
  // caixa mantém o tom direto, com os valores que importam.
  function welcomeAttentionText(insight) {
    if (!insight) return '';
    if (insight.type === 'burn_rate') {
      const category = String(insight.category || '').trim()
        || String(insight.title || '').split(':').slice(1).join(':')
          .replace(/\s+(estourou o teto|acelerado.*)$/i, '').trim()
        || 'uma categoria';
      const metrics = insight.metrics || {};
      const burnPct = Number(metrics.burnPct)
        || (Number(metrics.ceiling) > 0
          ? (Number(metrics.spentTotal || metrics.spent) / Number(metrics.ceiling)) * 100
          : NaN);
      const situation = Number.isFinite(burnPct) && burnPct >= 150
        ? 'passou bastante do teto definido'
        : Number.isFinite(burnPct) && burnPct >= 100
          ? 'passou do teto definido'
          : insight.severity === 'danger'
            ? 'passou do teto definido'
            : 'está perto do teto definido';
      return `Um ponto para olhar com calma: o orçamento de **${category}** ${situation}. `
        + 'Vale revisar se o teto ainda faz sentido ou se algum lançamento entrou na categoria errada.';
    }
    if (insight.type === 'cash_flow_risk' && insight.severity === 'danger') {
      return `Um ponto que precisa da sua atenção agora: **${insight.title}**. ${insight.message}`;
    }
    return `O ponto que merece sua atenção agora: **${insight.title}**. ${insight.message}`;
  }

  function buildWelcomeMessage(now = new Date()) {
    const first = getFirstName();
    const summary = welcomeCasaSummary(now);
    const attention = welcomeAttention();
    const lines = [
      first ? `${greetingForHour(now.getHours())}, **${first}**.` : `${greetingForHour(now.getHours())}.`
    ];

    if (summary) {
      const when = summary.isCurrent ? `em ${summary.monthName}, até aqui` : `em ${summary.monthName}`;
      const sobrouLabel = summary.sobrou >= 0 ? 'sobrou' : 'faltou';
      lines.push(
        `Na sua Casa ${when}: entrou **${formatBRL(summary.entrou)}**, saiu **${formatBRL(summary.saiu)}** e ${sobrouLabel} **${formatBRL(Math.abs(summary.sobrou))}**.`
      );
    } else {
      lines.push('Estou com suas contas em dia por aqui. Posso resumir o mês, organizar pendências e cuidar das próximas contas com você.');
    }

    if (attention.strong) {
      lines.push(welcomeAttentionText(attention.strong));
    } else if (attention.action > 0 || attention.organization > 0) {
      const parts = [];
      if (attention.action > 0) parts.push(`${attention.action} ${attention.action === 1 ? 'item pede' : 'itens pedem'} ação`);
      if (attention.organization > 0) parts.push(`${attention.organization} ${attention.organization === 1 ? 'grupo espera' : 'grupos esperam'} organização`);
      lines.push(`Sem urgência por aqui — ${parts.join(' e ')}. Eu preparo, você só confirma.`);
    } else if (summary) {
      lines.push('Nada urgente pedindo ação agora. Se quiser, eu organizo o que ficou pendente.');
    }

    lines.push('Por onde começamos?');

    return {
      role: 'assistant',
      text: lines.join('\n'),
      interactiveActions: [
        { label: 'Atenção hoje', type: 'send_prompt', prompt: 'O que precisa da minha atenção hoje?', primary: true },
        { label: 'Organizar com segurança', type: 'send_prompt', prompt: 'Organize minhas pendências com segurança', primary: false },
        { label: 'Identificar pessoas', type: 'send_prompt', prompt: 'identificar pessoas', primary: false }
      ],
      actions: [],
      uiBlocks: [],
      ts: Date.now(),
      isWelcome: true
    };
  }

  function formatTimeHHMM(ts) {
    try {
      return new Date(ts || Date.now()).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  }

  function showAiToast(msg) {
    const el = document.getElementById('fiflow-ai-toast');
    if (!el) return;
    el.innerHTML = `<span class="fiflow-ai-toast-dot"></span><span>${escapeHtml(msg)}</span>`;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 2800);
  }

  function applyContextStats(stats) {
    if (!stats || typeof stats !== 'object') return;
    liveContextStats = {
      // Placeholder/vazio do backend nunca apaga um nome real já conhecido.
      userFirstName: cleanFirstName(stats.userFirstName) || cleanFirstName(liveContextStats.userFirstName),
      transactionsCount: Number(stats.transactionsCount ?? liveContextStats.transactionsCount ?? 0),
      transactionsEfetivadosCount: Number(stats.transactionsEfetivadosCount ?? liveContextStats.transactionsEfetivadosCount ?? 0),
      transactionsPrevistosCount: Number(stats.transactionsPrevistosCount ?? liveContextStats.transactionsPrevistosCount ?? 0),
      rulesCount: Number(stats.rulesCount ?? liveContextStats.rulesCount ?? 0),
      accountsCount: Number(stats.accountsCount ?? liveContextStats.accountsCount ?? 0)
    };
  }

  function updateContextBar() {
    const bar = document.getElementById('fiflow-ai-context-bar');
    if (!bar) return;
    const txCount = Number(liveContextStats.transactionsCount) || 0;
    const ruleCount = Number(liveContextStats.rulesCount) || 0;
    const leftSpan = bar.querySelector('span:first-child');
    if (leftSpan) {
      const efetivadosCount = Number(liveContextStats.transactionsEfetivadosCount) || 0;
      leftSpan.textContent = txCount > 0
        ? (efetivadosCount > 0 && efetivadosCount < txCount
          ? `${efetivadosCount.toLocaleString('pt-BR')} efetivados de ${txCount.toLocaleString('pt-BR')} lanç. • ${ruleCount} regras`
          : `${txCount.toLocaleString('pt-BR')} lanç. efetivados • ${ruleCount} regras`)
        : 'Conectado ao banco de dados';
    }
  }

  function syncModeButtonsUI() {
    const input = document.getElementById('fiflow-ai-input');
    if (input) input.placeholder = 'Peça uma tarefa, regra automática ou consulta...';
  }

  async function loadEngineCapabilities(force = false) {
    const now = Date.now();
    // Perf: capabilities com TTL 60s mesmo com force (abrir/fechar o chat
    // não refaz GET /api/ai/assistant a cada vez).
    if (now - lastCapLoadTs < (force ? 60000 : 800)) return;
    lastCapLoadTs = now;
    try {
      const headers = global.FiFlowApp?.getAuthHeaders ? global.FiFlowApp.getAuthHeaders() : {};
      const resp = await fetch('/api/ai/assistant', { headers });
      if (!resp.ok) return;
      const data = await resp.json();

      if (data.contextStats) {
        applyContextStats(data.contextStats);
        updateContextBar();
        if (messages.length === 0) {
          renderMessages();
        } else if (messages[0]?.isWelcome) {
          // Atualiza nome/resumo da saudação também na restaurada.
          messages[0] = buildWelcomeMessage();
          renderMessages();
        }
      }

      // Copiloto único, sem seletor: o padrão é sempre o motor local/agente.
      // Ignora defaultModel cloud vindo de API antiga em cache/deploy —
      // IA externa nunca é o padrão, nem para leitura conhecida.
      selectedModel = 'fiflow-analytical';
    } catch { }
  }

  // Auditoria interna (logs/trace da API) não aparece para o usuário.
  function renderTraceHtml() { return ''; }
  function stripCalculationText(text) {
    return String(text || '').split('\n')
      .filter((line) => !/^\s*(Método|Como calculei|Raciocínio)\b/i.test(line))
      .join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  function renderKpiGridBlock(block) {
    const items = Array.isArray(block.items) ? block.items : [];
    if (items.length === 0) return '';
    return `
      <div class="fiflow-gen-kpis">
        ${items
          .map((item) => {
            let valHtml = '';
            if (item.format === 'currency') {
              valHtml = wrapMoneyHtml(formatBRLShort(item.value));
            } else if (item.format === 'percent') {
              const num = Number(item.value) || 0;
              valHtml = `${escapeHtml(num.toFixed(1).replace('.', ','))}%`;
            } else {
              valHtml = escapeHtml(Number(item.value || 0).toLocaleString('pt-BR'));
            }
            const toneClass = item.tone ? `tone-${escapeHtml(item.tone)}` : '';
            return `
              <div class="fiflow-gen-kpi-card">
                <div class="fiflow-gen-kpi-label" title="${escapeHtml(item.label || '')}">${escapeHtml(item.label || '')}</div>
                <div class="fiflow-gen-kpi-val">${valHtml}</div>
                ${item.deltaText ? `<div class="fiflow-gen-kpi-delta ${toneClass}" title="${escapeHtml(item.deltaText)}">${maskMoneyInEscapedHtml(escapeHtml(item.deltaText))}</div>` : ''}
              </div>`;
          })
          .join('')}
      </div>`;
  }

  function formatCompactAxisVal(v) {
    const abs = Math.abs(v);
    if (abs >= 1000) return `${Math.round(v / 1000)}k`;
    return `${Math.round(v)}`;
  }

  function monthAriaLabel(d) {
    const rate = Number(d.savingsRatePct ?? d.marginPct) || 0;
    const net = Number(d.net) || 0;
    return `${d.fullLabel || d.label}${d.isPartial ? ' (parcial)' : ''}: entrou ${formatBRL(d.income)}, saiu ${formatBRL(d.expense)}, ${net >= 0 ? 'sobrou' : 'faltou'} ${formatBRL(Math.abs(net))}, taxa de economia ${rate.toFixed(1).replace('.', ',')}%`;
  }

  function renderMonthlyChartBlock(block, chartId) {
    const series = Array.isArray(block.series) ? block.series : [];
    if (series.length === 0) return '';
    chartSeriesRegistry.set(chartId, { series, filename: block.csvFilename || 'fiflow_serie_mensal.csv' });

    const hiIdx = Math.max(0, Math.min(series.length - 1, Number(block.highlightIndex ?? (series.length - 1))));
    const hi = series[hiIdx];

    const rawMax = Math.max(1000, ...series.map((d) => Math.max(Number(d.income) || 0, Number(d.expense) || 0)));
    const niceMax = Math.ceil(rawMax / 5000) * 5000;
    const baseY = 186;
    const plotHeight = 158;
    const leftPad = 48;
    const rightPad = 580;
    const span = rightPad - leftPad;
    const count = series.length;
    const slotW = span / Math.max(1, count);
    const barW = Math.max(12, Math.min(22, Math.floor(slotW * 0.28)));

    // Taxa de economia em escala SIMÉTRICA (-max%..+max%, zero no meio):
    // antes o clamp assimétrico (-15%..max) achatava mês negativo e
    // exagerava o positivo. Sem clamp: a escala cresce até caber o mês
    // mais extremo, e os extremos vão rotulados no eixo.
    const maxAbsRate = Math.max(...series.map((d) => Math.abs(Number(d.savingsRatePct ?? d.marginPct) || 0)), 0);
    const rateScaleMax = Math.max(40, Math.ceil(maxAbsRate / 10) * 10);
    const rateCenterY = baseY - plotHeight / 2;
    const rateHalfHeight = plotHeight / 2 - 10;
    const rateY = (rate) => rateCenterY - ((Number(rate) || 0) / rateScaleMax) * rateHalfHeight;
    const lineCoords = [];
    const barGroups = [];
    const dotsHtml = [];

    series.forEach((d, idx) => {
      const cx = leftPad + slotW * idx + slotW / 2;
      const inc = Math.max(0, Number(d.income) || 0);
      const exp = Math.max(0, Number(d.expense) || 0);
      const incH = Math.max(2, (inc / niceMax) * plotHeight);
      const expH = Math.max(2, (exp / niceMax) * plotHeight);
      const incY = baseY - incH;
      const expY = baseY - expH;
      const monthLabel = `${d.label || d.period}${d.isPartial ? '*' : ''}`;

      barGroups.push(`
        <g class="fiflow-gen-bar-group" data-chart-id="${escapeHtml(chartId)}" data-bar-idx="${idx}" tabindex="0" role="button" aria-label="${escapeHtml(monthAriaLabel(d))}">
          <rect class="fiflow-gen-bar-focus" x="${(cx - slotW * 0.45).toFixed(1)}" y="18" width="${(slotW * 0.9).toFixed(1)}" height="194" fill="transparent" />
          <rect x="${(cx - barW - 2).toFixed(1)}" y="${incY.toFixed(1)}" width="${barW}" height="${incH.toFixed(1)}" rx="3.5" fill="#10B981" />
          <rect x="${(cx + 2).toFixed(1)}" y="${expY.toFixed(1)}" width="${barW}" height="${expH.toFixed(1)}" rx="3.5" fill="#64748B" />
          <text x="${cx.toFixed(1)}" y="205" fill="#94A3B8" font-size="11" font-weight="600" text-anchor="middle">${escapeHtml(monthLabel)}</text>
        </g>`);

      const rate = Number(d.savingsRatePct ?? d.marginPct) || 0;
      const cy = rateY(rate);
      lineCoords.push(`${idx === 0 ? 'M' : 'L'} ${cx.toFixed(1)} ${cy.toFixed(1)}`);
      dotsHtml.push(`<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="4" fill="#0F172A" stroke="#38BDF8" stroke-width="2.2" pointer-events="none" />`);
    });

    const yTicks = [1, 0.75, 0.5, 0.25, 0].map((ratio) => ({
      y: Math.round(baseY - plotHeight * ratio),
      label: formatCompactAxisVal(niceMax * ratio)
    }));
    const rateTicks = [
      { y: rateY(rateScaleMax), label: `+${rateScaleMax}%` },
      { y: rateCenterY, label: '0%' },
      { y: rateY(-rateScaleMax), label: `-${rateScaleMax}%` }
    ];
    const chartTitle = block.title || 'Entrou vs. saiu por mês';
    const chartAriaLabel = `${chartTitle}. Barras verdes: quanto entrou. Barras cinzas: quanto saiu. Linha azul: taxa de economia do mês, em escala de -${rateScaleMax}% a +${rateScaleMax}%. ${series.map(monthAriaLabel).join('. ')}.`;

    const tableRowsHtml = series
      .map(
        (d) => `
        <tr>
          <th scope="row"><strong>${escapeHtml(d.fullLabel || d.label)}${d.isPartial ? ' (parcial)' : ''}</strong></th>
          <td>${wrapMoneyHtml(formatBRLShort(d.income))}</td>
          <td>${wrapMoneyHtml(formatBRLShort(d.expense))}</td>
          <td>${wrapMoneyHtml(formatBRLShort(d.net))}</td>
          <td style="text-align:right; color:#0284C7; font-weight:700;">${escapeHtml((Number(d.savingsRatePct ?? d.marginPct) || 0).toFixed(1).replace('.', ','))}%</td>
        </tr>`
      )
      .join('');

    return `
      <div class="fiflow-gen-chart-card">
        <div class="fiflow-gen-card-head">
          <div>
            <h4 class="fiflow-gen-card-title">${escapeHtml(chartTitle)}</h4>
            ${block.subtitle ? `<p class="fiflow-gen-card-sub">${escapeHtml(block.subtitle)}</p>` : ''}
          </div>
          <div class="fiflow-gen-legend">
            <span class="fiflow-gen-legend-item"><span class="fiflow-gen-swatch" style="background:#10B981;"></span>Entrou</span>
            <span class="fiflow-gen-legend-item"><span class="fiflow-gen-swatch" style="background:#64748B;"></span>Saiu</span>
            <span class="fiflow-gen-legend-item"><span class="fiflow-gen-swatch-line" style="background:#38BDF8;"></span>Taxa de economia (-${rateScaleMax}% a +${rateScaleMax}%)</span>
          </div>
        </div>

        <div class="fiflow-gen-tooltip" id="tooltip-${escapeHtml(chartId)}" aria-live="polite">
          <span>Destaque: <strong>${escapeHtml(hi.fullLabel || hi.label)}${hi.isPartial ? ' (parcial)' : ''}</strong></span>
          <div class="fiflow-gen-tooltip-metrics">
            <span style="color:#10B981;">Entrou: ${wrapMoneyHtml(formatBRLShort(hi.income))}</span>
            <span>Saiu: ${wrapMoneyHtml(formatBRLShort(hi.expense))}</span>
            <span style="color:#0284C7; font-weight:700;">Taxa de economia: ${escapeHtml((Number(hi.savingsRatePct ?? hi.marginPct) || 0).toFixed(1).replace('.', ','))}%</span>
          </div>
        </div>

        <div class="fiflow-gen-svg-wrap">
          <svg viewBox="0 0 600 216" class="fiflow-gen-svg" role="img" aria-label="${escapeHtml(chartAriaLabel)}">
            <g stroke="rgba(148,163,184,0.22)" stroke-dasharray="3 3" stroke-width="1" pointer-events="none">
              ${yTicks.map((tk, i) => `<line x1="46" y1="${tk.y}" x2="584" y2="${tk.y}" ${i === yTicks.length - 1 ? 'stroke-dasharray="0"' : ''} />`).join('')}
            </g>
            <line x1="46" y1="${rateCenterY.toFixed(1)}" x2="584" y2="${rateCenterY.toFixed(1)}" stroke="rgba(56,189,248,0.45)" stroke-dasharray="5 4" stroke-width="1" pointer-events="none" />
            <g fill="#94A3B8" font-size="10" text-anchor="end" pointer-events="none">
              ${yTicks.map((tk) => `<text x="40" y="${tk.y + 3}"${String(tk.label || '').includes('R$') ? ` data-money="true" data-money-raw="${escapeHtml(tk.label)}"` : ''}>${escapeHtml(tk.label)}</text>`).join('')}
            </g>
            <g fill="#0284C7" font-size="9" font-weight="600" text-anchor="end" pointer-events="none">
              ${rateTicks.map((tk) => `<text x="598" y="${(tk.y + 3).toFixed(1)}">${escapeHtml(tk.label)}</text>`).join('')}
            </g>
            ${barGroups.join('')}
            <path d="${lineCoords.join(' ')}" fill="none" stroke="#38BDF8" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" pointer-events="none" />
            ${dotsHtml.join('')}
          </svg>
        </div>

        <div class="fiflow-gen-table-scroll" id="detail-${escapeHtml(chartId)}" hidden style="margin-top:8px; border-top:1px solid rgba(148,163,184,0.2); padding-top:6px;">
          <table class="fiflow-gen-table">
            <caption class="fiflow-gen-table-caption">Valores por mês: quanto entrou, saiu e sobrou, com a taxa de economia do mês</caption>
            <thead>
              <tr><th scope="col">Mês</th><th scope="col">Entrou</th><th scope="col">Saiu</th><th scope="col">Sobrou</th><th scope="col" style="text-align:right;">Taxa de economia</th></tr>
            </thead>
            <tbody>${tableRowsHtml}</tbody>
          </table>
        </div>

        <div class="fiflow-gen-chart-actions">
          <button type="button" class="fiflow-gen-action-btn" data-export-csv="${escapeHtml(chartId)}">Exportar CSV</button>
          <button type="button" class="fiflow-gen-action-btn" data-toggle-detail="${escapeHtml(chartId)}" aria-expanded="false" aria-controls="detail-${escapeHtml(chartId)}">Ver Tabela</button>
          <button type="button" class="fiflow-gen-action-btn fiflow-gen-action-btn--accent" data-trigger-prompt="Gere uma projeção financeira para os próximos 3 meses">Gerar Projeção 3M</button>
        </div>
      </div>`;
  }

  function renderCategoryBarsBlock(block) {
    const items = Array.isArray(block.items) ? block.items : [];
    if (items.length === 0) return '';
    return `
      <div class="fiflow-gen-bars-card">
        <div class="fiflow-gen-card-head">
          <div>
            <h4 class="fiflow-gen-card-title">${escapeHtml(block.title || 'Distribuição por Categoria')}</h4>
            ${block.subtitle ? `<p class="fiflow-gen-card-sub">${maskMoneyInEscapedHtml(escapeHtml(block.subtitle))}</p>` : ''}
          </div>
        </div>
        <div class="fiflow-gen-bars-list">
          ${items
            .map((it, idx) => {
              const color = CATEGORY_BAR_COLORS[idx % CATEGORY_BAR_COLORS.length];
              const pct = Math.max(2, Math.min(100, Number(it.sharePct) || 0));
              return `
                <div>
                  <div class="fiflow-gen-bar-row-head">
                    <span class="fiflow-gen-bar-name">${escapeHtml(it.category || 'Categoria')}</span>
                    <span class="fiflow-gen-bar-val" style="color:${color};">${wrapMoneyHtml(formatBRLShort(it.amount))} (${escapeHtml((Number(it.sharePct) || 0).toFixed(1).replace('.', ','))}%)</span>
                  </div>
                  <div class="fiflow-gen-bar-track">
                    <div class="fiflow-gen-bar-fill" style="width:${pct}%; background:${color};"></div>
                  </div>
                </div>`;
            })
            .join('')}
        </div>
      </div>`;
  }

  function renderGoalGaugeBlock(block) {
    const pct = Math.max(0, Math.min(100, Number(block.pct) || 0));
    const r = 36;
    const circ = 2 * Math.PI * r;
    const offset = circ * (1 - pct / 100);
    const strokeColor = block.tone === 'negative' ? '#EF4444' : (block.tone === 'warning' ? '#F59E0B' : '#10B981');
    const rows = Array.isArray(block.rows) ? block.rows : [];
    return `
      <div class="fiflow-gen-gauge-card">
        <div class="fiflow-gen-card-head">
          <h4 class="fiflow-gen-card-title">${escapeHtml(block.title || 'Termômetro Financeiro')}</h4>
        </div>
        <div class="fiflow-gen-gauge-layout">
          <div class="fiflow-gen-gauge-ring">
            <svg viewBox="0 0 88 88" width="88" height="88" style="transform: rotate(-90deg);">
              <circle cx="44" cy="44" r="${r}" fill="none" stroke="rgba(148,163,184,0.22)" stroke-width="8" />
              <circle cx="44" cy="44" r="${r}" fill="none" stroke="${strokeColor}" stroke-width="8" stroke-linecap="round"
                stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}" />
            </svg>
            <div class="fiflow-gen-gauge-center">
              <span class="fiflow-gen-gauge-pct">${escapeHtml(pct.toFixed(1).replace('.', ','))}%</span>
              <span class="fiflow-gen-gauge-tag" style="color:${strokeColor};">${escapeHtml(block.statusLabel || '')}</span>
            </div>
          </div>
          <div class="fiflow-gen-gauge-rows">
            ${rows
              .map((rw) => {
                const valStr = rw.format === 'currency' ? wrapMoneyHtml(formatBRL(rw.value)) : escapeHtml(String(rw.value || ''));
                return `
                  <div class="fiflow-gen-gauge-row">
                    <span style="color:#64748B;">${escapeHtml(rw.label || '')}</span>
                    <strong>${valStr}</strong>
                  </div>`;
              })
              .join('')}
          </div>
        </div>
      </div>`;
  }

  function renderDataTableBlock(block) {
    const cols = Array.isArray(block.columns) ? block.columns : [];
    const rows = Array.isArray(block.rows) ? block.rows : [];
    if (cols.length === 0 || rows.length === 0) return '';
    return `
      <div class="fiflow-gen-table-card">
        <div class="fiflow-gen-card-head">
          <h4 class="fiflow-gen-card-title">${escapeHtml(block.title || 'Registros')}</h4>
        </div>
        <div class="fiflow-gen-table-scroll">
          <table class="fiflow-gen-table">
            <thead>
              <tr>${cols.map((c) => `<th>${escapeHtml(c)}</th>`).join('')}</tr>
            </thead>
            <tbody>
              ${rows
                .map((r) => `<tr>${(r.cells || []).map((cell) => `<td>${maskMoneyInEscapedHtml(escapeHtml(cell))}</td>`).join('')}</tr>`)
                .join('')}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  function renderProjectionCardsBlock(block) {
    const items = Array.isArray(block.items) ? block.items : [];
    if (items.length === 0) return '';
    return `
      <div>
        ${block.title ? `<div class="fiflow-gen-card-title" style="margin-bottom:6px;">${escapeHtml(block.title)}</div>` : ''}
        <div class="fiflow-gen-proj-grid">
          ${items
            .map(
              (p) => `
            <div class="fiflow-gen-proj-card">
              <div class="fiflow-gen-kpi-label">${escapeHtml(p.shortLabel || p.label || p.period)}</div>
              <div class="fiflow-gen-kpi-val">${wrapMoneyHtml(formatBRLShort(p.projectedNet))}</div>
              <div class="fiflow-gen-kpi-delta tone-info">Taxa de economia projetada ${escapeHtml((Number(p.projectedMarginPct) || 0).toFixed(1).replace('.', ','))}%</div>
            </div>`
            )
            .join('')}
        </div>
      </div>`;
  }

  function renderCodeBlock(block, codeId) {
    return `
      <div class="fiflow-gen-code-card">
        <div class="fiflow-gen-code-head">
          <span>${escapeHtml(!block.title || /consulta|sql/i.test(block.title) ? 'Detalhe' : block.title)}</span>
          <button type="button" class="fiflow-gen-action-btn" data-copy-code="${escapeHtml(codeId)}">Copiar</button>
        </div>
        <pre id="${escapeHtml(codeId)}" class="fiflow-gen-code-pre">${escapeHtml(block.code || '')}</pre>
      </div>`;
  }

  function renderUiBlocks(blocks = [], msgIdx = 0) {
    if (!Array.isArray(blocks) || blocks.length === 0) return '';
    const html = blocks
      .map((block, bIdx) => {
        if (!block || !block.type) return '';
        const uid = `m${msgIdx}_b${bIdx}`;
        switch (block.type) {
          case 'kpi_grid':
            return renderKpiGridBlock(block);
          case 'monthly_chart':
            return renderMonthlyChartBlock(block, `chart_${uid}`);
          case 'category_bars':
            return renderCategoryBarsBlock(block);
          case 'goal_gauge':
            return renderGoalGaugeBlock(block);
          case 'data_table':
            return renderDataTableBlock(block);
          case 'projection_cards':
            return renderProjectionCardsBlock(block);
          case 'code_block':
            return /como calculei|consulta|sql/i.test(block.title || '') ? '' : renderCodeBlock(block, `code_${uid}`);
          default:
            return '';
        }
      })
      .filter(Boolean)
      .join('');
    return html ? `<div class="fiflow-gen-blocks">${html}</div>` : '';
  }


  function renderCopilotActionCard(msg, idx) {
    const a = msg.copilotAction;
    if (!a || !a.id) return '';
    const statusLabel = {
      pending: 'Aguardando sua confirmação — nada foi executado ainda',
      executed: 'Executado e registrado no histórico',
      cancelled: 'Cancelado — nada foi alterado',
      undone: 'Desfeito — dados restaurados',
      expired: 'Prévia expirada — peça de novo'
    }[a.status] || a.status;
    const sampleHtml = Array.isArray(a.sample) && a.sample.length
      ? `<div class="fiflow-ai-action-sub">${a.sample.map((x) => maskMoneyInEscapedHtml(escapeHtml(x))).join('<br>')}</div>` : '';
    const typedHtml = a.status === 'pending' && a.requiresTypedConfirmation
      ? `<div class="mt-2"><label class="text-xs font-semibold">Para lote/exclusão, digite <strong>${escapeHtml(a.requiresTypedConfirmation)}</strong></label>
         <input type="text" class="fiflow-copilot-confirm-input mt-1 w-full rounded-lg border border-bgray-300 dark:border-darkblack-400 bg-white dark:bg-darkblack-600 px-3 py-2 text-xs" data-msg-idx="${idx}" placeholder="${escapeHtml(a.requiresTypedConfirmation)}" autocomplete="off"></div>` : '';
    const buttons = a.status === 'pending'
      ? `<button type="button" class="fiflow-copilot-btn rounded-lg bg-success-300 hover:bg-success-400 text-white font-semibold px-3 py-1.5 text-xs shadow-sm" data-copilot-type="confirm" data-msg-idx="${idx}">Confirmar e executar</button>
         <button type="button" class="fiflow-copilot-btn rounded-lg border border-bgray-300 dark:border-darkblack-400 bg-white dark:bg-darkblack-600 font-medium px-3 py-1.5 text-xs shadow-sm" data-copilot-type="cancel" data-msg-idx="${idx}">Cancelar</button>`
      : (a.status === 'executed'
        ? `<button type="button" class="fiflow-copilot-btn rounded-lg border border-bgray-300 dark:border-darkblack-400 bg-white dark:bg-darkblack-600 font-medium px-3 py-1.5 text-xs shadow-sm" data-copilot-type="undo" data-msg-idx="${idx}">Desfazer</button>` : '');
    return `<div class="fiflow-ai-action-card" data-copilot-action="${escapeHtml(a.id)}">
      <div class="fiflow-ai-action-body">
        <div class="fiflow-ai-action-title">${maskMoneyInEscapedHtml(escapeHtml(a.title || 'Ação do Copiloto'))}</div>
        <div class="fiflow-ai-action-sub"><strong>Antes:</strong> ${maskMoneyInEscapedHtml(escapeHtml(a.before || ''))}</div>
        <div class="fiflow-ai-action-sub"><strong>Depois:</strong> ${maskMoneyInEscapedHtml(escapeHtml(a.after || ''))}</div>
        <div class="fiflow-ai-action-sub">${Number(a.count) || 0} item(ns) · total ${wrapMoneyHtml(formatBRL(a.total || 0))} · ${escapeHtml(statusLabel)}</div>
        ${sampleHtml}${typedHtml}
        ${buttons ? `<div class="mt-3 flex flex-wrap gap-2">${buttons}</div>` : ''}
      </div>
    </div>`;
  }

  async function sendCopilotAction(type, msgIdx, btn) {
    const msg = messages[msgIdx];
    const action = msg?.copilotAction;
    if (!action?.id || isSending) return;
    const input = document.querySelector(`.fiflow-copilot-confirm-input[data-msg-idx="${msgIdx}"]`);
    const confirmationText = input ? input.value.trim() : '';
    if (type === 'confirm' && action.requiresTypedConfirmation && confirmationText.toUpperCase() !== String(action.requiresTypedConfirmation).toUpperCase()) { messages.push({role:'assistant',text:`Para executar com segurança, digite ${action.requiresTypedConfirmation} no cartão ou responda “${String(action.requiresTypedConfirmation).toLowerCase()}” no chat. Nada foi alterado.`,actions:[],uiBlocks:[],ts:Date.now()}); if(input)input.focus(); renderMessages(); return; }
    if (btn) btn.disabled = true;
    try {
      const headers = global.FiFlowApp?.getAuthHeaders
        ? global.FiFlowApp.getAuthHeaders({ 'Content-Type': 'application/json' })
        : { 'Content-Type': 'application/json' };
      const resp = await fetch('/api/ai/assistant', {
        method: 'POST', headers,
        body: JSON.stringify({ message: '', mode: currentMode, copilotAction: { type, actionId: action.id, confirmationText } })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || `Falha na ação do Copiloto (HTTP ${resp.status})`);
      // O cartão vive na mensagem original e só muda de status
      // (cancelado/executado/desfeito, com Desfazer ali). A mensagem nova
      // é só texto: anexar a mesma ação nela duplicava o cartão na tela.
      if (data.copilotAction) msg.copilotAction = data.copilotAction;
      messages.push({
        role: 'assistant', text: data.reply || 'Ação concluída.',
        actions: Array.isArray(data.actionsExecuted) ? data.actionsExecuted : [],
        uiBlocks: [], copilotAction: null, ts: Date.now()
      });
      if (data.refreshRequired && global.FiFlowApp?.refreshData) {
        try { sessionStorage.removeItem('fiflow_v2_store_cache_v1'); } catch { }
        await global.FiFlowApp.refreshData({ syncPluggy: false });
        showAiToast('Copiloto executou e o painel foi sincronizado!');
      }
    } catch (err) {
      messages.push({ role: 'assistant', text: `Não executei: ${err.message}`, actions: [], uiBlocks: [], ts: Date.now() });
    } finally {
      renderMessages();
    }
  }

  function renderChips() {
    const wrap = document.getElementById('fiflow-ai-quick-chips');
    if (!wrap) return;
    wrap.innerHTML = quickChips.slice(0, 3)
      .map(
        (c, idx) => `
      <button type="button" class="fiflow-ai-chip" data-chip-idx="${idx}" title="${escapeHtml(c.prompt)}">
        ${escapeHtml(c.label)}
      </button>`
      )
      .join('');

    wrap.querySelectorAll('.fiflow-ai-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (isSending) return;
        const idx = Number(btn.getAttribute('data-chip-idx'));
        const chip = quickChips[idx];
        if (!chip) return;
        if (chip.immediate) {
          sendMessage(chip.prompt);
        } else {
          const input = document.getElementById('fiflow-ai-input');
          if (input) {
            input.value = chip.prompt;
            input.style.height = 'auto';
            input.style.height = `${Math.min(84, input.scrollHeight)}px`;
            input.focus();
            const qStart = chip.prompt.indexOf('"');
            const qEnd = chip.prompt.indexOf('"', qStart + 1);
            if (qStart >= 0 && qEnd > qStart) {
              input.setSelectionRange(qStart + 1, qEnd);
            }
          }
        }
      });
    });
  }

  function renderMessages() {
    const container = document.getElementById('fiflow-ai-messages');
    if (!container) return;
    chartSeriesRegistry.clear();

    const listToRender = messages.length > 0 ? messages : [buildWelcomeMessage()];
    const renderedActionIds = new Set();
    const html = listToRender
      .map((msg, idx) => {
        const isUser = msg.role === 'user';
        const actionCardsHtml = !isUser && Array.isArray(msg.actions) && msg.actions.length > 0
          ? msg.actions
            .map(
              (a) => `
            <div class="fiflow-ai-action-card">
              <div class="fiflow-ai-action-icon" aria-hidden="true">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M20 6L9 17l-5-5" />
                </svg>
              </div>
              <div class="fiflow-ai-action-body">
                <div class="fiflow-ai-action-title">${maskMoneyInEscapedHtml(escapeHtml(a.title || 'Tarefa executada'))}</div>
                ${a.subtitle ? `<div class="fiflow-ai-action-sub">${maskMoneyInEscapedHtml(escapeHtml(a.subtitle))}</div>` : ''}
              </div>
            </div>`
            )
            .join('')
          : '';

        const traceHtml = !isUser && msg.trace ? renderTraceHtml(msg.trace) : '';
        // Um cartão por ação, mesmo se histórico antigo tiver a ação em
        // duas mensagens: renderiza só a primeira ocorrência.
        let copilotCardHtml = '';
        if (!isUser && msg.copilotAction?.id && !renderedActionIds.has(msg.copilotAction.id)) {
          renderedActionIds.add(msg.copilotAction.id);
          copilotCardHtml = renderCopilotActionCard(msg, idx);
        }
        const genUiHtml = !isUser && Array.isArray(msg.uiBlocks) ? renderUiBlocks(msg.uiBlocks, idx) : '';

        const interactiveActionsHtml = !isUser && Array.isArray(msg.interactiveActions) && msg.interactiveActions.length > 0
          ? `<div class="fiflow-ai-interactive-actions mt-3 flex flex-wrap gap-2 pt-2 border-t border-bgray-200 dark:border-darkblack-400">
              ${msg.interactiveActions.map((ia, iIdx) => `
                <button type="button" class="fiflow-ai-action-btn flex items-center space-x-1.5 rounded-lg ${ia.primary ? 'bg-success-300 hover:bg-success-400 text-white font-semibold' : 'border border-bgray-300 dark:border-darkblack-400 bg-white dark:bg-darkblack-600 text-bgray-700 dark:text-bgray-50 font-medium hover:bg-bgray-100 dark:hover:bg-darkblack-500'} px-3 py-1.5 text-xs shadow-sm transition-colors" data-msg-idx="${idx}" data-action-idx="${iIdx}">
                  <span>${escapeHtml(ia.label)}</span>
                </button>
              `).join('')}
            </div>`
          : '';

        const bodyHtml = isUser
          ? `<p class="fiflow-ai-p">${escapeHtml(msg.text || '')}</p>`
          : renderRichMarkdown(stripCalculationText(msg.text || ''));

        return `
        <div class="fiflow-ai-msg ${isUser ? 'fiflow-ai-msg--user' : 'fiflow-ai-msg--assistant'}">
          ${traceHtml}
          ${actionCardsHtml}
          ${copilotCardHtml}
          <div class="fiflow-ai-bubble">
            ${bodyHtml}
            ${interactiveActionsHtml}
          </div>
          ${genUiHtml}
          <span class="fiflow-ai-time">${formatTimeHHMM(msg.ts)}</span>
        </div>`;
      })
      .join('');

    const typingHtml = isSending
      ? `
      <div class="fiflow-ai-msg fiflow-ai-msg--assistant" id="fiflow-ai-typing-row">
        <div class="fiflow-ai-bubble fiflow-ai-typing" aria-label="Copiloto IA analisando">
          <span></span><span></span><span></span>
        </div>
      </div>`
      : '';

    container.innerHTML = html + typingHtml;
    container.scrollTop = container.scrollHeight;

    container.querySelectorAll('.fiflow-copilot-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        sendCopilotAction(btn.getAttribute('data-copilot-type'), Number(btn.getAttribute('data-msg-idx')), btn);
      });
    });

    container.querySelectorAll('.fiflow-ai-action-btn').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.preventDefault();
        const mIdx = Number(btn.getAttribute('data-msg-idx'));
        const aIdx = Number(btn.getAttribute('data-action-idx'));
        const targetMsg = listToRender[mIdx];
        const action = targetMsg?.interactiveActions?.[aIdx];
        if (!action) return;

        if (action.type === 'approve_rule' && action.rule) {
          if (global.FiFlowConfirmAction) {
            const okApprove = await global.FiFlowConfirmAction({
              title: 'Aprovar esta regra?',
              message: `A regra "${action.rule.descriptionPattern || action.rule.pattern || ''}" será criada e aplicada retroativamente à categoria "${action.rule.targetCategory || action.rule.cat || ''}", recategorizando os lançamentos atingidos. Você pode editar ou excluir a regra depois em Categorias e regras.`,
              confirmLabel: 'Aprovar regra',
              danger: false
            });
            if (!okApprove) return;
          }
          btn.disabled = true;
          const origText = btn.innerHTML;
          btn.innerHTML = `<span>Aplicando regra...</span>`;
          try {
            fetch('/api/oaas', {
              method: 'POST',
              headers: global.FiFlowApp?.getAuthHeaders ? global.FiFlowApp.getAuthHeaders({ 'Content-Type': 'application/json' }) : { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                action: 'approve_insight',
                insightId: targetMsg.priorityInsight?.id || 'priority_orphan',
                ruleProposal: {
                  pattern: action.rule.descriptionPattern || action.rule.pattern,
                  cat: action.rule.targetCategory || action.rule.cat,
                  scope: action.rule.scope || 'personal'
                }
              })
            }).catch(() => {});

            await global.FiFlowInsights.approveOrphanRule(action.rule, action.amount);
            btn.innerHTML = `<span>✓ Regra Aprovada</span>`;
            btn.classList.remove('bg-success-300', 'hover:bg-success-400');
            btn.classList.add('bg-success-400', 'cursor-default');
            showAiToast(`Regra "${action.rule.descriptionPattern}" aplicada com sucesso!`);
            messages.push({
              role: 'assistant',
              text: `A regra para **"${action.rule.descriptionPattern}"** foi criada e aplicada retroativamente à categoria **"${action.rule.targetCategory}"**! Os lançamentos foram organizados; nenhuma economia foi creditada no Cofre por isso.`,
              actions: [{
                title: `Regra Criada: ${action.rule.descriptionPattern}`,
                subtitle: `Destino: ${action.rule.targetCategory} • Retroativo aplicado`
              }],
              uiBlocks: [],
              ts: Date.now()
            });
            renderMessages();
          } catch (err) {
            btn.disabled = false;
            btn.innerHTML = origText;
            showAiToast(`Erro: ${err.message}`);
          }
        } else if (action.type === 'send_prompt' && action.prompt) {
          sendMessage(action.prompt);
        } else if (action.type === 'download_context') {
          downloadContextExport();
        } else if (action.type === 'set_context_mode') {
          setContextMode(action.mode);
          if (action.mode === 'ephemeral') setConversationId(null);
        }
      });
    });

    if (global.FiFlowPrivacy && typeof global.FiFlowPrivacy.applyMoneyMasks === 'function') {
      global.FiFlowPrivacy.applyMoneyMasks(container);
    }
  }

  function updateChartTooltip(chartId, barIdx) {
    const entry = chartSeriesRegistry.get(chartId);
    const tipEl = document.getElementById(`tooltip-${chartId}`);
    if (!entry || !tipEl) return;
    const item = entry.series[barIdx];
    if (!item) return;
    tipEl.innerHTML = `
      <span>Mês: <strong>${escapeHtml(item.fullLabel || item.label)}${item.isPartial ? ' (parcial)' : ''}</strong></span>
      <div class="fiflow-gen-tooltip-metrics">
        <span style="color:#10B981;">Entrou: ${wrapMoneyHtml(formatBRLShort(item.income))}</span>
        <span>Saiu: ${wrapMoneyHtml(formatBRLShort(item.expense))}</span>
        <span style="color:#0284C7; font-weight:700;">Taxa de economia: ${escapeHtml((Number(item.savingsRatePct ?? item.marginPct) || 0).toFixed(1).replace('.', ','))}%</span>
      </div>`;
    if (global.FiFlowPrivacy && typeof global.FiFlowPrivacy.applyMoneyMasks === 'function') {
      global.FiFlowPrivacy.applyMoneyMasks(tipEl);
    }
  }

  function exportSeriesToCsv(chartId) {
    const entry = chartSeriesRegistry.get(chartId);
    if (!entry || !Array.isArray(entry.series)) return;
    const header = 'Periodo,Mes,Entrou,Saiu,Sobrou,Taxa_Economia_Pct,Parcial';
    const rows = entry.series.map((d) =>
      `${d.period},"${d.fullLabel || d.label}",${Number(d.income || 0).toFixed(2)},${Number(d.expense || 0).toFixed(2)},${Number(d.net || 0).toFixed(2)},${Number(d.savingsRatePct ?? d.marginPct ?? 0).toFixed(2)},${d.isPartial ? 'sim' : 'nao'}`
    );
    const csv = '\uFEFF' + [header, ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = entry.filename || 'fiflow_serie_mensal.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showAiToast('CSV exportado com dados reais da conta!');
  }

  function setSendingState(sending) {
    isSending = Boolean(sending);
    const sendBtn = document.getElementById('fiflow-ai-send-btn');
    if (sendBtn) sendBtn.disabled = isSending;
    renderMessages();
  }

  // Parcial Fase 1 (24/12/2026) — resumo nativo local de Recorrências.
  // Se o servidor degradar/falhar (provedor de IA indisponível, chave
  // inválida, timeout da rota), o front já tem os dados carregados — é a
  // mesma fonte da aba "Assinaturas e recorrências"
  // (FiFlowSelectors.selectSubscriptionsOverview sobre o store em memória).
  // Só devolve null quando não há dados locais para resumir; aí sim o
  // usuário vê a mensagem tratada de erro.
  function buildLocalRecurringSummaryText(overview, todayISO) {
    if (!overview || typeof overview !== 'object') return null;
    const items = Array.isArray(overview.items) ? overview.items : [];
    const count = Number(overview.count) || items.length;
    if (count === 0) {
      return 'Não encontrei assinaturas recorrentes nos seus lançamentos. Se você tem alguma assinatura, confira se ela aparece nos lançamentos (descrição e categoria) e tente de novo após sincronizar.';
    }
    const today = String(todayISO || new Date().toISOString().slice(0, 10));
    const fmtDateBR = (iso) => {
      const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
      return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
    };
    const nextCharges = items
      .filter((it) => it.proximaCobrancaISO && it.proximaCobrancaISO >= today)
      .sort((a, b) => String(a.proximaCobrancaISO).localeCompare(String(b.proximaCobrancaISO)))
      .slice(0, 5)
      .map((it) => `- **${fmtDateBR(it.proximaCobrancaISO)}** — ${it.nome}: **${formatBRL(it.custoMensal)}**`)
      .join('\n');
    const topItems = items.slice(0, 5)
      .map((it) => `- **${it.nome}** (${it.categoria || 'Assinatura'}): **${formatBRL(it.custoMensal)}**/mês${it.proximaCobrancaISO ? `, próxima cobrança estimada em **${fmtDateBR(it.proximaCobrancaISO)}**` : ''}`)
      .join('\n');
    return [
      `Identifiquei **${count} ${count === 1 ? 'assinatura recorrente' : 'assinaturas recorrentes'}**:`,
      `- Total mensal estimado: **${formatBRL(overview.totalMensal)}/mês** (**${formatBRL(overview.totalAnual)}/ano**).`,
      nextCharges ? `\n**Próximas cobranças estimadas:**\n${nextCharges}` : '',
      topItems ? `\n**Principais assinaturas:**\n${topItems}` : ''
    ].filter(Boolean).join('\n');
  }

  function tryLocalRecurringSummary() {
    try {
      const store = global.FiFlowApp?.getState?.()?.store;
      if (!store || !Array.isArray(store.transactions) || store.transactions.length === 0) return null;
      const overview = global.FiFlowSelectors?.selectSubscriptionsOverview?.(store);
      return buildLocalRecurringSummaryText(overview);
    } catch (err) {
      console.warn('[FiFlow Copiloto IA] Resumo local de Recorrências indisponível:', err?.message || err);
      return null;
    }
  }

  // Fallback determinístico do "resumo do mês" (26/12/2026): se o servidor
  // degradar/falhar, o front monta o resumo com a MESMA fonte do Painel
  // (dedupe + buildNormalizedModel + seletores de fiflow-selectors.js) —
  // nunca com soma própria, que divergia dos KPIs da tela. Sem os seletores
  // carregados, devolve null e o usuário vê a mensagem tratada de erro em
  // vez de números diferentes do Painel.
  function isMonthSummaryPrompt(text) {
    const norm = String(text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return /\b(resumo|como estou|como esta meu mes|visao geral|saude financeira)\b/.test(norm);
  }

  function buildLocalMonthSummaryText(store, nowISO) {
    const selectors = global.FiFlowSelectors;
    if (!selectors || !store || !Array.isArray(store.transactions) || store.transactions.length === 0) return null;
    const referenceDate = nowISO ? new Date(nowISO) : undefined;
    const cloned = store.transactions.map((t) => (t && typeof t === 'object' ? { ...t } : t));
    const dedup = selectors.deduplicateTransactions(cloned);
    const model = selectors.buildNormalizedModel(
      { ...store, transactions: dedup.deduplicated }, referenceDate);
    const period = selectors.selectPainelPeriodo(model, referenceDate);
    const income = selectors.getReceitaMes(model, period, referenceDate);
    const expense = selectors.getDespesaMes(model, period, referenceDate);
    const net = selectors.getEconomiaMes(model, period, referenceDate);
    const byCat = new Map();
    for (const l of model.lancamentos || []) {
      if (l.status !== 'efetivado' || l.tipo !== 'despesa' || l.period !== period) continue;
      const cat = l.cat || 'Outros';
      byCat.set(cat, Math.round(((byCat.get(cat) || 0) + (Number(l.valor) || 0)) * 100) / 100);
    }
    const top = [...byCat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    return [
      `Resumo de **${period}** (mesmos números do Painel Principal — receita, despesa e economia do mês, só efetivados; transferência entre suas contas e pagamento de fatura não contam como entrada/saída):`,
      `- Entrou: **${formatBRL(income)}**`,
      `- Saiu: **${formatBRL(expense)}**`,
      `- Sobrou: **${formatBRL(net)}**`,
      top.length ? `- Maiores gastos: ${top.map(([c, v]) => `${c} ${formatBRL(v)}`).join(' · ')}` : '- Sem gastos no período.',
      'Posso detalhar uma categoria, buscar um lançamento ou organizar pendências — é só pedir.'
    ].join('\n');
  }

  function tryLocalMonthSummary() {
    try {
      const store = global.FiFlowApp?.getState?.()?.store;
      return buildLocalMonthSummaryText(store);
    } catch (err) {
      console.warn('[FiFlow Copiloto IA] Resumo local do mês indisponível:', err?.message || err);
      return null;
    }
  }

  // Dispensas/ajustes do Radar vivem no localStorage; o servidor precisa
  // deles para contar pendências igual à tela (131 organizar + 9 ação,
  // não a contagem crua de lançamentos).
  function readRadarContext() {
    try {
      const dismissedRaw = localStorage.getItem('fiflow_dismissed_insights_v1');
      const dismissed = dismissedRaw ? JSON.parse(dismissedRaw) : {};
      const settingsRaw = localStorage.getItem('fiflow_insights_settings_v1');
      const settings = settingsRaw ? JSON.parse(settingsRaw) : null;
      return {
        dismissedIds: dismissed && typeof dismissed === 'object'
          ? Object.keys(dismissed).slice(0, 2000)
          : [],
        settings: settings && typeof settings === 'object' ? settings : null
      };
    } catch {
      return null;
    }
  }

  async function sendMessage(rawText) {
    const text = String(rawText || '').trim();
    if (!text || isSending) return;

    const aiCheck = window.PlanGuard?.canUseAiConsultant?.();
    if (aiCheck && !aiCheck.allowed) {
      window.PlanGuard.openUpgradeModal(aiCheck);
      return;
    }

    const input = document.getElementById('fiflow-ai-input');
    if (input) {
      input.value = '';
      input.style.height = 'auto';
    }

    if (messages.length === 0) {
      messages.push(buildWelcomeMessage());
    }
    messages.push({ role: 'user', text, ts: Date.now() });
    setSendingState(true);

    try {
      const headers = global.FiFlowApp?.getAuthHeaders
        ? global.FiFlowApp.getAuthHeaders({ 'Content-Type': 'application/json' })
        : { 'Content-Type': 'application/json' };

      const historyPayload = messages
        .filter((m) => !m.isWelcome)
        .slice(-7, -1)
        .map((m) => ({ role: m.role, content: String(m.text || '').slice(0, 600) }));

      const activeFilters = global.FiFlowApp?.getActiveFilters
        ? global.FiFlowApp.getActiveFilters()
        : {};

      const resp = await fetch('/api/ai/assistant', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          message: text,
          history: historyPayload,
          activeFilters,
          radarContext: readRadarContext(),
          conversationId,
          contextMode,
          mode: currentMode,
          model: selectedModel
        })
      });

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        if ((resp.status === 403 || resp.status === 429) && window.PlanGuard) {
          window.PlanGuard.openUpgradeModal(
            data.allowance || {
              allowed: false,
              reason: data.error,
              byokEligible: Boolean(data.byokEligible)
            }
          );
        }
        // Sem data.error a resposta não veio do handler (ex.: erro da plataforma
        // em HTML); incluir o status HTTP para o diagnóstico não ficar genérico.
        throw new Error(data.error || `Falha ao consultar Copiloto IA (HTTP ${resp.status})`);
      }

      if (data.contextStats) {
        applyContextStats(data.contextStats);
      }
      if (Object.prototype.hasOwnProperty.call(data, 'conversationId')) {
        setConversationId(data.conversationId);
      }

      // Servidor degradou (IA indisponível/timeout) numa consulta de
      // Recorrências: entrega o resumo nativo local em vez da mensagem de
      // erro, sempre que houver dados carregados na tela.
      let replyText = data.reply || 'Operação concluída.';
      if (data.degraded && /assinatur|recorren|parcel/i.test(text)) {
        const localSummary = tryLocalRecurringSummary();
        if (localSummary) replyText = localSummary;
      }
      // Idem para "resumo do mês": servidor degradado não vira mensagem de
      // erro se a store já está carregada na tela.
      if (data.degraded && isMonthSummaryPrompt(text)) {
        const localSummary = tryLocalMonthSummary();
        if (localSummary) replyText = localSummary;
      }

      messages.push({
        role: 'assistant',
        text: replyText,
        actions: Array.isArray(data.actionsExecuted) ? data.actionsExecuted : [],
        uiBlocks: Array.isArray(data.uiBlocks) ? data.uiBlocks : [],
        trace: data.trace || null,
        copilotAction: data.copilotAction || null,
        interactiveActions: Array.isArray(data.interactiveActions) ? data.interactiveActions : [],
        ts: Date.now()
      });

      if (Array.isArray(data.suggestions) && data.suggestions.length > 0) {
        quickChips = [
          ...data.suggestions.slice(0, 3).map((s) => ({ label: s, prompt: s, immediate: true })),
          DEFAULT_CHIPS[4]
        ];
        renderChips();
      }

      if (data.refreshRequired) {
        try {
          sessionStorage.removeItem('fiflow_v2_store_cache_v1');
        } catch { }
        if (global.FiFlowApp?.refreshData) {
          await global.FiFlowApp.refreshData({ syncPluggy: false });
        }
        showAiToast('Banco atualizado e painel sincronizado!');
      }

      if (data.uiAction?.type === 'apply_filter' && global.FiFlowApp?.applyFiltersFromAI) {
        global.FiFlowApp.applyFiltersFromAI(data.uiAction.filters);
      }
    } catch (err) {
      // Recorrências nunca exibe o erro técnico (ex.: "HTTP 500" da
      // plataforma): primeiro tenta o resumo nativo local (mesma fonte da
      // aba Assinaturas); sem dados locais, mensagem útil com o caminho
      // alternativo na tela. O detalhe fica no console para diagnóstico.
      const isRecurringPrompt = /assinatur|recorren|parcel/i.test(text);
      const isSummaryPrompt = isMonthSummaryPrompt(text);
      if (isRecurringPrompt || isSummaryPrompt) {
        console.warn('[FiFlow Copiloto IA] Consulta falhou, tentando resumo local:', err.message);
      }
      const localSummary = isRecurringPrompt
        ? tryLocalRecurringSummary()
        : (isSummaryPrompt ? tryLocalMonthSummary() : null);
      messages.push({
        role: 'assistant',
        text: localSummary || (isRecurringPrompt
          ? 'Não consegui consultar suas assinaturas e parcelamentos agora. Tente novamente em instantes; enquanto isso, você pode ver suas assinaturas e próximas cobranças na aba "Assinaturas e recorrências", em Contas a pagar.'
          : isSummaryPrompt
            ? 'Não consegui montar o resumo do mês agora porque seus dados ainda não carregaram nesta tela. Aguarde o Painel carregar e tente novamente em instantes.'
            : `Não consegui concluir agora: ${err.message}`),
        actions: [],
        uiBlocks: [],
        ts: Date.now()
      });
    } finally {
      setSendingState(false);
      updateContextBar();
    }
  }

  function syncDatabaseContext() {
    loadEngineCapabilities(true);
    if (messages.length === 0) {
      renderMessages();
    }
  }

  function setExpandedState(expand) {
    const card = document.getElementById('fiflow-ai-chat-card');
    const backdrop = document.getElementById('fiflow-ai-backdrop');
    const btn = document.getElementById('fiflow-ai-expand-btn');
    if (!card) return;
    const isExpanded = typeof expand === 'boolean' ? expand : !card.classList.contains('fiflow-ai-card--expanded');

    if (isExpanded) {
      card.style.height = '';
      card.style.maxHeight = '';
      card.classList.add('fiflow-ai-card--expanded');
      if (backdrop) backdrop.hidden = false;
      if (btn) btn.title = 'Recolher visualização';
    } else {
      card.classList.remove('fiflow-ai-card--expanded');
      if (backdrop) backdrop.hidden = true;
      if (btn) btn.title = 'Expandir visualização';
      global.dispatchEvent(new Event('resize'));
    }
    const container = document.getElementById('fiflow-ai-messages');
    if (container) {
      requestAnimationFrame(() => {
        container.scrollTop = container.scrollHeight;
      });
    }
  }

  function bindDelegatedInteractions() {
    const container = document.getElementById('fiflow-ai-messages');
    if (!container || container.__fiflowDelegated) return;
    container.__fiflowDelegated = true;

    container.addEventListener('mouseover', (e) => {
      const grp = e.target.closest?.('[data-bar-idx][data-chart-id]');
      if (grp) {
        updateChartTooltip(grp.getAttribute('data-chart-id'), Number(grp.getAttribute('data-bar-idx')));
      }
    });

    // Teclado/toque no gráfico: foco num mês já mostra os valores dele;
    // Enter/Espaço confirma e as setas andam entre os meses.
    container.addEventListener('focusin', (e) => {
      const grp = e.target.closest?.('[data-bar-idx][data-chart-id]');
      if (grp) {
        updateChartTooltip(grp.getAttribute('data-chart-id'), Number(grp.getAttribute('data-bar-idx')));
      }
    });

    container.addEventListener('keydown', (e) => {
      const grp = e.target.closest?.('[data-bar-idx][data-chart-id]');
      if (!grp) return;
      const chartId = grp.getAttribute('data-chart-id');
      const idx = Number(grp.getAttribute('data-bar-idx'));
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        updateChartTooltip(chartId, idx);
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const nextIdx = idx + (e.key === 'ArrowRight' ? 1 : -1);
        const next = container.querySelector(`[data-chart-id="${chartId}"][data-bar-idx="${nextIdx}"]`);
        if (next) next.focus();
      }
    });

    container.addEventListener('click', (e) => {
      const grp = e.target.closest?.('[data-bar-idx][data-chart-id]');
      if (grp) {
        updateChartTooltip(grp.getAttribute('data-chart-id'), Number(grp.getAttribute('data-bar-idx')));
        return;
      }

      const csvBtn = e.target.closest?.('[data-export-csv]');
      if (csvBtn) {
        exportSeriesToCsv(csvBtn.getAttribute('data-export-csv'));
        return;
      }

      const detailBtn = e.target.closest?.('[data-toggle-detail]');
      if (detailBtn) {
        const cid = detailBtn.getAttribute('data-toggle-detail');
        const box = document.getElementById(`detail-${cid}`);
        if (box) {
          box.hidden = !box.hidden;
          detailBtn.textContent = box.hidden ? 'Ver Tabela' : 'Ocultar Tabela';
          detailBtn.setAttribute('aria-expanded', box.hidden ? 'false' : 'true');
        }
        return;
      }

      const promptBtn = e.target.closest?.('[data-trigger-prompt]');
      if (promptBtn && !isSending) {
        sendMessage(promptBtn.getAttribute('data-trigger-prompt'));
        return;
      }

      const copyBtn = e.target.closest?.('[data-copy-code]');
      if (copyBtn) {
        const codeEl = document.getElementById(copyBtn.getAttribute('data-copy-code'));
        if (codeEl) {
          const text = codeEl.innerText || codeEl.textContent || '';
          if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(text).catch(() => {});
          }
          showAiToast('Explicação copiada para a área de transferência!');
        }
      }
    });
  }

  function initAiChatWidget() {
    const card = document.getElementById('fiflow-ai-chat-card');
    if (!card) return;

    messages = [];
    syncModeButtonsUI();
    renderChips();
    renderMessages();
    updateContextBar();
    bindDelegatedInteractions();
    loadEngineCapabilities(true);
    loadLatestConversation();

    const form = document.getElementById('fiflow-ai-form');
    const input = document.getElementById('fiflow-ai-input');
    const clearBtn = document.getElementById('fiflow-ai-clear-btn');
    const expandBtn = document.getElementById('fiflow-ai-expand-btn');
    const backdrop = document.getElementById('fiflow-ai-backdrop');

    if (form && !form.__fiflowBound) {
      form.__fiflowBound = true;
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        if (input) sendMessage(input.value);
      });
    }

    if (input && !input.__fiflowBound) {
      input.__fiflowBound = true;
      input.addEventListener('input', () => {
        input.style.height = 'auto';
        input.style.height = `${Math.min(84, input.scrollHeight)}px`;
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          sendMessage(input.value);
        }
      });
    }


    if (expandBtn && !expandBtn.__fiflowBound) {
      expandBtn.__fiflowBound = true;
      expandBtn.addEventListener('click', () => setExpandedState());
    }

    if (backdrop && !backdrop.__fiflowBound) {
      backdrop.__fiflowBound = true;
      backdrop.addEventListener('click', () => setExpandedState(false));
    }

    if (!global.__fiflowAiEscBound) {
      global.__fiflowAiEscBound = true;
      global.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          const c = document.getElementById('fiflow-ai-chat-card');
          if (c && c.classList.contains('fiflow-ai-card--expanded')) {
            setExpandedState(false);
          }
        }
      });
    }

    if (clearBtn && !clearBtn.__fiflowBound) {
      clearBtn.__fiflowBound = true;
      clearBtn.addEventListener('click', () => {
        if (isSending) return;
        setConversationId(null);
        latestContextLoaded = true;
        messages = [];
        quickChips = [...DEFAULT_CHIPS];
        renderChips();
        renderMessages();
      });
    }

    global.addEventListener('fiflow:store-updated', syncDatabaseContext);
    global.addEventListener('fiflow:privacy-change', () => {
      const cardEl = document.getElementById('fiflow-ai-chat-card');
      if (cardEl && global.FiFlowPrivacy && typeof global.FiFlowPrivacy.applyMoneyMasks === 'function') {
        global.FiFlowPrivacy.applyMoneyMasks(cardEl);
      }
    });

    // Suporte a prompt pré-carregado via URL (?copilotPrompt=...)
    try {
      const urlParams = new URLSearchParams(window.location.search);
      const urlPrompt = urlParams.get('copilotPrompt');
      if (urlPrompt) {
        urlParams.delete('copilotPrompt');
        const newSearch = urlParams.toString();
        const newUrl = window.location.pathname + (newSearch ? `?${newSearch}` : '') + window.location.hash;
        window.history.replaceState({}, document.title, newUrl);
        setTimeout(() => {
          openWithPrompt(urlPrompt, { immediate: true });
        }, 350);
      }
    } catch { }
  }

  function openWithPrompt(promptText, { immediate = true } = {}) {
    const text = String(promptText || '').trim();
    if (!text) return;
    setExpandedState(true);
    const card = document.getElementById('fiflow-ai-chat-card');
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    const input = document.getElementById('fiflow-ai-input');
    if (input) {
      input.value = text;
      input.style.height = 'auto';
      input.style.height = `${Math.min(84, input.scrollHeight)}px`;
      input.focus();
    }
    if (immediate && !isSending) {
      sendMessage(text);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAiChatWidget);
  } else {
    initAiChatWidget();
  }

  global.FiFlowAiChatText = { normalizeCopilotText, maskMoneyInEscapedHtml, cleanFirstName, buildLocalRecurringSummaryText, buildLocalMonthSummaryText, isMonthSummaryPrompt, buildWelcomeMessage, greetingForHour, sortRestoredMessages };

  global.FiFlowAiChat = {
    sendMessage,
    openWithPrompt,
    clearHistory: () => {
      setConversationId(null);
      latestContextLoaded = true;
      messages = [];
      renderMessages();
    },
    toggleExpand: setExpandedState
  };
})(window);
