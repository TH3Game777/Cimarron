(function () {
  'use strict';
  var DB_NAME = 'personalMusicOfflineV1',
    DB_VERSION = 1,
    TRACK_STORE = 'tracks',
    PLAYLIST_STORE = 'playlists';
  var dbPromise = null,
    downloadController = null,
    objectUrls = [],
    preparedOffline = null,
    uiBusy = false;

  function player() {
    return window.personalMusicPlayer || null;
  }
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function formatBytes(value) {
    var n = Math.max(0, Number(value) || 0),
      units = ['B', 'KB', 'MB', 'GB'],
      i = 0;
    while (n >= 1024 && i < units.length - 1) {
      n /= 1024;
      i++;
    }
    return (n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)) + ' ' + units[i];
  }
  function asArray(value) {
    return Array.isArray(value) ? value : value ? [value] : [];
  }
  function normalizeTrack(track) {
    return {
      id: String((track && track.id) || ''),
      title: String((track && track.title) || 'Canción'),
      artist: String((track && track.artist) || ''),
      album: String((track && track.album) || ''),
      duration: Number((track && track.duration) || 0),
      coverArt: String((track && (track.coverArt || track.artwork)) || ''),
      catalogKey: String((track && track.catalogKey) || ''),
    };
  }

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) {
        reject(new Error('Este navegador no permite guardar audio sin conexión.'));
        return;
      }
      var request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = function () {
        var db = request.result;
        if (!db.objectStoreNames.contains(TRACK_STORE)) db.createObjectStore(TRACK_STORE, { keyPath: 'id' });
        if (!db.objectStoreNames.contains(PLAYLIST_STORE))
          db.createObjectStore(PLAYLIST_STORE, { keyPath: 'id' });
      };
      request.onsuccess = function () {
        resolve(request.result);
      };
      request.onerror = function () {
        reject(request.error || new Error('No se pudo abrir el almacenamiento sin conexión.'));
      };
    });
    return dbPromise;
  }
  function requestResult(request) {
    return new Promise(function (resolve, reject) {
      request.onsuccess = function () {
        resolve(request.result);
      };
      request.onerror = function () {
        reject(request.error || new Error('Falló el almacenamiento local.'));
      };
    });
  }
  async function storeGet(store, key) {
    var db = await openDb(),
      tx = db.transaction(store, 'readonly');
    return requestResult(tx.objectStore(store).get(String(key)));
  }
  async function storePut(store, value) {
    var db = await openDb(),
      tx = db.transaction(store, 'readwrite');
    await requestResult(tx.objectStore(store).put(value));
    return value;
  }
  async function storeDelete(store, key) {
    var db = await openDb(),
      tx = db.transaction(store, 'readwrite');
    await requestResult(tx.objectStore(store).delete(String(key)));
  }
  async function storeAll(store) {
    var db = await openDb(),
      tx = db.transaction(store, 'readonly'),
      objectStore = tx.objectStore(store);
    if (objectStore.getAll) return requestResult(objectStore.getAll());
    return new Promise(function (resolve, reject) {
      var rows = [],
        cursor = objectStore.openCursor();
      cursor.onsuccess = function () {
        var item = cursor.result;
        if (!item) {
          resolve(rows);
          return;
        }
        rows.push(item.value);
        item.continue();
      };
      cursor.onerror = function () {
        reject(cursor.error || new Error('No se pudo leer el almacenamiento.'));
      };
    });
  }

  function ensureDialog() {
    var dialog = document.getElementById('offlineDownloadDialog');
    if (dialog) return dialog;
    dialog = document.createElement('dialog');
    dialog.id = 'offlineDownloadDialog';
    dialog.className = 'offlineDownloadDialog';
    dialog.innerHTML =
      '<div class="offlineDownloadShell"><div class="offlineDownloadHead"><div><small>REPRODUCCIÓN SIN INTERNET</small><h3>Descargando playlist</h3></div></div><p class="offlineDownloadMessage">Preparando…</p><p class="offlineWakeNote" hidden></p><progress max="1" value="0"></progress><div class="offlineDownloadMeta"></div><div class="offlineDownloadActions"><button type="button" data-offline-cancel>Cancelar</button><button type="button" data-offline-close hidden>Cerrar</button></div></div>';
    dialog.addEventListener('cancel', function (event) {
      if (downloadController) {
        event.preventDefault();
        downloadController.abort();
      }
    });
    dialog.addEventListener('click', function (event) {
      if (event.target.closest('[data-offline-cancel]') && downloadController) downloadController.abort();
      if (event.target.closest('[data-offline-close]')) dialog.close();
    });
    document.body.appendChild(dialog);
    return dialog;
  }
  function updateDialog(message, current, total, bytes, error, done) {
    var dialog = ensureDialog(),
      progress = dialog.querySelector('progress'),
      meta = dialog.querySelector('.offlineDownloadMeta');
    dialog.querySelector('.offlineDownloadMessage').textContent = message;
    progress.max = Math.max(1, total || 1);
    progress.value = Math.max(0, current || 0);
    meta.textContent =
      (total ? current + ' de ' + total + ' canciones' : '') + (bytes ? ' · ' + formatBytes(bytes) : '');
    dialog.classList.toggle('is-error', !!error);
    dialog.querySelector('[data-offline-cancel]').hidden = !!done;
    dialog.querySelector('[data-offline-close]').hidden = !done;
    if (!dialog.open) dialog.showModal();
  }
  function setDownloadWakeNote(message, warning) {
    var note = ensureDialog().querySelector('.offlineWakeNote');
    note.textContent = String(message || '');
    note.hidden = !message;
    note.classList.toggle('is-warning', !!warning);
  }
  async function holdDownloadWakeLock() {
    var lock = window.personalMusicWakeLock;
    if (!lock || !lock.isSupported || !lock.isSupported()) {
      setDownloadWakeNote(
        'Mantén esta pantalla abierta: este navegador no permite impedir el bloqueo automático.',
        true,
      );
      return false;
    }
    try {
      var active = await lock.hold('playlist-download');
      if (active || (lock.isActive && lock.isActive())) {
        setDownloadWakeNote('La pantalla permanecerá encendida hasta que termine la descarga.', false);
        return true;
      }
      setDownloadWakeNote('No se pudo impedir el bloqueo automático. Mantén esta pantalla abierta.', true);
      return false;
    } catch (_) {
      setDownloadWakeNote('No se pudo impedir el bloqueo automático. Mantén esta pantalla abierta.', true);
      return false;
    }
  }
  function releaseDownloadWakeLock() {
    var lock = window.personalMusicWakeLock;
    if (lock && lock.release) lock.release('playlist-download');
    setDownloadWakeNote('', false);
  }
  function notify(message, error) {
    var bridge = window.__musicCatalogBridge;
    if (bridge && bridge.notify) bridge.notify(message);
    else if (error) window.alert(message);
  }

  async function requestPersistence() {
    try {
      if (navigator.storage && navigator.storage.persist) await navigator.storage.persist();
    } catch (_) {}
  }
  async function ensureEstimatedSpace(tracks) {
    if (!navigator.storage || !navigator.storage.estimate) return;
    try {
      var estimate = await navigator.storage.estimate(),
        seconds = tracks.reduce(function (sum, item) {
          return sum + Math.max(0, Number(item.duration) || 0);
        }, 0),
        needed = Math.max(5 * 1024 * 1024, seconds * 140000), // FLAC original ≈ 1.100 kbps
        available = Math.max(0, Number(estimate.quota || 0) - Number(estimate.usage || 0));
      if (available && needed > available * 0.92)
        throw new Error(
          'No hay suficiente espacio disponible. Se estiman ' +
            formatBytes(needed) +
            ' y quedan aproximadamente ' +
            formatBytes(available) +
            '.',
        );
    } catch (error) {
      if (/suficiente espacio/.test(String(error && error.message))) throw error;
    }
  }
  async function downloadPlaylist(id, name, tracks) {
    var p = player();
    if (!p || !p.isConnected || !p.isConnected() || !p.offlineStreamUrl)
      throw new Error('Conecta Navidrome antes de descargar la playlist.');
    tracks = asArray(tracks)
      .map(normalizeTrack)
      .filter(function (item) {
        return item.id;
      });
    if (!tracks.length) throw new Error('Esta playlist no tiene canciones descargables.');
    downloadController = new AbortController();
    var signal = downloadController.signal,
      totalBytes = 0,
      downloadedNew = [];
    updateDialog('Preparando «' + name + '»…', 0, tracks.length, 0, false, false);
    try {
      await holdDownloadWakeLock();
      await requestPersistence();
      await ensureEstimatedSpace(tracks);
      for (var i = 0; i < tracks.length; i++) {
        if (signal.aborted) throw new DOMException('Descarga cancelada', 'AbortError');
        var track = tracks[i],
          stored = await storeGet(TRACK_STORE, track.id);
        updateDialog('Guardando ' + track.title + '…', i, tracks.length, totalBytes, false, false);
        // Las copias viejas en MP3 (antes de 2026-11-27) se reemplazan por el original.
        if (!stored || !stored.blob || !stored.blob.size || stored.formato !== 'original') {
          var response = await fetch(p.offlineStreamUrl(track.id), {
            cache: 'no-store',
            signal: signal,
          });
          if (!response.ok)
            throw new Error(
              'Navidrome respondió HTTP ' + response.status + ' al descargar «' + track.title + '».',
            );
          var blob = await response.blob();
          if (!blob || !blob.size) throw new Error('La descarga de «' + track.title + '» llegó vacía.');
          stored = Object.assign({}, track, {
            blob: blob,
            mimeType: blob.type || 'audio/flac',
            formato: 'original',
            size: blob.size,
            savedAt: Date.now(),
          });
          await storePut(TRACK_STORE, stored);
          downloadedNew.push(track.id);
        }
        totalBytes += Number(stored.size || (stored.blob && stored.blob.size) || 0);
        updateDialog('Guardada ' + track.title, i + 1, tracks.length, totalBytes, false, false);
      }
      await storePut(PLAYLIST_STORE, {
        id: String(id),
        name: String(name || 'Playlist'),
        trackIds: tracks.map(function (item) {
          return item.id;
        }),
        tracks: tracks,
        savedAt: Date.now(),
        totalBytes: totalBytes,
        formato: 'original',
      });
      if (preparedOffline && preparedOffline.id === String(id)) preparedOffline = null;
      updateDialog(
        'Playlist disponible sin internet.',
        tracks.length,
        tracks.length,
        totalBytes,
        false,
        true,
      );
      notify('«' + name + '» quedó disponible sin internet.');
      await syncOfflineList(true);
      await injectOnlineActions(true);
    } catch (error) {
      if (downloadedNew.length) {
        var referenced = new Set();
        (await storeAll(PLAYLIST_STORE)).forEach(function (list) {
          (list.trackIds || []).forEach(function (trackId) {
            referenced.add(String(trackId));
          });
        });
        for (var j = 0; j < downloadedNew.length; j++)
          if (!referenced.has(String(downloadedNew[j]))) await storeDelete(TRACK_STORE, downloadedNew[j]);
      }
      var cancelled = error && error.name === 'AbortError';
      updateDialog(
        cancelled
          ? 'Descarga cancelada.'
          : 'No se pudo completar la descarga: ' + String((error && error.message) || error),
        0,
        tracks.length,
        totalBytes,
        !cancelled,
        true,
      );
      if (!cancelled)
        notify('No se pudo descargar la playlist: ' + String((error && error.message) || error), true);
    } finally {
      downloadController = null;
      releaseDownloadWakeLock();
    }
  }

  async function removePlaylist(id) {
    var list = await storeGet(PLAYLIST_STORE, id);
    if (!list) return;
    await storeDelete(PLAYLIST_STORE, id);
    if (preparedOffline && preparedOffline.id === String(id)) preparedOffline = null;
    var referenced = new Set();
    (await storeAll(PLAYLIST_STORE)).forEach(function (item) {
      (item.trackIds || []).forEach(function (trackId) {
        referenced.add(String(trackId));
      });
    });
    for (var i = 0; i < (list.trackIds || []).length; i++) {
      var trackId = String(list.trackIds[i]);
      if (!referenced.has(trackId)) await storeDelete(TRACK_STORE, trackId);
    }
    await syncOfflineList(true);
    notify('Descarga eliminada del dispositivo.');
  }
  function clearObjectUrls() {
    objectUrls.forEach(function (url) {
      try {
        URL.revokeObjectURL(url);
      } catch (_) {}
    });
    objectUrls = [];
    preparedOffline = null;
  }
  async function prepareOfflinePlaylist(id) {
    id = String(id);
    if (preparedOffline && preparedOffline.id === id) return preparedOffline;
    var list = await storeGet(PLAYLIST_STORE, id);
    if (!list) throw new Error('Esta playlist no está descargada.');
    var tracks = [],
      created = [];
    try {
      for (var i = 0; i < list.tracks.length; i++) {
        var meta = list.tracks[i],
          stored = await storeGet(TRACK_STORE, meta.id);
        if (!stored || !stored.blob)
          throw new Error('Falta la descarga de «' + meta.title + '». Vuelve a descargar la playlist.');
        var url = URL.createObjectURL(stored.blob);
        created.push(url);
        tracks.push(Object.assign({}, meta, { offlineUrl: url, offline: true }));
      }
    } catch (error) {
      created.forEach(function (url) {
        try {
          URL.revokeObjectURL(url);
        } catch (_) {}
      });
      throw error;
    }
    objectUrls = objectUrls.concat(created);
    preparedOffline = { id: id, list: list, tracks: tracks };
    return preparedOffline;
  }
  function playOfflinePlaylist(id, index) {
    var p = player();
    if (!p || !p.playTracks) return Promise.reject(new Error('El reproductor todavía no está disponible.'));
    id = String(id);
    function start(prepared) {
      var started = p.playTracks(prepared.tracks, Math.max(0, Number(index) || 0), {
        shuffle: false,
        source: 'offline',
      });
      if (started === false) throw new Error('No se pudo preparar la reproducción sin conexión.');
      notify('Reproduciendo «' + prepared.list.name + '» desde este dispositivo.');
      return true;
    }
    if (preparedOffline && preparedOffline.id === id) {
      try {
        return Promise.resolve(start(preparedOffline));
      } catch (error) {
        return Promise.reject(error);
      }
    }
    return prepareOfflinePlaylist(id).then(start);
  }

  async function onlinePlaylistInfo() {
    var active = document.querySelector('#playlistList [data-playlist-id].active');
    if (!active) return null;
    var id = String(active.dataset.playlistId || '');
    if (!id) return null;
    var heading = document.querySelector('#playlistDetail .playlistDetailHeading h3');
    return { id: id, name: heading ? heading.textContent.trim() : 'Playlist' };
  }
  async function startOnlineDownload() {
    var info = await onlinePlaylistInfo(),
      p = player();
    if (!info || !p) throw new Error('Selecciona una playlist.');
    var response = await p.libraryRequest('getPlaylist', { id: info.id }),
      playlist = response.playlist || {},
      tracks = asArray(playlist.entry || playlist.song);
    await downloadPlaylist(info.id, playlist.name || info.name, tracks);
  }

  function offlineSectionSignature(items) {
    return items
      .map(function (item) {
        return [item.id, item.name, item.trackIds && item.trackIds.length, item.savedAt].join(':');
      })
      .join('|');
  }
  async function syncOfflineList(force) {
    if (uiBusy) return;
    uiBusy = true;
    try {
      var node = document.getElementById('playlistList');
      if (!node) return;
      var items = (await storeAll(PLAYLIST_STORE)).sort(function (a, b) {
          return String(a.name).localeCompare(String(b.name), 'es', { sensitivity: 'base' });
        }),
        signature = offlineSectionSignature(items),
        existing = node.querySelector('.offlinePlaylistSection');
      if (existing && !force && existing.dataset.signature === signature) return;
      if (existing) existing.remove();
      if (!items.length) return;
      var section = document.createElement('div');
      section.className = 'offlinePlaylistSection';
      section.dataset.signature = signature;
      section.innerHTML =
        '<div class="offlinePlaylistLabel">SIN INTERNET · EN ESTE DISPOSITIVO</div>' +
        items
          .map(function (item) {
            return (
              '<button type="button" class="playlistPick offlinePlaylistPick" data-offline-playlist-id="' +
              esc(item.id) +
              '">' +
              esc(item.name) +
              ' <small>(' +
              Number((item.trackIds && item.trackIds.length) || 0) +
              ')</small><span>✓</span></button>'
            );
          })
          .join('');
      node.appendChild(section);
    } catch (_) {
    } finally {
      uiBusy = false;
    }
  }
  async function injectOnlineActions(force) {
    var heading = document.querySelector('#playlistDetail .playlistDetailHeading');
    if (!heading || heading.closest('.offlinePlaylistDetail')) return;
    var info = await onlinePlaylistInfo();
    if (!info) return;
    var actions = heading.querySelector('.playlistHeadingActions');
    if (!actions) return;
    var old = actions.querySelector('.offlinePlaylistActions');
    if (old && !force && old.dataset.playlistId === info.id) return;
    if (old) old.remove();
    var saved = await storeGet(PLAYLIST_STORE, info.id),
      wrap = document.createElement('span');
    wrap.className = 'offlinePlaylistActions';
    wrap.dataset.playlistId = info.id;
    if (saved)
      wrap.innerHTML =
        '<button type="button" data-offline-open="' +
        esc(info.id) +
        '">✓ Abrir descarga</button><button type="button" data-offline-download>↻ Actualizar descarga</button><button type="button" class="dangerAction" data-offline-remove="' +
        esc(info.id) +
        '">Eliminar descarga</button>';
    else
      wrap.innerHTML =
        '<button type="button" data-offline-download>⬇ Descargar para usar sin internet</button>';
    actions.appendChild(wrap);
  }
  async function renderOfflineDetail(id) {
    var prepared = await prepareOfflinePlaylist(id),
      list = prepared.list,
      detail = document.getElementById('playlistDetail');
    if (!list || !detail) return;
    var rows = list.tracks
      .map(function (track, index) {
        return (
          '<div class="playlistTrack"><span class="playlistPosition">' +
          (index + 1) +
          '</span><div class="trackText"><strong>' +
          esc(track.title) +
          '</strong><small>' +
          esc([track.artist, track.album].filter(Boolean).join(' · ')) +
          '</small></div><span class="playlistDuration">' +
          (track.duration
            ? Math.floor(track.duration / 60) + ':' + String(Math.floor(track.duration % 60)).padStart(2, '0')
            : '') +
          '</span><div class="playlistTrackActions"><button type="button" data-offline-play="' +
          esc(list.id) +
          '" data-offline-index="' +
          index +
          '" aria-label="Reproducir ' +
          esc(track.title) +
          '">▶</button></div></div>'
        );
      })
      .join('');
    detail.innerHTML =
      '<div class="offlinePlaylistDetail"><div class="playlistDetailHeading"><div><h3>' +
      esc(list.name) +
      '</h3><small>' +
      list.tracks.length +
      ' tema(s) · ' +
      formatBytes(list.totalBytes) +
      ' · disponible en este dispositivo</small></div><div class="playlistHeadingActions"><button type="button" class="primary" data-offline-play="' +
      esc(list.id) +
      '">▶ Reproducir sin internet</button><button type="button" class="dangerAction" data-offline-remove="' +
      esc(list.id) +
      '">Eliminar descarga</button></div></div><div class="playlistTracks">' +
      rows +
      '</div></div>';
  }

  document.addEventListener(
    'click',
    function (event) {
      var pick = event.target.closest('[data-offline-playlist-id]');
      if (pick) {
        event.preventDefault();
        event.stopImmediatePropagation();
        renderOfflineDetail(pick.dataset.offlinePlaylistId).catch(function (error) {
          notify(error.message, true);
        });
        return;
      }
      var open = event.target.closest('[data-offline-open]');
      if (open) {
        event.preventDefault();
        event.stopImmediatePropagation();
        open.disabled = true;
        renderOfflineDetail(open.dataset.offlineOpen)
          .catch(function (error) {
            notify(error.message, true);
          })
          .finally(function () {
            open.disabled = false;
          });
        return;
      }
      var download = event.target.closest('[data-offline-download]');
      if (download) {
        event.preventDefault();
        download.disabled = true;
        startOnlineDownload()
          .catch(function (error) {
            notify(error.message, true);
          })
          .finally(function () {
            download.disabled = false;
          });
        return;
      }
      var play = event.target.closest('[data-offline-play]');
      if (play) {
        event.preventDefault();
        event.stopImmediatePropagation();
        playOfflinePlaylist(play.dataset.offlinePlay, Number(play.dataset.offlineIndex) || 0).catch(
          function (error) {
            notify(error.message, true);
          },
        );
        return;
      }
      var remove = event.target.closest('[data-offline-remove]');
      if (remove) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (
          !window.confirm(
            '¿Eliminar del dispositivo esta playlist descargada? La playlist de Navidrome no se modificará.',
          )
        )
          return;
        removePlaylist(remove.dataset.offlineRemove)
          .then(function () {
            var detail = document.getElementById('playlistDetail');
            if (detail && detail.querySelector('.offlinePlaylistDetail'))
              detail.innerHTML =
                '<p class="muted">La descarga fue eliminada. La playlist original continúa en Navidrome.</p>';
            injectOnlineActions(true);
          })
          .catch(function (error) {
            notify(error.message, true);
          });
      }
    },
    true,
  );

  var refreshTimer = 0;
  function scheduleUiRefresh() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(function () {
      syncOfflineList(false);
      injectOnlineActions(false);
    }, 120);
  }
  document.addEventListener('DOMContentLoaded', function () {
    scheduleUiRefresh();
    var root = document.getElementById('libraryBrowser') || document.body;
    new MutationObserver(scheduleUiRefresh).observe(root, { childList: true, subtree: true });
  });
  window.addEventListener('online', scheduleUiRefresh);
  window.addEventListener('offline', scheduleUiRefresh);
  window.addEventListener('pagehide', clearObjectUrls);

  if ('serviceWorker' in navigator && location.protocol === 'https:')
    window.addEventListener('load', function () {
      navigator.serviceWorker
        .register('./offline-sw.js?v=20261121-dj-daily-v7', { scope: './' })
        .catch(function () {});
    });
  window.personalMusicOffline = {
    listPlaylists: function () {
      return storeAll(PLAYLIST_STORE);
    },
    getPlaylist: function (id) {
      return storeGet(PLAYLIST_STORE, id);
    },
    downloadPlaylist: downloadPlaylist,
    playPlaylist: playOfflinePlaylist,
    removePlaylist: removePlaylist,
    refresh: scheduleUiRefresh,
  };
})();
