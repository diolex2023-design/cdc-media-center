import { doc, getDoc, onSnapshot, serverTimestamp, setDoc, type Unsubscribe } from 'firebase/firestore';
import {
  DEFAULT_OBS_STYLE,
  computeTickedTimers,
  createDefaultLiveStateBase,
  normalizeProjectionMode,
  sanitizeAudioPatch,
  sanitizeObsStylePatch,
  sanitizeProjectionPatch,
  sanitizeStageProfilePatch,
} from '../../../shared/liveSanitizers';
import type {
  AppModule,
  LiveBroadcastState,
  ProjectionState,
  StageMessageItem,
  StageTimerItem,
  UiTheme,
} from '../../../shared/types';
import { ApiError } from '../api';
import {
  OperationType,
  getFirebaseAuth,
  getFirestoreDb,
  handleFirestoreError,
  testFirestoreConnection,
} from '../firebaseClient';
import {
  ensureCloudSessionUser,
  hasCloudPermission,
  remapLegacyFactoryBackdropUrl,
  verifyScreenLockSecret,
} from './authBootstrap';
import { nowIso, sanitizeForFirestore, uuid } from './types';

const LIVE_CHANNEL_NAME = 'cdc_media_live_cloud_local_v1';

function createDefaultCloudLiveState(): LiveBroadcastState {
  const base = createDefaultLiveStateBase(nowIso());
  base.obs.templateId = 'obs_cinematic_lower';
  base.connectedSurfaces = { operator: 1, projection: 0, obs: 0, stage: 0, audio: 0 };
  return base;
}

let latestCloudLiveState: LiveBroadcastState = createDefaultCloudLiveState();
let localBroadcastChannel: BroadcastChannel | null = null;
const localLiveSubscribers = new Set<(state: LiveBroadcastState) => void>();

export function getLatestCloudLiveState(): LiveBroadcastState {
  return latestCloudLiveState;
}

export function setCloudLiveUiTheme(uiTheme: UiTheme): void {
  latestCloudLiveState = { ...latestCloudLiveState, uiTheme };
}

function getLocalBroadcastChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!localBroadcastChannel) {
    localBroadcastChannel = new BroadcastChannel(LIVE_CHANNEL_NAME);
  }
  return localBroadcastChannel;
}

export function hydrateLiveBroadcastDoc(data: unknown): LiveBroadcastState {
  const fallback = createDefaultCloudLiveState();
  if (!data || typeof data !== 'object') return fallback;
  const raw = data as {
    uiTheme?: unknown;
    projection?: Partial<ProjectionState>;
    obs?: Partial<LiveBroadcastState['obs']>;
    stage?: Partial<LiveBroadcastState['stage']>;
    audio?: {
      primary?: Partial<LiveBroadcastState['audio']['primary']>;
      secondary?: Partial<LiveBroadcastState['audio']['secondary']>;
    };
  };

  const mergedProjection: ProjectionState = {
    ...fallback.projection,
    ...(raw.projection || {}),
  };
  if (mergedProjection.backgroundUrl) {
    mergedProjection.backgroundUrl = remapLegacyFactoryBackdropUrl(mergedProjection.backgroundUrl);
  }

  return {
    uiTheme: raw.uiTheme === 'minimalist' || raw.uiTheme === 'colorful' ? raw.uiTheme : 'original',
    projection: mergedProjection,
    obs: {
      ...fallback.obs,
      ...(raw.obs || {}),
      style: { ...DEFAULT_OBS_STYLE, ...(raw.obs?.style || {}) },
    },
    stage: {
      ...fallback.stage,
      ...(raw.stage || {}),
      messages: Array.isArray(raw.stage?.messages) ? raw.stage.messages : [],
      timers: Array.isArray(raw.stage?.timers) ? raw.stage.timers : fallback.stage.timers,
    },
    audio: {
      primary: { ...fallback.audio.primary, ...(raw.audio?.primary || {}) },
      secondary: { ...fallback.audio.secondary, ...(raw.audio?.secondary || {}) },
    },
    connectedSurfaces: latestCloudLiveState.connectedSurfaces,
  };
}

