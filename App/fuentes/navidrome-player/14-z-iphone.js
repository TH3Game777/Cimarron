  // iPhone/iPad (añadido 2026-12-02, hilo "Mejorar Cimarrón en el iPhone"). Módulo aparte: no cambia ninguna
  // función existente y solo actúa en iOS, reproduciendo en este equipo (fuera de salas, sin radio ni video).
  // 1) Precarga: unos 90 s antes del final (o en cuanto la canción actual ya está toda descargada) baja entera
  //    la siguiente canción en su archivo ORIGINAL (FLAC, sin convertir) a la memoria del celular; cuando le
  //    toca, suena desde ahí sin esperar a la red. Sigue habiendo un solo audio (lo único que iOS deja sonar
  //    con la pantalla bloqueada). Si la precarga no terminó o falla, todo sigue como antes (se pide a Navidrome).
  // 2) Vigía: con datos móviles una canción puede quedarse quieta. Si a mitad de canción el audio no avanza en
  //    12 s, se vuelve a pedir el FLAC original en el mismo punto (hasta 3 veces). Si una canción no arranca en
  //    30 s, se anota como fallo de FLAC (Estadísticas) y se prueba en MP3, como ya se hacía ante un error; y si
  //    tampoco arranca, el DJ pasa a la siguiente en vez de quedarse mudo.
  var IOS_PREFETCH_AHEAD_S = 90,
    IOS_RESUME_AFTER_MS = 12000,
    IOS_START_LIMIT_MS = 30000,
    iosOriginalStreamUrl = roomStreamUrl,
    iosBlobs = {}, // id → { src, url }: canciones ya bajadas (la actual y la siguiente)
    iosPrefetch = null, // descarga en curso o terminada de la siguiente canción
    iosPrefetchRetryAt = 0,
    iosPrefetchOff = false,
    iosUsedReported = '',
    iosWatch = { key: '', time: 0, since: 0, resumes: 0, mp3Tried: false, trackId: '' };

  function iosLocalPlayback() {
    return !!(
      isIOSDevice() &&
      auth &&
      currentTrack &&
      currentTrack.id &&
      !radioPlayback &&
      !remoteDisplayMode &&
      !visualizerInMultiroom() &&
      el.ndAudio &&
      !(el.npVideoDialog && el.npVideoDialog.open)
    );
  }
  // Mientras una canción está bajada, su dirección es la de la memoria del celular. Para las demás (y en
  // MP3, salas u otros equipos) la función original responde igual que siempre.
  roomStreamUrl = function (track, compatible) {
    var url = iosOriginalStreamUrl(track, compatible);
    if (compatible || !track || !track.id || track.offlineUrl || !isIOSDevice() || visualizerInMultiroom()) return url;
    var saved = iosBlobs[String(track.id)];
    return saved && saved.src === url ? saved.url : url;
  };
  function iosIsBlobSrc(src) {
    return /^blob:/.test(String(src || ''));
  }
  function iosForget(id) {
    var saved = iosBlobs[id];
    if (!saved) return;
    delete iosBlobs[id];
    if (el.ndAudio && el.ndAudio.getAttribute('src') === saved.url) return; // aún suena: se libera después
    try {
      URL.revokeObjectURL(saved.url);
    } catch (_) {}
  }
  function iosCleanup() {
    var keep = {};
    if (currentTrack && currentTrack.id) keep[String(currentTrack.id)] = true;
    if (iosPrefetch) keep[iosPrefetch.id] = true;
    Object.keys(iosBlobs).forEach(function (id) {
      if (!keep[id]) iosForget(id);
    });
  }
  function iosAbortPrefetch() {
    if (!iosPrefetch) return;
    if (!iosPrefetch.done && iosPrefetch.ctrl) {
      try {
        iosPrefetch.ctrl.abort();
      } catch (_) {}
    }
    iosPrefetch = null;
  }
  function iosStartPrefetch(next, src) {
    iosAbortPrefetch();
    var entry = {
      id: String(next.id),
      src: src,
      ctrl: window.AbortController ? new AbortController() : null,
      startedAt: Date.now(),
      done: false,
    };
    iosPrefetch = entry;
    // Una descarga que no termina en 3 min se deja (la red no da) y se vuelve a intentar más tarde.
    setTimeout(function () {
      if (iosPrefetch !== entry || entry.done) return;
      iosAbortPrefetch();
      iosPrefetchRetryAt = Date.now() + 15000;
      singleFlacDiag('precarga-iphone-falla', { msg: 'no terminó en 3 min' });
    }, 180000);
    fetch(src, { cache: 'no-store', credentials: 'same-origin', signal: entry.ctrl ? entry.ctrl.signal : undefined })
      .then(function (response) {
        if (!response.ok) throw Error('HTTP ' + response.status);
        return response.blob();
      })
      .then(function (blob) {
        if (iosPrefetch !== entry) return;
        if (!blob || blob.size < 20000) throw Error('archivo vacío');
        var typed = /^audio\//.test(blob.type || '')
          ? blob
          : new Blob([blob], { type: 'audio/' + String(next.suffix || 'flac').toLowerCase() });
        entry.done = true;
        iosBlobs[entry.id] = { src: src, url: URL.createObjectURL(typed) };
        singleFlacDiag('precarga-iphone', {
          proxima: String(next.title || '') + ' — ' + String(next.artist || ''),
          mb: Math.round((blob.size / 1048576) * 10) / 10,
          s: Math.round((Date.now() - entry.startedAt) / 100) / 10,
        });
      })
      .catch(function (error) {
        if (iosPrefetch !== entry) return;
        iosPrefetch = null;
        iosPrefetchRetryAt = Date.now() + 15000;
        singleFlacDiag('precarga-iphone-falla', { msg: String((error && error.message) || error || '').slice(0, 120) });
      });
  }
  function iosPrefetchTick() {
    if (iosPrefetchOff || !iosLocalPlayback() || playbackStopped) return;
    iosCleanup();
    var audio = el.ndAudio,
      src = audio.getAttribute('src') || '';
    if (iosIsBlobSrc(src) && iosUsedReported !== src && !audio.paused && (Number(audio.currentTime) || 0) > 0.5) {
      iosUsedReported = src;
      singleFlacDiag('precarga-usada', {});
    }
    if (audio.paused || audio.ended || !window.fetch || !window.URL || !URL.createObjectURL) return;
    var duration = Number(audio.duration),
      position = Number(audio.currentTime) || 0;
    if (!Number.isFinite(duration) || duration <= 0) return;
    var remaining = duration - position,
      complete = iosIsBlobSrc(src) || bufferedUntilMs(audio) / 1000 >= duration - 0.5;
    if (remaining < 3 || (remaining > IOS_PREFETCH_AHEAD_S && !complete)) return;
    var next = nextMultiroomTrack();
    if (!next || !next.id || next.offlineUrl || String(next.id) === String(currentTrack.id)) return;
    var nextSrc = iosOriginalStreamUrl(next);
    if (iosBlobs[String(next.id)] && iosBlobs[String(next.id)].src === nextSrc) return;
    if (iosPrefetch && iosPrefetch.id === String(next.id) && iosPrefetch.src === nextSrc) return;
    if (Date.now() < iosPrefetchRetryAt) return;
    iosStartPrefetch(next, nextSrc);
  }
  // Si el celular no acepta la canción desde su memoria, se pide a Navidrome como siempre (FLAC original) y
  // la precarga se apaga hasta que se vuelva a abrir la app.
  document.addEventListener(
    'error',
    function (event) {
      var audio = event.target;
      if (!audio || audio !== el.ndAudio || !isIOSDevice() || !currentTrack) return;
      var src = audio.getAttribute('src') || '';
      if (!iosIsBlobSrc(src)) return;
      event.stopImmediatePropagation();
      var id = String(currentTrack.id),
        position = Number(audio.currentTime) || 0;
      singleFlacDiag('precarga-iphone-rechazada', {
        code: Number(audio.error && audio.error.code) || 0,
        msg: String((audio.error && audio.error.message) || '').slice(0, 120),
      });
      iosPrefetchOff = true;
      iosAbortPrefetch();
      delete iosBlobs[id];
      var network = iosOriginalStreamUrl(currentTrack);
      if (position > 0) {
        audio.addEventListener(
          'loadedmetadata',
          function () {
            if (el.ndAudio !== audio || audio.getAttribute('src') !== network) return;
            try {
              audio.currentTime = position;
            } catch (_) {}
          },
          { once: true },
        );
      }
      audio.src = network;
      audio.load();
      if (!audioPauseRequested && !playbackStopped) audio.play().catch(function () {});
      setTimeout(function () {
        try {
          URL.revokeObjectURL(src);
        } catch (_) {}
      }, 1000);
    },
    true,
  );
  function iosResumeHere(audio, position) {
    var src = iosOriginalStreamUrl(currentTrack);
    singleFlacDiag('iphone-reanuda', { intento: iosWatch.resumes, en: Math.round(position * 10) / 10 });
    setTrackAudioMessage('La red se detuvo; la canción sigue donde iba…');
    audio.addEventListener(
      'loadedmetadata',
      function () {
        if (el.ndAudio !== audio || audio.getAttribute('src') !== src) return;
        try {
          audio.currentTime = position;
        } catch (_) {}
      },
      { once: true },
    );
    audio.src = src;
    audio.load();
    audio.play().catch(function () {});
  }
  function iosWatchTick() {
    if (!iosLocalPlayback() || playbackStopped || audioPauseRequested) {
      iosWatch.key = '';
      return;
    }
    var audio = el.ndAudio;
    // Una pausa (del usuario, de una llamada o de otra app) no se toca.
    if (audio.paused || audio.ended || audio.seeking) {
      iosWatch.key = '';
      return;
    }
    var now = Date.now(),
      time = Number(audio.currentTime) || 0,
      id = String(currentTrack.id),
      key = id + '|' + (audio.getAttribute('src') || '');
    if (iosWatch.trackId !== id) iosWatch = { key: '', time: 0, since: 0, resumes: 0, mp3Tried: false, trackId: id };
    if (iosWatch.key !== key || Math.abs(time - iosWatch.time) > 0.25) {
      iosWatch.key = key;
      iosWatch.time = time;
      iosWatch.since = now;
      return;
    }
    var still = now - iosWatch.since;
    if (time < 1) {
      if (still < IOS_START_LIMIT_MS) return;
      iosWatch.since = now;
      var source = audio.getAttribute('src') || '';
      if (!iosWatch.mp3Tried && !iosIsBlobSrc(source) && source === iosOriginalStreamUrl(currentTrack)) {
        iosWatch.mp3Tried = true;
        singleFlacDiag('iphone-no-arranca', { formato: 'flac' });
        if (retryIosStream(audio, { name: 'NotSupportedError', message: 'no empezó a sonar en 30 s (red lenta)' }, source)) {
          audio.play().catch(function () {});
          return;
        }
      }
      if (djContinuousMode) {
        singleFlacDiag('iphone-salta', {});
        setTrackAudioMessage('Esta canción no llegó por la red; el DJ pasa a la siguiente.');
        playNextLightDj(false);
      }
      return;
    }
    if (still >= IOS_RESUME_AFTER_MS && iosWatch.resumes < 3) {
      iosWatch.resumes++;
      iosWatch.since = now;
      iosResumeHere(audio, time);
      return;
    }
    if (still >= IOS_START_LIMIT_MS && djContinuousMode) {
      iosWatch.since = now;
      singleFlacDiag('iphone-salta', { en: Math.round(time) });
      setTrackAudioMessage('Esta canción se quedó sin red; el DJ pasa a la siguiente.');
      playNextLightDj(false);
    }
  }
  if (isIOSDevice()) {
    setInterval(iosPrefetchTick, 1000);
    setInterval(iosWatchTick, 2000);
  }
  // Fase 2 (2026-12-02): "qué suena en otros equipos" (getNowPlaying, cada 1,8 s) no se consulta en el
  // iPhone con la app oculta, la pantalla bloqueada o el candado de la app puesto: nadie lo ve.
  var iosRefreshNowPlaying = refreshNowPlaying;
  refreshNowPlaying = function () {
    if (
      isIOSDevice() &&
      !remoteDisplayMode &&
      (document.hidden || document.documentElement.classList.contains('app-screen-locked'))
    )
      return;
    return iosRefreshNowPlaying.apply(this, arguments);
  };
