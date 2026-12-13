import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Maximize2, Lock, Play, Volume2 } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { SlideCanvasRenderer } from '../components/presentations/SlideCanvasRenderer';
import { useMediaSocket } from '../hooks/useMediaSocket';
import { resolveAssetUrl } from '../services/api';
import { extractGoogleDriveFileId, isVideoAssetUrl } from '../../shared/mediaSanitizers';
import { getFirebaseAuth } from '../services/firebaseClient';
import { useResolvedOfflineMediaInfo, useResolvedOfflineMediaUrl } from '../services/mediaOfflineCache';
import { ResolvedMediaImg } from '../components/MediaUploadFeedback';
import type { ProjectionTransition, VideoTransportCommand } from '../../shared/types';

const ResolvedMotionBackdrop: React.FC<{
  rawUrl: string;
  assetId?: string | null;
  mediaType?: 'image' | 'video';
  alt: string;
  durationSec: number;
  brightness: number;
}> = ({ rawUrl, assetId, mediaType, alt, durationSec, brightness }) => {
  const { url: resolvedUrl, mimeType } = useResolvedOfflineMediaInfo(rawUrl, assetId);
  const isVideo =
    mediaType === 'video' ||
    Boolean(mimeType && mimeType.toLowerCase().startsWith('video/')) ||
    isVideoAssetUrl(rawUrl, mediaType);

  if (!resolvedUrl) {
    return (
      <div
        style={{ filter: `brightness(${brightness / 100})` }}
        className="absolute inset-0 bg-gradient-to-br from-[#0B0F17] via-[#121826] to-[#0B0F17]"
      />
    );
  }

  if (isVideo) {
    return (
      <motion.video
        key={rawUrl}
        src={resolvedUrl}
        aria-label={alt}
        autoPlay
        loop
        muted
        playsInline
        preload="auto"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: Math.max(0.25, durationSec) }}
        style={{ filter: `brightness(${brightness / 100})` }}
        className="absolute inset-0 w-full h-full object-cover transition-[filter] duration-300"
      />
    );
  }

  return (
    <motion.img
      key={rawUrl}
      src={resolvedUrl}
      alt={alt}
      referrerPolicy="no-referrer"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: Math.max(0.25, durationSec) }}
      style={{ filter: `brightness(${brightness / 100})` }}
      className="absolute inset-0 w-full h-full object-cover transition-[filter] duration-300"
    />
  );
};

let projectionHasUserGesture = false;

type VideoTelemetryFn = (telemetry: {
  positionSec?: number;
  durationSec?: number;
  playing?: boolean;
  autoplayMuted?: boolean;
}) => void;

