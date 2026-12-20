// Arranca para las pruebas: el servidor real de Cimarrón (catalog_api.py) con datos sintéticos en una
// carpeta temporal, y una pasarela que imita a Caddy (/app → interfaz, /api → servidor).
// Las pruebas usan exclusivamente la API incluida en este árbol.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const interfaz = path.resolve(aqui, '..', 'App', 'interfaz');
const servidor = path.resolve(aqui, '..', 'App', 'catalog-api');
const APP_PORT = 18191;
const TIPOS = { '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8' };

export function catalogoSintetico(n = 40) {
  const generos = ['Rock', 'Reggae', 'Salsa', 'Hip-Hop/Rap'];
  const songs = Array.from({ length: n }, (_, i) => ({
    key: `artista${i % 6} cancion ${i}`, title: `Canción ${String(i).padStart(2, '0')}`, artist: `Artista ${i % 6}`,
    album: `Álbum ${i % 4}`, duration: '3:30', genre: generos[i % 4], year: String(1990 + i), bpm: 0, tone: 0, lyrics: false,
    files: [{ name: `c${i}.flac`, ext: 'flac' }], audioSourceFolder: 'Music', addedAt: 1790000000000 + i * 1000,
    playCount: i % 5, lastPlayedAt: 0, metadataConfirmed: true,
  }));
  return { version: 1, songs, videos: [], manual: {}, artistProfiles: {}, manualUpdatedAt: 1 };
}

export default async function globalSetup() {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'cimarron-ui-'));
  fs.writeFileSync(path.join(datos, 'catalog.json'), JSON.stringify(catalogoSintetico()));
  fs.writeFileSync(path.join(datos, 'reproducciones.csv'), '\ufeffevent_id,song_key,title,artist,album,started_at,ended_at,result,device,mode,listened_seconds\r\n' +
    'e1,artista1 cancion 1,Canción 01,Artista 1,Álbum 1,2026-11-20T15:00:00Z,2026-11-20T15:03:00Z,counted,PC,DJ,180\r\n');
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const api = spawn(python, ['-B', '-u', path.join(servidor, 'catalog_api.py')], {
    cwd: servidor, stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true,
    env: { ...process.env, CIMARRON_ACTIVAR_20: '1', CIMARRON_DATA: datos,
      CIMARRON_PORT: '0', CIMARRON_HOST: '127.0.0.1', CIMARRON_VIDEO_URL: 'http://127.0.0.1:9' }
  });
  let pasarela;
  async function cerrar() {
    if (pasarela?.listening) {
      const fin = new Promise(resolve => pasarela.close(resolve));
      pasarela.closeAllConnections();
      await fin;
    }
    if (api.pid && api.exitCode === null && !api.signalCode) {
      const salida = new Promise(resolve => api.once('exit', resolve));
      api.kill();
      await salida;
    }
    fs.rmSync(datos, { recursive: true, force: true, maxRetries: 3 });
  }
  try {
    const API_PORT = await new Promise((resolve, reject) => {
      const reloj = setTimeout(() => reject(new Error('La API de prueba no arrancó')), 15000);
      const fallo = error => { clearTimeout(reloj); reject(error); };
      let recibido = '';
      api.once('error', fallo);
      api.once('exit', () => fallo(new Error('La API de prueba finalizó')));
      api.stdout.on('data', chunk => {
        recibido += chunk.toString();
        const puerto = recibido.match(/CIMARRON_TEST_PORT=(\d+)\r?\n/);
        if (puerto) { clearTimeout(reloj); resolve(Number(puerto[1])); }
      });
    });
    const salud = await fetch('http://127.0.0.1:' + API_PORT + '/health', {signal: AbortSignal.timeout(5000)});
    if (!salud.ok) throw new Error('Falló la verificación de la API temporal');
    await salud.text();
    pasarela = http.createServer((req, res) => {
      let url;
      try { url = new URL(req.url, 'http://127.0.0.1'); } catch { res.writeHead(400).end(); return; }
      if (url.pathname.startsWith('/api/')) {
        const p = http.request({ host: '127.0.0.1', port: API_PORT, agent: false, path: url.pathname.slice(4) + url.search, method: req.method, headers: { ...req.headers, connection: 'close' } }, r => {
          res.writeHead(r.statusCode, r.headers); r.pipe(res);
        });
        p.on('error', () => { if (!res.headersSent) res.writeHead(502); if (!res.writableEnded) res.end(); });
        res.on('close', () => p.destroy());
        req.pipe(p); return;
      }
      if (url.pathname === '/' || url.pathname === '/app') { res.writeHead(302, { Location: '/app/' }); res.end(); return; }
      if (url.pathname.startsWith('/app/')) {
        let rel;
        try { rel = decodeURIComponent(url.pathname.slice(5)); } catch { res.writeHead(400).end(); return; }
        if (/[\x00\\:]/.test(rel) || rel.split('/').some(p => p.startsWith('.'))) { res.writeHead(400).end(); return; }
        let file = path.resolve(interfaz, rel || 'index.html');
        if (!file.startsWith(interfaz + path.sep)) { res.writeHead(400).end(); return; }
        if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(interfaz, 'index.html');
        res.writeHead(200, { 'Content-Type': TIPOS[path.extname(file)] || 'application/octet-stream' });
        fs.createReadStream(file).on('error', () => res.destroy()).pipe(res); return;
      }
      res.writeHead(404).end();
    });
    await new Promise((ok, fail) => {
      pasarela.once('error', fail);
      pasarela.listen(APP_PORT, '127.0.0.1', ok);
    });
    return cerrar;
  } catch (error) {
    await cerrar();
    throw error;
  }
}
