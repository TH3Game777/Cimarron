// Vista artista y álbum (2026-11-25): botón en la columna "Cola de reproducción" que alterna, como en
// Spotify, entre la cola y una vista con lo que suena: tarjetas «Sobre el artista» / «Sobre el álbum»
// (las de sobre-lo-que-suena.js, que se mueven aquí) y los próximos conciertos del artista en Colombia,
// en orden: Armenia (Quindío), Eje Cafetero, resto de Colombia.
// En modo DJ (DJ Tambo) abre en la vista del artista y el botón queda bloqueado mientras dure el DJ.
// La clave de la fuente se guarda en el servidor (/api/ajustes/conciertos) y la usan todos los equipos.
// Pieza aparte: no modifica el reproductor, la Cabina ni la cola; solo mueve la caja #npAbout y lee
// el aviso de la cola para saber si el DJ está activo. En pantallas angostas todo queda como antes
// (tarjetas bajo el reproductor) y los conciertos aparecen debajo de ellas.
(function () {
  'use strict';
  var PREF = 'cimarronVistaArtistaV1', // 'cola' | 'artista'
    CONF = 'cimarronConciertosV1', // { fuente: 'bandsintown'|'ticketmaster', clave: '...' }
    CACHE = 'cimarronConciertosCacheV1',
    HORAS = 12;
  var panel, cabeza, boton, vista, conciertos, abajo, dialogo,
    eleccion = leer(PREF, 'cola'),
    djActivo = false,
    artistaActual = '',
    pedido = 0;

  function leer(k, d) { try { var v = localStorage.getItem(k); return v == null ? d : v; } catch (e) { return d; } }
  function leerJson(k) { try { return JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch (e) { return {}; } }
  function guardar(k, v) { try { localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); } catch (e) {} }
  function fold(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function crear(tag, clase, html) { var e = document.createElement(tag); if (clase) e.className = clase; if (html != null) e.innerHTML = html; return e; }

  // ---------- Orden por cercanía a Armenia ----------
  var QUINDIO = 'armenia calarca circasia filandia salento montenegro quimbaya la tebaida genova pijao cordoba buenavista'.split(' ');
  var EJE = ['pereira', 'dosquebradas', 'santa rosa de cabal', 'la virginia', 'marsella', 'belen de umbria', 'manizales', 'chinchina', 'villamaria', 'la dorada', 'riosucio', 'anserma', 'neira', 'palestina', 'cartago'];
  var DEPTOS_EJE = ['quindio', 'risaralda', 'caldas'];
  function nivel(ev) {
    var c = fold(ev.ciudad), r = fold(ev.region);
    if (c === 'armenia' && (!r || r.indexOf('quindio') >= 0)) return 0;
    if (QUINDIO.indexOf(c) >= 0 || EJE.indexOf(c) >= 0 || DEPTOS_EJE.some(function (d) { return r.indexOf(d) >= 0; })) return 1;
    return 2;
  }
  var NIVELES = ['En Armenia, Quindío', 'En el Eje Cafetero', 'En el resto de Colombia'];
  function esColombia(pais) { var p = fold(pais); return p === 'colombia' || p === 'co'; }

  // ---------- Fuentes de conciertos ----------
  function deBandsintown(artista, clave) {
    var url = 'https://rest.bandsintown.com/artists/' + encodeURIComponent(artista.replace(/\//g, '%252F')) + '/events?date=upcoming&app_id=' + encodeURIComponent(clave);
    return fetch(url).then(function (r) { if (!r.ok) throw Error('HTTP ' + r.status); return r.json(); }).then(function (d) {
      if (!Array.isArray(d)) return [];
      return d.map(function (e) {
        var v = e.venue || {}, oferta = (e.offers || [])[0] || {};
        return { fecha: String(e.datetime || e.starts_at || '').slice(0, 10), hora: String(e.datetime || '').slice(11, 16), lugar: v.name || '', ciudad: v.city || '', region: v.region || '', pais: v.country || '', url: oferta.url || e.url || '', titulo: e.title || '' };
      });
    });
  }
  function deTicketmaster(artista, clave) {
    var url = 'https://app.ticketmaster.com/discovery/v2/events.json?countryCode=CO&classificationName=music&size=50&sort=date,asc&keyword=' + encodeURIComponent(artista) + '&apikey=' + encodeURIComponent(clave);
    return fetch(url).then(function (r) { if (!r.ok) throw Error('HTTP ' + r.status); return r.json(); }).then(function (d) {
      var evs = (d._embedded && d._embedded.events) || [], key = fold(artista);
      return evs.filter(function (e) {
        var ats = (e._embedded && e._embedded.attractions) || [];
        return ats.some(function (a) { return fold(a.name) === key; }) || (!ats.length && fold(e.name).indexOf(key) >= 0);
      }).map(function (e) {
        var v = ((e._embedded && e._embedded.venues) || [])[0] || {}, s = (e.dates && e.dates.start) || {};
        return { fecha: s.localDate || '', hora: String(s.localTime || '').slice(0, 5), lugar: v.name || '', ciudad: (v.city && v.city.name) || '', region: (v.state && v.state.name) || '', pais: (v.country && (v.country.countryCode || v.country.name)) || '', url: e.url || '', titulo: e.name || '' };
      });
    });
  }
  function buscar(artista) {
    var conf = leerJson(CONF);
    if (!conf.clave) return Promise.resolve({ sinFuente: true });
    var cache = leerJson(CACHE), k = conf.fuente + '|' + fold(artista), c = cache[k];
    if (c && Date.now() - c.at < HORAS * 3600e3) return Promise.resolve(c);
    var f = conf.fuente === 'ticketmaster' ? deTicketmaster : deBandsintown;
    return f(artista, conf.clave).then(function (lista) {
      var hoy = new Date().toISOString().slice(0, 10);
      lista = lista.filter(function (e) { return esColombia(e.pais) && (!e.fecha || e.fecha >= hoy); });
      lista.forEach(function (e) { e.nivel = nivel(e); });
      lista.sort(function (a, b) { return a.nivel - b.nivel || (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0); });
      var res = { at: Date.now(), eventos: lista };
      cache = leerJson(CACHE);
      cache[k] = res;
      var claves = Object.keys(cache);
      if (claves.length > 300) claves.sort(function (a, b) { return cache[a].at - cache[b].at; }).slice(0, claves.length - 300).forEach(function (x) { delete cache[x]; });
      guardar(CACHE, cache);
      return res;
    }).catch(function (e) { return { error: String((e && e.message) || e) }; });
  }

  var MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
  function fechaCorta(f) { var p = String(f).split('-'); return p.length === 3 ? Number(p[2]) + ' ' + MESES[Number(p[1]) - 1] + ' ' + p[0] : f; }

  function pintarConciertos(artista, res) {
    if (!conciertos) return;
    var h = '<small>PRÓXIMOS CONCIERTOS</small><h4>' + esc(artista) + '</h4>';
    if (res.cargando) h += '<p class="va-nota">Buscando conciertos…</p>';
    else if (res.sinFuente) h += '<p class="va-nota">Falta elegir la fuente de conciertos.</p><p><button type="button" data-va-config>Configurar fuente</button></p>';
    else if (res.error) h += '<p class="va-nota">No se pudo consultar (' + esc(res.error) + '). Revisa la conexión o la clave.</p><p><button type="button" data-va-config>Configurar fuente</button></p>';
    else if (!res.eventos.length) h += '<p class="va-nota">No hay conciertos anunciados en Colombia por ahora.</p>';
    else {
      var nv = -1;
      res.eventos.forEach(function (e) {
        if (e.nivel !== nv) { nv = e.nivel; h += '<p class="va-nivel">' + NIVELES[nv] + '</p>'; }
        h += '<a class="va-evento" ' + (e.url ? 'href="' + esc(e.url) + '" target="_blank" rel="noopener"' : '') + '><b>' + esc(fechaCorta(e.fecha)) + (e.hora && e.hora !== '00:00' ? ' · ' + esc(e.hora) : '') + '</b><span>' + esc([e.lugar, e.ciudad].filter(Boolean).join(', ')) + '</span></a>';
      });
      if (!res.eventos.some(function (e) { return e.nivel === 0; })) h = h.replace('<p class="va-nivel">', '<p class="va-nota">Nada en Armenia por ahora.</p><p class="va-nivel">');
    }
    conciertos.innerHTML = h;
    conciertos.hidden = false;
  }
  function actualizarConciertos() {
    var a = document.getElementById('ndNowArtist'), artista = a && !a.hidden ? a.textContent.trim() : '';
    if (artista === 'Elige una canción de la biblioteca') artista = '';
    if (artista) artista = String(artista.split(/\s*[,;&]\s*|\s+(?:feat|ft)\.?\s+/i)[0] || artista).trim();
    if (!conciertos) return;
    if (!artista) { conciertos.hidden = true; artistaActual = ''; return; }
    if (artista === artistaActual) return;
    artistaActual = artista;
    var mio = ++pedido;
    pintarConciertos(artista, { cargando: true });
    buscar(artista).then(function (res) { if (mio === pedido) pintarConciertos(artista, res); });
  }

  // ---------- Clave compartida en el servidor (/api/ajustes/conciertos) ----------
  // La clave vive en el servidor de Cimarrón para que todos los equipos la usen; la copia local es
  // solo caché (sirve si el servidor no responde).
  function subirAlServidor(conf) {
    return fetch('/api/ajustes/conciertos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(conf) }).catch(function () {});
  }
  function traerDelServidor() {
    return fetch('/api/ajustes/conciertos', { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw Error(); return r.json(); })
      .then(function (srv) {
        var local = leerJson(CONF);
        if (srv && srv.clave) {
          if (srv.clave !== local.clave || srv.fuente !== local.fuente) { guardar(CONF, { fuente: srv.fuente, clave: srv.clave }); guardar(CACHE, {}); artistaActual = ''; actualizarConciertos(); }
        } else if (local.clave) subirAlServidor(local); // primera vez: la clave escrita en este equipo pasa a ser la de todos
      })
      .catch(function () {});
  }

  // ---------- Configuración de la fuente ----------
  function abrirConfig() {
    if (!dialogo) {
      dialogo = crear('dialog', 'va-config', '<h3>Fuente de conciertos</h3><p>Los conciertos se consultan en internet con una clave gratuita. Se guarda en tu servidor de Cimarrón y sirve para todos tus equipos.</p>' +
        '<label>Fuente<select class="fieldInput" id="vaFuente"><option value="bandsintown">Bandsintown (mejor cobertura de artistas)</option><option value="ticketmaster">Ticketmaster (clave inmediata)</option></select></label>' +
        '<label>Clave (app_id o API key)<input class="fieldInput" id="vaClave" autocomplete="off" spellcheck="false" data-1p-ignore="true" data-lpignore="true"></label>' +
        '<p class="va-nota">Bandsintown: pedir «app_id» en help.artists.bandsintown.com. Ticketmaster: crear cuenta en developer.ticketmaster.com y copiar la «Consumer Key».</p>' +
        '<div class="dialogActions"><button type="button" class="primary" id="vaGuardar">Guardar</button><button type="button" id="vaCancelar">Cancelar</button></div>');
      document.body.appendChild(dialogo);
      dialogo.querySelector('#vaCancelar').onclick = function () { dialogo.close(); };
      dialogo.querySelector('#vaGuardar').onclick = function () {
        var conf = { fuente: dialogo.querySelector('#vaFuente').value, clave: dialogo.querySelector('#vaClave').value.trim() };
        guardar(CONF, conf);
        subirAlServidor(conf);
        guardar(CACHE, {});
        dialogo.close();
        artistaActual = '';
        actualizarConciertos();
      };
    }
    var conf = leerJson(CONF);
    dialogo.querySelector('#vaFuente').value = conf.fuente || 'bandsintown';
    dialogo.querySelector('#vaClave').value = conf.clave || '';
    try { dialogo.showModal(); } catch (e) {}
  }
  function botonEnConfiguracion() {
    var acciones = document.querySelector('#settingsMenu .headerActions');
    if (!acciones || document.getElementById('vaConfigBtn')) return;
    var b = crear('button', '', '🎤 Fuente de conciertos');
    b.type = 'button';
    b.id = 'vaConfigBtn';
    b.title = 'Elegir de dónde salen los próximos conciertos del artista';
    b.onclick = abrirConfig;
    var stats = document.getElementById('statsBtn');
    if (stats) stats.insertAdjacentElement('afterend', b); else acciones.appendChild(b);
  }

  // ---------- Vista y botón ----------
  function enColumna() { var f = document.querySelector('.cabina-fila'); return !!(f && f.classList.contains('con-cola') && panel); }
  function colocar() {
    var about = document.getElementById('npAbout'), player = document.getElementById('npPlayer');
    if (!conciertos) return;
    if (enColumna()) {
      if (about && about.parentNode !== vista) vista.insertBefore(about, vista.firstChild);
      if (conciertos.parentNode !== vista) vista.appendChild(conciertos);
    } else {
      // Pantalla angosta: tarjetas bajo el reproductor como siempre y los conciertos después.
      if (about && player && about.parentNode === vista) player.insertAdjacentElement('afterend', about);
      var tras = (about && about.parentNode !== vista ? about : null) || document.querySelector('.cabina-fila') || player;
      if (tras && conciertos.previousElementSibling !== tras) tras.insertAdjacentElement('afterend', conciertos);
    }
    aplicar();
  }
  function aplicar() {
    if (!panel) return;
    var artista = djActivo || eleccion === 'artista';
    panel.classList.toggle('va-modo-artista', artista && enColumna());
    vista.hidden = !(artista && enColumna());
    boton.disabled = djActivo;
    boton.setAttribute('aria-pressed', String(artista));
    boton.title = djActivo ? 'Modo DJ activo: vista del artista fija mientras suena el DJ' : artista ? 'Ver la cola de reproducción' : 'Ver artista y álbum de lo que suena';
    boton.setAttribute('aria-label', boton.title);
    var t = cabeza.querySelector('.va-titulo');
    if (t) t.textContent = djActivo ? 'Sonando · DJ Tambo' : 'Sobre lo que suena';
  }
  function revisarDj() {
    var n = document.querySelector('#npQueueDialog .np-queue-note'), dj = !!(n && /^Modo DJ activo/.test(n.textContent || ''));
    if (dj !== djActivo) { djActivo = dj; aplicar(); }
  }
  function montar() {
    panel = document.querySelector('.cabina-cola-panel');
    if (!panel) return false;
    if (panel.querySelector('.va-boton')) return true;
    cabeza = panel.querySelector('.cabina-cola-cabeza');
    cabeza.appendChild(crear('h2', 'va-titulo', 'Sobre lo que suena'));
    boton = crear('button', 'va-boton', '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.2-4 4.4-6 8-6s6.8 2 8 6"/></svg>');
    boton.type = 'button';
    cabeza.appendChild(boton);
    vista = crear('div', 'va-vista');
    vista.hidden = true;
    panel.appendChild(vista);
    conciertos = crear('section', 'va-conciertos np-about-card');
    conciertos.hidden = true;
    conciertos.addEventListener('click', function (e) { if (e.target.closest('[data-va-config]')) abrirConfig(); });
    boton.addEventListener('click', function () {
      if (djActivo) return;
      eleccion = eleccion === 'artista' ? 'cola' : 'artista';
      guardar(PREF, eleccion);
      aplicar();
    });
    var fila = document.querySelector('.cabina-fila');
    if (fila) new MutationObserver(colocar).observe(fila, { attributes: true, attributeFilter: ['class'] });
    var dlg = document.getElementById('npQueueDialog');
    if (dlg) new MutationObserver(revisarDj).observe(dlg, { childList: true, subtree: true, characterData: true });
    ['ndNowArtist', 'ndNowAlbum'].forEach(function (id) {
      var n = document.getElementById(id);
      if (n) new MutationObserver(function () { clearTimeout(montar.t); montar.t = setTimeout(function () { colocar(); actualizarConciertos(); }, 400); }).observe(n, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    });
    window.addEventListener('personal-music-track', function () { setTimeout(revisarDj, 50); });
    // sobre-lo-que-suena.js crea #npAbout cuando suena algo: se coloca en cuanto aparece.
    var esperas = 0, t = setInterval(function () { if (document.getElementById('npAbout') || ++esperas > 120) { clearInterval(t); colocar(); } }, 500);
    revisarDj();
    colocar();
    actualizarConciertos();
    return true;
  }
  function iniciar() {
    botonEnConfiguracion();
    traerDelServidor();
    if (montar()) return;
    var n = 0, t = setInterval(function () { if (montar() || ++n > 120) clearInterval(t); }, 250);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
