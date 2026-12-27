// assets/js/fiflow-theme-privacy.js — Controle único de Tema (claro/escuro) e Privacidade Global (data-money)
(function (global) {
  'use strict';

  // Purga imediata de Service Worker e Caches legados da versão anterior
  try {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistrations().then(function (registrations) {
        for (var i = 0; i < registrations.length; i++) {
          registrations[i].unregister();
        }
      });
    }
    if (window.caches) {
      caches.keys().then(function (keys) {
        keys.forEach(function (k) {
          if (k.indexOf('fiflow') !== -1 || k.indexOf('pwa') !== -1) {
            caches.delete(k);
          }
        });
      });
    }
  } catch (e) {}

  var THEME_KEY = 'theme';
  var PRIVACY_STORAGE_KEY = 'fiflow_privacy_mode';
  var PRIVACY_CLASS = 'fiflow-privacy-hidden';
  var MASKED_DEFAULT = 'R$ •••••';
  var MASKED_COMPACT = 'R$ •••';
  var MONEY_REGEX = /(?:[+-]\s*)?R\$\s*(?:[\d.]+(?:,\d{1,2})?[kKmMbB]?|•••••|•••)/g;
  var SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'INPUT', 'TEXTAREA', 'SELECT', 'OPTION']);
  var isApplyingMasks = false;
  var observerStarted = false;
  var maskScheduled = false;

  // ==================== TEMA CLARO / ESCURO ====================
  function isDarkTheme() {
    try {
      var stored = localStorage.getItem(THEME_KEY);
      if (stored === 'dark') return true;
      if (stored === 'light') return false;
    } catch (e) {}
    return Boolean(global.matchMedia && global.matchMedia('(prefers-color-scheme: dark)').matches);
  }

  function syncThemeButtonState(dark) {
    var label = dark ? 'Ativar tema claro' : 'Ativar tema escuro';
    document.querySelectorAll('[data-fiflow-theme-toggle]').forEach(function (btn) {
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
      btn.setAttribute('aria-pressed', dark ? 'true' : 'false');
    });
  }

  function applyTheme(dark) {
    if (dark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    syncThemeButtonState(Boolean(dark));
  }

  function setTheme(nextTheme) {
    var dark = nextTheme === 'dark' || nextTheme === true;
    try {
      localStorage.setItem(THEME_KEY, dark ? 'dark' : 'light');
    } catch (e) {}
    applyTheme(dark);
    global.dispatchEvent(new CustomEvent('fiflow:theme-change', { detail: { theme: dark ? 'dark' : 'light' } }));
  }

  function toggleTheme() {
    var currentlyDark = document.documentElement.classList.contains('dark');
    setTheme(!currentlyDark);
  }

  // Aplica imediatamente para evitar FOUC
  applyTheme(isDarkTheme());

  // ==================== PRIVACIDADE GLOBAL (OCULTAR VALORES) ====================
  function isHidden() {
    try {
      if (localStorage.getItem(PRIVACY_STORAGE_KEY) === 'true') return true;
      if (localStorage.getItem(PRIVACY_STORAGE_KEY) === 'false') return false;
    } catch (e) {}
    return document.documentElement.classList.contains(PRIVACY_CLASS);
  }

  function syncButtonState(hidden) {
    var label = hidden ? 'Mostrar valores' : 'Ocultar valores';
    document.querySelectorAll('[data-fiflow-privacy-toggle]').forEach(function (btn) {
      btn.setAttribute('aria-pressed', hidden ? 'true' : 'false');
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
    });
  }

  function applyPrivacyClass(hidden) {
    if (hidden) {
      document.documentElement.classList.add(PRIVACY_CLASS);
    } else {
      document.documentElement.classList.remove(PRIVACY_CLASS);
    }
    syncButtonState(hidden);
  }

  function shouldSkipNode(el) {
    if (!el) return true;
    if (el.nodeType !== 1) return false;
    if (SKIP_TAGS.has(el.tagName)) return true;
    if (el.closest && el.closest('input, textarea, select, script, style, .fiflow-ai-input')) return true;
    return false;
  }

  function getCompactMask(el) {
    if (!el) return MASKED_DEFAULT;
    if (
      el.namespaceURI === 'http://www.w3.org/2000/svg' ||
      (el.closest && el.closest('.fc-event, .fiflow-donut-cat-val, .fiflow-gen-tooltip, svg'))
    ) {
      return MASKED_COMPACT;
    }
    return MASKED_DEFAULT;
  }

  function tagAndMaskElement(el, hidden) {
    if (!el || el.nodeType !== 1 || shouldSkipNode(el)) return;
    if (!el.hasAttribute('data-money')) {
      el.setAttribute('data-money', 'true');
    }

    // Não altera elementos que contêm sub-elementos [data-money]
    if (el.querySelector && el.querySelector('[data-money]')) return;

    var current = el.textContent || '';
    var hasMaskChars = current.indexOf('•') !== -1;

    if (!hasMaskChars && /R\$/.test(current)) {
      el.setAttribute('data-money-raw', current);
    }

    if (hidden) {
      var maskTxt = getCompactMask(el);
      if (current.trim() !== maskTxt) {
        if (!hasMaskChars) {
          el.setAttribute('data-money-raw', current);
        }
        el.textContent = maskTxt;
      }
    } else {
      var raw = el.getAttribute('data-money-raw');
      if (raw && hasMaskChars) {
        el.textContent = raw;
      }
    }
  }

  function wrapMixedMoneyTextNode(textNode) {
    var txt = textNode.nodeValue || '';
    if (txt.indexOf('R$') === -1) return;
    var parent = textNode.parentElement;
    if (!parent || shouldSkipNode(parent)) return;

    // Se já está dentro de [data-money], não duplica
    if (parent.closest && parent.closest('[data-money]')) return;

    // Caso 1: único nó filho textual e texto inteiro é apenas a cifra em R$
    var trimmed = txt.trim();
    MONEY_REGEX.lastIndex = 0;
    var singleMatch = trimmed.match(/^(?:[+-]\s*)?R\$\s*(?:[\d.]+(?:,\d{1,2})?[kKmMbB]?|•••••|•••)$/);
    if (singleMatch && parent.childNodes.length === 1) {
      parent.setAttribute('data-money', 'true');
      return;
    }

    // Caso 2: dentro de SVG <text>, marca diretamente o elemento <text>
    if (parent.namespaceURI === 'http://www.w3.org/2000/svg') {
      parent.setAttribute('data-money', 'true');
      return;
    }

    // Caso 3: texto misto (ex.: "12x de - R$ 62,31" ou "Santander • 27/11/2026 • -R$ 58,00")
    MONEY_REGEX.lastIndex = 0;
    var match;
    var lastIdx = 0;
    var frag = document.createDocumentFragment();
    var matchedAny = false;
    while ((match = MONEY_REGEX.exec(txt)) !== null) {
      matchedAny = true;
      if (match.index > lastIdx) {
        frag.appendChild(document.createTextNode(txt.slice(lastIdx, match.index)));
      }
      var span = document.createElement('span');
      span.setAttribute('data-money', 'true');
      span.setAttribute('data-money-raw', match[0]);
      span.textContent = match[0];
      frag.appendChild(span);
      lastIdx = match.index + match[0].length;
    }
    if (matchedAny) {
      if (lastIdx < txt.length) {
        frag.appendChild(document.createTextNode(txt.slice(lastIdx)));
      }
      parent.replaceChild(frag, textNode);
    }
  }

  function applyMoneyMasks(rootEl) {
    if (isApplyingMasks) return;
    var target = rootEl || document.body;
    if (!target) return;

    isApplyingMasks = true;
    try {
      var hidden = isHidden();

      // 1. Descobre valores em R$ ainda sem [data-money]
      var textNodes = [];
      var walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
      var n;
      while ((n = walker.nextNode())) {
        if (n.nodeValue && n.nodeValue.indexOf('R$') !== -1) {
          textNodes.push(n);
        }
      }
      for (var i = 0; i < textNodes.length; i++) {
        wrapMixedMoneyTextNode(textNodes[i]);
      }

      // 2. Aplica máscara/restauração em todos os [data-money]
      var moneyEls = target.querySelectorAll('[data-money]');
      for (var j = 0; j < moneyEls.length; j++) {
        tagAndMaskElement(moneyEls[j], hidden);
      }
    } finally {
      isApplyingMasks = false;
    }
  }

  function scheduleMoneyMaskPass() {
    if (maskScheduled || isApplyingMasks) return;
    maskScheduled = true;
    Promise.resolve().then(function () {
      maskScheduled = false;
      applyMoneyMasks(document.body);
    });
  }

  function startMoneyObserver() {
    if (observerStarted || !document.body || typeof MutationObserver === 'undefined') return;
    observerStarted = true;
    var observer = new MutationObserver(function (mutations) {
      if (isApplyingMasks) return;
      for (var i = 0; i < mutations.length; i++) {
        if (mutations[i].addedNodes && mutations[i].addedNodes.length > 0) {
          scheduleMoneyMaskPass();
          return;
        }
        if (mutations[i].type === 'characterData') {
          scheduleMoneyMaskPass();
          return;
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }

  function setHidden(hidden, emitEvent) {
    var nextHidden = Boolean(hidden);
    try {
      localStorage.setItem(PRIVACY_STORAGE_KEY, nextHidden ? 'true' : 'false');
    } catch (e) {}
    applyPrivacyClass(nextHidden);
    applyMoneyMasks(document.body);
    if (emitEvent !== false) {
      global.dispatchEvent(
        new CustomEvent('fiflow:privacy-change', { detail: { hidden: nextHidden } })
      );
    }
  }

  function togglePrivacy() {
    setHidden(!isHidden(), true);
  }

  applyPrivacyClass(isHidden());

  function bindControls() {
    syncThemeButtonState(isDarkTheme());
    syncButtonState(isHidden());
    document.querySelectorAll('[data-fiflow-theme-toggle]').forEach(function (themeBtn) {
      if (!themeBtn.__fiflowThemeBound) {
        themeBtn.__fiflowThemeBound = true;
        themeBtn.addEventListener('click', toggleTheme);
      }
    });
    document.querySelectorAll('[data-fiflow-privacy-toggle]').forEach(function (privacyBtn) {
      if (!privacyBtn.__fiflowPrivacyBound) {
        privacyBtn.__fiflowPrivacyBound = true;
        privacyBtn.addEventListener('click', togglePrivacy);
      }
    });
    applyMoneyMasks(document.body);
    startMoneyObserver();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindControls);
  } else {
    bindControls();
  }

  // Mantém tema e privacidade sincronizados entre múltiplas abas
  global.addEventListener('storage', function (e) {
    if (e.key === THEME_KEY) {
      applyTheme(isDarkTheme());
      global.dispatchEvent(new CustomEvent('fiflow:theme-change', { detail: { theme: isDarkTheme() ? 'dark' : 'light' } }));
    } else if (e.key === PRIVACY_STORAGE_KEY) {
      var hidden = isHidden();
      applyPrivacyClass(hidden);
      applyMoneyMasks(document.body);
      global.dispatchEvent(new CustomEvent('fiflow:privacy-change', { detail: { hidden: hidden } }));
    }
  });

  global.FiFlowTheme = {
    isDark: isDarkTheme,
    setTheme: setTheme,
    toggle: toggleTheme
  };

  global.FiFlowPrivacy = {
    isHidden: isHidden,
    setHidden: setHidden,
    toggle: togglePrivacy,
    applyMoneyMasks: applyMoneyMasks
  };

  global.FiFlowFlatpickrLocalePt = {
    firstDayOfWeek: 0,
    weekdays: {
      shorthand: ['dom.', 'seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.'],
      longhand: ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado']
    },
    months: {
      shorthand: ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'],
      longhand: ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']
    }
  };
})(window);
