// service-worker.js — Killer Service Worker para purgar caches de versões anteriores (SPA)
self.addEventListener('install', function (event) {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.map(function (key) {
          return caches.delete(key);
        })
      );
    }).then(function () {
      return self.registration.unregister();
    }).then(function () {
      return self.clients.claim();
    }).then(function () {
      return self.clients.matchAll({ type: 'window' });
    }).then(function (clients) {
      clients.forEach(function (client) {
        if (client.url && client.navigate) {
          client.navigate(client.url);
        }
      });
    })
  );
});

self.addEventListener('fetch', function (event) {
  // Passa direto para a rede sem interceptar nem armazenar cache
  return;
});
