export interface CanonicalBibleVersionSpec {
  code: 'RVR1960' | 'NVI' | 'DHH' | 'NTV';
  name: string;
  language: string;
}

export interface CanonicalBibleBookSpec {
  order: number;
  name: string;
  engName: string;
  short: string;
  testament: 'AT' | 'NT';
  chapters: number;
  aliases: string[];
}

export const BIBLE_VERSIONS_CATALOG: CanonicalBibleVersionSpec[] = [
  { code: 'RVR1960', name: 'Reina-Valera 1960', language: 'es' },
  { code: 'NVI', name: 'Nueva Versión Internacional', language: 'es' },
  { code: 'DHH', name: 'Dios Habla Hoy', language: 'es' },
  { code: 'NTV', name: 'Nueva Traducción Viviente', language: 'es' },
];

export const CANONICAL_BIBLE_BOOKS: CanonicalBibleBookSpec[] = [
  { order: 1, name: 'Génesis', engName: 'Genesis', short: 'Gn', testament: 'AT', chapters: 50, aliases: ['gn', 'gen', 'genesis'] },
  { order: 2, name: 'Éxodo', engName: 'Exodus', short: 'Éx', testament: 'AT', chapters: 40, aliases: ['ex', 'exo', 'exodo'] },
  { order: 3, name: 'Levítico', engName: 'Leviticus', short: 'Lv', testament: 'AT', chapters: 27, aliases: ['lv', 'lev', 'levitico'] },
  { order: 4, name: 'Números', engName: 'Numbers', short: 'Nm', testament: 'AT', chapters: 36, aliases: ['nm', 'num', 'numeros'] },
  { order: 5, name: 'Deuteronomio', engName: 'Deuteronomy', short: 'Dt', testament: 'AT', chapters: 34, aliases: ['dt', 'deut', 'deuteronomio'] },
  { order: 6, name: 'Josué', engName: 'Joshua', short: 'Jos', testament: 'AT', chapters: 24, aliases: ['jos', 'josue'] },
  { order: 7, name: 'Jueces', engName: 'Judges', short: 'Jue', testament: 'AT', chapters: 21, aliases: ['jue', 'jueces'] },
  { order: 8, name: 'Rut', engName: 'Ruth', short: 'Rt', testament: 'AT', chapters: 4, aliases: ['rt', 'rut'] },
  { order: 9, name: '1 Samuel', engName: '1 Samuel', short: '1S', testament: 'AT', chapters: 31, aliases: ['1s', '1sam', '1 sam', '1 samuel', '1samuel'] },
  { order: 10, name: '2 Samuel', engName: '2 Samuel', short: '2S', testament: 'AT', chapters: 24, aliases: ['2s', '2sam', '2 sam', '2 samuel', '2samuel'] },
  { order: 11, name: '1 Reyes', engName: '1 Kings', short: '1R', testament: 'AT', chapters: 22, aliases: ['1r', '1rey', '1 rey', '1 reyes', '1reyes'] },
  { order: 12, name: '2 Reyes', engName: '2 Kings', short: '2R', testament: 'AT', chapters: 25, aliases: ['2r', '2rey', '2 rey', '2 reyes', '2reyes'] },
  { order: 13, name: '1 Crónicas', engName: '1 Chronicles', short: '1Cr', testament: 'AT', chapters: 29, aliases: ['1cr', '1cro', '1 cro', '1 cronicas', '1cronicas'] },
  { order: 14, name: '2 Crónicas', engName: '2 Chronicles', short: '2Cr', testament: 'AT', chapters: 36, aliases: ['2cr', '2cro', '2 cro', '2 cronicas', '2cronicas'] },
  { order: 15, name: 'Esdras', engName: 'Ezra', short: 'Esd', testament: 'AT', chapters: 10, aliases: ['esd', 'esdras'] },
  { order: 16, name: 'Nehemías', engName: 'Nehemiah', short: 'Neh', testament: 'AT', chapters: 13, aliases: ['neh', 'nehemias'] },
  { order: 17, name: 'Ester', engName: 'Esther', short: 'Est', testament: 'AT', chapters: 10, aliases: ['est', 'ester'] },
  { order: 18, name: 'Job', engName: 'Job', short: 'Job', testament: 'AT', chapters: 42, aliases: ['job'] },
  { order: 19, name: 'Salmos', engName: 'Psalms', short: 'Sal', testament: 'AT', chapters: 150, aliases: ['sal', 'salmo', 'salmos', 'ps'] },
  { order: 20, name: 'Proverbios', engName: 'Proverbs', short: 'Pr', testament: 'AT', chapters: 31, aliases: ['pr', 'prov', 'proverbios'] },
  { order: 21, name: 'Eclesiastés', engName: 'Ecclesiastes', short: 'Ec', testament: 'AT', chapters: 12, aliases: ['ec', 'ecl', 'eclesiastes'] },
  { order: 22, name: 'Cantares', engName: 'Song of Solomon', short: 'Cnt', testament: 'AT', chapters: 8, aliases: ['cnt', 'cant', 'cantares', 'cantar de los cantares'] },
  { order: 23, name: 'Isaías', engName: 'Isaiah', short: 'Is', testament: 'AT', chapters: 66, aliases: ['is', 'isa', 'isaias'] },
  { order: 24, name: 'Jeremías', engName: 'Jeremiah', short: 'Jer', testament: 'AT', chapters: 52, aliases: ['jer', 'jeremias'] },
  { order: 25, name: 'Lamentaciones', engName: 'Lamentations', short: 'Lm', testament: 'AT', chapters: 5, aliases: ['lm', 'lam', 'lamentaciones'] },
  { order: 26, name: 'Ezequiel', engName: 'Ezekiel', short: 'Ez', testament: 'AT', chapters: 48, aliases: ['ez', 'eze', 'ezequiel'] },
  { order: 27, name: 'Daniel', engName: 'Daniel', short: 'Dn', testament: 'AT', chapters: 12, aliases: ['dn', 'dan', 'daniel'] },
  { order: 28, name: 'Oseas', engName: 'Hosea', short: 'Os', testament: 'AT', chapters: 14, aliases: ['os', 'oseas'] },
  { order: 29, name: 'Joel', engName: 'Joel', short: 'Jl', testament: 'AT', chapters: 3, aliases: ['jl', 'joel'] },
  { order: 30, name: 'Amós', engName: 'Amos', short: 'Am', testament: 'AT', chapters: 9, aliases: ['am', 'amos'] },
  { order: 31, name: 'Abdías', engName: 'Obadiah', short: 'Abd', testament: 'AT', chapters: 1, aliases: ['abd', 'abdias'] },
  { order: 32, name: 'Jonás', engName: 'Jonah', short: 'Jon', testament: 'AT', chapters: 4, aliases: ['jon', 'jonas'] },
  { order: 33, name: 'Miqueas', engName: 'Micah', short: 'Mi', testament: 'AT', chapters: 7, aliases: ['mi', 'miq', 'miqueas'] },
  { order: 34, name: 'Nahúm', engName: 'Nahum', short: 'Nah', testament: 'AT', chapters: 3, aliases: ['nah', 'nahum'] },
  { order: 35, name: 'Habacuc', engName: 'Habakkuk', short: 'Hab', testament: 'AT', chapters: 3, aliases: ['hab', 'habacuc'] },
  { order: 36, name: 'Sofonías', engName: 'Zephaniah', short: 'Sof', testament: 'AT', chapters: 3, aliases: ['sof', 'sofonias'] },
  { order: 37, name: 'Hageo', engName: 'Haggai', short: 'Hag', testament: 'AT', chapters: 2, aliases: ['hag', 'hageo'] },
  { order: 38, name: 'Zacarías', engName: 'Zechariah', short: 'Zac', testament: 'AT', chapters: 14, aliases: ['zac', 'zacarias'] },
  { order: 39, name: 'Malaquías', engName: 'Malachi', short: 'Mal', testament: 'AT', chapters: 4, aliases: ['mal', 'malaquias'] },
  { order: 40, name: 'Mateo', engName: 'Matthew', short: 'Mt', testament: 'NT', chapters: 28, aliases: ['mt', 'mat', 'mateo'] },
  { order: 41, name: 'Marcos', engName: 'Mark', short: 'Mr', testament: 'NT', chapters: 16, aliases: ['mr', 'mc', 'mar', 'marcos'] },
  { order: 42, name: 'Lucas', engName: 'Luke', short: 'Lc', testament: 'NT', chapters: 24, aliases: ['lc', 'luc', 'lucas'] },
  { order: 43, name: 'Juan', engName: 'John', short: 'Jn', testament: 'NT', chapters: 21, aliases: ['jn', 'juan'] },
  { order: 44, name: 'Hechos', engName: 'Acts', short: 'Hch', testament: 'NT', chapters: 28, aliases: ['hch', 'hec', 'hechos'] },
  { order: 45, name: 'Romanos', engName: 'Romans', short: 'Ro', testament: 'NT', chapters: 16, aliases: ['ro', 'rom', 'romanos'] },
  { order: 46, name: '1 Corintios', engName: '1 Corinthians', short: '1Co', testament: 'NT', chapters: 16, aliases: ['1co', '1cor', '1 cor', '1 corintios', '1corintios'] },
  { order: 47, name: '2 Corintios', engName: '2 Corinthians', short: '2Co', testament: 'NT', chapters: 13, aliases: ['2co', '2cor', '2 cor', '2 corintios', '2corintios'] },
  { order: 48, name: 'Gálatas', engName: 'Galatians', short: 'Gá', testament: 'NT', chapters: 6, aliases: ['ga', 'gal', 'galatas'] },
  { order: 49, name: 'Efesios', engName: 'Ephesians', short: 'Ef', testament: 'NT', chapters: 6, aliases: ['ef', 'efe', 'efesios'] },
  { order: 50, name: 'Filipenses', engName: 'Philippians', short: 'Fil', testament: 'NT', chapters: 4, aliases: ['fil', 'flp', 'filipenses'] },
  { order: 51, name: 'Colosenses', engName: 'Colossians', short: 'Col', testament: 'NT', chapters: 4, aliases: ['col', 'colosenses'] },
  { order: 52, name: '1 Tesalonicenses', engName: '1 Thessalonians', short: '1Ts', testament: 'NT', chapters: 5, aliases: ['1ts', '1tes', '1 tes', '1 tesalonicenses', '1tesalonicenses'] },
  { order: 53, name: '2 Tesalonicenses', engName: '2 Thessalonians', short: '2Ts', testament: 'NT', chapters: 3, aliases: ['2ts', '2tes', '2 tes', '2 tesalonicenses', '2tesalonicenses'] },
  { order: 54, name: '1 Timoteo', engName: '1 Timothy', short: '1Ti', testament: 'NT', chapters: 6, aliases: ['1ti', '1tim', '1 tim', '1 timoteo', '1timoteo'] },
  { order: 55, name: '2 Timoteo', engName: '2 Timothy', short: '2Ti', testament: 'NT', chapters: 4, aliases: ['2ti', '2tim', '2 tim', '2 timoteo', '2timoteo'] },
  { order: 56, name: 'Tito', engName: 'Titus', short: 'Tit', testament: 'NT', chapters: 3, aliases: ['tit', 'tito'] },
  { order: 57, name: 'Filemón', engName: 'Philemon', short: 'Flm', testament: 'NT', chapters: 1, aliases: ['flm', 'filemon'] },
  { order: 58, name: 'Hebreos', engName: 'Hebrews', short: 'He', testament: 'NT', chapters: 13, aliases: ['he', 'heb', 'hebreos'] },
  { order: 59, name: 'Santiago', engName: 'James', short: 'Stg', testament: 'NT', chapters: 5, aliases: ['stg', 'sant', 'santiago'] },
  { order: 60, name: '1 Pedro', engName: '1 Peter', short: '1P', testament: 'NT', chapters: 5, aliases: ['1p', '1pe', '1 ped', '1 pedro', '1pedro'] },
  { order: 61, name: '2 Pedro', engName: '2 Peter', short: '2P', testament: 'NT', chapters: 3, aliases: ['2p', '2pe', '2 ped', '2 pedro', '2pedro'] },
  { order: 62, name: '1 Juan', engName: '1 John', short: '1Jn', testament: 'NT', chapters: 5, aliases: ['1jn', '1 jn', '1 juan', '1juan'] },
  { order: 63, name: '2 Juan', engName: '2 John', short: '2Jn', testament: 'NT', chapters: 1, aliases: ['2jn', '2 jn', '2 juan', '2juan'] },
  { order: 64, name: '3 Juan', engName: '3 John', short: '3Jn', testament: 'NT', chapters: 1, aliases: ['3jn', '3 jn', '3 juan', '3juan'] },
  { order: 65, name: 'Judas', engName: 'Jude', short: 'Jud', testament: 'NT', chapters: 1, aliases: ['jud', 'judas'] },
  { order: 66, name: 'Apocalipsis', engName: 'Revelation', short: 'Ap', testament: 'NT', chapters: 22, aliases: ['ap', 'apoc', 'apocalipsis'] },
];

