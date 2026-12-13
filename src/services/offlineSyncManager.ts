import {
  BIBLE_VERSIONS_CATALOG,
  TOTAL_BIBLE_CHAPTERS,
} from '../../shared/bibleCatalog';
import {
  apiFetch,
  clearAllOfflineSnapshots,
  listOfflineSnapshotsMeta,
  loadOfflineSnapshot,
  resolveApiUrl,
  saveOfflineSnapshot,
} from './api';
import {
  downloadFullBibleVersion,
  ensureBundledBiblePackage,
  getAllCachedVersionStats,
  hydrateBundledBibleToIdb,
  isBundledBibleVersion,
} from './bibleCache';
import {
  LOCAL_ONLY_MEDIA_PREFIX,
  clearAllMediaBlobsOffline,
  downloadAndCacheMediaOffline,
  getOfflineMediaSummary,
} from './mediaOfflineCache';

export type OfflineSyncCategoryKey =
  | 'data'
  | 'bibles'
  | 'images_announcements'
  | 'videos'
  | 'audio';

export type OfflineSyncCategoriesSelection = Record<OfflineSyncCategoryKey, boolean>;

export type OfflineCategoryStatus =
  | 'idle'
  | 'pending'
  | 'syncing'
  | 'completed'
  | 'partial'
  | 'skipped'
  | 'error';

export interface OfflineSyncIssue {
  id: string;
  title: string;
  category: OfflineSyncCategoryKey;
  url: string;
  reason: string;
  retryable: boolean;
}

export interface OfflineCategoryProgress {
  key: OfflineSyncCategoryKey;
  label: string;
  description: string;
  status: OfflineCategoryStatus;
  completed: number;
  total: number;
  bytesCached: number;
}

export interface FullOfflineSyncProgress {
  phase: 'idle' | 'preparing' | 'syncing' | 'completed' | 'partial' | 'cancelled' | 'error';
  percent: number;
  completedUnits: number;
  totalUnits: number;
  downloadedBytes: number;
  currentLabel: string;
  categories: Record<OfflineSyncCategoryKey, OfflineCategoryProgress>;
  issues: OfflineSyncIssue[];
}

export interface OfflineCategoryInspection {
  key: OfflineSyncCategoryKey;
  label: string;
  description: string;
  cachedCount: number;
  knownTotal: number | null;
  bytes: number;
  ready: boolean;
  lastUpdatedAt: string | null;
}

export interface OfflineStorageOverview {
  usageBytes: number | null;
  quotaBytes: number | null;
  mediaBlobBytes: number;
  mediaBlobCount: number;
  snapshotCount: number;
  lastFullSyncAt: string | null;
  lastSyncStatus: 'completed' | 'partial' | 'cancelled' | null;
  autoSyncLightweight: boolean;
  selectedCategories: OfflineSyncCategoriesSelection;
  categories: Record<OfflineSyncCategoryKey, OfflineCategoryInspection>;
  issues: OfflineSyncIssue[];
}

export interface OfflineMediaDownloadTarget {
  id: string;
  title: string;
  url: string;
  fetchUrl: string;
  category: 'images_announcements' | 'videos' | 'audio';
}

interface StoredOfflineSyncMeta {
  lastFullSyncAt: string | null;
  lastSyncStatus: 'completed' | 'partial' | 'cancelled' | null;
  autoSyncLightweight: boolean;
  selectedCategories: OfflineSyncCategoriesSelection;
  issues: OfflineSyncIssue[];
}

const OFFLINE_SYNC_META_LS_KEY = 'cdc_offline_sync_meta_v1';
let lightweightStartupRan = false;

export const DEFAULT_OFFLINE_CATEGORIES: OfflineSyncCategoriesSelection = {
  data: true,
  bibles: true,
  images_announcements: true,
  videos: true,
  audio: true,
};

export const OFFLINE_CATEGORY_DEFS: Array<{
  key: OfflineSyncCategoryKey;
  label: string;
  description: string;
}> = [
  {
    key: 'data',
    label: 'Listas, Canciones y Presentaciones',
    description: 'Servicios, escaletas, letras, diapositivas 16:9, ministerios y plantillas OBS.',
  },
  {
    key: 'bibles',
    label: 'Biblias Completas',
    description: '66 libros en RVR1960, NVI, DHH, NTV y versiones adicionales configuradas.',
  },
  {
    key: 'images_announcements',
    label: 'Imágenes, Fondos y Anuncios',
    description: 'Galería de imágenes, fondos de canciones/diapositivas y anuncios visuales.',
  },
  {
    key: 'videos',
    label: 'Videos y Anuncios en Video',
    description: 'Clips de biblioteca y anuncios en video (excluye enlaces externos de YouTube).',
  },
  {
    key: 'audio',
    label: 'Pistas y Fondos de Audio',
    description: 'Archivos de audio y pistas de las listas de reproducción.',
  },
];

function createInitialCategoriesProgress(
  selected: OfflineSyncCategoriesSelection
): Record<OfflineSyncCategoryKey, OfflineCategoryProgress> {
  const out = {} as Record<OfflineSyncCategoryKey, OfflineCategoryProgress>;
  for (const def of OFFLINE_CATEGORY_DEFS) {
    out[def.key] = {
      key: def.key,
      label: def.label,
      description: def.description,
      status: selected[def.key] ? 'pending' : 'skipped',
      completed: 0,
      total: 0,
      bytesCached: 0,
    };
  }
  return out;
}

