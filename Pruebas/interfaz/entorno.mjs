// Arranca para las pruebas: el servidor real de Cimarrón (catalog_api.py) con datos sintéticos en una
// carpeta temporal, y una pasarela que imita a Caddy (/app → interfaz, /api → servidor).
// Usar exclusivamente el servidor de esta copia.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const interfaz = path.resolve(aqui, '..', '..', 'App', 'interfaz');
const servidor = path.resolve(aqui, '..', '..', 'App', 'catalog-api');
import net from 'node:net';
const API_PORT = Number(process.env.CIMARRON_TEST_API || 18190), APP_PORT = Number(process.env.CIMARRON_TEST_UI || 18191);
async function comprobarPuerto(port) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Puerto de prueba no válido');
  const server = net.createServer();
  await new Promise((ok, fail) => server.once('error', fail).listen(port, '127.0.0.1', () => server.close(ok)));
}
const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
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
  if (API_PORT === APP_PORT) throw Error('Se necesitan dos puertos distintos');
  await comprobarPuerto(API_PORT);
  await comprobarPuerto(APP_PORT);
  console.log('Pruebas de interfaz con', interfaz, 'y', servidor);
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'cimarron-ui-'));
  fs.writeFileSync(path.join(datos, 'catalog.json'), JSON.stringify(catalogoSintetico()));
  fs.writeFileSync(path.join(datos, 'reproducciones.csv'), '\ufeffevent_id,song_key,title,artist,album,started_at,ended_at,result,device,mode,listened_seconds\r\n' +
    'e1,artista1 cancion 1,Canción 01,Artista 1,Álbum 1,2026-11-20T15:00:00Z,2026-11-20T15:03:00Z,counted,PC,DJ,180\r\n');
  const python = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const api = spawn(python, [path.join(servidor, 'catalog_api.py')], { cwd: servidor, stdio: 'inherit',
    env: { ...process.env, CIMARRON_BIND: '127.0.0.1', CIMARRON_CATALOGO: 'sqlite', NO_PROXY: '*', CIMARRON_DATA: datos, CIMARRON_PORT: String(API_PORT), CIMARRON_VIDEO_URL: 'http://127.0.0.1:9' } });

  const pasarela = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.startsWith('/api/')) {
      const p = http.request({ host: '127.0.0.1', port: API_PORT, path: req.url.slice(4), method: req.method, headers: req.headers }, (r) => {
        res.writeHead(r.statusCode, r.headers); r.pipe(res);
      });
      p.on('error', () => { if (!res.headersSent) res.writeHead(502); if (!res.writableEnded) res.end(); });
      req.pipe(p); return;
    }
    if (url.pathname === '/' || url.pathname === '/app') { res.writeHead(302, { Location: '/app/' }); res.end(); return; }
    if (url.pathname.startsWith('/app/')) {
      let rel = decodeURIComponent(url.pathname.slice(5)) || 'index.html';
      let file = path.join(interfaz, rel);
      if (!file.startsWith(interfaz + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(interfaz, 'index.html');
      res.writeHead(200, { 'Content-Type': TIPOS[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res); return;
    }
    res.writeHead(404); res.end(); // Navidrome no está en las pruebas
  });
  async function cerrar() {
    if (api.pid && api.exitCode === null && api.signalCode === null) {
      await new Promise((ok) => { api.once('exit', ok); api.kill(); });
    }
    if (pasarela.listening) {
      const cerrado = new Promise((ok) => pasarela.close(ok));
      pasarela.closeAllConnections?.();
      await cerrado;
    }
    fs.rmSync(datos, { recursive: true, force: true });
  }
  try {
    await new Promise((ok, fail) => pasarela.once('error', fail).listen(APP_PORT, '127.0.0.1', ok));
    for (let i = 0; i < 100; i++) {
      if (api.exitCode !== null) throw Error('El servidor de prueba terminó antes de tiempo');
      try {
        const r = await fetch('http://127.0.0.1:' + API_PORT + '/health', {signal: AbortSignal.timeout(1000)});
        if (r.ok && (await r.json()).ok) return cerrar;
      } catch (_) {}
      await new Promise((ok) => setTimeout(ok, 100));
    }
    throw Error('El servidor de prueba no respondió');
  } catch (error) {
    await cerrar();
    throw error;
  }
}
