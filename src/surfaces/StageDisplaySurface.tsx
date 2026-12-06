import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, CheckCircle2, Clock, Lock, Maximize2, Minimize2, Music, Timer, Youtube } from 'lucide-react';
import { useMediaSocket } from '../hooks/useMediaSocket';
import { getAuthToken, isCloudModeEnabled, resolveAssetUrl } from '../services/api';
import { getFirebaseAuth } from '../services/firebaseClient';
import { DEFAULT_STAGE_MARQUEE_SPEED_SEC, type StageProfile } from '../../shared/types';
import { SlideCanvasRenderer } from '../components/presentations/SlideCanvasRenderer';

function formatSeconds(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatClock12h(date: Date, includeSeconds = true): string {
  const rawHours = date.getHours();
  const period = rawHours >= 12 ? 'PM' : 'AM';
  const hours12 = rawHours % 12 || 12;
  const mins = String(date.getMinutes()).padStart(2, '0');
  if (!includeSeconds) {
    return `${hours12}:${mins} ${period}`;
  }
  const secs = String(date.getSeconds()).padStart(2, '0');
  return `${hours12}:${mins}:${secs} ${period}`;
}

export const StageDisplaySurface: React.FC = () => {
  const urlKey = new URLSearchParams(window.location.search).get('key') || '';
  const [screenKey, setScreenKey] = useState(urlKey);
  const [keyInput, setKeyInput] = useState('');
  const { liveState, connected, authError, backendError, ackStageMessage, setStageProfile } = useMediaSocket(
    'stage',
    screenKey
  );
  const [localProfile, setLocalProfile] = useState<StageProfile | null>(null);
  const [nowTime, setNowTime] = useState(() => new Date());
  const containerRef = useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  useEffect(() => {
    const syncFullscreen = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', syncFullscreen);
    return () => document.removeEventListener('fullscreenchange', syncFullscreen);
  }, []);

  useEffect(() => {
    const isEditableElement = (el: EventTarget | Element | null) => {
      if (!el || !(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditableElement(e.target) || isEditableElement(document.activeElement)) return;
      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        toggleFullscreen();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleFullscreen]);

  useEffect(() => {
    const id = window.setInterval(() => setNowTime(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (liveState?.stage?.activeProfile) {
      setLocalProfile(liveState.stage.activeProfile);
    }
  }, [liveState?.stage?.activeProfile]);

  if (authError) {
    return (
      <div className="min-h-screen bg-[#0B0F17] flex items-center justify-center p-6">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setScreenKey(keyInput.trim());
          }}
          className="w-full max-w-sm rounded-xl border border-[#263248] bg-[#121826] p-6 space-y-4"
        >
          <div className="flex items-center gap-2.5 text-amber-400">
            <Lock className="w-5 h-5" />
            <h1 className="font-display text-lg font-semibold text-slate-100">Pantalla de Tarima Protegida</h1>
          </div>
          <p className="text-sm text-slate-400">{authError}</p>
          <input
            type="password"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            placeholder="Clave de acceso de tarima"
            className="w-full rounded-lg border border-[#263248] bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
          />
          <button
            type="submit"
            className="w-full rounded-lg bg-cyan-500 py-2.5 text-sm font-semibold text-slate-950 hover:bg-cyan-400 transition-colors"
          >
            Acceder a Pantalla de Tarima
          </button>
        </form>
      </div>
    );
  }

  const stage = liveState?.stage;
  const proj = liveState?.projection;
  const profile: StageProfile = localProfile || stage?.activeProfile || 'pastor';

  const allActiveMessages = (stage?.messages || []).filter(
    (m) => m.active !== false && Boolean(m.text && m.text.trim())
  );
  const profileFiltered = allActiveMessages.filter(
    (m) => m.targetProfile === 'all' || m.targetProfile === profile
  );
  // Ensure stage display teleprompter always renders any active message without getting lost
  const displayMessages = profileFiltered.length > 0 ? profileFiltered : allActiveMessages;

  const profileLabels: Record<StageProfile, string> = {
    pastor: 'Pastor',
    musicos: 'Músicos',
    produccion: 'Producción',
  };

  return (
    <div
      ref={containerRef}
      onDoubleClick={(e) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest('button, a, input, select, textarea')) return;
        toggleFullscreen();
      }}
      className="min-h-screen bg-[#070A10] text-slate-100 flex flex-col p-3 sm:p-4 md:p-6 gap-4 select-none"
    >
      {/* Compact Responsive Stage Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#263248] bg-[#121826] px-4 md:px-5 py-3">
        <div className="min-w-0">
          <div className="text-xs text-slate-400 truncate">
            Tarima · {proj?.activeEventName || 'Casa de Campeones'}
          </div>
          <div className="font-display text-base md:text-lg font-bold text-slate-100 truncate">
            {proj?.title || 'En espera de contenido'}
          </div>
        </div>

        {/* Profile Selector */}
        <div className="flex items-center gap-1 rounded-lg bg-[#0B0F17] p-1 border border-[#263248]">
          {(['pastor', 'musicos', 'produccion'] as StageProfile[]).map((p) => (
            <button
              type="button"
              key={p}
              onClick={() => {
                setLocalProfile(p);
                const canSyncCloud = isCloudModeEnabled() && Boolean(getFirebaseAuth()?.currentUser?.emailVerified);
                if (getAuthToken() || canSyncCloud) {
                  setStageProfile({ activeProfile: p });
                }
              }}
              className={`px-3 py-1.5 min-h-[36px] text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                profile === p ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
              }`}
            >
              {profileLabels[p]}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3 sm:gap-4">
          <div className="flex items-center gap-1.5 text-xs text-slate-300 whitespace-nowrap">
            <span className={`h-2 w-2 rounded-full ${connected ? 'bg-emerald-400' : 'bg-red-500'}`} />
            <span className="hidden sm:inline">{connected ? 'Sincronizado' : 'Reconectando'}</span>
          </div>
          {(stage?.showClock ?? true) && (
            <div className="flex items-center gap-2 font-mono-tabular text-xl sm:text-2xl md:text-3xl font-bold text-cyan-300 whitespace-nowrap">
              <Clock className="w-4 h-4 md:w-5 md:h-5 text-cyan-400 shrink-0" />
              {formatClock12h(nowTime, true)}
            </div>
          )}
          <button
            type="button"
            onClick={toggleFullscreen}
            title={
              isFullscreen
                ? 'Salir de pantalla grande (Esc o F)'
                : 'Abrir en pantalla grande (F o doble clic)'
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#263248] bg-[#0B0F17] px-3 py-1.5 min-h-[36px] text-xs font-semibold text-slate-200 hover:border-cyan-500/50 hover:text-white transition-colors whitespace-nowrap shrink-0"
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="w-3.5 h-3.5 text-cyan-400" />
                Salir
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5 text-cyan-400" />
                Pantalla grande
              </>
            )}
          </button>
        </div>
      </header>

      {backendError && !liveState && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200 leading-relaxed">
          {backendError}
        </div>
      )}

      {/* Private Operator Messages Marquee (Exclusive to Stage Display Teleprompter) */}
      {displayMessages.length > 0 && (() => {
        const rawText = displayMessages.map((m) => m.text.trim()).join('   ✦   ');
        // Ensure each half has enough repetitions to exceed any screen resolution comfortably
        const repeatCount = Math.max(2, Math.ceil(40 / Math.max(1, rawText.length)));
        const halfBlockText = Array(repeatCount).fill(rawText).join('   ✦   ') + '   ✦   ';
        // Rango de velocidad: 5s a 30s (predeterminado 10s)
        const marqueeDurationSec = Math.max(
          5,
          Math.min(30, Number(stage?.marqueeSpeedSec ?? DEFAULT_STAGE_MARQUEE_SPEED_SEC))
        );
        const marqueeFontSizePx = Math.max(18, Math.min(72, Number(stage?.fontSize ?? 36)));

        return (
          <section className="space-y-2">
            <div className="flex items-center gap-3 rounded-xl border-2 border-amber-400 bg-amber-950/70 px-4 py-3 text-amber-100 overflow-hidden shadow-2xl backdrop-blur-md">
              <div className="flex items-center gap-2.5 shrink-0 border-r border-amber-400/40 pr-4 bg-amber-500/20 px-3.5 py-2 rounded-lg">
                <Bell className="w-6 h-6 shrink-0 text-amber-300 animate-pulse" />
                <div className="leading-tight">
                  <div className="text-xs font-black uppercase tracking-wider text-amber-200 whitespace-nowrap">
                    AVISO TARIMA
                  </div>
                  <div className="text-[10px] text-amber-300/90 whitespace-nowrap font-mono-tabular">
                    Teleprompter en vivo
                  </div>
                </div>
              </div>

              <div className="stage-marquee-viewport flex-1 min-w-0 overflow-hidden relative">
                <div
                  key={`stage-marquee-track-${marqueeDurationSec}-${marqueeFontSizePx}-${displayMessages.map((m) => m.id).join('-')}`}
                  className="stage-marquee-track"
                  style={{
                    '--marquee-speed': `${marqueeDurationSec}s`,
                    animationDuration: `${marqueeDurationSec}s`,
                  } as React.CSSProperties}
                >
                  <span
                    className="stage-marquee-item shrink-0 font-display font-black tracking-wide text-white drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)] px-4"
                    style={{ fontSize: `${marqueeFontSizePx}px`, lineHeight: 1.15 }}
                  >
                    {halfBlockText}
                  </span>
                  <span
                    aria-hidden="true"
                    className="stage-marquee-item shrink-0 font-display font-black tracking-wide text-white drop-shadow-[0_2px_4px_rgba(0,0,0,0.9)] px-4"
                    style={{ fontSize: `${marqueeFontSizePx}px`, lineHeight: 1.15 }}
                  >
                    {halfBlockText}
                  </span>
                </div>
              </div>
            </div>
          </section>
        );
      })()}

      {/* Main Split Grid */}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-0">
        {/* Current Content + Chords (Músicos) + Next Stanza */}
        {(() => {
          const lyricsSizeClass =
            profile === 'pastor'
              ? 'text-2xl sm:text-4xl md:text-5xl'
              : 'text-2xl sm:text-3xl md:text-4xl';

          return (
            <div className="lg:col-span-8 rounded-xl border border-[#263248] bg-[#121826] p-5 md:p-7 flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between text-xs text-slate-400 border-b border-[#263248] pb-3">
                <span>
                  En Tarima · {proj?.sectionLabel || 'En espera'}
                  {proj?.totalSlides ? ` (${(proj.slideIndex || 0) + 1}/${proj.totalSlides})` : ''}
                </span>
                {proj?.mode === 'blackout' && (
                  <span className="text-red-400 font-semibold">Congregación en Pantalla Negra</span>
                )}
              </div>

              <div className="my-auto py-3 md:py-4 space-y-4">
                {profile === 'musicos' && (stage?.showChords ?? true) && proj?.chords && (
                  <pre className="font-mono-tabular text-base sm:text-lg md:text-2xl text-amber-300 whitespace-pre-wrap leading-relaxed bg-[#0B0F17] p-4 rounded-lg border border-[#263248]">
                    {proj.chords}
                  </pre>
                )}
                {(() => {
                  const isTextOnlyStage =
                    !proj ||
                    proj.itemType === 'song' ||
                    proj.itemType === 'bible' ||
                    (proj.itemType === 'slide' && (!proj.slideRenderMode || proj.slideRenderMode === 'text'));

                  if (isTextOnlyStage) {
                    return (
                      <>
                        <p
                          className={`font-display font-bold leading-snug whitespace-pre-line text-white text-balance ${lyricsSizeClass}`}
                        >
                          {proj?.content || 'Sin texto proyectado actualmente'}
                        </p>
                        {proj?.reference && proj?.itemType === 'bible' && (
                          <p className="text-lg md:text-xl font-semibold text-cyan-300">{proj.reference}</p>
                        )}
                      </>
                    );
                  }

                  if (
                    proj.itemType === 'slide' &&
                    proj.slideRenderMode === 'image_slide' &&
                    (proj.slideImageUrl || proj.backgroundUrl)
                  ) {
                    return (
                      <div className="relative aspect-video rounded-xl overflow-hidden border border-[#263248] bg-black max-w-2xl mx-auto shadow-xl">
                        <img
                          src={resolveAssetUrl(proj.slideImageUrl || proj.backgroundUrl)}
                          alt="Diapositiva en proyección"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-contain"
                        />
                      </div>
                    );
                  }

                  if (proj.itemType === 'slide' && proj.slideRenderMode === 'canvas' && proj.slideCanvas) {
                    return (
                      <div className="relative aspect-video rounded-xl overflow-hidden border border-[#263248] bg-black max-w-2xl mx-auto shadow-xl">
                        <SlideCanvasRenderer canvas={proj.slideCanvas} className="w-full h-full pointer-events-none" />
                      </div>
                    );
                  }

                  if (proj.itemType === 'image' && (proj.backgroundUrl || proj.mediaUrl)) {
                    return (
                      <div className="relative aspect-video rounded-xl overflow-hidden border border-[#263248] bg-black max-w-2xl mx-auto shadow-xl">
                        <img
                          src={resolveAssetUrl(proj.backgroundUrl || proj.mediaUrl)}
                          alt={proj.title || 'Imagen en proyección'}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-contain"
                        />
                      </div>
                    );
                  }

                  if ((proj.itemType === 'youtube' || proj.mediaType === 'youtube') && proj.youtubeId) {
                    return (
                      <div className="relative aspect-video rounded-xl overflow-hidden border border-[#263248] bg-black max-w-2xl mx-auto shadow-xl flex items-center justify-center">
                        <img
                          src={`https://img.youtube.com/vi/${encodeURIComponent(proj.youtubeId)}/hqdefault.jpg`}
                          alt={proj.title || 'YouTube'}
                          referrerPolicy="no-referrer"
                          className="absolute inset-0 w-full h-full object-cover"
                        />
                        <div className="relative z-10 rounded-full bg-red-600/90 text-white p-3 shadow-lg">
                          <Youtube className="w-8 h-8" />
                        </div>
                      </div>
                    );
                  }

                  if ((proj.itemType === 'video' || proj.mediaType === 'video') && proj.mediaUrl) {
                    return (
                      <div className="relative aspect-video rounded-xl overflow-hidden border border-[#263248] bg-black max-w-2xl mx-auto shadow-xl flex items-center justify-center">
                        <video
                          src={resolveAssetUrl(proj.mediaUrl)}
                          className="w-full h-full object-contain"
                          muted
                          playsInline
                          autoPlay={proj.videoPlaying !== false}
                          loop={Boolean(proj.videoLoop)}
                        />
                        <div className="absolute bottom-2.5 left-2.5 rounded-md bg-black/75 border border-white/20 px-2.5 py-1 text-xs font-semibold text-white">
                          Video · {proj.videoPlaying === false ? 'Pausado' : 'En reproducción'}
                        </div>
                      </div>
                    );
                  }

                  return (
                    <p
                      className={`font-display font-bold leading-snug whitespace-pre-line text-white text-balance ${lyricsSizeClass}`}
                    >
                      {proj.content || 'Sin texto proyectado actualmente'}
                    </p>
                  );
                })()}
              </div>

              {(stage?.showNextStanza ?? true) &&
                (!proj ||
                  proj.itemType === 'song' ||
                  proj.itemType === 'bible' ||
                  (proj.itemType === 'slide' && (!proj.slideRenderMode || proj.slideRenderMode === 'text')) ||
                  Boolean(proj.nextContent)) && (
                  <div className="border-t border-[#263248] pt-4 space-y-1.5">
                    <div className="text-xs font-semibold text-cyan-400">
                      Siguiente Estrofa {proj?.nextLabel ? `· ${proj.nextLabel}` : ''}
                    </div>
                    <p
                      className={`font-display font-bold leading-snug whitespace-pre-line text-slate-300 text-balance ${lyricsSizeClass}`}
                    >
                      {proj?.nextContent || 'Última sección del elemento actual'}
                    </p>
                  </div>
                )}
            </div>
          );
        })()}

        {/* Right Column: Timers & Next Service Item */}
        <div className="lg:col-span-4 flex flex-col gap-4">
          <div className="rounded-xl border border-[#263248] bg-[#121826] p-5 space-y-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
              <Timer className="w-4 h-4 text-amber-400" />
              Temporizadores en Tarima
            </div>
            {(stage?.timers || []).length === 0 ? (
              <p className="text-sm text-slate-400">No hay temporizadores activos.</p>
            ) : (
              <div className="space-y-3">
                {stage?.timers.map((t) => {
                  const isLow = t.mode === 'countdown' && t.remainingSec <= 60;
                  return (
                    <div
                      key={t.id}
                      className={`rounded-lg border p-4 ${
                        isLow
                          ? 'border-red-500/60 bg-red-500/10'
                          : 'border-[#263248] bg-[#0B0F17]'
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs text-slate-400">
                        <span>{t.label}</span>
                        <span>{t.running ? 'En curso' : 'Pausado'}</span>
                      </div>
                      <div
                        className={`mt-1 font-mono-tabular text-4xl font-bold ${
                          isLow ? 'text-red-400' : t.running ? 'text-amber-300' : 'text-slate-200'
                        }`}
                      >
                        {formatSeconds(t.remainingSec)}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {(stage?.showNextItem ?? true) && (
            <div className="rounded-xl border border-[#263248] bg-[#121826] p-5 space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-300">
                <Music className="w-4 h-4 text-cyan-400" />
                Siguiente en el Servicio
              </div>
              <div className="font-display text-xl font-bold text-slate-100">
                {proj?.nextItemTitle || 'Fin del guion programado'}
              </div>
            </div>
          )}

          <div className="mt-auto px-1 text-[11px] text-slate-500 text-center lg:text-left">
            Canal privado exclusivo de tarima ({profileLabels[profile]}) · No visible en Congregación ni OBS.
          </div>
        </div>
      </div>
    </div>
  );
};