export async function dispatchCloudLiveEvent(event: string, rawPayload: unknown = {}): Promise<void> {
  const payload = (rawPayload && typeof rawPayload === 'object' ? rawPayload : {}) as Record<string, unknown>;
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
    const safePatch = payload && typeof payload === 'object' ? sanitizeProjectionPatch(payload, prev.projection) : {};
    next = { ...prev, projection: { ...prev.projection, ...safePatch, updatedAt: ts } };
  } else if (event === 'projection:mode') {
    const mode = normalizeProjectionMode(payload?.mode) ?? 'live';
    next = { ...prev, projection: { ...prev.projection, mode, updatedAt: ts } };
  } else if (event === 'projection:video_command') {
    const patch: Partial<ProjectionState> = {};
    if (
      payload?.action === 'play' ||
      payload?.action === 'pause' ||
      payload?.action === 'restart' ||
      payload?.action === 'seek'
    ) {
      const timeSec =
        typeof payload.timeSec === 'number' && Number.isFinite(payload.timeSec)
          ? Math.max(0, payload.timeSec)
          : undefined;
      patch.videoCommand = { seq: Date.now(), action: payload.action, timeSec };
      if (payload.action === 'play' || payload.action === 'restart') patch.videoPlaying = true;
      if (payload.action === 'pause') patch.videoPlaying = false;
      if (payload.action === 'seek' && timeSec !== undefined) patch.videoPositionSec = timeSec;
    }
    if (typeof payload?.muted === 'boolean') patch.videoMuted = payload.muted;
    if (typeof payload?.volume === 'number' && Number.isFinite(payload.volume)) {
      patch.videoVolume = Math.max(0, Math.min(100, Math.round(payload.volume)));
    }
    if (typeof payload?.loop === 'boolean') patch.videoLoop = payload.loop;
    next = { ...prev, projection: { ...prev.projection, ...patch, updatedAt: ts } };
  } else if (event === 'projection:video_telemetry') {
    shouldSyncFirestore = false;
    next = {
      ...prev,
      projection: {
        ...prev.projection,
        ...(typeof payload?.positionSec === 'number' && Number.isFinite(payload.positionSec)
          ? { videoPositionSec: Math.max(0, payload.positionSec) }
          : {}),
        ...(typeof payload?.durationSec === 'number' && Number.isFinite(payload.durationSec)
          ? { videoDurationSec: Math.max(0, payload.durationSec) }
          : {}),
        ...(typeof payload?.playing === 'boolean' ? { videoPlaying: payload.playing } : {}),
        ...(typeof payload?.autoplayMuted === 'boolean' ? { videoAutoplayMuted: payload.autoplayMuted } : {}),
      },
    };
  } else if (event === 'obs:update') {
    const rawStyle = payload?.style && typeof payload.style === 'object' ? (payload.style as Record<string, unknown>) : {};
    const safeStyle = sanitizeObsStylePatch(rawStyle);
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
    next = {
      ...prev,
      stage: sanitizeStageProfilePatch(payload, prev.stage, ts),
    };
  } else if (event === 'stage:message') {
    const targetProfile =
      payload?.targetProfile === 'pastor' || payload?.targetProfile === 'musicos' || payload?.targetProfile === 'produccion'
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
        const elapsed =
          t.running && t.startedAt ? Math.max(0, Math.floor((nowMs - Date.parse(t.startedAt)) / 1000)) : 0;
        const rem = t.mode === 'countup' ? t.remainingSec + elapsed : Math.max(0, t.remainingSec - elapsed);
        return { ...t, running: false, remainingSec: rem, startedAt: null, updatedAt: ts };
      });
    } else if (act === 'reset') {
      timers = timers.map((t) =>
        t.id === payload?.id
          ? {
              ...t,
              running: false,
              remainingSec: t.mode === 'countup' ? 0 : t.durationSec,
              startedAt: null,
              updatedAt: ts,
            }
          : t
      );
    }
    next = { ...prev, stage: { ...prev.stage, timers, updatedAt: ts } };
  } else if (event === 'audio:command') {
    const deck = payload?.deck === 'secondary' ? 'secondary' : 'primary';
    const rawPatch = payload?.patch && typeof payload.patch === 'object' ? (payload.patch as Record<string, unknown>) : {};
    const safeAudio = sanitizeAudioPatch(rawPatch, uuid);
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
    const { timers } = computeTickedTimers(rawSnapshotState.stage.timers || []);
    const computed: LiveBroadcastState = {
      ...rawSnapshotState,
      stage: {
        ...rawSnapshotState.stage,
        timers,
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
