export const SANCTUARY_BACKDROP_PRESETS = [
  {
    id: 'media_bg_cielo_lago_nocturno',
    title: 'Cielo Nocturno y Lago',
    url: '/assets/backdrops/cielo-lago-nocturno.jpg',
    category: 'fondos',
    tags: 'noche,lago,montanas,adoracion,cielo',
    mediaType: 'image' as const,
  },
  {
    id: 'media_bg_via_lactea_montanas',
    title: 'Vía Láctea en las Montañas',
    url: '/assets/backdrops/via-lactea-montanas.jpg',
    category: 'fondos',
    tags: 'estrellas,via lactea,montanas,adoracion',
    mediaType: 'image' as const,
  },
  {
    id: 'media_bg_oceano_amanecer',
    title: 'Océano al Amanecer',
    url: '/assets/backdrops/oceano-amanecer.jpg',
    category: 'oracion',
    tags: 'oceano,amanecer,oracion,calma',
    mediaType: 'image' as const,
  },
  {
    id: 'media_bg_destellos_dorados_bokeh',
    title: 'Destellos Dorados Bokeh',
    url: '/assets/backdrops/destellos-dorados-bokeh.jpg',
    category: 'fondos',
    tags: 'bokeh,dorado,azul,adoracion',
    mediaType: 'image' as const,
  },
] as const;

export const DEFAULT_SANCTUARY_BACKDROP_URL = SANCTUARY_BACKDROP_PRESETS[0].url;
export const SCRIPTURE_SANCTUARY_BACKDROP_URL = SANCTUARY_BACKDROP_PRESETS[2].url;
export const PRESENTATION_SANCTUARY_BACKDROP_URL = SANCTUARY_BACKDROP_PRESETS[1].url;
export const PRAYER_SANCTUARY_BACKDROP_URL = SANCTUARY_BACKDROP_PRESETS[3].url;

export const LEGACY_FACTORY_BACKDROP_MAP: Record<string, string> = {
  '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif': DEFAULT_SANCTUARY_BACKDROP_URL,
  '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__1__e4f6adaf.jfif': PRESENTATION_SANCTUARY_BACKDROP_URL,
  '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__2__c2145bbb.jfif': SCRIPTURE_SANCTUARY_BACKDROP_URL,
  '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__3__7f1715bc.jfif': PRAYER_SANCTUARY_BACKDROP_URL,
  '/src/assets/images/worship_golden_rays_1795892933164.jpg': DEFAULT_SANCTUARY_BACKDROP_URL,
  '/src/assets/images/worship_warm_gold_1795892933688.jpg': PRAYER_SANCTUARY_BACKDROP_URL,
  '/src/assets/images/sanctuary_deep_cyan_1795892933091.jpg': PRESENTATION_SANCTUARY_BACKDROP_URL,
  '/src/assets/images/scripture_dark_stone_1795892933441.jpg': SCRIPTURE_SANCTUARY_BACKDROP_URL,
  '/src/assets/images/church_welcome_stage_1795892934113.jpg': DEFAULT_SANCTUARY_BACKDROP_URL,
  '/src/assets/images/prayer_ambient_bokeh_1795892934435.jpg': PRAYER_SANCTUARY_BACKDROP_URL,
  '/src/assets/images/sermon_royal_blue_1795892933267.jpg': PRESENTATION_SANCTUARY_BACKDROP_URL,
};

export function normalizeFactoryBackdropUrl(rawUrl?: string | null): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  if (LEGACY_FACTORY_BACKDROP_MAP[trimmed]) return LEGACY_FACTORY_BACKDROP_MAP[trimmed];
  if (trimmed.includes('/src/assets/images/') || trimmed.includes('/assets/aistudio/')) {
    return DEFAULT_SANCTUARY_BACKDROP_URL;
  }
  return trimmed;
}

