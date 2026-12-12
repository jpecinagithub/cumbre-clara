// Testing severo: entradas hostiles, bordes y regresiones de campo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { crearServidor } from '../lib/server.js';
import { alinearHorizonte, identificar } from '../lib/engine.js';
import { distanciaM, rumboDeg, diferenciaAngular, destino } from '../lib/geo.js';

function demPlano(ele = 500) {
  return {
    async elevacion() { return ele; },
    async elevaciones(puntos) { return puntos.map(() => ele); },
  };
}
function dbFalsa() {
  return {
    picosCache: () => null, guardarPicos: () => {},
    guardarIdentificacion: () => {}, guardarFeedback: () => {},
    estadisticas: () => ({ identificaciones: 0, feedback: 0, aciertos: 0, precisionFeedback: null }),
  };
}
async function servidorPrueba(opciones = {}) {
  const srv = crearServidor({
    dem: demPlano(),
    buscarPicos: async () => [
      { id: 'osm:1', nombre: 'Pico <b>X</b>', lat: 42.35, lon: -2.75, ele: 2300 },
    ],
    db: dbFalsa(),
    ...opciones,
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  return { srv, base: `http://127.0.0.1:${srv.address().port}` };
}
async function pedir(base, metodo, ruta, cuerpo) {
  const r = await fetch(base + ruta, {
    method: metodo,
    headers: { 'Content-Type': 'application/json' },
    body: cuerpo === undefined ? undefined
      : (typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo)),
  });
  return { estado: r.status, texto: await r.text() };
}

test('estáticos: traversal y dotfiles no filtran nada', async () => {
  const { srv, base } = await servidorPrueba();
  try {
    for (const ruta of ['/../package.json', '/%2e%2e/package.json',
      '/..%2fpackage.json', '/....//package.json', '/.env',
      '/%2eenv', '/..%5cpackage.json']) {
      const r = await pedir(base, 'GET', ruta);
      assert.ok(!r.texto.includes('"name"'), `${ruta} filtró package.json`);
      assert.ok(!r.texto.includes('GROQ'), `${ruta} filtró .env`);
    }
  } finally { srv.close(); }
});

test('API: métodos y entradas inválidas dan 4xx, nunca 500', async () => {
  const { srv, base } = await servidorPrueba();
  try {
    assert.equal((await pedir(base, 'DELETE', '/api/stats')).estado, 404);
    assert.equal((await pedir(base, 'POST', '/api/health', {})).estado, 404);
    assert.equal((await pedir(base, 'POST', '/api/identify', '{roto')).estado, 400);
    assert.equal((await pedir(base, 'POST', '/api/identify',
      { lat: 91, lon: 0, heading: 0 })).estado, 400);
    assert.equal((await pedir(base, 'POST', '/api/identify',
      { lat: 'x', lon: 0, heading: 0 })).estado, 400);
    assert.equal((await pedir(base, 'POST', '/api/feedback',
      { id: 123, correcto: 'si' })).estado, 400);
    assert.equal((await pedir(base, 'POST', '/api/second-opinion',
      { foto: 'https://evil.example/x.jpg', candidatas: [null] })).estado, 400);
    assert.equal((await pedir(base, 'POST', '/api/second-opinion',
      { foto: 'data:image/jpeg;base64,AAAA', candidatas: 'no' })).estado, 400);
    assert.equal((await pedir(base, 'POST', '/api/identify',
      'x'.repeat(400000))).estado, 413);
  } finally { srv.close(); }
});

test('identify: altitud absurda y horizonte basura no rompen ni sesgan', async () => {
  const { srv, base } = await servidorPrueba();
  try {
    const r = await pedir(base, 'POST', '/api/identify', {
      lat: 42.466, lon: -2.445, heading: 240, alt: 999999, fov: 9999, aspect: 99,
      photoHorizon: { x: [0.5, 'a', null, 7], y: [0.5], confianza: [9, -1] },
    });
    assert.equal(r.estado, 200, r.texto.slice(0, 200));
    const d = JSON.parse(r.texto);
    assert.ok(d.eleObservador < 9000, `eleObservador ${d.eleObservador}`);
    assert.ok(Number.isFinite(d.rumboCorregido));
  } finally { srv.close(); }
});

test('identify: océano, polo y línea de fecha responden sin colgar', async () => {
  const { srv, base } = await servidorPrueba();
  try {
    for (const pos of [{ lat: 0, lon: -25, heading: 0 },
      { lat: 89, lon: 0, heading: 180 }, { lat: -41, lon: 179.9, heading: 90 }]) {
      const r = await pedir(base, 'POST', '/api/identify', pos);
      assert.equal(r.estado, 200, `${JSON.stringify(pos)} -> ${r.estado}`);
    }
  } finally { srv.close(); }
});

test('alineación: horizonte plano o sin confianza no inventa corrección', () => {
  const skyline = {
    offsets: Array.from({ length: 161 }, (_, i) => -40 + i * 0.5),
    angulos: Array.from({ length: 161 }, (_, i) => 5 + Math.sin(i / 9) * 3),
  };
  const plano = { x: Array.from({ length: 80 }, (_, i) => i / 80),
    y: Array(80).fill(0.5), confianza: Array(80).fill(0.1) };
  assert.equal(alinearHorizonte(plano, skyline, 75, 55), null);
  const basura = { x: [0.1, 0.2], y: [9, -9], confianza: [1, 1] };
  assert.equal(alinearHorizonte(basura, skyline, 75, 55), null);
  assert.equal(alinearHorizonte(null, skyline, 75, 55), null);
});

test('geo: antípodas, fecha y rumbo exacto', () => {
  assert.ok(Math.abs(distanciaM({ lat: 0, lon: 0 }, { lat: 0, lon: 180 }) - Math.PI * 6371000) < 2000);
  assert.equal(diferenciaAngular(359, 1), 2);
  const d = destino({ lat: 42, lon: 179.9 }, 90, 50000);
  assert.ok(d.lon < 0, `lon tras fecha ${d.lon}`);
  assert.ok(Math.abs(rumboDeg({ lat: 42, lon: -2 }, { lat: 43, lon: -2 })) < 0.001);
});

test('identificar: sin picos en el cono se abstiene', async () => {
  const r = await identificar({
    dem: demPlano(), picos: [], pos: { lat: 42.466, lon: -2.445, altitud: 500 },
    rumbo: 240, fovHDeg: 75, aspecto: 4 / 3,
  });
  assert.equal(r.principal, null);
  assert.equal(r.confianza, 'no concluyente');
  assert.equal(r.candidatas.length, 0);
});

test('frontend: nombres de cumbres escapados antes de innerHTML', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.ok(app.includes('escaparHtml'), 'falta escape HTML en app.js');
  assert.ok(!app.includes('<span class="name">${c.nombre}</span>'),
    'nombre sin escapar en candidatas');
});
