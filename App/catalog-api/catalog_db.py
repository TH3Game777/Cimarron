"""Catálogo maestro de Cimarrón en SQLite (fase 1).

Construye `data/cimarron.db`, una base normalizada según el documento ALFRED MEDIA (contenido,
archivo físico, artista, álbum, evento de reproducción, modificación), a partir de los archivos que
hoy escribe la app:

  catalog.json            canciones, archivos de audio, videos asociados, perfiles de artista
  reproducciones.csv      registro detallado de escuchas (desde 2026-11-11)
  plays.json              conteos e historial anterior
  catalog-history.jsonl   cambios del catálogo (sincronización por cambios)

En esta fase la base es un espejo de solo lectura que se regenera completa (es pequeña: se hace en
milisegundos) cada vez que cambian esos archivos. La app sigue escribiendo en JSON; la base sirve para
consultas y estadísticas. Más adelante la base puede pasar a ser la fuente de escritura.
"""
# La copia de desarrollo no arranca con los datos de una instalación existente.
if __name__ == '__main__':
    import os
    if os.environ.get('CIMARRON_ACTIVAR_20') != '1' or not all(
        os.path.isabs(os.environ.get(k, '')) for k in ['CIMARRON_DATA']
    ):
        raise SystemExit('Cimarrón 2.0 inactivo. Consulta README.md para los ensayos aislados.')

import csv, json, os, re, sqlite3, threading, time, unicodedata
from datetime import datetime, timedelta, timezone
from pathlib import Path

DATA = Path(os.environ.get('CIMARRON_DATA', '/data'))
DB_FILE = DATA / 'cimarron.db'
BOGOTA = timezone(timedelta(hours=-5))
SKIP_RESULTS = ('changed_before_20_percent', 'next_before_20_percent')
WEEKDAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']

SCHEMA = '''
PRAGMA foreign_keys=ON;
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE artists (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  wiki_url TEXT, image_url TEXT, biography TEXT, profile_json TEXT);
CREATE TABLE albums (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, artist_id INTEGER REFERENCES artists(id),
  year INTEGER, artwork TEXT, UNIQUE(title, artist_id));
CREATE TABLE songs (
  id INTEGER PRIMARY KEY, key TEXT NOT NULL UNIQUE, title TEXT NOT NULL, artist_credit TEXT,
  album_id INTEGER REFERENCES albums(id), genre TEXT, year INTEGER, duration_seconds INTEGER,
  bpm REAL, tone TEXT, has_lyrics INTEGER, instrumental INTEGER, added_at TEXT, play_count INTEGER,
  last_played_at TEXT, navidrome_id TEXT, metadata_source TEXT, metadata_confirmed INTEGER,
  catalog_rev INTEGER, extra_json TEXT);
CREATE TABLE song_artists (
  song_id INTEGER NOT NULL REFERENCES songs(id), artist_id INTEGER NOT NULL REFERENCES artists(id),
  position INTEGER NOT NULL, role TEXT NOT NULL, PRIMARY KEY(song_id, artist_id));
CREATE TABLE files (
  id INTEGER PRIMARY KEY, song_id INTEGER REFERENCES songs(id), kind TEXT NOT NULL,
  name TEXT, path TEXT, ext TEXT, source_folder TEXT);
CREATE TABLE play_events (
  event_id TEXT PRIMARY KEY, song_key TEXT, song_id INTEGER REFERENCES songs(id),
  title TEXT, artist TEXT, album TEXT, started_at TEXT, ended_at TEXT, local_date TEXT,
  local_hour INTEGER, local_weekday INTEGER, result TEXT, counted INTEGER, skipped INTEGER,
  device TEXT, mode TEXT, listened_seconds REAL, source TEXT);
CREATE TABLE changes (
  id INTEGER PRIMARY KEY, at TEXT, rev INTEGER, device TEXT, song_key TEXT, op TEXT,
  field TEXT, old_value TEXT, new_value TEXT);
CREATE INDEX play_events_date ON play_events(local_date);
CREATE INDEX play_events_song ON play_events(song_key);
CREATE INDEX songs_album ON songs(album_id);
'''

