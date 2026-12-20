"""Construye interfaz/navidrome-player.js uniendo sus partes de fuentes/navidrome-player/.

Uso:
  python herramientas/construir_reproductor.py             une las partes y escribe el archivo
  python herramientas/construir_reproductor.py --verificar solo comprueba que esté al día

El reproductor se edita en las partes (cada una es un tramo del mismo archivo, en orden por su
número). El navegador sigue cargando un único navidrome-player.js, así que el comportamiento no
cambia. Después de construir, sube su versión ?v= con sincronizar_versiones.py.
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PARTS = ROOT / 'fuentes' / 'navidrome-player'
TARGET = ROOT / 'interfaz' / 'navidrome-player.js'


def build():
    parts = sorted(PARTS.glob('[0-9][0-9]-*.js'))
    if not parts:
        sys.exit('No encontré partes en ' + str(PARTS))
    return b''.join(p.read_bytes() for p in parts)


if __name__ == '__main__':
    data = build()
    current = TARGET.read_bytes() if TARGET.exists() else b''
    if '--verificar' in sys.argv:
        if data != current:
            sys.exit('navidrome-player.js no coincide con sus partes: ejecuta construir_reproductor.py')
        print('navidrome-player.js está al día con sus partes.')
    elif data == current:
        print('Sin cambios.')
    else:
        TARGET.write_bytes(data)
        print('navidrome-player.js reconstruido (' + str(len(data)) + ' bytes).')
