// Selector de destino (2026-12-11)
// El equipo en «modo control» (el iPhone de control, «alfred-iphone») nunca reproduce audio: al pulsar
// reproducir se abre esta ventana con los equipos de Cimarrón que están en línea para mandarles la
// reproducción, solos o en multisala. No pide autorización: el equipo destino arranca solo y, si su
// navegador bloquea el audio, muestra allí un único botón para habilitarlo (lo maneja multiroom).
(function () {
  'use strict';
  var API = '/api/multiroom',
    tracks = [],
    indice = 0,
    dialog = null,
    dom = null,
    devices = [],
    room = { active: false, leaderId: '', participants: [] },
    paso = 'destino',
    principal = '',
    marcados = new Set(),
    ultimaSeleccion = null,
    enviando = false;

  function selfId() {
    var multiroom = window.personalMusicMultiroom;
    return String((multiroom && multiroom.deviceId) || 'selector-' + Math.random().toString(36).slice(2));
  }
  function nombreDe(d) {
    return String((d && (d.customName || d.name)) || 'Equipo').slice(0, 48);
  }
  function enLinea(d) {
    return !!d && d.online && Date.now() - Number(d.lastSeen || 0) < 45000;
  }
  function esLider(d) {
    return !!(room.active && room.leaderId === d.deviceId);
  }
  function esDeLaSala(d) {
    return !!(room.active && (room.participants || []).indexOf(d.deviceId) >= 0);
  }
  function escucha(d) {
    var info = d.trackInfo || {},
      titulo = [info.title, info.artist].filter(Boolean).join(' — ');
    if (!titulo) return String(d.track || '');
    return titulo;
  }

  function crearDialogo() {
    if (dialog) return;
    dialog = document.createElement('dialog');
    dialog.className = 'sd-dialog';
    dialog.innerHTML =
      '<div class="sd-shell"><header class="sd-head"><div><div class="sd-kicker">MODO CONTROL · ESTE EQUIPO NO SUENA</div>' +
      '<h2 id="sdTitulo">¿Dónde lo reproduzco?</h2><div id="sdResumen" class="sd-sub">Buscando equipos…</div></div>' +
      '<button id="sdX" class="sd-close" type="button" aria-label="Cerrar">×</button></header>' +
      '<div id="sdMensaje" class="sd-mensaje" role="status"></div><div id="sdLista" class="sd-lista"></div>' +
      '<footer id="sdPie" class="sd-pie"><button id="sdVolver" class="sd-sec" type="button" hidden>Volver</button>' +
      '<button id="sdSala" class="sd-sec" type="button" disabled>Multisala…</button>' +
      '<button id="sdAccion" class="sd-primario" type="button" disabled>Reproducir</button>' +
      '<button id="sdCerrar" class="sd-sec" type="button">Cancelar</button></footer></div>';
    document.body.appendChild(dialog);
    dom = {
      titulo: dialog.querySelector('#sdTitulo'),
      resumen: dialog.querySelector('#sdResumen'),
      mensaje: dialog.querySelector('#sdMensaje'),
      lista: dialog.querySelector('#sdLista'),
      volver: dialog.querySelector('#sdVolver'),
      sala: dialog.querySelector('#sdSala'),
      accion: dialog.querySelector('#sdAccion'),
      cerrar: dialog.querySelector('#sdCerrar'),
      x: dialog.querySelector('#sdX'),
    };
    dom.x.addEventListener('click', cerrar);
    dom.cerrar.addEventListener('click', cerrar);
    dom.volver.addEventListener('click', function () {
      paso = 'destino';
      render();
    });
    dom.accion.addEventListener('click', confirmar);
    dom.sala.addEventListener('click', function () {
      abrirMultisala();
    });
    dialog.addEventListener('cancel', function (event) {
      event.preventDefault();
      cerrar();
    });
  }
  function cerrar() {
    if (dialog && dialog.open) dialog.close();
    enviando = false;
  }
  function decir(texto, error) {
    if (!dom) return;
    dom.mensaje.textContent = texto || '';
    dom.mensaje.classList.toggle('error', !!error);
  }

  function abrir(lista, index) {
    var canciones = (Array.isArray(lista) ? lista : []).filter(function (t) {
      return t && t.id;
    });
    if (!canciones.length) {
      avisar('Elige una canción con audio para mandarla a otro equipo.', true);
      return false;
    }
    indice = Math.max(0, Math.min(Number(index) || 0, canciones.length - 1));
    // Se manda la canción elegida y lo que sigue: suficiente para saltar y para la cola del equipo.
    ultimaSeleccion = { tracks: canciones, index: indice };
    tracks = canciones.slice(indice, indice + 300);
    paso = 'destino';
    principal = '';
    marcados = new Set();
    crearDialogo();
    dom.titulo.textContent = '¿Dónde lo reproduzco?';
    decir('');
    if (!dialog.open) dialog.showModal();
    render();
    cargarEquipos();
    return true;
  }

  function cargarEquipos() {
    dom.resumen.textContent = 'Buscando equipos…';
    fetch(API + '/state', { cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (state) {
        devices = Array.isArray(state.devices) ? state.devices : [];
        room = state.room || room;
        render();
      })
      .catch(function (error) {
        dom.resumen.textContent = 'No pude consultar los equipos.';
        decir('Sin respuesta de la casa: ' + String(error.message || error), true);
      });
  }

  function disponibles() {
    var yo = selfId();
    return devices.filter(function (d) {
      return d && d.deviceId !== yo && enLinea(d);
    });
  }

  function render() {
    if (!dom) return;
    var lista = disponibles(),
      yo = selfId();
    dom.lista.innerHTML = '';
    dom.volver.hidden = paso !== 'sala';
    dom.sala.hidden = paso !== 'destino';
    dom.sala.disabled = !principal || enviando;
    if (paso === 'destino') {
      dom.titulo.textContent = '¿Dónde lo reproduzco?';
      dom.resumen.textContent = lista.length
        ? lista.length + (lista.length === 1 ? ' equipo disponible' : ' equipos disponibles')
        : 'No hay otros equipos en línea.';
      dom.accion.textContent = principal ? 'Reproducir en ' + nombreDe(equipo(principal)) : 'Reproducir';
      dom.accion.disabled = !principal || enviando;
      if (!lista.length) {
        var vacio = document.createElement('p');
        vacio.className = 'sd-vacio';
        vacio.textContent =
          'Enciende el televisor o el navegador donde quieres que suene (Multiroom los ve en unos segundos).';
        dom.lista.appendChild(vacio);
      }
    } else {
      dom.titulo.textContent = 'Multisala desde ' + nombreDe(equipo(principal));
      dom.resumen.textContent = 'Marca los equipos que entran a la sala.';
      dom.accion.textContent = 'Iniciar multisala';
      dom.accion.disabled = enviando;
    }
    lista.forEach(function (d) {
      dom.lista.appendChild(fila(d));
    });
  }

  function equipo(id) {
    return (
      devices.find(function (d) {
        return d.deviceId === id;
      }) || {}
    );
  }

  function fila(d) {
    var row = document.createElement('div');
    row.className = 'sd-fila' + (principal === d.deviceId ? ' elegido' : '');
    if (paso === 'sala') {
      var check = document.createElement('input');
      check.type = 'checkbox';
      check.checked = d.deviceId === principal || marcados.has(d.deviceId);
      check.disabled = d.deviceId === principal;
      check.setAttribute('aria-label', 'Incluir ' + nombreDe(d) + ' en la multisala');
      check.addEventListener('click', function (event) {
        event.stopPropagation();
        if (check.checked) marcados.add(d.deviceId);
        else marcados.delete(d.deviceId);
      });
      row.appendChild(check);
    }
    var cuerpo = document.createElement('div');
    cuerpo.className = 'sd-cuerpo';
    var nombre = document.createElement('div');
    nombre.className = 'sd-nombre';
    nombre.textContent = nombreDe(d);
    var detalle = document.createElement('div');
    detalle.className = 'sd-detalle';
    var estado = String(d.status || (enLinea(d) ? 'Disponible' : 'Fuera de línea'));
    var suena = escucha(d);
    detalle.textContent = suena ? estado + ' · ' + suena : estado;
    cuerpo.appendChild(nombre);
    cuerpo.appendChild(detalle);
    row.appendChild(cuerpo);
    if (esLider(d) || esDeLaSala(d)) {
      var marca = document.createElement('span');
      marca.className = 'sd-marca';
      marca.textContent = esLider(d) ? 'Coordina la sala' : 'En la sala';
      row.appendChild(marca);
    }
    row.addEventListener('click', function () {
      principal = d.deviceId;
      if (paso === 'destino') render();
    });
    return row;
  }

  function confirmar() {
    if (enviando || !principal) return;
    var participantes = [principal].concat(
      Array.from(marcados).filter(function (id) {
        return id !== principal;
      }),
    );
    var esSala = paso === 'sala' && participantes.length > 1;
    enviando = true;
    dom.accion.disabled = true;
    dom.accion.textContent = esSala ? 'Iniciando multisala…' : 'Mandando…';
    decir('Enviando a ' + nombreDe(equipo(principal)) + '…');
    mandar(principal, esSala ? participantes : null)
      .then(function () {
        decir(
          esSala
            ? 'Multisala iniciada en ' + nombreDe(equipo(principal)) + ' con ' + participantes.length + ' equipos.'
            : 'Reproduciendo en ' + nombreDe(equipo(principal)) + '.',
        );
        avisar(
          esSala
            ? 'Multisala iniciada en ' + nombreDe(equipo(principal)) + '.'
            : 'Reproduciendo en ' + nombreDe(equipo(principal)) + '.',
        );
        setTimeout(cerrar, 900);
      })
      .catch(function (error) {
        enviando = false;
        dom.accion.disabled = false;
        decir(String((error && error.message) || error), true);
      });
  }

  function mandar(targetId, participantes) {
    var payload = {
      tracks: tracks,
      index: 0,
      shuffleEnabled: false,
      source: 'selector',
    };
    if (participantes) payload.startRoom = { participants: participantes };
    return fetch(API + '/remote-control', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      body: JSON.stringify({ deviceId: selfId(), targetId: targetId, type: 'select', payload: payload }),
    }).then(function (r) {
      return r.json().then(function (data) {
        if (!r.ok) throw Error(data.error || 'HTTP ' + r.status);
        return data;
      });
    });
  }

  // Abre el paso de multisala: se elige quién más entra.
  function abrirMultisala() {
    if (!principal) return;
    paso = 'sala';
    marcados = new Set();
    render();
  }

  var aviso = null,
    avisoTimer = 0;
  function avisar(texto, error) {
    if (!texto) return;
    if (!aviso) {
      aviso = document.createElement('div');
      aviso.className = 'sd-aviso';
      aviso.setAttribute('role', 'status');
      document.body.appendChild(aviso);
    }
    aviso.textContent = texto;
    aviso.classList.toggle('error', !!error);
    aviso.classList.add('visible');
    clearTimeout(avisoTimer);
    avisoTimer = setTimeout(function () {
      aviso.classList.remove('visible');
    }, error ? 6000 : 3500);
  }

    function ultima() {
    return ultimaSeleccion;
  }

  window.personalMusicSelector = { abrir: abrir, avisar: avisar, multisala: abrirMultisala, ultima: ultima };
})();
