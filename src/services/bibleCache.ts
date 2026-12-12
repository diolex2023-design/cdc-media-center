import {
  BIBLE_VERSIONS_CATALOG,
  CANONICAL_BIBLE_BOOKS,
  normalizeBibleText,
  TOTAL_BIBLE_CHAPTERS,
} from '../../shared/bibleCatalog';
import { apiFetch, getAuthToken, isCloudModeEnabled } from './api';

export interface CachedVerseEntry {
  verse: number;
  text: string;
}

export interface BundledBiblePackage {
  version: string;
  books: Record<string, Record<string, Array<[number, string]>>>;
}

export interface BibleVersionUsageRecord {
  code: string;
  lastUsedAt: string;
  useCount: number;
}

export interface BibleVersionCacheStats {
  versionCode: string;
  cachedChapters: number;
  totalChapters: number;
  cachedBooks: number;
  totalBooks: number;
  isComplete: boolean;
  percent: number;
}

export interface BibleDownloadProgress {
  versionCode: string;
  completedBooks: number;
  totalBooks: number;
  completedChapters: number;
  totalChapters: number;
  currentBookName: string;
  status: 'downloading' | 'completed' | 'cancelled' | 'error';
  error?: string;
}

export interface BiblePhraseSearchResult {
  id: string;
  versionId: string;
  versionCode: string;
  bookId: string;
  bookOrder: number;
  bookName: string;
  chapter: number;
  verse: number;
  text: string;
  reference: string;
  score: number;
}

const BIBLE_IDB_NAME = 'cdc_cloud_bible_cache_v1';
const BIBLE_IDB_CHAPTERS_STORE = 'chapters';
const BIBLE_IDB_META_STORE = 'meta';
const VERSION_HISTORY_LS_KEY = 'cdc_bible_version_history_v1';
const BUNDLED_CODES = new Set(['RVR1960', 'NVI', 'DHH', 'NTV']);

interface StoredVersionHistory {
  lastSelectedCode: string;
  entries: Record<string, BibleVersionUsageRecord>;
}

interface IndexedVerseRow {
  bookOrder: number;
  chapter: number;
  verse: number;
  text: string;
  norm: string;
}

const memorySearchIndex = new Map<string, IndexedVerseRow[]>();
const bundledPackageMemory = new Map<string, BundledBiblePackage>();
const inFlightBundleLoads = new Map<string, Promise<BundledBiblePackage | null>>();
const inFlightIdbHydrations = new Map<string, Promise<void>>();
const subscribers = new Set<() => void>();
const activeDownloads = new Map<string, Promise<BibleVersionCacheStats>>();
let preloadStarted = false;

export function normalizeCanonicalBibleCode(versionCode: string): string {
  const upper = String(versionCode || '').trim().toUpperCase();
  if (upper === 'RV1960') return 'RVR1960';
  return upper;
}

export function isBundledBibleVersion(versionCode: string): boolean {
  return BUNDLED_CODES.has(normalizeCanonicalBibleCode(versionCode));
}

function notifySubscribers() {
  for (const cb of subscribers) {
    try {
      cb();
    } catch {
      // ignore subscriber failure
    }
  }
}

export function subscribeBibleCacheUpdates(listener: () => void): () => void {
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}

// ----------------------------------------------------------------------------
// 1. VERSION SELECTION HISTORY (LOCAL PERSISTENCE)
// ----------------------------------------------------------------------------

function readHistoryState(): StoredVersionHistory {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { lastSelectedCode: '', entries: {} };
    }
    const raw = window.localStorage.getItem(VERSION_HISTORY_LS_KEY);
    if (!raw) return { lastSelectedCode: '', entries: {} };
    const parsed = JSON.parse(raw) as Partial<StoredVersionHistory>;
    return {
      lastSelectedCode: typeof parsed.lastSelectedCode === 'string' ? parsed.lastSelectedCode.toUpperCase() : '',
      entries: parsed.entries && typeof parsed.entries === 'object' ? parsed.entries : {},
    };
  } catch {
    return { lastSelectedCode: '', entries: {} };
  }
}

function writeHistoryState(next: StoredVersionHistory): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(VERSION_HISTORY_LS_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage quota or private browsing errors
  }
}

