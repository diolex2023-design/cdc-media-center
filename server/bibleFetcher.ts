import fs from 'fs';
import path from 'path';
import { CANONICAL_BIBLE_BOOKS } from '../shared/bibleCatalog';

export interface FetchedBibleVerse {
  verse: number;
  text: string;
}

interface BundledBibleJson {
  version?: string;
  books?: Record<string, Record<string, Array<[number, string]>>>;
}

const bundledServerCache = new Map<string, CachedTranslationIndex>();

function loadBundledServerTranslation(versionCode: string): CachedTranslationIndex | null {
  const upperCode = String(versionCode || '').trim().toUpperCase();
  const normalizedCode = upperCode === 'RV1960' ? 'RVR1960' : upperCode;
  if (bundledServerCache.has(normalizedCode)) {
    return bundledServerCache.get(normalizedCode)!;
  }

  const candidatePaths = [
    path.resolve(process.cwd(), 'public', 'bibles', `${normalizedCode}.json`),
    path.resolve(process.cwd(), 'dist', 'bibles', `${normalizedCode}.json`),
  ];

  for (const filePath of candidatePaths) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as BundledBibleJson;
      if (!raw?.books || typeof raw.books !== 'object') continue;
      const booksMap: CachedTranslationIndex = new Map();
      for (const [bOrderStr, chaptersObj] of Object.entries(raw.books)) {
        const bOrder = Number(bOrderStr);
        if (!Number.isFinite(bOrder) || !chaptersObj || typeof chaptersObj !== 'object') continue;
        const chMap = new Map<number, FetchedBibleVerse[]>();
        for (const [chStr, tuples] of Object.entries(chaptersObj)) {
          const chNum = Number(chStr);
          if (!Number.isFinite(chNum) || !Array.isArray(tuples)) continue;
          const verses: FetchedBibleVerse[] = [];
          for (const pair of tuples) {
            if (!Array.isArray(pair) || pair.length < 2) continue;
            const vNum = Number(pair[0]);
            const vTxt = String(pair[1] || '').trim();
            if (Number.isFinite(vNum) && vTxt) {
              verses.push({ verse: vNum, text: vTxt });
            }
          }
          if (verses.length > 0) {
            verses.sort((a, b) => a.verse - b.verse);
            chMap.set(chNum, verses);
          }
        }
        if (chMap.size > 0) {
          booksMap.set(bOrder, chMap);
        }
      }
      if (booksMap.size > 0) {
        bundledServerCache.set(normalizedCode, booksMap);
        return booksMap;
      }
    } catch {
      // Try next candidate path
    }
  }
  return null;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/g, ' ')
    .replace(/&laquo;/g, '«')
    .replace(/&raquo;/g, '»')
    .replace(/&ldquo;/g, '“')
    .replace(/&rdquo;/g, '”')
    .replace(/&lsquo;/g, '‘')
    .replace(/&rsquo;/g, '’')
    .replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–')
    .replace(/&hellip;/g, '…')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));
}

function cleanVerseText(raw: string): string {
  return decodeHtmlEntities(raw)
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?»”])/g, '$1')
    .replace(/([«“])\s+/g, '$1')
    .trim();
}