const VideoProjectionPlayer: React.FC<{
  mediaUrl: string;
  assetId?: string | null;
  title: string;
  brightness: number;
  videoPlaying?: boolean;
  videoMuted?: boolean;
  videoVolume?: number;
  videoLoop?: boolean;
  videoCommand?: VideoTransportCommand | null;
  onTelemetry: VideoTelemetryFn;
}> = ({
  mediaUrl,
  assetId,
  title,
  brightness,
  videoPlaying = true,
  videoMuted = false,
  videoVolume = 100,
  videoLoop = false,
  videoCommand,
  onTelemetry,
}) => {
  const [retryNonce, setRetryNonce] = useState(0);
  const {
    url: playableUrl,
    loading: resolvingMedia,
    unavailable: mediaUnavailable,
  } = useResolvedOfflineMediaInfo(mediaUrl, assetId, retryNonce);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [autoplayMuted, setAutoplayMuted] = useState(false);
  const [needsManualPlay, setNeedsManualPlay] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [drivePreviewFallback, setDrivePreviewFallback] = useState(false);
  const driveFileId = extractGoogleDriveFileId(mediaUrl);
  const autoplayMutedRef = useRef(false);
  const playInFlightRef = useRef(false);
  const mountedRef = useRef(false);
  const playableUrlRef = useRef(playableUrl);
  const videoPlayingRef = useRef(videoPlaying);
  const videoMutedRef = useRef(videoMuted);
  const videoVolumeRef = useRef(videoVolume);
  const lastCmdSeqRef = useRef<number>(videoCommand?.seq ?? 0);
  const lastTelemetryAtRef = useRef<number>(0);
  const onTelemetryRef = useRef(onTelemetry);

  useEffect(() => {
    playableUrlRef.current = playableUrl;
    videoPlayingRef.current = videoPlaying;
    videoMutedRef.current = videoMuted;
    videoVolumeRef.current = videoVolume;
    onTelemetryRef.current = onTelemetry;
  }, [playableUrl, videoPlaying, videoMuted, videoVolume, onTelemetry]);

  const attemptPlay = useCallback(async () => {
    const v = videoRef.current;
    if (!v || !playableUrlRef.current || playInFlightRef.current) return;
    playInFlightRef.current = true;
    setLoadError('');
    const wantMuted = Boolean(videoMutedRef.current);
    v.volume = Math.max(0, Math.min(1, (videoVolumeRef.current ?? 100) / 100));
    v.muted = wantMuted || (autoplayMutedRef.current && !projectionHasUserGesture);

    try {
      await v.play();
      const forcedMute = v.muted && !wantMuted;
      autoplayMutedRef.current = forcedMute;
      setAutoplayMuted(forcedMute);
      setNeedsManualPlay(false);
      onTelemetryRef.current({
        playing: true,
        autoplayMuted: forcedMute,
        positionSec: v.currentTime || 0,
        durationSec: Number.isFinite(v.duration) ? v.duration : 0,
      });
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        // Interrupted by load/metadata settling; onCanPlay will trigger playback
        return;
      }
      // Browser blocked unmuted autoplay: fall back to muted autoplay so video always starts immediately
      try {
        autoplayMutedRef.current = true;
        v.muted = true;
        await v.play();
        setAutoplayMuted(true);
        setNeedsManualPlay(false);
        onTelemetryRef.current({
          playing: true,
          autoplayMuted: true,
          positionSec: v.currentTime || 0,
          durationSec: Number.isFinite(v.duration) ? v.duration : 0,
        });
      } catch (err2: any) {
        if (err2?.name !== 'AbortError') {
          setNeedsManualPlay(true);
          onTelemetryRef.current({ playing: false, autoplayMuted: true });
        }
      }
    } finally {
      playInFlightRef.current = false;
    }
  }, []);

  const handleUnmuteGesture = useCallback(async () => {
    projectionHasUserGesture = true;
    const v = videoRef.current;
    if (!v || !playableUrlRef.current) return;
    autoplayMutedRef.current = false;
    v.muted = Boolean(videoMutedRef.current);
    v.volume = Math.max(0, Math.min(1, (videoVolumeRef.current ?? 100) / 100));
    try {
      await v.play();
      setAutoplayMuted(false);
      setNeedsManualPlay(false);
      onTelemetryRef.current({
        playing: true,
        autoplayMuted: false,
        positionSec: v.currentTime || 0,
        durationSec: Number.isFinite(v.duration) ? v.duration : 0,
      });
    } catch {
      // Ignore if still blocked
    }
  }, []);

  // Reset state on new mediaUrl without calling play() before playableUrl resolves
  useEffect(() => {
    mountedRef.current = true;
    autoplayMutedRef.current = false;
    playInFlightRef.current = false;
    setAutoplayMuted(false);
    setNeedsManualPlay(false);
    setLoadError('');
    setDrivePreviewFallback(false);
    lastCmdSeqRef.current = videoCommand?.seq ?? 0;
    const v = videoRef.current;
    if (!v) return;
    v.loop = Boolean(videoLoop);
    v.volume = Math.max(0, Math.min(1, (videoVolume ?? 100) / 100));
    v.muted = Boolean(videoMuted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaUrl, assetId]);

  // Trigger playback only once playableUrl is ready
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !playableUrl) return;
    setNeedsManualPlay(false);
    setLoadError('');
    v.loop = Boolean(videoLoop);
    v.volume = Math.max(0, Math.min(1, (videoVolumeRef.current ?? 100) / 100));
    if (videoPlayingRef.current !== false) {
      void attemptPlay();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playableUrl, attemptPlay]);

  // Sync volume, mute & loop properties live without cancelling muted autoplay
  useEffect(() => {
    const v = videoRef.current;
    if (!v) return;
    v.loop = Boolean(videoLoop);
    v.volume = Math.max(0, Math.min(1, (videoVolume ?? 100) / 100));
    if (videoMuted) {
      autoplayMutedRef.current = false;
      v.muted = true;
      setAutoplayMuted(false);
    } else if (!autoplayMutedRef.current || projectionHasUserGesture) {
      autoplayMutedRef.current = false;
      v.muted = false;
      setAutoplayMuted(false);
    }
  }, [videoLoop, videoVolume, videoMuted, autoplayMuted]);

  // Execute discrete transport commands (play / pause / restart / seek)
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !playableUrl || !videoCommand || videoCommand.seq === lastCmdSeqRef.current) return;
    lastCmdSeqRef.current = videoCommand.seq;

    if (videoCommand.action === 'pause') {
      v.pause();
      onTelemetryRef.current({
        playing: false,
        positionSec: v.currentTime || 0,
        durationSec: Number.isFinite(v.duration) ? v.duration : 0,
      });
    } else if (videoCommand.action === 'play') {
      void attemptPlay();
    } else if (videoCommand.action === 'restart') {
      v.currentTime = 0;
      void attemptPlay();
    } else if (videoCommand.action === 'seek') {
      const dur = Number.isFinite(v.duration) ? v.duration : 999999;
      v.currentTime = Math.max(0, Math.min(dur, videoCommand.timeSec ?? 0));
      onTelemetryRef.current({
        positionSec: v.currentTime || 0,
        durationSec: Number.isFinite(v.duration) ? v.duration : 0,
      });
    }
  }, [videoCommand, playableUrl, attemptPlay]);

  // Keep play/pause aligned when videoPlaying toggles after mount
  useEffect(() => {
    if (!mountedRef.current) return;
    const v = videoRef.current;
    if (!v || !playableUrl) return;
    if (videoPlaying === false && !v.paused) {
      v.pause();
    } else if (videoPlaying === true && v.paused && !v.ended && !needsManualPlay && v.readyState >= 2) {
      void attemptPlay();
    }
  }, [videoPlaying, playableUrl, needsManualPlay, attemptPlay]);

  // Any pointer/key gesture inside /projection unlocks audio automatically
  useEffect(() => {
    if (!autoplayMuted && !needsManualPlay) return;
    const onGesture = () => {
      void handleUnmuteGesture();
    };
    window.addEventListener('pointerdown', onGesture, { once: true });
    window.addEventListener('keydown', onGesture, { once: true });
    return () => {
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('keydown', onGesture);
    };
  }, [autoplayMuted, needsManualPlay, handleUnmuteGesture]);

  const hasCloudAuth = Boolean(getFirebaseAuth()?.currentUser);
  const unavailableMessage = mediaUnavailable
    ? mediaUrl.startsWith('/cdc-local-media/')
      ? `El video "${title || 'seleccionado'}" está guardado solo en el navegador donde se subió.`
      : mediaUrl.startsWith('/cdc-cloud-media/') && !hasCloudAuth
      ? `Inicia sesión con Google en este navegador (o guarda todo offline en Configuración) para reproducir "${title || 'este video'}".`
      : `No se pudo descargar "${title || 'este video'}" desde la nube.`
    : '';

  if (drivePreviewFallback && driveFileId) {
    return (
      <div className="absolute inset-0 w-full h-full bg-black">
        <iframe
          src={`https://drive.google.com/file/d/${encodeURIComponent(driveFileId)}/preview?autoplay=1`}
          title={title || 'Video de Google Drive'}
          allow="autoplay; fullscreen"
          allowFullScreen
          style={{ filter: `brightness(${brightness / 100})` }}
          className="w-full h-full border-0 bg-black"
        />
      </div>
    );
  }

  return (
    <div className="absolute inset-0 w-full h-full bg-black">
      <video
        ref={videoRef}
        src={playableUrl || undefined}
        autoPlay={Boolean(playableUrl && videoPlaying !== false)}
        playsInline
        preload="auto"
        loop={Boolean(videoLoop)}
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          setLoadError('');
          onTelemetryRef.current({
            durationSec: Number.isFinite(v.duration) ? v.duration : 0,
            positionSec: v.currentTime || 0,
            playing: !v.paused,
          });
        }}
        onCanPlay={(e) => {
          const v = e.currentTarget;
          if (videoPlayingRef.current !== false && v.paused && !v.ended) {
            void attemptPlay();
          }
        }}
        onPlay={(e) => {
          const v = e.currentTarget;
          onTelemetryRef.current({
            playing: true,
            autoplayMuted: v.muted && !videoMutedRef.current,
            positionSec: v.currentTime || 0,
            durationSec: Number.isFinite(v.duration) ? v.duration : 0,
          });
        }}
        onPause={(e) => {
          const v = e.currentTarget;
          if (!v.ended) {
            onTelemetryRef.current({
              playing: false,
              positionSec: v.currentTime || 0,
              durationSec: Number.isFinite(v.duration) ? v.duration : 0,
            });
          }
        }}
        onEnded={(e) => {
          const v = e.currentTarget;
          if (!videoLoop) {
            onTelemetryRef.current({
              playing: false,
              positionSec: Number.isFinite(v.duration) ? v.duration : v.currentTime || 0,
              durationSec: Number.isFinite(v.duration) ? v.duration : 0,
            });
          }
        }}
        onSeeked={(e) => {
          const v = e.currentTarget;
          onTelemetryRef.current({
            positionSec: v.currentTime || 0,
            durationSec: Number.isFinite(v.duration) ? v.duration : 0,
          });
        }}
        onTimeUpdate={(e) => {
          const now = Date.now();
          if (now - lastTelemetryAtRef.current < 480) return;
          lastTelemetryAtRef.current = now;
          const v = e.currentTarget;
          onTelemetryRef.current({
            positionSec: v.currentTime || 0,
            durationSec: Number.isFinite(v.duration) ? v.duration : 0,
            playing: !v.paused,
            autoplayMuted: v.muted && !videoMutedRef.current,
          });
        }}
        onError={(e) => {
          if (driveFileId && !playableUrl.startsWith('blob:')) {
            setLoadError('');
            setDrivePreviewFallback(true);
            onTelemetryRef.current({ playing: true });
            return;
          }
          const errCode = e.currentTarget.error?.code;
          const detail =
            errCode === 2
              ? 'Error de red al cargar el video.'
              : errCode === 3
              ? 'El archivo de video está dañado o su códec no pudo decodificarse.'
              : 'Formato no compatible en este navegador. Usa MP4 (H.264) o WebM.';
          setLoadError(`No se pudo reproducir "${title || 'este video'}". ${detail}`);
          onTelemetryRef.current({ playing: false });
        }}
        style={{ filter: `brightness(${brightness / 100})` }}
        className="w-full h-full object-contain bg-black transition-[filter] duration-300"
      />

      {resolvingMedia && !playableUrl && (
        <div className="fixed inset-x-6 bottom-16 z-30 mx-auto max-w-md rounded-xl border border-cyan-500/40 bg-black/85 px-4 py-3 text-center text-xs text-cyan-200 backdrop-blur-sm">
          Preparando video para reproducción...
        </div>
      )}

      {(loadError || unavailableMessage) && (
        <div className="fixed inset-x-6 bottom-16 z-30 mx-auto max-w-lg rounded-xl border border-red-500/50 bg-black/90 px-4 py-3 text-center text-xs text-red-200 backdrop-blur-sm space-y-2">
          <div>{loadError || unavailableMessage}</div>
          <button
            type="button"
            onClick={() => {
              setLoadError('');
              setRetryNonce((n) => n + 1);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-red-400/50 bg-red-500/20 px-3 py-1 text-[11px] font-semibold text-white hover:bg-red-500/35"
          >
            Reintentar carga
          </button>
        </div>
      )}

      {(needsManualPlay || autoplayMuted) && !loadError && !unavailableMessage && playableUrl && (
        <button
          type="button"
          onClick={() => void handleUnmuteGesture()}
          className="fixed bottom-4 left-4 z-30 inline-flex items-center gap-2 rounded-lg border border-amber-400/60 bg-black/85 px-4 py-2 text-xs font-semibold text-amber-200 hover:bg-black transition-colors backdrop-blur-sm shadow-xl"
        >
          {needsManualPlay ? (
            <>
              <Play className="w-4 h-4 text-amber-300" />
              Iniciar video con audio
            </>
          ) : (
            <>
              <Volume2 className="w-4 h-4 text-amber-300" />
              Activar audio
            </>
          )}
        </button>
      )}
    </div>
  );
};