SPLIT = re.compile(r'\s*(?:,|&|\bfeat\.?|\bft\.?|\bfeaturing\b)\s*', re.I)


def split_artists(credit):
    names = [n.strip() for n in SPLIT.split(str(credit or '')) if n and n.strip()]
    out = []
    for n in names:
        if n.casefold() not in [o.casefold() for o in out]:
            out.append(n)
    return out


def to_int(value):
    try:
        return int(float(value))
    except (TypeError, ValueError):
        return None


def to_seconds(duration):
    text = str(duration or '').strip()
    if re.fullmatch(r'\d+(:\d{1,2}){1,2}', text):
        total = 0
        for part in text.split(':'):
            total = total * 60 + int(part)
        return total
    return to_int(text)


def ms_to_iso(value):
    number = to_int(value)
    if not number:
        return None
    return datetime.fromtimestamp(number / 1000, timezone.utc).isoformat().replace('+00:00', 'Z')


def local_parts(iso):
    try:
        moment = datetime.fromisoformat(str(iso).replace('Z', '+00:00')).astimezone(BOGOTA)
    except ValueError:
        return None, None, None
    return moment.date().isoformat(), moment.hour, moment.weekday()


def read_json(path, default):
    try:
        return json.loads(path.read_text(encoding='utf-8'))
    except Exception:
        return default


