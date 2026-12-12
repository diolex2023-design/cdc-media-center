import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Image as ImageIcon, Plus, Trash2, Upload, Video, X } from 'lucide-react';
import {
  apiFetch,
  isCloudModeEnabled,
  loadOfflineSnapshot,
  resolveAssetUrl,
  saveOfflineSnapshot,
  uploadMediaWithProgress,
} from '../../../services/api';
import {
  CLOUD_CHUNKED_MEDIA_PREFIX,
  LOCAL_ONLY_MEDIA_PREFIX,
  deleteMediaBlobOffline,
  downloadAndCacheMediaOffline,
  formatBytesCompact,
  listOfflineMediaStatus,
  useResolvedOfflineMediaUrl,
  type MediaTransferProgress,
} from '../../../services/mediaOfflineCache';
import {
  FirebaseStorageGuidePanel,
  LocalLargeMediaNoticePanel,
  MediaUploadProgressBar,
} from '../../MediaUploadFeedback';

const GalleryMediaPreview: React.FC<{
  item: any;
  mediaType: 'image' | 'video';
}> = ({ item, mediaType }) => {
  const rawResolved = resolveAssetUrl(item.url);
  const playableUrl = useResolvedOfflineMediaUrl(rawResolved, item.id);
  const isLocalOnly = String(item.url || '').startsWith(LOCAL_ONLY_MEDIA_PREFIX);

  if (!playableUrl) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[#070B12] px-3 text-center">
        <span className="text-[11px] text-slate-400">
          {isLocalOnly ? 'Guardado solo en el navegador origen' : 'Cargando vista previa...'}
        </span>
      </div>
    );
  }

  if (mediaType === 'image') {
    return (
      <img
        src={playableUrl}
        alt={item.title}
        referrerPolicy="no-referrer"
        className="w-full h-full object-cover"
      />
    );
  }
  return (
    <video
      src={playableUrl}
      className="w-full h-full object-cover"
      muted
      playsInline
      preload="metadata"
    />
  );
};

