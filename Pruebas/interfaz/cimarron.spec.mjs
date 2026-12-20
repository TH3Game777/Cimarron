const BASE = 'http://127.0.0.1:' + (process.env.CIMARRON_TEST_UI || '18191');
// Pruebas de la interfaz de Cimarrón. Fijan el comportamiento ya establecido: si una mejora cambia
// algo de esto (incluida la apariencia, píxel a píxel), la prueba falla.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const interfaz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'App', 'interfaz');

// Solo se permite la red local: portadas y metadatos externos se bloquean para que todo sea repetible.
async function nuevaPagina(browser, opciones = {}) {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, ...opciones });
  await context.route('**/*', (route) => {
    const host = new URL(route.request().url()).hostname;
    return new URL(route.request().url()).origin === BASE ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  const errores = [];
  page.on('pageerror', (e) => errores.push(e.message));
  return { context, page, errores };
}
const cancion = (page, key) => page.evaluate((k) => {
  const s = window.__musicCatalogBridge.getSongs().find((x) => x.key === k); return s && { ...s };
}, key);
const editar = (page, key, campos) => page.evaluate(([k, c]) => {
  Object.assign(window.__musicCatalogBridge.getSongs().find((x) => x.key === k), c); window.persist();
}, [key, campos]);
const api = (ruta, init) => fetch((BASE + '/api') + ruta, init).then((r) => r.json());

test('la app carga sin errores y muestra el catálogo', async ({ browser }) => {
  const { page, errores, context } = await nuevaPagina(browser);
  await page.goto('/app/index.html');
  await expect.poll(() => page.evaluate(() => window.__musicCatalogBridge.getSongs().length)).toBe(40);
  for (const global of ['render', 'persist', '__musicCatalogBridge', 'personalMusicPlayer', 'personalMusicMultiroom',
    'personalMusicLibrary', '__catalogSync', 'personalMusicOffline', 'personalMusicScreenLock', 'personalMusicWakeLock']) {
    expect(await page.evaluate((g) => typeof window[g], global), global).not.toBe('undefined');
  }
  expect(await page.locator('[data-song-key]').count()).toBeGreaterThan(0);
  expect(errores).toEqual([]);
  await context.close();
});

for (const [nombre, viewport] of [['escritorio', { width: 1400, height: 900 }], ['celular', { width: 390, height: 844 }]]) {
  test(`apariencia sin cambios (${nombre})`, async ({ browser }) => {
    const { page, context } = await nuevaPagina(browser, { viewport });
    await page.clock.setFixedTime(new Date('2026-11-22T20:00:00-05:00'));
    await page.goto('/app/index.html');
    await expect.poll(() => page.evaluate(() => window.__musicCatalogBridge.getSongs().length)).toBe(40);
    await page.click('[data-browse-view="songs"]');
    await page.waitForTimeout(1500);
    await page.addStyleTag({ content: '*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}' });
    await expect(page).toHaveScreenshot(`app-${nombre}.png`);
    await context.close();
  });
}

test('sincronización por cambios entre dos equipos', async ({ browser }) => {
  const a = await nuevaPagina(browser), b = await nuevaPagina(browser);
  await a.page.goto('/app/index.html'); await b.page.goto('/app/index.html');
  await a.page.waitForTimeout(2500);
  const envios = [];
  a.page.on('request', (r) => { if (r.url().includes('/api/catalog') && r.method() !== 'GET') envios.push((r.postData() || '').length); });
  await editar(a.page, 'artista0 cancion 0', { genre: 'GéneroA' });
  await expect.poll(() => cancion(b.page, 'artista0 cancion 0').then((s) => s.genre), { timeout: 5000 }).toBe('GéneroA');
  expect(Math.max(...envios)).toBeLessThan(2000); // solo el cambio, no el catálogo entero
  await Promise.all([editar(a.page, 'artista1 cancion 1', { genre: 'G2' }), editar(b.page, 'artista1 cancion 1', { year: '1999' })]);
  await expect.poll(async () => { const s = await cancion(a.page, 'artista1 cancion 1'); return s.genre + '/' + s.year; }, { timeout: 6000 }).toBe('G2/1999');
  await expect.poll(async () => { const s = await cancion(b.page, 'artista1 cancion 1'); return s.genre + '/' + s.year; }, { timeout: 6000 }).toBe('G2/1999');
  // Un equipo con copia vieja que recarga no revierte lo hecho por otro.
  await b.context.setOffline(true);
  await editar(a.page, 'artista0 cancion 0', { genre: 'Después' });
  await a.page.waitForTimeout(1500);
  await b.context.setOffline(false); await b.page.reload(); await b.page.waitForTimeout(2500);
  expect((await cancion(b.page, 'artista0 cancion 0')).genre).toBe('Después');
  const servidor = await api('/catalog');
  expect(servidor.songs.find((s) => s.key === 'artista0 cancion 0').genre).toBe('Después');
  expect(a.errores.concat(b.errores)).toEqual([]);
  await a.context.close(); await b.context.close();
});

test('orden remota llega al instante por el canal en vivo', async ({ browser }) => {
  const { page, context } = await nuevaPagina(browser);
  const vistos = [];
  page.on('request', (r) => { if (r.url().includes('/remote-command?')) vistos.push(Date.now()); });
  await page.goto('/app/index.html'); await page.waitForTimeout(2500);
  const id = await page.evaluate(() => window.personalMusicMultiroom.deviceId);
  const t0 = Date.now();
  await api('/multiroom/remote-control', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceId: 'otro', targetId: id, type: 'pause' }) });
  await expect.poll(() => vistos.some((t) => t >= t0 && t - t0 < 400), { timeout: 2000 }).toBe(true);
  await context.close();
});

