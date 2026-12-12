import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Bold,
  Check,
  ChevronDown,
  Copy,
  Eye,
  EyeOff,
  FileUp,
  Image as ImageIcon,
  Italic,
  Layers,
  LayoutTemplate,
  Lock,
  MonitorPlay,
  Plus,
  Redo2,
  Save,
  Shapes,
  SlidersHorizontal,
  Trash2,
  Type,
  Undo2,
  Unlock,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  PROJECTION_FONT_OPTIONS,
  extractSlideSummaryText,
  parseSlideCanvasJson,
  type ProjectionFontFamily,
  type SlideCanvasData,
  type SlideElement,
  type SlideImageElement,
  type SlideRenderMode,
  type SlideShapeElement,
  type SlideShapeKind,
  type SlideTextElement,
} from '../../../shared/types';
import { apiFetch, resolveAssetUrl, uploadMediaWithProgress } from '../../services/api';
import type { MediaTransferProgress } from '../../services/mediaOfflineCache';
import { isVideoAssetUrl } from '../../../shared/mediaSanitizers';
import {
  FirebaseStorageGuidePanel,
  LocalLargeMediaNoticePanel,
  MediaUploadProgressBar,
  ResolvedMediaBackdrop,
  ResolvedMediaImg,
} from '../MediaUploadFeedback';
import { SlideCanvasRenderer } from './SlideCanvasRenderer';
import {
  SANCTUARY_BACKDROPS,
  SLIDE_TEMPLATES_16_9,
  createImageElement,
  createShapeElement,
  createTextElement,
  legacySlideToCanvas,
  type SlideTemplatePreset,
} from './slideTemplates';
import { ImportDeckModal } from './ImportDeckModal';

export interface StudioSlide {
  id: string;
  title: string;
  body: string;
  notes: string;
  background_url: string;
  layout_type: string;
  render_mode: SlideRenderMode;
  slide_image_url: string;
  canvas_json: string;
}

interface SlideStudioProps {
  presentation: any;
  onBack: () => void;
  onSaved: (updatedPresentation: any) => void;
  onProjectSlide: (presentation: any, slideIndex: number) => void;
}

const COLOR_SWATCHES = [
  '#FFFFFF',
  '#F8FAFC',
  '#67E8F9',
  '#06B6D4',
  '#FCD34D',
  '#F59E0B',
  '#A78BFA',
  '#10B981',
  '#EF4444',
  '#0F172A',
  '#081635',
  '#000000',
];

function normalizeStudioSlide(raw: any, idx: number): StudioSlide {
  const mode: SlideRenderMode =
    raw?.render_mode === 'image_slide' || raw?.render_mode === 'canvas'
      ? raw.render_mode
      : parseSlideCanvasJson(raw?.canvas_json)
      ? 'canvas'
      : 'text';

  let canvasStr = '';
  if (raw?.canvas_json) {
    canvasStr = typeof raw.canvas_json === 'string' ? raw.canvas_json : JSON.stringify(raw.canvas_json);
  }
  return {
    id: raw?.id || `sl-${idx}-${Date.now()}`,
    title: raw?.title || `Diapositiva ${idx + 1}`,
    body: raw?.body || '',
    notes: raw?.notes || '',
    background_url: raw?.background_url || '',
    layout_type: raw?.layout_type || 'center',
    render_mode: mode,
    slide_image_url: raw?.slide_image_url || '',
    canvas_json: canvasStr,
  };
}

