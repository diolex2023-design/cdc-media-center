import { renderPresentationToSvgSlides } from '../../../shared/presentationRenderer';
import { importPresentationInBrowser } from '../browserPresentationImporter';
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
import { deleteObject, ref as storageRef } from 'firebase/storage';
import {
  PRESENTATION_SANCTUARY_BACKDROP_URL,
  extractGoogleDriveFileId,
  extractYouTubeVideoId,
  normalizeCloudMediaShareUrl,
  sanitizeAssetUrl,
} from '../../../shared/mediaSanitizers';
import { parseSlideCanvasJson, type AppModule } from '../../../shared/types';
import { ApiError } from '../api';
import {
  OperationType,
  getFirebaseStorage,
  handleFirestoreError,
} from '../firebaseClient';
import { CLOUD_CHUNKED_MEDIA_PREFIX, deleteMediaBlobOffline } from '../mediaOfflineCache';
import {
  assertCloudPermission,
  ensureCloudSessionUser,
  hasCloudPermission,
  isLegacyFactoryBackdropUrl,
  remapLegacyFactoryBackdropUrl,
} from './authBootstrap';
import { CLOUD_ALLOWED_MEDIA_MIME, uploadCloudMediaWithProgress } from './mediaStorage';
import {
  appendAuditLog,
  safeId,
  sanitizeForFirestore,
  tsToIso,
  uuid,
  type CloudRouteContext,
  type CloudRouteResult,
} from './types';

