# Despliegue en el Oracle de Jon (guiado)

Ruta pública prevista: `https://jpecina.duckdns.org/cumbre-clara/`
Backend: Docker, `127.0.0.1:3920`, volumen `./data` (SQLite + caché DEM).
Todo gratuito; sin claves obligatorias.

## 1. Traer el código y arrancar

```bash
cd ~/PROYECTOS
git clone https://github.com/jpecinagithub/cumbre-clara.git
cd cumbre-clara
mkdir -p data/tiles
sudo chown -R 1000:1000 data
docker compose up -d --build
curl -s http://127.0.0.1:3920/api/health
```

Esperado: `{"ok":true,"app":"cumbre-clara",...}`.

## 2. Ruta nginx en mi-gps (con backup fuera de sites-enabled)

Bloque a insertar dentro del server 443 de `jpecina.duckdns.org`,
antes de `listen 443 ssl;`:

```nginx
location = /cumbre-clara { return 301 /cumbre-clara/; }
location /cumbre-clara/ {
    proxy_pass http://127.0.0.1:3920/;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    client_max_body_size 4m;
    proxy_read_timeout 120s;
}
```

La app usa rutas relativas (`api/identify`, `styles.css`…), así que
funciona bajo el prefijo sin cambios. Después:

```bash
sudo nginx -t
sudo systemctl reload nginx
curl -s https://jpecina.duckdns.org/cumbre-clara/api/health
```

## 3. Verificación en producción

- Abrir `https://jpecina.duckdns.org/cumbre-clara/` en el móvil.
- Subir una foto conocida (Aspe/Gorbea) o identificar desde Logroño
  mirando al San Lorenzo.
- `curl -s https://jpecina.duckdns.org/cumbre-clara/api/stats`

## 4. Segunda opinión VLM gratuita (opcional)

Crear `.env` junto al compose con `GROQ_API_KEY` y/o `ZAI_API_KEY`
(niveles gratuitos), descomentar las líneas en `docker-compose.yml` y
`docker compose up -d`. Sin claves, el botón avisa y el resto funciona.
