import { onAuthStateChanged, type Auth, type User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getDownloadURL, ref as storageRef, uploadBytesResumable } from 'firebase/storage';
import type { AppModule } from '../../../shared/types';
import { ApiError } from '../api';
import {
  OperationType,
  firebaseRuntimeConfig,
  getFirebaseAuth,
  getFirebaseStorage,
  getFirestoreDb,
  handleFirestoreError,
} from '../firebaseClient';
import {
  CLOUD_CHUNKED_MEDIA_PREFIX,
  LOCAL_ONLY_MEDIA_PREFIX,
  extractMediaDurationSec,
  saveMediaBlobOffline,
  type MediaTransferProgress,
} from '../mediaOfflineCache';
import { assertCloudPermission, ensureCloudSessionUser, hasCloudPermission } from './authBootstrap';
import { appendAuditLog, getDbOrThrow, safeId, uuid } from './types';

export const CLOUD_ALLOWED_MEDIA_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/avif',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/aac',
  'audio/mp4',
  'audio/x-m4a',
  'audio/ogg',
  'audio/flac',
  'audio/webm',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
  'video/x-matroska',
  'video/x-m4v',
]);

function normalizeCloudMediaMime(rawMime: string, fileName: string): string {
  const base = String(rawMime || '').split(';')[0].trim().toLowerCase();
  const aliases: Record<string, string> = {
    'video/x-mp4': 'video/mp4',
    'application/mp4': 'video/mp4',
    'video/x-quicktime': 'video/quicktime',
    'audio/x-mpeg': 'audio/mpeg',
  };
  const mapped = aliases[base] || base;
  if (mapped && CLOUD_ALLOWED_MEDIA_MIME.has(mapped)) {
    return mapped;
  }
  return inferMimeFromFileName(fileName);
}

function inferMimeFromFileName(name: string): string {
  const ext = String(name || '').split('.').pop()?.toLowerCase() || '';
  const map: Record<string, string> = {
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    bmp: 'image/bmp',
    avif: 'image/avif',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    aac: 'audio/aac',
    m4a: 'audio/mp4',
    ogg: 'audio/ogg',
    flac: 'audio/flac',
    mp4: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
    m4v: 'video/x-m4v',
    mkv: 'video/x-matroska',
    ogv: 'video/ogg',
  };
  return map[ext] || '';
}

function fileExtensionForMime(fileName: string, mime: string): string {
  const fromName = String(fileName || '').split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '') || '';
  if (fromName && fromName.length <= 6) return fromName;
  if (mime.includes('png')) return 'png';
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'jpg';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('gif')) return 'gif';
  if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3';
  if (mime.includes('wav')) return 'wav';
  if (mime.includes('aac')) return 'aac';
  if (mime.includes('m4a')) return 'm4a';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('flac')) return 'flac';
  if (mime.includes('webm')) return 'webm';
  if (mime.includes('quicktime')) return 'mov';
  if (mime.includes('mp4')) return 'mp4';
  return 'bin';
}

function hasUnsafeExecutableOrHtmlSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 2) return false;
  if (bytes[0] === 0x4d && bytes[1] === 0x5a) return true;
  if (bytes.length >= 4 && bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) return true;
  const ascii = String.fromCharCode(...Array.from(bytes.slice(0, 32))).trimStart().toLowerCase();
  if (ascii.startsWith('<script') || ascii.startsWith('<!doctype') || ascii.startsWith('<html') || ascii.startsWith('<?php')) {
    return true;
  }
  return false;
}

