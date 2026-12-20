  function roomTrack(t) {
    return {
      id: String((t && t.id) || ''),
      title: String((t && t.title) || ''),
      artist: String((t && t.artist) || ''),
      album: String((t && t.album) || ''),
      duration: trackDurationSeconds(t),
      coverArt: String((t && (t.coverArt || t.artwork)) || ''),
      catalogKey: String((t && t.catalogKey) || ''),
      navidromeId: String((t && t.navidromeId) || ''),
    };
  }
  function bufferedUntilMs(audio) {
    try {
      if (!audio || !audio.buffered || !audio.buffered.length) return 0;
      var at = Number(audio.currentTime) || 0;
      for (var i = 0; i < audio.buffered.length; i++)
        if (audio.buffered.start(i) <= at + 0.1 && audio.buffered.end(i) >= at)
          return Math.floor(audio.buffered.end(i) * 1000);
    } catch (_) {}
    return 0;
  }
  function resetMultiroomRate() {
    if (multiroomRateTimer) {
      clearTimeout(multiroomRateTimer);
      multiroomRateTimer = 0;
    }
    try {
      if (el.ndAudio && el.ndAudio.playbackRate !== 1) el.ndAudio.playbackRate = 1;
    } catch (_) {}
  }
  function correctMultiroomDrift(drift) {
    roomDriftEstimate = roomDriftEstimate === null ? drift : roomDriftEstimate * 0.4 + drift * 0.6;
    var distance = Math.abs(roomDriftEstimate);
    if (distance <= (el.ndAudio.playbackRate === 1 ? 30 : 18)) {
      resetMultiroomRate();
      return;
    }
    var correction = Math.min(0.02, distance / 10000);
    try {
      el.ndAudio.playbackRate = roomDriftEstimate > 0 ? 1 + correction : 1 - correction;
    } catch (_) {
      return;
    }
    if (multiroomRateTimer) clearTimeout(multiroomRateTimer);
    multiroomRateTimer = setTimeout(resetMultiroomRate, 5000);
  }
  function roomStreamUrl(track, compatible) {
    if (track.offlineUrl) return track.offlineUrl;
    var params = { id: track.id };
    // 2026-11-26 (el usuario): todos los equipos reciben el archivo original (FLAC). Antes los televisores
    // Samsung/LG recibían MP3 por su navegador; ahora solo un equipo que no pueda abrir FLAC entra en
    // excepción (14-formato-original.js).
    // 2026-12-07 (el usuario): en iPhone/iPad el respaldo no es MP3 sino ALAC (sin pérdida): Safari no
    // reproduce FLAC, pero sí ALAC en MP4, así que se escucha con la misma calidad del original.
    // Se pide 'm4a' (no 'alac') para que Navidrome no fuerce -sample_fmt interleaved: el codificador
    // ALAC de ffmpeg solo acepta planar y lo negocia solo.
    if (compatible || originalFormatException() || browserRejectsFlac()) {
      if (isIOSDevice()) {
        params.format = 'm4a';
      } else {
        params.format = 'mp3';
        params.maxBitRate = 320;
      }
    }
    return apiUrl('stream', params);
  }
  function setTrackAudioMessage(message) {
    el.ndPlaybackNote.style.display = '';
    el.ndPlaybackNote.textContent = message;
  }
  function retryIosStream(audio, error, previousSource) {
    if (
      !isIOSDevice() ||
      !auth ||
      !currentTrack ||
      currentTrack.offlineUrl ||
      radioPlayback ||
      audio !== el.ndAudio
    )
      return false;
    var raw = roomStreamUrl(currentTrack),
      lossless = roomStreamUrl(currentTrack, true);
    var source = audio.getAttribute('src');
    if (previousSource === raw && source === lossless) return true;
    var code = Number(audio.error && audio.error.code);
    if (
      source !== raw ||
      source === lossless ||
      ([2, 3, 4].indexOf(code) < 0 && (!error || error.name !== 'NotSupportedError'))
    )
      return false;
    var previousPosition = Number(audio.currentTime) || 0;
    if (previousPosition > 0) {
      audio.addEventListener(
        'loadedmetadata',
        function restorePosition() {
          if (el.ndAudio !== audio || audio.getAttribute('src') !== lossless) return;
          try {
            audio.currentTime = Math.min(
              previousPosition,
              Math.max(0, Number(audio.duration) || previousPosition),
            );
          } catch (_) {}
        },
        { once: true },
      );
    }
    // 2026-11-27: antes de pasar a ALAC se reporta el motivo a Estadísticas → "Fallos de FLAC".
    var iosReport = flacFailureReport(
      currentTrack,
      raw,
      { code: code || 0, msg: String((error && (error.name + ': ' + error.message)) || (audio.error && audio.error.message) || '').slice(0, 200) },
      false,
    );
    audio.addEventListener(
      'playing',
      function () {
        if (audio.getAttribute('src') === lossless) iosReport.finish('sonó en ALAC (iPhone/iPad)');
      },
      { once: true },
    );
    setTimeout(function () {
      iosReport.finish('el ALAC no llegó a sonar (iPhone/iPad)');
    }, 25000);
    setTrackAudioMessage('Probando ALAC (sin pérdida) para este iPhone…');
    audio.src = lossless;
    audio.load();
    return true;
  }
  function playCurrentTrackAudio() {
    audioPauseRequested = false;
    var audio = el.ndAudio,
      track = currentTrack,
      source = audio.getAttribute('src'),
      attempt = ++directAudioAttempt;
    function play() {
      try {
        return Promise.resolve(audio.play());
      } catch (error) {
        return Promise.reject(error);
      }
    }
    return play().catch(function (error) {
      if (
        attempt === directAudioAttempt &&
        track === currentTrack &&
        !playbackStopped &&
        retryIosStream(audio, error, source)
      )
        return play();
      throw error;
    });
  }
  // Recuperación ante una fuente de audio que no abre (añadido 2026-11-23). Solo actúa fuera de las salas:
  // 1) si Navidrome ya no reconoce el id guardado de la canción (se reescaneó, movió o renombró el
  //    archivo), la vuelve a vincular por título y artista y la reintenta una vez;
  // 2) si el id es válido pero el archivo no se puede reproducir y el DJ está activo, pasa a la siguiente.
  var audioRecoveryTried = {};
  function recoverTrackAudio(code) {
    var track = currentTrack,
      room = window.personalMusicMultiroom,
      audio = el.ndAudio,
      src = audio.getAttribute('src'),
      version = audioRecoveryVersion;
    if ([2, 3, 4].indexOf(code) < 0 || !auth || !track || !track.id || track.offlineUrl || radioPlayback ||
        !audioRecoveryIsCurrent(version, track, audio, src)) return false;
    if (room && ((room.isLeader && room.isLeader()) || (room.isFollower && room.isFollower()))) return false;
    var key = String(track.catalogKey || '');
    if (!key || audioRecoveryTried[key + '|' + track.id]) return false;
    audioRecoveryTried[key + '|' + track.id] = true;
    var song = catalogSongs().find(function (s) {
      return s && String(s.key) === key;
    });
    setTrackAudioMessage('Revisando esta canción en Navidrome…');
    function skipIfDj(message) {
      if (!audioRecoveryIsCurrent(version, track, audio, src)) return;
      setTrackAudioMessage(message);
      if (!djContinuousMode) return;
      setTimeout(function () {
        if (audioRecoveryIsCurrent(version, track, audio, src) && djContinuousMode) playNextLightDj(false);
      }, 3000);
    }
    api('getSong', { id: track.id })
      .then(
        function () {
          skipIfDj(
            'Navidrome tiene la canción, pero el navegador no pudo abrir su audio (código ' + code + ').' +
              (djContinuousMode ? ' El DJ pasa a la siguiente.' : ''),
          );
        },
        function () {
          if (!song) return skipIfDj('Navidrome ya no encuentra esta canción (código ' + code + ').');
          return api('search3', {
            query: String(song.title || '') + ' ' + String(song.artist || ''),
            songCount: 30,
            songOffset: 0,
            albumCount: 0,
            albumOffset: 0,
            artistCount: 0,
            artistOffset: 0,
          }).then(function (d) {
            var found = bestTrack(song, arr(d.searchResult3 && d.searchResult3.song));
            if (!audioRecoveryIsCurrent(version, track, audio, src)) return;
            if (!found || String(found.id) === String(track.id) || !saveCatalogTrack(song, found))
              return skipIfDj('Navidrome ya no encuentra esta canción (código ' + code + ').');
            track.id = String(found.id);
            if (found.coverArt) track.coverArt = found.coverArt;
            setTrackAudioMessage('Canción vinculada de nuevo con Navidrome. Reintentando…');
            el.ndAudio.src = roomStreamUrl(track);
            el.ndAudio.load();
            if (!playbackStopped) playCurrentTrackAudio().catch(function () {});
          });
        },
      )
      .catch(function () {
        if (currentTrack === track) skipIfDj('El navegador no pudo abrir la fuente de audio. (código ' + code + ')');
      });
    return true;
  }
  function handleTrackAudioError() {
    var audio = el.ndAudio,
      code = Number(audio.error && audio.error.code);
    if (!code || code === 1 || audioPauseRequested || playbackStopped) return;
    if (radioPlayback) {
      setTrackAudioMessage('No se pudo cargar la emisora.');
      return;
    }
    if (!currentTrack) return;
    var wasPlaying = el.npPlayer.classList.contains('is-playing'),
      positionMs = Math.round((Number(audio.currentTime) || 0) * 1000);
    if (retryIosStream(audio, null) || retryOriginalAsMp3(audio, code)) {
      if (!roomStartJob && wasPlaying && !playbackStopped) {
        var room = window.personalMusicMultiroom;
        if (room && room.isLeader()) scheduleMultiroomPlayback(Date.now(), positionMs).catch(function () {});
        else if (!room || !room.isFollower()) playCurrentTrackAudio().catch(function () {});
      }
      return;
    }
    if (recoverTrackAudio(code)) return;
    var reason =
      code === 2
        ? 'Se interrumpió la descarga del audio.'
        : code === 3
          ? 'El navegador no pudo decodificar el audio.'
          : 'El navegador no pudo abrir la fuente de audio.';
    setTrackAudioMessage(reason + ' (código ' + code + ')');
  }
  function roomAudioReady(audio, seconds) {
    if (!audio || audio.error || audio.readyState < 3 || audio.seeking) return false;
    var position = Number(audio.currentTime) || 0,
      duration = Number(audio.duration);
    var required = Number.isFinite(duration) ? Math.min(seconds, Math.max(0, duration - position)) : seconds;
    return (
      bufferedUntilMs(audio) / 1000 - position >= required - 0.05 ||
      (audio.readyState >= 4 && (!audio.buffered || !audio.buffered.length))
    );
  }
  function prefetchMultiroomTrack(track) {
    if (!auth || !track || !track.id || isIOSDevice() || el.ndAudio === roomGestureAudio) return false;
    // Equipos que no abren dos FLAC a la vez (televisores): sin segundo audio, también en salas (14-un-solo-flac).
    if (singleFlacBlocksTransitions() && !track.offlineUrl) return false;
    var id = String(track.id),
      url = roomStreamUrl(track);
    if (!multiroomPrefetchAudio) {
      multiroomPrefetchAudio = document.createElement('audio');
      multiroomPrefetchAudio.playsInline = true;
      multiroomPrefetchAudio.style.display = 'none';
      document.body.appendChild(multiroomPrefetchAudio);
    }
    var audio = multiroomPrefetchAudio;
    if (multiroomPrefetchTrackId === id && audio.getAttribute('src') === url && !audio.error) return true;
    audio.preload = 'auto';
    audio.muted = true;
    multiroomPrefetchTrackId = id;
    audio.src = url;
    audio.load();
    return true;
  }
  function promoteRoomAudio(track, url) {
    var next = multiroomPrefetchAudio;
    if (
      isIOSDevice() ||
      el.ndAudio === roomGestureAudio ||
      !next ||
      multiroomPrefetchTrackId !== String(track.id) ||
      next.getAttribute('src') !== url ||
      !roomAudioReady(next, 1.2)
    )
      return false;
    swapRoomAudio(next);
    roomPromotedAudio = next;
    return true;
  }
  function swapRoomAudio(next) {
    var previous = el.ndAudio;
    [
      'ontimeupdate',
      'ondurationchange',
      'onseeking',
      'onseeked',
      'onplaying',
      'onpause',
      'onended',
      'onerror',
      'onwaiting',
    ].forEach(function (name) {
      next[name] = previous[name];
      previous[name] = null;
    });
    ['playing', 'pause', 'ended', 'error'].forEach(function (event) {
      previous.removeEventListener(event, refreshVisualizerMode);
      next.addEventListener(event, refreshVisualizerMode);
    });
    previous.removeEventListener('playing', installIOSBackgroundMediaControls);
    next.addEventListener('playing', installIOSBackgroundMediaControls);
    previous.removeAttribute('id');
    next.id = 'ndAudio';
    next.volume = previous.volume;
    next.muted = previous.muted;
    el.ndAudio = next;
    multiroomPrefetchAudio = previous;
    multiroomPrefetchTrackId = '';
    previous.style.display = 'none';
    previous.muted = true;
    previous.removeAttribute('src');
    previous.load();
    window.dispatchEvent(new CustomEvent('personal-music-audio-changed', { detail: next }));
  }
  function nextMultiroomTrack() {
    if (!currentTrack) return null;
    if (djContinuousMode) return selectDjTrack(true).track;
    if (repeatMode === 1) return currentTrack;
    var next = queueIndex + 1;
    if (queuedNextTrack && queue[next]) return queue[next];
    if (!shuffleEnabled) return queue[next] || (repeatMode === 2 ? queue[0] : null);
    var excluded = tasteExcludedKeys(),
      eligible = function (track) {
        return track && !excluded.has(String(track.catalogKey || ''));
      };
    return queue.slice(next).find(eligible) || (repeatMode === 2 ? queue.find(eligible) : null);
  }
  function multiroomInfo() {
    var audio = el.ndAudio,
      positionMs = Math.max(0, Math.floor(Number((audio && audio.currentTime) || 0) * 1000));
    var duration = Number(audio && audio.duration) || trackDurationSeconds(currentTrack),
      ready = !!(currentTrack && roomAudioReady(audio, 1.2));
    var upcoming =
      visualizerInMultiroom() &&
      window.personalMusicMultiroom.isLeader() &&
      audio &&
      !audio.paused &&
      !audio.ended &&
      duration > 0 &&
      duration - positionMs / 1000 <= 30
        ? nextMultiroomTrack()
        : null;
    return {
      deviceName: deviceName || defaultDeviceName(),
      connected: !!auth,
      track: currentTrack ? roomTrack(currentTrack) : null,
      tracks: queue.map(roomTrack),
      index: queueIndex,
      positionMs: positionMs,
      state: radioPlayback
        ? 'radio'
        : currentTrack
          ? playbackStopped
            ? 'stopped'
            : audio.paused || audio.ended
              ? 'paused'
              : 'playing'
          : 'idle',
      playbackActive: !!(currentTrack && localPlaybackClaimed && !playbackStopped),
      shuffleEnabled: shuffleEnabled,
      repeatMode: repeatMode,
      mediaReady: ready,
      readyState: Number(audio && audio.readyState) || 0,
      preparedTrackId: ready ? String(currentTrack.id) : '',
      bufferedUntilMs: bufferedUntilMs(audio),
      prefetchedTrackId: roomAudioReady(multiroomPrefetchAudio, 1.2) ? multiroomPrefetchTrackId : '',
      nextTrack: upcoming ? roomTrack(upcoming) : null,
      remainingMs: duration ? Math.max(0, duration * 1000 - positionMs) : 0,
      buffering:
        roomBuffering ||
        !!roomStartJob ||
        !!(currentTrack && audio && !audio.paused && !audio.ended && audio.readyState < 2),
      rate: Number(audio && audio.playbackRate) || 1,
    };
  }
  function prepareMultiroomTrack(list, index, preserve, options) {
    multiroomApplyingCommand = true;
    try {
      playTrack(list, index, !!preserve, true, options);
    } finally {
      multiroomApplyingCommand = false;
    }
    return multiroomInfo();
  }
  function startLocalRoomTrack(list, index, preserve, options) {
    cancelRoomStart();
    var token = multiroomStartToken,
      start;
    multiroomApplyingCommand = true;
    try {
      start = playTrack(
        list,
        index,
        !!preserve,
        false,
        Object.assign({}, options, { propagatePlayFailure: true }),
      );
    } finally {
      multiroomApplyingCommand = false;
    }
    var audio = el.ndAudio;
    return new Promise(function (resolve, reject) {
      var timeout = setTimeout(function () {
        if (token !== multiroomStartToken || audio !== el.ndAudio) {
          resolve(false);
          return;
        }
        directAudioAttempt++;
        reject(Error('El iPhone no inició el audio a tiempo.'));
        audio.pause();
      }, 12000);
      Promise.resolve(start).then(
        function (result) {
          clearTimeout(timeout);
          resolve(token === multiroomStartToken && audio === el.ndAudio ? result : false);
        },
        function (error) {
          clearTimeout(timeout);
          reject(error);
        },
      );
    });
  }
  function resumeLocalRoomTrack() {
    if (!auth || !currentTrack) return Promise.reject(Error('No hay una pista preparada para reanudar.'));
    playbackStopped = false;
    return startRoomAudioFromGesture(null);
  }
  function cancelRoomStart() {
    multiroomStartToken++;
    roomStartJob = null;
    roomBuffering = false;
    roomWaitingSince = 0;
    roomDriftEstimate = null;
    roomAudioStartedAt = 0;
    resetMultiroomRate();
  }
  function scheduleMultiroomPlayback(startAt, positionMs) {
    cancelRoomStart();
    var token = multiroomStartToken,
      audio = el.ndAudio,
      target = Number(startAt) || Date.now(),
      position = Math.max(0, Number(positionMs) || 0);
    var deadline = Math.max(target, Date.now()) + 12000,
      resolveStart,
      rejectStart;
    var job = new Promise(function (resolve, reject) {
      resolveStart = resolve;
      rejectStart = reject;
    });
    roomStartJob = job;
    roomBuffering = true;
    var timeout = setTimeout(
      function () {
        if (token !== multiroomStartToken) {
          resolveStart(false);
          return;
        }
        rejectStart(Error('El audio de la sala no empezó a tiempo.'));
        audio.pause();
      },
      Math.max(0, deadline - Date.now()),
    );
    var startTimer = setTimeout(beginPlayback, Math.max(0, target - Date.now()));
    function beginPlayback() {
      if (token !== multiroomStartToken || audio !== el.ndAudio) {
        resolveStart(false);
        return;
      }
      var desired = (position + Math.max(0, Date.now() - target)) / 1000;
      var duration = Number(audio.duration) || trackDurationSeconds(currentTrack);
      if (duration > 0 && desired >= duration) {
        resolveStart(false);
        return;
      }
      if (audio.error && !retryIosStream(audio, null)) {
        rejectStart(Error('No se pudo cargar el audio de la sala en este equipo.'));
        return;
      }
      // A single seek gives the browser time to finish the range request.
      if (Math.abs(Number(audio.currentTime || 0) - desired) > 0.04) {
        try {
          audio.currentTime = desired;
        } catch (_) {}
      }
      roomAudioStartedAt = Date.now();
      var stream = audio.getAttribute('src');
      try {
        audioPauseRequested = false;
        Promise.resolve(audio.play()).then(resolveStart, function (error) {
          onPlayError(error, stream);
        });
      } catch (error) {
        onPlayError(error, stream);
      }
    }
    function onPlayError(error, stream) {
      if (token !== multiroomStartToken) {
        resolveStart(false);
        return;
      }
      if (retryIosStream(audio, error, stream)) {
        beginPlayback();
        return;
      }
      if (
        error &&
        error.name === 'NotAllowedError' &&
        roomPromotedAudio === audio &&
        multiroomPrefetchAudio &&
        !multiroomPrefetchTrackId
      ) {
        swapRoomAudio(multiroomPrefetchAudio);
        roomPromotedAudio = null;
        audio = el.ndAudio;
        audio.src = stream;
        audio.load();
        beginPlayback();
        return;
      }
      rejectStart(error);
    }
    return job
      .then(
        function (result) {
          if (token !== multiroomStartToken) return false;
          roomStartJob = null;
          roomBuffering = false;
          return result;
        },
        function (error) {
          if (token !== multiroomStartToken) return false;
          roomStartJob = null;
          roomBuffering = true;
          throw error;
        },
      )
      .finally(function () {
        clearTimeout(timeout);
        clearTimeout(startTimer);
      });
  }
  function waitForMultiroomAudio() {
    var audio = el.ndAudio,
      token = multiroomStartToken,
      deadline = Date.now() + 12000;
    return new Promise(function (resolve, reject) {
      function check() {
        if (audio !== el.ndAudio || token !== multiroomStartToken) {
          resolve(false);
          return;
        }
        if (roomAudioReady(audio, 1.2)) {
          resolve(true);
          return;
        }
        if (Date.now() >= deadline || (audio.error && !retryIosStream(audio, null))) {
          reject(Error('El audio no quedó listo en este equipo.'));
          return;
        }
        setTimeout(check, 90);
      }
      check();
    });
  }
  function projectedRoomPosition(payload, now) {
    var position = Math.max(0, Number(payload.positionMs) || 0);
    if (payload.state === 'playing') {
      var measured = Number(payload.measuredAt) || now,
        offset = Number(payload.outputOffsetMs) || 0;
      position = Math.max(0, position + (now - measured - offset) * (Number(payload.rate) || 1));
    } else {
      position = Math.max(0, position - (Number(payload.outputOffsetMs) || 0));
    }
    return position;
  }
  function applyMultiroomCommand(command) {
    if (!auth) return Promise.reject(Error('Navidrome no está conectado en este equipo.'));
    var type = command.type,
      payload = command.payload || {},
      tracks = Array.isArray(payload.tracks)
        ? payload.tracks.filter(function (t) {
            return t && t.id;
          })
        : [];
    var index = Math.max(0, Math.min(Number(payload.index) || 0, tracks.length - 1));
    var selected = tracks[index],
      mismatch = selected && (!currentTrack || String(currentTrack.id) !== String(selected.id));
    function loadTracks() {
      if (!tracks.length) return;
      multiroomApplyingCommand = true;
      try {
        playTrack(tracks, index, true, true);
      } finally {
        multiroomApplyingCommand = false;
      }
    }
    function seekTo(ms) {
      var seconds = Math.max(0, ms) / 1000;
      if (Math.abs(Number(el.ndAudio.currentTime || 0) - seconds) > 0.035)
        try {
          el.ndAudio.currentTime = seconds;
        } catch (_) {}
    }
    function start(at, position) {
      playbackStopped = false;
      localPlaybackClaimed = true;
      return scheduleMultiroomPlayback(at, position);
    }
    if (type === 'prefetch') return Promise.resolve(prefetchMultiroomTrack(selected));
    if (type === 'prepare') {
      cancelRoomStart();
      if (mismatch || payload.restartTrack) loadTracks();
      else if (tracks.length && !payload.compact) {
        queue = tracks;
        queueIndex = index;
      }
      return waitForMultiroomAudio();
    }
    if (type === 'stop') {
      cancelRoomStart();
      playbackStopped = true;
      localPlaybackClaimed = false;
      pauseTrackAudio();
      seekTo(0);
      return Promise.resolve();
    }
    if (mismatch) {
      cancelRoomStart();
      loadTracks();
    }
    if (type === 'play' || type === 'resume') {
      if (tracks.length && !payload.compact) {
        queue = tracks;
        queueIndex = index;
      }
      el.ndAudio.pause();
      return start(payload.startAt, payload.positionMs);
    }
    if (type === 'pause') {
      cancelRoomStart();
      var at = Number(payload.startAt) || Date.now(),
        token = multiroomStartToken;
      return new Promise(function (resolve) {
        setTimeout(
          function () {
            if (token === multiroomStartToken) {
              pauseTrackAudio();
              seekTo(projectedRoomPosition(payload, at));
            }
            resolve();
          },
          Math.max(0, at - Date.now()),
        );
      });
    }
    if (type === 'seek') {
      cancelRoomStart();
      if (payload.state === 'playing') {
        el.ndAudio.pause();
        return start(payload.startAt, payload.positionMs);
      }
      seekTo(projectedRoomPosition(payload, Date.now()));
      return Promise.resolve();
    }
    if (type === 'sync') {
      var now = Date.now(),
        intended = projectedRoomPosition(payload, now);
      if (payload.state === 'paused') {
        cancelRoomStart();
        pauseTrackAudio();
        if (mismatch || Math.abs(Number(el.ndAudio.currentTime || 0) * 1000 - intended) > 160)
          seekTo(intended);
        return Promise.resolve();
      }
      if (payload.state === 'playing') {
        if (roomStartJob) return Promise.resolve();
        var audio = el.ndAudio;
        if (mismatch || audio.paused) {
          var target = payload.resync ? Math.max(now, Number(payload.startAt) || now) : now;
          return start(target, projectedRoomPosition(payload, target));
        }
        if (audio.seeking || audio.readyState < 2 || roomWaitingSince) {
          if (!roomWaitingSince) roomWaitingSince = now;
          roomBuffering = true;
          if (now - roomWaitingSince > 9000 && now - roomLastSyncSeek > 12000) {
            roomLastSyncSeek = now;
            audio.pause();
            return start(now, intended);
          }
          return Promise.resolve();
        }
        var drift = intended - Number(audio.currentTime || 0) * 1000;
        // 2026-12-11: en los primeros 12 s tras arrancar (sobre todo si el equipo entró tarde) se corrige
        // con un salto aunque el desfase sea pequeño. Un televisor que arrancaba 0,7 s tarde se quedaba
        // así toda la canción porque la corrección fina (2 % de velocidad) nunca alcanzaba.
        var startingUp = roomAudioStartedAt && now - roomAudioStartedAt < 12000;
        var seekAt = startingUp ? 140 : 600,
          seekGap = startingUp ? 2500 : 6000;
        if (Math.abs(drift) > seekAt && now - roomLastSyncSeek > seekGap) {
          roomLastSyncSeek = now;
          resetMultiroomRate();
          seekTo(intended);
        } else correctMultiroomDrift(drift);
      }
    }
    return Promise.resolve();
  }
  function verifyRoomProgress(audio, token) {
    var previous = Number(audio.currentTime) || 0;
    var deadline = Date.now() + 4000;
    return new Promise(function (resolve, reject) {
      function check() {
        if (token !== multiroomStartToken || audio !== el.ndAudio) {
          resolve(false);
          return;
        }
        var current = Number(audio.currentTime) || 0,
          step = current - previous;
        if (
          !audio.error &&
          !audio.paused &&
          !audio.ended &&
          !audio.seeking &&
          audio.readyState >= 2 &&
          step > 0.035 &&
          step < 0.65
        ) {
          resolve(true);
          return;
        }
        previous = current;
        if (audio.error || Date.now() >= deadline) {
          reject(Error('El audio todavía no avanza en este equipo.'));
          return;
        }
        setTimeout(check, 85);
      }
      setTimeout(check, 85);
    });
  }
  function startRoomAudioFromGesture(payload) {
    var audio = el.ndAudio;
    cancelRoomStart();
    var token = multiroomStartToken,
      resolveStart,
      rejectStart;
    var start = new Promise(function (resolve, reject) {
      resolveStart = resolve;
      rejectStart = reject;
    });
    // Register the start before seeking or calling play: a seek can emit waiting.
    roomStartJob = start;
    roomBuffering = true;
    var timeout = setTimeout(function () {
      if (token !== multiroomStartToken) {
        resolveStart(false);
        return;
      }
      rejectStart(Error('El audio no terminó de cargar en este equipo.'));
      audio.pause();
    }, 12000);
    try {
      if (payload) {
        var position = projectedRoomPosition(payload, Date.now()),
          duration = Number(audio.duration);
        if (duration > 0) position = Math.min(position, Math.max(0, duration * 1000 - 500));
        if (!Number.isFinite(audio.currentTime) || Math.abs(audio.currentTime - position / 1000) > 0.05)
          audio.currentTime = position / 1000;
      }
      // Keep play() inside the remote-control click so browser permission applies.
      roomAudioStartedAt = Date.now();
      var source = audio.getAttribute('src');
      audioPauseRequested = false;
      Promise.resolve(audio.play()).then(resolveStart, function (error) {
        if (token !== multiroomStartToken) {
          resolveStart(false);
          return;
        }
        if (!retryIosStream(audio, error, source)) {
          rejectStart(error);
          return;
        }
        try {
          Promise.resolve(audio.play()).then(resolveStart, rejectStart);
        } catch (nextError) {
          rejectStart(nextError);
        }
      });
    } catch (error) {
      rejectStart(error);
    }
    return start
      .then(function (result) {
        clearTimeout(timeout);
        if (result === false || token !== multiroomStartToken || audio !== el.ndAudio) return false;
        return verifyRoomProgress(audio, token);
      })
      .then(function (verified) {
        if (token !== multiroomStartToken || audio !== el.ndAudio) return false;
        roomStartJob = null;
        roomBuffering = false;
        return verified;
      })
      .catch(function (error) {
        if (token !== multiroomStartToken || audio !== el.ndAudio) return false;
        roomStartJob = null;
        roomBuffering = false;
        audio.pause();
        throw error;
      })
      .finally(function () {
        clearTimeout(timeout);
      });
  }
  function acceptMultiroomPlayback(command, fromGesture) {
    if (!auth) return Promise.reject(Error('Navidrome no está conectado en este equipo.'));
    var payload = (command && command.payload) || {},
      tracks = Array.isArray(payload.tracks) ? payload.tracks : [];
    var selected = tracks[Math.max(0, Number(payload.index) || 0)];
    if (!selected) return Promise.reject(Error('La sala todavía no tiene una canción disponible.'));
    if (!currentTrack || String(currentTrack.id) !== String(selected.id) || el.ndAudio.error) {
      prepareMultiroomTrack(tracks, Math.max(0, Number(payload.index) || 0), true);
    }
    playbackStopped = false;
    var audio = el.ndAudio;
    return startRoomAudioFromGesture(payload).then(function (playing) {
      // Some browsers grant playback permission to the element used in the click.
      if (playing && fromGesture && audio === el.ndAudio) roomGestureAudio = audio;
      return playing;
    });
  }
  function retryMultiroomPlayback(command) {
    if (!el.ndAudio || !currentTrack) return Promise.reject(Error('No hay una canción preparada.'));
    return command ? acceptMultiroomPlayback(command) : startRoomAudioFromGesture(null);
  }
  function runRemoteCommand(type, payload) {
    payload = payload || {};
    if (
      type === 'select' &&
      window.personalMusicMultiroom &&
      window.personalMusicMultiroom.isLeader &&
      window.personalMusicMultiroom.isLeader() &&
      window.personalMusicPlayer &&
      window.personalMusicPlayer.playTracks
    ) {
      return window.personalMusicPlayer.playTracks(payload.tracks, Number(payload.index) || 0, {
        shuffle: payload.shuffleEnabled !== false,
      });
    }
    var idx = queueIndex;
    if (type === 'next') {
      pendingNextRequested = true;
      setTimeout(function () {
        pendingNextRequested = false;
      }, 0);
    }
    multiroomApplyingCommand = true;
    try {
      if (type === 'select') {
        var selectedTracks = Array.isArray(payload.tracks)
            ? payload.tracks.filter(function (t) {
                return t && t.id;
              })
            : [],
          selectedIndex = Math.max(0, Math.min(Number(payload.index) || 0, selectedTracks.length - 1));
        if (!selectedTracks.length) throw new Error('La selección remota no contiene canciones.');
        if (Number.isFinite(Number(payload.repeatMode)))
          repeatMode = Math.max(0, Math.min(2, Number(payload.repeatMode)));
        playTrack(selectedTracks, selectedIndex, false, false, { shuffle: payload.shuffleEnabled !== false });
      } else if (type === 'play' || type === 'resume') {
        playbackStopped = false;
        localPlaybackClaimed = true;
        if (currentTrack) {
          var p = playCurrentTrackAudio();
          return p && p.catch
            ? p.catch(function (e) {
                throw e;
              })
            : Promise.resolve();
        }
      } else if (type === 'pause') {
        pauseTrackAudio();
      } else if (type === 'stop') {
        playbackStopped = true;
        localPlaybackClaimed = false;
        pauseTrackAudio();
        try {
          el.ndAudio.currentTime = 0;
        } catch (_) {}
        reportPlayback('stopped');
      } else if (type === 'seek') {
        if (Number.isFinite(Number(payload.positionMs)))
          el.ndAudio.currentTime = Math.max(0, Number(payload.positionMs)) / 1000;
      } else if (type === 'next') {
        if (shuffleEnabled && normalQueue.length) playRandomFromCurrentQueue();
        else if (idx >= 0 && idx + 1 < queue.length) playTrack(queue, idx + 1, true);
        else if (repeatMode === 2 && queue.length) playTrack(queue, 0, true);
      } else if (type === 'previous') {
        if (idx > 0) playTrack(queue, idx - 1, true);
        else if (repeatMode === 2 && queue.length) playTrack(queue, queue.length - 1, true);
      } else if (type === 'repeat') {
        cycleRepeat();
      } else if (type === 'shuffle') {
        toggleShuffle();
      }
      return Promise.resolve();
    } finally {
      setTimeout(function () {
        multiroomApplyingCommand = false;
      }, 0);
    }
  }