export const SlideStudio: React.FC<SlideStudioProps> = ({
  presentation,
  onBack,
  onSaved,
  onProjectSlide,
}) => {
  const [deckTitle, setDeckTitle] = useState(presentation?.title || 'Presentación');
  const [slides, setSlides] = useState<StudioSlide[]>(() => {
    const rawList = Array.isArray(presentation?.slides) ? presentation.slides : [];
    if (rawList.length > 0) {
      return rawList.map((s: any, idx: number) => normalizeStudioSlide(s, idx));
    }
    const blank = SLIDE_TEMPLATES_16_9[0].build();
    return [
      {
        id: `sl-init-${Date.now()}`,
        title: 'Diapositiva 1',
        body: 'Haz doble clic para editar',
        notes: '',
        background_url: '',
        layout_type: 'center',
        render_mode: 'canvas',
        slide_image_url: '',
        canvas_json: JSON.stringify(blank),
      },
    ];
  });
  const [activeSlideIdx, setActiveSlideIdx] = useState(0);
  const [selectedElId, setSelectedElId] = useState<string | null>(null);
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<'props' | 'layers'>('props');
  const [zoomMode, setZoomMode] = useState<'fit' | 50 | 75 | 100>('fit');

  const [showShapeMenu, setShowShapeMenu] = useState(false);
  const [showTemplatesDrawer, setShowTemplatesDrawer] = useState(false);
  const [showImagePicker, setShowImagePicker] = useState<null | 'element' | 'background'>(null);
  const [showImportModal, setShowImportModal] = useState(false);

  const [mediaImages, setMediaImages] = useState<any[]>([]);
  const [mediaVideos, setMediaVideos] = useState<any[]>([]);
  const [bgPickerFilter, setBgPickerFilter] = useState<'all' | 'image' | 'video'>('all');
  const [uploadingImg, setUploadingImg] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<MediaTransferProgress | null>(null);
  const [uploadFileName, setUploadFileName] = useState('');
  const [storageGuideRequired, setStorageGuideRequired] = useState(false);
  const [localOnlyNotice, setLocalOnlyNotice] = useState('');
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'dirty'>('saved');
  const [saveError, setSaveError] = useState('');

  // Undo / Redo history per studio session (slides + deckTitle snapshots)
  const historyRef = useRef<{ past: StudioSlide[][]; future: StudioSlide[][] }>({
    past: [],
    future: [],
  });
  const [historyTick, setHistoryTick] = useState(0);
  const saveTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const activeSlide = slides[activeSlideIdx] || slides[0];
  const activeCanvas: SlideCanvasData = useMemo(
    () => legacySlideToCanvas(activeSlide),
    [activeSlide]
  );

  const selectedElement = useMemo(
    () => activeCanvas.elements.find((el) => el.id === selectedElId) || null,
    [activeCanvas.elements, selectedElId]
  );

  // Load media images and videos for the Image/Background Picker
  const loadMediaImages = useCallback(async () => {
    try {
      const res = await apiFetch('/api/media');
      const rows = Array.isArray(res) ? res : [];
      setMediaImages(rows.filter((m: any) => m.media_type === 'image'));
      setMediaVideos(rows.filter((m: any) => m.media_type === 'video'));
    } catch {
      setMediaImages([]);
      setMediaVideos([]);
    }
  }, []);

  useEffect(() => {
    loadMediaImages();
  }, [loadMediaImages]);

  const persistSlides = useCallback(
    async (nextTitle: string, nextSlides: StudioSlide[]) => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      setSaveState('saving');
      setSaveError('');
      try {
        const payload = {
          title: nextTitle.trim() || 'Presentación sin título',
          description: presentation?.description || '',
          aspect_ratio: presentation?.aspect_ratio || '16:9',
          slides: nextSlides.map((s) => ({
            title: s.title || 'Diapositiva',
            body:
              s.render_mode === 'image_slide'
                ? ''
                : extractSlideSummaryText(s) || s.body || '',
            notes: s.notes || '',
            background_url: s.background_url || '',
            layout_type: s.layout_type || 'center',
            render_mode: s.render_mode,
            slide_image_url: s.slide_image_url || '',
            canvas_json: s.canvas_json || '',
          })),
        };
        await apiFetch(`/api/presentations/${presentation.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setSaveState('saved');
        onSaved({ ...presentation, ...payload, slides: nextSlides });
      } catch (err: any) {
        setSaveState('dirty');
        setSaveError(err?.message || 'Error al guardar cambios.');
      }
    },
    [presentation, onSaved]
  );

  const scheduleAutosave = useCallback(
    (nextTitle: string, nextSlides: StudioSlide[]) => {
      setSaveState('dirty');
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        void persistSlides(nextTitle, nextSlides);
      }, 650);
    },
    [persistSlides]
  );

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  const commitSlides = useCallback(
    (updater: (prev: StudioSlide[]) => StudioSlide[], pushHistory = true) => {
      setSlides((prev) => {
        const next = updater(prev);
        if (pushHistory) {
          historyRef.current.past = [...historyRef.current.past.slice(-29), prev];
          historyRef.current.future = [];
          setHistoryTick((t) => t + 1);
        }
        scheduleAutosave(deckTitle, next);
        return next;
      });
    },
    [deckTitle, scheduleAutosave]
  );

  const handleUndo = useCallback(() => {
    const past = historyRef.current.past;
    if (past.length === 0) return;
    const previous = past[past.length - 1];
    historyRef.current.past = past.slice(0, -1);
    historyRef.current.future = [slides, ...historyRef.current.future.slice(0, 29)];
    setSlides(previous);
    setHistoryTick((t) => t + 1);
    scheduleAutosave(deckTitle, previous);
  }, [slides, deckTitle, scheduleAutosave]);

  const handleRedo = useCallback(() => {
    const future = historyRef.current.future;
    if (future.length === 0) return;
    const next = future[0];
    historyRef.current.future = future.slice(1);
    historyRef.current.past = [...historyRef.current.past.slice(-29), slides];
    setSlides(next);
    setHistoryTick((t) => t + 1);
    scheduleAutosave(deckTitle, next);
  }, [slides, deckTitle, scheduleAutosave]);

  const updateActiveCanvas = useCallback(
    (canvasUpdater: (c: SlideCanvasData) => SlideCanvasData, commitHistory = true) => {
      if (!activeSlide) return;
      commitSlides(
        (prev) =>
          prev.map((sl, idx) => {
            if (idx !== activeSlideIdx) return sl;
            const currentCanvas = legacySlideToCanvas(sl);
            const nextCanvas = canvasUpdater(currentCanvas);
            const summary = extractSlideSummaryText({ canvas_json: nextCanvas, title: sl.title });
            return {
              ...sl,
              render_mode: 'canvas',
              canvas_json: JSON.stringify(nextCanvas),
              body: summary || sl.body,
              background_url:
                nextCanvas.background.type === 'image' && nextCanvas.background.imageUrl
                  ? nextCanvas.background.imageUrl
                  : sl.background_url,
            };
          }),
        commitHistory
      );
    },
    [activeSlide, activeSlideIdx, commitSlides]
  );

  const handleElementChange = useCallback(
    (id: string, patch: Partial<SlideElement>, commit = true) => {
      updateActiveCanvas(
        (c) => ({
          ...c,
          elements: c.elements.map((el) => (el.id === id ? ({ ...el, ...patch } as SlideElement) : el)),
        }),
        commit
      );
    },
    [updateActiveCanvas]
  );

  const handleDeleteElement = useCallback(
    (id: string) => {
      updateActiveCanvas((c) => ({
        ...c,
        elements: c.elements.filter((el) => el.id !== id),
      }));
      if (selectedElId === id) setSelectedElId(null);
      if (editingTextId === id) setEditingTextId(null);
    },
    [updateActiveCanvas, selectedElId, editingTextId]
  );

  // Keyboard shortcuts when not focused inside an input/textarea
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (!inEditable) {
          e.preventDefault();
          handleUndo();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
        if (!inEditable) {
          e.preventDefault();
          handleRedo();
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void persistSlides(deckTitle, slides);
        return;
      }

      if (inEditable || !selectedElement) return;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        if (!selectedElement.locked) handleDeleteElement(selectedElement.id);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        const maxZ = activeCanvas.elements.reduce((m, el) => Math.max(m, el.zIndex || 1), 1);
        const clone: SlideElement = {
          ...selectedElement,
          id: `${selectedElement.type}-${Date.now().toString(36)}`,
          name: `${selectedElement.name} (copia)`,
          x: selectedElement.x + 36,
          y: selectedElement.y + 36,
          zIndex: maxZ + 1,
        };
        updateActiveCanvas((c) => ({ ...c, elements: [...c.elements, clone] }));
        setSelectedElId(clone.id);
      } else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && !selectedElement.locked) {
        e.preventDefault();
        const step = e.shiftKey ? 24 : 6;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        handleElementChange(selectedElement.id, {
          x: selectedElement.x + dx,
          y: selectedElement.y + dy,
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleUndo,
    handleRedo,
    persistSlides,
    deckTitle,
    slides,
    selectedElement,
    activeCanvas.elements,
    handleDeleteElement,
    updateActiveCanvas,
    handleElementChange,
  ]);

  const addTextElement = () => {
    const maxZ = activeCanvas.elements.reduce((m, el) => Math.max(m, el.zIndex || 1), 0);
    const el = createTextElement({}, maxZ + 1);
    updateActiveCanvas((c) => ({ ...c, elements: [...c.elements, el] }));
    setSelectedElId(el.id);
    setEditingTextId(el.id);
    setInspectorTab('props');
  };

  const addShape = (kind: SlideShapeKind) => {
    const maxZ = activeCanvas.elements.reduce((m, el) => Math.max(m, el.zIndex || 1), 0);
    const el = createShapeElement(kind, {}, maxZ + 1);
    updateActiveCanvas((c) => ({ ...c, elements: [...c.elements, el] }));
    setSelectedElId(el.id);
    setShowShapeMenu(false);
    setInspectorTab('props');
  };

  const applyImageChoice = (url: string, explicitMediaType?: 'image' | 'video') => {
    const isVideo = explicitMediaType === 'video' || isVideoAssetUrl(url, explicitMediaType);
    if (showImagePicker === 'background') {
      updateActiveCanvas((c) => ({
        ...c,
        background: {
          ...c.background,
          type: isVideo ? 'video' : 'image',
          imageUrl: isVideo ? '' : url,
          videoUrl: isVideo ? url : '',
          overlayDarkness: c.background.overlayDarkness ?? 40,
        },
      }));
      commitSlides(
        (prev) =>
          prev.map((sl, idx) => (idx === activeSlideIdx ? { ...sl, background_url: url } : sl)),
        false
      );
    } else if (showImagePicker === 'element') {
      if (selectedElement && selectedElement.type === 'image') {
        handleElementChange(selectedElement.id, { src: url });
      } else {
        const maxZ = activeCanvas.elements.reduce((m, el) => Math.max(m, el.zIndex || 1), 0);
        const imgEl = createImageElement(url, {}, maxZ + 1);
        updateActiveCanvas((c) => ({ ...c, elements: [...c.elements, imgEl] }));
        setSelectedElId(imgEl.id);
      }
    }
    setShowImagePicker(null);
  };

  const handleUploadImageFromComputer = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const isVideoFile = file.type.startsWith('video/') || isVideoAssetUrl(file.name);
    setUploadingImg(true);
    setSaveError('');
    setLocalOnlyNotice('');
    setStorageGuideRequired(false);
    setUploadFileName(file.name);
    setUploadProgress({ percent: 2, loadedBytes: 0, totalBytes: file.size, phase: 'preparing' });
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('title', file.name.replace(/\.[^.]+$/, ''));
      fd.append('category', 'presentations');
      const uploaded = await uploadMediaWithProgress(fd, (p) => setUploadProgress(p));
      if (uploaded?.cloud_fallback_mode === 'local_only') {
        setLocalOnlyNotice(
          `«${uploaded.title || file.name}» se guardó en este navegador (sin límite de 50 MB).`
        );
      }
      await loadMediaImages();
      if (uploaded?.url) {
        applyImageChoice(uploaded.url, uploaded.media_type === 'video' || isVideoFile ? 'video' : 'image');
      }
    } catch (err: any) {
      setSaveError(err?.message || 'Error al subir la imagen.');
      setStorageGuideRequired(Boolean(err?.storageSetupRequired));
    } finally {
      setUploadingImg(false);
      setUploadProgress(null);
      setUploadFileName('');
      e.target.value = '';
    }
  };

  const addSlideFromTemplate = (preset: SlideTemplatePreset, replaceCurrent = false) => {
    const built = preset.build();
    const newSlide: StudioSlide = {
      id: `sl-${Date.now().toString(36)}`,
      title: preset.name,
      body: extractSlideSummaryText({ canvas_json: built, title: preset.name }),
      notes: '',
      background_url:
        built.background.type === 'image' ? built.background.imageUrl || '' : '',
      layout_type: 'center',
      render_mode: 'canvas',
      slide_image_url: '',
      canvas_json: JSON.stringify(built),
    };

    if (replaceCurrent && activeSlide) {
      commitSlides((prev) =>
        prev.map((sl, idx) => (idx === activeSlideIdx ? { ...newSlide, id: sl.id, notes: sl.notes } : sl))
      );
    } else {
      const insertAt = activeSlideIdx + 1;
      commitSlides((prev) => [...prev.slice(0, insertAt), newSlide, ...prev.slice(insertAt)]);
      setActiveSlideIdx(insertAt);
    }
    setSelectedElId(null);
    setEditingTextId(null);
    setShowTemplatesDrawer(false);
  };

  const duplicateSlide = (idx: number) => {
    const src = slides[idx];
    if (!src) return;
    const copy: StudioSlide = {
      ...src,
      id: `sl-dup-${Date.now().toString(36)}`,
      title: `${src.title} (copia)`,
    };
    commitSlides((prev) => [...prev.slice(0, idx + 1), copy, ...prev.slice(idx + 1)]);
    setActiveSlideIdx(idx + 1);
  };

  const moveSlide = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= slides.length) return;
    commitSlides((prev) => {
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved);
      return next;
    });
    setActiveSlideIdx(target);
  };

  const deleteSlide = (idx: number) => {
    if (slides.length <= 1) return;
    commitSlides((prev) => prev.filter((_, i) => i !== idx));
    setActiveSlideIdx((cur) => Math.max(0, Math.min(slides.length - 2, cur === idx ? idx - 1 : cur > idx ? cur - 1 : cur)));
    setSelectedElId(null);
  };

  const moveLayerOrder = (elId: string, action: 'up' | 'down' | 'front' | 'back') => {
    updateActiveCanvas((c) => {
      const ordered = [...c.elements].sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0));
      const idx = ordered.findIndex((x) => x.id === elId);
      if (idx === -1) return c;
      const [item] = ordered.splice(idx, 1);
      if (action === 'front') ordered.push(item);
      else if (action === 'back') ordered.unshift(item);
      else if (action === 'up') ordered.splice(Math.min(ordered.length, idx + 1), 0, item);
      else ordered.splice(Math.max(0, idx - 1), 0, item);
      return {
        ...c,
        elements: ordered.map((el, i) => ({ ...el, zIndex: i + 1 })),
      };
    });
  };

  const sortedLayersDesc = [...activeCanvas.elements].sort(
    (a, b) => (b.zIndex ?? 0) - (a.zIndex ?? 0)
  );

  const canvasMaxWidthClass =
    zoomMode === 'fit'
      ? 'w-full max-w-[960px]'
      : zoomMode === 50
      ? 'w-[540px]'
      : zoomMode === 75
      ? 'w-[780px]'
      : 'w-[1040px]';

  return (
    <div className="flex flex-col h-[calc(100vh-56px)] min-h-[640px] bg-[#070B12] text-slate-100 select-none">
      {/* TOP POWERPOINT-STYLE RIBBON BAR */}
      <header className="h-14 shrink-0 border-b border-[#1E2942] bg-[#0E1420] px-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={async () => {
              if (saveState === 'dirty') {
                await persistSlides(deckTitle, slides);
              }
              onBack();
            }}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#1E2942] bg-[#070B12] text-xs font-semibold text-slate-200 hover:border-cyan-500/50 hover:text-white shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Presentaciones
          </button>

          <input
            type="text"
            value={deckTitle}
            onChange={(e) => {
              const val = e.target.value;
              setDeckTitle(val);
              scheduleAutosave(val, slides);
            }}
            aria-label="Título de la presentación"
            className="w-44 sm:w-64 rounded-lg border border-transparent hover:border-[#1E2942] focus:border-cyan-500 bg-transparent focus:bg-[#070B12] px-2.5 py-1 font-display text-sm font-bold text-white focus:outline-none truncate"
          />

          <span className="hidden md:inline-flex items-center gap-1 text-[11px] text-slate-400 whitespace-nowrap">
            {saveState === 'saving' ? (
              'Guardando...'
            ) : saveState === 'dirty' ? (
              'Cambios pendientes'
            ) : (
              <>
                <Check className="w-3 h-3 text-emerald-400" />
                Guardado
              </>
            )}
          </span>
        </div>

        {/* Center Insertion Tools */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={addTextElement}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#1E2942] bg-[#151D2E] text-xs font-semibold text-white hover:border-cyan-500/50 whitespace-nowrap"
          >
            <Type className="w-3.5 h-3.5 text-cyan-400" />
            + Texto
          </button>

          <button
            type="button"
            onClick={() => setShowImagePicker('element')}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#1E2942] bg-[#151D2E] text-xs font-semibold text-white hover:border-cyan-500/50 whitespace-nowrap"
          >
            <ImageIcon className="w-3.5 h-3.5 text-cyan-400" />
            + Imagen
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowShapeMenu((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#1E2942] bg-[#151D2E] text-xs font-semibold text-white hover:border-cyan-500/50 whitespace-nowrap"
            >
              <Shapes className="w-3.5 h-3.5 text-cyan-400" />
              + Forma
              <ChevronDown className="w-3 h-3 text-slate-400" />
            </button>
            {showShapeMenu && (
              <div className="absolute left-0 top-full mt-1.5 w-48 rounded-xl border border-[#1E2942] bg-[#0E1420] p-1.5 z-40 space-y-0.5 shadow-xl">
                {(
                  [
                    ['rect', 'Rectángulo'],
                    ['round-rect', 'Tarjeta redondeada'],
                    ['circle', 'Círculo / Óvalo'],
                    ['line', 'Línea divisoria'],
                    ['pill-badge', 'Insignia'],
                  ] as [SlideShapeKind, string][]
                ).map(([kind, label]) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => addShape(kind)}
                    className="w-full text-left px-3 py-1.5 rounded-lg text-xs text-slate-200 hover:bg-[#151D2E] hover:text-white"
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowTemplatesDrawer((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold whitespace-nowrap ${
              showTemplatesDrawer
                ? 'border-cyan-500 bg-cyan-500/15 text-white'
                : 'border-[#1E2942] bg-[#151D2E] text-white hover:border-cyan-500/50'
            }`}
          >
            <LayoutTemplate className="w-3.5 h-3.5 text-cyan-400" />
            Plantillas 16:9
          </button>

          <button
            type="button"
            onClick={() => setShowImportModal(true)}
            className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-[#1E2942] bg-[#070B12] text-xs font-semibold text-slate-200 hover:border-cyan-500/50 hover:text-white whitespace-nowrap"
          >
            <FileUp className="w-3.5 h-3.5 text-cyan-400" />
            Importar PDF / PPT
          </button>
        </div>

        {/* Right History + Save + Project */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleUndo}
            disabled={historyRef.current.past.length === 0 && historyTick >= 0}
            title="Deshacer (Ctrl+Z)"
            className="p-1.5 rounded-lg border border-[#1E2942] bg-[#070B12] text-slate-300 hover:text-white disabled:opacity-40"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={handleRedo}
            disabled={historyRef.current.future.length === 0 && historyTick >= 0}
            title="Rehacer (Ctrl+Y)"
            className="p-1.5 rounded-lg border border-[#1E2942] bg-[#070B12] text-slate-300 hover:text-white disabled:opacity-40"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>

          <select
            value={String(zoomMode)}
            onChange={(e) => {
              const v = e.target.value;
              setZoomMode(v === 'fit' ? 'fit' : (Number(v) as 50 | 75 | 100));
            }}
            aria-label="Zoom del lienzo"
            className="hidden lg:block rounded-lg border border-[#1E2942] bg-[#070B12] px-2 py-1.5 text-xs font-mono tabular-nums text-slate-200 focus:outline-none"
          >
            <option value="fit">Ajustar</option>
            <option value="50">50%</option>
            <option value="75">75%</option>
            <option value="100">100%</option>
          </select>

          <button
            type="button"
            onClick={() => void persistSlides(deckTitle, slides)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#1E2942] bg-[#070B12] text-xs font-semibold text-slate-200 hover:border-cyan-500/50 hover:text-white whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            Guardar
          </button>

          <button
            type="button"
            onClick={async () => {
              await persistSlides(deckTitle, slides);
              onProjectSlide({ ...presentation, title: deckTitle, slides }, activeSlideIdx);
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-cyan-500 text-slate-950 text-xs font-bold hover:bg-cyan-400 whitespace-nowrap"
          >
            <MonitorPlay className="w-3.5 h-3.5" />
            Proyectar
          </button>
        </div>
      </header>

      {saveError && (
        <div className="bg-red-500/15 border-b border-red-500/40 px-4 py-1.5 text-xs text-red-200">
          {saveError}
        </div>
      )}

      {/* MAIN 3-COLUMN STUDIO BODY */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* LEFT RAIL: SLIDE THUMBNAILS */}
        <aside className="w-56 shrink-0 border-r border-[#1E2942] bg-[#0E1420] flex flex-col">
          <div className="p-2.5 border-b border-[#1E2942] flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-300 font-mono tabular-nums">
              {slides.length} {slides.length === 1 ? 'lámina' : 'láminas'}
            </span>
            <button
              type="button"
              onClick={() => addSlideFromTemplate(SLIDE_TEMPLATES_16_9[0], false)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400"
            >
              <Plus className="w-3.5 h-3.5" />
              Nueva
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
            {slides.map((sl, idx) => {
              const isActive = idx === activeSlideIdx;
              const isImportedImage = sl.render_mode === 'image_slide' && Boolean(sl.slide_image_url);
              return (
                <div
                  key={sl.id}
                  onClick={() => {
                    setActiveSlideIdx(idx);
                    setSelectedElId(null);
                    setEditingTextId(null);
                  }}
                  className={`group rounded-lg border p-1.5 cursor-pointer transition-colors ${
                    isActive
                      ? 'border-cyan-500 bg-cyan-500/10'
                      : 'border-[#1E2942] bg-[#070B12] hover:border-cyan-500/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 mb-1 px-0.5">
                    <span className="text-[11px] font-mono tabular-nums font-semibold text-slate-300">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          moveSlide(idx, -1);
                        }}
                        disabled={idx === 0}
                        title="Subir diapositiva"
                        className="p-0.5 text-slate-400 hover:text-white disabled:opacity-30"
                      >
                        <ArrowUp className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                          onClick={(e) => {
                          e.stopPropagation();
                          moveSlide(idx, 1);
                        }}
                        disabled={idx === slides.length - 1}
                        title="Bajar diapositiva"
                        className="p-0.5 text-slate-400 hover:text-white disabled:opacity-30"
                      >
                        <ArrowDown className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          duplicateSlide(idx);
                        }}
                        title="Duplicar"
                        className="p-0.5 text-slate-400 hover:text-white"
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteSlide(idx);
                        }}
                        disabled={slides.length <= 1}
                        title="Eliminar"
                        className="p-0.5 text-slate-400 hover:text-red-400 disabled:opacity-30"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  <div className="rounded overflow-hidden border border-[#1E2942] bg-black pointer-events-none">
                    {isImportedImage ? (
                      <div className="aspect-video w-full bg-black flex items-center justify-center">
                        <ResolvedMediaImg
                          src={resolveAssetUrl(sl.slide_image_url)}
                          alt={sl.title}
                          className="w-full h-full object-contain"
                        />
                      </div>
                    ) : (
                      <SlideCanvasRenderer canvas={legacySlideToCanvas(sl)} />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        {/* CENTER WORKSPACE: 16:9 STAGE + SPEAKER NOTES */}
        <section className="flex-1 min-w-0 flex flex-col bg-[#070B12] relative overflow-hidden">
          {/* Optional Templates Strip */}
          {showTemplatesDrawer && (
            <div className="border-b border-[#1E2942] bg-[#0E1420] p-3 shrink-0">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-white">
                  Plantillas 16:9 listas para el servicio (clic para aplicar a la diapositiva actual o crear nueva)
                </span>
                <button
                  type="button"
                  onClick={() => setShowTemplatesDrawer(false)}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                {SLIDE_TEMPLATES_16_9.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="rounded-lg border border-[#1E2942] bg-[#070B12] p-1.5 space-y-1.5"
                  >
                    <div className="rounded overflow-hidden border border-[#1E2942] pointer-events-none">
                      <SlideCanvasRenderer canvas={tpl.build()} />
                    </div>
                    <div className="text-[11px] font-semibold text-white truncate px-0.5">
                      {tpl.name}
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      <button
                        type="button"
                        onClick={() => addSlideFromTemplate(tpl, true)}
                        className="px-1.5 py-1 rounded bg-[#151D2E] hover:bg-cyan-500/20 text-[10px] font-semibold text-slate-200"
                      >
                        Aplicar
                      </button>
                      <button
                        type="button"
                        onClick={() => addSlideFromTemplate(tpl, false)}
                        className="px-1.5 py-1 rounded bg-cyan-500 text-slate-950 text-[10px] font-semibold hover:bg-cyan-400"
                      >
                        + Nueva
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Stage Canvas Viewport */}
          <div className="flex-1 overflow-auto p-6 flex items-center justify-center">
            {activeSlide?.render_mode === 'image_slide' && activeSlide.slide_image_url ? (
              <div className={`${canvasMaxWidthClass} space-y-3`}>
                <div className="rounded-xl overflow-hidden border border-[#1E2942] bg-black aspect-video flex items-center justify-center">
                  <ResolvedMediaImg
                    src={resolveAssetUrl(activeSlide.slide_image_url)}
                    alt={activeSlide.title}
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#1E2942] bg-[#0E1420] px-3.5 py-2 text-xs">
                  <span className="text-slate-300">
                    Diapositiva importada en alta resolución (lista para proyectar sin alteraciones).
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      updateActiveCanvas((c) => c);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-md border border-cyan-500/40 bg-cyan-500/15 text-cyan-200 font-semibold hover:bg-cyan-500/25"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    Agregar textos/formas encima
                  </button>
                </div>
              </div>
            ) : (
              <div className={`${canvasMaxWidthClass} rounded-lg overflow-hidden border border-[#1E2942] shadow-2xl`}>
                <SlideCanvasRenderer
                  canvas={activeCanvas}
                  interactive
                  selectedId={selectedElId}
                  editingTextId={editingTextId}
                  onSelectElement={(id) => {
                    setSelectedElId(id);
                    if (id !== editingTextId) setEditingTextId(null);
                  }}
                  onDoubleClickElement={(el) => {
                    if (el.type === 'text') setEditingTextId(el.id);
                  }}
                  onChangeElement={handleElementChange}
                  onCommitEditingText={(id, text) => {
                    handleElementChange(id, { text }, true);
                    setEditingTextId(null);
                  }}
                />
              </div>
            )}
          </div>

          {/* Bottom Speaker Notes Strip */}
          <div className="shrink-0 border-t border-[#1E2942] bg-[#0E1420] px-4 py-2.5 flex items-center gap-3">
            <span className="text-[11px] font-semibold text-slate-400 whitespace-nowrap">
              Notas para Tarima:
            </span>
            <input
              type="text"
              value={activeSlide?.notes || ''}
              onChange={(e) => {
                const notesVal = e.target.value;
                commitSlides(
                  (prev) =>
                    prev.map((sl, idx) => (idx === activeSlideIdx ? { ...sl, notes: notesVal } : sl)),
                  false
                );
              }}
              placeholder="Escribe indicaciones para el predicador o equipo de producción..."
              className="flex-1 rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
          </div>
        </section>

        {/* RIGHT INSPECTOR PANEL: PROPERTIES & LAYERS */}
        <aside className="w-72 shrink-0 border-l border-[#1E2942] bg-[#0E1420] flex flex-col">
          <div className="p-2 border-b border-[#1E2942] grid grid-cols-2 gap-1 bg-[#070B12]">
            <button
              type="button"
              onClick={() => setInspectorTab('props')}
              className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-semibold ${
                inspectorTab === 'props'
                  ? 'bg-cyan-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Propiedades
            </button>
            <button
              type="button"
              onClick={() => setInspectorTab('layers')}
              className={`inline-flex items-center justify-center gap-1.5 py-1.5 rounded-md text-xs font-semibold ${
                inspectorTab === 'layers'
                  ? 'bg-cyan-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Capas ({activeCanvas.elements.length})
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
            {inspectorTab === 'layers' ? (
              <div className="space-y-2">
                {sortedLayersDesc.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    Esta diapositiva no tiene capas todavía. Agrega texto, imágenes o formas desde la barra superior.
                  </p>
                ) : (
                  sortedLayersDesc.map((el) => {
                    const isSel = selectedElId === el.id;
                    return (
                      <div
                        key={el.id}
                        onClick={() => setSelectedElId(el.id)}
                        className={`rounded-lg border p-2 cursor-pointer space-y-1.5 ${
                          isSel
                            ? 'border-cyan-500 bg-cyan-500/10'
                            : 'border-[#1E2942] bg-[#070B12] hover:border-cyan-500/40'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {el.type === 'text' ? (
                              <Type className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                            ) : el.type === 'image' ? (
                              <ImageIcon className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                            ) : (
                              <Shapes className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                            )}
                            <span className="text-xs font-semibold text-white truncate">
                              {el.name}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleElementChange(el.id, { visible: el.visible === false });
                              }}
                              title={el.visible === false ? 'Mostrar capa' : 'Ocultar capa'}
                              className="p-1 text-slate-400 hover:text-white"
                            >
                              {el.visible === false ? (
                                <EyeOff className="w-3.5 h-3.5" />
                              ) : (
                                <Eye className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleElementChange(el.id, { locked: !el.locked });
                              }}
                              title={el.locked ? 'Desbloquear' : 'Bloquear'}
                              className="p-1 text-slate-400 hover:text-white"
                            >
                              {el.locked ? (
                                <Lock className="w-3.5 h-3.5 text-amber-400" />
                              ) : (
                                <Unlock className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-1 text-[11px]">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                moveLayerOrder(el.id, 'up');
                              }}
                              className="px-1.5 py-0.5 rounded bg-[#151D2E] text-slate-300 hover:text-white"
                            >
                              Subir
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                moveLayerOrder(el.id, 'down');
                              }}
                              className="px-1.5 py-0.5 rounded bg-[#151D2E] text-slate-300 hover:text-white"
                            >
                              Bajar
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                moveLayerOrder(el.id, 'front');
                              }}
                              className="px-1.5 py-0.5 rounded bg-[#151D2E] text-slate-300 hover:text-white"
                            >
                              Frente
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteElement(el.id);
                            }}
                            className="p-1 text-slate-400 hover:text-red-400"
                            title="Eliminar capa"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            ) : selectedElement ? (
              /* SELECTED ELEMENT PROPERTIES */
              <div className="space-y-3.5">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#1E2942]">
                  <input
                    type="text"
                    value={selectedElement.name}
                    onChange={(e) => handleElementChange(selectedElement.id, { name: e.target.value })}
                    className="flex-1 bg-transparent text-xs font-bold text-white focus:outline-none border-b border-transparent focus:border-cyan-500"
                  />
                  <button
                    type="button"
                    onClick={() => handleDeleteElement(selectedElement.id)}
                    className="p-1 rounded text-red-400 hover:bg-red-500/15"
                    title="Eliminar elemento"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                {selectedElement.type === 'text' && (() => {
                  const txt = selectedElement as SlideTextElement;
                  return (
                    <div className="space-y-3">
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                          Texto
                        </label>
                        <textarea
                          rows={3}
                          value={txt.text}
                          onChange={(e) => handleElementChange(txt.id, { text: e.target.value })}
                          className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 text-xs text-white focus:border-cyan-500 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                          Tipografía
                        </label>
                        <select
                          value={txt.fontFamily}
                          onChange={(e) =>
                            handleElementChange(txt.id, {
                              fontFamily: e.target.value as ProjectionFontFamily,
                            })
                          }
                          className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 text-xs text-white focus:border-cyan-500 focus:outline-none"
                        >
                          {PROJECTION_FONT_OPTIONS.map((f) => (
                            <option key={f.value} value={f.value}>
                              {f.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                            Tamaño (px)
                          </label>
                          <input
                            type="number"
                            min={18}
                            max={200}
                            value={txt.fontSize}
                            onChange={(e) =>
                              handleElementChange(txt.id, {
                                fontSize: Math.max(18, Math.min(200, Number(e.target.value) || 48)),
                              })
                            }
                            className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 text-xs font-mono tabular-nums text-white"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                            Color texto
                          </label>
                          <input
                            type="color"
                            value={txt.color || '#FFFFFF'}
                            onChange={(e) => handleElementChange(txt.id, { color: e.target.value })}
                            className="w-full h-8 rounded-lg border border-[#1E2942] bg-[#070B12] p-0.5 cursor-pointer"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1">
                        {COLOR_SWATCHES.slice(0, 8).map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            onClick={() => handleElementChange(txt.id, { color: hex })}
                            className="w-5 h-5 rounded border border-white/20"
                            style={{ backgroundColor: hex }}
                            title={hex}
                          />
                        ))}
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            handleElementChange(txt.id, {
                              fontWeight: txt.fontWeight === 'bold' || txt.fontWeight === 'extrabold' ? 'normal' : 'bold',
                            })
                          }
                          className={`p-1.5 rounded border text-xs ${
                            txt.fontWeight === 'bold' || txt.fontWeight === 'extrabold'
                              ? 'border-cyan-500 bg-cyan-500/20 text-white'
                              : 'border-[#1E2942] bg-[#070B12] text-slate-300'
                          }`}
                          title="Negrita"
                        >
                          <Bold className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleElementChange(txt.id, {
                              fontStyle: txt.fontStyle === 'italic' ? 'normal' : 'italic',
                            })
                          }
                          className={`p-1.5 rounded border text-xs ${
                            txt.fontStyle === 'italic'
                              ? 'border-cyan-500 bg-cyan-500/20 text-white'
                              : 'border-[#1E2942] bg-[#070B12] text-slate-300'
                          }`}
                          title="Cursiva"
                        >
                          <Italic className="w-3.5 h-3.5" />
                        </button>
                        {(['left', 'center', 'right'] as const).map((al) => (
                          <button
                            key={al}
                            type="button"
                            onClick={() => handleElementChange(txt.id, { textAlign: al })}
                            className={`p-1.5 rounded border text-xs ${
                              txt.textAlign === al
                                ? 'border-cyan-500 bg-cyan-500/20 text-white'
                                : 'border-[#1E2942] bg-[#070B12] text-slate-300'
                            }`}
                          >
                            {al === 'left' ? (
                              <AlignLeft className="w-3.5 h-3.5" />
                            ) : al === 'center' ? (
                              <AlignCenter className="w-3.5 h-3.5" />
                            ) : (
                              <AlignRight className="w-3.5 h-3.5" />
                            )}
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-slate-400">Sombra legible</span>
                        <input
                          type="checkbox"
                          checked={txt.textShadow !== false}
                          onChange={(e) => handleElementChange(txt.id, { textShadow: e.target.checked })}
                        />
                      </div>
                    </div>
                  );
                })()}

                {selectedElement.type === 'shape' && (() => {
                  const sh = selectedElement as SlideShapeElement;
                  return (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                            Relleno
                          </label>
                          <input
                            type="color"
                            value={sh.fillColor.startsWith('#') ? sh.fillColor : '#0F172A'}
                            onChange={(e) => handleElementChange(sh.id, { fillColor: e.target.value })}
                            className="w-full h-8 rounded-lg border border-[#1E2942] bg-[#070B12] p-0.5 cursor-pointer"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                            Borde
                          </label>
                          <input
                            type="color"
                            value={sh.borderColor?.startsWith('#') ? sh.borderColor : '#38BDF8'}
                            onChange={(e) => handleElementChange(sh.id, { borderColor: e.target.value })}
                            className="w-full h-8 rounded-lg border border-[#1E2942] bg-[#070B12] p-0.5 cursor-pointer"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                          Grosor de borde ({sh.borderWidth ?? 0}px)
                        </label>
                        <input
                          type="range"
                          min={0}
                          max={16}
                          value={sh.borderWidth ?? 0}
                          onChange={(e) =>
                            handleElementChange(sh.id, { borderWidth: Number(e.target.value) })
                          }
                          className="w-full accent-cyan-400"
                        />
                      </div>
                    </div>
                  );
                })()}

                {selectedElement.type === 'image' && (() => {
                  const imgEl = selectedElement as SlideImageElement;
                  return (
                    <div className="space-y-3">
                      <button
                        type="button"
                        onClick={() => setShowImagePicker('element')}
                        className="w-full py-2 rounded-lg border border-[#1E2942] bg-[#070B12] text-xs font-semibold text-white hover:border-cyan-500/50"
                      >
                        Cambiar imagen
                      </button>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                          Ajuste
                        </label>
                        <div className="grid grid-cols-2 gap-1.5">
                          {(['contain', 'cover'] as const).map((fit) => (
                            <button
                              key={fit}
                              type="button"
                              onClick={() => handleElementChange(imgEl.id, { fit })}
                              className={`py-1.5 rounded-lg border text-xs font-semibold ${
                                imgEl.fit === fit
                                  ? 'border-cyan-500 bg-cyan-500/15 text-white'
                                  : 'border-[#1E2942] bg-[#070B12] text-slate-300'
                              }`}
                            >
                              {fit === 'contain' ? 'Contener' : 'Cubrir'}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                          Redondeo ({imgEl.borderRadius ?? 0}px)
                        </label>
                        <input
                          type="range"
                          min={0}
                          max={80}
                          value={imgEl.borderRadius ?? 0}
                          onChange={(e) =>
                            handleElementChange(imgEl.id, { borderRadius: Number(e.target.value) })
                          }
                          className="w-full accent-cyan-400"
                        />
                      </div>
                    </div>
                  );
                })()}

                {/* Common Opacity & Geometry */}
                <div className="pt-2 border-t border-[#1E2942] space-y-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                      Opacidad ({Math.round((selectedElement.opacity ?? 1) * 100)}%)
                    </label>
                    <input
                      type="range"
                      min={10}
                      max={100}
                      value={Math.round((selectedElement.opacity ?? 1) * 100)}
                      onChange={(e) =>
                        handleElementChange(selectedElement.id, {
                          opacity: Number(e.target.value) / 100,
                        })
                      }
                      className="w-full accent-cyan-400"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        ['x', 'X'],
                        ['y', 'Y'],
                        ['width', 'Ancho'],
                        ['height', 'Alto'],
                      ] as const
                    ).map(([field, lbl]) => (
                      <div key={field}>
                        <label className="block text-[10px] text-slate-400">{lbl}</label>
                        <input
                          type="number"
                          value={Math.round(selectedElement[field])}
                          onChange={(e) =>
                            handleElementChange(selectedElement.id, {
                              [field]: Number(e.target.value) || 0,
                            })
                          }
                          className="w-full rounded border border-[#1E2942] bg-[#070B12] px-2 py-1 text-xs font-mono tabular-nums text-white"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              /* SLIDE PROPERTIES WHEN NO ELEMENT SELECTED */
              <div className="space-y-4">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                    Nombre de la diapositiva
                  </label>
                  <input
                    type="text"
                    value={activeSlide?.title || ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      commitSlides(
                        (prev) =>
                          prev.map((sl, idx) => (idx === activeSlideIdx ? { ...sl, title: val } : sl)),
                        false
                      );
                    }}
                    className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 text-xs text-white focus:border-cyan-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-1.5">
                    Fondo de la diapositiva
                  </label>
                  <div className="grid grid-cols-3 gap-1 mb-3">
                    {(
                      [
                        ['color', 'Color'],
                        ['gradient', 'Degradado'],
                        ['image', 'Imagen / Video'],
                      ] as const
                    ).map(([t, label]) => {
                      const isActiveType =
                        t === 'image'
                          ? activeCanvas.background.type === 'image' || activeCanvas.background.type === 'video'
                          : activeCanvas.background.type === t;
                      return (
                        <button
                          key={t}
                          type="button"
                          onClick={() =>
                            updateActiveCanvas((c) => ({
                              ...c,
                              background: {
                                ...c.background,
                                type:
                                  t === 'image' && c.background.type === 'video'
                                    ? 'video'
                                    : t,
                                color: c.background.color || '#081635',
                                gradientFrom: c.background.gradientFrom || '#081635',
                                gradientTo: c.background.gradientTo || '#13203A',
                                imageUrl:
                                  c.background.imageUrl || SANCTUARY_BACKDROPS[0].url,
                              },
                            }))
                          }
                          className={`py-1.5 rounded-md border text-[11px] font-semibold ${
                            isActiveType
                              ? 'border-cyan-500 bg-cyan-500/15 text-white'
                              : 'border-[#1E2942] bg-[#070B12] text-slate-300'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>

                  {activeCanvas.background.type === 'color' && (
                    <div className="space-y-2">
                      <input
                        type="color"
                        value={activeCanvas.background.color || '#090D16'}
                        onChange={(e) =>
                          updateActiveCanvas((c) => ({
                            ...c,
                            background: { ...c.background, type: 'color', color: e.target.value },
                          }))
                        }
                        className="w-full h-9 rounded-lg border border-[#1E2942] bg-[#070B12] p-0.5 cursor-pointer"
                      />
                      <div className="flex flex-wrap gap-1.5">
                        {COLOR_SWATCHES.map((hex) => (
                          <button
                            key={hex}
                            type="button"
                            onClick={() =>
                              updateActiveCanvas((c) => ({
                                ...c,
                                background: { ...c.background, type: 'color', color: hex },
                              }))
                            }
                            className="w-6 h-6 rounded border border-white/20"
                            style={{ backgroundColor: hex }}
                          />
                        ))}
                      </div>
                    </div>
                  )}

                  {activeCanvas.background.type === 'gradient' && (
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] text-slate-400 mb-1">Inicio</label>
                          <input
                            type="color"
                            value={activeCanvas.background.gradientFrom || '#081635'}
                            onChange={(e) =>
                              updateActiveCanvas((c) => ({
                                ...c,
                                background: {
                                  ...c.background,
                                  type: 'gradient',
                                  gradientFrom: e.target.value,
                                },
                              }))
                            }
                            className="w-full h-8 rounded border border-[#1E2942] bg-[#070B12] p-0.5"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-400 mb-1">Final</label>
                          <input
                            type="color"
                            value={activeCanvas.background.gradientTo || '#13203A'}
                            onChange={(e) =>
                              updateActiveCanvas((c) => ({
                                ...c,
                                background: {
                                  ...c.background,
                                  type: 'gradient',
                                  gradientTo: e.target.value,
                                },
                              }))
                            }
                            className="w-full h-8 rounded border border-[#1E2942] bg-[#070B12] p-0.5"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Ángulo ({activeCanvas.background.gradientAngle ?? 135}°)
                        </label>
                        <input
                          type="range"
                          min={0}
                          max={360}
                          value={activeCanvas.background.gradientAngle ?? 135}
                          onChange={(e) =>
                            updateActiveCanvas((c) => ({
                              ...c,
                              background: {
                                ...c.background,
                                gradientAngle: Number(e.target.value),
                              },
                            }))
                          }
                          className="w-full accent-cyan-400"
                        />
                      </div>
                    </div>
                  )}

                  {(activeCanvas.background.type === 'image' || activeCanvas.background.type === 'video') && (
                    <div className="space-y-2.5">
                      <button
                        type="button"
                        onClick={() => setShowImagePicker('background')}
                        className="w-full py-2 rounded-lg border border-[#1E2942] bg-[#070B12] text-xs font-semibold text-white hover:border-cyan-500/50"
                      >
                        Elegir imagen o video de fondo
                      </button>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Oscurecer fondo ({activeCanvas.background.overlayDarkness ?? 0}%)
                        </label>
                        <input
                          type="range"
                          min={0}
                          max={85}
                          value={activeCanvas.background.overlayDarkness ?? 0}
                          onChange={(e) =>
                            updateActiveCanvas((c) => ({
                              ...c,
                              background: {
                                ...c.background,
                                overlayDarkness: Number(e.target.value),
                              },
                            }))
                          }
                          className="w-full accent-cyan-400"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* IMAGE / VIDEO PICKER MODAL (COMPUTER UPLOAD + MEDIA LIBRARY + SANCTUARY BACKDROPS) */}
      {showImagePicker && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-xl border border-[#1E2942] bg-[#0E1420] p-5 space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between gap-3">
              <h3 className="font-display text-base font-bold text-white">
                {showImagePicker === 'background'
                  ? 'Elegir imagen o video de fondo'
                  : 'Insertar imagen en la diapositiva'}
              </h3>
              <button
                type="button"
                onClick={() => setShowImagePicker(null)}
                className="p-1.5 rounded-lg border border-[#1E2942] text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-3">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={showImagePicker === 'background' ? 'image/*,video/*' : 'image/*'}
                    className="hidden"
                    onChange={handleUploadImageFromComputer}
                  />
                  <button
                    type="button"
                    disabled={uploadingImg}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400 disabled:opacity-50"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {uploadingImg
                      ? 'Subiendo...'
                      : showImagePicker === 'background'
                      ? 'Subir imagen o video'
                      : 'Subir imagen desde el computador'}
                  </button>
                </div>

                {showImagePicker === 'background' && (
                  <div className="inline-flex rounded-lg border border-[#1E2942] bg-[#070B12] p-0.5 text-[11px]">
                    {(
                      [
                        ['all', 'Todos'],
                        ['image', 'Imágenes'],
                        ['video', 'Videos'],
                      ] as const
                    ).map(([f, lbl]) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setBgPickerFilter(f)}
                        className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                          bgPickerFilter === f
                            ? 'bg-cyan-500 text-slate-950'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {uploadingImg && uploadProgress && (
                <MediaUploadProgressBar progress={uploadProgress} fileName={uploadFileName} compact />
              )}
              {localOnlyNotice && (
                <LocalLargeMediaNoticePanel
                  message={localOnlyNotice}
                  compact
                  onClose={() => setLocalOnlyNotice('')}
                />
              )}
              {saveError && storageGuideRequired && (
                <FirebaseStorageGuidePanel
                  message={saveError}
                  compact
                  onClose={() => {
                    setSaveError('');
                    setStorageGuideRequired(false);
                  }}
                />
              )}
            </div>

            <div className="flex-1 overflow-y-auto space-y-4 pr-1">
              {(showImagePicker === 'element' || bgPickerFilter !== 'video') && (
                <div>
                  <div className="text-xs font-semibold text-slate-300 mb-2">Fondos de Iglesia</div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {SANCTUARY_BACKDROPS.map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => applyImageChoice(b.url, 'image')}
                        className="group rounded-lg border border-[#1E2942] bg-[#070B12] overflow-hidden text-left hover:border-cyan-500"
                      >
                        <img
                          src={b.url}
                          alt={b.label}
                          referrerPolicy="no-referrer"
                          className="w-full aspect-video object-cover"
                        />
                        <div className="px-2 py-1.5 text-[11px] font-medium text-slate-200 truncate">
                          {b.label}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {(showImagePicker === 'element' || bgPickerFilter !== 'video') && mediaImages.length > 0 && (
                <div>
                  <div className="text-xs font-semibold text-slate-300 mb-2">
                    Biblioteca de Imágenes ({mediaImages.length})
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {mediaImages.map((img) => (
                      <button
                        key={img.id}
                        type="button"
                        onClick={() => applyImageChoice(img.url, 'image')}
                        className="group rounded-lg border border-[#1E2942] bg-[#070B12] overflow-hidden text-left hover:border-cyan-500"
                      >
                        <ResolvedMediaImg
                          src={resolveAssetUrl(img.url)}
                          assetId={img.id}
                          alt={img.title}
                          className="w-full aspect-video object-cover"
                        />
                        <div className="px-2 py-1.5 text-[11px] font-medium text-slate-200 truncate">
                          {img.title}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {showImagePicker === 'background' && bgPickerFilter !== 'image' && mediaVideos.length > 0 && (
                <div>
                  <div className="text-xs font-semibold text-slate-300 mb-2">
                    Biblioteca de Videos en Bucle ({mediaVideos.length})
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {mediaVideos.map((vid) => (
                      <button
                        key={vid.id}
                        type="button"
                        onClick={() => applyImageChoice(vid.url, 'video')}
                        className="group rounded-lg border border-[#1E2942] bg-[#070B12] overflow-hidden text-left hover:border-cyan-500"
                      >
                        <div className="relative w-full aspect-video bg-black">
                          <ResolvedMediaBackdrop
                            src={resolveAssetUrl(vid.url)}
                            assetId={vid.id}
                            mediaType="video"
                            alt={vid.title}
                            className="w-full h-full object-cover"
                          />
                          <span className="absolute top-1.5 right-1.5 rounded bg-black/75 px-1.5 py-0.5 text-[10px] font-medium text-cyan-300">
                            Video
                          </span>
                        </div>
                        <div className="px-2 py-1.5 text-[11px] font-medium text-slate-200 truncate">
                          {vid.title}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* IMPORT PDF / PPT APPEND MODAL */}
      <ImportDeckModal
        open={showImportModal}
        targetPresentationId={presentation.id}
        targetPresentationTitle={deckTitle}
        onClose={() => setShowImportModal(false)}
        onImported={(updatedDeck) => {
          if (Array.isArray(updatedDeck?.slides)) {
            const normalized = updatedDeck.slides.map((s: any, i: number) => normalizeStudioSlide(s, i));
            setSlides(normalized);
            setActiveSlideIdx(Math.max(0, normalized.length - (updatedDeck.importedCount || 1)));
            onSaved(updatedDeck);
          }
        }}
      />
    </div>
  );
};
