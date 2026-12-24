(function () {
  var h = window.location.hash || '';
  var s = window.location.search || '';
  var isAuthCallback = /access_token=|refresh_token=|error_description=|type=(recovery|signup|magiclink|invite)/i.test(h) ||
    /[?&](code|token_hash|error_description)=/i.test(s);
  if (isAuthCallback && window.location.hostname !== 'app.fiflow.com.br') {
    window.location.replace('https://app.fiflow.com.br/' + s + h);
    return;
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.getRegistrations().then(function (regs) {
      regs.forEach(function (reg) { reg.unregister(); });
    }).catch(function () {});
  }

  function initAos() {
    if (window.AOS && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) {
      window.AOS.init({ duration: 750, once: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initAos);
  } else {
    initAos();
  }
})();
