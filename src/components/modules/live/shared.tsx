import React, { useEffect, useRef } from 'react';
import {
  SANCTUARY_BACKDROP_PRESETS,
  isVideoAssetUrl,
} from '../../../../shared/mediaSanitizers';
import { useResolvedOfflineMediaUrl } from '../../../services/mediaOfflineCache';

export function formatVideoTime(sec?: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const PreviewVideoMonitor: React.FC<{
  src: string;
  playing?: boolean;
  loop?: boolean;
  brightness?: number;
  positionSec?: number;
}> = ({ src, playing = true, loop = false, brightness = 100, positionSec }) => {
  const playableSrc = useResolvedOfflineMediaUrl(src);
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const v = ref.current;
    if (!v || !playableSrc) return;
    if (playing) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, [playing, src, playableSrc]);

  useEffect(() => {
    const v = ref.current;
    if (!v || typeof positionSec !== 'number') return;
    if (Math.abs((v.currentTime || 0) - positionSec) > 2.2) {
      try {
        v.currentTime = positionSec;
      } catch {
        // ignore before metadata load
      }
    }
  }, [positionSec]);

  return (
    <video
      ref={ref}
      src={playableSrc || undefined}
      autoPlay={playing}
      muted
      loop={loop}
      playsInline
      onCanPlay={() => {
        const v = ref.current;
        if (v && playing && v.paused) {
          v.play().catch(() => {});
        }
      }}
      style={{ filter: `brightness(${brightness / 100})` }}
      className="absolute inset-0 w-full h-full object-contain bg-black transition-[filter] duration-200"
    />
  );
};

export interface BackdropPoolItem {
  id: string;
  title: string;
  url: string;
  mediaType: 'image' | 'video';
}

export function buildBackdropPool(mediaAssets: Array<Record<string, unknown>>): BackdropPoolItem[] {
  const combined: BackdropPoolItem[] = [
    ...mediaAssets
      .filter((m) => m.category !== 'announcement' && (m.media_type === 'image' || m.media_type === 'video'))
      .map((m) => {
        const url = String(m.url || '');
        const mediaType: 'image' | 'video' =
          m.media_type === 'video' || isVideoAssetUrl(url) ? 'video' : 'image';
        return {
          id: String(m.id || url),
          title: String(m.title || m.name || 'Archivo multimedia'),
          url,
          mediaType,
        };
      }),
    ...SANCTUARY_BACKDROP_PRESETS.map((b) => ({
      id: b.id,
      title: b.title,
      url: b.url,
      mediaType: 'image' as const,
    })),
  ];

  const seen = new Set<string>();
  return combined.filter((item) => {
    if (!item.url || seen.has(item.url)) return false;
    seen.add(item.url);
    return true;
  });
}
