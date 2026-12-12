import React, { useEffect, useMemo, useState } from 'react';
import { Copy, FileSliders, FileUp, Plus, Search, Trash2, Wand2 } from 'lucide-react';
import {
  PRESENTATION_SANCTUARY_BACKDROP_URL,
  isVideoAssetUrl,
} from '../../../../shared/mediaSanitizers';
import { extractSlideSummaryText, parseSlideCanvasJson } from '../../../../shared/types';
import { apiFetch, loadOfflineSnapshot, resolveAssetUrl, saveOfflineSnapshot } from '../../../services/api';
import { ResolvedMediaBackdrop, ResolvedMediaImg } from '../../MediaUploadFeedback';
import { SlideCanvasRenderer } from '../../presentations/SlideCanvasRenderer';
import { SlideStudio } from '../../presentations/SlideStudio';
import { ImportDeckModal } from '../../presentations/ImportDeckModal';
import { SLIDE_TEMPLATES_16_9 } from '../../presentations/slideTemplates';

export const PresentationsModule: React.FC<{
  onProject: (patch: Record<string, unknown>) => void;
  onStudioModeChange?: (active: boolean) => void;
}> = ({ onProject, onStudioModeChange }) => {
  const [presentations, setPresentations] = useState<any[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [search, setSearch] = useState('');
  const [studioPresentationId, setStudioPresentationId] = useState<string | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [importTargetDeck, setImportTargetDeck] = useState<{ id: string; title: string } | null>(null);

  const load = async () => {
    try {
      const res = await apiFetch('/api/presentations');
      setPresentations(res);
      saveOfflineSnapshot('presentations', res);
      if (res?.[0] && !selectedId) setSelectedId(res[0].id);
    } catch {
      const cached = await loadOfflineSnapshot('presentations');
      if (cached) {
        setPresentations(cached);
        if (cached?.[0] && !selectedId) setSelectedId(cached[0].id);
      }
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    onStudioModeChange?.(Boolean(studioPresentationId));
    return () => onStudioModeChange?.(false);
  }, [studioPresentationId, onStudioModeChange]);

  const filteredPresentations = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return presentations;
    return presentations.filter(
      (p) =>
        String(p.title || '').toLowerCase().includes(q) ||
        String(p.description || '').toLowerCase().includes(q)
    );
  }, [presentations, search]);

  const selected = presentations.find((p) => p.id === selectedId);
  const studioPresentation = presentations.find((p) => p.id === studioPresentationId);

  const projectDeckSlide = (pres: any, idx: number) => {
    const slides = pres?.slides || [];
    const sl = slides[idx];
    if (!sl) return;
    const nextSl = slides[idx + 1];
    const parsedCanvas = parseSlideCanvasJson(sl.canvas_json);
    const renderMode =
      sl.render_mode === 'image_slide' && sl.slide_image_url
        ? 'image_slide'
        : sl.render_mode === 'canvas' || parsedCanvas
        ? 'canvas'
        : 'text';
    const isVisualSlide = renderMode === 'image_slide' || renderMode === 'canvas';
    const nextIsVisual =
      nextSl &&
      ((nextSl.render_mode === 'image_slide' && Boolean(nextSl.slide_image_url)) ||
        nextSl.render_mode === 'canvas' ||
        Boolean(parseSlideCanvasJson(nextSl.canvas_json)));

    const resolvedBgUrl =
      renderMode === 'image_slide'
        ? sl.slide_image_url
        : sl.background_url || PRESENTATION_SANCTUARY_BACKDROP_URL;

    onProject({
      mode: 'live',
      itemType: 'slide',
      itemId: pres.id,
      title: sl.title || pres.title,
      subtitle: isVisualSlide ? '' : pres.title,
      content: isVisualSlide ? '' : sl.body || '',
      chords: '',
      reference: '',
      sectionLabel: `Diapositiva ${idx + 1}`,
      slideIndex: idx,
      totalSlides: slides.length,
      nextLabel: nextSl ? `Diapositiva ${idx + 2}` : '',
      nextContent: nextSl && !nextIsVisual ? nextSl.body || '' : '',
      backgroundUrl: resolvedBgUrl,
      backgroundMediaType: isVideoAssetUrl(resolvedBgUrl) ? 'video' : 'image',
      slideRenderMode: renderMode,
      slideImageUrl: renderMode === 'image_slide' ? sl.slide_image_url || '' : '',
      slideCanvas: renderMode === 'canvas' ? parsedCanvas : null,
      mediaType: 'none',
      mediaUrl: '',
      youtubeId: '',
    });
  };

  const createDesignPresentation = async (e?: React.FormEvent, openStudio = true) => {
    e?.preventDefault();
    const titleToUse = newTitle.trim() || `Presentación ${presentations.length + 1}`;
    const starterCanvas = SLIDE_TEMPLATES_16_9[1].build();
    const res = await apiFetch('/api/presentations', {
      method: 'POST',
      body: JSON.stringify({
        title: titleToUse,
        description: 'Creada en Estudio 16:9',
        slides: [
          {
            title: titleToUse,
            body: extractSlideSummaryText({ canvas_json: starterCanvas, title: titleToUse }),
            notes: '',
            background_url:
              starterCanvas.background.type === 'image' ? starterCanvas.background.imageUrl || '' : '',
            layout_type: 'center',
            render_mode: 'canvas',
            slide_image_url: '',
            canvas_json: JSON.stringify(starterCanvas),
          },
        ],
      }),
    });
    setNewTitle('');
    setSelectedId(res.id);
    await load();
    if (openStudio && res?.id) {
      setStudioPresentationId(res.id);
    }
  };

  const addQuickSlide = async () => {
    if (!selected) return;
    const starterCanvas = SLIDE_TEMPLATES_16_9[0].build();
    const nextSlides = [
      ...(selected.slides || []),
      {
        title: `Diapositiva ${(selected.slides?.length || 0) + 1}`,
        body: 'Haz doble clic para editar',
        notes: '',
        background_url: '',
        layout_type: 'center',
        render_mode: 'canvas',
        slide_image_url: '',
        canvas_json: JSON.stringify(starterCanvas),
      },
    ];
    await apiFetch(`/api/presentations/${selected.id}`, {
      method: 'PUT',
      body: JSON.stringify({ ...selected, slides: nextSlides }),
    });
    await load();
  };

  const duplicatePresentation = async (pres: any) => {
    const res = await apiFetch('/api/presentations', {
      method: 'POST',
      body: JSON.stringify({
        title: `${pres.title} (Copia)`,
        description: pres.description || '',
        aspect_ratio: pres.aspect_ratio || '16:9',
        slides: (pres.slides || []).map((sl: any) => ({
          title: sl.title || '',
          body: sl.body || '',
          notes: sl.notes || '',
          background_url: sl.background_url || '',
          layout_type: sl.layout_type || 'center',
          render_mode: sl.render_mode || 'text',
          slide_image_url: sl.slide_image_url || '',
          canvas_json: sl.canvas_json || '',
        })),
      }),
    });
    await load();
    if (res?.id) setSelectedId(res.id);
  };

  const deletePresentation = async (pres: any) => {
    await apiFetch(`/api/presentations/${pres.id}`, { method: 'DELETE' });
    if (selectedId === pres.id) setSelectedId('');
    if (studioPresentationId === pres.id) setStudioPresentationId(null);
    await load();
  };

  if (studioPresentation) {
    return (
      <SlideStudio
        presentation={studioPresentation}
        onBack={() => {
          setStudioPresentationId(null);
          void load();
        }}
        onSaved={(updated) => {
          setPresentations((prev) => prev.map((p) => (p.id === updated.id ? { ...p, ...updated } : p)));
        }}
        onProjectSlide={projectDeckSlide}
      />
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
      <div className="lg:col-span-4 rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-base font-bold text-white flex items-center gap-2">
            <FileSliders className="w-4 h-4 text-cyan-400" />
            Presentaciones
          </h2>
          <button
            type="button"
            onClick={() => {
              setImportTargetDeck(null);
              setShowImportModal(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400 whitespace-nowrap"
          >
            <FileUp className="w-3.5 h-3.5" />
            Importar PDF / PPT
          </button>
        </div>

        <form onSubmit={(e) => void createDesignPresentation(e, true)} className="flex gap-2">
          <input
            type="text"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="Nueva presentación en Estudio..."
            className="flex-1 rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 text-cyan-200 text-xs font-semibold hover:bg-cyan-500/25 whitespace-nowrap"
          >
            <Wand2 className="w-3.5 h-3.5" />
            Diseñar
          </button>
        </form>

        {presentations.length > 4 && (
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar presentación..."
              className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
          </div>
        )}

        <div className="space-y-2 max-h-[62vh] overflow-y-auto pr-0.5">
          {filteredPresentations.map((p) => {
            const firstSlide = p.slides?.[0];
            const firstCanvas = firstSlide ? parseSlideCanvasJson(firstSlide.canvas_json) : null;
            const isSelected = selected?.id === p.id;
            return (
              <div
                key={p.id}
                onClick={() => setSelectedId(p.id)}
                className={`group rounded-lg border p-2.5 cursor-pointer flex items-center gap-3 transition-colors ${
                  isSelected
                    ? 'border-cyan-500 bg-cyan-500/15 text-white'
                    : 'border-[#1E2942] bg-[#070B12] text-slate-300 hover:border-cyan-500/40'
                }`}
              >
                <div className="w-20 shrink-0 rounded overflow-hidden border border-[#1E2942] bg-black aspect-video pointer-events-none">
                  {firstSlide?.render_mode === 'image_slide' && firstSlide.slide_image_url ? (
                    <ResolvedMediaImg
                      src={resolveAssetUrl(firstSlide.slide_image_url)}
                      alt={p.title}
                      className="w-full h-full object-contain"
                    />
                  ) : firstCanvas ? (
                    <SlideCanvasRenderer canvas={firstCanvas} />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-[#081635] text-[9px] text-cyan-300 font-semibold px-1 text-center truncate">
                      {p.title}
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold truncate">{p.title}</div>
                  <div className="text-xs text-slate-400 font-mono tabular-nums">
                    {p.slides?.length || 0} {p.slides?.length === 1 ? 'diapositiva' : 'diapositivas'}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void deletePresentation(p);
                  }}
                  title="Eliminar presentación"
                  className="opacity-0 group-hover:opacity-100 p-1.5 rounded text-slate-400 hover:text-red-400 transition-opacity"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
          {filteredPresentations.length === 0 && (
            <p className="text-xs text-slate-400 py-4 text-center">
              No hay presentaciones. Importa un PDF / PowerPoint o diseña una nueva.
            </p>
          )}
        </div>
      </div>

      <div className="lg:col-span-8 rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-3">
        {selected ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#1E2942] pb-2.5">
              <div className="min-w-0">
                <h3 className="font-display text-xl font-bold text-white truncate">{selected.title}</h3>
                <p className="text-xs text-slate-400">
                  {selected.description || `${selected.slides?.length || 0} diapositivas listas`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setStudioPresentationId(selected.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-cyan-400 whitespace-nowrap"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  Editar en Estudio 16:9
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setImportTargetDeck({ id: selected.id, title: selected.title });
                    setShowImportModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-cyan-500/40 whitespace-nowrap"
                >
                  <FileUp className="w-3.5 h-3.5 text-cyan-400" />
                  Agregar PDF / PPT
                </button>
                <button
                  type="button"
                  onClick={addQuickSlide}
                  className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  + Lámina
                </button>
                <button
                  type="button"
                  onClick={() => void duplicatePresentation(selected)}
                  title="Duplicar presentación"
                  className="inline-flex items-center gap-1 rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 text-xs font-semibold text-slate-300 hover:text-white"
                >
                  <Copy className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {(selected.slides || []).map((sl: any, idx: number) => {
                const canvasData = parseSlideCanvasJson(sl.canvas_json);
                const isImageSlide = sl.render_mode === 'image_slide' && Boolean(sl.slide_image_url);
                return (
                  <div key={sl.id || idx} className="rounded-lg border border-[#1E2942] bg-[#070B12] overflow-hidden">
                    <div
                      onClick={() => setStudioPresentationId(selected.id)}
                      className="relative aspect-video bg-black cursor-pointer overflow-hidden"
                      title="Clic para abrir en el Estudio 16:9"
                    >
                      {isImageSlide ? (
                        <ResolvedMediaImg
                          src={resolveAssetUrl(sl.slide_image_url)}
                          alt={sl.title}
                          className="w-full h-full object-contain bg-black"
                        />
                      ) : canvasData ? (
                        <SlideCanvasRenderer canvas={canvasData} className="pointer-events-none" />
                      ) : (
                        <div className="relative w-full h-full flex items-center justify-center p-4 text-center overflow-hidden">
                          {sl.background_url && (
                            <ResolvedMediaBackdrop
                              src={resolveAssetUrl(sl.background_url)}
                              mediaType={isVideoAssetUrl(sl.background_url) ? 'video' : 'image'}
                              alt={sl.title}
                              className="absolute inset-0 w-full h-full object-cover opacity-55"
                            />
                          )}
                          <div className="relative z-10">
                            <div className="text-xs font-semibold text-cyan-300">{sl.title}</div>
                            <p className="text-sm font-bold text-white whitespace-pre-line mt-1">{sl.body}</p>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="p-3 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-white truncate">
                          {idx + 1}. {sl.title || `Diapositiva ${idx + 1}`}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate">
                          {sl.notes || (isImageSlide ? 'Lámina importada' : canvasData ? 'Diseño 16:9' : 'Texto')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => projectDeckSlide(selected, idx)}
                        className="px-3 py-1 rounded bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400 shrink-0"
                      >
                        Proyectar
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          <div className="py-12 text-center space-y-3">
            <p className="text-sm text-slate-300">
              Selecciona una presentación o crea/importa una nueva para comenzar.
            </p>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setImportTargetDeck(null);
                  setShowImportModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400"
              >
                <FileUp className="w-3.5 h-3.5" />
                Importar PDF / PowerPoint
              </button>
              <button
                type="button"
                onClick={() => void createDesignPresentation(undefined, true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-cyan-500/40 bg-cyan-500/15 text-cyan-200 text-xs font-semibold hover:bg-cyan-500/25"
              >
                <Wand2 className="w-3.5 h-3.5" />
                Diseñar desde cero
              </button>
            </div>
          </div>
        )}
      </div>

      <ImportDeckModal
        open={showImportModal}
        targetPresentationId={importTargetDeck?.id}
        targetPresentationTitle={importTargetDeck?.title}
        onClose={() => setShowImportModal(false)}
        onImported={async (deck) => {
          await load();
          if (deck?.id) {
            setSelectedId(deck.id);
          }
        }}
      />
    </div>
  );
};
