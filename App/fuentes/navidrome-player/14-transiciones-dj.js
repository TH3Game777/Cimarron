  // Transiciones entre canciones (añadido 2026-11-24). Módulo aparte: no cambia ninguna función existente,
  // solo se apoya en la precarga y el relevo de audio que ya usan las salas (prefetchMultiroomTrack /
  // promoteRoomAudio). Tres modos, elegidos en Configuración → "Paso entre canciones":
  //   normal   → exactamente como antes (la siguiente canción se pide al terminar la actual);
  //   precarga → la siguiente canción se descarga ~40 s antes del final y entra sin pausa;
  //   mezcla   → además, los últimos N segundos suenan las dos a la vez (crossfade tipo DJ):
  //              curva de potencia constante (seno/coseno) suavizada en S, para que el volumen percibido
  //              no baje en la mitad; si el final de la canción es silencio, la siguiente entra antes.
  // Solo actúa reproduciendo en este equipo: fuera de salas, sin radio, sin video abierto y no en iPhone/iPad
  // (iOS no deja cambiar el volumen de un audio ni tener dos sonando). El FLAC no se toca ni se convierte.
  var DJ_TRANSITION_KEY = 'cimarronTransicionesV1',
    // Algunos navegadores (televisores, Fire TV) solo dejan sonar solo al audio que el usuario tocó: si un audio
    // precargado no arranca, se vuelve al original y este equipo queda en modo "normal" (2026-11-25).
    DJ_TRANSITION_BLOCK_KEY = 'cimarronTransicionesBloqueoV1',
    DJ_TRANSITION_STEP_MS = 40,
    djTransitionSettings = readDjTransitionSettings(),
    djTransitionFade = null,
    djTransitionFastTimer = 0,
    djTransitionQuietSince = 0,
    djTransitionLevelData = null;
  function readDjTransitionSettings() {
    var settings = { mode: 'mezcla', seconds: 10 };
    try {
      var saved = JSON.parse(localStorage.getItem(DJ_TRANSITION_KEY) || 'null');
      if (saved && /^(normal|precarga|mezcla)$/.test(String(saved.mode))) settings.mode = String(saved.mode);
      if (saved && Number(saved.seconds) >= 2 && Number(saved.seconds) <= 15)
        settings.seconds = Math.round(Number(saved.seconds));
    } catch (_) {}
    return settings;
  }
  function saveDjTransitionSettings() {
    try {
      localStorage.setItem(DJ_TRANSITION_KEY, JSON.stringify(djTransitionSettings));
    } catch (_) {}
  }
  function djTransitionBlocked() {
    try {
      return localStorage.getItem(DJ_TRANSITION_BLOCK_KEY) === '1';
    } catch (_) {
      return false;
    }
  }
  function blockDjTransitions() {
    try {
      localStorage.setItem(DJ_TRANSITION_BLOCK_KEY, '1');
    } catch (_) {}
  }
  function djTransitionAllowed() {
    return !!(
      djTransitionSettings.mode !== 'normal' &&
      !djTransitionBlocked() &&
      !singleFlacBlocksTransitions() &&
      auth &&
      currentTrack &&
      currentTrack.id &&
      !radioPlayback &&
      !remoteDisplayMode &&
      !playbackStopped &&
      !isIOSDevice() &&
      !visualizerInMultiroom() &&
      el.ndAudio &&
      el.ndAudio !== roomGestureAudio &&
      !(el.npVideoDialog && el.npVideoDialog.open)
    );
  }
  // Usada por playTrack: si la canción que va a sonar ya está precargada, se usa ese audio en vez de
  // pedirla de nuevo a Navidrome. Con el modo "normal" siempre responde false (comportamiento anterior).
  function djTransitionCanPromote(track) {
    return !!(
      track &&
      djTransitionSettings.mode !== 'normal' &&
      !djTransitionBlocked() &&
      !singleFlacBlocksTransitions() &&
      !isIOSDevice() &&
      !visualizerInMultiroom() &&
      multiroomPrefetchAudio &&
      multiroomPrefetchTrackId === String(track.id || '')
    );
  }
  function djTrackDuration(audio) {
    var duration = Number(audio.duration);
    if (!Number.isFinite(duration) || duration <= 0) duration = trackDurationSeconds(currentTrack);
    return duration > 0 ? duration : 0;
  }
  function djFadeSeconds(duration) {
    if (djTransitionSettings.mode !== 'mezcla' || duration < 30) return 0;
    return Math.min(djTransitionSettings.seconds, duration / 4);
  }
  // Nivel de la canción que suena, leído del analizador del visualizador (si este equipo lo tiene activo).
  function djOutgoingLevel(audio) {
    if (!vizAnalyser || !vizAudioContext || vizAudioContext.state !== 'running' || !vizSources.get(audio)) return -1;
    try {
      if (!djTransitionLevelData || djTransitionLevelData.length !== vizAnalyser.fftSize)
        djTransitionLevelData = new Uint8Array(vizAnalyser.fftSize);
      vizAnalyser.getByteTimeDomainData(djTransitionLevelData);
      var sum = 0;
      for (var i = 0; i < djTransitionLevelData.length; i++) {
        var sample = (djTransitionLevelData[i] - 128) / 128;
        sum += sample * sample;
      }
      return Math.sqrt(sum / djTransitionLevelData.length);
    } catch (_) {
      return -1;
    }
  }
  function djOutroIsSilent(audio, remaining, fade) {
    if (remaining > fade + 15 || remaining < 1.5) {
      djTransitionQuietSince = 0;
      return false;
    }
    var level = djOutgoingLevel(audio);
    if (level < 0 || level > 0.006) {
      djTransitionQuietSince = 0;
      return false;
    }
    if (!djTransitionQuietSince) djTransitionQuietSince = Date.now();
    return Date.now() - djTransitionQuietSince >= 1500;
  }
  function djCurve(progress) {
    var x = Math.max(0, Math.min(1, progress));
    x = x * x * (3 - 2 * x);
    return { out: Math.cos((x * Math.PI) / 2), in: Math.sin((x * Math.PI) / 2) };
  }
  function djSetVolume(audio, value) {
    try {
      audio.volume = Math.max(0, Math.min(1, value));
    } catch (_) {}
  }
  function startDjFade(track, seconds, silentOutro) {
    var incoming = multiroomPrefetchAudio,
      outgoing = el.ndAudio;
    if (
      !incoming ||
      incoming === outgoing ||
      multiroomPrefetchTrackId !== String(track.id) ||
      incoming.getAttribute('src') !== roomStreamUrl(track) ||
      !roomAudioReady(incoming, 1.2)
    )
      return false;
    var base = Number(outgoing.volume);
    if (!Number.isFinite(base) || base <= 0) base = 1;
    try {
      incoming.currentTime = 0;
    } catch (_) {}
    djSetVolume(incoming, 0);
    incoming.muted = outgoing.muted;
    var fade = {
      incoming: incoming,
      outgoing: outgoing,
      outgoingSrc: outgoing.getAttribute('src'),
      trackId: String(track.id),
      base: base,
      startedAt: Date.now(),
      seconds: seconds,
      startRemaining: Math.max(0.5, djTrackDuration(outgoing) - (Number(outgoing.currentTime) || 0)),
      silentOutro: !!silentOutro,
      finishingFrom: 0,
    };
    djTransitionFade = fade;
    outgoing.addEventListener(
      'ended',
      function () {
        // Ya terminó (no se oye): deja su volumen normal para que el relevo lo copie al audio nuevo.
        if (djTransitionFade === fade) djSetVolume(outgoing, fade.base);
      },
      { capture: true, once: true },
    );
    var request;
    try {
      request = incoming.play();
    } catch (_) {
      cancelDjFade();
      return false;
    }
    if (request && request.catch)
      request.catch(function (error) {
        if (error && error.name === 'NotAllowedError') blockDjTransitions();
        if (djTransitionFade === fade && el.ndAudio !== incoming) cancelDjFade();
      });
    if (!djTransitionFastTimer) djTransitionFastTimer = setInterval(stepDjFade, DJ_TRANSITION_STEP_MS);
    return true;
  }
  // Deshace una mezcla interrumpida (pausa, salto atrás, otra canción): la siguiente queda precargada en 0.
  function cancelDjFade() {
    var fade = djTransitionFade;
    djTransitionFade = null;
    if (djTransitionFastTimer) {
      clearInterval(djTransitionFastTimer);
      djTransitionFastTimer = 0;
    }
    if (!fade) return;
    if (el.ndAudio !== fade.incoming) {
      try {
        fade.incoming.pause();
        fade.incoming.currentTime = 0;
      } catch (_) {}
      fade.incoming.muted = true;
      djSetVolume(fade.incoming, fade.base);
    }
    if (el.ndAudio === fade.outgoing) djSetVolume(fade.outgoing, fade.base);
  }
  function stepDjFade() {
    var fade = djTransitionFade;
    if (!fade) return cancelDjFade();
    if (el.ndAudio === fade.incoming) {
      // El reproductor ya pasó a la canción nueva (fin natural o botón Siguiente): termina de subirla.
      if (!fade.finishingFrom) fade.finishingFrom = Date.now();
      var level = Number(fade.incoming.volume) || 0,
        rest = Math.max(0, 1 - (Date.now() - fade.finishingFrom) / 400);
      djSetVolume(fade.incoming, fade.base - (fade.base - level) * rest);
      if (rest > 0 && level < fade.base) return;
      djSetVolume(fade.incoming, fade.base);
      djSetVolume(fade.outgoing, fade.base);
      djTransitionFade = null;
      clearInterval(djTransitionFastTimer);
      djTransitionFastTimer = 0;
      return;
    }
    var outgoing = fade.outgoing;
    if (
      el.ndAudio !== outgoing ||
      outgoing.getAttribute('src') !== fade.outgoingSrc ||
      (outgoing.paused && !outgoing.ended) ||
      fade.incoming.paused ||
      !djTransitionAllowed()
    )
      return cancelDjFade();
    if (outgoing.ended) return;
    var remaining = djTrackDuration(outgoing) - (Number(outgoing.currentTime) || 0);
    if (remaining > fade.startRemaining + 1.5) return cancelDjFade();
    // El avance sigue el tiempo de la canción (no el reloj), así una pausa de red no descuadra la mezcla.
    var byMedia = 1 - remaining / fade.startRemaining,
      byClock = (Date.now() - fade.startedAt) / (fade.seconds * 1000),
      progress = fade.silentOutro ? Math.max(byMedia, byClock) : byMedia,
      curve = djCurve(progress);
    djSetVolume(outgoing, fade.base * curve.out);
    djSetVolume(fade.incoming, fade.base * curve.in);
    if (fade.silentOutro && progress >= 1 && !fade.skipping) {
      // Lo que queda es silencio: salta al final para que la pantalla y la letra pasen ya a la nueva.
      fade.skipping = true;
      var end = djTrackDuration(outgoing);
      if (djCanSeekTo(outgoing, end)) {
        try {
          outgoing.currentTime = end;
        } catch (_) {}
      } else djEndOutgoing(outgoing);
    }
  }
  // Arreglo 2026-11-26 (TVSnes): los televisores reciben la canción convertida a MP3 en vivo, y ese audio no
  // deja saltar. Si se le pide ir al final, el navegador vuelve a pedirla y suena otra vez desde 00:00. Por eso
  // solo se salta cuando el audio lo permite; si no, la canción que sale (ya en silencio) se pausa y el
  // reproductor pasa a la siguiente como si hubiera terminado. La mezcla suena igual en todos los equipos.
  function djCanSeekTo(audio, time) {
    try {
      var ranges = audio.seekable;
      for (var i = 0; ranges && i < ranges.length; i++)
        if (ranges.start(i) <= 0.5 && ranges.end(i) >= time - 0.5) return true;
    } catch (_) {}
    return false;
  }
  function djEndOutgoing(outgoing) {
    var fade = djTransitionFade;
    try {
      outgoing.pause();
    } catch (_) {}
    if (djTransitionFade === fade && el.ndAudio === outgoing) outgoing.dispatchEvent(new Event('ended'));
  }
  function djTransitionTick() {
    if (djTransitionFade) return;
    var audio = el.ndAudio;
    if (!djTransitionAllowed() || !audio || audio.paused || audio.ended || audio.seeking) {
      djTransitionQuietSince = 0;
      return;
    }
    var duration = djTrackDuration(audio);
    if (!duration) return;
    var remaining = duration - (Number(audio.currentTime) || 0),
      fade = djFadeSeconds(duration);
    if (remaining > Math.max(40, fade + 30)) {
      djTransitionQuietSince = 0;
      return;
    }
    var next = nextMultiroomTrack();
    if (!next || !next.id) return;
    prefetchMultiroomTrack(next);
    if (!fade || String(next.id) === String(currentTrack.id)) return;
    var silent = djOutroIsSilent(audio, remaining, fade);
    if (remaining <= fade + 0.05 || silent) {
      if (remaining < 1) return;
      var seconds = silent ? Math.min(fade, 3) : Math.min(fade, remaining - 0.1);
      startDjFade(next, seconds, silent);
    }
  }
  function installDjTransitionSettings() {
    var panel = document.querySelector('#settingsMenu .settingsPanel');
    if (!panel || document.getElementById('djTransitionMode')) return;
    var box = document.createElement('div');
    box.className = 'djTransitionSettings';
    box.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px';
    box.innerHTML =
      '<label for="djTransitionMode">Paso entre canciones</label>' +
      '<select id="djTransitionMode" title="Cómo pasa el reproductor de una canción a la siguiente">' +
      '<option value="normal">Normal (como antes)</option>' +
      '<option value="precarga">Sin pausa (precarga)</option>' +
      '<option value="mezcla">Mezcla tipo DJ</option>' +
      '</select>' +
      '<select id="djTransitionSeconds" aria-label="Segundos de mezcla" title="Segundos que suenan las dos canciones a la vez">' +
      [4, 6, 8, 10, 12, 15]
        .map(function (s) {
          return '<option value="' + s + '">' + s + ' s</option>';
        })
        .join('') +
      '</select>';
    panel.appendChild(box);
    var mode = box.querySelector('#djTransitionMode'),
      seconds = box.querySelector('#djTransitionSeconds');
    function show() {
      mode.value = djTransitionSettings.mode;
      seconds.value = String(djTransitionSettings.seconds);
      if (seconds.value !== String(djTransitionSettings.seconds)) seconds.value = '10';
      seconds.hidden = djTransitionSettings.mode !== 'mezcla';
    }
    mode.onchange = function () {
      djTransitionSettings.mode = mode.value;
      saveDjTransitionSettings();
      if (djTransitionSettings.mode !== 'mezcla') cancelDjFade();
      show();
    };
    seconds.onchange = function () {
      djTransitionSettings.seconds = Number(seconds.value) || 10;
      saveDjTransitionSettings();
      show();
    };
    show();
  }
  // Vigila que el audio precargado de verdad arranque. Si el navegador no lo deja sonar, vuelve al audio
  // original (el que el usuario activó), pide la canción ahí y no vuelve a precargar en este equipo.
  var djTransitionReverting = false;
  function watchPromotedStart(audio, original) {
    var track = currentTrack;
    if (!audio || !original || audio === original || !track) return;
    setTimeout(function () {
      if (el.ndAudio !== audio || currentTrack !== track || playbackStopped || radioPlayback) return;
      if (!audio.paused || (Number(audio.currentTime) || 0) > 0.5) return;
      var request;
      try {
        request = Promise.resolve(audio.play());
      } catch (error) {
        request = Promise.reject(error);
      }
      request.catch(function () {
        if (el.ndAudio !== audio || currentTrack !== track || playbackStopped) return;
        blockDjTransitions();
        cancelDjFade();
        djTransitionReverting = true;
        try {
          swapRoomAudio(original);
        } finally {
          djTransitionReverting = false;
        }
        el.ndAudio.muted = false;
        djSetVolume(el.ndAudio, 1);
        el.ndAudio.src = roomStreamUrl(track);
        el.ndAudio.load();
        var retry = el.ndAudio.play();
        if (retry && retry.catch)
          retry.catch(function () {
            setTrackAudioMessage('Toca ▶ para iniciar el audio.');
          });
      });
    }, 1500);
  }
  function installDjTransitions() {
    installDjTransitionSettings();
    setInterval(djTransitionTick, 250);
    window.addEventListener('storage', function (event) {
      if (event.key === DJ_TRANSITION_KEY) djTransitionSettings = readDjTransitionSettings();
    });
    window.addEventListener('personal-music-audio-changed', function () {
      if (djTransitionFade && el.ndAudio === djTransitionFade.incoming) {
        refreshVisualizerMode();
        stepDjFade();
      }
      if (!djTransitionReverting && !visualizerInMultiroom()) watchPromotedStart(el.ndAudio, multiroomPrefetchAudio);
    });
  }
  installDjTransitions();
