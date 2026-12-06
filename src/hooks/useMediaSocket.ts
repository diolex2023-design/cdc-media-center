import { useCallback, useEffect, useRef, useState } from 'react';
import type { LiveBroadcastState, ProjectionMode, StageProfile, VideoCommandAction } from '../../shared/types';
import {
  getApiBaseUrl,
  getAuthToken,
  isStandaloneModeEnabled,
  setStandaloneModeEnabled,
} from '../services/api';

export function useMediaSocket(surface: 'operator' | 'projection' | 'obs' | 'stage' | 'audio', screenKey = '') {
  const [liveState, setLiveState] = useState<LiveBroadcastState | null>(null);
  const [connected, setConnected] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [backendError, setBackendError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimer = useRef<number | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const hasEverOpenedRef = useRef(false);
  const standaloneUnsubRef = useRef<(() => void) | null>(null);
  const standaloneDispatchRef = useRef<((event: string, payload?: unknown) => Promise<void>) | null>(null);

  useEffect(() => {
    let unmounted = false;

    const activateStandaloneChannel = async () => {
      try {
        setStandaloneModeEnabled(true);
        const mod = await import('../services/vercelStandalone');
        if (unmounted) return;
        mod.setStandaloneBrowserMode(true);
        standaloneDispatchRef.current = mod.dispatchStandaloneLiveEvent;
        standaloneUnsubRef.current?.();
        standaloneUnsubRef.current = mod.subscribeStandaloneLive(
          surface,
          screenKey,
          (state) => {
            if (!unmounted) setLiveState(state);
          },
          (err) => {
            if (!unmounted) setAuthError(err);
          }
        );
        setConnected(true);
        setBackendError(null);
      } catch {
        if (!unmounted) {
          setBackendError('No se pudo inicializar el canal en vivo local.');
        }
      }
    };

    const connect = () => {
      if (unmounted) return;
      const apiBase = getApiBaseUrl();

      if (!apiBase && isStandaloneModeEnabled()) {
        void activateStandaloneChannel();
        return;
      }

      let wsBase = '';
      if (apiBase) {
        try {
          const parsed = new URL(apiBase);
          const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
          wsBase = `${wsProto}//${parsed.host}`;
        } catch {
          wsBase = '';
        }
      }
      if (!wsBase) {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        wsBase = `${protocol}//${window.location.host}`;
      }
      const token = getAuthToken() || '';
      const params = new URLSearchParams({ surface });
      if (token) params.set('token', token);
      if (screenKey) params.set('key', screenKey);

      const ws = new WebSocket(`${wsBase}/ws?${params.toString()}`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (unmounted) return;
        hasEverOpenedRef.current = true;
        reconnectAttemptsRef.current = 0;
        setConnected(true);
        setAuthError(null);
        setBackendError(null);
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.event === 'auth:required') {
            setAuthError(msg.payload?.message || 'Autorización de pantalla requerida');
            return;
          }
          if (msg.event === 'state:init' || msg.event === 'state:sync') {
            setLiveState(msg.payload);
          } else if (msg.event === 'projection:updated') {
            setLiveState((prev) => (prev ? { ...prev, projection: msg.payload } : prev));
          } else if (msg.event === 'projection:video_telemetry') {
            setLiveState((prev) =>
              prev
                ? {
                    ...prev,
                    projection: {
                      ...prev.projection,
                      ...(typeof msg.payload?.positionSec === 'number'
                        ? { videoPositionSec: msg.payload.positionSec }
                        : {}),
                      ...(typeof msg.payload?.durationSec === 'number'
                        ? { videoDurationSec: msg.payload.durationSec }
                        : {}),
                      ...(typeof msg.payload?.playing === 'boolean'
                        ? { videoPlaying: msg.payload.playing }
                        : {}),
                      ...(typeof msg.payload?.autoplayMuted === 'boolean'
                        ? { videoAutoplayMuted: msg.payload.autoplayMuted }
                        : {}),
                    },
                  }
                : prev
            );
          } else if (msg.event === 'obs:updated') {
            setLiveState((prev) => (prev ? { ...prev, obs: msg.payload } : prev));
          } else if (msg.event === 'stage:updated') {
            setLiveState((prev) => (prev ? { ...prev, stage: msg.payload } : prev));
          } else if (msg.event === 'stage:timers') {
            setLiveState((prev) =>
              prev ? { ...prev, stage: { ...prev.stage, timers: msg.payload } } : prev
            );
          } else if (msg.event === 'audio:updated') {
            setLiveState((prev) => (prev ? { ...prev, audio: msg.payload } : prev));
          } else if (msg.event === 'clients:presence') {
            setLiveState((prev) => (prev ? { ...prev, connectedSurfaces: msg.payload } : prev));
          } else if (msg.event === 'ui:theme') {
            const raw = msg.payload?.uiTheme;
            const nextTheme = raw === 'minimalist' || raw === 'colorful' ? raw : 'original';
            setLiveState((prev) => (prev ? { ...prev, uiTheme: nextTheme } : prev));
            window.dispatchEvent(new CustomEvent('cdc-ui-theme', { detail: nextTheme }));
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = async () => {
        if (unmounted) return;
        setConnected(false);

        // Detect static Vercel deployment (no Node/WS backend on same origin) on first failed WS handshake
        if (!apiBase && !hasEverOpenedRef.current) {
          let useStandalone = isStandaloneModeEnabled();
          if (!useStandalone) {
            try {
              const probe = await fetch('/api/auth/bootstrap-status', { cache: 'no-store' });
              const ct = (probe.headers.get('content-type') || '').toLowerCase();
              if (!probe.ok || !ct.includes('application/json')) {
                useStandalone = true;
              }
            } catch {
              useStandalone = true;
            }
          }
          if (useStandalone && !unmounted) {
            await activateStandaloneChannel();
            return;
          }
        }

        reconnectAttemptsRef.current += 1;
        if (!hasEverOpenedRef.current && reconnectAttemptsRef.current >= 2) {
          setBackendError(
            apiBase
              ? `No se pudo establecer conexión en tiempo real con ${apiBase}/ws. Verifica que el servidor Node.js esté activo y que CORS_ORIGIN permita este dominio.`
              : 'No se detectó un servidor WebSocket en tiempo real en este dominio. Verifica que el servidor Node.js esté activo.'
          );
        }
        const delayMs = Math.min(8000, 1500 + reconnectAttemptsRef.current * 1000);
        reconnectTimer.current = window.setTimeout(connect, delayMs);
      };
    };

    connect();

    return () => {
      unmounted = true;
      if (reconnectTimer.current) window.clearTimeout(reconnectTimer.current);
      standaloneUnsubRef.current?.();
      standaloneUnsubRef.current = null;
      standaloneDispatchRef.current = null;
      wsRef.current?.close();
    };
  }, [surface, screenKey]);

  const send = useCallback((event: string, payload?: unknown) => {
    if (standaloneDispatchRef.current) {
      void standaloneDispatchRef.current(event, payload);
      return;
    }
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ event, payload, token: getAuthToken() }));
    }
  }, []);

  const sendProjection = useCallback((patch: Record<string, unknown>) => send('projection:set', patch), [send]);
  const setProjectionMode = useCallback((mode: ProjectionMode) => send('projection:mode', { mode }), [send]);
  const updateObs = useCallback((patch: Record<string, unknown>) => send('obs:update', patch), [send]);
  const setStageProfile = useCallback(
    (patch: {
      activeProfile?: StageProfile;
      showClock?: boolean;
      showNextStanza?: boolean;
      showNextItem?: boolean;
      showChords?: boolean;
      marqueeSpeedSec?: number;
      fontSize?: number;
    }) =>
      send('stage:profile', patch),
    [send]
  );
  const sendStageMessage = useCallback(
    (text: string, priority: 'normal' | 'urgent' = 'normal', targetProfile: StageProfile | 'all' = 'all', requiresAck = true) =>
      send('stage:message', { text, priority, targetProfile, requiresAck }),
    [send]
  );
  const clearStageMessage = useCallback((id: string) => send('stage:message_clear', { id }), [send]);
  const ackStageMessage = useCallback((id: string, reader: string) => send('stage:message_ack', { id, reader }), [send]);
  const sendTimerAction = useCallback(
    (action: 'start' | 'pause' | 'reset' | 'create' | 'delete', data: Record<string, unknown>) =>
      send('stage:timer', { action, ...data }),
    [send]
  );
  const sendAudioCommand = useCallback(
    (deck: 'primary' | 'secondary', patch: Record<string, unknown>) => send('audio:command', { deck, patch }),
    [send]
  );
  const sendVideoCommand = useCallback(
    (cmd: {
      action?: VideoCommandAction;
      timeSec?: number;
      muted?: boolean;
      volume?: number;
      loop?: boolean;
    }) => send('projection:video_command', cmd),
    [send]
  );
  const sendVideoTelemetry = useCallback(
    (telemetry: {
      positionSec?: number;
      durationSec?: number;
      playing?: boolean;
      autoplayMuted?: boolean;
    }) => send('projection:video_telemetry', telemetry),
    [send]
  );

  return {
    liveState,
    connected,
    authError,
    backendError,
    sendProjection,
    setProjectionMode,
    updateObs,
    setStageProfile,
    sendStageMessage,
    clearStageMessage,
    ackStageMessage,
    sendTimerAction,
    sendAudioCommand,
    sendVideoCommand,
    sendVideoTelemetry,
  };
}
