  function setStatus(message, error) {
    el.ndConnectionStatus.textContent = message;
    el.ndConnectionStatus.classList.toggle('nd-error', !!error);
  }
  function normalizedOrigin(value) {
    if (!value || location.protocol === 'file:')
      throw Error(
        'Abre el reproductor desde la dirección de red del PC y añade /app/; no abras index.html como archivo.',
      );
    var u;
    try {
      u = new URL(value);
    } catch (_) {
      throw Error('Escribe una dirección válida para el servidor.');
    }
    if (u.origin !== location.origin)
      throw Error(
        'La interfaz y Navidrome deben usar la misma dirección para evitar bloqueos del navegador. Usa la dirección del servidor y añade /app/.',
      );
    if (
      u.protocol !== 'https:' &&
      u.hostname !== 'localhost' &&
      u.hostname !== '127.0.0.1' &&
      !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.hostname)
    )
      throw Error('Usa HTTPS fuera de la red local o la dirección local del PC.');
    return u.origin;
  }
  function randomSalt() {
    var b = new Uint8Array(16);
    crypto.getRandomValues(b);
    return Array.from(b)
      .map(function (x) {
        return x.toString(16).padStart(2, '0');
      })
      .join('');
  }
  function md5(text) {
    var bytes = new TextEncoder().encode(text),
      total = Math.ceil((bytes.length + 9) / 64) * 64,
      padded = new Uint8Array(total);
    padded.set(bytes);
    padded[bytes.length] = 128;
    var bits = BigInt(bytes.length) * 8n;
    for (var li = 0; li < 8; li++) padded[total - 8 + li] = Number((bits >> BigInt(li * 8)) & 255n);
    var shifts = [
        7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
        5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15,
        21, 6, 10, 15, 21, 6, 10, 15, 21,
      ],
      k = [];
    for (var z = 0; z < 64; z++) k[z] = Math.floor(Math.abs(Math.sin(z + 1)) * 4294967296) | 0;
    var a0 = 0x67452301 | 0,
      b0 = 0xefcdab89 | 0,
      c0 = 0x98badcfe | 0,
      d0 = 0x10325476 | 0;
    function rot(x, n) {
      return (x << n) | (x >>> (32 - n));
    }
    for (var off = 0; off < total; off += 64) {
      var m = new Int32Array(16);
      for (var w = 0; w < 16; w++) {
        var p = off + w * 4;
        m[w] = padded[p] | (padded[p + 1] << 8) | (padded[p + 2] << 16) | (padded[p + 3] << 24) | 0;
      }
      var a = a0,
        b = b0,
        c = c0,
        d = d0;
      for (var i = 0; i < 64; i++) {
        var f, g;
        if (i < 16) {
          f = (b & c) | (~b & d);
          g = i;
        } else if (i < 32) {
          f = (d & b) | (~d & c);
          g = (5 * i + 1) % 16;
        } else if (i < 48) {
          f = b ^ c ^ d;
          g = (3 * i + 5) % 16;
        } else {
          f = c ^ (b | ~d);
          g = (7 * i) % 16;
        }
        var od = d;
        d = c;
        c = b;
        b = (b + rot((a + f + k[i] + m[g]) | 0, shifts[i])) | 0;
        a = od;
      }
      a0 = (a0 + a) | 0;
      b0 = (b0 + b) | 0;
      c0 = (c0 + c) | 0;
      d0 = (d0 + d) | 0;
    }
    function hex(v) {
      var s = '';
      for (var i = 0; i < 4; i++) s += ((v >>> (i * 8)) & 255).toString(16).padStart(2, '0');
      return s;
    }
    return hex(a0) + hex(b0) + hex(c0) + hex(d0);
  }
  function api(method, params) {
    if (!auth || !serverOrigin) return Promise.reject(Error('Conecta primero con Navidrome.'));
    var url = new URL('/rest/' + method + '.view', serverOrigin),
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
      var v = all[k];
      if (Array.isArray(v)) {
        url.searchParams.delete(k);
        v.forEach(function (x) {
          url.searchParams.append(k, String(x));
        });
      } else if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    });
    return fetch(url.toString(), { cache: 'no-store', headers: { Accept: 'application/json' } })
      .then(function (r) {
        if (!r.ok) throw Error('HTTP ' + r.status + ' al consultar Navidrome.');
        return r.json();
      })
      .then(function (d) {
        var x = d['subsonic-response'];
        if (!x) throw Error('Navidrome devolvió una respuesta no reconocida.');
        if (x.status !== 'ok') {
          var rejected = Error((x.error && x.error.message) || 'Navidrome rechazó la solicitud.');
          rejected.subsonicRejected = true;
          throw rejected;
        }
        return x;
      });
  }
  function connect() {
    var pass = el.ndPassword.value;
    username = el.ndUsername.value.trim();
    try {
      serverOrigin = normalizedOrigin(el.ndServer.value.trim() || location.origin);
    } catch (e) {
      setStatus(e.message, true);
      return;
    }
    if (!username) {
      setStatus('Escribe tu usuario de Navidrome.', true);
      return;
    }
    if (!pass && !auth) {
      setStatus('Escribe tu contraseña de Navidrome.', true);
      return;
    }
    el.ndConnect.disabled = true;
    setStatus('Conectando con Navidrome…', false);
    if (pass) {
      var salt = randomSalt();
      auth = { salt: salt, token: md5(pass + salt) };
    }
    api('ping', {})
      .then(function () {
        el.ndPassword.value = '';
        el.ndLogin.classList.add('nd-hidden');
        el.ndLibrary.classList.remove('nd-hidden');
        setStatus('Conectado. Preparando reproducción directa…', false);
        saveSession();
        playbackReportSupported = null;
        restoreLastPlayback();
        loadDirectIndex();
        startNowPlayingPolling();
      })
      .catch(function (e) {
        auth = null;
        setStatus('No se pudo conectar: ' + e.message, true);
      })
      .finally(function () {
        el.ndConnect.disabled = false;
      });
  }

  function saveSession() {
    var r = JSON.stringify({ serverOrigin: serverOrigin, username: username, auth: auth });
    sessionStorage.setItem(APP_KEY, r);
    if (el.ndRemember.checked) localStorage.setItem(REMEMBER_KEY, r);
    else localStorage.removeItem(REMEMBER_KEY);
  }
  function forgetSaved() {
    localStorage.removeItem(REMEMBER_KEY);
    sessionStorage.removeItem(APP_KEY);
    auth = null;
    username = '';
    el.ndPassword.value = '';
    el.ndLibrary.classList.add('nd-hidden');
    el.ndLogin.classList.remove('nd-hidden');
    el.ndRemember.checked = false;
    setStatus('Sesión guardada eliminada. Ingresa de nuevo para conectar.', false);
  }
  function disconnect() {
    localPlaybackClaimed = false;
    playbackStopped = true;
    suppressPauseReport = true;
    reportPlayback('stopped');
    stopNowPlayingPolling();
    el.ndAudio.pause();
    setTimeout(function () {
      suppressPauseReport = false;
    }, 900);
    el.ndAudio.removeAttribute('src');
    el.ndAudio.load();
    sessionStorage.removeItem(APP_KEY);
    auth = null;
    username = '';
    directIndexReady = false;
    directTrackByKey = {};
    el.ndLibrary.classList.add('nd-hidden');
    el.ndLogin.classList.remove('nd-hidden');
    el.ndPassword.value = '';
    decorateRows();
    setStatus('Sesión desconectada.', false);
  }

  // Arreglo 2026-11-27 (TV Gym): si al abrir la app Navidrome todavía no responde (el PC despertando, el
  // televisor sin red aún), antes se borraba la sesión y el botón DJ abría la ventana de contraseña. Ahora,
  // mientras Navidrome no rechace la clave, la sesión guardada se conserva y se reintenta sola.
  var sessionRetryDelay = 0,
    sessionRetryTimer = null;
  function retrySessionLater() {
    if (sessionRetryDelay >= 15000 && Date.now() - sessionRetryStarted > 30 * 60 * 1000) return false;
    if (!sessionRetryDelay) sessionRetryStarted = Date.now();
    sessionRetryDelay = Math.min(15000, (sessionRetryDelay || 1000) * 2);
    clearTimeout(sessionRetryTimer);
    sessionRetryTimer = setTimeout(restoreSession, sessionRetryDelay);
    setStatus('Esperando a Navidrome… se reconecta solo.', false);
    return true;
  }
  var sessionRetryStarted = 0,
    sessionWasRejected = false;
  window.addEventListener('online', function () {
    if (sessionRetryTimer) {
      clearTimeout(sessionRetryTimer);
      sessionRetryTimer = setTimeout(restoreSession, 500);
    }
  });
  function savedSession() {
    try {
      var saved =
        JSON.parse(localStorage.getItem(REMEMBER_KEY) || 'null') ||
        JSON.parse(sessionStorage.getItem(APP_KEY) || 'null');
      return saved && saved.auth && saved.username && saved.serverOrigin ? saved : null;
    } catch (_) {
      return null;
    }
  }
  function restoreSession() {
    sessionRetryTimer = null;
    var saved = null;
    try {
      saved =
        JSON.parse(localStorage.getItem(REMEMBER_KEY) || 'null') ||
        JSON.parse(sessionStorage.getItem(APP_KEY) || 'null');
    } catch (_) {}
    if (!saved || !saved.auth || !saved.username || !saved.serverOrigin) return;
    serverOrigin = saved.serverOrigin;
    username = saved.username;
    auth = saved.auth;
    el.ndServer.value = serverOrigin;
    el.ndUsername.value = username;
    el.ndRemember.checked = !!localStorage.getItem(REMEMBER_KEY);
    api('ping', {})
      .then(function () {
        var retried = sessionRetryDelay > 0;
        sessionRetryDelay = 0;
        el.ndLogin.classList.add('nd-hidden');
        el.ndLibrary.classList.remove('nd-hidden');
        setStatus('Sesión restaurada. Preparando reproducción directa…', false);
        playbackReportSupported = null;
        // Si mientras se reintentaba ya empezó a sonar algo (por ejemplo el DJ), no se reemplaza.
        if (!(retried && (localPlaybackClaimed || !el.ndAudio.paused))) restoreLastPlayback();
        loadDirectIndex();
        startNowPlayingPolling();
      })
      .catch(function (error) {
        if (!(error && error.subsonicRejected) && retrySessionLater()) return;
        sessionRetryDelay = 0;
        sessionWasRejected = !!(error && error.subsonicRejected);
        auth = null;
        sessionStorage.removeItem(APP_KEY);
        el.ndLogin.classList.remove('nd-hidden');
        setStatus('La sesión anterior venció o Navidrome no está disponible. Vuelve a conectar.', true);
        decorateRows();
      });
  }

