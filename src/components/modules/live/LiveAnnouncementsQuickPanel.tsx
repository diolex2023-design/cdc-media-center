import React, { useMemo, useState } from 'react';
import { Link2, Megaphone, Play, Plus, Trash2, Upload, Video, X } from 'lucide-react';
import type { LiveBroadcastState } from '../../../../shared/types';
import { apiFetch, resolveAssetUrl, uploadMediaWithProgress } from '../../../services/api';
import {
  LOCAL_ONLY_MEDIA_PREFIX,
  deleteMediaBlobOffline,
  type MediaTransferProgress,
} from '../../../services/mediaOfflineCache';
import {
  FirebaseStorageGuidePanel,
  LocalLargeMediaNoticePanel,
  MediaUploadProgressBar,
  ResolvedMediaImg,
  ResolvedMediaVideo,
} from '../../MediaUploadFeedback';

interface LiveAnnouncementsQuickPanelProps {
  announcements: any[];
  proj?: LiveBroadcastState['projection'];
  canCreate: boolean;
  canDelete: boolean;
  onProjectAnnouncement: (asset: any) => void;
  onRefreshMedia: () => Promise<void> | void;
}

export const LiveAnnouncementsQuickPanel: React.FC<LiveAnnouncementsQuickPanelProps> = ({
  announcements,
  proj,
  canCreate,
  canDelete,
  onProjectAnnouncement,
  onRefreshMedia,
}) => {
  const [filter, setFilter] = useState<'all' | 'image' | 'video'>('all');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<MediaTransferProgress | null>(null);
  const [uploadFileName, setUploadFileName] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [localOnlyNotice, setLocalOnlyNotice] = useState('');
  const [storageGuideRequired, setStorageGuideRequired] = useState(false);

  const [showUrlForm, setShowUrlForm] = useState(false);
  const [urlTitle, setUrlTitle] = useState('');
  const [urlValue, setUrlValue] = useState('');
  const [urlKind, setUrlKind] = useState<'image' | 'video'>('image');
  const [savingUrl, setSavingUrl] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const imageCount = useMemo(
    () => announcements.filter((a) => a.media_type === 'image').length,
    [announcements]
  );
  const videoCount = useMemo(
    () => announcements.filter((a) => a.media_type === 'video').length,
    [announcements]
  );

  const filteredItems = useMemo(() => {
    if (filter === 'all') return announcements;
    return announcements.filter((a) => a.media_type === filter);
  }, [announcements, filter]);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setErrorMsg('');
    setLocalOnlyNotice('');
    setStorageGuideRequired(false);
    setUploadFileName(file.name);
    setUploadProgress({ percent: 2, loadedBytes: 0, totalBytes: file.size, phase: 'preparing' });
    try {
      const fd = new FormData();
      fd.append('title', file.name.replace(/\.[^.]+$/, ''));
      fd.append('category', 'announcement');
      fd.append('file', file);
      const created = await uploadMediaWithProgress(fd, (p) => setUploadProgress(p));
      if (created?.cloud_fallback_mode === 'local_only') {
        setLocalOnlyNotice(
          `«${created.title || file.name}» supera 50 MB y quedó listo en este navegador.`
        );
      }
      await onRefreshMedia();
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo subir el anuncio.');
      setStorageGuideRequired(Boolean(err?.storageSetupRequired));
    } finally {
      setUploading(false);
      setUploadProgress(null);
      setUploadFileName('');
      e.target.value = '';
    }
  };

  const handleSaveUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlValue.trim()) return;
    setSavingUrl(true);
    setErrorMsg('');
    setStorageGuideRequired(false);
    try {
      await apiFetch('/api/media/url', {
        method: 'POST',
        body: JSON.stringify({
          title:
            urlTitle.trim() || (urlKind === 'video' ? 'Anuncio en video' : 'Anuncio en imagen'),
          url: urlValue.trim(),
          media_type: urlKind,
          category: 'announcement',
        }),
      });
      setUrlTitle('');
      setUrlValue('');
      setShowUrlForm(false);
      await onRefreshMedia();
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo guardar el enlace del anuncio.');
    } finally {
      setSavingUrl(false);
    }
  };

  const handleDelete = async (item: any) => {
    setDeletingId(item.id);
    setErrorMsg('');
    try {
      await apiFetch(`/api/media/${item.id}`, { method: 'DELETE' });
      await deleteMediaBlobOffline(item.id).catch(() => {});
      if (item.url) {
        await deleteMediaBlobOffline(item.url).catch(() => {});
      }
      setConfirmDeleteId(null);
      await onRefreshMedia();
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo eliminar el anuncio.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Megaphone className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          <h3 className="font-display text-sm font-semibold text-white truncate">
            Anuncios (<span className="font-mono-tabular">{announcements.length}</span>)
          </h3>
        </div>
        {canCreate && (
          <div className="flex items-center gap-1 shrink-0">
            <label
              className={`inline-flex items-center gap-1 rounded-md border border-cyan-500/40 bg-cyan-500/15 px-2 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/25 cursor-pointer whitespace-nowrap ${
                uploading ? 'opacity-60 pointer-events-none' : ''
              }`}
              title="Subir imagen o video de anuncio"
            >
              <Upload className="w-3 h-3" />
              {uploading ? 'Subiendo' : 'Subir'}
              <input
                type="file"
                accept="image/*,video/*"
                disabled={uploading}
                className="hidden"
                onChange={handleUpload}
              />
            </label>
            <button
              type="button"
              onClick={() => setShowUrlForm((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium whitespace-nowrap transition-colors ${
                showUrlForm
                  ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                  : 'border-[#1E2942] bg-[#070B12] text-slate-300 hover:text-white'
              }`}
              title="Agregar anuncio por enlace HTTPS"
            >
              <Link2 className="w-3 h-3" />
              URL
            </button>
          </div>
        )}
      </div>

      {uploading && uploadProgress && (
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
          onOpenUrlForm={() => {
            setErrorMsg('');
            setStorageGuideRequired(false);
            setShowUrlForm(true);
          }}
        />
      )}

      {errorMsg && !storageGuideRequired && (
        <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-200 flex items-center justify-between gap-2">
          <span className="min-w-0 truncate">{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg('')}
            className="text-red-300 hover:text-white shrink-0"
            aria-label="Cerrar error"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {localOnlyNotice && (
        <LocalLargeMediaNoticePanel
          message={localOnlyNotice}
          compact
          onClose={() => setLocalOnlyNotice('')}
          onOpenUrlForm={() => {
            setLocalOnlyNotice('');
            setShowUrlForm(true);
          }}
        />
      )}

      {showUrlForm && canCreate && (
        <form
          onSubmit={handleSaveUrl}
          className="rounded-lg border border-cyan-500/40 bg-[#070B12] p-2.5 space-y-2"
        >
          <div className="flex items-center gap-1 rounded-md border border-[#1E2942] bg-[#0E1420] p-0.5">
            <button
              type="button"
              onClick={() => setUrlKind('image')}
              className={`flex-1 rounded py-1 text-[11px] font-semibold transition-colors ${
                urlKind === 'image' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
              }`}
            >
              Imagen
            </button>
            <button
              type="button"
              onClick={() => setUrlKind('video')}
              className={`flex-1 rounded py-1 text-[11px] font-semibold transition-colors ${
                urlKind === 'video' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
              }`}
            >
              Video
            </button>
          </div>
          <input
            type="text"
            value={urlTitle}
            onChange={(e) => setUrlTitle(e.target.value)}
            placeholder="Título del anuncio..."
            className="w-full rounded-md border border-[#1E2942] bg-[#0E1420] px-2.5 py-1.5 text-xs text-white"
          />
          <input
            type="url"
            required
            value={urlValue}
            onChange={(e) => {
              const nextVal = e.target.value;
              setUrlValue(nextVal);
              if (/\.(mp4|webm|mov|m4v|mkv|ogg)(\?|$)/i.test(nextVal.trim())) {
                setUrlKind('video');
              }
            }}
            placeholder={
              urlKind === 'video'
                ? 'https://... (MP4/WebM)'
                : 'https://... (PNG/JPG/WebP)'
            }
            className="w-full rounded-md border border-[#1E2942] bg-[#0E1420] px-2.5 py-1.5 text-xs text-white"
          />
          <div className="flex items-center gap-1.5">
            <button
              type="submit"
              disabled={savingUrl}
              className="flex-1 rounded-md bg-cyan-500 px-2.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-60"
            >
              {savingUrl ? 'Guardando...' : 'Guardar anuncio'}
            </button>
            <button
              type="button"
              onClick={() => setShowUrlForm(false)}
              className="rounded-md border border-[#1E2942] px-2 py-1.5 text-xs text-slate-400 hover:text-white"
              aria-label="Cancelar"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </form>
      )}

      {announcements.length > 0 && (
        <div className="grid grid-cols-3 gap-1 rounded-lg border border-[#1E2942] bg-[#070B12] p-0.5">
          {(
            [
              { id: 'all', label: `Todos (${announcements.length})` },
              { id: 'image', label: `Img (${imageCount})` },
              { id: 'video', label: `Vid (${videoCount})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`rounded-md py-1 text-[11px] font-medium font-mono-tabular whitespace-nowrap transition-colors ${
                filter === tab.id ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-300 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {filteredItems.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[#1E2942] bg-[#070B12] p-3.5 text-center space-y-2">
          <p className="text-[11px] text-slate-400 leading-relaxed">
            {announcements.length === 0
              ? 'Sube imágenes o videos de anuncios para lanzarlos al instante durante el servicio.'
              : 'No hay anuncios en esta categoría.'}
          </p>
          {announcements.length === 0 && canCreate && (
            <label className="inline-flex items-center gap-1 rounded-md bg-cyan-500 px-2.5 py-1.5 text-[11px] font-semibold text-slate-950 hover:bg-cyan-400 cursor-pointer">
              <Plus className="w-3 h-3" />
              Subir anuncio
              <input
                type="file"
                accept="image/*,video/*"
                disabled={uploading}
                className="hidden"
                onChange={handleUpload}
              />
            </label>
          )}
        </div>
      ) : (
        <div className="space-y-1.5 max-h-[300px] overflow-y-auto pr-1">
          {filteredItems.map((item) => {
            const isVideo = item.media_type === 'video';
            const isLive =
              proj?.mode === 'live' &&
              (proj?.itemId === item.id ||
                (Boolean(item.url) && proj?.mediaUrl === item.url && proj?.sectionLabel === 'Anuncio'));
            const isLocalOnly = String(item.url || '').startsWith(LOCAL_ONLY_MEDIA_PREFIX);
            const isConfirming = confirmDeleteId === item.id;
            const isDeleting = deletingId === item.id;

            return (
              <div
                key={item.id}
                onClick={() => {
                  if (!isConfirming) onProjectAnnouncement(item);
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if ((e.key === 'Enter' || e.key === ' ') && !isConfirming) {
                    e.preventDefault();
                    onProjectAnnouncement(item);
                  }
                }}
                className={`w-full text-left rounded-lg px-2 py-2 border transition-colors cursor-pointer space-y-1.5 ${
                  isLive
                    ? 'border-emerald-500/80 bg-emerald-500/12 text-white'
                    : 'border-[#1E2942] bg-[#070B12] text-slate-200 hover:border-cyan-500/50'
                }`}
              >
                <div className="flex items-center gap-2">
                  <div className="w-12 h-7 rounded border border-[#1E2942] bg-black overflow-hidden shrink-0 relative flex items-center justify-center">
                    {isVideo ? (
                      <>
                        <ResolvedMediaVideo
                          src={resolveAssetUrl(item.url)}
                          assetId={item.id}
                          compactFallback
                          muted
                          playsInline
                          preload="metadata"
                          className="w-full h-full object-cover"
                        />
                        <Video className="w-3 h-3 text-white/80 absolute bottom-0.5 right-0.5 drop-shadow pointer-events-none" />
                      </>
                    ) : (
                      <ResolvedMediaImg
                        src={resolveAssetUrl(item.url)}
                        assetId={item.id}
                        alt={item.title}
                        className="w-full h-full object-cover"
                      />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-white truncate">{item.title}</div>
                    <div className="text-[10px] text-slate-400 font-mono-tabular truncate flex items-center gap-1">
                      <span>{isVideo ? 'Video' : 'Imagen'}</span>
                      {item.duration_sec > 0 && (
                        <span>
                          · {Math.floor(item.duration_sec / 60)}:
                          {String(item.duration_sec % 60).padStart(2, '0')}
                        </span>
                      )}
                      {isLocalOnly && <span>· Local</span>}
                      {isLive && (
                        <span className="inline-flex items-center gap-1 text-emerald-300 font-bold">
                          · <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" /> AL AIRE
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-0.5 shrink-0">
                    <span
                      className={`p-1 rounded ${
                        isLive ? 'text-emerald-300' : 'text-cyan-400'
                      }`}
                      title={isLive ? 'Proyectado al aire' : 'Proyectar ahora'}
                    >
                      <Play className="w-3.5 h-3.5" />
                    </span>
                    {canDelete && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmDeleteId(isConfirming ? null : item.id);
                        }}
                        className="p-1 rounded text-slate-500 hover:text-red-300"
                        title="Eliminar anuncio"
                        aria-label={`Eliminar anuncio ${item.title}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {isConfirming && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#1E2942]"
                  >
                    <span className="text-[11px] text-red-200 truncate">¿Eliminar anuncio?</span>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => void handleDelete(item)}
                        className="rounded bg-red-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-red-500 disabled:opacity-60"
                      >
                        {isDeleting ? '...' : 'Eliminar'}
                      </button>
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded border border-[#1E2942] px-2 py-0.5 text-[11px] text-slate-300 hover:text-white"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
