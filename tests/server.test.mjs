import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { crearServidor } from '../lib/server.js';
import { Db } from '../lib/db.js';
import { distanciaM } from '../lib/geo.js';

test('API: health, identify, feedback, stats y estáticos', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cumbre-clara-'));
  const dem = {
    async elevacion(lat, lon) {
      const d = distanciaM({ lat, lon }, { lat: 42.35, lon: -2.75 });
      return 500 + 1800 * Math.exp(-(d * d) / (2 * 8000 * 8000));
    },
    async elevaciones(puntos) { return Promise.all(puntos.map(p => this.elevacion(p.lat, p.lon))); },
  };
  const servidor = crearServidor({
    raiz: path.resolve(import.meta.dirname, '..'),
    dem,
    db: new Db(path.join(dir, 'test.db')),
    buscarPicos: async () => [
      { id: 'osm:1', nombre: 'Pico Principal', lat: 42.35, lon: -2.75, ele: 2300 },
    ],
  });
  await new Promise(r => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  try {
    const health = await (await fetch(`${base}/api/health`)).json();
    assert.equal(health.ok, true);

    const r = await fetch(`${base}/api/identify`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: 42.466, lon: -2.445, heading: 242, fov: 75, aspect: 1.333 }),
    });
    assert.equal(r.status, 200);
    const datos = await r.json();
    assert.equal(datos.principalCandidata.nombre, 'Pico Principal');
    assert.ok(datos.id);

    const fb = await fetch(`${base}/api/feedback`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: datos.id, correcto: true }),
    });
    assert.equal(fb.status, 200);
    const stats = await (await fetch(`${base}/api/stats`)).json();
    assert.equal(stats.identificaciones, 1);
    assert.equal(stats.precisionFeedback, 100);

    const html = await (await fetch(`${base}/`)).text();
    assert.match(html, /Cumbre Clara/);
    const traversal = await fetch(`${base}/../lib/server.js`);
    assert.ok([200, 403, 404].includes(traversal.status));
    const cuerpoTraversal = await traversal.text();
    assert.doesNotMatch(cuerpoTraversal, /crearServidor/);
  } finally {
    servidor.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
