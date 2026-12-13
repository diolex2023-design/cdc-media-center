import React, { useEffect, useRef, useState } from 'react';
import {
  AlignLeft,
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  LayoutGrid,
  Pause,
  Play,
  Plus,
  Power,
  Radio,
  Repeat,
  RotateCcw,
  Snowflake,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { formatVerseNumbers } from '../../../../shared/bibleCatalog';
import { formatTime12h } from '../../../../shared/timeFormat';
import {
  DEFAULT_SANCTUARY_BACKDROP_URL,
  PRESENTATION_SANCTUARY_BACKDROP_URL,
  SCRIPTURE_SANCTUARY_BACKDROP_URL,
  isVideoAssetUrl,
  normalizeFactoryBackdropUrl,
} from '../../../../shared/mediaSanitizers';
import {
  ITEM_TYPE_LABELS_ES,
  LiveBroadcastState,
  LyricsSplitMode,
  ProjectionMode,
  SlideRenderMode,
  StageProfile,
  VideoCommandAction,
  extractSlideSummaryText,
  parseSlideCanvasJson,
} from '../../../../shared/types';
import { apiFetch, loadOfflineSnapshot, resolveAssetUrl, saveOfflineSnapshot } from '../../../services/api';
import { ResolvedMediaBackdrop, ResolvedMediaImg, ResolvedMediaVideo } from '../../MediaUploadFeedback';
import { getSurfaceHref } from '../../../utils/surfaceRoute';
import { chunkSongSections } from '../../../utils/songLyrics';
import { EventResourcePicker } from '../../EventResourcePicker';
import { SlideCanvasRenderer } from '../../presentations/SlideCanvasRenderer';
import { PreviewVideoMonitor, formatVideoTime } from './shared';
import { LiveBibleQuickPanel } from './LiveBibleQuickPanel';
import { LiveBroadcastQuickPanel, LiveStylePanel } from './LiveRightStyleAndBroadcastPanel';
import { LiveAnnouncementsQuickPanel } from './LiveAnnouncementsQuickPanel';
import { LivePanelSplitter } from './LivePanelSplitter';
import {
  type LivePanelLayout,
  clampLivePanelLayout,
  clearLivePanelLayout,
  getLivePanelEffectiveLimits,
  isLivePanelLayoutModified,
  loadLivePanelLayout,
  saveLivePanelLayout,
} from './livePanelLayout';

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
  canViewAnnouncements?: boolean;
  canCreateAnnouncements?: boolean;
  canDeleteAnnouncements?: boolean;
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
  canViewAnnouncements = true,
  canCreateAnnouncements = true,
  canDeleteAnnouncements = true,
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

  const [showNewEventForm, setShowNewEventForm] = useState(false);
  const [newEventForm, setNewEventForm] = useState({
    name: '',
    event_date: new Date().toISOString().slice(0, 10),
    event_time: '10:00',
    ministry_id: '',
  });
  const [showResourcePicker, setShowResourcePicker] = useState(false);
  const [liveBgFilter, setLiveBgFilter] = useState<'all' | 'image' | 'video'>('all');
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

  const [quickBibleBgUrl, setQuickBibleBgUrl] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('cdc_live_bible_background');
      if (saved) return normalizeFactoryBackdropUrl(saved) || SCRIPTURE_SANCTUARY_BACKDROP_URL;
    } catch {
      // ignore storage errors
    }
    return SCRIPTURE_SANCTUARY_BACKDROP_URL;
  });

  const [rightTab, setRightTab] = useState<'style' | 'bible' | 'broadcast'>('style');
  const [showTransitionSettings, setShowTransitionSettings] = useState(false);
  const [mobilePane, setMobilePane] = useState<'script' | 'announcements' | 'cues' | 'output'>('cues');
  const [quickStageMsg, setQuickStageMsg] = useState('');
  const [seekingSec, setSeekingSec] = useState<number | null>(null);
  const [draggingVolume, setDraggingVolume] = useState<number | null>(null);
  const lastVolumeSentAtRef = useRef<number>(0);
  const [confirmDeleteEvent, setConfirmDeleteEvent] = useState<{ id: string; name: string } | null>(null);
  const [deletingEvent, setDeletingEvent] = useState(false);
  const [reorderingItems, setReorderingItems] = useState(false);
  const [eventActionError, setEventActionError] = useState('');

  const outerWorkspaceRef = useRef<HTMLDivElement | null>(null);
  const [workspaceWidth, setWorkspaceWidth] = useState<number>(0);
  const [panelLayout, setPanelLayout] = useState<LivePanelLayout>(() => loadLivePanelLayout());

  useEffect(() => {
    const el = outerWorkspaceRef.current;
    if (!el) return;
    const updateWidth = () => {
      const next = Math.round(el.getBoundingClientRect().width);
      if (next > 0) setWorkspaceWidth(next);
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width;
      if (typeof w === 'number' && w > 0) {
        setWorkspaceWidth(Math.round(w));
      } else {
        updateWidth();
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const resolvedPanelLayout = clampLivePanelLayout(panelLayout, workspaceWidth, 'balanced');
  const panelLimits = getLivePanelEffectiveLimits(resolvedPanelLayout, workspaceWidth);
  const panelLayoutModified = isLivePanelLayoutModified(panelLayout);

  const handleResizeLeftPanel = (nextLeftWidth: number, commit: boolean) => {
    const clamped = clampLivePanelLayout(
      { leftWidth: nextLeftWidth, rightWidth: resolvedPanelLayout.rightWidth },
      workspaceWidth,
      'left'
    );
    setPanelLayout(clamped);
    if (commit) {
      saveLivePanelLayout(clamped);
    }
  };

  const handleResizeRightPanel = (nextRightWidth: number, commit: boolean) => {
    const clamped = clampLivePanelLayout(
      { leftWidth: resolvedPanelLayout.leftWidth, rightWidth: nextRightWidth },
      workspaceWidth,
      'right'
    );
    setPanelLayout(clamped);
    if (commit) {
      saveLivePanelLayout(clamped);
    }
  };

  const handleResetPanelLayout = () => {
    const reset = clearLivePanelLayout();
    setPanelLayout(reset);
  };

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
      let evList = evs || [];
      if (evList.length === 0) {
        try {
          await apiFetch('/api/events', {
            method: 'POST',
            body: JSON.stringify({
              name: 'Culto Dominical en Vivo',
              event_date: new Date().toISOString().slice(0, 10),
              event_time: '10:00',
              notes: 'Servicio principal en vivo',
            }),
          });
          const freshEvs = await apiFetch('/api/events');
          evList = freshEvs || [];
        } catch {
          // ignore auto-seed error
        }
      }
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
    void loadData(initialEventId);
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
    setEvents((prev) => prev.map((ev) => (ev.id === currentEvent.id ? { ...ev, items } : ev)));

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

  const resolveBackdropMediaType = (url?: string | null): 'image' | 'video' => {
    const clean = String(url || '').trim();
    if (!clean) return 'image';
    if (isVideoAssetUrl(clean)) return 'video';
    const matched = media.find((m) => m.url === clean);
    if (matched?.media_type === 'video') return 'video';
    return 'image';
  };

  const projectSongSection = (song: any, idx: number, itemIndex = 0) => {
    const chunked = chunkSongSections(song.sections || [], activeSplitMode);
    const sec = chunked[idx];
    const nextSec = chunked[idx + 1];
    const nextItem = currentEvent?.items?.[itemIndex + 1];
    if (!sec) return;
    const resolvedBg = song.background_url || DEFAULT_SANCTUARY_BACKDROP_URL;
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
      backgroundUrl: resolvedBg,
      backgroundMediaType: resolveBackdropMediaType(resolvedBg),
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
    const nextSlideBg =
      renderMode === 'image_slide'
        ? sl.slide_image_url
        : sl.background_url || PRESENTATION_SANCTUARY_BACKDROP_URL;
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
      backgroundUrl: nextSlideBg,
      backgroundMediaType: resolveBackdropMediaType(nextSlideBg),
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
    const nextItem = itemIndex >= 0 ? currentEvent?.items?.[itemIndex + 1] : currentEvent?.items?.[0];
    const isVideoOrYt = asset.media_type === 'video' || asset.media_type === 'youtube';
    const isAnnouncement = asset.category === 'announcement';
    onSendProjection({
      mode: 'live',
      itemType: asset.media_type,
      itemId: asset.id,
      title: asset.title,
      subtitle: isAnnouncement ? 'Anuncio' : asset.media_type === 'youtube' ? 'YouTube' : 'Multimedia Local',
      content: '',
      chords: '',
      reference: '',
      sectionLabel: isAnnouncement ? 'Anuncio' : ITEM_TYPE_LABELS_ES[asset.media_type] || asset.media_type,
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
            videoLoop: false,
            videoPositionSec: 0,
            videoDurationSec: Number(asset.duration_sec || 0),
            videoAutoplayMuted: false,
            videoCommand: { seq: Date.now(), action: 'restart', timeSec: 0 },
          }
        : {}),
      activeEventId: currentEvent?.id || null,
      activeEventName: currentEvent?.name || 'Casa de Campeones',
      activeEventItemIndex: itemIndex,
    });
  };

  const announcementMedia = media.filter(
    (m) => m.category === 'announcement' && (m.media_type === 'image' || m.media_type === 'video')
  );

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
    selectedItem && ['image', 'video', 'youtube', 'announcement'].includes(selectedItem.item_type)
      ? (() => {
          const found = media.find((m) => m.id === selectedItem.reference_id);
          if (found) {
            return {
              ...found,
              title: selectedItem.title || found.title,
              category: found.category || (selectedItem.item_type === 'announcement' ? 'announcement' : ''),
            };
          }
          try {
            const p = JSON.parse(selectedItem.payload_json || '{}');
            if (p.url || p.youtube_id || p.youtubeId) {
              const resolvedType =
                selectedItem.item_type === 'announcement'
                  ? p.media_type === 'video' || isVideoAssetUrl(p.url || '')
                    ? 'video'
                    : 'image'
                  : selectedItem.item_type;
              return {
                id: selectedItem.reference_id || selectedItem.id,
                title: selectedItem.title,
                media_type: resolvedType,
                category: p.category || (selectedItem.item_type === 'announcement' ? 'announcement' : ''),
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

  const projectQuickBibleVerses = (versesToShow: any[], refBookName: string, ch: number, verCode?: string) => {
    if (versesToShow.length === 0) return;
    const rangeStr = formatVerseNumbers(versesToShow.map((v) => Number(v.verse)));
    const refTitle = `${refBookName} ${ch}:${rangeStr}${verCode ? ` (${verCode})` : ''}`;
    const combinedText = versesToShow
      .map((v) => (versesToShow.length > 1 ? `${v.verse} ${v.text}` : v.text))
      .join(' ');
    const singleId =
      versesToShow.length === 1
        ? versesToShow[0].id
        : `quick-${versesToShow[0].id}-${versesToShow[versesToShow.length - 1].verse}`;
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
      backgroundMediaType: resolveBackdropMediaType(quickBibleBgUrl),
      mediaType: 'image',
      mediaUrl: '',
      youtubeId: '',
      activeEventId: currentEvent?.id || null,
      activeEventName: currentEvent?.name || 'Casa de Campeones',
      activeEventItemIndex: -1,
    });
  };

  const handleSelectBackdrop = (bgUrl: string, mediaType: 'image' | 'video') => {
    onSendProjection({
      backgroundUrl: bgUrl,
      backgroundMediaType: mediaType,
      mediaType: 'image',
      mediaUrl: '',
      youtubeId: '',
      videoPlaying: false,
      mode: proj?.mode === 'clear_text' ? 'clear_text' : 'live',
    });

    const liveIsSong = proj?.itemType === 'song' && Boolean(proj?.itemId) && proj?.mode !== 'blackout';
    const liveIsBible = proj?.itemType === 'bible' && proj?.mode !== 'blackout';

    const targetSongId = liveIsSong
      ? String(proj!.itemId)
      : !liveIsBible && selectedItem?.item_type === 'song' && selectedItem?.reference_id
      ? String(selectedItem.reference_id)
      : '';

    if (targetSongId) {
      const targetSong = songs.find((s) => s.id === targetSongId);
      setSongs((prev) => prev.map((s) => (s.id === targetSongId ? { ...s, background_url: bgUrl } : s)));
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

    const isBibleContext = liveIsBible || selectedItem?.item_type === 'bible';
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
          setEvents((prev) => prev.map((ev) => (ev.id === currentEvent.id ? { ...ev, items: nextItems } : ev)));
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
          const bgUrl = (typeof payload.backgroundUrl === 'string' && payload.backgroundUrl) || quickBibleBgUrl;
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
            backgroundUrl: bgUrl,
            backgroundMediaType: resolveBackdropMediaType(bgUrl),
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

  const stopProjectionScreen = () => {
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
  };

  return (
    <div
      ref={outerWorkspaceRef}
      style={
        {
          '--live-left-width': `${resolvedPanelLayout.leftWidth}px`,
          '--live-right-width': `${resolvedPanelLayout.rightWidth}px`,
        } as React.CSSProperties
      }
      className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_12px_var(--live-right-width)] gap-3 lg:gap-0 items-start"
    >
      <div className="space-y-2.5 min-w-0">
        {/* Top Broadcast Toolbar */}
        <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center justify-between gap-1.5 min-w-0 w-full">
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
                      {ev.name} ({ev.event_date}
                      {ev.event_time ? ` · ${formatTime12h(ev.event_time)}` : ''})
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
            <button
              type="button"
              onClick={handleResetPanelLayout}
              disabled={!panelLayoutModified}
              title={
                panelLayoutModified
                  ? 'Restablecer el tamaño predeterminado de Lista, Diapositivas y Salida'
                  : 'Los paneles ya están en su tamaño predeterminado'
              }
              className={`hidden lg:inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors shrink-0 ${
                panelLayoutModified
                  ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25'
                  : 'border-[#1E2942] bg-[#151D2E] text-slate-400 opacity-55 cursor-default'
              }`}
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Restablecer paneles
            </button>
          </div>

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
                onClick={stopProjectionScreen}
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
                onClick={() => void handleDeleteCurrentEvent(confirmDeleteEvent)}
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
                  backgroundMediaType: isVideoAssetUrl(quickBibleBgUrl) ? 'video' : 'image',
                })
              }
              onRefreshLibrary={() => loadData(currentEvent.id)}
              accent="cyan"
            />
          </div>
        )}

        <div
          className={`grid gap-1.5 rounded-xl border border-[#1E2942] bg-[#0E1420] p-1 lg:hidden ${
            canViewAnnouncements ? 'grid-cols-4' : 'grid-cols-3'
          }`}
        >
          {[
            { id: 'script', label: `Lista (${currentEvent?.items?.length || 0})` },
            ...(canViewAnnouncements
              ? [{ id: 'announcements', label: `Anuncios (${announcementMedia.length})` }]
              : []),
            { id: 'cues', label: 'Diapositivas' },
            { id: 'output', label: 'Salida' },
          ].map((pane) => (
            <button
              key={pane.id}
              type="button"
              onClick={() => setMobilePane(pane.id as any)}
              className={`py-2 px-1 rounded-lg text-[11px] sm:text-xs font-semibold whitespace-nowrap truncate transition-colors ${
                mobilePane === pane.id ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
              }`}
            >
              {pane.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[var(--live-left-width)_12px_minmax(0,1fr)] gap-3 lg:gap-0 items-start">
          {/* Columna izquierda: Lista del evento + Anuncios rápidos */}
          <div
            className={`min-w-0 space-y-2.5 ${
              mobilePane === 'script' || mobilePane === 'announcements' ? 'block' : 'hidden lg:block'
            }`}
          >
            {/* Lista */}
            <div
              className={`rounded-xl border border-[#1E2942] bg-[#0E1420] p-3 space-y-2.5 ${
                mobilePane === 'script' ? 'block' : 'hidden lg:block'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-white">
                  Lista (<span className="font-mono-tabular">{currentEvent?.items?.length || 0}</span>)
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
                  <p className="text-xs text-slate-400">Este evento aún no tiene elementos en su lista.</p>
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
                <div className="space-y-1.5 max-h-[340px] overflow-y-auto pr-1">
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
                              void removeItemFromEvent(it.id);
                            }}
                            className="p-1 rounded text-slate-500 hover:text-red-300"
                            title="Quitar de la lista"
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

            {canViewAnnouncements && (
              <div className={mobilePane === 'announcements' ? 'block' : 'hidden lg:block'}>
                <LiveAnnouncementsQuickPanel
                  announcements={announcementMedia}
                  proj={proj}
                  canCreate={canCreateAnnouncements}
                  canDelete={canDeleteAnnouncements}
                  onProjectAnnouncement={(asset) => projectMediaAsset(asset, -1)}
                  onRefreshMedia={() => loadData(currentEvent?.id)}
                />
              </div>
            )}
          </div>

          <LivePanelSplitter
            label="Ajustar ancho entre Lista y Diapositivas"
            currentValue={resolvedPanelLayout.leftWidth}
            minValue={panelLimits.leftMin}
            maxValue={panelLimits.leftMax}
            deltaSign={1}
            onResize={handleResizeLeftPanel}
            onReset={handleResetPanelLayout}
          />

          {/* Cues / Slides */}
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
                  {selectedItem?.item_type === 'song' &&
                    (() => {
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
                  {lyricsViewMode === 'slides' &&
                    (() => {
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

            {itemSlides.length > 0 &&
              (() => {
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
                        ? sl.parent.background_url || DEFAULT_SANCTUARY_BACKDROP_URL
                        : sl.parent.slides?.[sl.idx]?.background_url || PRESENTATION_SANCTUARY_BACKDROP_URL;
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
                            <ResolvedMediaImg
                              src={resolveAssetUrl(sl.slide.slide_image_url)}
                              alt={sl.label}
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
                              <ResolvedMediaBackdrop
                                src={resolveAssetUrl(bgThumb)}
                                mediaType={isVideoAssetUrl(bgThumb) ? 'video' : 'image'}
                                alt={sl.label}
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
                const resolvedBibleBg =
                  (typeof payload.backgroundUrl === 'string' && payload.backgroundUrl) || quickBibleBgUrl;
                const resolvedBibleBgType: 'image' | 'video' = isVideoAssetUrl(resolvedBibleBg) ? 'video' : 'image';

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
                              backgroundUrl: resolvedBibleBg,
                              backgroundMediaType: resolvedBibleBgType,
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
                                  backgroundUrl: resolvedBibleBg,
                                  backgroundMediaType: resolvedBibleBgType,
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
                      isSingleBibleLive ? 'border-emerald-500/70 bg-emerald-500/10' : 'border-[#1E2942] bg-[#070B12]'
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
                          const targetVer =
                            bible.versions.find(
                              (vr: any) =>
                                (payload.versionId && vr.id === payload.versionId) ||
                                (payload.versionCode &&
                                  String(vr.code).toUpperCase() === String(payload.versionCode).toUpperCase())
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
                                `/api/bibles/chapter?versionId=${encodeURIComponent(
                                  targetVer.id
                                )}&bookId=${encodeURIComponent(book.id)}&chapter=${encodeURIComponent(
                                  String(payload.chapter)
                                )}`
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
                            backgroundUrl: resolvedBibleBg,
                            backgroundMediaType: resolvedBibleBgType,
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
                      isThisLive ? 'border-emerald-500/70 bg-emerald-500/10' : 'border-[#1E2942] bg-[#070B12]'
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
                      <ResolvedMediaImg
                        src={resolveAssetUrl(selectedMediaAsset.url)}
                        assetId={selectedMediaAsset.id}
                        alt={selectedMediaAsset.title}
                        className="w-full aspect-video object-cover rounded-lg border border-[#1E2942]"
                      />
                    )}
                    {selectedMediaAsset.media_type === 'video' && (
                      <div className="space-y-1.5">
                        <ResolvedMediaVideo
                          src={resolveAssetUrl(selectedMediaAsset.url)}
                          assetId={selectedMediaAsset.id}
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
                        src={`https://img.youtube.com/vi/${encodeURIComponent(
                          selectedMediaAsset.youtube_id
                        )}/hqdefault.jpg`}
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
                          ? `Reiniciar ${
                              selectedMediaAsset.media_type === 'youtube'
                                ? 'YouTube'
                                : selectedMediaAsset.media_type === 'video'
                                ? 'Video'
                                : 'Imagen'
                            } en Vivo`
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

      <LivePanelSplitter
        label="Ajustar ancho entre Diapositivas y Salida"
        currentValue={resolvedPanelLayout.rightWidth}
        minValue={panelLimits.rightMin}
        maxValue={panelLimits.rightMax}
        deltaSign={-1}
        onResize={handleResizeRightPanel}
        onReset={handleResetPanelLayout}
      />

      {/* Right Column: Program Monitor + Quick Controls */}
      <div
        className={`min-w-0 space-y-2.5 lg:sticky lg:top-14 lg:h-[calc(100vh-7.25rem)] lg:overflow-y-auto lg:overscroll-contain lg:pr-1 ${
          mobilePane === 'output' ? 'block' : 'hidden lg:block'
        }`}
      >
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
                onClick={stopProjectionScreen}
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
                    className="absolute inset-0 w-full h-full object-cover transition-[filter] duration-200"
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
                ) : proj?.backgroundUrl ? (
                  <ResolvedMediaBackdrop
                    src={resolveAssetUrl(proj.backgroundUrl)}
                    assetId={proj.itemId}
                    mediaType={proj.backgroundMediaType}
                    alt="Salida actual"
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
          proj.mode !== 'logo' &&
          (() => {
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
                    onClick={() => onVideoCommand?.({ action: 'seek', timeSec: Math.max(0, currentPos - 10) })}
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
                      if (
                        e.key === 'ArrowLeft' ||
                        e.key === 'ArrowRight' ||
                        e.key === 'ArrowUp' ||
                        e.key === 'ArrowDown' ||
                        e.key === 'Home' ||
                        e.key === 'End'
                      ) {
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
                  <span className="font-mono-tabular text-xs text-slate-300 w-9 text-right">{volumeVal}%</span>
                </div>
              </div>
            );
          })()}

        <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-4 space-y-3">
          <div className="grid grid-cols-3 gap-1 rounded-lg border border-[#1E2942] bg-[#070B12] p-1">
            <button
              type="button"
              onClick={() => setRightTab('style')}
              className={`py-1.5 px-1 rounded-md text-[11px] sm:text-xs font-semibold whitespace-nowrap truncate transition-colors ${
                rightTab === 'style' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
              }`}
            >
              Fondo y Letras
            </button>
            <button
              type="button"
              onClick={() => setRightTab('bible')}
              className={`py-1.5 px-1 rounded-md text-[11px] sm:text-xs font-semibold whitespace-nowrap truncate transition-colors ${
                rightTab === 'bible' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
              }`}
            >
              Biblia
            </button>
            <button
              type="button"
              onClick={() => setRightTab('broadcast')}
              className={`py-1.5 px-1 rounded-md text-[11px] sm:text-xs font-semibold whitespace-nowrap truncate transition-colors ${
                rightTab === 'broadcast' ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
              }`}
            >
              OBS y Tarima
            </button>
          </div>

          {rightTab === 'bible' && (
            <LiveBibleQuickPanel
              bibles={bibles}
              proj={proj}
              currentEvent={currentEvent}
              active={rightTab === 'bible'}
              onProjectVerses={projectQuickBibleVerses}
              onAddResourceToEvent={addResourceToEvent}
            />
          )}

          {rightTab === 'style' && (
            <LiveStylePanel
              proj={proj}
              media={media}
              songs={songs}
              currentEvent={currentEvent}
              selectedItem={selectedItem}
              liveBgFilter={liveBgFilter}
              setLiveBgFilter={setLiveBgFilter}
              showTransitionSettings={showTransitionSettings}
              setShowTransitionSettings={setShowTransitionSettings}
              setLocalSplitMode={setLocalSplitMode}
              onSelectBackdrop={handleSelectBackdrop}
              onSendProjection={onSendProjection}
            />
          )}

          {rightTab === 'broadcast' && (
            <LiveBroadcastQuickPanel
              obs={obs}
              stage={stage}
              quickStageMsg={quickStageMsg}
              setQuickStageMsg={setQuickStageMsg}
              onUpdateObs={onUpdateObs}
              onSendStageMessage={onSendStageMessage}
              onClearStageMessage={onClearStageMessage}
              onTimerAction={onTimerAction}
              onNavigate={onNavigate}
            />
          )}
        </div>
      </div>
    </div>
  );
};
