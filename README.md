# Cimarrón 2.0

Reproductor web de música y video con catálogo local, edición de metadatos, listas sin conexión, DJ, mando y reproducción multisala. El código se distribuye como **copia de desarrollo inactiva**. Las pruebas crean su propio catálogo temporal y funcionan sin una colección musical, credenciales o Docker.

## Probar una copia limpia

Los comandos parten de la raíz del repositorio. Se han ensayado en Windows con Python 3.11, Node.js 26 y Chromium de Playwright. En sistemas que usen `python3`, sustituye el nombre del ejecutable de Python.

```sh
python -B App/herramientas/construir_reproductor.py --verificar
python -B -m unittest discover -s Pruebas/servidor -v
```

Para la interfaz, usa un puerto local 18191 libre. La instalación de paquetes y del navegador requiere acceso a sus registros si no están disponibles en la caché.

```sh
cd Pruebas
npm ci --ignore-scripts
npx playwright install chromium
npm test
```

Si Node no reconoce el certificado del registro en Windows y la cadena es de confianza para el sistema, Node 26 permite usar `NODE_USE_SYSTEM_CA=1` en esa sesión. Mantén la validación TLS habilitada.

Las 27 pruebas de servidor usan entornos temporales e incluyen bloqueos breves y persistentes al exportar el respaldo JSON. Las 19 pruebas de interfaz incluyen comparaciones visuales de escritorio y celular, edición entre dos clientes, reconexión, mando y selección de audio. Los casos de iPhone y televisor son simulaciones. La reproducción en equipos físicos y el acceso a una instalación real de Navidrome requieren comprobaciones independientes.

## Dónde trabajar

| Ruta | Contenido |
|---|---|
| [App/interfaz](App/interfaz/) | Interfaz, caché sin conexión, catálogo, clientes de reproducción y controles |
| [App/fuentes/navidrome-player](App/fuentes/navidrome-player/) | 26 partes que generan el reproductor |
| [App/catalog-api](App/catalog-api/) | API, persistencia SQLite, estadísticas, entrenamiento del DJ y video |
| [Pruebas](Pruebas/) | Pruebas sintéticas, pasarela de bucle local y referencias visuales |
| [Ejemplos](Ejemplos/) | Plantillas de Compose y Caddy con volúmenes de ejemplo |

Consulta la [guía técnica](Documentaci%C3%B3n/Desarrollo.md) antes de modificar el reproductor o preparar un despliegue. La fuente Share Tech Mono incluye su [licencia SIL OFL](App/interfaz/fuentes-letra/OFL.txt).