function fileBytesMatchCloudMedia(bytes: Uint8Array, mime: string): boolean {
  if (bytes.length < 4 || hasUnsafeExecutableOrHtmlSignature(bytes)) return false;
  if (mime === 'image/png') return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  if (mime === 'image/jpeg' || mime === 'image/jpg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === 'image/gif') return bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38;
  if (mime === 'image/bmp') return bytes[0] === 0x42 && bytes[1] === 0x4d;
  if (mime === 'image/webp') {
    return (
      bytes.length >= 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    );
  }
  if (mime.startsWith('image/')) {
    return bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70;
  }
  if (mime === 'audio/mpeg' || mime === 'audio/mp3') {
    if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return true;
    for (let i = 0; i + 1 < bytes.length; i++) {
      if (bytes[i] === 0xff && (bytes[i + 1] & 0xe0) === 0xe0) return true;
    }
    return true;
  }
  if (mime.includes('wav') || mime === 'audio/wave') {
    return bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46;
  }
  if (mime === 'audio/ogg' || mime === 'video/ogg') {
    return bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53;
  }
  if (mime === 'audio/flac') {
    return bytes[0] === 0x66 && bytes[1] === 0x4c && bytes[2] === 0x61 && bytes[3] === 0x43;
  }
  if (mime === 'video/webm' || mime === 'audio/webm' || mime === 'video/x-matroska') {
    return bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  }
  if (mime === 'video/mp4' || mime === 'video/quicktime' || mime === 'video/x-m4v' || mime === 'audio/mp4' || mime === 'audio/x-m4a') {
    if (bytes.length < 8) return false;
    const atom = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
    if (atom === 'ftyp' || atom === 'moov' || atom === 'mdat' || atom === 'wide' || atom === 'free' || atom === 'skip' || atom === 'pnot' || atom === 'uuid') {
      return true;
    }
    const headAscii = String.fromCharCode(...Array.from(bytes.slice(0, Math.min(64, bytes.length))));
    return headAscii.includes('ftyp') || headAscii.includes('moov');
  }
  if (mime === 'audio/aac') {
    return (bytes[0] === 0xff && (bytes[1] & 0xf0) === 0xf0) || (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33);
  }
  return false;
}

const FIRESTORE_MAX_DIRECT_MEDIA_BYTES = 50 * 1024 * 1024;
const FIRESTORE_CHUNK_RAW_BYTES = 630 * 1024;
const FIRESTORE_CHUNK_BATCH_SIZE = 5;
let cachedStorageBucketAvailable: boolean | null = null;

export function isCloudStorageBucketUnavailable(): boolean {
  return cachedStorageBucketAvailable === false;
}

async function isFirebaseStorageBucketReachable(
  storage: ReturnType<typeof getFirebaseStorage>
): Promise<boolean> {
  const bucket = firebaseRuntimeConfig.storageBucket;
  if (!storage || !bucket) {
    cachedStorageBucketAvailable = false;
    return false;
  }
  if (cachedStorageBucketAvailable !== null) {
    return cachedStorageBucketAvailable;
  }

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    controller && typeof window !== 'undefined'
      ? window.setTimeout(() => controller.abort(), 1800)
      : null;

  try {
    const res = await fetch(
      `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(bucket)}/o?maxResults=1`,
      { method: 'GET', signal: controller?.signal }
    );
    if (res.status === 404) {
      cachedStorageBucketAvailable = false;
      return false;
    }
    if (res.ok || res.status === 401 || res.status === 403) {
      cachedStorageBucketAvailable = true;
      return true;
    }
    return true;
  } catch {
    return true;
  } finally {
    if (timer !== null) window.clearTimeout(timer);
  }
}

function shouldFallbackFromStorageError(err: unknown): boolean {
  const e = err as { code?: string; message?: string };
  const code = String(e?.code || '').toLowerCase();
  const msg = String(e?.message || '').toLowerCase();
  return (
    code === 'storage/unknown' ||
    code === 'storage/bucket-not-found' ||
    code === 'storage/project-not-found' ||
    code === 'storage/unauthorized' ||
    code === 'storage/unauthenticated' ||
    code === 'storage/retry-limit-exceeded' ||
    code === 'storage/not-configured' ||
    msg.includes('storage/unknown') ||
    msg.includes('not found') ||
    msg.includes('bucket') ||
    msg.includes('cors') ||
    msg.includes('404')
  );
}

function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const sub = bytes.subarray(i, i + CHUNK);
    binary += String.fromCharCode(...Array.from(sub));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const len = binary.length;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function compressImageForFirestoreFallback(
  file: File
): Promise<{ bytes: Uint8Array; mimeType: string; compressed: boolean }> {
  const origMime = CLOUD_ALLOWED_MEDIA_MIME.has(file.type.toLowerCase())
    ? file.type.toLowerCase()
    : inferMimeFromFileName(file.name) || 'image/jpeg';

  if (file.size <= 1_800_000 || typeof document === 'undefined') {
    return {
      bytes: new Uint8Array(await file.arrayBuffer()),
      mimeType: origMime,
      compressed: false,
    };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('No se pudo decodificar la imagen'));
      el.src = objectUrl;
    });

    const maxWidths = [1920, 1440, 1280];
    const qualities = [0.86, 0.74, 0.6];
    const targetFormat = origMime === 'image/png' ? 'image/webp' : 'image/jpeg';

    for (const maxW of maxWidths) {
      const ratio = img.naturalWidth > maxW ? maxW / img.naturalWidth : 1;
      const w = Math.max(1, Math.round(img.naturalWidth * ratio));
      const h = Math.max(1, Math.round(img.naturalHeight * ratio));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) break;
      ctx.drawImage(img, 0, 0, w, h);

      for (const q of qualities) {
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), targetFormat, q)
        );
        if (blob && blob.size <= 1_800_000) {
          return {
            bytes: new Uint8Array(await blob.arrayBuffer()),
            mimeType: blob.type || targetFormat,
            compressed: true,
          };
        }
      }
    }

    const canvas = document.createElement('canvas');
    const ratio = img.naturalWidth > 1280 ? 1280 / img.naturalWidth : 1;
    canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
    const ctx = canvas.getContext('2d');
    ctx?.drawImage(img, 0, 0, canvas.width, canvas.height);
    const fallbackBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.55)
    );
    if (fallbackBlob) {
      return {
        bytes: new Uint8Array(await fallbackBlob.arrayBuffer()),
        mimeType: 'image/jpeg',
        compressed: true,
      };
    }
  } catch {
    // Fallback to raw bytes below if <= 50 MB
  } finally {
    URL.revokeObjectURL(objectUrl);
  }

  return {
    bytes: new Uint8Array(await file.arrayBuffer()),
    mimeType: origMime,
    compressed: false,
  };
}