const SAFE_DATA_MIME_RE =
  /^data:(image\/(png|jpeg|jpg|webp|gif|bmp|avif)|audio\/(mpeg|mp3|wav|x-wav|wave|aac|mp4|x-m4a|ogg|flac|webm)|video\/(mp4|webm|quicktime|ogg|x-matroska|x-m4v|avi|msvideo|x-msvideo))(?:\s*;\s*[a-z0-9_-]+=(?:"[^"]*"|[^;,\s]+))*$/i;

const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|ogv|ogg|mkv)(?:[?#].*)?$/i;

export function isSafeBase64MediaDataUri(raw: string): boolean {
  const head = raw.slice(0, 256);
  const markerIdx = head.toLowerCase().indexOf(';base64,');
  if (markerIdx <= 5) return false;
  const header = head.slice(0, markerIdx);
  if (!SAFE_DATA_MIME_RE.test(header)) return false;
  const payloadLen = raw.length - (markerIdx + 8);
  if (payloadLen <= 0) return false;
  // Sample head and tail plus fast character check without catastrophic backtracking
  return !/[^A-Za-z0-9+/=]/.test(raw.slice(markerIdx + 8));
}

export function sanitizeAssetUrl(raw: unknown, allowDataUri = true): string {
  if (typeof raw !== 'string') return '';
  const trimmed = normalizeFactoryBackdropUrl(raw);
  if (!trimmed) return '';
  if (/^\/[^/]/.test(trimmed)) return trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    if (/^https?:\/\/(?:169\.254\.169\.254|127\.0\.0\.1|localhost|0\.0\.0\.0)(?:[:/]|$)/i.test(trimmed)) {
      return '';
    }
    return trimmed;
  }
  if (allowDataUri && isSafeBase64MediaDataUri(trimmed)) {
    return trimmed;
  }
  return '';
}

export function isSafeAssetUrl(raw: unknown, allowDataUri = true): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return true;
  return sanitizeAssetUrl(trimmed, allowDataUri) === trimmed;
}

export function isVideoAssetUrl(url?: string | null, explicitMediaType?: string | null): boolean {
  if (explicitMediaType === 'video') return true;
  if (explicitMediaType === 'image') return false;
  const raw = String(url || '').trim();
  if (!raw) return false;
  if (/^data:video\//i.test(raw)) return true;
  if (VIDEO_EXT_RE.test(raw)) return true;
  if (/\/media(?:%2F|\/)[^/%?#]+(?:%2F|\/)video(?:%2F|\/)/i.test(raw)) return true;
  return false;
}

export function extractYouTubeVideoId(input: string): string {
  const s = String(input || '').trim();
  if (!s) return '';
  if (/^[a-zA-Z0-9_-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s);
    if (u.hostname.includes('youtu.be')) {
      return u.pathname.replace(/^\//, '').slice(0, 11);
    }
    const v = u.searchParams.get('v');
    if (v) return v.slice(0, 11);
    const match = u.pathname.match(/\/(?:embed|shorts|live)\/([a-zA-Z0-9_-]{11})/);
    if (match?.[1]) return match[1];
  } catch {
    // fallback regex below
  }
  const rx = s.match(/(?:v=|youtu\.be\/|\/embed\/|\/shorts\/|\/live\/)([a-zA-Z0-9_-]{11})/);
  return rx?.[1] || '';
}

export function extractGoogleDriveFileId(input?: string | null): string {
  const s = String(input || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s);
    const host = u.hostname.toLowerCase();
    if (host.includes('drive.google.com') || host.includes('docs.google.com') || host.includes('drive.usercontent.google.com')) {
      const idParam = u.searchParams.get('id');
      if (idParam && /^[A-Za-z0-9_-]{4,180}$/.test(idParam)) {
        return idParam;
      }
      const pathMatch = u.pathname.match(/\/d\/([A-Za-z0-9_-]{4,180})(?:\/|$)/);
      if (pathMatch?.[1]) {
        return pathMatch[1];
      }
    }
  } catch {
    // fallback regex below
  }
  const rx = s.match(/(?:drive\.google\.com|docs\.google\.com)\/(?:file\/d\/|open\?id=|uc\?(?:[^#\s]*&)?id=)([A-Za-z0-9_-]{4,180})/i);
  return rx?.[1] || '';
}

export function normalizeCloudMediaShareUrl(rawUrl: string): string {
  const safe = sanitizeAssetUrl(rawUrl, false);
  if (!safe || !/^https?:\/\//i.test(safe)) return safe;
  try {
    const u = new URL(safe);
    const host = u.hostname.toLowerCase();
    if (host === 'www.dropbox.com' || host === 'dropbox.com') {
      u.searchParams.delete('dl');
      u.searchParams.set('raw', '1');
      return u.toString();
    }
    const driveId = extractGoogleDriveFileId(safe);
    if (driveId && host.includes('drive.google.com') && /\/(?:file\/d\/|open)/i.test(u.pathname)) {
      return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(driveId)}`;
    }
    return u.toString();
  } catch {
    return safe;
  }
}

