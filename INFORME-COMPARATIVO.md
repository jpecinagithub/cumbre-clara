# Informe comparativo: Cumbre Clara vs montes-en-foto

Fecha: 12-dic-2026. Todo con recursos gratuitos. Cero cuota VLM gastada
en esta comparación (ver §5 para lo que falta y por qué).

## 1. Qué es cada una

**montes-en-foto** (actual, Vercel): candidatas OSM 60 km + puntuación
geométrica + visibilidad DEM + horizonte sintético cada 4° + foto
anotada, y **la decisión final la toma un VLM gratuito** (Groq→Z.ai→AI
Gateway, segunda opinión AI Horde, desempate 2-1) eligiendo de una
lista cerrada. Sin BBDD; no guarda fotos ni ubicaciones.

**Cumbre Clara** (nueva, backend Oracle + SQLite): skyline DEM denso
(0,5°), **alineación automática foto-horizonte** que estima y corrige el
error de brújula (yaw/pitch/escala, pérdida robusta), visibilidad por
raycasting DEM, **ranking determinista con evidencia descompuesta**,
confianza calibrada con abstención, etiquetas proyectadas (x, y) sobre
la foto, caché DEM/picos en BBDD, registro sin foto y feedback de
acierto. El VLM gratuito es solo desempate opcional entre IDs
geométricos; sin claves la app funciona completa. La foto no sale del
dispositivo en el análisis principal (viaja solo su perfil de
horizonte).

## 2. Benchmark ejecutado (geométrico, cero cuota)

8 casos con verdad conocida (R1–R4 regresión Aspe/Gorbea del pack 4,
W2 Teide, W7 Mola de Lord, W8 Tuc de Marimanha, L1 Logroño→San
Lorenzo) × error de brújula inyectado Δ ∈ {−10°, 0°, +10°} = 24
observaciones. Horizonte «foto» sintético desde el DEM con ruido
determinista ±0,15°: mide recuperación de rumbo y ranking, **no** la
extracción de horizonte de fotos reales. Comparador: ranking geométrico
de montes-en-foto ejecutando su `geo.js` en local (sin su VLM).
Reproducible con `npm run benchmark`.

| Métrica | Cumbre Clara | montes-en-foto (solo geo) |
|---|---|---|
| Top-1 principal | **9/24** | **11/24** |
| Top-3 (esperada en el ranking) | 18/24 | 18/24 |
| Error de rumbo tras alineación (mediana) | **0,05°** | no estima rumbo |
| Falsos «seguro» | **0** (ningún «seguro» emitido) | confianza la declara el VLM (no medido sin cuota) |
| Latencia mediana (caché caliente) | 88 ms | ranking local instantáneo; con VLM, segundos–~1 min (Horde) |
| Coste / cuota por identificación | 0 €, sin cuota | 0 €, ~1–3 llamadas VLM gratuitas con cuota diaria |
| Reproducibilidad | determinista | VLM temperature 0,2, depende del proveedor |

