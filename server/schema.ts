import type Database from 'better-sqlite3';
import { z } from 'zod';

// ============================================================================
// CDC MEDIA CENTER — SQLITE SCHEMA & ZOD VALIDATION LAYER (36 ENTIDADES)
// ============================================================================

export const BaseEntityFields = {
  id: z.string().min(1),
  version: z.number().int().min(1).default(1),
  created_at: z.string().min(1),
  updated_at: z.string().min(1),
  deleted_at: z.string().nullable().optional().default(null),
};

export const SqliteBooleanSchema = z.union([z.literal(0), z.literal(1), z.boolean()]).transform((v) => (v ? 1 : 0));

// ---------------- 1..6 IDENTITY & RBAC ----------------
export const RoleSlugEnum = z.enum([
  'admin_total',
  'admin_limitado',
  'moderador',
  'pastor',
  'lider_ministerio',
  'operador_audiovisual',
  'colaborador',
]);

export const AppModuleEnum = z.enum([
  'dashboard',
  'songs',
  'bibles',
  'presentations',
  'images',
  'videos',
  'announcements',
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
]);

export const PermissionActionEnum = z.enum(['view', 'create', 'edit', 'delete', 'operate', 'approve']);

export const UserRowSchema = z.object({
  ...BaseEntityFields,
  email: z.string().email(),
  password_hash: z.string().min(1),
  is_active: z.number().int().min(0).max(1),
});

export const ProfileRowSchema = z.object({
  ...BaseEntityFields,
  user_id: z.string().min(1),
  display_name: z.string().min(1),
  phone: z.string().default(''),
  avatar_url: z.string().default(''),
  preferred_surface: z.string().default('/'),
});

export const RoleRowSchema = z.object({
  ...BaseEntityFields,
  slug: RoleSlugEnum,
  name: z.string().min(1),
  description: z.string().default(''),
  is_system: z.number().int().min(0).max(1),
});

export const PermissionRowSchema = z.object({
  ...BaseEntityFields,
  module: AppModuleEnum,
  action: PermissionActionEnum,
  description: z.string().default(''),
});

export const RolePermissionRowSchema = z.object({
  ...BaseEntityFields,
  role_id: z.string().min(1),
  permission_id: z.string().min(1),
  scope_ministry_id: z.string().nullable().optional().default(null),
});

export const UserRoleRowSchema = z.object({
  ...BaseEntityFields,
  user_id: z.string().min(1),
  role_id: z.string().min(1),
});

