import { DEFAULT_SANCTUARY_BACKDROP_URL, extractYouTubeVideoId, sanitizeAssetUrl } from './mediaSanitizers';
import {
  DEFAULT_STAGE_MARQUEE_SPEED_SEC,
  parseSlideCanvasJson,
  type AudioDeckState,
  type AudioTrackItem,
  type LiveBroadcastState,
  type ObsStyleConfig,
  type ProjectionMode,
  type ProjectionState,
  type SlideCanvasData,
  type StageProfile,
  type StageState,
  type StageTimerItem,
} from './types';

export const DEFAULT_OBS_STYLE: ObsStyleConfig = {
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

export interface StageProfileSettings {
  activeProfile: StageProfile;
  showClock: boolean;
  showNextStanza: boolean;
  showNextItem: boolean;
  showChords: boolean;
  marqueeSpeedSec: number;
  fontSize: number;
}

export const DEFAULT_STAGE_SETTINGS: StageProfileSettings = {
  activeProfile: 'pastor',
  showClock: true,
  showNextStanza: true,
  showNextItem: true,
  showChords: true,
  marqueeSpeedSec: DEFAULT_STAGE_MARQUEE_SPEED_SEC,
  fontSize: 36,
};

export function createDefaultProjectionState(ts = new Date().toISOString()): ProjectionState {
  return {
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
    backgroundUrl: DEFAULT_SANCTUARY_BACKDROP_URL,
    backgroundMediaType: 'image',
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
}

export function sanitizeCanvasData(rawCanvas: unknown, allowDataUri = true): SlideCanvasData | null {
  const parsed = parseSlideCanvasJson(rawCanvas);
  if (!parsed) return null;

  const bg = parsed.background;
  const cleanBg = {
    ...bg,
    ...(bg.imageUrl !== undefined ? { imageUrl: sanitizeAssetUrl(bg.imageUrl, allowDataUri) } : {}),
    ...(bg.videoUrl !== undefined ? { videoUrl: sanitizeAssetUrl(bg.videoUrl, allowDataUri) } : {}),
  };

  const cleanElements = parsed.elements.slice(0, 120).map((el) => {
    if (el && el.type === 'image' && el.src !== undefined) {
      return { ...el, src: sanitizeAssetUrl(el.src, allowDataUri) };
    }
    return el;
  });

  return {
    ...parsed,
    background: cleanBg,
    elements: cleanElements,
  };
}

export function normalizeProjectionMode(rawMode: unknown): ProjectionMode | undefined {
  if (rawMode === 'clear-text' || rawMode === 'clear_text') return 'clear_text';
  if (
    rawMode === 'idle' ||
    rawMode === 'live' ||
    rawMode === 'blackout' ||
    rawMode === 'logo' ||
    rawMode === 'freeze'
  ) {
    return rawMode;
  }
  return undefined;
}

export function sanitizeProjectionPatch(
  raw: Record<string, unknown>,
  fallback?: Pick<ProjectionState, 'backgroundUrl'>
): Partial<ProjectionState> {
  const patch: Partial<ProjectionState> = {};

  const normalizedMode = normalizeProjectionMode(raw.mode);
  if (normalizedMode) patch.mode = normalizedMode;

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
  } else if (raw.itemType === null) {
    patch.itemType = null;
  }

  if (raw.itemId !== undefined) {
    patch.itemId = raw.itemId === null ? null : String(raw.itemId).slice(0, 128);
  }
  if (typeof raw.title === 'string') patch.title = raw.title.slice(0, 240);
  if (typeof raw.subtitle === 'string') patch.subtitle = raw.subtitle.slice(0, 400);
  if (typeof raw.content === 'string') patch.content = raw.content.slice(0, 12000);
  if (typeof raw.chords === 'string') patch.chords = raw.chords.slice(0, 8000);
  if (typeof raw.reference === 'string') patch.reference = raw.reference.slice(0, 240);
  if (typeof raw.sectionLabel === 'string') patch.sectionLabel = raw.sectionLabel.slice(0, 120);
  if (typeof raw.slideIndex === 'number' && Number.isFinite(raw.slideIndex)) {
    patch.slideIndex = Math.max(0, Math.min(1000, Math.floor(raw.slideIndex)));
  }
  if (typeof raw.totalSlides === 'number' && Number.isFinite(raw.totalSlides)) {
    patch.totalSlides = Math.max(1, Math.min(1000, Math.floor(raw.totalSlides)));
  }
  if (typeof raw.nextLabel === 'string') patch.nextLabel = raw.nextLabel.slice(0, 120);
  if (typeof raw.nextContent === 'string') patch.nextContent = raw.nextContent.slice(0, 4000);
  if (typeof raw.nextItemTitle === 'string') patch.nextItemTitle = raw.nextItemTitle.slice(0, 240);

  if (typeof raw.backgroundUrl === 'string') {
    const cleanBg = sanitizeAssetUrl(raw.backgroundUrl, true);
    const boundedBg = cleanBg.startsWith('data:') ? cleanBg : cleanBg.slice(0, 740000);
    patch.backgroundUrl = boundedBg || (raw.backgroundUrl.trim() ? fallback?.backgroundUrl || '' : '');
  }
  if (raw.backgroundMediaType === 'image' || raw.backgroundMediaType === 'video') {
    patch.backgroundMediaType = raw.backgroundMediaType;
  }

  if (raw.slideRenderMode === 'text' || raw.slideRenderMode === 'image_slide' || raw.slideRenderMode === 'canvas') {
    patch.slideRenderMode = raw.slideRenderMode;
  }
  if (typeof raw.slideImageUrl === 'string') {
    const cleanSlide = sanitizeAssetUrl(raw.slideImageUrl, true);
    patch.slideImageUrl = cleanSlide.startsWith('data:') ? cleanSlide : cleanSlide.slice(0, 740000);
  }
  if (raw.slideCanvas !== undefined) {
    patch.slideCanvas = raw.slideCanvas === null ? null : sanitizeCanvasData(raw.slideCanvas, true);
  }

  if (raw.mediaType === 'none' || raw.mediaType === 'image' || raw.mediaType === 'video' || raw.mediaType === 'youtube') {
    patch.mediaType = raw.mediaType;
  }
  if (typeof raw.mediaUrl === 'string') {
    const cleanMedia = sanitizeAssetUrl(raw.mediaUrl, true);
    patch.mediaUrl = cleanMedia.startsWith('data:') ? cleanMedia : cleanMedia.slice(0, 740000);
  }
  if (typeof raw.youtubeId === 'string') {
    const cleanYt = raw.youtubeId.trim();
    patch.youtubeId = /^[A-Za-z0-9_-]{6,20}$/.test(cleanYt) ? cleanYt : extractYouTubeVideoId(cleanYt);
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
  if (typeof raw.transitionMs === 'number' && Number.isFinite(raw.transitionMs)) {
    patch.transitionMs = Math.max(0, Math.min(5000, Math.round(raw.transitionMs)));
  }
  if (typeof raw.bgDarkness === 'number' && Number.isFinite(raw.bgDarkness)) {
    patch.bgDarkness = Math.max(0, Math.min(100, Math.round(raw.bgDarkness)));
  }
  if (typeof raw.bgBrightness === 'number' && Number.isFinite(raw.bgBrightness)) {
    patch.bgBrightness = Math.max(10, Math.min(200, Math.round(raw.bgBrightness)));
  }
  if (typeof raw.fontFamily === 'string') {
    patch.fontFamily = raw.fontFamily.slice(0, 80) as ProjectionState['fontFamily'];
  }
  if (typeof raw.fontSize === 'number' && Number.isFinite(raw.fontSize)) {
    patch.fontSize = Math.max(12, Math.min(200, Math.round(raw.fontSize)));
  }
  if (typeof raw.referenceFontSize === 'number' && Number.isFinite(raw.referenceFontSize)) {
    patch.referenceFontSize = Math.max(12, Math.min(96, Math.round(raw.referenceFontSize)));
  }
  if (typeof raw.closeRequestedAt === 'string') {
    patch.closeRequestedAt = raw.closeRequestedAt.slice(0, 64);
  }
  if (typeof raw.textColor === 'string') patch.textColor = raw.textColor.slice(0, 32);
  if (raw.textAlign === 'left' || raw.textAlign === 'center' || raw.textAlign === 'right') {
    patch.textAlign = raw.textAlign;
  }
  if (raw.textPosition === 'center' || raw.textPosition === 'lower-third' || raw.textPosition === 'top') {
    patch.textPosition = raw.textPosition;
  }
  if (raw.textTransform === 'none' || raw.textTransform === 'uppercase') {
    patch.textTransform = raw.textTransform;
  }
  if (raw.textBackdrop === 'shadow' || raw.textBackdrop === 'box' || raw.textBackdrop === 'gradient') {
    patch.textBackdrop = raw.textBackdrop;
  }
  if (
    raw.lyricsSplitMode === 'full' ||
    raw.lyricsSplitMode === '1-line' ||
    raw.lyricsSplitMode === '2-lines' ||
    raw.lyricsSplitMode === '4-lines'
  ) {
    patch.lyricsSplitMode = raw.lyricsSplitMode;
  }
  if (typeof raw.showSongMeta === 'boolean') patch.showSongMeta = raw.showSongMeta;
  if (typeof raw.videoPlaying === 'boolean') patch.videoPlaying = raw.videoPlaying;
  if (typeof raw.videoMuted === 'boolean') patch.videoMuted = raw.videoMuted;
  if (typeof raw.videoVolume === 'number' && Number.isFinite(raw.videoVolume)) {
    patch.videoVolume = Math.max(0, Math.min(100, Math.round(raw.videoVolume)));
  }
  if (typeof raw.videoLoop === 'boolean') patch.videoLoop = raw.videoLoop;
  if (typeof raw.videoPositionSec === 'number' && Number.isFinite(raw.videoPositionSec)) {
    patch.videoPositionSec = Math.max(0, raw.videoPositionSec);
  }
  if (typeof raw.videoDurationSec === 'number' && Number.isFinite(raw.videoDurationSec)) {
    patch.videoDurationSec = Math.max(0, raw.videoDurationSec);
  }
  if (typeof raw.videoAutoplayMuted === 'boolean') patch.videoAutoplayMuted = raw.videoAutoplayMuted;
  if (raw.videoCommand && typeof raw.videoCommand === 'object') {
    const cmd = raw.videoCommand as Record<string, unknown>;
    if (
      cmd.action === 'play' ||
      cmd.action === 'pause' ||
      cmd.action === 'restart' ||
      cmd.action === 'seek'
    ) {
      patch.videoCommand = {
        seq: typeof cmd.seq === 'number' && Number.isFinite(cmd.seq) ? cmd.seq : Date.now(),
        action: cmd.action,
        ...(typeof cmd.timeSec === 'number' && Number.isFinite(cmd.timeSec)
          ? { timeSec: Math.max(0, cmd.timeSec) }
          : {}),
      };
    }
  }
  if (raw.activeEventId !== undefined) {
    patch.activeEventId = raw.activeEventId === null ? null : String(raw.activeEventId).slice(0, 128);
  }
  if (typeof raw.activeEventName === 'string') patch.activeEventName = raw.activeEventName.slice(0, 200);
  if (typeof raw.activeEventItemIndex === 'number' && Number.isFinite(raw.activeEventItemIndex)) {
    patch.activeEventItemIndex = Math.max(0, Math.min(500, Math.floor(raw.activeEventItemIndex)));
  }

  return patch;
}

export function sanitizeObsStylePatch(raw: Record<string, unknown>): Partial<ObsStyleConfig> {
  const patch: Partial<ObsStyleConfig> = {};
  if (raw.position === 'lower-third' || raw.position === 'center' || raw.position === 'top-banner') {
    patch.position = raw.position;
  }
  if (typeof raw.fontFamily === 'string') patch.fontFamily = raw.fontFamily.slice(0, 80) as ObsStyleConfig['fontFamily'];
  if (typeof raw.fontSize === 'number' && Number.isFinite(raw.fontSize)) {
    patch.fontSize = Math.max(12, Math.min(120, Math.round(raw.fontSize)));
  }
  if (raw.fontWeight === 'normal' || raw.fontWeight === 'semibold' || raw.fontWeight === 'bold' || raw.fontWeight === 'extrabold') {
    patch.fontWeight = raw.fontWeight;
  }
  if (raw.fontStyle === 'normal' || raw.fontStyle === 'italic') patch.fontStyle = raw.fontStyle;
  if (raw.textTransform === 'none' || raw.textTransform === 'uppercase') patch.textTransform = raw.textTransform;
  if (raw.lineMode === 'auto' || raw.lineMode === '2-lines') patch.lineMode = raw.lineMode;
  if (typeof raw.textColor === 'string') patch.textColor = raw.textColor.slice(0, 32);
  if (typeof raw.accentColor === 'string') patch.accentColor = raw.accentColor.slice(0, 32);
  if (typeof raw.bgOpacity === 'number' && Number.isFinite(raw.bgOpacity)) {
    patch.bgOpacity = Math.max(0, Math.min(1, raw.bgOpacity));
  }
  if (typeof raw.bgColor === 'string') patch.bgColor = raw.bgColor.slice(0, 32);
  if (typeof raw.textShadow === 'boolean') patch.textShadow = raw.textShadow;
  if (raw.animation === 'fade' || raw.animation === 'slide-up' || raw.animation === 'blur' || raw.animation === 'none') {
    patch.animation = raw.animation;
  }
  if (typeof raw.showReference === 'boolean') patch.showReference = raw.showReference;
  if (typeof raw.showAccentLine === 'boolean') patch.showAccentLine = raw.showAccentLine;
  return patch;
}

export function sanitizeAudioTrack(
  raw: unknown,
  fallbackIdGenerator: () => string = () => `track-${Date.now()}`
): AudioTrackItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const safeUrl = sanitizeAssetUrl(obj.url, true);
  if (!safeUrl && obj.url && !obj.synthPreset) return null;

  const category =
    obj.category === 'ambiental' ||
    obj.category === 'bienvenida' ||
    obj.category === 'oracion' ||
    obj.category === 'transicion' ||
    obj.category === 'video' ||
    obj.category === 'general'
      ? obj.category
      : 'general';

  const synthPreset =
    obj.synthPreset === 'warm-pad' ||
    obj.synthPreset === 'soft-piano' ||
    obj.synthPreset === 'strings-amber' ||
    obj.synthPreset === 'deep-worship'
      ? obj.synthPreset
      : undefined;

  return {
    id: String(obj.id || fallbackIdGenerator()).slice(0, 128),
    title: String(obj.title || 'Pista').slice(0, 200),
    artist: typeof obj.artist === 'string' ? obj.artist.slice(0, 150) : '',
    category,
    url: safeUrl,
    durationSec:
      typeof obj.durationSec === 'number' && Number.isFinite(obj.durationSec)
        ? Math.max(0, obj.durationSec)
        : 0,
    ...(synthPreset ? { synthPreset } : {}),
  };
}

export function sanitizeAudioPatch(
  raw: Record<string, unknown>,
  fallbackIdGenerator?: () => string
): Partial<AudioDeckState> {
  const patch: Partial<AudioDeckState> = {};
  if (raw.status === 'playing' || raw.status === 'paused' || raw.status === 'stopped') {
    patch.status = raw.status;
  }
  if (raw.currentTrack !== undefined) {
    patch.currentTrack = raw.currentTrack === null ? null : sanitizeAudioTrack(raw.currentTrack, fallbackIdGenerator);
  }
  if (raw.playlistId !== undefined) {
    patch.playlistId = raw.playlistId === null ? null : String(raw.playlistId).slice(0, 128);
  }
  if (typeof raw.playlistName === 'string') patch.playlistName = raw.playlistName.slice(0, 120);
  if (typeof raw.volume === 'number' && Number.isFinite(raw.volume)) {
    patch.volume = Math.max(0, Math.min(100, Math.round(raw.volume)));
  }
  if (typeof raw.muted === 'boolean') patch.muted = raw.muted;
  if (typeof raw.loop === 'boolean') patch.loop = raw.loop;
  if (typeof raw.continuous === 'boolean') patch.continuous = raw.continuous;
  if (typeof raw.fadeMs === 'number' && Number.isFinite(raw.fadeMs)) {
    patch.fadeMs = Math.max(0, Math.min(10000, Math.round(raw.fadeMs)));
  }
  if (typeof raw.outputDeviceId === 'string') patch.outputDeviceId = raw.outputDeviceId.slice(0, 200);
  if (typeof raw.outputDeviceLabel === 'string') patch.outputDeviceLabel = raw.outputDeviceLabel.slice(0, 200);
  if (typeof raw.positionSec === 'number' && Number.isFinite(raw.positionSec)) {
    patch.positionSec = Math.max(0, raw.positionSec);
  }
  if (Array.isArray(raw.queue)) {
    patch.queue = raw.queue
      .slice(0, 100)
      .map((item) => sanitizeAudioTrack(item, fallbackIdGenerator))
      .filter((t): t is AudioTrackItem => Boolean(t));
  }
  return patch;
}

export function sanitizeStageProfilePatch(
  raw: Record<string, unknown>,
  current: StageState,
  ts = new Date().toISOString()
): StageState {
  const activeProfile: StageProfile =
    raw.activeProfile === 'musicos' || raw.activeProfile === 'produccion' || raw.activeProfile === 'pastor'
      ? raw.activeProfile
      : current.activeProfile;

  const marqueeSpeedSec =
    typeof raw.marqueeSpeedSec === 'number' && Number.isFinite(raw.marqueeSpeedSec)
      ? Math.max(5, Math.min(30, Math.round(raw.marqueeSpeedSec)))
      : current.marqueeSpeedSec ?? DEFAULT_STAGE_MARQUEE_SPEED_SEC;

  const fontSize =
    typeof raw.fontSize === 'number' && Number.isFinite(raw.fontSize)
      ? Math.max(18, Math.min(72, Math.round(raw.fontSize)))
      : current.fontSize ?? 36;

  return {
    ...current,
    activeProfile,
    showClock: typeof raw.showClock === 'boolean' ? raw.showClock : current.showClock,
    showNextStanza: typeof raw.showNextStanza === 'boolean' ? raw.showNextStanza : current.showNextStanza,
    showNextItem: typeof raw.showNextItem === 'boolean' ? raw.showNextItem : current.showNextItem,
    showChords: typeof raw.showChords === 'boolean' ? raw.showChords : current.showChords,
    marqueeSpeedSec,
    fontSize,
    updatedAt: ts,
  };
}

export function computeTickedTimers(
  timers: StageTimerItem[],
  nowMs = Date.now()
): { timers: StageTimerItem[]; changed: boolean } {
  let changed = false;
  const nextTimers = timers.map((t) => {
    if (!t.running || !t.startedAt) return t;
    const startedMs = Date.parse(t.startedAt);
    if (!Number.isFinite(startedMs)) return t;
    const elapsedSec = Math.max(0, Math.floor((nowMs - startedMs) / 1000));
    if (elapsedSec <= 0) return t;
    changed = true;
    if (t.mode === 'countup') {
      return { ...t, remainingSec: t.remainingSec + elapsedSec };
    }
    const nextRem = Math.max(0, t.remainingSec - elapsedSec);
    return { ...t, remainingSec: nextRem, running: nextRem > 0 };
  });
  return { timers: nextTimers, changed };
}

export function createDefaultLiveStateBase(ts = new Date().toISOString()): LiveBroadcastState {
  return {
    uiTheme: 'original',
    projection: createDefaultProjectionState(ts),
    obs: {
      visible: true,
      templateId: 'default',
      templateName: 'Subtítulo Inferior Cinematográfico',
      style: { ...DEFAULT_OBS_STYLE },
      updatedAt: ts,
    },
    stage: {
      ...DEFAULT_STAGE_SETTINGS,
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
      primary: {
        deck: 'primary',
        status: 'stopped',
        currentTrack: null,
        playlistId: null,
        playlistName: 'Audio Principal / Videos',
        volume: 85,
        muted: false,
        loop: false,
        continuous: false,
        fadeMs: 800,
        outputDeviceId: 'default',
        outputDeviceLabel: 'Salida Principal',
        positionSec: 0,
        queue: [],
        updatedAt: ts,
      },
      secondary: {
        deck: 'secondary',
        status: 'stopped',
        currentTrack: null,
        playlistId: null,
        playlistName: 'Música Ambiental',
        volume: 60,
        muted: false,
        loop: true,
        continuous: true,
        fadeMs: 1500,
        outputDeviceId: 'default',
        outputDeviceLabel: 'Consola Auxiliar / Ambiental',
        positionSec: 0,
        queue: [],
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
