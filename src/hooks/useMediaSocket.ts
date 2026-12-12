import { useCallback, useEffect, useRef, useState } from 'react';
import type { LiveBroadcastState, ProjectionMode, StageProfile, VideoCommandAction } from '../../shared/types';
import {
  getApiBaseUrl,
  getAuthToken,
  isCloudModeEnabled,
  isStandaloneModeEnabled,
  resolveRuntimeDataMode,
  setCloudModeEnabled,
  setStandaloneModeEnabled,
} from '../services/api';
import { getDataModePreference, isCloudFirestoreConfigured } from '../services/firebaseClient';

export function useMediaSocket(surface: 'operator' | 'projection' | 'obs' | 'stage' | 'audio', screenKey = '') {
  const [liveState, setLiveState] = useState<LiveBroadcastState | null>(null);
  const [connected, setConnected] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [backendError, setBackendError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimer = useRef<number | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const hasEverOpenedRef = useRef(false);
  const fallbackUnsubRef = useRef<(() => void) | null>(null);
  const fallbackDispatchRef = useRef<((event: string, payload?: unknown) => Promise<void>) | null>(null);

  useEffect(() => {
    let unmounted = false;

    const activateFallbackChannel = async (preferredMode?: 'cloud' | 'standalone') => {
      try {
        const useCloud =
          preferredMode === 'cloud' || (preferredMode !== 'standalone' && isCloudFirestoreConfigured());
        if (useCloud) {
          setCloudModeEnabled(true);
          const mod = await import('../services/firebaseCloud');
          if (unmounted) return;
          fallbackDispatchRef.current = mod.dispatchCloudLiveEvent;
          fallbackUnsubRef.current?.();
          fallbackUnsubRef.current = mod.subscribeCloudLive(
            surface,
            screenKey,
            (state) => {
              if (!unmounted) setLiveState(state);
            },
            (err) => {
              if (!unmounted) setAuthError(err);
            },
            (connErr) => {
              if (!unmounted) {
                setBackendError(connErr);
                setConnected(!connErr);
              }
            }
          );
          setConnected(true);
          setBackendError(null);
          return;
        }

        setStandaloneModeEnabled(true);
        const mod = await import('../services/vercelStandalone');
        if (unmounted) return;
        mod.setStandaloneBrowserMode(true);
        fallbackDispatchRef.current = mod.dispatchStandaloneLiveEvent;
        fallbackUnsubRef.current?.();
        fallbackUnsubRef.current = mod.subscribeStandaloneLive(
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
          setBackendError('No se pudo inicializar el canal en vivo.');
        }
      }
    };

    const connectWebSocket = () => {
      if (unmounted) return;
      const apiBase = getApiBaseUrl();

      if (isCloudModeEnabled() || isStandaloneModeEnabled()) {
        void activateFallbackChannel(isCloudModeEnabled() ? 'cloud' : 'standalone');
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
      const params = new URLSearchParams({ surface });

      const ws = new WebSocket(`${wsBase}/ws?${params.toString()}`);
      wsRef.current = ws;
      let rejectedAuth = false;

      ws.onopen = () => {
        if (unmounted) return;
        hasEverOpenedRef.current = true;
        reconnectAttemptsRef.current = 0;
        setConnected(true);
        setAuthError(null);
        setBackendError(null);
        const token = getAuthToken() || undefined;
        if (token || screenKey) {
          try {
            ws.send(JSON.stringify({ event: 'auth', token, key: screenKey || undefined }));
          } catch {
            // ignore send race on closing socket
          }
        }
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as import('../../shared/types').WsOutgoingFrame;
          if (msg.event === 'auth:required') {
            rejectedAuth = true;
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

      ws.onclose = async (ev) => {
        if (unmounted) return;
        setConnected(false);

        if (rejectedAuth || ev.code === 4001) {
          return;
        }

        // Fall back immediately to Firebase Cloud (or standalone) if WS backend isn't reachable on initial connect
        if (!hasEverOpenedRef.current && getDataModePreference() !== 'server') {
          if (isCloudFirestoreConfigured()) {
            await activateFallbackChannel('cloud');
            return;
          }
          if (!apiBase) {
            await activateFallbackChannel('standalone');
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
        reconnectTimer.current = window.setTimeout(connectWebSocket, delayMs);
      };
    };

    void resolveRuntimeDataMode().then((mode) => {
      if (unmounted) return;
      if (mode === 'cloud' || mode === 'standalone') {
        void activateFallbackChannel(mode);
      } else {
        connectWebSocket();
      }
    });

    return () => {
      unmounted = true;
      if (reconnectTimer.current) window.clearTimeout(reconnectTimer.current);
      fallbackUnsubRef.current?.();
      fallbackUnsubRef.current = null;
      fallbackDispatchRef.current = null;
      wsRef.current?.close();
    };
  }, [surface, screenKey]);

  const send = useCallback((event: string, payload?: unknown) => {
    if (fallbackDispatchRef.current) {
      void fallbackDispatchRef.current(event, payload);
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
