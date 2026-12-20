const BASE = 'http://127.0.0.1:' + (process.env.CIMARRON_TEST_UI || '18191');
// Configuración de las pruebas de la interfaz. Ver pruebas/LEEME.md.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.mjs$/,
  timeout: 60_000,
  workers: 1, // comparten un solo servidor de pruebas
  reporter: [['list']],
  globalSetup: './entorno.mjs',
  use: { baseURL: BASE, trace: 'off', serviceWorkers: 'block', launchOptions: { args: ['--disable-background-networking', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] } },
  expect: { toHaveScreenshot: { maxDiffPixels: 0 } },
  snapshotPathTemplate: '{testDir}/referencias/{arg}-{platform}{ext}',
});
