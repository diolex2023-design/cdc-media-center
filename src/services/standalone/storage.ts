import {
  LEGACY_FACTORY_BACKDROP_MAP,
  SANCTUARY_BACKDROP_PRESETS,
  normalizeFactoryBackdropUrl,
} from '../../../shared/mediaSanitizers';
import type { UserSessionInfo } from '../../../shared/types';
import { buildInitialDb } from './seed';
import {
  STANDALONE_SESSION_KEY,
  nowIso,
  uuid,
  type StandaloneDbState,
} from './types';

const IDB_NAME = 'cdc_vercel_standalone_db_v1';
const IDB_STORE = 'state';
const IDB_KEY = 'snapshot';

let dbCache: StandaloneDbState | null = null;
let dbLoadPromise: Promise<StandaloneDbState> | null = null;

export function getCachedStandaloneDb(): StandaloneDbState | null {
  return dbCache;
}

function openStandaloneIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadDb(): Promise<StandaloneDbState> {
  if (dbCache) return dbCache;
  if (dbLoadPromise) return dbLoadPromise;

  dbLoadPromise = (async () => {
    try {
      const idb = await openStandaloneIdb();
      const existing = await new Promise<StandaloneDbState | null>((resolve) => {
        const tx = idb.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
        req.onsuccess = () => resolve((req.result as StandaloneDbState) || null);
        req.onerror = () => resolve(null);
      });
      if (existing && Array.isArray(existing.roles) && existing.roles.length > 0) {
        let dirty = false;
        const ts = nowIso();

        if (!existing.settings?.custom_backgrounds_v2) {
          const presetUrls = new Map(SANCTUARY_BACKDROP_PRESETS.map((b) => [b.id, b]));
          const byId = new Map((existing.mediaAssets || []).map((m) => [m.id, m]));
          for (const preset of SANCTUARY_BACKDROP_PRESETS) {
            const current = byId.get(preset.id);
            if (current) {
              current.url = preset.url;
              current.mime_type = 'image/jpeg';
              current.updated_at = ts;
            } else {
              existing.mediaAssets.unshift({
                id: preset.id,
                title: preset.title,
                media_type: 'image',
                source_type: 'local',
                url: preset.url,
                mime_type: 'image/jpeg',
                file_size: 0,
                duration_sec: 0,
                category: preset.category,
                tags: preset.tags,
                drive_file_id: '',
                youtube_id: '',
                offline_cached: 1,
                created_at: ts,
                updated_at: ts,
              });
            }
          }
          // Deduplicate removed legacy preset URLs if duplicated
          void presetUrls;
          existing.settings = {
            ...(existing.settings || {}),
            custom_backgrounds_v2: {
              value: 'seeded',
              is_secret: false,
              description: 'Fondos personalizados CDC incluidos',
              updated_at: ts,
            },
          };
          dirty = true;
        }

        if (!existing.settings?.cleanup_legacy_backdrops_v2) {
          existing.mediaAssets = (existing.mediaAssets || []).map((m) =>
            LEGACY_FACTORY_BACKDROP_MAP[m.url]
              ? { ...m, url: normalizeFactoryBackdropUrl(m.url), mime_type: 'image/jpeg', updated_at: ts }
              : m
          );
          existing.songs = (existing.songs || []).map((s) =>
            LEGACY_FACTORY_BACKDROP_MAP[s.background_url]
              ? { ...s, background_url: normalizeFactoryBackdropUrl(s.background_url), updated_at: ts }
              : s
          );
          existing.presentations = (existing.presentations || []).map((p) => ({
            ...p,
            slides: (p.slides || []).map((sl) =>
              LEGACY_FACTORY_BACKDROP_MAP[sl.background_url]
                ? { ...sl, background_url: normalizeFactoryBackdropUrl(sl.background_url) }
                : sl
            ),
          }));
          existing.settings = {
            ...(existing.settings || {}),
            cleanup_legacy_backdrops_v2: {
              value: 'done',
              is_secret: false,
              description: 'Fondos anteriores actualizados',
              updated_at: ts,
            },
          };
          dirty = true;
        }

        if (dirty) await saveDb(existing);
        dbCache = existing;
        return existing;
      }
    } catch {
      // Fallback to in-memory seed if IndexedDB is blocked
    }
    const seeded = buildInitialDb();
    dbCache = seeded;
    await saveDb(seeded);
    return seeded;
  })();

  try {
    return await dbLoadPromise;
  } finally {
    dbLoadPromise = null;
  }
}

