/* Cache only public assets on this origin. Session and API requests use the network. */
'use strict';
var CACHE = 'paulinho-shell-v1';
var CORE = [
  '/', '/css/pos.css', '/js/offline-store.js', '/js/cash.js', '/js/orders.js', '/js/pos.js',
  '/assets/branding/paulinho.svg'
];
self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(CACHE).then(function (cache) { return cache.addAll(CORE); })
    .then(function () { return self.skipWaiting(); }));
});
self.addEventListener('activate', function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (name) {
      return name.indexOf('paulinho-shell-') === 0 && name !== CACHE;
    }).map(function (name) { return caches.delete(name); }));
  }).then(function () { return self.clients.claim(); }));
});
self.addEventListener('fetch', function (event) {
  var request = event.request;
  var url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  var core = CORE.indexOf(url.pathname) !== -1;
  var image = /^\/assets\/products\/[a-z0-9-]+\.jpg$/.test(url.pathname);
  if (!core && !image) return;
  event.respondWith(caches.open(CACHE).then(function (cache) {
    return fetch(request).then(function (response) {
      if (response.status >= 500) return cache.match(url.pathname).then(function (cached) { return cached || response; });
      if (!response.ok) return response;
      var copy = response.clone();
      return cache.put(url.pathname, copy).catch(function () {}).then(function () { return response; });
    }).catch(function () {
      return cache.match(url.pathname).then(function (cached) {
        return cached || Response.error();
      });
    });
  }));
});
