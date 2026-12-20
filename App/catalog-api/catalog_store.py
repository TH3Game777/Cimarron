"""Almacén principal del catálogo de Cimarrón en SQLite (fase 2).

Desde esta versión el catálogo vive en `data/cimarron-principal.db`; `catalog.json` pasa a ser una
copia de respaldo que se exporta automáticamente (como máximo cada EXPORT_DELAY segundos) para que
los demás servicios que lo leen (video, respaldos, estadísticas) sigan funcionando igual.

Diseño:
  - Cada canción es una fila con su documento JSON tal cual (mismo orden de campos), su revisión y
    su posición en la lista. Así lo que devuelve la API es idéntico a lo que devolvía con JSON.
  - videos / manual / artistProfiles son secciones (una fila cada una).
  - El resto de campos de primer nivel (version, manualUpdatedAt, rev, …) y su orden van en `meta`.
  - Guardar compara documento por documento y solo escribe las filas que cambiaron, en una transacción.
  - Si la base está vacía y existe catalog.json, se importa automáticamente (migración sin pasos manuales).

Se usa el modo de diario clásico (no WAL) porque la carpeta de datos es un montaje de Windows en Docker.
"""
import contextlib
import logging
import json
import os
import sqlite3
import tempfile
import threading
import time
from pathlib import Path

SECTIONS = ('videos', 'manual', 'artistProfiles')
DERIVED = ('songRevs', 'removedRevs', 'sectionRevs')
EXPORT_DELAY = 2.0
EXPORT_ATTEMPTS = 6
EXPORT_RETRY_SECONDS = 0.25
logger = logging.getLogger(__name__)

SCHEMA = '''
CREATE TABLE IF NOT EXISTS catalog_songs (
  key TEXT PRIMARY KEY, position INTEGER NOT NULL, rev INTEGER NOT NULL, doc TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS catalog_removed (key TEXT PRIMARY KEY, rev INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS catalog_sections (name TEXT PRIMARY KEY, rev INTEGER NOT NULL, doc TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS catalog_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS catalog_history (
  id INTEGER PRIMARY KEY, at TEXT, rev INTEGER, device TEXT, song_key TEXT, op TEXT, field TEXT,
  old_value TEXT, new_value TEXT);
'''


