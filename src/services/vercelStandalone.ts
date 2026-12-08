import JSZip from 'jszip';
import {
  BIBLE_VERSIONS_CATALOG,
  CANONICAL_BIBLE_BOOKS,
} from '../../shared/bibleCatalog';
import {
  DEFAULT_STAGE_MARQUEE_SPEED_SEC,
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
  saveCachedBibleChapter,
} from './bibleCache';

const IDB_NAME = 'cdc_vercel_standalone_db_v1';
const IDB_STORE = 'state';
const IDB_KEY = 'snapshot';
const LIVE_STORAGE_KEY = 'cdc_media_live_state_v1';
const LIVE_CHANNEL_NAME = 'cdc_media_live_channel_v1';
const SESSION_KEY = 'cdc_standalone_session_v1';

let standaloneActive = false;

export function isStandaloneBrowserMode(): boolean {
  return standaloneActive;
}

export function setStandaloneBrowserMode(enabled: boolean): void {
  standaloneActive = enabled;
}

function nowIso(): string {
  return new Date().toISOString();
}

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

interface StandaloneDbState {
  roles: Array<{ id: string; slug: RoleSlug; name: string; description: string; is_system: number; created_at: string; updated_at: string }>;
  permissions: Array<{ id: string; module: string; action: string; description: string; created_at: string; updated_at: string }>;
  rolePermissions: Array<{ id: string; role_id: string; permission_id: string; deleted_at: string | null }>;
  users: Array<{ id: string; email: string; password_hash: string; display_name: string; phone: string; is_active: number; created_at: string; updated_at: string }>;
  userRoles: Array<{ id: string; user_id: string; role_id: string; deleted_at: string | null }>;
  ministries: Array<{ id: string; name: string; description: string; color_hex: string; created_at: string; updated_at: string }>;
  ministryMembers: Array<{ id: string; ministry_id: string; user_id: string; member_role: string; created_at: string; updated_at: string }>;
  songs: Array<{
    id: string;
    title: string;
    author: string;
    musical_key: string;
    bpm: number;
    category: string;
    background_url: string;
    version: number;
    created_at: string;
    updated_at: string;
    sections: Array<{
      id: string;
      song_id: string;
      section_type: string;
      label: string;
      lyrics: string;
      chords: string;
      sort_order: number;
    }>;
  }>;
  bibleVersions: Array<{ id: string; code: string; name: string; language: string }>;
  bibleBooks: Array<{ id: string; version_id: string; name: string; short_name: string; testament: 'AT' | 'NT'; book_order: number; chapters_count: number }>;
  bibleVerses: Array<{ id: string; version_id: string; book_id: string; chapter: number; verse: number; text: string; version: number; created_at: string; updated_at: string }>;
  bibleFetchedChapters: string[];
  presentations: Array<{
    id: string;
    title: string;
    description: string;
    aspect_ratio: string;
    ministry_id: string | null;
    version: number;
    created_at: string;
    updated_at: string;
    slides: Array<{
      id: string;
      presentation_id: string;
      title: string;
      body: string;
      notes: string;
      background_url: string;
      layout_type: string;
      render_mode: string;
      slide_image_url: string;
      canvas_json: string;
      sort_order: number;
    }>;
  }>;
  mediaAssets: Array<{
    id: string;
    title: string;
    media_type: 'image' | 'video' | 'audio' | 'youtube';
    source_type: 'local' | 'youtube' | 'drive';
    url: string;
    mime_type: string;
    file_size: number;
    duration_sec: number;
    category: string;
    tags: string;
    drive_file_id: string;
    youtube_id: string;
    offline_cached: number;
    created_at: string;
    updated_at: string;
  }>;
  events: Array<{
    id: string;
    name: string;
    event_date: string;
    event_time: string;
    ministry_id: string | null;
    responsible_user_id: string | null;
    status: 'draft' | 'approved' | 'live' | 'archived';
    notes: string;
    version: number;
    created_at: string;
    updated_at: string;
    items: Array<{
      id: string;
      event_id: string;
      item_type: string;
      reference_id: string;
      title: string;
      subtitle: string;
      payload_json: string;
      sort_order: number;
      duration_sec: number;
    }>;
    members: Array<{ id: string; event_id: string; user_id: string | null; member_name: string; role_label: string }>;
  }>;
  obsTemplates: Array<{ id: string; name: string; style_json: string; is_default: number; created_at: string; updated_at: string }>;
  stageLayouts: Array<{ id: string; profile_key: string; name: string; config_json: string }>;
  audioPlaylists: Array<{ id: string; name: string; category: string; description: string; items: any[]; items_json: string; created_at: string; updated_at: string }>;
  audioOutputs: Array<{ id: string; device_id: string; label: string; platform: string; is_default: number; assigned_deck: string }>;
  driveConnections: Array<{ id: string; user_id: string; account_email: string; folder_id: string; folder_name: string; status: string; last_sync_at: string }>;
  syncQueue: Array<{ id: string; entity_type: string; entity_id: string; operation: string; payload_json: string; entity_version: number; status: string; conflict_info: string; synced_at: string | null; created_at: string; updated_at: string }>;
  auditLogs: Array<{ id: string; user_id: string | null; user_email: string; action: string; entity_type: string; entity_id: string; details_json: string; created_at: string }>;
  settings: Record<string, { value: string; is_secret: boolean; description: string; updated_at: string }>;
}

