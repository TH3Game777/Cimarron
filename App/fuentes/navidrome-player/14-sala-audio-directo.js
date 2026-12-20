  // Audio directo en la sala (añadido 2026-11-25). El visualizador conecta cada <audio> a Web Audio
  // (createMediaElementSource) y esa conexión no se puede deshacer. En televisores y equipos lentos,
  // el audio que pasa por Web Audio se va retrasando poco a poco frente a lo que marca currentTime, así
  // que la sala cree que el equipo va bien mientras se oye cada vez más tarde. Dentro de una sala, el
  // <audio> de reserva que ya pasó por el visualizador se cambia por uno nuevo, de salida directa, antes
  // de precargar la siguiente canción. No toca nada fuera de las salas ni en iPhone/iPad.
  function roomAudioRouted(audio) {
    try {
      return !!(audio && vizSources.get(audio));
    } catch (_) {
      return false;
    }
  }
  function keepRoomAudioDirect() {
    if (!visualizerInMultiroom() || isIOSDevice()) return;
    var spare = multiroomPrefetchAudio;
    if (!spare || spare === el.ndAudio || multiroomPrefetchTrackId || spare === roomGestureAudio) return;
    if (!roomAudioRouted(spare)) return;
    var fresh = document.createElement('audio');
    fresh.playsInline = true;
    fresh.preload = 'auto';
    fresh.muted = true;
    fresh.style.display = 'none';
    document.body.appendChild(fresh);
    multiroomPrefetchAudio = fresh;
    try {
      if (spare.parentNode) spare.parentNode.removeChild(spare);
    } catch (_) {}
  }
  setInterval(keepRoomAudioDirect, 1000);
