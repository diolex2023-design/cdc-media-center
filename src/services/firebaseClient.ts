import { getApp, getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore, type Firestore } from 'firebase/firestore';
import { getStorage, type FirebaseStorage } from 'firebase/storage';
import defaultFirebaseConfig from '../../firebase-applet-config.json';

const env = (import.meta as any).env || {};

const envProjectId = String(env.VITE_FIREBASE_PROJECT_ID || '').trim();
const defaultProjectId = String(defaultFirebaseConfig.projectId || '').trim();
const isCustomProjectOverride = Boolean(envProjectId && defaultProjectId && envProjectId !== defaultProjectId);

export const firebaseRuntimeConfig = {
  projectId: envProjectId || defaultProjectId,
  appId: String(env.VITE_FIREBASE_APP_ID || defaultFirebaseConfig.appId || '').trim(),
  apiKey: String(env.VITE_FIREBASE_API_KEY || defaultFirebaseConfig.apiKey || '').trim(),
  authDomain: String(env.VITE_FIREBASE_AUTH_DOMAIN || defaultFirebaseConfig.authDomain || '').trim(),
  firestoreDatabaseId: String(
    env.VITE_FIREBASE_DATABASE_ID ||
      (isCustomProjectOverride ? '' : (defaultFirebaseConfig as any).firestoreDatabaseId || '')
  ).trim(),
  storageBucket: String(env.VITE_FIREBASE_STORAGE_BUCKET || defaultFirebaseConfig.storageBucket || '').trim(),
  messagingSenderId: String(
    env.VITE_FIREBASE_MESSAGING_SENDER_ID || defaultFirebaseConfig.messagingSenderId || ''
  ).trim(),
};

export const FIREBASE_STORAGE_RULES_TEMPLATE = `rules_version = '2';
service firebase.storage {
  match /b/{bucket}/o {
    match /{allPaths=**} {
      allow read, write: if false;
    }

    match /media/{userId}/{mediaType}/{fileName} {
      allow read: if request.auth != null && request.auth.token.email_verified == true;

      allow create, update: if request.auth != null
        && request.auth.token.email_verified == true
        && request.auth.uid == userId
        && mediaType in ['image', 'video', 'audio']
        && fileName.size() <= 180
        && (
          (mediaType == 'image' && request.resource.size <= 25 * 1024 * 1024 && request.resource.contentType.matches('image/.*')) ||
          (mediaType == 'audio' && request.resource.size <= 120 * 1024 * 1024 && request.resource.contentType.matches('audio/.*')) ||
          (mediaType == 'video' && request.resource.size <= 300 * 1024 * 1024 && request.resource.contentType.matches('video/.*'))
        );

      allow delete: if request.auth != null
        && request.auth.token.email_verified == true
        && (request.auth.uid == userId || request.auth.token.email == 'diolex2023@gmail.com');
    }
  }
}`;

export function getDataModePreference(): 'auto' | 'firebase' | 'server' {
  const raw = String(env.VITE_DATA_MODE || 'auto')
    .trim()
    .toLowerCase();
  if (raw === 'firebase' || raw === 'cloud') return 'firebase';
  if (raw === 'server' || raw === 'sqlite') return 'server';
  return 'auto';
}

export function isFirebaseAuthConfigured(): boolean {
  return Boolean(
    firebaseRuntimeConfig.apiKey &&
      firebaseRuntimeConfig.authDomain &&
      firebaseRuntimeConfig.projectId &&
      firebaseRuntimeConfig.appId
  );
}

export function isCloudFirestoreConfigured(): boolean {
  return isFirebaseAuthConfigured();
}

export function isFirebaseStorageConfigured(): boolean {
  return isFirebaseAuthConfigured() && Boolean(firebaseRuntimeConfig.storageBucket);
}

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let cachedDb: Firestore | null = null;
let cachedStorage: FirebaseStorage | null = null;
let connectionTested = false;

export function getFirebaseApp(): FirebaseApp | null {
  if (!isFirebaseAuthConfigured()) return null;
  if (cachedApp) return cachedApp;
  cachedApp = getApps().length > 0 ? getApp() : initializeApp(firebaseRuntimeConfig);
  return cachedApp;
}

export function getFirebaseAuth(): Auth | null {
  const app = getFirebaseApp();
  if (!app) return null;
  if (!cachedAuth) {
    cachedAuth = getAuth(app);
  }
  return cachedAuth;
}

export function getFirestoreDb(): Firestore | null {
  if (!isCloudFirestoreConfigured()) return null;
  const app = getFirebaseApp();
  if (!app) return null;
  if (!cachedDb) {
    // CRITICAL: Pass configured firestoreDatabaseId so named Enterprise database resolves accurately
    cachedDb = firebaseRuntimeConfig.firestoreDatabaseId
      ? getFirestore(app, firebaseRuntimeConfig.firestoreDatabaseId)
      : getFirestore(app);
  }
  return cachedDb;
}

export function getFirebaseStorage(): FirebaseStorage | null {
  if (!isFirebaseStorageConfigured()) return null;
  const app = getFirebaseApp();
  if (!app) return null;
  if (!cachedStorage) {
    const bucket = firebaseRuntimeConfig.storageBucket;
    const bucketUrl = bucket.startsWith('gs://') ? bucket : `gs://${bucket}`;
    cachedStorage = getStorage(app, bucketUrl);
  }
  return cachedStorage;
}

export async function testFirestoreConnection(): Promise<boolean> {
  if (connectionTested) return true;
  const db = getFirestoreDb();
  if (!db) return false;
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    return true;
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const auth = getFirebaseAuth();
  const currentUser = auth?.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email,
      emailVerified: currentUser?.emailVerified,
      isAnonymous: currentUser?.isAnonymous,
      tenantId: currentUser?.tenantId,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function signInWithGoogleFirebase(): Promise<User> {
  const auth = getFirebaseAuth();
  if (!auth) {
    throw new Error('Firebase Auth no está configurado en este despliegue.');
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  try {
    const result = await signInWithPopup(auth, provider);
    return result.user;
  } catch (err: any) {
    const code = String(err?.code || err?.message || '');
    const currentHost = typeof window !== 'undefined' ? window.location.hostname : '';
    if (code.includes('auth/unauthorized-domain')) {
      throw new Error(
        `Dominio no autorizado en Firebase (${currentHost || 'este dominio'}). Agrégalo en Firebase Console → Authentication → Settings → Authorized domains (proyecto: ${firebaseRuntimeConfig.projectId}).`
      );
    }
    if (code.includes('auth/popup-blocked')) {
      throw new Error(
        'El navegador bloqueó la ventana emergente de Google. Permite las ventanas emergentes para este sitio e inténtalo de nuevo.'
      );
    }
    if (code.includes('auth/popup-closed-by-user') || code.includes('auth/cancelled-popup-request')) {
      throw new Error('Se cerró la ventana de inicio de sesión antes de completar el acceso.');
    }
    throw err;
  }
}

export async function signOutFirebase(): Promise<void> {
  const auth = getFirebaseAuth();
  if (auth) {
    await signOut(auth);
  }
}

export function subscribeFirebaseAuthState(cb: (user: User | null) => void): () => void {
  const auth = getFirebaseAuth();
  if (!auth) {
    cb(null);
    return () => {};
  }
  return onAuthStateChanged(auth, cb);
}
