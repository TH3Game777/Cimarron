# La copia de desarrollo no arranca con los datos de una instalación existente.
if __name__ == '__main__':
    import os
    if os.environ.get('CIMARRON_ACTIVAR_20') != '1' or not all(
        os.path.isabs(os.environ.get(k, '')) for k in ['CIMARRON_DATA', 'CIMARRON_VIDEOS', 'CIMARRON_CACHE']
    ):
        raise SystemExit('Cimarrón 2.0 inactivo. Consulta README.md para los ensayos aislados.')

from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit,parse_qs
from fractions import Fraction
import hashlib,json,mimetypes,re,subprocess,threading,os,time

ROOT=Path(os.environ.get('CIMARRON_VIDEOS','/videos')).resolve()
CATALOG=Path(os.environ.get('CIMARRON_DATA','/data'))/'catalog.json'
CACHE=Path(os.environ.get('CIMARRON_CACHE','/cache'))
CACHE_LIMIT=4*1024*1024*1024
EXTENSIONS={'.mp4','.m4v','.mkv','.webm','.mov','.avi','.mpg','.mpeg'}
INDEX=None
INDEX_BUILT_AT=0
# Si un video no está en el índice, se vuelve a recorrer la carpeta (como máximo cada INDEX_REFRESH_SECONDS),
# así los videos nuevos que copies a la unidad aparecen sin reiniciar el contenedor.
INDEX_REFRESH_SECONDS=15
INDEX_LOCK=threading.Lock()
TRANSCODE_LOCK=threading.Lock()

def catalog_clip(key,index):
 try:data=json.loads(CATALOG.read_text(encoding='utf-8'))
 except Exception:return None
 clips=(data.get('manual') or {}).get(key,[])
 if not isinstance(clips,list) or index>=len(clips):return None
 value=clips[index]
 return value if isinstance(value,dict) else {'name':str(value),'path':str(value)}

def path_parts(value):
 value=str(value or '').strip().replace('\\','/')
 value=re.sub(r'^[A-Za-z]:','',value)
 parts=[p for p in value.split('/') if p not in ('','.') ]
 if any(p=='..' for p in parts):return None
 return parts

def build_index():
 global INDEX,INDEX_BUILT_AT
 with INDEX_LOCK:
  index={}
  if ROOT.is_dir():
   for item in ROOT.rglob('*'):
    if item.is_file() and item.suffix.casefold() in EXTENSIONS:index.setdefault(item.name.casefold(),[]).append(item)
  INDEX=index;INDEX_BUILT_AT=time.time()
def resolve_file(clip):
 global INDEX
 raw=str(clip.get('path') or clip.get('name') or '')
 parts=path_parts(raw)
 if parts is None:return None,'invalid'
 root_name=ROOT.name.casefold()
 root_pos=next((i for i,p in enumerate(parts) if p.casefold()==root_name),None)
 if root_pos is not None:parts=parts[root_pos+1:]
 candidate=ROOT.joinpath(*parts) if parts else None
 if candidate is not None and candidate.is_file() and candidate.suffix.casefold() in EXTENSIONS:
  try:candidate.resolve().relative_to(ROOT)
  except ValueError:return None,'invalid'
  return candidate,'ok'
 basename=str(clip.get('name') or raw).replace('\\','/').split('/')[-1]
 if not basename:return None,'missing'
 if INDEX is None:build_index()
 matches=[m for m in INDEX.get(basename.casefold(),[]) if m.is_file()]
 if not matches and time.time()-INDEX_BUILT_AT>=INDEX_REFRESH_SECONDS:
  build_index();matches=INDEX.get(basename.casefold(),[])
 if len(matches)==1:
  try:matches[0].resolve().relative_to(ROOT)
  except ValueError:return None,'invalid'
  return matches[0],'ok'
 return None,'ambiguous' if len(matches)>1 else 'missing'