// ---------------- 7..11 MINISTRIES & EVENTS ----------------
export const MinistryRowSchema = z.object({
  ...BaseEntityFields,
  name: z.string().min(1),
  description: z.string().default(''),
  leader_user_id: z.string().nullable().optional().default(null),
  color_hex: z.string().regex(/^#[0-9A-Fa-f]{6}$/).default('#06B6D4'),
});

export const MinistryMemberRowSchema = z.object({
  ...BaseEntityFields,
  ministry_id: z.string().min(1),
  user_id: z.string().min(1),
  member_role: z.string().min(1).default('Integrante'),
});

export const EventStatusEnum = z.enum(['draft', 'approved', 'live', 'archived']);

export const EventRowSchema = z.object({
  ...BaseEntityFields,
  name: z.string().min(1),
  event_date: z.string().min(1),
  event_time: z.string().min(1),
  ministry_id: z.string().nullable().optional().default(null),
  responsible_user_id: z.string().nullable().optional().default(null),
  status: EventStatusEnum.default('draft'),
  screen_config_json: z.string().default('{}'),
  audio_config_json: z.string().default('{}'),
  notes: z.string().default(''),
});

export const EventMemberRowSchema = z.object({
  ...BaseEntityFields,
  event_id: z.string().min(1),
  user_id: z.string().nullable().optional().default(null),
  member_name: z.string().min(1),
  role_label: z.string().default('Equipo'),
});

export const EventItemRowSchema = z.object({
  ...BaseEntityFields,
  event_id: z.string().min(1),
  item_type: z.string().min(1),
  reference_id: z.string().nullable().optional().default(''),
  title: z.string().min(1),
  subtitle: z.string().default(''),
  payload_json: z.string().default('{}'),
  sort_order: z.number().int().min(0).default(0),
  duration_sec: z.number().int().min(0).default(0),
});

// ---------------- 12..21 CONTENT LIBRARIES ----------------
export const SongRowSchema = z.object({
  ...BaseEntityFields,
  title: z.string().min(1),
  author: z.string().default(''),
  musical_key: z.string().default('C'),
  bpm: z.number().int().min(20).max(300).default(72),
  category: z.string().default('Adoración'),
  background_url: z.string().default(''),
});

export const SongSectionRowSchema = z.object({
  ...BaseEntityFields,
  song_id: z.string().min(1),
  section_type: z.string().min(1),
  label: z.string().min(1),
  lyrics: z.string(),
  chords: z.string().default(''),
  sort_order: z.number().int().min(0).default(0),
});

export const BibleVersionRowSchema = z.object({
  ...BaseEntityFields,
  code: z.string().min(1),
  name: z.string().min(1),
  language: z.string().default('es'),
});

export const BibleBookRowSchema = z.object({
  ...BaseEntityFields,
  version_id: z.string().min(1),
  name: z.string().min(1),
  short_name: z.string().min(1),
  testament: z.enum(['AT', 'NT']).default('NT'),
  book_order: z.number().int().min(1),
  chapters_count: z.number().int().min(1).default(1),
});

export const BibleVerseRowSchema = z.object({
  ...BaseEntityFields,
  version_id: z.string().min(1),
  book_id: z.string().min(1),
  chapter: z.number().int().min(1),
  verse: z.number().int().min(1),
  text: z.string().min(1),
});

export const PresentationRowSchema = z.object({
  ...BaseEntityFields,
  title: z.string().min(1),
  description: z.string().default(''),
  aspect_ratio: z.string().default('16:9'),
  ministry_id: z.string().nullable().optional().default(null),
});

export const SlideRowSchema = z.object({
  ...BaseEntityFields,
  presentation_id: z.string().min(1),
  title: z.string().default(''),
  body: z.string(),
  notes: z.string().default(''),
  background_url: z.string().default(''),
  layout_type: z.string().default('center'),
  render_mode: z.enum(['text', 'image_slide', 'canvas']).default('text'),
  slide_image_url: z.string().default(''),
  canvas_json: z.string().default(''),
  sort_order: z.number().int().min(0).default(0),
});

export const MediaTypeEnum = z.enum(['image', 'video', 'audio', 'youtube']);
export const MediaSourceEnum = z.enum(['local', 'drive', 'youtube', 'remote', 'url']);

export const MediaAssetRowSchema = z.object({
  ...BaseEntityFields,
  title: z.string().min(1),
  media_type: MediaTypeEnum,
  source_type: MediaSourceEnum.default('local'),
  url: z.string().min(1),
  mime_type: z.string().default(''),
  file_size: z.number().int().min(0).default(0),
  duration_sec: z.number().int().min(0).default(0),
  category: z.string().default('general'),
  tags: z.string().default(''),
  drive_file_id: z.string().default(''),
  youtube_id: z.string().default(''),
  offline_cached: z.number().int().min(0).max(1).default(1),
});

export const PlaylistRowSchema = z.object({
  ...BaseEntityFields,
  name: z.string().min(1),
  description: z.string().default(''),
  playlist_type: z.string().default('media'),
});

export const PlaylistItemRowSchema = z.object({
  ...BaseEntityFields,
  playlist_id: z.string().min(1),
  media_asset_id: z.string().min(1),
  sort_order: z.number().int().min(0).default(0),
});

// ---------------- 22..32 LIVE SURFACES & DUAL AUDIO ----------------
export const ObsStyleSchema = z.object({
  position: z.enum(['lower-third', 'center', 'top-banner']).default('lower-third'),
  fontFamily: z
    .enum([
      'Outfit',
      'Plus Jakarta Sans',
      'Montserrat',
      'Bebas Neue',
      'Oswald',
      'Playfair Display',
      'Cormorant Garamond',
      'Lora',
      'Cinzel',
      'JetBrains Mono',
    ])
    .default('Outfit'),
  fontSize: z.number().min(16).max(96).default(34),
  fontWeight: z.enum(['normal', 'semibold', 'bold', 'extrabold']).optional().default('bold'),
  fontStyle: z.enum(['normal', 'italic']).optional().default('normal'),
  textTransform: z.enum(['none', 'uppercase']).optional().default('none'),
  lineMode: z.enum(['auto', '2-lines']).optional().default('2-lines'),
  textColor: z.string().default('#F8FAFC'),
  accentColor: z.string().default('#06B6D4'),
  bgOpacity: z.number().min(0).max(1).default(0.72),
  bgColor: z.string().default('#0B0F17'),
  textShadow: z.boolean().default(true),
  animation: z.enum(['fade', 'slide-up', 'blur', 'none']).default('slide-up'),
  showReference: z.boolean().default(true),
  showAccentLine: z.boolean().optional().default(false),
});

export const ObsTemplateRowSchema = z.object({
  ...BaseEntityFields,
  name: z.string().min(1),
  style_json: z.string().min(2),
  is_default: z.number().int().min(0).max(1).default(0),
});

export const ObsSessionRowSchema = z.object({
  ...BaseEntityFields,
  template_id: z.string().nullable().optional().default(null),
  is_visible: z.number().int().min(0).max(1).default(1),
  active_content_json: z.string().default('{}'),
});

export const StageProfileEnum = z.enum(['pastor', 'musicos', 'produccion']);

export const StageLayoutRowSchema = z.object({
  ...BaseEntityFields,
  profile_key: StageProfileEnum,
  name: z.string().min(1),
  config_json: z.string().min(2),
});

export const StageMessageRowSchema = z.object({
  ...BaseEntityFields,
  message_text: z.string().min(1),
  sender_user_id: z.string().nullable().optional().default(null),
  sender_name: z.string().min(1),
  priority: z.enum(['normal', 'urgent']).default('normal'),
  target_profile: z.enum(['pastor', 'musicos', 'produccion', 'all']).default('all'),
  requires_ack: z.number().int().min(0).max(1).default(1),
  acked_by_json: z.string().default('[]'),
  acked_at: z.string().nullable().optional().default(null),
  is_active: z.number().int().min(0).max(1).default(1),
});

export const StageSessionRowSchema = z.object({
  ...BaseEntityFields,
  active_profile: StageProfileEnum.default('pastor'),
  state_json: z.string().default('{}'),
});

export const StageTimerRowSchema = z.object({
  ...BaseEntityFields,
  label: z.string().min(1),
  mode: z.enum(['countdown', 'countup']).default('countdown'),
  duration_sec: z.number().int().min(1).default(300),
  remaining_sec: z.number().int().min(0).default(300),
  running: z.number().int().min(0).max(1).default(0),
  started_at: z.string().nullable().optional().default(null),
});

export const AudioDeckEnum = z.enum(['primary', 'secondary']);

export const AudioPlayerRowSchema = z.object({
  ...BaseEntityFields,
  deck: AudioDeckEnum,
  volume: z.number().int().min(0).max(100).default(80),
  muted: z.number().int().min(0).max(1).default(0),
  loop_enabled: z.number().int().min(0).max(1).default(0),
  continuous_enabled: z.number().int().min(0).max(1).default(1),
  fade_ms: z.number().int().min(0).max(10000).default(1200),
  output_id: z.string().default('default'),
});

export const AudioOutputRowSchema = z.object({
  ...BaseEntityFields,
  device_id: z.string().min(1),
  label: z.string().min(1),
  platform: z.string().default('Windows / WebAudio'),
  is_default: z.number().int().min(0).max(1).default(0),
  assigned_deck: z.string().default(''),
});

export const AudioPlaylistRowSchema = z.object({
  ...BaseEntityFields,
  name: z.string().min(1),
  category: z.enum(['ambiental', 'bienvenida', 'oracion', 'transicion', 'general']).default('ambiental'),
  description: z.string().default(''),
  items_json: z.string().default('[]'),
});

export const AudioQueueRowSchema = z.object({
  ...BaseEntityFields,
  deck: AudioDeckEnum,
  media_asset_id: z.string().nullable().optional().default(null),
  title: z.string().min(1),
  url: z.string(),
  sort_order: z.number().int().min(0).default(0),
});

export const AudioSessionRowSchema = z.object({
  ...BaseEntityFields,
  deck: AudioDeckEnum,
  status: z.enum(['playing', 'paused', 'stopped']).default('stopped'),
  current_track_json: z.string().default('{}'),
});

// ---------------- 33..36 SYNC, DRIVE, AUDIT & SETTINGS ----------------
export const DriveConnectionRowSchema = z.object({
  ...BaseEntityFields,
  user_id: z.string().min(1),
  account_email: z.string().email(),
  folder_id: z.string().default('root'),
  folder_name: z.string().default('Mi Unidad'),
  status: z.string().default('connected'),
  last_sync_at: z.string().nullable().optional().default(null),
});

export const SyncQueueRowSchema = z.object({
  ...BaseEntityFields,
  entity_type: z.string().min(1),
  entity_id: z.string().min(1),
  operation: z.enum(['create', 'update', 'delete']),
  payload_json: z.string().min(2),
  entity_version: z.number().int().min(1).default(1),
  status: z.enum(['pending', 'synced', 'conflict', 'failed']).default('pending'),
  conflict_info: z.string().default(''),
  synced_at: z.string().nullable().optional().default(null),
});

export const AuditLogRowSchema = z.object({
  ...BaseEntityFields,
  user_id: z.string().nullable().optional().default(null),
  user_email: z.string().default(''),
  action: z.string().min(1),
  entity_type: z.string().min(1),
  entity_id: z.string().default(''),
  details_json: z.string().default('{}'),
  ip_address: z.string().default(''),
});

export const SettingRowSchema = z.object({
  ...BaseEntityFields,
  key: z.string().min(1),
  value_encrypted: z.string(),
  is_secret: z.number().int().min(0).max(1).default(0),
  description: z.string().default(''),
});

// ============================================================================
// API PAYLOAD VALIDATION SCHEMAS (CREATE / UPDATE / COMMAND)
// ============================================================================

export const AuthBootstrapSchema = z.object({
  email: z.string().trim().email('Ingresa un correo electrónico válido.'),
  displayName: z.string().trim().min(2, 'El nombre debe tener al menos 2 caracteres.').max(120).optional(),
  password: z.string().min(6, 'La contraseña debe tener al menos 6 caracteres.').max(128),
});

export const AuthLoginSchema = z.object({
  email: z.string().trim().email('Ingresa un correo electrónico válido.'),
  password: z.string().min(1, 'Ingresa tu contraseña.'),
});

export const AuthRegisterSchema = z.object({
  email: z.string().trim().email('Ingresa un correo electrónico válido.'),
  displayName: z.string().trim().min(2, 'El nombre debe tener al menos 2 caracteres.').max(120),
  password: z.string().min(6, 'La contraseña debe tener al menos 6 caracteres.').max(128),
});

export const SongSectionInputSchema = z.object({
  section_type: z.string().trim().min(1).max(40).default('verso'),
  label: z.string().trim().max(80).default('Estrofa'),
  lyrics: z.string().default(''),
  chords: z.string().optional().default(''),
});

export const SongCreateSchema = z
  .object({
    title: z.string().trim().min(1, 'El título de la canción es requerido.').max(200),
    author: z.string().trim().max(150).optional().default(''),
    musical_key: z.string().trim().max(20).optional().default('C'),
    bpm: z.coerce.number().int().min(20).max(300).optional().default(72),
    category: z.string().trim().max(80).optional().default('Adoración'),
    background_url: z.string().trim().max(500).optional().default(''),
    sections: z.array(SongSectionInputSchema).optional().default([]),
  })
  .passthrough();

export const SongUpdateSchema = SongCreateSchema;

export const BibleVerseCreateSchema = z.object({
  version_id: z.string().trim().min(1, 'La versión bíblica es requerida.'),
  book_id: z.string().trim().min(1, 'El libro bíblico es requerido.'),
  chapter: z.coerce.number().int().min(1, 'Capítulo inválido.').max(200).default(1),
  verse: z.coerce.number().int().min(1, 'Versículo inválido.').max(200).default(1),
  text: z.string().trim().min(1, 'El texto del versículo es requerido.').max(4000),
});

export const BibleVerseUpdateSchema = z.object({
  chapter: z.coerce.number().int().min(1, 'Capítulo inválido.').max(200).optional(),
  verse: z.coerce.number().int().min(1, 'Versículo inválido.').max(200).optional(),
  text: z.string().trim().min(1, 'El texto del versículo es requerido.').max(4000),
});

export const SlideInputSchema = z
  .object({
    title: z.string().max(200).optional().default(''),
    body: z.string().optional().default(''),
    notes: z.string().max(2000).optional().default(''),
    background_url: z.string().max(500).optional().default(''),
    layout_type: z.string().max(40).optional().default('center'),
    render_mode: z.enum(['text', 'image_slide', 'canvas']).optional().default('text'),
    slide_image_url: z.string().max(500).optional().default(''),
    canvas_json: z.union([z.string(), z.record(z.string(), z.unknown()), z.null()]).optional().default(''),
  })
  .passthrough();

export const PresentationCreateSchema = z
  .object({
    title: z.string().trim().min(1, 'El título de la presentación es requerido.').max(200),
    description: z.string().max(1000).optional().default(''),
    aspect_ratio: z.string().max(20).optional().default('16:9'),
    ministry_id: z.string().nullable().optional(),
    slides: z.array(SlideInputSchema).optional().default([]),
  })
  .passthrough();

export const PresentationUpdateSchema = PresentationCreateSchema;

export const YouTubeCreateSchema = z.object({
  title: z.string().trim().max(200).optional(),
  url: z.string().trim().max(500).optional(),
  youtubeId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{6,20}$/, 'ID de YouTube inválido.'),
  category: z.string().trim().max(80).optional().default('youtube'),
});