export const MediaGalleryModule: React.FC<{
  mediaType: 'image' | 'video';
  onProject: (patch: Record<string, unknown>) => void;
}> = ({ mediaType, onProject }) => {
  const [items, setItems] = useState<any[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<MediaTransferProgress | null>(null);
  const [uploadFileName, setUploadFileName] = useState('');
  const [mediaError, setMediaError] = useState('');
  const [localOnlyNotice, setLocalOnlyNotice] = useState('');
  const [storageGuideRequired, setStorageGuideRequired] = useState(false);
  const [offlineIds, setOfflineIds] = useState<Set<string>>(() => new Set());
  const [offlineUrls, setOfflineUrls] = useState<Set<string>>(() => new Set());
  const [cachingItemId, setCachingItemId] = useState<string | null>(null);
  const [cacheProgress, setCacheProgress] = useState<MediaTransferProgress | null>(null);
  const [showUrlForm, setShowUrlForm] = useState(false);
  const [urlTitle, setUrlTitle] = useState('');
  const [urlValue, setUrlValue] = useState('');
  const [savingUrl, setSavingUrl] = useState(false);
  const cloudMode = isCloudModeEnabled();

  const refreshOfflineStatus = useCallback(async () => {
    const status = await listOfflineMediaStatus();
    setOfflineIds(status.ids);
    setOfflineUrls(status.urls);
  }, []);

  const load = async () => {
    try {
      const res = await apiFetch(`/api/media?type=${mediaType}`);
      setItems(res);
      saveOfflineSnapshot(`media_${mediaType}`, res);
      await refreshOfflineStatus();
    } catch {
      const cached = await loadOfflineSnapshot(`media_${mediaType}`);
      if (cached) setItems(cached);
      await refreshOfflineStatus().catch(() => {});
    }
  };

  useEffect(() => {
    void load();
  }, [mediaType]);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setMediaError('');
    setLocalOnlyNotice('');
    setStorageGuideRequired(false);
    setUploadFileName(file.name);
    setUploadProgress({ percent: 2, loadedBytes: 0, totalBytes: file.size, phase: 'preparing' });
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('title', file.name.replace(/\.[^.]+$/, ''));
      fd.append('category', mediaType);
      const created = await uploadMediaWithProgress(fd, (p) => setUploadProgress(p));
      if (created?.cloud_fallback_mode === 'local_only') {
        setLocalOnlyNotice(
          `«${created.title || file.name}» supera 50 MB y se guardó listo para proyectar en este navegador (para sincronizar videos pesados en múltiples equipos, activa Firebase Storage o usa una URL HTTPS).`
        );
      }
      await load();
    } catch (err: any) {
      setMediaError(err?.message || 'No se pudo subir el archivo.');
      setStorageGuideRequired(Boolean(err?.storageSetupRequired));
    } finally {
      setUploading(false);
      setUploadProgress(null);
      setUploadFileName('');
      e.target.value = '';
    }
  };

  const handleToggleOfflineCopy = async (item: any) => {
    const isOffline = offlineIds.has(item.id) || (item.url ? offlineUrls.has(item.url) : false);
    if (isOffline) {
      await deleteMediaBlobOffline(item.id);
      if (item.url) await deleteMediaBlobOffline(item.url);
      await refreshOfflineStatus();
      return;
    }
    if (!item.url) return;
    setMediaError('');
    setCachingItemId(item.id);
    setCacheProgress({ percent: 5, loadedBytes: 0, totalBytes: item.file_size || 0, phase: 'downloading' });
    try {
      await downloadAndCacheMediaOffline(item.id, resolveAssetUrl(item.url), (p) => setCacheProgress(p));
      await refreshOfflineStatus();
    } catch (err: any) {
      setMediaError(err?.message || 'No se pudo guardar la copia offline en este navegador.');
    } finally {
      setCachingItemId(null);
      setCacheProgress(null);
    }
  };

  const handleSaveUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!urlValue.trim()) return;
    setSavingUrl(true);
    setMediaError('');
    setStorageGuideRequired(false);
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
      {mediaError && storageGuideRequired && (
        <FirebaseStorageGuidePanel
          message={mediaError}
          onClose={() => {
            setMediaError('');
            setStorageGuideRequired(false);
          }}
          onOpenUrlForm={() => {
            setMediaError('');
            setStorageGuideRequired(false);
            setShowUrlForm(true);
          }}
        />
      )}

      {mediaError && !storageGuideRequired && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-200 flex items-center justify-between gap-2">
          <span>{mediaError}</span>
          <button type="button" onClick={() => setMediaError('')} className="text-red-300 hover:text-white">
            Cerrar
          </button>
        </div>
      )}
      {localOnlyNotice && (
        <LocalLargeMediaNoticePanel
          message={localOnlyNotice}
          onClose={() => setLocalOnlyNotice('')}
          onOpenUrlForm={() => {
            setLocalOnlyNotice('');
            setShowUrlForm(true);
          }}
        />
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
                  ? 'Nube Firebase + copia local offline · Listo en cualquier equipo y sin internet.'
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

        {uploading && uploadProgress && (
          <MediaUploadProgressBar progress={uploadProgress} fileName={uploadFileName} />
        )}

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
                  : 'https://... (URL directa MP4/WebM)'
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
            Sube un archivo a Firebase Storage o impórtalo desde el módulo de Google Drive.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {items.map((item) => {
            const isOfflineReady = offlineIds.has(item.id) || (item.url ? offlineUrls.has(item.url) : false);
            const isCachingThis = cachingItemId === item.id;
            const isLocalOnlyItem = Boolean(item.url?.startsWith(LOCAL_ONLY_MEDIA_PREFIX));
            const canToggleOffline = Boolean(
              item.url && (/^https?:\/\//i.test(item.url) || item.url.startsWith(CLOUD_CHUNKED_MEDIA_PREFIX))
            );
            const sourceLabel = isLocalOnlyItem
              ? 'Solo este navegador'
              : item.source_type === 'firebase'
              ? 'Firebase Nube'
              : item.source_type === 'drive'
              ? 'Google Drive'
              : item.source_type === 'url'
              ? 'URL Externa'
              : 'Local';
            return (
              <div key={item.id} className="rounded-xl border border-[#1E2942] bg-[#0E1420] overflow-hidden flex flex-col">
                <div className="aspect-video bg-black relative">
                  <GalleryMediaPreview item={item} mediaType={mediaType} />
                </div>
                <div className="p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-white truncate">{item.title}</div>
                      <div className="text-xs text-slate-400 font-mono-tabular truncate">
                        {sourceLabel}
                        {item.file_size > 0 ? ` · ${formatBytesCompact(item.file_size)}` : ''}
                        {item.duration_sec > 0
                          ? ` · ${Math.floor(item.duration_sec / 60)}:${String(item.duration_sec % 60).padStart(2, '0')}`
                          : ''}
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
                                  backgroundMediaType: 'image',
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
                                  videoDurationSec: item.duration_sec || 0,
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
                        aria-label={`Eliminar ${item.title}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  {canToggleOffline ? (
                    <div className="pt-2 border-t border-[#1E2942] flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-400 flex items-center gap-1.5">
                        {isOfflineReady ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            <span className="text-emerald-300">Copia offline lista</span>
                          </>
                        ) : (
                          <span>Solo en línea</span>
                        )}
                      </span>
                      <button
                        type="button"
                        disabled={isCachingThis}
                        onClick={() => void handleToggleOfflineCopy(item)}
                        className="text-[11px] font-medium text-cyan-300 hover:text-cyan-200 disabled:opacity-50"
                      >
                        {isCachingThis
                          ? `Descargando ${cacheProgress?.percent ?? 0}%`
                          : isOfflineReady
                          ? 'Liberar copia local'
                          : 'Guardar offline'}
                      </button>
                    </div>
                  ) : isLocalOnlyItem ? (
                    <div className="pt-2 border-t border-[#1E2942] flex items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-400 flex items-center gap-1.5">
                        {isOfflineReady ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            <span className="text-emerald-300">Copia local lista en este navegador</span>
                          </>
                        ) : (
                          <span>Disponible en el navegador origen</span>
                        )}
                      </span>
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
