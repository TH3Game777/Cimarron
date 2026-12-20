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
