import type http from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import { authenticateFromToken, getSettingValue, userHasPermission } from './auth';
import { timingSafeEqualStrings } from './crypto';
import { db, nowIso, uuid, writeAuditLog } from './db';
import {
  DEFAULT_OBS_STYLE,
  DEFAULT_STAGE_SETTINGS,
  createDefaultProjectionState,
  normalizeProjectionMode,
  sanitizeAudioPatch,
  sanitizeObsStylePatch,
  sanitizeProjectionPatch,
  sanitizeStageProfilePatch,
} from '../shared/liveSanitizers';
import {
  DEFAULT_STAGE_MARQUEE_SPEED_SEC,
  type AudioDeckState,
  type LiveBroadcastState,
  type ProjectionState,
  type StageMessageItem,
  type StageProfile,
  type StageTimerItem,
  type UiTheme,
  type UserSessionInfo,
} from '../shared/types';

import type { WsIncomingFrame } from '../shared/types';

interface AudioPlayerRow {
  volume?: number;
  muted?: number;
  loop_enabled?: number;
  continuous_enabled?: number;
  fade_ms?: number;
  output_id?: string;
}

interface ConnectedClient {
  ws: WebSocket;
  surface: 'operator' | 'projection' | 'obs' | 'stage' | 'audio';
  user: UserSessionInfo | null;
  screenAuthorized: boolean;
}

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

  const pRow = db.prepare(`SELECT * FROM AudioPlayers WHERE deck = 'primary'`).get() as AudioPlayerRow | undefined;
  const sRow = db.prepare(`SELECT * FROM AudioPlayers WHERE deck = 'secondary'`).get() as AudioPlayerRow | undefined;

  const defaultProjection = createDefaultProjectionState(ts);

  let savedProjection = defaultProjection;
  try {
    const rawProj = getSettingValue('live_projection_state', '');
    if (rawProj) {
      const parsedRaw = JSON.parse(rawProj) as Record<string, unknown>;
      savedProjection = {
        ...defaultProjection,
        ...sanitizeProjectionPatch(parsedRaw, defaultProjection),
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

  let savedStageSettings = { ...DEFAULT_STAGE_SETTINGS };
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
        const data = JSON.parse(raw.toString()) as WsIncomingFrame;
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
            const nextPayload = sanitizeProjectionPatch((data.payload || {}) as Record<string, unknown>, state.projection);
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
            const mode = normalizeProjectionMode(data.payload?.mode) || 'live';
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
            const obsPayload = (data.payload || {}) as Record<string, unknown>;
            state.obs = {
              ...state.obs,
              ...(typeof obsPayload.visible === 'boolean' ? { visible: obsPayload.visible } : {}),
              ...(typeof obsPayload.templateId === 'string' ? { templateId: obsPayload.templateId.slice(0, 128) } : {}),
              ...(typeof obsPayload.templateName === 'string' ? { templateName: obsPayload.templateName.slice(0, 120) } : {}),
              style: {
                ...state.obs.style,
                ...sanitizeObsStylePatch((obsPayload.style || {}) as Record<string, unknown>),
              },
              updatedAt: ts,
            };
            persistLiveSetting('live_obs_state', state.obs);
            broadcast('obs:updated', state.obs);
            break;
          }

          case 'stage:profile': {
            if (!userHasPermission(actor, 'stage', 'operate')) return;
            const stagePayload = (data.payload || {}) as Record<string, unknown>;
            state.stage = sanitizeStageProfilePatch(stagePayload, state.stage, ts);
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
            const patch = sanitizeAudioPatch((data.payload?.patch || {}) as Record<string, unknown>, uuid);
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
