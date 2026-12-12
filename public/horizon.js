// Extracción del horizonte de la foto en el navegador: por cada columna,
// primera transición sostenida cielo -> tierra. Devuelve perfil normalizado
// {x, y, confianza}; la foto no necesita salir del dispositivo.
export function extraerHorizonte(canvas, columnas = 160) {
  const W = canvas.width, H = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const datos = ctx.getImageData(0, 0, W, H).data;
  const cielo = (x, y) => {
    const o = (y * W + x) * 4;
    const r = datos[o], g = datos[o + 1], b = datos[o + 2];
    const brillo = (r + g + b) / 3;
    const azul = b - Math.max(r, g);
    // Cielo: brillante y/o azulado; nubes blancas también cuentan.
    return (brillo > 150 && azul > -25) || azul > 28 || (brillo > 205 && azul > -45);
  };
  const xs = [], ys = [], confs = [];
  for (let c = 0; c < columnas; c++) {
    const x = Math.min(W - 1, Math.floor((c + 0.5) * W / columnas));
    let yHorizonte = null;
    let rachaTierra = 0;
    for (let y = 2; y < H - 4; y++) {
      if (!cielo(x, y)) {
        rachaTierra++;
        if (rachaTierra >= 4) { yHorizonte = y - 3; break; }
      } else rachaTierra = 0;
    }
    if (yHorizonte === null) continue;
    // Confianza: contraste de brillo justo encima/debajo del borde.
    const brillo = yy => {
      const o = (Math.max(0, Math.min(H - 1, yy)) * W + x) * 4;
      return (datos[o] + datos[o + 1] + datos[o + 2]) / 3;
    };
    const contraste = Math.abs(brillo(yHorizonte - 4) - brillo(yHorizonte + 5));
    xs.push((c + 0.5) / columnas);
    ys.push(yHorizonte / H);
    confs.push(Math.min(1, 0.35 + contraste / 140));
  }
  // Suavizado mediano ventana 5 contra árboles/postes sueltos.
  const ysSuaves = ys.map((y, i) => {
    const ventana = ys.slice(Math.max(0, i - 2), i + 3).sort((a, b) => a - b);
    return ventana[Math.floor(ventana.length / 2)];
  });
  return { x: xs, y: ysSuaves, confianza: confs };
}
