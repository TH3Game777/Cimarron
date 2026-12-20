(function () {
  'use strict';

  var BUTTON_ID = 'mtvPlayVisible';

  function player() {
    return window.personalMusicPlayer;
  }

  function notify(message) {
    var bridge = window.__musicCatalogBridge;
    if (bridge && typeof bridge.notify === 'function') bridge.notify(message);
  }

  function mtvIsActive() {
    return !!document.querySelector('[data-browse-view="mtv"].active');
  }

  function visibleMtvKeys() {
    var seen = new Set();
    var rows =
      window.__songs && typeof window.__songs.getFinalRows === 'function' ? window.__songs.getFinalRows() : [];
    return rows
      .map(function (song) {
        return String((song && song.key) || '');
      })
      .filter(function (key) {
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }

  async function playVisibleMtv(button) {
    var musicPlayer = player();
    var keys = visibleMtvKeys();

    if (!keys.length) {
      notify('Este filtro de MTV no tiene canciones para reproducir.');
      return;
    }
    if (!musicPlayer || !musicPlayer.isConnected || !musicPlayer.isConnected()) {
      if (musicPlayer && typeof musicPlayer.open === 'function') musicPlayer.open();
      notify('Conecta Navidrome para reproducir el filtro de MTV.');
      return;
    }

    var originalText = button.textContent;
    button.disabled = true;
    button.textContent = '…';
    button.setAttribute('aria-busy', 'true');

    try {
      var tracks;
      if (
        typeof musicPlayer.resolveCatalogTrack === 'function' &&
        typeof musicPlayer.playTracks === 'function'
      ) {
        tracks = await Promise.all(
          keys.map(function (key) {
            return Promise.resolve(musicPlayer.resolveCatalogTrack(key)).catch(function () {
              return null;
            });
          }),
        );
        tracks = tracks.filter(Boolean);
        if (!tracks.length) throw new Error('No se encontraron audios reproducibles en Navidrome.');
        if (!musicPlayer.playTracks(tracks, 0, { shuffle: false })) {
          throw new Error('No se pudo iniciar la reproducción.');
        }
      } else if (typeof musicPlayer.playCatalogKeys === 'function') {
        if (!musicPlayer.playCatalogKeys(keys, 0, { shuffle: false })) {
          throw new Error('No se pudo iniciar la reproducción.');
        }
        tracks = keys;
      } else {
        throw new Error('El reproductor todavía no está listo.');
      }

      notify(
        'Reproduciendo en orden ' +
          tracks.length +
          ' canción' +
          (tracks.length === 1 ? '' : 'es') +
          ' del filtro MTV.',
      );
    } catch (error) {
      notify(
        'No se pudo reproducir el filtro MTV: ' +
          (error && error.message ? error.message : 'error desconocido'),
      );
    } finally {
      button.disabled = false;
      button.textContent = originalText;
      button.removeAttribute('aria-busy');
    }
  }

  function init() {
    var button = document.getElementById(BUTTON_ID);
    if (!button) return;
    button.addEventListener('click', function () {
      if (mtvIsActive()) playVisibleMtv(button);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
