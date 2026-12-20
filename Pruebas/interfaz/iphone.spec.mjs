const BASE = 'http://127.0.0.1:' + (process.env.CIMARRON_TEST_UI || '18191');
// Pruebas del iPhone (añadidas 2026-12-02, fase 2): el celular fuera de salas consulta mucho menos al
// servidor, pero las órdenes remotas le siguen llegando al instante y sigue apareciendo conectado.
import { test, expect, devices } from '@playwright/test';

const api = (ruta, init) => fetch((BASE + '/api') + ruta, init).then((r) => r.json());
async function iphone(browser) {
  const context = await browser.newContext({ ...devices['iPhone 14'] });
  await context.route('**/*', (route) => {
    const host = new URL(route.request().url()).hostname;
    return new URL(route.request().url()).origin === BASE ? route.continue() : route.abort();
  });
  return { context, page: await context.newPage() };
}

test('iPhone fuera de sala: pocas consultas, sigue conectado y la orden remota llega al instante', async ({ browser }) => {
  const { page, context } = await iphone(browser);
  const consultas = [];
  page.on('request', (r) => { if (/multiroom\/(heartbeat|state|remote-command\?)/.test(r.url())) consultas.push([Date.now(), r.url()]); });
  await page.goto('/app/index.html'); await page.waitForTimeout(4000);
  const desde = Date.now(); await page.waitForTimeout(10000);
  const n = consultas.filter(([t]) => t >= desde).length;
  expect(n).toBeLessThanOrEqual(6); // antes eran ~25 en 10 s
  const id = await page.evaluate(() => window.personalMusicMultiroom.deviceId);
  const estado = await api('/multiroom/state?deviceId=otro');
  expect((estado.devices || []).find((d) => d.deviceId === id)?.online).toBe(true);
  const t0 = Date.now();
  await api('/multiroom/remote-control', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceId: 'otro', targetId: id, type: 'pause' }) });
  await expect.poll(() => consultas.some(([t, u]) => u.includes('remote-command?') && t >= t0 && t - t0 < 400), { timeout: 2000 }).toBe(true);
  await context.close();
});
