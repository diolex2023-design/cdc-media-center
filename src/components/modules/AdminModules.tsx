import React, { useEffect, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Calendar,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  Download,
  History,
  Palette,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings as SettingsIcon,
  Shield,
  Trash2,
  Tv,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { useAppTheme } from '../../context/ThemeContext';
import { apiFetch, isCloudModeEnabled, loadOfflineSnapshot, saveOfflineSnapshot } from '../../services/api';
import { getSurfaceHref } from '../../utils/surfaceRoute';
import { EventResourcePicker } from '../EventResourcePicker';
import { OfflineBackupPanel } from './OfflineBackupPanel';
import {
  AUDIT_ACTION_LABELS_ES,
  ENTITY_TYPE_LABELS_ES,
  EVENT_STATUS_LABELS_ES,
  ITEM_TYPE_LABELS_ES,
  MODULE_LABELS_ES,
  PERMISSION_ACTION_LABELS_ES,
  SYNC_OP_LABELS_ES,
} from '../../../shared/types';
import { formatDateTime12h, formatTime12h } from '../../../shared/timeFormat';

// ---------------- EVENTS & SERVICES MODULE ----------------
export const EventsModule: React.FC<{ onOperateEvent: (eventId?: string) => void }> = ({ onOperateEvent }) => {
  const [events, setEvents] = useState<any[]>([]);
  const [ministries, setMinistries] = useState<any[]>([]);
  const [songs, setSongs] = useState<any[]>([]);
  const [presentations, setPresentations] = useState<any[]>([]);
  const [media, setMedia] = useState<any[]>([]);
  const [bibles, setBibles] = useState<{ versions: any[]; books: any[]; verses: any[] }>({
    versions: [],
    books: [],
    verses: [],
  });
  const [selectedId, setSelectedId] = useState('');
  const [confirmDeleteEvent, setConfirmDeleteEvent] = useState<{ id: string; name: string } | null>(null);
  const [deletingEvent, setDeletingEvent] = useState(false);
  const [eventError, setEventError] = useState('');
  const [editingItemIdx, setEditingItemIdx] = useState<number | null>(null);
  const [aliasDraft, setAliasDraft] = useState('');
  const [savingAlias, setSavingAlias] = useState(false);
  const [newForm, setNewForm] = useState({ name: '', event_date: new Date().toISOString().slice(0, 10), event_time: '10:00', ministry_id: '' });

  const load = async (preferredId?: string) => {
    try {
      const [evs, mins, sgs, prs, mds, bib] = await Promise.all([
        apiFetch('/api/events'),
        apiFetch('/api/ministries'),
        apiFetch('/api/songs'),
        apiFetch('/api/presentations'),
        apiFetch('/api/media').catch(() => []),
        apiFetch('/api/bibles').catch(() => ({ versions: [], books: [], verses: [] })),
      ]);
      setEvents(evs);
      setMinistries(mins);
      setSongs(sgs);
      setPresentations(prs);
      setMedia(mds || []);
      setBibles(bib || { versions: [], books: [], verses: [] });
      saveOfflineSnapshot('events', evs);
      const targetId = preferredId ?? selectedId;
      if (evs.length === 0) {
        setSelectedId('');
      } else if (!evs.some((ev: any) => ev.id === targetId)) {
        setSelectedId(evs[0].id);
      } else if (preferredId) {
        setSelectedId(preferredId);
      }
    } catch {
      const cached = await loadOfflineSnapshot('events');
      if (cached) setEvents(cached);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const selected = events.find((e) => e.id === selectedId);

  const createEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newForm.name.trim()) return;
    setEventError('');
    try {
      const res = await apiFetch('/api/events', { method: 'POST', body: JSON.stringify(newForm) });
      setNewForm({ ...newForm, name: '' });
      setSelectedId(res.id);
      await load(res.id);
    } catch (err: any) {
      setEventError(err?.message || 'No se pudo crear el evento.');
    }
  };

  const handleDeleteEvent = async (ev: { id: string; name: string }) => {
    setDeletingEvent(true);
    setEventError('');
    try {
      await apiFetch(`/api/events/${ev.id}`, { method: 'DELETE' });
      const remaining = events.filter((item) => item.id !== ev.id);
      const nextId = selectedId === ev.id ? remaining[0]?.id || '' : selectedId;
      setConfirmDeleteEvent(null);
      await load(nextId);
    } catch (err: any) {
      setEventError(err?.message || 'No se pudo quitar el evento.');
    } finally {
      setDeletingEvent(false);
    }
  };

  const addItemToEvent = async (
    itemType: string,
    refId: string,
    title: string,
    subtitle: string,
    payload: Record<string, unknown> = {}
  ) => {
    if (!selected) return;
    setEventError('');
    const nextItems = [
      ...(selected.items || []),
      { item_type: itemType, reference_id: refId, title, subtitle, payload, duration_sec: 240 },
    ];
    try {
      await apiFetch(`/api/events/${selected.id}`, {
        method: 'PUT',
        body: JSON.stringify({ ...selected, items: nextItems }),
      });
      await load(selected.id);
    } catch (err: any) {
      setEventError(err?.message || 'No se pudo agregar el recurso al evento.');
    }
  };

  const removeItemFromEvent = async (idx: number) => {
    if (!selected) return;
    setEventError('');
    const nextItems = (selected.items || []).filter((_: any, i: number) => i !== idx);
    try {
      await apiFetch(`/api/events/${selected.id}`, {
        method: 'PUT',
        body: JSON.stringify({ ...selected, items: nextItems }),
      });
      await load(selected.id);
    } catch (err: any) {
      setEventError(err?.message || 'No se pudo quitar el recurso del evento.');
    }
  };

  const moveItem = async (idx: number, direction: -1 | 1) => {
    if (!selected) return;
    const items = [...(selected.items || [])];
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= items.length) return;
    [items[idx], items[targetIdx]] = [items[targetIdx], items[idx]];
    setEventError('');
    setEvents((prev) => prev.map((ev) => (ev.id === selected.id ? { ...ev, items } : ev)));
    try {
      const itemIds = items.map((it: any) => it.id).filter(Boolean);
      if (itemIds.length === items.length) {
        await apiFetch(`/api/events/${selected.id}/items/reorder`, {
          method: 'PATCH',
          body: JSON.stringify({ itemIds }),
        });
      } else {
        await apiFetch(`/api/events/${selected.id}`, {
          method: 'PUT',
          body: JSON.stringify({ ...selected, items }),
        });
      }
      await load(selected.id);
    } catch (err: any) {
      setEventError(err?.message || 'No se pudo cambiar el orden de los recursos.');
      await load(selected.id);
    }
  };

  const getItemOriginalTitle = (it: any): string => {
    try {
      const parsed = typeof it?.payload_json === 'string' ? JSON.parse(it.payload_json || '{}') : it?.payload || {};
      return typeof parsed?.original_title === 'string' ? parsed.original_title : '';
    } catch {
      return '';
    }
  };

  const saveItemAlias = async (idx: number, nextTitleRaw: string) => {
    if (!selected) return;
    const nextTitle = nextTitleRaw.trim();
    if (!nextTitle) return;
    const items = [...(selected.items || [])];
    const target = items[idx];
    if (!target) return;

    let payload: Record<string, unknown> = {};
    try {
      payload = typeof target.payload_json === 'string' ? JSON.parse(target.payload_json || '{}') : { ...(target.payload || {}) };
    } catch {
      payload = {};
    }
    if (!payload.original_title) {
      payload.original_title = target.title;
    }

    items[idx] = {
      ...target,
      title: nextTitle,
      payload_json: JSON.stringify(payload),
    };

    setSavingAlias(true);
    setEventError('');
    try {
      await apiFetch(`/api/events/${selected.id}`, {
        method: 'PUT',
        body: JSON.stringify({ ...selected, items }),
      });
      setEditingItemIdx(null);
      setAliasDraft('');
      await load(selected.id);
    } catch (err: any) {
      setEventError(err?.message || 'No se pudo guardar el alias del ítem.');
    } finally {
      setSavingAlias(false);
    }
  };

  const restoreItemOriginalTitle = async (idx: number) => {
    if (!selected) return;
    const items = [...(selected.items || [])];
    const target = items[idx];
    const originalTitle = getItemOriginalTitle(target);
    if (!target || !originalTitle) return;
    items[idx] = { ...target, title: originalTitle };
    setSavingAlias(true);
    setEventError('');
    try {
      await apiFetch(`/api/events/${selected.id}`, {
        method: 'PUT',
        body: JSON.stringify({ ...selected, items }),
      });
      setEditingItemIdx(null);
      setAliasDraft('');
      await load(selected.id);
    } catch (err: any) {
      setEventError(err?.message || 'No se pudo restaurar el nombre original.');
    } finally {
      setSavingAlias(false);
    }
  };

  const changeStatus = async (status: 'approved' | 'live' | 'archived') => {
    if (!selected) return;
    setEventError('');
    try {
      await apiFetch(`/api/events/${selected.id}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      await load(selected.id);
      if (status === 'live') onOperateEvent(selected.id);
    } catch (err: any) {
      setEventError(err?.message || 'No se pudo cambiar el estado del evento.');
    }
  };

  return (
    <div className="space-y-3">
      {eventError && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs text-red-200 flex items-center justify-between gap-2">
          <span>{eventError}</span>
          <button type="button" onClick={() => setEventError('')} className="text-red-300 hover:text-white">
            Cerrar
          </button>
        </div>
      )}

      {confirmDeleteEvent && (
        <div className="rounded-xl border border-red-500/50 bg-[#1B1218] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-200">
            ¿Seguro que deseas quitar el evento <strong className="text-white">«{confirmDeleteEvent.name}»</strong>? Esta acción eliminará su guion de programación.
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={deletingEvent}
              onClick={() => handleDeleteEvent(confirmDeleteEvent)}
              className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500 disabled:opacity-60"
            >
              {deletingEvent ? 'Quitando...' : 'Sí, quitar evento'}
            </button>
            <button
              type="button"
              disabled={deletingEvent}
              onClick={() => setConfirmDeleteEvent(null)}
              className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-1.5 text-xs text-slate-300 hover:text-white"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
      <div className="lg:col-span-4 rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-3">
        <div className="flex items-center gap-2">
          <Calendar className="w-4 h-4 text-cyan-400" />
          <h2 className="font-display text-base font-bold text-white">Eventos y Servicios</h2>
        </div>

        <form onSubmit={createEvent} className="space-y-2 border-b border-[#1E2942] pb-3">
          <input
            type="text"
            required
            value={newForm.name}
            onChange={(e) => setNewForm({ ...newForm, name: e.target.value })}
            placeholder="Nombre del servicio (ej. Culto Domingo)..."
            className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
          />
          <div className="grid grid-cols-2 gap-2">
            <input
              type="date"
              value={newForm.event_date}
              onChange={(e) => setNewForm({ ...newForm, event_date: e.target.value })}
              className="rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 text-xs text-white font-mono-tabular"
            />
            <input
              type="time"
              value={newForm.event_time}
              onChange={(e) => setNewForm({ ...newForm, event_time: e.target.value })}
              className="rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 text-xs text-white font-mono-tabular"
            />
          </div>
          <div className="flex gap-2">
            <select
              value={newForm.ministry_id}
              onChange={(e) => setNewForm({ ...newForm, ministry_id: e.target.value })}
              className="flex-1 rounded-lg border border-[#1E2942] bg-[#070B12] px-2.5 py-1.5 text-xs text-white"
            >
              <option value="">Ministerio general</option>
              {ministries.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <button type="submit" className="px-3 py-1.5 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400">
              Crear Evento
            </button>
          </div>
        </form>

        <div className="space-y-2 max-h-[420px] overflow-y-auto">
          {events.length === 0 && (
            <div className="rounded-lg border border-dashed border-[#1E2942] bg-[#070B12] p-4 text-center text-xs text-slate-400">
              No hay eventos creados aún. Crea uno nuevo arriba para programar un servicio.
            </div>
          )}
          {events.map((ev) => (
            <div
              key={ev.id}
              className={`w-full rounded-lg border px-3.5 py-2.5 flex items-center justify-between gap-2 ${
                selected?.id === ev.id
                  ? 'border-cyan-500 bg-cyan-500/15 text-white'
                  : 'border-[#1E2942] bg-[#070B12] text-slate-300'
              }`}
            >
              <button
                type="button"
                onClick={() => setSelectedId(ev.id)}
                className="min-w-0 flex-1 text-left"
              >
                <div className="text-sm font-semibold truncate">{ev.name}</div>
                <div className="text-xs text-slate-400 font-mono-tabular">
                  {ev.event_date} · {formatTime12h(ev.event_time)} · {EVENT_STATUS_LABELS_ES[ev.status] || ev.status}
                </div>
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteEvent({ id: ev.id, name: ev.name })}
                title="Quitar evento"
                aria-label={`Quitar evento ${ev.name}`}
                className="p-1.5 rounded-lg border border-transparent text-slate-400 hover:text-red-300 hover:border-red-500/30 hover:bg-red-500/10 shrink-0 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      </div>

      <div className="lg:col-span-8 rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-3.5">
        {selected ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#1E2942] pb-3">
              <div>
                <h3 className="font-display text-lg font-bold text-white">{selected.name}</h3>
                <p className="text-xs text-slate-400 font-mono-tabular">
                  {selected.event_date} · {formatTime12h(selected.event_time)} · Estado:{' '}
                  <strong className="text-cyan-300">
                    {EVENT_STATUS_LABELS_ES[selected.status] || selected.status}
                  </strong>
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <a
                  href={getSurfaceHref('projection')}
                  target="cdc_projection_screen"
                  rel="noopener noreferrer"
                  onClick={() => onOperateEvent(selected.id)}
                  className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
                >
                  <Tv className="w-3.5 h-3.5" />
                  Abrir en Proyección
                </a>
                <button
                  onClick={async () => {
                    setEventError('');
                    try {
                      const res = await apiFetch(`/api/events/${selected.id}/duplicate`, { method: 'POST' });
                      setSelectedId(res.id);
                      await load(res.id);
                    } catch (err: any) {
                      setEventError(err?.message || 'No se pudo duplicar el evento.');
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#1E2942] bg-[#151D2E] px-2.5 py-1.5 text-xs text-slate-200"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Duplicar
                </button>
                <button
                  onClick={() => changeStatus('approved')}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-xs text-emerald-300"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Aprobar
                </button>
                <a
                  href={getSurfaceHref('projection')}
                  target="cdc_projection_screen"
                  rel="noopener noreferrer"
                  onClick={() => {
                    void changeStatus('live');
                    onOperateEvent(selected.id);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
                >
                  <Play className="w-3.5 h-3.5" />
                  Ejecutar en Vivo
                </a>
                <button
                  onClick={() => changeStatus('archived')}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#1E2942] px-2.5 py-1.5 text-xs text-slate-400 hover:text-white"
                >
                  <Archive className="w-3.5 h-3.5" />
                  Archivar
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteEvent({ id: selected.id, name: selected.name })}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-500/40 bg-red-500/10 px-2.5 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/20"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Quitar
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-slate-300">Orden del Servicio ({selected.items?.length || 0})</h4>
                <div className="space-y-1.5 max-h-96 overflow-y-auto">
                  {(selected.items || []).length === 0 && (
                    <div className="rounded-lg border border-dashed border-[#1E2942] bg-[#070B12] p-4 text-xs text-slate-400">
                      Este evento aún no tiene recursos asignados. Selecciona canciones, versículos, presentaciones o multimedia en la columna derecha para armar tu guion de proyección.
                    </div>
                  )}
                  {(selected.items || []).map((it: any, idx: number) => {
                    const isEditingAlias = editingItemIdx === idx;
                    const originalTitle = getItemOriginalTitle(it);
                    const hasCustomAlias = Boolean(originalTitle && originalTitle !== it.title);

                    return (
                      <div key={it.id || idx} className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-semibold text-white truncate">
                              {idx + 1}. {it.title}
                            </div>
                            <div className="text-[11px] text-slate-400 truncate">
                              {ITEM_TYPE_LABELS_ES[it.item_type] || it.item_type}
                              {it.subtitle ? ` · ${it.subtitle}` : ''}
                            </div>
                            {hasCustomAlias && (
                              <div className="text-[10px] text-slate-500 truncate">
                                Archivo original: {originalTitle}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                if (isEditingAlias) {
                                  setEditingItemIdx(null);
                                  setAliasDraft('');
                                } else {
                                  setEditingItemIdx(idx);
                                  setAliasDraft(it.title || '');
                                }
                              }}
                              title="Editar nombre visible (alias)"
                              className={`p-1 rounded transition-colors ${
                                isEditingAlias ? 'text-cyan-300 bg-cyan-500/15' : 'text-slate-400 hover:text-cyan-300'
                              }`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => moveItem(idx, -1)}
                              disabled={idx === 0}
                              title="Subir"
                              className="p-1 text-slate-400 hover:text-white disabled:opacity-30"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => moveItem(idx, 1)}
                              disabled={idx === (selected.items?.length || 1) - 1}
                              title="Bajar"
                              className="p-1 text-slate-400 hover:text-white disabled:opacity-30"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => removeItemFromEvent(idx)}
                              title="Quitar del guion"
                              className="p-1 text-slate-400 hover:text-red-300"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {isEditingAlias && (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              saveItemAlias(idx, aliasDraft);
                            }}
                            className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-[#1E2942]"
                          >
                            <input
                              type="text"
                              autoFocus
                              required
                              maxLength={250}
                              value={aliasDraft}
                              onChange={(e) => setAliasDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  setEditingItemIdx(null);
                                  setAliasDraft('');
                                }
                              }}
                              placeholder="Nombre visible en el guion..."
                              className="flex-1 min-w-[160px] rounded-md border border-[#1E2942] bg-[#0E1420] px-2.5 py-1 text-xs text-white focus:border-cyan-500 focus:outline-none"
                            />
                            <button
                              type="submit"
                              disabled={savingAlias || !aliasDraft.trim()}
                              className="inline-flex items-center gap-1 rounded-md bg-cyan-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-50"
                            >
                              <Check className="w-3 h-3" />
                              Guardar
                            </button>
                            {hasCustomAlias && (
                              <button
                                type="button"
                                disabled={savingAlias}
                                onClick={() => restoreItemOriginalTitle(idx)}
                                title={`Restaurar: ${originalTitle}`}
                                className="inline-flex items-center gap-1 rounded-md border border-[#1E2942] bg-[#0E1420] px-2 py-1 text-[11px] text-slate-300 hover:text-white"
                              >
                                <RotateCcw className="w-3 h-3" />
                                Original
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={savingAlias}
                              onClick={() => {
                                setEditingItemIdx(null);
                                setAliasDraft('');
                              }}
                              className="p-1 rounded-md border border-[#1E2942] bg-[#0E1420] text-slate-400 hover:text-white"
                              title="Cancelar"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </form>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-3">
                <h4 className="text-xs font-semibold text-slate-300">Agregar o Crear Recursos al Guion</h4>
                <EventResourcePicker
                  songs={songs}
                  presentations={presentations}
                  media={media}
                  bibles={bibles}
                  onAddResource={addItemToEvent}
                  onRefreshLibrary={load}
                  accent="cyan"
                />
              </div>
            </div>
          </>
        ) : (
          <p className="text-sm text-slate-400">Selecciona o crea un evento en el panel izquierdo para comenzar a agregar recursos de proyección.</p>
        )}
      </div>
    </div>
    </div>
  );
};

// ---------------- MINISTRIES MODULE ----------------
export const MinistriesModule: React.FC = () => {
  const [ministries, setMinistries] = useState<any[]>([]);
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [ministryErr, setMinistryErr] = useState('');

  const load = () => {
    apiFetch('/api/ministries').then(setMinistries).catch(() => {});
  };

  useEffect(() => {
    load();
  }, []);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setMinistryErr('');
    try {
      await apiFetch('/api/ministries', { method: 'POST', body: JSON.stringify({ name, description: desc }) });
      setName('');
      setDesc('');
      load();
    } catch (err: any) {
      setMinistryErr(err?.message || 'No se pudo crear el ministerio.');
    }
  };

  return (
    <div className="space-y-3">
      {ministryErr && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2 text-xs text-red-200 flex items-center justify-between gap-2">
          <span>{ministryErr}</span>
          <button type="button" onClick={() => setMinistryErr('')} className="text-red-300 hover:text-white">
            Cerrar
          </button>
        </div>
      )}
      <form onSubmit={create} className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3 flex flex-wrap gap-2.5">
        <input
          type="text"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Nombre del ministerio..."
          className="flex-1 min-w-[200px] rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-1.5 text-xs text-white"
        />
        <input
          type="text"
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
          placeholder="Descripción..."
          className="flex-1 min-w-[220px] rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-1.5 text-xs text-white"
        />
        <button type="submit" className="px-3.5 py-1.5 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold">
          Crear Ministerio
        </button>
      </form>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {ministries.map((m) => (
          <div key={m.id} className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-1.5">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-white">{m.name}</h3>
              <span className="text-xs text-cyan-300">{m.members?.length || 0} integrantes</span>
            </div>
            <p className="text-xs text-slate-400">{m.description}</p>
            <div className="pt-2 flex flex-wrap gap-2">
              {(m.members || []).map((mb: any) => (
                <span key={mb.id} className="text-xs text-slate-300 bg-[#070B12] border border-[#1E2942] rounded px-2 py-1">
                  {mb.display_name || mb.email} · {mb.member_role}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

// ---------------- USERS & RBAC ROLES MODULES ----------------
export const UsersModule: React.FC = () => {
  const [users, setUsers] = useState<any[]>([]);
  const [roles, setRoles] = useState<any[]>([]);
  const [ministries, setMinistries] = useState<any[]>([]);
  const [form, setForm] = useState({ email: '', displayName: '', password: '', roleId: '', ministryId: '' });
  const [err, setErr] = useState('');

  const load = async () => {
    try {
      const [uRes, rRes, mRes] = await Promise.all([
        apiFetch('/api/users'),
        apiFetch('/api/roles').catch(() => ({ roles: [] })),
        apiFetch('/api/ministries'),
      ]);
      setUsers(uRes);
      setRoles(rRes.roles || []);
      setMinistries(mRes);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    load();
  }, []);

  const createUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await apiFetch('/api/users', { method: 'POST', body: JSON.stringify(form) });
      setForm({ email: '', displayName: '', password: '', roleId: '', ministryId: '' });
      load();
    } catch (e: any) {
      setErr(e.message);
    }
  };

  const cloudMode = isCloudModeEnabled();

  return (
    <div className="space-y-3">
      {cloudMode ? (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3.5 space-y-1.5">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-emerald-400" />
            <h2 className="font-display text-base font-bold text-white">Equipo Multi-Navegador (Google + Firebase)</h2>
          </div>
          <p className="text-xs text-slate-300 leading-relaxed">
            Cada integrante puede abrir esta misma URL en cualquier navegador o dispositivo e iniciar sesión con su cuenta de Google. Aparecerá automáticamente en la lista de abajo con rol inicial <span className="font-semibold text-white">Colaborador</span> para que puedas asignarle su rol ministerial.
          </p>
          {err && <p className="text-xs text-red-300">{err}</p>}
        </div>
      ) : (
        <form onSubmit={createUser} className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-2.5">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-cyan-400" />
            <h2 className="font-display text-base font-bold text-white">Crear Cuenta de Miembro</h2>
          </div>
          {err && <p className="text-xs text-red-300">{err}</p>}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <input
              type="text"
              required
              value={form.displayName}
              onChange={(e) => setForm({ ...form, displayName: e.target.value })}
              placeholder="Nombre completo"
              className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
            />
            <input
              type="email"
              required
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              placeholder="correo@casadecampeones.org"
              className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
            />
            <input
              type="password"
              required
              minLength={6}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              placeholder="Contraseña (min 6)"
              className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
            />
            <select
              value={form.roleId}
              onChange={(e) => setForm({ ...form, roleId: e.target.value })}
              className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
            >
              <option value="">Seleccionar Rol...</option>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            <div className="flex gap-2">
              <select
                value={form.ministryId}
                onChange={(e) => setForm({ ...form, ministryId: e.target.value })}
                className="flex-1 rounded-lg border border-[#1E2942] bg-[#070B12] px-2 py-2 text-xs text-white"
              >
                <option value="">Ministerio...</option>
                {ministries.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
              <button type="submit" className="px-4 py-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold">
                Crear
              </button>
            </div>
          </div>
        </form>
      )}

      <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#1E2942] text-slate-400">
            <tr>
              <th className="py-3 px-4 font-medium">Miembro</th>
              <th className="py-3 px-4 font-medium">Correo</th>
              <th className="py-3 px-4 font-medium">Rol Asignado</th>
              <th className="py-3 px-4 font-medium">Estado</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1E2942]">
            {users.map((u) => (
              <tr key={u.id}>
                <td className="py-3 px-4 font-semibold text-white">{u.display_name || u.email}</td>
                <td className="py-3 px-4 text-slate-300">{u.email}</td>
                <td className="py-3 px-4">
                  <select
                    value={u.roles?.[0]?.id || ''}
                    onChange={async (e) => {
                      setErr('');
                      try {
                        await apiFetch(`/api/users/${u.id}/role`, {
                          method: 'PUT',
                          body: JSON.stringify({ roleId: e.target.value }),
                        });
                        await load();
                      } catch (error: any) {
                        setErr(error?.message || 'No se pudo actualizar el rol del usuario.');
                      }
                    }}
                    className="rounded border border-[#1E2942] bg-[#070B12] px-2.5 py-1 text-xs text-cyan-200"
                  >
                    {roles.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="py-3 px-4 text-slate-300">
                  <div className="flex items-center gap-2">
                    <span className={u.is_active ? 'text-emerald-300' : 'text-amber-300'}>
                      {u.is_active ? 'Activo' : 'Suspendido'}
                    </span>
                    {cloudMode && (
                      <button
                        type="button"
                        onClick={async () => {
                          setErr('');
                          try {
                            await apiFetch(`/api/users/${u.id}/status`, {
                              method: 'PUT',
                              body: JSON.stringify({ isActive: !u.is_active }),
                            });
                            await load();
                          } catch (error: any) {
                            setErr(error?.message || 'No se pudo cambiar el estado del usuario.');
                          }
                        }}
                        className="rounded border border-[#1E2942] bg-[#070B12] px-2 py-0.5 text-[11px] text-slate-300 hover:border-cyan-500/40 hover:text-white"
                      >
                        {u.is_active ? 'Suspender' : 'Activar'}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export const RolesModule: React.FC = () => {
  const [data, setData] = useState<{ roles: any[]; permissions: any[]; rolePermissions: any[] }>({
    roles: [],
    permissions: [],
    rolePermissions: [],
  });
  const [selectedRoleId, setSelectedRoleId] = useState('');
  const [roleErr, setRoleErr] = useState('');

  const load = () => {
    apiFetch('/api/roles')
      .then((res) => {
        setData(res);
        if (res.roles?.[0] && !selectedRoleId) setSelectedRoleId(res.roles[0].id);
      })
      .catch(() => {});
  };

  useEffect(() => {
    load();
  }, []);

  const modules = Array.from(new Set(data.permissions.map((p) => p.module)));
  const actions = ['view', 'create', 'edit', 'delete', 'operate', 'approve'];

  const isGranted = (permId: string) =>
    data.rolePermissions.some((rp) => rp.role_id === selectedRoleId && rp.permission_id === permId);

  const toggle = async (permId: string, currentlyEnabled: boolean) => {
    setRoleErr('');
    try {
      await apiFetch(`/api/roles/${selectedRoleId}/toggle-permission`, {
        method: 'POST',
        body: JSON.stringify({ permissionId: permId, enabled: !currentlyEnabled }),
      });
      load();
    } catch (err: any) {
      setRoleErr(err?.message || 'No se pudo actualizar el permiso del rol.');
    }
  };

  return (
    <div className="space-y-3">
      {roleErr && (
        <div className="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2 text-xs text-red-200 flex items-center justify-between gap-2">
          <span>{roleErr}</span>
          <button type="button" onClick={() => setRoleErr('')} className="text-red-300 hover:text-white">
            Cerrar
          </button>
        </div>
      )}
      <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Shield className="w-5 h-5 text-cyan-400" />
          <div>
            <h2 className="font-display text-base font-bold text-white">Matriz de Roles y Privilegios (RBAC)</h2>
            <p className="text-xs text-slate-400">Permisos granulares validados en el servidor para cada módulo y acción.</p>
          </div>
        </div>
        <select
          value={selectedRoleId}
          onChange={(e) => setSelectedRoleId(e.target.value)}
          className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
        >
          {data.roles.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
      </div>

      <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#1E2942] text-slate-400">
            <tr>
              <th className="py-3 px-4 font-medium">Módulo</th>
              {actions.map((a) => (
                <th key={a} className="py-3 px-3 font-medium text-center">
                  {PERMISSION_ACTION_LABELS_ES[a] || a}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1E2942]">
            {modules.map((mod) => (
              <tr key={mod} className="hover:bg-[#151D2E]/40">
                <td className="py-2.5 px-4 font-semibold text-slate-100">
                  {MODULE_LABELS_ES[mod] || mod}
                </td>
                {actions.map((act) => {
                  const perm = data.permissions.find((p) => p.module === mod && p.action === act);
                  if (!perm) return <td key={act} />;
                  const granted = isGranted(perm.id);
                  return (
                    <td key={act} className="py-2.5 px-3 text-center">
                      <input
                        type="checkbox"
                        checked={granted}
                        onChange={() => toggle(perm.id, granted)}
                        className="accent-cyan-500 w-4 h-4 cursor-pointer"
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// ---------------- SYNC & BACKUP MODULE ----------------
export const SyncModule: React.FC = () => {
  const [queueData, setQueueData] = useState<{ queue: any[]; cloudSyncUrl: string }>({
    queue: [],
    cloudSyncUrl: '',
  });
  const [msg, setMsg] = useState<{ text: string; isError: boolean } | null>(null);

  const load = () => {
    apiFetch('/api/sync/queue').then(setQueueData).catch(() => {});
  };

  useEffect(() => {
    load();
  }, []);

  const runSync = async () => {
    setMsg(null);
    try {
      const res = await apiFetch('/api/sync/run', { method: 'POST' });
      setMsg({ text: `Sincronización completada: ${res.syncedCount} registros procesados.`, isError: false });
      load();
    } catch (e: any) {
      setMsg({ text: e?.message || 'Error al sincronizar.', isError: true });
    }
  };

  const downloadBackup = async () => {
    setMsg(null);
    try {
      const dump = await apiFetch('/api/backup/export');
      const blob = new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `cdc-media-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      setMsg({ text: e?.message || 'No se pudo exportar el respaldo.', isError: true });
    }
  };

  const restoreBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setMsg(null);
    try {
      const text = await file.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Error('El archivo seleccionado no es un JSON de respaldo válido.');
      }
      const res = await apiFetch('/api/backup/restore', { method: 'POST', body: JSON.stringify(parsed) });
      setMsg({ text: `Respaldo restaurado correctamente (${res.restored} registros).`, isError: false });
      load();
    } catch (err: any) {
      setMsg({ text: err?.message || 'No se pudo restaurar el respaldo.', isError: true });
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Cloud className="w-5 h-5 text-cyan-400" />
          <div>
            <h2 className="font-display text-base font-bold text-white">
              {isCloudModeEnabled() ? 'Sincronización en la Nube y Copias de Seguridad' : 'Sincronización Local y Copias de Seguridad'}
            </h2>
            <p className="text-xs text-slate-400">
              {isCloudModeEnabled()
                ? 'Firebase Cloud Firestore activo · Tus datos se comparten entre navegadores con respaldo JSON portable.'
                : 'SQLite local como fuente principal · Cola de cambios con control de versiones y respaldo JSON portable.'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={runSync}
            className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Sincronizar Cola
          </button>
          <button
            onClick={downloadBackup}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E2942] bg-[#151D2E] px-3.5 py-2 text-xs text-slate-200 hover:border-cyan-500/40"
          >
            <Download className="w-3.5 h-3.5" />
            Exportar Respaldo JSON
          </button>
          <label className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E2942] bg-[#151D2E] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-cyan-500/40 cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            Restaurar JSON
            <input type="file" accept="application/json" className="hidden" onChange={restoreBackup} />
          </label>
        </div>
      </div>

      {msg && (
        <div
          className={`rounded-lg border px-4 py-2.5 text-xs ${
            msg.isError
              ? 'border-red-500/40 bg-red-500/10 text-red-200'
              : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
          }`}
        >
          {msg.text}
        </div>
      )}

      <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] overflow-hidden">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#1E2942] text-slate-400">
            <tr>
              <th className="py-3 px-4 font-medium">Entidad</th>
              <th className="py-3 px-4 font-medium">Operación</th>
              <th className="py-3 px-4 font-medium">Versión</th>
              <th className="py-3 px-4 font-medium">Estado</th>
              <th className="py-3 px-4 font-medium text-right">Fecha</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1E2942]">
            {queueData.queue.map((q) => (
              <tr key={q.id}>
                <td className="py-2.5 px-4 font-medium text-white">
                  {ENTITY_TYPE_LABELS_ES[q.entity_type] || q.entity_type}
                </td>
                <td className="py-2.5 px-4 text-slate-300">
                  {SYNC_OP_LABELS_ES[q.operation] || q.operation}
                </td>
                <td className="py-2.5 px-4 font-mono-tabular text-slate-300">v{q.entity_version}</td>
                <td className="py-2.5 px-4">
                  <span className={q.status === 'pending' ? 'text-amber-300' : 'text-emerald-400'}>
                    {q.status === 'pending' ? 'Pendiente' : 'Sincronizado'}
                  </span>
                </td>
                <td className="py-2.5 px-4 text-right font-mono-tabular text-slate-400">
                  {formatDateTime12h(q.created_at)}
                </td>
              </tr>
            ))}
            {queueData.queue.length === 0 && (
              <tr>
                <td colSpan={5} className="py-8 text-center text-slate-400">
                  La cola de sincronización está al día.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// ---------------- SETTINGS & AUDIT MODULE ----------------
export const SettingsAuditModule: React.FC = () => {
  const { uiTheme, isMinimalist, isColorful, savingTheme, themeError, changeUiTheme } = useAppTheme();
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [audits, setAudits] = useState<any[]>([]);
  const [schemaReport, setSchemaReport] = useState<any | null>(null);
  const [savedMsg, setSavedMsg] = useState('');
  const [savedErr, setSavedErr] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [themeFeedback, setThemeFeedback] = useState('');

  const cloudMode = isCloudModeEnabled() || schemaReport?.mode === 'cloud';

  useEffect(() => {
    apiFetch('/api/settings')
      .then((rows) => {
        const map: Record<string, string> = {};
        if (Array.isArray(rows)) {
          rows.forEach((r: any) => {
            if (r?.key) map[r.key] = String(r.value ?? '');
          });
        }
        setSettings(map);
      })
      .catch((err: any) => {
        setSavedErr(err?.message || 'No se pudo cargar la configuración.');
      });
    apiFetch('/api/audit').then((rows) => setAudits(Array.isArray(rows) ? rows : [])).catch(() => {});
    apiFetch('/api/system/schema').then(setSchemaReport).catch(() => {});
  }, []);

  const handleSelectTheme = async (nextTheme: 'original' | 'minimalist' | 'colorful') => {
    setThemeFeedback('');
    setSettings((prev) => ({ ...prev, ui_theme: nextTheme }));
    const ok = await changeUiTheme(nextTheme);
    if (ok) {
      const targetLabel = cloudMode ? 'en la nube (Firebase)' : 'en SQLite';
      setThemeFeedback(
        nextTheme === 'minimalist'
          ? `Concepto Minimalista aplicado globalmente y guardado ${targetLabel}.`
          : nextTheme === 'colorful'
          ? `Concepto Colorida aplicado globalmente y guardado ${targetLabel}.`
          : `Apariencia Original CDC aplicada globalmente y guardada ${targetLabel}.`
      );
      apiFetch('/api/audit').then((rows) => setAudits(Array.isArray(rows) ? rows : [])).catch(() => {});
    }
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavedMsg('');
    setSavedErr('');
    if (settings.require_screen_token === 'true' && !String(settings.screen_access_token || '').trim()) {
      setSavedErr('Define una clave de acceso de pantallas antes de activar el bloqueo.');
      return;
    }
    setSavingSettings(true);
    try {
      const payload = { ...settings, ui_theme: uiTheme };
      await apiFetch('/api/settings', { method: 'PUT', body: JSON.stringify({ settings: payload }) });
      setSavedMsg(
        cloudMode
          ? 'Configuración guardada en la nube (Firebase) para todos los navegadores.'
          : 'Configuración cifrada y guardada en SQLite.'
      );
      apiFetch('/api/settings')
        .then((rows) => {
          const map: Record<string, string> = {};
          if (Array.isArray(rows)) {
            rows.forEach((r: any) => {
              if (r?.key) map[r.key] = String(r.value ?? '');
            });
          }
          setSettings(map);
        })
        .catch(() => {});
      apiFetch('/api/audit').then((rows) => setAudits(Array.isArray(rows) ? rows : [])).catch(() => {});
    } catch (err: any) {
      setSavedErr(err?.message || 'No se pudo guardar la configuración.');
    } finally {
      setSavingSettings(false);
    }
  };

  return (
    <div className="space-y-3.5">
      {/* Selector Global de Apariencia de la Interfaz */}
      <div className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Palette className="w-5 h-5 text-cyan-400 shrink-0" />
            <div>
              <h2 className="font-display text-base font-bold text-white">Apariencia de la Interfaz</h2>
              <p className="text-xs text-slate-400">
                Se aplica al instante en Login y toda la consola para todos los operadores (la Pantalla de Inicio conserva su diseño original).
              </p>
            </div>
          </div>
          {savingTheme && (
            <span className="text-xs text-slate-400 font-mono-tabular">Guardando preferencia...</span>
          )}
        </div>

        {(themeError || themeFeedback) && (
          <div
            className={`rounded-lg border px-3.5 py-2 text-xs ${
              themeError
                ? 'border-red-500/40 bg-red-500/10 text-red-200'
                : isMinimalist
                ? 'border-[#323A4A] bg-[#181C24] text-[#F4F6FA]'
                : isColorful
                ? 'border-[#10B981]/50 bg-[#093829] text-[#A7F3D0]'
                : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
            }`}
          >
            {themeError || themeFeedback}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          {/* Opción 1: Original */}
          <button
            type="button"
            disabled={savingTheme}
            onClick={() => handleSelectTheme('original')}
            className={`text-left rounded-xl border p-4 transition-colors cursor-pointer flex flex-col justify-between ${
              uiTheme === 'original'
                ? 'border-cyan-500 bg-cyan-500/10'
                : 'border-[#1E2942] bg-[#070B12] hover:border-[#323A4A]'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-white">Opción 1 · Original CDC</div>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  Tema clásico en azul profundo y pizarra con acentos cian y pantalla de inicio atmosférica.
                </p>
              </div>
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded border shrink-0 ${
                  uiTheme === 'original'
                    ? 'border-cyan-500 bg-cyan-500 text-slate-950'
                    : 'border-[#1E2942] text-slate-400'
                }`}
              >
                {uiTheme === 'original' ? 'Activo' : 'Seleccionar'}
              </span>
            </div>

            <div className="mt-4 rounded-lg border border-[#1E2942] bg-[#070B12] p-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded bg-[#0E1420] border border-[#1E2942]" />
                <span className="w-5 h-5 rounded bg-[#02203C] border border-[#1A4F8B]" />
                <span className="w-5 h-5 rounded bg-[#06B6D4]" />
                <span className="text-[11px] font-mono-tabular text-slate-300">#070B12 · #06B6D4</span>
              </div>
              <span className="h-2.5 w-8 rounded bg-[#06B6D4]" />
            </div>
          </button>

          {/* Opción 2: Concepto Minimalista */}
          <button
            type="button"
            disabled={savingTheme}
            onClick={() => handleSelectTheme('minimalist')}
            className={`text-left rounded-xl border p-4 transition-colors cursor-pointer flex flex-col justify-between ${
              uiTheme === 'minimalist'
                ? 'border-white bg-[#181C24]'
                : 'border-[#1E2942] bg-[#070B12] hover:border-[#323A4A]'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-white">Opción 2 · Concepto Minimalista</div>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  Monocromático en grafito oscuro (#090A0D), bordes nítidos de 1px, blanco puro y LEDs solo en vivo.
                </p>
              </div>
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded border shrink-0 ${
                  uiTheme === 'minimalist'
                    ? 'border-[#FFFFFF] bg-[#FFFFFF] text-[#090A0D]'
                    : 'border-[#1E2942] text-slate-400'
                }`}
              >
                {uiTheme === 'minimalist' ? 'Activo' : 'Seleccionar'}
              </span>
            </div>

            <div className="mt-4 rounded-lg border border-[#222733] bg-[#090A0D] p-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 rounded bg-[#0D0F13] border border-[#222733]" />
                <span className="w-5 h-5 rounded bg-[#181C24] border border-[#323A4A]" />
                <span className="w-5 h-5 rounded bg-[#FFFFFF]" />
                <span className="text-[11px] font-mono-tabular text-[#8B93A7]">#090A0D · #FFFFFF</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-[#22C55E]" title="LED En Vivo" />
                <span className="w-2 h-2 rounded-full bg-[#EF4444]" title="LED Pantalla Negra" />
              </div>
            </div>
          </button>

          {/* Opción 3: Concepto Colorida */}
          <button
            type="button"
            disabled={savingTheme}
            onClick={() => handleSelectTheme('colorful')}
            className={`text-left rounded-xl border p-4 transition-colors cursor-pointer flex flex-col justify-between ${
              uiTheme === 'colorful'
                ? 'border-[#06B6D4] bg-[#0C3547]'
                : 'border-[#1E2942] bg-[#070B12] hover:border-[#3B4D8C]'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-white">Opción 3 · Concepto Colorida</div>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  Base índigo nocturna (#080C1C) con módulos codificados en cian, violeta, esmeralda, ámbar y carmesí.
                </p>
              </div>
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded border shrink-0 ${
                  uiTheme === 'colorful'
                    ? 'border-[#06B6D4] bg-[#06B6D4] text-[#080C1C]'
                    : 'border-[#1E2942] text-slate-400'
                }`}
              >
                {uiTheme === 'colorful' ? 'Activo' : 'Seleccionar'}
              </span>
            </div>

            <div className="mt-4 rounded-lg border border-[#283566] bg-[#080C1C] p-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <span className="w-4 h-4 rounded bg-[#0D132B] border border-[#283566]" />
                <span className="w-4 h-4 rounded bg-[#06B6D4]" title="Proyección / Cian" />
                <span className="w-4 h-4 rounded bg-[#A78BFA]" title="OBS y Biblioteca / Violeta" />
                <span className="w-4 h-4 rounded bg-[#10B981]" title="Tarima y Al Aire / Esmeralda" />
                <span className="w-4 h-4 rounded bg-[#F59E0B]" title="Planificación / Ámbar" />
                <span className="w-4 h-4 rounded bg-[#F43F5E]" title="Pantalla Negra / Carmesí" />
              </div>
              <span className="text-[11px] font-mono-tabular text-[#9AA8D6]">#080C1C</span>
            </div>
          </button>
        </div>
      </div>

      {/* Centro de Respaldo y Modo Sin Conexión */}
      <OfflineBackupPanel />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
        <form onSubmit={saveSettings} className="lg:col-span-5 rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-3">
          <div className="flex items-center gap-2">
            <SettingsIcon className="w-5 h-5 text-cyan-400" />
            <h2 className="font-display text-base font-bold text-white">Configuración y Seguridad</h2>
          </div>

          {savedMsg && <p className="text-xs text-emerald-300">{savedMsg}</p>}
          {savedErr && <p className="text-xs text-red-300">{savedErr}</p>}

          <div className="space-y-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Nombre de la Iglesia</label>
              <input
                type="text"
                value={settings.church_name || ''}
                onChange={(e) => setSettings({ ...settings, church_name: e.target.value })}
                className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Proteger rutas /obs/lyrics y /stage con clave</label>
              <select
                value={settings.require_screen_token || 'false'}
                onChange={(e) => setSettings({ ...settings, require_screen_token: e.target.value })}
                className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
              >
                <option value="false">Acceso libre en red local (Recomendado para transmisión)</option>
                <option value="true">Exigir clave (?key=...) en pantallas</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Clave de acceso de pantallas (Cifrada AES-256)</label>
              <input
                type="password"
                value={settings.screen_access_token || ''}
                onChange={(e) => setSettings({ ...settings, screen_access_token: e.target.value })}
                placeholder="Nueva clave o mantener actual"
                className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Servidor Remoto en la Nube (Opcional)</label>
              <input
                type="url"
                value={settings.cloud_sync_url || ''}
                onChange={(e) => setSettings({ ...settings, cloud_sync_url: e.target.value })}
                placeholder="https://sync.casadecampeones.org/api/sync"
                className="w-full rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 text-xs text-white"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={savingSettings}
            className="w-full py-2 rounded-lg bg-cyan-500 text-slate-950 text-xs font-semibold hover:bg-cyan-400 disabled:opacity-60"
          >
            {savingSettings ? 'Guardando configuración...' : 'Guardar Configuración'}
          </button>
        </form>

        <div className="lg:col-span-7 rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 space-y-3">
          <div className="flex items-center gap-2">
            <History className="w-5 h-5 text-cyan-400" />
            <h2 className="font-display text-base font-bold text-white">Registro de Auditoría</h2>
          </div>

          <div className="max-h-96 overflow-y-auto divide-y divide-[#1E2942]">
            {audits.map((a) => (
              <div key={a.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                <div>
                  <span className="font-semibold text-cyan-300">
                    {AUDIT_ACTION_LABELS_ES[a.action] || a.action}
                  </span>{' '}
                  <span className="text-slate-400">
                    en {ENTITY_TYPE_LABELS_ES[a.entity_type] || a.entity_type}
                  </span>
                  <div className="text-[11px] text-slate-400">{a.user_email || 'Sistema'}</div>
                </div>
                <span className="font-mono-tabular text-slate-500 shrink-0">
                  {formatDateTime12h(a.created_at)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {schemaReport && (
        <details className="rounded-xl border border-[#1E2942] bg-[#0E1420] p-3.5 group">
          <summary className="list-none cursor-pointer flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-sm font-bold text-white">
                {cloudMode
                  ? `Diagnóstico de Base de Datos en la Nube (${schemaReport.verifiedEntities ?? 0}/${schemaReport.totalEntities ?? 0} colecciones)`
                  : `Diagnóstico de Base de Datos SQLite (${schemaReport.verifiedEntities ?? 0}/${schemaReport.totalEntities ?? 0} entidades)`}
              </h3>
              <p className="text-xs text-slate-400">
                Motor {schemaReport.engine || (cloudMode ? 'Firebase Cloud Firestore' : 'SQLite')} {schemaReport.sqliteVersion ? `v${schemaReport.sqliteVersion}` : ''} · Modo {String(schemaReport.journalMode || (cloudMode ? 'MULTI-NAVEGADOR' : 'LOCAL')).toUpperCase()} · {schemaReport.indexCount ?? 0} {cloudMode ? 'colecciones' : 'índices'}
              </p>
            </div>
            <span className={`text-xs font-semibold ${schemaReport.ok ? 'text-emerald-400' : 'text-amber-300'}`}>
              {schemaReport.ok ? 'Verificado · Ver detalle' : 'Requiere revisión · Ver detalle'}
            </span>
          </summary>

          <div className="mt-4 pt-4 border-t border-[#1E2942] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 max-h-72 overflow-y-auto pr-1">
            {(schemaReport.entities || []).map((ent: any) => (
              <div key={ent.table} className="rounded-lg border border-[#1E2942] bg-[#070B12] px-3 py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate">{ent.table}</div>
                  <div className="text-[11px] text-slate-400 truncate">{ent.domain}</div>
                </div>
                <div className="text-right font-mono-tabular shrink-0">
                  <div className="text-xs text-cyan-300">{ent.rowCount ?? 0} reg</div>
                  <div className="text-[10px] text-slate-500">{ent.columnCount ?? 0} {cloudMode ? 'campos' : 'col'}</div>
                </div>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
};
