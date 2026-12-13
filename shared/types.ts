export type RoleSlug =
  | 'admin_total'
  | 'admin_limitado'
  | 'moderador'
  | 'pastor'
  | 'lider_ministerio'
  | 'operador_audiovisual'
  | 'colaborador';

export type AppModule =
  | 'dashboard'
  | 'songs'
  | 'bibles'
  | 'presentations'
  | 'images'
  | 'videos'
  | 'announcements'
  | 'audio'
  | 'youtube'
  | 'drive'
  | 'events'
  | 'ministries'
  | 'users'
  | 'roles'
  | 'projection'
  | 'obs'
  | 'stage'
  | 'sync'
  | 'settings'
  | 'audit';

export type PermissionAction = 'view' | 'create' | 'edit' | 'delete' | 'operate' | 'approve';

export type SurfacePath = '/' | '/projection' | '/obs/lyrics' | '/stage' | '/audio/secondary';

export type UiTheme = 'original' | 'minimalist' | 'colorful';

export type StageProfile = 'pastor' | 'musicos' | 'produccion';

export type ProjectionMode = 'idle' | 'live' | 'blackout' | 'clear_text' | 'logo' | 'freeze';

export type ProjectionTransition = 'fade' | 'slide-up' | 'slide-left' | 'zoom' | 'blur' | 'none';

export type ProjectionFontFamily =
  | 'Outfit'
  | 'Plus Jakarta Sans'
  | 'Montserrat'
  | 'Bebas Neue'
  | 'Oswald'
  | 'Playfair Display'
  | 'Cormorant Garamond'
  | 'Lora'
  | 'Cinzel'
  | 'JetBrains Mono';

export const PROJECTION_FONT_OPTIONS: Array<{
  value: ProjectionFontFamily;
  label: string;
  category: string;
}> = [
  { value: 'Outfit', label: 'Outfit', category: 'Geométrica Moderna' },
  { value: 'Plus Jakarta Sans', label: 'Plus Jakarta Sans', category: 'Broadcast Limpia' },
  { value: 'Montserrat', label: 'Montserrat', category: 'Impacto Escenario' },
  { value: 'Bebas Neue', label: 'Bebas Neue', category: 'Titulares Condensados' },
  { value: 'Oswald', label: 'Oswald', category: 'Condensada Editorial' },
  { value: 'Playfair Display', label: 'Playfair Display', category: 'Serif Elegante' },
  { value: 'Cormorant Garamond', label: 'Cormorant Garamond', category: 'Serif Solemne' },
  { value: 'Lora', label: 'Lora', category: 'Serif Lectura' },
  { value: 'Cinzel', label: 'Cinzel', category: 'Serif Majestuosa' },
  { value: 'JetBrains Mono', label: 'JetBrains Mono', category: 'Monoespaciada' },
];

export type LyricsSplitMode = 'full' | '1-line' | '2-lines' | '4-lines';
export type ProjectionTextPosition = 'center' | 'lower-third' | 'top';
export type ProjectionTextAlign = 'center' | 'left' | 'right';
export type ProjectionTextBackdrop = 'shadow' | 'box' | 'gradient';
export type ProjectionTextTransform = 'none' | 'uppercase';

export interface UserSessionInfo {
  id: string;
  email: string;
  displayName: string;
  avatarUrl?: string | null;
  roles: { id: string; slug: RoleSlug; name: string }[];
  ministries: { id: string; name: string; roleInMinistry: string }[];
  permissions: Record<string, string[]>;
}

export type VideoCommandAction = 'play' | 'pause' | 'restart' | 'seek';

export interface VideoTransportCommand {
  seq: number;
  action: VideoCommandAction;
  timeSec?: number;
}

export type SlideRenderMode = 'text' | 'image_slide' | 'canvas';

export type SlideShapeKind = 'rect' | 'round-rect' | 'circle' | 'line' | 'pill-badge';

export interface SlideBackgroundConfig {
  type: 'color' | 'gradient' | 'image' | 'video';
  color?: string;
  gradientFrom?: string;
  gradientTo?: string;
  gradientAngle?: number;
  imageUrl?: string;
  videoUrl?: string;
  overlayDarkness?: number; // 0..90
}

