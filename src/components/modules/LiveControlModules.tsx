import React, { useEffect, useRef, useState } from 'react';
import {
  AlignLeft,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Bell,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  Download,
  Eye,
  EyeOff,
  ExternalLink,
  Image as ImageIcon,
  LayoutGrid,
  Loader2,
  Monitor,
  Music,
  Palette,
  Pause,
  Play,
  Plus,
  Power,
  Radio,
  Repeat,
  RotateCcw,
  Search,
  Send,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Snowflake,
  Trash2,
  Tv,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { formatClock12h, formatTime12h } from '../../../shared/timeFormat';
import { apiFetch, loadOfflineSnapshot, resolveAssetUrl, saveOfflineSnapshot } from '../../services/api';
import { getSurfaceAbsoluteUrl, getSurfaceHref } from '../../utils/surfaceRoute';
import { chunkSongSections } from '../../utils/songLyrics';
import {
  formatObsLines,
  getObsBiblicalReference,
  getObsFontWeightCss,
  shouldShowObsOverlay,
} from '../../utils/obsFormat';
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
  downloadFullBibleVersion,
  getAllCachedVersionStats,
  getRememberedBibleVersionCode,
  recordBibleVersionChoice,
  searchBiblePhrasesOffline,
  subscribeBibleCacheUpdates,
} from '../../services/bibleCache';
import { EventResourcePicker } from '../EventResourcePicker';
import type { ConsoleAudioController } from '../../hooks/useConsoleAudio';
import { SlideCanvasRenderer } from '../presentations/SlideCanvasRenderer';
import {
  AUDIT_ACTION_LABELS_ES,
  DEFAULT_STAGE_MARQUEE_SPEED_SEC,
  ENTITY_TYPE_LABELS_ES,
  EVENT_STATUS_LABELS_ES,
  ITEM_TYPE_LABELS_ES,
  LiveBroadcastState,
  LyricsSplitMode,
  ObsStyleConfig,
  PROJECTION_FONT_OPTIONS,
  ProjectionFontFamily,
  ProjectionMode,
  ProjectionTextAlign,
  ProjectionTextBackdrop,
  ProjectionTextPosition,
  ProjectionTextTransform,
  ProjectionTransition,
  STAGE_MARQUEE_PRESETS,
  STAGE_PRESET_MESSAGES,
  STAGE_PROFILE_LABELS_ES,
  SlideRenderMode,
  StageProfile,
  TRANSITION_LABELS_ES,
  VideoCommandAction,
  extractSlideSummaryText,
  parseSlideCanvasJson,
} from '../../../shared/types';

function formatVideoTime(sec?: number): string {
  const s = Math.max(0, Math.floor(sec || 0));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

const PreviewVideoMonitor: React.FC<{
  src: string;
  playing?: boolean;
  loop?: boolean;
  brightness?: number;
  positionSec?: number;
}> = ({ src, playing = true, loop = false, brightness = 100, positionSec }) => {
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (playing) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  }, [playing, src]);

  useEffect(() => {
    const v = ref.current;
    if (!v || typeof positionSec !== 'number') return;
    if (Math.abs((v.currentTime || 0) - positionSec) > 2.2) {
      try {
        v.currentTime = positionSec;
      } catch {
        // ignore before metadata load
      }
    }
  }, [positionSec]);

  return (
    <video
      ref={ref}
      src={src}
      autoPlay={playing}
      muted
      loop={loop}
      playsInline
      onCanPlay={() => {
        const v = ref.current;
        if (v && playing && v.paused) {
          v.play().catch(() => {});
        }
      }}
      style={{ filter: `brightness(${brightness / 100})` }}
      className="absolute inset-0 w-full h-full object-contain bg-black transition-[filter] duration-200"
    />
  );
};

const BUNDLED_SANCTUARY_BACKDROPS = [
  {
    id: 'bk-cielo-lago',
    title: 'Cielo Nocturno y Lago',
    url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif',
  },
  {
    id: 'bk-via-lactea',
    title: 'Vía Láctea en las Montañas',
    url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__1__e4f6adaf.jfif',
  },
  {
    id: 'bk-oceano-amanecer',
    title: 'Océano al Amanecer',
    url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__2__c2145bbb.jfif',
  },
  {
    id: 'bk-bokeh-dorado',
    title: 'Destellos Dorados Bokeh',
    url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__3__7f1715bc.jfif',
  },
];