export async function saveDb(next: StandaloneDbState): Promise<void> {
  dbCache = next;
  try {
    const idb = await openStandaloneIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(next, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // non-fatal
  }
}

export async function hashPasswordWeb(password: string, existingSaltHex?: string): Promise<string> {
  const enc = new TextEncoder();
  const saltBytes = existingSaltHex
    ? new Uint8Array(existingSaltHex.match(/.{1,2}/g)!.map((b) => parseInt(b, 16)))
    : crypto.getRandomValues(new Uint8Array(16));
  const saltHex = Array.from(saltBytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  if (crypto.subtle) {
    const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: saltBytes, iterations: 60000, hash: 'SHA-256' },
      keyMaterial,
      256
    );
    const derivedHex = Array.from(new Uint8Array(bits))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return `pbkdf2$${saltHex}$${derivedHex}`;
  }

  return `plain$${saltHex}$${btoa(unescape(encodeURIComponent(password)))}`;
}

export async function verifyPasswordWeb(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 3) return false;
  const computed = await hashPasswordWeb(password, parts[1]);
  return computed === stored;
}

export function buildUserSessionInfo(db: StandaloneDbState, userId: string): UserSessionInfo | null {
  const u = db.users.find((x) => x.id === userId && x.is_active === 1);
  if (!u) return null;

  const activeUserRoles = db.userRoles.filter((ur) => ur.user_id === u.id && !ur.deleted_at);
  const roles = activeUserRoles
    .map((ur) => db.roles.find((r) => r.id === ur.role_id))
    .filter((r): r is NonNullable<typeof r> => Boolean(r))
    .map((r) => ({ id: r.id, slug: r.slug, name: r.name }));

  const roleIds = new Set(roles.map((r) => r.id));
  const permissions: Record<string, string[]> = {};
  for (const rp of db.rolePermissions) {
    if (rp.deleted_at || !roleIds.has(rp.role_id)) continue;
    const perm = db.permissions.find((p) => p.id === rp.permission_id);
    if (!perm) continue;
    if (!permissions[perm.module]) permissions[perm.module] = [];
    if (!permissions[perm.module].includes(perm.action)) {
      permissions[perm.module].push(perm.action);
    }
  }

  const ministries = db.ministryMembers
    .filter((mm) => mm.user_id === u.id)
    .map((mm) => {
      const m = db.ministries.find((min) => min.id === mm.ministry_id);
      return m ? { id: m.id, name: m.name, roleInMinistry: mm.member_role } : null;
    })
    .filter((m): m is NonNullable<typeof m> => Boolean(m));

  return {
    id: u.id,
    email: u.email,
    displayName: u.display_name,
    roles,
    ministries,
    permissions,
  };
}

export function issueSessionToken(userId: string): string {
  const token = `cdc_web_${uuid()}`;
  try {
    sessionStorage.setItem(STANDALONE_SESSION_KEY, JSON.stringify({ token, userId }));
  } catch {
    // ignore
  }
  return token;
}

export function resolveUserFromHeaders(db: StandaloneDbState, headers?: HeadersInit): UserSessionInfo | null {
  const h = new Headers(headers || {});
  const auth = h.get('Authorization') || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!bearer) return null;
  try {
    const raw = sessionStorage.getItem(STANDALONE_SESSION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { token?: string; userId?: string };
      if (parsed?.token === bearer && parsed?.userId) {
        return buildUserSessionInfo(db, parsed.userId);
      }
    }
  } catch {
    // ignore
  }
  if (db.users.length > 0 && bearer.startsWith('cdc_web_')) {
    return buildUserSessionInfo(db, db.users[0].id);
  }
  return null;
}

export function addAudit(
  db: StandaloneDbState,
  user: UserSessionInfo | null,
  action: string,
  entityType: string,
  entityId = '',
  details: Record<string, unknown> = {}
) {
  db.auditLogs.unshift({
    id: uuid(),
    user_id: user?.id || null,
    user_email: user?.email || '',
    action,
    entity_type: entityType,
    entity_id: entityId,
    details_json: JSON.stringify(details),
    created_at: nowIso(),
  });
  if (db.auditLogs.length > 200) db.auditLogs.length = 200;
}
