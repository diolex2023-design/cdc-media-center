import React, { useState } from 'react';
import { AlignLeft, Check, LayoutGrid, Plus, Search, Trash2, Upload } from 'lucide-react';
import { DEFAULT_SANCTUARY_BACKDROP_URL, PRESENTATION_SANCTUARY_BACKDROP_URL } from '../../shared/mediaSanitizers';
import { apiFetch, resolveAssetUrl, uploadMediaWithProgress } from '../services/api';
import type { MediaTransferProgress } from '../services/mediaOfflineCache';
import { EditableSongSection, plainTextToSections, sectionsToPlainText } from '../utils/songLyrics';
import { BibleData, BibleResourcePicker } from './BibleResourcePicker';
import {
  FirebaseStorageGuidePanel,
  LocalLargeMediaNoticePanel,
  MediaUploadProgressBar,
  ResolvedMediaImg,
  ResolvedMediaVideo,
} from './MediaUploadFeedback';
import { YouTubeSearchPanel } from './YouTubeSearchPanel';
import type { YouTubeSearchResult } from '../../shared/types';

export type ResourceTabId = 'songs' | 'bibles' | 'presentations' | 'images' | 'videos' | 'announcements' | 'youtube';

interface EventResourcePickerProps {
  songs: any[];
  presentations: any[];
  media: any[];
  bibles: BibleData;
  onAddResource: (
    itemType: string,
    referenceId: string,
    title: string,
    subtitle: string,
    payload?: Record<string, unknown>
  ) => Promise<void> | void;
  onProjectBibleItem?: (patch: Record<string, unknown>) => void;
  onRefreshLibrary: () => Promise<void> | void;
  accent?: 'amber' | 'cyan';
}

function extractYoutubeId(raw: string): string | null {
  const trimmed = raw.trim();
  const match = trimmed.match(/(?:[?&]v=|youtu\.be\/|embed\/|shorts\/|live\/)([a-zA-Z0-9_-]{6,20})/);
  if (match) return match[1];
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  return null;
}

