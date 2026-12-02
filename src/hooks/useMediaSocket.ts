import { useCallback, useEffect, useRef, useState } from 'react';
import type { LiveBroadcastState, ProjectionMode, StageProfile, VideoCommandAction } from '../../shared/types';
import { getAuthToken } from '../services/api';

export function useMediaSocket(surface: 'operator' | 'projection' | 'obs' | 'stage' | 'audio', screenKey = '') {
  const [liveState, setLiveState] = useState<LiveBroadcastState | null>(null);
  const [connected, setConnected] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimer = useRef<number | null>(null);

  useEffect(() => {
    let unmounted = false;

    const connect = () => {
      if (unmounted) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const token = getAuthToken() || '';
      const params = new URLSearchParams({ surface });
      if (token) params.set('token', token);
      if (screenKey) params.set('key', screenKey);

      const ws = new WebSocket(`${protocol}//${window.location.host}/ws?${params.toString()}`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (unmounted) return;
        setConnected(true);
        setAuthError(null);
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

      ws.onclose = () => {
        if (unmounted) return;
        setConnected(false);
        reconnectTimer.current = window.setTimeout(connect, 2000);
      };
    };

    connect();

    return () => {
      unmounted = true;
      if (reconnectTimer.current) window.clearTimeout(reconnectTimer.current);
      wsRef.current?.close();
    };
  }, [surface, screenKey]);

  const send = useCallback((event: string, payload?: unknown) => {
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
