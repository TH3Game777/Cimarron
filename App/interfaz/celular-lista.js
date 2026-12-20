// Lista compacta en el celular (añadido 2026-12-02, hilo "Mejorar Cimarrón en el iPhone"). Archivo aparte:
// no cambia ninguna función existente. Solo en pantallas angostas (≤ 760 px): cada canción ocupa una fila
// (▶, portada, título, artista y duración) y lo de gestión (favorito, playlist, videoclips, letra,
// instrumental, año, género…) queda detrás del botón ⋯ de esa fila. En PC y televisores no hace nada.
(function () {
  'use strict';
  var query = window.matchMedia ? window.matchMedia('(max-width: 760px)') : null,
    open = new Set();
  function apply() {
    document.documentElement.classList.toggle('cel-lista', !!(query && query.matches));
    if (query && query.matches) decorate();
  }
  function decorate() {
    var rows = document.querySelectorAll('.track[data-song-key]');
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i],
        key = row.getAttribute('data-song-key');
      if (!row.querySelector(':scope > .celMas')) {
        var more = document.createElement('button');
        more.type = 'button';
        more.className = 'celMas';
        more.setAttribute('aria-label', 'Más opciones de esta canción');
        more.title = 'Más opciones';
        more.textContent = '⋯';
        row.appendChild(more);
      }
      var isOpen = open.has(key);
      row.classList.toggle('celAbierta', isOpen);
      row.querySelector(':scope > .celMas').setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    }
  }
  document.addEventListener(
    'click',
    function (event) {
      var more = event.target && event.target.closest && event.target.closest('.celMas');
      if (!more) return;
      event.preventDefault();
      event.stopPropagation();
      var row = more.closest('.track[data-song-key]'),
        key = row && row.getAttribute('data-song-key');
      if (!key) return;
      if (open.has(key)) open.delete(key);
      else open.add(key);
      decorate();
    },
    true,
  );
  var pending = 0;
  new MutationObserver(function () {
    if (pending || !(query && query.matches)) return;
    pending = requestAnimationFrame(function () {
      pending = 0;
      decorate();
    });
  }).observe(document.documentElement, { childList: true, subtree: true });
  if (query) {
    if (query.addEventListener) query.addEventListener('change', apply);
    else if (query.addListener) query.addListener(apply);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply);
  else apply();
})();
