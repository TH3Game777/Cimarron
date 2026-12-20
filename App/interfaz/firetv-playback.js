(function () {
  'use strict';

  if (!/\bAFT[A-Z0-9]*\b|Fire TV/i.test(navigator.userAgent || '')) return;

  function installDjGuard() {
    var button = document.getElementById('brandRandomPlay');
    if (!button || button.dataset.fireTvDjGuard) return false;
    button.dataset.fireTvDjGuard = 'true';
    button.addEventListener(
      'click',
      function (event) {
        var playerAudio = document.getElementById('ndAudio');
        var note = document.getElementById('ndPlaybackNote');
        var djActive = !!(note && /^DJ activo/i.test(String(note.textContent || '').trim()));
        if (!djActive || !playerAudio || !playerAudio.src || playerAudio.ended) return;
        event.preventDefault();
        event.stopImmediatePropagation();
      },
      true,
    );
    return true;
  }

  if (!installDjGuard()) {
    var observer = new MutationObserver(function () {
      if (installDjGuard()) observer.disconnect();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }
})();
