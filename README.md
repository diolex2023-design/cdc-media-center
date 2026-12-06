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

## Despliegue en Vercel

El proyecto está adaptado para ejecutarse directamente en Vercel sin configuración obligatoria de servidor externo:

1. **Modo Web Autónomo (por defecto en Vercel sin `VITE_API_BASE_URL`)**:
   - `vercel.json` configura el frontend Vite + PWA con rewrites SPA para todas las rutas (`/projection`, `/obs/lyrics`, `/stage`, `/audio/secondary`) y encabezados sin caché obsoleta.
   - Incluye funciones Serverless en `/api/health`, `/api/bibles/chapter` y `/api/media/youtube/search`.
   - Al no detectar backend Node en el dominio, el navegador activa automáticamente **IndexedDB + Web Crypto + BroadcastChannel** para usuarios, canciones, presentaciones (`.pptx` directo en navegador), eventos, audio dual y proyección en vivo sincronizada entre ventanas/pestañas del mismo equipo.

2. **Modo Multi-dispositivo (opcional: Vercel + Backend Node persistente)**:
   - Para sincronizar entre distintos equipos en red, usar fuente de navegador en OBS desde otra máquina, subir archivos pesados (>40 MB) o rasterizar PDF/PPT antiguos con LibreOffice:
   - Despliega `server.ts` (`npm run build && npm start`) en Railway/Render/Fly/VPS con volumen (`CDC_DATA_DIR=/data`) y `CORS_ORIGIN=https://tu-proyecto.vercel.app`.
   - En Vercel define `VITE_API_BASE_URL=https://tu-backend.up.railway.app`.

## Variables de entorno

| Variable | Donde se configura | Uso | Obligatoria |
|---|---|---|---|
| `VITE_API_BASE_URL` | Vercel / Frontend | URL pública de servidor Node externo (`server.ts`) para modo multi-dispositivo | Opcional (sin ella usa Modo Web Autónomo) |
| `VITE_FIREBASE_*` | Vercel / Frontend | Overrides opcionales de Firebase Auth para Google Drive | Opcional |
| `YOUTUBE_API_KEY` | Vercel Serverless / Backend Node | Clave de YouTube Data API v3 (si falta, usa búsqueda Innertube) | Opcional |
| `CORS_ORIGIN` | Backend Node externo | Orígenes permitidos separados por coma (ej. dominio Vercel) | Solo si usas `VITE_API_BASE_URL` |
| `CDC_ENCRYPTION_KEY` | Backend Node externo | Clave secreta (32+ chars) para sesiones y cifrado en SQLite | Recomendada en Node |
| `CDC_ADMIN_PASSCODE` | Backend Node externo | Código maestro inicial de administrador | Opcional |
| `CDC_DATA_DIR` / `CDC_UPLOADS_DIR` | Backend Node externo | Rutas para volumen persistente de SQLite y subidas | Opcional |
| `CDC_CLOUD_SYNC_URL` | Backend Node externo | Endpoint HTTPS para sincronización remota | Opcional |
