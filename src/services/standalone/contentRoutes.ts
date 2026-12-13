import { renderPresentationToSvgSlides } from '../../../shared/presentationRenderer';
import { importPresentationInBrowser } from '../browserPresentationImporter';
import {
  DEFAULT_SANCTUARY_BACKDROP_URL,
  PRESENTATION_SANCTUARY_BACKDROP_URL,
  extractGoogleDriveFileId,
  extractYouTubeVideoId,
  normalizeCloudMediaShareUrl,
  sanitizeAssetUrl,
} from '../../../shared/mediaSanitizers';
import { ApiError } from '../api';
import {
  getBundledBibleChapter,
  getCachedBibleChapter,
  saveCachedBibleChapter,
} from '../bibleCache';
import { addAudit, saveDb } from './storage';
import {
  fileToDataUrl,
  hasPerm,
  nowIso,
  uuid,
  type StandaloneRouteContext,
} from './types';

export async function handleStandaloneContentRoute<T>(
  ctx: StandaloneRouteContext
): Promise<{ handled: true; data: T } | { handled: false }> {
  const { db, method, pathname, query, user, options, jsonBody } = ctx;

  // ---- SONGS ----
  if (pathname === '/api/songs' && method === 'GET') {
    return { handled: true, data: [...db.songs].sort((a, b) => a.title.localeCompare(b.title)) as unknown as T };
  }

  if (pathname === '/api/songs' && method === 'POST') {
    if (!hasPerm(user, 'songs', 'create')) throw new ApiError('Sin permiso.', 403);
    const id = uuid();
    const ts = nowIso();
    const rawSections = Array.isArray(jsonBody.sections) ? (jsonBody.sections as Array<Record<string, unknown>>) : [];
    const secs = rawSections.map((sec, idx) => ({
      id: uuid(),
      song_id: id,
      section_type: String(sec.section_type || 'verso'),
      label: String(sec.label || `Estrofa ${idx + 1}`),
      lyrics: String(sec.lyrics || ''),
      chords: String(sec.chords || ''),
      sort_order: idx,
    }));
    db.songs.push({
      id,
      title: String(jsonBody.title || 'Sin título'),
      author: String(jsonBody.author || ''),
      musical_key: String(jsonBody.musical_key || 'C'),
      bpm: Number(jsonBody.bpm) || 72,
      category: String(jsonBody.category || 'Adoración'),
      background_url: sanitizeAssetUrl(jsonBody.background_url, true) || DEFAULT_SANCTUARY_BACKDROP_URL,
      version: 1,
      created_at: ts,
      updated_at: ts,
      sections: secs,
    });
    addAudit(db, user, 'CREATE_SONG', 'Songs', id, { title: jsonBody.title });
    await saveDb(db);
    return { handled: true, data: { id } as unknown as T };
  }

  if (pathname.startsWith('/api/songs/') && method === 'PUT') {
    if (!hasPerm(user, 'songs', 'edit')) throw new ApiError('Sin permiso.', 403);
    const id = pathname.split('/')[3];
    const song = db.songs.find((s) => s.id === id);
    if (!song) throw new ApiError('Canción no encontrada.', 404);
    song.title = String(jsonBody.title ?? song.title);
    song.author = String(jsonBody.author ?? song.author);
    song.musical_key = String(jsonBody.musical_key ?? song.musical_key);
    song.bpm = Number(jsonBody.bpm ?? song.bpm);
    song.category = String(jsonBody.category ?? song.category);
    if (jsonBody.background_url !== undefined) {
      song.background_url = sanitizeAssetUrl(jsonBody.background_url, true);
    }
    song.version += 1;
    song.updated_at = nowIso();
    if (Array.isArray(jsonBody.sections)) {
      song.sections = (jsonBody.sections as Array<Record<string, unknown>>).map((sec, idx) => ({
        id: String(sec.id || uuid()),
        song_id: id,
        section_type: String(sec.section_type || 'verso'),
        label: String(sec.label || `Estrofa ${idx + 1}`),
        lyrics: String(sec.lyrics || ''),
        chords: String(sec.chords || ''),
        sort_order: idx,
      }));
    }
    addAudit(db, user, 'UPDATE_SONG', 'Songs', id, { title: song.title });
    await saveDb(db);
    return { handled: true, data: { ok: true, version: song.version } as unknown as T };
  }

  if (pathname.startsWith('/api/songs/') && method === 'DELETE') {
    if (!hasPerm(user, 'songs', 'delete')) throw new ApiError('Sin permiso.', 403);
    const id = pathname.split('/')[3];
    db.songs = db.songs.filter((s) => s.id !== id);
    addAudit(db, user, 'DELETE_SONG', 'Songs', id);
    await saveDb(db);
    return { handled: true, data: { ok: true } as unknown as T };
  }

  // ---- BIBLES ----
  if (pathname === '/api/bibles') {
    return { handled: true, data: { versions: db.bibleVersions, books: db.bibleBooks, verses: db.bibleVerses } as unknown as T };
  }

  if (pathname === '/api/bibles/chapter') {
    const versionId = query.get('versionId') || '';
    const bookId = query.get('bookId') || '';
    const chapter = Math.max(1, Number(query.get('chapter') || 1));
    const refresh = query.get('refresh') === '1' || query.get('refresh') === 'true';

    const ver = db.bibleVersions.find((v) => v.id === versionId);
    const book = db.bibleBooks.find((b) => b.id === bookId && b.version_id === versionId);
    if (!ver || !book) throw new ApiError('Versión o libro bíblico no encontrado.', 404);

    let baseVerses = refresh
      ? await getBundledBibleChapter(ver.code, book.book_order, chapter)
      : await getCachedBibleChapter(ver.code, book.book_order, chapter);

    if (!baseVerses || baseVerses.length === 0) {
      baseVerses = await getBundledBibleChapter(ver.code, book.book_order, chapter);
    }

    const customRows = db.bibleVerses.filter(
      (v) => v.version_id === ver.id && v.book_id === book.id && Number(v.chapter) === chapter
    );

    if (baseVerses && baseVerses.length > 0) {
      const mergedMap = new Map<number, { id: string; verse: number; text: string }>();
      for (const bv of baseVerses) {
        mergedMap.set(Number(bv.verse), {
          id: `vs_${ver.code}_${book.book_order}_${chapter}_${bv.verse}`,
          verse: Number(bv.verse),
          text: String(bv.text || ''),
        });
      }
      for (const cv of customRows) {
        const vNum = Number(cv.verse);
        if ((cv.version || 1) > 1 || !mergedMap.has(vNum)) {
          mergedMap.set(vNum, {
            id: cv.id,
            verse: vNum,
            text: String(cv.text || ''),
          });
        }
      }
      const verses = Array.from(mergedMap.values())
        .sort((a, b) => a.verse - b.verse)
        .map((item) => ({
          id: item.id,
          version_id: ver.id,
          book_id: book.id,
          chapter,
          verse: item.verse,
          text: item.text,
        }));
      return {
        handled: true,
        data: {
          verses,
          chapter,
          versionCode: ver.code,
          bookName: book.name,
          fetched: false,
          offlineFallback: false,
        } as unknown as T,
      };
    }

    const chKey = `${ver.code}:${book.book_order}:${chapter}`;
    let fetched = false;
    let offlineFallback = false;

    if (refresh || !db.bibleFetchedChapters.includes(chKey)) {
      try {
        const res = await fetch(
          `/api/bibles/chapter?versionCode=${encodeURIComponent(ver.code)}&bookOrder=${book.book_order}&chapter=${chapter}`
        );
        if (res.ok) {
          const data = (await res.json()) as { verses?: Array<{ verse: number; text: string }> };
          if (Array.isArray(data.verses) && data.verses.length > 0) {
            const normalized = data.verses.map((rv) => ({
              verse: Number(rv.verse),
              text: String(rv.text || ''),
            }));
            await saveCachedBibleChapter(ver.code, book.book_order, chapter, normalized);
            const ts = nowIso();
            for (const rv of normalized) {
              const existing = db.bibleVerses.find(
                (x) => x.version_id === ver.id && x.book_id === book.id && x.chapter === chapter && x.verse === rv.verse
              );
              if (!existing) {
                db.bibleVerses.push({
                  id: uuid(),
                  version_id: ver.id,
                  book_id: book.id,
                  chapter,
                  verse: rv.verse,
                  text: rv.text,
                  version: 1,
                  created_at: ts,
                  updated_at: ts,
                });
              } else if (refresh) {
                existing.text = rv.text;
                existing.version += 1;
                existing.updated_at = ts;
              }
            }
            if (!db.bibleFetchedChapters.includes(chKey)) db.bibleFetchedChapters.push(chKey);
            fetched = true;
            await saveDb(db);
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

    const verses = db.bibleVerses
      .filter((v) => v.version_id === ver.id && v.book_id === book.id && v.chapter === chapter)
      .sort((a, b) => a.verse - b.verse);

    return { handled: true, data: { verses, chapter, versionCode: ver.code, bookName: book.name, fetched, offlineFallback } as unknown as T };
  }

  if (pathname === '/api/bibles/verses' && method === 'POST') {
    const ts = nowIso();
    const versionId = String(jsonBody.version_id);
    const bookId = String(jsonBody.book_id);
    const chapter = Number(jsonBody.chapter) || 1;
    const verseNum = Number(jsonBody.verse) || 1;
    const text = String(jsonBody.text || '');

    const ver = db.bibleVersions.find((v) => v.id === versionId);
    const book = db.bibleBooks.find((b) => b.id === bookId && b.version_id === versionId);
    let existing = db.bibleVerses.find(
      (v) => v.version_id === versionId && v.book_id === bookId && v.chapter === chapter && v.verse === verseNum
    );
    const id = existing?.id || (ver && book ? `vs_${ver.code}_${book.book_order}_${chapter}_${verseNum}` : uuid());

    if (existing) {
      existing.text = text;
      existing.version += 1;
      existing.updated_at = ts;
    } else {
      existing = {
        id,
        version_id: versionId,
        book_id: bookId,
        chapter,
        verse: verseNum,
        text,
        version: 2,
        created_at: ts,
        updated_at: ts,
      };
      db.bibleVerses.push(existing);
    }
    if (ver && book) {
      const base = (await getCachedBibleChapter(ver.code, book.book_order, chapter)) || [];
      const merged = new Map<number, { verse: number; text: string }>();
      for (const b of base) merged.set(Number(b.verse), { verse: Number(b.verse), text: String(b.text) });
      merged.set(verseNum, { verse: verseNum, text });
      await saveCachedBibleChapter(
        ver.code,
        book.book_order,
        chapter,
        Array.from(merged.values()).sort((a, b) => a.verse - b.verse)
      );
    }
    await saveDb(db);
    return { handled: true, data: { id, verse: existing } as unknown as T };
  }

  if (pathname.startsWith('/api/bibles/verses/') && method === 'PUT') {
    const id = decodeURIComponent(pathname.split('/')[4] || '');
    const ts = nowIso();
    let vs = db.bibleVerses.find((v) => v.id === id);
    if (!vs) {
      const m = id.match(/^vs_([A-Z0-9]+)_(\d+)_(\d+)_(\d+)$/i);
      if (m) {
        const [, code, bOrderStr, chStr, vStr] = m;
        const ver = db.bibleVersions.find((v) => v.code.toUpperCase() === code.toUpperCase());
        const book = ver
          ? db.bibleBooks.find((b) => b.version_id === ver.id && b.book_order === Number(bOrderStr))
          : undefined;
        if (ver && book) {
          vs = {
            id,
            version_id: ver.id,
            book_id: book.id,
            chapter: Number(chStr),
            verse: Number(vStr),
            text: String(jsonBody.text || ''),
            version: 1,
            created_at: ts,
            updated_at: ts,
          };
          db.bibleVerses.push(vs);
        }
      }
    }
    if (!vs) throw new ApiError('Versículo no encontrado.', 404);
    vs.text = String(jsonBody.text ?? vs.text);
    vs.version += 1;
    vs.updated_at = ts;
    const ver = db.bibleVersions.find((v) => v.id === vs!.version_id);
    const book = db.bibleBooks.find((b) => b.id === vs!.book_id);
    if (ver && book) {
      const base = (await getCachedBibleChapter(ver.code, book.book_order, vs.chapter)) || [];
      const merged = new Map<number, { verse: number; text: string }>();
      for (const b of base) merged.set(Number(b.verse), { verse: Number(b.verse), text: String(b.text) });
      merged.set(Number(vs.verse), { verse: Number(vs.verse), text: vs.text });
      await saveCachedBibleChapter(
        ver.code,
        book.book_order,
        vs.chapter,
        Array.from(merged.values()).sort((a, b) => a.verse - b.verse)
      );
    }
    await saveDb(db);
    return { handled: true, data: { ok: true, verse: vs } as unknown as T };
  }

  if (pathname.startsWith('/api/bibles/verses/') && method === 'DELETE') {
    const id = decodeURIComponent(pathname.split('/')[4] || '');
    db.bibleVerses = db.bibleVerses.filter((v) => v.id !== id);
    await saveDb(db);
    return { handled: true, data: { ok: true } as unknown as T };
  }

  // ---- PRESENTATIONS ----
  if (pathname === '/api/presentations' && method === 'GET') {
    return { handled: true, data: db.presentations as unknown as T };
  }

  if (pathname === '/api/presentations' && method === 'POST') {
    const id = uuid();
    const ts = nowIso();
    const rawSlides = Array.isArray(jsonBody.slides) ? (jsonBody.slides as Array<Record<string, unknown>>) : [];
    const slides = rawSlides.map((sl, idx) => ({
      id: uuid(),
      presentation_id: id,
      title: String(sl.title || `Diapositiva ${idx + 1}`),
      body: String(sl.body || ''),
      notes: String(sl.notes || ''),
      background_url: sanitizeAssetUrl(sl.background_url, true),
      layout_type: String(sl.layout_type || 'center'),
      render_mode: String(sl.render_mode || 'text'),
      slide_image_url: sanitizeAssetUrl(sl.slide_image_url, true),
      canvas_json: String(sl.canvas_json || ''),
      sort_order: idx,
    }));
    db.presentations.push({
      id,
      title: String(jsonBody.title || 'Nueva Presentación'),
      description: String(jsonBody.description || ''),
      aspect_ratio: '16:9',
      ministry_id: (jsonBody.ministry_id as string | null) || null,
      version: 1,
      created_at: ts,
      updated_at: ts,
      slides,
    });
    addAudit(db, user, 'CREATE_PRESENTATION', 'Presentations', id, { title: jsonBody.title });
    await saveDb(db);
    return { handled: true, data: { id } as unknown as T };
  }

  if (pathname === '/api/presentations/import' && method === 'POST') {
    const fd = options.body instanceof FormData ? options.body : null;
    const rawSlidesFromJson = Array.isArray(jsonBody.slides) ? jsonBody.slides : null;

    let targetPresId = '';
    let customTitle = '';
    let description = 'Importada desde PowerPoint';
    let aspectRatio: '16:9' | '4:3' = '16:9';
    let normalizedSlides: Array<{
      title: string;
      body: string;
      notes: string;
      background_url: string;
      layout_type: string;
      render_mode: 'text' | 'image_slide' | 'canvas';
      slide_image_url: string;
      canvas_json: string;
    }> = [];

    if (rawSlidesFromJson && rawSlidesFromJson.length > 0) {
      targetPresId = String(jsonBody.presentationId || '').trim();
      customTitle = String(jsonBody.title || '').trim();
      description = String(jsonBody.description || 'Importada desde PowerPoint');
      aspectRatio = jsonBody.aspectRatio === '4:3' ? '4:3' : '16:9';

      normalizedSlides = rawSlidesFromJson.slice(0, 150).map((raw, idx) => {
        const sl = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
        const safeImg = sanitizeAssetUrl(sl.slide_image_url || '', true);
        const renderMode: 'text' | 'image_slide' | 'canvas' =
          sl.render_mode === 'image_slide' && safeImg
            ? 'image_slide'
            : sl.render_mode === 'canvas'
            ? 'canvas'
            : 'text';
        const safeBg =
          renderMode === 'image_slide'
            ? sanitizeAssetUrl(sl.background_url || '', true)
            : sanitizeAssetUrl(sl.background_url || '', true) || PRESENTATION_SANCTUARY_BACKDROP_URL;

        return {
          title: String(sl.title || `Diapositiva ${idx + 1}`),
          body: String(sl.body || ''),
          notes: String(sl.notes || ''),
          background_url: safeBg,
          layout_type: String(sl.layout_type || (renderMode === 'image_slide' ? 'image' : 'center')),
          render_mode: renderMode,
          slide_image_url: renderMode === 'image_slide' ? safeImg : '',
          canvas_json: String(sl.canvas_json || ''),
        };
      });
    } else {
      const file = fd?.get('file') as File | null;
      if (!file) throw new ApiError('No se recibió archivo para importar.', 400);
      const ext = file.name.split('.').pop()?.toLowerCase() || '';
      targetPresId = String(fd?.get('presentationId') || '').trim();
      customTitle = String(fd?.get('title') || file.name.replace(/\.[^.]+$/, '')).trim();

      if (ext === 'pdf') {
        throw new ApiError(
          'Los archivos PDF requieren el servidor local para convertirse en imágenes. En modo Offline importa archivos .pptx o .ppt directamente.',
          400
        );
      }
      if (ext !== 'pptx' && ext !== 'ppt') {
        throw new ApiError('Formato no soportado. Selecciona un archivo .pptx o .ppt.', 400);
      }

      if (typeof document !== 'undefined') {
        const imported = await importPresentationInBrowser(file, { title: customTitle });
        customTitle = imported.title;
        description = imported.description;
        aspectRatio = imported.aspectRatio;
        normalizedSlides = imported.slides.slice(0, 150).map((sl, idx) => ({
          title: String(sl.title || `Diapositiva ${idx + 1}`),
          body: String(sl.body || ''),
          notes: String(sl.notes || ''),
          background_url: '',
          layout_type: 'image',
          render_mode: 'image_slide',
          slide_image_url: sanitizeAssetUrl(sl.slide_image_url, true),
          canvas_json: '',
        }));
      } else {
        const rendered = await renderPresentationToSvgSlides(
          new Uint8Array(await file.arrayBuffer()),
          file.name
        );
        customTitle = customTitle || rendered.title;
        description = rendered.description;
        aspectRatio = rendered.aspectRatio;
        normalizedSlides = rendered.slides.slice(0, 150).map((sl, idx) => ({
          title: String(sl.title || `Diapositiva ${idx + 1}`),
          body: String(sl.body || sl.title || ''),
          notes: String(sl.notes || ''),
          background_url: PRESENTATION_SANCTUARY_BACKDROP_URL,
          layout_type: 'center',
          render_mode: 'text',
          slide_image_url: '',
          canvas_json: '',
        }));
      }
    }

    if (normalizedSlides.length === 0) {
      throw new ApiError('No se encontraron diapositivas válidas para importar.', 400);
    }

    const ts = nowIso();
    if (targetPresId) {
      const target = db.presentations.find((p) => p.id === targetPresId);
      if (!target) throw new ApiError('Presentación destino no encontrada.', 404);
      const startOrd = target.slides.length;
      normalizedSlides.forEach((ex, idx) => {
        target.slides.push({
          id: uuid(),
          presentation_id: target.id,
          title: ex.title,
          body: ex.body,
          notes: ex.notes,
          background_url: ex.background_url,
          layout_type: ex.layout_type,
          render_mode: ex.render_mode,
          slide_image_url: ex.slide_image_url,
          canvas_json: ex.canvas_json,
          sort_order: startOrd + idx,
        });
      });
      target.version += 1;
      target.updated_at = ts;
      addAudit(db, user, 'IMPORT_PRESENTATION', 'Presentations', target.id, {
        title: target.title,
        count: normalizedSlides.length,
        appended: true,
      });
      await saveDb(db);
      return {
        handled: true,
        data: { ...target, importedCount: normalizedSlides.length } as unknown as T,
      };
    }

    const newId = uuid();
    const newPres = {
      id: newId,
      title: customTitle || 'Presentación Importada',
      description,
      aspect_ratio: aspectRatio,
      ministry_id: null,
      version: 1,
      created_at: ts,
      updated_at: ts,
      slides: normalizedSlides.map((ex, idx) => ({
        id: uuid(),
        presentation_id: newId,
        title: ex.title,
        body: ex.body,
        notes: ex.notes,
        background_url: ex.background_url,
        layout_type: ex.layout_type,
        render_mode: ex.render_mode,
        slide_image_url: ex.slide_image_url,
        canvas_json: ex.canvas_json,
        sort_order: idx,
      })),
    };
    db.presentations.push(newPres);
    addAudit(db, user, 'IMPORT_PRESENTATION', 'Presentations', newId, {
      title: newPres.title,
      count: normalizedSlides.length,
    });
    await saveDb(db);
    return {
      handled: true,
      data: { ...newPres, importedCount: normalizedSlides.length } as unknown as T,
    };
  }

  if (pathname.startsWith('/api/presentations/') && method === 'PUT') {
    const id = pathname.split('/')[3];
    const pres = db.presentations.find((p) => p.id === id);
    if (!pres) throw new ApiError('Presentación no encontrada.', 404);
    pres.title = String(jsonBody.title ?? pres.title);
    pres.description = String(jsonBody.description ?? pres.description);
    pres.version += 1;
    pres.updated_at = nowIso();
    if (Array.isArray(jsonBody.slides)) {
      pres.slides = (jsonBody.slides as Array<Record<string, unknown>>).map((sl, idx) => ({
        id: String(sl.id || uuid()),
        presentation_id: id,
        title: String(sl.title || ''),
        body: String(sl.body || ''),
        notes: String(sl.notes || ''),
        background_url: sanitizeAssetUrl(sl.background_url, true),
        layout_type: String(sl.layout_type || 'center'),
        render_mode: String(sl.render_mode || 'text'),
        slide_image_url: sanitizeAssetUrl(sl.slide_image_url, true),
        canvas_json: String(sl.canvas_json || ''),
        sort_order: idx,
      }));
    }
    addAudit(db, user, 'UPDATE_PRESENTATION', 'Presentations', id, { title: pres.title });
    await saveDb(db);
    return { handled: true, data: { ok: true } as unknown as T };
  }

  if (pathname.startsWith('/api/presentations/') && method === 'DELETE') {
    const id = pathname.split('/')[3];
    db.presentations = db.presentations.filter((p) => p.id !== id);
    addAudit(db, user, 'DELETE_PRESENTATION', 'Presentations', id);
    await saveDb(db);
    return { handled: true, data: { ok: true } as unknown as T };
  }

  // ---- MEDIA, YOUTUBE & GOOGLE DRIVE ----
  if (pathname === '/api/media/youtube/search') {
    const q = query.get('q') || '';
    const res = await fetch(`/api/media/youtube/search?q=${encodeURIComponent(q)}`);
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      throw new ApiError(errData.error || 'No se pudo buscar en YouTube.', res.status);
    }
    return { handled: true, data: (await res.json()) as T };
  }

  if (pathname === '/api/media/youtube' && method === 'POST') {
    const rawUrl = String(jsonBody.url || '').trim();
    const ytId = extractYouTubeVideoId(rawUrl);
    if (!ytId) throw new ApiError('URL de YouTube inválida.', 400);
    const id = uuid();
    const ts = nowIso();
    db.mediaAssets.unshift({
      id,
      title: String(jsonBody.title || `YouTube · ${ytId}`),
      media_type: 'youtube',
      source_type: 'youtube',
      url: `https://www.youtube.com/watch?v=${ytId}`,
      mime_type: 'video/youtube',
      file_size: 0,
      duration_sec: 0,
      category: String(jsonBody.category || 'youtube'),
      tags: 'youtube',
      drive_file_id: '',
      youtube_id: ytId,
      offline_cached: 1,
      created_at: ts,
      updated_at: ts,
    });
    addAudit(db, user, 'ADD_YOUTUBE', 'MediaAssets', id, { youtube_id: ytId });
    await saveDb(db);
    return { handled: true, data: { id, youtube_id: ytId, url: `https://www.youtube.com/watch?v=${ytId}` } as unknown as T };
  }

  if (pathname === '/api/media/url' && method === 'POST') {
    const rawUrl = String(jsonBody.url || '').trim();
    const safeRemoteUrl = normalizeCloudMediaShareUrl(rawUrl);
    if (!safeRemoteUrl || !/^https?:\/\//i.test(safeRemoteUrl)) {
      throw new ApiError('Ingresa una URL pública válida que empiece con https:// o http://.', 400);
    }
    const mediaType: 'image' | 'video' | 'audio' =
      jsonBody.media_type === 'video' || jsonBody.mediaType === 'video'
        ? 'video'
        : jsonBody.media_type === 'audio' || jsonBody.mediaType === 'audio'
        ? 'audio'
        : 'image';
    const category = String(jsonBody.category || mediaType).trim().slice(0, 60);
    const id = uuid();
    const ts = nowIso();
    const title = String(jsonBody.title || (mediaType === 'video' ? 'Video en la nube' : 'Imagen en la nube')).slice(0, 180);
    const driveId = extractGoogleDriveFileId(rawUrl) || extractGoogleDriveFileId(safeRemoteUrl);
    db.mediaAssets.unshift({
      id,
      title,
      media_type: mediaType,
      source_type: driveId ? 'drive' : 'url',
      url: safeRemoteUrl,
      mime_type: mediaType === 'video' ? 'video/mp4' : mediaType === 'audio' ? 'audio/mpeg' : 'image/jpeg',
      file_size: 0,
      duration_sec: 0,
      category,
      tags: driveId ? 'google-drive' : 'cloud-url',
      drive_file_id: driveId,
      youtube_id: '',
      offline_cached: 0,
      created_at: ts,
      updated_at: ts,
    });
    addAudit(db, user, 'ADD_MEDIA_URL', 'MediaAssets', id, { title });
    await saveDb(db);
    return { handled: true, data: { id, title, media_type: mediaType, category, url: safeRemoteUrl } as unknown as T };
  }

  if (pathname === '/api/media/upload' && method === 'POST') {
    const fd = options.body instanceof FormData ? options.body : null;
    const file = fd?.get('file') as File | null;
    if (!file) throw new ApiError('No se recibió archivo.', 400);
    if (file.size > 150 * 1024 * 1024) {
      throw new ApiError(
        'En modo navegador, el límite máximo por archivo es de 150 MB.',
        400
      );
    }

    const rawMime = String(file.type || '').split(';')[0].trim().toLowerCase();
    const ext = String(file.name || '').split('.').pop()?.toLowerCase() || '';
    const extMimeMap: Record<string, string> = {
      mp4: 'video/mp4',
      m4v: 'video/x-m4v',
      webm: 'video/webm',
      mov: 'video/quicktime',
      mkv: 'video/x-matroska',
      ogv: 'video/ogg',
      mp3: 'audio/mpeg',
      wav: 'audio/wav',
      aac: 'audio/aac',
      m4a: 'audio/mp4',
      ogg: 'audio/ogg',
      flac: 'audio/flac',
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      webp: 'image/webp',
      gif: 'image/gif',
      bmp: 'image/bmp',
      avif: 'image/avif',
    };
    const mime =
      rawMime && rawMime !== 'application/octet-stream'
        ? rawMime
        : extMimeMap[ext] || 'application/octet-stream';
    const mediaType: 'image' | 'video' | 'audio' = mime.startsWith('video/')
      ? 'video'
      : mime.startsWith('audio/')
      ? 'audio'
      : 'image';
    const id = uuid();
    const ts = nowIso();
    const title = String(fd?.get('title') || file.name.replace(/\.[^.]+$/, ''));
    const category = String(fd?.get('category') || mediaType);
    const durationSec = Math.max(0, Number(fd?.get('durationSec') || 0) || 0);

    const { LOCAL_ONLY_MEDIA_PREFIX, saveMediaBlobOffline } = await import('../mediaOfflineCache');
    const useVirtualBlobUrl = mediaType === 'video' || mediaType === 'audio' || file.size > 512 * 1024;
    const storedUrl = useVirtualBlobUrl ? `${LOCAL_ONLY_MEDIA_PREFIX}${id}` : await fileToDataUrl(file);

    await saveMediaBlobOffline({
      id,
      url: storedUrl,
      blob: file,
      mimeType: mime,
      durationSec,
    });

    db.mediaAssets.unshift({
      id,
      title,
      media_type: mediaType,
      source_type: 'local',
      url: storedUrl,
      mime_type: mime,
      file_size: file.size,
      duration_sec: durationSec,
      category,
      tags: '',
      drive_file_id: '',
      youtube_id: '',
      offline_cached: 1,
      created_at: ts,
      updated_at: ts,
    });
    addAudit(db, user, 'UPLOAD_MEDIA', 'MediaAssets', id, { title });
    await saveDb(db);
    return {
      handled: true,
      data: {
        id,
        title,
        media_type: mediaType,
        category,
        url: storedUrl,
        mime_type: mime,
        file_size: file.size,
        duration_sec: durationSec,
      } as unknown as T,
    };
  }

  if (pathname === '/api/media' && method === 'GET') {
    const typeFilter = query.get('type');
    if (typeFilter === 'announcement') {
      return {
        handled: true,
        data: db.mediaAssets.filter(
          (m) => m.category === 'announcement' && (m.media_type === 'image' || m.media_type === 'video')
        ) as unknown as T,
      };
    }
    if (typeFilter) {
      return { handled: true, data: db.mediaAssets.filter((m) => m.media_type === typeFilter) as unknown as T };
    }
    return { handled: true, data: db.mediaAssets as unknown as T };
  }

  if (pathname.startsWith('/api/media/') && method === 'DELETE') {
    const id = pathname.split('/')[3];
    const target = db.mediaAssets.find((m) => m.id === id);
    db.mediaAssets = db.mediaAssets.filter((m) => m.id !== id);
    const { deleteMediaBlobOffline } = await import('../mediaOfflineCache');
    await deleteMediaBlobOffline(id).catch(() => {});
    if (target?.url) {
      await deleteMediaBlobOffline(target.url).catch(() => {});
    }
    addAudit(db, user, 'DELETE_MEDIA', 'MediaAssets', id);
    await saveDb(db);
    return { handled: true, data: { ok: true } as unknown as T };
  }

  if (pathname === '/api/drive/connections' && method === 'GET') {
    return { handled: true, data: db.driveConnections as unknown as T };
  }

  if (pathname === '/api/drive/connections' && method === 'POST') {
    const ts = nowIso();
    const id = uuid();
    db.driveConnections.push({
      id,
      user_id: user.id,
      account_email: String(jsonBody.accountEmail || user.email),
      folder_id: 'root',
      folder_name: 'Mi Unidad',
      status: 'connected',
      last_sync_at: ts,
    });
    await saveDb(db);
    return { handled: true, data: { id } as unknown as T };
  }

  if (pathname === '/api/drive/cache' && method === 'POST') {
    const h = new Headers(options.headers || {});
    const driveToken = h.get('x-drive-token') || '';
    if (!driveToken) throw new ApiError('Token de Google Drive requerido.', 401);
    const fileId = String(jsonBody.fileId || '');
    const fileName = String(jsonBody.name || 'archivo-drive');
    const declaredMime = String(jsonBody.mimeType || 'application/octet-stream').split(';')[0].trim().toLowerCase();

    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, {
      headers: { Authorization: `Bearer ${driveToken}` },
    });
    if (res.status === 401) throw new ApiError('La sesión de Google Drive expiró. Vuelve a conectar tu cuenta.', 401);
    if (!res.ok) throw new ApiError(`Error descargando de Google Drive (${res.status})`, 502);
    const blob = await res.blob();
    if (blob.size > 150 * 1024 * 1024) {
      throw new ApiError('El archivo supera el límite de 150 MB del navegador.', 400);
    }
    const headerMime = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const mime = headerMime && !headerMime.startsWith('text/html') && headerMime !== 'application/octet-stream'
      ? headerMime
      : declaredMime;
    const mediaType: 'image' | 'video' | 'audio' = mime.startsWith('video/')
      ? 'video'
      : mime.startsWith('audio/')
      ? 'audio'
      : 'image';
    const id = uuid();
    const ts = nowIso();
    const title = fileName.replace(/\.[^.]+$/, '') || fileName;
    const category = String(jsonBody.category || mediaType);
    const {
      LOCAL_ONLY_MEDIA_PREFIX,
      extractMediaDurationSec,
      saveMediaBlobOffline,
    } = await import('../mediaOfflineCache');
    const useVirtualBlobUrl = mediaType === 'video' || mediaType === 'audio' || blob.size > 512 * 1024;
    const storedUrl = useVirtualBlobUrl
      ? `${LOCAL_ONLY_MEDIA_PREFIX}${id}`
      : await fileToDataUrl(new File([blob], fileName, { type: mime }));
    const durationSec = await extractMediaDurationSec(blob, mediaType);
    await saveMediaBlobOffline({
      id,
      url: storedUrl,
      blob,
      mimeType: mime,
      durationSec,
    });
    db.mediaAssets.unshift({
      id,
      title,
      media_type: mediaType,
      source_type: 'drive',
      url: storedUrl,
      mime_type: mime,
      file_size: blob.size,
      duration_sec: durationSec,
      category,
      tags: 'drive',
      drive_file_id: fileId,
      youtube_id: '',
      offline_cached: 1,
      created_at: ts,
      updated_at: ts,
    });
    addAudit(db, user, 'IMPORT_DRIVE_MEDIA', 'MediaAssets', id, { name: fileName });
    await saveDb(db);
    return {
      handled: true,
      data: {
        id,
        url: storedUrl,
        title,
        media_type: mediaType,
        file_size: blob.size,
        duration_sec: durationSec,
        cloud_fallback_mode: 'local_only',
      } as unknown as T,
    };
  }

  return { handled: false };
}
