import { CANONICAL_BIBLE_BOOKS } from '../shared/bibleCatalog';

export interface FetchedBibleVerse {
  verse: number;
  text: string;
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

export async function fetchBibleChapterFromSource(
  versionCode: string,
  bookOrder: number,
  chapter: number
): Promise<FetchedBibleVerse[]> {
  const bookSpec = CANONICAL_BIBLE_BOOKS.find((b) => b.order === bookOrder);
  if (!bookSpec) return [];

  const safeChapter = Math.max(1, Math.min(bookSpec.chapters, Math.floor(chapter)));
  const bgVersionMap: Record<string, string> = {
    RVR1960: 'RVR1960',
    RV1960: 'RVR1960',
    NVI: 'NVI',
    DHH: 'DHH',
    NTV: 'NTV',
  };
  const bgCode = bgVersionMap[versionCode.toUpperCase()] || versionCode.toUpperCase();

  // Primary source: BibleGateway (supports RVR1960, NVI, DHH, NTV)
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

  // Backup source: bolls.life (supports RV1960, NVI, NTV)
  const bollsMap: Record<string, string> = {
    RVR1960: 'RV1960',
    RV1960: 'RV1960',
    NVI: 'NVI',
    NTV: 'NTV',
  };
  const bollsCode = bollsMap[versionCode.toUpperCase()];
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
              text: cleanVerseText(String(r.text).replace(/<[^>]+>/g, ' ')),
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