export function readOfflineSyncMeta(): StoredOfflineSyncMeta {
  const fallback: StoredOfflineSyncMeta = {
    lastFullSyncAt: null,
    lastSyncStatus: null,
    autoSyncLightweight: false,
    selectedCategories: { ...DEFAULT_OFFLINE_CATEGORIES },
    issues: [],
  };
  try {
    if (typeof window === 'undefined' || !window.localStorage) return fallback;
    const raw = window.localStorage.getItem(OFFLINE_SYNC_META_LS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<StoredOfflineSyncMeta>;
    const sel = parsed.selectedCategories || ({} as Partial<OfflineSyncCategoriesSelection>);
    return {
      lastFullSyncAt: typeof parsed.lastFullSyncAt === 'string' ? parsed.lastFullSyncAt : null,
      lastSyncStatus:
        parsed.lastSyncStatus === 'completed' ||
        parsed.lastSyncStatus === 'partial' ||
        parsed.lastSyncStatus === 'cancelled'
          ? parsed.lastSyncStatus
          : null,
      autoSyncLightweight: Boolean(parsed.autoSyncLightweight),
      selectedCategories: {
        data: sel.data !== undefined ? Boolean(sel.data) : true,
        bibles: sel.bibles !== undefined ? Boolean(sel.bibles) : true,
        images_announcements: sel.images_announcements !== undefined ? Boolean(sel.images_announcements) : true,
        videos: sel.videos !== undefined ? Boolean(sel.videos) : true,
        audio: sel.audio !== undefined ? Boolean(sel.audio) : true,
      },
      issues: Array.isArray(parsed.issues) ? parsed.issues.slice(0, 60) : [],
    };
  } catch {
    return fallback;
  }
}

export function updateOfflineSyncMeta(patch: Partial<StoredOfflineSyncMeta>): StoredOfflineSyncMeta {
  const cur = readOfflineSyncMeta();
  const next: StoredOfflineSyncMeta = {
    ...cur,
    ...patch,
    selectedCategories: patch.selectedCategories
      ? { ...cur.selectedCategories, ...patch.selectedCategories }
      : cur.selectedCategories,
  };
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(OFFLINE_SYNC_META_LS_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
  return next;
}

function isNonDownloadableAssetUrl(url: string): boolean {
  const s = url.trim().toLowerCase();
  if (!s) return true;
  if (s.startsWith('data:') || s.startsWith('blob:')) return true;
  if (/(youtube\.com|youtu\.be)/i.test(s)) return true;
  return false;
}

function inferDownloadTargetCategory(
  rawUrl: string,
  hint?: 'image' | 'video' | 'audio'
): 'images_announcements' | 'videos' | 'audio' {
  if (hint === 'video') return 'videos';
  if (hint === 'audio') return 'audio';
  if (hint === 'image') return 'images_announcements';
  const clean = rawUrl.split(/[?#]/)[0].toLowerCase();
  if (/\.(mp4|webm|mov|m4v|ogv|mkv)$/.test(clean)) return 'videos';
  if (/\.(mp3|wav|aac|m4a|ogg|flac)$/.test(clean)) return 'audio';
  return 'images_announcements';
}

function buildFetchableUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (trimmed.startsWith('/uploads/') || trimmed.startsWith('uploads/')) {
    return resolveApiUrl(trimmed.startsWith('/') ? trimmed : `/${trimmed}`);
  }
  return trimmed;
}

export function extractVirtualBlobId(rawUrl: string): string | null {
  const s = String(rawUrl || '').trim();
  if (s.startsWith('/cdc-cloud-media/')) {
    return s.slice('/cdc-cloud-media/'.length).split(/[?#]/)[0] || null;
  }
  if (s.startsWith('/cdc-local-media/')) {
    return s.slice('/cdc-local-media/'.length).split(/[?#]/)[0] || null;
  }
  return null;
}

export function isMediaTargetCached(
  target: { id: string; url: string },
  cachedIds: Set<string>,
  cachedUrls: Set<string>
): boolean {
  if (target.id && cachedIds.has(target.id)) return true;
  if (target.url && cachedUrls.has(target.url)) return true;
  const virtualId = extractVirtualBlobId(target.url);
  if (virtualId && cachedIds.has(virtualId)) return true;
  return false;
}

export function collectOfflineMediaDownloadTargets(params: {
  media?: any[];
  songs?: any[];
  presentations?: any[];
  audioPlaylists?: any[];
  selectedCategories: OfflineSyncCategoriesSelection;
}): OfflineMediaDownloadTarget[] {
  const seenKeys = new Set<string>();
  const targets: OfflineMediaDownloadTarget[] = [];

  const pushTarget = (
    id: string,
    title: string,
    rawUrl: unknown,
    hint?: 'image' | 'video' | 'audio'
  ) => {
    const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
    if (!url || isNonDownloadableAssetUrl(url)) return;
    const category = inferDownloadTargetCategory(url, hint);
    if (!params.selectedCategories[category]) return;
    const dedupKey = `${category}:${url}`;
    if (seenKeys.has(dedupKey)) return;
    seenKeys.add(dedupKey);
    targets.push({
      id: id || `asset_${seenKeys.size}`,
      title: String(title || 'Archivo multimedia').trim() || 'Archivo multimedia',
      url,
      fetchUrl: buildFetchableUrl(url),
      category,
    });
  };

  for (const m of Array.isArray(params.media) ? params.media : []) {
    if (!m || typeof m !== 'object') continue;
    const mt = String(m.media_type || '').toLowerCase();
    if (mt === 'youtube' || String(m.source_type || '').toLowerCase() === 'youtube') continue;
    const hint: 'image' | 'video' | 'audio' =
      mt === 'video' ? 'video' : mt === 'audio' ? 'audio' : 'image';
    pushTarget(String(m.id || ''), String(m.title || 'Recurso'), m.url, hint);
  }

  for (const s of Array.isArray(params.songs) ? params.songs : []) {
    if (!s || typeof s !== 'object') continue;
    if (s.background_url) {
      pushTarget(`song_bg_${s.id || ''}`, `Fondo · ${s.title || 'Canción'}`, s.background_url);
    }
  }

  for (const p of Array.isArray(params.presentations) ? params.presentations : []) {
    if (!p || typeof p !== 'object') continue;
    for (const sl of Array.isArray(p.slides) ? p.slides : []) {
      if (!sl || typeof sl !== 'object') continue;
      if (sl.background_url) {
        pushTarget(
          `pres_bg_${sl.id || ''}`,
          `Fondo · ${p.title || 'Presentación'}`,
          sl.background_url
        );
      }
      if (sl.slide_image_url) {
        pushTarget(
          `pres_img_${sl.id || ''}`,
          `Diapositiva · ${p.title || 'Presentación'}`,
          sl.slide_image_url,
          'image'
        );
      }
    }
  }

  for (const pl of Array.isArray(params.audioPlaylists) ? params.audioPlaylists : []) {
    if (!pl || typeof pl !== 'object') continue;
    for (const item of Array.isArray(pl.items) ? pl.items : []) {
      if (!item || typeof item !== 'object') continue;
      pushTarget(
        String(item.id || `track_${pl.id || ''}`),
        String(item.title || pl.name || 'Pista de audio'),
        item.url,
        'audio'
      );
    }
  }

  return targets;
}

export async function inspectOfflineCacheState(): Promise<OfflineStorageOverview> {
  const meta = readOfflineSyncMeta();
  const [snapshotsMeta, mediaSummary, bibleStats, cachedSongs, cachedPres, cachedEvents, cachedImg, cachedVid, cachedAud, cachedAnn, cachedPl] =
    await Promise.all([
      listOfflineSnapshotsMeta(),
      getOfflineMediaSummary(),
      getAllCachedVersionStats(),
      loadOfflineSnapshot<any[]>('songs'),
      loadOfflineSnapshot<any[]>('presentations'),
      loadOfflineSnapshot<any[]>('events'),
      loadOfflineSnapshot<any[]>('media_image'),
      loadOfflineSnapshot<any[]>('media_video'),
      loadOfflineSnapshot<any[]>('media_audio'),
      loadOfflineSnapshot<any[]>('media_announcement'),
      loadOfflineSnapshot<{ playlists?: any[] }>('audio_playlists'),
    ]);

  let usageBytes: number | null = null;
  let quotaBytes: number | null = null;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      usageBytes = typeof est.usage === 'number' ? est.usage : null;
      quotaBytes = typeof est.quota === 'number' ? est.quota : null;
    }
  } catch {
    // ignore storage estimate error
  }

  const allTargets = collectOfflineMediaDownloadTargets({
    media: [
      ...(Array.isArray(cachedImg) ? cachedImg : []),
      ...(Array.isArray(cachedVid) ? cachedVid : []),
      ...(Array.isArray(cachedAud) ? cachedAud : []),
      ...(Array.isArray(cachedAnn) ? cachedAnn : []),
    ],
    songs: Array.isArray(cachedSongs) ? cachedSongs : [],
    presentations: Array.isArray(cachedPres) ? cachedPres : [],
    audioPlaylists: Array.isArray(cachedPl?.playlists) ? cachedPl.playlists : [],
    selectedCategories: { ...DEFAULT_OFFLINE_CATEGORIES },
  });

  const countForMediaCategory = (cat: 'images_announcements' | 'videos' | 'audio') => {
    const items = allTargets.filter((t) => t.category === cat);
    let cachedCount = 0;
    let bytes = 0;
    for (const item of items) {
      if (isMediaTargetCached(item, mediaSummary.ids, mediaSummary.urls)) {
        cachedCount++;
        const vId = extractVirtualBlobId(item.url);
        const itemBytes =
          mediaSummary.bytesById.get(item.id) ||
          mediaSummary.bytesByUrl.get(item.url) ||
          (vId ? mediaSummary.bytesById.get(vId) || 0 : 0);
        bytes += itemBytes;
      }
    }
    const knownTotal = items.length > 0 ? items.length : snapshotsMeta.live_console_bundle ? 0 : null;
    return {
      cachedCount,
      knownTotal,
      bytes,
      ready: knownTotal !== null && cachedCount >= knownTotal && Boolean(snapshotsMeta.live_console_bundle || snapshotsMeta.media_image),
    };
  };

  const dataSnapshots = ['events', 'songs', 'presentations', 'live_console_bundle'];
  const presentDataSnapshots = dataSnapshots.filter((k) => Boolean(snapshotsMeta[k]));
  const dataCount =
    (Array.isArray(cachedEvents) ? cachedEvents.length : 0) +
    (Array.isArray(cachedSongs) ? cachedSongs.length : 0) +
    (Array.isArray(cachedPres) ? cachedPres.length : 0);

  const bibleValues = Object.values(bibleStats);
  const completeBibles = bibleValues.filter((b) => b.isComplete).length;
  const totalBibles = Math.max(BIBLE_VERSIONS_CATALOG.length, bibleValues.length);

  const imgStats = countForMediaCategory('images_announcements');
  const vidStats = countForMediaCategory('videos');
  const audStats = countForMediaCategory('audio');

  const latestDataTimestamp =
    [snapshotsMeta.live_console_bundle?.savedAt, snapshotsMeta.events?.savedAt, snapshotsMeta.songs?.savedAt]
      .filter((x): x is string => Boolean(x))
      .sort()
      .pop() || null;

  const categories: Record<OfflineSyncCategoryKey, OfflineCategoryInspection> = {
    data: {
      key: 'data',
      label: OFFLINE_CATEGORY_DEFS[0].label,
      description: OFFLINE_CATEGORY_DEFS[0].description,
      cachedCount: presentDataSnapshots.length > 0 ? Math.max(dataCount, presentDataSnapshots.length) : 0,
      knownTotal: presentDataSnapshots.length > 0 ? Math.max(dataCount, presentDataSnapshots.length) : null,
      bytes: 0,
      ready: Boolean(snapshotsMeta.live_console_bundle || (snapshotsMeta.songs && snapshotsMeta.events && snapshotsMeta.presentations)),
      lastUpdatedAt: latestDataTimestamp,
    },
    bibles: {
      key: 'bibles',
      label: OFFLINE_CATEGORY_DEFS[1].label,
      description: OFFLINE_CATEGORY_DEFS[1].description,
      cachedCount: completeBibles,
      knownTotal: totalBibles,
      bytes: 0,
      ready: completeBibles >= totalBibles,
      lastUpdatedAt: snapshotsMeta.bibles?.savedAt || null,
    },
    images_announcements: {
      key: 'images_announcements',
      label: OFFLINE_CATEGORY_DEFS[2].label,
      description: OFFLINE_CATEGORY_DEFS[2].description,
      cachedCount: imgStats.cachedCount,
      knownTotal: imgStats.knownTotal,
      bytes: imgStats.bytes,
      ready: imgStats.ready,
      lastUpdatedAt: snapshotsMeta.media_image?.savedAt || snapshotsMeta.media_announcement?.savedAt || null,
    },
    videos: {
      key: 'videos',
      label: OFFLINE_CATEGORY_DEFS[3].label,
      description: OFFLINE_CATEGORY_DEFS[3].description,
      cachedCount: vidStats.cachedCount,
      knownTotal: vidStats.knownTotal,
      bytes: vidStats.bytes,
      ready: vidStats.ready,
      lastUpdatedAt: snapshotsMeta.media_video?.savedAt || snapshotsMeta.media_announcement?.savedAt || null,
    },
    audio: {
      key: 'audio',
      label: OFFLINE_CATEGORY_DEFS[4].label,
      description: OFFLINE_CATEGORY_DEFS[4].description,
      cachedCount: audStats.cachedCount,
      knownTotal: audStats.knownTotal,
      bytes: audStats.bytes,
      ready: audStats.ready,
      lastUpdatedAt: snapshotsMeta.media_audio?.savedAt || snapshotsMeta.audio_playlists?.savedAt || null,
    },
  };

  return {
    usageBytes,
    quotaBytes,
    mediaBlobBytes: mediaSummary.totalBytes,
    mediaBlobCount: mediaSummary.totalItems,
    snapshotCount: Object.keys(snapshotsMeta).length,
    lastFullSyncAt: meta.lastFullSyncAt,
    lastSyncStatus: meta.lastSyncStatus,
    autoSyncLightweight: meta.autoSyncLightweight,
    selectedCategories: meta.selectedCategories,
    categories,
    issues: meta.issues,
  };
}

async function warmCacheStorageUrls(cacheName: string, urls: string[], signal?: AbortSignal): Promise<void> {
  if (typeof window === 'undefined' || !('caches' in window) || urls.length === 0) return;
  try {
    const cache = await window.caches.open(cacheName);
    for (const url of urls) {
      if (signal?.aborted) return;
      const existing = await cache.match(url);
      if (existing) continue;
      const res = await fetch(url, { signal });
      if (res.ok) {
        await cache.put(url, res);
      }
    }
  } catch {
    // Non-fatal in dev or environments without CacheStorage
  }
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    if (typeof DOMException !== 'undefined') {
      throw new DOMException('Descarga cancelada.', 'AbortError');
    }
    const err = new Error('Descarga cancelada.');
    err.name = 'AbortError';
    throw err;
  }
}

export async function runFullOfflineSync(options: {
  categories?: OfflineSyncCategoriesSelection;
  retryOnlyUrls?: Set<string>;
  signal?: AbortSignal;
  onProgress?: (progress: FullOfflineSyncProgress) => void;
}): Promise<FullOfflineSyncProgress> {
  const selected = options.categories || readOfflineSyncMeta().selectedCategories;
  const catProgress = createInitialCategoriesProgress(selected);
  const issues: OfflineSyncIssue[] = [];
  let completedUnits = 0;
  let totalUnits = 1;
  let downloadedBytes = 0;
  let currentLabel = 'Preparando inventario local...';
  let phase: FullOfflineSyncProgress['phase'] = 'preparing';

  const emit = () => {
    const percent =
      phase === 'completed'
        ? 100
        : totalUnits > 0
        ? Math.min(99, Math.round((completedUnits / totalUnits) * 100))
        : 0;
    options.onProgress?.({
      phase,
      percent,
      completedUnits,
      totalUnits,
      downloadedBytes,
      currentLabel,
      categories: {
        data: { ...catProgress.data },
        bibles: { ...catProgress.bibles },
        images_announcements: { ...catProgress.images_announcements },
        videos: { ...catProgress.videos },
        audio: { ...catProgress.audio },
      },
      issues: [...issues],
    });
  };

  emit();

  let songs: any[] = [];
  let presentations: any[] = [];
  let events: any[] = [];
  let ministries: any[] = [];
  let media: any[] = [];
  let biblesRes: { versions: any[]; books: any[]; verses: any[] } = { versions: [], books: [], verses: [] };
  let audioPlaylistsRes: { playlists: any[] } = { playlists: [] };
  let obsTemplates: any[] = [];

  try {
    throwIfAborted(options.signal);
    phase = 'syncing';

    const needMediaDiscovery =
      selected.data || selected.images_announcements || selected.videos || selected.audio;

    if (selected.data) {
      catProgress.data.status = 'syncing';
      catProgress.data.total = 7;
      currentLabel = 'Descargando listas, canciones, presentaciones y eventos...';
      emit();
    }

    const fetchSafe = async <T,>(
      url: string,
      fallback: T,
      recordErrorForData = false
    ): Promise<{ ok: boolean; data: T }> => {
      throwIfAborted(options.signal);
      try {
        const res = await apiFetch<T>(url);
        if (selected.data && recordErrorForData) {
          catProgress.data.completed++;
        }
        return { ok: true, data: res };
      } catch (err: any) {
        if (selected.data && recordErrorForData) {
          issues.push({
            id: `api_${url}`,
            title: `Endpoint ${url}`,
            category: 'data',
            url,
            reason: err?.message || 'No se pudo obtener desde la red',
            retryable: true,
          });
        }
        return { ok: false, data: fallback };
      }
    };

    if (selected.data) {
      const [sgs, prs, evs, mins, mds, bib, pl, obs] = await Promise.all([
        fetchSafe('/api/songs', [] as any[], true),
        fetchSafe('/api/presentations', [] as any[], true),
        fetchSafe('/api/events', [] as any[], true),
        fetchSafe('/api/ministries', [] as any[], true),
        fetchSafe('/api/media', [] as any[], true),
        fetchSafe('/api/bibles', { versions: [], books: [], verses: [] } as { versions: any[]; books: any[]; verses: any[] }, true),
        fetchSafe('/api/audio/playlists', { playlists: [] } as { playlists: any[] }, true),
        fetchSafe('/api/obs/templates', [] as any[], false),
      ]);

      const anyDataOk = sgs.ok || prs.ok || evs.ok || mds.ok || bib.ok;
      if (!anyDataOk && typeof navigator !== 'undefined' && navigator.onLine === false) {
        throw new Error('No hay conexión a internet. Se conservó el respaldo offline anterior.');
      }

      songs = sgs.ok && Array.isArray(sgs.data) ? sgs.data : ((await loadOfflineSnapshot<any[]>('songs')) || []);
      presentations =
        prs.ok && Array.isArray(prs.data)
          ? prs.data
          : ((await loadOfflineSnapshot<any[]>('presentations')) || []);
      events = evs.ok && Array.isArray(evs.data) ? evs.data : ((await loadOfflineSnapshot<any[]>('events')) || []);
      ministries =
        mins.ok && Array.isArray(mins.data)
          ? mins.data
          : ((await loadOfflineSnapshot<any[]>('ministries')) || []);
      media = mds.ok && Array.isArray(mds.data) ? mds.data : [];
      biblesRes =
        bib.ok && Array.isArray(bib.data?.versions)
          ? bib.data
          : ((await loadOfflineSnapshot<{ versions: any[]; books: any[]; verses: any[] }>('bibles')) || {
              versions: [],
              books: [],
              verses: [],
            });
      audioPlaylistsRes =
        pl.ok && Array.isArray(pl.data?.playlists)
          ? pl.data
          : ((await loadOfflineSnapshot<{ playlists: any[] }>('audio_playlists')) || { playlists: [] });
      obsTemplates = obs.ok && Array.isArray(obs.data) ? obs.data : [];

      const snapshotSaves: Array<Promise<void>> = [];
      if (sgs.ok) snapshotSaves.push(saveOfflineSnapshot('songs', songs));
      if (prs.ok) snapshotSaves.push(saveOfflineSnapshot('presentations', presentations));
      if (evs.ok) snapshotSaves.push(saveOfflineSnapshot('events', events));
      if (mins.ok) snapshotSaves.push(saveOfflineSnapshot('ministries', ministries));
      if (obs.ok) snapshotSaves.push(saveOfflineSnapshot('obs_templates', obsTemplates));
      if (pl.ok) snapshotSaves.push(saveOfflineSnapshot('audio_playlists', audioPlaylistsRes));
      if (bib.ok) snapshotSaves.push(saveOfflineSnapshot('bibles', biblesRes));
      if (mds.ok) {
        snapshotSaves.push(saveOfflineSnapshot('media_image', media.filter((m) => m?.media_type === 'image')));
        snapshotSaves.push(saveOfflineSnapshot('media_video', media.filter((m) => m?.media_type === 'video')));
        snapshotSaves.push(saveOfflineSnapshot('media_audio', media.filter((m) => m?.media_type === 'audio')));
        snapshotSaves.push(
          saveOfflineSnapshot(
            'media_announcement',
            media.filter(
              (m) => m?.category === 'announcement' && (m?.media_type === 'image' || m?.media_type === 'video')
            )
          )
        );
      }
      if (anyDataOk) {
        snapshotSaves.push(
          saveOfflineSnapshot('live_console_bundle', {
            events,
            songs,
            presentations,
            media,
            bibles: biblesRes,
            ministries,
          })
        );
      }
      await Promise.all(snapshotSaves);

      catProgress.data.status =
        catProgress.data.completed >= catProgress.data.total
          ? 'completed'
          : catProgress.data.completed > 0
          ? 'partial'
          : 'error';
    } else if (needMediaDiscovery || selected.bibles) {
      currentLabel = 'Consultando inventario multimedia y bíblico...';
      emit();
      const [mds, sgs, prs, pl, bib] = await Promise.all([
        needMediaDiscovery ? fetchSafe('/api/media', [] as any[]) : Promise.resolve({ ok: false, data: [] as any[] }),
        selected.images_announcements || selected.videos
          ? fetchSafe('/api/songs', [] as any[])
          : Promise.resolve({ ok: false, data: [] as any[] }),
        selected.images_announcements || selected.videos
          ? fetchSafe('/api/presentations', [] as any[])
          : Promise.resolve({ ok: false, data: [] as any[] }),
        selected.audio
          ? fetchSafe('/api/audio/playlists', { playlists: [] } as { playlists: any[] })
          : Promise.resolve({ ok: false, data: { playlists: [] } as { playlists: any[] } }),
        selected.bibles
          ? fetchSafe('/api/bibles', { versions: [], books: [], verses: [] } as { versions: any[]; books: any[]; verses: any[] })
          : Promise.resolve({ ok: false, data: { versions: [], books: [], verses: [] } }),
      ]);
      media = mds.ok && Array.isArray(mds.data) ? mds.data : [];
      songs = sgs.ok && Array.isArray(sgs.data) ? sgs.data : ((await loadOfflineSnapshot<any[]>('songs')) || []);
      presentations =
        prs.ok && Array.isArray(prs.data)
          ? prs.data
          : ((await loadOfflineSnapshot<any[]>('presentations')) || []);
      audioPlaylistsRes =
        pl.ok && Array.isArray(pl.data?.playlists)
          ? pl.data
          : ((await loadOfflineSnapshot<{ playlists: any[] }>('audio_playlists')) || { playlists: [] });
      biblesRes =
        bib.ok && Array.isArray(bib.data?.versions)
          ? bib.data
          : ((await loadOfflineSnapshot<{ versions: any[]; books: any[]; verses: any[] }>('bibles')) || {
              versions: [],
              books: [],
              verses: [],
            });

      if (mds.ok) {
        await Promise.all([
          saveOfflineSnapshot('media_image', media.filter((m) => m?.media_type === 'image')),
          saveOfflineSnapshot('media_video', media.filter((m) => m?.media_type === 'video')),
          saveOfflineSnapshot('media_audio', media.filter((m) => m?.media_type === 'audio')),
          saveOfflineSnapshot(
            'media_announcement',
            media.filter(
              (m) => m?.category === 'announcement' && (m?.media_type === 'image' || m?.media_type === 'video')
            )
          ),
        ]);
      } else if (needMediaDiscovery) {
        const [ci, cv, ca, cann] = await Promise.all([
          loadOfflineSnapshot<any[]>('media_image'),
          loadOfflineSnapshot<any[]>('media_video'),
          loadOfflineSnapshot<any[]>('media_audio'),
          loadOfflineSnapshot<any[]>('media_announcement'),
        ]);
        media = [
          ...(Array.isArray(ci) ? ci : []),
          ...(Array.isArray(cv) ? cv : []),
          ...(Array.isArray(ca) ? ca : []),
          ...(Array.isArray(cann) ? cann : []),
        ];
      }
    }

    throwIfAborted(options.signal);

    // Prepare unit counts for progress bar
    const allTargets = collectOfflineMediaDownloadTargets({
      media,
      songs,
      presentations,
      audioPlaylists: audioPlaylistsRes.playlists,
      selectedCategories: selected,
    });

    const filteredTargets = options.retryOnlyUrls
      ? allTargets.filter((t) => options.retryOnlyUrls!.has(t.url))
      : allTargets;

    const bibleVersionsToEnsure = selected.bibles
      ? Array.from(
          new Set([
            ...BIBLE_VERSIONS_CATALOG.map((v) => v.code),
            ...(biblesRes.versions || []).map((v: any) => String(v?.code || '').toUpperCase()).filter(Boolean),
          ])
        )
      : [];

    if (selected.bibles) {
      catProgress.bibles.total = bibleVersionsToEnsure.length;
    }
    for (const key of ['images_announcements', 'videos', 'audio'] as const) {
      if (selected[key]) {
        catProgress[key].total = filteredTargets.filter((t) => t.category === key).length;
      }
    }

    totalUnits =
      (selected.data ? 1 : 0) +
      bibleVersionsToEnsure.length +
      filteredTargets.length +
      1; // +1 for App shell warming
    completedUnits = selected.data ? 1 : 0;
    emit();

    // Phase 2: Bibles
    if (selected.bibles) {
      catProgress.bibles.status = 'syncing';
      const bundledCodes = BIBLE_VERSIONS_CATALOG.map((v) => v.code).filter((c) => isBundledBibleVersion(c));
      await warmCacheStorageUrls(
        'cdc-bundled-bibles-cache',
        bundledCodes.map((c) => `/bibles/${encodeURIComponent(c)}.json.gz`),
        options.signal
      );

      for (const code of bibleVersionsToEnsure) {
        throwIfAborted(options.signal);
        currentLabel = `Indexando Biblia ${code} para lectura y búsqueda sin internet...`;
        emit();
        try {
          if (isBundledBibleVersion(code)) {
            await ensureBundledBiblePackage(code);
            await hydrateBundledBibleToIdb(code);
            catProgress.bibles.completed++;
          } else {
            const verObj = (biblesRes.versions || []).find(
              (v: any) => String(v?.code || '').toUpperCase() === code
            );
            const booksForVer = (biblesRes.books || []).filter((b: any) => b.version_id === verObj?.id);
            const st = await downloadFullBibleVersion({
              versionCode: code,
              versionId: verObj?.id,
              booksForVersion: booksForVer,
              signal: options.signal,
            });
            if (st.isComplete || st.cachedChapters >= TOTAL_BIBLE_CHAPTERS) {
              catProgress.bibles.completed++;
            } else {
              issues.push({
                id: `bible_${code}`,
                title: `Biblia ${code}`,
                category: 'bibles',
                url: `bible://${code}`,
                reason: `Solo se descargaron ${st.cachedChapters} de ${st.totalChapters} capítulos`,
                retryable: true,
              });
            }
          }
        } catch (err: any) {
          if (err?.name === 'AbortError' || options.signal?.aborted) throw err;
          issues.push({
            id: `bible_${code}`,
            title: `Biblia ${code}`,
            category: 'bibles',
            url: `bible://${code}`,
            reason: err?.message || 'Error al indexar versión bíblica',
            retryable: true,
          });
        }
        completedUnits++;
        emit();
      }

      const bibleIssues = issues.filter((i) => i.category === 'bibles');
      catProgress.bibles.status = bibleIssues.length === 0 ? 'completed' : 'partial';
      emit();
    }

    // Phase 3: Media Blobs with bounded concurrency
    const offlineSummary = await getOfflineMediaSummary();
    const pendingTargets: OfflineMediaDownloadTarget[] = [];

    for (const target of filteredTargets) {
      if (isMediaTargetCached(target, offlineSummary.ids, offlineSummary.urls)) {
        const vId = extractVirtualBlobId(target.url);
        const existingBytes =
          offlineSummary.bytesById.get(target.id) ||
          offlineSummary.bytesByUrl.get(target.url) ||
          (vId ? offlineSummary.bytesById.get(vId) || 0 : 0);
        catProgress[target.category].bytesCached += existingBytes;
        catProgress[target.category].completed++;
        completedUnits++;
      } else if (target.url.startsWith(LOCAL_ONLY_MEDIA_PREFIX)) {
        issues.push({
          id: target.id,
          title: target.title,
          category: target.category,
          url: target.url,
          reason: 'Archivo grande guardado localmente solo en el navegador donde se subió',
          retryable: false,
        });
        completedUnits++;
      } else {
        pendingTargets.push(target);
      }
    }

    for (const key of ['images_announcements', 'videos', 'audio'] as const) {
      if (selected[key]) {
        if (pendingTargets.some((t) => t.category === key)) {
          catProgress[key].status = 'syncing';
        } else {
          const hasIssues = issues.some((i) => i.category === key);
          catProgress[key].status = hasIssues ? 'partial' : 'completed';
        }
      }
    }
    emit();

    let nextIdx = 0;
    const CONCURRENCY = 2;
    const activeItemBytes = new Map<string, number>();

    const updateTransferBytes = (key: string, loaded: number) => {
      activeItemBytes.set(key, loaded);
    };

    const worker = async () => {
      while (nextIdx < pendingTargets.length) {
        throwIfAborted(options.signal);
        const item = pendingTargets[nextIdx++];
        currentLabel = `Descargando ${item.title}...`;
        emit();
        try {
          await downloadAndCacheMediaOffline(
            item.id,
            item.url,
            (p) => {
              if (p.loadedBytes > 0) {
                updateTransferBytes(item.url, p.loadedBytes);
              }
            },
            { signal: options.signal, fetchUrl: item.fetchUrl }
          );
          const itemBytes = activeItemBytes.get(item.url) || 0;
          activeItemBytes.delete(item.url);
          downloadedBytes += itemBytes;
          catProgress[item.category].bytesCached += itemBytes;
          catProgress[item.category].completed++;
        } catch (err: any) {
          activeItemBytes.delete(item.url);
          if (err?.name === 'AbortError' || options.signal?.aborted) {
            throw err;
          }
          issues.push({
            id: item.id,
            title: item.title,
            category: item.category,
            url: item.url,
            reason:
              err?.message ||
              'El servidor remoto bloqueó la descarga directa (CORS) o la conexión falló',
            retryable: true,
          });
        }
        completedUnits++;
        emit();
      }
    };

    if (pendingTargets.length > 0) {
      await Promise.all(
        Array.from({ length: Math.min(CONCURRENCY, pendingTargets.length) }, () => worker())
      );
    }

    for (const key of ['images_announcements', 'videos', 'audio'] as const) {
      if (!selected[key]) continue;
      const catIssues = issues.filter((i) => i.category === key);
      catProgress[key].status =
        catIssues.length === 0
          ? 'completed'
          : catProgress[key].completed > 0
          ? 'partial'
          : 'error';
    }

    // Phase 4: Warm core app shell assets
    throwIfAborted(options.signal);
    currentLabel = 'Verificando caché de la aplicación...';
    emit();
    await warmCacheStorageUrls(
      'cdc-app-shell-warm',
      ['/', '/manifest.webmanifest', '/icon.svg', '/pwa-192x192.png'],
      options.signal
    );
    completedUnits++;

    phase = issues.length > 0 ? 'partial' : 'completed';
    currentLabel =
      issues.length > 0
        ? `Sincronización completada con ${issues.length} aviso(s)`
        : 'Todo el contenido quedó guardado para uso sin conexión';

    updateOfflineSyncMeta({
      lastFullSyncAt: new Date().toISOString(),
      lastSyncStatus: issues.length > 0 ? 'partial' : 'completed',
      selectedCategories: selected,
      issues,
    });

    emit();
    return {
      phase,
      percent: 100,
      completedUnits,
      totalUnits,
      downloadedBytes,
      currentLabel,
      categories: catProgress,
      issues,
    };
  } catch (err: any) {
    if (err?.name === 'AbortError' || options.signal?.aborted) {
      phase = 'cancelled';
      currentLabel = 'Descarga cancelada. Lo ya guardado permanece disponible offline.';
      for (const def of OFFLINE_CATEGORY_DEFS) {
        if (catProgress[def.key].status === 'syncing' || catProgress[def.key].status === 'pending') {
          catProgress[def.key].status = catProgress[def.key].completed > 0 ? 'partial' : 'idle';
        }
      }
      updateOfflineSyncMeta({
        lastSyncStatus: 'cancelled',
        selectedCategories: selected,
        issues,
      });
      emit();
      return {
        phase,
        percent: totalUnits > 0 ? Math.round((completedUnits / totalUnits) * 100) : 0,
        completedUnits,
        totalUnits,
        downloadedBytes,
        currentLabel,
        categories: catProgress,
        issues,
      };
    }

    phase = 'error';
    currentLabel = err?.message || 'Ocurrió un error al preparar el modo sin conexión.';
    emit();
    return {
      phase,
      percent: totalUnits > 0 ? Math.round((completedUnits / totalUnits) * 100) : 0,
      completedUnits,
      totalUnits,
      downloadedBytes,
      currentLabel,
      categories: catProgress,
      issues,
    };
  }
}

export async function clearAllOfflineCache(): Promise<void> {
  await Promise.all([
    clearAllMediaBlobsOffline(),
    clearAllOfflineSnapshots(),
  ]);

  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      await Promise.all([
        window.caches.delete('cdc-api-offline-cache'),
        window.caches.delete('cdc-firebase-storage-media'),
        window.caches.delete('cdc-app-shell-warm'),
      ]);
    } catch {
      // ignore CacheStorage deletion failures
    }
  }

  updateOfflineSyncMeta({
    lastFullSyncAt: null,
    lastSyncStatus: null,
    issues: [],
  });
}

export async function maybeRunLightweightOfflineSyncOnStartup(): Promise<void> {
  if (lightweightStartupRan || typeof window === 'undefined') return;
  const meta = readOfflineSyncMeta();
  if (!meta.autoSyncLightweight) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  lightweightStartupRan = true;
  try {
    const [events, songs, presentations, ministries, media, bibles] = await Promise.all([
      apiFetch('/api/events').catch(() => null),
      apiFetch('/api/songs').catch(() => null),
      apiFetch('/api/presentations').catch(() => null),
      apiFetch('/api/ministries').catch(() => null),
      apiFetch('/api/media').catch(() => null),
      apiFetch('/api/bibles').catch(() => null),
    ]);

    const saves: Array<Promise<void>> = [];
    if (Array.isArray(events)) saves.push(saveOfflineSnapshot('events', events));
    if (Array.isArray(songs)) saves.push(saveOfflineSnapshot('songs', songs));
    if (Array.isArray(presentations)) saves.push(saveOfflineSnapshot('presentations', presentations));
    if (Array.isArray(ministries)) saves.push(saveOfflineSnapshot('ministries', ministries));
    if (bibles) saves.push(saveOfflineSnapshot('bibles', bibles));
    if (Array.isArray(media)) {
      saves.push(saveOfflineSnapshot('media_image', media.filter((m: any) => m?.media_type === 'image')));
      saves.push(saveOfflineSnapshot('media_video', media.filter((m: any) => m?.media_type === 'video')));
      saves.push(saveOfflineSnapshot('media_audio', media.filter((m: any) => m?.media_type === 'audio')));
      saves.push(
        saveOfflineSnapshot(
          'media_announcement',
          media.filter(
            (m: any) => m?.category === 'announcement' && (m?.media_type === 'image' || m?.media_type === 'video')
          )
        )
      );
    }
    if (Array.isArray(events) && Array.isArray(songs) && Array.isArray(presentations)) {
      saves.push(
        saveOfflineSnapshot('live_console_bundle', {
          events,
          songs,
          presentations,
          media: Array.isArray(media) ? media : [],
          bibles: bibles || { versions: [], books: [], verses: [] },
          ministries: Array.isArray(ministries) ? ministries : [],
        })
      );
    }
    await Promise.all(saves);
  } catch {
    // Non-fatal background refresh
  }
}
