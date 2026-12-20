window.refreshAppleLinkedMetadata = refreshAppleLinkedMetadata;
window.__musicCatalogBridge = {
  getSongs: function () {
    return songs;
  },
  getCatalog: function () {
    return {
      version: 1,
      songs: songs,
      videos: videos,
      manual: manual,
      manualUpdatedAt: Number(localStorage.getItem('bibliotecaMusicalManualUpdatedAt')) || 0,
      artistProfiles: artistProfiles,
    };
  },
  getVideoFile: getAssignedVideoFile,
  rememberVideoFileHandle: rememberVideoFileHandle,
  setCatalog: function (d, scanVideos) {
    songs = Array.isArray(d.songs) ? d.songs : [];
    videos = Array.isArray(d.videos) ? d.videos : [];
    manual = d.manual || {};
    artistProfiles = d.artistProfiles || {};
    if (Number(d.manualUpdatedAt) > 0)
      localStorage.setItem('bibliotecaMusicalManualUpdatedAt', String(d.manualUpdatedAt));
    persist();
    render();
    if (scanVideos !== false) setTimeout(migrateVideoAssociations, 500);
  },
  // Solo guarda (navegador + sincronización) y pone al día la cifra de reproducciones de esas canciones,
  // sin redibujar la biblioteca entera (2026-12-03: en el Fire TV ese redibujo cortaba el audio).
  saveSongCounts: function (keys) {
    persist();
    (keys || []).forEach(function (key) {
      var song = songs.find(function (s) {
        return String(s.key) === String(key);
      });
      if (!song) return;
      document.querySelectorAll('.playCountCell').forEach(function (cell) {
        if (cell.getAttribute('data-key') === String(key)) cell.textContent = String(Number(song.playCount || 0));
      });
    });
  },
  migrateVideoAssociations: migrateVideoAssociations,
  notify: function (m) {
    say(m);
  },
  openSongEditor: function (song) {
    openSongEditor(song);
  },
  openArtistInfo: function (name) {
    openArtistInfo(name);
  },
  openAlbumInfo: function (song) {
    openAlbumInfo(song);
  },
};

// Acceso a la página de estadísticas de escucha (estadisticas.html).
(function () {
  var button = document.getElementById('statsBtn');
  if (button) button.addEventListener('click', function () { location.href = './estadisticas.html'; });
})();
