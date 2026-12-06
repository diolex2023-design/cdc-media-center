import JSZip from 'jszip';
import {
  collection,
  deleteDoc,
  doc,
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
import type { User } from 'firebase/auth';
import {
  BIBLE_VERSIONS_CATALOG,
  CANONICAL_BIBLE_BOOKS,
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
  getFirebaseAuth,
  getFirestoreDb,
  handleFirestoreError,
  OperationType,
  signInWithGoogleFirebase,
  signOutFirebase,
  testFirestoreConnection,
} from './firebaseClient';

const BOOTSTRAP_ADMIN_EMAIL = 'diolex2023@gmail.com';
const LIVE_CHANNEL_NAME = 'cdc_media_live_cloud_local_v1';
const BIBLE_IDB_NAME = 'cdc_cloud_bible_cache_v1';
const BIBLE_IDB_STORE = 'chapters';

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
    backgroundUrl: '/src/assets/images/church_welcome_stage_1795892934113.jpg',
    mediaType: 'none',
    mediaUrl: '',
    youtubeId: '',
    transition: 'fade',
    transitionMs: 380,
    bgDarkness: 52,
    bgBrightness: 100,
    fontFamily: 'Outfit',
    fontSize: 64,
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
    backgroundUrl: '/src/assets/images/sanctuary_deep_cyan_1795892933091.jpg',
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
    backgroundUrl: '/src/assets/images/worship_warm_gold_1795892933688.jpg',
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
    backgroundUrl: '/src/assets/images/church_welcome_stage_1795892934113.jpg',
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
    backgroundUrl: '/src/assets/images/sermon_royal_blue_1795892933267.jpg',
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
  const avatarUrl = (firebaseUser.photoURL || '').slice(0, 500);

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
  }

  const roleInfo = await loadRolePermissionsMap(roleSlug);

  return {
    id: uid,
    email: emailLower,
    displayName,
    avatarUrl: avatarUrl || null,
    roles: [{ id: roleInfo.id, slug: roleInfo.slug, name: roleInfo.name }],
    ministries: ministryIds.map((mId) => ({ id: mId, name: mId, roleInMinistry: 'miembro' })),
    permissions: roleInfo.permissions,
  };
}

export async function signInCloudWithGoogle(): Promise<{ token: string; user: UserSessionInfo }> {
  const fbUser = await signInWithGoogleFirebase();
  const sessionUser = await syncFirebaseUserToSession(fbUser);
  const idToken = await fbUser.getIdToken();
  return { token: idToken, user: sessionUser };
}

