// BBDD SQLite (node:sqlite, sin dependencias): caché de picos OSM,
// registro de identificaciones sin foto y feedback de acierto.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

let DatabaseSync = null;
try {
  ({ DatabaseSync } = createRequire(import.meta.url)('node:sqlite'));
} catch { /* Node antiguo: se usa respaldo JSON */ }

export class Db {
  constructor(ruta = 'data/cumbre-clara.db') {
    this.ruta = ruta;
    fs.mkdirSync(path.dirname(ruta), { recursive: true });
    if (DatabaseSync) {
      this.db = new DatabaseSync(ruta);
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS picos_cache (
          clave TEXT PRIMARY KEY, creado INTEGER NOT NULL, datos TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS identificaciones (
          id TEXT PRIMARY KEY, creado INTEGER NOT NULL, lat REAL, lon REAL,
          rumbo REAL, rumbo_corregido REAL, principal TEXT, confianza TEXT,
          alineacion_calidad REAL, resultado TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS feedback (
          id INTEGER PRIMARY KEY AUTOINCREMENT, identificacion TEXT NOT NULL,
          correcto INTEGER NOT NULL, nombre_correcto TEXT, creado INTEGER NOT NULL);
      `);
    } else {
      this.jsonRuta = ruta + '.json';
      try { this.json = JSON.parse(fs.readFileSync(this.jsonRuta, 'utf8')); }
      catch { this.json = { picos: {}, identificaciones: [], feedback: [] }; }
    }
  }

  #guardarJson() {
    fs.writeFileSync(this.jsonRuta, JSON.stringify(this.json));
  }

  picosCache(clave, maxEdadMs = 7 * 24 * 3600 * 1000) {
    if (this.db) {
      const fila = this.db.prepare('SELECT creado, datos FROM picos_cache WHERE clave = ?').get(clave);
      if (!fila || Date.now() - fila.creado > maxEdadMs) return null;
      try { return JSON.parse(fila.datos); } catch { return null; }
    }
    const e = this.json.picos[clave];
    return e && Date.now() - e.creado <= maxEdadMs ? e.datos : null;
  }

  guardarPicos(clave, datos) {
    if (this.db) {
      this.db.prepare('INSERT OR REPLACE INTO picos_cache (clave, creado, datos) VALUES (?, ?, ?)')
        .run(clave, Date.now(), JSON.stringify(datos));
    } else {
      this.json.picos[clave] = { creado: Date.now(), datos };
      this.#guardarJson();
    }
  }

  guardarIdentificacion(id, datos, resultado) {
    if (this.db) {
      this.db.prepare(`INSERT OR REPLACE INTO identificaciones
        (id, creado, lat, lon, rumbo, rumbo_corregido, principal, confianza, alineacion_calidad, resultado)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, Date.now(), datos.lat, datos.lon, datos.rumbo,
          resultado.rumboCorregido, resultado.principal, resultado.confianza,
          resultado.alineacion?.calidad ?? null, JSON.stringify(resultado));
    } else {
      this.json.identificaciones.push({ id, creado: Date.now(), datos, resultado });
      this.#guardarJson();
    }
  }

  guardarFeedback(id, correcto, nombreCorrecto = null) {
    if (this.db) {
      this.db.prepare('INSERT INTO feedback (identificacion, correcto, nombre_correcto, creado) VALUES (?, ?, ?, ?)')
        .run(id, correcto ? 1 : 0, nombreCorrecto, Date.now());
    } else {
      this.json.feedback.push({ id, correcto: !!correcto, nombreCorrecto, creado: Date.now() });
      this.#guardarJson();
    }
  }

  estadisticas() {
    if (this.db) {
      const total = this.db.prepare('SELECT COUNT(*) AS n FROM identificaciones').get().n;
      const fb = this.db.prepare(
        'SELECT COUNT(*) AS n, COALESCE(SUM(correcto), 0) AS aciertos FROM feedback').get();
      return { identificaciones: total, feedback: fb.n, aciertos: fb.aciertos,
        precisionFeedback: fb.n ? Math.round(1000 * fb.aciertos / fb.n) / 10 : null };
    }
    const fb = this.json.feedback;
    const aciertos = fb.filter(f => f.correcto).length;
    return { identificaciones: this.json.identificaciones.length, feedback: fb.length,
      aciertos, precisionFeedback: fb.length ? Math.round(1000 * aciertos / fb.length) / 10 : null };
  }
}
