  // TVSnes pide MP3 desde la primera canción, dentro y fuera de la multisala (18-12-2026).
  // Las demás TV conservan la selección de formato anterior. El nombre puede llegar tras el arranque.
  function tvSnesPrefersMp3() {
    if (window.parent !== window) {
      try {
        // La pantalla de Tezcatl identifica el equipo incluso antes de recibir su nombre de la sala.
        var pantalla = /^\/(?:t\/)?(tvsnes|sala|comedor|cocina|tvviejo)(?:\.html)?\/?$/i.exec(
          window.parent.location.pathname,
        );
        if (pantalla) return pantalla[1].toLowerCase() === 'tvsnes';
      } catch (_) {}
    }
    return /^tv[\s_-]*snes(?:\s*\(tezcatl\))?$/i.test(String(deviceName || loadDeviceName()).trim());
  }
  var TV_MP3_IN_ROOM = FLAC_DECODE_FAILING_TV;
  if (TV_MP3_IN_ROOM && !browserRejectsFlac()) {
    try {
      localStorage.removeItem(ORIGINAL_FORMAT_EXCEPTION_KEY);
    } catch (_) {}
  }
  // Al unirse a una sala, la primera canción llega por una orden de la sala antes de que el equipo figure como
  // seguidor: mientras se aplica esa orden también cuenta como sala.
  var tvRoomCommandDepth = 0;
  function countAsRoom(original) {
    return function () {
      tvRoomCommandDepth++;
      try {
        return original.apply(this, arguments);
      } finally {
        tvRoomCommandDepth--;
      }
    };
  }
  applyMultiroomCommand = countAsRoom(applyMultiroomCommand);
  prepareMultiroomTrack = countAsRoom(prepareMultiroomTrack);
  startLocalRoomTrack = countAsRoom(startLocalRoomTrack);
  var originalFormatExceptionOutsideRoom = originalFormatException;
  originalFormatException = function () {
    if (tvSnesPrefersMp3()) return true;
    if (TV_MP3_IN_ROOM && !browserRejectsFlac()) return !!visualizerInMultiroom() || tvRoomCommandDepth > 0;
    return originalFormatExceptionOutsideRoom();
  };
  var showOriginalFormatSettingBeforeRoom = showOriginalFormatSetting;
  showOriginalFormatSetting = function () {
    showOriginalFormatSettingBeforeRoom();
    var box = document.getElementById('originalFormatSetting');
    if (!box) return;
    if (tvSnesPrefersMp3()) {
      box.querySelector('span').textContent = 'TVSnes · MP3 por defecto (hasta 320 kb/s)';
      box.querySelector('button').hidden = true;
      return;
    }
    if (!TV_MP3_IN_ROOM || browserRejectsFlac()) return;
    box.querySelector('span').textContent = 'Formato en este equipo: original (FLAC); en la multisala, MP3';
    box.querySelector('button').hidden = true;
  };
  showOriginalFormatSetting();