export interface SlideElementBase {
  id: string;
  name: string;
  type: 'text' | 'shape' | 'image';
  x: number; // 0..1920
  y: number; // 0..1080
  width: number;
  height: number;
  rotation?: number;
  opacity?: number; // 0..1
  zIndex: number;
  visible: boolean;
  locked: boolean;
}

export interface SlideTextElement extends SlideElementBase {
  type: 'text';
  text: string;
  fontFamily: ProjectionFontFamily;
  fontSize: number;
  fontWeight: 'normal' | 'semibold' | 'bold' | 'extrabold';
  fontStyle: 'normal' | 'italic';
  textAlign: 'left' | 'center' | 'right';
  verticalAlign?: 'top' | 'middle' | 'bottom';
  color: string;
  backgroundColor?: string;
  borderRadius?: number;
  padding?: number;
  lineHeight?: number;
  letterSpacing?: number;
  textShadow?: boolean;
}

export interface SlideShapeElement extends SlideElementBase {
  type: 'shape';
  shape: SlideShapeKind;
  fillColor: string;
  borderColor?: string;
  borderWidth?: number;
  borderRadius?: number;
}

export interface SlideImageElement extends SlideElementBase {
  type: 'image';
  src: string;
  fit: 'contain' | 'cover';
  borderRadius?: number;
  borderColor?: string;
  borderWidth?: number;
}

export type SlideElement = SlideTextElement | SlideShapeElement | SlideImageElement;

export interface SlideCanvasData {
  version: 1;
  width: 1920;
  height: 1080;
  background: SlideBackgroundConfig;
  elements: SlideElement[];
}

export function parseSlideCanvasJson(raw?: unknown): SlideCanvasData | null {
  if (!raw) return null;
  if (typeof raw === 'object') {
    const obj = raw as SlideCanvasData;
    if (obj && obj.background && Array.isArray(obj.elements)) return obj;
    return null;
  }
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as SlideCanvasData;
      if (parsed && parsed.background && Array.isArray(parsed.elements)) return parsed;
    } catch {
      return null;
    }
  }
  return null;
}

export function extractSlideSummaryText(slide: {
  title?: string;
  body?: string;
  canvas_json?: unknown;
  render_mode?: SlideRenderMode | string;
}): string {
  const canvas = parseSlideCanvasJson(slide?.canvas_json);
  if (canvas && canvas.elements.length > 0) {
    const texts = canvas.elements
      .filter((el): el is SlideTextElement => el.type === 'text' && el.visible !== false)
      .sort((a, b) => a.y - b.y)
      .map((el) => el.text.trim())
      .filter(Boolean);
    if (texts.length > 0) return texts.join('\n');
  }
  return (slide?.body || slide?.title || '').trim();
}

export interface ProjectionState {
  mode: ProjectionMode;
  itemType: 'song' | 'bible' | 'slide' | 'image' | 'video' | 'youtube' | 'welcome' | null;
  itemId: string | null;
  title: string;
  subtitle: string;
  content: string;
  chords?: string;
  reference: string;
  sectionLabel: string;
  slideIndex: number;
  totalSlides: number;
  nextLabel: string;
  nextContent: string;
  nextItemTitle: string;
  backgroundUrl: string;
  backgroundMediaType?: 'image' | 'video';
  slideRenderMode?: SlideRenderMode;
  slideImageUrl?: string;
  slideCanvas?: SlideCanvasData | null;
  mediaType: 'image' | 'video' | 'youtube' | 'none';
  mediaUrl: string;
  youtubeId: string;
  transition?: ProjectionTransition;
  transitionMs?: number;
  bgDarkness?: number;
  bgBrightness?: number;
  fontFamily?: ProjectionFontFamily;
  fontSize?: number;
  referenceFontSize?: number;
  textColor?: string;
  textAlign?: ProjectionTextAlign;
  textPosition?: ProjectionTextPosition;
  textTransform?: ProjectionTextTransform;
  textBackdrop?: ProjectionTextBackdrop;
  lyricsSplitMode?: LyricsSplitMode;
  showSongMeta?: boolean;
  resolution?: string;
  videoPlaying?: boolean;
  videoMuted?: boolean;
  videoVolume?: number;
  videoLoop?: boolean;
  videoCommand?: VideoTransportCommand | null;
  videoPositionSec?: number;
  videoDurationSec?: number;
  videoAutoplayMuted?: boolean;
  activeEventId: string | null;
  activeEventName: string;
  activeEventItemIndex: number;
  closeRequestedAt?: string;
  updatedAt: string;
}

