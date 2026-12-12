import test from 'node:test';
import assert from 'node:assert/strict';
import { distanciaM, rumboDeg, diferenciaAngular, destino, xEnFoto, yEnFoto } from '../lib/geo.js';
import { alinearHorizonte, identificar } from '../lib/engine.js';
import { decodificarPng } from '../lib/png.js';
import zlib from 'node:zlib';

test('geo: Logroño -> San Lorenzo, rumbo oeste y distancia razonable', () => {
  const logro = { lat: 42.466, lon: -2.445 };
  const sanLorenzo = { lat: 42.193, lon: -2.991 };
  const d = distanciaM(logro, sanLorenzo);
  assert.ok(d > 50000 && d < 60000, `distancia ${d}`);
  const r = rumboDeg(logro, sanLorenzo);
  assert.ok(r > 220 && r < 245, `rumbo ${r}`);
  assert.equal(diferenciaAngular(350, 10), 20);
  assert.equal(diferenciaAngular(10, 350), -20);
  const dest = destino(logro, 0, 111320);
  assert.ok(Math.abs(dest.lat - 43.466) < 0.01);
});

test('proyección: centro y bordes', () => {
  assert.equal(xEnFoto(0, 75), 0.5);
  assert.ok(Math.abs(xEnFoto(37.5, 75) - 1) < 1e-9);
  assert.equal(yEnFoto(0, 0, 55), 0.5);
  assert.equal(xEnFoto(80, 75), null);
});

function pngRgb(ancho, alto, pixeles) {
  const filas = [];
  for (let y = 0; y < alto; y++) {
    filas.push(Buffer.from([0]));
    filas.push(Buffer.from(pixeles.slice(y * ancho * 3, (y + 1) * ancho * 3)));
  }
  const chunk = (tipo, datos) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(datos.length);
    const cuerpo = Buffer.concat([Buffer.from(tipo), datos]);
    // CRC32 mínimo
    let crc = 0xffffffff;
    for (const b of cuerpo) {
      crc ^= b;
      for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    const crcBuf = Buffer.alloc(4); crcBuf.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([len, cuerpo, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(ancho, 0); ihdr.writeUInt32BE(alto, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(filas))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('png: decodifica RGB sin filtro', () => {
  const img = decodificarPng(pngRgb(2, 1, [255, 0, 0, 0, 128, 255]));
  assert.equal(img.ancho, 2);
  assert.deepEqual([...img.datos], [255, 0, 0, 0, 128, 255]);
});

// DEM sintético: un cono principal al oeste y terreno bajo en el resto.
function demSintetico() {
  return {
    async elevacion(lat, lon) {
      const d = distanciaM({ lat, lon }, { lat: 42.35, lon: -2.75 });
      return 500 + 1800 * Math.exp(-(d * d) / (2 * 8000 * 8000));
    },
    async elevaciones(puntos) {
      return Promise.all(puntos.map(p => this.elevacion(p.lat, p.lon)));
    },
  };
}

test('alineación: recupera un error de brújula de +6°', async () => {
  const dem = demSintetico();
  const pos = { lat: 42.466, lon: -2.445 };
  const { calcularSkyline } = await import('../lib/engine.js');
  const skyline = await calcularSkyline(dem, pos, 500, 242, 75);
  // Horizonte foto = skyline desplazado 6° (brújula desviada) y pitch 2°.
  const fovV = 55, pitch = 2, yawReal = 6;
  const xs = [], ys = [], conf = [];
  for (let i = 0; i < 120; i++) {
    const x = (i + 0.5) / 120;
    const offset = Math.atan((x - 0.5) * 2 * Math.tan(75 * Math.PI / 360)) * 180 / Math.PI;
    const paso = skyline.offsets[1] - skyline.offsets[0];
    const idx = Math.round((offset + yawReal - skyline.offsets[0]) / paso);
    const ang = skyline.angulos[Math.max(0, Math.min(skyline.angulos.length - 1, idx))];
    if (ang === null) continue;
    const rel = ang - pitch;
    const y = 0.5 - Math.tan(rel * Math.PI / 180) / (2 * Math.tan(fovV * Math.PI / 360));
    xs.push(x); ys.push(y); conf.push(1);
  }
  const al = alinearHorizonte({ x: xs, y: ys, confianza: conf }, skyline, 75, fovV);
  assert.ok(al, 'debe alinear');
  assert.ok(Math.abs(al.yawOffsetDeg - yawReal) < 0.6, `yaw ${al.yawOffsetDeg}`);
  assert.ok(Math.abs(al.pitchDeg - pitch) < 0.6, `pitch ${al.pitchDeg}`);
  assert.ok(al.calidad > 0.7, `calidad ${al.calidad}`);
});

test('identificar: elige la cumbre dominante visible y etiqueta posición', async () => {
  const dem = demSintetico();
  const pos = { lat: 42.466, lon: -2.445, altitud: 500 };
  const picos = [
    { id: 'osm:1', nombre: 'Pico Principal', lat: 42.35, lon: -2.75, ele: 2300 },
    { id: 'osm:2', nombre: 'Colina Baja', lat: 42.45, lon: -2.52, ele: 700 },
    { id: 'osm:3', nombre: 'Lejano Lateral', lat: 42.0, lon: -2.9, ele: 2000 },
  ];
  const rumbo = rumboDeg(pos, picos[0]);
  const r = await identificar({ dem, picos, pos, rumbo, fovHDeg: 75, aspecto: 4 / 3 });
  assert.equal(r.principalCandidata.nombre, 'Pico Principal');
  assert.ok(r.candidatas[0].x > 0.4 && r.candidatas[0].x < 0.6);
  assert.equal(r.candidatas[0].visibilidad.visible, true);
});
