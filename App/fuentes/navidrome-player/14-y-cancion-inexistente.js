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
