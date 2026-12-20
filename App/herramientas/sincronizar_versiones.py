"""Sincroniza las versiones ?v= del service worker con las de index.html.

Uso:  python herramientas/sincronizar_versiones.py [archivo.js=nueva-version ...]

- Con argumentos, primero cambia en index.html la versión de esos archivos
  (ej.: multiroom-player.js=20261123-idle-poll-v64).
- Luego reescribe en offline-sw.js cada entrada de SHELL con la misma versión que usa
  index.html y renueva el nombre de CACHE para que los navegadores descarguen lo nuevo.
"""
import re, sys, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / 'interfaz'
INDEX, SW = ROOT / 'index.html', ROOT / 'offline-sw.js'

def read(p):
    raw = p.read_bytes(); return raw.decode('utf-8'), b'\r\n' in raw

def write(p, text, crlf):
    text = text.replace('\r\n', '\n')
    p.write_bytes((text.replace('\n', '\r\n') if crlf else text).encode('utf-8'))

index, index_crlf = read(INDEX)
for arg in sys.argv[1:]:
    name, version = arg.split('=', 1)
    index, n = re.subn(r'(\./' + re.escape(name) + r'\?v=)[^"\']+', lambda m: m.group(1) + version, index)
    if not n: sys.exit('No encontré ' + name + ' en index.html')
write(INDEX, index, index_crlf)

versions = dict(re.findall(r'\./([\w.%-]+)\?v=([^"\'&]+)', index))
sw, sw_crlf = read(SW)
def fix(m):
    name = m.group(1)
    return "'./" + name + ('?v=' + versions[name] if name in versions else (m.group(2) or '')) + "'"
shell = re.search(r'var SHELL\s*=\s*\[(.*?)\];', sw, re.S)
new_shell = re.sub(r"'\./([\w.%-]+)(\?v=[^']*)?'", fix, shell.group(1))
listed = set(re.findall(r"'\./([\w.%-]+)", new_shell))
missing = [n for n in versions if n not in listed and (n.endswith('.js') or n.endswith('.css'))]
if missing:
    new_shell = new_shell.rstrip().rstrip(',') + ',\n  ' + ','.join("'./" + n + '?v=' + versions[n] + "'" for n in missing) + '\n'
sw = sw[:shell.start(1)] + new_shell + sw[shell.end(1):]
stamp = datetime.datetime.now().strftime('%Y%m%d-%H%M%S')
sw = re.sub(r"var CACHE\s*=\s*'[^']*'", "var CACHE='cimarron-shell-" + stamp + "'", sw)
write(SW, sw, sw_crlf)
print('service worker sincronizado:', len(versions), 'versiones; CACHE =', 'cimarron-shell-' + stamp)
