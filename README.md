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

El proyecto está adaptado para ejecutarse directamente en Vercel con persistencia y sincronización **entre cualquier navegador y dispositivo**:

1. **Modo Nube Multi-Navegador (Firebase Auth + Firestore + Vercel Serverless)**:
   - Cuando se despliega en Vercel sin `VITE_API_BASE_URL`, la aplicación detecta la configuración de `firebase-applet-config.json` y activa automáticamente **Google Sign-In + Cloud Firestore**.
   - Todos los integrantes del ministerio pueden ingresar desde Chrome, Edge, Safari o dispositivos móviles con su cuenta de Google y compartir usuarios, roles, canciones, presentaciones (`.pptx` directo en navegador), eventos, plantillas OBS, listas de audio y **proyección en vivo en tiempo real** (`/projection`, `/obs/lyrics`, `/stage`, `/audio/secondary`).
   - Las funciones Serverless en `/api/health`, `/api/bibles/chapter` y `/api/media/youtube/search` corren nativamente en Vercel.
   - **Nota importante para Vercel**: agrega tu dominio `tu-proyecto.vercel.app` en Firebase Console → Authentication → Settings → **Authorized domains** para permitir el inicio de sesión con Google desde tu dominio de producción.

2. **Modo Multi-dispositivo con Backend Node propio (opcional)**:
   - Si además deseas subir videos/audio locales pesados (>480 KB) o rasterizar PDF/PPT antiguos con LibreOffice, despliega `server.ts` (`npm run build && npm start`) en Railway/Render/Fly/VPS y define `VITE_API_BASE_URL=https://tu-backend.up.railway.app` en Vercel.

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
