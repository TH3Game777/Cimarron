from pathlib import Path
import os


def validar(servicio):
    """Exigir destinos locales explícitos antes de abrir archivos o iniciar servicios."""
    claves = ['CIMARRON_DATA']
    if servicio == 'video':
        claves += ['CIMARRON_VIDEOS', 'CIMARRON_CACHE']
    for clave in claves:
        valor = os.environ.get(clave, '')
        if not valor or not Path(valor).is_absolute():
            raise SystemExit('Configura una ruta absoluta en ' + clave)
        ruta = Path(valor).resolve()
        if ruta == Path(ruta.anchor) or (Path(__file__).resolve().parent.parent.parent.name == 'Público' and ruta.is_relative_to(Path(__file__).resolve().parent.parent.parent)):
            raise SystemExit('Usa una ruta fuera de Público en ' + clave)
        if clave != 'CIMARRON_CACHE' and not ruta.is_dir():
            raise SystemExit('Falta el directorio de ' + clave)
    if servicio == 'video':
        if Path(os.environ['CIMARRON_CACHE']).resolve() == Path(os.environ['CIMARRON_VIDEOS']).resolve():
            raise SystemExit('Separa la caché de la biblioteca de video')
    host = os.environ.get('CIMARRON_BIND', '127.0.0.1')
    if host not in ('127.0.0.1', '0.0.0.0'):
        raise SystemExit('Dirección de escucha no válida')
    return host

