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
