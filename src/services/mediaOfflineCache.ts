import { useEffect, useState } from 'react';
import { extractGoogleDriveFileId } from '../../shared/mediaSanitizers';
import { subscribeFirebaseAuthState } from './firebaseClient';
import { getDriveAccessToken } from './googleDrive';

export const CLOUD_CHUNKED_MEDIA_PREFIX = '/cdc-cloud-media/';
export const LOCAL_ONLY_MEDIA_PREFIX = '/cdc-local-media/';

export interface CachedMediaRecord {
  id: string;
  url: string;
  blob: Blob;
  mimeType: string;
  fileSize: number;
  durationSec: number;
  savedAt: string;
}

export interface MediaTransferProgress {
  percent: number;
  loadedBytes: number;
  totalBytes: number;
  phase?: 'preparing' | 'uploading' | 'downloading' | 'saving';
}

const DB_NAME = 'cdc_media_blobs_db';
const DB_VERSION = 1;
const STORE_NAME = 'blobs';

// In-memory object URL & MIME registry keyed by asset id AND canonical URL
const memoryObjectUrlMap = new Map<string, string>();
const memoryObjectMimeMap = new Map<string, string>();
const knownOfflineUrls = new Set<string>();
const knownOfflineIds = new Set<string>();
const inFlightCloudHydrations = new Map<string, Promise<string | null>>();

export function isVirtualMediaUrl(url?: string | null): boolean {
  const s = String(url || '').trim();
  return s.startsWith(CLOUD_CHUNKED_MEDIA_PREFIX) || s.startsWith(LOCAL_ONLY_MEDIA_PREFIX);
}

