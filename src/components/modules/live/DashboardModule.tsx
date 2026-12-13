import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  ExternalLink,
  Image as ImageIcon,
  Monitor,
  Music,
  Pause,
  Play,
  Radio,
  SkipBack,
  SkipForward,
  Snowflake,
  Tv,
} from 'lucide-react';
import { formatTime12h } from '../../../../shared/timeFormat';
import {
  DEFAULT_SANCTUARY_BACKDROP_URL,
  PRESENTATION_SANCTUARY_BACKDROP_URL,
  isVideoAssetUrl,
} from '../../../../shared/mediaSanitizers';
import {
  EVENT_STATUS_LABELS_ES,
  LiveBroadcastState,
  ProjectionMode,
  STAGE_PROFILE_LABELS_ES,
  SlideRenderMode,
  parseSlideCanvasJson,
} from '../../../../shared/types';
import { apiFetch, resolveAssetUrl } from '../../../services/api';
import { ResolvedMediaBackdrop, ResolvedMediaImg } from '../../MediaUploadFeedback';
import { getSurfaceHref } from '../../../utils/surfaceRoute';
import { chunkSongSections } from '../../../utils/songLyrics';
import { SlideCanvasRenderer } from '../../presentations/SlideCanvasRenderer';
import type { ConsoleAudioController } from '../../../hooks/useConsoleAudio';
import { PreviewVideoMonitor, buildBackdropPool, formatVideoTime } from './shared';

