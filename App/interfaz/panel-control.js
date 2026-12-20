// Pestaña «Control» (2026-12-11)
// Un solo lugar para ver cómo está la app y la casa: qué reproduce cada equipo, cómo va la multisala,
// los errores que reportan los equipos y un resumen de solo lectura de Alfred. Se carga como pestaña
// fija en todos los equipos (botón «Control» en la navegación de la biblioteca).
(function () {
  'use strict';
  var API = '/api/multiroom',
    ALFRED_CLAVE = 'cimarronAlfredUrlV2',
    ALFRED_POR_DEFECTO = '',
    MODO_CONTROL_CLAVE = 'cimarronModoControlV1',
    panel = null,
    boton = null,
    activo = false,
    cargando = false,
    timer = 0,
    estado = { devices: [], room: { active: false, participants: [], leaderId: '', offsets: {} }, error: '' },
    fallosFlac = null,
    alfred = { estado: 'sin-probar', texto: '', apps: [], parte: '' },
    dom = {};

  function el(tag, attrs, texto) {
    var nodo = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (clave) {
      if (clave === 'class') nodo.className = attrs[clave];
      else if (clave === 'text') nodo.textContent = attrs[clave];
      else nodo.setAttribute(clave, attrs[clave]);
    });
    if (texto) nodo.textContent = texto;
    return nodo;
  }
  function selfId() {
    var multiroom = window.personalMusicMultiroom;
    return String((multiroom && multiroom.deviceId) || '');
  }
  function nombre(d) {
    return String((d && (d.customName || d.name)) || 'Equipo').slice(0, 48);
  }
  function enLinea(d) {
    return !!d && d.online && Date.now() - Number(d.lastSeen || 0) < 45000;
  }
  function mmss(ms) {
    var total = Math.max(0, Math.round(Number(ms) / 1000));
    var minutos = Math.floor(total / 60),
      segundos = total % 60;
    return minutos + ':' + (segundos < 10 ? '0' : '') + segundos;
  }
  function leerJson(url, opciones) {
    return fetch(url, Object.assign({ cache: 'no-store' }, opciones || {})).then(function (r) {
      if (!r.ok) throw Error('HTTP ' + r.status);
      return r.json();
    });
  }

  // ---------- Estructura ----------
  function montar() {
    var nav = document.getElementById('browseNav');
    if (!nav || document.getElementById('controlNav')) return;
    boton = el('button', { type: 'button', class: 'browseNavItem', id: 'controlNav', 'data-browse-view': 'control' }, 'Control');
    nav.appendChild(boton);

    var referencia = document.getElementById('songsView');
    panel = el('section', { id: 'controlView', class: 'controlView', hidden: '' });
    if (referencia && referencia.parentElement) referencia.parentElement.insertBefore(panel, referencia);
    else document.body.appendChild(panel);

    panel.innerHTML =
      '<div class="cv-head"><div><div class="cv-kicker">CONTROL DE LA CASA</div>' +
      '<h2>Control</h2><p class="cv-sub" id="cvSub">Estado de las reproducciones, la multisala y Alfred.</p></div>' +
      '<div class="cv-acciones"><button type="button" id="cvRefrescar" class="cv-btn">Actualizar</button></div></div>' +
      '<div id="cvCuerpo" class="cv-cuerpo"></div>';
    dom.sub = panel.querySelector('#cvSub');
    dom.cuerpo = panel.querySelector('#cvCuerpo');
    panel.querySelector('#cvRefrescar').addEventListener('click', function () {
      cargar(true);
    });

    nav.addEventListener('click', function (evento) {
      var item = evento.target && evento.target.closest ? evento.target.closest('.browseNavItem') : null;
      if (!item) return;
      setTimeout(function () {
        cambiarVista(item.dataset.browseView);
      }, 0);
    });
  }

  function cambiarVista(vista) {
    var esControl = vista === 'control';
    activo = esControl;
    document.body.classList.toggle('control-abierto', esControl);
    if (!panel) return;
    document.querySelectorAll('[id$="View"]').forEach(function (seccion) {
      if (seccion.id === 'controlView') return;
      if (esControl) seccion.hidden = true;
    });
    panel.hidden = !esControl;
    clearInterval(timer);
    timer = 0;
    if (esControl) {
      cargar(true);
      timer = setInterval(function () {
        if (!document.hidden && activo) cargar(false);
      }, 6000);
    }
  }

  // ---------- Datos ----------
  function cargar(forzar) {
    if (cargando) return;
    cargando = true;
    if (forzar) {
      dom.sub.textContent = 'Consultando la casa…';
      dom.sub.classList.remove('error');
    }
    Promise.all([
      leerJson(API + '/state').catch(function (error) {
        estado.error = 'Sin respuesta del servidor de la casa: ' + String(error.message || error);
        return null;
      }),
      leerJson('/api/diagnostico/fallos-flac').catch(function () {
        return null;
      }),
      leerAlfred(),
    ])
      .then(function (resultados) {
        if (resultados[0]) {
          estado.devices = Array.isArray(resultados[0].devices) ? resultados[0].devices : [];
          estado.room = resultados[0].room || estado.room;
          estado.error = '';
        }
        fallosFlac = resultados[1];
        pintar();
      })
      .finally(function () {
        cargando = false;
      });
  }

  function urlAlfred() {
    try {
      return String(localStorage.getItem(ALFRED_CLAVE) || ALFRED_POR_DEFECTO).replace(/\/+$/, '');
    } catch (_) {
      return ALFRED_POR_DEFECTO;
    }
  }
  function leerAlfred() {
    if (!urlAlfred()) {
      alfred.estado = 'sin-configurar';
      alfred.datos = null;
      return Promise.resolve();
    }
    var url = urlAlfred(),
      control = typeof AbortController === 'function' ? new AbortController() : null,
      corte = control
        ? setTimeout(function () {
            control.abort();
          }, 2500)
        : 0;
    return fetch(url + '/api/status', {
      cache: 'no-store',
      signal: control ? control.signal : undefined,
    })
      .then(function (r) {
        if (!r.ok) throw Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (datos) {
        alfred.estado = 'ok';
        alfred.texto = '';
        alfred.datos = datos;
      })
      .catch(function (error) {
        alfred.estado = 'sin-acceso';
        alfred.datos = null;
        alfred.texto = String((error && error.message) || error);
      })
      .finally(function () {
        if (corte) clearTimeout(corte);
      });
  }

  // ---------- Pintura ----------
  function pintar() {
    if (!dom.cuerpo) return;
    var yo = selfId(),
      modoControl = window.personalMusicModoControl && window.personalMusicModoControl.activo,
      enLineaCount = estado.devices.filter(enLinea).length;
    dom.sub.classList.toggle('error', !!estado.error);
    dom.sub.textContent = estado.error
      ? estado.error
      : enLineaCount +
        (enLineaCount === 1 ? ' equipo en línea' : ' equipos en línea') +
        (modoControl ? ' · este equipo está en modo control (no suena)' : '');
    dom.cuerpo.innerHTML = '';
    dom.cuerpo.appendChild(seccionReproducciones(yo));
    dom.cuerpo.appendChild(seccionMultisala(yo));
    dom.cuerpo.appendChild(seccionErrores());
    dom.cuerpo.appendChild(seccionAlfred());
    dom.cuerpo.appendChild(seccionModoControl(modoControl));
  }

  function tarjeta(titulo, detalle) {
    var caja = el('section', { class: 'cv-tarjeta' });
    var cabecera = el('header', { class: 'cv-tarjeta-head' });
    cabecera.appendChild(el('h3', {}, titulo));
    if (detalle) cabecera.appendChild(el('span', { class: 'cv-chip' }, detalle));
    caja.appendChild(cabecera);
    return caja;
  }

  function filaEquipo(d, yo) {
    var fila = el('div', { class: 'cv-fila' + (enLinea(d) ? '' : ' fuera') });
    var datos = el('div', { class: 'cv-fila-datos' });
    var titulo = el('div', { class: 'cv-fila-nombre' });
    titulo.textContent = nombre(d) + (d.deviceId === yo ? ' · este equipo' : '');
    var info = d.trackInfo || {},
      suena = [info.title, info.artist].filter(Boolean).join(' — ') || String(d.track || '');
    var detalle = el('div', { class: 'cv-fila-detalle' });
    var partes = [String(d.status || (enLinea(d) ? 'Disponible' : 'Fuera de línea'))];
    if (suena) partes.push(suena);
    if (suena && Number(d.positionMs) > 0) partes.push(mmss(d.positionMs));
    detalle.textContent = partes.join(' · ');
    datos.appendChild(titulo);
    datos.appendChild(detalle);
    fila.appendChild(datos);
    if (d.error) {
      var error = el('div', { class: 'cv-fila-error' });
      error.textContent = String(d.error);
      fila.appendChild(error);
    }
    if (d.deviceId !== yo && enLinea(d)) {
      var botones = el('div', { class: 'cv-mini' });
      [
        ['resume', '▶', 'Reanudar'],
        ['pause', '⏸', 'Pausar'],
        ['next', '⏭', 'Siguiente'],
        ['stop', '⏹', 'Detener'],
      ].forEach(function (accion) {
        var b = el('button', { type: 'button', class: 'cv-mini-btn', title: accion[2], 'aria-label': accion[2] + ' en ' + nombre(d) }, accion[1]);
        b.addEventListener('click', function () {
          mandarControl(d.deviceId, accion[0], b);
        });
        botones.appendChild(b);
      });
      fila.appendChild(botones);
    }
    return fila;
  }

  function mandarControl(targetId, tipo, botonPulsado) {
    if (botonPulsado) botonPulsado.disabled = true;
    leerJson(API + '/remote-control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceId: selfId(), targetId: targetId, type: tipo, payload: {} }),
    })
      .then(function () {
        avisar('Orden enviada a ' + nombre(equipo(targetId)) + '.');
        setTimeout(function () {
          cargar(false);
        }, 700);
      })
      .catch(function (error) {
        avisar(String((error && error.message) || error), true);
      })
      .finally(function () {
        if (botonPulsado) botonPulsado.disabled = false;
      });
  }
  function equipo(id) {
    return (
      estado.devices.find(function (d) {
        return d.deviceId === id;
      }) || {}
    );
  }

  function seccionReproducciones(yo) {
    var caja = tarjeta('Estado de las reproducciones', estado.devices.filter(enLinea).length + ' en línea');
    if (!estado.devices.length)
      caja.appendChild(el('p', { class: 'cv-nota' }, 'Todavía no hay equipos conectados a la casa.'));
    estado.devices
      .slice()
      .sort(function (a, b) {
        if (a.deviceId === yo) return -1;
        if (b.deviceId === yo) return 1;
        return String(nombre(a)).localeCompare(String(nombre(b)), 'es', { sensitivity: 'base' });
      })
      .forEach(function (d) {
        caja.appendChild(filaEquipo(d, yo));
      });
    return caja;
  }

  function seccionMultisala(yo) {
    var sala = estado.room || {},
      activa = !!sala.active,
      caja = tarjeta('Multisala', activa ? 'activa' : 'inactiva');
    caja.appendChild(
      el(
        'p',
        { class: 'cv-nota' },
        'La multisala pone la misma canción al mismo tiempo en varios equipos. Uno coordina (marca el ' +
          'tiempo) y los demás lo siguen; el ajuste en milisegundos sirve para corregir un equipo que se ' +
          'adelanta o se atrasa. En esta casa lo normal es que el televisor o el PC coordine y el iPhone ' +
          'solo mande la música.',
      ),
    );
    if (!activa) {
      var accion = el('button', { type: 'button', class: 'cv-btn' }, 'Iniciar multisala…');
      accion.addEventListener('click', iniciarMultisala);
      caja.appendChild(accion);
      return caja;
    }
    var lider = equipo(sala.leaderId);
    caja.appendChild(
      el('p', { class: 'cv-nota' }, 'Coordina: ' + nombre(lider) + ' · ' + (sala.participants || []).length + ' equipos'),
    );
    (sala.participants || []).forEach(function (id) {
      var d = equipo(id),
        ajuste = Number((sala.offsets || {})[id] || 0);
      var fila = el('div', { class: 'cv-fila' });
      var datos = el('div', { class: 'cv-fila-datos' });
      datos.appendChild(el('div', { class: 'cv-fila-nombre' }, nombre(d) + (id === yo ? ' · este equipo' : '')));
      datos.appendChild(
        el(
          'div',
          { class: 'cv-fila-detalle' },
          (id === sala.leaderId ? 'Coordinador' : 'Sigue al coordinador') +
            (ajuste ? ' · ajuste ' + (ajuste > 0 ? '+' : '') + ajuste + ' ms' : ''),
        ),
      );
      fila.appendChild(datos);
      caja.appendChild(fila);
    });
    var cerrar = el('button', { type: 'button', class: 'cv-btn' }, 'Detener y cerrar la sala');
    cerrar.addEventListener('click', function () {
      mandarControl(sala.leaderId, 'stop', cerrar);
      avisar('Se pidió detener la sala al coordinador.');
    });
    caja.appendChild(cerrar);
    return caja;
  }

  function iniciarMultisala() {
    var seleccion = window.personalMusicSelector,
      player = window.personalMusicPlayer;
    var info = player && player.multiroomInfo ? player.multiroomInfo() : null;
    if (!seleccion) {
      avisar('El selector de equipos no está disponible.', true);
      return;
    }
    var ultima = typeof seleccion.ultima === 'function' ? seleccion.ultima() : null;
    if (ultima && ultima.tracks && ultima.tracks.length) {
      seleccion.abrir(ultima.tracks, ultima.index);
      return;
    }
    if (!info || !info.tracks || !info.tracks.length) {
      avisar('Elige una canción en la biblioteca: al pulsarla se abre la ventana y desde ahí armas la sala.', true);
      return;
    }
    seleccion.abrir(info.tracks, Math.max(0, Number(info.index) || 0));
  }

  function seccionErrores() {
    var caja = tarjeta('Errores e informes', 'solo lectura'),
      conError = estado.devices.filter(function (d) {
        return d.error;
      });
    if (!conError.length) caja.appendChild(el('p', { class: 'cv-nota' }, 'Ningún equipo reporta errores ahora mismo.'));
    conError.forEach(function (d) {
      var fila = el('div', { class: 'cv-fila' });
      var datos = el('div', { class: 'cv-fila-datos' });
      datos.appendChild(el('div', { class: 'cv-fila-nombre' }, nombre(d)));
      datos.appendChild(el('div', { class: 'cv-fila-error' }, String(d.error)));
      fila.appendChild(datos);
      caja.appendChild(fila);
    });
    var fallos = '';
    if (Array.isArray(fallosFlac)) fallos = fallosFlac.length + ' canciones con fallo de FLAC registradas.';
    else if (fallosFlac && typeof fallosFlac === 'object')
      fallos = String(fallosFlac.total || fallosFlac.count || Object.keys(fallosFlac).length) + ' reportes de FLAC.';
    if (fallos) caja.appendChild(el('p', { class: 'cv-nota' }, fallos));
    var enlace = el('a', { class: 'cv-btn', href: 'estadisticas.html', target: '_blank', rel: 'noopener' }, 'Estadísticas de escucha');
    caja.appendChild(enlace);
    return caja;
  }

  function seccionAlfred() {
    var caja = tarjeta('Alfred', alfred.estado === 'ok' ? 'en línea' : 'sin datos'),
      url = urlAlfred();
    if (!url) {
      caja.appendChild(el('p', { class: 'cv-nota' }, 'Configura la dirección de Alfred para consultar su estado.'));
    } else if (alfred.estado === 'ok' && alfred.datos) {
      var datos = alfred.datos,
        apps = Array.isArray(datos.apps) ? datos.apps : [];
      if (datos.parte && datos.parte.texto) {
        var parte = el('p', { class: 'cv-nota' });
        parte.textContent = String(datos.parte.texto).slice(0, 400);
        caja.appendChild(parte);
      }
      apps.slice(0, 12).forEach(function (app) {
        var fila = el('div', { class: 'cv-fila' });
        var datosApp = el('div', { class: 'cv-fila-datos' });
        datosApp.appendChild(el('div', { class: 'cv-fila-nombre' }, String(app.nombre || app.id || 'App')));
        datosApp.appendChild(
          el(
            'div',
            { class: 'cv-fila-detalle' },
            String(app.estado || (app.activa ? 'activa' : 'detenida')) + (app.puerto ? ' · puerto ' + app.puerto : ''),
          ),
        );
        fila.appendChild(datosApp);
        caja.appendChild(fila);
      });
      if (!apps.length) caja.appendChild(el('p', { class: 'cv-nota' }, 'Alfred respondió, pero no informó apps.'));
    } else {
      caja.appendChild(
        el(
          'p',
          { class: 'cv-nota' },
          'Este navegador no puede leer Alfred directamente: vive en otro puerto y no permite consultas ' +
            'desde Cimarrón. El panel de Alfred sí abre en otra pestaña. (Detalle: ' +
            (alfred.texto || 'sin respuesta') +
            ')',
        ),
      );
    }
    var pie = el('div', { class: 'cv-acciones' });
    var abrir = el('a', { class: 'cv-btn', href: url, target: '_blank', rel: 'noopener' }, 'Abrir panel de Alfred');
    if (url) pie.appendChild(abrir);
    var configurar = el('button', { type: 'button', class: 'cv-btn' }, 'Cambiar dirección');
    configurar.addEventListener('click', function () {
      var nueva = window.prompt('Dirección de Alfred (sin barra final):', url);
      if (nueva === null) return;
      if (nueva.trim() && !/^https?:\/\/[^\s]+$/i.test(nueva.trim())) return avisar('Usa una dirección HTTP o HTTPS.');
      try {
        localStorage.setItem(ALFRED_CLAVE, String(nueva).trim().replace(/\/+$/, ''));
      } catch (_) {}
      avisar('Dirección guardada. Se consulta al actualizar.');
      cargar(true);
    });
    pie.appendChild(configurar);
    caja.appendChild(pie);
    return caja;
  }

  function seccionModoControl(activoAhora) {
    var caja = tarjeta('Modo control de este equipo', activoAhora ? 'activo' : 'inactivo');
    caja.appendChild(
      el(
        'p',
        { class: 'cv-nota' },
        'Con el modo control activo este equipo nunca reproduce audio: al pulsar reproducir se abre la ' +
          'ventana de equipos y la música suena donde tú elijas. Se activa solo cuando el equipo se llama ' +
          '«alfred-iphone», o a mano con el interruptor de abajo.',
      ),
    );
    var etiqueta = el('label', { class: 'cv-switch' });
    var casilla = el('input', { type: 'checkbox' });
    casilla.checked = !!activoAhora;
    casilla.addEventListener('change', function () {
      try {
        localStorage.setItem(MODO_CONTROL_CLAVE, casilla.checked ? 'si' : 'no');
      } catch (_) {}
      avisar('Guardado. La página se recarga para aplicar el cambio.');
      setTimeout(function () {
        location.reload();
      }, 700);
    });
    etiqueta.appendChild(casilla);
    etiqueta.appendChild(el('span', {}, 'Este equipo no reproduce audio'));
    caja.appendChild(etiqueta);
    return caja;
  }

  var avisoTimer = 0,
    avisoNodo = null;
  function avisar(texto, error) {
    if (!texto) return;
    if (!avisoNodo) {
      avisoNodo = el('div', { class: 'sd-aviso', role: 'status' });
      document.body.appendChild(avisoNodo);
    }
    avisoNodo.textContent = texto;
    avisoNodo.classList.toggle('error', !!error);
    avisoNodo.classList.add('visible');
    clearTimeout(avisoTimer);
    avisoTimer = setTimeout(function () {
      avisoNodo.classList.remove('visible');
    }, error ? 6000 : 3500);
  }

  function arrancar() {
    montar();
    if (!panel) return;
    // Si se entra por enlace directo (#control) o el código cambia de vista, se respeta.
    if ((location.hash || '').toLowerCase() === '#control') cambiarVista('control');
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && activo) cargar(false);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arrancar);
  else arrancar();
})();