export function extractVirtualMediaId(url?: string | null): string | null {
  const s = String(url || '').trim();
  if (s.startsWith(CLOUD_CHUNKED_MEDIA_PREFIX)) {
    return s.slice(CLOUD_CHUNKED_MEDIA_PREFIX.length).split(/[?#]/)[0] || null;
  }
  if (s.startsWith(LOCAL_ONLY_MEDIA_PREFIX)) {
    return s.slice(LOCAL_ONLY_MEDIA_PREFIX.length).split(/[?#]/)[0] || null;
  }
  return null;
}

function openMediaBlobDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('url', 'url', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function formatBytesCompact(bytes: number): string {
  const n = Math.max(0, Number(bytes || 0));
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export async function extractMediaDurationSec(
  file: Blob,
  mediaType: 'image' | 'video' | 'audio'
): Promise<number> {
  if (mediaType === 'image' || typeof document === 'undefined' || typeof URL === 'undefined') {
    return 0;
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    return await new Promise<number>((resolve) => {
      const el = document.createElement(mediaType === 'video' ? 'video' : 'audio');
      let settled = false;
      const done = (dur: number) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        el.removeAttribute('src');
        el.load();
        resolve(Number.isFinite(dur) && dur > 0 ? Math.round(dur) : 0);
      };
      const timer = window.setTimeout(() => done(0), 3500);
      el.preload = 'metadata';
      el.onloadedmetadata = () => done(el.duration || 0);
      el.onerror = () => done(0);
      el.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function registerMemoryBlobUrl(id: string, url: string, blob: Blob, mimeType?: string): string {
  const effectiveMime = mimeType || blob.type || '';
  if (effectiveMime) {
    memoryObjectMimeMap.set(id, effectiveMime);
    if (url) memoryObjectMimeMap.set(url, effectiveMime);
  }
  const prevById = memoryObjectUrlMap.get(id);
  if (prevById) {
    knownOfflineIds.add(id);
    if (url) {
      knownOfflineUrls.add(url);
      memoryObjectUrlMap.set(url, prevById);
    }
    return prevById;
  }
  const objectUrl = URL.createObjectURL(blob);
  memoryObjectUrlMap.set(id, objectUrl);
  knownOfflineIds.add(id);
  if (url) {
    memoryObjectUrlMap.set(url, objectUrl);
    knownOfflineUrls.add(url);
  }
  return objectUrl;
}

export function getCachedOfflineMimeSync(urlOrId?: string | null): string | null {
  if (!urlOrId) return null;
  const trimmed = String(urlOrId).trim();
  const direct = memoryObjectMimeMap.get(trimmed);
  if (direct) return direct;
  const virtualId = extractVirtualMediaId(trimmed);
  if (virtualId) {
    return memoryObjectMimeMap.get(virtualId) || null;
  }
  return null;
}

export function getCachedOfflineUrlSync(urlOrId?: string | null): string | null {
  if (!urlOrId) return null;
  const trimmed = String(urlOrId).trim();
  const direct = memoryObjectUrlMap.get(trimmed);
  if (direct) return direct;
  const virtualId = extractVirtualMediaId(trimmed);
  if (virtualId) {
    return memoryObjectUrlMap.get(virtualId) || null;
  }
  return null;
}

function notifyMediaCacheUpdated(id: string, url: string, cleared = false) {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent('cdc-media-cache-updated', { detail: { id, url, cleared } }));
  } catch {
    // ignore
  }
}

export async function saveMediaBlobOffline(entry: {
  id: string;
  url: string;
  blob: Blob;
  mimeType?: string;
  durationSec?: number;
}): Promise<string> {
  const cleanId = String(entry.id || '').trim();
  const cleanUrl = String(entry.url || '').trim();
  const effectiveMime = entry.mimeType || entry.blob.type || 'application/octet-stream';
  const objectUrl = registerMemoryBlobUrl(cleanId, cleanUrl, entry.blob, effectiveMime);

  try {
    const db = await openMediaBlobDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const record: CachedMediaRecord = {
        id: cleanId,
        url: cleanUrl,
        blob: entry.blob,
        mimeType: effectiveMime,
        fileSize: entry.blob.size,
        durationSec: entry.durationSec || 0,
        savedAt: new Date().toISOString(),
      };
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-fatal in restricted storage environments; in-memory blob URL still works for current session
  }

  notifyMediaCacheUpdated(cleanId, cleanUrl);
  return objectUrl;
}

export async function getOfflineBlobRecord(urlOrId: string): Promise<CachedMediaRecord | null> {
  const key = String(urlOrId || '').trim();
  if (!key) return null;
  try {
    const db = await openMediaBlobDb();
    return await new Promise<CachedMediaRecord | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const reqById = store.get(key);
      reqById.onsuccess = () => {
        if (reqById.result) {
          resolve(reqById.result as CachedMediaRecord);
          return;
        }
        if (store.indexNames.contains('url')) {
          const reqByUrl = store.index('url').get(key);
          reqByUrl.onsuccess = () => resolve((reqByUrl.result as CachedMediaRecord) || null);
          reqByUrl.onerror = () => resolve(null);
        } else {
          resolve(null);
        }
      };
      reqById.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function getOfflineBlobUrl(urlOrId?: string | null): Promise<string | null> {
  const key = String(urlOrId || '').trim();
  if (!key) return null;
  const mem = getCachedOfflineUrlSync(key);
  if (mem) return mem;

  const virtualId = extractVirtualMediaId(key);
  const rec = (await getOfflineBlobRecord(key)) || (virtualId ? await getOfflineBlobRecord(virtualId) : null);
  if (!rec || !(rec.blob instanceof Blob)) return null;
  return registerMemoryBlobUrl(rec.id, rec.url || key, rec.blob, rec.mimeType);
}

export async function resolveCloudOrOfflineMediaUrl(
  rawUrl?: string | null,
  assetId?: string | null
): Promise<string | null> {
  const cleanUrl = String(rawUrl || '').trim();
  const cleanId = String(assetId || '').trim();
  if (!cleanUrl && !cleanId) return null;

  const syncHit = getCachedOfflineUrlSync(cleanId) || getCachedOfflineUrlSync(cleanUrl);
  if (syncHit) return syncHit;

  const offlineHit =
    (cleanId ? await getOfflineBlobUrl(cleanId) : null) ||
    (cleanUrl ? await getOfflineBlobUrl(cleanUrl) : null);
  if (offlineHit) return offlineHit;

  if (cleanUrl.startsWith(CLOUD_CHUNKED_MEDIA_PREFIX)) {
    const targetId = extractVirtualMediaId(cleanUrl) || cleanId;
    if (!targetId) return null;

    let promise = inFlightCloudHydrations.get(targetId);
    if (!promise) {
      promise = (async () => {
        try {
          const mod = await import('./firebaseCloud');
          return await mod.fetchAndCacheCloudChunkedMediaUrl(targetId, cleanUrl);
        } catch {
          return null;
        } finally {
          inFlightCloudHydrations.delete(targetId);
        }
      })();
      inFlightCloudHydrations.set(targetId, promise);
    }
    return promise;
  }

  if (cleanUrl.startsWith(LOCAL_ONLY_MEDIA_PREFIX)) {
    return null;
  }

  const driveId = extractGoogleDriveFileId(cleanUrl);
  if (driveId) {
    const driveToken = getDriveAccessToken();
    if (driveToken) {
      const flightKey = `drive:${driveId}`;
      let promise = inFlightCloudHydrations.get(flightKey);
      if (!promise) {
        promise = (async () => {
          try {
            const res = await fetch(
              `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveId)}?alt=media`,
              { headers: { Authorization: `Bearer ${driveToken}` } }
            );
            if (!res.ok) return cleanUrl;
            const ct = String(res.headers.get('content-type') || '').toLowerCase();
            if (ct.startsWith('text/html')) return cleanUrl;
            const blob = await res.blob();
            return await saveMediaBlobOffline({
              id: cleanId || driveId,
              url: cleanUrl,
              blob,
              mimeType: blob.type || ct || 'video/mp4',
            });
          } catch {
            return cleanUrl;
          } finally {
            inFlightCloudHydrations.delete(flightKey);
          }
        })();
        inFlightCloudHydrations.set(flightKey, promise);
      }
      return promise;
    }
  }

  return cleanUrl || null;
}

export async function listOfflineMediaStatus(): Promise<{ ids: Set<string>; urls: Set<string> }> {
  const ids = new Set<string>(knownOfflineIds);
  const urls = new Set<string>(knownOfflineUrls);
  try {
    const db = await openMediaBlobDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve();
          return;
        }
        const val = cursor.value as CachedMediaRecord;
        if (val?.id) {
          ids.add(val.id);
          knownOfflineIds.add(val.id);
        }
        if (val?.url) {
          urls.add(val.url);
          knownOfflineUrls.add(val.url);
        }
        cursor.continue();
      };
      req.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
  return { ids, urls };
}

export interface OfflineMediaSummary {
  totalItems: number;
  totalBytes: number;
  ids: Set<string>;
  urls: Set<string>;
  bytesById: Map<string, number>;
  bytesByUrl: Map<string, number>;
}

export async function getOfflineMediaSummary(): Promise<OfflineMediaSummary> {
  const ids = new Set<string>(knownOfflineIds);
  const urls = new Set<string>(knownOfflineUrls);
  const bytesById = new Map<string, number>();
  const bytesByUrl = new Map<string, number>();
  let totalItems = 0;
  let totalBytes = 0;
  try {
    const db = await openMediaBlobDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve();
          return;
        }
        const val = cursor.value as CachedMediaRecord;
        const size = Math.max(0, Number(val?.fileSize || val?.blob?.size || 0));
        totalItems++;
        totalBytes += size;
        if (val?.id) {
          ids.add(val.id);
          knownOfflineIds.add(val.id);
          bytesById.set(val.id, size);
        }
        if (val?.url) {
          urls.add(val.url);
          knownOfflineUrls.add(val.url);
          bytesByUrl.set(val.url, size);
        }
        cursor.continue();
      };
      req.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
  return { totalItems, totalBytes, ids, urls, bytesById, bytesByUrl };
}

function createAbortError(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('Descarga cancelada.', 'AbortError');
  }
  const err = new Error('Descarga cancelada.');
  err.name = 'AbortError';
  return err;
}

export async function downloadAndCacheMediaOffline(
  id: string,
  url: string,
  onProgress?: (p: MediaTransferProgress) => void,
  options?: { signal?: AbortSignal; fetchUrl?: string }
): Promise<string> {
  if (options?.signal?.aborted) {
    throw createAbortError();
  }
  const cleanUrl = String(url || '').trim();
  const networkUrl = String(options?.fetchUrl || cleanUrl).trim();
  if (!cleanUrl) throw new Error('URL multimedia inválida.');

  const existing = (await getOfflineBlobUrl(id)) || (await getOfflineBlobUrl(cleanUrl));
  if (existing) return existing;

  if (cleanUrl.startsWith(CLOUD_CHUNKED_MEDIA_PREFIX)) {
    onProgress?.({ percent: 35, loadedBytes: 0, totalBytes: 0, phase: 'downloading' });
    const hydrated = await resolveCloudOrOfflineMediaUrl(cleanUrl, id);
    if (options?.signal?.aborted) {
      throw createAbortError();
    }
    if (!hydrated) {
      throw new Error('No se pudieron descargar los fragmentos multimedia desde Firestore.');
    }
    onProgress?.({ percent: 100, loadedBytes: 0, totalBytes: 0, phase: 'saving' });
    return hydrated;
  }

  const driveId = extractGoogleDriveFileId(cleanUrl);
  const driveToken = driveId ? getDriveAccessToken() : null;
  const effectiveFetchUrl =
    driveId && driveToken
      ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveId)}?alt=media`
      : networkUrl;
  const fetchHeaders: HeadersInit | undefined =
    driveId && driveToken ? { Authorization: `Bearer ${driveToken}` } : undefined;

  const res = await fetch(effectiveFetchUrl, {
    signal: options?.signal,
    headers: fetchHeaders,
  });
  if (!res.ok) {
    throw new Error(`No se pudo descargar la copia local (HTTP ${res.status}).`);
  }

  const totalBytes = Number(res.headers.get('content-length') || 0);
  const mimeType = res.headers.get('content-type') || 'application/octet-stream';
  if (mimeType.toLowerCase().startsWith('text/html')) {
    throw new Error(
      'El enlace devolvió una página web en lugar de un archivo multimedia directo. Usa una URL MP4/JPG directa o reimporta desde Google Drive.'
    );
  }

  let blob: Blob;
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let loadedBytes = 0;
    while (true) {
      if (options?.signal?.aborted) {
        await reader.cancel().catch(() => {});
        throw createAbortError();
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        loadedBytes += value.byteLength;
        onProgress?.({
          percent: totalBytes > 0 ? Math.min(99, Math.round((loadedBytes / totalBytes) * 100)) : 0,
          loadedBytes,
          totalBytes: totalBytes || loadedBytes,
          phase: 'downloading',
        });
      }
    }
    blob = new Blob(chunks as BlobPart[], { type: mimeType });
  } else {
    blob = await res.blob();
  }

  if (options?.signal?.aborted) {
    throw createAbortError();
  }

  onProgress?.({
    percent: 100,
    loadedBytes: blob.size,
    totalBytes: blob.size,
    phase: 'saving',
  });

  return saveMediaBlobOffline({
    id,
    url: cleanUrl,
    blob,
    mimeType: blob.type || mimeType,
  });
}

export async function deleteMediaBlobOffline(idOrUrl: string): Promise<void> {
  const key = String(idOrUrl || '').trim();
  if (!key) return;

  const rec = await getOfflineBlobRecord(key);
  const keysToClear = new Set<string>([key]);
  if (rec?.id) keysToClear.add(rec.id);
  if (rec?.url) keysToClear.add(rec.url);

  for (const k of keysToClear) {
    const objUrl = memoryObjectUrlMap.get(k);
    if (objUrl) {
      try {
        URL.revokeObjectURL(objUrl);
      } catch {
        // ignore
      }
      memoryObjectUrlMap.delete(k);
    }
    memoryObjectMimeMap.delete(k);
    knownOfflineIds.delete(k);
    knownOfflineUrls.delete(k);
  }

  try {
    const db = await openMediaBlobDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      if (rec?.id) {
        store.delete(rec.id);
      } else {
        store.delete(key);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

export async function clearAllMediaBlobsOffline(): Promise<void> {
  const revokedUrls = new Set<string>();
  for (const objUrl of memoryObjectUrlMap.values()) {
    if (!revokedUrls.has(objUrl)) {
      revokedUrls.add(objUrl);
      try {
        URL.revokeObjectURL(objUrl);
      } catch {
        // ignore
      }
    }
  }
  memoryObjectUrlMap.clear();
  memoryObjectMimeMap.clear();
  knownOfflineIds.clear();
  knownOfflineUrls.clear();

  try {
    const db = await openMediaBlobDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }

  notifyMediaCacheUpdated('', '', true);
}

export interface ResolvedOfflineMediaInfo {
  url: string;
  mimeType: string | null;
  loading: boolean;
  unavailable: boolean;
}

export function useResolvedOfflineMediaInfo(
  rawUrl?: string | null,
  assetId?: string | null,
  retryNonce = 0
): ResolvedOfflineMediaInfo {
  const cleanUrl = String(rawUrl || '').trim();
  const cleanId = String(assetId || '').trim();
  const virtual = isVirtualMediaUrl(cleanUrl);
  const [cacheVersion, setCacheVersion] = useState(0);

  const [info, setInfo] = useState<ResolvedOfflineMediaInfo>(() => {
    if (!cleanUrl && !cleanId) {
      return { url: '', mimeType: null, loading: false, unavailable: false };
    }
    const syncHit = getCachedOfflineUrlSync(cleanId) || getCachedOfflineUrlSync(cleanUrl);
    const syncMime = getCachedOfflineMimeSync(cleanId) || getCachedOfflineMimeSync(cleanUrl);
    if (syncHit) {
      return { url: syncHit, mimeType: syncMime, loading: false, unavailable: false };
    }
    if (virtual) {
      return { url: '', mimeType: syncMime, loading: true, unavailable: false };
    }
    return { url: cleanUrl, mimeType: syncMime, loading: false, unavailable: false };
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onUpdated = (ev: Event) => {
      const detail = (ev as CustomEvent<{ id?: string; url?: string; cleared?: boolean }>).detail;
      const vid = extractVirtualMediaId(cleanUrl);
      if (
        detail?.cleared ||
        (cleanId && detail?.id === cleanId) ||
        (vid && detail?.id === vid) ||
        (cleanUrl && detail?.url === cleanUrl)
      ) {
        setCacheVersion((v) => v + 1);
      }
    };
    window.addEventListener('cdc-media-cache-updated', onUpdated);
    return () => window.removeEventListener('cdc-media-cache-updated', onUpdated);
  }, [cleanUrl, cleanId]);

  useEffect(() => {
    if (!cleanUrl.startsWith(CLOUD_CHUNKED_MEDIA_PREFIX)) return;
    if (info.url) return;
    let firstAuthCheck = true;
    const unsubAuth = subscribeFirebaseAuthState((user) => {
      if (firstAuthCheck) {
        firstAuthCheck = false;
        if (!user) return;
      }
      if (user) {
        setCacheVersion((v) => v + 1);
      }
    });
    const onOnline = () => {
      setCacheVersion((v) => v + 1);
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('online', onOnline);
    }
    return () => {
      unsubAuth();
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onOnline);
      }
    };
  }, [cleanUrl, info.url, info.unavailable]);

  useEffect(() => {
    if (!cleanUrl && !cleanId) {
      setInfo({ url: '', mimeType: null, loading: false, unavailable: false });
      return;
    }

    const syncHit = getCachedOfflineUrlSync(cleanId) || getCachedOfflineUrlSync(cleanUrl);
    const syncMime = getCachedOfflineMimeSync(cleanId) || getCachedOfflineMimeSync(cleanUrl);
    if (syncHit) {
      setInfo({ url: syncHit, mimeType: syncMime, loading: false, unavailable: false });
      return;
    }

    setInfo({
      url: virtual ? '' : cleanUrl,
      mimeType: syncMime,
      loading: virtual,
      unavailable: false,
    });

    let cancelled = false;
    (async () => {
      const hit = await resolveCloudOrOfflineMediaUrl(cleanUrl, cleanId);
      const mime = getCachedOfflineMimeSync(cleanId) || getCachedOfflineMimeSync(cleanUrl);
      if (cancelled) return;
      if (hit) {
        setInfo({ url: hit, mimeType: mime, loading: false, unavailable: false });
      } else if (virtual) {
        setInfo({ url: '', mimeType: mime, loading: false, unavailable: true });
      } else {
        setInfo({ url: cleanUrl, mimeType: mime, loading: false, unavailable: !cleanUrl });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [cleanUrl, cleanId, virtual, retryNonce, cacheVersion]);

  return info;
}

export function useResolvedOfflineMediaUrl(rawUrl?: string | null, assetId?: string | null): string {
  return useResolvedOfflineMediaInfo(rawUrl, assetId).url;
}
