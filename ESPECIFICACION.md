# Cumbre Clara — especificación

Fecha: 12-dic-2026. Encargo de Jon: web app nueva de reconocimiento de
montañas, distinta de montes-en-foto, aprovechando al máximo las tecnologías
del deep research de ese día, **solo con recursos gratuitos**, seria y
profesional, para producción en su servidor Oracle, con informe comparativo
final contra montes-en-foto.

## Idea central (qué cambia respecto a montes-en-foto)

Montes-en-foto pide a un VLM que elija la cumbre principal de una lista
cerrada de candidatas. Funciona, pero la decisión final es de un modelo
generalista gratuito, variable entre llamadas y con cuota diaria.

Cumbre Clara invierte el orden: **la decisión es geométrica y
determinista**; el VLM, si se usa, es solo segunda opinión.

1. **Skyline sintético DEM**: desde la posición GPS se calcula el perfil
   angular del relieve en abanico (MDT fino del IGN en España, Terrain
   Tiles globales fuera; ambos gratuitos, con caché en disco).
2. **Horizonte de la foto**: el navegador extrae la línea de horizonte de
   la foto (segmentación de cielo por columnas). La foto no sale del
   móvil para el análisis principal: viaja solo el perfil numérico.
3. **Alineación automática foto↔DEM** (la idea de Photo2Pano, resuelta
   con optimización clásica): se busca el desplazamiento de rumbo
   (yaw), el cabeceo (pitch) y la escala vertical que mejor encajan el
   horizonte fotografiado con el skyline DEM. Esto corrige el error de
   brújula, que es la mayor fuente de fallo en campo.
4. **Visibilidad por raycasting DEM** para cada candidata OSM: margen
   angular real, no solo distancia/altura aparente.
5. **Ranking determinista con evidencia**: cada candidata lleva su
   puntuación descompuesta (visibilidad, altura aparente, centralidad
   tras alineación, prominencia angular sobre el skyline, distancia).
   La confianza se calibra con la calidad de alineación y la ventaja
   sobre la segunda candidata. Si no hay evidencia, dice
   «no concluyente» en vez de inventar.
6. **Etiquetas sobre la foto** en la posición (x, y) proyectada de cada
   cumbre visible, con el skyline sintético superpuesto y ajuste fino
   manual (rumbo/cabeceo) siempre disponible.
7. **Segunda opinión VLM opcional y gratuita** (Groq/Z.ai si Jon pone
   clave en el servidor): elige solo entre IDs de candidatas geométricas;
   si discrepa, la confianza baja y se muestra la discrepancia.
8. **BBDD en el Oracle** (SQLite): caché de picos OSM y teselas DEM,
   registro de identificaciones sin foto (metadatos + resultado) y
   feedback del usuario («acertó / no acertó») para medir precisión real
   en producción y alimentar el benchmark.

## Recursos: todo gratuito

- DEM: MDT IGN/IDEE (España) y AWS Terrain Tiles (global), sin clave.
- Picos: OpenStreetMap vía Overpass (ODbL), con caché propia en BBDD.
- Servidor: Oracle Always Free de Jon (Docker, puerto propio, nginx
  duckdns). Sin Vercel obligatorio; el frontend lo sirve el mismo backend.
- VLM opcional: niveles gratuitos de Groq/Z.ai con clave de Jon; la app
  funciona completa sin ninguna clave.
- Sin dependencias npm: Node ≥22 estándar. Nada que pagar ni caducar.

## Alcance v1

- Bilingüe EN/ES (EN por defecto, selector visible), responsive, PWA.
- Cámara, GPS, brújula, subida de foto con EXIF (GPS/rumbo/focal),
  ajuste manual de posición/rumbo/encuadre.
- Radio de candidatas 60 km; cono según encuadre + margen de alineación.
- Historia/contexto: enlace a Wikipedia/OSM de la cumbre, sin inventar.

## Criterios de aceptación

- Tests unitarios del motor (geo, DEM, alineación con desplazamiento
  conocido, ranking) en verde.
- Benchmark contra montes-en-foto con casos de verdad conocida y
  métricas honestas (top-1/top-3, error de rumbo, falsos seguros,
  latencia, coste = 0).
- Despliegue guiado en Oracle verificado en producción (health + una
  identificación real desde fuera) antes de darlo por terminado.