interface YouTubePlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  mute: () => void;
  unMute: () => void;
  isMuted: () => boolean;
  setVolume: (volume: number) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  getIframe?: () => HTMLIFrameElement;
  destroy: () => void;
}

interface YouTubeNamespace {
  Player: new (
    element: HTMLElement,
    options: {
      width?: string | number;
      height?: string | number;
      videoId: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (ev: { target: YouTubePlayerInstance }) => void;
        onStateChange?: (ev: { target: YouTubePlayerInstance; data: number }) => void;
        onError?: (ev?: { target: YouTubePlayerInstance; data?: number }) => void;
      };
    }
  ) => YouTubePlayerInstance;
}

declare global {
  interface Window {
    YT?: YouTubeNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<YouTubeNamespace | null> | null = null;

function loadYouTubeIframeApi(): Promise<YouTubeNamespace | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve) => {
    let settled = false;
    const finish = (ns: YouTubeNamespace | null) => {
      if (settled) return;
      settled = true;
      resolve(ns);
    };

    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      try {
        prevReady?.();
      } catch {
        // ignore previous callback errors
      }
      finish(window.YT?.Player ? window.YT : null);
    };

    const existing = document.querySelector<HTMLScriptElement>('script[data-cdc-yt-api="1"]');
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.dataset.cdcYtApi = '1';
      script.onerror = () => finish(null);
      document.head.appendChild(script);
    }

    window.setTimeout(() => {
      finish(window.YT?.Player ? window.YT : null);
    }, 4000);
  });

  return ytApiPromise;
}

