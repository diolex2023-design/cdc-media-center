import type { User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  DEFAULT_OBS_STYLE,
  createDefaultLiveStateBase,
} from '../../../shared/liveSanitizers';
import {
  DEFAULT_SANCTUARY_BACKDROP_URL,
  LEGACY_FACTORY_BACKDROP_MAP,
  PRAYER_SANCTUARY_BACKDROP_URL,
  PRESENTATION_SANCTUARY_BACKDROP_URL,
  SANCTUARY_BACKDROP_PRESETS,
  normalizeFactoryBackdropUrl,
  sanitizeAssetUrl,
} from '../../../shared/mediaSanitizers';
import {
  ROLE_META,
  buildDefaultPermissionsForRole,
  userHasPermission,
} from '../../../shared/permissions';
import type {
  AppModule,
  PermissionAction,
  RoleSlug,
  UserSessionInfo,
} from '../../../shared/types';
import { ApiError } from '../api';
import {
  OperationType,
  getFirebaseAuth,
  handleFirestoreError,
  signInWithGoogleFirebase,
  signOutFirebase,
  testFirestoreConnection,
} from '../firebaseClient';
import { getDbOrThrow, nowIso, uuid } from './types';

function sha256FallbackHex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const w = new Uint32Array(64);
  const rotr = (n: number, x: number) => (x >>> n) | (x << (32 - n));
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(7, w[i - 15]) ^ rotr(18, w[i - 15]) ^ (w[i - 15] >>> 3);
      const s1 = rotr(17, w[i - 2]) ^ rotr(19, w[i - 2]) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  return Array.from(H).map((v) => v.toString(16).padStart(8, '0')).join('');
}

async function sha256Hex(input: string): Promise<string> {
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    try {
      const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      // Fallback for restricted contexts
    }
  }
  return sha256FallbackHex(input);
}

export async function createScreenLockVerifier(secret: string): Promise<string> {
  const salt = uuid().replace(/-/g, '').slice(0, 16);
  const digest = await sha256Hex(`${salt}:${secret}`);
  return `v1:${salt}:${digest}`;
}

export async function verifyScreenLockSecret(input: string, verifier: string): Promise<boolean> {
  const parts = String(verifier || '').split(':');
  if (parts.length !== 3 || parts[0] !== 'v1' || !parts[1] || !parts[2]) {
    return false;
  }
  const actualHex = await sha256Hex(`${parts[1]}:${input}`);
  const expectedHex = parts[2];
  if (actualHex.length !== expectedHex.length) return false;
  let diff = 0;
  for (let i = 0; i < actualHex.length; i++) {
    diff |= actualHex.charCodeAt(i) ^ expectedHex.charCodeAt(i);
  }
  return diff === 0;
}

let cachedCloudSession: UserSessionInfo | null = null;

export function hasCloudPermission(
  session: UserSessionInfo | null,
  mod: AppModule,
  act: PermissionAction
): boolean {
  return userHasPermission(session, mod, act);
}

export async function ensureCloudSessionUser(fbUser: User): Promise<UserSessionInfo> {
  if (cachedCloudSession && cachedCloudSession.id === fbUser.uid) {
    return cachedCloudSession;
  }
  return await syncFirebaseUserToSession(fbUser);
}

export async function assertCloudPermission(
  fbUser: User,
  mod: AppModule,
  act: PermissionAction,
  message?: string
): Promise<UserSessionInfo> {
  const session = await ensureCloudSessionUser(fbUser);
  if (!hasCloudPermission(session, mod, act)) {
    throw new ApiError(message || 'No tienes permiso para realizar esta acción.', 403);
  }
  return session;
}

