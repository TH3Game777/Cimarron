// Cimarrón · acabado "Cabina": columna fija con la cola de reproducción en pantallas anchas.
// Pieza aparte: no modifica el reproductor. Copia lo que ya muestra la ventana de la cola
// (#npQueueDialog, creada por navidrome-player.js) y sus botones "Reproducir ahora" / "Quitar"
// pulsan los botones originales, así la lógica sigue siendo la misma de siempre.
// En pantallas angostas (celular) no hace nada: la cola se abre con su botón, como antes.
(function () {
  'use strict';

  var ANCHO = window.matchMedia ? window.matchMedia('(min-width: 900px)') : null;
  // Televisores (Samsung Tizen, LG webOS, Fire TV…): modo liviano, sin la ventana espejo abierta.
  var TV = /Tizen|SMART-TV|SmartTV|Web0S|webOS|NetCast|HbbTV|BRAVIA|\bAFT[A-Z0-9]*\b|Fire TV|Android TV|GoogleTV|CrKey/i.test(
    navigator.userAgent || '',
  );
  if (TV) document.documentElement.classList.add('cabina-tv');
  var fila, cola, panel, cuenta, nota, lista, portada, portadaImg, portadaTexto, dialogo, firma = '', pendiente = 0;

  function crear(tag, clase, texto) {
    var e = document.createElement(tag);
    if (clase) e.className = clase;
    if (texto != null) e.textContent = texto;
    return e;
  }

  function montar() {
    var player = document.getElementById('npPlayer');
    dialogo = document.getElementById('npQueueDialog');
    if (!player || !dialogo || !player.parentNode) return false;
    if (document.querySelector('.cabina-fila')) return true;

    fila = crear('div', 'cabina-fila');
    player.parentNode.insertBefore(fila, player);
    fila.appendChild(player);

    cola = crear('aside', 'cabina-cola');
    cola.setAttribute('aria-label', 'Cola de reproducción');
    cola.tabIndex = -1;
    panel = crear('div', 'cabina-cola-panel');
    var cabeza = crear('div', 'cabina-cola-cabeza');
    cabeza.appendChild(crear('h2', '', 'Cola de reproducción'));
    cuenta = crear('span', '', '');
    cabeza.appendChild(cuenta);
    nota = crear('p', 'cabina-cola-nota', '');
    lista = crear('ol', 'cabina-cola-lista');
    portada = crear('div', 'cabina-cola-portada');
    portadaImg = crear('img', '');
    portadaImg.alt = '';
    portadaImg.hidden = true;
    portadaTexto = crear('p', '', '');
    portada.append(portadaImg, portadaTexto);
    portada.hidden = true;
    panel.append(cabeza, nota, lista, portada);
    cola.appendChild(panel);
    fila.appendChild(cola);

    lista.addEventListener('click', function (event) {
      var b = event.target.closest('button[data-cabina]');
      if (!b) return;
      var original = dialogo.querySelector(
        '[data-queue-' + b.dataset.cabina + '="' + b.dataset.indice + '"]',
      );
      if (original) original.click();
    });

    // En pantallas anchas el botón de la cola lleva a la columna en vez de abrir la ventana.
    document.addEventListener(
      'click',
      function (event) {
        if (!fila.classList.contains('con-cola') || TV) return;
        var boton = event.target.closest && event.target.closest('#npQueue');
        if (!boton) return;
        event.stopPropagation();
        event.preventDefault();
        var primero = lista.querySelector('button') || cola;
        cola.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        if (primero.focus) primero.focus({ preventScroll: true });
      },
      true,
    );

    var arte = document.getElementById('npArtwork');
    if (arte) new MutationObserver(programar).observe(arte, { attributes: true, attributeFilter: ['src', 'hidden'] });
    new MutationObserver(programar).observe(dialogo, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    dialogo.addEventListener('close', function () {
      // Si algo la cierra mientras la columna está activa, se vuelve a abrir (invisible).
      if (fila.classList.contains('con-cola') && !TV) setTimeout(aplicarModo, 0);
    });
    if (ANCHO) {
      if (ANCHO.addEventListener) ANCHO.addEventListener('change', aplicarModo);
      else if (ANCHO.addListener) ANCHO.addListener(aplicarModo);
    }
    aplicarModo();
    return true;
  }

  function aplicarModo() {
    var ancho = !ANCHO || ANCHO.matches;
    if (ancho) {
      fila.classList.add('con-cola');
      if (TV) {
        // En TV no se deja la ventana abierta (evita redibujar cada 1,2 s): la columna se
        // actualiza cuando cambia la canción o al usar sus botones.
        programar();
        return;
      }
      dialogo.classList.add('cabina-espejo');
      if (!dialogo.open) {
        try {
          dialogo.show(); // abierta sin bloquear: el reproductor la actualiza sola cada 1,2 s
        } catch (_) {}
      }
      programar();
    } else {
      fila.classList.remove('con-cola');
      if (dialogo.classList.contains('cabina-espejo')) {
        dialogo.classList.remove('cabina-espejo');
        if (dialogo.open) dialogo.close();
      }
    }
  }

  function programar() {
    if (pendiente) return;
    pendiente = requestAnimationFrame(function () {
      pendiente = 0;
      copiar();
    });
  }

  function copiar() {
    if (!fila.classList.contains('con-cola')) return;
    var origen = dialogo.querySelector('.np-queue-list');
    var textoNota = (dialogo.querySelector('.np-queue-note') || {}).textContent || '';
    var arte = document.getElementById('npArtwork');
    var arteSrc = arte && !arte.hidden && arte.getAttribute('src') ? arte.src : '';
    var nueva = textoNota + '|' + arteSrc + '|' + (origen ? origen.innerHTML : '');
    if (nueva === firma) return;
    firma = nueva;

    var enfocado = document.activeElement,
      recordar = enfocado && lista.contains(enfocado) ? enfocado.dataset.cabina + ':' + enfocado.dataset.indice : '';

    var filas = origen ? origen.querySelectorAll('.np-queue-row') : [];
    var siguientes = Math.max(0, filas.length - 1);
    cuenta.textContent = filas.length ? siguientes + (siguientes === 1 ? ' siguiente' : ' siguientes') : '';
    nota.textContent = textoNota;
    var corta = filas.length <= 1;
    nota.hidden = corta || !/DJ|otro equipo/i.test(textoNota);
    lista.classList.toggle('corta', corta);
    portada.hidden = !corta;
    portadaTexto.textContent =
      filas.length && !/DJ|otro equipo/i.test(textoNota)
        ? 'No hay más canciones en la cola. Las que añadas aparecerán aquí.'
        : textoNota;
    if (arteSrc) {
      if (portadaImg.src !== arteSrc) portadaImg.src = arteSrc;
      portadaImg.hidden = false;
    } else portadaImg.hidden = true;

    while (lista.firstChild) lista.removeChild(lista.firstChild);
    Array.prototype.forEach.call(filas, function (row, i) {
      var li = crear('li', 'cabina-cola-fila' + (row.classList.contains('is-current') ? ' actual' : ''));
      var pos = row.querySelector('.np-queue-position');
      li.appendChild(crear('span', 'cabina-cola-pos', pos ? pos.textContent : ''));
      var texto = crear('div', '');
      var t = row.querySelector('.np-queue-track strong'),
        m = row.querySelector('.np-queue-track small');
      texto.appendChild(crear('strong', '', t ? t.textContent : ''));
      texto.appendChild(crear('small', '', m ? m.textContent : ''));
      li.appendChild(texto);
      var play = row.querySelector('[data-queue-play]'),
        quitar = row.querySelector('[data-queue-remove]');
      if (play || quitar) {
        var acciones = crear('span', 'cabina-cola-acciones');
        [
          [play, 'play', '▶'],
          [quitar, 'remove', '×'],
        ].forEach(function (par) {
          if (!par[0]) return;
          var b = crear('button', '', par[2]);
          b.type = 'button';
          b.dataset.cabina = par[1];
          b.dataset.indice = par[1] === 'play' ? par[0].dataset.queuePlay : par[0].dataset.queueRemove;
          b.title = par[0].title;
          b.setAttribute('aria-label', par[0].getAttribute('aria-label') || par[0].title);
          acciones.appendChild(b);
        });
        li.appendChild(acciones);
      }
      lista.appendChild(li);
      if (i === 0 && filas.length > 1) lista.appendChild(crear('li', 'cabina-cola-sep', 'SIGUIENTES'));
    });

    if (recordar) {
      var partes = recordar.split(':');
      var volver =
        lista.querySelector('button[data-cabina="' + partes[0] + '"][data-indice="' + partes[1] + '"]') ||
        lista.querySelector('button[data-cabina="' + partes[0] + '"]');
      if (volver) volver.focus({ preventScroll: true });
    }
  }

  function iniciar() {
    if (montar()) return;
    var intentos = 0;
    var t = setInterval(function () {
      if (montar() || ++intentos > 100) clearInterval(t);
    }, 100);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
