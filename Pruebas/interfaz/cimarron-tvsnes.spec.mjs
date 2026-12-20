const BASE = 'http://127.0.0.1:' + (process.env.CIMARRON_TEST_UI || '18191');
// El servidor y la sesión son ficticios. Se verifica la solicitud que hace el reproductor real.
import { test, expect } from '@playwright/test';

const samsung = 'Mozilla/5.0 (SMART-TV; Linux; Tizen 6.5) AppleWebKit/537.36';
const lg = 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36';

// Tramas silenciosas MPEG-1 Layer III, 320 kb/s, 48 kHz. No se usa audio de la biblioteca.
const silencio = Buffer.alloc(960 * 100);
for (let i = 0; i < silencio.length; i += 960) silencio.set([0xff, 0xfb, 0xe4, 0x00], i);

// probeSongExists lee 16 bytes para detectar pistas ausentes. Nunca se entregan al elemento de audio.
function esSondeo(request) {
  return request.resourceType() === 'fetch' && request.headers().range === 'bytes=0-15';
}

async function abrir(browser, nombre, pantalla, userAgent = samsung) {
  const context = await browser.newContext({ userAgent, serviceWorkers: 'block' });
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== BASE) return route.abort();
    if (pantalla && url.pathname === '/' + pantalla) {
      return route.fulfill({ contentType: 'text/html', body: '<iframe src="/app/"></iframe>' });
    }
    if (url.pathname === '/rest/stream.view') {
      if (esSondeo(route.request())) {
        return route.fulfill({ status: 206, contentType: 'audio/flac',
          headers: { 'Content-Range': 'bytes 0-15/1024' }, body: Buffer.alloc(16) });
      }
      if (url.searchParams.get('format') !== 'mp3') return route.abort();
      return route.fulfill({ contentType: 'audio/mpeg', body: silencio });
    }
    if (url.pathname.startsWith('/rest/')) {
      return route.fulfill({ json: { 'subsonic-response': { status: 'ok', albumList2: { album: [] } } } });
    }
    return route.continue();
  });
  await context.addInitScript((nombre) => {
    if (!location.pathname.startsWith('/app/')) return;
    localStorage.setItem('navidromePlayerDeviceNameV1', nombre);
    sessionStorage.setItem('navidromePlayerSessionV1', JSON.stringify({
      username: 'prueba', serverOrigin: location.origin, auth: { salt: 'ensayo', token: 'ficticio' },
    }));
    const anterior = HTMLMediaElement.prototype.canPlayType;
    HTMLMediaElement.prototype.canPlayType = function (tipo) {
      return /flac/i.test(tipo) ? 'probably' : anterior.call(this, tipo);
    };
  }, nombre);
  const page = await context.newPage();
  await page.goto(pantalla ? '/' + pantalla : '/app/');
  const frame = pantalla ? page.frames().find((f) => f.url().includes('/app/')) : page.mainFrame();
  await frame.waitForFunction(() => window.personalMusicPlayer?.isConnected());
  return { frame, context };
}

async function solicitud(frame, enSala, id = 'ejemplo') {
  return frame.evaluate(({ enSala, id }) => {
    const p = window.personalMusicPlayer;
    const lista = [{ id, title: 'Muestra', artist: 'Ensayo', duration: 32, suffix: 'flac' }];
    document.querySelector('#ndAudio').muted = true;
    if (enSala) p.prepareMultiroomTrack(lista, 0, false);
    else p.playTracks(lista, 0);
    const url = new URL(document.querySelector('#ndAudio').src);
    return [url.pathname, url.searchParams.get('format'), url.searchParams.get('maxBitRate')];
  }, { enSala, id });
}
const mp3 = ['/rest/stream.view', 'mp3', '320'];
const original = ['/rest/stream.view', null, null];

for (const [caso, nombre, marco, agente, esperado] of [
  ['TVSnes en Tezcatl sin nombre', 'Mi equipo', 'tvsnes', samsung, mp3],
  ['TVSnes directa', 'TVSnes', '', samsung, mp3],
  ['TVSnes con nombre alternativo', 'TVSnes (Tezcatl)', '', samsung, mp3],
  ['TVSala con nombre anterior de otra pantalla', 'TVSnes', 'sala', lg, original],
  ['TVSala directa', 'TVSala', '', lg, original],
  ['otro Samsung', 'Invitado', '', samsung, original],
]) {
  test(caso + ' · selección desde la primera canción', async ({ browser }) => {
    const { frame, context } = await abrir(browser, nombre, marco, agente);
    try {
      expect(await solicitud(frame, false)).toEqual(esperado);
      expect(await solicitud(frame, true, 'sala')).toEqual(mp3);
      if (esperado === mp3) {
        await expect(frame.locator('#originalFormatSetting span')).toContainText('MP3 por defecto');
        await expect(frame.locator('#originalFormatSetting button')).toBeHidden();
      }
      const formatoCopia = await frame.evaluate(() =>
        new URL(window.personalMusicPlayer.offlineStreamUrl('ensayo')).searchParams.get('format'));
      expect(formatoCopia).toBeNull();
    } finally {
      await context.close();
    }
  });
}

test('la identidad de TVSnes puede llegar después del arranque', async ({ browser }) => {
  const { frame, context } = await abrir(browser, 'Mi equipo', '');
  try {
    await frame.evaluate(() => window.personalMusicPlayer.setDeviceName('TV Snes'));
    await expect(frame.locator('#originalFormatSetting span')).toContainText('MP3 por defecto');
    expect(await solicitud(frame, false)).toEqual(mp3);
    await frame.evaluate(() => window.personalMusicPlayer.setDeviceName('Invitado'));
    await expect(frame.locator('#originalFormatSetting span')).toContainText('original (FLAC)');
    expect(await solicitud(frame, false, 'otra')).toEqual(original);
  } finally {
    await context.close();
  }
});

test('TVSnes · carga y avance con la primera respuesta MP3', async ({ browser }) => {
  const { frame, context } = await abrir(browser, 'Mi equipo', 'tvsnes');
  try {
    const solicitudes = [];
    context.on('request', (request) => {
      const url = new URL(request.url());
      if (url.pathname === '/rest/stream.view' && !esSondeo(request)) {
        solicitudes.push({ tipo: request.resourceType(), formato: url.searchParams.get('format') });
      }
    });
    expect(await solicitud(frame, false)).toEqual(mp3);
    await frame.waitForFunction(() => document.querySelector('#ndAudio').currentTime > 0.35,
      null, { timeout: 8000 });
    expect(solicitudes[0]).toEqual({ tipo: 'media', formato: 'mp3' });
    expect(solicitudes.every((s) => s.formato === 'mp3')).toBe(true);
  } finally {
    await context.close();
  }
});
