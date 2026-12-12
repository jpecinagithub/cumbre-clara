// Benchmark app completa vs app completa con fotos reales de Wikimedia.
// - Cumbre Clara: API pública (Oracle) identify con horizonte real +
//   desempate VLM si el servidor lo tiene configurado.
// - montes-en-foto: su API pública /api/identificar con la foto y las
//   candidatas de su propio ranking geo.js (visibilidad con nuestro DEM;
//   sin foto anotada ni imagen de horizonte: diferencia de protocolo
//   declarada en el informe).
// Uso: node scripts/benchmark-completo.mjs [urlBaseCumbreClara]
// Gasta cuota VLM gratuita de montes-en-foto: 1 llamada por caso.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { Dem } from '../lib/dem.js';
import { Db } from '../lib/db.js';
import { buscarPicos, picosRespaldo } from '../lib/peaks.js';
import { visibilidadPico } from '../lib/engine.js';

const BASE_NUEVA = process.argv[2] || 'https://jpecina.duckdns.org/cumbre-clara';
const CASOS = [
  { id: 'W1', lat: 28.31524, lon: -16.76755, alt: 1371, rumbo: 111.3, esperada: /teide/i },
  { id: 'W2', lat: 28.31515, lon: -16.84762, rumbo: 103.3, esperada: /teide/i },
  { id: 'W4', lat: 46.01470, lon: 7.74249, rumbo: 236.7, esperada: /matterhorn|cervino/i },
  { id: 'W5', lat: 45.95606, lon: 6.85443, alt: 2434, rumbo: 176.6, esperada: /mont blanc|monte bianco/i },
  { id: 'W6', lat: 45.98146, lon: 6.89254, rumbo: 187.4, esperada: /mont blanc|monte bianco/i },
  { id: 'W7', lat: 42.11998, lon: 1.58491, rumbo: 214.2, esperada: /mola de lord/i },
  { id: 'W8', lat: 42.69249, lon: 0.97611, rumbo: 57.7, esperada: /marimanha/i },
  { id: 'W10', lat: 43.03189, lon: -2.77536, rumbo: 0, esperada: /aldamin/i },
  { id: 'W11', lat: 43.03172, lon: -2.77515, rumbo: 292.5, esperada: /gorbea|gorbeiako/i },
];

const { puntuarCandidatas } = await import('/tmp/montes-actual/geo.js');
const dem = new Dem({});
const db = new Db('data/cumbre-clara.db');

async function picosDe(caso) {
  const clave = `${(Math.round(caso.lat / 0.05) * 0.05).toFixed(2)},${(Math.round(caso.lon / 0.05) * 0.05).toFixed(2)}`;
  const cache = db.picosCache(clave);
  if (cache) return cache;
  try {
    const picos = await buscarPicos({ lat: caso.lat, lon: caso.lon, radioM: 62000 });
    db.guardarPicos(clave, picos);
    return picos;
  } catch {
    return picosRespaldo({ lat: caso.lat, lon: caso.lon, radioM: 62000 });
  }
}

const filas = [];
for (const caso of CASOS) {
  const fotoRuta = `/tmp/cumbre-fotos/${caso.id}.jpg`;
  const horizonte = JSON.parse(execFileSync('python3',
    ['scripts/extraer-horizonte.py', fotoRuta], { encoding: 'utf8' }));
  const fotoDataUrl = 'data:image/jpeg;base64,' +
    fs.readFileSync(fotoRuta).toString('base64');

  // --- Cumbre Clara (app completa vía su API pública) ---
  let nueva = null, nuevaError = null;
  const t0 = Date.now();
  try {
    const r = await fetch(`${BASE_NUEVA}/api/identify`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: caso.lat, lon: caso.lon, alt: caso.alt ?? null,
        heading: caso.rumbo, fov: 75, aspect: horizonte.aspecto,
        photoHorizon: horizonte }),
      signal: AbortSignal.timeout(120000),
    });
    nueva = await r.json();
    if (!r.ok) throw new Error(nueva.error || `HTTP ${r.status}`);
    if (nueva.confianza !== 'seguro') {
      const r2 = await fetch(`${BASE_NUEVA}/api/second-opinion`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ foto: fotoDataUrl, candidatas: nueva.candidatas.slice(0, 12) }),
        signal: AbortSignal.timeout(120000),
      });
      const segunda = await r2.json().catch(() => ({}));
      nueva.segundaOpinion = r2.ok ? segunda : { error: segunda.error || r2.status };
    }
  } catch (e) { nuevaError = e.message; }
  const msNueva = Date.now() - t0;

  // --- montes-en-foto (app completa vía su API pública) ---
  let actual = null, actualError = null;
  const t1 = Date.now();
  try {
    const picos = await picosDe(caso);
    const eleDem = await dem.elevacion(caso.lat, caso.lon);
    const eleObs = (caso.alt ?? eleDem ?? 0) + 1.7;
    const candidatas = puntuarCandidatas(
      picos.map(p => ({ nombre: p.nombre, lat: p.lat, lon: p.lon, ele: p.ele })),
      { lat: caso.lat, lon: caso.lon, altitud: eleObs }, caso.rumbo, {});
    for (const c of candidatas) {
      const pico = picos.find(p => p.nombre === c.nombre);
      if (pico) {
        const vis = await visibilidadPico(dem, { lat: caso.lat, lon: caso.lon }, eleObs, pico);
        c.visibleRelieve = vis.visible;
      }
    }
    const r = await fetch('https://montes-en-foto.vercel.app/api/identificar', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        foto: fotoDataUrl,
        posicion: { lat: caso.lat, lon: caso.lon, altitud: caso.alt ?? eleDem },
        rumbo: caso.rumbo, candidatas,
      }),
      signal: AbortSignal.timeout(180000),
    });
    actual = await r.json();
    if (!r.ok) throw new Error(actual.mensaje || actual.error || `HTTP ${r.status}`);
  } catch (e) { actualError = e.message; }
  const msActual = Date.now() - t1;

  const principalNueva = nueva?.segundaOpinion?.nombre || nueva?.principal || null;
  const fila = {
    caso: caso.id,
    nuevaPrincipal: principalNueva,
    nuevaGeoPrincipal: nueva?.principalCandidata?.nombre || null,
    nuevaConfianza: nueva?.confianza || null,
    nuevaSegunda: nueva?.segundaOpinion || null,
    nuevaAlineacion: nueva?.alineacion || null,
    nuevaAcierta: !!(principalNueva && caso.esperada.test(principalNueva)),
    nuevaError, msNueva,
    actualPrincipal: actual?.principal || null,
    actualConfianza: actual?.confianza || null,
    actualModelo: actual?.modelo || null,
    actualAcierta: !!(actual?.principal && caso.esperada.test(actual.principal)),
    actualError, msActual,
  };
  filas.push(fila);
  console.log(caso.id, '| nueva:', fila.nuevaPrincipal, fila.nuevaConfianza,
    fila.nuevaError || '', `(${msNueva} ms)`,
    '| actual:', fila.actualPrincipal, fila.actualConfianza,
    fila.actualModelo || '', fila.actualError || '', `(${msActual} ms)`);
}

const resumen = {
  n: filas.length,
  nuevaTop1: filas.filter(f => f.nuevaAcierta).length,
  actualTop1: filas.filter(f => f.actualAcierta).length,
};
fs.writeFileSync('benchmark-completo-resultados.json',
  JSON.stringify({ resumen, filas }, null, 2));
console.log('\nRESUMEN', JSON.stringify(resumen));
