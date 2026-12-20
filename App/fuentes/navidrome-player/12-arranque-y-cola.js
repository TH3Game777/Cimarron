  function addButton() {
    var actions = document.querySelector('.actions');
    if (!actions || document.querySelector('.nd-open')) return;
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'nd-open';
    b.textContent = '▶ Reproductor';
    b.onclick = function () {
      el.ndDialog.showModal();
      if (!auth) el.ndPassword.focus();
    };
    var refresh = document.getElementById('refreshBtn');
    actions.insertBefore(b, refresh ? refresh.nextSibling : actions.firstChild);
  }
  function decorateRows() {
    document.querySelectorAll('.track[data-song-key]').forEach(function (row) {
      var key = row.getAttribute('data-song-key'),
        b = row.querySelector('.nd-row-play');
      if (!b) {
        b = document.createElement('button');
        b.type = 'button';
        b.className = 'nd-row-play';
        b.textContent = '▶';
        b.onclick = function (e) {
          e.stopPropagation();
          playCatalogSong(row.getAttribute('data-song-key'));
        };
        var cell = row.querySelector('.titleCell');
        if (cell) cell.insertBefore(b, cell.firstChild);
      }
      var song = catalogSongs().find(function (x) {
          return String(x.key) === String(key);
        }),
        mapped = !!(directTrackByKey[key] || (song && song.navidromeId)),
        ready = mapped && !!auth;
      b.disabled = !!auth && !ready;
      b.title = ready
        ? 'Reproducir ahora'
        : auth
          ? 'Preparando coincidencia en Navidrome'
          : 'Conecta con Navidrome para reproducir';
      b.setAttribute('aria-label', b.title);
    });
  }

  function installQueueInspector() {
    if (!el.npPlayer || document.getElementById('npQueue')) return;
    var button = document.createElement('button');
    button.id = 'npQueue';
    button.type = 'button';
    button.className = 'np-queue-button';
    button.title = 'Ver cola de reproducción';
    button.setAttribute('aria-label', 'Ver canciones siguientes');
    button.innerHTML =
      '<svg class="np-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h12M9 12h12M9 18h12M3 6h.01M3 12h.01M3 18h.01"/></svg><span class="np-queue-count" aria-hidden="true">0</span>';
    el.npNext.insertAdjacentElement('afterend', button);
    var dialog = document.createElement('dialog');
    dialog.id = 'npQueueDialog';
    dialog.className = 'np-queue-dialog';
    dialog.innerHTML =
      '<div class="np-queue-header"><div><small>REPRODUCCIÓN</small><h3>Cola de reproducción</h3></div><button type="button" class="np-queue-close" aria-label="Cerrar">×</button></div><p class="np-queue-note"></p><div class="np-queue-list"></div>';
    document.body.appendChild(dialog);
    var list = dialog.querySelector('.np-queue-list'),
      note = dialog.querySelector('.np-queue-note'),
      count = button.querySelector('.np-queue-count');
    function row(track, index, current) {
      var item = document.createElement('div');
      item.className = 'np-queue-row' + (current ? ' is-current' : '');
      var position = document.createElement('span');
      position.className = 'np-queue-position';
      position.textContent = current ? '▶' : String(index - queueIndex);
      var text = document.createElement('div');
      text.className = 'np-queue-track';
      var title = document.createElement('strong');
      title.textContent = track.title || 'Canción';
      var meta = document.createElement('small');
      meta.textContent = [track.artist, track.album].filter(Boolean).join(' · ');
      text.append(title, meta);
      item.append(position, text);
      if (!current) {
        var actions = document.createElement('div');
        actions.className = 'np-queue-actions';
        var play = document.createElement('button');
        play.type = 'button';
        play.dataset.queuePlay = String(index);
        play.title = 'Reproducir ahora';
        play.setAttribute('aria-label', 'Reproducir ahora ' + (track.title || 'canción'));
        play.textContent = '▶';
        var remove = document.createElement('button');
        remove.type = 'button';
        remove.dataset.queueRemove = String(index);
        remove.title = 'Quitar de la cola';
        remove.setAttribute('aria-label', 'Quitar de la cola ' + (track.title || 'canción'));
        remove.textContent = '×';
        actions.append(play, remove);
        item.append(actions);
      }
      return item;
    }
    function renderQueue() {
      var upcoming = Math.max(0, queue.length - Math.max(0, queueIndex + 1));
      count.textContent = String(upcoming);
      count.hidden = !upcoming;
      while (list.firstChild) list.removeChild(list.firstChild);
      if (remoteDisplayMode) {
        note.textContent =
          'La reproducción está en otro equipo. La cola completa solo puede consultarse en el dispositivo que emite el audio.';
        return;
      }
      if (!currentTrack || queueIndex < 0 || !queue.length) {
        note.textContent = 'No hay una cola activa.';
        return;
      }
      note.textContent = djContinuousMode
        ? 'Modo DJ activo: la siguiente canción se elegirá aleatoriamente al terminar la actual; no existe una lista anticipada.'
        : upcoming
          ? upcoming + ' canción(es) siguientes.'
          : 'Esta es la última canción de la cola.';
      list.appendChild(row(queue[queueIndex] || currentTrack, queueIndex, true));
      for (var i = queueIndex + 1; i < queue.length; i++) list.appendChild(row(queue[i], i, false));
    }
    button.onclick = function () {
      renderQueue();
      dialog.showModal();
    };
    dialog.querySelector('.np-queue-close').onclick = function () {
      dialog.close();
    };
    dialog.addEventListener('click', function (event) {
      if (event.target === dialog) dialog.close();
    });
    list.addEventListener('click', function (event) {
      var play = event.target.closest('[data-queue-play]'),
        remove = event.target.closest('[data-queue-remove]');
      if (play) {
        var index = Number(play.dataset.queuePlay);
        if (index > queueIndex && queue[index]) {
          stopLightDj();
          playTrack(queue, index, true, false, { shuffle: false });
          renderQueue();
        }
        return;
      }
      if (remove) {
        var at = Number(remove.dataset.queueRemove);
        if (at <= queueIndex || !queue[at]) return;
        var removed = queue.splice(at, 1)[0],
          id = String((removed && removed.id) || '');
        if (id)
          normalQueue = normalQueue.filter(function (track) {
            return String((track && track.id) || '') !== id;
          });
        if (queuedNextTrack && String(queuedNextTrack.id || '') === id) queuedNextTrack = null;
        if (el.npShuffle) el.npShuffle.disabled = queue.length < 2;
        persistLastPlayback(true);
        renderQueue();
      }
    });
    window.addEventListener('personal-music-track', renderQueue);
    setInterval(function () {
      if (dialog.open) renderQueue();
    }, 1200);
    renderQueue();
  }

  makeUI();
  addButton();
  installQueueInspector();
  window.addEventListener('pagehide', function () {
    finishPlayLog();
    persistLastPlayback(true);
  });
  if (typeof render === 'function') {
    var oldRender = render;
    render = function () {
      oldRender.apply(this, arguments);
      decorateRows();
    };
  }
  decorateRows();
  el.ndServer.value = location.protocol === 'file:' ? '' : location.origin;
  try {
    el.ndRemember.checked = !!localStorage.getItem(REMEMBER_KEY);
  } catch (_) {}
  try {
    var saved =
      JSON.parse(localStorage.getItem(REMEMBER_KEY) || 'null') ||
      JSON.parse(sessionStorage.getItem(APP_KEY) || 'null');
    if (saved) {
      el.ndServer.value = saved.serverOrigin || el.ndServer.value;
      el.ndUsername.value = saved.username || '';
    }
  } catch (_) {}
  restoreSession();
