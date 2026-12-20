# La copia de desarrollo no arranca con los datos de una instalación existente.
if __name__ == '__main__':
    import os
    if os.environ.get('CIMARRON_ACTIVAR_20') != '1' or not all(
        os.path.isabs(os.environ.get(k, '')) for k in ['CIMARRON_DATA']
    ):
        raise SystemExit('Cimarrón 2.0 inactivo. Consulta README.md para los ensayos aislados.')

from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit,parse_qs,urlencode
from datetime import datetime, timedelta, timezone
import json,os,tempfile,threading,urllib.request,urllib.error,time,csv
try:import catalog_db  # catálogo maestro SQLite + estadísticas (catalog_db.py)
except Exception:catalog_db=None
try:import catalog_store  # catálogo principal en SQLite; catalog.json queda como respaldo (catalog_store.py)
except Exception:catalog_store=None
try:import dj_training  # entrenamiento del DJ Tambo: pesos, olvidadas y "Por revisar" (dj_training.py)
except Exception:dj_training=None
# Rutas y puertos configurables por variables de entorno (los valores por defecto son los del contenedor).
DATA_DIR=Path(os.environ.get('CIMARRON_DATA','/data'));PORT=int(os.environ.get('CIMARRON_PORT','4534'));VIDEO_URL=os.environ.get('CIMARRON_VIDEO_URL','http://music-video-stream:4535')
FILE=DATA_DIR/'catalog.json';PLAY_FILE=DATA_DIR/'plays.json';PLAY_CSV=DATA_DIR/'reproducciones.csv';MULTIROOM_FILE=DATA_DIR/'multiroom.json';LOCK=threading.RLock();LIMIT=5242880;PLAY_LIMIT=20000;MULTIROOM_LIMIT=1048576;MULTIROOM_ONLINE_MS=45000;MULTIROOM_ROOM_GRACE_MS=180000
DJ_HISTORY_FILE=FILE.with_name('dj-history.json')
BOGOTA=timezone(timedelta(hours=-5))

def dj_track_ids_today(day):
 if DJ_HISTORY_FILE.exists():
  history=json.loads(DJ_HISTORY_FILE.read_text(encoding='utf-8'))
  return set(history['trackIds']) if history['day']==day else set()

 # Keep DJ plays from earlier on the release day using the existing play log.
 if not PLAY_CSV.exists() or not FILE.exists():return set()
 songs=json.loads(FILE.read_text(encoding='utf-8'))['songs']
 track_by_key={str(song['key']):str(song['navidromeId']) for song in songs if song.get('key') and song.get('navidromeId')}
 track_ids=set()
 with PLAY_CSV.open(encoding='utf-8-sig',newline='') as log:
  for row in csv.DictReader(log):
   if row.get('mode')!='DJ':continue
   started=row.get('started_at') or ''
   try:played_day=datetime.fromisoformat(started).astimezone(BOGOTA).date().isoformat()
   except ValueError:continue
   if played_day!=day:continue
   key=row.get('song_key') or ''
   track_id=key.removeprefix('navidrome:') if key.startswith('navidrome:') else track_by_key.get(key)
   if track_id:track_ids.add(track_id)
 return track_ids

def read_multiroom_disk():
 try:d=json.loads(MULTIROOM_FILE.read_text(encoding='utf-8')) if MULTIROOM_FILE.exists() else {}
 except Exception:d={}
 if not isinstance(d,dict):d={}
 d.setdefault('devices',{});d.setdefault('deviceNames',{});d.setdefault('remoteCommands',{});d.setdefault('remoteCommandSeq',{});d.setdefault('room',{'active':False,'leaderId':'','participants':[],'offsets':{},'seq':0,'command':None})
 if not isinstance(d['devices'],dict):d['devices']={}
 if not isinstance(d.get('deviceNames'),dict):d['deviceNames']={}
 if not isinstance(d.get('remoteCommands'),dict):d['remoteCommands']={}
 if not isinstance(d.get('remoteCommandSeq'),dict):d['remoteCommandSeq']={}
 for key,value in d['remoteCommands'].items():
  if isinstance(value,dict):d['remoteCommandSeq'][key]=max(int(d['remoteCommandSeq'].get(key,0) or 0),int(value.get('seq',0) or 0))
 for key,value in d['devices'].items():
  if isinstance(value,dict) and value.get('customName') and key not in d['deviceNames']:d['deviceNames'][key]=value['customName']
 if not isinstance(d['room'],dict):d['room']={'active':False,'leaderId':'','participants':[],'offsets':{},'seq':0,'command':None}
 if not isinstance(d['room'].get('offsets'),dict):d['room']['offsets']={}
 if not isinstance(d['room'].get('requests'),dict):d['room']['requests']={}
 if not isinstance(d['room'].get('participantSessions'),dict):d['room']['participantSessions']={}
 return d

# --- Estado multiroom en memoria -------------------------------------------------
# Antes cada petición leía y reescribía multiroom.json (con fsync) varias veces por segundo.
# Ahora el estado vive en memoria y un hilo lo guarda en disco como máximo cada
# MULTIROOM_FLUSH_SECONDS, y también al apagar el contenedor.
MULTIROOM_FLUSH_SECONDS=3
MULTIROOM_CACHE=None
MULTIROOM_DIRTY=False

def load_multiroom():
 global MULTIROOM_CACHE
 with LOCK:
  if MULTIROOM_CACHE is None:MULTIROOM_CACHE=read_multiroom_disk()
  return MULTIROOM_CACHE

def save_multiroom(data,notify=True):
 global MULTIROOM_CACHE,MULTIROOM_DIRTY
 with LOCK:MULTIROOM_CACHE=data;MULTIROOM_DIRTY=True
 if notify:notify_multiroom()

# --- Eventos en vivo (SSE) -----------------------------------------------------------
# Los navegadores abren GET /multiroom/events y reciben un aviso 'state' cuando cambia algo
# relevante de la sala o de los equipos, y un aviso 'remote' cuando llega una orden remota para
# ese equipo. Al recibirlo consultan /multiroom/state o /multiroom/remote-command como antes, así
# que la lógica de sincronización del navegador no cambia; solo deja de depender del polling rápido.
EVENTS=threading.Condition()
EVENT_SEQ=0
REMOTE_EVENT_SEQ={}
# Campos que cambian en cada heartbeat y no justifican avisar a todos los equipos.
VOLATILE_DEVICE_FIELDS=('lastSeen','positionMs','bufferedUntilMs','readyState')

def notify_multiroom(remote_target=None):
 global EVENT_SEQ
 with EVENTS:
  if remote_target:REMOTE_EVENT_SEQ[remote_target]=REMOTE_EVENT_SEQ.get(remote_target,0)+1
  else:EVENT_SEQ+=1
  EVENTS.notify_all()

def device_signature(device):
 return json.dumps({k:v for k,v in (device or {}).items() if k not in VOLATILE_DEVICE_FIELDS},sort_keys=True,ensure_ascii=False)

def flush_multiroom():
 global MULTIROOM_DIRTY
 with LOCK:
  if not MULTIROOM_DIRTY or MULTIROOM_CACHE is None:return
  snapshot=json.loads(json.dumps(MULTIROOM_CACHE,ensure_ascii=False));MULTIROOM_DIRTY=False
 try:atomic_json(MULTIROOM_FILE,snapshot,'.multiroom-')
 except Exception:
  with LOCK:MULTIROOM_DIRTY=True

def multiroom_flusher():
 while True:
  time.sleep(MULTIROOM_FLUSH_SECONDS)
  flush_multiroom()

# --- Respaldos ---------------------------------------------------------------------
# Antes de sobrescribir catalog.json se guarda una copia en /data/backups (como máximo una cada
# BACKUP_INTERVAL_SECONDS). Se conservan las BACKUP_KEEP_RECENT más recientes y una por día durante
# BACKUP_KEEP_DAYS días. plays.json y reproducciones.csv se respaldan una vez al día.
BACKUP_DIR=DATA_DIR/'backups'
BACKUP_INTERVAL_SECONDS=1800
BACKUP_KEEP_RECENT=48
BACKUP_KEEP_DAYS=60
# Si un guardado deja el catálogo con menos de esta fracción de canciones, se rechaza (posible error).
CATALOG_SHRINK_GUARD=0.5

