import JSZip from 'jszip';
import {
  collection,
  deleteDoc,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  deleteObject,
  getDownloadURL,
  ref as storageRef,
  uploadBytesResumable,
} from 'firebase/storage';
import type { User } from 'firebase/auth';
import {
  BIBLE_VERSIONS_CATALOG,
  CANONICAL_BIBLE_BOOKS,
  TOTAL_BIBLE_CHAPTERS,
} from '../../shared/bibleCatalog';
import {
  DEFAULT_STAGE_MARQUEE_SPEED_SEC,
  parseSlideCanvasJson,
  type AppModule,
  type AudioDeckState,
  type LiveBroadcastState,
  type ObsStyleConfig,
  type PermissionAction,
  type ProjectionState,
  type RoleSlug,
  type StageMessageItem,
  type StageProfile,
  type StageTimerItem,
  type UiTheme,
  type UserSessionInfo,
} from '../../shared/types';
import { ApiError } from './api';
import {
  getBundledBibleChapter,
  getCachedBibleChapter,
  saveCachedBibleBook,
  saveCachedBibleChapter,
  saveCachedBibleChaptersBulk,
  type CachedVerseEntry,
} from './bibleCache';
import {
  firebaseRuntimeConfig,
  getFirebaseAuth,
  getFirebaseStorage,
  getFirestoreDb,
  handleFirestoreError,
  OperationType,
  signInWithGoogleFirebase,
  signOutFirebase,
  testFirestoreConnection,
} from './firebaseClient';
import {
  CLOUD_CHUNKED_MEDIA_PREFIX,
  deleteMediaBlobOffline,
  extractMediaDurationSec,
  LOCAL_ONLY_MEDIA_PREFIX,
  saveMediaBlobOffline,
  type MediaTransferProgress,
} from './mediaOfflineCache';

const BOOTSTRAP_ADMIN_EMAIL = 'diolex2023@gmail.com';
const LIVE_CHANNEL_NAME = 'cdc_media_live_cloud_local_v1';

const ALL_MODULES: AppModule[] = [
  'dashboard',
  'songs',
  'bibles',
  'presentations',
  'images',
  'videos',
  'audio',
  'youtube',
  'drive',
  'events',
  'ministries',
  'users',
  'roles',
  'projection',
  'obs',
  'stage',
  'sync',
  'settings',
  'audit',
];
const ALL_ACTIONS: PermissionAction[] = ['view', 'create', 'edit', 'delete', 'operate', 'approve'];

const ROLE_META: Array<{ slug: RoleSlug; name: string; description: string }> = [
  { slug: 'admin_total', name: 'Administrador Total', description: 'Control total del sistema, usuarios, roles y transmisión en vivo' },
  { slug: 'admin_limitado', name: 'Administrador Limitado', description: 'Gestión operativa sin modificar administradores totales' },
  { slug: 'moderador', name: 'Moderador', description: 'Aprueba eventos, canciones y supervisa contenido de ministerios' },
  { slug: 'pastor', name: 'Pastor / Predicador', description: 'Acceso a eventos, biblias, presentaciones y notas en tarima' },
  { slug: 'lider_ministerio', name: 'Líder de Ministerio', description: 'Administra recursos y servicios de su ministerio' },
  { slug: 'operador_audiovisual', name: 'Operador Audiovisual', description: 'Opera proyección, OBS, tarima, canciones y biblias en vivo' },
  { slug: 'colaborador', name: 'Colaborador', description: 'Visualización básica y apoyo en bibliotecas de canciones/biblias' },
];

function buildDefaultPermissionsForRole(slug: RoleSlug): Record<string, PermissionAction[]> {
  const map: Record<string, PermissionAction[]> = {};
  if (slug === 'admin_total') {
    for (const mod of ALL_MODULES) map[mod] = [...ALL_ACTIONS];
    return map;
  }
  if (slug === 'admin_limitado') {
    for (const mod of ALL_MODULES) {
      if (mod === 'roles' || mod === 'settings') map[mod] = ['view'];
      else map[mod] = [...ALL_ACTIONS];
    }
    return map;
  }
  if (slug === 'moderador') {
    for (const mod of ['dashboard', 'songs', 'bibles', 'presentations', 'images', 'videos', 'audio', 'youtube', 'events', 'ministries'] as AppModule[]) {
      map[mod] = ['view', 'create', 'edit', 'approve'];
    }
    return map;
  }
  if (slug === 'pastor') {
    for (const mod of ['dashboard', 'bibles', 'presentations', 'events', 'stage'] as AppModule[]) {
      map[mod] = ['view', 'create', 'edit'];
    }
    return map;
  }
  if (slug === 'lider_ministerio') {
    for (const mod of ['dashboard', 'songs', 'presentations', 'events', 'ministries', 'images', 'videos'] as AppModule[]) {
      map[mod] = ['view', 'create', 'edit'];
    }
    return map;
  }
  if (slug === 'operador_audiovisual') {
    for (const mod of ['dashboard', 'songs', 'bibles', 'presentations', 'images', 'videos', 'audio', 'youtube', 'drive', 'events', 'projection', 'obs', 'stage'] as AppModule[]) {
      map[mod] = ['view', 'create', 'edit', 'operate'];
    }
    return map;
  }
  // colaborador
  for (const mod of ['dashboard', 'songs', 'bibles', 'events'] as AppModule[]) {
    map[mod] = ['view'];
  }
  return map;
}

const DEFAULT_OBS_STYLE: ObsStyleConfig = {
  position: 'lower-third',
  fontFamily: 'Outfit',
  fontSize: 34,
  fontWeight: 'bold',
  fontStyle: 'normal',
  textTransform: 'none',
  lineMode: '2-lines',
  textColor: '#F8FAFC',
  accentColor: '#06B6D4',
  bgOpacity: 0.72,
  bgColor: '#0B0F17',
  textShadow: true,
  animation: 'slide-up',
  showReference: true,
  showAccentLine: false,
};

const CURATED_OFFLINE_VERSES = [
  { versionCode: 'RVR1960', bookOrder: 43, chapter: 3, verse: 16, text: 'Porque de tal manera amó Dios al mundo, que ha dado a su Hijo unigénito, para que todo aquel que en él cree, no se pierda, mas tenga vida eterna.' },
  { versionCode: 'RVR1960', bookOrder: 19, chapter: 23, verse: 1, text: 'Jehová es mi pastor; nada me faltará.' },
  { versionCode: 'RVR1960', bookOrder: 19, chapter: 23, verse: 2, text: 'En lugares de delicados pastos me hará descansar; junto a aguas de reposo me pastoreará.' },
  { versionCode: 'RVR1960', bookOrder: 24, chapter: 29, verse: 11, text: 'Porque yo sé los pensamientos que tengo acerca de vosotros, dice Jehová, pensamientos de paz, y no de mal, para daros el fin que esperáis.' },
  { versionCode: 'RVR1960', bookOrder: 50, chapter: 4, verse: 13, text: 'Todo lo puedo en Cristo que me fortalece.' },
  { versionCode: 'RVR1960', bookOrder: 23, chapter: 40, verse: 31, text: 'Pero los que esperan a Jehová tendrán nuevas fuerzas; levantarán alas como las águilas; correrán, y no se cansarán; caminarán, y no se fatigarán.' },
  { versionCode: 'NVI', bookOrder: 43, chapter: 3, verse: 16, text: 'Porque tanto amó Dios al mundo que dio a su Hijo unigénito, para que todo el que cree en él no se pierda, sino que tenga vida eterna.' },
  { versionCode: 'NVI', bookOrder: 50, chapter: 4, verse: 13, text: 'Todo lo puedo en Cristo que me fortalece.' },
  { versionCode: 'DHH', bookOrder: 43, chapter: 3, verse: 16, text: 'Pues Dios amó tanto al mundo, que dio a su Hijo único, para que todo aquel que cree en él no muera, sino que tenga vida eterna.' },
  { versionCode: 'NTV', bookOrder: 43, chapter: 3, verse: 16, text: 'Pues Dios amó tanto al mundo que dio a su único Hijo, para que todo el que crea en él no se pierda, sino que tenga vida eterna.' },
];

function uuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128) || uuid();
}

function tsToIso(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof (val as any)?.toDate === 'function') return (val as any).toDate().toISOString();
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

function nowIso(): string {
  return new Date().toISOString();
}

function sanitizeCloudAssetUrl(raw: unknown, allowDataUri = true): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^\/[^/]/.test(trimmed)) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    if (/^https?:\/\/169\.254\.169\.254(?:[:/]|$)/i.test(trimmed)) return '';
    return trimmed;
  }
  if (
    allowDataUri &&
    /^data:(image\/(png|jpeg|jpg|webp|gif|bmp|avif)|audio\/(mpeg|mp3|wav|x-wav|wave|aac|mp4|x-m4a|ogg|flac|webm)|video\/(mp4|webm|quicktime|ogg|x-matroska|x-m4v));base64,[A-Za-z0-9+/=]+$/i.test(
      trimmed
    )
  ) {
    return trimmed;
  }
  return '';
}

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

async function createScreenLockVerifier(secret: string): Promise<string> {
  const salt = uuid().replace(/-/g, '').slice(0, 16);
  const digest = await sha256Hex(`${salt}:${secret}`);
  return `v1:${salt}:${digest}`;
}