export async function handleCloudContentRoute<T>(ctx: CloudRouteContext): Promise<CloudRouteResult<T>> {
  const { db, currentUser, method, pathname, queryParams, jsonBody, options } = ctx;

  // ---- SONGS ----
  if (pathname === '/api/songs' && method === 'GET') {
    try {
      const q = query(collection(db, 'songs'), where('isActive', '==', true), limit(200));
      const snap = await getDocs(q);
      const list = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          id: d.id,
          title: String(data.title || ''),
          author: String(data.author || ''),
          musical_key: String(data.musicalKey || 'C'),
          bpm: Number(data.bpm || 72),
          category: String(data.category || 'adoracion'),
          background_url: remapLegacyFactoryBackdropUrl(data.backgroundUrl),
          version: Number(data.version || 1),
          created_at: tsToIso(data.createdAt),
          updated_at: tsToIso(data.updatedAt),
          sections: Array.isArray(data.sections) ? data.sections : [],
        };
      });
      list.sort((a, b) => a.title.localeCompare(b.title));
      return { handled: true, data: list as unknown as T };
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'songs');
    }
  }

  if (pathname === '/api/songs' && method === 'POST') {
    await assertCloudPermission(currentUser, 'songs', 'create');
    const id = `song_${uuid().replace(/-/g, '').slice(0, 16)}`;
    const rawSections = Array.isArray(jsonBody.sections) ? jsonBody.sections : [];
    const sections = rawSections.slice(0, 40).map((secRaw, idx) => {
      const sec = (secRaw && typeof secRaw === 'object' ? secRaw : {}) as Record<string, unknown>;
      return {
        id: String(sec.id || uuid()),
        song_id: id,
        section_type: String(sec.section_type || 'verso'),
        label: String(sec.label || `Estrofa ${idx + 1}`),
        lyrics: String(sec.lyrics || ''),
        chords: String(sec.chords || ''),
        sort_order: idx,
      };
    });
    try {
      await setDoc(doc(db, 'songs', id), {
        title: String(jsonBody.title || 'Nueva Canción').slice(0, 160),
        author: String(jsonBody.author || '').slice(0, 160),
        musicalKey: String(jsonBody.musical_key || 'C').slice(0, 24),
        bpm: Number(jsonBody.bpm) || 72,
        category: String(jsonBody.category || 'adoracion').slice(0, 60),
        backgroundUrl: sanitizeAssetUrl(jsonBody.background_url || '', false).slice(0, 1000),
        sections,
        ownerId: currentUser.uid,
        isActive: true,
        version: 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(currentUser, 'CREATE_SONG', 'Songs', id, { title: jsonBody.title });
      return { handled: true, data: { id } as unknown as T };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `songs/${id}`);
    }
  }

  if (pathname.startsWith('/api/songs/') && method === 'PUT') {
    await assertCloudPermission(currentUser, 'songs', 'edit');
    const id = safeId(pathname.split('/')[3] || '');
    const sections = Array.isArray(jsonBody.sections)
      ? jsonBody.sections.slice(0, 40).map((secRaw, idx) => {
          const sec = (secRaw && typeof secRaw === 'object' ? secRaw : {}) as Record<string, unknown>;
          return {
            id: String(sec.id || uuid()),
            song_id: id,
            section_type: String(sec.section_type || 'verso'),
            label: String(sec.label || `Estrofa ${idx + 1}`),
            lyrics: String(sec.lyrics || ''),
            chords: String(sec.chords || ''),
            sort_order: idx,
          };
        })
      : undefined;
    try {
      const songRef = doc(db, 'songs', id);
      const snap = await getDoc(songRef);
      if (!snap.exists()) throw new ApiError('Canción no encontrada.', 404);
      const cur = snap.data() as Record<string, unknown>;
      const nextVersion = Number(cur.version || 1) + 1;
      const nextBgUrl =
        jsonBody.background_url !== undefined
          ? sanitizeAssetUrl(jsonBody.background_url, false).slice(0, 1000)
          : String(cur.backgroundUrl || '').slice(0, 1000);
      await updateDoc(songRef, {
        title: String(jsonBody.title ?? cur.title).slice(0, 160),
        author: String(jsonBody.author ?? cur.author).slice(0, 160),
        musicalKey: String(jsonBody.musical_key ?? cur.musicalKey).slice(0, 24),
        bpm: Number(jsonBody.bpm ?? cur.bpm) || 72,
        category: String(jsonBody.category ?? cur.category).slice(0, 60),
        backgroundUrl: nextBgUrl,
        sections: sections ?? cur.sections ?? [],
        version: nextVersion,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(currentUser, 'UPDATE_SONG', 'Songs', id, { title: jsonBody.title ?? cur.title });
      return { handled: true, data: { ok: true, version: nextVersion } as unknown as T };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.UPDATE, `songs/${id}`);
    }
  }

  if (pathname.startsWith('/api/songs/') && method === 'DELETE') {
    await assertCloudPermission(currentUser, 'songs', 'delete');
    const id = safeId(pathname.split('/')[3] || '');
    try {
      await updateDoc(doc(db, 'songs', id), { isActive: false, updatedAt: serverTimestamp() });
      await appendAuditLog(currentUser, 'DELETE_SONG', 'Songs', id);
      return { handled: true, data: { ok: true } as unknown as T };
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `songs/${id}`);
    }
  }

  // ---- PRESENTATIONS ----
  if (pathname === '/api/presentations' && method === 'GET') {
    try {
      const q = query(collection(db, 'presentations'), where('isActive', '==', true), limit(100));
      const snap = await getDocs(q);
      const presentations = await Promise.all(
        snap.docs.map(async (d) => {
          const data = d.data() as Record<string, unknown>;
          const slidesQ = query(
            collection(db, 'presentations', d.id, 'slides'),
            where('presentationId', '==', d.id),
            limit(150)
          );
          let slides: Array<Record<string, unknown>> = [];
          try {
            const slidesSnap = await getDocs(slidesQ);
            slides = slidesSnap.docs
              .map((sd) => {
                const s = sd.data() as Record<string, unknown>;
                return {
                  id: sd.id,
                  presentation_id: d.id,
                  title: String(s.title || ''),
                  body: String(s.body || ''),
                  notes: String(s.notes || ''),
                  background_url: remapLegacyFactoryBackdropUrl(s.backgroundUrl || ''),
                  layout_type: String(s.layoutType || 'center'),
                  render_mode: String(s.renderMode || 'text'),
                  slide_image_url: String(s.slideImageUrl || ''),
                  canvas_json: s.canvasData ? JSON.stringify(s.canvasData) : '',
                  sort_order: Number(s.sortOrder || 0),
                };
              })
              .sort((a, b) => Number(a.sort_order) - Number(b.sort_order));
          } catch (slideErr) {
            handleFirestoreError(slideErr, OperationType.LIST, `presentations/${d.id}/slides`);
          }
          return {
            id: d.id,
            title: String(data.title || ''),
            description: String(data.description || ''),
            aspect_ratio: String(data.aspectRatio || '16:9'),
            ministry_id: data.ministryId ? String(data.ministryId) : null,
            version: Number(data.version || 1),
            created_at: tsToIso(data.createdAt),
            updated_at: tsToIso(data.updatedAt),
            slides,
          };
        })
      );
      presentations.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      return { handled: true, data: presentations as unknown as T };
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'presentations');
    }
  }

  if (pathname === '/api/presentations' && method === 'POST') {
    await assertCloudPermission(currentUser, 'presentations', 'create');
    const id = `pres_${uuid().replace(/-/g, '').slice(0, 16)}`;
    const slidesInput = Array.isArray(jsonBody.slides) ? jsonBody.slides : [];
    try {
      const batch = writeBatch(db);
      const presPayload: Record<string, unknown> = {
        title: String(jsonBody.title || 'Nueva Presentación').slice(0, 180),
        description: String(jsonBody.description || '').slice(0, 500),
        aspectRatio: jsonBody.aspect_ratio === '4:3' ? '4:3' : '16:9',
        ownerId: currentUser.uid,
        isActive: true,
        slideCount: slidesInput.length,
        version: 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (jsonBody.ministry_id) presPayload.ministryId = String(jsonBody.ministry_id).slice(0, 128);
      batch.set(doc(db, 'presentations', id), presPayload);

      slidesInput.slice(0, 150).forEach((slRaw, idx) => {
        const sl = (slRaw && typeof slRaw === 'object' ? slRaw : {}) as Record<string, unknown>;
        const sId = safeId(String(sl.id || `sl_${idx}_${uuid().slice(0, 8)}`));
        const parsedCanvas = parseSlideCanvasJson(sl.canvas_json);
        const slideDoc: Record<string, unknown> = {
          presentationId: id,
          title: String(sl.title || `Diapositiva ${idx + 1}`).slice(0, 200),
          body: String(sl.body || '').slice(0, 8000),
          notes: String(sl.notes || '').slice(0, 4000),
          backgroundUrl: sanitizeAssetUrl(sl.background_url || '', false).slice(0, 2000),
          layoutType: String(sl.layout_type || 'center').slice(0, 40),
          renderMode: sl.render_mode === 'image_slide' || sl.render_mode === 'canvas' ? sl.render_mode : 'text',
          slideImageUrl: sanitizeAssetUrl(sl.slide_image_url || '', true).slice(0, 350000),
          sortOrder: idx,
          ownerId: currentUser.uid,
          updatedAt: serverTimestamp(),
        };
        if (parsedCanvas) slideDoc.canvasData = sanitizeForFirestore(parsedCanvas);
        batch.set(doc(db, 'presentations', id, 'slides', sId), slideDoc);
      });

      await batch.commit();
      await appendAuditLog(currentUser, 'CREATE_PRESENTATION', 'Presentations', id, { title: presPayload.title });
      return { handled: true, data: { id } as unknown as T };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `presentations/${id}`);
    }
  }

  if (pathname === '/api/presentations/import' && method === 'POST') {
    await assertCloudPermission(currentUser, 'presentations', 'create');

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
      backgroundUrl: string;
      layoutType: string;
      renderMode: 'text' | 'image_slide' | 'canvas';
      slideImageUrl: string;
    }> = [];

    if (rawSlidesFromJson && rawSlidesFromJson.length > 0) {
      targetPresId = String(jsonBody.presentationId || '').trim();
      customTitle = String(jsonBody.title || '').trim();
      description = String(jsonBody.description || 'Importada desde PowerPoint').slice(0, 500);
      aspectRatio = jsonBody.aspectRatio === '4:3' ? '4:3' : '16:9';

      normalizedSlides = rawSlidesFromJson.slice(0, 150).map((raw, idx) => {
        const sl = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
        const safeImg = sanitizeAssetUrl(sl.slide_image_url || '', true).slice(0, 350000);
        const requestedMode = sl.render_mode;
        const renderMode: 'text' | 'image_slide' | 'canvas' =
          requestedMode === 'image_slide' && safeImg
            ? 'image_slide'
            : requestedMode === 'canvas'
            ? 'canvas'
            : 'text';
        const safeBg =
          renderMode === 'image_slide'
            ? sanitizeAssetUrl(sl.background_url || '', false).slice(0, 2000)
            : sanitizeAssetUrl(sl.background_url || '', false).slice(0, 2000) ||
              PRESENTATION_SANCTUARY_BACKDROP_URL;

        return {
          title: String(sl.title || `Diapositiva ${idx + 1}`).slice(0, 200),
          body: String(sl.body || '').slice(0, 8000),
          notes: String(sl.notes || '').slice(0, 4000),
          backgroundUrl: safeBg,
          layoutType: String(sl.layout_type || (renderMode === 'image_slide' ? 'image' : 'center')).slice(0, 40),
          renderMode,
          slideImageUrl: renderMode === 'image_slide' ? safeImg : '',
        };
      });
    } else {
      const file = fd?.get('file') as File | null;
      if (!file) throw new ApiError('No se recibió archivo para importar.', 400);
      if (file.size > 45 * 1024 * 1024) {
        throw new ApiError('El archivo de presentación supera el límite de 45 MB.', 400);
      }
      const ext = file.name.split('.').pop()?.toLowerCase() || '';
      targetPresId = String(fd?.get('presentationId') || '').trim();
      customTitle = String(fd?.get('title') || file.name.replace(/\.[^.]+$/, '')).trim();

      if (ext === 'pdf') {
        throw new ApiError(
          'Los archivos PDF requieren el servidor local para convertirse en imágenes. En modo Nube/Offline importa archivos .pptx o .ppt directamente.',
          400
        );
      }
      if (ext !== 'pptx' && ext !== 'ppt') {
        throw new ApiError('Formato no soportado. Selecciona un archivo .pptx o .ppt.', 400);
      }

      if (typeof document !== 'undefined') {
        const imported = await importPresentationInBrowser(file, { title: customTitle });
        customTitle = imported.title;
        description = imported.description.slice(0, 500);
        aspectRatio = imported.aspectRatio;
        normalizedSlides = imported.slides.slice(0, 150).map((sl, idx) => ({
          title: String(sl.title || `Diapositiva ${idx + 1}`).slice(0, 200),
          body: String(sl.body || '').slice(0, 8000),
          notes: String(sl.notes || '').slice(0, 4000),
          backgroundUrl: '',
          layoutType: 'image',
          renderMode: 'image_slide',
          slideImageUrl: sanitizeAssetUrl(sl.slide_image_url, true).slice(0, 350000),
        }));
      } else {
        const rendered = await renderPresentationToSvgSlides(
          new Uint8Array(await file.arrayBuffer()),
          file.name
        );
        customTitle = customTitle || rendered.title;
        description = rendered.description.slice(0, 500);
        aspectRatio = rendered.aspectRatio;
        normalizedSlides = rendered.slides.slice(0, 150).map((sl, idx) => ({
          title: String(sl.title || `Diapositiva ${idx + 1}`).slice(0, 200),
          body: String(sl.body || sl.title || '').slice(0, 8000),
          notes: String(sl.notes || '').slice(0, 4000),
          backgroundUrl: PRESENTATION_SANCTUARY_BACKDROP_URL,
          layoutType: 'center',
          renderMode: 'text',
          slideImageUrl: '',
        }));
      }
    }

    if (normalizedSlides.length === 0) {
      throw new ApiError('No se encontraron diapositivas válidas para importar.', 400);
    }

    const id = targetPresId ? safeId(targetPresId) : `pres_${uuid().replace(/-/g, '').slice(0, 16)}`;
    try {
      const batch = writeBatch(db);
      let startOrder = 0;
      let existingMeta: Record<string, unknown> | null = null;
      let existingSlidesList: Array<Record<string, unknown>> = [];

      if (targetPresId) {
        const snap = await getDoc(doc(db, 'presentations', id));
        if (!snap.exists()) throw new ApiError('Presentación destino no encontrada.', 404);
        existingMeta = snap.data() as Record<string, unknown>;
        const existingSnap = await getDocs(
          query(collection(db, 'presentations', id, 'slides'), where('presentationId', '==', id), limit(300))
        );
        existingSlidesList = existingSnap.docs
          .map((sd) => {
            const s = sd.data() as Record<string, unknown>;
            return {
              id: sd.id,
              presentation_id: id,
              title: String(s.title || ''),
              body: String(s.body || ''),
              notes: String(s.notes || ''),
              background_url: remapLegacyFactoryBackdropUrl(s.backgroundUrl || ''),
              layout_type: String(s.layoutType || 'center'),
              render_mode: String(s.renderMode || 'text'),
              slide_image_url: String(s.slideImageUrl || ''),
              canvas_json: s.canvasData ? JSON.stringify(s.canvasData) : '',
              sort_order: Number(s.sortOrder || 0),
            };
          })
          .sort((a, b) => Number(a.sort_order) - Number(b.sort_order));

        startOrder = existingSlidesList.length > 0
          ? Number(existingSlidesList[existingSlidesList.length - 1].sort_order || 0) + 1
          : Number(existingMeta?.slideCount || 0);

        batch.update(doc(db, 'presentations', id), {
          slideCount: Math.min(300, existingSlidesList.length + normalizedSlides.length),
          version: Number(existingMeta?.version || 1) + 1,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(doc(db, 'presentations', id), {
          title: (customTitle || 'Presentación Importada').slice(0, 180),
          description,
          aspectRatio,
          ownerId: currentUser.uid,
          isActive: true,
          slideCount: normalizedSlides.length,
          version: 1,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      const appendedResponseSlides: Array<Record<string, unknown>> = [];
      normalizedSlides.forEach((sl, idx) => {
        const sId = `sl_${startOrder + idx}_${uuid().slice(0, 8)}`;
        const sortOrder = startOrder + idx;
        batch.set(doc(db, 'presentations', id, 'slides', sId), {
          presentationId: id,
          title: sl.title,
          body: sl.body,
          notes: sl.notes,
          backgroundUrl: sl.backgroundUrl,
          layoutType: sl.layoutType,
          renderMode: sl.renderMode,
          slideImageUrl: sl.slideImageUrl,
          sortOrder,
          ownerId: currentUser.uid,
          updatedAt: serverTimestamp(),
        });
        appendedResponseSlides.push({
          id: sId,
          presentation_id: id,
          title: sl.title,
          body: sl.body,
          notes: sl.notes,
          background_url: sl.backgroundUrl,
          layout_type: sl.layoutType,
          render_mode: sl.renderMode,
          slide_image_url: sl.slideImageUrl,
          canvas_json: '',
          sort_order: sortOrder,
        });
      });

      await batch.commit();
      await appendAuditLog(currentUser, 'IMPORT_PRESENTATION', 'Presentations', id, {
        title: customTitle || existingMeta?.title || 'Presentación Importada',
        count: normalizedSlides.length,
      });

      const responseSlides = [...existingSlidesList, ...appendedResponseSlides];
      return {
        handled: true,
        data: {
          id,
          title: targetPresId ? String(existingMeta?.title || customTitle || 'Presentación') : customTitle || 'Presentación Importada',
          description: targetPresId ? String(existingMeta?.description || description) : description,
          aspect_ratio: targetPresId ? String(existingMeta?.aspectRatio || aspectRatio) : aspectRatio,
          version: targetPresId ? Number(existingMeta?.version || 1) + 1 : 1,
          slides: responseSlides,
          importedCount: normalizedSlides.length,
        } as unknown as T,
      };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.WRITE, `presentations/${id}`);
    }
  }

  if (pathname.startsWith('/api/presentations/') && method === 'PUT') {
    await assertCloudPermission(currentUser, 'presentations', 'edit');
    const id = safeId(pathname.split('/')[3] || '');
    try {
      const presRef = doc(db, 'presentations', id);
      const presSnap = await getDoc(presRef);
      if (!presSnap.exists()) throw new ApiError('Presentación no encontrada.', 404);
      const cur = presSnap.data() as Record<string, unknown>;

      const batch = writeBatch(db);
      const slidesInput = Array.isArray(jsonBody.slides) ? jsonBody.slides.slice(0, 150) : null;
      batch.update(presRef, {
        title: String(jsonBody.title ?? cur.title).slice(0, 180),
        description: String(jsonBody.description ?? cur.description ?? '').slice(0, 500),
        slideCount: slidesInput ? slidesInput.length : Number(cur.slideCount || 0),
        version: Number(cur.version || 1) + 1,
        updatedAt: serverTimestamp(),
      });

      if (slidesInput) {
        const oldSlidesSnap = await getDocs(
          query(collection(db, 'presentations', id, 'slides'), where('presentationId', '==', id), limit(200))
        );
        const existingOwnerById = new Map<string, string>();
        oldSlidesSnap.docs.forEach((oldDoc) => {
          const owner = oldDoc.data()?.ownerId;
          if (typeof owner === 'string' && owner) existingOwnerById.set(oldDoc.id, owner);
        });
        const keepIds = new Set<string>();
        slidesInput.forEach((slRaw, idx) => {
          const sl = (slRaw && typeof slRaw === 'object' ? slRaw : {}) as Record<string, unknown>;
          const sId = safeId(String(sl.id || `sl_${idx}_${uuid().slice(0, 8)}`));
          keepIds.add(sId);
          const parsedCanvas = parseSlideCanvasJson(sl.canvas_json);
          const slideOwnerId = existingOwnerById.get(sId) || currentUser.uid;
          const slideDoc: Record<string, unknown> = {
            presentationId: id,
            title: String(sl.title || '').slice(0, 200),
            body: String(sl.body || '').slice(0, 8000),
            notes: String(sl.notes || '').slice(0, 4000),
            backgroundUrl: sanitizeAssetUrl(sl.background_url || '', false).slice(0, 2000),
            layoutType: String(sl.layout_type || 'center').slice(0, 40),
            renderMode: sl.render_mode === 'image_slide' || sl.render_mode === 'canvas' ? sl.render_mode : 'text',
            slideImageUrl: sanitizeAssetUrl(sl.slide_image_url || '', true).slice(0, 350000),
            sortOrder: idx,
            ownerId: slideOwnerId,
            updatedAt: serverTimestamp(),
          };
          if (parsedCanvas) slideDoc.canvasData = sanitizeForFirestore(parsedCanvas);
          batch.set(doc(db, 'presentations', id, 'slides', sId), slideDoc);
        });
        oldSlidesSnap.docs.forEach((oldDoc) => {
          if (!keepIds.has(oldDoc.id)) {
            batch.delete(oldDoc.ref);
          }
        });
      }
      await batch.commit();
      await appendAuditLog(currentUser, 'UPDATE_PRESENTATION', 'Presentations', id, { title: jsonBody.title ?? cur.title });
      return { handled: true, data: { ok: true } as unknown as T };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.WRITE, `presentations/${id}`);
    }
  }

  if (pathname.startsWith('/api/presentations/') && method === 'DELETE') {
    await assertCloudPermission(currentUser, 'presentations', 'delete');
    const id = safeId(pathname.split('/')[3] || '');
    try {
      await updateDoc(doc(db, 'presentations', id), { isActive: false, updatedAt: serverTimestamp() });
      await appendAuditLog(currentUser, 'DELETE_PRESENTATION', 'Presentations', id);
      return { handled: true, data: { ok: true } as unknown as T };
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `presentations/${id}`);
    }
  }

  // ---- MEDIA, YOUTUBE & DRIVE ----
  if (pathname === '/api/media/youtube' && method === 'POST') {
    await assertCloudPermission(currentUser, 'youtube', 'create');
    const rawUrl = String(jsonBody.url || '').trim();
    const directId = String(jsonBody.youtubeId || '').trim();
    const ytId =
      (/^[A-Za-z0-9_-]{6,20}$/.test(directId) ? directId : '') ||
      extractYouTubeVideoId(rawUrl);
    if (!ytId) throw new ApiError('URL o ID de YouTube inválido.', 400);
    const id = `media_${uuid().replace(/-/g, '').slice(0, 16)}`;
    try {
      await setDoc(doc(db, 'mediaAssets', id), {
        title: String(jsonBody.title || `YouTube · ${ytId}`).slice(0, 180),
        mediaType: 'youtube',
        sourceType: 'youtube',
        url: `https://www.youtube.com/watch?v=${ytId}`,
        mimeType: 'video/youtube',
        fileSize: 0,
        durationSec: 0,
        category: String(jsonBody.category || 'youtube').slice(0, 60),
        tags: 'youtube',
        driveFileId: '',
        youtubeId: ytId,
        ownerId: currentUser.uid,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(currentUser, 'ADD_YOUTUBE', 'MediaAssets', id, { youtube_id: ytId });
      return { handled: true, data: { id, youtube_id: ytId, url: `https://www.youtube.com/watch?v=${ytId}` } as unknown as T };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `mediaAssets/${id}`);
    }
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
    const permMod: AppModule = mediaType === 'video' ? 'videos' : mediaType === 'audio' ? 'audio' : 'images';
    const session = await ensureCloudSessionUser(currentUser);
    if (
      !hasCloudPermission(session, permMod, 'create') &&
      !(category === 'announcement' && (mediaType === 'image' || mediaType === 'video') && hasCloudPermission(session, 'announcements', 'create'))
    ) {
      throw new ApiError('No tienes permiso para agregar recursos en esta categoría.', 403);
    }
    const id = `media_${uuid().replace(/-/g, '').slice(0, 16)}`;
    const title = String(jsonBody.title || (mediaType === 'video' ? 'Video en la nube' : 'Imagen en la nube')).slice(0, 180);
    const urlPath = safeRemoteUrl.split(/[?#]/)[0].toLowerCase();
    const mime =
      mediaType === 'video'
        ? urlPath.endsWith('.webm')
          ? 'video/webm'
          : urlPath.endsWith('.mov')
          ? 'video/quicktime'
          : urlPath.endsWith('.m4v')
          ? 'video/x-m4v'
          : 'video/mp4'
        : mediaType === 'audio'
        ? 'audio/mpeg'
        : 'image/jpeg';
    const driveId = extractGoogleDriveFileId(rawUrl) || extractGoogleDriveFileId(safeRemoteUrl);
    try {
      await setDoc(doc(db, 'mediaAssets', id), {
        title,
        mediaType,
        sourceType: driveId ? 'drive' : 'url',
        url: safeRemoteUrl.slice(0, 2000),
        mimeType: mime,
        fileSize: 0,
        durationSec: 0,
        category,
        tags: driveId ? 'google-drive' : 'cloud-url',
        driveFileId: driveId.slice(0, 180),
        youtubeId: '',
        ownerId: currentUser.uid,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(currentUser, 'ADD_MEDIA_URL', 'MediaAssets', id, { title, mediaType, category });
      return { handled: true, data: { id, title, media_type: mediaType, category, url: safeRemoteUrl } as unknown as T };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `mediaAssets/${id}`);
    }
  }

  if (pathname === '/api/media/upload' && method === 'POST') {
    const fd = options.body instanceof FormData ? options.body : null;
    if (!fd) throw new ApiError('No se recibió archivo.', 400);
    return { handled: true, data: (await uploadCloudMediaWithProgress(fd)) as unknown as T };
  }

  if (pathname === '/api/media' && method === 'GET') {
    const typeFilter = queryParams.get('type');
    try {
      const q = query(collection(db, 'mediaAssets'), where('isActive', '==', true), limit(150));
      const snap = await getDocs(q);
      const list = snap.docs
        .map((d) => {
          const data = d.data() as Record<string, unknown>;
          const rawUrl = String(data.url || '');
          const isFactoryPreset = d.id.startsWith('media_bg_');
          return {
            id: d.id,
            title: String(data.title || ''),
            media_type: String(data.mediaType || 'image'),
            source_type: String(data.sourceType || 'local'),
            url: isFactoryPreset ? remapLegacyFactoryBackdropUrl(rawUrl) : rawUrl,
            storage_path: String(data.storagePath || ''),
            chunk_count: Number(data.chunkCount || 0),
            mime_type: String(data.mimeType || ''),
            file_size: Number(data.fileSize || 0),
            duration_sec: Number(data.durationSec || 0),
            category: String(data.category || ''),
            tags: String(data.tags || ''),
            drive_file_id: String(data.driveFileId || ''),
            youtube_id: String(data.youtubeId || ''),
            offline_cached: 1,
            created_at: tsToIso(data.createdAt),
            updated_at: tsToIso(data.updatedAt),
            _isLegacyNonPreset: !isFactoryPreset && isLegacyFactoryBackdropUrl(rawUrl),
          };
        })
        .filter(
          (m) =>
            !m._isLegacyNonPreset &&
            (!typeFilter
              ? true
              : typeFilter === 'announcement'
              ? m.category === 'announcement' && (m.media_type === 'image' || m.media_type === 'video')
              : m.media_type === typeFilter)
        )
        .map(({ _isLegacyNonPreset: _drop, ...rest }) => rest);
      list.sort((a, b) => b.created_at.localeCompare(a.created_at));
      return { handled: true, data: list as unknown as T };
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'mediaAssets');
    }
  }

  if (pathname.startsWith('/api/media/') && method === 'DELETE') {
    const session = await ensureCloudSessionUser(currentUser);
    if (
      !hasCloudPermission(session, 'images', 'delete') &&
      !hasCloudPermission(session, 'videos', 'delete') &&
      !hasCloudPermission(session, 'announcements', 'delete') &&
      !hasCloudPermission(session, 'audio', 'delete')
    ) {
      throw new ApiError('No tienes permiso para eliminar archivos multimedia.', 403);
    }
    const id = safeId(pathname.split('/')[3] || '');
    try {
      const snap = await getDoc(doc(db, 'mediaAssets', id));
      const existingData = snap.exists() ? (snap.data() as Record<string, unknown>) : null;
      await updateDoc(doc(db, 'mediaAssets', id), { isActive: false, updatedAt: serverTimestamp() });
      if (existingData?.storagePath) {
        const storage = getFirebaseStorage();
        if (storage) {
          await deleteObject(storageRef(storage, String(existingData.storagePath))).catch(() => {});
        }
      }
      if (Number(existingData?.chunkCount || 0) > 0 || String(existingData?.url || '').startsWith(CLOUD_CHUNKED_MEDIA_PREFIX)) {
        const chunksSnap = await getDocs(
          query(collection(db, 'mediaAssets', id, 'chunks'), where('assetId', '==', id), limit(100))
        ).catch(() => null);
        if (chunksSnap && !chunksSnap.empty) {
          const batch = writeBatch(db);
          chunksSnap.docs.forEach((cDoc) => batch.delete(cDoc.ref));
          await batch.commit().catch(() => {});
        }
      }
      await deleteMediaBlobOffline(id).catch(() => {});
      if (existingData?.url) {
        await deleteMediaBlobOffline(String(existingData.url)).catch(() => {});
      }
      await appendAuditLog(currentUser, 'DELETE_MEDIA', 'MediaAssets', id);
      return { handled: true, data: { ok: true } as unknown as T };
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `mediaAssets/${id}`);
    }
  }

  if (pathname === '/api/drive/connections') {
    if (method === 'POST') {
      await assertCloudPermission(currentUser, 'drive', 'operate');
      return { handled: true, data: { ok: true, accountEmail: jsonBody.accountEmail || '' } as unknown as T };
    }
    return { handled: true, data: [] as unknown as T };
  }

  if (pathname === '/api/drive/cache' && method === 'POST') {
    await assertCloudPermission(currentUser, 'drive', 'operate');
    const fileId = String(jsonBody.fileId || '').trim();
    if (!/^[A-Za-z0-9_-]{4,180}$/.test(fileId)) {
      throw new ApiError('Identificador de Google Drive inválido.', 400);
    }
    const reqHeaders = new Headers(options.headers || {});
    const driveToken = reqHeaders.get('x-drive-token') || '';
    if (!driveToken) {
      throw new ApiError('La sesión de Google Drive expiró. Vuelve a conectar tu cuenta.', 401);
    }

    const rawName = String(jsonBody.name || jsonBody.fileName || 'Archivo de Google Drive').trim();
    const title = rawName.replace(/\.[^.]+$/, '').slice(0, 180) || 'Archivo de Google Drive';
    const declaredMime = String(jsonBody.mimeType || '').split(';')[0].trim().toLowerCase();

    const driveRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
      {
        headers: { Authorization: `Bearer ${driveToken}` },
      }
    );
    if (driveRes.status === 401) {
      throw new ApiError('La sesión de Google Drive expiró. Vuelve a conectar tu cuenta.', 401);
    }
    if (!driveRes.ok) {
      throw new ApiError(`No se pudo descargar el archivo desde Google Drive (HTTP ${driveRes.status}).`, 502);
    }

    const blob = await driveRes.blob();
    const headerMime = String(driveRes.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const effectiveMime =
      CLOUD_ALLOWED_MEDIA_MIME.has(headerMime)
        ? headerMime
        : CLOUD_ALLOWED_MEDIA_MIME.has(declaredMime)
        ? declaredMime
        : blob.type || declaredMime || 'application/octet-stream';

    if (effectiveMime.startsWith('text/html')) {
      throw new ApiError('Google Drive devolvió una página HTML en lugar del archivo multimedia.', 502);
    }

    const extFromMime =
      effectiveMime === 'video/webm'
        ? '.webm'
        : effectiveMime === 'video/quicktime'
        ? '.mov'
        : effectiveMime === 'video/x-m4v'
        ? '.m4v'
        : effectiveMime.startsWith('video/')
        ? '.mp4'
        : effectiveMime.startsWith('audio/')
        ? '.mp3'
        : effectiveMime === 'image/png'
        ? '.png'
        : '.jpg';
    const safeFileName = /\.[a-z0-9]{2,5}$/i.test(rawName) ? rawName : `${rawName}${extFromMime}`;
    const fileObj = new File([blob], safeFileName, { type: effectiveMime });
    const mediaType: 'image' | 'video' | 'audio' = effectiveMime.startsWith('video/')
      ? 'video'
      : effectiveMime.startsWith('audio/')
      ? 'audio'
      : 'image';
    const category = String(jsonBody.category || mediaType).trim().slice(0, 60);

    const fd = new FormData();
    fd.append('title', title);
    fd.append('category', category);
    fd.append('file', fileObj);

    const created = await uploadCloudMediaWithProgress(fd, undefined, {
      sourceType: 'drive',
      driveFileId: fileId,
      tags: 'google-drive',
    });
    return { handled: true, data: created as unknown as T };
  }

  return { handled: false };
}
