// Configuración de las pruebas de la interfaz. Ver README.md.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: /.*\.spec\.mjs$/,
  timeout: 60_000,
  updateSnapshots: 'none',
  workers: 1, // comparten un solo servidor de pruebas
  reporter: [['list']],
  globalSetup: './entorno.mjs',
  use: { baseURL: 'http://127.0.0.1:18191', trace: 'off' },
  expect: { toHaveScreenshot: { maxDiffPixels: 0 } },
  snapshotPathTemplate: '{testDir}/referencias/{arg}-{platform}{ext}',
});