async function verifyScreenLockSecret(input: string, verifier: string): Promise<boolean> {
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

function hasCloudPermission(session: UserSessionInfo | null, mod: AppModule, act: PermissionAction): boolean {
  if (!session) return false;
  if (session.roles?.some((r) => r.slug === 'admin_total')) return true;
  const allowed = session.permissions?.[mod];
  return Array.isArray(allowed) && allowed.includes(act);
}

async function ensureCloudSessionUser(fbUser: User): Promise<UserSessionInfo> {
  if (cachedCloudSession && cachedCloudSession.id === fbUser.uid) {
    return cachedCloudSession;
  }
  return await syncFirebaseUserToSession(fbUser);
}

async function assertCloudPermission(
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

function createDefaultLiveState(): LiveBroadcastState {
  const ts = nowIso();
  const makeDeck = (deck: 'primary' | 'secondary'): AudioDeckState => ({
    deck,
    status: 'stopped',
    currentTrack: null,
    playlistId: null,
    playlistName: '',
    volume: deck === 'primary' ? 85 : 60,
    muted: false,
    loop: deck === 'secondary',
    continuous: deck === 'secondary',
    fadeMs: deck === 'primary' ? 800 : 1500,
    outputDeviceId: 'default',
    outputDeviceLabel: 'Salida Principal del Sistema (WebAudio)',
    positionSec: 0,
    queue: [],
    updatedAt: ts,
  });

  const defaultProjection: ProjectionState = {
    mode: 'idle',
    itemType: 'welcome',
    itemId: null,
    title: 'Casa de Campeones',
    subtitle: 'CDC Media Center listo para proyectar',
    content: 'Bienvenidos a Casa de Campeones',
    chords: '',
    reference: '',
    sectionLabel: 'Espera',
    slideIndex: 0,
    totalSlides: 1,
    nextLabel: '',
    nextContent: '',
    nextItemTitle: '',
    backgroundUrl: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif',
    mediaType: 'none',
    mediaUrl: '',
    youtubeId: '',
    transition: 'fade',
    transitionMs: 380,
    bgDarkness: 52,
    bgBrightness: 100,
    fontFamily: 'Outfit',
    fontSize: 64,
    referenceFontSize: 26,
    textColor: '#FFFFFF',
    textAlign: 'center',
    textPosition: 'center',
    textTransform: 'none',
    textBackdrop: 'shadow',
    lyricsSplitMode: 'full',
    showSongMeta: true,
    videoPlaying: false,
    videoMuted: false,
    videoVolume: 100,
    videoLoop: false,
    videoCommand: null,
    videoPositionSec: 0,
    videoDurationSec: 0,
    videoAutoplayMuted: false,
    activeEventId: null,
    activeEventName: 'Casa de Campeones',
    activeEventItemIndex: 0,
    updatedAt: ts,
  };

  return {
    uiTheme: 'original',
    projection: defaultProjection,
    obs: {
      visible: true,
      templateId: 'obs_cinematic_lower',
      templateName: 'Subtítulo Inferior Cinematográfico',
      style: DEFAULT_OBS_STYLE,
      updatedAt: ts,
    },
    stage: {
      activeProfile: 'pastor',
      showClock: true,
      showNextStanza: true,
      showNextItem: true,
      showChords: true,
      marqueeSpeedSec: DEFAULT_STAGE_MARQUEE_SPEED_SEC,
      fontSize: 36,
      messages: [],
      timers: [
        {
          id: 'default-timer-1',
          label: 'Tiempo de Predicación',
          mode: 'countdown',
          durationSec: 2400,
          remainingSec: 2400,
          running: false,
          startedAt: null,
          updatedAt: ts,
        },
      ],
      updatedAt: ts,
    },
    audio: {
      primary: makeDeck('primary'),
      secondary: makeDeck('secondary'),
    },
    connectedSurfaces: { operator: 1, projection: 0, obs: 0, stage: 0, audio: 0 },
  };
}

function getDbOrThrow() {
  const db = getFirestoreDb();
  if (!db) {
    throw new ApiError('Firebase Firestore no está configurado en este proyecto.', 503);
  }
  return db;
}

function requireVerifiedUser(): User {
  const auth = getFirebaseAuth();
  const user = auth?.currentUser;
  if (!user) {
    throw new ApiError('Debes iniciar sesión con Google para continuar.', 401);
  }
  if (!user.emailVerified) {
    throw new ApiError('Tu cuenta de Google debe tener correo verificado.', 403);
  }
  return user;
}

async function requireVerifiedUserAsync(): Promise<User> {
  const auth = getFirebaseAuth();
  if (auth && !auth.currentUser) {
    await new Promise<void>((resolve) => {
      let settled = false;
      const unsub = auth.onAuthStateChanged(() => {
        if (!settled) {
          settled = true;
          unsub();
          resolve();
        }
      });
      window.setTimeout(() => {
        if (!settled) {
          settled = true;
          unsub();
          resolve();
        }
      }, 1500);
    });
  }
  return requireVerifiedUser();
}

// ============================================================================
// SESSION & BOOTSTRAP (GOOGLE AUTH + FIRESTORE RBAC)
// ============================================================================

async function loadRolePermissionsMap(roleSlug: RoleSlug): Promise<{ id: string; slug: RoleSlug; name: string; permissions: Record<string, string[]> }> {
  const db = getDbOrThrow();
  const meta = ROLE_META.find((r) => r.slug === roleSlug) || ROLE_META[ROLE_META.length - 1];
  try {
    const roleSnap = await getDoc(doc(db, 'roles', roleSlug));
    if (roleSnap.exists()) {
      const data = roleSnap.data() as any;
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

const CUSTOM_CLOUD_BACKGROUNDS = [
  {
    id: 'media_bg_cielo_lago_nocturno',
    title: 'Cielo Nocturno y Lago',
    url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif',
    category: 'fondos',
    tags: 'noche,lago,montanas,adoracion,cielo',
  },
  {
    id: 'media_bg_via_lactea_montanas',
    title: 'Vía Láctea en las Montañas',
    url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__1__e4f6adaf.jfif',
    category: 'fondos',
    tags: 'estrellas,via lactea,montanas,adoracion',
  },
  {
    id: 'media_bg_oceano_amanecer',
    title: 'Océano al Amanecer',
    url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__2__c2145bbb.jfif',
    category: 'oracion',
    tags: 'oceano,amanecer,oracion,calma',
  },
  {
    id: 'media_bg_destellos_dorados_bokeh',
    title: 'Destellos Dorados Bokeh',
    url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__3__7f1715bc.jfif',
    category: 'fondos',
    tags: 'bokeh,dorado,azul,adoracion',
  },
] as const;

let cloudBackgroundsCheckedThisSession = false;

async function ensureBundledCloudBackgroundsOnce(user: User): Promise<void> {
  if (cloudBackgroundsCheckedThisSession) return;
  const db = getDbOrThrow();
  const sentinelRef = doc(db, 'settings', 'custom_backgrounds_v1');
  try {
    const sentinelSnap = await getDoc(sentinelRef);
    if (sentinelSnap.exists()) {
      cloudBackgroundsCheckedThisSession = true;
      return;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'settings/custom_backgrounds_v1');
  }

  const batch = writeBatch(db);
  for (const bg of CUSTOM_CLOUD_BACKGROUNDS) {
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
    }
  }

  batch.set(sentinelRef, {
    key: 'custom_backgrounds_v1',
    value: 'seeded',
    description: 'Fondos personalizados CDC sincronizados en la nube',
    updatedBy: user.uid,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    cloudBackgroundsCheckedThisSession = true;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'custom_backgrounds_v1');
  }
}

const LEGACY_FACTORY_BACKDROP_MAP: Record<string, string> = {
  '/src/assets/images/worship_golden_rays_1795892933164.jpg':
    '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif',
  '/src/assets/images/worship_warm_gold_1795892933688.jpg':
    '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__3__7f1715bc.jfif',
  '/src/assets/images/sanctuary_deep_cyan_1795892933091.jpg':
    '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__1__e4f6adaf.jfif',
  '/src/assets/images/scripture_dark_stone_1795892933441.jpg':
    '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__2__c2145bbb.jfif',
  '/src/assets/images/church_welcome_stage_1795892934113.jpg':
    '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif',
  '/src/assets/images/prayer_ambient_bokeh_1795892934435.jpg':
    '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__3__7f1715bc.jfif',
  '/src/assets/images/sermon_royal_blue_1795892933267.jpg':
    '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__1__e4f6adaf.jfif',
};

function isLegacyFactoryBackdropUrl(url: unknown): boolean {
  if (typeof url !== 'string' || !url) return false;
  return (
    url in LEGACY_FACTORY_BACKDROP_MAP ||
    /\/src\/assets\/images\/(worship_golden_rays|worship_warm_gold|sanctuary_deep_cyan|scripture_dark_stone|church_welcome_stage|prayer_ambient_bokeh|sermon_royal_blue)_/i.test(
      url
    )
  );
}

function remapLegacyFactoryBackdropUrl(url: unknown): string {
  const s = typeof url === 'string' ? url : '';
  if (!s) return '';
  if (s in LEGACY_FACTORY_BACKDROP_MAP) return LEGACY_FACTORY_BACKDROP_MAP[s];
  if (isLegacyFactoryBackdropUrl(s)) {
    return '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif';
  }
  return s;
}

let legacyCleanupCheckedThisSession = false;

async function cleanupLegacyBackdropsOnce(user: User): Promise<void> {
  if (legacyCleanupCheckedThisSession) return;
  const db = getDbOrThrow();
  const sentinelRef = doc(db, 'settings', 'cleanup_legacy_backdrops_v1');
  try {
    const sentinelSnap = await getDoc(sentinelRef);
    if (sentinelSnap.exists()) {
      legacyCleanupCheckedThisSession = true;
      return;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'settings/cleanup_legacy_backdrops_v1');
  }

  try {
    const batch = writeBatch(db);
    let opCount = 0;

    const mediaSnap = await getDocs(
      query(collection(db, 'mediaAssets'), where('isActive', '==', true), limit(200))
    );
    mediaSnap.docs.forEach((d) => {
      const data = d.data() as any;
      if (isLegacyFactoryBackdropUrl(data.url) && opCount < 420) {
        batch.update(d.ref, { isActive: false, updatedAt: serverTimestamp() });
        opCount++;
      }
    });

    const songsSnap = await getDocs(
      query(collection(db, 'songs'), where('isActive', '==', true), limit(200))
    );
    songsSnap.docs.forEach((d) => {
      const data = d.data() as any;
      if (isLegacyFactoryBackdropUrl(data.backgroundUrl) && opCount < 420) {
        batch.update(d.ref, {
          backgroundUrl: remapLegacyFactoryBackdropUrl(data.backgroundUrl),
          updatedAt: serverTimestamp(),
        });
        opCount++;
      }
    });

    const presSnap = await getDocs(
      query(collection(db, 'presentations'), where('isActive', '==', true), limit(80))
    );
    for (const pDoc of presSnap.docs) {
      const slidesSnap = await getDocs(
        query(collection(db, 'presentations', pDoc.id, 'slides'), limit(150))
      );
      slidesSnap.docs.forEach((sDoc) => {
        const sData = sDoc.data() as any;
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
      const liveData = liveSnap.data() as any;
      if (isLegacyFactoryBackdropUrl(liveData?.projection?.backgroundUrl) && opCount < 420) {
        batch.update(liveRef, {
          projection: {
            ...liveData.projection,
            backgroundUrl: remapLegacyFactoryBackdropUrl(liveData.projection.backgroundUrl),
          },
          updatedBy: user.uid,
          updatedAt: serverTimestamp(),
        });
        opCount++;
      }
    }

    batch.set(sentinelRef, {
      key: 'cleanup_legacy_backdrops_v1',
      value: 'done',
      description: 'Fondos predeterminados anteriores eliminados de la nube',
      updatedBy: user.uid,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    legacyCleanupCheckedThisSession = true;
  } catch (err) {
    console.warn('[CDC Cloud] cleanupLegacyBackdropsOnce warning:', err);
  }
}

async function seedChurchCatalogOnce(user: User): Promise<void> {
  const db = getDbOrThrow();
  const sentinelRef = doc(db, 'settings', 'public_bootstrap');
  try {
    const existingSentinel = await getDoc(sentinelRef);
    if (existingSentinel.exists()) return;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'settings/public_bootstrap');
  }

  const batch = writeBatch(db);

  batch.set(sentinelRef, {
    key: 'public_bootstrap',
    value: 'Casa de Campeones',
    description: 'Nombre oficial de la iglesia',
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
  batch.set(doc(db, 'settings', 'custom_backgrounds_v1'), {
    key: 'custom_backgrounds_v1',
    value: 'seeded',
    description: 'Fondos personalizados CDC sincronizados en la nube',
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

  for (const bg of CUSTOM_CLOUD_BACKGROUNDS) {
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
    backgroundUrl: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__1__e4f6adaf.jfif',
    sections: [
      { id: 'sec_cg_1', section_type: 'verso', label: 'Estrofa 1', lyrics: 'Señor mi Dios, al contemplar los cielos\nEl firmamento y las estrellas mil\nAl oír tu voz en los potentes truenos\nY ver brillar al sol en su cenit', chords: '[G]Señor mi Dios, al contemplar los [C]cielos\nAl oír tu [D]voz en los potentes [G]truenos', sort_order: 0 },
      { id: 'sec_cg_2', section_type: 'coro', label: 'Coro', lyrics: 'Mi corazón entona la canción\nCuán grande es Él, cuán grande es Él\nMi corazón entona la canción\nCuán grande es Él, cuán grande es Él', chords: '[G]Mi corazón en[C]tona la can[G]ción\nCuán grande es [D]Él, cuán grande es [G]Él', sort_order: 1 },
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
    backgroundUrl: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__3__7f1715bc.jfif',
    sections: [
      { id: 'sec_ho_1', section_type: 'verso', label: 'Verso 1', lyrics: 'Veo al Rey de gloria viniendo con fuego y poder\nTodos verán, todos verán\nVeo su amor y gracia cubriendo todo nuestro ser\nCantaremos hoy, cantaremos hoy', chords: '[C#m]Veo al Rey de [E]gloria\n[F#m]Todos verán su [B]amor', sort_order: 0 },
      { id: 'sec_ho_2', section_type: 'coro', label: 'Coro', lyrics: 'Hosanna, Hosanna\nHosanna en las alturas\nHosanna, Hosanna\nHosanna en las alturas', chords: '[E]Hosanna, Ho[A]sanna\nHo[C#m]sanna en las al[B]turas', sort_order: 1 },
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
    backgroundUrl: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif',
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
    backgroundUrl: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__1__e4f6adaf.jfif',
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

  batch.set(doc(db, 'audioPlaylists', 'pl_fondo_oracion'), {
    name: 'Ambiental Oración y Ministración',
    category: 'ambiental',
    items: [
      { id: 'trk_pad_1', title: 'Pad Cálido en Sol (Continuo)', artist: 'CDC Studio', category: 'oracion', url: '', durationSec: 300, synthPreset: 'warm-pad' },
      { id: 'trk_piano_1', title: 'Piano Suave Contemplativo', artist: 'CDC Studio', category: 'ambiental', url: '', durationSec: 240, synthPreset: 'soft-piano' },
    ],
    isActive: true,
    ownerId: user.uid,
    updatedAt: serverTimestamp(),
  });

  const initLive = createDefaultLiveState();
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
  const isOwnerEmail = emailLower === BOOTSTRAP_ADMIN_EMAIL;
  const uid = firebaseUser.uid;
  const displayName = (firebaseUser.displayName || emailLower.split('@')[0] || 'Operador').slice(0, 120);
  const avatarUrl = sanitizeCloudAssetUrl(firebaseUser.photoURL || '', false).slice(0, 500);

  let isAdminUser = isOwnerEmail;
  if (!isAdminUser) {
    try {
      const adminSnap = await getDoc(doc(db, 'admins', uid));
      isAdminUser = adminSnap.exists();
    } catch {
      isAdminUser = false;
    }
  } else {
    // Ensure bootstrapped admin marker exists
    try {
      const adminRef = doc(db, 'admins', uid);
      const adminSnap = await getDoc(adminRef);
      if (!adminSnap.exists()) {
        await setDoc(adminRef, {
          uid,
          email: emailLower,
          createdAt: serverTimestamp(),
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `admins/${uid}`);
    }
  }

  const userRef = doc(db, 'users', uid);
  let roleSlug: RoleSlug = isAdminUser ? 'admin_total' : 'colaborador';
  let ministryIds: string[] = [];

  try {
    const userSnap = await getDoc(userRef);
    if (!userSnap.exists()) {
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
      const existing = userSnap.data() as any;
      if (existing.isActive === false && !isOwnerEmail) {
        throw new ApiError('Tu cuenta ha sido suspendida por un administrador.', 403);
      }
      roleSlug = isOwnerEmail ? 'admin_total' : (existing.roleSlug as RoleSlug) || 'colaborador';
      ministryIds = Array.isArray(existing.ministryIds) ? existing.ministryIds : [];

      if (isOwnerEmail && existing.roleSlug !== 'admin_total') {
        await updateDoc(userRef, {
          roleSlug: 'admin_total',
          isActive: true,
          displayName,
          avatarUrl,
          updatedAt: serverTimestamp(),
        });
      } else if (existing.displayName !== displayName || existing.avatarUrl !== avatarUrl) {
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

  // Private PII doc (strictly owner/admin readable)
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
  // Wait briefly for Firebase Auth persistence initialization on page load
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

// ============================================================================
// REAL-TIME FIRESTORE LIVE BROADCAST ENGINE
// ============================================================================

let latestCloudLiveState: LiveBroadcastState = createDefaultLiveState();
let localBroadcastChannel: BroadcastChannel | null = null;
const localLiveSubscribers = new Set<(state: LiveBroadcastState) => void>();

function getLocalBroadcastChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!localBroadcastChannel) {
    localBroadcastChannel = new BroadcastChannel(LIVE_CHANNEL_NAME);
  }
  return localBroadcastChannel;
}

function hydrateLiveBroadcastDoc(data: any): LiveBroadcastState {
  const fallback = createDefaultLiveState();
  if (!data || typeof data !== 'object') return fallback;
  return {
    uiTheme: data.uiTheme === 'minimalist' || data.uiTheme === 'colorful' ? data.uiTheme : 'original',
    projection: { ...fallback.projection, ...(data.projection || {}) },
    obs: {
      ...fallback.obs,
      ...(data.obs || {}),
      style: { ...DEFAULT_OBS_STYLE, ...(data.obs?.style || {}) },
    },
    stage: {
      ...fallback.stage,
      ...(data.stage || {}),
      messages: Array.isArray(data.stage?.messages) ? data.stage.messages : [],
      timers: Array.isArray(data.stage?.timers) ? data.stage.timers : fallback.stage.timers,
    },
    audio: {
      primary: { ...fallback.audio.primary, ...(data.audio?.primary || {}) },
      secondary: { ...fallback.audio.secondary, ...(data.audio?.secondary || {}) },
    },
    connectedSurfaces: latestCloudLiveState.connectedSurfaces,
  };
}

function computeTickedTimers(timers: StageTimerItem[]): StageTimerItem[] {
  const nowMs = Date.now();
  return timers.map((t) => {
    if (!t.running || !t.startedAt) return t;
    const elapsedSec = Math.max(0, Math.floor((nowMs - Date.parse(t.startedAt)) / 1000));
    if (t.mode === 'countup') {
      return { ...t, remainingSec: t.remainingSec + elapsedSec };
    }
    const nextRem = Math.max(0, t.remainingSec - elapsedSec);
    return { ...t, remainingSec: nextRem, running: nextRem > 0 };
  });
}

function sanitizeForFirestore(value: unknown): any {
  if (value === undefined) return null;
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((v) => sanitizeForFirestore(v));
  }
  if (typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = sanitizeForFirestore(v);
      }
    }
    return out;
  }
  return null;
}

function sanitizeCloudProjectionPatch(raw: Record<string, any>): Partial<ProjectionState> {
  const patch: Partial<ProjectionState> = {};
  if (
    raw.mode === 'idle' ||
    raw.mode === 'live' ||
    raw.mode === 'blackout' ||
    raw.mode === 'clear_text' ||
    raw.mode === 'logo' ||
    raw.mode === 'freeze'
  ) {
    patch.mode = raw.mode;
  }
  if (
    raw.itemType === 'song' ||
    raw.itemType === 'bible' ||
    raw.itemType === 'slide' ||
    raw.itemType === 'image' ||
    raw.itemType === 'video' ||
    raw.itemType === 'youtube' ||
    raw.itemType === 'welcome'
  ) {
    patch.itemType = raw.itemType;
  }
  if (raw.itemId !== undefined) patch.itemId = raw.itemId === null ? null : String(raw.itemId).slice(0, 128);
  if (typeof raw.title === 'string') patch.title = raw.title.slice(0, 240);
  if (typeof raw.subtitle === 'string') patch.subtitle = raw.subtitle.slice(0, 300);
  if (typeof raw.content === 'string') patch.content = raw.content.slice(0, 12000);
  if (typeof raw.chords === 'string') patch.chords = raw.chords.slice(0, 8000);
  if (typeof raw.reference === 'string') patch.reference = raw.reference.slice(0, 240);
  if (typeof raw.sectionLabel === 'string') patch.sectionLabel = raw.sectionLabel.slice(0, 120);
  if (typeof raw.slideIndex === 'number' && Number.isFinite(raw.slideIndex)) patch.slideIndex = Math.max(0, Math.min(1000, Math.floor(raw.slideIndex)));
  if (typeof raw.totalSlides === 'number' && Number.isFinite(raw.totalSlides)) patch.totalSlides = Math.max(1, Math.min(1000, Math.floor(raw.totalSlides)));
  if (typeof raw.nextLabel === 'string') patch.nextLabel = raw.nextLabel.slice(0, 120);
  if (typeof raw.nextContent === 'string') patch.nextContent = raw.nextContent.slice(0, 4000);
  if (typeof raw.nextItemTitle === 'string') patch.nextItemTitle = raw.nextItemTitle.slice(0, 240);
  if (typeof raw.backgroundUrl === 'string') patch.backgroundUrl = sanitizeCloudAssetUrl(raw.backgroundUrl, true).slice(0, 740000);
  if (raw.slideRenderMode === 'text' || raw.slideRenderMode === 'image_slide' || raw.slideRenderMode === 'canvas') {
    patch.slideRenderMode = raw.slideRenderMode;
  }
  if (typeof raw.slideImageUrl === 'string') patch.slideImageUrl = sanitizeCloudAssetUrl(raw.slideImageUrl, true).slice(0, 740000);
  if (raw.slideCanvas !== undefined) {
    patch.slideCanvas = raw.slideCanvas === null ? null : parseSlideCanvasJson(raw.slideCanvas);
  }
  if (raw.mediaType === 'none' || raw.mediaType === 'image' || raw.mediaType === 'video' || raw.mediaType === 'youtube') patch.mediaType = raw.mediaType;
  if (typeof raw.mediaUrl === 'string') patch.mediaUrl = sanitizeCloudAssetUrl(raw.mediaUrl, true).slice(0, 740000);
  if (typeof raw.youtubeId === 'string') {
    const cleanYt = raw.youtubeId.trim();
    patch.youtubeId = /^[A-Za-z0-9_-]{6,20}$/.test(cleanYt) ? cleanYt : '';
  }
  if (
    raw.transition === 'fade' ||
    raw.transition === 'slide-up' ||
    raw.transition === 'slide-left' ||
    raw.transition === 'zoom' ||
    raw.transition === 'blur' ||
    raw.transition === 'none'
  ) {
    patch.transition = raw.transition;
  }
  if (typeof raw.transitionMs === 'number' && Number.isFinite(raw.transitionMs)) patch.transitionMs = Math.max(0, Math.min(5000, Math.round(raw.transitionMs)));
  if (typeof raw.bgDarkness === 'number' && Number.isFinite(raw.bgDarkness)) patch.bgDarkness = Math.max(0, Math.min(100, Math.round(raw.bgDarkness)));
  if (typeof raw.bgBrightness === 'number' && Number.isFinite(raw.bgBrightness)) patch.bgBrightness = Math.max(20, Math.min(200, Math.round(raw.bgBrightness)));
  if (typeof raw.fontFamily === 'string') patch.fontFamily = raw.fontFamily.slice(0, 80) as ProjectionState['fontFamily'];
  if (typeof raw.fontSize === 'number' && Number.isFinite(raw.fontSize)) patch.fontSize = Math.max(12, Math.min(200, Math.round(raw.fontSize)));
  if (typeof raw.referenceFontSize === 'number' && Number.isFinite(raw.referenceFontSize)) {
    patch.referenceFontSize = Math.max(12, Math.min(96, Math.round(raw.referenceFontSize)));
  }
  if (typeof raw.closeRequestedAt === 'string') patch.closeRequestedAt = raw.closeRequestedAt.slice(0, 64);
  if (typeof raw.textColor === 'string') patch.textColor = raw.textColor.slice(0, 32);
  if (raw.textAlign === 'left' || raw.textAlign === 'center' || raw.textAlign === 'right') patch.textAlign = raw.textAlign;
  if (raw.textPosition === 'center' || raw.textPosition === 'lower-third' || raw.textPosition === 'top') patch.textPosition = raw.textPosition;
  if (raw.textTransform === 'none' || raw.textTransform === 'uppercase') patch.textTransform = raw.textTransform;
  if (raw.textBackdrop === 'shadow' || raw.textBackdrop === 'box' || raw.textBackdrop === 'gradient') patch.textBackdrop = raw.textBackdrop;
  if (raw.lyricsSplitMode === 'full' || raw.lyricsSplitMode === '1-line' || raw.lyricsSplitMode === '2-lines' || raw.lyricsSplitMode === '4-lines') patch.lyricsSplitMode = raw.lyricsSplitMode;
  if (typeof raw.showSongMeta === 'boolean') patch.showSongMeta = raw.showSongMeta;
  if (typeof raw.videoPlaying === 'boolean') patch.videoPlaying = raw.videoPlaying;
  if (typeof raw.videoMuted === 'boolean') patch.videoMuted = raw.videoMuted;
  if (typeof raw.videoVolume === 'number' && Number.isFinite(raw.videoVolume)) patch.videoVolume = Math.max(0, Math.min(100, Math.round(raw.videoVolume)));
  if (typeof raw.videoLoop === 'boolean') patch.videoLoop = raw.videoLoop;
  if (typeof raw.videoPositionSec === 'number' && Number.isFinite(raw.videoPositionSec)) patch.videoPositionSec = Math.max(0, raw.videoPositionSec);
  if (typeof raw.videoDurationSec === 'number' && Number.isFinite(raw.videoDurationSec)) patch.videoDurationSec = Math.max(0, raw.videoDurationSec);
  if (typeof raw.videoAutoplayMuted === 'boolean') patch.videoAutoplayMuted = raw.videoAutoplayMuted;
  if (raw.activeEventId !== undefined) patch.activeEventId = raw.activeEventId === null ? null : String(raw.activeEventId).slice(0, 128);
  if (typeof raw.activeEventName === 'string') patch.activeEventName = raw.activeEventName.slice(0, 200);
  if (typeof raw.activeEventItemIndex === 'number' && Number.isFinite(raw.activeEventItemIndex)) patch.activeEventItemIndex = Math.max(0, Math.floor(raw.activeEventItemIndex));
  return patch;
}

function sanitizeCloudObsStyle(raw: Record<string, any>): Partial<ObsStyleConfig> {
  const patch: Partial<ObsStyleConfig> = {};
  if (raw.position === 'lower-third' || raw.position === 'center' || raw.position === 'top-banner') patch.position = raw.position;
  if (typeof raw.fontFamily === 'string') patch.fontFamily = raw.fontFamily.slice(0, 80) as ObsStyleConfig['fontFamily'];
  if (typeof raw.fontSize === 'number' && Number.isFinite(raw.fontSize)) patch.fontSize = Math.max(12, Math.min(120, Math.round(raw.fontSize)));
  if (raw.fontWeight === 'normal' || raw.fontWeight === 'semibold' || raw.fontWeight === 'bold' || raw.fontWeight === 'extrabold') patch.fontWeight = raw.fontWeight;
  if (raw.fontStyle === 'normal' || raw.fontStyle === 'italic') patch.fontStyle = raw.fontStyle;
  if (raw.textTransform === 'none' || raw.textTransform === 'uppercase') patch.textTransform = raw.textTransform;
  if (raw.lineMode === 'auto' || raw.lineMode === '2-lines') patch.lineMode = raw.lineMode;
  if (typeof raw.textColor === 'string') patch.textColor = raw.textColor.slice(0, 32);
  if (typeof raw.accentColor === 'string') patch.accentColor = raw.accentColor.slice(0, 32);
  if (typeof raw.bgOpacity === 'number' && Number.isFinite(raw.bgOpacity)) patch.bgOpacity = Math.max(0, Math.min(1, raw.bgOpacity));
  if (typeof raw.bgColor === 'string') patch.bgColor = raw.bgColor.slice(0, 32);
  if (typeof raw.textShadow === 'boolean') patch.textShadow = raw.textShadow;
  if (raw.animation === 'fade' || raw.animation === 'slide-up' || raw.animation === 'blur' || raw.animation === 'none') patch.animation = raw.animation;
  if (typeof raw.showReference === 'boolean') patch.showReference = raw.showReference;
  if (typeof raw.showAccentLine === 'boolean') patch.showAccentLine = raw.showAccentLine;
  return patch;
}

function sanitizeCloudAudioTrack(raw: any): AudioDeckState['currentTrack'] {
  if (!raw || typeof raw !== 'object') return null;
  const safeUrl = sanitizeCloudAssetUrl(raw.url, true);
  if (!safeUrl && raw.url && !raw.synthPreset) return null;
  const category =
    raw.category === 'ambiental' ||
    raw.category === 'bienvenida' ||
    raw.category === 'oracion' ||
    raw.category === 'transicion' ||
    raw.category === 'video' ||
    raw.category === 'general'
      ? raw.category
      : 'general';
  const synthPreset =
    raw.synthPreset === 'warm-pad' ||
    raw.synthPreset === 'soft-piano' ||
    raw.synthPreset === 'strings-amber' ||
    raw.synthPreset === 'deep-worship'
      ? raw.synthPreset
      : undefined;
  return {
    id: String(raw.id || uuid()).slice(0, 128),
    title: String(raw.title || 'Pista').slice(0, 200),
    artist: typeof raw.artist === 'string' ? raw.artist.slice(0, 150) : '',
    category,
    url: safeUrl,
    durationSec: typeof raw.durationSec === 'number' && Number.isFinite(raw.durationSec) ? Math.max(0, raw.durationSec) : 0,
    ...(synthPreset ? { synthPreset } : {}),
  };
}

function sanitizeCloudAudioPatch(raw: Record<string, any>): Partial<AudioDeckState> {
  const patch: Partial<AudioDeckState> = {};
  if (raw.status === 'playing' || raw.status === 'paused' || raw.status === 'stopped') patch.status = raw.status;
  if (raw.currentTrack !== undefined) {
    patch.currentTrack = raw.currentTrack === null ? null : sanitizeCloudAudioTrack(raw.currentTrack);
  }
  if (raw.playlistId !== undefined) patch.playlistId = raw.playlistId === null ? null : String(raw.playlistId).slice(0, 128);
  if (typeof raw.playlistName === 'string') patch.playlistName = raw.playlistName.slice(0, 120);
  if (typeof raw.volume === 'number' && Number.isFinite(raw.volume)) patch.volume = Math.max(0, Math.min(100, Math.round(raw.volume)));
  if (typeof raw.muted === 'boolean') patch.muted = raw.muted;
  if (typeof raw.loop === 'boolean') patch.loop = raw.loop;
  if (typeof raw.continuous === 'boolean') patch.continuous = raw.continuous;
  if (typeof raw.fadeMs === 'number' && Number.isFinite(raw.fadeMs)) patch.fadeMs = Math.max(0, Math.min(10000, Math.round(raw.fadeMs)));
  if (typeof raw.outputDeviceId === 'string') patch.outputDeviceId = raw.outputDeviceId.slice(0, 200);
  if (typeof raw.outputDeviceLabel === 'string') patch.outputDeviceLabel = raw.outputDeviceLabel.slice(0, 200);
  if (typeof raw.positionSec === 'number' && Number.isFinite(raw.positionSec)) patch.positionSec = Math.max(0, raw.positionSec);
  if (Array.isArray(raw.queue)) {
    patch.queue = raw.queue
      .slice(0, 100)
      .map(sanitizeCloudAudioTrack)
      .filter((t): t is NonNullable<AudioDeckState['currentTrack']> => Boolean(t));
  }
  return patch;
}

export async function dispatchCloudLiveEvent(event: string, payload: any): Promise<void> {
  const prev = latestCloudLiveState;
  const ts = nowIso();
  let next: LiveBroadcastState = prev;
  let shouldSyncFirestore = true;

  const auth = getFirebaseAuth();
  const db = getFirestoreDb();
  const currentUser = auth?.currentUser;

  const permModuleByEvent: Record<string, AppModule> = {
    'projection:set': 'projection',
    'projection:mode': 'projection',
    'projection:video_command': 'projection',
    'obs:update': 'obs',
    'stage:profile': 'stage',
    'stage:message': 'stage',
    'stage:message_clear': 'stage',
    'stage:timer': 'stage',
    'audio:command': 'audio',
  };
  const requiredMod = permModuleByEvent[event];
  if (requiredMod && currentUser?.emailVerified) {
    const session = await ensureCloudSessionUser(currentUser).catch(() => null);
    if (session && !hasCloudPermission(session, requiredMod, 'operate')) {
      throw new ApiError('No tienes permiso de operación para este canal en vivo.', 403);
    }
  }

  if (event === 'projection:set') {
    const safePatch = payload && typeof payload === 'object' ? sanitizeCloudProjectionPatch(payload) : {};
    next = { ...prev, projection: { ...prev.projection, ...safePatch, updatedAt: ts } };
  } else if (event === 'projection:mode') {
    const mode: ProjectionState['mode'] =
      payload?.mode === 'idle' ||
      payload?.mode === 'blackout' ||
      payload?.mode === 'clear_text' ||
      payload?.mode === 'logo' ||
      payload?.mode === 'freeze'
        ? payload.mode
        : 'live';
    next = { ...prev, projection: { ...prev.projection, mode, updatedAt: ts } };
  } else if (event === 'projection:video_command') {
    const patch: Partial<ProjectionState> = {};
    if (payload?.action === 'play' || payload?.action === 'pause' || payload?.action === 'restart' || payload?.action === 'seek') {
      const timeSec = typeof payload.timeSec === 'number' && Number.isFinite(payload.timeSec) ? Math.max(0, payload.timeSec) : undefined;
      patch.videoCommand = { seq: Date.now(), action: payload.action, timeSec };
      if (payload.action === 'play' || payload.action === 'restart') patch.videoPlaying = true;
      if (payload.action === 'pause') patch.videoPlaying = false;
      if (payload.action === 'seek' && timeSec !== undefined) patch.videoPositionSec = timeSec;
    }
    if (typeof payload?.muted === 'boolean') patch.videoMuted = payload.muted;
    if (typeof payload?.volume === 'number' && Number.isFinite(payload.volume)) patch.videoVolume = Math.max(0, Math.min(100, Math.round(payload.volume)));
    if (typeof payload?.loop === 'boolean') patch.videoLoop = payload.loop;
    next = { ...prev, projection: { ...prev.projection, ...patch, updatedAt: ts } };
  } else if (event === 'projection:video_telemetry') {
    // Keep frequent playback progress telemetry local/BroadcastChannel so Firestore writes stay quota-efficient
    shouldSyncFirestore = false;
    next = {
      ...prev,
      projection: {
        ...prev.projection,
        ...(typeof payload?.positionSec === 'number' && Number.isFinite(payload.positionSec) ? { videoPositionSec: Math.max(0, payload.positionSec) } : {}),
        ...(typeof payload?.durationSec === 'number' && Number.isFinite(payload.durationSec) ? { videoDurationSec: Math.max(0, payload.durationSec) } : {}),
        ...(typeof payload?.playing === 'boolean' ? { videoPlaying: payload.playing } : {}),
        ...(typeof payload?.autoplayMuted === 'boolean' ? { videoAutoplayMuted: payload.autoplayMuted } : {}),
      },
    };
  } else if (event === 'obs:update') {
    const safeStyle = payload?.style && typeof payload.style === 'object' ? sanitizeCloudObsStyle(payload.style) : {};
    next = {
      ...prev,
      obs: {
        ...prev.obs,
        ...(typeof payload?.visible === 'boolean' ? { visible: payload.visible } : {}),
        ...(typeof payload?.templateId === 'string' && payload.templateId ? { templateId: payload.templateId.slice(0, 128) } : {}),
        ...(typeof payload?.templateName === 'string' && payload.templateName ? { templateName: payload.templateName.slice(0, 120) } : {}),
        style: Object.keys(safeStyle).length > 0 ? { ...prev.obs.style, ...safeStyle } : prev.obs.style,
        updatedAt: ts,
      },
    };
  } else if (event === 'stage:profile') {
    const activeProfile = payload?.activeProfile === 'pastor' || payload?.activeProfile === 'musicos' || payload?.activeProfile === 'produccion'
      ? (payload.activeProfile as StageProfile)
      : undefined;
    next = {
      ...prev,
      stage: {
        ...prev.stage,
        ...(activeProfile ? { activeProfile } : {}),
        ...(typeof payload?.showClock === 'boolean' ? { showClock: payload.showClock } : {}),
        ...(typeof payload?.showNextStanza === 'boolean' ? { showNextStanza: payload.showNextStanza } : {}),
        ...(typeof payload?.showNextItem === 'boolean' ? { showNextItem: payload.showNextItem } : {}),
        ...(typeof payload?.showChords === 'boolean' ? { showChords: payload.showChords } : {}),
        ...(typeof payload?.marqueeSpeedSec === 'number' && Number.isFinite(payload.marqueeSpeedSec)
          ? { marqueeSpeedSec: Math.max(5, Math.min(30, Math.round(payload.marqueeSpeedSec))) }
          : {}),
        ...(typeof payload?.fontSize === 'number' && Number.isFinite(payload.fontSize)
          ? { fontSize: Math.max(18, Math.min(72, Math.round(payload.fontSize))) }
          : {}),
        updatedAt: ts,
      },
    };
  } else if (event === 'stage:message') {
    const targetProfile = payload?.targetProfile === 'pastor' || payload?.targetProfile === 'musicos' || payload?.targetProfile === 'produccion'
      ? payload.targetProfile
      : 'all';
    const msgItem: StageMessageItem = {
      id: uuid(),
      text: String(payload?.text || '').trim().slice(0, 600),
      senderName: (currentUser?.displayName || 'Consola').slice(0, 80),
      priority: payload?.priority === 'urgent' ? 'urgent' : 'normal',
      targetProfile,
      requiresAck: Boolean(payload?.requiresAck ?? true),
      ackedBy: [],
      ackedAt: null,
      createdAt: ts,
      active: true,
    };
    next = {
      ...prev,
      stage: {
        ...prev.stage,
        messages: msgItem.text ? [msgItem, ...prev.stage.messages].slice(0, 12) : prev.stage.messages,
        updatedAt: ts,
      },
    };
  } else if (event === 'stage:message_clear') {
    const msgId = String(payload?.id || '').slice(0, 128);
    next = {
      ...prev,
      stage: {
        ...prev.stage,
        messages: prev.stage.messages.filter((m) => m.id !== msgId),
        updatedAt: ts,
      },
    };
  } else if (event === 'stage:message_ack') {
    const msgId = String(payload?.id || '').slice(0, 128);
    const readerName = String(payload?.reader || 'Tarima').trim().slice(0, 60) || 'Tarima';
    next = {
      ...prev,
      stage: {
        ...prev.stage,
        messages: prev.stage.messages.map((m) =>
          m.id === msgId
            ? {
                ...m,
                ackedBy: m.ackedBy.includes(readerName) ? m.ackedBy : [...m.ackedBy, readerName].slice(-25),
                ackedAt: ts,
              }
            : m
        ),
        updatedAt: ts,
      },
    };
  } else if (event === 'stage:timer') {
    const act = payload?.action;
    let timers: StageTimerItem[] = [...prev.stage.timers];
    if (act === 'create' && timers.length < 25) {
      const dur = Math.max(10, Math.min(86400, Number(payload?.durationSec) || 300));
      timers.push({
        id: uuid(),
        label: String(payload?.label || 'Temporizador').slice(0, 80),
        mode: payload?.mode === 'countup' ? 'countup' : 'countdown',
        durationSec: dur,
        remainingSec: payload?.mode === 'countup' ? 0 : dur,
        running: false,
        startedAt: null,
        updatedAt: ts,
      });
    } else if (act === 'delete') {
      timers = timers.filter((t) => t.id !== payload?.id);
    } else if (act === 'start') {
      timers = timers.map((t) =>
        t.id === payload?.id ? { ...t, running: true, startedAt: ts, updatedAt: ts } : t
      );
    } else if (act === 'pause') {
      const nowMs = Date.now();
      timers = timers.map((t) => {
        if (t.id !== payload?.id) return t;
        const elapsed = t.running && t.startedAt ? Math.max(0, Math.floor((nowMs - Date.parse(t.startedAt)) / 1000)) : 0;
        const rem = t.mode === 'countup' ? t.remainingSec + elapsed : Math.max(0, t.remainingSec - elapsed);
        return { ...t, running: false, remainingSec: rem, startedAt: null, updatedAt: ts };
      });
    } else if (act === 'reset') {
      timers = timers.map((t) =>
        t.id === payload?.id
          ? { ...t, running: false, remainingSec: t.mode === 'countup' ? 0 : t.durationSec, startedAt: null, updatedAt: ts }
          : t
      );
    }
    next = { ...prev, stage: { ...prev.stage, timers, updatedAt: ts } };
  } else if (event === 'audio:command') {
    const deck = payload?.deck === 'secondary' ? 'secondary' : 'primary';
    const safeAudio = payload?.patch && typeof payload.patch === 'object' ? sanitizeCloudAudioPatch(payload.patch) : {};
    next = {
      ...prev,
      audio: {
        ...prev.audio,
        [deck]: { ...prev.audio[deck], ...safeAudio, updatedAt: ts },
      },
    };
  }

  latestCloudLiveState = next;
  localLiveSubscribers.forEach((cb) => cb(next));
  try {
    getLocalBroadcastChannel()?.postMessage({ type: 'live:sync', payload: next });
  } catch {
    // ignore
  }

  if (!shouldSyncFirestore) return;
  if (!db || !currentUser || !currentUser.emailVerified) return;

  try {
    await setDoc(doc(db, 'liveBroadcast', 'current'), {
      uiTheme: next.uiTheme || 'original',
      projection: sanitizeForFirestore(next.projection),
      obs: sanitizeForFirestore(next.obs),
      stage: sanitizeForFirestore(next.stage),
      audio: sanitizeForFirestore(next.audio),
      updatedBy: currentUser.uid,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'liveBroadcast/current');
  }
}

export function subscribeCloudLive(
  surface: 'operator' | 'projection' | 'obs' | 'stage' | 'audio',
  screenKey: string,
  onState: (state: LiveBroadcastState) => void,
  onAuthError: (msg: string | null) => void,
  onConnectionError?: (msg: string | null) => void
): () => void {
  const db = getFirestoreDb();
  let stopped = false;
  let unsubFirestore: Unsubscribe | null = null;
  let rawSnapshotState: LiveBroadcastState = latestCloudLiveState;

  const emitComputed = () => {
    if (stopped) return;
    const computed: LiveBroadcastState = {
      ...rawSnapshotState,
      stage: {
        ...rawSnapshotState.stage,
        timers: computeTickedTimers(rawSnapshotState.stage.timers || []),
      },
    };
    latestCloudLiveState = rawSnapshotState;
    onState(computed);
  };

  const listener = (s: LiveBroadcastState) => {
    rawSnapshotState = s;
    emitComputed();
  };
  localLiveSubscribers.add(listener);

  const ch = getLocalBroadcastChannel();
  const onCh = (ev: MessageEvent) => {
    if (stopped) return;
    if (ev.data?.type === 'live:sync' && ev.data?.payload) {
      rawSnapshotState = ev.data.payload as LiveBroadcastState;
      emitComputed();
    }
  };
  ch?.addEventListener('message', onCh);

  const checkScreenLock = async (): Promise<boolean> => {
    if (!db) return true;
    try {
      const lockSnap = await getDoc(doc(db, 'settings', 'screen_lock'));
      if (lockSnap.exists()) {
        const parsed = JSON.parse(String(lockSnap.data()?.value || '{}'));
        const requireToken = Boolean(parsed?.required);
        const verifier = String(parsed?.verifier || '');
        if ((surface === 'obs' || surface === 'stage' || surface === 'projection') && requireToken) {
          const valid = await verifyScreenLockSecret(screenKey.trim(), verifier);
          if (!valid) {
            onAuthError('Ingresa la clave de acceso de pantalla configurada en Ajustes.');
            return false;
          }
        }
      }
    } catch {
      // Keep surface resilient if screen_lock isn't configured yet
    }
    onAuthError(null);
    return true;
  };

  void checkScreenLock().then((allowed) => {
    if (!allowed || stopped) return;
    if (!db) {
      emitComputed();
      return;
    }
    void testFirestoreConnection();
    unsubFirestore = onSnapshot(
      doc(db, 'liveBroadcast', 'current'),
      (snap) => {
        if (stopped) return;
        onConnectionError?.(null);
        if (snap.exists()) {
          rawSnapshotState = hydrateLiveBroadcastDoc(snap.data());
          if (rawSnapshotState.uiTheme) {
            window.dispatchEvent(new CustomEvent('cdc-ui-theme', { detail: rawSnapshotState.uiTheme }));
          }
        }
        emitComputed();
      },
      (error) => {
        if (stopped) return;
        onConnectionError?.('No se pudo conectar en vivo con Firestore.');
        try {
          handleFirestoreError(error, OperationType.GET, 'liveBroadcast/current');
        } catch {
          // keep surface resilient
        }
      }
    );
  });

  // Client-side 1s interval ticks running timers locally without writing every second to Firestore
  const timerTicker = window.setInterval(() => {
    if (stopped) return;
    if (rawSnapshotState.stage?.timers?.some((t) => t.running)) {
      emitComputed();
    }
  }, 1000);

  return () => {
    stopped = true;
    window.clearInterval(timerTicker);
    localLiveSubscribers.delete(listener);
    ch?.removeEventListener('message', onCh);
    unsubFirestore?.();
  };
}

// ============================================================================
// CLIENT-SIDE BIBLE CHAPTER CACHE -> Delegated to ./bibleCache (IndexedDB v2)
// ============================================================================

function buildBibleCatalogLists() {
  const versions = BIBLE_VERSIONS_CATALOG.map((v) => ({
    id: `ver_${v.code}`,
    code: v.code,
    name: v.name,
    language: v.language,
  }));
  const books = versions.flatMap((v) =>
    CANONICAL_BIBLE_BOOKS.map((b) => ({
      id: `book_${v.code}_${b.order}`,
      version_id: v.id,
      name: b.name,
      short_name: b.short,
      testament: b.testament,
      book_order: b.order,
      chapters_count: b.chapters,
    }))
  );
  const verses = CURATED_OFFLINE_VERSES.map((cv, idx) => ({
    id: `vs_seed_${idx + 1}`,
    version_id: `ver_${cv.versionCode}`,
    book_id: `book_${cv.versionCode}_${cv.bookOrder}`,
    chapter: cv.chapter,
    verse: cv.verse,
    text: cv.text,
  }));
  return { versions, books, verses };
}

// ============================================================================
// FIREBASE COMPLETE BIBLE SYNC & CLOUD-FIRST SEARCH HELPERS
// ============================================================================

export interface CloudBibleVersionStatus {
  versionCode: string;
  cloudChapters: number;
  totalChapters: number;
  isComplete: boolean;
  percent: number;
}

export interface CloudBibleSyncProgress {
  activeVersionCode: string;
  versionIndex: number;
  totalVersions: number;
  completedChaptersInVersion: number;
  totalChaptersInVersion: number;
  completedTotalChapters: number;
  totalAllChapters: number;
  currentBookName: string;
  status: 'syncing' | 'completed' | 'cancelled' | 'error';
  error?: string;
}

const cloudBibleHydratedAt = new Map<string, number>();
const inFlightCloudHydration = new Map<string, Promise<number>>();

export async function getCloudBibleVersionsStatus(): Promise<Record<string, CloudBibleVersionStatus>> {
  const result: Record<string, CloudBibleVersionStatus> = {};
  for (const v of BIBLE_VERSIONS_CATALOG) {
    result[v.code] = {
      versionCode: v.code,
      cloudChapters: 0,
      totalChapters: TOTAL_BIBLE_CHAPTERS,
      isComplete: false,
      percent: 0,
    };
  }

  const db = getFirestoreDb();
  const auth = getFirebaseAuth();
  const fbUser = auth?.currentUser;
  if (!db || !fbUser?.emailVerified) return result;

  await Promise.all(
    BIBLE_VERSIONS_CATALOG.map(async (v) => {
      try {
        const q = query(
          collection(db, 'bibleChapters'),
          where('versionCode', '==', v.code),
          where('isActive', '==', true)
        );
        const agg = await getCountFromServer(q);
        const count = Math.min(TOTAL_BIBLE_CHAPTERS, Math.max(0, Number(agg.data().count || 0)));
        result[v.code] = {
          versionCode: v.code,
          cloudChapters: count,
          totalChapters: TOTAL_BIBLE_CHAPTERS,
          isComplete: count >= TOTAL_BIBLE_CHAPTERS,
          percent: Math.min(100, Math.round((count / TOTAL_BIBLE_CHAPTERS) * 100)),
        };
      } catch {
        // Keep baseline 0 if permission or network is pending
      }
    })
  );

  return result;
}

export async function fetchCloudBibleBookForCache(
  versionCode: string,
  bookOrder: number
): Promise<Record<number, CachedVerseEntry[]>> {
  const upperCode = String(versionCode || '').trim().toUpperCase();
  const db = getFirestoreDb();
  const fbUser = getFirebaseAuth()?.currentUser;
  if (!db || !fbUser?.emailVerified) return {};

  try {
    const snap = await getDocs(
      query(
        collection(db, 'bibleChapters'),
        where('versionCode', '==', upperCode),
        where('bookOrder', '==', Number(bookOrder)),
        where('isActive', '==', true)
      )
    );
    const out: Record<number, CachedVerseEntry[]> = {};
    snap.docs.forEach((d) => {
      const data = d.data() as any;
      const ch = Number(data.chapter);
      const vList = Array.isArray(data.verses) ? data.verses : [];
      if (Number.isFinite(ch) && ch >= 1 && vList.length > 0) {
        out[ch] = vList.map((rv: any) => ({
          verse: Number(rv.verse),
          text: String(rv.text || ''),
        }));
      }
    });
    if (Object.keys(out).length > 0) {
      await saveCachedBibleBook(upperCode, Number(bookOrder), out);
    }
    return out;
  } catch {
    return {};
  }
}

export async function hydrateBibleVersionFromCloudOnce(versionCode: string): Promise<number> {
  const upperCode = String(versionCode || '').trim().toUpperCase();
  if (!upperCode) return 0;

  const lastAt = cloudBibleHydratedAt.get(upperCode) || 0;
  if (Date.now() - lastAt < 5 * 60 * 1000) {
    return 0;
  }

  const existingTask = inFlightCloudHydration.get(upperCode);
  if (existingTask) return existingTask;

  const task = (async () => {
    const db = getFirestoreDb();
    const fbUser = getFirebaseAuth()?.currentUser;
    if (!db || !fbUser?.emailVerified) return 0;

    try {
      const snap = await getDocs(
        query(
          collection(db, 'bibleChapters'),
          where('versionCode', '==', upperCode),
          where('isActive', '==', true)
        )
      );
      const batchItems: Array<{
        versionCode: string;
        bookOrder: number;
        chapter: number;
        verses: CachedVerseEntry[];
      }> = [];

      snap.docs.forEach((d) => {
        const data = d.data() as any;
        const bookOrder = Number(data.bookOrder);
        const chapter = Number(data.chapter);
        const vArr = Array.isArray(data.verses) ? data.verses : [];
        if (Number.isFinite(bookOrder) && Number.isFinite(chapter) && vArr.length > 0) {
          batchItems.push({
            versionCode: upperCode,
            bookOrder,
            chapter,
            verses: vArr.map((rv: any) => ({ verse: Number(rv.verse), text: String(rv.text || '') })),
          });
        }
      });

      cloudBibleHydratedAt.set(upperCode, Date.now());
      if (batchItems.length > 0) {
        await saveCachedBibleChaptersBulk(batchItems);
      }
      return batchItems.length;
    } catch {
      return 0;
    } finally {
      inFlightCloudHydration.delete(upperCode);
    }
  })();

  inFlightCloudHydration.set(upperCode, task);
  return task;
}

async function fetchBookSourceForCloudUpload(
  versionCode: string,
  bookOrder: number,
  chaptersCount: number,
  signal?: AbortSignal
): Promise<Record<number, CachedVerseEntry[]>> {
  const result: Record<number, CachedVerseEntry[]> = {};

  // 1. Reuse any already-cached chapters from local IndexedDB before making network requests
  for (let ch = 1; ch <= chaptersCount; ch++) {
    if (signal?.aborted) break;
    const localCh = await getCachedBibleChapter(versionCode, bookOrder, ch);
    if (localCh && localCh.length > 0) {
      result[ch] = localCh;
    }
  }
  if (Object.keys(result).length >= chaptersCount || signal?.aborted) {
    return result;
  }

  // 2. Fetch whole book from serverless /api/bibles/chapter endpoint
  try {
    const res = await fetch(
      `/api/bibles/chapter?versionCode=${encodeURIComponent(versionCode)}&bookOrder=${bookOrder}&scope=book`,
      { signal }
    );
    if (res.ok) {
      const data = await res.json();
      if (data?.chapters && typeof data.chapters === 'object') {
        for (const [chStr, rawVerses] of Object.entries(data.chapters)) {
          const chNum = Number(chStr);
          if (Number.isFinite(chNum) && Array.isArray(rawVerses) && rawVerses.length > 0) {
            result[chNum] = rawVerses.map((rv: any) => ({
              verse: Number(rv.verse),
              text: String(rv.text || ''),
            }));
          }
        }
      }
    }
  } catch (err: any) {
    if (err?.name === 'AbortError') throw err;
  }

  // 3. Fallback chapter-by-chapter only for any missing chapters
  for (let ch = 1; ch <= chaptersCount; ch++) {
    if (signal?.aborted) break;
    if (result[ch] && result[ch].length > 0) continue;
    try {
      const res = await fetch(
        `/api/bibles/chapter?versionCode=${encodeURIComponent(versionCode)}&bookOrder=${bookOrder}&chapter=${ch}`,
        { signal }
      );
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.verses) && data.verses.length > 0) {
          result[ch] = data.verses.map((rv: any) => ({
            verse: Number(rv.verse),
            text: String(rv.text || ''),
          }));
        }
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') throw err;
    }
  }

  if (Object.keys(result).length > 0) {
    await saveCachedBibleBook(versionCode, bookOrder, result);
  }
  return result;
}

export async function syncFullBibleVersionToCloud(options: {
  versionCode: string;
  signal?: AbortSignal;
  onChapterProgress?: (info: {
    completedChapters: number;
    totalChapters: number;
    currentBookName: string;
  }) => void;
}): Promise<{ versionCode: string; cloudChapters: number; totalChapters: number }> {
  const db = getDbOrThrow();
  const fbUser = await requireVerifiedUserAsync();
  await assertCloudPermission(
    fbUser,
    'bibles',
    'edit',
    'No tienes permiso para sincronizar Biblias en Firebase.'
  );

  const upperCode = String(options.versionCode || '').trim().toUpperCase();
  const verId = `ver_${upperCode}`;

  const populatedChapters = new Set<string>();
  const emptyDocIds = new Set<string>();

  try {
    const existingSnap = await getDocs(
      query(
        collection(db, 'bibleChapters'),
        where('versionCode', '==', upperCode),
        where('isActive', '==', true)
      )
    );
    existingSnap.docs.forEach((d) => {
      const data = d.data() as any;
      const key = `${Number(data.bookOrder)}:${Number(data.chapter)}`;
      if (Array.isArray(data.verses) && data.verses.length > 0) {
        populatedChapters.add(key);
      } else {
        emptyDocIds.add(d.id);
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'bibleChapters');
  }

  let completedChapters = Math.min(TOTAL_BIBLE_CHAPTERS, populatedChapters.size);
  options.onChapterProgress?.({
    completedChapters,
    totalChapters: TOTAL_BIBLE_CHAPTERS,
    currentBookName: completedChapters >= TOTAL_BIBLE_CHAPTERS ? 'Completa' : 'Verificando...',
  });

  if (completedChapters >= TOTAL_BIBLE_CHAPTERS) {
    cloudBibleHydratedAt.delete(upperCode);
    return { versionCode: upperCode, cloudChapters: TOTAL_BIBLE_CHAPTERS, totalChapters: TOTAL_BIBLE_CHAPTERS };
  }

  for (const book of CANONICAL_BIBLE_BOOKS) {
    if (options.signal?.aborted) break;

    const missingChs: number[] = [];
    for (let ch = 1; ch <= book.chapters; ch++) {
      if (!populatedChapters.has(`${book.order}:${ch}`)) {
        missingChs.push(ch);
      }
    }
    if (missingChs.length === 0) continue;

    options.onChapterProgress?.({
      completedChapters,
      totalChapters: TOTAL_BIBLE_CHAPTERS,
      currentBookName: book.name,
    });

    const bookChapters = await fetchBookSourceForCloudUpload(
      upperCode,
      book.order,
      book.chapters,
      options.signal
    );

    const readyToWrite: Array<{ ch: number; verses: CachedVerseEntry[] }> = [];
    for (const ch of missingChs) {
      const vList = bookChapters[ch];
      if (Array.isArray(vList) && vList.length > 0) {
        readyToWrite.push({ ch, verses: vList });
      }
    }

    const CHUNK_SIZE = 25;
    for (let i = 0; i < readyToWrite.length; i += CHUNK_SIZE) {
      if (options.signal?.aborted) break;
      const chunk = readyToWrite.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const entry of chunk) {
        const cloudDocId = safeId(`${upperCode}_${book.order}_${entry.ch}`);
        const cloudRef = doc(db, 'bibleChapters', cloudDocId);
        const formatted = entry.verses.slice(0, 200).map((nv) => ({
          id: `vs_${upperCode}_${book.order}_${entry.ch}_${nv.verse}`,
          verse: Number(nv.verse),
          text: String(nv.text || ''),
        }));
        if (emptyDocIds.has(cloudDocId)) {
          batch.update(cloudRef, {
            verses: formatted,
            isActive: true,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(cloudRef, {
            chapterKey: cloudDocId,
            versionId: verId,
            versionCode: upperCode,
            bookId: `book_${upperCode}_${book.order}`,
            bookOrder: book.order,
            chapter: entry.ch,
            verses: formatted,
            isActive: true,
            ownerId: fbUser.uid,
            updatedAt: serverTimestamp(),
          });
        }
      }
      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'bibleChapters');
      }
      completedChapters = Math.min(TOTAL_BIBLE_CHAPTERS, completedChapters + chunk.length);
      options.onChapterProgress?.({
        completedChapters,
        totalChapters: TOTAL_BIBLE_CHAPTERS,
        currentBookName: book.name,
      });
    }
  }

  cloudBibleHydratedAt.delete(upperCode);
  return {
    versionCode: upperCode,
    cloudChapters: completedChapters,
    totalChapters: TOTAL_BIBLE_CHAPTERS,
  };
}

export async function syncAllBiblesToCloud(options?: {
  codes?: string[];
  signal?: AbortSignal;
  onProgress?: (progress: CloudBibleSyncProgress) => void;
}): Promise<Record<string, CloudBibleVersionStatus>> {
  const targetCodes = (
    options?.codes && options.codes.length > 0
      ? options.codes
      : BIBLE_VERSIONS_CATALOG.map((v) => v.code)
  ).map((c) => String(c).trim().toUpperCase());

  const totalAllChapters = targetCodes.length * TOTAL_BIBLE_CHAPTERS;
  const completedPerCode = new Map<string, number>();

  const initialStatus = await getCloudBibleVersionsStatus();
  for (const code of targetCodes) {
    completedPerCode.set(code, initialStatus[code]?.cloudChapters || 0);
  }

  const getAggregateDone = () => {
    let sum = 0;
    for (const c of targetCodes) sum += completedPerCode.get(c) || 0;
    return Math.min(totalAllChapters, sum);
  };

  for (let i = 0; i < targetCodes.length; i++) {
    const code = targetCodes[i];
    if (options?.signal?.aborted) {
      options.onProgress?.({
        activeVersionCode: code,
        versionIndex: i + 1,
        totalVersions: targetCodes.length,
        completedChaptersInVersion: completedPerCode.get(code) || 0,
        totalChaptersInVersion: TOTAL_BIBLE_CHAPTERS,
        completedTotalChapters: getAggregateDone(),
        totalAllChapters,
        currentBookName: 'Sincronización pausada',
        status: 'cancelled',
      });
      return getCloudBibleVersionsStatus();
    }

    try {
      const res = await syncFullBibleVersionToCloud({
        versionCode: code,
        signal: options?.signal,
        onChapterProgress: (chProg) => {
          completedPerCode.set(code, chProg.completedChapters);
          options?.onProgress?.({
            activeVersionCode: code,
            versionIndex: i + 1,
            totalVersions: targetCodes.length,
            completedChaptersInVersion: chProg.completedChapters,
            totalChaptersInVersion: chProg.totalChapters,
            completedTotalChapters: getAggregateDone(),
            totalAllChapters,
            currentBookName: chProg.currentBookName,
            status: 'syncing',
          });
        },
      });
      completedPerCode.set(code, res.cloudChapters);
    } catch (err: any) {
      if (err?.name === 'AbortError' || options?.signal?.aborted) {
        options?.onProgress?.({
          activeVersionCode: code,
          versionIndex: i + 1,
          totalVersions: targetCodes.length,
          completedChaptersInVersion: completedPerCode.get(code) || 0,
          totalChaptersInVersion: TOTAL_BIBLE_CHAPTERS,
          completedTotalChapters: getAggregateDone(),
          totalAllChapters,
          currentBookName: 'Sincronización pausada',
          status: 'cancelled',
        });
        return getCloudBibleVersionsStatus();
      }
      options?.onProgress?.({
        activeVersionCode: code,
        versionIndex: i + 1,
        totalVersions: targetCodes.length,
        completedChaptersInVersion: completedPerCode.get(code) || 0,
        totalChaptersInVersion: TOTAL_BIBLE_CHAPTERS,
        completedTotalChapters: getAggregateDone(),
        totalAllChapters,
        currentBookName: 'Error',
        status: 'error',
        error: err instanceof Error ? err.message : 'No se pudo subir esta versión a Firebase.',
      });
      throw err;
    }
  }

  options?.onProgress?.({
    activeVersionCode: targetCodes[targetCodes.length - 1] || 'RVR1960',
    versionIndex: targetCodes.length,
    totalVersions: targetCodes.length,
    completedChaptersInVersion: TOTAL_BIBLE_CHAPTERS,
    totalChaptersInVersion: TOTAL_BIBLE_CHAPTERS,
    completedTotalChapters: getAggregateDone(),
    totalAllChapters,
    currentBookName: '4 versiones sincronizadas',
    status: options?.signal?.aborted ? 'cancelled' : 'completed',
  });

  return getCloudBibleVersionsStatus();
}

// ============================================================================
// IMAGE COMPRESSION HELPER (keeps cloud-synced images safely < 500 KB)
// ============================================================================

const CLOUD_ALLOWED_MEDIA_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/avif',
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
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
  'video/x-matroska',
  'video/x-m4v',
]);

function inferMimeFromFileName(name: string): string {
  const ext = String(name || '').split('.').pop()?.toLowerCase() || '';
  const map: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    bmp: 'image/bmp',
    avif: 'image/avif',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    aac: 'audio/aac',
    m4a: 'audio/mp4',
    ogg: 'audio/ogg',
    flac: 'audio/flac',
    mp4: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
    m4v: 'video/x-m4v',
    mkv: 'video/x-matroska',
  };
  return map[ext] || '';
}

function fileExtensionForMime(fileName: string, mime: string): string {
  const fromName = String(fileName || '').split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || '';
  if (fromName && fromName.length <= 6) return fromName;
  if (mime.includes('png')) return 'png';
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('gif')) return 'gif';
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3';
  if (mime.includes('wav')) return 'wav';
  if (mime.includes('aac')) return 'aac';
  if (mime.includes('m4a')) return 'm4a';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('flac')) return 'flac';
  if (mime.includes('webm')) return 'webm';
  if (mime.includes('quicktime')) return 'mov';
  if (mime.includes('mp4')) return 'mp4';
  return 'bin';
}

function hasUnsafeExecutableOrHtmlSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 2) return false;
  // MZ (Windows PE/EXE), ELF, shebang (#!), HTML/script
  if (bytes[0] === 0x4d && bytes[1] === 0x5a) return true;
  if (bytes.length >= 4 && bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) return true;
  const ascii = String.fromCharCode(...Array.from(bytes.slice(0, 32))).trimStart().toLowerCase();
  if (ascii.startsWith('<script') || ascii.startsWith('<!doctype') || ascii.startsWith('<html') || ascii.startsWith('<?php')) {
    return true;
  }
  return false;
}

function fileBytesMatchCloudMedia(bytes: Uint8Array, mime: string): boolean {
  if (bytes.length < 4 || hasUnsafeExecutableOrHtmlSignature(bytes)) return false;
  if (mime === 'image/png') return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  if (mime === 'image/jpeg' || mime === 'image/jpg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === 'image/gif') return bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38;
  if (mime === 'image/bmp') return bytes[0] === 0x42 && bytes[1] === 0x4d;
  if (mime === 'image/webp') {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    );
  }
  if (mime.startsWith('image/')) {
    return bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
  }
  if (mime === 'audio/mpeg' || mime === 'audio/mp3') {
    // Allow ID3v2 header or MPEG sync frame anywhere in first 64 bytes
    if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return true;
    for (let i = 0; i + 1 < bytes.length; i++) {
      if (bytes[i] === 0xff && (bytes[i + 1] & 0xe0) === 0xe0) return true;
    }
    return true; // Allow valid MP3s padded with leading zero frames once executable signatures are excluded
  }
  if (mime.includes('wav') || mime === 'audio/wave') {
    return bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46;
  }
  if (mime === 'audio/ogg' || mime === 'video/ogg') {
    return bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53;
  }
  if (mime === 'audio/flac') {
    return bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43;
  }
  if (mime === 'video/webm' || mime === 'audio/webm' || mime === 'video/x-matroska') {
    return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  }
  if (mime === 'video/mp4' || mime === 'video/quicktime' || mime === 'video/x-m4v' || mime === 'audio/mp4' || mime === 'audio/x-m4a') {
    return bytes.length >= 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
  }
  if (mime === 'audio/aac') {
    return (bytes[0] === 0xff && (bytes[1] & 0xf0) === 0xf0) || (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33);
  }
  return false;
}

const FIRESTORE_MAX_DIRECT_MEDIA_BYTES = 50 * 1024 * 1024; // 50 MB
const FIRESTORE_CHUNK_RAW_BYTES = 630 * 1024; // 630 KB -> ~840 KB base64 (under 900k rule & 1MB doc cap)
const FIRESTORE_CHUNK_BATCH_SIZE = 5; // 5 * ~840 KB = ~4.2 MB per batch commit (safely under 10 MB writeBatch limit)
let cachedStorageBucketAvailable: boolean | null = null;

export function isCloudStorageBucketUnavailable(): boolean {
  return cachedStorageBucketAvailable === false;
}

async function isFirebaseStorageBucketReachable(
  storage: ReturnType<typeof getFirebaseStorage>
): Promise<boolean> {
  const bucket = firebaseRuntimeConfig.storageBucket;
  if (!storage || !bucket) {
    cachedStorageBucketAvailable = false;
    return false;
  }
  if (cachedStorageBucketAvailable !== null) {
    return cachedStorageBucketAvailable;
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    controller && typeof window !== 'undefined'
      ? window.setTimeout(() => controller.abort(), 1800)
      : null;

  try {
    const res = await fetch(
      `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(bucket)}/o?maxResults=1`,
      { method: 'GET', signal: controller?.signal }
    );
    if (res.status === 404) {
      cachedStorageBucketAvailable = false;
      return false;
    }
    if (res.ok || res.status === 401 || res.status === 403) {
      cachedStorageBucketAvailable = true;
      return true;
    }
    return true;
  } catch {
    return true;
  } finally {
    if (timer !== null) window.clearTimeout(timer);
  }
}

function shouldFallbackFromStorageError(err: any): boolean {
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === 'storage/unknown' ||
    code === 'storage/bucket-not-found' ||
    code === 'storage/project-not-found' ||
    code === 'storage/unauthorized' ||
    code === 'storage/unauthenticated' ||
    code === 'storage/retry-limit-exceeded' ||
    code === 'storage/not-configured' ||
    msg.includes('storage/unknown') ||
    msg.includes('not found') ||
    msg.includes('bucket') ||
    msg.includes('cors') ||
    msg.includes('404')
  );
}

function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const sub = bytes.subarray(i, i + CHUNK);
    binary += String.fromCharCode(...Array.from(sub));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const len = binary.length;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function compressImageForFirestoreFallback(
  file: File
): Promise<{ bytes: Uint8Array; mimeType: string; compressed: boolean }> {
  const origMime = CLOUD_ALLOWED_MEDIA_MIME.has(file.type.toLowerCase())
    ? file.type.toLowerCase()
    : inferMimeFromFileName(file.name) || 'image/jpeg';

  if (file.size <= 1_800_000) {
    return {
      bytes: new Uint8Array(await file.arrayBuffer()),
      mimeType: origMime,
      compressed: false,
    };
  }

  if (typeof document === 'undefined') {
    return {
      bytes: new Uint8Array(await file.arrayBuffer()),
      mimeType: origMime,
      compressed: false,
    };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('No se pudo decodificar la imagen'));
      el.src = objectUrl;
    });

    const maxWidths = [1920, 1440, 1280];
    const qualities = [0.86, 0.74, 0.6];
    const targetFormat = origMime === 'image/png' ? 'image/webp' : 'image/jpeg';

    for (const maxW of maxWidths) {
      const ratio = img.naturalWidth > maxW ? maxW / img.naturalWidth : 1;
      const w = Math.max(1, Math.round(img.naturalWidth * ratio));
      const h = Math.max(1, Math.round(img.naturalHeight * ratio));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) break;
      ctx.drawImage(img, 0, 0, w, h);

      for (const q of qualities) {
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), targetFormat, q)
        );
        if (blob && blob.size <= 1_800_000) {
          return {
            bytes: new Uint8Array(await blob.arrayBuffer()),
            mimeType: blob.type || targetFormat,
            compressed: true,
          };
        }
      }
    }

    // Final guaranteed compact JPEG fallback
    const canvas = document.createElement('canvas');
    const ratio = img.naturalWidth > 1280 ? 1280 / img.naturalWidth : 1;
    canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
    const ctx = canvas.getContext('2d');
    ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
    const fallbackBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.55)
    );
    if (fallbackBlob) {
      return {
        bytes: new Uint8Array(await fallbackBlob.arrayBuffer()),
        mimeType: 'image/jpeg',
        compressed: true,
      };
    }
  } catch {
    // Fallback to raw bytes below if <= 50 MB
  } finally {
    URL.revokeObjectURL(objectUrl);
  }

  return {
    bytes: new Uint8Array(await file.arrayBuffer()),
    mimeType: origMime,
    compressed: false,
  };
}

