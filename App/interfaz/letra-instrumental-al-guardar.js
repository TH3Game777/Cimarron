// Visual instrumental al guardar (añadido 2026-11-26).
// Cuando la canción que se ve en el reproductor se marca (o desmarca) como instrumental —en el
// editor de la canción, con el botón «Instrumental» de la tabla o desde otro equipo— la letra se
// recarga al momento: aparece el visual de «lrcs instrumental.txt» sin cambiar de canción.
// No modifica nada existente: solo observa y usa la API pública del reproductor.
(function () {
  'use strict';
  var ultimoArreglo = '';

  function revisar() {
    var player = window.personalMusicPlayer,
      bridge = window.__musicCatalogBridge,
      lyrics = document.getElementById('npLyrics');
    if (!player || !player.displayedCatalogKey || !player.refreshDisplayedLyrics || !bridge || !lyrics) return;
    var key = player.displayedCatalogKey();
    if (!key) return;
    var song = (bridge.getSongs() || []).find(function (s) {
      return String(s.key) === key;
    });
    if (!song) return;
    var quiere = !!song.instrumental,
      muestra = lyrics.classList.contains('is-instrumental') && !!lyrics.querySelector('.np-instrumental-marquee');
    if (quiere === muestra) {
      ultimoArreglo = '';
      return;
    }
    var marca = key + '|' + quiere;
    if (ultimoArreglo === marca) return; // ya se pidió; esperar a que la letra termine de cargar
    ultimoArreglo = marca;
    player.refreshDisplayedLyrics(key);
  }

  function pronto() {
    setTimeout(revisar, 0);
  }
  window.addEventListener(
    'click',
    function (event) {
      var t = event.target;
      if (t && t.closest && t.closest('#songEditorSave, .instrumentalToggle')) pronto();
    },
    true,
  );
  setInterval(function () {
    if (!document.hidden) revisar();
  }, 1500);
})();
