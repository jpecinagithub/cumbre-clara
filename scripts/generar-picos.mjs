// Genera data/peaks-es.json desde Wikidata (CC0): montañas/cumbres de
// España con coordenadas y altitud. Respaldo gratuito cuando Overpass
// está saturado. Uso: node scripts/generar-picos.mjs
import fs from 'node:fs';

const consulta = `
SELECT ?item ?itemLabel ?coord ?ele WHERE {
  ?item wdt:P31/wdt:P279* wd:Q8502;
        wdt:P17 wd:Q29;
        wdt:P625 ?coord.
  OPTIONAL { ?item wdt:P2044 ?ele. }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "es,en". }
}`;
const url = 'https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(consulta);
const r = await fetch(url, {
  headers: { 'User-Agent': 'CumbreClara/1.0 (contacto: jpecina@gmail.com)', Accept: 'application/sparql-results+json' },
  signal: AbortSignal.timeout(120000),
});
if (!r.ok) throw new Error(`Wikidata HTTP ${r.status}`);
const datos = await r.json();
const picos = [];
const vistos = new Set();
for (const b of datos.results.bindings) {
  const m = /Point\(([-\d.]+) ([-\d.]+)\)/.exec(b.coord.value);
  if (!m) continue;
  const nombre = b.itemLabel.value;
  if (/^Q\d+$/.test(nombre)) continue; // sin etiqueta es/en: no sirve como nombre
  const lat = Math.round(Number(m[2]) * 1e5) / 1e5;
  const lon = Math.round(Number(m[1]) * 1e5) / 1e5;
  const ele = b.ele ? Math.round(Number(b.ele.value)) : null;
  const clave = `${nombre.toLowerCase()}|${lat}|${lon}`;
  if (vistos.has(clave)) continue;
  vistos.add(clave);
  picos.push([nombre, lat, lon, ele]);
}
picos.sort((a, b) => (b[3] ?? 0) - (a[3] ?? 0));
fs.mkdirSync('data', { recursive: true });
fs.writeFileSync('data/peaks-es.json', JSON.stringify(picos));
console.log(`${picos.length} picos guardados en data/peaks-es.json`);