export const MediaUrlCreateSchema = z.object({
  title: z.string().trim().max(200).optional(),
  url: z.string().trim().min(1, 'Ingresa una URL válida (https://...).').max(2000),
  media_type: z.enum(['image', 'video', 'audio']).optional(),
  mediaType: z.enum(['image', 'video', 'audio']).optional(),
  category: z.string().trim().max(80).optional(),
});

export const DriveConnectionCreateSchema = z.object({
  accountEmail: z.string().trim().email('Cuenta de Google Drive inválida.'),
  folderId: z.string().trim().max(200).optional().default('root'),
  folderName: z.string().trim().max(200).optional().default('Mi Unidad'),
});

export const DriveCacheSchema = z.object({
  fileId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{5,120}$/, 'ID de archivo de Google Drive inválido.'),
  name: z.string().trim().min(1).max(255).optional().default('Archivo de Drive'),
  mimeType: z.string().trim().max(150).optional().default('application/octet-stream'),
});

export const EventItemInputSchema = z
  .object({
    item_type: z.string().trim().min(1).max(50),
    reference_id: z.string().nullable().optional().default(''),
    title: z.string().trim().min(1).max(250),
    subtitle: z.string().max(250).optional().default(''),
    payload: z.record(z.string(), z.unknown()).optional(),
    payload_json: z.string().optional(),
    duration_sec: z.coerce.number().int().min(0).max(86400).optional().default(180),
  })
  .passthrough();

