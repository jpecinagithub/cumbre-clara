// Motor de identificación geométrica: skyline DEM, alineación
// foto-horizonte, visibilidad por raycasting y ranking con evidencia.
import {
  distanciaM, rumboDeg, diferenciaAngular, destino,
  anguloElevacionDeg, xEnFoto, yEnFoto, fovVertical,
} from './geo.js';

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const mediana = arr => {
  const s = [...arr].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};

// Distancias de muestreo geométricas: fino cerca, grueso lejos.
export function distanciasMuestreo(maxM) {
  const salida = [];
  let d = 120;
  while (d < maxM) { salida.push(d); d *= 1.22; }
  salida.push(maxM);
  return salida;
}

export async function calcularSkyline(dem, pos, eleObs, rumbo, fovHDeg, margenDeg = 16) {
  const paso = 0.5;
  const offsets = [];
  for (let o = -fovHDeg / 2 - margenDeg; o <= fovHDeg / 2 + margenDeg + 1e-9; o += paso) {
    offsets.push(Math.round(o * 100) / 100);
  }
  const distancias = distanciasMuestreo(65000);
  const puntos = [];
  for (const o of offsets) {
    for (const d of distancias) puntos.push(destino(pos, rumbo + o, d));
  }
  const elevaciones = await dem.elevaciones(puntos);
  const angulos = [], distanciasMax = [];
  offsets.forEach((o, i) => {
    let mejor = -90, mejorD = null;
    distancias.forEach((d, j) => {
      const h = elevaciones[i * distancias.length + j];
      if (!Number.isFinite(h)) return;
      const a = anguloElevacionDeg(h, eleObs, d);
      if (a !== null && a > mejor) { mejor = a; mejorD = d; }
    });
    angulos.push(mejor === -90 ? null : Math.round(mejor * 1000) / 1000);
    distanciasMax.push(mejorD);
  });
  return { offsets, angulos, distanciasMax };
}

export function anguloSkylineEn(skyline, offsetDeg) {
  const { offsets, angulos } = skyline;
  if (offsetDeg < offsets[0] || offsetDeg > offsets[offsets.length - 1]) return null;
  const paso = offsets[1] - offsets[0];
  const idx = (offsetDeg - offsets[0]) / paso;
  const i = Math.floor(idx), f = idx - i;
  const a = angulos[i], b = angulos[Math.min(i + 1, angulos.length - 1)];
  if (a === null || b === null) return a ?? b;
  return a + (b - a) * f;
}

// Alineación foto-horizonte contra skyline DEM: busca desplazamiento de
// rumbo (error de brújula), cabeceo y escala vertical. Pérdida robusta
// (Huber) para que árboles/edificios en primer plano no arrastren el ajuste.
export function alinearHorizonte(horizonteFoto, skyline, fovHDeg, fovVDeg) {
  if (!horizonteFoto?.x?.length || !skyline) return null;
  const columnas = [];
  for (let i = 0; i < horizonteFoto.x.length; i++) {
    const x = horizonteFoto.x[i], y = horizonteFoto.y[i];
    const conf = horizonteFoto.confianza?.[i] ?? 1;
    if (!Number.isFinite(x) || !Number.isFinite(y) || conf < 0.25) continue;
    const offset = Math.atan((x - 0.5) * 2 * Math.tan(fovHDeg * Math.PI / 360)) * 180 / Math.PI;
    const rel = Math.atan((0.5 - y) * 2 * Math.tan(fovVDeg * Math.PI / 360)) * 180 / Math.PI;
    columnas.push({ offset, rel, conf });
  }
  if (columnas.length < 12) return null;

  const evaluar = (yaw, escala) => {
    const residuosBase = [], pesos = [];
    for (const c of columnas) {
      const dem = anguloSkylineEn(skyline, c.offset + yaw);
      if (dem === null) continue;
      residuosBase.push(dem - escala * c.rel);
      pesos.push(c.conf);
    }
    if (residuosBase.length < 12) return null;
    const pitch = mediana(residuosBase);
    let perdida = 0, sumaPesos = 0, sumaCuad = 0;
    residuosBase.forEach((r, i) => {
      const e = r - pitch, w = pesos[i];
      const ae = Math.abs(e);
      perdida += w * (ae <= 1 ? e * e : 2 * ae - 1);
      sumaCuad += w * e * e;
      sumaPesos += w;
    });
    return { yaw, escala, pitch, perdida: perdida / sumaPesos, rmse: Math.sqrt(sumaCuad / sumaPesos) };
  };

  let mejor = null;
  for (let yaw = -14; yaw <= 14; yaw += 0.5) {
    for (let escala = 0.75; escala <= 1.301; escala += 0.05) {
      const r = evaluar(yaw, escala);
      if (r && (!mejor || r.perdida < mejor.perdida)) mejor = r;
    }
  }
  if (!mejor) return null;
  const yaw0 = mejor.yaw, escala0 = mejor.escala;
  for (let yaw = yaw0 - 0.5; yaw <= yaw0 + 0.5; yaw += 0.05) {
    for (let escala = escala0 - 0.05; escala <= escala0 + 0.05; escala += 0.01) {
      const r = evaluar(yaw, escala);
      if (r && r.perdida < mejor.perdida) mejor = r;
    }
  }
  const calidad = clamp(Math.exp(-mejor.rmse / 1.6), 0, 1);
  return {
    yawOffsetDeg: Math.round(mejor.yaw * 100) / 100,
    pitchDeg: Math.round(mejor.pitch * 100) / 100,
    escalaVertical: Math.round(mejor.escala * 1000) / 1000,
    rmseDeg: Math.round(mejor.rmse * 1000) / 1000,
    calidad: Math.round(calidad * 1000) / 1000,
    columnas: columnas.length,
  };
}