export interface CloudMediaUploadMeta {
  sourceType?: 'firebase' | 'drive';
  driveFileId?: string;
  tags?: string;
}

async function saveLargeMediaLocalFallback(params: {
  db: ReturnType<typeof getDbOrThrow>;
  currentUser: User;
  id: string;
  file: File;
  mediaType: 'image' | 'video' | 'audio';
  mime: string;
  durationSec: number;
  title: string;
  category: string;
  driveFileId?: string;
  tags?: string;
  onProgress?: (progress: MediaTransferProgress) => void;
}) {
  const { db, currentUser, id, file, mediaType, mime, durationSec, title, category, driveFileId, tags, onProgress } = params;
  const virtualUrl = `${LOCAL_ONLY_MEDIA_PREFIX}${id}`;

  onProgress?.({
    percent: 55,
    loadedBytes: Math.round(file.size * 0.55),
    totalBytes: file.size,
    phase: 'saving',
  });

  await saveMediaBlobOffline({
    id,
    url: virtualUrl,
    blob: file,
    mimeType: mime,
    durationSec,
  });

  try {
    await setDoc(doc(db, 'mediaAssets', id), {
      title,
      mediaType,
      sourceType: 'local',
      url: virtualUrl,
      storagePath: '',
      chunkCount: 0,
      mimeType: mime.slice(0, 120),
      fileSize: file.size,
      durationSec,
      category,
      tags: tags ? `${tags},local-browser-only`.slice(0, 240) : 'local-browser-only',
      driveFileId: (driveFileId || '').slice(0, 180),
      youtubeId: '',
      ownerId: currentUser.uid,
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await appendAuditLog(currentUser, 'UPLOAD_MEDIA', 'MediaAssets', id, {
      title,
      source: 'local_offline_large',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `mediaAssets/${id}`);
  }

  onProgress?.({
    percent: 100,
    loadedBytes: file.size,
    totalBytes: file.size,
    phase: 'saving',
  });

  return {
    id,
    title,
    media_type: mediaType,
    category,
    source_type: 'local',
    url: virtualUrl,
    storage_path: '',
    chunk_count: 0,
    mime_type: mime,
    file_size: file.size,
    duration_sec: durationSec,
    offline_cached: 1,
    cloud_fallback_mode: 'local_only' as const,
  };
}

async function uploadMediaViaFirestoreChunks(params: {
  db: ReturnType<typeof getDbOrThrow>;
  currentUser: User;
  id: string;
  file: File;
  mediaType: 'image' | 'video' | 'audio';
  mime: string;
  durationSec: number;
  title: string;
  category: string;
  sourceType?: 'firebase' | 'drive';
  driveFileId?: string;
  tags?: string;
  onProgress?: (progress: MediaTransferProgress) => void;
}) {
  const { db, currentUser, id, file, mediaType, mime, durationSec, title, category, sourceType, driveFileId, tags, onProgress } = params;

  onProgress?.({
    percent: 6,
    loadedBytes: 0,
    totalBytes: file.size,
    phase: 'preparing',
  });

  let cloudBytes: Uint8Array;
  let cloudMime = mime;
  if (mediaType === 'image') {
    const prepared = await compressImageForFirestoreFallback(file);
    cloudBytes = prepared.bytes;
    cloudMime = prepared.mimeType;
  } else {
    cloudBytes = new Uint8Array(await file.arrayBuffer());
  }

  if (cloudBytes.length > FIRESTORE_MAX_DIRECT_MEDIA_BYTES) {
    return saveLargeMediaLocalFallback({
      db,
      currentUser,
      id,
      file,
      mediaType,
      mime,
      durationSec,
      title,
      category,
      driveFileId,
      tags,
      onProgress,
    });
  }

  const totalChunks = Math.max(1, Math.ceil(cloudBytes.length / FIRESTORE_CHUNK_RAW_BYTES));
  const virtualUrl = `${CLOUD_CHUNKED_MEDIA_PREFIX}${id}`;
  const effectiveSource = sourceType || 'firebase';
  const effectiveTags = (tags || 'firestore-sync').slice(0, 240);

  await saveMediaBlobOffline({
    id,
    url: virtualUrl,
    blob: file,
    mimeType: mime,
    durationSec,
  });

  try {
    await setDoc(doc(db, 'mediaAssets', id), {
      title,
      mediaType,
      sourceType: effectiveSource,
      url: virtualUrl,
      storagePath: '',
      chunkCount: totalChunks,
      mimeType: cloudMime.slice(0, 120),
      fileSize: cloudBytes.length,
      durationSec,
      category,
      tags: effectiveTags,
      driveFileId: (driveFileId || '').slice(0, 180),
      youtubeId: '',
      ownerId: currentUser.uid,
      isActive: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    for (let batchStart = 0; batchStart < totalChunks; batchStart += FIRESTORE_CHUNK_BATCH_SIZE) {
      const batch = writeBatch(db);
      const batchEnd = Math.min(totalChunks, batchStart + FIRESTORE_CHUNK_BATCH_SIZE);
      for (let i = batchStart; i < batchEnd; i++) {
        const start = i * FIRESTORE_CHUNK_RAW_BYTES;
        const end = Math.min(cloudBytes.length, start + FIRESTORE_CHUNK_RAW_BYTES);
        const chunkB64 = bytesToBase64(cloudBytes.subarray(start, end));
        const chunkId = `chunk_${String(i).padStart(4, '0')}`;
        batch.set(doc(db, 'mediaAssets', id, 'chunks', chunkId), {
          assetId: id,
          chunkIndex: i,
          data: chunkB64,
          ownerId: currentUser.uid,
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();
      const pct = Math.max(10, Math.min(94, Math.round((batchEnd / totalChunks) * 84) + 10));
      onProgress?.({
        percent: pct,
        loadedBytes: Math.min(file.size, Math.round((batchEnd / totalChunks) * file.size)),
        totalBytes: file.size,
        phase: 'uploading',
      });
    }

    onProgress?.({
      percent: 98,
      loadedBytes: file.size,
      totalBytes: file.size,
      phase: 'saving',
    });

    await updateDoc(doc(db, 'mediaAssets', id), {
      isActive: true,
      updatedAt: serverTimestamp(),
    });

    await appendAuditLog(currentUser, 'UPLOAD_MEDIA', 'MediaAssets', id, {
      title,
      source: 'firestore_chunks',
      chunks: totalChunks,
    });

    onProgress?.({
      percent: 100,
      loadedBytes: file.size,
      totalBytes: file.size,
      phase: 'saving',
    });

    return {
      id,
      title,
      media_type: mediaType,
      category,
      source_type: effectiveSource,
      url: virtualUrl,
      storage_path: '',
      chunk_count: totalChunks,
      mime_type: cloudMime,
      file_size: cloudBytes.length,
      duration_sec: durationSec,
      offline_cached: 1,
      cloud_fallback_mode: 'firestore' as const,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `mediaAssets/${id}`);
  }
}

async function waitForAuthenticatedCloudUser(auth: ReturnType<typeof getFirebaseAuth>): Promise<User | null> {
  if (!auth) return null;
  if (auth.currentUser) return auth.currentUser;
  try {
    const authWithReady = auth as Auth & { authStateReady?: () => Promise<void> };
    if (typeof authWithReady.authStateReady === 'function') {
      await Promise.race([
        authWithReady.authStateReady(),
        new Promise<void>((resolve) => setTimeout(resolve, 2500)),
      ]);
    }
  } catch {
    // ignore authStateReady errors
  }
  if (auth.currentUser) return auth.currentUser;
  return await new Promise<User | null>((resolve) => {
    let settled = false;
    let unsub = () => {};
    const finish = (u: User | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try {
        unsub();
      } catch {
        // ignore
      }
      resolve(u);
    };
    const timer =
      typeof window !== 'undefined'
        ? window.setTimeout(() => finish(auth.currentUser), 2000)
        : (setTimeout(() => finish(auth.currentUser), 2000) as unknown as number);
    unsub = onAuthStateChanged(auth, (u) => {
      if (u) finish(u);
    });
  });
}

export async function fetchAndCacheCloudChunkedMediaUrl(
  assetId: string,
  canonicalUrl?: string
): Promise<string | null> {
  const db = getFirestoreDb();
  const auth = getFirebaseAuth();
  const user = await waitForAuthenticatedCloudUser(auth);
  if (!db || !user) return null;

  const cleanId = safeId(assetId);
  const virtualUrl = canonicalUrl || `${CLOUD_CHUNKED_MEDIA_PREFIX}${cleanId}`;

  try {
    const assetSnap = await getDoc(doc(db, 'mediaAssets', cleanId));
    if (!assetSnap.exists() || assetSnap.data()?.isActive !== true) {
      return null;
    }
    const chunksSnap = await getDocs(
      query(collection(db, 'mediaAssets', cleanId, 'chunks'), where('assetId', '==', cleanId), limit(120))
    );

    if (chunksSnap.empty) return null;

    const sortedDocs = [...chunksSnap.docs].sort(
      (a, b) => Number(a.data()?.chunkIndex ?? 0) - Number(b.data()?.chunkIndex ?? 0)
    );
    const expectedChunks = Number(assetSnap.data()?.chunkCount || 0);
    if (expectedChunks > 0 && sortedDocs.length < expectedChunks) {
      console.warn('[CDC Cloud] Incomplete cloud media chunks:', cleanId, sortedDocs.length, '/', expectedChunks);
      return null;
    }
    const parts: BlobPart[] = [];
    for (const d of sortedDocs) {
      const b64 = d.data()?.data;
      if (typeof b64 === 'string' && b64.length > 0) {
        parts.push(base64ToBytes(b64) as unknown as BlobPart);
      }
    }
    if (parts.length === 0) return null;

    const meta = assetSnap.data() as { mimeType?: unknown; durationSec?: unknown; mediaType?: unknown };
    const rawMetaMime = String(meta?.mimeType || '').split(';')[0].trim().toLowerCase();
    const fallbackMime =
      meta?.mediaType === 'video'
        ? 'video/mp4'
        : meta?.mediaType === 'audio'
        ? 'audio/mpeg'
        : 'application/octet-stream';
    const mimeType =
      rawMetaMime && rawMetaMime !== 'application/octet-stream' ? rawMetaMime : fallbackMime;
    const durationSec = Number(meta?.durationSec || 0);
    const blob = new Blob(parts, { type: mimeType });

    return await saveMediaBlobOffline({
      id: cleanId,
      url: virtualUrl,
      blob,
      mimeType,
      durationSec,
    });
  } catch (err) {
    console.warn('[CDC Cloud] fetchAndCacheCloudChunkedMediaUrl warning:', err);
    return null;
  }
}

export async function uploadCloudMediaWithProgress(
  fd: FormData,
  onProgress?: (progress: MediaTransferProgress) => void,
  extraMeta?: CloudMediaUploadMeta
) {
  const auth = getFirebaseAuth();
  const db = getFirestoreDb();
  const storage = getFirebaseStorage();
  const currentUser = await waitForAuthenticatedCloudUser(auth);

  if (!db || !currentUser) {
    throw new ApiError('Inicia sesión con tu cuenta Google autorizada para subir archivos a la nube.', 401);
  }

  const file = fd.get('file') as File | null;
  if (!file) {
    throw new ApiError('No se recibió ningún archivo.', 400);
  }

  const mime = normalizeCloudMediaMime(file.type, file.name);
  if (!mime || !CLOUD_ALLOWED_MEDIA_MIME.has(mime)) {
    throw new ApiError(
      'Formato no compatible. Usa PNG, JPG, WebP, GIF, MP3, WAV, M4A, AAC, OGG, FLAC, MP4, WebM o MOV.',
      400
    );
  }

  const mediaType: 'image' | 'video' | 'audio' = mime.startsWith('video/')
    ? 'video'
    : mime.startsWith('audio/')
    ? 'audio'
    : 'image';

  const maxBytes =
    mediaType === 'video'
      ? 300 * 1024 * 1024
      : mediaType === 'audio'
      ? 120 * 1024 * 1024
      : 25 * 1024 * 1024;
  if (file.size > maxBytes) {
    const maxMb = Math.round(maxBytes / (1024 * 1024));
    throw new ApiError(`El archivo supera el límite permitido de ${maxMb} MB para ${mediaType}.`, 400);
  }

  const category = String(fd.get('category') || mediaType).trim().slice(0, 60);
  const permMod: AppModule = mediaType === 'video' ? 'videos' : mediaType === 'audio' ? 'audio' : 'images';
  const session = await ensureCloudSessionUser(currentUser);
  if (
    !hasCloudPermission(session, permMod, 'create') &&
    !(category === 'announcement' && (mediaType === 'image' || mediaType === 'video') && hasCloudPermission(session, 'announcements', 'create'))
  ) {
    await assertCloudPermission(currentUser, permMod, 'create');
  }

  const headerBytes = new Uint8Array(await file.slice(0, 256).arrayBuffer());
  if (!fileBytesMatchCloudMedia(headerBytes, mime)) {
    throw new ApiError('El contenido del archivo no coincide con su formato multimedia.', 400);
  }

  onProgress?.({
    percent: 4,
    loadedBytes: 0,
    totalBytes: file.size,
    phase: 'preparing',
  });

  const durationSec = await extractMediaDurationSec(file, mediaType);
  const id = `media_${uuid().replace(/-/g, '').slice(0, 16)}`;
  const ext = fileExtensionForMime(file.name, mime);
  const title = String(fd.get('title') || file.name.replace(/\.[^.]+$/, '')).slice(0, 180) || 'Archivo multimedia';
  const effectiveSource = extraMeta?.sourceType || 'firebase';
  const effectiveDriveId = (extraMeta?.driveFileId || '').slice(0, 180);
  const effectiveTags = (extraMeta?.tags || '').slice(0, 240);

  const bucketReachable = await isFirebaseStorageBucketReachable(storage);
  if (storage && bucketReachable) {
    try {
      storage.maxUploadRetryTime = 5000;
      const storagePath = `media/${currentUser.uid}/${mediaType}/${id}.${ext}`;
      const fileRef = storageRef(storage, storagePath);

      const downloadUrl = await new Promise<string>((resolve, reject) => {
        const task = uploadBytesResumable(fileRef, file, {
          contentType: mime,
          cacheControl: 'public, max-age=31536000',
        });
        task.on(
          'state_changed',
          (snap) => {
            const total = Math.max(1, snap.totalBytes || file.size);
            const pct = Math.max(5, Math.min(96, Math.round((snap.bytesTransferred / total) * 96)));
            onProgress?.({
              percent: pct,
              loadedBytes: snap.bytesTransferred,
              totalBytes: total,
              phase: 'uploading',
            });
          },
          (err) => reject(err),
          async () => {
            try {
              const url = await getDownloadURL(task.snapshot.ref);
              resolve(url);
            } catch (err) {
              reject(err);
            }
          }
        );
      });

      onProgress?.({
        percent: 98,
        loadedBytes: file.size,
        totalBytes: file.size,
        phase: 'saving',
      });

      await saveMediaBlobOffline({
        id,
        url: downloadUrl,
        blob: file,
        mimeType: mime,
        durationSec,
      });

      await setDoc(doc(db, 'mediaAssets', id), {
        title,
        mediaType,
        sourceType: effectiveSource,
        url: downloadUrl,
        storagePath,
        chunkCount: 0,
        mimeType: mime.slice(0, 120),
        fileSize: file.size,
        durationSec,
        category,
        tags: effectiveTags,
        driveFileId: effectiveDriveId,
        youtubeId: '',
        ownerId: currentUser.uid,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(currentUser, 'UPLOAD_MEDIA', 'MediaAssets', id, { title, source: 'firebase_storage' });
      onProgress?.({
        percent: 100,
        loadedBytes: file.size,
        totalBytes: file.size,
        phase: 'saving',
      });
      return {
        id,
        title,
        media_type: mediaType,
        category,
        source_type: effectiveSource,
        url: downloadUrl,
        storage_path: storagePath,
        chunk_count: 0,
        mime_type: mime,
        file_size: file.size,
        duration_sec: durationSec,
        offline_cached: 1,
      };
    } catch (storageErr: unknown) {
      if (!shouldFallbackFromStorageError(storageErr)) {
        const se = storageErr as { message?: string; code?: string };
        throw new ApiError(
          se?.message || 'No se pudo subir el archivo a Firebase Storage.',
          500,
          { code: se?.code || 'storage/unknown' }
        );
      }
      cachedStorageBucketAvailable = false;
    }
  }

  if (mediaType === 'image' || file.size <= FIRESTORE_MAX_DIRECT_MEDIA_BYTES) {
    return uploadMediaViaFirestoreChunks({
      db,
      currentUser,
      id,
      file,
      mediaType,
      mime,
      durationSec,
      title,
      category,
      sourceType: effectiveSource,
      driveFileId: effectiveDriveId,
      tags: effectiveTags || 'firestore-sync',
      onProgress,
    });
  }

  return saveLargeMediaLocalFallback({
    db,
    currentUser,
    id,
    file,
    mediaType,
    mime,
    durationSec,
    title,
    category,
    driveFileId: effectiveDriveId,
    tags: effectiveTags,
    onProgress,
  });
}