def build(target=None):
    """Regenera la base completa en un archivo temporal y lo reemplaza de forma atómica."""
    target = target or DB_FILE
    started = time.time()
    tmp = target.with_name(target.name + '.tmp')
    if tmp.exists():
        tmp.unlink()
    db = sqlite3.connect(tmp)
    try:
        db.executescript(SCHEMA)
        catalog = read_json(DATA / 'catalog.json', {})
        artist_ids, album_ids, song_ids = {}, {}, {}
        profiles = catalog.get('artistProfiles') or {}

        def artist_id(name):
            key = name.casefold()
            if key not in artist_ids:
                p = profiles.get(name) if isinstance(profiles.get(name), dict) else {}
                cur = db.execute(
                    'INSERT INTO artists(name, wiki_url, image_url, biography, profile_json) VALUES (?,?,?,?,?)',
                    (name, p.get('wikiUrl'), p.get('imageUrl'), p.get('biography'),
                     json.dumps(p, ensure_ascii=False) if p else None))
                artist_ids[key] = cur.lastrowid
            return artist_ids[key]

        for name in profiles:
            artist_id(str(name))
        revs = catalog.get('songRevs') or {}
        main_fields = {'key', 'title', 'artist', 'album', 'genre', 'year', 'duration', 'bpm', 'tone', 'lyrics',
                       'instrumental', 'addedAt', 'playCount', 'lastPlayedAt', 'navidromeId', 'source',
                       'metadataConfirmed', 'files', 'artwork'}
        for song in catalog.get('songs') or []:
            if not isinstance(song, dict) or not song.get('key'):
                continue
            credit = str(song.get('artist') or '').strip()
            names = split_artists(credit) or ['Desconocido']
            album_title = str(song.get('album') or '').strip()
            album = None
            if album_title:
                akey = (album_title.casefold(), names[0].casefold())
                if akey not in album_ids:
                    cur = db.execute('INSERT INTO albums(title, artist_id, year, artwork) VALUES (?,?,?,?)',
                                     (album_title, artist_id(names[0]), to_int(song.get('year')), song.get('artwork')))
                    album_ids[akey] = cur.lastrowid
                album = album_ids[akey]
            extra = {k: v for k, v in song.items() if k not in main_fields}
            cur = db.execute(
                '''INSERT INTO songs(key, title, artist_credit, album_id, genre, year, duration_seconds, bpm, tone,
                   has_lyrics, instrumental, added_at, play_count, last_played_at, navidrome_id, metadata_source,
                   metadata_confirmed, catalog_rev, extra_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)''',
                (str(song['key']), str(song.get('title') or song['key']), credit, album,
                 str(song.get('genre') or '') or None, to_int(song.get('year')), to_seconds(song.get('duration')),
                 to_int(song.get('bpm')) or None, str(song.get('tone') or '') or None,
                 1 if song.get('lyrics') else 0, 1 if song.get('instrumental') else 0,
                 ms_to_iso(song.get('addedAt')), to_int(song.get('playCount')) or 0, ms_to_iso(song.get('lastPlayedAt')),
                 song.get('navidromeId'), song.get('source'), 1 if song.get('metadataConfirmed') else 0,
                 to_int(revs.get(str(song['key']))), json.dumps(extra, ensure_ascii=False)))
            sid = song_ids[str(song['key'])] = cur.lastrowid
            for pos, name in enumerate(names):
                db.execute('INSERT OR IGNORE INTO song_artists VALUES (?,?,?,?)',
                           (sid, artist_id(name), pos, 'principal' if pos == 0 else 'invitado'))
            for f in song.get('files') or []:
                if isinstance(f, dict):
                    db.execute('INSERT INTO files(song_id, kind, name, path, ext, source_folder) VALUES (?,?,?,?,?,?)',
                               (sid, 'audio', f.get('name'), f.get('path'), f.get('ext'), song.get('audioSourceFolder')))
        for key, clips in (catalog.get('manual') or {}).items():
            for clip in clips if isinstance(clips, list) else []:
                clip = clip if isinstance(clip, dict) else {'name': str(clip), 'path': str(clip)}
                name = str(clip.get('name') or '')
                db.execute('INSERT INTO files(song_id, kind, name, path, ext, source_folder) VALUES (?,?,?,?,?,?)',
                           (song_ids.get(str(key)), 'video', name, clip.get('path'),
                            name.rsplit('.', 1)[-1].lower() if '.' in name else None, clip.get('sourceFolder')))

        def add_event(row):
            date, hour, weekday = local_parts(row['started_at'])
            db.execute('INSERT OR IGNORE INTO play_events VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                       (row['event_id'], row['song_key'], song_ids.get(row['song_key']), row['title'], row['artist'],
                        row['album'], row['started_at'], row.get('ended_at'), date, hour, weekday, row['result'],
                        1 if row['result'] == 'counted' else 0, 1 if row['result'] in SKIP_RESULTS else 0,
                        row.get('device') or None, row.get('mode') or None, row.get('listened_seconds'), row['source']))

        csv_file = DATA / 'reproducciones.csv'
        csv_start = None
        if csv_file.exists():
            with csv_file.open(encoding='utf-8-sig', newline='') as log:
                for r in csv.DictReader(log):
                    if not r.get('event_id') or r.get('event_id') == 'event_id':
                        continue
                    try:
                        seconds = float(r.get('listened_seconds') or 0)
                    except ValueError:
                        seconds = None
                    if r.get('started_at') and (csv_start is None or r['started_at'] < csv_start):
                        csv_start = r['started_at']
                    add_event({'event_id': r['event_id'], 'song_key': r.get('song_key') or '', 'title': r.get('title'),
                               'artist': r.get('artist'), 'album': r.get('album'), 'started_at': r.get('started_at'),
                               'ended_at': r.get('ended_at'), 'result': r.get('result') or '', 'device': r.get('device'),
                               'mode': r.get('mode'), 'listened_seconds': seconds, 'source': 'reproducciones.csv'})
        # Historial anterior (plays.json): solo lo previo al inicio del CSV, para no contar dos veces
        # (ambos registran las mismas escuchas con identificadores distintos).
        for e in (read_json(DATA / 'plays.json', {}).get('history') or []):
            if isinstance(e, dict) and e.get('eventId') and e.get('playedAt') and (csv_start is None or e['playedAt'] < csv_start):
                add_event({'event_id': e['eventId'], 'song_key': e.get('key') or '', 'title': e.get('title'),
                           'artist': e.get('artist'), 'album': e.get('album'), 'started_at': e['playedAt'],
                           'result': 'counted', 'source': 'plays.json'})
        history = DATA / 'catalog-history.jsonl'
        if history.exists():
            with history.open(encoding='utf-8') as log:
                for line in log:
                    try:
                        c = json.loads(line)
                    except ValueError:
                        continue
                    db.execute('INSERT INTO changes(at, rev, device, song_key, op, field, old_value, new_value) '
                               'VALUES (?,?,?,?,?,?,?,?)', (c.get('at'), c.get('rev'), c.get('device'), c.get('key'),
                                                            c.get('op'), c.get('field'), c.get('old'), c.get('new')))
        db.execute("INSERT INTO meta VALUES ('built_at', ?)", (datetime.now(BOGOTA).isoformat(timespec='seconds'),))
        db.execute("INSERT INTO meta VALUES ('catalog_rev', ?)", (str(catalog.get('rev') or ''),))
        db.execute("INSERT INTO meta VALUES ('build_ms', ?)", (str(int((time.time() - started) * 1000)),))
        db.commit()
    finally:
        db.close()
    os.replace(tmp, target)


