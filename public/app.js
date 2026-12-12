import { extraerHorizonte } from './horizon.js';
import { leerExif } from './exif.js';

const $ = id => document.getElementById(id);
const STRINGS = {
  en: {
    tagline: 'Mountain recognition by geometry, not guesswork',
    emptyTitle: 'Point at the mountains',
    emptyHint: 'Take a photo or upload one. Your photo stays on your device for the main analysis: only its horizon profile is sent.',
    camera: 'Camera', upload: 'Upload photo', capture: 'Capture', showSkyline: 'Synthetic skyline',
    compass: 'Enable compass', manual: 'Position & heading', lat: 'Latitude', lon: 'Longitude',
    heading: 'Heading (°)', fov: 'Horizontal FOV (°)', headingSlider: 'Fine heading',
    identify: 'Identify peaks', mainPeak: 'Main peak', wasRight: 'Was it right?',
    secondOpinion: 'Free VLM second opinion', candidates: 'Candidates with evidence',
    footerData: 'Peaks © OpenStreetMap contributors (ODbL) · Terrain: IGN/IDEE (Spain) & AWS Terrain Tiles · No paid services.',
    by: 'By', identifying: 'Computing DEM skyline and aligning your horizon…',
    needPhotoPos: 'I need a photo, position and heading first.',
    inconclusive: 'Inconclusive', confidence: 'Confidence',
    alignment: (yaw, rmse, q) => `Horizon alignment: heading corrected ${yaw}°, error ${rmse}°, quality ${q}.`,
    noAlignment: 'No reliable photo horizon: heading used as given.',
    visible: 'visible', hidden: 'hidden by terrain', unknownVis: 'visibility unknown',
    thanks: 'Thanks — recorded.', secondNeeds: 'Second opinion needs the photo and a result first.',
    photoReady: 'Photo ready. Horizon extracted on-device.',
    exif: 'EXIF position/heading applied.', gps: 'GPS', compassLooking: 'Heading', centerMap: 'Center',
  },
  es: {
    tagline: 'Reconocimiento de montañas por geometría, no por adivinación',
    emptyTitle: 'Apunta a las montañas',
    emptyHint: 'Haz una foto o sube una. Tu foto se queda en tu dispositivo para el análisis principal: solo se envía su perfil de horizonte.',
    camera: 'Cámara', upload: 'Subir foto', capture: 'Capturar', showSkyline: 'Skyline sintético',
    compass: 'Activar brújula', manual: 'Posición y rumbo', lat: 'Latitud', lon: 'Longitud',
    heading: 'Rumbo (°)', fov: 'Encuadre horizontal (°)', headingSlider: 'Rumbo fino',
    identify: 'Identificar cumbres', mainPeak: 'Cumbre principal', wasRight: '¿Acertó?',
    secondOpinion: 'Segunda opinión VLM gratuita', candidates: 'Candidatas con evidencia',
    footerData: 'Cumbres © colaboradores de OpenStreetMap (ODbL) · Relieve: IGN/IDEE (España) y AWS Terrain Tiles · Sin servicios de pago.',
    by: 'Por', identifying: 'Calculando el skyline DEM y alineando tu horizonte…',
    needPhotoPos: 'Primero necesito foto, posición y rumbo.',
    inconclusive: 'No concluyente', confidence: 'Confianza',
    alignment: (yaw, rmse, q) => `Alineación de horizonte: rumbo corregido ${yaw}°, error ${rmse}°, calidad ${q}.`,
    noAlignment: 'Sin horizonte fotográfico fiable: se usa el rumbo tal cual.',
    visible: 'visible', hidden: 'tapada por el relieve', unknownVis: 'visibilidad desconocida',
    thanks: 'Gracias, registrado.', secondNeeds: 'La segunda opinión necesita foto y resultado primero.',
    photoReady: 'Foto lista. Horizonte extraído en el dispositivo.',
    exif: 'Posición/rumbo EXIF aplicados.', gps: 'GPS', compassLooking: 'Rumbo', centerMap: 'Centrar',
  },
};
let lang = localStorage.getItem('cumbre-clara-lang') === 'es' ? 'es' : 'en';
const t = () => STRINGS[lang];

let fotoCanvas = null;      // canvas con la foto (máx 1280)
let fotoDataUrl = null;     // para segunda opinión opcional
let horizonteFoto = null;
let resultado = null;
let altitud = null;
let vlmDisponible = false;
fetch('api/health').then(r => r.json()).then(d => { vlmDisponible = !!d.segundaOpinion; }).catch(() => {});

