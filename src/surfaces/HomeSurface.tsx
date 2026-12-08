import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  LogOut,
  Plus,
  Search,
  User,
  X,
} from 'lucide-react';
import homeBackdrop from '../assets/images/home_deep_blue_backdrop_1796087717424.jpg';
import cdcLogoTransparent from '../assets/images/cdc_logo_transparent.png';
import { useAppTheme } from '../context/ThemeContext';
import { apiFetch, loadOfflineSnapshot, saveOfflineSnapshot } from '../services/api';
import { getSurfaceHref } from '../utils/surfaceRoute';
import type { UserSessionInfo } from '../../shared/types';
import { formatTime12h } from '../../shared/timeFormat';

interface HomeSurfaceProps {
  user: UserSessionInfo;
  churchName: string;
  onSelectEvent: (eventId: string) => void;
  onOpenConsole: () => void;
  onLogout: () => void;
}

const WEEKDAYS_ES = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const MONTHS_ES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

function formatEventSchedule(dateStr?: string, timeStr?: string): string {
  const time12 = timeStr ? formatTime12h(timeStr) : '';
  if (!dateStr) return time12 || 'Sin fecha';
  const parts = dateStr.split('-').map((n) => Number(n));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return `${dateStr}${time12 ? ` · ${time12}` : ''}`;
  }
  const [year, month, day] = parts;
  const dt = new Date(year, month - 1, day);
  if (Number.isNaN(dt.getTime())) {
    return `${dateStr}${time12 ? ` · ${time12}` : ''}`;
  }
  const weekday = WEEKDAYS_ES[dt.getDay()] || '';
  const monthLabel = MONTHS_ES[dt.getMonth()] || '';
  return `${weekday} ${day} ${monthLabel}${time12 ? ` · ${time12}` : ''}`;
}

function toEventTimestamp(ev: any): number {
  if (!ev?.event_date) return Number.NaN;
  const timePart = (ev.event_time || '00:00').slice(0, 5);
  const parsed = new Date(`${ev.event_date}T${timePart}:00`).getTime();
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

function sortHomeEvents(list: any[]): any[] {
  const nowMs = Date.now();
  const activeGraceMs = 90 * 60 * 1000;
  const rank = (ev: any) => {
    if (ev.status === 'archived') return 5;
    const ms = toEventTimestamp(ev);
    if (ev.status === 'live') return 0;
    if (ev.status === 'approved' && (!Number.isFinite(ms) || ms >= nowMs - activeGraceMs)) return 1;
    if (!Number.isFinite(ms) || ms >= nowMs - activeGraceMs) return 2;
    if (ev.status === 'approved') return 3;
    return 4;
  };
  return [...list]
    .filter((ev) => ev && ev.status !== 'archived')
    .sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return ra - rb;
      const ma = toEventTimestamp(a);
      const mb = toEventTimestamp(b);
      if (!Number.isFinite(ma) || !Number.isFinite(mb)) return 0;
      return ra <= 2 ? ma - mb : mb - ma;
    });
}

