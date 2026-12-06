import { isCloudFirestoreConfigured } from './firebaseClient';

// In-memory session token (never persisted to localStorage/sessionStorage for security)
let memoryToken: string | null = null;
let standaloneModeEnabled = false;
let cloudModeEnabled = false;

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
}

export function isCloudModeEnabled(): boolean {
  return cloudModeEnabled;
}

export function setCloudModeEnabled(enabled: boolean): void {
  cloudModeEnabled = enabled;
}

const API_BASE_URL = String((import.meta as any).env?.VITE_API_BASE_URL || '')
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
  if (trimmed.startsWith('/uploads/') || trimmed.startsWith('uploads/')) {
    return resolveApiUrl(trimmed.startsWith('/') ? trimmed : `/${trimmed}`);
  }
  return trimmed;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function runFallbackRequest<T>(url: string, options: RequestInit): Promise<T> {
  if (isCloudFirestoreConfigured()) {
    cloudModeEnabled = true;
    const mod = await import('./firebaseCloud');
    return mod.handleCloudApiRequest<T>(url, options);
  }
  standaloneModeEnabled = true;
  const mod = await import('./vercelStandalone');
  mod.setStandaloneBrowserMode(true);
  return mod.handleStandaloneApiRequest<T>(url, options);
}

export async function apiFetch<T = any>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  if (!(options.body instanceof FormData) && !headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }

  const isSameOriginApi = !API_BASE_URL && url.startsWith('/api/');
  if (isSameOriginApi && (cloudModeEnabled || standaloneModeEnabled)) {
    return runFallbackRequest<T>(url, { ...options, headers });
  }

  let res: Response;
  try {
    res = await fetch(resolveApiUrl(url), { ...options, headers });
  } catch (err) {
    if (isSameOriginApi) {
      return runFallbackRequest<T>(url, { ...options, headers });
    }
    throw err;
  }

  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (isSameOriginApi && (ct.includes('text/html') || (res.status === 404 && !ct.includes('application/json')))) {
    return runFallbackRequest<T>(url, { ...options, headers });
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
      'El servidor backend no está disponible en este dominio. Ejecuta el servidor Node.js (npm start) o configura VITE_API_BASE_URL.',
      503
    );
  }
  return (await res.text()) as unknown as T;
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
