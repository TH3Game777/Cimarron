# Partes de navidrome-player.js

El reproductor (`interfaz/navidrome-player.js`, 26 partes) se edita aquí, dividido por temas.
Cada archivo es un tramo consecutivo del mismo código (todo vive dentro de una única función que
empieza en la parte 01 y se cierra en la 15, con varios tramos numerados 14), así que las partes comparten variables y funciones.

Después de editar, ejecuta estos comandos desde la carpeta App.

    python herramientas/construir_reproductor.py
    python herramientas/sincronizar_versiones.py navidrome-player.js=AAAAMMDD-descripcion-vNN

Las pruebas de la carpeta `Pruebas` en la raíz fallan si el archivo construido no coincide con estas partes.

| Parte | Contenido |
|---|---|
| 01-estado-y-visualizador | Variables de estado del reproductor y visualizador de barras |
| 02-interfaz | `makeUI()`: crea el panel del reproductor y sus botones |
| 03-video | Videos asociados: diálogo, fuentes, clips, paso a la siguiente canción |
| 04-conexion-navidrome | Conexión a Navidrome (API Subsonic, md5, sesión guardada) |
| 05-biblioteca-y-busqueda | Álbumes, búsqueda, escaneo y listas de canciones |
| 06-progreso-y-ultima-reproduccion | Progreso escuchado, última reproducción, animación de letras, nombre del equipo |
| 07-dj-ligero | Modo DJ: selección aleatoria con historial diario |
| 08-pantalla-y-ahora-suena | Datos en pantalla, favoritos, gusto, repetir, control remoto, "ahora suena" |
| 09-letras | Letras sincronizadas (LRC), clásicas e instrumentales |
| 10-aleatorio-y-reproduccion | Mezcla equilibrada, `playTrack`, controles de iOS, scrobble |
| 11-catalogo-y-registro | Enlace con el catálogo, registro de reproducciones, índice directo, verificación de letras |
| 12-arranque-y-cola | Botones, inspector de cola y arranque |
| 13-biblioteca-listas-y-radio | Integración con la biblioteca, listas de Navidrome y radio |
| 14-multisala | Reproducción sincronizada entre equipos |
| 14-transiciones-dj | Paso entre canciones: precarga sin pausa y mezcla tipo DJ (crossfade); ajuste en Configuración (añadida 2026-11-24) |
| 14-z-iphone | iPhone/iPad: precarga de la siguiente canción en FLAC original (blob) y vigía que reanuda o pasa de canción con red lenta (añadida 2026-12-02) |
| 15-api-publica | `window.personalMusicPlayer` y eventos finales |
