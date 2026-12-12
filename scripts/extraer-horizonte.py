#!/usr/bin/env python3
"""Equivalente en Python de public/horizon.js para el benchmark:
extrae el perfil de horizonte de una foto y lo imprime como JSON."""
import json
import sys
from PIL import Image


def extraer(ruta, columnas=160):
    img = Image.open(ruta).convert('RGB')
    escala = 480 / img.width
    img = img.resize((480, max(2, round(img.height * escala))))
    W, H = img.size
    px = img.load()

    def cielo(x, y):
        r, g, b = px[x, y]
        brillo = (r + g + b) / 3
        azul = b - max(r, g)
        return (brillo > 150 and azul > -25) or azul > 28 or (brillo > 205 and azul > -45)

    xs, ys, confs = [], [], []
    for c in range(columnas):
        x = min(W - 1, int((c + 0.5) * W / columnas))
        y_horizonte, racha = None, 0
        for y in range(2, H - 4):
            if not cielo(x, y):
                racha += 1
                if racha >= 4:
                    y_horizonte = y - 3
                    break
            else:
                racha = 0
        if y_horizonte is None:
            continue

        def brillo(yy):
            r, g, b = px[x, max(0, min(H - 1, yy))]
            return (r + g + b) / 3

        contraste = abs(brillo(y_horizonte - 4) - brillo(y_horizonte + 5))
        xs.append((c + 0.5) / columnas)
        ys.append(y_horizonte / H)
        confs.append(min(1.0, 0.35 + contraste / 140))
    ys_suaves = []
    for i in range(len(ys)):
        ventana = sorted(ys[max(0, i - 2):i + 3])
        ys_suaves.append(ventana[len(ventana) // 2])
    return {'x': xs, 'y': ys_suaves, 'confianza': confs,
            'aspecto': img.width / img.height}


if __name__ == '__main__':
    print(json.dumps(extraer(sys.argv[1])))
