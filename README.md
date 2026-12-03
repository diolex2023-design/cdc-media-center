# CDC Media Center — Casa de Campeones

Plataforma audiovisual **local-first** y de gestión eclesiástica con consola de operador, pantalla de proyección, capa transparente para OBS, pantalla de tarima y doble reproductor de audio sincronizados en tiempo real.

## Requisitos

- **Node.js 20+** (incluye `npm`)
- **Opcional**: `libreoffice` y `pdftoppm` en el sistema si se importan presentaciones PDF/PPTX que requieran rasterizado externo

## Instalación y uso local

1. Clona el repositorio e instala dependencias:

```bash
npm install
```

2. Crea tu archivo de variables de entorno a partir de la plantilla:

```bash
cp .env.example .env
```

3. Configura al menos `CDC_ENCRYPTION_KEY` en `.env` (una clave secreta de 32 o más caracteres para mantener firmadas las sesiones y cifradas las credenciales entre reinicios).

4. Inicia en modo desarrollo o compila para producción:

```bash
# Desarrollo (puerto 3000)
npm run dev

# Producción (build estático + servidor Node/Fastify/WS)
npm run build
npm start
```

La aplicación quedará disponible en `http://localhost:3000`.

## Pantallas de salida

- **Consola principal**: `/`
- **Proyección (congregación)**: `/projection` (también `/?screen=projection`)
- **Subtítulos OBS**: `/obs/lyrics` (también `/?screen=obs`)
- **Pantalla de tarima**: `/stage` (también `/?screen=stage`)
- **Audio secundario**: `/audio/secondary` (también `/?screen=audio-secondary`)

## Despliegue en Vercel + Backend persistente

`vercel.json` configura el frontend Vite + PWA con rewrites SPA para todas las rutas (`/projection`, `/obs/lyrics`, `/stage`, `/audio/secondary`) y encabezados sin caché obsoleta para `/sw.js`, `/manifest.webmanifest` e `/index.html`.

Debido a que el backend (`server.ts`) utiliza **SQLite (`better-sqlite3`)**, almacenamiento local de archivos (`/uploads`) y **WebSockets (`/ws`)** en memoria/estado en vivo, estas piezas requieren un servidor Node.js persistente (Railway, Render, Fly.io, VPS o servidor local de la iglesia) y no pueden ejecutarse dentro de funciones serverless efímeras de Vercel.

1. Despliega el servidor Node (`npm run build && npm start`) en tu host persistente con volumen montado (`CDC_DATA_DIR=/data`) y define `CORS_ORIGIN=https://tu-proyecto.vercel.app`.
2. En **Vercel**, configura `VITE_API_BASE_URL=https://tu-backend.up.railway.app` (y opcionalmente `VITE_FIREBASE_*` para Google Drive).
3. Despliega el repositorio en Vercel (`Framework: Vite`, `Build Command: npm run build`, `Output Directory: dist`).

## Variables de entorno

| Variable | Donde se configura | Uso | Obligatoria |
|---|---|---|---|
| `VITE_API_BASE_URL` | Vercel / Frontend | URL pública del backend Node (`server.ts`) | Sí en Vercel separado |
| `VITE_FIREBASE_*` | Vercel / Frontend | Overrides opcionales de Firebase Auth para Google Drive | Opcional |
| `CORS_ORIGIN` | Backend Node | Orígenes permitidos separados por coma (ej. dominio Vercel) | Sí si frontend está en Vercel |
| `CDC_ENCRYPTION_KEY` | Backend Node | Clave secreta (32+ chars) para sesiones y cifrado en SQLite | Recomendada en producción |
| `CDC_ADMIN_PASSCODE` | Backend Node | Código maestro inicial de administrador | Opcional |
| `CDC_DATA_DIR` / `CDC_UPLOADS_DIR` | Backend Node | Rutas para volumen persistente de SQLite y subidas | Opcional |
| `YOUTUBE_API_KEY` | Backend Node | Clave de YouTube Data API v3 | Opcional |
| `CDC_CLOUD_SYNC_URL` | Backend Node | Endpoint HTTPS para sincronización remota | Opcional |