def dump(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


class Store:
    def __init__(self, db_file, json_file):
        self.db_file = Path(db_file)
        self.json_file = Path(json_file)
        self.lock = threading.RLock()
        self._export_timer = None
        self._export_lock = threading.Lock()
        self._export_pending = False
        with self.connect() as db:
            db.executescript(SCHEMA)

    @contextlib.contextmanager
    def connect(self):
        """Conexión que confirma la transacción al terminar (o la deshace si hay error) y se cierra."""
        db = sqlite3.connect(self.db_file, timeout=30)
        try:
            db.execute('PRAGMA synchronous=FULL')
            with db:
                yield db
        finally:
            db.close()

    # --- lectura -----------------------------------------------------------------------
    def is_empty(self):
        with self.connect() as db:
            return db.execute("SELECT COUNT(*) FROM catalog_meta WHERE key='order'").fetchone()[0] == 0

    def sync_meta(self):
        with self.lock, self.connect() as db:
            meta = {key: json.loads(value) for key, value in db.execute(
                "SELECT key, value FROM catalog_meta WHERE key IN ('rev','manualUpdatedAt')")}
        return meta.get('rev'), meta.get('manualUpdatedAt', 0)

    def load(self):
        """Devuelve el catálogo con el mismo formato (y orden de campos) que tenía catalog.json."""
        with self.lock, self.connect() as db:
            meta = {k: json.loads(v) for k, v in db.execute('SELECT key, value FROM catalog_meta')}
            order = meta.pop('order', ['version', 'songs', 'videos', 'manual', 'artistProfiles'])
            extras = meta.pop('extraSongs', [])
            songs, song_revs = [], {}
            for key, rev, doc in db.execute('SELECT key, rev, doc FROM catalog_songs ORDER BY position'):
                songs.append(json.loads(doc))
                song_revs[key] = rev
            for position, doc in extras:  # canciones sin clave o con clave repetida, en su lugar original
                songs.insert(min(position, len(songs)), doc)
            sections, section_revs = {}, {}
            for name, rev, doc in db.execute('SELECT name, rev, doc FROM catalog_sections'):
                sections[name] = json.loads(doc)
                section_revs[name] = rev
            removed = {k: r for k, r in db.execute('SELECT key, rev FROM catalog_removed')}
        values = dict(meta, songs=songs, songRevs=song_revs, removedRevs=removed, sectionRevs=section_revs, **sections)
        out = {k: values[k] for k in order if k in values}
        for k, v in values.items():
            if k not in out and (k not in DERIVED or v):
                out[k] = v
        return out

    # --- escritura ---------------------------------------------------------------------
    def save(self, catalog, history=()):
        """Guarda el catálogo completo escribiendo solo lo que cambió, en una sola transacción."""
        rev = int(catalog.get('rev') or 0)
        song_revs = catalog.get('songRevs') or {}
        with self.lock, self.connect() as db:
            current = {k: (p, r, d) for k, p, r, d in db.execute('SELECT key, position, rev, doc FROM catalog_songs')}
            seen, extras = set(), []
            for position, song in enumerate(catalog.get('songs') or []):
                key = str(song.get('key') or '') if isinstance(song, dict) else ''
                if not key or key in seen:
                    extras.append([position, song])
                    continue
                seen.add(key)
                doc, srev = dump(song), int(song_revs.get(key, rev) or 0)
                if current.get(key) != (position, srev, doc):
                    db.execute('INSERT OR REPLACE INTO catalog_songs(key, position, rev, doc) VALUES (?,?,?,?)', (key, position, srev, doc))
            gone = [k for k in current if k not in seen]
            db.executemany('DELETE FROM catalog_songs WHERE key=?', [(k,) for k in gone])
            db.execute('DELETE FROM catalog_removed')
            db.executemany('INSERT INTO catalog_removed(key, rev) VALUES (?,?)', list((catalog.get('removedRevs') or {}).items()))
            section_revs = catalog.get('sectionRevs') or {}
            for name in SECTIONS:
                if name in catalog:
                    db.execute('INSERT OR REPLACE INTO catalog_sections(name, rev, doc) VALUES (?,?,?)',
                               (name, int(section_revs.get(name, rev) or 0), dump(catalog[name])))
                else:
                    db.execute('DELETE FROM catalog_sections WHERE name=?', (name,))
            meta = {k: v for k, v in catalog.items() if k not in ('songs',) + SECTIONS + DERIVED}
            meta['order'] = list(catalog.keys())
            meta['extraSongs'] = extras
            db.execute('DELETE FROM catalog_meta')
            db.executemany('INSERT INTO catalog_meta(key, value) VALUES (?,?)', [(k, dump(v)) for k, v in meta.items()])
            db.executemany('INSERT INTO catalog_history(at, rev, device, song_key, op, field, old_value, new_value) VALUES (?,?,?,?,?,?,?,?)',
                           [(h.get('at'), h.get('rev'), h.get('device'), h.get('key'), h.get('op'), h.get('field'), h.get('old'), h.get('new'))
                            for h in history])
        self.schedule_export()

    def import_json(self):
        data = json.loads(self.json_file.read_text(encoding='utf-8'))
        self.save(data)

    # --- copia de respaldo en JSON -----------------------------------------------------
    def schedule_export(self):
        """Una sola exportación por ráfaga. Un temporizador viejo no sustituye al nuevo."""
        with self.lock:
            self._export_pending = True
            if self._export_timer is not None:
                self._export_timer.cancel()
            self._export_timer = threading.Timer(EXPORT_DELAY, self._run_timer)
            self._export_timer.daemon = True
            self._export_timer.start()

    def _run_timer(self):
        try:
            self._export(timer=threading.current_thread())
        except (OSError, ValueError, TypeError, sqlite3.Error):
            # El fallo ya se registró. flush() o la siguiente escritura volverán a intentarlo.
            pass

    def _replace_json(self, data):
        self.json_file.parent.mkdir(parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=self.json_file.parent, prefix='.catalog-', suffix='.tmp')
        try:
            with os.fdopen(fd, 'w', encoding='utf-8') as f:
                json.dump(data, f, ensure_ascii=False, indent=2)
                f.flush()
                os.fsync(f.fileno())
            for attempt in range(EXPORT_ATTEMPTS):
                try:
                    os.replace(tmp, self.json_file)
                    break
                except PermissionError:
                    if attempt + 1 >= EXPORT_ATTEMPTS:
                        raise
                    time.sleep(EXPORT_RETRY_SECONDS)
            with self.json_file.open(encoding='utf-8') as f:
                if json.load(f) != data:
                    raise OSError('El JSON publicado difiere de la instantánea de SQLite')
        finally:
            with contextlib.suppress(FileNotFoundError):
                os.unlink(tmp)

    def _export(self, timer=None, force=False):
        # Serializar los escritores del JSON sin bloquear SQLite durante las esperas de Windows.
        with self._export_lock:
            with self.lock:
                if timer is not None and timer is not self._export_timer:
                    return
                if not force and not self._export_pending:
                    return
                if self._export_timer is not None:
                    self._export_timer.cancel()
                    self._export_timer = None
                self._export_pending = True
            try:
                data = self.load()
                self._replace_json(data)
            except (OSError, ValueError, TypeError, sqlite3.Error) as exc:
                logger.error('Respaldo catalog.json pendiente (%s). SQLite conserva el catálogo.',
                             type(exc).__name__)
                raise
            with self.lock:
                # Una edición durante el reemplazo dejó su propio temporizador.
                self._export_pending = self._export_timer is not None

    def export_json(self):
        """Exportar explícitamente incluso si el último intento ya se confirmó."""
        self._export(force=True)

    def flush(self):
        """Esperar la escritura en curso y repetir toda exportación pendiente."""
        self._export()

    def backup(self, target):
        """Copia consistente de la base (API de respaldo de SQLite)."""
        with self.lock, self.connect() as src:
            dst = sqlite3.connect(target)
            try:
                src.backup(dst)
            finally:
                dst.close()
