import React from 'react';
import { Bell, ChevronDown, ChevronUp, Eye, EyeOff, SlidersHorizontal, Trash2 } from 'lucide-react';
import {
  LiveBroadcastState,
  LyricsSplitMode,
  PROJECTION_FONT_OPTIONS,
  ProjectionFontFamily,
  ProjectionTextAlign,
  ProjectionTextBackdrop,
  ProjectionTextPosition,
  ProjectionTextTransform,
  ProjectionTransition,
  STAGE_PRESET_MESSAGES,
  StageProfile,
  TRANSITION_LABELS_ES,
} from '../../../../shared/types';
import { resolveAssetUrl } from '../../../services/api';
import { ResolvedMediaBackdrop } from '../../MediaUploadFeedback';
import { buildBackdropPool } from './shared';

interface LiveRightStylePanelProps {
  proj?: LiveBroadcastState['projection'] | null;
  media: any[];
  songs: any[];
  currentEvent: any;
  selectedItem: any;
  liveBgFilter: 'all' | 'image' | 'video';
  setLiveBgFilter: (f: 'all' | 'image' | 'video') => void;
  showTransitionSettings: boolean;
  setShowTransitionSettings: React.Dispatch<React.SetStateAction<boolean>>;
  setLocalSplitMode: (m: LyricsSplitMode) => void;
  onSelectBackdrop: (bgUrl: string, mediaType: 'image' | 'video') => void;
  onSendProjection: (patch: Record<string, unknown>) => void;
}

export const LiveStylePanel: React.FC<LiveRightStylePanelProps> = ({
  proj,
  media,
  liveBgFilter,
  setLiveBgFilter,
  showTransitionSettings,
  setShowTransitionSettings,
  setLocalSplitMode,
  onSelectBackdrop,
  onSendProjection,
}) => {
  const backdropPool = buildBackdropPool(media).filter(
    (item) => liveBgFilter === 'all' || item.mediaType === liveBgFilter
  );

  return (
    <div className="space-y-3">
      <div>
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <span className="text-[11px] font-medium text-slate-400">Cambiar Fondo ({backdropPool.length})</span>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-md border border-[#1E2942] bg-[#070B12] p-0.5 text-[10px]">
              {(
                [
                  ['all', 'Todos'],
                  ['image', 'Img'],
                  ['video', 'Video'],
                ] as const
              ).map(([f, lbl]) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setLiveBgFilter(f)}
                  className={`px-1.5 py-0.5 rounded font-medium ${
                    liveBgFilter === f ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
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
              className="text-[11px] text-cyan-300 hover:underline whitespace-nowrap"
            >
              Restablecer
            </button>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-1.5 max-h-56 overflow-y-auto pr-0.5">
          {backdropPool.map((bgItem) => (
            <button
              type="button"
              key={bgItem.id}
              onClick={() => onSelectBackdrop(bgItem.url, bgItem.mediaType)}
              className={`relative aspect-video rounded-md overflow-hidden border transition-colors bg-black ${
                proj?.backgroundUrl === bgItem.url
                  ? 'border-cyan-500 ring-1 ring-cyan-500'
                  : 'border-[#1E2942] hover:border-cyan-400'
              }`}
              title={bgItem.title}
            >
              <ResolvedMediaBackdrop
                src={resolveAssetUrl(bgItem.url)}
                assetId={bgItem.id}
                mediaType={bgItem.mediaType}
                alt={bgItem.title}
                className="w-full h-full object-cover"
              />
              {bgItem.mediaType === 'video' && (
                <span className="absolute top-0.5 right-0.5 rounded bg-black/75 px-1 text-[8px] font-semibold text-cyan-300">
                  Video
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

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

      <div className="border-t border-[#1E2942] pt-3">
        <label className="block text-[11px] text-slate-400 mb-1.5 font-medium">Resolución de Proyección</label>
        <div className="grid grid-cols-2 gap-1.5">
          {[
            { id: '1920x1080', label: '1920×1080 (16:9)' },
            { id: '1280x720', label: '1280×720 (720p)' },
            { id: '3840x2160', label: '3840×2160 (4K)' },
            { id: '1024x768', label: '1024×768 (4:3)' },
          ].map((res) => {
            const active = (proj?.resolution || '1920x1080') === res.id;
            return (
              <button
                key={res.id}
                type="button"
                onClick={() => onSendProjection({ resolution: res.id, aspectRatio: res.id === '1024x768' ? '4:3' : '16:9' })}
                className={`rounded-md px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                  active
                    ? 'bg-cyan-500 text-slate-950'
                    : 'border border-[#1E2942] bg-[#070B12] text-slate-300 hover:text-white'
                }`}
              >
                {res.label}
              </button>
            );
          })}
        </div>
      </div>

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
  );
};

interface LiveBroadcastQuickPanelProps {
  obs?: LiveBroadcastState['obs'] | null;
  stage?: LiveBroadcastState['stage'] | null;
  quickStageMsg: string;
  setQuickStageMsg: (val: string) => void;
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
}

export const LiveBroadcastQuickPanel: React.FC<LiveBroadcastQuickPanelProps> = ({
  obs,
  stage,
  quickStageMsg,
  setQuickStageMsg,
  onUpdateObs,
  onSendStageMessage,
  onClearStageMessage,
  onTimerAction,
  onNavigate,
}) => (
  <div className="space-y-4">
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
);
