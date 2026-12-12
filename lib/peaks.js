// Cumbres con nombre desde OpenStreetMap (Overpass, ODbL, gratuito).
// Espejos públicos en paralelo: gana el primero que responde bien.
import fs from 'node:fs';
import path from 'node:path';
import { distanciaM } from './geo.js';

let respaldoCache = null;
export function picosRespaldo({ lat, lon, radioM = 62000 }, raiz = process.cwd()) {
  try {
    if (!respaldoCache) {
      respaldoCache = JSON.parse(fs.readFileSync(path.join(raiz, 'data/peaks-es.json'), 'utf8'));
    }
    return respaldoCache
      .filter(([nombre]) => !/^Q\d+$/.test(nombre))
      .map(([nombre, plat, plon, ele], i) => ({ id: `wikidata:${i}`, nombre, lat: plat, lon: plon, ele }))
      .filter(p => distanciaM({ lat, lon }, p) <= radioM);
  } catch { return []; }
}

const ESPEJOS = [
  'https://maps.vk.com/osm/tools/overpass/api/interpreter',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.osm.jp/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass.nchc.org.tw/api/interpreter',
];

export async function buscarPicos({ lat, lon, radioM = 60000 }, { fetchImpl = fetch } = {}) {
  const consulta = `[out:json][timeout:50];node["natural"~"^(peak|volcano)$"]["name"](around:${Math.round(radioM)},${lat},${lon});out body;`;
  const ronda = () => ESPEJOS.map(async espejo => {
    const r = await fetchImpl(espejo, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'CumbreClara/1.0 (reconocimiento de montanas; contacto: jpecina@gmail.com)',
      },
      body: 'data=' + encodeURIComponent(consulta),
      signal: AbortSignal.timeout(35000),
    });
    if (!r.ok) throw new Error(`Overpass HTTP ${r.status}`);
    const datos = await r.json();
    if (!datos || !Array.isArray(datos.elements)) throw new Error('Overpass sin elements');
    return datos.elements;
  });
  // Dos rondas: la saturación de Overpass suele ser transitoria y el
  // caso Matterhorn del benchmark se quedó sin datos en una sola ronda.
  let elementos;
  try {
    elementos = await Promise.any(ronda());
  } catch {
    await new Promise(r => setTimeout(r, 3000));
    elementos = await Promise.any(ronda());
  }
  const porClave = new Map();
  for (const n of elementos) {
    const nombre = n.tags?.name?.trim();
    if (!nombre || !Number.isFinite(n.lat) || !Number.isFinite(n.lon)) continue;
    const ele = n.tags?.ele ? parseFloat(String(n.tags.ele).replace(',', '.')) : null;
    const pico = {
      id: `osm:${n.id}`,
      nombre,
      lat: n.lat,
      lon: n.lon,
      ele: Number.isFinite(ele) ? ele : null,
      wikidata: n.tags?.wikidata || null,
      wikipedia: n.tags?.wikipedia || null,
    };
    const clave = `${nombre.toLowerCase()}|${n.lat.toFixed(3)}|${n.lon.toFixed(3)}`;
    const previo = porClave.get(clave);
    if (!previo || (pico.ele ?? -1) > (previo.ele ?? -1)) porClave.set(clave, pico);
  }
  return [...porClave.values()];
}
