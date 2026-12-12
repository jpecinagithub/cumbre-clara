// Benchmark 32 casos no icónicos: Cumbre Clara (identify producción,
// geometría+alineación, sin VLM) vs ranking geo de montes-en-foto local.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const casos = JSON.parse(fs.readFileSync('benchmark-casos-no-iconicos.json', 'utf8'));
const { puntuarCandidatas } = await import('/tmp/montes-actual/geo.js');
const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const acierta = (nombre, esperada) => {
  const n = norm(nombre), e = norm(esperada);
  return n.includes(e) || e.includes(n) ||
    e.split(' ').filter(w => w.length > 3).every(w => n.includes(w));
};
const filas = [];
for (const c of casos) {
  const h = JSON.parse(execFileSync('python3',
    ['scripts/extraer-horizonte.py', `/tmp/cumbre-fotos-n/${c.id}.jpg`], { encoding: 'utf8' }));
  let nueva = null, error = null;
  try {
    const r = await fetch('https://jpecina.duckdns.org/cumbre-clara/api/identify', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: c.lat, lon: c.lon, heading: c.rumbo, fov: 75,
        aspect: h.aspecto, photoHorizon: h }),
      signal: AbortSignal.timeout(120000),
    });
    nueva = await r.json();
    if (!r.ok) throw new Error(nueva.error || r.status);
  } catch (e) { error = e.message; }
  let montesTop = null;
  if (nueva?.candidatas) {
    const candidatas = puntuarCandidatas(
      nueva.candidatas.map(p => ({ nombre: p.nombre, lat: p.lat, lon: p.lon, ele: p.ele })),
      { lat: c.lat, lon: c.lon, altitud: nueva.eleObservador }, c.rumbo, {});
    montesTop = candidatas[0]?.nombre || null;
  }
  const fila = { id: c.id, esperada: c.esperada,
    nuevaPrincipal: nueva?.principalCandidata?.nombre || null,
    nuevaConfianza: nueva?.confianza || null,
    nuevaTop3: (nueva?.candidatas || []).slice(0, 3).map(x => x.nombre),
    montesGeoTop: montesTop, error };
  fila.nuevaAcierta = acierta(fila.nuevaPrincipal, c.esperada);
  fila.nuevaTop3Acierta = fila.nuevaTop3.some(n => acierta(n, c.esperada));
  fila.montesAcierta = acierta(montesTop, c.esperada);
  filas.push(fila);
  console.log(c.id, c.esperada, '| nueva:', fila.nuevaPrincipal, fila.nuevaConfianza,
    fila.nuevaAcierta ? 'OK' : 'X', '| montes-geo:', montesTop, fila.montesAcierta ? 'OK' : 'X', error || '');
}
const resumen = { n: filas.length,
  nuevaTop1: filas.filter(f => f.nuevaAcierta).length,
  nuevaTop3: filas.filter(f => f.nuevaTop3Acierta).length,
  montesGeoTop1: filas.filter(f => f.montesAcierta).length };
fs.writeFileSync('benchmark-no-iconicos-resultados.json', JSON.stringify({ resumen, filas }, null, 2));
console.log('RESUMEN', JSON.stringify(resumen));
