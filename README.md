# Cimarrón 2.0

Reproductor web de música y vídeo con catálogo SQLite, DJ, edición, mando y salas. Esta distribución permite trabajar con datos ficticios. La interfaz y el catálogo se mantienen separados del servidor de música.

## Comprobar la aplicación

Ejecuta los comandos desde la carpeta que contiene este archivo. El entorno de referencia usa Python 3.11, Node.js 26 y Chromium de Playwright. Para la interfaz, instala las dependencias y Chromium si aún no están disponibles.

~~~sh
python -B App/herramientas/construir_reproductor.py --verificar
python -B -m unittest discover -s Pruebas/servidor -v
cd Pruebas/interfaz
npm ci --ignore-scripts
npx playwright install chromium
npm test
~~~

Las pruebas generan su propio catálogo en directorios temporales. Los puertos locales predeterminados de la interfaz y de su API son 18191 y 18190. Se pueden cambiar con CIMARRON_TEST_UI y CIMARRON_TEST_API. No se necesita una biblioteca real para ejecutar las pruebas.

## Desarrollar y configurar

Consulta [la guía de desarrollo](Documentaci%C3%B3n/Desarrollo.md) y los [ejemplos de configuración](Ejemplos/configuraci%C3%B3n/). Para el catálogo de ejemplo se usa un archivo de canciones ficticias sin audio real. Las pruebas de TV y celular son simulaciones en navegador.

