# CDC Media Center — Casa de Campeones

Plataforma audiovisual **local-first** y de gestión eclesiástica con consola de operador, pantalla de proyección, capa transparente para OBS, pantalla de tarima y reproductor de audio sincronizados en tiempo real.

## Requisitos

- **Node.js 20+** (incluye `npm`)
- **Opcional**: `libreoffice` y `gs` (Ghostscript) en el sistema para importar archivos PDF o `.ppt` antiguos en el servidor Node
- **Opcional**: Java JRE si deseas ejecutar las pruebas del emulador local de Firebase Firestore

## Instalación y uso local

1. Clona el repositorio e instala dependencias limpiamente:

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

## Calidad, Lint y Pruebas Automáticas

El proyecto incluye verificación estática, pruebas unitarias (RBAC, sanitizadores en vivo e importador PPTX/PDF) y pruebas de seguridad de reglas Firestore (ejecutadas también automáticamente en `.github/workflows/ci.yml`):

```bash
# Verificación TypeScript y reglas de seguridad Firestore
npm run lint

# Todas las pruebas automatizadas (unitarias + validaciones estáticas de reglas)
npm test

# Suite de seguridad de Firestore (incluye los ataques de security_spec.md)
npm run test:rules

# Con emulador de Firestore activo (requiere Java + Firebase CLI):
firebase emulators:exec --only firestore "npm run test:rules"
```

## Pantallas de salida

- **Consola principal**: `/`
- **Proyección (congregación)**: `/projection` (también `/?screen=projection`)
- **Subtítulos OBS**: `/obs/lyrics` (también `/?screen=obs`)
- **Pantalla de tarima**: `/stage` (también `/?screen=stage`)
- **Audio secundario**: `/audio/secondary` (también `/?screen=audio-secondary`)

## Arquitectura modular

- `shared/`: Tipos compartidos, catálogo bíblico, matriz RBAC (`permissions.ts`), sanitizadores de estado en vivo (`liveSanitizers.ts`) y fondos/URLs (`mediaSanitizers.ts`).
- `server/`: Servidor Fastify (`server.ts`), API REST (`routes.ts`), WebSocket en vivo (`realtime.ts`), SQLite (`database.service.ts`) e importador PPTX/PDF (`presentation-importer.ts`).
- `src/services/cloud/`: Cliente Firebase Cloud Firestore/Auth modularizado (`authBootstrap.ts`, `liveBroadcast.ts`, `bibles.ts`, `mediaStorage.ts`, `contentRoutes.ts`, `adminRoutes.ts`).
- `src/services/standalone/`: Modo web autónomo por dominio (`seed.ts`, `storage.ts`, `live.ts`, `contentRoutes.ts`, `adminRoutes.ts`).
- `src/components/modules/live/` y `src/components/modules/library/`: Módulos de consola separados por dominio y cargados bajo demanda (`React.lazy`).
- `public/bibles/`: Biblias empaquetadas en `.json.gz`; al iniciar se precarga únicamente la traducción activa y el resto bajo demanda.

## Despliegue en Vercel y Checklist de Firebase

1. **Primer Administrador Dinámico (sin correos fijos)**:
   - Al abrir la app en modo Firebase por primera vez, el primer usuario verificado que reclame `/settings/public_bootstrap` crea su entrada en `/admins/{uid}` y `/users/{uid}` con rol `admin_total`. No hay correos personales quemados en el código ni en las reglas.
2. **Checklist de Seguridad en Firebase Console / Google Cloud**:
   - **Authentication → Settings → Authorized domains**: confirma que tu dominio `*.vercel.app` y cualquier dominio propio estén agregados.
   - **Google Cloud Console → APIs & Services → Credentials**: restringe la `apiKey` web por HTTP referrers (`https://tu-proyecto.vercel.app/*`, `http://localhost:3000/*`).
   - **Firestore & Storage Rules**: nunca uses modo abierto (`allow read, write: if true`). Mantén `firestore.rules` y `storage.rules` desplegados.
3. **Modo Nube vs Servidor Node**:
   - En Vercel (`VITE_DATA_MODE=firebase` o `auto` sin `VITE_API_BASE_URL`), la app usa Firebase Auth + Firestore + Storage y funciones serverless en `/api/health`, `/api/bibles/chapter` y `/api/media/youtube/search`.
   - En red local o VPS con Node (`npm start`), Fastify + SQLite + WebSocket siguen activos con sincronización completa.

## Variables de entorno

| Variable | Donde se configura | Uso | Obligatoria |
|---|---|---|---|
| `VITE_DATA_MODE` | Vercel / Frontend | `auto` (por defecto), `firebase` (forzar nube) o `server` (exigir Node/SQLite) | Opcional |
| `VITE_FIREBASE_API_KEY` | Vercel / Frontend | Clave web de Firebase (fallback a `firebase-applet-config.json`) | Recomendada en Vercel |
| `VITE_FIREBASE_AUTH_DOMAIN` | Vercel / Frontend | Dominio de Auth de Firebase (`*.firebaseapp.com`) | Recomendada en Vercel |
| `VITE_FIREBASE_PROJECT_ID` | Vercel / Frontend | ID del proyecto Firebase | Recomendada en Vercel |
| `VITE_FIREBASE_DATABASE_ID` | Vercel / Frontend | ID de base Firestore (si usas base nombrada) | Opcional |
| `VITE_FIREBASE_STORAGE_BUCKET` | Vercel / Frontend | Bucket de almacenamiento del proyecto Firebase | Opcional |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Vercel / Frontend | Sender ID del proyecto Firebase | Opcional |
| `VITE_FIREBASE_APP_ID` | Vercel / Frontend | App ID web de Firebase | Recomendada en Vercel |
| `VITE_API_BASE_URL` | Vercel / Frontend | URL pública de servidor Node externo (`server.ts`) si se usa | Opcional (dejar vacía en modo Firebase) |
| `YOUTUBE_API_KEY` | Vercel Serverless / Backend Node | Clave de YouTube Data API v3 (si falta, usa búsqueda Innertube) | Opcional |
| `CORS_ORIGIN` | Backend Node externo | Orígenes permitidos separados por coma (ej. dominio Vercel) | Solo si usas `VITE_API_BASE_URL` |
| `CDC_ENCRYPTION_KEY` | Backend Node externo | Clave secreta (32+ chars) para sesiones y cifrado en SQLite | Recomendada en Node |
| `CDC_ADMIN_PASSCODE` | Backend Node externo | Código maestro inicial de administrador | Opcional |
| `CDC_DATA_DIR` / `CDC_UPLOADS_DIR` | Backend Node externo | Rutas para volumen persistente de SQLite y subidas | Opcional |
| `CDC_CLOUD_SYNC_URL` | Backend Node externo | Endpoint HTTPS para sincronización remota | Opcional |
