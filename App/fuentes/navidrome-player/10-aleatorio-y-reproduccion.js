  function shuffleArray(items) {
    for (var i = items.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1)),
        x = items[i];
      items[i] = items[j];
      items[j] = x;
    }
    return items;
  }
  function balancedShuffle(items) {
    var total = items.length,
      groups = {},
      scheduled = [];
    items.forEach(function (track) {
      var artist = norm((track && track.artist) || 'Artista desconocido') || 'artista desconocido';
      (groups[artist] || (groups[artist] = [])).push(track);
    });
    Object.keys(groups).forEach(function (artist) {
      var group = shuffleArray(groups[artist]),
        spacing = total / group.length,
        phase = Math.random() * spacing,
        jitter = Math.min(0.8, spacing * 0.15);
      group.forEach(function (track, index) {
        scheduled.push({
          track: track,
          artist: artist,
          score: phase + index * spacing + (Math.random() - 0.5) * jitter,
        });
      });
    });
    scheduled.sort(function (a, b) {
      return a.score - b.score;
    });
    for (var i = 1; i < scheduled.length; i++) {
      if (scheduled[i - 1].artist !== scheduled[i].artist) continue;
      var swap = i + 1;
      while (swap < scheduled.length && scheduled[swap].artist === scheduled[i].artist) swap++;
      if (swap < scheduled.length) {
        var tmp = scheduled[i];
        scheduled[i] = scheduled[swap];
        scheduled[swap] = tmp;
      }
    }
    return scheduled.map(function (item) {
      return item.track;
    });
  }
  function setShuffleVisual() {
    if (!el.npShuffle) return;
    el.npShuffle.classList.toggle('is-active', shuffleEnabled);
    el.npShuffle.setAttribute('aria-pressed', String(shuffleEnabled));
  }
  function toggleShuffle() {
    if (queue.length < 2) return;
    shufflePreference = !shufflePreference;
    shuffleEnabled = shufflePreference;
    try {
      localStorage.setItem('personalMusicShufflePreferenceV2', String(shufflePreference));
    } catch (_) {}
    var currentId = currentTrack && currentTrack.id,
      idx = normalQueue.findIndex(function (t) {
        return String(t.id) === String(currentId);
      }),
      current = idx >= 0 ? normalQueue[idx] : currentTrack;
    if (shuffleEnabled) {
      var excluded = tasteExcludedKeys(),
        after = normalQueue.filter(function (t) {
          return (
            (!current || String(t.id) !== String(current.id)) && !excluded.has(String(t.catalogKey || ''))
          );
        });
      after = balancedShuffle(after);
      if (queuedNextTrack) {
        after = after.filter(function (t) {
          return String(t.id) !== String(queuedNextTrack.id);
        });
        after.unshift(queuedNextTrack);
      }
      queue = current ? [current].concat(after) : after;
      queueIndex = 0;
    } else {
      queue = normalQueue.slice();
      queueIndex = idx >= 0 ? idx : 0;
    }
    setShuffleVisual();
  }
  function setCurrentDisplay(t) {
    displayTrack = t;
    updateTasteButton();
    setArtwork(t);
    remotePlayback = null;
    remoteDisplayMode = false;
    remoteHasPosition = false;
    setRemoteControls(false);
    el.ndPlaybackNote.style.display = '';
    setTrackLabels(t.title || 'Canción sin título', t.artist || 'Artista desconocido', t.album || '');
    el.npLyrics.textContent = 'Buscando letra…';
    lyricsLines = [];
    activeLyricIndex = -1;
    loadLyrics(t);
    el.ndPlaybackNote.textContent = 'Conectando con Navidrome…';
    el.npPlayer.classList.remove('is-playing');
    updateProgress();
  }
  function playTrack(list, index, preserveQueue, deferAudio, options) {
    if (modoControlActivo() && abrirSelectorDeDestino(list, index)) return;
    if (options && options.source === 'offline') {
      remoteDisplayMode = false;
      remotePlayback = null;
      remoteHasPosition = false;
    }
    if (
      !(options && options.source === 'offline') &&
      !multiroomApplyingCommand &&
      window.personalMusicMultiroom &&
      window.personalMusicMultiroom.interceptTrackSelection(list, index, preserveQueue, options)
    )
      return;
    if (!multiroomApplyingCommand && remoteDisplayMode && remotePlayback) {
      var remoteController = window.personalMusicMultiroom && window.personalMusicMultiroom.controlRemote,
        previousRemote = remotePlayback,
        previousPosition = currentDisplayPositionMs();
      if (!(options && options.suppressRemoteStop) && remoteController)
        remoteController('stop', previousPosition, null, String(previousRemote.deviceId || '')).catch(
          function (error) {
            el.ndPlaybackNote.textContent =
              'No se pudo detener en ' +
              String(previousRemote.playerName || 'el otro equipo') +
              ': ' +
              String((error && error.message) || error);
          },
        );
      clearRemoteDisplay();
    }
    if (djContinuousMode && !(options && options.dj)) stopLightDj();
    radioPlayback = false;
    if (!preserveQueue) {
      queuedNextTrack = null;
      var original = list.slice(),
        requestedIndex = Math.max(0, Math.min(Number(index) || 0, original.length - 1));
      shuffleEnabled = options && options.shuffle === false ? false : shufflePreference;
      var selected = original[requestedIndex];
      if (shuffleEnabled) {
        var seenIds = {};
        normalQueue = original.filter(function (t) {
          var id = String((t && t.id) || '');
          if (!id) return true;
          if (seenIds[id]) return false;
          seenIds[id] = true;
          return true;
        });
        requestedIndex = normalQueue.findIndex(function (t) {
          return String(t.id) === String(selected && selected.id);
        });
      } else normalQueue = original;
      if (shuffleEnabled && normalQueue.length > 1) {
        var playing = normalQueue[requestedIndex],
          after = normalQueue.filter(function (_, i) {
            return i !== requestedIndex;
          });
        after = balancedShuffle(after);
        queue = [playing].concat(after);
        queueIndex = 0;
      } else {
        queue = normalQueue.slice();
        queueIndex = requestedIndex;
      }
    } else {
      queue = list.slice();
      queueIndex = Math.max(0, Math.min(Number(index) || 0, queue.length - 1));
    }
    suppressPauseReport = true;
    if (!el.ndAudio.paused) el.ndAudio.pause();
    if (currentTrack) {
      finishPlayLog();
      reportPlayback('stopped');
    }
    setTimeout(function () {
      suppressPauseReport = false;
    }, 900);
    cancelAudioRecovery();
    audioPauseRequested = false;
    singleFlacRetryKey = '';
    currentTrack = queue[queueIndex];
    if (!currentTrack) return;
    playbackStopped = false;
    localPlaybackClaimed = true;
    if (currentTrack === queuedNextTrack) queuedNextTrack = null;
    currentCatalogKey = currentTrack.catalogKey || '';
    if (el.npAddPlaylist) el.npAddPlaylist.disabled = false;
    if (el.npStar) el.npStar.disabled = !currentCatalogKey;
    setPlayerFavoriteVisual(false);
    window.dispatchEvent(new CustomEvent('personal-music-track', { detail: { key: currentCatalogKey } }));
    if (el.npShuffle) el.npShuffle.disabled = queue.length < 2;
    setShuffleVisual();
    submittedCurrent = false;
    playRecorded = false;
    listenedSeconds = 0;
    lastListenPosition = null;
    isSeeking = false;
    setCurrentDisplay(currentTrack);
    reportPlayback('starting');
    if (multiroomApplyingCommand) {
      el.ndAudio.autoplay = false;
      if (deferAudio) el.ndAudio.preload = 'auto';
    }
    var streamUrl = roomStreamUrl(currentTrack),
      promoted =
        (multiroomApplyingCommand || djTransitionCanPromote(currentTrack)) &&
        promoteRoomAudio(currentTrack, streamUrl);
    if (!promoted) el.ndAudio.src = streamUrl;
    var handoffMs = Number(options && options.startPositionMs),
      handoffAt = Number(options && options.handoffAt) || Date.now(),
      advanceHandoff = !!(options && options.advanceHandoff),
      handoffTrackId = String(currentTrack.id || ''),
      applyHandoff = null;
    if (Number.isFinite(handoffMs) && handoffMs > 0) {
      applyHandoff = function () {
        if (!currentTrack || String(currentTrack.id || '') !== handoffTrackId) return;
        var duration = Number(el.ndAudio.duration) || trackDurationSeconds(currentTrack),
          target = (handoffMs + (advanceHandoff ? Math.max(0, Date.now() - handoffAt) : 0)) / 1000;
        if (duration > 0) target = Math.min(target, Math.max(0, duration - 0.3));
        try {
          el.ndAudio.currentTime = Math.max(0, target);
        } catch (_) {}
        updateProgress();
      };
      el.ndAudio.addEventListener('loadedmetadata', applyHandoff, { once: true });
    }
    if (!promoted) el.ndAudio.load();
    if (applyHandoff) {
      if (el.ndAudio.readyState >= 1) applyHandoff();
    } else if (!promoted) {
      try {
        el.ndAudio.currentTime = 0;
      } catch (_) {}
    }
    persistLastPlayback(true);
    if ('mediaSession' in navigator && 'MediaMetadata' in window) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.title || 'Canción',
        artist: currentTrack.artist || '',
        album: currentTrack.album || '',
        artwork: currentTrack.coverArt
          ? [{ src: coverUrl(currentTrack.coverArt, 600), sizes: '600x600', type: 'image/jpeg' }]
          : [],
      });
      navigator.mediaSession.setActionHandler('play', function () {
        playCurrentTrackAudio().catch(function () {});
      });
      navigator.mediaSession.setActionHandler('pause', pauseTrackAudio);
      navigator.mediaSession.setActionHandler('nexttrack', function () {
        if (shuffleEnabled && normalQueue.length) playRandomFromCurrentQueue();
        else if (queueIndex + 1 < queue.length) playTrack(queue, queueIndex + 1, true);
        else if (repeatMode === 2 && queue.length) playTrack(queue, 0, true);
      });
      navigator.mediaSession.setActionHandler('previoustrack', function () {
        if (queueIndex > 0) playTrack(queue, queueIndex - 1, true);
        else if (repeatMode === 2 && queue.length) playTrack(queue, queue.length - 1, true);
      });
    }
    resetVideoListenProgress('');
    if (!deferAudio) {
      return playCurrentTrackAudio().catch(function (error) {
        if (error && error.name === 'NotAllowedError') setTrackAudioMessage('Toca ▶ para iniciar el audio.');
        else if (!el.ndAudio.error && (!error || error.name !== 'AbortError'))
          setTrackAudioMessage('No se pudo iniciar el audio en este equipo.');
        if (options && options.propagatePlayFailure) throw error;
        return false;
      });
    }
    return Promise.resolve(true);
  }
  function installIOSBackgroundMediaControls() {
    if (!isIOSDevice() || !('mediaSession' in navigator) || !el.ndAudio) return;
    function resume() {
      var room = window.personalMusicMultiroom;
      if (room && room.control('resume')) return;
      if (!currentTrack || playbackStopped) return;
      el.ndAudio.autoplay = true;
      var request = playCurrentTrackAudio();
      if (request && request.catch) request.catch(function () {});
    }
    function move(step) {
      if (queueIndex < 0 || !queue.length) return;
      var target = queueIndex + step;
      if (target < 0 && repeatMode === 2) target = queue.length - 1;
      if (target >= queue.length && repeatMode === 2) target = 0;
      if (target < 0 || target >= queue.length) return;
      var room = window.personalMusicMultiroom;
      if (room && (room.isLeader() || room.isFollower())) {
        playTrack(queue, target, true, false, { mediaSession: true });
        return;
      }
      var expectedId = String((queue[target] && queue[target].id) || '');
      function retry() {
        if (!currentTrack || String(currentTrack.id || '') !== expectedId || playbackStopped || audioPauseRequested) return;
        resume();
      }
      el.ndAudio.autoplay = true;
      el.ndAudio.addEventListener('canplay', retry, { once: true });
      playTrack(queue, target, true, false, { mediaSession: true });
      resume();
      setTimeout(retry, 700);
      installIOSBackgroundMediaControls();
    }
    try {
      navigator.mediaSession.setActionHandler('play', resume);
      navigator.mediaSession.setActionHandler('pause', function () {
        var room = window.personalMusicMultiroom;
        if (room && room.control('pause')) return;
        el.ndAudio.autoplay = false;
        pauseTrackAudio();
      });
      navigator.mediaSession.setActionHandler('nexttrack', function () {
        if (djContinuousMode) {
          if (!visualizerInMultiroom()) el.ndAudio.autoplay = true;
          playNextLightDj(false);
        } else move(1);
      });
      navigator.mediaSession.setActionHandler('previoustrack', function () {
        move(-1);
      });
    } catch (_) {}
  }
  function submitScrobble() {
    if (!currentTrack || submittedCurrent || !auth) return;
    submittedCurrent = true;
    api('scrobble', { id: currentTrack.id, submission: 'true', time: Date.now() }).catch(function () {
      submittedCurrent = false;
    });
  }
