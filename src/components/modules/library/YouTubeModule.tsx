import React, { useEffect, useState } from 'react';
import { Search, Trash2, Youtube } from 'lucide-react';
import type { YouTubeSearchResult } from '../../../../shared/types';
import { apiFetch } from '../../../services/api';
import { YouTubeSearchPanel } from '../../YouTubeSearchPanel';

export const YouTubeModule: React.FC<{
  onProject: (patch: Record<string, unknown>) => void;
}> = ({ onProject }) => {
  const [items, setItems] = useState<any[]>([]);
  const [inputMode, setInputMode] = useState<'url' | 'search'>('url');
  const [urlInput, setUrlInput] = useState('');
  const [titleInput, setTitleInput] = useState('');
  const [error, setError] = useState('');

  const load = () => {
    apiFetch('/api/media?type=youtube').then(setItems).catch(() => {});
  };

  useEffect(() => {
    load();
  }, []);

  const extractYoutubeId = (raw: string): string | null => {
    const trimmed = raw.trim();
    const match = trimmed.match(/(?:[?&]v=|youtu\.be\/|embed\/|shorts\/|live\/)([a-zA-Z0-9_-]{6,20})/);
    if (match) return match[1];
    if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
    return null;
  };

  const addVideo = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const ytId = extractYoutubeId(urlInput);
    if (!ytId) {
      setError('Ingresa un enlace o ID válido de YouTube.');
      return;
    }
    try {
      await apiFetch('/api/media/youtube', {
        method: 'POST',
        body: JSON.stringify({ title: titleInput.trim() || `YouTube · ${ytId}`, youtubeId: ytId }),
      });
      setUrlInput('');
      setTitleInput('');
      load();
    } catch (err: any) {
      setError(err?.message || 'No se pudo agregar el video de YouTube.');
    }
  };

  const addFromSearch = async (res: YouTubeSearchResult) => {
    await apiFetch('/api/media/youtube', {
      method: 'POST',
      body: JSON.stringify({
        title: res.title || `YouTube · ${res.videoId}`,
        url: res.url,
        youtubeId: res.videoId,
      }),
    });
    load();
  };

  const useSearchInForm = (res: YouTubeSearchResult) => {
    setTitleInput(res.title);
    setUrlInput(res.url);
    setInputMode('url');
    setError('');
  };

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Youtube className="w-5 h-5 text-red-400" />
            <h2 className="font-display text-base font-bold text-white">Integración YouTube Embebido</h2>
          </div>
          <div className="inline-flex rounded-lg border border-[#1E2942] bg-[#070B12] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setInputMode('url');
                setError('');
              }}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                inputMode === 'url' ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-300 hover:text-white'
              }`}
            >
              Pegar URL o ID
            </button>
            <button
              type="button"
              onClick={() => {
                setInputMode('search');
                setError('');
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-medium transition-colors ${
                inputMode === 'search' ? 'bg-cyan-500 text-slate-950 font-semibold' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
              Buscar en YouTube
            </button>
          </div>
        </div>
        {error && <p className="text-xs text-red-300">{error}</p>}
        {inputMode === 'url' ? (
          <form onSubmit={addVideo} className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <input
              type="text"
              value={titleInput}
              onChange={(e) => setTitleInput(e.target.value)}
              placeholder="Título descriptivo (ej. Anuncio Campamento)"
              className="md:col-span-4 rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
            />
            <input
              type="text"
              required
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="URL de YouTube (https://www.youtube.com/watch?v=...)"
              className="md:col-span-6 rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
            />
            <button
              type="submit"
              className="md:col-span-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400 py-2"
            >
              Agregar
            </button>
          </form>
        ) : (
          <YouTubeSearchPanel onAddDirect={addFromSearch} onUseInForm={useSearchInForm} />
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {items.map((yt) => (
          <div key={yt.id} className="rounded-xl border border-[#1E2942] bg-[#0E1420] overflow-hidden">
            <div className="aspect-video bg-black">
              <iframe
                className="w-full h-full"
                src={`https://www.youtube.com/embed/${encodeURIComponent(yt.youtube_id)}?rel=0`}
                title={yt.title}
                referrerPolicy="strict-origin-when-cross-origin"
                allow="encrypted-media; fullscreen"
              />
            </div>
            <div className="p-3 flex items-center justify-between gap-2.5">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-white truncate">{yt.title}</div>
                <div className="text-xs text-slate-400 font-mono-tabular">ID: {yt.youtube_id}</div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={() =>
                    onProject({
                      mode: 'live',
                      itemType: 'youtube',
                      itemId: yt.id,
                      title: yt.title,
                      content: '',
                      reference: '',
                      sectionLabel: 'YouTube',
                      backgroundUrl: '',
                      mediaUrl: yt.url || '',
                      youtubeId: yt.youtube_id,
                      mediaType: 'youtube',
                      videoPlaying: true,
                      videoMuted: false,
                      videoPositionSec: 0,
                      videoDurationSec: 0,
                      videoAutoplayMuted: false,
                      videoCommand: { seq: Date.now(), action: 'restart', timeSec: 0 },
                    })
                  }
                  className="px-3.5 py-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400 shrink-0"
                >
                  Proyectar en Vivo
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    setError('');
                    try {
                      await apiFetch(`/api/media/${yt.id}`, { method: 'DELETE' });
                      load();
                    } catch (err: any) {
                      setError(err?.message || 'No se pudo eliminar el video de YouTube.');
                    }
                  }}
                  title="Eliminar video de YouTube"
                  className="p-2 rounded-lg border border-[#1E2942] text-slate-400 hover:text-red-300"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
