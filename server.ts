import 'dotenv/config';
import Fastify from 'fastify';
import middie from '@fastify/middie';
import multipart from '@fastify/multipart';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { UPLOADS_DIR, databaseService } from './server/db';
import { initRealtimeServer } from './server/realtime';
import { registerApiRoutes } from './server/routes';

const PORT =
  Number(process.env.APP_PORT) ||
  (process.env.NGINX_PORT ? 3000 : Number(process.env.PORT) || 3000);

async function startServer() {
  databaseService.initialize();

  const app = Fastify({
    logger: false,
    bodyLimit: 50 * 1024 * 1024,
  });

  await app.register(multipart, {
    limits: {
      fileSize: 150 * 1024 * 1024,
    },
  });

  app.setErrorHandler((err: any, _req, reply) => {
    if (err?.code === 'FST_REQ_FILE_TOO_LARGE') {
      return reply.code(413).send({ error: 'El archivo excede el límite máximo permitido de 150 MB.' });
    }
    const status = typeof err?.statusCode === 'number' ? err.statusCode : 500;
    if (status >= 400 && status < 500) {
      return reply.code(status).send({ error: err?.message || 'Solicitud inválida.' });
    }
    console.error('[server error]', err?.message || err);
    return reply.code(500).send({ error: 'Error interno del servidor.' });
  });

  await app.register(middie);

  const allowedCorsOrigins = String(process.env.CORS_ORIGIN || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter((s) => Boolean(s) && s !== '*');

  if (allowedCorsOrigins.length > 0) {
    app.addHook('onRequest', async (req, reply) => {
      const origin = String(req.headers.origin || '').replace(/\/+$/, '');
      if (origin && allowedCorsOrigins.includes(origin)) {
        reply.header('Access-Control-Allow-Origin', origin);
        reply.header('Vary', 'Origin');
        reply.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
        reply.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, x-drive-token');
        if (req.method === 'OPTIONS') {
          return reply.code(204).send();
        }
      }
    });
  }

  // Serve locally uploaded / Drive-cached media assets with HTTP Range (206) support and strict path confinement
  app.route({
    method: ['GET', 'HEAD'],
    url: '/uploads/:filename',
    handler: async (req, reply) => {
      const { filename } = req.params as { filename: string };
      const safeName = path.basename(filename);
      const resolved = path.resolve(UPLOADS_DIR, safeName);
      if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
        return reply.code(404).send({ error: 'Archivo no encontrado.' });
      }
      const stat = fs.statSync(resolved);
      if (!stat.isFile()) {
        return reply.code(404).send({ error: 'Archivo no encontrado.' });
      }

      const ext = path.extname(safeName).toLowerCase();
      const mimeMap: Record<string, string> = {
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.png': 'image/png',
        '.webp': 'image/webp',
        '.gif': 'image/gif',
        '.svg': 'image/svg+xml',
        '.mp3': 'audio/mpeg',
        '.wav': 'audio/wav',
        '.aac': 'audio/aac',
        '.m4a': 'audio/mp4',
        '.ogg': 'audio/ogg',
        '.mp4': 'video/mp4',
        '.m4v': 'video/mp4',
        '.webm': 'video/webm',
        '.mov': 'video/quicktime',
        '.ogv': 'video/ogg',
        '.mkv': 'video/x-matroska',
      };

      const fileSize = stat.size;
      const contentType = mimeMap[ext] || 'application/octet-stream';
      const rangeHeader = req.headers.range;

      reply.header('Content-Type', contentType);
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('Accept-Ranges', 'bytes');
      reply.header('Cache-Control', 'public, max-age=31536000');
      if (ext === '.svg') {
        reply.header('Content-Security-Policy', "sandbox; default-src 'none'");
        reply.header('Content-Disposition', 'attachment');
      }

      if (rangeHeader && fileSize > 0) {
        const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        if (!match) {
          reply.header('Content-Range', `bytes */${fileSize}`);
          return reply.code(416).send();
        }
        let start = match[1] ? parseInt(match[1], 10) : NaN;
        let end = match[2] ? parseInt(match[2], 10) : NaN;

        if (Number.isNaN(start) && !Number.isNaN(end)) {
          start = Math.max(0, fileSize - end);
          end = fileSize - 1;
        } else if (!Number.isNaN(start) && Number.isNaN(end)) {
          end = fileSize - 1;
        }

        if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start > end || end >= fileSize) {
          reply.header('Content-Range', `bytes */${fileSize}`);
          return reply.code(416).send();
        }

        const chunkSize = end - start + 1;
        reply.code(206);
        reply.header('Content-Range', `bytes ${start}-${end}/${fileSize}`);
        reply.header('Content-Length', String(chunkSize));
        if (req.method === 'HEAD') {
          return reply.send();
        }
        return reply.send(fs.createReadStream(resolved, { start, end }));
      }

      reply.header('Content-Length', String(fileSize));
      if (req.method === 'HEAD') {
        return reply.send();
      }
      return reply.send(fs.createReadStream(resolved));
    },
  });

  await registerApiRoutes(app);

  // Attach authoritative WebSocket hub to Fastify's underlying HTTP server
  initRealtimeServer(app.server);

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use((req, res, next) => {
      const url = req.url || '';
      if (url.startsWith('/api/') || url.startsWith('/uploads/') || url.startsWith('/ws')) {
        return next();
      }
      return vite.middlewares(req, res, next);
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const assetsDir = path.resolve(distDir, 'assets');
    const srcAssetsDir = path.resolve(distDir, 'src/assets');
    const indexHtml = path.resolve(distDir, 'index.html');

    const sendIndexHtml = async (_req: any, reply: any) => {
      if (!fs.existsSync(indexHtml)) {
        return reply.code(200).send({
          ok: true,
          service: 'CDC Media Center Backend API',
          message: 'Backend activo. Ejecuta "npm run build" si deseas servir también el frontend desde este servidor.',
        });
      }
      reply
        .code(200)
        .header('Cache-Control', 'public, max-age=0, must-revalidate')
        .type('text/html; charset=utf-8');
      return reply.send(fs.createReadStream(indexHtml));
    };

    const setStaticMime = (reply: any, filePath: string) => {
      if (filePath.endsWith('.js')) reply.type('application/javascript; charset=utf-8');
      else if (filePath.endsWith('.css')) reply.type('text/css; charset=utf-8');
      else if (filePath.endsWith('.html')) reply.type('text/html; charset=utf-8');
      else if (filePath.endsWith('.png')) reply.type('image/png');
      else if (filePath.endsWith('.jpg') || filePath.endsWith('.jpeg')) reply.type('image/jpeg');
      else if (filePath.endsWith('.webp')) reply.type('image/webp');
      else if (filePath.endsWith('.svg')) reply.type('image/svg+xml');
      else if (filePath.endsWith('.ico')) reply.type('image/x-icon');
      else if (filePath.endsWith('.json') || filePath.endsWith('.webmanifest')) reply.type('application/manifest+json');

      const base = path.basename(filePath);
      if (base === 'sw.js' || base.startsWith('workbox-') || base === 'manifest.webmanifest') {
        reply.header('Cache-Control', 'public, max-age=0, must-revalidate');
      }
    };

    app.get('/', sendIndexHtml);
    app.get('/projection', sendIndexHtml);
    app.get('/projection/', sendIndexHtml);
    app.get('/obs/lyrics', sendIndexHtml);
    app.get('/obs/lyrics/', sendIndexHtml);
    app.get('/stage', sendIndexHtml);
    app.get('/stage/', sendIndexHtml);
    app.get('/audio/secondary', sendIndexHtml);
    app.get('/audio/secondary/', sendIndexHtml);

    app.get('/assets/*', async (req, reply) => {
      const rel = (req.params as any)['*'] || '';
      const resolved = path.resolve(assetsDir, rel);
      if (!resolved.startsWith(assetsDir + path.sep) || !fs.existsSync(resolved)) {
        return reply.code(404).send('No encontrado');
      }
      setStaticMime(reply, resolved);
      return reply.code(200).send(fs.createReadStream(resolved));
    });

    app.get('/src/assets/*', async (req, reply) => {
      const rel = (req.params as any)['*'] || '';
      const resolved = path.resolve(srcAssetsDir, rel);
      if (!resolved.startsWith(srcAssetsDir + path.sep) || !fs.existsSync(resolved)) {
        return reply.code(404).send('No encontrado');
      }
      setStaticMime(reply, resolved);
      return reply.code(200).send(fs.createReadStream(resolved));
    });

    app.setNotFoundHandler(async (req, reply) => {
      const reqPath = (req.url || '/').split('?')[0];
      if (reqPath.startsWith('/api/')) {
        return reply.code(404).send({ error: 'Ruta API no encontrada' });
      }
      if (reqPath.startsWith('/uploads/')) {
        return reply.code(404).send({ error: 'Archivo no encontrado.' });
      }
      const rootFile = path.resolve(distDir, reqPath.replace(/^\/+/, ''));
      if (reqPath !== '/' && rootFile.startsWith(distDir + path.sep) && fs.existsSync(rootFile) && fs.statSync(rootFile).isFile()) {
        setStaticMime(reply, rootFile);
        return reply.code(200).send(fs.createReadStream(rootFile));
      }
      return sendIndexHtml(req, reply);
    });
  }

  await app.listen({ port: PORT, host: '0.0.0.0' });
  console.log(`CDC Media Center escuchando en http://0.0.0.0:${PORT}`);

  const shutdown = async () => {
    await app.close().catch(() => {});
    databaseService.close();
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

startServer().catch((err) => {
  console.error('Error al iniciar CDC Media Center:', err);
  process.exit(1);
});
