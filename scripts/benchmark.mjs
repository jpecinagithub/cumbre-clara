// Benchmark geométrico (cero cuota VLM): Cumbre Clara vs ranking
// geométrico de montes-en-foto (su geo.js en local, sin VLM).
// El horizonte "foto" es sintético desde el DEM con rumbo verdadero +
// ruido determinista: mide recuperación de error de brújula y ranking,
// NO la extracción de horizonte de fotos reales (eso exige las fotos W).
import fs from 'node:fs';
import { Dem } from '../lib/dem.js';
import { Db } from '../lib/db.js';
import { buscarPicos, picosRespaldo } from '../lib/peaks.js';
import { identificar, calcularSkyline, anguloSkylineEn } from '../lib/engine.js';

let puntuarActual = null;
try {
  ({ puntuarCandidatas: puntuarActual } = await import('/tmp/montes-actual/geo.js'));
} catch { console.warn('Sin clon de montes-en-foto en /tmp: solo Cumbre Clara'); }

const CASOS = [
  { id: 'R1', bloque: 'regresión', lat: 42.74747, lon: -0.58145, alt: 1627, rumbo: 15, esperada: /aspe/i },
  { id: 'R2', bloque: 'regresión', lat: 42.74181, lon: -0.58697, alt: 1558, rumbo: 18, esperada: /aspe/i },
  { id: 'R3', bloque: 'regresión', lat: 43.05085, lon: -2.79043, alt: 1232, rumbo: 133, esperada: /gorbea|gorbeiako/i },
  { id: 'R4', bloque: 'regresión', lat: 43.03485, lon: -2.65876, alt: 731, rumbo: 267, esperada: /gorbea|gorbeiako/i },
  { id: 'W2', bloque: 'icónica', lat: 28.31515, lon: -16.84762, rumbo: 103.3, esperada: /teide/i },
  { id: 'W7', bloque: 'no icónica', lat: 42.11998, lon: 1.58491, rumbo: 214.2, esperada: /mola de lord/i },
  { id: 'W8', bloque: 'no icónica', lat: 42.69249, lon: 0.97611, rumbo: 57.7, esperada: /marimanha/i },
  { id: 'L1', bloque: 'local', lat: 42.466, lon: -2.445, rumbo: 240, esperada: /san lorenzo/i },
];
const DELTAS = [-10, 0, 10];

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

function horizonteSintetico(skyline, fovH = 75, fovV = 55, pitch = 2) {
  const xs = [], ys = [], conf = [];
  for (let i = 0; i < 140; i++) {
    const x = (i + 0.5) / 140;
    const offset = Math.atan((x - 0.5) * 2 * Math.tan(fovH * Math.PI / 360)) * 180 / Math.PI;
    const ang = anguloSkylineEn(skyline, offset);
    if (ang === null) continue;
    const ruido = Math.sin(i * 12.9898) * 0.15; // determinista ±0,15°
    const rel = ang - pitch + ruido;
    const y = 0.5 - Math.tan(rel * Math.PI / 180) / (2 * Math.tan(fovV * Math.PI / 360));
    if (y < 0.02 || y > 0.98) continue;
    xs.push(x); ys.push(y); conf.push(0.9);
  }
  return { x: xs, y: ys, confianza: conf };
}

const filas = [];
for (const caso of CASOS) {
  const picos = await picosDe(caso);
  const pos = { lat: caso.lat, lon: caso.lon, altitud: caso.alt ?? null };
  const eleDem = await dem.elevacion(caso.lat, caso.lon);
  const eleObs = (caso.alt ?? eleDem ?? 0) + 1.7;
  const skylineVerdad = await calcularSkyline(dem, pos, eleObs, caso.rumbo, 75);
  const horizonte = horizonteSintetico(skylineVerdad);
  for (const delta of DELTAS) {
    const rumboEntrada = caso.rumbo + delta;
    const t0 = Date.now();
    const r = await identificar({
      dem, picos, pos, rumbo: rumboEntrada, fovHDeg: 75, aspecto: 4 / 3,
      horizonteFoto: horizonte,
    });
    const ms = Date.now() - t0;
    const topNueva = r.principalCandidata?.nombre || null;
    const posEsperada = r.candidatas.findIndex(c => caso.esperada.test(c.nombre)) + 1;
    let topActual = null, posActual = null;
    if (puntuarActual) {
      const candidatasActual = puntuarActual(
        picos.map(p => ({ nombre: p.nombre, lat: p.lat, lon: p.lon, ele: p.ele })),
        { lat: caso.lat, lon: caso.lon, altitud: eleObs }, rumboEntrada, {});
      topActual = candidatasActual[0]?.nombre || null;
      posActual = candidatasActual.findIndex(c => caso.esperada.test(c.nombre)) + 1;
    }
    filas.push({
      caso: caso.id, bloque: caso.bloque, delta,
      nuevaTop1: topNueva, nuevaAcierta: !!(topNueva && caso.esperada.test(topNueva)),
      nuevaPosEsperada: posEsperada || null, confianza: r.confianza,
      yawEstimado: r.alineacion?.yawOffsetDeg ?? null,
      errorYaw: r.alineacion ? Math.abs(r.alineacion.yawOffsetDeg + delta) : null,
      calidadAlineacion: r.alineacion?.calidad ?? null, ms,
      actualTop1: topActual, actualAcierta: !!(topActual && caso.esperada.test(topActual)),
      actualPosEsperada: posActual || null,
    });
    console.log(caso.id, `Δ${delta}`, 'nueva:', topNueva, r.confianza,
      'yawEst', r.alineacion?.yawOffsetDeg, '| actual(geo):', topActual, `| ${ms} ms`);
  }
}

const resumen = filas.reduce((acc, f) => {
  acc.n++;
  acc.nuevaTop1 += f.nuevaAcierta ? 1 : 0;
  acc.actualTop1 += f.actualAcierta ? 1 : 0;
  acc.nuevaTop3 += f.nuevaPosEsperada && f.nuevaPosEsperada <= 3 ? 1 : 0;
  acc.actualTop3 += f.actualPosEsperada && f.actualPosEsperada <= 3 ? 1 : 0;
  if (f.errorYaw !== null) acc.erroresYaw.push(f.errorYaw);
  acc.ms.push(f.ms);
  return acc;
}, { n: 0, nuevaTop1: 0, actualTop1: 0, nuevaTop3: 0, actualTop3: 0, erroresYaw: [], ms: [] });
const mediana = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
resumen.errorYawMediana = Math.round(mediana(resumen.erroresYaw) * 100) / 100;
resumen.msMediana = mediana(resumen.ms);
delete resumen.erroresYaw; delete resumen.ms;

fs.writeFileSync('benchmark-resultados.json', JSON.stringify({ resumen, filas }, null, 2));
console.log('\nRESUMEN', JSON.stringify(resumen, null, 2));
