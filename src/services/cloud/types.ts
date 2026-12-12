import type { User } from 'firebase/auth';
import { Timestamp, collection, doc, setDoc, serverTimestamp } from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import { ApiError } from '../api';
import { getFirebaseAuth, getFirestoreDb } from '../firebaseClient';

export interface CloudRouteContext {
  db: Firestore;
  currentUser: User;
  method: string;
  pathname: string;
  queryParams: URLSearchParams;
  jsonBody: Record<string, unknown>;
  options: RequestInit;
  invokeRoute?: <R = unknown>(url: string, options?: RequestInit) => Promise<R>;
}

export type CloudRouteResult<T> =
  | { handled: true; data: T }
  | { handled: false };

export function uuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128) || uuid();
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function tsToIso(val: unknown): string {
  if (!val) return nowIso();
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (val && typeof val === 'object' && typeof (val as { toDate?: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return nowIso();
}

export type FirestoreValue =
  | string
  | number
  | boolean
  | null
  | FirestoreValue[]
  | { [key: string]: FirestoreValue };

export function sanitizeForFirestore(value: unknown): FirestoreValue {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((v) => sanitizeForFirestore(v));
  }
  if (typeof value === 'object') {
    const out: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = sanitizeForFirestore(v);
      }
    }
    return out;
  }
  return null;
}

export function getDbOrThrow(): Firestore {
  const db = getFirestoreDb();
  if (!db) {
    throw new ApiError('Firebase Firestore no está configurado en este proyecto.', 503);
  }
  return db;
}

export function requireVerifiedUser(): User {
  const auth = getFirebaseAuth();
  const user = auth?.currentUser;
  if (!user) {
    throw new ApiError('Debes iniciar sesión con Google para continuar.', 401);
  }
  if (!user.emailVerified) {
    throw new ApiError('Tu cuenta de Google debe tener correo verificado.', 403);
  }
  return user;
}

export async function requireVerifiedUserAsync(): Promise<User> {
  const auth = getFirebaseAuth();
  if (auth && !auth.currentUser) {
    await new Promise<void>((resolve) => {
      let settled = false;
      const unsub = auth.onAuthStateChanged(() => {
        if (!settled) {
          settled = true;
          unsub();
          resolve();
        }
      });
      window.setTimeout(() => {
        if (!settled) {
          settled = true;
          unsub();
          resolve();
        }
      }, 1500);
    });
  }
  return requireVerifiedUser();
}

export async function appendAuditLog(
  user: User,
  action: string,
  entityType: string,
  entityId = '',
  details: Record<string, unknown> = {}
): Promise<void> {
  const db = getFirestoreDb();
  if (!db) return;
  try {
    const id = `audit_${Date.now()}_${uuid().slice(0, 8)}`;
    await setDoc(doc(collection(db, 'auditLogs'), id), {
      userId: user.uid,
      actorName: String(user.displayName || user.email || 'Operador').slice(0, 120),
      action: action.slice(0, 80),
      entityType: entityType.slice(0, 60),
      entityId: safeId(entityId || 'none'),
      details: sanitizeForFirestore(details),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking audit logging
  }
}