export const EventResourcePicker: React.FC<EventResourcePickerProps> = ({
  songs,
  presentations,
  media,
  bibles,
  onAddResource,
  onProjectBibleItem,
  onRefreshLibrary,
  accent = 'amber',
}) => {
  const [resourceTab, setResourceTab] = useState<ResourceTabId>('songs');
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<MediaTransferProgress | null>(null);
  const [uploadFileName, setUploadFileName] = useState('');
  const [storageGuideRequired, setStorageGuideRequired] = useState(false);
  const [localOnlyNotice, setLocalOnlyNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [createdBanner, setCreatedBanner] = useState('');

  // Quick-create Song state
  const [songTitle, setSongTitle] = useState('');
  const [songAuthor, setSongAuthor] = useState('');
  const [songKey, setSongKey] = useState('G');
  const [songInputMode, setSongInputMode] = useState<'text' | 'slides'>('text');
  const [songLyrics, setSongLyrics] = useState('');
  const [songSections, setSongSections] = useState<EditableSongSection[]>([
    { section_type: 'verso', label: 'Verso 1', lyrics: '', chords: '' },
    { section_type: 'coro', label: 'Coro', lyrics: '', chords: '' },
  ]);

  // Quick-create Presentation state
  const [presTitle, setPresTitle] = useState('');
  const [presSlidesText, setPresSlidesText] = useState('');

  // Quick-create YouTube state
  const [ytInputMode, setYtInputMode] = useState<'url' | 'search'>('url');
  const [ytTitle, setYtTitle] = useState('');
  const [ytUrl, setYtUrl] = useState('');

  const notifyCreated = (label: string) => {
    setCreatedBanner(label);
    setTimeout(() => setCreatedBanner(''), 2800);
  };

  const handleTabChange = (tab: ResourceTabId) => {
    setResourceTab(tab);
    setShowCreateForm(false);
    setErrorMsg('');
  };

  const switchSongInputMode = (target: 'text' | 'slides') => {
    if (target === songInputMode) return;
    if (target === 'slides') {
      setSongSections(plainTextToSections(songLyrics, songSections));
    } else {
      setSongLyrics(sectionsToPlainText(songSections));
    }
    setSongInputMode(target);
  };

  const handleCreateSong = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!songTitle.trim()) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const sections =
        songInputMode === 'text' ? plainTextToSections(songLyrics, songSections) : songSections;

      const res = await apiFetch('/api/songs', {
        method: 'POST',
        body: JSON.stringify({
          title: songTitle.trim(),
          author: songAuthor.trim(),
          musical_key: songKey.trim() || 'G',
          bpm: 72,
          category: 'Adoración',
          background_url: DEFAULT_SANCTUARY_BACKDROP_URL,
          sections,
        }),
      });
      await onRefreshLibrary();
      await onAddResource('song', res.id, songTitle.trim(), `Canción · Tonalidad ${songKey.trim() || 'G'}`);
      notifyCreated(`Canción "${songTitle.trim()}" creada y agregada al guion`);
      setSongTitle('');
      setSongAuthor('');
      setSongLyrics('');
      setSongSections([
        { section_type: 'verso', label: 'Verso 1', lyrics: '', chords: '' },
        { section_type: 'coro', label: 'Coro', lyrics: '', chords: '' },
      ]);
      setShowCreateForm(false);
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo crear la canción.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePresentation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!presTitle.trim()) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const rawSlides = presSlidesText
        .split(/\n---\n|\n\s*\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const slides = (rawSlides.length > 0 ? rawSlides : [presTitle.trim()]).map((body, idx) => ({
        title: rawSlides.length > 1 ? `Diapositiva ${idx + 1}` : presTitle.trim(),
        body,
        notes: '',
        background_url: PRESENTATION_SANCTUARY_BACKDROP_URL,
        layout_type: 'center',
      }));

      const res = await apiFetch('/api/presentations', {
        method: 'POST',
        body: JSON.stringify({
          title: presTitle.trim(),
          description: 'Creada en vivo para proyección',
          aspect_ratio: '16:9',
          slides,
        }),
      });
      await onRefreshLibrary();
      await onAddResource(
        'presentation',
        res.id,
        presTitle.trim(),
        `Presentación · ${slides.length} diapositivas`
      );
      notifyCreated(`Presentación "${presTitle.trim()}" creada y agregada al guion`);
      setPresTitle('');
      setPresSlidesText('');
      setShowCreateForm(false);
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo crear la presentación.');
    } finally {
      setBusy(false);
    }
  };

  const handleUploadMedia = async (
    e: React.ChangeEvent<HTMLInputElement>,
    mediaType: 'image' | 'video' | 'announcement'
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setErrorMsg('');
    setLocalOnlyNotice('');
    setStorageGuideRequired(false);
    setUploadFileName(file.name);
    setUploadProgress({ percent: 2, loadedBytes: 0, totalBytes: file.size, phase: 'preparing' });
    try {
      const fd = new FormData();
      const cleanTitle = file.name.replace(/\.[^.]+$/, '');
      fd.append('title', cleanTitle);
      fd.append('category', mediaType);
      fd.append('file', file);
      const res = await uploadMediaWithProgress(fd, (p) => setUploadProgress(p));
      if (res?.cloud_fallback_mode === 'local_only') {
        setLocalOnlyNotice(
          `«${res.title || cleanTitle}» supera 50 MB y se guardó en este navegador (listo para proyectar aquí sin activar Firebase Storage).`
        );
      }
      await onRefreshLibrary();
      const actualKind: 'image' | 'video' =
        res?.media_type === 'video' || file.type.startsWith('video/') ? 'video' : 'image';
      if (mediaType === 'announcement') {
        await onAddResource(
          'announcement',
          String(res.id || ''),
          res.title || cleanTitle,
          actualKind === 'video' ? 'Anuncio · Video' : 'Anuncio · Imagen',
          { category: 'announcement', media_type: actualKind, url: res.url || '' }
        );
        notifyCreated(`Anuncio "${res.title || cleanTitle}" subido y agregado a la lista`);
      } else {
        await onAddResource(
          mediaType,
          String(res.id || ''),
          res.title || cleanTitle,
          mediaType === 'image' ? 'Imagen' : 'Video'
        );
        notifyCreated(`${mediaType === 'image' ? 'Imagen' : 'Video'} "${res.title || cleanTitle}" subido y agregado a la lista`);
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo subir el archivo.');
      setStorageGuideRequired(Boolean(err?.storageSetupRequired));
    } finally {
      setBusy(false);
      setUploadProgress(null);
      setUploadFileName('');
      e.target.value = '';
    }
  };

  const handleCreateYoutube = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const ytId = extractYoutubeId(ytUrl);
    if (!ytId) {
      setErrorMsg('Ingresa un enlace o ID válido de YouTube.');
      return;
    }
    setBusy(true);
    try {
      const title = ytTitle.trim() || `YouTube · ${ytId}`;
      const res = await apiFetch('/api/media/youtube', {
        method: 'POST',
        body: JSON.stringify({
          title,
          url: ytUrl.trim(),
          youtubeId: ytId,
          category: 'youtube',
        }),
      });
      await onRefreshLibrary();
      await onAddResource('youtube', res.id, title, 'YouTube');
      notifyCreated(`Video YouTube "${title}" guardado y agregado al guion`);
      setYtTitle('');
      setYtUrl('');
      setShowCreateForm(false);
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo agregar el video de YouTube.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddYoutubeFromSearch = async (item: YouTubeSearchResult) => {
    const title = item.title || `YouTube · ${item.videoId}`;
    const res = await apiFetch('/api/media/youtube', {
      method: 'POST',
      body: JSON.stringify({
        title,
        url: item.url,
        youtubeId: item.videoId,
        category: 'youtube',
      }),
    });
    await onRefreshLibrary();
    await onAddResource('youtube', res.id, title, 'YouTube');
    notifyCreated(`Video YouTube "${title}" guardado y agregado al guion`);
    setShowCreateForm(false);
  };

  const tabActiveCls = 'bg-cyan-500 text-slate-950';
  const actionBtnCls = 'bg-cyan-500 text-slate-950 hover:bg-cyan-400';

  return (
    <div className="space-y-3">
      {/* Category Tabs + Quick-Create Action */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2942] pb-2.5">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'songs', label: 'Canciones' },
              { id: 'bibles', label: 'Biblias' },
              { id: 'presentations', label: 'Presentaciones' },
              { id: 'images', label: 'Imágenes' },
              { id: 'videos', label: 'Videos' },
              { id: 'announcements', label: 'Anuncios' },
              { id: 'youtube', label: 'YouTube' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => handleTabChange(t.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                resourceTab === t.id
                  ? tabActiveCls
                  : 'bg-[#070B12] text-slate-300 border border-[#1E2942] hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Inline "Create New Resource" button per category */}
        {resourceTab === 'songs' && (
          <button
            type="button"
            onClick={() => setShowCreateForm((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            {showCreateForm ? 'Cerrar formulario' : 'Nueva Canción'}
          </button>
        )}

        {resourceTab === 'presentations' && (
          <button
            type="button"
            onClick={() => setShowCreateForm((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            {showCreateForm ? 'Cerrar formulario' : 'Nueva Presentación'}
          </button>
        )}

        {resourceTab === 'images' && (
          <label className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer whitespace-nowrap">
            <Upload className="w-3.5 h-3.5" />
            {busy ? 'Subiendo...' : 'Subir Nueva Imagen'}
            <input
              type="file"
              accept="image/*"
              disabled={busy}
              className="hidden"
              onChange={(e) => handleUploadMedia(e, 'image')}
            />
          </label>
        )}

        {resourceTab === 'videos' && (
          <label className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer whitespace-nowrap">
            <Upload className="w-3.5 h-3.5" />
            {busy ? 'Subiendo...' : 'Subir Nuevo Video'}
            <input
              type="file"
              accept="video/*"
              disabled={busy}
              className="hidden"
              onChange={(e) => handleUploadMedia(e, 'video')}
            />
          </label>
        )}

        {resourceTab === 'announcements' && (
          <label className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer whitespace-nowrap">
            <Upload className="w-3.5 h-3.5" />
            {busy ? 'Subiendo...' : 'Subir Anuncio (Imagen/Video)'}
            <input
              type="file"
              accept="image/*,video/*"
              disabled={busy}
              className="hidden"
              onChange={(e) => handleUploadMedia(e, 'announcement')}
            />
          </label>
        )}

        {resourceTab === 'youtube' && (
          <button
            type="button"
            onClick={() => setShowCreateForm((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2.5 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            {showCreateForm ? 'Cerrar formulario' : 'Nuevo YouTube'}
          </button>
        )}
      </div>

      {/* Feedback / Error banners */}
      {busy && uploadProgress && (
        <MediaUploadProgressBar progress={uploadProgress} fileName={uploadFileName} compact />
      )}
      {errorMsg && storageGuideRequired && (
        <FirebaseStorageGuidePanel
          message={errorMsg}
          compact
          onClose={() => {
            setErrorMsg('');
            setStorageGuideRequired(false);
          }}
        />
      )}
      {errorMsg && !storageGuideRequired && (
        <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300">
          {errorMsg}
        </div>
      )}
      {localOnlyNotice && (
        <LocalLargeMediaNoticePanel
          message={localOnlyNotice}
          compact
          onClose={() => setLocalOnlyNotice('')}
        />
      )}
      {createdBanner && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300 inline-flex items-center gap-1.5 w-full">
          <Check className="w-3.5 h-3.5 shrink-0" />
          <span>{createdBanner}</span>
        </div>
      )}

      {/* Inline Creation Forms */}
      {showCreateForm && resourceTab === 'songs' && (
        <form
          onSubmit={handleCreateSong}
          className="rounded-lg border border-cyan-500/40 bg-[#070B12] p-3.5 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-cyan-300">
              Crear Nueva Canción y Agregar al Guion
            </div>
            <div className="inline-flex rounded-md border border-[#1E2942] bg-[#0E1420] p-0.5">
              <button
                type="button"
                onClick={() => switchSongInputMode('text')}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold ${
                  songInputMode === 'text' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                <AlignLeft className="w-3 h-3" />
                Modo Texto
              </button>
              <button
                type="button"
                onClick={() => switchSongInputMode('slides')}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold ${
                  songInputMode === 'slides' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3 h-3" />
                Modo Diapositivas
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <input
              type="text"
              required
              value={songTitle}
              onChange={(e) => setSongTitle(e.target.value)}
              placeholder="Título de la canción..."
              className="sm:col-span-2 rounded-md border border-[#1E2942] bg-[#0E1420] px-2.5 py-1.5 text-xs text-white"
            />
            <input
              type="text"
              value={songAuthor}
              onChange={(e) => setSongAuthor(e.target.value)}
              placeholder="Autor (opcional)"
              className="rounded-md border border-[#1E2942] bg-[#0E1420] px-2.5 py-1.5 text-xs text-white"
            />
            <input
              type="text"
              value={songKey}
              onChange={(e) => setSongKey(e.target.value)}
              placeholder="Tonalidad (ej. G)"
              className="rounded-md border border-[#1E2942] bg-[#0E1420] px-2.5 py-1.5 text-xs text-white font-mono-tabular"
            />
          </div>

          {songInputMode === 'text' ? (
            <textarea
              rows={4}
              value={songLyrics}
              onChange={(e) => setSongLyrics(e.target.value)}
              placeholder={'[Verso 1]\nPega o escribe la letra aquí...\n\n[Coro]\nSepara cada bloque con una línea en blanco...'}
              className="w-full rounded-md border border-[#1E2942] bg-[#0E1420] px-2.5 py-2 text-xs text-white"
            />
          ) : (
            <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
              {songSections.map((sec, idx) => (
                <div key={idx} className="rounded-md border border-[#1E2942] bg-[#0E1420] p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <input
                      type="text"
                      value={sec.label}
                      onChange={(e) => {
                        const next = [...songSections];
                        next[idx] = { ...sec, label: e.target.value };
                        setSongSections(next);
                      }}
                      placeholder={`Diapositiva ${idx + 1}`}
                      className="rounded border border-[#1E2942] bg-[#070B12] px-2 py-1 text-[11px] font-semibold text-cyan-300"
                    />
                    {songSections.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setSongSections(songSections.filter((_, i) => i !== idx))}
                        className="text-slate-400 hover:text-red-300"
                        title="Quitar diapositiva"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <textarea
                    rows={2}
                    value={sec.lyrics}
                    onChange={(e) => {
                      const next = [...songSections];
                      next[idx] = { ...sec, lyrics: e.target.value };
                      setSongSections(next);
                    }}
                    placeholder="Letra de esta diapositiva..."
                    className="w-full rounded border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 text-xs text-white"
                  />
                </div>
              ))}
              <button
                type="button"
                onClick={() =>
                  setSongSections([
                    ...songSections,
                    { section_type: 'verso', label: `Diapositiva ${songSections.length + 1}`, lyrics: '', chords: '' },
                  ])
                }
                className="text-[11px] font-semibold text-cyan-300 hover:text-cyan-200"
              >
                + Agregar Diapositiva
              </button>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="px-3 py-1.5 rounded-md border border-[#1E2942] text-xs text-slate-300"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={busy}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold disabled:opacity-50 ${actionBtnCls}`}
            >
              {busy ? 'Guardando...' : 'Crear y Agregar al Guion'}
            </button>
          </div>
        </form>
      )}

      {showCreateForm && resourceTab === 'presentations' && (
        <form
          onSubmit={handleCreatePresentation}
          className="rounded-lg border border-cyan-500/40 bg-[#070B12] p-3.5 space-y-2.5"
        >
          <div className="text-xs font-semibold text-cyan-300">
            Crear Nueva Presentación y Agregar al Guion
          </div>
          <input
            type="text"
            required
            value={presTitle}
            onChange={(e) => setPresTitle(e.target.value)}
            placeholder="Título de la presentación o anuncio..."
            className="w-full rounded-md border border-[#1E2942] bg-[#0E1420] px-2.5 py-1.5 text-xs text-white"
          />
          <textarea
            rows={4}
            value={presSlidesText}
            onChange={(e) => setPresSlidesText(e.target.value)}
            placeholder="Texto de las diapositivas (separa varias diapositivas con una línea en blanco o ---)..."
            className="w-full rounded-md border border-[#1E2942] bg-[#0E1420] px-2.5 py-2 text-xs text-white"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreateForm(false)}
              className="px-3 py-1.5 rounded-md border border-[#1E2942] text-xs text-slate-300"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={busy}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold disabled:opacity-50 ${actionBtnCls}`}
            >
              {busy ? 'Guardando...' : 'Crear y Agregar al Guion'}
            </button>
          </div>
        </form>
      )}

      {showCreateForm && resourceTab === 'youtube' && (
        <div className="rounded-lg border border-cyan-500/40 bg-[#070B12] p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-cyan-300">
              Agregar Nuevo Video de YouTube al Guion
            </div>
            <div className="inline-flex rounded-md border border-[#1E2942] bg-[#0E1420] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setYtInputMode('url')}
                className={`px-2.5 py-1 rounded font-medium ${
                  ytInputMode === 'url' ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-300 hover:text-white'
                }`}
              >
                Pegar URL o ID
              </button>
              <button
                type="button"
                onClick={() => setYtInputMode('search')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded font-medium ${
                  ytInputMode === 'search' ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-300 hover:text-white'
                }`}
              >
                <Search className="w-3 h-3" />
                Buscar en YouTube
              </button>
            </div>
          </div>

          {ytInputMode === 'url' ? (
            <form onSubmit={handleCreateYoutube} className="space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={ytTitle}
                  onChange={(e) => setYtTitle(e.target.value)}
                  placeholder="Título (opcional)"
                  className="rounded-md border border-[#1E2942] bg-[#0E1420] px-2.5 py-1.5 text-xs text-white"
                />
                <input
                  type="text"
                  required
                  value={ytUrl}
                  onChange={(e) => setYtUrl(e.target.value)}
                  placeholder="URL o ID de YouTube (ej. https://youtu.be/...)"
                  className="rounded-md border border-[#1E2942] bg-[#0E1420] px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreateForm(false)}
                  className="px-3 py-1.5 rounded-md border border-[#1E2942] text-xs text-slate-300"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className={`px-3.5 py-1.5 rounded-md text-xs font-semibold disabled:opacity-50 ${actionBtnCls}`}
                >
                  {busy ? 'Guardando...' : 'Guardar y Agregar al Guion'}
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-2.5">
              <YouTubeSearchPanel
                compact
                addButtonLabel="Guardar y Agregar"
                onAddDirect={handleAddYoutubeFromSearch}
                onUseInForm={(item) => {
                  setYtTitle(item.title);
                  setYtUrl(item.url);
                  setYtInputMode('url');
                }}
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => setShowCreateForm(false)}
                  className="px-3 py-1.5 rounded-md border border-[#1E2942] text-xs text-slate-300"
                >
                  Cerrar
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Existing Library Items / Bible Cascading Selector */}
      {resourceTab === 'bibles' ? (
        <BibleResourcePicker
          bibles={bibles}
          onAddBibleItem={onAddResource}
          onProjectBibleItem={onProjectBibleItem}
          onVerseCreated={onRefreshLibrary}
          accent={accent}
        />
      ) : resourceTab === 'songs' ? (
        <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
          {songs.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() =>
                onAddResource('song', s.id, s.title, `Canción · Tonalidad ${s.musical_key || 'G'} · ${s.bpm || 72} BPM`)
              }
              className="w-full text-left rounded-lg border border-[#1E2942] bg-[#070B12] px-3.5 py-2.5 flex items-center justify-between gap-3 hover:border-cyan-500/50 transition-colors"
            >
              <div className="min-w-0 flex items-center gap-3">
                <div className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-300 font-bold text-xs shrink-0">
                  {s.musical_key || '♪'}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate">{s.title}</div>
                  <div className="text-[11px] text-slate-400 truncate">
                    {s.author || 'Sin autor'} · {s.category || 'Adoración'} · {s.bpm || 72} BPM
                  </div>
                </div>
              </div>
              <div className="inline-flex items-center gap-1 rounded bg-cyan-500/20 px-2 py-1 text-[11px] font-semibold text-cyan-300 hover:bg-cyan-500/30 shrink-0">
                <Plus className="w-3.5 h-3.5" />
                Agregar
              </div>
            </button>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3 max-h-64 overflow-y-auto pr-1">
          {resourceTab === 'presentations' &&
            presentations.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() =>
                  onAddResource(
                    'presentation',
                    p.id,
                    p.title,
                    `Presentación · ${p.slides?.length || 0} diapositivas`
                  )
                }
                className="group text-left rounded-xl border border-[#1E2942] bg-[#070B12] overflow-hidden flex flex-col hover:border-cyan-500/60 transition-all shadow-lg"
              >
                <div className="aspect-video w-full bg-gradient-to-br from-indigo-900 via-slate-900 to-[#0E1420] p-3 flex flex-col justify-between relative">
                  <div className="flex items-center justify-between">
                    <span className="rounded bg-black/60 px-1.5 py-0.5 text-[9px] font-semibold text-cyan-300">
                      Presentación
                    </span>
                    <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[9px] font-semibold text-cyan-200">
                      {p.slides?.length || 0} slides
                    </span>
                  </div>
                  <div className="text-xs font-bold text-white truncate group-hover:text-cyan-300 transition-colors">
                    {p.title}
                  </div>
                </div>
                <div className="p-2.5 flex items-center justify-between bg-[#0E1420] border-t border-[#1E2942]">
                  <span className="text-[11px] text-slate-400 truncate">{p.description || 'Diapositivas'}</span>
                  <Plus className="w-4 h-4 text-cyan-400 shrink-0" />
                </div>
              </button>
            ))}

          {resourceTab === 'images' &&
            media
              .filter((m) => m.media_type === 'image')
              .map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onAddResource('image', m.id, m.title, 'Imagen')}
                  className="group text-left rounded-xl border border-[#1E2942] bg-[#070B12] overflow-hidden flex flex-col hover:border-cyan-500/60 transition-all shadow-lg"
                >
                  <div className="aspect-video w-full bg-slate-950 overflow-hidden relative">
                    <ResolvedMediaImg
                      src={resolveAssetUrl(m.url)}
                      assetId={m.id}
                      alt={m.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                    <div className="absolute top-1 right-1 rounded bg-black/60 px-1.5 py-0.5 text-[9px] font-semibold text-cyan-300">
                      Imagen
                    </div>
                  </div>
                  <div className="p-2.5 flex items-center justify-between bg-[#0E1420] border-t border-[#1E2942]">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate">{m.title}</div>
                      <div className="text-[10px] text-slate-400 truncate">{m.category || 'Imagen'}</div>
                    </div>
                    <Plus className="w-4 h-4 text-cyan-400 shrink-0" />
                  </div>
                </button>
              ))}

          {resourceTab === 'videos' &&
            media
              .filter((m) => m.media_type === 'video')
              .map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onAddResource('video', m.id, m.title, 'Video')}
                  className="group text-left rounded-xl border border-[#1E2942] bg-[#070B12] overflow-hidden flex flex-col hover:border-cyan-500/60 transition-all shadow-lg"
                >
                  <div className="aspect-video w-full bg-slate-950 overflow-hidden relative">
                    <ResolvedMediaVideo
                      src={resolveAssetUrl(m.url)}
                      assetId={m.id}
                      muted
                      loop
                      playsInline
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute top-1 right-1 rounded bg-black/60 px-1.5 py-0.5 text-[9px] font-semibold text-cyan-300">
                      Video
                    </div>
                  </div>
                  <div className="p-2.5 flex items-center justify-between bg-[#0E1420] border-t border-[#1E2942]">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate">{m.title}</div>
                      <div className="text-[10px] text-slate-400 truncate">
                        {m.url?.startsWith('/cdc-local-media/')
                          ? 'Solo este navegador'
                          : m.source_type === 'firebase'
                          ? 'Firebase Nube'
                          : 'Video Local'}
                      </div>
                    </div>
                    <Plus className="w-4 h-4 text-cyan-400 shrink-0" />
                  </div>
                </button>
              ))}

          {resourceTab === 'announcements' &&
            media
              .filter((m) => m.category === 'announcement' && (m.media_type === 'image' || m.media_type === 'video'))
              .map((m) => {
                const isVideo = m.media_type === 'video';
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() =>
                      onAddResource(
                        'announcement',
                        m.id,
                        m.title,
                        isVideo ? 'Anuncio · Video' : 'Anuncio · Imagen',
                        { category: 'announcement', media_type: m.media_type, url: m.url }
                      )
                    }
                    className="group text-left rounded-xl border border-[#1E2942] bg-[#070B12] overflow-hidden flex flex-col hover:border-cyan-500/60 transition-all shadow-lg"
                  >
                    <div className="aspect-video w-full bg-slate-950 overflow-hidden relative">
                      {isVideo ? (
                        <ResolvedMediaVideo
                          src={resolveAssetUrl(m.url)}
                          assetId={m.id}
                          muted
                          loop
                          playsInline
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <ResolvedMediaImg
                          src={resolveAssetUrl(m.url)}
                          assetId={m.id}
                          alt={m.title}
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                      )}
                      <div className="absolute top-1 right-1 rounded bg-black/70 px-1.5 py-0.5 text-[9px] font-semibold text-cyan-300">
                        Anuncio · {isVideo ? 'Video' : 'Imagen'}
                      </div>
                    </div>
                    <div className="p-2.5 flex items-center justify-between bg-[#0E1420] border-t border-[#1E2942]">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-white truncate">{m.title}</div>
                        <div className="text-[10px] text-slate-400 truncate">
                          {isVideo ? 'Video de anuncio' : 'Imagen de anuncio'}
                        </div>
                      </div>
                      <Plus className="w-4 h-4 text-cyan-400 shrink-0" />
                    </div>
                  </button>
                );
              })}

          {resourceTab === 'youtube' &&
            media
              .filter((m) => m.media_type === 'youtube')
              .map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onAddResource('youtube', m.id, m.title, 'YouTube')}
                  className="group text-left rounded-xl border border-[#1E2942] bg-[#070B12] overflow-hidden flex flex-col hover:border-cyan-500/60 transition-all shadow-lg"
                >
                  <div className="aspect-video w-full bg-slate-950 overflow-hidden relative">
                    {m.youtube_id ? (
                      <img
                        src={`https://img.youtube.com/vi/${encodeURIComponent(m.youtube_id)}/hqdefault.jpg`}
                        alt={m.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-xs text-slate-500">YouTube</div>
                    )}
                    <div className="absolute top-1 right-1 rounded bg-red-600 px-1.5 py-0.5 text-[9px] font-semibold text-white">
                      YouTube
                    </div>
                  </div>
                  <div className="p-2.5 flex items-center justify-between bg-[#0E1420] border-t border-[#1E2942]">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-white truncate">{m.title}</div>
                      <div className="text-[10px] text-slate-400 font-mono-tabular truncate">{m.youtube_id}</div>
                    </div>
                    <Plus className="w-4 h-4 text-cyan-400 shrink-0" />
                  </div>
                </button>
              ))}
        </div>
      )}
    </div>
  );
};