export interface ObsStyleConfig {
  position: 'lower-third' | 'center' | 'top-banner';
  fontFamily: ProjectionFontFamily;
  fontSize: number;
  fontWeight?: 'normal' | 'semibold' | 'bold' | 'extrabold';
  fontStyle?: 'normal' | 'italic';
  textTransform?: 'none' | 'uppercase';
  lineMode?: 'auto' | '2-lines';
  textColor: string;
  accentColor: string;
  bgOpacity: number;
  bgColor: string;
  textShadow: boolean;
  animation: 'fade' | 'slide-up' | 'blur' | 'none';
  showReference: boolean;
  showAccentLine?: boolean;
}

export interface ObsState {
  visible: boolean;
  templateId: string;
  templateName: string;
  style: ObsStyleConfig;
  updatedAt: string;
}

export interface StageMessageItem {
  id: string;
  text: string;
  senderName: string;
  priority: 'normal' | 'urgent';
  targetProfile: StageProfile | 'all';
  requiresAck: boolean;
  ackedBy: string[];
  ackedAt: string | null;
  createdAt: string;
  active: boolean;
}

export interface StageTimerItem {
  id: string;
  label: string;
  mode: 'countdown' | 'countup';
  durationSec: number;
  remainingSec: number;
  running: boolean;
  startedAt: string | null;
  updatedAt: string;
}

export interface StageState {
  activeProfile: StageProfile;
  showClock: boolean;
  showNextStanza: boolean;
  showNextItem: boolean;
  showChords: boolean;
  marqueeSpeedSec?: number;
  fontSize?: number;
  messages: StageMessageItem[];
  timers: StageTimerItem[];
  updatedAt: string;
}

export interface AudioTrackItem {
  id: string;
  title: string;
  artist: string;
  category: 'ambiental' | 'bienvenida' | 'oracion' | 'transicion' | 'video' | 'general';
  url: string;
  durationSec: number;
  synthPreset?: 'warm-pad' | 'soft-piano' | 'strings-amber' | 'deep-worship';
}

export interface AudioDeckState {
  deck: 'primary' | 'secondary';
  status: 'playing' | 'paused' | 'stopped';
  currentTrack: AudioTrackItem | null;
  playlistId: string | null;
  playlistName: string;
  volume: number; // 0..100
  muted: boolean;
  loop: boolean;
  continuous: boolean;
  fadeMs: number;
  outputDeviceId: string;
  outputDeviceLabel: string;
  positionSec: number;
  queue: AudioTrackItem[];
  updatedAt: string;
}

export interface LiveBroadcastState {
  uiTheme?: UiTheme;
  projection: ProjectionState;
  obs: ObsState;
  stage: StageState;
  audio: {
    primary: AudioDeckState;
    secondary: AudioDeckState;
  };
  connectedSurfaces: {
    operator: number;
    projection: number;
    obs: number;
    stage: number;
    audio: number;
  };
}

export const STAGE_MARQUEE_PRESETS = [5, 10, 20, 30] as const;
export const DEFAULT_STAGE_MARQUEE_SPEED_SEC = 10;

export const STAGE_PROFILE_LABELS_ES: Record<StageProfile | 'all', string> = {
  all: 'Toda la tarima',
  pastor: 'Pastor',
  musicos: 'Músicos',
  produccion: 'Producción',
};