export function recordBibleVersionChoice(versionCode: string): void {
  const code = normalizeCanonicalBibleCode(versionCode);
  if (!code) return;
  const cur = readHistoryState();
  const prev = cur.entries[code];
  const next: StoredVersionHistory = {
    lastSelectedCode: code,
    entries: {
      ...cur.entries,
      [code]: {
        code,
        lastUsedAt: new Date().toISOString(),
        useCount: (prev?.useCount || 0) + 1,
      },
    },
  };
  writeHistoryState(next);
  notifySubscribers();
}

export function getRememberedBibleVersionCode(): string {
  return readHistoryState().lastSelectedCode;
}

export function getBibleVersionHistory(): BibleVersionUsageRecord[] {
  const state = readHistoryState();
  return Object.values(state.entries).sort((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt));
}

// ----------------------------------------------------------------------------
// 2. INDEXEDDB CHAPTER, BOOK & META STORE
// ----------------------------------------------------------------------------

export function openBibleCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB no disponible'));
      return;
    }
    const req = indexedDB.open(BIBLE_IDB_NAME, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(BIBLE_IDB_CHAPTERS_STORE)) {
        db.createObjectStore(BIBLE_IDB_CHAPTERS_STORE);
      }
      if (!db.objectStoreNames.contains(BIBLE_IDB_META_STORE)) {
        db.createObjectStore(BIBLE_IDB_META_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getIdbMeta<T = unknown>(key: string): Promise<T | null> {
  try {
    const db = await openBibleCacheDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(BIBLE_IDB_META_STORE, 'readonly');
      const req = tx.objectStore(BIBLE_IDB_META_STORE).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function setIdbMeta(key: string, value: unknown): Promise<void> {
  try {
    const db = await openBibleCacheDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(BIBLE_IDB_META_STORE, 'readwrite');
      tx.objectStore(BIBLE_IDB_META_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore meta storage failure
  }
}

export function makeBibleChapterCacheKey(versionCode: string, bookOrder: number, chapter: number): string {
  return `${normalizeCanonicalBibleCode(versionCode)}:${Number(bookOrder)}:${Number(chapter)}`;
}

// ----------------------------------------------------------------------------
// 3. BUNDLED COMPLETE BIBLES (RVR1960, NVI, DHH, NTV)
// ----------------------------------------------------------------------------

function buildSearchRowsFromPackage(pkg: BundledBiblePackage): IndexedVerseRow[] {
  const rows: IndexedVerseRow[] = [];
  const books = pkg.books || {};
  const bookOrders = Object.keys(books)
    .map(Number)
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);

  for (const bookOrder of bookOrders) {
    const chaptersMap = books[String(bookOrder)] || {};
    const chNums = Object.keys(chaptersMap)
      .map(Number)
      .filter((n) => Number.isFinite(n))
      .sort((a, b) => a - b);
    for (const ch of chNums) {
      const pairs = chaptersMap[String(ch)] || [];
      for (const pair of pairs) {
        if (!Array.isArray(pair) || pair.length < 2) continue;
        const verse = Number(pair[0]);
        const text = String(pair[1] || '');
        if (!Number.isFinite(verse) || !text) continue;
        rows.push({
          bookOrder,
          chapter: ch,
          verse,
          text,
          norm: normalizeBibleText(text),
        });
      }
    }
  }
  return rows;
}

export async function ensureBundledBiblePackage(versionCode: string): Promise<BundledBiblePackage | null> {
  const code = normalizeCanonicalBibleCode(versionCode);
  if (!BUNDLED_CODES.has(code)) return null;

  const mem = bundledPackageMemory.get(code);
  if (mem) return mem;

  const pending = inFlightBundleLoads.get(code);
  if (pending) return pending;

  const task = (async () => {
    try {
      let pkg: BundledBiblePackage | null = null;

      if (typeof DecompressionStream !== 'undefined') {
        const gzRes = await fetch(`/bibles/${encodeURIComponent(code)}.json.gz`, {
          cache: 'force-cache',
        });
        if (gzRes.ok && gzRes.body) {
          const decompressed = gzRes.body.pipeThrough(new DecompressionStream('gzip'));
          pkg = (await new Response(decompressed).json()) as BundledBiblePackage;
        }
      }

      if (!pkg) {
        const res = await fetch(`/bibles/${encodeURIComponent(code)}.json`, {
          cache: 'force-cache',
        });
        if (res.ok) {
          pkg = (await res.json()) as BundledBiblePackage;
        }
      }

      if (!pkg?.books || typeof pkg.books !== 'object') return null;

      bundledPackageMemory.set(code, pkg);
      if (!memorySearchIndex.has(code)) {
        memorySearchIndex.set(code, buildSearchRowsFromPackage(pkg));
      }

      // Persist all 1,189 chapters in background into IndexedDB without blocking caller
      void hydrateBundledBibleToIdb(code, pkg);
      return pkg;
    } catch {
      return null;
    } finally {
      inFlightBundleLoads.delete(code);
    }
  })();

  inFlightBundleLoads.set(code, task);
  return task;
}

export async function hydrateBundledBibleToIdb(
  versionCode: string,
  preloadedPkg?: BundledBiblePackage
): Promise<void> {
  const code = normalizeCanonicalBibleCode(versionCode);
  if (!BUNDLED_CODES.has(code)) return;
  if (inFlightIdbHydrations.has(code)) {
    return inFlightIdbHydrations.get(code)!;
  }

  const task = (async () => {
    try {
      const alreadyIndexed = await getIdbMeta<boolean>(`bundle_indexed_v1:${code}`);
      const existingKeys = await getCachedChapterKeysForVersion(code);
      if (alreadyIndexed && existingKeys.length >= TOTAL_BIBLE_CHAPTERS) {
        return;
      }

      const pkg = preloadedPkg || (await ensureBundledBiblePackage(code));
      if (!pkg?.books) return;

      const existingSet = new Set(existingKeys);
      const pendingEntries: Array<{ key: string; verses: CachedVerseEntry[] }> = [];

      for (const [bStr, chaptersObj] of Object.entries(pkg.books)) {
        const bOrder = Number(bStr);
        if (!Number.isFinite(bOrder) || !chaptersObj) continue;
        for (const [chStr, tuples] of Object.entries(chaptersObj)) {
          const ch = Number(chStr);
          if (!Number.isFinite(ch) || !Array.isArray(tuples) || tuples.length === 0) continue;
          const key = makeBibleChapterCacheKey(code, bOrder, ch);
          if (existingSet.has(key)) continue; // Preserve user-edited chapters already in IDB
          pendingEntries.push({
            key,
            verses: tuples.map((t) => ({ verse: Number(t[0]), text: String(t[1] || '') })),
          });
        }
      }

      if (pendingEntries.length > 0) {
        const db = await openBibleCacheDb();
        const BATCH_SIZE = 320;
        for (let i = 0; i < pendingEntries.length; i += BATCH_SIZE) {
          const slice = pendingEntries.slice(i, i + BATCH_SIZE);
          await new Promise<void>((resolve) => {
            const tx = db.transaction(BIBLE_IDB_CHAPTERS_STORE, 'readwrite');
            const store = tx.objectStore(BIBLE_IDB_CHAPTERS_STORE);
            for (const item of slice) {
              store.put(item.verses, item.key);
            }
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
          });
          await new Promise((r) => window.setTimeout(r, 15));
        }
      }

      await setIdbMeta(`bundle_indexed_v1:${code}`, true);
      notifySubscribers();
    } catch {
      // Non-fatal; bundled JSON in memory & runtime SW cache still serves everything
    } finally {
      inFlightIdbHydrations.delete(code);
    }
  })();

  inFlightIdbHydrations.set(code, task);
  return task;
}

export function preloadActiveBundledBible(): void {
  if (preloadStarted || typeof window === 'undefined') return;
  preloadStarted = true;

  const run = async () => {
    const remembered = normalizeCanonicalBibleCode(getRememberedBibleVersionCode());
    const activeCode = BUNDLED_CODES.has(remembered) ? remembered : 'RVR1960';
    await hydrateBundledBibleToIdb(activeCode);
  };

  window.setTimeout(() => {
    void run();
  }, 600);
}

export const preloadAllBundledBibles = preloadActiveBundledBible;

export async function getBundledBibleChapter(
  versionCode: string,
  bookOrder: number,
  chapter: number
): Promise<CachedVerseEntry[] | null> {
  const code = normalizeCanonicalBibleCode(versionCode);
  if (!BUNDLED_CODES.has(code)) return null;
  const pkg = await ensureBundledBiblePackage(code);
  const rawTuples = pkg?.books?.[String(Number(bookOrder))]?.[String(Number(chapter))];
  if (!Array.isArray(rawTuples) || rawTuples.length === 0) return null;
  return rawTuples
    .map((pair) => ({ verse: Number(pair[0]), text: String(pair[1] || '') }))
    .filter((v) => Number.isFinite(v.verse) && v.text.length > 0)
    .sort((a, b) => a.verse - b.verse);
}

export async function getBundledBibleBook(
  versionCode: string,
  bookOrder: number
): Promise<Record<number, CachedVerseEntry[]> | null> {
  const code = normalizeCanonicalBibleCode(versionCode);
  if (!BUNDLED_CODES.has(code)) return null;
  const pkg = await ensureBundledBiblePackage(code);
  const bookObj = pkg?.books?.[String(Number(bookOrder))];
  if (!bookObj || typeof bookObj !== 'object') return null;
  const out: Record<number, CachedVerseEntry[]> = {};
  for (const [chStr, tuples] of Object.entries(bookObj)) {
    const ch = Number(chStr);
    if (!Number.isFinite(ch) || !Array.isArray(tuples) || tuples.length === 0) continue;
    out[ch] = tuples
      .map((pair) => ({ verse: Number(pair[0]), text: String(pair[1] || '') }))
      .sort((a, b) => a.verse - b.verse);
  }
  return Object.keys(out).length > 0 ? out : null;
}

export async function getCachedBibleChapterFromIdbOnly(
  versionCode: string,
  bookOrder: number,
  chapter: number
): Promise<CachedVerseEntry[] | null> {
  const key = makeBibleChapterCacheKey(versionCode, bookOrder, chapter);
  try {
    const db = await openBibleCacheDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(BIBLE_IDB_CHAPTERS_STORE, 'readonly');
      const req = tx.objectStore(BIBLE_IDB_CHAPTERS_STORE).get(key);
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function getCachedBibleChapter(
  versionCode: string,
  bookOrder: number,
  chapter: number
): Promise<CachedVerseEntry[] | null> {
  const fromIdb = await getCachedBibleChapterFromIdbOnly(versionCode, bookOrder, chapter);
  if (fromIdb && fromIdb.length > 0) return fromIdb;
  if (isBundledBibleVersion(versionCode)) {
    return getBundledBibleChapter(versionCode, bookOrder, chapter);
  }
  return null;
}

export async function saveCachedBibleChapter(
  versionCode: string,
  bookOrder: number,
  chapter: number,
  verses: CachedVerseEntry[]
): Promise<void> {
  if (!Array.isArray(verses) || verses.length === 0) return;
  const code = normalizeCanonicalBibleCode(versionCode);
  const key = makeBibleChapterCacheKey(code, bookOrder, chapter);
  try {
    const db = await openBibleCacheDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(BIBLE_IDB_CHAPTERS_STORE, 'readwrite');
      tx.objectStore(BIBLE_IDB_CHAPTERS_STORE).put(
        verses.map((v) => ({ verse: Number(v.verse), text: String(v.text || '') })),
        key
      );
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    memorySearchIndex.delete(code);
    notifySubscribers();
  } catch {
    // ignore quota issues
  }
}

export async function saveCachedBibleBook(
  versionCode: string,
  bookOrder: number,
  chaptersMap: Record<string | number, CachedVerseEntry[]>
): Promise<number> {
  const code = normalizeCanonicalBibleCode(versionCode);
  const entries = Object.entries(chaptersMap).filter(([, vs]) => Array.isArray(vs) && vs.length > 0);
  if (entries.length === 0) return 0;

  try {
    const db = await openBibleCacheDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(BIBLE_IDB_CHAPTERS_STORE, 'readwrite');
      const store = tx.objectStore(BIBLE_IDB_CHAPTERS_STORE);
      for (const [chKey, verses] of entries) {
        const ch = Number(chKey);
        if (!Number.isFinite(ch) || ch < 1) continue;
        store.put(
          verses.map((v) => ({ verse: Number(v.verse), text: String(v.text || '') })),
          makeBibleChapterCacheKey(code, bookOrder, ch)
        );
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    memorySearchIndex.delete(code);
    notifySubscribers();
    return entries.length;
  } catch {
    return 0;
  }
}

export async function saveCachedBibleChaptersBulk(
  items: Array<{
    versionCode: string;
    bookOrder: number;
    chapter: number;
    verses: CachedVerseEntry[];
  }>
): Promise<number> {
  const validItems = items.filter((item) => Array.isArray(item.verses) && item.verses.length > 0);
  if (validItems.length === 0) return 0;

  const touchedCodes = new Set<string>();
  try {
    const db = await openBibleCacheDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(BIBLE_IDB_CHAPTERS_STORE, 'readwrite');
      const store = tx.objectStore(BIBLE_IDB_CHAPTERS_STORE);
      for (const item of validItems) {
        const code = normalizeCanonicalBibleCode(item.versionCode);
        const ch = Number(item.chapter);
        const bo = Number(item.bookOrder);
        if (!code || !Number.isFinite(bo) || bo < 1 || !Number.isFinite(ch) || ch < 1) continue;
        touchedCodes.add(code);
        store.put(
          item.verses.map((v) => ({ verse: Number(v.verse), text: String(v.text || '') })),
          makeBibleChapterCacheKey(code, bo, ch)
        );
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
    for (const code of touchedCodes) {
      memorySearchIndex.delete(code);
    }
    notifySubscribers();
    return validItems.length;
  } catch {
    return 0;
  }
}

export async function getCachedChapterKeysForVersion(versionCode: string): Promise<string[]> {
  const code = normalizeCanonicalBibleCode(versionCode);
  try {
    const db = await openBibleCacheDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(BIBLE_IDB_CHAPTERS_STORE, 'readonly');
      const range = IDBKeyRange.bound(`${code}:`, `${code}:\uffff`);
      const req = tx.objectStore(BIBLE_IDB_CHAPTERS_STORE).getAllKeys(range);
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result.map(String) : []);
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function getCachedVersionStats(versionCode: string): Promise<BibleVersionCacheStats> {
  const code = normalizeCanonicalBibleCode(versionCode);
  if (BUNDLED_CODES.has(code)) {
    return {
      versionCode: code,
      cachedChapters: TOTAL_BIBLE_CHAPTERS,
      totalChapters: TOTAL_BIBLE_CHAPTERS,
      cachedBooks: CANONICAL_BIBLE_BOOKS.length,
      totalBooks: CANONICAL_BIBLE_BOOKS.length,
      isComplete: true,
      percent: 100,
    };
  }

  const keys = await getCachedChapterKeysForVersion(code);
  const bookSet = new Set<number>();
  for (const k of keys) {
    const parts = k.split(':');
    const order = Number(parts[1]);
    if (Number.isFinite(order) && order >= 1) bookSet.add(order);
  }
  const cachedChapters = Math.min(TOTAL_BIBLE_CHAPTERS, keys.length);
  const percent = Math.min(100, Math.round((cachedChapters / TOTAL_BIBLE_CHAPTERS) * 100));
  return {
    versionCode: code,
    cachedChapters,
    totalChapters: TOTAL_BIBLE_CHAPTERS,
    cachedBooks: bookSet.size,
    totalBooks: CANONICAL_BIBLE_BOOKS.length,
    isComplete: cachedChapters >= TOTAL_BIBLE_CHAPTERS,
    percent,
  };
}

export async function getAllCachedVersionStats(
  codes: string[] = BIBLE_VERSIONS_CATALOG.map((v) => v.code)
): Promise<Record<string, BibleVersionCacheStats>> {
  const result: Record<string, BibleVersionCacheStats> = {};
  await Promise.all(
    codes.map(async (c) => {
      const upper = normalizeCanonicalBibleCode(c);
      result[upper] = await getCachedVersionStats(upper);
    })
  );
  return result;
}

// ----------------------------------------------------------------------------
// 4. FULL-BIBLE DOWNLOADER / HYDRATOR (KEPT FOR BACKWARD COMPATIBILITY)
// ----------------------------------------------------------------------------

async function fetchBookFromEndpoint(
  versionCode: string,
  bookOrder: number,
  signal?: AbortSignal
): Promise<Record<number, CachedVerseEntry[]> | null> {
  if (isBundledBibleVersion(versionCode)) {
    const fromBundle = await getBundledBibleBook(versionCode, bookOrder);
    if (fromBundle) return fromBundle;
  }

  const bookSpec = CANONICAL_BIBLE_BOOKS.find((b) => b.order === bookOrder);
  const expectedChapters = bookSpec?.chapters || 0;
  let cloudChapters: Record<number, CachedVerseEntry[]> = {};

  if (isCloudModeEnabled()) {
    try {
      const { fetchCloudBibleBookForCache } = await import('./firebaseCloud');
      cloudChapters = await fetchCloudBibleBookForCache(versionCode, bookOrder);
      if (expectedChapters > 0 && Object.keys(cloudChapters).length >= expectedChapters) {
        return cloudChapters;
      }
    } catch {
      // Fallback cleanly to serverless endpoint
    }
  }

  const headers: Record<string, string> = {};
  const token = getAuthToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  try {
    const url = `/api/bibles/chapter?versionCode=${encodeURIComponent(versionCode)}&bookOrder=${bookOrder}&scope=book`;
    const res = await fetch(url, { headers, signal });
    if (res.ok) {
      const data = await res.json();
      if (data?.chapters && typeof data.chapters === 'object' && Object.keys(data.chapters).length > 0) {
        return { ...(data.chapters as Record<number, CachedVerseEntry[]>), ...cloudChapters };
      }
    }
  } catch (err: any) {
    if (err?.name === 'AbortError') throw err;
  }

  return Object.keys(cloudChapters).length > 0 ? cloudChapters : null;
}

export async function downloadFullBibleVersion(options: {
  versionCode: string;
  versionId?: string;
  booksForVersion?: Array<{ id: string; book_order: number; chapters_count: number; name: string }>;
  signal?: AbortSignal;
  onProgress?: (progress: BibleDownloadProgress) => void;
}): Promise<BibleVersionCacheStats> {
  const code = normalizeCanonicalBibleCode(options.versionCode);
  if (BUNDLED_CODES.has(code)) {
    await hydrateBundledBibleToIdb(code);
    options.onProgress?.({
      versionCode: code,
      completedBooks: CANONICAL_BIBLE_BOOKS.length,
      totalBooks: CANONICAL_BIBLE_BOOKS.length,
      completedChapters: TOTAL_BIBLE_CHAPTERS,
      totalChapters: TOTAL_BIBLE_CHAPTERS,
      currentBookName: 'Completa',
      status: 'completed',
    });
    return getCachedVersionStats(code);
  }

  if (activeDownloads.has(code)) {
    return activeDownloads.get(code)!;
  }

  const task = (async () => {
    const existingKeys = new Set(await getCachedChapterKeysForVersion(code));
    const booksToCheck = CANONICAL_BIBLE_BOOKS.map((spec) => {
      const mapped = options.booksForVersion?.find((b) => Number(b.book_order) === spec.order);
      return {
        order: spec.order,
        name: spec.name,
        chapters: spec.chapters,
        bookId: mapped?.id || `book_${code}_${spec.order}`,
      };
    });

    const cachedByBook = new Map<number, Set<number>>();
    for (const k of existingKeys) {
      const parts = k.split(':');
      const bOrder = Number(parts[1]);
      const ch = Number(parts[2]);
      if (!Number.isFinite(bOrder) || !Number.isFinite(ch)) continue;
      let set = cachedByBook.get(bOrder);
      if (!set) {
        set = new Set();
        cachedByBook.set(bOrder, set);
      }
      set.add(ch);
    }

    const pendingBooks = booksToCheck.filter((b) => {
      const have = cachedByBook.get(b.order)?.size || 0;
      return have < b.chapters;
    });

    let completedBooks = booksToCheck.length - pendingBooks.length;
    let completedChapters = existingKeys.size;

    const emit = (currentBookName: string, status: BibleDownloadProgress['status'], error?: string) => {
      options.onProgress?.({
        versionCode: code,
        completedBooks,
        totalBooks: booksToCheck.length,
        completedChapters: Math.min(TOTAL_BIBLE_CHAPTERS, completedChapters),
        totalChapters: TOTAL_BIBLE_CHAPTERS,
        currentBookName,
        status,
        error,
      });
    };

    if (pendingBooks.length === 0) {
      emit('Completa', 'completed');
      return getCachedVersionStats(code);
    }

    emit(pendingBooks[0].name, 'downloading');

    let idx = 0;
    let failedBooks = 0;
    const concurrency = 4;

    const worker = async () => {
      while (idx < pendingBooks.length) {
        if (options.signal?.aborted) return;
        const book = pendingBooks[idx++];
        emit(book.name, 'downloading');

        let chaptersMap = await fetchBookFromEndpoint(code, book.order, options.signal);

        if (!chaptersMap && options.versionId) {
          const fallbackMap: Record<number, CachedVerseEntry[]> = {};
          const existingSet = cachedByBook.get(book.order) || new Set<number>();
          for (let ch = 1; ch <= book.chapters; ch++) {
            if (options.signal?.aborted) return;
            if (existingSet.has(ch)) continue;
            try {
              const params = new URLSearchParams({
                versionId: options.versionId,
                bookId: book.bookId,
                chapter: String(ch),
              });
              const res = await apiFetch(`/api/bibles/chapter?${params.toString()}`);
              if (Array.isArray(res?.verses) && res.verses.length > 0) {
                fallbackMap[ch] = res.verses.map((v: any) => ({ verse: Number(v.verse), text: String(v.text || '') }));
              }
            } catch {
              // continue trying remaining chapters
            }
          }
          if (Object.keys(fallbackMap).length > 0) {
            chaptersMap = fallbackMap;
          }
        }

        if (chaptersMap && Object.keys(chaptersMap).length > 0) {
          const beforeCount = cachedByBook.get(book.order)?.size || 0;
          await saveCachedBibleBook(code, book.order, chaptersMap);
          const nextSet = new Set(cachedByBook.get(book.order) || []);
          for (const chStr of Object.keys(chaptersMap)) {
            nextSet.add(Number(chStr));
          }
          cachedByBook.set(book.order, nextSet);
          completedChapters += Math.max(0, nextSet.size - beforeCount);
          completedBooks++;
        } else {
          failedBooks++;
        }
        emit(book.name, 'downloading');
      }
    };

    try {
      await Promise.all(Array.from({ length: Math.min(concurrency, pendingBooks.length) }, () => worker()));
      if (options.signal?.aborted) {
        emit('Descarga pausada', 'cancelled');
      } else if (failedBooks > 0 && completedChapters < TOTAL_BIBLE_CHAPTERS) {
        emit(
          'Parcialmente descargada',
          'error',
          `No se pudieron cargar ${failedBooks} libro(s).`
        );
      } else {
        emit('Completa', 'completed');
      }
    } catch (err: any) {
      if (err?.name === 'AbortError' || options.signal?.aborted) {
        emit('Descarga pausada', 'cancelled');
      } else {
        emit('Error de red', 'error', 'No se pudo completar la operación.');
      }
    }

    return getCachedVersionStats(code);
  })().finally(() => {
    activeDownloads.delete(code);
  });

  activeDownloads.set(code, task);
  return task;
}

// ----------------------------------------------------------------------------
// 5. PHRASE & KEYWORD SEARCH ACROSS ALL 1,189 CHAPTERS
// ----------------------------------------------------------------------------

async function loadVersionIndexForSearch(versionCode: string): Promise<IndexedVerseRow[]> {
  const code = normalizeCanonicalBibleCode(versionCode);
  const cachedMem = memorySearchIndex.get(code);
  if (cachedMem && cachedMem.length > 0) return cachedMem;

  if (BUNDLED_CODES.has(code)) {
    const pkg = await ensureBundledBiblePackage(code);
    if (pkg) {
      const memAfter = memorySearchIndex.get(code);
      if (memAfter && memAfter.length > 0) return memAfter;
    }
  }

  const rows: IndexedVerseRow[] = [];
  try {
    const db = await openBibleCacheDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(BIBLE_IDB_CHAPTERS_STORE, 'readonly');
      const store = tx.objectStore(BIBLE_IDB_CHAPTERS_STORE);
      const range = IDBKeyRange.bound(`${code}:`, `${code}:\uffff`);
      const req = store.openCursor(range);
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) {
          resolve();
          return;
        }
        const keyParts = String(cursor.key).split(':');
        const bookOrder = Number(keyParts[1]);
        const chapter = Number(keyParts[2]);
        const verses = Array.isArray(cursor.value) ? (cursor.value as CachedVerseEntry[]) : [];
        if (Number.isFinite(bookOrder) && Number.isFinite(chapter)) {
          for (const v of verses) {
            const txt = String(v.text || '');
            if (!txt) continue;
            rows.push({
              bookOrder,
              chapter,
              verse: Number(v.verse),
              text: txt,
              norm: normalizeBibleText(txt),
            });
          }
        }
        cursor.continue();
      };
      req.onerror = () => resolve();
    });
  } catch {
    // ignore
  }

  memorySearchIndex.set(code, rows);
  return rows;
}

export async function searchBiblePhrasesOffline(options: {
  query: string;
  versionCode: string;
  versionId: string;
  books: Array<{ id: string; version_id: string; name: string; book_order: number }>;
  extraVerses?: Array<{ id?: string; version_id: string; book_id: string; chapter: number; verse: number; text: string }>;
  maxResults?: number;
}): Promise<{ results: BiblePhraseSearchResult[]; searchedChapters: number }> {
  const normQuery = normalizeBibleText(options.query);
  if (normQuery.length < 2) return { results: [], searchedChapters: 0 };

  const words = normQuery.split(/\s+/).filter((w) => w.length >= 2);
  if (words.length === 0) return { results: [], searchedChapters: 0 };

  const upperCode = normalizeCanonicalBibleCode(options.versionCode);
  const maxResults = options.maxResults ?? 40;

  const bookByOrder = new Map<number, { id: string; name: string }>();
  const bookOrderById = new Map<string, number>();

  for (const b of options.books) {
    if (b.version_id === options.versionId) {
      bookByOrder.set(Number(b.book_order), { id: b.id, name: b.name });
      bookOrderById.set(b.id, Number(b.book_order));
    }
  }

  const indexRows = await loadVersionIndexForSearch(upperCode);
  const searchedChapterKeys = new Set<string>();
  const seenVerseKeys = new Set<string>();
  const scored: BiblePhraseSearchResult[] = [];

  const scoreAndPush = (
    bookOrder: number,
    chapter: number,
    verse: number,
    text: string,
    norm: string,
    explicitId?: string
  ) => {
    const dedupKey = `${bookOrder}:${chapter}:${verse}`;
    if (seenVerseKeys.has(dedupKey)) return;
    seenVerseKeys.add(dedupKey);
    searchedChapterKeys.add(`${bookOrder}:${chapter}`);

    const exactPhrase = norm.includes(normQuery);
    const allWords = exactPhrase || words.every((w) => norm.includes(w));
    if (!allWords) return;

    const bookMeta = bookByOrder.get(bookOrder);
    const canonical = CANONICAL_BIBLE_BOOKS.find((b) => b.order === bookOrder);
    const bookName = bookMeta?.name || canonical?.name || `Libro ${bookOrder}`;
    const bookId = bookMeta?.id || `book_${upperCode}_${bookOrder}`;
    const score = (exactPhrase ? 100 : 40) + (norm.startsWith(normQuery) ? 15 : 0);

    scored.push({
      id: explicitId || `vs_${upperCode}_${bookOrder}_${chapter}_${verse}`,
      versionId: options.versionId,
      versionCode: upperCode,
      bookId,
      bookOrder,
      bookName,
      chapter,
      verse,
      text,
      reference: `${bookName} ${chapter}:${verse} (${upperCode})`,
      score,
    });
  };

  // 1. Check in-memory customized/loaded verses first so user edits override base text
  if (Array.isArray(options.extraVerses)) {
    for (const ev of options.extraVerses) {
      if (ev.version_id !== options.versionId) continue;
      const bOrder = bookOrderById.get(ev.book_id);
      if (!bOrder) continue;
      const text = String(ev.text || '');
      if (!text) continue;
      const norm = normalizeBibleText(text);
      searchedChapterKeys.add(`${bOrder}:${ev.chapter}`);
      if (norm.includes(normQuery) || words.every((w) => norm.includes(w))) {
        scoreAndPush(bOrder, Number(ev.chapter), Number(ev.verse), text, norm, ev.id);
      }
    }
  }

  // 2. Search complete canonical Bible index (all 1,189 chapters)
  for (const row of indexRows) {
    searchedChapterKeys.add(`${row.bookOrder}:${row.chapter}`);
    const exactPhrase = row.norm.includes(normQuery);
    if (exactPhrase || words.every((w) => row.norm.includes(w))) {
      scoreAndPush(row.bookOrder, row.chapter, row.verse, row.text, row.norm);
    }
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      a.bookOrder - b.bookOrder ||
      a.chapter - b.chapter ||
      a.verse - b.verse
  );

  return {
    results: scored.slice(0, maxResults),
    searchedChapters: searchedChapterKeys.size,
  };
}
