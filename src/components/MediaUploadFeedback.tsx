import React, { useState } from 'react';
import { Check, Copy, ExternalLink, HardDriveUpload, Link2, ShieldAlert, X } from 'lucide-react';
import { FIREBASE_STORAGE_RULES_TEMPLATE, firebaseRuntimeConfig } from '../services/firebaseClient';
import { formatBytesCompact, type MediaTransferProgress } from '../services/mediaOfflineCache';

export const MediaUploadProgressBar: React.FC<{
  progress: MediaTransferProgress;
  fileName?: string;
  compact?: boolean;
}> = ({ progress, fileName, compact = false }) => {
  const phaseLabel =
    progress.phase === 'preparing'
      ? 'Preparando archivo...'
      : progress.phase === 'downloading'
      ? 'Descargando copia local...'
      : progress.phase === 'saving'
      ? 'Guardando en biblioteca y copia offline...'
      : 'Subiendo a Firebase Storage...';

  return (
    <div
      className={`rounded-lg border border-cyan-500/35 bg-[#070B12] ${
        compact ? 'px-3 py-2 space-y-1.5' : 'px-3.5 py-2.5 space-y-2'
      }`}
    >
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <HardDriveUpload className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          <span className="font-medium text-slate-200 truncate">
            {fileName ? `${phaseLabel} (${fileName})` : phaseLabel}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0 font-mono-tabular text-[11px]">
          {progress.totalBytes > 0 && (
            <span className="text-slate-400">
              {formatBytesCompact(progress.loadedBytes)} / {formatBytesCompact(progress.totalBytes)}
            </span>
          )}
          <span className="font-bold text-cyan-300">{Math.min(100, Math.max(0, progress.percent))}%</span>
        </div>
      </div>
      <div className="h-1.5 w-full rounded-full bg-[#151D2E] overflow-hidden">
        <div
          className="h-full bg-cyan-500 transition-[width] duration-150 ease-out"
          style={{ width: `${Math.min(100, Math.max(2, progress.percent))}%` }}
        />
      </div>
    </div>
  );
};

export const FirebaseStorageGuidePanel: React.FC<{
  message: string;
  onClose?: () => void;
  onOpenUrlForm?: () => void;
  compact?: boolean;
}> = ({ message, onClose, onOpenUrlForm, compact = false }) => {
  const [copied, setCopied] = useState(false);
  const projectId = firebaseRuntimeConfig.projectId || 'gen-lang-client-0847975063';
  const bucket = firebaseRuntimeConfig.storageBucket || `${projectId}.firebasestorage.app`;
  const consoleUrl = `https://console.firebase.google.com/project/${encodeURIComponent(projectId)}/storage`;

  const handleCopyRules = async () => {
    try {
      await navigator.clipboard.writeText(FIREBASE_STORAGE_RULES_TEMPLATE);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2400);
    } catch {
      // Fallback ignored
    }
  };

  return (
    <div
      className={`rounded-xl border border-amber-500/40 bg-[#0E1420] ${
        compact ? 'p-3 space-y-2.5' : 'p-4 space-y-3'
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1 min-w-0">
            <div className="text-xs font-bold text-amber-200">
              Activación o reglas requeridas en Firebase Storage
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">{message}</p>
            <div className="text-[11px] text-slate-400 font-mono-tabular truncate">
              Bucket: {bucket}
            </div>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-slate-400 hover:text-white shrink-0"
            aria-label="Cerrar aviso de Storage"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <ol className="space-y-1 text-xs text-slate-300 pl-4 list-decimal">
        <li>Abre Firebase Storage en la consola y pulsa «Comenzar» (Get started) si el bucket aún no está iniciado.</li>
        <li>Entra a la pestaña «Reglas» (Rules), pega las reglas seguras recomendadas y pulsa «Publicar».</li>
        <li>Vuelve aquí para subir tus videos, audios e imágenes directamente con copia offline automática.</li>
      </ol>

      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <a
          href={consoleUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-300 whitespace-nowrap"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          Abrir Firebase Storage
        </a>
        <button
          type="button"
          onClick={handleCopyRules}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-1.5 text-xs font-medium text-cyan-200 hover:border-cyan-500/40 whitespace-nowrap"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-cyan-400" />}
          {copied ? 'Reglas copiadas' : 'Copiar reglas de Storage'}
        </button>
        {onOpenUrlForm && (
          <button
            type="button"
            onClick={onOpenUrlForm}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E2942] bg-[#151D2E] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-500/40 whitespace-nowrap"
          >
            <Link2 className="w-3.5 h-3.5 text-slate-400" />
            Agregar por URL
          </button>
        )}
      </div>
    </div>
  );
};