export const MODULE_LABELS_ES: Record<string, string> = {
  dashboard: 'Resumen',
  songs: 'Canciones',
  bibles: 'Biblias',
  presentations: 'Presentaciones',
  images: 'Imágenes',
  videos: 'Videos',
  announcements: 'Anuncios',
  audio: 'Audio',
  youtube: 'YouTube',
  drive: 'Google Drive',
  events: 'Eventos',
  ministries: 'Ministerios',
  users: 'Usuarios',
  roles: 'Roles',
  projection: 'Proyección',
  obs: 'Transmisión OBS',
  stage: 'Tarima',
  sync: 'Sincronización',
  settings: 'Configuración',
  audit: 'Auditoría',
};

export const PERMISSION_ACTION_LABELS_ES: Record<string, string> = {
  view: 'Ver',
  create: 'Crear',
  edit: 'Editar',
  delete: 'Eliminar',
  operate: 'Operar',
  approve: 'Aprobar',
};

export const EVENT_STATUS_LABELS_ES: Record<string, string> = {
  draft: 'Borrador',
  approved: 'Aprobado',
  live: 'En Vivo',
  archived: 'Archivado',
};

export const ITEM_TYPE_LABELS_ES: Record<string, string> = {
  song: 'Canción',
  presentation: 'Presentación',
  slide: 'Diapositiva',
  bible: 'Biblia',
  image: 'Imagen',
  video: 'Video',
  announcement: 'Anuncio',
  youtube: 'YouTube',
  welcome: 'Bienvenida',
};

export const TRANSITION_LABELS_ES: Record<string, string> = {
  fade: 'Desvanecer',
  'slide-up': 'Subir',
  'slide-left': 'Deslizar',
  zoom: 'Acercar',
  blur: 'Difuminar',
  none: 'Fijo (Corte)',
};

export const SYNC_OP_LABELS_ES: Record<string, string> = {
  create: 'Crear',
  update: 'Actualizar',
  delete: 'Eliminar',
};

export const ENTITY_TYPE_LABELS_ES: Record<string, string> = {
  Songs: 'Canciones',
  SongSections: 'Secciones de Canción',
  Presentations: 'Presentaciones',
  Slides: 'Diapositivas',
  Events: 'Eventos',
  EventItems: 'Elementos de Evento',
  Ministries: 'Ministerios',
  MediaAssets: 'Biblioteca Multimedia',
  AudioPlaylists: 'Listas de Audio',
  AudioPlayers: 'Reproductores de Audio',
  ObsTemplates: 'Plantillas OBS',
  StageLayouts: 'Diseños de Tarima',
  StageMessages: 'Mensajes de Tarima',
  StageTimers: 'Temporizadores de Tarima',
  Users: 'Usuarios',
  Roles: 'Roles',
  Permissions: 'Permisos',
  Settings: 'Configuración',
  SyncQueue: 'Cola de Sincronización',
  BibleVersions: 'Versiones Bíblicas',
  BibleBooks: 'Libros Bíblicos',
  BibleVerses: 'Versículos Bíblicos',
  System: 'Sistema',
};

export const AUDIT_ACTION_LABELS_ES: Record<string, string> = {
  LOGIN: 'Inicio de sesión',
  BOOTSTRAP_ADMIN: 'Configuración inicial de administrador',
  CREATE_SONG: 'Crear canción',
  UPDATE_SONG: 'Actualizar canción',
  DELETE_SONG: 'Eliminar canción',
  CREATE_EVENT: 'Crear evento',
  UPDATE_EVENT: 'Actualizar evento',
  DELETE_EVENT: 'Eliminar evento',
  DUPLICATE_EVENT: 'Duplicar evento',
  UPDATE_EVENT_STATUS: 'Cambiar estado de evento',
  STAGE_MESSAGE: 'Enviar mensaje a tarima',
  CREATE_USER: 'Crear usuario',
  UPDATE_USER_ROLE: 'Actualizar rol de usuario',
  TOGGLE_PERMISSION: 'Cambiar permiso de rol',
  UPLOAD_MEDIA: 'Subir multimedia',
  DELETE_MEDIA: 'Eliminar multimedia',
  CREATE_PRESENTATION: 'Crear presentación',
  UPDATE_PRESENTATION: 'Actualizar presentación',
  DELETE_PRESENTATION: 'Eliminar presentación',
  IMPORT_PRESENTATION: 'Importar presentación (PDF/PPT)',
  ADD_YOUTUBE: 'Agregar video de YouTube',
  REGISTER_USER: 'Registro de nuevo usuario',
  IMPORT_DRIVE_MEDIA: 'Importar desde Google Drive',
  SYNC_CLOUD: 'Sincronizar en la nube',
  EXPORT_BACKUP: 'Exportar respaldo',
  RESTORE_BACKUP: 'Restaurar respaldo',
  UPDATE_SETTINGS: 'Actualizar configuración',
};

