(function () {
  'use strict';
  var APP_KEY = 'navidromePlayerSessionV1',
    REMEMBER_KEY = 'navidromePlayerRememberV1';
  var auth = null,
    serverOrigin = location.protocol === 'file:' ? '' : location.origin,
    username = '',
    queue = [],
    normalQueue = [],
    queueIndex = -1,
    currentTrack = null,
    queuedNextTrack = null,
    radioPlayback = false,
    playbackStopped = false,
    localPlaybackClaimed = false,
    shuffleEnabled = true,
    shufflePreference = true,
    repeatMode = 0,
    submittedCurrent = false,
    playRecorded = false,
    currentCatalogKey = '',
    directTrackByKey = {},
    catalogLinkTargetKey = '',
    pendingCatalogResolve = {},
    navidromeScanInProgress = false,
    directIndexReady = false,
    directIndexLoading = false,
    directIndexReloadPending = false,
    albumOffset = 0,
    el = {},
    deviceName = '',
    lyricsLines = [],
    lyricsOffset = 0,
    activeLyricIndex = -1,
    lyricsRequestId = 0,
    lyricsAnimationFrame = 0,
    lyricsLastFrameAt = 0,
    nowPlayingTimer = 0,
    nowPlayingBusy = false,
    playbackReportSupported = null,
    lastPlaybackReportAt = 0,
    suppressPauseReport = false,
    listenedSeconds = 0,
    lastListenPosition = null,
    isSeeking = false,
    displayTrack = null,
    remotePlayback = null,
    remoteDisplayMode = false,
    remotePlaybackPositionMs = 0,
    remotePlaybackSyncAt = 0,
    remotePlaybackRate = 1,
    remotePlaybackState = 'stopped',
    remoteHasPosition = false,
    remoteUiTimer = 0,
    remoteDeviceSnapshot = null,
    remoteDeviceStateReady = false,
    videoListenedSeconds = 0,
    lastVideoListenPosition = null,
    videoWatchCatalogKey = '',
    activePlayLog = null,
    pendingNextRequested = false,
    skipVideoCloseCleanup = false,
    multiroomApplyingCommand = false,
    multiroomStartToken = 0,
    multiroomRateTimer = 0,
    multiroomPrefetchAudio = null,
    multiroomPrefetchTrackId = '',
    roomStartJob = null,
    roomBuffering = false,
    roomWaitingSince = 0,
    roomLastSyncSeek = 0,
    roomPromotedAudio = null,
    roomGestureAudio = null,
    directAudioAttempt = 0,
    roomDriftEstimate = null,
    roomAudioStartedAt = 0,
    roomDjNext = null,
    vizSources = new WeakMap(),
    djContinuousMode = false,
    vizAudioContext = null,
    vizAnalyser = null,
    vizSource = null,
    vizFrequencyData = null,
    vizFrame = 0,
    vizLastFrameAt = 0,
    vizUnavailable = false;
  try {
    var savedShufflePreference = localStorage.getItem('personalMusicShufflePreferenceV2');
    if (savedShufflePreference !== null)
      shuffleEnabled = shufflePreference = savedShufflePreference === 'true';
  } catch (_) {}
  function visualizerInMultiroom() {
    var room = window.personalMusicMultiroom;
    if (!room) return false;
    try {
      return !!((room.isLeader && room.isLeader()) || (room.isFollower && room.isFollower()));
    } catch (_) {
      return false;
    }
  }
  function isIOSDevice() {
    return (
      /iPhone|iPad|iPod/i.test(navigator.userAgent || '') ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    );
  }
  function realVisualizerAllowed() {
    return !!(
      !isIOSDevice() &&
      el.ndAudio &&
      el.npViz &&
      !remoteDisplayMode &&
      !visualizerInMultiroom() &&
      !el.ndAudio.paused &&
      !el.ndAudio.ended &&
      el.ndAudio.currentSrc
    );
  }
  function resetVisualizerBars() {
    if (!el.npViz) return;
    Array.prototype.forEach.call(el.npViz.children, function (bar) {
      bar.style.removeProperty('height');
    });
    el.npPlayer.classList.remove('np-real-viz');
  }
  function stopRealVisualizer() {
    if (vizFrame) {
      cancelAnimationFrame(vizFrame);
      vizFrame = 0;
    }
    vizLastFrameAt = 0;
    resetVisualizerBars();
  }
  function initializeRealVisualizer() {
    if (vizUnavailable || !el.ndAudio) return false;
    var AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      vizUnavailable = true;
      return false;
    }
    try {
      if (!vizAudioContext) vizAudioContext = new AudioContextClass();
      if (!vizAnalyser) {
        vizAnalyser = vizAudioContext.createAnalyser();
        vizAnalyser.fftSize = 256;
        vizAnalyser.smoothingTimeConstant = 0.76;
        vizFrequencyData = new Uint8Array(vizAnalyser.frequencyBinCount);
        vizAnalyser.connect(vizAudioContext.destination);
      }
      vizSource = vizSources.get(el.ndAudio);
      if (!vizSource) {
        vizSource = vizAudioContext.createMediaElementSource(el.ndAudio);
        vizSources.set(el.ndAudio, vizSource);
        vizSource.connect(vizAnalyser);
      }
      return true;
    } catch (error) {
      vizUnavailable = true;
      return false;
    }
  }
  function drawRealVisualizer(timestamp) {
    vizFrame = 0;
    if (!realVisualizerAllowed() || !vizAnalyser) {
      stopRealVisualizer();
      return;
    }
    if (timestamp - vizLastFrameAt >= 40) {
      vizLastFrameAt = timestamp;
      vizAnalyser.getByteFrequencyData(vizFrequencyData);
      var bars = el.npViz.children,
        count = bars.length,
        maxBin = Math.min(vizFrequencyData.length, 72);
      for (var i = 0; i < count; i++) {
        var start = Math.floor(1 + Math.pow(i / count, 1.55) * (maxBin - 2)),
          end = Math.max(start + 1, Math.floor(1 + Math.pow((i + 1) / count, 1.55) * (maxBin - 2))),
          sum = 0,
          peak = 0;
        for (var bin = start; bin < end; bin++) {
          var sample = vizFrequencyData[bin] || 0;
          sum += sample;
          if (sample > peak) peak = sample;
        }
        var average = sum / Math.max(1, end - start),
          level = (average * 0.72 + peak * 0.28) / 255,
          height = Math.max(4, Math.min(27, 4 + Math.pow(level, 0.72) * 26));
        bars[i].style.height = height.toFixed(1) + 'px';
      }
    }
    vizFrame = requestAnimationFrame(drawRealVisualizer);
  }
  function refreshVisualizerMode() {
    if (!realVisualizerAllowed()) {
      stopRealVisualizer();
      return;
    }
    if (!initializeRealVisualizer()) {
      stopRealVisualizer();
      return;
    }
    el.npPlayer.classList.add('np-real-viz');
    if (vizAudioContext && (vizAudioContext.state === 'suspended' || vizAudioContext.state === 'interrupted')) {
      var resumed = vizAudioContext.resume();
      if (resumed && resumed.catch) resumed.catch(function () {});
    }
    if (!vizFrame) vizFrame = requestAnimationFrame(drawRealVisualizer);
  }
  function makeUI() {
    var player =
      '<section class="np-player" id="npPlayer"><div class="np-deck"><div class="np-screen"><div class="np-display"><div class="np-viz" id="npViz" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div><div class="np-clock" id="npTime">00:00</div></div><div class="np-trackname"><button id="ndNowTitle" class="np-track-link np-track-title" type="button" title="Editar datos de la canción">Nada reproduciéndose</button><div class="np-trackmeta"><button id="ndNowArtist" class="np-track-link" type="button" title="Abrir perfil del artista">Elige una canción de la biblioteca</button><span id="npTrackSeparator" hidden>·</span><button id="ndNowAlbum" class="np-track-link" type="button" title="Abrir información del álbum" hidden></button></div></div><div class="np-artwork" id="npArtworkWrap"><img id="npArtwork" alt="Portada del álbum" hidden><span id="npArtworkPlaceholder" aria-hidden="true">♫</span></div><div class="np-seekline"><span id="npElapsed">00:00</span><input id="npSeek" type="range" min="0" max="1000" value="0" aria-label="Posición"><span id="npDuration">00:00</span></div></div><div class="np-controls"><button id="npPrev" type="button" aria-label="Anterior" title="Anterior">|◀</button><button id="npPlay" type="button" class="np-play" aria-label="Reproducir" title="Reproducir">▶</button><button id="npPause" type="button" aria-label="Pausar" title="Pausar"><svg class="np-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14"/></svg></button><button id="npStop" type="button" aria-label="Detener" title="Detener">■</button><button id="npNext" type="button" aria-label="Siguiente" title="Siguiente">▶|</button><button id="npRepeat" type="button" aria-label="Repetición desactivada" aria-pressed="false" title="Repetición desactivada"><svg class="np-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m17 2 4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3"/></svg><span id="npRepeatOne" class="np-repeat-one" hidden>1</span></button><button id="npShuffle" type="button" aria-label="Reproducción aleatoria" aria-pressed="false" title="Reproducción aleatoria"><svg class="np-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m18 14 4 4-4 4M18 2l4 4-4 4M2 18h2.5a6 6 0 0 0 4.2-1.7l6.6-6.6A6 6 0 0 1 19.5 8H22M2 6h2.5a6 6 0 0 1 4.2 1.7M14.7 16.3a6 6 0 0 0 4.8 1.7H22"/></svg></button><button id="npAddPlaylist" type="button" aria-label="Añadir la canción actual a una playlist" title="Añadir a playlist">＋</button><button id="npStar" class="np-favorite" type="button" aria-label="Añadir a favoritos" aria-pressed="false" title="Añadir a favoritos">♡</button><button id="npTaste" type="button" aria-label="Excluir de Shuffle y DJ" aria-pressed="false" title="Excluir de Shuffle y DJ" disabled>⊘</button><button id="npVideo" type="button" aria-label="Abrir reproductor de video" title="Reproductor de video"><svg class="np-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="13" rx="2"/><path d="m8 2 4 3 4-3M8 22l4-4 4 4"/></svg></button></div><div class="np-live-row"><div id="npLiveNowPlaying" class="np-live-now-playing" role="status">Conecta Navidrome para consultar la reproducción en vivo.</div><label class="np-play-here" title="Iniciar esta canción en este equipo"><input id="npPlayHere" type="checkbox" aria-label="Reproducir en este equipo" disabled><span>Reproducir aquí</span></label></div></div><div class="np-lyrics"><div id="npLyrics">La letra LRC aparecerá aquí cuando esté disponible.</div></div><div id="ndPlaybackNote" class="nd-playback-note" role="status">Conecta Navidrome desde “▶ Reproductor” para preparar la reproducción directa.</div><audio id="ndAudio" preload="none"></audio></section>';
    var dialog =
      '<dialog id="ndDialog" class="nd-dialog"><div class="nd-shell"><header class="nd-header"><div><span class="nd-kicker">REPRODUCTOR PERSONAL</span><h2>Biblioteca en Navidrome</h2><div id="ndConnectionStatus" class="nd-status">Conecta con tu servidor para comenzar.</div></div><button type="button" id="ndClose" class="nd-close" aria-label="Cerrar">×</button></header><section id="ndLogin" class="nd-login"><div class="nd-login-grid"><label>Dirección<input id="ndServer" type="url" autocomplete="url" placeholder="https://musica.example.invalid"></label><label>Usuario<input id="ndUsername" autocomplete="username" placeholder="Usuario"></label><label>Contraseña<input id="ndPassword" type="text" name="navidrome-connection-key" autocomplete="off" autocapitalize="none" spellcheck="false" data-form-type="other" data-1p-ignore="true" data-lpignore="true" placeholder="Contraseña"></label></div><div class="nd-login-bottom"><label class="nd-remember"><input id="ndRemember" type="checkbox"> Mantener sesión en este navegador</label><button id="ndConnect" type="button" class="nd-primary">Conectar</button><button id="ndForget" type="button" class="nd-quiet">Borrar sesión guardada</button></div><p class="nd-security">La contraseña no se guarda. Si mantienes sesión, se guarda localmente un token de acceso equivalente. Usa esta opción solo en tu dispositivo personal.</p></section><section id="ndLibrary" class="nd-library nd-hidden"><div class="nd-toolbar"><form id="ndSearchForm"><input id="ndSearch" type="search" placeholder="Buscar canción, artista o álbum"><button type="submit">Buscar</button></form><button id="ndLoadAlbums" type="button">Explorar álbumes</button><button id="ndDisconnect" type="button" class="nd-quiet">Desconectar</button></div><div class="nd-browser"><div class="nd-pane"><div class="nd-pane-title">Álbumes</div><div id="ndAlbums" class="nd-albums"></div><button id="ndMoreAlbums" type="button" class="nd-more nd-hidden">Cargar más álbumes</button></div><div class="nd-pane nd-results-pane"><div class="nd-pane-title" id="ndResultsTitle">Canciones</div><div id="ndResults" class="nd-results"></div></div></div></section></div></dialog>';
    var videoDialog =
      '<dialog id="npVideoDialog" class="np-video-dialog"><h3>Reproductor de video</h3><p id="npVideoMessage">En construcción.</p><p id="npVideoWifiNote" class="np-video-warning" hidden></p><button id="npVideoContinue" class="np-primary" type="button" hidden>Estoy conectado a Wi-Fi · continuar</button><div id="npVideoChoices" class="np-video-choices" hidden></div><video id="npVideoElement" controls playsinline hidden></video><button id="npVideoRetry" class="np-primary" type="button" hidden>Reintentar videoclip</button><button id="npVideoLocate" type="button" hidden>Localizar archivo de video</button><input id="npVideoFileInput" type="file" accept="video/*" hidden><button id="npVideoClose" type="button">Cerrar</button></dialog>';
    var n = document.getElementById('notice');
    if (n) n.insertAdjacentHTML('afterend', player + videoDialog);
    document.body.insertAdjacentHTML('beforeend', dialog);
    [
      'ndDialog',
      'ndClose',
      'ndConnectionStatus',
      'ndLogin',
      'ndServer',
      'ndUsername',
      'ndPassword',
      'ndRemember',
      'ndConnect',
      'ndForget',
      'ndLibrary',
      'ndSearchForm',
      'ndSearch',
      'ndLoadAlbums',
      'ndDisconnect',
      'ndAlbums',
      'ndMoreAlbums',
      'ndResultsTitle',
      'ndResults',
      'ndAudio',
      'ndNowTitle',
      'ndNowArtist',
      'ndNowAlbum',
      'npTrackSeparator',
      'ndPlaybackNote',
      'npPlayer',
      'npViz',
      'npTime',
      'npElapsed',
      'npDuration',
      'npSeek',
      'npLyrics',
      'npLiveNowPlaying',
      'npPlayHere',
      'npArtworkWrap',
      'npArtwork',
      'npArtworkPlaceholder',
      'npPrev',
      'npPlay',
      'npPause',
      'npStop',
      'npNext',
      'npRepeat',
      'npRepeatOne',
      'npShuffle',
      'npAddPlaylist',
      'npStar',
      'npTaste',
      'npVideo',
      'npVideoDialog',
      'npVideoMessage',
      'npVideoWifiNote',
      'npVideoContinue',
      'npVideoChoices',
      'npVideoElement',
      'npVideoRetry',
      'npVideoLocate',
      'npVideoFileInput',
      'npVideoClose',
      'brandRandomPlay',
    ].forEach(function (id) {
      el[id] = document.getElementById(id);
    });
    if (el.npPrev)
      el.npPrev.innerHTML =
        '<svg class="np-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m10 6-6 6 6 6M19 6l-6 6 6 6"/></svg>';
    if (el.npNext) {
      el.npNext.hidden = false;
      el.npNext.removeAttribute('aria-hidden');
      el.npNext.tabIndex = 0;
      el.npNext.innerHTML =
        '<svg class="np-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 6 6 6-6 6M14 6l6 6-6 6"/></svg>';
    }
    el.ndNowTitle.onclick = function () {
      openDisplayedMetadata('song');
    };
    el.ndNowArtist.onclick = function () {
      openDisplayedMetadata('artist');
    };
    el.ndNowAlbum.onclick = function () {
      openDisplayedMetadata('album');
    };
    el.ndClose.onclick = function () {
      el.ndDialog.close();
    };
    el.ndDialog.addEventListener('close', function () {
      catalogLinkTargetKey = '';
      el.ndResults.querySelectorAll('.nd-link-track').forEach(function (b) {
        b.remove();
      });
      el.ndResults.querySelectorAll('.nd-track.is-linking').forEach(function (r) {
        r.classList.remove('is-linking');
      });
    });
    el.npVideo.onclick = openVideoPlayer;
    el.npVideoContinue.onclick = function () {
      el.npVideoWifiNote.hidden = true;
      el.npVideoContinue.hidden = true;
      playAssociatedVideo();
    };
    el.npVideoClose.onclick = function () {
      if (el.npVideoDialog.open) el.npVideoDialog.close();
    };
    el.npVideoDialog.addEventListener('close', function () {
      if (skipVideoCloseCleanup) {
        (skipVideoCloseCleanup = false), (multiroomApplyingCommand = false), (multiroomStartToken = 0);
        return;
      }
      if (!el.npVideoDialog.open) cleanupVideoSession();
    });
    el.npVideoLocate.onclick = function () {
      if (window.showOpenFilePicker && pendingVideoClip) {
        var key = pendingVideoKey,
          clip = pendingVideoClip,
          index = pendingVideoIndex;
        window
          .showOpenFilePicker({ multiple: false })
          .then(function (handles) {
            if (!handles || !handles[0]) return;
            return window.__musicCatalogBridge
              .rememberVideoFileHandle(key, clip, handles[0])
              .then(function () {
                if (el.npVideoDialog.open && pendingVideoClip === clip) playVideoClip(key, clip, index);
              });
          })
          .catch(function (error) {
            if (error && error.name !== 'AbortError') {
              el.npVideoMessage.textContent = 'No se pudo asociar el archivo: ' + error.message;
            }
          });
        return;
      }
      el.npVideoFileInput.value = '';
      el.npVideoFileInput.click();
    };
    el.npVideoFileInput.onchange = function () {
      var f = el.npVideoFileInput.files && el.npVideoFileInput.files[0];
      if (f && pendingVideoClip) playVideoFileObject(f, pendingVideoClip);
    };
    el.npVideoDialog.addEventListener('click', function (e) {
      if (e.target === el.npVideoDialog) el.npVideoDialog.close();
    });
    if (el.brandRandomPlay) el.brandRandomPlay.onclick = playRandomCatalogSong;
    el.ndConnect.onclick = connect;
    el.ndForget.onclick = forgetSaved;
    el.ndDisconnect.onclick = disconnect;
    el.ndLoadAlbums.onclick = function () {
      loadAlbums(true);
    };
    el.ndMoreAlbums.onclick = function () {
      loadAlbums(false);
    };
    el.ndSearchForm.onsubmit = function (e) {
      e.preventDefault();
      searchSongs(el.ndSearch.value.trim());
    };
    el.npPlay.onclick = function () {
      if ((currentTrack || radioPlayback) && el.ndAudio.paused) {
        playbackStopped = false;
        localPlaybackClaimed = true;
        playCurrentTrackAudio().catch(function (error) {
          localPlaybackClaimed = false;
          playbackStopped = true;
          if (error && error.name === 'NotAllowedError')
            el.ndPlaybackNote.textContent = 'Toca ▶ para iniciar el audio.';
          else if (!el.ndAudio.error) setTrackAudioMessage('No se pudo iniciar el audio en este equipo.');
        });
      }
    };
    el.npPause.onclick = pauseTrackAudio;
    el.npStop.onclick = function () {
      directAudioAttempt++;
      cancelAudioRecovery();
      if (radioPlayback) {
        radioPlayback = false;
        localPlaybackClaimed = false;
        suppressPauseReport = true;
        el.ndAudio.pause();
        el.ndAudio.removeAttribute('src');
        el.ndAudio.load();
        currentTrack = null;
        displayTrack = null;
        currentCatalogKey = '';
        queue = [];
        normalQueue = [];
        queueIndex = -1;
        lyricsLines = [];
        activeLyricIndex = -1;
        setTrackLabels('Nada reproduciéndose', 'Elige una canción de la biblioteca', '');
        setArtwork(null);
        el.npLyrics.textContent = 'Selecciona una canción para ver su letra.';
        el.ndPlaybackNote.textContent = 'Radio detenida.';
        updateProgress();
        setTimeout(function () {
          suppressPauseReport = false;
        }, 900);
        return;
      }
      playbackStopped = true;
      localPlaybackClaimed = false;
      suppressPauseReport = true;
      el.ndAudio.pause();
      try {
        el.ndAudio.currentTime = 0;
      } catch (_) {}
      finishPlayLog();
      reportPlayback('stopped');
      listenedSeconds = 0;
      lastListenPosition = null;
      playRecorded = false;
      submittedCurrent = false;
      updateProgress();
      setTimeout(function () {
        suppressPauseReport = false;
      }, 900);
    };
    el.npPrev.onclick = function () {
      if (queueIndex > 0) playTrack(queue, queueIndex - 1, true);
      else if (repeatMode === 2 && queue.length > 1) playTrack(queue, queue.length - 1, true);
    };
    el.npNext.onclick = function () {
      pendingNextRequested = true;
      setTimeout(function () {
        pendingNextRequested = false;
      }, 0);
      if (shuffleEnabled && normalQueue.length) return playRandomFromCurrentQueue();
      if (queueIndex >= 0 && queueIndex + 1 < queue.length) playTrack(queue, queueIndex + 1, true);
      else if (repeatMode === 2 && queue.length > 1) playTrack(queue, 0, true);
    };
    el.npRepeat.onclick = cycleRepeat;
    el.npShuffle.onclick = toggleShuffle;
    el.npShuffle.disabled = true;
    el.npAddPlaylist.disabled = true;
    el.npStar.disabled = true;
    el.npStar.onclick = function () {
      var info = activeTrackInfo();
      if (!info || (!info.key && !info.id)) return;
      var key = info.key || '',
        value = el.npStar.getAttribute('aria-pressed') !== 'true';
      el.npStar.disabled = true;
      var request = key ? setCatalogStar(key, value) : api(value ? 'star' : 'unstar', { id: info.id });
      request
        .then(function () {
          setPlayerFavoriteVisual(value);
          if (key)
            window.dispatchEvent(
              new CustomEvent('personal-music-favorite', { detail: { key: key, value: value } }),
            );
        })
        .catch(function (err) {
          setStatus('No se pudo cambiar el favorito: ' + err.message, true);
        })
        .finally(function () {
          var current = activeTrackInfo();
          el.npStar.disabled = !(current && (current.key || current.id));
        });
    };
    setRepeatVisual();
    setShuffleVisual();
    deviceName = loadDeviceName();
    el.npPlayer.querySelector('.np-controls').addEventListener(
      'click',
      function (event) {
        if (!remoteDisplayMode) return;
        var button = event.target.closest('button');
        if (!button) return;
        var actions = {
          npPrev: 'previous',
          npPlay: 'resume',
          npPause: 'pause',
          npStop: 'stop',
          npNext: 'next',
          npRepeat: 'repeat',
          npShuffle: 'shuffle',
        };
        var action = actions[button.id];
        if (!action) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (window.personalMusicMultiroom && window.personalMusicMultiroom.controlRemote)
          window.personalMusicMultiroom.controlRemote(action).catch(function () {});
      },
      true,
    );
    el.npSeek.addEventListener(
      'input',
      function (event) {
        if (remoteDisplayMode) {
          event.preventDefault();
          event.stopImmediatePropagation();
        }
      },
      true,
    );
    el.npSeek.addEventListener(
      'change',
      function (event) {
        if (!remoteDisplayMode) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        var duration = Number(displayTrack && displayTrack.duration) || 0;
        if (window.personalMusicMultiroom && window.personalMusicMultiroom.controlRemote)
          window.personalMusicMultiroom
            .controlRemote('seek', (duration * Number(el.npSeek.value)) / 1000)
            .catch(function () {});
      },
      true,
    );
    el.npSeek.oninput = function () {
      isSeeking = true;
      lastListenPosition = null;
      if (el.ndAudio.duration)
        el.ndAudio.currentTime = (Number(el.npSeek.value) / 1000) * el.ndAudio.duration;
    };
    el.npSeek.onchange = function () {
      isSeeking = false;
      lastListenPosition = Number(el.ndAudio.currentTime || 0);
    };
    el.ndAudio.volume = 1;
    el.npTaste.onclick = toggleCurrentTaste;
    window.addEventListener('personal-music-taste-change', function (event) {
      var detail = event.detail || {},
        song = displayedCatalogSong();
      if (song && String(song.key) === String(detail.key)) {
        updateTasteButton();
        if (detail.excluded) advanceAfterTasteExclusion();
      }
    });
    el.npPlayHere.addEventListener('click', function (event) {
      if (el.npPlayHere.disabled) return;
      event.preventDefault();
      if (!remoteDisplayMode || !remotePlayback) return;
      el.npPlayHere.checked = true;
      Promise.resolve(switchPlaybackHere()).catch(function (error) {
        el.npPlayHere.checked = false;
        el.ndPlaybackNote.textContent =
          'No se pudo iniciar en este equipo: ' + String((error && error.message) || error);
        updatePlaybackHereToggle();
      });
    });
    el.ndAudio.ontimeupdate = updateProgress;
    el.ndAudio.ondurationchange = updateProgress;
    el.ndAudio.onseeking = function () {
      isSeeking = true;
      lastListenPosition = null;
    };
    el.ndAudio.onseeked = function () {
      lastListenPosition = Number(el.ndAudio.currentTime || 0);
      if (document.activeElement !== el.npSeek) isSeeking = false;
    };
    el.npVideoElement.ontimeupdate = trackVideoListenProgress;
    el.npVideoElement.onseeking = function () {
      lastVideoListenPosition = null;
    };
    el.npVideoElement.onseeked = function () {
      lastVideoListenPosition = Number(el.npVideoElement.currentTime || 0);
    };
    el.npVideoElement.onplaying = function () {
      rememberDjPlayback();
      el.npPlayer.classList.add('is-playing');
      lastVideoListenPosition = Number(el.npVideoElement.currentTime || 0);
      if (!radioPlayback) beginPlayLog();
      reportPlayback('playing');
    };
    el.npVideoElement.onpause = function () {
      el.npPlayer.classList.remove('is-playing');
      if (!el.npVideoElement.ended) lastVideoListenPosition = null;
      if (currentTrack && !el.npVideoElement.ended) reportPlayback('paused');
    };
    el.npVideoElement.onended = handleVideoEnded;
    el.ndAudio.onplaying = function () {
      roomWaitingSince = 0;
      roomBuffering = false;
      if (!radioPlayback) {
        rememberDjPlayback();
        beginPlayLog();
      }
      playbackStopped = false;
      localPlaybackClaimed = true;
      restoringLastPlayback = false;
      el.npPlayer.classList.add('is-playing');
      startLyricsAnimation();
      if (radioPlayback) setLiveStatus('playing', deviceName);
      lastListenPosition = Number(el.ndAudio.currentTime || 0);
      isSeeking = false;
      if (!radioPlayback) el.ndPlaybackNote.textContent = 'Se contará tras escuchar el 20% de la canción.';
      reportPlayback('playing');
    };
    el.ndAudio.onpause = function () {
      stopLyricsAnimation();
      el.npPlayer.classList.remove('is-playing');
      lastListenPosition = null;
      if (radioPlayback) setLiveStatus('paused', deviceName);
      else if (currentTrack && !suppressPauseReport) reportPlayback('paused');
    };
    el.ndAudio.onended = function () {
      stopLyricsAnimation();
      var room = window.personalMusicMultiroom;
      if (room && room.isFollower()) {
        el.npPlayer.classList.remove('is-playing');
        return;
      }
      if (radioPlayback) {
        el.npPlayer.classList.remove('is-playing');
        el.ndPlaybackNote.textContent = 'El stream de radio terminó.';
        return;
      }
      suppressPauseReport = true;
      if (repeatMode === 1 && currentTrack && queueIndex >= 0) {
        playTrack(queue, queueIndex, true);
      } else if (queuedNextTrack && queueIndex >= 0 && queueIndex + 1 < queue.length) {
        playTrack(queue, queueIndex + 1, true);
      } else if (shuffleEnabled && normalQueue.length) {
        if (!playRandomFromCurrentQueue()) {
          playbackStopped = true;
          reportPlayback('stopped');
        }
      } else if (queueIndex >= 0 && queueIndex + 1 < queue.length) {
        playTrack(queue, queueIndex + 1, true);
      } else if (repeatMode === 2 && queue.length) {
        playTrack(queue, 0, true);
      } else {
        playbackStopped = true;
        localPlaybackClaimed = false;
        reportPlayback('stopped');
        listenedSeconds = 0;
        lastListenPosition = null;
        playRecorded = false;
        submittedCurrent = false;
      }
      setTimeout(function () {
        suppressPauseReport = false;
      }, 900);
    };
    el.ndAudio.onerror = handleTrackAudioError;
  }

  function isFireTV() {
    return /\bAFT[A-Z0-9]*\b|Fire TV/i.test(navigator.userAgent || '');
  }
  function mobileVideoNetwork() {
    var ua = navigator.userAgent || '';
    if (isFireTV()) return 'desktop';
    var mobile =
      /Android|iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && Number(navigator.maxTouchPoints) > 1);
    if (!mobile) return 'desktop';
    var c = navigator.connection || navigator.mozConnection || navigator.webkitConnection,
      type = String((c && c.type) || '').toLowerCase();
    if (type === 'cellular') return 'cellular';
    if (type === 'wifi' || type === 'ethernet') return 'wifi';
    return 'unknown';
  }
  var pendingVideoKey = '',
    pendingVideoClip = null,
    pendingVideoIndex = 0;
  var videoObjectUrl = '',
    videoSourceAttempt = 0,
    videoStartupTimer = 0,
    videoStartedHandler = null;

  function clearVideoStartup() {
    clearTimeout(videoStartupTimer);
    var video = el.npVideoElement;
    video.onerror = null;
    if (videoStartedHandler) video.removeEventListener('playing', videoStartedHandler);
    videoStartedHandler = null;
    el.npVideoRetry.hidden = true;
    el.npVideoRetry.onclick = null;
  }

  function cleanupVideoSession() {
    videoSourceAttempt++;
    pendingVideoClip = null;
    pendingVideoKey = '';
    pendingVideoIndex = 0;
    clearVideoStartup();
    el.npVideoLocate.hidden = true;
    var video = el.npVideoElement;
    if (video.hasAttribute('src')) {
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    video.hidden = true;
    if (videoObjectUrl) {
      URL.revokeObjectURL(videoObjectUrl);
      videoObjectUrl = '';
    }
    el.npVideoChoices.innerHTML = '';
    el.npVideoChoices.hidden = true;
  }

  function closeVideoDialog() {
    if (el.npVideoDialog.open) el.npVideoDialog.close();
    else cleanupVideoSession();
  }

  function startVideoSource(url, label, onUnavailable) {
    var video = el.npVideoElement;
    var attempt = ++videoSourceAttempt;
    var waitingForStart = true;
    var failed = false;
    clearVideoStartup();
    el.ndAudio.pause();
    video.hidden = false;
    el.npVideoLocate.hidden = true;
    el.npVideoMessage.textContent = 'Cargando ' + label + '…';

    function isCurrent() {
      return attempt === videoSourceAttempt && el.npVideoDialog.open;
    }
    function offerRetry(message, retry) {
      el.npVideoMessage.textContent = message;
      el.npVideoRetry.hidden = false;
      el.npVideoRetry.onclick = retry;
    }
    function mediaFailed() {
      if (!isCurrent() || failed) return;
      failed = true;
      var tryAlternate = waitingForStart && onUnavailable;
      var code = video.error && video.error.code;
      waitingForStart = false;
      onUnavailable = null;
      clearVideoStartup();
      if (tryAlternate) {
        tryAlternate(attempt);
        return;
      }
      offerRetry(
        code === 3
          ? 'El navegador no pudo decodificar el videoclip.'
          : 'No se pudo cargar el videoclip. Revisa el disco de videos y la asociación de esta canción.',
        function () {
          startVideoSource(url, label);
        },
      );
    }
    function play() {
      if (!isCurrent()) return;
      el.npVideoRetry.hidden = true;
      el.npVideoMessage.textContent = 'Cargando ' + label + '…';
      clearTimeout(videoStartupTimer);
      videoStartupTimer = setTimeout(function () {
        if (isCurrent() && waitingForStart)
          offerRetry('El videoclip está tardando en cargar.', function () {
            startVideoSource(url, label);
          });
      }, 20000);
      function playRejected(error) {
        if (!isCurrent() || failed) return;
        if (error && error.name === 'NotAllowedError') {
          clearTimeout(videoStartupTimer);
          offerRetry('El navegador bloqueó el inicio del video.', play);
        } else {
          mediaFailed();
        }
      }
      try {
        var playing = video.play();
        if (playing && playing.catch) playing.catch(playRejected);
      } catch (error) {
        playRejected(error);
      }
    }

    videoStartedHandler = function () {
      if (!isCurrent()) return;
      waitingForStart = false;
      clearTimeout(videoStartupTimer);
      el.npVideoRetry.hidden = true;
      el.npVideoMessage.textContent = label;
    };
    video.addEventListener('playing', videoStartedHandler);
    video.onerror = mediaFailed;
    video.src = url;
    play();
  }

  function playVideoFileObject(file, clip) {
    if (videoObjectUrl) URL.revokeObjectURL(videoObjectUrl);
    videoObjectUrl = URL.createObjectURL(file);
    startVideoSource(videoObjectUrl, clip.name || file.name || 'videoclip');
  }

  function playVideoClip(key, clip, index) {
    pendingVideoKey = key;
    pendingVideoClip = clip;
    pendingVideoIndex = index;
    resetVideoListenProgress(key);
    var firetv = isFireTV();
    var label = clip.name || 'videoclip';
    var url =
      '/api/video?key=' +
      encodeURIComponent(key) +
      '&index=' +
      encodeURIComponent(index) +
      (firetv ? '&compat=firetv' : '');
    var bridge = window.__musicCatalogBridge;
    var desktopFallback = !firetv && mobileVideoNetwork() === 'desktop' && bridge && bridge.getVideoFile;
    startVideoSource(
      url,
      label,
      desktopFallback
        ? function (attempt) {
            el.npVideoMessage.textContent = 'Buscando ' + label + ' en este equipo…';
            Promise.resolve()
              .then(function () {
                return bridge.getVideoFile(key, clip);
              })
              .then(function (file) {
                if (attempt === videoSourceAttempt && el.npVideoDialog.open) playVideoFileObject(file, clip);
              })
              .catch(function () {
                if (attempt !== videoSourceAttempt || !el.npVideoDialog.open) return;
                el.npVideoLocate.hidden = false;
                el.npVideoMessage.textContent =
                  'No se encontró el videoclip. Revisa el disco de videos o localiza el archivo.';
                el.npVideoRetry.hidden = false;
                el.npVideoRetry.onclick = function () {
                  playVideoClip(key, clip, index);
                };
              });
          }
        : null,
    );
  }

  function videoAssignmentForTrack(track) {
    var bridge = window.__musicCatalogBridge;
    if (!bridge || !bridge.getCatalog) return { song: null, key: '', clips: [] };
    var catalog = bridge.getCatalog() || {},
      songs = catalog.songs || [],
      trackKey = String((track && (track.catalogKey || '')) || ''),
      song =
        songs.find(function (x) {
          return trackKey && String(x.key) === trackKey;
        }) ||
        (track && track.id
          ? songs.find(function (x) {
              return String(x.navidromeId || '') === String(track.id);
            })
          : null);
    if (!song && track)
      song = songs.find(function (x) {
        return (
          String(x.title || '')
            .trim()
            .toLowerCase() ===
            String(track.title || '')
              .trim()
              .toLowerCase() &&
          String(x.artist || '')
            .trim()
            .toLowerCase() ===
            String(track.artist || '')
              .trim()
              .toLowerCase()
        );
      });
    var key = song ? String(song.key) : trackKey,
      assigned = (catalog.manual && catalog.manual[key]) || [],
      clips = assigned
        .map(function (v, i) {
          var clip = typeof v === 'string' ? { name: v, path: v } : v;
          return { clip: clip, index: i };
        })
        .filter(function (item) {
          var v = item.clip;
          return v && (v.handleKey || v.path || v.name);
        });
    return { song: song, key: key, clips: clips };
  }
  function playAssociatedVideo(autoSelect) {
    if (autoSelect) {
      var network = mobileVideoNetwork();
      if (network === 'cellular' || network === 'unknown') return false;
    }
    cleanupVideoSession();
    var assignment = videoAssignmentForTrack(currentTrack);
    var clips = assignment.clips;
    if (!clips.length) {
      if (autoSelect) return false;
      if (!el.npVideoDialog.open) el.npVideoDialog.showModal();
      el.npVideoMessage.textContent = assignment.song
        ? 'No hay videoclips confirmados para esta canción.'
        : 'No se pudo identificar la canción actual para buscar su videoclip asociado.';
      return false;
    }
    if (!el.npVideoDialog.open) el.npVideoDialog.showModal();
    playVideoClip(assignment.key, clips[0].clip, clips[0].index);
    if (!autoSelect && clips.length > 1) {
      clips.slice(1).forEach(function (item) {
        var button = document.createElement('button');
        button.type = 'button';
        button.textContent = item.clip.name || 'Otro videoclip';
        button.onclick = function () {
          playVideoClip(assignment.key, item.clip, item.index);
        };
        el.npVideoChoices.appendChild(button);
      });
      el.npVideoChoices.hidden = false;
    }
    return true;
  }

  function nextTrackIndexAfterVideo() {
    if (repeatMode === 1 && currentTrack && queueIndex >= 0) return queueIndex;
    if (queueIndex >= 0 && queueIndex + 1 < queue.length) return queueIndex + 1;
    if (repeatMode === 2 && queue.length) return 0;
    return -1;
  }
  function closeVideoForTrackTransition() {
    cleanupVideoSession();
    if (el.npVideoDialog.open) {
      skipVideoCloseCleanup = true;
      el.npVideoDialog.close();
    }
  }
  function handleVideoEnded() {
    trackVideoListenProgress(true);
    var nextIndex = nextTrackIndexAfterVideo();
    if (nextIndex < 0) {
      closeVideoForTrackTransition();
      reportPlayback('stopped');
      listenedSeconds = 0;
      lastListenPosition = null;
      playRecorded = false;
      submittedCurrent = false;
      el.ndPlaybackNote.textContent = 'Videoclip terminado.';
      return;
    }
    var nextQueue = queue.slice(),
      nextTrack = nextQueue[nextIndex],
      network = mobileVideoNetwork(),
      hasVideo =
        videoAssignmentForTrack(nextTrack).clips.length > 0 &&
        network !== 'cellular' &&
        network !== 'unknown';
    closeVideoForTrackTransition();
    playTrack(nextQueue, nextIndex, true, hasVideo);
    if (hasVideo && !playAssociatedVideo(true)) {
      var p = el.ndAudio.play();
      if (p && p.catch)
        p.catch(function () {
          el.ndPlaybackNote.textContent = 'Toca ▶ para iniciar el audio.';
        });
    }
  }
  function openVideoPlayer() {
    var net = mobileVideoNetwork();
    el.npVideoWifiNote.hidden = true;
    el.npVideoContinue.hidden = true;
    el.npVideoMessage.textContent = '';
    if (net === 'cellular') {
      el.npVideoMessage.textContent =
        'El video está bloqueado mientras el dispositivo indica conexión celular.';
      el.npVideoDialog.showModal();
      return;
    }
    if (net === 'unknown') {
      el.npVideoMessage.textContent = '';
      el.npVideoWifiNote.textContent =
        'Safari no informa el tipo de conexión. Para evitar consumo de datos, continúa solo si confirmas que estás conectado a Wi-Fi.';
      el.npVideoWifiNote.hidden = false;
      el.npVideoContinue.hidden = false;
      el.npVideoDialog.showModal();
      return;
    }
    playAssociatedVideo(false);
  }
  function setStatus(message, error) {
    el.ndConnectionStatus.textContent = message;
    el.ndConnectionStatus.classList.toggle('nd-error', !!error);
  }
  function normalizedOrigin(value) {
    if (!value || location.protocol === 'file:')
      throw Error(
        'Abre el reproductor desde la dirección de red del PC y añade /app/; no abras index.html como archivo.',
      );
    var u;
    try {
      u = new URL(value);
    } catch (_) {
      throw Error('Escribe una dirección válida para el servidor.');
    }
    if (u.origin !== location.origin)
      throw Error(
        'La interfaz y Navidrome deben usar la misma dirección para evitar bloqueos del navegador. Usa la dirección del servidor y añade /app/.',
      );
    if (
      u.protocol !== 'https:' &&
      u.hostname !== 'localhost' &&
      u.hostname !== '127.0.0.1' &&
      !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.hostname)
    )
      throw Error('Usa HTTPS fuera de la red local o la dirección local del PC.');
    return u.origin;
  }
  function randomSalt() {
    var b = new Uint8Array(16);
    crypto.getRandomValues(b);
    return Array.from(b)
      .map(function (x) {
        return x.toString(16).padStart(2, '0');
      })
      .join('');
  }
  function md5(text) {
    var bytes = new TextEncoder().encode(text),
      total = Math.ceil((bytes.length + 9) / 64) * 64,
      padded = new Uint8Array(total);
    padded.set(bytes);
    padded[bytes.length] = 128;
    var bits = BigInt(bytes.length) * 8n;
    for (var li = 0; li < 8; li++) padded[total - 8 + li] = Number((bits >> BigInt(li * 8)) & 255n);
    var shifts = [
        7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
        5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15,
        21, 6, 10, 15, 21, 6, 10, 15, 21,
      ],
      k = [];
    for (var z = 0; z < 64; z++) k[z] = Math.floor(Math.abs(Math.sin(z + 1)) * 4294967296) | 0;
    var a0 = 0x67452301 | 0,
      b0 = 0xefcdab89 | 0,
      c0 = 0x98badcfe | 0,
      d0 = 0x10325476 | 0;
    function rot(x, n) {
      return (x << n) | (x >>> (32 - n));
    }
    for (var off = 0; off < total; off += 64) {
      var m = new Int32Array(16);
      for (var w = 0; w < 16; w++) {
        var p = off + w * 4;
        m[w] = padded[p] | (padded[p + 1] << 8) | (padded[p + 2] << 16) | (padded[p + 3] << 24) | 0;
      }
      var a = a0,
        b = b0,
        c = c0,
        d = d0;
      for (var i = 0; i < 64; i++) {
        var f, g;
        if (i < 16) {
          f = (b & c) | (~b & d);
          g = i;
        } else if (i < 32) {
          f = (d & b) | (~d & c);
          g = (5 * i + 1) % 16;
        } else if (i < 48) {
          f = b ^ c ^ d;
          g = (3 * i + 5) % 16;
        } else {
          f = c ^ (b | ~d);
          g = (7 * i) % 16;
        }
        var od = d;
        d = c;
        c = b;
        b = (b + rot((a + f + k[i] + m[g]) | 0, shifts[i])) | 0;
        a = od;
      }
      a0 = (a0 + a) | 0;
      b0 = (b0 + b) | 0;
      c0 = (c0 + c) | 0;
      d0 = (d0 + d) | 0;
    }
    function hex(v) {
      var s = '';
      for (var i = 0; i < 4; i++) s += ((v >>> (i * 8)) & 255).toString(16).padStart(2, '0');
      return s;
    }
    return hex(a0) + hex(b0) + hex(c0) + hex(d0);
  }
  function api(method, params) {
    if (!auth || !serverOrigin) return Promise.reject(Error('Conecta primero con Navidrome.'));
    var url = new URL('/rest/' + method + '.view', serverOrigin),
      all = Object.assign(
        {
          u: username,
          t: auth.token,
          s: auth.salt,
          v: '1.16.1',
          c: deviceName || 'BibliotecaMusical',
          f: 'json',
        },
        params || {},
      );
    Object.keys(all).forEach(function (k) {
      var v = all[k];
      if (Array.isArray(v)) {
        url.searchParams.delete(k);
        v.forEach(function (x) {
          url.searchParams.append(k, String(x));
        });
      } else if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    });
    return fetch(url.toString(), { cache: 'no-store', headers: { Accept: 'application/json' } })
      .then(function (r) {
        if (!r.ok) throw Error('HTTP ' + r.status + ' al consultar Navidrome.');
        return r.json();
      })
      .then(function (d) {
        var x = d['subsonic-response'];
        if (!x) throw Error('Navidrome devolvió una respuesta no reconocida.');
        if (x.status !== 'ok') {
          var rejected = Error((x.error && x.error.message) || 'Navidrome rechazó la solicitud.');
          rejected.subsonicRejected = true;
          throw rejected;
        }
        return x;
      });
  }
  function connect() {
    var pass = el.ndPassword.value;
    username = el.ndUsername.value.trim();
    try {
      serverOrigin = normalizedOrigin(el.ndServer.value.trim() || location.origin);
    } catch (e) {
      setStatus(e.message, true);
      return;
    }
    if (!username) {
      setStatus('Escribe tu usuario de Navidrome.', true);
      return;
    }
    if (!pass && !auth) {
      setStatus('Escribe tu contraseña de Navidrome.', true);
      return;
    }
    el.ndConnect.disabled = true;
    setStatus('Conectando con Navidrome…', false);
    if (pass) {
      var salt = randomSalt();
      auth = { salt: salt, token: md5(pass + salt) };
    }
    api('ping', {})
      .then(function () {
        el.ndPassword.value = '';
        el.ndLogin.classList.add('nd-hidden');
        el.ndLibrary.classList.remove('nd-hidden');
        setStatus('Conectado. Preparando reproducción directa…', false);
        saveSession();
        playbackReportSupported = null;
        restoreLastPlayback();
        loadDirectIndex();
        startNowPlayingPolling();
      })
      .catch(function (e) {
        auth = null;
        setStatus('No se pudo conectar: ' + e.message, true);
      })
      .finally(function () {
        el.ndConnect.disabled = false;
      });
  }

  function saveSession() {
    var r = JSON.stringify({ serverOrigin: serverOrigin, username: username, auth: auth });
    sessionStorage.setItem(APP_KEY, r);
    if (el.ndRemember.checked) localStorage.setItem(REMEMBER_KEY, r);
    else localStorage.removeItem(REMEMBER_KEY);
  }
  function forgetSaved() {
    localStorage.removeItem(REMEMBER_KEY);
    sessionStorage.removeItem(APP_KEY);
    auth = null;
    username = '';
    el.ndPassword.value = '';
    el.ndLibrary.classList.add('nd-hidden');
    el.ndLogin.classList.remove('nd-hidden');
    el.ndRemember.checked = false;
    setStatus('Sesión guardada eliminada. Ingresa de nuevo para conectar.', false);
  }
  function disconnect() {
    localPlaybackClaimed = false;
    playbackStopped = true;
    suppressPauseReport = true;
    reportPlayback('stopped');
    stopNowPlayingPolling();
    el.ndAudio.pause();
    setTimeout(function () {
      suppressPauseReport = false;
    }, 900);
    el.ndAudio.removeAttribute('src');
    el.ndAudio.load();
    sessionStorage.removeItem(APP_KEY);
    auth = null;
    username = '';
    directIndexReady = false;
    directTrackByKey = {};
    el.ndLibrary.classList.add('nd-hidden');
    el.ndLogin.classList.remove('nd-hidden');
    el.ndPassword.value = '';
    decorateRows();
    setStatus('Sesión desconectada.', false);
  }

  // Arreglo 2026-11-27 (TV Gym): si al abrir la app Navidrome todavía no responde (el PC despertando, el
  // televisor sin red aún), antes se borraba la sesión y el botón DJ abría la ventana de contraseña. Ahora,
  // mientras Navidrome no rechace la clave, la sesión guardada se conserva y se reintenta sola.
  var sessionRetryDelay = 0,
    sessionRetryTimer = null;
  function retrySessionLater() {
    if (sessionRetryDelay >= 15000 && Date.now() - sessionRetryStarted > 30 * 60 * 1000) return false;
    if (!sessionRetryDelay) sessionRetryStarted = Date.now();
    sessionRetryDelay = Math.min(15000, (sessionRetryDelay || 1000) * 2);
    clearTimeout(sessionRetryTimer);
    sessionRetryTimer = setTimeout(restoreSession, sessionRetryDelay);
    setStatus('Esperando a Navidrome… se reconecta solo.', false);
    return true;
  }
  var sessionRetryStarted = 0,
    sessionWasRejected = false;
  window.addEventListener('online', function () {
    if (sessionRetryTimer) {
      clearTimeout(sessionRetryTimer);
      sessionRetryTimer = setTimeout(restoreSession, 500);
    }
  });
  function savedSession() {
    try {
      var saved =
        JSON.parse(localStorage.getItem(REMEMBER_KEY) || 'null') ||
        JSON.parse(sessionStorage.getItem(APP_KEY) || 'null');
      return saved && saved.auth && saved.username && saved.serverOrigin ? saved : null;
    } catch (_) {
      return null;
    }
  }
  function restoreSession() {
    sessionRetryTimer = null;
    var saved = null;
    try {
      saved =
        JSON.parse(localStorage.getItem(REMEMBER_KEY) || 'null') ||
        JSON.parse(sessionStorage.getItem(APP_KEY) || 'null');
    } catch (_) {}
    if (!saved || !saved.auth || !saved.username || !saved.serverOrigin) return;
    serverOrigin = saved.serverOrigin;
    username = saved.username;
    auth = saved.auth;
    el.ndServer.value = serverOrigin;
    el.ndUsername.value = username;
    el.ndRemember.checked = !!localStorage.getItem(REMEMBER_KEY);
    api('ping', {})
      .then(function () {
        var retried = sessionRetryDelay > 0;
        sessionRetryDelay = 0;
        el.ndLogin.classList.add('nd-hidden');
        el.ndLibrary.classList.remove('nd-hidden');
        setStatus('Sesión restaurada. Preparando reproducción directa…', false);
        playbackReportSupported = null;
        // Si mientras se reintentaba ya empezó a sonar algo (por ejemplo el DJ), no se reemplaza.
        if (!(retried && (localPlaybackClaimed || !el.ndAudio.paused))) restoreLastPlayback();
        loadDirectIndex();
        startNowPlayingPolling();
      })
      .catch(function (error) {
        if (!(error && error.subsonicRejected) && retrySessionLater()) return;
        sessionRetryDelay = 0;
        sessionWasRejected = !!(error && error.subsonicRejected);
        auth = null;
        sessionStorage.removeItem(APP_KEY);
        el.ndLogin.classList.remove('nd-hidden');
        setStatus('La sesión anterior venció o Navidrome no está disponible. Vuelve a conectar.', true);
        decorateRows();
      });
  }

  function arr(x) {
    return !x ? [] : Array.isArray(x) ? x : [x];
  }
  function loadAlbums(reset) {
    if (!auth) {
      setStatus('Conecta primero con Navidrome.', true);
      return;
    }
    if (reset) {
      albumOffset = 0;
      el.ndAlbums.innerHTML = '';
      el.ndMoreAlbums.classList.add('nd-hidden');
    }
    setStatus('Cargando álbumes…', false);
    api('getAlbumList2', { type: 'alphabeticalByName', size: 48, offset: albumOffset })
      .then(function (d) {
        var list = arr(d.albumList2 && d.albumList2.album);
        renderAlbums(list);
        albumOffset += list.length;
        el.ndMoreAlbums.classList.toggle('nd-hidden', list.length < 48);
        setStatus(list.length ? 'Álbumes cargados desde Navidrome.' : 'No hay más álbumes.', false);
      })
      .catch(function (e) {
        setStatus('No se pudieron cargar los álbumes: ' + e.message, true);
      });
  }
  // 300 px para listas; el reproductor pide 1000 px (antes salía pixelada, 2026-11-24).
  function coverUrl(id, size) {
    return apiUrl('getCoverArt', { id: id, size: size || 300 });
  }
  function apiUrl(method, params) {
    var u = new URL('/rest/' + method + '.view', serverOrigin),
      all = Object.assign(
        {
          u: username,
          t: auth.token,
          s: auth.salt,
          v: '1.16.1',
          c: deviceName || 'BibliotecaMusical',
          f: 'json',
        },
        params || {},
      );
    Object.keys(all).forEach(function (k) {
      u.searchParams.set(k, String(all[k]));
    });
    return u.toString();
  }
  function renderAlbums(list) {
    if (!list.length && !albumOffset) {
      el.ndAlbums.innerHTML = '<p class="nd-empty">No se encontraron álbumes.</p>';
      return;
    }
    list.forEach(function (a) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'nd-album';
      if (a.coverArt) {
        var im = document.createElement('img');
        im.alt = '';
        im.loading = 'lazy';
        im.src = coverUrl(a.coverArt);
        b.appendChild(im);
      } else {
        var ph = document.createElement('span');
        ph.className = 'nd-cover-placeholder';
        ph.textContent = '♫';
        b.appendChild(ph);
      }
      var name = document.createElement('span');
      name.className = 'nd-album-label';
      name.textContent = a.name || 'Álbum sin título';
      var artist = document.createElement('small');
      artist.textContent = a.artist || 'Artista desconocido';
      b.appendChild(name);
      b.appendChild(artist);
      b.onclick = function () {
        showAlbum(a.id, a.name);
      };
      el.ndAlbums.appendChild(b);
    });
  }
  function showAlbum(id, name) {
    el.ndResultsTitle.textContent = name || 'Canciones del álbum';
    el.ndResults.innerHTML = '<p class="nd-empty">Cargando canciones…</p>';
    api('getAlbum', { id: id })
      .then(function (d) {
        var a = d.album || {};
        renderTracks(arr(a.song), a.name || name || 'Álbum');
      })
      .catch(function (e) {
        el.ndResults.innerHTML = '<p class="nd-empty">No se pudo abrir el álbum.</p>';
        setStatus('Error al cargar el álbum: ' + e.message, true);
      });
  }
  function searchSongs(q) {
    if (!q) {
      setStatus('Escribe algo para buscar.', true);
      return Promise.resolve([]);
    }
    var linkingKey = String(catalogLinkTargetKey || '');
    setStatus('Buscando en Navidrome…', false);
    el.ndResultsTitle.textContent = linkingKey
      ? 'Vincular con canción de la biblioteca'
      : 'Resultados de búsqueda';
    el.ndResults.innerHTML = '<p class="nd-empty">Buscando canciones…</p>';
    return api('search3', {
      query: q,
      songCount: 100,
      songOffset: 0,
      albumCount: 0,
      albumOffset: 0,
      artistCount: 0,
      artistOffset: 0,
    })
      .then(function (d) {
        var list = arr(d.searchResult3 && d.searchResult3.song);
        renderTracks(list, 'Resultados');
        if (linkingKey)
          setStatus(
            list.length
              ? 'Elige la pista correcta y pulsa «Vincular y reproducir» para guardarla.'
              : 'Navidrome no encontró esta canción. Puedes escanear su biblioteca y volver a buscar.',
            !list.length,
          );
        else
          setStatus(
            list.length ? list.length + ' canciones encontradas.' : 'No se encontraron canciones.',
            false,
          );
        return list;
      })
      .catch(function (e) {
        setStatus('La búsqueda falló: ' + e.message, true);
        throw e;
      });
  }
  function startNavidromeLibraryScan() {
    if (navidromeScanInProgress) return;
    var query = el.ndSearch.value.trim(),
      button = el.ndResults.querySelector('.nd-scan-library');
    navidromeScanInProgress = true;
    if (button) {
      button.disabled = true;
      button.textContent = 'Escaneando…';
    }
    setStatus('Solicitando un escaneo incremental a Navidrome…', false);
    function poll(attempt) {
      return api('getScanStatus', {}).then(function (data) {
        var status = data.scanStatus || {};
        if (!status.scanning) return status;
        if (attempt >= 180) throw Error('Navidrome sigue escaneando. Espera un poco y vuelve a buscar.');
        setStatus(
          'Navidrome está escaneando su biblioteca…' +
            (status.count ? ' ' + Number(status.count).toLocaleString('es') + ' elementos revisados.' : ''),
          false,
        );
        return new Promise(function (resolve) {
          setTimeout(resolve, 1500);
        }).then(function () {
          return poll(attempt + 1);
        });
      });
    }
    api('startScan', {})
      .catch(function (startError) {
        return api('getScanStatus', {}).then(function (data) {
          if (data.scanStatus && data.scanStatus.scanning) return null;
          throw startError;
        });
      })
      .then(function () {
        setStatus('Escaneo iniciado. Esperando a que termine…', false);
        return new Promise(function (resolve) {
          setTimeout(resolve, 1200);
        }).then(function () {
          return poll(0);
        });
      })
      .then(function () {
        navidromeScanInProgress = false;
        setStatus('Escaneo terminado. Buscando la canción…', false);
        return searchSongs(query);
      })
      .catch(function (error) {
        navidromeScanInProgress = false;
        if (button) {
          button.disabled = false;
          button.textContent = 'Escanear biblioteca de Navidrome';
        }
        var message = /admin|forbidden|permission|privilege|403/i.test(error.message)
          ? 'Tu cuenta de Navidrome necesita permisos de administrador para iniciar el escaneo. Inicia el escaneo desde Navidrome y vuelve a buscar.'
          : 'No se pudo completar el escaneo de Navidrome: ' + error.message;
        setStatus(message, true);
      });
  }
  function formatDuration(s) {
    s = Number(s || 0);
    return !Number.isFinite(s) || s <= 0
      ? ''
      : Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  }
  function durationSeconds(value) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
    var text = String(value || '').trim();
    if (!text) return 0;
    if (/^\d+(?:\.\d+)?$/.test(text)) {
      var numeric = Number(text);
      return Number.isFinite(numeric) && numeric > 0 ? numeric : 0;
    }
    var parts = text.split(':').map(Number);
    if ((parts.length === 2 || parts.length === 3) && parts.every(Number.isFinite)) {
      var seconds = 0;
      parts.forEach(function (part) {
        seconds = seconds * 60 + part;
      });
      return seconds > 0 ? seconds : 0;
    }
    return 0;
  }
  function trackDurationSeconds(track) {
    var duration = durationSeconds(track && track.duration);
    if (duration) return duration;
    if (track && currentTrack && String(track.id || '') === String(currentTrack.id || '') && el.ndAudio) {
      duration = durationSeconds(el.ndAudio.duration);
      if (duration) {
        track.duration = duration;
        return duration;
      }
    }
    var songs = catalogSongs(),
      key = String((track && (track.catalogKey || '')) || currentCatalogKey || ''),
      song =
        songs.find(function (item) {
          return key && String(item.key) === key;
        }) ||
        songs.find(function (item) {
          return track && track.id && String(item.navidromeId || '') === String(track.id);
        }) ||
        songs.find(function (item) {
          return track && norm(item.title) === norm(track.title) && norm(item.artist) === norm(track.artist);
        });
    duration = durationSeconds(song && song.duration);
    if (track && duration) track.duration = duration;
    return duration;
  }
  function formatRemaining(duration, position) {
    duration = durationSeconds(duration);
    position = Math.max(0, Number(position) || 0);
    return duration ? '-' + (formatDuration(Math.max(0, duration - position)) || '0:00') : '--:--';
  }
  function renderTracks(list, label) {
    el.ndResults.innerHTML = '';
    if (!list.length) {
      var empty = document.createElement('p');
      empty.className = 'nd-empty';
      empty.textContent = 'No hay canciones disponibles en Navidrome.';
      el.ndResults.appendChild(empty);
      if (catalogLinkTargetKey) {
        var hint = document.createElement('p');
        hint.className = 'nd-empty';
        hint.textContent = 'Es posible que Navidrome todavía no haya escaneado el archivo.';
        var scan = document.createElement('button');
        scan.type = 'button';
        scan.className = 'nd-scan-library';
        scan.textContent = navidromeScanInProgress ? 'Escaneando…' : 'Escanear biblioteca de Navidrome';
        scan.disabled = navidromeScanInProgress;
        scan.onclick = startNavidromeLibraryScan;
        el.ndResults.append(hint, scan);
      }
      return;
    }
    list.forEach(function (t, i) {
      var row = document.createElement('div');
      row.className = 'nd-track';
      if (catalogLinkTargetKey) row.classList.add('is-linking');
      var info = document.createElement('div');
      info.className = 'nd-track-info';
      var title = document.createElement('strong');
      title.textContent = t.title || 'Canción sin título';
      var sub = document.createElement('span');
      sub.textContent = [t.artist, t.album].filter(Boolean).join(' · ') || label || '';
      info.appendChild(title);
      info.appendChild(sub);
      var dur = document.createElement('span');
      dur.className = 'nd-duration';
      dur.textContent = formatDuration(t.duration);
      var play = document.createElement('button');
      play.type = 'button';
      play.className = 'nd-play';
      play.textContent = '▶';
      play.title = 'Reproducir ' + (t.title || '');
      play.setAttribute('aria-label', play.title);
      play.onclick = function () {
        playTrack(list, i);
      };
      row.appendChild(info);
      row.appendChild(dur);
      row.appendChild(play);
      if (catalogLinkTargetKey) {
        var targetKey = String(catalogLinkTargetKey),
          link = document.createElement('button');
        link.type = 'button';
        link.className = 'nd-link-track';
        link.textContent = 'Vincular y reproducir';
        link.title = 'Guardar esta pista como la asociación de Navidrome para la canción de tu biblioteca';
        link.onclick = function () {
          linkNavidromeTrack(targetKey, t);
        };
        row.appendChild(link);
      }
      el.ndResults.appendChild(row);
    });
  }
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
  function parseLrc(text) {
    var lines = [],
      offset = 0;
    String(text || '')
      .split(/\r?\n/)
      .forEach(function (raw) {
        var om = raw.match(/^\[offset:([+-]?\d+)\]/i);
        if (om) {
          offset = Number(om[1]) || 0;
          return;
        }
        var tags = raw.match(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g);
        if (!tags) return;
        var value = raw.replace(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g, '').trim();
        tags.forEach(function (tag) {
          var m = tag.match(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/);
          if (!m) return;
          var frac = m[3] || '0',
            ms = Math.round(Number(m[1]) * 60000 + Number(m[2]) * 1000 + Number((frac + '00').slice(0, 3)));
          lines.push({ start: ms, value: value });
        });
      });
    lines.sort(function (a, b) {
      return a.start - b.start;
    });
    return { lines: lines, offset: offset };
  }
  function isMusicOnlyLyric(value) {
    var text = String(value || '').replace(/\s+/g, '');
    return !text || /^[♪♫♩♬♭♮♯🎵🎶]+$/u.test(text);
  }
  function cleanLyricLines(lines) {
    return (Array.isArray(lines) ? lines : [])
      .map(function (line) {
        return { start: Number(line && line.start) || 0, value: String((line && line.value) || '').trim() };
      })
      .filter(function (line) {
        return !isMusicOnlyLyric(line.value);
      });
  }
  function cleanLyricRaw(raw) {
    return String(raw || '')
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .filter(function (line) {
        var value = line.replace(/\[(?:\d{1,2}:\d{2}(?:[.:]\d{1,3})?|offset:[^\]]+)\]/gi, '').trim();
        return value === '' ? !isMusicOnlyLyric(line.trim()) : !isMusicOnlyLyric(value);
      })
      .join('\n')
      .trim();
  }
  function formatLrcTime(ms) {
    var total = Math.max(0, Number(ms) || 0),
      minutes = Math.floor(total / 60000),
      seconds = Math.floor((total % 60000) / 1000),
      hundredths = Math.floor((total % 1000) / 10);
    return (
      '[' +
      String(minutes).padStart(2, '0') +
      ':' +
      String(seconds).padStart(2, '0') +
      '.' +
      String(hundredths).padStart(2, '0') +
      ']'
    );
  }
  function editableLyricsText(result) {
    if (result && Array.isArray(result.lines)) {
      var lines = cleanLyricLines(result.lines),
        body = lines
          .map(function (line) {
            return (result.synced ? formatLrcTime(line.start) : '') + line.value;
          })
          .join('\n');
      return (
        (Number(result.offset) || 0 ? '[offset:' + String(Number(result.offset) || 0) + ']\n' : '') + body
      );
    }
    return cleanLyricRaw((result && result.rawText) || '');
  }
  function drawLyrics(lines, synced, offset) {
    clearChildren(el.npLyrics);
    el.npLyrics.classList.remove('is-instrumental');
    lyricsLines = cleanLyricLines(lines).sort(function (a, b) {
      return Number(a.start || 0) - Number(b.start || 0);
    });
    lyricsOffset = Number(offset) || 0;
    activeLyricIndex = -1;
    if (!lyricsLines.length) {
      stopLyricsAnimation();
      el.npLyrics.textContent = 'Parece que aún no tenemos la letra de esta canción, ¿te animas a incluirla?';
      return;
    }
    lyricsLines.forEach(function (line, i) {
      var row = document.createElement('div');
      row.className = 'np-lyric-line';
      row.dataset.index = String(i);
      row.textContent = line.value;
      if (!synced) row.classList.add('np-lyric-plain');
      el.npLyrics.appendChild(row);
    });
    if (!synced) el.npLyrics.setAttribute('aria-label', 'Letra sin sincronización');
    else el.npLyrics.setAttribute('aria-label', 'Letra sincronizada');
    updateSyncedLyrics();
    syncLyricsAnimation();
  }
  function updateSyncedLyrics() {
    if (!lyricsLines.length || !el.npLyrics || !el.ndAudio) return;
    var pos = currentDisplayPositionMs(),
      index = -1;
    if (!Number.isFinite(pos)) return;
    for (var i = 0; i < lyricsLines.length; i++) {
      var start = Number(lyricsLines[i].start);
      if (Number.isFinite(start) && start + lyricsOffset <= pos) index = i;
      else if (Number.isFinite(start) && start + lyricsOffset > pos) break;
    }
    if (index === activeLyricIndex) return;
    activeLyricIndex = index;
    var rows = el.npLyrics.querySelectorAll('.np-lyric-line');
    rows.forEach(function (row) {
      row.classList.toggle('is-current', Number(row.dataset.index) === index);
    });
    if (index >= 0 && rows[index]) {
      var box = el.npLyrics.getBoundingClientRect(),
        line = rows[index].getBoundingClientRect();
      el.npLyrics.scrollTop += line.top - box.top - (el.npLyrics.clientHeight - line.height) / 2;
    }
  }
  function setCatalogLyricStatus(track, available) {
    var catalog = catalogSongs(),
      song = catalog.find(function (s) {
        return (
          track &&
          ((track.catalogKey && String(s.key) === String(track.catalogKey)) ||
            (s.navidromeId && String(s.navidromeId) === String(track.id)))
        );
      });
    if (!song) return;
    var changed = song.lyricsDetected !== !!available || !song.lyricsCheckedAt;
    if (changed) {
      song.lyricsDetected = !!available;
      song.lyricsCheckedAt = new Date().toISOString();
      persistCatalog();
    }
  }
  function classicLyricsByTrack(track) {
    function request(meta) {
      return api('getLyrics', { artist: meta.artist || '', title: meta.title || '' }).then(
        function (r) {
          var raw = r.lyrics,
            txt = typeof raw === 'string' ? raw : (raw && (raw.value || raw.lyrics)) || '';
          return { ok: true, rawText: String(txt || '') };
        },
        function () {
          return { ok: false, rawText: '' };
        },
      );
    }
    return api('getSong', { id: track.id }).then(
      function (response) {
        var native = response.song || null,
          candidates = [];
        if (native && (native.title || native.artist)) candidates.push(native);
        if (track && (track.title || track.artist)) candidates.push(track);
        var unique = [],
          seen = {};
        candidates.forEach(function (meta) {
          var key = norm(meta.title) + '|' + norm(meta.artist);
          if (!seen[key]) {
            seen[key] = true;
            unique.push(meta);
          }
        });
        var index = 0,
          checked = false;
        function next() {
          if (index >= unique.length) return Promise.resolve({ ok: checked, rawText: '' });
          var meta = unique[index++];
          return request(meta).then(function (result) {
            checked = checked || result.ok;
            if (result.rawText) return result;
            return next();
          });
        }
        return next();
      },
      function () {
        return request(track);
      },
    );
  }
  var instrumentalTextPromise = null;
  function loadInstrumentalText() {
    if (!instrumentalTextPromise)
      instrumentalTextPromise = fetch('./lrcs%20instrumental.txt?v=20261105-lyrics-v21', {
        cache: 'force-cache',
      })
        .then(function (response) {
          if (!response.ok) throw Error('HTTP ' + response.status);
          return response.text();
        })
        .then(function (text) {
          return String(text || '')
            .replace(/^\uFEFF/, '')
            .trim();
        })
        .catch(function () {
          return 'INSTRUMENTAL';
        });
    return instrumentalTextPromise;
  }
  function showInstrumentalMarquee() {
    lyricsLines = [];
    activeLyricIndex = -1;
    clearChildren(el.npLyrics);
    el.npLyrics.classList.add('is-instrumental');
    el.npLyrics.setAttribute('aria-label', 'Visual instrumental');
    var viewport = document.createElement('div'),
      track = document.createElement('pre');
    viewport.className = 'np-instrumental-marquee';
    track.className = 'np-instrumental-marquee-track';
    track.textContent = 'Cargando visual instrumental…';
    viewport.appendChild(track);
    el.npLyrics.appendChild(viewport);
    loadInstrumentalText().then(function (text) {
      if (track.isConnected) track.textContent = text || 'INSTRUMENTAL';
    });
  }
  function fetchEditableLyricsForCatalog(key) {
    return resolveCatalogTrack(key)
      .then(function (track) {
        return api('getLyricsBySongId', { id: track.id })
          .then(function (response) {
            var list = (response.lyricsList && response.lyricsList.structuredLyrics) || [];
            if (!Array.isArray(list)) list = list ? [list] : [];
            var structured =
              list.find(function (item) {
                return item.synced && cleanLyricLines(item.line).length;
              }) ||
              list.find(function (item) {
                return cleanLyricLines(item.line).length;
              });
            if (structured)
              return {
                lines: structured.line,
                synced: !!structured.synced,
                offset: Number(structured.offset) || 0,
                source: 'Navidrome',
              };
            return classicLyricsByTrack(track).then(function (result) {
              return { rawText: result.rawText || '', synced: false, source: 'Navidrome' };
            });
          })
          .catch(function () {
            return classicLyricsByTrack(track).then(function (result) {
              return { rawText: result.rawText || '', synced: false, source: 'Navidrome' };
            });
          });
      })
      .then(function (result) {
        var editable = editableLyricsText(result);
        if (!editable) throw Error('No se encontró una letra disponible para importar.');
        return { text: editable, synced: !!result.synced, source: result.source || 'Navidrome' };
      });
  }
  function loadLyrics(track) {
    var request = ++lyricsRequestId;
    lyricsLines = [];
    activeLyricIndex = -1;
    el.npLyrics.textContent = 'Buscando letra sincronizada…';
    function catalogSong() {
      var all = catalogSongs(),
        key = track && (track.catalogKey || currentCatalogKey);
      return (
        all.find(function (s) {
          return key && String(s.key) === String(key);
        }) ||
        all.find(function (s) {
          return track && s.navidromeId && String(s.navidromeId) === String(track.id);
        }) ||
        null
      );
    }
    var savedSong = catalogSong();
    if (savedSong && savedSong.instrumental) {
      setCatalogLyricStatus(track, false);
      showInstrumentalMarquee();
      return;
    }
    function showRaw(raw) {
      raw = cleanLyricRaw(raw);
      if (!raw) return false;
      var parsed = parseLrc(raw);
      if (parsed.lines.length) drawLyrics(parsed.lines, true, parsed.offset);
      else
        drawLyrics(
          raw.split(/\r?\n/).map(function (value) {
            return { value: value };
          }),
          false,
          0,
        );
      return true;
    }
    function fromSaved() {
      var song = catalogSong();
      if (!song) return Promise.resolve(null);
      if (String(song.lyricsText || '').trim()) return Promise.resolve({ rawText: song.lyricsText });
      var source = String(song.lyricsSource || song.lyricsUrl || song.lyricsPath || '').trim();
      try {
        var url = new URL(source, location.href);
        if (!/^https?:$/.test(url.protocol) || !/(\.lrc|\.txt)$/i.test(url.pathname))
          return Promise.resolve(null);
        return fetch(url.toString(), { cache: 'no-store' })
          .then(function (r) {
            if (!r.ok) throw Error('HTTP ' + r.status);
            return r.text();
          })
          .then(function (text) {
            text = String(text || '')
              .replace(/^\uFEFF/, '')
              .trim();
            if (text && song) {
              song.lyricsText = text;
              persistCatalog();
            }
            return text ? { rawText: text } : null;
          })
          .catch(function () {
            return null;
          });
      } catch (_) {
        return Promise.resolve(null);
      }
    }
    function fromClassic() {
      return classicLyricsByTrack(track).then(function (result) {
        return result && result.rawText ? { rawText: result.rawText } : null;
      });
    }
    function fromNavidrome() {
      return api('getLyricsBySongId', { id: track.id })
        .then(function (r) {
          var list = (r.lyricsList && r.lyricsList.structuredLyrics) || [];
          if (!Array.isArray(list)) list = list ? [list] : [];
          var synced =
            list.find(function (x) {
              return x.synced && Array.isArray(x.line) && x.line.length;
            }) ||
            list.find(function (x) {
              return Array.isArray(x.line) && x.line.length;
            });
          if (synced)
            return {
              lines: synced.line.map(function (x) {
                return { start: Number(x.start) || 0, value: x.value || '' };
              }),
              synced: !!synced.synced,
              offset: Number(synced.offset) || 0,
            };
          return fromClassic();
        })
        .catch(function () {
          return fromClassic();
        });
    }
    fromSaved()
      .then(function (saved) {
        if (saved) return saved;
        return fromNavidrome();
      })
      .then(function (result) {
        if (request !== lyricsRequestId || !displayTrack || String(displayTrack.id) !== String(track.id))
          return;
        if (result && result.lines) {
          setCatalogLyricStatus(track, true);
          drawLyrics(result.lines, result.synced, result.offset);
          return;
        }
        var raw = (result && result.rawText) || '';
        if (raw) {
          setCatalogLyricStatus(track, true);
          showRaw(raw);
          return;
        }
        setCatalogLyricStatus(track, false);
        drawLyrics([], false, 0);
      })
      .catch(function () {
        if (request === lyricsRequestId) drawLyrics([], false, 0);
      });
  }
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
  function catalogSongs() {
    var b = window.__musicCatalogBridge;
    return b && b.getSongs ? b.getSongs() : [];
  }
  function persistCatalog() {
    var b = window.__musicCatalogBridge;
    if (b && b.getCatalog && b.setCatalog) b.setCatalog(b.getCatalog(), false);
  }
  // Guardar una reproducción contada (2026-12-03, TV Gym): antes se redibujaba toda la biblioteca (428
  // filas) dos veces por canción y en el Fire TV la página se congelaba 3 a 5 s, lo justo para dejar sin
  // reserva el audio. Ahora se guarda igual (navegador + sincronización) pero solo se actualiza la cifra de
  // esa canción en la tabla; el resto de la biblioteca se ve al día en su próximo redibujo normal.
  function persistPlayedSong(key) {
    var b = window.__musicCatalogBridge;
    if (b && b.saveSongCounts) b.saveSongCounts([key]);
    else persistCatalog();
  }
  function newEventId() {
    try {
      return crypto.randomUUID();
    } catch (_) {
      return 'play-' + Date.now() + '-' + Math.random().toString(36).slice(2);
    }
  }
  function beginPlayLog() {
    if (
      !currentTrack ||
      activePlayLog ||
      (window.personalMusicMultiroom && window.personalMusicMultiroom.isFollower())
    )
      return;
    var song = catalogSongs().find(function (x) {
        return currentCatalogKey && String(x.key) === String(currentCatalogKey);
      }),
      key = String(currentCatalogKey || 'navidrome:' + String(currentTrack.id || ''));
    activePlayLog = {
      eventId: newEventId(),
      key: key,
      title: String((song && song.title) || currentTrack.title || ''),
      artist: String((song && song.artist) || currentTrack.artist || ''),
      album: String((song && song.album) || currentTrack.album || ''),
      startedAt: new Date().toISOString(),
      device: deviceName,
      mode: djContinuousMode ? 'DJ' : shuffleEnabled ? 'aleatorio' : 'secuencia',
    };
  }
  function finishPlayLog() {
    if (!activePlayLog) return;
    var log = activePlayLog;
    activePlayLog = null;
    var watched = videoWatchCatalogKey && String(videoWatchCatalogKey) === String(log.key) ? videoListenedSeconds : 0,
      heard = listenedSeconds + watched;
    var duration = Number(el.ndAudio.duration) || trackDurationSeconds(currentTrack) || 0,
      early = !playRecorded && duration > 0 && heard < duration * 0.2;
    var body = {
      eventId: log.eventId,
      key: log.key,
      title: log.title,
      artist: log.artist,
      album: log.album,
      startedAt: log.startedAt,
      endedAt: new Date().toISOString(),
      status: playRecorded
        ? 'counted'
        : early
          ? pendingNextRequested
            ? 'next_before_20_percent'
            : 'changed_before_20_percent'
          : 'not_counted',
      device: log.device,
      mode: log.mode,
      elapsedSeconds: heard,
    };
    if (watched) videoListenedSeconds = 0;
    fetch('/api/play-log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
    }).catch(function () {});
  }
  function recordPlayback() {
    if (window.personalMusicMultiroom && window.personalMusicMultiroom.isFollower()) return;
    if (!currentTrack || !currentCatalogKey) return;
    var song = catalogSongs().find(function (x) {
      return String(x.key) === String(currentCatalogKey);
    });
    if (!song) return;
    song.playCount = (Number(song.playCount) || 0) + 1;
    song.lastPlayedAt = Date.now();
    persistPlayedSong(song.key);
    var payload = {
      eventId: newEventId(),
      key: String(song.key),
      title: String(song.title || ''),
      artist: String(song.artist || ''),
      album: String(song.album || ''),
      navidromeId: String(currentTrack.id || ''),
      clientCount: Number(song.playCount),
      playedAt: new Date().toISOString(),
    };
    fetch('/api/play', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store',
    })
      .then(function (r) {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then(function (d) {
        var latest = catalogSongs().find(function (item) { return String(item.key) === payload.key; });
        if (latest && !Number(latest.playCountManualUpdatedAt) && d.count > Number(latest.playCount || 0)) {
          latest.playCount = d.count;
          persistPlayedSong(latest.key);
        }
        el.ndPlaybackNote.textContent = 'Reproducción guardada en tu biblioteca.';
      })
      .catch(function () {
        el.ndPlaybackNote.textContent = 'Reproducción contada en este dispositivo; el servicio no respondió.';
      });
  }
  function norm(s) {
    return String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }
  function scoreTrack(s, t) {
    var st = norm(s.title),
      tt = norm(t.title),
      sa = norm(s.artist),
      ta = norm(t.artist),
      sb = norm(s.album),
      tb = norm(t.album);
    if (!st || !tt) return 0;
    var n = st === tt ? 10 : tt.indexOf(st) >= 0 || st.indexOf(tt) >= 0 ? 4 : 0;
    if (sa && sa !== 'artista por identificar' && sa !== 'artista desconocido')
      n += ta === sa ? 9 : ta.indexOf(sa) >= 0 || sa.indexOf(ta) >= 0 ? 5 : 0;
    else if (ta) n++;
    if (sb && tb && sb === tb) n += 3;
    return n;
  }
  function localTrackPath(path) {
    return String(path || '').replace(/\\/g, '/').replace(/^\/+/, '').replace(/^music\//i, '')
      .normalize('NFC').toLowerCase();
  }
  function bestTrack(s, list) {
    var paths = new Set((s.files || []).map(function (file) {
      return localTrackPath(file && file.path);
    }).filter(Boolean));
    var unknown = ['artista por identificar', 'artista desconocido'].includes(norm(s.artist)),
      highest = (unknown ? 10 : 15) - 1,
      best = null,
      tied = false;
    list.forEach(function (t) {
      if (!t || !t.id) return;
      var score = paths.has(localTrackPath(t.path)) ? 100 : scoreTrack(s, t);
      if (score > highest) {
        highest = score;
        best = t;
        tied = false;
      } else if (score === highest && best && String(best.id) !== String(t.id)) {
        tied = true;
      }
    });
    return tied ? null : best;
  }
  // Respaldo (añadido 2026-11-25): enlaza canciones cuyo artista en el catálogo no coincide con la etiqueta de
  // Navidrome (p. ej. "05. NicoJP" o "AlcolirykozJerónimo"). Solo se usa si bestTrack no encontró nada: exige
  // el mismo título (o el del nombre del archivo), la misma extensión y una sola candidata, confirmada por la
  // duración o por alguna palabra del artista. Si hay duda, no enlaza.
  function trackByFileFallback(s, list) {
    var file = (s && s.files && s.files[0]) || {},
      name = String(file.name || String(file.path || '').split('/').pop() || '').replace(/\.[a-z0-9]+$/i, ''),
      ext = String(file.ext || '').toLowerCase(),
      fromName = name.indexOf(' - ') >= 0 ? name.split(' - ').slice(1).join(' - ') : '',
      titles = [norm(s.title), norm(fromName), norm(String(s.title || '').replace(/\s*[([].*$/, ''))].filter(
        Boolean,
      ),
      wanted = durationSeconds(s.duration),
      artistWords = norm(s.artist + ' ' + name)
        .split(' ')
        .filter(function (w) {
          return w.length > 3 && !/^\d+$/.test(w);
        });
    var candidates = list.filter(function (t) {
      var title = norm(t.title),
        bare = norm(String(t.title || '').replace(/\s*[([].*$/, ''));
      if (!title || (titles.indexOf(title) < 0 && titles.indexOf(bare) < 0)) return false;
      if (ext && t.suffix && String(t.suffix).toLowerCase() !== ext) return false;
      var sameLength = wanted > 0 && Number(t.duration) > 0 && Math.abs(Number(t.duration) - wanted) <= 2,
        artist = norm((t.artist || '') + ' ' + (t.album || '') + ' ' + (t.path || ''));
      return (
        sameLength ||
        artistWords.some(function (w) {
          return artist.indexOf(w) >= 0;
        })
      );
    });
    return candidates.length === 1 ? candidates[0] : null;
  }
  function saveCatalogTrack(song, t, shouldPersist) {
    if (!song || !t || !t.id) return null;
    var previousOwner = catalogSongs().find(function (other) {
      return other.key !== song.key && other.navidromeId && String(other.navidromeId) === String(t.id);
    });
    if (previousOwner && String(song.navidromeId || '') !== String(t.id)) return null;
    song.navidromeId = String(t.id);
    song.navidromePlayCount = Number(t.playCount) || 0;
    song.navidromeCoverArt = t.coverArt || song.navidromeCoverArt || '';
    if (!Number(song.playCountManualUpdatedAt))
      song.playCount = Math.max(Number(song.playCount) || 0, Number(t.playCount) || 0);
    if ((!song.duration || song.duration === 0 || song.duration === '0') && t.duration)
      song.duration = formatDuration(t.duration);
    var mapped = Object.assign({}, t, {
      catalogKey: song.key,
      catalogLyrics: !!song.lyrics || song.lyricsDetected === true,
    });
    directTrackByKey[String(song.key)] = mapped;
    if (shouldPersist !== false) {
      persistCatalog();
      decorateRows();
    }
    return mapped;
  }
  function fromCatalog(s) {
    return {
      id: s.navidromeId,
      title: s.title,
      artist: s.artist,
      album: s.album,
      duration: durationSeconds(s.duration),
      playCount: s.navidromePlayCount || 0,
      coverArt: s.navidromeCoverArt || '',
      artwork: s.artwork || '',
      catalogKey: s.key,
      catalogLyrics: !!s.lyrics || s.lyricsDetected === true,
    };
  }
  var DIRECT_INDEX_MISS_KEY = 'cimarronSinVinculoV1';
  function directIndexMisses() {
    try {
      return JSON.parse(localStorage.getItem(DIRECT_INDEX_MISS_KEY) || '{}') || {};
    } catch (_) {
      return {};
    }
  }
  function rememberDirectIndexMisses(searched) {
    var misses = directIndexMisses(),
      now = Date.now();
    Object.keys(misses).forEach(function (key) {
      if (directTrackByKey[key] || now - misses[key] >= 24 * 3600 * 1000) delete misses[key];
    });
    searched.forEach(function (s) {
      if (s && s.key && !directTrackByKey[String(s.key)]) misses[String(s.key)] = now;
    });
    try {
      localStorage.setItem(DIRECT_INDEX_MISS_KEY, JSON.stringify(misses));
    } catch (_) {}
  }
  function loadDirectIndex() {
    if (!auth || directIndexLoading) return;
    var songs = catalogSongs();
    if (!songs.length) {
      directTrackByKey = {};
      directIndexReady = true;
      decorateRows();
      return;
    }
    directIndexLoading = true;
    directIndexReady = false;
    directTrackByKey = {};
    var todo = [];
    songs.forEach(function (s) {
      if (s.navidromeId) directTrackByKey[s.key] = fromCatalog(s);
      else todo.push(s);
    });
    // 2026-11-27: las canciones que Navidrome no tiene se buscaban de nuevo en cada arranque, recorriendo
    // toda la biblioteca (unos 25 s en el televisor, ocupando la red mientras el DJ intentaba sonar). Ahora
    // se recuerdan 24 h y se omiten; una canción nueva o editada se sigue buscando como siempre.
    var directMisses = directIndexMisses(),
      directNow = Date.now();
    todo = todo.filter(function (s) {
      return !(directMisses[s.key] && directNow - directMisses[s.key] < 24 * 3600 * 1000);
    });
    if (!todo.length) {
      directIndexLoading = false;
      directIndexReady = true;
      decorateRows();
      setStatus('Reproducción directa lista.', false);
      return;
    }
    decorateRows();
    el.ndPlaybackNote.textContent = 'Preparando reproducción directa…';
    setStatus('Vinculando canciones con Navidrome…', false);
    function bulk(offset, all) {
      return api('search3', {
        query: '',
        songCount: 500,
        songOffset: offset,
        albumCount: 0,
        albumOffset: 0,
        artistCount: 0,
        artistOffset: 0,
      })
        .then(function (d) {
          var part = arr(d.searchResult3 && d.searchResult3.song);
          all = all.concat(part);
          return part.length < 500 || offset + part.length >= 10000 ? all : bulk(offset + part.length, all);
        })
        .catch(function () {
          return all;
        });
    }
    var linked = false;
    function saveMap(s, t) {
      if (!saveCatalogTrack(s, t, false)) return false;
      linked = true;
      return true;
    }
    bulk(0, [])
      .then(function (all) {
        var rem = [];
        todo.forEach(function (s) {
          var t = bestTrack(s, all) || trackByFileFallback(s, all);
          if (!t || !saveMap(s, t)) rem.push(s);
        });
        var cursor = 0,
          done = 0;
        function worker() {
          if (cursor >= rem.length) return Promise.resolve();
          var s = rem[cursor++];
          return api('search3', {
            query: String(s.title || '') + ' ' + String(s.artist || ''),
            songCount: 30,
            songOffset: 0,
            albumCount: 0,
            albumOffset: 0,
            artistCount: 0,
            artistOffset: 0,
          })
            .then(function (d) {
              var t = bestTrack(s, arr(d.searchResult3 && d.searchResult3.song));
              if (t) saveMap(s, t);
            })
            .catch(function () {})
            .then(function () {
              done++;
              if (done % 8 === 0 || done === rem.length) {
                el.ndPlaybackNote.textContent =
                  'Preparando reproducción directa: ' + done + ' / ' + rem.length + '…';
                setStatus('Indexando para reproducción con un toque: ' + done + ' / ' + rem.length, false);
              }
              return worker();
            });
        }
        return Promise.all(Array.from({ length: Math.min(5, rem.length) }, worker));
      })
      .then(function () {
        rememberDirectIndexMisses(todo);
        if (linked) persistCatalog();
        directIndexLoading = false;
        directIndexReady = true;
        decorateRows();
        var n = Object.keys(directTrackByKey).length;
        el.ndPlaybackNote.textContent =
          'Reproducción directa lista · ' + n + ' de ' + songs.length + ' canciones vinculadas.';
        setStatus('Reproducción directa lista: ' + n + ' canciones vinculadas.', n < songs.length);
        if (directIndexReloadPending) {
          directIndexReloadPending = false;
          loadDirectIndex();
        }
      })
      .catch(function (e) {
        directIndexLoading = false;
        directIndexReady = true;
        decorateRows();
        setStatus('No se pudo preparar la reproducción directa: ' + e.message, true);
        if (directIndexReloadPending) {
          directIndexReloadPending = false;
          loadDirectIndex();
        }
      });
  }
  function lyricsResponseHasContent(response) {
    var list = (response && response.lyricsList && response.lyricsList.structuredLyrics) || [];
    if (!Array.isArray(list)) list = list ? [list] : [];
    return list.some(function (item) {
      return (
        Array.isArray(item.line) &&
        item.line.some(function (line) {
          return String((line && line.value) || '').trim().length > 0;
        })
      );
    });
  }
  function classicLyricsHasContent(response) {
    var raw = response && response.lyrics,
      txt = typeof raw === 'string' ? raw : (raw && (raw.value || raw.lyrics)) || '';
    return String(txt || '').trim().length > 0;
  }
  function inspectTrackLyrics(track) {
    function fallback() {
      return classicLyricsByTrack(track).then(function (result) {
        return result.rawText ? true : result.ok ? false : null;
      });
    }
    return api('getLyricsBySongId', { id: track.id }).then(
      function (response) {
        if (lyricsResponseHasContent(response)) return true;
        return fallback();
      },
      function () {
        return fallback();
      },
    );
  }
  function verifyCatalogLyrics(onProgress) {
    if (!auth) return Promise.reject(Error('Conecta primero con Navidrome desde el reproductor.'));
    if (directIndexLoading || !directIndexReady)
      return Promise.reject(
        Error('Espera a que termine la vinculación inicial con Navidrome y vuelve a intentarlo.'),
      );
    var songs = catalogSongs(),
      items = songs
        .map(function (song) {
          var track = directTrackByKey[song.key] || (song.navidromeId ? fromCatalog(song) : null);
          return track && track.id ? { song: song, track: track } : null;
        })
        .filter(Boolean);
    if (!items.length)
      return Promise.reject(Error('No hay canciones vinculadas a Navidrome para consultar.'));
    var cursor = 0,
      done = 0,
      checked = 0,
      available = 0,
      errors = 0;
    function worker() {
      if (cursor >= items.length) return Promise.resolve();
      var item = items[cursor++];
      return inspectTrackLyrics(item.track)
        .then(function (found) {
          if (found === null) {
            errors++;
            return;
          }
          checked++;
          item.song.lyricsDetected = found;
          item.song.lyricsCheckedAt = new Date().toISOString();
          if (found) available++;
        })
        .catch(function () {
          errors++;
        })
        .then(function () {
          done++;
          if (typeof onProgress === 'function') onProgress(done, items.length);
          return worker();
        });
    }
    return Promise.all(Array.from({ length: Math.min(4, items.length) }, worker)).then(function () {
      persistCatalog();
      return {
        checked: checked,
        total: items.length,
        available: available,
        errors: errors,
        unmatched: songs.length - items.length,
      };
    });
  }
  function playRandomCatalogSong() {
    shufflePreference = true;
    shuffleEnabled = true;
    try {
      localStorage.setItem('personalMusicShufflePreferenceV2', 'true');
    } catch (_) {}
    setShuffleVisual();
    if (!auth) {
      el.ndDialog.showModal();
      setStatus('Conecta con Navidrome para reproducir una canción aleatoria.', true);
      el.ndPassword.focus();
      return false;
    }
    if (directIndexLoading && !directIndexReady) {
      el.ndPlaybackNote.textContent =
        'Espera a que termine de preparar toda la biblioteca para iniciar la cola aleatoria.';
      return false;
    }
    var seen = {},
      list = [];
    catalogSongs().forEach(function (song) {
      if (!song || song.excludeFromTaste === true) return;
      var t = directTrackByKey[String(song.key)] || (song.navidromeId ? fromCatalog(song) : null);
      if (!t || !t.id || seen[String(t.id)]) return;
      seen[String(t.id)] = true;
      list.push(
        linkTrackToCatalog(
          Object.assign({}, t, {
            catalogKey: song.key,
            catalogLyrics: !!song.lyrics || song.lyricsDetected === true,
          }),
        ),
      );
    });
    if (!list.length) {
      el.ndPlaybackNote.textContent = 'No hay canciones asociadas a Navidrome para reproducir.';
      return false;
    }
    var options = list
      .map(function (t, i) {
        return { track: t, index: i };
      })
      .filter(function (x) {
        return !currentTrack || String(x.track.id) !== String(currentTrack.id);
      });
    if (!options.length)
      options = list.map(function (track, index) {
        return { track: track, index: index };
      });
    var selected = options[Math.floor(Math.random() * options.length)];
    return playTrack(list, selected.index, false, false, { shuffle: true });
  }
  function playCatalogSong(key) {
    var songs = catalogSongs(),
      song = songs.find(function (x) {
        return String(x.key) === String(key);
      });
    if (!song) return;
    if (!auth) {
      el.ndDialog.showModal();
      setStatus('Conecta una vez con Navidrome para activar la reproducción directa.', true);
      el.ndPassword.focus();
      return;
    }
    var direct = directTrackByKey[key] || (song.navidromeId ? fromCatalog(song) : null);
    if (direct) {
      var list = songs
          .map(function (x) {
            var t = directTrackByKey[x.key] || (x.navidromeId ? fromCatalog(x) : null);
            return t ? Object.assign({}, t, { catalogKey: x.key, catalogLyrics: !!x.lyrics }) : null;
          })
          .filter(Boolean),
        i = list.findIndex(function (t) {
          return String(t.catalogKey) === String(key);
        });
      playTrack(list, i >= 0 ? i : 0);
      return;
    }
    if (directIndexLoading) {
      el.ndPlaybackNote.textContent = 'Preparando la biblioteca para reproducir con un toque…';
      setStatus('Espera a que termine la vinculación inicial con Navidrome.', false);
      return;
    }
    if (pendingCatalogResolve[String(key)]) return;
    el.ndPlaybackNote.textContent = 'Buscando la pista en Navidrome…';
    setStatus('Buscando una coincidencia en Navidrome…', false);
    resolveCatalogTrack(key)
      .then(function () {
        playCatalogSong(key);
      })
      .catch(function () {
        openCatalogTrackLinker(song);
      });
  }
  function enqueueCatalogSong(key) {
    var list = catalogSongs(),
      song = list.find(function (x) {
        return String(x.key) === String(key);
      });
    if (!song) return false;
    if (!auth) {
      el.ndDialog.showModal();
      setStatus('Conecta con Navidrome para añadir canciones a la cola.', true);
      return false;
    }
    function insert(t) {
      if (!t) return;
      var item = Object.assign({}, t, {
        catalogKey: String(song.key),
        catalogLyrics: !!song.lyrics || song.lyricsDetected === true,
      });
      if (!currentTrack || radioPlayback || queueIndex < 0) {
        playTrack([item], 0);
        return;
      }
      var at = queueIndex + 1;
      queue.splice(at, 0, item);
      var normalAt = normalQueue.findIndex(function (x) {
        return String(x.id) === String(currentTrack.id);
      });
      normalQueue.splice(Math.max(0, normalAt + 1), 0, item);
      queuedNextTrack = item;
      setStatus('«' + (song.title || 'Canción') + '» se reproducirá a continuación.', false);
      el.ndPlaybackNote.textContent = 'Añadida como próxima canción.';
    }
    var direct = directTrackByKey[String(key)] || (song.navidromeId ? fromCatalog(song) : null);
    if (direct) {
      insert(direct);
      return true;
    }
    resolveCatalogTrack(key)
      .then(insert)
      .catch(function (err) {
        setStatus('No se pudo añadir a la cola: ' + err.message, true);
      });
    return true;
  }
  function addButton() {
    var actions = document.querySelector('.actions');
    if (!actions || document.querySelector('.nd-open')) return;
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'nd-open';
    b.textContent = '▶ Reproductor';
    b.onclick = function () {
      el.ndDialog.showModal();
      if (!auth) el.ndPassword.focus();
    };
    var refresh = document.getElementById('refreshBtn');
    actions.insertBefore(b, refresh ? refresh.nextSibling : actions.firstChild);
  }
  function decorateRows() {
    document.querySelectorAll('.track[data-song-key]').forEach(function (row) {
      var key = row.getAttribute('data-song-key'),
        b = row.querySelector('.nd-row-play');
      if (!b) {
        b = document.createElement('button');
        b.type = 'button';
        b.className = 'nd-row-play';
        b.textContent = '▶';
        b.onclick = function (e) {
          e.stopPropagation();
          playCatalogSong(row.getAttribute('data-song-key'));
        };
        var cell = row.querySelector('.titleCell');
        if (cell) cell.insertBefore(b, cell.firstChild);
      }
      var song = catalogSongs().find(function (x) {
          return String(x.key) === String(key);
        }),
        mapped = !!(directTrackByKey[key] || (song && song.navidromeId)),
        ready = mapped && !!auth;
      b.disabled = !!auth && !ready;
      b.title = ready
        ? 'Reproducir ahora'
        : auth
          ? 'Preparando coincidencia en Navidrome'
          : 'Conecta con Navidrome para reproducir';
      b.setAttribute('aria-label', b.title);
    });
  }

  function installQueueInspector() {
    if (!el.npPlayer || document.getElementById('npQueue')) return;
    var button = document.createElement('button');
    button.id = 'npQueue';
    button.type = 'button';
    button.className = 'np-queue-button';
    button.title = 'Ver cola de reproducción';
    button.setAttribute('aria-label', 'Ver canciones siguientes');
    button.innerHTML =
      '<svg class="np-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h12M9 12h12M9 18h12M3 6h.01M3 12h.01M3 18h.01"/></svg><span class="np-queue-count" aria-hidden="true">0</span>';
    el.npNext.insertAdjacentElement('afterend', button);
    var dialog = document.createElement('dialog');
    dialog.id = 'npQueueDialog';
    dialog.className = 'np-queue-dialog';
    dialog.innerHTML =
      '<div class="np-queue-header"><div><small>REPRODUCCIÓN</small><h3>Cola de reproducción</h3></div><button type="button" class="np-queue-close" aria-label="Cerrar">×</button></div><p class="np-queue-note"></p><div class="np-queue-list"></div>';
    document.body.appendChild(dialog);
    var list = dialog.querySelector('.np-queue-list'),
      note = dialog.querySelector('.np-queue-note'),
      count = button.querySelector('.np-queue-count');
    function row(track, index, current) {
      var item = document.createElement('div');
      item.className = 'np-queue-row' + (current ? ' is-current' : '');
      var position = document.createElement('span');
      position.className = 'np-queue-position';
      position.textContent = current ? '▶' : String(index - queueIndex);
      var text = document.createElement('div');
      text.className = 'np-queue-track';
      var title = document.createElement('strong');
      title.textContent = track.title || 'Canción';
      var meta = document.createElement('small');
      meta.textContent = [track.artist, track.album].filter(Boolean).join(' · ');
      text.append(title, meta);
      item.append(position, text);
      if (!current) {
        var actions = document.createElement('div');
        actions.className = 'np-queue-actions';
        var play = document.createElement('button');
        play.type = 'button';
        play.dataset.queuePlay = String(index);
        play.title = 'Reproducir ahora';
        play.setAttribute('aria-label', 'Reproducir ahora ' + (track.title || 'canción'));
        play.textContent = '▶';
        var remove = document.createElement('button');
        remove.type = 'button';
        remove.dataset.queueRemove = String(index);
        remove.title = 'Quitar de la cola';
        remove.setAttribute('aria-label', 'Quitar de la cola ' + (track.title || 'canción'));
        remove.textContent = '×';
        actions.append(play, remove);
        item.append(actions);
      }
      return item;
    }
    function renderQueue() {
      var upcoming = Math.max(0, queue.length - Math.max(0, queueIndex + 1));
      count.textContent = String(upcoming);
      count.hidden = !upcoming;
      while (list.firstChild) list.removeChild(list.firstChild);
      if (remoteDisplayMode) {
        note.textContent =
          'La reproducción está en otro equipo. La cola completa solo puede consultarse en el dispositivo que emite el audio.';
        return;
      }
      if (!currentTrack || queueIndex < 0 || !queue.length) {
        note.textContent = 'No hay una cola activa.';
        return;
      }
      note.textContent = djContinuousMode
        ? 'Modo DJ activo: la siguiente canción se elegirá aleatoriamente al terminar la actual; no existe una lista anticipada.'
        : upcoming
          ? upcoming + ' canción(es) siguientes.'
          : 'Esta es la última canción de la cola.';
      list.appendChild(row(queue[queueIndex] || currentTrack, queueIndex, true));
      for (var i = queueIndex + 1; i < queue.length; i++) list.appendChild(row(queue[i], i, false));
    }
    button.onclick = function () {
      renderQueue();
      dialog.showModal();
    };
    dialog.querySelector('.np-queue-close').onclick = function () {
      dialog.close();
    };
    dialog.addEventListener('click', function (event) {
      if (event.target === dialog) dialog.close();
    });
    list.addEventListener('click', function (event) {
      var play = event.target.closest('[data-queue-play]'),
        remove = event.target.closest('[data-queue-remove]');
      if (play) {
        var index = Number(play.dataset.queuePlay);
        if (index > queueIndex && queue[index]) {
          stopLightDj();
          playTrack(queue, index, true, false, { shuffle: false });
          renderQueue();
        }
        return;
      }
      if (remove) {
        var at = Number(remove.dataset.queueRemove);
        if (at <= queueIndex || !queue[at]) return;
        var removed = queue.splice(at, 1)[0],
          id = String((removed && removed.id) || '');
        if (id)
          normalQueue = normalQueue.filter(function (track) {
            return String((track && track.id) || '') !== id;
          });
        if (queuedNextTrack && String(queuedNextTrack.id || '') === id) queuedNextTrack = null;
        if (el.npShuffle) el.npShuffle.disabled = queue.length < 2;
        persistLastPlayback(true);
        renderQueue();
      }
    });
    window.addEventListener('personal-music-track', renderQueue);
    setInterval(function () {
      if (dialog.open) renderQueue();
    }, 1200);
    renderQueue();
  }

  makeUI();
  addButton();
  installQueueInspector();
  window.addEventListener('pagehide', function () {
    finishPlayLog();
    persistLastPlayback(true);
  });
  if (typeof render === 'function') {
    var oldRender = render;
    render = function () {
      oldRender.apply(this, arguments);
      decorateRows();
    };
  }
  decorateRows();
  el.ndServer.value = location.protocol === 'file:' ? '' : location.origin;
  try {
    el.ndRemember.checked = !!localStorage.getItem(REMEMBER_KEY);
  } catch (_) {}
  try {
    var saved =
      JSON.parse(localStorage.getItem(REMEMBER_KEY) || 'null') ||
      JSON.parse(sessionStorage.getItem(APP_KEY) || 'null');
    if (saved) {
      el.ndServer.value = saved.serverOrigin || el.ndServer.value;
      el.ndUsername.value = saved.username || '';
    }
  } catch (_) {}
  restoreSession();
  function resolveCatalogTrack(key) {
    if (!auth) {
      el.ndDialog.showModal();
      el.ndPassword.focus();
      return Promise.reject(Error('Conecta con Navidrome para usar esta función.'));
    }
    var keyText = String(key),
      all = catalogSongs(),
      song = all.find(function (x) {
        return String(x.key) === keyText;
      });
    if (!song) return Promise.reject(Error('No se encontró la canción en el catálogo local.'));
    var direct = directTrackByKey[keyText] || (song.navidromeId ? fromCatalog(song) : null);
    if (direct)
      return Promise.resolve(
        Object.assign({}, direct, {
          catalogKey: song.key,
          catalogLyrics: !!song.lyrics || song.lyricsDetected === true,
        }),
      );
    if (pendingCatalogResolve[keyText]) return pendingCatalogResolve[keyText];
    var queries = Array.from(
      new Set(
        [String(song.title || '') + ' ' + String(song.artist || ''), String(song.title || '')]
          .map(function (q) {
            return q.trim();
          })
          .filter(Boolean),
      ),
    );
    function searchAt(index) {
      if (index >= queries.length)
        return Promise.reject(
          Error(
            'No se encontró una coincidencia segura en Navidrome para ' +
              (song.title || 'esta canción') +
              '.',
          ),
        );
      return api('search3', {
        query: queries[index],
        songCount: 60,
        songOffset: 0,
        albumCount: 0,
        albumOffset: 0,
        artistCount: 0,
        artistOffset: 0,
      }).then(
        function (d) {
          var best = bestTrack(song, arr(d.searchResult3 && d.searchResult3.song));
          if (best) return saveCatalogTrack(song, best, true);
          return searchAt(index + 1);
        },
        function () {
          return searchAt(index + 1);
        },
      );
    }
    var request = searchAt(0);
    pendingCatalogResolve[keyText] = request;
    return request.then(
      function (track) {
        delete pendingCatalogResolve[keyText];
        return Object.assign({}, track, {
          catalogKey: song.key,
          catalogLyrics: !!song.lyrics || song.lyricsDetected === true,
        });
      },
      function (error) {
        delete pendingCatalogResolve[keyText];
        throw error;
      },
    );
  }
  function linkTrackToCatalog(track) {
    if (!track) return track;
    var all = catalogSongs(),
      found = track.catalogKey && all.find(function (x) {
        return String(x.key) === String(track.catalogKey);
      });
    if (!found) {
      var matches = all.filter(function (x) {
        return x.navidromeId && String(x.navidromeId) === String(track.id);
      });
      if (matches.length === 1) found = matches[0];
      if (matches.length > 1) {
        var path = localTrackPath(track.path);
        var exact = path ? matches.filter(function (song) {
          return (song.files || []).some(function (file) { return file && localTrackPath(file.path) === path; });
        }) : [];
        if (exact.length !== 1) return track;
        found = exact[0];
      }
    }
    if (!found) {
      var n = norm(track.title) + '|' + norm(track.artist);
      found = all.find(function (x) {
        return norm(x.title) + '|' + norm(x.artist) === n;
      });
    }
    return found
      ? Object.assign({}, track, {
          catalogKey: found.key,
          catalogLyrics: !!found.lyrics || found.lyricsDetected === true,
        })
      : track;
  }
  function playLibraryTracks(tracks, index, options) {
    stopLightDj();
    var raw = (Array.isArray(tracks) ? tracks : []).filter(function (t) {
        return t && t.id;
      }),
      offlineOnly =
        raw.length &&
        raw.every(function (t) {
          return !!t.offlineUrl;
        });
    if (!auth && !offlineOnly) {
      el.ndDialog.showModal();
      el.ndPassword.focus();
      return false;
    }
    var list = raw.map(linkTrackToCatalog);
    if (!list.length) return false;
    playTrack(list, Math.max(0, Math.min(Number(index) || 0, list.length - 1)), false, false, options || {});
    return true;
  }
  function playCatalogKeys(keys, index, options) {
    stopLightDj();
    if (!auth) {
      el.ndDialog.showModal();
      el.ndPassword.focus();
      return false;
    }
    var byKey = new Map(catalogSongs().map(function (s) { return [String(s.key), s]; })),
      wanted = (keys || []).map(String),
      list = wanted
        .map(function (key) {
          var song = byKey.get(key);
          return song && (directTrackByKey[key] || (song.navidromeId ? fromCatalog(song) : null));
        })
        .filter(Boolean);
    var key = String((keys || [])[index || 0] || ''),
      at = list.findIndex(function (t) {
        return String(t.catalogKey) === key;
      });
    if (!list.length) return false;
    if (at < 0 && options && options.requireSelected) return false;
    playTrack(list, at >= 0 ? at : 0, false, false, options || {});
    return true;
  }
  function setCatalogStar(key, value) {
    return resolveCatalogTrack(key).then(function (t) {
      return api(value ? 'star' : 'unstar', { id: t.id });
    });
  }
  function rateCatalogTrack(key, value) {
    return resolveCatalogTrack(key).then(function (t) {
      return api('setRating', { id: t.id, rating: Number(value) || 0 });
    });
  }
  function playlistTracks(response) {
    var playlist = (response && response.playlist) || {},
      tracks = playlist.entry || playlist.song || [];
    return Array.isArray(tracks) ? tracks : tracks ? [tracks] : [];
  }
  function addUniqueTrackIdToPlaylist(trackId, playlistId) {
    trackId = String(trackId || '');
    playlistId = String(playlistId || '');
    if (!trackId || !playlistId) return Promise.reject(Error('Falta identificar la canción o la playlist.'));
    return api('getPlaylist', { id: playlistId }).then(function (response) {
      var exists = playlistTracks(response).some(function (track) {
        return String(track.id || '') === trackId;
      });
      if (exists) throw Error('Esta canción ya existe en la playlist.');
      return api('updatePlaylist', { playlistId: playlistId, songIdToAdd: [trackId] });
    });
  }
  function addCatalogTrackToPlaylist(key, playlistId) {
    return resolveCatalogTrack(key).then(function (t) {
      return addUniqueTrackIdToPlaylist(t.id, playlistId);
    });
  }
  function createLibraryPlaylist(name) {
    return api('createPlaylist', { name: name });
  }
  function renameLibraryPlaylist(playlistId, name) {
    name = String(name || '').trim();
    if (!name) return Promise.reject(Error('Escribe un nombre para la playlist.'));
    return api('updatePlaylist', { playlistId: playlistId, name: name });
  }
  function deleteLibraryPlaylist(playlistId) {
    return api('deletePlaylist', { id: playlistId });
  }
  function removeLibraryPlaylistTrack(playlistId, index) {
    return api('updatePlaylist', {
      playlistId: playlistId,
      songIndexToRemove: [Math.max(0, Number(index) || 0)],
    });
  }
  function reorderLibraryPlaylist(playlistId, trackIds) {
    trackIds = (trackIds || []).map(String).filter(Boolean);
    if (trackIds.length < 2) return Promise.resolve();
    var indexes = trackIds
      .map(function (_, index) {
        return index;
      })
      .reverse();
    return api('updatePlaylist', {
      playlistId: playlistId,
      songIndexToRemove: indexes,
      songIdToAdd: trackIds,
    });
  }
  function playRadioStation(station) {
    if (!station || !station.streamUrl) return false;
    if (modoControlActivo()) {
      avisarModoControl('En este equipo la radio no suena: ábrela en el equipo que quieras usar.');
      return false;
    }
    if (djContinuousMode) stopLightDj();
    if (currentTrack && currentTrack.id) reportPlayback('stopped');
    radioPlayback = true;
    suppressPauseReport = true;
    if (!el.ndAudio.paused) el.ndAudio.pause();
    setTimeout(function () {
      suppressPauseReport = false;
    }, 900);
    currentTrack = null;
    displayTrack = null;
    currentCatalogKey = '';
    queue = [];
    normalQueue = [];
    queueIndex = -1;
    queuedNextTrack = null;
    remoteDisplayMode = false;
    remotePlayback = null;
    remoteHasPosition = false;
    setRemoteControls(false);
    if (el.npShuffle) el.npShuffle.disabled = true;
    if (el.npAddPlaylist) el.npAddPlaylist.disabled = true;
    if (el.npStar) {
      el.npStar.disabled = true;
      setPlayerFavoriteVisual(false);
    }
    lyricsLines = [];
    activeLyricIndex = -1;
    setTrackLabels(station.name || 'Radio', station.homePageUrl || 'Radio en directo', '');
    setArtwork(null);
    el.npLyrics.textContent = 'Escuchando radio en linea';
    el.ndPlaybackNote.style.display = '';
    el.ndPlaybackNote.textContent = 'Reproduciendo radio en directo.';
    el.npPlayer.classList.remove('is-playing');
    el.npSeek.value = '0';
    el.npElapsed.textContent = 'LIVE';
    el.npDuration.textContent = 'LIVE';
    el.npTime.textContent = 'LIVE';
    el.ndAudio.src = station.streamUrl;
    el.ndAudio.load();
    var p = el.ndAudio.play();
    if (p && p.catch)
      p.catch(function () {
        el.ndPlaybackNote.textContent =
          'No se pudo iniciar la radio. Revisa el enlace o el formato del stream.';
      });
    return true;
  }
  // DJ listo al abrir (añadido 2026-11-27, pedido del usuario en TVSnes). Al abrir Cimarrón, apenas hay
  // sesión y catálogo, el DJ deja escogida al azar su primera canción (con las mismas reglas de siempre:
  // sin repetir las de hoy ni el artista reciente) y pide al servidor el comienzo de su FLAC original,
  // para que al tocar DJ empiece a sonar enseguida. Usa la reserva que ya tenía el DJ (roomDjNext): no
  // cambia cómo se escoge ni cómo suena. Si mientras tanto suena otra cosa, la reserva se descarta sola.
  var djReadyWarmed = '',
    djReadyProbed = false,
    djReadyTimer = null;
  function djReadyIdle() {
    if (!auth || djContinuousMode || radioPlayback || remoteDisplayMode) return false;
    var room = window.personalMusicMultiroom;
    if (room && room.isFollower && room.isFollower()) return false;
    return !!el.ndAudio && (el.ndAudio.paused || playbackStopped);
  }
  function warmDjReadyTrack(track) {
    var id = String((track && track.id) || '');
    if (!id || id === djReadyWarmed || !window.fetch || track.offlineUrl) return;
    djReadyWarmed = id;
    var url = roomStreamUrl(track),
      probeStarted = Date.now();
    // En equipos de "un solo FLAC" (televisores), en vez de solo pedir los bytes, se prueba si el
    // navegador decodifica este FLAC por su cuenta (sin el decodificador del televisor) y se anota en el
    // diagnóstico. Una sola vez por apertura; no abre ningún audio ni cambia lo que suena.
    if (!djReadyProbed && typeof singleFlacBlocksTransitions === 'function' && singleFlacBlocksTransitions()) {
      djReadyProbed = true;
      loadFlacIntro(url, 15)
        .then(function (buffer) {
          singleFlacDiag('prueba-decodificar', {
            ok: true,
            ms: Date.now() - probeStarted,
            segundos: Math.round(buffer.duration * 10) / 10,
            hz: buffer.sampleRate,
            proxima: String(track.title || ''),
          });
        })
        .catch(function (error) {
          singleFlacDiag('prueba-decodificar', {
            ok: false,
            ms: Date.now() - probeStarted,
            error: String((error && (error.name + ': ' + error.message)) || error),
            proxima: String(track.title || ''),
          });
        });
      return;
    }
    var controller = window.AbortController ? new AbortController() : null;
    // Solo el comienzo del archivo (metadatos, carátula y los primeros segundos): no abre ningún audio,
    // así que no ocupa el decodificador del televisor.
    fetch(url, {
      headers: { Range: 'bytes=0-1048575' },
      signal: controller ? controller.signal : undefined,
    })
      .then(function (response) {
        return response.arrayBuffer();
      })
      .catch(function () {});
    if (controller)
      setTimeout(function () {
        try {
          controller.abort();
        } catch (_) {}
      }, 20000);
  }
  function prepareDjReady() {
    if (!djReadyIdle()) return;
    if (!directIndexReady && !catalogSongs().length) return;
    if (roomDjNext && roomDjNext.from === currentTrack) return;
    var choice = null;
    try {
      choice = selectDjTrack(true);
    } catch (_) {}
    if (!choice || !choice.track) return;
    warmDjReadyTrack(choice.track);
    try {
      var button = document.getElementById('brandRandomPlay');
      if (button && !button.dataset.djReadyTitle) button.dataset.djReadyTitle = button.title || '';
      if (button)
        button.title =
          (button.dataset.djReadyTitle ? button.dataset.djReadyTitle + ' · ' : '') +
          'DJ listo: ' +
          String(choice.track.title || '') +
          (choice.track.artist ? ' — ' + choice.track.artist : '');
    } catch (_) {}
    try {
      if (typeof singleFlacDiag === 'function')
        singleFlacDiag('dj-listo', { proxima: String(choice.track.title || '') + ' — ' + String(choice.track.artist || '') });
    } catch (_) {}
  }
  function installDjReady() {
    if (djReadyTimer) return;
    djReadyTimer = setInterval(prepareDjReady, 2000);
    setTimeout(prepareDjReady, 800);
  }
  installDjReady();
  // FLAC propio para televisores (empezado 2026-12-01, decisión del usuario: "FLAC con decodificador propio").
  // El Samsung (TVSnes) falla al decodificar muchos FLAC con su decodificador (PIPELINE_ERROR_DECODE /
  // INITIALIZATION_FAILED), pero el navegador sí los decodifica por su cuenta (decodeAudioData). Este módulo
  // lee el FLAC original por tramos (sin convertir nada) y lo decodifica en el navegador.
  // Paso 1 (esta parte): medición. Una vez por apertura, en equipos "un solo FLAC" y sin nada sonando,
  // descarga y decodifica 3 tramos de 10 s de una canción y anota en el diagnóstico cuánto tarda la red y
  // cuánto el procesador. No abre ningún audio ni cambia lo que suena.
  var FLAC_PROPIO_CRC8 = (function () {
    var table = [];
    for (var i = 0; i < 256; i++) {
      var c = i;
      for (var j = 0; j < 8; j++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff;
      table.push(c);
    }
    return table;
  })();
  function flacPropioFrameHeaderAt(bytes, i) {
    // Devuelve true si en i empieza la cabecera de un frame FLAC válida (sincronía + CRC-8).
    if (bytes[i] !== 0xff || (bytes[i + 1] & 0xfe) !== 0xf8) return false;
    var b2 = bytes[i + 2],
      b3 = bytes[i + 3];
    if ((b2 >> 4) === 0 || (b2 & 0x0f) === 0x0f || (b3 >> 4) > 10 || (b3 & 1) || ((b3 >> 1) & 7) === 3 || ((b3 >> 1) & 7) === 7)
      return false;
    var p = i + 4,
      first = bytes[p],
      extra = 0;
    if (first < 0x80) extra = 0;
    else if ((first & 0xe0) === 0xc0) extra = 1;
    else if ((first & 0xf0) === 0xe0) extra = 2;
    else if ((first & 0xf8) === 0xf0) extra = 3;
    else if ((first & 0xfc) === 0xf8) extra = 4;
    else if ((first & 0xfe) === 0xfc) extra = 5;
    else if (first === 0xfe) extra = 6;
    else return false;
    p += 1 + extra;
    var bs = b2 >> 4,
      sr = b2 & 0x0f;
    if (bs === 6) p += 1;
    else if (bs === 7) p += 2;
    if (sr === 12) p += 1;
    else if (sr === 13 || sr === 14) p += 2;
    if (p >= bytes.length) return false;
    var crc = 0;
    for (var k = i; k < p; k++) crc = FLAC_PROPIO_CRC8[crc ^ bytes[k]];
    return crc === bytes[p];
  }
  function flacPropioFindFrame(bytes, from) {
    for (var i = Math.max(0, from); i + 16 < bytes.length; i++) if (flacPropioFrameHeaderAt(bytes, i)) return i;
    return -1;
  }
  function flacPropioRange(url, start, count) {
    var t0 = Date.now();
    return fetch(url, { headers: { Range: 'bytes=' + start + '-' + (start + count - 1) }, cache: 'no-store' }).then(
      function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        var total = 0,
          m = /\/(\d+)\s*$/.exec(response.headers.get('Content-Range') || '');
        if (m) total = Number(m[1]);
        return response.arrayBuffer().then(function (buffer) {
          return { bytes: new Uint8Array(buffer), total: total, ms: Date.now() - t0 };
        });
      },
    );
  }
  function flacPropioOpen(url) {
    // Lee los metadatos: STREAMINFO, dónde empieza el audio y el tamaño del archivo.
    return flacPropioRange(url, 0, 65536).then(function (first) {
      var head = first.bytes,
        info = null;
      if (head.length < 42 || head[0] !== 0x66 || head[1] !== 0x4c || head[2] !== 0x61 || head[3] !== 0x43)
        throw new Error('no es FLAC');
      function walk(bytes, offset) {
        if (offset + 4 > bytes.length)
          return flacPropioRange(url, offset, 4096).then(function (more) {
            var grown = new Uint8Array(offset + more.bytes.length);
            grown.set(bytes.subarray(0, Math.min(bytes.length, offset)));
            grown.set(more.bytes, offset);
            return walk(grown, offset);
          });
        var header = bytes[offset],
          length = (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3];
        if ((header & 0x7f) === 0) info = bytes.slice(offset + 4, offset + 4 + 34);
        var next = offset + 4 + length;
        if (header & 0x80) return next;
        if (next > 64 * 1024 * 1024) throw new Error('metadatos FLAC demasiado largos');
        return walk(bytes, next);
      }
      return Promise.resolve(walk(head, 4)).then(function (audioStart) {
        if (!info || !first.total) throw new Error('FLAC sin datos');
        var rate = ((info[10] << 12) | (info[11] << 4) | (info[12] >> 4)) >>> 0,
          channels = ((info[12] >> 1) & 7) + 1,
          bits = (((info[12] & 1) << 4) | (info[13] >> 4)) + 1,
          samples = (info[13] & 0x0f) * 4294967296 + ((info[14] << 24) >>> 0) + (info[15] << 16) + (info[16] << 8) + info[17],
          duration = rate && samples ? samples / rate : 0;
        if (!duration) throw new Error('FLAC sin duración');
        var header = info.slice();
        // Sin total de muestras ni MD5: cada tramo se decodifica como un FLAC corto e independiente.
        header[13] &= 0xf0;
        for (var i = 14; i < 34; i++) header[i] = 0;
        return {
          url: url,
          info: header,
          audioStart: audioStart,
          total: first.total,
          rate: rate,
          channels: channels,
          bits: bits,
          duration: duration,
          bytesPerSecond: (first.total - audioStart) / duration,
          metaMs: first.ms,
        };
      });
    });
  }
  function flacPropioDecode(ctx, flac, bytes) {
    var file = new Uint8Array(42 + bytes.length);
    file.set([0x66, 0x4c, 0x61, 0x43, 0x80, 0, 0, 34], 0);
    file.set(flac.info, 8);
    file.set(bytes, 42);
    return new Promise(function (resolve, reject) {
      var done = false,
        request = ctx.decodeAudioData(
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
  }
  // Lee y decodifica el tramo que empieza en el byte "from" (se ajusta al siguiente frame) y dura ~"seconds".
  // Devuelve el audio y el byte donde empieza el siguiente tramo, para encadenarlos sin huecos.
  function flacPropioChunk(ctx, flac, from, seconds) {
    var count = Math.min(flac.total - from, Math.ceil(flac.bytesPerSecond * seconds) + 65536);
    return flacPropioRange(flac.url, from, count).then(function (got) {
      var bytes = got.bytes,
        start = from === flac.audioStart ? 0 : flacPropioFindFrame(bytes, 0),
        last = from + bytes.length >= flac.total;
      if (start < 0) throw new Error('sin frame FLAC en el tramo');
      // El tramo termina justo antes de un frame completo: el resto se vuelve a leer en el siguiente.
      var end = last ? bytes.length : flacPropioFindFrame(bytes, Math.max(start + 16, bytes.length - 65536));
      if (end < 0) end = bytes.length;
      var t0 = Date.now();
      return flacPropioDecode(ctx, flac, bytes.subarray(start, end)).then(function (buffer) {
        return {
          buffer: buffer,
          next: last ? flac.total : from + end,
          fetchMs: got.ms,
          decodeMs: Date.now() - t0,
          bytes: end - start,
        };
      });
    });
  }
  var flacPropioProbeDone = false;
  function flacPropioProbe() {
    if (flacPropioProbeDone || !auth || !window.fetch) return;
    if (typeof singleFlacBlocksTransitions !== 'function' || !singleFlacBlocksTransitions()) return;
    if (!el.ndAudio || !(el.ndAudio.paused || playbackStopped) || djContinuousMode) return;
    var tracks = [];
    try {
      tracks = djPlayableTracks();
    } catch (_) {}
    if (!tracks.length) return;
    flacPropioProbeDone = true;
    var track = tracks[Math.floor(Math.random() * tracks.length)],
      ctx = typeof singleFlacAudioContext === 'function' ? singleFlacAudioContext() : null,
      result = {
        proxima: String(track.title || '') + ' — ' + String(track.artist || ''),
        nucleos: navigator.hardwareConcurrency || 0,
        memoria: navigator.deviceMemory || 0,
        tramos: [],
      };
    if (!ctx) return singleFlacDiag('prueba-flac-propio', Object.assign(result, { ok: false, error: 'sin Web Audio' }));
    flacPropioOpen(roomStreamUrl(track))
      .then(function (flac) {
        result.hz = flac.rate;
        result.bits = flac.bits;
        result.kbps = Math.round((flac.bytesPerSecond * 8) / 1000);
        result.metaMs = flac.metaMs;
        var from = flac.audioStart;
        function step(n) {
          if (n >= 3 || from >= flac.total) return null;
          return flacPropioChunk(ctx, flac, from, 10).then(function (chunk) {
            result.tramos.push({
              seg: Math.round(chunk.buffer.duration * 10) / 10,
              redMs: chunk.fetchMs,
              decodMs: chunk.decodeMs,
              kb: Math.round(chunk.bytes / 1024),
            });
            from = chunk.next;
            return step(n + 1);
          });
        }
        return step(0);
      })
      .then(function () {
        result.ok = true;
        singleFlacDiag('prueba-flac-propio', result);
      })
      .catch(function (error) {
        result.ok = false;
        result.error = String((error && (error.name + ': ' + error.message)) || error);
        singleFlacDiag('prueba-flac-propio', result);
      });
  }
  setTimeout(function () {
    var timer = setInterval(function () {
      if (flacPropioProbeDone) return clearInterval(timer);
      flacPropioProbe();
    }, 5000);
  }, 30000);
  // Formato original (añadido 2026-11-26). Regla del usuario: todos los reproductores suenan con el archivo
  // original (FLAC), sin convertir. Solo si un equipo no puede abrir FLAC (el navegador dice que no lo
  // soporta, o falla al decodificarlo y el MP3 sí suena) ese equipo entra en excepción y recibe MP3. La
  // excepción se guarda en el propio equipo, se ve en Configuración y se puede quitar con "Volver a probar FLAC".
  var ORIGINAL_FORMAT_EXCEPTION_KEY = 'cimarronExcepcionMp3V1',
    originalFormatRetryKey = '';
  var FLAC_DECODE_FAILING_TV = /Tizen|SMART-TV|SmartTV|Web0S|webOS|NetCast/i.test(navigator.userAgent || '');
  function originalFormatException() {
    try {
      return localStorage.getItem(ORIGINAL_FORMAT_EXCEPTION_KEY) === '1';
    } catch (_) {
      return false;
    }
  }
  function setOriginalFormatException(active) {
    try {
      if (active) localStorage.setItem(ORIGINAL_FORMAT_EXCEPTION_KEY, '1');
      else localStorage.removeItem(ORIGINAL_FORMAT_EXCEPTION_KEY);
    } catch (_) {}
    showOriginalFormatSetting();
  }
  function browserRejectsFlac() {
    try {
      var probe = document.createElement('audio');
      return !probe.canPlayType('audio/flac') && !probe.canPlayType('audio/x-flac');
    } catch (_) {
      return false;
    }
  }
  // Llamada al fallar el audio (cambiada 2026-11-27 a pedido del usuario). Si falla el original por formato
  // (código 3 o 4): 1) se reintenta el MISMO FLAC (en televisores "un solo FLAC" ese reintento ya lo hizo
  // 14-un-solo-flac.js); 2) si vuelve a fallar, se averigua el motivo (respuesta de Navidrome, cabecera del
  // archivo, error del navegador), se reporta a Estadísticas → "Fallos de FLAC" y solo entonces suena el MP3
  // de esa canción. Si el navegador además dice no soportar FLAC, el equipo queda en excepción para siempre.
  var originalFormatTries = {};
  function retryOriginalAsMp3(audio, code) {
    if ((code !== 3 && code !== 4) || isIOSDevice() || !auth || !currentTrack || currentTrack.offlineUrl) return false;
    if (radioPlayback || audio !== el.ndAudio || originalFormatException()) return false;
    var raw = roomStreamUrl(currentTrack),
      mp3 = roomStreamUrl(currentTrack, true),
      key = String(currentTrack.id || '');
    if (audio.getAttribute('src') !== raw || originalFormatRetryKey === key) return false;
    var track = currentTrack,
      position = Number(audio.currentTime) || 0,
      failure = { code: code, msg: String((audio.error && audio.error.message) || '').slice(0, 200) },
      retriedBefore = typeof singleFlacRetryKey !== 'undefined' && singleFlacRetryKey === key + '|' + raw;
    originalFormatTries[key] = (originalFormatTries[key] || 0) + 1;
    if (originalFormatTries[key] === 1 && !retriedBefore) {
      setTrackAudioMessage('El FLAC no abrió a la primera; reintentando el mismo FLAC…');
      originalFormatReload(audio, track, raw, position);
      return true;
    }
    originalFormatRetryKey = key;
    var unsupported = browserRejectsFlac(),
      // 2026-12-08 (el usuario): fuera de la multisala el televisor ya no queda en MP3 para siempre; en la sala
      // sí recibe MP3 (14-y-tv-mp3-en-sala.js). Aquí solo queda en excepción el que no soporta FLAC.
      permanent = unsupported,
      report = flacFailureReport(track, raw, failure, unsupported);
    audio.addEventListener(
      'playing',
      function () {
        if (currentTrack !== track || audio.getAttribute('src') !== mp3) return;
        report.finish('sonó en MP3');
        if (permanent) {
          setOriginalFormatException(true);
          setTrackAudioMessage('Este equipo no reproduce FLAC: queda en excepción y recibe MP3 (ver Configuración).');
        } else setTrackAudioMessage('El FLAC de esta canción falló dos veces (motivo en Estadísticas); suena en MP3 solo esta vez.');
      },
      { once: true },
    );
    audio.addEventListener(
      'error',
      function () {
        if (audio.getAttribute('src') === mp3) report.finish('el MP3 también falló');
      },
      { once: true },
    );
    setTimeout(function () {
      report.finish('el MP3 no llegó a sonar');
    }, 25000);
    setTrackAudioMessage('El FLAC falló dos veces; revisando el motivo y probando MP3…');
    originalFormatReload(audio, track, mp3, position);
    return true;
  }
  function originalFormatReload(audio, track, url, position) {
    if (position > 1)
      audio.addEventListener(
        'loadedmetadata',
        function () {
          if (el.ndAudio !== audio || audio.getAttribute('src') !== url) return;
          try {
            audio.currentTime = Math.min(position, Math.max(0, Number(audio.duration) || position));
          } catch (_) {}
        },
        { once: true },
      );
    if (audio.getAttribute('src') === url) audio.removeAttribute('src');
    audio.src = url;
    audio.load();
    // Fuera de las salas suena de una vez (si el fallo fue al arrancar, el ▶ ya se había pulsado).
    var room = window.personalMusicMultiroom;
    if (!playbackStopped && !(room && ((room.isLeader && room.isLeader()) || (room.isFollower && room.isFollower()))))
      setTimeout(function () {
        if (currentTrack === track && el.ndAudio === audio && audio.paused && !playbackStopped)
          playCurrentTrackAudio().catch(function () {});
      }, 0);
  }
  // Reporte de un FLAC que no se pudo reproducir: pide los primeros 64 KB del mismo archivo para saber si
  // el problema es del servidor, del archivo o del equipo, y lo manda a /api/diagnostico (tipo "flac-fallo").
  // Si el servidor no responde, queda guardado en este equipo y se reenvía después.
  var FLAC_FAILURES_PENDING_KEY = 'cimarronFallosFlacPendientesV1';
  function flacFailureReport(track, url, failure, permanent) {
    var entry = {
        t: 'flac-fallo',
        at: Date.now(),
        cancion: String(track.title || ''),
        artista: String(track.artist || ''),
        album: String(track.album || ''),
        catalogKey: String(track.catalogKey || ''),
        navidromeId: String(track.id || ''),
        code: failure.code,
        msg: failure.msg,
        flacSoportado: !permanent,
        intentos: 2,
      },
      sent = false,
      probe = flacFailureProbe(url, failure).then(function (found) {
        Object.keys(found).forEach(function (name) {
          entry[name] = found[name];
        });
      });
    return {
      finish: function (result) {
        if (sent) return;
        sent = true;
        entry.resultado = result;
        probe.then(function () {
          sendFlacFailures([entry]);
        });
      },
    };
  }
  function flacFailureProbe(url, failure) {
    var detail = failure.msg ? ' (' + failure.msg + ')' : '';
    if (!window.fetch) return Promise.resolve({ motivo: 'Código ' + failure.code + detail + '; no se pudo revisar el archivo.' });
    var found = {};
    return fetch(url, { headers: { Range: 'bytes=0-65535' }, cache: 'no-store' })
      .then(function (response) {
        found.http = response.status;
        found.tipo = String(response.headers.get('Content-Type') || '');
        found.tamano = Number(String(response.headers.get('Content-Range') || '').split('/')[1]) || Number(response.headers.get('Content-Length')) || 0;
        return response.ok ? response.arrayBuffer() : null;
      })
      .then(function (buffer) {
        var head = buffer ? new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength)) : [];
        found.cabecera = Array.prototype.map
          .call(head, function (b) {
            return b >= 32 && b < 127 ? String.fromCharCode(b) : '.';
          })
          .join('');
        if (found.http >= 400) found.motivo = 'Navidrome respondió HTTP ' + found.http + ': el archivo no está disponible en el servidor.';
        else if (!buffer || !buffer.byteLength) found.motivo = 'El archivo llegó vacío desde Navidrome.';
        else if (found.cabecera !== 'fLaC' && found.cabecera.slice(0, 3) !== 'ID3')
          found.motivo = 'El archivo no parece FLAC: empieza con «' + found.cabecera + '» (tipo ' + (found.tipo || 'desconocido') + ').';
        else if (failure.code === 3)
          found.motivo = 'El archivo llega bien, pero este equipo no pudo decodificar el FLAC (código 3' + detail + ').';
        else found.motivo = 'El archivo llega bien, pero este equipo no lo aceptó como fuente de audio (código 4' + detail + ').';
        return found;
      })
      .catch(function (error) {
        found.http = found.http || 0;
        found.motivo = 'Sin respuesta de Navidrome al revisar el archivo (' + String((error && error.message) || error).slice(0, 120) + ').';
        return found;
      });
  }
  function sendFlacFailures(entries) {
    var pending = [];
    try {
      pending = JSON.parse(localStorage.getItem(FLAC_FAILURES_PENDING_KEY) || '[]');
    } catch (_) {}
    if (!Array.isArray(pending)) pending = [];
    var batch = pending.concat(entries || []).slice(-50);
    if (!batch.length || !window.fetch) return;
    function keep(items) {
      try {
        if (items.length) localStorage.setItem(FLAC_FAILURES_PENDING_KEY, JSON.stringify(items));
        else localStorage.removeItem(FLAC_FAILURES_PENDING_KEY);
      } catch (_) {}
    }
    keep(batch);
    fetch('/api/diagnostico', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        equipo: deviceName || defaultDeviceName(),
        version: typeof singleFlacDiagVersion === 'string' ? singleFlacDiagVersion : '',
        eventos: batch,
      }),
    }).then(
      function (response) {
        if (response.ok) keep([]);
      },
      function () {},
    );
  }
  setTimeout(function () {
    sendFlacFailures([]);
  }, 20000);
  function showOriginalFormatSetting() {
    var box = document.getElementById('originalFormatSetting');
    if (!box) return;
    var exception = originalFormatException(), unsupported = browserRejectsFlac();
    box.querySelector('span').textContent = exception
      ? 'Formato en este equipo: MP3 (excepción guardada)'
      : unsupported
        ? 'Formato en este equipo: MP3 (el navegador no indica soporte FLAC)'
        : 'Formato en este equipo: original (FLAC)';
    box.querySelector('button').hidden = !exception;
  }
  function installOriginalFormatSetting() {
    var panel = document.querySelector('#settingsMenu .settingsPanel');
    if (!panel || document.getElementById('originalFormatSetting')) return;
    var box = document.createElement('div');
    box.id = 'originalFormatSetting';
    box.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px';
    box.innerHTML = '<span></span><button type="button" hidden>Volver a probar FLAC</button>';
    box.querySelector('button').onclick = function () {
      originalFormatRetryKey = '';
      setOriginalFormatException(false);
    };
    panel.appendChild(box);
    showOriginalFormatSetting();
  }
  installOriginalFormatSetting();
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
  // Audio directo en la sala (añadido 2026-11-25). El visualizador conecta cada <audio> a Web Audio
  // (createMediaElementSource) y esa conexión no se puede deshacer. En televisores y equipos lentos,
  // el audio que pasa por Web Audio se va retrasando poco a poco frente a lo que marca currentTime, así
  // que la sala cree que el equipo va bien mientras se oye cada vez más tarde. Dentro de una sala, el
  // <audio> de reserva que ya pasó por el visualizador se cambia por uno nuevo, de salida directa, antes
  // de precargar la siguiente canción. No toca nada fuera de las salas ni en iPhone/iPad.
  function roomAudioRouted(audio) {
    try {
      return !!(audio && vizSources.get(audio));
    } catch (_) {
      return false;
    }
  }
  function keepRoomAudioDirect() {
    if (!visualizerInMultiroom() || isIOSDevice()) return;
    var spare = multiroomPrefetchAudio;
    if (!spare || spare === el.ndAudio || multiroomPrefetchTrackId || spare === roomGestureAudio) return;
    if (!roomAudioRouted(spare)) return;
    var fresh = document.createElement('audio');
    fresh.playsInline = true;
    fresh.preload = 'auto';
    fresh.muted = true;
    fresh.style.display = 'none';
    document.body.appendChild(fresh);
    multiroomPrefetchAudio = fresh;
    try {
      if (spare.parentNode) spare.parentNode.removeChild(spare);
    } catch (_) {}
  }
  setInterval(keepRoomAudioDirect, 1000);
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
  // Canciones inexistentes (añadido 2026-12-08, hilo "Revisar fallas de reproducción"). Módulo aparte: no cambia
  // ninguna función existente. Tras reorganizar la colección (7 dic) quedaron en el catálogo canciones cuyo id ya
  // no existe en Navidrome: en vez del audio responde un JSON de error ("data not found"). Antes eso hacía
  // reintentar el FLAC, probar MP3 y, según el equipo, quedarse en ciclos (Android: 306 errores en un minuto;
  // TVSnes: 5 minutos pegado) o en silencio dentro de la sala. Ahora:
  // 1) Antes de que le toque, la siguiente canción del DJ (y la siguiente de la cola) se revisa con una
  //    consulta mínima. Si Navidrome no la tiene, sale de la selección del DJ y se elige otra.
  // 2) Si una canción que suena o se precarga resulta no existir, se pasa a la siguiente de una vez (en la
  //    sala lo hace solo el coordinador) y la precarga no se repite.
  // 3) Cada canción inexistente queda registrada en Estadísticas → "Fallos de FLAC" (motivo "canción
  //    inexistente") con título, artista y clave del catálogo, una vez por día y equipo. En segundo plano se
  //    intenta volver a vincularla con su archivo nuevo (título + artista); si se logra, vuelve a estar disponible.
  var MISSING_SONGS_KEY = 'cimarronCancionesInexistentesV1',
    missingSongIds = (function () {
      try {
        var saved = JSON.parse(localStorage.getItem(MISSING_SONGS_KEY) || '{}'),
          day = new Date().toDateString();
        return saved && saved.day === day && saved.ids && typeof saved.ids === 'object' ? saved.ids : {};
      } catch (_) {
        return {};
      }
    })(),
    missingProbes = {}; // id → promesa de la revisión en curso o resultado (true = no existe)
  function saveMissingSongIds() {
    try {
      localStorage.setItem(MISSING_SONGS_KEY, JSON.stringify({ day: new Date().toDateString(), ids: missingSongIds }));
    } catch (_) {}
  }
  function songIsMissing(id) {
    return !!(id && missingSongIds[String(id)]);
  }
  function streamIdOf(url) {
    var match = /\/rest\/stream(?:\.view)?\?(?:[^#]*&)?id=([^&#]+)/.exec(String(url || ''));
    return match ? decodeURIComponent(match[1]) : '';
  }
  // Pide los primeros bytes del archivo. Solo cuenta como inexistente si Navidrome contesta con su JSON de error
  // "no encontrado" (código 70); un corte de red o cualquier otra respuesta no marca nada.
  function probeSongExists(id) {
    id = String(id || '');
    if (!id || !auth || !window.fetch) return Promise.resolve(true);
    if (missingSongIds[id]) return Promise.resolve(false);
    if (missingProbes[id]) return missingProbes[id];
    var probe = fetch(apiUrl('stream', { id: id }), { headers: { Range: 'bytes=0-15' }, cache: 'no-store' })
      .then(function (response) {
        var type = String(response.headers.get('Content-Type') || '');
        if (type.indexOf('json') < 0) {
          try {
            if (response.body && response.body.cancel) response.body.cancel();
          } catch (_) {}
          return { exists: true };
        }
        return response.json().then(function (data) {
          var answer = data && data['subsonic-response'],
            error = answer && answer.error;
          if (answer && answer.status !== 'ok' && error && Number(error.code) === 70)
            return { exists: false, message: String(error.message || 'no encontrado').slice(0, 120) };
          return { exists: true };
        });
      })
      .then(
        function (result) {
          if (result.exists) return true;
          markSongMissing(id, result.message);
          return false;
        },
        function () {
          delete missingProbes[id];
          return true;
        },
      );
    missingProbes[id] = probe;
    return probe;
  }
  function catalogSongForId(id) {
    id = String(id || '');
    var byKey = null;
    Object.keys(directTrackByKey || {}).some(function (key) {
      var track = directTrackByKey[key];
      if (track && String(track.id) === id) {
        byKey = key;
        return true;
      }
      return false;
    });
    return (
      catalogSongs().find(function (song) {
        return song && (String(song.navidromeId || '') === id || (byKey && String(song.key) === byKey));
      }) || null
    );
  }
  function markSongMissing(id, message) {
    id = String(id);
    var first = !missingSongIds[id];
    missingSongIds[id] = Date.now();
    saveMissingSongIds();
    if (typeof roomDjNext !== 'undefined' && roomDjNext && String(roomDjNext.id) === id) roomDjNext = null;
    if (multiroomPrefetchAudio && streamIdOf(multiroomPrefetchAudio.getAttribute('src')) === id) {
      multiroomPrefetchTrackId = '';
      multiroomPrefetchAudio.removeAttribute('src');
      try {
        multiroomPrefetchAudio.load();
      } catch (_) {}
    }
    if (first) reportMissingSong(id, message);
  }
  function reportMissingSong(id, message) {
    var song = catalogSongForId(id),
      track = currentTrack && String(currentTrack.id) === id ? currentTrack : null,
      entry = {
        t: 'flac-fallo',
        at: Date.now(),
        cancion: String((song && song.title) || (track && track.title) || ''),
        artista: String((song && song.artist) || (track && track.artist) || ''),
        album: String((song && song.album) || (track && track.album) || ''),
        catalogKey: String((song && song.key) || (track && track.catalogKey) || ''),
        navidromeId: id,
        code: 0,
        msg: 'Navidrome: ' + String(message || 'no encontrado'),
        flacSoportado: true,
        intentos: 0,
        inexistente: true,
        motivo: 'Canción inexistente: Navidrome no tiene este id (archivo movido, renombrado o borrado).',
        resultado: 'se saltó sin reproducir',
      };
    if (!song || !song.title) {
      sendMissingSongReports([entry]);
      return;
    }
    // Intento de volver a vincularla con su archivo nuevo, igual que hace recoverTrackAudio.
    api('search3', {
      query: String(song.title || '') + ' ' + String(song.artist || ''),
      songCount: 30,
      songOffset: 0,
      albumCount: 0,
      albumOffset: 0,
      artistCount: 0,
      artistOffset: 0,
    })
      .then(function (d) {
        var list = arr(d.searchResult3 && d.searchResult3.song),
          found = bestTrack(song, list) || trackByFileFallback(song, list);
        if (found && String(found.id) !== id && !songIsMissing(found.id) && saveCatalogTrack(song, found)) {
          entry.resultado = 'se saltó; quedó vinculada de nuevo a su archivo nuevo (' + String(found.path || found.id) + ')';
          entry.nuevoId = String(found.id);
        } else entry.resultado = 'se saltó; no se encontró su archivo en Navidrome';
      })
      .catch(function () {})
      .then(function () {
        sendMissingSongReports([entry]);
      });
  }
  // Envío propio (no comparte la cola de "Fallos de FLAC" para no duplicar registros). Si el servidor no
  // responde, queda guardado en este equipo y se reenvía después.
  var MISSING_PENDING_KEY = 'cimarronInexistentesPendientesV1',
    missingSending = false;
  function sendMissingSongReports(entries) {
    var pending = [];
    try {
      pending = JSON.parse(localStorage.getItem(MISSING_PENDING_KEY) || '[]');
    } catch (_) {}
    if (!Array.isArray(pending)) pending = [];
    pending = pending.concat(entries || []).slice(-50);
    try {
      localStorage.setItem(MISSING_PENDING_KEY, JSON.stringify(pending));
    } catch (_) {}
    if (missingSending || !pending.length || !window.fetch) return;
    missingSending = true;
    var batch = pending.slice();
    fetch('/api/diagnostico', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        equipo: deviceName || defaultDeviceName(),
        version: typeof singleFlacDiagVersion === 'string' ? singleFlacDiagVersion : '',
        eventos: batch,
      }),
    })
      .then(
        function (response) {
          if (!response.ok) return;
          var rest = [];
          try {
            rest = JSON.parse(localStorage.getItem(MISSING_PENDING_KEY) || '[]').slice(batch.length);
            if (rest.length) localStorage.setItem(MISSING_PENDING_KEY, JSON.stringify(rest));
            else localStorage.removeItem(MISSING_PENDING_KEY);
          } catch (_) {}
        },
        function () {},
      )
      .then(function () {
        missingSending = false;
      });
  }
  setTimeout(function () {
    sendMissingSongReports([]);
  }, 25000);
  function inRoomFollower() {
    var room = window.personalMusicMultiroom;
    return !!(room && room.isFollower && room.isFollower());
  }
  var missingSkipFor = '';
  function skipMissingCurrent(id) {
    if (!currentTrack || String(currentTrack.id) !== String(id) || playbackStopped || inRoomFollower()) return;
    if (missingSkipFor === String(id)) return;
    missingSkipFor = String(id);
    setTrackAudioMessage('Esta canción ya no está en Navidrome (quedó registrada en Estadísticas); sigue la próxima.');
    setTimeout(function () {
      if (!currentTrack || String(currentTrack.id) !== String(id) || playbackStopped || inRoomFollower()) return;
      if (djContinuousMode) playNextLightDj(false);
      else if (el.npNext && !el.npNext.disabled) el.npNext.click();
    }, 600);
  }
  // El DJ no elige canciones que ya se sabe que no existen.
  var djPlayableTracksBeforeMissing = djPlayableTracks;
  djPlayableTracks = function () {
    return djPlayableTracksBeforeMissing().filter(function (track) {
      return !songIsMissing(track && track.id);
    });
  };
  // La precarga no insiste con una canción inexistente (en Android se repetía cientos de veces).
  var prefetchMultiroomTrackBeforeMissing = prefetchMultiroomTrack;
  prefetchMultiroomTrack = function (track) {
    if (track && songIsMissing(track.id) && !track.offlineUrl) return false;
    return prefetchMultiroomTrackBeforeMissing(track);
  };
  // Error de audio: si el archivo pedido no existe en Navidrome, se marca y se pasa a la siguiente.
  document.addEventListener(
    'error',
    function (event) {
      var audio = event.target;
      if (!audio || audio.tagName !== 'AUDIO') return;
      var id = streamIdOf(audio.getAttribute('src'));
      if (!id) return;
      probeSongExists(id).then(function (exists) {
        if (!exists && audio === el.ndAudio) skipMissingCurrent(id);
      });
    },
    true,
  );
  // La canción que empieza se revisa en paralelo con la carga del audio: si no existe, se salta de una vez.
  window.addEventListener('personal-music-track', function () {
    var track = currentTrack;
    if (!track || !track.id || track.offlineUrl || radioPlayback) return;
    probeSongExists(track.id).then(function (exists) {
      if (!exists && currentTrack === track) skipMissingCurrent(track.id);
    });
  });
  // Revisión anticipada de la siguiente canción (DJ y cola), cada 3 s, una vez por canción.
  setInterval(function () {
    if (!auth || !currentTrack || document.hidden === true) return;
    if (songIsMissing(currentTrack.id) && !currentTrack.offlineUrl) skipMissingCurrent(currentTrack.id);
    var upcoming = [];
    if (typeof roomDjNext !== 'undefined' && roomDjNext && roomDjNext.id) upcoming.push(String(roomDjNext.id));
    var next = queue && queue[queueIndex + 1];
    if (next && next.id && !next.offlineUrl) upcoming.push(String(next.id));
    upcoming.forEach(function (id) {
      if (!missingProbes[id] && !missingSongIds[id]) probeSongExists(id);
    });
  }, 3000);
  // Medición de la multisala (añadido 2026-12-08, hilo "Revisar fallas de reproducción"). Solo anota, no cambia
  // nada: en los equipos reales cada canción de la sala arranca con 3–4 s de silencio (en simulación, 1 s).
  // Para saber por qué, se anota en el diagnóstico cuándo empieza la precarga de la siguiente canción y, al
  // cambiar de canción, si se usó la precarga o hubo que pedir el audio de cero (y cuánto llevaba cargado).
  var roomPrefetchSince = {};
  var prefetchMultiroomTrackBeforeMeasure = prefetchMultiroomTrack;
  prefetchMultiroomTrack = function (track) {
    var started = prefetchMultiroomTrackBeforeMeasure.apply(this, arguments);
    try {
      var id = String((track && track.id) || '');
      if (id && visualizerInMultiroom() && !roomPrefetchSince[id]) {
        roomPrefetchSince[id] = Date.now();
        singleFlacDiag('sala-precarga', { id: id, inicia: !!started });
      }
    } catch (_) {}
    return started;
  };
  var promoteRoomAudioBeforeMeasure = promoteRoomAudio;
  promoteRoomAudio = function (track, url) {
    var next = multiroomPrefetchAudio,
      info = null;
    try {
      if (visualizerInMultiroom() && track && track.id) {
        var id = String(track.id);
        info = {
          id: id,
          precargaDe: String(multiroomPrefetchTrackId || ''),
          precargaEstado: next ? next.readyState : -1,
          precargaSeg: next ? Math.round((bufferedUntilMs(next) / 1000 - (Number(next.currentTime) || 0)) * 10) / 10 : 0,
          precargaError: !!(next && next.error),
          precargaHace: roomPrefetchSince[id] ? Math.round((Date.now() - roomPrefetchSince[id]) / 100) / 10 : -1,
        };
      }
    } catch (_) {}
    var promoted = promoteRoomAudioBeforeMeasure.apply(this, arguments);
    if (info) {
      info.relevo = !!promoted;
      singleFlacDiag('sala-cambio', info);
    }
    return promoted;
  };
  // TVSnes pide MP3 desde la primera canción, dentro y fuera de la multisala (18-12-2026).
  // Las demás TV conservan la selección de formato anterior. El nombre puede llegar tras el arranque.
  function tvSnesPrefersMp3() {
    if (window.parent !== window) {
      try {
        // La pantalla de Tezcatl identifica el equipo incluso antes de recibir su nombre de la sala.
        var pantalla = /^\/(?:t\/)?(tvsnes|sala|comedor|cocina|tvviejo)(?:\.html)?\/?$/i.exec(
          window.parent.location.pathname,
        );
        if (pantalla) return pantalla[1].toLowerCase() === 'tvsnes';
      } catch (_) {}
    }
    return /^tv[\s_-]*snes(?:\s*\(tezcatl\))?$/i.test(String(deviceName || loadDeviceName()).trim());
  }
  var TV_MP3_IN_ROOM = FLAC_DECODE_FAILING_TV;
  if (TV_MP3_IN_ROOM && !browserRejectsFlac()) {
    try {
      localStorage.removeItem(ORIGINAL_FORMAT_EXCEPTION_KEY);
    } catch (_) {}
  }
  // Al unirse a una sala, la primera canción llega por una orden de la sala antes de que el equipo figure como
  // seguidor: mientras se aplica esa orden también cuenta como sala.
  var tvRoomCommandDepth = 0;
  function countAsRoom(original) {
    return function () {
      tvRoomCommandDepth++;
      try {
        return original.apply(this, arguments);
      } finally {
        tvRoomCommandDepth--;
      }
    };
  }
  applyMultiroomCommand = countAsRoom(applyMultiroomCommand);
  prepareMultiroomTrack = countAsRoom(prepareMultiroomTrack);
  startLocalRoomTrack = countAsRoom(startLocalRoomTrack);
  var originalFormatExceptionOutsideRoom = originalFormatException;
  originalFormatException = function () {
    if (tvSnesPrefersMp3()) return true;
    if (TV_MP3_IN_ROOM && !browserRejectsFlac()) return !!visualizerInMultiroom() || tvRoomCommandDepth > 0;
    return originalFormatExceptionOutsideRoom();
  };
  var showOriginalFormatSettingBeforeRoom = showOriginalFormatSetting;
  showOriginalFormatSetting = function () {
    showOriginalFormatSettingBeforeRoom();
    var box = document.getElementById('originalFormatSetting');
    if (!box) return;
    if (tvSnesPrefersMp3()) {
      box.querySelector('span').textContent = 'TVSnes · MP3 por defecto (hasta 320 kb/s)';
      box.querySelector('button').hidden = true;
      return;
    }
    if (!TV_MP3_IN_ROOM || browserRejectsFlac()) return;
    box.querySelector('span').textContent = 'Formato en este equipo: original (FLAC); en la multisala, MP3';
    box.querySelector('button').hidden = true;
  };
  showOriginalFormatSetting();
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
  // ---- Modo control ---------------------------------------------------------
  // Añadido 2026-12-11 (pedido del usuario): el iPhone de control («alfred-iphone») nunca reproduce
  // audio; solo manda la reproducción a otros equipos de Cimarrón. La detección mira el nombre
  // guardado del equipo o el interruptor de Configuración (cimarronModoControlV1 = 'si' | 'no').
  var MODO_CONTROL_CLAVE = 'cimarronModoControlV1';
  function modoControlActivo() {
    try {
      var forzado = localStorage.getItem(MODO_CONTROL_CLAVE);
      if (forzado === 'si') return true;
      if (forzado === 'no') return false;
    } catch (_) {}
    var nombre = '';
    try {
      nombre = String(localStorage.getItem('navidromePlayerDeviceNameV1') || '');
    } catch (_) {}
    return nombre.trim().toLowerCase().replace(/[\s_]+/g, '-') === 'alfred-iphone';
  }
  function selectorDeDestino() {
    var selector = window.personalMusicSelector;
    return selector && typeof selector.abrir === 'function' ? selector : null;
  }
  function abrirSelectorDeDestino(list, index) {
    var selector = selectorDeDestino();
    if (!selector) return false;
    selector.abrir(list, index);
    return true;
  }
  function avisarModoControl(texto) {
    var selector = window.personalMusicSelector;
    if (selector && typeof selector.avisar === 'function') selector.avisar(texto);
  }
  // Garantía final: aunque alguna función se salte el desvío al selector, este equipo no suena.
  function bloquearAudioDelEquipo() {
    try {
      var reproducirOriginal = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        if (this && (String(this.tagName) === 'AUDIO' || String(this.tagName) === 'VIDEO')) {
          var error = Error('Este equipo no reproduce audio: manda la reproducción a otro equipo.');
          error.name = 'ModoControlApagado';
          return Promise.reject(error);
        }
        return reproducirOriginal.apply(this, arguments);
      };
    } catch (_) {}
  }
  function aplicarModoControl() {
    if (!modoControlActivo()) return;
    document.documentElement.setAttribute('data-modo-control', 'si');
    window.personalMusicModoControl = { activo: true, clave: MODO_CONTROL_CLAVE };
    bloquearAudioDelEquipo();
  }
  window.personalMusicPlayer = {
    open: function () {
      el.ndDialog.showModal();
    },
    playCatalogSong: playCatalogSong,
    enqueueCatalogSong: enqueueCatalogSong,
    setCurrentFavoriteVisual: function (key, value) {
      var info = activeTrackInfo();
      if (info && String(key) === String(info.key)) setPlayerFavoriteVisual(value);
    },
    playRandom: playRandomCatalogSong,
    verifyLyrics: verifyCatalogLyrics,
    refreshLyrics: function (key) {
      if (
        currentTrack &&
        (!key || String(key) === String(currentCatalogKey || currentTrack.catalogKey || ''))
      )
        loadLyrics(currentTrack);
    },
    // Añadido 2026-11-26: canción que se ve ahora en el reproductor (local o de otra sala) y
    // recarga de su letra aunque no venga del catálogo (lo usa letra-instrumental-al-guardar.js).
    displayedCatalogKey: function () {
      var song = displayedCatalogSong();
      return song ? String(song.key || '') : '';
    },
    refreshDisplayedLyrics: function (key) {
      var track = displayTrack || currentTrack,
        song = displayedCatalogSong();
      if (!track || (key && (!song || String(song.key) !== String(key)))) return false;
      loadLyrics(track);
      return true;
    },
    catalogChanged: function () {
      if (!auth) return;
      if (directIndexLoading) {
        directIndexReloadPending = true;
        return;
      }
      directIndexReady = false;
      loadDirectIndex();
    },
    libraryRequest: api,
    // 2026-11-27 (el usuario): las listas sin conexión se guardan con el archivo original (FLAC), sin convertir.
    offlineStreamUrl: function (id) {
      if (!auth) throw Error('Navidrome no está conectado.');
      return apiUrl('stream', { id: String(id) });
    },
    coverArt: coverUrl,
    resolveCatalogTrack: resolveCatalogTrack,
    playTracks: playLibraryTracks,
    playCatalogKeys: playCatalogKeys,
    setStarred: setCatalogStar,
    rateTrack: rateCatalogTrack,
    addToPlaylist: addCatalogTrackToPlaylist,
    createPlaylist: createLibraryPlaylist,
    playRadio: playRadioStation,
    isConnected: function () {
      return !!auth;
    },
    multiroomInfo: multiroomInfo,
    prefersLocalRoomStart: isIOSDevice,
    startLocalRoomTrack: startLocalRoomTrack,
    resumeLocalRoomTrack: resumeLocalRoomTrack,
    prefetchMultiroomTrack: prefetchMultiroomTrack,
    waitForMultiroomAudio: waitForMultiroomAudio,
    prepareMultiroomTrack: prepareMultiroomTrack,
    applyMultiroomCommand: applyMultiroomCommand,
    scheduleMultiroomPlayback: scheduleMultiroomPlayback,
    runRemoteCommand: runRemoteCommand,
    acceptMultiroomPlayback: acceptMultiroomPlayback,
    retryMultiroomPlayback: retryMultiroomPlayback,
    remoteTrackInfo: function () {
      return remoteDisplayMode && displayTrack
        ? {
            id: String(displayTrack.id || ''),
            key: String((activeTrackInfo() || {}).key || ''),
            title: String(displayTrack.title || ''),
            artist: String(displayTrack.artist || ''),
            deviceId: String(displayTrack.deviceId || ''),
            playerName: String(displayTrack.playerName || ''),
          }
        : null;
    },
    currentTrackInfo: activeTrackInfo,
    addTrackIdToPlaylist: function (id, playlistId) {
      return api('updatePlaylist', { playlistId: playlistId, songIdToAdd: [id] });
    },
  };
  window.personalMusicPlayer.importLyrics = fetchEditableLyricsForCatalog;
  window.personalMusicPlayer.setDeviceName = setDeviceName;
  window.personalMusicPlayer.addTrackIdToPlaylist = addUniqueTrackIdToPlaylist;
  window.personalMusicPlayer.renamePlaylist = renameLibraryPlaylist;
  window.personalMusicPlayer.deletePlaylist = deleteLibraryPlaylist;
  window.personalMusicPlayer.removePlaylistTrack = removeLibraryPlaylistTrack;
  window.personalMusicPlayer.reorderPlaylist = reorderLibraryPlaylist;
  var originalRemoteCommand = window.personalMusicPlayer.runRemoteCommand;
  window.personalMusicPlayer.runRemoteCommand = function (type, payload) {
    if (
      type === 'select' &&
      payload &&
      payload.startRoom &&
      window.personalMusicMultiroom &&
      window.personalMusicMultiroom.startRoomFromRemote
    )
      return window.personalMusicMultiroom.startRoomFromRemote(payload, function () {
        return originalRemoteCommand(type, payload);
      });
    if (type === 'stop') stopLightDj();
    if (type === 'next' && djContinuousMode) return Promise.resolve(playNextLightDj(false));
    return originalRemoteCommand(type, payload);
  };
  window.personalMusicPlayer.playRandom = startLightDj;
  window.personalMusicPlayer.isLightDjActive = function () {
    return djContinuousMode;
  };
  aplicarModoControl();
  installLightDj();
  function handleRoomAudioWaiting() {
    var room = window.personalMusicMultiroom;
    if (roomStartJob || !room || !room.isFollower() || !currentTrack || playbackStopped || el.ndAudio.paused)
      return;
    if (!roomWaitingSince) roomWaitingSince = Date.now();
    roomBuffering = true;
  }
  el.ndAudio.onwaiting = handleRoomAudioWaiting;
  el.ndAudio.addEventListener('playing', refreshVisualizerMode);
  el.ndAudio.addEventListener('playing', installIOSBackgroundMediaControls);
  el.ndAudio.addEventListener('pause', refreshVisualizerMode);
  el.ndAudio.addEventListener('ended', refreshVisualizerMode);
  el.ndAudio.addEventListener('error', refreshVisualizerMode);
  setInterval(refreshVisualizerMode, 800);
})();