export async function signOutCloud(): Promise<void> {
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

export async function dispatchCloudLiveEvent(event: string, payload: any): Promise<void> {
  const prev = latestCloudLiveState;
  const ts = nowIso();
  let next: LiveBroadcastState = prev;
  let shouldSyncFirestore = true;

  if (event === 'projection:set') {
    next = { ...prev, projection: { ...prev.projection, ...(payload || {}), updatedAt: ts } };
  } else if (event === 'projection:mode') {
    next = { ...prev, projection: { ...prev.projection, mode: payload?.mode || 'live', updatedAt: ts } };
  } else if (event === 'projection:video_command') {
    const patch: Partial<ProjectionState> = {};
    if (payload?.action) {
      patch.videoCommand = { seq: Date.now(), action: payload.action, timeSec: payload.timeSec };
      if (payload.action === 'play' || payload.action === 'restart') patch.videoPlaying = true;
      if (payload.action === 'pause') patch.videoPlaying = false;
      if (payload.action === 'seek' && typeof payload.timeSec === 'number') patch.videoPositionSec = payload.timeSec;
    }
    if (typeof payload?.muted === 'boolean') patch.videoMuted = payload.muted;
    if (typeof payload?.volume === 'number') patch.videoVolume = payload.volume;
    if (typeof payload?.loop === 'boolean') patch.videoLoop = payload.loop;
    next = { ...prev, projection: { ...prev.projection, ...patch, updatedAt: ts } };
  } else if (event === 'projection:video_telemetry') {
    // Keep frequent playback progress telemetry local/BroadcastChannel so Firestore writes stay quota-efficient
    shouldSyncFirestore = false;
    next = {
      ...prev,
      projection: {
        ...prev.projection,
        ...(typeof payload?.positionSec === 'number' ? { videoPositionSec: payload.positionSec } : {}),
        ...(typeof payload?.durationSec === 'number' ? { videoDurationSec: payload.durationSec } : {}),
        ...(typeof payload?.playing === 'boolean' ? { videoPlaying: payload.playing } : {}),
        ...(typeof payload?.autoplayMuted === 'boolean' ? { videoAutoplayMuted: payload.autoplayMuted } : {}),
      },
    };
  } else if (event === 'obs:update') {
    next = {
      ...prev,
      obs: {
        ...prev.obs,
        ...(typeof payload?.visible === 'boolean' ? { visible: payload.visible } : {}),
        ...(payload?.templateId ? { templateId: payload.templateId } : {}),
        ...(payload?.templateName ? { templateName: payload.templateName } : {}),
        style: payload?.style ? { ...prev.obs.style, ...payload.style } : prev.obs.style,
        updatedAt: ts,
      },
    };
  } else if (event === 'stage:profile') {
    next = {
      ...prev,
      stage: {
        ...prev.stage,
        ...(payload?.activeProfile ? { activeProfile: payload.activeProfile as StageProfile } : {}),
        ...(typeof payload?.showClock === 'boolean' ? { showClock: payload.showClock } : {}),
        ...(typeof payload?.showNextStanza === 'boolean' ? { showNextStanza: payload.showNextStanza } : {}),
        ...(typeof payload?.showNextItem === 'boolean' ? { showNextItem: payload.showNextItem } : {}),
        ...(typeof payload?.showChords === 'boolean' ? { showChords: payload.showChords } : {}),
        ...(typeof payload?.marqueeSpeedSec === 'number' ? { marqueeSpeedSec: payload.marqueeSpeedSec } : {}),
        ...(typeof payload?.fontSize === 'number' ? { fontSize: payload.fontSize } : {}),
        updatedAt: ts,
      },
    };
  } else if (event === 'stage:message') {
    const msgItem: StageMessageItem = {
      id: uuid(),
      text: String(payload?.text || '').trim(),
      senderName: getFirebaseAuth()?.currentUser?.displayName || 'Consola',
      priority: payload?.priority === 'urgent' ? 'urgent' : 'normal',
      targetProfile: payload?.targetProfile || 'all',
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
    next = {
      ...prev,
      stage: {
        ...prev.stage,
        messages: prev.stage.messages.filter((m) => m.id !== payload?.id),
        updatedAt: ts,
      },
    };
  } else if (event === 'stage:message_ack') {
    next = {
      ...prev,
      stage: {
        ...prev.stage,
        messages: prev.stage.messages.map((m) =>
          m.id === payload?.id
            ? { ...m, ackedBy: [...m.ackedBy, String(payload?.reader || 'Tarima')], ackedAt: ts }
            : m
        ),
        updatedAt: ts,
      },
    };
  } else if (event === 'stage:timer') {
    const act = payload?.action;
    let timers: StageTimerItem[] = [...prev.stage.timers];
    if (act === 'create') {
      const dur = Math.max(10, Number(payload?.durationSec) || 300);
      timers.push({
        id: uuid(),
        label: String(payload?.label || 'Temporizador'),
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
    next = {
      ...prev,
      audio: {
        ...prev.audio,
        [deck]: { ...prev.audio[deck], ...(payload?.patch || {}), updatedAt: ts },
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
  const auth = getFirebaseAuth();
  const db = getFirestoreDb();
  const currentUser = auth?.currentUser;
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
      const cfgSnap = await getDoc(doc(db, 'settings', 'require_screen_token'));
      if (cfgSnap.exists() && cfgSnap.data()?.value === 'true') {
        const tokSnap = await getDoc(doc(db, 'settings', 'screen_access_token'));
        const expected = String(tokSnap.data()?.value || '');
        if ((surface === 'obs' || surface === 'stage' || surface === 'projection') && expected) {
          if (screenKey.trim() !== expected) {
            onAuthError('Ingresa la clave de acceso de pantalla configurada en Ajustes.');
            return false;
          }
        }
      }
    } catch {
      // Unauthenticated screen displays skip admin-only settings read cleanly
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
// CLIENT-SIDE BIBLE CHAPTER CACHE (IndexedDB + Vercel /api/bibles/chapter)
// ============================================================================

function openBibleCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(BIBLE_IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(BIBLE_IDB_STORE)) {
        db.createObjectStore(BIBLE_IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getCachedBibleChapter(key: string): Promise<Array<{ verse: number; text: string }> | null> {
  try {
    const db = await openBibleCacheDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(BIBLE_IDB_STORE, 'readonly');
      const req = tx.objectStore(BIBLE_IDB_STORE).get(key);
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function saveCachedBibleChapter(key: string, verses: Array<{ verse: number; text: string }>): Promise<void> {
  try {
    const db = await openBibleCacheDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(BIBLE_IDB_STORE, 'readwrite');
      tx.objectStore(BIBLE_IDB_STORE).put(verses, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore quota issues
  }
}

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
// IMAGE COMPRESSION HELPER (keeps cloud-synced images safely < 500 KB)
// ============================================================================

async function fileToCloudDataUrl(file: File): Promise<string> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('No se pudo leer el archivo.'));
    reader.readAsDataURL(file);
  });

  if (!file.type.startsWith('image/')) {
    if (file.size > 480 * 1024) {
      throw new ApiError(
        'En el modo nube compartido, los archivos de video o audio mayores a 480 KB deben guardarse usando «Agregar por URL» (MP4/WebM en Google Drive o servidor web) o desde YouTube.',
        400
      );
    }
    return rawDataUrl;
  }

  if (rawDataUrl.length <= 500_000) {
    return rawDataUrl;
  }

  // Downscale & compress oversized images so they always fit inside Firestore (< 650 KB)
  return await new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const dimSteps = [1600, 1280, 960, 720];
      const qualitySteps = [0.8, 0.65, 0.5, 0.38];
      for (const maxDim of dimSteps) {
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new ApiError('No se pudo procesar la imagen.', 400));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        for (const q of qualitySteps) {
          const out = canvas.toDataURL('image/jpeg', q);
          if (out.length <= 620_000) {
            resolve(out);
            return;
          }
        }
      }
      reject(new ApiError('La imagen supera el tamaño máximo permitido incluso tras comprimirla.', 400));
    };
    img.onerror = () => reject(new ApiError('Imagen inválida o dañada.', 400));
    img.src = rawDataUrl;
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

    const cacheKey = `${ver.code}:${book.book_order}:${chapter}`;
    const cloudDocId = safeId(`${ver.code}_${book.book_order}_${chapter}`);
    let cached: Array<{ verse: number; text: string }> | null = null;
    let fetched = false;
    let offlineFallback = false;

    const fbUser = auth?.currentUser;
    if (!refresh && fbUser && fbUser.emailVerified) {
      try {
        const cloudSnap = await getDoc(doc(db, 'bibleChapters', cloudDocId));
        if (cloudSnap.exists() && cloudSnap.data()?.isActive !== false) {
          const vArr = cloudSnap.data()?.verses;
          if (Array.isArray(vArr) && vArr.length > 0) {
            cached = vArr.map((rv: any) => ({ verse: Number(rv.verse), text: String(rv.text || '') }));
            await saveCachedBibleChapter(cacheKey, cached);
          }
        }
      } catch {
        // Fallback to local/serverless fetch
      }
    }

    if (!cached && !refresh) {
      cached = await getCachedBibleChapter(cacheKey);
    }

    if (!cached || cached.length === 0) {
      try {
        const res = await fetch(
          `/api/bibles/chapter?versionCode=${encodeURIComponent(ver.code)}&bookOrder=${book.book_order}&chapter=${chapter}`
        );
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.verses) && data.verses.length > 0) {
            const normalizedVerses: { verse: number; text: string }[] = data.verses.map((rv: any) => ({
              verse: Number(rv.verse),
              text: String(rv.text || ''),
            }));
            cached = normalizedVerses;
            await saveCachedBibleChapter(cacheKey, normalizedVerses);
            fetched = true;

            // Sync fetched chapter to Cloud Firestore so every browser shares it
            if (fbUser && fbUser.emailVerified) {
              try {
                const cloudRef = doc(db, 'bibleChapters', cloudDocId);
                const existingSnap = await getDoc(cloudRef);
                const existingVerses = existingSnap.exists() && Array.isArray(existingSnap.data()?.verses)
                  ? existingSnap.data()!.verses
                  : [];
                if (existingVerses.length === 0 || refresh) {
                  const formatted = normalizedVerses.slice(0, 200).map((nv) => ({
                    id: `vs_${ver.code}_${book.book_order}_${chapter}_${nv.verse}`,
                    verse: nv.verse,
                    text: nv.text,
                  }));
                  if (existingSnap.exists()) {
                    await updateDoc(cloudRef, {
                      verses: formatted,
                      isActive: true,
                      updatedAt: serverTimestamp(),
                    });
                  } else {
                    await setDoc(cloudRef, {
                      chapterKey: cloudDocId,
                      versionId: ver.id,
                      versionCode: ver.code,
                      bookId: book.id,
                      bookOrder: book.book_order,
                      chapter,
                      verses: formatted,
                      isActive: true,
                      ownerId: fbUser.uid,
                      updatedAt: serverTimestamp(),
                    });
                  }
                }
              } catch {
                // Non-fatal if user has view-only role
              }
            }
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
          background_url: data.backgroundUrl,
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
        backgroundUrl: String(jsonBody.background_url || '').slice(0, 1000),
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
      await updateDoc(songRef, {
        title: String(jsonBody.title ?? cur.title).slice(0, 160),
        author: String(jsonBody.author ?? cur.author).slice(0, 160),
        musicalKey: String(jsonBody.musical_key ?? cur.musicalKey).slice(0, 24),
        bpm: Number(jsonBody.bpm ?? cur.bpm) || 72,
        category: String(jsonBody.category ?? cur.category).slice(0, 60),
        backgroundUrl: String(jsonBody.background_url ?? cur.backgroundUrl).slice(0, 1000),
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
                  background_url: s.backgroundUrl || '',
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
          backgroundUrl: String(sl.background_url || '').slice(0, 2000),
          layoutType: String(sl.layout_type || 'center').slice(0, 40),
          renderMode: sl.render_mode === 'image_slide' || sl.render_mode === 'canvas' ? sl.render_mode : 'text',
          slideImageUrl: String(sl.slide_image_url || '').slice(0, 350000),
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
    const fd = options.body instanceof FormData ? options.body : null;
    const file = fd?.get('file') as File | null;
    if (!file) throw new ApiError('No se recibió archivo para importar.', 400);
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
    const slideFiles = Object.keys(zip.files)
      .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
      .sort((a, b) => {
        const na = Number(a.match(/slide(\d+)\.xml/i)?.[1] || 0);
        const nb = Number(b.match(/slide(\d+)\.xml/i)?.[1] || 0);
        return na - nb;
      });
    if (slideFiles.length === 0) throw new ApiError('El archivo .pptx no contiene diapositivas legibles.', 400);

    const extracted = await Promise.all(
      slideFiles.slice(0, 120).map(async (sf, idx) => {
        const xml = await zip.files[sf].async('text');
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
          backgroundUrl: '/src/assets/images/sanctuary_deep_cyan_1795892933091.jpg',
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
            backgroundUrl: String(sl.background_url || '').slice(0, 2000),
            layoutType: String(sl.layout_type || 'center').slice(0, 40),
            renderMode: sl.render_mode === 'image_slide' || sl.render_mode === 'canvas' ? sl.render_mode : 'text',
            slideImageUrl: String(sl.slide_image_url || '').slice(0, 350000),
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
    if (!/^https?:\/\//i.test(rawUrl)) {
      throw new ApiError('Ingresa una URL válida que empiece con https:// o http://.', 400);
    }
    const mediaType: 'image' | 'video' | 'audio' =
      jsonBody.media_type === 'video' || jsonBody.mediaType === 'video'
        ? 'video'
        : jsonBody.media_type === 'audio' || jsonBody.mediaType === 'audio'
        ? 'audio'
        : 'image';
    const id = `media_${uuid().replace(/-/g, '').slice(0, 16)}`;
    const title = String(jsonBody.title || (mediaType === 'video' ? 'Video en la nube' : 'Imagen en la nube')).slice(0, 180);
    const mime =
      mediaType === 'video' ? 'video/mp4' : mediaType === 'audio' ? 'audio/mpeg' : 'image/jpeg';
    try {
      await setDoc(doc(db, 'mediaAssets', id), {
        title,
        mediaType,
        sourceType: 'url',
        url: rawUrl.slice(0, 2000),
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
      return { id, title, media_type: mediaType, url: rawUrl } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `mediaAssets/${id}`);
    }
  }

  if (pathname === '/api/media/upload' && method === 'POST') {
    const fd = options.body instanceof FormData ? options.body : null;
    const file = fd?.get('file') as File | null;
    if (!file) throw new ApiError('No se recibió archivo.', 400);
    const dataUrl = await fileToCloudDataUrl(file);
    const mime = file.type || 'application/octet-stream';
    const mediaType: 'image' | 'video' | 'audio' = mime.startsWith('video/')
      ? 'video'
      : mime.startsWith('audio/')
      ? 'audio'
      : 'image';
    const id = `media_${uuid().replace(/-/g, '').slice(0, 16)}`;
    const title = String(fd?.get('title') || file.name.replace(/\.[^.]+$/, '')).slice(0, 180);
    const category = String(fd?.get('category') || mediaType).slice(0, 60);
    try {
      await setDoc(doc(db, 'mediaAssets', id), {
        title,
        mediaType,
        sourceType: 'local',
        url: dataUrl,
        mimeType: mime.slice(0, 120),
        fileSize: dataUrl.length,
        durationSec: 0,
        category,
        tags: '',
        driveFileId: '',
        youtubeId: '',
        ownerId: currentUser.uid,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(currentUser, 'UPLOAD_MEDIA', 'MediaAssets', id, { title });
      return { id, title, media_type: mediaType, url: dataUrl, mime_type: mime, file_size: dataUrl.length } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `mediaAssets/${id}`);
    }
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
        .filter((m) => (!typeFilter ? true : m.media_type === typeFilter));
      list.sort((a, b) => b.created_at.localeCompare(a.created_at));
      return list as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'mediaAssets');
    }
  }

  if (pathname.startsWith('/api/media/') && method === 'DELETE') {
    const id = safeId(pathname.split('/')[3] || '');
    try {
      await updateDoc(doc(db, 'mediaAssets', id), { isActive: false, updatedAt: serverTimestamp() });
      await appendAuditLog(currentUser, 'DELETE_MEDIA', 'MediaAssets', id);
      return { ok: true } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `mediaAssets/${id}`);
    }
  }

  if (pathname === '/api/drive/connections') {
    if (method === 'POST') {
      return { ok: true, accountEmail: jsonBody.accountEmail || '' } as unknown as T;
    }
    return [] as unknown as T;
  }

  if (pathname === '/api/drive/cache' && method === 'POST') {
    const id = `media_${uuid().replace(/-/g, '').slice(0, 16)}`;
    const fileId = String(jsonBody.fileId || '').slice(0, 180);
    const title = String(jsonBody.name || jsonBody.fileName || 'Archivo de Google Drive').slice(0, 180);
    const mime = String(jsonBody.mimeType || 'application/octet-stream').slice(0, 120);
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
      const existingVerses: any[] = snap.exists() && Array.isArray(snap.data()?.verses)
        ? [...snap.data()!.verses]
        : [];
      const idx = existingVerses.findIndex((v) => Number(v.verse) === verseNum);
      if (idx >= 0) {
        existingVerses[idx] = { id: existingVerses[idx].id || verseId, verse: verseNum, text };
      } else {
        existingVerses.push({ id: verseId, verse: verseNum, text });
      }
      existingVerses.sort((a, b) => Number(a.verse) - Number(b.verse));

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
      await saveCachedBibleChapter(`${ver.code}:${book.book_order}:${chapter}`, existingVerses);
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
      const curList: any[] = snap.exists() && Array.isArray(snap.data()?.verses) ? [...snap.data()!.verses] : [];

      if (method === 'DELETE') {
        const nextList = curList.filter((v) => Number(v.verse) !== verseNum && v.id !== verseId);
        if (snap.exists()) {
          await updateDoc(ref, { verses: nextList, updatedAt: serverTimestamp() });
        }
        await saveCachedBibleChapter(`${verCode}:${bookOrder}:${chapter}`, nextList);
        await appendAuditLog(currentUser, 'DELETE_BIBLE_VERSE', 'Bibles', verseId);
        return { ok: true } as unknown as T;
      }

      const nextText = String(jsonBody.text || '').trim().slice(0, 2000);
      if (!nextText) throw new ApiError('El texto no puede estar vacío.', 400);
      const idx = curList.findIndex((v) => Number(v.verse) === verseNum || v.id === verseId);
      if (idx >= 0) {
        curList[idx] = { ...curList[idx], verse: verseNum, text: nextText };
      } else {
        curList.push({ id: verseId, verse: verseNum, text: nextText });
      }
      curList.sort((a, b) => Number(a.verse) - Number(b.verse));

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
      await saveCachedBibleChapter(`${verCode}:${bookOrder}:${chapter}`, curList);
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
    const uid = safeId(pathname.split('/')[3] || '');
    const roleSlug = String(jsonBody.roleId || 'colaborador') as RoleSlug;
    if (!ROLE_META.some((r) => r.slug === roleSlug)) {
      throw new ApiError('Rol no válido.', 400);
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
      } else if (uid !== currentUser.uid) {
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
        } else if (typeof ma.url === 'string' && /^https?:\/\//i.test(ma.url)) {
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
    try {
      const snap = await getDocs(query(collection(db, 'settings'), limit(50)));
      return snap.docs.map((d) => ({
        key: d.data().key || d.id,
        value: d.data().value ?? '',
        is_secret: false,
        description: d.data().description || '',
        updated_at: tsToIso(d.data().updatedAt),
      })) as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'settings');
    }
  }

  if (pathname === '/api/settings' && method === 'PUT') {
    let updatedUiTheme: UiTheme | null = null;
    let updatedChurchName: string | null = null;
    try {
      const rawSettings = (jsonBody?.settings || {}) as Record<string, unknown>;
      const batch = writeBatch(db);
      for (const [rawKey, rawVal] of Object.entries(rawSettings)) {
        const key = safeId(rawKey);
        if (key === 'public_bootstrap' && 'church_name' in rawSettings) continue;
        const val = String(rawVal ?? '').slice(0, 1000);
        if (key === 'ui_theme') {
          updatedUiTheme = val === 'minimalist' || val === 'colorful' ? val : 'original';
        }
        if (key === 'church_name') {
          updatedChurchName = val || 'Casa de Campeones';
        }
        batch.set(doc(db, 'settings', key), {
          key,
          value: key === 'ui_theme' && updatedUiTheme ? updatedUiTheme : val,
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