function aplicarIdioma() {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const v = t()[el.dataset.i18n];
    if (typeof v === 'string') el.textContent = v;
  });
  $('langEn').classList.toggle('active', lang === 'en');
  $('langEs').classList.toggle('active', lang === 'es');
  localStorage.setItem('cumbre-clara-lang', lang);
}
$('langEn').onclick = () => { lang = 'en'; aplicarIdioma(); };
$('langEs').onclick = () => { lang = 'es'; aplicarIdioma(); };

function decir(texto) { $('estado').textContent = texto; }
// Los nombres vienen de OSM: nunca a innerHTML sin escapar.
function escaparHtml(texto) {
  return String(texto).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* GPS */
if ('geolocation' in navigator) {
  navigator.geolocation.watchPosition(p => {
    if (!$('inLat').dataset.manual) {
      $('inLat').value = p.coords.latitude.toFixed(5);
      $('inLon').value = p.coords.longitude.toFixed(5);
    }
    altitud = p.coords.altitude;
    $('estadoGps').textContent = `📍 ${t().gps} ±${Math.round(p.coords.accuracy)} m`;
    actualizarMapa();
  }, () => { $('estadoGps').textContent = '📍 GPS —'; },
  { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 });
}
['inLat', 'inLon'].forEach(id => $(id).addEventListener('input', e => { e.target.dataset.manual = '1'; }));

/* Brújula */
let rumboSuave = null;
function alOrientar(e) {
  let r = null;
  if (typeof e.webkitCompassHeading === 'number') r = e.webkitCompassHeading;
  else if (e.absolute && typeof e.alpha === 'number') r = (360 - e.alpha) % 360;
  if (r === null) return;
  if (rumboSuave === null) rumboSuave = r;
  else {
    const dif = ((r - rumboSuave + 540) % 360) - 180;
    rumboSuave = (rumboSuave + dif * 0.25 + 360) % 360;
  }
  if (!$('inRumbo').dataset.manual) {
    $('inRumbo').value = Math.round(rumboSuave);
    $('sliderRumbo').value = rumboSuave;
  }
  $('estadoBrujula').textContent = `🧭 ${t().compassLooking} ${Math.round(rumboSuave)}°`;
  actualizarMapa();
}
$('btnBrujula').onclick = async () => {
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' &&
        typeof DeviceOrientationEvent.requestPermission === 'function') {
      if (await DeviceOrientationEvent.requestPermission() !== 'granted') return;
    }
    window.addEventListener('deviceorientationabsolute', alOrientar, true);
    window.addEventListener('deviceorientation', alOrientar, true);
  } catch { /* sin brújula */ }
};
$('inRumbo').addEventListener('input', e => {
  e.target.dataset.manual = '1';
  $('sliderRumbo').value = e.target.value;
});
$('sliderRumbo').addEventListener('input', e => {
  $('inRumbo').value = Math.round(Number(e.target.value));
  $('inRumbo').dataset.manual = '1';
});

/* Foto */
function prepararFoto(img) {
  const escala = Math.min(1, 1280 / Math.max(img.width, img.height));
  fotoCanvas = document.createElement('canvas');
  fotoCanvas.width = Math.round(img.width * escala);
  fotoCanvas.height = Math.round(img.height * escala);
  fotoCanvas.getContext('2d').drawImage(img, 0, 0, fotoCanvas.width, fotoCanvas.height);
  fotoDataUrl = fotoCanvas.toDataURL('image/jpeg', 0.82);
  const mini = document.createElement('canvas');
  const e2 = 480 / fotoCanvas.width;
  mini.width = 480; mini.height = Math.max(2, Math.round(fotoCanvas.height * e2));
  mini.getContext('2d').drawImage(fotoCanvas, 0, 0, mini.width, mini.height);
  horizonteFoto = extraerHorizonte(mini);
  $('stageEmpty').hidden = true;
  $('estadoFoto').textContent = t().photoReady;
  dibujar();
}

