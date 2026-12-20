  function parseLrc(text) {
    var lines = [],
      offset = 0;
    String(text || '')
      .split(/\r?\n/)
      .forEach(function (raw) {
        var om = raw.match(/^\[offset:([+-]?\d+)\]/i);
        if (om) {
          offset = Number(om[1]) || 0;
          return;
        }
        var tags = raw.match(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g);
        if (!tags) return;
        var value = raw.replace(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g, '').trim();
        tags.forEach(function (tag) {
          var m = tag.match(/\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/);
          if (!m) return;
          var frac = m[3] || '0',
            ms = Math.round(Number(m[1]) * 60000 + Number(m[2]) * 1000 + Number((frac + '00').slice(0, 3)));
          lines.push({ start: ms, value: value });
        });
      });
    lines.sort(function (a, b) {
      return a.start - b.start;
    });
    return { lines: lines, offset: offset };
  }
  function isMusicOnlyLyric(value) {
    var text = String(value || '').replace(/\s+/g, '');
    return !text || /^[♪♫♩♬♭♮♯🎵🎶]+$/u.test(text);
  }
  function cleanLyricLines(lines) {
    return (Array.isArray(lines) ? lines : [])
      .map(function (line) {
        return { start: Number(line && line.start) || 0, value: String((line && line.value) || '').trim() };
      })
      .filter(function (line) {
        return !isMusicOnlyLyric(line.value);
      });
  }
  function cleanLyricRaw(raw) {
    return String(raw || '')
      .replace(/^\uFEFF/, '')
      .split(/\r?\n/)
      .filter(function (line) {
        var value = line.replace(/\[(?:\d{1,2}:\d{2}(?:[.:]\d{1,3})?|offset:[^\]]+)\]/gi, '').trim();
        return value === '' ? !isMusicOnlyLyric(line.trim()) : !isMusicOnlyLyric(value);
      })
      .join('\n')
      .trim();
  }
  function formatLrcTime(ms) {
    var total = Math.max(0, Number(ms) || 0),
      minutes = Math.floor(total / 60000),
      seconds = Math.floor((total % 60000) / 1000),
      hundredths = Math.floor((total % 1000) / 10);
    return (
      '[' +
      String(minutes).padStart(2, '0') +
      ':' +
      String(seconds).padStart(2, '0') +
      '.' +
      String(hundredths).padStart(2, '0') +
      ']'
    );
  }
  function editableLyricsText(result) {
    if (result && Array.isArray(result.lines)) {
      var lines = cleanLyricLines(result.lines),
        body = lines
          .map(function (line) {
            return (result.synced ? formatLrcTime(line.start) : '') + line.value;
          })
          .join('\n');
      return (
        (Number(result.offset) || 0 ? '[offset:' + String(Number(result.offset) || 0) + ']\n' : '') + body
      );
    }
    return cleanLyricRaw((result && result.rawText) || '');
  }
  function drawLyrics(lines, synced, offset) {
    clearChildren(el.npLyrics);
    el.npLyrics.classList.remove('is-instrumental');
    lyricsLines = cleanLyricLines(lines).sort(function (a, b) {
      return Number(a.start || 0) - Number(b.start || 0);
    });
    lyricsOffset = Number(offset) || 0;
    activeLyricIndex = -1;
    if (!lyricsLines.length) {
      stopLyricsAnimation();
      el.npLyrics.textContent = 'Parece que aún no tenemos la letra de esta canción, ¿te animas a incluirla?';
      return;
    }
    lyricsLines.forEach(function (line, i) {
      var row = document.createElement('div');
      row.className = 'np-lyric-line';
      row.dataset.index = String(i);
      row.textContent = line.value;
      if (!synced) row.classList.add('np-lyric-plain');
      el.npLyrics.appendChild(row);
    });
    if (!synced) el.npLyrics.setAttribute('aria-label', 'Letra sin sincronización');
    else el.npLyrics.setAttribute('aria-label', 'Letra sincronizada');
    updateSyncedLyrics();
    syncLyricsAnimation();
  }
  function updateSyncedLyrics() {
    if (!lyricsLines.length || !el.npLyrics || !el.ndAudio) return;
    var pos = currentDisplayPositionMs(),
      index = -1;
    if (!Number.isFinite(pos)) return;
    for (var i = 0; i < lyricsLines.length; i++) {
      var start = Number(lyricsLines[i].start);
      if (Number.isFinite(start) && start + lyricsOffset <= pos) index = i;
      else if (Number.isFinite(start) && start + lyricsOffset > pos) break;
    }
    if (index === activeLyricIndex) return;
    activeLyricIndex = index;
    var rows = el.npLyrics.querySelectorAll('.np-lyric-line');
    rows.forEach(function (row) {
      row.classList.toggle('is-current', Number(row.dataset.index) === index);
    });
    if (index >= 0 && rows[index]) {
      var box = el.npLyrics.getBoundingClientRect(),
        line = rows[index].getBoundingClientRect();
      el.npLyrics.scrollTop += line.top - box.top - (el.npLyrics.clientHeight - line.height) / 2;
    }
  }
  function setCatalogLyricStatus(track, available) {
    var catalog = catalogSongs(),
      song = catalog.find(function (s) {
        return (
          track &&
          ((track.catalogKey && String(s.key) === String(track.catalogKey)) ||
            (s.navidromeId && String(s.navidromeId) === String(track.id)))
        );
      });
    if (!song) return;
    var changed = song.lyricsDetected !== !!available || !song.lyricsCheckedAt;
    if (changed) {
      song.lyricsDetected = !!available;
      song.lyricsCheckedAt = new Date().toISOString();
      persistCatalog();
    }
  }
  function classicLyricsByTrack(track) {
    function request(meta) {
      return api('getLyrics', { artist: meta.artist || '', title: meta.title || '' }).then(
        function (r) {
          var raw = r.lyrics,
            txt = typeof raw === 'string' ? raw : (raw && (raw.value || raw.lyrics)) || '';
          return { ok: true, rawText: String(txt || '') };
        },
        function () {
          return { ok: false, rawText: '' };
        },
      );
    }
    return api('getSong', { id: track.id }).then(
      function (response) {
        var native = response.song || null,
          candidates = [];
        if (native && (native.title || native.artist)) candidates.push(native);
        if (track && (track.title || track.artist)) candidates.push(track);
        var unique = [],
          seen = {};
        candidates.forEach(function (meta) {
          var key = norm(meta.title) + '|' + norm(meta.artist);
          if (!seen[key]) {
            seen[key] = true;
            unique.push(meta);
          }
        });
        var index = 0,
          checked = false;
        function next() {
          if (index >= unique.length) return Promise.resolve({ ok: checked, rawText: '' });
          var meta = unique[index++];
          return request(meta).then(function (result) {
            checked = checked || result.ok;
            if (result.rawText) return result;
            return next();
          });
        }
        return next();
      },
      function () {
        return request(track);
      },
    );
  }
  var instrumentalTextPromise = null;
  function loadInstrumentalText() {
    if (!instrumentalTextPromise)
      instrumentalTextPromise = fetch('./lrcs%20instrumental.txt?v=20261105-lyrics-v21', {
        cache: 'force-cache',
      })
        .then(function (response) {
          if (!response.ok) throw Error('HTTP ' + response.status);
          return response.text();
        })
        .then(function (text) {
          return String(text || '')
            .replace(/^\uFEFF/, '')
            .trim();
        })
        .catch(function () {
          return 'INSTRUMENTAL';
        });
    return instrumentalTextPromise;
  }
  function showInstrumentalMarquee() {
    lyricsLines = [];
    activeLyricIndex = -1;
    clearChildren(el.npLyrics);
    el.npLyrics.classList.add('is-instrumental');
    el.npLyrics.setAttribute('aria-label', 'Visual instrumental');
    var viewport = document.createElement('div'),
      track = document.createElement('pre');
    viewport.className = 'np-instrumental-marquee';
    track.className = 'np-instrumental-marquee-track';
    track.textContent = 'Cargando visual instrumental…';
    viewport.appendChild(track);
    el.npLyrics.appendChild(viewport);
    loadInstrumentalText().then(function (text) {
      if (track.isConnected) track.textContent = text || 'INSTRUMENTAL';
    });
  }
  function fetchEditableLyricsForCatalog(key) {
    return resolveCatalogTrack(key)
      .then(function (track) {
        return api('getLyricsBySongId', { id: track.id })
          .then(function (response) {
            var list = (response.lyricsList && response.lyricsList.structuredLyrics) || [];
            if (!Array.isArray(list)) list = list ? [list] : [];
            var structured =
              list.find(function (item) {
                return item.synced && cleanLyricLines(item.line).length;
              }) ||
              list.find(function (item) {
                return cleanLyricLines(item.line).length;
              });
            if (structured)
              return {
                lines: structured.line,
                synced: !!structured.synced,
                offset: Number(structured.offset) || 0,
                source: 'Navidrome',
              };
            return classicLyricsByTrack(track).then(function (result) {
              return { rawText: result.rawText || '', synced: false, source: 'Navidrome' };
            });
          })
          .catch(function () {
            return classicLyricsByTrack(track).then(function (result) {
              return { rawText: result.rawText || '', synced: false, source: 'Navidrome' };
            });
          });
      })
      .then(function (result) {
        var editable = editableLyricsText(result);
        if (!editable) throw Error('No se encontró una letra disponible para importar.');
        return { text: editable, synced: !!result.synced, source: result.source || 'Navidrome' };
      });
  }
  function loadLyrics(track) {
    var request = ++lyricsRequestId;
    lyricsLines = [];
    activeLyricIndex = -1;
    el.npLyrics.textContent = 'Buscando letra sincronizada…';
    function catalogSong() {
      var all = catalogSongs(),
        key = track && (track.catalogKey || currentCatalogKey);
      return (
        all.find(function (s) {
          return key && String(s.key) === String(key);
        }) ||
        all.find(function (s) {
          return track && s.navidromeId && String(s.navidromeId) === String(track.id);
        }) ||
        null
      );
    }
    var savedSong = catalogSong();
    if (savedSong && savedSong.instrumental) {
      setCatalogLyricStatus(track, false);
      showInstrumentalMarquee();
      return;
    }
    function showRaw(raw) {
      raw = cleanLyricRaw(raw);
      if (!raw) return false;
      var parsed = parseLrc(raw);
      if (parsed.lines.length) drawLyrics(parsed.lines, true, parsed.offset);
      else
        drawLyrics(
          raw.split(/\r?\n/).map(function (value) {
            return { value: value };
          }),
          false,
          0,
        );
      return true;
    }
    function fromSaved() {
      var song = catalogSong();
      if (!song) return Promise.resolve(null);
      if (String(song.lyricsText || '').trim()) return Promise.resolve({ rawText: song.lyricsText });
      var source = String(song.lyricsSource || song.lyricsUrl || song.lyricsPath || '').trim();
      try {
        var url = new URL(source, location.href);
        if (!/^https?:$/.test(url.protocol) || !/(\.lrc|\.txt)$/i.test(url.pathname))
          return Promise.resolve(null);
        return fetch(url.toString(), { cache: 'no-store' })
          .then(function (r) {
            if (!r.ok) throw Error('HTTP ' + r.status);
            return r.text();
          })
          .then(function (text) {
            text = String(text || '')
              .replace(/^\uFEFF/, '')
              .trim();
            if (text && song) {
              song.lyricsText = text;
              persistCatalog();
            }
            return text ? { rawText: text } : null;
          })
          .catch(function () {
            return null;
          });
      } catch (_) {
        return Promise.resolve(null);
      }
    }
    function fromClassic() {
      return classicLyricsByTrack(track).then(function (result) {
        return result && result.rawText ? { rawText: result.rawText } : null;
      });
    }
    function fromNavidrome() {
      return api('getLyricsBySongId', { id: track.id })
        .then(function (r) {
          var list = (r.lyricsList && r.lyricsList.structuredLyrics) || [];
          if (!Array.isArray(list)) list = list ? [list] : [];
          var synced =
            list.find(function (x) {
              return x.synced && Array.isArray(x.line) && x.line.length;
            }) ||
            list.find(function (x) {
              return Array.isArray(x.line) && x.line.length;
            });
          if (synced)
            return {
              lines: synced.line.map(function (x) {
                return { start: Number(x.start) || 0, value: x.value || '' };
              }),
              synced: !!synced.synced,
              offset: Number(synced.offset) || 0,
            };
          return fromClassic();
        })
        .catch(function () {
          return fromClassic();
        });
    }
    fromSaved()
      .then(function (saved) {
        if (saved) return saved;
        return fromNavidrome();
      })
      .then(function (result) {
        if (request !== lyricsRequestId || !displayTrack || String(displayTrack.id) !== String(track.id))
          return;
        if (result && result.lines) {
          setCatalogLyricStatus(track, true);
          drawLyrics(result.lines, result.synced, result.offset);
          return;
        }
        var raw = (result && result.rawText) || '';
        if (raw) {
          setCatalogLyricStatus(track, true);
          showRaw(raw);
          return;
        }
        setCatalogLyricStatus(track, false);
        drawLyrics([], false, 0);
      })
      .catch(function () {
        if (request === lyricsRequestId) drawLyrics([], false, 0);
      });
  }