// ---------------- 1. DASHBOARD MODULE (MINIMALIST OPERATIONAL SUMMARY) ----------------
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

    // 1. Live event linked to projection (only if not archived)
    const liveLinked = proj?.activeEventId
      ? nonArchived.find((e: any) => e.id === proj.activeEventId)
      : null;

    // 2. Any event currently marked 'live'
    const liveStatusEvents = nonArchived.filter((e: any) => e.status === 'live');
    if (liveLinked?.status === 'live') return liveLinked;
    if (liveStatusEvents.length > 0) return liveStatusEvents[0];

    // 3. Closest upcoming 'approved' event (not already past)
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

    // 4. If projection is operating a non-archived approved event from today, keep it
    if (liveLinked && liveLinked.status === 'approved') return liveLinked;

    // 5. Fallback: upcoming draft, then most recent approved, then non-archived, then any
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
          backgroundUrl: song.background_url || proj.backgroundUrl,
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
          backgroundUrl:
            curRenderMode === 'image_slide'
              ? cur.slide_image_url
              : cur.background_url || proj.backgroundUrl || BUNDLED_SANCTUARY_BACKDROPS[1].url,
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

  const backdropPool = (() => {
    const combined = [
      ...mediaAssets
        .filter((m) => m.media_type === 'image')
        .map((img) => ({ id: img.id, title: img.title, url: img.url })),
      ...BUNDLED_SANCTUARY_BACKDROPS,
    ];
    const seen = new Set<string>();
    return combined.filter((item) => {
      if (!item.url || seen.has(item.url)) return false;
      seen.add(item.url);
      return true;
    });
  })();

  return (
    <div className="space-y-3">
      {/* 1-3: Estado de Proyección, Transmisión OBS y Pantalla de Tarima en una sola franja limpia */}
      <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[#1E2942]">
        {/* Estado de Proyección */}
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

        {/* Estado de Transmisión OBS */}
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

        {/* Estado de Pantalla de Tarima */}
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
        {/* 4: Vista previa de la proyección */}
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
              <img
                src={resolveAssetUrl(proj.slideImageUrl || proj.backgroundUrl)}
                alt={proj.title || 'Diapositiva'}
                referrerPolicy="no-referrer"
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
                    playing={proj.videoPlaying !== false}
                    loop={Boolean(proj.videoLoop)}
                    brightness={proj?.bgBrightness ?? 100}
                    positionSec={proj.videoPositionSec}
                  />
                ) : (
                  <img
                    src={resolveAssetUrl(proj?.backgroundUrl || BUNDLED_SANCTUARY_BACKDROPS[0].url)}
                    alt="Monitor de proyección"
                    referrerPolicy="no-referrer"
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

        {/* 5 & 6: Próximo contenido programado + Accesos rápidos al control en vivo */}
        <div className="lg:col-span-5 space-y-4">
          {/* 5: Próximo contenido programado */}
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

          {/* 6: Accesos rápidos al control en vivo */}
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
                  <span>Seleccionar fondo rápido</span>
                  <button type="button" onClick={() => setShowBgPicker(false)} className="text-slate-400 hover:text-white">
                    Cerrar
                  </button>
                </div>
                <div className="grid grid-cols-4 sm:grid-cols-5 gap-1.5 max-h-36 overflow-y-auto pr-0.5">
                  {backdropPool.slice(0, 15).map((bg) => (
                    <button
                      key={bg.id}
                      type="button"
                      onClick={() => {
                        onSendProjection?.({
                          backgroundUrl: bg.url,
                          mediaType: 'image',
                          mediaUrl: '',
                          youtubeId: '',
                        });
                        setShowBgPicker(false);
                      }}
                      className="aspect-video rounded-md overflow-hidden border border-[#1E2942] hover:border-cyan-400"
                      title={bg.title}
                    >
                      <img src={bg.url} alt={bg.title} className="w-full h-full object-cover" />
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



// ---------------- 2. PROJECTION CONTROL MODULE (CONTROL CENTER) ----------------
export const ProjectionControlModule: React.FC<{
  liveState: LiveBroadcastState | null;
  initialEventId?: string;
  onSendProjection: (p: Record<string, unknown>) => void;
  onSetMode: (m: ProjectionMode) => void;
  onVideoCommand?: (cmd: {
    action?: VideoCommandAction;
    timeSec?: number;
    muted?: boolean;
    volume?: number;
    loop?: boolean;
  }) => void;
  onAudioCommand?: (deck: 'primary' | 'secondary', patch: Record<string, unknown>) => void;
  onUpdateObs?: (patch: Record<string, unknown>) => void;
  onSendStageMessage?: (
    text: string,
    priority: 'normal' | 'urgent',
    targetProfile: StageProfile | 'all',
    requiresAck: boolean
  ) => void;
  onClearStageMessage?: (id: string) => void;
  onTimerAction?: (action: 'start' | 'pause' | 'reset' | 'create' | 'delete', data: Record<string, unknown>) => void;
  onNavigate?: (mod: string) => void;
}> = ({
  liveState,
  initialEventId,
  onSendProjection,
  onSetMode,
  onVideoCommand,
  onAudioCommand,
  onUpdateObs,
  onSendStageMessage,
  onClearStageMessage,
  onTimerAction,
  onNavigate,
}) => {
  const [events, setEvents] = useState<any[]>([]);
  const [ministries, setMinistries] = useState<any[]>([]);
  const [songs, setSongs] = useState<any[]>([]);
  const [presentations, setPresentations] = useState<any[]>([]);
  const [media, setMedia] = useState<any[]>([]);
  const [bibles, setBibles] = useState<{ versions: any[]; books: any[]; verses: any[] }>({
    versions: [],
    books: [],
    verses: [],
  });
  const [selectedEventId, setSelectedEventId] = useState<string>(initialEventId || '');
  const [selectedItem, setSelectedItem] = useState<any>(null);

  // Inline Event Creator & Resource Picker state
  const [showNewEventForm, setShowNewEventForm] = useState(false);
  const [newEventForm, setNewEventForm] = useState({
    name: '',
    event_date: new Date().toISOString().slice(0, 10),
    event_time: '10:00',
    ministry_id: '',
  });
  const [showResourcePicker, setShowResourcePicker] = useState(false);
  const [lyricsViewMode, setLyricsViewMode] = useState<'slides' | 'text'>('slides');
  const [slideColumns, setSlideColumns] = useState<2 | 3 | 4>(() => {
    try {
      const saved = Number(localStorage.getItem('cdc_live_slide_columns'));
      if (saved === 2 || saved === 3 || saved === 4) return saved;
    } catch {
      // ignore storage errors
    }
    return 2;
  });
  const [localSplitMode, setLocalSplitMode] = useState<LyricsSplitMode>('full');

  const handleSlideColumnsChange = (cols: 2 | 3 | 4) => {
    setSlideColumns(cols);
    try {
      localStorage.setItem('cdc_live_slide_columns', String(cols));
    } catch {
      // ignore storage errors
    }
  };

  const DEFAULT_BIBLE_BG_URL = '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__2__c2145bbb.jfif';
  const [quickBibleBgUrl, setQuickBibleBgUrl] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('cdc_live_bible_background');
      if (saved) return saved;
    } catch {
      // ignore storage errors
    }
    return DEFAULT_BIBLE_BG_URL;
  });

  // Modular right panel & mobile view state
  const [rightTab, setRightTab] = useState<'style' | 'bible' | 'broadcast'>('style');
  const [showTransitionSettings, setShowTransitionSettings] = useState(false);
  const [mobilePane, setMobilePane] = useState<'script' | 'cues' | 'output'>('cues');
  const [quickStageMsg, setQuickStageMsg] = useState('');
  const [seekingSec, setSeekingSec] = useState<number | null>(null);
  const [draggingVolume, setDraggingVolume] = useState<number | null>(null);
  const lastVolumeSentAtRef = useRef<number>(0);
  const [confirmDeleteEvent, setConfirmDeleteEvent] = useState<{ id: string; name: string } | null>(null);
  const [deletingEvent, setDeletingEvent] = useState(false);
  const [reorderingItems, setReorderingItems] = useState(false);
  const [eventActionError, setEventActionError] = useState('');

  // Quick Bible search inside Live Control
  const [quickBibleVersionId, setQuickBibleVersionId] = useState('');
  const [quickBibleQuery, setQuickBibleQuery] = useState('');
  const [quickBibleBookId, setQuickBibleBookId] = useState('');
  const [quickBibleChapter, setQuickBibleChapter] = useState<number>(3);
  const [quickBibleFetchedVerses, setQuickBibleFetchedVerses] = useState<any[]>([]);
  const [quickBibleLoading, setQuickBibleLoading] = useState(false);
  const [quickBibleFeedback, setQuickBibleFeedback] = useState('');
  const [quickBibleStats, setQuickBibleStats] = useState<Record<string, BibleVersionCacheStats>>({});
  const [quickBibleDownloadProgress, setQuickBibleDownloadProgress] = useState<BibleDownloadProgress | null>(null);
  const [quickBiblePhraseResults, setQuickBiblePhraseResults] = useState<BiblePhraseSearchResult[]>([]);
  const [quickBibleSearchedChapters, setQuickBibleSearchedChapters] = useState(0);
  const [quickBibleSearchingPhrases, setQuickBibleSearchingPhrases] = useState(false);
  const quickBibleDownloadAbortRef = useRef<AbortController | null>(null);
  const quickBibleFetchedKeysRef = useRef<Set<string>>(new Set());

  const loadData = async (preferEventId?: string) => {
    try {
      const [evs, sgs, prs, mds, bib, mins] = await Promise.all([
        apiFetch('/api/events'),
        apiFetch('/api/songs'),
        apiFetch('/api/presentations'),
        apiFetch('/api/media'),
        apiFetch('/api/bibles').catch(() => ({ versions: [], books: [], verses: [] })),
        apiFetch('/api/ministries').catch(() => []),
      ]);
      const evList = evs || [];
      setEvents(evList);
      setSongs(sgs || []);
      setPresentations(prs || []);
      setMedia(mds || []);
      setBibles(bib || { versions: [], books: [], verses: [] });
      setMinistries(mins || []);

      saveOfflineSnapshot('live_console_bundle', {
        events: evList,
        songs: sgs || [],
        presentations: prs || [],
        media: mds || [],
        bibles: bib || { versions: [], books: [], verses: [] },
        ministries: mins || [],
      });

      const targetId = preferEventId ?? selectedEventId ?? initialEventId ?? evList[0]?.id ?? '';
      const targetEv = evList.find((e: any) => e.id === targetId) || evList[0] || null;
      if (targetEv) {
        setSelectedEventId(targetEv.id);
        setSelectedItem((prev: any) =>
          targetEv.items?.find((x: any) => x.id === prev?.id) || targetEv.items?.[0] || null
        );
      } else {
        setSelectedEventId('');
        setSelectedItem(null);
      }
    } catch {
      const cached = await loadOfflineSnapshot('live_console_bundle');
      if (cached) {
        const evList = cached.events || [];
        setEvents(evList);
        setSongs(cached.songs || []);
        setPresentations(cached.presentations || []);
        setMedia(cached.media || []);
        setBibles(cached.bibles || { versions: [], books: [], verses: [] });
        setMinistries(cached.ministries || []);
        const targetId = preferEventId ?? selectedEventId ?? initialEventId ?? evList[0]?.id ?? '';
        const targetEv = evList.find((e: any) => e.id === targetId) || evList[0] || null;
        if (targetEv) {
          setSelectedEventId(targetEv.id);
          setSelectedItem((prev: any) =>
            targetEv.items?.find((x: any) => x.id === prev?.id) || targetEv.items?.[0] || null
          );
        } else {
          setSelectedEventId('');
          setSelectedItem(null);
        }
      }
    }
  };

  useEffect(() => {
    loadData(initialEventId);
  }, [initialEventId]);

  const currentEvent = events.find((e) => e.id === selectedEventId);
  const proj = liveState?.projection;
  const obs = liveState?.obs;
  const stage = liveState?.stage;
  const activeSplitMode: LyricsSplitMode = proj?.lyricsSplitMode || localSplitMode;

  const handleSplitModeChange = (mode: LyricsSplitMode) => {
    setLocalSplitMode(mode);
    onSendProjection({ lyricsSplitMode: mode });
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEventForm.name.trim()) return;
    setEventActionError('');
    try {
      const res = await apiFetch('/api/events', { method: 'POST', body: JSON.stringify(newEventForm) });
      setNewEventForm({ ...newEventForm, name: '' });
      setShowNewEventForm(false);
      setShowResourcePicker(true);
      await loadData(res.id);
    } catch (err: any) {
      setEventActionError(err?.message || 'No se pudo crear el evento.');
    }
  };

  const handleDeleteCurrentEvent = async (ev: { id: string; name: string }) => {
    setDeletingEvent(true);
    setEventActionError('');
    try {
      await apiFetch(`/api/events/${ev.id}`, { method: 'DELETE' });
      const remaining = events.filter((item) => item.id !== ev.id);
      const nextId = remaining[0]?.id || '';
      setConfirmDeleteEvent(null);
      setShowResourcePicker(false);
      await loadData(nextId);
    } catch (err: any) {
      setEventActionError(err?.message || 'No se pudo quitar el evento.');
    } finally {
      setDeletingEvent(false);
    }
  };

  const addResourceToEvent = async (
    itemType: string,
    referenceId: string,
    title: string,
    subtitle: string,
    payload: Record<string, unknown> = {}
  ) => {
    if (!currentEvent) return;
    setEventActionError('');
    const nextItems = [
      ...(currentEvent.items || []),
      { item_type: itemType, reference_id: referenceId, title, subtitle, payload, duration_sec: 240 },
    ];
    try {
      await apiFetch(`/api/events/${currentEvent.id}`, {
        method: 'PUT',
        body: JSON.stringify({ ...currentEvent, items: nextItems }),
      });
      await loadData(currentEvent.id);
    } catch (err: any) {
      setEventActionError(err?.message || 'No se pudo agregar el recurso a la escaleta.');
    }
  };

  const removeItemFromEvent = async (itemId: string) => {
    if (!currentEvent) return;
    setEventActionError('');
    const nextItems = (currentEvent.items || []).filter((it: any) => it.id !== itemId);
    try {
      await apiFetch(`/api/events/${currentEvent.id}`, {
        method: 'PUT',
        body: JSON.stringify({ ...currentEvent, items: nextItems }),
      });
      if (selectedItem?.id === itemId) setSelectedItem(nextItems[0] || null);
      await loadData(currentEvent.id);
    } catch (err: any) {
      setEventActionError(err?.message || 'No se pudo quitar el recurso de la escaleta.');
    }
  };

  const moveItemInEvent = async (idx: number, direction: -1 | 1) => {
    if (!currentEvent || reorderingItems) return;
    const items = [...(currentEvent.items || [])];
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= items.length) return;
    [items[idx], items[targetIdx]] = [items[targetIdx], items[idx]];

    setReorderingItems(true);
    setEventActionError('');
    setEvents((prev) =>
      prev.map((ev) => (ev.id === currentEvent.id ? { ...ev, items } : ev))
    );

    if (
      proj?.mode === 'live' &&
      proj?.activeEventId === currentEvent.id &&
      typeof proj?.activeEventItemIndex === 'number'
    ) {
      const curActiveIdx = proj.activeEventItemIndex;
      const nextActiveIdx =
        curActiveIdx === idx ? targetIdx : curActiveIdx === targetIdx ? idx : curActiveIdx;
      const nextItemAfterActive = items[nextActiveIdx + 1];
      const nextItemTitle = nextItemAfterActive ? nextItemAfterActive.title : 'Fin del servicio';
      if (nextActiveIdx !== curActiveIdx || nextItemTitle !== proj.nextItemTitle) {
        onSendProjection({
          activeEventItemIndex: nextActiveIdx,
          nextItemTitle,
        });
      }
    }

    try {
      const itemIds = items.map((it: any) => it.id).filter(Boolean);
      if (itemIds.length === items.length) {
        await apiFetch(`/api/events/${currentEvent.id}/items/reorder`, {
          method: 'PATCH',
          body: JSON.stringify({ itemIds }),
        });
      } else {
        await apiFetch(`/api/events/${currentEvent.id}`, {
          method: 'PUT',
          body: JSON.stringify({ ...currentEvent, items }),
        });
      }
      await loadData(currentEvent.id);
    } catch (err: any) {
      setEventActionError(err?.message || 'No se pudo cambiar la posición en la escaleta.');
      await loadData(currentEvent.id);
    } finally {
      setReorderingItems(false);
    }
  };

  const projectSongSection = (song: any, idx: number, itemIndex = 0) => {
    const chunked = chunkSongSections(song.sections || [], activeSplitMode);
    const sec = chunked[idx];
    const nextSec = chunked[idx + 1];
    const nextItem = currentEvent?.items?.[itemIndex + 1];
    if (!sec) return;
    onSendProjection({
      mode: 'live',
      itemType: 'song',
      itemId: song.id,
      title: song.title,
      subtitle: `${song.author || ''} · Tonalidad ${song.musical_key}`,
      content: sec.lyrics,
      chords: sec.chords || '',
      reference: '',
      sectionLabel: sec.label,
      slideIndex: idx,
      totalSlides: chunked.length,
      nextLabel: nextSec ? nextSec.label : '',
      nextContent: nextSec ? nextSec.lyrics : '',
      nextItemTitle: nextItem ? nextItem.title : 'Fin del servicio',
      backgroundUrl: song.background_url || '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif',
      mediaType: 'image',
      mediaUrl: '',
      youtubeId: '',
      lyricsSplitMode: activeSplitMode,
      activeEventId: currentEvent?.id || null,
      activeEventName: currentEvent?.name || 'Casa de Campeones',
      activeEventItemIndex: itemIndex,
    });
  };

  const projectSlide = (pres: any, idx: number, itemIndex = 0) => {
    const sl = pres.slides?.[idx];
    const nextSl = pres.slides?.[idx + 1];
    const nextItem = currentEvent?.items?.[itemIndex + 1];
    if (!sl) return;
    const canvasData = parseSlideCanvasJson(sl.canvas_json);
    const renderMode: SlideRenderMode =
      sl.render_mode === 'image_slide' && sl.slide_image_url
        ? 'image_slide'
        : sl.render_mode === 'canvas' || canvasData
        ? 'canvas'
        : 'text';
    const isVisualSlide = renderMode === 'image_slide' || renderMode === 'canvas';
    const isNextVisual =
      nextSl &&
      ((nextSl.render_mode === 'image_slide' && Boolean(nextSl.slide_image_url)) ||
        nextSl.render_mode === 'canvas' ||
        Boolean(parseSlideCanvasJson(nextSl.canvas_json)));
    onSendProjection({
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
      totalSlides: pres.slides.length,
      nextLabel: nextSl ? `Diapositiva ${idx + 2}` : '',
      nextContent: nextSl && !isNextVisual ? nextSl.body || '' : '',
      nextItemTitle: nextItem ? nextItem.title : 'Fin del servicio',
      backgroundUrl:
        renderMode === 'image_slide'
          ? sl.slide_image_url
          : sl.background_url || '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__1__e4f6adaf.jfif',
      slideRenderMode: renderMode,
      slideImageUrl: renderMode === 'image_slide' ? sl.slide_image_url || '' : '',
      slideCanvas: renderMode === 'canvas' ? canvasData : null,
      mediaType: 'none',
      mediaUrl: '',
      youtubeId: '',
      activeEventId: currentEvent?.id || null,
      activeEventName: currentEvent?.name || 'Casa de Campeones',
      activeEventItemIndex: itemIndex,
    });
  };

  const projectMediaAsset = (asset: any, itemIndex = 0) => {
    const nextItem = currentEvent?.items?.[itemIndex + 1];
    const isVideoOrYt = asset.media_type === 'video' || asset.media_type === 'youtube';
    onSendProjection({
      mode: 'live',
      itemType: asset.media_type,
      itemId: asset.id,
      title: asset.title,
      subtitle: asset.media_type === 'youtube' ? 'YouTube' : 'Multimedia Local',
      content: '',
      chords: '',
      reference: '',
      sectionLabel: ITEM_TYPE_LABELS_ES[asset.media_type] || asset.media_type,
      slideIndex: 0,
      totalSlides: 1,
      nextLabel: '',
      nextContent: '',
      nextItemTitle: nextItem ? nextItem.title : 'Fin del servicio',
      backgroundUrl: asset.media_type === 'image' ? asset.url : '',
      mediaType: asset.media_type === 'youtube' ? 'youtube' : asset.media_type === 'video' ? 'video' : 'image',
      mediaUrl: asset.url || '',
      youtubeId: asset.youtube_id || '',
      ...(isVideoOrYt
        ? {
            videoPlaying: true,
            videoMuted: false,
            videoPositionSec: 0,
            videoDurationSec: 0,
            videoAutoplayMuted: false,
            videoCommand: { seq: Date.now(), action: 'restart', timeSec: 0 },
          }
        : {}),
      activeEventId: currentEvent?.id || null,
      activeEventName: currentEvent?.name || 'Casa de Campeones',
      activeEventItemIndex: itemIndex,
    });
  };

  const resolveItemSlides = (evItem: any) => {
    if (!evItem) return [];
    if (evItem.item_type === 'song') {
      const s = songs.find((x) => x.id === evItem.reference_id);
      if (!s) return [];
      return chunkSongSections(s.sections || [], activeSplitMode).map((sec, idx) => ({
        kind: 'song',
        parent: s,
        idx,
        label: sec.label,
        text: sec.lyrics,
      }));
    }
    if (evItem.item_type === 'presentation') {
      const p = presentations.find((x) => x.id === evItem.reference_id);
      return p
        ? p.slides.map((sl: any, idx: number) => ({
            kind: 'slide',
            parent: p,
            slide: sl,
            idx,
            label: sl.title || `Diapositiva ${idx + 1}`,
            text: sl.render_mode === 'text' ? sl.body || '' : extractSlideSummaryText(sl) || '',
          }))
        : [];
    }
    return [];
  };

  const itemSlides = resolveItemSlides(selectedItem);
  const selectedItemIdx = currentEvent?.items?.findIndex((i: any) => i.id === selectedItem?.id) ?? 0;
  const selectedMediaAsset =
    selectedItem && ['image', 'video', 'youtube'].includes(selectedItem.item_type)
      ? (() => {
          const found = media.find((m) => m.id === selectedItem.reference_id);
          if (found) {
            return { ...found, title: selectedItem.title || found.title };
          }
          try {
            const p = JSON.parse(selectedItem.payload_json || '{}');
            if (p.url || p.youtube_id || p.youtubeId) {
              return {
                id: selectedItem.reference_id || selectedItem.id,
                title: selectedItem.title,
                media_type: selectedItem.item_type,
                url: p.url || '',
                youtube_id: p.youtube_id || p.youtubeId || '',
              };
            }
          } catch {
            // ignore
          }
          return null;
        })()
      : null;

  const activeSlideIdx = itemSlides.findIndex(
    (sl: any) => proj?.itemId === sl.parent.id && proj?.slideIndex === sl.idx && proj?.mode === 'live'
  );

  // Quick Bible derived data & loader
  useEffect(() => {
    if (!quickBibleVersionId && bibles.versions.length > 0) {
      const remembered = getRememberedBibleVersionCode();
      const matched = remembered
        ? bibles.versions.find((v) => String(v.code).toUpperCase() === remembered)
        : undefined;
      const chosen = matched || bibles.versions[0];
      setQuickBibleVersionId(chosen.id);
      if (chosen.code) recordBibleVersionChoice(chosen.code);
    }
  }, [bibles.versions, quickBibleVersionId]);

  useEffect(() => {
    if (bibles.versions.length === 0) return;
    const codes = bibles.versions.map((v) => v.code).filter(Boolean);
    const refresh = () => {
      getAllCachedVersionStats(codes).then(setQuickBibleStats).catch(() => {});
    };
    refresh();
    return subscribeBibleCacheUpdates(refresh);
  }, [bibles.versions]);

  useEffect(() => {
    return () => {
      quickBibleDownloadAbortRef.current?.abort();
    };
  }, []);

  const quickBibleBooks = bibles.books
    .filter((b) => b.version_id === quickBibleVersionId)
    .sort((a, b) => (a.book_order || 0) - (b.book_order || 0));

  useEffect(() => {
    if (quickBibleBooks.length === 0) return;
    if (quickBibleBooks.some((b) => b.id === quickBibleBookId)) return;
    const prevBook = bibles.books.find((b) => b.id === quickBibleBookId);
    const sameOrder = prevBook
      ? quickBibleBooks.find((b) => b.book_order === prevBook.book_order)
      : quickBibleBooks.find((b) => b.book_order === 43);
    const nextB = sameOrder || quickBibleBooks[0];
    if (nextB) {
      setQuickBibleBookId(nextB.id);
      if (!prevBook && nextB.book_order !== 43) setQuickBibleChapter(1);
    }
  }, [quickBibleBooks, quickBibleBookId, bibles.books]);

  const activeQuickBibleVersion = bibles.versions.find((v) => v.id === quickBibleVersionId);
  const activeQuickBibleBook = quickBibleBooks.find((b) => b.id === quickBibleBookId);

  const loadQuickBibleChapter = async (verId: string, bkId: string, ch: number) => {
    if (!verId || !bkId || ch < 1) return;
    const key = `${verId}:${bkId}:${ch}`;
    if (quickBibleFetchedKeysRef.current.has(key)) return;
    quickBibleFetchedKeysRef.current.add(key);
    setQuickBibleLoading(true);
    try {
      const params = new URLSearchParams({
        versionId: verId,
        bookId: bkId,
        chapter: String(ch),
      });
      const res = await apiFetch(`/api/bibles/chapter?${params.toString()}`);
      if (Array.isArray(res?.verses) && res.verses.length > 0) {
        setQuickBibleFetchedVerses((prev) => {
          const rest = prev.filter(
            (v) => !(v.version_id === verId && v.book_id === bkId && Number(v.chapter) === Number(ch))
          );
          return [...rest, ...res.verses];
        });
      }
      if (res?.offlineFallback) {
        quickBibleFetchedKeysRef.current.delete(key);
      }
    } catch {
      quickBibleFetchedKeysRef.current.delete(key);
    } finally {
      setQuickBibleLoading(false);
    }
  };

  useEffect(() => {
    if (rightTab !== 'bible') return;
    if (!quickBibleVersionId || !quickBibleBookId || !activeQuickBibleBook) return;
    const clamped = Math.max(1, Math.min(activeQuickBibleBook.chapters_count || 1, quickBibleChapter));
    if (clamped !== quickBibleChapter) {
      setQuickBibleChapter(clamped);
      return;
    }
    loadQuickBibleChapter(quickBibleVersionId, quickBibleBookId, clamped);
  }, [rightTab, quickBibleVersionId, quickBibleBookId, quickBibleChapter, activeQuickBibleBook]);

  const parsedQuickCitation = parseBibleCitation(quickBibleQuery);
  const quickReferenceOptions = searchBibleReferenceOptions(quickBibleQuery, 5);
  const activeQuickBibleStats = activeQuickBibleVersion?.code
    ? quickBibleStats[String(activeQuickBibleVersion.code).toUpperCase()]
    : undefined;

  useEffect(() => {
    const trimmed = quickBibleQuery.trim();
    if (rightTab !== 'bible' || trimmed.length < 2 || !activeQuickBibleVersion || !quickBibleVersionId) {
      setQuickBiblePhraseResults([]);
      setQuickBibleSearchedChapters(0);
      setQuickBibleSearchingPhrases(false);
      return;
    }
    let cancelled = false;
    setQuickBibleSearchingPhrases(true);
    const timer = window.setTimeout(async () => {
      try {
        const mergedExtra = [...bibles.verses, ...quickBibleFetchedVerses];
        const res = await searchBiblePhrasesOffline({
          query: trimmed,
          versionCode: activeQuickBibleVersion.code,
          versionId: quickBibleVersionId,
          books: bibles.books,
          extraVerses: mergedExtra,
          maxResults: 20,
        });
        if (!cancelled) {
          setQuickBiblePhraseResults(res.results);
          setQuickBibleSearchedChapters(res.searchedChapters);
        }
      } finally {
        if (!cancelled) setQuickBibleSearchingPhrases(false);
      }
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    rightTab,
    quickBibleQuery,
    activeQuickBibleVersion,
    quickBibleVersionId,
    bibles.books,
    bibles.verses,
    quickBibleFetchedVerses,
    activeQuickBibleStats?.cachedChapters,
  ]);

  const quickBibleChapterVerses = (() => {
    const merged = new Map<string, any>();
    for (const v of bibles.verses) merged.set(v.id, v);
    for (const v of quickBibleFetchedVerses) merged.set(v.id, v);
    return Array.from(merged.values())
      .filter(
        (v) =>
          v.version_id === quickBibleVersionId &&
          v.book_id === quickBibleBookId &&
          Number(v.chapter) === Number(quickBibleChapter)
      )
      .sort((a, b) => Number(a.verse) - Number(b.verse));
  })();

  const projectQuickBibleVerses = (versesToShow: any[], refBookName: string, ch: number, verCode?: string) => {
    if (versesToShow.length === 0) return;
    const rangeStr = formatVerseNumbers(versesToShow.map((v) => Number(v.verse)));
    const refTitle = `${refBookName} ${ch}:${rangeStr}${verCode ? ` (${verCode})` : ''}`;
    const combinedText = versesToShow
      .map((v) => (versesToShow.length > 1 ? `${v.verse} ${v.text}` : v.text))
      .join(' ');
    const singleId = versesToShow.length === 1 ? versesToShow[0].id : `quick-${versesToShow[0].id}-${versesToShow[versesToShow.length - 1].verse}`;
    onSendProjection({
      mode: 'live',
      itemType: 'bible',
      itemId: singleId,
      title: refTitle,
      subtitle: verCode ? `Biblia · ${verCode}` : 'Escritura',
      content: combinedText,
      chords: '',
      reference: refTitle,
      sectionLabel: versesToShow.length === 1 ? `Versículo ${versesToShow[0].verse}` : `Versículos ${rangeStr}`,
      slideIndex: 0,
      totalSlides: 1,
      nextLabel: '',
      nextContent: '',
      nextItemTitle: currentEvent?.items?.[selectedItemIdx + 1]?.title || 'Fin del servicio',
      backgroundUrl: quickBibleBgUrl,
      mediaType: 'image',
      mediaUrl: '',
      youtubeId: '',
      activeEventId: currentEvent?.id || null,
      activeEventName: currentEvent?.name || 'Casa de Campeones',
      activeEventItemIndex: -1,
    });
  };

  const stepSlide = (delta: number) => {
    if (itemSlides.length > 0) {
      const base = activeSlideIdx >= 0 ? activeSlideIdx : 0;
      const nextIdx = Math.min(itemSlides.length - 1, Math.max(0, base + delta));
      const target = itemSlides[nextIdx];
      if (!target) return;
      if (target.kind === 'song') projectSongSection(target.parent, target.idx, selectedItemIdx);
      else projectSlide(target.parent, target.idx, selectedItemIdx);
      return;
    }

    if (selectedItem?.item_type === 'bible') {
      try {
        const payload = JSON.parse(selectedItem.payload_json || '{}');
        const verseList: Array<{ id: string; verse: number; text: string }> = Array.isArray(payload.verses)
          ? payload.verses
          : [];
        if (verseList.length > 1) {
          const curIdx =
            proj?.itemId === selectedItem.id && proj?.mode === 'live' ? Math.max(0, proj?.slideIndex || 0) : 0;
          const nextIdx = Math.min(verseList.length - 1, Math.max(0, curIdx + delta));
          const v = verseList[nextIdx];
          const nextV = verseList[nextIdx + 1];
          const nextItem = currentEvent?.items?.[selectedItemIdx + 1];
          if (!v) return;
          const vRef = `${payload.bookName || ''} ${payload.chapter || ''}:${v.verse}${
            payload.versionCode ? ` (${payload.versionCode})` : ''
          }`;
          onSendProjection({
            mode: 'live',
            itemType: 'bible',
            itemId: selectedItem.id,
            title: vRef,
            content: v.text,
            reference: vRef,
            sectionLabel: `Versículo ${v.verse}`,
            slideIndex: nextIdx,
            totalSlides: verseList.length,
            nextLabel: nextV ? `Versículo ${nextV.verse}` : '',
            nextContent: nextV ? nextV.text : '',
            nextItemTitle: nextItem ? nextItem.title : 'Fin del servicio',
            backgroundUrl: (typeof payload.backgroundUrl === 'string' && payload.backgroundUrl) || quickBibleBgUrl,
            mediaType: 'image',
            activeEventId: currentEvent?.id || null,
            activeEventName: currentEvent?.name || 'Casa de Campeones',
            activeEventItemIndex: selectedItemIdx,
          });
        }
      } catch {
        // ignore invalid payload
      }
    }
  };

  // Global keyboard shortcuts for Live Control (disabled when typing in inputs/selects/textareas)
  const shortcutHandlersRef = useRef({
    stepSlide,
    onSetMode,
    mode: proj?.mode,
  });
  shortcutHandlersRef.current = {
    stepSlide,
    onSetMode,
    mode: proj?.mode,
  };

  useEffect(() => {
    const isEditableElement = (el: EventTarget | Element | null) => {
      if (!el || !(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      if (el.isContentEditable) return true;
      return Boolean(el.closest('[contenteditable="true"]'));
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditableElement(e.target) || isEditableElement(document.activeElement)) return;

      const { stepSlide: runStep, onSetMode: setMode, mode } = shortcutHandlersRef.current;

      if (e.key === 'ArrowRight' || e.code === 'Space' || e.key === ' ') {
        if (e.repeat && (e.code === 'Space' || e.key === ' ')) return;
        e.preventDefault();
        runStep(1);
        return;
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        runStep(-1);
        return;
      }

      if (e.repeat) return;
      const lower = e.key.toLowerCase();
      if (lower === 'b') {
        e.preventDefault();
        setMode(mode === 'blackout' ? 'live' : 'blackout');
      } else if (lower === 'l') {
        e.preventDefault();
        setMode(mode === 'logo' ? 'live' : 'logo');
      } else if (lower === 'c') {
        e.preventDefault();
        setMode(mode === 'clear_text' ? 'live' : 'clear_text');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-start">
      {/* Left & Center Workspace (Toolbar, Resource Picker, Escaleta & Diapositivas) */}
      <div className="lg:col-span-8 space-y-2.5 min-w-0">
        {/* Top Broadcast Toolbar: Active Event + Output Modes */}
        <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <select
              value={selectedEventId}
              onChange={(e) => {
                setSelectedEventId(e.target.value);
                const ev = events.find((x) => x.id === e.target.value);
                setSelectedItem(ev?.items?.[0] || null);
              }}
              aria-label="Evento activo"
              className="rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 text-xs text-white max-w-[210px] sm:max-w-[240px]"
            >
              {events.length === 0 ? (
                <option value="">Sin eventos creados</option>
              ) : (
                events.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.name} ({ev.event_date}{ev.event_time ? ` · ${formatTime12h(ev.event_time)}` : ''})
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              onClick={() => {
                setShowNewEventForm((v) => !v);
                setShowResourcePicker(false);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-[#1E2942] bg-[#151D2E] px-2.5 py-1.5 text-xs font-semibold text-slate-100 hover:border-cyan-500/40 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5 text-cyan-400" />
              Evento
            </button>
            <button
              type="button"
              onClick={() => {
                setShowResourcePicker((v) => !v);
                setShowNewEventForm(false);
              }}
              disabled={!currentEvent}
              className="inline-flex items-center gap-1 rounded-lg bg-cyan-500 px-2.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-40 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Agregar Recursos
            </button>
            {currentEvent && (
              <button
                type="button"
                onClick={() => {
                  setEventActionError('');
                  setConfirmDeleteEvent({ id: currentEvent.id, name: currentEvent.name });
                }}
                title="Quitar evento seleccionado"
                className="inline-flex items-center gap-1 rounded-lg border border-[#1E2942] bg-[#151D2E] px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:border-red-500/40 hover:text-red-300 whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Quitar evento
              </button>
            )}
          </div>

          {/* Critical Output Modes + Keyboard Shortcuts Legend */}
          <div className="flex flex-col items-start gap-1 w-full">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => onSetMode('live')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  proj?.mode === 'live'
                    ? 'bg-cyan-500 text-slate-950'
                    : 'border border-[#1E2942] bg-[#151D2E] text-slate-200 hover:border-slate-500'
                }`}
              >
                <Radio className="w-3.5 h-3.5" />
                Al Aire
              </button>
              <button
                type="button"
                onClick={() => onSetMode(proj?.mode === 'clear_text' ? 'live' : 'clear_text')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border whitespace-nowrap transition-colors ${
                  proj?.mode === 'clear_text'
                    ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                    : 'border-[#1E2942] bg-[#151D2E] text-slate-200 hover:border-slate-500'
                }`}
              >
                Solo Fondo
              </button>
              <button
                type="button"
                onClick={() => onSetMode(proj?.mode === 'logo' ? 'live' : 'logo')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border whitespace-nowrap transition-colors ${
                  proj?.mode === 'logo'
                    ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                    : 'border-[#1E2942] bg-[#151D2E] text-slate-200 hover:border-slate-500'
                }`}
              >
                Logo CDC
              </button>
              <button
                type="button"
                onClick={() => onSetMode(proj?.mode === 'freeze' ? 'live' : 'freeze')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  proj?.mode === 'freeze'
                    ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                    : 'border-[#1E2942] bg-[#151D2E] text-slate-200 hover:border-slate-500'
                }`}
              >
                <Snowflake className="w-3.5 h-3.5" />
                Congelar
              </button>
              <button
                type="button"
                onClick={() => onSetMode(proj?.mode === 'blackout' ? 'live' : 'blackout')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border whitespace-nowrap transition-colors ${
                  proj?.mode === 'blackout'
                    ? 'border-red-500 bg-red-600 text-white'
                    : 'border-red-500/40 bg-red-500/10 text-red-200 hover:bg-red-500/20'
                }`}
              >
                Pantalla Negra
              </button>
              <button
                type="button"
                onClick={() => {
                  const requestedAt = new Date().toISOString();
                  onVideoCommand?.({ action: 'pause' });
                  onAudioCommand?.('primary', { status: 'stopped', positionSec: 0 });
                  onAudioCommand?.('secondary', { status: 'stopped', positionSec: 0 });
                  try {
                    if (typeof BroadcastChannel !== 'undefined') {
                      const ctrlChannel = new BroadcastChannel('cdc_projection_window_ctrl');
                      ctrlChannel.postMessage({ type: 'close-projection', requestedAt });
                      ctrlChannel.close();
                    }
                  } catch {
                    // ignore BroadcastChannel failures
                  }
                  onSendProjection({
                    mode: 'blackout',
                    content: '',
                    title: '',
                    subtitle: '',
                    reference: '',
                    sectionLabel: '',
                    mediaType: 'none',
                    mediaUrl: '',
                    youtubeId: '',
                    slideImageUrl: '',
                    slideCanvas: null,
                    videoPlaying: false,
                    closeRequestedAt: requestedAt,
                  });
                }}
                title="Detener salida en vivo, pausar multimedia y cerrar la pantalla de proyección"
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold border border-rose-500/50 bg-rose-950/60 text-rose-200 hover:bg-rose-600 hover:text-white inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <Power className="w-3.5 h-3.5" />
                Detener en vivo
              </button>
            </div>
            <div className="hidden sm:flex items-center gap-2 text-[10px] text-slate-400 font-mono-tabular">
              <span>Atajos:</span>
              <span>→ / Espacio Sig.</span>
              <span>·</span>
              <span>← Ant.</span>
              <span>·</span>
              <span>B Negra</span>
              <span>·</span>
              <span>L Logo</span>
              <span>·</span>
              <span>C Solo Fondo</span>
            </div>
          </div>
        </div>

      {eventActionError && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-200 flex items-center justify-between gap-2">
          <span>{eventActionError}</span>
          <button type="button" onClick={() => setEventActionError('')} className="text-red-300 hover:text-white">
            Cerrar
          </button>
        </div>
      )}

      {confirmDeleteEvent && (
        <div className="rounded-xl border border-red-500/50 bg-[#1B1218] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-200">
            ¿Seguro que deseas quitar el evento <strong className="text-white">«{confirmDeleteEvent.name}»</strong>?
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={deletingEvent}
              onClick={() => handleDeleteCurrentEvent(confirmDeleteEvent)}
              className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-60"
            >
              {deletingEvent ? 'Quitando...' : 'Sí, quitar evento'}
            </button>
            <button
              type="button"
              disabled={deletingEvent}
              onClick={() => setConfirmDeleteEvent(null)}
              className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-1.5 text-xs text-slate-300 hover:text-white"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* Inline Create Event Form */}
      {showNewEventForm && (
        <form
          onSubmit={handleCreateEvent}
          className="rounded-xl border border-cyan-500/40 bg-[#0E1420] p-3.5 space-y-2.5"
        >
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-white">Nuevo Evento para Proyección</h3>
            <button
              type="button"
              onClick={() => setShowNewEventForm(false)}
              className="text-xs text-slate-400 hover:text-white"
            >
              Cerrar
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            <input
              type="text"
              required
              value={newEventForm.name}
              onChange={(e) => setNewEventForm({ ...newEventForm, name: e.target.value })}
              placeholder="Nombre del evento (ej. Culto Domingo)..."
              className="lg:col-span-2 rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
            />
            <input
              type="date"
              value={newEventForm.event_date}
              onChange={(e) => setNewEventForm({ ...newEventForm, event_date: e.target.value })}
              className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white font-mono-tabular"
            />
            <input
              type="time"
              value={newEventForm.event_time}
              onChange={(e) => setNewEventForm({ ...newEventForm, event_time: e.target.value })}
              className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white font-mono-tabular"
            />
            <div className="flex gap-2">
              <select
                value={newEventForm.ministry_id}
                onChange={(e) => setNewEventForm({ ...newEventForm, ministry_id: e.target.value })}
                className="flex-1 rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-2 text-xs text-white"
              >
                <option value="">Ministerio general</option>
                {ministries.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400 whitespace-nowrap"
              >
                Crear
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Inline Resource Picker for Active Event (Works Live / Al Aire) */}
      {showResourcePicker && currentEvent && (
        <div className="rounded-xl border border-cyan-500/40 bg-[#0E1420] p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-sm font-bold text-white">
                Agregar o Crear Recursos · {currentEvent.name}
              </h3>
              <p className="text-xs text-slate-400">
                Añade canciones, citas bíblicas, presentaciones o multimedia en vivo sin interrumpir la salida.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowResourcePicker(false)}
              className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-1.5 text-xs font-medium text-slate-200 hover:text-white"
            >
              Listo
            </button>
          </div>

          <EventResourcePicker
            songs={songs}
            presentations={presentations}
            media={media}
            bibles={bibles}
            onAddResource={addResourceToEvent}
            onProjectBibleItem={(patch) =>
              onSendProjection({
                ...patch,
                backgroundUrl: quickBibleBgUrl,
              })
            }
            onRefreshLibrary={() => loadData(currentEvent.id)}
            accent="cyan"
          />
        </div>
      )}

      {/* Mobile / Tablet Pane Switcher */}
      <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-[#1E2942] bg-[#0E1420] p-1 lg:hidden">
        {[
          { id: 'script', label: `Guion (${currentEvent?.items?.length || 0})` },
          { id: 'cues', label: 'Diapositivas' },
          { id: 'output', label: 'Salida y Ajustes' },
        ].map((pane) => (
          <button
            key={pane.id}
            type="button"
            onClick={() => setMobilePane(pane.id as any)}
            className={`py-2 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
              mobilePane === pane.id
                ? 'bg-cyan-500 text-slate-950'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            {pane.label}
          </button>
        ))}
      </div>

      {/* Main 2-Column Live Desk (Escaleta + Diapositivas) inside Left Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-[225px_minmax(0,1fr)] xl:grid-cols-[248px_minmax(0,1fr)] gap-3 items-start">
        {/* Left: Run of Show / Escaleta */}
        <div
          className={`rounded-xl border border-[#1E2942] bg-[#0E1420] p-3 space-y-2.5 ${
            mobilePane === 'script' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-white">
              Escaleta ({currentEvent?.items?.length || 0})
            </h3>
            {currentEvent && (
              <button
                type="button"
                onClick={() => setShowResourcePicker(true)}
                className="text-xs font-medium text-cyan-300 hover:underline whitespace-nowrap"
              >
                + Añadir
              </button>
            )}
          </div>

          {(currentEvent?.items || []).length === 0 ? (
            <div className="rounded-lg border border-dashed border-[#1E2942] bg-[#070B12] p-4 text-center space-y-2.5">
              <p className="text-xs text-slate-400">
                Este evento aún no tiene elementos en su escaleta.
              </p>
              <button
                type="button"
                onClick={() => setShowResourcePicker(true)}
                className="inline-flex items-center gap-1 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950"
              >
                <Plus className="w-3.5 h-3.5" />
                Agregar recursos
              </button>
            </div>
          ) : (
            <div className="space-y-1.5 max-h-[520px] overflow-y-auto pr-1">
              {(currentEvent?.items || []).map((it: any, idx: number) => {
                const isSelected = selectedItem?.id === it.id;
                const isItemOnAir =
                  proj?.mode === 'live' &&
                  proj?.activeEventId === currentEvent?.id &&
                  proj?.activeEventItemIndex === idx;

                return (
                  <div
                    key={it.id}
                    onClick={() => {
                      setSelectedItem(it);
                      setMobilePane('cues');
                    }}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        setSelectedItem(it);
                        setMobilePane('cues');
                      }
                    }}
                    className={`w-full text-left rounded-lg px-3 py-2.5 border transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                      isItemOnAir && isSelected
                        ? 'border-emerald-500 bg-emerald-500/12 text-white ring-1 ring-cyan-400/70'
                        : isItemOnAir
                        ? 'border-emerald-500/75 bg-emerald-500/10 text-white'
                        : isSelected
                        ? 'border-cyan-500/70 bg-cyan-500/15 text-white'
                        : 'border-[#1E2942] bg-[#070B12] text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="text-[11px] text-cyan-400 font-medium font-mono-tabular truncate">
                          {String(idx + 1).padStart(2, '0')} · {ITEM_TYPE_LABELS_ES[it.item_type] || it.item_type}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {isItemOnAir && (
                            <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold bg-emerald-500/20 border border-emerald-500/50 text-emerald-300">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                              AL AIRE
                            </span>
                          )}
                          {isSelected && !isItemOnAir && (
                            <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold bg-cyan-500/20 border border-cyan-500/40 text-cyan-200">
                              Vista
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="text-xs sm:text-sm font-semibold truncate mt-0.5">{it.title}</div>
                      {it.subtitle && <div className="text-[11px] text-slate-400 truncate">{it.subtitle}</div>}
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0 || reorderingItems}
                        onClick={(e) => {
                          e.stopPropagation();
                          void moveItemInEvent(idx, -1);
                        }}
                        className="p-1 rounded text-slate-400 hover:text-cyan-300 disabled:opacity-25 disabled:pointer-events-none"
                        title="Subir posición"
                        aria-label={`Subir ${it.title}`}
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === (currentEvent?.items?.length || 1) - 1 || reorderingItems}
                        onClick={(e) => {
                          e.stopPropagation();
                          void moveItemInEvent(idx, 1);
                        }}
                        className="p-1 rounded text-slate-400 hover:text-cyan-300 disabled:opacity-25 disabled:pointer-events-none"
                        title="Bajar posición"
                        aria-label={`Bajar ${it.title}`}
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeItemFromEvent(it.id);
                        }}
                        className="p-1 rounded text-slate-500 hover:text-red-300"
                        title="Quitar de la escaleta"
                        aria-label={`Quitar ${it.title}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Center: Active Item Current/Next Banner + Slides / Verses / Media */}
        <div
          className={`min-w-0 rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-2.5 ${
            mobilePane === 'cues' ? 'block' : 'hidden lg:block'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-white truncate max-w-[260px]">
              {selectedItem?.title || 'Selecciona un elemento'}
            </h3>
            {itemSlides.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {selectedItem?.item_type === 'song' && (() => {
                  const splitCycle: Array<{ id: LyricsSplitMode; label: string }> = [
                    { id: 'full', label: 'Estrofa' },
                    { id: '1-line', label: '1 lín.' },
                    { id: '2-lines', label: '2 lín.' },
                    { id: '4-lines', label: '4 lín.' },
                  ];
                  const currentIdx = Math.max(0, splitCycle.findIndex((m) => m.id === activeSplitMode));
                  const currentOpt = splitCycle[currentIdx];
                  const nextOpt = splitCycle[(currentIdx + 1) % splitCycle.length];
                  return (
                    <button
                      type="button"
                      onClick={() => handleSplitModeChange(nextOpt.id)}
                      title={`Líneas por diapositiva: ${currentOpt.label} (clic para cambiar a ${nextOpt.label})`}
                      aria-label={`Cambiar líneas de letra: ${currentOpt.label}`}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#1E2942] bg-[#070B12] hover:border-cyan-500/50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-100 whitespace-nowrap transition-colors"
                    >
                      <AlignLeft className="w-3 h-3 text-cyan-400 shrink-0" />
                      <span>{currentOpt.label}</span>
                    </button>
                  );
                })()}
                <div className="inline-flex rounded-md border border-[#1E2942] bg-[#070B12] p-0.5">
                  <button
                    type="button"
                    onClick={() => setLyricsViewMode('slides')}
                    className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold whitespace-nowrap ${
                      lyricsViewMode === 'slides' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <LayoutGrid className="w-3 h-3" />
                    Diapositivas
                  </button>
                  <button
                    type="button"
                    onClick={() => setLyricsViewMode('text')}
                    className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold whitespace-nowrap ${
                      lyricsViewMode === 'text' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    <AlignLeft className="w-3 h-3" />
                    Texto
                  </button>
                </div>
                {lyricsViewMode === 'slides' && (() => {
                  const nextCols: 2 | 3 | 4 = slideColumns === 2 ? 3 : slideColumns === 3 ? 4 : 2;
                  return (
                    <button
                      type="button"
                      onClick={() => handleSlideColumnsChange(nextCols)}
                      title={`Columnas de diapositivas: ${slideColumns} (clic para cambiar a ${nextCols})`}
                      aria-label={`Cambiar columnas de diapositivas: ${slideColumns}`}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#1E2942] bg-[#070B12] hover:border-cyan-500/50 px-2.5 py-1.5 text-[11px] font-semibold font-mono-tabular text-slate-100 whitespace-nowrap transition-colors"
                    >
                      <LayoutGrid className="w-3 h-3 text-cyan-400 shrink-0" />
                      <span>{slideColumns} col</span>
                    </button>
                  );
                })()}
              </div>
            )}
          </div>

          {itemSlides.length > 0 && (() => {
            const currentPos = activeSlideIdx >= 0 ? activeSlideIdx : 0;
            const currentSlide = itemSlides[currentPos];
            const nextSlide = itemSlides[currentPos + 1];
            return (
              <div className="rounded-lg border border-[#1E2942] bg-[#070B12] p-3 space-y-2.5">
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="min-w-0 rounded-md border border-[#1E2942] bg-[#0E1420] px-2.5 py-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-cyan-300">
                        {activeSlideIdx >= 0 ? 'Diapositiva actual' : 'Inicio de bloque'}
                      </span>
                      <span className="font-mono-tabular text-slate-400">
                        {activeSlideIdx >= 0 ? activeSlideIdx + 1 : 0}/{itemSlides.length}
                      </span>
                    </div>
                    <div className="text-xs font-semibold text-white truncate mt-0.5">
                      {currentSlide?.label || '—'}
                    </div>
                  </div>
                  <div className="min-w-0 rounded-md border border-[#1E2942] bg-[#0E1420] px-2.5 py-2">
                    <div className="text-[11px] text-slate-400">Siguiente</div>
                    <div className="text-xs font-medium text-slate-200 truncate mt-0.5">
                      {nextSlide ? nextSlide.label : 'Fin del elemento'}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => stepSlide(-1)}
                    disabled={activeSlideIdx === 0}
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-[#1E2942] bg-[#151D2E] px-4 py-2.5 text-sm font-semibold text-white hover:border-cyan-500/50 disabled:opacity-40"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    Anterior
                  </button>
                  <button
                    type="button"
                    onClick={() => stepSlide(1)}
                    disabled={activeSlideIdx >= itemSlides.length - 1}
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-cyan-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-40"
                  >
                    Siguiente
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })()}

          {itemSlides.length > 0 ? (
            lyricsViewMode === 'text' ? (
              <div className="rounded-lg border border-[#1E2942] bg-[#070B12] p-3.5 space-y-2.5 max-h-[420px] overflow-y-auto">
                {itemSlides.map((sl: any) => {
                  const isLiveSlide =
                    proj?.itemId === sl.parent.id && proj?.slideIndex === sl.idx && proj?.mode === 'live';
                  return (
                    <button
                      type="button"
                      key={`${sl.parent.id}-${sl.idx}`}
                      onClick={() =>
                        sl.kind === 'song'
                          ? projectSongSection(sl.parent, sl.idx, selectedItemIdx)
                          : projectSlide(sl.parent, sl.idx, selectedItemIdx)
                      }
                      className={`w-full text-left border-b border-[#1D2638] last:border-b-0 pb-2.5 last:pb-0 rounded px-2.5 py-2 transition-colors ${
                        isLiveSlide ? 'bg-emerald-500/12 ring-1 ring-emerald-500/60' : 'hover:bg-[#151D2E]'
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs mb-0.5">
                        <span className={isLiveSlide ? 'text-emerald-300 font-bold' : 'text-cyan-400 font-semibold'}>
                          {sl.label}
                        </span>
                        {isLiveSlide && (
                          <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold bg-emerald-500/20 border border-emerald-500/40 text-emerald-300">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                            AL AIRE
                          </span>
                        )}
                      </div>
                      <p className="text-sm text-slate-100 whitespace-pre-line leading-relaxed">{sl.text}</p>
                    </button>
                  );
                })}
              </div>
            ) : (
              <div
                className={`grid gap-2 max-h-[460px] overflow-y-auto pr-1 ${
                  slideColumns === 4
                    ? 'grid-cols-2 sm:grid-cols-4'
                    : slideColumns === 3
                    ? 'grid-cols-2 sm:grid-cols-3'
                    : 'grid-cols-1 sm:grid-cols-2'
                }`}
              >
                {itemSlides.map((sl: any) => {
                  const isLiveSlide =
                    proj?.itemId === sl.parent.id && proj?.slideIndex === sl.idx && proj?.mode === 'live';
                  const bgThumb =
                    sl.kind === 'song'
                      ? sl.parent.background_url || '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif'
                      : sl.parent.slides?.[sl.idx]?.background_url ||
                        '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__1__e4f6adaf.jfif';
                  return (
                    <button
                      type="button"
                      key={`${sl.parent.id}-${sl.idx}`}
                      onClick={() =>
                        sl.kind === 'song'
                          ? projectSongSection(sl.parent, sl.idx, selectedItemIdx)
                          : projectSlide(sl.parent, sl.idx, selectedItemIdx)
                      }
                      className={`text-left rounded-lg border overflow-hidden transition-colors min-w-0 ${
                        isLiveSlide
                          ? 'border-emerald-500 ring-1 ring-emerald-500/70'
                          : 'border-[#1E2942] hover:border-cyan-500/50'
                      }`}
                    >
                      <div
                        className={`relative aspect-video bg-black flex flex-col items-center justify-center text-center overflow-hidden ${
                          slideColumns === 4 ? 'p-1.5' : slideColumns === 3 ? 'p-2' : 'p-2.5'
                        }`}
                      >
                        {sl.kind === 'slide' && sl.slide?.render_mode === 'image_slide' && sl.slide?.slide_image_url ? (
                          <img
                            src={resolveAssetUrl(sl.slide.slide_image_url)}
                            alt={sl.label}
                            referrerPolicy="no-referrer"
                            className="absolute inset-0 w-full h-full object-contain bg-black"
                          />
                        ) : sl.kind === 'slide' && parseSlideCanvasJson(sl.slide?.canvas_json) ? (
                          <div className="absolute inset-0">
                            <SlideCanvasRenderer
                              canvas={parseSlideCanvasJson(sl.slide.canvas_json)!}
                              className="w-full h-full pointer-events-none"
                            />
                          </div>
                        ) : (
                          <>
                            <img
                              src={resolveAssetUrl(bgThumb)}
                              alt={sl.label}
                              referrerPolicy="no-referrer"
                              className={`absolute inset-0 w-full h-full object-cover ${
                                sl.text?.trim() ? 'opacity-45' : 'opacity-100'
                              }`}
                            />
                            {sl.text?.trim() ? (
                              <p
                                className={`relative z-10 font-semibold text-white whitespace-pre-line ${
                                  slideColumns === 4
                                    ? 'text-[10px] leading-tight line-clamp-3'
                                    : slideColumns === 3
                                    ? 'text-[11px] leading-snug line-clamp-4'
                                    : 'text-xs leading-snug line-clamp-4'
                                }`}
                              >
                                {sl.text}
                              </p>
                            ) : null}
                          </>
                        )}
                      </div>
                      <div
                        className={`flex items-center justify-between gap-1 px-2 py-1.5 text-[11px] ${
                          isLiveSlide ? 'bg-emerald-950/60' : 'bg-[#070B12]'
                        }`}
                      >
                        <span
                          className={`truncate font-mono-tabular ${
                            isLiveSlide ? 'text-emerald-200 font-bold' : 'text-slate-300 font-semibold'
                          }`}
                        >
                          {sl.idx + 1} · {sl.label}
                        </span>
                        {isLiveSlide && (
                          <span className="inline-flex items-center rounded px-1 py-0.5 text-[9px] font-bold bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 shrink-0">
                            AL AIRE
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )
          ) : selectedItem?.item_type === 'bible' ? (
            (() => {
              const payload = JSON.parse(selectedItem.payload_json || '{}');
              const verseList: Array<{ id: string; verse: number; text: string }> = Array.isArray(payload.verses)
                ? payload.verses
                : [];
              const nextItem = currentEvent?.items?.[selectedItemIdx + 1];

              if (verseList.length > 1) {
                return (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#1E2942] bg-[#070B12] px-3.5 py-2.5">
                      <div className="text-xs font-semibold text-white">{selectedItem.title}</div>
                      <button
                        type="button"
                        onClick={() =>
                          onSendProjection({
                            mode: 'live',
                            itemType: 'bible',
                            itemId: `${selectedItem.id}-all`,
                            title: selectedItem.title,
                            content: payload.text || verseList.map((v) => `${v.verse} ${v.text}`).join(' '),
                            reference: selectedItem.title,
                            sectionLabel: 'Escritura',
                            slideIndex: 0,
                            totalSlides: 1,
                            nextLabel: '',
                            nextContent: '',
                            nextItemTitle: nextItem ? nextItem.title : 'Fin del servicio',
                            backgroundUrl: (typeof payload.backgroundUrl === 'string' && payload.backgroundUrl) || quickBibleBgUrl,
                            mediaType: 'image',
                            activeEventId: currentEvent?.id || null,
                            activeEventName: currentEvent?.name || 'Casa de Campeones',
                            activeEventItemIndex: selectedItemIdx,
                          })
                        }
                        className="px-3 py-1.5 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400 whitespace-nowrap"
                      >
                        Proyectar todos juntos
                      </button>
                    </div>
                    <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                      {verseList.map((v, vIdx) => {
                        const nextV = verseList[vIdx + 1];
                        const vRef = `${payload.bookName || ''} ${payload.chapter || ''}:${v.verse}${
                          payload.versionCode ? ` (${payload.versionCode})` : ''
                        }`;
                        const isLiveVerse =
                          proj?.itemId === selectedItem.id && proj?.slideIndex === vIdx && proj?.mode === 'live';
                        return (
                          <button
                            type="button"
                            key={v.id || v.verse}
                            onClick={() =>
                              onSendProjection({
                                mode: 'live',
                                itemType: 'bible',
                                itemId: selectedItem.id,
                                title: vRef,
                                content: v.text,
                                reference: vRef,
                                sectionLabel: `Versículo ${v.verse}`,
                                slideIndex: vIdx,
                                totalSlides: verseList.length,
                                nextLabel: nextV ? `Versículo ${nextV.verse}` : '',
                                nextContent: nextV ? nextV.text : '',
                                nextItemTitle: nextItem ? nextItem.title : 'Fin del servicio',
                                backgroundUrl: (typeof payload.backgroundUrl === 'string' && payload.backgroundUrl) || quickBibleBgUrl,
                                mediaType: 'image',
                                activeEventId: currentEvent?.id || null,
                                activeEventName: currentEvent?.name || 'Casa de Campeones',
                                activeEventItemIndex: selectedItemIdx,
                              })
                            }
                            className={`w-full text-left rounded-lg border p-3 transition-colors ${
                              isLiveVerse
                                ? 'border-emerald-500 bg-emerald-500/12 ring-1 ring-emerald-500/40'
                                : 'border-[#1E2942] bg-[#070B12] hover:border-cyan-500/50'
                            }`}
                          >
                            <div className="flex items-center justify-between text-xs mb-1">
                              <span className={isLiveVerse ? 'text-emerald-300 font-bold' : 'text-cyan-400 font-semibold'}>
                                {vRef}
                              </span>
                              {isLiveVerse && (
                                <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold bg-emerald-500/20 border border-emerald-500/40 text-emerald-300">
                                  AL AIRE
                                </span>
                              )}
                            </div>
                            <p className="text-sm text-slate-100 leading-relaxed">{v.text}</p>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              }

              const isSingleBibleLive =
                proj?.mode === 'live' &&
                proj?.itemType === 'bible' &&
                (proj?.itemId === (selectedItem.reference_id || selectedItem.id) ||
                  (proj?.activeEventId === currentEvent?.id && proj?.activeEventItemIndex === selectedItemIdx));

              return (
                <div
                  className={`rounded-lg border p-4 space-y-3 ${
                    isSingleBibleLive
                      ? 'border-emerald-500/70 bg-emerald-500/10'
                      : 'border-[#1E2942] bg-[#070B12]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-white">{selectedItem.title}</div>
                    {isSingleBibleLive && (
                      <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 shrink-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                        AL AIRE
                      </span>
                    )}
                  </div>
                  {payload.text && <p className="text-sm text-slate-300 leading-relaxed">“{payload.text}”</p>}
                  <button
                    type="button"
                    onClick={async () => {
                      let verseText = payload.text;
                      let verseId = selectedItem.reference_id || selectedItem.id;
                      if (!verseText) {
                        const bible = bibles.verses.length ? bibles : await apiFetch('/api/bibles');
                        const targetVer = bible.versions.find(
                          (vr: any) =>
                            (payload.versionId && vr.id === payload.versionId) ||
                            (payload.versionCode && String(vr.code).toUpperCase() === String(payload.versionCode).toUpperCase())
                        ) || bible.versions[0];
                        const book = bible.books.find(
                          (b: any) =>
                            (!targetVer || b.version_id === targetVer.id) &&
                            (b.id === payload.bookId || b.name === payload.bookName)
                        );
                        let verse = bible.verses.find(
                          (v: any) =>
                            (!targetVer || v.version_id === targetVer.id) &&
                            v.book_id === book?.id &&
                            Number(v.chapter) === Number(payload.chapter) &&
                            Number(v.verse) === Number(payload.verse)
                        );
                        if (!verse && targetVer && book && payload.chapter) {
                          try {
                            const chRes = await apiFetch(
                              `/api/bibles/chapter?versionId=${encodeURIComponent(targetVer.id)}&bookId=${encodeURIComponent(
                                book.id
                              )}&chapter=${encodeURIComponent(String(payload.chapter))}`
                            );
                            verse = chRes?.verses?.find((v: any) => Number(v.verse) === Number(payload.verse));
                          } catch {
                            // ignore offline fallback
                          }
                        }
                        if (verse) {
                          verseText = verse.text;
                          verseId = verse.id;
                        }
                      }
                      if (verseText) {
                        onSendProjection({
                          mode: 'live',
                          itemType: 'bible',
                          itemId: verseId,
                          title: selectedItem.title,
                          content: verseText,
                          reference: selectedItem.title,
                          sectionLabel: 'Escritura',
                          slideIndex: 0,
                          totalSlides: 1,
                          nextLabel: '',
                          nextContent: '',
                          nextItemTitle: nextItem ? nextItem.title : 'Fin del servicio',
                          backgroundUrl: (typeof payload.backgroundUrl === 'string' && payload.backgroundUrl) || quickBibleBgUrl,
                          mediaType: 'image',
                          activeEventId: currentEvent?.id || null,
                          activeEventName: currentEvent?.name || 'Casa de Campeones',
                          activeEventItemIndex: selectedItemIdx,
                        });
                      }
                    }}
                    className="px-4 py-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400"
                  >
                    Proyectar Cita Bíblica
                  </button>
                </div>
              );
            })()
          ) : selectedMediaAsset ? (
            (() => {
              const isVideoKind =
                selectedMediaAsset.media_type === 'video' || selectedMediaAsset.media_type === 'youtube';
              const isThisLive =
                proj?.mode !== 'blackout' &&
                proj?.mode !== 'logo' &&
                (proj?.itemId === selectedMediaAsset.id ||
                  (selectedMediaAsset.media_type === 'video' && proj?.mediaUrl === selectedMediaAsset.url) ||
                  (selectedMediaAsset.media_type === 'youtube' &&
                    proj?.youtubeId === selectedMediaAsset.youtube_id));

              return (
                <div
                  className={`rounded-lg border p-4 space-y-3 ${
                    isThisLive
                      ? 'border-emerald-500/70 bg-emerald-500/10'
                      : 'border-[#1E2942] bg-[#070B12]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-white truncate">{selectedMediaAsset.title}</div>
                    {isThisLive && (
                      <span className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-bold bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 shrink-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                        AL AIRE
                      </span>
                    )}
                  </div>
                  {selectedMediaAsset.media_type === 'image' && (
                    <img
                      src={selectedMediaAsset.url}
                      alt={selectedMediaAsset.title}
                      referrerPolicy="no-referrer"
                      className="w-full aspect-video object-cover rounded-lg border border-[#1E2942]"
                    />
                  )}
                  {selectedMediaAsset.media_type === 'video' && (
                    <div className="space-y-1.5">
                      <video
                        src={selectedMediaAsset.url}
                        controls
                        muted
                        preload="metadata"
                        className="w-full aspect-video rounded-lg border border-[#1E2942] bg-black"
                      />
                      <p className="text-[11px] text-slate-400">
                        Vista previa local sin audio. Controla la reproducción de sala desde los botones o la barra de video.
                      </p>
                    </div>
                  )}
                  {selectedMediaAsset.media_type === 'youtube' && selectedMediaAsset.youtube_id && (
                    <img
                      src={`https://img.youtube.com/vi/${encodeURIComponent(selectedMediaAsset.youtube_id)}/hqdefault.jpg`}
                      alt={selectedMediaAsset.title}
                      referrerPolicy="no-referrer"
                      className="w-full aspect-video object-cover rounded-lg border border-[#1E2942] bg-black"
                    />
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => projectMediaAsset(selectedMediaAsset, selectedItemIdx)}
                      className="px-4 py-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400"
                    >
                      {isThisLive
                        ? `Reiniciar ${selectedMediaAsset.media_type === 'youtube' ? 'YouTube' : selectedMediaAsset.media_type === 'video' ? 'Video' : 'Imagen'} en Vivo`
                        : `Proyectar ${
                            selectedMediaAsset.media_type === 'image'
                              ? 'Imagen'
                              : selectedMediaAsset.media_type === 'video'
                              ? 'Video'
                              : 'YouTube'
                          } en Vivo`}
                    </button>
                    {isVideoKind && isThisLive && (
                      <button
                        type="button"
                        onClick={() =>
                          onVideoCommand?.({ action: proj?.videoPlaying === false ? 'play' : 'pause' })
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#1E2942] bg-[#151D2E] text-xs font-semibold text-white hover:border-cyan-500/50"
                      >
                        {proj?.videoPlaying === false ? (
                          <>
                            <Play className="w-3.5 h-3.5 text-cyan-400" />
                            Reanudar
                          </>
                        ) : (
                          <>
                            <Pause className="w-3.5 h-3.5 text-cyan-400" />
                            Pausar en vivo
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              );
            })()
          ) : (
            <div className="rounded-lg border border-dashed border-[#1E2942] bg-[#070B12] p-4 text-center text-xs text-slate-400">
              Selecciona un elemento de la escaleta para proyectar sus bloques o contenido en vivo.
            </div>
          )}
        </div>
      </div>
      </div>

      {/* Right: Fixed Program Output Monitor + Consolidated Quick Controls (Sticky on Desktop with Internal Scroll) */}
      <div
        className={`lg:col-span-4 space-y-2.5 lg:sticky lg:top-14 lg:h-[calc(100vh-7.25rem)] lg:overflow-y-auto lg:overscroll-contain lg:pr-1 ${
          mobilePane === 'output' ? 'block' : 'hidden lg:block'
        }`}
      >
          {/* Program Output Preview */}
          <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3 space-y-2">
            <div className="flex items-center justify-between text-xs gap-2">
              <span className="font-semibold text-white truncate">Salida en Vivo (Congregación)</span>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={getSurfaceHref('projection')}
                  target="cdc_projection_screen"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-cyan-300 hover:underline"
                >
                  Abrir pantalla <ExternalLink className="w-3 h-3" />
                </a>
                <button
                  type="button"
                  onClick={() => {
                    const requestedAt = new Date().toISOString();
                    onVideoCommand?.({ action: 'pause' });
                    onAudioCommand?.('primary', { status: 'stopped', positionSec: 0 });
                    onAudioCommand?.('secondary', { status: 'stopped', positionSec: 0 });
                    try {
                      if (typeof BroadcastChannel !== 'undefined') {
                        const ctrlChannel = new BroadcastChannel('cdc_projection_window_ctrl');
                        ctrlChannel.postMessage({ type: 'close-projection', requestedAt });
                        ctrlChannel.close();
                      }
                    } catch {
                      // ignore BroadcastChannel failures
                    }
                    onSendProjection({
                      mode: 'blackout',
                      content: '',
                      title: '',
                      subtitle: '',
                      reference: '',
                      sectionLabel: '',
                      mediaType: 'none',
                      mediaUrl: '',
                      youtubeId: '',
                      slideImageUrl: '',
                      slideCanvas: null,
                      videoPlaying: false,
                      closeRequestedAt: requestedAt,
                    });
                  }}
                  title="Detener en vivo y cerrar pantalla de proyección"
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold border border-rose-500/40 text-rose-300 hover:bg-rose-600 hover:text-white transition-colors"
                >
                  <Power className="w-3 h-3" />
                  Detener
                </button>
              </div>
            </div>
            <div
              className={`relative aspect-video rounded-lg overflow-hidden border border-[#1E2942] bg-black flex p-3 ${
                proj?.textPosition === 'lower-third'
                  ? 'items-end justify-center pb-3'
                  : proj?.textPosition === 'top'
                  ? 'items-start justify-center pt-3'
                  : 'items-center justify-center'
              }`}
            >
              {proj?.mode !== 'logo' &&
              proj?.itemType === 'slide' &&
              proj?.slideRenderMode === 'image_slide' &&
              (proj?.slideImageUrl || proj?.backgroundUrl) ? (
                <img
                  src={resolveAssetUrl(proj.slideImageUrl || proj.backgroundUrl)}
                  alt={proj.title || 'Diapositiva'}
                  referrerPolicy="no-referrer"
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
                      className="absolute inset-0 w-full h-full object-cover transition-[filter] duration-200"
                    />
                  ) : proj?.mode !== 'logo' && proj?.mediaType === 'video' && proj?.mediaUrl ? (
                    <PreviewVideoMonitor
                      src={resolveAssetUrl(proj.mediaUrl)}
                      playing={proj.videoPlaying !== false}
                      loop={Boolean(proj.videoLoop)}
                      brightness={proj?.bgBrightness ?? 100}
                      positionSec={proj.videoPositionSec}
                    />
                  ) : proj?.backgroundUrl ? (
                    <img
                      src={resolveAssetUrl(proj.backgroundUrl)}
                      alt="Salida actual"
                      referrerPolicy="no-referrer"
                      style={{ filter: `brightness(${(proj?.bgBrightness ?? 100) / 100})` }}
                      className="absolute inset-0 w-full h-full object-cover transition-[filter] duration-200"
                    />
                  ) : null}
                  {proj?.mediaType !== 'youtube' &&
                    !(proj?.mediaType === 'video' && !proj?.content) &&
                    !(proj?.itemType === 'slide' && !proj?.content?.trim()) && (
                      <div
                        className="absolute inset-0 pointer-events-none transition-colors duration-200"
                        style={{ backgroundColor: `rgba(0, 0, 0, ${(proj?.bgDarkness ?? 55) / 100})` }}
                      />
                    )}
                  {proj?.mode === 'logo' ? (
                    <p className="relative z-10 text-xs font-bold text-white">Casa de Campeones (Logo)</p>
                  ) : proj?.itemType === 'image' && !proj?.content ? null : proj?.mediaType === 'youtube' ||
                    proj?.mediaType === 'video' ? (
                    <div className="absolute top-2 left-2 z-10 rounded-md bg-black/80 border border-white/15 px-2.5 py-1 text-[11px] font-semibold text-white max-w-[90%] truncate">
                      {proj.mediaType === 'youtube' ? 'YouTube' : 'Video'} · {proj.videoPlaying === false ? 'Pausado' : 'Al aire'} · {proj.title}
                    </div>
                  ) : proj?.mode !== 'clear_text' &&
                    (proj?.itemType !== 'slide' || Boolean(proj?.content && proj.content.trim())) ? (
                    <div
                      className={`relative z-10 w-full ${
                        proj?.textBackdrop === 'box'
                          ? 'rounded-lg bg-black/60 px-3 py-2 border border-white/10'
                          : proj?.textBackdrop === 'gradient'
                          ? 'bg-gradient-to-r from-black/0 via-black/75 to-black/0 px-3 py-1.5'
                          : ''
                      } ${
                        proj?.textAlign === 'left'
                          ? 'text-left'
                          : proj?.textAlign === 'right'
                          ? 'text-right'
                          : 'text-center'
                      }`}
                    >
                      {Boolean(proj?.showSongMeta) && proj?.itemType === 'song' && proj?.sectionLabel && (
                        <div className="text-[9px] font-semibold uppercase tracking-widest text-cyan-300 mb-0.5 truncate">
                          {proj.title} · {proj.sectionLabel}
                        </div>
                      )}
                      <p
                        className="text-xs font-bold whitespace-pre-line line-clamp-4"
                        style={{
                          fontFamily: proj?.fontFamily || 'Outfit',
                          color: proj?.textColor || '#FFFFFF',
                          textTransform: proj?.textTransform || 'none',
                        }}
                      >
                        {proj?.content || (proj?.itemType === 'slide' ? '' : proj?.title) || 'En espera'}
                      </p>
                      {proj?.reference && (
                        <p
                          className="mt-1 font-semibold text-cyan-300 truncate"
                          style={{
                            fontSize: `${Math.max(9, Math.round((proj?.referenceFontSize ?? 26) * 0.36))}px`,
                          }}
                        >
                          {proj.reference}
                        </p>
                      )}
                    </div>
                  ) : null}
                </>
              )}
              {proj?.mode === 'blackout' && (
                <div className="absolute inset-0 z-20 bg-black flex items-center justify-center">
                  <p className="text-xs font-bold text-red-300">PANTALLA NEGRA</p>
                </div>
              )}
            </div>
          </div>

          {/* Live Video Transport Controls */}
          {proj &&
            (proj.mediaType === 'video' || proj.mediaType === 'youtube') &&
            proj.mode !== 'logo' && (() => {
              const isPlaying = proj.videoPlaying !== false;
              const duration = Math.max(0, Number(proj.videoDurationSec || 0));
              const currentPos = seekingSec !== null ? seekingSec : Math.max(0, Number(proj.videoPositionSec || 0));
              const volumeVal = draggingVolume !== null ? draggingVolume : (proj.videoVolume ?? 100);
              const isMuted = Boolean(proj.videoMuted);
              const isLoop = Boolean(proj.videoLoop);

              return (
                <div className="rounded-xl border border-cyan-500/40 bg-[#0E1420] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-slate-400">
                        Control de Video en Vivo · {isPlaying ? 'Reproduciendo' : 'Pausado'}
                      </div>
                      <div className="text-xs font-semibold text-white truncate">{proj.title}</div>
                    </div>
                    <div className="font-mono-tabular text-xs text-cyan-300 shrink-0">
                      {formatVideoTime(currentPos)} / {duration > 0 ? formatVideoTime(duration) : '--:--'}
                    </div>
                  </div>

                  {proj.videoAutoplayMuted && !isMuted && (
                    <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
                      El navegador inició el video sin sonido en la ventana de Proyección. Haz clic en{' '}
                      <strong className="text-white">Activar audio</strong> (o en cualquier lugar de esa pantalla) para habilitar sonido.
                    </div>
                  )}

                  {/* Timeline Seek Scrubber */}
                  <input
                    type="range"
                    min={0}
                    max={Math.max(1, Math.floor(duration || currentPos || 1))}
                    step={1}
                    disabled={duration <= 0}
                    value={Math.min(Math.floor(duration || currentPos || 1), Math.floor(currentPos))}
                    onChange={(e) => setSeekingSec(Number(e.target.value))}
                    onPointerUp={(e) => {
                      const val = Number((e.target as HTMLInputElement).value);
                      setSeekingSec(null);
                      onVideoCommand?.({ action: 'seek', timeSec: val });
                    }}
                    onKeyUp={(e) => {
                      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Home' || e.key === 'End') {
                        const val = Number((e.target as HTMLInputElement).value);
                        setSeekingSec(null);
                        onVideoCommand?.({ action: 'seek', timeSec: val });
                      }
                    }}
                    aria-label="Línea de tiempo del video"
                    className="w-full accent-cyan-400 disabled:opacity-40 cursor-pointer"
                  />

                  {/* Transport Buttons */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onVideoCommand?.({ action: isPlaying ? 'pause' : 'play' })}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 transition-colors"
                    >
                      {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                      {isPlaying ? 'Pausar' : 'Reproducir'}
                    </button>

                    <button
                      type="button"
                      onClick={() => onVideoCommand?.({ action: 'restart' })}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 text-xs text-slate-200 hover:border-cyan-500/40"
                      title="Reiniciar desde 00:00"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reiniciar
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onVideoCommand?.({ action: 'seek', timeSec: Math.max(0, currentPos - 10) })
                      }
                      className="rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 font-mono-tabular text-xs text-slate-200 hover:border-cyan-500/40"
                      title="Retroceder 10 segundos"
                    >
                      -10s
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        onVideoCommand?.({
                          action: 'seek',
                          timeSec: duration > 0 ? Math.min(duration, currentPos + 10) : currentPos + 10,
                        })
                      }
                      className="rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 font-mono-tabular text-xs text-slate-200 hover:border-cyan-500/40"
                      title="Adelantar 10 segundos"
                    >
                      +10s
                    </button>

                    <button
                      type="button"
                      onClick={() => onVideoCommand?.({ loop: !isLoop })}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ml-auto ${
                        isLoop
                          ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                          : 'border-[#1E2942] bg-[#070B12] text-slate-300 hover:text-white'
                      }`}
                      title="Repetir video al terminar"
                    >
                      <Repeat className="w-3.5 h-3.5" />
                      Repetir
                    </button>
                  </div>

                  {/* Audio / Volume Row */}
                  <div className="flex items-center gap-2.5 border-t border-[#1E2942] pt-2.5">
                    <button
                      type="button"
                      onClick={() => onVideoCommand?.({ muted: !isMuted })}
                      className={`p-1.5 rounded-lg border ${
                        isMuted || proj.videoAutoplayMuted
                          ? 'border-red-500/50 bg-red-500/15 text-red-300'
                          : 'border-[#1E2942] bg-[#070B12] text-slate-200 hover:text-white'
                      }`}
                      title={isMuted ? 'Activar audio' : 'Silenciar video'}
                    >
                      {isMuted || proj.videoAutoplayMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={volumeVal}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setDraggingVolume(val);
                        const now = Date.now();
                        if (now - lastVolumeSentAtRef.current >= 90) {
                          lastVolumeSentAtRef.current = now;
                          onVideoCommand?.({ volume: val });
                        }
                      }}
                      onPointerUp={(e) => {
                        const val = Number((e.target as HTMLInputElement).value);
                        setDraggingVolume(null);
                        lastVolumeSentAtRef.current = Date.now();
                        onVideoCommand?.({ volume: val });
                      }}
                      onKeyUp={(e) => {
                        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'Home' || e.key === 'End') {
                          const val = Number((e.target as HTMLInputElement).value);
                          setDraggingVolume(null);
                          lastVolumeSentAtRef.current = Date.now();
                          onVideoCommand?.({ volume: val });
                        }
                      }}
                      onBlur={() => setDraggingVolume(null)}
                      aria-label="Volumen del video proyectado"
                      className="flex-1 accent-cyan-400 cursor-pointer"
                    />
                    <span className="font-mono-tabular text-xs text-slate-300 w-9 text-right">
                      {volumeVal}%
                    </span>
                  </div>
                </div>
              );
            })()}

          {/* Consolidated Quick Controls: Fondo y Letras | Biblia | OBS y Tarima */}
          <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-4 space-y-3">
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-[#1E2942] bg-[#070B12] p-1">
              <button
                type="button"
                onClick={() => setRightTab('style')}
                className={`py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
                  rightTab === 'style' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                Fondo y Letras
              </button>
              <button
                type="button"
                onClick={() => setRightTab('bible')}
                className={`py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
                  rightTab === 'bible' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                Biblia
              </button>
              <button
                type="button"
                onClick={() => setRightTab('broadcast')}
                className={`py-1.5 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
                  rightTab === 'broadcast' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                OBS y Tarima
              </button>
            </div>

            {rightTab === 'bible' && (() => {
              const matchedQuickVerses = parsedQuickCitation?.verseStart
                ? quickBibleChapterVerses.filter(
                    (v) =>
                      Number(v.verse) >= parsedQuickCitation.verseStart! &&
                      Number(v.verse) <= (parsedQuickCitation.verseEnd || parsedQuickCitation.verseStart!)
                  )
                : quickBibleChapterVerses;

              const handleStartQuickDownload = async () => {
                if (!activeQuickBibleVersion) return;
                quickBibleDownloadAbortRef.current?.abort();
                const ctrl = new AbortController();
                quickBibleDownloadAbortRef.current = ctrl;
                await downloadFullBibleVersion({
                  versionCode: activeQuickBibleVersion.code,
                  versionId: activeQuickBibleVersion.id,
                  booksForVersion: quickBibleBooks,
                  signal: ctrl.signal,
                  onProgress: setQuickBibleDownloadProgress,
                });
              };

              const resolveAndActOnQuickOption = async (
                opt: BibleReferenceOption,
                mode: 'open' | 'project' | 'add'
              ) => {
                if (!quickBibleVersionId) return;
                const targetBook = quickBibleBooks.find((b) => b.book_order === opt.bookOrder);
                if (!targetBook) return;
                setQuickBibleBookId(targetBook.id);
                setQuickBibleChapter(opt.chapter);
                if (mode === 'open') {
                  await loadQuickBibleChapter(quickBibleVersionId, targetBook.id, opt.chapter);
                  return;
                }

                let chVerses: any[] = [...bibles.verses, ...quickBibleFetchedVerses]
                  .filter(
                    (v) =>
                      v.version_id === quickBibleVersionId &&
                      v.book_id === targetBook.id &&
                      Number(v.chapter) === Number(opt.chapter)
                  )
                  .sort((a, b) => Number(a.verse) - Number(b.verse));

                if (chVerses.length === 0) {
                  try {
                    const params = new URLSearchParams({
                      versionId: quickBibleVersionId,
                      bookId: targetBook.id,
                      chapter: String(opt.chapter),
                    });
                    const res = await apiFetch(`/api/bibles/chapter?${params.toString()}`);
                    if (Array.isArray(res?.verses)) chVerses = res.verses;
                  } catch {
                    // ignore
                  }
                }

                const chosen = opt.verseStart
                  ? chVerses.filter(
                      (v) =>
                        Number(v.verse) >= opt.verseStart! &&
                        Number(v.verse) <= (opt.verseEnd || opt.verseStart!)
                    )
                  : chVerses.slice(0, 1);

                if (chosen.length === 0) return;

                if (mode === 'project') {
                  projectQuickBibleVerses(
                    chosen,
                    targetBook.name,
                    opt.chapter,
                    activeQuickBibleVersion?.code
                  );
                } else if (mode === 'add' && currentEvent) {
                  const rangeStr = formatVerseNumbers(chosen.map((v) => Number(v.verse)));
                  const title = `${targetBook.name} ${opt.chapter}:${rangeStr}${
                    activeQuickBibleVersion?.code ? ` (${activeQuickBibleVersion.code})` : ''
                  }`;
                  const combinedText = chosen
                    .map((v) => (chosen.length > 1 ? `${v.verse} ${v.text}` : v.text))
                    .join(' ');
                  await addResourceToEvent('bible', chosen[0].id, title, combinedText.slice(0, 65), {
                    versionId: activeQuickBibleVersion?.id,
                    versionCode: activeQuickBibleVersion?.code,
                    bookId: targetBook.id,
                    bookName: targetBook.name,
                    chapter: opt.chapter,
                    verse: chosen[0].verse,
                    verseEnd: chosen[chosen.length - 1].verse,
                    text: combinedText,
                    verses: chosen.map((v) => ({ id: v.id, verse: v.verse, text: v.text })),
                  });
                  setQuickBibleFeedback(`Agregado: ${title}`);
                  setTimeout(() => setQuickBibleFeedback(''), 2400);
                }
              };

              const handleQuickBibleSubmit = async (projectNow: boolean) => {
                if (parsedQuickCitation) {
                  const targetBook = quickBibleBooks.find((b) => b.book_order === parsedQuickCitation.bookOrder);
                  await resolveAndActOnQuickOption(
                    {
                      id: 'submit',
                      kind: 'citation',
                      bookOrder: parsedQuickCitation.bookOrder,
                      bookName: parsedQuickCitation.bookName,
                      shortName: targetBook?.short_name || parsedQuickCitation.bookName,
                      testament: targetBook?.testament === 'AT' ? 'AT' : 'NT',
                      chaptersCount: targetBook?.chapters_count || 1,
                      chapter: parsedQuickCitation.chapter,
                      verseStart: parsedQuickCitation.verseStart,
                      verseEnd: parsedQuickCitation.verseEnd,
                      label: `${parsedQuickCitation.bookName} ${parsedQuickCitation.chapter}`,
                    },
                    projectNow ? 'project' : 'open'
                  );
                } else if (quickReferenceOptions.length > 0) {
                  await resolveAndActOnQuickOption(
                    quickReferenceOptions[0],
                    projectNow ? 'project' : 'open'
                  );
                }
              };

              return (
                <div className="space-y-3">
                  {/* Offline Cache Status & Quick Download */}
                  <div className="rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-300 inline-flex items-center gap-1.5">
                      {activeQuickBibleStats?.isComplete ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                          <span className="text-emerald-300 font-semibold">
                            {activeQuickBibleVersion?.code} 100% offline
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="font-semibold text-white">{activeQuickBibleVersion?.code}:</span>
                          <span className="font-mono-tabular text-cyan-300">
                            {activeQuickBibleStats?.cachedChapters || 0}/{TOTAL_BIBLE_CHAPTERS} cap.
                          </span>
                        </>
                      )}
                    </span>
                    {!activeQuickBibleStats?.isComplete && (
                      <button
                        type="button"
                        disabled={quickBibleDownloadProgress?.status === 'downloading'}
                        onClick={handleStartQuickDownload}
                        className="inline-flex items-center gap-1 rounded px-2 py-0.5 border border-cyan-500/40 bg-cyan-500/15 text-cyan-200 font-semibold hover:bg-cyan-500/25 disabled:opacity-50"
                      >
                        <Download className="w-3 h-3" />
                        Descargar {activeQuickBibleVersion?.code}
                      </button>
                    )}
                  </div>

                  {quickBibleDownloadProgress && (
                    <div className="rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 space-y-1 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-200 truncate">
                          {quickBibleDownloadProgress.status === 'downloading'
                            ? `${quickBibleDownloadProgress.currentBookName} (${quickBibleDownloadProgress.completedChapters}/${quickBibleDownloadProgress.totalChapters})`
                            : quickBibleDownloadProgress.status === 'completed'
                            ? `${quickBibleDownloadProgress.versionCode} lista offline`
                            : quickBibleDownloadProgress.error || 'Descarga pausada'}
                        </span>
                        {quickBibleDownloadProgress.status === 'downloading' ? (
                          <button
                            type="button"
                            onClick={() => quickBibleDownloadAbortRef.current?.abort()}
                            className="text-rose-300 hover:underline shrink-0"
                          >
                            Cancelar
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setQuickBibleDownloadProgress(null)}
                            className="text-slate-400 hover:text-white shrink-0"
                          >
                            Ocultar
                          </button>
                        )}
                      </div>
                      <div className="h-1 w-full rounded-full bg-[#0E1420] overflow-hidden">
                        <div
                          className="h-full bg-cyan-400 transition-all"
                          style={{
                            width: `${Math.min(
                              100,
                              Math.round(
                                (quickBibleDownloadProgress.completedChapters /
                                  quickBibleDownloadProgress.totalChapters) *
                                  100
                              )
                            )}%`,
                          }}
                        />
                      </div>
                    </div>
                  )}

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleQuickBibleSubmit(true);
                    }}
                    className="space-y-2"
                  >
                    <div className="flex gap-1.5">
                      <div className="relative flex-1 min-w-0">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                        <input
                          type="text"
                          value={quickBibleQuery}
                          onChange={(e) => {
                            const val = e.target.value;
                            setQuickBibleQuery(val);
                            const parsed = parseBibleCitation(val);
                            if (parsed) {
                              const bk = quickBibleBooks.find((b) => b.book_order === parsed.bookOrder);
                              if (bk) {
                                setQuickBibleBookId(bk.id);
                                setQuickBibleChapter(parsed.chapter);
                              }
                            }
                          }}
                          placeholder="Buscar cita (Juan 3:16) o frase bíblica..."
                          className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] pl-8 pr-7 py-1.5 text-xs text-white focus:border-cyan-500 focus:outline-none"
                        />
                        {quickBibleQuery && (
                          <button
                            type="button"
                            onClick={() => setQuickBibleQuery('')}
                            className="absolute right-2 top-2 text-slate-400 hover:text-white"
                            title="Limpiar búsqueda"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <select
                        value={quickBibleVersionId}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          const nextVer = bibles.versions.find((v) => v.id === nextId);
                          if (nextVer?.code) recordBibleVersionChoice(nextVer.code);
                          setQuickBibleVersionId(nextId);
                        }}
                        aria-label="Versión bíblica rápida"
                        className="rounded-lg border border-[#1E2942] bg-[#070B12] px-2 py-1.5 text-xs font-semibold text-cyan-300"
                      >
                        {bibles.versions.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.code}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="grid grid-cols-12 gap-1.5">
                      <select
                        value={quickBibleBookId}
                        onChange={(e) => {
                          const nextB = quickBibleBooks.find((b) => b.id === e.target.value);
                          setQuickBibleBookId(e.target.value);
                          if (nextB) {
                            setQuickBibleChapter((prev) => Math.max(1, Math.min(nextB.chapters_count || 1, prev)));
                          }
                          setQuickBibleQuery('');
                        }}
                        aria-label="Libro bíblico rápido"
                        className="col-span-8 rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 text-xs text-white"
                      >
                        {quickBibleBooks.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.book_order}. {b.name}
                          </option>
                        ))}
                      </select>
                      <select
                        value={quickBibleChapter}
                        onChange={(e) => {
                          setQuickBibleChapter(Number(e.target.value));
                          setQuickBibleQuery('');
                        }}
                        aria-label="Capítulo bíblico rápido"
                        className="col-span-4 rounded-lg border border-[#1E2942] bg-[#070B12] px-2 py-1.5 text-xs text-white font-mono-tabular"
                      >
                        {Array.from({ length: activeQuickBibleBook?.chapters_count || 1 }, (_, i) => i + 1).map((ch) => (
                          <option key={ch} value={ch}>
                            Cap. {ch}
                          </option>
                        ))}
                      </select>
                    </div>

                    {parsedQuickCitation && matchedQuickVerses.length > 0 && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="submit"
                          className="flex-1 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
                        >
                          Proyectar {parsedQuickCitation.bookName} {parsedQuickCitation.chapter}
                          {parsedQuickCitation.verseStart
                            ? `:${parsedQuickCitation.verseStart}${
                                parsedQuickCitation.verseEnd && parsedQuickCitation.verseEnd !== parsedQuickCitation.verseStart
                                  ? `-${parsedQuickCitation.verseEnd}`
                                  : ''
                              }`
                            : ''}
                        </button>
                        {currentEvent && (
                          <button
                            type="button"
                            onClick={() =>
                              resolveAndActOnQuickOption(
                                {
                                  id: 'add-parsed',
                                  kind: 'citation',
                                  bookOrder: parsedQuickCitation.bookOrder,
                                  bookName: parsedQuickCitation.bookName,
                                  shortName: activeQuickBibleBook?.short_name || parsedQuickCitation.bookName,
                                  testament: activeQuickBibleBook?.testament === 'AT' ? 'AT' : 'NT',
                                  chaptersCount: activeQuickBibleBook?.chapters_count || 1,
                                  chapter: parsedQuickCitation.chapter,
                                  verseStart: parsedQuickCitation.verseStart,
                                  verseEnd: parsedQuickCitation.verseEnd,
                                  label: `${parsedQuickCitation.bookName} ${parsedQuickCitation.chapter}`,
                                },
                                'add'
                              )
                            }
                            className="rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 text-xs font-medium text-cyan-300 hover:border-cyan-500/40 whitespace-nowrap"
                          >
                            + Escaleta
                          </button>
                        )}
                      </div>
                    )}
                  </form>

                  {quickBibleFeedback && (
                    <div className="text-[11px] text-emerald-300 font-medium">{quickBibleFeedback}</div>
                  )}

                  {/* Quick Smart Search Options (Reference/Book + Offline Phrase Hits) */}
                  {quickBibleQuery.trim().length > 0 && (
                    <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                      {quickReferenceOptions.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-cyan-300">
                            Citas y libros
                          </div>
                          {quickReferenceOptions.map((opt) => (
                            <div
                              key={opt.id}
                              className="rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 flex items-center justify-between gap-2"
                            >
                              <button
                                type="button"
                                onClick={() => resolveAndActOnQuickOption(opt, 'open')}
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
                                  onClick={() => resolveAndActOnQuickOption(opt, 'project')}
                                  className="rounded px-2 py-0.5 text-[10px] font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400"
                                >
                                  Proyectar
                                </button>
                                {currentEvent && (
                                  <button
                                    type="button"
                                    onClick={() => resolveAndActOnQuickOption(opt, 'add')}
                                    className="rounded px-1.5 py-0.5 text-[10px] border border-[#1E2942] text-cyan-300"
                                  >
                                    +
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {quickBibleQuery.trim().length >= 2 && (
                        <div className="space-y-1">
                          <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                            {quickBibleSearchingPhrases && <Loader2 className="w-3 h-3 animate-spin" />}
                            Frase ({quickBiblePhraseResults.length} · {quickBibleSearchedChapters}/
                            {TOTAL_BIBLE_CHAPTERS} cap.)
                          </div>
                          {quickBiblePhraseResults.length === 0 && !quickBibleSearchingPhrases ? (
                            <div className="rounded-lg border border-dashed border-[#1E2942] bg-[#070B12] p-2.5 text-[11px] text-slate-400">
                              Sin coincidencias de frase en caché {activeQuickBibleVersion?.code}.
                            </div>
                          ) : (
                            quickBiblePhraseResults.map((res) => (
                              <div
                                key={res.id}
                                className="rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-2 space-y-1"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono-tabular text-[11px] font-bold text-cyan-300">
                                    {res.bookName} {res.chapter}:{res.verse} ({res.versionCode})
                                  </span>
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        projectQuickBibleVerses(
                                          [{ id: res.id, verse: res.verse, text: res.text }],
                                          res.bookName,
                                          res.chapter,
                                          res.versionCode
                                        )
                                      }
                                      className="rounded px-2 py-0.5 text-[10px] font-semibold bg-cyan-500 text-slate-950 hover:bg-cyan-400"
                                    >
                                      Proyectar
                                    </button>
                                    {currentEvent && (
                                      <button
                                        type="button"
                                        onClick={async () => {
                                          const title = `${res.bookName} ${res.chapter}:${res.verse} (${res.versionCode})`;
                                          await addResourceToEvent(
                                            'bible',
                                            res.id,
                                            title,
                                            res.text.slice(0, 65),
                                            {
                                              versionId: res.versionId,
                                              versionCode: res.versionCode,
                                              bookId: res.bookId,
                                              bookName: res.bookName,
                                              chapter: res.chapter,
                                              verse: res.verse,
                                              verseEnd: res.verse,
                                              text: res.text,
                                              verses: [{ id: res.id, verse: res.verse, text: res.text }],
                                            }
                                          );
                                          setQuickBibleFeedback(`Agregado: ${title}`);
                                          setTimeout(() => setQuickBibleFeedback(''), 2400);
                                        }}
                                        className="rounded px-1.5 py-0.5 text-[10px] border border-[#1E2942] text-cyan-300"
                                      >
                                        +
                                      </button>
                                    )}
                                  </div>
                                </div>
                                <p className="text-xs text-slate-200 leading-relaxed">
                                  {splitBibleHighlightSegments(res.text, quickBibleQuery).map((seg, idx) =>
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
                                  )}
                                </p>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Active Chapter Verses List (when not searching or when exact citation resolved) */}
                  {(!quickBibleQuery.trim() || parsedQuickCitation) && (
                    <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
                      {quickBibleLoading && quickBibleChapterVerses.length === 0 ? (
                        <div className="rounded-lg border border-[#1E2942] bg-[#070B12] p-3 text-xs text-slate-300 flex items-center gap-2">
                          <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin" />
                          Cargando {activeQuickBibleBook?.name} {quickBibleChapter}...
                        </div>
                      ) : matchedQuickVerses.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-[#1E2942] bg-[#070B12] p-3 text-xs text-slate-400 flex items-center justify-between gap-2">
                          <span>Sin versículos disponibles para esta selección.</span>
                          {quickBibleVersionId && quickBibleBookId && (
                            <button
                              type="button"
                              onClick={() => {
                                quickBibleFetchedKeysRef.current.delete(
                                  `${quickBibleVersionId}:${quickBibleBookId}:${quickBibleChapter}`
                                );
                                loadQuickBibleChapter(quickBibleVersionId, quickBibleBookId, quickBibleChapter);
                              }}
                              className="text-cyan-300 hover:underline font-medium"
                            >
                              Reintentar
                            </button>
                          )}
                        </div>
                      ) : (
                        matchedQuickVerses.map((v) => {
                          const isLive =
                            proj?.mode === 'live' && proj?.itemType === 'bible' && proj?.itemId === v.id;
                          return (
                            <button
                              key={v.id}
                              type="button"
                              onClick={() =>
                                projectQuickBibleVerses(
                                  [v],
                                  activeQuickBibleBook?.name || '',
                                  quickBibleChapter,
                                  activeQuickBibleVersion?.code
                                )
                              }
                              className={`w-full text-left rounded-lg border px-2.5 py-2 transition-colors ${
                                isLive
                                  ? 'border-emerald-500 bg-emerald-500/12'
                                  : 'border-[#1E2942] bg-[#070B12] hover:border-cyan-500/50'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 mb-0.5">
                                <span
                                  className={`font-mono-tabular text-[11px] font-bold ${
                                    isLive ? 'text-emerald-300' : 'text-cyan-300'
                                  }`}
                                >
                                  {activeQuickBibleBook?.name} {quickBibleChapter}:{v.verse} ({activeQuickBibleVersion?.code})
                                </span>
                                {isLive ? (
                                  <span className="rounded px-1.5 py-0.5 text-[10px] font-bold bg-emerald-500/20 border border-emerald-500/40 text-emerald-300">
                                    AL AIRE
                                  </span>
                                ) : (
                                  <span className="text-[10px] text-cyan-300">Proyectar</span>
                                )}
                              </div>
                              <p className="text-xs text-slate-200 leading-relaxed">{v.text}</p>
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })()}

            {rightTab === 'style' && (
              <div className="space-y-3">
                {/* Quick Backgrounds */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="text-[11px] font-medium text-slate-400">Cambiar Fondo</span>
                    <button
                      type="button"
                      onClick={() => {
                        setLocalSplitMode('full');
                        onSendProjection({
                          transition: 'fade',
                          transitionMs: 380,
                          bgDarkness: 55,
                          bgBrightness: 100,
                          fontFamily: 'Outfit',
                          fontSize: 64,
                          textColor: '#FFFFFF',
                          textAlign: 'center',
                          textPosition: 'center',
                          textTransform: 'none',
                          textBackdrop: 'shadow',
                          lyricsSplitMode: 'full',
                          showSongMeta: true,
                        });
                      }}
                      className="text-[11px] text-cyan-300 hover:underline"
                    >
                      Restablecer todo
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 max-h-44 overflow-y-auto pr-0.5">
                    {(() => {
                      const combined = [
                        ...media
                          .filter((m) => m.media_type === 'image')
                          .map((img) => ({ id: img.id, title: img.title, url: img.url })),
                        ...BUNDLED_SANCTUARY_BACKDROPS,
                      ];
                      const seen = new Set<string>();
                      return combined
                        .filter((item) => {
                          if (!item.url || seen.has(item.url)) return false;
                          seen.add(item.url);
                          return true;
                        })
                        .slice(0, 12);
                    })().map((img) => (
                        <button
                          type="button"
                          key={img.id}
                          onClick={() => {
                            const bgUrl = img.url;
                            onSendProjection({
                              backgroundUrl: bgUrl,
                              mediaType: 'image',
                              mediaUrl: '',
                              youtubeId: '',
                              videoPlaying: false,
                              mode: proj?.mode === 'clear_text' ? 'clear_text' : 'live',
                            });

                            const liveIsSong =
                              proj?.itemType === 'song' && Boolean(proj?.itemId) && proj?.mode !== 'blackout';
                            const liveIsBible =
                              proj?.itemType === 'bible' && proj?.mode !== 'blackout';

                            const targetSongId = liveIsSong
                              ? String(proj!.itemId)
                              : !liveIsBible && selectedItem?.item_type === 'song' && selectedItem?.reference_id
                              ? String(selectedItem.reference_id)
                              : '';

                            if (targetSongId) {
                              const targetSong = songs.find((s) => s.id === targetSongId);
                              setSongs((prev) =>
                                prev.map((s) => (s.id === targetSongId ? { ...s, background_url: bgUrl } : s))
                              );
                              if (targetSong) {
                                void apiFetch(`/api/songs/${targetSong.id}`, {
                                  method: 'PUT',
                                  body: JSON.stringify({
                                    title: targetSong.title,
                                    author: targetSong.author,
                                    musical_key: targetSong.musical_key,
                                    bpm: targetSong.bpm,
                                    category: targetSong.category,
                                    background_url: bgUrl,
                                    sections: targetSong.sections,
                                  }),
                                }).catch(() => {});
                              }
                              return;
                            }

                            const isBibleContext =
                              liveIsBible ||
                              selectedItem?.item_type === 'bible';

                            if (isBibleContext) {
                              setQuickBibleBgUrl(bgUrl);
                              try {
                                localStorage.setItem('cdc_live_bible_background', bgUrl);
                              } catch {
                                // ignore storage errors
                              }

                              if (currentEvent) {
                                const targetBibleItemId =
                                  liveIsBible &&
                                  typeof proj?.activeEventItemIndex === 'number' &&
                                  proj.activeEventItemIndex >= 0 &&
                                  currentEvent.items?.[proj.activeEventItemIndex]?.item_type === 'bible'
                                    ? currentEvent.items[proj.activeEventItemIndex].id
                                    : selectedItem?.item_type === 'bible'
                                    ? selectedItem.id
                                    : '';

                                if (targetBibleItemId) {
                                  const nextItems = (currentEvent.items || []).map((it: any) => {
                                    if (it.id !== targetBibleItemId) return it;
                                    let parsedPayload: Record<string, unknown> = {};
                                    try {
                                      parsedPayload = JSON.parse(it.payload_json || '{}');
                                    } catch {
                                      parsedPayload = {};
                                    }
                                    const nextPayload = { ...parsedPayload, backgroundUrl: bgUrl };
                                    return {
                                      ...it,
                                      payload: nextPayload,
                                      payload_json: JSON.stringify(nextPayload),
                                    };
                                  });
                                  setEvents((prev) =>
                                    prev.map((ev) =>
                                      ev.id === currentEvent.id ? { ...ev, items: nextItems } : ev
                                    )
                                  );
                                  const updatedSelected = nextItems.find((it: any) => it.id === targetBibleItemId);
                                  if (updatedSelected && selectedItem?.id === targetBibleItemId) {
                                    setSelectedItem(updatedSelected);
                                  }
                                  void apiFetch(`/api/events/${currentEvent.id}`, {
                                    method: 'PUT',
                                    body: JSON.stringify({ ...currentEvent, items: nextItems }),
                                  }).catch(() => {});
                                }
                              }
                            }
                          }}
                          className={`aspect-video rounded-md overflow-hidden border transition-colors ${
                            proj?.backgroundUrl === img.url
                              ? 'border-cyan-500 ring-1 ring-cyan-500'
                              : 'border-[#1E2942] hover:border-cyan-400'
                          }`}
                          title={img.title}
                        >
                          <img
                            src={resolveAssetUrl(img.url)}
                            alt={img.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </button>
                      ))}
                  </div>
                </div>

                {/* Darkness & Brightness Sliders */}
                <div className="grid grid-cols-2 gap-2.5 border-t border-[#1E2942] pt-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-400">Oscuridad</span>
                      <span className="font-mono-tabular text-cyan-300">{proj?.bgDarkness ?? 55}%</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={95}
                      value={proj?.bgDarkness ?? 55}
                      onChange={(e) => onSendProjection({ bgDarkness: Number(e.target.value) })}
                      className="w-full accent-cyan-400"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-400">Brillo</span>
                      <span className="font-mono-tabular text-cyan-300">{proj?.bgBrightness ?? 100}%</span>
                    </div>
                    <input
                      type="range"
                      min={30}
                      max={150}
                      value={proj?.bgBrightness ?? 100}
                      onChange={(e) => onSendProjection({ bgBrightness: Number(e.target.value) })}
                      className="w-full accent-cyan-400"
                    />
                  </div>
                </div>

                {/* Typography, Size, Color & Layout */}
                <div className="space-y-2.5 border-t border-[#1E2942] pt-3">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Tipografía</label>
                    <select
                      value={proj?.fontFamily || 'Outfit'}
                      onChange={(e) => onSendProjection({ fontFamily: e.target.value as ProjectionFontFamily })}
                      style={{ fontFamily: proj?.fontFamily || 'Outfit' }}
                      className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-1.5 text-xs text-white"
                    >
                      {PROJECTION_FONT_OPTIONS.map((f) => (
                        <option key={f.value} value={f.value} style={{ fontFamily: f.value }}>
                          {f.label} — {f.category}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-12 gap-2 items-end">
                    <div className="col-span-7 space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-slate-400">Tamaño</span>
                        <span className="font-mono-tabular text-cyan-300">{proj?.fontSize ?? 64}px</span>
                      </div>
                      <input
                        type="range"
                        min={36}
                        max={96}
                        step={2}
                        value={proj?.fontSize ?? 64}
                        onChange={(e) => onSendProjection({ fontSize: Number(e.target.value) })}
                        className="w-full accent-cyan-400"
                      />
                    </div>
                    <div className="col-span-5 flex items-center justify-end gap-1">
                      {['#FFFFFF', '#FDE047', '#67E8F9', '#E2E8F0'].map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => onSendProjection({ textColor: hex })}
                          className={`w-5 h-5 rounded border ${
                            (proj?.textColor || '#FFFFFF').toUpperCase() === hex
                              ? 'border-cyan-400 ring-1 ring-cyan-400'
                              : 'border-[#1E2942]'
                          }`}
                          style={{ backgroundColor: hex }}
                          title={`Color ${hex}`}
                        />
                      ))}
                      <input
                        type="color"
                        value={proj?.textColor || '#FFFFFF'}
                        onChange={(e) => onSendProjection({ textColor: e.target.value })}
                        className="w-6 h-6 rounded border border-[#1E2942] bg-[#070B12] cursor-pointer"
                        title="Color personalizado"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-400">Tamaño referencia</span>
                      <span className="font-mono-tabular text-cyan-300">{proj?.referenceFontSize ?? 26}px</span>
                    </div>
                    <input
                      type="range"
                      min={14}
                      max={64}
                      step={2}
                      value={proj?.referenceFontSize ?? 26}
                      onChange={(e) => onSendProjection({ referenceFontSize: Number(e.target.value) })}
                      className="w-full accent-cyan-400"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Posición</label>
                      <div className="grid grid-cols-3 gap-1">
                        {(
                          [
                            { id: 'center', label: 'Centro' },
                            { id: 'lower-third', label: 'Inf.' },
                            { id: 'top', label: 'Sup.' },
                          ] as { id: ProjectionTextPosition; label: string }[]
                        ).map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => onSendProjection({ textPosition: p.id })}
                            className={`rounded py-1 text-[11px] font-semibold ${
                              (proj?.textPosition || 'center') === p.id
                                ? 'bg-cyan-500 text-slate-950'
                                : 'border border-[#1E2942] bg-[#070B12] text-slate-300'
                            }`}
                          >
                            {p.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Alineación</label>
                      <div className="grid grid-cols-3 gap-1">
                        {(
                          [
                            { id: 'left', label: 'Izq.' },
                            { id: 'center', label: 'Cen.' },
                            { id: 'right', label: 'Der.' },
                          ] as { id: ProjectionTextAlign; label: string }[]
                        ).map((a) => (
                          <button
                            key={a.id}
                            type="button"
                            onClick={() => onSendProjection({ textAlign: a.id })}
                            className={`rounded py-1 text-[11px] font-semibold ${
                              (proj?.textAlign || 'center') === a.id
                                ? 'bg-cyan-500 text-slate-950'
                                : 'border border-[#1E2942] bg-[#070B12] text-slate-300'
                            }`}
                          >
                            {a.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">Estilo tras letra</label>
                    <div className="grid grid-cols-3 gap-1.5">
                      {(
                        [
                          { id: 'shadow', label: 'Solo sombra' },
                          { id: 'box', label: 'Caja oscura' },
                          { id: 'gradient', label: 'Franja' },
                        ] as { id: ProjectionTextBackdrop; label: string }[]
                      ).map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => onSendProjection({ textBackdrop: b.id })}
                          className={`rounded-md py-1.5 text-[11px] font-semibold ${
                            (proj?.textBackdrop || 'shadow') === b.id
                              ? 'bg-cyan-500 text-slate-950'
                              : 'border border-[#1E2942] bg-[#070B12] text-slate-300 hover:text-white'
                          }`}
                        >
                          {b.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-300">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={(proj?.textTransform || 'none') === 'uppercase'}
                        onChange={(e) =>
                          onSendProjection({
                            textTransform: (e.target.checked ? 'uppercase' : 'none') as ProjectionTextTransform,
                          })
                        }
                        className="accent-cyan-500"
                      />
                      MAYÚSCULAS
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={proj?.showSongMeta !== false}
                        onChange={(e) => onSendProjection({ showSongMeta: e.target.checked })}
                        className="accent-cyan-500"
                      />
                      Título y sección
                    </label>
                  </div>
                </div>

                {/* Collapsible Transition Controls (Single place, zero duplicates) */}
                <div className="border-t border-[#1E2942] pt-2.5">
                  <button
                    type="button"
                    onClick={() => setShowTransitionSettings((v) => !v)}
                    className="w-full flex items-center justify-between text-xs font-medium text-slate-200 hover:text-white py-1"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-400" />
                      Transición ({TRANSITION_LABELS_ES[proj?.transition || 'fade'] || 'Desvanecer'} · {proj?.transitionMs ?? 380}ms)
                    </span>
                    {showTransitionSettings ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                  </button>

                  {showTransitionSettings && (
                    <div className="mt-2.5 space-y-2.5">
                      <div className="grid grid-cols-3 gap-1.5">
                        {(
                          [
                            { id: 'fade', label: 'Desvanecer' },
                            { id: 'slide-up', label: 'Subir' },
                            { id: 'slide-left', label: 'Deslizar' },
                            { id: 'zoom', label: 'Acercar' },
                            { id: 'blur', label: 'Difuminar' },
                            { id: 'none', label: 'Fijo (Corte)' },
                          ] as { id: ProjectionTransition; label: string }[]
                        ).map((tr) => {
                          const active = (proj?.transition || 'fade') === tr.id;
                          return (
                            <button
                              key={tr.id}
                              type="button"
                              onClick={() => onSendProjection({ transition: tr.id })}
                              className={`rounded-md px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                                active
                                  ? 'bg-cyan-500 text-slate-950'
                                  : 'border border-[#1E2942] bg-[#070B12] text-slate-300 hover:text-white'
                              }`}
                            >
                              {tr.label}
                            </button>
                          );
                        })}
                      </div>

                      <div className="grid grid-cols-3 gap-1.5">
                        {[
                          { ms: 180, label: 'Rápida' },
                          { ms: 380, label: 'Normal' },
                          { ms: 750, label: 'Suave' },
                        ].map((sp) => (
                          <button
                            key={sp.ms}
                            type="button"
                            onClick={() => onSendProjection({ transitionMs: sp.ms })}
                            className={`rounded-md px-2 py-1 text-[11px] font-semibold ${
                              (proj?.transitionMs ?? 380) === sp.ms
                                ? 'bg-cyan-500 text-slate-950'
                                : 'border border-[#1E2942] bg-[#070B12] text-slate-300 hover:text-white'
                            }`}
                          >
                            {sp.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {rightTab === 'broadcast' && (
              <div className="space-y-4">
                {/* OBS Overlay Control */}
                {obs && (
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-white">Capa de subtítulos OBS</span>
                      <button
                        type="button"
                        onClick={() => onUpdateObs?.({ visible: !obs.visible })}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                          obs.visible
                            ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-300'
                            : 'bg-red-500/15 border border-red-500/40 text-red-300'
                        }`}
                      >
                        {obs.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                        {obs.visible ? 'Visible' : 'Oculta'}
                      </button>
                    </div>

                    <div className="grid grid-cols-3 gap-1.5">
                      {[
                        { id: 'lower-third', label: 'Inferior' },
                        { id: 'center', label: 'Centro' },
                        { id: 'top-banner', label: 'Superior' },
                      ].map((pos) => (
                        <button
                          key={pos.id}
                          type="button"
                          onClick={() => onUpdateObs?.({ style: { ...obs.style, position: pos.id as any } })}
                          className={`rounded-md py-1.5 text-[11px] font-semibold ${
                            obs.style.position === pos.id
                              ? 'bg-cyan-500 text-slate-950'
                              : 'border border-[#1E2942] bg-[#070B12] text-slate-300 hover:text-white'
                          }`}
                        >
                          {pos.label}
                        </button>
                      ))}
                    </div>

                    {onNavigate && (
                      <button
                        type="button"
                        onClick={() => onNavigate('obs')}
                        className="w-full py-1.5 rounded-lg border border-[#1E2942] bg-[#070B12] text-xs font-medium text-cyan-300 hover:border-cyan-500/40"
                      >
                        Abrir editor completo de OBS
                      </button>
                    )}
                  </div>
                )}

                {/* Stage / Tarima Quick Control */}
                {stage && (
                  <div className="space-y-2.5 border-t border-[#1E2942] pt-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-white">Pantalla de Tarima</span>
                      {stage.messages.length > 0 && (
                        <button
                          type="button"
                          onClick={() => onClearStageMessage?.('all')}
                          className="text-red-300 hover:underline"
                        >
                          Limpiar mensaje
                        </button>
                      )}
                    </div>

                    {stage.messages.length > 0 && (
                      <div className="rounded-lg border border-cyan-500/35 bg-[#070B12] px-3 py-2 flex items-center justify-between gap-2 text-xs">
                        <span className="text-slate-100 truncate flex items-center gap-1.5">
                          <Bell className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                          {stage.messages[0].text}
                        </span>
                        <button
                          type="button"
                          onClick={() => onClearStageMessage?.(stage.messages[0].id)}
                          className="text-slate-400 hover:text-red-300 shrink-0"
                          title="Quitar mensaje"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-1.5">
                      {STAGE_PRESET_MESSAGES.slice(0, 4).map((preset) => (
                        <button
                          type="button"
                          key={preset}
                          onClick={() => onSendStageMessage?.(preset, 'urgent', 'all', false)}
                          className="rounded-md border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 text-[11px] text-slate-200 hover:border-cyan-500/40 text-left truncate"
                          title={preset}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (!quickStageMsg.trim()) return;
                        onSendStageMessage?.(quickStageMsg.trim(), 'urgent', 'all', false);
                        setQuickStageMsg('');
                      }}
                      className="flex gap-1.5"
                    >
                      <input
                        type="text"
                        value={quickStageMsg}
                        onChange={(e) => setQuickStageMsg(e.target.value)}
                        placeholder="Aviso para tarima..."
                        className="flex-1 min-w-0 rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 text-xs text-white"
                      />
                      <button
                        type="submit"
                        className="px-3 py-1.5 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400 shrink-0"
                      >
                        Enviar
                      </button>
                    </form>

                    {stage.timers?.[0] && (
                      <div className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[11px] text-slate-400 truncate">{stage.timers[0].label}</div>
                          <div className="font-mono-tabular text-base font-bold text-white">
                            {Math.floor(stage.timers[0].remainingSec / 60)}:
                            {String(stage.timers[0].remainingSec % 60).padStart(2, '0')}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            onTimerAction?.(stage.timers[0].running ? 'pause' : 'start', { id: stage.timers[0].id })
                          }
                          className="px-3 py-1.5 rounded-md bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400"
                        >
                          {stage.timers[0].running ? 'Pausar' : 'Iniciar'}
                        </button>
                      </div>
                    )}

                    {onNavigate && (
                      <button
                        type="button"
                        onClick={() => onNavigate('stage')}
                        className="w-full py-1.5 rounded-lg border border-[#1E2942] bg-[#070B12] text-xs font-medium text-cyan-300 hover:border-cyan-500/40"
                      >
                        Abrir control completo de Tarima
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
  );
};

// ---------------- 3. OBS STUDIO MODULE ----------------
export const ObsStudioModule: React.FC<{
  liveState: LiveBroadcastState | null;
  onUpdateObs: (patch: Record<string, unknown>) => void;
}> = ({ liveState, onUpdateObs }) => {
  const [templates, setTemplates] = useState<any[]>([]);
  const [copied, setCopied] = useState(false);
  const [newTemplateName, setNewTemplateName] = useState('');
  const [showAdvancedStyle, setShowAdvancedStyle] = useState(false);
  const [previewSample, setPreviewSample] = useState<'live' | 'song' | 'bible'>('live');
  const [templateMsg, setTemplateMsg] = useState<{ text: string; isError: boolean } | null>(null);

  const obs = liveState?.obs;
  const proj = liveState?.projection;

  const loadTemplates = () => {
    apiFetch('/api/obs/templates').then(setTemplates).catch(() => {});
  };

  useEffect(() => {
    loadTemplates();
  }, []);

  if (!obs) return null;

  const obsUrl = getSurfaceAbsoluteUrl('obs');
  const lineMode = obs.style.lineMode || '2-lines';
  const fontWeightVal = obs.style.fontWeight || 'bold';
  const fontStyleVal = obs.style.fontStyle || 'normal';
  const textTransformVal = obs.style.textTransform || 'none';

  const updateStyle = (patch: Partial<ObsStyleConfig>) => {
    onUpdateObs({ style: { ...obs.style, ...patch } });
  };

  const saveTemplate = async () => {
    if (!newTemplateName.trim()) return;
    setTemplateMsg(null);
    try {
      await apiFetch('/api/obs/templates', {
        method: 'POST',
        body: JSON.stringify({ name: newTemplateName.trim(), style: obs.style }),
      });
      setNewTemplateName('');
      setTemplateMsg({ text: 'Plantilla OBS guardada.', isError: false });
      loadTemplates();
    } catch (err: any) {
      setTemplateMsg({ text: err?.message || 'No se pudo guardar la plantilla.', isError: true });
    }
  };

  const previewTarget =
    previewSample === 'song'
      ? {
          mode: 'live' as const,
          itemType: 'song' as const,
          title: 'Tu Fidelidad',
          reference: '',
          content: 'Tu fidelidad es grande\nTu fidelidad incomparable es\nNadie como Tú, bendito Dios\nGrande es tu fidelidad',
        }
      : previewSample === 'bible'
      ? {
          mode: 'live' as const,
          itemType: 'bible' as const,
          title: 'Juan 3:16 (RVR1960)',
          reference: 'Juan 3:16 (RVR1960)',
          content:
            'Porque de tal manera amó Dios al mundo, que ha dado a su Hijo unigénito, para que todo aquel que en él cree, no se pierda, mas tenga vida eterna.',
        }
      : proj;

  const showPreviewOverlay =
    previewSample !== 'live' ? obs.visible : shouldShowObsOverlay(proj, obs.visible);
  const previewText = formatObsLines(previewTarget?.content || '', lineMode);
  const previewBibleRef = getObsBiblicalReference(previewTarget, obs.style.showReference);

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-bold text-white">Fuente Web para Transmisión OBS</h2>
          <p className="text-xs text-slate-400">
            Subtítulos limpios en vivo: solo salen letras de canciones y versículos bíblicos (con su referencia bíblica).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <code className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 font-mono-tabular text-xs text-cyan-300 max-w-xs truncate">
            {obsUrl}
          </code>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(obsUrl);
              setCopied(true);
              setTimeout(() => setCopied(false), 1800);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E2942] bg-[#151D2E] px-3 py-2 text-xs font-medium text-slate-200 hover:border-cyan-500/40 whitespace-nowrap"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copiado' : 'Copiar URL'}
          </button>
          <a
            href={getSurfaceHref('obs')}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 whitespace-nowrap"
          >
            <Tv className="w-3.5 h-3.5" />
            Abrir Capa OBS
          </a>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        {/* Live Preview */}
        <div className="lg:col-span-7 space-y-3">
          <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-200">Vista Previa Sobre Cámara</span>
                <div className="inline-flex rounded-md border border-[#1E2942] bg-[#070B12] p-0.5 text-[11px]">
                  {[
                    { id: 'live', label: 'En Vivo' },
                    { id: 'song', label: 'Prueba Letra' },
                    { id: 'bible', label: 'Prueba Biblia' },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setPreviewSample(tab.id as any)}
                      className={`rounded px-2 py-0.5 font-semibold transition-colors ${
                        previewSample === tab.id ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onUpdateObs({ visible: !obs.visible })}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  obs.visible
                    ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-300'
                    : 'bg-red-500/15 border border-red-500/40 text-red-300'
                }`}
              >
                {obs.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                {obs.visible ? 'Subtítulos Visibles' : 'Subtítulos Ocultos'}
              </button>
            </div>

            <div className="relative aspect-video rounded-lg overflow-hidden border border-[#1E2942] bg-black flex p-4">
              <img
                src="/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif"
                alt="Simulación cámara OBS"
                referrerPolicy="no-referrer"
                className="absolute inset-0 w-full h-full object-cover opacity-50"
              />
              <div
                className={`relative z-10 w-full flex ${
                  obs.style.position === 'lower-third'
                    ? 'items-end justify-center'
                    : obs.style.position === 'top-banner'
                    ? 'items-start justify-center'
                    : 'items-center justify-center'
                }`}
              >
                {showPreviewOverlay ? (
                  <div
                    className="w-full max-w-2xl rounded-lg px-5 py-3 text-center transition-all"
                    style={{
                      backgroundColor:
                        obs.style.bgOpacity <= 0
                          ? 'transparent'
                          : `rgba(11, 15, 23, ${obs.style.bgOpacity})`,
                      borderBottom: obs.style.showAccentLine
                        ? `3px solid ${obs.style.accentColor}`
                        : 'none',
                      fontFamily: obs.style.fontFamily,
                    }}
                  >
                    <p
                      className={`leading-snug whitespace-pre-line text-balance ${
                        lineMode === '2-lines' ? 'line-clamp-2' : ''
                      }`}
                      style={{
                        fontSize: `${Math.max(13, Math.round(obs.style.fontSize * 0.5))}px`,
                        fontWeight: getObsFontWeightCss(fontWeightVal),
                        fontStyle: fontStyleVal,
                        textTransform: textTransformVal,
                        color: obs.style.textColor,
                        textShadow: obs.style.textShadow ? '0 2px 10px rgba(0,0,0,0.85)' : 'none',
                      }}
                    >
                      {previewText}
                    </p>
                    {previewBibleRef && (
                      <div className="text-[11px] mt-1 font-semibold" style={{ color: obs.style.accentColor }}>
                        {previewBibleRef}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-lg border border-white/10 bg-black/65 px-3.5 py-2 text-[11px] text-slate-300">
                    {!obs.visible
                      ? 'Capa de subtítulos OBS oculta.'
                      : 'Sin subtítulos en OBS para este elemento (solo se muestran en Canciones y Biblia).'}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Saved Templates */}
          <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-2.5">
            <h3 className="font-display text-sm font-semibold text-white">Plantillas Guardadas</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {templates.map((t) => (
                <button
                  type="button"
                  key={t.id}
                  onClick={() => {
                    try {
                      onUpdateObs({
                        templateId: t.id,
                        templateName: t.name,
                        style: JSON.parse(t.style_json),
                      });
                    } catch {
                      // ignore
                    }
                  }}
                  className={`text-left rounded-lg border px-3.5 py-2.5 transition-colors ${
                    obs.templateId === t.id
                      ? 'border-cyan-500 bg-cyan-500/15 text-white'
                      : 'border-[#1E2942] bg-[#070B12] text-slate-300 hover:border-slate-500'
                  }`}
                >
                  <div className="text-sm font-semibold">{t.name}</div>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Style Controls: Typography, Size, Font Style, 2-Line Mode, Animation */}
        <div className="lg:col-span-5 rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-3">
          <h3 className="font-display text-base font-semibold text-white">Diseño y Tipografía OBS</h3>

          {/* Tipografía & Tamaño */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Tipografía</label>
              <select
                value={obs.style.fontFamily}
                onChange={(e) => updateStyle({ fontFamily: e.target.value as ProjectionFontFamily })}
                style={{ fontFamily: obs.style.fontFamily }}
                className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
              >
                {PROJECTION_FONT_OPTIONS.map((f) => (
                  <option key={f.value} value={f.value} style={{ fontFamily: f.value }}>
                    {f.label} — {f.category}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="text-slate-400">Tamaño</span>
                <span className="font-mono-tabular font-semibold text-cyan-300">{obs.style.fontSize}px</span>
              </div>
              <input
                type="range"
                min={20}
                max={76}
                step={1}
                value={obs.style.fontSize}
                onChange={(e) => updateStyle({ fontSize: Number(e.target.value) })}
                className="w-full accent-cyan-400 mt-2"
              />
            </div>
          </div>

          {/* Tipo de letra: Grosor, Estilo, Mayúsculas */}
          <div className="space-y-2 border-t border-[#1E2942] pt-3">
            <label className="block text-xs text-slate-400">Tipo de letra (Grosor y Estilo)</label>
            <div className="grid grid-cols-4 gap-1.5">
              {(
                [
                  { id: 'normal', label: 'Normal' },
                  { id: 'semibold', label: 'Semi' },
                  { id: 'bold', label: 'Negrita' },
                  { id: 'extrabold', label: 'Extra' },
                ] as Array<{ id: NonNullable<ObsStyleConfig['fontWeight']>; label: string }>
              ).map((w) => (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => updateStyle({ fontWeight: w.id })}
                  className={`rounded-lg py-1.5 text-[11px] font-semibold transition-colors ${
                    fontWeightVal === w.id
                      ? 'bg-cyan-500 text-slate-950'
                      : 'border border-[#1E2942] bg-[#070B12] text-slate-300 hover:text-white'
                  }`}
                >
                  {w.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => updateStyle({ fontStyle: fontStyleVal === 'italic' ? 'normal' : 'italic' })}
                className={`rounded-lg py-1.5 text-xs font-semibold italic transition-colors ${
                  fontStyleVal === 'italic'
                    ? 'bg-cyan-500 text-slate-950'
                    : 'border border-[#1E2942] bg-[#070B12] text-slate-300 hover:text-white'
                }`}
              >
                Cursiva
              </button>
              <button
                type="button"
                onClick={() => updateStyle({ textTransform: textTransformVal === 'uppercase' ? 'none' : 'uppercase' })}
                className={`rounded-lg py-1.5 text-xs font-semibold transition-colors ${
                  textTransformVal === 'uppercase'
                    ? 'bg-cyan-500 text-slate-950'
                    : 'border border-[#1E2942] bg-[#070B12] text-slate-300 hover:text-white'
                }`}
              >
                MAYÚSCULAS
              </button>
            </div>
          </div>

          {/* Formato de líneas: 2 líneas vs Completo */}
          <div className="space-y-1.5 border-t border-[#1E2942] pt-3">
            <label className="block text-xs text-slate-400">Formato de líneas en transmisión</label>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => updateStyle({ lineMode: '2-lines' })}
                className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
                  lineMode === '2-lines'
                    ? 'bg-cyan-500 text-slate-950'
                    : 'border border-[#1E2942] bg-[#070B12] text-slate-300 hover:text-white'
                }`}
              >
                En 2 líneas
              </button>
              <button
                type="button"
                onClick={() => updateStyle({ lineMode: 'auto' })}
                className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
                  lineMode === 'auto'
                    ? 'bg-cyan-500 text-slate-950'
                    : 'border border-[#1E2942] bg-[#070B12] text-slate-300 hover:text-white'
                }`}
              >
                Texto completo
              </button>
            </div>
          </div>

          {/* Posición & Animación */}
          <div className="grid grid-cols-2 gap-3 border-t border-[#1E2942] pt-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Posición</label>
              <select
                value={obs.style.position}
                onChange={(e) => updateStyle({ position: e.target.value as any })}
                className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
              >
                <option value="lower-third">Tercio Inferior</option>
                <option value="center">Centro</option>
                <option value="top-banner">Superior</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Animación</label>
              <select
                value={obs.style.animation}
                onChange={(e) => updateStyle({ animation: e.target.value as any })}
                className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
              >
                <option value="slide-up">Deslizar Arriba</option>
                <option value="fade">Desvanecer</option>
                <option value="blur">Desenfoque</option>
                <option value="none">Instantánea</option>
              </select>
            </div>
          </div>

          <div className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2.5 flex items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={obs.style.showReference}
                onChange={(e) => updateStyle({ showReference: e.target.checked })}
                className="accent-cyan-500"
              />
              Mostrar referencia bíblica (solo Biblia)
            </label>
          </div>

          <div className="border-t border-[#1E2942] pt-3">
            <button
              type="button"
              onClick={() => setShowAdvancedStyle((v) => !v)}
              className="w-full flex items-center justify-between text-xs font-semibold text-slate-200 hover:text-white py-1"
            >
              <span className="inline-flex items-center gap-1.5">
                <Palette className="w-3.5 h-3.5 text-cyan-400" />
                Colores, Fondo y Guardar Plantilla
              </span>
              {showAdvancedStyle ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {showAdvancedStyle && (
              <div className="mt-3 space-y-4">
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Color Texto</label>
                    <input
                      type="color"
                      value={obs.style.textColor}
                      onChange={(e) => updateStyle({ textColor: e.target.value })}
                      className="w-full h-9 rounded border border-[#1E2942] bg-[#070B12]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Color Acento</label>
                    <input
                      type="color"
                      value={obs.style.accentColor}
                      onChange={(e) => updateStyle({ accentColor: e.target.value })}
                      className="w-full h-9 rounded border border-[#1E2942] bg-[#070B12]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      Opacidad ({Math.round((obs.style.bgOpacity ?? 0.72) * 100)}%)
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={obs.style.bgOpacity}
                      onChange={(e) => updateStyle({ bgOpacity: Number(e.target.value) })}
                      className="w-full accent-cyan-400 mt-2"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={obs.style.textShadow}
                      onChange={(e) => updateStyle({ textShadow: e.target.checked })}
                      className="accent-cyan-500"
                    />
                    Sombra legible
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(obs.style.showAccentLine)}
                      onChange={(e) => updateStyle({ showAccentLine: e.target.checked })}
                      className="accent-cyan-500"
                    />
                    Línea inferior
                  </label>
                </div>

                <div className="border-t border-[#1E2942] pt-3 space-y-2">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newTemplateName}
                      onChange={(e) => setNewTemplateName(e.target.value)}
                      placeholder="Nombre nueva plantilla..."
                      className="flex-1 rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
                    />
                    <button
                      type="button"
                      onClick={saveTemplate}
                      className="px-3.5 py-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400"
                    >
                      Guardar
                    </button>
                  </div>
                  {templateMsg && (
                    <p className={`text-xs ${templateMsg.isError ? 'text-red-300' : 'text-emerald-300'}`}>
                      {templateMsg.text}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

// ---------------- 4. STAGE DISPLAY & TARIMA COMMUNICATIONS ----------------
export const StageControlModule: React.FC<{
  liveState: LiveBroadcastState | null;
  onSetProfile: (p: {
    activeProfile?: StageProfile;
    showClock?: boolean;
    showNextStanza?: boolean;
    showNextItem?: boolean;
    showChords?: boolean;
    marqueeSpeedSec?: number;
    fontSize?: number;
  }) => void;
  onSendMessage: (
    text: string,
    priority: 'normal' | 'urgent',
    targetProfile: StageProfile | 'all',
    requiresAck: boolean
  ) => void;
  onClearMessage: (id: string) => void;
  onTimerAction: (action: 'start' | 'pause' | 'reset' | 'create' | 'delete', data: Record<string, unknown>) => void;
}> = ({ liveState, onSetProfile, onSendMessage, onClearMessage, onTimerAction }) => {
  const [customMsg, setCustomMsg] = useState('');
  const [priority, setPriority] = useState<'normal' | 'urgent'>('normal');
  const [targetProfile, setTargetProfile] = useState<StageProfile | 'all'>('all');
  const [timerLabel, setTimerLabel] = useState('Predicación');
  const [timerMode, setTimerMode] = useState<'countdown' | 'countup'>('countdown');
  const [timerMinutes, setTimerMinutes] = useState<number>(30);
  const [showVisibilityPanel, setShowVisibilityPanel] = useState(false);
  const [now, setNow] = useState(() => new Date());

  const stage = liveState?.stage;
  const proj = liveState?.projection;

  const [localSpeed, setLocalSpeed] = useState<number>(() =>
    Math.max(5, Math.min(30, Number(stage?.marqueeSpeedSec ?? DEFAULT_STAGE_MARQUEE_SPEED_SEC)))
  );
  const [localFontSize, setLocalFontSize] = useState<number>(() => stage?.fontSize ?? 36);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (typeof stage?.marqueeSpeedSec === 'number') {
      setLocalSpeed(Math.max(5, Math.min(30, stage.marqueeSpeedSec)));
    }
  }, [stage?.marqueeSpeedSec]);

  useEffect(() => {
    if (typeof stage?.fontSize === 'number') {
      setLocalFontSize(stage.fontSize);
    }
  }, [stage?.fontSize]);

  if (!stage) return null;

  const handleSpeedChange = (val: number) => {
    const clamped = Math.max(5, Math.min(30, Math.round(val)));
    setLocalSpeed(clamped);
    onSetProfile({ marqueeSpeedSec: clamped });
  };

  const handleFontSizeChange = (val: number) => {
    const clamped = Math.max(18, Math.min(72, Math.round(val)));
    setLocalFontSize(clamped);
    onSetProfile({ fontSize: clamped });
  };

  const nextSongText = proj?.nextItemTitle || (proj?.itemType === 'song' ? proj.title : '') || 'En espera';
  const nextVerseText =
    proj?.itemType === 'bible'
      ? proj.reference || proj.title
      : proj?.nextLabel || 'Sin bloque siguiente';

  return (
    <div className="space-y-3">
      {/* Header Strip */}
      <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-bold text-white">Control de Pantalla de Tarima</h2>
          <p className="text-xs text-slate-400">
            Cronómetro, reloj, próximo contenido y avisos para el pastor y equipo en tarima.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 rounded-lg bg-[#070B12] p-1 border border-[#1E2942]">
            {(['pastor', 'musicos', 'produccion'] as StageProfile[]).map((p) => (
              <button
                type="button"
                key={p}
                onClick={() => onSetProfile({ activeProfile: p })}
                className={`px-3 py-1.5 rounded-md text-xs font-semibold capitalize whitespace-nowrap ${
                  stage.activeProfile === p ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
                }`}
              >
                {p === 'musicos' ? 'Músicos' : p === 'produccion' ? 'Producción' : 'Pastor'}
              </button>
            ))}
          </div>
          <a
            href={getSurfaceHref('stage')}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 whitespace-nowrap"
          >
            <Monitor className="w-3.5 h-3.5" />
            Abrir Tarima
          </a>
        </div>
      </div>

      {/* Live Stage Context Strip: Reloj | Próxima Canción | Próximo Versículo / Bloque */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] px-4 py-3 flex items-center justify-between gap-3">
          <div>
            <div className="text-[11px] font-medium text-slate-400">Reloj en tarima</div>
            <div className="font-mono-tabular text-xl font-bold text-white mt-0.5">
              {formatClock12h(now, true)}
            </div>
          </div>
          <Clock className="w-5 h-5 text-cyan-400 shrink-0" />
        </div>
        <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] px-4 py-3">
          <div className="text-[11px] font-medium text-slate-400">Próxima canción / contenido</div>
          <div className="text-sm font-semibold text-white truncate mt-1">{nextSongText}</div>
        </div>
        <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] px-4 py-3">
          <div className="text-[11px] font-medium text-slate-400">Próximo versículo / bloque</div>
          <div className="text-sm font-semibold text-cyan-300 truncate mt-1">{nextVerseText}</div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        {/* Left: Messages for Pastor & Stage */}
        <div className="lg:col-span-7 space-y-3">
          <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-white">Mensajes para el Pastor y Tarima</h3>
              {stage.messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => onClearMessage('all')}
                  className="px-3 py-1 rounded-md bg-red-500/15 border border-red-500/40 text-red-300 text-xs font-semibold hover:bg-red-500/25"
                >
                  Limpiar Mensaje Actual
                </button>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {STAGE_PRESET_MESSAGES.map((preset) => (
                <button
                  type="button"
                  key={preset}
                  onClick={() => onSendMessage(preset, priority, targetProfile, false)}
                  className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs font-medium text-slate-200 hover:border-cyan-500/50 hover:text-white transition-colors text-left"
                >
                  {preset}
                </button>
              ))}
            </div>

            <div className="border-t border-[#1E2942] pt-4 space-y-3">
              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                <select
                  value={targetProfile}
                  onChange={(e) => setTargetProfile(e.target.value as any)}
                  className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-1.5 text-slate-200"
                >
                  <option value="all">Toda la tarima</option>
                  <option value="pastor">Solo Pastor</option>
                  <option value="musicos">Solo Músicos</option>
                  <option value="produccion">Solo Producción</option>
                </select>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as any)}
                  className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-1.5 text-slate-200"
                >
                  <option value="normal">Prioridad Normal</option>
                  <option value="urgent">Aviso Urgente</option>
                </select>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!customMsg.trim()) return;
                  onSendMessage(customMsg.trim(), priority, targetProfile, false);
                  setCustomMsg('');
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={customMsg}
                  onChange={(e) => setCustomMsg(e.target.value)}
                  placeholder="Escribir mensaje para tarima..."
                  className="flex-1 rounded-lg border border-[#1E2942] bg-[#070B12] px-3.5 py-2 text-sm text-white focus:border-cyan-500 focus:outline-none"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5" />
                  Mostrar en Tarima
                </button>
              </form>
            </div>
          </div>

          {/* Active Stage Messages & Clean Marquee Monitor */}
          <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-white">
                Mensaje Activo en Tarima
              </h3>
              <span className="text-[11px] font-mono-tabular text-slate-400">
                Vel: {Math.round(localSpeed)}s · {localFontSize}px
              </span>
            </div>

            {(() => {
              const activeRaw =
                stage.messages.filter((m) => m.active !== false).map((m) => m.text).join('   ✦   ') ||
                'Sin avisos activos en tarima';
              const rep = Math.max(2, Math.ceil(40 / Math.max(1, activeRaw.length)));
              const previewBlock = Array(rep).fill(activeRaw).join('   ✦   ') + '   ✦   ';

              return (
                <div className="rounded-lg border border-[#1E2942] bg-[#070B12] p-3 overflow-hidden space-y-2">
                  <div className="text-[11px] text-slate-400 flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          stage.messages.length > 0 ? 'bg-emerald-400' : 'bg-slate-600'
                        }`}
                      />
                      Monitor de marquesina en tarima
                    </span>
                    <span className="text-emerald-400 font-medium">
                      {stage.messages.length > 0 ? 'Activo' : 'En espera'}
                    </span>
                  </div>
                  <div className="stage-marquee-viewport overflow-hidden relative rounded bg-black py-2 border border-[#1E2942]">
                    <div
                      key={`stage-preview-${localSpeed}-${localFontSize}-${stage.messages.map((m) => m.id).join('-')}`}
                      className="stage-marquee-track"
                      style={{
                        '--marquee-speed': `${localSpeed}s`,
                        animationDuration: `${localSpeed}s`,
                      } as React.CSSProperties}
                    >
                      <span
                        className={`stage-marquee-item shrink-0 font-display font-bold px-4 ${
                          stage.messages.length > 0 ? 'text-white' : 'text-slate-500'
                        }`}
                        style={{
                          fontSize: `${Math.max(15, Math.min(28, Math.round(localFontSize * 0.6)))}px`,
                          lineHeight: 1.2,
                        }}
                      >
                        {previewBlock}
                      </span>
                      <span
                        aria-hidden="true"
                        className={`stage-marquee-item shrink-0 font-display font-bold px-4 ${
                          stage.messages.length > 0 ? 'text-white' : 'text-slate-500'
                        }`}
                        style={{
                          fontSize: `${Math.max(15, Math.min(28, Math.round(localFontSize * 0.6)))}px`,
                          lineHeight: 1.2,
                        }}
                      >
                        {previewBlock}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })()}

            {stage.messages.length > 0 && (
              <div className="space-y-2">
                {stage.messages.map((m) => (
                  <div
                    key={m.id}
                    className="rounded-lg border border-[#1E2942] bg-[#070B12] px-4 py-3 flex items-center justify-between gap-3"
                  >
                    <div>
                      <div className="text-sm font-semibold text-white flex items-center gap-2">
                        <Bell className={`w-3.5 h-3.5 ${m.priority === 'urgent' ? 'text-red-400' : 'text-cyan-400'}`} />
                        {m.text}
                      </div>
                      <div className="text-xs text-slate-400 mt-0.5">
                        Destino: {m.targetProfile === 'all' ? 'Toda la tarima' : STAGE_PROFILE_LABELS_ES[m.targetProfile] || m.targetProfile}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onClearMessage(m.id)}
                      className="p-1.5 rounded text-slate-400 hover:text-red-300"
                      title="Quitar mensaje"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Timers & Collapsible Display Options */}
        <div className="lg:col-span-5 space-y-3">
          <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-3">
            <h3 className="font-display text-base font-semibold text-white">Cronómetros de Tarima</h3>
            <div className="space-y-2.5">
              {stage.timers.map((t) => (
                <div key={t.id} className="rounded-lg border border-[#1E2942] bg-[#070B12] p-3.5 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs text-slate-400">{t.label}</div>
                    <div className="font-mono-tabular text-2xl font-bold text-white">
                      {Math.floor(t.remainingSec / 60)}:{String(t.remainingSec % 60).padStart(2, '0')}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onTimerAction(t.running ? 'pause' : 'start', { id: t.id })}
                      className="p-2 rounded-lg bg-cyan-500 text-slate-950 hover:bg-cyan-400"
                      title={t.running ? 'Pausar' : 'Iniciar'}
                    >
                      {t.running ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => onTimerAction('reset', { id: t.id })}
                      className="p-2 rounded-lg border border-[#1E2942] bg-[#151D2E] text-slate-200 hover:border-cyan-500/40"
                      title="Reiniciar"
                    >
                      <RotateCcw className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onTimerAction('delete', { id: t.id })}
                      className="p-2 rounded-lg border border-[#1E2942] bg-[#151D2E] text-red-300 hover:border-red-500/40"
                      title="Eliminar"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="border-t border-[#1E2942] pt-3 space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={timerMode}
                  onChange={(e) => setTimerMode(e.target.value as 'countdown' | 'countup')}
                  className="rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="countdown">Cuenta regresiva</option>
                  <option value="countup">Tiempo transcurrido</option>
                </select>
                {timerMode === 'countdown' ? (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      max={180}
                      value={timerMinutes}
                      onChange={(e) => setTimerMinutes(Math.max(1, Number(e.target.value) || 1))}
                      className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 text-xs text-white font-mono-tabular"
                    />
                    <span className="text-[11px] text-slate-400 shrink-0">min</span>
                  </div>
                ) : (
                  <div className="flex items-center text-[11px] text-slate-400 px-2">
                    Inicia desde 00:00
                  </div>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={timerLabel}
                  onChange={(e) => setTimerLabel(e.target.value)}
                  placeholder="Etiqueta (ej. Predicación)"
                  className="flex-1 rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-1.5 text-xs text-white"
                />
                <button
                  type="button"
                  onClick={() => {
                    const durSec = timerMode === 'countdown' ? Math.max(10, timerMinutes * 60) : 0;
                    onTimerAction('create', {
                      label: timerLabel.trim() || (timerMode === 'countdown' ? 'Cuenta Regresiva' : 'Tiempo Transcurrido'),
                      mode: timerMode,
                      durationSec: durSec,
                      remainingSec: durSec,
                      running: true,
                    });
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Iniciar
                </button>
              </div>
            </div>
          </div>

          {/* Consolidated Collapsible Display & Marquee Settings */}
          <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-4">
            <button
              type="button"
              onClick={() => setShowVisibilityPanel((v) => !v)}
              className="w-full flex items-center justify-between text-xs font-semibold text-white"
            >
              <span className="inline-flex items-center gap-2">
                <SlidersHorizontal className="w-3.5 h-3.5 text-cyan-400" />
                Ajustes de visualización y marquesina
              </span>
              {showVisibilityPanel ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>

            {showVisibilityPanel && (
              <div className="space-y-4 mt-3 pt-3 border-t border-[#1E2942] text-xs">
                <div className="grid grid-cols-2 gap-3 text-slate-300">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={stage.showClock}
                      onChange={(e) => onSetProfile({ showClock: e.target.checked })}
                      className="accent-cyan-500"
                    />
                    Mostrar Reloj
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={stage.showNextStanza}
                      onChange={(e) => onSetProfile({ showNextStanza: e.target.checked })}
                      className="accent-cyan-500"
                    />
                    Siguiente Estrofa
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={stage.showNextItem}
                      onChange={(e) => onSetProfile({ showNextItem: e.target.checked })}
                      className="accent-cyan-500"
                    />
                    Siguiente Contenido
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={stage.showChords}
                      onChange={(e) => onSetProfile({ showChords: e.target.checked })}
                      className="accent-cyan-500"
                    />
                    Acordes (Músicos)
                  </label>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-[#1E2942]">
                  <div className="flex items-center justify-between text-slate-400">
                    <span className="font-medium text-slate-300">Velocidad de Desplazamiento</span>
                    <span className="font-mono-tabular text-cyan-300 font-semibold">{Math.round(localSpeed)}s</span>
                  </div>
                  <input
                    type="range"
                    min={5}
                    max={30}
                    step={1}
                    value={localSpeed}
                    onChange={(e) => handleSpeedChange(Number(e.target.value))}
                    className="w-full accent-cyan-400 cursor-pointer"
                  />
                  <div className="grid grid-cols-4 gap-1.5 pt-1">
                    {STAGE_MARQUEE_PRESETS.map((presetSec) => (
                      <button
                        key={presetSec}
                        type="button"
                        onClick={() => handleSpeedChange(presetSec)}
                        className={`px-2 py-1.5 rounded text-[11px] font-mono-tabular border transition-colors ${
                          Math.round(localSpeed) === presetSec
                            ? 'bg-cyan-500 text-slate-950 font-bold border-cyan-400'
                            : 'bg-[#070B12] text-slate-300 border-[#1E2942] hover:border-cyan-500/50 hover:text-white'
                        }`}
                      >
                        {presetSec}s
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-[#1E2942]">
                  <div className="flex items-center justify-between text-slate-400">
                    <span className="font-medium text-slate-300">Tamaño de Letra</span>
                    <span className="font-mono-tabular text-cyan-300 font-semibold">{localFontSize}px</span>
                  </div>
                  <input
                    type="range"
                    min={18}
                    max={72}
                    step={2}
                    value={localFontSize}
                    onChange={(e) => handleFontSizeChange(Number(e.target.value))}
                    className="w-full accent-cyan-400 cursor-pointer"
                  />
                  <div className="flex flex-wrap gap-1 pt-1">
                    {[24, 32, 36, 44, 56, 72].map((fs) => (
                      <button
                        key={fs}
                        type="button"
                        onClick={() => handleFontSizeChange(fs)}
                        className={`px-2 py-1 rounded text-[10px] font-mono-tabular border transition-colors ${
                          localFontSize === fs
                            ? 'bg-cyan-500 text-slate-950 font-bold border-cyan-400'
                            : 'bg-[#070B12] text-slate-300 border-[#1E2942] hover:border-cyan-500/50 hover:text-white'
                        }`}
                      >
                        {fs}px
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
