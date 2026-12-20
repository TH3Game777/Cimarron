(function () {
  'use strict';
  var player = window.personalMusicPlayer;
  if (!player) return;
  var api = '/api/multiroom',
    idKey = 'personalMusicMultiroomDeviceV1',
    nameKey = 'personalMusicMultiroomNameV1',
    deviceId = '',
    sessionId = makeId(),
    serverOffset = 0,
    clockSamples = [],
    roomClockBias = 0,
    roomRefSamples = [],
    roomTransitioning = false,
    roomTransitionId = 0,
    commandPipeline = Promise.resolve(),
    prefetchPlan = null,
    prepTimes = {},
    syncSending = false,
    explicitRoomOptIn = false,
    localAccepted = false,
    joinAttempt = null,
    pendingCommand = null,
    audioPermissionBlocked = false,
    nextJoinRetryAt = 0,
    leavingRoom = false,
    locallyLeftRoom = null,
    offsetSaves = new Map(),
    room = { active: false, leaderId: '', participants: [], seq: 0, command: null },
    devices = [],
    lastSeq = 0,
    applyingSeq = 0,
    lastRequestId = 0,
    localStatus = 'Disponible',
    localError = '',
    pollBusy = false,
    dialogOpen = false,
    savingRoom = false,
    renderedIds = '',
    selectedIds = new Set(),
    stateMessage = 'Conecta cada equipo a Navidrome para usar la sala.',
    stateError = false;
  // Reloads keep the tab's assignment; the browser can still require an audio gesture.
  try {
    var savedSession = sessionStorage.getItem(idKey + 'Session');
    if (savedSession) sessionId = savedSession;
    else sessionStorage.setItem(idKey + 'Session', sessionId);
  } catch (_) {}
  function makeId() {
    try {
      return crypto.randomUUID();
    } catch (_) {
      return 'mr-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
    }
  }
  try {
    deviceId = localStorage.getItem(idKey) || '';
    if (!deviceId) {
      deviceId = makeId();
      localStorage.setItem(idKey, deviceId);
    }
  } catch (_) {
    deviceId = makeId();
  }
  function updateClock(serverTime, sentAt, receivedAt) {
    var server = Number(serverTime);
    if (!server) return;
    var rtt = Math.max(0, receivedAt - sentAt),
      offset = server - (sentAt + receivedAt) / 2;
    clockSamples.push({ rtt: rtt, offset: offset });
    if (clockSamples.length > 40) clockSamples.shift();
    var best = clockSamples.slice().sort(function (a, b) {
      return a.rtt - b.rtt;
    })[0];
    if (best) serverOffset = best.offset;
  }
  // Desfase propio de la sala (2026-12-11): en los televisores el hilo principal se bloquea, el RTT
  // medido sale inflado y el reloj estimado se les va cientos de ms. Ese error no se puede adivinar
  // por RTT; se corrige comparando con la posición que el servidor ya tiene del coordinador.
  function clockOffset() {
    return serverOffset + roomClockBias;
  }
  function post(path, data) {
    var sentAt = Date.now();
    return fetch(api + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify(Object.assign({ deviceId: deviceId }, data || {})),
    }).then(function (r) {
      var receivedAt = Date.now();
      return r.json().then(function (d) {
        updateClock(d.serverTime, sentAt, receivedAt);
        if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
        return d;
      });
    });
  }
  function getState() {
    var sentAt = Date.now(),
      controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timeout = controller
      ? setTimeout(function () {
          controller.abort();
        }, 5000)
      : 0;
    return fetch(api + '/state', { cache: 'no-store', signal: controller ? controller.signal : undefined })
      .then(function (r) {
        if (!r.ok) throw Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (state) {
        updateClock(state.serverTime, sentAt, Date.now());
        return state;
      })
      .finally(function () {
        if (timeout) clearTimeout(timeout);
      });
  }
  function serverNow() {
    return Date.now() + clockOffset();
  }
  function localizeCommand(command) {
    if (!command) return command;
    var copy = Object.assign({}, command, { payload: Object.assign({}, command.payload || {}) });
    var offsets = room.offsets || {},
      raw = offsets[deviceId];
    var offset =
      room.active && room.leaderId !== deviceId ? Math.max(-5000, Math.min(5000, Number(raw) || 0)) : 0;
    if (copy.payload.startAt) {
      copy.payload.startAt = Number(copy.payload.startAt) - clockOffset();
      if (copy.type === 'play' || copy.type === 'resume' || copy.type === 'seek')
        copy.payload.startAt += offset;
    }
    if (copy.payload.measuredAt) copy.payload.measuredAt = Number(copy.payload.measuredAt) - clockOffset();
    copy.payload.outputOffsetMs = offset;
    return copy;
  }
  function localInfo() {
    try {
      return player.multiroomInfo();
    } catch (_) {
      return {
        connected: player.isConnected(),
        deviceName: 'Mi equipo',
        track: null,
        state: 'idle',
        positionMs: 0,
        tracks: [],
        index: 0,
      };
    }
  }
  function deviceName() {
    var saved = '',
      serverDevice = devices.find(function (d) {
        return d.deviceId === deviceId;
      });
    try {
      saved = localStorage.getItem(nameKey) || '';
    } catch (_) {}
    return String(
      (serverDevice && serverDevice.customName) || saved || localInfo().deviceName || 'Mi equipo',
    ).slice(0, 48);
  }
  function syncPlayerDeviceName() {
    var self = devices.find(function (d) {
        return d.deviceId === deviceId;
      }),
      name = String((self && self.customName) || '')
        .trim()
        .slice(0, 48);
    if (!name) return;
    try {
      localStorage.setItem(nameKey, name);
      localStorage.setItem('navidromePlayerDeviceNameV1', name);
    } catch (_) {}
    if (player.setDeviceName) player.setDeviceName(name);
  }
  var style = document.createElement('style');
  style.textContent =
    '.mr-open{min-width:38px!important;width:40px;height:38px;padding:0!important;border:1px solid #367687!important;border-radius:9px;background:#15262a;color:#78d5ee;font-size:19px;cursor:pointer}.mr-open[aria-pressed="true"]{background:#15343c;border-color:#70d6e9!important;box-shadow:0 0 0 1px #70d6e9}.mr-dialog{width:min(720px,calc(100vw - 28px));max-height:min(82vh,760px);padding:0;border:1px solid #31515a;border-radius:16px;background:#10191b;color:#e4f1f4;box-shadow:0 24px 80px #000b}.mr-dialog::backdrop{background:#000b;backdrop-filter:blur(3px)}.mr-shell{display:flex;flex-direction:column;max-height:min(82vh,760px)}.mr-head{display:flex;justify-content:space-between;align-items:flex-start;padding:20px 22px 14px;border-bottom:1px solid #263d42}.mr-head h2{margin:2px 0 6px;font-size:22px}.mr-subtitle{color:#9db9c0;font-size:13px}.mr-message{padding:10px 22px;color:#70d9ea;font-size:13px}.mr-message.error{color:#ffad85}.mr-nav{display:flex;justify-content:space-between;gap:8px;padding:0 16px 8px}.mr-nav button{min-height:36px;min-width:120px}.mr-nav button:disabled{opacity:.42}.mr-offset-step{min-width:30px;height:26px;padding:2px 5px;border:1px solid #31515a;border-radius:6px;background:#173039;color:#a6eff8;font-weight:700;cursor:pointer}.mr-offset-step:focus-visible,.mr-nav button:focus-visible{outline:2px solid #70d6e9;outline-offset:2px}.mr-offset-step:disabled{opacity:.4;cursor:default}.mr-devices{overflow:auto;padding:0 16px 14px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));align-content:start;gap:7px}.mr-device{display:grid;grid-template-columns:minmax(0,1fr);align-content:start;align-items:start;gap:3px;padding:7px 8px;border:1px solid #2b4145;border-radius:10px;background:#152021}.mr-device-main{display:flex;align-items:center;gap:10px;min-width:0}.mr-device-main input{accent-color:#68ccea;width:18px;height:18px;flex:0 0 auto}.mr-rename{border:1px solid #304b51;border-radius:7px;background:#112024;color:#81d7eb;padding:3px 7px;cursor:pointer}.mr-name-editor{grid-column:1/-1;display:flex;gap:7px;min-width:0}.mr-name-editor input{flex:1;min-width:80px;padding:7px 9px;border:1px solid #31515a;border-radius:8px;background:#0d1719;color:#e3f1f4}.mr-device-name{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.mr-device-offset{grid-column:1;grid-row:2;display:flex;align-items:center;gap:6px;color:#a9c3ca;font-size:11px;margin-left:28px;justify-self:start}.mr-device-offset input{width:66px;padding:3px 5px;border-radius:7px;border:1px solid #31515a;background:#0d1719;color:#e3f1f4;font-size:12px}.mr-device-status{grid-column:1;grid-row:3;color:#8fb3bc;font-size:11px;padding-left:28px;overflow-wrap:anywhere}.mr-device-status.is-error{color:#ff9e8c}.mr-device-status.is-offline{color:#92a3a7}.mr-retry{border:1px solid #3e8795;border-radius:8px;background:#173039;color:#a6eff8;padding:7px 10px;cursor:pointer}.mr-foot{display:flex;gap:9px;justify-content:flex-end;flex-wrap:wrap;padding:14px 18px 18px;border-top:1px solid #263d42}.mr-foot button{min-height:38px}.mr-close{border:1px solid #2a4247;border-radius:9px;background:#182426;color:#dcebed;padding:7px 12px;cursor:pointer}.mr-primary{border:1px solid #60bfd5!important;background:#76ceef!important;color:#09212a!important;font-weight:700}.np-controls .mr-open{flex:0 0 35px;min-width:35px!important;width:35px;height:30px}@media(max-width:700px){.mr-head{padding:16px}.mr-devices{grid-template-columns:repeat(2,minmax(0,1fr));padding:0 12px 12px}}@media(max-width:460px){.mr-devices{grid-template-columns:minmax(0,1fr)}}@media(max-width:640px){.mr-device-status{padding-left:28px}.mr-foot{justify-content:stretch}.mr-foot button{flex:1 1 45%}}';
  style.textContent +=
    '.mr-remote-banner{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:9998;'
    + 'display:flex;align-items:center;gap:12px;flex-wrap:wrap;justify-content:center;max-width:calc(100vw - 24px);'
    + 'padding:12px 16px;border:1px solid #4b8b96;border-radius:14px;background:#16323a;color:#e4f1f4;'
    + 'font-size:14px;box-shadow:0 16px 44px #000a}'
    + '.mr-remote-banner .mr-primary{min-height:40px;padding:8px 16px;border-radius:12px;border:1px solid #3f9aa8;'
    + 'background:#1d5b63;color:#eafcff;font-weight:700;cursor:pointer}'
    + '.mr-remote-banner .mr-primary:disabled{opacity:.5;cursor:default}';
  document.head.appendChild(style);
  var controls = document.querySelector('.np-controls');
  if (controls) {
    var b = document.createElement('button');
    b.type = 'button';
    b.id = 'npMultiroom';
    b.className = 'mr-open';
    b.setAttribute('aria-label', 'Reproducción simultánea en varios equipos');
    b.title = 'Multiroom · conectar varios equipos';
    b.setAttribute('aria-pressed', 'false');
    b.innerHTML =
      '<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3" y="4" width="8" height="7" rx="1.5"/><rect x="13" y="4" width="8" height="7" rx="1.5"/><rect x="8" y="13" width="8" height="7" rx="1.5"/><path d="M7 11v1h10v1M8 16H5v-3"/></svg>';
    var volume = controls.querySelector('.np-volume');
    if (volume) controls.insertBefore(b, volume);
    else controls.appendChild(b);
    b.addEventListener('click', openDialog);
  }
  var dialog = document.createElement('dialog');
  dialog.id = 'multiroomDialog';
  dialog.className = 'mr-dialog';
  dialog.innerHTML =
    '<div class="mr-shell"><header class="mr-head"><div><div class="mr-subtitle">REPRODUCCIÓN SIMULTÁNEA</div><h2>Multiroom</h2><div id="mrSummary" class="mr-subtitle">Buscando equipos…</div></div><button id="mrX" class="mr-close" type="button" aria-label="Cerrar">×</button></header><div id="mrMessage" class="mr-message" role="status"></div><nav class="mr-nav" aria-label="Navegación de equipos"><button id="mrDevicesPrev" class="mr-close" type="button" aria-label="Equipos anteriores">▲ Anteriores</button><button id="mrDevicesNext" class="mr-close" type="button" aria-label="Equipos siguientes">Siguientes ▼</button></nav><div id="mrDevices" class="mr-devices"></div><footer class="mr-foot"><button id="mrCleanup" class="mr-close" type="button" hidden>Limpiar antiguos</button><button id="mrAction" class="mr-primary" type="button">Iniciar multiroom</button><button id="mrAccept" class="mr-primary" type="button" hidden disabled>Habilitar audio</button><button id="mrLeave" class="mr-close" type="button" hidden>Desconectar este equipo</button><button id="mrClose" class="mr-close" type="button">Cerrar</button></footer></div>';
  document.body.appendChild(dialog);
  var dom = {
    summary: dialog.querySelector('#mrSummary'),
    message: dialog.querySelector('#mrMessage'),
    list: dialog.querySelector('#mrDevices'),
    prev: dialog.querySelector('#mrDevicesPrev'),
    next: dialog.querySelector('#mrDevicesNext'),
    cleanup: dialog.querySelector('#mrCleanup'),
    action: dialog.querySelector('#mrAction'),
    accept: dialog.querySelector('#mrAccept'),
    leave: dialog.querySelector('#mrLeave'),
    close: dialog.querySelector('#mrClose'),
    x: dialog.querySelector('#mrX'),
  };
  function member() {
    return !!(
      explicitRoomOptIn &&
      room.active &&
      Array.isArray(room.participants) &&
      room.participants.indexOf(deviceId) >= 0 &&
      (room.leaderId === deviceId || localAccepted)
    );
  }
  function leader() {
    return !!(explicitRoomOptIn && room.active && room.leaderId === deviceId);
  }
  function follower() {
    return member() && !leader();
  }
  function say(message, error) {
    stateMessage = message;
    stateError = !!error;
    if (dialogOpen) {
      dom.message.textContent = message;
      dom.message.classList.toggle('error', !!error);
    }
  }
  function formatDeviceStatus(d) {
    if (!d.online) return { label: 'Fuera de línea', cls: 'is-offline' };
    if (d.error) return { label: 'Error: ' + d.error, cls: 'is-error' };
    var label = d.deviceId === deviceId ? localStatus : d.status || 'Conectado';
    return { label: label, cls: /error|falló|no pudo/i.test(label) ? 'is-error' : '' };
  }
  function beginRenameDevice(device, row, nameNode, renameButton) {
    if (row.querySelector('.mr-name-editor')) return;
    var editor = document.createElement('div');
    editor.className = 'mr-name-editor';
    var input = document.createElement('input');
    input.type = 'text';
    input.maxLength = 48;
    input.autocomplete = 'off';
    input.placeholder = 'Ej. Fire TV sala';
    input.value = device.customName || device.name || '';
    input.setAttribute('aria-label', 'Nombre visible del dispositivo');
    var save = document.createElement('button');
    save.type = 'button';
    save.className = 'mr-primary';
    save.textContent = 'Guardar';
    var cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'mr-close';
    cancel.textContent = 'Cancelar';
    function restore() {
      if (editor.parentNode) editor.parentNode.removeChild(editor);
      nameNode.hidden = false;
      renameButton.hidden = !(device.deviceId === deviceId || leader());
    }
    cancel.addEventListener('click', restore);
    save.addEventListener('click', function () {
      var value = input.value.trim();
      save.disabled = true;
      post('/rename', { targetId: device.deviceId, name: value })
        .then(function (result) {
          if (device.deviceId === deviceId) {
            try {
              if (value) localStorage.setItem(nameKey, value);
              else localStorage.removeItem(nameKey);
            } catch (_) {}
          }
          devices = devices.map(function (item) {
            return item.deviceId === device.deviceId ? Object.assign({}, item, result.device) : item;
          });
          renderedIds = '';
          renderDevices(true);
          render();
          say(
            value
              ? 'Nombre guardado para ' + value + '.'
              : 'Se restauró el nombre informado por el dispositivo.',
            false,
          );
        })
        .catch(function (error) {
          save.disabled = false;
          say('No se pudo guardar el nombre: ' + String(error.message || error), true);
        });
    });
    editor.appendChild(input);
    editor.appendChild(save);
    editor.appendChild(cancel);
    row.appendChild(editor);
    nameNode.hidden = true;
    renameButton.hidden = true;
    input.focus();
    input.select();
  }
  function forgetDevice(device, button) {
    if (!device || device.deviceId === deviceId || device.online) return;
    var label = device.customName || device.name || 'este equipo';
    if (
      !window.confirm(
        '¿Eliminar el registro antiguo de ' +
          label +
          '? Si vuelves a abrir el reproductor allí, aparecerá de nuevo como equipo disponible.',
      )
    )
      return;
    button.disabled = true;
    post('/forget', { targetId: device.deviceId })
      .then(function () {
        devices = devices.filter(function (item) {
          return item.deviceId !== device.deviceId;
        });
        selectedIds.delete(device.deviceId);
        renderedIds = '';
        say('Se eliminó el registro antiguo de ' + label + '.', false);
        renderDevices(true);
        render();
      })
      .catch(function (error) {
        button.disabled = false;
        say('No se pudo eliminar el equipo: ' + String(error.message || error), true);
      });
  }
  function cleanupOldDevices() {
    var old = devices.filter(function (d) {
      return d.deviceId !== deviceId && !d.online && serverNow() - Number(d.lastSeen || 0) >= 1800000;
    });
    if (!old.length) return;
    if (
      !window.confirm(
        '¿Eliminar ' +
          old.length +
          ' registros de equipos desconectados desde hace más de 30 minutos? Volverán a aparecer cuando abras el reproductor allí.',
      )
    )
      return;
    dom.cleanup.disabled = true;
    post('/cleanup', { maxAgeMs: 1800000 })
      .then(function (result) {
        say('Se eliminaron ' + Number(result.count || 0) + ' registros antiguos.', false);
        return refreshState(true);
      })
      .catch(function (error) {
        say('No se pudieron limpiar los equipos antiguos: ' + String(error.message || error), true);
      })
      .finally(function () {
        dom.cleanup.disabled = false;
      });
  }
  function updateDeviceNavigation() {
    if (!dom.prev || !dom.next || !dom.list) return;
    var max = Math.max(0, dom.list.scrollHeight - dom.list.clientHeight),
      top = dom.list.scrollTop;
    dom.prev.disabled = max < 4 || top <= 2;
    dom.next.disabled = max < 4 || top >= max - 2;
  }
  function scrollDeviceList(direction) {
    if (!dom.list) return;
    var step = Math.max(160, Math.floor(dom.list.clientHeight * 0.78));
    dom.list.scrollTop = Math.max(
      0,
      Math.min(dom.list.scrollHeight - dom.list.clientHeight, dom.list.scrollTop + direction * step),
    );
    updateDeviceNavigation();
  }
  dom.prev.addEventListener('click', function () {
    scrollDeviceList(-1);
  });
  dom.next.addEventListener('click', function () {
    scrollDeviceList(1);
  });
  dom.list.addEventListener('scroll', updateDeviceNavigation, { passive: true });
  function captureSelection() {
    if (!dialogOpen) return;
    var boxes = dom.list.querySelectorAll('input[data-device-id]');
    if (!boxes.length) return;
    var next = new Set();
    boxes.forEach(function (box) {
      if (box.checked) next.add(box.dataset.deviceId);
    });
    selectedIds = next;
  }
  function clampDeviceOffset(value) {
    return Math.max(-5000, Math.min(5000, Math.round(Number(value) || 0)));
  }
  function deviceOffset(targetId) {
    if (room.active && targetId === room.leaderId) return 0;
    return clampDeviceOffset((room.offsets || {})[targetId]);
  }
  function canEditDeviceOffset(targetId) {
    return !!(
      room.active &&
      !leavingRoom &&
      targetId !== room.leaderId &&
      (leader() || (targetId === deviceId && isInvitedReceiver()))
    );
  }
  function syncDeviceOffsetControls(row, targetId) {
    var input = row.querySelector('.mr-device-offset input');
    if (!input) return;
    var saving = offsetSaves.has(targetId),
      disabled = !canEditDeviceOffset(targetId) || saving;
    input.disabled = disabled;
    if (saving || document.activeElement !== input || disabled)
      input.value = String(saving ? offsetSaves.get(targetId) : deviceOffset(targetId));
    row.querySelectorAll('.mr-offset-step').forEach(function (button) {
      button.disabled = disabled;
    });
  }
  function saveDeviceOffset(targetId, value) {
    if (!canEditDeviceOffset(targetId))
      return Promise.reject(Error('Solo puedes ajustar los equipos que controlas en esta sala.'));
    var session = room.sessionId;
    return post('/offset', {
      targetId: targetId,
      offsetMs: clampDeviceOffset(value),
      sessionId: sessionId,
    }).then(function (result) {
      if (room.active && room.sessionId === session) {
        if (!room.offsets) room.offsets = {};
        room.offsets[targetId] = clampDeviceOffset(result.offsetMs);
      }
      return result;
    });
  }
  function renderDevices(force) {
    if (!dialogOpen) return;
    captureSelection();
    var ids = devices
      .map(function (d) {
        return d.deviceId + '=' + String(d.name || '') + '=' + String(!!d.online);
      })
      .sort()
      .join('|');
    if (!force && ids === renderedIds) {
      devices.forEach(function (d) {
        var row = dom.list.querySelector('[data-row-id="' + d.deviceId + '"]');
        if (!row) return;
        syncDeviceOffsetControls(row, d.deviceId);
        var status = row.querySelector('.mr-device-status'),
          info = formatDeviceStatus(d);
        status.textContent = info.label;
        status.className = 'mr-device-status ' + info.cls;
        var retry = row.querySelector('.mr-retry:not(.mr-request):not(.mr-forget)');
        if (retry)
          retry.hidden = !(
            d.deviceId === deviceId &&
            follower() &&
            !audioPermissionBlocked &&
            !pendingCommand &&
            !joinAttempt &&
            !!d.error
          );
        var requestButton = row.querySelector('.mr-request');
        if (requestButton)
          requestButton.hidden = !(
            leader() &&
            d.deviceId !== deviceId &&
            d.online &&
            (room.participants || []).indexOf(d.deviceId) >= 0 &&
            !/Navidrome desconectado/i.test(d.status || '')
          );
        var forget = row.querySelector('.mr-forget');
        if (forget) forget.hidden = d.deviceId === deviceId || !!d.online;
      });
      return;
    }
    renderedIds = ids;
    while (dom.list.firstChild) dom.list.removeChild(dom.list.firstChild);
    devices
      .slice()
      .sort(function (a, b) {
        if (a.deviceId === deviceId) return -1;
        if (b.deviceId === deviceId) return 1;
        var byName = String(a.customName || a.name || '').localeCompare(String(b.customName || b.name || ''));
        return byName || String(a.deviceId).localeCompare(String(b.deviceId));
      })
      .forEach(function (d) {
        var row = document.createElement('div');
        row.className = 'mr-device';
        row.dataset.rowId = d.deviceId;
        var main = document.createElement('div');
        main.className = 'mr-device-main';
        var check = document.createElement('input');
        check.type = 'checkbox';
        check.dataset.deviceId = d.deviceId;
        check.setAttribute('aria-label', 'Seleccionar ' + (d.name || 'equipo') + ' en Multiroom');
        check.checked = selectedIds.has(d.deviceId) || (leader() && d.deviceId === deviceId);
        check.disabled =
          d.deviceId === deviceId || (!leader() && room.active) || (!d.online && !check.checked);
        check.addEventListener('change', function () {
          if (check.checked) selectedIds.add(d.deviceId);
          else selectedIds.delete(d.deviceId);
        });
        var name = document.createElement('span');
        name.className = 'mr-device-name';
        name.textContent = (d.name || 'Equipo') + (d.deviceId === deviceId ? ' · este equipo' : '');
        var rename = document.createElement('button');
        rename.type = 'button';
        rename.className = 'mr-rename';
        rename.textContent = '✎';
        rename.title = 'Renombrar dispositivo';
        rename.setAttribute('aria-label', 'Renombrar ' + (d.name || 'equipo'));
        rename.hidden = !(leader() || d.deviceId === deviceId);
        rename.addEventListener('click', function () {
          beginRenameDevice(d, row, name, rename);
        });
        main.appendChild(check);
        main.appendChild(name);
        main.appendChild(rename);
        var status = document.createElement('div'),
          info = formatDeviceStatus(d);
        status.className = 'mr-device-status ' + info.cls;
        status.textContent = info.label;
        var offsetLabel = document.createElement('label');
        offsetLabel.className = 'mr-device-offset';
        var offsetText = document.createElement('span');
        offsetText.textContent = 'Ajuste (ms)';
        var offset = document.createElement('input');
        offset.type = 'number';
        offset.min = '-5000';
        offset.max = '5000';
        offset.step = '1';
        offset.value = String(deviceOffset(d.deviceId));
        offset.title = 'Milisegundos: positivo retrasa; negativo adelanta';
        offset.setAttribute(
          'aria-label',
          'Ajuste de sincronización en milisegundos para ' + (d.name || 'equipo'),
        );
        var offsetMinus = document.createElement('button'),
          offsetPlus = document.createElement('button');
        offsetMinus.type = offsetPlus.type = 'button';
        offsetMinus.className = offsetPlus.className = 'mr-offset-step';
        offsetMinus.textContent = '▼';
        offsetPlus.textContent = '▲';
        offsetMinus.title = 'Adelantar 1 ms a ' + (d.name || 'este equipo');
        offsetPlus.title = 'Retrasar 1 ms a ' + (d.name || 'este equipo');
        offsetMinus.setAttribute('aria-label', offsetMinus.title);
        offsetPlus.setAttribute('aria-label', offsetPlus.title);
        function nudgeOffset(delta, event) {
          event.preventDefault();
          event.stopPropagation();
          if (offset.disabled) return;
          offset.value = String(Math.max(-5000, Math.min(5000, (Number(offset.value) || 0) + delta)));
          offset.dispatchEvent(new Event('change', { bubbles: true }));
        }
        offsetMinus.addEventListener('click', function (event) {
          nudgeOffset(-1, event);
        });
        offsetPlus.addEventListener('click', function (event) {
          nudgeOffset(1, event);
        });
        offset.addEventListener('change', function () {
          var targetId = d.deviceId,
            value = clampDeviceOffset(offset.value);
          if (!canEditDeviceOffset(targetId) || offsetSaves.has(targetId)) return;
          if (value === deviceOffset(targetId)) {
            offset.value = String(value);
            return;
          }
          offsetSaves.set(targetId, value);
          syncDeviceOffsetControls(row, targetId);
          saveDeviceOffset(targetId, value)
            .then(function (result) {
              offset.value = String(clampDeviceOffset(result.offsetMs));
              say(
                'Ajuste de ' +
                  String(d.customName || d.name || 'este equipo') +
                  ' guardado en ' +
                  result.offsetMs +
                  ' ms.',
                false,
              );
            })
            .catch(function (error) {
              offset.value = String(deviceOffset(targetId));
              say('No se pudo guardar el ajuste: ' + String(error.message || error), true);
            })
            .finally(function () {
              offsetSaves.delete(targetId);
              syncDeviceOffsetControls(row, targetId);
              renderDevices(false);
            });
        });
        offsetLabel.appendChild(offsetText);
        offsetLabel.appendChild(offset);
        offsetLabel.appendChild(offsetMinus);
        offsetLabel.appendChild(offsetPlus);
        var requestButton = document.createElement('button');
        requestButton.type = 'button';
        requestButton.className = 'mr-retry mr-request';
        requestButton.textContent = 'Reintentar conexión';
        requestButton.title = 'Volver a conectar este equipo a la sala';
        requestButton.hidden = !(
          leader() &&
          d.deviceId !== deviceId &&
          d.online &&
          (room.participants || []).indexOf(d.deviceId) >= 0 &&
          !/Navidrome desconectado/i.test(d.status || '')
        );
        requestButton.addEventListener('click', function () {
          requestDevice(d.deviceId, requestButton);
        });
        var retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'mr-retry';
        retry.textContent = 'Reintentar audio aquí';
        retry.hidden = !(
          d.deviceId === deviceId &&
          follower() &&
          !audioPermissionBlocked &&
          !pendingCommand &&
          !joinAttempt &&
          !!d.error
        );
        retry.addEventListener('click', retryLocalRoomAudio);
        var forget = document.createElement('button');
        forget.type = 'button';
        forget.className = 'mr-retry mr-forget';
        forget.textContent = 'Eliminar registro';
        forget.title = 'Quitar este equipo antiguo de la lista';
        forget.hidden = d.deviceId === deviceId || !!d.online;
        forget.addEventListener('click', function () {
          forgetDevice(d, forget);
        });
        row.appendChild(main);
        row.appendChild(offsetLabel);
        row.appendChild(requestButton);
        row.appendChild(retry);
        row.appendChild(forget);
        row.appendChild(status);
        dom.list.appendChild(row);
        syncDeviceOffsetControls(row, d.deviceId);
      });
    if (
      !devices.some(function (d) {
        return d.deviceId === deviceId;
      })
    ) {
      var self = {
        deviceId: deviceId,
        name: deviceName(),
        online: true,
        status: localStatus,
        error: localError,
      };
      devices.unshift(self);
      renderDevices(true);
    }
    updateDeviceNavigation();
  }
  function render() {
    var button = document.getElementById('npMultiroom');
    if (button) {
      button.setAttribute('aria-pressed', String(member()));
      button.title = member()
        ? 'Multiroom activo · abrir estado de equipos'
        : 'Conectar varios equipos con Multiroom';
    }
    if (!dialogOpen) return;
    var info = localInfo(),
      leaderName =
        (
          devices.find(function (d) {
            return d.deviceId === room.leaderId;
          }) || {}
        ).name || 'otro equipo';
    var serverLeader = room.active && room.leaderId === deviceId,
      assigned = isInvitedReceiver();
    var oldCount = devices.filter(function (d) {
      return d.deviceId !== deviceId && !d.online && serverNow() - Number(d.lastSeen || 0) >= 1800000;
    }).length;
    dom.cleanup.hidden = oldCount < 1;
    dom.cleanup.textContent = 'Limpiar antiguos (' + oldCount + ')';
    dom.action.disabled = savingRoom || !info.connected;
    dom.action.hidden = !!(room.active && !serverLeader);
    dom.leave.hidden = !(serverLeader || assigned);
    dom.leave.disabled = leavingRoom;
    dom.leave.textContent = serverLeader ? 'Cerrar sala' : 'Desconectar este equipo';
    if (!room.active) {
      dom.summary.textContent = 'Selecciona los equipos que quieres conectar.';
      dom.action.textContent = 'Iniciar multiroom';
    } else if (serverLeader) {
      dom.summary.textContent = leader()
        ? 'Sala coordinada por ' + deviceName() + '. Ajuste positivo retrasa; negativo adelanta.'
        : 'Activa la sala guardada para volver a coordinarla desde esta sesión.';
      dom.action.textContent = leader() ? 'Guardar equipos seleccionados' : 'Activar Multiroom';
    } else if (assigned && audioPermissionBlocked) {
      dom.summary.textContent =
        leaderName + ' seleccionó este equipo. El navegador requiere habilitar el audio.';
    } else if (assigned) {
      dom.summary.textContent = member()
        ? 'Conectado a la sala coordinada por ' + leaderName + '.'
        : 'La sala de ' + leaderName + ' está conectando este equipo.';
    } else
      dom.summary.textContent =
        'Hay una sala activa en ' + leaderName + '. El coordinador elige qué equipos participan.';
    dom.message.textContent = info.connected
      ? stateMessage
      : 'Conecta este equipo a Navidrome para participar en la sala.';
    dom.message.classList.toggle('error', !info.connected || stateError);
    dom.accept.hidden = !(assigned && info.connected && audioPermissionBlocked && pendingCommand);
    dom.accept.disabled = !!joinAttempt;
    dom.accept.textContent = joinAttempt ? 'Habilitando audio…' : 'Habilitar audio';
    renderDevices(false);
  }
  function openDialog() {
    dialogOpen = true;
    selectedIds = new Set(room.active ? room.participants || [] : [deviceId]);
    if (!dialog.open) dialog.showModal();
    if (!audioPermissionBlocked && !pendingCommand && !joinAttempt)
      say(
        localInfo().connected ? 'Consultando equipos…' : 'Conecta Navidrome para iniciar Multiroom.',
        !localInfo().connected,
      );
    render();
    refreshState(true);
  }
  function payloadFromInfo(info, type, startAt) {
    return {
      tracks: info.tracks || [],
      index: Math.max(0, Number(info.index) || 0),
      positionMs: Math.max(0, Number(info.positionMs) || 0),
      state: info.state === 'playing' ? 'playing' : 'paused',
      rate: info.rate || 1,
      measuredAt: serverNow(),
      startAt: startAt || serverNow() + 2500,
    };
  }
  function command(type, payload) {
    var nowLeader = room.leaderId,
      roomSession = room.sessionId;
    var operation = commandPipeline
      .then(function () {
        if (!leader() || room.leaderId !== nowLeader || room.sessionId !== roomSession)
          throw Error('La sala cambió.');
        return post('/command', { type: type, payload: payload || {} });
      })
      .then(function (result) {
        var c = result.command;
        if (c && Number(c.seq) > lastSeq) lastSeq = Number(c.seq);
        return c;
      });
    commandPipeline = operation.catch(function () {});
    return operation;
  }
  function activeReceivers() {
    var ids = room.participants || [],
      now = serverNow();
    return devices.filter(function (d) {
      return (
        d.deviceId !== deviceId &&
        ids.indexOf(d.deviceId) >= 0 &&
        d.online &&
        now - Number(d.lastSeen || 0) < 6000 &&
        (d.playbackActive === true || d.playState === 'playing' || d.playState === 'paused')
      );
    });
  }
  function startMargin() {
    var rtts = clockSamples
      .map(function (s) {
        return s.rtt;
      })
      .sort(function (a, b) {
        return a - b;
      });
    var observed = rtts.length ? rtts[Math.floor((rtts.length - 1) * 0.85)] : 150;
    var negative = activeReceivers().reduce(function (max, d) {
      return Math.max(max, -Number((room.offsets || {})[d.deviceId] || 0));
    }, 0);
    return Math.max(850, Math.min(2300, 620 + observed * 2)) + negative;
  }
  function prefetchLead() {
    var slowest = activeReceivers().reduce(function (max, d) {
      return Math.max(max, prepTimes[d.deviceId] || 0);
    }, 0);
    // 2026-12-08 (el usuario): en la sala la siguiente cancion se precarga ~45 s antes del final (antes 12 s):
    // un FLAC pesado con la red lenta llegaba con 3 s cargados y el coordinador se trababa 2,5 min.
    return Math.max(45000, Math.min(60000, slowest + 6000));
  }
  function updatePrefetchPlan(info, now) {
    var upcoming = info.nextTrack;
    if (!upcoming || info.state !== 'playing' || info.remainingMs > prefetchLead()) {
      prefetchPlan = null;
      return null;
    }
    if (!prefetchPlan || prefetchPlan.track.id !== upcoming.id || prefetchPlan.from !== info.track.id) {
      prefetchPlan = { track: upcoming, from: info.track.id, sentAt: now, ready: {} };
      player.prefetchMultiroomTrack(upcoming);
    }
    activeReceivers().forEach(function (d) {
      if (
        !prefetchPlan.ready[d.deviceId] &&
        d.prefetchedTrackId === upcoming.id &&
        Number(d.lastSeen) >= prefetchPlan.sentAt
      ) {
        prefetchPlan.ready[d.deviceId] = true;
        var sample = Number(d.lastSeen) - prefetchPlan.sentAt;
        prepTimes[d.deviceId] = Math.max(sample, (prepTimes[d.deviceId] || 0) * 0.8);
      }
    });
    return prefetchPlan.track;
  }
  function waitForReceivers(trackId, transition, grace) {
    var ids = activeReceivers().map(function (d) {
        return d.deviceId;
      }),
      slowest = activeReceivers().reduce(function (max, d) {
        return Math.max(max, prepTimes[d.deviceId] || 0);
      }, 0);
    // 2026-12-11: los televisores tardan hasta ~6 s más que los Fire TV en dejar el audio listo. Antes
    // se arrancaba a los 2,4 s fijos y el TV entraba atrasado toda la canción.
    grace = Math.max(Number(grace) || 0, Math.min(6000, 2600 + slowest));
    var deadline = Date.now() + grace;
    return new Promise(function (resolve) {
      function check() {
        var pending = ids.filter(function (id) {
          var d = devices.find(function (item) {
            return item.deviceId === id;
          });
          return (
            d &&
            d.online &&
            d.prefetchedTrackId !== trackId &&
            !(d.mediaReady && d.preparedTrackId === trackId)
          );
        });
        if (transition !== roomTransitionId || !leader() || !pending.length || Date.now() >= deadline) {
          resolve(pending);
          return;
        }
        setTimeout(check, 100);
      }
      check();
    });
  }
  function startPreparedSnapshot(snapshot, transition) {
    var track = snapshot && snapshot.track;
    if (!track || !track.id) return Promise.reject(Error('No hay una canción preparada.'));
    var preparing = payloadFromInfo(snapshot, 'prepare', serverNow());
    preparing.positionMs = 0;
    preparing.state = 'paused';
    preparing.restartTrack = true;
    localStatus = 'Preparando audio';
    localError = '';
    say('Preparando la canción para la sala…', false);
    return command('prepare', preparing)
      .then(function () {
        return Promise.all([
          player.waitForMultiroomAudio(),
          waitForReceivers(String(track.id), transition, 2400),
        ]);
      })
      .then(function (result) {
        if (!result[0] || transition !== roomTransitionId || !leader()) return false;
        var timing = payloadFromInfo(localInfo(), 'play', serverNow() + startMargin());
        timing.positionMs = 0;
        timing.state = 'playing';
        if (result[1].length)
          say('Los equipos que sigan cargando se incorporarán cuando estén listos.', false);
        return command('play', timing).then(function (c) {
          if (transition !== roomTransitionId || !leader()) return false;
          return player.scheduleMultiroomPlayback(localizeCommand(c).payload.startAt, 0);
        });
      })
      .then(function (result) {
        if (result === false || transition !== roomTransitionId || !leader()) return;
        localStatus = 'Reproduciendo';
        localError = '';
      });
  }
  function sendInitialSync(info) {
    if (prefersLocalRoomStart()) return publishLocalRoomStart(true, roomTransitionId);
    info = info || localInfo();
    if (!info.track || !info.tracks || !info.tracks.length || info.state !== 'playing')
      return Promise.resolve();
    var p = payloadFromInfo(info, 'sync', serverNow() + 2500);
    p.resync = true;
    p.compact = false;
    return command('sync', p)
      .then(function () {
        localStatus = 'Reproduciendo';
        localError = '';
        say('Sala creada; continúa el audio del coordinador.', false);
      })
      .catch(function (error) {
        localStatus = 'Error de conexión';
        localError = String(error.message || error);
        say('La sala se creó, pero falló la solicitud a los equipos: ' + localError, true);
      });
  }
  function postRoomInvite(targetId) {
    var info = localInfo();
    if (!leader() || !info.connected || !info.track || info.state !== 'playing')
      return Promise.reject(Error('El coordinador debe estar reproduciendo una canción.'));
    var now = serverNow(),
      payload = payloadFromInfo(info, 'sync', now);
    payload.tracks = [info.track];
    payload.index = 0;
    payload.compact = true;
    return post('/request', { targetId: targetId, payload: payload });
  }
  function requestDevice(targetId, button) {
    if (button) button.disabled = true;
    postRoomInvite(targetId)
      .then(function () {
        var target =
          devices.find(function (d) {
            return d.deviceId === targetId;
          }) || {};
        say('Intentando conectar ' + String(target.customName || target.name || 'este equipo') + '…', false);
        return refreshState(true);
      })
      .catch(function (error) {
        say('No se pudo enviar la solicitud: ' + String(error.message || error), true);
      })
      .finally(function () {
        if (button) button.disabled = false;
      });
  }
  function inviteSelectedReceivers(ids) {
    var receivers = ids.filter(function (id) {
      return id !== deviceId;
    });
    if (!receivers.length) return Promise.resolve();
    return Promise.all(
      receivers.map(function (id) {
        return postRoomInvite(id).then(
          function () {
            return true;
          },
          function () {
            return false;
          },
        );
      }),
    ).then(function (results) {
      var sent = results.filter(Boolean).length;
      if (sent === results.length) say('Conectando los equipos seleccionados…', false);
      else
        say(
          'Se solicitaron ' +
            sent +
            ' de ' +
            results.length +
            ' conexiones. Revisa los equipos disponibles y reintenta las pendientes.',
          true,
        );
      refreshState(true);
    });
  }
  function saveRoom() {
    if (savingRoom) return;
    var playback = localInfo();
    if (!playback.connected) {
      say('Conecta Navidrome en este equipo.', true);
      player.open();
      return;
    }
    if (playback.state !== 'playing' || !playback.track) {
      say('Inicia una canción en el coordinador antes de crear la sala.', true);
      return;
    }
    var wasActive = leader(),
      previous = new Set(wasActive && Array.isArray(room.participants) ? room.participants : []);
    var ids = Array.from(selectedIds);
    if (ids.indexOf(deviceId) < 0) ids.unshift(deviceId);
    dom.action.disabled = true;
    return post('/room', { active: true, participants: ids, sessionId: sessionId })
      .then(function (result) {
        room = result.room || room;
        explicitRoomOptIn = true;
        selectedIds = new Set(room.participants || ids);
        lastSeq = Math.max(lastSeq, Number(room.seq) || 0);
        renderDevices(true);
        render();
        var added = ids.filter(function (id) {
          return !previous.has(id);
        });
        if (wasActive) {
          say('Equipos guardados.', false);
          return inviteSelectedReceivers(added);
        }
        return Promise.all([sendInitialSync(playback), inviteSelectedReceivers(added)]);
      })
      .catch(function (error) {
        say('No se pudo guardar la sala: ' + String(error.message || error), true);
      })
      .finally(function () {
        savingRoom = false;
        dom.action.disabled = !localInfo().connected;
      });
  }
  function leaveRoom() {
    if (leavingRoom) return;
    var closing = room.active && room.leaderId === deviceId,
      stopAudio = !closing && (localAccepted || !!joinAttempt);
    if (!closing) {
      var lastRequest = (room.requests || {})[deviceId];
      locallyLeftRoom = {
        leaderId: room.leaderId,
        sessionId: room.sessionId,
        requestId: Number(lastRequest && lastRequest.id) || lastRequestId,
      };
    }
    leavingRoom = true;
    roomTransitionId++;
    roomTransitioning = false;
    prefetchPlan = null;
    joinAttempt = null;
    pendingCommand = null;
    audioPermissionBlocked = false;
    nextJoinRetryAt = 0;
    explicitRoomOptIn = false;
    localAccepted = false;
    applyingSeq = 0;
    if (stopAudio) player.applyMultiroomCommand({ type: 'stop', payload: {} }).catch(function () {});
    render();
    return post('/leave', {})
      .then(function (result) {
        room = result.room || { active: false, leaderId: '', participants: [], command: null };
        localStatus = 'Disponible';
        localError = '';
        say(closing ? 'Sala cerrada.' : 'Este equipo se desconectó de la sala.', false);
        renderDevices(true);
      })
      .catch(function (error) {
        say('No se pudo desconectar: ' + String(error.message || error), true);
      })
      .finally(function () {
        leavingRoom = false;
        render();
      });
  }
  function prefersLocalRoomStart() {
    return !!(player.prefersLocalRoomStart && player.prefersLocalRoomStart());
  }
  function publishLocalRoomStart(start, transition) {
    return Promise.resolve(start).then(function (started) {
      if (transition !== roomTransitionId || !leader()) return false;
      var info = localInfo();
      if (started === false || !info.track || info.state !== 'playing')
        throw Error('El coordinador no inició el audio.');
      var now = serverNow(),
        payload = payloadFromInfo(info, 'play', now);
      // Followers use this observed position and time as the room anchor.
      payload.startAt = payload.measuredAt;
      payload.state = 'playing';
      localStatus = 'Reproduciendo';
      localError = '';
      return command('play', payload).then(function () {
        return true;
      });
    });
  }
  function interceptTrackSelection(list, index, preserve, options) {
    if (!member()) return false;
    if (!leader()) {
      say('Cambia la canción desde el equipo coordinador.', true);
      return true;
    }
    if (roomTransitioning) {
      say('La sala todavía está preparando la canción anterior.', true);
      return true;
    }
    var transition = ++roomTransitionId;
    roomTransitioning = true;
    try {
      var operation;
      localError = '';
      localStatus = 'Preparando audio';
      if (prefersLocalRoomStart()) {
        // iOS needs the initial play() call in the original button or media action.
        operation = publishLocalRoomStart(
          player.startLocalRoomTrack(list, index, preserve, options),
          transition,
        );
      } else {
        var snapshot = player.prepareMultiroomTrack(list, index, preserve, options);
        operation = startPreparedSnapshot(snapshot, transition);
      }
      operation
        .catch(function (error) {
          if (transition !== roomTransitionId || !leader()) return;
          localStatus = 'Error';
          localError = String(error.message || error);
          say('No se pudo iniciar la canción en la sala: ' + localError, true);
        })
        .finally(function () {
          if (transition === roomTransitionId) roomTransitioning = false;
        });
    } catch (error) {
      roomTransitioning = false;
      say('No se pudo preparar la canción: ' + String(error.message || error), true);
    }
    return true;
  }
  function control(type, position) {
    if (!member()) return false;
    if (!leader()) {
      say('Usa el equipo coordinador para controlar la sala.', true);
      return true;
    }
    if (roomTransitioning && type !== 'pause' && type !== 'stop') return true;
    var info = localInfo();
    if (type === 'resume' && info.state === 'playing' && !info.buffering) return true;
    var transition = ++roomTransitionId;
    roomTransitioning = true;
    var now = serverNow(),
      startAt = type === 'stop' ? now : now + startMargin();
    var payload = payloadFromInfo(info, type, startAt);
    if (type === 'pause') {
      payload.state = 'paused';
      if (info.state === 'playing') payload.positionMs += Math.max(0, startAt - payload.measuredAt);
    }
    if (type === 'stop') {
      payload.positionMs = 0;
      payload.state = 'paused';
    }
    if (type === 'seek') payload.positionMs = Math.max(0, Number(position) || 0);
    if (type === 'resume') payload.state = 'playing';
    if (type === 'resume' && prefersLocalRoomStart()) {
      localError = '';
      localStatus = 'Reanudando el audio';
      publishLocalRoomStart(player.resumeLocalRoomTrack(), transition)
        .catch(function (error) {
          if (transition !== roomTransitionId) return;
          localError = String(error.message || error);
          localStatus = 'Error';
          say('No se pudo reanudar la sala: ' + localError, true);
        })
        .finally(function () {
          if (transition === roomTransitionId) roomTransitioning = false;
        });
      return true;
    }
    command(type, payload)
      .then(function (c) {
        if (transition !== roomTransitionId || !leader()) return false;
        return player.applyMultiroomCommand(localizeCommand(c));
      })
      .then(function (result) {
        if (result === false || transition !== roomTransitionId) return;
        localStatus =
          type === 'stop' ? 'Detenido' : localInfo().state === 'paused' ? 'En pausa' : 'Reproduciendo';
        localError = '';
      })
      .catch(function (error) {
        if (transition !== roomTransitionId) return;
        localStatus = 'Error';
        localError = String(error.message || error);
        say('No se pudo aplicar la orden: ' + localError, true);
      })
      .finally(function () {
        if (transition === roomTransitionId) roomTransitioning = false;
      });
    return true;
  }
  function requestPlayback(invitation) {
    if (!isInvitedReceiver() || !isRoomPlayingCommand(invitation)) return;
    var previous = pendingCommand;
    pendingCommand = Object.assign({}, invitation, {
      requestId: invitation.requestId || (previous && previous.requestId),
      roomSeq: invitation.roomSeq || invitation.seq,
    });
    if (!audioPermissionBlocked && Date.now() >= nextJoinRetryAt) runJoinAttempt(pendingCommand);
  }
  function receiveCommand(c) {
    var seq = Number(c && c.seq) || 0;
    if (!c || seq <= lastSeq || !localInfo().connected) return;
    if (joinAttempt) {
      if (!joinAttempt.latest || seq > Number(joinAttempt.latest.seq)) joinAttempt.latest = c;
      if (c.type === 'pause' || c.type === 'stop') {
        if (joinAttempt.interruptSeq !== seq) {
          joinAttempt.interruptSeq = seq;
          player.applyMultiroomCommand(localizeCommand(c)).catch(function () {});
        }
      }
      return;
    }
    lastSeq = seq;
    var payload = c.payload || {};
    if (!localAccepted || audioPermissionBlocked) {
      if (isRoomPlayingCommand(c)) requestPlayback(roomJoinCommand(c));
      else if (c.type === 'stop' || c.type === 'pause') {
        localStatus = c.type === 'stop' ? 'Detenido' : 'En pausa';
        if (localAccepted) player.applyMultiroomCommand(localizeCommand(c)).catch(function () {});
      }
      return;
    }
    if (payload.upcoming && payload.state === 'playing') player.prefetchMultiroomTrack(payload.upcoming);
    applyingSeq = seq;
    player
      .applyMultiroomCommand(localizeCommand(c))
      .then(function () {
        if (applyingSeq !== seq || !follower()) return;
        applyingSeq = 0;
        var info = localInfo();
        localStatus = info.buffering
          ? 'Cargando para sincronizar'
          : info.state === 'paused'
            ? 'En pausa'
            : info.state === 'stopped'
              ? 'Detenido'
              : 'Reproduciendo';
        if (!info.buffering) localError = '';
      })
      .catch(function (error) {
        if (!follower()) return;
        if (error && error.name === 'NotAllowedError' && !joinAttempt && !audioPermissionBlocked) {
          var latest = isRoomPlayingCommand(room.command) ? room.command : c;
          if (isRoomPlayingCommand(latest)) {
            pendingCommand = roomJoinCommand(latest);
            explainAudioPermission();
            return;
          }
        }
        if (applyingSeq !== seq) return;
        applyingSeq = 0;
        localStatus = 'No se pudo sincronizar';
        localError = roomAudioError(error);
      });
  }
  function commandTrack(payload) {
    return ((payload || {}).tracks || [])[Number((payload || {}).index) || 0];
  }
  function syncRoom() {
    if (!leader() || roomTransitioning || syncSending) return;
    var info = localInfo();
    if (!info.track || info.buffering || ['idle', 'radio', 'stopped'].indexOf(info.state) >= 0) return;
    var now = serverNow(),
      payload = payloadFromInfo(info, 'sync', now);
    payload.tracks = [info.track];
    payload.index = 0;
    payload.compact = true;
    payload.upcoming = updatePrefetchPlan(info, now);
    syncSending = true;
    command('sync', payload)
      .catch(function (error) {
        localStatus = 'Error de conexión';
        localError = String(error.message || error);
      })
      .finally(function () {
        syncSending = false;
      });
  }
  // Referencia sin reloj local (2026-12-11): el servidor guarda la posición del coordinador y la hora
  // en que la recibió. Comparando eso con la posición de este equipo, el desfase real se mide sin usar
  // el reloj local (que en webOS/Tizen se desvía y dejaba al equipo 0,7 s atrás creyendo que iba bien).
  function correctRoomClock(serverTime, list) {
    if (!room.active || !follower() || !localAccepted || joinAttempt || roomTransitioning) return;
    var leaderDevice = list.filter(function (d) {
      return d.deviceId === room.leaderId;
    })[0];
    var info = localInfo();
    if (
      !leaderDevice ||
      !leaderDevice.online ||
      leaderDevice.playState !== 'playing' ||
      !info.track ||
      info.state !== 'playing' ||
      info.buffering ||
      !Number(serverTime) ||
      !Number(leaderDevice.positionMs)
    )
      return;
    var leaderTrack = leaderDevice.trackInfo || {};
    if (String(leaderTrack.id || '') !== String(info.track.id || '')) return;
    var reference =
      Number(leaderDevice.positionMs) + Math.max(0, Number(serverTime) - Number(leaderDevice.lastSeen || 0));
    var diff = reference - Number(info.positionMs || 0);
    if (!isFinite(diff) || Math.abs(diff) > 4000) return;
    roomRefSamples.push(diff);
    if (roomRefSamples.length > 3) roomRefSamples.shift();
    if (roomRefSamples.length < 2) return;
    var last = roomRefSamples[roomRefSamples.length - 1],
      previous = roomRefSamples[roomRefSamples.length - 2];
    // Solo se corrige si el desfase se repite y siempre en el mismo sentido: así un seek en curso o
    // un heartbeat atrasado no mueven el reloj. El umbral de 400 ms deja fuera el retardo propio del
    // heartbeat del coordinador (unas decenas de ms).
    if (Math.abs(last) < 400 || Math.abs(previous) < 300 || last * previous <= 0) return;
    roomClockBias = Math.max(-2500, Math.min(2500, roomClockBias + last));
    roomRefSamples = [];
  }
  function refreshState(force) {
    if (pollBusy) return;
    pollBusy = true;
    return getState()
      .then(function (data) {
        var previous = follower(),
          previousLeaderId = room.leaderId,
          previousSession = room.sessionId;
        devices = Array.isArray(data.devices) ? data.devices : [];
        window.dispatchEvent(
          new CustomEvent('personal-music-devices-state', {
            detail: { devices: devices, deviceId: deviceId },
          }),
        );
        room = data.room || {
          active: false,
          leaderId: '',
          participants: [],
          offsets: {},
          seq: 0,
          command: null,
        };
        correctRoomClock(data.serverTime, devices);
        var requestAfterLeave = (room.requests || {})[deviceId];
        if (
          locallyLeftRoom &&
          (locallyLeftRoom.leaderId !== room.leaderId ||
            locallyLeftRoom.sessionId !== room.sessionId ||
            (room.participants || []).indexOf(deviceId) < 0 ||
            (requestAfterLeave && Number(requestAfterLeave.id) > locallyLeftRoom.requestId))
        )
          locallyLeftRoom = null;
        var invited = isInvitedReceiver();
        var assignmentChanged = previousLeaderId !== room.leaderId || previousSession !== room.sessionId;
        if (
          (previous && (!invited || assignmentChanged)) ||
          (joinAttempt && !matchesJoinRoom(joinAttempt)) ||
          (pendingCommand && (!invited || assignmentChanged))
        ) {
          if (previous || joinAttempt)
            player.applyMultiroomCommand({ type: 'stop', payload: {} }).catch(function () {});
          joinAttempt = null;
          roomTransitionId++;
          roomTransitioning = false;
          prefetchPlan = null;
          pendingCommand = null;
          audioPermissionBlocked = false;
          nextJoinRetryAt = 0;
          localAccepted = false;
          explicitRoomOptIn = false;
          applyingSeq = 0;
          localStatus = 'Desconectado';
          localError = '';
          roomClockBias = 0;
          roomRefSamples = [];
          say('Este equipo ya no está en la sala.', false);
        }
        if (leader() && !roomTransitioning && !localError) {
          var info = localInfo();
          localStatus =
            info.state === 'playing'
              ? 'Reproduciendo'
              : info.state === 'paused'
                ? 'En pausa'
                : 'Coordinador listo';
        }
        var incoming = (room.requests || {})[deviceId],
          seq = Number(room.command && room.command.seq) || 0;
        if (invited && !joinAttempt && incoming && Number(incoming.id) > lastRequestId) {
          lastRequestId = Number(incoming.id);
          var playing = localInfo();
          if (
            follower() &&
            localAccepted &&
            !audioPermissionBlocked &&
            playing.state === 'playing' &&
            !playing.buffering
          ) {
            post('/request-ack', { requestId: incoming.id }).catch(function () {});
          } else {
            nextJoinRetryAt = 0;
            requestPlayback({
              seq: seq,
              roomSeq: seq,
              type: 'sync',
              payload: incoming.payload || {},
              deviceId: incoming.from,
              requestId: incoming.id,
            });
          }
        }
        if (invited && room.command && seq > lastSeq) receiveCommand(room.command);
        if (dialogOpen) {
          if (force) renderDevices(true);
          render();
        }
      })
      .catch(function (error) {
        if (dialogOpen) say('No se pudo consultar la sala: ' + String(error.message || error), true);
      })
      .finally(function () {
        pollBusy = false;
        if (stateNudged) {
          stateNudged = false;
          refreshState(false);
        }
      });
  }
  function controlRemote(type, position, extra, targetOverride, displayOverride) {
    var displayed = displayOverride || (player.remoteTrackInfo ? player.remoteTrackInfo() : null),
      candidates = devices.filter(function (d) {
        return (
          d.deviceId !== deviceId &&
          d.online &&
          d.playbackActive === true &&
          d.track &&
          ['playing', 'paused', 'starting'].indexOf(d.playState) >= 0
        );
      });
    if (!candidates.length) {
      say('No hay otro equipo conectado reproduciendo para controlar.', true);
      return Promise.reject(new Error('No se encontró un reproductor activo.'));
    }
    function matches(d) {
      var track = String(d.track || '').toLocaleLowerCase(),
        title = String((displayed && displayed.title) || '').toLocaleLowerCase(),
        artist = String((displayed && displayed.artist) || '').toLocaleLowerCase();
      return !!title && track.indexOf(title) >= 0 && (!artist || track.indexOf(artist) >= 0);
    }
    function sameName(d) {
      var wanted = String((displayed && displayed.playerName) || '')
          .trim()
          .toLocaleLowerCase(),
        name = String(d.customName || d.name || '')
          .trim()
          .toLocaleLowerCase();
      return !!wanted && name === wanted;
    }
    candidates.sort(function (a, b) {
      var infoA = a.trackInfo || {},
        infoB = b.trackInfo || {},
        idA = displayed && displayed.id && String(infoA.id) === String(displayed.id),
        idB = displayed && displayed.id && String(infoB.id) === String(displayed.id),
        matchDiff = Number(idB) - Number(idA);
      if (matchDiff) return matchDiff;
      matchDiff = Number(matches(b)) - Number(matches(a));
      return matchDiff || Number(b.lastSeen || 0) - Number(a.lastSeen || 0);
    });
    var exactId = String(targetOverride || (displayed && displayed.deviceId) || ''),
      target =
        exactId &&
        candidates.find(function (d) {
          return String(d.deviceId) === exactId;
        });
    if (!target) target = candidates.find(sameName);
    if (!target) {
      var roomLeader =
        room.active &&
        devices.find(function (d) {
          return (
            d.deviceId === room.leaderId &&
            d.deviceId !== deviceId &&
            d.online &&
            d.trackInfo &&
            (!displayed || !displayed.id || String(d.trackInfo.id) === String(displayed.id))
          );
        });
      target = roomLeader || candidates[0];
    }
    return post('/remote-control', {
      targetId: target.deviceId,
      type: type,
      payload: Object.assign({ positionMs: Math.max(0, Number(position) || 0) }, extra || {}),
    })
      .then(function (result) {
        say(
          'Orden ' +
            type +
            ' enviada a ' +
            (target.customName || target.name || 'el equipo de reproducción') +
            '.',
          false,
        );
        return {
          targetId: target.deviceId,
          name: target.customName || target.name || 'equipo',
          command: result && result.command,
        };
      })
      .catch(function (error) {
        say('No se pudo controlar el equipo: ' + error.message, true);
        throw error;
      });
  }
  function stopRemoteForHandoff(info) {
    info = info || {};
    var snapshot = Object.assign({}, info),
      active = devices.filter(function (d) {
        return (
          d.deviceId !== deviceId &&
          d.online &&
          d.playbackActive === true &&
          d.track &&
          ['playing', 'paused', 'starting'].indexOf(d.playState) >= 0
        );
      }),
      wantedId = String(snapshot.deviceId || ''),
      target =
        wantedId &&
        active.find(function (d) {
          return String(d.deviceId) === wantedId;
        });
    if (!target) {
      var wantedName = String(snapshot.playerName || '')
          .trim()
          .toLocaleLowerCase(),
        matches = wantedName
          ? active.filter(function (d) {
              return (
                String(d.customName || d.name || '')
                  .trim()
                  .toLocaleLowerCase() === wantedName
              );
            })
          : [];
      if (matches.length !== 1)
        return Promise.reject(
          new Error(
            matches.length
              ? 'Hay varios equipos con el mismo nombre; no se puede confirmar cuál detener.'
              : 'No se pudo identificar con certeza el equipo que está reproduciendo.',
          ),
        );
      target = matches[0];
    }
    snapshot.deviceId = String(target.deviceId);
    snapshot.playerName = String(target.customName || target.name || snapshot.playerName || '');
    var targetId = String(target.deviceId),
      deadline = Date.now() + 8000;
    return controlRemote('stop', Number(snapshot.positionMs) || 0, null, targetId, snapshot).then(
      function (result) {
        if (!result || String(result.targetId) !== targetId)
          throw new Error('La orden de detención no coincide con el equipo seleccionado.');
        function confirmStopped() {
          return getState().then(function (data) {
            var current = (data.devices || []).find(function (item) {
              return String(item.deviceId) === targetId;
            });
            if (!current || !current.online)
              throw new Error('El equipo anterior se desconectó antes de confirmar la detención.');
            if (current.playState === 'stopped' || current.playState === 'idle') return true;
            if (Date.now() >= deadline)
              throw new Error('El equipo anterior no confirmó que detuvo el audio.');
            return new Promise(function (resolve) {
              setTimeout(resolve, 300);
            }).then(confirmStopped);
          });
        }
        return confirmStopped().then(function () {
          return result;
        });
      },
    );
  }
  var remoteCommandKey = 'personalMusicRemoteCommandSeqV1',
    remotePollBusy = false;
  function pollRemoteCommand() {
    if (remotePollBusy) return;
    remotePollBusy = true;
    fetch(api + '/remote-command?deviceId=' + encodeURIComponent(deviceId), { cache: 'no-store' })
      .then(function (r) {
        return r.ok ? r.json() : null;
      })
      .then(function (d) {
        var c = d && d.command;
        if (!c || !c.seq || !player.runRemoteCommand) return;
        var seen = 0;
        try {
          seen = Number(localStorage.getItem(remoteCommandKey)) || 0;
        } catch (_) {}
        if (Number(c.seq) <= seen) return post('/remote-command-ack', { seq: c.seq });
        if (Date.now() - Number(c.issuedAt || 0) > 30000) {
          try {
            localStorage.setItem(remoteCommandKey, String(c.seq));
          } catch (_) {}
          return post('/remote-command-ack', { seq: c.seq });
        }
        return Promise.resolve()
          .then(function () {
            return player.runRemoteCommand(c.type, c.payload || {});
          })
          .catch(function (error) {
            localStatus = 'Error';
            localError = String((error && error.message) || error);
            if (dialogOpen) say('No se pudo ejecutar la orden remota: ' + localError, true);
          })
          .then(function () {
            try {
              localStorage.setItem(remoteCommandKey, String(c.seq));
            } catch (_) {}
            return post('/remote-command-ack', { seq: c.seq });
          });
      })
      .catch(function () {})
      .finally(function () {
        remotePollBusy = false;
        if (remoteNudged) {
          remoteNudged = false;
          pollRemoteCommand();
        }
      });
  }
  function heartbeat() {
    var info = localInfo(),
      status = localStatus,
      error = localError;
    if (!info.connected) {
      status = 'Navidrome desconectado';
      error = 'Conecta Navidrome en este equipo.';
    } else if (room.active && leader()) {
      status =
        'Coordinador · ' +
        (localError
          ? 'error de audio'
          : roomTransitioning
            ? 'preparando'
            : info.state === 'playing'
              ? 'reproduciendo'
              : info.state === 'paused'
                ? 'en pausa'
                : 'listo');
    } else if (audioPermissionBlocked && isInvitedReceiver()) {
      status = 'Necesita habilitar audio';
      error = '';
    } else if (room.active && follower() && localAccepted) {
      status = info.buffering
        ? localError
          ? 'No se pudo sincronizar'
          : 'Cargando para sincronizar'
        : info.state === 'playing'
          ? 'Reproduciendo'
          : info.state === 'paused'
            ? 'En pausa'
            : 'Conectado';
      if (!info.buffering) error = '';
    }
    post('/heartbeat', {
      name: deviceName(),
      sessionId: sessionId,
      status: status,
      error: error,
      track: info.track ? [info.track.title, info.track.artist].filter(Boolean).join(' — ') : '',
      trackInfo: info.track,
      playState: info.buffering ? 'starting' : info.state,
      playbackActive: !!info.playbackActive,
      positionMs: info.positionMs,
      shuffleEnabled: info.shuffleEnabled,
      repeatMode: info.repeatMode,
      preparedTrackId: info.preparedTrackId || '',
      prefetchedTrackId: info.prefetchedTrackId || '',
      mediaReady: !!info.mediaReady,
      readyState: Number(info.readyState) || 0,
      bufferedUntilMs: Number(info.bufferedUntilMs) || 0,
    }).catch(function (error) {
      if (dialogOpen)
        say('No se pudo reportar el estado del equipo: ' + String(error.message || error), true);
    });
  }
  function wrapControls() {
    var play = document.getElementById('npPlay'),
      pause = document.getElementById('npPause'),
      stop = document.getElementById('npStop'),
      seek = document.getElementById('npSeek');
    if (play) {
      var old = play.onclick;
      play.onclick = function (event) {
        if (member()) {
          control('resume');
          return;
        }
        if (old) old.call(this, event);
      };
    }
    if (pause) {
      var oldPause = pause.onclick;
      pause.onclick = function (event) {
        if (member()) {
          control('pause');
          return;
        }
        if (oldPause) oldPause.call(this, event);
      };
    }
    if (stop) {
      var oldStop = stop.onclick;
      stop.onclick = function (event) {
        if (member()) {
          control('stop');
          return;
        }
        if (oldStop) oldStop.call(this, event);
      };
    }
    if (seek) {
      var oldInput = seek.oninput,
        oldChange = seek.onchange;
      seek.oninput = function (event) {
        if (follower()) return;
        if (oldInput) oldInput.call(this, event);
      };
      seek.onchange = function (event) {
        if (follower()) return;
        if (oldChange) oldChange.call(this, event);
        if (leader()) {
          var info = localInfo(),
            duration = Number(info.track && info.track.duration) || 0;
          control('seek', duration ? (Number(seek.value) / 1000) * duration * 1000 : info.positionMs);
        }
      };
    }
  }
  function isInvitedReceiver() {
    var assigned = (room.participantSessions || {})[deviceId];
    return !!(
      !leavingRoom &&
      !locallyLeftRoom &&
      room.active &&
      room.leaderId !== deviceId &&
      (room.participants || []).indexOf(deviceId) >= 0 &&
      (!assigned || assigned === sessionId)
    );
  }
  function matchesJoinRoom(attempt) {
    return isInvitedReceiver() && attempt.leaderId === room.leaderId && attempt.sessionId === room.sessionId;
  }
  function isRoomPlayingCommand(command) {
    return !!(
      command &&
      ['play', 'resume', 'sync', 'seek'].indexOf(command.type) >= 0 &&
      command.payload &&
      command.payload.state === 'playing' &&
      commandTrack(command.payload)
    );
  }
  function roomJoinCommand(c) {
    var copy = Object.assign({}, c, { type: 'sync', payload: Object.assign({}, c.payload || {}) });
    if (['play', 'resume', 'seek'].indexOf(c.type) >= 0 && copy.payload.startAt)
      copy.payload.measuredAt = copy.payload.startAt;
    return copy;
  }
  function roomAudioError(error) {
    if (error && error.name === 'AbortError') return 'Se interrumpió el inicio del audio.';
    return String((error && error.message) || error || 'El audio no pudo comenzar.');
  }
  function explainAudioPermission() {
    if (audioPermissionBlocked) return;
    audioPermissionBlocked = true;
    localStatus = 'Necesita habilitar audio';
    localError = '';
    say('Pulsa Habilitar audio para que este navegador permita la reproducción.', false);
    openDialog();
  }
  function runJoinAttempt(invitation, fromGesture) {
    if (
      joinAttempt ||
      !isInvitedReceiver() ||
      !localInfo().connected ||
      (audioPermissionBlocked && !fromGesture)
    )
      return;
    var latest = room.command,
      invitationSeq = Number((invitation && (invitation.roomSeq || invitation.seq)) || 0);
    var latestSeq = Number(latest && latest.seq) || 0;
    if (
      latest &&
      latestSeq >= invitationSeq &&
      !isRoomPlayingCommand(latest) &&
      ['prepare', 'pause', 'stop', 'sync', 'seek'].indexOf(latest.type) >= 0
    ) {
      if (fromGesture) say('Espera a que el coordinador reanude la reproducción.', false);
      return;
    }
    var target = isRoomPlayingCommand(latest) && latestSeq >= invitationSeq ? latest : invitation;
    if (!isRoomPlayingCommand(target)) return;
    var attempt = {
      leaderId: room.leaderId,
      sessionId: room.sessionId,
      latest: null,
      usedSeq: Number(target.seq) || invitationSeq,
    };
    joinAttempt = attempt;
    localError = '';
    localStatus = 'Cargando para sincronizar';
    say('Cargando el audio de la sala en este equipo…', false);
    render();
    // The manual path calls play within the actual remote-control click.
    var start;
    try {
      start = player.acceptMultiroomPlayback(localizeCommand(roomJoinCommand(target)), !!fromGesture);
    } catch (error) {
      start = Promise.reject(error);
    }
    Promise.resolve(start)
      .then(function (started) {
        if (joinAttempt !== attempt || !matchesJoinRoom(attempt)) return;
        if (!started) {
          if (!attempt.latest || ['stop', 'pause'].indexOf(attempt.latest.type) < 0)
            throw Object.assign(Error('Se interrumpió el arranque del audio.'), { name: 'AbortError' });
          joinAttempt = null;
          localStatus = attempt.latest.type === 'stop' ? 'Detenido' : 'En pausa';
          receiveCommand(attempt.latest);
          render();
          return;
        }
        joinAttempt = null;
        explicitRoomOptIn = true;
        localAccepted = true;
        audioPermissionBlocked = false;
        nextJoinRetryAt = 0;
        lastSeq = Math.max(lastSeq, attempt.usedSeq, invitationSeq);
        var requestId = pendingCommand && pendingCommand.requestId;
        pendingCommand = null;
        if (requestId) post('/request-ack', { requestId: requestId }).catch(function () {});
        applyingSeq = 0;
        localStatus = 'Reproduciendo';
        localError = '';
        say('Reproduciendo en este equipo.', false);
        if (attempt.latest) receiveCommand(attempt.latest);
        render();
      })
      .catch(function (error) {
        if (joinAttempt !== attempt || !matchesJoinRoom(attempt)) return;
        joinAttempt = null;
        if (error && error.name === 'NotAllowedError') {
          if (!pendingCommand) pendingCommand = roomJoinCommand(target);
          if (audioPermissionBlocked)
            say('Este navegador sigue bloqueando el audio. Vuelve a pulsar Habilitar audio.', true);
          else explainAudioPermission();
        } else {
          nextJoinRetryAt = Date.now() + 6000;
          localStatus = 'No se pudo conectar el audio';
          localError = roomAudioError(error);
          say(localError, true);
        }
        if (attempt.latest) receiveCommand(attempt.latest);
        render();
      });
  }
  function retryLocalRoomAudio() {
    if (!audioPermissionBlocked && !pendingCommand && follower() && localAccepted) {
      var latest = room.command;
      if (isRoomPlayingCommand(latest)) runJoinAttempt(roomJoinCommand(latest), true);
    }
  }
  dom.cleanup.addEventListener('click', cleanupOldDevices);
  dom.action.addEventListener('click', saveRoom);
  dom.accept.addEventListener('click', function () {
    if (audioPermissionBlocked && pendingCommand) runJoinAttempt(pendingCommand, true);
  });
  dom.leave.addEventListener('click', leaveRoom);
  dom.close.addEventListener('click', function () {
    dialog.close();
  });
  dom.x.addEventListener('click', function () {
    dialog.close();
  });
  dialog.addEventListener('click', function (event) {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('close', function () {
    dialogOpen = false;
    renderedIds = '';
  });
  wrapControls();
  heartbeat();
  refreshState(true);
  // Polling adaptativo: con la pestaña oculta, sin sala y sin reproducir, consulta cada IDLE_POLL_MS
  // en lugar de varias veces por segundo. Al volver a la pestaña se consulta de inmediato.
  var IDLE_POLL_MS = 5000,
    LIVE_POLL_MS = 3000,
    lastPollAt = {};
  // Eventos en vivo (SSE): el servidor avisa cuando cambia la sala o llega una orden remota, y este
  // equipo consulta en ese momento. Mientras el canal está activo, el polling de estado y órdenes
  // baja a una consulta de respaldo cada LIVE_POLL_MS. Si el canal falla, vuelve el polling normal.
  var liveEvents = null,
    liveOk = false,
    stateNudged = false,
    remoteNudged = false;
  function nudgeState() {
    if (pollIdle()) return;
    if (pollBusy) {
      stateNudged = true;
      return;
    }
    lastPollAt.state = Date.now();
    refreshState(false);
  }
  function nudgeRemote() {
    if (remotePollBusy) {
      remoteNudged = true;
      return;
    }
    lastPollAt.remote = Date.now();
    pollRemoteCommand();
  }
  function connectLive() {
    if (typeof EventSource !== 'function' || liveEvents) return;
    try {
      liveEvents = new EventSource(api + '/events?deviceId=' + encodeURIComponent(deviceId));
    } catch (_) {
      liveEvents = null;
      return;
    }
    liveEvents.addEventListener('open', function () {
      liveOk = true;
    });
    liveEvents.addEventListener('state', function () {
      liveOk = true;
      nudgeState();
    });
    liveEvents.addEventListener('remote', function () {
      liveOk = true;
      nudgeRemote();
    });
    // El mismo canal avisa cambios del catálogo hechos en otro equipo (lo atiende catalog-sync.js).
    liveEvents.addEventListener('catalog', function (e) {
      var rev = 0;
      try {
        rev = Number(JSON.parse(e.data).rev) || 0;
      } catch (_) {}
      window.dispatchEvent(new CustomEvent('personal-music-catalog-changed', { detail: { rev: rev } }));
    });
    liveEvents.addEventListener('error', function () {
      liveOk = false;
      if (liveEvents && liveEvents.readyState === 2) {
        liveEvents = null;
        setTimeout(connectLive, 5000);
      }
    });
  }
  connectLive();
  function mediaPlaying() {
    var items = document.querySelectorAll('audio,video');
    for (var i = 0; i < items.length; i++) {
      if (!items[i].paused && !items[i].ended) return true;
    }
    return false;
  }
  function pollIdle() {
    return (
      !!document.hidden && !dialogOpen && !member() && !(room.requests || {})[deviceId] && !mediaPlaying()
    );
  }
  // Celular fuera de salas (añadido 2026-12-02, hilo "Mejorar Cimarrón en el iPhone"): en iPhone/iPad, sin
  // sala, sin invitación ni solicitud pendiente y con el diálogo de salas cerrado, el latido y las consultas
  // de respaldo van cada PHONE_POLL_MS en vez de 1 a 3 veces por segundo (la antena y Tailscale descansan).
  // Las órdenes remotas y las invitaciones siguen llegando al instante por el canal en vivo; si el canal
  // falla, vuelve el ritmo normal. Al tocar Reproducir/Pausa o al volver a la app se avisa enseguida.
  var PHONE_POLL_MS = 15000,
    phoneDevice =
      /iPhone|iPad|iPod/i.test(navigator.userAgent || '') ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function phoneQuiet() {
    return (
      phoneDevice && liveOk && !dialogOpen && !member() && !isInvitedReceiver() && !(room.requests || {})[deviceId]
    );
  }
  function every(name, ms, fn, live) {
    setInterval(function () {
      var now = Date.now(),
        wait = pollIdle()
          ? Math.max(ms, IDLE_POLL_MS)
          : phoneQuiet()
            ? Math.max(ms, PHONE_POLL_MS)
            : live && liveOk
              ? Math.max(ms, LIVE_POLL_MS)
              : 0;
      if (wait && now - (lastPollAt[name] || 0) < wait) return;
      lastPollAt[name] = now;
      fn();
    }, ms);
  }
  every('heartbeat', 1000, heartbeat);
  every(
    'state',
    500,
    function () {
      refreshState(false);
    },
    true,
  );
  every('room', 2500, syncRoom);
  every('remote', 500, pollRemoteCommand, true);
  every('name', 1800, syncPlayerDeviceName);
  if (phoneDevice)
    ['playing', 'pause'].forEach(function (name) {
      document.addEventListener(
        name,
        function (event) {
          if (event.target && event.target.tagName === 'AUDIO' && phoneQuiet()) {
            lastPollAt.heartbeat = Date.now();
            heartbeat();
          }
        },
        true,
      );
    });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) {
      heartbeat();
      refreshState(false);
      pollRemoteCommand();
    }
  });
  // Multisala por delegación (2026-12-11): un equipo en modo control (el iPhone de control) manda
  // «select» con startRoom; este equipo arranca la canción, se vuelve coordinador e invita al resto.
  // Si el navegador bloquea el audio, queda un único botón fijo para habilitarlo con un toque.
  var pendingRemoteRoom = null,
    remoteRoomBanner = null;
  function waitUntilPlaying(limiteMs) {
    var limite = Date.now() + (Number(limiteMs) || 8000);
    return new Promise(function (resolve) {
      function paso() {
        var info = localInfo();
        if (info.state === 'playing' && info.track) {
          resolve(true);
          return;
        }
        if (Date.now() >= limite) {
          resolve(false);
          return;
        }
        setTimeout(paso, 250);
      }
      paso();
    });
  }
  function startRoomFromRemote(payload, reproducirLocal, desdeGesto) {
    var ids = ((payload && payload.startRoom && payload.startRoom.participants) || []).filter(Boolean);
    if (!ids.length) ids = [deviceId];
    if (ids.indexOf(deviceId) < 0) ids.unshift(deviceId);
    localStatus = 'Preparando la sala';
    localError = '';
    return Promise.resolve()
      .then(function () {
        return reproducirLocal();
      })
      .then(function () {
        return waitUntilPlaying(8000);
      })
      .then(function () {
        selectedIds = new Set(ids);
        return post('/room', { active: true, participants: ids, sessionId: sessionId });
      })
      .then(function (result) {
        room = result.room || room;
        explicitRoomOptIn = true;
        localAccepted = true;
        pendingRemoteRoom = null;
        if (remoteRoomBanner) {
          remoteRoomBanner.remove();
          remoteRoomBanner = null;
        }
        lastSeq = Math.max(lastSeq, Number(room.seq) || 0);
        localStatus = 'Coordinador · reproduciendo';
        renderDevices(true);
        render();
        return inviteSelectedReceivers(
          ids.filter(function (id) {
            return id !== deviceId;
          }),
        );
      })
      .then(function () {
        return true;
      })
      .catch(function (error) {
        if (error && error.name === 'NotAllowedError' && !desdeGesto) {
          pendingRemoteRoom = { payload: payload, reproducir: reproducirLocal };
          showRemoteRoomBanner();
          return false;
        }
        localStatus = 'Error';
        localError = String((error && error.message) || error);
        throw error;
      });
  }
  function showRemoteRoomBanner() {
    if (remoteRoomBanner || !pendingRemoteRoom) return;
    var banner = document.createElement('div');
    banner.className = 'mr-remote-banner';
    banner.setAttribute('role', 'status');
    var texto = document.createElement('span');
    texto.textContent = 'La casa quiere sonar en este equipo.';
    var boton = document.createElement('button');
    boton.type = 'button';
    boton.className = 'mr-primary';
    boton.textContent = 'Iniciar la música aquí';
    boton.addEventListener('click', function () {
      boton.disabled = true;
      var pendiente = pendingRemoteRoom;
      if (!pendiente) return;
      startRoomFromRemote(pendiente.payload, pendiente.reproducir, true).catch(function () {});
    });
    banner.appendChild(texto);
    banner.appendChild(boton);
    document.body.appendChild(banner);
    remoteRoomBanner = banner;
  }
  window.personalMusicMultiroom = {
    interceptTrackSelection: interceptTrackSelection,
    isFollower: follower,
    isLeader: leader,
    control: control,
    controlRemote: controlRemote,
    stopRemoteForHandoff: stopRemoteForHandoff,
    open: openDialog,
    deviceId: deviceId,
    startRoomFromRemote: startRoomFromRemote,
    isRoomActive: function () {
      return member();
    },
  };
})();
