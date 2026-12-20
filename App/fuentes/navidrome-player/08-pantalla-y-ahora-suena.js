  function clearChildren(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }
  function displayedCatalogSong() {
    var track = displayTrack || currentTrack,
      all = catalogSongs();
    if (!track) return null;
    var key = String(track.catalogKey || currentCatalogKey || '');
    return (
      all.find(function (song) {
        return key && String(song.key) === key;
      }) ||
      all.find(function (song) {
        return track.id && String(song.navidromeId || '') === String(track.id);
      }) ||
      all.find(function (song) {
        return norm(song.title) === norm(track.title) && norm(song.artist) === norm(track.artist);
      }) ||
      null
    );
  }
  function activeTrackInfo() {
    var track = displayTrack || currentTrack,
      song = displayedCatalogSong();
    if (!track && !song) return null;
    return {
      id: String((track && track.id) || (song && song.navidromeId) || ''),
      key: String(
        (song && song.key) ||
          (track && track.catalogKey) ||
          (!remoteDisplayMode ? currentCatalogKey : '') ||
          '',
      ),
      title: String((track && track.title) || (song && song.title) || ''),
      artist: String((track && track.artist) || (song && song.artist) || ''),
      album: String((track && track.album) || (song && song.album) || ''),
      remote: !!remoteDisplayMode,
    };
  }
  function refreshActiveFavorite() {
    var info = activeTrackInfo();
    if (!info) {
      setPlayerFavoriteVisual(false);
      return;
    }
    if (info.key) {
      window.dispatchEvent(new CustomEvent('personal-music-track', { detail: { key: info.key } }));
      return;
    }
    if (info.id && auth)
      api('getSong', { id: info.id })
        .then(function (response) {
          var current = activeTrackInfo();
          if (current && String(current.id) === String(info.id))
            setPlayerFavoriteVisual(!!(response.song && response.song.starred));
        })
        .catch(function () {});
  }
  function openDisplayedMetadata(kind) {
    var track = displayTrack || currentTrack,
      song = displayedCatalogSong(),
      bridge = window.__musicCatalogBridge;
    if (!track || !bridge) {
      if (bridge && bridge.notify) bridge.notify('Selecciona una canción de la biblioteca.');
      return;
    }
    if (kind === 'song' && song && bridge.openSongEditor) return bridge.openSongEditor(song);
    if (kind === 'artist' && bridge.openArtistInfo) {
      var artist = String(track.artist || (song && song.artist) || '').trim();
      if (artist) return bridge.openArtistInfo(artist);
    }
    if (kind === 'album' && song && bridge.openAlbumInfo) return bridge.openAlbumInfo(song);
    if (bridge.notify)
      bridge.notify(
        kind === 'album'
          ? 'No se pudo asociar este álbum con el catálogo.'
          : 'No se pudo asociar esta canción con el catálogo.',
      );
  }
  function setTrackLabels(title, artist, album) {
    title = String(title || 'Nada reproduciéndose');
    artist = String(artist || '');
    album = String(album || '');
    el.ndNowTitle.textContent = title;
    el.ndNowArtist.textContent = artist;
    el.ndNowAlbum.textContent = album;
    el.ndNowArtist.hidden = !artist;
    el.ndNowAlbum.hidden = !album;
    el.npTrackSeparator.hidden = !(artist && album);
    el.ndNowTitle.disabled = !displayTrack && !currentTrack && !radioPlayback;
    el.ndNowArtist.disabled = !artist;
    el.ndNowAlbum.disabled = !album;
  }
  function setRemoteControls(disabled) {
    [
      'npPrev',
      'npPlay',
      'npPause',
      'npStop',
      'npNext',
      'npRepeat',
      'npShuffle',
      'npAddPlaylist',
      'npStar',
      'npSeek',
    ].forEach(function (id) {
      if (el[id]) el[id].disabled = !!disabled;
    });
  }
  function setLiveStatus(state, name) {
    if (!el.npLiveNowPlaying) return;
    var prefix =
      state === 'stopped'
        ? 'Detenido en '
        : state === 'paused'
          ? 'En pausa en '
          : state === 'starting'
            ? 'Iniciando en '
            : 'Reproduciendo en ';
    el.npLiveNowPlaying.textContent = prefix + (name || 'equipo desconocido');
    updatePlaybackHereToggle();
  }
  function remotePositionNow() {
    if (!remoteHasPosition) return NaN;
    return (
      remotePlaybackPositionMs +
      (remotePlaybackState === 'playing'
        ? Math.max(0, Date.now() - remotePlaybackSyncAt) * remotePlaybackRate
        : 0)
    );
  }
  function updateRemoteProgress() {
    if (!remoteDisplayMode || !displayTrack) return;
    var pos = remotePositionNow(),
      duration = trackDurationSeconds(displayTrack),
      seconds = Number.isFinite(pos) ? pos / 1000 : NaN;
    el.npElapsed.textContent = Number.isFinite(seconds) ? formatDuration(seconds) || '00:00' : '--:--';
    el.npDuration.textContent = Number.isFinite(seconds) ? formatRemaining(duration, seconds) : '--:--';
    el.npTime.textContent = Number.isFinite(seconds) ? formatDuration(seconds) || '00:00' : '--:--';
    el.npSeek.value =
      Number.isFinite(pos) && duration
        ? String(Math.max(0, Math.min(1000, Math.round((pos / (duration * 1000)) * 1000))))
        : '0';
  }
  function currentDisplayPositionMs() {
    return remoteDisplayMode ? remotePositionNow() : Number(el.ndAudio.currentTime || 0) * 1000;
  }
  function setArtwork(track) {
    if (!el.npArtwork || !el.npArtworkPlaceholder) return;
    var candidates = [];
    if (track) {
      candidates.push(track.artwork, track.albumArt, track.navidromeCoverArt, track.coverArt);
      var key = track.catalogKey || currentCatalogKey;
      if (key) {
        var song = catalogSongs().find(function (x) {
          return String(x.key) === String(key);
        });
        if (song) candidates.push(song.artwork, song.navidromeCoverArt, song.coverArt);
      }
    }
    var usable = candidates.filter(function (x) {
        return typeof x === 'string' && x.trim();
      }),
      raw =
        usable.find(function (x) {
          return /^(https?:|data:|blob:|\/|\.\.?\/)/i.test(x);
        }) || '',
      coverId = usable.find(function (x) {
        return !/^(https?:|data:|blob:|\/|\.\.?\/)/i.test(x);
      });
    if (!raw && coverId && auth) raw = coverUrl(coverId, 1000);
    if (raw) {
      el.npArtwork.onload = function () {
        el.npArtwork.hidden = false;
        el.npArtworkPlaceholder.hidden = true;
      };
      el.npArtwork.onerror = function () {
        el.npArtwork.hidden = true;
        el.npArtworkPlaceholder.hidden = false;
      };
      el.npArtwork.hidden = false;
      el.npArtworkPlaceholder.hidden = true;
      el.npArtwork.src = raw;
    } else {
      el.npArtwork.removeAttribute('src');
      el.npArtwork.hidden = true;
      el.npArtworkPlaceholder.hidden = false;
    }
  }
  function updateTasteButton() {
    if (!el.npTaste) return;
    var song = displayedCatalogSong(),
      excluded = !!(song && song.excludeFromTaste);
    el.npTaste.disabled = !song;
    el.npTaste.classList.toggle('is-excluded', excluded);
    el.npTaste.setAttribute('aria-pressed', String(excluded));
    el.npTaste.setAttribute('aria-label', excluded ? 'Incluir en Shuffle y DJ' : 'Excluir de Shuffle y DJ');
    el.npTaste.title = excluded ? 'Incluir en Shuffle y DJ' : 'Excluir de Shuffle y DJ';
  }
  function advanceAfterTasteExclusion() {
    if (remoteDisplayMode) {
      var mr = window.personalMusicMultiroom;
      if (mr && mr.controlRemote)
        return mr.controlRemote('next').catch(function () {
          return false;
        });
      return Promise.resolve(false);
    }
    if (el.npNext && !el.npNext.disabled) {
      el.npNext.click();
      return Promise.resolve(true);
    }
    return Promise.resolve(false);
  }
  function toggleCurrentTaste() {
    var song = displayedCatalogSong();
    if (!song) return;
    song.excludeFromTaste = !song.excludeFromTaste;
    persistCatalog();
    updateTasteButton();
    window.dispatchEvent(
      new CustomEvent('personal-music-taste-change', {
        detail: { key: String(song.key), excluded: !!song.excludeFromTaste },
      }),
    );
  }
  function setPlayerFavoriteVisual(value) {
    if (!el.npStar) return;
    var active = !!value;
    el.npStar.textContent = active ? '♥' : '♡';
    el.npStar.classList.toggle('is-favorite', active);
    el.npStar.setAttribute('aria-pressed', String(active));
    el.npStar.setAttribute('aria-label', active ? 'Quitar de favoritos' : 'Añadir a favoritos');
    el.npStar.title = active ? 'Quitar de favoritos' : 'Añadir a favoritos';
  }
  function setRepeatVisual() {
    if (!el.npRepeat) return;
    var labels = ['Repetición desactivada', 'Repetir una canción', 'Repetir lista'];
    el.npRepeat.setAttribute('aria-label', labels[repeatMode]);
    el.npRepeat.title =
      labels[repeatMode] +
      (repeatMode === 0
        ? ' · clic para repetir una canción'
        : repeatMode === 1
          ? ' · clic para repetir lista'
          : ' · clic para desactivar');
    el.npRepeat.setAttribute('aria-pressed', String(repeatMode !== 0));
    el.npRepeat.classList.toggle('is-active', repeatMode !== 0);
    el.npRepeatOne.hidden = repeatMode !== 1;
    el.npRepeat.dataset.mode = String(repeatMode);
  }
  function cycleRepeat() {
    repeatMode = (repeatMode + 1) % 3;
    setRepeatVisual();
  }
  function setRemotePlayback(item) {
    var changed =
      !displayTrack ||
      String(displayTrack.id) !== String(item.id) ||
      String(displayTrack.deviceId || '') !== String(item.deviceId || '');
    remoteDisplayMode = true;
    remotePlayback = item;
    remotePlaybackState = item.state || 'playing';
    remotePlaybackRate = Number(item.playbackRate) || 1;
    remotePlaybackSyncAt = Date.now();
    var p = Number(item.positionMs);
    remoteHasPosition =
      item.positionMs !== undefined &&
      item.positionMs !== null &&
      item.positionMs !== '' &&
      Number.isFinite(p);
    remotePlaybackPositionMs = remoteHasPosition ? Math.max(0, p) : 0;
    displayTrack = item;
    updateTasteButton();
    setTrackLabels(
      item.title || 'Canción sin título',
      item.artist || 'Artista desconocido',
      item.album || '',
    );
    setArtwork(item);
    if (changed) loadLyrics(item);
    setRemoteControls(false);
    var activeInfo = activeTrackInfo();
    if (el.npAddPlaylist) el.npAddPlaylist.disabled = !(activeInfo && (activeInfo.key || activeInfo.id));
    if (el.npStar) el.npStar.disabled = !(activeInfo && (activeInfo.key || activeInfo.id));
    if (changed) refreshActiveFavorite();
    if (Number.isFinite(Number(item.repeatMode)) && el.npRepeat) {
      var mode = Math.max(0, Math.min(2, Number(item.repeatMode)));
      el.npRepeat.dataset.mode = String(mode);
      el.npRepeat.setAttribute('aria-pressed', String(mode !== 0));
      el.npRepeat.classList.toggle('is-active', mode !== 0);
      el.npRepeatOne.hidden = mode !== 1;
    }
    if (item.shuffleEnabled !== undefined && el.npShuffle) {
      el.npShuffle.classList.toggle('is-active', !!item.shuffleEnabled);
      el.npShuffle.setAttribute('aria-pressed', String(!!item.shuffleEnabled));
    }
    el.npPlayer.classList.toggle('is-playing', remotePlaybackState === 'playing');
    el.ndPlaybackNote.textContent = '';
    el.ndPlaybackNote.style.display = 'none';
    updateRemoteProgress();
    updateSyncedLyrics();
  }
  function clearRemoteDisplay() {
    remoteDisplayMode = false;
    remotePlayback = null;
    remoteHasPosition = false;
    if (currentTrack) {
      setCurrentDisplay(currentTrack);
      setLiveStatus(el.ndAudio && !el.ndAudio.paused ? 'playing' : 'paused', deviceName);
      if (el.ndAudio && el.ndAudio.paused)
        el.ndPlaybackNote.textContent = 'Canción lista para continuar en este equipo.';
      updateProgress();
      return;
    }
    displayTrack = null;
    updateTasteButton();
    currentCatalogKey = '';
    setArtwork(null);
    setRemoteControls(true);
    setPlayerFavoriteVisual(false);
    setTrackLabels('Nada reproduciéndose', 'Esperando una canción en Navidrome', '');
    el.npSeek.value = '0';
    el.npElapsed.textContent = '00:00';
    el.npDuration.textContent = '00:00';
    el.npTime.textContent = '00:00';
    el.npPlayer.classList.remove('is-playing');
    clearChildren(el.npLyrics);
    el.npLyrics.textContent = 'Selecciona una canción para ver su letra.';
    el.ndPlaybackNote.style.display = '';
    el.ndPlaybackNote.textContent = 'No hay reproducción activa en Navidrome.';
    if (el.npLiveNowPlaying) el.npLiveNowPlaying.textContent = 'Sin reproducción activa en Navidrome.';
  }
  function isLocalPlayback(item) {
    if (!currentTrack || String(currentTrack.id) !== String(item.id)) return false;
    var sameClient = String(item.playerName || '').toLowerCase() === String(deviceName || '').toLowerCase();
    return sameClient || (!el.ndAudio.paused && item.state !== 'paused');
  }
  function localMultiroomPlayback() {
    var mr = window.personalMusicMultiroom;
    if (!mr) return false;
    try {
      return !!((mr.isLeader && mr.isLeader()) || (mr.isFollower && mr.isFollower()));
    } catch (_) {
      return false;
    }
  }
  function tasteExcludedKeys() {
    return new Set(
      catalogSongs()
        .filter(function (song) {
          return song && song.excludeFromTaste === true;
        })
        .map(function (song) {
          return String(song.key);
        }),
    );
  }
  function updatePlaybackHereToggle() {
    if (!el.npPlayHere) return;
    var local = !!(currentTrack && !remoteDisplayMode && !playbackStopped),
      remote = !!(remoteDisplayMode && remotePlayback && remotePlayback.id),
      group = window.personalMusicMultiroom,
      roomActive = !!(group && group.isRoomActive && group.isRoomActive());
    el.npPlayHere.checked = local;
    el.npPlayHere.disabled = local || !auth || !remote || roomActive;
    el.npPlayHere.title = roomActive
      ? 'Multiroom está activo; cambia la salida desde su sala.'
      : local
        ? 'La reproducción ya está en este equipo.'
        : remote
          ? 'Iniciar esta canción en este equipo'
          : 'No hay otra reproducción activa para transferir.';
  }
  function switchPlaybackHere() {
    var group = window.personalMusicMultiroom;
    if (group && group.isRoomActive && group.isRoomActive())
      return Promise.reject(
        Error('Multiroom está activo. Desconéctalo desde su controlador antes de cambiar la salida.'),
      );
    if (!auth || !remoteDisplayMode || !remotePlayback || !remotePlayback.id)
      return Promise.reject(Error('No hay una reproducción remota disponible.'));
    if (!group || typeof group.stopRemoteForHandoff !== 'function')
      return Promise.reject(
        Error('No se pudo verificar la detención del otro equipo; no se iniciará audio aquí.'),
      );
    var position = Math.max(0, Number(currentDisplayPositionMs()) || 0),
      handoffAt = Date.now(),
      advance = remotePlaybackState === 'playing',
      song = displayedCatalogSong(),
      remote = Object.assign(
        {},
        remotePlayback,
        song
          ? { catalogKey: String(song.key), catalogLyrics: !!song.lyrics || song.lyricsDetected === true }
          : {},
      ),
      snapshot = Object.assign({}, remote, { positionMs: position, state: remotePlaybackState }),
      tracks = catalogSongs()
        .map(function (item) {
          var found = directTrackByKey[String(item.key)] || (item.navidromeId ? fromCatalog(item) : null);
          return found
            ? Object.assign({}, found, {
                catalogKey: item.key,
                catalogLyrics: !!item.lyrics || item.lyricsDetected === true,
              })
            : null;
        })
        .filter(Boolean),
      index = tracks.findIndex(function (item) {
        return String(item.id) === String(remote.id);
      });
    if (index < 0) {
      tracks.push(linkTrackToCatalog(remote));
      index = tracks.length - 1;
    }
    var audio = el.ndAudio,
      wasMuted = !!audio.muted;
    audio.muted = true;
    el.ndPlaybackNote.textContent =
      'Preparando este equipo; el audio se activará cuando el anterior confirme que se detuvo.';
    var started;
    try {
      started = playTrack(tracks, index, false, false, {
        shuffle: shufflePreference,
        startPositionMs: position,
        handoffAt: handoffAt,
        advanceHandoff: advance,
        suppressRemoteStop: true,
        propagatePlayFailure: true,
      });
    } catch (error) {
      audio.muted = wasMuted;
      return Promise.reject(error);
    }
    updatePlaybackHereToggle();
    return Promise.resolve(started)
      .then(function () {
        if (audio.paused) throw new Error('Este navegador no inició el audio local.');
        return group.stopRemoteForHandoff(snapshot);
      })
      .then(function () {
        if (!currentTrack || String(currentTrack.id) !== String(remote.id))
          throw new Error('La canción cambió durante la transferencia.');
        audio.muted = wasMuted;
        el.ndPlaybackNote.textContent = '';
        updatePlaybackHereToggle();
        return true;
      })
      .catch(function (error) {
        try {
          audio.pause();
          audio.muted = wasMuted;
          reportPlayback('stopped');
          audio.removeAttribute('src');
          audio.load();
        } catch (_) {}
        playbackStopped = true;
        localPlaybackClaimed = false;
        currentTrack = null;
        queue = [];
        normalQueue = [];
        queueIndex = -1;
        currentCatalogKey = '';
        remoteDisplayMode = false;
        remotePlayback = null;
        setRemotePlayback(snapshot);
        setLiveStatus(snapshot.state, snapshot.playerName || 'el equipo anterior');
        el.ndPlaybackNote.textContent =
          'Transferencia cancelada para evitar dos audios: ' + String((error && error.message) || error);
        updatePlaybackHereToggle();
        throw error;
      });
  }
  function playRandomFromCurrentQueue() {
    var excluded = tasteExcludedKeys();
    function eligible(track) {
      return track && !excluded.has(String(track.catalogKey || ''));
    }
    for (var i = Math.max(0, queueIndex + 1); i < queue.length; i++) {
      if (!eligible(queue[i])) continue;
      playTrack(queue, i, true, false, { shuffle: true });
      return true;
    }
    if (repeatMode === 2) {
      for (var j = 0; j < queue.length; j++) {
        if (!eligible(queue[j])) continue;
        playTrack(queue, j, true, false, { shuffle: true });
        return true;
      }
    }
    el.ndPlaybackNote.textContent = 'No quedan canciones en esta cola aleatoria.';
    return false;
  }
  function renderNowPlaying(entries) {
    if (!el.npLiveNowPlaying) return;
    if (radioPlayback) {
      setLiveStatus(el.ndAudio.paused ? 'paused' : 'playing', deviceName);
      return;
    }
    if (currentTrack && localMultiroomPlayback()) {
      if (remoteDisplayMode || displayTrack !== currentTrack) setCurrentDisplay(currentTrack);
      remoteDisplayMode = false;
      remotePlayback = null;
      remoteHasPosition = false;
      setRemoteControls(false);
      setLiveStatus(el.ndAudio.paused ? 'paused' : 'playing', deviceName);
      updateProgress();
      return;
    }
    if (currentTrack && !el.ndAudio.paused && !el.ndAudio.ended) {
      if (remoteDisplayMode || displayTrack !== currentTrack) setCurrentDisplay(currentTrack);
      remoteDisplayMode = false;
      remotePlayback = null;
      remoteHasPosition = false;
      setRemoteControls(false);
      setLiveStatus('playing', deviceName);
      updateProgress();
      return;
    }
    if (remoteDeviceStateReady) {
      if (remoteDeviceSnapshot) {
        setRemotePlayback(remoteDeviceSnapshot);
        setLiveStatus(remotePlaybackState, remoteDeviceSnapshot.playerName || 'equipo desconocido');
      } else if (currentTrack) {
        if (remoteDisplayMode) clearRemoteDisplay();
        else {
          if (displayTrack !== currentTrack) setCurrentDisplay(currentTrack);
          setLiveStatus(el.ndAudio.paused ? 'paused' : 'starting', deviceName);
          updateProgress();
        }
      } else if (remoteDisplayMode) clearRemoteDisplay();
      else el.npLiveNowPlaying.textContent = 'Sin reproducción activa.';
      return;
    }
    var visible = (entries || []).filter(function (item) {
      return item && item.state !== 'stopped';
    });
    visible.sort(function (a, b) {
      var rank = { playing: 4, starting: 3, paused: 2 };
      var d = (rank[b.state] || 1) - (rank[a.state] || 1);
      if (d) return d;
      return Number(a.minutesAgo || 0) - Number(b.minutesAgo || 0);
    });
    var item = visible[0];
    if (!item) {
      if (remoteDisplayMode) clearRemoteDisplay();
      else if (currentTrack) {
        if (displayTrack !== currentTrack) setCurrentDisplay(currentTrack);
        setLiveStatus(el.ndAudio.paused ? 'paused' : 'playing', deviceName);
        updateProgress();
      } else el.npLiveNowPlaying.textContent = 'Sin reproducción activa.';
      return;
    }
    if (isLocalPlayback(item)) {
      if (remoteDisplayMode || displayTrack !== currentTrack) setCurrentDisplay(currentTrack);
      remoteDisplayMode = false;
      remotePlayback = null;
      remoteHasPosition = false;
      setRemoteControls(false);
      var state = el.ndAudio.paused ? (item.state === 'paused' ? 'paused' : 'starting') : 'playing';
      setLiveStatus(state, deviceName || item.playerName);
      updateProgress();
      return;
    }
    setRemotePlayback(item);
    setLiveStatus(remotePlaybackState, item.playerName || 'equipo desconocido');
  }
  function receiveDevicePlaybackState(event) {
    var detail = event.detail || {},
      all = Array.isArray(detail.devices) ? detail.devices : [],
      selfId = String(detail.deviceId || ''),
      candidates = all.filter(function (d) {
        return (
          d &&
          d.deviceId !== selfId &&
          d.online &&
          d.playbackActive === true &&
          d.trackInfo &&
          d.trackInfo.id &&
          ['playing', 'paused', 'starting'].indexOf(d.playState) >= 0
        );
      });
    var shown = remoteDisplayMode && displayTrack ? displayTrack : null;
    candidates.sort(function (a, b) {
      var ai = a.trackInfo || {},
        bi = b.trackInfo || {},
        sameA = shown && String(ai.id) === String(shown.id),
        sameB = shown && String(bi.id) === String(shown.id),
        sameDiff = Number(sameB) - Number(sameA);
      if (sameDiff) return sameDiff;
      var rank = { playing: 3, starting: 2, paused: 1 },
        stateDiff = (rank[b.playState] || 0) - (rank[a.playState] || 0);
      return stateDiff || Number(b.lastSeen || 0) - Number(a.lastSeen || 0);
    });
    var d = candidates[0];
    remoteDeviceSnapshot = d
      ? Object.assign({}, d.trackInfo, {
          state: d.playState,
          positionMs: Number(d.positionMs) || 0,
          playerName: d.name || d.customName || 'equipo',
          deviceId: d.deviceId,
          repeatMode: d.repeatMode,
          shuffleEnabled: d.shuffleEnabled,
          lastSeen: d.lastSeen,
        })
      : null;
    remoteDeviceStateReady = true;
    renderNowPlaying([]);
  }
  window.addEventListener('personal-music-devices-state', receiveDevicePlaybackState);
  function refreshNowPlaying() {
    if (!auth || nowPlayingBusy || !el.npLiveNowPlaying) return;
    nowPlayingBusy = true;
    api('getNowPlaying', {})
      .then(function (r) {
        var data = (r.nowPlaying && r.nowPlaying.entry) || [];
        if (!Array.isArray(data)) data = data ? [data] : [];
        renderNowPlaying(data);
      })
      .catch(function () {
        if (!radioPlayback) el.npLiveNowPlaying.textContent = 'No se pudo consultar el estado en vivo.';
      })
      .finally(function () {
        nowPlayingBusy = false;
      });
  }
  function startNowPlayingPolling() {
    stopNowPlayingPolling();
    refreshNowPlaying();
    nowPlayingTimer = setInterval(refreshNowPlaying, 1800);
    remoteUiTimer = setInterval(function () {
      if (remoteDisplayMode) {
        updateRemoteProgress();
        updateSyncedLyrics();
        syncLyricsAnimation();
      }
      updatePlaybackHereToggle();
    }, 300);
  }
  function stopNowPlayingPolling() {
    if (nowPlayingTimer) {
      clearInterval(nowPlayingTimer);
      nowPlayingTimer = 0;
    }
    if (remoteUiTimer) {
      clearInterval(remoteUiTimer);
      remoteUiTimer = 0;
    }
    nowPlayingBusy = false;
    if (el.npLiveNowPlaying)
      el.npLiveNowPlaying.textContent = 'Conecta Navidrome para consultar la reproducción en vivo.';
  }
  function fallbackNowPlaying(state) {
    if (!currentTrack || !auth || (state !== 'playing' && state !== 'starting')) return;
    api('scrobble', { id: currentTrack.id, submission: 'false', time: Date.now() }).catch(function () {});
  }
  function reportPlayback(state, keepalive) {
    if (window.personalMusicMultiroom && window.personalMusicMultiroom.isFollower()) return;
    if (!currentTrack || !currentTrack.id || !auth) return;
    var params = {
      mediaId: currentTrack.id,
      mediaType: 'song',
      positionMs: Math.max(0, Math.floor(Number(el.ndAudio.currentTime || 0) * 1000)),
      state: state,
      playbackRate: 1,
      ignoreScrobble: 'true',
    };
    if (keepalive) {
      fetch(apiUrl('reportPlayback', params), { cache: 'no-store', keepalive: true }).catch(function () {});
      return;
    }
    if (playbackReportSupported === false) {
      fallbackNowPlaying(state);
      return;
    }
    api('reportPlayback', params)
      .then(function () {
        playbackReportSupported = true;
      })
      .catch(function () {
        playbackReportSupported = false;
        fallbackNowPlaying(state);
      });
  }
