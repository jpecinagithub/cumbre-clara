// Elevaciones DEM gratuitas con caché en disco y memoria.
// España: MDT del IGN/IDEE (teselas raster-dem, codificación Mapbox
// terrain-rgb verificada en campo; z=12 para skyline). Resto del mundo y respaldo:
// AWS Terrain Tiles (Terrarium, z=11). Sin claves ni coste.
import fs from 'node:fs';
import path from 'node:path';
import { decodificarPng } from './png.js';

const FUENTES = {
  ign: {
    zoom: 11,
    url: (z, x, y) => `https://xyz-mdt.idee.es/1.0.0/raster-dem/${z}/${x}/${y}.png`,
    decodifica: (r, g, b) => -10000 + (r * 65536 + g * 256 + b) * 0.1,
  },
  terrain: {
    zoom: 11,
    url: (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
    decodifica: (r, g, b) => r * 256 + g + b / 256 - 32768,
  },
};

function enEspana(lat, lon) {
  const peninsula = lat >= 35.7 && lat <= 44.3 && lon >= -9.7 && lon <= 3.7;
  const canarias = lat >= 27.4 && lat <= 29.6 && lon >= -18.3 && lon <= -13.2;
  return peninsula || canarias;
}

function teselaDe(lat, lon, zoom) {
  const n = 2 ** zoom;
  const x = Math.floor(((lon + 180) / 360) * n);
  const latRad = lat * Math.PI / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  const fx = ((lon + 180) / 360) * n - x;
  const fy = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n - y;
  return { x: Math.min(n - 1, Math.max(0, x)), y: Math.min(n - 1, Math.max(0, y)), fx, fy };
}

export class Dem {
  constructor({ dirCache = 'data/tiles', fetchImpl = fetch, maxMemoria = 160 } = {}) {
    this.dirCache = dirCache;
    this.fetchImpl = fetchImpl;
    this.memoria = new Map();
    this.maxMemoria = maxMemoria;
    this.enCurso = new Map();
    this.fuentesUsadas = new Set();
  }

  async #tesela(nombre, x, y) {
    const fuente = FUENTES[nombre];
    const clave = `${nombre}/${fuente.zoom}/${x}/${y}`;
    if (this.memoria.has(clave)) {
      const v = this.memoria.get(clave);
      this.memoria.delete(clave); this.memoria.set(clave, v);
      return v;
    }
    if (this.enCurso.has(clave)) return this.enCurso.get(clave);
    const promesa = (async () => {
      const ruta = path.join(this.dirCache, nombre, String(fuente.zoom), String(x), `${y}.png`);
      let buffer = null;
      try { buffer = await fs.promises.readFile(ruta); } catch { /* no cacheada */ }
      if (!buffer) {
        const r = await this.fetchImpl(fuente.url(fuente.zoom, x, y), {
          headers: { 'User-Agent': 'CumbreClara/1.0 (reconocimiento de montanas; contacto: jpecina@gmail.com)' },
          signal: AbortSignal.timeout(15000),
        });
        if (!r.ok) throw new Error(`DEM ${nombre} HTTP ${r.status}`);
        buffer = Buffer.from(await r.arrayBuffer());
        await fs.promises.mkdir(path.dirname(ruta), { recursive: true });
        await fs.promises.writeFile(ruta, buffer).catch(() => {});
      }
      const img = decodificarPng(buffer);
      const alturas = new Float32Array(img.ancho * img.alto);
      for (let i = 0; i < img.ancho * img.alto; i++) {
        const o = i * img.canales;
        const h = fuente.decodifica(img.datos[o], img.datos[o + 1] ?? 0, img.datos[o + 2] ?? 0);
        alturas[i] = h >= -500 && h <= 9000 ? h : NaN;
      }
      const tesela = { ancho: img.ancho, alto: img.alto, alturas };
      this.memoria.set(clave, tesela);
      if (this.memoria.size > this.maxMemoria) {
        this.memoria.delete(this.memoria.keys().next().value);
      }
      this.fuentesUsadas.add(nombre);
      return tesela;
    })();
    this.enCurso.set(clave, promesa);
    try { return await promesa; } finally { this.enCurso.delete(clave); }
  }

  async #elevacionFuente(nombre, lat, lon) {
    const fuente = FUENTES[nombre];
    const { x, y, fx, fy } = teselaDe(lat, lon, fuente.zoom);
    const t = await this.#tesela(nombre, x, y);
    // Interpolación bilineal dentro de la tesela.
    const px = Math.min(t.ancho - 1.001, Math.max(0, fx * t.ancho - 0.5));
    const py = Math.min(t.alto - 1.001, Math.max(0, fy * t.alto - 0.5));
    const x0 = Math.floor(px), y0 = Math.floor(py);
    const dx = px - x0, dy = py - y0;
    const v = (xx, yy) => t.alturas[yy * t.ancho + xx];
    const valores = [v(x0, y0), v(x0 + 1, y0), v(x0, y0 + 1), v(x0 + 1, y0 + 1)];
    if (valores.some(Number.isNaN)) {
      const buenos = valores.filter(Number.isFinite);
      return buenos.length ? buenos.reduce((a, b) => a + b, 0) / buenos.length : null;
    }
    return valores[0] * (1 - dx) * (1 - dy) + valores[1] * dx * (1 - dy) +
      valores[2] * (1 - dx) * dy + valores[3] * dx * dy;
  }

  async elevacion(lat, lon) {
    const orden = enEspana(lat, lon) ? ['ign', 'terrain'] : ['terrain'];
    for (const nombre of orden) {
      try {
        const h = await this.#elevacionFuente(nombre, lat, lon);
        if (Number.isFinite(h)) return h;
      } catch { /* siguiente fuente */ }
    }
    return null;
  }

  // Precarga en paralelo las teselas únicas que tocan los puntos: sin
  // esto, los trabajadores se bloquean en serie tras la primera tesela.
  async precargar(puntos) {
    const claves = new Map();
    for (const p of puntos) {
      const nombre = enEspana(p.lat, p.lon) ? 'ign' : 'terrain';
      const { x, y } = teselaDe(p.lat, p.lon, FUENTES[nombre].zoom);
      claves.set(`${nombre}/${x}/${y}`, [nombre, x, y]);
    }
    const lista = [...claves.values()];
    let siguiente = 0;
    const trabajadores = Array.from({ length: Math.min(32, lista.length) }, async () => {
      while (siguiente < lista.length) {
        const [nombre, x, y] = lista[siguiente++];
        await this.#tesela(nombre, x, y).catch(() => {});
      }
    });
    await Promise.all(trabajadores);
  }

  // Lote con concurrencia limitada: las teselas se comparten en caché.
  async elevaciones(puntos, concurrencia = 48) {
    await this.precargar(puntos);
    const salida = new Array(puntos.length).fill(null);
    let siguiente = 0;
    const trabajadores = Array.from({ length: Math.min(concurrencia, puntos.length) }, async () => {
      while (siguiente < puntos.length) {
        const i = siguiente++;
        salida[i] = await this.elevacion(puntos[i].lat, puntos[i].lon);
      }
    });
    await Promise.all(trabajadores);
    return salida;
  }
}
