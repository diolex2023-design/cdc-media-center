import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ListMusic,
  Pause,
  Play,
  Repeat,
  SkipBack,
  SkipForward,
  Speaker,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { DualAudioEngine, AudioOutputDeviceInfo } from '../audio/DualAudioEngine';
import { getOperatorHomeHref } from '../utils/surfaceRoute';
import { useAppTheme } from '../context/ThemeContext';
import { useMediaSocket } from '../hooks/useMediaSocket';
import { apiFetch } from '../services/api';

export const SecondaryAudioSurface: React.FC<{ embedded?: boolean }> = ({ embedded = false }) => {
  const { isMinimalist } = useAppTheme();
  const { liveState, connected, backendError, sendAudioCommand } = useMediaSocket('audio');
  const engineRef = useRef<DualAudioEngine | null>(null);
  const [vuLevel, setVuLevel] = useState(0);
  const [playlists, setPlaylists] = useState<any[]>([]);
  const [outputs, setOutputs] = useState<AudioOutputDeviceInfo[]>([
    { deviceId: 'default', label: 'Salida Principal del Sistema' },
  ]);

  const deck = liveState?.audio?.secondary;
  const deckRef = useRef(deck);
  const sendAudioCommandRef = useRef(sendAudioCommand);

  useEffect(() => {
    deckRef.current = deck;
  }, [deck]);

  useEffect(() => {
    sendAudioCommandRef.current = sendAudioCommand;
  }, [sendAudioCommand]);

  useEffect(() => {
    const engine = new DualAudioEngine((endedDeck) => {
      const currentDeck = deckRef.current;
      if (endedDeck === 'secondary' && currentDeck) {
        if (currentDeck.continuous && currentDeck.queue.length > 0) {
          const curIdx = currentDeck.queue.findIndex((t) => t.id === currentDeck.currentTrack?.id);
          const nextIdx = (curIdx + 1) % currentDeck.queue.length;
          sendAudioCommandRef.current('secondary', {
            currentTrack: currentDeck.queue[nextIdx],
            status: 'playing',
          });
        } else {
          sendAudioCommandRef.current('secondary', { status: 'stopped' });
        }
      }
    });
    engineRef.current = engine;
    engine.enumerateOutputs().then(setOutputs);

    const vuInterval = window.setInterval(() => {
      setVuLevel(engine.secondary.getLevelPercent());
    }, 100);

    return () => {
      window.clearInterval(vuInterval);
      engine.dispose();
    };
  }, []);

  useEffect(() => {
    if (deck && engineRef.current) {
      engineRef.current.secondary.syncWithState(deck);
    }
  }, [deck]);

  useEffect(() => {
    apiFetch('/api/audio/playlists')
      .then((res) => setPlaylists(res.playlists || []))
      .catch(() => {});
  }, []);

  if (!deck) {
    return (
      <div className="min-h-screen bg-[#0B0F17] flex items-center justify-center p-6 text-center">
        <div className="max-w-md space-y-3">
          <p className="text-slate-200 font-display text-lg font-semibold">
            {backendError ? 'Reproductor Secundario sin servidor conectado' : 'Cargando Reproductor Secundario...'}
          </p>
          {backendError && <p className="text-xs text-amber-300/90 leading-relaxed">{backendError}</p>}
          {!embedded && (
            <div>
              <a
                href={getOperatorHomeHref()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#263248] bg-[#121826] px-3.5 py-2 text-xs text-slate-200 hover:border-cyan-500/40"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Volver a la Consola
              </a>
            </div>
          )}
        </div>
      </div>
    );
  }

  const playNext = () => {
    if (!deck.queue.length) return;
    const idx = deck.queue.findIndex((t) => t.id === deck.currentTrack?.id);
    const next = deck.queue[(idx + 1) % deck.queue.length];
    sendAudioCommand('secondary', { currentTrack: next, status: 'playing' });
  };

  const playPrev = () => {
    if (!deck.queue.length) return;
    const idx = deck.queue.findIndex((t) => t.id === deck.currentTrack?.id);
    const prev = deck.queue[(idx - 1 + deck.queue.length) % deck.queue.length];
    sendAudioCommand('secondary', { currentTrack: prev, status: 'playing' });
  };

  return (
    <div className={embedded ? 'space-y-4' : 'min-h-screen bg-[#0B0F17] text-slate-100 p-6 max-w-4xl mx-auto space-y-6'}>
      {!embedded && (
        <header className="flex items-center justify-between border-b border-[#263248] pb-4">
          <div className="flex items-center gap-3">
            <a
              href={getOperatorHomeHref()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#263248] bg-[#121826] px-3 py-1.5 text-xs text-slate-200 hover:border-cyan-500/40"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Consola
            </a>
            <div>
              <h1 className="font-display text-xl font-bold text-slate-100">
                Reproductor Secundario Independiente
              </h1>
              <p className="text-xs text-slate-400">
                Música ambiental, bienvenida, oración y transición · No detiene el reproductor principal
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs text-slate-300">
            <span className={`h-2 w-2 rounded-full ${connected ? 'bg-emerald-400' : 'bg-red-500'}`} />
            {connected ? 'Conectado' : 'Sin conexión'}
          </div>
        </header>
      )}

      <div className="rounded-xl border border-[#263248] bg-[#121826] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs text-cyan-400 font-medium">
              {deck.playlistName || 'Lista Activa'} · {deck.status === 'playing' ? 'Reproduciendo' : deck.status === 'paused' ? 'En pausa' : 'Detenido'}
            </div>
            <div className="font-display text-2xl font-bold text-white mt-0.5">
              {deck.currentTrack?.title || 'Selecciona una pista o lista'}
            </div>
            <div className="text-xs text-slate-400">
              {deck.currentTrack?.artist || 'CDC Media Studio'}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={playPrev}
              className="p-2.5 rounded-lg border border-[#263248] bg-[#192233] text-slate-200 hover:border-cyan-500/40"
              title="Anterior"
            >
              <SkipBack className="w-4 h-4" />
            </button>
            <button
              onClick={() =>
                sendAudioCommand('secondary', {
                  status: deck.status === 'playing' ? 'paused' : 'playing',
                })
              }
              className="px-5 py-2.5 rounded-lg bg-cyan-500 text-slate-950 font-semibold hover:bg-cyan-400 inline-flex items-center gap-2"
            >
              {deck.status === 'playing' ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              {deck.status === 'playing' ? 'Pausar' : 'Reproducir'}
            </button>
            <button
              onClick={playNext}
              className="p-2.5 rounded-lg border border-[#263248] bg-[#192233] text-slate-200 hover:border-cyan-500/40"
              title="Siguiente"
            >
              <SkipForward className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* VU Level Meter & Volume */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Nivel de Salida (VU)</span>
              <span className="font-mono-tabular">{vuLevel}%</span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-[#0B0F17] overflow-hidden border border-[#263248]">
              <div
                className={`h-full transition-all duration-75 ${
                  isMinimalist
                    ? 'bg-[#F4F6FA]'
                    : 'bg-gradient-to-r from-cyan-500 via-emerald-400 to-amber-400'
                }`}
                style={{ width: `${deck.status === 'playing' && !deck.muted ? Math.max(8, vuLevel) : 0}%` }}
              />
            </div>
          </div>

          <div className="flex items-center gap-3">
            <button
              onClick={() => sendAudioCommand('secondary', { muted: !deck.muted })}
              className={`p-2 rounded-lg border ${
                deck.muted
                  ? 'border-red-500/50 bg-red-500/15 text-red-300'
                  : 'border-[#263248] bg-[#192233] text-slate-200'
              }`}
              title="Silenciar"
            >
              {deck.muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              value={deck.volume}
              onChange={(e) => sendAudioCommand('secondary', { volume: Number(e.target.value) })}
              className="flex-1 accent-cyan-400"
            />
            <span className="font-mono-tabular text-xs w-10 text-right text-slate-300">{deck.volume}%</span>
          </div>
        </div>

        {/* Controls: Loop, Continuous, Fade, Audio Output */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-[#263248]">
          <div className="flex items-center gap-2">
            <button
              onClick={() => sendAudioCommand('secondary', { loop: !deck.loop })}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border inline-flex items-center gap-1.5 ${
                deck.loop
                  ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                  : 'border-[#263248] bg-[#0B0F17] text-slate-400'
              }`}
            >
              <Repeat className="w-3.5 h-3.5" />
              Repetir
            </button>
            <button
              onClick={() => sendAudioCommand('secondary', { continuous: !deck.continuous })}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border inline-flex items-center gap-1.5 ${
                deck.continuous
                  ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                  : 'border-[#263248] bg-[#0B0F17] text-slate-400'
              }`}
            >
              <ListMusic className="w-3.5 h-3.5" />
              Continuo
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-300">
            <span className="whitespace-nowrap">Fundido (ms):</span>
            <select
              value={deck.fadeMs}
              onChange={(e) => sendAudioCommand('secondary', { fadeMs: Number(e.target.value) })}
              className="flex-1 rounded-lg border border-[#263248] bg-[#0B0F17] px-2.5 py-1.5 text-xs text-slate-200"
            >
              <option value={300}>300 ms (Rápido)</option>
              <option value={800}>800 ms (Suave)</option>
              <option value={1500}>1500 ms (Ambiental)</option>
              <option value={3000}>3000 ms (Lento)</option>
            </select>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-300">
            <Speaker className="w-4 h-4 text-cyan-400 shrink-0" />
            <select
              value={deck.outputDeviceId}
              onChange={(e) => {
                const chosen = outputs.find((o) => o.deviceId === e.target.value);
                sendAudioCommand('secondary', {
                  outputDeviceId: e.target.value,
                  outputDeviceLabel: chosen?.label || 'Salida Personalizada',
                });
              }}
              className="flex-1 rounded-lg border border-[#263248] bg-[#0B0F17] px-2.5 py-1.5 text-xs text-slate-200 truncate"
            >
              {outputs.map((o) => (
                <option key={o.deviceId} value={o.deviceId}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Playlists */}
      {playlists.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {playlists.map((pl) => (
            <div key={pl.id} className="rounded-xl border border-[#263248] bg-[#121826] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-100">{pl.name}</h3>
                  <p className="text-xs text-slate-400">{pl.category} · {pl.items?.length || 0} pistas</p>
                </div>
                <button
                  onClick={() =>
                    sendAudioCommand('secondary', {
                      playlistId: pl.id,
                      playlistName: pl.name,
                      queue: pl.items || [],
                      currentTrack: pl.items?.[0] || null,
                      status: 'playing',
                    })
                  }
                  className="px-3 py-1.5 rounded-lg bg-cyan-500/15 border border-cyan-500/40 text-xs font-medium text-cyan-200 hover:bg-cyan-500/25"
                >
                  Cargar y Reproducir
                </button>
              </div>
              <div className="space-y-1">
                {(pl.items || []).map((t: any) => (
                  <button
                    key={t.id}
                    onClick={() =>
                      sendAudioCommand('secondary', {
                        playlistId: pl.id,
                        playlistName: pl.name,
                        queue: pl.items || [],
                        currentTrack: t,
                        status: 'playing',
                      })
                    }
                    className={`w-full text-left px-3 py-2 rounded-lg text-xs flex items-center justify-between transition-colors ${
                      deck.currentTrack?.id === t.id
                        ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/30'
                        : 'bg-[#0B0F17] text-slate-300 hover:bg-[#192233]'
                    }`}
                  >
                    <span className="truncate">{t.title}</span>
                    <span className="text-slate-500 font-mono-tabular">{Math.floor(t.durationSec / 60)}:{String(t.durationSec % 60).padStart(2, '0')}</span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
