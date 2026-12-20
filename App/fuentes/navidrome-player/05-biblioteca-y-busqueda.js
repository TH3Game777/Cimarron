  function arr(x) {
    return !x ? [] : Array.isArray(x) ? x : [x];
  }
  function loadAlbums(reset) {
    if (!auth) {
      setStatus('Conecta primero con Navidrome.', true);
      return;
    }
    if (reset) {
      albumOffset = 0;
      el.ndAlbums.innerHTML = '';
      el.ndMoreAlbums.classList.add('nd-hidden');
    }
    setStatus('Cargando álbumes…', false);
    api('getAlbumList2', { type: 'alphabeticalByName', size: 48, offset: albumOffset })
      .then(function (d) {
        var list = arr(d.albumList2 && d.albumList2.album);
        renderAlbums(list);
        albumOffset += list.length;
        el.ndMoreAlbums.classList.toggle('nd-hidden', list.length < 48);
        setStatus(list.length ? 'Álbumes cargados desde Navidrome.' : 'No hay más álbumes.', false);
      })
      .catch(function (e) {
        setStatus('No se pudieron cargar los álbumes: ' + e.message, true);
      });
  }
  // 300 px para listas; el reproductor pide 1000 px (antes salía pixelada, 2026-11-24).
  function coverUrl(id, size) {
    return apiUrl('getCoverArt', { id: id, size: size || 300 });
  }
  function apiUrl(method, params) {
    var u = new URL('/rest/' + method + '.view', serverOrigin),
      all = Object.assign(
        {
          u: username,
          t: auth.token,
          s: auth.salt,
          v: '1.16.1',
          c: deviceName || 'BibliotecaMusical',
          f: 'json',
        },
        params || {},
      );
    Object.keys(all).forEach(function (k) {
      u.searchParams.set(k, String(all[k]));
    });
    return u.toString();
  }
  function renderAlbums(list) {
    if (!list.length && !albumOffset) {
      el.ndAlbums.innerHTML = '<p class="nd-empty">No se encontraron álbumes.</p>';
      return;
    }
    list.forEach(function (a) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'nd-album';
      if (a.coverArt) {
        var im = document.createElement('img');
        im.alt = '';
        im.loading = 'lazy';
        im.src = coverUrl(a.coverArt);
        b.appendChild(im);
      } else {
        var ph = document.createElement('span');
        ph.className = 'nd-cover-placeholder';
        ph.textContent = '♫';
        b.appendChild(ph);
      }
      var name = document.createElement('span');
      name.className = 'nd-album-label';
      name.textContent = a.name || 'Álbum sin título';
      var artist = document.createElement('small');
      artist.textContent = a.artist || 'Artista desconocido';
      b.appendChild(name);
      b.appendChild(artist);
      b.onclick = function () {
        showAlbum(a.id, a.name);
      };
      el.ndAlbums.appendChild(b);
    });
  }
  function showAlbum(id, name) {
    el.ndResultsTitle.textContent = name || 'Canciones del álbum';
    el.ndResults.innerHTML = '<p class="nd-empty">Cargando canciones…</p>';
    api('getAlbum', { id: id })
      .then(function (d) {
        var a = d.album || {};
        renderTracks(arr(a.song), a.name || name || 'Álbum');
      })
      .catch(function (e) {
        el.ndResults.innerHTML = '<p class="nd-empty">No se pudo abrir el álbum.</p>';
        setStatus('Error al cargar el álbum: ' + e.message, true);
      });
  }
  function searchSongs(q) {
    if (!q) {
      setStatus('Escribe algo para buscar.', true);
      return Promise.resolve([]);
    }
    var linkingKey = String(catalogLinkTargetKey || '');
    setStatus('Buscando en Navidrome…', false);
    el.ndResultsTitle.textContent = linkingKey
      ? 'Vincular con canción de la biblioteca'
      : 'Resultados de búsqueda';
    el.ndResults.innerHTML = '<p class="nd-empty">Buscando canciones…</p>';
    return api('search3', {
      query: q,
      songCount: 100,
      songOffset: 0,
      albumCount: 0,
      albumOffset: 0,
      artistCount: 0,
      artistOffset: 0,
    })
      .then(function (d) {
        var list = arr(d.searchResult3 && d.searchResult3.song);
        renderTracks(list, 'Resultados');
        if (linkingKey)
          setStatus(
            list.length
              ? 'Elige la pista correcta y pulsa «Vincular y reproducir» para guardarla.'
              : 'Navidrome no encontró esta canción. Puedes escanear su biblioteca y volver a buscar.',
            !list.length,
          );
        else
          setStatus(
            list.length ? list.length + ' canciones encontradas.' : 'No se encontraron canciones.',
            false,
          );
        return list;
      })
      .catch(function (e) {
        setStatus('La búsqueda falló: ' + e.message, true);
        throw e;
      });
  }
  function startNavidromeLibraryScan() {
    if (navidromeScanInProgress) return;
    var query = el.ndSearch.value.trim(),
      button = el.ndResults.querySelector('.nd-scan-library');
    navidromeScanInProgress = true;
    if (button) {
      button.disabled = true;
      button.textContent = 'Escaneando…';
    }
    setStatus('Solicitando un escaneo incremental a Navidrome…', false);
    function poll(attempt) {
      return api('getScanStatus', {}).then(function (data) {
        var status = data.scanStatus || {};
        if (!status.scanning) return status;
        if (attempt >= 180) throw Error('Navidrome sigue escaneando. Espera un poco y vuelve a buscar.');
        setStatus(
          'Navidrome está escaneando su biblioteca…' +
            (status.count ? ' ' + Number(status.count).toLocaleString('es') + ' elementos revisados.' : ''),
          false,
        );
        return new Promise(function (resolve) {
          setTimeout(resolve, 1500);
        }).then(function () {
          return poll(attempt + 1);
        });
      });
    }
    api('startScan', {})
      .catch(function (startError) {
        return api('getScanStatus', {}).then(function (data) {
          if (data.scanStatus && data.scanStatus.scanning) return null;
          throw startError;
        });
      })
      .then(function () {
        setStatus('Escaneo iniciado. Esperando a que termine…', false);
        return new Promise(function (resolve) {
          setTimeout(resolve, 1200);
        }).then(function () {
          return poll(0);
        });
      })
      .then(function () {
        navidromeScanInProgress = false;
        setStatus('Escaneo terminado. Buscando la canción…', false);
        return searchSongs(query);
      })
      .catch(function (error) {
        navidromeScanInProgress = false;
        if (button) {
          button.disabled = false;
          button.textContent = 'Escanear biblioteca de Navidrome';
        }
        var message = /admin|forbidden|permission|privilege|403/i.test(error.message)
          ? 'Tu cuenta de Navidrome necesita permisos de administrador para iniciar el escaneo. Inicia el escaneo desde Navidrome y vuelve a buscar.'
          : 'No se pudo completar el escaneo de Navidrome: ' + error.message;
        setStatus(message, true);
      });
  }
  function formatDuration(s) {
    s = Number(s || 0);
    return !Number.isFinite(s) || s <= 0
      ? ''
      : Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  }
  function durationSeconds(value) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
    var text = String(value || '').trim();
    if (!text) return 0;
    if (/^\d+(?:\.\d+)?$/.test(text)) {
      var numeric = Number(text);
      return Number.isFinite(numeric) && numeric > 0 ? numeric : 0;
    }
    var parts = text.split(':').map(Number);
    if ((parts.length === 2 || parts.length === 3) && parts.every(Number.isFinite)) {
      var seconds = 0;
      parts.forEach(function (part) {
        seconds = seconds * 60 + part;
      });
      return seconds > 0 ? seconds : 0;
    }
    return 0;
  }
  function trackDurationSeconds(track) {
    var duration = durationSeconds(track && track.duration);
    if (duration) return duration;
    if (track && currentTrack && String(track.id || '') === String(currentTrack.id || '') && el.ndAudio) {
      duration = durationSeconds(el.ndAudio.duration);
      if (duration) {
        track.duration = duration;
        return duration;
      }
    }
    var songs = catalogSongs(),
      key = String((track && (track.catalogKey || '')) || currentCatalogKey || ''),
      song =
        songs.find(function (item) {
          return key && String(item.key) === key;
        }) ||
        songs.find(function (item) {
          return track && track.id && String(item.navidromeId || '') === String(track.id);
        }) ||
        songs.find(function (item) {
          return track && norm(item.title) === norm(track.title) && norm(item.artist) === norm(track.artist);
        });
    duration = durationSeconds(song && song.duration);
    if (track && duration) track.duration = duration;
    return duration;
  }
  function formatRemaining(duration, position) {
    duration = durationSeconds(duration);
    position = Math.max(0, Number(position) || 0);
    return duration ? '-' + (formatDuration(Math.max(0, duration - position)) || '0:00') : '--:--';
  }
  function renderTracks(list, label) {
    el.ndResults.innerHTML = '';
    if (!list.length) {
      var empty = document.createElement('p');
      empty.className = 'nd-empty';
      empty.textContent = 'No hay canciones disponibles en Navidrome.';
      el.ndResults.appendChild(empty);
      if (catalogLinkTargetKey) {
        var hint = document.createElement('p');
        hint.className = 'nd-empty';
        hint.textContent = 'Es posible que Navidrome todavía no haya escaneado el archivo.';
        var scan = document.createElement('button');
        scan.type = 'button';
        scan.className = 'nd-scan-library';
        scan.textContent = navidromeScanInProgress ? 'Escaneando…' : 'Escanear biblioteca de Navidrome';
        scan.disabled = navidromeScanInProgress;
        scan.onclick = startNavidromeLibraryScan;
        el.ndResults.append(hint, scan);
      }
      return;
    }
    list.forEach(function (t, i) {
      var row = document.createElement('div');
      row.className = 'nd-track';
      if (catalogLinkTargetKey) row.classList.add('is-linking');
      var info = document.createElement('div');
      info.className = 'nd-track-info';
      var title = document.createElement('strong');
      title.textContent = t.title || 'Canción sin título';
      var sub = document.createElement('span');
      sub.textContent = [t.artist, t.album].filter(Boolean).join(' · ') || label || '';
      info.appendChild(title);
      info.appendChild(sub);
      var dur = document.createElement('span');
      dur.className = 'nd-duration';
      dur.textContent = formatDuration(t.duration);
      var play = document.createElement('button');
      play.type = 'button';
      play.className = 'nd-play';
      play.textContent = '▶';
      play.title = 'Reproducir ' + (t.title || '');
      play.setAttribute('aria-label', play.title);
      play.onclick = function () {
        playTrack(list, i);
      };
      row.appendChild(info);
      row.appendChild(dur);
      row.appendChild(play);
      if (catalogLinkTargetKey) {
        var targetKey = String(catalogLinkTargetKey),
          link = document.createElement('button');
        link.type = 'button';
        link.className = 'nd-link-track';
        link.textContent = 'Vincular y reproducir';
        link.title = 'Guardar esta pista como la asociación de Navidrome para la canción de tu biblioteca';
        link.onclick = function () {
          linkNavidromeTrack(targetKey, t);
        };
        row.appendChild(link);
      }
      el.ndResults.appendChild(row);
    });
  }