$('inputFoto').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  const exif = await leerExif(file).catch(() => ({}));
  if (Number.isFinite(exif.lat) && Number.isFinite(exif.lon)) {
    $('inLat').value = exif.lat.toFixed(5);
    $('inLon').value = exif.lon.toFixed(5);
    $('inLat').dataset.manual = '1'; $('inLon').dataset.manual = '1';
    if (Number.isFinite(exif.altitud)) altitud = exif.altitud;
    $('estadoFoto').textContent = t().exif;
  }
  if (Number.isFinite(exif.rumbo)) {
    $('inRumbo').value = Math.round(exif.rumbo);
    $('sliderRumbo').value = exif.rumbo;
    $('inRumbo').dataset.manual = '1';
  }
  if (Number.isFinite(exif.fov)) $('inFov').value = Math.round(exif.fov);
  actualizarMapa(true); // la foto trae posición nueva: el mapa va a ella
  const img = new Image();
  img.onload = () => { prepararFoto(img); URL.revokeObjectURL(img.src); };
  img.src = URL.createObjectURL(file);
});

let stream = null;
$('btnCamara').onclick = async () => {
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 } }, audio: false,
    });
    const video = $('video');
    video.srcObject = stream;
    video.hidden = false;
    $('lienzo').hidden = true;
    $('stageEmpty').hidden = true;
    $('btnCapturar').hidden = false;
    await video.play();
  } catch { decir('Camera unavailable / Cámara no disponible'); }
};
$('btnCapturar').onclick = () => {
  const video = $('video');
  if (!video.videoWidth) return;
  const img = document.createElement('canvas');
  img.width = video.videoWidth; img.height = video.videoHeight;
  img.getContext('2d').drawImage(video, 0, 0);
  stream?.getTracks().forEach(tr => tr.stop());
  video.hidden = true;
  $('lienzo').hidden = false;
  $('btnCapturar').hidden = true;
  prepararFoto(img);
};