def probe_streams(path):
 result=subprocess.run(['ffprobe','-v','error','-show_entries','stream=codec_type,codec_name,width,height,r_frame_rate','-of','json',str(path)],capture_output=True,text=True,timeout=30)
 if result.returncode!=0:raise RuntimeError('No se pudieron leer los códecs del video.')
 data=json.loads(result.stdout or '{}')
 return data.get('streams') or []

def firetv_compatible(path):
 streams=probe_streams(path)
 video=next((s for s in streams if s.get('codec_type')=='video'),None)
 audio=next((s for s in streams if s.get('codec_type')=='audio'),None)
 if not video:return False
 try:fps=float(Fraction(video.get('r_frame_rate') or '0/1'))
 except Exception:fps=0
 return path.suffix.casefold()=='.mp4' and video.get('codec_name')=='h264' and (not audio or audio.get('codec_name')=='aac') and int(video.get('width') or 0)<=1920 and int(video.get('height') or 0)<=1080 and fps<=30

def prune_cache():
 CACHE.mkdir(parents=True,exist_ok=True)
 files=list(CACHE.glob('*.mp4'))
 total=sum(f.stat().st_size for f in files if f.exists())
 if total<=CACHE_LIMIT:return
 for item in sorted(files,key=lambda f:f.stat().st_atime if f.exists() else 0):
  if total<=CACHE_LIMIT*0.75:break
  try:
   size=item.stat().st_size
   item.unlink()
   total-=size
  except OSError:pass

def firetv_cache_target(source):
 stat=source.stat()
 rel=str(source.resolve().relative_to(ROOT)).casefold()
 digest=hashlib.sha256(f'{rel}|{stat.st_size}|{stat.st_mtime_ns}'.encode()).hexdigest()
 return CACHE/(digest+'.mp4')

