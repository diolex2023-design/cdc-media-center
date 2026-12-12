import {
  collection,
  doc,
  getCountFromServer,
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
import {
  BIBLE_VERSIONS_CATALOG,
  CANONICAL_BIBLE_BOOKS,
  TOTAL_BIBLE_CHAPTERS,
} from '../../../shared/bibleCatalog';
import { ApiError } from '../api';
import {
  getBundledBibleChapter,
  getCachedBibleChapter,
  saveCachedBibleBook,
  saveCachedBibleChapter,
  saveCachedBibleChaptersBulk,
  type CachedVerseEntry,
} from '../bibleCache';
import {
  OperationType,
  getFirebaseAuth,
  getFirestoreDb,
  handleFirestoreError,
} from '../firebaseClient';
import { assertCloudPermission } from './authBootstrap';
import {
  appendAuditLog,
  requireVerifiedUserAsync,
  safeId,
  type CloudRouteContext,
  type CloudRouteResult,
} from './types';

const CURATED_OFFLINE_VERSES = [
  { versionCode: 'RVR1960', bookOrder: 43, chapter: 3, verse: 16, text: 'Porque de tal manera amó Dios al mundo, que ha dado a su Hijo unigénito, para que todo aquel que en él cree, no se pierda, mas tenga vida eterna.' },
  { versionCode: 'RVR1960', bookOrder: 19, chapter: 23, verse: 1, text: 'Jehová es mi pastor; nada me faltará.' },
  { versionCode: 'RVR1960', bookOrder: 19, chapter: 23, verse: 2, text: 'En lugares de delicados pastos me hará descansar; junto a aguas de reposo me pastoreará.' },
  { versionCode: 'RVR1960', bookOrder: 24, chapter: 29, verse: 11, text: 'Porque yo sé los pensamientos que tengo acerca de vosotros, dice Jehová, pensamientos de paz, y no de mal, para daros el fin que esperáis.' },
  { versionCode: 'RVR1960', bookOrder: 50, chapter: 4, verse: 13, text: 'Todo lo puedo en Cristo que me fortalece.' },
  { versionCode: 'RVR1960', bookOrder: 23, chapter: 40, verse: 31, text: 'Pero los que esperan a Jehová tendrán nuevas fuerzas; levantarán alas como las águilas; correrán, y no se cansarán; caminarán, y no se fatigarán.' },
  { versionCode: 'NVI', bookOrder: 43, chapter: 3, verse: 16, text: 'Porque tanto amó Dios al mundo que dio a su Hijo unigénito, para que todo el que cree en él no se pierda, sino que tenga vida eterna.' },
  { versionCode: 'NVI', bookOrder: 50, chapter: 4, verse: 13, text: 'Todo lo puedo en Cristo que me fortalece.' },
  { versionCode: 'DHH', bookOrder: 43, chapter: 3, verse: 16, text: 'Pues Dios amó tanto al mundo, que dio a su Hijo único, para que todo aquel que cree en él no muera, sino que tenga vida eterna.' },
  { versionCode: 'NTV', bookOrder: 43, chapter: 3, verse: 16, text: 'Pues Dios amó tanto al mundo que dio a su único Hijo, para que todo el que crea en él no se pierda, sino que tenga vida eterna.' },
];

export function buildBibleCatalogLists() {
  const versions = BIBLE_VERSIONS_CATALOG.map((v) => ({
    id: `ver_${v.code}`,
    code: v.code,
    name: v.name,
    language: v.language,
  }));
  const books = versions.flatMap((v) =>
    CANONICAL_BIBLE_BOOKS.map((b) => ({
      id: `book_${v.code}_${b.order}`,
      version_id: v.id,
      name: b.name,
      short_name: b.short,
      testament: b.testament,
      book_order: b.order,
      chapters_count: b.chapters,
    }))
  );
  const verses = CURATED_OFFLINE_VERSES.map((cv, idx) => ({
    id: `vs_seed_${idx + 1}`,
    version_id: `ver_${cv.versionCode}`,
    book_id: `book_${cv.versionCode}_${cv.bookOrder}`,
    chapter: cv.chapter,
    verse: cv.verse,
    text: cv.text,
  }));
  return { versions, books, verses };
}

export interface CloudBibleVersionStatus {
  versionCode: string;
  cloudChapters: number;
  totalChapters: number;
  isComplete: boolean;
  percent: number;
}

export interface CloudBibleSyncProgress {
  activeVersionCode: string;
  versionIndex: number;
  totalVersions: number;
  completedChaptersInVersion: number;
  totalChaptersInVersion: number;
  completedTotalChapters: number;
  totalAllChapters: number;
  currentBookName: string;
  status: 'syncing' | 'completed' | 'cancelled' | 'error';
  error?: string;
}

const cloudBibleHydratedAt = new Map<string, number>();
const inFlightCloudHydration = new Map<string, Promise<number>>();

export async function getCloudBibleVersionsStatus(): Promise<Record<string, CloudBibleVersionStatus>> {
  const result: Record<string, CloudBibleVersionStatus> = {};
  for (const v of BIBLE_VERSIONS_CATALOG) {
    result[v.code] = {
      versionCode: v.code,
      cloudChapters: 0,
      totalChapters: TOTAL_BIBLE_CHAPTERS,
      isComplete: false,
      percent: 0,
    };
  }

  const db = getFirestoreDb();
  const auth = getFirebaseAuth();
  const fbUser = auth?.currentUser;
  if (!db || !fbUser?.emailVerified) return result;

  await Promise.all(
    BIBLE_VERSIONS_CATALOG.map(async (v) => {
      try {
        const q = query(
          collection(db, 'bibleChapters'),
          where('versionCode', '==', v.code),
          where('isActive', '==', true)
        );
        const agg = await getCountFromServer(q);
        const count = Math.min(TOTAL_BIBLE_CHAPTERS, Math.max(0, Number(agg.data().count || 0)));
        result[v.code] = {
          versionCode: v.code,
          cloudChapters: count,
          totalChapters: TOTAL_BIBLE_CHAPTERS,
          isComplete: count >= TOTAL_BIBLE_CHAPTERS,
          percent: Math.min(100, Math.round((count / TOTAL_BIBLE_CHAPTERS) * 100)),
        };
      } catch {
        // Keep baseline 0 if permission or network is pending
      }
    })
  );

  return result;
}

export async function fetchCloudBibleBookForCache(
  versionCode: string,
  bookOrder: number
): Promise<Record<number, CachedVerseEntry[]>> {
  const upperCode = String(versionCode || '').trim().toUpperCase();
  const db = getFirestoreDb();
  const fbUser = getFirebaseAuth()?.currentUser;
  if (!db || !fbUser?.emailVerified) return {};

  try {
    const snap = await getDocs(
      query(
        collection(db, 'bibleChapters'),
        where('versionCode', '==', upperCode),
        where('bookOrder', '==', Number(bookOrder)),
        where('isActive', '==', true)
      )
    );
    const out: Record<number, CachedVerseEntry[]> = {};
    snap.docs.forEach((d) => {
      const data = d.data() as { chapter?: unknown; verses?: Array<{ verse?: unknown; text?: unknown }> };
      const ch = Number(data.chapter);
      const vList = Array.isArray(data.verses) ? data.verses : [];
      if (Number.isFinite(ch) && ch >= 1 && vList.length > 0) {
        out[ch] = vList.map((rv) => ({
          verse: Number(rv.verse),
          text: String(rv.text || ''),
        }));
      }
    });
    if (Object.keys(out).length > 0) {
      await saveCachedBibleBook(upperCode, Number(bookOrder), out);
    }
    return out;
  } catch {
    return {};
  }
}

export async function hydrateBibleVersionFromCloudOnce(versionCode: string): Promise<number> {
  const upperCode = String(versionCode || '').trim().toUpperCase();
  if (!upperCode) return 0;

  const lastAt = cloudBibleHydratedAt.get(upperCode) || 0;
  if (Date.now() - lastAt < 5 * 60 * 1000) {
    return 0;
  }

  const existingTask = inFlightCloudHydration.get(upperCode);
  if (existingTask) return existingTask;

  const task = (async () => {
    const db = getFirestoreDb();
    const fbUser = getFirebaseAuth()?.currentUser;
    if (!db || !fbUser?.emailVerified) return 0;

    try {
      const snap = await getDocs(
        query(
          collection(db, 'bibleChapters'),
          where('versionCode', '==', upperCode),
          where('isActive', '==', true)
        )
      );
      const batchItems: Array<{
        versionCode: string;
        bookOrder: number;
        chapter: number;
        verses: CachedVerseEntry[];
      }> = [];

      snap.docs.forEach((d) => {
        const data = d.data() as {
          bookOrder?: unknown;
          chapter?: unknown;
          verses?: Array<{ verse?: unknown; text?: unknown }>;
        };
        const bookOrder = Number(data.bookOrder);
        const chapter = Number(data.chapter);
        const vArr = Array.isArray(data.verses) ? data.verses : [];
        if (Number.isFinite(bookOrder) && Number.isFinite(chapter) && vArr.length > 0) {
          batchItems.push({
            versionCode: upperCode,
            bookOrder,
            chapter,
            verses: vArr.map((rv) => ({ verse: Number(rv.verse), text: String(rv.text || '') })),
          });
        }
      });

      cloudBibleHydratedAt.set(upperCode, Date.now());
      if (batchItems.length > 0) {
        await saveCachedBibleChaptersBulk(batchItems);
      }
      return batchItems.length;
    } catch {
      return 0;
    } finally {
      inFlightCloudHydration.delete(upperCode);
    }
  })();

  inFlightCloudHydration.set(upperCode, task);
  return task;
}

async function fetchBookSourceForCloudUpload(
  versionCode: string,
  bookOrder: number,
  chaptersCount: number,
  signal?: AbortSignal
): Promise<Record<number, CachedVerseEntry[]>> {
  const result: Record<number, CachedVerseEntry[]> = {};

  for (let ch = 1; ch <= chaptersCount; ch++) {
    if (signal?.aborted) break;
    const localCh = await getCachedBibleChapter(versionCode, bookOrder, ch);
    if (localCh && localCh.length > 0) {
      result[ch] = localCh;
    }
  }
  if (Object.keys(result).length >= chaptersCount || signal?.aborted) {
    return result;
  }

  try {
    const res = await fetch(
      `/api/bibles/chapter?versionCode=${encodeURIComponent(versionCode)}&bookOrder=${bookOrder}&scope=book`,
      { signal }
    );
    if (res.ok) {
      const data = await res.json();
      if (data?.chapters && typeof data.chapters === 'object') {
        for (const [chStr, rawVerses] of Object.entries(data.chapters)) {
          const chNum = Number(chStr);
          if (Number.isFinite(chNum) && Array.isArray(rawVerses) && rawVerses.length > 0) {
            result[chNum] = rawVerses.map((rv: { verse?: unknown; text?: unknown }) => ({
              verse: Number(rv.verse),
              text: String(rv.text || ''),
            }));
          }
        }
      }
    }
  } catch (err: unknown) {
    if ((err as { name?: string })?.name === 'AbortError') throw err;
  }

  for (let ch = 1; ch <= chaptersCount; ch++) {
    if (signal?.aborted) break;
    if (result[ch] && result[ch].length > 0) continue;
    try {
      const res = await fetch(
        `/api/bibles/chapter?versionCode=${encodeURIComponent(versionCode)}&bookOrder=${bookOrder}&chapter=${ch}`,
        { signal }
      );
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.verses) && data.verses.length > 0) {
          result[ch] = data.verses.map((rv: { verse?: unknown; text?: unknown }) => ({
            verse: Number(rv.verse),
            text: String(rv.text || ''),
          }));
        }
      }
    } catch (err: unknown) {
      if ((err as { name?: string })?.name === 'AbortError') throw err;
    }
  }

  if (Object.keys(result).length > 0) {
    await saveCachedBibleBook(versionCode, bookOrder, result);
  }
  return result;
}

