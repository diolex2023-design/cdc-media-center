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

  await app.register(middie);

  const defaultOrigins = ['https://cdc-media-center.vercel.app'];
  const envOrigins = String(process.env.CORS_ORIGIN || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter((s) => Boolean(s) && s !== '*');

  const allowedCorsOrigins = Array.from(new Set([...defaultOrigins, ...envOrigins]));

  app.addHook('onRequest', async (req, reply) => {
    const origin = String(req.headers.origin || '').replace(/\/+$/, '');
    if (origin && allowedCorsOrigins.includes(origin)) {
      reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Vary', 'Origin');
      reply.header('Access-Control-Allow-Credentials', 'true');
      reply.header(
        'Access-Control-Allow-Methods',
        'GET, POST, PUT, PATCH, DELETE, OPTIONS'
      );
      reply.header(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-Requested-With'
      );
    }

    if (req.method === 'OPTIONS') {
      return reply.code(204).send();
    }
  });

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
      reply.header('X-Content-Type-Options
