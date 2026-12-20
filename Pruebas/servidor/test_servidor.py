"""Pruebas automáticas del servidor de Cimarrón (catalog_api.py + catalog_db.py + video_stream.py).

Arrancan los servicios reales en puertos libres con datos sintéticos en una carpeta temporal, así que
no tocan tus datos ni necesitan Docker. Ejecutar desde la carpeta catalog-api:

    python -m unittest discover -s pruebas -v

Fijan el comportamiento ya establecido: si una mejora futura cambia algo de esto, la prueba falla.
"""
import json
import csv, json, os, shutil, socket, subprocess, sys, tempfile, threading, time, unittest
import urllib.request, urllib.error
from pathlib import Path
from datetime import datetime, timezone

HERE = Path(__file__).resolve().parents[2] / 'App' / 'catalog-api'


def free_port():
    s = socket.socket(); s.bind(('127.0.0.1', 0)); port = s.getsockname()[1]; s.close(); return port


def make_catalog(n=60):
    songs = []
    for i in range(n):
        songs.append({'key': f'artista{i % 7} cancion {i}', 'title': f'Canción {i}', 'artist': f'Artista {i % 7}' + (' & Invitado' if i % 10 == 0 else ''),
                      'album': f'Álbum {i % 5}', 'duration': '3:30', 'genre': ['Rock', 'Reggae', 'Salsa'][i % 3], 'bpm': 0, 'tone': 0,
                      'lyrics': False, 'files': [{'name': f'c{i}.flac', 'ext': 'flac'}], 'audioSourceFolder': 'Music',
                      'addedAt': 1790000000000 + i, 'playCount': i % 4, 'lastPlayedAt': 0, 'navidromeId': f'nd{i}'})
    return {'version': 1, 'songs': songs, 'videos': [{'name': 'v0.mp4', 'key': songs[0]['key'], 'path': 'Musica/v0.mp4'}],
            'manual': {songs[0]['key']: [{'name': 'v0.mp4', 'path': 'Musica/v0.mp4'}]}, 'artistProfiles': {'Artista 1': {'biography': 'Bio'}},
            'manualUpdatedAt': 1}