export async function visibilidadPico(dem, pos, eleObs, pico) {
  const total = distanciaM(pos, pico);
  if (!Number.isFinite(pico.ele) || total <= 0) return { visible: null, margenDeg: null };
  const distancias = distanciasMuestreo(total).filter(d => d > 250 && total - d > 250);
  const rumbo = rumboDeg(pos, pico);
  const puntos = distancias.map(d => destino(pos, rumbo, d));
  const elevaciones = puntos.length ? await dem.elevaciones(puntos) : [];
  const angCumbre = anguloElevacionDeg(pico.ele, eleObs, total);
  let maxIntermedio = -90;
  distancias.forEach((d, i) => {
    const h = elevaciones[i];
    if (!Number.isFinite(h)) return;
    const a = anguloElevacionDeg(h, eleObs, d);
    if (a !== null) maxIntermedio = Math.max(maxIntermedio, a);
  });
  const margen = maxIntermedio === -90 ? 99 : angCumbre - maxIntermedio;
  const aparente = angCumbre;
  const cercanaYTorre = total <= 5000 && aparente >= 10;
  const relieveDudoso = cercanaYTorre && margen <= -0.3 &&
    margen > (aparente >= 15 ? -8 : -3);
  return {
    visible: margen > -0.3 || relieveDudoso,
    margenDeg: Math.round(margen * 100) / 100,
    relieveDudoso,
  };
}

function puntuar(c, ctx) {
  let vis = c.visibilidad.visible === null ? 0.5
    : 1 / (1 + Math.exp(-(c.visibilidad.margenDeg ?? 0) / 0.7));
  if (c.visibilidad.relieveDudoso) vis = Math.max(vis, 0.45);
  const altura = clamp((c.alturaAparenteDeg ?? 0) / 12, 0, 1);
  const centro = Math.exp(-2.2 * (c.diferenciaDeg / (ctx.fovHDeg / 2)) ** 2);
  const prominencia = clamp(((c.alturaAparenteDeg ?? 0) - (c.anguloSkylineDeg ?? 0) + 1) / 5, 0, 1);
  const distancia = Math.exp(-c.distanciaKm / 45);
  const altitud = clamp(((c.ele ?? 800) - 800) / 2200, 0, 1);
  const evidencia = {
    visibilidad: Math.round(vis * 1000) / 1000,
    alturaAparente: Math.round(altura * 1000) / 1000,
    centralidad: Math.round(centro * 1000) / 1000,
    prominenciaAngular: Math.round(prominencia * 1000) / 1000,
    distancia: Math.round(distancia * 1000) / 1000,
    altitud: Math.round(altitud * 1000) / 1000,
  };
  let score = 100 * (
    0.22 * vis + 0.26 * altura + 0.14 * centro +
    0.12 * prominencia + 0.12 * distancia + 0.14 * altitud);
  // Colina de primer plano: baja y cercana frente a un macizo mayor del
  // cono. No debe ganar como principal solo por cercanía (fallo clásico
  // documentado en montes-en-foto con Maigmó/Ubiña).
  if (ctx.primerPlano) score *= 0.85;
  return { score: Math.round(score * 10) / 10, evidencia };
}

