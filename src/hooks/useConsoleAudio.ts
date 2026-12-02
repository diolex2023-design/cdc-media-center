import { useCallback, useEffect, useRef, useState } from 'react';
import { AudioOutputDeviceInfo, DualAudioEngine } from '../audio/DualAudioEngine';
import { apiFetch } from '../services/api';
import type { AudioDeckState, AudioTrackItem } from '../../shared/types';

export interface ConsoleAudioController {
  primary: AudioDeckState | null;
  level: number;
  positionSec: number;
  durationSec: number;
  playlists: any[];
  audioAssets: any[];
  outputs: AudioOutputDeviceInfo[];
  uploading: boolean;
  shuffled: boolean;
  toggleShuffle: () => void;
  seekTo: (sec: number) => void;
  stepTrack: (dir: 1 | -1) => void;
  uploadAudio: (file: File) => Promise<void>;
  loadAudioData: () => Promise<void>;
  onCommand: (deck: 'primary' | 'secondary', patch: Record<string, unknown>) => void;
}

export function useConsoleAudio(
  primary: AudioDeckState | null,
  onCommand: (deck: 'primary' | 'secondary', patch: Record<string, unknown>) => void
): ConsoleAudioController {
  const engineRef = useRef<DualAudioEngine | null>(null);
  const [level, setLevel] = useState(0);
  const [positionSec, setPositionSec] = useState(0);
  const [durationSec, setDurationSec] = useState(180);
  const [playlists, setPlaylists] = useState<any[]>([]);
  const [audioAssets, setAudioAssets] = useState<any[]>([]);
  const [outputs, setOutputs] = useState<AudioOutputDeviceInfo[]>([
    { deviceId: 'default', label: 'Salida Principal del Sistema' },
  ]);
  const [uploading, setUploading] = useState(false);
  const [shuffled, setShuffled] = useState(false);

  const primaryRef = useRef(primary);
  const onCommandRef = useRef(onCommand);
  const shuffledRef = useRef(shuffled);

  useEffect(() => {
    primaryRef.current = primary;
  }, [primary]);

  useEffect(() => {
    onCommandRef.current = onCommand;
  }, [onCommand]);

  useEffect(() => {
    shuffledRef.current = shuffled;
  }, [shuffled]);

  const loadAudioData = useCallback(async () => {
    try {
      const [plRes, mediaRes] = await Promise.all([
        apiFetch('/api/audio/playlists'),
        apiFetch('/api/media?type=audio'),
      ]);
      setPlaylists(plRes.playlists || []);
      setAudioAssets(mediaRes || []);
    } catch {
      // Offline fallback ignored
    }
  }, []);

  useEffect(() => {
    loadAudioData();
    const engine = new DualAudioEngine((endedDeck) => {
      if (endedDeck !== 'primary') return;
      const current = primaryRef.current;
      if (!current) return;
      if (current.continuous && current.queue.length > 0) {
        let next: AudioTrackItem;
        if (shuffledRef.current && current.queue.length > 1) {
          const candidates = current.queue.filter((t) => t.id !== current.currentTrack?.id);
          next = candidates[Math.floor(Math.random() * candidates.length)] || current.queue[0];
        } else {
          const idx = current.queue.findIndex((t) => t.id === current.currentTrack?.id);
          next = current.queue[(idx + 1) % current.queue.length];
        }
        onCommandRef.current('primary', { currentTrack: next, status: 'playing' });
      } else {
        onCommandRef.current('primary', { status: 'stopped' });
      }
    });
    engineRef.current = engine;
    engine.enumerateOutputs().then(setOutputs);

    const tick = window.setInterval(() => {
      setLevel(engine.primary.getLevelPercent());
      const cur = primaryRef.current;
      const prog = engine.primary.getProgress(cur?.currentTrack?.durationSec || 180);
      setPositionSec(prog.positionSec);
      setDurationSec(prog.durationSec);
    }, 250);

    return () => {
      window.clearInterval(tick);
      engine.dispose();
    };
  }, [loadAudioData]);

  useEffect(() => {
    if (!primary) return;
    engineRef.current?.primary.syncWithState(primary);
  }, [primary]);

  const stepTrack = useCallback((dir: 1 | -1) => {
    const cur = primaryRef.current;
    if (!cur || !cur.queue.length) return;
    let nextTrack: AudioTrackItem;
    if (shuffledRef.current && cur.queue.length > 1) {
      const candidates = cur.queue.filter((t) => t.id !== cur.currentTrack?.id);
      nextTrack = candidates[Math.floor(Math.random() * candidates.length)] || cur.queue[0];
    } else {
      const idx = cur.queue.findIndex((t) => t.id === cur.currentTrack?.id);
      const nextIdx = (idx + dir + cur.queue.length) % cur.queue.length;
      nextTrack = cur.queue[nextIdx];
    }
    onCommandRef.current('primary', { currentTrack: nextTrack, status: 'playing' });
  }, []);

  const seekTo = useCallback((sec: number) => {
    engineRef.current?.primary.seekTo(sec);
    setPositionSec(Math.max(0, sec));
  }, []);

  const uploadAudio = useCallback(
    async (file: File) => {
      setUploading(true);
      try {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('title', file.name.replace(/\.[^.]+$/, ''));
        fd.append('category', 'principal');
        const created = await apiFetch('/api/media/upload', { method: 'POST', body: fd });
        const newTrack: AudioTrackItem = {
          id: created.id,
          title: created.title,
          artist: 'Archivo Local',
          category: 'general',
          url: created.url,
          durationSec: 180,
        };
        const curQueue = primaryRef.current?.queue || [];
        onCommandRef.current('primary', {
          queue: [...curQueue, newTrack],
          currentTrack: newTrack,
          status: 'playing',
        });
        await loadAudioData();
      } finally {
        setUploading(false);
      }
    },
    [loadAudioData]
  );

  const toggleShuffle = useCallback(() => {
    setShuffled((s) => !s);
  }, []);

  return {
    primary,
    level,
    positionSec,
    durationSec,
    playlists,
    audioAssets,
    outputs,
    uploading,
    shuffled,
    toggleShuffle,
    seekTo,
    stepTrack,
    uploadAudio,
    loadAudioData,
    onCommand,
  };
}
