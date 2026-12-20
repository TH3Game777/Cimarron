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