export async function identificar({ dem, picos, pos, rumbo, fovHDeg = 75, aspecto = 4 / 3, horizonteFoto = null }) {
  const eleDem = await dem.elevacion(pos.lat, pos.lon);
  const altGps = Number.isFinite(pos.altitud) ? pos.altitud : null;
  const eleObs = (altGps !== null && eleDem !== null && Math.abs(altGps - eleDem) < 150)
    ? altGps + 1.7
    : (eleDem ?? altGps ?? 0) + 1.7;
  const fovVDeg = fovVertical(fovHDeg, aspecto) ?? 55;

  const skyline = await calcularSkyline(dem, pos, eleObs, rumbo, fovHDeg);
  const alineacion = alinearHorizonte(horizonteFoto, skyline, fovHDeg, fovVDeg);
  const fiable = alineacion && alineacion.calidad >= 0.25;
  const yaw = fiable ? alineacion.yawOffsetDeg : 0;
  // Sin alineación fiable, pitch/escala no se aplican: un ajuste malo
  // desplaza el skyline entero (visto en foto real de Gorbea).
  const pitch = fiable ? Math.max(-15, Math.min(15, alineacion.pitchDeg)) : 0;
  const escalaV = fiable ? alineacion.escalaVertical : 1;
  const rumboReal = rumbo + yaw;

  const listaPicos = await picos; // puede venir como promesa (paralelo al skyline)
  const cono = fovHDeg / 2 + 14;
  const candidatasBase = [];
  for (const p of listaPicos) {
    const dist = distanciaM(pos, p);
    if (dist < 300 || dist > 65000) continue;
    const rumboPico = rumboDeg(pos, p);
    const dif = diferenciaAngular(rumboReal, rumboPico);
    if (Math.abs(dif) > cono) continue;
    candidatasBase.push({
      ...p,
      distanciaKm: Math.round(dist / 100) / 10,
      rumbo: Math.round(rumboPico),
      diferenciaDeg: Math.round(dif * 10) / 10,
      alturaAparenteDeg: p.ele !== null && p.ele !== undefined
        ? Math.round(anguloElevacionDeg(p.ele, eleObs, dist) * 100) / 100 : null,
      anguloSkylineDeg: (() => {
        const a = anguloSkylineEn(skyline, dif + yaw);
        return a === null ? null : Math.round(a * 100) / 100;
      })(),
    });
  }
  // Visibilidad para las más prometedoras: unión de altura aparente y
  // puntuación preliminar, para no dejar sin comprobar a las lejanas
  // que luego encabezan el ranking.
  const porAparente = [...candidatasBase]
    .sort((a, b) => (b.alturaAparenteDeg ?? -9) - (a.alturaAparenteDeg ?? -9))
    .slice(0, 30);
  const porScore = [...candidatasBase]
    .map(c => ({ c, s: puntuar({ ...c, visibilidad: { visible: null, margenDeg: null } },
      { fovHDeg }).score }))
    .sort((a, b) => b.s - a.s).slice(0, 40).map(x => x.c);
  const aComprobar = new Set([...porAparente, ...porScore].map(c => c.id));
  const masAlta = [...candidatasBase].filter(c => c.ele !== null && c.ele !== undefined)
    .sort((a, b) => b.ele - a.ele)[0];
  for (const c of candidatasBase) {
    c.primerPlano = !!(masAlta && c !== masAlta && c.ele !== null && c.ele !== undefined &&
      c.ele <= 1500 && (c.alturaAparenteDeg ?? 0) < 3 &&
      masAlta.ele - c.ele >= 400 && c.distanciaKm * 2 <= masAlta.distanciaKm);
    c.visibilidad = aComprobar.has(c.id)
      ? await visibilidadPico(dem, pos, eleObs, c)
      : { visible: null, margenDeg: null };
    const { score, evidencia } = puntuar(c, { fovHDeg, primerPlano: c.primerPlano });
    c.score = score;
    c.evidencia = evidencia;
    c.x = xEnFoto(c.diferenciaDeg, fovHDeg);
    c.y = c.alturaAparenteDeg !== null ? yEnFoto((c.alturaAparenteDeg - pitch) / escalaV, 0, fovVDeg) : null;
    if (c.x !== null) c.x = Math.round(c.x * 1000) / 1000;
    if (c.y !== null) c.y = Math.round(c.y * 1000) / 1000;
  }
  const candidatas = candidatasBase.sort((a, b) => b.score - a.score).slice(0, 24);
  const elegibles = candidatas.filter(c =>
    c.visibilidad.visible !== false && Math.abs(c.diferenciaDeg) <= fovHDeg / 2);
  const principal = elegibles[0] || null;
  const segunda = elegibles[1] || null;
  let confianza = 'no concluyente';
  if (principal) {
    const ventaja = principal.score - (segunda?.score ?? 0);
    const calidadAlineacion = alineacion?.calidad ?? 0.35;
    // «Seguro» exige mucho: en el benchmark geométrico, ventajas de
    // 12-15 puntos resultaron falsos seguros (Aldamin/Gorbea, Llena/Aspe).
    if (principal.score >= 70 && ventaja >= 15 && calidadAlineacion >= 0.6 &&
        principal.visibilidad.visible === true &&
        !principal.visibilidad.relieveDudoso) confianza = 'seguro';
    else if (principal.score >= 50 && ventaja >= 3) confianza = 'probable';
  }
  const visibles = elegibles
    .filter(c => c.x !== null && c.score >= 35)
    .sort((a, b) => a.x - b.x)
    .slice(0, 10)
    .map(c => c.nombre);
  return {
    eleObservador: Math.round(eleObs),
    rumboCorregido: Math.round(((rumboReal % 360) + 360) % 360 * 10) / 10,
    alineacion,
    skyline,
    candidatas,
    principal: confianza === 'no concluyente' ? null : principal?.nombre ?? null,
    principalCandidata: principal,
    visibles,
    confianza,
    fovVDeg: Math.round(fovVDeg * 10) / 10,
    pitchDeg: pitch,
    escalaVertical: escalaV,
  };
}