def prune_backups(prefix):
 files=sorted(BACKUP_DIR.glob(prefix+'-*'),reverse=True)
 keep=set(files[:BACKUP_KEEP_RECENT]);days=set()
 cutoff=(datetime.now(BOGOTA)-timedelta(days=BACKUP_KEEP_DAYS)).strftime('%Y%m%d')
 for item in files:
  day=item.name[len(prefix)+1:len(prefix)+9]
  if day>=cutoff and day not in days:days.add(day);keep.add(item)
 for item in files:
  if item not in keep:
   try:item.unlink()
   except OSError:pass

def backup_file(source,prefix,min_interval):
 if not source.exists():return
 BACKUP_DIR.mkdir(parents=True,exist_ok=True)
 latest=max(BACKUP_DIR.glob(prefix+'-*'),default=None,key=lambda f:f.name)
 now=datetime.now(BOGOTA)
 if latest is not None and time.time()-latest.stat().st_mtime<min_interval:return
 target=BACKUP_DIR/(prefix+'-'+now.strftime('%Y%m%d-%H%M%S')+source.suffix)
 tmp=target.with_name(target.name+'.tmp')
 with source.open('rb') as src,tmp.open('wb') as dst:
  while True:
   block=src.read(1048576)
   if not block:break
   dst.write(block)
 os.replace(tmp,target);prune_backups(prefix)

def backup_catalog():
 try:
  backup_file(FILE,'catalog',BACKUP_INTERVAL_SECONDS)
  backup_file(PLAY_FILE,'plays',86400)
  backup_file(PLAY_CSV,'reproducciones',86400)
  backup_store()
 except Exception:pass

def backup_store():
 # Copia diaria y consistente de la base principal (API de respaldo de SQLite).
 if STORE is None or not STORE_FILE.exists():return
 BACKUP_DIR.mkdir(parents=True,exist_ok=True)
 latest=max(BACKUP_DIR.glob('cimarron-principal-*'),default=None,key=lambda f:f.name)
 if latest is not None and time.time()-latest.stat().st_mtime<86400:return
 target=BACKUP_DIR/('cimarron-principal-'+datetime.now(BOGOTA).strftime('%Y%m%d-%H%M%S')+'.db')
 tmp=target.with_name(target.name+'.tmp')
 STORE.backup(tmp);os.replace(tmp,target);prune_backups('cimarron-principal')

def current_song_count():
 try:
  if STORE is not None and not STORE.is_empty():return len(STORE.load().get('songs') or [])
  return len(json.loads(FILE.read_text(encoding='utf-8')).get('songs') or [])
 except Exception:return 0

# --- Catálogo con revisiones (sincronización por cambios) ----------------------------
# catalog.json guarda, además del catálogo, metadatos de revisión:
#   rev          número que sube con cada cambio aceptado
#   songRevs     {clave: rev en que cambió esa canción por última vez}
#   removedRevs  {clave: rev en que se eliminó}  (para avisar a los demás equipos)
#   sectionRevs  {videos|manual|artistProfiles: rev}
# Los navegadores envían solo los campos que cambiaron (POST /catalog/changes) y piden solo lo nuevo
# desde su última revisión (GET /catalog/changes?since=N). Cada cambio queda en catalog-history.jsonl.
CATALOG_HISTORY=FILE.with_name('catalog-history.jsonl')
CATALOG_SECTIONS=('videos','manual','artistProfiles')
CATALOG_REV=0

def empty_catalog():return {'version':1,'songs':[],'videos':[],'manual':{},'artistProfiles':{}}

def ensure_catalog_meta(d):
 if not isinstance(d.get('rev'),int) or d['rev']<1:d['rev']=1
 revs=d.get('songRevs') if isinstance(d.get('songRevs'),dict) else {}
 for song in d.get('songs') or []:
  key=str((song or {}).get('key') or '')
  if key and key not in revs:revs[key]=d['rev']
 d['songRevs']=revs
 if not isinstance(d.get('removedRevs'),dict):d['removedRevs']={}
 sections=d.get('sectionRevs') if isinstance(d.get('sectionRevs'),dict) else {}
 for name in CATALOG_SECTIONS:sections.setdefault(name,d['rev'])
 d['sectionRevs']=sections
 return d

# Fuente principal: SQLite (data/cimarron-principal.db) mediante catalog_store. catalog.json se sigue
# exportando como respaldo para los demás servicios. Si el módulo no está o la base no abre, o si
# CIMARRON_CATALOGO=json, todo funciona igual que antes, leyendo y escribiendo catalog.json.
STORE=None
STORE_FILE=DATA_DIR/'cimarron-principal.db'

def open_store():
 global STORE
 if catalog_store is None or os.environ.get('CIMARRON_CATALOGO','sqlite')=='json':return None
 try:
  store=catalog_store.Store(STORE_FILE,FILE)
  if store.is_empty() and FILE.exists():store.save(ensure_catalog_meta(json.loads(FILE.read_text(encoding='utf-8'))))  # migración automática
  STORE=store
 except Exception as error:
  print('Catálogo SQLite no disponible, se usa catalog.json:',error,flush=True);STORE=None
 return STORE

def read_catalog():
 if STORE is not None and not STORE.is_empty():return ensure_catalog_meta(STORE.load())
 d=json.loads(FILE.read_text(encoding='utf-8')) if FILE.exists() else empty_catalog()
 return ensure_catalog_meta(d)

def notify_catalog(rev):
 global CATALOG_REV
 with EVENTS:
  CATALOG_REV=rev;EVENTS.notify_all()

def write_catalog(d,history=()):
 backup_catalog()
 if STORE is not None:STORE.save(d,history)
 else:atomic_json(FILE,d,'.catalog-')
 notify_catalog(d['rev'])

def canon(value):return json.dumps(value,sort_keys=True,ensure_ascii=False)

def short(value):
 text=canon(value)
 return text if len(text)<=300 else text[:300]+'…'

def append_history(entries):
 if not entries:return
 try:
  with CATALOG_HISTORY.open('a',encoding='utf-8') as log:
   for entry in entries:log.write(json.dumps(entry,ensure_ascii=False)+'\n')
 except Exception:pass

def number(value):
 try:value=float(value or 0)
 except (TypeError,ValueError):return 0
 return int(value) if value.is_integer() else value

def merge_song_field(field,old,new,song,fields):
 # Mismas reglas que usaba catalog-sync.js para que dos equipos no se resten reproducciones.
 if field=='playCount':
  if number(fields.get('playCountManualUpdatedAt'))>number(song.get('playCountManualUpdatedAt')):return new
  return max(int(number(old)),int(number(new)))
 if field in ('lastPlayedAt','navidromePlayCount'):return max(number(old),number(new)) if old is not None else new
 if field=='playCountManualUpdatedAt':return max(number(old),number(new))
 if field=='addedAt' and number(old) and number(new):return min(number(old),number(new))
 return new