const YouTubeProjectionPlayer: React.FC<{
  youtubeId: string;
  title: string;
  brightness: number;
  updatedAt?: string;
  videoPlaying?: boolean;
  videoMuted?: boolean;
  videoVolume?: number;
  videoLoop?: boolean;
  videoCommand?: VideoTransportCommand | null;
  onTelemetry: VideoTelemetryFn;
}> = ({
  youtubeId,
  title,
  brightness,
  videoPlaying = true,
  videoMuted = false,
  videoVolume = 100,
  videoLoop = false,
  videoCommand,
  onTelemetry,
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const ytPlayerRef = useRef<YouTubePlayerInstance | null>(null);
  const [useFallbackIframe, setUseFallbackIframe] = useState(false);
  const [fallbackInitialMuted] = useState<boolean>(() => Boolean(videoMuted));
  const [isMutedPlayback, setIsMutedPlayback] = useState(false);
  const [needsUserPlay, setNeedsUserPlay] = useState(false);
  const [loadError, setLoadError] = useState('');
  const isMutedPlaybackRef = useRef(false);
  const mountedRef = useRef(true);
  const isReadyRef = useRef(false);
  const isPlayingRef = useRef(false);
  const lastCmdSeqRef = useRef<number>(videoCommand?.seq ?? 0);
  const lastTelemetryAtRef = useRef<number>(0);
  const startupOrCommandAtRef = useRef<number>(Date.now());
  const unmuteRecoveryTimerRef = useRef<number | null>(null);
  const prevVideoPlayingPropRef = useRef<boolean>(videoPlaying !== false);
  const prevVideoMutedPropRef = useRef<boolean>(Boolean(videoMuted));
  const videoLoopRef = useRef(videoLoop);
  const videoMutedRef = useRef(videoMuted);
  const videoVolumeRef = useRef(videoVolume);
  const videoPlayingRef = useRef(videoPlaying);
  const onTelemetryRef = useRef(onTelemetry);

  videoLoopRef.current = videoLoop;
  videoMutedRef.current = videoMuted;
  videoVolumeRef.current = videoVolume;
  videoPlayingRef.current = videoPlaying;
  onTelemetryRef.current = onTelemetry;

  const updateMutedPlayback = useCallback((val: boolean) => {
    isMutedPlaybackRef.current = val;
    setIsMutedPlayback(val);
  }, []);

  const sendFallbackYtCommand = useCallback((func: string, args: unknown[] = []) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(JSON.stringify({ event: 'command', func, args }), '*');
  }, []);

  const applyPlayerAction = useCallback(
    (action: 'play' | 'pause' | 'restart' | 'seek' | 'mute' | 'unMute' | 'setVolume', value?: number) => {
      const p = ytPlayerRef.current;
      if (p && isReadyRef.current) {
        try {
          if (action === 'play') p.playVideo();
          else if (action === 'pause') p.pauseVideo();
          else if (action === 'restart') {
            p.seekTo(0, true);
            p.playVideo();
          } else if (action === 'seek') {
            p.seekTo(Math.max(0, value ?? 0), true);
          } else if (action === 'mute') {
            p.mute();
          } else if (action === 'unMute') {
            p.unMute();
          } else if (action === 'setVolume') {
            p.setVolume(Math.max(0, Math.min(100, value ?? 100)));
          }
        } catch {
          // ignore transient YT API error
        }
        return;
      }

      if (useFallbackIframe) {
        if (action === 'play') sendFallbackYtCommand('playVideo');
        else if (action === 'pause') sendFallbackYtCommand('pauseVideo');
        else if (action === 'restart') {
          sendFallbackYtCommand('seekTo', [0, true]);
          sendFallbackYtCommand('playVideo');
        } else if (action === 'seek') {
          sendFallbackYtCommand('seekTo', [Math.max(0, value ?? 0), true]);
        } else if (action === 'mute') {
          sendFallbackYtCommand('mute');
        } else if (action === 'unMute') {
          sendFallbackYtCommand('unMute');
        } else if (action === 'setVolume') {
          sendFallbackYtCommand('setVolume', [Math.max(0, Math.min(100, value ?? 100))]);
        }
      }
    },
    [sendFallbackYtCommand, useFallbackIframe]
  );

  // If browser autoplay policy pauses YouTube right after a programmatic unMute, recover immediately with muted playback
  const scheduleUnmuteSafetyCheck = useCallback(() => {
    if (unmuteRecoveryTimerRef.current !== null) {
      window.clearTimeout(unmuteRecoveryTimerRef.current);
    }
    unmuteRecoveryTimerRef.current = window.setTimeout(() => {
      unmuteRecoveryTimerRef.current = null;
      if (!mountedRef.current || videoPlayingRef.current === false || videoMutedRef.current) return;
      const p = ytPlayerRef.current;
      if (p && isReadyRef.current) {
        try {
          const st = p.getPlayerState();
          if (st !== 1 && st !== 3) {
            startupOrCommandAtRef.current = Date.now();
            p.mute();
            p.playVideo();
            updateMutedPlayback(true);
            onTelemetryRef.current({ playing: true, autoplayMuted: true });
          } else if (st === 1) {
            const nextAutoplayMuted = Boolean(p.isMuted() && !videoMutedRef.current);
            updateMutedPlayback(nextAutoplayMuted);
            onTelemetryRef.current({ playing: true, autoplayMuted: nextAutoplayMuted });
          }
        } catch {
          // ignore
        }
      } else if (useFallbackIframe && !isPlayingRef.current) {
        startupOrCommandAtRef.current = Date.now();
        sendFallbackYtCommand('mute');
        sendFallbackYtCommand('playVideo');
        updateMutedPlayback(true);
        onTelemetryRef.current({ playing: true, autoplayMuted: true });
      }
    }, 380);
  }, [sendFallbackYtCommand, updateMutedPlayback, useFallbackIframe]);

  const handleUnmute = useCallback(() => {
    projectionHasUserGesture = true;
    startupOrCommandAtRef.current = Date.now();
    applyPlayerAction('unMute');
    applyPlayerAction('setVolume', videoVolumeRef.current ?? 100);
    if (videoPlayingRef.current !== false) {
      applyPlayerAction('play');
    }
    updateMutedPlayback(false);
    setNeedsUserPlay(false);
    onTelemetryRef.current({ autoplayMuted: false });
    scheduleUnmuteSafetyCheck();
  }, [applyPlayerAction, scheduleUnmuteSafetyCheck, updateMutedPlayback]);

  // Mount ONE YT.Player instance per youtubeId; never recreate on mute/unmute/volume/brightness
  useEffect(() => {
    let cancelled = false;
    mountedRef.current = true;
    isReadyRef.current = false;
    isPlayingRef.current = false;
    startupOrCommandAtRef.current = Date.now();
    setUseFallbackIframe(false);
    updateMutedPlayback(false);
    setNeedsUserPlay(false);
    setLoadError('');
    lastCmdSeqRef.current = videoCommand?.seq ?? 0;
    prevVideoMutedPropRef.current = Boolean(videoMutedRef.current);

    let autoplayCheckTimer: number | null = null;
    let manualHintTimer: number | null = null;
    let telemetryTimer: number | null = null;

    loadYouTubeIframeApi().then((YT) => {
      if (cancelled) return;
      const host = hostRef.current;
      if (!YT?.Player || !host) {
        setUseFallbackIframe(true);
        return;
      }

      host.innerHTML = '';
      const mountEl = document.createElement('div');
      mountEl.className = 'w-full h-full';
      host.appendChild(mountEl);

      const initialMuted = Boolean(videoMutedRef.current);
      const origin = typeof window !== 'undefined' ? window.location.origin : undefined;

      const player = new YT.Player(mountEl, {
        width: '100%',
        height: '100%',
        videoId: youtubeId,
        playerVars: {
          autoplay: videoPlayingRef.current !== false ? 1 : 0,
          mute: initialMuted ? 1 : 0,
          playsinline: 1,
          rel: 0,
          modestbranding: 1,
          enablejsapi: 1,
          ...(origin ? { origin } : {}),
        },
        events: {
          onReady: (ev) => {
            if (cancelled) return;
            const p = ev.target;
            ytPlayerRef.current = p;
            isReadyRef.current = true;
            startupOrCommandAtRef.current = Date.now();
            try {
              const iframeEl = p.getIframe?.();
              if (iframeEl) {
                iframeEl.setAttribute('allow', 'autoplay; encrypted-media; fullscreen; picture-in-picture');
                iframeEl.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
              }
            } catch {
              // ignore
            }
            try {
              p.setVolume(Math.max(0, Math.min(100, videoVolumeRef.current ?? 100)));
              if (videoMutedRef.current) {
                p.mute();
                updateMutedPlayback(false);
              } else {
                p.unMute();
              }
              if (videoPlayingRef.current !== false) {
                p.playVideo();
              } else {
                p.pauseVideo();
              }
            } catch {
              // ignore
            }

            // If browser blocked unmuted autoplay, mute IN-PLACE without reloading iframe
            autoplayCheckTimer = window.setTimeout(() => {
              if (cancelled || videoPlayingRef.current === false) return;
              try {
                const st = p.getPlayerState();
                if (st !== 1 && st !== 3) {
                  startupOrCommandAtRef.current = Date.now();
                  p.mute();
                  p.playVideo();
                  if (!videoMutedRef.current) {
                    updateMutedPlayback(true);
                    onTelemetryRef.current({ playing: true, autoplayMuted: true });
                  }
                }
              } catch {
                // ignore
              }
            }, 550);

            manualHintTimer = window.setTimeout(() => {
              if (cancelled || videoPlayingRef.current === false) return;
              try {
                const st = p.getPlayerState();
                if (st !== 1 && st !== 3) {
                  setNeedsUserPlay(true);
                }
              } catch {
                // ignore
              }
            }, 2800);

            telemetryTimer = window.setInterval(() => {
              if (cancelled) return;
              try {
                const cur = p.getCurrentTime();
                const dur = p.getDuration();
                const st = p.getPlayerState();
                const ytMuted = p.isMuted();
                const nextAutoplayMuted = Boolean(ytMuted && !videoMutedRef.current);
                let muteChanged = false;
                if (nextAutoplayMuted !== isMutedPlaybackRef.current) {
                  muteChanged = true;
                  updateMutedPlayback(nextAutoplayMuted);
                  if (!nextAutoplayMuted && !videoMutedRef.current) {
                    projectionHasUserGesture = true;
                  }
                }
                // Never emit playing: false from polling timer during buffering (st===3) or startup (-1/5)
                if (st === 1) {
                  isPlayingRef.current = true;
                  onTelemetryRef.current({
                    playing: true,
                    ...(muteChanged ? { autoplayMuted: nextAutoplayMuted } : {}),
                    ...(Number.isFinite(cur) ? { positionSec: cur } : {}),
                    ...(Number.isFinite(dur) && dur > 0 ? { durationSec: dur } : {}),
                  });
                } else if (muteChanged || (Number.isFinite(cur) && cur > 0)) {
                  onTelemetryRef.current({
                    ...(muteChanged ? { autoplayMuted: nextAutoplayMuted } : {}),
                    ...(Number.isFinite(cur) && cur > 0 ? { positionSec: cur } : {}),
                    ...(Number.isFinite(dur) && dur > 0 ? { durationSec: dur } : {}),
                  });
                }
              } catch {
                // ignore
              }
            }, 500);
          },
          onStateChange: (ev) => {
            if (cancelled) return;
            const p = ev.target;
            const st = ev.data;
            let cur = 0;
            let dur = 0;
            try {
              cur = p.getCurrentTime() || 0;
              dur = p.getDuration() || 0;
            } catch {
              // ignore
            }

            if (st === 1) {
              isReadyRef.current = true;
              isPlayingRef.current = true;
              setNeedsUserPlay(false);
              setLoadError('');
              let muteChanged = false;
              let nextAutoplayMuted = isMutedPlaybackRef.current;
              try {
                nextAutoplayMuted = Boolean(p.isMuted() && !videoMutedRef.current);
                if (nextAutoplayMuted !== isMutedPlaybackRef.current) {
                  muteChanged = true;
                  updateMutedPlayback(nextAutoplayMuted);
                  if (!nextAutoplayMuted && !videoMutedRef.current) {
                    projectionHasUserGesture = true;
                  }
                }
              } catch {
                // ignore
              }
              onTelemetryRef.current({
                playing: true,
                ...(muteChanged ? { autoplayMuted: nextAutoplayMuted } : {}),
                positionSec: cur,
                ...(dur > 0 ? { durationSec: dur } : {}),
              });
            } else if (st === 2) {
              isPlayingRef.current = false;
              // Ignore transient PAUSED flicker within 1200ms of startup/seek/play/unmute
              if (Date.now() - startupOrCommandAtRef.current > 1200) {
                onTelemetryRef.current({
                  playing: false,
                  positionSec: cur,
                  ...(dur > 0 ? { durationSec: dur } : {}),
                });
              }
            } else if (st === 0) {
              isPlayingRef.current = false;
              if (videoLoopRef.current) {
                try {
                  startupOrCommandAtRef.current = Date.now();
                  p.seekTo(0, true);
                  p.playVideo();
                } catch {
                  // ignore
                }
              } else {
                onTelemetryRef.current({
                  playing: false,
                  positionSec: dur > 0 ? dur : cur,
                  ...(dur > 0 ? { durationSec: dur } : {}),
                });
              }
            } else if (st === -1 || st === 5) {
              isPlayingRef.current = false;
            }
            // Note: st === 3 (BUFFERING) intentionally keeps current isPlayingRef without emitting pause
          },
          onError: (ev) => {
            if (cancelled) return;
            const code = ev?.data;
            const msg =
              code === 101 || code === 150
                ? `El propietario de "${title || 'este video'}" deshabilitó la reproducción integrada fuera de YouTube.`
                : code === 100
                ? `El video de YouTube "${title || youtubeId}" no está disponible o es privado.`
                : `No se pudo reproducir el video de YouTube "${title || youtubeId}" (código ${code ?? 'desconocido'}).`;
            setLoadError(msg);
            isPlayingRef.current = false;
            onTelemetryRef.current({ playing: false });
          },
        },
      });

      ytPlayerRef.current = player;
    });

    return () => {
      cancelled = true;
      mountedRef.current = false;
      if (autoplayCheckTimer !== null) window.clearTimeout(autoplayCheckTimer);
      if (manualHintTimer !== null) window.clearTimeout(manualHintTimer);
      if (telemetryTimer !== null) window.clearInterval(telemetryTimer);
      if (unmuteRecoveryTimerRef.current !== null) {
        window.clearTimeout(unmuteRecoveryTimerRef.current);
        unmuteRecoveryTimerRef.current = null;
      }
      isReadyRef.current = false;
      isPlayingRef.current = false;
      try {
        ytPlayerRef.current?.destroy();
      } catch {
        // ignore
      }
      ytPlayerRef.current = null;
      if (hostRef.current) {
        hostRef.current.innerHTML = '';
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [youtubeId]);

  // Fallback postMessage listener only when YT.Player API script could not be loaded
  useEffect(() => {
    if (!useFallbackIframe) return;
    isReadyRef.current = false;
    isPlayingRef.current = false;

    const onMessage = (ev: MessageEvent) => {
      if (!ev.origin.includes('youtube.com') && !ev.origin.includes('youtube-nocookie.com')) return;
      try {
        const data = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
        if (data?.event === 'onReady') {
          isReadyRef.current = true;
          startupOrCommandAtRef.current = Date.now();
          sendFallbackYtCommand('setVolume', [videoVolumeRef.current ?? 100]);
          sendFallbackYtCommand(videoMutedRef.current ? 'mute' : 'unMute');
          if (videoPlayingRef.current !== false) {
            sendFallbackYtCommand('playVideo');
          }
          return;
        }
        const playerState =
          data?.event === 'onStateChange'
            ? data.info
            : data?.event === 'infoDelivery' && typeof data?.info?.playerState === 'number'
            ? data.info.playerState
            : null;
        if (typeof data?.info?.muted === 'boolean') {
          const nextAutoplayMuted = Boolean(data.info.muted && !videoMutedRef.current);
          if (nextAutoplayMuted !== isMutedPlaybackRef.current) {
            updateMutedPlayback(nextAutoplayMuted);
            if (!nextAutoplayMuted && !videoMutedRef.current) {
              projectionHasUserGesture = true;
            }
            onTelemetryRef.current({ autoplayMuted: nextAutoplayMuted });
          }
        }
        const curTime = typeof data?.info?.currentTime === 'number' ? data.info.currentTime : undefined;
        const durTime = typeof data?.info?.duration === 'number' ? data.info.duration : undefined;
        if (playerState === 1) {
          isReadyRef.current = true;
          isPlayingRef.current = true;
          setNeedsUserPlay(false);
          setLoadError('');
          onTelemetryRef.current({
            playing: true,
            ...(curTime !== undefined ? { positionSec: curTime } : {}),
            ...(durTime !== undefined ? { durationSec: durTime } : {}),
          });
        } else if (playerState === 2) {
          isPlayingRef.current = false;
          if (Date.now() - startupOrCommandAtRef.current > 1200) {
            onTelemetryRef.current({
              playing: false,
              ...(curTime !== undefined ? { positionSec: curTime } : {}),
              ...(durTime !== undefined ? { durationSec: durTime } : {}),
            });
          }
        } else if (playerState === 0) {
          isPlayingRef.current = false;
          if (videoLoopRef.current) {
            startupOrCommandAtRef.current = Date.now();
            sendFallbackYtCommand('seekTo', [0, true]);
            sendFallbackYtCommand('playVideo');
          } else {
            onTelemetryRef.current({
              playing: false,
              ...(durTime !== undefined ? { positionSec: durTime, durationSec: durTime } : {}),
            });
          }
        } else if (curTime !== undefined || durTime !== undefined) {
          const now = Date.now();
          if (now - lastTelemetryAtRef.current >= 480) {
            lastTelemetryAtRef.current = now;
            onTelemetryRef.current({
              ...(curTime !== undefined ? { positionSec: curTime } : {}),
              ...(durTime !== undefined ? { durationSec: durTime } : {}),
            });
          }
        }
      } catch {
        // ignore
      }
    };

    window.addEventListener('message', onMessage);
    const handshakeInterval = window.setInterval(() => {
      const win = iframeRef.current?.contentWindow;
      if (!win) return;
      win.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*');
      if (isReadyRef.current) window.clearInterval(handshakeInterval);
    }, 200);

    return () => {
      window.removeEventListener('message', onMessage);
      window.clearInterval(handshakeInterval);
    };
  }, [useFallbackIframe, youtubeId, sendFallbackYtCommand, updateMutedPlayback]);

  // Live VOLUME updates ONLY (never touches mute/unmute so sliding volume never pauses playback)
  useEffect(() => {
    if (!isReadyRef.current) return;
    applyPlayerAction('setVolume', videoVolume ?? 100);
  }, [videoVolume, applyPlayerAction]);

  // Live MUTE/UNMUTE updates ONLY (with instant muted-playback recovery if browser blocks unmute)
  useEffect(() => {
    const prevMuted = prevVideoMutedPropRef.current;
    prevVideoMutedPropRef.current = Boolean(videoMuted);
    if (!isReadyRef.current) return;

    if (videoMuted) {
      applyPlayerAction('mute');
      updateMutedPlayback(false);
      if (videoPlayingRef.current !== false) {
        const p = ytPlayerRef.current;
        try {
          const st = p?.getPlayerState();
          if (p && st !== 1 && st !== 3) {
            startupOrCommandAtRef.current = Date.now();
            p.playVideo();
          }
        } catch {
          // ignore
        }
      }
    } else if (prevMuted || projectionHasUserGesture) {
      startupOrCommandAtRef.current = Date.now();
      applyPlayerAction('unMute');
      applyPlayerAction('setVolume', videoVolumeRef.current ?? 100);
      if (videoPlayingRef.current !== false) {
        applyPlayerAction('play');
      }
      if (!isMutedPlaybackRef.current || projectionHasUserGesture) {
        updateMutedPlayback(false);
      }
      scheduleUnmuteSafetyCheck();
    }
  }, [videoMuted, applyPlayerAction, scheduleUnmuteSafetyCheck, updateMutedPlayback]);

  // Execute discrete remote transport commands
  useEffect(() => {
    if (!videoCommand || videoCommand.seq === lastCmdSeqRef.current) return;
    lastCmdSeqRef.current = videoCommand.seq;
    if (videoCommand.action === 'play') {
      startupOrCommandAtRef.current = Date.now();
      applyPlayerAction('play');
    } else if (videoCommand.action === 'pause') {
      applyPlayerAction('pause');
    } else if (videoCommand.action === 'restart') {
      startupOrCommandAtRef.current = Date.now();
      applyPlayerAction('restart');
    } else if (videoCommand.action === 'seek') {
      startupOrCommandAtRef.current = Date.now();
      applyPlayerAction('seek', videoCommand.timeSec ?? 0);
      if (videoPlayingRef.current !== false) {
        applyPlayerAction('play');
      }
    }
  }, [videoCommand, applyPlayerAction]);

  // Keep prevVideoPlayingPropRef updated without double-firing against discrete videoCommand
  useEffect(() => {
    prevVideoPlayingPropRef.current = videoPlaying !== false;
  }, [videoPlaying]);

  // Any interaction inside /projection unlocks audio automatically (without breaking explicit operator mute)
  useEffect(() => {
    if (!isMutedPlayback && !needsUserPlay) return;
    const onGesture = () => {
      if (!videoMutedRef.current) {
        handleUnmute();
      } else if (needsUserPlay) {
        projectionHasUserGesture = true;
        startupOrCommandAtRef.current = Date.now();
        applyPlayerAction('play');
        setNeedsUserPlay(false);
      }
    };
    window.addEventListener('pointerdown', onGesture, { once: true });
    window.addEventListener('keydown', onGesture, { once: true });
    return () => {
      window.removeEventListener('pointerdown', onGesture);
      window.removeEventListener('keydown', onGesture);
    };
  }, [isMutedPlayback, needsUserPlay, handleUnmute, applyPlayerAction]);

  const originParam = typeof window !== 'undefined' ? `&origin=${encodeURIComponent(window.location.origin)}` : '';

  return (
    <div className="absolute inset-0 w-full h-full">
      <div
        className="w-full h-full transition-[filter] duration-300"
        style={{ filter: `brightness(${brightness / 100})` }}
      >
        {!useFallbackIframe ? (
          <div ref={hostRef} className="w-full h-full [&_iframe]:w-full [&_iframe]:h-full [&_iframe]:border-0" />
        ) : (
          <iframe
            ref={iframeRef}
            key={youtubeId}
            onLoad={() => {
              const win = iframeRef.current?.contentWindow;
              if (!win) return;
              win.postMessage(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), '*');
              sendFallbackYtCommand('setVolume', [videoVolumeRef.current ?? 100]);
              sendFallbackYtCommand(videoMutedRef.current ? 'mute' : 'unMute');
              if (videoPlayingRef.current !== false) {
                sendFallbackYtCommand('playVideo');
              }
            }}
            className="w-full h-full border-0"
            src={`https://www.youtube.com/embed/${encodeURIComponent(
              youtubeId
            )}?autoplay=1&mute=${fallbackInitialMuted ? '1' : '0'}&playsinline=1&rel=0&modestbranding=1&enablejsapi=1${originParam}`}
            title={title || 'Video de YouTube'}
            referrerPolicy="strict-origin-when-cross-origin"
            allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
            allowFullScreen
          />
        )}
      </div>
      {loadError && (
        <div className="fixed inset-x-6 bottom-16 z-30 mx-auto max-w-lg rounded-xl border border-red-500/50 bg-black/90 px-4 py-3 text-center text-xs text-red-200 backdrop-blur-sm">
          {loadError}
        </div>
      )}
      {(needsUserPlay || isMutedPlayback) && !loadError && (
        <button
          type="button"
          onClick={handleUnmute}
          className="fixed bottom-4 left-4 z-30 inline-flex items-center gap-2 rounded-lg border border-amber-400/60 bg-black/85 px-4 py-2 text-xs font-semibold text-amber-200 hover:bg-black transition-colors backdrop-blur-sm shadow-xl"
        >
          {needsUserPlay ? (
            <>
              <Play className="w-4 h-4 text-amber-300" />
              Iniciar video con audio
            </>
          ) : (
            <>
              <Volume2 className="w-4 h-4 text-amber-300" />
              Activar audio
            </>
          )}
        </button>
      )}
    </div>
  );
};

function getTransitionMotion(transition: ProjectionTransition, durationSec: number) {
  if (transition === 'none' || durationSec <= 0) {
    return {
      initial: { opacity: 1 },
      animate: { opacity: 1 },
      exit: { opacity: 1 },
      transition: { duration: 0 },
    };
  }
  switch (transition) {
    case 'slide-up':
      return {
        initial: { opacity: 0, y: 28 },
        animate: { opacity: 1, y: 0 },
        exit: { opacity: 0, y: -20 },
        transition: { duration: durationSec, ease: [0.22, 1, 0.36, 1] as const },
      };
    case 'slide-left':
      return {
        initial: { opacity: 0, x: 56 },
        animate: { opacity: 1, x: 0 },
        exit: { opacity: 0, x: -56 },
        transition: { duration: durationSec, ease: [0.22, 1, 0.36, 1] as const },
      };
    case 'zoom':
      return {
        initial: { opacity: 0, scale: 0.92 },
        animate: { opacity: 1, scale: 1 },
        exit: { opacity: 0, scale: 1.05 },
        transition: { duration: durationSec, ease: [0.22, 1, 0.36, 1] as const },
      };
    case 'blur':
      return {
        initial: { opacity: 0, filter: 'blur(12px)' },
        animate: { opacity: 1, filter: 'blur(0px)' },
        exit: { opacity: 0, filter: 'blur(12px)' },
        transition: { duration: durationSec, ease: 'easeOut' as const },
      };
    case 'fade':
    default:
      return {
        initial: { opacity: 0 },
        animate: { opacity: 1 },
        exit: { opacity: 0 },
        transition: { duration: durationSec, ease: 'easeOut' as const },
      };
  }
}

export const ProjectionSurface: React.FC = () => {
  const urlKey = new URLSearchParams(window.location.search).get('key') || '';
  const [screenKey, setScreenKey] = useState(urlKey);
  const [keyInput, setKeyInput] = useState('');
  const { liveState, authError, backendError, sendVideoTelemetry } = useMediaSocket('projection', screenKey);
  const containerRef = useRef<HTMLDivElement>(null);
  const [frozenSnapshot, setFrozenSnapshot] = useState<typeof liveState>(null);
  const [stoppedOverlay, setStoppedOverlay] = useState(false);
  const mountedAtRef = useRef<number>(Date.now());
  const lastHandledCloseRef = useRef<string>('');

  useEffect(() => {
    if (liveState && liveState.projection.mode !== 'freeze') {
      setFrozenSnapshot(liveState);
    }
  }, [liveState]);

  const activeState =
    liveState?.projection.mode === 'freeze' && frozenSnapshot ? frozenSnapshot : liveState;
  const proj = activeState?.projection;

  const triggerStopAndClose = useCallback((requestedAt: string) => {
    const key = requestedAt || String(Date.now());
    if (lastHandledCloseRef.current === key) return;
    lastHandledCloseRef.current = key;
    setStoppedOverlay(true);
    try {
      if (document.fullscreenElement) {
        document.exitFullscreen?.().catch(() => {});
      }
      window.close();
    } catch {
      // ignore browser tab close restriction; standby overlay stays visible
    }
  }, []);

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel('cdc_projection_window_ctrl');
    const onMsg = (ev: MessageEvent) => {
      if (ev.data?.type === 'close-projection') {
        triggerStopAndClose(String(ev.data?.requestedAt || Date.now()));
      }
    };
    ch.addEventListener('message', onMsg);
    return () => {
      ch.removeEventListener('message', onMsg);
      ch.close();
    };
  }, [triggerStopAndClose]);

  useEffect(() => {
    const closeAt = proj?.closeRequestedAt;
    if (!closeAt) return;
    const closeMs = Date.parse(closeAt);
    if (Number.isFinite(closeMs) && closeMs > mountedAtRef.current) {
      triggerStopAndClose(closeAt);
    }
  }, [proj?.closeRequestedAt, triggerStopAndClose]);

  useEffect(() => {
    if (!stoppedOverlay || !proj) return;
    if (proj.mode === 'live' || proj.mode === 'logo' || proj.mode === 'clear_text') {
      const updatedMs = Date.parse(proj.updatedAt || '');
      const closeMs = Date.parse(lastHandledCloseRef.current || '');
      if (!Number.isFinite(closeMs) || (Number.isFinite(updatedMs) && updatedMs > closeMs)) {
        setStoppedOverlay(false);
      }
    }
  }, [stoppedOverlay, proj]);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  useEffect(() => {
    const markGesture = () => {
      projectionHasUserGesture = true;
    };
    const onKey = (e: KeyboardEvent) => {
      projectionHasUserGesture = true;
      if (e.key === 'f' || e.key === 'F') {
        toggleFullscreen();
      }
    };
    window.addEventListener('pointerdown', markGesture);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', markGesture);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  if (authError) {
    return (
      <div className="min-h-screen bg-[#0B0F17] flex items-center justify-center p-6">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setScreenKey(keyInput.trim());
          }}
          className="w-full max-w-sm rounded-xl border border-[#263248] bg-[#121826] p-6 space-y-4"
        >
          <div className="flex items-center gap-2.5 text-amber-400">
            <Lock className="w-5 h-5" />
            <h1 className="font-display text-lg font-semibold text-slate-100">Pantalla de Congregación Protegida</h1>
          </div>
          <p className="text-sm text-slate-400">{authError}</p>
          <input
            type="password"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            placeholder="Clave de acceso de pantalla"
            className="w-full rounded-lg border border-[#263248] bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
          />
          <button
            type="submit"
            className="w-full rounded-lg bg-cyan-500 py-2 text-sm font-semibold text-slate-950 hover:bg-cyan-400 transition-colors"
          >
            Conectar Proyección
          </button>
        </form>
      </div>
    );
  }

  if (!proj) {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center p-6 text-center">
        <div className="max-w-md space-y-2">
          <p className="text-slate-300 font-display text-xl">
            {backendError ? 'Sin conexión con el servidor en vivo' : 'Conectando con CDC Media Center...'}
          </p>
          {backendError && <p className="text-xs text-amber-300/90 leading-relaxed">{backendError}</p>}
        </div>
      </div>
    );
  }

  const isBlackout = proj.mode === 'blackout';
  const isLogoMode = proj.mode === 'logo';
  const isClearText = proj.mode === 'clear_text';
  const isPureImage = proj.itemType === 'image' && !proj.content;
  const isPureVideo = proj.mediaType === 'video' && !proj.content;
  const isImportedImageSlide =
    proj.itemType === 'slide' &&
    proj.slideRenderMode === 'image_slide' &&
    Boolean(proj.slideImageUrl || proj.backgroundUrl);
  const isCanvasSlide =
    proj.itemType === 'slide' && proj.slideRenderMode === 'canvas';
  const isCustomSlideSurface = isImportedImageSlide || isCanvasSlide;
  const transitionType: ProjectionTransition = proj.transition || 'fade';
  const durationSec = Math.max(0, (proj.transitionMs ?? 380) / 1000);
  const bgDarkness = Math.min(95, Math.max(0, proj.bgDarkness ?? 55));
  const bgBrightness = Math.min(150, Math.max(30, proj.bgBrightness ?? 100));
  const motionSpec = getTransitionMotion(transitionType, durationSec);
  const contentLayerMode = isLogoMode ? 'logo' : isClearText ? 'clear_text' : 'content';
  const slideKey = `${contentLayerMode}-${proj.itemType || ''}-${proj.itemId || ''}-${proj.slideIndex}-${proj.slideRenderMode || 'text'}-${proj.slideImageUrl || ''}-${proj.content}-${proj.title}`;

  const fontFamily = proj.fontFamily || 'Outfit';
  const baseFontSize = Math.min(108, Math.max(28, proj.fontSize ?? 64));
  const textColor = proj.textColor || '#FFFFFF';
  const textAlign = proj.textAlign || 'center';
  const textPosition = proj.textPosition || 'center';
  const textTransform = proj.textTransform || 'none';
  const textBackdrop = proj.textBackdrop || 'shadow';

  const positionWrapperClass =
    textPosition === 'lower-third'
      ? 'items-end justify-center pb-12 md:pb-16'
      : textPosition === 'top'
      ? 'items-start justify-center pt-12 md:pt-16'
      : 'items-center justify-center';

  const alignClass =
    textAlign === 'left' ? 'text-left' : textAlign === 'right' ? 'text-right' : 'text-center';

  const backdropContainerClass =
    textBackdrop === 'box'
      ? 'rounded-2xl bg-black/65 backdrop-blur-md border border-white/15 px-8 py-6 md:px-12 md:py-8 shadow-2xl'
      : textBackdrop === 'gradient'
      ? 'w-full bg-gradient-to-t from-black/85 via-black/60 to-transparent px-10 md:px-20 py-8'
      : 'px-10 md:px-16';

  return (
    <div
      ref={containerRef}
      onDoubleClick={toggleFullscreen}
      className={`fixed inset-0 bg-black overflow-hidden select-none flex group ${
        isLogoMode ? 'items-center justify-center' : positionWrapperClass
      }`}
    >
      {/* Background Media Layer */}
      {isImportedImageSlide && !isLogoMode ? (
        <AnimatePresence mode="wait">
          <motion.div
            key={`img-slide-${proj.itemId || ''}-${proj.slideIndex}-${proj.slideImageUrl || proj.backgroundUrl}`}
            initial={motionSpec.initial}
            animate={motionSpec.animate}
            exit={motionSpec.exit}
            transition={motionSpec.transition}
            style={{ filter: `brightness(${bgBrightness / 100})` }}
            className="absolute inset-0 w-full h-full bg-black flex items-center justify-center"
          >
            <ResolvedMediaImg
              src={resolveAssetUrl(proj.slideImageUrl || proj.backgroundUrl)}
              assetId={proj.itemId}
              alt={proj.title || 'Diapositiva'}
              className="w-full h-full object-contain"
            />
          </motion.div>
        </AnimatePresence>
      ) : isCanvasSlide && !isLogoMode && proj.slideCanvas ? (
        <AnimatePresence mode="wait">
          <motion.div
            key={`canvas-slide-${proj.itemId || ''}-${proj.slideIndex}`}
            initial={motionSpec.initial}
            animate={motionSpec.animate}
            exit={motionSpec.exit}
            transition={motionSpec.transition}
            style={{ filter: `brightness(${bgBrightness / 100})` }}
            className="absolute inset-0 w-full h-full bg-black flex items-center justify-center"
          >
            <div className="w-full max-w-[177.78vh] aspect-video">
              <SlideCanvasRenderer canvas={proj.slideCanvas} />
            </div>
          </motion.div>
        </AnimatePresence>
      ) : proj.mediaType === 'youtube' && proj.youtubeId && !isLogoMode ? (
        <YouTubeProjectionPlayer
          key={proj.youtubeId}
          youtubeId={proj.youtubeId}
          title={proj.title}
          brightness={bgBrightness}
          updatedAt={proj.updatedAt}
          videoPlaying={proj.videoPlaying}
          videoMuted={proj.videoMuted}
          videoVolume={proj.videoVolume}
          videoLoop={proj.videoLoop}
          videoCommand={proj.videoCommand}
          onTelemetry={sendVideoTelemetry}
        />
      ) : proj.mediaType === 'video' && proj.mediaUrl && !isLogoMode ? (
        <VideoProjectionPlayer
          key={`${proj.itemId || ''}-${proj.mediaUrl}`}
          mediaUrl={resolveAssetUrl(proj.mediaUrl)}
          assetId={proj.itemId}
          title={proj.title}
          brightness={bgBrightness}
          videoPlaying={proj.videoPlaying}
          videoMuted={proj.videoMuted}
          videoVolume={proj.videoVolume}
          videoLoop={proj.videoLoop}
          videoCommand={proj.videoCommand}
          onTelemetry={sendVideoTelemetry}
        />
      ) : proj.backgroundUrl ? (
        <AnimatePresence mode="sync">
          <ResolvedMotionBackdrop
            key={proj.backgroundUrl}
            rawUrl={resolveAssetUrl(proj.backgroundUrl)}
            assetId={proj.itemId}
            mediaType={proj.backgroundMediaType}
            alt={proj.title || 'Fondo de proyección'}
            durationSec={durationSec}
            brightness={bgBrightness}
          />
        </AnimatePresence>
      ) : (
        <div
          style={{ filter: `brightness(${bgBrightness / 100})` }}
          className="absolute inset-0 bg-gradient-to-br from-[#0B0F17] via-[#121826] to-[#0B0F17] transition-[filter] duration-300"
        />
      )}

      {/* Adjustable Darkness Overlay (skip for YouTube, pure videos, and custom/imported slides) */}
      {proj.mediaType !== 'youtube' && !isPureVideo && !isCustomSlideSurface && (
        <div
          className="absolute inset-0 pointer-events-none transition-colors duration-300"
          style={{ backgroundColor: `rgba(0, 0, 0, ${bgDarkness / 100})` }}
        />
      )}

      {/* Foreground Content with Configurable Appearance & Fixed Position */}
      <AnimatePresence mode="wait">
        {isLogoMode ? (
          <motion.div
            key="logo-mode"
            initial={motionSpec.initial}
            animate={motionSpec.animate}
            exit={motionSpec.exit}
            transition={motionSpec.transition}
            className="relative z-10 text-center px-10 max-w-4xl space-y-4"
            style={{ fontFamily }}
          >
            <div className="mx-auto w-20 h-20 rounded-2xl border border-amber-400/40 bg-[#0B0F17]/80 flex items-center justify-center">
              <span className="text-3xl font-extrabold text-amber-400">CDC</span>
            </div>
            <h1 className="text-5xl md:text-7xl font-bold tracking-tight text-white drop-shadow-lg text-balance">
              Casa de Campeones
            </h1>
            <p className="text-lg md:text-2xl text-slate-200/90 font-normal">
              Bienvenidos a nuestra reunión
            </p>
          </motion.div>
        ) : !isClearText &&
          !isPureImage &&
          !isCustomSlideSurface &&
          proj.mediaType !== 'youtube' &&
          proj.mediaType !== 'video' &&
          (proj.itemType !== 'slide' || Boolean(proj.content && proj.content.trim())) ? (
          <motion.div
            key={slideKey}
            initial={motionSpec.initial}
            animate={motionSpec.animate}
            exit={motionSpec.exit}
            transition={motionSpec.transition}
            className={`relative z-10 ${
              textBackdrop === 'gradient' ? 'w-full' : 'w-full max-w-6xl mx-4'
            } ${alignClass} ${backdropContainerClass} space-y-5`}
            style={{ fontFamily }}
          >
            {proj.showSongMeta && proj.itemType === 'song' && (proj.title || proj.sectionLabel) && (
              <div className="text-base md:text-lg font-semibold text-cyan-300 tracking-wide drop-shadow">
                {proj.title}
                {proj.sectionLabel ? ` · ${proj.sectionLabel}` : ''}
              </div>
            )}

            {proj.content ? (
              <p
                className="font-bold leading-[1.2] whitespace-pre-line text-balance"
                style={{
                  fontSize: `clamp(1.75rem, 4.2vw, ${baseFontSize}px)`,
                  color: textColor,
                  textTransform,
                  textShadow:
                    textBackdrop === 'shadow'
                      ? '0 4px 24px rgba(0,0,0,0.92), 0 2px 6px rgba(0,0,0,0.85)'
                      : '0 2px 10px rgba(0,0,0,0.65)',
                }}
              >
                {proj.content}
              </p>
            ) : proj.title && proj.itemType !== 'slide' ? (
              <h1
                className="font-bold text-balance"
                style={{
                  fontSize: `clamp(2rem, 4.5vw, ${baseFontSize}px)`,
                  color: textColor,
                  textTransform,
                  textShadow: '0 4px 24px rgba(0,0,0,0.9)',
                }}
              >
                {proj.title}
              </h1>
            ) : null}

            {(proj.reference || proj.itemType === 'bible') && (
              <p
                className="font-sans font-semibold text-amber-300 tracking-wide drop-shadow"
                style={{
                  fontSize: `clamp(0.95rem, 2.2vw, ${Math.min(84, Math.max(14, proj.referenceFontSize ?? 26))}px)`,
                }}
              >
                {proj.reference || (proj.itemType === 'bible' ? proj.title : '')}
              </p>
            )}
          </motion.div>
        ) : null}
      </AnimatePresence>

      {/* Fullscreen Hint Button (only visible on hover) */}
      <button
        onClick={toggleFullscreen}
        className="fixed bottom-4 right-4 z-30 opacity-0 group-hover:opacity-100 transition-opacity inline-flex items-center gap-2 rounded-lg border border-white/20 bg-black/70 px-3 py-1.5 text-xs font-medium text-white backdrop-blur-sm"
      >
        <Maximize2 className="w-3.5 h-3.5" />
        Pantalla completa
      </button>

      {/* Blackout Curtain Overlay (keeps projected song/bible/presentation/image/video/YouTube mounted underneath) */}
      {isBlackout && !stoppedOverlay && (
        <div
          className="fixed inset-0 z-50 bg-black cursor-none select-none"
          aria-hidden="true"
        />
      )}

      {/* Stopped Live Fallback Overlay (shown if browser blocks automatic window.close) */}
      {stoppedOverlay && (
        <div className="fixed inset-0 z-[60] bg-black flex flex-col items-center justify-center p-6 text-center space-y-4">
          <div className="space-y-1.5">
            <p className="font-display text-lg font-semibold text-slate-200">
              Transmisión en vivo detenida
            </p>
            <p className="text-xs text-slate-400">
              La pantalla se puso en negro. Puedes cerrar esta ventana manualmente si el navegador no la cerró automáticamente.
            </p>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                try {
                  window.close();
                } catch {
                  // ignore
                }
              }}
              className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 transition-colors"
            >
              Cerrar pantalla
            </button>
            <button
              type="button"
              onClick={() => setStoppedOverlay(false)}
              className="rounded-lg border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-white/10 transition-colors"
            >
              Mantener en espera
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
