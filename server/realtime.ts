import type http from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import { authenticateFromToken, getSettingValue, userHasPermission } from './auth';
import { timingSafeEqualStrings } from './crypto';
import { db, nowIso, uuid, writeAuditLog } from './db';
import {
  DEFAULT_STAGE_MARQUEE_SPEED_SEC,
  type AudioDeckState,
  type LiveBroadcastState,
  type ObsStyleConfig,
  type ProjectionMode,
  type ProjectionState,
  type StageMessageItem,
  type StageProfile,
  type StageTimerItem,
  type UiTheme,
  type UserSessionInfo,
} from '../shared/types';

function isSafeRealtimeUrl(rawUrl: string): boolean {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
  if (/^data:(image\/(png|jpeg|jpg|webp|gif|bmp|avif)|audio\/(mpeg|mp3|wav|x-wav|wave|aac|mp4|x-m4a|ogg|flac|webm)|video\/(mp4|webm|quicktime|ogg|x-matroska|x-m4v));base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
    return true;
  }
  try {
    const u = new URL(trimmed);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

function sanitizeRealtimeUrl(rawUrl: unknown, fallback = ''): string {
  const str = String(rawUrl || '').trim();
  if (!str) return fallback;
  return isSafeRealtimeUrl(str) ? str : fallback;
}

function sanitizeCanvasData(rawCanvas: any): any {
  if (!rawCanvas || typeof rawCanvas !== 'object') return null;
  const copy: any = { ...rawCanvas };
  if (copy.background && typeof copy.background === 'object') {
    copy.background = {
      ...copy.background,
      ...(copy.background.imageUrl !== undefined
        ? { imageUrl: sanitizeRealtimeUrl(copy.background.imageUrl, '') }
        : {}),
    };
  }
  if (Array.isArray(copy.elements)) {
    copy.elements = copy.elements.slice(0, 120).map((el: any) =>
      el && el.type === 'image' && el.src !== undefined ? { ...el, src: sanitizeRealtimeUrl(el.src, '') } : el
    );
  }
  return copy;
}

function sanitizeYoutubeId(raw: unknown): string {
  const s = String(raw || '').trim();
  return /^[a-zA-Z0-9_-]{6,20}$/.test(s) ? s : '';
}

function sanitizeProjectionPatch(raw: Record<string, any>, fallback: ProjectionState): Partial<ProjectionState> {
  const patch: Partial<ProjectionState> = {};
  if (raw.mode === 'idle' || raw.mode === 'live' || raw.mode === 'blackout' || raw.mode === 'clear-text') {
    patch.mode = raw.mode;
  }
  if (raw.itemType === 'welcome' || raw.itemType === 'song' || raw.itemType === 'bible' || raw.itemType === 'slide' || raw.itemType === 'image' || raw.itemType === 'video' || raw.itemType === 'youtube') {
    patch.itemType = raw.itemType;
  }
  if (raw.itemId !== undefined) patch.itemId = raw.itemId === null ? null : String(raw.itemId).slice(0, 128);
  if (typeof raw.title === 'string') patch.title = raw.title.slice(0, 240);
  if (typeof raw.subtitle === 'string') patch.subtitle = raw.subtitle.slice(0, 400);
  if (typeof raw.content === 'string') patch.content = raw.content.slice(0, 12000);
  if (typeof raw.chords === 'string') patch.chords = raw.chords.slice(0, 8000);
  if (typeof raw.reference === 'string') patch.reference = raw.reference.slice(0, 200);
  if (typeof raw.sectionLabel === 'string') patch.sectionLabel = raw.sectionLabel.slice(0, 120);
  if (typeof raw.slideIndex === 'number' && Number.isFinite(raw.slideIndex)) patch.slideIndex = Math.max(0, Math.min(500, Math.floor(raw.slideIndex)));
  if (typeof raw.totalSlides === 'number' && Number.isFinite(raw.totalSlides)) patch.totalSlides = Math.max(0, Math.min(500, Math.floor(raw.totalSlides)));
  if (typeof raw.nextLabel === 'string') patch.nextLabel = raw.nextLabel.slice(0, 120);
  if (typeof raw.nextContent === 'string') patch.nextContent = raw.nextContent.slice(0, 4000);
  if (typeof raw.nextItemTitle === 'string') patch.nextItemTitle = raw.nextItemTitle.slice(0, 240);
  if (typeof raw.backgroundUrl === 'string') patch.backgroundUrl = sanitizeRealtimeUrl(raw.backgroundUrl, fallback.backgroundUrl);
  if (raw.slideRenderMode === 'text' || raw.slideRenderMode === 'image_slide' || raw.slideRenderMode === 'canvas') {
    patch.slideRenderMode = raw.slideRenderMode;
  }
  if (typeof raw.slideImageUrl === 'string') patch.slideImageUrl = sanitizeRealtimeUrl(raw.slideImageUrl, '');
  if (raw.slideCanvas !== undefined) patch.slideCanvas = sanitizeCanvasData(raw.slideCanvas);
  if (raw.mediaType === 'none' || raw.mediaType === 'image' || raw.mediaType === 'video' || raw.mediaType === 'youtube') {
    patch.mediaType = raw.mediaType;
  }
  if (typeof raw.mediaUrl === 'string') patch.mediaUrl = sanitizeRealtimeUrl(raw.mediaUrl, '');
  if (typeof raw.youtubeId === 'string') patch.youtubeId = sanitizeYoutubeId(raw.youtubeId);
  if (raw.transition === 'fade' || raw.transition === 'slide-up' || raw.transition === 'slide-left' || raw.transition === 'zoom' || raw.transition === 'blur' || raw.transition === 'none') {
    patch.transition = raw.transition;
  }
  if (typeof raw.transitionMs === 'number' && Number.isFinite(raw.transitionMs)) patch.transitionMs = Math.max(0, Math.min(3000, Math.round(raw.transitionMs)));
  if (typeof raw.bgDarkness === 'number' && Number.isFinite(raw.bgDarkness)) patch.bgDarkness = Math.max(0, Math.min(100, Math.round(raw.bgDarkness)));
  if (typeof raw.bgBrightness === 'number' && Number.isFinite(raw.bgBrightness)) patch.bgBrightness = Math.max(10, Math.min(200, Math.round(raw.bgBrightness)));
  if (typeof raw.fontFamily === 'string') patch.fontFamily = raw.fontFamily.slice(0, 60) as ProjectionState['fontFamily'];
  if (typeof raw.fontSize === 'number' && Number.isFinite(raw.fontSize)) patch.fontSize = Math.max(16, Math.min(140, Math.round(raw.fontSize)));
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
  if (typeof raw.activeEventItemIndex === 'number' && Number.isFinite(raw.activeEventItemIndex)) {
    patch.activeEventItemIndex = Math.max(0, Math.min(500, Math.floor(raw.activeEventItemIndex)));
  }
  return patch;
}

function sanitizeObsStylePatch(raw: Record<string, any>): Partial<ObsStyleConfig> {
  const patch: Partial<ObsStyleConfig> = {};
  if (raw.position === 'lower-third' || raw.position === 'center' || raw.position === 'top-banner') patch.position = raw.position;
  if (typeof raw.fontFamily === 'string') patch.fontFamily = raw.fontFamily.slice(0, 60) as ObsStyleConfig['fontFamily'];
  if (typeof raw.fontSize === 'number' && Number.isFinite(raw.fontSize)) patch.fontSize = Math.max(16, Math.min(96, Math.round(raw.fontSize)));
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

function sanitizeAudioTrack(track: any): any {
  if (!track || typeof track !== 'object') return null;
  const safeUrl = sanitizeRealtimeUrl(track.url, '');
  if (!safeUrl && track.url) return null;
  return {
    id: String(track.id || uuid()).slice(0, 128),
    title: String(track.title || 'Pista').slice(0, 200),
    artist: typeof track.artist === 'string' ? track.artist.slice(0, 150) : undefined,
    url: safeUrl,
    durationSec: typeof track.durationSec === 'number' && Number.isFinite(track.durationSec) ? Math.max(0, track.durationSec) : undefined,
  };
}

function sanitizeAudioPatch(raw: Record<string, any>): Partial<AudioDeckState> {
  const patch: Partial<AudioDeckState> = {};
  if (raw.status === 'playing' || raw.status === 'paused' || raw.status === 'stopped') patch.status = raw.status;
  if (raw.currentTrack !== undefined) {
    patch.currentTrack = raw.currentTrack === null ? null : sanitizeAudioTrack(raw.currentTrack);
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
    patch.queue = raw.queue.slice(0, 100).map(sanitizeAudioTrack).filter(Boolean);
  }
  return patch;
}

interface ConnectedClient {
  ws: WebSocket;
  surface: 'operator' | 'projection' | 'obs' | 'stage' | 'audio';
  user: UserSessionInfo | null;
  screenAuthorized: boolean;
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

function loadInitialLiveState(): LiveBroadcastState {
  const ts = nowIso();
  const defaultTemplate = db
    .prepare(`SELECT id, name, style_json FROM ObsTemplates WHERE deleted_at IS NULL ORDER BY is_default DESC LIMIT 1`)
    .get() as { id: string; name: string; style_json: string } | undefined;

  let obsStyle = DEFAULT_OBS_STYLE;
  if (defaultTemplate) {
    try {
      obsStyle = { ...DEFAULT_OBS_STYLE, ...JSON.parse(defaultTemplate.style_json) };
    } catch {
      obsStyle = DEFAULT_OBS_STYLE;
    }
  }

  const stageMessages = db
    .prepare(
      `SELECT id, message_text, sender_name, priority, target_profile, requires_ack, acked_by_json, acked_at, created_at, is_active
       FROM StageMessages WHERE deleted_at IS NULL AND is_active = 1 ORDER BY created_at DESC LIMIT 20`
    )
    .all() as {
    id: string;
    message_text: string;
    sender_name: string;
    priority: 'normal' | 'urgent';
    target_profile: StageProfile | 'all';
    requires_ack: number;
    acked_by_json: string;
    acked_at: string | null;
    created_at: string;
    is_active: number;
  }[];

  const stageTimers = db
    .prepare(
      `SELECT id, label, mode, duration_sec, remaining_sec, running, started_at, updated_at
       FROM StageTimers WHERE deleted_at IS NULL ORDER BY created_at ASC`
    )
    .all() as {
    id: string;
    label: string;
    mode: 'countdown' | 'countup';
    duration_sec: number;
    remaining_sec: number;
    running: number;
    started_at: string | null;
    updated_at: string;
  }[];

  const playlists = db
    .prepare(`SELECT id, name, items_json FROM AudioPlaylists WHERE deleted_at IS NULL ORDER BY created_at ASC`)
    .all() as { id: string; name: string; items_json: string }[];

  const secondaryPl = playlists[0];
  let secondaryQueue = [];
  try {
    secondaryQueue = secondaryPl ? JSON.parse(secondaryPl.items_json) : [];
  } catch {
    secondaryQueue = [];
  }

  const pRow = db.prepare(`SELECT * FROM AudioPlayers WHERE deck = 'primary'`).get() as any;
  const sRow = db.prepare(`SELECT * FROM AudioPlayers WHERE deck = 'secondary'`).get() as any;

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
    nextItemTitle: 'Culto Dominical — Casa de Campeones',
    backgroundUrl: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif',
    slideRenderMode: 'text',
    slideImageUrl: '',
    slideCanvas: null,
    mediaType: 'image',
    mediaUrl: '',
    youtubeId: '',
    transition: 'fade',
    transitionMs: 380,
    bgDarkness: 55,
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
    showSongMeta: false,
    videoPlaying: true,
    videoMuted: false,
    videoVolume: 100,
    videoLoop: false,
    videoCommand: null,
    videoPositionSec: 0,
    videoDurationSec: 0,
    videoAutoplayMuted: false,
    activeEventId: null,
    activeEventName: 'Culto Dominical — Casa de Campeones',
    activeEventItemIndex: 0,
    updatedAt: ts,
  };

  let savedProjection = defaultProjection;
  try {
    const rawProj = getSettingValue('live_projection_state', '');
    if (rawProj) {
      savedProjection = {
        ...defaultProjection,
        ...JSON.parse(rawProj),
        videoCommand: null,
        videoPositionSec: 0,
        videoAutoplayMuted: false,
      };
    }
  } catch {
    savedProjection = defaultProjection;
  }

  let savedObsVisible = true;
  let savedObsTemplateId = defaultTemplate?.id || 'default';
  let savedObsTemplateName = defaultTemplate?.name || 'Subtítulo Inferior Cinematográfico';
  try {
    const rawObs = getSettingValue('live_obs_state', '');
    if (rawObs) {
      const parsedObs = JSON.parse(rawObs);
      if (typeof parsedObs.visible === 'boolean') savedObsVisible = parsedObs.visible;
      if (parsedObs.templateId) savedObsTemplateId = parsedObs.templateId;
      if (parsedObs.templateName) savedObsTemplateName = parsedObs.templateName;
      if (parsedObs.style) obsStyle = { ...obsStyle, ...parsedObs.style };
    }
  } catch {
    // keep default
  }

  let savedStageSettings: {
    activeProfile: StageProfile;
    showClock: boolean;
    showNextStanza: boolean;
    showNextItem: boolean;
    showChords: boolean;
    marqueeSpeedSec: number;
    fontSize: number;
  } = {
    activeProfile: 'pastor',
    showClock: true,
    showNextStanza: true,
    showNextItem: true,
    showChords: true,
    marqueeSpeedSec: DEFAULT_STAGE_MARQUEE_SPEED_SEC,
    fontSize: 36,
  };
  try {
    const rawStage = getSettingValue('live_stage_state', '');
    if (rawStage) {
      const parsed = JSON.parse(rawStage);
      if (parsed.activeProfile === 'pastor' || parsed.activeProfile === 'musicos' || parsed.activeProfile === 'produccion') {
        savedStageSettings.activeProfile = parsed.activeProfile;
      }
      if (typeof parsed.showClock === 'boolean') savedStageSettings.showClock = parsed.showClock;
      if (typeof parsed.showNextStanza === 'boolean') savedStageSettings.showNextStanza = parsed.showNextStanza;
      if (typeof parsed.showNextItem === 'boolean') savedStageSettings.showNextItem = parsed.showNextItem;
      if (typeof parsed.showChords === 'boolean') savedStageSettings.showChords = parsed.showChords;
      if (typeof parsed.marqueeSpeedSec === 'number') {
        savedStageSettings.marqueeSpeedSec =
          parsed.marqueeSpeedSec < 5
            ? DEFAULT_STAGE_MARQUEE_SPEED_SEC
            : Math.min(30, parsed.marqueeSpeedSec);
      }
      if (typeof parsed.fontSize === 'number') {
        savedStageSettings.fontSize = Math.max(18, Math.min(72, parsed.fontSize));
      }
    }
  } catch {
    // keep default
  }

  const rawTheme = getSettingValue('ui_theme', 'original');
  const initialUiTheme: UiTheme =
    rawTheme === 'minimalist' || rawTheme === 'colorful' ? rawTheme : 'original';

  return {
    uiTheme: initialUiTheme,
    projection: savedProjection,
    obs: {
      visible: savedObsVisible,
      templateId: savedObsTemplateId,
      templateName: savedObsTemplateName,
      style: obsStyle,
      updatedAt: ts,
    },
    stage: {
      activeProfile: savedStageSettings.activeProfile,
      showClock: savedStageSettings.showClock,
      showNextStanza: savedStageSettings.showNextStanza,
      showNextItem: savedStageSettings.showNextItem,
      showChords: savedStageSettings.showChords,
      marqueeSpeedSec: savedStageSettings.marqueeSpeedSec,
      fontSize: savedStageSettings.fontSize,
      messages: stageMessages.map((m) => ({
        id: m.id,
        text: m.message_text,
        senderName: m.sender_name,
        priority: m.priority,
        targetProfile: m.target_profile,
        requiresAck: Boolean(m.requires_ack),
        ackedBy: JSON.parse(m.acked_by_json || '[]'),
        ackedAt: m.acked_at,
        createdAt: m.created_at,
        active: Boolean(m.is_active),
      })),
      timers: stageTimers.map((t) => ({
        id: t.id,
        label: t.label,
        mode: t.mode,
        durationSec: t.duration_sec,
        remainingSec: t.remaining_sec,
        running: Boolean(t.running),
        startedAt: t.started_at,
        updatedAt: t.updated_at,
      })),
      updatedAt: ts,
    },
    audio: {
      primary: {
        deck: 'primary',
        status: 'stopped',
        currentTrack: null,
        playlistId: null,
        playlistName: 'Audio Principal / Videos',
        volume: pRow?.volume ?? 85,
        muted: Boolean(pRow?.muted),
        loop: Boolean(pRow?.loop_enabled),
        continuous: Boolean(pRow?.continuous_enabled),
        fadeMs: pRow?.fade_ms ?? 800,
        outputDeviceId: pRow?.output_id ?? 'default',
        outputDeviceLabel: 'Salida Principal',
        positionSec: 0,
        queue: [],
        updatedAt: ts,
      },
      secondary: {
        deck: 'secondary',
        status: 'stopped',
        currentTrack: secondaryQueue[0] || null,
        playlistId: secondaryPl?.id || null,
        playlistName: secondaryPl?.name || 'Música Ambiental',
        volume: sRow?.volume ?? 60,
        muted: Boolean(sRow?.muted),
        loop: Boolean(sRow?.loop_enabled ?? 1),
        continuous: Boolean(sRow?.continuous_enabled ?? 1),
        fadeMs: sRow?.fade_ms ?? 1500,
        outputDeviceId: sRow?.output_id ?? 'default',
        outputDeviceLabel: 'Consola Auxiliar / Ambiental',
        positionSec: 0,
        queue: secondaryQueue,
        updatedAt: ts,
      },
    },
    connectedSurfaces: {
      operator: 0,
      projection: 0,
      obs: 0,
      stage: 0,
      audio: 0,
    },
  };
}

let liveState: LiveBroadcastState | null = null;
let videoCommandSeq = 1;
let lastExplicitPlayAt = 0;
const clients = new Set<ConnectedClient>();

function ensureLiveState(): LiveBroadcastState {
  if (!liveState) {
    liveState = loadInitialLiveState();
  }
  return liveState;
}

export function getLiveState(): LiveBroadcastState {
  return ensureLiveState();
}

function recountSurfaces() {
  const state = ensureLiveState();
  const counts = { operator: 0, projection: 0, obs: 0, stage: 0, audio: 0 };
  for (const c of clients) {
    counts[c.surface] = (counts[c.surface] || 0) + 1;
  }
  state.connectedSurfaces = counts;
}

function broadcast(event: string, payload: unknown) {
  const msg = JSON.stringify({ event, payload });
  for (const c of clients) {
    if (c.ws.readyState === WebSocket.OPEN && (c.user || c.screenAuthorized)) {
      c.ws.send(msg);
    }
  }
}

export function broadcastFullState() {
  recountSurfaces();
  broadcast('state:sync', ensureLiveState());
}

export function broadcastUiTheme(uiTheme: UiTheme) {
  const state = ensureLiveState();
  state.uiTheme = uiTheme;
  broadcast('ui:theme', { uiTheme });
}

function persistLiveSetting(key: string, value: unknown) {
  try {
    const ts = nowIso();
    db.prepare(
      `INSERT INTO Settings (id, key, value_encrypted, is_secret, description, created_at, updated_at)
       VALUES (?, ?, ?, 0, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_encrypted = excluded.value_encrypted, updated_at = excluded.updated_at`
    ).run(uuid(), key, JSON.stringify(value), 'Estado en vivo persistido', ts, ts);
  } catch {
    // non-fatal
  }
}

export function updateProjectionFromServer(patch: Partial<ProjectionState>) {
  const state = ensureLiveState();
  state.projection = {
    ...state.projection,
    ...patch,
    updatedAt: nowIso(),
  };
  persistLiveSetting('live_projection_state', state.projection);
  broadcast('projection:updated', state.projection);
}

export function updateAudioDeckFromServer(deck: 'primary' | 'secondary', patch: Partial<AudioDeckState>) {
  const state = ensureLiveState();
  state.audio[deck] = {
    ...state.audio[deck],
    ...patch,
    deck,
    updatedAt: nowIso(),
  };
  db.prepare(
    `UPDATE AudioPlayers SET volume = ?, muted = ?, loop_enabled = ?, continuous_enabled = ?, fade_ms = ?, output_id = ?, updated_at = ? WHERE deck = ?`
  ).run(
    state.audio[deck].volume,
    state.audio[deck].muted ? 1 : 0,
    state.audio[deck].loop ? 1 : 0,
    state.audio[deck].continuous ? 1 : 0,
    state.audio[deck].fadeMs,
    state.audio[deck].outputDeviceId,
    nowIso(),
    deck
  );
  broadcast('audio:updated', state.audio);
}

export function initRealtimeServer(httpServer: http.Server) {
  const state = ensureLiveState();
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  // Authoritative server-side 1s timer tick for Stage Display countdowns/countups
  setInterval(() => {
    const current = ensureLiveState();
    let timerChanged = false;
    for (const timer of current.stage.timers) {
      if (timer.running) {
        timerChanged = true;
        if (timer.mode === 'countdown') {
          timer.remainingSec = Math.max(0, timer.remainingSec - 1);
          if (timer.remainingSec === 0) {
            timer.running = false;
          }
        } else {
          timer.remainingSec += 1;
        }
        timer.updatedAt = nowIso();
      }
    }
    if (timerChanged) {
      broadcast('stage:timers', current.stage.timers);
    }
  }, 1000);

  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/ws', 'http://localhost');
    const surfaceParam = (url.searchParams.get('surface') || 'operator') as ConnectedClient['surface'];
    const screenKey = url.searchParams.get('key') || '';

    const requireScreenToken = getSettingValue('require_screen_token', 'false') === 'true';
    const expectedKey = getSettingValue('screen_access_token', '');
    const isDisplaySurface = surfaceParam === 'projection' || surfaceParam === 'obs' || surfaceParam === 'stage';

    const canAccessWithScreenKey = (candidateKey: string) =>
      isDisplaySurface &&
      (!requireScreenToken || (expectedKey.length > 0 && timingSafeEqualStrings(candidateKey, expectedKey)));

    const client: ConnectedClient = {
      ws,
      surface: ['operator', 'projection', 'obs', 'stage', 'audio'].includes(surfaceParam)
        ? surfaceParam
        : 'operator',
      user: null,
      screenAuthorized: canAccessWithScreenKey(screenKey),
    };

    let registered = false;
    let authTimeout: ReturnType<typeof setTimeout> | null = null;

    const activateClient = () => {
      if (registered) return;
      registered = true;
      if (authTimeout) {
        clearTimeout(authTimeout);
        authTimeout = null;
      }
      clients.add(client);
      recountSurfaces();
      ws.send(JSON.stringify({ event: 'state:init', payload: state }));
      broadcast('clients:presence', state.connectedSurfaces);
    };

    if (client.screenAuthorized) {
      activateClient();
    } else {
      authTimeout = setTimeout(() => {
        if (!registered && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ event: 'auth:required', payload: { message: 'Clave de pantalla o sesión requerida' } }));
          ws.close(4001, 'No autorizado');
        }
      }, 4500);
    }

    ws.on('message', (raw) => {
      try {
        const data = JSON.parse(raw.toString()) as { event: string; payload?: any; token?: string; key?: string };
        if (typeof data?.token === 'string' && data.token && !client.user) {
          client.user = authenticateFromToken(`Bearer ${data.token}`);
          if (client.user) {
            client.screenAuthorized = true;
          }
        }
        if (typeof data?.key === 'string' && data.key && !client.screenAuthorized) {
          if (canAccessWithScreenKey(data.key)) {
            client.screenAuthorized = true;
          }
        }

        if (data.event === 'auth') {
          if (client.user || client.screenAuthorized) {
            activateClient();
          } else {
            ws.send(JSON.stringify({ event: 'auth:required', payload: { message: 'Clave de pantalla o sesión requerida' } }));
            ws.close(4001, 'No autorizado');
          }
          return;
        }

        if (!registered) {
          if (client.user || client.screenAuthorized) {
            activateClient();
          } else {
            return;
          }
        }

        const actor = client.user;
        const ts = nowIso();

        switch (data.event) {
          case 'projection:set': {
            if (!userHasPermission(actor, 'projection', 'operate')) {
              ws.send(JSON.stringify({ event: 'error', payload: 'Sin privilegios para operar proyección.' }));
              return;
            }
            const nextPayload = sanitizeProjectionPatch((data.payload || {}) as Record<string, any>, state.projection);
            const nextMediaType =
              nextPayload.mediaType !== undefined ? nextPayload.mediaType : state.projection.mediaType;
            const nextMediaUrl =
              nextPayload.mediaUrl !== undefined ? nextPayload.mediaUrl : state.projection.mediaUrl;
            const nextYoutubeId =
              nextPayload.youtubeId !== undefined ? nextPayload.youtubeId : state.projection.youtubeId;
            const nextItemId =
              nextPayload.itemId !== undefined ? nextPayload.itemId : state.projection.itemId;
            const isVideoMedia = nextMediaType === 'video' || nextMediaType === 'youtube';
            const sourceChanged =
              isVideoMedia &&
              (nextMediaUrl !== state.projection.mediaUrl ||
                nextYoutubeId !== state.projection.youtubeId ||
                nextItemId !== state.projection.itemId ||
                nextMediaType !== state.projection.mediaType);

            const resolvedItemType =
              nextPayload.itemType !== undefined ? nextPayload.itemType : state.projection.itemType;
            const slideStatePatch =
              resolvedItemType === 'slide'
                ? nextPayload.itemType !== undefined || nextPayload.slideRenderMode !== undefined
                  ? {
                      slideRenderMode: nextPayload.slideRenderMode ?? 'text',
                      slideImageUrl: nextPayload.slideImageUrl ?? '',
                      slideCanvas: nextPayload.slideCanvas ?? null,
                    }
                  : {}
                : {
                    slideRenderMode: 'text' as const,
                    slideImageUrl: '',
                    slideCanvas: null,
                  };

            state.projection = {
              ...state.projection,
              ...nextPayload,
              ...slideStatePatch,
              mode: nextPayload.mode ?? state.projection.mode,
              ...(isVideoMedia
                ? {
                    videoPlaying: nextPayload.videoPlaying ?? (sourceChanged ? true : state.projection.videoPlaying ?? true),
                    videoPositionSec: sourceChanged ? 0 : nextPayload.videoPositionSec ?? state.projection.videoPositionSec ?? 0,
                    videoDurationSec: sourceChanged ? 0 : nextPayload.videoDurationSec ?? state.projection.videoDurationSec ?? 0,
                    videoAutoplayMuted: sourceChanged ? false : state.projection.videoAutoplayMuted ?? false,
                    videoCommand: nextPayload.videoCommand
                      ? { ...nextPayload.videoCommand, seq: ++videoCommandSeq }
                      : sourceChanged
                      ? { seq: ++videoCommandSeq, action: 'restart', timeSec: 0 }
                      : state.projection.videoCommand ?? null,
                  }
                : {
                    videoPlaying: false,
                    videoPositionSec: 0,
                    videoDurationSec: 0,
                    videoAutoplayMuted: false,
                    videoCommand: null,
                  }),
              updatedAt: ts,
            };
            if (isVideoMedia && (sourceChanged || nextPayload.videoPlaying === true)) {
              lastExplicitPlayAt = Date.now();
            }
            persistLiveSetting('live_projection_state', state.projection);
            broadcast('projection:updated', state.projection);
            break;
          }

          case 'projection:mode': {
            if (!userHasPermission(actor, 'projection', 'operate')) return;
            const mode = (data.payload?.mode || 'live') as ProjectionMode;
            state.projection = { ...state.projection, mode, updatedAt: ts };
            persistLiveSetting('live_projection_state', state.projection);
            broadcast('projection:updated', state.projection);
            break;
          }

          case 'projection:video_command': {
            if (!userHasPermission(actor, 'projection', 'operate')) return;
            const cmdPayload = data.payload || {};
            const nextProj: ProjectionState = { ...state.projection, updatedAt: ts };

            if (typeof cmdPayload.muted === 'boolean') {
              nextProj.videoMuted = cmdPayload.muted;
              if (cmdPayload.muted) {
                nextProj.videoAutoplayMuted = false;
              }
            }
            if (typeof cmdPayload.volume === 'number' && Number.isFinite(cmdPayload.volume)) {
              nextProj.videoVolume = Math.max(0, Math.min(100, Math.round(cmdPayload.volume)));
            }
            if (typeof cmdPayload.loop === 'boolean') {
              nextProj.videoLoop = cmdPayload.loop;
            }

            if (cmdPayload.action === 'play') {
              lastExplicitPlayAt = Date.now();
              nextProj.videoPlaying = true;
              nextProj.videoCommand = { seq: ++videoCommandSeq, action: 'play' };
              if (nextProj.mode === 'idle') nextProj.mode = 'live';
            } else if (cmdPayload.action === 'pause') {
              lastExplicitPlayAt = 0;
              nextProj.videoPlaying = false;
              nextProj.videoCommand = { seq: ++videoCommandSeq, action: 'pause' };
            } else if (cmdPayload.action === 'restart') {
              lastExplicitPlayAt = Date.now();
              nextProj.videoPlaying = true;
              nextProj.videoPositionSec = 0;
              nextProj.videoCommand = { seq: ++videoCommandSeq, action: 'restart', timeSec: 0 };
              if (nextProj.mode === 'idle') nextProj.mode = 'live';
            } else if (cmdPayload.action === 'seek') {
              const targetSec = Math.max(0, Number(cmdPayload.timeSec) || 0);
              nextProj.videoPositionSec = targetSec;
              nextProj.videoCommand = { seq: ++videoCommandSeq, action: 'seek', timeSec: targetSec };
            }

            state.projection = nextProj;
            persistLiveSetting('live_projection_state', state.projection);
            broadcast('projection:updated', state.projection);
            break;
          }

          case 'projection:video_telemetry': {
            if (!client.screenAuthorized && !actor) return;
            const tPayload = data.payload || {};
            const telemetryUpdate: Record<string, unknown> = {};
            if (typeof tPayload.positionSec === 'number' && Number.isFinite(tPayload.positionSec)) {
              const pos = Math.max(0, tPayload.positionSec);
              state.projection.videoPositionSec = pos;
              telemetryUpdate.positionSec = pos;
            }
            if (typeof tPayload.durationSec === 'number' && Number.isFinite(tPayload.durationSec)) {
              const dur = Math.max(0, tPayload.durationSec);
              state.projection.videoDurationSec = dur;
              telemetryUpdate.durationSec = dur;
            }
            if (typeof tPayload.playing === 'boolean') {
              const withinPlayGrace = Date.now() - lastExplicitPlayAt < 2000;
              if (!(tPayload.playing === false && withinPlayGrace)) {
                state.projection.videoPlaying = tPayload.playing;
                telemetryUpdate.playing = tPayload.playing;
              }
            }
            if (typeof tPayload.autoplayMuted === 'boolean') {
              state.projection.videoAutoplayMuted = tPayload.autoplayMuted;
              telemetryUpdate.autoplayMuted = tPayload.autoplayMuted;
            }
            if (Object.keys(telemetryUpdate).length > 0) {
              broadcast('projection:video_telemetry', telemetryUpdate);
            }
            break;
          }

          case 'obs:update': {
            if (!userHasPermission(actor, 'obs', 'operate')) return;
            const obsPayload = (data.payload || {}) as Record<string, any>;
            state.obs = {
              ...state.obs,
              ...(typeof obsPayload.visible === 'boolean' ? { visible: obsPayload.visible } : {}),
              ...(typeof obsPayload.templateId === 'string' ? { templateId: obsPayload.templateId.slice(0, 128) } : {}),
              ...(typeof obsPayload.templateName === 'string' ? { templateName: obsPayload.templateName.slice(0, 120) } : {}),
              style: { ...state.obs.style, ...sanitizeObsStylePatch((obsPayload.style || {}) as Record<string, any>) },
              updatedAt: ts,
            };
            persistLiveSetting('live_obs_state', state.obs);
            broadcast('obs:updated', state.obs);
            break;
          }

          case 'stage:profile': {
            if (!userHasPermission(actor, 'stage', 'operate')) return;
            const stagePayload = (data.payload || {}) as Record<string, any>;
            const nextSpeed =
              typeof stagePayload.marqueeSpeedSec === 'number' && Number.isFinite(stagePayload.marqueeSpeedSec)
                ? Math.max(5, Math.min(30, Math.round(stagePayload.marqueeSpeedSec)))
                : state.stage.marqueeSpeedSec;
            const nextFont =
              typeof stagePayload.fontSize === 'number' && Number.isFinite(stagePayload.fontSize)
                ? Math.max(18, Math.min(72, Math.round(stagePayload.fontSize)))
                : state.stage.fontSize;
            const nextProfile: StageProfile =
              stagePayload.activeProfile === 'musicos' || stagePayload.activeProfile === 'produccion' || stagePayload.activeProfile === 'pastor'
                ? stagePayload.activeProfile
                : state.stage.activeProfile;
            state.stage = {
              ...state.stage,
              activeProfile: nextProfile,
              ...(typeof stagePayload.showClock === 'boolean' ? { showClock: stagePayload.showClock } : {}),
              ...(typeof stagePayload.showNextStanza === 'boolean' ? { showNextStanza: stagePayload.showNextStanza } : {}),
              ...(typeof stagePayload.showNextItem === 'boolean' ? { showNextItem: stagePayload.showNextItem } : {}),
              ...(typeof stagePayload.showChords === 'boolean' ? { showChords: stagePayload.showChords } : {}),
              marqueeSpeedSec: nextSpeed,
              fontSize: nextFont,
              updatedAt: ts,
            };
            persistLiveSetting('live_stage_state', {
              activeProfile: state.stage.activeProfile,
              showClock: state.stage.showClock,
              showNextStanza: state.stage.showNextStanza,
              showNextItem: state.stage.showNextItem,
              showChords: state.stage.showChords,
              marqueeSpeedSec: state.stage.marqueeSpeedSec,
              fontSize: state.stage.fontSize,
            });
            broadcast('stage:updated', state.stage);
            break;
          }

          case 'stage:message': {
            if (!userHasPermission(actor, 'stage', 'operate')) return;
            const msgId = uuid();
            const msgItem: StageMessageItem = {
              id: msgId,
              text: String(data.payload?.text || '').slice(0, 300),
              senderName: actor?.displayName || 'Operador',
              priority: data.payload?.priority === 'urgent' ? 'urgent' : 'normal',
              targetProfile: data.payload?.targetProfile || 'all',
              requiresAck: false,
              ackedBy: [],
              ackedAt: null,
              createdAt: ts,
              active: true,
            };
            if (!msgItem.text.trim()) return;

            // Deactivate all previous active messages so the previous one disappears instantly
            db.prepare(`UPDATE StageMessages SET is_active = 0, updated_at = ? WHERE is_active = 1`).run(ts);

            db.prepare(
              `INSERT INTO StageMessages (id, message_text, sender_user_id, sender_name, priority, target_profile, requires_ack, acked_by_json, is_active, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, 0, '[]', 1, ?, ?)`
            ).run(
              msgItem.id,
              msgItem.text,
              actor?.id || null,
              msgItem.senderName,
              msgItem.priority,
              msgItem.targetProfile,
              ts,
              ts
            );
            state.stage.messages = [msgItem];
            state.stage.updatedAt = ts;
            writeAuditLog(actor?.id || null, actor?.email || '', 'STAGE_MESSAGE', 'StageMessages', msgId, { text: msgItem.text });
            broadcast('stage:updated', state.stage);
            break;
          }

          case 'stage:message_clear': {
            if (!userHasPermission(actor, 'stage', 'operate')) return;
            const id = String(data.payload?.id || '');
            if (id === 'all') {
              db.prepare(`UPDATE StageMessages SET is_active = 0, updated_at = ? WHERE is_active = 1`).run(ts);
              state.stage.messages = [];
            } else if (id) {
              db.prepare(`UPDATE StageMessages SET is_active = 0, updated_at = ? WHERE id = ?`).run(ts, id);
              state.stage.messages = state.stage.messages.filter((m) => m.id !== id);
            }
            state.stage.updatedAt = ts;
            broadcast('stage:updated', state.stage);
            break;
          }

          case 'stage:message_ack': {
            if (!client.screenAuthorized && !actor) return;
            const id = String(data.payload?.id || '').slice(0, 128);
            const reader = String(data.payload?.reader || actor?.displayName || 'Tarima').trim().slice(0, 60) || 'Tarima';
            const target = state.stage.messages.find((m) => m.id === id);
            if (target) {
              if (!target.ackedBy.includes(reader) && target.ackedBy.length < 25) {
                target.ackedBy.push(reader);
              }
              target.ackedAt = ts;
              db.prepare(`UPDATE StageMessages SET acked_by_json = ?, acked_at = ?, updated_at = ? WHERE id = ?`).run(
                JSON.stringify(target.ackedBy),
                ts,
                ts,
                id
              );
              broadcast('stage:updated', state.stage);
            }
            break;
          }

          case 'stage:timer': {
            if (!userHasPermission(actor, 'stage', 'operate')) return;
            const action = data.payload?.action as 'start' | 'pause' | 'reset' | 'create' | 'delete';
            const timerId = String(data.payload?.id || '');
            if (action === 'create') {
              const dur = Math.max(10, Number(data.payload?.durationSec) || 300);
              const newTimer: StageTimerItem = {
                id: uuid(),
                label: String(data.payload?.label || 'Temporizador'),
                mode: data.payload?.mode === 'countup' ? 'countup' : 'countdown',
                durationSec: dur,
                remainingSec: data.payload?.mode === 'countup' ? 0 : dur,
                running: Boolean(data.payload?.running),
                startedAt: data.payload?.running ? ts : null,
                updatedAt: ts,
              };
              db.prepare(
                `INSERT INTO StageTimers (id, label, mode, duration_sec, remaining_sec, running, started_at, created_at, updated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
              ).run(
                newTimer.id,
                newTimer.label,
                newTimer.mode,
                newTimer.durationSec,
                newTimer.remainingSec,
                newTimer.running ? 1 : 0,
                newTimer.startedAt,
                ts,
                ts
              );
              state.stage.timers.push(newTimer);
            } else {
              const t = state.stage.timers.find((x) => x.id === timerId);
              if (t) {
                if (action === 'start') {
                  t.running = true;
                  t.startedAt = ts;
                } else if (action === 'pause') {
                  t.running = false;
                } else if (action === 'reset') {
                  t.running = false;
                  t.remainingSec = t.mode === 'countup' ? 0 : t.durationSec;
                } else if (action === 'delete') {
                  state.stage.timers = state.stage.timers.filter((x) => x.id !== timerId);
                  db.prepare(`UPDATE StageTimers SET deleted_at = ?, updated_at = ? WHERE id = ?`).run(ts, ts, timerId);
                }
                if (action !== 'delete') {
                  db.prepare(
                    `UPDATE StageTimers SET running = ?, remaining_sec = ?, started_at = ?, updated_at = ? WHERE id = ?`
                  ).run(t.running ? 1 : 0, t.remainingSec, t.startedAt, ts, t.id);
                }
              }
            }
            broadcast('stage:updated', state.stage);
            break;
          }

          case 'audio:command': {
            if (!userHasPermission(actor, 'audio', 'operate')) return;
            const deck = data.payload?.deck === 'secondary' ? 'secondary' : 'primary';
            const patch = sanitizeAudioPatch((data.payload?.patch || {}) as Record<string, any>);
            updateAudioDeckFromServer(deck, patch);
            break;
          }
        }
      } catch (err) {
        console.error('Error al analizar mensaje WebSocket:', err);
      }
    });

    ws.on('close', () => {
      if (authTimeout) {
        clearTimeout(authTimeout);
        authTimeout = null;
      }
      if (registered) {
        clients.delete(client);
        recountSurfaces();
        broadcast('clients:presence', state.connectedSurfaces);
      }
    });
  });

  return wss;
}