def apply_catalog_changes(cur,changes,device):
 rev=cur['rev']+1;now=datetime.now(BOGOTA).isoformat(timespec='seconds');history=[];touched=False
 index={str(song.get('key')):song for song in cur['songs'] if isinstance(song,dict) and song.get('key')}
 songs=changes.get('songs') if isinstance(changes.get('songs'),dict) else {}
 def log(key,op,field=None,old=None,new=None):
  history.append({'at':now,'rev':rev,'device':device,'key':key,'op':op,'field':field,'old':short(old) if field else None,'new':short(new) if field else None})
 removals=[str(k)[:300] for k in (songs.get('remove') or []) if str(k) in index]
 if len(index)>=50 and len(removals)>len(index)*(1-CATALOG_SHRINK_GUARD):raise PermissionError(len(removals),len(index))
 for key,fields in (songs.get('set') or {}).items():
  key=str(key)[:300]
  if not key or not isinstance(fields,dict):continue
  song=index.get(key)
  if song is None:
   song={'key':key};cur['songs'].append(song);index[key]=song;log(key,'create')
  changed=False
  # Evaluar todos los campos contra el estado anterior, aunque el sello llegue primero.
  updates={}
  for field,value in fields.items():
   if field=='key':continue
   old=song.get(field);value=merge_song_field(field,old,value,song,fields)
   if canon(old)!=canon(value):updates[field]=value;changed=True;log(key,'set',field,old,value)
  song.update(updates)
  if changed or key not in cur['songRevs']:cur['songRevs'][key]=rev;cur['removedRevs'].pop(key,None);touched=True
 for key,fields in (songs.get('unset') or {}).items():
  song=index.get(str(key))
  if not song or not isinstance(fields,list):continue
  for field in fields:
   if field!='key' and field in song:log(str(key),'unset',field,song.pop(field),None);cur['songRevs'][str(key)]=rev;touched=True
 if removals:
  gone=set(removals);cur['songs']=[song for song in cur['songs'] if str((song or {}).get('key')) not in gone]
  for key in removals:cur['songRevs'].pop(key,None);cur['removedRevs'][key]=rev;log(key,'remove');touched=True
 sections=changes.get('sections') if isinstance(changes.get('sections'),dict) else {}
 for name in ('manual','artistProfiles'):
  part=sections.get(name)
  if not isinstance(part,dict):continue
  target=cur.setdefault(name,{})
  for key,value in (part.get('set') or {}).items():
   if canon(target.get(key))!=canon(value):log(str(key),name,name,target.get(key),value);target[key]=value;cur['sectionRevs'][name]=rev;touched=True
  for key in part.get('remove') or []:
   if key in target:log(str(key),name,name,target.pop(key),None);cur['sectionRevs'][name]=rev;touched=True
 if isinstance(sections.get('videos'),list) and canon(sections['videos'])!=canon(cur.get('videos',[])):
  cur['videos']=sections['videos'];cur['sectionRevs']['videos']=rev;log('*','videos');touched=True
 stamp=number(changes.get('manualUpdatedAt'))
 if stamp>number(cur.get('manualUpdatedAt')):cur['manualUpdatedAt']=int(stamp);touched=True
 if touched:cur['rev']=rev
 return touched,history

def catalog_changes_since(cur,since,acknowledged=None):
 if since<=0 or since>cur['rev']:return {'full':True,'rev':cur['rev'],'catalog':cur}
 acknowledged=acknowledged or {}
 song_changes=acknowledged.get('songs')
 if not isinstance(song_changes,dict):song_changes={}
 keys={str(key)[:300] for op in ('set','unset','remove') for key in (song_changes.get(op) or [])}
 songs=[song for song in cur['songs'] if isinstance(song,dict) and (str(song.get('key')) in keys or cur['songRevs'].get(str(song.get('key')),0)>since)]
 missing=keys-{str(song.get('key')) for song in songs}
 removed=sorted(missing|{key for key,rev in cur['removedRevs'].items() if rev>since})
 accepted_sections=acknowledged.get('sections')
 if not isinstance(accepted_sections,dict):accepted_sections={}
 sections={name:cur.get(name) for name in CATALOG_SECTIONS if name in accepted_sections or cur['sectionRevs'].get(name,0)>since}
 return {'full':False,'rev':cur['rev'],'songs':songs,'removed':removed,'sections':sections,'manualUpdatedAt':cur.get('manualUpdatedAt',0)}

def apply_full_catalog(cur,d):
 # Guardado completo (clientes antiguos o primer arranque): calcula qué cambió para avisar solo eso.
 rev=cur['rev']+1;old={str(s.get('key')):canon(s) for s in cur['songs'] if isinstance(s,dict) and s.get('key')}
 new=dict(d);new['songRevs']=dict(cur['songRevs']);new['removedRevs']=dict(cur['removedRevs']);new['sectionRevs']=dict(cur['sectionRevs']);changed=False
 seen=set()
 for song in new['songs']:
  key=str((song or {}).get('key') or '')
  if not key:continue
  seen.add(key)
  if old.get(key)!=canon(song):new['songRevs'][key]=rev;new['removedRevs'].pop(key,None);changed=True
 for key in set(old)-seen:new['songRevs'].pop(key,None);new['removedRevs'][key]=rev;changed=True
 for name in CATALOG_SECTIONS:
  if canon(cur.get(name))!=canon(new.get(name,[] if name=='videos' else {})):new['sectionRevs'][name]=rev;changed=True
 new['rev']=rev if changed else cur['rev']
 return changed,new

def clean_multiroom_device(raw,now):
 device_id=str(raw.get('deviceId','')).strip()[:100]
 if not device_id:return None
 name=str(raw.get('name') or 'Equipo').replace(chr(13),' ').replace(chr(10),' ').strip()[:48]
 status=str(raw.get('status','online')).strip()[:80]
 device={'deviceId':device_id,'name':name,'defaultName':name,'sessionId':str(raw.get('sessionId','')).strip()[:100],'status':status,'error':str(raw.get('error') or '').strip()[:500],'track':str(raw.get('track') or '').strip()[:240],'playState':str(raw.get('playState') or '').strip()[:24],'playbackActive':bool(raw.get('playbackActive',False)),'positionMs':max(0,min(86400000,int(raw.get('positionMs',0) or 0))),'shuffleEnabled':bool(raw.get('shuffleEnabled',False)),'repeatMode':max(0,min(2,int(raw.get('repeatMode',0) or 0))),'lastSeen':now}
 device['preparedTrackId']=str(raw.get('preparedTrackId') or '').strip()[:160]
 device['prefetchedTrackId']=str(raw.get('prefetchedTrackId') or '').strip()[:160]
 device['mediaReady']=bool(raw.get('mediaReady',False))
 device['readyState']=max(0,min(4,int(raw.get('readyState',0) or 0)))
 device['bufferedUntilMs']=max(0,min(86400000,int(raw.get('bufferedUntilMs',0) or 0)))
 info=raw.get('trackInfo')
 if isinstance(info,dict) and info.get('id'):
  device['trackInfo']={key:str(info.get(key) or '')[:500] for key in ('id','title','artist','album','coverArt','catalogKey','navidromeId')}
  try:device['trackInfo']['duration']=max(0,float(info.get('duration',0) or 0))
  except (TypeError,ValueError):device['trackInfo']['duration']=0
 return device

def forget_multiroom_device(data,device_id):
 removed=data['devices'].pop(device_id,None)
 data['deviceNames'].pop(device_id,None)
 data['remoteCommands'].pop(device_id,None)
 data['remoteCommandSeq'].pop(device_id,None)
 room=data['room']
 if room.get('leaderId')==device_id:
  room.update({'active':False,'leaderId':'','participants':[],'command':None,'requests':{},'participantSessions':{}})
 else:
  room['participants']=[x for x in room.get('participants',[]) if x!=device_id]
  room.get('offsets',{}).pop(device_id,None)
  room.get('requests',{}).pop(device_id,None)
  room.get('participantSessions',{}).pop(device_id,None)
 return removed is not None

def prune_multiroom_devices(data,now,max_age=2592000000):
 removed=[]
 for device_id,device in list(data['devices'].items()):
  if now-int((device or {}).get('lastSeen',0) or 0)>=max_age:
   if forget_multiroom_device(data,device_id):removed.append(device_id)
 return removed

def atomic_json(path,data,prefix):
 path.parent.mkdir(parents=True,exist_ok=True);fd,tmp=tempfile.mkstemp(dir=path.parent,prefix=prefix,suffix='.tmp')
 try:
  with os.fdopen(fd,'w',encoding='utf-8') as f:json.dump(data,f,ensure_ascii=False,indent=2);f.flush();os.fsync(f.fileno())
  os.replace(tmp,path)
 finally:
  if os.path.exists(tmp):os.unlink(tmp)
