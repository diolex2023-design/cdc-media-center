import type { FastifyInstance } from 'fastify';
import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import {
  AuthenticatedRequest,
  bootstrapFirstAdmin,
  getSettingValue,
  getUserSessionInfo,
  hasAnyUsers,
  loginWithCredentials,
  loginWithDevPin,
  registerNewUser,
  requireAuth,
  requirePermission,
  userHasPermission,
} from './auth';
import { encryptSecret, hashPassword, timingSafeEqualStrings } from './crypto';
import { UPLOADS_DIR, db, enqueueSync, getSchemaCompatibilityReport, nowIso, uuid, writeAuditLog } from './db';
import {
  broadcastFullState,
  broadcastUiTheme,
  getLiveState,
  updateAudioDeckFromServer,
  updateProjectionFromServer,
} from './realtime';
import { fetchBibleChapterFromSource } from './bibleFetcher';
import { importPresentationBuffer } from './presentation-importer';
import {
  DEFAULT_SANCTUARY_BACKDROP_URL,
  PRESENTATION_SANCTUARY_BACKDROP_URL,
  isSafeAssetUrl as isSafeSharedAssetUrl,
  sanitizeAssetUrl as sanitizeSharedAssetUrl,
} from '../shared/mediaSanitizers';
import {
  AudioCommandSchema,
  AudioOutputCreateSchema,
  AuthBootstrapSchema,
  AuthLoginSchema,
  AuthRegisterSchema,
  BackupRestoreSchema,
  BibleVerseCreateSchema,
  BibleVerseUpdateSchema,
  DriveCacheSchema,
  DriveConnectionCreateSchema,
  EventCreateSchema,
  EventItemsReorderSchema,
  EventStatusUpdateSchema,
  EventUpdateSchema,
  MediaUrlCreateSchema,
  MinistryCreateSchema,
  MinistryMemberInputSchema,
  ObsTemplateCreateSchema,
  PresentationCreateSchema,
  PresentationUpdateSchema,
  RolePermissionToggleSchema,
  SQLITE_ENTITY_REGISTRY,
  SettingsUpdateSchema,
  SongCreateSchema,
  SongUpdateSchema,
  UserCreateSchema,
  UserRoleUpdateSchema,
  YouTubeCreateSchema,
  parseWithSchema,
} from './schema';

const MAX_UPLOAD_BYTES = 150 * 1024 * 1024;

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/avif',
]);

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/aac',
  'audio/mp4',
  'audio/x-m4a',
  'audio/ogg',
  'audio/flac',
  'audio/webm',
]);

const ALLOWED_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
  'video/x-matroska',
  'video/x-m4v',
]);

const SAFE_EXT_BY_TYPE: Record<'image' | 'audio' | 'video', Set<string>> = {
  image: new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.avif']),
  audio: new Set(['.mp3', '.wav', '.aac', '.m4a', '.ogg', '.flac', '.webm']),
  video: new Set(['.mp4', '.m4v', '.webm', '.mov', '.ogv', '.mkv']),
};

const DEFAULT_EXT_BY_TYPE: Record<'image' | 'audio' | 'video', string> = {
  image: '.png',
  audio: '.mp3',
  video: '.mp4',
};

function inferServerMimeFromFilename(filename?: string): string {
  const ext = path.extname(String(filename || '')).toLowerCase();
  const map: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.bmp': 'image/bmp',
    '.avif': 'image/avif',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.aac': 'audio/aac',
    '.m4a': 'audio/mp4',
    '.ogg': 'audio/ogg',
    '.flac': 'audio/flac',
    '.mp4': 'video/mp4',
    '.m4v': 'video/x-m4v',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.ogv': 'video/ogg',
    '.mkv': 'video/x-matroska',
  };
  return map[ext] || '';
}

