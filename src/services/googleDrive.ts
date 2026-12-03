import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, type Auth, type User } from 'firebase/auth';
import defaultFirebaseConfig from '../../firebase-applet-config.json';

const env = (import.meta as any).env || {};

const firebaseConfig = {
  projectId: String(env.VITE_FIREBASE_PROJECT_ID || defaultFirebaseConfig.projectId || '').trim(),
  appId: String(env.VITE_FIREBASE_APP_ID || defaultFirebaseConfig.appId || '').trim(),
  apiKey: String(env.VITE_FIREBASE_API_KEY || defaultFirebaseConfig.apiKey || '').trim(),
  authDomain: String(env.VITE_FIREBASE_AUTH_DOMAIN || defaultFirebaseConfig.authDomain || '').trim(),
  storageBucket: String(env.VITE_FIREBASE_STORAGE_BUCKET || defaultFirebaseConfig.storageBucket || '').trim(),
  messagingSenderId: String(
    env.VITE_FIREBASE_MESSAGING_SENDER_ID || defaultFirebaseConfig.messagingSenderId || ''
  ).trim(),
};

export function isGoogleDriveConfigured(): boolean {
  return Boolean(
    firebaseConfig.apiKey &&
      firebaseConfig.authDomain &&
      firebaseConfig.projectId &&
      firebaseConfig.appId
  );
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;

function getDriveAuthInstance(): Auth | null {
  if (!isGoogleDriveConfigured()) return null;
  if (cachedAuth) return cachedAuth;
  try {
    cachedApp = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
    cachedAuth = getAuth(cachedApp);
    return cachedAuth;
  } catch {
    return null;
  }
}

const provider = new GoogleAuthProvider();
provider.addScope('https://www.googleapis.com/auth/drive.readonly');
provider.addScope('https://www.googleapis.com/auth/drive.file');

let isSigningIn = false;
// Access token stored strictly in memory per security guidelines
let cachedAccessToken: string | null = null;

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  thumbnailLink?: string;
  webViewLink?: string;
}

export function initDriveAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) {
  const auth = getDriveAuthInstance();
  if (!auth) {
    cachedAccessToken = null;
    onAuthFailure?.();
    return () => {};
  }
  return onAuthStateChanged(auth, (user) => {
    if (user && cachedAccessToken) {
      onAuthSuccess?.(user, cachedAccessToken);
    } else if (!isSigningIn) {
      if (!user) cachedAccessToken = null;
      onAuthFailure?.();
    }
  });
}

export async function googleDriveSignIn(): Promise<{ user: User; accessToken: string }> {
  const auth = getDriveAuthInstance();
  if (!auth) {
    throw new Error(
      'Google Drive no está configurado. Define VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID y VITE_FIREBASE_APP_ID o verifica firebase-applet-config.json.'
    );
  }
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('No se recibió token de acceso de Google Drive.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export function getDriveAccessToken(): string | null {
  return cachedAccessToken;
}

export async function googleDriveSignOut(): Promise<void> {
  const auth = getDriveAuthInstance();
  if (auth) {
    await auth.signOut();
  }
  cachedAccessToken = null;
}

export async function listDriveFiles(query = ''): Promise<DriveFileItem[]> {
  if (!cachedAccessToken) throw new Error('Inicia sesión con Google Drive primero.');
  const qParts = ['trashed = false'];
  if (query.trim()) {
    const safeQ = query.trim().replace(/'/g, "\\'");
    qParts.push(`name contains '${safeQ}'`);
  }
  const params = new URLSearchParams({
    q: qParts.join(' and '),
    pageSize: '40',
    fields: 'files(id, name, mimeType, size, modifiedTime, thumbnailLink, webViewLink)',
    orderBy: 'modifiedTime desc',
  });
  const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    headers: { Authorization: `Bearer ${cachedAccessToken}` },
  });
  if (!res.ok) {
    if (res.status === 401) {
      cachedAccessToken = null;
      throw new Error('La sesión de Google Drive expiró. Vuelve a conectar tu cuenta.');
    }
    throw new Error(`Error de Google Drive (${res.status})`);
  }
  const data = await res.json();
  return data.files || [];
}

export async function deleteDriveFile(fileId: string): Promise<void> {
  if (!cachedAccessToken) throw new Error('Inicia sesión con Google Drive primero.');
  const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${cachedAccessToken}` },
  });
  if (!res.ok) throw new Error(`No se pudo eliminar el archivo (${res.status})`);
}
