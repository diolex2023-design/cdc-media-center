import React, { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  Palette,
  Tv,
} from 'lucide-react';
import { DEFAULT_SANCTUARY_BACKDROP_URL } from '../../../../shared/mediaSanitizers';
import {
  LiveBroadcastState,
  ObsStyleConfig,
  PROJECTION_FONT_OPTIONS,
  ProjectionFontFamily,
} from '../../../../shared/types';
import { apiFetch } from '../../../services/api';
import { getSurfaceAbsoluteUrl, getSurfaceHref } from '../../../utils/surfaceRoute';
import {
  formatObsLines,
  getObsBiblicalReference,
  getObsFontWeightCss,
  shouldShowObsOverlay,
} from '../../../utils/obsFormat';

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
                src={DEFAULT_SANCTUARY_BACKDROP_URL}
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

        <div className="lg:col-span-5 rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-3">
          <h3 className="font-display text-base font-semibold text-white">Diseño y Tipografía OBS</h3>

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
