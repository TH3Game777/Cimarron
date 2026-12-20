// Sincronización del catálogo con el servidor de Cimarrón.
//
// Modo por cambios (servidor con revisiones):
//  - Se guarda una "base": la huella (hash) de cada campo de cada canción tal como está en el servidor,
//    junto con su número de revisión (rev). Se conserva en localStorage para sobrevivir recargas.
//  - Al editar, solo se envían los campos cuya huella cambió (POST /api/catalog/changes).
//  - Cuando otro equipo cambia algo, el servidor avisa por el canal en vivo (evento 'catalog') y aquí se
//    piden solo las novedades (GET /api/catalog/changes?since=rev). Las ediciones locales pendientes se
//    conservan encima de lo recibido.
// Modo clásico (servidor antiguo sin revisiones): se fusiona y se sube el catálogo completo, como antes.
(function () {
  'use strict';
  var b = window.__musicCatalogBridge;
  if (!b || !b.getCatalog || !b.setCatalog) return;
  var endpoint = '/api/catalog',
    BASE_KEY = 'cimarronCatalogBaseV1',
    SECTIONS = ['manual', 'artistProfiles'];
  var ready = false,
    timer = 0,
    pushing = null,
    pulling = null,
    reading = null,
    deltaMode = false,
    base = null,
    pullAgain = false;
  var norm = function (s) {
    return String(s || '')
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  };
  var good = function (v) {
    return v !== undefined && v !== null && v !== '' && v !== '—' && v !== 0 && v !== '0';
  };
  // Fusión clásica (sin cambios respecto a la versión anterior); solo se usa en el modo clásico y la
  // primera vez que un navegador pasa al modo por cambios.
  function merge(a, c) {
    a = a || {};
    c = c || {};
    const songs = new Map();
    (a.songs || []).forEach((s) => {
      if (s?.key) songs.set(String(s.key), s);
    });
    (c.songs || []).forEach((s) => {
      if (!s) return;
      const k = String(s.key || norm((s.title || '') + ' ' + (s.artist || ''))),
        old = songs.get(k);
      if (!old) {
        s.key = s.key || k;
        songs.set(k, s);
        return;
      }
      const x = Object.assign({}, old, s);
      [
        'album',
        'year',
        'releaseYear',
        'releaseDate',
        'duration',
        'genre',
        'bpm',
        'tone',
        'artwork',
        'releaseId',
        'collectionId',
      ].forEach((f) => {
        if (!good(s[f]) && good(old[f])) x[f] = old[f];
      });
      ['lyricsUrl', 'lyricsSource', 'lyricsPath', 'lyricsText', 'lyricsDetected', 'providerLinks'].forEach(
        (f) => {
          if (s[f] === undefined && old[f] !== undefined) x[f] = old[f];
        },
      );
      if (!s.files?.length) x.files = old.files || [];
      if (old.metadataConfirmed) x.metadataConfirmed = true;
      if (s.lyrics === undefined && old.lyrics) x.lyrics = true;
      var oldManual = Number(old.playCountManualUpdatedAt) || 0,
        newManual = Number(s.playCountManualUpdatedAt) || 0;
      if (newManual > oldManual) {
        x.playCount = Number(s.playCount) || 0;
        x.playCountManualUpdatedAt = newManual;
      } else if (oldManual > newManual) {
        x.playCount = Number(old.playCount) || 0;
        x.playCountManualUpdatedAt = oldManual;
      } else {
        x.playCount = Math.max(Number(old.playCount) || 0, Number(s.playCount) || 0);
        if (oldManual) x.playCountManualUpdatedAt = oldManual;
      }
      var oldAdded = Number(old.addedAt) || 0,
        newAdded = Number(s.addedAt) || 0;
      if (oldAdded && newAdded) x.addedAt = Math.min(oldAdded, newAdded);
      else x.addedAt = oldAdded || newAdded;
      x.lastPlayedAt = Math.max(Number(old.lastPlayedAt) || 0, Number(s.lastPlayedAt) || 0);
      if (!s.navidromeId && old.navidromeId) x.navidromeId = old.navidromeId;
      songs.set(k, x);
    });
    const videos = new Map();
    (a.videos || []).concat(c.videos || []).forEach((v) => {
      if (v) videos.set(norm(v.name) + '|' + (v.path || v.key || ''), v);
    });
    function objects(x, y) {
      const o = Object.assign({}, x || {});
      Object.keys(y || {}).forEach((k) => {
        o[k] =
          o[k] &&
          y[k] &&
          typeof o[k] === 'object' &&
          !Array.isArray(o[k]) &&
          typeof y[k] === 'object' &&
          !Array.isArray(y[k])
            ? Object.assign({}, o[k], y[k])
            : y[k];
      });
      return o;
    }
    function mergeLegacyManual(x, y) {
      const out = Object.assign({}, x || {});
      Object.keys(y || {}).forEach((k) => {
        if (Array.isArray(out[k]) && Array.isArray(y[k])) {
          const seen = new Set();
          out[k] = out[k].concat(y[k]).filter((v) => {
            const id = norm(typeof v === 'string' ? v : v?.path || v?.name || JSON.stringify(v));
            if (seen.has(id)) return false;
            seen.add(id);
            return true;
          });
        } else out[k] = y[k];
      });
      return out;
    }
    const rt = Number(a.manualUpdatedAt) || 0,
      lt = Number(c.manualUpdatedAt) || 0,
      manual =
        rt && lt
          ? lt > rt
            ? c.manual
            : a.manual
          : rt
            ? a.manual
            : lt
              ? c.manual
              : mergeLegacyManual(a.manual, c.manual);
    const mergedSongs = [...songs.values()];
    function hasAudioSource(s) {
      return (
        !!String(s.audioSourceFolder || '').trim() ||
        !!String(s.path || '').trim() ||
        (s.files || []).some((f) => !!String((f && f.path) || '').trim())
      );
    }
    const playableTitles = new Set(
      mergedSongs
        .filter(hasAudioSource)
        .map((s) => norm(s.title))
        .filter(Boolean),
    );
    const cleanedSongs = mergedSongs.filter(
      (s) => hasAudioSource(s) || !norm(s.title) || !playableTitles.has(norm(s.title)),
    );
    return {
      version: 1,
      songs: cleanedSongs,
      videos: [...videos.values()],
      manual: manual,
      manualUpdatedAt: Math.max(rt, lt),
      artistProfiles: objects(a.artistProfiles, c.artistProfiles),
    };
  }
  function say(s) {
    if (b.notify) b.notify(s);
  }
  function deviceName() {
    try {
      return localStorage.getItem('navidromePlayerDeviceNameV1') || 'Equipo';
    } catch (_) {
      return 'Equipo';
    }
  }

  // ---- Huellas -------------------------------------------------------------------------------
  function hash(value) {
    var text = JSON.stringify(value === undefined ? null : value),
      h = 2166136261;
    for (var i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36) + '.' + text.length.toString(36);
  }
  function songPrints(song) {
    var out = {};
    Object.keys(song || {}).forEach(function (f) {
      out[f] = hash(song[f]);
    });
    return out;
  }
  function dictPrints(dict) {
    var out = {};
    Object.keys(dict || {}).forEach(function (k) {
      out[k] = hash(dict[k]);
    });
    return out;
  }
  function snapshot(cat, rev) {
    var out = {
      rev: rev,
      songs: {},
      manual: dictPrints(cat.manual),
      artistProfiles: dictPrints(cat.artistProfiles),
      videos: hash(cat.videos || []),
    };
    (cat.songs || []).forEach(function (s) {
      if (s && s.key) out.songs[String(s.key)] = songPrints(s);
    });
    return out;
  }
  function loadBase() {
    try {
      var x = JSON.parse(localStorage.getItem(BASE_KEY) || 'null');
      return x && typeof x.rev === 'number' && x.songs ? x : null;
    } catch (_) {
      return null;
    }
  }
  function storeBase() {
    try {
      localStorage.setItem(BASE_KEY, JSON.stringify(base));
    } catch (_) {}
  }

  // ---- Diferencias locales respecto a la base ---------------------------------------------------
  function localChanges(cat) {
    if (!base) return null;
    var set = {},
      unset = {},
      remove = [],
      seen = {},
      count = 0,
      sections = {};
    (cat.songs || []).forEach(function (song) {
      if (!song || !song.key) return;
      var key = String(song.key),
        prints = base.songs[key];
      seen[key] = true;
      if (!prints) {
        set[key] = Object.assign({}, song);
        count++;
        return;
      }
      Object.keys(song).forEach(function (f) {
        if (hash(song[f]) !== prints[f]) {
          (set[key] = set[key] || {})[f] = song[f];
          count++;
        }
      });
      Object.keys(prints).forEach(function (f) {
        if (!(f in song)) {
          (unset[key] = unset[key] || []).push(f);
          count++;
        }
      });
    });
    Object.keys(base.songs).forEach(function (key) {
      if (!seen[key]) {
        remove.push(key);
        count++;
      }
    });
    SECTIONS.forEach(function (name) {
      var dict = cat[name] || {},
        prints = base[name] || {},
        part = { set: {}, remove: [] },
        n = 0;
      Object.keys(dict).forEach(function (k) {
        if (hash(dict[k]) !== prints[k]) {
          part.set[k] = dict[k];
          n++;
        }
      });
      Object.keys(prints).forEach(function (k) {
        if (!(k in dict)) {
          part.remove.push(k);
          n++;
        }
      });
      if (n) {
        sections[name] = part;
        count += n;
      }
    });
    if (hash(cat.videos || []) !== base.videos) {
      sections.videos = cat.videos || [];
      count++;
    }
    return count
      ? { songs: { set: set, unset: unset, remove: remove }, sections: sections, count: count }
      : null;
  }
  function markSent(changes) {
    var s = changes.songs;
    Object.keys(s.set).forEach(function (key) {
      var p = (base.songs[key] = base.songs[key] || {});
      Object.keys(s.set[key]).forEach(function (f) {
        p[f] = hash(s.set[key][f]);
      });
    });
    Object.keys(s.unset).forEach(function (key) {
      var p = base.songs[key];
      if (p)
        s.unset[key].forEach(function (f) {
          delete p[f];
        });
    });
    s.remove.forEach(function (key) {
      delete base.songs[key];
    });
    SECTIONS.forEach(function (name) {
      var part = changes.sections[name];
      if (!part) return;
      base[name] = base[name] || {};
      Object.keys(part.set).forEach(function (k) {
        base[name][k] = hash(part.set[k]);
      });
      part.remove.forEach(function (k) {
        delete base[name][k];
      });
    });
    if (changes.sections.videos) base.videos = hash(changes.sections.videos);
  }

  // ---- Aplicar lo que llega del servidor conservando lo local pendiente -----------------------
  function overlay(server, pending) {
    // server: {songs:[...], removed:[...], sections:{...}, full:bool}; pending: localChanges() o null
    var cat = b.getCatalog(),
      ps = pending ? pending.songs : { set: {}, unset: {}, remove: [] },
      psec = pending ? pending.sections : {};
    var bykey = new Map(),
      order = [],
      incoming = {},
      removedLocally = new Set(ps.remove),
      conflicts = 0;
    (cat.songs || []).forEach(function (s) {
      if (s && s.key) {
        var key = String(s.key);
        if (!bykey.has(key)) order.push(key);
        bykey.set(key, s);
      }
    });
    (server.songs || []).forEach(function (song) {
      if (!song || !song.key) return;
      var key = String(song.key),
        copy = Object.assign({}, song),
        mine = ps.set[key];
      incoming[key] = true;
      if (removedLocally.has(key)) return;
      if (mine) {
        Object.keys(mine).forEach(function (f) {
          if (base.songs[key] && base.songs[key][f] !== hash(song[f])) conflicts++;
          copy[f] = mine[f];
        });
      }
      (ps.unset[key] || []).forEach(function (f) {
        delete copy[f];
      });
      if (!bykey.has(key)) order.push(key);
      bykey.set(key, copy);
    });
    var removed = new Set(server.removed || []);
    if (server.full)
      order.forEach(function (key) {
        if (!incoming[key] && base.songs[key] && !ps.set[key]) removed.add(key);
      });
    removed.forEach(function (key) {
      if (!ps.set[key]) bykey.delete(key);
    });
    var out = {
      version: 1,
      songs: order
        .filter(function (k) {
          return bykey.has(k);
        })
        .map(function (k) {
          return bykey.get(k);
        }),
      videos: cat.videos,
      manual: cat.manual,
      artistProfiles: cat.artistProfiles,
      manualUpdatedAt: Math.max(Number(cat.manualUpdatedAt) || 0, Number(server.manualUpdatedAt) || 0),
    };
    var sec = server.sections || {};
    SECTIONS.forEach(function (name) {
      if (!sec[name]) return;
      var dict = Object.assign({}, sec[name]),
        mine = psec[name];
      if (mine) {
        Object.keys(mine.set).forEach(function (k) {
          dict[k] = mine.set[k];
        });
        mine.remove.forEach(function (k) {
          delete dict[k];
        });
      }
      out[name] = dict;
    });
    if (sec.videos && !psec.videos) out.videos = sec.videos;
    // La base pasa a reflejar lo que tiene el servidor.
    (server.songs || []).forEach(function (s) {
      if (s && s.key) base.songs[String(s.key)] = songPrints(s);
    });
    removed.forEach(function (key) {
      delete base.songs[key];
    });
    SECTIONS.forEach(function (name) {
      if (sec[name]) base[name] = dictPrints(sec[name]);
    });
    if (sec.videos) base.videos = hash(sec.videos);
    return { catalog: out, conflicts: conflicts };
  }
  function setLocal(cat) {
    var previous = b.getCatalog(),
      tracks = previous.songs || [],
      next = cat.songs || [];
    // 2026-12-03 (TV Gym): lo que llega del servidor trae las mismas partes en otro orden (manualUpdatedAt
    // al final), así que la comparación siempre daba "distinto" y cada sincronización redibujaba la
    // biblioteca entera. Se compara con las partes en el mismo orden.
    function sameOrder(x) {
      var o = {};
      Object.keys(x || {})
        .sort()
        .forEach(function (k) {
          o[k] = x[k];
        });
      return o;
    }
    if (JSON.stringify(sameOrder(previous)) === JSON.stringify(sameOrder(cat))) return;
    var linkFields = ['key', 'title', 'artist', 'album', 'duration', 'files', 'navidromeId',
      'navidromeCoverArt', 'artwork', 'lyricsDetected'];
    var oldByKey = new Map(tracks.map(function (s) { return [String(s.key), s]; }));
    var reindex = tracks.length !== next.length || next.some(function (s) {
      var old = oldByKey.get(String(s.key));
      return !old || !!s.lyrics !== !!old.lyrics || linkFields.some(function (field) {
        return JSON.stringify(s[field]) !== JSON.stringify(old[field]);
      });
    });
    ready = false;
    try {
      b.setCatalog(cat, JSON.stringify(previous.videos) !== JSON.stringify(cat.videos) ||
        JSON.stringify(previous.manual) !== JSON.stringify(cat.manual));
    } finally {
      ready = true;
    }
    if (reindex && window.personalMusicPlayer && window.personalMusicPlayer.catalogChanged)
      window.personalMusicPlayer.catalogChanged();
  }

  // ---- Envío ----------------------------------------------------------------------------------
  function pushFull() {
    return fetch(endpoint, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Device-Name': encodeURIComponent(deviceName()) },
      body: JSON.stringify(b.getCatalog()),
      cache: 'no-store',
    })
      .then(function (r) {
        return r
          .json()
          .catch(function () {
            return {};
          })
          .then(function (d) {
            if (!r.ok) throw Error(d.error || 'HTTP ' + r.status);
            return d;
          });
      })
      .then(function (d) {
        if (deltaMode && typeof d.rev === 'number') {
          base = snapshot(b.getCatalog(), d.rev);
          storeBase();
        }
        say('Biblioteca sincronizada con tus dispositivos.');
        return d;
      });
  }
  function pushChanges() {
    var changes = localChanges(b.getCatalog());
    if (!changes) return Promise.resolve(null);
    var body = {
      device: deviceName(),
      baseRev: base.rev,
      returnChanges: true,
      songs: changes.songs,
      sections: changes.sections,
      manualUpdatedAt: Number(b.getCatalog().manualUpdatedAt) || 0,
    };
    var serialized = JSON.stringify(body);
    var sent = JSON.parse(serialized);
    return fetch(endpoint + '/changes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: serialized,
      cache: 'no-store',
    }).then(function (r) {
      if (r.status === 404 || r.status === 405) {
        deltaMode = false;
        return pushFull();
      }
      return r
        .json()
        .catch(function () {
          return {};
        })
        .then(function (d) {
          if (!r.ok) throw Error(d.error || 'HTTP ' + r.status);
          markSent(sent);
          if (d.delta) applyServerDelta(d.delta);
          else {
            if (d.rev === base.rev + 1) base.rev = d.rev;
            else pullAgain = true;
            storeBase();
          }
          say('Biblioteca sincronizada con tus dispositivos.');
          if (pullAgain) pull();
          return d;
        });
    });
  }
  function push() {
    if (pushing) return pushing.then(push);
    if (reading) return reading.catch(function () {}).then(push);
    pushing = (deltaMode && base ? pushChanges() : pushFull()).finally(function () {
      pushing = null;
    });
    return pushing;
  }
  function save() {
    if (!ready) return;
    clearTimeout(timer);
    timer = setTimeout(function () {
      timer = 0;
      push().catch(function (e) {
        say(
          String((e && e.message) || '').indexOf('proteger') >= 0
            ? String(e.message)
            : 'No se pudo sincronizar; los cambios siguen en este navegador.',
        );
      });
    }, 650);
  }
  function flush() {
    if (!ready) return Promise.resolve(null);
    if (timer) {
      clearTimeout(timer);
      timer = 0;
    }
    return push();
  }

  // ---- Recepción --------------------------------------------------------------------------------
  function readCatalog(url, apply) {
    if (reading) return reading.catch(function () {}).then(function () { return readCatalog(url, apply); });
    if (pushing) return pushing.catch(function () {}).then(function () { return readCatalog(url, apply); });
    reading = fetch(url(), { cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw Error('HTTP ' + r.status);
        return r.json();
      })
      .then(apply)
      .finally(function () { reading = null; });
    return reading;
  }
  function applyServerDelta(d) {
    var server = d.full
      ? Object.assign({ full: true }, d.catalog, {
          sections: {
            manual: d.catalog.manual || {},
            artistProfiles: d.catalog.artistProfiles || {},
            videos: d.catalog.videos || [],
          },
        })
      : d;
    var result = overlay(server, localChanges(b.getCatalog()));
    base.rev = d.rev;
    storeBase();
    setLocal(result.catalog);
    if (localChanges(b.getCatalog())) save();
    return result;
  }
  function pull() {
    if (!deltaMode || !base || !ready) return Promise.resolve(null);
    if (pulling) {
      pullAgain = true;
      return pulling;
    }
    pullAgain = false;
    pulling = flush()
      .catch(function () {})
      .then(function () {
        return readCatalog(function () {
          return endpoint + '/changes?since=' + encodeURIComponent(base.rev);
        }, function (d) {
          if (d.rev === base.rev && !d.full) return d;
          var result = applyServerDelta(d),
            n = (d.songs || []).length + (d.removed || []).length;
          if (n && !d.full)
            say('Catálogo actualizado desde otro equipo (' + n + (n === 1 ? ' canción' : ' canciones') + ').');
          if (result.conflicts)
            say(result.conflicts + ' campo(s) se editaron en dos equipos a la vez; se conservó lo de este equipo.');
          return d;
        });
      })
      .catch(function () {
        return null;
      })
      .finally(function () {
        pulling = null;
        if (pullAgain) {
          pullAgain = false;
          pull();
        }
      });
    return pulling;
  }
  function refresh() {
    return flush().catch(function () {}).then(function () {
      return readCatalog(function () { return endpoint; }, function (d) {
        start(d, 'Biblioteca sincronizada: ' + (d.songs || []).length + ' canciones.');
        return d;
      });
      });
  }

  // ---- Arranque -----------------------------------------------------------------------------
  function start(data, msg) {
    deltaMode = typeof data.rev === 'number';
    ready = false;
    var local = b.getCatalog();
    base = deltaMode ? loadBase() : null;
    if (deltaMode && base) {
      var pending = localChanges(local),
        server = Object.assign({ full: true }, data, {
          sections: {
            manual: data.manual || {},
            artistProfiles: data.artistProfiles || {},
            videos: data.videos || [],
          },
        });
      var result = overlay(server, pending);
      base.rev = data.rev;
      storeBase();
      setLocal(result.catalog);
      if (result.conflicts)
        say(
          result.conflicts + ' campo(s) se editaron en dos equipos a la vez; se conservó lo de este equipo.',
        );
    } else {
      // Primera vez (o servidor clásico): fusión de siempre; la base es lo que tiene el servidor, así
      // lo que aporte este navegador se envía como cambios.
      var merged = merge(data, local);
      if (deltaMode) {
        base = snapshot(data, data.rev);
        storeBase();
      }
      setLocal(merged);
    }
    say(msg);
    ready = true;
    if (!deltaMode || localChanges(b.getCatalog())) save();
    if (window.refreshAppleLinkedMetadata) window.refreshAppleLinkedMetadata();
  }
  window.__catalogSync = { changed: save, flush: flush, refresh: refresh, pull: pull };
  window.addEventListener('personal-music-catalog-changed', function (e) {
    var rev = Number(e && e.detail && e.detail.rev) || 0;
    if (base && rev > base.rev) pull();
  });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) pull();
  });
  setInterval(function () {
    if (!document.hidden) pull();
  }, 60000);
  fetch(endpoint, { cache: 'no-store' })
    .then(function (r) {
      if (!r.ok) throw Error();
      return r.json();
    })
    .then(function (d) {
      start(d, 'Catálogo sincronizado: ' + (d.songs || []).length + ' canciones.');
    })
    .catch(function () {
      return fetch('./biblioteca-musical.json', { cache: 'no-store' })
        .then(function (r) {
          if (!r.ok) throw Error();
          return r.json();
        })
        .then(function (d) {
          ready = false;
          setLocal(merge(d, b.getCatalog()));
          ready = false;
          say(
            'Catálogo restaurado: ' +
              (d.songs || []).length +
              ' canciones. Activa el servicio para sincronizar cambios.',
          );
        })
        .catch(function () {
          ready = true;
          var d = b.getCatalog();
          say(
            d.songs && d.songs.length
              ? 'Catálogo local: ' + d.songs.length + ' canciones.'
              : 'No hay un catálogo guardado o compartido.',
          );
        });
    });
})();