Por caso (Δ=0): ambas aciertan W7/W8; montes-geo acierta R3/R4
(Gorbea) y falla R1/R2 (Llena d'a Garganta por Aspe), W2 y L1;
Cumbre Clara acierta L1 (San Lorenzo, donde montes-geo pone Serradero)
y falla R1–R4 y W2. Con Δ=±10° el top-1 de Cumbre Clara no se degrada
(la alineación recupera el rumbo); el de montes-geo tampoco en estos
casos, pero sus etiquetas x quedan desplazadas 10° sin corrección.

## 3. Lectura honesta

- **La geometría sola no gana en top-1.** En R1/R3 la cumbre esperada no
  es la más centrada ni la de mayor altura aparente (Llena/Aldamin
  mandan geométricamente; Aspe/Gorbea mandan en la foto por silueta y
  macizo). Ahí el VLM de montes-en-foto aporta de verdad.
- **Donde Cumbre Clara sí gana ya:** corrección de brújula medida
  (0,05° mediana en sintético), etiquetas en su sitio tras alinear,
  cero falsos seguros por calibración estricta (a costa de abstenerse:
  ningún «seguro» en 24), determinismo, latencia sin cuota y
  funcionamiento completo sin claves.
- **W2 Teide** falla en ambas por visibilidad DEM: el relieve
  intermedio tapa la cumbre según el MDT (margen −9,9°). Caso a revisar
  con la foto real y altitud EXIF.
- La primera versión del ranking dio 6/24 con 12 falsos seguros; los
  pesos actuales y el umbral de «seguro» salen de este benchmark, así
  que estos 8 casos ya son calibración, no test imparcial.

## 4. Diseño final recomendado (lo construido)

Geometría + alineación como fuente de verdad y etiquetas; **VLM
gratuito como desempate** cuando la confianza no es «seguro» (la
mayoría de casos reales), eligiendo solo entre IDs geométricos con las
etiquetas ya corregidas por alineación. Eso conserva la ventaja de
silueta del VLM sin heredar su error de rumbo ni su confianza sin
calibrar, y si la cuota se agota la app degrada a «probable/no
concluyente» con candidatas auditables en vez de caerse.

## 5. Lo que falta para afirmar «mejores resultados» con números

1. Fotos reales W1–W11 de Wikimedia (descargar, verificar licencia
   exacta, extraer horizonte real y medir error de alineación contra
   rumbo declarado en W10/W11).
2. Comparación completa contra montes-en-foto **con su VLM**: ~11–23
   llamadas a su API pública dentro de sus límites (15/h, 40/día).
   No ejecutada: gasta cuota gratuita de Jon y requiere su aprobación.
3. Desempate VLM de Cumbre Clara con las claves gratuitas de Jon en el
   Oracle, sobre los mismos casos.
4. Ampliar a 30+ casos no icónicos antes de vender porcentajes.

## 6. Producción

Docker en el Oracle (`127.0.0.1:3920`, volumen `data/` con SQLite y
caché DEM), ruta nginx `jpecina.duckdns.org/cumbre-clara/`, despliegue
guiado en `DEPLOY.md`. Pendiente de ejecutar con Jon y verificar en
producción: hasta entonces no está «terminada» según su definición.

## Benchmark app completa vs app completa (2026-12-12, fotos reales)

9 fotos reales de Wikimedia Commons (W1-W11 del diseño de benchmark),
cada app completa con su VLM gratuito, cuota aprobada por el propietario.
Cumbre Clara vía su API pública en Oracle (horizonte real extraído +
desempate VLM Groq cuando la geometría no da «seguro»); montes-en-foto
vía su API pública con candidatas de su propio geo.js (sin foto anotada
ni imagen de horizonte: diferencia de protocolo declarada).

| Caso | Esperada | Cumbre Clara | montes-en-foto |
|---|---|---|---|
| W1 Teide | Teide | Teide (probable) ✓ | Teide (seguro) ✓ |
| W2 Teide | Teide | Teide (VLM rescató; geo: Risco Verde) ✓ | Teide (seguro) ✓ |
| W4 Matterhorn | Matterhorn | error: Overpass saturado, sin respaldo fuera de España ✗ | error: sin candidatas ✗ |
| W5 Mont Blanc | Mont Blanc | Mont Blanc (VLM rescató) ✓ | Mont Blanc (seguro) ✓ |
| W6 Mont Blanc | Mont Blanc | Mont Blanc (VLM rescató) ✓ | error: sin candidatas ✗ |
| W7 Mola de Lord | Mola de Lord | Mola de Lord (probable) ✓ | Mola de Lord (seguro) ✓ |
| W8 Marimanha | Tuc de Marimanha | Tuc de Marimanha ✓ | Tuc de Marimanha (seguro) ✓ |
| W10 Aldamin | Aldamin | Zanburu (no concluyente) ✗ | Sollube (seguro) ✗ falso seguro |
| W11 Gorbea | Gorbea | Gorbeiako gurutzea (probable) ✓ | Gorbeiako gurutzea (seguro) ✓ |

**Marcador top-1: Cumbre Clara 7/9 · montes-en-foto 6/9.**
Sin contar errores de infraestructura (W4 ambas, W6 montes):
Cumbre Clara 7/8, montes-en-foto 6/7.
El desempate VLM rescató 3 casos donde la geometría sola fallaba
(W2, W5, W6), confirmando el diseño híbrido. Falsos «seguro»:
Cumbre Clara 0, montes-en-foto 1 (W10). Latencia mediana por caso
completo: ~19 s Cumbre Clara, ~26 s montes-en-foto (incluye VLM).
Muestra pequeña e icónica: no extrapolar porcentajes; hacen falta
30+ casos no icónicos para una afirmación fina.

## Benchmark ampliado no icónico (2026-12-12, 32 casos reales)

32 fotos de Wikimedia Commons de cumbres españolas no icónicas con
coordenadas de cámara verificadas (casos en
`benchmark-casos-no-iconicos.json`). Cumbre Clara: identify en
producción con horizonte real, geometría+alineación, sin VLM.
montes-en-foto: su ranking geo.js sobre las mismas candidatas.
Rumbo = azimut calculado observador->cumbre (la ficha rara vez da
rumbo de cámara), así que mide ranking con rumbo perfecto, no brújula.

**Top-1: Cumbre Clara 23/32 · montes-geo 22/32. Top-3 Cumbre Clara: 29/32.**
Fallos compartidos (6): Monte Faro, Monte Pindo, Monte Xiabre,
Peña Montañesa, Peñas del Chache, Cerro Masatrigo — macizos donde el
nodo OSM de la cumbre esperada no es el dominante geométrico.
Solo Cumbre Clara falla: Peña Amaya, Puig Major. Solo montes-geo
falla: Peña Isasa, Peña Ubiña, Puig d'en Cama. Cerro Mencal: ambas
mal con elecciones distintas. Ningún falso «seguro» de Cumbre Clara
en los 9 fallos (probable/no concluyente).
Pendiente: pasada con VLM de ambas apps (32 llamadas; montes-en-foto
limita 15/h, requiere dos tandas).
