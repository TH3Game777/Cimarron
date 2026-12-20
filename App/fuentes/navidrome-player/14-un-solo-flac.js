  // Un solo FLAC a la vez (añadido 2026-11-27, TVSnes). El televisor Samsung sí reproduce FLAC, pero no
  // abre un segundo FLAC mientras suena otro: la precarga de la mezcla fallaba (y se reintentaba cuatro
  // veces por segundo) y la canción siguiente no abría o caía a MP3. Módulo aparte, sin tocar lo anterior:
  // 1) si la precarga de un FLAC falla dos veces mientras suena otro FLAC, el equipo queda marcado como
  //    "un solo FLAC": deja de precargar con un segundo audio y la Mezcla tipo DJ se hace de otra forma
  //    (abajo, "mezcla con un solo audio"), siempre con el FLAC original. Se ve en Configuración;
  // 2) si la canción que debe sonar no abre su FLAC, se suelta el otro audio y se reintenta el MISMO FLAC
  //    una vez (sin convertir). Solo si vuelve a fallar sigue la recuperación de antes;
  // 3) si una canción con error lleva 12 s sin sonar, pasa a la siguiente: la cola nunca queda parada.
  // No actúa en salas, radio ni iPhone/iPad.
  var SINGLE_FLAC_KEY = 'cimarronUnSoloFlacV1',
    singleFlacPrefetchFailures = {},
    singleFlacRetryKey = '',
    singleFlacStall = null;
  // Televisores Samsung (Tizen) y LG (webOS): ya se vio que al abrir un segundo FLAC se para el que suena,
  // así que empiezan como "un solo FLAC" sin esperar a que falle. "Volver a probar con dos audios" lo quita.
  var SINGLE_FLAC_TV = /Tizen|SMART-TV|SmartTV|Web0S|webOS|NetCast/i.test(navigator.userAgent || '');
  function singleFlacDevice() {
    try {
      var saved = localStorage.getItem(SINGLE_FLAC_KEY);
      // En un televisor no se desactiva (2026-11-27: con dos audios TVSnes volvió a fallar).
      if (SINGLE_FLAC_TV) return true;
      return singleFlacMarkValid(saved);
    } catch (_) {
      return SINGLE_FLAC_TV;
    }
  }
  // Usada por las transiciones: en un equipo "un solo FLAC" no se precarga (salvo que reciba MP3 por excepción).
  function singleFlacBlocksTransitions() {
    return singleFlacDevice() && !originalFormatException() && !browserRejectsFlac();
  }
  // Marca guardada (2026-12-03, TV Gym): '1:<fecha>' y dura SINGLE_FLAC_DIAS; después el equipo vuelve a
  // probar con dos audios. Una marca vieja '1' sin fecha se descarta: TV Gym (Fire TV) quedó marcado el
  // 2026-11-30 durante una caída de la red/servidor (fallaban todos los archivos, también los MP3) y desde
  // entonces usaba el camino pesado del Samsung, que en ese equipo cortaba el audio.
  var SINGLE_FLAC_DIAS = 7;
  function singleFlacMarkValid(saved) {
    var m = /^1:(\d+)$/.exec(String(saved || ''));
    if (!m) {
      if (saved === '1')
        try {
          localStorage.removeItem(SINGLE_FLAC_KEY);
        } catch (_) {}
      return false;
    }
    var age = Date.now() - Number(m[1]);
    return age >= 0 && age < SINGLE_FLAC_DIAS * 86400000;
  }
  // Antes de marcar el equipo se revisa que el archivo llegue bien desde Navidrome. Si no llega (red caída,
  // servidor apagado, HTTP de error), el fallo no es del decodificador y el equipo no se marca.
  var singleFlacConfirming = false;
  function confirmSingleFlacDevice(src) {
    if (singleFlacConfirming || singleFlacDevice()) return;
    if (navigator.onLine === false || !src || !window.fetch) return;
    singleFlacConfirming = true;
    flacFailureProbe(src, { code: 4, msg: '' })
      .then(function (found) {
        var ok = !!found && found.http >= 200 && found.http < 300 && found.cabecera === 'fLaC';
        singleFlacDiag(ok ? 'un-solo-flac-confirmado' : 'un-solo-flac-descartado', {
          http: (found && found.http) || 0,
          motivo: String((found && found.motivo) || '').slice(0, 160),
        });
        if (ok) setSingleFlacDevice(true);
      })
      .catch(function () {})
      .then(function () {
        singleFlacConfirming = false;
      });
  }
  function setSingleFlacDevice(active) {
    try {
      localStorage.setItem(SINGLE_FLAC_KEY, active ? '1:' + Date.now() : '0');
    } catch (_) {}
    singleFlacPrefetchFailures = {};
    showSingleFlacSetting();
  }
  function isOriginalStream(src) {
    src = String(src || '');
    return /\/rest\/stream/.test(src) && !/[?&]format=mp3/.test(src);
  }
  function singleFlacApplies() {
    var room = window.personalMusicMultiroom;
    return !(
      radioPlayback ||
      isIOSDevice() ||
      visualizerInMultiroom() ||
      (room && ((room.isLeader && room.isLeader()) || (room.isFollower && room.isFollower())))
    );
  }
  function releasePrefetchAudio() {
    var other = multiroomPrefetchAudio;
    if (!other || other === el.ndAudio) return;
    if (djTransitionFade) cancelDjFade();
    try {
      other.pause();
    } catch (_) {}
    multiroomPrefetchTrackId = '';
    if (other.getAttribute('src')) {
      other.removeAttribute('src');
      try {
        other.load();
      } catch (_) {}
    }
  }
  function prefetchHoldsFlac() {
    var other = multiroomPrefetchAudio;
    return !!(other && other !== el.ndAudio && !other.error && isOriginalStream(other.getAttribute('src')));
  }
  var audioPauseRequested = false,
    audioRecoveryVersion = 0;
  function cancelAudioRecovery() {
    audioRecoveryVersion++;
    if (singleFlacStall) clearTimeout(singleFlacStall.timer);
    singleFlacStall = null;
    singleFlacPrefetchWatch = null;
    singleFlacFreeze.since = 0;
  }
  function pauseTrackAudio() {
    audioPauseRequested = true;
    directAudioAttempt++;
    cancelAudioRecovery();
    el.ndAudio.pause();
  }
  function audioRecoveryIsCurrent(version, track, audio, src) {
    return version === audioRecoveryVersion && !audioPauseRequested && !playbackStopped &&
      currentTrack === track && el.ndAudio === audio && audio.getAttribute('src') === src;
  }
  function watchStalledTrack(track) {
    if (audioPauseRequested || playbackStopped) return;
    if (singleFlacStall && singleFlacStall.track === track) return;
    if (singleFlacStall) clearTimeout(singleFlacStall.timer);
    var audio = el.ndAudio,
      src = audio.getAttribute('src'),
      version = audioRecoveryVersion,
      stall = { track: track, position: Number(audio.currentTime) || 0 };
    stall.timer = setTimeout(function () {
      if (singleFlacStall !== stall) return;
      singleFlacStall = null;
      if (!audioRecoveryIsCurrent(version, track, audio, src) || !singleFlacApplies()) return;
      // Un audio con error no siempre queda en pausa: cuenta si de verdad avanzó.
      if (!audio.error && !audio.paused && (Number(audio.currentTime) || 0) - stall.position >= 1) return;
      if (!audio.error && audio.paused && audio.readyState >= 3) return; // la pausó el usuario
      singleFlacDiag('vigia-salta', {});
      setTrackAudioMessage('Esta canción no abrió en este equipo; pasa a la siguiente.');
      audio.dispatchEvent(new Event('ended'));
    }, 12000);
    singleFlacStall = stall;
  }
  function onMediaError(event) {
    var audio = event.target;
    if (!audio || audio.tagName !== 'AUDIO' || !auth || !singleFlacApplies()) return;
    if (audio === el.ndAudio && (audioPauseRequested || playbackStopped)) return;
    var code = Number(audio.error && audio.error.code),
      src = audio.getAttribute('src') || '';
    if (code !== 3 && code !== 4) {
      if (audio === el.ndAudio && code === 2 && currentTrack) watchStalledTrack(currentTrack);
      return;
    }
    if (audio !== el.ndAudio) {
      // Precarga que no abre mientras suena otro FLAC: a la segunda vez el equipo queda en "un solo FLAC".
      var main = el.ndAudio;
      if (audio !== multiroomPrefetchAudio || !isOriginalStream(src) || !main || !isOriginalStream(main.getAttribute('src')))
        return;
      if (main.paused && !(djTransitionFade && djTransitionFade.incoming === audio)) return;
      var id = String(multiroomPrefetchTrackId || src);
      singleFlacPrefetchFailures[id] = (singleFlacPrefetchFailures[id] || 0) + 1;
      if (singleFlacPrefetchFailures[id] >= 2 || singleFlacDevice()) {
        confirmSingleFlacDevice(src);
        releasePrefetchAudio();
      }
      return;
    }
    if (!currentTrack || !isOriginalStream(src) || currentTrack.offlineUrl) return;
    var track = currentTrack;
    watchStalledTrack(track);
    var key = String(track.id || '') + '|' + src;
    if (singleFlacRetryKey === key) return; // segundo fallo: sigue la recuperación de antes (MP3 de esa canción, DJ salta)
    singleFlacRetryKey = key;
    if (prefetchHoldsFlac()) confirmSingleFlacDevice(src);
    // Primer fallo: este manejador va antes que el del reproductor y lo detiene; reintenta el mismo FLAC.
    event.stopImmediatePropagation();
    var position = Number(audio.currentTime) || 0,
      version = audioRecoveryVersion;
    releasePrefetchAudio();
    // Un error de decodificación a mitad de canción suele venir de un tramo que el televisor no digiere
    // (2026-11-27, Penyair en el 0:31): se retoma el mismo FLAC 1,2 s más adelante en vez de pasar a MP3.
    if (code === 3 && position > 1) {
      position += 1.2;
      singleFlacDiag('salta-tramo', { desde: Math.round((position - 1.2) * 10) / 10 });
      setTrackAudioMessage('El FLAC falló en este punto; sigue en FLAC un poco más adelante…');
    } else setTrackAudioMessage('El FLAC no abrió a la primera; reintentando el mismo FLAC…');
    setTimeout(function () {
      if (!audioRecoveryIsCurrent(version, track, audio, src)) return;
      if (position > 1)
        audio.addEventListener(
          'loadedmetadata',
          function () {
            if (!audioRecoveryIsCurrent(version, track, audio, src)) return;
            try {
              audio.currentTime = position;
            } catch (_) {}
          },
          { once: true },
        );
      audio.addEventListener(
        'playing',
        function () {
          if (currentTrack === track && el.ndAudio === audio) setTrackAudioMessage('');
        },
        { once: true },
      );
      audio.load();
      playCurrentTrackAudio().catch(function () {});
    }, 1500);
  }
  // Si al empezar la precarga del FLAC siguiente se para (o falla) el que sonaba, el equipo no aguanta dos:
  // se suelta la precarga, queda en "un solo FLAC" y la canción sigue donde iba.
  var singleFlacPrefetchWatch = null,
    singleFlacLastTouch = 0;
  function onMediaLoadStart(event) {
    var audio = event.target,
      main = el.ndAudio;
    if (!audio || audio !== multiroomPrefetchAudio || audio === main || singleFlacDevice() || !singleFlacApplies()) return;
    if (!isOriginalStream(audio.getAttribute('src')) || !main || main.paused || !isOriginalStream(main.getAttribute('src'))) return;
    singleFlacPrefetchWatch = {
      at: Date.now(),
      main: main,
      src: main.getAttribute('src'),
      track: currentTrack,
      position: Number(main.currentTime) || 0,
      checkedAt: Date.now(),
    };
  }
  function resumeAfterStolenDecoder(watch) {
    var audio = watch.main,
      version = audioRecoveryVersion,
      position = Math.max(watch.position, Number(audio.currentTime) || 0);
    singleFlacDiag('decodificador-robado', {});
    confirmSingleFlacDevice(watch.src);
    releasePrefetchAudio();
    setTrackAudioMessage('Este equipo no abre dos FLAC a la vez; sigue la canción donde iba.');
    function reload() {
      if (!audioRecoveryIsCurrent(version, watch.track, audio, watch.src)) return;
      audio.addEventListener(
        'loadedmetadata',
        function () {
          if (!audioRecoveryIsCurrent(version, watch.track, audio, watch.src)) return;
          try {
            audio.currentTime = position;
          } catch (_) {}
        },
        { once: true },
      );
      audio.load();
      playCurrentTrackAudio().catch(function () {});
    }
    if (audio.error) return setTimeout(reload, 800);
    playCurrentTrackAudio().catch(function () {});
    setTimeout(function () {
      if (audioRecoveryIsCurrent(version, watch.track, audio, watch.src) && (Number(audio.currentTime) || 0) < position + 0.5)
        reload();
    }, 3000);
  }
  function checkStolenDecoder() {
    var watch = singleFlacPrefetchWatch;
    if (!watch) return;
    var audio = watch.main,
      now = Date.now();
    if (now - watch.at > 15000 || currentTrack !== watch.track || el.ndAudio !== audio || audio.getAttribute('src') !== watch.src) {
      singleFlacPrefetchWatch = null;
      return;
    }
    var position = Number(audio.currentTime) || 0,
      touched = now - singleFlacLastTouch < 2500;
    if (playbackStopped || touched) {
      singleFlacPrefetchWatch = null;
      return;
    }
    var stuck = audio.error || (audio.paused && !audio.ended) || (position <= watch.position + 0.05 && now - watch.checkedAt >= 2500);
    if (position > watch.position + 0.05) {
      watch.position = position;
      watch.checkedAt = now;
    }
    if (!stuck) return;
    singleFlacPrefetchWatch = null;
    resumeAfterStolenDecoder(watch);
  }
  // Audio "congelado": dice que suena y tiene datos, pero el tiempo no avanza (el televisor se atasca en un
  // tramo del FLAC y tarda ~20 s en dar error). A los 6 s se retoma el mismo FLAC 1,2 s más adelante; si se
  // repite dos veces en la misma canción, pasa a la siguiente. Nunca convierte.
  var singleFlacFreeze = { audio: null, src: '', time: -1, since: 0, track: null, fixes: 0 };
  function checkFrozenFlac() {
    var audio = el.ndAudio,
      f = singleFlacFreeze;
    if (!audio || !currentTrack || !auth || !singleFlacApplies() || playbackStopped || audioPauseRequested) return;
    var src = audio.getAttribute('src') || '';
    if (f.track !== currentTrack) {
      f.track = currentTrack;
      f.fixes = 0;
    }
    if (!isOriginalStream(src) || audio.paused || audio.ended || audio.seeking || audio.readyState < 3) {
      f.since = 0;
      return;
    }
    var time = Number(audio.currentTime) || 0;
    if (f.audio !== audio || f.src !== src || Math.abs(time - f.time) > 0.05) {
      f.audio = audio;
      f.src = src;
      f.time = time;
      f.since = Date.now();
      return;
    }
    if (!f.since || Date.now() - f.since < 6000) return;
    f.since = 0;
    f.fixes++;
    singleFlacDiag('congelado', { intento: f.fixes });
    if (f.fixes > 2) {
      setTrackAudioMessage('Esta canción se atasca en este equipo; pasa a la siguiente.');
      audio.dispatchEvent(new Event('ended'));
      return;
    }
    var track = currentTrack,
      version = audioRecoveryVersion,
      position = time + 1.2;
    setTrackAudioMessage('El audio se atascó; sigue en FLAC un poco más adelante…');
    audio.addEventListener(
      'loadedmetadata',
      function () {
        if (!audioRecoveryIsCurrent(version, track, audio, src)) return;
        try {
          audio.currentTime = position;
        } catch (_) {}
      },
      { once: true },
    );
    audio.load();
    if (currentTrack === track) playCurrentTrackAudio().catch(function () {});
  }
  // Silencio con el contador avanzando (2026-12-11, TVSnes). En la salida directa no hay Web Audio que mida
  // el nivel (el diagnóstico manda nivel -1), así que el televisor podía decir que reproducía y no sonar: los
  // registros del 11-dic muestran errores 3/4 del decodificador de FLAC y del MP3 de la sala sin que nadie
  // notara el silencio. Chromium (Tizen) expone webkitAudioDecodedByteCount: si el tiempo avanza y lo
  // decodificado no crece, el decodificador está muerto aunque el aparato diga "playing". Se actúa una vez
  // por canción: se recarga el mismo audio en el punto; a la segunda, se cambia a un <audio> nuevo; a la
  // tercera, se pasa a la siguiente. No convierte nada.
  var singleFlacSilent = { audio: null, src: '', track: null, bytes: -1, time: 0, fixes: 0, armed: false };
  function decodedAudioBytes(audio) {
    try {
      var value = audio && audio.webkitAudioDecodedByteCount;
      return typeof value === 'number' && isFinite(value) ? value : -1;
    } catch (_) {
      return -1;
    }
  }
  function replaceSilentAudio(audio, track, source, position) {
    var fresh = document.createElement('audio');
    fresh.playsInline = true;
    fresh.preload = 'auto';
    if (audio.parentNode) audio.parentNode.insertBefore(fresh, audio.nextSibling);
    else document.body.appendChild(fresh);
    djTransitionReverting = true;
    try {
      swapRoomAudio(fresh);
    } finally {
      djTransitionReverting = false;
    }
    fresh.addEventListener(
      'loadedmetadata',
      function () {
        if (el.ndAudio !== fresh || currentTrack !== track) return;
        try {
          fresh.currentTime = position;
        } catch (_) {}
      },
      { once: true },
    );
    fresh.src = source;
    fresh.load();
    if (currentTrack === track) playCurrentTrackAudio().catch(function () {});
  }
  function checkSilentDirect() {
    var audio = el.ndAudio,
      s = singleFlacSilent;
    if (!audio || !currentTrack || !auth || playbackStopped || audioPauseRequested || radioPlayback || isIOSDevice()) {
      s.since = 0;
      return;
    }
    if (audio.paused || audio.ended || audio.seeking || audio.readyState < 3 || audio.muted || Number(audio.volume) < 0.05) {
      s.since = 0;
      return;
    }
    if (singleFlacMix || djTransitionFade) {
      s.since = 0;
      return;
    }
    var src = audio.getAttribute('src') || '',
      bytes = decodedAudioBytes(audio),
      time = Number(audio.currentTime) || 0,
      track = currentTrack;
    if (bytes < 0) {
      s.since = 0;
      return;
    }
    if (s.track !== track || s.audio !== audio || s.src !== src) {
      s.track = track;
      s.audio = audio;
      s.src = src;
      s.bytes = bytes;
      s.time = time;
      s.since = 0;
      s.fixes = 0;
      s.armed = false;
      return;
    }
    if (bytes > s.bytes) {
      s.armed = true;
      s.bytes = bytes;
      s.time = time;
      return;
    }
    if (!s.armed || time - s.time < 6) return;
    s.fixes++;
    var tipo = audioKind(audio),
      position = time + 0.4;
    singleFlacDiag('silencio', { intento: s.fixes, decodificado: bytes, tipo: tipo });
    s.bytes = -1;
    s.armed = false;
    s.time = 0;
    if (s.fixes > 2) {
      setTrackAudioMessage('Este equipo no logra sonar esta canción; pasa a la siguiente.');
      audio.dispatchEvent(new Event('ended'));
      return;
    }
    setTrackAudioMessage('El televisor dejó de sonar; recuperando el audio…');
    if (s.fixes === 1) {
      audio.addEventListener(
        'loadedmetadata',
        function () {
          if (el.ndAudio !== audio || currentTrack !== track) return;
          try {
            audio.currentTime = position;
          } catch (_) {}
        },
        { once: true },
      );
      audio.load();
      playCurrentTrackAudio().catch(function () {});
    } else replaceSilentAudio(audio, track, src, position);
  }
  // En la sala, el audio de un televisor no debe ir por Web Audio (se atrasa canción tras canción). Si viene
  // conectado de antes de entrar a la sala, al cambiar de canción se pasa a un <audio> nuevo de salida directa.
  function keepSingleFlacRoomAudioDirect() {
    if (!singleFlacDevice() || isIOSDevice() || !visualizerInMultiroom()) return;
    var audio = el.ndAudio;
    try {
      if (!audio || !vizSources.get(audio) || audio === roomGestureAudio) return;
    } catch (_) {
      return;
    }
    var fresh = document.createElement('audio');
    fresh.preload = audio.preload || 'auto';
    fresh.playsInline = true;
    if (audio.parentNode) audio.parentNode.insertBefore(fresh, audio.nextSibling);
    else document.body.appendChild(fresh);
    swapRoomAudio(fresh);

    fresh.style.display = '';
    singleFlacDiag('sala-audio-directo', {});
  }
  function onMediaPlaying(event) {
    if (singleFlacStall && event.target === el.ndAudio && currentTrack === singleFlacStall.track) {
      clearTimeout(singleFlacStall.timer);
      singleFlacStall = null;
    }
  }
  function showSingleFlacSetting() {
    var box = document.getElementById('singleFlacSetting');
    if (!box) return;
    var active = singleFlacDevice();
    box.hidden = !active;
    box.querySelector('button').hidden = SINGLE_FLAC_TV;
    box.querySelector('span').textContent = active
      ? 'Este equipo no abre dos FLAC a la vez: la mezcla se hace con un solo audio (en FLAC).'
      : '';
  }
  function installSingleFlac() {
    // En los equipos "un solo FLAC" (televisores) el visualizador no conecta el audio a Web Audio: ese camino
    // se va atrasando frente a currentTime y, con un solo audio toda la sesión, la multisala perdía la
    // sincronía canción tras canción (2026-11-27). Las barras quedan en su animación simple.
    // Ajuste 2026-11-27 (Star, Penyair): fuera de las salas el audio SÍ pasaba por Web Audio, porque así el
    // televisor decodificaba el FLAC con el decodificador del navegador y no con el suyo, que falla en algunos
    // archivos. Revertido el 2026-12-11 para los televisores: en TVSnes `createMediaElementSource` devuelve
    // silencio (el analizador mide nivel 0 y el contador se congela) y el equipo quedaba mudo canción tras
    // canción. Para un televisor manda sonar: salida directa siempre; si el decodificador del TV falla en un
    // FLAC, sigue existiendo el reintento y el MP3 de esa canción.
    var singleFlacVizBlocked = false;
    function updateSingleFlacViz() {
      if (!singleFlacDevice() || isIOSDevice()) return;
      var block = SINGLE_FLAC_TV || !!visualizerInMultiroom();
      if (block === singleFlacVizBlocked) return;
      singleFlacVizBlocked = block;
      vizUnavailable = block;
      try {
        refreshVisualizerMode();
      } catch (_) {}
    }
    singleFlacVizBlocked = singleFlacDevice() && !isIOSDevice() && (SINGLE_FLAC_TV || !!visualizerInMultiroom());
    if (singleFlacVizBlocked) vizUnavailable = true;
    setInterval(updateSingleFlacViz, 1000);
    document.addEventListener('error', onMediaError, true);
    document.addEventListener('playing', onMediaPlaying, true);
    document.addEventListener('loadstart', onMediaLoadStart, true);
    ['pointerdown', 'keydown', 'touchstart'].forEach(function (name) {
      document.addEventListener(
        name,
        function () {
          singleFlacLastTouch = Date.now();
        },
        true,
      );
    });
    setInterval(checkStolenDecoder, 500);
    setInterval(checkFrozenFlac, 1000);
    setInterval(checkSilentDirect, 1000);
    var panel = document.querySelector('#settingsMenu .settingsPanel');
    if (!panel || document.getElementById('singleFlacSetting')) return;
    var box = document.createElement('div');
    box.id = 'singleFlacSetting';
    box.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px';
    box.innerHTML = '<span></span><button type="button">Volver a probar con dos audios</button>';
    box.querySelector('button').onclick = function () {
      setSingleFlacDevice(false);
    };
    panel.appendChild(box);
    showSingleFlacSetting();
  }

  // Mezcla con un solo audio (equipos "un solo FLAC"). El comienzo de la canción siguiente se descarga del
  // mismo FLAC original (solo los primeros segundos, por rangos) y lo decodifica Web Audio, que no usa el
  // decodificador del televisor. Ese comienzo suena por Web Audio mientras la canción actual baja (misma
  // curva que la mezcla normal); al terminar, el audio del reproductor abre el FLAC siguiente en silencio,
  // salta al punto que va sonando y en 0,3 s toma el relevo. Nada se convierte. Si algo falla (el navegador
  // no decodifica, la red tarda), la canción cambia como siempre y la cola sigue.
  var singleFlacMix = null,
    singleFlacMixTimer = 0,
    singleFlacMixContext = null;
  var singleFlacDirectFallback = false;
  function singleFlacMixWanted() {
    return !!(
      singleFlacBlocksTransitions() &&
      !singleFlacDirectFallback &&
      djTransitionSettings.mode === 'mezcla' &&
      !djTransitionBlocked() &&
      auth &&
      currentTrack &&
      currentTrack.id &&
      !playbackStopped &&
      !remoteDisplayMode &&
      singleFlacApplies() &&
      !(el.npVideoDialog && el.npVideoDialog.open)
    );
  }
  function singleFlacAudioContext() {
    if (vizAudioContext) return vizAudioContext;
    if (!singleFlacMixContext) {
      var AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return null;
      try {
        singleFlacMixContext = new AudioContextClass();
      } catch (_) {
        return null;
      }
    }
    return singleFlacMixContext;
  }
  function readStreamBytes(url, start, count) {
    return fetch(url, { headers: { Range: 'bytes=' + start + '-' + (start + count - 1) }, cache: 'no-store' }).then(
      function (response) {
        if (!response.ok || (start > 0 && response.status !== 206)) throw new Error('rango ' + response.status);
        var total = 0,
          range = /\/(\d+)\s*$/.exec(response.headers.get('Content-Range') || '');
        if (range) total = Number(range[1]);
        else total = Number(response.headers.get('Content-Length')) || 0;
        var reader = response.body && response.body.getReader();
        if (!reader)
          return response.arrayBuffer().then(function (data) {
            return { bytes: new Uint8Array(data).subarray(0, count), total: total };
          });
        var chunks = [],
          received = 0;
        function pump() {
          return reader.read().then(function (part) {
            if (part.done || !part.value) return;
            chunks.push(part.value);
            received += part.value.length;
            if (received >= count) {
              try {
                reader.cancel();
              } catch (_) {}
              return;
            }
            return pump();
          });
        }
        return pump().then(function () {
          var bytes = new Uint8Array(Math.min(received, count)),
            at = 0;
          for (var i = 0; i < chunks.length && at < bytes.length; i++) {
            var piece = chunks[i].subarray(0, bytes.length - at);
            bytes.set(piece, at);
            at += piece.length;
          }
          return { bytes: bytes, total: total };
        });
      },
    );
  }
  // Descarga los primeros `seconds` segundos del FLAC (sin la carátula incrustada) y los decodifica.
  function loadFlacIntro(url, seconds) {
    var ctx = singleFlacAudioContext();
    if (!ctx || !window.fetch) return Promise.reject(new Error('sin Web Audio'));
    var streamInfo = null,
      total = 0;
    function readBlocks(head, offset) {
      // head: bytes leídos desde 0. Recorre los bloques de metadatos y devuelve dónde empieza el audio.
      if (offset + 4 > head.length)
        return readStreamBytes(url, offset, 4).then(function (more) {
          var grown = new Uint8Array(offset + 4);
          grown.set(head.subarray(0, Math.min(head.length, offset)));
          grown.set(more.bytes.subarray(0, 4), offset);
          return readBlocks(grown, offset);
        });
      var header = head[offset],
        length = (head[offset + 1] << 16) | (head[offset + 2] << 8) | head[offset + 3];
      if ((header & 0x7f) === 0) {
        if (offset + 4 + 34 > head.length) throw new Error('STREAMINFO incompleto');
        streamInfo = head.slice(offset + 4, offset + 4 + 34);
      }
      var next = offset + 4 + length;
      if (header & 0x80) return next;
      if (offset > 64 * 1024 * 1024) throw new Error('metadatos FLAC demasiado largos');
      return readBlocks(head, next);
    }
    return readStreamBytes(url, 0, 16384)
      .then(function (first) {
        var head = first.bytes;
        total = first.total;
        if (head.length < 42 || head[0] !== 0x66 || head[1] !== 0x4c || head[2] !== 0x61 || head[3] !== 0x43)
          throw new Error('no es FLAC');
        return readBlocks(head, 4);
      })
      .then(function (audioStart) {
        if (!streamInfo || !total) throw new Error('FLAC sin datos');
        var rate = ((streamInfo[10] << 12) | (streamInfo[11] << 4) | (streamInfo[12] >> 4)) >>> 0,
          samples =
            (streamInfo[13] & 0x0f) * 4294967296 +
            ((streamInfo[14] << 24) >>> 0) +
            (streamInfo[15] << 16) +
            (streamInfo[16] << 8) +
            streamInfo[17],
          duration = rate && samples ? samples / rate : 0;
        if (!duration) throw new Error('FLAC sin duración');
        var perSecond = (total - audioStart) / duration,
          count = Math.min(total - audioStart, Math.ceil(perSecond * seconds * 1.08) + 32768);
        return readStreamBytes(url, audioStart, count).then(function (audio) {
          var info = streamInfo.slice();
          // Total de muestras desconocido y sin MD5: el decodificador no espera la canción completa.
          info[13] &= 0xf0;
          for (var i = 14; i < 34; i++) info[i] = 0;
          var file = new Uint8Array(4 + 4 + 34 + audio.bytes.length);
          file.set([0x66, 0x4c, 0x61, 0x43, 0x80, 0, 0, 34], 0);
          file.set(info, 8);
          file.set(audio.bytes, 42);
          return new Promise(function (resolve, reject) {
            var done = false;
            var request = ctx.decodeAudioData(
              file.buffer,
              function (buffer) {
                done = true;
                resolve(buffer);
              },
              function (error) {
                done = true;
                reject(error || new Error('no decodifica'));
              },
            );
            if (request && request.then)
              request.then(null, function (error) {
                if (!done) reject(error);
              });
          });
        });
      })
      .then(function (buffer) {
        if (!buffer || buffer.duration < Math.min(seconds, 8) * 0.6) throw new Error('comienzo demasiado corto');
        return buffer;
      });
  }
  function singleFlacMixPosition(mix) {
    return mix.ctx.currentTime - mix.startedAt + mix.offset;
  }
  function startSingleFlacSource(mix, offset, level) {
    var source = mix.ctx.createBufferSource(),
      gain = mix.ctx.createGain();
    source.buffer = mix.buffer;
    gain.gain.value = level;
    source.connect(gain);
    gain.connect(mix.ctx.destination);
    source.start(0, Math.max(0, offset));
    mix.source = source;
    mix.gain = gain;
    mix.startedAt = mix.ctx.currentTime;
    mix.offset = Math.max(0, offset);
  }
  var SINGLE_FLAC_LEAD_KEY = 'cimarronUnSoloFlacAdelantoV1';
  function singleFlacSeekLead() {
    var lead = 0.35;
    try {
      lead = Number(localStorage.getItem(SINGLE_FLAC_LEAD_KEY)) || lead;
    } catch (_) {}
    return Math.max(0.05, Math.min(3, lead));
  }
  function saveSingleFlacSeekLead(lead) {
    try {
      localStorage.setItem(SINGLE_FLAC_LEAD_KEY, String(Math.round(Math.max(0.05, Math.min(3, lead)) * 1000) / 1000));
    } catch (_) {}
  }
  // Mueve el comienzo (Web Audio) al punto exacto del reproductor con un fundido corto de 60 ms.
  function realignSingleFlacSource(mix, offset) {
    var old = { source: mix.source, gain: mix.gain },
      level = mix.gain ? mix.gain.gain.value : mix.base;
    startSingleFlacSource(mix, offset, 0);
    var now = mix.ctx.currentTime;
    try {
      mix.gain.gain.setValueAtTime(0, now);
      mix.gain.gain.linearRampToValueAtTime(level, now + 0.06);
      if (old.gain) {
        old.gain.gain.setValueAtTime(old.gain.gain.value, now);
        old.gain.gain.linearRampToValueAtTime(0, now + 0.06);
      }
      if (old.source) old.source.stop(now + 0.08);
    } catch (_) {
      mix.gain.gain.value = level;
      if (old.source)
        try {
          old.source.stop();
        } catch (_) {}
    }
    mix.realignedAt = Date.now();
  }
  function stopSingleFlacSource(mix) {
    if (!mix || !mix.source) return;
    var source = mix.source,
      gain = mix.gain;
    mix.source = null;
    mix.gain = null;
    try {
      gain.gain.setValueAtTime(gain.gain.value, mix.ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0, mix.ctx.currentTime + 0.25);
      source.stop(mix.ctx.currentTime + 0.3);
    } catch (_) {
      try {
        source.stop();
      } catch (_) {}
    }
  }
  function endSingleFlacMix(restoreVolume) {
    var mix = singleFlacMix;
    singleFlacMix = null;
    if (mix && mix.phase !== 'joining' && mix.phase !== 'loading' && mix.phase !== 'ready')
      singleFlacDiag('mezcla-cortada', { fase: mix.phase });
    if (singleFlacMixTimer) {
      clearInterval(singleFlacMixTimer);
      singleFlacMixTimer = 0;
    }
    if (!mix) return;
    stopSingleFlacSource(mix);
    if (restoreVolume !== false && el.ndAudio) djSetVolume(el.ndAudio, mix.base || 1);
  }
  function stepSingleFlacMix() {
    var mix = singleFlacMix;
    if (!mix) return endSingleFlacMix();
    var audio = el.ndAudio;
    if (mix.phase === 'fading') {
      if (currentTrack === mix.fromTrack) {
        if (audio !== mix.audio || audio.getAttribute('src') !== mix.fromSrc || (audio.paused && !audio.ended) || playbackStopped)
          return endSingleFlacMix();
        if (audio.ended) return;
        var remaining = djTrackDuration(audio) - (Number(audio.currentTime) || 0);
        if (remaining > mix.startRemaining + 1.5) return endSingleFlacMix();
        var curve = djCurve(1 - remaining / mix.startRemaining);
        djSetVolume(audio, mix.base * curve.out);
        if (mix.gain) mix.gain.gain.value = mix.base * curve.in;
        return;
      }
      // Terminó la canción que salía: el reproductor ya pidió la siguiente.
      if (!currentTrack || String(currentTrack.id) !== mix.trackId || audio.getAttribute('src') !== mix.url)
        return endSingleFlacMix();
      mix.phase = 'handoff';
      mix.handoffSince = Date.now();
      if (mix.gain) mix.gain.gain.value = mix.base;
      djSetVolume(audio, 0);
    }
    if (mix.phase === 'handoff' || mix.phase === 'seeking') {
      if (!currentTrack || String(currentTrack.id) !== mix.trackId || playbackStopped) return endSingleFlacMix();
      var position = singleFlacMixPosition(mix),
        left = mix.buffer.duration - position;
      if (left < 0.4 || Date.now() - mix.handoffSince > 20000) return endSingleFlacMix(); // se acabó el comienzo: suena el audio tal cual
      if (audio.paused || audio.readyState < 3) {
        if (audio.volume > 0.01) djSetVolume(audio, 0);
        return;
      }
      if (mix.phase === 'handoff') {
        mix.phase = 'seeking';
        try {
          audio.currentTime = position + singleFlacSeekLead();
        } catch (_) {
          return endSingleFlacMix();
        }
        return;
      }
      if (audio.seeking) return;
      // El audio ya va por el mismo punto: relevo de 0,3 s del comienzo (Web Audio) al FLAC del reproductor.
      // El salto tarda distinto en cada equipo: se aprende cuánto adelantarlo para que coincidan.
      var current = Number(audio.currentTime) || 0,
        drift = current - position;
      singleFlacDiag('mezcla-relevo', { desfase: Math.round(drift * 1000), espera: Date.now() - mix.handoffSince });
      saveSingleFlacSeekLead(singleFlacSeekLead() - drift * 0.8);
      if (Math.abs(drift) > 0.08) realignSingleFlacSource(mix, current);
      mix.phase = 'joining';
      mix.joinStart = Date.now();
    }
    if (mix.phase === 'joining') {
      if (!currentTrack || String(currentTrack.id) !== mix.trackId) return endSingleFlacMix();
      if (mix.realignedAt && Date.now() - mix.realignedAt < 90) return;
      if (mix.realignedAt && !mix.joinFrom) mix.joinStart = Date.now();
      mix.joinFrom = true;
      var progress = Math.min(1, (Date.now() - mix.joinStart) / 300),
        mixed = djCurve(progress);
      djSetVolume(audio, mix.base * mixed.in);
      if (mix.gain) {
        try {
          mix.gain.gain.cancelScheduledValues(mix.ctx.currentTime);
        } catch (_) {}
        mix.gain.gain.value = mix.base * mixed.out;
      }
      if (progress >= 1) endSingleFlacMix();
    }
  }
  function singleFlacMixTick() {
    var mix = singleFlacMix;
    if (mix && mix.phase !== 'loading' && mix.phase !== 'ready') return;
    if (!singleFlacMixWanted()) {
      if (mix) endSingleFlacMix();
      return;
    }
    var audio = el.ndAudio;
    if (!audio || !isOriginalStream(audio.getAttribute('src'))) return;
    if (mix && mix.fromTrack !== currentTrack) {
      endSingleFlacMix();
      mix = null;
    }
    if (audio.paused || audio.ended || audio.seeking) return;
    var duration = djTrackDuration(audio);
    if (!duration) return;
    var remaining = duration - (Number(audio.currentTime) || 0),
      fade = djFadeSeconds(duration);
    if (!fade || remaining > fade + 30) return;
    var next = nextMultiroomTrack();
    if (!next || !next.id || String(next.id) === String(currentTrack.id) || next.offlineUrl) return;
    var url = roomStreamUrl(next);
    if (mix && mix.trackId !== String(next.id)) {
      endSingleFlacMix();
      mix = null;
    }
    if (!mix) {
      var ctx = singleFlacAudioContext();
      if (!ctx) return;
      if (ctx.state === 'suspended' && ctx.resume) ctx.resume().catch(function () {});
      mix = singleFlacMix = { phase: 'loading', fromTrack: currentTrack, trackId: String(next.id), url: url, ctx: ctx };
      var loadingSince = Date.now();
      singleFlacDiag('mezcla-descarga', { siguiente: String(next.title || ''), ctx: ctx.state });
      loadFlacIntro(url, fade + 22).then(
        function (buffer) {
          singleFlacDiag('mezcla-lista', { ms: Date.now() - loadingSince, seg: Math.round(buffer.duration) });
          if (singleFlacMix !== mix) return;
          mix.buffer = buffer;
          mix.phase = 'ready';
        },
        function (error) {
          singleFlacDiag('mezcla-falla', { ms: Date.now() - loadingSince, msg: String((error && (error.message || error.name)) || error).slice(0, 160) });
          if (singleFlacMix === mix) mix.phase = 'failed';
        },
      );
      return;
    }
    if (mix.phase !== 'ready' || remaining > fade + 0.05 || remaining < 1) return;
    if (mix.ctx.state !== 'running') {
      if (mix.ctx.resume) mix.ctx.resume().catch(function () {});
      return;
    }
    var base = Number(audio.volume);
    if (!Number.isFinite(base) || base <= 0) base = 1;
    mix.base = base;
    mix.audio = audio;
    mix.fromSrc = audio.getAttribute('src');
    mix.startRemaining = Math.max(0.5, Math.min(fade, remaining - 0.1));
    mix.phase = 'fading';
    singleFlacDiag('mezcla-empieza', { quedan: Math.round(remaining * 10) / 10 });
    startSingleFlacSource(mix, 0, 0);
    audio.addEventListener(
      'ended',
      function () {
        // La que salía ya no se oye: el audio nuevo arranca en silencio hasta el relevo.
        if (singleFlacMix === mix) djSetVolume(audio, 0);
      },
      { capture: true, once: true },
    );
    if (!singleFlacMixTimer) singleFlacMixTimer = setInterval(stepSingleFlacMix, 40);
  }
  setInterval(singleFlacMixTick, 250);

  // Diagnóstico (2026-11-27): cada equipo manda al servidor lo que le pasa al audio (errores, cambios de
  // canción, cuánto tarda en sonar, la mezcla, paradas) → catalog-api/data/diagnostico.jsonl. Así se puede
  // ver qué pasó en un televisor que no tiene consola. Si el servidor no lo tiene, se descarta en silencio.
  var singleFlacDiagQueue = [],
    singleFlacDiagOff = false,
    singleFlacDiagVersion = (function () {
      var script = Array.prototype.find.call(document.scripts || [], function (item) {
        return /navidrome-player\.js/.test(item.src || '');
      });
      var match = script && /[?&]v=([^&]+)/.exec(script.src);
      return match ? decodeURIComponent(match[1]) : '';
    })(),
    singleFlacTrackSince = 0;
  function singleFlacDiag(type, data) {
    if (singleFlacDiagOff) return;
    var audio = el.ndAudio,
      entry = {
        t: type,
        at: Date.now(),
        cancion: currentTrack ? String(currentTrack.title || '') + ' — ' + String(currentTrack.artist || '') : '',
        pos: audio ? Math.round((Number(audio.currentTime) || 0) * 10) / 10 : 0,
        sala: !!visualizerInMultiroom(),
        dj: !!djContinuousMode,
        ruta: (function () {
          try {
            return audio && vizSources.get(audio) ? 'webaudio' : 'directa';
          } catch (_) {
            return '';
          }
        })(),
      };
    if (data)
      Object.keys(data).forEach(function (key) {
        entry[key] = data[key];
      });
    singleFlacDiagQueue.push(entry);
    if (singleFlacDiagQueue.length > 200) singleFlacDiagQueue.splice(0, singleFlacDiagQueue.length - 200);
  }
  function flushSingleFlacDiag() {
    if (singleFlacDiagOff || !singleFlacDiagQueue.length || !window.fetch) return;
    var batch = singleFlacDiagQueue.splice(0, 60);
    fetch('/api/diagnostico', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ equipo: deviceName || defaultDeviceName(), version: singleFlacDiagVersion, eventos: batch }),
    }).then(
      function (response) {
        if (response.status === 404 || response.status === 405) singleFlacDiagOff = true;
      },
      function () {
        singleFlacDiagQueue = batch.concat(singleFlacDiagQueue).slice(-200);
      },
    );
  }
  function audioKind(audio) {
    var src = (audio && audio.getAttribute('src')) || '';
    return !src ? 'vacío' : isOriginalStream(src) ? 'flac' : /format=mp3/.test(src) ? 'mp3' : 'otro';
  }
  function recoverSilentVisualizer(audio, track) {
    var position = Number(audio.currentTime) || 0,
      src = audio.getAttribute('src'),
      fresh = document.createElement('audio');
    if (!src || audio !== el.ndAudio || track !== currentTrack || audio.paused || playbackStopped) return;
    singleFlacDirectFallback = true;
    vizUnavailable = true;
    endSingleFlacMix();
    cancelAudioRecovery();
    audio.pause();
    fresh.playsInline = true;
    fresh.preload = 'auto';
    if (audio.parentNode) audio.parentNode.insertBefore(fresh, audio.nextSibling);
    else document.body.appendChild(fresh);
    djTransitionReverting = true;
    try {
      swapRoomAudio(fresh);
    } finally {
      djTransitionReverting = false;
    }
    fresh.style.display = '';
    fresh.addEventListener('loadedmetadata', function () {
      if (el.ndAudio !== fresh || currentTrack !== track || audioPauseRequested || playbackStopped) return;
      try { fresh.currentTime = position; } catch (_) {}
    }, { once: true });
    fresh.src = src;
    fresh.load();
    singleFlacDiag('salida-directa', { posicion: Math.round(position) });
    setTrackAudioMessage('Recuperando el audio de este equipo…');
    playCurrentTrackAudio().catch(function () {
      if (el.ndAudio === fresh && currentTrack === track && !audioPauseRequested && !playbackStopped)
        setTrackAudioMessage('Toca ▶ para recuperar el audio.');
    });
  }
  function installSingleFlacDiag() {
    singleFlacDiag('inicio', {
      unSoloFlac: singleFlacDevice(),
      excepcionMp3: originalFormatException(),
      paso: djTransitionSettings.mode + ' ' + djTransitionSettings.seconds + 's',
      webAudio: !!(window.AudioContext || window.webkitAudioContext),
    });
    window.addEventListener('personal-music-track', function () {
      keepSingleFlacRoomAudioDirect();
      singleFlacTrackSince = Date.now();
      singleFlacDiag('cancion', {});
    });
    var quietAudio = null, quietTrack = null, quietSince = 0, quietPosition = 0;
    setInterval(function () {
      var audio = el.ndAudio, track = currentTrack;
      if (!singleFlacDevice() || singleFlacDirectFallback || !audio || !track || audio.paused ||
          audio.ended || audio.seeking || playbackStopped || audio.muted || audio.volume < 0.1 ||
          visualizerInMultiroom() || singleFlacMix || djTransitionFade ||
          !vizAudioContext || vizAudioContext.state !== 'running' || !vizSources.get(audio)) {
        quietSince = 0;
        return;
      }
      if (djOutgoingLevel(audio) !== 0) {
        quietSince = 0;
        return;
      }
      if (!quietSince || quietAudio !== audio || quietTrack !== track) {
        quietAudio = audio;
        quietTrack = track;
        quietSince = Date.now();
        quietPosition = Number(audio.currentTime) || 0;
        return;
      }
      if (Date.now() - quietSince >= 12000 && (Number(audio.currentTime) || 0) - quietPosition >= 6) {
        quietSince = 0;
        recoverSilentVisualizer(audio, track);
      }
    }, 2000);
    // Muestra el estado de salida sin guardar la URL ni las credenciales del audio.
    setInterval(function () {
      var audio = el.ndAudio;
      if (!singleFlacDevice() || !audio || !currentTrack || audio.paused || playbackStopped) return;
      var level = -1, origin = 'local';
      try {
        if (vizAudioContext && vizAudioContext.state === 'running' && vizSources.get(audio)) level = djOutgoingLevel(audio);
        if (audio.currentSrc && new URL(audio.currentSrc, location.href).origin !== location.origin) origin = 'externo';
      } catch (_) {}
      singleFlacDiag('salida-audio', {
        contexto: vizAudioContext ? vizAudioContext.state : 'sin contexto',
        volumen: Math.round(Number(audio.volume) * 100),
        silenciado: !!audio.muted,
        nivel: level < 0 ? -1 : Math.round(level * 10000) / 10000,
        decodificado: decodedAudioBytes(audio),
        captura: typeof audio.captureStream === 'function',
        origen: origin,
      });
    }, 15000);
    document.addEventListener(
      'error',
      function (event) {
        var audio = event.target;
        if (!audio || audio.tagName !== 'AUDIO') return;
        singleFlacDiag('error', {
          code: Number(audio.error && audio.error.code) || 0,
          msg: String((audio.error && audio.error.message) || '').slice(0, 160),
          cual: audio === el.ndAudio ? 'principal' : 'precarga',
          tipo: audioKind(audio),
          otro: audioKind(audio === el.ndAudio ? multiroomPrefetchAudio : el.ndAudio),
        });
      },
      true,
    );
    document.addEventListener(
      'playing',
      function (event) {
        if (event.target !== el.ndAudio) return;
        singleFlacDiag('suena', { tras: singleFlacTrackSince ? Date.now() - singleFlacTrackSince : -1, tipo: audioKind(el.ndAudio) });
        singleFlacTrackSince = 0;
      },
      true,
    );
    var lastWait = 0;
    ['waiting', 'stalled', 'pause', 'ended'].forEach(function (name) {
      document.addEventListener(
        name,
        function (event) {
          if (event.target !== el.ndAudio) return;
          if ((name === 'waiting' || name === 'stalled') && Date.now() - lastWait < 3000) return;
          if (name === 'waiting' || name === 'stalled') lastWait = Date.now();
          singleFlacDiag(name, { tocado: Date.now() - singleFlacLastTouch < 2500, readyState: el.ndAudio.readyState });
        },
        true,
      );
    });
    if (el.ndPlaybackNote && window.MutationObserver) {
      var lastNote = '';
      new MutationObserver(function () {
        var text = String(el.ndPlaybackNote.textContent || '').slice(0, 200);
        if (text && text !== lastNote) singleFlacDiag('aviso', { texto: text });
        lastNote = text;
      }).observe(el.ndPlaybackNote, { childList: true, characterData: true, subtree: true });
    }
    document.addEventListener(
      'click',
      function (event) {
        var target = event.target && event.target.closest && event.target.closest('button');
        if (target && (target.id === 'brandRandomPlay' || /\bdj\b/i.test(target.className || '') || /DJ/.test(target.title || '')))
          singleFlacDiag('toque-dj', { boton: target.id || target.title || '' });
      },
      true,
    );
    setInterval(flushSingleFlacDiag, 5000);
    window.addEventListener('pagehide', flushSingleFlacDiag);
  }
  installSingleFlac();
  installSingleFlacDiag();
