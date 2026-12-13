import { isSafeBase64MediaDataUri } from '../../shared/mediaSanitizers';
import { getDataModePreference, isCloudFirestoreConfigured } from './firebaseClient';
import {
  extractMediaDurationSec,
  getCachedOfflineUrlSync,
  saveMediaBlobOffline,
  type MediaTransferProgress,
} from './mediaOfflineCache';

export type RuntimeDataMode = 'server' | 'cloud' | 'standalone';

// In-memory session token (never persisted to localStorage/sessionStorage for security)
let memoryToken: string | null = null;
let standaloneModeEnabled = false;
let cloudModeEnabled = false;
let resolvedDataMode: RuntimeDataMode | null = null;
let modeProbePromise: Promise<RuntimeDataMode> | null = null;

export function setAuthToken(token: string | null) {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export function isStandaloneModeEnabled(): boolean {
  return standaloneModeEnabled;
}

export function setStandaloneModeEnabled(enabled: boolean): void {
  standaloneModeEnabled = enabled;
  if (enabled) {
    cloudModeEnabled = false;
    resolvedDataMode = 'standalone';
  }
}

export function isCloudModeEnabled(): boolean {
  return cloudModeEnabled;
}

export function setCloudModeEnabled(enabled: boolean): void {
  cloudModeEnabled = enabled;
  if (enabled) {
    standaloneModeEnabled = false;
    resolvedDataMode = 'cloud';
  }
}

export function getActiveDataMode(): RuntimeDataMode {
  if (resolvedDataMode) return resolvedDataMode;
  if (cloudModeEnabled) return 'cloud';
  if (standaloneModeEnabled) return 'standalone';
  return 'server';
}

const API_BASE_URL = String((import.meta as ImportMeta & { env?: Record<string, unknown> }).env?.VITE_API_BASE_URL || '')
  .trim()
  .replace(/\/+$/, '');

export function getApiBaseUrl(): string {
  return API_BASE_URL;
}

export function isBackendConfigured(): boolean {
  return Boolean(API_BASE_URL);
}

export function resolveApiUrl(url: string): string {
  if (!API_BASE_URL) return url;
  if (/^https?:\/\//i.test(url)) return url;
  return `${API_BASE_URL}${url.startsWith('/') ? url : `/${url}`}`;
}

export function resolveAssetUrl(url?: string | null): string {
  if (!url) return '';
  const trimmed = String(url).trim();
  if (!trimmed) return '';
  const offlineBlobUrl = getCachedOfflineUrlSync(trimmed);
  if (offlineBlobUrl) {
    return offlineBlobUrl;
  }
  if (trimmed.startsWith('/uploads/') || trimmed.startsWith('uploads/')) {
    return resolveApiUrl(trimmed.startsWith('/') ? trimmed : `/${trimmed}`);
  }
  if (/^\/[^/]/.test(trimmed)) {
    return trimmed;
  }
  if (/^https?:\/\//i.test(trimmed) || /^blob:/i.test(trimmed)) {
    return trimmed;
  }
  if (isSafeBase64MediaDataUri(trimmed)) {
    return trimmed;
  }
  return '';
}

export class ApiError extends Error {
  status: number;
  code?: string;
  storageSetupRequired?: boolean;
  constructor(
    message: string,
    status: number,
    extras?: { code?: string; storageSetupRequired?: boolean }
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = extras?.code;
    this.storageSetupRequired = extras?.storageSetupRequired;
  }
}

async function runCloudOrStandalone<T>(mode: 'cloud' | 'standalone', url: string, options: RequestInit): Promise<T> {
  if (mode === 'cloud' && isCloudFirestoreConfigured()) {
    setCloudModeEnabled(true);
    const mod = await import('./firebaseCloud');
    return mod.handleCloudApiRequest<T>(url, options);
  }
  setStandaloneModeEnabled(true);
  const mod = await import('./vercelStandalone');
  mod.setStandaloneBrowserMode(true);
  return mod.handleStandaloneApiRequest<T>(url, options);
}

async function probeNodeBackendHealth(): Promise<boolean> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutId =
    controller && typeof window !== 'undefined'
      ? window.setTimeout(() => controller.abort(), 2500)
      : null;

  try {
    const res = await fetch(resolveApiUrl('/api/health'), {
      cache: 'no-store',
      signal: controller?.signal,
    });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!res.ok || !ct.includes('application/json')) {
      return false;
    }
    const payload = await res.json().catch(() => null);
    if (!payload || payload.ok !== true) {
      return false;
    }
    // Vercel serverless /api/health returns runtime: 'vercel-serverless' (no SQLite/WebSocket server)
    if (payload.runtime === 'vercel-serverless') {
      return false;
    }
    return true;
  } catch {
    return false;
  } finally {
    if (timeoutId !== null) window.clearTimeout(timeoutId);
  }
}

