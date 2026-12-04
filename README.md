# Trama Bíblica

App web de lectura y estudio bíblico en español. Incluye BES y RV1909, referencias cruzadas, búsqueda, palabras originales y concordancia Strong, notas, estudios, repasos espaciados y proyección.

El sitio se sirve directamente desde `dist/` sin compilación. Para trabajar localmente, sirve esa carpeta con un servidor HTTP. La instalación y el modo sin conexión usan un service worker y requieren HTTPS o localhost.

## Instalar en Android

Abre Trama Bíblica en Chrome. En Preferencias (Aa), toca **Instalar aplicación**. Si Chrome muestra las instrucciones del menú, usa **⋮ → Añadir a pantalla de inicio → Instalar** y confirma. La app queda disponible con su ícono en el lanzador de Android.

Las notas, estudios y repasos se guardan en el navegador. El respaldo se exporta y se restaura desde Notas y marcadores. La descarga sin conexión se inicia en Preferencias e incluye las dos traducciones, el catálogo, la letra roja y las referencias. Los datos de idiomas originales se cargan por consulta.

Véanse las [fuentes del catálogo](dist/data/fuentes.txt) y las [licencias de las tipografías](dist/assets/licenses/).
