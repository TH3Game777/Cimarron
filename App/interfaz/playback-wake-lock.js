(function () {
  'use strict';

  var audio = null;
  var sentinel = null;
  var wanted = false;
  var externalHolds = new Set();
  var requestPending = false;
  var retryTimer = 0;

  function isWanted() {
    return wanted || externalHolds.size > 0;
  }

  function publish(state, detail) {
    window.personalMusicWakeLockStatus = {
      state: state,
      detail: String(detail || ''),
      supported: 'wakeLock' in navigator,
      secure: window.isSecureContext,
    };
    document.documentElement.dataset.playbackWakeLock = state;
  }
  function clearRetry() {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = 0;
    }
  }
  function retry() {
    clearRetry();
    if (isWanted() && document.visibilityState === 'visible') retryTimer = setTimeout(requestWakeLock, 1200);
  }
  async function requestWakeLock() {
    clearRetry();
    if (!isWanted() || document.visibilityState !== 'visible') return false;
    if (sentinel) return true;
    if (requestPending) return false;
    if (!window.isSecureContext || !('wakeLock' in navigator)) {
      publish(
        'unsupported',
        window.isSecureContext
          ? 'El navegador no ofrece Screen Wake Lock.'
          : 'La página no usa un contexto HTTPS seguro.',
      );
      return false;
    }
    requestPending = true;
    try {
      sentinel = await navigator.wakeLock.request('screen');
      if (!isWanted() || document.visibilityState !== 'visible') {
        var unused = sentinel;
        sentinel = null;
        try {
          await unused.release();
        } catch (_) {}
        publish('idle', '');
        return false;
      }
      publish(
        'active',
        externalHolds.size
          ? 'La pantalla permanecerá activa durante la operación.'
          : 'La pantalla permanecerá activa mientras se reproduce audio.',
      );
      sentinel.addEventListener(
        'release',
        function () {
          sentinel = null;
          if (isWanted()) {
            publish('released', 'El sistema liberó el bloqueo; se intentará recuperar.');
            retry();
          } else publish('idle', '');
        },
        { once: true },
      );
      return true;
    } catch (error) {
      sentinel = null;
      publish('error', (error && error.message) || 'No se pudo mantener la pantalla activa.');
      retry();
      return false;
    } finally {
      requestPending = false;
    }
  }
  function releaseWakeLock() {
    clearRetry();
    var current = sentinel;
    sentinel = null;
    if (current) {
      try {
        current.release();
      } catch (_) {}
    }
    publish('idle', '');
  }
  function syncWithPlayback() {
    wanted = !!(audio && !audio.paused && !audio.ended && audio.currentSrc);
    if (isWanted()) requestWakeLock();
    else releaseWakeLock();
  }
  function hold(reason) {
    externalHolds.add(String(reason || 'external'));
    return requestWakeLock();
  }
  function release(reason) {
    externalHolds.delete(String(reason || 'external'));
    if (isWanted()) requestWakeLock();
    else releaseWakeLock();
  }
  var playbackEvents = ['play', 'playing', 'canplay', 'pause', 'ended', 'emptied', 'abort'];
  function watchAudio(next) {
    if (next === audio) return;
    if (audio)
      playbackEvents.forEach(function (type) {
        audio.removeEventListener(type, syncWithPlayback);
      });
    audio = next;
    if (audio)
      playbackEvents.forEach(function (type) {
        audio.addEventListener(type, syncWithPlayback);
      });
    syncWithPlayback();
  }
  function connect() {
    var initial = document.getElementById('ndAudio');
    if (!initial) {
      setTimeout(connect, 250);
      return;
    }
    window.addEventListener('personal-music-audio-changed', function (event) {
      watchAudio(event.detail);
    });
    watchAudio(initial);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && isWanted()) requestWakeLock();
    });
    window.addEventListener('pagehide', releaseWakeLock);
  }

  window.personalMusicWakeLock = {
    hold: hold,
    release: release,
    isActive: function () {
      return !!sentinel;
    },
    isSupported: function () {
      return window.isSecureContext && 'wakeLock' in navigator;
    },
  };

  if (document.readyState === 'loading')
    document.addEventListener('DOMContentLoaded', connect, { once: true });
  else connect();
})();
