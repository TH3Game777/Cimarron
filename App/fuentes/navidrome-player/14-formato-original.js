  // Formato original (añadido 2026-11-26). Regla del usuario: todos los reproductores suenan con el archivo
  // original (FLAC), sin convertir. Solo si un equipo no puede abrir FLAC (el navegador dice que no lo
  // soporta, o falla al decodificarlo y el MP3 sí suena) ese equipo entra en excepción y recibe MP3. La
  // excepción se guarda en el propio equipo, se ve en Configuración y se puede quitar con "Volver a probar FLAC".
  var ORIGINAL_FORMAT_EXCEPTION_KEY = 'cimarronExcepcionMp3V1',
    originalFormatRetryKey = '';
  var FLAC_DECODE_FAILING_TV = /Tizen|SMART-TV|SmartTV|Web0S|webOS|NetCast/i.test(navigator.userAgent || '');
  function originalFormatException() {
    try {
      return localStorage.getItem(ORIGINAL_FORMAT_EXCEPTION_KEY) === '1';
    } catch (_) {
      return false;
    }
  }
  function setOriginalFormatException(active) {
    try {
      if (active) localStorage.setItem(ORIGINAL_FORMAT_EXCEPTION_KEY, '1');
      else localStorage.removeItem(ORIGINAL_FORMAT_EXCEPTION_KEY);
    } catch (_) {}
    showOriginalFormatSetting();
  }
  function browserRejectsFlac() {
    try {
      var probe = document.createElement('audio');
      return !probe.canPlayType('audio/flac') && !probe.canPlayType('audio/x-flac');
    } catch (_) {
      return false;
    }
  }
  // Llamada al fallar el audio (cambiada 2026-11-27 a pedido del usuario). Si falla el original por formato
  // (código 3 o 4): 1) se reintenta el MISMO FLAC (en televisores "un solo FLAC" ese reintento ya lo hizo
  // 14-un-solo-flac.js); 2) si vuelve a fallar, se averigua el motivo (respuesta de Navidrome, cabecera del
  // archivo, error del navegador), se reporta a Estadísticas → "Fallos de FLAC" y solo entonces suena el MP3
  // de esa canción. Si el navegador además dice no soportar FLAC, el equipo queda en excepción para siempre.
  var originalFormatTries = {};
  function retryOriginalAsMp3(audio, code) {
    if ((code !== 3 && code !== 4) || isIOSDevice() || !auth || !currentTrack || currentTrack.offlineUrl) return false;
    if (radioPlayback || audio !== el.ndAudio || originalFormatException()) return false;
    var raw = roomStreamUrl(currentTrack),
      mp3 = roomStreamUrl(currentTrack, true),
      key = String(currentTrack.id || '');
    if (audio.getAttribute('src') !== raw || originalFormatRetryKey === key) return false;
    var track = currentTrack,
      position = Number(audio.currentTime) || 0,
      failure = { code: code, msg: String((audio.error && audio.error.message) || '').slice(0, 200) },
      retriedBefore = typeof singleFlacRetryKey !== 'undefined' && singleFlacRetryKey === key + '|' + raw;
    originalFormatTries[key] = (originalFormatTries[key] || 0) + 1;
    if (originalFormatTries[key] === 1 && !retriedBefore) {
      setTrackAudioMessage('El FLAC no abrió a la primera; reintentando el mismo FLAC…');
      originalFormatReload(audio, track, raw, position);
      return true;
    }
    originalFormatRetryKey = key;
    var unsupported = browserRejectsFlac(),
      // 2026-12-08 (el usuario): fuera de la multisala el televisor ya no queda en MP3 para siempre; en la sala
      // sí recibe MP3 (14-y-tv-mp3-en-sala.js). Aquí solo queda en excepción el que no soporta FLAC.
      permanent = unsupported,
      report = flacFailureReport(track, raw, failure, unsupported);
    audio.addEventListener(
      'playing',
      function () {
        if (currentTrack !== track || audio.getAttribute('src') !== mp3) return;
        report.finish('sonó en MP3');
        if (permanent) {
          setOriginalFormatException(true);
          setTrackAudioMessage('Este equipo no reproduce FLAC: queda en excepción y recibe MP3 (ver Configuración).');
        } else setTrackAudioMessage('El FLAC de esta canción falló dos veces (motivo en Estadísticas); suena en MP3 solo esta vez.');
      },
      { once: true },
    );
    audio.addEventListener(
      'error',
      function () {
        if (audio.getAttribute('src') === mp3) report.finish('el MP3 también falló');
      },
      { once: true },
    );
    setTimeout(function () {
      report.finish('el MP3 no llegó a sonar');
    }, 25000);
    setTrackAudioMessage('El FLAC falló dos veces; revisando el motivo y probando MP3…');
    originalFormatReload(audio, track, mp3, position);
    return true;
  }
  function originalFormatReload(audio, track, url, position) {
    if (position > 1)
      audio.addEventListener(
        'loadedmetadata',
        function () {
          if (el.ndAudio !== audio || audio.getAttribute('src') !== url) return;
          try {
            audio.currentTime = Math.min(position, Math.max(0, Number(audio.duration) || position));
          } catch (_) {}
        },
        { once: true },
      );
    if (audio.getAttribute('src') === url) audio.removeAttribute('src');
    audio.src = url;
    audio.load();
    // Fuera de las salas suena de una vez (si el fallo fue al arrancar, el ▶ ya se había pulsado).
    var room = window.personalMusicMultiroom;
    if (!playbackStopped && !(room && ((room.isLeader && room.isLeader()) || (room.isFollower && room.isFollower()))))
      setTimeout(function () {
        if (currentTrack === track && el.ndAudio === audio && audio.paused && !playbackStopped)
          playCurrentTrackAudio().catch(function () {});
      }, 0);
  }
  // Reporte de un FLAC que no se pudo reproducir: pide los primeros 64 KB del mismo archivo para saber si
  // el problema es del servidor, del archivo o del equipo, y lo manda a /api/diagnostico (tipo "flac-fallo").
  // Si el servidor no responde, queda guardado en este equipo y se reenvía después.
  var FLAC_FAILURES_PENDING_KEY = 'cimarronFallosFlacPendientesV1';
  function flacFailureReport(track, url, failure, permanent) {
    var entry = {
        t: 'flac-fallo',
        at: Date.now(),
        cancion: String(track.title || ''),
        artista: String(track.artist || ''),
        album: String(track.album || ''),
        catalogKey: String(track.catalogKey || ''),
        navidromeId: String(track.id || ''),
        code: failure.code,
        msg: failure.msg,
        flacSoportado: !permanent,
        intentos: 2,
      },
      sent = false,
      probe = flacFailureProbe(url, failure).then(function (found) {
        Object.keys(found).forEach(function (name) {
          entry[name] = found[name];
        });
      });
    return {
      finish: function (result) {
        if (sent) return;
        sent = true;
        entry.resultado = result;
        probe.then(function () {
          sendFlacFailures([entry]);
        });
      },
    };
  }
  function flacFailureProbe(url, failure) {
    var detail = failure.msg ? ' (' + failure.msg + ')' : '';
    if (!window.fetch) return Promise.resolve({ motivo: 'Código ' + failure.code + detail + '; no se pudo revisar el archivo.' });
    var found = {};
    return fetch(url, { headers: { Range: 'bytes=0-65535' }, cache: 'no-store' })
      .then(function (response) {
        found.http = response.status;
        found.tipo = String(response.headers.get('Content-Type') || '');
        found.tamano = Number(String(response.headers.get('Content-Range') || '').split('/')[1]) || Number(response.headers.get('Content-Length')) || 0;
        return response.ok ? response.arrayBuffer() : null;
      })
      .then(function (buffer) {
        var head = buffer ? new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength)) : [];
        found.cabecera = Array.prototype.map
          .call(head, function (b) {
            return b >= 32 && b < 127 ? String.fromCharCode(b) : '.';
          })
          .join('');
        if (found.http >= 400) found.motivo = 'Navidrome respondió HTTP ' + found.http + ': el archivo no está disponible en el servidor.';
        else if (!buffer || !buffer.byteLength) found.motivo = 'El archivo llegó vacío desde Navidrome.';
        else if (found.cabecera !== 'fLaC' && found.cabecera.slice(0, 3) !== 'ID3')
          found.motivo = 'El archivo no parece FLAC: empieza con «' + found.cabecera + '» (tipo ' + (found.tipo || 'desconocido') + ').';
        else if (failure.code === 3)
          found.motivo = 'El archivo llega bien, pero este equipo no pudo decodificar el FLAC (código 3' + detail + ').';
        else found.motivo = 'El archivo llega bien, pero este equipo no lo aceptó como fuente de audio (código 4' + detail + ').';
        return found;
      })
      .catch(function (error) {
        found.http = found.http || 0;
        found.motivo = 'Sin respuesta de Navidrome al revisar el archivo (' + String((error && error.message) || error).slice(0, 120) + ').';
        return found;
      });
  }
  function sendFlacFailures(entries) {
    var pending = [];
    try {
      pending = JSON.parse(localStorage.getItem(FLAC_FAILURES_PENDING_KEY) || '[]');
    } catch (_) {}
    if (!Array.isArray(pending)) pending = [];
    var batch = pending.concat(entries || []).slice(-50);
    if (!batch.length || !window.fetch) return;
    function keep(items) {
      try {
        if (items.length) localStorage.setItem(FLAC_FAILURES_PENDING_KEY, JSON.stringify(items));
        else localStorage.removeItem(FLAC_FAILURES_PENDING_KEY);
      } catch (_) {}
    }
    keep(batch);
    fetch('/api/diagnostico', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        equipo: deviceName || defaultDeviceName(),
        version: typeof singleFlacDiagVersion === 'string' ? singleFlacDiagVersion : '',
        eventos: batch,
      }),
    }).then(
      function (response) {
        if (response.ok) keep([]);
      },
      function () {},
    );
  }
  setTimeout(function () {
    sendFlacFailures([]);
  }, 20000);
  function showOriginalFormatSetting() {
    var box = document.getElementById('originalFormatSetting');
    if (!box) return;
    var exception = originalFormatException(), unsupported = browserRejectsFlac();
    box.querySelector('span').textContent = exception
      ? 'Formato en este equipo: MP3 (excepción guardada)'
      : unsupported
        ? 'Formato en este equipo: MP3 (el navegador no indica soporte FLAC)'
        : 'Formato en este equipo: original (FLAC)';
    box.querySelector('button').hidden = !exception;
  }
  function installOriginalFormatSetting() {
    var panel = document.querySelector('#settingsMenu .settingsPanel');
    if (!panel || document.getElementById('originalFormatSetting')) return;
    var box = document.createElement('div');
    box.id = 'originalFormatSetting';
    box.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:10px';
    box.innerHTML = '<span></span><button type="button" hidden>Volver a probar FLAC</button>';
    box.querySelector('button').onclick = function () {
      originalFormatRetryKey = '';
      setOriginalFormatException(false);
    };
    panel.appendChild(box);
    showOriginalFormatSetting();
  }
  installOriginalFormatSetting();