class Handler(BaseHTTPRequestHandler):
 def handle_one_request(self):
  # Puede cerrarse un socket de espera antes de llegar la primera línea HTTP.
  self.raw_requestline = None
  try:
   return super().handle_one_request()
  except (ConnectionAbortedError, ConnectionResetError):
   if self.raw_requestline is not None:
    raise
   self.close_connection = True

 def log_message(self,*args):pass
 def do_GET(self):self.serve(False)
 def do_HEAD(self):self.serve(True)
 def fail(self,code,message,extra=None):
  body=(message+'\n').encode('utf-8')
  self.send_response(code);self.send_header('Content-Type','text/plain; charset=utf-8');self.send_header('Content-Length',str(len(body)));self.send_header('Cache-Control','no-store')
  if extra:
   for key,value in extra.items():self.send_header(key,value)
  self.end_headers()
  if self.command!='HEAD':self.wfile.write(body)
 def send_path(self,path,head):
  size=path.stat().st_size;start=0;end=size-1;code=200;requested=self.headers.get('Range','')
  if requested:
   match=re.fullmatch(r'bytes=(\d*)-(\d*)',requested.strip())
   if not match:return self.fail(416,'Invalid byte range',{'Content-Range':f'bytes */{size}'})
   left,right=match.groups()
   if left:
    start=int(left);end=int(right) if right else size-1
   elif right:
    length=int(right);start=max(0,size-length)
   if start>=size or end<start or end>=size:return self.fail(416,'Invalid byte range',{'Content-Range':f'bytes */{size}'})
   code=206
  length=end-start+1
  self.send_response(code);self.send_header('Content-Type',mimetypes.guess_type(str(path))[0] or 'application/octet-stream');self.send_header('Content-Length',str(length));self.send_header('Accept-Ranges','bytes');self.send_header('Cache-Control','no-store');self.send_header('X-Content-Type-Options','nosniff')
  if code==206:self.send_header('Content-Range',f'bytes {start}-{end}/{size}')
  self.end_headers()
  if head:return
  try:
   with path.open('rb') as file:
    file.seek(start);remaining=length
    while remaining:
     chunk=file.read(min(524288,remaining))
     if not chunk:break
     self.wfile.write(chunk);remaining-=len(chunk)
  except (BrokenPipeError,ConnectionResetError):return
 def stream_firetv(self,source,target,head):
  if head:
   self.send_response(200);self.send_header('Content-Type','video/mp4');self.send_header('Cache-Control','no-store');self.send_header('X-Content-Type-Options','nosniff');self.end_headers();return
  CACHE.mkdir(parents=True,exist_ok=True)
  with TRANSCODE_LOCK:
   if target.is_file() and target.stat().st_size>0:return self.send_path(target,False)
   prune_cache();temp=CACHE/(target.stem+'.partial.mp4')
   if temp.exists():
    try:temp.unlink()
    except OSError:pass
   command=[
    'ffmpeg','-hide_banner','-loglevel','error','-nostdin','-y','-i',str(source),
    '-map','0:v:0','-map','0:a:0?','-sn','-dn',
    '-vf',"scale='min(1280,iw)':'min(720,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
    '-r','30','-c:v','libx264','-preset','ultrafast','-tune','zerolatency','-crf','27','-maxrate','4M','-bufsize','8M',
    '-pix_fmt','yuv420p','-profile:v','main','-level','4.0','-g','60','-keyint_min','60','-sc_threshold','0',
    '-c:a','aac','-ac','2','-b:a','160k','-ar','48000',
    '-movflags','+frag_keyframe+empty_moov+default_base_moof','-frag_duration','2000000','-f','mp4','pipe:1'
   ]
   process=subprocess.Popen(command,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
   self.send_response(200);self.send_header('Content-Type','video/mp4');self.send_header('Cache-Control','no-store');self.send_header('X-Content-Type-Options','nosniff');self.send_header('Connection','close');self.end_headers();self.close_connection=True
   disconnected=False
   try:
    with temp.open('wb') as cache_file:
     while True:
      chunk=process.stdout.read(262144)
      if not chunk:break
      cache_file.write(chunk)
      if not disconnected:
       try:self.wfile.write(chunk);self.wfile.flush()
       except (BrokenPipeError,ConnectionResetError):disconnected=True
    detail=process.stderr.read().decode('utf-8','replace')[-1000:];code=process.wait()
    if code==0 and temp.is_file() and temp.stat().st_size>0:
     os.replace(temp,target);prune_cache()
    elif temp.exists():temp.unlink()
   except Exception:
    try:process.kill()
    except Exception:pass
    if temp.exists():
     try:temp.unlink()
     except OSError:pass
   finally:
    if process.poll() is None:
     try:process.terminate()
     except Exception:pass
 def serve(self,head):
  if urlsplit(self.path).path!='/video':return self.fail(404,'Not found')
  qs=parse_qs(urlsplit(self.path).query);key=qs.get('key',[''])[0]
  try:index=int(qs.get('index',[''])[0])
  except (TypeError,ValueError):return self.fail(400,'Invalid video index')
  if not key or index<0:return self.fail(400,'Invalid video reference')
  clip=catalog_clip(key,index)
  if clip is None:return self.fail(404,'Video association not found')
  path,status=resolve_file(clip)
  if path is None:return self.fail(409 if status=='ambiguous' else 404,'Video file is missing or ambiguous')
  if qs.get('compat',[''])[0]=='firetv':
   try:
    if not firetv_compatible(path):
     target=firetv_cache_target(path)
     if not target.is_file() or target.stat().st_size<=0:return self.stream_firetv(path,target,head)
     path=target
   except Exception:return self.fail(415,'No se pudo preparar una version compatible para Fire TV.')
  return self.send_path(path,head)

if __name__ == '__main__':
    ThreadingHTTPServer((os.environ.get('CIMARRON_HOST','127.0.0.1'), int(os.environ.get('CIMARRON_VIDEO_PORT','4535'))),Handler).serve_forever()