export async function resolveRuntimeDataMode(): Promise<RuntimeDataMode> {
  if (resolvedDataMode) return resolvedDataMode;
  if (cloudModeEnabled) {
    resolvedDataMode = 'cloud';
    return 'cloud';
  }
  if (standaloneModeEnabled) {
    resolvedDataMode = 'standalone';
    return 'standalone';
  }

  const pref = getDataModePreference();
  if (pref === 'firebase' && isCloudFirestoreConfigured()) {
    setCloudModeEnabled(true);
    return 'cloud';
  }
  if (pref === 'server') {
    resolvedDataMode = 'server';
    return 'server';
  }

  if (!modeProbePromise) {
    modeProbePromise = (async (): Promise<RuntimeDataMode> => {
      const hasNodeServer = await probeNodeBackendHealth();
      if (hasNodeServer) {
        resolvedDataMode = 'server';
        return 'server';
      }
      if (isCloudFirestoreConfigured()) {
        setCloudModeEnabled(true);
        return 'cloud';
      }
      setStandaloneModeEnabled(true);
      return 'standalone';
    })().finally(() => {
      modeProbePromise = null;
    });
  }

  return modeProbePromise;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function apiFetch<T = any>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }

  const isAppApiCall = url.startsWith('/api/');
  if (isAppApiCall) {
    const mode = await resolveRuntimeDataMode();
    if (mode === 'cloud' || mode === 'standalone') {
      return runCloudOrStandalone<T>(mode, url, { ...options, headers });
    }
  }

  let res: Response;
  try {
    res = await fetch(resolveApiUrl(url), { ...options, headers });
  } catch (err) {
    if (isAppApiCall && getDataModePreference() !== 'server') {
      const fallbackMode: 'cloud' | 'standalone' = isCloudFirestoreConfigured() ? 'cloud' : 'standalone';
      return runCloudOrStandalone<T>(fallbackMode, url, { ...options, headers });
    }
    throw err;
  }

  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (
    isAppApiCall &&
    getDataModePreference() !== 'server' &&
    (ct.includes('text/html') || (res.status === 404 && !ct.includes('application/json')))
  ) {
    const fallbackMode: 'cloud' | 'standalone' = isCloudFirestoreConfigured() ? 'cloud' : 'standalone';
    return runCloudOrStandalone<T>(fallbackMode, url, { ...options, headers });
  }

  if (!res.ok) {
    let errMsg = `Error ${res.status}`;
    try {
      const data = await res.json();
      if (data?.error) errMsg = data.error;
    } catch {
      // ignore json parse failure
    }
    throw new ApiError(errMsg, res.status);
  }

  if (ct.includes('application/json')) {
    return res.json();
  }
  if (ct.includes('text/html') && /\/api\//i.test(url)) {
    throw new ApiError(
      'El servidor backend no está disponible en este dominio. Ejecuta el servidor Node.js (npm start) o configura Firebase.',
      503
    );
  }
  return (await res.text()) as unknown as T;
}

export interface UploadedMediaResponse {
  id?: string;
  url?: string;
  title?: string;
  media_type?: 'image' | 'video' | 'audio';
  duration_sec?: number;
  error?: string;
  [key: string]: unknown;
}

