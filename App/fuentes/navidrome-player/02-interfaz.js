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

