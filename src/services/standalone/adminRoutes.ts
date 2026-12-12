import { DEFAULT_OBS_STYLE } from '../../../shared/liveSanitizers';
import type { UiTheme } from '../../../shared/types';
import { ApiError } from '../api';
import {
  dispatchStandaloneLiveEvent,
  getStandaloneLiveState,
  persistAndBroadcastLiveState,
} from './live';
import {
  addAudit,
  buildUserSessionInfo,
  hashPasswordWeb,
  saveDb,
} from './storage';
import { nowIso, uuid, type StandaloneDbState, type StandaloneRouteContext } from './types';

export async function handleStandaloneAdminRoute<T>(
  ctx: StandaloneRouteContext
): Promise<{ handled: true; data: T } | { handled: false }> {
  const { db, method, pathname, user, jsonBody } = ctx;

  // ---- LIVE & DASHBOARD ----
  if (pathname === '/api/live/state') {
    return { handled: true, data: getStandaloneLiveState() as unknown as T };
  }

  if (pathname === '/api/dashboard') {
    const upcomingEvents = db.events
      .filter((e) => e.status !== 'archived')
      .map((e) => ({
        ...e,
        ministry_name: db.ministries.find((m) => m.id === e.ministry_id)?.name || null,
      }))
      .slice(0, 5);

    return {
      handled: true,
      data: {
        counts: {
          songs: db.songs.length,
          presentations: db.presentations.length,
          media: db.mediaAssets.length,
          events: db.events.length,
          ministries: db.ministries.length,
          users: db.users.length,
          pendingSync: db.syncQueue.filter((s) => s.status === 'pending').length,
        },
        upcomingEvents,
        recentAudits: db.auditLogs.slice(0, 6),
        liveState: getStandaloneLiveState(),
        churchName: db.settings.church_name?.value || 'Casa de Campeones',
      } as unknown as T,
    };
  }

  // ---- EVENTS ----
  if (pathname === '/api/events' && method === 'GET') {
    return {
      handled: true,
      data: db.events.map((ev) => ({
        ...ev,
        ministry_name: db.ministries.find((m) => m.id === ev.ministry_id)?.name || null,
      })) as unknown as T,
    };
  }

  if (pathname === '/api/events' && method === 'POST') {
    const id = uuid();
    const ts = nowIso();
    const rawItems = Array.isArray(jsonBody.items) ? (jsonBody.items as Array<Record<string, unknown>>) : [];
    const items = rawItems.map((it, idx) => ({
      id: uuid(),
      event_id: id,
      item_type: String(it.item_type || 'song'),
      reference_id: String(it.reference_id || ''),
      title: String(it.title || 'Elemento'),
      subtitle: String(it.subtitle || ''),
      payload_json: typeof it.payload_json === 'string' ? it.payload_json : JSON.stringify(it.payload || {}),
      sort_order: idx,
      duration_sec: Number(it.duration_sec) || 180,
    }));
    db.events.unshift({
      id,
      name: String(jsonBody.name || 'Nuevo Evento'),
      event_date: String(jsonBody.event_date || nowIso().slice(0, 10)),
      event_time: String(jsonBody.event_time || '10:00'),
      ministry_id: (jsonBody.ministry_id as string | null) || null,
      responsible_user_id: (jsonBody.responsible_user_id as string | null) || user.id,
      status: 'draft',
      notes: String(jsonBody.notes || ''),
      version: 1,
      created_at: ts,
      updated_at: ts,
      items,
      members: [],
    });
    addAudit(db, user, 'CREATE_EVENT', 'Events', id, { name: jsonBody.name });
    await saveDb(db);
    return { handled: true, data: { id } as unknown as T };
  }

  const evReorderMatch = pathname.match(/^\/api\/events\/([^/]+)\/items\/reorder$/);
  if (evReorderMatch && method === 'PATCH') {
    const ev = db.events.find((e) => e.id === evReorderMatch[1]);
    if (!ev) throw new ApiError('Evento no encontrado.', 404);
    const ids = Array.isArray(jsonBody.itemIds) ? (jsonBody.itemIds as string[]) : [];
    const byId = new Map(ev.items.map((it) => [it.id, it]));
    const reordered: typeof ev.items = [];
    for (const itemId of ids) {
      const found = byId.get(itemId);
      if (found) {
        reordered.push(found);
        byId.delete(itemId);
      }
    }
    for (const rem of byId.values()) reordered.push(rem);
    ev.items = reordered.map((it, idx) => ({ ...it, sort_order: idx }));
    ev.version += 1;
    ev.updated_at = nowIso();
    await saveDb(db);
    return { handled: true, data: { ok: true } as unknown as T };
  }

  const evDupMatch = pathname.match(/^\/api\/events\/([^/]+)\/duplicate$/);
  if (evDupMatch && method === 'POST') {
    const orig = db.events.find((e) => e.id === evDupMatch[1]);
    if (!orig) throw new ApiError('Evento no encontrado.', 404);
    const newId = uuid();
    const ts = nowIso();
    db.events.unshift({
      ...orig,
      id: newId,
      name: `${orig.name} (Copia)`,
      status: 'draft',
      version: 1,
      created_at: ts,
      updated_at: ts,
      items: orig.items.map((it) => ({ ...it, id: uuid(), event_id: newId })),
      members: orig.members.map((mb) => ({ ...mb, id: uuid(), event_id: newId })),
    });
    addAudit(db, user, 'DUPLICATE_EVENT', 'Events', newId, { sourceId: orig.id });
    await saveDb(db);
    return { handled: true, data: { id: newId } as unknown as T };
  }

  const evStatusMatch = pathname.match(/^\/api\/events\/([^/]+)\/status$/);
  if (evStatusMatch && method === 'POST') {
    const ev = db.events.find((e) => e.id === evStatusMatch[1]);
    if (!ev) throw new ApiError('Evento no encontrado.', 404);
    const nextStatus = jsonBody.status;
    if (nextStatus === 'draft' || nextStatus === 'approved' || nextStatus === 'live' || nextStatus === 'archived') {
      ev.status = nextStatus;
    }
    ev.version += 1;
    ev.updated_at = nowIso();
    if (ev.status === 'live') {
      await dispatchStandaloneLiveEvent('projection:set', {
        activeEventId: ev.id,
        activeEventName: ev.name,
        activeEventItemIndex: 0,
      });
    }
    await saveDb(db);
    return { handled: true, data: { ok: true } as unknown as T };
  }

  if (pathname.startsWith('/api/events/') && method === 'PUT') {
    const id = pathname.split('/')[3];
    const ev = db.events.find((e) => e.id === id);
    if (!ev) throw new ApiError('Evento no encontrado.', 404);
    ev.name = String(jsonBody.name ?? ev.name);
    ev.event_date = String(jsonBody.event_date ?? ev.event_date);
    ev.event_time = String(jsonBody.event_time ?? ev.event_time);
    ev.ministry_id = (jsonBody.ministry_id as string | null | undefined) ?? ev.ministry_id;
    ev.notes = String(jsonBody.notes ?? ev.notes);
    if (Array.isArray(jsonBody.items)) {
      ev.items = (jsonBody.items as Array<Record<string, unknown>>).map((it, idx) => ({
        id: String(it.id || uuid()),
        event_id: id,
        item_type: String(it.item_type || 'song'),
        reference_id: String(it.reference_id || ''),
        title: String(it.title || 'Elemento'),
        subtitle: String(it.subtitle || ''),
        payload_json: typeof it.payload_json === 'string' ? it.payload_json : JSON.stringify(it.payload || {}),
        sort_order: idx,
        duration_sec: Number(it.duration_sec) || 180,
      }));
    }
    ev.version += 1;
    ev.updated_at = nowIso();
    await saveDb(db);
    return { handled: true, data: { ok: true, version: ev.version } as unknown as T };
  }

  if (pathname.startsWith('/api/events/') && method === 'DELETE') {
    const id = pathname.split('/')[3];
    db.events = db.events.filter((e) => e.id !== id);
    addAudit(db, user, 'DELETE_EVENT', 'Events', id);
    await saveDb(db);
    return { handled: true, data: { ok: true } as unknown as T };
  }

  // ---- MINISTRIES, USERS, ROLES ----
  if (pathname === '/api/ministries' && method === 'GET') {
    return {
      handled: true,
      data: db.ministries.map((m) => ({
        ...m,
        members: db.ministryMembers
          .filter((mm) => mm.ministry_id === m.id)
          .map((mm) => {
            const u = db.users.find((x) => x.id === mm.user_id);
            return { ...mm, email: u?.email || '', display_name: u?.display_name || '' };
          }),
      })) as unknown as T,
    };
  }

  if (pathname === '/api/ministries' && method === 'POST') {
    const id = uuid();
    const ts = nowIso();
    db.ministries.push({
      id,
      name: String(jsonBody.name || 'Ministerio'),
      description: String(jsonBody.description || ''),
      color_hex: String(jsonBody.color_hex || '#06B6D4'),
      created_at: ts,
      updated_at: ts,
    });
    await saveDb(db);
    return { handled: true, data: { id } as unknown as T };
  }

  if (pathname === '/api/users' && method === 'GET') {
    return {
      handled: true,
      data: db.users.map((u) => {
        const full = buildUserSessionInfo(db, u.id);
        return {
          id: u.id,
          email: u.email,
          is_active: u.is_active,
          created_at: u.created_at,
          display_name: u.display_name,
          phone: u.phone,
          roles: full?.roles || [],
          ministries: full?.ministries || [],
        };
      }) as unknown as T,
    };
  }

  if (pathname === '/api/users' && method === 'POST') {
    const email = String(jsonBody.email || '').trim().toLowerCase();
    const password = String(jsonBody.password || '');
    if (!email || password.length < 6) throw new ApiError('Datos inválidos.', 400);
    if (db.users.some((u) => u.email === email)) throw new ApiError('Este correo ya está registrado.', 409);
    const id = uuid();
    const ts = nowIso();
    db.users.push({
      id,
      email,
      password_hash: await hashPasswordWeb(password),
      display_name: String(jsonBody.displayName || email.split('@')[0]),
      phone: '',
      is_active: 1,
      created_at: ts,
      updated_at: ts,
    });
    if (jsonBody.roleId) db.userRoles.push({ id: uuid(), user_id: id, role_id: String(jsonBody.roleId), deleted_at: null });
    if (jsonBody.ministryId) {
      db.ministryMembers.push({
        id: uuid(),
        ministry_id: String(jsonBody.ministryId),
        user_id: id,
        member_role: 'Integrante',
        created_at: ts,
        updated_at: ts,
      });
    }
    addAudit(db, user, 'CREATE_USER', 'Users', id, { email });
    await saveDb(db);
    return { handled: true, data: { id } as unknown as T };
  }

  const userRoleMatch = pathname.match(/^\/api\/users\/([^/]+)\/role$/);
  if (userRoleMatch && method === 'PUT') {
    const target = db.users.find((u) => u.id === userRoleMatch[1]);
    if (!target) throw new ApiError('Usuario no encontrado.', 404);
    if (typeof jsonBody.isActive === 'boolean') target.is_active = jsonBody.isActive ? 1 : 0;
    if (jsonBody.roleId) {
      db.userRoles.forEach((ur) => {
        if (ur.user_id === target.id) ur.deleted_at = nowIso();
      });
      db.userRoles.push({ id: uuid(), user_id: target.id, role_id: String(jsonBody.roleId), deleted_at: null });
    }
    await saveDb(db);
    return { handled: true, data: { ok: true } as unknown as T };
  }

  if (pathname === '/api/roles') {
    return {
      handled: true,
      data: {
        roles: db.roles,
        permissions: db.permissions,
        rolePermissions: db.rolePermissions.filter((rp) => !rp.deleted_at),
      } as unknown as T,
    };
  }

  const roleToggleMatch = pathname.match(/^\/api\/roles\/([^/]+)\/toggle-permission$/);
  if (roleToggleMatch && method === 'POST') {
    const roleId = roleToggleMatch[1];
    const permId = String(jsonBody.permissionId || '');
    const enabled = Boolean(jsonBody.enabled);
    const existing = db.rolePermissions.find((rp) => rp.role_id === roleId && rp.permission_id === permId);
    if (enabled) {
      if (existing) existing.deleted_at = null;
      else db.rolePermissions.push({ id: uuid(), role_id: roleId, permission_id: permId, deleted_at: null });
    } else if (existing) {
      existing.deleted_at = nowIso();
    }
    await saveDb(db);
    return { handled: true, data: { ok: true } as unknown as T };
  }

  // ---- OBS, STAGE, AUDIO ----
  if (pathname === '/api/obs/templates' && method === 'GET') {
    return { handled: true, data: db.obsTemplates as unknown as T };
  }

  if (pathname === '/api/obs/templates' && method === 'POST') {
    const id = uuid();
    const ts = nowIso();
    db.obsTemplates.push({
      id,
      name: String(jsonBody.name || 'Plantilla OBS'),
      style_json: JSON.stringify(jsonBody.style || DEFAULT_OBS_STYLE),
      is_default: 0,
      created_at: ts,
      updated_at: ts,
    });
    await saveDb(db);
    return { handled: true, data: { id } as unknown as T };
  }

  if (pathname === '/api/stage/layouts') {
    return { handled: true, data: db.stageLayouts as unknown as T };
  }

  if (pathname === '/api/audio/playlists') {
    return { handled: true, data: { playlists: db.audioPlaylists, outputs: db.audioOutputs } as unknown as T };
  }

  if (pathname === '/api/audio/outputs' && method === 'POST') {
    const id = uuid();
    db.audioOutputs.push({
      id,
      device_id: String(jsonBody.device_id || id),
      label: String(jsonBody.label || 'Salida Personalizada'),
      platform: 'WebAudio',
      is_default: 0,
      assigned_deck: String(jsonBody.assigned_deck || 'secondary'),
    });
    await saveDb(db);
    return { handled: true, data: { id } as unknown as T };
  }

  if (pathname === '/api/audio/command' && method === 'POST') {
    await dispatchStandaloneLiveEvent('audio:command', jsonBody);
    return { handled: true, data: getStandaloneLiveState().audio as unknown as T };
  }

  // ---- SYNC, BACKUP, SETTINGS, AUDIT ----
  if (pathname === '/api/sync/queue') {
    return {
      handled: true,
      data: { queue: db.syncQueue, cloudSyncUrl: db.settings.cloud_sync_url?.value || '' } as unknown as T,
    };
  }

  if (pathname === '/api/sync/run' && method === 'POST') {
    const ts = nowIso();
    let count = 0;
    db.syncQueue.forEach((item) => {
      if (item.status === 'pending') {
        item.status = 'synced';
        item.synced_at = ts;
        count++;
      }
    });
    await saveDb(db);
    return { handled: true, data: { syncedCount: count, syncedAt: ts } as unknown as T };
  }

  if (pathname.startsWith('/api/sync/resolve/') && method === 'POST') {
    const id = pathname.split('/')[4];
    const item = db.syncQueue.find((s) => s.id === id);
    if (item) {
      item.status = 'synced';
      item.synced_at = nowIso();
      await saveDb(db);
    }
    return { handled: true, data: { ok: true } as unknown as T };
  }

  if (pathname === '/api/backup/export') {
    return {
      handled: true,
      data: {
        exportedAt: nowIso(),
        version: '1.1',
        church: db.settings.church_name?.value || 'Casa de Campeones',
        tables: {
          Ministries: db.ministries,
          Songs: db.songs,
          Presentations: db.presentations,
          Events: db.events,
          MediaAssets: db.mediaAssets,
          AudioPlaylists: db.audioPlaylists,
          ObsTemplates: db.obsTemplates,
          StageLayouts: db.stageLayouts,
        },
      } as unknown as T,
    };
  }

  if (pathname === '/api/backup/restore' && method === 'POST') {
    let restored = 0;
    const t = (jsonBody?.tables && typeof jsonBody.tables === 'object' ? jsonBody.tables : {}) as Record<string, unknown>;
    if (Array.isArray(t.Ministries)) {
      db.ministries = t.Ministries as StandaloneDbState['ministries'];
      restored += db.ministries.length;
    }
    if (Array.isArray(t.Songs)) {
      const rawSections = Array.isArray(t.SongSections) ? (t.SongSections as Array<{ song_id?: string }>) : [];
      db.songs = (t.Songs as StandaloneDbState['songs']).map((s) => ({
        ...s,
        sections: Array.isArray(s.sections) ? s.sections : (rawSections.filter((sec) => sec.song_id === s.id) as StandaloneDbState['songs'][0]['sections']),
      }));
      restored += db.songs.length;
    }
    if (Array.isArray(t.Presentations)) {
      const rawSlides = Array.isArray(t.Slides) ? (t.Slides as Array<{ presentation_id?: string }>) : [];
      db.presentations = (t.Presentations as StandaloneDbState['presentations']).map((p) => ({
        ...p,
        slides: Array.isArray(p.slides) ? p.slides : (rawSlides.filter((sl) => sl.presentation_id === p.id) as StandaloneDbState['presentations'][0]['slides']),
      }));
      restored += db.presentations.length;
    }
    if (Array.isArray(t.Events)) {
      const rawItems = Array.isArray(t.EventItems) ? (t.EventItems as Array<{ event_id?: string }>) : [];
      db.events = (t.Events as StandaloneDbState['events']).map((e) => ({
        ...e,
        items: Array.isArray(e.items) ? e.items : (rawItems.filter((it) => it.event_id === e.id) as StandaloneDbState['events'][0]['items']),
        members: Array.isArray(e.members) ? e.members : [],
      }));
      restored += db.events.length;
    }
    if (Array.isArray(t.MediaAssets)) {
      db.mediaAssets = t.MediaAssets as StandaloneDbState['mediaAssets'];
      restored += db.mediaAssets.length;
    }
    await saveDb(db);
    return { handled: true, data: { ok: true, restored } as unknown as T };
  }

  if (pathname === '/api/system/schema') {
    return {
      handled: true,
      data: {
        engine: 'IndexedDB + WebCrypto + BroadcastChannel (Vercel Modo Web Autónomo)',
        status: 'ready',
        tablesCount: 16,
        registry: [],
      } as unknown as T,
    };
  }

  if (pathname === '/api/settings' && method === 'GET') {
    return {
      handled: true,
      data: Object.entries(db.settings).map(([key, item]) => ({
        key,
        value: item.is_secret ? '••••••••' : item.value,
        is_secret: item.is_secret,
        description: item.description,
        updated_at: item.updated_at,
      })) as unknown as T,
    };
  }

  if (pathname === '/api/settings' && method === 'PUT') {
    const ts = nowIso();
    let updatedUiTheme: UiTheme | null = null;
    const rawSettings =
      jsonBody?.settings && typeof jsonBody.settings === 'object'
        ? (jsonBody.settings as Record<string, unknown>)
        : {};
    for (const [k, v] of Object.entries(rawSettings)) {
      if (v === '••••••••') continue;
      const cleanVal = String(v);
      const isSecret = k.includes('token') && k !== 'require_screen_token';
      if (k === 'ui_theme') {
        updatedUiTheme = cleanVal === 'minimalist' || cleanVal === 'colorful' ? cleanVal : 'original';
      }
      db.settings[k] = {
        value: k === 'ui_theme' && updatedUiTheme ? updatedUiTheme : cleanVal,
        is_secret: isSecret,
        description: db.settings[k]?.description || '',
        updated_at: ts,
      };
    }
    if (updatedUiTheme) {
      const cur = getStandaloneLiveState();
      persistAndBroadcastLiveState({ ...cur, uiTheme: updatedUiTheme }, true);
      window.dispatchEvent(new CustomEvent('cdc-ui-theme', { detail: updatedUiTheme }));
    }
    addAudit(db, user, 'UPDATE_SETTINGS', 'Settings', '', { keys: Object.keys(rawSettings) });
    await saveDb(db);
    return { handled: true, data: { ok: true, ...(updatedUiTheme ? { uiTheme: updatedUiTheme } : {}) } as unknown as T };
  }

  if (pathname === '/api/audit') {
    return { handled: true, data: db.auditLogs as unknown as T };
  }

  return { handled: false };
}
