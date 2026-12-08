import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignLeft,
  BookOpen,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  CloudDownload,
  CloudUpload,
  Columns2,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FileSliders,
  FileUp,
  FolderSync,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  Music,
  Play,
  Plus,
  RefreshCw,
  Search,
  Square,
  Trash2,
  Upload,
  Video,
  Wand2,
  X,
  Youtube,
} from 'lucide-react';
import { apiFetch, isCloudModeEnabled, loadOfflineSnapshot, resolveAssetUrl, saveOfflineSnapshot } from '../../services/api';
import { YouTubeSearchPanel } from '../YouTubeSearchPanel';
import { chunkSongSections, plainTextToSections, sectionsToPlainText } from '../../utils/songLyrics';
import {
  extractSlideSummaryText,
  parseSlideCanvasJson,
  type LyricsSplitMode,
  type YouTubeSearchResult,
} from '../../../shared/types';
import { SlideCanvasRenderer } from '../presentations/SlideCanvasRenderer';
import { SlideStudio } from '../presentations/SlideStudio';
import { ImportDeckModal } from '../presentations/ImportDeckModal';
import { SLIDE_TEMPLATES_16_9 } from '../presentations/slideTemplates';
import {
  BibleReferenceOption,
  formatVerseNumbers,
  parseBibleCitation,
  searchBibleReferenceOptions,
  splitBibleHighlightSegments,
  TOTAL_BIBLE_CHAPTERS,
} from '../../../shared/bibleCatalog';
import {
  BibleDownloadProgress,
  BiblePhraseSearchResult,
  BibleVersionCacheStats,
  BibleVersionUsageRecord,
  downloadFullBibleVersion,
  getAllCachedVersionStats,
  getBibleVersionHistory,
  getRememberedBibleVersionCode,
  recordBibleVersionChoice,
  searchBiblePhrasesOffline,
  subscribeBibleCacheUpdates,
} from '../../services/bibleCache';
import {
  getCloudBibleVersionsStatus,
  syncAllBiblesToCloud,
  type CloudBibleSyncProgress,
  type CloudBibleVersionStatus,
} from '../../services/firebaseCloud';
import {
  DriveFileItem,
  deleteDriveFile,
  getDriveAccessToken,
  googleDriveSignIn,
  googleDriveSignOut,
  initDriveAuth,
  isGoogleDriveConfigured,
  listDriveFiles,
} from '../../services/googleDrive';

