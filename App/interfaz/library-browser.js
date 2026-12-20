(function () {
  var player = window.personalMusicPlayer,
    bridge = window.__musicCatalogBridge,
    view = 'songs',
    albumCollection = 'all',
    songCollection = 'all',
    albums = [],
    starredKeys = new Set(),
    collectionKeys = null,
    selectedPlaylistId = '',
    pendingSongKey = '',
    pendingTrackId = '',
    albumToken = 0,
    radios = [],
    radioEditingId = '',
    playlistMembershipDialog = null;
  var albumCats = [
    ['all', 'Todos'],
    ['random', 'Aleatorios'],
    ['favorites', 'Favoritos'],
    ['top', 'Mejor valorados'],
    ['newest', 'Añadidos recientemente'],
    ['recent', 'Reproducidos recientemente'],
    ['frequent', 'Más reproducidos'],
  ];
  var songCats = [
    ['all', 'Todas las canciones'],
    ['favorites', 'Favoritas'],
    ['newest', 'Añadidas recientemente'],
    ['recent', 'Reproducidas recientemente'],
    ['frequent', 'Más reproducciones'],
  ];
  function $(id) {
    return document.getElementById(id);
  }
  function songs() {
    return bridge && bridge.getSongs ? bridge.getSongs() : [];
  }
  function arr(x) {
    return !x ? [] : Array.isArray(x) ? x : [x];
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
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
  function api(m, p) {
    if (!player || !player.libraryRequest) return Promise.reject(Error('El reproductor no está listo.'));
    return player.libraryRequest(m, p || {});
  }
  function note(s, err) {
    var n = $('notice');
    if (!n) return;
    n.textContent = s || '';
    n.hidden = !s;
    n.classList.toggle('libraryNotice', !!s);
    if (s && !err)
      setTimeout(function () {
        if (n.textContent === s) {
          n.hidden = true;
          n.textContent = '';
        }
      }, 4500);
  }
  function mapSongs() {
    var m = new Map();
    songs().forEach(function (s) {
      m.set(String(s.key), s);
    });
    return m;
  }
  function makeTabs(node, items, selected, callback, cl) {
    if (!node) return;
    node.innerHTML = items
      .map(function (x) {
        return (
          '<button type="button" class="' +
          cl +
          (x[0] === selected ? ' active' : '') +
          '" data-collection="' +
          esc(x[0]) +
          '">' +
          esc(x[1]) +
          '</button>'
        );
      })
      .join('');
    node.onclick = function (e) {
      var b = e.target.closest('[data-collection]');
      if (b) callback(b.dataset.collection);
    };
  }
  function localAlbums() {
    var m = new Map();
    songs().forEach(function (s) {
      if (!s.album) return;
      var k = norm(s.artist) + '|' + norm(s.album),
        a = m.get(k);
      if (!a) {
        a = {
          localKey: k,
          name: s.album,
          artist: s.artist || 'Artista desconocido',
          coverArt: s.artwork || '',
          localKeys: [],
          songCount: 0,
        };
        m.set(k, a);
      }
      a.localKeys.push(String(s.key));
      a.songCount++;
      if (!a.coverArt && s.artwork) a.coverArt = s.artwork;
    });
    return Array.from(m.values());
  }
  function plays(a) {
    var m = mapSongs();
    return a.localKeys.reduce(function (n, k) {
      return n + Number((m.get(k) || {}).playCount || 0);
    }, 0);
  }
  function cover(a) {
    if (a.coverArt && /^https?:|^data:/i.test(String(a.coverArt))) return a.coverArt;
    return a.coverArt && player && player.coverArt ? player.coverArt(a.coverArt) : '';
  }
  function sortLocal(type) {
    var a = localAlbums();
    if (type === 'random')
      a.sort(function () {
        return Math.random() - 0.5;
      });
    else if (type === 'frequent')
      a.sort(function (x, y) {
        return plays(y) - plays(x);
      });
    else if (type === 'recent')
      a.sort(function (x, y) {
        return plays(y) - plays(x);
      });
    else if (type === 'newest')
      a.sort(function (x, y) {
        return Number(y.year || 0) - Number(x.year || 0);
      });
    else if (type === 'favorites')
      a = a.filter(function (x) {
        return x.localKeys.some(function (k) {
          return starredKeys.has(k);
        });
      });
    else if (type === 'top')
      a.sort(function (x, y) {
        return Number(y.rating || 0) - Number(x.rating || 0);
      });
    else
      a.sort(function (x, y) {
        return (x.name + ' ' + x.artist).localeCompare(y.name + ' ' + y.artist, 'es', {
          sensitivity: 'base',
        });
      });
    return a;
  }
  function setView(v) {
    view = v;
    document.querySelectorAll('.browseNavItem').forEach(function (b) {
      b.classList.toggle('active', b.dataset.browseView === v);
    });
    ['albums', 'artists', 'genres', 'years', 'songs', 'playlists', 'radio', 'shares'].forEach(function (k) {
      var e = $(k + 'View');
      if (e) e.hidden = k === 'songs' ? !(v === 'songs' || v === 'mtv') : k !== v;
    });
    var f = $('advancedFilters'),
      t = $('filterToggle'),
      sf = document.querySelector('.songFilters'),
      uf = $('unifiedSongFilters');
    if (t) {
      t.hidden = v !== 'songs';
      if (v !== 'songs') t.setAttribute('aria-expanded', 'false');
    }
    if (f && v !== 'songs') f.hidden = true;
    if (sf) sf.hidden = v !== 'songs';
    if (uf) uf.hidden = v !== 'songs';
    if ($('songCollections')) $('songCollections').hidden = v !== 'songs';
    if ($('songViewTitle')) $('songViewTitle').textContent = v === 'mtv' ? 'MTV' : 'Canciones';
    var mtvPlayButton = $('mtvPlayVisible');
    if (mtvPlayButton) mtvPlayButton.hidden = v !== 'mtv';
    if (v === 'albums') loadAlbums(albumCollection);
    if (v === 'artists') renderArtists();
    if (v === 'genres') {
      if ($('genreDetail')) $('genreDetail').hidden = true;
      if ($('genreGrid')) $('genreGrid').hidden = false;
      renderGenres();
    }
    if (v === 'years') {
      if ($('yearDetail')) $('yearDetail').hidden = true;
      if ($('yearGrid')) $('yearGrid').hidden = false;
      renderYears();
    }
    if (v === 'songs' || v === 'mtv') {
      if (v === 'songs')
        makeTabs($('songCollections'), songCats, songCollection, setSongCollection, 'songCollection');
      if (window.render) window.render();
      loadStarred();
    }
    if (v === 'playlists') loadPlaylists();
    if (v === 'radio') loadRadios();
    if (v === 'shares') loadShares();
    if (v !== 'songs' && v !== 'mtv') searchViews();
  }
  function searchViews() {
    var q = norm($('query') && $('query').value);
    if (view === 'albums')
      drawAlbums(
        albums.filter(function (a) {
          return !q || norm(a.name + ' ' + a.artist).indexOf(q) >= 0;
        }),
      );
    if (view === 'artists')
      drawArtists(
        artistList().filter(function (a) {
          return !q || norm(a.name).indexOf(q) >= 0;
        }),
      );
    if (view === 'genres' && (!$('genreDetail') || $('genreDetail').hidden))
      drawGenres(
        genreList().filter(function (g) {
          return !q || norm(g.name).indexOf(q) >= 0;
        }),
      );
    if (view === 'years' && (!$('yearDetail') || $('yearDetail').hidden))
      drawYears(
        yearList().filter(function (y) {
          return !q || norm(y.name).indexOf(q) >= 0;
        }),
      );
    if (view === 'songs' || view === 'mtv') applySongFilters();
    if (view === 'radio') renderRadios();
  }
  async function loadAlbums(type) {
    albumCollection = type || 'all';
    makeTabs($('albumCollections'), albumCats, albumCollection, setAlbumCollection, 'albumCollection');
    var token = ++albumToken,
      remote = [];
    var types = {
      all: 'alphabeticalByName',
      random: 'random',
      favorites: 'starred',
      top: 'highest',
      newest: 'newest',
      recent: 'recent',
      frequent: 'frequent',
    };
    if (player && player.isConnected && player.isConnected())
      try {
        var d = await api('getAlbumList2', {
          type: types[albumCollection] || 'alphabeticalByName',
          size: 500,
          offset: 0,
        });
        remote = arr(d.albumList2 && d.albumList2.album);
      } catch (e) {
        if (albumCollection !== 'all')
          note('No se pudo consultar esta colección de Navidrome; uso el catálogo local.', true);
      }
    if (token !== albumToken) return;
    albums = remote.length ? remote : sortLocal(albumCollection);
    $('browseStatus').textContent = remote.length
      ? remote.length + ' álbumes de Navidrome'
      : albums.length + ' álbumes del catálogo local';
    searchViews();
  }
  function setAlbumCollection(t) {
    loadAlbums(t);
  }
  function drawAlbums(items) {
    var g = $('albumGrid');
    if (!g) return;
    if (!items.length) {
      g.innerHTML = '<p class="muted">No hay álbumes para mostrar.</p>';
      return;
    }
    g.innerHTML = items
      .map(function (a, i) {
        var u = cover(a),
          pic = u
            ? '<img class="mediaCover" loading="lazy" alt="" src="' + esc(u) + '">'
            : '<div class="mediaCover mediaCoverPlaceholder">♫</div>';
        return (
          '<article class="mediaCard">' +
          pic +
          '<h3>' +
          esc(a.name || 'Álbum sin título') +
          '</h3><p>' +
          esc(a.artist || 'Artista desconocido') +
          ' · ' +
          Number(a.songCount || 0) +
          ' temas</p><div class="cardActions"><button type="button" data-album-open="' +
          i +
          '">Ver álbum</button><button type="button" class="primary" data-album-play="' +
          i +
          '">▶ Reproducir</button></div></article>'
        );
      })
      .join('');
    g.onclick = function (e) {
      var a = e.target.closest('[data-album-open]'),
        p = e.target.closest('[data-album-play]');
      if (a) openAlbum(items[Number(a.dataset.albumOpen)]);
      if (p) playAlbum(items[Number(p.dataset.albumPlay)]);
    };
  }
  function matchSong(t) {
    var all = songs(),
      s;
    if (t && t.id) {
      s = all.find(function (x) {
        return x.navidromeId && String(x.navidromeId) === String(t.id);
      });
      if (s) return s;
    }
    var k = norm(t && t.title) + '|' + norm(t && t.artist);
    return all.find(function (x) {
      return norm(x.title) + '|' + norm(x.artist) === k;
    });
  }
  async function getAlbumTracks(a) {
    if (a.id && player && player.isConnected && player.isConnected())
      try {
        var d = await api('getAlbum', { id: a.id });
        return orderAlbumTracks(
          arr(d.album && d.album.song).map(function (t) {
            if (!t.coverArt) t.coverArt = a.coverArt;
            return t;
          }),
        );
      } catch (e) {}
    var local =
        localAlbums().find(function (x) {
          return x.localKey === a.localKey;
        }) || a,
      m = mapSongs();
    return orderAlbumTracks(
      (local.localKeys || []).map(function (k) {
        var s = m.get(k) || {};
        return {
          id: s.navidromeId || '',
          title: s.title,
          artist: s.artist,
          album: s.album,
          duration: s.duration,
          coverArt: s.artwork,
          catalogKey: s.key,
          track: Number(s.trackNumber || s.track || s.trackPosition) || 0,
          discNumber: Number(s.discNumber || s.disc) || 1,
        };
      }),
    );
  }
  function dur(x) {
    if (typeof x === 'string' && x.indexOf(':') >= 0) return x;
    var n = Number(x || 0);
    return n ? Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0') : '';
  }
  function albumTrackOrder(t, index) {
    var disc = Number((t && t.discNumber) || 1) || 1,
      track = Number((t && (t.track || t.trackNumber || t.position)) || 0),
      source = Number(t && t.__sourceIndex);
    return {
      disc: disc,
      track: Number.isFinite(track) && track > 0 ? track : 0,
      index: Number.isFinite(source) ? source : index,
    };
  }
  function orderAlbumTracks(items) {
    return (items || [])
      .map(function (t, index) {
        return Object.assign({ __sourceIndex: index }, t);
      })
      .sort(function (a, b) {
        var x = albumTrackOrder(a, a.__sourceIndex),
          y = albumTrackOrder(b, b.__sourceIndex);
        if (x.disc !== y.disc) return x.disc - y.disc;
        if (x.track && y.track && x.track !== y.track) return x.track - y.track;
        if (x.track !== y.track) return x.track ? -1 : 1;
        return x.index - y.index;
      });
  }
  function albumTrackLabel(t, index, all) {
    var order = albumTrackOrder(t, index),
      multiDisc = (all || []).some(function (item) {
        return albumTrackOrder(item, 0).disc > 1;
      });
    return order.track
      ? multiDisc
        ? order.disc + '.' + order.track
        : String(order.track)
      : String(index + 1);
  }
  async function openAlbum(a) {
    if (!a) return;
    var token = ++albumToken,
      d = $('albumDetail');
    d.hidden = false;
    $('albumGrid').hidden = true;
    $('albumCollections').hidden = true;
    d.innerHTML =
      '<button type="button" data-album-back>← Volver</button><p class="muted">Cargando canciones…</p>';
    var tracks = await getAlbumTracks(a);
    if (token !== albumToken) return;
    var u = cover(a),
      pic = u
        ? '<img class="mediaCover" alt="" src="' + esc(u) + '">'
        : '<div class="mediaCover mediaCoverPlaceholder">♫</div>';
    var rows = tracks
      .map(function (t, i) {
        var s = matchSong(t);
        return (
          '<div class="albumTrackRow"><span class="albumTrackNumber">' +
          esc(albumTrackLabel(t, i, tracks)) +
          '</span><div class="trackText"><strong>' +
          esc(t.title || 'Canción') +
          '</strong><small>' +
          esc(t.artist || a.artist || '') +
          ' · ' +
          dur(t.duration) +
          '</small></div>' +
          (s
            ? '<span class="libraryBadge">En tu biblioteca</span>'
            : '<span class="muted">No está en biblioteca local</span>') +
          '<button type="button" data-album-song="' +
          i +
          '">▶</button></div>'
        );
      })
      .join('');
    d.innerHTML =
      '<button type="button" data-album-back>← Volver</button><div class="albumDetailHeader">' +
      pic +
      '<div><h3>' +
      esc(a.name || 'Álbum') +
      '</h3><p>' +
      esc(a.artist || '') +
      ' · ' +
      tracks.length +
      ' canciones</p><button type="button" class="primary" data-album-play-all>▶ Reproducir álbum</button></div></div><div class="albumTrackList">' +
      (rows || '<p class="muted">No hay canciones visibles.</p>') +
      '</div>';
    d.onclick = function (e) {
      if (e.target.closest('[data-album-back]')) {
        d.hidden = true;
        $('albumGrid').hidden = false;
        $('albumCollections').hidden = false;
        searchViews();
        return;
      }
      var b = e.target.closest('[data-album-song]');
      if (b) {
        playAlbumTracks(tracks, Number(b.dataset.albumSong), true);
      }
      if (e.target.closest('[data-album-play-all]')) playAlbumTracks(tracks, 0);
    };
  }
  function playAlbumTracks(tracks, index, requireSelected) {
    if (!player || !tracks[index]) return;
    if (player.playTracks && tracks.every(function (track) { return !!track.id; }))
      return player.playTracks(tracks, index, { shuffle: false });
    var keys = tracks.map(function (track) {
      var song = matchSong(track);
      return track.catalogKey || (song && song.key);
    });
    if (player.playCatalogKeys && player.playCatalogKeys(keys, index, { shuffle: false, requireSelected: requireSelected }))
      return;
    if (tracks[index].id && player.playTracks) player.playTracks(tracks, index, { shuffle: false });
  }
  async function playAlbum(a) {
    playAlbumTracks(await getAlbumTracks(a), 0);
  }
  function artistCreditParts(value) {
    var raw = String(value || '').trim();
    if (!raw) return [];
    return raw
      .split(/\s*(?:,|;|&|\||\/)\s*|\s+(?:x|y|feat\.?|ft\.?|featuring|con)\s+/i)
      .map(function (x) {
        return x.trim();
      })
      .filter(Boolean);
  }
  function primaryArtistForSong(song, all) {
    var raw = String((song && song.artist) || '').trim(),
      parts = artistCreditParts(raw);
    if (!parts.length) return raw;
    all = all || songs();
    var album = norm((song && song.album) || '');
    if (parts.length > 1 && album) {
      for (var i = 0; i < all.length; i++) {
        var other = all[i];
        if (!other.artist || norm(other.album || '') !== album) continue;
        var otherParts = artistCreditParts(other.artist);
        if (otherParts.length !== 1) continue;
        var candidate = otherParts[0];
        if (
          parts.some(function (part) {
            return norm(part) === norm(candidate);
          })
        )
          return candidate;
      }
    }
    return parts[0];
  }
  function artistList() {
    var all = songs(),
      m = new Map();
    all.forEach(function (s) {
      if (!s.artist) return;
      var name = primaryArtistForSong(s, all),
        k = norm(name),
        a = m.get(k);
      if (!a) {
        a = { name: name, count: 0, cover: s.artwork || '', albums: new Set() };
        m.set(k, a);
      }
      a.count++;
      if (s.album) a.albums.add(s.album);
      if (!a.cover && s.artwork) a.cover = s.artwork;
    });
    return Array.from(m.values())
      .map(function (a) {
        a.albumCount = a.albums.size;
        return a;
      })
      .sort(function (a, b) {
        return a.name.localeCompare(b.name, 'es', { sensitivity: 'base' });
      });
  }
  function renderArtists() {
    var a = artistList();
    $('artistBrowseStatus').textContent = a.length + ' artistas en tu biblioteca';
    drawArtists(
      a.filter(function (x) {
        var q = norm($('query') && $('query').value);
        return !q || norm(x.name).indexOf(q) >= 0;
      }),
    );
  }
  function drawArtists(items) {
    var g = $('artistGrid');
    if (!g) return;
    if (!items.length) {
      g.innerHTML = '<p class="muted">No hay artistas para mostrar.</p>';
      return;
    }
    g.innerHTML = items
      .map(function (a) {
        var u = a.cover && /^https?:|^data:/i.test(a.cover) ? a.cover : '',
          pic = u
            ? '<img class="mediaCover" alt="" src="' + esc(u) + '">'
            : '<div class="mediaCover mediaCoverPlaceholder">♫</div>';
        return (
          '<article class="mediaCard"><button type="button" data-artist-open="' +
          esc(a.name) +
          '" style="display:block;width:100%;padding:0;border:0;background:transparent;color:inherit;text-align:left">' +
          pic +
          '<h3>' +
          esc(a.name) +
          '</h3><p>' +
          a.count +
          ' canciones · ' +
          a.albumCount +
          ' álbumes</p></button><div class="cardActions"><button type="button" data-artist-play="' +
          esc(a.name) +
          '">▶ Reproducir</button></div></article>'
        );
      })
      .join('');
    g.onclick = function (e) {
      var b = e.target.closest('[data-artist-open]'),
        p = e.target.closest('[data-artist-play]');
      if (b && typeof window.openArtistInfo === 'function') window.openArtistInfo(b.dataset.artistOpen);
      if (p && player.playCatalogKeys) {
        var all = songs(),
          keys = all
            .filter(function (s) {
              return norm(primaryArtistForSong(s, all)) === norm(p.dataset.artistPlay);
            })
            .map(function (s) {
              return s.key;
            });
        player.playCatalogKeys(keys, 0);
      }
    };
  }
  function songGenre(song) {
    var name = String((song && song.genre) || '').trim();
    return !name || name === '0' || name === '—' ? 'Desgeneradas' : name;
  }
  function genreList() {
    var groups = new Map();
    songs().forEach(function (song) {
      var name = songGenre(song),
        key = name === 'Desgeneradas' ? '__desgeneradas__' : norm(name),
        genre = groups.get(key);
      if (!genre) {
        genre = {
          name: name,
          keys: [],
          cover: song.artwork || song.navidromeCoverArt || '',
          albums: new Set(),
        };
        groups.set(key, genre);
      }
      genre.keys.push(String(song.key));
      if (song.album && String(song.album).trim() !== '—')
        genre.albums.add(norm(song.artist) + '|' + norm(song.album));
      if (!genre.cover && (song.artwork || song.navidromeCoverArt))
        genre.cover = song.artwork || song.navidromeCoverArt;
    });
    return Array.from(groups.values())
      .map(function (genre) {
        genre.count = genre.keys.length;
        genre.albumCount = genre.albums.size;
        return genre;
      })
      .sort(function (a, b) {
        if (a.name === 'Desgeneradas') return 1;
        if (b.name === 'Desgeneradas') return -1;
        return a.name.localeCompare(b.name, 'es', { sensitivity: 'base' });
      });
  }
  function renderGenres() {
    var items = genreList(),
      status = $('genreBrowseStatus');
    if (status) status.textContent = items.length + ' géneros · ' + songs().length + ' canciones';
    var q = norm($('query') && $('query').value);
    drawGenres(
      items.filter(function (genre) {
        return !q || norm(genre.name).indexOf(q) >= 0;
      }),
    );
  }
  function drawGenres(items) {
    var grid = $('genreGrid');
    if (!grid) return;
    if (!items.length) {
      grid.innerHTML = '<p class="muted">No hay géneros que coincidan con la búsqueda.</p>';
      return;
    }
    grid.innerHTML = items
      .map(function (genre) {
        var u = cover({ coverArt: genre.cover }),
          pic = u
            ? '<img class="mediaCover" loading="lazy" alt="" src="' + esc(u) + '">'
            : '<div class="mediaCover mediaCoverPlaceholder">♫</div>';
        return (
          '<article class="mediaCard">' +
          pic +
          '<h3>' +
          esc(genre.name) +
          '</h3><p>' +
          genre.count +
          ' canciones · ' +
          genre.albumCount +
          ' álbumes</p><div class="cardActions"><button type="button" data-genre-open="' +
          esc(genre.name) +
          '">Ver género</button><button type="button" class="primary" data-genre-play="' +
          esc(genre.name) +
          '">▶ Reproducir</button></div></article>'
        );
      })
      .join('');
    grid.onclick = function (e) {
      var open = e.target.closest('[data-genre-open]'),
        play = e.target.closest('[data-genre-play]');
      if (open) openGenre(open.dataset.genreOpen);
      if (play) playGenre(play.dataset.genrePlay, 0);
    };
  }
  function genreSongs(name) {
    return songs().filter(function (song) {
      return name === 'Desgeneradas'
        ? songGenre(song) === 'Desgeneradas'
        : norm(songGenre(song)) === norm(name);
    });
  }
  function playGenre(name, index) {
    var keys = genreSongs(name).map(function (song) {
      return String(song.key);
    });
    if (keys.length && player && player.playCatalogKeys)
      player.playCatalogKeys(keys, Math.max(0, Number(index) || 0));
  }
  function openGenre(name) {
    var tracks = genreSongs(name),
      detail = $('genreDetail'),
      grid = $('genreGrid');
    if (!detail || !grid) return;
    grid.hidden = true;
    detail.hidden = false;
    var first = tracks[0] || {},
      u = cover({ coverArt: first.artwork || first.navidromeCoverArt || '' }),
      pic = u
        ? '<img class="mediaCover" alt="" src="' + esc(u) + '">'
        : '<div class="mediaCover mediaCoverPlaceholder">♫</div>',
      rows = tracks
        .map(function (song, index) {
          return (
            '<div class="albumTrackRow"><span class="albumTrackNumber">' +
            (index + 1) +
            '</span><div class="trackText"><strong>' +
            esc(song.title || 'Canción') +
            '</strong><small>' +
            esc(
              [song.artist, song.album]
                .filter(function (value) {
                  return value && String(value) !== '—';
                })
                .join(' · '),
            ) +
            '</small></div><span class="muted">' +
            dur(song.duration) +
            '</span><button type="button" data-genre-song="' +
            index +
            '" aria-label="Reproducir ' +
            esc(song.title || 'canción') +
            '">▶</button></div>'
          );
        })
        .join('');
    detail.innerHTML =
      '<button type="button" data-genre-back>← Volver</button><div class="albumDetailHeader">' +
      pic +
      '<div><h3>' +
      esc(name) +
      '</h3><p>' +
      tracks.length +
      ' canciones</p><button type="button" class="primary" data-genre-play-all>▶ Reproducir género</button></div></div><div class="albumTrackList">' +
      (rows || '<p class="muted">Este género no tiene canciones.</p>') +
      '</div>';
    detail.onclick = function (e) {
      if (e.target.closest('[data-genre-back]')) {
        detail.hidden = true;
        grid.hidden = false;
        renderGenres();
        return;
      }
      var songButton = e.target.closest('[data-genre-song]');
      if (songButton) {
        playGenre(name, Number(songButton.dataset.genreSong));
        return;
      }
      if (e.target.closest('[data-genre-play-all]')) playGenre(name, 0);
    };
  }
  function songYear(song) {
    var raw =
        song &&
        (song.year || song.releaseYear || song.albumYear || String(song.releaseDate || '').slice(0, 4)),
      year = String(raw || '').match(/(?:19|20)\d{2}/);
    return year ? year[0] : 'Sin año';
  }
  function yearSongs(name) {
    return songs()
      .filter(function (song) {
        return songYear(song) === name;
      })
      .sort(function (a, b) {
        return String(a.title || '').localeCompare(String(b.title || ''), 'es', { sensitivity: 'base' });
      });
  }
  function yearList() {
    var groups = new Map();
    songs().forEach(function (song) {
      var name = songYear(song),
        year = groups.get(name);
      if (!year) {
        year = { name: name, keys: [], cover: song.artwork || song.navidromeCoverArt || '' };
        groups.set(name, year);
      }
      year.keys.push(String(song.key));
      if (!year.cover && (song.artwork || song.navidromeCoverArt))
        year.cover = song.artwork || song.navidromeCoverArt;
    });
    return Array.from(groups.values())
      .map(function (year) {
        year.count = year.keys.length;
        return year;
      })
      .sort(function (a, b) {
        if (a.name === 'Sin año') return 1;
        if (b.name === 'Sin año') return -1;
        return Number(b.name) - Number(a.name);
      });
  }
  function renderYears() {
    var items = yearList(),
      status = $('yearBrowseStatus');
    if (status) status.textContent = items.length + ' años · ' + songs().length + ' canciones';
    var q = norm($('query') && $('query').value);
    drawYears(
      items.filter(function (year) {
        return !q || norm(year.name).indexOf(q) >= 0;
      }),
    );
  }
  function drawYears(items) {
    var grid = $('yearGrid');
    if (!grid) return;
    if (!items.length) {
      grid.innerHTML = '<p class="muted">No hay años que coincidan con la búsqueda.</p>';
      return;
    }
    grid.innerHTML = items
      .map(function (year) {
        var raw = String(year.cover || ''),
          u = /^(https?:|data:)/i.test(raw) ? raw : '',
          pic = u
            ? '<img class="mediaCover" loading="lazy" alt="" src="' + esc(u) + '">'
            : '<div class="mediaCover mediaCoverPlaceholder">♫</div>';
        return (
          '<article class="mediaCard">' +
          pic +
          '<h3>' +
          esc(year.name) +
          '</h3><p>' +
          year.count +
          ' canciones</p><div class="cardActions"><button type="button" data-year-open="' +
          esc(year.name) +
          '">Ver año</button><button type="button" class="primary" data-year-play="' +
          esc(year.name) +
          '">▶ Reproducir</button></div></article>'
        );
      })
      .join('');
    grid.onclick = function (e) {
      var open = e.target.closest('[data-year-open]'),
        play = e.target.closest('[data-year-play]');
      if (open) openYear(open.dataset.yearOpen);
      if (play) playYear(play.dataset.yearPlay, 0);
    };
  }
  function playYear(name, index) {
    var keys = yearSongs(name).map(function (song) {
      return String(song.key);
    });
    if (keys.length && player && player.playCatalogKeys)
      player.playCatalogKeys(keys, Math.max(0, Number(index) || 0));
  }
  function openYear(name) {
    var tracks = yearSongs(name),
      detail = $('yearDetail'),
      grid = $('yearGrid');
    if (!detail || !grid) return;
    grid.hidden = true;
    detail.hidden = false;
    var first = tracks[0] || {},
      u = cover({ coverArt: first.artwork || first.navidromeCoverArt || '' }),
      pic = u
        ? '<img class="mediaCover" alt="" src="' + esc(u) + '">'
        : '<div class="mediaCover mediaCoverPlaceholder">♫</div>',
      rows = tracks
        .map(function (song, index) {
          return (
            '<div class="albumTrackRow"><span class="albumTrackNumber">' +
            (index + 1) +
            '</span><div class="trackText"><strong>' +
            esc(song.title || 'Canción') +
            '</strong><small>' +
            esc(
              [song.artist, song.album]
                .filter(function (value) {
                  return value && String(value) !== '—';
                })
                .join(' · '),
            ) +
            '</small></div><span class="muted">' +
            dur(song.duration) +
            '</span><button type="button" data-year-song="' +
            index +
            '" aria-label="Reproducir ' +
            esc(song.title || 'canción') +
            '">▶</button></div>'
          );
        })
        .join('');
    detail.innerHTML =
      '<button type="button" data-year-back>← Volver</button><div class="albumDetailHeader">' +
      pic +
      '<div><h3>' +
      esc(name) +
      '</h3><p>' +
      tracks.length +
      ' canciones</p><button type="button" class="primary" data-year-play-all>▶ Reproducir año</button></div></div><div class="albumTrackList">' +
      (rows || '<p class="muted">Este año no tiene canciones.</p>') +
      '</div>';
    detail.onclick = function (e) {
      if (e.target.closest('[data-year-back]')) {
        detail.hidden = true;
        grid.hidden = false;
        renderYears();
        return;
      }
      var songButton = e.target.closest('[data-year-song]');
      if (songButton) {
        playYear(name, Number(songButton.dataset.yearSong));
        return;
      }
      if (e.target.closest('[data-year-play-all]')) playYear(name, 0);
    };
  }
  function songCollectionType(mode) {
    return { newest: 'newest', recent: 'recent', frequent: 'frequent', top: 'highest' }[mode];
  }
  function songCollectionSort(mode) {
    return { newest: 'addedAt', recent: 'lastPlayedAt', frequent: 'playCount' }[mode] || '';
  }
  function enforceSongCollectionSort() {
    var key = songCollectionSort(songCollection);
    if (key) {
      window.sortBy = key;
      window.sortDir = -1;
    }
  }
  function setSongCollection(mode) {
    var previous = songCollection,
      previousSort = songCollectionSort(previous);
    songCollection = mode;
    collectionKeys = null;
    var key = songCollectionSort(mode);
    if (key) {
      window.sortBy = key;
      window.sortDir = -1;
    } else if (previousSort && window.sortBy === previousSort) {
      window.sortBy = '';
      window.sortDir = 1;
    }
    makeTabs($('songCollections'), songCats, songCollection, setSongCollection, 'songCollection');
    if (window.render) window.render();
    if (mode === 'favorites') loadTrackCollection(mode);
    else if (mode === 'recent') loadRecentPlays();
    else if (
      mode === 'newest' &&
      songs().some(function (s) {
        return (
          !(Number(s.addedAt) > 0) &&
          !(s.files || []).some(function (f) {
            return Number(f.lastModified) > 0;
          })
        );
      })
    )
      note('Para ordenar las canciones antiguas, actualiza la carpeta de música una vez.', true);
  }
  async function loadRecentPlays() {
    try {
      var response = await fetch('/api/play-history', { cache: 'no-store' });
      if (!response.ok) throw Error('HTTP ' + response.status);
      var data = await response.json(),
        all = songs(),
        byKey = new Map(),
        changed = false;
      all.forEach(function (s) {
        byKey.set(String(s.key), s);
      });
      (data.history || []).forEach(function (event) {
        var song = byKey.get(String(event.key || ''));
        if (!song && event.title) {
          var title = norm(event.title),
            artist = norm(event.artist);
          song = all.find(function (s) {
            return norm(s.title) === title && (!artist || norm(s.artist) === artist);
          });
        }
        if (!song) return;
        var time = typeof event.playedAt === 'number' ? event.playedAt : Date.parse(event.playedAt || '');
        if (Number.isFinite(time) && time > Number(song.lastPlayedAt || 0)) {
          song.lastPlayedAt = time;
          changed = true;
        }
      });
      if (changed && bridge && bridge.setCatalog) bridge.setCatalog(bridge.getCatalog());
      else applySongFilters();
      note('Historial de reproducciones actualizado.');
    } catch (e) {
      applySongFilters();
      note(
        'No se pudo cargar el historial del servidor; se muestran las reproducciones registradas en este navegador.',
        true,
      );
    }
  }
  async function loadTrackCollection(mode) {
    if (!player.isConnected()) {
      collectionKeys = new Set();
      note('Conecta Navidrome desde el botón Reproductor para consultar esta colección.', true);
      applySongFilters();
      return;
    }
    try {
      var d = await api(
          mode === 'favorites' ? 'getStarred2' : 'getRandomSongs',
          mode === 'favorites' ? {} : { size: 100 },
        ),
        ts =
          mode === 'favorites'
            ? arr(d.starred2 && d.starred2.song)
            : arr(d.randomSongs && d.randomSongs.song);
      collectionKeys = new Set(
        ts
          .map(function (t) {
            var s = matchSong(t);
            return s && String(s.key);
          })
          .filter(Boolean),
      );
      applySongFilters();
      note(ts.length + ' canciones cargadas desde Navidrome.');
    } catch (e) {
      collectionKeys = new Set();
      applySongFilters();
      note('No se pudo consultar Navidrome: ' + e.message, true);
    }
  }
  async function loadAlbumCollection(mode) {
    if (!player.isConnected()) {
      collectionKeys = new Set();
      note('Conecta Navidrome desde el botón Reproductor para consultar esta colección.', true);
      applySongFilters();
      return;
    }
    try {
      var d = await api('getAlbumList2', {
          type: songCollectionType(mode) || 'recent',
          size: 100,
          offset: 0,
        }),
        albums = arr(d.albumList2 && d.albumList2.album),
        keys = new Set();
      albums.forEach(function (a) {
        songs().forEach(function (s) {
          if (norm(s.album) === norm(a.name) && (!a.artist || norm(s.artist).indexOf(norm(a.artist)) >= 0))
            keys.add(String(s.key));
        });
      });
      collectionKeys = keys;
      applySongFilters();
      note(keys.size + ' canciones correspondientes a ' + albums.length + ' álbumes de Navidrome.');
    } catch (e) {
      collectionKeys = new Set();
      applySongFilters();
      note('No se pudo consultar Navidrome: ' + e.message, true);
    }
  }
  function fillSelect(id, values, label) {
    var n = $(id);
    if (!n) return;
    var old = n.value;
    n.innerHTML =
      '<option value="">' +
      label +
      '</option>' +
      values
        .map(function (x) {
          return '<option value="' + esc(x) + '">' + esc(x) + '</option>';
        })
        .join('');
    n.value = values.indexOf(old) >= 0 ? old : '';
  }
  function updateFilterOptions() {
    var all = songs(),
      genres = Array.from(
        new Set(
          all
            .map(function (s) {
              return s.genre;
            })
            .filter(Boolean),
        ),
      ).sort(),
      formats = Array.from(
        new Set(
          all.flatMap(function (s) {
            return (s.files || [])
              .map(function (f) {
                return String(f.ext || '').toUpperCase();
              })
              .filter(Boolean);
          }),
        ),
      ).sort();
    fillSelect('filterGenre', genres, 'Todos');
    fillSelect('filterFormat', formats, 'Todos');
  }
  function applySongFilters() {
    if (view !== 'songs' && view !== 'mtv') return;
    var base = (window.__songs && window.__songs.getBaseRows ? window.__songs.getBaseRows() : []) || [],
      genre = view === 'songs' && $('filterGenre') ? $('filterGenre').value : '',
      format = view === 'songs' && $('filterFormat') ? $('filterFormat').value : '',
      video = view === 'mtv' ? 'has' : '',
      lyric = view === 'songs' && $('filterLyrics') ? $('filterLyrics').value : '',
      year = view === 'songs' && $('filterYear') ? $('filterYear').value : '';
    var final = base.filter(function (s) {
      var ext = (s.files || []).map(function (f) {
          return String(f.ext || '').toUpperCase();
        }),
        state = window.videoState ? window.videoState(s) : '',
        hasLyric = window.hasLyricsInfo ? window.hasLyricsInfo(s) : false,
        y = String(s.year || s.releaseYear || s.albumYear || String(s.releaseDate || '').slice(0, 4) || ''),
        hasAddedDate =
          Number(s.addedAt) > 0 ||
          (s.files || []).some(function (f) {
            return Number(f.lastModified) > 0;
          }),
        hasPlayedDate = Number(s.lastPlayedAt) > 0;
      return (
        (view === 'mtv' || !collectionKeys || collectionKeys.has(String(s.key))) &&
        (!genre || s.genre === genre) &&
        (!format || ext.indexOf(format) >= 0) &&
        (!video ||
          (video === 'has'
            ? state === 'En biblioteca'
            : video === 'pending'
              ? state === 'Pendiente'
              : state === 'No disponible')) &&
        (!lyric || (lyric === 'yes' ? hasLyric : !hasLyric)) &&
        (!year || y === year) &&
        (view === 'mtv' || songCollection !== 'newest' || hasAddedDate) &&
        (view === 'mtv' || songCollection !== 'recent' || hasPlayedDate)
      );
    });
    if (window.__songs && window.__songs.setFinalRows) window.__songs.setFinalRows(final);
    var shown = $('shown'),
      songStatus = $('songViewStatus'),
      total = final.length,
      shownCount = window.__songs && window.__songs.getShownCount ? window.__songs.getShownCount() : total;
    if (shown && total) {
      if (view === 'mtv')
        shown.textContent = 'Mostrando ' + shownCount + ' canciones con videoclip confirmado';
      else if (songCollection === 'newest' && !total)
        shown.textContent = 'Sin fechas de alta. Actualiza la carpeta de música una vez.';
    }
    if (songStatus)
      songStatus.textContent =
        view === 'mtv' ? total + ' canciones con videoclip confirmado' : total + ' canciones';
    decorateSongActions();
  }
  async function loadStarred() {
    if (!player || !player.isConnected || !player.isConnected()) return;
    try {
      var d = await api('getStarred2', {}),
        ts = arr(d.starred2 && d.starred2.song);
      starredKeys = new Set(
        ts
          .map(function (t) {
            var s = matchSong(t);
            return s && String(s.key);
          })
          .filter(Boolean),
      );
      if (songCollection === 'favorites') applySongFilters();
      else decorateSongActions();
    } catch (e) {}
  }
  function syncPlayerFavorite() {
    var info = player && player.currentTrackInfo ? player.currentTrackInfo() : null;
    if (info && info.key && player.setCurrentFavoriteVisual)
      player.setCurrentFavoriteVisual(info.key, starredKeys.has(String(info.key)));
  }
  function decorateSongActions() {
    var songMap = mapSongs();
    document.querySelectorAll('#list .track[data-song-key]').forEach(function (row) {
      var c = row.querySelector('.titleCell');
      if (!c) return;
      var k = String(row.dataset.songKey),
        play = c.querySelector('.nd-row-play'),
        song = songMap.get(k),
        excluded = !!(song && song.excludeFromTaste);
      if (!play) {
        play = document.createElement('button');
        play.type = 'button';
        play.className = 'nd-row-play';
        play.textContent = '▶';
        c.insertBefore(play, c.firstChild);
      }
      play.dataset.songKey = k;
      play.setAttribute('aria-label', 'Reproducir canción');
      play.title = 'Reproducir canción';
      play.onclick = function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (player && player.playCatalogSong) player.playCatalogSong(k);
        else note('El reproductor no está disponible.', true);
      };
      var wrap = c.querySelector('.libraryRowActions');
      if (!wrap) {
        wrap = document.createElement('div');
        wrap.className = 'libraryRowActions';
        c.appendChild(wrap);
      }
      var star = starredKeys.has(k),
        starLabel = star ? 'Quitar de favoritos' : 'Añadir a favoritos',
        tasteLabel = excluded ? 'Incluir en Shuffle y DJ' : 'Excluir de Shuffle y DJ';
      wrap.innerHTML =
        '<button type="button" class="iconAction ' +
        (star ? 'is-starred' : '') +
        '" data-song-action="star" data-song-key="' +
        esc(k) +
        '" aria-label="' +
        starLabel +
        '" aria-pressed="' +
        String(star) +
        '" title="' +
        starLabel +
        '">' +
        (star ? '♥' : '♡') +
        '</button><button type="button" class="iconAction" data-song-action="playlist" data-song-key="' +
        esc(k) +
        '" aria-label="Añadir a playlist" title="Añadir a playlist">＋</button><button type="button" class="iconAction" data-song-action="share" data-song-key="' +
        esc(k) +
        '" aria-label="Compartir canción" title="Compartir canción">↗</button><button type="button" class="iconAction" data-song-action="next" data-song-key="' +
        esc(k) +
        '" aria-label="Reproducir a continuación" title="Reproducir a continuación">⤷</button><button type="button" class="iconAction ' +
        (excluded ? 'is-excluded' : '') +
        '" data-song-action="taste" data-song-key="' +
        esc(k) +
        '" aria-label="' +
        tasteLabel +
        '" aria-pressed="' +
        String(excluded) +
        '" title="' +
        tasteLabel +
        '">⊘</button>';
    });
    syncPlayerFavorite();
  }
  function ensurePlaylistMembershipDialog() {
    if (playlistMembershipDialog) return playlistMembershipDialog;
    var dialog = document.createElement('dialog');
    dialog.id = 'songPlaylistMembershipDialog';
    dialog.className = 'songPlaylistMembershipDialog';
    var heading = document.createElement('h3');
    heading.id = 'songPlaylistMembershipTitle';
    var list = document.createElement('div');
    list.id = 'songPlaylistMembershipList';
    list.className = 'songPlaylistMembershipList';
    var actions = document.createElement('div');
    actions.className = 'songPlaylistMembershipActions';
    var close = document.createElement('button');
    close.type = 'button';
    close.textContent = 'Cerrar';
    close.addEventListener('click', function () {
      dialog.close();
    });
    actions.appendChild(close);
    dialog.append(heading, list, actions);
    dialog.addEventListener('click', function (event) {
      if (event.target === dialog) dialog.close();
    });
    document.body.appendChild(dialog);
    playlistMembershipDialog = dialog;
    return dialog;
  }
  async function showSongPlaylists(key, button) {
    if (!player || !player.isConnected || !player.isConnected()) {
      note('Conecta con Navidrome para consultar las playlists.', true);
      return;
    }
    var song = songs().find(function (item) {
        return String(item.key) === String(key);
      }),
      dialog = ensurePlaylistMembershipDialog(),
      heading = dialog.querySelector('#songPlaylistMembershipTitle'),
      list = dialog.querySelector('#songPlaylistMembershipList');
    heading.textContent = 'Playlists de ' + ((song && song.title) || 'esta canción');
    list.textContent = 'Consultando playlists…';
    if (!dialog.open) dialog.showModal();
    if (button) button.disabled = true;
    try {
      var track = await player.resolveCatalogTrack(key),
        trackId = String((track && track.id) || '');
      if (!trackId) throw Error('No se pudo identificar la canción en Navidrome.');
      var response = await api('getPlaylists', {}),
        playlists = arr(response.playlists && response.playlists.playlist).filter(function (item) {
          return item && item.id;
        }),
        memberships = [],
        failed = 0,
        cursor = 0;
      async function worker() {
        while (cursor < playlists.length) {
          var index = cursor++,
            playlist = playlists[index];
          try {
            var result = await api('getPlaylist', { id: playlist.id }),
              detail = result.playlist || {},
              entries = arr(detail.entry || detail.song);
            if (
              entries.some(function (entry) {
                return String(entry.id || '') === trackId;
              })
            )
              memberships.push(String(detail.name || playlist.name || ''));
          } catch (_) {
            failed++;
          }
        }
      }
      await Promise.all(Array.from({ length: Math.min(4, playlists.length) }, worker));
      memberships.sort(function (a, b) {
        return a.localeCompare(b, 'es', { sensitivity: 'base' });
      });
      list.textContent = '';
      if (memberships.length) {
        memberships.forEach(function (name) {
          var row = document.createElement('div');
          row.className = 'songPlaylistMembershipItem';
          row.textContent = '♫  ' + name;
          list.appendChild(row);
        });
      } else {
        var empty = document.createElement('p');
        empty.className = 'muted';
        empty.textContent = failed
          ? 'No se pudo verificar la pertenencia a todas las playlists.'
          : 'Esta canción no está en ninguna playlist de Navidrome.';
        list.appendChild(empty);
      }
      if (failed) {
        var warning = document.createElement('small');
        warning.className = 'muted';
        warning.textContent = 'No se pudieron revisar ' + failed + ' playlist(s).';
        list.appendChild(warning);
      }
    } catch (error) {
      list.textContent = 'No se pudieron consultar las playlists: ' + String(error.message || error);
    } finally {
      if (button) button.disabled = false;
    }
  }
  async function loadPlaylists() {
    if (!player || !player.isConnected || !player.isConnected()) {
      $('playlistList').innerHTML =
        '<p class="muted">Conecta con Navidrome desde el botón Reproductor para ver las playlists.</p>';
      return;
    }
    try {
      var d = await api('getPlaylists', {});
      drawPlaylists(arr(d.playlists && d.playlists.playlist));
    } catch (e) {
      $('playlistList').innerHTML = '<p class="muted">Error: ' + esc(e.message) + '</p>';
    }
  }
  function drawPlaylists(items) {
    var n = $('playlistList');
    if (!items.length) {
      selectedPlaylistId = '';
      n.innerHTML = '<p class="muted">Todavía no hay playlists.</p>';
      $('playlistDetail').innerHTML = '<p class="muted">Crea una playlist para organizar tus canciones.</p>';
      return;
    }
    if (
      !items.some(function (p) {
        return String(p.id) === String(selectedPlaylistId);
      })
    )
      selectedPlaylistId = String(items[0].id);
    n.innerHTML = items
      .map(function (p) {
        return (
          '<button type="button" class="playlistPick' +
          (String(p.id) === String(selectedPlaylistId) ? ' active' : '') +
          '" data-playlist-id="' +
          esc(p.id) +
          '">' +
          esc(p.name || 'Playlist') +
          ' <small>(' +
          Number(p.songCount || 0) +
          ')</small></button>'
        );
      })
      .join('');
    n.onclick = function (e) {
      var b = e.target.closest('[data-playlist-id]');
      if (!b) return;
      selectedPlaylistId = b.dataset.playlistId;
      drawPlaylists(items);
    };
    loadPlaylist(selectedPlaylistId);
  }
  async function loadPlaylist(id) {
    selectedPlaylistId = String(id);
    $('playlistDetail').innerHTML = '<p class="muted">Cargando playlist…</p>';
    try {
      var d = await api('getPlaylist', { id: id }),
        p = d.playlist || {},
        ts = arr(p.entry || p.song),
        rows = ts
          .map(function (t, i) {
            return (
              '<div class="playlistTrack" data-playlist-index="' +
              i +
              '"><span class="playlistPosition">' +
              (i + 1) +
              '</span><div class="trackText"><strong>' +
              esc(t.title || 'Canción') +
              '</strong><small>' +
              esc([t.artist, t.album].filter(Boolean).join(' · ')) +
              '</small></div><span class="playlistDuration">' +
              dur(t.duration) +
              '</span><div class="playlistTrackActions"><button type="button" data-play-playlist-song="' +
              i +
              '" title="Reproducir" aria-label="Reproducir ' +
              esc(t.title || 'canción') +
              '">▶</button><button type="button" data-playlist-up="' +
              i +
              '" title="Subir canción" aria-label="Subir canción" ' +
              (i === 0 ? 'disabled' : '') +
              '>↑</button><button type="button" data-playlist-down="' +
              i +
              '" title="Bajar canción" aria-label="Bajar canción" ' +
              (i === ts.length - 1 ? 'disabled' : '') +
              '>↓</button><button type="button" class="dangerAction" data-playlist-remove="' +
              i +
              '" title="Eliminar de la playlist" aria-label="Eliminar de la playlist">×</button></div></div>'
            );
          })
          .join('');
      $('playlistDetail').innerHTML =
        '<div class="playlistDetailHeading"><div><h3>' +
        esc(p.name || 'Playlist') +
        '</h3><small>' +
        ts.length +
        ' tema(s) · los cambios se guardan en Navidrome</small></div><div class="playlistHeadingActions"><button type="button" class="primary" data-play-playlist>▶ Reproducir</button><button type="button" data-rename-playlist>Renombrar</button><button type="button" class="dangerAction" data-delete-playlist>Eliminar</button></div></div><div class="playlistTracks">' +
        (rows || '<p class="muted">Esta playlist no tiene canciones.</p>') +
        '</div>';
      $('playlistDetail').onclick = async function (e) {
        var play = e.target.closest('[data-play-playlist-song]');
        if (play && player.playTracks) {
          player.playTracks(ts, Number(play.dataset.playPlaylistSong));
          return;
        }
        if (e.target.closest('[data-play-playlist]') && player.playTracks) {
          player.playTracks(ts, 0);
          return;
        }
        var rename = e.target.closest('[data-rename-playlist]');
        if (rename) {
          var name = window.prompt('Nuevo nombre de la playlist:', p.name || 'Playlist');
          if (name === null) return;
          name = name.trim();
          if (!name) {
            note('El nombre no puede estar vacío.', true);
            return;
          }
          try {
            await player.renamePlaylist(id, name);
            note('Playlist renombrada.');
            await loadPlaylists();
          } catch (error) {
            note('No se pudo renombrar: ' + error.message, true);
          }
          return;
        }
        var remove = e.target.closest('[data-playlist-remove]');
        if (remove) {
          var removeIndex = Number(remove.dataset.playlistRemove),
            track = ts[removeIndex];
          if (!track || !window.confirm('¿Quitar «' + (track.title || 'esta canción') + '» de la playlist?'))
            return;
          try {
            await player.removePlaylistTrack(id, removeIndex);
            note('Canción eliminada de la playlist.');
            await loadPlaylists();
          } catch (error) {
            note('No se pudo eliminar la canción: ' + error.message, true);
          }
          return;
        }
        var up = e.target.closest('[data-playlist-up]'),
          down = e.target.closest('[data-playlist-down]');
        if (up || down) {
          var from = Number((up || down).dataset[up ? 'playlistUp' : 'playlistDown']),
            to = from + (up ? -1 : 1),
            ordered = ts.map(function (t) {
              return String(t.id || '');
            });
          if (
            to < 0 ||
            to >= ordered.length ||
            ordered.some(function (trackId) {
              return !trackId;
            })
          ) {
            note('No se pudo identificar el orden completo de esta playlist.', true);
            return;
          }
          var moved = ordered.splice(from, 1)[0];
          ordered.splice(to, 0, moved);
          try {
            await player.reorderPlaylist(id, ordered);
            note('Orden de la playlist actualizado.');
            await loadPlaylist(id);
          } catch (error) {
            note('No se pudo cambiar el orden: ' + error.message, true);
          }
          return;
        }
        if (e.target.closest('[data-delete-playlist]')) {
          if (
            !window.confirm(
              '¿Eliminar definitivamente la playlist «' +
                (p.name || 'Playlist') +
                '»? Las canciones originales no se eliminarán.',
            )
          )
            return;
          try {
            await player.deletePlaylist(id);
            selectedPlaylistId = '';
            note('Playlist eliminada.');
            await loadPlaylists();
          } catch (error) {
            note('No se pudo eliminar la playlist: ' + error.message, true);
          }
        }
      };
    } catch (e) {
      $('playlistDetail').innerHTML =
        '<p class="muted">No se pudo abrir la playlist: ' + esc(e.message) + '</p>';
    }
  }
  async function openPlaylistPicker() {
    var s = $('playlistPickerSelect');
    s.innerHTML = '';
    try {
      var d = await api('getPlaylists', {}),
        items = arr(d.playlists && d.playlists.playlist);
      items.forEach(function (p) {
        var o = document.createElement('option');
        o.value = p.id;
        o.textContent = p.name;
        s.appendChild(o);
      });
      if (!items.length) throw Error('Crea primero una playlist.');
      $('playlistPickerDialog').showModal();
    } catch (e) {
      note(e.message, true);
    }
  }
  async function makeShare(key) {
    try {
      var t = await player.resolveCatalogTrack(key),
        d = await api('createShare', { id: t.id }),
        x = arr(d.shares && d.shares.share)[0] || {};
      if (x.url && navigator.clipboard) await navigator.clipboard.writeText(x.url);
      note(x.url ? 'Enlace creado y copiado.' : 'Enlace creado; está disponible en Compartidos.');
      setView('shares');
    } catch (e) {
      note('No se pudo crear el enlace: ' + e.message, true);
    }
  }
  function renderRadios() {
    var box = $('radioList');
    if (!box) return;
    var q = norm($('query') && $('query').value),
      items = radios
        .map(function (r, i) {
          return { radio: r, index: i };
        })
        .filter(function (x) {
          return !q || norm((x.radio.name || '') + ' ' + (x.radio.homePageUrl || '')).indexOf(q) >= 0;
        });
    if (!items.length) {
      box.innerHTML = radios.length
        ? '<p class="muted">No hay radios que coincidan con la búsqueda.</p>'
        : '<p class="muted">Todavía no hay radios. Añade una emisora para empezar.</p>';
      return;
    }
    box.innerHTML = items
      .map(function (x) {
        var r = x.radio,
          i = x.index,
          home = r.homePageUrl
            ? '<a href="' + esc(r.homePageUrl) + '" target="_blank" rel="noopener">Página de la emisora</a>'
            : '';
        return (
          '<article class="radioCard"><h3>' +
          esc(r.name || 'Radio') +
          '</h3><p>' +
          esc(r.homePageUrl || 'Emisora de Internet') +
          '</p>' +
          home +
          '<div class="cardActions"><button type="button" class="primary" data-radio-play="' +
          i +
          '">▶ Escuchar</button><button type="button" data-radio-edit="' +
          i +
          '">Editar</button><button type="button" data-radio-delete="' +
          i +
          '">Eliminar</button></div></article>'
        );
      })
      .join('');
    box.onclick = function (e) {
      var play = e.target.closest('[data-radio-play]'),
        edit = e.target.closest('[data-radio-edit]'),
        del = e.target.closest('[data-radio-delete]');
      if (play) {
        if (player && player.playRadio) player.playRadio(radios[Number(play.dataset.radioPlay)]);
        return;
      }
      if (edit) {
        editRadio(radios[Number(edit.dataset.radioEdit)]);
        return;
      }
      if (del) {
        var station = radios[Number(del.dataset.radioDelete)];
        if (!station || !station.id) return;
        if (!window.confirm('¿Eliminar la radio «' + (station.name || 'Radio') + '» de Navidrome?')) return;
        api('deleteInternetRadioStation', { id: station.id })
          .then(function () {
            note('Radio eliminada de Navidrome.');
            loadRadios();
          })
          .catch(function (err) {
            note('No se pudo eliminar la radio: ' + err.message, true);
          });
      }
    };
  }
  async function loadRadios() {
    if (!player || !player.isConnected || !player.isConnected()) {
      $('radioList').innerHTML = '<p class="muted">Conecta con Navidrome para administrar tus radios.</p>';
      return;
    }
    try {
      var d = await api('getInternetRadioStations', {});
      radios = arr(d.internetRadioStations && d.internetRadioStations.internetRadioStation);
      renderRadios();
    } catch (e) {
      $('radioList').innerHTML =
        '<p class="muted">No se pudieron cargar emisoras: ' + esc(e.message) + '</p>';
    }
  }
  function editRadio(station) {
    radioEditingId = station && station.id ? String(station.id) : '';
    $('radioFormTitle').textContent = radioEditingId ? 'Editar radio' : 'Nueva radio';
    $('radioNameInput').value = (station && station.name) || '';
    $('radioStreamInput').value = (station && station.streamUrl) || '';
    $('radioHomeInput').value = (station && station.homePageUrl) || '';
    $('radioFormDialog').showModal();
  }
  async function saveRadio() {
    var name = $('radioNameInput').value.trim(),
      streamUrl = $('radioStreamInput').value.trim(),
      homePageUrl = $('radioHomeInput').value.trim();
    if (!name || !streamUrl) {
      note('Escribe el nombre y la URL del stream.', true);
      return;
    }
    try {
      var stream = new URL(streamUrl);
      if (!['http:', 'https:'].includes(stream.protocol))
        throw Error('La URL debe comenzar con http:// o https://');
      if (homePageUrl) {
        var home = new URL(homePageUrl);
        if (!['http:', 'https:'].includes(home.protocol))
          throw Error('La página web debe comenzar con http:// o https://');
      }
      var params = { name: name, streamUrl: streamUrl, homepageUrl: homePageUrl };
      if (radioEditingId) {
        params.id = radioEditingId;
        await api('updateInternetRadioStation', params);
      } else await api('createInternetRadioStation', params);
      $('radioFormDialog').close();
      radioEditingId = '';
      note('Radio guardada en Navidrome.');
      await loadRadios();
    } catch (e) {
      note(
        'No se pudo guardar la radio: ' +
          e.message +
          ' (Navidrome requiere una cuenta administradora para gestionar emisoras).',
        true,
      );
    }
  }
  async function loadShares() {
    if (!player || !player.isConnected || !player.isConnected()) {
      $('shareList').innerHTML =
        '<p class="muted">Conecta con Navidrome para ver los enlaces compartidos.</p>';
      return;
    }
    try {
      var d = await api('getShares', {}),
        ts = arr(d.shares && d.shares.share);
      $('shareList').innerHTML = ts.length
        ? ts
            .map(function (s, i) {
              return (
                '<article class="shareRow"><div><strong>' +
                esc(s.description || 'Enlace compartido') +
                '</strong><p>' +
                esc(s.url || '') +
                '</p><small>' +
                Number(s.visitCount || 0) +
                ' visitas' +
                (s.expires ? ' · vence ' + esc(s.expires) : '') +
                '</small></div><button type="button" data-share-copy="' +
                i +
                '">Copiar enlace</button></article>'
              );
            })
            .join('')
        : '<p class="muted">No hay enlaces compartidos.</p>';
      $('shareList').onclick = function (e) {
        var b = e.target.closest('[data-share-copy]'),
          s = b && ts[Number(b.dataset.shareCopy)];
        if (s && s.url && navigator.clipboard)
          navigator.clipboard
            .writeText(s.url)
            .then(function () {
              note('Enlace copiado.');
            })
            .catch(function () {
              note('No se pudo copiar el enlace.', true);
            });
      };
    } catch (e) {
      $('shareList').innerHTML = '<p class="muted">No se pudieron cargar enlaces: ' + esc(e.message) + '</p>';
    }
  }
  function bind() {
    document.addEventListener(
      'click',
      async function (e) {
        var button = e.target.closest('[data-play-playlist-song],[data-play-playlist]');
        if (!button || !selectedPlaylistId || !player || !player.playTracks) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        try {
          var response = await api('getPlaylist', { id: selectedPlaylistId }),
            playlist = response.playlist || {},
            tracks = arr(playlist.entry || playlist.song),
            index = button.hasAttribute('data-play-playlist-song')
              ? Number(button.dataset.playPlaylistSong)
              : 0;
          if (!tracks.length) throw Error('Esta playlist no tiene canciones.');
          player.playTracks(tracks, Math.max(0, index), { source: 'playlist' });
          note(
            'Reproduciendo únicamente las ' +
              tracks.length +
              ' canciones de «' +
              (playlist.name || 'la playlist') +
              '».',
          );
        } catch (error) {
          note('No se pudo reproducir la playlist: ' + error.message, true);
        }
      },
      true,
    );
    document.querySelectorAll('input,textarea').forEach(function (field) {
      if (field.id === 'ndUsername' || field.id === 'ndPassword') return;
      field.setAttribute('autocomplete', 'off');
      field.setAttribute('data-form-type', 'other');
      field.setAttribute('data-1p-ignore', 'true');
      field.setAttribute('data-lpignore', 'true');
    });
    document.querySelectorAll('.browseNavItem').forEach(function (b) {
      b.addEventListener('click', function () {
        setView(b.dataset.browseView);
      });
    });
    var q = $('query');
    if (q) q.oninput = function () {
      if (view === 'songs' || view === 'mtv') window.render();
      else searchViews();
    };
    var ft = $('filterToggle');
    if (ft)
      ft.addEventListener('click', function () {
        var p = $('advancedFilters');
        p.hidden = !p.hidden;
        ft.setAttribute('aria-expanded', String(!p.hidden));
      });
    ['filterGenre', 'filterFormat', 'filterLyrics', 'filterYear'].forEach(function (id) {
      var n = $(id);
      if (n) {
        n.addEventListener('input', applySongFilters);
        n.addEventListener('change', applySongFilters);
      }
    });
    var clear = $('clearBrowseFilters');
    if (clear)
      clear.addEventListener('click', function () {
        ['filterGenre', 'filterFormat', 'filterLyrics', 'filterYear'].forEach(function (id) {
          if ($(id)) $(id).value = '';
        });
        applySongFilters();
      });
    if ($('refreshPlaylists')) $('refreshPlaylists').addEventListener('click', loadPlaylists);
    var syncButton = $('syncBtn');
    if (syncButton)
      syncButton.addEventListener('click', async function () {
        var original = syncButton.textContent;
        syncButton.disabled = true;
        syncButton.textContent = 'Sincronizando catálogo…';
        try {
          if (!window.__catalogSync || !window.__catalogSync.refresh)
            throw Error('La sincronización del servidor no está disponible.');
          await window.__catalogSync.refresh();
          var result = { linked: 0, checked: 0, skipped: 0, failed: 0, total: 0, apple: 0, musicBrainz: 0 };
          if (window.autoLinkOfficialProfiles) {
            syncButton.textContent = 'Buscando perfiles…';
            result = await window.autoLinkOfficialProfiles({
              onProgress: function (progress) {
                syncButton.textContent = 'Vinculando ' + progress.done + '/' + progress.total + '…';
              },
            });
          }
          if (window.__catalogSync.flush) {
            syncButton.textContent = 'Guardando cambios…';
            await window.__catalogSync.flush();
          }
          syncButton.textContent = '✓ Sincronizado';
          var sources = [];
          if (result.apple) sources.push(result.apple + ' Apple Music');
          if (result.musicBrainz) sources.push(result.musicBrainz + ' MusicBrainz');
          var detail = result.total
            ? ' Se revisaron ' +
              result.checked +
              ' canciones: ' +
              result.linked +
              ' vinculadas automáticamente' +
              (sources.length ? ' (' + sources.join(', ') + ')' : '') +
              ' y ' +
              result.skipped +
              ' quedaron para revisión.'
            : ' No había canciones nuevas por vincular.';
          note('Catálogo sincronizado.' + detail);
        } catch (e) {
          note('No se pudo completar la sincronización: ' + e.message, true);
          syncButton.textContent = 'Reintentar';
        } finally {
          setTimeout(function () {
            syncButton.disabled = false;
            syncButton.textContent = original;
          }, 5200);
        }
      });
    if ($('refreshRadios')) $('refreshRadios').addEventListener('click', loadRadios);
    if ($('newRadio'))
      $('newRadio').addEventListener('click', function () {
        editRadio(null);
      });
    if ($('saveRadio')) $('saveRadio').addEventListener('click', saveRadio);
    if ($('cancelRadio'))
      $('cancelRadio').addEventListener('click', function () {
        $('radioFormDialog').close();
        radioEditingId = '';
      });
    if ($('refreshShares')) $('refreshShares').addEventListener('click', loadShares);
    if ($('newPlaylist'))
      $('newPlaylist').addEventListener('click', function () {
        $('playlistNameInput').value = '';
        $('playlistCreateDialog').showModal();
      });
    if ($('cancelNewPlaylist'))
      $('cancelNewPlaylist').addEventListener('click', function () {
        $('playlistCreateDialog').close();
      });
    if ($('cancelPlaylistAdd'))
      $('cancelPlaylistAdd').addEventListener('click', function () {
        $('playlistPickerDialog').close();
      });
    if ($('saveNewPlaylist'))
      $('saveNewPlaylist').addEventListener('click', async function () {
        var name = $('playlistNameInput').value.trim();
        if (!name) return;
        try {
          await player.createPlaylist(name);
          $('playlistCreateDialog').close();
          note('Playlist creada.');
          loadPlaylists();
        } catch (e) {
          note('No se pudo crear: ' + e.message, true);
        }
      });
    if ($('confirmPlaylistAdd'))
      $('confirmPlaylistAdd').addEventListener('click', async function () {
        var id = $('playlistPickerSelect').value;
        if (!id || (!pendingSongKey && !pendingTrackId)) return;
        try {
          if (pendingSongKey) await player.addToPlaylist(pendingSongKey, id);
          else await player.addTrackIdToPlaylist(pendingTrackId, id);
          $('playlistPickerDialog').close();
          pendingSongKey = '';
          pendingTrackId = '';
          note('Canción añadida a la playlist.');
          if (view === 'playlists') loadPlaylists();
        } catch (e) {
          note(
            e.message === 'Esta canción ya existe en la playlist.'
              ? e.message
              : 'No se pudo añadir la canción: ' + e.message,
            true,
          );
        }
      });
    window.addEventListener('personal-music-track', function (e) {
      var k = String((e.detail && e.detail.key) || '');
      if (player && player.setCurrentFavoriteVisual) player.setCurrentFavoriteVisual(k, starredKeys.has(k));
    });
    window.addEventListener('personal-music-favorite', function (e) {
      var d = e.detail || {},
        k = String(d.key || '');
      if (d.value) starredKeys.add(k);
      else starredKeys.delete(k);
      decorateSongActions();
      if (songCollection === 'favorites') setSongCollection('favorites');
    });
    window.addEventListener('personal-music-taste-change', function () {
      decorateSongActions();
    });
    document.addEventListener('click', function (e) {
      var addCurrent = e.target.closest('#npAddPlaylist');
      if (addCurrent) {
        e.stopPropagation();
        var info = player && player.currentTrackInfo ? player.currentTrackInfo() : null;
        if (!info) {
          note('No hay una canción reproduciéndose ahora.', true);
          return;
        }
        pendingSongKey = info.key || '';
        pendingTrackId = info.id || '';
        openPlaylistPicker();
        return;
      }
      var b = e.target.closest('[data-song-action]');
      if (!b) return;
      e.stopPropagation();
      var key = b.dataset.songKey,
        action = b.dataset.songAction;
      if (action === 'playlist') {
        pendingSongKey = key;
        pendingTrackId = '';
        openPlaylistPicker();
      }
      if (action === 'memberships') {
        showSongPlaylists(key, b);
        return;
      }
      if (action === 'taste') {
        var song = songs().find(function (item) {
          return String(item.key) === String(key);
        });
        if (!song) return;
        song.excludeFromTaste = !song.excludeFromTaste;
        if (typeof window.persist === 'function') window.persist();
        window.dispatchEvent(
          new CustomEvent('personal-music-taste-change', {
            detail: { key: String(song.key), excluded: !!song.excludeFromTaste },
          }),
        );
        decorateSongActions();
        note(
          song.excludeFromTaste
            ? 'Excluida de Shuffle y DJ; sigue visible en la biblioteca.'
            : 'Incluida nuevamente en Shuffle y DJ.',
        );
        return;
      }
      if (action === 'share') makeShare(key);
      if (action === 'next') {
        if (player && player.enqueueCatalogSong) player.enqueueCatalogSong(key);
        else note('La cola del reproductor no está disponible.', true);
      }
      if (action === 'star') {
        var value = !starredKeys.has(key);
        player
          .setStarred(key, value)
          .then(function () {
            if (value) starredKeys.add(key);
            else starredKeys.delete(key);
            decorateSongActions();
            if (songCollection === 'favorites') setSongCollection('favorites');
            note(value ? 'Añadida a favoritos.' : 'Quitada de favoritos.');
          })
          .catch(function (x) {
            note('No se pudo cambiar el favorito: ' + x.message, true);
          });
      }
    });
  }
  var baseRender = window.render;
  if (typeof baseRender === 'function')
    window.render = function () {
      if (view === 'songs') enforceSongCollectionSort();
      baseRender.apply(this, arguments);
      updateFilterOptions();
      applySongFilters();
    };
  if (bridge && bridge.setCatalog) {
    var baseSetCatalog = bridge.setCatalog;
    bridge.setCatalog = function () {
      var r = baseSetCatalog.apply(this, arguments);
      if (view === 'albums') loadAlbums(albumCollection);
      if (view === 'artists') renderArtists();
      if (view === 'genres') renderGenres();
      if (view === 'years') renderYears();
      return r;
    };
  }
  function init() {
    makeTabs($('albumCollections'), albumCats, albumCollection, setAlbumCollection, 'albumCollection');
    makeTabs($('songCollections'), songCats, songCollection, setSongCollection, 'songCollection');
    bind();
    updateFilterOptions();
    drawAlbums(sortLocal('all'));
    setView('playlists');
    if (player && player.isConnected && player.isConnected()) {
      loadStarred();
    }
    var was = !!(player && player.isConnected && player.isConnected());
    setInterval(function () {
      var now = !!(player && player.isConnected && player.isConnected());
      if (now && !was) {
        loadStarred();
        if (view === 'albums') loadAlbums(albumCollection);
        if (view === 'songs' && songCollection !== 'all') setSongCollection(songCollection);
        if (view === 'mtv' && window.render) window.render();
        if (view === 'playlists') loadPlaylists();
        if (view === 'radio') loadRadios();
        if (view === 'shares') loadShares();
      }
      was = now;
    }, 2200);
  }
  window.primaryArtistForSong = function (song) {
    return primaryArtistForSong(song, songs());
  };
  window.personalMusicLibrary = { decorateSongActions: decorateSongActions };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