export interface YouTubeSearchResult {
  videoId: string;
  title: string;
  channel: string;
  duration: string;
  views: string;
  thumbnail: string;
  url: string;
}

export const STAGE_PRESET_MESSAGES: string[] = [
  'Prepararse',
  'Comenzamos en cinco minutos',
  'Estamos en vivo',
  'Repetir coro',
  'Preparar siguiente canción',
  'Pasar a siguiente diapositiva',
  'Tiempo agotado',
  'Esperar indicaciones',
];

export interface WsVideoTelemetryPayload {
  positionSec?: number;
  durationSec?: number;
  playing?: boolean;
  autoplayMuted?: boolean;
}

export interface WsVideoCommandPayload {
  action?: VideoCommandAction;
  timeSec?: number;
  muted?: boolean;
  volume?: number;
  loop?: boolean;
}

export interface WsStageTimerPayload {
  action?: 'start' | 'pause' | 'reset' | 'create' | 'delete';
  id?: string;
  label?: string;
  mode?: 'countdown' | 'countup';
  durationSec?: number;
  running?: boolean;
}

export interface WsStageMessagePayload {
  text?: string;
  priority?: 'normal' | 'urgent';
  targetProfile?: StageProfile | 'all';
  requiresAck?: boolean;
}

export interface WsAudioCommandPayload {
  deck?: 'primary' | 'secondary';
  patch?: Record<string, unknown>;
}

export type WsIncomingFrame =
  | { event: 'auth'; token?: string; key?: string; payload?: Record<string, unknown> }
  | { event: 'projection:set'; payload?: Record<string, unknown>; token?: string; key?: string }
  | { event: 'projection:mode'; payload?: { mode?: ProjectionMode }; token?: string; key?: string }
  | { event: 'projection:video_command'; payload?: WsVideoCommandPayload; token?: string; key?: string }
  | { event: 'projection:video_telemetry'; payload?: WsVideoTelemetryPayload; token?: string; key?: string }
  | { event: 'obs:update'; payload?: Record<string, unknown>; token?: string; key?: string }
  | { event: 'stage:profile'; payload?: Record<string, unknown>; token?: string; key?: string }
  | { event: 'stage:message'; payload?: WsStageMessagePayload; token?: string; key?: string }
  | { event: 'stage:message_clear'; payload?: { id?: string }; token?: string; key?: string }
  | { event: 'stage:message_ack'; payload?: { id?: string; reader?: string }; token?: string; key?: string }
  | { event: 'stage:timer'; payload?: WsStageTimerPayload; token?: string; key?: string }
  | { event: 'audio:command'; payload?: WsAudioCommandPayload; token?: string; key?: string };

export type WsOutgoingFrame =
  | { event: 'auth:required'; payload?: { message?: string } }
  | { event: 'error'; payload: string }
  | { event: 'state:init' | 'state:sync'; payload: LiveBroadcastState }
  | { event: 'projection:updated'; payload: ProjectionState }
  | { event: 'projection:video_telemetry'; payload: WsVideoTelemetryPayload }
  | { event: 'obs:updated'; payload: ObsState }
  | { event: 'stage:updated'; payload: StageState }
  | { event: 'stage:timers'; payload: StageTimerItem[] }
  | { event: 'audio:updated'; payload: LiveBroadcastState['audio'] }
  | { event: 'clients:presence'; payload: LiveBroadcastState['connectedSurfaces'] }
  | { event: 'ui:theme'; payload?: { uiTheme?: UiTheme } };

