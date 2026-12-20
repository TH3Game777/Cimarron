  window.personalMusicPlayer = {
    open: function () {
      el.ndDialog.showModal();
    },
    playCatalogSong: playCatalogSong,
    enqueueCatalogSong: enqueueCatalogSong,
    setCurrentFavoriteVisual: function (key, value) {
      var info = activeTrackInfo();
      if (info && String(key) === String(info.key)) setPlayerFavoriteVisual(value);
    },
    playRandom: playRandomCatalogSong,
    verifyLyrics: verifyCatalogLyrics,
    refreshLyrics: function (key) {
      if (
        currentTrack &&
        (!key || String(key) === String(currentCatalogKey || currentTrack.catalogKey || ''))
      )
        loadLyrics(currentTrack);
    },
    // Añadido 2026-11-26: canción que se ve ahora en el reproductor (local o de otra sala) y
    // recarga de su letra aunque no venga del catálogo (lo usa letra-instrumental-al-guardar.js).
    displayedCatalogKey: function () {
      var song = displayedCatalogSong();
      return song ? String(song.key || '') : '';
    },
    refreshDisplayedLyrics: function (key) {
      var track = displayTrack || currentTrack,
        song = displayedCatalogSong();
      if (!track || (key && (!song || String(song.key) !== String(key)))) return false;
      loadLyrics(track);
      return true;
    },
    catalogChanged: function () {
      if (!auth) return;
      if (directIndexLoading) {
        directIndexReloadPending = true;
        return;
      }
      directIndexReady = false;
      loadDirectIndex();
    },
    libraryRequest: api,
    // 2026-11-27 (el usuario): las listas sin conexión se guardan con el archivo original (FLAC), sin convertir.
    offlineStreamUrl: function (id) {
      if (!auth) throw Error('Navidrome no está conectado.');
      return apiUrl('stream', { id: String(id) });
    },
    coverArt: coverUrl,
    resolveCatalogTrack: resolveCatalogTrack,
    playTracks: playLibraryTracks,
    playCatalogKeys: playCatalogKeys,
    setStarred: setCatalogStar,
    rateTrack: rateCatalogTrack,
    addToPlaylist: addCatalogTrackToPlaylist,
    createPlaylist: createLibraryPlaylist,
    playRadio: playRadioStation,
    isConnected: function () {
      return !!auth;
    },
    multiroomInfo: multiroomInfo,
    prefersLocalRoomStart: isIOSDevice,
    startLocalRoomTrack: startLocalRoomTrack,
    resumeLocalRoomTrack: resumeLocalRoomTrack,
    prefetchMultiroomTrack: prefetchMultiroomTrack,
    waitForMultiroomAudio: waitForMultiroomAudio,
    prepareMultiroomTrack: prepareMultiroomTrack,
    applyMultiroomCommand: applyMultiroomCommand,
    scheduleMultiroomPlayback: scheduleMultiroomPlayback,
    runRemoteCommand: runRemoteCommand,
    acceptMultiroomPlayback: acceptMultiroomPlayback,
    retryMultiroomPlayback: retryMultiroomPlayback,
    remoteTrackInfo: function () {
      return remoteDisplayMode && displayTrack
        ? {
            id: String(displayTrack.id || ''),
            key: String((activeTrackInfo() || {}).key || ''),
            title: String(displayTrack.title || ''),
            artist: String(displayTrack.artist || ''),
            deviceId: String(displayTrack.deviceId || ''),
            playerName: String(displayTrack.playerName || ''),
          }
        : null;
    },
    currentTrackInfo: activeTrackInfo,
    addTrackIdToPlaylist: function (id, playlistId) {
      return api('updatePlaylist', { playlistId: playlistId, songIdToAdd: [id] });
    },
  };
  window.personalMusicPlayer.importLyrics = fetchEditableLyricsForCatalog;
  window.personalMusicPlayer.setDeviceName = setDeviceName;
  window.personalMusicPlayer.addTrackIdToPlaylist = addUniqueTrackIdToPlaylist;
  window.personalMusicPlayer.renamePlaylist = renameLibraryPlaylist;
  window.personalMusicPlayer.deletePlaylist = deleteLibraryPlaylist;
  window.personalMusicPlayer.removePlaylistTrack = removeLibraryPlaylistTrack;
  window.personalMusicPlayer.reorderPlaylist = reorderLibraryPlaylist;
  var originalRemoteCommand = window.personalMusicPlayer.runRemoteCommand;
  window.personalMusicPlayer.runRemoteCommand = function (type, payload) {
    if (
      type === 'select' &&
      payload &&
      payload.startRoom &&
      window.personalMusicMultiroom &&
      window.personalMusicMultiroom.startRoomFromRemote
    )
      return window.personalMusicMultiroom.startRoomFromRemote(payload, function () {
        return originalRemoteCommand(type, payload);
      });
    if (type === 'stop') stopLightDj();
    if (type === 'next' && djContinuousMode) return Promise.resolve(playNextLightDj(false));
    return originalRemoteCommand(type, payload);
  };
  window.personalMusicPlayer.playRandom = startLightDj;
  window.personalMusicPlayer.isLightDjActive = function () {
    return djContinuousMode;
  };
  aplicarModoControl();
  installLightDj();
  function handleRoomAudioWaiting() {
    var room = window.personalMusicMultiroom;
    if (roomStartJob || !room || !room.isFollower() || !currentTrack || playbackStopped || el.ndAudio.paused)
      return;
    if (!roomWaitingSince) roomWaitingSince = Date.now();
    roomBuffering = true;
  }
  el.ndAudio.onwaiting = handleRoomAudioWaiting;
  el.ndAudio.addEventListener('playing', refreshVisualizerMode);
  el.ndAudio.addEventListener('playing', installIOSBackgroundMediaControls);
  el.ndAudio.addEventListener('pause', refreshVisualizerMode);
  el.ndAudio.addEventListener('ended', refreshVisualizerMode);
  el.ndAudio.addEventListener('error', refreshVisualizerMode);
  setInterval(refreshVisualizerMode, 800);
})();