export const EventMemberInputSchema = z
  .object({
    user_id: z.string().nullable().optional(),
    member_name: z.string().trim().min(1).max(150),
    role_label: z.string().trim().max(100).optional().default('Equipo'),
  })
  .passthrough();

export const EventCreateSchema = z
  .object({
    name: z.string().trim().min(1, 'Nombre del evento requerido.').max(200),
    event_date: z.string().trim().min(4, 'Fecha del evento requerida.').max(30),
    event_time: z.string().trim().max(20).optional().default('10:00'),
    ministry_id: z.string().nullable().optional(),
    responsible_user_id: z.string().nullable().optional(),
    screen_config: z.record(z.string(), z.unknown()).optional(),
    audio_config: z.record(z.string(), z.unknown()).optional(),
    notes: z.string().max(4000).optional().default(''),
    items: z.array(EventItemInputSchema).optional(),
    members: z.array(EventMemberInputSchema).optional(),
  })
  .passthrough();

export const EventUpdateSchema = EventCreateSchema;

export const EventItemsReorderSchema = z.object({
  itemIds: z.array(z.string().trim().min(1)).min(1, 'Lista de elementos requerida.'),
});

export const EventStatusUpdateSchema = z.object({
  status: EventStatusEnum.default('approved'),
});

export const MinistryCreateSchema = z.object({
  name: z.string().trim().min(1, 'Nombre de ministerio requerido.').max(150),
  description: z.string().max(1000).optional().default(''),
  color_hex: z
    .string()
    .regex(/^#[0-9A-Fa-f]{6}$/, 'Color hexadecimal inválido.')
    .optional()
    .default('#06B6D4'),
});

export const MinistryMemberInputSchema = z.object({
  user_id: z.string().trim().min(1, 'Usuario requerido.'),
  member_role: z.string().trim().min(1).max(80).optional().default('Integrante'),
});

export const UserCreateSchema = z.object({
  email: z.string().trim().email('Ingresa un correo electrónico válido.'),
  displayName: z.string().trim().max(120).optional(),
  password: z.string().min(6, 'La contraseña debe tener al menos 6 caracteres.').max(128),
  roleId: z.string().trim().optional().default(''),
  ministryId: z.string().trim().optional().default(''),
});

export const UserRoleUpdateSchema = z.object({
  roleId: z.string().trim().optional(),
  isActive: z.boolean().optional(),
});

export const RolePermissionToggleSchema = z.object({
  permissionId: z.string().trim().min(1, 'Permiso requerido.'),
  enabled: z.boolean(),
});

export const ObsTemplateCreateSchema = z.object({
  name: z.string().trim().min(1, 'Nombre de plantilla OBS requerido.').max(120),
  style: ObsStyleSchema.partial().passthrough(),
});

export const AudioOutputCreateSchema = z.object({
  device_id: z.string().trim().min(1, 'ID de dispositivo requerido.').max(200),
  label: z.string().trim().min(1, 'Nombre de salida requerido.').max(200),
  assigned_deck: z.enum(['', 'primary', 'secondary']).optional().default(''),
});

export const AudioCommandSchema = z.object({
  deck: AudioDeckEnum,
  patch: z
    .object({
      status: z.enum(['playing', 'paused', 'stopped']).optional(),
      volume: z.number().min(0).max(100).optional(),
      muted: z.boolean().optional(),
      loop: z.boolean().optional(),
      continuous: z.boolean().optional(),
      fadeMs: z.number().int().min(0).max(10000).optional(),
      outputDeviceId: z.string().optional(),
      outputDeviceLabel: z.string().optional(),
      playlistId: z.string().nullable().optional(),
      playlistName: z.string().optional(),
      positionSec: z.number().min(0).optional(),
    })
    .passthrough()
    .default({}),
});

export const BackupRestoreSchema = z.object({
  version: z.string().optional(),
  exportedAt: z.string().optional(),
  church: z.string().optional(),
  tables: z.object({
    Songs: z.array(z.record(z.string(), z.unknown())).optional(),
    SongSections: z.array(z.record(z.string(), z.unknown())).optional(),
    Events: z.array(z.record(z.string(), z.unknown())).optional(),
    Ministries: z.array(z.record(z.string(), z.unknown())).optional(),
    Presentations: z.array(z.record(z.string(), z.unknown())).optional(),
    Slides: z.array(z.record(z.string(), z.unknown())).optional(),
    EventItems: z.array(z.record(z.string(), z.unknown())).optional(),
    MediaAssets: z.array(z.record(z.string(), z.unknown())).optional(),
    AudioPlaylists: z.array(z.record(z.string(), z.unknown())).optional(),
    ObsTemplates: z.array(z.record(z.string(), z.unknown())).optional(),
    StageLayouts: z.array(z.record(z.string(), z.unknown())).optional(),
  }),
});

export const SettingsUpdateSchema = z.object({
  settings: z.record(z.string(), z.string()),
});

// Inferred TypeScript Types
export type UserRow = z.infer<typeof UserRowSchema>;
export type ProfileRow = z.infer<typeof ProfileRowSchema>;
export type RoleRow = z.infer<typeof RoleRowSchema>;
export type PermissionRow = z.infer<typeof PermissionRowSchema>;
export type RolePermissionRow = z.infer<typeof RolePermissionRowSchema>;
export type UserRoleRow = z.infer<typeof UserRoleRowSchema>;
export type MinistryRow = z.infer<typeof MinistryRowSchema>;
export type MinistryMemberRow = z.infer<typeof MinistryMemberRowSchema>;
export type EventRow = z.infer<typeof EventRowSchema>;
export type EventMemberRow = z.infer<typeof EventMemberRowSchema>;
export type EventItemRow = z.infer<typeof EventItemRowSchema>;
export type SongRow = z.infer<typeof SongRowSchema>;
export type SongSectionRow = z.infer<typeof SongSectionRowSchema>;
export type BibleVersionRow = z.infer<typeof BibleVersionRowSchema>;
export type BibleBookRow = z.infer<typeof BibleBookRowSchema>;
export type BibleVerseRow = z.infer<typeof BibleVerseRowSchema>;
export type PresentationRow = z.infer<typeof PresentationRowSchema>;
export type SlideRow = z.infer<typeof SlideRowSchema>;
export type MediaAssetRow = z.infer<typeof MediaAssetRowSchema>;
export type PlaylistRow = z.infer<typeof PlaylistRowSchema>;
export type PlaylistItemRow = z.infer<typeof PlaylistItemRowSchema>;
export type ObsTemplateRow = z.infer<typeof ObsTemplateRowSchema>;
export type ObsSessionRow = z.infer<typeof ObsSessionRowSchema>;
export type StageLayoutRow = z.infer<typeof StageLayoutRowSchema>;
export type StageMessageRow = z.infer<typeof StageMessageRowSchema>;
export type StageSessionRow = z.infer<typeof StageSessionRowSchema>;
export type StageTimerRow = z.infer<typeof StageTimerRowSchema>;
export type AudioPlayerRow = z.infer<typeof AudioPlayerRowSchema>;
export type AudioOutputRow = z.infer<typeof AudioOutputRowSchema>;
export type AudioPlaylistRow = z.infer<typeof AudioPlaylistRowSchema>;
export type AudioQueueRow = z.infer<typeof AudioQueueRowSchema>;
export type AudioSessionRow = z.infer<typeof AudioSessionRowSchema>;
export type DriveConnectionRow = z.infer<typeof DriveConnectionRowSchema>;
export type SyncQueueRow = z.infer<typeof SyncQueueRowSchema>;
export type AuditLogRow = z.infer<typeof AuditLogRowSchema>;
export type SettingRow = z.infer<typeof SettingRowSchema>;

// ============================================================================
// VALIDATION HELPER
// ============================================================================
export function parseWithSchema<T>(
  schema: z.ZodType<T>,
  payload: unknown
): { success: true; data: T } | { success: false; error: string } {
  const result = schema.safeParse(payload);
  if (result.success) {
    return { success: true, data: result.data };
  }
  const issues = result.error.issues
    .slice(0, 3)
    .map((issue) => {
      const field = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
      return `${field}${issue.message}`;
    })
    .join(' · ');
  return {
    success: false,
    error: issues || 'Datos de entrada inválidos según el esquema.',
  };
}

// ============================================================================
// COMPLETE 36-ENTITY SQLITE SCHEMA MANIFEST & ENGINE COMPATIBILITY CHECK
// ============================================================================

export interface SqliteEntitySpec {
  table: string;
  domain: string;
  schema: z.ZodObject<any>;
  requiredColumns: string[];
}

export const SQLITE_ENTITY_REGISTRY: SqliteEntitySpec[] = [
  { table: 'Users', domain: 'Identidad & RBAC', schema: UserRowSchema, requiredColumns: ['id', 'email', 'password_hash', 'is_active', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'Profiles', domain: 'Identidad & RBAC', schema: ProfileRowSchema, requiredColumns: ['id', 'user_id', 'display_name', 'phone', 'avatar_url', 'preferred_surface', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'Roles', domain: 'Identidad & RBAC', schema: RoleRowSchema, requiredColumns: ['id', 'slug', 'name', 'description', 'is_system', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'Permissions', domain: 'Identidad & RBAC', schema: PermissionRowSchema, requiredColumns: ['id', 'module', 'action', 'description', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'RolePermissions', domain: 'Identidad & RBAC', schema: RolePermissionRowSchema, requiredColumns: ['id', 'role_id', 'permission_id', 'scope_ministry_id', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'UserRoles', domain: 'Identidad & RBAC', schema: UserRoleRowSchema, requiredColumns: ['id', 'user_id', 'role_id', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'Ministries', domain: 'Ministerios & Eventos', schema: MinistryRowSchema, requiredColumns: ['id', 'name', 'description', 'leader_user_id', 'color_hex', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'MinistryMembers', domain: 'Ministerios & Eventos', schema: MinistryMemberRowSchema, requiredColumns: ['id', 'ministry_id', 'user_id', 'member_role', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'Events', domain: 'Ministerios & Eventos', schema: EventRowSchema, requiredColumns: ['id', 'name', 'event_date', 'event_time', 'ministry_id', 'responsible_user_id', 'status', 'screen_config_json', 'audio_config_json', 'notes', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'EventMembers', domain: 'Ministerios & Eventos', schema: EventMemberRowSchema, requiredColumns: ['id', 'event_id', 'user_id', 'member_name', 'role_label', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'EventItems', domain: 'Ministerios & Eventos', schema: EventItemRowSchema, requiredColumns: ['id', 'event_id', 'item_type', 'reference_id', 'title', 'subtitle', 'payload_json', 'sort_order', 'duration_sec', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'Songs', domain: 'Bibliotecas', schema: SongRowSchema, requiredColumns: ['id', 'title', 'author', 'musical_key', 'bpm', 'category', 'background_url', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'SongSections', domain: 'Bibliotecas', schema: SongSectionRowSchema, requiredColumns: ['id', 'song_id', 'section_type', 'label', 'lyrics', 'chords', 'sort_order', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'BibleVersions', domain: 'Bibliotecas', schema: BibleVersionRowSchema, requiredColumns: ['id', 'code', 'name', 'language', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'BibleBooks', domain: 'Bibliotecas', schema: BibleBookRowSchema, requiredColumns: ['id', 'version_id', 'name', 'short_name', 'testament', 'book_order', 'chapters_count', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'BibleVerses', domain: 'Bibliotecas', schema: BibleVerseRowSchema, requiredColumns: ['id', 'version_id', 'book_id', 'chapter', 'verse', 'text', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'Presentations', domain: 'Bibliotecas', schema: PresentationRowSchema, requiredColumns: ['id', 'title', 'description', 'aspect_ratio', 'ministry_id', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'Slides', domain: 'Bibliotecas', schema: SlideRowSchema, requiredColumns: ['id', 'presentation_id', 'title', 'body', 'notes', 'background_url', 'layout_type', 'render_mode', 'slide_image_url', 'canvas_json', 'sort_order', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'MediaAssets', domain: 'Multimedia', schema: MediaAssetRowSchema, requiredColumns: ['id', 'title', 'media_type', 'source_type', 'url', 'mime_type', 'file_size', 'duration_sec', 'category', 'tags', 'drive_file_id', 'youtube_id', 'offline_cached', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'Playlists', domain: 'Multimedia', schema: PlaylistRowSchema, requiredColumns: ['id', 'name', 'description', 'playlist_type', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'PlaylistItems', domain: 'Multimedia', schema: PlaylistItemRowSchema, requiredColumns: ['id', 'playlist_id', 'media_asset_id', 'sort_order', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'ObsTemplates', domain: 'Superficies en Vivo', schema: ObsTemplateRowSchema, requiredColumns: ['id', 'name', 'style_json', 'is_default', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'ObsSessions', domain: 'Superficies en Vivo', schema: ObsSessionRowSchema, requiredColumns: ['id', 'template_id', 'is_visible', 'active_content_json', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'StageLayouts', domain: 'Superficies en Vivo', schema: StageLayoutRowSchema, requiredColumns: ['id', 'profile_key', 'name', 'config_json', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'StageMessages', domain: 'Superficies en Vivo', schema: StageMessageRowSchema, requiredColumns: ['id', 'message_text', 'sender_user_id', 'sender_name', 'priority', 'target_profile', 'requires_ack', 'acked_by_json', 'acked_at', 'is_active', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'StageSessions', domain: 'Superficies en Vivo', schema: StageSessionRowSchema, requiredColumns: ['id', 'active_profile', 'state_json', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'StageTimers', domain: 'Superficies en Vivo', schema: StageTimerRowSchema, requiredColumns: ['id', 'label', 'mode', 'duration_sec', 'remaining_sec', 'running', 'started_at', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'AudioPlayers', domain: 'Doble Audio', schema: AudioPlayerRowSchema, requiredColumns: ['id', 'deck', 'volume', 'muted', 'loop_enabled', 'continuous_enabled', 'fade_ms', 'output_id', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'AudioOutputs', domain: 'Doble Audio', schema: AudioOutputRowSchema, requiredColumns: ['id', 'device_id', 'label', 'platform', 'is_default', 'assigned_deck', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'AudioPlaylists', domain: 'Doble Audio', schema: AudioPlaylistRowSchema, requiredColumns: ['id', 'name', 'category', 'description', 'items_json', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'AudioQueue', domain: 'Doble Audio', schema: AudioQueueRowSchema, requiredColumns: ['id', 'deck', 'media_asset_id', 'title', 'url', 'sort_order', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'AudioSessions', domain: 'Doble Audio', schema: AudioSessionRowSchema, requiredColumns: ['id', 'deck', 'status', 'current_track_json', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'DriveConnections', domain: 'Nube & Gobierno', schema: DriveConnectionRowSchema, requiredColumns: ['id', 'user_id', 'account_email', 'folder_id', 'folder_name', 'status', 'last_sync_at', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'SyncQueue', domain: 'Nube & Gobierno', schema: SyncQueueRowSchema, requiredColumns: ['id', 'entity_type', 'entity_id', 'operation', 'payload_json', 'entity_version', 'status', 'conflict_info', 'synced_at', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'AuditLogs', domain: 'Nube & Gobierno', schema: AuditLogRowSchema, requiredColumns: ['id', 'user_id', 'user_email', 'action', 'entity_type', 'entity_id', 'details_json', 'ip_address', 'version', 'created_at', 'updated_at', 'deleted_at'] },
  { table: 'Settings', domain: 'Nube & Gobierno', schema: SettingRowSchema, requiredColumns: ['id', 'key', 'value_encrypted', 'is_secret', 'description', 'version', 'created_at', 'updated_at', 'deleted_at'] },
];

export interface SqliteCompatibilityReport {
  ok: boolean;
  engine: 'better-sqlite3';
  sqliteVersion: string;
  journalMode: string;
  foreignKeys: boolean;
  integrity: string;
  totalEntities: number;
  verifiedEntities: number;
  indexCount: number;
  missingTables: string[];
  missingColumns: { table: string; columns: string[] }[];
  entities: {
    table: string;
    domain: string;
    rowCount: number;
    columnCount: number;
    schemaValid: boolean;
  }[];
  checkedAt: string;
}

export function verifySqliteCompatibility(database: Database.Database): SqliteCompatibilityReport {
  // Ensure optimal local-first SQLite engine settings
  database.pragma('journal_mode = WAL');
  database.pragma('foreign_keys = ON');
  database.pragma('synchronous = NORMAL');
  database.pragma('busy_timeout = 5000');
  database.pragma('temp_store = MEMORY');

  const sqliteVersionRow = database.prepare('SELECT sqlite_version() as v').get() as { v: string };
  const journalMode = String(database.pragma('journal_mode', { simple: true }) || 'unknown');
  const foreignKeys = Boolean(database.pragma('foreign_keys', { simple: true }));
  const integrity = String(database.pragma('quick_check', { simple: true }) || 'unknown');

  const existingTablesRows = database
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
    .all() as { name: string }[];
  const existingTableSet = new Set(existingTablesRows.map((r) => r.name));

  const indexCountRow = database
    .prepare(`SELECT COUNT(*) as c FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'`)
    .get() as { c: number };

  const missingTables: string[] = [];
  const missingColumns: { table: string; columns: string[] }[] = [];
  const entities: SqliteCompatibilityReport['entities'] = [];

  for (const spec of SQLITE_ENTITY_REGISTRY) {
    if (!existingTableSet.has(spec.table)) {
      missingTables.push(spec.table);
      entities.push({
        table: spec.table,
        domain: spec.domain,
        rowCount: 0,
        columnCount: 0,
        schemaValid: false,
      });
      continue;
    }

    const colInfos = database.prepare(`PRAGMA table_info("${spec.table}")`).all() as { name: string }[];
    const colSet = new Set(colInfos.map((c) => c.name));
    const missing = spec.requiredColumns.filter((col) => !colSet.has(col));
    if (missing.length > 0) {
      missingColumns.push({ table: spec.table, columns: missing });
    }

    const countRow = database.prepare(`SELECT COUNT(*) as c FROM "${spec.table}"`).get() as { c: number };

    // Validate latest sample row against Zod entity schema when rows exist
    let sampleValid = true;
    if (countRow.c > 0) {
      const sample = database.prepare(`SELECT * FROM "${spec.table}" LIMIT 1`).get();
      const parsed = spec.schema.safeParse(sample);
      if (!parsed.success) {
        sampleValid = false;
      }
    }

    entities.push({
      table: spec.table,
      domain: spec.domain,
      rowCount: countRow.c,
      columnCount: colInfos.length,
      schemaValid: missing.length === 0 && sampleValid,
    });
  }

  const verifiedEntities = entities.filter((e) => e.schemaValid).length;
  const ok =
    missingTables.length === 0 &&
    missingColumns.length === 0 &&
    integrity === 'ok' &&
    foreignKeys &&
    verifiedEntities === SQLITE_ENTITY_REGISTRY.length;

  return {
    ok,
    engine: 'better-sqlite3',
    sqliteVersion: sqliteVersionRow.v,
    journalMode,
    foreignKeys,
    integrity,
    totalEntities: SQLITE_ENTITY_REGISTRY.length,
    verifiedEntities,
    indexCount: indexCountRow.c,
    missingTables,
    missingColumns,
    entities,
    checkedAt: new Date().toISOString(),
  };
}
