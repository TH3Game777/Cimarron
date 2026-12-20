# Guía de desarrollo

## Reconstruir la interfaz

Edita las partes en `App/fuentes/navidrome-player`. Hay varios archivos con prefijo 14. El orden completo del nombre determina la concatenación. Conserva sus finales de línea. Desde la raíz del repositorio, reconstruye y comprueba el resultado.

```sh
python App/herramientas/construir_reproductor.py
python App/herramientas/construir_reproductor.py --verificar
```

Cuando cambie un recurso de la interfaz, asigna una versión nueva, por ejemplo con `python App/herramientas/sincronizar_versiones.py navidrome-player.js=ejemplo-v2`. Revisa juntos el cambio en el índice y la caché del service worker. El [procedimiento de pruebas](../README.md) verifica la correspondencia entre archivos y partes.

## Separación del estado

La interfaz abre `/app/` y usa `/api/` para el catálogo. Si no hay respuesta del servidor, la muestra estática es un catálogo vacío. El rótulo instrumental usa texto neutro. El panel de Alfred queda sin dirección predeterminada. Las conexiones y permisos de una instalación se configuran por separado.

Los programas del servidor requieren habilitación explícita mediante `CIMARRON_ACTIVAR_20` y una ruta absoluta `CIMARRON_DATA`. Video requiere además `CIMARRON_VIDEOS` y `CIMARRON_CACHE`. Los ensayos establecen estos valores únicamente en sus procesos hijos. La API de las pruebas de interfaz escucha en un puerto dinámico de 127.0.0.1. Reserva 18191 para la pasarela de Playwright y evita dos ejecuciones simultáneas de la interfaz.

El mando puede delegar la salida en otro equipo. La selección de MP3 para TVSnes se comprueba por separado de la selección de audio en otras pantallas. Las pruebas de formato inspeccionan las solicitudes al servidor simulado. El video de prueba contiene bytes sintéticos. No se necesita transcodificar archivos de la biblioteca.

## Revisar la arquitectura sin ponerla en servicio

Desde la raíz se puede validar la sintaxis sin levantar contenedores.

```sh
docker compose -f Ejemplos/compose.ejemplo.yaml config --quiet
docker compose -f Ejemplos/compose.ejemplo.yaml -f Ejemplos/compose.https.ejemplo.yaml config --quiet
```

La plantilla reúne la API, el servidor de video, Navidrome y Caddy en una red de ejemplo. Los puertos publicados solo escuchan en el bucle local. La carpeta de código se monta en lectura y los volúmenes de datos son independientes. El vigilante de Navidrome requiere un valor de referencia externo para el marcador de disponibilidad. El complemento HTTPS requiere dominio y credencial propios, ausentes de este repositorio.

Mantén catálogos, historiales, credenciales, perfiles, exportaciones y medios fuera del árbol Git. No apuntes un ensayo a los datos de otra instancia. Antes de un cambio operativo hay que definir quién escribe el estado, cómo se verifica la recuperación y cómo se vuelve a la instalación anterior.
