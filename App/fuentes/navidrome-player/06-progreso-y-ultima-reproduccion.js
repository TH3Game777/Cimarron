  function trackListenProgress() {
    if (!currentTrack || !el.ndAudio || el.ndAudio.paused || el.ndAudio.seeking || isSeeking) return;
    var pos = Number(el.ndAudio.currentTime || 0);
    if (lastListenPosition === null || !Number.isFinite(lastListenPosition)) {
      lastListenPosition = pos;
      return;
    }
    var delta = pos - lastListenPosition;
    lastListenPosition = pos;
    if (delta <= 0) return;
    listenedSeconds += delta;
    var mediaDuration = Number(el.ndAudio.duration),
      duration =
        Number.isFinite(mediaDuration) && mediaDuration > 0
          ? mediaDuration
          : Number(currentTrack.duration || 0);
    if (!playRecorded && duration > 0 && Number.isFinite(duration) && listenedSeconds >= duration * 0.2) {
      playRecorded = true;
      recordPlayback();
      submitScrobble();
      el.ndPlaybackNote.textContent = 'Reproducción contabilizada tras escuchar el 20% de la canción.';
    }
  }
  function trackVideoListenProgress(finalize) {
    if (
      !currentTrack ||
      !currentCatalogKey ||
      !el.npVideoElement ||
      videoWatchCatalogKey !== String(currentCatalogKey)
    )
      return;
    var media = el.npVideoElement;
    if (media.seeking || (!finalize && media.paused)) return;
    var pos = Number(media.currentTime || 0);
    if (lastVideoListenPosition === null || !Number.isFinite(lastVideoListenPosition)) {
      lastVideoListenPosition = pos;
      return;
    }
    var delta = pos - lastVideoListenPosition;
    lastVideoListenPosition = pos;
    if (delta > 0) videoListenedSeconds += delta;
    var duration = Number(media.duration),
      songDuration = trackDurationSeconds(currentTrack);
    if (!(duration > 0 && Number.isFinite(duration)) || (songDuration > 0 && duration < songDuration * 0.5))
      duration = songDuration;
    if (
      !playRecorded &&
      duration > 0 &&
      Number.isFinite(duration) &&
      videoListenedSeconds >= duration * 0.2
    ) {
      playRecorded = true;
      recordPlayback();
      submitScrobble();
      el.ndPlaybackNote.textContent = 'Reproducción contabilizada tras ver el 20% del videoclip.';
    }
  }
  function resetVideoListenProgress(key) {
    videoListenedSeconds = 0;
    lastVideoListenPosition = null;
    videoWatchCatalogKey = String(key || currentCatalogKey || '');
  }
  var LOCAL_PLAYBACK_KEY = 'navidromeLastPlaybackV1',
    lastLocalPlaybackSave = 0,
    restoringLastPlayback = false;
  function persistLastPlayback(force) {
    if (!currentTrack || radioPlayback || !queue.length || restoringLastPlayback) return;
    var now = Date.now();
    if (!force && now - lastLocalPlaybackSave < 4000) return;
    lastLocalPlaybackSave = now;
    try {
      var snapshot = {
        tracks: queue.map(function (t) {
          return {
            id: t.id,
            title: t.title,
            artist: t.artist,
            album: t.album,
            duration: t.duration,
            coverArt: t.coverArt,
            catalogKey: t.catalogKey || '',
            navidromeId: t.navidromeId || '',
          };
        }),
        index: queueIndex,
        shuffleEnabled: shuffleEnabled,
        repeatMode: repeatMode,
        positionMs: Math.max(0, Math.floor(Number(el.ndAudio.currentTime || 0) * 1000)),
        savedAt: now,
      };
      localStorage.setItem(LOCAL_PLAYBACK_KEY, JSON.stringify(snapshot));
    } catch (_) {}
  }
  function restoreLastPlayback() {
    try {
      var saved = JSON.parse(localStorage.getItem(LOCAL_PLAYBACK_KEY) || 'null');
      if (!saved || !Array.isArray(saved.tracks) || !saved.tracks.length) return;
      queue = saved.tracks.filter(function (t) {
        return t && t.id;
      });
      if (!queue.length) return;
      normalQueue = queue.slice();
      queueIndex = Math.max(0, Math.min(Number(saved.index) || 0, queue.length - 1));
      if (typeof saved.shuffleEnabled === 'boolean') shuffleEnabled = saved.shuffleEnabled;
      if (Number.isFinite(Number(saved.repeatMode)))
        repeatMode = Math.max(0, Math.min(2, Number(saved.repeatMode)));
      setShuffleVisual();
      setRepeatVisual();
      currentTrack = queue[queueIndex];
      currentCatalogKey = currentTrack.catalogKey || '';
      restoringLastPlayback = true;
      playbackStopped = true;
      localPlaybackClaimed = false;
      lastLocalPlaybackSave = Date.now();
      setCurrentDisplay(currentTrack);
      if (el.npShuffle) el.npShuffle.disabled = queue.length < 2;
      el.ndAudio.src = roomStreamUrl(currentTrack);
      el.ndAudio.load();
      var position = Math.max(0, Number(saved.positionMs) || 0) / 1000;
      el.ndAudio.addEventListener(
        'loadedmetadata',
        function () {
          try {
            el.ndAudio.currentTime = Math.min(position, Math.max(0, Number(el.ndAudio.duration || 0) - 1));
          } catch (_) {}
          restoringLastPlayback = false;
          persistLastPlayback(true);
          updateProgress();
        },
        { once: true },
      );
      el.ndPlaybackNote.textContent = 'Ultima reproduccion recuperada. Toca Reproducir para continuar.';
      el.npPlay.disabled = false;
      el.npPause.disabled = false;
      el.npNext.disabled = false;
      el.npPrev.disabled = false;
      updateProgress();
    } catch (_) {
      restoringLastPlayback = false;
    }
  }
  function updateProgress() {
    if (!el.ndAudio || !el.npSeek) return;
    if (radioPlayback) {
      el.npSeek.value = '0';
      el.npElapsed.textContent = 'LIVE';
      el.npDuration.textContent = 'LIVE';
      el.npTime.textContent = 'LIVE';
      return;
    }
    if (remoteDisplayMode) {
      updateRemoteProgress();
      updateSyncedLyrics();
      return;
    }
    var d = durationSeconds(el.ndAudio.duration) || trackDurationSeconds(currentTrack),
      t = Number(el.ndAudio.currentTime || 0);
    if (currentTrack && d && !durationSeconds(currentTrack.duration)) currentTrack.duration = d;
    el.npSeek.value = d ? String(Math.round((t / d) * 1000)) : '0';
    el.npElapsed.textContent = formatDuration(t) || '00:00';
    el.npDuration.textContent = formatRemaining(d, t);
    el.npTime.textContent = formatDuration(t) || '00:00';
    trackListenProgress();
    persistLastPlayback(false);
    updateSyncedLyrics();
    if (!el.ndAudio.paused && Date.now() - lastPlaybackReportAt > 12000) {
      lastPlaybackReportAt = Date.now();
      reportPlayback('playing');
    }
  }
  function lyricsAnimationActive() {
    return !!(
      lyricsLines.length &&
      ((remoteDisplayMode && remotePlaybackState === 'playing') ||
        (!remoteDisplayMode && el.ndAudio && !el.ndAudio.paused && !el.ndAudio.ended))
    );
  }
  function requestLyricsFrame(callback) {
    return window.requestAnimationFrame
      ? window.requestAnimationFrame(callback)
      : window.setTimeout(function () {
          callback(Date.now());
        }, 33);
  }
  function cancelLyricsFrame(frame) {
    if (!frame) return;
    if (window.cancelAnimationFrame) window.cancelAnimationFrame(frame);
    else window.clearTimeout(frame);
  }
  function runLyricsAnimation(timestamp) {
    lyricsAnimationFrame = 0;
    if (!lyricsAnimationActive()) {
      lyricsLastFrameAt = 0;
      return;
    }
    if (!lyricsLastFrameAt || timestamp - lyricsLastFrameAt >= 32) {
      lyricsLastFrameAt = timestamp;
      updateSyncedLyrics();
    }
    lyricsAnimationFrame = requestLyricsFrame(runLyricsAnimation);
  }
  function startLyricsAnimation() {
    if (lyricsAnimationFrame || !lyricsAnimationActive()) return;
    lyricsLastFrameAt = 0;
    lyricsAnimationFrame = requestLyricsFrame(runLyricsAnimation);
  }
  function stopLyricsAnimation() {
    if (lyricsAnimationFrame) cancelLyricsFrame(lyricsAnimationFrame);
    lyricsAnimationFrame = 0;
    lyricsLastFrameAt = 0;
  }
  function syncLyricsAnimation() {
    if (lyricsAnimationActive()) startLyricsAnimation();
    else stopLyricsAnimation();
  }
  function defaultDeviceName() {
    var ua = navigator.userAgent || '';
    if (/iPhone/i.test(ua)) return 'iPhone';
    if (/iPad/i.test(ua)) return 'iPad';
    if (/Android/i.test(ua)) return 'Android';
    if (/Windows/i.test(ua)) return 'PC';
    if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac';
    return 'Mi equipo';
  }
  function loadDeviceName() {
    try {
      return (localStorage.getItem('navidromePlayerDeviceNameV1') || defaultDeviceName()).slice(0, 48);
    } catch (_) {
      return defaultDeviceName();
    }
  }
  function setDeviceName(name) {
    name =
      String(name || '')
        .trim()
        .slice(0, 48) || defaultDeviceName();
    var changed = deviceName !== name;
    deviceName = name;
    if (changed) showOriginalFormatSetting();
    try {
      localStorage.setItem('navidromePlayerDeviceNameV1', deviceName);
    } catch (_) {}
    if (!remoteDisplayMode && currentTrack && el.npLiveNowPlaying)
      setLiveStatus(el.ndAudio && !el.ndAudio.paused ? 'playing' : 'paused', deviceName);
    return deviceName;
  }
