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

const PORT = 3000;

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

  await app.register(middie);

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
      reply.header('Accept-Ranges', 'bytes');
      reply.header('Cache-Control', 'public, max-age=31536000');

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

    app.get('/assets/*', async (req, reply) => {
      const rel = (req.params as any)['*'] || '';
      const resolved = path.resolve(assetsDir, rel);
      if (!resolved.startsWith(assetsDir + path.sep) || !fs.existsSync(resolved)) {
        return reply.code(404).send('No encontrado');
      }
      if (resolved.endsWith('.js')) reply.type('application/javascript');
      else if (resolved.endsWith('.css')) reply.type('text/css');
      return reply.send(fs.createReadStream(resolved));
    });

    app.get('/src/assets/*', async (req, reply) => {
      const rel = (req.params as any)['*'] || '';
      const resolved = path.resolve(srcAssetsDir, rel);
      if (!resolved.startsWith(srcAssetsDir + path.sep) || !fs.existsSync(resolved)) {
        return reply.code(404).send('No encontrado');
      }
      if (resolved.endsWith('.jpg') || resolved.endsWith('.jpeg')) reply.type('image/jpeg');
      else if (resolved.endsWith('.png')) reply.type('image/png');
      return reply.send(fs.createReadStream(resolved));
    });

    app.setNotFoundHandler(async (req, reply) => {
      if (req.url.startsWith('/api/')) {
        return reply.code(404).send({ error: 'Ruta API no encontrada' });
      }
      const rootFile = path.resolve(distDir, req.url.split('?')[0].replace(/^\//, ''));
      if (req.url !== '/' && rootFile.startsWith(distDir + path.sep) && fs.existsSync(rootFile) && fs.statSync(rootFile).isFile()) {
        if (rootFile.endsWith('.png')) reply.type('image/png');
        else if (rootFile.endsWith('.svg')) reply.type('image/svg+xml');
        else if (rootFile.endsWith('.json') || rootFile.endsWith('.webmanifest')) reply.type('application/manifest+json');
        else if (rootFile.endsWith('.js')) reply.type('application/javascript');
        return reply.send(fs.createReadStream(rootFile));
      }
      const indexHtml = path.resolve(distDir, 'index.html');
      reply.type('text/html');
      return reply.send(fs.createReadStream(indexHtml));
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