# --- Reconstrucción automática ---------------------------------------------------------
_SOURCES = ('catalog.json', 'reproducciones.csv', 'plays.json', 'catalog-history.jsonl')
_lock = threading.Lock()
_last_signature = None


def _signature():
    sig = []
    for name in _SOURCES:
        try:
            st = (DATA / name).stat()
            sig.append((name, st.st_mtime_ns, st.st_size))
        except OSError:
            sig.append((name, 0, 0))
    return tuple(sig)


def ensure_fresh():
    """Reconstruye la base si algún archivo de origen cambió desde la última vez."""
    global _last_signature
    with _lock:
        sig = _signature()
        if sig != _last_signature or not DB_FILE.exists():
            build()
            _last_signature = sig


def watcher(interval=10):
    while True:
        try:
            ensure_fresh()
        except Exception:
            pass
        time.sleep(interval)


# --- Estadísticas ------------------------------------------------------------------------
def _rows(db, sql, args=()):
    cur = db.execute(sql, args)
    cols = [c[0] for c in cur.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]


# --- Historial de Spotify (solo lectura; se fusiona en /api/stats) ---------------------
# spotify_history.json lo genera herramientas/importar_spotify.py (una fila por escucha,
# con la key del catálogo cuando empareja o key "spotify:..." cuando no). Se cuenta como
# reproducción a partir de 30 s (regla de "stream" de Spotify); nunca modifica el catálogo.
_spot_sig = None
_spot_cache = None


def _spot_norm(s):
    s = unicodedata.normalize('NFD', str(s or ''))
    s = ''.join(c for c in s if unicodedata.category(c) != 'Mn')
    s = s.lower()
    s = re.sub(r'[^a-z0-9]+', ' ', s)
    return s.strip()


def _spotify_events():
    global _spot_sig, _spot_cache
    path = DATA / 'spotify_history.json'
    if not path.exists():
        return []
    try:
        st = path.stat()
        sig = (st.st_mtime_ns, st.st_size)
    except OSError:
        return []
    if sig != _spot_sig or _spot_cache is None:
        _spot_cache = read_json(path, [])
        _spot_sig = sig
    return _spot_cache


def _spotify_aggregate(days, device):
    events = _spotify_events()
    if not events or (device and device != 'Spotify'):
        return None
    today = datetime.now(BOGOTA).date()
    since = (today - timedelta(days=days - 1)).isoformat() if (days and days > 0) else None
    plays = skips = ev = 0
    ms_total = 0
    distinct = set()
    daily = {}
    hour_map = {}
    weekday_map = {}
    songs = {}
    artists = {}
    genres = {}
    skipped = {}
    first_day = last_day = None
    for e in events:
        date, hour, weekday = local_parts(e.get('ts'))
        if date is None or (since and date < since):
            continue
        ev += 1
        ms = int(e.get('ms') or 0)
        counted = 1 if ms >= 30000 else 0
        is_skip = 1 if e.get('skipped') else 0
        key = str(e.get('key') or e.get('id') or '')
        if counted:
            plays += 1
            distinct.add(key)
            d = daily.setdefault(date, [0, 0.0])
            d[0] += 1
            d[1] += ms / 60000.0
            hour_map[hour] = hour_map.get(hour, 0) + 1
            weekday_map[weekday] = weekday_map.get(weekday, 0) + 1
            row = songs.setdefault(key, [0, 0.0, str(e.get('title') or ''), str(e.get('artist') or '')])
            row[0] += 1
            row[1] += ms / 60000.0
            if e.get('genre'):
                genres[str(e['genre'])] = genres.get(str(e['genre']), 0) + 1
            for a in split_artists(e.get('artist')):
                ar = artists.setdefault(a, [0, 0.0])
                ar[0] += 1
                ar[1] += ms / 60000.0
        ms_total += ms
        if is_skip:
            skips += 1
            sk = skipped.setdefault(key, [0, 0, str(e.get('title') or ''), str(e.get('artist') or '')])
            sk[0] += 1
            sk[1] += counted
        if first_day is None or date < first_day:
            first_day = date
        if last_day is None or date > last_day:
            last_day = date
    return {
        'events': ev, 'plays': plays, 'skips': skips, 'ms': ms_total, 'distinct': distinct,
        'daily': daily, 'hours': hour_map, 'weekdays': weekday_map, 'songs': songs,
        'artists': artists, 'genres': genres, 'skipped': skipped,
        'first_day': first_day, 'last_day': last_day,
    }


