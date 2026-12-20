(function () {
  'use strict';

  var overlay = null;
  var track = null;
  var thumb = null;
  var fill = null;
  var titleNode = null;
  var metaNode = null;
  var timeNode = null;
  var lockButton = null;
  var locked = false;
  var dragging = false;
  var pointerId = null;
  var dragStartX = 0;
  var dragStartOffset = 0;
  var currentOffset = 0;
  var statusTimer = 0;

  function injectStyles() {
    if (document.getElementById('personalMusicScreenLockStyles')) return;
    var style = document.createElement('style');
    style.id = 'personalMusicScreenLockStyles';
    style.textContent = [
      'html.app-screen-locked,html.app-screen-locked body{overflow:hidden!important;overscroll-behavior:none!important}',
      '.np-screen-lock-button{position:relative}',
      '.np-screen-lock-button .np-lock-icon{width:1.18em;height:1.18em;display:block;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}',
      '.np-screen-lock-button.is-locked{color:#79edf2!important;box-shadow:0 0 0 1px rgba(105,229,239,.5),0 0 14px rgba(54,207,220,.28)!important}',
      '.screen-lock-overlay[hidden]{display:none!important}',
      '.screen-lock-overlay{position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;padding:max(22px,env(safe-area-inset-top)) max(18px,env(safe-area-inset-right)) max(26px,env(safe-area-inset-bottom)) max(18px,env(safe-area-inset-left));box-sizing:border-box;background:radial-gradient(circle at 50% 20%,rgba(31,94,105,.24),transparent 42%),rgba(4,12,15,.94);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);color:#ecffff;touch-action:none;user-select:none;-webkit-user-select:none}',
      '.screen-lock-card{width:min(520px,100%);display:flex;flex-direction:column;align-items:center;gap:18px;text-align:center}',
      '.screen-lock-emblem{width:66px;height:66px;border:1px solid rgba(113,226,235,.55);border-radius:20px;display:grid;place-items:center;background:linear-gradient(145deg,rgba(32,93,104,.62),rgba(7,24,29,.92));box-shadow:0 0 28px rgba(74,215,226,.2)}',
      '.screen-lock-emblem svg{width:34px;height:34px;fill:none;stroke:#7debf0;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}',
      '.screen-lock-heading{margin:0;font-size:clamp(1.45rem,5vw,2rem);letter-spacing:.01em}',
      '.screen-lock-help{margin:-8px 0 4px;color:#a9c5ca;font-size:.92rem}',
      '.screen-lock-now{width:100%;box-sizing:border-box;padding:15px 16px;border:1px solid rgba(95,180,190,.28);border-radius:14px;background:rgba(8,22,26,.76);text-align:left}',
      '.screen-lock-title{font-size:1.08rem;font-weight:750;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.screen-lock-meta{margin-top:4px;color:#a7c4ca;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.screen-lock-time{margin-top:9px;color:#7debf0;font-variant-numeric:tabular-nums;letter-spacing:.08em}',
      '.screen-unlock-track{--unlock-pad:5px;position:relative;width:100%;height:64px;border:1px solid rgba(102,212,221,.42);border-radius:18px;overflow:hidden;background:rgba(9,27,31,.9);box-shadow:inset 0 0 18px rgba(0,0,0,.34);touch-action:none}',
      '.screen-unlock-fill{position:absolute;inset:0 auto 0 0;width:0;background:linear-gradient(90deg,rgba(49,193,205,.38),rgba(95,231,237,.14));pointer-events:none}',
      '.screen-unlock-label{position:absolute;inset:0;display:grid;place-items:center;padding-left:58px;color:#b9d2d6;font-size:.96rem;letter-spacing:.02em;pointer-events:none}',
      '.screen-unlock-thumb{position:absolute;left:var(--unlock-pad);top:var(--unlock-pad);width:54px;height:54px;border:0;border-radius:14px;display:grid;place-items:center;background:linear-gradient(145deg,#8cf5f5,#45cbd7);color:#062328;box-shadow:0 4px 15px rgba(0,0,0,.4),0 0 14px rgba(69,218,227,.32);cursor:grab;touch-action:none;transition:transform .22s ease}',
      '.screen-unlock-thumb.is-dragging{cursor:grabbing;transition:none}',
      '.screen-unlock-thumb:focus-visible{outline:3px solid #fff;outline-offset:-4px}',
      '.screen-unlock-thumb svg{width:27px;height:27px;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}',
      '@media(max-height:520px){.screen-lock-card{gap:11px}.screen-lock-emblem{width:48px;height:48px;border-radius:15px}.screen-lock-emblem svg{width:27px;height:27px}.screen-lock-help{display:none}.screen-lock-now{padding:10px 13px}.screen-unlock-track{height:58px}.screen-unlock-thumb{width:48px;height:48px}}',
      '@media(prefers-reduced-motion:reduce){.screen-unlock-thumb{transition:none}}',
    ].join('');
    document.head.appendChild(style);
  }

  function playerText(id, fallback) {
    var node = document.getElementById(id);
    var value = node && String(node.textContent || '').trim();
    return value || fallback;
  }

  function updateStatus() {
    if (!locked) return;
    titleNode.textContent = playerText('ndNowTitle', 'Nada reproduciéndose');
    var artist = playerText('ndNowArtist', '');
    var album = playerText('ndNowAlbum', '');
    metaNode.textContent =
      [artist, album].filter(Boolean).join(' · ') || 'Controles protegidos contra toques accidentales';
    var elapsed = playerText('npElapsed', '00:00');
    var duration = playerText('npDuration', '00:00');
    timeNode.textContent = elapsed + (duration && duration !== '00:00' ? '  /  ' + duration : '');
  }

  function maxOffset() {
    if (!track || !thumb) return 0;
    var pad = 5;
    return Math.max(0, track.clientWidth - thumb.offsetWidth - pad * 2);
  }

  function setOffset(value, animate) {
    currentOffset = Math.max(0, Math.min(maxOffset(), Number(value) || 0));
    thumb.classList.toggle('is-dragging', !animate);
    thumb.style.transform = 'translate3d(' + currentOffset + 'px,0,0)';
    var pct = maxOffset() ? Math.min(100, (currentOffset / maxOffset()) * 100) : 0;
    fill.style.width = 'calc(' + pct + '% + 30px)';
  }

  function resetSlider() {
    dragging = false;
    pointerId = null;
    setOffset(0, true);
    window.setTimeout(function () {
      if (thumb) thumb.classList.remove('is-dragging');
    }, 230);
  }

  function lock() {
    if (locked) return;
    locked = true;
    document.documentElement.classList.add('app-screen-locked');
    overlay.hidden = false;
    overlay.setAttribute('aria-hidden', 'false');
    if (lockButton) {
      lockButton.classList.add('is-locked');
      lockButton.setAttribute('aria-pressed', 'true');
    }
    resetSlider();
    updateStatus();
    statusTimer = window.setInterval(updateStatus, 500);
    window.setTimeout(function () {
      try {
        thumb.focus({ preventScroll: true });
      } catch (_) {
        thumb.focus();
      }
    }, 60);
    window.dispatchEvent(new CustomEvent('personal-music-screen-lock', { detail: { locked: true } }));
  }

  function unlock() {
    if (!locked) return;
    locked = false;
    window.clearInterval(statusTimer);
    statusTimer = 0;
    document.documentElement.classList.remove('app-screen-locked');
    overlay.hidden = true;
    overlay.setAttribute('aria-hidden', 'true');
    if (lockButton) {
      lockButton.classList.remove('is-locked');
      lockButton.setAttribute('aria-pressed', 'false');
      lockButton.focus();
    }
    resetSlider();
    window.dispatchEvent(new CustomEvent('personal-music-screen-lock', { detail: { locked: false } }));
  }

  function finishDrag(event) {
    if (!dragging) return;
    if (event && pointerId !== null && event.pointerId !== undefined && event.pointerId !== pointerId) return;
    dragging = false;
    try {
      if (pointerId !== null && thumb.hasPointerCapture(pointerId)) thumb.releasePointerCapture(pointerId);
    } catch (_) {}
    pointerId = null;
    if (currentOffset >= maxOffset() * 0.84) unlock();
    else resetSlider();
  }

  function bindSlider() {
    thumb.addEventListener('pointerdown', function (event) {
      if (event.button !== undefined && event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      dragging = true;
      pointerId = event.pointerId;
      dragStartX = event.clientX;
      dragStartOffset = currentOffset;
      thumb.classList.add('is-dragging');
      try {
        thumb.setPointerCapture(pointerId);
      } catch (_) {}
    });
    thumb.addEventListener('pointermove', function (event) {
      if (!dragging || event.pointerId !== pointerId) return;
      event.preventDefault();
      event.stopPropagation();
      setOffset(dragStartOffset + (event.clientX - dragStartX), false);
    });
    thumb.addEventListener('pointerup', finishDrag);
    thumb.addEventListener('pointercancel', finishDrag);
    thumb.addEventListener('keydown', function (event) {
      var step = Math.max(20, maxOffset() * 0.13);
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        setOffset(currentOffset + step, false);
        if (currentOffset >= maxOffset() * 0.84) unlock();
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        setOffset(currentOffset - step, false);
      } else if (event.key === 'Home') {
        event.preventDefault();
        resetSlider();
      } else if (event.key === 'End') {
        event.preventDefault();
        setOffset(maxOffset(), false);
        window.setTimeout(unlock, 100);
      }
    });
    window.addEventListener('resize', function () {
      if (locked) setOffset(Math.min(currentOffset, maxOffset()), true);
    });
  }

  function guardLockedInterface(event) {
    if (!locked || !overlay || overlay.contains(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  function installInteractionGuard() {
    [
      'click',
      'dblclick',
      'contextmenu',
      'pointerdown',
      'touchstart',
      'keydown',
      'input',
      'change',
      'submit',
    ].forEach(function (type) {
      document.addEventListener(type, guardLockedInterface, true);
    });
    document.addEventListener(
      'focusin',
      function (event) {
        if (!locked || !overlay || overlay.contains(event.target)) return;
        event.preventDefault();
        window.setTimeout(function () {
          if (locked && thumb) thumb.focus();
        }, 0);
      },
      true,
    );
  }

  function createOverlay() {
    overlay = document.createElement('div');
    overlay.id = 'personalMusicScreenLock';
    overlay.className = 'screen-lock-overlay';
    overlay.hidden = true;
    overlay.setAttribute('aria-hidden', 'true');
    overlay.innerHTML =
      '<div class="screen-lock-card" role="dialog" aria-modal="true" aria-labelledby="screenLockHeading"><div class="screen-lock-emblem" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg></div><h2 class="screen-lock-heading" id="screenLockHeading">Controles bloqueados</h2><p class="screen-lock-help">La reproducción continúa normalmente.</p><div class="screen-lock-now" aria-live="polite"><div class="screen-lock-title"></div><div class="screen-lock-meta"></div><div class="screen-lock-time"></div></div><div class="screen-unlock-track"><div class="screen-unlock-fill"></div><div class="screen-unlock-label">Desliza para desbloquear</div><button class="screen-unlock-thumb" type="button" aria-label="Desliza hacia la derecha para desbloquear"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 7 7-7 7"/><path d="m13 5 7 7-7 7"/></svg></button></div></div>';
    document.body.appendChild(overlay);
    track = overlay.querySelector('.screen-unlock-track');
    thumb = overlay.querySelector('.screen-unlock-thumb');
    fill = overlay.querySelector('.screen-unlock-fill');
    titleNode = overlay.querySelector('.screen-lock-title');
    metaNode = overlay.querySelector('.screen-lock-meta');
    timeNode = overlay.querySelector('.screen-lock-time');
    ['click', 'dblclick', 'contextmenu', 'touchstart', 'touchmove', 'touchend'].forEach(function (type) {
      overlay.addEventListener(
        type,
        function (event) {
          if (event.target !== thumb) event.preventDefault();
          event.stopPropagation();
        },
        { passive: false },
      );
    });
    bindSlider();
  }

  function installButton() {
    if (document.getElementById('npScreenLock')) return true;
    var controls = document.querySelector('#npPlayer .np-controls');
    if (!controls) return false;
    lockButton = document.createElement('button');
    lockButton.id = 'npScreenLock';
    lockButton.className = 'np-screen-lock-button';
    lockButton.type = 'button';
    lockButton.title = 'Bloquear controles para evitar toques accidentales';
    lockButton.setAttribute('aria-label', 'Bloquear pantalla del reproductor');
    lockButton.setAttribute('aria-pressed', 'false');
    lockButton.innerHTML =
      '<svg class="np-lock-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>';
    lockButton.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();
      lock();
    });
    controls.appendChild(lockButton);
    return true;
  }

  function init() {
    injectStyles();
    createOverlay();
    installInteractionGuard();
    if (!installButton()) {
      var observer = new MutationObserver(function () {
        if (installButton()) observer.disconnect();
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }
    window.personalMusicScreenLock = {
      lock: lock,
      unlock: unlock,
      isLocked: function () {
        return locked;
      },
    };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
