// Decodificador PNG mínimo sin dependencias (8 bits, sin entrelazado),
// suficiente para teselas DEM. Devuelve {ancho, alto, canales, datos}
// con datos RGBA o según canales de origen, fila a fila.
import zlib from 'node:zlib';

export function decodificarPng(buffer) {
  if (buffer.length < 8 || buffer.readUInt32BE(0) !== 0x89504e47) {
    throw new Error('No es un PNG');
  }
  let pos = 8, ancho = 0, alto = 0, bits = 0, tipoColor = 0, entrelazado = 0;
  let paleta = null;
  const idat = [];
  while (pos < buffer.length) {
    const largo = buffer.readUInt32BE(pos);
    const tipo = buffer.toString('ascii', pos + 4, pos + 8);
    const datos = buffer.subarray(pos + 8, pos + 8 + largo);
    if (tipo === 'IHDR') {
      ancho = datos.readUInt32BE(0); alto = datos.readUInt32BE(4);
      bits = datos[8]; tipoColor = datos[9]; entrelazado = datos[12];
    } else if (tipo === 'PLTE') paleta = datos;
    else if (tipo === 'IDAT') idat.push(datos);
    else if (tipo === 'IEND') break;
    pos += 12 + largo;
  }
  if (bits !== 8 || entrelazado !== 0) {
    throw new Error(`PNG no soportado: ${bits} bits, entrelazado ${entrelazado}`);
  }
  const canales = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[tipoColor];
  if (!canales) throw new Error(`Tipo de color PNG no soportado: ${tipoColor}`);
  const crudo = zlib.inflateSync(Buffer.concat(idat));
  const paso = ancho * canales;
  const salida = Buffer.alloc(paso * alto);
  let p = 0;
  for (let y = 0; y < alto; y++) {
    const filtro = crudo[p++];
    const fila = crudo.subarray(p, p + paso); p += paso;
    const destino = salida.subarray(y * paso, (y + 1) * paso);
    const previa = y > 0 ? salida.subarray((y - 1) * paso, y * paso) : null;
    for (let i = 0; i < paso; i++) {
      const izq = i >= canales ? destino[i - canales] : 0;
      const arr = previa ? previa[i] : 0;
      const diag = previa && i >= canales ? previa[i - canales] : 0;
      let v = fila[i];
      if (filtro === 1) v = (v + izq) & 255;
      else if (filtro === 2) v = (v + arr) & 255;
      else if (filtro === 3) v = (v + ((izq + arr) >> 1)) & 255;
      else if (filtro === 4) {
        const pa = Math.abs(arr - diag), pb = Math.abs(izq - diag);
        const pc = Math.abs(izq + arr - 2 * diag);
        v = (v + (pa <= pb && pa <= pc ? izq : pb <= pc ? arr : diag)) & 255;
      } else if (filtro !== 0) throw new Error(`Filtro PNG desconocido: ${filtro}`);
      destino[i] = v;
    }
  }
  if (tipoColor === 3) {
    if (!paleta) throw new Error('PNG con paleta sin PLTE');
    const rgb = Buffer.alloc(ancho * alto * 3);
    for (let i = 0; i < ancho * alto; i++) {
      const idx = salida[i] * 3;
      rgb[i * 3] = paleta[idx]; rgb[i * 3 + 1] = paleta[idx + 1]; rgb[i * 3 + 2] = paleta[idx + 2];
    }
    return { ancho, alto, canales: 3, datos: rgb };
  }
  return { ancho, alto, canales, datos: salida };
}
