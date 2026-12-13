import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  HardDrive,
  Loader2,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { formatDateTime12h } from '../../../shared/timeFormat';
import { useAppTheme } from '../../context/ThemeContext';
import { formatBytesCompact } from '../../services/mediaOfflineCache';
import {
  OFFLINE_CATEGORY_DEFS,
  clearAllOfflineCache,
  inspectOfflineCacheState,
  runFullOfflineSync,
  updateOfflineSyncMeta,
  type FullOfflineSyncProgress,
  type OfflineCategoryStatus,
  type OfflineStorageOverview,
  type OfflineSyncCategoriesSelection,
  type OfflineSyncCategoryKey,
} from '../../services/offlineSyncManager';

export const OfflineBackupPanel: React.FC = () => {
  const { isMinimalist, isColorful } = useAppTheme();
  const [overview, setOverview] = useState<OfflineStorageOverview | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [selectedCategories, setSelectedCategories] = useState<OfflineSyncCategoriesSelection>({
    data: true,
    bibles: true,
    images_announcements: true,
    videos: true,
    audio: true,
  });
  const [autoSyncLightweight, setAutoSyncLightweight] = useState(false);

  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState<FullOfflineSyncProgress | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [notice, setNotice] = useState('');

  const abortControllerRef = useRef<AbortController | null>(null);

  const refreshOverview = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const state = await inspectOfflineCacheState();
      setOverview(state);
      setSelectedCategories(state.selectedCategories);
      setAutoSyncLightweight(state.autoSyncLightweight);
    } finally {
      setLoadingOverview(false);
    }
  }, []);

  useEffect(() => {
    void refreshOverview();
    const onCacheUpdated = () => {
      if (!abortControllerRef.current) {
        void refreshOverview();
      }
    };
    window.addEventListener('cdc-media-cache-updated', onCacheUpdated);
    return () => {
      window.removeEventListener('cdc-media-cache-updated', onCacheUpdated);
      abortControllerRef.current?.abort();
    };
  }, [refreshOverview]);

  const handleToggleCategory = (key: OfflineSyncCategoryKey) => {
    if (syncing) return;
    setSelectedCategories((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      updateOfflineSyncMeta({ selectedCategories: next });
      return next;
    });
  };

  const handleToggleAutoSync = () => {
    const nextVal = !autoSyncLightweight;
    setAutoSyncLightweight(nextVal);
    updateOfflineSyncMeta({ autoSyncLightweight: nextVal });
  };

  const startSync = async (retryOnlyUrls?: Set<string>) => {
    const hasAnySelected = Object.values(selectedCategories).some(Boolean);
    if (!hasAnySelected && !retryOnlyUrls) {
      setNotice('Selecciona al menos una categoría para guardar sin conexión.');
      return;
    }

    setNotice('');
    setConfirmClear(false);
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setSyncing(true);

    try {
      const result = await runFullOfflineSync({
        categories: selectedCategories,
        retryOnlyUrls,
        signal: controller.signal,
        onProgress: (prog) => setSyncProgress(prog),
      });
      setSyncProgress(result);
    } finally {
      abortControllerRef.current = null;
      setSyncing(false);
      await refreshOverview();
    }
  };

  const handleCancelSync = () => {
    abortControllerRef.current?.abort();
  };

  const handleConfirmClear = async () => {
    setClearing(true);
    setNotice('');
    try {
      await clearAllOfflineCache();
      setSyncProgress(null);
      setConfirmClear(false);
      setNotice('Caché local liberada. Los datos en el servidor o nube permanecen intactos.');
      await refreshOverview();
    } finally {
      setClearing(false);
    }
  };

  const anySelected = Object.values(selectedCategories).some(Boolean);
  const issues = syncProgress?.issues ?? overview?.issues ?? [];
  const retryableIssues = issues.filter((i) => i.retryable && i.url && !i.url.startsWith('bible://'));

  const usageBytes = overview?.usageBytes ?? null;
  const quotaBytes = overview?.quotaBytes ?? null;
  const storagePercent =
    usageBytes !== null && quotaBytes && quotaBytes > 0
      ? Math.min(100, Math.round((usageBytes / quotaBytes) * 100))
      : null;

  const hasCachedData =
    (overview?.mediaBlobCount ?? 0) > 0 ||
    (overview?.snapshotCount ?? 0) > 0 ||
    Boolean(overview?.lastFullSyncAt);

  const surfaceClass = isMinimalist
    ? 'border-[#222733] bg-[#0D0F13]'
    : isColorful
    ? 'border-[#283566] bg-[#0D132B]'
    : 'border-[#1E2942] bg-[#0E1420]';

  const subtlePanelClass = isMinimalist
    ? 'border-[#222733] bg-[#090A0D]'
    : isColorful
    ? 'border-[#283566] bg-[#080C1C]'
    : 'border-[#1E2942] bg-[#070B12]';

  const primaryBtnClass = isMinimalist
    ? 'bg-white text-[#090A0D] hover:bg-slate-200'
    : 'bg-cyan-500 text-slate-950 hover:bg-cyan-400';

  const renderCategoryStatusText = (key: OfflineSyncCategoryKey) => {
    const liveCat = syncProgress?.categories?.[key];
    const insp = overview?.categories?.[key];

    if (syncing && liveCat) {
      const statusMap: Record<OfflineCategoryStatus, string> = {
        idle: 'En espera',
        pending: 'En cola',
        syncing:
          liveCat.total > 0
            ? `Descargando ${liveCat.completed}/${liveCat.total}`
            : 'Preparando...',
        completed: `Listo · ${liveCat.completed}/${liveCat.total || liveCat.completed}`,
        partial: `Parcial · ${liveCat.completed}/${liveCat.total}`,
        skipped: 'Omitido',
        error: 'Con avisos',
      };
      return {
        text: statusMap[liveCat.status],
        tone:
          liveCat.status === 'completed'
            ? 'text-emerald-400'
            : liveCat.status === 'partial' || liveCat.status === 'error'
            ? 'text-amber-300'
            : liveCat.status === 'syncing'
            ? 'text-cyan-300'
            : 'text-slate-400',
      };
    }

    if (!insp) {
      return { text: 'Calculando...', tone: 'text-slate-400' };
    }

    if (key === 'bibles') {
      return {
        text: `${insp.cachedCount}/${insp.knownTotal ?? 4} versiones listas`,
        tone: insp.ready ? 'text-emerald-400' : 'text-amber-300',
      };
    }

    if (key === 'data') {
      if (insp.ready) {
        return {
          text: `${insp.cachedCount} registros listos`,
          tone: 'text-emerald-400',
        };
      }
      return {
        text: insp.cachedCount > 0 ? `${insp.cachedCount} parciales` : 'Sin respaldo aún',
        tone: insp.cachedCount > 0 ? 'text-amber-300' : 'text-slate-400',
      };
    }

    if (insp.knownTotal === null) {
      return {
        text: 'Sin respaldo aún',
        tone: 'text-slate-400',
      };
    }

    if (insp.knownTotal === 0) {
      return {
        text: '0 elementos',
        tone: 'text-slate-400',
      };
    }

    const bytesLabel = insp.bytes > 0 ? ` · ${formatBytesCompact(insp.bytes)}` : '';
    return {
      text: `${insp.cachedCount}/${insp.knownTotal} guardados${bytesLabel}`,
      tone: insp.ready
        ? 'text-emerald-400'
        : insp.cachedCount > 0
        ? 'text-amber-300'
        : 'text-slate-400',
    };
  };

  return (
    <div className={`rounded-xl border p-4 space-y-4 ${surfaceClass}`}>
      {/* Header Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <HardDrive className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
          <div>
            <h2 className="font-display text-base font-bold text-white">
              Modo Sin Conexión · Respaldo Total
            </h2>
            <p className="text-xs text-slate-400">
              Guarda en este dispositivo las listas, canciones, presentaciones, biblias, anuncios, imágenes, videos y pistas de audio para operar sin internet.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!syncing ? (
            <button
              type="button"
              disabled={!anySelected || clearing}
              onClick={() => void startSync()}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer ${primaryBtnClass}`}
            >
              <Download className="w-4 h-4" />
              Guardar todo para offline
            </button>
          ) : (
            <button
              type="button"
              onClick={handleCancelSync}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/50 bg-red-500/15 px-3.5 py-2 text-xs font-semibold text-red-200 hover:bg-red-500/25 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
              Cancelar descarga
            </button>
          )}

          {!syncing && hasCachedData && !confirmClear && (
            <button
              type="button"
              disabled={clearing}
              onClick={() => setConfirmClear(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs font-medium text-slate-300 hover:text-white hover:border-slate-500 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Liberar espacio
            </button>
          )}
        </div>
      </div>

      {/* Inline Clear Cache Confirmation */}
      {confirmClear && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="text-amber-100">
            ¿Vaciar la caché offline local ({formatBytesCompact(overview?.mediaBlobBytes ?? 0)} multimedia y snapshots)? Tus archivos en el servidor o nube no se eliminarán.
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={clearing}
              onClick={() => void handleConfirmClear()}
              className="rounded-md bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50 cursor-pointer"
            >
              {clearing ? 'Limpiando...' : 'Confirmar limpieza'}
            </button>
            <button
              type="button"
              disabled={clearing}
              onClick={() => setConfirmClear(false)}
              className="rounded-md border border-[#1E2942] bg-[#070B12] px-3 py-1.5 text-xs text-slate-300 hover:text-white cursor-pointer"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div className="rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-3.5 py-2 text-xs text-cyan-200">
          {notice}
        </div>
      )}

      {/* Storage Usage & Last Sync Summary */}
      <div className={`rounded-lg border px-3.5 py-3 space-y-2 ${subtlePanelClass}`}>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="text-slate-300">
              Multimedia en caché:{' '}
              <strong className="font-mono-tabular text-white">
                {loadingOverview && !overview
                  ? '...'
                  : `${overview?.mediaBlobCount ?? 0} archivos (${formatBytesCompact(overview?.mediaBlobBytes ?? 0)})`}
              </strong>
            </span>
            {usageBytes !== null && (
              <span className="text-slate-400 font-mono-tabular">
                Uso total del navegador: {formatBytesCompact(usageBytes)}
                {quotaBytes ? ` / ${formatBytesCompact(quotaBytes)}` : ''}
              </span>
            )}
          </div>

          <span className="text-slate-400 font-mono-tabular">
            {overview?.lastFullSyncAt
              ? `Último respaldo: ${formatDateTime12h(overview.lastFullSyncAt)}`
              : 'Aún sin respaldo completo'}
          </span>
        </div>

        {storagePercent !== null && (
          <div className="h-1.5 w-full rounded-full bg-slate-800/80 overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                storagePercent >= 85
                  ? 'bg-amber-500'
                  : isMinimalist
                  ? 'bg-white'
                  : 'bg-cyan-500'
              }`}
              style={{ width: `${Math.max(2, storagePercent)}%` }}
            />
          </div>
        )}
      </div>

      {/* Live Progress Strip */}
      {syncProgress && syncProgress.phase !== 'idle' && (
        <div className={`rounded-lg border px-3.5 py-3 space-y-2 ${subtlePanelClass}`}>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              {syncProgress.phase === 'preparing' || syncProgress.phase === 'syncing' ? (
                <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin shrink-0" />
              ) : syncProgress.phase === 'completed' ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              )}
              <span className="text-slate-200 truncate">{syncProgress.currentLabel}</span>
            </div>
            <div className="flex items-center gap-3 font-mono-tabular shrink-0 text-slate-300">
              {syncProgress.downloadedBytes > 0 && (
                <span>{formatBytesCompact(syncProgress.downloadedBytes)} descargados</span>
              )}
              <span className="font-semibold text-white">{syncProgress.percent}%</span>
            </div>
          </div>
          <div className="h-1.5 w-full rounded-full bg-slate-800/80 overflow-hidden">
            <div
              className={`h-full transition-all duration-200 ${
                syncProgress.phase === 'completed'
                  ? 'bg-emerald-500'
                  : syncProgress.phase === 'error'
                  ? 'bg-red-500'
                  : syncProgress.phase === 'partial' || syncProgress.phase === 'cancelled'
                  ? 'bg-amber-500'
                  : isMinimalist
                  ? 'bg-white'
                  : 'bg-cyan-500'
              }`}
              style={{ width: `${Math.max(3, syncProgress.percent)}%` }}
            />
          </div>
        </div>
      )}

      {/* Categories Table */}
      <div className={`rounded-lg border divide-y ${subtlePanelClass} ${isMinimalist ? 'divide-[#222733]' : isColorful ? 'divide-[#283566]' : 'divide-[#1E2942]'}`}>
        {OFFLINE_CATEGORY_DEFS.map((def) => {
          const checked = selectedCategories[def.key];
          const status = renderCategoryStatusText(def.key);
          return (
            <label
              key={def.key}
              className={`px-3.5 py-2.5 flex items-center justify-between gap-3 min-h-[42px] ${
                syncing ? 'opacity-80 cursor-not-allowed' : 'hover:bg-white/[0.02] cursor-pointer'
              }`}
            >
              <div className="flex items-start sm:items-center gap-3 min-w-0">
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={syncing}
                  onChange={() => handleToggleCategory(def.key)}
                  className="mt-0.5 sm:mt-0 h-4 w-4 rounded border-slate-600 bg-[#070B12] accent-cyan-500 shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white">{def.label}</div>
                  <div className="text-[11px] text-slate-400 truncate">{def.description}</div>
                </div>
              </div>
              <span className={`text-[11px] font-mono-tabular font-medium shrink-0 text-right ${status.tone}`}>
                {status.text}
              </span>
            </label>
          );
        })}
      </div>

      {/* Footer Option: Optional lightweight startup refresh */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={autoSyncLightweight}
            onChange={handleToggleAutoSync}
            className="h-3.5 w-3.5 rounded border-slate-600 bg-[#070B12] accent-cyan-500"
          />
          <span>Actualizar listas, canciones y horarios al iniciar cuando haya conexión (solo texto)</span>
        </label>
      </div>

      {/* Partial Errors / Skipped External URLs Summary */}
      {issues.length > 0 && (
        <details className="rounded-lg border border-amber-500/35 bg-amber-500/5 px-3.5 py-2.5">
          <summary className="list-none cursor-pointer flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-amber-200 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              {issues.length} elemento(s) con aviso o no disponibles para descarga directa
            </span>
            <div className="flex items-center gap-2">
              {retryableIssues.length > 0 && !syncing && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    void startSync(new Set(retryableIssues.map((i) => i.url)));
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-100 hover:bg-amber-500/25 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  Reintentar fallidos ({retryableIssues.length})
                </button>
              )}
              <span className="text-[11px] text-slate-400">Ver detalle</span>
            </div>
          </summary>

          <div className="mt-2.5 pt-2.5 border-t border-amber-500/20 space-y-1.5 max-h-44 overflow-y-auto">
            {issues.map((issue) => (
              <div key={`${issue.id}_${issue.url}`} className="flex items-start justify-between gap-3 text-[11px]">
                <span className="font-medium text-slate-200 truncate">{issue.title}</span>
                <span className="text-amber-200/80 text-right shrink-0">{issue.reason}</span>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
};
