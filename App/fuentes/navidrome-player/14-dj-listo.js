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
