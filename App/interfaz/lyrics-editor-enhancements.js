(function () {
  'use strict';

  var dialog = document.getElementById('songEditorDialog');
  var lyricsCheck = document.getElementById('songEditLyrics');
  var lyricsText = document.getElementById('songEditLyricsText');
  var saveButton = document.getElementById('songEditorSave');
  var currentSongKey = '';

  if (!dialog || !lyricsCheck || !lyricsText || !saveButton) return;

  var style = document.createElement('style');
  style.textContent = [
    '.lyricsEditorActions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:7px 0 12px}',
    '.lyricsEditorActions .editorOrigin{margin:0}',
    '.lyricsinstrumental{color:var(--sky,#72dfff)}',
    '.lyricsCell{display:flex;align-items:center;gap:5px;flex-wrap:wrap}',
    '.instrumentalToggle{font-size:10px;padding:5px}',
    '#npLyrics.is-instrumental{overflow:hidden!important;position:relative}',
    '.np-instrumental-marquee{position:relative;width:100%;height:100%;min-height:100%;overflow:hidden;display:flex;justify-content:center}',
    '.np-instrumental-marquee-track{position:absolute;top:100%;margin:0;color:#7fe6ed;font:clamp(5px,.72vw,10px)/1.08 ui-monospace,Consolas,monospace;white-space:pre;text-align:center;filter:drop-shadow(0 0 5px #55cce055);animation:np-instrumental-scroll 30s linear infinite;will-change:transform}',
    '.np-player:not(.is-playing) .np-instrumental-marquee-track{animation-play-state:paused}',
    '@keyframes np-instrumental-scroll{from{transform:translateY(0)}to{transform:translateY(calc(-100% - 100%))}}',
    '@media(max-width:700px){.np-instrumental-marquee-track{font-size:5px}}',
  ].join('');
  document.head.appendChild(style);

  var instrumentalLabel = document.createElement('label');
  instrumentalLabel.className = 'editorCheck';
  instrumentalLabel.innerHTML = '<input id="songEditInstrumental" type="checkbox"> Instrumental (sin letra)';
  lyricsCheck.closest('label').insertAdjacentElement('afterend', instrumentalLabel);
  var instrumentalCheck = document.getElementById('songEditInstrumental');

  var importActions = document.createElement('div');
  importActions.className = 'lyricsEditorActions';
  importActions.innerHTML =
    '<button type="button" id="songEditImportLyrics">\u2193 Importar letra disponible</button><span id="songEditImportLyricsStatus" class="editorOrigin" aria-live="polite"></span>';
  lyricsText.closest('label').insertAdjacentElement('afterend', importActions);
  var importButton = document.getElementById('songEditImportLyrics');
  var importStatus = document.getElementById('songEditImportLyricsStatus');

  function catalog() {
    return window.__musicCatalogBridge && window.__musicCatalogBridge.getCatalog
      ? window.__musicCatalogBridge.getCatalog()
      : null;
  }
  function songs() {
    var data = catalog();
    return data && Array.isArray(data.songs) ? data.songs : [];
  }
  function findCurrentSong() {
    var title = (document.getElementById('songEditTitle') || {}).value || '';
    var artist = (document.getElementById('songEditArtist') || {}).value || '';
    var album = (document.getElementById('songEditAlbum') || {}).value || '';
    var list = songs();
    return (
      list.find(function (song) {
        return String(song.key) === String(currentSongKey);
      }) ||
      list.find(function (song) {
        return (
          String(song.title || '') === title &&
          String(song.artist || '') === artist &&
          String(song.album || '') === album
        );
      }) ||
      list.find(function (song) {
        return String(song.title || '') === title && String(song.artist || '') === artist;
      }) ||
      null
    );
  }
  function persistAndRender() {
    var bridge = window.__musicCatalogBridge,
      data = catalog();
    if (bridge && bridge.setCatalog && data) bridge.setCatalog(data);
  }
  function refreshLyrics(key) {
    if (window.personalMusicPlayer && window.personalMusicPlayer.refreshLyrics)
      window.personalMusicPlayer.refreshLyrics(key);
  }
  function syncEditorState() {
    if (!dialog.open) return;
    currentSongKey = '';
    var song = findCurrentSong();
    if (!song) return;
    currentSongKey = String(song.key || '');
    instrumentalCheck.checked = !!song.instrumental;
    if (song.instrumental) lyricsCheck.checked = false;
    importStatus.textContent = '';
  }

  new MutationObserver(syncEditorState).observe(dialog, { attributes: true, attributeFilter: ['open'] });
  instrumentalCheck.addEventListener('change', function () {
    if (this.checked) lyricsCheck.checked = false;
  });
  lyricsCheck.addEventListener('change', function () {
    if (this.checked) instrumentalCheck.checked = false;
  });

  importButton.addEventListener('click', function () {
    var song = findCurrentSong();
    if (!song) {
      importStatus.textContent = 'No se pudo identificar la canción abierta.';
      return;
    }
    if (!window.personalMusicPlayer || !window.personalMusicPlayer.importLyrics) {
      importStatus.textContent = 'El importador aún no está disponible. Recarga la página.';
      return;
    }
    importButton.disabled = true;
    importStatus.textContent = 'Importando la letra disponible…';
    window.personalMusicPlayer
      .importLyrics(song.key)
      .then(function (result) {
        lyricsText.value = result.text || '';
        lyricsCheck.checked = !!lyricsText.value;
        instrumentalCheck.checked = false;
        importStatus.textContent =
          (result.synced ? 'Letra sincronizada' : 'Letra sin sincronizar') +
          ' importada. Puedes corregirla antes de guardar.';
      })
      .catch(function (error) {
        importStatus.textContent =
          error && error.message ? error.message : 'No se pudo importar la letra disponible.';
      })
      .then(function () {
        importButton.disabled = false;
      });
  });

  saveButton.addEventListener('click', function () {
    var song = findCurrentSong();
    if (!song) return;
    song.instrumental = !!instrumentalCheck.checked;
    if (song.instrumental) {
      song.lyrics = false;
      song.lyricsDetected = false;
    }
    persistAndRender();
    refreshLyrics(song.key);
  });

  function enhanceLyricsCells() {
    document.querySelectorAll('.track[data-song-key] .lyricsCell').forEach(function (cell) {
      var row = cell.closest('.track'),
        key = row && row.dataset.songKey;
      if (!key) return;
      var song = songs().find(function (item) {
        return String(item.key) === String(key);
      });
      if (!song) return;
      var old = cell.querySelector('.instrumentalToggle');
      if (song.instrumental) {
        if (cell.querySelector('.lyricsinstrumental') && old && old.dataset.action === 'off') return;
        cell.innerHTML =
          '<span class="lyricsinstrumental">Instrumental</span><button type="button" class="instrumentalToggle" data-key="' +
          String(key).replace(/&/g, '&amp;').replace(/"/g, '&quot;') +
          '" data-action="off">Volver a letra pendiente</button>';
      } else if (!cell.querySelector('.lyricsyes')) {
        if (!old) {
          var button = document.createElement('button');
          button.type = 'button';
          button.className = 'instrumentalToggle';
          button.dataset.key = key;
          button.dataset.action = 'on';
          button.textContent = 'Instrumental';
          cell.appendChild(button);
        }
      } else if (old) {
        old.remove();
      }
    });
  }
  var table = document.getElementById('list');
  if (table) new MutationObserver(enhanceLyricsCells).observe(table, { childList: true, subtree: true });
  enhanceLyricsCells();

  document.addEventListener(
    'click',
    function (event) {
      var button = event.target.closest('.instrumentalToggle');
      if (!button) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      var song = songs().find(function (item) {
        return String(item.key) === String(button.dataset.key);
      });
      if (!song) return;
      song.instrumental = button.dataset.action === 'on';
      if (song.instrumental) {
        song.lyrics = false;
        song.lyricsDetected = false;
      }
      persistAndRender();
      refreshLyrics(song.key);
    },
    true,
  );
})();