def _merge_spotify(result, spot, cat_artists):
    s = result['summary']
    s['plays'] = (s.get('plays') or 0) + spot['plays']
    s['skips'] = (s.get('skips') or 0) + spot['skips']
    s['hours'] = round((s.get('hours') or 0) + spot['ms'] / 3600000.0, 1)
    s['events'] = (s.get('events') or 0) + spot['events']
    s['songs'] = (s.get('songs') or 0) + sum(1 for k in spot['distinct'] if str(k).startswith('spotify:'))
    s['artists'] = (s.get('artists') or 0) + len({_spot_norm(n) for n in spot['artists']} - cat_artists)
    if spot['first_day'] and (not s.get('first_day') or spot['first_day'] < s['first_day']):
        s['first_day'] = spot['first_day']
    if spot['last_day'] and (not s.get('last_day') or spot['last_day'] > s['last_day']):
        s['last_day'] = spot['last_day']
    dmap = {r['date']: r for r in result['daily']}
    for date, (plays, minutes) in spot['daily'].items():
        if date in dmap:
            dmap[date]['plays'] += plays
            dmap[date]['minutes'] = round(dmap[date]['minutes'] + minutes)
        else:
            dmap[date] = {'date': date, 'plays': plays, 'minutes': round(minutes)}
    result['daily'] = sorted(dmap.values(), key=lambda r: r['date'])
    hmap = {r['hour']: r for r in result['byHour']}
    for hour, plays in spot['hours'].items():
        if hour in hmap:
            hmap[hour]['plays'] += plays
        else:
            hmap[hour] = {'hour': hour, 'plays': plays}
    result['byHour'] = sorted(hmap.values(), key=lambda r: r['hour'])
    wmap = {r['weekday']: r for r in result['byWeekday']}
    for wd, plays in spot['weekdays'].items():
        if wd in wmap:
            wmap[wd]['plays'] += plays
        else:
            wmap[wd] = {'weekday': wd, 'name': WEEKDAYS[wd], 'plays': plays}
    result['byWeekday'] = sorted(wmap.values(), key=lambda r: r['weekday'])
    smap = {r.get('key'): r for r in result['topSongs']}
    for key, (plays, minutes, title, artist) in spot['songs'].items():
        if key in smap:
            smap[key]['plays'] += plays
            smap[key]['minutes'] = round((smap[key].get('minutes') or 0) + minutes)
        else:
            smap[key] = {'key': key, 'title': title, 'artist': artist, 'plays': plays, 'minutes': round(minutes)}
    result['topSongs'] = sorted(smap.values(), key=lambda r: (-(r.get('plays') or 0), -(r.get('minutes') or 0)))[:15]
    amap = {_spot_norm(r['name']): r for r in result['topArtists']}
    for name, (plays, minutes) in spot['artists'].items():
        nk = _spot_norm(name)
        if nk in amap:
            amap[nk]['plays'] += plays
            amap[nk]['minutes'] = round((amap[nk].get('minutes') or 0) + minutes)
        else:
            amap[nk] = {'name': name, 'plays': plays, 'minutes': round(minutes)}
    result['topArtists'] = sorted(amap.values(), key=lambda r: (-(r.get('plays') or 0), -(r.get('minutes') or 0)))[:15]
    gmap = {r['name']: r for r in result['topGenres']}
    for genre, plays in spot['genres'].items():
        if genre in gmap:
            gmap[genre]['plays'] += plays
        else:
            gmap[genre] = {'name': genre, 'plays': plays}
    result['topGenres'] = sorted(gmap.values(), key=lambda r: -(r.get('plays') or 0))[:10]
    if spot['events']:
        if not any(r.get('name') == 'Spotify' for r in result['byDevice']):
            result['byDevice'].append({'name': 'Spotify', 'plays': spot['plays'], 'hours': round(spot['ms'] / 3600000.0, 1)})
        if not any(r.get('name') == 'Spotify' for r in result['byMode']):
            result['byMode'].append({'name': 'Spotify', 'plays': spot['plays']})
    msk = {r.get('key'): r for r in result['mostSkipped']}
    for key, (skips, plays, title, artist) in spot['skipped'].items():
        if key in msk:
            msk[key]['skips'] += skips
            msk[key]['plays'] = (msk[key].get('plays') or 0) + plays
        elif skips:
            msk[key] = {'key': key, 'title': title, 'artist': artist, 'skips': skips, 'plays': plays}
    result['mostSkipped'] = sorted(msk.values(), key=lambda r: (-(r.get('skips') or 0), (r.get('plays') or 999999)))[:10]
    return result


