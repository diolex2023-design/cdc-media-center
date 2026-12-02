import { initializeApp, getApps } from 'firebase/app';
import { getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, User } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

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
  await auth.signOut();
  cachedAccessToken = null;
}

export async function listDriveFiles(query = ''): Promise<DriveFileItem[]> {
  if (!cachedAccessToken) throw new Error('Inicia sesión con Google Drive primero.');
  const qParts = ["trashed = false"];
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