export const DashboardModule: React.FC<{
  liveState: LiveBroadcastState | null;
  onNavigate: (mod: string, eventId?: string) => void;
  onSendProjection?: (p: Record<string, unknown>) => void;
  onSetMode?: (m: ProjectionMode) => void;
  onTimerAction?: (action: 'start' | 'pause' | 'reset' | 'create' | 'delete', data: Record<string, unknown>) => void;
  audio?: ConsoleAudioController;
  events?: any[];
  selectedEventId?: string;
}> = ({ liveState, onNavigate, onSendProjection, onSetMode, onTimerAction, events = [], selectedEventId }) => {
  const [dash, setDash] = useState<any>(null);
  const [songs, setSongs] = useState<any[]>([]);
  const [presentations, setPresentations] = useState<any[]>([]);
  const [mediaAssets, setMediaAssets] = useState<any[]>([]);
  const [showBgPicker, setShowBgPicker] = useState(false);

  useEffect(() => {
    apiFetch('/api/dashboard').then(setDash).catch(() => {});
    apiFetch('/api/songs').then((rows) => setSongs(Array.isArray(rows) ? rows : [])).catch(() => {});
    apiFetch('/api/presentations')
      .then((rows) => setPresentations(Array.isArray(rows) ? rows : []))
      .catch(() => {});
    apiFetch('/api/media')
      .then((rows) => setMediaAssets(Array.isArray(rows) ? rows : []))
      .catch(() => {});
  }, []);

  const proj = liveState?.projection;
  const obs = liveState?.obs;
  const stage = liveState?.stage;
  const connectedSurfaces = liveState?.connectedSurfaces;

  const modeLabel =
    proj?.mode === 'blackout'
      ? 'Pantalla Negra'
      : proj?.mode === 'live'
      ? 'En Vivo'
      : proj?.mode === 'logo'
      ? 'Logo CDC'
      : proj?.mode === 'freeze'
      ? 'Congelado'
      : proj?.mode === 'clear_text'
      ? 'Solo Fondo'
      : 'En Espera';

  const projOnlineCount = connectedSurfaces?.projection ?? 0;
  const obsOnlineCount = connectedSurfaces?.obs ?? 0;
  const stageOnlineCount = connectedSurfaces?.stage ?? 0;

  const activeTimer = stage?.timers?.[0] || null;
  const timerFormatted = activeTimer ? formatVideoTime(activeTimer.remainingSec) : null;

  const toEventMs = (ev: any) => {
    if (!ev?.event_date) return Number.NaN;
    const timePart = (ev.event_time || '00:00').slice(0, 5);
    return new Date(`${ev.event_date}T${timePart}:00`).getTime();
  };

  const selectSmartNextEvent = () => {
    const nowMs = Date.now();
    const activeGraceMs = 90 * 60 * 1000;
    const pool = events.length > 0 ? events : Array.isArray(dash?.upcomingEvents) ? dash.upcomingEvents : [];
    const nonArchived = pool.filter((e: any) => e && e.status !== 'archived');

    if (selectedEventId) {
      const explicitSelected = nonArchived.find((e: any) => e.id === selectedEventId);
      if (explicitSelected) return explicitSelected;
    }

    const liveLinked = proj?.activeEventId
      ? nonArchived.find((e: any) => e.id === proj.activeEventId)
      : null;

    const liveStatusEvents = nonArchived.filter((e: any) => e.status === 'live');
    if (liveLinked?.status === 'live') return liveLinked;
    if (liveStatusEvents.length > 0) return liveStatusEvents[0];

    const upcomingApproved = nonArchived
      .filter((e: any) => {
        if (e.status !== 'approved') return false;
        const ms = toEventMs(e);
        return Number.isFinite(ms) ? ms >= nowMs - activeGraceMs : true;
      })
      .sort((a: any, b: any) => toEventMs(a) - toEventMs(b));
    if (upcomingApproved.length > 0) {
      if (liveLinked && upcomingApproved.some((e: any) => e.id === liveLinked.id)) {
        return liveLinked;
      }
      return upcomingApproved[0];
    }

    if (liveLinked && liveLinked.status === 'approved') return liveLinked;

    const upcomingDraft = nonArchived
      .filter((e: any) => {
        const ms = toEventMs(e);
        return Number.isFinite(ms) ? ms >= nowMs - activeGraceMs : true;
      })
      .sort((a: any, b: any) => toEventMs(a) - toEventMs(b));
    if (upcomingDraft.length > 0) return upcomingDraft[0];

    const pastApproved = nonArchived
      .filter((e: any) => e.status === 'approved')
      .sort((a: any, b: any) => toEventMs(b) - toEventMs(a));
    if (pastApproved.length > 0) return pastApproved[0];

    return liveLinked || nonArchived[0] || pool[0] || null;
  };

  const activeEvent = selectSmartNextEvent();

  const nextSongHint =
    proj?.nextItemTitle ||
    activeEvent?.items?.find((it: any) => it.item_type === 'song')?.title ||
    songs[0]?.title ||
    'Sin canción programada';

  const nextVerseHint =
    proj?.nextLabel ||
    (proj?.itemType === 'bible' && proj?.reference ? proj.reference : null) ||
    activeEvent?.items?.find((it: any) => it.item_type === 'bible')?.title ||
    'Sin cita programada';

  const handleStepActiveSlide = (dir: 1 | -1) => {
    if (!onSendProjection || !proj) return;
    if (proj.itemType === 'song' && proj.itemId) {
      const song = songs.find((s) => s.id === proj.itemId);
      if (song) {
        const chunks = chunkSongSections(song.sections || [], proj.lyricsSplitMode || 'full');
        const nextIdx = Math.max(0, Math.min(chunks.length - 1, (proj.slideIndex || 0) + dir));
        const cur = chunks[nextIdx] || chunks[0];
        const nxt = chunks[nextIdx + 1];
        if (!cur) return;
        const resolvedBg = song.background_url || proj.backgroundUrl || DEFAULT_SANCTUARY_BACKDROP_URL;
        onSendProjection({
          mode: 'live',
          itemType: 'song',
          itemId: song.id,
          title: song.title,
          subtitle: song.author || '',
          content: cur.lyrics || song.title,
          chords: cur.chords || '',
          sectionLabel: cur.label || '',
          reference: '',
          slideIndex: nextIdx,
          totalSlides: Math.max(1, chunks.length),
          nextLabel: nxt?.label || 'Fin de canción',
          nextContent: nxt?.lyrics || '',
          backgroundUrl: resolvedBg,
          backgroundMediaType: isVideoAssetUrl(resolvedBg)
            ? 'video'
            : proj.backgroundMediaType || 'image',
          mediaType: 'image',
          mediaUrl: '',
          youtubeId: '',
        });
        return;
      }
    }
    if (proj.itemType === 'slide' && proj.itemId) {
      const pres = presentations.find((p) => p.id === proj.itemId);
      if (pres) {
        const slides = pres.slides || [];
        const nextIdx = Math.max(0, Math.min(slides.length - 1, (proj.slideIndex || 0) + dir));
        const cur = slides[nextIdx];
        const nxt = slides[nextIdx + 1];
        if (!cur) return;
        const curCanvas = parseSlideCanvasJson(cur.canvas_json);
        const curRenderMode: SlideRenderMode =
          cur.render_mode === 'image_slide' && cur.slide_image_url
            ? 'image_slide'
            : cur.render_mode === 'canvas' || curCanvas
            ? 'canvas'
            : 'text';
        const isCurVisual = curRenderMode === 'image_slide' || curRenderMode === 'canvas';
        const isNxtVisual =
          nxt &&
          ((nxt.render_mode === 'image_slide' && Boolean(nxt.slide_image_url)) ||
            nxt.render_mode === 'canvas' ||
            Boolean(parseSlideCanvasJson(nxt.canvas_json)));
        const nextBg =
          curRenderMode === 'image_slide'
            ? cur.slide_image_url
            : cur.background_url || proj.backgroundUrl || PRESENTATION_SANCTUARY_BACKDROP_URL;
        onSendProjection({
          mode: 'live',
          itemType: 'slide',
          itemId: pres.id,
          title: cur.title || pres.title,
          subtitle: isCurVisual ? '' : pres.title,
          content: isCurVisual ? '' : cur.body || '',
          chords: '',
          reference: '',
          sectionLabel: cur.title || `Diapositiva ${nextIdx + 1}`,
          slideIndex: nextIdx,
          totalSlides: Math.max(1, slides.length),
          nextLabel: nxt?.title || 'Fin de presentación',
          nextContent: nxt && !isNxtVisual ? nxt.body || '' : '',
          backgroundUrl: nextBg,
          backgroundMediaType: isVideoAssetUrl(nextBg) ? 'video' : 'image',
          slideRenderMode: curRenderMode,
          slideImageUrl: curRenderMode === 'image_slide' ? cur.slide_image_url || '' : '',
          slideCanvas: curRenderMode === 'canvas' ? curCanvas : null,
          mediaType: 'none',
          mediaUrl: '',
          youtubeId: '',
        });
        return;
      }
    }
    onNavigate('projection');
  };

  const backdropPool = buildBackdropPool(mediaAssets);

  return (
    <div className="space-y-3">
      {/* 1-3: Estado de Proyección, Transmisión OBS y Pantalla de Tarima */}
      <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[#1E2942]">
        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('projection')}
            className="flex items-center gap-3 min-w-0 text-left group"
          >
            <div className="w-9 h-9 rounded-lg border border-[#1E2942] bg-[#151D2E] flex items-center justify-center shrink-0">
              <Monitor className="w-4 h-4 text-cyan-400" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white group-hover:text-cyan-300 transition-colors">
                Estado de Proyección
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-xs">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    proj?.mode === 'blackout'
                      ? 'bg-red-500'
                      : proj?.mode === 'live' || projOnlineCount > 0
                      ? 'bg-emerald-400'
                      : 'bg-slate-500'
                  }`}
                />
                <span
                  className={`truncate ${
                    proj?.mode === 'blackout'
                      ? 'text-red-300'
                      : proj?.mode === 'live' || projOnlineCount > 0
                      ? 'text-emerald-400'
                      : 'text-slate-400'
                  }`}
                >
                  {modeLabel}
                  {projOnlineCount > 0 ? ` · ${projOnlineCount} conectada` : ''}
                </span>
              </div>
            </div>
          </button>
          <a
            href={getSurfaceHref('projection')}
            target="cdc_projection_screen"
            rel="noopener noreferrer"
            className="text-xs font-medium text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
          >
            Abrir <ExternalLink className="w-3 h-3" />
          </a>
        </div>

        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('obs')}
            className="flex items-center gap-3 min-w-0 text-left group"
          >
            <div className="w-9 h-9 rounded-lg border border-[#1E2942] bg-[#151D2E] flex items-center justify-center shrink-0">
              <Radio className="w-4 h-4 text-cyan-400" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white group-hover:text-cyan-300 transition-colors">
                Transmisión OBS
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-xs">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    obsOnlineCount > 0 || obs?.visible ? 'bg-emerald-400' : 'bg-slate-500'
                  }`}
                />
                <span
                  className={`truncate ${
                    obsOnlineCount > 0 || obs?.visible ? 'text-emerald-400' : 'text-slate-400'
                  }`}
                >
                  {obs?.visible ? 'Capa visible' : 'Capa oculta'}
                  {obsOnlineCount > 0 ? ` · ${obsOnlineCount} en línea` : ''}
                </span>
              </div>
            </div>
          </button>
          <a
            href={getSurfaceHref('obs')}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs font-medium text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
          >
            Abrir <ExternalLink className="w-3 h-3" />
          </a>
        </div>

        <div className="px-3.5 py-2.5 flex items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={() => onNavigate('stage')}
            className="flex items-center gap-3 min-w-0 text-left group"
          >
            <div className="w-9 h-9 rounded-lg border border-[#1E2942] bg-[#151D2E] flex items-center justify-center shrink-0">
              <Tv className="w-4 h-4 text-cyan-400" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white group-hover:text-cyan-300 transition-colors">
                Pantalla de Tarima
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-xs">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    stageOnlineCount > 0 || activeTimer?.running ? 'bg-emerald-400' : 'bg-slate-500'
                  }`}
                />
                <span
                  className={`truncate ${
                    stageOnlineCount > 0 || activeTimer?.running ? 'text-emerald-400' : 'text-slate-400'
                  }`}
                >
                  {STAGE_PROFILE_LABELS_ES[stage?.activeProfile || 'pastor']}
                  {stageOnlineCount > 0 ? ` · ${stageOnlineCount} activa` : ''}
                </span>
              </div>
            </div>
          </button>
          <a
            href={getSurfaceHref('stage')}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs font-medium text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
          >
            Abrir <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      </div>

      {/* 4-6: Vista previa de proyección + Próximo contenido + Accesos rápidos */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
        <div className="lg:col-span-7 rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="font-display text-sm font-semibold text-white">Vista Previa de Proyección</h2>
              <p className="text-xs text-slate-400 truncate">
                {proj?.title || 'CDC Media Center · En Espera'}
                {proj?.sectionLabel ? ` · ${proj.sectionLabel}` : ''}
              </p>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <span
                className={`text-xs font-medium ${
                  proj?.mode === 'blackout'
                    ? 'text-red-400'
                    : proj?.mode === 'live'
                    ? 'text-emerald-400'
                    : 'text-slate-400'
                }`}
              >
                {modeLabel}
              </span>
              <a
                href={getSurfaceHref('projection')}
                target="cdc_projection_screen"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E2942] bg-[#151D2E] px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/40 whitespace-nowrap"
              >
                Abrir pantalla <ExternalLink className="w-3 h-3 text-cyan-400" />
              </a>
            </div>
          </div>

          <div
            onClick={() => onNavigate('projection')}
            className="relative aspect-video rounded-lg overflow-hidden border border-[#1E2942] bg-[#070B12] flex items-center justify-center p-4 text-center cursor-pointer group"
          >
            {proj?.mode !== 'logo' &&
            proj?.itemType === 'slide' &&
            proj?.slideRenderMode === 'image_slide' &&
            (proj?.slideImageUrl || proj?.backgroundUrl) ? (
              <ResolvedMediaImg
                src={resolveAssetUrl(proj.slideImageUrl || proj.backgroundUrl)}
                assetId={proj.itemId}
                alt={proj.title || 'Diapositiva'}
                style={{ filter: `brightness(${(proj?.bgBrightness ?? 100) / 100})` }}
                className="absolute inset-0 w-full h-full object-contain bg-black"
              />
            ) : proj?.mode !== 'logo' &&
              proj?.itemType === 'slide' &&
              proj?.slideRenderMode === 'canvas' ? (
              <div className="absolute inset-0 bg-black flex items-center justify-center">
                {proj?.slideCanvas ? (
                  <SlideCanvasRenderer canvas={proj.slideCanvas} className="w-full h-full pointer-events-none" />
                ) : null}
              </div>
            ) : (
              <>
                {proj?.mode !== 'logo' && proj?.mediaType === 'youtube' && proj?.youtubeId ? (
                  <img
                    src={`https://img.youtube.com/vi/${encodeURIComponent(proj.youtubeId)}/hqdefault.jpg`}
                    alt="Vista previa YouTube"
                    referrerPolicy="no-referrer"
                    style={{ filter: `brightness(${(proj?.bgBrightness ?? 100) / 100})` }}
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                ) : proj?.mode !== 'logo' && proj?.mediaType === 'video' && proj?.mediaUrl ? (
                  <PreviewVideoMonitor
                    src={resolveAssetUrl(proj.mediaUrl)}
                    assetId={proj.itemId}
                    playing={proj.videoPlaying !== false}
                    loop={Boolean(proj.videoLoop)}
                    brightness={proj?.bgBrightness ?? 100}
                    positionSec={proj.videoPositionSec}
                  />
                ) : (
                  <ResolvedMediaBackdrop
                    src={resolveAssetUrl(proj?.backgroundUrl || DEFAULT_SANCTUARY_BACKDROP_URL)}
                    assetId={proj?.itemId}
                    mediaType={proj?.backgroundMediaType}
                    alt="Monitor de proyección"
                    style={{ filter: `brightness(${(proj?.bgBrightness ?? 100) / 100})` }}
                    className="absolute inset-0 w-full h-full object-cover"
                  />
                )}

                {proj?.mediaType !== 'youtube' &&
                  !(proj?.mediaType === 'video' && !proj?.content) &&
                  !(proj?.itemType === 'slide' && !proj?.content?.trim()) && (
                    <div
                      className="absolute inset-0 pointer-events-none"
                      style={{ backgroundColor: `rgba(7, 11, 18, ${(proj?.bgDarkness ?? 52) / 100})` }}
                    />
                  )}

                {proj?.mode === 'logo' ? (
                  <div className="relative z-10 space-y-1">
                    <p className="font-serif-crest text-xl font-bold text-white">Casa de Campeones</p>
                    <p className="text-xs text-slate-300">Adoración · Palabra · Vida</p>
                  </div>
                ) : proj?.itemType === 'image' && !proj?.content ? null : proj?.mediaType === 'youtube' ||
                  proj?.mediaType === 'video' ? (
                  <div className="absolute bottom-3 left-3 right-3 z-10 rounded-lg bg-black/80 border border-white/10 px-3 py-1.5 text-xs font-medium text-white truncate text-left">
                    {proj.mediaType === 'youtube' ? 'YouTube' : 'Video'} · {proj.videoPlaying === false ? 'Pausado' : 'En vivo'} · {proj.title}
                  </div>
                ) : proj?.mode !== 'clear_text' &&
                  (proj?.itemType !== 'slide' || Boolean(proj?.content && proj.content.trim())) ? (
                  <div className="relative z-10 space-y-2 max-w-[90%]">
                    <p
                      className="text-lg sm:text-xl font-bold leading-snug line-clamp-4 whitespace-pre-line"
                      style={{
                        fontFamily: proj?.fontFamily || 'Outfit',
                        color: proj?.textColor || '#FFFFFF',
                        textTransform: proj?.textTransform || 'none',
                      }}
                    >
                      {proj?.content ||
                        (proj?.itemType === 'slide' ? '' : proj?.title) ||
                        'CDC Media Center · Listo para proyectar'}
                    </p>
                    {proj?.reference && <p className="text-xs font-medium text-cyan-300">{proj.reference}</p>}
                  </div>
                ) : null}
              </>
            )}

            {proj?.mode === 'blackout' && (
              <div className="absolute inset-0 z-20 bg-black flex items-center justify-center">
                <p className="text-sm font-bold tracking-wide text-red-400">PANTALLA NEGRA</p>
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 space-y-4">
          <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-white">Próximo Contenido Programado</h2>
              <button
                type="button"
                onClick={() => onNavigate('events')}
                className="text-xs font-medium text-cyan-300 hover:text-cyan-200 whitespace-nowrap"
              >
                Planificación →
              </button>
            </div>

            <div className="rounded-lg border border-[#1E2942] bg-[#070B12] divide-y divide-[#1E2942]">
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                <span className="text-xs text-slate-400 shrink-0">Servicio activo</span>
                <div className="min-w-0 text-right">
                  <div className="text-xs font-semibold text-white truncate">
                    {activeEvent?.name || 'Sin evento activo'}
                  </div>
                  {activeEvent && (
                    <div className="text-[11px] text-slate-400 font-mono-tabular truncate">
                      {activeEvent.event_date}
                      {activeEvent.event_time ? ` · ${formatTime12h(activeEvent.event_time)}` : ''}
                      {activeEvent.status ? ` · ${EVENT_STATUS_LABELS_ES[activeEvent.status] || activeEvent.status}` : ''}
                    </div>
                  )}
                </div>
              </div>
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                <span className="text-xs text-slate-400 flex items-center gap-1.5">
                  <Music className="w-3.5 h-3.5 text-cyan-400 shrink-0" /> Próxima canción
                </span>
                <span className="text-xs font-medium text-slate-100 truncate">{nextSongHint}</span>
              </div>
              <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                <span className="text-xs text-slate-400 flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-cyan-400 shrink-0" /> Próximo versículo
                </span>
                <span className="text-xs font-medium text-slate-100 truncate">{nextVerseHint}</span>
              </div>
              {activeTimer && timerFormatted && (
                <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                  <span className="text-xs text-slate-400 truncate">
                    Cronómetro · {activeTimer.label}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono-tabular text-sm font-bold text-white">{timerFormatted}</span>
                    {onTimerAction && (
                      <button
                        type="button"
                        onClick={() => onTimerAction(activeTimer.running ? 'pause' : 'start', { id: activeTimer.id })}
                        className="p-1.5 rounded-md border border-[#1E2942] bg-[#151D2E] text-cyan-300 hover:border-cyan-500/40"
                        title={activeTimer.running ? 'Pausar cronómetro' : 'Iniciar cronómetro'}
                      >
                        {activeTimer.running ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-semibold text-white">Accesos Rápidos</h2>
              {proj?.itemType && (
                <span className="text-xs font-mono-tabular text-slate-400">
                  Diapositiva {(proj.slideIndex ?? 0) + 1}/{Math.max(1, proj.totalSlides ?? 1)}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => onNavigate('projection')}
              className="w-full py-2.5 px-4 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Radio className="w-4 h-4" />
              Abrir Control en Vivo
            </button>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => handleStepActiveSlide(-1)}
                className="rounded-lg border border-[#1E2942] bg-[#151D2E] hover:border-cyan-500/40 px-3 py-2.5 flex items-center justify-center gap-1.5 text-xs font-medium text-slate-200 whitespace-nowrap"
              >
                <SkipBack className="w-3.5 h-3.5" />
                Anterior
              </button>

              <button
                type="button"
                onClick={() => handleStepActiveSlide(1)}
                className="rounded-lg border border-[#1E2942] bg-[#151D2E] hover:border-cyan-500/40 px-3 py-2.5 flex items-center justify-center gap-1.5 text-xs font-medium text-white whitespace-nowrap"
              >
                <SkipForward className="w-3.5 h-3.5 text-cyan-400" />
                Siguiente
              </button>

              <button
                type="button"
                onClick={() => onSetMode?.(proj?.mode === 'freeze' ? 'live' : 'freeze')}
                className={`rounded-lg border px-3 py-2.5 flex items-center justify-center gap-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  proj?.mode === 'freeze'
                    ? 'border-cyan-500 bg-cyan-500/15 text-cyan-300'
                    : 'border-[#1E2942] bg-[#151D2E] text-slate-200 hover:border-cyan-500/40'
                }`}
              >
                <Snowflake className="w-3.5 h-3.5 text-cyan-400" />
                Congelar
              </button>

              <button
                type="button"
                onClick={() => setShowBgPicker((v) => !v)}
                className={`rounded-lg border px-3 py-2.5 flex items-center justify-center gap-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  showBgPicker
                    ? 'border-cyan-500 bg-cyan-500/15 text-cyan-300'
                    : 'border-[#1E2942] bg-[#151D2E] text-slate-200 hover:border-cyan-500/40'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5 text-cyan-400" />
                Fondo
              </button>

              <button
                type="button"
                onClick={() => onSetMode?.(proj?.mode === 'logo' ? 'live' : 'logo')}
                className={`rounded-lg border px-3 py-2.5 flex items-center justify-center gap-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  proj?.mode === 'logo'
                    ? 'border-cyan-500 bg-cyan-500/15 text-cyan-300'
                    : 'border-[#1E2942] bg-[#151D2E] text-slate-200 hover:border-cyan-500/40'
                }`}
              >
                Logo CDC
              </button>

              <button
                type="button"
                onClick={() => onSetMode?.(proj?.mode === 'blackout' ? 'live' : 'blackout')}
                className={`rounded-lg border px-3 py-2.5 flex items-center justify-center gap-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                  proj?.mode === 'blackout'
                    ? 'border-red-500 bg-red-600 text-white'
                    : 'border-red-500/40 bg-red-500/10 text-red-300 hover:bg-red-500/20'
                }`}
              >
                Pantalla Negra
              </button>
            </div>

            {showBgPicker && (
              <div className="pt-2.5 border-t border-[#1E2942]">
                <div className="flex items-center justify-between mb-2 text-xs text-slate-400">
                  <span>Seleccionar fondo rápido ({backdropPool.length})</span>
                  <button type="button" onClick={() => setShowBgPicker(false)} className="text-slate-400 hover:text-white">
                    Cerrar
                  </button>
                </div>
                <div className="grid grid-cols-4 sm:grid-cols-5 gap-1.5 max-h-44 overflow-y-auto pr-0.5">
                  {backdropPool.map((bg) => (
                    <button
                      key={bg.id}
                      type="button"
                      onClick={() => {
                        onSendProjection?.({
                          backgroundUrl: bg.url,
                          backgroundMediaType: bg.mediaType,
                          mediaType: 'image',
                          mediaUrl: '',
                          youtubeId: '',
                          videoPlaying: false,
                        });
                        setShowBgPicker(false);
                      }}
                      className="relative aspect-video rounded-md overflow-hidden border border-[#1E2942] hover:border-cyan-400 bg-black"
                      title={bg.title}
                    >
                      <ResolvedMediaBackdrop
                        src={resolveAssetUrl(bg.url)}
                        assetId={bg.id}
                        mediaType={bg.mediaType}
                        alt={bg.title}
                        className="w-full h-full object-cover"
                      />
                      {bg.mediaType === 'video' && (
                        <span className="absolute top-0.5 right-0.5 rounded bg-black/75 px-1 text-[8px] font-semibold text-cyan-300">
                          Video
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
