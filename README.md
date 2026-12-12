# 🏔️ Cumbre Clara

**EN** — Mountain recognition by geometry, not guesswork. Take or upload a
photo; Cumbre Clara computes the DEM skyline from your GPS position,
aligns your photo's horizon against it (correcting compass error),
raycasts terrain visibility for every named peak around you and ranks
them deterministically with decomposed evidence. A free VLM can give a
second opinion, restricted to the geometric candidates, but the app is
complete without any API key. **Every resource is free**: IGN/IDEE DEM
(Spain), AWS Terrain Tiles (global), OpenStreetMap peaks (ODbL),
Wikidata fallback (CC0), your own server.

**ES** — Reconocimiento de montañas por geometría, no por adivinación.
Haz o sube una foto; Cumbre Clara calcula el skyline DEM desde tu GPS,
alinea el horizonte de tu foto contra él (corrigiendo el error de
brújula), comprueba la visibilidad por raycasting del relieve para cada
cumbre con nombre y las ordena de forma determinista con la evidencia
descompuesta. Un VLM gratuito puede dar una segunda opinión restringida
a las candidatas geométricas, pero la app está completa sin ninguna
clave. **Todo es gratuito**: MDT del IGN/IDEE (España), AWS Terrain
Tiles (global), cumbres OpenStreetMap (ODbL), respaldo Wikidata (CC0) y
tu propio servidor.

## How it decides / Cómo decide

1. Photo horizon extracted **on-device** (sky segmentation per column);
   the photo itself is not uploaded for the main analysis.
2. DEM skyline fan (0.5° steps) from the observer position.
3. Automatic alignment search over heading offset, pitch and vertical
   scale with robust loss — the Photo2Pano idea, solved classically.
4. Peak candidates from OpenStreetMap (62 km), visibility margin by DEM
   raycasting, foreground-hill penalty, centrality after alignment.
5. Deterministic score with evidence per candidate; confidence from
   score, margin over the runner-up and alignment quality. It says
   "inconclusive" instead of inventing.
6. Optional free VLM second opinion (Groq/Z.ai env keys), choosing only
   among geometric candidate IDs.
7. SQLite on the server: peak/DEM cache, identification log without
   photos, and user feedback to measure real accuracy in production.

## Run / Ejecutar

```bash
npm test          # unit + API tests
npm start         # http://127.0.0.1:3920
npm run benchmark # geometric benchmark vs montes-en-foto ranking (no VLM quota)
```

Production on Jon's Oracle (Docker + nginx duckdns): see `DEPLOY.md`.

## Data & licences / Datos y licencias

Peaks © OpenStreetMap contributors (ODbL). Terrain: MDT IGN/IDEE
(Spain) and AWS Terrain Tiles. Fallback peaks: Wikidata (CC0),
regenerable with `node scripts/generar-picos.mjs`.

By Jon Peciña · jpecina@gmail.com
