import React, { useEffect, useState } from 'react';
import {
  Bell,
  ChevronDown,
  ChevronUp,
  Clock,
  Monitor,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { formatClock12h } from '../../../../shared/timeFormat';
import {
  DEFAULT_STAGE_MARQUEE_SPEED_SEC,
  LiveBroadcastState,
  STAGE_MARQUEE_PRESETS,
  STAGE_PRESET_MESSAGES,
  STAGE_PROFILE_LABELS_ES,
  StageProfile,
} from '../../../../shared/types';
import { getSurfaceHref } from '../../../utils/surfaceRoute';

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

          <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-semibold text-white">Mensaje Activo en Tarima</h3>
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
                      style={
                        {
                          '--marquee-speed': `${localSpeed}s`,
                          animationDuration: `${localSpeed}s`,
                        } as React.CSSProperties
                      }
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
                        Destino:{' '}
                        {m.targetProfile === 'all'
                          ? 'Toda la tarima'
                          : STAGE_PROFILE_LABELS_ES[m.targetProfile] || m.targetProfile}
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