/* Dibujo: foto + skyline sintético + etiquetas proyectadas */
function dibujar() {
  const lienzo = $('lienzo');
  const ctx = lienzo.getContext('2d');
  if (!fotoCanvas) { ctx.clearRect(0, 0, lienzo.width, lienzo.height); return; }
  lienzo.width = fotoCanvas.width;
  lienzo.height = fotoCanvas.height;
  ctx.drawImage(fotoCanvas, 0, 0);
  if (!resultado) return;
  const W = lienzo.width, H = lienzo.height;
  const fov = Number($('inFov').value) || 75;
  if ($('chkSkyline').checked && resultado.skyline) {
    const yaw = resultado.alineacion?.yawOffsetDeg || 0;
    const pitch = resultado.pitchDeg || 0;
    const escalaV = resultado.escalaVertical || 1;
    const fovV = resultado.fovVDeg || 55;
    ctx.strokeStyle = 'rgba(242,160,61,.95)';
    ctx.lineWidth = Math.max(2, W / 500);
    ctx.beginPath();
    let empezado = false;
    resultado.skyline.offsets.forEach((o, i) => {
      const dif = o - yaw;
      if (Math.abs(dif) > fov / 2) return;
      const ang = resultado.skyline.angulos[i];
      if (ang === null) return;
      const x = (0.5 + Math.tan(dif * Math.PI / 180) /
        (2 * Math.tan(fov * Math.PI / 360))) * W;
      const y = (0.5 - Math.tan(((ang - pitch) / escalaV) * Math.PI / 180) /
        (2 * Math.tan(fovV * Math.PI / 360))) * H;
      if (!empezado) { ctx.moveTo(x, y); empezado = true; } else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }
  // Etiquetas sin solape: por score, separadas en horizontal;
  // la principal siempre entra.
  const candidatasEtiqueta = resultado.candidatas
    .filter(c => c.x !== null && c.y !== null && c.visibilidad.visible !== false && c.score >= 35);
  const visibles = [];
  for (const c of candidatasEtiqueta) {
    if (visibles.length >= 8) break;
    const x = c.x * W;
    if (resultado.principal !== c.nombre &&
        visibles.some(v => Math.abs(v.x * W - x) < W * 0.14)) continue;
    visibles.push(c);
  }
  ctx.font = `700 ${Math.max(14, W * 0.02)}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  for (const c of visibles) {
    const x = c.x * W, y = Math.max(30, Math.min(H - 10, c.y * H));
    const esPrincipal = resultado.principal === c.nombre;
    ctx.strokeStyle = esPrincipal ? '#e4572e' : 'rgba(255,255,255,.9)';
    ctx.fillStyle = esPrincipal ? '#e4572e' : 'rgba(14,42,46,.75)';
    ctx.lineWidth = esPrincipal ? 3 : 2;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, Math.max(24, y - H * 0.12)); ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y, esPrincipal ? 7 : 5, 0, Math.PI * 2); ctx.fill();
    const etiqueta = `${c.nombre}${c.ele ? ` ${c.ele} m` : ''}`;
    const ancho = ctx.measureText(etiqueta).width + 16;
    const ly = Math.max(18, y - H * 0.12 - 14);
    ctx.fillRect(Math.max(2, Math.min(W - ancho - 2, x - ancho / 2)), ly - 14, ancho, 28);
    ctx.fillStyle = '#fff';
    ctx.fillText(etiqueta, Math.max(ancho / 2 + 2, Math.min(W - ancho / 2 - 2, x)), ly + 5);
  }
}
$('chkSkyline').onchange = dibujar;

/* Identificación */
$('btnIdentificar').onclick = async () => {
  const lat = Number($('inLat').value), lon = Number($('inLon').value);
  const heading = Number($('inRumbo').value), fov = Number($('inFov').value) || 75;
  if (!fotoCanvas || ![lat, lon, heading].every(Number.isFinite)) {
    decir(t().needPhotoPos);
    return;
  }
  $('btnIdentificar').disabled = true;
  decir(t().identifying);
  try {
    const r = await fetch('api/identify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lat, lon, heading, fov, alt: altitud,
        aspect: fotoCanvas.width / fotoCanvas.height,
        photoHorizon: horizonteFoto,
      }),
    });
    const datos = await r.json();
    if (!r.ok) throw new Error(datos.error || `HTTP ${r.status}`);
    resultado = datos;
    mostrarResultado();
    actualizarMapa();
    picosEnMapa();
    dibujar();
    decir('');
    // Desempate VLM gratuito automático si el servidor lo tiene
    // configurado y la geometría no da un «seguro».
    if (vlmDisponible && resultado.confianza !== 'seguro') segundaOpinion();
  } catch (e) {
    decir(e.message);
  } finally {
    $('btnIdentificar').disabled = false;
  }
};

function mostrarResultado() {
  const r = resultado;
  $('resultado').hidden = false;
  $('principal').textContent = r.principal || t().inconclusive;
  const conf = $('confianza');
  conf.textContent = `${t().confidence}: ${r.confianza}`;
  conf.className = 'confidence ' + r.confianza.replace(' ', '-');
  const p = r.principalCandidata;
  $('explicacion').textContent = p
    ? `${p.nombre}: ${p.ele ?? '?'} m · ${p.distanciaKm} km · ` +
      `${Math.abs(p.diferenciaDeg)}° ${p.diferenciaDeg < 0 ? '←' : '→'} · score ${p.score}/100`
    : '';
  $('alineacion').textContent = r.alineacion
    ? t().alignment(r.alineacion.yawOffsetDeg, r.alineacion.rmseDeg, r.alineacion.calidad)
    : t().noAlignment;
  $('candidatas').innerHTML = r.candidatas.slice(0, 12).map(c => {
    const vis = c.visibilidad.visible === true ? t().visible
      : c.visibilidad.visible === false ? t().hidden : t().unknownVis;
    const ev = c.evidencia;
    return `<li><div class="row"><span class="name">${escaparHtml(c.nombre)}</span>` +
      `<span class="meta">${c.ele ?? '?'} m · ${c.distanciaKm} km · ${c.score}/100</span></div>` +
      `<div class="bar"><i style="width:${c.score}%"></i></div>` +
      `<div class="evidence">${vis} · margen ${c.visibilidad.margenDeg ?? '—'}° · ` +
      `altura aparente ${c.alturaAparenteDeg ?? '—'}° · evidencia vis ${ev.visibilidad} / ` +
      `altura ${ev.alturaAparente} / centro ${ev.centralidad} / prominencia ${ev.prominenciaAngular}</div></li>`;
  }).join('');
}

async function feedback(correcto) {
  if (!resultado?.id) return;
  const r = await fetch('api/feedback', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: resultado.id, correcto }),
  });
  if (r.ok) $('feedbackEstado').textContent = t().thanks;
}
$('btnAcierto').onclick = () => feedback(true);
$('btnFallo').onclick = () => feedback(false);

async function segundaOpinion() {
  if (!fotoDataUrl || !resultado) { $('segunda').textContent = t().secondNeeds; return; }
  $('btnSegunda').disabled = true;
  try {
    const r = await fetch('api/second-opinion', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ foto: fotoDataUrl, candidatas: resultado.candidatas.slice(0, 12) }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    $('segunda').textContent = `${d.modelo}: ${d.nombre || t().inconclusive} (${d.confianza}) ${d.motivo || ''}`;
  } catch (e) {
    $('segunda').textContent = e.message;
  } finally {
    $('btnSegunda').disabled = false;
  }
}
$('btnSegunda').onclick = segundaOpinion;


/* Mapa topográfico (OpenTopoMap, gratuito): posición, cono de visión
   según rumbo y encuadre, y cumbres candidatas tras identificar.
   Se puede mover y hacer zoom con los dedos (Leaflet). */
let mapa = null, marcadorPos = null, conoVision = null, capaPicos = null;
let mapaCentrado = false;
function destino(lat, lon, rumbo, metros) {
  const d = metros / 6371000, r = rumbo * Math.PI / 180;
  const f1 = lat * Math.PI / 180, l1 = lon * Math.PI / 180;
  const f2 = Math.asin(Math.sin(f1) * Math.cos(d) + Math.cos(f1) * Math.sin(d) * Math.cos(r));
  const l2 = l1 + Math.atan2(Math.sin(r) * Math.sin(d) * Math.cos(f1),
    Math.cos(d) - Math.sin(f1) * Math.sin(f2));
  return [f2 * 180 / Math.PI, l2 * 180 / Math.PI];
}
function iniciarMapa() {
  if (mapa || typeof L === 'undefined') return;
  mapa = L.map('mapa', { zoomControl: true, attributionControl: true })
    .setView([42.47, -2.45], 11);
  L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
    maxZoom: 17,
    attribution: '© OpenStreetMap (ODbL) · SRTM · © OpenTopoMap (CC-BY-SA)',
  }).addTo(mapa);
  capaPicos = L.layerGroup().addTo(mapa);
}
function actualizarMapa(centrar = false) {
  iniciarMapa();
  if (!mapa) return;
  const lat = Number($('inLat').value), lon = Number($('inLon').value);
  const rumbo = Number($('inRumbo').value), fov = Number($('inFov').value) || 75;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || (lat === 0 && lon === 0)) return;
  if (!marcadorPos) {
    marcadorPos = L.circleMarker([lat, lon], {
      radius: 8, color: '#fff', weight: 2, fillColor: '#1a73e8', fillOpacity: 1,
    }).addTo(mapa);
  } else marcadorPos.setLatLng([lat, lon]);
  if (Number.isFinite(rumbo)) {
    const alcance = 6000;
    const puntos = [[lat, lon]];
    for (let a = -fov / 2; a <= fov / 2; a += 5) {
      puntos.push(destino(lat, lon, rumbo + a, alcance));
    }
    if (!conoVision) {
      conoVision = L.polygon(puntos, {
        color: '#f2a03d', weight: 1, fillColor: '#f2a03d', fillOpacity: 0.18,
      }).addTo(mapa);
    } else conoVision.setLatLngs(puntos);
  }
  if (centrar || !mapaCentrado) {
    mapa.setView([lat, lon], Math.max(mapa.getZoom(), 12));
    mapaCentrado = true;
  }
}
function picosEnMapa() {
  if (!mapa || !resultado) return;
  capaPicos.clearLayers();
  const lat = Number($('inLat').value), lon = Number($('inLon').value);
  const limites = [[lat, lon]];
  for (const c of resultado.candidatas.slice(0, 12)) {
    if (!Number.isFinite(c.lat) || !Number.isFinite(c.lon)) continue;
    const esPrincipal = resultado.principal === c.nombre;
    const m = L.circleMarker([c.lat, c.lon], {
      radius: esPrincipal ? 7 : 5, color: '#fff', weight: 2,
      fillColor: esPrincipal ? '#e4572e' : '#0e2a2e', fillOpacity: 0.95,
    }).addTo(capaPicos);
    m.bindTooltip(`${escaparHtml(c.nombre)}${c.ele ? ` ${c.ele} m` : ''}`, {
      permanent: esPrincipal, direction: 'top',
      className: 'peak-label' + (esPrincipal ? ' main' : ''),
    });
    if (esPrincipal) limites.push([c.lat, c.lon]);
  }
  if (limites.length > 1) mapa.fitBounds(limites, { padding: [30, 30], maxZoom: 13 });
}
$('btnCentrarMapa').onclick = () => actualizarMapa(true);
['inLat', 'inLon', 'inRumbo', 'inFov'].forEach(id =>
  $(id).addEventListener('input', () => actualizarMapa()));
$('sliderRumbo').addEventListener('input', () => actualizarMapa());

aplicarIdioma();
iniciarMapa();
actualizarMapa();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