export const HomeSurface: React.FC<HomeSurfaceProps> = ({
  user,
  churchName,
  onSelectEvent,
  onOpenConsole,
  onLogout,
}) => {
  const { setThemeSuspended } = useAppTheme();
  const [events, setEvents] = useState<any[]>([]);
  const [ministries, setMinistries] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [highlightedEventId, setHighlightedEventId] = useState<string | null>(null);
  const projectionAnchorRef = useRef<HTMLAnchorElement | null>(null);

  // New Event Modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');
  const [newEventForm, setNewEventForm] = useState(() => ({
    name: '',
    event_date: new Date().toISOString().slice(0, 10),
    event_time: '10:00',
    ministry_id: '',
    notes: '',
  }));

  // Keep the Start Screen strictly in the Original theme regardless of global selection
  useEffect(() => {
    setThemeSuspended(true);
    return () => setThemeSuspended(false);
  }, [setThemeSuspended]);

  const isAdmin = user.roles.some((r) => r.slug === 'admin_total');
  const canViewEvents = isAdmin || (user.permissions.events || []).includes('view');
  const canCreateEvents = isAdmin || (user.permissions.events || []).includes('create');

  const loadEvents = async () => {
    if (!canViewEvents) {
      setLoading(false);
      return;
    }
    setLoadError('');
    try {
      const [evs, mins] = await Promise.all([
        apiFetch('/api/events'),
        apiFetch('/api/ministries').catch(() => []),
      ]);
      const evList = Array.isArray(evs) ? evs : [];
      setEvents(evList);
      setMinistries(Array.isArray(mins) ? mins : []);
      saveOfflineSnapshot('events', evList);
    } catch (err: any) {
      const cached = await loadOfflineSnapshot<any[]>('events');
      if (Array.isArray(cached) && cached.length > 0) {
        setEvents(cached);
      } else {
        setLoadError(err?.message || 'No se pudieron cargar los eventos.');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEvents();
  }, []);

  const orderedEvents = useMemo(() => {
    const sorted = sortHomeEvents(events);
    if (!searchQuery.trim()) return sorted;
    const q = searchQuery.trim().toLowerCase();
    return sorted.filter(
      (ev) =>
        String(ev.name || '').toLowerCase().includes(q) ||
        String(ev.ministry_name || '').toLowerCase().includes(q) ||
        String(ev.event_date || '').toLowerCase().includes(q)
    );
  }, [events, searchQuery]);

  const submitCreateEvent = async (openImmediately: boolean) => {
    if (!newEventForm.name.trim()) {
      setCreateError('Escribe un nombre para el evento.');
      return;
    }
    if (openImmediately) {
      projectionAnchorRef.current?.click();
    }
    setCreating(true);
    setCreateError('');
    try {
      const payload = {
        name: newEventForm.name.trim(),
        event_date: newEventForm.event_date,
        event_time: newEventForm.event_time || '10:00',
        ministry_id: newEventForm.ministry_id || null,
        notes: newEventForm.notes.trim(),
      };
      const res = await apiFetch<{ id: string }>('/api/events', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      await loadEvents();
      setNewEventForm({
        name: '',
        event_date: new Date().toISOString().slice(0, 10),
        event_time: '10:00',
        ministry_id: '',
        notes: '',
      });
      setShowCreateModal(false);
      if (openImmediately && res?.id) {
        onSelectEvent(res.id);
        return;
      }
      if (res?.id) {
        setHighlightedEventId(res.id);
      }
    } catch (err: any) {
      setCreateError(err?.message || 'No se pudo crear el evento.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="relative min-h-screen w-full flex flex-col justify-center items-center px-3 sm:px-5 py-4 sm:py-6 overflow-x-hidden bg-[#081635] text-[#F1F5FF]">
      <a
        ref={projectionAnchorRef}
        href={getSurfaceHref('projection')}
        target="cdc_projection_screen"
        rel="noopener noreferrer"
        className="hidden"
        aria-hidden="true"
        tabIndex={-1}
      >
        Proyección
      </a>
      {/* Fondo texturizado azul profundo */}
      <img
        src={homeBackdrop}
        alt=""
        aria-hidden="true"
        className="absolute inset-0 w-full h-full object-cover pointer-events-none select-none"
      />
      <div className="absolute inset-0 bg-[#081635]/55 pointer-events-none" />

      <main className="relative z-10 w-full max-w-3xl flex flex-col gap-5">
        {/* Cabecera: Logo, nombre del software y nombre del usuario */}
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-[#1A4F8B]">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={cdcLogoTransparent}
              alt={`Logo ${churchName}`}
              className="h-12 sm:h-14 w-auto shrink-0 object-contain select-none"
            />
            <div className="flex flex-col gap-0.5 min-w-0">
              <h1 className="font-display text-xl sm:text-3xl font-bold text-[#F1F5FF] tracking-tight truncate">
                CDC Media Center
              </h1>
              <p className="text-xs sm:text-sm text-[#A5C0E5] truncate">{churchName}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
            <div className="flex items-center gap-2.5 bg-[#02203C]/95 border border-[#1A4F8B] rounded-lg px-3 py-1.5">
              <div className="w-8 h-8 rounded-full bg-[#0F427E] text-[#F1F5FF] border border-[#3B82C4] flex items-center justify-center shrink-0">
                <User className="w-4 h-4 text-[#6BB2F8]" aria-hidden="true" />
              </div>
              <span className="text-sm font-semibold text-[#F1F5FF] whitespace-nowrap">
                {user.displayName}
              </span>
            </div>

            <button
              type="button"
              onClick={onLogout}
              title="Cerrar sesión"
              aria-label="Cerrar sesión"
              className="h-11 px-3 rounded-lg bg-[#02203C]/95 border border-[#1A4F8B] text-[#A5C0E5] hover:text-[#F1F5FF] hover:border-[#6BB2F8] hover:bg-[#052444] transition-colors flex items-center justify-center"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Sección Eventos + Agregar nuevo evento */}
        <section aria-labelledby="titulo-eventos" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <h2 id="titulo-eventos" className="font-display text-base font-semibold text-[#F1F5FF]">
              Eventos
            </h2>

            <div className="flex items-center gap-2.5 flex-wrap">
              {events.length > 5 && (
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#A5C0E5] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Buscar evento..."
                    aria-label="Buscar evento"
                    className="w-44 sm:w-52 rounded-lg border border-[#1A4F8B] bg-[#02203C]/95 pl-8 pr-3 py-2 text-xs text-[#F1F5FF] placeholder:text-[#A5C0E5]/70 focus:border-[#6BB2F8] focus:outline-none"
                  />
                </div>
              )}

              {canCreateEvents && (
                <button
                  type="button"
                  onClick={() => {
                    setCreateError('');
                    setShowCreateModal(true);
                  }}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#6BB2F8] hover:bg-[#7CC4FA] text-[#081635] px-4 py-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-4 h-4 stroke-[2.5]" />
                  Agregar nuevo evento
                </button>
              )}
            </div>
          </div>

          {loadError && (
            <div className="rounded-lg border border-[#FB7185]/40 bg-[#4C0519]/80 px-4 py-2.5 text-xs text-[#FFE4E6]">
              {loadError}
            </div>
          )}

          {highlightedEventId && (
            <div className="rounded-lg border border-[#6BB2F8]/50 bg-[#0F427E]/90 px-3.5 py-2 flex items-center justify-between gap-2.5 text-xs text-[#F1F5FF]">
              <span>Evento agregado. Selecciónalo para ir directo a Control en vivo y abrir proyección.</span>
              <a
                href={getSurfaceHref('projection')}
                target="cdc_projection_screen"
                rel="noopener noreferrer"
                onClick={() => onSelectEvent(highlightedEventId)}
                className="font-semibold text-[#6BB2F8] hover:underline whitespace-nowrap shrink-0"
              >
                Iniciar en vivo →
              </a>
            </div>
          )}

          {/* Lista de eventos */}
          <div className="bg-[#02203C]/95 border border-[#1A4F8B] rounded-xl p-2">
            {loading ? (
              <div className="flex flex-col gap-1.5" aria-label="Cargando eventos">
                {[0, 1, 2].map((idx) => (
                  <div
                    key={idx}
                    className="h-[58px] rounded-lg border border-[#1A4F8B]/60 bg-[#052444]/70 animate-pulse px-3.5 py-2.5 flex items-center justify-between"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-5 h-5 rounded bg-[#1A4F8B]/60" />
                      <div className="space-y-2">
                        <div className="h-3.5 w-48 rounded bg-[#1A4F8B]/70" />
                        <div className="h-2.5 w-32 rounded bg-[#1A4F8B]/50" />
                      </div>
                    </div>
                    <div className="w-5 h-5 rounded bg-[#1A4F8B]/50" />
                  </div>
                ))}
              </div>
            ) : orderedEvents.length === 0 ? (
              <div className="py-10 px-4 text-center space-y-4">
                <p className="text-sm text-[#A5C0E5]">
                  {searchQuery.trim()
                    ? 'No se encontraron eventos que coincidan con tu búsqueda.'
                    : 'No hay eventos registrados todavía.'}
                </p>
                <div className="flex items-center justify-center gap-3 flex-wrap">
                  {canCreateEvents && !searchQuery.trim() && (
                    <button
                      type="button"
                      onClick={() => {
                        setCreateError('');
                        setShowCreateModal(true);
                      }}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#6BB2F8] hover:bg-[#7CC4FA] text-[#081635] px-4 py-2 text-sm font-semibold transition-colors"
                    >
                      <Plus className="w-4 h-4" />
                      Agregar nuevo evento
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onOpenConsole}
                    className="inline-flex items-center gap-2 rounded-lg border border-[#1A4F8B] bg-[#052444] hover:border-[#6BB2F8] px-4 py-2 text-sm font-medium text-[#F1F5FF] transition-colors"
                  >
                    Entrar a la consola
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {orderedEvents.map((ev, index) => {
                  const isFeatured = highlightedEventId ? ev.id === highlightedEventId : index === 0;
                  const isLive = ev.status === 'live';
                  return (
                    <li key={ev.id}>
                      <a
                        href={getSurfaceHref('projection')}
                        target="cdc_projection_screen"
                        rel="noopener noreferrer"
                        onClick={() => onSelectEvent(ev.id)}
                        className={`w-full text-left rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors duration-100 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6BB2F8] cursor-pointer ${
                          isFeatured
                            ? 'bg-[#0F427E]/90 border border-[#6BB2F8]/50 hover:bg-[#0F427E] hover:border-[#6BB2F8]'
                            : 'bg-[#052444]/95 border border-[#1A4F8B] hover:bg-[#032C4F] hover:border-[#6BB2F8]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Calendar
                            className={`w-4 h-4 shrink-0 ${
                              isFeatured ? 'text-[#6BB2F8]' : 'text-[#A5C0E5]'
                            }`}
                            aria-hidden="true"
                          />
                          <div className="flex flex-col gap-0.5 min-w-0">
                            <span className="text-sm leading-5 font-semibold text-[#F1F5FF] truncate">
                              {ev.name}
                            </span>
                            <span className="font-mono text-xs text-[#A5C0E5] tabular-nums flex items-center gap-1.5 truncate">
                              {isLive && (
                                <span
                                  className="w-2 h-2 rounded-full bg-[#34D399] shrink-0"
                                  title="Evento en vivo"
                                />
                              )}
                              <span>{formatEventSchedule(ev.event_date, ev.event_time)}</span>
                              {ev.ministry_name && (
                                <span className="text-[#A5C0E5]/80 truncate">· {ev.ministry_name}</span>
                              )}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="hidden sm:inline text-[11px] font-medium text-[#A5C0E5]">
                            Iniciar y proyectar
                          </span>
                          <ArrowRight
                            className={`w-4 h-4 shrink-0 ${
                              isFeatured ? 'text-[#6BB2F8]' : 'text-[#A5C0E5]'
                            }`}
                            aria-hidden="true"
                          />
                        </div>
                      </a>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="flex items-center justify-end">
            <button
              type="button"
              onClick={onOpenConsole}
              className="text-xs font-medium text-[#A5C0E5] hover:text-[#F1F5FF] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              Abrir consola general
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </section>
      </main>

      {/* Modal: Agregar nuevo evento */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 bg-[#040B1C]/80 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-nuevo-evento-titulo"
        >
          <div className="w-full max-w-md rounded-xl border border-[#1A4F8B] bg-[#02203C] p-4 space-y-3.5 shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-[#1A4F8B] pb-3">
              <div>
                <h3
                  id="modal-nuevo-evento-titulo"
                  className="font-display text-lg font-semibold text-[#F1F5FF]"
                >
                  Agregar nuevo evento
                </h3>
                <p className="text-xs text-[#A5C0E5]">
                  Programa un culto, ensayo o reunión especial
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1.5 rounded-lg text-[#A5C0E5] hover:text-[#F1F5FF] hover:bg-[#052444]"
                aria-label="Cerrar modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {createError && (
              <div className="rounded-lg border border-[#FB7185]/40 bg-[#4C0519]/80 px-3.5 py-2 text-xs text-[#FFE4E6]">
                {createError}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitCreateEvent(false);
              }}
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#A5C0E5]">
                  Nombre del evento
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={newEventForm.name}
                  onChange={(e) => setNewEventForm((prev) => ({ ...prev, name: e.target.value }))}
                  placeholder="Ej. Culto Dominical — Mañana"
                  className="w-full rounded-lg border border-[#1A4F8B] bg-[#052444] px-3.5 py-2.5 text-sm text-[#F1F5FF] placeholder:text-[#A5C0E5]/50 focus:border-[#6BB2F8] focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#A5C0E5]">Fecha</label>
                  <input
                    type="date"
                    required
                    value={newEventForm.event_date}
                    onChange={(e) =>
                      setNewEventForm((prev) => ({ ...prev, event_date: e.target.value }))
                    }
                    className="w-full rounded-lg border border-[#1A4F8B] bg-[#052444] px-3 py-2.5 text-sm text-[#F1F5FF] font-mono tabular-nums focus:border-[#6BB2F8] focus:outline-none"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#A5C0E5]">Hora</label>
                  <input
                    type="time"
                    required
                    value={newEventForm.event_time}
                    onChange={(e) =>
                      setNewEventForm((prev) => ({ ...prev, event_time: e.target.value }))
                    }
                    className="w-full rounded-lg border border-[#1A4F8B] bg-[#052444] px-3 py-2.5 text-sm text-[#F1F5FF] font-mono tabular-nums focus:border-[#6BB2F8] focus:outline-none"
                  />
                </div>
              </div>

              {ministries.length > 0 && (
                <div className="space-y-1.5">
                  <label className="block text-xs font-medium text-[#A5C0E5]">
                    Ministerio (opcional)
                  </label>
                  <select
                    value={newEventForm.ministry_id}
                    onChange={(e) =>
                      setNewEventForm((prev) => ({ ...prev, ministry_id: e.target.value }))
                    }
                    className="w-full rounded-lg border border-[#1A4F8B] bg-[#052444] px-3 py-2.5 text-sm text-[#F1F5FF] focus:border-[#6BB2F8] focus:outline-none"
                  >
                    <option value="">General / Toda la iglesia</option>
                    {ministries.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-[#A5C0E5]">
                  Notas (opcional)
                </label>
                <textarea
                  rows={2}
                  value={newEventForm.notes}
                  onChange={(e) => setNewEventForm((prev) => ({ ...prev, notes: e.target.value }))}
                  placeholder="Indicaciones para proyección, sonido o tarima..."
                  className="w-full rounded-lg border border-[#1A4F8B] bg-[#052444] px-3.5 py-2 text-sm text-[#F1F5FF] placeholder:text-[#A5C0E5]/50 focus:border-[#6BB2F8] focus:outline-none resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#1A4F8B]">
                <button
                  type="button"
                  disabled={creating}
                  onClick={() => setShowCreateModal(false)}
                  className="rounded-lg border border-[#1A4F8B] bg-[#052444] hover:border-[#6BB2F8] px-3.5 py-2 text-xs font-medium text-[#F1F5FF] disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="rounded-lg border border-[#3B82C4] bg-[#0F427E] hover:bg-[#16539B] px-3.5 py-2 text-xs font-semibold text-[#F1F5FF] disabled:opacity-50 whitespace-nowrap"
                >
                  {creating ? 'Guardando...' : 'Guardar en lista'}
                </button>
                <button
                  type="button"
                  disabled={creating}
                  onClick={() => submitCreateEvent(true)}
                  className="rounded-lg bg-[#6BB2F8] hover:bg-[#7CC4FA] px-4 py-2 text-xs font-semibold text-[#081635] disabled:opacity-50 whitespace-nowrap"
                >
                  {creating ? 'Creando...' : 'Crear y abrir'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
