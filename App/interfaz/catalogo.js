const audioExt = new Set(['flac', 'mp3', 'm4a', 'aac', 'wav', 'ogg', 'opus', 'wma', 'aiff']);
const videoExt = new Set(['mp4', 'mkv', 'mov', 'avi', 'webm', 'm4v', 'wmv']);
let songs = [],
  videos = [];
let manual = JSON.parse(localStorage.getItem('bibliotecaMusicalManual') || '{}');
let artistProfiles = JSON.parse(localStorage.getItem('bibliotecaMusicalArtists') || '{}');
let artistProfileCurrentName = '',
  artistEditorCurrentName = '';
let active = 'all';
let metadataQueueActive = false,
  metadataQueueIncludeAll = false,
  metadataQueueOrder = [],
  metadataQueueCurrentKey = '';
let editorSongKey = '',
  editorVideoDraft = [],
  editorAudioCandidates = [];
let verifiedFolderRoots = { audio: new Set(), video: new Set() };
let directoryHandleCache = {},
  directoryDbPromise = null,
  videoFileCache = new Map();
const $ = (id) => document.getElementById(id);
function mediaDirectoryDb() {
  if (!window.indexedDB) return Promise.reject(Error('IndexedDB no disponible'));
  if (!directoryDbPromise)
    directoryDbPromise = new Promise(function (resolve, reject) {
      var request = indexedDB.open('bibliotecaMusicalFolders', 1);
      request.onupgradeneeded = function () {
        var db = request.result;
        if (!db.objectStoreNames.contains('handles')) db.createObjectStore('handles');
      };
      request.onsuccess = function () {
        resolve(request.result);
      };
      request.onerror = function () {
        reject(request.error);
      };
    });
  return directoryDbPromise;
}
function directoryHandleKey(kind, key) {
  return kind + '::' + key;
}
function loadDirectoryHandle(kind, key) {
  var id = directoryHandleKey(kind, key);
  if (directoryHandleCache[id]) return Promise.resolve(directoryHandleCache[id]);
  return mediaDirectoryDb()
    .then(function (db) {
      return new Promise(function (resolve, reject) {
        var request = db.transaction('handles', 'readonly').objectStore('handles').get(id);
        request.onsuccess = function () {
          if (request.result) directoryHandleCache[id] = request.result;
          resolve(request.result || null);
        };
        request.onerror = function () {
          reject(request.error);
        };
      });
    })
    .catch(function () {
      return null;
    });
}
function storeDirectoryHandle(kind, key, handle) {
  var id = directoryHandleKey(kind, key);
  directoryHandleCache[id] = handle;
  return mediaDirectoryDb()
    .then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction('handles', 'readwrite');
        tx.objectStore('handles').put(handle, id);
        tx.oncomplete = function () {
          resolve(true);
        };
        tx.onerror = function () {
          reject(tx.error);
        };
        tx.onabort = function () {
          reject(tx.error || Error('No se pudo guardar la carpeta'));
        };
      });
    })
    .catch(function () {
      return false;
    });
}
function forgetDirectoryHandle(kind, key) {
  if (!key) return;
  var id = directoryHandleKey(kind, key);
  delete directoryHandleCache[id];
  return mediaDirectoryDb()
    .then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction('handles', 'readwrite');
        tx.objectStore('handles').delete(id);
        tx.oncomplete = resolve;
        tx.onerror = resolve;
        tx.onabort = resolve;
      });
    })
    .catch(function () {});
}
function reportSongDirectoryError(kind, error, song, savedKey) {
  if (error && error.name === 'NotFoundError' && savedKey) forgetDirectoryHandle(kind, savedKey);
  reportDirectoryError(kind, error);
}
function primeDirectoryHandles(key) {
  var ids = ['songEditLocateAudio', 'songEditLocateVideo', 'songEditAddVideo'];
  ids.forEach(function (id) {
    $(id).disabled = true;
  });
  Promise.all(
    ['audio', 'video'].map(function (kind) {
      return Promise.all([loadDirectoryHandle(kind, key), loadDirectoryHandle(kind, 'global')]);
    }),
  ).then(function () {
    if (editorSongKey !== key) return;
    ids.forEach(function (id) {
      $(id).disabled = false;
    });
  });
}
var globalPickerIds = ['audioBtn', 'videoBtn', 'refreshBtn', 'emptyPick'];
globalPickerIds.forEach(function (id) {
  var button = $(id);
  if (button) button.disabled = true;
});
Promise.all(
  ['audio', 'video'].map(function (kind) {
    return loadDirectoryHandle(kind, 'global');
  }),
).then(function () {
  globalPickerIds.forEach(function (id) {
    var button = $(id);
    if (button) button.disabled = false;
  });
});
async function collectDirectoryMedia(handle, kind, parent) {
  var out = [];
  for await (var entry of handle.values()) {
    if (entry.kind === 'directory') {
      var nested = await collectDirectoryMedia(entry, kind, parent ? parent + '/' + entry.name : entry.name);
      out = out.concat(nested);
    } else if ((kind === 'audio' ? audioExt : videoExt).has(ext(entry.name))) {
      var relative = (parent ? parent + '/' : '') + entry.name;
      out.push({
        name: entry.name,
        key: norm(entry.name),
        path: handle.name + '/' + relative,
        sourceFolder: handle.name,
        ext: ext(entry.name),
      });
    }
  }
  return out;
}
function showVideoOriginError(message) {
  var node = $('songEditVideoOrigin');
  node.textContent = message;
  node.hidden = false;
  node.dataset.searchError = 'true';
}
function clearVideoOriginError() {
  var node = $('songEditVideoOrigin');
  node.textContent = '';
  node.hidden = true;
  delete node.dataset.searchError;
}
function ext(n) {
  return (n.split('.').pop() || '').toLowerCase();
}
function norm(n) {
  return n
    .replace(/\.[^.]+$/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\b(official|video|audio|lyrics?|hd|4k|1080p|720p|visualizer|videoclip|clip)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
function splitTitle(n) {
  const b = n.replace(/\.[^.]+$/, '');
  const p = b.split(/\s+-\s+/);
  return p.length > 1
    ? { artist: p[0], title: p.slice(1).join(' - ') }
    : { artist: 'Artista por identificar', title: b };
}
function persist() {
  try {
    var manualJson = JSON.stringify(manual),
      manualStamp = Number(localStorage.getItem('bibliotecaMusicalManualUpdatedAt')) || 0;
    if (!manualStamp || localStorage.getItem('bibliotecaMusicalManual') !== manualJson)
      manualStamp = Math.max(Date.now(), manualStamp + 1);
    localStorage.setItem('bibliotecaMusicalManualUpdatedAt', String(manualStamp));
    localStorage.setItem(
      'bibliotecaMusical',
      JSON.stringify({
        songs: songs,
        videos: videos.map((v) => ({
          name: v.name,
          key: v.key,
          path: v.path || '',
          sourceFolder: v.sourceFolder || '',
          sourceId: v.sourceId || '',
        })),
        manual: manual,
        manualUpdatedAt: manualStamp,
        artistProfiles: artistProfiles,
      }),
    );
    localStorage.setItem('bibliotecaMusicalManual', manualJson);
    localStorage.setItem('bibliotecaMusicalArtists', JSON.stringify(artistProfiles));
  } catch (e) {
    say('No se pudo guardar en el navegador. Usa Guardar JSON para crear un respaldo.');
  }
  if (window.__catalogSync && window.__catalogSync.changed) window.__catalogSync.changed();
}
function loadAudio(files) {
  const map = new Map();
  for (const f of files) {
    if (!audioExt.has(ext(f.name))) continue;
    const key = norm(f.name),
      path = f.webkitRelativePath || f.path || f.name,
      root = f.sourceFolder || folderRootFromFiles([f]);
    if (root) verifiedFolderRoots.audio.add(root);
    if (!map.has(key)) {
      const x = splitTitle(f.name);
      map.set(key, {
        key,
        title: x.title,
        artist: x.artist,
        album: '—',
        duration: 0,
        genre: 0,
        bpm: 0,
        tone: 0,
        lyrics: false,
        files: [],
        audioSourceFolder: root,
        addedAt: Date.now(),
      });
    }
    const item = map.get(key);
    if (!item.audioSourceFolder) item.audioSourceFolder = root;
    item.files.push({
      name: f.name,
      ext: ext(f.name),
      path: path,
      sourceFolder: root,
      lastModified: Number(f.lastModified) || 0,
    });
  }
  const previous = new Map(songs.map((s) => [s.key, s]));
  songs = [...map.values()].map((fresh) => {
    const saved = previous.get(fresh.key);
    if (!saved) return fresh;
    const fileDate = fresh.files.reduce((v, f) => {
      const n = Number(f.lastModified) || 0;
      return n > 0 ? (!v || n < v ? n : v) : v;
    }, 0);
    return Object.assign({}, fresh, saved, {
      key: fresh.key,
      addedAt: Number(saved.addedAt) || fileDate || fresh.addedAt,
      files: fresh.files,
      audioSourceFolder: fresh.audioSourceFolder || saved.audioSourceFolder || '',
    });
  });
  persist();
  render();
  say(
    songs.length +
      ' canciones cargadas. Se agruparon archivos de distintos formatos cuando comparten nombre.',
  );
}
function loadVideos(files) {
  var sourceId = directoryHandleKey('video', 'global'),
    personal = videos.filter(function (v) {
      return v.sourceId && v.sourceId !== sourceId;
    }),
    scanned = files
      .filter(function (f) {
        return videoExt.has(ext(f.name));
      })
      .map(function (f) {
        var path = f.webkitRelativePath || f.path || f.name,
          root = f.sourceFolder || folderRootFromFiles([f]);
        if (root) verifiedFolderRoots.video.add(root);
        return { name: f.name, key: norm(f.name), path: path, sourceFolder: root, sourceId: sourceId };
      });
  videos = personal.concat(scanned);
  songs.forEach(function (song) {
    var matches = suggested(song);
    if (matches.length) {
      var origin = matches
        .map(function (v) {
          return v.sourceFolder || sourceFolderFromPath(v.path);
        })
        .find(Boolean);
      if (origin) song.videoSourceFolder = origin;
    }
  });
  persist();
  render();
  say(scanned.length + ' archivos de video analizados. Se conservaron las carpetas guardadas por canción.');
  migrateVideoAssociations();
}
function suggested(s) {
  return videos.filter((v) => v.key === s.key || v.key.includes(s.key) || s.key.includes(v.key));
}
function hasVideo(s) {
  return (manual[s.key] || []).length > 0;
}
function videoState(s) {
  return hasVideo(s) ? 'En biblioteca' : s.videoUnavailable ? 'No disponible' : 'Pendiente';
}
function suggestedForSong(s) {
  var ignored = (s.videoIgnored || []).map(function (x) {
      return String(x).toLowerCase();
    }),
    confirmedPaths = (manual[s.key] || []).map(function (v) {
      return String(v.path || v.name).toLowerCase();
    }),
    confirmedNames = (manual[s.key] || []).map(function (v) {
      return String(v.name || '').toLowerCase();
    }),
    found = suggested(s).slice(),
    sourceId = s.videoCandidateSourceId;
  if (sourceId)
    found = found.concat(
      videos.filter(function (v) {
        return v.sourceId === sourceId;
      }),
    );
  var seen = new Set();
  return found.filter(function (v) {
    var id = String(v.path || v.name).toLowerCase(),
      name = String(v.name || '').toLowerCase(),
      unique = id || name;
    if (seen.has(unique)) return false;
    seen.add(unique);
    return ignored.indexOf(id) < 0 && confirmedPaths.indexOf(id) < 0 && confirmedNames.indexOf(name) < 0;
  });
}
function hasRecognizedDuration(s) {
  var d = String(s.duration || '').trim();
  if (Number(d) > 0) return true;
  var p = d.split(':').map(Number);
  return (
    (p.length === 2 || p.length === 3) &&
    p.every(Number.isFinite) &&
    p.some(function (x) {
      return x > 0;
    })
  );
}
function isMetadataMissing(s) {
  var album = String(s.album || '').trim();
  var other = [s.genre, s.bpm, s.tone].some(function (v) {
    return v !== undefined && v !== null && String(v).trim() !== '' && String(v).trim() !== '0';
  });
  var artist = String(s.artist || '').trim(),
    unknownArtist =
      !artist || /^(artista por identificar|artista desconocido|desconocido|unknown|—|-)$/i.test(artist);
  return (
    unknownArtist ||
    !(s.metadataConfirmed || hasRecognizedDuration(s) || (album !== '' && album !== '—') || other)
  );
}

// Paginación de la lista de canciones (2026-12-06): con 1.300+ canciones, dibujar todas de una
// vez congestionaba la página. Ahora se dibuja una ventana inicial y un botón «Mostrar más».
var songRenderLimit = 150,
  songBaseRows = [],
  songVisibleRows = [];

function songRowHtml(s) {
  function edit(k, v) {
    return (
      '<div class="editable" data-key="' +
      esc(s.key) +
      '" data-field="' +
      k +
      '">' +
      esc(String(v || '')) +
      '</div>'
    );
  }
  var vids = manual[s.key] || [],
    suggestions = suggestedForSong(s),
    state = videoState(s),
    year =
      Number(s.year || s.releaseYear || s.albumYear) ||
      Number(String(s.releaseDate || '').slice(0, 4)) ||
      0;
  var actions = '';
  if (state === 'No disponible') {
    actions =
      '<button type="button" class="videoUnavailableToggle" data-key="' +
      esc(s.key) +
      '">Volver a pendientes</button>';
  } else {
    if (suggestions.length)
      actions +=
        '<button type="button" class="reviewVideoSuggestions" data-key="' +
        esc(s.key) +
        '">Validar sugerencia(s) (' +
        suggestions.length +
        ')</button>';
    actions +=
      '<button type="button" class="manualVideo" data-key="' +
      esc(s.key) +
      '">＋ Añadir videoclips</button>';
    if (state === 'Pendiente')
      actions +=
        '<button type="button" class="videoUnavailableToggle" data-key="' +
        esc(s.key) +
        '">Videoclip no disponible</button>';
  }
  var detail =
    state === 'No disponible'
      ? ''
      : vids.length
        ? '<small class="videoStatusNote">' + vids.length + ' videoclip(s) confirmados</small>'
        : suggestions.length
          ? '<small class="videoStatusNote">' + suggestions.length + ' sugerencia(s) por validar</small>'
          : '';
  return (
    '<div class="track" data-song-key="' +
    esc(s.key) +
    '"><div class="titleCell"><button type="button" class="nd-row-play" title="Reproducir canción" aria-label="Reproducir canción" onclick="event.stopPropagation();window.personalMusicPlayer&&window.personalMusicPlayer.playCatalogSong(this.parentNode.parentNode.dataset.songKey)">▶</button>' +
    (s.artwork
      ? '<img class="albumThumb" src="' + esc(s.artwork) + '" alt="Portada del álbum">'
      : '<div class="cover">♫</div>') +
    edit('title', s.title) +
    '</div><div class="artistCell">' +
    edit('artist', s.artist) +
    '</div><div class="albumCell">' +
    edit('album', s.album) +
    '</div><div class="yearCell">' +
    edit('year', year || '0') +
    '</div><div class="playCountCell" data-key="' +
    esc(s.key) +
    '" role="button" tabindex="0" title="Doble clic para editar reproducciones">' +
    Number(s.playCount || 0) +
    '</div><div class="durationCell">' +
    edit('duration', s.duration ?? 0) +
    '</div><div class="genreCell">' +
    edit('genre', s.genre ?? 0) +
    '</div><div class="videoCell"><span class="cliplist">' +
    state +
    '</span>' +
    detail +
    actions +
    '</div><div class="lyricsCell"><span class="' +
    (hasLyricsInfo(s) ? 'lyricsyes' : 'lyricsno') +
    '">' +
    (hasLyricsInfo(s) ? 'Disponible' : 'No disponible') +
    '</span><button class="lyricsToggle" data-action="' +
    (hasLyricsInfo(s)
      ? cleanWebLink(getLyricsSource(s))
        ? 'open-source'
        : getLyricsSource(s)
          ? 'edit'
          : 'toggle'
      : 'toggle') +
    '" data-key="' +
    esc(s.key) +
    '">' +
    (hasLyricsInfo(s)
      ? cleanWebLink(getLyricsSource(s))
        ? 'Abrir fuente'
        : getLyricsSource(s)
          ? 'Editar'
          : 'Quitar'
      : 'Marcar') +
    '</button></div><div class="playlistMembershipCell"><button type="button" class="playlistMembershipButton" data-song-action="memberships" data-song-key="' +
    esc(s.key) +
    '" aria-label="Ver playlists de ' +
    esc(s.title || 'la canción') +
    '" title="Ver playlists">☷</button></div></div>'
  );
}

function renderSongWindow() {
  var list = $('list');
  if (!list) return;
  var total = songVisibleRows.length,
    limit = Math.max(0, songRenderLimit),
    win = songVisibleRows.slice(0, limit);
  if (!win.length) list.innerHTML = '<div class="empty">No hay canciones para mostrar.</div>';
  else {
    list.innerHTML = win.map(songRowHtml).join('');
    if (total > limit)
      list.insertAdjacentHTML(
        'beforeend',
        '<div class="loadMoreBar" style="text-align:center;padding:14px 0"><button type="button" id="loadMoreSongs" class="primary">Mostrar más canciones (' +
          (total - limit) +
          ' restantes)</button></div>',
      );
  }
  var shown = $('shown');
  if (shown)
    shown.textContent = !total
      ? 'No hay canciones para mostrar.'
      : total > limit
        ? 'Mostrando ' + win.length + ' de ' + total + ' canciones'
        : 'Mostrando ' + total + ' de ' + total + ' canciones';
  var songStatus = $('songViewStatus');
  if (songStatus) songStatus.textContent = total + ' canciones';
  applyWidths();
}

window.__songs = {
  getBaseRows: function () {
    return songBaseRows;
  },
  getFinalRows: function () {
    return songVisibleRows;
  },
  setFinalRows: function (rows) {
    songVisibleRows = rows || [];
    renderSongWindow();
  },
  getShownCount: function () {
    return Math.min(Math.max(0, songRenderLimit), songVisibleRows.length);
  },
  getTotal: function () {
    return songVisibleRows.length;
  },
};

function render() {
  var q = $('query').value.toLowerCase().trim();
  var rows = songs.filter(function (s) {
    return (
      (active === 'all' ||
        (active === 'video'
          ? hasVideo(s)
          : active === 'missingData'
            ? isMetadataMissing(s)
            : active === 'missing'
              ? isVideoPending(s)
              : active === 'unavailable'
                ? videoState(s) === 'No disponible'
                : !hasVideo(s))) &&
      (!q || (s.title + ' ' + s.artist + ' ' + (s.album || '')).toLowerCase().includes(q))
    );
  });
  if (sortBy)
    rows.sort(function (a, b) {
      var x = sortValue(a, sortBy),
        y = sortValue(b, sortBy),
        nx = Number(x),
        ny = Number(y),
        c =
          x !== '' && y !== '' && Number.isFinite(nx) && Number.isFinite(ny)
            ? nx - ny
            : String(x).localeCompare(String(y), 'es', { sensitivity: 'base', numeric: true });
      return sortDir * c;
    });
  songBaseRows = rows;
  songVisibleRows = rows;
  $('songCount').textContent = songs.length.toLocaleString('es');
  $('videoCount').textContent = songs.filter(hasVideo).length.toLocaleString('es');
  $('unavailableCount').textContent = songs
    .filter(function (s) {
      return videoState(s) === 'No disponible';
    })
    .length.toLocaleString('es');
  $('missingCount').textContent = songs.filter(isVideoPending).length.toLocaleString('es');
  var cols = [
    ['title', 'Canción'],
    ['artist', 'Artista'],
    ['album', 'Álbum'],
    ['year', 'Año'],
    ['playCount', 'Rep'],
    ['duration', 'Duración'],
    ['genre', 'Género'],
    ['video', 'Videoclips'],
    ['lyrics', 'Letra'],
    ['', 'Playlists'],
  ];
  $('tableHead').innerHTML = cols
    .map(function (c, i) {
      return (
        '<div class="headcell"><button type="button" ' +
        (c[0] ? 'data-sort="' + c[0] + '"' : '') +
        '>' +
        c[1] +
        (c[0] && sortBy === c[0] ? (sortDir === 1 ? ' ↑' : ' ↓') : '') +
        '</button><i class="resizer" data-col="' +
        i +
        '" role="separator" aria-orientation="vertical" tabindex="0" title="Arrastra para cambiar el ancho"></i></div>'
      );
    })
    .join('');
  renderSongWindow();
  var albums = Array.from(
    new Set(
      songs
        .map(function (s) {
          return s.album;
        })
        .filter(Boolean),
    ),
  );
  var old = $('albums');
  if (old) old.remove();
  document.body.insertAdjacentHTML(
    'beforeend',
    '<datalist id="albums">' +
      albums
        .map(function (a) {
          return '<option value="' + esc(a) + '">';
        })
        .join('') +
      '</datalist>',
  );
}
function getLyricsSource(s) {
  return String((s && (s.lyricsSource || s.lyricsUrl || s.lyricsPath)) || '').trim();
}
function hasLyricsInfo(s) {
  return !!(
    s &&
    (s.lyrics === true ||
      s.lyrics === 1 ||
      s.lyricsDetected === true ||
      getLyricsSource(s) ||
      String(s.lyricsText || '').trim())
  );
}
function cleanWebLink(value) {
  try {
    var u = new URL(String(value || '').trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : '';
  } catch (e) {
    return '';
  }
}
function getProviderLinks(song) {
  var links = Object.assign({}, (song && song.providerLinks) || {});
  if (!links.appleMusic && song && song.source === 'Apple iTunes' && song.metadataUrl)
    links.appleMusic = song.metadataUrl;
  if (!links.musicBrainz && song && song.musicbrainzId)
    links.musicBrainz = 'https://musicbrainz.org/recording/' + encodeURIComponent(song.musicbrainzId);
  if (!links.discogs && song && song.discogsUrl) links.discogs = song.discogsUrl;
  if (!links.spotify && song && song.spotifyUrl) links.spotify = song.spotifyUrl;
  return links;
}
function providerSearchUrl(song, provider) {
  var ids = {
      google: 'songEditGoogleUrl',
      appleMusic: 'songEditAppleUrl',
      musicBrainz: 'songEditMusicBrainzUrl',
      discogs: 'songEditDiscogsUrl',
      spotify: 'songEditSpotifyUrl',
    },
    links = getProviderLinks(song),
    typed = ids[provider] && $(ids[provider]) ? $(ids[provider]).value : '',
    direct = provider === 'googleLyrics' ? '' : cleanWebLink(typed || links[provider]);
  if (direct) return direct;
  var q =
    String(song.title || '') +
    ' ' +
    String(song.artist || '') +
    (provider === 'googleLyrics' ? ' letra canción' : '');
  var encoded = encodeURIComponent(q);
  return provider === 'appleMusic'
    ? 'https://music.apple.com/search?term=' + encoded
    : provider === 'musicBrainz'
      ? 'https://musicbrainz.org/search?query=' + encoded + '&type=recording&method=indexed'
      : provider === 'discogs'
        ? 'https://www.discogs.com/search/?q=' + encoded + '&type=all'
        : provider === 'spotify'
          ? 'https://open.spotify.com/search/' + encoded
          : 'https://www.google.com/search?q=' + encoded;
}
document.addEventListener('click', function (e) {
  var importButton = e.target.closest('[data-provider-import="appleMusic"]');
  if (!importButton) return;
  var song = songs.find(function (x) {
    return x.key === editorSongKey;
  });
  if (!song) return;
  var link = $('songEditAppleUrl').value.trim();
  if (!link) {
    say('Pega primero el enlace de Apple Music.');
    return;
  }
  song.providerLinks = Object.assign({}, song.providerLinks || {}, { appleMusic: link });
  persist();
  importAppleMetadataFromLink(song, link, true);
});
document.addEventListener('click', function (e) {
  var b = e.target.closest('[data-provider-search]');
  if (!b) return;
  var song = songs.find(function (x) {
    return x.key === editorSongKey;
  });
  if (!song) return;
  var url = providerSearchUrl(song, b.dataset.providerSearch);
  if (url) window.open(url, '_blank', 'noopener,noreferrer');
});
function sortValue(s, k) {
  if (k === 'files')
    return (s.files || [])
      .map(function (f) {
        return f.ext;
      })
      .join(' ');
  if (k === 'video') return (manual[s.key] || []).length;
  if (k === 'lyrics') return hasLyricsInfo(s) ? 1 : 0;
  if (k === 'playCount') return Number(s.playCount || 0);
  if (k === 'lastPlayedAt') return Number(s.lastPlayedAt || 0);
  if (k === 'addedAt') {
    if (Number(s.addedAt) > 0) return Number(s.addedAt);
    return (s.files || []).reduce(function (v, f) {
      var n = Number(f.lastModified) || 0;
      return n > 0 ? (!v || n < v ? n : v) : v;
    }, 0);
  }
  return s[k] || '';
}
function esc(s) {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}
function say(m) {
  var text = String(m || '');
  if (/^(Biblioteca sincronizada|Catálogo sincronizado|Catálogo restaurado|Catálogo local)/i.test(text)) {
    var passive = $('notice');
    passive.textContent = '';
    passive.classList.remove('show');
    return;
  }
  var notice = $('notice');
  notice.textContent = text;
  notice.classList.add('show');
}
$('audioBtn').onclick = () => selectLibraryDirectory('audio');
$('videoBtn').onclick = () => selectLibraryDirectory('video');
$('videoRepairBtn').onclick = repairAllVideoAssociations;
$('emptyPick').onclick = () => selectLibraryDirectory('audio');
$('audioInput').onchange = (e) => loadAudio([...e.target.files]);
$('videoInput').onchange = (e) => loadVideos([...e.target.files]);
$('query').oninput = render;
document.querySelectorAll('.filter').forEach(
  (b) =>
    (b.onclick = () => {
      document.querySelectorAll('.filter').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      active = b.dataset.filter;
      render();
    }),
);
$('refreshBtn').onclick = () => {
  if (confirm('¿Actualizar música? Pulsa Cancelar para revisar videos.')) selectLibraryDirectory('audio');
  else selectLibraryDirectory('video');
};
$('saveBtn').onclick = () => {
  const data = {
    version: 1,
    songs,
    videos: videos.map((v) => ({
      name: v.name,
      key: v.key,
      path: v.path || '',
      sourceFolder: v.sourceFolder || '',
      sourceId: v.sourceId || '',
    })),
    manual,
    artistProfiles,
  };
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  a.download = 'biblioteca-musical.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  say('JSON descargado para editar o usar como respaldo.');
};
$('loadBtn').onclick = () => $('jsonInput').click();
$('verifyLyricsBtn').onclick = function () {
  var button = this,
    player = window.personalMusicPlayer;
  if (!player || !player.verifyLyrics) {
    say('Abre el reproductor y conecta con Navidrome antes de verificar las letras.');
    return;
  }
  button.disabled = true;
  button.textContent = 'Verificando…';
  player
    .verifyLyrics(function (done, total) {
      button.textContent = 'Verificando ' + done + '/' + total;
    })
    .then(function (result) {
      render();
      applyWidths();
      say(
        'Verificación terminada: ' +
          result.available +
          ' canciones con letra en Navidrome; ' +
          result.checked +
          ' revisadas.' +
          (result.errors ? ' ' + result.errors + ' no se pudieron consultar.' : ''),
      );
    })
    .catch(function (error) {
      say(error.message || 'No se pudieron verificar las letras.');
    })
    .finally(function () {
      button.disabled = false;
      button.textContent = 'Verificar letras';
    });
};
$('jsonInput').onchange = async (e) => {
  try {
    const f = e.target.files[0];
    if (!f) return;
    const d = JSON.parse(await f.text());
    if (!Array.isArray(d.songs) || typeof d.manual !== 'object') throw Error('Formato no válido');
    songs = d.songs;
    videos = d.videos || [];
    manual = d.manual || {};
    if (d.artistProfiles) artistProfiles = d.artistProfiles;
    localStorage.setItem('bibliotecaMusicalManual', JSON.stringify(manual));
    localStorage.setItem('bibliotecaMusicalArtists', JSON.stringify(artistProfiles));
    persist();
    render();
    say('Catálogo JSON cargado correctamente.');
  } catch (err) {
    say('No se pudo importar el JSON: ' + err.message);
  }
  e.target.value = '';
};
function chooseVideoFiles(song, onSelect) {
  var personal = directoryHandleCache[directoryHandleKey('video', song.key)],
    saved = personal || directoryHandleCache[directoryHandleKey('video', 'global')],
    savedKey = personal ? song.key : saved ? 'global' : '';
  if (window.showOpenFilePicker) {
    var options = { multiple: true, id: 'musicVideoFiles' };
    if (saved) options.startIn = saved;
    var promise;
    try {
      promise = window.showOpenFilePicker(options);
    } catch (error) {
      reportSongDirectoryError('video', error, song, savedKey);
      return;
    }
    promise
      .then(async function (handles) {
        var selected = [];
        for (var i = 0; i < handles.length; i++) {
          var file = await handles[i].getFile();
          if (videoExt.has(ext(file.name))) {
            var handleKey = 'clip-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + i);
            await storeDirectoryHandle('videoFile', handleKey, handles[i]);
            selected.push({
              name: file.name,
              path: (saved ? saved.name + '/' : '') + file.name,
              sourceFolder: saved ? saved.name : '',
              ext: ext(file.name),
              handleKey: handleKey,
            });
          }
        }
        onSelect(selected);
      })
      .catch(function (error) {
        reportSongDirectoryError('video', error, song, savedKey);
      });
    return;
  }
  var picker = document.createElement('input');
  picker.type = 'file';
  picker.accept = 'video/*';
  picker.multiple = true;
  picker.onchange = function () {
    var selected = Array.from(picker.files || [])
      .filter(function (f) {
        return videoExt.has(ext(f.name));
      })
      .map(function (f) {
        var handleKey = 'clip-' + Date.now() + '-' + Math.random().toString(36).slice(2);
        videoFileCache.set(handleKey, f);
        return {
          name: f.name,
          path: f.webkitRelativePath || f.name,
          sourceFolder: folderRootFromFiles([f]),
          ext: ext(f.name),
          handleKey: handleKey,
        };
      });
    onSelect(selected);
  };
  picker.click();
}
$('list').addEventListener('click', function (e) {
  if (e.target.closest('#loadMoreSongs')) {
    songRenderLimit += 200;
    renderSongWindow();
    if (window.personalMusicLibrary && window.personalMusicLibrary.decorateSongActions)
      window.personalMusicLibrary.decorateSongActions();
    return;
  }
  var review = e.target.closest('.reviewVideoSuggestions');
  if (review) {
    var reviewSong = songs.find(function (x) {
      return x.key === review.dataset.key;
    });
    if (reviewSong) openSongEditor(reviewSong);
    return;
  }
  var b = e.target.closest('.manualVideo');
  if (!b) return;
  var key = b.dataset.key,
    song = songs.find(function (x) {
      return x.key === key;
    });
  if (!song) return;
  chooseVideoFiles(song, function (selected) {
    if (!selected.length) return;
    song.videoUnavailable = false;
    var before = (manual[key] || []).length;
    manual[key] = mergeVideoAssignments(manual[key], selected);
    var added = manual[key].length - before;
    persist();
    render();
    say(added + ' videoclip(s) asignado(s).');
  });
});
var sortBy = '',
  sortDir = 1;
var columnDefaults = [300, 135, 135, 70, 58, 72, 92, 150, 78, 86],
  widths = [];
try {
  widths = JSON.parse(localStorage.getItem('columnWidths') || 'null');
} catch (e) {
  widths = [];
}
if (!Array.isArray(widths)) widths = [];
if (widths.length === 11)
  widths = [
    widths[0],
    widths[1],
    widths[2],
    70,
    widths[3],
    widths[4],
    widths[5],
    widths[6],
    widths[7],
    widths[8],
    widths[9],
    widths[10],
  ];
if (widths.length === 12)
  widths = [
    widths[0],
    widths[1],
    widths[2],
    widths[3],
    widths[4],
    widths[5],
    widths[6],
    widths[10],
    widths[11],
  ];
widths = columnDefaults.map(function (v, i) {
  var n = Number(widths[i]);
  return Number.isFinite(n) && n >= 55 ? Math.max(i === 0 ? 300 : 55, n) : v;
});
localStorage.setItem('columnWidths', JSON.stringify(widths));
function applyWidths() {
  var grid = widths
      .map(function (n) {
        return n + 'px';
      })
      .join(' '),
    host = document.querySelector('.library');
  if (host) host.style.setProperty('--grid', grid);
  document.querySelectorAll('.table-head,.track').forEach(function (x) {
    x.style.setProperty('--grid', grid);
  });
}
document.addEventListener('click', function (e) {
  var b = e.target.closest('[data-sort]');
  if (b) {
    var k = b.dataset.sort;
    sortDir = sortBy === k ? -sortDir : 1;
    sortBy = k;
    render();
    applyWidths();
  }
  var unavailable = e.target.closest('.videoUnavailableToggle');
  if (unavailable) {
    var song = songs.find(function (x) {
      return x.key === unavailable.dataset.key;
    });
    if (song) {
      song.videoUnavailable = !song.videoUnavailable;
      persist();
      render();
      applyWidths();
      say(
        song.videoUnavailable
          ? 'Estado guardado: videoclip no disponible.'
          : hasVideo(song)
            ? 'Estado quitado; hay un videoclip asignado.'
            : 'Estado quitado; canción devuelta a pendientes de video.',
      );
    }
    return;
  }
  var l = e.target.closest('.lyricsToggle');
  if (l) {
    var s = songs.find(function (x) {
      return x.key === l.dataset.key;
    });
    if (!s) return;
    if (l.dataset.action === 'open-source') {
      var sourceLink = cleanWebLink(getLyricsSource(s));
      if (sourceLink) window.open(sourceLink, '_blank', 'noopener,noreferrer');
      else openSongEditor(s);
      return;
    }
    if (l.dataset.action === 'edit') {
      openSongEditor(s);
      return;
    }
    s.lyrics = !hasLyricsInfo(s);
    if (!s.lyrics) s.lyricsDetected = false;
    persist();
    render();
    applyWidths();
  }
});
document.addEventListener('change', function (e) {
  if (e.target.matches('[data-field="album"]')) {
    var s = songs.find(function (x) {
      return x.key === e.target.dataset.key;
    });
    s.album = e.target.value;
    persist();
    render();
    applyWidths();
  }
});
document.addEventListener('focusout', function (e) {
  if (e.target.matches('[contenteditable][data-field]')) {
    var s = songs.find(function (x) {
      return x.key === e.target.dataset.key;
    });
    if (s) {
      s[e.target.dataset.field] = e.target.textContent.trim();
      e.target.removeAttribute('contenteditable');
      persist();
    }
  }
});
document.addEventListener('pointerdown', function (e) {
  var h = e.target.closest('.resizer');
  if (!h) return;
  e.preventDefault();
  var i = Number(h.dataset.col),
    start = e.clientX,
    base = widths[i];
  function move(ev) {
    widths[i] = Math.max(55, base + ev.clientX - start);
    applyWidths();
  }
  function up() {
    localStorage.setItem('columnWidths', JSON.stringify(widths));
    document.removeEventListener('pointermove', move);
    document.removeEventListener('pointerup', up);
  }
  document.addEventListener('pointermove', move);
  document.addEventListener('pointerup', up);
});
document.addEventListener('keydown', function (e) {
  var h = e.target.closest('.resizer');
  if (!h || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  e.preventDefault();
  var i = Number(h.dataset.col);
  widths[i] = Math.max(55, widths[i] + (e.key === 'ArrowRight' ? 10 : -10));
  applyWidths();
  localStorage.setItem('columnWidths', JSON.stringify(widths));
});
try {
  const saved = JSON.parse(localStorage.getItem('bibliotecaMusical') || 'null');
  if (saved) {
    songs = saved.songs || [];
    videos = saved.videos || [];
    manual = saved.manual || manual;
    artistProfiles = saved.artistProfiles || artistProfiles;
  }
} catch (e) {
  say('No se pudo restaurar el catálogo guardado; importa tu JSON.');
}
render();
applyWidths();
$('closeMetadata').onclick = function () {
  $('metadataDialog').close();
};
document.addEventListener('click', function (e) {
  var b = e.target.closest('.metadataSearch');
  if (!b) return;
  var song = songs.find(function (x) {
    return x.key === b.dataset.key;
  });
  if (song) searchMetadata(song);
});
function addMusicBrainzFallback(song, enabled) {
  var box = $('metadataResults'),
    wrap = document.createElement('div'),
    btn = document.createElement('button');
  wrap.className = 'mbFallback';
  if (!enabled) {
    var label = document.createElement('label'),
      check = document.createElement('input');
    check.type = 'checkbox';
    check.onchange = function () {
      btn.disabled = !check.checked;
    };
    label.append(check, document.createTextNode(' Ninguno de estos resultados coincide con mi canción'));
    wrap.append(label);
  }
  btn.type = 'button';
  btn.textContent = 'Buscar en MusicBrainz';
  btn.disabled = !enabled;
  btn.onclick = function () {
    lookupMusicBrainz(song);
  };
  wrap.append(btn);
  box.append(wrap);
}
function addDiscogsSearch(song, box) {
  var section = document.createElement('section');
  section.className = 'discogsSearch';
  var title = document.createElement('h3');
  title.textContent = 'Buscar también en Discogs';
  var note = document.createElement('p');
  note.textContent =
    'El token se guarda solo en este navegador y no se incluye en el JSON. Puedes cambiarlo aquí cuando quieras.';
  var token = document.createElement('input');
  token.type = 'password';
  token.autocomplete = 'off';
  token.placeholder = 'Discogs personal access token';
  token.className = 'fieldInput';
  token.value = localStorage.getItem('discogsApiToken') || '';
  var saveToken = document.createElement('button');
  saveToken.type = 'button';
  saveToken.textContent = 'Guardar token en este navegador';
  saveToken.onclick = function () {
    localStorage.setItem('discogsApiToken', token.value.trim());
    say('Token guardado en este navegador. No se exporta al JSON.');
  };
  var help = document.createElement('a');
  help.href = 'https://www.discogs.com/settings/developers';
  help.target = '_blank';
  help.rel = 'noopener';
  help.textContent = 'Obtener token de Discogs';
  var go = document.createElement('button');
  go.type = 'button';
  go.textContent = 'Buscar en Discogs';
  var results = document.createElement('div');
  results.className = 'discogsResults';
  function run(page) {
    if (!token.value.trim()) {
      say('Pega tu token de Discogs.');
      token.focus();
      return;
    }
    results.innerHTML = '<p>Buscando en Discogs…</p>';
    var url =
      'https://api.discogs.com/database/search?type=release&track=' +
      encodeURIComponent(song.title) +
      '&artist=' +
      encodeURIComponent(song.artist) +
      '&per_page=100&page=' +
      page;
    fetch(url, { headers: { Authorization: 'Discogs token=' + token.value.trim() } })
      .then(function (r) {
        if (!r.ok) throw Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (data) {
        results.innerHTML = '';
        var items = data.results || [];
        if (!items.length) {
          results.innerHTML = '<p>No se encontraron resultados de Discogs.</p>';
          return;
        }
        items.forEach(function (r) {
          var card = document.createElement('div');
          card.className = 'discogsResult';
          var img = document.createElement('img');
          img.src = r.thumb || r.cover_image || '';
          img.alt = '';
          var info = document.createElement('div'),
            choose = document.createElement('button'),
            link = document.createElement('a');
          choose.type = 'button';
          choose.textContent =
            (r.title || 'Lanzamiento') +
            (r.year ? ' · ' + r.year : '') +
            (r.country ? ' · ' + r.country : '');
          choose.onclick = function () {
            song.album = r.title || song.album;
            song.year = Number(r.year) || song.year || 0;
            song.releaseDate = r.year ? String(r.year) : song.releaseDate || '';
            song.genre = (r.genre || []).join(', ') || song.genre || 0;
            song.discogsReleaseId = r.id;
            song.discogsUrl = r.uri ? 'https://www.discogs.com' + r.uri : r.resource_url;
            song.providerLinks = Object.assign({}, song.providerLinks || {}, { discogs: song.discogsUrl });
            song.artwork = r.cover_image || song.artwork;
            song.source = 'Discogs';
            song.metadataConfirmed = true;
            finishMetadataSelection(
              song,
              'Resultado de Discogs guardado. Verifica que sea la edición correcta.',
            );
          };
          link.href = r.uri ? 'https://www.discogs.com' + r.uri : r.resource_url;
          link.target = '_blank';
          link.rel = 'noopener';
          link.textContent = 'Data provided by Discogs · Ver lanzamiento';
          info.append(choose, document.createElement('br'), link);
          card.append(img, info);
          results.append(card);
        });
        var pg = data.pagination || {};
        if (pg.page < pg.pages) {
          var more = document.createElement('button');
          more.type = 'button';
          more.textContent = 'Cargar más resultados';
          more.onclick = function () {
            run(pg.page + 1);
          };
          results.append(more);
        }
      })
      .catch(function (err) {
        results.innerHTML =
          '<p>No se pudo consultar Discogs. Comprueba el token y conexión.</p><p>' +
          esc(err.message) +
          '</p>';
        addDiscogsSearch(song, box);
      });
  }
  go.onclick = function () {
    run(1);
  };
  section.append(title, note, token, saveToken, help, go, results);
  box.append(section);
}
function lookupMusicBrainz(song) {
  var box = $('metadataResults');
  box.innerHTML = '<p>Buscando en MusicBrainz…</p>';
  var clean = function (x) {
    return String(x || '').replace(/["\\]/g, ' ');
  };
  var query = 'recording:"' + clean(song.title) + '" AND artist:"' + clean(song.artist) + '"';
  var url = 'https://musicbrainz.org/ws/2/recording/?fmt=json&limit=10&query=' + encodeURIComponent(query);
  fetch(url)
    .then(function (r) {
      if (!r.ok) throw Error('HTTP ' + r.status);
      return r.json();
    })
    .then(function (data) {
      var list = data.recordings || [];
      box.innerHTML = '';
      if (!list.length) {
        box.innerHTML = '<p>MusicBrainz tampoco encontró coincidencias.</p>';
        addDiscogsSearch(song, box);
        return;
      }
      list.forEach(function (r) {
        var b = document.createElement('button'),
          artist = (r['artist-credit'] || [])
            .map(function (x) {
              return typeof x === 'string' ? x : x.name || (x.artist && x.artist.name) || '';
            })
            .join('');
        b.className = 'mbResult';
        b.type = 'button';
        b.textContent = r.title + ' — ' + artist + ' · compatibilidad ' + (r.score || 0) + '%';
        b.onclick = function () {
          song.title = r.title || song.title;
          song.artist = artist || song.artist;
          if (r.length)
            song.duration =
              Math.floor(r.length / 60000) + ':' + String(Math.floor(r.length / 1000) % 60).padStart(2, '0');
          if (r.releases && r.releases.length) {
            song.album = r.releases[0].title;
            song.releaseId = r.releases[0].id;
            song.releaseDate = r.releases[0].date || song.releaseDate || '';
          }
          song.releaseDate = song.releaseDate || r['first-release-date'] || '';
          song.year = Number(String(song.releaseDate || '').slice(0, 4)) || song.year || 0;
          song.musicbrainzId = r.id;
          song.metadataUrl = 'https://musicbrainz.org/recording/' + r.id;
          song.providerLinks = Object.assign({}, song.providerLinks || {}, { musicBrainz: song.metadataUrl });
          if (song.releaseId)
            song.artwork = 'https://coverartarchive.org/release/' + song.releaseId + '/front-250';
          song.source = 'MusicBrainz';
          song.metadataConfirmed = true;
          finishMetadataSelection(
            song,
            'Datos de MusicBrainz guardados. Revisa que sea la versión correcta.',
          );
        };
        box.append(b);
      });
      addDiscogsSearch(song, box);
    })
    .catch(function (err) {
      var unavailable = /HTTP 503/.test(err.message);
      box.innerHTML =
        '<p>' +
        (unavailable
          ? 'MusicBrainz está temporalmente no disponible (HTTP 503). Puedes reintentar en un momento o usar Discogs.'
          : 'No se pudo consultar MusicBrainz automáticamente. Puedes abrir la búsqueda externa:') +
        '</p><a target="_blank" rel="noopener" href="' +
        url +
        '">Abrir resultados de MusicBrainz</a><p>' +
        esc(err.message) +
        '</p>';
      var retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = 'Reintentar MusicBrainz';
      retry.onclick = function () {
        lookupMusicBrainz(song);
      };
      box.append(retry);
      addDiscogsSearch(song, box);
    });
}
function folderRootFromFiles(files) {
  for (var i = 0; i < (files || []).length; i++) {
    var path = files[i].webkitRelativePath || files[i].path || '';
    if (path.indexOf('/') >= 0) return path.split('/')[0];
  }
  return '';
}
function sourceFolderFromPath(path) {
  return path && path.indexOf('/') >= 0 ? path.split('/')[0] : '';
}
function updateSongEditorOrigins(song) {
  var audio = $('songEditAudioOrigin'),
    video = $('songEditVideoOrigin');
  if (audio) {
    var audioFiles = song.files || [],
      audioRoots = Array.from(
        new Set(
          audioFiles
            .map(function (f) {
              return f.sourceFolder || sourceFolderFromPath(f.path);
            })
            .filter(Boolean),
        ),
      ),
      audioLocation = audioFiles
        .map(function (f) {
          return f.path || f.name;
        })
        .filter(Boolean);
    if (!audioRoots.length && song.audioSourceFolder) audioRoots.push(song.audioSourceFolder);
    audio.textContent = audioFiles.length
      ? 'Origen de audio registrado: ' + (audioLocation.join(' · ') || audioRoots.join(' · '))
      : audioRoots.length
        ? 'Carpeta de audio revisada: ' + audioRoots.join(' · ')
        : 'Todavía no hay un origen de audio registrado para esta canción.';
    audio.hidden = false;
  }
  if (video && !video.dataset.searchError) {
    var clips = manual[song.key] || [],
      videoRoots = Array.from(
        new Set(
          clips
            .map(function (v) {
              return v.sourceFolder || sourceFolderFromPath(v.path);
            })
            .filter(Boolean),
        ),
      ),
      videoLocation = clips
        .map(function (v) {
          return v.path || v.name;
        })
        .filter(Boolean);
    if (!videoRoots.length && song.videoSourceFolder) videoRoots.push(song.videoSourceFolder);
    video.textContent = clips.length
      ? 'Origen de videoclip registrado: ' + (videoLocation.join(' · ') || videoRoots.join(' · '))
      : videoRoots.length
        ? 'Carpeta de videos revisada: ' + videoRoots.join(' · ')
        : 'Todavía no hay un origen de video registrado para esta canción.';
    video.hidden = false;
  }
}
function editorFileMatchesSong(file, song) {
  var fileKey = norm(file.name || '');
  if (!fileKey) return false;
  var known = (song.files || []).map(function (f) {
      return norm(f.name || '');
    }),
    targets = [song.title, song.artist && song.title ? song.artist + ' ' + song.title : '', song.key]
      .concat(known)
      .map(function (v) {
        return norm(String(v || ''));
      })
      .filter(Boolean);
  return targets.some(function (target) {
    return (
      fileKey === target ||
      (Math.min(fileKey.length, target.length) >= 5 && (fileKey.includes(target) || target.includes(fileKey)))
    );
  });
}
function renderSongEditorAudioCandidates(song) {
  var heading = $('songEditAudioCandidatesHeading'),
    box = $('songEditAudioCandidates'),
    search = $('songEditAudioSearch');
  if (!song || !heading || !box || !search) return;
  var assigned = new Set(
      (song.files || []).reduce(function (all, f) {
        all.push(String(f.path || '').toLowerCase(), String(f.name || '').toLowerCase());
        return all;
      }, []),
    ),
    available = editorAudioCandidates.filter(function (f) {
      return (
        !assigned.has(String(f.path || f.name || '').toLowerCase()) &&
        !assigned.has(String(f.name || '').toLowerCase())
      );
    }),
    query = norm(search.value || ''),
    filtered = available.filter(function (f) {
      return !query || norm(f.name || '').includes(query);
    });
  heading.textContent = 'Otros audios encontrados (' + available.length + ')';
  heading.hidden = !available.length;
  search.hidden = !available.length;
  box.hidden = !available.length;
  box.innerHTML = '';
  if (!available.length) return;
  filtered.slice(0, 100).forEach(function (f) {
    var row = document.createElement('div'),
      name = document.createElement('span'),
      button = document.createElement('button');
    row.className = 'editorFileRow';
    name.textContent = f.name;
    button.type = 'button';
    button.textContent = 'Asociar a esta canción';
    button.onclick = function () {
      var path = f.path || f.name;
      (song.files || (song.files = [])).push({
        name: f.name,
        ext: ext(f.name),
        path: path,
        sourceFolder: f.sourceFolder || song.audioSourceFolder || '',
      });
      if (f.sourceFolder) song.audioSourceFolder = f.sourceFolder;
      persist();
      $('songEditAudioFiles').textContent =
        (song.files || [])
          .map(function (x) {
            return x.name;
          })
          .join(' · ') || 'Sin archivos de audio registrados.';
      renderSongEditorAudioCandidates(song);
      updateSongEditorOrigins(song);
      render();
      say('Archivo de audio asociado a la canción.');
    };
    row.append(name, button);
    box.appendChild(row);
  });
  if (filtered.length > 100) {
    var note = document.createElement('p');
    note.textContent =
      'Mostrando 100 de ' + filtered.length + ' resultados. Filtra para encontrar el archivo.';
    box.appendChild(note);
  }
  if (!filtered.length) box.textContent = 'No hay audios que coincidan con ese filtro.';
}
function isVideoPending(song) {
  return videoState(song) === 'Pendiente';
}
function mergeVideoAssignments(existing, incoming) {
  var result = (existing || []).map(function (v) {
    return Object.assign({}, v);
  });
  (incoming || []).forEach(function (v) {
    var duplicate = result.some(function (current) {
      if (current.path && v.path) return String(current.path).toLowerCase() === String(v.path).toLowerCase();
      return String(current.name || '').toLowerCase() === String(v.name || '').toLowerCase();
    });
    if (!duplicate) result.push(Object.assign({}, v));
  });
  return result;
}
function renderSongEditorVideos() {
  var song = songs.find(function (x) {
      return x.key === editorSongKey;
    }),
    box = $('songEditVideos'),
    heading = $('songEditVideosHeading'),
    suggestionBox = $('songEditVideoSuggestions'),
    suggestionHeading = $('songEditVideoSuggestionsHeading'),
    unavailable = $('songEditVideoUnavailable').checked && !editorVideoDraft.length;
  heading.textContent = 'Videoclips asignados (' + editorVideoDraft.length + ')';
  heading.hidden = unavailable;
  box.hidden = unavailable;
  box.innerHTML = '';
  if (!editorVideoDraft.length) box.textContent = 'Sin videoclips asignados.';
  else
    editorVideoDraft.forEach(function (v, i) {
      var row = document.createElement('div'),
        name = document.createElement('span'),
        remove = document.createElement('button');
      row.className = 'editorFileRow';
      name.textContent = v.name || v.path || 'Videoclip';
      remove.type = 'button';
      remove.textContent = 'Quitar';
      remove.onclick = function () {
        editorVideoDraft.splice(i, 1);
        renderSongEditorVideos();
      };
      row.append(name, remove);
      box.appendChild(row);
    });
  $('songEditUnavailableLabel').hidden = editorVideoDraft.length > 0 || unavailable;
  suggestionBox.innerHTML = '';
  var suggestions = song ? suggestedForSong(song) : [];
  suggestionBox.hidden = !suggestions.length || unavailable;
  suggestionHeading.hidden = !suggestions.length || unavailable;
  suggestionHeading.textContent = 'Videos encontrados para validar (' + suggestions.length + ')';
  if (!suggestionBox.hidden)
    suggestions.forEach(function (v) {
      var row = document.createElement('div'),
        name = document.createElement('span'),
        confirmButton = document.createElement('button'),
        rejectButton = document.createElement('button'),
        actions = document.createElement('div');
      row.className = 'editorFileRow';
      name.textContent = v.name || 'Video sugerido';
      actions.className = 'editorSuggestionActions';
      confirmButton.type = 'button';
      confirmButton.textContent = 'Confirmar compatible';
      confirmButton.onclick = function () {
        if (!song) return;
        manual[song.key] = mergeVideoAssignments(manual[song.key], [v]);
        song.videoUnavailable = false;
        editorVideoDraft = mergeVideoAssignments(editorVideoDraft, [v]);
        $('songEditVideoUnavailable').checked = false;
        persist();
        render();
        renderSongEditorVideos();
        updateSongEditorOrigins(song);
        say('Video confirmado. Estado: En biblioteca.');
      };
      rejectButton.type = 'button';
      rejectButton.textContent = 'No coincide';
      rejectButton.onclick = function () {
        if (!song) return;
        song.videoIgnored = song.videoIgnored || [];
        var id = String(v.path || v.name);
        if (song.videoIgnored.indexOf(id) < 0) song.videoIgnored.push(id);
        persist();
        render();
        renderSongEditorVideos();
        say('Sugerencia descartada; la canción continúa pendiente.');
      };
      actions.append(confirmButton, rejectButton);
      row.append(name, actions);
      suggestionBox.appendChild(row);
    });
  $('songEditLocateVideo').hidden = unavailable;
  $('songEditAddVideo').hidden = unavailable;
  $('songEditVideoBackToPending').hidden = !unavailable;
}
function updateSongEditorArtwork() {
  var value = $('songEditArtwork').value.trim(),
    img = $('songEditArtworkPreview'),
    placeholder = $('songEditArtworkPlaceholder');
  if (value) {
    img.hidden = false;
    placeholder.hidden = true;
    img.src = value;
  } else {
    img.removeAttribute('src');
    img.hidden = true;
    placeholder.hidden = false;
  }
}
function openSongEditor(song) {
  if (!song) return;
  editorSongKey = song.key;
  primeDirectoryHandles(song.key);
  clearVideoOriginError();
  editorVideoDraft = (manual[song.key] || []).map(function (v) {
    return Object.assign({}, v);
  });
  $('songEditorHeading').textContent = 'Editar canción';
  $('songEditTitle').value = song.title || '';
  $('songEditArtist').value = song.artist || '';
  $('songEditAlbum').value = song.album && song.album !== '—' ? song.album : '';
  $('songEditYear').value =
    song.year || song.releaseYear || song.albumYear || String(song.releaseDate || '').slice(0, 4) || '';
  $('songEditDuration').value = song.duration || 0;
  $('songEditGenre').value = song.genre && song.genre !== 0 ? song.genre : '';
  $('songEditBpm').value = song.bpm && song.bpm !== 0 ? song.bpm : '';
  $('songEditTone').value = song.tone && song.tone !== 0 ? song.tone : '';
  $('songEditLyrics').checked = hasLyricsInfo(song);
  $('songEditVideoUnavailable').checked = !!song.videoUnavailable && !editorVideoDraft.length;
  $('songEditLyricsSource').value = song.lyricsSource || song.lyricsUrl || song.lyricsPath || '';
  $('songEditLyricsText').value = song.lyricsText || '';
  var sourceLinks = getProviderLinks(song);
  $('songEditGoogleUrl').value = sourceLinks.google || '';
  $('songEditAppleUrl').value = sourceLinks.appleMusic || '';
  $('songEditMusicBrainzUrl').value = sourceLinks.musicBrainz || '';
  $('songEditDiscogsUrl').value = sourceLinks.discogs || '';
  $('songEditSpotifyUrl').value = sourceLinks.spotify || '';
  $('songEditArtwork').value = song.artwork || '';
  updateSongEditorArtwork();
  $('songEditArtworkPreview').onerror = function () {
    this.hidden = true;
    $('songEditArtworkPlaceholder').hidden = false;
  };
  editorAudioCandidates = [];
  var audio = $('songEditAudioFiles');
  audio.innerHTML = '';
  var files = (song.files || [])
    .map(function (f) {
      return f.name;
    })
    .filter(Boolean);
  audio.textContent = files.length ? files.join(' · ') : 'Sin archivos de audio registrados.';
  $('songEditAudioSearch').value = '';
  renderSongEditorAudioCandidates(song);
  updateSongEditorOrigins(song);
  renderSongEditorVideos();
  $('songEditorDialog').showModal();
}
function finishSongEditorSave(song) {
  persist();
  if (window.personalMusicPlayer && window.personalMusicPlayer.refreshLyrics)
    window.personalMusicPlayer.refreshLyrics(song.key);
  render();
  applyWidths();
  $('songEditorDialog').close();
  if (metadataQueueActive) {
    if (isMetadataMissing(song)) {
      openMetadataQueue(song.key);
      say('Cambios guardados. Esta canción sigue pendiente; puedes buscarla o continuar con la siguiente.');
    } else {
      advanceMetadataQueue(song.key, 'Canción completada manualmente.');
    }
  } else say('Datos de la canción guardados.');
}
function hasOfficialProfileLink(song) {
  var links = getProviderLinks(song);
  return ['appleMusic', 'musicBrainz', 'spotify', 'discogs'].some(function (k) {
    return !!cleanWebLink(links[k]);
  });
}
function openMetadataQueue(preferredKey, includeAll) {
  metadataQueueActive = true;
  metadataQueueIncludeAll = !!includeAll;
  var dlg = $('metadataDialog'),
    box = $('metadataResults'),
    pending = metadataQueueIncludeAll
      ? songs.slice()
      : songs.filter(function (x) {
          return isMetadataMissing(x) || !hasOfficialProfileLink(x);
        });
  if (dlg.querySelector('h3'))
    dlg.querySelector('h3').textContent = metadataQueueIncludeAll
      ? 'Vincular perfil oficial'
      : 'Actualizar canciones pendientes';
  metadataQueueOrder = pending.map(function (x) {
    return x.key;
  });
  box.innerHTML = '';
  if (!pending.length) {
    metadataQueueActive = false;
    box.innerHTML = '<p>No hay canciones pendientes de completar.</p>';
    if (!dlg.open) dlg.showModal();
    return;
  }
  var status = document.createElement('p'),
    sel = document.createElement('select'),
    title = document.createElement('input'),
    artist = document.createElement('input'),
    controls = document.createElement('div'),
    previous = document.createElement('button'),
    next = document.createElement('button'),
    edit = document.createElement('button'),
    search = document.createElement('button'),
    empty = document.createElement('option');
  status.className = 'queueStatus';
  sel.className = 'fieldInput';
  empty.value = '';
  empty.textContent = 'Buscar por texto…';
  sel.appendChild(empty);
  pending.forEach(function (song) {
    var op = document.createElement('option');
    op.value = song.key;
    op.textContent = song.title + ' — ' + song.artist;
    sel.appendChild(op);
  });
  title.className = 'fieldInput';
  title.placeholder = 'Título de canción';
  artist.className = 'fieldInput';
  artist.placeholder = 'Artista';
  controls.className = 'queueControls';
  previous.type = 'button';
  previous.textContent = '← Anterior';
  next.type = 'button';
  next.textContent = 'Siguiente →';
  edit.type = 'button';
  edit.textContent = 'Editar datos';
  search.type = 'button';
  search.textContent = 'Buscar en Apple Music';
  function selectedSong() {
    return songs.find(function (x) {
      return x.key === sel.value;
    });
  }
  function setSelection(key) {
    var song =
      pending.find(function (x) {
        return x.key === key;
      }) || pending[0];
    sel.value = song.key;
    metadataQueueCurrentKey = song.key;
    title.value = song.title || '';
    artist.value = song.artist || '';
    var idx = pending.indexOf(song);
    status.textContent =
      (metadataQueueIncludeAll ? 'Canción ' : 'Pendiente ') + (idx + 1) + ' de ' + pending.length;
    previous.disabled = pending.length < 2;
    next.disabled = pending.length < 2;
    edit.disabled = false;
  }
  sel.onchange = function () {
    var song = selectedSong();
    if (song) {
      setSelection(song.key);
    } else {
      metadataQueueCurrentKey = '';
      title.value = '';
      artist.value = '';
      status.textContent = 'Búsqueda manual fuera de la cola';
      edit.disabled = true;
      previous.disabled = true;
      next.disabled = true;
    }
  };
  previous.onclick = function () {
    var idx = pending.findIndex(function (x) {
      return x.key === sel.value;
    });
    setSelection(pending[(idx - 1 + pending.length) % pending.length].key);
  };
  next.onclick = function () {
    var idx = pending.findIndex(function (x) {
      return x.key === sel.value;
    });
    setSelection(pending[(idx + 1) % pending.length].key);
  };
  edit.onclick = function () {
    var song = selectedSong();
    if (song) {
      metadataQueueCurrentKey = song.key;
      dlg.close();
      openSongEditor(song);
    }
  };
  search.onclick = function () {
    var song = selectedSong();
    if (!song) {
      var t = title.value.trim(),
        a = artist.value.trim();
      if (!t && !a) {
        say('Escribe un título o artista, o selecciona una canción pendiente.');
        return;
      }
      var key = norm(t + ' ' + a);
      song = songs.find(function (x) {
        return x.key === key;
      });
      if (!song) {
        song = {
          key: key,
          title: t || 'Canción por identificar',
          artist: a || 'Artista por identificar',
          album: '—',
          duration: 0,
          genre: 0,
          bpm: 0,
          tone: 0,
          lyrics: false,
          files: [],
        };
        songs.push(song);
        persist();
      }
      metadataQueueOrder.push(song.key);
      metadataQueueCurrentKey = song.key;
    }
    dlg.close();
    searchMetadata(song);
  };
  var current =
    pending.find(function (x) {
      return x.key === preferredKey;
    }) || pending[0];
  setSelection(current.key);
  box.append(status, sel, title, artist, controls);
  controls.append(previous, next, edit, search);
  if (!dlg.open) dlg.showModal();
}
function advanceMetadataQueue(completedKey, message) {
  var oldOrder = metadataQueueOrder.slice(),
    idx = oldOrder.indexOf(completedKey),
    pending = metadataQueueIncludeAll
      ? songs.filter(function (x) {
          return oldOrder.indexOf(x.key) >= 0;
        })
      : songs.filter(function (x) {
          return isMetadataMissing(x) || !hasOfficialProfileLink(x);
        });
  if (!pending.length) {
    metadataQueueActive = false;
    $('metadataResults').innerHTML = '<p>¡Listo! Ya no quedan canciones pendientes.</p>';
    var dlg = $('metadataDialog');
    if (!dlg.open) dlg.showModal();
    say(message + ' No quedan canciones pendientes.');
    return;
  }
  var nextKey = oldOrder.slice(idx + 1).find(function (key) {
    return pending.some(function (song) {
      return song.key === key;
    });
  });
  if (!nextKey && !metadataQueueIncludeAll) nextKey = pending[0].key;
  if (!nextKey) {
    metadataQueueActive = false;
    $('metadataResults').innerHTML = '<p>Has llegado al final de la lista de canciones.</p>';
    var dlg = $('metadataDialog');
    if (!dlg.open) dlg.showModal();
    say(message + ' Fin de la lista.');
    return;
  }
  say(message + ' Pendientes restantes: ' + pending.length + '.');
  openMetadataQueue(nextKey, metadataQueueIncludeAll);
}
function finishMetadataSelection(song, message) {
  persist();
  render();
  applyWidths();
  if (metadataQueueActive) advanceMetadataQueue(song.key, message);
  else {
    $('metadataDialog').close();
    say(message);
  }
}
async function rememberVideoFileHandle(songKey, clip, handle) {
  var handleKey =
    clip.handleKey ||
    'clip-' +
      (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2));
  await storeDirectoryHandle('videoFile', handleKey, handle);
  clip.handleKey = handleKey;
  persist();
  return true;
}
var videoMigrationPromise = null;
async function collectVideoHandles(dir, prefix, out) {
  for await (var entry of dir.values()) {
    var rel = (prefix ? prefix + '/' : '') + entry.name;
    if (entry.kind === 'directory') await collectVideoHandles(entry, rel, out);
    else if (videoExt.has(ext(entry.name))) out.push({ name: entry.name, path: rel, handle: entry });
  }
  return out;
}
function videoPathNorm(value, rootName) {
  var x = String(value || '')
      .replace(/\\/g, '/')
      .replace(/^[A-Za-z]:\//, '')
      .replace(/^\/+/, ''),
    root = String(rootName || '')
      .replace(/\\/g, '/')
      .replace(/^[A-Za-z]:\//, '')
      .replace(/^\/+|\/+$/g, '');
  if (root && x.toLowerCase().indexOf(root.toLowerCase() + '/') === 0) x = x.slice(root.length + 1);
  return x.toLowerCase();
}
async function migrateVideoAssociations(force) {
  if (videoMigrationPromise) return videoMigrationPromise;
  videoMigrationPromise = (async function () {
    var changed = 0,
      skipped = 0,
      manualEntries = [];
    Object.keys(manual || {}).forEach(function (key) {
      (manual[key] || []).forEach(function (clip) {
        if (clip && !clip.handleKey) manualEntries.push({ key: key, clip: clip });
      });
    });
    if (!manualEntries.length) return { updated: 0, skipped: 0 };
    var globalHandle = await loadDirectoryHandle('video', 'global'),
      indexCache = new Map();
    async function indexFor(handle, cacheKey) {
      if (!handle) return null;
      if (indexCache.has(cacheKey)) return indexCache.get(cacheKey);
      var permission = await handle.queryPermission({ mode: 'read' }).catch(function () {
        return 'prompt';
      });
      if (permission !== 'granted' && force)
        permission = await handle.requestPermission({ mode: 'read' }).catch(function () {
          return 'prompt';
        });
      if (permission !== 'granted') return null;
      var files = await collectVideoHandles(handle, '', []);
      var index = { handle: handle, files: files };
      indexCache.set(cacheKey, index);
      return index;
    }
    for (var i = 0; i < manualEntries.length; i++) {
      var item = manualEntries[i],
        dir = (await loadDirectoryHandle('video', item.key)) || globalHandle;
      if (!dir) {
        skipped++;
        continue;
      }
      var idx = await indexFor(dir, dir === globalHandle ? 'global' : item.key);
      if (!idx) {
        skipped++;
        continue;
      }
      var clip = item.clip,
        basename = String(clip.name || clip.path || '')
          .replace(/\\/g, '/')
          .split('/')
          .pop(),
        want = videoPathNorm(clip.path || clip.name, idx.handle.name),
        root = videoPathNorm(clip.sourceFolder, idx.handle.name),
        matches = idx.files.filter(function (f) {
          var fp = videoPathNorm(f.path, idx.handle.name),
            samePath = want && (fp === want || fp.endsWith('/' + want)),
            sameName = basename && f.name.toLowerCase() === basename.toLowerCase();
          if (samePath) return true;
          if (!sameName) return false;
          if (root && fp.indexOf(root + '/') === 0) return true;
          return false;
        });
      if (matches.length !== 1) {
        var byName = idx.files.filter(function (f) {
          return basename && f.name.toLowerCase() === basename.toLowerCase();
        });
        if (!matches.length && byName.length === 1) matches = byName;
      }
      if (matches.length !== 1) {
        skipped++;
        continue;
      }
      var handleKey = 'clip-' + (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + i);
      await storeDirectoryHandle('videoFile', handleKey, matches[0].handle);
      clip.handleKey = handleKey;
      changed++;
    }
    if (changed) {
      persist();
      say(
        'Referencias de videoclip actualizadas automáticamente: ' +
          changed +
          (skipped ? ' · pendientes de revisar: ' + skipped : ''),
      );
    }
    return { updated: changed, skipped: skipped };
  })()
    .catch(function (error) {
      console.warn('No se pudieron migrar algunas asociaciones de video:', error);
      return { updated: 0, skipped: 0, error: error.message };
    })
    .finally(function () {
      videoMigrationPromise = null;
    });
  return videoMigrationPromise;
}
async function getAssignedVideoFile(songKey, clip) {
  if (clip && clip.handleKey) {
    var cached = videoFileCache.get(clip.handleKey);
    if (cached) return cached;
    var fh = await loadDirectoryHandle('videoFile', clip.handleKey);
    if (fh) {
      var permission = await fh.queryPermission({ mode: 'read' });
      if (permission !== 'granted') permission = await fh.requestPermission({ mode: 'read' });
      if (permission !== 'granted')
        throw Error(
          'El navegador no tiene permiso para leer este videoclip. Vuelve a asociarlo desde la canción.',
        );
      return fh.getFile();
    }
  }
  var handle =
    (await loadDirectoryHandle('video', songKey)) || (await loadDirectoryHandle('video', 'global'));
  if (!handle)
    throw Error(
      'No se encuentra la carpeta de origen ni el archivo seleccionado. Abre Editar canción y vuelve a asociar el videoclip.',
    );
  var permission = await handle.queryPermission({ mode: 'read' });
  if (permission !== 'granted') permission = await handle.requestPermission({ mode: 'read' });
  if (permission !== 'granted') throw Error('El navegador no tiene permiso para leer la carpeta de videos.');
  var rel = String(clip.path || clip.name || '').replace(/\\/g, '/'),
    source = String(clip.sourceFolder || '')
      .replace(/\\/g, '/')
      .replace(/^[A-Za-z]:\//, '');
  if (source && rel.toLowerCase().indexOf(source.toLowerCase() + '/') >= 0)
    rel = rel.slice(rel.toLowerCase().indexOf(source.toLowerCase() + '/') + source.length + 1);
  else rel = rel.replace(/^[A-Za-z]:\//, '');
  var parts = rel.split('/').filter(Boolean);
  var rootIndex = parts.findIndex(function (x) {
    return x.toLowerCase() === String(handle.name || '').toLowerCase();
  });
  if (rootIndex >= 0) parts = parts.slice(rootIndex + 1);
  if (!parts.length) parts = [clip.name];
  var dir = handle;
  for (var i = 0; i < parts.length - 1; i++) dir = await dir.getDirectoryHandle(parts[i]);
  var fileHandle = await dir.getFileHandle(parts[parts.length - 1]);
  return fileHandle.getFile();
}
function finishManualSongEditor(song) {
  finishSongEditorSave(song);
}
var appleLookupCache = new Map(),
  appleMetadataBatchRunning = false,
  appleMetadataAttempts = new Set();
function appleMusicLinkInfo(raw) {
  try {
    var u = new URL(String(raw || '').trim());
    if (!/(^|\.)music\.apple\.com$/i.test(u.hostname)) return null;
    var parts = u.pathname.split('/').filter(Boolean),
      country = /^[a-z]{2}$/i.test(parts[0] || '') ? parts[0].toUpperCase() : 'CO',
      track = u.searchParams.get('i');
    if (track && /^\d+$/.test(track)) return { id: track, type: 'song', country: country };
    var kindIndex = parts.findIndex(function (x) {
      return x === 'song' || x === 'album';
    });
    if (kindIndex < 0) return null;
    for (var i = parts.length - 1; i > kindIndex; i--)
      if (/^\d+$/.test(parts[i])) return { id: parts[i], type: parts[kindIndex], country: country };
    return null;
  } catch (e) {
    return null;
  }
}
function lookupAppleMusicLink(raw) {
  var info = appleMusicLinkInfo(raw);
  if (!info)
    return Promise.reject(new Error('El enlace no contiene un ID de canción o álbum de Apple Music.'));
  var key = info.country + '|' + info.type + '|' + info.id;
  if (appleLookupCache.has(key)) return appleLookupCache.get(key);
  var request = new Promise(function (resolve, reject) {
    var callback = 'appleLinkedLookup_' + Date.now() + '_' + Math.random().toString(36).slice(2),
      script = document.createElement('script'),
      timer;
    function cleanup() {
      if (timer) clearTimeout(timer);
      delete window[callback];
      script.remove();
    }
    window[callback] = function (data) {
      cleanup();
      resolve({ info: info, data: data || {} });
    };
    script.onerror = function () {
      cleanup();
      reject(new Error('Apple Music no respondió a la consulta por ID.'));
    };
    timer = setTimeout(function () {
      cleanup();
      reject(new Error('La consulta a Apple Music tardó demasiado.'));
    }, 15000);
    script.src =
      'https://itunes.apple.com/lookup?id=' +
      encodeURIComponent(info.id) +
      '&entity=song&limit=200&country=' +
      encodeURIComponent(info.country.toLowerCase()) +
      '&callback=' +
      callback;
    document.head.appendChild(script);
  });
  var cached = request.catch(function (err) {
    appleLookupCache.delete(key);
    throw err;
  });
  appleLookupCache.set(key, cached);
  return cached;
}
function appleCandidatesForSong(song, result) {
  var tracks = (result.data.results || []).filter(function (x) {
    return x.kind === 'song' || x.wrapperType === 'track';
  });
  if (result.info.type === 'song') {
    var exact = tracks.filter(function (x) {
      return String(x.trackId || '') === String(result.info.id);
    });
    return exact.length ? exact : tracks.length === 1 ? tracks : [];
  }
  var byTitle = tracks.filter(function (x) {
    return norm(x.trackName || '') === norm(song.title || '');
  });
  if (byTitle.length <= 1) return byTitle;
  var byArtist = byTitle.filter(function (x) {
    return norm(x.artistName || '') === norm(song.artist || '');
  });
  return byArtist.length ? byArtist : byTitle;
}
function applyAppleTrackMetadata(song, r, link) {
  song.title = r.trackName || song.title;
  song.artist = r.artistName || song.artist;
  song.album = r.collectionName || song.album;
  song.collectionId = r.collectionId || song.collectionId;
  song.releaseDate = r.releaseDate || song.releaseDate || '';
  song.year = Number(String(r.releaseDate || '').slice(0, 4)) || song.year || 0;
  song.duration = r.trackTimeMillis
    ? Math.floor(r.trackTimeMillis / 60000) +
      ':' +
      String(Math.floor(r.trackTimeMillis / 1000) % 60).padStart(2, '0')
    : song.duration || 0;
  song.genre = r.primaryGenreName || song.genre || 0;
  song.artwork = r.artworkUrl100 || r.artworkUrl60 || song.artwork || '';
  song.metadataUrl = r.trackViewUrl || link || song.metadataUrl || '';
  song.providerLinks = Object.assign({}, song.providerLinks || {}, {
    appleMusic: r.trackViewUrl || link || '',
  });
  song.appleTrackId = String(r.trackId || '');
  song.releaseId = '';
  song.source = 'Apple iTunes';
  song.metadataConfirmed = true;
}
function syncAppleMetadataIntoEditor(song) {
  if (editorSongKey !== song.key || !$('songEditorDialog').open) return;
  $('songEditTitle').value = song.title || '';
  $('songEditArtist').value = song.artist || '';
  $('songEditAlbum').value = song.album || '';
  $('songEditYear').value = song.year || '';
  $('songEditDuration').value = song.duration || 0;
  $('songEditGenre').value = song.genre || '';
  $('songEditAppleUrl').value = (song.providerLinks && song.providerLinks.appleMusic) || '';
  $('songEditArtwork').value = song.artwork || '';
  updateSongEditorArtwork();
}
function importAppleMetadataFromLink(song, raw, updateEditor) {
  if (!song) return;
  var info = appleMusicLinkInfo(raw);
  if (!info) {
    say('El enlace de Apple Music no incluye un ID reconocible de canción o álbum.');
    return;
  }
  say('Consultando el enlace de Apple Music…');
  lookupAppleMusicLink(raw)
    .then(function (result) {
      var candidates = appleCandidatesForSong(song, result);
      if (candidates.length !== 1) {
        say(
          candidates.length
            ? 'El enlace devuelve varias versiones. Usa la búsqueda de Apple Music para elegir una.'
            : 'El enlace no devolvió una coincidencia para esta canción.',
        );
        return;
      }
      applyAppleTrackMetadata(song, candidates[0], raw);
      persist();
      render();
      if (typeof applyWidths === 'function') applyWidths();
      if (window.personalMusicPlayer && window.personalMusicPlayer.refreshLyrics)
        window.personalMusicPlayer.refreshLyrics(song.key);
      if (updateEditor) syncAppleMetadataIntoEditor(song);
      say('Datos de Apple Music guardados para «' + song.title + '».');
    })
    .catch(function (err) {
      say('No se pudo importar desde Apple Music: ' + err.message);
    });
}
function refreshAppleLinkedMetadata() {
  if (appleMetadataBatchRunning) return;
  var pending = songs.filter(function (song) {
    var link = getProviderLinks(song).appleMusic,
      missingAlbum = !String(song.album || '').trim() || String(song.album).trim() === '—';
    return (
      !!appleMusicLinkInfo(link) &&
      (!song.metadataConfirmed ||
        missingAlbum ||
        !hasRecognizedDuration(song) ||
        !song.artwork ||
        !Number(song.year || song.releaseYear || song.albumYear))
    );
  });
  if (!pending.length) return;
  appleMetadataBatchRunning = true;
  (async function () {
    var changed = [],
      failures = 0;
    for (var i = 0; i < pending.length; i++) {
      var song = pending[i],
        link = getProviderLinks(song).appleMusic,
        info = appleMusicLinkInfo(link),
        attempt = String(song.key) + '|' + info.country + '|' + info.type + '|' + info.id;
      if (appleMetadataAttempts.has(attempt)) continue;
      appleMetadataAttempts.add(attempt);
      try {
        var result = await lookupAppleMusicLink(link),
          matches = appleCandidatesForSong(song, result);
        if (matches.length === 1) {
          applyAppleTrackMetadata(song, matches[0], link);
          changed.push(song);
        } else failures++;
      } catch (e) {
        failures++;
      }
      if (i < pending.length - 1)
        await new Promise(function (resolve) {
          setTimeout(resolve, 180);
        });
    }
    appleMetadataBatchRunning = false;
    if (changed.length) {
      persist();
      render();
      if (typeof applyWidths === 'function') applyWidths();
      changed.forEach(function (song) {
        if (window.personalMusicPlayer && window.personalMusicPlayer.refreshLyrics)
          window.personalMusicPlayer.refreshLyrics(song.key);
      });
      say('Apple Music completó automáticamente los datos de ' + changed.length + ' canción(es).');
    } else if (failures)
      say(
        'No se pudieron importar automáticamente datos de ' +
          failures +
          ' enlace(s) Apple Music. Puedes reintentar desde «Importar datos del enlace».',
      );
  })().catch(function () {
    appleMetadataBatchRunning = false;
  });
}
window.refreshAppleLinkedMetadata = refreshAppleLinkedMetadata;
var autoProfileLinkPromise = null;
function autoProfileTitle(value) {
  return norm(String(value || '').replace(/\s*[\(\[]?(?:feat\.?|ft\.?|featuring)\s+.*$/i, ''));
}
function autoProfileArtistParts(value) {
  var raw = String(value || '').trim(),
    parts = raw
      .split(/\s*(?:,|;|&|\||\/)\s*|\s+(?:x|y|feat\.?|ft\.?|featuring|con)\s+/i)
      .map(norm)
      .filter(Boolean);
  return parts.length ? parts : [norm(raw)].filter(Boolean);
}
function autoProfileDuration(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  var parts = String(value || '')
    .trim()
    .split(':')
    .map(Number);
  if (
    !parts.length ||
    parts.some(function (x) {
      return !Number.isFinite(x);
    })
  )
    return 0;
  return parts.reduce(function (total, x) {
    return total * 60 + x;
  }, 0);
}
function autoProfileCandidateScore(song, result) {
  var localTitle = autoProfileTitle(song.title),
    remoteTitle = autoProfileTitle(result.trackName);
  if (!localTitle || localTitle !== remoteTitle) return -1;
  var localArtist = norm(song.artist),
    remoteArtist = norm(result.artistName),
    artistScore = 0;
  if (localArtist && localArtist === remoteArtist) artistScore = 30;
  else {
    var localParts = autoProfileArtistParts(song.artist),
      remoteParts = autoProfileArtistParts(result.artistName),
      shared = localParts.some(function (part) {
        return remoteParts.indexOf(part) >= 0;
      });
    if (shared) artistScore = 24;
  }
  if (!artistScore) return -1;
  var score = 70 + artistScore,
    album = String(song.album || '').trim();
  if (album && album !== '—' && norm(album) === norm(result.collectionName)) score += 12;
  var localDuration = autoProfileDuration(song.duration),
    remoteDuration = Number(result.trackTimeMillis || 0) / 1000;
  if (localDuration && remoteDuration) {
    var difference = Math.abs(localDuration - remoteDuration);
    if (difference > 20) return -1;
    if (difference <= 3) score += 12;
    else if (difference <= 8) score += 8;
    else score += 3;
  }
  var year =
      Number(song.year || song.releaseYear || song.albumYear) ||
      Number(String(song.releaseDate || '').slice(0, 4)),
    remoteYear = Number(String(result.releaseDate || '').slice(0, 4));
  if (year && remoteYear && year === remoteYear) score += 4;
  return score;
}
function searchAppleMusicAutomatically(song) {
  return new Promise(function (resolve, reject) {
    var callback = 'autoAppleSearch_' + Date.now() + '_' + Math.random().toString(36).slice(2),
      script = document.createElement('script'),
      timer;
    function cleanup() {
      if (timer) clearTimeout(timer);
      delete window[callback];
      script.remove();
    }
    window[callback] = function (data) {
      cleanup();
      resolve(
        ((data && data.results) || []).filter(function (item) {
          return item.kind === 'song' || item.wrapperType === 'track';
        }),
      );
    };
    script.onerror = function () {
      cleanup();
      reject(new Error('Apple Music no respondió.'));
    };
    timer = setTimeout(function () {
      cleanup();
      reject(new Error('La búsqueda en Apple Music tardó demasiado.'));
    }, 15000);
    script.src =
      'https://itunes.apple.com/search?media=music&entity=song&limit=12&country=CO&term=' +
      encodeURIComponent(String(song.title || '') + ' ' + String(song.artist || '')) +
      '&callback=' +
      callback;
    document.head.appendChild(script);
  });
}
function chooseAutomaticAppleMatch(song, results) {
  var seen = new Set(),
    ranked = (results || [])
      .filter(function (result) {
        var id = String(result.trackId || '');
        if (id && seen.has(id)) return false;
        if (id) seen.add(id);
        return true;
      })
      .map(function (result) {
        return { result: result, score: autoProfileCandidateScore(song, result) };
      })
      .filter(function (item) {
        return item.score >= 94;
      })
      .sort(function (a, b) {
        return b.score - a.score;
      });
  if (!ranked.length) return null;
  if (ranked.length > 1 && ranked[0].score - ranked[1].score < 5) return null;
  return ranked[0].result;
}
function applyAutomaticAppleProfile(song, result) {
  var link = result.trackViewUrl || '';
  song.providerLinks = Object.assign({}, song.providerLinks || {}, { appleMusic: link });
  song.appleTrackId = String(result.trackId || '');
  song.collectionId = result.collectionId || song.collectionId;
  song.metadataUrl = link || song.metadataUrl || '';
  song.releaseDate = song.releaseDate || result.releaseDate || '';
  if (!Number(song.year || song.releaseYear || song.albumYear))
    song.year = Number(String(result.releaseDate || '').slice(0, 4)) || 0;
  if (!String(song.album || '').trim() || String(song.album).trim() === '—')
    song.album = result.collectionName || song.album;
  if (!hasRecognizedDuration(song) && result.trackTimeMillis)
    song.duration =
      Math.floor(result.trackTimeMillis / 60000) +
      ':' +
      String(Math.floor(result.trackTimeMillis / 1000) % 60).padStart(2, '0');
  if (!song.genre || song.genre === '0' || song.genre === '—')
    song.genre = result.primaryGenreName || song.genre || 0;
  if (!song.artwork) song.artwork = result.artworkUrl100 || result.artworkUrl60 || '';
  song.source = song.source || 'Apple iTunes';
  song.metadataConfirmed = true;
  song.autoProfileSource = 'Apple Music';
  song.autoProfileLinkedAt = Date.now();
}
function autoLinkOfficialProfiles(options) {
  options = options || {};
  if (autoProfileLinkPromise) return autoProfileLinkPromise;
  var pending = songs.filter(function (song) {
      var artist = String(song.artist || '').trim(),
        title = String(song.title || '').trim();
      return (
        title &&
        artist &&
        !/^(artista por identificar|artista desconocido|desconocido|unknown|—|-)$/i.test(artist) &&
        !hasOfficialProfileLink(song)
      );
    }),
    summary = { total: pending.length, checked: 0, linked: 0, skipped: 0, failed: 0 };
  autoProfileLinkPromise = (async function () {
    for (var i = 0; i < pending.length; i++) {
      var song = pending[i];
      try {
        var results = await searchAppleMusicAutomatically(song),
          match = chooseAutomaticAppleMatch(song, results);
        summary.checked++;
        if (match) {
          applyAutomaticAppleProfile(song, match);
          summary.linked++;
          if (summary.linked % 10 === 0) persist();
        } else summary.skipped++;
      } catch (error) {
        summary.checked++;
        summary.failed++;
        summary.skipped++;
      }
      if (typeof options.onProgress === 'function')
        options.onProgress({
          done: i + 1,
          total: pending.length,
          linked: summary.linked,
          skipped: summary.skipped,
          failed: summary.failed,
        });
      if (i < pending.length - 1)
        await new Promise(function (resolve) {
          setTimeout(resolve, 220);
        });
    }
    if (summary.linked) {
      persist();
      render();
      if (typeof applyWidths === 'function') applyWidths();
      songs
        .filter(function (song) {
          return song.autoProfileLinkedAt;
        })
        .forEach(function (song) {
          if (window.personalMusicPlayer && window.personalMusicPlayer.refreshLyrics)
            window.personalMusicPlayer.refreshLyrics(song.key);
        });
    }
    return summary;
  })().finally(function () {
    autoProfileLinkPromise = null;
  });
  return autoProfileLinkPromise;
}
window.autoLinkOfficialProfiles = autoLinkOfficialProfiles;

function showAppleMetadataCandidates(song, results, link) {
  var heading = metadataDialog.querySelector('h3');
  if (heading) heading.textContent = 'Resultados encontrados';
  var box = $('metadataResults');
  box.innerHTML = '';
  if (!results.length) {
    box.innerHTML = '<p>Apple no encontró resultados para esta canción.</p>';
    addMusicBrainzFallback(song, true);
    if (!metadataDialog.open) metadataDialog.showModal();
    return;
  }
  results.slice(0, 8).forEach(function (r) {
    var item = document.createElement('div');
    item.className = 'metadataChoice';
    var img = document.createElement('img');
    img.src = r.artworkUrl100 || '';
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent =
      (r.trackName || song.title) +
      ' — ' +
      (r.artistName || song.artist) +
      ' · ' +
      (r.collectionName || 'Álbum desconocido');
    btn.onclick = function () {
      applyAppleTrackMetadata(song, r, link || r.trackViewUrl || '');
      finishMetadataSelection(
        song,
        'Metadatos aplicados desde Apple Music. Revisa que sea la versión correcta.',
      );
    };
    item.append(img, btn);
    box.append(item);
  });
  addMusicBrainzFallback(song, false);
  if (!metadataDialog.open) metadataDialog.showModal();
  say('Elige el resultado de Apple Music que corresponde a esta canción.');
}
function searchAppleMusicByText(song) {
  say('Buscando en el catálogo musical de Apple…');
  var callback = 'musicLookup_' + Date.now();
  if (!metadataDialog.open) metadataDialog.showModal();
  var script = document.createElement('script');
  window[callback] = function (data) {
    delete window[callback];
    script.remove();
    showAppleMetadataCandidates(
      song,
      (data.results || []).filter(function (x) {
        return x.kind === 'song';
      }),
      getProviderLinks(song).appleMusic || '',
    );
  };
  script.onerror = function () {
    delete window[callback];
    script.remove();
    var box = $('metadataResults');
    box.innerHTML = '<p>Apple no respondió.</p>';
    addMusicBrainzFallback(song, true);
    if (!metadataDialog.open) metadataDialog.showModal();
  };
  script.src =
    'https://itunes.apple.com/search?media=music&entity=song&limit=8&country=CO&term=' +
    encodeURIComponent(song.title + ' ' + song.artist) +
    '&callback=' +
    callback;
  document.head.appendChild(script);
}
function searchMetadata(song) {
  var link = getProviderLinks(song).appleMusic || '',
    info = appleMusicLinkInfo(link);
  if (info) {
    var heading = metadataDialog.querySelector('h3');
    if (heading) heading.textContent = 'Resultados encontrados';
    $('metadataResults').innerHTML = '<p>Consultando el enlace de Apple Music guardado…</p>';
    if (!metadataDialog.open) metadataDialog.showModal();
    lookupAppleMusicLink(link)
      .then(function (result) {
        var matches = appleCandidatesForSong(song, result);
        if (matches.length) showAppleMetadataCandidates(song, matches, link);
        else searchAppleMusicByText(song);
      })
      .catch(function () {
        searchAppleMusicByText(song);
      });
    return;
  }
  searchAppleMusicByText(song);
}
$('searchMetadataBtn').onclick = function () {
  if (!songs.length) {
    say('Primero carga una carpeta de música.');
    return;
  }
  var old = $('songChooser');
  if (old) old.remove();
  var dlg = $('metadataDialog');
  $('metadataResults').innerHTML = '';
  var sel = document.createElement('select');
  sel.id = 'songChooser';
  sel.className = 'fieldInput';
  songs.forEach(function (song, i) {
    var o = document.createElement('option');
    o.value = i;
    o.textContent = song.title + ' — ' + song.artist;
    sel.append(o);
  });
  $('metadataResults').append(sel);
  var go = document.createElement('button');
  go.textContent = 'Buscar canción';
  go.onclick = function () {
    dlg.close();
    searchMetadata(songs[Number(sel.value)]);
  };
  $('metadataResults').append(go);
  dlg.showModal();
};
document.getElementById('searchMetadataBtn').onclick = function () {
  if (!songs.some(isMetadataMissing)) {
    say('No hay canciones pendientes según la duración.');
    return;
  }
  var dlg = document.getElementById('metadataDialog'),
    box = document.getElementById('metadataResults');
  box.innerHTML = '';
  var sel = document.createElement('select');
  sel.className = 'fieldInput';
  songs.forEach(function (song, i) {
    var op = document.createElement('option');
    op.value = i;
    op.textContent = song.title + ' — ' + song.artist;
    sel.appendChild(op);
  });
  var go = document.createElement('button');
  go.type = 'button';
  go.textContent = 'Buscar esta canción';
  go.onclick = function () {
    var song = songs[Number(sel.value)];
    dlg.close();
    if (song) searchMetadata(song);
  };
  box.appendChild(sel);
  box.appendChild(go);
  dlg.showModal();
};
document.getElementById('searchMetadataBtn').onclick = function () {
  if (!songs.length) {
    say('Primero carga una carpeta de música.');
    return;
  }
  openMetadataQueue();
};
linkProfilesBtn.onclick = function () {
  if (!songs.length) {
    say('Primero carga una carpeta de música.');
    return;
  }
  openMetadataQueue(null, true);
};
document.getElementById('closeMetadata').onclick = function () {
  metadataQueueActive = false;
  $('metadataDialog').close();
};
$('metadataDialog').addEventListener('cancel', function () {
  metadataQueueActive = false;
});
document.getElementById('closeInfo').onclick = function () {
  $('infoDialog').close();
};
$('songEditArtwork').oninput = updateSongEditorArtwork;
function repairAllVideoAssociations() {
  if (!window.showDirectoryPicker) {
    say(
      'La reparación automática requiere un navegador con acceso persistente a carpetas, como Edge o Chrome. Usa Carpeta de videos para volver a seleccionarla.',
    );
    return;
  }
  var picker;
  try {
    picker = window.showDirectoryPicker({ mode: 'read', id: 'libraryVideoFolderRepair' });
  } catch (error) {
    say('No se pudo abrir la carpeta: ' + (error.message || error));
    return;
  }
  picker
    .then(async function (handle) {
      try {
        await storeDirectoryHandle('video', 'global', handle);
        say('Buscando las asociaciones dentro de la carpeta seleccionada…');
        var result = await migrateVideoAssociations(true);
        if (result.error) say('No se completó la reparación: ' + result.error);
        else
          say(
            'Reparación terminada: ' +
              result.updated +
              ' referencias actualizadas' +
              (result.skipped ? ' · ' + result.skipped + ' sin coincidencia segura' : '') +
              '. Las asociaciones de canciones se conservaron.',
          );
      } catch (error) {
        say('No se pudo completar la reparación: ' + (error.message || error));
      }
    })
    .catch(function (error) {
      if (error && error.name !== 'AbortError')
        say('No se pudo acceder a la carpeta: ' + (error.message || error));
    });
}
function selectLibraryDirectory(kind) {
  if (!window.showDirectoryPicker) {
    $(kind === 'audio' ? 'audioInput' : 'videoInput').click();
    return;
  }
  var saved = directoryHandleCache[directoryHandleKey(kind, 'global')],
    options = { mode: 'read', id: kind === 'audio' ? 'libraryAudioFolder' : 'libraryVideoFolder' };
  if (saved) options.startIn = saved;
  var promise;
  try {
    promise = window.showDirectoryPicker(options);
  } catch (error) {
    reportSongDirectoryError(kind, error, null, saved ? 'global' : '');
    return;
  }
  promise
    .then(async function (handle) {
      try {
        await storeDirectoryHandle(kind, 'global', handle);
        var files = await collectDirectoryMedia(handle, kind, '');
        files.forEach(function (f) {
          f.sourceId = directoryHandleKey(kind, 'global');
        });
        if (kind === 'audio') loadAudio(files);
        else loadVideos(files);
      } catch (error) {
        reportSongDirectoryError(kind, error, null, 'global');
      }
    })
    .catch(function (error) {
      reportSongDirectoryError(kind, error, null, saved ? 'global' : '');
    });
}
function applySongDirectorySelection(kind, song, files, root) {
  if (root) verifiedFolderRoots[kind].add(root);
  if (kind === 'audio') {
    if (root) song.audioSourceFolder = root;
    editorAudioCandidates = files
      .filter(function (f) {
        return audioExt.has(ext(f.name));
      })
      .map(function (f) {
        return Object.assign({}, f, { sourceFolder: f.sourceFolder || root });
      });
    var matches = editorAudioCandidates.filter(function (f) {
        return editorFileMatchesSong(f, song);
      }),
      seen = new Set(
        (song.files || []).map(function (f) {
          return f.path || f.name;
        }),
      );
    matches.forEach(function (f) {
      var path = f.path || f.name;
      if (!seen.has(path)) {
        (song.files || (song.files = [])).push({
          name: f.name,
          ext: ext(f.name),
          path: path,
          sourceFolder: f.sourceFolder || root,
        });
        seen.add(path);
      }
    });
    $('songEditAudioFiles').textContent =
      (song.files || [])
        .map(function (f) {
          return f.name;
        })
        .join(' · ') || 'Sin archivos de audio registrados.';
    $('songEditAudioSearch').value = '';
    renderSongEditorAudioCandidates(song);
    updateSongEditorOrigins(song);
    persist();
    render();
    say(
      matches.length
        ? 'Se asociaron ' +
            matches.length +
            ' archivo(s) compatibles. Puedes asociar manualmente los demás encontrados abajo.'
        : editorAudioCandidates.length
          ? 'Se encontraron ' +
            editorAudioCandidates.length +
            ' audios. Ninguno coincidió por nombre; filtra la lista y asocia el archivo correcto.'
          : 'No se encontraron archivos MP3, FLAC u otros formatos reconocidos en la carpeta.',
    );
  } else {
    if (root) song.videoSourceFolder = root;
    var sourceId = directoryHandleKey('video', song.key),
      choices = files.filter(function (f) {
        return videoExt.has(ext(f.name));
      });
    song.videoCandidateSourceId = sourceId;
    videos = videos.filter(function (v) {
      return v.sourceId !== sourceId;
    });
    choices.forEach(function (f) {
      var path = f.path || f.name;
      videos.push({
        name: f.name,
        key: norm(f.name),
        path: path,
        sourceFolder: f.sourceFolder || root,
        sourceId: sourceId,
      });
    });
    if (choices.length) clearVideoOriginError();
    else showVideoOriginError('No se encontraron archivos de video reconocidos en la carpeta seleccionada.');
    persist();
    render();
    renderSongEditorVideos();
    say(
      choices.length
        ? 'Se encontraron ' +
            choices.length +
            ' videos en «' +
            (root || 'carpeta seleccionada') +
            '». Revisa los candidatos y confirma cuáles corresponden.'
        : 'La carpeta seleccionada no contiene archivos de video reconocidos.',
    );
  }
  updateSongEditorOrigins(song);
}
function reportDirectoryError(kind, error) {
  if (!error || error.name === 'AbortError') return;
  var message =
    error.name === 'NotFoundError'
      ? 'No se pudo identificar el disco de origen. Conecta la unidad y vuelve a buscar.'
      : 'No se pudo buscar en la carpeta seleccionada. ' + (error.message || '');
  if (kind === 'video') showVideoOriginError(message);
  say(
    kind === 'video' ? message : 'No se pudo leer la carpeta de audio. Puedes seguir usando la biblioteca.',
  );
}
function selectSongEditorFolder(kind) {
  var song = songs.find(function (x) {
    return x.key === editorSongKey;
  });
  if (!song) return;
  if (kind === 'video') clearVideoOriginError();
  if (window.showDirectoryPicker) {
    var personal = directoryHandleCache[directoryHandleKey(kind, song.key)],
      saved = personal || directoryHandleCache[directoryHandleKey(kind, 'global')],
      savedKey = personal ? song.key : saved ? 'global' : '',
      options = { mode: 'read', id: kind === 'audio' ? 'musicAudioSource' : 'musicVideoSource' };
    if (saved) options.startIn = saved;
    var promise;
    try {
      promise = window.showDirectoryPicker(options);
    } catch (error) {
      reportSongDirectoryError(kind, error, song, savedKey);
      return;
    }
    promise
      .then(async function (handle) {
        try {
          await storeDirectoryHandle(kind, song.key, handle);
          var files = await collectDirectoryMedia(handle, kind, '');
          applySongDirectorySelection(kind, song, files, handle.name);
        } catch (error) {
          reportSongDirectoryError(kind, error, song, song.key);
        }
      })
      .catch(function (error) {
        reportSongDirectoryError(kind, error, song, savedKey);
      });
    return;
  }
  var picker = document.createElement('input');
  picker.type = 'file';
  picker.multiple = true;
  picker.accept = kind === 'audio' ? 'audio/*' : 'video/*';
  picker.setAttribute('webkitdirectory', '');
  picker.setAttribute('directory', '');
  picker.onchange = function () {
    var selected = Array.from(picker.files || []);
    if (!selected.length) return;
    var root = folderRootFromFiles(selected) || '',
      files = selected
        .filter(function (f) {
          return (kind === 'audio' ? audioExt : videoExt).has(ext(f.name));
        })
        .map(function (f) {
          var path = f.webkitRelativePath || f.name;
          return { name: f.name, path: path, sourceFolder: root, ext: ext(f.name) };
        });
    applySongDirectorySelection(kind, song, files, root);
  };
  picker.click();
}
$('songEditAudioSearch').oninput = function () {
  var song = songs.find(function (x) {
    return x.key === editorSongKey;
  });
  renderSongEditorAudioCandidates(song);
};
$('songEditLocateAudio').onclick = function () {
  selectSongEditorFolder('audio');
};
$('songEditLocateVideo').onclick = function () {
  selectSongEditorFolder('video');
};
$('songEditAddVideo').onclick = function () {
  var song = songs.find(function (x) {
    return x.key === editorSongKey;
  });
  if (!song) return;
  chooseVideoFiles(song, function (selected) {
    if (!selected.length) return;
    editorVideoDraft = mergeVideoAssignments(editorVideoDraft, selected);
    $('songEditVideoUnavailable').checked = false;
    renderSongEditorVideos();
  });
};
$('songEditVideoUnavailable').onchange = renderSongEditorVideos;
$('songEditVideoBackToPending').onclick = function () {
  var song = songs.find(function (x) {
    return x.key === editorSongKey;
  });
  if (song) {
    song.videoUnavailable = false;
    persist();
    render();
  }
  $('songEditVideoUnavailable').checked = false;
  renderSongEditorVideos();
  say('Estado cambiado a Pendiente.');
};
$('songEditorSave').onclick = function () {
  var song = songs.find(function (x) {
    return x.key === editorSongKey;
  });
  if (!song) return;
  var oldAppleLink = (getProviderLinks(song).appleMusic || '').trim();
  song.title = $('songEditTitle').value.trim() || song.title;
  song.artist = $('songEditArtist').value.trim() || 'Artista por identificar';
  song.album = $('songEditAlbum').value.trim();
  song.year = Number($('songEditYear').value) || 0;
  song.duration = $('songEditDuration').value.trim() || 0;
  song.genre = $('songEditGenre').value.trim() || 0;
  song.bpm = $('songEditBpm').value.trim() || 0;
  song.tone = $('songEditTone').value.trim() || 0;
  song.lyricsSource = $('songEditLyricsSource').value.trim();
  song.lyricsUrl = song.lyricsSource;
  song.lyricsText = $('songEditLyricsText').value.trim();
  song.lyrics = $('songEditLyrics').checked || !!song.lyricsSource || !!song.lyricsText;
  if (!song.lyrics) song.lyricsDetected = false;
  song.providerLinks = {
    google: $('songEditGoogleUrl').value.trim(),
    appleMusic: $('songEditAppleUrl').value.trim(),
    musicBrainz: $('songEditMusicBrainzUrl').value.trim(),
    discogs: $('songEditDiscogsUrl').value.trim(),
    spotify: $('songEditSpotifyUrl').value.trim(),
  };
  song.artwork = $('songEditArtwork').value.trim();
  song.videoUnavailable = $('songEditVideoUnavailable').checked && !editorVideoDraft.length;
  manual[song.key] = editorVideoDraft.map(function (v) {
    return Object.assign({}, v);
  });
  var appleLink = song.providerLinks.appleMusic;
  var autoApple =
    !!appleMusicLinkInfo(appleLink) &&
    (appleLink !== oldAppleLink || !song.metadataConfirmed || !song.album || !hasRecognizedDuration(song));
  song.source = 'Edición manual';
  finishManualSongEditor(song);
  if (autoApple) importAppleMetadataFromLink(song, appleLink, false);
};
$('songEditorCancel').onclick = function () {
  $('songEditorDialog').close();
  if (metadataQueueActive) openMetadataQueue(metadataQueueCurrentKey);
};
function wikipediaPageInfo(raw) {
  try {
    var u = new URL(raw),
      m = u.pathname.match(/\/wiki\/(.+)$/),
      title =
        u.searchParams.get('title') ||
        (m && m[1] ? decodeURIComponent(m[1].split('#')[0].replace(/_/g, ' ')) : '');
    if (!/(^|\.)wikipedia\.org$/i.test(u.hostname) || !title) return null;
    return { base: u.origin, title: title, url: raw };
  } catch (e) {
    return null;
  }
}
function wikiSearchUrl(name) {
  return (
    'https://es.wikipedia.org/w/api.php?action=query&list=search&srlimit=1&format=json&origin=*&srsearch=' +
    encodeURIComponent(name)
  );
}
function artistLocalCover(name) {
  var song = songs.find(function (x) {
    return norm(x.artist || '') === norm(name) && x.artwork;
  });
  return song ? song.artwork : '';
}
function fetchWikipediaArtist(name, requestedUrl) {
  var profile = artistProfiles[name] || {},
    customUrl = (requestedUrl || profile.wikiUrl || '').trim(),
    pageInfo = customUrl ? wikipediaPageInfo(customUrl) : null;
  if (customUrl && !pageInfo) {
    profile.wikiError = 'El enlace no parece ser una página de Wikipedia válida.';
    profile.wikiFetched = true;
    profile.wikiLoading = false;
    profile.wikiRequestedUrl = customUrl;
    artistProfiles[name] = profile;
    persist();
    if (artistProfileCurrentName === name) openArtistInfo(name);
    return Promise.resolve(profile);
  }
  if (profile.wikiLoading && (!customUrl || customUrl === profile.wikiRequestedUrl))
    return Promise.resolve(profile);
  var requestUrl = customUrl;
  profile.wikiLoading = true;
  profile.wikiFetched = false;
  profile.wikiError = '';
  profile.wikiRequestedUrl = requestUrl;
  artistProfiles[name] = profile;
  var base = pageInfo ? pageInfo.base : 'https://es.wikipedia.org',
    lookup = pageInfo
      ? Promise.resolve({ title: pageInfo.title, url: customUrl })
      : fetch(wikiSearchUrl(name))
          .then(function (r) {
            if (!r.ok) throw Error('HTTP ' + r.status);
            return r.json();
          })
          .then(function (data) {
            var hit = data.query && data.query.search && data.query.search[0];
            if (!hit) throw Error('No se encontró un artículo de Wikipedia');
            return {
              title: hit.title,
              url: base + '/wiki/' + encodeURIComponent(hit.title.replace(/ /g, '_')),
            };
          });
  return lookup
    .then(function (found) {
      profile.wikiUrl = customUrl || found.url;
      var url =
        base +
        '/w/api.php?action=query&format=json&origin=*&prop=extracts%7Cpageimages&explaintext=1&exsectionformat=plain&piprop=thumbnail&pithumbsize=1200&titles=' +
        encodeURIComponent(found.title);
      return fetch(url);
    })
    .then(function (r) {
      if (!r.ok) throw Error('HTTP ' + r.status);
      return r.json();
    })
    .then(function (data) {
      if (profile.wikiRequestedUrl !== requestUrl) return profile;
      var pages = (data.query && data.query.pages) || {},
        page = Object.values(pages)[0];
      if (!page || page.missing) throw Error('No se encontró una biografía para ese enlace');
      profile.biography = page.extract || '';
      profile.biographySource = 'wikipedia';
      if (!profile.imageUrl) {
        var wikiImage = (page.thumbnail && page.thumbnail.source) || artistLocalCover(name);
        if (wikiImage) {
          profile.imageUrl = wikiImage;
          profile.imageSource = page.thumbnail ? 'wikipedia' : 'library';
        }
      }
      profile.wikiFetched = true;
      profile.wikiLoading = false;
      profile.wikiError = '';
      artistProfiles[name] = profile;
      persist();
      if (artistProfileCurrentName === name) openArtistInfo(name);
      if (artistEditorCurrentName === name) {
        $('artistEditBio').value = profile.biography || '';
        $('artistEditWikiUrl').value = profile.wikiUrl || '';
        $('artistEditImage').value = profile.imageUrl || '';
      }
      return profile;
    })
    .catch(function (err) {
      if (profile.wikiRequestedUrl !== requestUrl) return profile;
      profile.wikiFetched = true;
      profile.wikiLoading = false;
      profile.wikiError = err.message;
      if (!profile.imageUrl) {
        var fallback = artistLocalCover(name);
        if (fallback) {
          profile.imageUrl = fallback;
          profile.imageSource = 'library';
        }
      }
      artistProfiles[name] = profile;
      persist();
      if (artistProfileCurrentName === name) openArtistInfo(name);
      return profile;
    });
}
function openArtistEditor(name) {
  artistEditorCurrentName = name;
  var p = artistProfiles[name] || {};
  $('artistEditorHeading').textContent = 'Perfil de ' + name;
  $('artistEditImage').value = p.imageUrl || '';
  $('artistEditListeners').value = p.monthlyListeners || '';
  $('artistEditVerified').checked = !!p.verified;
  $('artistEditSpotify').value = p.spotifyUrl || '';
  $('artistEditDiscography').value = (p.discography || []).join('\n');
  $('artistEditTracks').value = (p.popularTracks || []).join('\n');
  $('artistEditWikiUrl').value = p.wikiUrl || '';
  $('artistEditBio').value = p.biography || '';
  $('artistEditorDialog').showModal();
}
function loadArtistAlbums(name, artistId) {
  var profile = artistProfiles[name] || {};
  if (!artistId || profile.discographyLoading) return;
  profile.discographyVersion = 2;
  profile.appleArtistId = String(artistId);
  profile.discographyLoading = true;
  profile.discographyFetched = false;
  profile.discographyNeedsSelection = false;
  profile.discographyError = '';
  artistProfiles[name] = profile;
  var cb = 'artistAlbums_' + Date.now(),
    script = document.createElement('script');
  function done(albums, error) {
    profile.discographyLoading = false;
    profile.discographyFetched = true;
    profile.discographyVersion = 2;
    profile.discographyError = error || '';
    if (albums) profile.externalAlbums = albums;
    artistProfiles[name] = profile;
    persist();
    if (artistProfileCurrentName === name) openArtistInfo(name);
  }
  window[cb] = function (data) {
    delete window[cb];
    script.remove();
    var albums = (data.results || [])
        .filter(function (x) {
          return x.wrapperType === 'collection' && x.collectionId;
        })
        .map(function (x) {
          var art = x.artworkUrl100 || '';
          return {
            id: x.collectionId,
            name: x.collectionName || 'Álbum sin título',
            year: (x.releaseDate || '').slice(0, 4),
            artwork: art.replace(/100x100bb/g, '600x600bb'),
            url: x.collectionViewUrl || '',
            trackCount: x.trackCount || 0,
            source: 'Apple Music',
          };
        }),
      unique = [];
    albums.forEach(function (a) {
      if (
        !unique.some(function (b) {
          return String(a.id) === String(b.id);
        })
      )
        unique.push(a);
    });
    done(unique, unique.length ? '' : 'Apple Music no devolvió álbumes para este artista.');
  };
  script.onerror = function () {
    delete window[cb];
    script.remove();
    done(null, 'Apple Music no respondió al consultar la discografía.');
  };
  script.src =
    'https://itunes.apple.com/lookup?id=' +
    encodeURIComponent(artistId) +
    '&entity=album&limit=200&country=CO&callback=' +
    cb;
  document.head.appendChild(script);
}
function fetchArtistDiscography(name, force) {
  var profile = artistProfiles[name] || {};
  if (profile.discographyLoading || profile.discographyNeedsSelection) return;
  if (profile.appleArtistId) {
    loadArtistAlbums(name, profile.appleArtistId);
    return;
  }
  profile.discographyLoading = true;
  profile.discographyError = '';
  artistProfiles[name] = profile;
  var cb = 'artistSearch_' + Date.now(),
    script = document.createElement('script');
  window[cb] = function (data) {
    delete window[cb];
    script.remove();
    var list = data.results || [],
      wanted = norm(name),
      exact = list.filter(function (x) {
        return norm(x.artistName || '') === wanted;
      }),
      candidates = exact.length
        ? exact
        : list.filter(function (x) {
            var got = norm(x.artistName || '');
            return got && wanted && (got.includes(wanted) || wanted.includes(got));
          });
    var unique = [];
    candidates.forEach(function (x) {
      if (
        x.artistId &&
        !unique.some(function (y) {
          return String(y.artistId) === String(x.artistId);
        })
      )
        unique.push(x);
    });
    if (unique.length > 1) {
      profile.appleArtistId = '';
      profile.appleArtistLinkUrl = '';
      profile.externalAlbums = [];
      profile.appleArtistCandidates = unique.map(function (x) {
        return {
          artistId: String(x.artistId),
          artistName: x.artistName || name,
          genre: x.primaryGenreName || '',
          url: x.artistLinkUrl || '',
        };
      });
      profile.discographyLoading = false;
      profile.discographyFetched = true;
      profile.discographyNeedsSelection = true;
      profile.discographyError =
        'Apple Music encontró varios artistas con este nombre. Selecciona el correcto para separar su discografía.';
      artistProfiles[name] = profile;
      persist();
      if (artistProfileCurrentName === name) openArtistInfo(name);
      return;
    }
    var match = unique[0];
    if (!match) {
      profile.discographyLoading = false;
      profile.discographyFetched = true;
      profile.discographyVersion = 2;
      profile.discographyError = 'No se encontró la discografía de este artista en Apple Music.';
      artistProfiles[name] = profile;
      persist();
      if (artistProfileCurrentName === name) openArtistInfo(name);
      return;
    }
    profile.appleArtistId = String(match.artistId);
    profile.appleArtistCandidates = [];
    profile.appleArtistLinkUrl = match.artistLinkUrl || '';
    loadArtistAlbums(name, profile.appleArtistId);
  };
  script.onerror = function () {
    delete window[cb];
    script.remove();
    profile.discographyLoading = false;
    profile.discographyFetched = true;
    profile.discographyVersion = 2;
    profile.discographyError = 'Apple Music no respondió al buscar el artista.';
    artistProfiles[name] = profile;
    persist();
    if (artistProfileCurrentName === name) openArtistInfo(name);
  };
  script.src =
    'https://itunes.apple.com/search?media=music&entity=musicArtist&limit=20&country=CO&term=' +
    encodeURIComponent(name) +
    '&callback=' +
    cb;
  document.head.appendChild(script);
}
function openArtistInfo(name) {
  artistProfileCurrentName = name;
  var profile = artistProfiles[name] || {},
    body = $('artistProfileBody'),
    items = songs.filter(function (x) {
      var artist = window.primaryArtistForSong ? window.primaryArtistForSong(x) : x.artist || '';
      return norm(artist) === norm(name);
    }),
    localAlbums = [];
  if (profile.discographyVersion !== 2) {
    profile.externalAlbums = [];
    profile.appleArtistId = '';
    profile.discographyFetched = false;
    profile.discographyVersion = 2;
    artistProfiles[name] = profile;
    persist();
  }
  if (!profile.imageUrl && profile.biography) {
    profile.imageUrl = artistLocalCover(name);
    if (profile.imageUrl) {
      profile.imageSource = 'library';
      artistProfiles[name] = profile;
      persist();
    }
  }
  items.forEach(function (song) {
    var album = String(song.album || '').trim();
    if (!album || album === '—') return;
    var id = song.collectionId ? String(song.collectionId) : '',
      found = localAlbums.find(function (x) {
        return id && x.id ? x.id === id : !id && !x.id && norm(x.name) === norm(album);
      });
    if (found) found.count++;
    else
      localAlbums.push({
        id: id,
        name: album,
        count: 1,
        artwork: song.artwork || '',
        source: 'Tu biblioteca',
      });
  });
  body.innerHTML = '';
  var hero = $('artistHero');
  hero.innerHTML = '';
  var heroImage =
    profile.imageUrl ||
    (
      items.find(function (x) {
        return x.artwork;
      }) || {}
    ).artwork ||
    '';
  if (heroImage) {
    var image = document.createElement('img');
    image.src = heroImage;
    image.alt = 'Imagen de ' + name;
    image.onerror = function () {
      this.remove();
    };
    hero.appendChild(image);
  }
  var shade = document.createElement('div');
  shade.className = 'artistHeroShade';
  var content = document.createElement('div');
  content.className = 'artistHeroContent';
  var h = document.createElement('h1');
  h.textContent = name;
  var verified = document.createElement('span');
  verified.className = 'artistVerified';
  verified.textContent = profile.verified ? '✓ Verificado en Spotify' : 'Perfil de artista';
  content.append(verified, h);
  hero.append(shade, content);
  var links = document.createElement('div');
  links.className = 'artistLinks';
  var spotify = document.createElement('a');
  spotify.href = profile.spotifyUrl || 'https://open.spotify.com/search/' + encodeURIComponent(name);
  spotify.target = '_blank';
  spotify.rel = 'noopener';
  spotify.textContent = 'Abrir en Spotify';
  var edit = document.createElement('button');
  edit.type = 'button';
  edit.textContent = 'Editar perfil';
  edit.onclick = function () {
    openArtistEditor(name);
  };
  var refresh = document.createElement('button');
  refresh.type = 'button';
  refresh.textContent = 'Actualizar discografía';
  refresh.onclick = function () {
    fetchArtistDiscography(name, true);
  };
  links.append(spotify, edit, refresh);
  if (profile.appleArtistId) {
    var changeArtist = document.createElement('button');
    changeArtist.type = 'button';
    changeArtist.textContent = 'Elegir otro artista del catálogo';
    changeArtist.onclick = function () {
      var current = artistProfiles[name] || {};
      current.appleArtistId = '';
      current.appleArtistLinkUrl = '';
      current.appleArtistCandidates = [];
      current.discographyNeedsSelection = false;
      current.discographyFetched = false;
      current.discographyVersion = 2;
      current.externalAlbums = [];
      current.discographyError = '';
      artistProfiles[name] = current;
      persist();
      fetchArtistDiscography(name, true);
      openArtistInfo(name);
    };
    links.appendChild(changeArtist);
  }
  body.appendChild(links);
  var stats = document.createElement('div');
  stats.className = 'artistStats';
  function stat(label, value) {
    var card = document.createElement('div'),
      b = document.createElement('b'),
      small = document.createElement('small');
    b.textContent = value;
    small.textContent = label;
    card.append(b, small);
    stats.appendChild(card);
  }
  stat('Oyentes mensuales en Spotify', profile.monthlyListeners || 'Añadir dato');
  stat('Canciones en tu biblioteca', String(items.length));
  stat('Álbumes en tu biblioteca', String(localAlbums.length));
  body.appendChild(stats);
  var tracksSection = document.createElement('section');
  tracksSection.className = 'artistSection';
  var tracksHeading = document.createElement('h3');
  tracksHeading.textContent =
    profile.popularTracks && profile.popularTracks.length
      ? 'Canciones destacadas de Spotify'
      : 'Canciones de tu biblioteca';
  tracksSection.appendChild(tracksHeading);
  var trackNames =
    profile.popularTracks && profile.popularTracks.length
      ? profile.popularTracks
      : items.map(function (x) {
          return x.title;
        });
  if (!trackNames.length) {
    var noTracks = document.createElement('p');
    noTracks.textContent = 'Todavía no hay canciones de este artista en la biblioteca.';
    tracksSection.appendChild(noTracks);
  }
  trackNames.forEach(function (trackName, i) {
    var song = items.find(function (x) {
        return norm(x.title) === norm(trackName);
      }),
      row = document.createElement('div'),
      number = document.createElement('span'),
      img,
      txt = document.createElement('span'),
      duration = document.createElement('small');
    row.className = 'artistTrack';
    number.textContent = String(i + 1);
    if (song && song.artwork) {
      img = document.createElement('img');
      img.src = song.artwork;
      img.alt = '';
    } else {
      img = document.createElement('div');
      img.className = 'cover';
      img.textContent = '♫';
    }
    txt.textContent = trackName;
    duration.textContent = song && song.duration ? String(song.duration) : '';
    row.append(number, img, txt, duration);
    tracksSection.appendChild(row);
  });
  body.appendChild(tracksSection);
  var albums = (profile.externalAlbums || []).map(function (a) {
    return Object.assign({}, a);
  });
  (profile.discography || []).forEach(function (albumName) {
    if (
      !albums.some(function (x) {
        return norm(x.name) === norm(albumName);
      })
    )
      albums.push({ name: albumName, source: 'Spotify' });
  });
  if (!profile.discographyNeedsSelection)
    localAlbums.forEach(function (local) {
      var found = albums.find(function (x) {
        if (local.id && x.id) return String(x.id) === String(local.id);
        if (profile.appleArtistId && x.source === 'Apple Music') return false;
        return norm(x.name) === norm(local.name);
      });
      if (found) {
        found.count = local.count;
        found.artwork = found.artwork || local.artwork;
        found.inLibrary = true;
      }
    });
  albums.sort(function (a, b) {
    return (
      String(b.year || '').localeCompare(String(a.year || '')) ||
      String(a.name).localeCompare(String(b.name), 'es')
    );
  });
  var albumsSection = document.createElement('section');
  albumsSection.className = 'artistSection';
  var albumHeading = document.createElement('h3');
  albumHeading.textContent = 'Discografía';
  albumsSection.appendChild(albumHeading);
  var albumNote = document.createElement('p');
  albumNote.className = 'artistSource';
  albumNote.textContent =
    profile.discographyLoading || !profile.discographyFetched
      ? 'Buscando álbumes en Apple Music…'
      : profile.discographyError ||
        'Catálogo de un artista de Apple Music más álbumes añadidos desde Spotify. Los discos locales solo se incluyen si coinciden.';
  albumsSection.appendChild(albumNote);
  if (
    profile.discographyNeedsSelection &&
    profile.appleArtistCandidates &&
    profile.appleArtistCandidates.length
  ) {
    var chooser = document.createElement('div'),
      selectArtist = document.createElement('select'),
      useArtist = document.createElement('button'),
      candidateLink = document.createElement('a');
    chooser.className = 'artistCandidate';
    var instruction = document.createElement('p');
    instruction.textContent =
      'Hay varios artistas con este nombre. Elige el perfil correcto por género y revisa su página antes de cargar los discos.';
    selectArtist.className = 'fieldInput';
    profile.appleArtistCandidates.forEach(function (c) {
      var op = document.createElement('option');
      op.value = c.artistId;
      op.textContent = c.artistName + (c.genre ? ' · ' + c.genre : '') + ' · ID ' + c.artistId;
      op.dataset.url = c.url || '';
      selectArtist.appendChild(op);
    });
    useArtist.type = 'button';
    useArtist.textContent = 'Usar este artista';
    candidateLink.target = '_blank';
    candidateLink.rel = 'noopener';
    candidateLink.textContent = 'Ver perfil en Apple Music';
    function updateCandidateLink() {
      var option = selectArtist.options[selectArtist.selectedIndex];
      candidateLink.href = (option && option.dataset.url) || '#';
      candidateLink.hidden = !(option && option.dataset.url);
    }
    selectArtist.onchange = updateCandidateLink;
    updateCandidateLink();
    useArtist.onclick = function () {
      var id = selectArtist.value;
      if (!id) return;
      var p = artistProfiles[name] || {};
      p.discographyVersion = 2;
      p.appleArtistId = id;
      p.appleArtistLinkUrl = (selectArtist.options[selectArtist.selectedIndex] || {}).dataset.url || '';
      p.appleArtistCandidates = [];
      p.discographyNeedsSelection = false;
      p.discographyFetched = false;
      p.discographyError = '';
      p.externalAlbums = [];
      artistProfiles[name] = p;
      persist();
      loadArtistAlbums(name, id);
      openArtistInfo(name);
    };
    chooser.append(instruction, selectArtist, useArtist, candidateLink);
    albumsSection.appendChild(chooser);
  }
  var grid = document.createElement('div');
  grid.className = 'artistDiscography';
  if (
    !albums.length &&
    !profile.discographyLoading &&
    profile.discographyFetched &&
    !profile.discographyNeedsSelection
  ) {
    var noAlbums = document.createElement('p');
    noAlbums.textContent = 'No se encontraron álbumes; puedes añadir nombres en Editar perfil.';
    albumsSection.appendChild(noAlbums);
  }
  albums.forEach(function (album) {
    var card = document.createElement('div'),
      art,
      title,
      small;
    card.className = 'artistAlbum';
    if (album.artwork) {
      art = document.createElement('img');
      art.src = album.artwork;
      art.alt = 'Portada de ' + album.name;
      art.onerror = function () {
        var ph = document.createElement('div');
        ph.className = 'cover';
        ph.textContent = '♫';
        this.replaceWith(ph);
      };
    } else {
      art = document.createElement('div');
      art.className = 'cover';
      art.textContent = '♫';
    }
    title = document.createElement('b');
    title.textContent = album.name;
    small = document.createElement('small');
    small.textContent =
      (album.year ? album.year + ' · ' : '') +
      (album.count ? album.count + ' tema(s) en tu biblioteca · ' : '') +
      (album.source || '');
    card.append(art, title, small);
    if (album.url) {
      var link = document.createElement('a');
      link.href = album.url;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = 'Ver en Apple Music';
      card.appendChild(link);
    }
    grid.appendChild(card);
  });
  albumsSection.appendChild(grid);
  body.appendChild(albumsSection);
  var bioSection = document.createElement('section');
  bioSection.className = 'artistSection';
  var bioHeading = document.createElement('h3');
  bioHeading.textContent = 'Biografía e historia';
  bioSection.appendChild(bioHeading);
  var bio = document.createElement('div');
  bio.className = 'artistBio';
  bio.textContent =
    profile.biography ||
    (profile.wikiError
      ? 'No se pudo cargar Wikipedia: ' + profile.wikiError
      : 'Buscando información en Wikipedia…');
  bioSection.appendChild(bio);
  if (profile.wikiUrl) {
    var source = document.createElement('a');
    source.className = 'artistSource';
    source.href = profile.wikiUrl;
    source.target = '_blank';
    source.rel = 'noopener';
    source.textContent = 'Fuente de la biografía: Wikipedia';
    bioSection.appendChild(source);
  }
  var spotifySource = document.createElement('p');
  spotifySource.className = 'artistSource';
  spotifySource.textContent = 'Datos de Spotify: editables y guardados localmente.';
  bioSection.appendChild(spotifySource);
  body.appendChild(bioSection);
  var dialog = $('artistDialog');
  if (!dialog.open) dialog.showModal();
  if (
    !profile.wikiFetched &&
    !profile.wikiLoading &&
    (!profile.biography || profile.biographySource !== 'manual')
  )
    fetchWikipediaArtist(name, profile.wikiUrl);
  if (!profile.discographyFetched && !profile.discographyLoading && !profile.discographyNeedsSelection)
    fetchArtistDiscography(name, false);
}
function saveArtistProfile() {
  var name = artistEditorCurrentName;
  if (!name) return;
  var p = artistProfiles[name] || {},
    oldUrl = p.wikiUrl || '',
    newUrl = $('artistEditWikiUrl').value.trim(),
    oldBio = p.biography || '',
    newBio = $('artistEditBio').value.trim(),
    image = $('artistEditImage').value.trim(),
    oldImage = p.imageUrl || '',
    urlChanged = newUrl !== oldUrl;
  if (image !== oldImage) p.imageSource = image ? 'manual' : '';
  p.imageUrl = image;
  p.monthlyListeners = $('artistEditListeners').value.trim();
  p.verified = $('artistEditVerified').checked;
  p.spotifyUrl = $('artistEditSpotify').value.trim();
  p.discography = $('artistEditDiscography')
    .value.split(/\r?\n/)
    .map(function (x) {
      return x.trim();
    })
    .filter(Boolean);
  p.popularTracks = $('artistEditTracks')
    .value.split(/\r?\n/)
    .map(function (x) {
      return x.trim();
    })
    .filter(Boolean);
  p.wikiUrl = newUrl;
  if (urlChanged) {
    p.wikiFetched = false;
    p.wikiError = '';
    if (newBio === oldBio && p.biographySource !== 'manual') {
      newBio = '';
      p.biography = '';
      p.biographySource = '';
    }
  }
  if (newBio && newBio !== oldBio) p.biographySource = 'manual';
  p.biography = newBio || p.biography || '';
  artistProfiles[name] = p;
  persist();
  $('artistEditorDialog').close();
  openArtistInfo(name);
  say(
    urlChanged ? 'Enlace actualizado; cargando la biografía de esa página.' : 'Perfil de artista guardado.',
  );
}
$('closeArtistDialog').onclick = function () {
  $('artistDialog').close();
};
$('artistEditorSave').onclick = saveArtistProfile;
$('artistEditorCancel').onclick = function () {
  $('artistEditorDialog').close();
};
$('artistLoadWiki').onclick = function () {
  var name = artistEditorCurrentName,
    requested = $('artistEditWikiUrl').value.trim(),
    button = $('artistLoadWiki');
  button.disabled = true;
  button.textContent = 'Cargando Wikipedia…';
  fetchWikipediaArtist(name, requested).then(function (profile) {
    $('artistEditBio').value = profile.biography || '';
    $('artistEditWikiUrl').value = profile.wikiUrl || requested;
    $('artistEditImage').value = profile.imageUrl || '';
    button.disabled = false;
    button.textContent = 'Cargar desde Wikipedia';
    if (profile.wikiError) say('No se pudo cargar Wikipedia: ' + profile.wikiError);
  });
};
function editPlayCountCell(cell) {
  if (!cell || cell.querySelector('input')) return;
  var song = songs.find(function (x) {
    return String(x.key) === String(cell.dataset.key);
  });
  if (!song) return;
  var original = Number(song.playCount) || 0,
    input = document.createElement('input'),
    done = false;
  input.type = 'number';
  input.min = '0';
  input.step = '1';
  input.inputMode = 'numeric';
  input.className = 'playCountEditor';
  input.setAttribute('aria-label', 'Editar reproducciones');
  input.value = String(original);
  cell.textContent = '';
  cell.appendChild(input);
  input.focus();
  input.select();
  function finish(save) {
    if (done) return;
    done = true;
    if (!save) {
      cell.textContent = String(original);
      return;
    }
    var raw = input.value.trim(),
      value = Number(raw);
    if (!raw || !Number.isSafeInteger(value) || value < 0) {
      cell.textContent = String(original);
      say('Ingresa un número entero igual o mayor que 0.');
      return;
    }
    song.playCount = value;
    song.playCountManualUpdatedAt = Math.max(Date.now(), (Number(song.playCountManualUpdatedAt) || 0) + 1);
    persist();
    render();
    applyWidths();
    say('Reproducciones actualizadas.');
  }
  input.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      ev.stopPropagation();
      finish(true);
    } else if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      finish(false);
    }
  });
  input.addEventListener('blur', function () {
    finish(true);
  });
}
document.addEventListener('keydown', function (e) {
  var cell = e.target.closest && e.target.closest('.playCountCell[data-key]');
  if (!cell || cell.querySelector('input')) return;
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    editPlayCountCell(cell);
  }
});
document.addEventListener('dblclick', function (e) {
  var count = e.target.closest('.playCountCell[data-key]');
  if (count) {
    e.preventDefault();
    editPlayCountCell(count);
    return;
  }
  var title = e.target.closest('[data-field="title"]');
  if (title) {
    var song = songs.find(function (x) {
      return x.key === title.dataset.key;
    });
    if (song) openSongEditor(song);
    return;
  }
  var artist = e.target.closest('[data-field="artist"]');
  if (artist) {
    openArtistInfo(artist.textContent.trim());
    return;
  }
  var album = e.target.closest('[data-field="album"]');
  if (album) return;
  var cell = e.target.closest('.editable[data-field]');
  if (cell) {
    cell.setAttribute('contenteditable', 'true');
    cell.focus();
    var r = document.createRange();
    r.selectNodeContents(cell);
    r.collapse(false);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(r);
  }
});
document.getElementById('list').addEventListener('click', function (e) {
  if (e.detail > 1) return;
  var album = e.target.closest('[data-field="album"]');
  if (!album) return;
  var song = songs.find(function (x) {
    return x.key === album.dataset.key;
  });
  if (song) openAlbumInfo(song);
});
function openAlbumInfo(song) {
  var peers = songs.filter(function (x) {
      return x.album === song.album;
    }),
    dlg = $('infoDialog'),
    body = $('infoBody');
  $('infoTitle').textContent = song.album || 'Álbum sin nombre';
  dlg.showModal();
  body.innerHTML = '<p>Buscando todos los temas del álbum…</p>';
  function show(tracks, meta) {
    var ordered = (tracks || []).map(function (track, index) {
      return Object.assign({ __sourceIndex: index }, track);
    });
    function orderOf(track, index) {
      var disc = Number((track && (track.discNumber || track.mediumNumber)) || 1) || 1,
        number = Number((track && (track.trackNumber || track.position || track.number)) || 0),
        source = Number(track && track.__sourceIndex);
      return {
        disc: disc,
        track: Number.isFinite(number) && number > 0 ? number : 0,
        index: Number.isFinite(source) ? source : index,
      };
    }
    ordered.sort(function (a, b) {
      var x = orderOf(a, 0),
        y = orderOf(b, 0);
      if (x.disc !== y.disc) return x.disc - y.disc;
      if (x.track && y.track && x.track !== y.track) return x.track - y.track;
      if (x.track !== y.track) return x.track ? -1 : 1;
      return x.index - y.index;
    });
    var multiDisc = ordered.some(function (track) {
        return orderOf(track, 0).disc > 1;
      }),
      rows = ordered
        .map(function (t, i) {
          var order = orderOf(t, i),
            number = order.track
              ? multiDisc
                ? order.disc + '.' + order.track
                : String(order.track)
              : String(i + 1),
            name = t.trackName || t.title || (t.recording && t.recording.title) || t.name || '',
            found = songs.some(function (x) {
              return norm(x.title) === norm(name) && norm(x.album) === norm(song.album);
            }),
            milliseconds = Number(t.trackTimeMillis || t.length) || 0,
            dur = milliseconds
              ? Math.floor(milliseconds / 60000) +
                ':' +
                String(Math.floor(milliseconds / 1000) % 60).padStart(2, '0')
              : '';
          return (
            '<div class="infoTrack"><span><b class="infoTrackNumber">' +
            esc(number) +
            '</b>' +
            esc(name) +
            (dur ? ' · ' + dur : '') +
            '</span><span>' +
            (found ? '✓ En tu biblioteca' : '— No está en tu biblioteca') +
            '</span></div>'
          );
        })
        .join('');
    var cover = (meta && meta.artworkUrl100) || song.artwork;
    body.innerHTML =
      '<div class="infoHead">' +
      (cover ? '<img src="' + esc(cover) + '" alt="Portada">' : '<div class="cover">♫</div>') +
      '<div><b>' +
      esc((meta && meta.artistName) || song.artist) +
      '</b><br>' +
      esc((meta && meta.primaryGenreName) || song.genre || 'Género no disponible') +
      '<br>' +
      esc((meta && meta.releaseDate) || '') +
      '</div></div><h3>Todos los temas (' +
      ordered.length +
      ')</h3>' +
      (rows || '<p>No se encontraron temas en el catálogo externo.</p>');
  }
  function localAlbumTracks() {
    return peers.map(function (x, index) {
      return {
        name: x.title,
        trackNumber: Number(x.trackNumber || x.track || x.trackPosition) || 0,
        discNumber: Number(x.discNumber || x.disc) || 1,
        __sourceIndex: index,
      };
    });
  }
  function fetchAlbum(id) {
    var cb = 'albumLookup_' + Date.now();
    window[cb] = function (d) {
      delete window[cb];
      sc.remove();
      var all = d.results || [],
        meta = all.find(function (x) {
          return x.wrapperType === 'collection';
        }),
        tracks = all.filter(function (x) {
          return x.wrapperType === 'track';
        });
      if (tracks.length) show(tracks, meta || {});
      else show(localAlbumTracks(), meta || {});
    };
    var sc = document.createElement('script');
    sc.src = 'https://itunes.apple.com/lookup?id=' + encodeURIComponent(id) + '&entity=song&callback=' + cb;
    sc.onerror = function () {
      delete window[cb];
      sc.remove();
      show(localAlbumTracks(), {});
    };
    document.head.appendChild(sc);
  }
  if (song.releaseId) {
    var mbUrl =
      'https://musicbrainz.org/ws/2/release/' +
      encodeURIComponent(song.releaseId) +
      '?inc=recordings&fmt=json';
    fetch(mbUrl)
      .then(function (r) {
        if (!r.ok) throw Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (data) {
        var tracks = [];
        (data.media || []).forEach(function (m, discIndex) {
          (m.tracks || []).forEach(function (t, trackIndex) {
            tracks.push({
              title: t.title || (t.recording && t.recording.title),
              length: t.length,
              discNumber: Number(m.position) || discIndex + 1,
              trackNumber: Number(t.position) || trackIndex + 1,
            });
          });
        });
        if (tracks.length) show(tracks, { artistName: song.artist, releaseDate: data.date });
        else if (song.collectionId) fetchAlbum(song.collectionId);
        else show(localAlbumTracks(), {});
      })
      .catch(function () {
        if (song.collectionId) fetchAlbum(song.collectionId);
        else show(localAlbumTracks(), {});
      });
    return;
  }
  if (song.collectionId) {
    fetchAlbum(song.collectionId);
    return;
  }
  var cb = 'albumSearch_' + Date.now();
  window[cb] = function (d) {
    delete window[cb];
    search.remove();
    var choices = (d.results || []).filter(function (x) {
        return x.collectionId;
      }),
      exact = choices.filter(function (x) {
        return norm(x.collectionName) === norm(song.album) && norm(x.artistName) === norm(song.artist);
      });
    if (exact.length === 1) {
      song.collectionId = exact[0].collectionId;
      song.artwork = exact[0].artworkUrl100 || song.artwork;
      persist();
      fetchAlbum(song.collectionId);
      return;
    }
    var list = exact.length ? exact : choices;
    if (!list.length) {
      show(localAlbumTracks(), {});
      return;
    }
    body.innerHTML = '<p>Selecciona la edición correcta del álbum:</p>';
    list.slice(0, 10).forEach(function (a) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent =
        a.collectionName +
        ' — ' +
        a.artistName +
        (a.releaseDate ? ' (' + a.releaseDate.slice(0, 4) + ')' : '');
      b.onclick = function () {
        song.collectionId = a.collectionId;
        song.artwork = a.artworkUrl100 || song.artwork;
        persist();
        body.innerHTML = '<p>Cargando temas…</p>';
        fetchAlbum(a.collectionId);
      };
      body.appendChild(b);
    });
  };
  var search = document.createElement('script');
  search.src =
    'https://itunes.apple.com/search?media=music&entity=album&limit=20&country=CO&term=' +
    encodeURIComponent(song.album + ' ' + song.artist) +
    '&callback=' +
    cb;
  search.onerror = function () {
    delete window[cb];
    search.remove();
    show(localAlbumTracks(), {});
  };
  document.head.appendChild(search);
}
document.addEventListener(
  'error',
  function (e) {
    if (e.target.matches('.albumThumb,.infoHead img')) {
      var d = document.createElement('div');
      d.className = 'cover';
      d.textContent = '♫';
      e.target.replaceWith(d);
    }
  },
  true,
);
(function () {
  var dlg = $('discogsSettingsDialog'),
    input = $('discogsTokenInput');
  input.value = localStorage.getItem('discogsApiToken') || '';
  $('discogsSettingsBtn').onclick = function () {
    input.value = localStorage.getItem('discogsApiToken') || '';
    dlg.showModal();
    input.focus();
  };
  $('saveDiscogsToken').onclick = function () {
    localStorage.setItem('discogsApiToken', input.value.trim());
    dlg.close();
    say('Token de Discogs guardado en este navegador; no se exporta al JSON.');
  };
  $('closeDiscogsSettings').onclick = function () {
    dlg.close();
  };
})();
