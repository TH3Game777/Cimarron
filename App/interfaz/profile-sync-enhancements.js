(function () {
  'use strict';

  var running = null;
  var lastMusicBrainzRequest = 0;

  function bridge() {
    return window.__musicCatalogBridge;
  }
  function songs() {
    var b = bridge();
    return b && b.getSongs ? b.getSongs() : [];
  }
  function normalize(value) {
    return String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }
  function stripTrackNumber(value) {
    return String(value || '')
      .replace(/^\s*\d{1,3}\s*(?:[.)\]-]\s*|\s+-\s+)/, '')
      .trim();
  }
  function cleanTitle(value) {
    return stripTrackNumber(value)
      .replace(/\s*[\[(]?(?:feat\.?|ft\.?|featuring)\s+.*$/i, '')
      .trim();
  }
  function cleanArtist(value) {
    return stripTrackNumber(value);
  }
  function artistParts(value) {
    var raw = cleanArtist(value);
    var parts = raw
      .split(/\s*(?:,|;|&|\||\/)\s*|\s+(?:x|y|feat\.?|ft\.?|featuring|con)\s+/i)
      .map(normalize)
      .filter(Boolean);
    return parts.length ? parts : [normalize(raw)].filter(Boolean);
  }
  function durationSeconds(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    var parts = String(value || '')
      .trim()
      .split(':')
      .map(Number);
    if (
      !parts.length ||
      parts.some(function (part) {
        return !Number.isFinite(part);
      })
    )
      return 0;
    return parts.reduce(function (total, part) {
      return total * 60 + part;
    }, 0);
  }
  function hasOfficialProfile(song) {
    var links = (song && song.providerLinks) || {};
    return !!(
      links.appleMusic ||
      links.musicBrainz ||
      links.spotify ||
      links.discogs ||
      song.appleTrackId ||
      song.musicbrainzId ||
      song.discogsReleaseId ||
      song.spotifyUrl
    );
  }
  function wait(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }
  function persist() {
    var b = bridge();
    if (b && b.getCatalog && b.setCatalog) b.setCatalog(b.getCatalog());
  }

  function appleSearch(song) {
    return new Promise(function (resolve, reject) {
      var callback = 'safeAppleProfile_' + Date.now() + '_' + Math.random().toString(36).slice(2);
      var script = document.createElement('script'),
        timer;
      function cleanup() {
        if (timer) clearTimeout(timer);
        delete window[callback];
        script.remove();
      }
      window[callback] = function (data) {
        cleanup();
        resolve(
          ((data && data.results) || []).filter(function (item) {
            return item.kind === 'song' || item.wrapperType === 'track';
          }),
        );
      };
      script.onerror = function () {
        cleanup();
        reject(new Error('Apple Music no respondió.'));
      };
      timer = setTimeout(function () {
        cleanup();
        reject(new Error('Apple Music agotó el tiempo de espera.'));
      }, 15000);
      var query = cleanTitle(song.title) + ' ' + cleanArtist(song.artist);
      script.src =
        'https://itunes.apple.com/search?media=music&entity=song&limit=20&country=CO&term=' +
        encodeURIComponent(query) +
        '&callback=' +
        callback;
      document.head.appendChild(script);
    });
  }
  function appleScore(song, result) {
    var title = normalize(cleanTitle(song.title)),
      remoteTitle = normalize(cleanTitle(result.trackName));
    if (!title || title !== remoteTitle) return -1;
    var artist = normalize(cleanArtist(song.artist)),
      remoteArtist = normalize(result.artistName);
    var exactArtist = artist && artist === remoteArtist;
    var localParts = artistParts(song.artist),
      remoteParts = artistParts(result.artistName);
    var shared = localParts.some(function (part) {
      return remoteParts.indexOf(part) >= 0;
    });
    if (!exactArtist && !shared) return -1;
    var score = exactArtist ? 100 : 94;
    var album = String(song.album || '').trim();
    if (album && album !== '—' && normalize(album) === normalize(result.collectionName)) score += 6;
    var localDuration = durationSeconds(song.duration),
      remoteDuration = Number(result.trackTimeMillis || 0) / 1000;
    if (localDuration && remoteDuration) {
      var difference = Math.abs(localDuration - remoteDuration);
      if (difference > 20) return -1;
      if (difference <= 3) score += 6;
      else if (difference <= 8) score += 3;
    }
    var year =
      Number(song.year || song.releaseYear || song.albumYear) ||
      Number(String(song.releaseDate || '').slice(0, 4));
    var remoteYear = Number(String(result.releaseDate || '').slice(0, 4));
    if (year && remoteYear && year === remoteYear) score += 2;
    return score;
  }
  function chooseApple(song, results) {
    var seen = {};
    var ranked = (results || [])
      .filter(function (result) {
        var id = String(result.trackId || '');
        if (id && seen[id]) return false;
        if (id) seen[id] = true;
        return true;
      })
      .map(function (result) {
        return { result: result, score: appleScore(song, result) };
      })
      .filter(function (item) {
        return item.score >= 94;
      })
      .sort(function (a, b) {
        return b.score - a.score;
      });
    if (!ranked.length) return null;
    if (ranked.length === 1 || ranked[0].score - ranked[1].score >= 4) return ranked[0].result;
    var first = ranked[0].result,
      second = ranked[1].result;
    var sameRecording =
      normalize(first.trackName) === normalize(second.trackName) &&
      normalize(first.artistName) === normalize(second.artistName);
    var exactArtist = normalize(cleanArtist(song.artist)) === normalize(first.artistName);
    return sameRecording && exactArtist ? first : null;
  }
  function applyApple(song, result) {
    var link = result.trackViewUrl || '';
    song.providerLinks = Object.assign({}, song.providerLinks || {}, { appleMusic: link });
    song.appleTrackId = String(result.trackId || '');
    song.collectionId = result.collectionId || song.collectionId;
    song.metadataUrl = link || song.metadataUrl || '';
    song.title = result.trackName || cleanTitle(song.title) || song.title;
    song.artist = result.artistName || cleanArtist(song.artist) || song.artist;
    if (!song.album || song.album === '—') song.album = result.collectionName || song.album;
    if (!durationSeconds(song.duration) && result.trackTimeMillis)
      song.duration =
        Math.floor(result.trackTimeMillis / 60000) +
        ':' +
        String(Math.floor(result.trackTimeMillis / 1000) % 60).padStart(2, '0');
    song.releaseDate = song.releaseDate || result.releaseDate || '';
    if (!Number(song.year || song.releaseYear || song.albumYear))
      song.year = Number(String(result.releaseDate || '').slice(0, 4)) || 0;
    if (!song.genre || song.genre === '0' || song.genre === '—')
      song.genre = result.primaryGenreName || song.genre || 0;
    if (!song.artwork) song.artwork = result.artworkUrl100 || result.artworkUrl60 || '';
    song.source = 'Apple iTunes';
    song.metadataConfirmed = true;
    song.autoProfileSource = 'Apple Music';
    song.autoProfileLinkedAt = Date.now();
  }

  function musicBrainzArtists(recording) {
    return ((recording && recording['artist-credit']) || [])
      .map(function (item) {
        return typeof item === 'string' ? item : item.name || (item.artist && item.artist.name) || '';
      })
      .join('');
  }
  async function musicBrainzSearch(song) {
    var delay = Math.max(0, 1100 - (Date.now() - lastMusicBrainzRequest));
    if (delay) await wait(delay);
    lastMusicBrainzRequest = Date.now();
    var title = cleanTitle(song.title).replace(/["\\]/g, ' '),
      artist = cleanArtist(song.artist).replace(/["\\]/g, ' ');
    var query = 'recording:"' + title + '" AND artist:"' + artist + '"';
    var url = 'https://musicbrainz.org/ws/2/recording/?fmt=json&limit=10&query=' + encodeURIComponent(query);
    var response = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' });
    if (!response.ok) throw new Error('MusicBrainz HTTP ' + response.status);
    var data = await response.json();
    return data.recordings || [];
  }
  function musicBrainzScore(song, recording) {
    if (normalize(cleanTitle(song.title)) !== normalize(recording.title)) return -1;
    var local = normalize(cleanArtist(song.artist)),
      remote = normalize(musicBrainzArtists(recording));
    var exact = local && local === remote;
    var localParts = artistParts(song.artist),
      remoteParts = artistParts(musicBrainzArtists(recording));
    var shared = localParts.some(function (part) {
      return remoteParts.indexOf(part) >= 0;
    });
    if (!exact && !shared) return -1;
    var serviceScore = Number(recording.score) || 0;
    if (exact && serviceScore >= 85) return 100 + serviceScore / 100;
    if (shared && serviceScore >= 95) return 94 + serviceScore / 100;
    return -1;
  }
  function chooseMusicBrainz(song, recordings) {
    var ranked = (recordings || [])
      .map(function (recording) {
        return { recording: recording, score: musicBrainzScore(song, recording) };
      })
      .filter(function (item) {
        return item.score >= 94;
      })
      .sort(function (a, b) {
        return b.score - a.score;
      });
    if (!ranked.length) return null;
    if (ranked.length === 1) return ranked[0].recording;
    var first = ranked[0].recording,
      second = ranked[1].recording;
    var exact = normalize(cleanArtist(song.artist)) === normalize(musicBrainzArtists(first));
    var equivalent =
      normalize(first.title) === normalize(second.title) &&
      normalize(musicBrainzArtists(first)) === normalize(musicBrainzArtists(second));
    return exact && equivalent ? first : ranked[0].score - ranked[1].score >= 3 ? first : null;
  }
  function applyMusicBrainz(song, recording) {
    var artist = musicBrainzArtists(recording),
      release = (recording.releases || [])[0] || {};
    var link = 'https://musicbrainz.org/recording/' + recording.id;
    song.providerLinks = Object.assign({}, song.providerLinks || {}, { musicBrainz: link });
    song.musicbrainzId = recording.id;
    song.metadataUrl = link;
    song.title = recording.title || cleanTitle(song.title) || song.title;
    song.artist = artist || cleanArtist(song.artist) || song.artist;
    if (recording.length && !durationSeconds(song.duration))
      song.duration =
        Math.floor(recording.length / 60000) +
        ':' +
        String(Math.floor(recording.length / 1000) % 60).padStart(2, '0');
    if (release.id) song.releaseId = release.id;
    if ((!song.album || song.album === '—') && release.title) song.album = release.title;
    song.releaseDate = song.releaseDate || release.date || recording['first-release-date'] || '';
    if (!Number(song.year || song.releaseYear || song.albumYear))
      song.year = Number(String(song.releaseDate || '').slice(0, 4)) || 0;
    if (!song.artwork && release.id)
      song.artwork = 'https://coverartarchive.org/release/' + release.id + '/front-250';
    song.source = 'MusicBrainz';
    song.metadataConfirmed = true;
    song.autoProfileSource = 'MusicBrainz';
    song.autoProfileLinkedAt = Date.now();
  }

  window.autoLinkOfficialProfiles = function (options) {
    options = options || {};
    if (running) return running;
    var pending = songs().filter(function (song) {
      var title = cleanTitle(song.title),
        artist = cleanArtist(song.artist);
      return (
        title &&
        artist &&
        !/^(artista por identificar|artista desconocido|desconocido|unknown|—|-)$/i.test(artist) &&
        !hasOfficialProfile(song)
      );
    });
    var summary = {
      total: pending.length,
      checked: 0,
      linked: 0,
      apple: 0,
      musicBrainz: 0,
      skipped: 0,
      failed: 0,
    };
    running = (async function () {
      for (var index = 0; index < pending.length; index++) {
        var song = pending[index],
          linked = false,
          hadNetworkError = false;
        try {
          var apple = chooseApple(song, await appleSearch(song));
          if (apple) {
            applyApple(song, apple);
            summary.apple++;
            linked = true;
          }
        } catch (error) {
          hadNetworkError = true;
        }
        if (!linked) {
          try {
            var recording = chooseMusicBrainz(song, await musicBrainzSearch(song));
            if (recording) {
              applyMusicBrainz(song, recording);
              summary.musicBrainz++;
              linked = true;
            }
          } catch (error) {
            hadNetworkError = true;
          }
        }
        summary.checked++;
        if (linked) {
          summary.linked++;
          if (summary.linked % 10 === 0) persist();
        } else {
          summary.skipped++;
          if (hadNetworkError) summary.failed++;
        }
        if (typeof options.onProgress === 'function')
          options.onProgress({
            done: index + 1,
            total: pending.length,
            linked: summary.linked,
            apple: summary.apple,
            musicBrainz: summary.musicBrainz,
            skipped: summary.skipped,
            failed: summary.failed,
          });
        if (index < pending.length - 1) await wait(220);
      }
      if (summary.linked) persist();
      return summary;
    })().finally(function () {
      running = null;
    });
    return running;
  };

  function fileStem(value) {
    var name =
      String(value || '')
        .replace(/\\/g, '/')
        .split('/')
        .pop() || '';
    return normalize(name.replace(/\.[^.]+$/, ''));
  }
  function localFileKeys(song) {
    var keys = [];
    (song.files || []).forEach(function (file) {
      [file && file.name, file && file.path].forEach(function (value) {
        var key = fileStem(value);
        if (key && keys.indexOf(key) < 0) keys.push(key);
      });
    });
    return keys;
  }
  function candidateFileKeys(track) {
    var keys = [];
    [track && track.path, track && track.file, track && track.title].forEach(function (value) {
      var key = fileStem(value);
      if (key && keys.indexOf(key) < 0) keys.push(key);
    });
    return keys;
  }
  function navidromeCandidateScore(song, track) {
    var files = localFileKeys(song),
      remoteFiles = candidateFileKeys(track);
    var exactFile = files.some(function (key) {
      return remoteFiles.indexOf(key) >= 0;
    });
    var title = normalize(song.title),
      remoteTitle = normalize(track.title),
      score = exactFile ? 40 : 0;
    if (title && remoteTitle) {
      if (title === remoteTitle) score += 14;
      else if (remoteTitle.indexOf(title) >= 0 || title.indexOf(remoteTitle) >= 0) score += 7;
    }
    var artist = normalize(cleanArtist(song.artist)),
      remoteArtist = normalize(track.artist);
    if (artist && remoteArtist) {
      if (artist === remoteArtist) score += 10;
      else if (remoteArtist.indexOf(artist) >= 0 || artist.indexOf(remoteArtist) >= 0) score += 7;
      else {
        var localParts = artistParts(song.artist),
          remoteParts = artistParts(track.artist);
        if (
          localParts.some(function (part) {
            return remoteParts.indexOf(part) >= 0;
          })
        )
          score += 5;
      }
    }
    var album = normalize(song.album),
      remoteAlbum = normalize(track.album);
    if (album && remoteAlbum && album === remoteAlbum) score += 4;
    var localDuration = durationSeconds(song.duration),
      remoteDuration = Number(track.duration) || 0;
    if (localDuration && remoteDuration) {
      var difference = Math.abs(localDuration - remoteDuration);
      if (difference <= 3) score += 5;
      else if (difference <= 10) score += 2;
      else if (difference > 30 && !exactFile) score -= 8;
    }
    return { track: track, score: score, exactFile: exactFile };
  }
  function chooseNavidromeCandidate(song, candidates) {
    var ranked = (candidates || [])
      .map(function (track) {
        return navidromeCandidateScore(song, track);
      })
      .sort(function (a, b) {
        return b.score - a.score;
      });
    if (!ranked.length) return null;
    if (ranked[0].exactFile) return ranked[0].track;
    if (ranked[0].score < 18) return null;
    if (
      ranked.length > 1 &&
      ranked[0].score - ranked[1].score < 2 &&
      String(ranked[0].track.id) !== String(ranked[1].track.id)
    )
      return null;
    return ranked[0].track;
  }
  function searchNavidromeSong(player, song) {
    var fileQueries = (song.files || [])
      .map(function (file) {
        return String((file && file.name) || '')
          .replace(/\.[^.]+$/, '')
          .trim();
      })
      .filter(Boolean);
    var queries = Array.from(
      new Set(
        fileQueries
          .concat([String(song.title || '') + ' ' + cleanArtist(song.artist), String(song.title || '')])
          .map(function (value) {
            return value.trim();
          })
          .filter(Boolean),
      ),
    );
    var found = [],
      seen = {};
    function next(index) {
      if (index >= queries.length) return Promise.resolve(found);
      return player
        .libraryRequest('search3', {
          query: queries[index],
          songCount: 100,
          songOffset: 0,
          albumCount: 0,
          albumOffset: 0,
          artistCount: 0,
          artistOffset: 0,
        })
        .then(
          function (response) {
            var list = (response && response.searchResult3 && response.searchResult3.song) || [];
            if (!Array.isArray(list)) list = list ? [list] : [];
            list.forEach(function (track) {
              var id = String((track && track.id) || '');
              if (id && !seen[id]) {
                seen[id] = true;
                found.push(track);
              }
            });
            return next(index + 1);
          },
          function () {
            return next(index + 1);
          },
        );
    }
    return next(0).then(function (candidates) {
      return { track: chooseNavidromeCandidate(song, candidates), candidateCount: candidates.length };
    });
  }
  function waitForNavidromeScan(player) {
    var b = bridge();
    if (b && b.notify) b.notify('Navidrome aún no había indexado la canción. Actualizando su biblioteca…');
    function poll(attempt) {
      return player.libraryRequest('getScanStatus', {}).then(function (response) {
        var status = (response && response.scanStatus) || {};
        if (!status.scanning) return status;
        if (attempt >= 100)
          throw new Error('Navidrome sigue escaneando. Espera un momento y vuelve a intentarlo.');
        return wait(1500).then(function () {
          return poll(attempt + 1);
        });
      });
    }
    return player
      .libraryRequest('startScan', {})
      .catch(function (error) {
        return player.libraryRequest('getScanStatus', {}).then(function (response) {
          if (response && response.scanStatus && response.scanStatus.scanning) return null;
          throw error;
        });
      })
      .then(function () {
        return wait(900);
      })
      .then(function () {
        return poll(0);
      });
  }
  function saveNavidromeLink(song, track) {
    song.navidromeId = String(track.id || '');
    song.navidromePlayCount = Number(track.playCount) || 0;
    song.navidromeCoverArt = track.coverArt || song.navidromeCoverArt || '';
    if ((!song.duration || song.duration === 0 || song.duration === '0') && track.duration)
      song.duration =
        Math.floor(Number(track.duration) / 60) +
        ':' +
        String(Math.floor(Number(track.duration)) % 60).padStart(2, '0');
    persist();
  }
  function installPlaylistResolver(attempt) {
    var player = window.personalMusicPlayer;
    if (!player || !player.libraryRequest || !player.addTrackIdToPlaylist) {
      if ((attempt || 0) < 40)
        setTimeout(function () {
          installPlaylistResolver((attempt || 0) + 1);
        }, 250);
      return;
    }
    if (player.__safePlaylistResolverInstalled) return;
    player.__safePlaylistResolverInstalled = true;
    player.addToPlaylist = function (key, playlistId) {
      var song = songs().find(function (item) {
        return String(item.key) === String(key);
      });
      if (!song) return Promise.reject(new Error('No se encontró la canción en el catálogo local.'));
      if (song.navidromeId) return player.addTrackIdToPlaylist(song.navidromeId, playlistId);
      return searchNavidromeSong(player, song)
        .then(function (result) {
          if (result.track) return result.track;
          return waitForNavidromeScan(player)
            .then(function () {
              return searchNavidromeSong(player, song);
            })
            .then(function (retry) {
              if (retry.track) return retry.track;
              if (!retry.candidateCount)
                throw new Error(
                  'Navidrome terminó de escanear, pero todavía no encontró el archivo de «' +
                    song.title +
                    '».',
                );
              throw new Error(
                'Navidrome encontró resultados, pero ninguno coincide de forma segura con «' +
                  song.title +
                  '».',
              );
            });
        })
        .then(function (track) {
          saveNavidromeLink(song, track);
          if (player.catalogChanged) player.catalogChanged();
          return player.addTrackIdToPlaylist(track.id, playlistId);
        });
    };
  }
  installPlaylistResolver(0);
})();
