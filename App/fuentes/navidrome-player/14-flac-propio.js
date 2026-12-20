  // FLAC propio para televisores (empezado 2026-12-01, decisión del usuario: "FLAC con decodificador propio").
  // El Samsung (TVSnes) falla al decodificar muchos FLAC con su decodificador (PIPELINE_ERROR_DECODE /
  // INITIALIZATION_FAILED), pero el navegador sí los decodifica por su cuenta (decodeAudioData). Este módulo
  // lee el FLAC original por tramos (sin convertir nada) y lo decodifica en el navegador.
  // Paso 1 (esta parte): medición. Una vez por apertura, en equipos "un solo FLAC" y sin nada sonando,
  // descarga y decodifica 3 tramos de 10 s de una canción y anota en el diagnóstico cuánto tarda la red y
  // cuánto el procesador. No abre ningún audio ni cambia lo que suena.
  var FLAC_PROPIO_CRC8 = (function () {
    var table = [];
    for (var i = 0; i < 256; i++) {
      var c = i;
      for (var j = 0; j < 8; j++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff;
      table.push(c);
    }
    return table;
  })();
  function flacPropioFrameHeaderAt(bytes, i) {
    // Devuelve true si en i empieza la cabecera de un frame FLAC válida (sincronía + CRC-8).
    if (bytes[i] !== 0xff || (bytes[i + 1] & 0xfe) !== 0xf8) return false;
    var b2 = bytes[i + 2],
      b3 = bytes[i + 3];
    if ((b2 >> 4) === 0 || (b2 & 0x0f) === 0x0f || (b3 >> 4) > 10 || (b3 & 1) || ((b3 >> 1) & 7) === 3 || ((b3 >> 1) & 7) === 7)
      return false;
    var p = i + 4,
      first = bytes[p],
      extra = 0;
    if (first < 0x80) extra = 0;
    else if ((first & 0xe0) === 0xc0) extra = 1;
    else if ((first & 0xf0) === 0xe0) extra = 2;
    else if ((first & 0xf8) === 0xf0) extra = 3;
    else if ((first & 0xfc) === 0xf8) extra = 4;
    else if ((first & 0xfe) === 0xfc) extra = 5;
    else if (first === 0xfe) extra = 6;
    else return false;
    p += 1 + extra;
    var bs = b2 >> 4,
      sr = b2 & 0x0f;
    if (bs === 6) p += 1;
    else if (bs === 7) p += 2;
    if (sr === 12) p += 1;
    else if (sr === 13 || sr === 14) p += 2;
    if (p >= bytes.length) return false;
    var crc = 0;
    for (var k = i; k < p; k++) crc = FLAC_PROPIO_CRC8[crc ^ bytes[k]];
    return crc === bytes[p];
  }
  function flacPropioFindFrame(bytes, from) {
    for (var i = Math.max(0, from); i + 16 < bytes.length; i++) if (flacPropioFrameHeaderAt(bytes, i)) return i;
    return -1;
  }
  function flacPropioRange(url, start, count) {
    var t0 = Date.now();
    return fetch(url, { headers: { Range: 'bytes=' + start + '-' + (start + count - 1) }, cache: 'no-store' }).then(
      function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        var total = 0,
          m = /\/(\d+)\s*$/.exec(response.headers.get('Content-Range') || '');
        if (m) total = Number(m[1]);
        return response.arrayBuffer().then(function (buffer) {
          return { bytes: new Uint8Array(buffer), total: total, ms: Date.now() - t0 };
        });
      },
    );
  }
  function flacPropioOpen(url) {
    // Lee los metadatos: STREAMINFO, dónde empieza el audio y el tamaño del archivo.
    return flacPropioRange(url, 0, 65536).then(function (first) {
      var head = first.bytes,
        info = null;
      if (head.length < 42 || head[0] !== 0x66 || head[1] !== 0x4c || head[2] !== 0x61 || head[3] !== 0x43)
        throw new Error('no es FLAC');
      function walk(bytes, offset) {
        if (offset + 4 > bytes.length)
          return flacPropioRange(url, offset, 4096).then(function (more) {
            var grown = new Uint8Array(offset + more.bytes.length);
            grown.set(bytes.subarray(0, Math.min(bytes.length, offset)));
            grown.set(more.bytes, offset);
            return walk(grown, offset);
          });
        var header = bytes[offset],
          length = (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3];
        if ((header & 0x7f) === 0) info = bytes.slice(offset + 4, offset + 4 + 34);
        var next = offset + 4 + length;
        if (header & 0x80) return next;
        if (next > 64 * 1024 * 1024) throw new Error('metadatos FLAC demasiado largos');
        return walk(bytes, next);
      }
      return Promise.resolve(walk(head, 4)).then(function (audioStart) {
        if (!info || !first.total) throw new Error('FLAC sin datos');
        var rate = ((info[10] << 12) | (info[11] << 4) | (info[12] >> 4)) >>> 0,
          channels = ((info[12] >> 1) & 7) + 1,
          bits = (((info[12] & 1) << 4) | (info[13] >> 4)) + 1,
          samples = (info[13] & 0x0f) * 4294967296 + ((info[14] << 24) >>> 0) + (info[15] << 16) + (info[16] << 8) + info[17],
          duration = rate && samples ? samples / rate : 0;
        if (!duration) throw new Error('FLAC sin duración');
        var header = info.slice();
        // Sin total de muestras ni MD5: cada tramo se decodifica como un FLAC corto e independiente.
        header[13] &= 0xf0;
        for (var i = 14; i < 34; i++) header[i] = 0;
        return {
          url: url,
          info: header,
          audioStart: audioStart,
          total: first.total,
          rate: rate,
          channels: channels,
          bits: bits,
          duration: duration,
          bytesPerSecond: (first.total - audioStart) / duration,
          metaMs: first.ms,
        };
      });
    });
  }
  function flacPropioDecode(ctx, flac, bytes) {
    var file = new Uint8Array(42 + bytes.length);
    file.set([0x66, 0x4c, 0x61, 0x43, 0x80, 0, 0, 34], 0);
    file.set(flac.info, 8);
    file.set(bytes, 42);
    return new Promise(function (resolve, reject) {
      var done = false,
        request = ctx.decodeAudioData(
          file.buffer,
          function (buffer) {
            done = true;
            resolve(buffer);
          },
          function (error) {
            done = true;
            reject(error || new Error('no decodifica'));
          },
        );
      if (request && request.then)
        request.then(null, function (error) {
          if (!done) reject(error);
        });
    });
  }
  // Lee y decodifica el tramo que empieza en el byte "from" (se ajusta al siguiente frame) y dura ~"seconds".
  // Devuelve el audio y el byte donde empieza el siguiente tramo, para encadenarlos sin huecos.
  function flacPropioChunk(ctx, flac, from, seconds) {
    var count = Math.min(flac.total - from, Math.ceil(flac.bytesPerSecond * seconds) + 65536);
    return flacPropioRange(flac.url, from, count).then(function (got) {
      var bytes = got.bytes,
        start = from === flac.audioStart ? 0 : flacPropioFindFrame(bytes, 0),
        last = from + bytes.length >= flac.total;
      if (start < 0) throw new Error('sin frame FLAC en el tramo');
      // El tramo termina justo antes de un frame completo: el resto se vuelve a leer en el siguiente.
      var end = last ? bytes.length : flacPropioFindFrame(bytes, Math.max(start + 16, bytes.length - 65536));
      if (end < 0) end = bytes.length;
      var t0 = Date.now();
      return flacPropioDecode(ctx, flac, bytes.subarray(start, end)).then(function (buffer) {
        return {
          buffer: buffer,
          next: last ? flac.total : from + end,
          fetchMs: got.ms,
          decodeMs: Date.now() - t0,
          bytes: end - start,
        };
      });
    });
  }
  var flacPropioProbeDone = false;
  function flacPropioProbe() {
    if (flacPropioProbeDone || !auth || !window.fetch) return;
    if (typeof singleFlacBlocksTransitions !== 'function' || !singleFlacBlocksTransitions()) return;
    if (!el.ndAudio || !(el.ndAudio.paused || playbackStopped) || djContinuousMode) return;
    var tracks = [];
    try {
      tracks = djPlayableTracks();
    } catch (_) {}
    if (!tracks.length) return;
    flacPropioProbeDone = true;
    var track = tracks[Math.floor(Math.random() * tracks.length)],
      ctx = typeof singleFlacAudioContext === 'function' ? singleFlacAudioContext() : null,
      result = {
        proxima: String(track.title || '') + ' — ' + String(track.artist || ''),
        nucleos: navigator.hardwareConcurrency || 0,
        memoria: navigator.deviceMemory || 0,
        tramos: [],
      };
    if (!ctx) return singleFlacDiag('prueba-flac-propio', Object.assign(result, { ok: false, error: 'sin Web Audio' }));
    flacPropioOpen(roomStreamUrl(track))
      .then(function (flac) {
        result.hz = flac.rate;
        result.bits = flac.bits;
        result.kbps = Math.round((flac.bytesPerSecond * 8) / 1000);
        result.metaMs = flac.metaMs;
        var from = flac.audioStart;
        function step(n) {
          if (n >= 3 || from >= flac.total) return null;
          return flacPropioChunk(ctx, flac, from, 10).then(function (chunk) {
            result.tramos.push({
              seg: Math.round(chunk.buffer.duration * 10) / 10,
              redMs: chunk.fetchMs,
              decodMs: chunk.decodeMs,
              kb: Math.round(chunk.bytes / 1024),
            });
            from = chunk.next;
            return step(n + 1);
          });
        }
        return step(0);
      })
      .then(function () {
        result.ok = true;
        singleFlacDiag('prueba-flac-propio', result);
      })
      .catch(function (error) {
        result.ok = false;
        result.error = String((error && (error.name + ': ' + error.message)) || error);
        singleFlacDiag('prueba-flac-propio', result);
      });
  }
  setTimeout(function () {
    var timer = setInterval(function () {
      if (flacPropioProbeDone) return clearInterval(timer);
      flacPropioProbe();
    }, 5000);
  }, 30000);
