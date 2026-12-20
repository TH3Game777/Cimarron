# Desarrollo e instalación de prueba

## Componentes

- App/interfaz es la aplicación web montada en /app/. El nombre de la carpeta de desarrollo no cambia la ruta de acceso.
- App/fuentes/navidrome-player contiene las partes del reproductor. Ejecuta desde App las herramientas de construcción y sincronización de versiones mencionadas en su [guía](../App/fuentes/navidrome-player/LEEME.md). El archivo generado debe coincidir byte a byte con sus partes.
- App/catalog-api contiene los módulos del catálogo, estadísticas, entrenamiento del DJ y vídeo. La fuente de mantenimiento del catálogo es SQLite. El JSON se exporta para los consumidores secundarios.
- Pruebas/interfaz utiliza una pasarela local, dos puertos de prueba y el servidor de esta distribución. Pruebas/servidor crea API y servidor de vídeo en puertos temporales.

## Datos locales

La API y el servidor de vídeo requieren CIMARRON_DATA como directorio absoluto existente fuera del código público. El servicio de vídeo también requiere CIMARRON_VIDEOS y CIMARRON_CACHE. Usa directorios de ensayo independientes. Configura CIMARRON_VIDEO_URL para que la API encuentre su servidor de vídeo. La escucha por defecto usa 127.0.0.1. Un contenedor puede usar CIMARRON_BIND=0.0.0.0 dentro de su red privada. Los ejemplos solo exponen la pasarela en el equipo local.

Para una instalación aislada nueva, copia el [catálogo ficticio](../Ejemplos/datos-ficticios/catalog.json) en un directorio de datos vacío antes del arranque. No mezcles directorios de distintas instalaciones. Reserva directorios separados para el estado de Navidrome y el catálogo de la aplicación. El script esperar-mytube.sh comprueba el marcador de biblioteca indicado por MYTUBE_MARKER y el valor obligatorio MYTUBE_EXPECTED antes de iniciar Navidrome. Los montajes de medios deben ser de solo lectura para la reproducción.

La integración de Alfred es opcional. Se configura en el panel Control de cada navegador. Los ejemplos omiten credenciales y no proporcionan acceso remoto.

## Respaldo y diagnóstico

Cada exportación escribe en un archivo temporal y reintenta la sustitución hasta seis veces ante errores de permisos. El proceso vuelve a leer y comparar el JSON. Si no puede confirmarlo, registra el error y conserva la exportación pendiente para el siguiente guardado o vaciado. Al reiniciar con SQLite poblado se vuelve a exportar. Comprueba que la revisión coincide antes de usar un JSON de respaldo. Conserva una copia consistente de SQLite mediante su API de respaldo y respalda por separado los historiales, listas y preferencias.

El canal de eventos cierra la conexión HTTP cuando se desconecta el cliente. El resto de las conexiones sigue disponible. Las pruebas de continuidad cubren las dos correcciones.

