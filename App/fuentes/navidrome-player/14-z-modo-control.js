  // ---- Modo control ---------------------------------------------------------
  // Añadido 2026-12-11 (pedido del usuario): el iPhone de control («alfred-iphone») nunca reproduce
  // audio; solo manda la reproducción a otros equipos de Cimarrón. La detección mira el nombre
  // guardado del equipo o el interruptor de Configuración (cimarronModoControlV1 = 'si' | 'no').
  var MODO_CONTROL_CLAVE = 'cimarronModoControlV1';
  function modoControlActivo() {
    try {
      var forzado = localStorage.getItem(MODO_CONTROL_CLAVE);
      if (forzado === 'si') return true;
      if (forzado === 'no') return false;
    } catch (_) {}
    var nombre = '';
    try {
      nombre = String(localStorage.getItem('navidromePlayerDeviceNameV1') || '');
    } catch (_) {}
    return nombre.trim().toLowerCase().replace(/[\s_]+/g, '-') === 'alfred-iphone';
  }
  function selectorDeDestino() {
    var selector = window.personalMusicSelector;
    return selector && typeof selector.abrir === 'function' ? selector : null;
  }
  function abrirSelectorDeDestino(list, index) {
    var selector = selectorDeDestino();
    if (!selector) return false;
    selector.abrir(list, index);
    return true;
  }
  function avisarModoControl(texto) {
    var selector = window.personalMusicSelector;
    if (selector && typeof selector.avisar === 'function') selector.avisar(texto);
  }
  // Garantía final: aunque alguna función se salte el desvío al selector, este equipo no suena.
  function bloquearAudioDelEquipo() {
    try {
      var reproducirOriginal = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        if (this && (String(this.tagName) === 'AUDIO' || String(this.tagName) === 'VIDEO')) {
          var error = Error('Este equipo no reproduce audio: manda la reproducción a otro equipo.');
          error.name = 'ModoControlApagado';
          return Promise.reject(error);
        }
        return reproducirOriginal.apply(this, arguments);
      };
    } catch (_) {}
  }
  function aplicarModoControl() {
    if (!modoControlActivo()) return;
    document.documentElement.setAttribute('data-modo-control', 'si');
    window.personalMusicModoControl = { activo: true, clave: MODO_CONTROL_CLAVE };
    bloquearAudioDelEquipo();
  }