function normalizeMime(rawMime?: string, filename?: string): string {
  const base = String(rawMime || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const aliases: Record<string, string> = {
    'video/x-mp4': 'video/mp4',
    'application/mp4': 'video/mp4',
    'video/x-quicktime': 'video/quicktime',
    'audio/x-mpeg': 'audio/mpeg',
  };
  const mapped = aliases[base] || base;
  if (mapped && mapped !== 'application/octet-stream') {
    return mapped;
  }
  return inferServerMimeFromFilename(filename) || mapped;
}

function resolveMediaTypeAndPerm(
  mime: string
): { mediaType: 'image' | 'video' | 'audio'; permModule: 'images' | 'videos' | 'audio' } | null {
  if (ALLOWED_IMAGE_MIMES.has(mime)) return { mediaType: 'image', permModule: 'images' };
  if (ALLOWED_VIDEO_MIMES.has(mime)) return { mediaType: 'video', permModule: 'videos' };
  if (ALLOWED_AUDIO_MIMES.has(mime)) return { mediaType: 'audio', permModule: 'audio' };
  return null;
}

function resolveSafeUploadExt(filename: string, mediaType: 'image' | 'audio' | 'video'): string {
  const ext = path.extname(filename || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
  if (ext && SAFE_EXT_BY_TYPE[mediaType].has(ext)) {
    return ext;
  }
  return DEFAULT_EXT_BY_TYPE[mediaType];
}

function bufferMatchesMediaMagicBytes(buf: Buffer, mediaType: 'image' | 'audio' | 'video', ext: string): boolean {
  if (buf.length < 4) return false;
  // Block HTML, XML, SVG, scripts masquerading as binary media
  const headText = buf.subarray(0, Math.min(buf.length, 64)).toString('utf8').trimStart().toLowerCase();
  if (headText.startsWith('<!doctype') || headText.startsWith('<html') || headText.startsWith('<svg') || headText.startsWith('<script') || headText.startsWith('<?xml')) {
    return false;
  }
  const hasAt = (offset: number, ascii: string) =>
    buf.length >= offset + ascii.length && buf.subarray(offset, offset + ascii.length).toString('ascii') === ascii;

  if (mediaType === 'image') {
    if (ext === '.jpg' || ext === '.jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    if (ext === '.png') return buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    if (ext === '.gif') return hasAt(0, 'GIF8');
    if (ext === '.bmp') return buf[0] === 0x42 && buf[1] === 0x4d;
    if (ext === '.webp') return hasAt(0, 'RIFF') && hasAt(8, 'WEBP');
    if (ext === '.avif') return hasAt(4, 'ftyp');
    return false;
  }

  if (mediaType === 'audio') {
    if (ext === '.mp3') {
      return hasAt(0, 'ID3') || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0);
    }
    if (ext === '.wav') return hasAt(0, 'RIFF') && hasAt(8, 'WAVE');
    if (ext === '.ogg') return hasAt(0, 'OggS');
    if (ext === '.flac') return hasAt(0, 'fLaC');
    if (ext === '.m4a') return hasAt(4, 'ftyp');
    if (ext === '.aac') return hasAt(0, 'ADIF') || (buf[0] === 0xff && (buf[1] & 0xf6) === 0xf0) || hasAt(4, 'ftyp');
    if (ext === '.webm') return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
    return false;
  }

  // video
  if (ext === '.mp4' || ext === '.m4v' || ext === '.mov') {
    return (
      hasAt(4, 'ftyp') ||
      hasAt(4, 'moov') ||
      hasAt(4, 'mdat') ||
      hasAt(4, 'wide') ||
      hasAt(4, 'free') ||
      hasAt(4, 'skip') ||
      hasAt(4, 'pnot') ||
      hasAt(4, 'uuid') ||
      buf.toString('ascii').includes('ftyp')
    );
  }
  if (ext === '.webm' || ext === '.mkv') return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  if (ext === '.ogv') return hasAt(0, 'OggS');
  return false;
}

function fileMatchesMediaMagicBytes(filePath: string, mediaType: 'image' | 'audio' | 'video', ext: string): boolean {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(64);
    const bytesRead = fs.readSync(fd, header, 0, 64, 0);
    return bufferMatchesMediaMagicBytes(header.subarray(0, bytesRead), mediaType, ext);
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

const AUTH_RATE_WINDOW_MS = 15 * 60 * 1000;
const AUTH_MAX_ATTEMPTS = 12;
const authAttemptsMap = new Map<string, number[]>();

function isAuthRateLimited(key: string): boolean {
  const now = Date.now();
  if (authAttemptsMap.size > 500) {
    for (const [k, stamps] of authAttemptsMap.entries()) {
      const fresh = stamps.filter((t) => now - t < AUTH_RATE_WINDOW_MS);
      if (fresh.length === 0) authAttemptsMap.delete(k);
      else authAttemptsMap.set(k, fresh);
    }
  }
  const list = (authAttemptsMap.get(key) || []).filter((t) => now - t < AUTH_RATE_WINDOW_MS);
  authAttemptsMap.set(key, list);
  return list.length >= AUTH_MAX_ATTEMPTS;
}

function recordAuthAttempt(key: string): void {
  const now = Date.now();
  const list = (authAttemptsMap.get(key) || []).filter((t) => now - t < AUTH_RATE_WINDOW_MS);
  list.push(now);
  authAttemptsMap.set(key, list);
}

function clearAuthAttempts(key: string): void {
  authAttemptsMap.delete(key);
}

function isSafeAssetUrl(rawUrl: string): boolean {
  return isSafeSharedAssetUrl(rawUrl, false);
}

function sanitizeAssetUrl(rawUrl: unknown, fallback = ''): string {
  const str = String(rawUrl || '').trim();
  if (!str) return fallback;
  return sanitizeSharedAssetUrl(str, false) || fallback;
}

function sanitizeCanvasJsonUrls(raw: unknown): string {
  if (!raw) return '';
  try {
    const obj = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!obj || typeof obj !== 'object') return '';
    if (obj.background && typeof obj.background === 'object') {
      if (obj.background.imageUrl) {
        obj.background.imageUrl = sanitizeAssetUrl(obj.background.imageUrl, '');
      }
      if (obj.background.videoUrl) {
        obj.background.videoUrl = sanitizeAssetUrl(obj.background.videoUrl, '');
      }
    }
    if (Array.isArray(obj.elements)) {
      obj.elements = obj.elements.map((el: any) => {
        if (el && el.type === 'image' && el.src) {
          return { ...el, src: sanitizeAssetUrl(el.src, '') };
        }
        return el;
      });
    }
    return JSON.stringify(obj);
  } catch {
    return typeof raw === 'string' ? raw : '';
  }
}

function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    const host = u.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '0.0.0.0' ||
      host.startsWith('169.254.') ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      host.endsWith('.local') ||
      host.endsWith('.internal')
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function registerApiRoutes(app: FastifyInstance) {
  // Health & Bootstrap Status
  app.get('/api/health', async () => ({ ok: true, runtime: 'fastify-sqlite', time: nowIso() }));

  app.get('/api/auth/bootstrap-status', async () => {
    const rawTheme = getSettingValue('ui_theme', 'original');
    const uiTheme = rawTheme === 'minimalist' || rawTheme === 'colorful' ? rawTheme : 'original';
    return {
      needsBootstrap: !hasAnyUsers(),
      churchName: getSettingValue('church_name', 'Casa de Campeones'),
      uiTheme,
    };
  });

  app.post('/api/auth/bootstrap', async (req, reply) => {
    const rateKey = `bootstrap:${req.ip}`;
    if (isAuthRateLimited(rateKey)) {
      return reply.code(429).send({ error: 'Demasiados intentos. Espera unos minutos antes de reintentar.' });
    }
    recordAuthAttempt(rateKey);
    const parsed = parseWithSchema(AuthBootstrapSchema, req.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error });
    }
    try {
      const result = bootstrapFirstAdmin(
        parsed.data.email,
        parsed.data.displayName || 'Administrador Casa de Campeones',
        parsed.data.password,
        req.ip
      );
      clearAuthAttempts(rateKey);
      return result;
    } catch (err: any) {
      return reply.code(400).send({ error: err.message || 'Error al configurar administrador inicial.' });
    }
  });

  app.post('/api/auth/login', async (req, reply) => {
    const parsed = parseWithSchema(AuthLoginSchema, req.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error });
    }
    const rateKey = `login:${req.ip}:${parsed.data.email.toLowerCase()}`;
    if (isAuthRateLimited(rateKey)) {
      return reply.code(429).send({ error: 'Demasiados intentos fallidos. Espera 15 minutos e intenta nuevamente.' });
    }
    const res = loginWithCredentials(parsed.data.email, parsed.data.password, req.ip);
    if (!res) {
      recordAuthAttempt(rateKey);
      return reply.code(401).send({ error: 'Credenciales inválidas o cuenta desactivada.' });
    }
    clearAuthAttempts(rateKey);
    return res;
  });

  app.post('/api/auth/dev-pin', async (req, reply) => {
    const { pin } = (req.body as any) || {};
    const rateKey = `dev-pin:${req.ip}`;
    if (isAuthRateLimited(rateKey)) {
      return reply.code(429).send({ error: 'Demasiados intentos. Espera 15 minutos e intenta nuevamente.' });
    }
    const res = loginWithDevPin(String(pin || ''), req.ip);
    if (!res) {
      recordAuthAttempt(rateKey);
      return reply.code(401).send({ error: 'PIN de soporte técnico inválido (prueba con 7777).' });
    }
    clearAuthAttempts(rateKey);
    return res;
  });

  app.post('/api/auth/register', async (req, reply) => {
    const rateKey = `register:${req.ip}`;
    if (isAuthRateLimited(rateKey)) {
      return reply.code(429).send({ error: 'Demasiados registros desde esta dirección. Intenta más tarde.' });
    }
    recordAuthAttempt(rateKey);
    const parsed = parseWithSchema(AuthRegisterSchema, req.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error });
    }
    try {
      const res = registerNewUser(parsed.data.email, parsed.data.displayName, parsed.data.password, req.ip);
      clearAuthAttempts(rateKey);
      return res;
    } catch (err: any) {
      const code = err?.statusCode === 409 ? 409 : 400;
      return reply.code(code).send({ error: err.message || 'No se pudo registrar el usuario.' });
    }
  });

  app.get('/api/auth/me', async (req: AuthenticatedRequest, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    return { user };
  });

  app.post('/api/auth/logout', async (req: AuthenticatedRequest, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    writeAuditLog(user.id, user.email, 'LOGOUT', 'Users', user.id, {}, req.ip);
    return { ok: true };
  });

  // Live State & Screen Token verification
  app.get('/api/live/state', async (req: AuthenticatedRequest, reply) => {
    const key = String((req.query as any)?.key || '');
    const requireScreenToken = getSettingValue('require_screen_token', 'false') === 'true';
    const expectedKey = getSettingValue('screen_access_token', '');
    let authUser = null;
    if (req.headers.authorization) {
      authUser = requireAuth(req, reply);
      if (!authUser) return;
    }
    if (!authUser && requireScreenToken && (!expectedKey || !timingSafeEqualStrings(key, expectedKey))) {
      return reply.code(401).send({ error: 'Clave de acceso de pantalla requerida.' });
    }
    return getLiveState();
  });

  // Dashboard Summary
  app.get('/api/dashboard', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'dashboard', 'view');
    if (!user) return;

    const counts = {
      songs: (db.prepare(`SELECT COUNT(*) as c FROM Songs WHERE deleted_at IS NULL`).get() as any).c,
      presentations: (db.prepare(`SELECT COUNT(*) as c FROM Presentations WHERE deleted_at IS NULL`).get() as any).c,
      media: (db.prepare(`SELECT COUNT(*) as c FROM MediaAssets WHERE deleted_at IS NULL`).get() as any).c,
      events: (db.prepare(`SELECT COUNT(*) as c FROM Events WHERE deleted_at IS NULL`).get() as any).c,
      ministries: (db.prepare(`SELECT COUNT(*) as c FROM Ministries WHERE deleted_at IS NULL`).get() as any).c,
      users: (db.prepare(`SELECT COUNT(*) as c FROM Users WHERE deleted_at IS NULL`).get() as any).c,
      pendingSync: (db.prepare(`SELECT COUNT(*) as c FROM SyncQueue WHERE status = 'pending'`).get() as any).c,
    };

    const nonArchivedEvents = db
      .prepare(
        `SELECT e.*, m.name as ministry_name
         FROM Events e LEFT JOIN Ministries m ON m.id = e.ministry_id
         WHERE e.deleted_at IS NULL AND e.status != 'archived'
         ORDER BY e.event_date ASC, e.event_time ASC`
      )
      .all() as any[];

    const nowMs = Date.now();
    const toEventMs = (ev: any) => {
      const timePart = (ev.event_time || '00:00').slice(0, 5);
      const parsed = new Date(`${ev.event_date}T${timePart}:00`).getTime();
      return Number.isFinite(parsed) ? parsed : 0;
    };
    const eventRank = (ev: any) => {
      const ms = toEventMs(ev);
      if (ev.status === 'live') return 0;
      if (ev.status === 'approved' && ms >= nowMs - 60 * 60 * 1000) return 1;
      if (ev.status === 'draft' && ms >= nowMs - 60 * 60 * 1000) return 2;
      if (ev.status === 'approved') return 3;
      return 4;
    };
    const upcomingEvents = [...nonArchivedEvents]
      .sort((a, b) => {
        const ra = eventRank(a);
        const rb = eventRank(b);
        if (ra !== rb) return ra - rb;
        const ma = toEventMs(a);
        const mb = toEventMs(b);
        return ra <= 2 ? ma - mb : mb - ma;
      })
      .slice(0, 5);

    const recentAudits = db
      .prepare(`SELECT id, user_email, action, entity_type, created_at FROM AuditLogs ORDER BY created_at DESC LIMIT 6`)
      .all();

    return {
      counts,
      upcomingEvents,
      recentAudits,
      liveState: getLiveState(),
      churchName: getSettingValue('church_name', 'Casa de Campeones'),
    };
  });

  // ---------------- SONGS ----------------
  app.get('/api/songs', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'songs', 'view');
    if (!user) return;
    const songs = db.prepare(`SELECT * FROM Songs WHERE deleted_at IS NULL ORDER BY title ASC`).all() as any[];
    const sections = db
      .prepare(`SELECT * FROM SongSections WHERE deleted_at IS NULL ORDER BY sort_order ASC`)
      .all() as any[];
    return songs.map((s) => ({
      ...s,
      sections: sections.filter((sec) => sec.song_id === s.id),
    }));
  });

  app.post('/api/songs', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'songs', 'create');
    if (!user) return;
    const parsed = parseWithSchema(SongCreateSchema, req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error });
    const body = parsed.data;
    if (!isSafeAssetUrl(body.background_url)) {
      return reply.code(400).send({ error: 'La URL de fondo de la canción no es válida.' });
    }
    const ts = nowIso();
    const songId = uuid();
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO Songs (id, title, author, musical_key, bpm, category, background_url, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        songId,
        body.title,
        body.author,
        body.musical_key,
        body.bpm,
        body.category,
        sanitizeAssetUrl(body.background_url, DEFAULT_SANCTUARY_BACKDROP_URL),
        ts,
        ts
      );
      body.sections.forEach((sec, idx) => {
        db.prepare(
          `INSERT INTO SongSections (id, song_id, section_type, label, lyrics, chords, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(uuid(), songId, sec.section_type, sec.label || `Estrofa ${idx + 1}`, sec.lyrics, sec.chords, idx, ts, ts);
      });
    });
    tx();
    enqueueSync('Songs', songId, 'create', body, 1);
    writeAuditLog(user.id, user.email, 'CREATE_SONG', 'Songs', songId, { title: body.title }, req.ip);
    return { id: songId };
  });

  app.put('/api/songs/:id', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'songs', 'edit');
    if (!user) return;
    const { id } = req.params as { id: string };
    const parsed = parseWithSchema(SongUpdateSchema, req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error });
    const body = parsed.data;
    if (!isSafeAssetUrl(body.background_url)) {
      return reply.code(400).send({ error: 'La URL de fondo de la canción no es válida.' });
    }
    const existing = db.prepare(`SELECT version FROM Songs WHERE id = ? AND deleted_at IS NULL`).get(id) as any;
    if (!existing) return reply.code(404).send({ error: 'Canción no encontrada.' });
    const ts = nowIso();
    const nextVer = existing.version + 1;
    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE Songs SET title = ?, author = ?, musical_key = ?, bpm = ?, category = ?, background_url = ?, version = ?, updated_at = ? WHERE id = ?`
      ).run(
        body.title,
        body.author,
        body.musical_key,
        body.bpm,
        body.category,
        sanitizeAssetUrl(body.background_url, ''),
        nextVer,
        ts,
        id
      );
      if (Array.isArray((req.body as any)?.sections)) {
        db.prepare(`UPDATE SongSections SET deleted_at = ?, updated_at = ? WHERE song_id = ? AND deleted_at IS NULL`).run(ts, ts, id);
        body.sections.forEach((sec, idx) => {
          db.prepare(
            `INSERT INTO SongSections (id, song_id, section_type, label, lyrics, chords, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(uuid(), id, sec.section_type, sec.label || `Estrofa ${idx + 1}`, sec.lyrics, sec.chords, idx, ts, ts);
        });
      }
    });
    tx();
    enqueueSync('Songs', id, 'update', body, nextVer);
    writeAuditLog(user.id, user.email, 'UPDATE_SONG', 'Songs', id, { title: body.title }, req.ip);
    return { ok: true, version: nextVer };
  });

  app.delete('/api/songs/:id', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'songs', 'delete');
    if (!user) return;
    const { id } = req.params as { id: string };
    const existing = db.prepare(`SELECT id, version FROM Songs WHERE id = ? AND deleted_at IS NULL`).get(id) as
      | { id: string; version: number }
      | undefined;
    if (!existing) return reply.code(404).send({ error: 'Canción no encontrada.' });
    const ts = nowIso();
    const tx = db.transaction(() => {
      db.prepare(`UPDATE Songs SET deleted_at = ?, updated_at = ? WHERE id = ?`).run(ts, ts, id);
      db.prepare(`UPDATE SongSections SET deleted_at = ?, updated_at = ? WHERE song_id = ? AND deleted_at IS NULL`).run(ts, ts, id);
    });
    tx();
    enqueueSync('Songs', id, 'delete', { id }, existing.version || 1);
    writeAuditLog(user.id, user.email, 'DELETE_SONG', 'Songs', id, {}, req.ip);
    return { ok: true };
  });

  // ---------------- BIBLES ----------------
  const BIBLE_VERSION_ORDER = ['RVR1960', 'NVI', 'DHH', 'NTV'];
  const inFlightChapterFetches = new Map<string, Promise<{ fetched: boolean; offlineFallback: boolean }>>();

  function getFetchedChapterSet(): Set<string> {
    try {
      const raw = getSettingValue('bible_fetched_chapters', '[]');
      const arr = JSON.parse(raw);
      return new Set(Array.isArray(arr) ? arr.map(String) : []);
    } catch {
      return new Set();
    }
  }

  function saveFetchedChapterSet(set: Set<string>) {
    const ts = nowIso();
    db.prepare(
      `INSERT INTO Settings (id, key, value_encrypted, is_secret, description, created_at, updated_at)
       VALUES (?, 'bible_fetched_chapters', ?, 0, 'Capítulos bíblicos descargados y cacheados localmente', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_encrypted = excluded.value_encrypted, updated_at = excluded.updated_at`
    ).run(uuid(), JSON.stringify(Array.from(set)), ts, ts);
  }

  app.get('/api/bibles', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'bibles', 'view');
    if (!user) return;
    const rawVersions = db.prepare(`SELECT * FROM BibleVersions WHERE deleted_at IS NULL`).all() as any[];
    const versions = rawVersions.sort((a, b) => {
      const ia = BIBLE_VERSION_ORDER.indexOf(String(a.code || '').toUpperCase());
      const ib = BIBLE_VERSION_ORDER.indexOf(String(b.code || '').toUpperCase());
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return String(a.code || '').localeCompare(String(b.code || ''));
    });
    const books = db.prepare(`SELECT * FROM BibleBooks WHERE deleted_at IS NULL ORDER BY book_order ASC`).all();
    const verses = db.prepare(`SELECT * FROM BibleVerses WHERE deleted_at IS NULL ORDER BY chapter ASC, verse ASC`).all();
    return { versions, books, verses };
  });

  app.get('/api/bibles/chapter', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'bibles', 'view');
    if (!user) return;

    const query = (req.query || {}) as {
      versionId?: string;
      bookId?: string;
      versionCode?: string;
      bookOrder?: string;
      chapter?: string;
      refresh?: string;
      scope?: string;
    };
    const versionId = String(query.versionId || '').trim();
    const bookId = String(query.bookId || '').trim();
    const versionCodeQuery = String(query.versionCode || '').trim().toUpperCase();
    const bookOrderQuery = Number(query.bookOrder || 0);
    const scope = String(query.scope || '').trim().toLowerCase();
    const forceRefresh = query.refresh === '1' || query.refresh === 'true';

    if (scope === 'book') {
      const ver = versionId
        ? (db.prepare(`SELECT id, code, name FROM BibleVersions WHERE id = ? AND deleted_at IS NULL`).get(versionId) as
            | { id: string; code: string; name: string }
            | undefined)
        : (db
            .prepare(`SELECT id, code, name FROM BibleVersions WHERE UPPER(code) = ? AND deleted_at IS NULL`)
            .get(versionCodeQuery) as { id: string; code: string; name: string } | undefined);
      if (!ver) return reply.code(404).send({ error: 'Versión bíblica no encontrada.' });

      const book = bookId
        ? (db
            .prepare(
              `SELECT id, version_id, name, book_order, chapters_count FROM BibleBooks WHERE id = ? AND version_id = ? AND deleted_at IS NULL`
            )
            .get(bookId, ver.id) as
            | { id: string; version_id: string; name: string; book_order: number; chapters_count: number }
            | undefined)
        : (db
            .prepare(
              `SELECT id, version_id, name, book_order, chapters_count FROM BibleBooks WHERE version_id = ? AND book_order = ? AND deleted_at IS NULL`
            )
            .get(ver.id, bookOrderQuery) as
            | { id: string; version_id: string; name: string; book_order: number; chapters_count: number }
            | undefined);
      if (!book) return reply.code(404).send({ error: 'Libro bíblico no encontrado.' });

      const { fetchBibleBookFromSource } = await import('./bibleFetcher');
      const chapters = await fetchBibleBookFromSource(ver.code, book.book_order);
      const chapterEntries = Object.entries(chapters);
      if (chapterEntries.length > 0) {
        const ts = nowIso();
        const findExisting = db.prepare(
          `SELECT id, version FROM BibleVerses WHERE version_id = ? AND book_id = ? AND chapter = ? AND verse = ? AND deleted_at IS NULL LIMIT 1`
        );
        const insertStmt = db.prepare(
          `INSERT INTO BibleVerses (id, version_id, book_id, chapter, verse, text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        );
        const updateStmt = db.prepare(
          `UPDATE BibleVerses SET text = ?, version = ?, updated_at = ? WHERE id = ?`
        );
        const fetchedSet = getFetchedChapterSet();
        const tx = db.transaction(() => {
          for (const [chStr, versesList] of chapterEntries) {
            const chNum = Number(chStr);
            for (const rv of versesList) {
              const existing = findExisting.get(ver.id, book.id, chNum, rv.verse) as
                | { id: string; version: number }
                | undefined;
              if (!existing) {
                insertStmt.run(uuid(), ver.id, book.id, chNum, rv.verse, rv.text, ts, ts);
              } else if (forceRefresh) {
                updateStmt.run(rv.text, (existing.version || 1) + 1, ts, existing.id);
              }
            }
            fetchedSet.add(`${ver.code.toUpperCase()}:${book.book_order}:${chNum}`);
          }
        });
        tx();
        saveFetchedChapterSet(fetchedSet);
      }

      return {
        chapters,
        versionCode: ver.code,
        bookOrder: book.book_order,
        fetched: chapterEntries.length > 0,
      };
    }

    if (!versionId || !bookId) {
      return reply.code(400).send({ error: 'Se requiere versionId y bookId.' });
    }

    const ver = db
      .prepare(`SELECT id, code, name FROM BibleVersions WHERE id = ? AND deleted_at IS NULL`)
      .get(versionId) as { id: string; code: string; name: string } | undefined;
    if (!ver) return reply.code(404).send({ error: 'Versión bíblica no encontrada.' });

    const book = db
      .prepare(`SELECT id, version_id, name, book_order, chapters_count FROM BibleBooks WHERE id = ? AND version_id = ? AND deleted_at IS NULL`)
      .get(bookId, versionId) as
      | { id: string; version_id: string; name: string; book_order: number; chapters_count: number }
      | undefined;
    if (!book) return reply.code(404).send({ error: 'Libro bíblico no encontrado en esa versión.' });

    const parsedCh = Number(query.chapter || 1);
    const ch = Number.isFinite(parsedCh)
      ? Math.max(1, Math.min(book.chapters_count || 1, Math.floor(parsedCh)))
      : 1;

    const chapterKey = `${ver.code.toUpperCase()}:${book.book_order}:${ch}`;
    const fetchedSet = getFetchedChapterSet();
    const needsFetch = forceRefresh || !fetchedSet.has(chapterKey);

    let fetched = false;
    let offlineFallback = false;

    if (needsFetch) {
      let pending = inFlightChapterFetches.get(chapterKey);
      if (!pending) {
        pending = (async () => {
          const remoteVerses = await fetchBibleChapterFromSource(ver.code, book.book_order, ch);
          if (remoteVerses.length === 0) {
            return { fetched: false, offlineFallback: true };
          }
          const ts = nowIso();
          const findExisting = db.prepare(
            `SELECT id, version FROM BibleVerses WHERE version_id = ? AND book_id = ? AND chapter = ? AND verse = ? AND deleted_at IS NULL LIMIT 1`
          );
          const insertStmt = db.prepare(
            `INSERT INTO BibleVerses (id, version_id, book_id, chapter, verse, text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          );
          const updateStmt = db.prepare(
            `UPDATE BibleVerses SET text = ?, version = ?, updated_at = ? WHERE id = ?`
          );

          const tx = db.transaction(() => {
            for (const rv of remoteVerses) {
              const existing = findExisting.get(ver.id, book.id, ch, rv.verse) as
                | { id: string; version: number }
                | undefined;
              if (!existing) {
                insertStmt.run(uuid(), ver.id, book.id, ch, rv.verse, rv.text, ts, ts);
              } else if (forceRefresh) {
                updateStmt.run(rv.text, (existing.version || 1) + 1, ts, existing.id);
              }
            }
          });
          tx();

          const updatedSet = getFetchedChapterSet();
          updatedSet.add(chapterKey);
          saveFetchedChapterSet(updatedSet);
          return { fetched: true, offlineFallback: false };
        })().finally(() => {
          inFlightChapterFetches.delete(chapterKey);
        });
        inFlightChapterFetches.set(chapterKey, pending);
      }

      const outcome = await pending;
      fetched = outcome.fetched;
      offlineFallback = outcome.offlineFallback;
    }

    const verses = db
      .prepare(
        `SELECT * FROM BibleVerses WHERE version_id = ? AND book_id = ? AND chapter = ? AND deleted_at IS NULL ORDER BY verse ASC`
      )
      .all(ver.id, book.id, ch);

    return {
      verses,
      chapter: ch,
      versionCode: ver.code,
      bookName: book.name,
      fetched,
      offlineFallback,
    };
  });

  app.post('/api/bibles/verses', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'bibles', 'create');
    if (!user) return;
    const parsed = parseWithSchema(BibleVerseCreateSchema, req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error });
    const body = parsed.data;
    const ts = nowIso();

    const existing = db
      .prepare(
        `SELECT id, version FROM BibleVerses WHERE version_id = ? AND book_id = ? AND chapter = ? AND verse = ? AND deleted_at IS NULL LIMIT 1`
      )
      .get(body.version_id, body.book_id, body.chapter, body.verse) as { id: string; version: number } | undefined;

    if (existing) {
      const nextVer = (existing.version || 1) + 1;
      db.prepare(`UPDATE BibleVerses SET text = ?, version = ?, updated_at = ? WHERE id = ?`).run(
        body.text,
        nextVer,
        ts,
        existing.id
      );
      enqueueSync('BibleVerses', existing.id, 'update', body, nextVer);
      writeAuditLog(user.id, user.email, 'UPSERT_BIBLE_VERSE', 'BibleVerses', existing.id, {
        chapter: body.chapter,
        verse: body.verse,
      }, req.ip);
      return { id: existing.id, updated: true };
    }

    const id = uuid();
    db.prepare(
      `INSERT INTO BibleVerses (id, version_id, book_id, chapter, verse, text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, body.version_id, body.book_id, body.chapter, body.verse, body.text, ts, ts);
    enqueueSync('BibleVerses', id, 'create', body, 1);
    writeAuditLog(user.id, user.email, 'CREATE_BIBLE_VERSE', 'BibleVerses', id, {
      chapter: body.chapter,
      verse: body.verse,
    }, req.ip);
    return { id, updated: false };
  });

  app.put('/api/bibles/verses/:id', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'bibles', 'edit');
    if (!user) return;
    const { id } = req.params as { id: string };
    const parsed = parseWithSchema(BibleVerseUpdateSchema, req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error });
    const existing = db
      .prepare(`SELECT * FROM BibleVerses WHERE id = ? AND deleted_at IS NULL`)
      .get(id) as any;
    if (!existing) return reply.code(404).send({ error: 'Versículo no encontrado.' });

    const nextChapter = parsed.data.chapter ?? existing.chapter;
    const nextVerse = parsed.data.verse ?? existing.verse;
    const nextVer = (existing.version || 1) + 1;
    const ts = nowIso();

    db.prepare(
      `UPDATE BibleVerses SET chapter = ?, verse = ?, text = ?, version = ?, updated_at = ? WHERE id = ?`
    ).run(nextChapter, nextVerse, parsed.data.text, nextVer, ts, id);

    const updated = db.prepare(`SELECT * FROM BibleVerses WHERE id = ?`).get(id);
    enqueueSync('BibleVerses', id, 'update', parsed.data, nextVer);
    writeAuditLog(user.id, user.email, 'UPDATE_BIBLE_VERSE', 'BibleVerses', id, {
      chapter: nextChapter,
      verse: nextVerse,
    }, req.ip);
    return { ok: true, verse: updated };
  });

  app.delete('/api/bibles/verses/:id', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'bibles', 'delete');
    if (!user) return;
    const { id } = req.params as { id: string };
    const existing = db
      .prepare(`SELECT id, version FROM BibleVerses WHERE id = ? AND deleted_at IS NULL`)
      .get(id) as { id: string; version: number } | undefined;
    if (!existing) return reply.code(404).send({ error: 'Versículo no encontrado.' });

    const ts = nowIso();
    db.prepare(`UPDATE BibleVerses SET deleted_at = ?, updated_at = ? WHERE id = ?`).run(ts, ts, id);
    enqueueSync('BibleVerses', id, 'delete', { id }, existing.version || 1);
    writeAuditLog(user.id, user.email, 'DELETE_BIBLE_VERSE', 'BibleVerses', id, {}, req.ip);
    return { ok: true };
  });

  // ---------------- PRESENTATIONS ----------------
  app.get('/api/presentations', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'presentations', 'view');
    if (!user) return;
    const presentations = db.prepare(`SELECT * FROM Presentations WHERE deleted_at IS NULL ORDER BY updated_at DESC`).all() as any[];
    const slides = db.prepare(`SELECT * FROM Slides WHERE deleted_at IS NULL ORDER BY sort_order ASC`).all() as any[];
    return presentations.map((p) => ({
      ...p,
      slides: slides.filter((s) => s.presentation_id === p.id),
    }));
  });

  const normalizeCanvasJson = (raw: unknown): string => {
    if (!raw) return '';
    if (typeof raw === 'string') return raw;
    try {
      return JSON.stringify(raw);
    } catch {
      return '';
    }
  };

  app.post('/api/presentations', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'presentations', 'create');
    if (!user) return;
    const parsed = parseWithSchema(PresentationCreateSchema, req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error });
    const body = parsed.data;
    for (const sl of body.slides) {
      if (!isSafeAssetUrl(sl.background_url || '') || !isSafeAssetUrl(sl.slide_image_url || '')) {
        return reply.code(400).send({ error: 'Una o más diapositivas contienen una URL no permitida.' });
      }
    }
    const id = uuid();
    const ts = nowIso();
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO Presentations (id, title, description, aspect_ratio, ministry_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(id, body.title, body.description, body.aspect_ratio, body.ministry_id || null, ts, ts);
      body.slides.forEach((sl, idx) => {
        db.prepare(
          `INSERT INTO Slides (id, presentation_id, title, body, notes, background_url, layout_type, render_mode, slide_image_url, canvas_json, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          uuid(),
          id,
          sl.title,
          sl.body,
          sl.notes,
          sanitizeAssetUrl(sl.background_url, PRESENTATION_SANCTUARY_BACKDROP_URL),
          sl.layout_type,
          sl.render_mode || 'text',
          sanitizeAssetUrl(sl.slide_image_url, ''),
          sanitizeCanvasJsonUrls(sl.canvas_json),
          idx,
          ts,
          ts
        );
      });
    });
    tx();
    enqueueSync('Presentations', id, 'create', body, 1);
    writeAuditLog(user.id, user.email, 'CREATE_PRESENTATION', 'Presentations', id, { title: body.title }, req.ip);
    return { id };
  });

  app.post('/api/presentations/import', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'presentations', 'create');
    if (!user) return;

    const data = await req.file();
    if (!data) {
      return reply.code(400).send({ error: 'Selecciona un archivo PDF, PPTX o PPT para importar.' });
    }

    const buffer = await data.toBuffer();
    if (data.file.truncated) {
      return reply.code(413).send({ error: 'El archivo excede el tamaño máximo permitido de 150 MB.' });
    }
    if (!buffer || buffer.length === 0) {
      return reply.code(400).send({ error: 'El archivo seleccionado está vacío.' });
    }

    const customTitle = String((data.fields?.title as any)?.value || '').trim();
    const targetPresentationId = String((data.fields?.presentationId as any)?.value || '').trim();

    try {
      const imported = await importPresentationBuffer(buffer, data.filename || 'presentacion.pdf');
      const ts = nowIso();
      const finalTitle = customTitle || imported.title;

      if (targetPresentationId) {
        const existing = db
          .prepare(`SELECT * FROM Presentations WHERE id = ? AND deleted_at IS NULL`)
          .get(targetPresentationId) as any;
        if (!existing) {
          return reply.code(404).send({ error: 'Presentación destino no encontrada.' });
        }
        const maxOrderRow = db
          .prepare(`SELECT COALESCE(MAX(sort_order), -1) as m FROM Slides WHERE presentation_id = ? AND deleted_at IS NULL`)
          .get(targetPresentationId) as { m: number };
        const startOrder = (maxOrderRow?.m ?? -1) + 1;

        const tx = db.transaction(() => {
          db.prepare(`UPDATE Presentations SET version = version + 1, updated_at = ? WHERE id = ?`).run(
            ts,
            targetPresentationId
          );
          imported.slides.forEach((sl, idx) => {
            db.prepare(
              `INSERT INTO Slides (id, presentation_id, title, body, notes, background_url, layout_type, render_mode, slide_image_url, canvas_json, sort_order, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(
              uuid(),
              targetPresentationId,
              sl.title,
              sl.body,
              sl.notes,
              sl.background_url,
              sl.layout_type,
              sl.render_mode,
              sl.slide_image_url,
              sl.canvas_json,
              startOrder + idx,
              ts,
              ts
            );
          });
        });
        tx();
        writeAuditLog(
          user.id,
          user.email,
          'IMPORT_PRESENTATION',
          'Presentations',
          targetPresentationId,
          { filename: data.filename, count: imported.slides.length, appended: true },
          req.ip
        );
        const slides = db
          .prepare(`SELECT * FROM Slides WHERE presentation_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC`)
          .all(targetPresentationId);
        return { ...existing, slides, importedCount: imported.slides.length };
      }

      const id = uuid();
      const tx = db.transaction(() => {
        db.prepare(
          `INSERT INTO Presentations (id, title, description, aspect_ratio, ministry_id, created_at, updated_at) VALUES (?, ?, ?, '16:9', NULL, ?, ?)`
        ).run(id, finalTitle, imported.description, ts, ts);
        imported.slides.forEach((sl, idx) => {
          db.prepare(
            `INSERT INTO Slides (id, presentation_id, title, body, notes, background_url, layout_type, render_mode, slide_image_url, canvas_json, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            uuid(),
            id,
            sl.title,
            sl.body,
            sl.notes,
            sl.background_url,
            sl.layout_type,
            sl.render_mode,
            sl.slide_image_url,
            sl.canvas_json,
            idx,
            ts,
            ts
          );
        });
      });
      tx();
      enqueueSync('Presentations', id, 'create', { title: finalTitle, count: imported.slides.length }, 1);
      writeAuditLog(
        user.id,
        user.email,
        'IMPORT_PRESENTATION',
        'Presentations',
        id,
        { title: finalTitle, filename: data.filename, count: imported.slides.length },
        req.ip
      );
      const created = db.prepare(`SELECT * FROM Presentations WHERE id = ?`).get(id) as any;
      const slides = db
        .prepare(`SELECT * FROM Slides WHERE presentation_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC`)
        .all(id);
      return { ...created, slides, importedCount: imported.slides.length };
    } catch (err: any) {
      return reply.code(422).send({
        error: err?.message || 'No se pudo procesar el archivo seleccionado.',
      });
    }
  });

  app.put('/api/presentations/:id', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'presentations', 'edit');
    if (!user) return;
    const { id } = req.params as { id: string };
    const existing = db
      .prepare(`SELECT version FROM Presentations WHERE id = ? AND deleted_at IS NULL`)
      .get(id) as { version: number } | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Presentación no encontrada.' });
    }
    const parsed = parseWithSchema(PresentationUpdateSchema, req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error });
    const body = parsed.data;
    for (const sl of body.slides) {
      if (!isSafeAssetUrl(sl.background_url || '') || !isSafeAssetUrl(sl.slide_image_url || '')) {
        return reply.code(400).send({ error: 'Una o más diapositivas contienen una URL no permitida.' });
      }
    }
    const ts = nowIso();
    const nextVer = (existing.version || 1) + 1;
    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE Presentations SET title = ?, description = ?, aspect_ratio = ?, version = ?, updated_at = ? WHERE id = ?`
      ).run(body.title, body.description, body.aspect_ratio, nextVer, ts, id);
      if (Array.isArray((req.body as any)?.slides)) {
        db.prepare(`UPDATE Slides SET deleted_at = ?, updated_at = ? WHERE presentation_id = ? AND deleted_at IS NULL`).run(ts, ts, id);
        body.slides.forEach((sl, idx) => {
          db.prepare(
            `INSERT INTO Slides (id, presentation_id, title, body, notes, background_url, layout_type, render_mode, slide_image_url, canvas_json, sort_order, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            uuid(),
            id,
            sl.title,
            sl.body,
            sl.notes,
            sanitizeAssetUrl(sl.background_url, ''),
            sl.layout_type || 'center',
            sl.render_mode || 'text',
            sanitizeAssetUrl(sl.slide_image_url, ''),
            sanitizeCanvasJsonUrls(sl.canvas_json),
            idx,
            ts,
            ts
          );
        });
      }
    });
    tx();
    enqueueSync('Presentations', id, 'update', body, nextVer);
    writeAuditLog(user.id, user.email, 'UPDATE_PRESENTATION', 'Presentations', id, { title: body.title }, req.ip);
    return { ok: true, version: nextVer };
  });

  app.delete('/api/presentations/:id', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'presentations', 'delete');
    if (!user) return;
    const { id } = req.params as { id: string };
    const existing = db
      .prepare(`SELECT id, version FROM Presentations WHERE id = ? AND deleted_at IS NULL`)
      .get(id) as { id: string; version: number } | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Presentación no encontrada.' });
    }
    const ts = nowIso();
    const tx = db.transaction(() => {
      db.prepare(`UPDATE Presentations SET deleted_at = ?, updated_at = ? WHERE id = ?`).run(ts, ts, id);
      db.prepare(`UPDATE Slides SET deleted_at = ?, updated_at = ? WHERE presentation_id = ? AND deleted_at IS NULL`).run(ts, ts, id);
    });
    tx();
    enqueueSync('Presentations', id, 'delete', { id }, existing.version || 1);
    writeAuditLog(user.id, user.email, 'DELETE_PRESENTATION', 'Presentations', id, {}, req.ip);
    return { ok: true };
  });

  // ---------------- MEDIA (IMAGES, VIDEOS, ANNOUNCEMENTS, AUDIO, YOUTUBE) ----------------
  app.get('/api/media', async (req: AuthenticatedRequest, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    const mediaType = String((req.query as any)?.type || '').trim();
    if (mediaType === 'announcement') {
      if (
        !userHasPermission(user, 'announcements', 'view') &&
        !userHasPermission(user, 'images', 'view') &&
        !userHasPermission(user, 'videos', 'view')
      ) {
        return reply.code(403).send({ error: 'Sin privilegios para ver anuncios multimedia.' });
      }
      return db
        .prepare(
          `SELECT * FROM MediaAssets WHERE category = 'announcement' AND media_type IN ('image', 'video') AND deleted_at IS NULL ORDER BY created_at DESC`
        )
        .all();
    }
    if (mediaType) {
      const permMap: Record<string, 'images' | 'videos' | 'audio' | 'youtube'> = {
        image: 'images',
        video: 'videos',
        audio: 'audio',
        youtube: 'youtube',
      };
      const mod = permMap[mediaType];
      if (!mod) {
        return reply.code(400).send({ error: 'Tipo de recurso multimedia inválido.' });
      }
      if (!userHasPermission(user, mod, 'view')) {
        return reply.code(403).send({ error: 'Sin privilegios para ver esta categoría multimedia.' });
      }
      return db
        .prepare(`SELECT * FROM MediaAssets WHERE media_type = ? AND deleted_at IS NULL ORDER BY created_at DESC`)
        .all(mediaType);
    }

    const allowedTypes: string[] = [];
    if (userHasPermission(user, 'images', 'view')) allowedTypes.push('image');
    if (userHasPermission(user, 'videos', 'view')) allowedTypes.push('video');
    if (userHasPermission(user, 'audio', 'view')) allowedTypes.push('audio');
    if (userHasPermission(user, 'youtube', 'view')) allowedTypes.push('youtube');
    const allowAnnouncements = userHasPermission(user, 'announcements', 'view');
    if (allowedTypes.length === 0 && !allowAnnouncements) {
      return reply.code(403).send({ error: 'Sin privilegios para ver recursos multimedia.' });
    }
    if (allowedTypes.length === 0 && allowAnnouncements) {
      return db
        .prepare(
          `SELECT * FROM MediaAssets WHERE deleted_at IS NULL AND category = 'announcement' AND media_type IN ('image', 'video') ORDER BY created_at DESC`
        )
        .all();
    }
    const placeholders = allowedTypes.map(() => '?').join(', ');
    if (allowAnnouncements) {
      return db
        .prepare(
          `SELECT * FROM MediaAssets WHERE deleted_at IS NULL AND (media_type IN (${placeholders}) OR (category = 'announcement' AND media_type IN ('image', 'video'))) ORDER BY created_at DESC`
        )
        .all(...allowedTypes);
    }
    return db
      .prepare(`SELECT * FROM MediaAssets WHERE deleted_at IS NULL AND media_type IN (${placeholders}) ORDER BY created_at DESC`)
      .all(...allowedTypes);
  });

  app.post('/api/media/upload', async (req: AuthenticatedRequest, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;

    const data = await req.file();
    if (!data) return reply.code(400).send({ error: 'Archivo requerido.' });

    const mime = normalizeMime(data.mimetype, data.filename);
    const resolved = resolveMediaTypeAndPerm(mime);
    if (!resolved) {
      data.file.resume();
      return reply.code(400).send({
        error: 'Tipo de archivo no permitido. Usa imágenes (JPG, PNG, WebP, GIF), audio (MP3, WAV, AAC, M4A, OGG) o video (MP4, WebM, MOV).',
      });
    }

    const preCategory = String((data.fields?.category as any)?.value || (req.query as any)?.category || '')
      .trim()
      .toLowerCase();
    const hasUploadPermission =
      userHasPermission(user, resolved.permModule, 'create') ||
      (preCategory === 'announcement' &&
        (resolved.mediaType === 'image' || resolved.mediaType === 'video') &&
        userHasPermission(user, 'announcements', 'create')) ||
      (!preCategory &&
        (resolved.mediaType === 'image' || resolved.mediaType === 'video') &&
        userHasPermission(user, 'announcements', 'create'));
    if (!hasUploadPermission) {
      data.file.resume();
      return reply.code(403).send({ error: 'Sin privilegios para subir archivos en esta categoría.' });
    }

    const { mediaType } = resolved;
    const ext = resolveSafeUploadExt(data.filename, mediaType);
    const storedName = `${uuid()}${ext}`;
    const destPath = path.resolve(UPLOADS_DIR, storedName);
    if (!destPath.startsWith(UPLOADS_DIR + path.sep)) {
      data.file.resume();
      return reply.code(400).send({ error: 'Ruta de archivo inválida.' });
    }

    try {
      await pipeline(data.file, fs.createWriteStream(destPath));
    } catch {
      try {
        if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
      } catch {
        // ignore cleanup error
      }
      return reply.code(500).send({ error: 'No se pudo guardar el archivo subido.' });
    }

    if (data.file.truncated) {
      try {
        if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
      } catch {
        // ignore cleanup error
      }
      return reply.code(413).send({ error: 'El archivo excede el límite máximo permitido de 150 MB.' });
    }

    const stat = fs.statSync(destPath);
    if (stat.size === 0) {
      try {
        fs.unlinkSync(destPath);
      } catch {
        // ignore
      }
      return reply.code(400).send({ error: 'El archivo subido está vacío.' });
    }

    if (!fileMatchesMediaMagicBytes(destPath, mediaType, ext)) {
      try {
        fs.unlinkSync(destPath);
      } catch {
        // ignore
      }
      return reply.code(400).send({
        error: 'El contenido real del archivo no coincide con el formato multimedia declarado.',
      });
    }

    const id = uuid();
    const ts = nowIso();
    const rawTitle = String((data.fields?.title as any)?.value || data.filename.replace(/\.[^.]+$/, '') || 'Archivo').trim();
    const title = rawTitle.slice(0, 200) || 'Archivo';
    const category = String((data.fields?.category as any)?.value || 'general').trim().slice(0, 80) || 'general';
    if (
      !userHasPermission(user, resolved.permModule, 'create') &&
      !(category === 'announcement' && userHasPermission(user, 'announcements', 'create'))
    ) {
      try {
        if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
      } catch {
        // ignore cleanup
      }
      return reply.code(403).send({ error: 'Sin privilegios para subir archivos en esta categoría.' });
    }
    const url = `/uploads/${storedName}`;

    try {
      db.prepare(
        `INSERT INTO MediaAssets (id, title, media_type, source_type, url, mime_type, file_size, category, offline_cached, created_at, updated_at)
         VALUES (?, ?, ?, 'local', ?, ?, ?, ?, 1, ?, ?)`
      ).run(id, title, mediaType, url, mime, stat.size, category, ts, ts);
    } catch (err) {
      try {
        if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
      } catch {
        // ignore
      }
      throw err;
    }

    enqueueSync('MediaAssets', id, 'create', { id, title, mediaType, category, url }, 1);
    writeAuditLog(user.id, user.email, 'UPLOAD_MEDIA', 'MediaAssets', id, { title, mime, category, size: stat.size }, req.ip);
    return { id, title, media_type: mediaType, category, url, mime_type: mime, file_size: stat.size };
  });

  app.get('/api/media/youtube/search', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'youtube', 'view');
    if (!user) return;
    const rawQ = String((req.query as any)?.q || '').trim();
    if (rawQ.length < 2) {
      return reply.code(400).send({ error: 'Escribe al menos 2 caracteres para buscar en YouTube.' });
    }
    const query = rawQ.slice(0, 160);

    type YtResult = {
      videoId: string;
      title: string;
      channel: string;
      duration: string;
      views: string;
      thumbnail: string;
      url: string;
    };

    const collectVideoRenderers = (root: unknown, limit = 12): YtResult[] => {
      const seen = new Set<string>();
      const out: YtResult[] = [];
      const walk = (node: unknown) => {
        if (!node || typeof node !== 'object' || out.length >= limit) return;
        const rec = node as Record<string, any>;
        const vr = rec.videoRenderer;
        if (vr && typeof vr.videoId === 'string' && !seen.has(vr.videoId)) {
          seen.add(vr.videoId);
          const videoId = String(vr.videoId);
          const title = Array.isArray(vr.title?.runs)
            ? vr.title.runs.map((r: any) => r?.text || '').join('').trim()
            : String(vr.title?.simpleText || `YouTube · ${videoId}`);
          const channel = String(
            vr.ownerText?.runs?.[0]?.text || vr.longBylineText?.runs?.[0]?.text || vr.shortBylineText?.runs?.[0]?.text || ''
          );
          const duration = String(
            vr.lengthText?.simpleText ||
              (Array.isArray(vr.lengthText?.runs) ? vr.lengthText.runs.map((r: any) => r?.text || '').join('') : '') ||
              ''
          );
          const views = String(vr.shortViewCountText?.simpleText || vr.viewCountText?.simpleText || '');
          const thumbs = vr.thumbnail?.thumbnails;
          const rawThumb =
            Array.isArray(thumbs) && thumbs.length > 0 ? String(thumbs[thumbs.length - 1]?.url || '') : '';
          const fallbackThumb = `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`;
          const thumbnail = /^https:\/\//i.test(rawThumb) ? rawThumb : fallbackThumb;

          out.push({
            videoId,
            title: title || `YouTube · ${videoId}`,
            channel,
            duration,
            views,
            thumbnail,
            url: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
          });
          return;
        }
        if (Array.isArray(node)) {
          for (const item of node) {
            if (out.length >= limit) break;
            walk(item);
          }
        } else {
          for (const val of Object.values(rec)) {
            if (out.length >= limit) break;
            if (val && typeof val === 'object') walk(val);
          }
        }
      };
      walk(root);
      return out;
    };

    const queryInnertube = async (clientName: 'WEB' | 'MWEB', clientVersion: string, withVideoFilter: boolean) => {
      const ytRes = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent':
            clientName === 'MWEB'
              ? 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
              : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Origin: 'https://www.youtube.com',
          Referer: 'https://www.youtube.com/',
          'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
        },
        body: JSON.stringify({
          context: {
            client: {
              clientName,
              clientVersion,
              hl: 'es',
              gl: 'MX',
            },
          },
          query,
          ...(withVideoFilter ? { params: 'EgIQAQ%3D%3D' } : {}),
        }),
        signal: AbortSignal.timeout(9000),
      });
      if (!ytRes.ok) return [] as YtResult[];
      const data = await ytRes.json();
      return collectVideoRenderers(data, 12);
    };

    try {
      const apiKey = process.env.YOUTUBE_API_KEY?.trim();
      if (apiKey) {
        const apiUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=12&q=${encodeURIComponent(
          query
        )}&key=${encodeURIComponent(apiKey)}`;
        const apiRes = await fetch(apiUrl, { signal: AbortSignal.timeout(8000) });
        if (apiRes.ok) {
          const json = (await apiRes.json()) as any;
          const results = (json.items || [])
            .filter((it: any) => it?.id?.videoId)
            .map((it: any) => ({
              videoId: String(it.id.videoId),
              title: String(it.snippet?.title || ''),
              channel: String(it.snippet?.channelTitle || ''),
              duration: '',
              views: '',
              thumbnail: (() => {
                const candidate = String(
                  it.snippet?.thumbnails?.high?.url || it.snippet?.thumbnails?.medium?.url || ''
                );
                return /^https:\/\//i.test(candidate)
                  ? candidate
                  : `https://i.ytimg.com/vi/${encodeURIComponent(it.id.videoId)}/hqdefault.jpg`;
              })(),
              url: `https://www.youtube.com/watch?v=${encodeURIComponent(it.id.videoId)}`,
            }));
          if (results.length > 0) return { results };
        }
      }

      let results = await queryInnertube('WEB', '2.20241126.01.00', true);
      if (results.length === 0) {
        results = await queryInnertube('WEB', '2.20241126.01.00', false);
      }
      if (results.length === 0) {
        results = await queryInnertube('MWEB', '2.20241126.01.00', false);
      }

      return { results };
    } catch {
      return reply.code(503).send({
        error: 'No se pudo conectar con YouTube para buscar. Verifica la conexión o pega la URL manualmente.',
      });
    }
  });

  app.post('/api/media/youtube', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'youtube', 'create');
    if (!user) return;
    const parsed = parseWithSchema(YouTubeCreateSchema, req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error });
    const body = parsed.data;
    const id = uuid();
    const ts = nowIso();
    const cleanUrl = `https://www.youtube.com/watch?v=${body.youtubeId}`;
    db.prepare(
      `INSERT INTO MediaAssets (id, title, media_type, source_type, url, mime_type, category, youtube_id, offline_cached, created_at, updated_at)
       VALUES (?, ?, 'youtube', 'youtube', ?, 'video/youtube', ?, ?, 0, ?, ?)`
    ).run(id, body.title || `YouTube · ${body.youtubeId}`, cleanUrl, body.category, body.youtubeId, ts, ts);
    enqueueSync('MediaAssets', id, 'create', { id, youtubeId: body.youtubeId }, 1);
    writeAuditLog(user.id, user.email, 'ADD_YOUTUBE', 'MediaAssets', id, { youtubeId: body.youtubeId }, req.ip);
    return { id, youtube_id: body.youtubeId, url: cleanUrl };
  });

  app.post('/api/media/url', async (req: AuthenticatedRequest, reply) => {
    const parsedBody = parseWithSchema(MediaUrlCreateSchema, req.body || {});
    if (!parsedBody.success) {
      return reply.code(400).send({ error: parsedBody.error });
    }
    const body = parsedBody.data;
    const rawType = String(body.media_type || body.mediaType || body.category || 'image').toLowerCase();
    const mediaType = rawType === 'video' ? 'video' : rawType === 'audio' ? 'audio' : 'image';
    const permModule = mediaType === 'video' ? 'videos' : mediaType === 'audio' ? 'audio' : 'images';
    const isAnnouncementUrl = String(body.category || '').trim().toLowerCase() === 'announcement';
    const user = requireAuth(req, reply);
    if (!user) return;
    if (
      !userHasPermission(user, permModule, 'create') &&
      !(isAnnouncementUrl && (mediaType === 'image' || mediaType === 'video') && userHasPermission(user, 'announcements', 'create'))
    ) {
      return reply.code(403).send({ error: 'Sin privilegios para agregar multimedia en esta categoría.' });
    }

    const rawUrl = body.url;
    if (!isSafeAssetUrl(rawUrl)) {
      return reply.code(400).send({ error: 'La URL debe comenzar con http:// o https://.' });
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      return reply.code(400).send({ error: 'Ingresa una URL válida (https://...).' });
    }
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      return reply.code(400).send({ error: 'La URL debe comenzar con http:// o https://.' });
    }

    const id = uuid();
    const ts = nowIso();
    const title = String(body.title || (mediaType === 'video' ? 'Video remoto' : 'Imagen remota')).trim().slice(0, 200);
    const category = String(body.category || mediaType).trim().slice(0, 80);
    const mime = mediaType === 'video' ? 'video/mp4' : mediaType === 'audio' ? 'audio/mpeg' : 'image/jpeg';

    db.prepare(
      `INSERT INTO MediaAssets (id, title, media_type, source_type, url, mime_type, category, offline_cached, created_at, updated_at)
       VALUES (?, ?, ?, 'remote', ?, ?, ?, 0, ?, ?)`
    ).run(id, title, mediaType, parsedUrl.toString(), mime, category, ts, ts);

    enqueueSync('MediaAssets', id, 'create', { id, title, mediaType, category, url: parsedUrl.toString() }, 1);
    writeAuditLog(user.id, user.email, 'ADD_MEDIA_URL', 'MediaAssets', id, { title, mediaType, category }, req.ip);
    return { id, title, media_type: mediaType, category, url: parsedUrl.toString() };
  });

  app.delete('/api/media/:id', async (req: AuthenticatedRequest, reply) => {
    const { id } = req.params as { id: string };
    const existing = db
      .prepare(`SELECT media_type, category FROM MediaAssets WHERE id = ? AND deleted_at IS NULL`)
      .get(id) as { media_type?: string; category?: string } | undefined;
    const permModule =
      existing?.media_type === 'youtube'
        ? 'youtube'
        : existing?.media_type === 'video'
        ? 'videos'
        : existing?.media_type === 'audio'
        ? 'audio'
        : 'images';
    const user = requireAuth(req, reply);
    if (!user) return;
    if (
      !userHasPermission(user, permModule, 'delete') &&
      !(existing?.category === 'announcement' && userHasPermission(user, 'announcements', 'delete'))
    ) {
      return reply.code(403).send({ error: 'Sin privilegios para eliminar este recurso multimedia.' });
    }
    if (!existing) return reply.code(404).send({ error: 'Recurso multimedia no encontrado.' });
    const ts = nowIso();
    db.prepare(`UPDATE MediaAssets SET deleted_at = ?, updated_at = ? WHERE id = ?`).run(ts, ts, id);
    enqueueSync('MediaAssets', id, 'delete', { id }, 1);
    writeAuditLog(user.id, user.email, 'DELETE_MEDIA', 'MediaAssets', id, {}, req.ip);
    return { ok: true };
  });

  // ---------------- GOOGLE DRIVE CONNECTIONS & LOCAL CACHE ----------------
  app.get('/api/drive/connections', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'drive', 'view');
    if (!user) return;
    return db.prepare(`SELECT * FROM DriveConnections WHERE deleted_at IS NULL ORDER BY updated_at DESC`).all();
  });

  app.post('/api/drive/connections', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'drive', 'operate');
    if (!user) return;
    const parsed = parseWithSchema(DriveConnectionCreateSchema, req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error });
    const body = parsed.data;
    const id = uuid();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO DriveConnections (id, user_id, account_email, folder_id, folder_name, status, last_sync_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'connected', ?, ?, ?)`
    ).run(id, user.id, body.accountEmail, body.folderId, body.folderName, ts, ts, ts);
    writeAuditLog(user.id, user.email, 'DRIVE_CONNECT', 'DriveConnections', id, { accountEmail: body.accountEmail }, req.ip);
    return { id };
  });

  // Downloads a selected Drive file directly to local UPLOADS_DIR for offline availability
  app.post('/api/drive/cache', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'drive', 'operate');
    if (!user) return;
    const driveToken = req.headers['x-drive-token'] as string | undefined;
    if (!driveToken) {
      return reply.code(400).send({ error: 'Token de Google Drive requerido.' });
    }
    const parsed = parseWithSchema(DriveCacheSchema, req.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error });
    }
    const body = parsed.data;
    const mime = normalizeMime(body.mimeType);
    const resolved = resolveMediaTypeAndPerm(mime);
    if (!resolved) {
      return reply.code(400).send({ error: 'Solo se permite importar archivos válidos de imagen rasterizada, audio o video.' });
    }

    const driveUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(body.fileId)}?alt=media`;
    let res: Response;
    try {
      res = await fetch(driveUrl, {
        headers: { Authorization: `Bearer ${driveToken}` },
        redirect: 'error',
        signal: AbortSignal.timeout(30000),
      });
    } catch {
      return reply.code(502).send({ error: 'Tiempo de espera agotado o error de red conectando con Google Drive.' });
    }
    if (!res.ok || !res.body) {
      return reply.code(502).send({ error: 'No se pudo descargar el archivo desde Google Drive.' });
    }

    const declaredLen = Number(res.headers.get('content-length') || 0);
    if (declaredLen > MAX_UPLOAD_BYTES) {
      return reply.code(413).send({ error: 'El archivo de Google Drive excede el límite máximo de 150 MB.' });
    }

    const { mediaType } = resolved;
    const ext = resolveSafeUploadExt(body.name || '', mediaType);
    const storedName = `${uuid()}${ext}`;
    const destPath = path.resolve(UPLOADS_DIR, storedName);
    if (!destPath.startsWith(UPLOADS_DIR + path.sep)) {
      return reply.code(400).send({ error: 'Ruta de destino inválida.' });
    }

    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength === 0) {
      return reply.code(400).send({ error: 'El archivo descargado está vacío.' });
    }
    if (arrayBuf.byteLength > MAX_UPLOAD_BYTES) {
      return reply.code(413).send({ error: 'El archivo de Google Drive excede el límite máximo de 150 MB.' });
    }

    const rawBuf = Buffer.from(arrayBuf);
    if (!bufferMatchesMediaMagicBytes(rawBuf, mediaType, ext)) {
      return reply.code(400).send({
        error: 'El archivo importado desde Google Drive no coincide con un formato multimedia válido.',
      });
    }

    fs.writeFileSync(destPath, rawBuf);

    const id = uuid();
    const ts = nowIso();
    const url = `/uploads/${storedName}`;
    try {
      db.prepare(
        `INSERT INTO MediaAssets (id, title, media_type, source_type, url, mime_type, file_size, category, drive_file_id, offline_cached, created_at, updated_at)
         VALUES (?, ?, ?, 'drive', ?, ?, ?, 'drive', ?, 1, ?, ?)`
      ).run(id, body.name || 'Archivo de Drive', mediaType, url, mime, arrayBuf.byteLength, body.fileId, ts, ts);
    } catch (err) {
      try {
        if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
      } catch {
        // ignore
      }
      throw err;
    }

    enqueueSync('MediaAssets', id, 'create', { id, driveFileId: body.fileId, url }, 1);
    writeAuditLog(user.id, user.email, 'DRIVE_IMPORT_MEDIA', 'MediaAssets', id, { fileId: body.fileId, name: body.name }, req.ip);
    return { id, url, title: body.name, media_type: mediaType };
  });

  // ---------------- EVENTS & SERVICES ----------------
  app.get('/api/events', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'events', 'view');
    if (!user) return;
    const events = db
      .prepare(
        `SELECT e.*, m.name as ministry_name
         FROM Events e LEFT JOIN Ministries m ON m.id = e.ministry_id
         WHERE e.deleted_at IS NULL ORDER BY e.event_date DESC, e.event_time ASC`
      )
      .all() as any[];
    const items = db.prepare(`SELECT * FROM EventItems WHERE deleted_at IS NULL ORDER BY sort_order ASC`).all() as any[];
    const members = db.prepare(`SELECT * FROM EventMembers WHERE deleted_at IS NULL`).all() as any[];
    return events.map((ev) => ({
      ...ev,
      items: items.filter((it) => it.event_id === ev.id),
      members: members.filter((mb) => mb.event_id === ev.id),
    }));
  });

  app.post('/api/events', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'events', 'create');
    if (!user) return;
    const parsed = parseWithSchema(EventCreateSchema, req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error });
    const body = parsed.data;
    if (body.ministry_id) {
      const m = db.prepare(`SELECT id FROM Ministries WHERE id = ? AND deleted_at IS NULL`).get(body.ministry_id);
      if (!m) return reply.code(400).send({ error: 'El ministerio seleccionado no existe.' });
    }
    const id = uuid();
    const ts = nowIso();
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO Events (id, name, event_date, event_time, ministry_id, responsible_user_id, status, screen_config_json, audio_config_json, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?)`
      ).run(
        id,
        body.name,
        body.event_date,
        body.event_time,
        body.ministry_id || null,
        body.responsible_user_id || user.id,
        JSON.stringify(body.screen_config || {}),
        JSON.stringify(body.audio_config || {}),
        body.notes,
        ts,
        ts
      );
      if (Array.isArray(body.items)) {
        body.items.forEach((it, idx) => {
          db.prepare(
            `INSERT INTO EventItems (id, event_id, item_type, reference_id, title, subtitle, payload_json, sort_order, duration_sec, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(uuid(), id, it.item_type, it.reference_id || '', it.title, it.subtitle, JSON.stringify(it.payload || {}), idx, it.duration_sec, ts, ts);
        });
      }
      if (Array.isArray(body.members)) {
        body.members.forEach((mb) => {
          db.prepare(
            `INSERT INTO EventMembers (id, event_id, user_id, member_name, role_label, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
          ).run(uuid(), id, mb.user_id || null, mb.member_name, mb.role_label, ts, ts);
        });
      }
    });
    tx();
    enqueueSync('Events', id, 'create', body, 1);
    writeAuditLog(user.id, user.email, 'CREATE_EVENT', 'Events', id, { name: body.name }, req.ip);
    return { id };
  });

  app.put('/api/events/:id', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'events', 'edit');
    if (!user) return;
    const { id } = req.params as { id: string };
    const existing = db
      .prepare(`SELECT version FROM Events WHERE id = ? AND deleted_at IS NULL`)
      .get(id) as { version: number } | undefined;
    if (!existing) return reply.code(404).send({ error: 'Evento no encontrado.' });
    const parsed = parseWithSchema(EventUpdateSchema, req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error });
    const body = parsed.data;
    if (body.ministry_id) {
      const m = db.prepare(`SELECT id FROM Ministries WHERE id = ? AND deleted_at IS NULL`).get(body.ministry_id);
      if (!m) return reply.code(400).send({ error: 'El ministerio seleccionado no existe.' });
    }
    const ts = nowIso();
    const nextVer = (existing.version || 1) + 1;
    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE Events SET name = ?, event_date = ?, event_time = ?, ministry_id = ?, notes = ?, version = ?, updated_at = ? WHERE id = ?`
      ).run(body.name, body.event_date, body.event_time, body.ministry_id || null, body.notes, nextVer, ts, id);
      if (Array.isArray(body.items)) {
        db.prepare(`UPDATE EventItems SET deleted_at = ?, updated_at = ? WHERE event_id = ? AND deleted_at IS NULL`).run(ts, ts, id);
        body.items.forEach((it, idx) => {
          db.prepare(
            `INSERT INTO EventItems (id, event_id, item_type, reference_id, title, subtitle, payload_json, sort_order, duration_sec, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(uuid(), id, it.item_type, it.reference_id || '', it.title, it.subtitle, typeof it.payload_json === 'string' ? it.payload_json : JSON.stringify(it.payload || {}), idx, it.duration_sec, ts, ts);
        });
      }
      if (Array.isArray(body.members)) {
        db.prepare(`UPDATE EventMembers SET deleted_at = ?, updated_at = ? WHERE event_id = ? AND deleted_at IS NULL`).run(ts, ts, id);
        body.members.forEach((mb) => {
          db.prepare(
            `INSERT INTO EventMembers (id, event_id, user_id, member_name, role_label, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
          ).run(uuid(), id, mb.user_id || null, mb.member_name, mb.role_label, ts, ts);
        });
      }
    });
    tx();
    enqueueSync('Events', id, 'update', body, nextVer);
    return { ok: true, version: nextVer };
  });

  app.patch('/api/events/:id/items/reorder', async (req: AuthenticatedRequest, reply) => {
    const user = requireAuth(req, reply);
    if (!user) return;
    if (!userHasPermission(user, 'events', 'edit') && !userHasPermission(user, 'events', 'operate')) {
      return reply.code(403).send({ error: 'Sin privilegios para reordenar la escaleta del evento.' });
    }
    const { id } = req.params as { id: string };
    const existingEvent = db.prepare(`SELECT id FROM Events WHERE id = ? AND deleted_at IS NULL`).get(id) as
      | { id: string }
      | undefined;
    if (!existingEvent) {
      return reply.code(404).send({ error: 'Evento no encontrado.' });
    }
    const parsed = parseWithSchema(EventItemsReorderSchema, req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error });

    const currentItems = db
      .prepare(`SELECT id FROM EventItems WHERE event_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC`)
      .all(id) as Array<{ id: string }>;
    const validIds = new Set(currentItems.map((it) => it.id));
    const orderedIds: string[] = [];
    const seen = new Set<string>();
    for (const rawId of parsed.data.itemIds) {
      if (validIds.has(rawId) && !seen.has(rawId)) {
        seen.add(rawId);
        orderedIds.push(rawId);
      }
    }
    for (const row of currentItems) {
      if (!seen.has(row.id)) {
        seen.add(row.id);
        orderedIds.push(row.id);
      }
    }

    const ts = nowIso();
    const tx = db.transaction(() => {
      const updateItem = db.prepare(
        `UPDATE EventItems SET sort_order = ?, updated_at = ? WHERE id = ? AND event_id = ? AND deleted_at IS NULL`
      );
      orderedIds.forEach((itemId, idx) => {
        updateItem.run(idx, ts, itemId, id);
      });
      db.prepare(`UPDATE Events SET version = version + 1, updated_at = ? WHERE id = ?`).run(ts, id);
    });
    tx();
    enqueueSync('Events', id, 'update', { itemIds: orderedIds }, 2);
    return { ok: true };
  });

  app.post('/api/events/:id/duplicate', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'events', 'create');
    if (!user) return;
    const { id } = req.params as { id: string };
    const orig = db.prepare(`SELECT * FROM Events WHERE id = ? AND deleted_at IS NULL`).get(id) as any;
    if (!orig) return reply.code(404).send({ error: 'Evento no encontrado.' });
    const newId = uuid();
    const ts = nowIso();
    const items = db.prepare(`SELECT * FROM EventItems WHERE event_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC`).all(id) as any[];
    const members = db.prepare(`SELECT * FROM EventMembers WHERE event_id = ? AND deleted_at IS NULL`).all(id) as any[];
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO Events (id, name, event_date, event_time, ministry_id, responsible_user_id, status, screen_config_json, audio_config_json, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?)`
      ).run(newId, `${orig.name} (Copia)`, orig.event_date, orig.event_time, orig.ministry_id, user.id, orig.screen_config_json, orig.audio_config_json, orig.notes, ts, ts);
      for (const it of items) {
        db.prepare(
          `INSERT INTO EventItems (id, event_id, item_type, reference_id, title, subtitle, payload_json, sort_order, duration_sec, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(uuid(), newId, it.item_type, it.reference_id, it.title, it.subtitle, it.payload_json, it.sort_order, it.duration_sec, ts, ts);
      }
      for (const mb of members) {
        db.prepare(
          `INSERT INTO EventMembers (id, event_id, user_id, member_name, role_label, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
        ).run(uuid(), newId, mb.user_id, mb.member_name, mb.role_label, ts, ts);
      }
    });
    tx();
    enqueueSync('Events', newId, 'create', { duplicatedFrom: id }, 1);
    writeAuditLog(user.id, user.email, 'DUPLICATE_EVENT', 'Events', newId, { sourceId: id }, req.ip);
    return { id: newId };
  });

  app.post('/api/events/:id/status', async (req: AuthenticatedRequest, reply) => {
    const parsed = parseWithSchema(EventStatusUpdateSchema, req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error });
    const body = parsed.data;
    const neededAction = body.status === 'approved' ? 'approve' : 'operate';
    const user = requirePermission(req, reply, 'events', neededAction);
    if (!user) return;
    const { id } = req.params as { id: string };
    const ev = db.prepare(`SELECT * FROM Events WHERE id = ? AND deleted_at IS NULL`).get(id) as any;
    if (!ev) return reply.code(404).send({ error: 'Evento no encontrado.' });
    const ts = nowIso();
    db.prepare(`UPDATE Events SET status = ?, version = version + 1, updated_at = ? WHERE id = ?`).run(body.status, ts, id);
    if (body.status === 'live') {
      updateProjectionFromServer({ activeEventId: ev.id, activeEventName: ev.name, activeEventItemIndex: 0 });
    }
    writeAuditLog(user.id, user.email, 'EVENT_STATUS', 'Events', id, { status: body.status }, req.ip);
    return { ok: true };
  });

  app.delete('/api/events/:id', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'events', 'delete');
    if (!user) return;
    const { id } = req.params as { id: string };
    const existing = db
      .prepare(`SELECT id, name FROM Events WHERE id = ? AND deleted_at IS NULL`)
      .get(id) as { id: string; name: string } | undefined;
    if (!existing) {
      return reply.code(404).send({ error: 'Evento no encontrado.' });
    }
    const ts = nowIso();
    const tx = db.transaction(() => {
      db.prepare(`UPDATE Events SET deleted_at = ?, updated_at = ? WHERE id = ?`).run(ts, ts, id);
      db.prepare(`UPDATE EventItems SET deleted_at = ?, updated_at = ? WHERE event_id = ? AND deleted_at IS NULL`).run(ts, ts, id);
      db.prepare(`UPDATE EventMembers SET deleted_at = ?, updated_at = ? WHERE event_id = ? AND deleted_at IS NULL`).run(ts, ts, id);
    });
    tx();

    const liveState = getLiveState();
    if (liveState.projection.activeEventId === id) {
      updateProjectionFromServer({
        activeEventId: null,
        activeEventName: 'Casa de Campeones',
        activeEventItemIndex: 0,
      });
    }

    enqueueSync('Events', id, 'delete', { id }, 1);
    writeAuditLog(user.id, user.email, 'DELETE_EVENT', 'Events', id, { name: existing.name }, req.ip);
    return { ok: true };
  });

  // ---------------- MINISTRIES ----------------
  app.get('/api/ministries', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'ministries', 'view');
    if (!user) return;
    const ministries = db.prepare(`SELECT * FROM Ministries WHERE deleted_at IS NULL ORDER BY name ASC`).all() as any[];
    const members = db
      .prepare(
        `SELECT mm.*, u.email, p.display_name
         FROM MinistryMembers mm
         JOIN Users u ON u.id = mm.user_id
         LEFT JOIN Profiles p ON p.user_id = u.id
         WHERE mm.deleted_at IS NULL AND u.deleted_at IS NULL`
      )
      .all() as any[];
    return ministries.map((m) => ({
      ...m,
      members: members.filter((mb) => mb.ministry_id === m.id),
    }));
  });

  app.post('/api/ministries', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'ministries', 'create');
    if (!user) return;
    const parsed = parseWithSchema(MinistryCreateSchema, req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error });
    const body = parsed.data;
    const id = uuid();
    const ts = nowIso();
    db.prepare(
      `INSERT INTO Ministries (id, name, description, color_hex, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`
    ).run(id, body.name, body.description, body.color_hex, ts, ts);
    enqueueSync('Ministries', id, 'create', body, 1);
    writeAuditLog(user.id, user.email, 'CREATE_MINISTRY', 'Ministries', id, { name: body.name }, req.ip);
    return { id };
  });

  app.post('/api/ministries/:id/members', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'ministries', 'edit');
    if (!user) return;
    const { id } = req.params as { id: string };
    const ministry = db.prepare(`SELECT id FROM Ministries WHERE id = ? AND deleted_at IS NULL`).get(id);
    if (!ministry) return reply.code(404).send({ error: 'Ministerio no encontrado.' });
    const parsed = parseWithSchema(MinistryMemberInputSchema, req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error });
    const body = parsed.data;
    const targetUser = db.prepare(`SELECT id FROM Users WHERE id = ? AND deleted_at IS NULL`).get(body.user_id);
    if (!targetUser) return reply.code(404).send({ error: 'Usuario no encontrado.' });
    const ts = nowIso();
    db.prepare(
      `INSERT INTO MinistryMembers (id, ministry_id, user_id, member_role, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(ministry_id, user_id) DO UPDATE SET member_role = excluded.member_role, deleted_at = NULL, updated_at = excluded.updated_at`
    ).run(uuid(), id, body.user_id, body.member_role, ts, ts);
    return { ok: true };
  });

  // ---------------- USERS & ROLES (RBAC) ----------------
  app.get('/api/users', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'users', 'view');
    if (!user) return;
    const users = db
      .prepare(
        `SELECT u.id, u.email, u.is_active, u.created_at, p.display_name, p.phone
         FROM Users u LEFT JOIN Profiles p ON p.user_id = u.id
         WHERE u.deleted_at IS NULL ORDER BY u.created_at DESC`
      )
      .all() as any[];
    return users.map((u) => {
      const full = getUserSessionInfo(u.id);
      return {
        ...u,
        roles: full?.roles || [],
        ministries: full?.ministries || [],
      };
    });
  });

  app.post('/api/users', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'users', 'create');
    if (!user) return;
    const parsed = parseWithSchema(UserCreateSchema, req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error });
    const body = parsed.data;
    const existing = db.prepare(`SELECT id FROM Users WHERE email = ?`).get(body.email.toLowerCase().trim());
    if (existing) return reply.code(409).send({ error: 'Este correo ya está registrado.' });

    if (body.roleId) {
      const roleExists = db.prepare(`SELECT id FROM Roles WHERE id = ? AND deleted_at IS NULL`).get(body.roleId);
      if (!roleExists) return reply.code(400).send({ error: 'El rol seleccionado no existe.' });
    }
    if (body.ministryId) {
      const minExists = db.prepare(`SELECT id FROM Ministries WHERE id = ? AND deleted_at IS NULL`).get(body.ministryId);
      if (!minExists) return reply.code(400).send({ error: 'El ministerio seleccionado no existe.' });
    }

    const ts = nowIso();
    const newId = uuid();
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO Users (id, email, password_hash, is_active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)`
      ).run(newId, body.email.toLowerCase().trim(), hashPassword(body.password), ts, ts);
      db.prepare(
        `INSERT INTO Profiles (id, user_id, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`
      ).run(uuid(), newId, body.displayName || body.email.split('@')[0], ts, ts);
      if (body.roleId) {
        db.prepare(`INSERT INTO UserRoles (id, user_id, role_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`).run(
          uuid(),
          newId,
          body.roleId,
          ts,
          ts
        );
      }
      if (body.ministryId) {
        db.prepare(
          `INSERT INTO MinistryMembers (id, ministry_id, user_id, member_role, created_at, updated_at) VALUES (?, ?, ?, 'Integrante', ?, ?)`
        ).run(uuid(), body.ministryId, newId, ts, ts);
      }
    });
    tx();
    writeAuditLog(user.id, user.email, 'CREATE_USER', 'Users', newId, { email: body.email }, req.ip);
    return { id: newId };
  });

  app.put('/api/users/:id/role', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'roles', 'edit');
    if (!user) return;
    const { id } = req.params as { id: string };
    const targetUser = db
      .prepare(`SELECT id, is_active FROM Users WHERE id = ? AND deleted_at IS NULL`)
      .get(id) as { id: string; is_active: number } | undefined;
    if (!targetUser) return reply.code(404).send({ error: 'Usuario no encontrado.' });

    const parsed = parseWithSchema(UserRoleUpdateSchema, req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error });
    const body = parsed.data;

    let targetRole: { id: string; slug: string } | undefined;
    if (body.roleId) {
      targetRole = db
        .prepare(`SELECT id, slug FROM Roles WHERE id = ? AND deleted_at IS NULL`)
        .get(body.roleId) as { id: string; slug: string } | undefined;
      if (!targetRole) return reply.code(404).send({ error: 'Rol no encontrado.' });
    }

    if (id === user.id && body.isActive === false) {
      return reply.code(400).send({ error: 'No puedes desactivar tu propia cuenta mientras tienes la sesión iniciada.' });
    }

    const currentIsAdmin = Boolean(
      db
        .prepare(
          `SELECT 1 FROM UserRoles ur JOIN Roles r ON r.id = ur.role_id
           WHERE ur.user_id = ? AND r.slug = 'admin_total' AND ur.deleted_at IS NULL AND r.deleted_at IS NULL`
        )
        .get(id)
    );
    const removingAdmin =
      currentIsAdmin &&
      (body.isActive === false || (targetRole !== undefined && targetRole.slug !== 'admin_total'));
    if (removingAdmin) {
      const otherAdmins = db
        .prepare(
          `SELECT COUNT(DISTINCT u.id) as c
           FROM Users u
           JOIN UserRoles ur ON ur.user_id = u.id
           JOIN Roles r ON r.id = ur.role_id
           WHERE u.id != ? AND u.deleted_at IS NULL AND u.is_active = 1
             AND ur.deleted_at IS NULL AND r.deleted_at IS NULL AND r.slug = 'admin_total'`
        )
        .get(id) as { c: number };
      if ((otherAdmins?.c || 0) === 0) {
        return reply.code(400).send({ error: 'Debe permanecer al menos un Administrador Total activo en el sistema.' });
      }
    }

    const ts = nowIso();
    const tx = db.transaction(() => {
      if (typeof body.isActive === 'boolean') {
        db.prepare(`UPDATE Users SET is_active = ?, updated_at = ? WHERE id = ?`).run(body.isActive ? 1 : 0, ts, id);
      }
      if (body.roleId) {
        db.prepare(`UPDATE UserRoles SET deleted_at = ?, updated_at = ? WHERE user_id = ? AND deleted_at IS NULL`).run(ts, ts, id);
        db.prepare(
          `INSERT INTO UserRoles (id, user_id, role_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(user_id, role_id) DO UPDATE SET deleted_at = NULL, updated_at = excluded.updated_at`
        ).run(uuid(), id, body.roleId, ts, ts);
      }
    });
    tx();
    writeAuditLog(user.id, user.email, 'UPDATE_USER_ROLE', 'Users', id, body, req.ip);
    return { ok: true };
  });

  app.get('/api/roles', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'roles', 'view');
    if (!user) return;
    const roles = db.prepare(`SELECT * FROM Roles WHERE deleted_at IS NULL ORDER BY created_at ASC`).all() as any[];
    const perms = db.prepare(`SELECT * FROM Permissions WHERE deleted_at IS NULL`).all() as any[];
    const rps = db.prepare(`SELECT * FROM RolePermissions WHERE deleted_at IS NULL`).all() as any[];
    return { roles, permissions: perms, rolePermissions: rps };
  });

  app.post('/api/roles/:roleId/toggle-permission', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'roles', 'edit');
    if (!user) return;
    const { roleId } = req.params as { roleId: string };
    const roleExists = db.prepare(`SELECT id FROM Roles WHERE id = ? AND deleted_at IS NULL`).get(roleId);
    if (!roleExists) return reply.code(404).send({ error: 'Rol no encontrado.' });
    const parsed = parseWithSchema(RolePermissionToggleSchema, req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error });
    const body = parsed.data;
    const permExists = db.prepare(`SELECT id FROM Permissions WHERE id = ? AND deleted_at IS NULL`).get(body.permissionId);
    if (!permExists) return reply.code(404).send({ error: 'Permiso no encontrado.' });
    const ts = nowIso();
    if (body.enabled) {
      db.prepare(
        `INSERT INTO RolePermissions (id, role_id, permission_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(role_id, permission_id) DO UPDATE SET deleted_at = NULL, updated_at = excluded.updated_at`
      ).run(uuid(), roleId, body.permissionId, ts, ts);
    } else {
      db.prepare(`UPDATE RolePermissions SET deleted_at = ?, updated_at = ? WHERE role_id = ? AND permission_id = ?`).run(
        ts,
        ts,
        roleId,
        body.permissionId
      );
    }
    writeAuditLog(user.id, user.email, 'TOGGLE_PERMISSION', 'RolePermissions', roleId, body, req.ip);
    return { ok: true };
  });

  // ---------------- OBS TEMPLATES & STAGE LAYOUTS ----------------
  app.get('/api/obs/templates', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'obs', 'view');
    if (!user) return;
    return db.prepare(`SELECT * FROM ObsTemplates WHERE deleted_at IS NULL ORDER BY is_default DESC, created_at ASC`).all();
  });

  app.post('/api/obs/templates', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'obs', 'edit');
    if (!user) return;
    const parsed = parseWithSchema(ObsTemplateCreateSchema, req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error });
    const body = parsed.data;
    const id = uuid();
    const ts = nowIso();
    db.prepare(`INSERT INTO ObsTemplates (id, name, style_json, is_default, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)`).run(
      id,
      body.name,
      JSON.stringify(body.style),
      ts,
      ts
    );
    return { id };
  });

  app.get('/api/stage/layouts', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'stage', 'view');
    if (!user) return;
    return db.prepare(`SELECT * FROM StageLayouts WHERE deleted_at IS NULL`).all();
  });

  // ---------------- AUDIO PLAYLISTS & OUTPUTS ----------------
  app.get('/api/audio/playlists', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'audio', 'view');
    if (!user) return;
    const playlists = db.prepare(`SELECT * FROM AudioPlaylists WHERE deleted_at IS NULL ORDER BY created_at ASC`).all() as any[];
    const outputs = db.prepare(`SELECT * FROM AudioOutputs WHERE deleted_at IS NULL`).all();
    return {
      playlists: playlists.map((p) => ({ ...p, items: JSON.parse(p.items_json || '[]') })),
      outputs,
    };
  });

  app.post('/api/audio/outputs', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'audio', 'operate');
    if (!user) return;
    const parsed = parseWithSchema(AudioOutputCreateSchema, req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error });
    const body = parsed.data;
    const existing = db.prepare(`SELECT id FROM AudioOutputs WHERE device_id = ?`).get(body.device_id) as any;
    const ts = nowIso();
    if (existing) {
      db.prepare(`UPDATE AudioOutputs SET label = ?, assigned_deck = ?, updated_at = ? WHERE id = ?`).run(
        body.label,
        body.assigned_deck,
        ts,
        existing.id
      );
      return { id: existing.id };
    }
    const id = uuid();
    db.prepare(
      `INSERT INTO AudioOutputs (id, device_id, label, platform, is_default, assigned_deck, created_at, updated_at) VALUES (?, ?, ?, 'Windows / Browser', 0, ?, ?, ?)`
    ).run(id, body.device_id, body.label, body.assigned_deck, ts, ts);
    return { id };
  });

  app.post('/api/audio/command', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'audio', 'operate');
    if (!user) return;
    const parsed = parseWithSchema(AudioCommandSchema, req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error });
    updateAudioDeckFromServer(parsed.data.deck, parsed.data.patch as any);
    return getLiveState().audio;
  });

  // ---------------- SYNC QUEUE, CONFLICTS & BACKUP JSON ----------------
  app.get('/api/sync/queue', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'sync', 'view');
    if (!user) return;
    const queue = db.prepare(`SELECT * FROM SyncQueue ORDER BY created_at DESC LIMIT 100`).all();
    return {
      queue,
      cloudSyncUrl: getSettingValue('cloud_sync_url', ''),
    };
  });

  app.post('/api/sync/run', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'sync', 'operate');
    if (!user) return;
    const ts = nowIso();
    const cloudUrl = getSettingValue('cloud_sync_url', '').trim();
    const pending = db.prepare(`SELECT * FROM SyncQueue WHERE status = 'pending' ORDER BY created_at ASC`).all() as any[];

    if (cloudUrl) {
      if (!isSafeExternalUrl(cloudUrl)) {
        return reply.code(400).send({ error: 'La URL de sincronización en la nube no es válida o apunta a una red bloqueada.' });
      }
      try {
        const res = await fetch(cloudUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ church: getSettingValue('church_name', 'Casa de Campeones'), batch: pending }),
          redirect: 'error',
          signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) throw new Error(`Error HTTP en nube ${res.status}`);
      } catch (err: any) {
        return reply.code(502).send({ error: `Fallo sincronización remota: ${err.message}` });
      }
    }

    db.prepare(`UPDATE SyncQueue SET status = 'synced', synced_at = ?, updated_at = ? WHERE status = 'pending'`).run(ts, ts);
    writeAuditLog(user.id, user.email, 'SYNC_CLOUD', 'SyncQueue', '', { count: pending.length }, req.ip);
    return { syncedCount: pending.length, syncedAt: ts };
  });

  app.post('/api/sync/resolve/:id', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'sync', 'operate');
    if (!user) return;
    const { id } = req.params as { id: string };
    const ts = nowIso();
    db.prepare(`UPDATE SyncQueue SET status = 'synced', conflict_info = 'Resuelto (Local)', synced_at = ?, updated_at = ? WHERE id = ?`).run(ts, ts, id);
    return { ok: true };
  });

  app.get('/api/backup/export', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'sync', 'view');
    if (!user) return;
    const dump = {
      exportedAt: nowIso(),
      version: '1.1',
      church: getSettingValue('church_name', 'Casa de Campeones'),
      tables: {
        Ministries: db.prepare(`SELECT * FROM Ministries WHERE deleted_at IS NULL`).all(),
        Songs: db.prepare(`SELECT * FROM Songs WHERE deleted_at IS NULL`).all(),
        SongSections: db.prepare(`SELECT * FROM SongSections WHERE deleted_at IS NULL`).all(),
        Presentations: db.prepare(`SELECT * FROM Presentations WHERE deleted_at IS NULL`).all(),
        Slides: db.prepare(`SELECT * FROM Slides WHERE deleted_at IS NULL`).all(),
        Events: db.prepare(`SELECT * FROM Events WHERE deleted_at IS NULL`).all(),
        EventItems: db.prepare(`SELECT * FROM EventItems WHERE deleted_at IS NULL`).all(),
        MediaAssets: db.prepare(`SELECT * FROM MediaAssets WHERE deleted_at IS NULL`).all(),
        AudioPlaylists: db.prepare(`SELECT * FROM AudioPlaylists WHERE deleted_at IS NULL`).all(),
        ObsTemplates: db.prepare(`SELECT * FROM ObsTemplates WHERE deleted_at IS NULL`).all(),
        StageLayouts: db.prepare(`SELECT * FROM StageLayouts WHERE deleted_at IS NULL`).all(),
      },
    };
    writeAuditLog(user.id, user.email, 'EXPORT_BACKUP', 'System', '', {}, req.ip);
    return dump;
  });

  app.post('/api/backup/restore', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'sync', 'operate');
    if (!user) return;
    const parsed = parseWithSchema(BackupRestoreSchema, req.body || {});
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error });
    }
    const body = parsed.data;
    const ts = nowIso();
    let restored = 0;

    const tx = db.transaction(() => {
      if (Array.isArray(body.tables?.Ministries)) {
        for (const m of body.tables.Ministries as any[]) {
          if (!m?.id || !m?.name) continue;
          const color = /^#[0-9A-Fa-f]{6}$/.test(String(m.color_hex || '')) ? String(m.color_hex) : '#06B6D4';
          db.prepare(
            `INSERT INTO Ministries (id, name, description, color_hex, version, created_at, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
             ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, color_hex = excluded.color_hex, version = excluded.version, updated_at = excluded.updated_at, deleted_at = NULL`
          ).run(String(m.id), String(m.name), String(m.description || ''), color, Number(m.version) || 1, String(m.created_at || ts), ts);
          restored++;
        }
      }

      if (Array.isArray(body.tables?.Songs)) {
        for (const s of body.tables.Songs as any[]) {
          if (!s?.id || !s?.title) continue;
          db.prepare(
            `INSERT INTO Songs (id, title, author, musical_key, bpm, category, background_url, version, created_at, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
             ON CONFLICT(id) DO UPDATE SET title = excluded.title, author = excluded.author, musical_key = excluded.musical_key, bpm = excluded.bpm, category = excluded.category, background_url = excluded.background_url, version = excluded.version, updated_at = excluded.updated_at, deleted_at = NULL`
          ).run(
            String(s.id),
            String(s.title),
            String(s.author || ''),
            String(s.musical_key || 'C'),
            Number(s.bpm) || 72,
            String(s.category || 'Adoración'),
            sanitizeAssetUrl(s.background_url, ''),
            Number(s.version) || 1,
            String(s.created_at || ts),
            ts
          );
          restored++;
        }
      }

      if (Array.isArray(body.tables?.SongSections)) {
        for (const sec of body.tables.SongSections as any[]) {
          if (!sec?.id || !sec?.song_id) continue;
          const songExists = db.prepare(`SELECT 1 FROM Songs WHERE id = ?`).get(String(sec.song_id));
          if (!songExists) continue;
          db.prepare(
            `INSERT INTO SongSections (id, song_id, section_type, label, lyrics, chords, sort_order, version, created_at, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
             ON CONFLICT(id) DO UPDATE SET song_id = excluded.song_id, section_type = excluded.section_type, label = excluded.label, lyrics = excluded.lyrics, chords = excluded.chords, sort_order = excluded.sort_order, version = excluded.version, updated_at = excluded.updated_at, deleted_at = NULL`
          ).run(
            String(sec.id),
            String(sec.song_id),
            String(sec.section_type || 'verso'),
            String(sec.label || 'Estrofa'),
            String(sec.lyrics || ''),
            String(sec.chords || ''),
            Number(sec.sort_order) || 0,
            Number(sec.version) || 1,
            String(sec.created_at || ts),
            ts
          );
          restored++;
        }
      }

      if (Array.isArray(body.tables?.Presentations)) {
        for (const p of body.tables.Presentations as any[]) {
          if (!p?.id || !p?.title) continue;
          const minId =
            p.ministry_id && db.prepare(`SELECT 1 FROM Ministries WHERE id = ?`).get(String(p.ministry_id))
              ? String(p.ministry_id)
              : null;
          db.prepare(
            `INSERT INTO Presentations (id, title, description, aspect_ratio, ministry_id, version, created_at, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
             ON CONFLICT(id) DO UPDATE SET title = excluded.title, description = excluded.description, aspect_ratio = excluded.aspect_ratio, ministry_id = excluded.ministry_id, version = excluded.version, updated_at = excluded.updated_at, deleted_at = NULL`
          ).run(String(p.id), String(p.title), String(p.description || ''), String(p.aspect_ratio || '16:9'), minId, Number(p.version) || 1, String(p.created_at || ts), ts);
          restored++;
        }
      }

      if (Array.isArray(body.tables?.Slides)) {
        for (const sl of body.tables.Slides as any[]) {
          if (!sl?.id || !sl?.presentation_id) continue;
          const presExists = db.prepare(`SELECT 1 FROM Presentations WHERE id = ?`).get(String(sl.presentation_id));
          if (!presExists) continue;
          const mode = sl.render_mode === 'image_slide' || sl.render_mode === 'canvas' ? sl.render_mode : 'text';
          db.prepare(
            `INSERT INTO Slides (id, presentation_id, title, body, notes, background_url, layout_type, render_mode, slide_image_url, canvas_json, sort_order, version, created_at, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
             ON CONFLICT(id) DO UPDATE SET presentation_id = excluded.presentation_id, title = excluded.title, body = excluded.body, notes = excluded.notes, background_url = excluded.background_url, layout_type = excluded.layout_type, render_mode = excluded.render_mode, slide_image_url = excluded.slide_image_url, canvas_json = excluded.canvas_json, sort_order = excluded.sort_order, version = excluded.version, updated_at = excluded.updated_at, deleted_at = NULL`
          ).run(
            String(sl.id),
            String(sl.presentation_id),
            String(sl.title || ''),
            String(sl.body || ''),
            String(sl.notes || ''),
            sanitizeAssetUrl(sl.background_url, ''),
            String(sl.layout_type || 'center'),
            mode,
            sanitizeAssetUrl(sl.slide_image_url, ''),
            sanitizeCanvasJsonUrls(sl.canvas_json),
            Number(sl.sort_order) || 0,
            Number(sl.version) || 1,
            String(sl.created_at || ts),
            ts
          );
          restored++;
        }
      }

      if (Array.isArray(body.tables?.Events)) {
        for (const ev of body.tables.Events as any[]) {
          if (!ev?.id || !ev?.name || !ev?.event_date) continue;
          const minId =
            ev.ministry_id && db.prepare(`SELECT 1 FROM Ministries WHERE id = ?`).get(String(ev.ministry_id))
              ? String(ev.ministry_id)
              : null;
          const validStatus = ['draft', 'approved', 'live', 'archived'].includes(String(ev.status || ''))
            ? String(ev.status)
            : 'draft';
          db.prepare(
            `INSERT INTO Events (id, name, event_date, event_time, ministry_id, status, notes, version, created_at, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
             ON CONFLICT(id) DO UPDATE SET name = excluded.name, event_date = excluded.event_date, event_time = excluded.event_time, ministry_id = excluded.ministry_id, status = excluded.status, notes = excluded.notes, version = excluded.version, updated_at = excluded.updated_at, deleted_at = NULL`
          ).run(String(ev.id), String(ev.name), String(ev.event_date), String(ev.event_time || '10:00'), minId, validStatus, String(ev.notes || ''), Number(ev.version) || 1, String(ev.created_at || ts), ts);
          restored++;
        }
      }

      if (Array.isArray(body.tables?.EventItems)) {
        for (const it of body.tables.EventItems as any[]) {
          if (!it?.id || !it?.event_id || !it?.title) continue;
          const evExists = db.prepare(`SELECT 1 FROM Events WHERE id = ?`).get(String(it.event_id));
          if (!evExists) continue;
          db.prepare(
            `INSERT INTO EventItems (id, event_id, item_type, reference_id, title, subtitle, payload_json, sort_order, duration_sec, version, created_at, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
             ON CONFLICT(id) DO UPDATE SET event_id = excluded.event_id, item_type = excluded.item_type, reference_id = excluded.reference_id, title = excluded.title, subtitle = excluded.subtitle, payload_json = excluded.payload_json, sort_order = excluded.sort_order, duration_sec = excluded.duration_sec, version = excluded.version, updated_at = excluded.updated_at, deleted_at = NULL`
          ).run(
            String(it.id),
            String(it.event_id),
            String(it.item_type || 'custom'),
            String(it.reference_id || ''),
            String(it.title),
            String(it.subtitle || ''),
            typeof it.payload_json === 'string' ? it.payload_json : JSON.stringify(it.payload || {}),
            Number(it.sort_order) || 0,
            Number(it.duration_sec) || 180,
            Number(it.version) || 1,
            String(it.created_at || ts),
            ts
          );
          restored++;
        }
      }

      if (Array.isArray(body.tables?.MediaAssets)) {
        for (const ma of body.tables.MediaAssets as any[]) {
          if (!ma?.id || !ma?.title) continue;
          const safeUrl = sanitizeAssetUrl(ma.url, '');
          if (!safeUrl) continue;
          const mediaType = ['image', 'video', 'audio', 'youtube'].includes(String(ma.media_type))
            ? String(ma.media_type)
            : 'image';
          const sourceType = ['local', 'drive', 'youtube'].includes(String(ma.source_type))
            ? String(ma.source_type)
            : 'local';
          db.prepare(
            `INSERT INTO MediaAssets (id, title, media_type, source_type, url, mime_type, file_size, duration_sec, category, tags, drive_file_id, youtube_id, offline_cached, version, created_at, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
             ON CONFLICT(id) DO UPDATE SET title = excluded.title, media_type = excluded.media_type, source_type = excluded.source_type, url = excluded.url, mime_type = excluded.mime_type, file_size = excluded.file_size, duration_sec = excluded.duration_sec, category = excluded.category, tags = excluded.tags, drive_file_id = excluded.drive_file_id, youtube_id = excluded.youtube_id, offline_cached = excluded.offline_cached, version = excluded.version, updated_at = excluded.updated_at, deleted_at = NULL`
          ).run(
            String(ma.id),
            String(ma.title),
            mediaType,
            sourceType,
            safeUrl,
            String(ma.mime_type || ''),
            Number(ma.file_size) || 0,
            Number(ma.duration_sec) || 0,
            String(ma.category || 'general'),
            String(ma.tags || ''),
            String(ma.drive_file_id || ''),
            String(ma.youtube_id || ''),
            ma.offline_cached ? 1 : 0,
            Number(ma.version) || 1,
            String(ma.created_at || ts),
            ts
          );
          restored++;
        }
      }

      if (Array.isArray(body.tables?.AudioPlaylists)) {
        for (const pl of body.tables.AudioPlaylists as any[]) {
          if (!pl?.id || !pl?.name) continue;
          const cat = ['ambiental', 'bienvenida', 'oracion', 'transicion', 'general'].includes(String(pl.category || ''))
            ? String(pl.category)
            : 'ambiental';
          db.prepare(
            `INSERT INTO AudioPlaylists (id, name, category, description, items_json, version, created_at, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
             ON CONFLICT(id) DO UPDATE SET name = excluded.name, category = excluded.category, description = excluded.description, items_json = excluded.items_json, version = excluded.version, updated_at = excluded.updated_at, deleted_at = NULL`
          ).run(
            String(pl.id),
            String(pl.name),
            cat,
            String(pl.description || ''),
            typeof pl.items_json === 'string' ? pl.items_json : JSON.stringify(pl.items || []),
            Number(pl.version) || 1,
            String(pl.created_at || ts),
            ts
          );
          restored++;
        }
      }

      if (Array.isArray(body.tables?.ObsTemplates)) {
        for (const ot of body.tables.ObsTemplates as any[]) {
          if (!ot?.id || !ot?.name || !ot?.style_json) continue;
          db.prepare(
            `INSERT INTO ObsTemplates (id, name, style_json, is_default, version, created_at, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
             ON CONFLICT(id) DO UPDATE SET name = excluded.name, style_json = excluded.style_json, is_default = excluded.is_default, version = excluded.version, updated_at = excluded.updated_at, deleted_at = NULL`
          ).run(
            String(ot.id),
            String(ot.name),
            typeof ot.style_json === 'string' ? ot.style_json : JSON.stringify(ot.style_json),
            ot.is_default ? 1 : 0,
            Number(ot.version) || 1,
            String(ot.created_at || ts),
            ts
          );
          restored++;
        }
      }

      if (Array.isArray(body.tables?.StageLayouts)) {
        for (const sl of body.tables.StageLayouts as any[]) {
          if (!sl?.id || !sl?.profile_key || !sl?.name || !sl?.config_json) continue;
          const profileKey = ['pastor', 'musicos', 'produccion'].includes(String(sl.profile_key))
            ? String(sl.profile_key)
            : 'pastor';
          db.prepare(
            `INSERT INTO StageLayouts (id, profile_key, name, config_json, version, created_at, updated_at, deleted_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
             ON CONFLICT(id) DO UPDATE SET profile_key = excluded.profile_key, name = excluded.name, config_json = excluded.config_json, version = excluded.version, updated_at = excluded.updated_at, deleted_at = NULL`
          ).run(
            String(sl.id),
            profileKey,
            String(sl.name),
            typeof sl.config_json === 'string' ? sl.config_json : JSON.stringify(sl.config_json),
            Number(sl.version) || 1,
            String(sl.created_at || ts),
            ts
          );
          restored++;
        }
      }
    });
    tx();
    broadcastFullState();
    writeAuditLog(user.id, user.email, 'RESTORE_BACKUP', 'System', '', { restored }, req.ip);
    return { ok: true, restored };
  });

  // ---------------- SETTINGS, SCHEMA COMPATIBILITY & AUDIT ----------------
  app.get('/api/system/schema', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'settings', 'view');
    if (!user) return;
    const report = getSchemaCompatibilityReport();
    return {
      ...report,
      registry: SQLITE_ENTITY_REGISTRY.map((spec) => ({
        table: spec.table,
        domain: spec.domain,
        requiredColumns: spec.requiredColumns,
        zodValidatedFields: Object.keys(spec.schema.shape),
      })),
    };
  });

  app.get('/api/settings', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'settings', 'view');
    if (!user) return;
    const rows = db.prepare(`SELECT key, value_encrypted, is_secret, description, updated_at FROM Settings WHERE deleted_at IS NULL`).all() as any[];
    return rows.map((r) => ({
      key: r.key,
      value: r.is_secret ? '••••••••' : r.value_encrypted,
      is_secret: Boolean(r.is_secret),
      description: r.description,
      updated_at: r.updated_at,
    }));
  });

  app.put('/api/settings', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'settings', 'edit');
    if (!user) return;
    const parsed = parseWithSchema(SettingsUpdateSchema, req.body || {});
    if (!parsed.success) return reply.code(400).send({ error: parsed.error });
    const body = parsed.data;

    if (body.settings.cloud_sync_url !== undefined) {
      const candidate = String(body.settings.cloud_sync_url || '').trim();
      if (candidate && !isSafeExternalUrl(candidate)) {
        return reply.code(400).send({ error: 'La URL de sincronización en la nube debe ser http/https público válido.' });
      }
    }

    const ts = nowIso();
    let updatedUiTheme: 'original' | 'minimalist' | 'colorful' | null = null;
    for (const [k, v] of Object.entries(body.settings)) {
      if (v === '••••••••') continue;
      const isSecret = k.includes('token') && k !== 'require_screen_token';
      let cleanValue = String(v);
      if (k === 'ui_theme') {
        updatedUiTheme =
          cleanValue === 'minimalist' || cleanValue === 'colorful' ? cleanValue : 'original';
        cleanValue = updatedUiTheme;
      } else if (k === 'require_screen_token') {
        cleanValue = cleanValue === 'true' ? 'true' : 'false';
      } else if (k === 'cloud_sync_url') {
        cleanValue = cleanValue.trim();
      }
      const storedVal = isSecret ? encryptSecret(cleanValue) : cleanValue;
      db.prepare(
        `INSERT INTO Settings (id, key, value_encrypted, is_secret, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_encrypted = excluded.value_encrypted, is_secret = excluded.is_secret, updated_at = excluded.updated_at`
      ).run(uuid(), k, storedVal, isSecret ? 1 : 0, ts, ts);
    }
    if (updatedUiTheme) {
      broadcastUiTheme(updatedUiTheme);
    }
    writeAuditLog(user.id, user.email, 'UPDATE_SETTINGS', 'Settings', '', { keys: Object.keys(body.settings) }, req.ip);
    return { ok: true, ...(updatedUiTheme ? { uiTheme: updatedUiTheme } : {}) };
  });

  app.get('/api/audit', async (req: AuthenticatedRequest, reply) => {
    const user = requirePermission(req, reply, 'audit', 'view');
    if (!user) return;
    return db.prepare(`SELECT * FROM AuditLogs ORDER BY created_at DESC LIMIT 150`).all();
  });
}
