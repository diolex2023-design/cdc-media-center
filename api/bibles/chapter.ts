import { fetchBibleChapterFromSource } from '../../server/bibleFetcher';

interface VercelReq {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
}

interface VercelRes {
  status: (code: number) => VercelRes;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

function getQueryString(query: VercelReq['query'], key: string): string {
  const val = query?.[key];
  if (Array.isArray(val)) return String(val[0] || '');
  return String(val || '');
}

export default async function handler(req: VercelReq, res: VercelRes) {
  if (req.method && req.method !== 'GET') {
    res.status(405).json({ error: 'Método no permitido.' });
    return;
  }

  const versionCode = getQueryString(req.query, 'versionCode').trim().toUpperCase();
  const bookOrder = Number(getQueryString(req.query, 'bookOrder'));
  const chapter = Number(getQueryString(req.query, 'chapter') || '1');

  if (!versionCode || !Number.isFinite(bookOrder) || bookOrder < 1) {
    res.status(400).json({ error: 'Se requiere versionCode y bookOrder válidos.' });
    return;
  }

  try {
    const verses = await fetchBibleChapterFromSource(versionCode, bookOrder, chapter);
    res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
    res.status(200).json({
      verses,
      versionCode,
      bookOrder,
      chapter: Number.isFinite(chapter) ? Math.max(1, Math.floor(chapter)) : 1,
      fetched: verses.length > 0,
    });
  } catch {
    res.status(200).json({ verses: [], fetched: false });
  }
}