export async function syncFullBibleVersionToCloud(options: {
  versionCode: string;
  signal?: AbortSignal;
  onChapterProgress?: (info: {
    completedChapters: number;
    totalChapters: number;
    currentBookName: string;
  }) => void;
}): Promise<{ versionCode: string; cloudChapters: number; totalChapters: number }> {
  const db = getFirestoreDb();
  if (!db) throw new ApiError('Firebase Firestore no está configurado en este proyecto.', 503);

  const fbUser = await requireVerifiedUserAsync();
  await assertCloudPermission(
    fbUser,
    'bibles',
    'edit',
    'No tienes permiso para sincronizar Biblias en Firebase.'
  );

  const upperCode = String(options.versionCode || '').trim().toUpperCase();
  const verId = `ver_${upperCode}`;

  const populatedChapters = new Set<string>();
  const emptyDocIds = new Set<string>();

  try {
    const existingSnap = await getDocs(
      query(
        collection(db, 'bibleChapters'),
        where('versionCode', '==', upperCode),
        where('isActive', '==', true)
      )
    );
    existingSnap.docs.forEach((d) => {
      const data = d.data() as { bookOrder?: unknown; chapter?: unknown; verses?: unknown[] };
      const key = `${Number(data.bookOrder)}:${Number(data.chapter)}`;
      if (Array.isArray(data.verses) && data.verses.length > 0) {
        populatedChapters.add(key);
      } else {
        emptyDocIds.add(d.id);
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'bibleChapters');
  }

  let completedChapters = Math.min(TOTAL_BIBLE_CHAPTERS, populatedChapters.size);
  options.onChapterProgress?.({
    completedChapters,
    totalChapters: TOTAL_BIBLE_CHAPTERS,
    currentBookName: completedChapters >= TOTAL_BIBLE_CHAPTERS ? 'Completa' : 'Verificando...',
  });

  if (completedChapters >= TOTAL_BIBLE_CHAPTERS) {
    cloudBibleHydratedAt.delete(upperCode);
    return { versionCode: upperCode, cloudChapters: TOTAL_BIBLE_CHAPTERS, totalChapters: TOTAL_BIBLE_CHAPTERS };
  }

  for (const book of CANONICAL_BIBLE_BOOKS) {
    if (options.signal?.aborted) break;

    const missingChs: number[] = [];
    for (let ch = 1; ch <= book.chapters; ch++) {
      if (!populatedChapters.has(`${book.order}:${ch}`)) {
        missingChs.push(ch);
      }
    }
    if (missingChs.length === 0) continue;

    options.onChapterProgress?.({
      completedChapters,
      totalChapters: TOTAL_BIBLE_CHAPTERS,
      currentBookName: book.name,
    });

    const bookChapters = await fetchBookSourceForCloudUpload(
      upperCode,
      book.order,
      book.chapters,
      options.signal
    );

    const readyToWrite: Array<{ ch: number; verses: CachedVerseEntry[] }> = [];
    for (const ch of missingChs) {
      const vList = bookChapters[ch];
      if (Array.isArray(vList) && vList.length > 0) {
        readyToWrite.push({ ch, verses: vList });
      }
    }

    const CHUNK_SIZE = 25;
    for (let i = 0; i < readyToWrite.length; i += CHUNK_SIZE) {
      if (options.signal?.aborted) break;
      const chunk = readyToWrite.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const entry of chunk) {
        const cloudDocId = safeId(`${upperCode}_${book.order}_${entry.ch}`);
        const cloudRef = doc(db, 'bibleChapters', cloudDocId);
        const formatted = entry.verses.slice(0, 200).map((nv) => ({
          id: `vs_${upperCode}_${book.order}_${entry.ch}_${nv.verse}`,
          verse: Number(nv.verse),
          text: String(nv.text || ''),
        }));
        if (emptyDocIds.has(cloudDocId)) {
          batch.update(cloudRef, {
            verses: formatted,
            isActive: true,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(cloudRef, {
            chapterKey: cloudDocId,
            versionId: verId,
            versionCode: upperCode,
            bookId: `book_${upperCode}_${book.order}`,
            bookOrder: book.order,
            chapter: entry.ch,
            verses: formatted,
            isActive: true,
            ownerId: fbUser.uid,
            updatedAt: serverTimestamp(),
          });
        }
      }
      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'bibleChapters');
      }
      completedChapters = Math.min(TOTAL_BIBLE_CHAPTERS, completedChapters + chunk.length);
      options.onChapterProgress?.({
        completedChapters,
        totalChapters: TOTAL_BIBLE_CHAPTERS,
        currentBookName: book.name,
      });
    }
  }

  cloudBibleHydratedAt.delete(upperCode);
  return {
    versionCode: upperCode,
    cloudChapters: completedChapters,
    totalChapters: TOTAL_BIBLE_CHAPTERS,
  };
}

export async function syncAllBiblesToCloud(options?: {
  codes?: string[];
  signal?: AbortSignal;
  onProgress?: (progress: CloudBibleSyncProgress) => void;
}): Promise<Record<string, CloudBibleVersionStatus>> {
  const targetCodes = (
    options?.codes && options.codes.length > 0
      ? options.codes
      : BIBLE_VERSIONS_CATALOG.map((v) => v.code)
  ).map((c) => String(c).trim().toUpperCase());

  const totalAllChapters = targetCodes.length * TOTAL_BIBLE_CHAPTERS;
  const completedPerCode = new Map<string, number>();

  const initialStatus = await getCloudBibleVersionsStatus();
  for (const code of targetCodes) {
    completedPerCode.set(code, initialStatus[code]?.cloudChapters || 0);
  }

  const getAggregateDone = () => {
    let sum = 0;
    for (const c of targetCodes) sum += completedPerCode.get(c) || 0;
    return Math.min(totalAllChapters, sum);
  };

  for (let i = 0; i < targetCodes.length; i++) {
    const code = targetCodes[i];
    if (options?.signal?.aborted) {
      options.onProgress?.({
        activeVersionCode: code,
        versionIndex: i + 1,
        totalVersions: targetCodes.length,
        completedChaptersInVersion: completedPerCode.get(code) || 0,
        totalChaptersInVersion: TOTAL_BIBLE_CHAPTERS,
        completedTotalChapters: getAggregateDone(),
        totalAllChapters,
        currentBookName: 'Sincronización pausada',
        status: 'cancelled',
      });
      return getCloudBibleVersionsStatus();
    }

    try {
      const res = await syncFullBibleVersionToCloud({
        versionCode: code,
        signal: options?.signal,
        onChapterProgress: (chProg) => {
          completedPerCode.set(code, chProg.completedChapters);
          options?.onProgress?.({
            activeVersionCode: code,
            versionIndex: i + 1,
            totalVersions: targetCodes.length,
            completedChaptersInVersion: chProg.completedChapters,
            totalChaptersInVersion: chProg.totalChapters,
            completedTotalChapters: getAggregateDone(),
            totalAllChapters,
            currentBookName: chProg.currentBookName,
            status: 'syncing',
          });
        },
      });
      completedPerCode.set(code, res.cloudChapters);
    } catch (err: unknown) {
      if ((err as { name?: string })?.name === 'AbortError' || options?.signal?.aborted) {
        options?.onProgress?.({
          activeVersionCode: code,
          versionIndex: i + 1,
          totalVersions: targetCodes.length,
          completedChaptersInVersion: completedPerCode.get(code) || 0,
          totalChaptersInVersion: TOTAL_BIBLE_CHAPTERS,
          completedTotalChapters: getAggregateDone(),
          totalAllChapters,
          currentBookName: 'Sincronización pausada',
          status: 'cancelled',
        });
        return getCloudBibleVersionsStatus();
      }
      options?.onProgress?.({
        activeVersionCode: code,
        versionIndex: i + 1,
        totalVersions: targetCodes.length,
        completedChaptersInVersion: completedPerCode.get(code) || 0,
        totalChaptersInVersion: TOTAL_BIBLE_CHAPTERS,
        completedTotalChapters: getAggregateDone(),
        totalAllChapters,
        currentBookName: 'Error',
        status: 'error',
        error: err instanceof Error ? err.message : 'No se pudo subir esta versión a Firebase.',
      });
      throw err;
    }
  }

  options?.onProgress?.({
    activeVersionCode: targetCodes[targetCodes.length - 1] || 'RVR1960',
    versionIndex: targetCodes.length,
    totalVersions: targetCodes.length,
    completedChaptersInVersion: TOTAL_BIBLE_CHAPTERS,
    totalChaptersInVersion: TOTAL_BIBLE_CHAPTERS,
    completedTotalChapters: getAggregateDone(),
    totalAllChapters,
    currentBookName: '4 versiones sincronizadas',
    status: options?.signal?.aborted ? 'cancelled' : 'completed',
  });

  return getCloudBibleVersionsStatus();
}

export async function handleCloudPublicBibleRoute<T>(
  pathname: string,
  queryParams: URLSearchParams
): Promise<CloudRouteResult<T>> {
  const db = getFirestoreDb();
  const auth = getFirebaseAuth();

  if (pathname === '/api/bibles') {
    const base = buildBibleCatalogLists();
    const fbUser = auth?.currentUser;
    if (db && fbUser && fbUser.emailVerified) {
      try {
        const chapSnap = await getDocs(
          query(collection(db, 'bibleChapters'), where('isActive', '==', true), limit(150))
        );
        const cloudVerses: typeof base.verses = [];
        const seenKeys = new Set<string>();
        chapSnap.docs.forEach((cd) => {
          const d = cd.data() as {
            versionId?: string;
            versionCode?: string;
            bookId?: string;
            bookOrder?: number;
            chapter?: number;
            verses?: Array<{ id?: string; verse?: unknown; text?: unknown }>;
          };
          const vList = Array.isArray(d.verses) ? d.verses : [];
          vList.forEach((vs) => {
            const vNum = Number(vs.verse);
            const k = `${d.versionId}:${d.bookId}:${d.chapter}:${vNum}`;
            seenKeys.add(k);
            cloudVerses.push({
              id: vs.id || `vs_${d.versionCode}_${d.bookOrder}_${d.chapter}_${vNum}`,
              version_id: String(d.versionId || ''),
              book_id: String(d.bookId || ''),
              chapter: Number(d.chapter),
              verse: vNum,
              text: String(vs.text || ''),
            });
          });
        });
        for (const sv of base.verses) {
          const k = `${sv.version_id}:${sv.book_id}:${sv.chapter}:${sv.verse}`;
          if (!seenKeys.has(k)) {
            cloudVerses.push(sv);
          }
        }
        return { handled: true, data: { versions: base.versions, books: base.books, verses: cloudVerses } as unknown as T };
      } catch {
        // Fallback cleanly to baseline catalog if user isn't active member yet
      }
    }
    return { handled: true, data: base as unknown as T };
  }

  if (pathname === '/api/bibles/chapter') {
    const { versions, books, verses: seededVerses } = buildBibleCatalogLists();
    const versionId = queryParams.get('versionId') || '';
    const bookId = queryParams.get('bookId') || '';
    const chapter = Math.max(1, Number(queryParams.get('chapter') || 1));
    const refresh = queryParams.get('refresh') === '1' || queryParams.get('refresh') === 'true';

    const ver = versions.find((v) => v.id === versionId);
    const book = books.find((b) => b.id === bookId && b.version_id === versionId);
    if (!ver || !book) throw new ApiError('Versión o libro bíblico no encontrado.', 404);

    const cloudDocId = safeId(`${ver.code}_${book.book_order}_${chapter}`);
    let cached: Array<{ verse: number; text: string }> | null = null;
    let fetched = false;
    let offlineFallback = false;

    if (refresh) {
      cached = await getBundledBibleChapter(ver.code, book.book_order, chapter);
    } else {
      cached = await getCachedBibleChapter(ver.code, book.book_order, chapter);
    }

    const fbUser = auth?.currentUser;
    if (db && (refresh || !cached || cached.length === 0) && fbUser && fbUser.emailVerified) {
      try {
        const cloudSnap = await getDoc(doc(db, 'bibleChapters', cloudDocId));
        if (cloudSnap.exists() && cloudSnap.data()?.isActive !== false) {
          const vArr = cloudSnap.data()?.verses;
          if (Array.isArray(vArr) && vArr.length > 0) {
            const cloudList = vArr.map((rv: { verse?: unknown; text?: unknown }) => ({
              verse: Number(rv.verse),
              text: String(rv.text || ''),
            }));
            if (cached && cached.length > 0) {
              const mergedMap = new Map<number, { verse: number; text: string }>();
              for (const bv of cached) mergedMap.set(bv.verse, bv);
              for (const cv of cloudList) mergedMap.set(cv.verse, cv);
              cached = Array.from(mergedMap.values()).sort((a, b) => a.verse - b.verse);
            } else {
              cached = cloudList;
            }
            await saveCachedBibleChapter(ver.code, book.book_order, chapter, cached);
          }
        }
      } catch {
        // Non-fatal offline fallback
      }
    }

    if (!cached || cached.length === 0) {
      try {
        const res = await fetch(
          `/api/bibles/chapter?versionCode=${encodeURIComponent(ver.code)}&bookOrder=${book.book_order}&chapter=${chapter}`
        );
        if (res.ok) {
          const data = await res.json();
          if (Array.isArray(data.verses) && data.verses.length > 0) {
            const mapped = data.verses.map((rv: { verse?: unknown; text?: unknown }) => ({
              verse: Number(rv.verse),
              text: String(rv.text || ''),
            }));
            cached = mapped;
            await saveCachedBibleChapter(ver.code, book.book_order, chapter, mapped);
            fetched = true;
          } else {
            offlineFallback = true;
          }
        } else {
          offlineFallback = true;
        }
      } catch {
        offlineFallback = true;
      }
    }

    const resultVerses = cached && cached.length > 0
      ? cached.map((v) => ({
          id: `vs_${ver.code}_${book.book_order}_${chapter}_${v.verse}`,
          version_id: ver.id,
          book_id: book.id,
          chapter,
          verse: v.verse,
          text: v.text,
        }))
      : seededVerses.filter((v) => v.version_id === ver.id && v.book_id === book.id && v.chapter === chapter);

    return {
      handled: true,
      data: {
        verses: resultVerses,
        chapter,
        versionCode: ver.code,
        bookName: book.name,
        fetched,
        offlineFallback,
      } as unknown as T,
    };
  }

  return { handled: false };
}

export async function handleCloudBibleCrudRoute<T>(ctx: CloudRouteContext): Promise<CloudRouteResult<T>> {
  const { db, currentUser, method, pathname, jsonBody } = ctx;

  if (pathname === '/api/bibles/verses' && method === 'POST') {
    const { versions, books } = buildBibleCatalogLists();
    const versionId = String(jsonBody.version_id || '');
    const bookId = String(jsonBody.book_id || '');
    const chapter = Math.max(1, Number(jsonBody.chapter || 1));
    const verseNum = Math.max(1, Number(jsonBody.verse || 1));
    const text = String(jsonBody.text || '').trim().slice(0, 2000);
    if (!text) throw new ApiError('El texto del versículo es requerido.', 400);

    const ver = versions.find((v) => v.id === versionId);
    const book = books.find((b) => b.id === bookId && b.version_id === versionId);
    if (!ver || !book) throw new ApiError('Versión o libro bíblico no encontrado.', 404);

    const cloudDocId = safeId(`${ver.code}_${book.book_order}_${chapter}`);
    const verseId = `vs_${ver.code}_${book.book_order}_${chapter}_${verseNum}`;
    try {
      const ref = doc(db, 'bibleChapters', cloudDocId);
      const snap = await getDoc(ref);
      const baseChapter = (await getCachedBibleChapter(ver.code, book.book_order, chapter)) || [];
      const mergedMap = new Map<number, { id: string; verse: number; text: string }>();
      for (const bv of baseChapter) {
        mergedMap.set(Number(bv.verse), {
          id: `vs_${ver.code}_${book.book_order}_${chapter}_${bv.verse}`,
          verse: Number(bv.verse),
          text: String(bv.text || ''),
        });
      }
      if (snap.exists() && Array.isArray(snap.data()?.verses)) {
        for (const cv of snap.data()!.verses) {
          const vNum = Number(cv.verse);
          mergedMap.set(vNum, {
            id: cv.id || `vs_${ver.code}_${book.book_order}_${chapter}_${vNum}`,
            verse: vNum,
            text: String(cv.text || ''),
          });
        }
      }
      mergedMap.set(verseNum, { id: verseId, verse: verseNum, text });
      const existingVerses = Array.from(mergedMap.values()).sort((a, b) => a.verse - b.verse);

      if (snap.exists()) {
        await updateDoc(ref, {
          verses: existingVerses.slice(0, 200),
          isActive: true,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(ref, {
          chapterKey: cloudDocId,
          versionId: ver.id,
          versionCode: ver.code,
          bookId: book.id,
          bookOrder: book.book_order,
          chapter,
          verses: existingVerses.slice(0, 200),
          isActive: true,
          ownerId: currentUser.uid,
          updatedAt: serverTimestamp(),
        });
      }
      await saveCachedBibleChapter(ver.code, book.book_order, chapter, existingVerses);
      await appendAuditLog(currentUser, 'CREATE_BIBLE_VERSE', 'Bibles', verseId, { ref: `${book.name} ${chapter}:${verseNum}` });
      return {
        handled: true,
        data: {
          ok: true,
          verse: { id: verseId, version_id: ver.id, book_id: book.id, chapter, verse: verseNum, text },
        } as unknown as T,
      };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `bibleChapters/${cloudDocId}`);
    }
  }

  if (pathname.startsWith('/api/bibles/verses/') && (method === 'PUT' || method === 'DELETE')) {
    const verseId = decodeURIComponent(pathname.split('/')[4] || '');
    const m = verseId.match(/^vs_([A-Z0-9]+)_(\d+)_(\d+)_(\d+)$/i);
    if (!m) throw new ApiError('Identificador de versículo no editable.', 400);
    const [, vCode, bOrderStr, chStr, vNumStr] = m;
    const verCode = vCode.toUpperCase();
    const bookOrder = Number(bOrderStr);
    const chapter = Number(chStr);
    const verseNum = Number(vNumStr);
    const cloudDocId = safeId(`${verCode}_${bookOrder}_${chapter}`);
    const ref = doc(db, 'bibleChapters', cloudDocId);

    try {
      const snap = await getDoc(ref);
      const { versions, books } = buildBibleCatalogLists();
      const ver = versions.find((v) => v.code === verCode);
      const book = books.find((b) => b.version_id === ver?.id && b.book_order === bookOrder);
      const baseChapter = (await getCachedBibleChapter(verCode, bookOrder, chapter)) || [];
      const mergedMap = new Map<number, { id: string; verse: number; text: string }>();
      for (const bv of baseChapter) {
        mergedMap.set(Number(bv.verse), {
          id: `vs_${verCode}_${bookOrder}_${chapter}_${bv.verse}`,
          verse: Number(bv.verse),
          text: String(bv.text || ''),
        });
      }
      if (snap.exists() && Array.isArray(snap.data()?.verses)) {
        for (const cv of snap.data()!.verses) {
          const vNum = Number(cv.verse);
          mergedMap.set(vNum, {
            id: cv.id || `vs_${verCode}_${bookOrder}_${chapter}_${vNum}`,
            verse: vNum,
            text: String(cv.text || ''),
          });
        }
      }

      if (method === 'DELETE') {
        mergedMap.delete(verseNum);
        const nextList = Array.from(mergedMap.values()).sort((a, b) => a.verse - b.verse);
        if (snap.exists()) {
          await updateDoc(ref, { verses: nextList, updatedAt: serverTimestamp() });
        }
        await saveCachedBibleChapter(verCode, bookOrder, chapter, nextList);
        await appendAuditLog(currentUser, 'DELETE_BIBLE_VERSE', 'Bibles', verseId);
        return { handled: true, data: { ok: true } as unknown as T };
      }

      const nextText = String(jsonBody.text || '').trim().slice(0, 2000);
      if (!nextText) throw new ApiError('El texto no puede estar vacío.', 400);
      mergedMap.set(verseNum, { id: verseId, verse: verseNum, text: nextText });
      const curList = Array.from(mergedMap.values()).sort((a, b) => a.verse - b.verse);

      if (snap.exists()) {
        await updateDoc(ref, { verses: curList.slice(0, 200), isActive: true, updatedAt: serverTimestamp() });
      } else if (ver && book) {
        await setDoc(ref, {
          chapterKey: cloudDocId,
          versionId: ver.id,
          versionCode: ver.code,
          bookId: book.id,
          bookOrder,
          chapter,
          verses: curList.slice(0, 200),
          isActive: true,
          ownerId: currentUser.uid,
          updatedAt: serverTimestamp(),
        });
      }
      await saveCachedBibleChapter(verCode, bookOrder, chapter, curList);
      await appendAuditLog(currentUser, 'UPDATE_BIBLE_VERSE', 'Bibles', verseId);
      return {
        handled: true,
        data: {
          ok: true,
          verse: {
            id: verseId,
            version_id: ver?.id || `ver_${verCode}`,
            book_id: book?.id || `book_${verCode}_${bookOrder}`,
            chapter,
            verse: verseNum,
            text: nextText,
          },
        } as unknown as T,
      };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.WRITE, `bibleChapters/${cloudDocId}`);
    }
  }

  return { handled: false };
}