def stats(days=30, device=None):
    ensure_fresh()
    db = sqlite3.connect('file:' + str(DB_FILE) + '?mode=ro', uri=True)
    try:
        today = datetime.now(BOGOTA).date()
        where, args = ['1=1'], []
        if days and days > 0:
            where.append('local_date >= ?')
            args.append((today - timedelta(days=days - 1)).isoformat())
        if device:
            where.append('device = ?')
            args.append(device)
        w = ' AND '.join(where)
        summary = _rows(db, f'''SELECT COUNT(*) AS events, SUM(counted) AS plays, SUM(skipped) AS skips,
            ROUND(COALESCE(SUM(listened_seconds),0)/3600.0, 1) AS hours,
            COUNT(DISTINCT CASE WHEN counted=1 THEN song_key END) AS songs,
            MIN(local_date) AS first_day, MAX(local_date) AS last_day FROM play_events WHERE {w}''', args)[0]
        summary['artists'] = _rows(db, f'''SELECT COUNT(DISTINCT sa.artist_id) AS n FROM play_events e
            JOIN song_artists sa ON sa.song_id=e.song_id WHERE e.counted=1 AND {w.replace("local_date", "e.local_date").replace("device", "e.device")}''', args)[0]['n']
        summary['library_songs'] = db.execute('SELECT COUNT(*) FROM songs').fetchone()[0]
        summary['library_artists'] = db.execute('SELECT COUNT(DISTINCT artist_id) FROM song_artists').fetchone()[0]
        summary['videos'] = db.execute("SELECT COUNT(*) FROM files WHERE kind='video'").fetchone()[0]
        e = w.replace('local_date', 'e.local_date').replace('device', 'e.device')
        result = {
            'days': days, 'device': device, 'summary': summary,
            'topSongs': _rows(db, f'''SELECT e.song_key AS key, COALESCE(s.title, e.title) AS title,
                COALESCE(s.artist_credit, e.artist) AS artist, SUM(e.counted) AS plays,
                ROUND(COALESCE(SUM(e.listened_seconds),0)/60.0) AS minutes FROM play_events e
                LEFT JOIN songs s ON s.id=e.song_id WHERE {e} GROUP BY e.song_key HAVING plays>0
                ORDER BY plays DESC, minutes DESC LIMIT 15''', args),
            'topArtists': _rows(db, f'''SELECT a.name AS name, SUM(e.counted) AS plays,
                ROUND(COALESCE(SUM(e.listened_seconds),0)/60.0) AS minutes FROM play_events e
                JOIN song_artists sa ON sa.song_id=e.song_id JOIN artists a ON a.id=sa.artist_id
                WHERE {e} GROUP BY a.id HAVING plays>0 ORDER BY plays DESC LIMIT 15''', args),
            'topGenres': _rows(db, f'''SELECT COALESCE(NULLIF(s.genre,''),'Sin género') AS name, SUM(e.counted) AS plays
                FROM play_events e JOIN songs s ON s.id=e.song_id WHERE {e} GROUP BY name HAVING plays>0
                ORDER BY plays DESC LIMIT 10''', args),
            'byDevice': _rows(db, f'''SELECT COALESCE(device,'Sin registro (antes del 11 nov)') AS name, SUM(counted) AS plays,
                ROUND(COALESCE(SUM(listened_seconds),0)/3600.0,1) AS hours FROM play_events WHERE {w}
                GROUP BY name ORDER BY plays DESC''', args),
            'byMode': _rows(db, f'''SELECT COALESCE(mode,'Sin registro (antes del 11 nov)') AS name, SUM(counted) AS plays
                FROM play_events WHERE {w} GROUP BY name ORDER BY plays DESC''', args),
            'byHour': _rows(db, f'''SELECT local_hour AS hour, SUM(counted) AS plays FROM play_events
                WHERE {w} AND local_hour IS NOT NULL GROUP BY local_hour ORDER BY local_hour''', args),
            'byWeekday': [dict(r, name=WEEKDAYS[r['weekday']]) for r in _rows(db, f'''SELECT local_weekday AS weekday,
                SUM(counted) AS plays FROM play_events WHERE {w} AND local_weekday IS NOT NULL
                GROUP BY local_weekday ORDER BY local_weekday''', args)],
            'daily': _rows(db, f'''SELECT local_date AS date, SUM(counted) AS plays,
                ROUND(COALESCE(SUM(listened_seconds),0)/60.0) AS minutes FROM play_events WHERE {w}
                GROUP BY local_date ORDER BY local_date''', args),
            'mostSkipped': _rows(db, f'''SELECT e.song_key AS key, COALESCE(s.title, e.title) AS title,
                COALESCE(s.artist_credit, e.artist) AS artist, SUM(e.skipped) AS skips, SUM(e.counted) AS plays
                FROM play_events e LEFT JOIN songs s ON s.id=e.song_id WHERE {e} GROUP BY e.song_key
                HAVING skips>0 ORDER BY skips DESC, plays ASC LIMIT 10''', args),
            'forgotten': _rows(db, f'''SELECT s.key, s.title, s.artist_credit AS artist, s.last_played_at AS lastPlayed
                FROM songs s WHERE NOT EXISTS (SELECT 1 FROM play_events e WHERE e.song_id=s.id AND e.counted=1 AND {e})
                ORDER BY s.last_played_at IS NOT NULL, s.last_played_at LIMIT 12''', args),
            'devices': [r[0] for r in db.execute('SELECT DISTINCT device FROM play_events WHERE device IS NOT NULL ORDER BY device')],
            'forgottenCount': db.execute(f'''SELECT COUNT(*) FROM songs s WHERE NOT EXISTS (SELECT 1 FROM play_events e
                WHERE e.song_id=s.id AND e.counted=1 AND {e})''', args).fetchone()[0],
            'builtAt': db.execute("SELECT value FROM meta WHERE key='built_at'").fetchone()[0],
        }
        if _spotify_events():
            if 'Spotify' not in result['devices']:
                result['devices'].append('Spotify')
        spot = _spotify_aggregate(days, device)
        if spot:
            cat_artists = {_spot_norm(r[0]) for r in db.execute('SELECT name FROM artists')}
            _merge_spotify(result, spot, cat_artists)
        return result
    finally:
        db.close()


if __name__ == '__main__':
    import sys
    if len(sys.argv) > 1:
        DATA = Path(sys.argv[1])
        DB_FILE = DATA / 'cimarron.db'
    build(DB_FILE)
    print(json.dumps(stats(0), ensure_ascii=False, indent=1)[:3000])
