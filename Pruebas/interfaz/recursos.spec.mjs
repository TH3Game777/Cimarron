import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../../App/interfaz/', import.meta.url));
test('cada recurso de la caché apunta a un archivo real del destino', async () => {
  const sw = fs.readFileSync(path.join(root, 'offline-sw.js'), 'utf8');
  const shell = sw.split('var SHELL')[1].split('];')[0];
  const rutas = [...shell.matchAll(/'\.\/([^']*)'/g)].map(m => decodeURIComponent(m[1].split('?')[0]) || 'index.html');
  expect(rutas.length).toBeGreaterThanOrEqual(44);
  for (const p of rutas) {
    const file = path.resolve(root, p);
    expect(file.startsWith(root), p).toBeTruthy();
    expect(fs.statSync(file).isFile(), p).toBeTruthy();
  }
});

test('el navegador instala la caché y recupera el inicio sin red', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ serviceWorkers: 'allow' });
  try {
    await context.route('**/*', (route) => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort());
    const page = await context.newPage();
    await page.goto(baseURL + '/app/index.html');
    const instalada = await page.evaluate(async () => {
      await navigator.serviceWorker.register('./offline-sw.js');
      const r = await navigator.serviceWorker.ready;
      return r.active.scriptURL;
    });
    expect(instalada).toContain('offline-sw.js');
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await context.setOffline(true);
    const respuesta = await page.reload({ waitUntil: 'domcontentloaded' });
    expect(respuesta.fromServiceWorker()).toBeTruthy();
    expect(respuesta.ok()).toBeTruthy();
    expect(await page.locator('body').count()).toBe(1);
  } finally { await context.close(); }
});

