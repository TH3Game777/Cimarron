(function () {
  'use strict';
  var APP_KEY = 'navidromePlayerSessionV1',
    REMEMBER_KEY = 'navidromePlayerRememberV1';
  var auth = null,
    serverOrigin = location.protocol === 'file:' ? '' : location.origin,
    username = '',
    queue = [],
    normalQueue = [],
    queueIndex = -1,
    currentTrack = null,
    queuedNextTrack = null,
    radioPlayback = false,
    playbackStopped = false,
    localPlaybackClaimed = false,
    shuffleEnabled = true,
    shufflePreference = true,
    repeatMode = 0,
    submittedCurrent = false,
    playRecorded = false,
    currentCatalogKey = '',
    directTrackByKey = {},
    catalogLinkTargetKey = '',
    pendingCatalogResolve = {},
    navidromeScanInProgress = false,
    directIndexReady = false,
    directIndexLoading = false,
    directIndexReloadPending = false,
    albumOffset = 0,
    el = {},
    deviceName = '',
    lyricsLines = [],
    lyricsOffset = 0,
    activeLyricIndex = -1,
    lyricsRequestId = 0,
    lyricsAnimationFrame = 0,
    lyricsLastFrameAt = 0,
    nowPlayingTimer = 0,
    nowPlayingBusy = false,
    playbackReportSupported = null,
    lastPlaybackReportAt = 0,
    suppressPauseReport = false,
    listenedSeconds = 0,
    lastListenPosition = null,
    isSeeking = false,
    displayTrack = null,
    remotePlayback = null,
    remoteDisplayMode = false,
    remotePlaybackPositionMs = 0,
    remotePlaybackSyncAt = 0,
    remotePlaybackRate = 1,
    remotePlaybackState = 'stopped',
    remoteHasPosition = false,
    remoteUiTimer = 0,
    remoteDeviceSnapshot = null,
    remoteDeviceStateReady = false,
    videoListenedSeconds = 0,
    lastVideoListenPosition = null,
    videoWatchCatalogKey = '',
    activePlayLog = null,
    pendingNextRequested = false,
    skipVideoCloseCleanup = false,
    multiroomApplyingCommand = false,
    multiroomStartToken = 0,
    multiroomRateTimer = 0,
    multiroomPrefetchAudio = null,
    multiroomPrefetchTrackId = '',
    roomStartJob = null,
    roomBuffering = false,
    roomWaitingSince = 0,
    roomLastSyncSeek = 0,
    roomPromotedAudio = null,
    roomGestureAudio = null,
    directAudioAttempt = 0,
    roomDriftEstimate = null,
    roomAudioStartedAt = 0,
    roomDjNext = null,
    vizSources = new WeakMap(),
    djContinuousMode = false,
    vizAudioContext = null,
    vizAnalyser = null,
    vizSource = null,
    vizFrequencyData = null,
    vizFrame = 0,
    vizLastFrameAt = 0,
    vizUnavailable = false;
  try {
    var savedShufflePreference = localStorage.getItem('personalMusicShufflePreferenceV2');
    if (savedShufflePreference !== null)
      shuffleEnabled = shufflePreference = savedShufflePreference === 'true';
  } catch (_) {}
  function visualizerInMultiroom() {
    var room = window.personalMusicMultiroom;
    if (!room) return false;
    try {
      return !!((room.isLeader && room.isLeader()) || (room.isFollower && room.isFollower()));
    } catch (_) {
      return false;
    }
  }
  function isIOSDevice() {
    return (
      /iPhone|iPad|iPod/i.test(navigator.userAgent || '') ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    );
  }
  function realVisualizerAllowed() {
    return !!(
      !isIOSDevice() &&
      el.ndAudio &&
      el.npViz &&
      !remoteDisplayMode &&
      !visualizerInMultiroom() &&
      !el.ndAudio.paused &&
      !el.ndAudio.ended &&
      el.ndAudio.currentSrc
    );
  }
  function resetVisualizerBars() {
    if (!el.npViz) return;
    Array.prototype.forEach.call(el.npViz.children, function (bar) {
      bar.style.removeProperty('height');
    });
    el.npPlayer.classList.remove('np-real-viz');
  }
  function stopRealVisualizer() {
    if (vizFrame) {
      cancelAnimationFrame(vizFrame);
      vizFrame = 0;
    }
    vizLastFrameAt = 0;
    resetVisualizerBars();
  }
  function initializeRealVisualizer() {
    if (vizUnavailable || !el.ndAudio) return false;
    var AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      vizUnavailable = true;
      return false;
    }
    try {
      if (!vizAudioContext) vizAudioContext = new AudioContextClass();
      if (!vizAnalyser) {
        vizAnalyser = vizAudioContext.createAnalyser();
        vizAnalyser.fftSize = 256;
        vizAnalyser.smoothingTimeConstant = 0.76;
        vizFrequencyData = new Uint8Array(vizAnalyser.frequencyBinCount);
        vizAnalyser.connect(vizAudioContext.destination);
      }
      vizSource = vizSources.get(el.ndAudio);
      if (!vizSource) {
        vizSource = vizAudioContext.createMediaElementSource(el.ndAudio);
        vizSources.set(el.ndAudio, vizSource);
        vizSource.connect(vizAnalyser);
      }
      return true;
    } catch (error) {
      vizUnavailable = true;
      return false;
    }
  }
  function drawRealVisualizer(timestamp) {
    vizFrame = 0;
    if (!realVisualizerAllowed() || !vizAnalyser) {
      stopRealVisualizer();
      return;
    }
    if (timestamp - vizLastFrameAt >= 40) {
      vizLastFrameAt = timestamp;
      vizAnalyser.getByteFrequencyData(vizFrequencyData);
      var bars = el.npViz.children,
        count = bars.length,
        maxBin = Math.min(vizFrequencyData.length, 72);
      for (var i = 0; i < count; i++) {
        var start = Math.floor(1 + Math.pow(i / count, 1.55) * (maxBin - 2)),
          end = Math.max(start + 1, Math.floor(1 + Math.pow((i + 1) / count, 1.55) * (maxBin - 2))),
          sum = 0,
          peak = 0;
        for (var bin = start; bin < end; bin++) {
          var sample = vizFrequencyData[bin] || 0;
          sum += sample;
          if (sample > peak) peak = sample;
        }
        var average = sum / Math.max(1, end - start),
          level = (average * 0.72 + peak * 0.28) / 255,
          height = Math.max(4, Math.min(27, 4 + Math.pow(level, 0.72) * 26));
        bars[i].style.height = height.toFixed(1) + 'px';
      }
    }
    vizFrame = requestAnimationFrame(drawRealVisualizer);
  }
  function refreshVisualizerMode() {
    if (!realVisualizerAllowed()) {
      stopRealVisualizer();
      return;
    }
    if (!initializeRealVisualizer()) {
      stopRealVisualizer();
      return;
    }
    el.npPlayer.classList.add('np-real-viz');
    if (vizAudioContext && (vizAudioContext.state === 'suspended' || vizAudioContext.state === 'interrupted')) {
      var resumed = vizAudioContext.resume();
      if (resumed && resumed.catch) resumed.catch(function () {});
    }
    if (!vizFrame) vizFrame = requestAnimationFrame(drawRealVisualizer);
  }
