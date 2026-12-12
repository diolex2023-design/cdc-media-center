import {
  DEFAULT_OBS_STYLE,
  DEFAULT_STAGE_SETTINGS,
  createDefaultProjectionState,
  normalizeProjectionMode,
  sanitizeAudioPatch,
  sanitizeObsStylePatch,
  sanitizeProjectionPatch,
  sanitizeStageProfilePatch,
} from '../../../shared/liveSanitizers';
import type {
  AudioDeckState,
  LiveBroadcastState,
  ProjectionState,
  StageMessageItem,
  StageTimerItem,
  UiTheme,
} from '../../../shared/types';
import { getCachedStandaloneDb, loadDb } from './storage';
import { nowIso, uuid, type StandaloneDbState } from './types';

const LIVE_STORAGE_KEY = 'cdc_media_live_state_v1';
const LIVE_CHANNEL_NAME = 'cdc_media_live_channel_v1';

export type StandaloneSurface = 'operator' | 'projection' | 'obs' | 'stage' | 'audio';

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
    currentTrack: deck === 'secondary' ? (firstPlaylist?.items?.[0] as AudioDeckState['currentTrack']) || null : null,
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
    queue: deck === 'secondary' ? ((firstPlaylist?.items || []) as AudioDeckState['queue']) : [],
    updatedAt: ts,
  });

  const defaultProjection = createDefaultProjectionState(ts);
  defaultProjection.mediaType = 'none';
  defaultProjection.bgDarkness = 52;
  defaultProjection.showSongMeta = true;
  defaultProjection.videoPlaying = false;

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
      primary: makeDeck('primary'),
      secondary: makeDeck('secondary'),
    },
    connectedSurfaces: { operator: 1, projection: 0, obs: 0, stage: 0, audio: 0 },
  };
}

let cachedLiveState: LiveBroadcastState | null = null;
let sharedChannel: BroadcastChannel | null = null;
const localListeners = new Set<(state: LiveBroadcastState) => void>();
const presenceByWindow = new Map<string, { surface: StandaloneSurface; seenAt: number }>();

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
  cachedLiveState = createDefaultLiveState(getCachedStandaloneDb() || undefined);
  return cachedLiveState;
}