async function uploadMediaViaFirestoreChunks(params: {
  db: ReturnType<typeof getDbOrThrow>;
  currentUser: User;
  id: string;
  file: File;
  mediaType: 'image' | 'video' | 'audio';
  mime: string;
  durationSec: number;
  title: string;
  category: string;
  onProgress?: (progress: MediaTransferProgress) => void;
}) {
  const { db, currentUser, id, file, mediaType, mime, durationSec, title, category, onProgress } = params;

  onProgress?.({
    percent: 6,
    loadedBytes: 0,
    totalBytes: file.size,
    phase: 'preparing',
  });

  let cloudBytes: Uint8Array;
  let cloudMime = mime;
  if (mediaType === 'image') {
    const prepared = await compressImageForFirestoreFallback(file);
    cloudBytes = prepared.bytes;
    cloudMime = prepared.mimeType;
  } else {
    cloudBytes = new Uint8Array(await file.arrayBuffer());
  }

  if (cloudBytes.length > FIRESTORE_MAX_DIRECT_MEDIA_BYTES) {
    return saveLargeMediaLocalFallback({
      db,
      currentUser,
      id,
      file,
      mediaType,
      mime,
      durationSec,
      title,
      category,
      onProgress,
    });
  }

  const totalChunks = Math.max(1, Math.ceil(cloudBytes.length / FIRESTORE_CHUNK_RAW_BYTES));
  const virtualUrl = `${CLOUD_CHUNKED_MEDIA_PREFIX}${id}`;

  // Cache original File locally right away for zero-latency offline playback
  await saveMediaBlobOffline({
    id,
    url: virtualUrl,
    blob: file,
    mimeType: mime,
    durationSec,
  });

  try {
    await setDoc(doc(db, 'mediaAssets', id), {
      title,
      mediaType,
      sourceType: 'firebase',
      url: virtualUrl,
      storagePath: '',
      chunkCount: totalChunks,
      mimeType: cloudMime.slice(0, 120),
      fileSize: cloudBytes.length,
      durationSec,
      category,
      tags: 'firestore-sync',
      driveFileId: '',
      youtubeId: '',
      ownerId: currentUser.uid,
      isActive: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    for (let batchStart = 0; batchStart < totalChunks; batchStart += FIRESTORE_CHUNK_BATCH_SIZE) {
      const batch = writeBatch(db);
      const batchEnd = Math.min(totalChunks, batchStart + FIRESTORE_CHUNK_BATCH_SIZE);
      for (let i = batchStart; i < batchEnd; i++) {
        const start = i * FIRESTORE_CHUNK_RAW_BYTES;
        const end = Math.min(cloudBytes.length, start + FIRESTORE_CHUNK_RAW_BYTES);
        const chunkB64 = bytesToBase64(cloudBytes.subarray(start, end));
        const chunkId = `chunk_${String(i).padStart(4, '0')}`;
        batch.set(doc(db, 'mediaAssets', id, 'chunks', chunkId), {
          assetId: id,
          chunkIndex: i,
          data: chunkB64,
          ownerId: currentUser.uid,
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();
      const pct = Math.max(10, Math.min(94, Math.round((batchEnd / totalChunks) * 84) + 10));
      onProgress?.({
        percent: pct,
        loadedBytes: Math.min(file.size, Math.round((batchEnd / totalChunks) * file.size)),
        totalBytes: file.size,
        phase: 'uploading',
      });
    }

    onProgress?.({
      percent: 98,
      loadedBytes: file.size,
      totalBytes: file.size,
      phase: 'saving',
    });

    await updateDoc(doc(db, 'mediaAssets', id), {
      isActive: true,
      updatedAt: serverTimestamp(),
    });

    await appendAuditLog(currentUser, 'UPLOAD_MEDIA', 'MediaAssets', id, {
      title,
      source: 'firestore_chunks',
      chunks: totalChunks,
    });

    onProgress?.({
      percent: 100,
      loadedBytes: file.size,
      totalBytes: file.size,
      phase: 'saving',
    });

    return {
      id,
      title,
      media_type: mediaType,
      source_type: 'firebase',
      url: virtualUrl,
      storage_path: '',
      chunk_count: totalChunks,
      mime_type: cloudMime,
      file_size: cloudBytes.length,
      duration_sec: durationSec,
      offline_cached: 1,
      cloud_fallback_mode: 'firestore' as const,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `mediaAssets/${id}`);
  }
}

async function saveLargeMediaLocalFallback(params: {
  db: ReturnType<typeof getDbOrThrow>;
  currentUser: User;
  id: string;
  file: File;
  mediaType: 'image' | 'video' | 'audio';
  mime: string;
  durationSec: number;
  title: string;
  category: string;
  onProgress?: (progress: MediaTransferProgress) => void;
}) {
  const { db, currentUser, id, file, mediaType, mime, durationSec, title, category, onProgress } = params;
  const virtualUrl = `${LOCAL_ONLY_MEDIA_PREFIX}${id}`;

  onProgress?.({
    percent: 55,
    loadedBytes: Math.round(file.size * 0.55),
    totalBytes: file.size,
    phase: 'saving',
  });

  await saveMediaBlobOffline({
    id,
    url: virtualUrl,
    blob: file,
    mimeType: mime,
    durationSec,
  });

  try {
    await setDoc(doc(db, 'mediaAssets', id), {
      title,
      mediaType,
      sourceType: 'local',
      url: virtualUrl,
      storagePath: '',
      chunkCount: 0,
      mimeType: mime.slice(0, 120),
      fileSize: file.size,
      durationSec,
      category,
      tags: 'local-browser-only',
      driveFileId: '',
      youtubeId: '',
      ownerId: currentUser.uid,
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await appendAuditLog(currentUser, 'UPLOAD_MEDIA', 'MediaAssets', id, {
      title,
      source: 'local_offline_large',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `mediaAssets/${id}`);
  }

  onProgress?.({
    percent: 100,
    loadedBytes: file.size,
    totalBytes: file.size,
    phase: 'saving',
  });

  return {
    id,
    title,
    media_type: mediaType,
    source_type: 'local',
    url: virtualUrl,
    storage_path: '',
    chunk_count: 0,
    mime_type: mime,
    file_size: file.size,
    duration_sec: durationSec,
    offline_cached: 1,
    cloud_fallback_mode: 'local_only' as const,
  };
}

export async function fetchAndCacheCloudChunkedMediaUrl(
  assetId: string,
  canonicalUrl?: string
): Promise<string | null> {
  const db = getFirestoreDb();
  const auth = getFirebaseAuth();
  if (!db || !auth?.currentUser) return null;

  const cleanId = safeId(assetId);
  const virtualUrl = canonicalUrl || `${CLOUD_CHUNKED_MEDIA_PREFIX}${cleanId}`;

  try {
    const [assetSnap, chunksSnap] = await Promise.all([
      getDoc(doc(db, 'mediaAssets', cleanId)),
      getDocs(query(collection(db, 'mediaAssets', cleanId, 'chunks'), limit(100))),
    ]);

    if (chunksSnap.empty) return null;

    const sortedDocs = [...chunksSnap.docs].sort(
      (a, b) => Number(a.data()?.chunkIndex ?? 0) - Number(b.data()?.chunkIndex ?? 0)
    );
    const expectedChunks = assetSnap.exists() ? Number(assetSnap.data()?.chunkCount || 0) : 0;
    if (expectedChunks > 0 && sortedDocs.length < expectedChunks) {
      return null;
    }
    const parts: BlobPart[] = [];
    for (const d of sortedDocs) {
      const b64 = d.data()?.data;
      if (typeof b64 === 'string' && b64.length > 0) {
        parts.push(base64ToBytes(b64) as unknown as BlobPart);
      }
    }
    if (parts.length === 0) return null;

    const meta = assetSnap.exists() ? (assetSnap.data() as any) : null;
    const mimeType = String(meta?.mimeType || 'application/octet-stream');
    const durationSec = Number(meta?.durationSec || 0);
    const blob = new Blob(parts, { type: mimeType });

    return await saveMediaBlobOffline({
      id: cleanId,
      url: virtualUrl,
      blob,
      mimeType,
      durationSec,
    });
  } catch (err) {
    console.warn('[CDC Cloud] fetchAndCacheCloudChunkedMediaUrl warning:', err);
    return null;
  }
}

export async function uploadCloudMediaWithProgress(
  fd: FormData,
  onProgress?: (progress: MediaTransferProgress) => void
): Promise<any> {
  const auth = getFirebaseAuth();
  const db = getFirestoreDb();
  const storage = getFirebaseStorage();
  const currentUser = auth?.currentUser;

  if (!db || !currentUser) {
    throw new ApiError('Inicia sesión con tu cuenta Google autorizada para subir archivos a la nube.', 401);
  }

  const file = fd.get('file') as File | null;
  if (!file) {
    throw new ApiError('No se recibió ningún archivo.', 400);
  }

  const rawMime = String(file.type || '').toLowerCase().trim();
  const mime = CLOUD_ALLOWED_MEDIA_MIME.has(rawMime) ? rawMime : inferMimeFromFileName(file.name);
  if (!mime || !CLOUD_ALLOWED_MEDIA_MIME.has(mime)) {
    throw new ApiError(
      'Formato no compatible. Usa PNG, JPG, WebP, GIF, MP3, WAV, M4A, AAC, OGG, FLAC, MP4, WebM o MOV.',
      400
    );
  }

  const mediaType: 'image' | 'video' | 'audio' = mime.startsWith('video/')
    ? 'video'
    : mime.startsWith('audio/')
    ? 'audio'
    : 'image';

  const maxBytes =
    mediaType === 'video'
      ? 300 * 1024 * 1024
      : mediaType === 'audio'
      ? 120 * 1024 * 1024
      : 25 * 1024 * 1024;
  if (file.size > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    throw new ApiError(`El archivo supera el límite permitido de ${maxMb} MB para ${mediaType}.`, 400);
  }

  const permMod: AppModule = mediaType === 'video' ? 'videos' : mediaType === 'audio' ? 'audio' : 'images';
  await assertCloudPermission(currentUser, permMod, 'create');

  const headerBytes = new Uint8Array(await file.slice(0, 64).arrayBuffer());
  if (!fileBytesMatchCloudMedia(headerBytes, mime)) {
    throw new ApiError('El contenido del archivo no coincide con su formato multimedia.', 400);
  }

  onProgress?.({
    percent: 4,
    loadedBytes: 0,
    totalBytes: file.size,
    phase: 'preparing',
  });

  const durationSec = await extractMediaDurationSec(file, mediaType);
  const id = `media_${uuid().replace(/-/g, '').slice(0, 16)}`;
  const ext = fileExtensionForMime(file.name, mime);
  const title = String(fd.get('title') || file.name.replace(/\.[^.]+$/, '')).slice(0, 180) || 'Archivo multimedia';
  const category = String(fd.get('category') || mediaType).slice(0, 60);

  // Try Firebase Storage first ONLY if the bucket is reachable (returns 200/401/403 instead of 404)
  const bucketReachable = await isFirebaseStorageBucketReachable(storage);
  if (storage && bucketReachable) {
    try {
      storage.maxUploadRetryTime = 5000;
      const storagePath = `media/${currentUser.uid}/${mediaType}/${id}.${ext}`;
      const fileRef = storageRef(storage, storagePath);

      const downloadUrl = await new Promise<string>((resolve, reject) => {
        const task = uploadBytesResumable(fileRef, file, {
          contentType: mime,
          cacheControl: 'public, max-age=31536000',
        });
        task.on(
          'state_changed',
          (snap) => {
            const total = Math.max(1, snap.totalBytes || file.size);
            const pct = Math.max(5, Math.min(96, Math.round((snap.bytesTransferred / total) * 96)));
            onProgress?.({
              percent: pct,
              loadedBytes: snap.bytesTransferred,
              totalBytes: total,
              phase: 'uploading',
            });
          },
          (err) => reject(err),
          async () => {
            try {
              const url = await getDownloadURL(task.snapshot.ref);
              resolve(url);
            } catch (err) {
              reject(err);
            }
          }
        );
      });

      onProgress?.({
        percent: 98,
        loadedBytes: file.size,
        totalBytes: file.size,
        phase: 'saving',
      });

      await saveMediaBlobOffline({
        id,
        url: downloadUrl,
        blob: file,
        mimeType: mime,
        durationSec,
      });

      await setDoc(doc(db, 'mediaAssets', id), {
        title,
        mediaType,
        sourceType: 'firebase',
        url: downloadUrl,
        storagePath,
        chunkCount: 0,
        mimeType: mime.slice(0, 120),
        fileSize: file.size,
        durationSec,
        category,
        tags: '',
        driveFileId: '',
        youtubeId: '',
        ownerId: currentUser.uid,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(currentUser, 'UPLOAD_MEDIA', 'MediaAssets', id, { title, source: 'firebase_storage' });
      onProgress?.({
        percent: 100,
        loadedBytes: file.size,
        totalBytes: file.size,
        phase: 'saving',
      });
      return {
        id,
        title,
        media_type: mediaType,
        source_type: 'firebase',
        url: downloadUrl,
        storage_path: storagePath,
        chunk_count: 0,
        mime_type: mime,
        file_size: file.size,
        duration_sec: durationSec,
        offline_cached: 1,
      };
    } catch (storageErr: any) {
      if (!shouldFallbackFromStorageError(storageErr)) {
        throw new ApiError(
          storageErr?.message || 'No se pudo subir el archivo a Firebase Storage.',
          500,
          { code: storageErr?.code || 'storage/unknown' }
        );
      }
      cachedStorageBucketAvailable = false;
    }
  }

  // Seamless fallback when Firebase Storage bucket is not activated (Starter Tier):
  // 1) All images + audio/video <= 50 MB sync across devices via Firestore subcollection chunks + local offline copy
  if (mediaType === 'image' || file.size <= FIRESTORE_MAX_DIRECT_MEDIA_BYTES) {
    return uploadMediaViaFirestoreChunks({
      db,
      currentUser,
      id,
      file,
      mediaType,
      mime,
      durationSec,
      title,
      category,
      onProgress,
    });
  }

  // 2) Audio/video > 50 MB save immediately into IndexedDB so this browser can project/play them without error
  return saveLargeMediaLocalFallback({
    db,
    currentUser,
    id,
    file,
    mediaType,
    mime,
    durationSec,
    title,
    category,
    onProgress,
  });
}

async function appendAuditLog(
  user: User,
  action: string,
  entityType: string,
  entityId = '',
  details: Record<string, unknown> = {}
) {
  const db = getFirestoreDb();
  if (!db) return;
  try {
    const id = `audit_${Date.now()}_${uuid().slice(0, 8)}`;
    await setDoc(doc(db, 'auditLogs', id), {
      userId: user.uid,
      actorName: String(user.displayName || user.email || 'Operador').slice(0, 120),
      action: action.slice(0, 80),
      entityType: entityType.slice(0, 60),
      entityId: safeId(entityId || 'none'),
      details: sanitizeForFirestore(details),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking audit logging
  }
}

// ============================================================================
// CLOUD API ROUTER (mirrors server/routes.ts against Firebase Firestore)
// ============================================================================

export async function handleCloudApiRequest<T = any>(url: string, options: RequestInit = {}): Promise<T> {
  const db = getDbOrThrow();
  const auth = getFirebaseAuth();
  const method = (options.method || 'GET').toUpperCase();
  const parsedUrl = new URL(url, 'http://localhost');
  const pathname = parsedUrl.pathname;
  const queryParams = parsedUrl.searchParams;

  let jsonBody: any = {};
  if (options.body && typeof options.body === 'string') {
    try {
      jsonBody = JSON.parse(options.body);
    } catch {
      jsonBody = {};
    }
  }

  // ---- HEALTH & PUBLIC BOOTSTRAP ----
  if (pathname === '/api/health') {
    return { ok: true, mode: 'firebase-cloud', time: nowIso() } as unknown as T;
  }

  if (pathname === '/api/auth/bootstrap-status') {
    let churchName = 'Casa de Campeones';
    let uiTheme: UiTheme = 'original';
    try {
      const snap = await getDoc(doc(db, 'settings', 'public_bootstrap'));
      if (snap.exists()) {
        churchName = String(snap.data()?.value || churchName);
      }
    } catch {
      // ignore if offline or uninitialized
    }

    const currentUser = await restoreCloudSessionIfSignedIn();
    if (currentUser) {
      try {
        const themeSnap = await getDoc(doc(db, 'settings', 'ui_theme'));
        const t = themeSnap.data()?.value;
        if (t === 'minimalist' || t === 'colorful' || t === 'original') uiTheme = t;
      } catch {
        // ignore
      }
    }

    return {
      needsBootstrap: false,
      hasEnvPasscode: false,
      churchName,
      uiTheme,
      cloudMode: true,
      authProvider: 'google',
      currentUser,
    } as unknown as T;
  }

  if (pathname === '/api/auth/google' && method === 'POST') {
    const res = await signInCloudWithGoogle();
    await appendAuditLog(requireVerifiedUser(), 'LOGIN', 'Users', res.user.id, { provider: 'google' });
    return res as unknown as T;
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    await signOutCloud();
    return { ok: true } as unknown as T;
  }

  if (pathname === '/api/live/state') {
    try {
      const snap = await getDoc(doc(db, 'liveBroadcast', 'current'));
      if (snap.exists()) {
        return hydrateLiveBroadcastDoc(snap.data()) as unknown as T;
      }
    } catch {
      // fall through
    }
    return latestCloudLiveState as unknown as T;
  }

  // ---- BIBLES & YOUTUBE SERVERLESS ----
  if (pathname === '/api/bibles') {
    const base = buildBibleCatalogLists();
    const fbUser = auth?.currentUser;
    if (fbUser && fbUser.emailVerified) {
      try {
        const chapSnap = await getDocs(
          query(collection(db, 'bibleChapters'), where('isActive', '==', true), limit(150))
        );
        const cloudVerses: any[] = [];
        const seenKeys = new Set<string>();
        chapSnap.docs.forEach((cd) => {
          const d = cd.data() as any;
          const vList = Array.isArray(d.verses) ? d.verses : [];
          vList.forEach((vs: any) => {
            const vNum = Number(vs.verse);
            const k = `${d.versionId}:${d.bookId}:${d.chapter}:${vNum}`;
            seenKeys.add(k);
            cloudVerses.push({
              id: vs.id || `vs_${d.versionCode}_${d.bookOrder}_${d.chapter}_${vNum}`,
              version_id: d.versionId,
              book_id: d.bookId,
              chapter: Number(d.chapter),
              verse: vNum,
              text: String(vs.text || ''),
            });
          });
        });
        for (const sv of base.verses) {
          const k = `${sv.version_id}:${sv.book_id}:${sv.chapter}:${sv.verse}`;
          if (!seenKeys.has(k)) {
            cloudVerses.push(sv);
          }
        }
        return { versions: base.versions, books: base.books, verses: cloudVerses } as unknown as T;
      } catch {
        // Fallback cleanly to baseline catalog if user isn't active member yet
      }
    }
    return base as unknown as T;
  }

  if (pathname === '/api/bibles/chapter') {
    const { versions, books, verses: seededVerses } = buildBibleCatalogLists();
    const versionId = queryParams.get('versionId') || '';
    const bookId = queryParams.get('bookId') || '';
    const chapter = Math.max(1, Number(queryParams.get('chapter') || 1));
    const refresh = queryParams.get('refresh') === '1' || queryParams.get('refresh') === 'true';

    const ver = versions.find((v) => v.id === versionId);
    const book = books.find((b) => b.id === bookId && b.version_id === versionId);
    if (!ver || !book) throw new ApiError('Versión o libro bíblico no encontrado.', 404);

    const cloudDocId = safeId(`${ver.code}_${book.book_order}_${chapter}`);
    let cached: Array<{ verse: number; text: string }> | null = null;
    let fetched = false;
    let offlineFallback = false;

    // 1. Resolve from IndexedDB or bundled static Bible package instantly
    if (refresh) {
      cached = await getBundledBibleChapter(ver.code, book.book_order, chapter);
    } else {
      cached = await getCachedBibleChapter(ver.code, book.book_order, chapter);
    }

    // 2. If user forces refresh or chapter wasn't in bundle, check Firestore overrides / external fallback
    const fbUser = auth?.currentUser;
    if ((refresh || !cached || cached.length === 0) && fbUser && fbUser.emailVerified) {
      try {
        const cloudSnap = await getDoc(doc(db, 'bibleChapters', cloudDocId));
        if (cloudSnap.exists() && cloudSnap.data()?.isActive !== false) {
          const vArr = cloudSnap.data()?.verses;
          if (Array.isArray(vArr) && vArr.length > 0) {
            const cloudList = vArr.map((rv: any) => ({ verse: Number(rv.verse), text: String(rv.text || '') }));
            if (cached && cached.length > 0) {
              const mergedMap = new Map<number, { verse: number; text: string }>();
              for (const bv of cached) mergedMap.set(bv.verse, bv);
              for (const cv of cloudList) mergedMap.set(cv.verse, cv);
              cached = Array.from(mergedMap.values()).sort((a, b) => a.verse - b.verse);
            } else {
              cached = cloudList;
            }
            await saveCachedBibleChapter(ver.code, book.book_order, chapter, cached);
          }
        }
      } catch {
        // Non-fatal offline fallback
      }
    }

    if (!cached || cached.length === 0) {
      try {
        const res = await fetch(
          `/api/bibles/chapter?versionCode=${encodeURIComponent(ver.code)}&bookOrder=${book.book_order}&chapter=${chapter}`
        );
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.verses) && data.verses.length > 0) {
            const mapped = data.verses.map((rv: any) => ({
              verse: Number(rv.verse),
              text: String(rv.text || ''),
            }));
            cached = mapped;
            await saveCachedBibleChapter(ver.code, book.book_order, chapter, mapped);
            fetched = true;
          } else {
            offlineFallback = true;
          }
        } else {
          offlineFallback = true;
        }
      } catch {
        offlineFallback = true;
      }
    }

    const resultVerses = cached && cached.length > 0
      ? cached.map((v) => ({
          id: `vs_${ver.code}_${book.book_order}_${chapter}_${v.verse}`,
          version_id: ver.id,
          book_id: book.id,
          chapter,
          verse: v.verse,
          text: v.text,
        }))
      : seededVerses.filter((v) => v.version_id === ver.id && v.book_id === book.id && v.chapter === chapter);

    return {
      verses: resultVerses,
      chapter,
      versionCode: ver.code,
      bookName: book.name,
      fetched,
      offlineFallback,
    } as unknown as T;
  }

  if (pathname === '/api/media/youtube/search') {
    const q = queryParams.get('q') || '';
    const res = await fetch(`/api/media/youtube/search?q=${encodeURIComponent(q)}`);
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new ApiError(errData.error || 'No se pudo buscar en YouTube.', res.status);
    }
    return (await res.json()) as T;
  }

  // ---- AUTHENTICATED CHURCH OPERATIONS ----
  const currentUser = await requireVerifiedUserAsync();

  if (pathname === '/api/auth/me') {
    const userInfo = await syncFirebaseUserToSession(currentUser);
    return { user: userInfo } as unknown as T;
  }

  // ---- SONGS ----
  if (pathname === '/api/songs' && method === 'GET') {
    try {
      const q = query(collection(db, 'songs'), where('isActive', '==', true), limit(200));
      const snap = await getDocs(q);
      const list = snap.docs.map((d) => {
        const data = d.data() as any;
        return {
          id: d.id,
          title: data.title,
          author: data.author,
          musical_key: data.musicalKey,
          bpm: data.bpm,
          category: data.category,
          background_url: remapLegacyFactoryBackdropUrl(data.backgroundUrl),
          version: data.version || 1,
          created_at: tsToIso(data.createdAt),
          updated_at: tsToIso(data.updatedAt),
          sections: Array.isArray(data.sections) ? data.sections : [],
        };
      });
      list.sort((a, b) => a.title.localeCompare(b.title));
      return list as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'songs');
    }
  }

  if (pathname === '/api/songs' && method === 'POST') {
    await assertCloudPermission(currentUser, 'songs', 'create');
    const id = `song_${uuid().replace(/-/g, '').slice(0, 16)}`;
    const sections = (Array.isArray(jsonBody.sections) ? jsonBody.sections : [])
      .slice(0, 40)
      .map((sec: any, idx: number) => ({
        id: sec.id || uuid(),
        song_id: id,
        section_type: String(sec.section_type || 'verso'),
        label: String(sec.label || `Estrofa ${idx + 1}`),
        lyrics: String(sec.lyrics || ''),
        chords: String(sec.chords || ''),
        sort_order: idx,
      }));
    try {
      await setDoc(doc(db, 'songs', id), {
        title: String(jsonBody.title || 'Nueva Canción').slice(0, 160),
        author: String(jsonBody.author || '').slice(0, 160),
        musicalKey: String(jsonBody.musical_key || 'C').slice(0, 24),
        bpm: Number(jsonBody.bpm) || 72,
        category: String(jsonBody.category || 'adoracion').slice(0, 60),
        backgroundUrl: sanitizeCloudAssetUrl(jsonBody.background_url || '', false).slice(0, 1000),
        sections,
        ownerId: currentUser.uid,
        isActive: true,
        version: 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(currentUser, 'CREATE_SONG', 'Songs', id, { title: jsonBody.title });
      return { id } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `songs/${id}`);
    }
  }

  if (pathname.startsWith('/api/songs/') && method === 'PUT') {
    await assertCloudPermission(currentUser, 'songs', 'edit');
    const id = safeId(pathname.split('/')[3] || '');
    const sections = Array.isArray(jsonBody.sections)
      ? jsonBody.sections.slice(0, 40).map((sec: any, idx: number) => ({
          id: sec.id || uuid(),
          song_id: id,
          section_type: String(sec.section_type || 'verso'),
          label: String(sec.label || `Estrofa ${idx + 1}`),
          lyrics: String(sec.lyrics || ''),
          chords: String(sec.chords || ''),
          sort_order: idx,
        }))
      : undefined;
    try {
      const songRef = doc(db, 'songs', id);
      const snap = await getDoc(songRef);
      if (!snap.exists()) throw new ApiError('Canción no encontrada.', 404);
      const cur = snap.data() as any;
      const nextVersion = Number(cur.version || 1) + 1;
      const nextBgUrl =
        jsonBody.background_url !== undefined
          ? sanitizeCloudAssetUrl(jsonBody.background_url, false).slice(0, 1000)
          : String(cur.backgroundUrl || '').slice(0, 1000);
      await updateDoc(songRef, {
        title: String(jsonBody.title ?? cur.title).slice(0, 160),
        author: String(jsonBody.author ?? cur.author).slice(0, 160),
        musicalKey: String(jsonBody.musical_key ?? cur.musicalKey).slice(0, 24),
        bpm: Number(jsonBody.bpm ?? cur.bpm) || 72,
        category: String(jsonBody.category ?? cur.category).slice(0, 60),
        backgroundUrl: nextBgUrl,
        sections: sections ?? cur.sections ?? [],
        version: nextVersion,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(currentUser, 'UPDATE_SONG', 'Songs', id, { title: jsonBody.title ?? cur.title });
      return { ok: true, version: nextVersion } as unknown as T;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.UPDATE, `songs/${id}`);
    }
  }

  if (pathname.startsWith('/api/songs/') && method === 'DELETE') {
    await assertCloudPermission(currentUser, 'songs', 'delete');
    const id = safeId(pathname.split('/')[3] || '');
    try {
      await updateDoc(doc(db, 'songs', id), { isActive: false, updatedAt: serverTimestamp() });
      await appendAuditLog(currentUser, 'DELETE_SONG', 'Songs', id);
      return { ok: true } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `songs/${id}`);
    }
  }

  // ---- PRESENTATIONS ----
  if (pathname === '/api/presentations' && method === 'GET') {
    try {
      const q = query(collection(db, 'presentations'), where('isActive', '==', true), limit(100));
      const snap = await getDocs(q);
      const presentations = await Promise.all(
        snap.docs.map(async (d) => {
          const data = d.data() as any;
          const slidesQ = query(
            collection(db, 'presentations', d.id, 'slides'),
            where('presentationId', '==', d.id),
            limit(150)
          );
          let slides: any[] = [];
          try {
            const slidesSnap = await getDocs(slidesQ);
            slides = slidesSnap.docs
              .map((sd) => {
                const s = sd.data() as any;
                return {
                  id: sd.id,
                  presentation_id: d.id,
                  title: s.title || '',
                  body: s.body || '',
                  notes: s.notes || '',
                  background_url: remapLegacyFactoryBackdropUrl(s.backgroundUrl || ''),
                  layout_type: s.layoutType || 'center',
                  render_mode: s.renderMode || 'text',
                  slide_image_url: s.slideImageUrl || '',
                  canvas_json: s.canvasData ? JSON.stringify(s.canvasData) : '',
                  sort_order: Number(s.sortOrder || 0),
                };
              })
              .sort((a, b) => a.sort_order - b.sort_order);
          } catch (slideErr) {
            handleFirestoreError(slideErr, OperationType.LIST, `presentations/${d.id}/slides`);
          }
          return {
            id: d.id,
            title: data.title,
            description: data.description || '',
            aspect_ratio: data.aspectRatio || '16:9',
            ministry_id: data.ministryId || null,
            version: data.version || 1,
            created_at: tsToIso(data.createdAt),
            updated_at: tsToIso(data.updatedAt),
            slides,
          };
        })
      );
      presentations.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      return presentations as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'presentations');
    }
  }

  if (pathname === '/api/presentations' && method === 'POST') {
    await assertCloudPermission(currentUser, 'presentations', 'create');
    const id = `pres_${uuid().replace(/-/g, '').slice(0, 16)}`;
    const slidesInput = Array.isArray(jsonBody.slides) ? jsonBody.slides : [];
    try {
      const batch = writeBatch(db);
      const presPayload: Record<string, any> = {
        title: String(jsonBody.title || 'Nueva Presentación').slice(0, 180),
        description: String(jsonBody.description || '').slice(0, 500),
        aspectRatio: jsonBody.aspect_ratio === '4:3' ? '4:3' : '16:9',
        ownerId: currentUser.uid,
        isActive: true,
        slideCount: slidesInput.length,
        version: 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (jsonBody.ministry_id) presPayload.ministryId = String(jsonBody.ministry_id).slice(0, 128);
      batch.set(doc(db, 'presentations', id), presPayload);

      slidesInput.slice(0, 150).forEach((sl: any, idx: number) => {
        const sId = safeId(sl.id || `sl_${idx}_${uuid().slice(0, 8)}`);
        const parsedCanvas = parseSlideCanvasJson(sl.canvas_json);
        const slideDoc: Record<string, any> = {
          presentationId: id,
          title: String(sl.title || `Diapositiva ${idx + 1}`).slice(0, 200),
          body: String(sl.body || '').slice(0, 8000),
          notes: String(sl.notes || '').slice(0, 4000),
          backgroundUrl: sanitizeCloudAssetUrl(sl.background_url || '', false).slice(0, 2000),
          layoutType: String(sl.layout_type || 'center').slice(0, 40),
          renderMode: sl.render_mode === 'image_slide' || sl.render_mode === 'canvas' ? sl.render_mode : 'text',
          slideImageUrl: sanitizeCloudAssetUrl(sl.slide_image_url || '', true).slice(0, 350000),
          sortOrder: idx,
          ownerId: currentUser.uid,
          updatedAt: serverTimestamp(),
        };
        if (parsedCanvas) slideDoc.canvasData = sanitizeForFirestore(parsedCanvas);
        batch.set(doc(db, 'presentations', id, 'slides', sId), slideDoc);
      });

      await batch.commit();
      await appendAuditLog(currentUser, 'CREATE_PRESENTATION', 'Presentations', id, { title: presPayload.title });
      return { id } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `presentations/${id}`);
    }
  }

  if (pathname === '/api/presentations/import' && method === 'POST') {
    await assertCloudPermission(currentUser, 'presentations', 'create');
    const fd = options.body instanceof FormData ? options.body : null;
    const file = fd?.get('file') as File | null;
    if (!file) throw new ApiError('No se recibió archivo para importar.', 400);
    if (file.size > 35 * 1024 * 1024) {
      throw new ApiError('El archivo de presentación supera el límite de 35 MB.', 400);
    }
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const targetPresId = String(fd?.get('presentationId') || '').trim();
    const customTitle = String(fd?.get('title') || file.name.replace(/\.[^.]+$/, '')).trim();

    if (ext !== 'pptx') {
      throw new ApiError(
        'En el modo nube de Vercel solo se extraen diapositivas editables desde .pptx (PowerPoint moderno). Para PDF/.ppt con rasterizado usa LibreOffice en el servidor Node.',
        400
      );
    }

    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const allZipNames = Object.keys(zip.files);
    if (allZipNames.length > 2500 || allZipNames.some((n) => n.includes('..') || n.startsWith('/'))) {
      throw new ApiError('Archivo .pptx inválido o demasiado grande.', 400);
    }
    const slideFiles = allZipNames
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
      .sort((a, b) => {
        const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0);
        const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0);
        return na - nb;
      });
    if (slideFiles.length === 0) throw new ApiError('El archivo .pptx no contiene diapositivas legibles.', 400);

    let totalSlideXmlBytes = 0;
    const extracted = await Promise.all(
      slideFiles.slice(0, 120).map(async (sf, idx) => {
        const xml = await zip.files[sf].async('text');
        totalSlideXmlBytes += xml.length;
        if (totalSlideXmlBytes > 50 * 1024 * 1024) {
          throw new ApiError('El contenido XML del archivo .pptx excede el límite seguro permitido.', 400);
        }
        const texts = Array.from(xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g))
          .map((m) => m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim())
          .filter(Boolean);
        const title = (texts[0] || `Diapositiva ${idx + 1}`).slice(0, 200);
        const body = (texts.slice(1).join('\n') || title).slice(0, 8000);
        return { title, body };
      })
    );

    const id = targetPresId ? safeId(targetPresId) : `pres_${uuid().replace(/-/g, '').slice(0, 16)}`;
    try {
      const batch = writeBatch(db);
      let startOrder = 0;
      if (targetPresId) {
        const snap = await getDoc(doc(db, 'presentations', id));
        if (!snap.exists()) throw new ApiError('Presentación destino no encontrada.', 404);
        startOrder = Number(snap.data()?.slideCount || 0);
        batch.update(doc(db, 'presentations', id), {
          slideCount: startOrder + extracted.length,
          version: Number(snap.data()?.version || 1) + 1,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(doc(db, 'presentations', id), {
          title: (customTitle || 'Presentación Importada').slice(0, 180),
          description: 'Importada desde PowerPoint (.pptx)',
          aspectRatio: '16:9',
          ownerId: currentUser.uid,
          isActive: true,
          slideCount: extracted.length,
          version: 1,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      extracted.forEach((ex, idx) => {
        const sId = `sl_${startOrder + idx}_${uuid().slice(0, 8)}`;
        batch.set(doc(db, 'presentations', id, 'slides', sId), {
          presentationId: id,
          title: ex.title,
          body: ex.body,
          notes: '',
          backgroundUrl: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__1__e4f6adaf.jfif',
          layoutType: 'center',
          renderMode: 'text',
          slideImageUrl: '',
          sortOrder: startOrder + idx,
          ownerId: currentUser.uid,
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
      await appendAuditLog(currentUser, 'IMPORT_PRESENTATION', 'Presentations', id, { title: customTitle });
      return { id } as unknown as T;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.WRITE, `presentations/${id}`);
    }
  }

  if (pathname.startsWith('/api/presentations/') && method === 'PUT') {
    await assertCloudPermission(currentUser, 'presentations', 'edit');
    const id = safeId(pathname.split('/')[3] || '');
    try {
      const presRef = doc(db, 'presentations', id);
      const presSnap = await getDoc(presRef);
      if (!presSnap.exists()) throw new ApiError('Presentación no encontrada.', 404);
      const cur = presSnap.data() as any;

      const batch = writeBatch(db);
      const slidesInput = Array.isArray(jsonBody.slides) ? jsonBody.slides.slice(0, 150) : null;
      batch.update(presRef, {
        title: String(jsonBody.title ?? cur.title).slice(0, 180),
        description: String(jsonBody.description ?? cur.description ?? '').slice(0, 500),
        slideCount: slidesInput ? slidesInput.length : Number(cur.slideCount || 0),
        version: Number(cur.version || 1) + 1,
        updatedAt: serverTimestamp(),
      });

      if (slidesInput) {
        const oldSlidesSnap = await getDocs(
          query(collection(db, 'presentations', id, 'slides'), where('presentationId', '==', id), limit(200))
        );
        const existingOwnerById = new Map<string, string>();
        oldSlidesSnap.docs.forEach((oldDoc) => {
          const owner = oldDoc.data()?.ownerId;
          if (typeof owner === 'string' && owner) existingOwnerById.set(oldDoc.id, owner);
        });
        const keepIds = new Set<string>();
        slidesInput.forEach((sl: any, idx: number) => {
          const sId = safeId(sl.id || `sl_${idx}_${uuid().slice(0, 8)}`);
          keepIds.add(sId);
          const parsedCanvas = parseSlideCanvasJson(sl.canvas_json);
          const slideOwnerId = existingOwnerById.get(sId) || currentUser.uid;
          const slideDoc: Record<string, any> = {
            presentationId: id,
            title: String(sl.title || '').slice(0, 200),
            body: String(sl.body || '').slice(0, 8000),
            notes: String(sl.notes || '').slice(0, 4000),
            backgroundUrl: sanitizeCloudAssetUrl(sl.background_url || '', false).slice(0, 2000),
            layoutType: String(sl.layout_type || 'center').slice(0, 40),
            renderMode: sl.render_mode === 'image_slide' || sl.render_mode === 'canvas' ? sl.render_mode : 'text',
            slideImageUrl: sanitizeCloudAssetUrl(sl.slide_image_url || '', true).slice(0, 350000),
            sortOrder: idx,
            ownerId: slideOwnerId,
            updatedAt: serverTimestamp(),
          };
          if (parsedCanvas) slideDoc.canvasData = sanitizeForFirestore(parsedCanvas);
          batch.set(doc(db, 'presentations', id, 'slides', sId), slideDoc);
        });
        oldSlidesSnap.docs.forEach((oldDoc) => {
          if (!keepIds.has(oldDoc.id)) {
            batch.delete(oldDoc.ref);
          }
        });
      }
      await batch.commit();
      await appendAuditLog(currentUser, 'UPDATE_PRESENTATION', 'Presentations', id, { title: jsonBody.title ?? cur.title });
      return { ok: true } as unknown as T;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.WRITE, `presentations/${id}`);
    }
  }

  if (pathname.startsWith('/api/presentations/') && method === 'DELETE') {
    await assertCloudPermission(currentUser, 'presentations', 'delete');
    const id = safeId(pathname.split('/')[3] || '');
    try {
      await updateDoc(doc(db, 'presentations', id), { isActive: false, updatedAt: serverTimestamp() });
      await appendAuditLog(currentUser, 'DELETE_PRESENTATION', 'Presentations', id);
      return { ok: true } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `presentations/${id}`);
    }
  }

  // ---- MEDIA & YOUTUBE ----
  if (pathname === '/api/media/youtube' && method === 'POST') {
    await assertCloudPermission(currentUser, 'youtube', 'create');
    const rawUrl = String(jsonBody.url || '').trim();
    const directId = String(jsonBody.youtubeId || '').trim();
    const match = rawUrl.match(/(?:v=|youtu\.be\/|shorts\/|embed\/|live\/)([A-Za-z0-9_-]{6,20})/);
    const ytId =
      (/^[A-Za-z0-9_-]{6,20}$/.test(directId) ? directId : '') ||
      match?.[1] ||
      (/^[A-Za-z0-9_-]{11}$/.test(rawUrl) ? rawUrl : '');
    if (!ytId) throw new ApiError('URL o ID de YouTube inválido.', 400);
    const id = `media_${uuid().replace(/-/g, '').slice(0, 16)}`;
    try {
      await setDoc(doc(db, 'mediaAssets', id), {
        title: String(jsonBody.title || `YouTube · ${ytId}`).slice(0, 180),
        mediaType: 'youtube',
        sourceType: 'youtube',
        url: `https://www.youtube.com/watch?v=${ytId}`,
        mimeType: 'video/youtube',
        fileSize: 0,
        durationSec: 0,
        category: String(jsonBody.category || 'youtube').slice(0, 60),
        tags: 'youtube',
        driveFileId: '',
        youtubeId: ytId,
        ownerId: currentUser.uid,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(currentUser, 'ADD_YOUTUBE', 'MediaAssets', id, { youtube_id: ytId });
      return { id, youtube_id: ytId, url: `https://www.youtube.com/watch?v=${ytId}` } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `mediaAssets/${id}`);
    }
  }

  if (pathname === '/api/media/url' && method === 'POST') {
    const rawUrl = String(jsonBody.url || '').trim();
    const safeRemoteUrl = sanitizeCloudAssetUrl(rawUrl, false);
    if (!safeRemoteUrl || !/^https?:\/\//i.test(safeRemoteUrl)) {
      throw new ApiError('Ingresa una URL pública válida que empiece con https:// o http://.', 400);
    }
    const mediaType: 'image' | 'video' | 'audio' =
      jsonBody.media_type === 'video' || jsonBody.mediaType === 'video'
        ? 'video'
        : jsonBody.media_type === 'audio' || jsonBody.mediaType === 'audio'
        ? 'audio'
        : 'image';
    const permMod: AppModule = mediaType === 'video' ? 'videos' : mediaType === 'audio' ? 'audio' : 'images';
    await assertCloudPermission(currentUser, permMod, 'create');
    const id = `media_${uuid().replace(/-/g, '').slice(0, 16)}`;
    const title = String(jsonBody.title || (mediaType === 'video' ? 'Video en la nube' : 'Imagen en la nube')).slice(0, 180);
    const mime =
      mediaType === 'video' ? 'video/mp4' : mediaType === 'audio' ? 'audio/mpeg' : 'image/jpeg';
    try {
      await setDoc(doc(db, 'mediaAssets', id), {
        title,
        mediaType,
        sourceType: 'url',
        url: safeRemoteUrl.slice(0, 2000),
        mimeType: mime,
        fileSize: 0,
        durationSec: 0,
        category: String(jsonBody.category || mediaType).slice(0, 60),
        tags: 'cloud-url',
        driveFileId: '',
        youtubeId: '',
        ownerId: currentUser.uid,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(currentUser, 'ADD_MEDIA_URL', 'MediaAssets', id, { title, mediaType });
      return { id, title, media_type: mediaType, url: safeRemoteUrl } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `mediaAssets/${id}`);
    }
  }

  if (pathname === '/api/media/upload' && method === 'POST') {
    const fd = options.body instanceof FormData ? options.body : null;
    if (!fd) throw new ApiError('No se recibió archivo.', 400);
    return (await uploadCloudMediaWithProgress(fd)) as unknown as T;
  }

  if (pathname === '/api/media' && method === 'GET') {
    const typeFilter = queryParams.get('type');
    try {
      const q = query(collection(db, 'mediaAssets'), where('isActive', '==', true), limit(150));
      const snap = await getDocs(q);
      const list = snap.docs
        .map((d) => {
          const data = d.data() as any;
          return {
            id: d.id,
            title: data.title,
            media_type: data.mediaType,
            source_type: data.sourceType,
            url: data.url,
            storage_path: data.storagePath || '',
            chunk_count: data.chunkCount || 0,
            mime_type: data.mimeType,
            file_size: data.fileSize || 0,
            duration_sec: data.durationSec || 0,
            category: data.category || '',
            tags: data.tags || '',
            drive_file_id: data.driveFileId || '',
            youtube_id: data.youtubeId || '',
            offline_cached: 1,
            created_at: tsToIso(data.createdAt),
            updated_at: tsToIso(data.updatedAt),
          };
        })
        .filter((m) => !isLegacyFactoryBackdropUrl(m.url) && (!typeFilter ? true : m.media_type === typeFilter));
      list.sort((a, b) => b.created_at.localeCompare(a.created_at));
      return list as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'mediaAssets');
    }
  }

  if (pathname.startsWith('/api/media/') && method === 'DELETE') {
    const session = await ensureCloudSessionUser(currentUser);
    if (
      !hasCloudPermission(session, 'images', 'delete') &&
      !hasCloudPermission(session, 'videos', 'delete') &&
      !hasCloudPermission(session, 'audio', 'delete')
    ) {
      throw new ApiError('No tienes permiso para eliminar archivos multimedia.', 403);
    }
    const id = safeId(pathname.split('/')[3] || '');
    try {
      const snap = await getDoc(doc(db, 'mediaAssets', id));
      const existingData = snap.exists() ? (snap.data() as any) : null;
      await updateDoc(doc(db, 'mediaAssets', id), { isActive: false, updatedAt: serverTimestamp() });
      if (existingData?.storagePath) {
        const storage = getFirebaseStorage();
        if (storage) {
          await deleteObject(storageRef(storage, existingData.storagePath)).catch(() => {});
        }
      }
      if ((existingData?.chunkCount || 0) > 0 || String(existingData?.url || '').startsWith(CLOUD_CHUNKED_MEDIA_PREFIX)) {
        const chunksSnap = await getDocs(query(collection(db, 'mediaAssets', id, 'chunks'), limit(100))).catch(() => null);
        if (chunksSnap && !chunksSnap.empty) {
          const batch = writeBatch(db);
          chunksSnap.docs.forEach((cDoc) => batch.delete(cDoc.ref));
          await batch.commit().catch(() => {});
        }
      }
      await deleteMediaBlobOffline(id).catch(() => {});
      if (existingData?.url) {
        await deleteMediaBlobOffline(existingData.url).catch(() => {});
      }
      await appendAuditLog(currentUser, 'DELETE_MEDIA', 'MediaAssets', id);
      return { ok: true } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `mediaAssets/${id}`);
    }
  }

  if (pathname === '/api/drive/connections') {
    if (method === 'POST') {
      await assertCloudPermission(currentUser, 'drive', 'operate');
      return { ok: true, accountEmail: jsonBody.accountEmail || '' } as unknown as T;
    }
    return [] as unknown as T;
  }

  if (pathname === '/api/drive/cache' && method === 'POST') {
    await assertCloudPermission(currentUser, 'drive', 'operate');
    const id = `media_${uuid().replace(/-/g, '').slice(0, 16)}`;
    const fileId = String(jsonBody.fileId || '').trim();
    if (!/^[A-Za-z0-9_-]{4,180}$/.test(fileId)) {
      throw new ApiError('Identificador de Google Drive inválido.', 400);
    }
    const title = String(jsonBody.name || jsonBody.fileName || 'Archivo de Google Drive').slice(0, 180);
    const mime = String(jsonBody.mimeType || 'image/jpeg').toLowerCase().slice(0, 120);
    if (!CLOUD_ALLOWED_MEDIA_MIME.has(mime)) {
      throw new ApiError('Tipo MIME de Google Drive no permitido para caché multimedia.', 400);
    }
    const mediaType: 'image' | 'video' | 'audio' = mime.startsWith('video/')
      ? 'video'
      : mime.startsWith('audio/')
      ? 'audio'
      : 'image';
    const driveUrl = `https://drive.google.com/uc?export=view&id=${encodeURIComponent(fileId)}`;
    try {
      await setDoc(doc(db, 'mediaAssets', id), {
        title,
        mediaType,
        sourceType: 'drive',
        url: driveUrl,
        mimeType: mime,
        fileSize: 0,
        durationSec: 0,
        category: mediaType,
        tags: 'google-drive',
        driveFileId: fileId,
        youtubeId: '',
        ownerId: currentUser.uid,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(currentUser, 'IMPORT_DRIVE_MEDIA', 'MediaAssets', id, { title });
      return { id, url: driveUrl } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `mediaAssets/${id}`);
    }
  }

  // ---- EVENTS & MINISTRIES ----
  const mapEventItemToCloud = (it: any, idx: number) => {
    const payloadObj =
      typeof it?.payload_json === 'string'
        ? it.payload_json
        : it?.payload && typeof it.payload === 'object'
        ? JSON.stringify(it.payload)
        : '';
    return {
      id: it.id || uuid(),
      itemType: String(it.item_type || it.itemType || 'song'),
      refId: String(it.reference_id ?? it.ref_id ?? it.refId ?? ''),
      title: String(it.title || 'Elemento'),
      subtitle: String(it.subtitle || ''),
      notes: String(it.notes || ''),
      payloadJson: payloadObj,
      durationSec: Number(it.duration_sec ?? it.durationSec ?? 0),
      sortOrder: idx,
    };
  };

  if (pathname === '/api/events' && method === 'GET') {
    try {
      const q = query(collection(db, 'events'), where('isActive', '==', true), limit(100));
      const snap = await getDocs(q);
      const list = snap.docs.map((d) => {
        const data = d.data() as any;
        const items = (Array.isArray(data.items) ? data.items : []).map((it: any, idx: number) => {
          const refVal = it.refId ?? it.reference_id ?? it.ref_id ?? null;
          let parsedPayload: Record<string, unknown> = {};
          try {
            if (typeof it.payloadJson === 'string' && it.payloadJson) {
              parsedPayload = JSON.parse(it.payloadJson);
            } else if (it.payload && typeof it.payload === 'object') {
              parsedPayload = it.payload;
            }
          } catch {
            parsedPayload = {};
          }
          return {
            id: it.id || uuid(),
            event_id: d.id,
            item_type: it.itemType || it.item_type || 'song',
            ref_id: refVal,
            reference_id: refVal,
            title: it.title || '',
            subtitle: it.subtitle || '',
            notes: it.notes || '',
            payload: parsedPayload,
            payload_json: it.payloadJson || (Object.keys(parsedPayload).length > 0 ? JSON.stringify(parsedPayload) : ''),
            duration_sec: Number(it.durationSec ?? it.duration_sec ?? 0),
            sort_order: Number(it.sortOrder ?? it.sort_order ?? idx),
          };
        });
        return {
          id: d.id,
          name: data.title,
          title: data.title,
          event_type: data.eventType || 'Culto Dominical',
          event_date: data.eventDate || nowIso().slice(0, 10),
          event_time: data.startTime || '10:00',
          start_time: data.startTime || '10:00',
          end_time: data.endTime || '12:00',
          ministry_id: data.ministryId || null,
          status: data.status || 'draft',
          notes: data.notes || '',
          created_at: tsToIso(data.createdAt),
          updated_at: tsToIso(data.updatedAt),
          items,
          members: [],
        };
      });
      list.sort((a, b) => b.event_date.localeCompare(a.event_date));
      return list as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'events');
    }
  }

  if (pathname === '/api/events' && method === 'POST') {
    const id = `evt_${uuid().replace(/-/g, '').slice(0, 16)}`;
    const items = (Array.isArray(jsonBody.items) ? jsonBody.items : []).slice(0, 100).map(mapEventItemToCloud);
    const eventName = String(jsonBody.name || jsonBody.title || 'Nuevo Servicio').slice(0, 180);
    const startTime = String(jsonBody.event_time || jsonBody.start_time || '10:00').slice(0, 16);
    const payload: Record<string, any> = {
      title: eventName,
      eventType: String(jsonBody.event_type || 'Culto Dominical').slice(0, 60),
      eventDate: String(jsonBody.event_date || nowIso().slice(0, 10)).slice(0, 32),
      startTime,
      endTime: String(jsonBody.end_time || '12:00').slice(0, 16),
      status: ['draft', 'approved', 'live', 'archived'].includes(jsonBody.status) ? jsonBody.status : 'draft',
      notes: String(jsonBody.notes || '').slice(0, 2000),
      items,
      ownerId: currentUser.uid,
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (jsonBody.ministry_id) payload.ministryId = String(jsonBody.ministry_id).slice(0, 128);
    try {
      await setDoc(doc(db, 'events', id), payload);
      await appendAuditLog(currentUser, 'CREATE_EVENT', 'Events', id, { title: payload.title });
      return { id } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `events/${id}`);
    }
  }

  if (pathname.match(/^\/api\/events\/[^/]+\/items\/reorder$/) && (method === 'PATCH' || method === 'PUT')) {
    const id = safeId(pathname.split('/')[3] || '');
    const order = Array.isArray(jsonBody.itemIds) ? jsonBody.itemIds : [];
    try {
      const ref = doc(db, 'events', id);
      const snap = await getDoc(ref);
      if (!snap.exists()) throw new ApiError('Evento no encontrado.', 404);
      const curItems: any[] = Array.isArray(snap.data()?.items) ? snap.data()!.items : [];
      const byId = new Map(curItems.map((it) => [it.id, it]));
      const reordered = order.map((itemId: string) => byId.get(itemId)).filter(Boolean);
      const remaining = curItems.filter((it) => !order.includes(it.id));
      const merged = [...reordered, ...remaining].map((it, idx) => ({ ...it, sortOrder: idx }));
      await updateDoc(ref, { items: merged, updatedAt: serverTimestamp() });
      return { ok: true } as unknown as T;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.UPDATE, `events/${id}`);
    }
  }

  if (pathname.match(/^\/api\/events\/[^/]+\/status$/) && (method === 'POST' || method === 'PUT')) {
    const id = safeId(pathname.split('/')[3] || '');
    const nextStatus = ['draft', 'approved', 'live', 'archived'].includes(jsonBody.status) ? jsonBody.status : 'draft';
    try {
      await updateDoc(doc(db, 'events', id), { status: nextStatus, updatedAt: serverTimestamp() });
      await appendAuditLog(currentUser, 'UPDATE_EVENT_STATUS', 'Events', id, { status: nextStatus });
      return { ok: true } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `events/${id}`);
    }
  }

  if (pathname.match(/^\/api\/events\/[^/]+\/duplicate$/) && method === 'POST') {
    const id = safeId(pathname.split('/')[3] || '');
    try {
      const snap = await getDoc(doc(db, 'events', id));
      if (!snap.exists()) throw new ApiError('Evento no encontrado.', 404);
      const src = snap.data() as any;
      const copyId = `evt_${uuid().replace(/-/g, '').slice(0, 16)}`;
      const clonedItems = (Array.isArray(src.items) ? src.items : []).map((it: any, idx: number) => ({
        ...it,
        id: uuid(),
        sortOrder: idx,
      }));
      await setDoc(doc(db, 'events', copyId), {
        title: `${src.title} (Copia)`.slice(0, 180),
        eventType: src.eventType || 'Culto Dominical',
        eventDate: src.eventDate || nowIso().slice(0, 10),
        startTime: src.startTime || '10:00',
        endTime: src.endTime || '12:00',
        ...(src.ministryId ? { ministryId: src.ministryId } : {}),
        status: 'draft',
        notes: src.notes || '',
        items: clonedItems,
        ownerId: currentUser.uid,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(currentUser, 'DUPLICATE_EVENT', 'Events', copyId, { source: id });
      return { id: copyId } as unknown as T;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.CREATE, 'events');
    }
  }

  if (pathname.startsWith('/api/events/') && method === 'PUT') {
    const id = safeId(pathname.split('/')[3] || '');
    try {
      const ref = doc(db, 'events', id);
      const snap = await getDoc(ref);
      if (!snap.exists()) throw new ApiError('Evento no encontrado.', 404);
      const cur = snap.data() as any;
      const mappedItems = Array.isArray(jsonBody.items)
        ? jsonBody.items.slice(0, 100).map(mapEventItemToCloud)
        : cur.items || [];
      const nextTitle = String(jsonBody.name ?? jsonBody.title ?? cur.title).slice(0, 180);
      const nextStartTime = String(jsonBody.event_time ?? jsonBody.start_time ?? cur.startTime ?? '10:00').slice(0, 16);
      const updatePayload: Record<string, any> = {
        title: nextTitle,
        eventType: String(jsonBody.event_type ?? cur.eventType ?? 'Culto Dominical').slice(0, 60),
        eventDate: String(jsonBody.event_date ?? cur.eventDate ?? nowIso().slice(0, 10)).slice(0, 32),
        startTime: nextStartTime,
        endTime: String(jsonBody.end_time ?? cur.endTime ?? '12:00').slice(0, 16),
        notes: String(jsonBody.notes ?? cur.notes ?? '').slice(0, 2000),
        status: ['draft', 'approved', 'live', 'archived'].includes(jsonBody.status) ? jsonBody.status : cur.status,
        items: mappedItems,
        updatedAt: serverTimestamp(),
      };
      if (jsonBody.ministry_id !== undefined) {
        updatePayload.ministryId = jsonBody.ministry_id ? String(jsonBody.ministry_id).slice(0, 128) : '';
      }
      await updateDoc(ref, updatePayload);
      await appendAuditLog(currentUser, 'UPDATE_EVENT', 'Events', id, { title: nextTitle });
      return { ok: true } as unknown as T;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.UPDATE, `events/${id}`);
    }
  }

  if (pathname.startsWith('/api/events/') && method === 'DELETE') {
    const id = safeId(pathname.split('/')[3] || '');
    try {
      await updateDoc(doc(db, 'events', id), { isActive: false, updatedAt: serverTimestamp() });
      await appendAuditLog(currentUser, 'DELETE_EVENT', 'Events', id);
      return { ok: true } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `events/${id}`);
    }
  }

  if (pathname === '/api/ministries' && method === 'GET') {
    try {
      const snap = await getDocs(query(collection(db, 'ministries'), where('isActive', '==', true), limit(50)));
      return snap.docs.map((d) => ({
        id: d.id,
        name: d.data().name,
        description: d.data().description || '',
        color_hex: d.data().colorHex || '#06B6D4',
        created_at: tsToIso(d.data().createdAt),
        updated_at: tsToIso(d.data().updatedAt),
      })) as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'ministries');
    }
  }

  if (pathname === '/api/ministries' && method === 'POST') {
    const id = `min_${uuid().replace(/-/g, '').slice(0, 16)}`;
    try {
      await setDoc(doc(db, 'ministries', id), {
        name: String(jsonBody.name || 'Ministerio').slice(0, 120),
        description: String(jsonBody.description || '').slice(0, 500),
        colorHex: /^#[0-9A-Fa-f]{6}$/.test(String(jsonBody.color_hex || '')) ? String(jsonBody.color_hex) : '#06B6D4',
        ownerId: currentUser.uid,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { id } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `ministries/${id}`);
    }
  }

  // ---- BIBLE VERSE CLOUD CRUD ----
  if (pathname === '/api/bibles/verses' && method === 'POST') {
    const { versions, books } = buildBibleCatalogLists();
    const versionId = String(jsonBody.version_id || '');
    const bookId = String(jsonBody.book_id || '');
    const chapter = Math.max(1, Number(jsonBody.chapter || 1));
    const verseNum = Math.max(1, Number(jsonBody.verse || 1));
    const text = String(jsonBody.text || '').trim().slice(0, 2000);
    if (!text) throw new ApiError('El texto del versículo es requerido.', 400);

    const ver = versions.find((v) => v.id === versionId);
    const book = books.find((b) => b.id === bookId && b.version_id === versionId);
    if (!ver || !book) throw new ApiError('Versión o libro bíblico no encontrado.', 404);

    const cloudDocId = safeId(`${ver.code}_${book.book_order}_${chapter}`);
    const verseId = `vs_${ver.code}_${book.book_order}_${chapter}_${verseNum}`;
    try {
      const ref = doc(db, 'bibleChapters', cloudDocId);
      const snap = await getDoc(ref);
      const baseChapter = (await getCachedBibleChapter(ver.code, book.book_order, chapter)) || [];
      const mergedMap = new Map<number, { id: string; verse: number; text: string }>();
      for (const bv of baseChapter) {
        mergedMap.set(Number(bv.verse), {
          id: `vs_${ver.code}_${book.book_order}_${chapter}_${bv.verse}`,
          verse: Number(bv.verse),
          text: String(bv.text || ''),
        });
      }
      if (snap.exists() && Array.isArray(snap.data()?.verses)) {
        for (const cv of snap.data()!.verses) {
          const vNum = Number(cv.verse);
          mergedMap.set(vNum, {
            id: cv.id || `vs_${ver.code}_${book.book_order}_${chapter}_${vNum}`,
            verse: vNum,
            text: String(cv.text || ''),
          });
        }
      }
      mergedMap.set(verseNum, { id: verseId, verse: verseNum, text });
      const existingVerses = Array.from(mergedMap.values()).sort((a, b) => a.verse - b.verse);

      if (snap.exists()) {
        await updateDoc(ref, {
          verses: existingVerses.slice(0, 200),
          isActive: true,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          chapterKey: cloudDocId,
          versionId: ver.id,
          versionCode: ver.code,
          bookId: book.id,
          bookOrder: book.book_order,
          chapter,
          verses: existingVerses.slice(0, 200),
          isActive: true,
          ownerId: currentUser.uid,
          updatedAt: serverTimestamp(),
        });
      }
      await saveCachedBibleChapter(ver.code, book.book_order, chapter, existingVerses);
      await appendAuditLog(currentUser, 'CREATE_BIBLE_VERSE', 'Bibles', verseId, { ref: `${book.name} ${chapter}:${verseNum}` });
      return {
        ok: true,
        verse: { id: verseId, version_id: ver.id, book_id: book.id, chapter, verse: verseNum, text },
      } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `bibleChapters/${cloudDocId}`);
    }
  }

  if (pathname.startsWith('/api/bibles/verses/') && (method === 'PUT' || method === 'DELETE')) {
    const verseId = decodeURIComponent(pathname.split('/')[4] || '');
    const m = verseId.match(/^vs_([A-Z0-9]+)_(\d+)_(\d+)_(\d+)$/i);
    if (!m) throw new ApiError('Identificador de versículo no editable.', 400);
    const [, vCode, bOrderStr, chStr, vNumStr] = m;
    const verCode = vCode.toUpperCase();
    const bookOrder = Number(bOrderStr);
    const chapter = Number(chStr);
    const verseNum = Number(vNumStr);
    const cloudDocId = safeId(`${verCode}_${bookOrder}_${chapter}`);
    const ref = doc(db, 'bibleChapters', cloudDocId);

    try {
      const snap = await getDoc(ref);
      const { versions, books } = buildBibleCatalogLists();
      const ver = versions.find((v) => v.code === verCode);
      const book = books.find((b) => b.version_id === ver?.id && b.book_order === bookOrder);
      const baseChapter = (await getCachedBibleChapter(verCode, bookOrder, chapter)) || [];
      const mergedMap = new Map<number, { id: string; verse: number; text: string }>();
      for (const bv of baseChapter) {
        mergedMap.set(Number(bv.verse), {
          id: `vs_${verCode}_${bookOrder}_${chapter}_${bv.verse}`,
          verse: Number(bv.verse),
          text: String(bv.text || ''),
        });
      }
      if (snap.exists() && Array.isArray(snap.data()?.verses)) {
        for (const cv of snap.data()!.verses) {
          const vNum = Number(cv.verse);
          mergedMap.set(vNum, {
            id: cv.id || `vs_${verCode}_${bookOrder}_${chapter}_${vNum}`,
            verse: vNum,
            text: String(cv.text || ''),
          });
        }
      }

      if (method === 'DELETE') {
        mergedMap.delete(verseNum);
        const nextList = Array.from(mergedMap.values()).sort((a, b) => a.verse - b.verse);
        if (snap.exists()) {
          await updateDoc(ref, { verses: nextList, updatedAt: serverTimestamp() });
        }
        await saveCachedBibleChapter(verCode, bookOrder, chapter, nextList);
        await appendAuditLog(currentUser, 'DELETE_BIBLE_VERSE', 'Bibles', verseId);
        return { ok: true } as unknown as T;
      }

      const nextText = String(jsonBody.text || '').trim().slice(0, 2000);
      if (!nextText) throw new ApiError('El texto no puede estar vacío.', 400);
      mergedMap.set(verseNum, { id: verseId, verse: verseNum, text: nextText });
      const curList = Array.from(mergedMap.values()).sort((a, b) => a.verse - b.verse);

      if (snap.exists()) {
        await updateDoc(ref, { verses: curList.slice(0, 200), isActive: true, updatedAt: serverTimestamp() });
      } else if (ver && book) {
        await setDoc(ref, {
          chapterKey: cloudDocId,
          versionId: ver.id,
          versionCode: ver.code,
          bookId: book.id,
          bookOrder,
          chapter,
          verses: curList.slice(0, 200),
          isActive: true,
          ownerId: currentUser.uid,
          updatedAt: serverTimestamp(),
        });
      }
      await saveCachedBibleChapter(verCode, bookOrder, chapter, curList);
      await appendAuditLog(currentUser, 'UPDATE_BIBLE_VERSE', 'Bibles', verseId);
      return {
        ok: true,
        verse: {
          id: verseId,
          version_id: ver?.id || `ver_${verCode}`,
          book_id: book?.id || `book_${verCode}_${bookOrder}`,
          chapter,
          verse: verseNum,
          text: nextText,
        },
      } as unknown as T;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.WRITE, `bibleChapters/${cloudDocId}`);
    }
  }

  // ---- USERS & ROLES (SHARED CLOUD TEAM DIRECTORY) ----
  if (pathname === '/api/users' && method === 'GET') {
    try {
      let usersSnap;
      try {
        usersSnap = await getDocs(query(collection(db, 'users'), limit(150)));
      } catch {
        usersSnap = await getDocs(query(collection(db, 'users'), where('isActive', '==', true), limit(150)));
      }
      const rolesSnap = await getDocs(query(collection(db, 'roles'), limit(20))).catch(() => null);
      const roleNameBySlug = new Map<string, string>();
      rolesSnap?.docs.forEach((rd) => roleNameBySlug.set(rd.data().slug, rd.data().name));

      const rows = await Promise.all(
        usersSnap.docs.map(async (ud) => {
          const data = ud.data() as any;
          let email = '';
          try {
            const pSnap = await getDoc(doc(db, 'users', ud.id, 'private', 'info'));
            if (pSnap.exists()) email = String(pSnap.data()?.email || '');
          } catch {
            // Non-admin users cannot read other users' private emails per PII rules
            email = ud.id === currentUser.uid ? String(currentUser.email || '') : 'Protegido (privado)';
          }
          const rSlug = (data.roleSlug as RoleSlug) || 'colaborador';
          const rName = roleNameBySlug.get(rSlug) || ROLE_META.find((r) => r.slug === rSlug)?.name || rSlug;
          return {
            id: ud.id,
            email: email || 'Cuenta Google',
            display_name: data.displayName || 'Usuario',
            is_active: data.isActive ? 1 : 0,
            created_at: tsToIso(data.createdAt),
            roles: [{ id: rSlug, slug: rSlug, name: rName }],
          };
        })
      );
      return rows as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'users');
    }
  }

  if (pathname === '/api/users' && method === 'POST') {
    throw new ApiError(
      'En el modo nube (Firebase), cada integrante inicia sesión directamente con su cuenta de Google desde cualquier navegador y aparece automáticamente en la tabla para asignarle su rol.',
      400
    );
  }

  if (pathname.match(/^\/api\/users\/[^/]+\/role$/) && method === 'PUT') {
    await assertCloudPermission(currentUser, 'users', 'edit');
    const uid = safeId(pathname.split('/')[3] || '');
    const roleSlug = String(jsonBody.roleId || 'colaborador') as RoleSlug;
    if (!ROLE_META.some((r) => r.slug === roleSlug)) {
      throw new ApiError('Rol no válido.', 400);
    }
    if (uid === currentUser.uid && roleSlug !== 'admin_total') {
      throw new ApiError('No puedes reducir tu propio rol de Administrador Total.', 400);
    }
    try {
      let userEmail = 'admin@casadecampeones.org';
      try {
        const pSnap = await getDoc(doc(db, 'users', uid, 'private', 'info'));
        if (pSnap.exists() && pSnap.data()?.email) userEmail = String(pSnap.data()!.email);
      } catch {
        // ignore
      }
      if (userEmail.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL && roleSlug !== 'admin_total') {
        throw new ApiError('La cuenta administradora principal no puede perder el rol Administrador Total.', 400);
      }
      await updateDoc(doc(db, 'users', uid), {
        roleSlug,
        updatedAt: serverTimestamp(),
      });
      if (roleSlug === 'admin_total') {
        await setDoc(doc(db, 'admins', uid), {
          uid,
          email: userEmail,
          createdAt: serverTimestamp(),
        });
      } else {
        await deleteDoc(doc(db, 'admins', uid)).catch(() => {});
      }
      await appendAuditLog(currentUser, 'UPDATE_USER_ROLE', 'Users', uid, { roleSlug });
      return { ok: true } as unknown as T;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
    }
  }

  if (pathname.match(/^\/api\/users\/[^/]+\/status$/) && method === 'PUT') {
    await assertCloudPermission(currentUser, 'users', 'edit');
    const uid = safeId(pathname.split('/')[3] || '');
    const nextActive = Boolean(jsonBody.isActive);
    if (uid === currentUser.uid && !nextActive) {
      throw new ApiError('No puedes suspender tu propia cuenta activa.', 400);
    }
    try {
      await updateDoc(doc(db, 'users', uid), {
        isActive: nextActive,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(currentUser, 'UPDATE_USER_STATUS', 'Users', uid, { isActive: nextActive });
      return { ok: true } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
    }
  }

  if (pathname === '/api/roles' && method === 'GET') {
    try {
      const snap = await getDocs(query(collection(db, 'roles'), where('isSystem', '==', true), limit(20)));
      const rolesData = snap.docs.length > 0
        ? snap.docs.map((d) => ({
            id: d.id,
            slug: d.data().slug,
            name: d.data().name,
            description: d.data().description,
            is_system: d.data().isSystem ? 1 : 0,
            permissions: d.data().permissions || buildDefaultPermissionsForRole(d.data().slug),
          }))
        : ROLE_META.map((r) => ({
            id: r.slug,
            slug: r.slug,
            name: r.name,
            description: r.description,
            is_system: 1,
            permissions: buildDefaultPermissionsForRole(r.slug),
          }));

      const permissions = ALL_MODULES.flatMap((mod) =>
        ALL_ACTIONS.map((act) => ({
          id: `perm_${mod}_${act}`,
          module: mod,
          action: act,
          description: `${act} en ${mod}`,
        }))
      );
      const rolePermissions: Array<{ id: string; role_id: string; permission_id: string }> = [];
      for (const r of rolesData) {
        const perms = r.permissions || {};
        for (const [mod, acts] of Object.entries(perms)) {
          if (!Array.isArray(acts)) continue;
          for (const act of acts) {
            rolePermissions.push({
              id: `rp_${r.id}_${mod}_${act}`,
              role_id: r.id,
              permission_id: `perm_${mod}_${act}`,
            });
          }
        }
      }
      return { roles: rolesData, permissions, rolePermissions } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'roles');
    }
  }

  if (pathname.match(/^\/api\/roles\/[^/]+\/toggle-permission$/) && method === 'POST') {
    await assertCloudPermission(currentUser, 'roles', 'edit');
    const roleId = safeId(pathname.split('/')[3] || '') as RoleSlug;
    const permId = String(jsonBody.permissionId || '');
    const enabled = Boolean(jsonBody.enabled);
    const parts = permId.split('_'); // perm_<mod>_<act>
    const act = parts[parts.length - 1] as PermissionAction;
    const mod = parts.slice(1, parts.length - 1).join('_') as AppModule;
    if (!mod || !act) throw new ApiError('Permiso inválido.', 400);

    try {
      const roleRef = doc(db, 'roles', roleId);
      const snap = await getDoc(roleRef);
      const meta = ROLE_META.find((r) => r.slug === roleId) || ROLE_META[ROLE_META.length - 1];
      const currentPerms: Record<string, PermissionAction[]> = snap.exists()
        ? { ...(snap.data()?.permissions || {}) }
        : buildDefaultPermissionsForRole(roleId);

      const list = new Set<PermissionAction>(Array.isArray(currentPerms[mod]) ? currentPerms[mod] : []);
      if (enabled) list.add(act);
      else list.delete(act);
      currentPerms[mod] = Array.from(list);

      await setDoc(roleRef, {
        slug: roleId,
        name: snap.exists() ? String(snap.data()?.name || meta.name) : meta.name,
        description: snap.exists() ? String(snap.data()?.description || meta.description) : meta.description,
        isSystem: true,
        permissions: currentPerms,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(currentUser, 'TOGGLE_PERMISSION', 'Roles', roleId, { mod, act, enabled });
      return { ok: true } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `roles/${roleId}`);
    }
  }

  // ---- OBS, AUDIO, DASHBOARD, BACKUP, SETTINGS, AUDIT ----
  if (pathname === '/api/obs/templates' && method === 'GET') {
    try {
      const snap = await getDocs(query(collection(db, 'obsTemplates'), where('isActive', '==', true), limit(40)));
      return snap.docs.map((d) => ({
        id: d.id,
        name: d.data().name,
        description: d.data().description || '',
        style_json: JSON.stringify(d.data().style || DEFAULT_OBS_STYLE),
        is_default: d.data().isDefault ? 1 : 0,
      })) as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'obsTemplates');
    }
  }

  if (pathname === '/api/obs/templates' && method === 'POST') {
    const id = `obs_${uuid().replace(/-/g, '').slice(0, 16)}`;
    const styleObj = typeof jsonBody.style_json === 'string' ? JSON.parse(jsonBody.style_json) : jsonBody.style || DEFAULT_OBS_STYLE;
    try {
      await setDoc(doc(db, 'obsTemplates', id), {
        name: String(jsonBody.name || 'Plantilla OBS').slice(0, 120),
        description: String(jsonBody.description || '').slice(0, 300),
        style: sanitizeForFirestore(styleObj),
        isDefault: Boolean(jsonBody.is_default),
        isActive: true,
        ownerId: currentUser.uid,
        updatedAt: serverTimestamp(),
      });
      return { id } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `obsTemplates/${id}`);
    }
  }

  if (pathname === '/api/audio/playlists' && method === 'GET') {
    try {
      const snap = await getDocs(query(collection(db, 'audioPlaylists'), where('isActive', '==', true), limit(40)));
      return {
        playlists: snap.docs.map((d) => ({
          id: d.id,
          name: d.data().name,
          category: d.data().category || 'ambiental',
          items: Array.isArray(d.data().items) ? d.data().items : [],
        })),
        outputs: [
          {
            id: 'out_default',
            device_id: 'default',
            label: 'Salida Principal del Sistema (WebAudio)',
            platform: 'WebAudio',
            is_default: 1,
            assigned_deck: 'primary',
          },
        ],
      } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'audioPlaylists');
    }
  }

  if (pathname === '/api/audio/outputs' && method === 'POST') {
    return { ok: true, id: safeId(String(jsonBody.device_id || 'default')) } as unknown as T;
  }

  if (pathname === '/api/audio/command' && method === 'POST') {
    await dispatchCloudLiveEvent('audio:command', jsonBody);
    return latestCloudLiveState.audio as unknown as T;
  }

  if (pathname === '/api/dashboard') {
    const [songsSnap, presSnap, eventsSnap, mediaSnap, usersSnap] = await Promise.all([
      getDocs(query(collection(db, 'songs'), where('isActive', '==', true), limit(200))),
      getDocs(query(collection(db, 'presentations'), where('isActive', '==', true), limit(100))),
      getDocs(query(collection(db, 'events'), where('isActive', '==', true), limit(100))),
      getDocs(query(collection(db, 'mediaAssets'), where('isActive', '==', true), limit(150))),
      getDocs(query(collection(db, 'users'), where('isActive', '==', true), limit(150))),
    ]);
    return {
      songsCount: songsSnap.size,
      presentationsCount: presSnap.size,
      eventsCount: eventsSnap.size,
      mediaCount: mediaSnap.size,
      usersCount: usersSnap.size,
      pendingSyncCount: 0,
      liveState: latestCloudLiveState,
    } as unknown as T;
  }

  if (pathname === '/api/sync/queue') {
    return { queue: [], cloudSyncUrl: 'Firebase Firestore (Sincronizado en la nube)' } as unknown as T;
  }

  if (pathname === '/api/sync/run' && method === 'POST') {
    return { syncedCount: 0, syncedAt: nowIso() } as unknown as T;
  }

  if (pathname === '/api/backup/export') {
    const [songs, presentations, events, media, ministries, bibles] = await Promise.all([
      handleCloudApiRequest('/api/songs'),
      handleCloudApiRequest('/api/presentations'),
      handleCloudApiRequest('/api/events'),
      handleCloudApiRequest('/api/media'),
      handleCloudApiRequest('/api/ministries'),
      handleCloudApiRequest('/api/bibles'),
    ]);
    return {
      exportedAt: nowIso(),
      version: '2.2-cloud',
      church: 'Casa de Campeones',
      tables: {
        Ministries: ministries,
        Songs: songs,
        Presentations: presentations,
        Events: events,
        MediaAssets: media,
        BibleVerses: (bibles as any)?.verses || [],
      },
    } as unknown as T;
  }

  if (pathname === '/api/backup/restore' && method === 'POST') {
    await assertCloudPermission(currentUser, 'sync', 'operate');
    const t = jsonBody?.tables || {};
    let restored = 0;
    if (Array.isArray(t.Ministries)) {
      for (const m of t.Ministries.slice(0, 30)) {
        await handleCloudApiRequest('/api/ministries', {
          method: 'POST',
          body: JSON.stringify(m),
        });
        restored++;
      }
    }
    if (Array.isArray(t.Songs)) {
      for (const s of t.Songs.slice(0, 80)) {
        await handleCloudApiRequest('/api/songs', {
          method: 'POST',
          body: JSON.stringify(s),
        });
        restored++;
      }
    }
    if (Array.isArray(t.Presentations)) {
      for (const p of t.Presentations.slice(0, 40)) {
        await handleCloudApiRequest('/api/presentations', {
          method: 'POST',
          body: JSON.stringify(p),
        });
        restored++;
      }
    }
    if (Array.isArray(t.MediaAssets)) {
      for (const ma of t.MediaAssets.slice(0, 80)) {
        if (ma.youtube_id || ma.source_type === 'youtube') {
          await handleCloudApiRequest('/api/media/youtube', {
            method: 'POST',
            body: JSON.stringify({ title: ma.title, url: ma.url, youtubeId: ma.youtube_id }),
          }).catch(() => {});
          restored++;
        } else if (typeof ma.url === 'string' && sanitizeCloudAssetUrl(ma.url, false)) {
          await handleCloudApiRequest('/api/media/url', {
            method: 'POST',
            body: JSON.stringify({ title: ma.title, url: ma.url, mediaType: ma.media_type, category: ma.category }),
          }).catch(() => {});
          restored++;
        }
      }
    }
    if (Array.isArray(t.Events)) {
      for (const e of t.Events.slice(0, 50)) {
        await handleCloudApiRequest('/api/events', {
          method: 'POST',
          body: JSON.stringify(e),
        });
        restored++;
      }
    }
    await appendAuditLog(currentUser, 'RESTORE_BACKUP', 'System', '', { restored });
    return { ok: true, restored } as unknown as T;
  }

  if (pathname === '/api/system/schema') {
    const countSafe = async (colName: string) => {
      try {
        const s = await getDocs(query(collection(db, colName), limit(200)));
        return s.size;
      } catch {
        return 0;
      }
    };
    const [songsCnt, presCnt, eventsCnt, mediaCnt, bibleCnt, usersCnt, rolesCnt, minCnt, obsCnt, audCnt, setCnt] =
      await Promise.all([
        countSafe('songs'),
        countSafe('presentations'),
        countSafe('events'),
        countSafe('mediaAssets'),
        countSafe('bibleChapters'),
        countSafe('users'),
        countSafe('roles'),
        countSafe('ministries'),
        countSafe('obsTemplates'),
        countSafe('audioPlaylists'),
        countSafe('settings'),
      ]);
    const entities = [
      { table: 'songs', domain: 'Canciones y Letras', rowCount: songsCnt, columnCount: 12 },
      { table: 'presentations', domain: 'Presentaciones 16:9', rowCount: presCnt, columnCount: 10 },
      { table: 'events', domain: 'Eventos y Servicios', rowCount: eventsCnt, columnCount: 13 },
      { table: 'mediaAssets', domain: 'Imágenes, Videos y YouTube', rowCount: mediaCnt, columnCount: 15 },
      { table: 'bibleChapters', domain: 'Biblias y Capítulos en la Nube', rowCount: bibleCnt, columnCount: 10 },
      { table: 'users', domain: 'Usuarios y Equipo', rowCount: usersCnt, columnCount: 7 },
      { table: 'roles', domain: 'Roles y Privilegios RBAC', rowCount: rolesCnt, columnCount: 6 },
      { table: 'ministries', domain: 'Ministerios', rowCount: minCnt, columnCount: 7 },
      { table: 'obsTemplates', domain: 'Plantillas OBS', rowCount: obsCnt, columnCount: 7 },
      { table: 'audioPlaylists', domain: 'Listas de Audio', rowCount: audCnt, columnCount: 6 },
      { table: 'settings', domain: 'Configuración Global', rowCount: setCnt, columnCount: 5 },
      { table: 'liveBroadcast', domain: 'Proyección / OBS / Tarima en Vivo', rowCount: 1, columnCount: 7 },
    ];
    return {
      ok: true,
      mode: 'cloud',
      engine: 'Firebase Cloud Firestore',
      sqliteVersion: 'Nube 2.2',
      journalMode: 'MULTI-NAVEGADOR',
      indexCount: entities.length,
      verifiedEntities: entities.length,
      totalEntities: entities.length,
      entities,
    } as unknown as T;
  }

  if (pathname === '/api/settings' && method === 'GET') {
    await assertCloudPermission(currentUser, 'settings', 'view');
    try {
      let docs: any[] = [];
      try {
        const snap = await getDocs(query(collection(db, 'settings'), limit(50)));
        docs = snap.docs.map((d) => ({ id: d.id, data: d.data() }));
      } catch {
        // Non-admin roles with settings:view read only allowed non-secret keys individually
        const readableKeys = ['church_name', 'ui_theme', 'screen_lock'];
        const snaps = await Promise.all(readableKeys.map((k) => getDoc(doc(db, 'settings', k)).catch(() => null)));
        docs = snaps
          .filter((s): s is NonNullable<typeof s> => Boolean(s && s.exists()))
          .map((s) => ({ id: s.id, data: s.data() }));
      }

      const out: any[] = [];
      let lockRequiredFromDoc: string | null = null;
      let hasVerifier = false;

      for (const entry of docs) {
        const k = entry.data.key || entry.id;
        if (k === 'screen_lock') {
          try {
            const parsed = JSON.parse(String(entry.data.value || '{}'));
            lockRequiredFromDoc = parsed?.required ? 'true' : 'false';
            hasVerifier = Boolean(parsed?.verifier);
          } catch {
            // ignore
          }
          continue;
        }
        const isSecret = k.includes('token') && k !== 'require_screen_token';
        if (k === 'screen_access_token' && entry.data.value) {
          hasVerifier = true;
        }
        out.push({
          key: k,
          value: isSecret ? (entry.data.value ? '••••••••' : '') : (entry.data.value ?? ''),
          is_secret: isSecret,
          description: entry.data.description || '',
          updated_at: tsToIso(entry.data.updatedAt),
        });
      }

      if (lockRequiredFromDoc !== null && !out.some((r) => r.key === 'require_screen_token')) {
        out.push({
          key: 'require_screen_token',
          value: lockRequiredFromDoc,
          is_secret: false,
          description: 'Exigir clave de acceso para /obs/lyrics y /stage',
          updated_at: nowIso(),
        });
      }
      if (hasVerifier && !out.some((r) => r.key === 'screen_access_token')) {
        out.push({
          key: 'screen_access_token',
          value: '••••••••',
          is_secret: true,
          description: 'Clave protegida para pantallas OBS y Tarima',
          updated_at: nowIso(),
        });
      }
      return out as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'settings');
    }
  }

  if (pathname === '/api/settings' && method === 'PUT') {
    await assertCloudPermission(currentUser, 'settings', 'edit', 'Solo un Administrador Total puede guardar la configuración global.');
    let updatedUiTheme: UiTheme | null = null;
    let updatedChurchName: string | null = null;
    try {
      const rawSettings = (jsonBody?.settings || {}) as Record<string, unknown>;
      const batch = writeBatch(db);

      const currentLockSnap = await getDoc(doc(db, 'settings', 'screen_lock')).catch(() => null);
      let existingRequired = false;
      let existingVerifier = '';
      if (currentLockSnap?.exists()) {
        try {
          const parsed = JSON.parse(String(currentLockSnap.data()?.value || '{}'));
          existingRequired = Boolean(parsed?.required);
          existingVerifier = String(parsed?.verifier || '');
        } catch {
          // ignore
        }
      }

      let nextRequired = existingRequired;
      let nextVerifier = existingVerifier;
      let lockTouched = false;

      if ('require_screen_token' in rawSettings) {
        nextRequired = String(rawSettings.require_screen_token) === 'true';
        lockTouched = true;
      }

      const rawToken = rawSettings.screen_access_token;
      if (typeof rawToken === 'string' && rawToken.trim() && rawToken.trim() !== '••••••••') {
        nextVerifier = await createScreenLockVerifier(rawToken.trim());
        lockTouched = true;
      }

      if (lockTouched && nextRequired && !nextVerifier) {
        throw new ApiError('Ingresa una clave de acceso de pantallas antes de activar la protección.', 400);
      }

      for (const [rawKey, rawVal] of Object.entries(rawSettings)) {
        const key = safeId(rawKey);
        if (key === 'screen_lock') continue;
        if (key === 'public_bootstrap' && 'church_name' in rawSettings) continue;
        const val = String(rawVal ?? '').slice(0, 1000);
        if (key === 'screen_access_token') {
          if (!val.trim() || val.trim() === '••••••••') continue;
          batch.set(doc(db, 'settings', 'screen_access_token'), {
            key: 'screen_access_token',
            value: nextVerifier,
            description: 'Verificador criptográfico SHA-256 de pantallas',
            updatedBy: currentUser.uid,
            updatedAt: serverTimestamp(),
          });
          continue;
        }
        if (key === 'cloud_sync_url' && val.trim() && !/^https?:\/\//i.test(val.trim())) {
          throw new ApiError('La URL del servidor remoto debe iniciar con https:// o http://.', 400);
        }
        if (key === 'ui_theme') {
          updatedUiTheme = val === 'minimalist' || val === 'colorful' ? val : 'original';
        }
        if (key === 'church_name') {
          updatedChurchName = val || 'Casa de Campeones';
        }
        batch.set(doc(db, 'settings', key), {
          key,
          value: key === 'ui_theme' && updatedUiTheme ? updatedUiTheme : key === 'require_screen_token' ? String(nextRequired) : val,
          description: '',
          updatedBy: currentUser.uid,
          updatedAt: serverTimestamp(),
        });
        if (key === 'church_name') {
          batch.set(doc(db, 'settings', 'public_bootstrap'), {
            key: 'public_bootstrap',
            value: updatedChurchName,
            description: 'Nombre oficial de la iglesia',
            updatedBy: currentUser.uid,
            updatedAt: serverTimestamp(),
          });
        }
      }

      if (lockTouched) {
        batch.set(doc(db, 'settings', 'screen_lock'), {
          key: 'screen_lock',
          value: JSON.stringify({ required: nextRequired, verifier: nextVerifier }),
          description: 'Estado y verificador SHA-256 de bloqueo de pantallas',
          updatedBy: currentUser.uid,
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
      if (updatedChurchName) {
        window.dispatchEvent(new CustomEvent('cdc-church-name', { detail: updatedChurchName }));
      }
      if (updatedUiTheme) {
        const nextLive = { ...latestCloudLiveState, uiTheme: updatedUiTheme };
        latestCloudLiveState = nextLive;
        window.dispatchEvent(new CustomEvent('cdc-ui-theme', { detail: updatedUiTheme }));
        await dispatchCloudLiveEvent('projection:set', {});
      }
      await appendAuditLog(currentUser, 'UPDATE_SETTINGS', 'Settings', '', {
        keys: Object.keys(rawSettings),
      });
      return { ok: true, ...(updatedUiTheme ? { uiTheme: updatedUiTheme } : {}) } as unknown as T;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.WRITE, 'settings');
    }
  }

  if (pathname === '/api/audit' && method === 'GET') {
    try {
      const snap = await getDocs(query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(80)));
      return snap.docs.map((d) => ({
        id: d.id,
        user_id: d.data().userId,
        user_email: d.data().actorName || '',
        action: d.data().action,
        entity_type: d.data().entityType,
        entity_id: d.data().entityId,
        details_json: JSON.stringify(d.data().details || {}),
        created_at: tsToIso(d.data().createdAt),
      })) as unknown as T;
    } catch {
      // Non-admins querying auditLogs fall back to own logs cleanly without composite index
      try {
        const ownSnap = await getDocs(
          query(collection(db, 'auditLogs'), where('userId', '==', currentUser.uid), limit(50))
        );
        return ownSnap.docs
          .map((d) => ({
            id: d.id,
            user_id: d.data().userId,
            user_email: d.data().actorName || '',
            action: d.data().action,
            entity_type: d.data().entityType,
            entity_id: d.data().entityId,
            details_json: JSON.stringify(d.data().details || {}),
            created_at: tsToIso(d.data().createdAt),
          }))
          .sort((a, b) => b.created_at.localeCompare(a.created_at)) as unknown as T;
      } catch {
        return [] as unknown as T;
      }
    }
  }

  throw new ApiError(`Ruta no soportada en modo nube: ${pathname}`, 404);
}
