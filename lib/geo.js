// Geometría esférica y proyección fotográfica. Sin dependencias.
export const R_TIERRA = 6371000;
const rad = d => d * Math.PI / 180;
const deg = r => r * 180 / Math.PI;
// Refracción atmosférica estándar: la luz se curva hacia la Tierra y el
// horizonte efectivo cae menos que la curvatura geométrica pura.
export const COEF_REFRACCION = 0.13;

export function distanciaM(a, b) {
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_TIERRA * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function rumboDeg(a, b) {
  const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) -
    Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

// Diferencia con signo en (-180, 180]: positivo = a la derecha del rumbo.
export function diferenciaAngular(rumboCamara, rumboObjetivo) {
  return ((rumboObjetivo - rumboCamara + 540) % 360) - 180;
}

// Punto destino desde origen, rumbo y distancia (esfera).
export function destino(origen, rumbo, distM) {
  const d = distM / R_TIERRA, t = rad(rumbo);
  const lat1 = rad(origen.lat), lon1 = rad(origen.lon);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) +
    Math.cos(lat1) * Math.sin(d) * Math.cos(t));
  const lon2 = lon1 + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(lat1),
    Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: deg(lat2), lon: ((deg(lon2) + 540) % 360) - 180 };
}

// Ángulo de elevación aparente de un punto a distancia d, con curvatura
// terrestre corregida por refracción.
export function anguloElevacionDeg(elePunto, eleObservador, distM) {
  if (!Number.isFinite(elePunto) || !Number.isFinite(eleObservador) || distM <= 0) return null;
  const caida = (distM * distM) * (1 - COEF_REFRACCION) / (2 * R_TIERRA);
  return deg(Math.atan2(elePunto - eleObservador - caida, distM));
}

// Proyección perspectiva: diferencia de rumbo -> x normalizada [0,1].
// Con focal derivada del encuadre horizontal: x = 0.5 + tan(dif)/(2*tan(fov/2)).
export function xEnFoto(diferenciaDeg, fovHDeg) {
  if (!Number.isFinite(diferenciaDeg) || !Number.isFinite(fovHDeg) || fovHDeg <= 0) return null;
  const x = 0.5 + Math.tan(rad(diferenciaDeg)) / (2 * Math.tan(rad(fovHDeg / 2)));
  return x >= -0.05 && x <= 1.05 ? x : null;
}

// Ángulo de elevación -> y normalizada [0,1] (0 arriba), dados cabeceo
// (pitch del centro de la foto) y encuadre vertical.
export function yEnFoto(anguloDeg, pitchDeg, fovVDeg) {
  if (![anguloDeg, pitchDeg, fovVDeg].every(Number.isFinite) || fovVDeg <= 0) return null;
  const y = 0.5 - Math.tan(rad(anguloDeg - pitchDeg)) / (2 * Math.tan(rad(fovVDeg / 2)));
  return y >= -0.1 && y <= 1.1 ? y : null;
}

export function fovVertical(fovHDeg, aspectoAnchoAlto) {
  if (!Number.isFinite(fovHDeg) || !Number.isFinite(aspectoAnchoAlto) || aspectoAnchoAlto <= 0) return null;
  return deg(2 * Math.atan(Math.tan(rad(fovHDeg / 2)) / aspectoAnchoAlto));
}