export function persistAndBroadcastLiveState(next: LiveBroadcastState, notifyRemote = true): void {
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

export async function dispatchStandaloneLiveEvent(
  event: string,
  rawPayload: unknown = {}
): Promise<void> {
  const payload =
    rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
      ? (rawPayload as Record<string, unknown>)
      : {};
  const prev = getStandaloneLiveState();
  const ts = nowIso();
  let next: LiveBroadcastState = prev;

  if (event === 'projection:set') {
    const safePatch = sanitizeProjectionPatch(payload, prev.projection);
    next = { ...prev, projection: { ...prev.projection, ...safePatch, updatedAt: ts } };
  } else if (event === 'projection:mode') {
    const mode = normalizeProjectionMode(payload.mode) || 'live';
    next = { ...prev, projection: { ...prev.projection, mode, updatedAt: ts } };
  } else if (event === 'projection:video_command') {
    const patch: Partial<ProjectionState> = {};
    const action = payload.action;
    if (action === 'play' || action === 'pause' || action === 'restart' || action === 'seek') {
      const timeSec =
        typeof payload.timeSec === 'number' && Number.isFinite(payload.timeSec)
          ? Math.max(0, payload.timeSec)
          : undefined;
      patch.videoCommand = { seq: Date.now(), action, timeSec };
      if (action === 'play' || action === 'restart') patch.videoPlaying = true;
      if (action === 'pause') patch.videoPlaying = false;
      if (action === 'seek' && timeSec !== undefined) patch.videoPositionSec = timeSec;
    }
    if (typeof payload.muted === 'boolean') patch.videoMuted = payload.muted;
    if (typeof payload.volume === 'number' && Number.isFinite(payload.volume)) {
      patch.videoVolume = Math.max(0, Math.min(100, Math.round(payload.volume)));
    }
    if (typeof payload.loop === 'boolean') patch.videoLoop = payload.loop;
    next = { ...prev, projection: { ...prev.projection, ...patch, updatedAt: ts } };
  } else if (event === 'projection:video_telemetry') {
    next = {
      ...prev,
      projection: {
        ...prev.projection,
        ...(typeof payload.positionSec === 'number' && Number.isFinite(payload.positionSec)
          ? { videoPositionSec: Math.max(0, payload.positionSec) }
          : {}),
        ...(typeof payload.durationSec === 'number' && Number.isFinite(payload.durationSec)
          ? { videoDurationSec: Math.max(0, payload.durationSec) }
          : {}),
        ...(typeof payload.playing === 'boolean' ? { videoPlaying: payload.playing } : {}),
        ...(typeof payload.autoplayMuted === 'boolean' ? { videoAutoplayMuted: payload.autoplayMuted } : {}),
      },
    };
  } else if (event === 'obs:update') {
    const styleObj = payload.style && typeof payload.style === 'object' ? (payload.style as Record<string, unknown>) : null;
    const safeStyle = styleObj ? sanitizeObsStylePatch(styleObj) : {};
    next = {
      ...prev,
      obs: {
        ...prev.obs,
        ...(typeof payload.visible === 'boolean' ? { visible: payload.visible } : {}),
        ...(typeof payload.templateId === 'string' && payload.templateId
          ? { templateId: payload.templateId.slice(0, 128) }
          : {}),
        ...(typeof payload.templateName === 'string' && payload.templateName
          ? { templateName: payload.templateName.slice(0, 120) }
          : {}),
        style: Object.keys(safeStyle).length > 0 ? { ...prev.obs.style, ...safeStyle } : prev.obs.style,
        updatedAt: ts,
      },
    };
  } else if (event === 'stage:profile') {
    next = { ...prev, stage: sanitizeStageProfilePatch(payload, prev.stage, ts) };
  } else if (event === 'stage:message') {
    const targetProfile =
      payload.targetProfile === 'pastor' || payload.targetProfile === 'musicos' || payload.targetProfile === 'produccion'
        ? payload.targetProfile
        : 'all';
    const msgItem: StageMessageItem = {
      id: uuid(),
      text: String(payload.text || '').trim().slice(0, 600),
      senderName: 'Consola',
      priority: payload.priority === 'urgent' ? 'urgent' : 'normal',
      targetProfile,
      requiresAck: Boolean(payload.requiresAck ?? true),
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
        messages: prev.stage.messages.filter((m) => m.id !== String(payload.id || '')),
        updatedAt: ts,
      },
    };
  } else if (event === 'stage:message_ack') {
    const msgId = String(payload.id || '');
    const readerName = String(payload.reader || 'Tarima').trim().slice(0, 60) || 'Tarima';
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
    const act = payload.action;
    let timers: StageTimerItem[] = [...prev.stage.timers];
    if (act === 'create' && timers.length < 25) {
      const dur = Math.max(10, Math.min(86400, Number(payload.durationSec) || 300));
      timers.push({
        id: uuid(),
        label: String(payload.label || 'Temporizador').slice(0, 80),
        mode: payload.mode === 'countup' ? 'countup' : 'countdown',
        durationSec: dur,
        remainingSec: payload.mode === 'countup' ? 0 : dur,
        running: false,
        startedAt: null,
        updatedAt: ts,
      });
    } else if (act === 'delete') {
      timers = timers.filter((t) => t.id !== String(payload.id || ''));
    } else if (act === 'start') {
      timers = timers.map((t) => (t.id === String(payload.id || '') ? { ...t, running: true, startedAt: ts, updatedAt: ts } : t));
    } else if (act === 'pause') {
      timers = timers.map((t) => (t.id === String(payload.id || '') ? { ...t, running: false, updatedAt: ts } : t));
    } else if (act === 'reset') {
      timers = timers.map((t) =>
        t.id === String(payload.id || '')
          ? { ...t, running: false, remainingSec: t.mode === 'countup' ? 0 : t.durationSec, updatedAt: ts }
          : t
      );
    }
    next = { ...prev, stage: { ...prev.stage, timers, updatedAt: ts } };
  } else if (event === 'audio:command') {
    const deck = payload.deck === 'secondary' ? 'secondary' : 'primary';
    const rawPatch = payload.patch && typeof payload.patch === 'object' ? (payload.patch as Record<string, unknown>) : {};
    const safePatch = sanitizeAudioPatch(rawPatch, uuid);
    next = {
      ...prev,
      audio: {
        ...prev.audio,
        [deck]: { ...prev.audio[deck], ...safePatch, updatedAt: ts },
      },
    };
  }

  persistAndBroadcastLiveState(next, true);
}

export function subscribeStandaloneLive(
  surface: StandaloneSurface,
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
    const counts: Record<StandaloneSurface, number> = { operator: 0, projection: 0, obs: 0, stage: 0, audio: 0 };
    for (const [id, info] of presenceByWindow.entries()) {
      if (info.seenAt < cutoff) {
        presenceByWindow.delete(id);
      } else if (info.surface in counts) {
        counts[info.surface] += 1;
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
      const updated: LiveBroadcastState = { ...cur, connectedSurfaces: counts };
      cachedLiveState = updated;
      onState(updated);
    }
  };

  const listener = (s: LiveBroadcastState) => {
    if (!stopped) onState(s);
  };
  localListeners.add(listener);

  const ch = getChannel();
  const onChannelMsg = (ev: MessageEvent<{ type?: string; payload?: LiveBroadcastState; windowId?: string; surface?: StandaloneSurface; replyWanted?: boolean }>) => {
    if (stopped) return;
    const data = ev.data;
    if (data?.type === 'state:sync' && data?.payload) {
      cachedLiveState = data.payload;
      onState(cachedLiveState);
    } else if (data?.type === 'presence:ping' && data?.windowId && data?.surface) {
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