class Servidor(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = Path(tempfile.mkdtemp(prefix='cimarron-pruebas-'))
        cls.data = cls.tmp / 'data'; cls.data.mkdir()
        cls.videos = cls.tmp / 'videos' / 'Musica'; cls.videos.mkdir(parents=True)
        (cls.videos / 'v0.mp4').write_bytes(b'0123456789' * 100)
        (cls.data / 'catalog.json').write_text(json.dumps(make_catalog(), ensure_ascii=False), encoding='utf-8')
        with (cls.data / 'reproducciones.csv').open('w', encoding='utf-8-sig', newline='') as f:
            w = csv.writer(f)
            w.writerow(['event_id', 'song_key', 'title', 'artist', 'album', 'started_at', 'ended_at', 'result', 'device', 'mode', 'listened_seconds'])
            w.writerow(['e1', 'artista1 cancion 1', 'Canción 1', 'Artista 1', 'Álbum 1', '2026-11-20T15:00:00Z', '2026-11-20T15:03:00Z', 'counted', 'PC', 'DJ', '180'])
            w.writerow(['e2', 'artista1 cancion 1', 'Canción 1', 'Artista 1', 'Álbum 1', '2026-11-21T15:00:00Z', '2026-11-21T15:00:10Z', 'changed_before_20_percent', 'TV', 'aleatorio', '10'])
        cls.port, cls.vport = free_port(), free_port()
        env = dict(os.environ, CIMARRON_ACTIVAR_20='1', CIMARRON_HOST='127.0.0.1', PYTHONDONTWRITEBYTECODE='1', CIMARRON_DATA=str(cls.data), CIMARRON_PORT=str(cls.port), CIMARRON_VIDEO_URL=f'http://127.0.0.1:{cls.vport}',
                   CIMARRON_VIDEOS=str(cls.tmp / 'videos'), CIMARRON_CACHE=str(cls.tmp / 'cache'), CIMARRON_VIDEO_PORT=str(cls.vport))
        cls.procs = [subprocess.Popen([sys.executable, str(HERE / 'catalog_api.py')], cwd=HERE, env=env),
                     subprocess.Popen([sys.executable, str(HERE / 'video_stream.py')], cwd=HERE, env=env)]
        cls.base = f'http://127.0.0.1:{cls.port}/api'
        for _ in range(100):
            try:
                with urllib.request.urlopen(cls.base + '/health', timeout=1) as health:
                    health.read()
                break
            except Exception:
                time.sleep(0.1)

    @classmethod
    def tearDownClass(cls):
        for p in cls.procs:
            p.terminate(); p.wait(5)
        shutil.rmtree(cls.tmp, ignore_errors=True)

    # --- utilidades ---
    def call(self, path, method='GET', body=None, headers=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.base + path, data=data, method=method,
                                     headers=dict({'Content-Type': 'application/json'}, **(headers or {})))
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                raw = r.read(); return r.status, (json.loads(raw) if raw and r.headers.get_content_type() == 'application/json' else raw)
        except urllib.error.HTTPError as e:
            raw = e.read(); return e.code, (json.loads(raw) if raw.startswith(b'{') else raw)

    def catalog(self):
        return self.call('/catalog')[1]

    def song(self, key):
        return next(s for s in self.catalog()['songs'] if s['key'] == key)

    # --- pruebas ---
    def test_01_health(self):
        self.assertEqual(self.call('/health'), (200, {'ok': True}))

    def test_02_catalogo_tiene_revision(self):
        c = self.catalog()
        self.assertEqual(len(c['songs']), 60)
        self.assertIsInstance(c['rev'], int)
        self.assertIn('artista0 cancion 0', c['songRevs'])

    def test_03_guardado_completo_y_proteccion(self):
        c = self.catalog(); rev = c['rev']
        c['songs'][3]['genre'] = 'Jazz'
        code, r = self.call('/catalog', 'PUT', c)
        self.assertEqual(code, 200); self.assertEqual(r['rev'], rev + 1)
        c2 = self.catalog()
        self.assertEqual(c2['songRevs'][c['songs'][3]['key']], rev + 1)
        self.assertLess(c2['songRevs'][c['songs'][4]['key']], rev + 1, 'solo la canción cambiada sube de revisión')
        small = dict(c2, songs=c2['songs'][:10])
        code, r = self.call('/catalog', 'PUT', small)
        self.assertEqual(code, 409); self.assertIn('proteger', r['error'])
        self.assertEqual(len(self.catalog()['songs']), 60)
        self.assertTrue(any((self.data / 'backups').glob('catalog-*.json')), 'se crea respaldo')

    def test_04_cambios_campo_a_campo(self):
        rev = self.catalog()['rev']
        code, r = self.call('/catalog/changes', 'POST', {'device': 'Pruebas', 'baseRev': rev, 'songs': {
            'set': {'artista2 cancion 2': {'genre': 'Cumbia'}, 'nueva clave': {'key': 'nueva clave', 'title': 'Nueva', 'artist': 'X'}},
            'unset': {'artista2 cancion 2': ['bpm']}, 'remove': ['artista5 cancion 5']}, 'sections': {
            'manual': {'set': {'nueva clave': [{'name': 'n.mp4', 'path': 'n.mp4'}]}, 'remove': []}}})
        self.assertEqual(code, 200); self.assertEqual(r['rev'], rev + 1)
        s = self.song('artista2 cancion 2')
        self.assertEqual(s['genre'], 'Cumbia'); self.assertNotIn('bpm', s)
        keys = [x['key'] for x in self.catalog()['songs']]
        self.assertIn('nueva clave', keys); self.assertNotIn('artista5 cancion 5', keys)
        code, d = self.call(f'/catalog/changes?since={rev}')
        self.assertFalse(d['full']); self.assertEqual(d['rev'], rev + 1)
        self.assertEqual(sorted(x['key'] for x in d['songs']), ['artista2 cancion 2', 'nueva clave'])
        self.assertEqual(d['removed'], ['artista5 cancion 5']); self.assertIn('manual', d['sections'])
        self.assertTrue(self.call('/catalog/changes?since=0')[1]['full'])
        lines = (self.data / 'catalog-history.jsonl').read_text(encoding='utf-8').splitlines()
        self.assertTrue(any(json.loads(l).get('field') == 'genre' and 'Cumbia' in json.loads(l)['new'] for l in lines))
        code, d = self.call(f'/catalog/changes?since={rev + 1}')
        self.assertEqual((d['songs'], d['removed']), ([], []))

    def test_05_reglas_de_reproducciones(self):
        key = 'artista3 cancion 3'
        self.call('/catalog/changes', 'POST', {'songs': {'set': {key: {'playCount': 10, 'lastPlayedAt': 5000}}}})
        self.call('/catalog/changes', 'POST', {'songs': {'set': {key: {'playCount': 4, 'lastPlayedAt': 100, 'addedAt': 1}}}})
        s = self.song(key)
        self.assertEqual((s['playCount'], s['lastPlayedAt'], s['addedAt']), (10, 5000, 1), 'máximo / máximo / mínimo')
        self.call('/catalog/changes', 'POST', {'songs': {'set': {key: {'playCount': 2, 'playCountManualUpdatedAt': 99}}}})
        self.assertEqual(self.song(key)['playCount'], 2, 'una edición manual más reciente sí baja el conteo')

    def test_06_cambio_sin_efecto_no_sube_revision(self):
        rev = self.catalog()['rev']; s = self.song('artista4 cancion 4')
        code, r = self.call('/catalog/changes', 'POST', {'songs': {'set': {s['key']: {'genre': s['genre']}}}})
        self.assertEqual(r['rev'], rev)

    def test_06b_confirma_valores_conciliados_y_cambios_de_otro_equipo(self):
        key, other = 'artista2 cancion 2', 'artista3 cancion 3'
        def send(rev, updates):
            code, response = self.call('/catalog/changes', 'POST', {
                'baseRev': rev, 'returnChanges': True, 'songs': {'set': updates},
            })
            self.assertEqual(code, 200)
            return response
        rev = self.catalog()['rev']
        saved = send(rev, {key: {'playCount': 10}})
        unchanged = send(saved['rev'], {key: {'playCount': 5}})
        self.assertEqual(unchanged['rev'], saved['rev'])
        self.assertEqual(unchanged['delta']['songs'][0]['playCount'], 10)
        send(saved['rev'], {other: {'genre': 'Pop'}})
        answer = send(saved['rev'], {key: {'playCount': 5, 'genre': 'Reggae'}})
        songs = {s['key']: s for s in answer['delta']['songs']}
        self.assertEqual(songs[key]['playCount'], 10)
        self.assertEqual(songs[key]['genre'], 'Reggae')
        self.assertEqual(songs[other]['genre'], 'Pop')
        reset = send(answer['rev'], {key: {'playCountManualUpdatedAt': 1799999999999, 'playCount': 0}})
        self.assertEqual(reset['delta']['songs'][0]['playCount'], 0)
        self.assertEqual(self.call(f"/catalog/changes?since={reset['rev']}")[1]['songs'], [])

    def test_07_borrado_masivo_rechazado(self):
        keys = [s['key'] for s in self.catalog()['songs']][:45]
        code, r = self.call('/catalog/changes', 'POST', {'songs': {'remove': keys}})
        self.assertEqual(code, 409)

    def test_08_salas_basico(self):
        for dev in ('A', 'B'):
            self.assertEqual(self.call('/multiroom/heartbeat', 'POST', {'deviceId': dev, 'name': dev, 'sessionId': 's' + dev})[0], 200)
        st = self.call('/multiroom/state')[1]
        self.assertTrue({'A', 'B'} <= {d['deviceId'] for d in st['devices'] if d['online']})
        self.assertEqual(self.call('/multiroom/room', 'POST', {'deviceId': 'A', 'active': True, 'participants': ['A', 'B'], 'sessionId': 'sA'})[0], 200)
        self.assertEqual(self.call('/multiroom/command', 'POST', {'deviceId': 'B', 'type': 'play', 'payload': {}})[0], 409, 'solo el líder manda')
        code, r = self.call('/multiroom/command', 'POST', {'deviceId': 'A', 'type': 'play', 'payload': {'x': 1}})
        self.assertEqual(code, 200)
        self.assertEqual(self.call('/multiroom/state')[1]['room']['command']['type'], 'play')
        self.assertEqual(self.call('/multiroom/rename', 'POST', {'deviceId': 'A', 'targetId': 'B', 'name': 'Sala'})[0], 200)
        self.assertEqual(self.call('/multiroom/forget', 'POST', {'deviceId': 'A', 'targetId': 'B'})[0], 409, 'no se olvida un equipo conectado')
        self.assertEqual(self.call('/multiroom/leave', 'POST', {'deviceId': 'A'})[0], 200)
        self.assertFalse(self.call('/multiroom/state')[1]['room']['active'])

    def test_09_control_remoto_y_eventos(self):
        self.call('/multiroom/heartbeat', 'POST', {'deviceId': 'C', 'name': 'C', 'sessionId': 'sC'})
        got = []
        def listen():
            with urllib.request.urlopen(self.base + '/multiroom/events?deviceId=C', timeout=5) as r:
                buf = b''
                while b'event: remote' not in buf:
                    buf += r.read1(1024) if hasattr(r, 'read1') else r.read(1)
                got.append(buf)
        t = threading.Thread(target=listen, daemon=True); t.start(); time.sleep(0.3)
        code, r = self.call('/multiroom/remote-control', 'POST', {'deviceId': 'A', 'targetId': 'C', 'type': 'pause'})
        self.assertEqual(code, 200); t.join(5)
        self.assertTrue(got and b'event: remote' in got[0], 'el canal en vivo avisa la orden remota')
        cmd = self.call('/multiroom/remote-command?deviceId=C')[1]['command']
        self.assertEqual(cmd['type'], 'pause')
        self.call('/multiroom/remote-command-ack', 'POST', {'deviceId': 'C', 'seq': cmd['seq']})
        self.assertIsNone(self.call('/multiroom/remote-command?deviceId=C')[1]['command'])

    def test_10_estado_de_salas_se_guarda_en_disco(self):
        self.call('/multiroom/heartbeat', 'POST', {'deviceId': 'D', 'name': 'Disco'})
        for _ in range(50):
            if (self.data / 'multiroom.json').exists() and '"D"' in (self.data / 'multiroom.json').read_text(encoding='utf-8'):
                return
            time.sleep(0.1)
        self.fail('multiroom.json no se actualizó')

    def test_11_reproducciones(self):
        body = {'eventId': 'p1', 'key': 'artista1 cancion 1', 'title': 'Canción 1'}
        self.assertEqual(self.call('/play', 'POST', body)[1]['duplicate'], False)
        self.assertEqual(self.call('/play', 'POST', body)[1]['duplicate'], True)
        h = self.call('/play-history?key=artista1 cancion 1'.replace(' ', '%20'))[1]
        self.assertEqual(h['counts']['artista1 cancion 1'], 1)
        log = {k: 'x' for k in ('eventId', 'key', 'title', 'artist', 'album', 'startedAt', 'endedAt', 'status', 'device', 'mode')}
        self.assertEqual(self.call('/play-log', 'POST', dict(log, elapsedSeconds=12))[0], 200)
        with (self.data / 'reproducciones.csv').open(encoding='utf-8-sig') as stream:
            rows = list(csv.reader(stream))
        self.assertEqual(rows[-1][0], 'x'); self.assertEqual(rows[0][0], 'event_id')

    def test_12_historial_dj(self):
        d = self.call('/dj-history')[1]
        r = self.call('/dj-history', 'POST', {'day': d['day'], 'trackIds': ['t1']})[1]
        self.assertIn('t1', r['trackIds'])

    def test_12b_clave_de_conciertos_compartida(self):
        self.assertEqual(self.call('/ajustes/conciertos'), (200, {'fuente': '', 'clave': ''}))
        self.assertEqual(self.call('/ajustes/conciertos', 'POST', {'fuente': 'otra', 'clave': 'x'})[0], 400)
        self.assertEqual(self.call('/ajustes/conciertos', 'POST', {'fuente': 'bandsintown', 'clave': ' abc '})[1], {'fuente': 'bandsintown', 'clave': 'abc'})
        self.assertEqual(self.call('/ajustes/conciertos')[1]['clave'], 'abc')
        self.assertTrue((self.data / 'conciertos.json').exists())

    def test_13_estadisticas(self):
        code, s = self.call('/stats?days=0')
        self.assertEqual(code, 200)
        self.assertGreaterEqual(s['summary']['plays'], 1)
        self.assertEqual(s['summary']['library_songs'], len(self.catalog()['songs']))
        self.assertTrue(any(x['name'] == 'PC' for x in s['byDevice']))
        self.assertEqual(self.call('/stats?days=0&device=TV')[1]['summary']['skips'], 1)

    def test_14_video(self):
        code, body = self.call('/video?key=artista0%20cancion%200&index=0')
        self.assertEqual(code, 200); self.assertEqual(len(body), 1000)
        req = urllib.request.Request(self.base + '/video?key=artista0%20cancion%200&index=0', headers={'Range': 'bytes=10-19'})
        with urllib.request.urlopen(req) as r:
            self.assertEqual((r.status, r.read()), (206, b'0123456789'))
        self.assertEqual(self.call('/video?key=nada&index=0')[0], 404)

    def test_14b_video_nuevo_sin_reiniciar(self):
        key = 'artista6 cancion 6'
        self.call('/catalog/changes', 'POST', {'sections': {'manual': {'set': {key: [{'name': 'recien-copiado.mp4'}]}}}})
        self.call(f'/video?key={key.replace(" ", "%20")}&index=0')  # el índice se construye sin ese archivo
        (self.videos / 'recien-copiado.mp4').write_bytes(b'nuevo')
        # Se fuerza el intervalo mínimo de reindexado esperando lo justo (15 s en producción).
        deadline = time.time() + 20
        while time.time() < deadline:
            code, body = self.call(f'/video?key={key.replace(" ", "%20")}&index=0')
            if code == 200:
                self.assertEqual(body, b'nuevo'); return
            time.sleep(1)
        self.fail('el video nuevo no apareció sin reiniciar')

    def test_12d_fallos_de_flac_para_estadisticas(self):
        self.call('/diagnostico', 'POST', {'equipo': 'TVSnes', 'eventos': [{'t': 'error', 'code': 3}, {'t': 'flac-fallo', 'at': 1, 'cancion': 'A', 'motivo': 'x'}, {'t': 'flac-fallo', 'at': 2, 'cancion': 'B', 'motivo': 'y'}]})
        estado, cuerpo = self.call('/diagnostico/fallos-flac')
        self.assertEqual(estado, 200)
        self.assertEqual([f['cancion'] for f in cuerpo['fallos']], ['B', 'A'])
        self.assertEqual(cuerpo['fallos'][0]['equipo'], 'TVSnes')

    def test_12c_diagnostico_de_audio(self):
        self.assertEqual(self.call('/diagnostico', 'POST', {'x': 1})[0], 400)
        estado, cuerpo = self.call('/diagnostico', 'POST', {'equipo': 'TVSnes', 'version': 'v', 'eventos': [{'t': 'error', 'code': 4}, 'basura']})
        self.assertEqual((estado, cuerpo['guardados']), (200, 1))
        linea = json.loads((self.data / 'diagnostico.jsonl').read_text(encoding='utf-8').strip())
        self.assertEqual((linea['equipo'], linea['e']['code']), ('TVSnes', 4))

    def test_15_rutas_desconocidas(self):
        self.assertEqual(self.call('/nada')[0], 404)

    def test_16_sqlite_principal_y_respaldo_json(self):
        db = self.data / 'cimarron-principal.db'
        self.assertTrue(db.exists(), 'el catálogo se migró solo a SQLite')
        self.call('/catalog/changes', 'POST', {'device': 'Pruebas', 'songs': {'set': {'artista3 cancion 3': {'genre': 'Bolero'}}}})
        expected = self.catalog()
        deadline = time.time() + 6
        while time.time() < deadline:
            if json.loads((self.data / 'catalog.json').read_text(encoding='utf-8')) == expected:
                break
            time.sleep(0.25)
        else:
            self.fail('catalog.json (respaldo) no se exportó')
        import sqlite3
        with sqlite3.connect(db) as con:
            self.assertGreater(con.execute("SELECT COUNT(*) FROM catalog_history WHERE field='genre'").fetchone()[0], 0)

    def test_17_sobrevive_reinicio_aunque_falte_el_json(self):
        before = self.catalog()
        p = self.procs[0]; p.terminate(); p.wait(5)
        (self.data / 'catalog.json').unlink()
        env = dict(os.environ, CIMARRON_ACTIVAR_20='1', CIMARRON_HOST='127.0.0.1', PYTHONDONTWRITEBYTECODE='1', CIMARRON_DATA=str(self.data), CIMARRON_PORT=str(self.port), CIMARRON_VIDEO_URL=f'http://127.0.0.1:{self.vport}')
        self.procs[0] = subprocess.Popen([sys.executable, str(HERE / 'catalog_api.py')], cwd=HERE, env=env)
        for _ in range(100):
            try:
                with urllib.request.urlopen(self.base + '/health', timeout=1) as health:
                    health.read()
                break
            except Exception:
                time.sleep(0.1)
        self.assertEqual(self.catalog(), before, 'SQLite es la fuente: el catálogo no depende de catalog.json')

    def test_18_entrenamiento_dj(self):
        # Estructura básica del estado de entrenamiento (GET).
        status, data = self.call('/dj-training')
        self.assertEqual(status, 200)
        for field in ('weights', 'underplayed', 'revision', 'config', 'summary'):
            self.assertIn(field, data)
        self.assertEqual(data['config']['injectEvery'], 5)

        # Añade saltos recientes a una canción sin otros eventos y vuelve a entrenar.
        key = 'artista2 cancion 2'
        ahora = datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
        with (self.data / 'reproducciones.csv').open('a', encoding='utf-8-sig', newline='') as f:
            w = csv.writer(f)
            for n in range(3):
                w.writerow([f'esk{n}', key, 'Canción 2', 'Artista 2', 'Álbum 2', ahora, ahora,
                            'next_before_20_percent', 'PC', 'DJ', '5'])

        # Borra el estado para forzar el avance de la escalada en este entrenamiento.
        if (self.data / 'dj-training.json').exists():
            (self.data / 'dj-training.json').unlink()

        status, data = self.call('/dj-training/run', 'POST')
        self.assertEqual(status, 200)
        # 3 saltos y 0 reproducciones -> peso reducido y queda en el historial de escalada.
        self.assertIn(key, data['weights'])
        self.assertLess(data['weights'][key], 1.0)
        self.assertIn(key, data['skipHistory'])
        # Una canción sin eventos queda como olvidada (candidata a inyectarse).
        self.assertIn('artista6 cancion 6', data['underplayed'])
        self.assertEqual(data['summary']['songs'], 60)

        # Resolver "Por revisar": excluir la excluye del catálogo (excludeFromTaste).
        status, _ = self.call('/dj-training/revision', 'POST', {'key': key, 'action': 'exclude'})
        self.assertEqual(status, 200)
        self.assertTrue(self.song(key).get('excludeFromTaste') is True)


class Almacen(unittest.TestCase):
    """catalog_store: lo que se guarda en SQLite vuelve idéntico (mismo contenido y orden de campos)."""

    def setUp(self):
        sys.path.insert(0, str(HERE))
        import catalog_store
        self.mod = catalog_store
        self.tmp = Path(tempfile.mkdtemp(prefix='cimarron-almacen-'))

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def sample(self):
        c = make_catalog(30)
        c = {'manualUpdatedAt': 5, 'version': 1, 'songs': c['songs'], 'videos': c['videos'], 'manual': c['manual'],
             'artistProfiles': c['artistProfiles'], 'extra': {'ñ': [1, 2.5, None, True]}}
        c['songs'].insert(4, {'title': 'Sin clave'})
        c['songs'].insert(9, dict(c['songs'][0], title='Clave repetida'))
        c['songs'].append('texto suelto')
        c['rev'] = 7
        c['songRevs'] = {s['key']: 3 + i % 4 for i, s in enumerate(c['songs']) if isinstance(s, dict) and s.get('key')}
        c['removedRevs'] = {'borrada': 6}
        c['sectionRevs'] = {'videos': 2, 'manual': 7, 'artistProfiles': 1}
        return c

    def test_ida_y_vuelta_identica(self):
        store = self.mod.Store(self.tmp / 'a.db', self.tmp / 'catalog.json')
        c = self.sample()
        store.save(c)
        out = store.load()
        self.assertEqual(json.dumps(out, ensure_ascii=False), json.dumps(c, ensure_ascii=False))
        c['songs'][2]['genre'] = 'Tango'; gone = c['songs'].pop(5); c['songRevs'].pop(gone['key']); c['removedRevs'][gone['key']] = 8
        c['songs'].insert(0, {'key': 'primera', 'title': 'P'}); c['songRevs']['primera'] = 8; c['rev'] = 8
        store.save(c)
        out = store.load()
        # songRevs es un mapa: su contenido debe coincidir; el orden interno de sus claves no importa.
        self.assertEqual(out.pop('songRevs'), c.pop('songRevs'))
        self.assertEqual(json.dumps(out, ensure_ascii=False), json.dumps(c, ensure_ascii=False))
        store.flush()

    def test_bloqueo_temporal_al_reemplazar(self):
        from unittest.mock import patch
        target = self.tmp / 'catalog.json'
        store = self.mod.Store(self.tmp / 'test.db', target)
        catalog = self.sample()
        store.save(catalog)
        target.write_bytes(b'{}')
        replace = os.replace
        calls = []
        def ocupado(tmp, dest):
            self.assertEqual(target.read_bytes(), b'{}')
            calls.append(1)
            if len(calls) < 3:
                error = PermissionError('lector temporal')
                error.winerror = 5
                raise error
            return replace(tmp, dest)
        with patch.object(self.mod.os, 'replace', side_effect=ocupado):
            store.flush()
        self.assertEqual(len(calls), 3)
        self.assertEqual(json.loads(target.read_text(encoding='utf-8')), catalog)
        self.assertFalse(list(self.tmp.glob('.catalog-*.tmp')))

    def test_bloqueo_persistente_conserva_respaldo(self):
        from unittest.mock import patch
        target = self.tmp / 'catalog.json'
        store = self.mod.Store(self.tmp / 'test.db', target)
        store.save(self.sample())
        target.write_bytes(b'{"rev":2}')
        error = PermissionError('lector persistente')
        error.winerror = 32
        with patch.object(self.mod.os, 'replace', side_effect=error) as replace:
            with self.assertRaises(PermissionError):
                store.flush()
            self.assertEqual(replace.call_count, 6)
        self.assertEqual(target.read_bytes(), b'{"rev":2}')
        self.assertFalse(list(self.tmp.glob('.catalog-*.tmp')))

    def test_migracion_y_exportacion(self):
        c = self.sample()
        (self.tmp / 'catalog.json').write_text(json.dumps(c, ensure_ascii=False), encoding='utf-8')
        store = self.mod.Store(self.tmp / 'a.db', self.tmp / 'catalog.json')
        self.assertTrue(store.is_empty())
        store.import_json()
        self.assertFalse(store.is_empty())
        self.assertEqual(store.load(), c)
        (self.tmp / 'catalog.json').unlink()
        store.flush()
        self.assertEqual(json.loads((self.tmp / 'catalog.json').read_text(encoding='utf-8')), c)
        store.backup(self.tmp / 'copia.db')
        self.assertEqual(self.mod.Store(self.tmp / 'copia.db', self.tmp / 'x.json').load(), c)


if __name__ == '__main__':
    unittest.main(verbosity=2)