function extractBibleGatewayVerses(html: string): FetchedBibleVerse[] {
  const startIdx = html.indexOf('<div class="passage-text">');
  const slice = startIdx >= 0 ? html.slice(startIdx) : html;
  const endIdx = slice.search(/<div class=["'](?:footnotes|crossrefs|passage-scroller)["']/i);
  let block = endIdx > 0 ? slice.slice(0, endIdx) : slice;
  block = block.replace(/<h[1-6][^>]*>[\s\S]*?<\/h[1-6]>/gi, '');

  const verseMap = new Map<number, string>();
  const markerRe = /<span\b[^>]*class="[^"]*\btext [A-Za-z0-9]+-\d+-(\d+)\b[^"]*"[^>]*>/g;
  let match: RegExpExecArray | null;

  while ((match = markerRe.exec(block)) !== null) {
    const vNum = Number(match[1]);
    if (!Number.isFinite(vNum) || vNum <= 0) continue;

    const pos = match.index + match[0].length;
    let depth = 1;
    const tagRe = /<\/?span\b[^>]*>/gi;
    tagRe.lastIndex = pos;
    let tagMatch: RegExpExecArray | null;
    let endPos = block.length;

    while ((tagMatch = tagRe.exec(block)) !== null) {
      if (tagMatch[0].startsWith('</')) depth--;
      else depth++;
      if (depth === 0) {
        endPos = tagMatch.index;
        break;
      }
    }

    const inner = block
      .slice(pos, endPos)
      .replace(/<span[^>]*class=["']chapternum["'][^>]*>[\s\S]*?<\/span>/gi, '')
      .replace(/<sup[^>]*>[\s\S]*?<\/sup>/gi, '')
      .replace(/<[^>]+>/g, ' ');

    const txt = cleanVerseText(inner);
    if (txt) {
      verseMap.set(vNum, (verseMap.get(vNum) ? `${verseMap.get(vNum)} ` : '') + txt);
    }
  }

  return Array.from(verseMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([verse, text]) => ({ verse, text }));
}

function stripInlineBibleMarkup(raw: string): string {
  return String(raw || '')
    .replace(/<S>[\s\S]*?<\/S>/gi, '')
    .replace(/<sup[^>]*>[\s\S]*?<\/sup>/gi, '')
    .replace(/<[^>]+>/g, ' ');
}

const BOLLS_VERSION_MAP: Record<string, string> = {
  RVR1960: 'RV1960',
  RV1960: 'RV1960',
  NTV: 'NTV',
};

type CachedTranslationIndex = Map<number, Map<number, FetchedBibleVerse[]>>;
const translationCache = new Map<string, { expiresAt: number; books: CachedTranslationIndex }>();
const inFlightTranslations = new Map<string, Promise<CachedTranslationIndex | null>>();

async function getCachedBollsTranslation(bollsCode: string): Promise<CachedTranslationIndex | null> {
  const existing = translationCache.get(bollsCode);
  if (existing && existing.expiresAt > Date.now()) {
    return existing.books;
  }

  let pending = inFlightTranslations.get(bollsCode);
  if (!pending) {
    pending = (async () => {
      try {
        const res = await fetch(`https://bolls.life/static/translations/${encodeURIComponent(bollsCode)}.json`, {
          signal: AbortSignal.timeout(20000),
        });
        if (!res.ok) return null;
        const rows = (await res.json()) as Array<{
          book?: number;
          chapter?: number;
          verse?: number;
          text?: string;
        }>;
        if (!Array.isArray(rows) || rows.length === 0) return null;

        const booksMap: CachedTranslationIndex = new Map();
        for (const row of rows) {
          const b = Number(row.book);
          const ch = Number(row.chapter);
          const vs = Number(row.verse);
          if (!Number.isFinite(b) || !Number.isFinite(ch) || !Number.isFinite(vs)) continue;
          const cleaned = cleanVerseText(stripInlineBibleMarkup(String(row.text || '')));
          if (!cleaned) continue;
          let chMap = booksMap.get(b);
          if (!chMap) {
            chMap = new Map();
            booksMap.set(b, chMap);
          }
          let vsArr = chMap.get(ch);
          if (!vsArr) {
            vsArr = [];
            chMap.set(ch, vsArr);
          }
          vsArr.push({ verse: vs, text: cleaned });
        }

        for (const chMap of booksMap.values()) {
          for (const arr of chMap.values()) {
            arr.sort((a, b) => a.verse - b.verse);
          }
        }

        translationCache.set(bollsCode, {
          expiresAt: Date.now() + 30 * 60 * 1000,
          books: booksMap,
        });
        return booksMap;
      } catch {
        return null;
      } finally {
        inFlightTranslations.delete(bollsCode);
      }
    })();
    inFlightTranslations.set(bollsCode, pending);
  }
  return pending;
}

export async function fetchBibleChapterFromSource(
  versionCode: string,
  bookOrder: number,
  chapter: number
): Promise<FetchedBibleVerse[]> {
  const bookSpec = CANONICAL_BIBLE_BOOKS.find((b) => b.order === bookOrder);
  if (!bookSpec) return [];

  const safeChapter = Math.max(1, Math.min(bookSpec.chapters, Math.floor(chapter)));
  const upperCode = versionCode.toUpperCase();

  // 1. Priority: bundled complete local JSON dataset (instant & 100% offline-safe)
  const bundled = loadBundledServerTranslation(upperCode);
  const bundledHit = bundled?.get(bookOrder)?.get(safeChapter);
  if (bundledHit && bundledHit.length > 0) {
    return bundledHit;
  }

  const bollsCode = BOLLS_VERSION_MAP[upperCode];

  // Fast path: cached full translation index
  if (bollsCode) {
    const cachedFull = translationCache.get(bollsCode);
    if (cachedFull && cachedFull.expiresAt > Date.now()) {
      const hit = cachedFull.books.get(bookOrder)?.get(safeChapter);
      if (hit && hit.length > 0) return hit;
    }
  }

  const bgVersionMap: Record<string, string> = {
    RVR1960: 'RVR1960',
    RV1960: 'RVR1960',
    NVI: 'NVI',
    DHH: 'DHH',
    NTV: 'NTV',
  };
  const bgCode = bgVersionMap[upperCode] || upperCode;

  // Fallback source for single chapter: BibleGateway
  try {
    const query = `${bookSpec.engName} ${safeChapter}`;
    const url = `https://www.biblegateway.com/passage/?search=${encodeURIComponent(query)}&version=${encodeURIComponent(
      bgCode
    )}`;
    const res = await fetch(url, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        'Accept-Language': 'es-ES,es;q=0.9',
      },
      signal: AbortSignal.timeout(9000),
    });
    if (res.ok) {
      const html = await res.text();
      const parsed = extractBibleGatewayVerses(html);
      if (parsed.length > 0) return parsed;
    }
  } catch {
    // fall through to backup source
  }

  // Backup source: bolls.life per-chapter
  if (bollsCode) {
    try {
      const url = `https://bolls.life/get-chapter/${encodeURIComponent(bollsCode)}/${bookOrder}/${safeChapter}/`;
      const res = await fetch(url, { signal: AbortSignal.timeout(9000) });
      if (res.ok) {
        const rows = (await res.json()) as Array<{ verse?: number; text?: string }>;
        if (Array.isArray(rows) && rows.length > 0) {
          return rows
            .filter((r) => typeof r.verse === 'number' && typeof r.text === 'string')
            .map((r) => ({
              verse: Number(r.verse),
              text: cleanVerseText(stripInlineBibleMarkup(String(r.text))),
            }))
            .filter((r) => r.text.length > 0)
            .sort((a, b) => a.verse - b.verse);
        }
      }
    } catch {
      // ignore backup error
    }
  }

  return [];
}

/**
 * Fetches all chapters of a book at once so full-Bible caching completes in milliseconds.
 */
export async function fetchBibleBookFromSource(
  versionCode: string,
  bookOrder: number
): Promise<Record<number, FetchedBibleVerse[]>> {
  const bookSpec = CANONICAL_BIBLE_BOOKS.find((b) => b.order === bookOrder);
  if (!bookSpec) return {};

  const upperCode = versionCode.toUpperCase();

  // 1. Priority: bundled complete local JSON dataset
  const bundled = loadBundledServerTranslation(upperCode);
  const bundledBook = bundled?.get(bookOrder);
  if (bundledBook && bundledBook.size > 0) {
    const out: Record<number, FetchedBibleVerse[]> = {};
    for (const [ch, verses] of bundledBook.entries()) {
      out[ch] = verses;
    }
    return out;
  }

  const bollsCode = BOLLS_VERSION_MAP[upperCode];

  if (bollsCode) {
    const booksIndex = await getCachedBollsTranslation(bollsCode);
    const bookMap = booksIndex?.get(bookOrder);
    if (bookMap && bookMap.size > 0) {
      const out: Record<number, FetchedBibleVerse[]> = {};
      for (const [ch, verses] of bookMap.entries()) {
        out[ch] = verses;
      }
      return out;
    }
  }

  const out: Record<number, FetchedBibleVerse[]> = {};
  const totalChapters = bookSpec.chapters;
  const concurrency = 4;
  let nextCh = 1;

  const workers = Array.from({ length: Math.min(concurrency, totalChapters) }, async () => {
    while (nextCh <= totalChapters) {
      const ch = nextCh++;
      const verses = await fetchBibleChapterFromSource(upperCode, bookOrder, ch);
      if (verses.length > 0) {
        out[ch] = verses;
      }
    }
  });
  await Promise.all(workers);

  return out;
}
