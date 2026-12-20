// Sobre lo que suena (2026-11-25): bajo el reproductor muestra información del artista y del álbum
// de la canción actual. Usa primero los datos del catálogo (biografía, foto, año, género, temas) y,
// si falta la biografía, consulta un resumen corto en Wikipedia en español (gratis, solo lectura).
// No modifica el catálogo ni los perfiles: lo traído de Wikipedia queda en una caché aparte.
(function () {
  'use strict';
  var CACHE_KEY = 'cimarronSobreLoQueSuenaV1',
    cache = {},
    pending = {},
    last = '';
  try { cache = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}') || {}; } catch (e) { cache = {}; }
  function save() { try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch (e) {} }
  function fold(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function short(text, max) {
    text = String(text || '').replace(/\s+/g, ' ').trim();
    if (text.length <= max) return text;
    var cut = text.slice(0, max), dot = cut.lastIndexOf('. ');
    return (dot > max * 0.5 ? cut.slice(0, dot + 1) : cut.replace(/\s+\S*$/, '') + '…');
  }
  function bridge() { return window.__musicCatalogBridge; }
  function songsOf() { var b = bridge(); return (b && b.getSongs && b.getSongs()) || []; }
  function profiles() { var b = bridge(); var c = b && b.getCatalog && b.getCatalog(); return (c && c.artistProfiles) || {}; }
  function profileFor(name) {
    var all = profiles(), key = fold(name);
    if (all[name]) return all[name];
    for (var k in all) if (fold(k) === key) return all[k];
    return {};
  }
  function primary(song) { return window.primaryArtistForSong ? window.primaryArtistForSong(song) : song.artist || ''; }
  function wiki(query, accept) {
    if (cache[query]) return Promise.resolve(cache[query]);
    if (pending[query]) return pending[query];
    var base = 'https://es.wikipedia.org/w/api.php?format=json&origin=*&action=query';
    pending[query] = fetch(base + '&list=search&srlimit=3&srsearch=' + encodeURIComponent(query))
      .then(function (r) { if (!r.ok) throw Error('HTTP ' + r.status); return r.json(); })
      .then(function (d) {
        var hits = (d.query && d.query.search) || [], hit = hits.filter(function (h) { return !accept || accept(h.title); })[0];
        if (!hit) return { none: true };
        return fetch(base + '&prop=extracts%7Cpageimages&exintro=1&explaintext=1&piprop=thumbnail&pithumbsize=400&titles=' + encodeURIComponent(hit.title))
          .then(function (r) { return r.json(); })
          .then(function (d2) {
            var p = Object.values((d2.query && d2.query.pages) || {})[0] || {};
            return { text: p.extract || '', image: (p.thumbnail && p.thumbnail.source) || '', url: 'https://es.wikipedia.org/wiki/' + encodeURIComponent(String(hit.title).replace(/ /g, '_')) };
          });
      })
      .then(function (res) { cache[query] = Object.assign({ at: Date.now() }, res); save(); return cache[query]; })
      .catch(function () { return { none: true, error: true }; })
      .then(function (res) { delete pending[query]; return res; });
    return pending[query];
  }
  function ensureBox() {
    var box = document.getElementById('npAbout');
    if (box) return box;
    var player = document.getElementById('npPlayer');
    if (!player) return null;
    player.insertAdjacentHTML('afterend', '<section class="np-about" id="npAbout" hidden><div class="np-about-card" data-about="artist"></div><div class="np-about-card" data-about="album"></div></section>');
    box = document.getElementById('npAbout');
    box.addEventListener('click', function (e) {
      var b = e.target.closest('[data-about-open]'); if (!b) return;
      var br = bridge(); if (!br) return;
      if (b.dataset.aboutOpen === 'artist' && br.openArtistInfo) br.openArtistInfo(b.dataset.name);
      if (b.dataset.aboutOpen === 'album' && br.openAlbumInfo) {
        var song = songsOf().filter(function (s) { return fold(s.album) === fold(b.dataset.name); })[0];
        if (song) br.openAlbumInfo(song);
      }
    });
    return box;
  }
  function card(kind, name, image, facts, text, source, link) {
    return (image ? '<img src="' + esc(image) + '" alt="" loading="lazy">' : '<span class="np-about-ph" aria-hidden="true">' + (kind === 'artist' ? '♪' : '◎') + '</span>') +
      '<div><small>' + (kind === 'artist' ? 'SOBRE EL ARTISTA' : 'SOBRE EL ÁLBUM') + '</small><h4>' + esc(name) + '</h4>' +
      (facts.length ? '<p class="np-about-facts">' + facts.map(esc).join(' · ') + '</p>' : '') +
      '<p class="np-about-text">' + (text ? esc(text) : '<i>Sin información todavía.</i>') + '</p>' +
      '<p class="np-about-foot"><button type="button" data-about-open="' + kind + '" data-name="' + esc(name) + '">' + (kind === 'artist' ? 'Ver perfil completo' : 'Ver todos los temas') + '</button>' +
      (link ? ' <a href="' + esc(link) + '" target="_blank" rel="noopener">' + esc(source) + ' ↗</a>' : source ? ' <span>' + esc(source) + '</span>' : '') + '</p></div>';
  }
  function update() {
    var artistEl = document.getElementById('ndNowArtist'), albumEl = document.getElementById('ndNowAlbum'), box = ensureBox();
    if (!artistEl || !box) return;
    var artist = artistEl.hidden ? '' : artistEl.textContent.trim(), album = albumEl && !albumEl.hidden ? albumEl.textContent.trim() : '';
    if (artist === 'Elige una canción de la biblioteca') artist = '';
    var sig = artist + '|' + album;
    if (sig === last) return;
    last = sig;
    box.hidden = !artist && !album;
    if (box.hidden) return;
    var all = songsOf(),
      byArtist = all.filter(function (s) { return fold(primary(s)) === fold(artist) || fold(s.artist) === fold(artist); }),
      byAlbum = all.filter(function (s) { return album && fold(s.album) === fold(album) && (!artist || fold(s.artist).indexOf(fold(artist)) >= 0 || fold(primary(s)) === fold(artist)); });
    if (!byAlbum.length && album) byAlbum = all.filter(function (s) { return fold(s.album) === fold(album); });
    // Artista
    var aCard = box.querySelector('[data-about="artist"]');
    aCard.hidden = !artist;
    if (artist) {
      var prof = profileFor(artist),
        albums = {}, genres = {};
      byArtist.forEach(function (s) { if (s.album) albums[fold(s.album)] = 1; if (s.genre) genres[s.genre] = (genres[s.genre] || 0) + 1; });
      var topGenre = Object.keys(genres).sort(function (a, b) { return genres[b] - genres[a]; })[0],
        facts = [byArtist.length + (byArtist.length === 1 ? ' canción' : ' canciones') + ' en tu biblioteca', Object.keys(albums).length + (Object.keys(albums).length === 1 ? ' álbum' : ' álbumes')];
      if (topGenre) facts.push(topGenre);
      if (prof.country) facts.push(prof.country);
      var image = prof.imageUrl || (byArtist.filter(function (s) { return s.artwork; })[0] || {}).artwork || '';
      if (prof.biography) aCard.innerHTML = card('artist', artist, image, facts, short(prof.biography, 420), prof.biographySource === 'wikipedia' ? 'Wikipedia' : 'Tu perfil', prof.wikiUrl || '');
      else {
        aCard.innerHTML = card('artist', artist, image, facts, 'Buscando en Wikipedia…', '', '');
        var mine = sig;
        wiki(artist + ' música', function (t) { return fold(t).indexOf(fold(artist).split(' ')[0]) >= 0; }).then(function (w) {
          if (last !== mine) return;
          aCard.innerHTML = card('artist', artist, image || w.image, facts, w.text ? short(w.text, 420) : (w.error ? 'Sin conexión para buscar la biografía.' : ''), w.text ? 'Wikipedia' : '', w.url || '');
        });
      }
    }
    // Álbum
    var bCard = box.querySelector('[data-about="album"]');
    bCard.hidden = !album;
    if (album) {
      var s0 = byAlbum[0] || {}, secs = 0;
      byAlbum.forEach(function (s) { secs += Number(s.duration) || 0; });
      var year = Number(s0.year || s0.releaseYear || s0.albumYear) || 0,
        bf = [];
      if (year) bf.push(String(year));
      if (s0.genre) bf.push(s0.genre);
      bf.push(byAlbum.length + (byAlbum.length === 1 ? ' tema' : ' temas') + ' en tu biblioteca');
      if (secs > 60) bf.push(Math.round(secs / 60) + ' min');
      var cover = s0.artwork || '', cKey = fold(album);
      bCard.innerHTML = card('album', album, cover, bf, 'Buscando en Wikipedia…', '', '');
      var mine2 = sig;
      wiki('"' + album + '" ' + (artist || '') + ' álbum', function (t) { return fold(t).indexOf(cKey) >= 0 || cKey.indexOf(fold(t).replace(/ album.*$/, '')) >= 0; }).then(function (w) {
        if (last !== mine2) return;
        bCard.innerHTML = card('album', album, cover || w.image, bf, w.text ? short(w.text, 360) : '', w.text ? 'Wikipedia' : '', w.url || '');
      });
    }
  }
  function start() {
    var a = document.getElementById('ndNowArtist');
    if (!a) return setTimeout(start, 500);
    var obs = new MutationObserver(function () { clearTimeout(start.t); start.t = setTimeout(update, 250); });
    ['ndNowArtist', 'ndNowAlbum'].forEach(function (id) {
      var n = document.getElementById(id);
      if (n) obs.observe(n, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    });
    update();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