export async function uploadMediaWithProgress(
  formData: FormData,
  onProgress?: (progress: MediaTransferProgress) => void
): Promise<UploadedMediaResponse> {
  const file = formData.get('file') as File | null;
  if (!file) {
    throw new ApiError('No se recibió ningún archivo para subir.', 400);
  }

  onProgress?.({
    percent: 2,
    loadedBytes: 0,
    totalBytes: file.size,
    phase: 'preparing',
  });

  const mode = await resolveRuntimeDataMode();
  if (mode === 'cloud' && isCloudFirestoreConfigured()) {
    setCloudModeEnabled(true);
    const mod = await import('./firebaseCloud');
    return (await mod.uploadCloudMediaWithProgress(formData, onProgress)) as UploadedMediaResponse;
  }

  if (mode === 'standalone') {
    const rawMime = String(file.type || '').split(';')[0].trim().toLowerCase();
    const ext = String(file.name || '').split('.').pop()?.toLowerCase() || '';
    const inferredVideo = /^(mp4|webm|mov|m4v|ogv|ogg|mkv)$/.test(ext);
    const inferredAudio = /^(mp3|wav|aac|m4a|flac)$/.test(ext);
    const mediaType: 'image' | 'video' | 'audio' =
      rawMime.startsWith('video/') || (!rawMime.startsWith('image/') && !rawMime.startsWith('audio/') && inferredVideo)
        ? 'video'
        : rawMime.startsWith('audio/') || (!rawMime.startsWith('image/') && inferredAudio)
        ? 'audio'
        : 'image';
    const effectiveMime =
      rawMime ||
      (mediaType === 'video'
        ? ext === 'webm'
          ? 'video/webm'
          : ext === 'mov'
          ? 'video/quicktime'
          : ext === 'mkv'
          ? 'video/x-matroska'
          : ext === 'ogv' || ext === 'ogg'
          ? 'video/ogg'
          : 'video/mp4'
        : mediaType === 'audio'
        ? 'audio/mpeg'
        : 'image/png');
    const durationSec = await extractMediaDurationSec(file, mediaType);
    if (durationSec > 0 && !formData.get('durationSec')) {
      formData.append('durationSec', String(durationSec));
    }
    onProgress?.({
      percent: 55,
      loadedBytes: Math.round(file.size * 0.55),
      totalBytes: file.size,
      phase: 'saving',
    });
    const created = await runCloudOrStandalone<UploadedMediaResponse>('standalone', '/api/media/upload', {
      method: 'POST',
      body: formData,
    });
    if (created?.id) {
      await saveMediaBlobOffline({
        id: created.id,
        url: created.url || '',
        blob: file,
        mimeType: created.mime_type ? String(created.mime_type) : effectiveMime,
        durationSec,
      });
    }
    onProgress?.({
      percent: 100,
      loadedBytes: file.size,
      totalBytes: file.size,
      phase: 'saving',
    });
    return created;
  }

  // Express Server upload via XMLHttpRequest to expose real upload progress
  const uploaded = await new Promise<UploadedMediaResponse>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', resolveApiUrl('/api/media/upload'));
    if (memoryToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${memoryToken}`);
    }
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) {
        const pct = Math.max(5, Math.min(96, Math.round((ev.loaded / Math.max(1, ev.total)) * 96)));
        onProgress?.({
          percent: pct,
          loadedBytes: ev.loaded,
          totalBytes: ev.total,
          phase: 'uploading',
        });
      }
    };
    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(data);
        } else {
          reject(new ApiError(data?.error || `Error ${xhr.status}`, xhr.status));
        }
      } catch {
        reject(new ApiError(`Error ${xhr.status} al subir archivo`, xhr.status || 500));
      }
    };
    xhr.onerror = () => reject(new ApiError('Error de red al subir el archivo.', 0));
    xhr.send(formData);
  });

  if (uploaded?.id && uploaded?.url) {
    const resolved = resolveAssetUrl(uploaded.url);
    await saveMediaBlobOffline({
      id: uploaded.id,
      url: uploaded.url,
      blob: file,
      mimeType: file.type,
    });
    if (resolved && resolved !== uploaded.url) {
      await saveMediaBlobOffline({
        id: `${uploaded.id}_abs`,
        url: resolved,
        blob: file,
        mimeType: file.type,
      });
    }
  }
  onProgress?.({
    percent: 100,
    loadedBytes: file.size,
    totalBytes: file.size,
    phase: 'saving',
  });
  return uploaded;
}

// IndexedDB Offline Cache for Local-First resilience
const IDB_NAME = 'cdc_media_offline_db';
const IDB_STORE = 'snapshots';

function openOfflineDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveOfflineSnapshot(key: string, value: unknown): Promise<void> {
  try {
    const db = await openOfflineDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put({ value, savedAt: new Date().toISOString() }, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Non-fatal in private browsing
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function loadOfflineSnapshot<T = any>(key: string): Promise<T | null> {
  try {
    const db = await openOfflineDB();
    return await new Promise<T | null>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve(req.result?.value ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export interface OfflineSnapshotMeta {
  key: string;
  savedAt: string;
  itemCount: number;
}

export async function listOfflineSnapshotsMeta(): Promise<Record<string, OfflineSnapshotMeta>> {
  const result: Record<string, OfflineSnapshotMeta> = {};
  try {
    const db = await openOfflineDB();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve();
          return;
        }
        const key = String(cursor.key);
        const record = cursor.value as { value?: unknown; savedAt?: string } | undefined;
        const val = record?.value;
        let itemCount = 0;
        if (Array.isArray(val)) {
          itemCount = val.length;
        } else if (val && typeof val === 'object') {
          const obj = val as Record<string, unknown>;
          if (Array.isArray(obj.versions)) itemCount = obj.versions.length;
          else if (Array.isArray(obj.playlists)) itemCount = obj.playlists.length;
          else itemCount = Object.keys(obj).length;
        } else if (val) {
          itemCount = 1;
        }
        result[key] = {
          key,
          savedAt: typeof record?.savedAt === 'string' ? record.savedAt : '',
          itemCount,
        };
        cursor.continue();
      };
      req.onerror = () => resolve();
    });
  } catch {
    // ignore in restricted environments
  }
  return result;
}

export async function clearAllOfflineSnapshots(preserveKeys: string[] = []): Promise<void> {
  const keep = new Set(preserveKeys);
  try {
    const db = await openOfflineDB();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      if (keep.size === 0) {
        store.clear();
      } else {
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) return;
          if (!keep.has(String(cursor.key))) {
            cursor.delete();
          }
          cursor.continue();
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}
