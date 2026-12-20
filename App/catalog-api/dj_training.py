"""Entrenamiento nocturno del DJ Tambo (Cimarrón).

Calcula cada noche (00:00, hora de Bogotá) un peso por canción, la lista de canciones
"olvidadas" (sin reproducciones en la ventana) y la lista "Por revisar" (canciones cuya
tendencia a saltarse no baja). El estado queda en dj-training.json y se sirve por
GET /api/dj-training para que el DJ del navegador sesgue su selección aleatoria.

Las canciones en "Por revisar" se pausan en el DJ hasta que el usuario las resuelva:
  - Excluir  -> pone excludeFromTaste en el catálogo (la excluye del todo, se sincroniza)
  - Restaurar -> la devuelve a la rotación normal
La escalada diaria solo avanza una vez por día (campo trainedOn), para que reiniciar el
contenedor o ejecutar el entrenamiento a mano no cuente los días dos veces.
"""
# La copia de desarrollo no arranca con los datos de una instalación existente.
if __name__ == '__main__':
    import os
    if os.environ.get('CIMARRON_ACTIVAR_20') != '1' or not all(
        os.path.isabs(os.environ.get(k, '')) for k in ['CIMARRON_DATA']
    ):
        raise SystemExit('Cimarrón 2.0 inactivo. Consulta README.md para los ensayos aislados.')

import json, os, re, sqlite3, threading, time, tempfile, unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path

DATA = Path(os.environ.get('CIMARRON_DATA', '/data'))
DB_FILE = DATA / 'cimarron.db'
TRAINING_FILE = DATA / 'dj-training.json'
BOGOTA = timezone(timedelta(hours=-5))

CONFIG = {
    'windowDays': 14,            # ventana de análisis de saltos/reproducciones
    'minSkips': 2,               # mínimo de saltos para empezar a castigar
    'escalateDays': 3,           # días seguidos castigada -> "Por revisar"
    'injectEvery': 5,            # cada N canciones del DJ se inyecta una olvidada
    'testSongTitles': ['mañana sin ti'],
}


def _norm(text):
    s = unicodedata.normalize('NFD', str(text or '').lower())
    s = ''.join(c for c in s if not unicodedata.combining(c))
    return re.sub(r'[^a-z0-9]+', ' ', s).strip()


def _is_test_song(title):
    t = _norm(title)
    if not t:
        return False
    for name in CONFIG['testSongTitles']:
        n = _norm(name)
        if n and n in t:
            return True
    return False


def _atomic_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix='.dj-training-', suffix='.tmp')
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def load_training():
    try:
        d = json.loads(TRAINING_FILE.read_text(encoding='utf-8'))
    except Exception:
        d = {}
    if not isinstance(d, dict):
        d = {}
    d.setdefault('weights', {})
    d.setdefault('underplayed', [])
    d.setdefault('revision', [])
    d.setdefault('skipHistory', {})
    return d


def save_training(data):
    _atomic_json(TRAINING_FILE, data)


def resolve_revision(key):
    """Quita una canción de 'Por revisar' y de su historial (Restaurar / Excluir)."""
    data = load_training()
    data['revision'] = [k for k in data.get('revision', []) if str(k) != str(key)]
    data.setdefault('skipHistory', {}).pop(str(key), None)
    save_training(data)


def _rows(db, sql, args=()):
    cur = db.execute(sql, args)
    cols = [c[0] for c in cur.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]


def _catalog_songs():
    # Fuente principal: catálogo maestro SQLite (catalog_store); catalog.json es solo el respaldo exportado.
    try:
        import catalog_store
        store = catalog_store.Store(DATA / 'cimarron-principal.db', DATA / 'catalog.json')
        if not store.is_empty():
            d = store.load()
            return [s for s in (d.get('songs') or []) if isinstance(s, dict) and s.get('key')]
    except Exception:
        pass
    try:
        d = json.loads((DATA / 'catalog.json').read_text(encoding='utf-8'))
    except Exception:
        return []
    return [s for s in (d.get('songs') or []) if isinstance(s, dict) and s.get('key')]