// ---------------- SONGS MODULE ----------------
const SANCTUARY_PRESETS = [
  { id: 'media_bg_cielo_lago_nocturno', title: 'Cielo Nocturno y Lago', url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif', type: 'image' },
  { id: 'media_bg_via_lactea_montanas', title: 'Vía Láctea en las Montañas', url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__1__e4f6adaf.jfif', type: 'image' },
  { id: 'media_bg_oceano_amanecer', title: 'Océano al Amanecer', url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__2__c2145bbb.jfif', type: 'image' },
  { id: 'media_bg_destellos_dorados_bokeh', title: 'Destellos Dorados Bokeh', url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__3__7f1715bc.jfif', type: 'image' },
];

export const SongsModule: React.FC<{
  onProject: (patch: Record<string, unknown>) => void;
}> = ({ onProject }) => {
  const [songs, setSongs] = useState<any[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<any>(null);
  const [viewMode, setViewMode] = useState<'slides' | 'text'>('slides');
  const [lyricsSplitMode, setLyricsSplitMode] = useState<LyricsSplitMode>('full');
  const [editMode, setEditMode] = useState<'slides' | 'text'>('slides');
  const [rawLyricsText, setRawLyricsText] = useState('');
  const [mediaItems, setMediaItems] = useState<any[]>([]);
  const [showPasteHelper, setShowPasteHelper] = useState(false);
  const [pasteModalText, setPasteModalText] = useState('');
  const [showBgPicker, setShowBgPicker] = useState(false);

  const load = async () => {
    try {
      const data = await apiFetch('/api/songs');
      setSongs(data);
      saveOfflineSnapshot('songs', data);
      if (data.length && !selectedId) setSelectedId(data[0].id);
    } catch {
      const cached = await loadOfflineSnapshot('songs');
      if (cached) setSongs(cached);
    }
  };

  useEffect(() => {
    load();
    apiFetch('/api/media').then(setMediaItems).catch(() => {});
  }, []);

  const filtered = songs.filter(
    (s) =>
      s.title.toLowerCase().includes(search.toLowerCase()) ||
      (s.author || '').toLowerCase().includes(search.toLowerCase())
  );
  const selected = songs.find((s) => s.id === selectedId) || filtered[0];

  const startNew = () => {
    const initialSections = [
      { section_type: 'verso', label: 'Verso 1', lyrics: '', chords: '' },
      { section_type: 'coro', label: 'Coro', lyrics: '', chords: '' },
    ];
    setEditing({
      title: '',
      author: '',
      musical_key: 'G',
      bpm: 72,
      category: 'Adoración',
      background_url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif',
      sections: initialSections,
    });
    setRawLyricsText(sectionsToPlainText(initialSections));
    setEditMode(viewMode);
    setShowPasteHelper(false);
  };

  const switchEditMode = (target: 'slides' | 'text') => {
    if (!editing || target === editMode) return;
    if (target === 'text') {
      setRawLyricsText(sectionsToPlainText(editing.sections || []));
    } else {
      setEditing({
        ...editing,
        sections: plainTextToSections(rawLyricsText, editing.sections || []),
      });
    }
    setEditMode(target);
  };

  const handleBulkPasteGenerate = () => {
    if (!pasteModalText.trim()) return;
    const generatedSections = plainTextToSections(pasteModalText, editing.sections || []);
    setEditing({
      ...editing,
      sections: generatedSections,
    });
    setRawLyricsText(pasteModalText);
    setShowPasteHelper(false);
    setPasteModalText('');
  };

  const saveSong = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing.title.trim()) return;
    const payload =
      editMode === 'text'
        ? { ...editing, sections: plainTextToSections(rawLyricsText, editing.sections || []) }
        : editing;
    if (payload.id) {
      await apiFetch(`/api/songs/${payload.id}`, { method: 'PUT', body: JSON.stringify(payload) });
    } else {
      const res = await apiFetch('/api/songs', { method: 'POST', body: JSON.stringify(payload) });
      setSelectedId(res.id);
    }
    setEditing(null);
    load();
  };

  const allBackgroundOptions = useMemo(() => {
    const custom = (mediaItems || []).map((m) => ({
      id: m.id,
      title: m.name || 'Archivo multimedia',
      url: m.url,
      type: m.media_type || (m.url?.match(/\.(mp4|webm|mov|m4v)$/i) ? 'video' : 'image'),
    }));
    const seen = new Set<string>();
    return [...SANCTUARY_PRESETS, ...custom].filter((item) => {
      if (!item.url || seen.has(item.url)) return false;
      seen.add(item.url);
      return true;
    });
  }, [mediaItems]);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
      <div className="lg:col-span-4 rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-white">Canciones</h2>
          <button
            onClick={startNew}
            className="inline-flex items-center gap-1 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
          >
            <Plus className="w-3.5 h-3.5" />
            Nueva
          </button>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar canción o autor..."
            className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] pl-9 pr-3 py-2 text-xs text-white"
          />
        </div>

        <div className="space-y-1.5 max-h-[520px] overflow-y-auto">
          {filtered.map((s) => (
            <button
              key={s.id}
              onClick={() => {
                setSelectedId(s.id);
                setEditing(null);
              }}
              className={`w-full text-left rounded-lg border px-3.5 py-2.5 transition-colors ${
                selected?.id === s.id
                  ? 'border-cyan-500 bg-cyan-500/15 text-white'
                  : 'border-[#1E2942] bg-[#070B12] text-slate-300 hover:border-slate-500'
              }`}
            >
              <div className="text-sm font-semibold truncate">{s.title}</div>
              <div className="text-xs text-slate-400 truncate">
                {s.author || 'Sin autor'} · Tono {s.musical_key} · {s.bpm} BPM
              </div>
            </button>
          ))}
        </div>
      </div>

      <div className="lg:col-span-8 rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5">
        {editing ? (
          <form onSubmit={saveSong} className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-white">
                {editing.id ? 'Editar Canción' : 'Nueva Canción'}
              </h3>
              <button type="button" onClick={() => setEditing(null)} className="text-xs text-slate-400 hover:text-white">
                Cancelar
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <input
                type="text"
                required
                value={editing.title}
                onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                placeholder="Título"
                className="sm:col-span-2 rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-sm text-white"
              />
              <input
                type="text"
                value={editing.author}
                onChange={(e) => setEditing({ ...editing, author: e.target.value })}
                placeholder="Autor"
                className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-sm text-white"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  value={editing.musical_key}
                  onChange={(e) => setEditing({ ...editing, musical_key: e.target.value })}
                  placeholder="Tono"
                  className="w-16 rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-2 text-sm text-white text-center"
                />
                <input
                  type="number"
                  value={editing.bpm}
                  onChange={(e) => setEditing({ ...editing, bpm: Number(e.target.value) })}
                  placeholder="BPM"
                  className="w-20 rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-2 text-sm text-white font-mono-tabular"
                />
              </div>
            </div>

            {/* Background Picker & Bulk Paste Assistant Section */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 rounded-xl border border-[#1E2942] bg-[#070B12] p-3.5">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-300">Fondo Visual (Imagen o Video)</span>
                  <button
                    type="button"
                    onClick={() => setShowBgPicker(!showBgPicker)}
                    className="text-[11px] text-cyan-400 hover:underline inline-flex items-center gap-1"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    {showBgPicker ? 'Ocultar Selector' : 'Cambiar Fondo'}
                  </button>
                </div>
                <div className="flex items-center gap-3">
                  <div className="w-24 h-14 rounded-lg overflow-hidden border border-[#1E2942] bg-slate-900 flex-shrink-0 relative">
                    {editing.background_url?.match(/\.(mp4|webm|mov|m4v)$/i) ? (
                      <video src={resolveAssetUrl(editing.background_url)} muted loop playsInline className="w-full h-full object-cover" />
                    ) : (
                      <img src={resolveAssetUrl(editing.background_url || SANCTUARY_PRESETS[0].url)} alt="Fondo" className="w-full h-full object-cover" />
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <input
                      type="text"
                      value={editing.background_url || ''}
                      onChange={(e) => setEditing({ ...editing, background_url: e.target.value })}
                      placeholder="URL o ruta del fondo..."
                      className="w-full rounded-lg border border-[#1E2942] bg-[#0E1420] px-2.5 py-1.5 text-xs text-white truncate"
                    />
                    <div className="text-[10px] text-slate-400 mt-1">Soporta imágenes (.jpg, .png) y videos (.mp4).</div>
                  </div>
                </div>

                {showBgPicker && (
                  <div className="mt-3 space-y-2 border-t border-[#1E2942] pt-3 max-h-48 overflow-y-auto pr-1">
                    <div className="text-[11px] font-semibold text-slate-400">Seleccionar de la Biblioteca y Prediseñados:</div>
                    <div className="grid grid-cols-3 gap-2">
                      {allBackgroundOptions.map((bg) => (
                        <button
                          type="button"
                          key={bg.id || bg.url}
                          onClick={() => {
                            setEditing({ ...editing, background_url: bg.url });
                            setShowBgPicker(false);
                          }}
                          className={`aspect-video rounded-md overflow-hidden border relative group transition-all ${
                            editing.background_url === bg.url ? 'border-cyan-500 ring-1 ring-cyan-500' : 'border-[#1E2942] hover:border-cyan-400'
                          }`}
                          title={bg.title}
                        >
                          {bg.type === 'video' || bg.url.match(/\.(mp4|webm|mov|m4v)$/i) ? (
                            <video src={resolveAssetUrl(bg.url)} muted loop playsInline className="w-full h-full object-cover" />
                          ) : (
                            <img src={resolveAssetUrl(bg.url)} alt={bg.title} className="w-full h-full object-cover" />
                          )}
                          <div className="absolute inset-x-0 bottom-0 bg-black/70 px-1 py-0.5 text-[9px] text-white truncate">
                            {bg.title}
                          </div>
                          {bg.type === 'video' && (
                            <div className="absolute top-1 right-1 bg-black/60 rounded px-1 text-[8px] text-cyan-300">Video</div>
                          )}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              <div className="space-y-2 border-l border-[#1E2942] pl-3 md:pl-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-300">Generador con Pegado de Letra</span>
                  <button
                    type="button"
                    onClick={() => setShowPasteHelper(!showPasteHelper)}
                    className="text-[11px] text-cyan-400 hover:underline inline-flex items-center gap-1"
                  >
                    <Wand2 className="w-3.5 h-3.5" />
                    {showPasteHelper ? 'Cerrar Asistente' : 'Pegar Letra Completa'}
                  </button>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  ¿Tienes la letra completa copiada? Pégala de golpe y la app creará automáticamente las diapositivas separadas por estrofas.
                </p>
                {showPasteHelper && (
                  <div className="space-y-2 mt-2 pt-2 border-t border-[#1E2942]">
                    <textarea
                      rows={4}
                      value={pasteModalText}
                      onChange={(e) => setPasteModalText(e.target.value)}
                      placeholder={'[Verso 1]\nTu gracia me rescató...\n\n[Coro]\nSanto, Santo es el Señor...'}
                      className="w-full rounded-lg border border-[#1E2942] bg-[#0E1420] p-2 text-xs text-white"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowPasteHelper(false)}
                        className="px-2.5 py-1 rounded border border-[#1E2942] text-[11px] text-slate-300 hover:text-white"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        onClick={handleBulkPasteGenerate}
                        className="px-3 py-1 rounded bg-cyan-500 text-slate-950 text-[11px] font-semibold hover:bg-cyan-400"
                      >
                        Generar Diapositivas
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1E2942] pt-3">
              <span className="text-xs font-semibold text-slate-300">Formato de Letra</span>
              <div className="inline-flex rounded-lg border border-[#1E2942] bg-[#070B12] p-0.5">
                <button
                  type="button"
                  onClick={() => switchEditMode('slides')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                    editMode === 'slides' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  Modo Diapositivas
                </button>
                <button
                  type="button"
                  onClick={() => switchEditMode('text')}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-semibold transition-colors ${
                    editMode === 'text' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <AlignLeft className="w-3.5 h-3.5" />
                  Modo Texto
                </button>
              </div>
            </div>

            {editMode === 'text' ? (
              <div className="space-y-2">
                <textarea
                  rows={12}
                  value={rawLyricsText}
                  onChange={(e) => setRawLyricsText(e.target.value)}
                  placeholder={'[Verso 1]\nEscribe aquí la primera estrofa...\n\n[Coro]\nEscribe aquí el coro...'}
                  className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] p-3 text-sm text-white leading-relaxed"
                />
                <p className="text-[11px] text-slate-400">
                  Separa cada diapositiva con una línea en blanco. Opcionalmente usa <code className="text-cyan-300">[Verso 1]</code> o <code className="text-cyan-300">[Coro]</code> en la primera línea de cada bloque.
                </p>
              </div>
            ) : (
              <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
                {editing.sections.map((sec: any, idx: number) => (
                  <div key={idx} className="rounded-lg border border-[#1E2942] bg-[#070B12] p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-mono-tabular text-slate-500">Diapositiva {idx + 1}</span>
                        <input
                          type="text"
                          value={sec.label}
                          onChange={(e) => {
                            const next = [...editing.sections];
                            next[idx] = { ...sec, label: e.target.value };
                            setEditing({ ...editing, sections: next });
                          }}
                          placeholder="Etiqueta (Verso 1, Coro...)"
                          className="rounded border border-[#1E2942] bg-[#0E1420] px-2.5 py-1 text-xs text-cyan-300 font-semibold"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const next = editing.sections.filter((_: any, i: number) => i !== idx);
                          setEditing({ ...editing, sections: next });
                        }}
                        className="text-xs text-red-400 hover:underline"
                      >
                        Quitar
                      </button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      <textarea
                        rows={3}
                        value={sec.lyrics}
                        onChange={(e) => {
                          const next = [...editing.sections];
                          next[idx] = { ...sec, lyrics: e.target.value };
                          setEditing({ ...editing, sections: next });
                        }}
                        placeholder="Letra para proyección..."
                        className="rounded-lg border border-[#1E2942] bg-[#0E1420] p-2.5 text-xs text-white"
                      />
                      <textarea
                        rows={3}
                        value={sec.chords}
                        onChange={(e) => {
                          const next = [...editing.sections];
                          next[idx] = { ...sec, chords: e.target.value };
                          setEditing({ ...editing, sections: next });
                        }}
                        placeholder="Acordes para Tarima de Músicos (opcional)..."
                        className="rounded-lg border border-[#1E2942] bg-[#0E1420] p-2.5 text-xs font-mono-tabular text-cyan-300"
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between pt-2">
              {editMode === 'slides' ? (
                <button
                  type="button"
                  onClick={() =>
                    setEditing({
                      ...editing,
                      sections: [
                        ...editing.sections,
                        { section_type: 'verso', label: `Diapositiva ${editing.sections.length + 1}`, lyrics: '', chords: '' },
                      ],
                    })
                  }
                  className="px-3 py-1.5 rounded-lg border border-[#1E2942] text-xs text-slate-200 hover:border-cyan-500/40"
                >
                  + Agregar Diapositiva
                </button>
              ) : (
                <span />
              )}
              <button
                type="submit"
                className="px-5 py-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400"
              >
                Guardar Canción
              </button>
            </div>
          </form>
        ) : selected ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2942] pb-4">
              <div>
                <h2 className="font-display text-2xl font-bold text-white">{selected.title}</h2>
                <p className="text-xs text-slate-400">
                  {selected.author} · Tonalidad {selected.musical_key} · {selected.bpm} BPM · {selected.category}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {(() => {
                  const splitCycle: Array<{ id: LyricsSplitMode; label: string }> = [
                    { id: 'full', label: 'Completa' },
                    { id: '1-line', label: '1 lín.' },
                    { id: '2-lines', label: '2 lín.' },
                    { id: '4-lines', label: '4 lín.' },
                  ];
                  const currentIdx = Math.max(0, splitCycle.findIndex((opt) => opt.id === lyricsSplitMode));
                  const currentOpt = splitCycle[currentIdx];
                  const nextOpt = splitCycle[(currentIdx + 1) % splitCycle.length];
                  return (
                    <button
                      type="button"
                      onClick={() => setLyricsSplitMode(nextOpt.id)}
                      title={`Líneas por diapositiva: ${currentOpt.label} (clic para cambiar a ${nextOpt.label})`}
                      aria-label={`Cambiar líneas de letra: ${currentOpt.label}`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E2942] bg-[#070B12] hover:border-cyan-500/50 px-2.5 py-1.5 text-xs font-semibold text-slate-100 whitespace-nowrap transition-colors"
                    >
                      <AlignLeft className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                      <span>{currentOpt.label}</span>
                    </button>
                  );
                })()}
                <div className="inline-flex rounded-lg border border-[#1E2942] bg-[#070B12] p-0.5">
                  <button
                    type="button"
                    onClick={() => setViewMode('slides')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                      viewMode === 'slides' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    Diapositivas
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('text')}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                      viewMode === 'text' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <AlignLeft className="w-3.5 h-3.5" />
                    Texto
                  </button>
                </div>
                <button
                  onClick={() => {
                    const copy = JSON.parse(JSON.stringify(selected));
                    setEditing(copy);
                    setRawLyricsText(sectionsToPlainText(copy.sections || []));
                    setEditMode(viewMode);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-[#1E2942] bg-[#151D2E] text-xs text-slate-200 hover:border-cyan-500/40"
                >
                  Editar
                </button>
                <button
                  onClick={async () => {
                    await apiFetch(`/api/songs/${selected.id}`, { method: 'DELETE' });
                    load();
                  }}
                  className="p-2 rounded-lg border border-red-500/30 text-red-300 hover:bg-red-500/15"
                  title="Eliminar canción"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {(() => {
              const slides = chunkSongSections(selected.sections || [], lyricsSplitMode);
              return viewMode === 'text' ? (
                <div className="rounded-xl border border-[#1E2942] bg-[#070B12] p-3.5 space-y-3 max-h-[540px] overflow-y-auto">
                  {slides.map((sec, idx) => (
                    <div
                      key={`${selected.id}-${idx}`}
                      className="border-b border-[#1D2638] last:border-b-0 pb-4 last:pb-0 flex items-start justify-between gap-4"
                    >
                      <div className="space-y-1">
                        <div className="text-xs font-semibold text-cyan-400">[{sec.label}]</div>
                        {sec.chords && (
                          <div className="text-xs font-mono-tabular text-slate-300 whitespace-pre-line">
                            {sec.chords}
                          </div>
                        )}
                        <p className="text-sm text-slate-100 whitespace-pre-line leading-relaxed">{sec.lyrics}</p>
                      </div>
                      <button
                        onClick={() => {
                          const nextSec = slides[idx + 1];
                          onProject({
                            mode: 'live',
                            itemType: 'song',
                            itemId: selected.id,
                            title: selected.title,
                            content: sec.lyrics,
                            chords: sec.chords || '',
                            reference: '',
                            sectionLabel: sec.label,
                            slideIndex: idx,
                            totalSlides: slides.length,
                            nextLabel: nextSec ? nextSec.label : '',
                            nextContent: nextSec ? nextSec.lyrics : '',
                            lyricsSplitMode,
                            backgroundUrl:
                              selected.background_url || '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif',
                            mediaType: 'image',
                            mediaUrl: '',
                            youtubeId: '',
                          });
                        }}
                        className="shrink-0 px-3 py-1.5 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400 inline-flex items-center gap-1"
                      >
                        <Play className="w-3 h-3" />
                        Proyectar
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {slides.map((sec, idx) => (
                    <div
                      key={`${selected.id}-${idx}`}
                      className="rounded-lg border border-[#1E2942] bg-[#070B12] overflow-hidden flex flex-col justify-between"
                    >
                      <div className="relative aspect-video bg-black flex flex-col items-center justify-center p-4 text-center">
                        <img
                          src={selected.background_url || '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif'}
                          alt={sec.label}
                          referrerPolicy="no-referrer"
                          className="absolute inset-0 w-full h-full object-cover opacity-45"
                        />
                        <span className="relative z-10 text-[11px] font-semibold text-cyan-300 mb-1.5">
                          {idx + 1} · {sec.label}
                        </span>
                        <p className="relative z-10 text-sm font-semibold text-white whitespace-pre-line leading-snug line-clamp-4">
                          {sec.lyrics}
                        </p>
                      </div>
                      <div className="p-2.5 bg-[#070B12]">
                        <button
                          onClick={() => {
                            const nextSec = slides[idx + 1];
                            onProject({
                              mode: 'live',
                              itemType: 'song',
                              itemId: selected.id,
                              title: selected.title,
                              content: sec.lyrics,
                              chords: sec.chords || '',
                              reference: '',
                              sectionLabel: sec.label,
                              slideIndex: idx,
                              totalSlides: slides.length,
                              nextLabel: nextSec ? nextSec.label : '',
                              nextContent: nextSec ? nextSec.lyrics : '',
                              lyricsSplitMode,
                              backgroundUrl:
                                selected.background_url || '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif',
                              mediaType: 'image',
                              mediaUrl: '',
                              youtubeId: '',
                            });
                          }}
                          className="w-full py-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400 inline-flex items-center justify-center gap-1.5"
                        >
                          <Play className="w-3.5 h-3.5" />
                          Proyectar Diapositiva
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>
        ) : (
          <p className="text-sm text-slate-400">Selecciona o crea una canción.</p>
        )}
      </div>
    </div>
  );
};

// ---------------- BIBLES MODULE ----------------
export const BiblesModule: React.FC<{
  onProject: (patch: Record<string, unknown>) => void;
}> = ({ onProject }) => {
  const [data, setData] = useState<{ versions: any[]; books: any[]; verses: any[] }>({
    versions: [],
    books: [],
    verses: [],
  });
  const [versionId, setVersionId] = useState('');
  const [bookId, setBookId] = useState('');
  const [chapter, setChapter] = useState<number>(1);
  const [testamentFilter, setTestamentFilter] = useState<'all' | 'AT' | 'NT'>('all');
  const [verseFilter, setVerseFilter] = useState<string>('all');
  const [selectedVerseNums, setSelectedVerseNums] = useState<number[]>([]);
  const [search, setSearch] = useState('');

  // Version history, full-Bible offline cache, Firebase cloud status & phrase search state
  const [statsByCode, setStatsByCode] = useState<Record<string, BibleVersionCacheStats>>({});
  const [cloudStatsByCode, setCloudStatsByCode] = useState<Record<string, CloudBibleVersionStatus>>({});
  const [versionHistory, setVersionHistory] = useState<BibleVersionUsageRecord[]>(() =>
    getBibleVersionHistory()
  );
  const [downloadProgress, setDownloadProgress] = useState<BibleDownloadProgress | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);
  const [cloudSyncProgress, setCloudSyncProgress] = useState<CloudBibleSyncProgress | null>(null);
  const cloudSyncAbortRef = useRef<AbortController | null>(null);
  const [phraseResults, setPhraseResults] = useState<BiblePhraseSearchResult[]>([]);
  const [searchedChaptersCount, setSearchedChaptersCount] = useState(0);
  const [searchingPhrases, setSearchingPhrases] = useState(false);

  // Chapter on-demand fetch state
  const fetchedKeysRef = useRef<Set<string>>(new Set());
  const pendingSelectionRef = useRef<{
    bookOrder: number;
    chapter: number;
    verseStart?: number;
    verseEnd?: number;
  } | null>(null);
  const [loadingChapter, setLoadingChapter] = useState(false);
  const [chapterNotice, setChapterNotice] = useState('');

  // Add / Edit / Delete verse state
  const [showAddVerse, setShowAddVerse] = useState(false);
  const [newVerseNum, setNewVerseNum] = useState<number>(1);
  const [newVerseText, setNewVerseText] = useState('');
  const [savingVerse, setSavingVerse] = useState(false);
  const [editingVerseId, setEditingVerseId] = useState<string | null>(null);
  const [editingVerseText, setEditingVerseText] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Live reading step & side-by-side comparison state
  const [lastProjectedVerse, setLastProjectedVerse] = useState<{
    bookOrder: number;
    chapter: number;
    verse: number;
    versionId: string;
  } | null>(null);
  const [compareTarget, setCompareTarget] = useState<{
    bookOrder: number;
    bookName: string;
    chapter: number;
    verse: number;
  } | null>(null);
  const [loadingCompare, setLoadingCompare] = useState(false);

  const refreshCloudStats = useCallback(async () => {
    if (!isCloudModeEnabled()) return;
    try {
      const cloudStatus = await getCloudBibleVersionsStatus();
      setCloudStatsByCode(cloudStatus);
    } catch {
      // ignore cloud status errors when offline
    }
  }, []);

  const refreshCacheMeta = useCallback(async (versionsList: any[]) => {
    const codes = versionsList.map((v) => v.code).filter(Boolean);
    if (codes.length > 0) {
      const stats = await getAllCachedVersionStats(codes);
      setStatsByCode(stats);
    }
    setVersionHistory(getBibleVersionHistory());
  }, []);

  useEffect(() => {
    refreshCloudStats();
  }, [refreshCloudStats]);

  useEffect(() => {
    return () => {
      downloadAbortRef.current?.abort();
      cloudSyncAbortRef.current?.abort();
    };
  }, []);

  const loadBibles = useCallback(() => {
    const pickInitialVersion = (versionsList: any[]) => {
      const remembered = getRememberedBibleVersionCode();
      const matched = remembered
        ? versionsList.find((v) => String(v.code).toUpperCase() === remembered)
        : undefined;
      const chosen = matched || versionsList?.[0];
      if (chosen?.code) recordBibleVersionChoice(chosen.code);
      return chosen?.id || '';
    };

    apiFetch('/api/bibles')
      .then((res) => {
        setData(res);
        saveOfflineSnapshot('bibles', res);
        setVersionId((prev) => prev || pickInitialVersion(res.versions || []));
        refreshCacheMeta(res.versions || []);
      })
      .catch(async () => {
        const cached = await loadOfflineSnapshot('bibles');
        if (cached) {
          setData(cached);
          setVersionId((prev) => prev || pickInitialVersion(cached.versions || []));
          refreshCacheMeta(cached.versions || []);
        }
      });
  }, [refreshCacheMeta]);

  useEffect(() => {
    loadBibles();
  }, [loadBibles]);

  useEffect(() => {
    if (data.versions.length === 0) return;
    refreshCacheMeta(data.versions);
    return subscribeBibleCacheUpdates(() => {
      refreshCacheMeta(data.versions);
    });
  }, [data.versions, refreshCacheMeta]);

  const booksById = useMemo(() => {
    const map = new Map<string, any>();
    for (const b of data.books) map.set(b.id, b);
    return map;
  }, [data.books]);

  const versionsById = useMemo(() => {
    const map = new Map<string, any>();
    for (const v of data.versions) map.set(v.id, v);
    return map;
  }, [data.versions]);

  const verseCountByBookId = useMemo(() => {
    const map = new Map<string, number>();
    for (const v of data.verses) {
      map.set(v.book_id, (map.get(v.book_id) || 0) + 1);
    }
    return map;
  }, [data.verses]);

  const versionBooks = useMemo(
    () =>
      data.books
        .filter((b) => b.version_id === versionId)
        .sort((a, b) => (a.book_order || 0) - (b.book_order || 0)),
    [data.books, versionId]
  );

  const filteredVersionBooks = useMemo(() => {
    if (testamentFilter === 'all') return versionBooks;
    return versionBooks.filter((b) => b.testament === testamentFilter);
  }, [versionBooks, testamentFilter]);

  const activeVersion = useMemo(
    () => versionsById.get(versionId),
    [versionsById, versionId]
  );

  const activeBook = useMemo(
    () => versionBooks.find((b) => b.id === bookId),
    [versionBooks, bookId]
  );

  // Initial default book selection (Juan or first book with verses)
  useEffect(() => {
    if (versionBooks.length === 0) return;
    if (versionBooks.some((b) => b.id === bookId)) return;

    const prevBook = booksById.get(bookId);
    if (prevBook) {
      const matching = versionBooks.find(
        (b) => b.book_order === prevBook.book_order || b.name === prevBook.name
      );
      if (matching) {
        setBookId(matching.id);
        return;
      }
    }

    const juan = versionBooks.find((b) => b.book_order === 43);
    const firstWithVerses = versionBooks.find((b) => (verseCountByBookId.get(b.id) || 0) > 0);
    const fallback = juan || firstWithVerses || versionBooks[0];
    setBookId(fallback.id);
    if (fallback.book_order === 43 && !prevBook) {
      setChapter(3);
    }
  }, [versionBooks, bookId, booksById, verseCountByBookId]);

  const chapterCounts = useMemo(() => {
    const map = new Map<number, number>();
    for (const v of data.verses) {
      if (v.version_id === versionId && v.book_id === bookId) {
        map.set(Number(v.chapter), (map.get(Number(v.chapter)) || 0) + 1);
      }
    }
    return map;
  }, [data.verses, versionId, bookId]);

  const mergeFetchedChapter = useCallback(
    (targetVerId: string, targetBookId: string, targetCh: number, fetchedVerses: any[]) => {
      if (!Array.isArray(fetchedVerses) || fetchedVerses.length === 0) return;
      setData((prev) => {
        const remaining = prev.verses.filter(
          (v) =>
            !(
              v.version_id === targetVerId &&
              v.book_id === targetBookId &&
              Number(v.chapter) === Number(targetCh)
            )
        );
        const merged = [...remaining, ...fetchedVerses];
        const next = { ...prev, verses: merged };
        saveOfflineSnapshot('bibles', next);
        return next;
      });
    },
    []
  );

  const fetchChapter = useCallback(
    async (targetVerId: string, targetBookId: string, targetCh: number, forceRefresh = false) => {
      const key = `${targetVerId}:${targetBookId}:${targetCh}`;
      if (!forceRefresh && fetchedKeysRef.current.has(key)) return;
      fetchedKeysRef.current.add(key);
      setLoadingChapter(true);
      setChapterNotice('');
      try {
        const params = new URLSearchParams({
          versionId: targetVerId,
          bookId: targetBookId,
          chapter: String(targetCh),
          ...(forceRefresh ? { refresh: '1' } : {}),
        });
        const res = await apiFetch(`/api/bibles/chapter?${params.toString()}`);
        if (Array.isArray(res?.verses) && res.verses.length > 0) {
          mergeFetchedChapter(targetVerId, targetBookId, targetCh, res.verses);
        }
        if (res?.offlineFallback) {
          fetchedKeysRef.current.delete(key);
          setChapterNotice('Sin conexión externa para descargar este capítulo completo; mostrando versículos locales.');
        }
      } catch {
        fetchedKeysRef.current.delete(key);
        setChapterNotice('Modo sin conexión: mostrando los versículos almacenados en caché local.');
      } finally {
        setLoadingChapter(false);
      }
    },
    [mergeFetchedChapter]
  );

  // Auto-fetch active chapter when version/book/chapter changes
  useEffect(() => {
    if (!versionId || !bookId || !chapter) return;
    if (!activeBook || activeBook.version_id !== versionId) return;
    const clampedCh = Math.max(1, Math.min(activeBook.chapters_count || 1, chapter));
    if (clampedCh !== chapter) {
      setChapter(clampedCh);
      return;
    }
    fetchChapter(versionId, bookId, clampedCh, false);
  }, [versionId, bookId, chapter, activeBook, fetchChapter]);

  const chapterList = useMemo(() => {
    const total = activeBook?.chapters_count || 1;
    const list: number[] = [];
    for (let i = 1; i <= total; i++) list.push(i);
    return list;
  }, [activeBook]);

  const chapterVerses = useMemo(
    () =>
      data.verses
        .filter((v) => v.version_id === versionId && v.book_id === bookId && Number(v.chapter) === Number(chapter))
        .sort((a, b) => a.verse - b.verse),
    [data.verses, versionId, bookId, chapter]
  );

  // Apply pending verse selection after jumping to a citation
  useEffect(() => {
    const pending = pendingSelectionRef.current;
    if (!pending || !activeBook) return;
    if (activeBook.book_order !== pending.bookOrder || Number(chapter) !== Number(pending.chapter)) return;
    if (chapterVerses.length === 0) return;

    if (pending.verseStart) {
      const start = pending.verseStart;
      const end = pending.verseEnd || pending.verseStart;
      const matchedNums = chapterVerses
        .filter((v) => v.verse >= start && v.verse <= end)
        .map((v) => Number(v.verse));
      if (matchedNums.length > 0) {
        setSelectedVerseNums(matchedNums);
        setVerseFilter(matchedNums.length === 1 ? String(matchedNums[0]) : 'all');
      }
    }
    pendingSelectionRef.current = null;
  }, [activeBook, chapter, chapterVerses]);

  const parsedCitation = useMemo(() => parseBibleCitation(search), [search]);
  const referenceOptions = useMemo(() => searchBibleReferenceOptions(search, 6), [search]);

  const activeStats = useMemo(() => {
    const code = String(activeVersion?.code || '').toUpperCase();
    return code ? statsByCode[code] : undefined;
  }, [activeVersion, statsByCode]);

  const activeCloudStats = useMemo(() => {
    const code = String(activeVersion?.code || '').toUpperCase();
    return code ? cloudStatsByCode[code] : undefined;
  }, [activeVersion, cloudStatsByCode]);

  const allCloudComplete = useMemo(() => {
    if (data.versions.length === 0) return false;
    return data.versions.every((v) => cloudStatsByCode[String(v.code || '').toUpperCase()]?.isComplete);
  }, [data.versions, cloudStatsByCode]);

  const historyCodesSet = useMemo(
    () => new Set(versionHistory.map((h) => h.code.toUpperCase())),
    [versionHistory]
  );

  const incompleteHistoryVersions = useMemo(
    () =>
      data.versions.filter((v) => {
        const code = String(v.code || '').toUpperCase();
        return historyCodesSet.has(code) && !statsByCode[code]?.isComplete;
      }),
    [data.versions, historyCodesSet, statsByCode]
  );

  useEffect(() => {
    const trimmed = search.trim();
    if (trimmed.length < 2 || !activeVersion || !versionId) {
      setPhraseResults([]);
      setSearchedChaptersCount(0);
      setSearchingPhrases(false);
      return;
    }

    let cancelled = false;
    setSearchingPhrases(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await searchBiblePhrasesOffline({
          query: trimmed,
          versionCode: activeVersion.code,
          versionId,
          books: data.books,
          extraVerses: data.verses,
          maxResults: 80,
        });
        if (!cancelled) {
          setPhraseResults(res.results);
          setSearchedChaptersCount(res.searchedChapters);
        }
      } finally {
        if (!cancelled) setSearchingPhrases(false);
      }
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [search, activeVersion, versionId, data.books, data.verses, activeStats?.cachedChapters]);

  const displayedVerses = useMemo(() => {
    if (search.trim()) {
      return phraseResults.map((r) => ({
        id: r.id,
        version_id: r.versionId,
        book_id: r.bookId,
        chapter: r.chapter,
        verse: r.verse,
        text: r.text,
      }));
    }
    if (verseFilter !== 'all') {
      return chapterVerses.filter((v) => String(v.verse) === verseFilter);
    }
    return chapterVerses;
  }, [search, phraseResults, verseFilter, chapterVerses]);

  const selectedVerses = useMemo(
    () =>
      chapterVerses
        .filter((v) => selectedVerseNums.includes(Number(v.verse)))
        .sort((a, b) => a.verse - b.verse),
    [chapterVerses, selectedVerseNums]
  );

  const handleDownloadVersion = async (targetVer: any) => {
    if (!targetVer?.code) return;
    downloadAbortRef.current?.abort();
    const ctrl = new AbortController();
    downloadAbortRef.current = ctrl;
    const verBooks = data.books.filter((b) => b.version_id === targetVer.id);
    await downloadFullBibleVersion({
      versionCode: targetVer.code,
      versionId: targetVer.id,
      booksForVersion: verBooks,
      signal: ctrl.signal,
      onProgress: (prog) => setDownloadProgress(prog),
    });
    await refreshCacheMeta(data.versions);
  };

  const handleDownloadUsedVersions = async () => {
    for (const ver of incompleteHistoryVersions) {
      if (downloadAbortRef.current?.signal.aborted) break;
      await handleDownloadVersion(ver);
    }
  };

  const handleSyncBiblesToCloud = async (codes?: string[]) => {
    if (!isCloudModeEnabled()) return;
    cloudSyncAbortRef.current?.abort();
    const ctrl = new AbortController();
    cloudSyncAbortRef.current = ctrl;
    try {
      const nextStatus = await syncAllBiblesToCloud({
        codes,
        signal: ctrl.signal,
        onProgress: (prog) => setCloudSyncProgress(prog),
      });
      setCloudStatsByCode(nextStatus);
      await refreshCacheMeta(data.versions);
    } catch {
      await refreshCloudStats();
    }
  };

  const handleSwitchVersion = (nextVersionId: string) => {
    if (nextVersionId === versionId) return;
    const nextVer = versionsById.get(nextVersionId);
    if (nextVer?.code) {
      recordBibleVersionChoice(nextVer.code);
    }
    const currentOrder = activeBook?.book_order;
    const nextBooks = data.books.filter((b) => b.version_id === nextVersionId);
    const matchingBook =
      (currentOrder ? nextBooks.find((b) => b.book_order === currentOrder) : undefined) ||
      (activeBook ? nextBooks.find((b) => b.name === activeBook.name) : undefined) ||
      nextBooks[0];

    setVersionId(nextVersionId);
    if (matchingBook) {
      setBookId(matchingBook.id);
      setChapter((prev) => Math.max(1, Math.min(matchingBook.chapters_count || 1, prev)));
    }
    setVerseFilter('all');
    setEditingVerseId(null);
  };

  const handleSelectBook = (nextBookId: string) => {
    const nextBook = versionBooks.find((b) => b.id === nextBookId);
    setBookId(nextBookId);
    if (nextBook) {
      setChapter((prev) => (prev >= 1 && prev <= (nextBook.chapters_count || 1) ? prev : 1));
    }
    setSearch('');
    setVerseFilter('all');
    setSelectedVerseNums([]);
    setEditingVerseId(null);
  };

  const jumpToCitation = (cit: { bookOrder: number; chapter: number; verseStart?: number; verseEnd?: number }) => {
    const targetBook = versionBooks.find((b) => b.book_order === cit.bookOrder);
    if (!targetBook) return;
    if (testamentFilter !== 'all' && targetBook.testament !== testamentFilter) {
      setTestamentFilter('all');
    }
    pendingSelectionRef.current = {
      bookOrder: cit.bookOrder,
      chapter: cit.chapter,
      verseStart: cit.verseStart,
      verseEnd: cit.verseEnd,
    };
    setBookId(targetBook.id);
    setChapter(cit.chapter);
    setVerseFilter('all');
    setSelectedVerseNums(
      cit.verseStart
        ? Array.from(
            { length: Math.max(1, (cit.verseEnd || cit.verseStart) - cit.verseStart + 1) },
            (_, idx) => cit.verseStart! + idx
          )
        : []
    );
    setSearch('');
  };

  const projectReferenceOption = async (opt: BibleReferenceOption) => {
    const targetBook = versionBooks.find((b) => b.book_order === opt.bookOrder);
    if (!targetBook || !activeVersion) return;
    jumpToCitation(opt);
    let chVerses = data.verses
      .filter(
        (v) =>
          v.version_id === activeVersion.id &&
          v.book_id === targetBook.id &&
          Number(v.chapter) === Number(opt.chapter)
      )
      .sort((a, b) => Number(a.verse) - Number(b.verse));

    if (chVerses.length === 0) {
      const params = new URLSearchParams({
        versionId: activeVersion.id,
        bookId: targetBook.id,
        chapter: String(opt.chapter),
      });
      try {
        const res = await apiFetch(`/api/bibles/chapter?${params.toString()}`);
        if (Array.isArray(res?.verses)) {
          mergeFetchedChapter(activeVersion.id, targetBook.id, opt.chapter, res.verses);
          chVerses = res.verses;
        }
      } catch {
        // ignore network error
      }
    }

    const toShow = opt.verseStart
      ? chVerses.filter(
          (v) =>
            Number(v.verse) >= opt.verseStart! &&
            Number(v.verse) <= (opt.verseEnd || opt.verseStart!)
        )
      : chVerses.slice(0, 1);

    if (toShow.length === 1) {
      projectSingleVerse(toShow[0]);
    } else if (toShow.length > 1) {
      const rangeStr = formatVerseNumbers(toShow.map((v) => Number(v.verse)));
      const refLabel = `${targetBook.name} ${opt.chapter}:${rangeStr} (${activeVersion.code})`;
      onProject({
        mode: 'live',
        itemType: 'bible',
        itemId: `${toShow[0].id}-multi`,
        title: refLabel,
        content: toShow.map((v) => `${v.verse} ${v.text}`).join(' '),
        reference: refLabel,
        sectionLabel: 'Escritura',
        slideIndex: 0,
        totalSlides: 1,
        nextLabel: '',
        nextContent: '',
        backgroundUrl: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__2__c2145bbb.jfif',
        mediaType: 'image',
      });
    }
  };

  const toggleSelectVerse = (verseNum: number) => {
    setSelectedVerseNums((prev) =>
      prev.includes(verseNum) ? prev.filter((x) => x !== verseNum) : [...prev, verseNum]
    );
  };

  const projectSingleVerse = (v: any, overrideVersion?: any) => {
    const book = booksById.get(v.book_id);
    const ver = overrideVersion || versionsById.get(v.version_id) || activeVersion;
    const refLabel = `${book?.name || ''} ${v.chapter}:${v.verse}${ver?.code ? ` (${ver.code})` : ''}`;
    onProject({
      mode: 'live',
      itemType: 'bible',
      itemId: v.id,
      title: refLabel,
      content: v.text,
      reference: refLabel,
      sectionLabel: 'Escritura',
      slideIndex: 0,
      totalSlides: 1,
      nextLabel: '',
      nextContent: '',
      backgroundUrl: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__2__c2145bbb.jfif',
      mediaType: 'image',
    });
    if (book) {
      setLastProjectedVerse({
        bookOrder: book.book_order,
        chapter: Number(v.chapter),
        verse: Number(v.verse),
        versionId: v.version_id,
      });
    }
  };

  const projectSelectedVerses = () => {
    if (selectedVerses.length === 0 || !activeBook) return;
    if (selectedVerses.length === 1) {
      projectSingleVerse(selectedVerses[0]);
      return;
    }
    const rangeStr = formatVerseNumbers(selectedVerses.map((v) => v.verse));
    const refLabel = `${activeBook.name} ${chapter}:${rangeStr}${
      activeVersion?.code ? ` (${activeVersion.code})` : ''
    }`;
    const combinedText = selectedVerses.map((v) => `${v.verse} ${v.text}`).join(' ');
    onProject({
      mode: 'live',
      itemType: 'bible',
      itemId: `${selectedVerses[0].id}-multi`,
      title: refLabel,
      content: combinedText,
      reference: refLabel,
      sectionLabel: 'Escritura',
      slideIndex: 0,
      totalSlides: 1,
      nextLabel: '',
      nextContent: '',
      backgroundUrl: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__2__c2145bbb.jfif',
      mediaType: 'image',
    });
    setLastProjectedVerse({
      bookOrder: activeBook.book_order,
      chapter: Number(chapter),
      verse: Number(selectedVerses[selectedVerses.length - 1].verse),
      versionId,
    });
  };

  const handleStepProjectedVerse = (delta: -1 | 1) => {
    if (!lastProjectedVerse) return;
    const idx = chapterVerses.findIndex((v) => Number(v.verse) === lastProjectedVerse.verse);
    if (idx === -1) return;
    const target = chapterVerses[idx + delta];
    if (!target) return;
    setSelectedVerseNums([Number(target.verse)]);
    projectSingleVerse(target);
  };

  const handleOpenCompare = async (v: any) => {
    const book = booksById.get(v.book_id);
    if (!book) return;
    setCompareTarget({
      bookOrder: book.book_order,
      bookName: book.name,
      chapter: Number(v.chapter),
      verse: Number(v.verse),
    });
    setLoadingCompare(true);
    try {
      for (const ver of data.versions) {
        const targetBook = data.books.find(
          (b) => b.version_id === ver.id && b.book_order === book.book_order
        );
        if (!targetBook) continue;
        const alreadyCached = data.verses.some(
          (item) =>
            item.version_id === ver.id &&
            item.book_id === targetBook.id &&
            Number(item.chapter) === Number(v.chapter) &&
            Number(item.verse) === Number(v.verse)
        );
        if (!alreadyCached || !fetchedKeysRef.current.has(`${ver.id}:${targetBook.id}:${v.chapter}`)) {
          await fetchChapter(ver.id, targetBook.id, Number(v.chapter), false);
        }
      }
    } finally {
      setLoadingCompare(false);
    }
  };

  const handleAddVerse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!versionId || !bookId || !newVerseText.trim()) return;
    setSavingVerse(true);
    try {
      await apiFetch('/api/bibles/verses', {
        method: 'POST',
        body: JSON.stringify({
          version_id: versionId,
          book_id: bookId,
          chapter,
          verse: newVerseNum,
          text: newVerseText.trim(),
        }),
      });
      setNewVerseText('');
      setNewVerseNum((n) => n + 1);
      setShowAddVerse(false);
      await fetchChapter(versionId, bookId, chapter, false);
      loadBibles();
    } finally {
      setSavingVerse(false);
    }
  };

  const handleSaveEditVerse = async (verseId: string) => {
    if (!editingVerseText.trim()) return;
    setSavingEdit(true);
    try {
      const res = await apiFetch(`/api/bibles/verses/${verseId}`, {
        method: 'PUT',
        body: JSON.stringify({ text: editingVerseText.trim() }),
      });
      if (res?.verse) {
        setData((prev) => {
          const next = {
            ...prev,
            verses: prev.verses.map((v) => (v.id === verseId ? res.verse : v)),
          };
          saveOfflineSnapshot('bibles', next);
          return next;
        });
      }
      setEditingVerseId(null);
      setEditingVerseText('');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteVerse = async (verseId: string) => {
    await apiFetch(`/api/bibles/verses/${verseId}`, { method: 'DELETE' });
    setData((prev) => {
      const next = {
        ...prev,
        verses: prev.verses.filter((v) => v.id !== verseId),
      };
      saveOfflineSnapshot('bibles', next);
      return next;
    });
    setConfirmDeleteId(null);
  };

  const canPrevChapter = chapter > 1;
  const canNextChapter = Boolean(activeBook && chapter < (activeBook.chapters_count || 1));

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-3">
        {/* Header + Version Switcher Pills + Smart Search */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2.5">
              <BookOpen className="w-5 h-5 text-cyan-400" />
              <div>
                <h2 className="font-display text-base font-bold text-white">Explorador Bíblico</h2>
                <p className="text-xs text-slate-400">
                  66 libros completos · RVR1960, NVI, DHH y NTV listos para lectura y proyección.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[#1E2942] bg-[#070B12] p-1">
              {data.versions.map((v) => {
                const active = v.id === versionId;
                const code = String(v.code || '').toUpperCase();
                const st = statsByCode[code];
                const usedBefore = historyCodesSet.has(code);
                return (
                  <button
                    key={v.id}
                    type="button"
                    title={`${v.name} · ${st?.cachedChapters || 0}/${TOTAL_BIBLE_CHAPTERS} cap. en caché`}
                    onClick={() => handleSwitchVersion(v.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${
                      active
                        ? 'bg-cyan-500 text-slate-950'
                        : 'text-slate-300 hover:text-white hover:bg-[#151D2E]'
                    }`}
                  >
                    <span>{v.code}</span>
                    {st?.isComplete ? (
                      <CheckCircle2 className={`w-3 h-3 ${active ? 'text-slate-900' : 'text-emerald-400'}`} />
                    ) : st && st.cachedChapters > 0 ? (
                      <span className={`text-[10px] font-mono-tabular ${active ? 'text-slate-900' : 'text-cyan-300'}`}>
                        {st.percent}%
                      </span>
                    ) : usedBefore ? (
                      <span className={`text-[10px] ${active ? 'text-slate-900' : 'text-amber-300'}`}>·</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    if (parsedCitation) {
                      e.preventDefault();
                      jumpToCitation(parsedCitation);
                    } else if (referenceOptions.length > 0) {
                      e.preventDefault();
                      jumpToCitation(referenceOptions[0]);
                    }
                  }
                }}
                placeholder="Buscar cita (Juan 3:16, Salmo 23) o frase..."
                className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] pl-9 pr-8 py-2 text-xs text-white"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  className="absolute right-2.5 top-2 text-slate-400 hover:text-white"
                  title="Limpiar búsqueda"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            {parsedCitation && (
              <button
                type="button"
                onClick={() => jumpToCitation(parsedCitation)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-cyan-400 whitespace-nowrap"
              >
                Ir a {parsedCitation.bookName} {parsedCitation.chapter}
                {parsedCitation.verseStart
                  ? `:${parsedCitation.verseStart}${
                      parsedCitation.verseEnd && parsedCitation.verseEnd !== parsedCitation.verseStart
                        ? `-${parsedCitation.verseEnd}`
                        : ''
                    }`
                  : ''}
              </button>
            )}
          </div>
        </div>

        {/* Full-Bible Offline Cache & Firebase Cloud Bar */}
        <div className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-slate-300 flex flex-wrap items-center gap-3">
            {activeStats?.isComplete ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-300 font-semibold">
                <CheckCircle2 className="w-4 h-4" />
                {activeVersion?.code} offline completa ({TOTAL_BIBLE_CHAPTERS} cap.)
              </span>
            ) : (
              <span>
                Offline <strong className="text-white">{activeVersion?.code}</strong>:{' '}
                <strong className="text-cyan-300 font-mono-tabular">
                  {activeStats?.cachedChapters || 0}/{TOTAL_BIBLE_CHAPTERS}
                </strong>{' '}
                cap. ({activeStats?.cachedBooks || 0}/66)
              </span>
            )}
            {isCloudModeEnabled() && activeVersion && (
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                <span className="text-slate-600">·</span>
                Firebase <strong className="text-white">{activeVersion.code}</strong>:{' '}
                <strong className={`${activeCloudStats?.isComplete ? 'text-emerald-300' : 'text-amber-300'} font-mono-tabular`}>
                  {activeCloudStats?.cloudChapters || 0}/{TOTAL_BIBLE_CHAPTERS}
                </strong>
                {activeCloudStats?.isComplete && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isCloudModeEnabled() && (
              <button
                type="button"
                disabled={cloudSyncProgress?.status === 'syncing' || allCloudComplete}
                onClick={() => handleSyncBiblesToCloud()}
                className="inline-flex items-center gap-1.5 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-3 py-1 text-[11px] font-semibold text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50"
                title="Sube por lotes las 4 versiones completas (RVR1960, NVI, DHH, NTV) a Firebase"
              >
                <CloudUpload className="w-3.5 h-3.5" />
                {allCloudComplete ? '4 Biblias en Firebase' : 'Subir 4 Biblias a Firebase'}
              </button>
            )}
            {activeVersion && !activeStats?.isComplete && (
              <button
                type="button"
                disabled={downloadProgress?.status === 'downloading'}
                onClick={() => handleDownloadVersion(activeVersion)}
                className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/40 bg-cyan-500/15 px-3 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                Descargar {activeVersion.code} offline
              </button>
            )}
            {incompleteHistoryVersions.length > 1 && downloadProgress?.status !== 'downloading' && (
              <button
                type="button"
                onClick={handleDownloadUsedVersions}
                className="inline-flex items-center gap-1 rounded-md border border-[#1E2942] bg-[#0E1420] px-2.5 py-1 text-[11px] text-slate-300 hover:text-white"
              >
                Descargar usadas ({incompleteHistoryVersions.length})
              </button>
            )}
          </div>
        </div>

        {cloudSyncProgress && (
          <div className="rounded-lg border border-indigo-500/35 bg-[#070B12] px-3 py-2 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-200">
                {cloudSyncProgress.status === 'syncing' ? (
                  <>
                    Subiendo a Firebase ({cloudSyncProgress.versionIndex}/{cloudSyncProgress.totalVersions}){' '}
                    <strong className="text-indigo-300">{cloudSyncProgress.activeVersionCode}</strong> ·{' '}
                    {cloudSyncProgress.currentBookName} ·{' '}
                    <span className="font-mono-tabular">
                      {cloudSyncProgress.completedChaptersInVersion}/{cloudSyncProgress.totalChaptersInVersion} cap.
                    </span>{' '}
                    (Global:{' '}
                    <span className="font-mono-tabular">
                      {cloudSyncProgress.completedTotalChapters}/{cloudSyncProgress.totalAllChapters}
                    </span>
                    )
                  </>
                ) : cloudSyncProgress.status === 'completed' ? (
                  <span className="text-emerald-300 font-semibold">
                    Las 4 versiones bíblicas quedaron guardadas en Firebase ({cloudSyncProgress.completedTotalChapters}/
                    {cloudSyncProgress.totalAllChapters} cap.).
                  </span>
                ) : cloudSyncProgress.status === 'cancelled' ? (
                  <span className="text-amber-300">
                    Carga a Firebase pausada ({cloudSyncProgress.completedTotalChapters}/
                    {cloudSyncProgress.totalAllChapters} cap. guardados).
                  </span>
                ) : (
                  <span className="text-rose-300">{cloudSyncProgress.error}</span>
                )}
              </span>
              {cloudSyncProgress.status === 'syncing' ? (
                <button
                  type="button"
                  onClick={() => cloudSyncAbortRef.current?.abort()}
                  className="rounded px-2 py-0.5 text-[11px] border border-rose-500/40 text-rose-300 hover:bg-rose-500/15"
                >
                  Cancelar
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setCloudSyncProgress(null)}
                  className="text-[11px] text-slate-400 hover:text-white"
                >
                  Ocultar
                </button>
              )}
            </div>
            <div className="h-1.5 w-full rounded-full bg-[#0E1420] overflow-hidden">
              <div
                className={`h-full transition-all ${
                  cloudSyncProgress.status === 'completed'
                    ? 'bg-emerald-400'
                    : cloudSyncProgress.status === 'error'
                    ? 'bg-rose-400'
                    : 'bg-indigo-400'
                }`}
                style={{
                  width: `${Math.min(
                    100,
                    Math.round((cloudSyncProgress.completedTotalChapters / Math.max(1, cloudSyncProgress.totalAllChapters)) * 100)
                  )}%`,
                }}
              />
            </div>
          </div>
        )}

        {downloadProgress && (
          <div className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-200">
                {downloadProgress.status === 'downloading' ? (
                  <>
                    Descargando <strong className="text-cyan-300">{downloadProgress.versionCode}</strong> ·{' '}
                    {downloadProgress.currentBookName} ({downloadProgress.completedBooks}/
                    {downloadProgress.totalBooks} libros · {downloadProgress.completedChapters}/
                    {downloadProgress.totalChapters} cap.)
                  </>
                ) : downloadProgress.status === 'completed' ? (
                  <span className="text-emerald-300 font-semibold">
                    {downloadProgress.versionCode} lista offline ({downloadProgress.totalChapters} capítulos).
                  </span>
                ) : downloadProgress.status === 'cancelled' ? (
                  <span className="text-amber-300">
                    Descarga de {downloadProgress.versionCode} pausada ({downloadProgress.completedChapters}/
                    {downloadProgress.totalChapters} cap.).
                  </span>
                ) : (
                  <span className="text-rose-300">{downloadProgress.error}</span>
                )}
              </span>
              {downloadProgress.status === 'downloading' ? (
                <button
                  type="button"
                  onClick={() => downloadAbortRef.current?.abort()}
                  className="rounded px-2 py-0.5 text-[11px] border border-rose-500/40 text-rose-300 hover:bg-rose-500/15"
                >
                  Cancelar
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setDownloadProgress(null)}
                  className="text-[11px] text-slate-400 hover:text-white"
                >
                  Ocultar
                </button>
              )}
            </div>
            <div className="h-1.5 w-full rounded-full bg-[#0E1420] overflow-hidden">
              <div
                className={`h-full transition-all ${
                  downloadProgress.status === 'completed'
                    ? 'bg-emerald-400'
                    : downloadProgress.status === 'error'
                    ? 'bg-rose-400'
                    : 'bg-cyan-400'
                }`}
                style={{
                  width: `${Math.min(
                    100,
                    Math.round((downloadProgress.completedChapters / downloadProgress.totalChapters) * 100)
                  )}%`,
                }}
              />
            </div>
          </div>
        )}

        {/* Smart Reference/Book Options when searching */}
        {search.trim().length > 0 && referenceOptions.length > 0 && (
          <div className="rounded-lg border border-cyan-500/30 bg-[#070B12] p-3 space-y-2">
            <div className="text-[11px] font-bold uppercase tracking-wider text-cyan-300">
              Citas y libros coincidentes ({referenceOptions.length})
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2">
              {referenceOptions.map((opt) => (
                <div
                  key={opt.id}
                  className="rounded-lg border border-[#1E2942] bg-[#0E1420] px-3 py-2 flex items-center justify-between gap-2"
                >
                  <button
                    type="button"
                    onClick={() => jumpToCitation(opt)}
                    className="text-left min-w-0 flex-1"
                  >
                    <div className="text-xs font-semibold text-white truncate">{opt.label}</div>
                    <div className="text-[10px] text-slate-400">
                      {opt.testament} · Cap. {opt.chapter} de {opt.chaptersCount}
                    </div>
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => jumpToCitation(opt)}
                      className="rounded px-2 py-1 text-[10px] border border-[#1E2942] text-slate-300 hover:text-white"
                    >
                      Abrir
                    </button>
                    <button
                      type="button"
                      onClick={() => projectReferenceOption(opt)}
                      className="inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400"
                    >
                      <Play className="w-2.5 h-2.5" />
                      Proyectar
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Testament Filter + 4-Step Cascading Selectors */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11px]">
              <span className="text-slate-400 mr-1">Testamento:</span>
              {(
                [
                  ['all', 'Todos (66)'],
                  ['AT', 'Antiguo Testamento (39)'],
                  ['NT', 'Nuevo Testamento (27)'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTestamentFilter(key)}
                  className={`px-2.5 py-1 rounded-md border font-medium transition-colors ${
                    testamentFilter === key
                      ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-200'
                      : 'border-[#1E2942] bg-[#070B12] text-slate-400 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!canPrevChapter}
                onClick={() => {
                  setChapter((c) => Math.max(1, c - 1));
                  setSelectedVerseNums([]);
                  setVerseFilter('all');
                }}
                className="inline-flex items-center gap-1 rounded-md border border-[#1E2942] bg-[#070B12] px-2.5 py-1 text-[11px] text-slate-300 hover:text-white disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Cap. anterior
              </button>
              <button
                type="button"
                disabled={!canNextChapter}
                onClick={() => {
                  setChapter((c) => c + 1);
                  setSelectedVerseNums([]);
                  setVerseFilter('all');
                }}
                className="inline-flex items-center gap-1 rounded-md border border-[#1E2942] bg-[#070B12] px-2.5 py-1 text-[11px] text-slate-300 hover:text-white disabled:opacity-40"
              >
                Cap. siguiente <ChevronRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={loadingChapter || !versionId || !bookId}
                onClick={() => fetchChapter(versionId, bookId, chapter, true)}
                className="inline-flex items-center gap-1 rounded-md border border-[#1E2942] bg-[#070B12] px-2.5 py-1 text-[11px] text-cyan-300 hover:border-cyan-500/40 disabled:opacity-40"
                title="Descargar o actualizar capítulo completo en caché local"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingChapter ? 'animate-spin' : ''}`} />
                Recargar capítulo
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-400">1. Versión</label>
              <select
                value={versionId}
                onChange={(e) => handleSwitchVersion(e.target.value)}
                className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
              >
                {data.versions.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.code} — {v.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-400">2. Libro</label>
              <select
                value={bookId}
                onChange={(e) => handleSelectBook(e.target.value)}
                className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
              >
                {filteredVersionBooks.map((b) => {
                  const count = verseCountByBookId.get(b.id) || 0;
                  return (
                    <option key={b.id} value={b.id}>
                      {b.book_order}. {b.name} ({b.chapters_count} cap.){count > 0 ? ` · ${count} v.` : ''}
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-400">3. Capítulo</label>
              <select
                value={chapter}
                onChange={(e) => {
                  setChapter(Number(e.target.value));
                  setSearch('');
                  setVerseFilter('all');
                  setSelectedVerseNums([]);
                }}
                className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white font-mono-tabular"
              >
                {chapterList.map((ch) => {
                  const count = chapterCounts.get(ch) || 0;
                  return (
                    <option key={ch} value={ch}>
                      Capítulo {ch}
                      {count > 0 ? ` (${count} v.)` : ''}
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-400">4. Versículos</label>
              <select
                value={verseFilter}
                onChange={(e) => {
                  setVerseFilter(e.target.value);
                  setSearch('');
                }}
                className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white font-mono-tabular"
              >
                <option value="all">Todos los versículos ({chapterVerses.length})</option>
                {chapterVerses.map((v) => (
                  <option key={v.id} value={String(v.verse)}>
                    Versículo {v.verse}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Multi-verse, Step & Quick-add Action Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#1E2942] pt-3">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
            {(loadingChapter || searchingPhrases) && <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin" />}
            {search.trim() ? (
              <span>
                Coincidencias de frase ({activeVersion?.code || ''}) para{' '}
                <strong className="text-white">“{search}”</strong> ({displayedVerses.length} ·{' '}
                {searchedChaptersCount}/{TOTAL_BIBLE_CHAPTERS} cap. buscados)
              </span>
            ) : (
              <span>
                Mostrando{' '}
                <strong className="text-white">
                  {activeBook?.name || ''} {chapter}
                </strong>{' '}
                · {activeVersion?.code || ''} ({displayedVerses.length} versículos)
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {lastProjectedVerse &&
              activeBook &&
              lastProjectedVerse.bookOrder === activeBook.book_order &&
              lastProjectedVerse.chapter === chapter && (
                <div className="flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2 py-1 text-[11px] text-cyan-200">
                  <span className="font-semibold mr-1">En Vivo v.{lastProjectedVerse.verse}</span>
                  <button
                    type="button"
                    onClick={() => handleStepProjectedVerse(-1)}
                    className="rounded px-1.5 py-0.5 hover:bg-cyan-500/20"
                    title="Proyectar versículo anterior"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStepProjectedVerse(1)}
                    className="rounded px-1.5 py-0.5 hover:bg-cyan-500/20"
                    title="Proyectar versículo siguiente"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

            {!search.trim() && chapterVerses.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => setSelectedVerseNums(chapterVerses.map((v) => Number(v.verse)))}
                  className="text-xs text-cyan-300 hover:text-cyan-200 font-medium px-2 py-1"
                >
                  Seleccionar todos
                </button>
                {selectedVerseNums.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedVerseNums([])}
                    className="text-xs text-slate-400 hover:text-white px-2 py-1"
                  >
                    Limpiar ({selectedVerseNums.length})
                  </button>
                )}
              </>
            )}

            {selectedVerses.length > 0 && (
              <button
                type="button"
                onClick={projectSelectedVerses}
                className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
              >
                <Play className="w-3.5 h-3.5" />
                Proyectar {selectedVerses.length} versículo{selectedVerses.length > 1 ? 's' : ''}
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setNewVerseNum(chapterVerses.length > 0 ? chapterVerses[chapterVerses.length - 1].verse + 1 : 1);
                setShowAddVerse((v) => !v);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-1.5 text-xs font-medium text-cyan-300 hover:border-cyan-500/40"
            >
              <Plus className="w-3.5 h-3.5" />
              {showAddVerse ? 'Cerrar' : 'Agregar Versículo'}
            </button>
          </div>
        </div>

        {chapterNotice && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            {chapterNotice}
          </div>
        )}

        {showAddVerse && (
          <form
            onSubmit={handleAddVerse}
            className="rounded-lg border border-cyan-500/40 bg-[#070B12] p-3.5 space-y-2.5"
          >
            <div className="text-xs font-semibold text-cyan-300">
              Guardar o actualizar versículo en {activeBook?.name} {chapter} ({activeVersion?.code})
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="number"
                min={1}
                max={200}
                required
                value={newVerseNum}
                onChange={(e) => setNewVerseNum(Number(e.target.value))}
                placeholder="v."
                className="w-20 rounded-lg border border-[#1E2942] bg-[#0E1420] px-3 py-1.5 text-xs text-white font-mono-tabular"
              />
              <input
                type="text"
                required
                value={newVerseText}
                onChange={(e) => setNewVerseText(e.target.value)}
                placeholder="Texto completo del versículo..."
                className="flex-1 rounded-lg border border-[#1E2942] bg-[#0E1420] px-3 py-1.5 text-xs text-white"
              />
              <button
                type="submit"
                disabled={savingVerse}
                className="px-4 py-1.5 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400 disabled:opacity-50"
              >
                {savingVerse ? 'Guardando...' : 'Guardar'}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Side-by-Side Version Comparison Drawer */}
      {compareTarget && (
        <div className="rounded-xl border border-cyan-500/40 bg-[#0E1420] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Columns2 className="w-4 h-4 text-cyan-400" />
              <h3 className="text-sm font-bold text-white">
                Comparar versiones — {compareTarget.bookName} {compareTarget.chapter}:{compareTarget.verse}
              </h3>
              {loadingCompare && <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin" />}
            </div>
            <button
              type="button"
              onClick={() => setCompareTarget(null)}
              className="inline-flex items-center gap-1 rounded-md border border-[#1E2942] bg-[#070B12] px-2.5 py-1 text-xs text-slate-300 hover:text-white"
            >
              <X className="w-3.5 h-3.5" /> Cerrar
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {data.versions.map((ver) => {
              const targetBook = data.books.find(
                (b) => b.version_id === ver.id && b.book_order === compareTarget.bookOrder
              );
              const matchVerse = targetBook
                ? data.verses.find(
                    (item) =>
                      item.version_id === ver.id &&
                      item.book_id === targetBook.id &&
                      Number(item.chapter) === compareTarget.chapter &&
                      Number(item.verse) === compareTarget.verse
                  )
                : undefined;

              return (
                <div
                  key={ver.id}
                  className="rounded-lg border border-[#1E2942] bg-[#070B12] p-3 flex flex-col justify-between gap-2.5"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-xs font-bold text-cyan-300">
                        {ver.code} · {ver.name}
                      </span>
                    </div>
                    {matchVerse ? (
                      <p className="text-xs text-slate-100 leading-relaxed">{matchVerse.text}</p>
                    ) : (
                      <p className="text-xs text-slate-500 italic">
                        {loadingCompare ? 'Cargando texto...' : 'Versículo no disponible en esta versión.'}
                      </p>
                    )}
                  </div>
                  {matchVerse && (
                    <button
                      type="button"
                      onClick={() => projectSingleVerse(matchVerse, ver)}
                      className="self-end px-3 py-1 rounded-md bg-cyan-500 text-slate-950 text-[11px] font-semibold hover:bg-cyan-400"
                    >
                      Proyectar {ver.code}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Verses Grid / Empty State */}
      {loadingChapter && displayedVerses.length === 0 ? (
        <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-10 text-center space-y-2">
          <Loader2 className="w-6 h-6 text-cyan-400 animate-spin mx-auto" />
          <p className="text-sm text-slate-300">
            Cargando {activeBook?.name} capítulo {chapter} ({activeVersion?.code})...
          </p>
        </div>
      ) : displayedVerses.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#1E2942] bg-[#0E1420] p-8 text-center space-y-3">
          <p className="text-sm text-slate-300">
            {search.trim()
              ? `No se encontraron versículos en caché que coincidan con “${search}”.`
              : `No hay versículos disponibles todavía para ${activeBook?.name} capítulo ${chapter} (${activeVersion?.code}).`}
          </p>
          <p className="text-xs text-slate-400">
            {search.trim()
              ? 'Escribe una cita completa (por ejemplo “Juan 3:16” o “Salmos 23”) para ir directo al capítulo y cargarlo automáticamente.'
              : 'Puedes reintentar la descarga automática o agregar versículos manualmente.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {!search.trim() && versionId && bookId && (
              <button
                type="button"
                onClick={() => fetchChapter(versionId, bookId, chapter, true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-4 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Descargar {activeBook?.name} {chapter}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setNewVerseNum(1);
                setShowAddVerse(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
            >
              <Plus className="w-3.5 h-3.5" />
              Agregar versículo a {activeBook?.name} {chapter}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {displayedVerses.map((v) => {
            const book = booksById.get(v.book_id);
            const ver = versionsById.get(v.version_id) || activeVersion;
            const refLabel = `${book?.name || ''} ${v.chapter}:${v.verse} (${ver?.code || ''})`;
            const isChecked = !search.trim() && selectedVerseNums.includes(Number(v.verse));
            const isLive =
              lastProjectedVerse &&
              lastProjectedVerse.versionId === v.version_id &&
              lastProjectedVerse.bookOrder === book?.book_order &&
              lastProjectedVerse.chapter === Number(v.chapter) &&
              lastProjectedVerse.verse === Number(v.verse);
            const isEditing = editingVerseId === v.id;

            return (
              <div
                key={v.id}
                className={`rounded-xl border bg-[#0E1420] p-4 flex flex-col justify-between gap-3 transition-colors ${
                  isLive
                    ? 'border-cyan-500 bg-cyan-500/10'
                    : isChecked
                    ? 'border-cyan-400/70 bg-cyan-500/5'
                    : 'border-[#1E2942]'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {!search.trim() && (
                    <button
                      type="button"
                      onClick={() => toggleSelectVerse(Number(v.verse))}
                      className="mt-0.5 shrink-0 text-slate-400 hover:text-cyan-300"
                      title="Seleccionar para proyección múltiple"
                    >
                      {isChecked ? (
                        <CheckSquare className="w-4 h-4 text-cyan-400" />
                      ) : (
                        <Square className="w-4 h-4" />
                      )}
                    </button>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-cyan-300">{refLabel}</span>
                      {isLive && (
                        <span className="text-[10px] font-bold uppercase tracking-wide text-emerald-400">
                          En Vivo
                        </span>
                      )}
                    </div>

                    {isEditing ? (
                      <div className="mt-2 space-y-2">
                        <textarea
                          rows={3}
                          value={editingVerseText}
                          onChange={(e) => setEditingVerseText(e.target.value)}
                          className="w-full rounded-lg border border-cyan-500/50 bg-[#070B12] p-2.5 text-xs text-white leading-relaxed"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingVerseId(null);
                              setEditingVerseText('');
                            }}
                            className="px-2.5 py-1 rounded-md border border-[#1E2942] text-[11px] text-slate-300 hover:text-white"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            disabled={savingEdit || !editingVerseText.trim()}
                            onClick={() => handleSaveEditVerse(v.id)}
                            className="inline-flex items-center gap-1 px-3 py-1 rounded-md bg-cyan-500 text-slate-950 text-[11px] font-semibold hover:bg-cyan-400 disabled:opacity-50"
                          >
                            <Check className="w-3 h-3" />
                            {savingEdit ? 'Guardando...' : 'Guardar'}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <p className="mt-1.5 text-sm text-slate-100 leading-relaxed">
                        {search.trim()
                          ? splitBibleHighlightSegments(v.text, search).map((seg, idx) =>
                              seg.highlighted ? (
                                <mark
                                  key={idx}
                                  className="rounded bg-amber-400/25 px-0.5 text-amber-200 font-semibold"
                                >
                                  {seg.text}
                                </mark>
                              ) : (
                                <React.Fragment key={idx}>{seg.text}</React.Fragment>
                              )
                            )
                          : v.text}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#1D273B]">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleOpenCompare(v)}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-slate-400 hover:text-cyan-300 hover:bg-[#151D2E]"
                      title="Comparar en RVR1960, NVI, DHH y NTV"
                    >
                      <Columns2 className="w-3.5 h-3.5" />
                      Comparar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingVerseId(v.id);
                        setEditingVerseText(v.text);
                        setConfirmDeleteId(null);
                      }}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-slate-400 hover:text-white hover:bg-[#151D2E]"
                      title="Editar texto del versículo"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                    {confirmDeleteId === v.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleDeleteVerse(v.id)}
                          className="rounded-md bg-rose-500/20 border border-rose-500/40 px-2 py-0.5 text-[10px] font-semibold text-rose-300 hover:bg-rose-500/30"
                        >
                          Confirmar
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="rounded-md px-1.5 py-0.5 text-[10px] text-slate-400 hover:text-white"
                        >
                          No
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(v.id)}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-slate-400 hover:text-rose-400 hover:bg-[#151D2E]"
                        title="Eliminar versículo"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {search.trim() && book && (
                      <button
                        type="button"
                        onClick={() => {
                          setBookId(book.id);
                          setChapter(Number(v.chapter));
                          setSelectedVerseNums([Number(v.verse)]);
                          setVerseFilter('all');
                          setSearch('');
                        }}
                        className="rounded-md px-2 py-1 text-[11px] text-cyan-300 hover:bg-cyan-500/10"
                      >
                        Abrir capítulo
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => projectSingleVerse(v)}
                    className="px-4 py-1.5 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400"
                  >
                    Proyectar Versículo
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

// ---------------- PRESENTATIONS MODULE ----------------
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
    load();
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
      backgroundUrl:
        renderMode === 'image_slide'
          ? sl.slide_image_url
          : sl.background_url || '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__1__e4f6adaf.jfif',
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
    load();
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
    load();
  };

  if (studioPresentation) {
    return (
      <SlideStudio
        presentation={studioPresentation}
        onBack={() => {
          setStudioPresentationId(null);
          load();
        }}
        onSaved={(updated) => {
          setPresentations((prev) =>
            prev.map((p) => (p.id === updated.id ? { ...p, ...updated } : p))
          );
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
                    <img
                      src={resolveAssetUrl(firstSlide.slide_image_url)}
                      alt={p.title}
                      referrerPolicy="no-referrer"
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
                  <div
                    key={sl.id || idx}
                    className="rounded-lg border border-[#1E2942] bg-[#070B12] overflow-hidden"
                  >
                    <div
                      onClick={() => setStudioPresentationId(selected.id)}
                      className="relative aspect-video bg-black cursor-pointer overflow-hidden"
                      title="Clic para abrir en el Estudio 16:9"
                    >
                      {isImageSlide ? (
                        <img
                          src={resolveAssetUrl(sl.slide_image_url)}
                          alt={sl.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-contain bg-black"
                        />
                      ) : canvasData ? (
                        <SlideCanvasRenderer canvas={canvasData} className="pointer-events-none" />
                      ) : (
                        <div className="relative w-full h-full flex items-center justify-center p-4 text-center">
                          {sl.background_url && (
                            <img
                              src={resolveAssetUrl(sl.background_url)}
                              alt={sl.title}
                              referrerPolicy="no-referrer"
                              className="absolute inset-0 w-full h-full object-cover opacity-55"
                            />
                          )}
                          <div className="relative z-10">
                            <div className="text-xs font-semibold text-cyan-300">{sl.title}</div>
                            <p className="text-sm font-bold text-white whitespace-pre-line mt-1">
                              {sl.body}
                            </p>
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

// ---------------- IMAGES & VIDEOS GALLERY MODULE ----------------
export const MediaGalleryModule: React.FC<{
  mediaType: 'image' | 'video';
  onProject: (patch: Record<string, unknown>) => void;
}> = ({ mediaType, onProject }) => {
  const [items, setItems] = useState<any[]>([]);
  const [uploading, setUploading] = useState(false);
  const [mediaError, setMediaError] = useState('');
  const [showUrlForm, setShowUrlForm] = useState(false);
  const [urlTitle, setUrlTitle] = useState('');
  const [urlValue, setUrlValue] = useState('');
  const [savingUrl, setSavingUrl] = useState(false);
  const cloudMode = isCloudModeEnabled();

  const load = async () => {
    try {
      const res = await apiFetch(`/api/media?type=${mediaType}`);
      setItems(res);
      saveOfflineSnapshot(`media_${mediaType}`, res);
    } catch {
      const cached = await loadOfflineSnapshot(`media_${mediaType}`);
      if (cached) setItems(cached);
    }
  };

  useEffect(() => {
    load();
  }, [mediaType]);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setMediaError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('title', file.name.replace(/\.[^.]+$/, ''));
      fd.append('category', mediaType);
      await apiFetch('/api/media/upload', { method: 'POST', body: fd });
      await load();
    } catch (err: any) {
      setMediaError(err?.message || 'No se pudo subir el archivo.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleSaveUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlValue.trim()) return;
    setSavingUrl(true);
    setMediaError('');
    try {
      await apiFetch('/api/media/url', {
        method: 'POST',
        body: JSON.stringify({
          title: urlTitle.trim() || (mediaType === 'image' ? 'Imagen en la nube' : 'Video en la nube'),
          url: urlValue.trim(),
          media_type: mediaType,
          category: mediaType,
        }),
      });
      setUrlTitle('');
      setUrlValue('');
      setShowUrlForm(false);
      await load();
    } catch (err: any) {
      setMediaError(err?.message || 'No se pudo guardar el enlace.');
    } finally {
      setSavingUrl(false);
    }
  };

  return (
    <div className="space-y-3">
      {mediaError && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-200 flex items-center justify-between gap-2">
          <span>{mediaError}</span>
          <button type="button" onClick={() => setMediaError('')} className="text-red-300 hover:text-white">
            Cerrar
          </button>
        </div>
      )}
      <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {mediaType === 'image' ? (
              <ImageIcon className="w-5 h-5 text-cyan-400" />
            ) : (
              <Video className="w-5 h-5 text-cyan-400" />
            )}
            <div>
              <h2 className="font-display text-base font-bold text-white">
                {mediaType === 'image' ? 'Biblioteca de Imágenes y Fondos' : 'Biblioteca de Videos'}
              </h2>
              <p className="text-xs text-slate-400">
                {cloudMode
                  ? 'Almacenamiento en la nube (Firebase) · Disponible en cualquier navegador y equipo.'
                  : 'Almacenamiento local seguro · Disponible sin conexión para proyección inmediata.'}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowUrlForm((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E2942] bg-[#151D2E] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-cyan-500/40"
            >
              <Plus className="w-3.5 h-3.5 text-cyan-400" />
              Agregar por URL
            </button>
            <label className="inline-flex items-center gap-2 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 cursor-pointer">
              <Upload className="w-4 h-4" />
              {uploading ? 'Subiendo...' : mediaType === 'image' ? 'Subir Imagen' : 'Subir Video (MP4/WebM)'}
              <input
                type="file"
                accept={mediaType === 'image' ? 'image/*' : 'video/*'}
                className="hidden"
                onChange={handleUpload}
              />
            </label>
          </div>
        </div>

        {showUrlForm && (
          <form onSubmit={handleSaveUrl} className="pt-3 border-t border-[#1E2942] grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
            <input
              type="text"
              value={urlTitle}
              onChange={(e) => setUrlTitle(e.target.value)}
              placeholder={mediaType === 'image' ? 'Título de la imagen...' : 'Título del video...'}
              className="md:col-span-4 rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
            />
            <input
              type="url"
              required
              value={urlValue}
              onChange={(e) => setUrlValue(e.target.value)}
              placeholder={
                mediaType === 'image'
                  ? 'https://... (URL directa PNG/JPG/WebP)'
                  : 'https://... (URL directa MP4/WebM para videos > 480 KB)'
              }
              className="md:col-span-6 rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
            />
            <div className="md:col-span-2 flex gap-1.5">
              <button
                type="submit"
                disabled={savingUrl}
                className="flex-1 rounded-lg bg-cyan-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-60"
              >
                {savingUrl ? 'Guardando...' : 'Guardar'}
              </button>
              <button
                type="button"
                onClick={() => setShowUrlForm(false)}
                className="rounded-lg border border-[#1E2942] px-2.5 py-2 text-xs text-slate-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </form>
        )}
      </div>

      {items.length === 0 ? (
        <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-10 text-center space-y-2">
          <p className="text-sm text-slate-300">
            No hay {mediaType === 'image' ? 'imágenes' : 'videos'} cargados en esta categoría aún.
          </p>
          <p className="text-xs text-slate-400">
            Sube un archivo local o impórtalo desde el módulo de Google Drive.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {items.map((item) => (
            <div key={item.id} className="rounded-xl border border-[#1E2942] bg-[#0E1420] overflow-hidden flex flex-col">
              <div className="aspect-video bg-black relative">
                {mediaType === 'image' ? (
                  <img
                    src={resolveAssetUrl(item.url)}
                    alt={item.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <video src={resolveAssetUrl(item.url)} className="w-full h-full object-cover" muted />
                )}
              </div>
              <div className="p-3.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white truncate">{item.title}</div>
                  <div className="text-xs text-slate-400">
                    {item.source_type === 'drive' ? 'Google Drive' : 'Local'} ·{' '}
                    {item.category === 'image' ? 'Imagen' : item.category === 'video' ? 'Video' : item.category}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() =>
                      onProject(
                        mediaType === 'image'
                          ? {
                              mode: 'live',
                              itemType: 'image',
                              itemId: item.id,
                              title: item.title,
                              content: '',
                              chords: '',
                              reference: '',
                              sectionLabel: 'Imagen',
                              backgroundUrl: item.url,
                              mediaUrl: item.url,
                              youtubeId: '',
                              mediaType: 'image',
                            }
                          : {
                              mode: 'live',
                              itemType: 'video',
                              itemId: item.id,
                              title: item.title,
                              content: '',
                              chords: '',
                              reference: '',
                              sectionLabel: 'Video',
                              backgroundUrl: '',
                              mediaUrl: item.url,
                              youtubeId: '',
                              mediaType: 'video',
                              videoPlaying: true,
                              videoMuted: false,
                              videoPositionSec: 0,
                              videoDurationSec: 0,
                              videoAutoplayMuted: false,
                              videoCommand: { seq: Date.now(), action: 'restart', timeSec: 0 },
                            }
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400"
                  >
                    Proyectar
                  </button>
                  <button
                    onClick={async () => {
                      setMediaError('');
                      try {
                        await apiFetch(`/api/media/${item.id}`, { method: 'DELETE' });
                        await load();
                      } catch (err: any) {
                        setMediaError(err?.message || 'No se pudo eliminar el archivo.');
                      }
                    }}
                    className="p-1.5 rounded-lg border border-[#1E2942] text-slate-400 hover:text-red-300"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

// ---------------- YOUTUBE MODULE ----------------
export const YouTubeModule: React.FC<{
  onProject: (patch: Record<string, unknown>) => void;
}> = ({ onProject }) => {
  const [items, setItems] = useState<any[]>([]);
  const [inputMode, setInputMode] = useState<'url' | 'search'>('url');
  const [urlInput, setUrlInput] = useState('');
  const [titleInput, setTitleInput] = useState('');
  const [error, setError] = useState('');

  const load = () => {
    apiFetch('/api/media?type=youtube').then(setItems).catch(() => {});
  };

  useEffect(() => {
    load();
  }, []);

  const extractYoutubeId = (raw: string): string | null => {
    const trimmed = raw.trim();
    const match = trimmed.match(/(?:[?&]v=|youtu\.be\/|embed\/|shorts\/|live\/)([a-zA-Z0-9_-]{6,20})/);
    if (match) return match[1];
    if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
    return null;
  };

  const addVideo = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const ytId = extractYoutubeId(urlInput);
    if (!ytId) {
      setError('Ingresa un enlace o ID válido de YouTube.');
      return;
    }
    try {
      await apiFetch('/api/media/youtube', {
        method: 'POST',
        body: JSON.stringify({ title: titleInput.trim() || `YouTube · ${ytId}`, youtubeId: ytId }),
      });
      setUrlInput('');
      setTitleInput('');
      load();
    } catch (err: any) {
      setError(err?.message || 'No se pudo agregar el video de YouTube.');
    }
  };

  const addFromSearch = async (res: YouTubeSearchResult) => {
    await apiFetch('/api/media/youtube', {
      method: 'POST',
      body: JSON.stringify({
        title: res.title || `YouTube · ${res.videoId}`,
        url: res.url,
        youtubeId: res.videoId,
      }),
    });
    load();
  };

  const useSearchInForm = (res: YouTubeSearchResult) => {
    setTitleInput(res.title);
    setUrlInput(res.url);
    setInputMode('url');
    setError('');
  };

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Youtube className="w-5 h-5 text-red-400" />
            <h2 className="font-display text-base font-bold text-white">Integración YouTube Embebido</h2>
          </div>
          <div className="inline-flex rounded-lg border border-[#1E2942] bg-[#070B12] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setInputMode('url');
                setError('');
              }}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                inputMode === 'url' ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-300 hover:text-white'
              }`}
            >
              Pegar URL o ID
            </button>
            <button
              type="button"
              onClick={() => {
                setInputMode('search');
                setError('');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium transition-colors ${
                inputMode === 'search' ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
              Buscar en YouTube
            </button>
          </div>
        </div>
        {error && <p className="text-xs text-red-300">{error}</p>}
        {inputMode === 'url' ? (
          <form onSubmit={addVideo} className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <input
              type="text"
              value={titleInput}
              onChange={(e) => setTitleInput(e.target.value)}
              placeholder="Título descriptivo (ej. Anuncio Campamento)"
              className="md:col-span-4 rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
            />
            <input
              type="text"
              required
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="URL de YouTube (https://www.youtube.com/watch?v=...)"
              className="md:col-span-6 rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
            />
            <button
              type="submit"
              className="md:col-span-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400 py-2"
            >
              Agregar
            </button>
          </form>
        ) : (
          <YouTubeSearchPanel onAddDirect={addFromSearch} onUseInForm={useSearchInForm} />
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {items.map((yt) => (
          <div key={yt.id} className="rounded-xl border border-[#1E2942] bg-[#0E1420] overflow-hidden">
            <div className="aspect-video bg-black">
              <iframe
                className="w-full h-full"
                src={`https://www.youtube.com/embed/${encodeURIComponent(yt.youtube_id)}?rel=0`}
                title={yt.title}
                referrerPolicy="strict-origin-when-cross-origin"
                allow="encrypted-media; fullscreen"
              />
            </div>
            <div className="p-3 flex items-center justify-between gap-2.5">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-white truncate">{yt.title}</div>
                <div className="text-xs text-slate-400 font-mono-tabular">ID: {yt.youtube_id}</div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={() =>
                    onProject({
                      mode: 'live',
                      itemType: 'youtube',
                      itemId: yt.id,
                      title: yt.title,
                      content: '',
                      reference: '',
                      sectionLabel: 'YouTube',
                      backgroundUrl: '',
                      mediaUrl: yt.url || '',
                      youtubeId: yt.youtube_id,
                      mediaType: 'youtube',
                      videoPlaying: true,
                      videoMuted: false,
                      videoPositionSec: 0,
                      videoDurationSec: 0,
                      videoAutoplayMuted: false,
                      videoCommand: { seq: Date.now(), action: 'restart', timeSec: 0 },
                    })
                  }
                  className="px-3.5 py-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400 shrink-0"
                >
                  Proyectar en Vivo
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setError('');
                    try {
                      await apiFetch(`/api/media/${yt.id}`, { method: 'DELETE' });
                      load();
                    } catch (err: any) {
                      setError(err?.message || 'No se pudo eliminar el video de YouTube.');
                    }
                  }}
                  title="Eliminar video de YouTube"
                  className="p-2 rounded-lg border border-[#1E2942] text-slate-400 hover:text-red-300"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

// ---------------- GOOGLE DRIVE MODULE ----------------
export const GoogleDriveModule: React.FC = () => {
  const [driveUser, setDriveUser] = useState<string | null>(null);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [files, setFiles] = useState<DriveFileItem[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<DriveFileItem | null>(null);

  useEffect(() => {
    const unsub = initDriveAuth(
      (user) => {
        setDriveUser(user.email || user.displayName || 'Google Drive');
        setNeedsAuth(false);
      },
      () => {
        setNeedsAuth(true);
      }
    );
    return () => unsub();
  }, []);

  const loadFiles = async (q = search) => {
    setLoading(true);
    setStatusMsg('');
    try {
      const list = await listDriveFiles(q);
      setFiles(list);
    } catch (err: any) {
      setStatusMsg(err.message || 'Error consultando Google Drive.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    setStatusMsg('');
    try {
      const res = await googleDriveSignIn();
      setDriveUser(res.user.email || res.user.displayName || 'Conectado');
      setNeedsAuth(false);
      await apiFetch('/api/drive/connections', {
        method: 'POST',
        body: JSON.stringify({ accountEmail: res.user.email || 'google-user' }),
      }).catch(() => {});
      await loadFiles('');
    } catch (err: any) {
      setStatusMsg(err.message || 'Inicio de sesión cancelado.');
    }
  };

  const importToLocal = async (file: DriveFileItem) => {
    const token = getDriveAccessToken();
    if (!token) {
      setNeedsAuth(true);
      return;
    }
    setStatusMsg(`Descargando "${file.name}" al almacenamiento local...`);
    try {
      await apiFetch('/api/drive/cache', {
        method: 'POST',
        headers: { 'x-drive-token': token },
        body: JSON.stringify({
          fileId: file.id,
          name: file.name,
          mimeType: file.mimeType,
        }),
      });
      setStatusMsg(`"${file.name}" descargado y listo para usar sin conexión.`);
    } catch (err: any) {
      setStatusMsg(err.message || 'Error al importar archivo.');
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteDriveFile(deleteTarget.id);
      setFiles((prev) => prev.filter((f) => f.id !== deleteTarget.id));
      setStatusMsg(`"${deleteTarget.name}" eliminado de Google Drive.`);
    } catch (err: any) {
      setStatusMsg(err.message);
    } finally {
      setDeleteTarget(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <FolderSync className="w-5 h-5 text-cyan-400" />
          <div>
            <h2 className="font-display text-base font-bold text-white">Google Drive — Sincronización de Medios</h2>
            <p className="text-xs text-slate-400">
              {driveUser && !needsAuth
                ? `Conectado como ${driveUser} · Importa imágenes, audios y videos al servidor local para operar sin conexión.`
                : 'Conecta tu cuenta de Google Drive para explorar e importar archivos multimedia de Casa de Campeones.'}
            </p>
          </div>
        </div>

        {needsAuth ? (
          <button onClick={handleGoogleLogin} className="gsi-material-button">
            <div className="gsi-material-button-content-wrapper">
              <div className="gsi-material-button-icon">
                <svg viewBox="0 0 48 48" className="block w-full h-full">
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                </svg>
              </div>
              <span className="gsi-material-button-contents">Iniciar sesión con Google</span>
            </div>
          </button>
        ) : (
          <button
            onClick={async () => {
              await googleDriveSignOut();
              setDriveUser(null);
              setNeedsAuth(true);
              setFiles([]);
            }}
            className="px-3.5 py-2 rounded-lg border border-[#1E2942] bg-[#151D2E] text-xs text-slate-200 hover:border-red-500/40"
          >
            Desconectar Drive
          </button>
        )}
      </div>

      {!isGoogleDriveConfigured() && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200 leading-relaxed">
          Google Drive no está configurado en este entorno. Define las variables{' '}
          <span className="font-mono-tabular">VITE_FIREBASE_API_KEY</span>,{' '}
          <span className="font-mono-tabular">VITE_FIREBASE_AUTH_DOMAIN</span>,{' '}
          <span className="font-mono-tabular">VITE_FIREBASE_PROJECT_ID</span> y{' '}
          <span className="font-mono-tabular">VITE_FIREBASE_APP_ID</span> en Vercel o en{' '}
          <span className="font-mono-tabular">firebase-applet-config.json</span>.
        </div>
      )}

      {statusMsg && (
        <div className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-4 py-2.5 text-xs text-cyan-200">
          {statusMsg}
        </div>
      )}

      {!needsAuth && (
        <div className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              loadFiles(search);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar en Google Drive..."
              className="flex-1 rounded-lg border border-[#1E2942] bg-[#0E1420] px-3.5 py-2 text-xs text-white"
            />
            <button
              type="submit"
              disabled={loading}
              className="px-4 py-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400"
            >
              {loading ? 'Buscando...' : 'Buscar / Actualizar'}
            </button>
          </form>

          <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] overflow-hidden">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#1E2942] text-slate-400">
                <tr>
                  <th className="py-3 px-4 font-medium">Archivo</th>
                  <th className="py-3 px-4 font-medium">Tipo</th>
                  <th className="py-3 px-4 font-medium text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1E2942]">
                {files.map((f) => {
                  const isMedia =
                    f.mimeType.startsWith('image/') ||
                    f.mimeType.startsWith('audio/') ||
                    f.mimeType.startsWith('video/');
                  return (
                    <tr key={f.id} className="hover:bg-[#151D2E]/50">
                      <td className="py-2.5 px-4 font-medium text-slate-100">{f.name}</td>
                      <td className="py-2.5 px-4 text-slate-400">{f.mimeType}</td>
                      <td className="py-2.5 px-4 text-right space-x-2">
                        {isMedia && (
                          <button
                            onClick={() => importToLocal(f)}
                            className="inline-flex items-center gap-1 rounded bg-cyan-500/15 border border-cyan-500/40 px-2.5 py-1 text-cyan-200 hover:bg-cyan-500/25"
                          >
                            <CloudDownload className="w-3.5 h-3.5" />
                            Guardar Sin Conexión
                          </button>
                        )}
                        {f.webViewLink && (
                          <a
                            href={f.webViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-[#1E2942] px-2.5 py-1 text-slate-300 hover:text-white"
                          >
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                        <button
                          onClick={() => setDeleteTarget(f)}
                          className="inline-flex items-center rounded border border-red-500/30 p-1 text-red-300 hover:bg-red-500/15"
                          title="Eliminar de Google Drive"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {files.length === 0 && (
                  <tr>
                    <td colSpan={3} className="py-8 text-center text-slate-400">
                      Haz clic en "Buscar / Actualizar" para listar tus archivos de Google Drive.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Explicit Confirmation Modal for Destructive Drive Operations */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-md rounded-xl border border-red-500/40 bg-[#0E1420] p-4 space-y-3">
            <h3 className="font-display text-lg font-bold text-white">Confirmar eliminación en Google Drive</h3>
            <p className="text-sm text-slate-300">
              ¿Estás seguro de que deseas eliminar permanentemente el archivo{' '}
              <strong className="text-white">{deleteTarget.name}</strong> de tu cuenta de Google Drive?
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-lg border border-[#1E2942] text-xs font-medium text-slate-200 hover:bg-[#151D2E]"
              >
                Cancelar
              </button>
              <button
                onClick={confirmDelete}
                className="px-4 py-2 rounded-lg bg-red-600 text-xs font-semibold text-white hover:bg-red-500"
              >
                Confirmar y Eliminar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