export const TOTAL_BIBLE_CHAPTERS = CANONICAL_BIBLE_BOOKS.reduce((sum, b) => sum + b.chapters, 0);

export function normalizeBibleText(input: string): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function normalizeBookQueryPrefix(cleaned: string): string {
  return cleaned
    .replace(/\b([1-3])(?:ra|da|ta|a|o|º|ª)?\s+/g, '$1 ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function findCanonicalBibleBook(rawBookPart: string): CanonicalBibleBookSpec | undefined {
  const bookPart = normalizeBookQueryPrefix(normalizeBibleText(rawBookPart).replace(/\./g, ' '));
  if (!bookPart) return undefined;
  const bookPartNoSpace = bookPart.replace(/\s+/g, '');

  return CANONICAL_BIBLE_BOOKS.find((b) => {
    const normName = normalizeBibleText(b.name);
    const normShort = normalizeBibleText(b.short);
    if (normName === bookPart || normShort === bookPart || normName.replace(/\s+/g, '') === bookPartNoSpace) {
      return true;
    }
    if (b.aliases.includes(bookPart) || b.aliases.includes(bookPartNoSpace)) {
      return true;
    }
    return bookPart.length >= 3 && normName.startsWith(bookPart);
  });
}

export interface ParsedBibleCitation {
  bookOrder: number;
  bookName: string;
  chapter: number;
  verseStart?: number;
  verseEnd?: number;
}

export function parseBibleCitation(raw: string): ParsedBibleCitation | null {
  const cleaned = normalizeBookQueryPrefix(
    normalizeBibleText(raw).replace(/\./g, ' ').replace(/\s+/g, ' ')
  );
  if (!cleaned) return null;

  // Match patterns like: "juan 3:16", "juan 3 16", "1 cor 13:4-7", "sal 23"
  const m = cleaned.match(/^([1-3]?\s*[a-z]+(?:\s+de\s+los\s+[a-z]+)?)\s+(\d{1,3})(?:[:\s](\d{1,3})(?:\s*-\s*(\d{1,3}))?)?$/);
  if (!m) return null;

  const matchedBook = findCanonicalBibleBook(m[1]);
  if (!matchedBook) return null;

  const chapter = Number(m[2]);
  const verseStart = m[3] ? Number(m[3]) : undefined;
  const verseEnd = m[4] ? Number(m[4]) : verseStart;
  const safeChapter = Math.max(1, Math.min(matchedBook.chapters, chapter));
  return {
    bookOrder: matchedBook.order,
    bookName: matchedBook.name,
    chapter: safeChapter,
    verseStart,
    verseEnd: verseEnd && verseStart ? Math.max(verseStart, verseEnd) : verseStart,
  };
}

export interface BibleReferenceOption {
  id: string;
  kind: 'citation' | 'book';
  bookOrder: number;
  bookName: string;
  shortName: string;
  testament: 'AT' | 'NT';
  chaptersCount: number;
  chapter: number;
  verseStart?: number;
  verseEnd?: number;
  label: string;
}

export function searchBibleReferenceOptions(rawQuery: string, maxBooks = 6): BibleReferenceOption[] {
  const cleaned = normalizeBookQueryPrefix(
    normalizeBibleText(rawQuery).replace(/\./g, ' ').replace(/\s+/g, ' ')
  );
  if (!cleaned) return [];

  const options: BibleReferenceOption[] = [];
  const parsed = parseBibleCitation(cleaned);
  if (parsed) {
    const spec = CANONICAL_BIBLE_BOOKS.find((b) => b.order === parsed.bookOrder);
    if (spec) {
      const verseSuffix = parsed.verseStart
        ? `:${parsed.verseStart}${
            parsed.verseEnd && parsed.verseEnd !== parsed.verseStart ? `-${parsed.verseEnd}` : ''
          }`
        : '';
      options.push({
        id: `cit-${spec.order}-${parsed.chapter}-${parsed.verseStart || 0}-${parsed.verseEnd || 0}`,
        kind: 'citation',
        bookOrder: spec.order,
        bookName: spec.name,
        shortName: spec.short,
        testament: spec.testament,
        chaptersCount: spec.chapters,
        chapter: parsed.chapter,
        verseStart: parsed.verseStart,
        verseEnd: parsed.verseEnd,
        label: `${spec.name} ${parsed.chapter}${verseSuffix}`,
      });
    }
  }

  // Also match book-only or partial book queries like "Juan", "Salmo", "1 Cor", "Apoc"
  const onlyBookQuery = cleaned.replace(/\s+\d.*$/, '').trim();
  if (onlyBookQuery.length >= 2 && !/^\d+$/.test(onlyBookQuery)) {
    const noSpace = onlyBookQuery.replace(/\s+/g, '');
    const scoredBooks: Array<{ book: CanonicalBibleBookSpec; score: number }> = [];
    for (const b of CANONICAL_BIBLE_BOOKS) {
      if (parsed && parsed.bookOrder === b.order) continue;
      const normName = normalizeBibleText(b.name);
      const normShort = normalizeBibleText(b.short);
      let score = 0;
      if (normName === onlyBookQuery || normShort === onlyBookQuery || b.aliases.includes(onlyBookQuery) || b.aliases.includes(noSpace)) {
        score = 100;
      } else if (normName.startsWith(onlyBookQuery) || normName.replace(/\s+/g, '').startsWith(noSpace)) {
        score = 80;
      } else if (b.aliases.some((a) => a.startsWith(onlyBookQuery) || a.startsWith(noSpace))) {
        score = 70;
      } else if (onlyBookQuery.length >= 3 && normName.includes(onlyBookQuery)) {
        score = 50;
      }
      if (score > 0) scoredBooks.push({ book: b, score });
    }
    scoredBooks.sort((a, b) => b.score - a.score || a.book.order - b.book.order);
    for (const entry of scoredBooks.slice(0, maxBooks)) {
      const b = entry.book;
      options.push({
        id: `book-${b.order}`,
        kind: 'book',
        bookOrder: b.order,
        bookName: b.name,
        shortName: b.short,
        testament: b.testament,
        chaptersCount: b.chapters,
        chapter: 1,
        label: `${b.name} (${b.chapters} cap.)`,
      });
    }
  }

  return options;
}

export interface BibleTextSegment {
  text: string;
  highlighted: boolean;
}

/**
 * Splits `rawText` into highlighted/plain segments matching `rawQuery` accent-insensitively.
 */
export function splitBibleHighlightSegments(rawText: string, rawQuery: string): BibleTextSegment[] {
  const text = String(rawText || '');
  const normQuery = normalizeBibleText(rawQuery);
  if (!text || normQuery.length < 2) return [{ text, highlighted: false }];

  // Build index map from normalized characters back to original UTF-16 string indices
  const normChars: string[] = [];
  const origIdxMap: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const stripped = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    for (let k = 0; k < stripped.length; k++) {
      normChars.push(stripped[k]);
      origIdxMap.push(i);
    }
  }
  const normFull = normChars.join('');

  const terms = Array.from(
    new Set(
      [normQuery, ...normQuery.split(/\s+/).filter((t) => t.length >= 2)]
    )
  ).sort((a, b) => b.length - a.length);

  const ranges: Array<[number, number]> = [];
  for (const term of terms) {
    let searchFrom = 0;
    while (searchFrom < normFull.length) {
      const idx = normFull.indexOf(term, searchFrom);
      if (idx === -1) break;
      const startOrig = origIdxMap[idx];
      const endNormIdx = idx + term.length - 1;
      const endOrigBase = origIdxMap[endNormIdx];
      // Advance endOrig past any combining diacritics attached to the last matched char
      let endOrig = endOrigBase + 1;
      while (endOrig < text.length && /[\u0300-\u036f]/.test(text[endOrig])) {
        endOrig++;
      }
      ranges.push([startOrig, endOrig]);
      searchFrom = idx + term.length;
    }
  }

  if (ranges.length === 0) return [{ text, highlighted: false }];

  ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: Array<[number, number]> = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (!last || r[0] > last[1]) {
      merged.push([r[0], r[1]]);
    } else if (r[1] > last[1]) {
      last[1] = r[1];
    }
  }

  const out: BibleTextSegment[] = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) {
      out.push({ text: text.slice(cursor, start), highlighted: false });
    }
    out.push({ text: text.slice(start, end), highlighted: true });
    cursor = end;
  }
  if (cursor < text.length) {
    out.push({ text: text.slice(cursor), highlighted: false });
  }
  return out;
}

export function formatVerseNumbers(nums: number[]): string {
  if (nums.length === 0) return '';
  const sorted = [...new Set(nums)].sort((a, b) => a - b);
  const ranges: string[] = [];
  let start = sorted[0];
  let end = sorted[0];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === end + 1) {
      end = sorted[i];
    } else {
      ranges.push(start === end ? `${start}` : `${start}-${end}`);
      start = sorted[i];
      end = sorted[i];
    }
  }
  ranges.push(start === end ? `${start}` : `${start}-${end}`);
  return ranges.join(', ');
}