test('pestaña visible: pocas consultas gracias al canal en vivo', async ({ browser }) => {
  const { page, context } = await nuevaPagina(browser);
  let n = 0;
  await page.goto('/app/index.html'); await page.waitForTimeout(3000);
  page.on('request', (r) => { if (/multiroom\/(state|remote-command\?)/.test(r.url())) n++; });
  await page.waitForTimeout(6000);
  expect(n).toBeLessThanOrEqual(8); // antes eran ~24 en 6 s
  await context.close();
});

test('estadísticas: se abren desde Configuración y funcionan en celular', async ({ browser }) => {
  const { page, errores, context } = await nuevaPagina(browser, { viewport: { width: 390, height: 844 } });
  await page.goto('/app/index.html');
  await page.evaluate(() => { document.getElementById('settingsMenu').open = true; });
  await page.click('#statsBtn');
  await expect(page).toHaveURL(/estadisticas\.html/);
  await page.click('[data-days="0"]');
  await expect(page.locator('#tiles .tile')).toHaveCount(6);
  await expect(page.locator('#byDevice')).toContainText('PC');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  expect(errores).toEqual([]);
  await context.close();
});

test('service worker: versiones iguales a las de index.html', async () => {
  const index = fs.readFileSync(path.join(interfaz, 'index.html'), 'utf8');
  const sw = fs.readFileSync(path.join(interfaz, 'offline-sw.js'), 'utf8');
  const recursos = [...index.matchAll(/\.\/([\w.%-]+\.(?:js|css))\?v=([^"'&]+)/g)];
  expect(recursos.length).toBeGreaterThan(10);
  for (const [, archivo, version] of recursos) expect(sw, archivo).toContain(`./${archivo}?v=${version}`);
  for (const [, archivo] of recursos) expect(fs.existsSync(path.join(interfaz, archivo)), archivo).toBe(true);
});

test('navidrome-player.js coincide byte a byte con sus partes de fuentes/', async () => {
  const carpeta = path.join(interfaz, '..', 'fuentes', 'navidrome-player');
  const partes = fs.readdirSync(carpeta).filter((f) => /^\d\d-.*\.js$/.test(f)).sort();
  expect(partes.length).toBeGreaterThan(5);
  const unido = Buffer.concat(partes.map((f) => fs.readFileSync(path.join(carpeta, f))));
  expect(unido.equals(fs.readFileSync(path.join(interfaz, 'navidrome-player.js')))).toBe(true);
});

test('cola fija (Cabina): en pantalla ancha se ve al lado; en celular solo se abre con su botón', async ({ browser }) => {
  const { page, errores, context } = await nuevaPagina(browser);
  await page.goto('/app/index.html');
  await expect(page.locator('.cabina-fila.con-cola .cabina-cola')).toBeVisible();
  await expect(page.locator('.cabina-cola-nota')).toHaveText('No hay una cola activa.');
  await page.click('#npQueue'); // en pantalla ancha no abre la ventana modal
  expect(await page.evaluate(() => document.getElementById('npQueueDialog').matches(':modal'))).toBe(false);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.cabina-cola')).toBeHidden();
  await page.click('#npQueue'); // en celular abre la ventana de siempre
  expect(await page.evaluate(() => document.getElementById('npQueueDialog').matches(':modal'))).toBe(true);
  await page.click('.np-queue-close');
  await page.setViewportSize({ width: 1400, height: 900 });
  await expect(page.locator('.cabina-cola')).toBeVisible();
  expect(errores).toEqual([]);
  await context.close();
});