class H(BaseHTTPRequestHandler):
 def handle_one_request(self):
  # Puede cerrarse un socket de espera antes de llegar la primera línea HTTP.
  self.raw_requestline = None
  try:
   return super().handle_one_request()
  except (ConnectionAbortedError, ConnectionResetError):
   if self.raw_requestline is not None:
    raise
   self.close_connection = True

 def log_message(self,*a):pass
 def sendj(self,n,d):
  with LOCK:b=json.dumps(d,ensure_ascii=False,separators=(',',':')).encode()
  # El cliente puede cerrar la vista con la respuesta ya en curso.
  # Solo se tratan aquí fallos de escritura en el socket de destino.
  try:
   self.send_response(n)
   self.send_header('Content-Type','application/json; charset=utf-8')
   self.send_header('Content-Length',str(len(b)))
   self.send_header('Cache-Control','no-store')
   self.end_headers()
   self.wfile.write(b)
  except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
   self.close_connection=True
 def get_path(self):return urlsplit(self.path).path.rstrip('/')
 def valid_catalog(self):return self.get_path().endswith('/catalog')
 # Fuente de conciertos (2026-11-25): una sola clave para todos los equipos (vista-artista.js).
 # Diagnóstico de audio (2026-11-27): los equipos mandan eventos de reproducción (errores, relevos, paradas)
 # y se guardan en data/diagnostico.jsonl para revisar qué pasó en un televisor sin consola. Máx. ~3 MB.
 def diagnostico(self):
  try:
   raw=self.read_body(32768)
   if not isinstance(raw,dict) or not isinstance(raw.get('eventos'),list):return self.sendj(400,{'error':'Diagnóstico no válido'})
   now=int(time.time()*1000);equipo=str(raw.get('equipo') or '')[:60];version=str(raw.get('version') or '')[:60];ua=str(self.headers.get('User-Agent') or '')[:200]
   lines=[json.dumps({'server':now,'equipo':equipo,'deviceId':str(raw.get('deviceId') or '')[:100],'version':version,'ua':ua,'e':e},ensure_ascii=False)[:3000] for e in raw['eventos'][:80] if isinstance(e,dict)]
   archivo=DATA_DIR/'diagnostico.jsonl'
   with LOCK:
    if archivo.exists() and archivo.stat().st_size>3000000:archivo.replace(DATA_DIR/'diagnostico-anterior.jsonl')
    with archivo.open('a',encoding='utf-8') as f:f.write(''.join(line+'\n' for line in lines))
   return self.sendj(200,{'ok':True,'guardados':len(lines)})
  except OverflowError:return self.sendj(413,{'error':'Invalid size'})
  except (ValueError,UnicodeDecodeError):return self.sendj(400,{'error':'Malformed JSON'})
  except Exception:return self.sendj(500,{'error':'Diagnóstico no disponible'})
 # Fallos de FLAC (2026-11-27): los eventos 'flac-fallo' que mandan los equipos, para Estadísticas. Más nuevos primero.
 def fallos_flac(self):
  try:
   fallos=[]
   with LOCK:
    for nombre in ('diagnostico-anterior.jsonl','diagnostico.jsonl'):
     archivo=DATA_DIR/nombre
     if not archivo.exists():continue
     for linea in archivo.read_text(encoding='utf-8',errors='replace').splitlines():
      if '"flac-fallo"' not in linea:continue
      try:d=json.loads(linea)
      except ValueError:continue
      e=d.get('e') if isinstance(d,dict) else None
      if not isinstance(e,dict) or e.get('t')!='flac-fallo':continue
      fallos.append(dict(e,equipo=d.get('equipo',''),ua=d.get('ua',''),recibido=d.get('server',0)))
   fallos.sort(key=lambda x:x.get('at') or x.get('recibido') or 0,reverse=True)
   return self.sendj(200,{'fallos':fallos[:300],'total':len(fallos)})
  except Exception:return self.sendj(500,{'error':'Fallos de FLAC no disponibles'})
 def conciertos(self,update=False):
  archivo=DATA_DIR/'conciertos.json'
  try:
   if update:
    raw=self.read_body(4096)
    if not isinstance(raw,dict) or raw.get('fuente') not in ('bandsintown','ticketmaster') or not isinstance(raw.get('clave'),str) or len(raw['clave'])>200:return self.sendj(400,{'error':'Ajuste de conciertos no válido'})
    with LOCK:atomic_json(archivo,{'fuente':raw['fuente'],'clave':raw['clave'].strip()},'.conciertos-')
   with LOCK:d=json.loads(archivo.read_text(encoding='utf-8')) if archivo.exists() else {}
   return self.sendj(200,{'fuente':d.get('fuente',''),'clave':d.get('clave','')})
  except OverflowError:return self.sendj(413,{'error':'Invalid size'})
  except (ValueError,UnicodeDecodeError):return self.sendj(400,{'error':'Malformed JSON'})
  except Exception:return self.sendj(500,{'error':'Ajuste de conciertos no disponible'})
 def dj_history(self,update=False):
  try:
   incoming=self.read_body() if update else {}
   if update and (not isinstance(incoming,dict) or not isinstance(incoming.get('day'),str) or not isinstance(incoming.get('trackIds'),list) or any(not isinstance(i,str) or not 0<len(i)<=160 for i in incoming['trackIds'])):
    return self.sendj(400,{'error':'Invalid DJ history'})
   with LOCK:
    day=datetime.now(BOGOTA).date().isoformat()
    track_ids=dj_track_ids_today(day)
    added=set(incoming['trackIds'])-track_ids if incoming.get('day')==day else set()
    result={'day':day,'trackIds':sorted(track_ids | added)}
    if added or not DJ_HISTORY_FILE.exists():atomic_json(DJ_HISTORY_FILE,result,'.dj-history-')
   return self.sendj(200,result)
  except OverflowError:return self.sendj(413,{'error':'Invalid size'})
  except (ValueError,UnicodeDecodeError):return self.sendj(400,{'error':'Malformed DJ history'})
  except Exception:return self.sendj(500,{'error':'DJ history unavailable'})
 def proxy_video(self,head=False):
  qs=parse_qs(urlsplit(self.path).query);key=qs.get('key',[''])[0]
  try:index=int(qs.get('index',[''])[0])
  except (TypeError,ValueError):return self.sendj(400,{'error':'Invalid video index'})
  if not key or index<0:return self.sendj(400,{'error':'Invalid video reference'})
  params={'key':key,'index':index};compat=qs.get('compat',[''])[0]
  if compat=='firetv':params['compat']='firetv'
  target=VIDEO_URL+'/video?'+urlencode(params)
  headers={};byte_range=self.headers.get('Range')
  if byte_range:headers['Range']=byte_range
  req=urllib.request.Request(target,headers=headers,method='HEAD' if head else 'GET')
  try:
   with urllib.request.urlopen(req,timeout=1800 if compat=='firetv' else 30) as response:
    self.send_response(response.status)
    for name in ('Content-Type','Content-Length','Content-Range','Accept-Ranges','Last-Modified','ETag','X-Content-Type-Options'):
     if name in response.headers:self.send_header(name,response.headers[name])
    self.send_header('Cache-Control','no-store');self.end_headers()
    if not head:
     while True:
      block=response.read(524288)
      if not block:break
      self.wfile.write(block)
  except urllib.error.HTTPError as error:
   self.send_response(error.code)
   for name in ('Content-Type','Content-Length','Content-Range','Accept-Ranges'):
    if name in error.headers:self.send_header(name,error.headers[name])
   self.end_headers()
   # Reenviar también el cuerpo del error (antes se anunciaba Content-Length sin enviarlo).
   try:
    if not head:self.wfile.write(error.read())
   except Exception:pass
   error.close()
  except (urllib.error.URLError,TimeoutError,ConnectionError):
   self.sendj(503,{'error':'Video service unavailable. Connect the video drive.'})
  except BrokenPipeError:pass
 def do_GET(self):
  p=self.get_path()
  if p.endswith('/video'):return self.proxy_video(False)
  if p.endswith('/health'):return self.sendj(200,{'ok':True})
  if p.endswith('/dj-training'):
   if dj_training is None:return self.sendj(503,{'error':'El entrenamiento del DJ no está disponible.'})
   try:return self.sendj(200,dj_training.load_training())
   except Exception:return self.sendj(500,{'error':'Entrenamiento del DJ no disponible'})
  if p.endswith('/stats'):
   if catalog_db is None:return self.sendj(503,{'error':'Las estadísticas no están disponibles (falta catalog_db.py).'})
   qs=parse_qs(urlsplit(self.path).query)
   try:days=max(0,min(3650,int(qs.get('days',['30'])[0])))
   except (TypeError,ValueError):days=30
   device=(qs.get('device',[''])[0] or '').strip()[:100] or None
   try:return self.sendj(200,catalog_db.stats(days,device))
   except Exception as error:return self.sendj(500,{'error':'No se pudieron calcular las estadísticas: '+str(error)[:200]})
  if p.endswith('/dj-history'):return self.dj_history()
  if p.endswith('/diagnostico/fallos-flac'):return self.fallos_flac()
  if p.endswith('/ajustes/conciertos'):return self.conciertos()
  if p.endswith('/multiroom/events'):return self.multiroom_events()
  if p.endswith('/multiroom/remote-command'):
   try:
    target=parse_qs(urlsplit(self.path).query).get('deviceId',[''])[0][:100]
    with LOCK:
     data=load_multiroom();entry=data['remoteCommands'].get(target,{})
     return self.sendj(200,{'command':entry if entry and not entry.get('acknowledged') else None,'serverTime':int(time.time()*1000)})
   except Exception:return self.sendj(500,{'error':'Remote command read failed'})
  if p.endswith('/multiroom/state'):
   try:
    with LOCK:
     data=load_multiroom();now=int(time.time()*1000);removed=prune_multiroom_devices(data,now);devices=[];room=data['room']
     for device in data['devices'].values():
      item=dict(device);item['online']=now-int(item.get('lastSeen',0) or 0)<MULTIROOM_ONLINE_MS;devices.append(item)
     leader_id=str(room.get('leaderId',''));leader=data['devices'].get(leader_id,{})
     if room.get('active') and (not leader_id or not leader or now-int(leader.get('lastSeen',0) or 0)>=MULTIROOM_ROOM_GRACE_MS or not room.get('sessionId') or leader.get('sessionId')!=room.get('sessionId')):
      room.update({'active':False,'leaderId':'','participants':[],'command':None,'requests':{},'participantSessions':{}});removed.append('room')
     if removed:save_multiroom(data)
     return self.sendj(200,{'devices':devices,'room':room,'serverTime':now})
   except Exception:return self.sendj(500,{'error':'Multiroom state read failed'})
  if p.endswith('/play-history'):
   try:
    with LOCK:data=json.loads(PLAY_FILE.read_text(encoding='utf-8')) if PLAY_FILE.exists() else {'counts':{},'history':[]}
    key=parse_qs(urlsplit(self.path).query).get('key',[None])[0];events=data.get('history',[])
    if key:events=[x for x in events if x.get('key')==key]
    return self.sendj(200,{'counts':data.get('counts',{}),'history':events[-250:]})
   except Exception:return self.sendj(500,{'error':'History read failed'})
  if p.endswith('/catalog/changes'):
   try:since=int(parse_qs(urlsplit(self.path).query).get('since',['0'])[0])
   except (TypeError,ValueError):since=0
   try:
    with LOCK:
     rev,stamp=STORE.sync_meta() if since>0 and STORE is not None else (None,0)
     if rev==since:
      delta={'full':False,'rev':since,'songs':[],'removed':[],'sections':{},'manualUpdatedAt':stamp}
     else:delta=catalog_changes_since(read_catalog(),since)
    return self.sendj(200,delta)
   except Exception:return self.sendj(500,{'error':'Read failed'})
  if not self.valid_catalog():return self.sendj(404,{'error':'Not found'})
  try:
   with LOCK:d=read_catalog()
   self.sendj(200,d)
  except FileNotFoundError:self.sendj(404,{'error':'No catalog'})
  except Exception:self.sendj(500,{'error':'Read failed'})
 def multiroom_events(self):
  device_id=parse_qs(urlsplit(self.path).query).get('deviceId',[''])[0][:100]
  self.send_response(200);self.send_header('Content-Type','text/event-stream; charset=utf-8');self.send_header('Cache-Control','no-store')
  self.send_header('X-Accel-Buffering','no');self.send_header('Connection','keep-alive');self.end_headers()
  with EVENTS:seen=EVENT_SEQ;seen_remote=REMOTE_EVENT_SEQ.get(device_id,0);seen_catalog=CATALOG_REV
  try:
   self.wfile.write(b'retry: 3000\n\nevent: state\ndata: {}\n\n');self.wfile.flush()
   while True:
    with EVENTS:
     EVENTS.wait_for(lambda:EVENT_SEQ!=seen or REMOTE_EVENT_SEQ.get(device_id,0)!=seen_remote or CATALOG_REV!=seen_catalog,timeout=15)
     state_changed=EVENT_SEQ!=seen;remote_changed=REMOTE_EVENT_SEQ.get(device_id,0)!=seen_remote;catalog_changed=CATALOG_REV!=seen_catalog
     seen=EVENT_SEQ;seen_remote=REMOTE_EVENT_SEQ.get(device_id,0);seen_catalog=CATALOG_REV
    chunk=b''
    if catalog_changed:chunk+=('event: catalog\ndata: {"rev":'+str(seen_catalog)+'}\n\n').encode()
    if remote_changed:chunk+=b'event: remote\ndata: {}\n\n'
    if state_changed:chunk+=b'event: state\ndata: {}\n\n'
    self.wfile.write(chunk or b': ping\n\n');self.wfile.flush()
    if state_changed:time.sleep(0.05)
  except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError,OSError):return
 def do_HEAD(self):
  if self.get_path().endswith('/video'):return self.proxy_video(True)
  self.send_error(404)
 def read_body(self,limit=LIMIT):
  n=int(self.headers.get('Content-Length','0'))
  if n<1 or n>limit:raise OverflowError()
  return json.loads(self.rfile.read(n).decode('utf-8'))
 def do_PUT(self):
  if not self.valid_catalog():return self.sendj(404,{'error':'Not found'})
  try:
   d=self.read_body()
   if not isinstance(d,dict) or not isinstance(d.get('songs'),list) or not isinstance(d.get('videos',[]),list) or not isinstance(d.get('manual',{}),dict) or not isinstance(d.get('artistProfiles',{}),dict):return self.sendj(400,{'error':'Invalid catalog'})
   with LOCK:
    previous=current_song_count()
    if previous>=50 and len(d['songs'])<previous*CATALOG_SHRINK_GUARD and self.headers.get('X-Confirm-Shrink')!='1':
     return self.sendj(409,{'error':'El guardado eliminaría '+str(previous-len(d['songs']))+' de '+str(previous)+' canciones; se rechazó para proteger el catálogo.'})
    changed,new=apply_full_catalog(read_catalog(),d)
    if changed:write_catalog(new);append_history([{'at':datetime.now(BOGOTA).isoformat(timespec='seconds'),'rev':new['rev'],'device':str(self.headers.get('X-Device-Name') or '')[:100],'key':'*','op':'full-save'}])
   self.sendj(200,{'ok':True,'songs':len(d['songs']),'rev':new['rev']})
  except OverflowError:return self.sendj(413,{'error':'Invalid size'})
  except (ValueError,UnicodeDecodeError):return self.sendj(400,{'error':'Malformed JSON'})
  except Exception:return self.sendj(500,{'error':'Write failed'})
 def do_POST(self):
  if self.get_path().endswith('/catalog'):return self.do_PUT()
  path=self.get_path()
  if path.endswith('/catalog/changes'):
   try:
    changes=self.read_body()
    if not isinstance(changes,dict):return self.sendj(400,{'error':'Invalid changes'})
    device=str(changes.get('device') or '')[:100]
    try:base_rev=int(changes.get('baseRev') or 0)
    except (TypeError,ValueError):base_rev=0
    with LOCK:
     cur=read_catalog()
     try:touched,history=apply_catalog_changes(cur,changes,device)
     except PermissionError as error:
      return self.sendj(409,{'error':'El cambio eliminaría '+str(error.args[0])+' de '+str(error.args[1])+' canciones; se rechazó para proteger el catálogo.'})
     if touched:write_catalog(cur,history);append_history(history)
     reply={'ok':True,'rev':cur['rev'],'changed':len(history)}
     if changes.get('returnChanges') is True:
      reply['delta']=catalog_changes_since(cur,base_rev,changes)
    return self.sendj(200,reply)
   except OverflowError:return self.sendj(413,{'error':'Invalid size'})
   except (ValueError,UnicodeDecodeError):return self.sendj(400,{'error':'Malformed JSON'})
   except Exception:return self.sendj(500,{'error':'Write failed'})
  if path.endswith('/dj-history'):return self.dj_history(update=True)
  if path.endswith('/ajustes/conciertos'):return self.conciertos(update=True)
  if path.endswith('/diagnostico'):return self.diagnostico()
  if path.endswith('/multiroom/remote-command-ack'):
   try:
    raw=self.read_body(65536)
    if not isinstance(raw,dict):return self.sendj(400,{'error':'Invalid acknowledgement'})
    device_id=str(raw.get('deviceId','')).strip()[:100];seq=int(raw.get('seq',0) or 0)
    with LOCK:
     data=load_multiroom();entry=data['remoteCommands'].get(device_id,{})
     if int(entry.get('seq',0) or 0)==seq and not entry.get('acknowledged'):entry['acknowledged']=True;data['remoteCommands'][device_id]=entry;save_multiroom(data)
    return self.sendj(200,{'ok':True})
   except Exception:return self.sendj(500,{'error':'Remote command acknowledgement failed'})
  if path.endswith('/multiroom/heartbeat'):
   try:
    raw=self.read_body(65536)
    if not isinstance(raw,dict):return self.sendj(400,{'error':'Invalid heartbeat'})
    now=int(time.time()*1000);device=clean_multiroom_device(raw,now)
    if not device:return self.sendj(400,{'error':'Missing deviceId'})
    with LOCK:
     data=load_multiroom();room_before=json.dumps(data['room'],sort_keys=True);existing=data['devices'].get(device['deviceId'],{});default_name=existing.get('defaultName') or device.get('defaultName') or device['name'];custom_name=data['deviceNames'].get(device['deviceId']) or existing.get('customName','')
     device['defaultName']=default_name
     if custom_name:device['customName']=custom_name;device['name']=custom_name
     else:device.pop('customName',None);device['name']=default_name
     data['devices'][device['deviceId']]=device
     room=data['room']
     if room.get('active') and device['deviceId'] in room.get('participants',[]):
      expected=(room.get('participantSessions') or {}).get(device['deviceId'])
      if not expected or expected!=device.get('sessionId'):
       if room.get('leaderId')==device['deviceId']:
        room.update({'active':False,'leaderId':'','participants':[],'command':None,'requests':{},'participantSessions':{}})
       else:
        room['participants']=[x for x in room.get('participants',[]) if x!=device['deviceId']]
        room.get('participantSessions',{}).pop(device['deviceId'],None)
        room.get('requests',{}).pop(device['deviceId'],None)
      prune_multiroom_devices(data,now)
     # Avisar solo si cambió algo visible (estado, canción, sala); no por la posición o lastSeen.
     was_offline=now-int(existing.get('lastSeen',0) or 0)>=MULTIROOM_ONLINE_MS
     save_multiroom(data,notify=was_offline or device_signature(existing)!=device_signature(device) or json.dumps(data['room'],sort_keys=True)!=room_before)
    return self.sendj(200,{'ok':True,'serverTime':now})
   except OverflowError:return self.sendj(413,{'error':'Invalid size'})
   except (ValueError,UnicodeDecodeError):return self.sendj(400,{'error':'Malformed JSON'})
   except Exception:return self.sendj(500,{'error':'Heartbeat write failed'})
  if path.endswith('/multiroom/rename'):
   try:
    raw=self.read_body(65536)
    if not isinstance(raw,dict):return self.sendj(400,{'error':'Invalid rename request'})
    requester=str(raw.get('deviceId','')).strip()[:100];target=str(raw.get('targetId','')).strip()[:100]
    name=str(raw.get('name') or '').replace(chr(13),' ').replace(chr(10),' ').strip()[:48]
    if not requester or not target:return self.sendj(400,{'error':'Missing device reference'})
    with LOCK:
     data=load_multiroom();room=data['room']
     if requester!=target and requester!=room.get('leaderId'):return self.sendj(403,{'error':'Only this device or the room leader can rename it'})
     device=data['devices'].get(target)
     if not device:return self.sendj(404,{'error':'Device not found'})
     if name:
      data['deviceNames'][target]=name
      device['customName']=name;device['name']=name
     else:
      data['deviceNames'].pop(target,None)
      device.pop('customName',None);device['name']=device.get('defaultName') or 'Equipo'
     save_multiroom(data)
     return self.sendj(200,{'ok':True,'device':device})
   except OverflowError:return self.sendj(413,{'error':'Invalid size'})
   except (ValueError,UnicodeDecodeError):return self.sendj(400,{'error':'Malformed JSON'})
   except Exception:return self.sendj(500,{'error':'Device rename failed'})
  if path.endswith('/multiroom/cleanup'):
   try:
    raw=self.read_body(65536)
    if not isinstance(raw,dict):return self.sendj(400,{'error':'Invalid cleanup request'})
    requester=str(raw.get('deviceId','')).strip()[:100]
    try:max_age=max(20000,min(2592000000,int(raw.get('maxAgeMs',1800000) or 1800000)))
    except (TypeError,ValueError):return self.sendj(400,{'error':'Invalid cleanup age'})
    if not requester:return self.sendj(400,{'error':'Missing deviceId'})
    with LOCK:
     data=load_multiroom();now=int(time.time()*1000);removed=[]
     for target,device in list(data['devices'].items()):
      if target!=requester and now-int((device or {}).get('lastSeen',0) or 0)>=max_age:
       label=str((device or {}).get('name') or 'Equipo')
       if forget_multiroom_device(data,target):removed.append({'deviceId':target,'name':label})
     if removed:save_multiroom(data)
    return self.sendj(200,{'ok':True,'removed':removed,'count':len(removed),'serverTime':now})
   except OverflowError:return self.sendj(413,{'error':'Invalid size'})
   except (ValueError,UnicodeDecodeError):return self.sendj(400,{'error':'Malformed JSON'})
   except Exception:return self.sendj(500,{'error':'Device cleanup failed'})
  if path.endswith('/multiroom/forget'):
   try:
    raw=self.read_body(65536)
    if not isinstance(raw,dict):return self.sendj(400,{'error':'Invalid forget request'})
    requester=str(raw.get('deviceId','')).strip()[:100];target=str(raw.get('targetId','')).strip()[:100]
    if not requester or not target:return self.sendj(400,{'error':'Missing device reference'})
    if requester==target:return self.sendj(409,{'error':'No puedes eliminar el equipo que estás usando.'})
    with LOCK:
     data=load_multiroom();device=data['devices'].get(target);now=int(time.time()*1000)
     if not device:return self.sendj(404,{'error':'El equipo ya no existe.'})
     if now-int(device.get('lastSeen',0) or 0)<MULTIROOM_ONLINE_MS:return self.sendj(409,{'error':'El equipo sigue conectado. Ciérralo primero y vuelve a intentarlo.'})
     removed=forget_multiroom_device(data,target);save_multiroom(data)
    return self.sendj(200,{'ok':True,'removed':removed,'targetId':target,'serverTime':now})
   except OverflowError:return self.sendj(413,{'error':'Invalid size'})
   except (ValueError,UnicodeDecodeError):return self.sendj(400,{'error':'Malformed JSON'})
   except Exception:return self.sendj(500,{'error':'Device removal failed'})
  if path.endswith('/multiroom/leave'):
   try:
    raw=self.read_body(65536)
    if not isinstance(raw,dict):return self.sendj(400,{'error':'Invalid leave request'})
    device_id=str(raw.get('deviceId','')).strip()[:100]
    if not device_id:return self.sendj(400,{'error':'Missing deviceId'})
    with LOCK:
     data=load_multiroom();room=data['room']
     if room.get('leaderId')==device_id:
      room.update({'active':False,'leaderId':'','participants':[],'command':None,'requests':{},'participantSessions':{}})
     else:
      room['participants']=[x for x in room.get('participants',[]) if x!=device_id]
      room.get('participantSessions',{}).pop(device_id,None)
      room.get('requests',{}).pop(device_id,None)
     save_multiroom(data)
     return self.sendj(200,{'ok':True,'room':room})
   except OverflowError:return self.sendj(413,{'error':'Invalid size'})
   except (ValueError,UnicodeDecodeError):return self.sendj(400,{'error':'Malformed JSON'})
   except Exception:return self.sendj(500,{'error':'Device leave failed'})
  if path.endswith('/multiroom/room'):
   try:
    raw=self.read_body(65536)
    if not isinstance(raw,dict):return self.sendj(400,{'error':'Invalid room state'})
    device_id=str(raw.get('deviceId','')).strip()[:100]
    if not device_id:return self.sendj(400,{'error':'Missing deviceId'})
    active=bool(raw.get('active'))
    selected=raw.get('participants',[])
    if not isinstance(selected,list):return self.sendj(400,{'error':'Invalid participants'})
    participants=[]
    for item in selected[:40]:
     value=str(item).strip()[:100]
     if value and value not in participants:participants.append(value)
    if active and device_id not in participants:participants.insert(0,device_id)
    offsets=raw.get('offsets')
    if offsets is not None:
     if not isinstance(offsets,dict):return self.sendj(400,{'error':'Invalid device offsets'})
     cleaned_offsets={}
     for key,value in list(offsets.items())[:40]:
      key=str(key).strip()[:100]
      try:delay=max(-5000,min(5000,int(value)))
      except (TypeError,ValueError):return self.sendj(400,{'error':'Invalid device offset'})
      if key:cleaned_offsets[key]=delay
    with LOCK:
     data=load_multiroom();room=data['room'];leader=room.get('leaderId','')
     if room.get('active') and leader and leader!=device_id:return self.sendj(409,{'error':'Only the room leader can change the room'})
     room.update({'active':active,'leaderId':device_id if active else '', 'participants':participants if active else [],'sessionId':str(raw.get('sessionId','')).strip()[:100] if active else '', 'participantSessions':{pid:str((data['devices'].get(pid,{}) or {}).get('sessionId','')) for pid in participants} if active else {},'updatedAt':int(time.time()*1000)})
     room['requests']={k:v for k,v in room.get('requests',{}).items() if k in participants} if active else {}
     saved_offsets=room.setdefault('offsets',{})
     if offsets is not None:
      # Older clients send a full snapshot. Preserve adjustments already saved by any receiver.
      for key,value in cleaned_offsets.items():saved_offsets.setdefault(key,value)
     if active:saved_offsets[device_id]=0
     if not active:room['command']=None;room['requests']={};room['participantSessions']={}
     save_multiroom(data)
     return self.sendj(200,{'ok':True,'room':room})
   except OverflowError:return self.sendj(413,{'error':'Invalid size'})
   except (ValueError,UnicodeDecodeError):return self.sendj(400,{'error':'Malformed JSON'})
   except Exception:return self.sendj(500,{'error':'Room update failed'})
  if path.endswith('/multiroom/offset'):
   try:
    raw=self.read_body(16384)
    if not isinstance(raw,dict):return self.sendj(400,{'error':'Invalid device offset'})
    device_id=str(raw.get('deviceId','')).strip()[:100]
    target=str(raw.get('targetId','')).strip()[:100]
    try:delay=max(-5000,min(5000,int(raw.get('offsetMs',0))))
    except (TypeError,ValueError):return self.sendj(400,{'error':'Invalid device offset'})
    session_id=str(raw.get('sessionId','')).strip()[:100]
    if not device_id or not target:return self.sendj(400,{'error':'Missing device id'})
    with LOCK:
     data=load_multiroom();room=data['room'];devices=data['devices']
     if not room.get('active'):return self.sendj(409,{'error':'No hay una sala activa.'})
     leader=room.get('leaderId')
     if target==leader:return self.sendj(409,{'error':'El ajuste del coordinador es 0 ms.'})
     if device_id==leader:
      if session_id and session_id!=room.get('sessionId'):return self.sendj(403,{'error':'La sesión del coordinador cambió.'})
     else:
      assigned=(room.get('participantSessions') or {}).get(device_id)
      current=devices.get(device_id,{})
      if (target!=device_id or device_id not in (room.get('participants') or []) or
          not session_id or assigned!=session_id or current.get('sessionId')!=session_id):
       return self.sendj(403,{'error':'Solo puedes ajustar este equipo mientras esté seleccionado en la sala.'})
     if target not in devices:return self.sendj(404,{'error':'Unknown device'})
     room.setdefault('offsets',{})[target]=delay;room['updatedAt']=int(time.time()*1000)
     save_multiroom(data)
     return self.sendj(200,{'ok':True,'room':room,'targetId':target,'offsetMs':delay})
   except OverflowError:return self.sendj(413,{'error':'Invalid size'})
   except (ValueError,UnicodeDecodeError):return self.sendj(400,{'error':'Malformed JSON'})
   except Exception:return self.sendj(500,{'error':'Device offset update failed'})
  if path.endswith('/multiroom/request'):
   try:
    raw=self.read_body(MULTIROOM_LIMIT)
    if not isinstance(raw,dict):return self.sendj(400,{'error':'Invalid connection request'})
    requester=str(raw.get('deviceId','')).strip()[:100];target=str(raw.get('targetId','')).strip()[:100];payload=raw.get('payload')
    if not requester or not target or requester==target or not isinstance(payload,dict) or not isinstance(payload.get('tracks'),list) or not payload.get('tracks'):return self.sendj(400,{'error':'Invalid connection request payload'})
    with LOCK:
     data=load_multiroom();room=data['room'];now=int(time.time()*1000)
     if not room.get('active') or room.get('leaderId')!=requester:return self.sendj(409,{'error':'Only the active room leader can request a device connection'})
     if requester not in room.get('participants',[]):return self.sendj(403,{'error':'Leader is not in the room'})
     target_device=data['devices'].get(target)
     if not target_device or now-int(target_device.get('lastSeen',0) or 0)>=MULTIROOM_ONLINE_MS:return self.sendj(409,{'error':'El equipo está fuera de línea; abre el reproductor en ese equipo e inténtalo de nuevo.'})
     participants=room.setdefault('participants',[])
     if target not in participants:
      if len(participants)>=40:return self.sendj(413,{'error':'Room is full'})
      participants.append(target)
     room.setdefault('participantSessions',{})[target]=str(target_device.get('sessionId',''))
     room['requestSeq']=int(room.get('requestSeq',0) or 0)+1
     request={'id':room['requestSeq'],'from':requester,'payload':payload,'issuedAt':now}
     room.setdefault('requests',{})[target]=request
     save_multiroom(data)
    return self.sendj(200,{'ok':True,'request':request,'room':room,'serverTime':now})
   except OverflowError:return self.sendj(413,{'error':'Invalid size'})
   except (ValueError,UnicodeDecodeError):return self.sendj(400,{'error':'Malformed JSON'})
   except Exception:return self.sendj(500,{'error':'Connection request failed'})
  if path.endswith('/multiroom/request-ack'):
   try:
    raw=self.read_body(65536)
    if not isinstance(raw,dict):return self.sendj(400,{'error':'Invalid request acknowledgement'})
    device_id=str(raw.get('deviceId','')).strip()[:100]
    try:request_id=int(raw.get('requestId',0))
    except (TypeError,ValueError):return self.sendj(400,{'error':'Invalid request id'})
    if not device_id or request_id<=0:return self.sendj(400,{'error':'Missing request reference'})
    with LOCK:
     data=load_multiroom();requests=data['room'].setdefault('requests',{});request=requests.get(device_id)
     if request and int(request.get('id',0) or 0)==request_id:
      requests.pop(device_id,None);save_multiroom(data);cleared=True
     else:cleared=False
    return self.sendj(200,{'ok':True,'cleared':cleared})
   except OverflowError:return self.sendj(413,{'error':'Invalid size'})
   except (ValueError,UnicodeDecodeError):return self.sendj(400,{'error':'Malformed JSON'})
   except Exception:return self.sendj(500,{'error':'Request acknowledgement failed'})
  if path.endswith('/multiroom/remote-control'):
   try:
    raw=self.read_body(MULTIROOM_LIMIT)
    if not isinstance(raw,dict):return self.sendj(400,{'error':'Invalid remote control'})
    source=str(raw.get('deviceId','')).strip()[:100];target=str(raw.get('targetId','')).strip()[:100];kind=str(raw.get('type','')).strip()[:24]
    if kind not in ('play','pause','resume','stop','next','previous','seek','repeat','shuffle','select'):return self.sendj(400,{'error':'Invalid remote action'})
    if not source or not target or source==target:return self.sendj(400,{'error':'Invalid device reference'})
    with LOCK:
     data=load_multiroom();devices=data['devices'];now=int(time.time()*1000);device=devices.get(target,{})
     if not device or now-int(device.get('lastSeen',0) or 0)>=MULTIROOM_ONLINE_MS:return self.sendj(409,{'error':'El equipo de reproducción no está conectado'})
     commands=data['remoteCommands'];previous=commands.get(target,{});seq=max(int(data['remoteCommandSeq'].get(target,0) or 0),int(previous.get('seq',0) or 0))+1
     command={'seq':seq,'type':kind,'payload':raw.get('payload',{}) if isinstance(raw.get('payload',{}),dict) else {},'issuedAt':now,'from':source,'acknowledged':False}
     commands[target]=command;data['remoteCommands']=commands;data['remoteCommandSeq'][target]=seq;save_multiroom(data);notify_multiroom(target)
    return self.sendj(200,{'ok':True,'command':command,'serverTime':now})
   except OverflowError:return self.sendj(413,{'error':'Invalid size'})
   except (ValueError,UnicodeDecodeError):return self.sendj(400,{'error':'Malformed JSON'})
   except Exception:return self.sendj(500,{'error':'Remote control write failed'})
  if path.endswith('/multiroom/command'):
   try:
    raw=self.read_body(MULTIROOM_LIMIT)
    if not isinstance(raw,dict):return self.sendj(400,{'error':'Invalid command'})
    device_id=str(raw.get('deviceId','')).strip()[:100];kind=str(raw.get('type','')).strip()[:24]
    if kind not in ('prefetch','prepare','play','pause','resume','seek','stop','sync'):return self.sendj(400,{'error':'Invalid command type'})
    payload=raw.get('payload',{})
    if not device_id or not isinstance(payload,dict):return self.sendj(400,{'error':'Invalid command payload'})
    with LOCK:
     data=load_multiroom();room=data['room']
     if not room.get('active') or room.get('leaderId')!=device_id:return self.sendj(409,{'error':'This device is not the active room leader'})
     if device_id not in room.get('participants',[]):return self.sendj(403,{'error':'Leader is not in the room'})
     transport=str(room.get('transportState','')).strip().lower()
     if kind=='sync' and transport=='stopped':
      kind='stop';payload=dict(payload);payload['state']='paused';payload['positionMs']=0
     if kind in ('play','resume'):room['transportState']='playing'
     elif kind=='pause':room['transportState']='paused'
     elif kind=='stop':room['transportState']='stopped'
     room['seq']=int(room.get('seq',0) or 0)+1;command={'seq':room['seq'],'type':kind,'payload':payload,'issuedAt':int(time.time()*1000),'deviceId':device_id};room['command']=command
     save_multiroom(data)
    return self.sendj(200,{'ok':True,'command':command})
   except OverflowError:return self.sendj(413,{'error':'Invalid size'})
   except (ValueError,UnicodeDecodeError):return self.sendj(400,{'error':'Malformed JSON'})
   except Exception:return self.sendj(500,{'error':'Command write failed'})
  if path.endswith('/play-log'):
   try:
    d=self.read_body(65536)
    fields=('eventId','key','title','artist','album','startedAt','endedAt','status','device','mode')
    if not isinstance(d,dict) or any(not isinstance(d.get(k),str) for k in fields):return self.sendj(400,{'error':'Invalid play log'})
    try:elapsed=max(0,float(d.get('elapsedSeconds',0)))
    except (TypeError,ValueError):elapsed=0
    row=[d[k][:500] for k in fields]+[round(elapsed,1)]
    with LOCK:
     fresh=not PLAY_CSV.exists()
     with PLAY_CSV.open('a',encoding='utf-8-sig',newline='') as f:
      w=csv.writer(f)
      if fresh:w.writerow(['event_id','song_key','title','artist','album','started_at','ended_at','result','device','mode','listened_seconds'])
      w.writerow(row)
    return self.sendj(200,{'ok':True})
   except OverflowError:return self.sendj(413,{'error':'Invalid size'})
   except (ValueError,UnicodeDecodeError):return self.sendj(400,{'error':'Malformed JSON'})
   except Exception:return self.sendj(500,{'error':'Play log write failed'})
  if path.endswith('/dj-training/run'):
   if dj_training is None:return self.sendj(503,{'error':'El entrenamiento del DJ no está disponible.'})
   try:
    with LOCK:data=dj_training.run_training()
    return self.sendj(200,data)
   except Exception as error:return self.sendj(500,{'error':'No se pudo entrenar al DJ: '+str(error)[:200]})
  if path.endswith('/dj-training/revision'):
   if dj_training is None:return self.sendj(503,{'error':'El entrenamiento del DJ no está disponible.'})
   try:
    raw=self.read_body(65536)
    if not isinstance(raw,dict):return self.sendj(400,{'error':'Revisión no válida'})
    key=str(raw.get('key','')).strip()[:300];action=str(raw.get('action','')).strip()
    if not key or action not in ('restore','exclude'):return self.sendj(400,{'error':'Revisión no válida'})
    if action=='exclude':
     with LOCK:
      cur=read_catalog()
      if not any(str((s or {}).get('key'))==key for s in cur['songs']):return self.sendj(404,{'error':'La canción no está en el catálogo.'})
      touched,history=apply_catalog_changes(cur,{'songs':{'set':{key:{'excludeFromTaste':True}}}}, 'dj-training')
      if touched:write_catalog(cur,history);append_history(history)
    dj_training.resolve_revision(key)
    return self.sendj(200,{'ok':True,'key':key,'action':action})
   except OverflowError:return self.sendj(413,{'error':'Invalid size'})
   except (ValueError,UnicodeDecodeError):return self.sendj(400,{'error':'Malformed JSON'})
   except Exception as error:return self.sendj(500,{'error':'No se pudo resolver la revisión: '+str(error)[:200]})
  if not path.endswith('/play'):return self.sendj(404,{'error':'Not found'})
  try:
   d=self.read_body(65536)
   if not isinstance(d,dict) or any(not isinstance(d.get(k),str) or not d[k].strip() for k in ('eventId','key')):return self.sendj(400,{'error':'Invalid play event'})
   clean={k:str(d.get(k,''))[:500] for k in ('eventId','key','title','artist','album','navidromeId','playedAt')}
   try:client_count=max(0,int(d.get('clientCount',0)))
   except (TypeError,ValueError):client_count=0
   with LOCK:
    data=json.loads(PLAY_FILE.read_text(encoding='utf-8')) if PLAY_FILE.exists() else {'counts':{},'history':[]};counts=data.setdefault('counts',{});history=data.setdefault('history',[]);duplicate=any(x.get('eventId')==clean['eventId'] for x in history)
    if not duplicate:
     counts[clean['key']]=max(int(counts.get(clean['key'],0))+1,client_count);clean['count']=counts[clean['key']];history.append(clean)
     if len(history)>PLAY_LIMIT:history=history[-PLAY_LIMIT:]
     data['history']=history;atomic_json(PLAY_FILE,data,'.plays-')
    count=max(int(counts.get(clean['key'],0)),client_count)
   self.sendj(200,{'ok':True,'count':count,'duplicate':duplicate})
  except OverflowError:return self.sendj(413,{'error':'Invalid size'})
  except (ValueError,UnicodeDecodeError):return self.sendj(400,{'error':'Malformed JSON'})
  except Exception:return self.sendj(500,{'error':'Play record failed'})
def shutdown(*_):
 flush_multiroom()
 if STORE is not None:STORE.flush()
 raise SystemExit(0)

if __name__=='__main__':
 import signal
 signal.signal(signal.SIGTERM,shutdown)
 open_store()
 threading.Thread(target=multiroom_flusher,daemon=True).start()
 if catalog_db is not None:threading.Thread(target=catalog_db.watcher,daemon=True).start()
 if dj_training is not None:threading.Thread(target=dj_training.scheduler,daemon=True).start()
 backup_catalog()
 try:CATALOG_REV=read_catalog()['rev']
 except Exception:pass
 try:
  with ThreadingHTTPServer((os.environ.get('CIMARRON_HOST','127.0.0.1'),PORT),H) as server:
   if PORT==0: print('CIMARRON_TEST_PORT='+str(server.server_port),flush=True)
   server.serve_forever()
 finally:
  flush_multiroom()
  if STORE is not None:STORE.flush()



