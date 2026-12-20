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
