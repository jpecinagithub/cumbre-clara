// Lector EXIF mínimo (JPEG): GPS, rumbo de imagen y focal 35 mm.
export async function leerExif(file) {
  const buf = await file.arrayBuffer();
  const v = new DataView(buf);
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return {};
  let pos = 2;
  while (pos + 4 <= v.byteLength) {
    const marcador = v.getUint16(pos);
    const largo = v.getUint16(pos + 2);
    if (marcador === 0xffe1 && v.getUint32(pos + 4) === 0x45786966) {
      return parsearTiff(v, pos + 10);
    }
    if ((marcador & 0xff00) !== 0xff00 || largo < 2) break;
    pos += 2 + largo;
  }
  return {};
}

function parsearTiff(v, base) {
  const le = v.getUint16(base) === 0x4949;
  const u16 = o => v.getUint16(base + o, le);
  const u32 = o => v.getUint32(base + o, le);
  const racional = o => {
    const n = u32(o), d = u32(o + 4);
    return d ? n / d : 0;
  };
  const leerIfd = offset => {
    const entradas = {};
    const n = u16(offset);
    for (let i = 0; i < n; i++) {
      const e = offset + 2 + i * 12;
      entradas[u16(e)] = { tipo: u16(e + 2), cuenta: u32(e + 4), valorOffset: e + 8, valor: u32(e + 8) };
    }
    return entradas;
  };
  const valorRacional = entrada => {
    const o = entrada.cuenta * 8 > 4 ? entrada.valor : entrada.valorOffset;
    return racional(o);
  };
  const tresRacionales = entrada => {
    const o = entrada.valor;
    return [racional(o), racional(o + 8), racional(o + 16)];
  };
  const texto = entrada => {
    const o = entrada.cuenta > 4 ? entrada.valor : entrada.valorOffset;
    let s = '';
    for (let i = 0; i < Math.min(entrada.cuenta, 8); i++) {
      s += String.fromCharCode(v.getUint8(base + o + i));
    }
    return s;
  };
  try {
    const ifd0 = leerIfd(u32(4));
    const salida = {};
    if (ifd0[0x8825]) {
      const gps = leerIfd(ifd0[0x8825].valor);
      if (gps[2] && gps[4]) {
        const [la, lb, lc] = tresRacionales(gps[2]);
        const [oa, ob, oc] = tresRacionales(gps[4]);
        salida.lat = (la + lb / 60 + lc / 3600) * (texto(gps[1] || { cuenta: 1, valorOffset: 0 }).startsWith('S') ? -1 : 1);
        salida.lon = (oa + ob / 60 + oc / 3600) * (texto(gps[3] || { cuenta: 1, valorOffset: 0 }).startsWith('W') ? -1 : 1);
      }
      if (gps[6]) salida.altitud = valorRacional(gps[6]);
      if (gps[17]) salida.rumbo = valorRacional(gps[17]);
    }
    if (ifd0[0x8769]) {
      const exif = leerIfd(ifd0[0x8769].valor);
      if (exif[0xa405]) {
        const f35 = exif[0xa405].valor & 0xffff;
        if (f35 > 8 && f35 < 300) salida.fov = 2 * Math.atan(18 / f35) * 180 / Math.PI;
      }
    }
    return salida;
  } catch {
    return {};
  }
}