function buildInitialDb(): StandaloneDbState {
  const ts = nowIso();
  const permissions: StandaloneDbState['permissions'] = [];
  const permMap = new Map<string, string>();
  for (const mod of ALL_MODULES) {
    for (const act of ALL_ACTIONS) {
      const id = uuid();
      permMap.set(`${mod}:${act}`, id);
      permissions.push({ id, module: mod, action: act, description: `${act} en ${mod}`, created_at: ts, updated_at: ts });
    }
  }

  const rolesSpec: { slug: RoleSlug; name: string; desc: string; grants: string[] }[] = [
    {
      slug: 'admin_total',
      name: 'Administrador total',
      desc: 'Control absoluto de todos los módulos, seguridad, respaldos, roles y operación en vivo.',
      grants: ALL_MODULES.flatMap((m) => ALL_ACTIONS.map((a) => `${m}:${a}`)),
    },
    {
      slug: 'admin_limitado',
      name: 'Administrador limitado',
      desc: 'Gestión operativa y administrativa sin acceso a alteración de roles críticos ni auditoría.',
      grants: ALL_MODULES.filter((m) => m !== 'roles' && m !== 'settings').flatMap((m) =>
        ALL_ACTIONS.map((a) => `${m}:${a}`)
      ),
    },
    {
      slug: 'moderador',
      name: 'Moderador',
      desc: 'Aprueba eventos, revisa bibliotecas, coordina ministerios y supervisa contenidos.',
      grants: [
        'dashboard:view', 'songs:view', 'songs:create', 'songs:edit', 'songs:approve',
        'bibles:view', 'presentations:view', 'presentations:edit', 'presentations:approve',
        'images:view', 'videos:view', 'audio:view', 'youtube:view', 'drive:view',
        'events:view', 'events:create', 'events:edit', 'events:approve',
        'ministries:view', 'ministries:edit', 'stage:view', 'stage:operate',
      ],
    },
    {
      slug: 'pastor',
      name: 'Pastor',
      desc: 'Consulta eventos, Biblias, presentaciones, notas y usa Pantalla de Tarima con perfil pastoral.',
      grants: [
        'dashboard:view', 'songs:view', 'bibles:view', 'bibles:operate',
        'presentations:view', 'presentations:create', 'presentations:edit',
        'events:view', 'events:approve', 'ministries:view',
        'stage:view', 'stage:operate',
      ],
    },
    {
      slug: 'lider_ministerio',
      name: 'Líder de ministerio',
      desc: 'Administra su ministerio, equipo, canciones y planifica servicios asignados.',
      grants: [
        'dashboard:view', 'songs:view', 'songs:create', 'songs:edit',
        'bibles:view', 'presentations:view', 'presentations:create', 'presentations:edit',
        'images:view', 'images:create', 'videos:view', 'audio:view', 'youtube:view',
        'events:view', 'events:create', 'events:edit', 'ministries:view', 'ministries:edit',
        'stage:view',
      ],
    },
    {
      slug: 'operador_audiovisual',
      name: 'Operador audiovisual',
      desc: 'Opera proyección, Transmisión OBS, Pantalla de Tarima, mensajes a tarima y doble reproductor de audio.',
      grants: [
        'dashboard:view',
        'songs:view', 'songs:create', 'songs:edit', 'songs:operate',
        'bibles:view', 'bibles:operate',
        'presentations:view', 'presentations:create', 'presentations:edit', 'presentations:operate',
        'images:view', 'images:create', 'images:operate',
        'videos:view', 'videos:create', 'videos:operate',
        'audio:view', 'audio:create', 'audio:operate',
        'youtube:view', 'youtube:create', 'youtube:operate',
        'drive:view', 'drive:operate',
        'events:view', 'events:operate',
        'projection:view', 'projection:operate',
        'obs:view', 'obs:edit', 'obs:operate',
        'stage:view', 'stage:operate',
        'sync:view', 'sync:operate',
      ],
    },
    {
      slug: 'colaborador',
      name: 'Colaborador',
      desc: 'Prepara letras, diapositivas y consulta servicios sin alterar configuraciones en vivo.',
      grants: [
        'dashboard:view', 'songs:view', 'songs:create',
        'bibles:view', 'presentations:view', 'presentations:create',
        'images:view', 'events:view', 'ministries:view', 'stage:view',
      ],
    },
  ];

  const roles: StandaloneDbState['roles'] = [];
  const rolePermissions: StandaloneDbState['rolePermissions'] = [];
  for (const r of rolesSpec) {
    const rid = uuid();
    roles.push({ id: rid, slug: r.slug, name: r.name, description: r.desc, is_system: 1, created_at: ts, updated_at: ts });
    for (const g of r.grants) {
      const pid = permMap.get(g);
      if (pid) rolePermissions.push({ id: uuid(), role_id: rid, permission_id: pid, deleted_at: null });
    }
  }

  const minWorshipId = uuid();
  const minMediaId = uuid();
  const minYouthId = uuid();
  const minPastoralId = uuid();
  const ministries: StandaloneDbState['ministries'] = [
    { id: minWorshipId, name: 'Alabanza y Adoración', description: 'Músicos, voces y dirección musical de Casa de Campeones.', color_hex: '#F59E0B', created_at: ts, updated_at: ts },
    { id: minMediaId, name: 'Producción Audiovisual', description: 'Proyección, transmisión OBS, iluminación, cámaras y sonido.', color_hex: '#06B6D4', created_at: ts, updated_at: ts },
    { id: minYouthId, name: 'Jóvenes Casa de Campeones', description: 'Reuniones juveniles, discipulado y eventos especiales.', color_hex: '#10B981', created_at: ts, updated_at: ts },
    { id: minPastoralId, name: 'Ministerio Pastoral', description: 'Predicación, consejería y dirección espiritual de la iglesia.', color_hex: '#8B5CF6', created_at: ts, updated_at: ts },
  ];

  const bgWorship = '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif';
  const bgCyan = '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__1__e4f6adaf.jfif';
  const bgScripture = '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__2__c2145bbb.jfif';
  const bgWelcome = '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif';
  const bgPrayer = '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__3__7f1715bc.jfif';

  const mediaAssets: StandaloneDbState['mediaAssets'] = [
    { id: 'media_bg_cielo_lago_nocturno', title: 'Cielo Nocturno y Lago', media_type: 'image', source_type: 'local', url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif', mime_type: 'image/jpeg', file_size: 0, duration_sec: 0, category: 'fondos', tags: 'noche,lago,montanas,adoracion,cielo', drive_file_id: '', youtube_id: '', offline_cached: 1, created_at: ts, updated_at: ts },
    { id: 'media_bg_via_lactea_montanas', title: 'Vía Láctea en las Montañas', media_type: 'image', source_type: 'local', url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__1__e4f6adaf.jfif', mime_type: 'image/jpeg', file_size: 0, duration_sec: 0, category: 'fondos', tags: 'estrellas,via lactea,montanas,adoracion', drive_file_id: '', youtube_id: '', offline_cached: 1, created_at: ts, updated_at: ts },
    { id: 'media_bg_oceano_amanecer', title: 'Océano al Amanecer', media_type: 'image', source_type: 'local', url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__2__c2145bbb.jfif', mime_type: 'image/jpeg', file_size: 0, duration_sec: 0, category: 'oracion', tags: 'oceano,amanecer,oracion,calma', drive_file_id: '', youtube_id: '', offline_cached: 1, created_at: ts, updated_at: ts },
    { id: 'media_bg_destellos_dorados_bokeh', title: 'Destellos Dorados Bokeh', media_type: 'image', source_type: 'local', url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__3__7f1715bc.jfif', mime_type: 'image/jpeg', file_size: 0, duration_sec: 0, category: 'fondos', tags: 'bokeh,dorado,azul,adoracion', drive_file_id: '', youtube_id: '', offline_cached: 1, created_at: ts, updated_at: ts },
    { id: uuid(), title: 'Video Bumper — Bienvenidos a Casa de Campeones', media_type: 'youtube', source_type: 'youtube', url: 'https://www.youtube.com/watch?v=jfKfPfyJRdk', mime_type: 'video/youtube', file_size: 0, duration_sec: 180, category: 'bienvenida', tags: 'youtube,bumper,intro', drive_file_id: '', youtube_id: 'jfKfPfyJRdk', offline_cached: 1, created_at: ts, updated_at: ts },
  ];

  const rawPlaylists = [
    {
      name: 'Música Ambiental — Pre-Servicio',
      category: 'ambiental',
      description: 'Pads cálidos y atmósferas instrumentales para recepción de la congregación.',
      items: [
        { id: uuid(), title: 'Atmósfera del Santuario (Pad Cálido)', artist: 'CDC Instrumental', category: 'ambiental', url: '', durationSec: 360, synthPreset: 'warm-pad' },
        { id: uuid(), title: 'Brisa de Mañana (Piano Suave)', artist: 'CDC Instrumental', category: 'ambiental', url: '', durationSec: 285, synthPreset: 'soft-piano' },
      ],
    },
    {
      name: 'Música de Bienvenida',
      category: 'bienvenida',
      description: 'Fondos alegres y acogedores para el saludo inicial y anuncios.',
      items: [
        { id: uuid(), title: 'Casa de Campeones — Apertura', artist: 'CDC Worship Band', category: 'bienvenida', url: '', durationSec: 240, synthPreset: 'strings-amber' },
      ],
    },
    {
      name: 'Música de Oración y Ministración',
      category: 'oracion',
      description: 'Progresiones armónicas contemplativas para tiempos de altar y oración.',
      items: [
        { id: uuid(), title: 'Presencia Eterna (Ministración en Sol)', artist: 'CDC Instrumental', category: 'oracion', url: '', durationSec: 420, synthPreset: 'deep-worship' },
        { id: uuid(), title: 'Quietud en Tu Altar', artist: 'CDC Instrumental', category: 'oracion', url: '', durationSec: 390, synthPreset: 'warm-pad' },
      ],
    },
    {
      name: 'Música de Transición',
      category: 'transicion',
      description: 'Cortinas musicales para cambios de bloque, ofrendas y testimonios.',
      items: [
        { id: uuid(), title: 'Puente Instrumental — Transición', artist: 'CDC Media Studio', category: 'transicion', url: '', durationSec: 180, synthPreset: 'soft-piano' },
      ],
    },
  ];
  const audioPlaylists = rawPlaylists.map((p) => ({
    id: uuid(),
    name: p.name,
    category: p.category,
    description: p.description,
    items: p.items,
    items_json: JSON.stringify(p.items),
    created_at: ts,
    updated_at: ts,
  }));

  const songsSeed = [
    {
      title: 'Tu Fidelidad',
      author: 'Marcos Witt',
      key: 'D',
      bpm: 68,
      category: 'Adoración',
      bg: bgWorship,
      sections: [
        { type: 'verso', label: 'Verso 1', chords: 'D          Bm7        Em7\nTu fidelidad es grande\nA7                  D\nTu fidelidad incomparable es', lyrics: 'Tu fidelidad es grande\nTu fidelidad incomparable es' },
        { type: 'coro', label: 'Coro', chords: 'Bm7                Em7\nNadie como Tú, bendito Dios\nA7                  D\nGrande es Tu fidelidad', lyrics: 'Nadie como Tú, bendito Dios\nGrande es Tu fidelidad' },
        { type: 'puente', label: 'Final / Repetición', chords: 'G       A/G       F#m7   Bm7\nGrande es Tu fidelidad\nEm7     A7        D\nPor siempre Te alabaré', lyrics: 'Grande es Tu fidelidad\nPor siempre Te alabaré' },
      ],
    },
    {
      title: 'Aquí Estás (Way Maker)',
      author: 'Sinach / Versión Español',
      key: 'E',
      bpm: 68,
      category: 'Adoración',
      bg: bgCyan,
      sections: [
        { type: 'verso', label: 'Verso 1', chords: 'A               E\nAquí estás, Te vemos mover\nB                 C#m\nTe adoraré, Te adoraré', lyrics: 'Aquí estás, Te vemos mover\nTe adoraré, Te adoraré\nAquí estás, obrando en mí\nTe adoraré, Te adoraré' },
        { type: 'coro', label: 'Coro', chords: 'A                    E\nMilagroso, abres camino\nB                    C#m\nCumples promesas, luz en tinieblas', lyrics: 'Milagroso, abres camino\nCumples promesas, luz en tinieblas\nMi Dios, así eres Tú' },
        { type: 'puente', label: 'Puente', chords: 'A                 E\nAunque no pueda ver, estás obrando\nB                 C#m\nAunque no pueda ver, estás obrando', lyrics: 'Aunque no pueda ver, estás obrando\nAunque no pueda ver, estás obrando\nSiempre estás, siempre estás obrando' },
      ],
    },
    {
      title: 'Cuán Grande Es Él',
      author: 'Himno Clásico / En Espíritu y en Verdad',
      key: 'G',
      bpm: 72,
      category: 'Himno',
      bg: bgWorship,
      sections: [
        { type: 'verso', label: 'Verso 1', chords: 'G                    C\nSeñor mi Dios, al contemplar los cielos\nG        D           G\nEl firmamento y las estrellas mil', lyrics: 'Señor mi Dios, al contemplar los cielos\nEl firmamento y las estrellas mil\nAl oír Tu voz en los potentes truenos\nY ver brillar el sol en su cenit' },
        { type: 'coro', label: 'Coro', chords: 'G          C        G\nMi corazón entona la canción\nD                  G\nCuán grande es Él, cuán grande es Él', lyrics: 'Mi corazón entona la canción\nCuán grande es Él, cuán grande es Él\nMi corazón entona la canción\nCuán grande es Él, cuán grande es Él' },
      ],
    },
    {
      title: 'Digno Es El Señor',
      author: 'Danilo Montero',
      key: 'G',
      bpm: 74,
      category: 'Adoración',
      bg: bgPrayer,
      sections: [
        { type: 'verso', label: 'Verso 1', chords: 'G         C/G        G\nGracias por la cruz, oh Dios\nG         D/F#       Em7\nEl precio que pagaste por mí', lyrics: 'Gracias por la cruz, oh Dios\nEl precio que pagaste por mí\nLlevando mi pecado allí\nSublime amor, Tu gracia me salvó' },
        { type: 'coro', label: 'Coro', chords: 'G          D/F#      Em7\nDigno es el Señor\nC          G/B       D\nEn Su trono está', lyrics: 'Digno es el Señor\nEn Su trono está\nHoy Te coronamos Rey\nY reinas con poder' },
      ],
    },
  ];

  const songs: StandaloneDbState['songs'] = songsSeed.map((s) => {
    const sid = uuid();
    return {
      id: sid,
      title: s.title,
      author: s.author,
      musical_key: s.key,
      bpm: s.bpm,
      category: s.category,
      background_url: s.bg,
      version: 1,
      created_at: ts,
      updated_at: ts,
      sections: s.sections.map((sec, idx) => ({
        id: uuid(),
        song_id: sid,
        section_type: sec.type,
        label: sec.label,
        lyrics: sec.lyrics,
        chords: sec.chords,
        sort_order: idx,
      })),
    };
  });

  const bibleVersions = BIBLE_VERSIONS_CATALOG.map((v) => ({
    id: uuid(),
    code: v.code,
    name: v.name,
    language: v.language,
  }));
  const bibleBooks: StandaloneDbState['bibleBooks'] = [];
  const bookLookupByVersion = new Map<string, Map<string, string>>();
  for (const ver of bibleVersions) {
    const m = new Map<string, string>();
    for (const b of CANONICAL_BIBLE_BOOKS) {
      const bid = uuid();
      m.set(b.name, bid);
      bibleBooks.push({
        id: bid,
        version_id: ver.id,
        name: b.name,
        short_name: b.short,
        testament: b.testament,
        book_order: b.order,
        chapters_count: b.chapters,
      });
    }
    bookLookupByVersion.set(ver.code, m);
  }

  const versesSeed: Array<{ book: string; ch: number; v: number; RVR1960: string; NVI: string; DHH: string; NTV: string }> = [
    { book: 'Génesis', ch: 1, v: 1, RVR1960: 'En el principio creó Dios los cielos y la tierra.', NVI: 'Dios, en el principio, creó los cielos y la tierra.', DHH: 'En el comienzo de todo, Dios creó el cielo y la tierra.', NTV: 'En el principio, Dios creó los cielos y la tierra.' },
    { book: 'Salmos', ch: 23, v: 1, RVR1960: 'Jehová es mi pastor; nada me faltará.', NVI: 'El Señor es mi pastor, nada me falta;', DHH: 'El Señor es mi pastor; nada me falta.', NTV: 'El Señor es mi pastor; tengo todo lo que necesito.' },
    { book: 'Salmos', ch: 23, v: 2, RVR1960: 'En lugares de delicados pastos me hará descansar; junto a aguas de reposo me pastoreará.', NVI: 'en verdes pastos me hace descansar. Junto a tranquilas aguas me conduce;', DHH: 'En verdes praderas me hace descansar, a las aguas tranquilas me conduce,', NTV: 'En verdes prados me deja descansar; me conduce junto a arroyos tranquilos.' },
    { book: 'Salmos', ch: 91, v: 1, RVR1960: 'El que habita al abrigo del Altísimo morará bajo la sombra del Omnipotente.', NVI: 'El que habita al abrigo del Altísimo se acoge a la sombra del Todopoderoso.', DHH: 'El que vive bajo la sombra protectora del Altísimo y Todopoderoso,', NTV: 'Los que viven al amparo del Altísimo encontrarán descanso a la sombra del Todopoderoso.' },
    { book: 'Proverbios', ch: 3, v: 5, RVR1960: 'Fíate de Jehová de todo tu corazón, y no te apoyes en tu propia prudencia.', NVI: 'Confía en el Señor de todo corazón, y no en tu propia inteligencia.', DHH: 'Confía de todo corazón en el Señor y no en tu propia inteligencia.', NTV: 'Confía en el Señor con todo tu corazón; no dependas de tu propio entendimiento.' },
    { book: 'Isaías', ch: 41, v: 10, RVR1960: 'No temas, porque yo estoy contigo; no desmayes, porque yo soy tu Dios que te esfuerzo; siempre te ayudaré, siempre te sustentaré con la diestra de mi justicia.', NVI: 'Así que no temas, porque yo estoy contigo; no te angusties, porque yo soy tu Dios. Te fortaleceré y te ayudaré; te sostendré con mi diestra victoriosa.', DHH: 'No tengas miedo, pues yo estoy contigo; no temas, pues yo soy tu Dios. Yo te doy fuerzas, yo te ayudo, yo te sostengo con mi mano victoriosa.', NTV: 'No tengas miedo, porque yo estoy contigo; no te desalientes, porque yo soy tu Dios. Te daré fuerzas y te ayudaré; te sostendré con mi mano derecha victoriosa.' },
    { book: 'Juan', ch: 3, v: 16, RVR1960: 'Porque de tal manera amó Dios al mundo, que ha dado a su Hijo unigénito, para que todo aquel que en él cree, no se pierda, mas tenga vida eterna.', NVI: '»Porque tanto amó Dios al mundo que dio a su Hijo unigénito, para que todo el que cree en él no se pierda, sino que tenga vida eterna.', DHH: 'Pues Dios amó tanto al mundo, que dio a su Hijo único, para que todo aquel que cree en él no muera, sino que tenga vida eterna.', NTV: '»Pues Dios amó tanto al mundo que dio a su único Hijo, para que todo el que crea en él no se pierda, sino que tenga vida eterna.' },
    { book: 'Juan', ch: 14, v: 6, RVR1960: 'Jesús le dijo: Yo soy el camino, y la verdad, y la vida; nadie viene al Padre, sino por mí.', NVI: '—Yo soy el camino, la verdad y la vida —le contestó Jesús—. Nadie llega al Padre sino por mí.', DHH: 'Jesús le contestó: —Yo soy el camino, la verdad y la vida. Solamente por mí se puede llegar al Padre.', NTV: 'Jesús le contestó: —Yo soy el camino, la verdad y la vida; nadie puede ir al Padre si no es por medio de mí.' },
    { book: 'Romanos', ch: 8, v: 28, RVR1960: 'Y sabemos que a los que aman a Dios, todas las cosas les ayudan a bien, esto es, a los que conforme a su propósito son llamados.', NVI: 'Ahora bien, sabemos que Dios dispone todas las cosas para el bien de quienes lo aman, los que han sido llamados de acuerdo con su propósito.', DHH: 'Sabemos que Dios dispone todas las cosas para el bien de quienes lo aman, a los cuales él ha llamado de acuerdo con su propósito.', NTV: 'Y sabemos que Dios hace que todas las cosas cooperen para el bien de quienes lo aman y son llamados según el propósito que él tiene para ellos.' },
    { book: 'Romanos', ch: 8, v: 37, RVR1960: 'Antes, en todas estas cosas somos más que vencedores por medio de aquel que nos amó.', NVI: 'Sin embargo, en todo esto somos más que vencedores por medio de aquel que nos amó.', DHH: 'Pero en todo esto salimos más que vencedores por medio de aquel que nos amó.', NTV: 'Claro que no, a pesar de todas estas cosas, nuestra victoria es absoluta por medio de Cristo, quien nos amó.' },
    { book: 'Filipenses', ch: 4, v: 13, RVR1960: 'Todo lo puedo en Cristo que me fortalece.', NVI: 'Todo lo puedo en Cristo que me fortalece.', DHH: 'A todo puedo hacerle frente, pues Cristo es quien me sostiene.', NTV: 'Pues todo lo puedo hacer por medio de Cristo, quien me da las fuerzas.' },
    { book: 'Hebreos', ch: 11, v: 1, RVR1960: 'Es, pues, la fe la certeza de lo que se espera, la convicción de lo que no se ve.', NVI: 'Ahora bien, la fe es la garantía de lo que se espera, la certeza de lo que no se ve.', DHH: 'Tener fe es tener la plena seguridad de recibir lo que se espera; es estar convencidos de la realidad de cosas que no vemos.', NTV: 'La fe demuestra la realidad de lo que esperamos; es la evidencia de las cosas que no podemos ver.' },
  ];
  const bibleVerses: StandaloneDbState['bibleVerses'] = [];
  for (const row of versesSeed) {
    for (const ver of bibleVersions) {
      const bookId = bookLookupByVersion.get(ver.code)?.get(row.book);
      const text = (row as any)[ver.code] || row.RVR1960;
      if (bookId && text) {
        bibleVerses.push({ id: uuid(), version_id: ver.id, book_id: bookId, chapter: row.ch, verse: row.v, text, version: 1, created_at: ts, updated_at: ts });
      }
    }
  }

  const presId = uuid();
  const presentations: StandaloneDbState['presentations'] = [
    {
      id: presId,
      title: 'Bienvenida & Anuncios — Casa de Campeones',
      description: 'Diapositivas institucionales de bienvenida, visión y próximos eventos.',
      aspect_ratio: '16:9',
      ministry_id: minMediaId,
      version: 1,
      created_at: ts,
      updated_at: ts,
      slides: [
        { id: uuid(), presentation_id: presId, title: 'Bienvenidos a Casa de Campeones', body: 'Nos alegra recibirte hoy en la casa de Dios.\nPrepara tu corazón para adorar.', notes: 'Proyectar 10 minutos antes del inicio.', background_url: bgWelcome, layout_type: 'center', render_mode: 'text', slide_image_url: '', canvas_json: '', sort_order: 0 },
        { id: uuid(), presentation_id: presId, title: 'Serie Dominical: Más Que Vencedores', body: 'Romanos 8:37 · En todo esto somos más que vencedores por medio de aquel que nos amó.', notes: 'Paso al bloque de predicación.', background_url: bgScripture, layout_type: 'center', render_mode: 'text', slide_image_url: '', canvas_json: '', sort_order: 1 },
        { id: uuid(), presentation_id: presId, title: 'Grupos de Conexión Semanales', body: 'Miércoles 7:30 PM · Inscríbete en el punto de información al finalizar el culto.', notes: 'Mostrar durante anuncios finales.', background_url: bgCyan, layout_type: 'center', render_mode: 'text', slide_image_url: '', canvas_json: '', sort_order: 2 },
      ],
    },
  ];

  const evId = uuid();
  const events: StandaloneDbState['events'] = [
    {
      id: evId,
      name: 'Culto Dominical — Casa de Campeones',
      event_date: new Date().toISOString().slice(0, 10),
      event_time: '10:00',
      ministry_id: minWorshipId,
      responsible_user_id: null,
      status: 'approved',
      notes: 'Servicio general con proyección, OBS y Pantalla de Tarima.',
      version: 1,
      created_at: ts,
      updated_at: ts,
      items: [
        { id: uuid(), event_id: evId, item_type: 'presentation', reference_id: presId, title: 'Bienvenida & Anuncios — Casa de Campeones', subtitle: 'Presentación · 3 diapositivas', payload_json: '{}', sort_order: 0, duration_sec: 300 },
        { id: uuid(), event_id: evId, item_type: 'song', reference_id: songs[0].id, title: 'Tu Fidelidad', subtitle: 'Adoración · Tonalidad D · 68 BPM', payload_json: '{}', sort_order: 1, duration_sec: 300 },
        { id: uuid(), event_id: evId, item_type: 'song', reference_id: songs[1].id, title: 'Aquí Estás (Way Maker)', subtitle: 'Adoración · Tonalidad E · 68 BPM', payload_json: '{}', sort_order: 2, duration_sec: 360 },
        { id: uuid(), event_id: evId, item_type: 'bible', reference_id: '', title: 'Romanos 8:37 (RVR1960)', subtitle: 'Lectura Bíblica Central', payload_json: JSON.stringify({ versionCode: 'RVR1960', bookName: 'Romanos', chapter: 8, verse: 37 }), sort_order: 3, duration_sec: 180 },
        { id: uuid(), event_id: evId, item_type: 'song', reference_id: songs[3].id, title: 'Digno Es El Señor', subtitle: 'Ministración · Tonalidad G · 74 BPM', payload_json: '{}', sort_order: 4, duration_sec: 300 },
      ],
      members: [],
    },
  ];

  const obsTemplates: StandaloneDbState['obsTemplates'] = [
    {
      id: uuid(),
      name: 'Subtítulo Inferior Cinematográfico',
      is_default: 1,
      created_at: ts,
      updated_at: ts,
      style_json: JSON.stringify({
        position: 'lower-third',
        fontFamily: 'Outfit',
        fontSize: 34,
        textColor: '#F8FAFC',
        accentColor: '#06B6D4',
        bgOpacity: 0.72,
        bgColor: '#0B0F17',
        textShadow: true,
        animation: 'slide-up',
        showReference: true,
      }),
    },
    {
      id: uuid(),
      name: 'Centro Broadcast Limpio',
      is_default: 0,
      created_at: ts,
      updated_at: ts,
      style_json: JSON.stringify({
        position: 'center',
        fontFamily: 'Outfit',
        fontSize: 44,
        textColor: '#FFFFFF',
        accentColor: '#F59E0B',
        bgOpacity: 0.45,
        bgColor: '#0B0F17',
        textShadow: true,
        animation: 'fade',
        showReference: true,
      }),
    },
  ];

  const stageLayouts: StandaloneDbState['stageLayouts'] = [
    { id: uuid(), profile_key: 'pastor', name: 'Perfil Pastor', config_json: JSON.stringify({ showClock: true, showTimers: true, showNextItem: true, showChords: false, largeScripture: true }) },
    { id: uuid(), profile_key: 'musicos', name: 'Perfil Músicos', config_json: JSON.stringify({ showClock: true, showTimers: true, showNextStanza: true, showChords: true, largeScripture: false }) },
    { id: uuid(), profile_key: 'produccion', name: 'Perfil Producción', config_json: JSON.stringify({ showClock: true, showTimers: true, showNextItem: true, showMessages: true, showChords: false }) },
  ];

  const audioOutputs: StandaloneDbState['audioOutputs'] = [
    { id: uuid(), device_id: 'default', label: 'Salida Principal del Sistema (WebAudio)', platform: 'Navegador / WebAudio', is_default: 1, assigned_deck: 'primary' },
    { id: uuid(), device_id: 'aux-bus', label: 'Consola Auxiliar — Música Secundaria (Canal B)', platform: 'Audio Bus', is_default: 0, assigned_deck: 'secondary' },
  ];

  const settings: StandaloneDbState['settings'] = {
    church_name: { value: 'Casa de Campeones', is_secret: false, description: 'Nombre oficial de la congregación', updated_at: ts },
    ui_theme: { value: 'original', is_secret: false, description: 'Apariencia global de la interfaz', updated_at: ts },
    require_screen_token: { value: 'false', is_secret: false, description: 'Exigir clave de acceso para /obs/lyrics y /stage', updated_at: ts },
    screen_access_token: { value: uuid().replace(/-/g, '').slice(0, 16), is_secret: true, description: 'Clave protegida para pantallas OBS y Tarima', updated_at: ts },
    cloud_sync_url: { value: '', is_secret: false, description: 'Endpoint remoto opcional', updated_at: ts },
    custom_backgrounds_v1: { value: 'seeded', is_secret: false, description: 'Fondos personalizados CDC incluidos', updated_at: ts },
    cleanup_legacy_backdrops_v1: { value: 'done', is_secret: false, description: 'Fondos anteriores eliminados', updated_at: ts },
  };

  return {
    roles,
    permissions,
    rolePermissions,
    users: [],
    userRoles: [],
    ministries,
    ministryMembers: [],
    songs,
    bibleVersions,
    bibleBooks,
    bibleVerses,
    bibleFetchedChapters: [],
    presentations,
    mediaAssets,
    events,
    obsTemplates,
    stageLayouts,
    audioPlaylists,
    audioOutputs,
    driveConnections: [],
    syncQueue: [],
    auditLogs: [],
    settings,
  };
}

let dbCache: StandaloneDbState | null = null;
let dbLoadPromise: Promise<StandaloneDbState> | null = null;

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

async function loadDb(): Promise<StandaloneDbState> {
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
        if (!existing.settings?.custom_backgrounds_v1) {
          const ts = nowIso();
          const presets: StandaloneDbState['mediaAssets'] = [
            { id: 'media_bg_cielo_lago_nocturno', title: 'Cielo Nocturno y Lago', media_type: 'image', source_type: 'local', url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif', mime_type: 'image/jpeg', file_size: 0, duration_sec: 0, category: 'fondos', tags: 'noche,lago,montanas,adoracion,cielo', drive_file_id: '', youtube_id: '', offline_cached: 1, created_at: ts, updated_at: ts },
            { id: 'media_bg_via_lactea_montanas', title: 'Vía Láctea en las Montañas', media_type: 'image', source_type: 'local', url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__1__e4f6adaf.jfif', mime_type: 'image/jpeg', file_size: 0, duration_sec: 0, category: 'fondos', tags: 'estrellas,via lactea,montanas,adoracion', drive_file_id: '', youtube_id: '', offline_cached: 1, created_at: ts, updated_at: ts },
            { id: 'media_bg_oceano_amanecer', title: 'Océano al Amanecer', media_type: 'image', source_type: 'local', url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__2__c2145bbb.jfif', mime_type: 'image/jpeg', file_size: 0, duration_sec: 0, category: 'oracion', tags: 'oceano,amanecer,oracion,calma', drive_file_id: '', youtube_id: '', offline_cached: 1, created_at: ts, updated_at: ts },
            { id: 'media_bg_destellos_dorados_bokeh', title: 'Destellos Dorados Bokeh', media_type: 'image', source_type: 'local', url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__3__7f1715bc.jfif', mime_type: 'image/jpeg', file_size: 0, duration_sec: 0, category: 'fondos', tags: 'bokeh,dorado,azul,adoracion', drive_file_id: '', youtube_id: '', offline_cached: 1, created_at: ts, updated_at: ts },
          ];
          const existingUrls = new Set((existing.mediaAssets || []).map((m) => m.url));
          const toAdd = presets.filter((p) => !existingUrls.has(p.url));
          existing.mediaAssets = [...toAdd, ...(existing.mediaAssets || [])];
          existing.settings = {
            ...(existing.settings || {}),
            custom_backgrounds_v1: { value: 'seeded', is_secret: false, description: 'Fondos personalizados CDC incluidos', updated_at: ts },
          };
          await saveDb(existing);
        }
        if (!existing.settings?.cleanup_legacy_backdrops_v1) {
          const ts = nowIso();
          const legacyMap: Record<string, string> = {
            '/src/assets/images/worship_golden_rays_1795892933164.jpg': '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif',
            '/src/assets/images/worship_warm_gold_1795892933688.jpg': '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__3__7f1715bc.jfif',
            '/src/assets/images/sanctuary_deep_cyan_1795892933091.jpg': '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__1__e4f6adaf.jfif',
            '/src/assets/images/scripture_dark_stone_1795892933441.jpg': '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__2__c2145bbb.jfif',
            '/src/assets/images/church_welcome_stage_1795892934113.jpg': '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif',
            '/src/assets/images/prayer_ambient_bokeh_1795892934435.jpg': '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__3__7f1715bc.jfif',
            '/src/assets/images/sermon_royal_blue_1795892933267.jpg': '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__1__e4f6adaf.jfif',
          };
          existing.mediaAssets = (existing.mediaAssets || []).filter((m) => !legacyMap[m.url]);
          existing.songs = (existing.songs || []).map((s) =>
            legacyMap[s.background_url] ? { ...s, background_url: legacyMap[s.background_url], updated_at: ts } : s
          );
          existing.presentations = (existing.presentations || []).map((p) => ({
            ...p,
            slides: (p.slides || []).map((sl) =>
              legacyMap[sl.background_url] ? { ...sl, background_url: legacyMap[sl.background_url] } : sl
            ),
          }));
          existing.settings = {
            ...(existing.settings || {}),
            cleanup_legacy_backdrops_v1: { value: 'done', is_secret: false, description: 'Fondos anteriores eliminados', updated_at: ts },
          };
          await saveDb(existing);
        }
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

async function saveDb(next: StandaloneDbState): Promise<void> {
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

async function hashPasswordWeb(password: string, existingSaltHex?: string): Promise<string> {
  const enc = new TextEncoder();
  const saltBytes = existingSaltHex
    ? new Uint8Array(existingSaltHex.match(/.{1,2}/g)!.map((b) => parseInt(b, 16)))
    : crypto.getRandomValues(new Uint8Array(16));
  const saltHex = Array.from(saltBytes).map((b) => b.toString(16).padStart(2, '0')).join('');

  if (crypto.subtle) {
    const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: saltBytes, iterations: 60000, hash: 'SHA-256' },
      keyMaterial,
      256
    );
    const derivedHex = Array.from(new Uint8Array(bits)).map((b) => b.toString(16).padStart(2, '0')).join('');
    return `pbkdf2$${saltHex}$${derivedHex}`;
  }

  return `plain$${saltHex}$${btoa(unescape(encodeURIComponent(password)))}`;
}

async function verifyPasswordWeb(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 3) return false;
  const computed = await hashPasswordWeb(password, parts[1]);
  return computed === stored;
}

function buildUserSessionInfo(db: StandaloneDbState, userId: string): UserSessionInfo | null {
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

function hasPerm(user: UserSessionInfo, mod: AppModule, action: PermissionAction): boolean {
  if (user.roles.some((r) => r.slug === 'admin_total')) return true;
  return Boolean(user.permissions[mod]?.includes(action));
}

function issueSessionToken(userId: string): string {
  const token = `cdc_web_${uuid()}`;
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token, userId }));
  } catch {
    // ignore
  }
  return token;
}

function resolveUserFromHeaders(db: StandaloneDbState, headers?: HeadersInit): UserSessionInfo | null {
  const h = new Headers(headers || {});
  const auth = h.get('Authorization') || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (!bearer) return null;
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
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

function addAudit(db: StandaloneDbState, user: UserSessionInfo | null, action: string, entityType: string, entityId = '', details: Record<string, unknown> = {}) {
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

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
    reader.readAsDataURL(file);
  });
}

// ============================================================================
// REAL-TIME BROADCAST ENGINE (BroadcastChannel + localStorage across tabs)
// ============================================================================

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

function createDefaultLiveState(db?: StandaloneDbState): LiveBroadcastState {
  const ts = nowIso();
  const firstPlaylist = db?.audioPlaylists[0];
  let obsStyle = DEFAULT_OBS_STYLE;
  if (db?.obsTemplates[0]) {
    try {
      obsStyle = { ...DEFAULT_OBS_STYLE, ...JSON.parse(db.obsTemplates[0].style_json) };
    } catch {
      obsStyle = DEFAULT_OBS_STYLE;
    }
  }

  const makeDeck = (deck: 'primary' | 'secondary'): AudioDeckState => ({
    deck,
    status: 'stopped',
    currentTrack: deck === 'secondary' ? firstPlaylist?.items?.[0] || null : null,
    playlistId: deck === 'secondary' ? firstPlaylist?.id || null : null,
    playlistName: deck === 'secondary' ? firstPlaylist?.name || '' : '',
    volume: deck === 'primary' ? 85 : 60,
    muted: false,
    loop: deck === 'secondary',
    continuous: deck === 'secondary',
    fadeMs: deck === 'primary' ? 800 : 1500,
    outputDeviceId: 'default',
    outputDeviceLabel: 'Salida Principal del Sistema (WebAudio)',
    positionSec: 0,
    queue: deck === 'secondary' ? firstPlaylist?.items || [] : [],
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
    uiTheme: (db?.settings.ui_theme?.value as UiTheme) || 'original',
    projection: defaultProjection,
    obs: {
      visible: true,
      templateId: db?.obsTemplates[0]?.id || '',
      templateName: db?.obsTemplates[0]?.name || 'Subtítulo Inferior Cinematográfico',
      style: obsStyle,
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

let cachedLiveState: LiveBroadcastState | null = null;
let sharedChannel: BroadcastChannel | null = null;
const localListeners = new Set<(state: LiveBroadcastState) => void>();
const presenceByWindow = new Map<string, { surface: string; seenAt: number }>();

function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!sharedChannel) {
    sharedChannel = new BroadcastChannel(LIVE_CHANNEL_NAME);
  }
  return sharedChannel;
}

export function getStandaloneLiveState(): LiveBroadcastState {
  if (cachedLiveState) return cachedLiveState;
  try {
    const raw = localStorage.getItem(LIVE_STORAGE_KEY);
    if (raw) {
      cachedLiveState = JSON.parse(raw) as LiveBroadcastState;
      return cachedLiveState;
    }
  } catch {
    // ignore
  }
  cachedLiveState = createDefaultLiveState(dbCache || undefined);
  return cachedLiveState;
}

function persistAndBroadcastLiveState(next: LiveBroadcastState, notifyRemote = true): void {
  cachedLiveState = next;
  try {
    localStorage.setItem(LIVE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  localListeners.forEach((cb) => cb(next));
  if (notifyRemote) {
    try {
      getChannel()?.postMessage({ type: 'state:sync', payload: next });
    } catch {
      // ignore
    }
  }
}

export async function dispatchStandaloneLiveEvent(event: string, payload: any): Promise<void> {
  const prev = getStandaloneLiveState();
  const ts = nowIso();
  let next: LiveBroadcastState = prev;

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
      senderName: 'Consola',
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
      timers = timers.map((t) => (t.id === payload?.id ? { ...t, running: true, startedAt: ts, updatedAt: ts } : t));
    } else if (act === 'pause') {
      timers = timers.map((t) => (t.id === payload?.id ? { ...t, running: false, updatedAt: ts } : t));
    } else if (act === 'reset') {
      timers = timers.map((t) =>
        t.id === payload?.id
          ? { ...t, running: false, remainingSec: t.mode === 'countup' ? 0 : t.durationSec, updatedAt: ts }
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

  persistAndBroadcastLiveState(next, true);
}

export function subscribeStandaloneLive(
  surface: 'operator' | 'projection' | 'obs' | 'stage' | 'audio',
  screenKey: string,
  onState: (state: LiveBroadcastState) => void,
  onAuthError: (msg: string | null) => void
): () => void {
  const windowId = uuid();
  let stopped = false;

  const checkScreenAuth = async () => {
    const db = await loadDb();
    if (stopped) return true;
    const requireToken = db.settings.require_screen_token?.value === 'true';
    const expected = db.settings.screen_access_token?.value || '';
    if ((surface === 'obs' || surface === 'stage' || surface === 'projection') && requireToken) {
      if (!expected || screenKey.trim() !== expected) {
        onAuthError('Ingresa la clave de acceso de pantalla configurada en Ajustes.');
        return false;
      }
    }
    onAuthError(null);
    return true;
  };

  const recalcPresence = () => {
    const cutoff = Date.now() - 12000;
    const counts = { operator: 0, projection: 0, obs: 0, stage: 0, audio: 0 };
    for (const [id, info] of presenceByWindow.entries()) {
      if (info.seenAt < cutoff) {
        presenceByWindow.delete(id);
      } else if (info.surface in counts) {
        (counts as any)[info.surface] += 1;
      }
    }
    const cur = getStandaloneLiveState();
    if (
      cur.connectedSurfaces.operator !== counts.operator ||
      cur.connectedSurfaces.projection !== counts.projection ||
      cur.connectedSurfaces.obs !== counts.obs ||
      cur.connectedSurfaces.stage !== counts.stage ||
      cur.connectedSurfaces.audio !== counts.audio
    ) {
      const updated = { ...cur, connectedSurfaces: counts };
      cachedLiveState = updated;
      onState(updated);
    }
  };

  const listener = (s: LiveBroadcastState) => {
    if (!stopped) onState(s);
  };
  localListeners.add(listener);

  const ch = getChannel();
  const onChannelMsg = (ev: MessageEvent) => {
    if (stopped) return;
    const data = ev.data;
    if (data?.type === 'state:sync' && data?.payload) {
      cachedLiveState = data.payload as LiveBroadcastState;
      onState(cachedLiveState);
    } else if (data?.type === 'presence:ping' && data?.windowId) {
      presenceByWindow.set(data.windowId, { surface: data.surface, seenAt: Date.now() });
      recalcPresence();
      if (surface === 'operator' && data.replyWanted) {
        ch?.postMessage({ type: 'state:sync', payload: getStandaloneLiveState() });
      }
    }
  };
  ch?.addEventListener('message', onChannelMsg);

  const onStorage = (ev: StorageEvent) => {
    if (stopped || ev.key !== LIVE_STORAGE_KEY || !ev.newValue) return;
    try {
      const parsed = JSON.parse(ev.newValue) as LiveBroadcastState;
      cachedLiveState = parsed;
      onState(parsed);
    } catch {
      // ignore
    }
  };
  window.addEventListener('storage', onStorage);

  checkScreenAuth().then((ok) => {
    if (!ok || stopped) return;
    presenceByWindow.set(windowId, { surface, seenAt: Date.now() });
    const initial = getStandaloneLiveState();
    onState(initial);
    recalcPresence();
    ch?.postMessage({ type: 'presence:ping', windowId, surface, replyWanted: surface !== 'operator' });
  });

  const heartbeat = window.setInterval(() => {
    if (stopped) return;
    presenceByWindow.set(windowId, { surface, seenAt: Date.now() });
    ch?.postMessage({ type: 'presence:ping', windowId, surface, replyWanted: false });
    recalcPresence();

    // Operator tab drives running stage timers
    if (surface === 'operator') {
      const cur = getStandaloneLiveState();
      const hasRunning = cur.stage.timers.some((t) => t.running);
      if (hasRunning) {
        const updatedTimers = cur.stage.timers.map((t) => {
          if (!t.running) return t;
          const nextRemaining = t.mode === 'countup' ? t.remainingSec + 1 : Math.max(0, t.remainingSec - 1);
          const stillRunning = t.mode === 'countup' ? true : nextRemaining > 0;
          return { ...t, remainingSec: nextRemaining, running: stillRunning };
        });
        persistAndBroadcastLiveState({ ...cur, stage: { ...cur.stage, timers: updatedTimers } }, true);
      }
    }
  }, 1000);

  return () => {
    stopped = true;
    window.clearInterval(heartbeat);
    localListeners.delete(listener);
    ch?.removeEventListener('message', onChannelMsg);
    window.removeEventListener('storage', onStorage);
  };
}

// ============================================================================
// CLIENT-SIDE API ROUTER (mirrors server/routes.ts against IndexedDB)
// ============================================================================

export async function handleStandaloneApiRequest<T = any>(url: string, options: RequestInit = {}): Promise<T> {
  const db = await loadDb();
  const method = (options.method || 'GET').toUpperCase();
  const parsedUrl = new URL(url, 'http://localhost');
  const pathname = parsedUrl.pathname;
  const query = parsedUrl.searchParams;
  const user = resolveUserFromHeaders(db, options.headers);

  let jsonBody: any = {};
  if (options.body && typeof options.body === 'string') {
    try {
      jsonBody = JSON.parse(options.body);
    } catch {
      jsonBody = {};
    }
  }

  // ---- HEALTH & AUTH ----
  if (pathname === '/api/health') {
    return { ok: true, mode: 'vercel-standalone', time: nowIso() } as unknown as T;
  }

  if (pathname === '/api/auth/bootstrap-status') {
    return {
      needsBootstrap: db.users.length === 0,
      hasEnvPasscode: false,
      churchName: db.settings.church_name?.value || 'Casa de Campeones',
      uiTheme: (db.settings.ui_theme?.value as UiTheme) || 'original',
      standaloneMode: true,
    } as unknown as T;
  }

  if (pathname === '/api/auth/bootstrap' && method === 'POST') {
    if (db.users.length > 0) throw new ApiError('El sistema ya cuenta con un administrador.', 409);
    const email = String(jsonBody.email || '').trim().toLowerCase();
    const displayName = String(jsonBody.displayName || 'Administrador').trim();
    const password = String(jsonBody.password || '');
    if (!email || password.length < 6) throw new ApiError('Correo válido y contraseña de al menos 6 caracteres.', 400);

    const adminRole = db.roles.find((r) => r.slug === 'admin_total');
    if (!adminRole) throw new ApiError('No se encontró el rol admin_total.', 500);

    const uid = uuid();
    const ts = nowIso();
    db.users.push({
      id: uid,
      email,
      password_hash: await hashPasswordWeb(password),
      display_name: displayName,
      phone: '',
      is_active: 1,
      created_at: ts,
      updated_at: ts,
    });
    db.userRoles.push({ id: uuid(), user_id: uid, role_id: adminRole.id, deleted_at: null });
    const sessionUser = buildUserSessionInfo(db, uid)!;
    addAudit(db, sessionUser, 'BOOTSTRAP_ADMIN', 'Users', uid, { email });
    await saveDb(db);
    return { token: issueSessionToken(uid), user: sessionUser } as unknown as T;
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const email = String(jsonBody.email || '').trim().toLowerCase();
    const password = String(jsonBody.password || '');
    const found = db.users.find((u) => u.email === email && u.is_active === 1);
    if (!found || !(await verifyPasswordWeb(password, found.password_hash))) {
      throw new ApiError('Credenciales inválidas.', 401);
    }
    const sessionUser = buildUserSessionInfo(db, found.id)!;
    addAudit(db, sessionUser, 'LOGIN', 'Users', found.id, { email });
    await saveDb(db);
    return { token: issueSessionToken(found.id), user: sessionUser } as unknown as T;
  }

  if (pathname === '/api/auth/register' && method === 'POST') {
    const email = String(jsonBody.email || '').trim().toLowerCase();
    const displayName = String(jsonBody.displayName || '').trim() || email.split('@')[0];
    const password = String(jsonBody.password || '');
    if (!email || password.length < 6) throw new ApiError('Datos inválidos para registro.', 400);
    if (db.users.some((u) => u.email === email)) throw new ApiError('Este correo ya está registrado.', 409);

    const role = db.roles.find((r) => r.slug === 'colaborador') || db.roles[0];
    const uid = uuid();
    const ts = nowIso();
    db.users.push({
      id: uid,
      email,
      password_hash: await hashPasswordWeb(password),
      display_name: displayName,
      phone: '',
      is_active: 1,
      created_at: ts,
      updated_at: ts,
    });
    if (role) db.userRoles.push({ id: uuid(), user_id: uid, role_id: role.id, deleted_at: null });
    const sessionUser = buildUserSessionInfo(db, uid)!;
    addAudit(db, sessionUser, 'REGISTER_USER', 'Users', uid, { email });
    await saveDb(db);
    return { token: issueSessionToken(uid), user: sessionUser } as unknown as T;
  }

  if (pathname === '/api/auth/me') {
    if (!user) throw new ApiError('No autenticado.', 401);
    return { user } as unknown as T;
  }

  if (pathname === '/api/auth/logout') {
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore
    }
    return { ok: true } as unknown as T;
  }

  if (!user) throw new ApiError('Sesión requerida.', 401);

  // ---- LIVE & DASHBOARD ----
  if (pathname === '/api/live/state') {
    return getStandaloneLiveState() as unknown as T;
  }

  if (pathname === '/api/dashboard') {
    const upcomingEvents = db.events
      .filter((e) => e.status !== 'archived')
      .map((e) => ({
        ...e,
        ministry_name: db.ministries.find((m) => m.id === e.ministry_id)?.name || null,
      }))
      .slice(0, 5);

    return {
      counts: {
        songs: db.songs.length,
        presentations: db.presentations.length,
        media: db.mediaAssets.length,
        events: db.events.length,
        ministries: db.ministries.length,
        users: db.users.length,
        pendingSync: db.syncQueue.filter((s) => s.status === 'pending').length,
      },
      upcomingEvents,
      recentAudits: db.auditLogs.slice(0, 6),
      liveState: getStandaloneLiveState(),
      churchName: db.settings.church_name?.value || 'Casa de Campeones',
    } as unknown as T;
  }

  // ---- SONGS ----
  if (pathname === '/api/songs' && method === 'GET') {
    return [...db.songs].sort((a, b) => a.title.localeCompare(b.title)) as unknown as T;
  }

  if (pathname === '/api/songs' && method === 'POST') {
    if (!hasPerm(user, 'songs', 'create')) throw new ApiError('Sin permiso.', 403);
    const id = uuid();
    const ts = nowIso();
    const secs = (Array.isArray(jsonBody.sections) ? jsonBody.sections : []).map((sec: any, idx: number) => ({
      id: uuid(),
      song_id: id,
      section_type: sec.section_type || 'verso',
      label: sec.label || `Estrofa ${idx + 1}`,
      lyrics: String(sec.lyrics || ''),
      chords: String(sec.chords || ''),
      sort_order: idx,
    }));
    db.songs.push({
      id,
      title: String(jsonBody.title || 'Sin título'),
      author: String(jsonBody.author || ''),
      musical_key: String(jsonBody.musical_key || 'C'),
      bpm: Number(jsonBody.bpm) || 72,
      category: String(jsonBody.category || 'Adoración'),
      background_url: String(jsonBody.background_url || '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif'),
      version: 1,
      created_at: ts,
      updated_at: ts,
      sections: secs,
    });
    addAudit(db, user, 'CREATE_SONG', 'Songs', id, { title: jsonBody.title });
    await saveDb(db);
    return { id } as unknown as T;
  }

  if (pathname.startsWith('/api/songs/') && method === 'PUT') {
    if (!hasPerm(user, 'songs', 'edit')) throw new ApiError('Sin permiso.', 403);
    const id = pathname.split('/')[3];
    const song = db.songs.find((s) => s.id === id);
    if (!song) throw new ApiError('Canción no encontrada.', 404);
    song.title = String(jsonBody.title ?? song.title);
    song.author = String(jsonBody.author ?? song.author);
    song.musical_key = String(jsonBody.musical_key ?? song.musical_key);
    song.bpm = Number(jsonBody.bpm ?? song.bpm);
    song.category = String(jsonBody.category ?? song.category);
    song.background_url = String(jsonBody.background_url ?? song.background_url);
    song.version += 1;
    song.updated_at = nowIso();
    if (Array.isArray(jsonBody.sections)) {
      song.sections = jsonBody.sections.map((sec: any, idx: number) => ({
        id: sec.id || uuid(),
        song_id: id,
        section_type: sec.section_type || 'verso',
        label: sec.label || `Estrofa ${idx + 1}`,
        lyrics: String(sec.lyrics || ''),
        chords: String(sec.chords || ''),
        sort_order: idx,
      }));
    }
    addAudit(db, user, 'UPDATE_SONG', 'Songs', id, { title: song.title });
    await saveDb(db);
    return { ok: true, version: song.version } as unknown as T;
  }

  if (pathname.startsWith('/api/songs/') && method === 'DELETE') {
    if (!hasPerm(user, 'songs', 'delete')) throw new ApiError('Sin permiso.', 403);
    const id = pathname.split('/')[3];
    db.songs = db.songs.filter((s) => s.id !== id);
    addAudit(db, user, 'DELETE_SONG', 'Songs', id);
    await saveDb(db);
    return { ok: true } as unknown as T;
  }

  // ---- BIBLES ----
  if (pathname === '/api/bibles') {
    return { versions: db.bibleVersions, books: db.bibleBooks, verses: db.bibleVerses } as unknown as T;
  }

  if (pathname === '/api/bibles/chapter') {
    const versionId = query.get('versionId') || '';
    const bookId = query.get('bookId') || '';
    const chapter = Math.max(1, Number(query.get('chapter') || 1));
    const refresh = query.get('refresh') === '1' || query.get('refresh') === 'true';

    const ver = db.bibleVersions.find((v) => v.id === versionId);
    const book = db.bibleBooks.find((b) => b.id === bookId && b.version_id === versionId);
    if (!ver || !book) throw new ApiError('Versión o libro bíblico no encontrado.', 404);

    let baseVerses = refresh
      ? await getBundledBibleChapter(ver.code, book.book_order, chapter)
      : await getCachedBibleChapter(ver.code, book.book_order, chapter);

    if (!baseVerses || baseVerses.length === 0) {
      baseVerses = await getBundledBibleChapter(ver.code, book.book_order, chapter);
    }

    const customRows = db.bibleVerses.filter(
      (v) => v.version_id === ver.id && v.book_id === book.id && Number(v.chapter) === chapter
    );

    if (baseVerses && baseVerses.length > 0) {
      const mergedMap = new Map<number, { id: string; verse: number; text: string }>();
      for (const bv of baseVerses) {
        mergedMap.set(Number(bv.verse), {
          id: `vs_${ver.code}_${book.book_order}_${chapter}_${bv.verse}`,
          verse: Number(bv.verse),
          text: String(bv.text || ''),
        });
      }
      for (const cv of customRows) {
        const vNum = Number(cv.verse);
        if ((cv.version || 1) > 1 || !mergedMap.has(vNum)) {
          mergedMap.set(vNum, {
            id: cv.id,
            verse: vNum,
            text: String(cv.text || ''),
          });
        }
      }
      const verses = Array.from(mergedMap.values())
        .sort((a, b) => a.verse - b.verse)
        .map((item) => ({
          id: item.id,
          version_id: ver.id,
          book_id: book.id,
          chapter,
          verse: item.verse,
          text: item.text,
        }));
      return {
        verses,
        chapter,
        versionCode: ver.code,
        bookName: book.name,
        fetched: false,
        offlineFallback: false,
      } as unknown as T;
    }

    const chKey = `${ver.code}:${book.book_order}:${chapter}`;
    let fetched = false;
    let offlineFallback = false;

    if (refresh || !db.bibleFetchedChapters.includes(chKey)) {
      try {
        const res = await fetch(
          `/api/bibles/chapter?versionCode=${encodeURIComponent(ver.code)}&bookOrder=${book.book_order}&chapter=${chapter}`
        );
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.verses) && data.verses.length > 0) {
            const normalized = data.verses.map((rv: any) => ({
              verse: Number(rv.verse),
              text: String(rv.text || ''),
            }));
            await saveCachedBibleChapter(ver.code, book.book_order, chapter, normalized);
            const ts = nowIso();
            for (const rv of normalized) {
              const existing = db.bibleVerses.find(
                (x) => x.version_id === ver.id && x.book_id === book.id && x.chapter === chapter && x.verse === rv.verse
              );
              if (!existing) {
                db.bibleVerses.push({
                  id: uuid(),
                  version_id: ver.id,
                  book_id: book.id,
                  chapter,
                  verse: rv.verse,
                  text: rv.text,
                  version: 1,
                  created_at: ts,
                  updated_at: ts,
                });
              } else if (refresh) {
                existing.text = rv.text;
                existing.version += 1;
                existing.updated_at = ts;
              }
            }
            if (!db.bibleFetchedChapters.includes(chKey)) db.bibleFetchedChapters.push(chKey);
            fetched = true;
            await saveDb(db);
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

    const verses = db.bibleVerses
      .filter((v) => v.version_id === ver.id && v.book_id === book.id && v.chapter === chapter)
      .sort((a, b) => a.verse - b.verse);

    return { verses, chapter, versionCode: ver.code, bookName: book.name, fetched, offlineFallback } as unknown as T;
  }

  if (pathname === '/api/bibles/verses' && method === 'POST') {
    const ts = nowIso();
    const versionId = String(jsonBody.version_id);
    const bookId = String(jsonBody.book_id);
    const chapter = Number(jsonBody.chapter) || 1;
    const verseNum = Number(jsonBody.verse) || 1;
    const text = String(jsonBody.text || '');

    const ver = db.bibleVersions.find((v) => v.id === versionId);
    const book = db.bibleBooks.find((b) => b.id === bookId && b.version_id === versionId);
    let existing = db.bibleVerses.find(
      (v) => v.version_id === versionId && v.book_id === bookId && v.chapter === chapter && v.verse === verseNum
    );
    let id = existing?.id || (ver && book ? `vs_${ver.code}_${book.book_order}_${chapter}_${verseNum}` : uuid());

    if (existing) {
      existing.text = text;
      existing.version += 1;
      existing.updated_at = ts;
    } else {
      existing = {
        id,
        version_id: versionId,
        book_id: bookId,
        chapter,
        verse: verseNum,
        text,
        version: 2,
        created_at: ts,
        updated_at: ts,
      };
      db.bibleVerses.push(existing);
    }
    if (ver && book) {
      const base = (await getCachedBibleChapter(ver.code, book.book_order, chapter)) || [];
      const merged = new Map<number, { verse: number; text: string }>();
      for (const b of base) merged.set(Number(b.verse), { verse: Number(b.verse), text: String(b.text) });
      merged.set(verseNum, { verse: verseNum, text });
      await saveCachedBibleChapter(
        ver.code,
        book.book_order,
        chapter,
        Array.from(merged.values()).sort((a, b) => a.verse - b.verse)
      );
    }
    await saveDb(db);
    return { id, verse: existing } as unknown as T;
  }

  if (pathname.startsWith('/api/bibles/verses/') && method === 'PUT') {
    const id = decodeURIComponent(pathname.split('/')[4] || '');
    const ts = nowIso();
    let vs = db.bibleVerses.find((v) => v.id === id);
    if (!vs) {
      const m = id.match(/^vs_([A-Z0-9]+)_(\d+)_(\d+)_(\d+)$/i);
      if (m) {
        const [, code, bOrderStr, chStr, vStr] = m;
        const ver = db.bibleVersions.find((v) => v.code.toUpperCase() === code.toUpperCase());
        const book = ver
          ? db.bibleBooks.find((b) => b.version_id === ver.id && b.book_order === Number(bOrderStr))
          : undefined;
        if (ver && book) {
          vs = {
            id,
            version_id: ver.id,
            book_id: book.id,
            chapter: Number(chStr),
            verse: Number(vStr),
            text: String(jsonBody.text || ''),
            version: 1,
            created_at: ts,
            updated_at: ts,
          };
          db.bibleVerses.push(vs);
        }
      }
    }
    if (!vs) throw new ApiError('Versículo no encontrado.', 404);
    vs.text = String(jsonBody.text ?? vs.text);
    vs.version += 1;
    vs.updated_at = ts;
    const ver = db.bibleVersions.find((v) => v.id === vs!.version_id);
    const book = db.bibleBooks.find((b) => b.id === vs!.book_id);
    if (ver && book) {
      const base = (await getCachedBibleChapter(ver.code, book.book_order, vs.chapter)) || [];
      const merged = new Map<number, { verse: number; text: string }>();
      for (const b of base) merged.set(Number(b.verse), { verse: Number(b.verse), text: String(b.text) });
      merged.set(Number(vs.verse), { verse: Number(vs.verse), text: vs.text });
      await saveCachedBibleChapter(
        ver.code,
        book.book_order,
        vs.chapter,
        Array.from(merged.values()).sort((a, b) => a.verse - b.verse)
      );
    }
    await saveDb(db);
    return { ok: true, verse: vs } as unknown as T;
  }

  if (pathname.startsWith('/api/bibles/verses/') && method === 'DELETE') {
    const id = decodeURIComponent(pathname.split('/')[4] || '');
    db.bibleVerses = db.bibleVerses.filter((v) => v.id !== id);
    await saveDb(db);
    return { ok: true } as unknown as T;
  }

  // ---- PRESENTATIONS ----
  if (pathname === '/api/presentations' && method === 'GET') {
    return db.presentations as unknown as T;
  }

  if (pathname === '/api/presentations' && method === 'POST') {
    const id = uuid();
    const ts = nowIso();
    const slides = (Array.isArray(jsonBody.slides) ? jsonBody.slides : []).map((sl: any, idx: number) => ({
      id: uuid(),
      presentation_id: id,
      title: String(sl.title || `Diapositiva ${idx + 1}`),
      body: String(sl.body || ''),
      notes: String(sl.notes || ''),
      background_url: String(sl.background_url || ''),
      layout_type: String(sl.layout_type || 'center'),
      render_mode: String(sl.render_mode || 'text'),
      slide_image_url: String(sl.slide_image_url || ''),
      canvas_json: String(sl.canvas_json || ''),
      sort_order: idx,
    }));
    db.presentations.push({
      id,
      title: String(jsonBody.title || 'Nueva Presentación'),
      description: String(jsonBody.description || ''),
      aspect_ratio: '16:9',
      ministry_id: jsonBody.ministry_id || null,
      version: 1,
      created_at: ts,
      updated_at: ts,
      slides,
    });
    addAudit(db, user, 'CREATE_PRESENTATION', 'Presentations', id, { title: jsonBody.title });
    await saveDb(db);
    return { id } as unknown as T;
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
        'En el modo web de Vercel solo se pueden extraer diapositivas editables desde archivos .pptx (PowerPoint moderno). Para rasterizar PDF/.ppt usa el servidor Node.js con LibreOffice.',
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

    const ts = nowIso();
    const extracted = await Promise.all(
      slideFiles.map(async (sf, idx) => {
        const xml = await zip.files[sf].async('text');
        const texts = Array.from(xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g))
          .map((m) => m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim())
          .filter(Boolean);
        const title = texts[0] || `Diapositiva ${idx + 1}`;
        const body = texts.slice(1).join('\n') || title;
        return { title, body };
      })
    );

    if (targetPresId) {
      const target = db.presentations.find((p) => p.id === targetPresId);
      if (!target) throw new ApiError('Presentación destino no encontrada.', 404);
      const startOrd = target.slides.length;
      extracted.forEach((ex, idx) => {
        target.slides.push({
          id: uuid(),
          presentation_id: target.id,
          title: ex.title,
          body: ex.body,
          notes: '',
          background_url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__1__e4f6adaf.jfif',
          layout_type: 'center',
          render_mode: 'text',
          slide_image_url: '',
          canvas_json: '',
          sort_order: startOrd + idx,
        });
      });
      target.updated_at = ts;
      await saveDb(db);
      return { id: target.id, presentation: target } as unknown as T;
    }

    const newId = uuid();
    const newPres = {
      id: newId,
      title: customTitle || 'Presentación Importada',
      description: 'Importada desde PowerPoint (.pptx)',
      aspect_ratio: '16:9',
      ministry_id: null,
      version: 1,
      created_at: ts,
      updated_at: ts,
      slides: extracted.map((ex, idx) => ({
        id: uuid(),
        presentation_id: newId,
        title: ex.title,
        body: ex.body,
        notes: '',
        background_url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__1__e4f6adaf.jfif',
        layout_type: 'center',
        render_mode: 'text',
        slide_image_url: '',
        canvas_json: '',
        sort_order: idx,
      })),
    };
    db.presentations.push(newPres);
    addAudit(db, user, 'IMPORT_PRESENTATION', 'Presentations', newId, { title: newPres.title });
    await saveDb(db);
    return { id: newId, presentation: newPres } as unknown as T;
  }

  if (pathname.startsWith('/api/presentations/') && method === 'PUT') {
    const id = pathname.split('/')[3];
    const pres = db.presentations.find((p) => p.id === id);
    if (!pres) throw new ApiError('Presentación no encontrada.', 404);
    pres.title = String(jsonBody.title ?? pres.title);
    pres.description = String(jsonBody.description ?? pres.description);
    pres.version += 1;
    pres.updated_at = nowIso();
    if (Array.isArray(jsonBody.slides)) {
      pres.slides = jsonBody.slides.map((sl: any, idx: number) => ({
        id: sl.id || uuid(),
        presentation_id: id,
        title: String(sl.title || ''),
        body: String(sl.body || ''),
        notes: String(sl.notes || ''),
        background_url: String(sl.background_url || ''),
        layout_type: String(sl.layout_type || 'center'),
        render_mode: String(sl.render_mode || 'text'),
        slide_image_url: String(sl.slide_image_url || ''),
        canvas_json: String(sl.canvas_json || ''),
        sort_order: idx,
      }));
    }
    addAudit(db, user, 'UPDATE_PRESENTATION', 'Presentations', id, { title: pres.title });
    await saveDb(db);
    return { ok: true } as unknown as T;
  }

  if (pathname.startsWith('/api/presentations/') && method === 'DELETE') {
    const id = pathname.split('/')[3];
    db.presentations = db.presentations.filter((p) => p.id !== id);
    addAudit(db, user, 'DELETE_PRESENTATION', 'Presentations', id);
    await saveDb(db);
    return { ok: true } as unknown as T;
  }

  // ---- MEDIA & YOUTUBE ----
  if (pathname === '/api/media/youtube/search') {
    const q = query.get('q') || '';
    const res = await fetch(`/api/media/youtube/search?q=${encodeURIComponent(q)}`);
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new ApiError(errData.error || 'No se pudo buscar en YouTube.', res.status);
    }
    return (await res.json()) as T;
  }

  if (pathname === '/api/media/youtube' && method === 'POST') {
    const rawUrl = String(jsonBody.url || '').trim();
    const match = rawUrl.match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([A-Za-z0-9_-]{11})/);
    const ytId = match?.[1] || (rawUrl.length === 11 ? rawUrl : '');
    if (!ytId) throw new ApiError('URL de YouTube inválida.', 400);
    const id = uuid();
    const ts = nowIso();
    db.mediaAssets.unshift({
      id,
      title: String(jsonBody.title || `YouTube · ${ytId}`),
      media_type: 'youtube',
      source_type: 'youtube',
      url: `https://www.youtube.com/watch?v=${ytId}`,
      mime_type: 'video/youtube',
      file_size: 0,
      duration_sec: 0,
      category: String(jsonBody.category || 'youtube'),
      tags: 'youtube',
      drive_file_id: '',
      youtube_id: ytId,
      offline_cached: 1,
      created_at: ts,
      updated_at: ts,
    });
    addAudit(db, user, 'ADD_YOUTUBE', 'MediaAssets', id, { youtube_id: ytId });
    await saveDb(db);
    return { id, youtube_id: ytId, url: `https://www.youtube.com/watch?v=${ytId}` } as unknown as T;
  }

  if (pathname === '/api/media/upload' && method === 'POST') {
    const fd = options.body instanceof FormData ? options.body : null;
    const file = fd?.get('file') as File | null;
    if (!file) throw new ApiError('No se recibió archivo.', 400);
    if (file.size > 40 * 1024 * 1024) {
      throw new ApiError('En modo navegador (Vercel), el límite por archivo es de 40 MB. Usa archivos más ligeros o conecta un backend Node.js.', 400);
    }
    const dataUrl = await fileToDataUrl(file);
    const mime = file.type || 'application/octet-stream';
    const mediaType: 'image' | 'video' | 'audio' = mime.startsWith('video/')
      ? 'video'
      : mime.startsWith('audio/')
      ? 'audio'
      : 'image';
    const id = uuid();
    const ts = nowIso();
    const title = String(fd?.get('title') || file.name.replace(/\.[^.]+$/, ''));
    const category = String(fd?.get('category') || mediaType);
    const durationSec = Math.max(0, Number(fd?.get('durationSec') || 0) || 0);
    db.mediaAssets.unshift({
      id,
      title,
      media_type: mediaType,
      source_type: 'local',
      url: dataUrl,
      mime_type: mime,
      file_size: file.size,
      duration_sec: durationSec,
      category,
      tags: '',
      drive_file_id: '',
      youtube_id: '',
      offline_cached: 1,
      created_at: ts,
      updated_at: ts,
    });
    addAudit(db, user, 'UPLOAD_MEDIA', 'MediaAssets', id, { title });
    await saveDb(db);
    return { id, title, media_type: mediaType, url: dataUrl, mime_type: mime, file_size: file.size, duration_sec: durationSec } as unknown as T;
  }

  if (pathname === '/api/media' && method === 'GET') {
    const typeFilter = query.get('type');
    if (typeFilter) {
      return db.mediaAssets.filter((m) => m.media_type === typeFilter) as unknown as T;
    }
    return db.mediaAssets as unknown as T;
  }

  if (pathname.startsWith('/api/media/') && method === 'DELETE') {
    const id = pathname.split('/')[3];
    const target = db.mediaAssets.find((m) => m.id === id);
    db.mediaAssets = db.mediaAssets.filter((m) => m.id !== id);
    const { deleteMediaBlobOffline } = await import('./mediaOfflineCache');
    await deleteMediaBlobOffline(id).catch(() => {});
    if (target?.url) {
      await deleteMediaBlobOffline(target.url).catch(() => {});
    }
    addAudit(db, user, 'DELETE_MEDIA', 'MediaAssets', id);
    await saveDb(db);
    return { ok: true } as unknown as T;
  }

  // ---- GOOGLE DRIVE ----
  if (pathname === '/api/drive/connections' && method === 'GET') {
    return db.driveConnections as unknown as T;
  }

  if (pathname === '/api/drive/connections' && method === 'POST') {
    const ts = nowIso();
    const id = uuid();
    db.driveConnections.push({
      id,
      user_id: user.id,
      account_email: String(jsonBody.accountEmail || user.email),
      folder_id: 'root',
      folder_name: 'Mi Unidad',
      status: 'connected',
      last_sync_at: ts,
    });
    await saveDb(db);
    return { id } as unknown as T;
  }

  if (pathname === '/api/drive/cache' && method === 'POST') {
    const h = new Headers(options.headers || {});
    const driveToken = h.get('x-drive-token') || '';
    if (!driveToken) throw new ApiError('Token de Google Drive requerido.', 401);
    const fileId = String(jsonBody.fileId || '');
    const fileName = String(jsonBody.name || 'archivo-drive');
    const mime = String(jsonBody.mimeType || 'application/octet-stream');

    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, {
      headers: { Authorization: `Bearer ${driveToken}` },
    });
    if (!res.ok) throw new ApiError(`Error descargando de Google Drive (${res.status})`, 502);
    const blob = await res.blob();
    if (blob.size > 40 * 1024 * 1024) throw new ApiError('El archivo supera el límite de 40 MB del navegador.', 400);
    const dataUrl = await fileToDataUrl(new File([blob], fileName, { type: mime }));
    const mediaType: 'image' | 'video' | 'audio' = mime.startsWith('video/')
      ? 'video'
      : mime.startsWith('audio/')
      ? 'audio'
      : 'image';
    const id = uuid();
    const ts = nowIso();
    db.mediaAssets.unshift({
      id,
      title: fileName,
      media_type: mediaType,
      source_type: 'drive',
      url: dataUrl,
      mime_type: mime,
      file_size: blob.size,
      duration_sec: 0,
      category: 'drive',
      tags: 'drive',
      drive_file_id: fileId,
      youtube_id: '',
      offline_cached: 1,
      created_at: ts,
      updated_at: ts,
    });
    addAudit(db, user, 'IMPORT_DRIVE_MEDIA', 'MediaAssets', id, { name: fileName });
    await saveDb(db);
    return { id, url: dataUrl, title: fileName, media_type: mediaType } as unknown as T;
  }

  // ---- EVENTS ----
  if (pathname === '/api/events' && method === 'GET') {
    return db.events.map((ev) => ({
      ...ev,
      ministry_name: db.ministries.find((m) => m.id === ev.ministry_id)?.name || null,
    })) as unknown as T;
  }

  if (pathname === '/api/events' && method === 'POST') {
    const id = uuid();
    const ts = nowIso();
    const items = (Array.isArray(jsonBody.items) ? jsonBody.items : []).map((it: any, idx: number) => ({
      id: uuid(),
      event_id: id,
      item_type: String(it.item_type || 'song'),
      reference_id: String(it.reference_id || ''),
      title: String(it.title || 'Elemento'),
      subtitle: String(it.subtitle || ''),
      payload_json: typeof it.payload_json === 'string' ? it.payload_json : JSON.stringify(it.payload || {}),
      sort_order: idx,
      duration_sec: Number(it.duration_sec) || 180,
    }));
    db.events.unshift({
      id,
      name: String(jsonBody.name || 'Nuevo Evento'),
      event_date: String(jsonBody.event_date || nowIso().slice(0, 10)),
      event_time: String(jsonBody.event_time || '10:00'),
      ministry_id: jsonBody.ministry_id || null,
      responsible_user_id: jsonBody.responsible_user_id || user.id,
      status: 'draft',
      notes: String(jsonBody.notes || ''),
      version: 1,
      created_at: ts,
      updated_at: ts,
      items,
      members: [],
    });
    addAudit(db, user, 'CREATE_EVENT', 'Events', id, { name: jsonBody.name });
    await saveDb(db);
    return { id } as unknown as T;
  }

  const evReorderMatch = pathname.match(/^\/api\/events\/([^/]+)\/items\/reorder$/);
  if (evReorderMatch && method === 'PATCH') {
    const ev = db.events.find((e) => e.id === evReorderMatch[1]);
    if (!ev) throw new ApiError('Evento no encontrado.', 404);
    const ids = Array.isArray(jsonBody.itemIds) ? (jsonBody.itemIds as string[]) : [];
    const byId = new Map(ev.items.map((it) => [it.id, it]));
    const reordered: typeof ev.items = [];
    for (const itemId of ids) {
      const found = byId.get(itemId);
      if (found) {
        reordered.push(found);
        byId.delete(itemId);
      }
    }
    for (const rem of byId.values()) reordered.push(rem);
    ev.items = reordered.map((it, idx) => ({ ...it, sort_order: idx }));
    ev.version += 1;
    ev.updated_at = nowIso();
    await saveDb(db);
    return { ok: true } as unknown as T;
  }

  const evDupMatch = pathname.match(/^\/api\/events\/([^/]+)\/duplicate$/);
  if (evDupMatch && method === 'POST') {
    const orig = db.events.find((e) => e.id === evDupMatch[1]);
    if (!orig) throw new ApiError('Evento no encontrado.', 404);
    const newId = uuid();
    const ts = nowIso();
    db.events.unshift({
      ...orig,
      id: newId,
      name: `${orig.name} (Copia)`,
      status: 'draft',
      version: 1,
      created_at: ts,
      updated_at: ts,
      items: orig.items.map((it) => ({ ...it, id: uuid(), event_id: newId })),
      members: orig.members.map((mb) => ({ ...mb, id: uuid(), event_id: newId })),
    });
    addAudit(db, user, 'DUPLICATE_EVENT', 'Events', newId, { sourceId: orig.id });
    await saveDb(db);
    return { id: newId } as unknown as T;
  }

  const evStatusMatch = pathname.match(/^\/api\/events\/([^/]+)\/status$/);
  if (evStatusMatch && method === 'POST') {
    const ev = db.events.find((e) => e.id === evStatusMatch[1]);
    if (!ev) throw new ApiError('Evento no encontrado.', 404);
    ev.status = jsonBody.status || ev.status;
    ev.version += 1;
    ev.updated_at = nowIso();
    if (ev.status === 'live') {
      await dispatchStandaloneLiveEvent('projection:set', {
        activeEventId: ev.id,
        activeEventName: ev.name,
        activeEventItemIndex: 0,
      });
    }
    await saveDb(db);
    return { ok: true } as unknown as T;
  }

  if (pathname.startsWith('/api/events/') && method === 'PUT') {
    const id = pathname.split('/')[3];
    const ev = db.events.find((e) => e.id === id);
    if (!ev) throw new ApiError('Evento no encontrado.', 404);
    ev.name = String(jsonBody.name ?? ev.name);
    ev.event_date = String(jsonBody.event_date ?? ev.event_date);
    ev.event_time = String(jsonBody.event_time ?? ev.event_time);
    ev.ministry_id = jsonBody.ministry_id ?? ev.ministry_id;
    ev.notes = String(jsonBody.notes ?? ev.notes);
    if (Array.isArray(jsonBody.items)) {
      ev.items = jsonBody.items.map((it: any, idx: number) => ({
        id: it.id || uuid(),
        event_id: id,
        item_type: String(it.item_type || 'song'),
        reference_id: String(it.reference_id || ''),
        title: String(it.title || 'Elemento'),
        subtitle: String(it.subtitle || ''),
        payload_json: typeof it.payload_json === 'string' ? it.payload_json : JSON.stringify(it.payload || {}),
        sort_order: idx,
        duration_sec: Number(it.duration_sec) || 180,
      }));
    }
    ev.version += 1;
    ev.updated_at = nowIso();
    await saveDb(db);
    return { ok: true, version: ev.version } as unknown as T;
  }

  if (pathname.startsWith('/api/events/') && method === 'DELETE') {
    const id = pathname.split('/')[3];
    db.events = db.events.filter((e) => e.id !== id);
    addAudit(db, user, 'DELETE_EVENT', 'Events', id);
    await saveDb(db);
    return { ok: true } as unknown as T;
  }

  // ---- MINISTRIES, USERS, ROLES ----
  if (pathname === '/api/ministries' && method === 'GET') {
    return db.ministries.map((m) => ({
      ...m,
      members: db.ministryMembers
        .filter((mm) => mm.ministry_id === m.id)
        .map((mm) => {
          const u = db.users.find((x) => x.id === mm.user_id);
          return { ...mm, email: u?.email || '', display_name: u?.display_name || '' };
        }),
    })) as unknown as T;
  }

  if (pathname === '/api/ministries' && method === 'POST') {
    const id = uuid();
    const ts = nowIso();
    db.ministries.push({
      id,
      name: String(jsonBody.name || 'Ministerio'),
      description: String(jsonBody.description || ''),
      color_hex: String(jsonBody.color_hex || '#06B6D4'),
      created_at: ts,
      updated_at: ts,
    });
    await saveDb(db);
    return { id } as unknown as T;
  }

  if (pathname === '/api/users' && method === 'GET') {
    return db.users.map((u) => {
      const full = buildUserSessionInfo(db, u.id);
      return {
        id: u.id,
        email: u.email,
        is_active: u.is_active,
        created_at: u.created_at,
        display_name: u.display_name,
        phone: u.phone,
        roles: full?.roles || [],
        ministries: full?.ministries || [],
      };
    }) as unknown as T;
  }

  if (pathname === '/api/users' && method === 'POST') {
    const email = String(jsonBody.email || '').trim().toLowerCase();
    const password = String(jsonBody.password || '');
    if (!email || password.length < 6) throw new ApiError('Datos inválidos.', 400);
    if (db.users.some((u) => u.email === email)) throw new ApiError('Este correo ya está registrado.', 409);
    const id = uuid();
    const ts = nowIso();
    db.users.push({
      id,
      email,
      password_hash: await hashPasswordWeb(password),
      display_name: String(jsonBody.displayName || email.split('@')[0]),
      phone: '',
      is_active: 1,
      created_at: ts,
      updated_at: ts,
    });
    if (jsonBody.roleId) db.userRoles.push({ id: uuid(), user_id: id, role_id: jsonBody.roleId, deleted_at: null });
    if (jsonBody.ministryId) db.ministryMembers.push({ id: uuid(), ministry_id: jsonBody.ministryId, user_id: id, member_role: 'Integrante', created_at: ts, updated_at: ts });
    addAudit(db, user, 'CREATE_USER', 'Users', id, { email });
    await saveDb(db);
    return { id } as unknown as T;
  }

  const userRoleMatch = pathname.match(/^\/api\/users\/([^/]+)\/role$/);
  if (userRoleMatch && method === 'PUT') {
    const target = db.users.find((u) => u.id === userRoleMatch[1]);
    if (!target) throw new ApiError('Usuario no encontrado.', 404);
    if (typeof jsonBody.isActive === 'boolean') target.is_active = jsonBody.isActive ? 1 : 0;
    if (jsonBody.roleId) {
      db.userRoles.forEach((ur) => {
        if (ur.user_id === target.id) ur.deleted_at = nowIso();
      });
      db.userRoles.push({ id: uuid(), user_id: target.id, role_id: jsonBody.roleId, deleted_at: null });
    }
    await saveDb(db);
    return { ok: true } as unknown as T;
  }

  if (pathname === '/api/roles') {
    return {
      roles: db.roles,
      permissions: db.permissions,
      rolePermissions: db.rolePermissions.filter((rp) => !rp.deleted_at),
    } as unknown as T;
  }

  const roleToggleMatch = pathname.match(/^\/api\/roles\/([^/]+)\/toggle-permission$/);
  if (roleToggleMatch && method === 'POST') {
    const roleId = roleToggleMatch[1];
    const permId = String(jsonBody.permissionId || '');
    const enabled = Boolean(jsonBody.enabled);
    const existing = db.rolePermissions.find((rp) => rp.role_id === roleId && rp.permission_id === permId);
    if (enabled) {
      if (existing) existing.deleted_at = null;
      else db.rolePermissions.push({ id: uuid(), role_id: roleId, permission_id: permId, deleted_at: null });
    } else if (existing) {
      existing.deleted_at = nowIso();
    }
    await saveDb(db);
    return { ok: true } as unknown as T;
  }

  // ---- OBS, STAGE, AUDIO ----
  if (pathname === '/api/obs/templates' && method === 'GET') {
    return db.obsTemplates as unknown as T;
  }

  if (pathname === '/api/obs/templates' && method === 'POST') {
    const id = uuid();
    const ts = nowIso();
    db.obsTemplates.push({
      id,
      name: String(jsonBody.name || 'Plantilla OBS'),
      style_json: JSON.stringify(jsonBody.style || DEFAULT_OBS_STYLE),
      is_default: 0,
      created_at: ts,
      updated_at: ts,
    });
    await saveDb(db);
    return { id } as unknown as T;
  }

  if (pathname === '/api/stage/layouts') {
    return db.stageLayouts as unknown as T;
  }

  if (pathname === '/api/audio/playlists') {
    return { playlists: db.audioPlaylists, outputs: db.audioOutputs } as unknown as T;
  }

  if (pathname === '/api/audio/outputs' && method === 'POST') {
    const id = uuid();
    db.audioOutputs.push({
      id,
      device_id: String(jsonBody.device_id || id),
      label: String(jsonBody.label || 'Salida Personalizada'),
      platform: 'WebAudio',
      is_default: 0,
      assigned_deck: String(jsonBody.assigned_deck || 'secondary'),
    });
    await saveDb(db);
    return { id } as unknown as T;
  }

  if (pathname === '/api/audio/command' && method === 'POST') {
    await dispatchStandaloneLiveEvent('audio:command', jsonBody);
    return getStandaloneLiveState().audio as unknown as T;
  }

  // ---- SYNC, BACKUP, SETTINGS, AUDIT ----
  if (pathname === '/api/sync/queue') {
    return { queue: db.syncQueue, cloudSyncUrl: db.settings.cloud_sync_url?.value || '' } as unknown as T;
  }

  if (pathname === '/api/sync/run' && method === 'POST') {
    const ts = nowIso();
    let count = 0;
    db.syncQueue.forEach((item) => {
      if (item.status === 'pending') {
        item.status = 'synced';
        item.synced_at = ts;
        count++;
      }
    });
    await saveDb(db);
    return { syncedCount: count, syncedAt: ts } as unknown as T;
  }

  if (pathname.startsWith('/api/sync/resolve/') && method === 'POST') {
    const id = pathname.split('/')[4];
    const item = db.syncQueue.find((s) => s.id === id);
    if (item) {
      item.status = 'synced';
      item.synced_at = nowIso();
      await saveDb(db);
    }
    return { ok: true } as unknown as T;
  }

  if (pathname === '/api/backup/export') {
    return {
      exportedAt: nowIso(),
      version: '1.1',
      church: db.settings.church_name?.value || 'Casa de Campeones',
      tables: {
        Ministries: db.ministries,
        Songs: db.songs,
        Presentations: db.presentations,
        Events: db.events,
        MediaAssets: db.mediaAssets,
        AudioPlaylists: db.audioPlaylists,
        ObsTemplates: db.obsTemplates,
        StageLayouts: db.stageLayouts,
      },
    } as unknown as T;
  }

  if (pathname === '/api/backup/restore' && method === 'POST') {
    let restored = 0;
    const t = jsonBody?.tables || {};
    if (Array.isArray(t.Ministries)) {
      db.ministries = t.Ministries;
      restored += t.Ministries.length;
    }
    if (Array.isArray(t.Songs)) {
      db.songs = t.Songs.map((s: any) => ({
        ...s,
        sections: Array.isArray(s.sections)
          ? s.sections
          : Array.isArray(t.SongSections)
          ? t.SongSections.filter((sec: any) => sec.song_id === s.id)
          : [],
      }));
      restored += db.songs.length;
    }
    if (Array.isArray(t.Presentations)) {
      db.presentations = t.Presentations.map((p: any) => ({
        ...p,
        slides: Array.isArray(p.slides)
          ? p.slides
          : Array.isArray(t.Slides)
          ? t.Slides.filter((sl: any) => sl.presentation_id === p.id)
          : [],
      }));
      restored += db.presentations.length;
    }
    if (Array.isArray(t.Events)) {
      db.events = t.Events.map((e: any) => ({
        ...e,
        items: Array.isArray(e.items)
          ? e.items
          : Array.isArray(t.EventItems)
          ? t.EventItems.filter((it: any) => it.event_id === e.id)
          : [],
        members: Array.isArray(e.members) ? e.members : [],
      }));
      restored += db.events.length;
    }
    if (Array.isArray(t.MediaAssets)) {
      db.mediaAssets = t.MediaAssets;
      restored += t.MediaAssets.length;
    }
    await saveDb(db);
    return { ok: true, restored } as unknown as T;
  }

  if (pathname === '/api/system/schema') {
    return {
      engine: 'IndexedDB + WebCrypto + BroadcastChannel (Vercel Modo Web Autónomo)',
      status: 'ready',
      tablesCount: 16,
      registry: [],
    } as unknown as T;
  }

  if (pathname === '/api/settings' && method === 'GET') {
    return Object.entries(db.settings).map(([key, item]) => ({
      key,
      value: item.is_secret ? '••••••••' : item.value,
      is_secret: item.is_secret,
      description: item.description,
      updated_at: item.updated_at,
    })) as unknown as T;
  }

  if (pathname === '/api/settings' && method === 'PUT') {
    const ts = nowIso();
    let updatedUiTheme: UiTheme | null = null;
    for (const [k, v] of Object.entries(jsonBody?.settings || {})) {
      if (v === '••••••••') continue;
      const cleanVal = String(v);
      const isSecret = k.includes('token') && k !== 'require_screen_token';
      if (k === 'ui_theme') {
        updatedUiTheme = cleanVal === 'minimalist' || cleanVal === 'colorful' ? cleanVal : 'original';
      }
      db.settings[k] = {
        value: k === 'ui_theme' && updatedUiTheme ? updatedUiTheme : cleanVal,
        is_secret: isSecret,
        description: db.settings[k]?.description || '',
        updated_at: ts,
      };
    }
    if (updatedUiTheme) {
      const cur = getStandaloneLiveState();
      persistAndBroadcastLiveState({ ...cur, uiTheme: updatedUiTheme }, true);
      window.dispatchEvent(new CustomEvent('cdc-ui-theme', { detail: updatedUiTheme }));
    }
    addAudit(db, user, 'UPDATE_SETTINGS', 'Settings', '', { keys: Object.keys(jsonBody?.settings || {}) });
    await saveDb(db);
    return { ok: true, ...(updatedUiTheme ? { uiTheme: updatedUiTheme } : {}) } as unknown as T;
  }

  if (pathname === '/api/audit') {
    return db.auditLogs as unknown as T;
  }

  throw new ApiError(`Ruta no soportada en modo web autónomo: ${pathname}`, 404);
}
