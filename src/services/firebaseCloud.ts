import { doc, getDoc } from 'firebase/firestore';
import type { UiTheme } from '../../shared/types';
import { ApiError } from './api';
import { handleCloudAdminRoute } from './cloud/adminRoutes';
import {
  restoreCloudSessionIfSignedIn,
  signInCloudWithDevPin,
  signInCloudWithGoogle,
  signOutCloud,
  syncFirebaseUserToSession,
} from './cloud/authBootstrap';
import {
  fetchCloudBibleBookForCache,
  getCloudBibleVersionsStatus,
  handleCloudBibleCrudRoute,
  handleCloudPublicBibleRoute,
  hydrateBibleVersionFromCloudOnce,
  syncAllBiblesToCloud,
  syncFullBibleVersionToCloud,
  type CloudBibleSyncProgress,
  type CloudBibleVersionStatus,
} from './cloud/bibles';
import { handleCloudContentRoute } from './cloud/contentRoutes';
import {
  dispatchCloudLiveEvent,
  getLatestCloudLiveState,
  hydrateLiveBroadcastDoc,
  subscribeCloudLive,
} from './cloud/liveBroadcast';
import {
  fetchAndCacheCloudChunkedMediaUrl,
  isCloudStorageBucketUnavailable,
  uploadCloudMediaWithProgress,
} from './cloud/mediaStorage';
import {
  appendAuditLog,
  getDbOrThrow,
  nowIso,
  requireVerifiedUser,
  requireVerifiedUserAsync,
  type CloudRouteContext,
} from './cloud/types';

export {
  dispatchCloudLiveEvent,
  fetchAndCacheCloudChunkedMediaUrl,
  fetchCloudBibleBookForCache,
  getCloudBibleVersionsStatus,
  hydrateBibleVersionFromCloudOnce,
  isCloudStorageBucketUnavailable,
  restoreCloudSessionIfSignedIn,
  signInCloudWithDevPin,
  signInCloudWithGoogle,
  signOutCloud,
  subscribeCloudLive,
  syncAllBiblesToCloud,
  syncFirebaseUserToSession,
  syncFullBibleVersionToCloud,
  uploadCloudMediaWithProgress,
  type CloudBibleSyncProgress,
  type CloudBibleVersionStatus,
};

export async function handleCloudApiRequest<T = unknown>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const db = getDbOrThrow();
  const method = (options.method || 'GET').toUpperCase();
  const parsedUrl = new URL(url, 'http://localhost');
  const pathname = parsedUrl.pathname;
  const queryParams = parsedUrl.searchParams;

  let jsonBody: Record<string, unknown> = {};
  if (options.body && typeof options.body === 'string') {
    try {
      const parsed = JSON.parse(options.body);
      if (parsed && typeof parsed === 'object') {
        jsonBody = parsed as Record<string, unknown>;
      }
    } catch {
      jsonBody = {};
    }
  }

  // ---- HEALTH & PUBLIC BOOTSTRAP ----
  if (pathname === '/api/health') {
    return { ok: true, mode: 'firebase-cloud', time: nowIso() } as unknown as T;
  }

  if (pathname === '/api/auth/bootstrap-status') {
    let churchName = 'Casa de Campeones';
    let uiTheme: UiTheme = 'original';
    try {
      const snap = await getDoc(doc(db, 'settings', 'public_bootstrap'));
      if (snap.exists()) {
        churchName = String(snap.data()?.value || churchName);
      }
    } catch {
      // ignore if offline or uninitialized
    }

    const currentUser = await restoreCloudSessionIfSignedIn();
    if (currentUser) {
      try {
        const themeSnap = await getDoc(doc(db, 'settings', 'ui_theme'));
        const t = themeSnap.data()?.value;
        if (t === 'minimalist' || t === 'colorful' || t === 'original') uiTheme = t;
      } catch {
        // ignore
      }
    }

    return {
      needsBootstrap: false,
      hasEnvPasscode: false,
      churchName,
      uiTheme,
      cloudMode: true,
      authProvider: 'google',
      currentUser,
    } as unknown as T;
  }

  if (pathname === '/api/auth/google' && method === 'POST') {
    const res = await signInCloudWithGoogle();
    await appendAuditLog(requireVerifiedUser(), 'LOGIN', 'Users', res.user.id, { provider: 'google' });
    return res as unknown as T;
  }

  if (pathname === '/api/auth/dev-pin' && method === 'POST') {
    const pin = String(jsonBody.pin || '').trim();
    const res = await signInCloudWithDevPin(pin);
    return res as unknown as T;
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    await signOutCloud();
    return { ok: true } as unknown as T;
  }

  if (pathname === '/api/live/state') {
    try {
      const snap = await getDoc(doc(db, 'liveBroadcast', 'current'));
      if (snap.exists()) {
        return hydrateLiveBroadcastDoc(snap.data()) as unknown as T;
      }
    } catch {
      // fall through
    }
    return getLatestCloudLiveState() as unknown as T;
  }

  // ---- BIBLES & YOUTUBE SERVERLESS ----
  const publicBibleRes = await handleCloudPublicBibleRoute<T>(pathname, queryParams);
  if (publicBibleRes.handled) return publicBibleRes.data;

  if (pathname === '/api/media/youtube/search') {
    const q = queryParams.get('q') || '';
    const res = await fetch(`/api/media/youtube/search?q=${encodeURIComponent(q)}`);
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new ApiError(errData.error || 'No se pudo buscar en YouTube.', res.status);
    }
    return (await res.json()) as T;
  }

  // ---- AUTHENTICATED CHURCH OPERATIONS ----
  const currentUser = await requireVerifiedUserAsync();

  if (pathname === '/api/auth/me') {
    const userInfo = await syncFirebaseUserToSession(currentUser);
    return { user: userInfo } as unknown as T;
  }

  const ctx: CloudRouteContext = {
    db,
    currentUser,
    method,
    pathname,
    queryParams,
    jsonBody,
    options,
    invokeRoute: handleCloudApiRequest,
  };

  const contentRes = await handleCloudContentRoute<T>(ctx);
  if (contentRes.handled) return contentRes.data;

  const bibleCrudRes = await handleCloudBibleCrudRoute<T>(ctx);
  if (bibleCrudRes.handled) return bibleCrudRes.data;

  const adminRes = await handleCloudAdminRoute<T>(ctx);
  if (adminRes.handled) return adminRes.data;

  throw new ApiError(`Ruta no soportada en modo nube: ${pathname}`, 404);
}