def compute_training(advance=False):
    """Recomputa pesos, olvidadas y 'Por revisar'. Si advance, avanza la escalada diaria."""
    import catalog_db
    catalog_db.ensure_fresh()
    db = sqlite3.connect('file:' + str(DB_FILE) + '?mode=ro', uri=True)
    try:
        today = datetime.now(BOGOTA).date()
        since = (today - timedelta(days=CONFIG['windowDays'] - 1)).isoformat()
        stats = {}
        for r in _rows(db, '''SELECT e.song_key AS key,
                COALESCE(SUM(CASE WHEN e.skipped=1 THEN 1 ELSE 0 END),0) AS skips,
                COALESCE(SUM(CASE WHEN e.counted=1 THEN 1 ELSE 0 END),0) AS plays
                FROM play_events e WHERE e.local_date >= ? AND e.song_key IS NOT NULL AND e.song_key != ''
                GROUP BY e.song_key''', (since,)):
            stats[str(r['key'])] = r
    finally:
        db.close()

    songs = _catalog_songs()
    catalog_keys = {str(s['key']) for s in songs}
    prev = load_training()
    weights = {}
    underplayed = []
    revision = set(str(k) for k in prev.get('revision', []))
    skip_history = {str(k): v for k, v in (prev.get('skipHistory') or {}).items() if isinstance(v, dict)}

    for song in songs:
        key = str(song['key'])
        if _is_test_song(song.get('title', '')):
            continue
        if song.get('excludeFromTaste') is True:
            continue
        if key in revision:
            continue  # ya pausada; no se recalcula hasta que la revise el usuario

        r = stats.get(key)
        if r is None:
            # Sin eventos en la ventana -> olvidada (candidata a inyectarse).
            underplayed.append(key)
            continue

        skips = int(r['skips'] or 0)
        plays = int(r['plays'] or 0)
        total = skips + plays
        if skips >= CONFIG['minSkips'] and total > 0:
            weight = max(0.2, 1.0 - (skips / total))
        else:
            weight = 1.0
        if weight < 1.0:
            weights[key] = round(weight, 3)

        if advance:
            entry = skip_history.get(key)
            flagged = skips >= CONFIG['minSkips'] and skips > plays
            if flagged:
                days = int((entry or {}).get('flaggedDays', 0)) + 1
                skip_history[key] = {
                    'flaggedDays': days,
                    'lastSkips': skips,
                    'lastPlays': plays,
                    'lastSeen': today.isoformat(),
                }
                if days >= CONFIG['escalateDays']:
                    revision.add(key)
                    weights.pop(key, None)
            elif entry:
                skip_history.pop(key, None)

    # Conservar solo el historial de canciones que existen y aún no están en revisión.
    skip_history = {k: v for k, v in skip_history.items() if k in catalog_keys and k not in revision}

    summary = {
        'songs': len(catalog_keys),
        'weighted': len(weights),
        'underplayed': len(underplayed),
        'revision': len(revision),
    }
    return {
        'version': 1,
        'updatedAt': datetime.now(BOGOTA).isoformat(timespec='seconds'),
        'trainedOn': datetime.now(BOGOTA).date().isoformat(),
        'weights': weights,
        'underplayed': underplayed,
        'revision': sorted(revision),
        'skipHistory': skip_history,
        'config': dict(CONFIG),
        'summary': summary,
    }


def run_training():
    prev = load_training()
    today = datetime.now(BOGOTA).date().isoformat()
    advance = prev.get('trainedOn') != today
    data = compute_training(advance=advance)
    save_training(data)
    return data


def _seconds_until_midnight():
    now = datetime.now(BOGOTA)
    nxt = (now + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    return max(1.0, (nxt - now).total_seconds())


def scheduler():
    # Primer uso: entrena enseguida para que el DJ tenga pesos sin esperar a medianoche.
    try:
        if not TRAINING_FILE.exists():
            run_training()
    except Exception:
        pass
    while True:
        try:
            time.sleep(_seconds_until_midnight())
            run_training()
        except Exception:
            pass
        time.sleep(60)
