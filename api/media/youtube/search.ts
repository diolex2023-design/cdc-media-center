interface VercelReq {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
}

interface VercelRes {
  status: (code: number) => VercelRes;
  json: (body: unknown) => void;
  setHeader: (name: string, value: string) => void;
}

interface YtResult {
  videoId: string;
  title: string;
  channel: string;
  duration: string;
  views: string;
  thumbnail: string;
  url: string;
}

function getQueryString(query: VercelReq['query'], key: string): string {
  const val = query?.[key];
  if (Array.isArray(val)) return String(val[0] || '');
  return String(val || '');
}

function collectVideoRenderers(root: unknown, limit = 12): YtResult[] {
  const seen = new Set<string>();
  const out: YtResult[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object' || out.length >= limit) return;
    const rec = node as Record<string, any>;
    const vr = rec.videoRenderer;
    if (vr && typeof vr.videoId === 'string' && !seen.has(vr.videoId)) {
      seen.add(vr.videoId);
      const videoId = String(vr.videoId);
      const title = Array.isArray(vr.title?.runs)
        ? vr.title.runs.map((r: any) => r?.text || '').join('').trim()
        : String(vr.title?.simpleText || `YouTube · ${videoId}`);
      const channel = String(
        vr.ownerText?.runs?.[0]?.text ||
          vr.longBylineText?.runs?.[0]?.text ||
          vr.shortBylineText?.runs?.[0]?.text ||
          ''
      );
      const duration = String(
        vr.lengthText?.simpleText ||
          (Array.isArray(vr.lengthText?.runs) ? vr.lengthText.runs.map((r: any) => r?.text || '').join('') : '') ||
          ''
      );
      const views = String(vr.shortViewCountText?.simpleText || vr.viewCountText?.simpleText || '');
      const thumbs = vr.thumbnail?.thumbnails;
      const rawThumb =
        Array.isArray(thumbs) && thumbs.length > 0 ? String(thumbs[thumbs.length - 1]?.url || '') : '';
      const fallbackThumb = `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`;
      const thumbnail = /^https:\/\//i.test(rawThumb) ? rawThumb : fallbackThumb;

      out.push({
        videoId,
        title: title || `YouTube · ${videoId}`,
        channel,
        duration,
        views,
        thumbnail,
        url: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
      });
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) {
        if (out.length >= limit) break;
        walk(item);
      }
    } else {
      for (const val of Object.values(rec)) {
        if (out.length >= limit) break;
        if (val && typeof val === 'object') walk(val);
      }
    }
  };
  walk(root);
  return out;
}

async function queryInnertube(
  query: string,
  clientName: 'WEB' | 'MWEB',
  clientVersion: string,
  withVideoFilter: boolean
): Promise<YtResult[]> {
  const ytRes = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent':
        clientName === 'MWEB'
          ? 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'
          : 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      Origin: 'https://www.youtube.com',
      Referer: 'https://www.youtube.com/',
      'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
    },
    body: JSON.stringify({
      context: {
        client: {
          clientName,
          clientVersion,
          hl: 'es',
          gl: 'MX',
        },
      },
      query,
      ...(withVideoFilter ? { params: 'EgIQAQ%3D%3D' } : {}),
    }),
    signal: AbortSignal.timeout(9000),
  });
  if (!ytRes.ok) return [];
  const data = await ytRes.json();
  return collectVideoRenderers(data, 12);
}

export default async function handler(req: VercelReq, res: VercelRes) {
  if (req.method && req.method !== 'GET') {
    res.status(405).json({ error: 'Método no permitido.' });
    return;
  }

  const rawQ = getQueryString(req.query, 'q').trim();
  if (rawQ.length < 2) {
    res.status(400).json({ error: 'Escribe al menos 2 caracteres para buscar en YouTube.' });
    return;
  }

  const query = rawQ.slice(0, 160);
  try {
    const apiKey = process.env.YOUTUBE_API_KEY?.trim();
    if (apiKey) {
      const apiUrl = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=12&q=${encodeURIComponent(
        query
      )}&key=${encodeURIComponent(apiKey)}`;
      const apiRes = await fetch(apiUrl, { signal: AbortSignal.timeout(8000) });
      if (apiRes.ok) {
        const json = (await apiRes.json()) as any;
        const results = (json.items || [])
          .filter((it: any) => it?.id?.videoId)
          .map((it: any) => ({
            videoId: String(it.id.videoId),
            title: String(it.snippet?.title || ''),
            channel: String(it.snippet?.channelTitle || ''),
            duration: '',
            views: '',
            thumbnail: (() => {
              const candidate = String(
                it.snippet?.thumbnails?.high?.url || it.snippet?.thumbnails?.medium?.url || ''
              );
              return /^https:\/\//i.test(candidate)
                ? candidate
                : `https://i.ytimg.com/vi/${encodeURIComponent(it.id.videoId)}/hqdefault.jpg`;
            })(),
            url: `https://www.youtube.com/watch?v=${encodeURIComponent(it.id.videoId)}`,
          }));
        if (results.length > 0) {
          res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
          res.status(200).json({ results });
          return;
        }
      }
    }

    let results = await queryInnertube(query, 'WEB', '2.20241126.01.00', true);
    if (results.length === 0) {
      results = await queryInnertube(query, 'WEB', '2.20241126.01.00', false);
    }
    if (results.length === 0) {
      results = await queryInnertube(query, 'MWEB', '2.20241126.01.00', false);
    }

    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
    res.status(200).json({ results });
  } catch {
    res.status(503).json({
      error: 'No se pudo conectar con YouTube para buscar. Verifica la conexión o pega la URL manualmente.',
    });
  }
}
