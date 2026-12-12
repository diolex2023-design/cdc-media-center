import { useCallback, useEffect, useRef, useState } from 'react';
import { AudioOutputDeviceInfo, DualAudioEngine } from '../audio/DualAudioEngine';
import { apiFetch, uploadMediaWithProgress } from '../services/api';
import {
  deleteMediaBlobOffline,
  downloadAndCacheMediaOffline,
  listOfflineMediaStatus,
  type MediaTransferProgress,
} from '../services/mediaOfflineCache';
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
  uploadProgress: MediaTransferProgress | null;
  uploadFileName: string;
  uploadNotice: string;
  clearUploadNotice: () => void;
  offlineAssetIds: Set<string>;
  offlineAssetUrls: Set<string>;
  cachingAssetId: string | null;
  shuffled: boolean;
  toggleShuffle: () => void;
  seekTo: (sec: number) => void;
  stepTrack: (dir: 1 | -1) => void;
  uploadAudio: (file: File) => Promise<void>;
  cacheAudioOffline: (asset: { id: string; url: string }) => Promise<void>;
  removeAudioOffline: (asset: { id: string; url: string }) => Promise<void>;
  deleteAudioAsset: (asset: { id: string; url: string }) => Promise<void>;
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
  const [uploadProgress, setUploadProgress] = useState<MediaTransferProgress | null>(null);
  const [uploadFileName, setUploadFileName] = useState('');
  const [uploadNotice, setUploadNotice] = useState('');
  const [offlineAssetIds, setOfflineAssetIds] = useState<Set<string>>(() => new Set());
  const [offlineAssetUrls, setOfflineAssetUrls] = useState<Set<string>>(() => new Set());
  const [cachingAssetId, setCachingAssetId] = useState<string | null>(null);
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

  const refreshOfflineStatus = useCallback(async () => {
    const status = await listOfflineMediaStatus();
    setOfflineAssetIds(status.ids);
    setOfflineAssetUrls(status.urls);
  }, []);

  const loadAudioData = useCallback(async () => {
    try {
      const [plRes, mediaRes] = await Promise.all([
        apiFetch('/api/audio/playlists'),
        apiFetch('/api/media?type=audio'),
      ]);
      const rawPlaylists = plRes.playlists || [];
      const filteredPlaylists = rawPlaylists.filter((pl: any) => {
        const name = String(pl.name || '').toLowerCase();
        const cat = String(pl.category || '').toLowerCase();
        return (
          !name.includes('oración') &&
          !name.includes('oracion') &&
          !name.includes('ministración') &&
          !name.includes('ministracion') &&
          cat !== 'oracion' &&
          pl.id !== 'pl_fondo_oracion'
        );
      });
      setPlaylists(filteredPlaylists);
      setAudioAssets(mediaRes || []);
      await refreshOfflineStatus();
    } catch {
      await refreshOfflineStatus().catch(() => {});
    }
  }, [refreshOfflineStatus]);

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

  const clearUploadNotice = useCallback(() => {
    setUploadNotice('');
  }, []);

  const uploadAudio = useCallback(
    async (file: File) => {
      setUploading(true);
      setUploadNotice('');
      setUploadFileName(file.name);
      setUploadProgress({ percent: 2, loadedBytes: 0, totalBytes: file.size, phase: 'preparing' });
      try {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('title', file.name.replace(/\.[^.]+$/, ''));
        fd.append('category', 'principal');
        const created = await uploadMediaWithProgress(fd, (p) => setUploadProgress(p));
        if (created?.cloud_fallback_mode === 'local_only') {
          setUploadNotice(
            `«${created.title}» se guardó listo para reproducir en este equipo (los archivos mayores a 50 MB no se replican en Firestore sin activar Firebase Storage).`
          );
        }
        const cleanTitle = created.title || file.name.replace(/\.[^.]+$/, '');
        const newTrack: AudioTrackItem = {
          id: String(created.id || `track-${Date.now()}`),
          title: cleanTitle,
          artist:
            created.cloud_fallback_mode === 'local_only'
              ? 'Solo este navegador'
              : created.source_type === 'firebase'
              ? 'Firebase Nube'
              : 'Archivo Local',
          category: 'general',
          url: String(created.url || ''),
          durationSec: Math.max(1, Number(created.duration_sec || 180)),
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
        setUploadProgress(null);
        setUploadFileName('');
      }
    },
    [loadAudioData]
  );

  const cacheAudioOffline = useCallback(
    async (asset: { id: string; url: string }) => {
      if (!asset?.url) return;
      setCachingAssetId(asset.id);
      try {
        await downloadAndCacheMediaOffline(asset.id, asset.url);
        await refreshOfflineStatus();
      } finally {
        setCachingAssetId(null);
      }
    },
    [refreshOfflineStatus]
  );

  const removeAudioOffline = useCallback(
    async (asset: { id: string; url: string }) => {
      await deleteMediaBlobOffline(asset.id);
      if (asset.url) {
        await deleteMediaBlobOffline(asset.url);
      }
      await refreshOfflineStatus();
    },
    [refreshOfflineStatus]
  );

  const deleteAudioAsset = useCallback(
    async (asset: { id: string; url: string }) => {
      try {
        await apiFetch(`/api/media/${asset.id}`, { method: 'DELETE' });
      } catch {
        // ignore api delete failure if local-only
      }
      await deleteMediaBlobOffline(asset.id);
      if (asset.url) {
        await deleteMediaBlobOffline(asset.url);
      }
      await loadAudioData();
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
    uploadProgress,
    uploadFileName,
    uploadNotice,
    clearUploadNotice,
    offlineAssetIds,
    offlineAssetUrls,
    cachingAssetId,
    shuffled,
    toggleShuffle,
    seekTo,
    stepTrack,
    uploadAudio,
    cacheAudioOffline,
    removeAudioOffline,
    deleteAudioAsset,
    loadAudioData,
    onCommand,
  };
}