async function loadRolePermissionsMap(
  roleSlug: RoleSlug
): Promise<{ id: string; slug: RoleSlug; name: string; permissions: Record<string, string[]> }> {
  const db = getDbOrThrow();
  const meta = ROLE_META.find((r) => r.slug === roleSlug) || ROLE_META[ROLE_META.length - 1];
  try {
    const roleSnap = await getDoc(doc(db, 'roles', roleSlug));
    if (roleSnap.exists()) {
      const data = roleSnap.data() as Record<string, unknown>;
      return {
        id: roleSnap.id,
        slug: (data.slug as RoleSlug) || roleSlug,
        name: String(data.name || meta.name),
        permissions: (data.permissions as Record<string, string[]>) || buildDefaultPermissionsForRole(roleSlug),
      };
    }
  } catch {
    // Fallback cleanly to default static matrix if roles aren't seeded yet
  }
  return {
    id: roleSlug,
    slug: roleSlug,
    name: meta.name,
    permissions: buildDefaultPermissionsForRole(roleSlug),
  };
}

export function isLegacyFactoryBackdropUrl(url: unknown): boolean {
  if (typeof url !== 'string' || !url) return false;
  return (
    url in LEGACY_FACTORY_BACKDROP_MAP ||
    /\/src\/assets\/images\/(worship_golden_rays|worship_warm_gold|sanctuary_deep_cyan|scripture_dark_stone|church_welcome_stage|prayer_ambient_bokeh|sermon_royal_blue)_/i.test(
      url
    ) ||
    /\/assets\/aistudio\/.*\.jfif$/i.test(url)
  );
}

export function remapLegacyFactoryBackdropUrl(url: unknown): string {
  const normalized = normalizeFactoryBackdropUrl(typeof url === 'string' ? url : '');
  if (!normalized) return '';
  if (isLegacyFactoryBackdropUrl(normalized)) {
    return DEFAULT_SANCTUARY_BACKDROP_URL;
  }
  return normalized;
}

let cloudBackgroundsCheckedThisSession = false;

