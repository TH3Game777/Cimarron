// Diagnóstico de arranque (añadido 2026-11-24). Solo observa: mide cuánto tarda cada canción en sonar desde
// que se elige y separa la parte del servidor (primer dato que llega de Navidrome) de la del aparato
// (preparar y decodificar el audio). No cambia la reproducción. Se ve en Configuración → "Diagnóstico de
// arranque" y guarda las últimas 12 mediciones en este navegador (localStorage cimarronDiagnosticoArranqueV1).
(function () {
  'use strict';

  var KEY = 'cimarronDiagnosticoArranqueV1',
    pending = null,
    list = read();

  function read() {
    try {
      var saved = JSON.parse(localStorage.getItem(KEY) || '[]');
      return Array.isArray(saved) ? saved.slice(0, 12) : [];
    } catch (_) {
      return [];
    }
  }
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(list.slice(0, 12)));
    } catch (_) {}
  }
  function seconds(ms) {
    return ms >= 0 ? (ms / 1000).toFixed(1).replace('.', ',') + ' s' : '—';
  }
  function title() {
    var node = document.getElementById('ndNowTitle');
    return String((node && node.textContent) || 'Canción').slice(0, 60);
  }
  function deviceKind() {
    var ua = navigator.userAgent || '';
    if (/\bAFT[A-Z0-9]*\b|Fire TV/i.test(ua)) return 'Fire TV';
    if (/Echo|KF[A-Z]{2,}/.test(ua)) return 'Echo/Fire';
    if (/tizen|samsung|smart-?tv|web0s|webos/i.test(ua)) return 'Smart TV';
    if (/iPhone|iPad/i.test(ua)) return 'iPhone/iPad';
    if (/Android/i.test(ua)) return 'Android';
    return 'PC';
  }
  // Pide los primeros 64 KB de la misma dirección para medir solo al servidor (y lo corta enseguida).
  function probeServer(url, entry) {
    if (!url || /^blob:/.test(url) || !window.fetch) return;
    var controller = window.AbortController ? new AbortController() : null,
      started = performance.now();
    fetch(url, {
      headers: { Range: 'bytes=0-65535' },
      cache: 'no-store',
      signal: controller ? controller.signal : undefined,
    })
      .then(function (response) {
        entry.server = Math.round(performance.now() - started);
        entry.status = response.status;
        entry.type = String(response.headers.get('Content-Type') || '').replace(/;.*/, '');
        if (controller) controller.abort();
        save();
        render();
      })
      .catch(function () {});
  }
  function onTrack(event) {
    var key = String((event && event.detail && event.detail.key) || '');
    // El mismo aviso se repite al refrescar el favorito: no reinicia la medición en curso.
    if (pending && pending.key === key && performance.now() - pending.t0 < 60000) return;
    pending = { key: key, t0: performance.now(), at: Date.now(), marks: {} };
  }
  function onMedia(event) {
    var audio = event.target;
    if (!pending || !audio || audio.id !== 'ndAudio') return;
    var name = event.type;
    if (!pending.marks[name]) pending.marks[name] = Math.round(performance.now() - pending.t0);
    if (name !== 'playing') return;
    var src = audio.currentSrc || audio.getAttribute('src') || '',
      entry = {
        at: pending.at,
        title: title(),
        device: deviceKind(),
        total: pending.marks.playing,
        metadata: pending.marks.loadedmetadata == null ? -1 : pending.marks.loadedmetadata,
        canplay: pending.marks.canplay == null ? -1 : pending.marks.canplay,
        preloaded: pending.marks.loadstart == null,
        format: /[?&]format=mp3/.test(src)
          ? 'mp3 (convertido)'
          : /^blob:/.test(src)
            ? 'sin conexión'
            : 'original',
        server: -1,
      };
    pending = null;
    list.unshift(entry);
    list = list.slice(0, 12);
    save();
    render();
    if (!entry.preloaded) probeServer(src, entry);
  }
  function render() {
    var box = document.getElementById('cimarronDiagnosticoArranque');
    if (!box) return;
    var rows = list.map(function (e) {
      var hour = new Date(e.at).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' });
      return (
        '<li>' +
        hour +
        ' · <b>' +
        String(e.title).replace(/[<>&]/g, '') +
        '</b><br>sonó en <b>' +
        seconds(e.total) +
        '</b>' +
        (e.preloaded
          ? ' (estaba precargada)'
          : ' · servidor ' +
            seconds(e.server) +
            ' · datos listos ' +
            seconds(e.metadata) +
            ' · ' +
            e.format) +
        ' · ' +
        e.device +
        '</li>'
      );
    });
    box.querySelector('ol').innerHTML = rows.length ? rows.join('') : '<li>Aún no hay mediciones.</li>';
  }
  function install() {
    var panel = document.querySelector('#settingsMenu .settingsPanel');
    if (!panel || document.getElementById('cimarronDiagnosticoArranque')) return;
    var box = document.createElement('details');
    box.id = 'cimarronDiagnosticoArranque';
    box.style.cssText = 'margin-top:10px;font-size:13px';
    box.innerHTML =
      '<summary>Diagnóstico de arranque</summary>' +
      '<p style="margin:6px 0">Cuánto tarda cada canción en sonar en este equipo. "Servidor" es lo que tarda ' +
      'Navidrome en empezar a enviar el audio; el resto lo pone el aparato.</p>' +
      '<ol style="margin:0;padding-left:18px;max-height:220px;overflow:auto"></ol>' +
      '<button type="button" style="margin-top:6px">Borrar mediciones</button>';
    panel.appendChild(box);
    box.querySelector('button').onclick = function () {
      list = [];
      save();
      render();
    };
    render();
  }

  window.addEventListener('personal-music-track', onTrack);
  ['loadstart', 'loadedmetadata', 'canplay', 'playing'].forEach(function (name) {
    document.addEventListener(name, onMedia, true);
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install);
  else install();
})();
