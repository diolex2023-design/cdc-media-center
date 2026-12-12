import React, { useEffect, useMemo, useState } from 'react';
import {
  AlignLeft,
  Image as ImageIcon,
  LayoutGrid,
  Play,
  Plus,
  Search,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  DEFAULT_SANCTUARY_BACKDROP_URL,
  SANCTUARY_BACKDROP_PRESETS,
  isVideoAssetUrl,
} from '../../../../shared/mediaSanitizers';
import type { LyricsSplitMode } from '../../../../shared/types';
import { apiFetch, loadOfflineSnapshot, resolveAssetUrl, saveOfflineSnapshot } from '../../../services/api';
import { ResolvedMediaBackdrop } from '../../MediaUploadFeedback';
import { chunkSongSections, plainTextToSections, sectionsToPlainText } from '../../../utils/songLyrics';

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
  const [bgFilter, setBgFilter] = useState<'all' | 'image' | 'video'>('all');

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
    void load();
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
      background_url: DEFAULT_SANCTUARY_BACKDROP_URL,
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
    await load();
  };

  const allBackgroundOptions = useMemo(() => {
    const custom = (mediaItems || [])
      .filter((m) => m.media_type === 'image' || m.media_type === 'video')
      .map((m) => ({
        id: m.id,
        title: m.title || m.name || 'Archivo multimedia',
        url: m.url,
        type: (m.media_type === 'video' || isVideoAssetUrl(m.url) ? 'video' : 'image') as 'image' | 'video',
      }));
    const presets = SANCTUARY_BACKDROP_PRESETS.map((b) => ({
      id: b.id,
      title: b.title,
      url: b.url,
      type: 'image' as const,
    }));
    const seen = new Set<string>();
    return [...custom, ...presets].filter((item) => {
      if (!item.url || seen.has(item.url)) return false;
      seen.add(item.url);
      return true;
    });
  }, [mediaItems]);

  const filteredBackgroundOptions = useMemo(() => {
    if (bgFilter === 'all') return allBackgroundOptions;
    return allBackgroundOptions.filter((item) => item.type === bgFilter);
  }, [allBackgroundOptions, bgFilter]);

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
                    <ResolvedMediaBackdrop
                      src={resolveAssetUrl(editing.background_url || DEFAULT_SANCTUARY_BACKDROP_URL)}
                      mediaType={isVideoAssetUrl(editing.background_url) ? 'video' : 'image'}
                      alt="Fondo"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="flex-1 min-w-0">
                    <input
                      type="text"
                      value={editing.background_url || ''}
                      onChange={(e) => setEditing({ ...editing, background_url: e.target.value })}
                      placeholder="URL o ruta del fondo..."
                      className="w-full rounded-lg border border-[#1E2942] bg-[#0E1420] px-2.5 py-1.5 text-xs text-white truncate"
                    />
                    <div className="text-[10px] text-slate-400 mt-1">
                      Soporta todas las imágenes y videos en bucle sin audio.
                    </div>
                  </div>
                </div>

                {showBgPicker && (
                  <div className="mt-3 space-y-2 border-t border-[#1E2942] pt-3 max-h-56 overflow-y-auto pr-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-400">
                        Biblioteca y Prediseñados ({filteredBackgroundOptions.length})
                      </span>
                      <div className="inline-flex rounded-md border border-[#1E2942] bg-[#0E1420] p-0.5 text-[10px]">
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
                            onClick={() => setBgFilter(f)}
                            className={`px-2 py-0.5 rounded font-medium ${
                              bgFilter === f ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {filteredBackgroundOptions.map((bg) => (
                        <button
                          type="button"
                          key={bg.id || bg.url}
                          onClick={() => {
                            setEditing({ ...editing, background_url: bg.url });
                            setShowBgPicker(false);
                          }}
                          className={`aspect-video rounded-md overflow-hidden border relative group transition-all ${
                            editing.background_url === bg.url
                              ? 'border-cyan-500 ring-1 ring-cyan-500'
                              : 'border-[#1E2942] hover:border-cyan-400'
                          }`}
                          title={bg.title}
                        >
                          <ResolvedMediaBackdrop
                            src={resolveAssetUrl(bg.url)}
                            assetId={bg.id}
                            mediaType={bg.type}
                            alt={bg.title}
                            className="w-full h-full object-cover"
                          />
                          <div className="absolute inset-x-0 bottom-0 bg-black/70 px-1 py-0.5 text-[9px] text-white truncate">
                            {bg.title}
                          </div>
                          {bg.type === 'video' && (
                            <div className="absolute top-1 right-1 bg-black/75 rounded px-1 text-[8px] text-cyan-300">
                              Video
                            </div>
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
                  Separa cada diapositiva con una línea en blanco. Opcionalmente usa{' '}
                  <code className="text-cyan-300">[Verso 1]</code> o <code className="text-cyan-300">[Coro]</code> en la primera línea de cada bloque.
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
                    await load();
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
              const songBg = selected.background_url || DEFAULT_SANCTUARY_BACKDROP_URL;
              const songBgType = isVideoAssetUrl(songBg) ? 'video' : 'image';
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
                            backgroundUrl: songBg,
                            backgroundMediaType: songBgType,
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
                      <div className="relative aspect-video bg-black flex flex-col items-center justify-center p-4 text-center overflow-hidden">
                        <ResolvedMediaBackdrop
                          src={resolveAssetUrl(songBg)}
                          mediaType={songBgType}
                          alt={sec.label}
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
                              backgroundUrl: songBg,
                              backgroundMediaType: songBgType,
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
