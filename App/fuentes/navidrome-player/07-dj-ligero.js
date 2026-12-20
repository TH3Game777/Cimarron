  function djRandomIndex(length) {
    if (length < 2) return 0;
    try {
      var values = new Uint32Array(1);
      crypto.getRandomValues(values);
      return Math.floor((values[0] / 4294967296) * length);
    } catch (_) {
      return Math.floor(Math.random() * length);
    }
  }
  function djPlayableTracks() {
    var songs = catalogSongs(),
      excludedIds = new Set(),
      seenIds = new Set(),
      tracks = [];
    songs.forEach(function (song) {
      if (!song || song.excludeFromTaste !== true) return;
      var indexed = directTrackByKey[String(song.key)];
      if (song.navidromeId) excludedIds.add(String(song.navidromeId));
      if (indexed && indexed.id) excludedIds.add(String(indexed.id));
    });
    songs.forEach(function (song) {
      if (!song || song.excludeFromTaste === true) return;
      if (djTambo.revision[String(song.key)]) return; // "Por revisar": pausada en el DJ hasta resolverla.
      var track = directTrackByKey[String(song.key)] || (song.navidromeId ? fromCatalog(song) : null);
      var id = String((track && track.id) || '');
      if (!id || excludedIds.has(id) || seenIds.has(id)) return;
      seenIds.add(id);
      tracks.push(
        Object.assign({}, track, {
          catalogKey: song.key,
          catalogLyrics: !!song.lyrics || song.lyricsDetected === true,
        }),
      );
    });
    return tracks;
  }
  // --- DJ Tambo: entrenamiento nocturno (P1) -----------------------------------------
  // El servidor calcula cada noche pesos por canción (saltos), la lista de "olvidadas" y
  // "Por revisar". Aquí el DJ sesga su selección aleatoria: castiga las más saltadas, inyecta
  // cada N canciones una olvidada y pausa las que están "Por revisar".
  var djTambo = {
    loaded: false,
    weights: {},
    underplayed: [],
    revision: {},
    injectEvery: 5,
    picks: 0,
  };
  function djTamboRandomFloat() {
    try {
      return crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;
    } catch (_) {
      return Math.random();
    }
  }
  function loadDjTambo() {
    if (typeof fetch !== 'function') return;
    fetch('/api/dj-training', { cache: 'no-store' })
      .then(function (response) {
        return response.ok ? response.json() : null;
      })
      .then(function (data) {
        if (!data || typeof data !== 'object') return;
        djTambo.weights = data.weights && typeof data.weights === 'object' ? data.weights : {};
        djTambo.underplayed = Array.isArray(data.underplayed) ? data.underplayed : [];
        var revision = {};
        (Array.isArray(data.revision) ? data.revision : []).forEach(function (key) {
          revision[String(key)] = true;
        });
        djTambo.revision = revision;
        var cfg = data.config && typeof data.config === 'object' ? data.config : {};
        djTambo.injectEvery = typeof cfg.injectEvery === 'number' && cfg.injectEvery >= 1 ? cfg.injectEvery : 5;
        djTambo.loaded = true;
      })
      .catch(function () {});
  }
  function djTamboWeightedPick(list) {
    if (!list.length) return null;
    if (!djTambo.loaded) return list[djRandomIndex(list.length)];
    var weights = djTambo.weights,
      total = 0,
      ws = [];
    for (var i = 0; i < list.length; i++) {
      var w = Number(weights[String(list[i].catalogKey)]) || 1;
      ws.push(w);
      total += w;
    }
    if (total <= 0) return list[djRandomIndex(list.length)];
    var r = djTamboRandomFloat() * total;
    for (var j = 0; j < list.length; j++) {
      r -= ws[j];
      if (r <= 0) return list[j];
    }
    return list[list.length - 1];
  }
  function djTamboInject(candidates) {
    if (!djTambo.loaded || !djTambo.underplayed.length) return null;
    if (djTambo.picks <= 0 || djTambo.picks % djTambo.injectEvery !== 0) return null;
    var under = {};
    djTambo.underplayed.forEach(function (key) {
      under[String(key)] = true;
    });
    var pool = candidates.filter(function (track) {
      return under[String(track.catalogKey)];
    });
    return pool.length ? pool[djRandomIndex(pool.length)] : null;
  }
  var DJ_DAILY_HISTORY_KEY = 'cimarronDjDailyHistoryV1';
  var djDailyHistory = { day: '', trackIds: new Set() },
    djHistorySyncing = null;

  function currentDjHistory() {
    var day = new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString().slice(0, 10); // Medianoche de Bogotá.
    if (djDailyHistory.day !== day) djDailyHistory = { day: day, trackIds: new Set() };
    try {
      var saved = JSON.parse(localStorage.getItem(DJ_DAILY_HISTORY_KEY) || 'null');
      if (saved && saved.day === day && Array.isArray(saved.trackIds)) {
        saved.trackIds.forEach(function (id) {
          djDailyHistory.trackIds.add(id);
        });
      }
    } catch (_) {}
    return djDailyHistory;
  }
  function saveDjHistory(history) {
    if (history !== currentDjHistory()) return;
    try {
      localStorage.setItem(
        DJ_DAILY_HISTORY_KEY,
        JSON.stringify({ day: history.day, trackIds: Array.from(history.trackIds) }),
      );
    } catch (_) {}
  }
  function exchangeDjHistory(history, trackIds) {
    var request = { cache: 'no-store' };
    if (trackIds && trackIds.length) {
      request.method = 'POST';
      request.headers = { 'Content-Type': 'application/json' };
      request.body = JSON.stringify({ day: history.day, trackIds: trackIds });
      request.keepalive = request.body.length < 60000;
    }
    return fetch('/api/dj-history', request)
      .then(function (response) {
        if (!response.ok) throw Error('HTTP ' + response.status);
        return response.json();
      })
      .then(function (data) {
        if (
          !data ||
          data.day !== history.day ||
          history !== currentDjHistory() ||
          !Array.isArray(data.trackIds)
        )
          return null;
        var shared = new Set(data.trackIds),
          previousSize = history.trackIds.size;
        shared.forEach(function (id) {
          history.trackIds.add(id);
        });
        if (history.trackIds.size !== previousSize) saveDjHistory(history);
        return shared;
      });
  }
  function syncDjHistory() {
    var history = currentDjHistory();
    if (djHistorySyncing === history) return;
    djHistorySyncing = history;
    return exchangeDjHistory(history)
      .then(function (shared) {
        if (!shared) return;
        var missing = Array.from(history.trackIds).filter(function (id) {
          return !shared.has(id);
        });
        if (missing.length) return exchangeDjHistory(history, missing);
      })
      .catch(function () {})
      .then(function () {
        if (djHistorySyncing === history) djHistorySyncing = null;
      });
  }
  function rememberDjPlayback() {
    if (!djContinuousMode || !currentTrack || !currentTrack.id) return;
    var room = window.personalMusicMultiroom;
    if (room && room.isFollower()) return;
    var history = currentDjHistory(),
      id = String(currentTrack.id);
    if (history.trackIds.has(id)) return;
    history.trackIds.add(id);
    saveDjHistory(history);
    exchangeDjHistory(history, [id]).catch(function () {});
  }
  function stopLightDj() {
    djContinuousMode = false;
    roomDjNext = null;
    djTambo.picks = 0;
    if (el.npShuffle) el.npShuffle.disabled = queue.length < 2;
  }
  function finishLightDj() {
    finishPlayLog();
    stopLightDj();
    stopLyricsAnimation();
    playbackStopped = true;
    localPlaybackClaimed = false;
    el.npPlayer.classList.remove('is-playing');
    var room = window.personalMusicMultiroom;
    if (!room || !room.isLeader() || !room.control('stop')) reportPlayback('stopped');
  }
  // Separación por artista (añadida 2026-11-25, DJ Tambo): el DJ evita repetir artista en las últimas
  // DJ_ARTIST_GAP canciones. "06. Canserbero", "Canserbero ft X" y "Canserbero & Y" cuentan como el mismo.
  // Si no queda ninguna candidata con artista distinto, se ignora la regla (nunca deja al DJ sin canción).
  var DJ_ARTIST_GAP = 6;
  function djArtistKey(track) {
    var name = String((track && track.artist) || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/^\s*\d+\s*[.)-]\s*/, '');
    name = name.split(/\s+(?:ft\.?|feat\.?|featuring|con|y|and|x|vs\.?)\s+|\s*[&,/;]\s*/)[0] || '';
    return name.replace(/[^a-z0-9]+/g, ' ').trim();
  }
  function djRecentArtists(tracks, history) {
    var byId = {},
      recent = new Set();
    tracks.forEach(function (track) {
      byId[String(track.id)] = track;
    });
    var ids = Array.from(history.trackIds).slice(-DJ_ARTIST_GAP);
    if (currentTrack && currentTrack.id) ids.push(String(currentTrack.id));
    ids.forEach(function (id) {
      var key = djArtistKey(byId[id] || (currentTrack && String(currentTrack.id) === id ? currentTrack : null));
      if (key) recent.add(key);
    });
    return recent;
  }
  function selectDjTrack(reserve) {
    var tracks = djPlayableTracks(),
      history = currentDjHistory();
    var candidates = tracks.filter(function (track) {
      return !history.trackIds.has(String(track.id));
    });
    var currentId = String((currentTrack && currentTrack.id) || '');
    if (candidates.length > 1)
      candidates = candidates.filter(function (track) {
        return String(track.id) !== currentId;
      });
    var recentArtists = djRecentArtists(tracks, history),
      varied = candidates.filter(function (track) {
        return !recentArtists.has(djArtistKey(track));
      });
    if (varied.length) candidates = varied;
    var planned =
      roomDjNext && roomDjNext.from === currentTrack && roomDjNext.day === history.day
        ? candidates.find(function (track) {
            return String(track.id) === roomDjNext.id;
          })
        : null;
    var injected = !planned ? djTamboInject(candidates) : null;
    var selected = planned || injected || (candidates.length ? djTamboWeightedPick(candidates) : null);
    roomDjNext =
      reserve && selected ? { from: currentTrack, day: history.day, id: String(selected.id) } : null;
    return { track: selected, hasTracks: tracks.length > 0 };
  }
  function playNextLightDj(preferVideo) {
    if (!auth) return false;
    var room = window.personalMusicMultiroom;
    if (room && room.isFollower()) {
      el.ndPlaybackNote.style.display = '';
      el.ndPlaybackNote.textContent = 'Inicia el DJ desde el equipo que coordina la sala.';
      return false;
    }
    syncDjHistory();
    djTambo.picks += 1;
    var choice = selectDjTrack(false),
      selected = choice.track;
    if (!selected) {
      el.ndPlaybackNote.style.display = '';
      el.ndPlaybackNote.textContent = choice.hasTracks
        ? 'El DJ ya reprodujo todas las canciones disponibles hoy. Se reinicia a medianoche.'
        : 'No hay canciones disponibles para el DJ con tus exclusiones actuales.';
      return false;
    }
    djContinuousMode = true;
    playbackStopped = false;
    var network = mobileVideoNetwork();
    var continueVideo =
      !!preferVideo &&
      network !== 'cellular' &&
      network !== 'unknown' &&
      videoAssignmentForTrack(selected).clips.length > 0;
    playTrack([selected], 0, false, continueVideo, { shuffle: false, dj: true });
    shufflePreference = true;
    shuffleEnabled = true;
    try {
      localStorage.setItem('personalMusicShufflePreferenceV2', 'true');
    } catch (_) {}
    if (el.npShuffle) el.npShuffle.disabled = false;
    setShuffleVisual();
    el.ndPlaybackNote.style.display = '';
    el.ndPlaybackNote.textContent = 'DJ Tambo activo · sin repetir las canciones de hoy.';
    if ('mediaSession' in navigator)
      try {
        navigator.mediaSession.setActionHandler('nexttrack', function () {
          if (djContinuousMode) playNextLightDj(false);
        });
      } catch (_) {}
    if (continueVideo && !playAssociatedVideo(true)) {
      var playback = el.ndAudio.play();
      if (playback && playback.catch)
        playback.catch(function () {
          el.ndPlaybackNote.textContent = 'Toca ▶ para iniciar el audio.';
        });
    }
    return true;
  }
  function startLightDj() {
    // Arreglo 2026-11-27: con una sesión guardada, el DJ suena con este mismo toque aunque la conexión
    // con Navidrome se esté recuperando; solo pide contraseña si no hay sesión guardada.
    var saved = !auth && !sessionWasRejected && savedSession();
    if (saved) {
      serverOrigin = saved.serverOrigin;
      username = saved.username;
      auth = saved.auth;
      if (!sessionRetryTimer) restoreSession();
    }
    if (!auth) {
      stopLightDj();
      el.ndDialog.showModal();
      setStatus('Conecta con Navidrome para iniciar el modo DJ.', true);
      el.ndPassword.focus();
      return false;
    }
    return playNextLightDj(false);
  }
  function installLightDj() {
    if (!el.npPlayer || el.npPlayer.dataset.lightDjReady) return;
    el.npPlayer.dataset.lightDjReady = 'true';
    if (el.brandRandomPlay) el.brandRandomPlay.onclick = startLightDj;
    syncDjHistory();
    loadDjTambo();
    window.addEventListener('focus', syncDjHistory);
    window.addEventListener('focus', loadDjTambo);
    window.addEventListener('online', syncDjHistory);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) syncDjHistory();
    });
    setInterval(function () {
      if (auth && !document.hidden) syncDjHistory();
    }, 15000);
    setInterval(loadDjTambo, 1800000);
    var normalAudioEnded = el.ndAudio.onended;
    el.ndAudio.onended = function (event) {
      var room = window.personalMusicMultiroom;
      if (!djContinuousMode || (room && room.isFollower()))
        return normalAudioEnded && normalAudioEnded.call(this, event);
      suppressPauseReport = true;
      if (!playNextLightDj(false)) finishLightDj();
      setTimeout(function () {
        suppressPauseReport = false;
      }, 900);
    };
    var normalVideoEnded = el.npVideoElement.onended;
    el.npVideoElement.onended = function (event) {
      if (!djContinuousMode) return normalVideoEnded && normalVideoEnded.call(this, event);
      trackVideoListenProgress(true);
      closeVideoForTrackTransition();
      if (!playNextLightDj(true)) finishLightDj();
    };
    var normalStop = el.npStop.onclick;
    el.npStop.onclick = function (event) {
      stopLightDj();
      return normalStop && normalStop.call(this, event);
    };
    var normalNext = el.npNext.onclick;
    el.npNext.onclick = function (event) {
      if (djContinuousMode) return playNextLightDj(false);
      return normalNext && normalNext.call(this, event);
    };
  }
