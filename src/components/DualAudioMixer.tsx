import React, { useState } from 'react';
import {
  ListMusic,
  Pause,
  Play,
  Repeat,
  Settings,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Speaker,
  Square,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useConsoleAudio, type ConsoleAudioController } from '../hooks/useConsoleAudio';
import {
  CLOUD_CHUNKED_MEDIA_PREFIX,
  formatBytesCompact,
  LOCAL_ONLY_MEDIA_PREFIX,
} from '../services/mediaOfflineCache';
import {
  FirebaseStorageGuidePanel,
  LocalLargeMediaNoticePanel,
  MediaUploadProgressBar,
} from './MediaUploadFeedback';
import type { AudioDeckState, LiveBroadcastState } from '../../shared/types';

interface GlobalAudioBottomBarProps {
  primary: AudioDeckState;
  secondary?: AudioDeckState;
  onCommand: (deck: 'primary' | 'secondary', patch: Record<string, unknown>) => void;
  audio?: ConsoleAudioController;
  connectedSurfaces?: LiveBroadcastState['connectedSurfaces'];
  events?: any[];
  activeEventId?: string | null;
  activeEventName?: string;
  onSelectService?: (ev: any) => void;
  onOpenSettings?: () => void;
  compact?: boolean;
}

export const DualAudioMixer: React.FC<GlobalAudioBottomBarProps> = ({
  primary,
  onCommand,
  audio: externalAudio,
  onOpenSettings,
}) => {
  const fallbackAudio = useConsoleAudio(externalAudio ? null : primary, onCommand);
  const ctrl = externalAudio || fallbackAudio;
  const deck = ctrl.primary || primary;

  const [openDrawer, setOpenDrawer] = useState<'none' | 'playlists' | 'settings'>('none');
  const [uploadError, setUploadError] = useState('');
  const [storageGuideRequired, setStorageGuideRequired] = useState(false);

  const handleUploadAudio = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadError('');
    setStorageGuideRequired(false);
    try {
      await ctrl.uploadAudio(file);
    } catch (err: any) {
      setUploadError(err?.message || 'No se pudo subir el archivo de audio.');
      setStorageGuideRequired(Boolean(err?.storageSetupRequired));
    } finally {
      e.target.value = '';
    }
  };

  const isPlaying = deck.status === 'playing';
  const statusLabel = isPlaying ? 'En reproducción' : deck.status === 'paused' ? 'En pausa' : 'En espera';

  return (
    <div className="relative border-t border-[#1E2942] bg-[#0E1420]">
      {/* Subtle 2px level progress line */}
      <div className="h-0.5 w-full bg-[#070B12] overflow-hidden">
        <div
          className="h-full transition-all duration-75 bg-cyan-500"
          style={{ width: `${isPlaying && !deck.muted ? Math.max(4, ctrl.level) : 0}%` }}
        />
      </div>

      {ctrl.uploading && ctrl.uploadProgress && (
        <div className="border-b border-[#1E2942] bg-[#0B0F17] px-4 md:px-6 py-2">
          <div className="max-w-[1600px] mx-auto">
            <MediaUploadProgressBar
              progress={ctrl.uploadProgress}
              fileName={ctrl.uploadFileName}
              compact
            />
          </div>
        </div>
      )}

      {uploadError && storageGuideRequired && (
        <div className="border-b border-[#1E2942] bg-[#0B0F17] px-4 md:px-6 py-2.5">
          <div className="max-w-[1600px] mx-auto">
            <FirebaseStorageGuidePanel
              message={uploadError}
              compact
              onClose={() => {
                setUploadError('');
                setStorageGuideRequired(false);
              }}
            />
          </div>
        </div>
      )}

      {ctrl.uploadNotice && (
        <div className="border-b border-[#1E2942] bg-[#0B0F17] px-4 md:px-6 py-2.5">
          <div className="max-w-[1600px] mx-auto">
            <LocalLargeMediaNoticePanel
              message={ctrl.uploadNotice}
              compact
              onClose={() => ctrl.clearUploadNotice()}
            />
          </div>
        </div>
      )}

      {uploadError && !storageGuideRequired && (
        <div className="border-b border-red-500/40 bg-red-500/10 px-4 md:px-6 py-2 flex items-center justify-between gap-2 text-xs text-red-200">
          <span>{uploadError}</span>
          <button
            type="button"
            onClick={() => setUploadError('')}
            className="text-red-300 hover:text-white shrink-0"
          >
            Cerrar
          </button>
        </div>
      )}

      {/* Expandable Floating Popover Above Dock (Listas o Ajustes) */}
      {openDrawer !== 'none' && (
        <div className="border-b border-[#1E2942] bg-[#0E1420] px-4 md:px-6 py-3.5">
          <div className="max-w-[1600px] mx-auto space-y-3">
            <div className="flex items-center justify-between gap-3">
              <span className="font-display text-xs font-bold text-white">
                {openDrawer === 'playlists'
                  ? 'Listas Musicales y Pistas Locales'
                  : 'Ajustes de Audio'}
              </span>
              <div className="flex items-center gap-2">
                {openDrawer === 'settings' && onOpenSettings && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpenDrawer('none');
                      onOpenSettings();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E2942] bg-[#151D2E] px-2.5 py-1 text-[11px] font-medium text-cyan-300 hover:border-cyan-500/40 whitespace-nowrap"
                  >
                    <Settings className="w-3 h-3" />
                    Configuración
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setOpenDrawer('none')}
                  className="p-1 rounded text-slate-400 hover:text-white"
                  aria-label="Cerrar panel de audio"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {openDrawer === 'settings' && (
              <div className="space-y-2.5">
                <div className="flex sm:hidden items-center gap-2 rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2">
                  <button
                    type="button"
                    onClick={() => onCommand('primary', { muted: !deck.muted })}
                    className={`p-1 rounded border ${
                      deck.muted
                        ? 'border-red-500/50 bg-red-500/15 text-red-300'
                        : 'border-[#1E2942] bg-[#151D2E] text-slate-300'
                    }`}
                  >
                    {deck.muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={deck.volume}
                    onChange={(e) => onCommand('primary', { volume: Number(e.target.value) })}
                    className="flex-1 accent-cyan-500"
                  />
                  <span className="font-mono-tabular text-xs w-9 text-right text-slate-200">{deck.volume}%</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onCommand('primary', { loop: !deck.loop })}
                      className={`flex-1 px-2.5 py-1.5 rounded-lg text-xs border inline-flex items-center justify-center gap-1.5 whitespace-nowrap ${
                        deck.loop
                          ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-300 font-semibold'
                          : 'border-[#1E2942] bg-[#070B12] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Repeat className="w-3.5 h-3.5" />
                      Repetir
                    </button>
                    <button
                      type="button"
                      onClick={() => onCommand('primary', { continuous: !deck.continuous })}
                      className={`flex-1 px-2.5 py-1.5 rounded-lg text-xs border inline-flex items-center justify-center gap-1.5 whitespace-nowrap ${
                        deck.continuous
                          ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-300 font-semibold'
                          : 'border-[#1E2942] bg-[#070B12] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <ListMusic className="w-3.5 h-3.5" />
                      Continuo
                    </button>
                    <button
                      type="button"
                      onClick={ctrl.toggleShuffle}
                      className={`px-2.5 py-1.5 rounded-lg text-xs border inline-flex items-center justify-center gap-1 whitespace-nowrap ${
                        ctrl.shuffled
                          ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-300 font-semibold'
                          : 'border-[#1E2942] bg-[#070B12] text-slate-400 hover:text-slate-200'
                      }`}
                      title="Modo Aleatorio"
                    >
                      <Shuffle className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <select
                    value={deck.fadeMs}
                    onChange={(e) => onCommand('primary', { fadeMs: Number(e.target.value) })}
                    className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-1.5 text-xs text-slate-200"
                    title="Duración de fundido (Fade)"
                  >
                    <option value={200}>Fundido 200ms</option>
                    <option value={800}>Fundido 800ms</option>
                    <option value={1500}>Fundido 1.5s</option>
                    <option value={3000}>Fundido 3.0s</option>
                  </select>

                  <div className="flex items-center gap-2">
                    <Speaker className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <select
                      value={deck.outputDeviceId}
                      onChange={(e) => {
                        const chosen = ctrl.outputs.find((o) => o.deviceId === e.target.value);
                        onCommand('primary', {
                          outputDeviceId: e.target.value,
                          outputDeviceLabel: chosen?.label || 'Salida Personalizada',
                        });
                      }}
                      className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 text-xs text-slate-200 truncate"
                    >
                      {ctrl.outputs.map((o) => (
                        <option key={o.deviceId} value={o.deviceId}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <label className="inline-flex items-center justify-center gap-2 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-500/20 cursor-pointer whitespace-nowrap">
                    <Upload className="w-3.5 h-3.5" />
                    {ctrl.uploading ? 'Subiendo...' : 'Subir MP3 / WAV / AAC'}
                    <input
                      type="file"
                      accept="audio/mpeg,audio/wav,audio/aac,audio/*"
                      className="hidden"
                      onChange={handleUploadAudio}
                    />
                  </label>
                </div>
              </div>
            )}

            {openDrawer === 'playlists' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-52 overflow-y-auto pr-1">
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-slate-400">Listas del Servicio</div>
                  {ctrl.playlists.map((pl) => (
                    <div
                      key={pl.id}
                      className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-100 truncate">{pl.name}</div>
                        <div className="text-[11px] text-slate-400">
                          {pl.category} · {pl.items?.length || 0} pistas
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onCommand('primary', {
                            playlistId: pl.id,
                            playlistName: pl.name,
                            queue: pl.items || [],
                            currentTrack: pl.items?.[0] || null,
                            status: 'playing',
                          });
                          setOpenDrawer('none');
                        }}
                        className="px-2.5 py-1 rounded bg-cyan-500 text-[11px] font-semibold text-slate-950 hover:bg-cyan-400 shrink-0"
                      >
                        Reproducir
                      </button>
                    </div>
                  ))}
                  {ctrl.playlists.length === 0 && (
                    <p className="text-xs text-slate-400">Sin listas registradas.</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-slate-400">Pistas en Firebase y Locales</span>
                    <label className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-300 hover:text-cyan-200 cursor-pointer">
                      <Upload className="w-3 h-3" />
                      {ctrl.uploading ? 'Subiendo...' : 'Subir audio'}
                      <input
                        type="file"
                        accept="audio/mpeg,audio/wav,audio/aac,audio/*"
                        className="hidden"
                        onChange={handleUploadAudio}
                      />
                    </label>
                  </div>
                  {ctrl.audioAssets.map((a) => {
                    const isOfflineReady =
                      ctrl.offlineAssetIds.has(a.id) || (a.url ? ctrl.offlineAssetUrls.has(a.url) : false);
                    const isCaching = ctrl.cachingAssetId === a.id;
                    const isLocalOnlyTrack = Boolean(a.url?.startsWith(LOCAL_ONLY_MEDIA_PREFIX));
                    const canCacheAudio = Boolean(
                      a.url &&
                        (/^https?:\/\//i.test(a.url) || a.url.startsWith(CLOUD_CHUNKED_MEDIA_PREFIX))
                    );
                    const audioSourceLabel = isLocalOnlyTrack
                      ? 'Solo este navegador'
                      : a.source_type === 'firebase'
                      ? 'Firebase Nube'
                      : 'Local';
                    return (
                      <div
                        key={a.id}
                        className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-slate-100 truncate">{a.title}</div>
                          <div className="text-[11px] text-slate-400 font-mono-tabular truncate">
                            {audioSourceLabel}
                            {a.file_size > 0 ? ` · ${formatBytesCompact(a.file_size)}` : ''}
                            {isOfflineReady ? ' · Offline listo' : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {canCacheAudio && (
                            <button
                              type="button"
                              disabled={isCaching}
                              onClick={() =>
                                isOfflineReady ? ctrl.removeAudioOffline(a) : ctrl.cacheAudioOffline(a)
                              }
                              className={`px-2 py-1 rounded text-[11px] border whitespace-nowrap ${
                                isOfflineReady
                                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                                  : 'border-[#1E2942] bg-[#151D2E] text-slate-300 hover:border-cyan-500/40 hover:text-white'
                              }`}
                              title={
                                isOfflineReady
                                  ? 'Copia offline guardada en este navegador (clic para liberar)'
                                  : 'Guardar copia offline en este navegador'
                              }
                            >
                              {isCaching ? 'Guardando...' : isOfflineReady ? 'Offline listo' : 'Guardar offline'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              onCommand('primary', {
                                currentTrack: {
                                  id: a.id,
                                  title: a.title,
                                  artist: audioSourceLabel,
                                  category: 'general',
                                  url: a.url,
                                  durationSec: a.duration_sec || 180,
                                },
                                status: 'playing',
                              });
                              setOpenDrawer('none');
                            }}
                            className="px-2.5 py-1 rounded bg-cyan-500 text-[11px] font-semibold text-slate-950 hover:bg-cyan-400 shrink-0"
                          >
                            Sonar
                          </button>
                          <button
                            type="button"
                            onClick={() => void ctrl.deleteAudioAsset(a)}
                            className="p-1.5 rounded border border-[#1E2942] bg-[#151D2E] text-slate-400 hover:text-red-300 hover:border-red-500/40"
                            title="Eliminar audio"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                  {ctrl.audioAssets.length === 0 && (
                    <p className="text-xs text-slate-400">No hay audios subidos aún.</p>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Slim Global Audio Bar (Essential controls only) */}
      <div className="max-w-[1600px] mx-auto px-4 md:px-6 h-12 flex items-center justify-between gap-4">
        {/* Left: Track Info & Status */}
        <button
          type="button"
          onClick={() => setOpenDrawer((d) => (d === 'playlists' ? 'none' : 'playlists'))}
          className="flex items-center gap-2.5 min-w-0 max-w-[260px] text-left rounded-md px-2 py-1 hover:bg-[#151D2E] transition-colors"
          title="Seleccionar lista o pista local"
        >
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              isPlaying ? 'bg-emerald-400' : 'bg-slate-500'
            }`}
          />
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-100 truncate">
              {deck.currentTrack?.title || 'Sin pista seleccionada'}
            </div>
            <div className="text-[10px] text-slate-400 truncate hidden sm:block">
              Audio · {statusLabel}
            </div>
          </div>
        </button>

        {/* Center: Essential Transport */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => ctrl.stepTrack(-1)}
            className="p-1.5 rounded-md border border-[#1E2942] bg-[#151D2E] text-slate-300 hover:text-white hover:border-cyan-500/40"
            title="Pista anterior"
          >
            <SkipBack className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onCommand('primary', { status: isPlaying ? 'paused' : 'playing' })}
            className="w-8 h-8 rounded-full inline-flex items-center justify-center bg-cyan-500 hover:bg-cyan-400 text-slate-950 transition-colors"
            title={isPlaying ? 'Pausar audio' : 'Reproducir audio'}
          >
            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
          </button>
          <button
            type="button"
            onClick={() => onCommand('primary', { status: 'stopped' })}
            className="p-1.5 rounded-md border border-[#1E2942] bg-[#151D2E] text-slate-300 hover:text-red-300 hover:border-red-500/40"
            title="Detener audio"
          >
            <Square className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => ctrl.stepTrack(1)}
            className="p-1.5 rounded-md border border-[#1E2942] bg-[#151D2E] text-slate-300 hover:text-white hover:border-cyan-500/40"
            title="Siguiente pista"
          >
            <SkipForward className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Right: Master Volume + Listas / Ajustes */}
        <div className="flex items-center gap-2.5 shrink-0">
          <div className="hidden sm:flex items-center gap-2">
            <button
              type="button"
              onClick={() => onCommand('primary', { muted: !deck.muted })}
              className={`p-1 rounded transition-colors ${
                deck.muted ? 'text-red-400' : 'text-slate-300 hover:text-white'
              }`}
              title={deck.muted ? 'Activar volumen' : 'Silenciar volumen'}
            >
              {deck.muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              value={deck.volume}
              onChange={(e) => onCommand('primary', { volume: Number(e.target.value) })}
              aria-label="Volumen"
              className="w-24 md:w-32 accent-cyan-500 cursor-pointer"
            />
            <span className="font-mono-tabular text-xs font-medium text-slate-300 w-9 text-right">
              {deck.volume}%
            </span>
          </div>

          <button
            type="button"
            onClick={() => setOpenDrawer((d) => (d === 'playlists' ? 'none' : 'playlists'))}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              openDrawer === 'playlists'
                ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200'
                : 'border-[#1E2942] bg-[#151D2E] text-slate-200 hover:border-cyan-500/40'
            }`}
            title="Listas musicales y pistas locales"
          >
            <ListMusic className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Listas</span>
          </button>

          <button
            type="button"
            onClick={() => setOpenDrawer((d) => (d === 'settings' ? 'none' : 'settings'))}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              openDrawer === 'settings'
                ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200'
                : 'border-[#1E2942] bg-[#151D2E] text-slate-200 hover:border-cyan-500/40'
            }`}
            title="Ajustes de salida de audio"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Ajustes</span>
          </button>
        </div>
      </div>
    </div>
  );
};
