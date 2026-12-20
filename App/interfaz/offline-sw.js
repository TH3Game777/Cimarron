'use strict';
var CACHE='cimarron-shell-20261218-153949';
var SHELL = [
  './',
  './index.html',
  './estadisticas.html',
  './manifest.webmanifest?v=20261119-cimarron-v1',
  './cimarron-icon-16.png?v=20261119-cimarron-v1',
  './cimarron-icon-32.png?v=20261119-cimarron-v1',
  './cimarron-icon-180.png?v=20261119-cimarron-v1',
  './cimarron-icon-192.png?v=20261119-cimarron-v1',
  './cimarron-icon-512.png?v=20261119-cimarron-v1',
  './settings-gears.png?v=20261105-settings-v20',
  './lrcs%20instrumental.txt?v=20261105-lyrics-v21',
  './navidrome-player.css?v=20261123-legible-v1',
  './library-browser.css?v=20261123-legible-v1',
  './offline-playlists.css?v=20261123-legible-v1',
  './lyrics-editor-enhancements.js?v=20261123-legible-v1',
  './profile-sync-enhancements.js?v=20261123-legible-v1',
  './playback-wake-lock.js?v=20261123-legible-v1',
  './mtv-play-all.js?v=20261206-paginacion-biblioteca-v1',
  './navidrome-player.js?v=20261218-tvsnes-mp3-v1',
  './multiroom-player.js?v=20261211-sala-delegada-v3',
  './offline-playlists.js?v=20261127-flac-original-v1',
  './screen-lock.js?v=20261123-legible-v1',
  './firetv-playback.js?v=20261123-legible-v1',
  './library-browser.js?v=20261206-playlists-filtros-v1',
  './catalog-sync.js?v=20261203-tvgym-v1',
  './app.css?v=20261123-legible-v1',
  './catalogo.js?v=20261206-paginacion-biblioteca-v1',
  './catalogo-puente.js?v=20261203-tvgym-v1',
  './cimarron-cabina.css?v=20261125-cabina-tv-v3','./cimarron-cabina.js?v=20261125-cabina-tv-v3',
  './fuentes-letra/share-tech-mono.woff2',
  './diagnostico-arranque.js?v=20261124-diagnostico-v1',
  './sobre-lo-que-suena.js?v=20261125-sobre-v1',
  './sobre-lo-que-suena.css?v=20261125-sobre-v1',
  './vista-artista.js?v=20261125-vista-artista-v3',
  './vista-artista.css?v=20261125-vista-artista-v1',
  './letra-instrumental-al-guardar.js?v=20261126-instrumental-v1',
  './celular.css?v=20261202-iphone-v1',
  './celular-lista.css?v=20261202-lista-v1','./celular-lista.js?v=20261202-lista-v1',
  './selector-destino.css?v=20261211-selector-destino-v1','./panel-control.css?v=20261211-panel-control-v1','./selector-destino.js?v=20261211-selector-destino-v1','./panel-control.js?v=20261211-panel-control-v1'
];
self.addEventListener('install', function (event) {
  event.waitUntil(
    caches
      .open(CACHE)
      .then(function (cache) {
        return cache.addAll(SHELL);
      })
      .then(function () {
        return self.skipWaiting();
      }),
  );
});
self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches
      .keys()
      .then(function (keys) {
        return Promise.all(
          keys
            .filter(function (key) {
              return (
                (key.indexOf('biblioteca-ms-shell-') === 0 || key.indexOf('cimarron-shell-') === 0) &&
                key !== CACHE
              );
            })
            .map(function (key) {
              return caches.delete(key);
            }),
        );
      })
      .then(function () {
        return self.clients.claim();
      }),
  );
});
self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;
  var url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.indexOf('/api/') >= 0 || url.pathname.indexOf('/rest/') >= 0) return;
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(function (response) {
          var copy = response.clone();
          caches.open(CACHE).then(function (cache) {
            cache.put('./', copy);
          });
          return response;
        })
        .catch(function () {
          return caches.match('./').then(function (found) {
            return found || caches.match('./index.html');
          });
        }),
    );
    return;
  }
  event.respondWith(
    fetch(request)
      .then(function (response) {
        if (response && response.ok) {
          var copy = response.clone();
          caches.open(CACHE).then(function (cache) {
            cache.put(request, copy);
          });
        }
        return response;
      })
      .catch(function () {
        return caches.match(request).then(function (found) {
          if (found) return found;
          var clean = new Request(url.origin + url.pathname);
          return caches.match(clean);
        });
      }),
  );
});