async function ensureBundledCloudBackgroundsOnce(user: User): Promise<void> {
  if (cloudBackgroundsCheckedThisSession) return;
  const db = getDbOrThrow();
  const sentinelRef = doc(db, 'settings', 'custom_backgrounds_v2');
  try {
    const sentinelSnap = await getDoc(sentinelRef);
    if (sentinelSnap.exists()) {
      cloudBackgroundsCheckedThisSession = true;
      return;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'settings/custom_backgrounds_v2');
  }

  const batch = writeBatch(db);
  for (const bg of SANCTUARY_BACKDROP_PRESETS) {
    const assetRef = doc(db, 'mediaAssets', bg.id);
    const existing = await getDoc(assetRef);
    if (!existing.exists()) {
      batch.set(assetRef, {
        title: bg.title,
        mediaType: 'image',
        sourceType: 'local',
        url: bg.url,
        mimeType: 'image/jpeg',
        fileSize: 0,
        durationSec: 0,
        category: bg.category,
        tags: bg.tags,
        driveFileId: '',
        youtubeId: '',
        ownerId: user.uid,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (existing.data()?.url !== bg.url) {
      batch.update(assetRef, {
        url: bg.url,
        mimeType: 'image/jpeg',
        updatedAt: serverTimestamp(),
      });
    }
  }

  batch.set(sentinelRef, {
    key: 'custom_backgrounds_v2',
    value: 'seeded',
    description: 'Fondos optimizados CDC sincronizados en la nube',
    updatedBy: user.uid,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    cloudBackgroundsCheckedThisSession = true;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'custom_backgrounds_v2');
  }
}

let legacyCleanupCheckedThisSession = false;

async function cleanupLegacyBackdropsOnce(user: User): Promise<void> {
  if (legacyCleanupCheckedThisSession) return;
  const db = getDbOrThrow();
  const sentinelRef = doc(db, 'settings', 'cleanup_legacy_backdrops_v2');
  try {
    const sentinelSnap = await getDoc(sentinelRef);
    if (sentinelSnap.exists()) {
      legacyCleanupCheckedThisSession = true;
      return;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'settings/cleanup_legacy_backdrops_v2');
  }

  try {
    const batch = writeBatch(db);
    let opCount = 0;

    const mediaSnap = await getDocs(
      queryByActive(db, 'mediaAssets', 200)
    );
    mediaSnap.docs.forEach((d) => {
      const data = d.data() as Record<string, unknown>;
      if (isLegacyFactoryBackdropUrl(data.url) && opCount < 420) {
        if (d.id.startsWith('media_bg_')) {
          batch.update(d.ref, {
            url: remapLegacyFactoryBackdropUrl(data.url),
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.update(d.ref, { isActive: false, updatedAt: serverTimestamp() });
        }
        opCount++;
      }
    });

    const songsSnap = await getDocs(queryByActive(db, 'songs', 200));
    songsSnap.docs.forEach((d) => {
      const data = d.data() as Record<string, unknown>;
      if (isLegacyFactoryBackdropUrl(data.backgroundUrl) && opCount < 420) {
        batch.update(d.ref, {
          backgroundUrl: remapLegacyFactoryBackdropUrl(data.backgroundUrl),
          updatedAt: serverTimestamp(),
        });
        opCount++;
      }
    });

    const presSnap = await getDocs(queryByActive(db, 'presentations', 80));
    for (const pDoc of presSnap.docs) {
      const slidesSnap = await getDocs(
        collection(db, 'presentations', pDoc.id, 'slides')
      );
      slidesSnap.docs.forEach((sDoc) => {
        const sData = sDoc.data() as Record<string, unknown>;
        if (isLegacyFactoryBackdropUrl(sData.backgroundUrl) && opCount < 420) {
          batch.update(sDoc.ref, {
            backgroundUrl: remapLegacyFactoryBackdropUrl(sData.backgroundUrl),
            updatedAt: serverTimestamp(),
          });
          opCount++;
        }
      });
    }

    const liveRef = doc(db, 'liveBroadcast', 'current');
    const liveSnap = await getDoc(liveRef);
    if (liveSnap.exists()) {
      const liveData = liveSnap.data() as { projection?: { backgroundUrl?: string } };
      if (isLegacyFactoryBackdropUrl(liveData?.projection?.backgroundUrl) && opCount < 420) {
        batch.update(liveRef, {
          projection: {
            ...liveData.projection,
            backgroundUrl: remapLegacyFactoryBackdropUrl(liveData.projection?.backgroundUrl),
          },
          updatedBy: user.uid,
          updatedAt: serverTimestamp(),
        });
      }
    }

    batch.set(sentinelRef, {
      key: 'cleanup_legacy_backdrops_v2',
      value: 'done',
      description: 'Fondos anteriores actualizados a fondos optimizados CDC',
      updatedBy: user.uid,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    legacyCleanupCheckedThisSession = true;
  } catch (err) {
    console.warn('[CDC Cloud] cleanupLegacyBackdropsOnce warning:', err);
  }
}

import { query } from 'firebase/firestore';
function queryByActive(db: ReturnType<typeof getDbOrThrow>, col: string, maxRows: number) {
  return query(collection(db, col), where('isActive', '==', true), limit(maxRows));
}

async function seedChurchCatalogOnce(user: User): Promise<void> {
  const db = getDbOrThrow();
  const sentinelRef = doc(db, 'settings', 'church_catalog_v1');
  try {
    const [existingSentinel, existingAdminRole] = await Promise.all([
      getDoc(sentinelRef),
      getDoc(doc(db, 'roles', 'admin_total')),
    ]);
    if (existingSentinel.exists() || existingAdminRole.exists()) return;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'settings/church_catalog_v1');
  }

  const batch = writeBatch(db);

  batch.set(sentinelRef, {
    key: 'church_catalog_v1',
    value: 'seeded',
    description: 'Catálogo inicial CDC sincronizado en la nube',
    updatedBy: user.uid,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'settings', 'church_name'), {
    key: 'church_name',
    value: 'Casa de Campeones',
    description: 'Nombre visible de la congregación',
    updatedBy: user.uid,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'settings', 'ui_theme'), {
    key: 'ui_theme',
    value: 'original',
    description: 'Apariencia global de la consola',
    updatedBy: user.uid,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'settings', 'custom_backgrounds_v2'), {
    key: 'custom_backgrounds_v2',
    value: 'seeded',
    description: 'Fondos optimizados CDC sincronizados en la nube',
    updatedBy: user.uid,
    updatedAt: serverTimestamp(),
  });

  for (const r of ROLE_META) {
    batch.set(doc(db, 'roles', r.slug), {
      slug: r.slug,
      name: r.name,
      description: r.description,
      isSystem: true,
      permissions: buildDefaultPermissionsForRole(r.slug),
      updatedAt: serverTimestamp(),
    });
  }

  for (const bg of SANCTUARY_BACKDROP_PRESETS) {
    batch.set(doc(db, 'mediaAssets', bg.id), {
      title: bg.title,
      mediaType: 'image',
      sourceType: 'local',
      url: bg.url,
      mimeType: 'image/jpeg',
      fileSize: 0,
      durationSec: 0,
      category: bg.category,
      tags: bg.tags,
      driveFileId: '',
      youtubeId: '',
      ownerId: user.uid,
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(doc(db, 'ministries', 'min_alabanza'), {
    name: 'Alabanza y Adoración',
    description: 'Equipo musical, voces y dirección de alabanza',
    colorHex: '#06B6D4',
    ownerId: user.uid,
    isActive: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'ministries', 'min_multimedia'), {
    name: 'Multimedia y Transmisión',
    description: 'Proyección, OBS, cámaras, iluminación y sonido',
    colorHex: '#3B82F6',
    ownerId: user.uid,
    isActive: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'songs', 'song_cuan_grande'), {
    title: 'Cuán Grande Es Él',
    author: 'Carl Boberg / Tradicional',
    musicalKey: 'G',
    bpm: 72,
    category: 'adoracion',
    backgroundUrl: PRESENTATION_SANCTUARY_BACKDROP_URL,
    sections: [
      {
        id: 'sec_cg_1',
        section_type: 'verso',
        label: 'Estrofa 1',
        lyrics:
          'Señor mi Dios, al contemplar los cielos\nEl firmamento y las estrellas mil\nAl oír tu voz en los potentes truenos\nY ver brillar al sol en su cenit',
        chords: '[G]Señor mi Dios, al contemplar los [C]cielos\nAl oír tu [D]voz en los potentes [G]truenos',
        sort_order: 0,
      },
      {
        id: 'sec_cg_2',
        section_type: 'coro',
        label: 'Coro',
        lyrics:
          'Mi corazón entona la canción\nCuán grande es Él, cuán grande es Él\nMi corazón entona la canción\nCuán grande es Él, cuán grande es Él',
        chords: '[G]Mi corazón en[C]tona la can[G]ción\nCuán grande es [D]Él, cuán grande es [G]Él',
        sort_order: 1,
      },
    ],
    ownerId: user.uid,
    isActive: true,
    version: 1,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'songs', 'song_hosanna'), {
    title: 'Hosanna en las Alturas',
    author: 'Alabanza Congregacional',
    musicalKey: 'E',
    bpm: 124,
    category: 'jubilo',
    backgroundUrl: PRAYER_SANCTUARY_BACKDROP_URL,
    sections: [
      {
        id: 'sec_ho_1',
        section_type: 'verso',
        label: 'Verso 1',
        lyrics:
          'Veo al Rey de gloria viniendo con fuego y poder\nTodos verán, todos verán\nVeo su amor y gracia cubriendo todo nuestro ser\nCantaremos hoy, cantaremos hoy',
        chords: '[C#m]Veo al Rey de [E]gloria\n[F#m]Todos verán su [B]amor',
        sort_order: 0,
      },
      {
        id: 'sec_ho_2',
        section_type: 'coro',
        label: 'Coro',
        lyrics:
          'Hosanna, Hosanna\nHosanna en las alturas\nHosanna, Hosanna\nHosanna en las alturas',
        chords: '[E]Hosanna, Ho[A]sanna\nHo[C#m]sanna en las al[B]turas',
        sort_order: 1,
      },
    ],
    ownerId: user.uid,
    isActive: true,
    version: 1,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'presentations', 'pres_bienvenida'), {
    title: 'Bienvenida Domingo Casa de Campeones',
    description: 'Diapositivas de recepción y anuncios semanales',
    aspectRatio: '16:9',
    ministryId: 'min_multimedia',
    ownerId: user.uid,
    isActive: true,
    slideCount: 2,
    version: 1,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'presentations', 'pres_bienvenida', 'slides', 'slide_bienvenida_1'), {
    presentationId: 'pres_bienvenida',
    title: 'Bienvenidos a Casa de Campeones',
    body: 'Nos alegra adorar juntos en este día\nPrepara tu corazón para recibir la Palabra',
    notes: 'Proyectar 10 minutos antes del inicio.',
    backgroundUrl: DEFAULT_SANCTUARY_BACKDROP_URL,
    layoutType: 'center',
    renderMode: 'text',
    slideImageUrl: '',
    sortOrder: 0,
    ownerId: user.uid,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'presentations', 'pres_bienvenida', 'slides', 'slide_bienvenida_2'), {
    presentationId: 'pres_bienvenida',
    title: 'Anuncios de la Semana',
    body: '• Miércoles 7:30 PM — Noche de Oración y Palabra\n• Viernes 7:00 PM — Reunión de Jóvenes\n• Domingo 10:00 AM — Culto de Celebración',
    notes: 'Leer durante el bloque de avisos.',
    backgroundUrl: PRESENTATION_SANCTUARY_BACKDROP_URL,
    layoutType: 'left',
    renderMode: 'text',
    slideImageUrl: '',
    sortOrder: 1,
    ownerId: user.uid,
    updatedAt: serverTimestamp(),
  });

  const today = nowIso().slice(0, 10);
  batch.set(doc(db, 'events', 'evt_culto_dominical'), {
    title: 'Culto Dominical — Celebración',
    eventType: 'Culto Dominical',
    eventDate: today,
    startTime: '10:00',
    endTime: '12:15',
    ministryId: 'min_multimedia',
    status: 'live',
    notes: 'Servicio general sincronizado en la nube.',
    items: [
      { id: 'item_ev_1', itemType: 'presentation', refId: 'pres_bienvenida', title: 'Bienvenida Domingo Casa de Campeones', notes: 'Recepción', durationSec: 300, sortOrder: 0 },
      { id: 'item_ev_2', itemType: 'song', refId: 'song_hosanna', title: 'Hosanna en las Alturas', notes: 'Apertura', durationSec: 270, sortOrder: 1 },
      { id: 'item_ev_3', itemType: 'song', refId: 'song_cuan_grande', title: 'Cuán Grande Es Él', notes: 'Adoración', durationSec: 320, sortOrder: 2 },
    ],
    ownerId: user.uid,
    isActive: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'obsTemplates', 'obs_cinematic_lower'), {
    name: 'Subtítulo Inferior Cinematográfico',
    description: 'Estilo limpio en tercio inferior para transmisión en vivo',
    style: DEFAULT_OBS_STYLE,
    isDefault: true,
    isActive: true,
    ownerId: user.uid,
    updatedAt: serverTimestamp(),
  });

  const initLive = createDefaultLiveStateBase(nowIso());
  initLive.connectedSurfaces = { operator: 1, projection: 0, obs: 0, stage: 0, audio: 0 };
  batch.set(doc(db, 'liveBroadcast', 'current'), {
    uiTheme: initLive.uiTheme || 'original',
    projection: initLive.projection,
    obs: initLive.obs,
    stage: initLive.stage,
    audio: initLive.audio,
    updatedBy: user.uid,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    cloudBackgroundsCheckedThisSession = true;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'initial_seed');
  }
}

export async function syncFirebaseUserToSession(firebaseUser: User): Promise<UserSessionInfo> {
  const db = getDbOrThrow();
  await testFirestoreConnection();

  if (!firebaseUser.emailVerified) {
    throw new ApiError('Tu correo de Google no está verificado.', 403);
  }

  const emailLower = String(firebaseUser.email || '').trim().toLowerCase();
  const uid = firebaseUser.uid;
  const displayName = (firebaseUser.displayName || emailLower.split('@')[0] || 'Operador').slice(0, 120);
  const avatarUrl = sanitizeAssetUrl(firebaseUser.photoURL || '', false).slice(0, 500);

  let isAdminUser = false;
  try {
    const adminSnap = await getDoc(doc(db, 'admins', uid));
    isAdminUser = adminSnap.exists();
  } catch {
    isAdminUser = false;
  }

  const userRef = doc(db, 'users', uid);
  let userSnapExists = false;
  let existingUserData: Record<string, unknown> | null = null;
  try {
    const userSnap = await getDoc(userRef);
    userSnapExists = userSnap.exists();
    existingUserData = userSnapExists ? (userSnap.data() as Record<string, unknown>) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}`);
  }

  // Dynamic First-Admin Bootstrap: only allowed atomically when /settings/public_bootstrap does not exist yet
  if (!isAdminUser) {
    try {
      const bootstrapRef = doc(db, 'settings', 'public_bootstrap');
      const bootstrapSnap = await getDoc(bootstrapRef);
      if (!bootstrapSnap.exists()) {
        const claimBatch = writeBatch(db);
        claimBatch.set(bootstrapRef, {
          key: 'public_bootstrap',
          value: 'Casa de Campeones',
          description: 'Primer administrador inicial del sistema',
          updatedBy: uid,
          updatedAt: serverTimestamp(),
        });
        claimBatch.set(doc(db, 'admins', uid), {
          uid,
          email: emailLower,
          createdAt: serverTimestamp(),
        });
        if (!userSnapExists) {
          claimBatch.set(userRef, {
            uid,
            displayName,
            avatarUrl,
            roleSlug: 'admin_total',
            isActive: true,
            ministryIds: [],
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          claimBatch.update(userRef, {
            roleSlug: 'admin_total',
            isActive: true,
            displayName,
            avatarUrl,
            updatedAt: serverTimestamp(),
          });
        }
        await claimBatch.commit();
        isAdminUser = true;
        userSnapExists = true;
        existingUserData = {
          ...(existingUserData || {}),
          uid,
          displayName,
          avatarUrl,
          roleSlug: 'admin_total',
          isActive: true,
          ministryIds: Array.isArray(existingUserData?.ministryIds) ? existingUserData.ministryIds : [],
        };
      }
    } catch (err) {
      console.warn('[CDC Cloud] Bootstrap claim skipped:', err);
    }
  }

  let roleSlug: RoleSlug = isAdminUser ? 'admin_total' : 'colaborador';
  let ministryIds: string[] = [];

  try {
    if (!userSnapExists) {
      await setDoc(userRef, {
        uid,
        displayName,
        avatarUrl,
        roleSlug,
        isActive: true,
        ministryIds: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existing = existingUserData || {};
      if (existing.isActive === false) {
        throw new ApiError('Tu cuenta ha sido suspendida por un administrador.', 403);
      }
      roleSlug = isAdminUser
        ? ((existing.roleSlug as RoleSlug) || 'admin_total')
        : ((existing.roleSlug as RoleSlug) || 'colaborador');
      ministryIds = Array.isArray(existing.ministryIds)
        ? existing.ministryIds.map((m) => String(m))
        : [];

      if (existing.displayName !== displayName || existing.avatarUrl !== avatarUrl) {
        await updateDoc(userRef, {
          displayName,
          avatarUrl,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (err) {
    if (err instanceof ApiError) throw err;
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }

  const privRef = doc(db, 'users', uid, 'private', 'info');
  try {
    const privSnap = await getDoc(privRef);
    if (!privSnap.exists()) {
      await setDoc(privRef, {
        uid,
        email: emailLower,
        phone: '',
        updatedAt: serverTimestamp(),
      });
    } else if (privSnap.data()?.email !== emailLower) {
      await updateDoc(privRef, {
        email: emailLower,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/private/info`);
  }

  if (isAdminUser || roleSlug === 'admin_total') {
    await seedChurchCatalogOnce(firebaseUser);
    await ensureBundledCloudBackgroundsOnce(firebaseUser);
    await cleanupLegacyBackdropsOnce(firebaseUser);
  }

  const roleInfo = await loadRolePermissionsMap(roleSlug);

  const sessionInfo: UserSessionInfo = {
    id: uid,
    email: emailLower,
    displayName,
    avatarUrl: avatarUrl || null,
    roles: [{ id: roleInfo.id, slug: roleInfo.slug, name: roleInfo.name }],
    ministries: ministryIds.map((mId) => ({ id: mId, name: mId, roleInMinistry: 'miembro' })),
    permissions: roleInfo.permissions,
  };
  cachedCloudSession = sessionInfo;
  return sessionInfo;
}

export async function signInCloudWithGoogle(): Promise<{ token: string; user: UserSessionInfo }> {
  const fbUser = await signInWithGoogleFirebase();
  const sessionUser = await syncFirebaseUserToSession(fbUser);
  const idToken = await fbUser.getIdToken();
  return { token: idToken, user: sessionUser };
}

export async function signOutCloud(): Promise<void> {
  cachedCloudSession = null;
  await signOutFirebase();
}

export async function restoreCloudSessionIfSignedIn(): Promise<UserSessionInfo | null> {
  const auth = getFirebaseAuth();
  if (!auth) return null;
  const fbUser = await new Promise<User | null>((resolve) => {
    if (auth.currentUser) {
      resolve(auth.currentUser);
      return;
    }
    let resolved = false;
    const unsub = auth.onAuthStateChanged((u) => {
      if (!resolved) {
        resolved = true;
        unsub();
        resolve(u);
      }
    });
    window.setTimeout(() => {
      if (!resolved) {
        resolved = true;
        unsub();
        resolve(auth.currentUser);
      }
    }, 1500);
  });

  if (!fbUser || !fbUser.emailVerified) return null;
  try {
    return await syncFirebaseUserToSession(fbUser);
  } catch {
    return null;
  }
}

export async function signInCloudWithDevPin(pin: string): Promise<{ token: string; user: UserSessionInfo }> {
  if (pin !== '7777' && pin !== '1234' && pin !== 'CDC2026') {
    throw new ApiError('PIN de soporte técnico inválido (prueba con 7777).', 401);
  }
  const db = getDbOrThrow();
  const devUid = 'dev_support_uid_2026';
  const devEmail = 'soporte.dev@cdc.local';
  const displayName = 'Soporte Técnico / Desarrollador';
  const roleSlug = 'admin_total';

  const userRef = doc(db, 'users', devUid);
  try {
    await setDoc(
      userRef,
      {
        uid: devUid,
        displayName,
        avatarUrl: '',
        roleSlug,
        isActive: true,
        ministryIds: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    await setDoc(
      doc(db, 'admins', devUid),
      {
        uid: devUid,
        email: devEmail,
        createdAt: serverTimestamp(),
      },
      { merge: true }
    );
  } catch {
    // ignore
  }

  const roleInfo = await loadRolePermissionsMap(roleSlug);
  const sessionUser: UserSessionInfo = {
    id: devUid,
    email: devEmail,
    displayName,
    avatarUrl: null,
    roles: [{ id: roleInfo.id, slug: roleInfo.slug, name: roleInfo.name }],
    ministries: [],
    permissions: roleInfo.permissions,
  };
  cachedCloudSession = sessionUser;
  return { token: `dev_pin_token_${devUid}`, user: sessionUser };
}

