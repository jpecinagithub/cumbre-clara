// Servidor HTTP sin dependencias: API + PWA estática.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Dem } from './dem.js';
import { buscarPicos, picosRespaldo } from './peaks.js';
import { identificar } from './engine.js';
import { Db } from './db.js';

const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon',
};

const VLM_PROVEEDORES = [
  { nombre: 'Qwen3.8-27B (Groq, gratuito)', endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    modelo: 'qwen/qwen3.8-27b', variable: 'GROQ_API_KEY' },
  { nombre: 'GLM-4.6V-Flash (Z.ai, gratuito)', endpoint: 'https://api.z.ai/api/paas/v4/chat/completions',
    modelo: 'glm-4.6v-flash', variable: 'ZAI_API_KEY' },
];

export function crearServidor(opciones = {}) {
  const raiz = opciones.raiz || process.cwd();
  const dem = opciones.dem || new Dem({ dirCache: path.join(raiz, 'data/tiles') });
  const db = opciones.db || new Db(path.join(raiz, 'data/cumbre-clara.db'));
  const buscarPicosImpl = opciones.buscarPicos || buscarPicos;
  const limites = new Map();

  function limitado(ip, clave, maxHora) {
    const ahora = Date.now();
    const k = `${ip}|${clave}`;
    const lista = (limites.get(k) || []).filter(t => ahora - t < 3600_000);
    if (lista.length >= maxHora) return true;
    lista.push(ahora);
    limites.set(k, lista);
    if (limites.size > 5000) {
      for (const [kk, vv] of limites) {
        if (!vv.length || ahora - vv[vv.length - 1] >= 3600_000) limites.delete(kk);
      }
    }
    return false;
  }

  function json(res, estado, datos) {
    const cuerpo = JSON.stringify(datos);
    res.writeHead(estado, { 'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store' });
    res.end(cuerpo);
  }

  async function leerJson(req, maxBytes = 2_500_000) {
    const trozos = [];
    let total = 0;
    for await (const t of req) {
      total += t.length;
      if (total > maxBytes) throw Object.assign(new Error('Payload demasiado grande'), { estado: 413 });
      trozos.push(t);
    }
    try { return JSON.parse(Buffer.concat(trozos).toString('utf8') || '{}'); }
    catch { throw Object.assign(new Error('JSON inválido'), { estado: 400 }); }
  }

  async function picosConCache(lat, lon) {
    const clave = `${(Math.round(lat / 0.05) * 0.05).toFixed(2)},${(Math.round(lon / 0.05) * 0.05).toFixed(2)}`;
    const cache = db.picosCache(clave);
    if (cache) return { picos: cache, fuente: 'cache-osm' };
    try {
      const picos = await buscarPicosImpl({ lat, lon, radioM: 62000 });
      db.guardarPicos(clave, picos);
      return { picos, fuente: 'osm-overpass' };
    } catch {
      const picos = picosRespaldo({ lat, lon, radioM: 62000 }, raiz);
      if (!picos.length) throw new Error('Sin datos de cumbres: Overpass saturado y sin respaldo local.');
      return { picos, fuente: 'wikidata-respaldo' };
    }
  }

  async function segundaOpinionVlm(datos) {
    const proveedores = VLM_PROVEEDORES
      .map(p => ({ ...p, clave: process.env[p.variable] })).filter(p => p.clave);
    if (!proveedores.length) {
      throw Object.assign(new Error('Segunda opinión no configurada en el servidor (sin clave gratuita).'),
        { estado: 503, codigo: 'SIN_CLAVE' });
    }
    const lista = datos.candidatas.map((c, i) =>
      `${i + 1}. id=${c.id} ${c.nombre}, ${c.ele ?? '?'} m, ${c.distanciaKm} km, ` +
      `${Math.abs(c.diferenciaDeg)}° a la ${c.diferenciaDeg < 0 ? 'izquierda' : 'derecha'}, ` +
      `score geométrico ${c.score}`).join('\n');
    const prompt = 'Elige la cumbre principal de la foto SOLO entre estas candidatas ' +
      'geométricas, o ninguna si no encaja. Responde SOLO JSON: ' +
      '{"id": "id exacto o null", "confianza": "seguro|probable|no concluyente", "motivo": "frase breve"}\n' + lista;
    let ultimoError = null;
    for (const p of proveedores) {
      try {
        const r = await fetch(p.endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p.clave}`,
            'User-Agent': 'Groq/Python 1.0.0' },
          body: JSON.stringify({ model: p.modelo, temperature: 0.1, max_tokens: 300,
            messages: [{ role: 'user', content: [
              { type: 'image_url', image_url: { url: datos.foto } },
              { type: 'text', text: prompt }] }] }),
          signal: AbortSignal.timeout(45000),
        });
        if (!r.ok) throw new Error(`${p.nombre} HTTP ${r.status}`);
        const cuerpo = await r.json();
        const texto = cuerpo?.choices?.[0]?.message?.content || '';
        const m = texto.match(/\{[\s\S]*\}/);
        const parsed = m ? JSON.parse(m[0]) : null;
        const valida = datos.candidatas.find(c => c.id === parsed?.id);
        return { modelo: p.nombre, id: valida?.id ?? null, nombre: valida?.nombre ?? null,
          confianza: parsed?.confianza || 'no concluyente',
          motivo: String(parsed?.motivo || '').slice(0, 500) };
      } catch (e) { ultimoError = e; }
    }
    throw Object.assign(new Error(`Ningún modelo gratuito respondió: ${ultimoError?.message || ''}`),
      { estado: 502 });
  }

  const servidor = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || '?';
    try {
      if (url.pathname === '/api/health' && req.method === 'GET') {
        return json(res, 200, { ok: true, app: 'cumbre-clara', version: '1.0.0',
          segundaOpinion: VLM_PROVEEDORES.some(p => process.env[p.variable]) });
      }
      if (url.pathname === '/api/stats' && req.method === 'GET') return json(res, 200, db.estadisticas());
      if (url.pathname === '/api/identify' && req.method === 'POST') {
        if (limitado(ip, 'identify', 60)) return json(res, 429, { error: 'Demasiadas identificaciones por hora.' });
        const d = await leerJson(req, 300_000);
        const lat = Number(d.lat), lon = Number(d.lon), rumbo = Number(d.heading);
        if (![lat, lon, rumbo].every(Number.isFinite) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
          return json(res, 400, { error: 'Faltan lat, lon o heading válidos.' });
        }
        const fovHDeg = Math.min(120, Math.max(25, Number(d.fov) || 75));
        const aspecto = Math.min(3, Math.max(0.3, Number(d.aspect) || 4 / 3));
        const horizonteFoto = (() => {
          const h = d.photoHorizon;
          if (!Array.isArray(h?.x) || !Array.isArray(h?.y)) return null;
          const n = Math.min(400, h.x.length, h.y.length);
          const x = [], y = [], confianza = [];
          for (let i = 0; i < n; i++) {
            const xi = Number(h.x[i]), yi = Number(h.y[i]);
            const ci = Number(h.confianza?.[i] ?? 1);
            if (!Number.isFinite(xi) || !Number.isFinite(yi)) continue;
            x.push(Math.min(1, Math.max(0, xi)));
            y.push(Math.min(1, Math.max(0, yi)));
            confianza.push(Number.isFinite(ci) ? Math.min(1, Math.max(0, ci)) : 0);
          }
          return x.length ? { x, y, confianza } : null;
        })();
        const t0 = Date.now();
        const promesaPicos = picosConCache(lat, lon);
        promesaPicos.catch(() => {}); // el error se relanza al await de abajo
        const resultado = await identificar({
          dem, picos: promesaPicos.then(r => r.picos),
          pos: { lat, lon, altitud: Number.isFinite(Number(d.alt)) && d.alt !== null && Number(d.alt) >= -500 && Number(d.alt) <= 9000 ? Number(d.alt) : null },
          rumbo: ((rumbo % 360) + 360) % 360, fovHDeg, aspecto, horizonteFoto,
        });
        const { fuente } = await promesaPicos;
        const id = crypto.randomUUID();
        const salida = { id, ...resultado, fuentePicos: fuente,
          tiempos: { totalMs: Date.now() - t0 },
          fuentes: ['OpenStreetMap (ODbL)', 'MDT IGN/IDEE (España)', 'AWS Terrain Tiles (global)'] };
        db.guardarIdentificacion(id, { lat, lon, rumbo }, salida);
        return json(res, 200, salida);
      }
      if (url.pathname === '/api/second-opinion' && req.method === 'POST') {
        if (limitado(ip, 'vlm', 20)) return json(res, 429, { error: 'Demasiadas segundas opiniones por hora.' });
        const d = await leerJson(req);
        const candidatasValidas = Array.isArray(d.candidatas) && d.candidatas.length > 0 &&
          d.candidatas.length <= 24 && d.candidatas.every(c =>
            c && typeof c === 'object' && typeof c.id === 'string' &&
            typeof c.nombre === 'string' && Number.isFinite(Number(c.diferenciaDeg)));
        if (typeof d.foto !== 'string' || d.foto.length > 1_600_000 ||
            !/^data:image\/(jpeg|png|webp);base64,/.test(d.foto) || !candidatasValidas) {
          return json(res, 400, { error: 'Faltan foto o candidatas válidas.' });
        }
        return json(res, 200, await segundaOpinionVlm(d));
      }
      if (url.pathname === '/api/feedback' && req.method === 'POST') {
        if (limitado(ip, 'feedback', 120)) return json(res, 429, { error: 'Demasiado feedback.' });
        const d = await leerJson(req, 20_000);
        if (typeof d.id !== 'string' || !d.id || d.id.length > 64 || typeof d.correcto !== 'boolean') return json(res, 400, { error: 'Faltan id o correcto.' });
        db.guardarFeedback(String(d.id), d.correcto,
          d.nombreCorrecto ? String(d.nombreCorrecto).slice(0, 120) : null);
        return json(res, 200, { ok: true, ...db.estadisticas() });
      }
      if (url.pathname.startsWith('/api/')) return json(res, 404, { error: 'Ruta API no encontrada.' });

      // Estáticos PWA con protección contra path traversal.
      const publico = path.join(raiz, 'public');
      let ruta = path.normalize(path.join(publico, url.pathname === '/' ? 'index.html' : url.pathname));
      if (!ruta.startsWith(publico)) { res.writeHead(403); return res.end('Prohibido'); }
      if (!fs.existsSync(ruta) || fs.statSync(ruta).isDirectory()) ruta = path.join(publico, 'index.html');
      const tipo = TIPOS[path.extname(ruta)] || 'application/octet-stream';
      res.writeHead(200, { 'Content-Type': tipo,
        'Cache-Control': ruta.endsWith('index.html') ? 'no-cache' : 'public, max-age=86400',
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' });
      fs.createReadStream(ruta).pipe(res);
    } catch (e) {
      json(res, e.estado || 500, { error: e.message || 'Error interno', codigo: e.codigo || undefined });
    }
  });
  return servidor;
}
