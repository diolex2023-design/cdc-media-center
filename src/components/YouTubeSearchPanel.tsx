import React, { useState } from 'react';
import { Check, Edit3, Loader2, Search, Youtube } from 'lucide-react';
import { apiFetch } from '../services/api';
import type { YouTubeSearchResult } from '../../shared/types';

interface YouTubeSearchPanelProps {
  onAddDirect: (item: YouTubeSearchResult) => Promise<void>;
  onUseInForm?: (item: YouTubeSearchResult) => void;
  addButtonLabel?: string;
  compact?: boolean;
}

export const YouTubeSearchPanel: React.FC<YouTubeSearchPanelProps> = ({
  onAddDirect,
  onUseInForm,
  addButtonLabel = 'Agregar',
  compact = false,
}) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<YouTubeSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchedOnce, setSearchedOnce] = useState(false);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const runSearch = async (e?: React.FormEvent | React.KeyboardEvent) => {
    if (e) e.preventDefault();
    const q = query.trim();
    if (q.length < 2) {
      setError('Escribe al menos 2 caracteres para buscar en YouTube.');
      return;
    }
    setError('');
    setSearching(true);
    setSearchedOnce(true);
    try {
      const res = await apiFetch<{ results: YouTubeSearchResult[] }>(
        `/api/media/youtube/search?q=${encodeURIComponent(q)}`
      );
      setResults(res.results || []);
    } catch (err: any) {
      setError(err?.message || 'No se pudo buscar en YouTube.');
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  const handleDirectAdd = async (item: YouTubeSearchResult) => {
    setAddingId(item.videoId);
    setError('');
    try {
      await onAddDirect(item);
    } catch (err: any) {
      setError(err?.message || 'No se pudo agregar el video seleccionado.');
    } finally {
      setAddingId(null);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                runSearch();
              }
            }}
            placeholder="Buscar video por título, canción o canal (ej. Tu Fidelidad Marcos Witt)"
            className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] pl-9 pr-3 py-2 text-xs text-white focus:border-cyan-500 focus:outline-none"
          />
        </div>
        <button
          type="button"
          onClick={() => runSearch()}
          disabled={searching}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-60 transition-colors shrink-0 whitespace-nowrap"
        >
          {searching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
          {searching ? 'Buscando...' : 'Buscar en YouTube'}
        </button>
      </div>

      {error && <p className="text-xs text-red-300">{error}</p>}

      {searchedOnce && !searching && results.length === 0 && !error && (
        <div className="rounded-lg border border-dashed border-[#1E2942] bg-[#070B12] p-4 text-center text-xs text-slate-400">
          No se encontraron videos para esa búsqueda. Intenta con otras palabras clave.
        </div>
      )}

      {results.length > 0 && (
        <div
          className={`grid gap-2.5 ${
            compact ? 'grid-cols-1 max-h-72 overflow-y-auto pr-1' : 'grid-cols-1 md:grid-cols-2 max-h-96 overflow-y-auto pr-1'
          }`}
        >
          {results.map((item) => {
            const isAdding = addingId === item.videoId;
            return (
              <div
                key={item.videoId}
                className="flex gap-3 rounded-lg border border-[#1E2942] bg-[#070B12] p-2.5 hover:border-cyan-500/40 transition-colors"
              >
                <div className="relative w-28 sm:w-32 aspect-video rounded-md overflow-hidden bg-black shrink-0 border border-[#1E2942]">
                  <img
                    src={item.thumbnail}
                    alt={item.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  {item.duration && (
                    <span className="absolute bottom-1 right-1 rounded bg-black/85 px-1.5 py-0.5 text-[10px] font-mono-tabular text-white">
                      {item.duration}
                    </span>
                  )}
                </div>
                <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-white line-clamp-2 leading-snug">
                      {item.title}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400 truncate">
                      <Youtube className="w-3 h-3 text-red-400 shrink-0" />
                      <span className="truncate">{item.channel || 'YouTube'}</span>
                      {item.views && <span className="shrink-0">· {item.views}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isAdding}
                      onClick={() => handleDirectAdd(item)}
                      className="inline-flex items-center gap-1 rounded-md bg-cyan-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-60 transition-colors whitespace-nowrap"
                    >
                      {isAdding ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Check className="w-3 h-3" />
                      )}
                      {isAdding ? 'Guardando...' : addButtonLabel}
                    </button>
                    {onUseInForm && (
                      <button
                        type="button"
                        onClick={() => onUseInForm(item)}
                        className="inline-flex items-center gap-1 rounded-md border border-[#1E2942] bg-[#151D2E] px-2 py-1 text-[11px] text-slate-300 hover:text-white hover:border-cyan-500/40 transition-colors whitespace-nowrap"
                        title="Cargar en el formulario para editar el título antes de guardar"
                      >
                        <Edit3 className="w-3 h-3" />
                        Editar título
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
