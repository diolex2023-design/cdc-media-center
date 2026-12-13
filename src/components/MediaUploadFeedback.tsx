import React, { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, HardDriveUpload, Info, Link2, ShieldAlert, Video, X } from 'lucide-react';
import { FIREBASE_STORAGE_RULES_TEMPLATE, firebaseRuntimeConfig } from '../services/firebaseClient';
import { isVideoAssetUrl } from '../../shared/mediaSanitizers';
import {
  formatBytesCompact,
  LOCAL_ONLY_MEDIA_PREFIX,
  useResolvedOfflineMediaInfo,
  useResolvedOfflineMediaUrl,
  type MediaTransferProgress,
} from '../services/mediaOfflineCache';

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
      : 'Subiendo a la nube Firebase...';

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
              Activación o reglas recomendadas para Firebase Storage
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
        <li>Vuelve aquí para subir archivos mayores a 50 MB con sincronización completa entre dispositivos.</li>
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

export const LocalLargeMediaNoticePanel: React.FC<{
  message: string;
  onClose: () => void;
  onOpenUrlForm?: () => void;
  compact?: boolean;
}> = ({ message, onClose, onOpenUrlForm, compact = false }) => {
  const [showGuide, setShowGuide] = useState(false);

  return (
    <div className="space-y-2">
      <div
        className={`rounded-xl border border-amber-500/35 bg-[#0E1420] flex flex-wrap items-start justify-between gap-2.5 ${
          compact ? 'px-3 py-2.5' : 'px-4 py-3'
        }`}
      >
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <Info className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <div className="space-y-1 min-w-0">
            <div className="text-xs font-semibold text-amber-200">
              Guardado localmente en este navegador (sin límite de 50 MB)
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">{message}</p>
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => setShowGuide((v) => !v)}
                className="text-[11px] font-medium text-amber-300 hover:text-amber-200 underline underline-offset-2"
              >
                {showGuide ? 'Ocultar guía opcional de Storage' : 'Ver guía opcional de Firebase Storage'}
              </button>
              {onOpenUrlForm && (
                <button
                  type="button"
                  onClick={onOpenUrlForm}
                  className="text-[11px] font-medium text-cyan-300 hover:text-cyan-200 underline underline-offset-2"
                >
                  Agregar enlace HTTPS externo
                </button>
              )}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded text-slate-400 hover:text-white shrink-0"
          aria-label="Cerrar aviso"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {showGuide && (
        <FirebaseStorageGuidePanel
          message="Para sincronizar videos o audios mayores a 50 MB entre distintas computadoras, activa Firebase Storage en tu consola."
          compact={compact}
          onClose={() => setShowGuide(false)}
          onOpenUrlForm={onOpenUrlForm}
        />
      )}
    </div>
  );
};

export const ResolvedMediaImg: React.FC<{
  src?: string | null;
  assetId?: string | null;
  alt: string;
  className?: string;
  style?: React.CSSProperties;
  draggable?: boolean;
  fallbackLabel?: string;
}> = ({ src, assetId, alt, className = '', style, draggable, fallbackLabel }) => {
  const resolvedSrc = useResolvedOfflineMediaUrl(src, assetId);
  const raw = String(src || '').trim();
  const isLocalOnly = raw.startsWith(LOCAL_ONLY_MEDIA_PREFIX);

  if (!resolvedSrc) {
    return (
      <div
        className={`flex items-center justify-center bg-[#070B12] text-[10px] text-slate-400 px-2 text-center ${className}`}
        style={style}
      >
        {isLocalOnly ? fallbackLabel || 'Disponible en el navegador origen' : null}
      </div>
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      draggable={draggable}
      className={className}
      style={style}
    />
  );
};

export interface ResolvedMediaVideoProps extends Omit<React.VideoHTMLAttributes<HTMLVideoElement>, 'src'> {
  src?: string | null;
  assetId?: string | null;
  compactFallback?: boolean;
}

export const ResolvedMediaVideo = React.forwardRef<HTMLVideoElement, ResolvedMediaVideoProps>(
  ({ src, assetId, compactFallback = false, className = '', onLoadedMetadata, onError, ...rest }, ref) => {
    const { url: resolvedSrc, loading, unavailable } = useResolvedOfflineMediaInfo(src, assetId);
    const [decodeError, setDecodeError] = useState(false);

    useEffect(() => {
      setDecodeError(false);
    }, [resolvedSrc, src, assetId]);

    const raw = String(src || '').trim();
    const isLocalOnly = raw.startsWith(LOCAL_ONLY_MEDIA_PREFIX);

    if (loading && !resolvedSrc) {
      return (
        <div
          className={`flex items-center justify-center bg-[#070B12] text-[10px] text-slate-400 px-2 text-center ${className}`}
        >
          {compactFallback ? <Video className="w-3.5 h-3.5 text-slate-500 animate-pulse" /> : 'Cargando video...'}
        </div>
      );
    }

    if (unavailable || decodeError || (!resolvedSrc && raw)) {
      return (
        <div
          className={`flex flex-col items-center justify-center gap-1 bg-[#070B12] text-[10px] text-slate-400 px-2 text-center ${className}`}
        >
          <Video className="w-4 h-4 text-slate-500 shrink-0" />
          {!compactFallback && (
            <span className="line-clamp-2">
              {decodeError
                ? 'Formato de video no compatible'
                : isLocalOnly
                ? 'Disponible en el navegador origen'
                : 'Video no disponible'}
            </span>
          )}
        </div>
      );
    }

    return (
      <video
        ref={ref}
        src={resolvedSrc || undefined}
        className={className}
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          if (!rest.controls && !rest.autoPlay && v.currentTime === 0 && Number.isFinite(v.duration) && v.duration > 0.3) {
            try {
              v.currentTime = 0.1;
            } catch {
              // ignore seek errors on metadata
            }
          }
          onLoadedMetadata?.(e);
        }}
        onError={(e) => {
          setDecodeError(true);
          onError?.(e);
        }}
        {...rest}
      />
    );
  }
);
ResolvedMediaVideo.displayName = 'ResolvedMediaVideo';

export const ResolvedMediaBackdrop: React.FC<{
  src?: string | null;
  assetId?: string | null;
  mediaType?: 'image' | 'video' | string | null;
  alt: string;
  className?: string;
  style?: React.CSSProperties;
}> = ({ src, assetId, mediaType, alt, className = '', style }) => {
  const { url: resolvedSrc, mimeType } = useResolvedOfflineMediaInfo(src, assetId);
  const isVideo =
    mediaType === 'video' ||
    Boolean(mimeType && mimeType.toLowerCase().startsWith('video/')) ||
    isVideoAssetUrl(src, mediaType);

  if (!resolvedSrc) {
    return (
      <div
        className={`bg-gradient-to-br from-[#0B0F17] via-[#121826] to-[#0B0F17] ${className}`}
        style={style}
      />
    );
  }

  if (isVideo) {
    return (
      <video
        src={resolvedSrc}
        autoPlay
        loop
        muted
        playsInline
        preload="metadata"
        aria-label={alt}
        className={className}
        style={style}
      />
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      className={className}
      style={style}
    />
  );
};
