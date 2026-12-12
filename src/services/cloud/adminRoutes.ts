import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { DEFAULT_OBS_STYLE } from '../../../shared/liveSanitizers';
import { sanitizeAssetUrl } from '../../../shared/mediaSanitizers';
import {
  ALL_ACTIONS,
  ALL_MODULES,
  ROLE_META,
  buildDefaultPermissionsForRole,
  isValidRoleSlug,
} from '../../../shared/permissions';
import type {
  AppModule,
  PermissionAction,
  RoleSlug,
  UiTheme,
} from '../../../shared/types';
import { ApiError } from '../api';
import { OperationType, handleFirestoreError } from '../firebaseClient';
import { assertCloudPermission, createScreenLockVerifier } from './authBootstrap';
import {
  dispatchCloudLiveEvent,
  getLatestCloudLiveState,
  setCloudLiveUiTheme,
} from './liveBroadcast';
import {
  appendAuditLog,
  nowIso,
  safeId,
  sanitizeForFirestore,
  tsToIso,
  uuid,
  type CloudRouteContext,
  type CloudRouteResult,
} from './types';

function mapEventItemToCloud(itRaw: unknown, idx: number) {
  const it = (itRaw && typeof itRaw === 'object' ? itRaw : {}) as Record<string, unknown>;
  const payloadObj =
    typeof it.payload_json === 'string'
      ? it.payload_json
      : it.payload && typeof it.payload === 'object'
      ? JSON.stringify(it.payload)
      : '';
  return {
    id: String(it.id || uuid()),
    itemType: String(it.item_type || it.itemType || 'song'),
    refId: String(it.reference_id ?? it.ref_id ?? it.refId ?? ''),
    title: String(it.title || 'Elemento'),
    subtitle: String(it.subtitle || ''),
    notes: String(it.notes || ''),
    payloadJson: payloadObj,
    durationSec: Number(it.duration_sec ?? it.durationSec ?? 0),
    sortOrder: idx,
  };
}

export async function handleCloudAdminRoute<T>(ctx: CloudRouteContext): Promise<CloudRouteResult<T>> {
  const { db, currentUser, method, pathname, jsonBody, invokeRoute } = ctx;

  // ---- EVENTS & MINISTRIES ----
  if (pathname === '/api/events' && method === 'GET') {
    try {
      const q = query(collection(db, 'events'), where('isActive', '==', true), limit(100));
      const snap = await getDocs(q);
      const list = snap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const rawItems = Array.isArray(data.items) ? data.items : [];
        const items = rawItems.map((itRaw, idx) => {
          const it = (itRaw && typeof itRaw === 'object' ? itRaw : {}) as Record<string, unknown>;
          const refVal = it.refId ?? it.reference_id ?? it.ref_id ?? null;
          let parsedPayload: Record<string, unknown> = {};
          try {
            if (typeof it.payloadJson === 'string' && it.payloadJson) {
              parsedPayload = JSON.parse(it.payloadJson);
            } else if (it.payload && typeof it.payload === 'object') {
              parsedPayload = it.payload as Record<string, unknown>;
            }
          } catch {
            parsedPayload = {};
          }
          return {
            id: String(it.id || uuid()),
            event_id: d.id,
            item_type: String(it.itemType || it.item_type || 'song'),
            ref_id: refVal,
            reference_id: refVal,
            title: String(it.title || ''),
            subtitle: String(it.subtitle || ''),
            notes: String(it.notes || ''),
            payload: parsedPayload,
            payload_json: String(it.payloadJson || (Object.keys(parsedPayload).length > 0 ? JSON.stringify(parsedPayload) : '')),
            duration_sec: Number(it.durationSec ?? it.duration_sec ?? 0),
            sort_order: Number(it.sortOrder ?? it.sort_order ?? idx),
          };
        });
        return {
          id: d.id,
          name: String(data.title || ''),
          title: String(data.title || ''),
          event_type: String(data.eventType || 'Culto Dominical'),
          event_date: String(data.eventDate || nowIso().slice(0, 10)),
          event_time: String(data.startTime || '10:00'),
          start_time: String(data.startTime || '10:00'),
          end_time: String(data.endTime || '12:00'),
          ministry_id: data.ministryId ? String(data.ministryId) : null,
          status: String(data.status || 'draft'),
          notes: String(data.notes || ''),
          created_at: tsToIso(data.createdAt),
          updated_at: tsToIso(data.updatedAt),
          items,
          members: [],
        };
      });
      list.sort((a, b) => b.event_date.localeCompare(a.event_date));
      return { handled: true, data: list as unknown as T };
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'events');
    }
  }

  if (pathname === '/api/events' && method === 'POST') {
    const id = `evt_${uuid().replace(/-/g, '').slice(0, 16)}`;
    const items = (Array.isArray(jsonBody.items) ? jsonBody.items : []).slice(0, 100).map(mapEventItemToCloud);
    const eventName = String(jsonBody.name || jsonBody.title || 'Nuevo Servicio').slice(0, 180);
    const startTime = String(jsonBody.event_time || jsonBody.start_time || '10:00').slice(0, 16);
    const payload: Record<string, unknown> = {
      title: eventName,
      eventType: String(jsonBody.event_type || 'Culto Dominical').slice(0, 60),
      eventDate: String(jsonBody.event_date || nowIso().slice(0, 10)).slice(0, 32),
      startTime,
      endTime: String(jsonBody.end_time || '12:00').slice(0, 16),
      status: ['draft', 'approved', 'live', 'archived'].includes(String(jsonBody.status))
        ? jsonBody.status
        : 'draft',
      notes: String(jsonBody.notes || '').slice(0, 2000),
      items,
      ownerId: currentUser.uid,
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (jsonBody.ministry_id) payload.ministryId = String(jsonBody.ministry_id).slice(0, 128);
    try {
      await setDoc(doc(db, 'events', id), payload);
      await appendAuditLog(currentUser, 'CREATE_EVENT', 'Events', id, { title: payload.title });
      return { handled: true, data: { id } as unknown as T };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `events/${id}`);
    }
  }

  if (pathname.match(/^\/api\/events\/[^/]+\/items\/reorder$/) && (method === 'PATCH' || method === 'PUT')) {
    const id = safeId(pathname.split('/')[3] || '');
    const order = Array.isArray(jsonBody.itemIds) ? jsonBody.itemIds.map((x) => String(x)) : [];
    try {
      const ref = doc(db, 'events', id);
      const snap = await getDoc(ref);
      if (!snap.exists()) throw new ApiError('Evento no encontrado.', 404);
      const curItems: Array<Record<string, unknown>> = Array.isArray(snap.data()?.items) ? snap.data()!.items : [];
      const byId = new Map(curItems.map((it) => [String(it.id), it]));
      const reordered = order.map((itemId) => byId.get(itemId)).filter((x): x is Record<string, unknown> => Boolean(x));
      const remaining = curItems.filter((it) => !order.includes(String(it.id)));
      const merged = [...reordered, ...remaining].map((it, idx) => ({ ...it, sortOrder: idx }));
      await updateDoc(ref, { items: merged, updatedAt: serverTimestamp() });
      return { handled: true, data: { ok: true } as unknown as T };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.UPDATE, `events/${id}`);
    }
  }

  if (pathname.match(/^\/api\/events\/[^/]+\/status$/) && (method === 'POST' || method === 'PUT')) {
    const id = safeId(pathname.split('/')[3] || '');
    const nextStatus = ['draft', 'approved', 'live', 'archived'].includes(String(jsonBody.status))
      ? String(jsonBody.status)
      : 'draft';
    try {
      await updateDoc(doc(db, 'events', id), { status: nextStatus, updatedAt: serverTimestamp() });
      await appendAuditLog(currentUser, 'UPDATE_EVENT_STATUS', 'Events', id, { status: nextStatus });
      return { handled: true, data: { ok: true } as unknown as T };
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `events/${id}`);
    }
  }

  if (pathname.match(/^\/api\/events\/[^/]+\/duplicate$/) && method === 'POST') {
    const id = safeId(pathname.split('/')[3] || '');
    try {
      const snap = await getDoc(doc(db, 'events', id));
      if (!snap.exists()) throw new ApiError('Evento no encontrado.', 404);
      const src = snap.data() as Record<string, unknown>;
      const copyId = `evt_${uuid().replace(/-/g, '').slice(0, 16)}`;
      const clonedItems = (Array.isArray(src.items) ? src.items : []).map((itRaw, idx) => {
        const it = (itRaw && typeof itRaw === 'object' ? itRaw : {}) as Record<string, unknown>;
        return {
          ...it,
          id: uuid(),
          sortOrder: idx,
        };
      });
      await setDoc(doc(db, 'events', copyId), {
        title: `${src.title} (Copia)`.slice(0, 180),
        eventType: src.eventType || 'Culto Dominical',
        eventDate: src.eventDate || nowIso().slice(0, 10),
        startTime: src.startTime || '10:00',
        endTime: src.endTime || '12:00',
        ...(src.ministryId ? { ministryId: src.ministryId } : {}),
        status: 'draft',
        notes: src.notes || '',
        items: clonedItems,
        ownerId: currentUser.uid,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(currentUser, 'DUPLICATE_EVENT', 'Events', copyId, { source: id });
      return { handled: true, data: { id: copyId } as unknown as T };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.CREATE, 'events');
    }
  }

  if (pathname.startsWith('/api/events/') && method === 'PUT') {
    const id = safeId(pathname.split('/')[3] || '');
    try {
      const ref = doc(db, 'events', id);
      const snap = await getDoc(ref);
      if (!snap.exists()) throw new ApiError('Evento no encontrado.', 404);
      const cur = snap.data() as Record<string, unknown>;
      const mappedItems = Array.isArray(jsonBody.items)
        ? jsonBody.items.slice(0, 100).map(mapEventItemToCloud)
        : cur.items || [];
      const nextTitle = String(jsonBody.name ?? jsonBody.title ?? cur.title).slice(0, 180);
      const nextStartTime = String(jsonBody.event_time ?? jsonBody.start_time ?? cur.startTime ?? '10:00').slice(0, 16);
      const updatePayload: Record<string, unknown> = {
        title: nextTitle,
        eventType: String(jsonBody.event_type ?? cur.eventType ?? 'Culto Dominical').slice(0, 60),
        eventDate: String(jsonBody.event_date ?? cur.eventDate ?? nowIso().slice(0, 10)).slice(0, 32),
        startTime: nextStartTime,
        endTime: String(jsonBody.end_time ?? cur.endTime ?? '12:00').slice(0, 16),
        notes: String(jsonBody.notes ?? cur.notes ?? '').slice(0, 2000),
        status: ['draft', 'approved', 'live', 'archived'].includes(String(jsonBody.status)) ? jsonBody.status : cur.status,
        items: mappedItems,
        updatedAt: serverTimestamp(),
      };
      if (jsonBody.ministry_id !== undefined) {
        updatePayload.ministryId = jsonBody.ministry_id ? String(jsonBody.ministry_id).slice(0, 128) : '';
      }
      await updateDoc(ref, updatePayload);
      await appendAuditLog(currentUser, 'UPDATE_EVENT', 'Events', id, { title: nextTitle });
      return { handled: true, data: { ok: true } as unknown as T };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.UPDATE, `events/${id}`);
    }
  }

  if (pathname.startsWith('/api/events/') && method === 'DELETE') {
    const id = safeId(pathname.split('/')[3] || '');
    try {
      await updateDoc(doc(db, 'events', id), { isActive: false, updatedAt: serverTimestamp() });
      await appendAuditLog(currentUser, 'DELETE_EVENT', 'Events', id);
      return { handled: true, data: { ok: true } as unknown as T };
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `events/${id}`);
    }
  }

  if (pathname === '/api/ministries' && method === 'GET') {
    try {
      const snap = await getDocs(query(collection(db, 'ministries'), where('isActive', '==', true), limit(50)));
      return {
        handled: true,
        data: snap.docs.map((d) => ({
          id: d.id,
          name: d.data().name,
          description: d.data().description || '',
          color_hex: d.data().colorHex || '#06B6D4',
          created_at: tsToIso(d.data().createdAt),
          updated_at: tsToIso(d.data().updatedAt),
        })) as unknown as T,
      };
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'ministries');
    }
  }

  if (pathname === '/api/ministries' && method === 'POST') {
    const id = `min_${uuid().replace(/-/g, '').slice(0, 16)}`;
    try {
      await setDoc(doc(db, 'ministries', id), {
        name: String(jsonBody.name || 'Ministerio').slice(0, 120),
        description: String(jsonBody.description || '').slice(0, 500),
        colorHex: /^#[0-9A-Fa-f]{6}$/.test(String(jsonBody.color_hex || '')) ? String(jsonBody.color_hex) : '#06B6D4',
        ownerId: currentUser.uid,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { handled: true, data: { id } as unknown as T };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `ministries/${id}`);
    }
  }

  // ---- USERS & ROLES ----
  if (pathname === '/api/users' && method === 'GET') {
    try {
      let usersSnap;
      try {
        usersSnap = await getDocs(query(collection(db, 'users'), limit(150)));
      } catch {
        usersSnap = await getDocs(query(collection(db, 'users'), where('isActive', '==', true), limit(150)));
      }
      const rolesSnap = await getDocs(query(collection(db, 'roles'), limit(20))).catch(() => null);
      const roleNameBySlug = new Map<string, string>();
      rolesSnap?.docs.forEach((rd) => roleNameBySlug.set(rd.data().slug, rd.data().name));

      const rows = await Promise.all(
        usersSnap.docs.map(async (ud) => {
          const data = ud.data() as Record<string, unknown>;
          let email = '';
          try {
            const pSnap = await getDoc(doc(db, 'users', ud.id, 'private', 'info'));
            if (pSnap.exists()) email = String(pSnap.data()?.email || '');
          } catch {
            email = ud.id === currentUser.uid ? String(currentUser.email || '') : 'Protegido (privado)';
          }
          const rSlug = (data.roleSlug as RoleSlug) || 'colaborador';
          const rName = roleNameBySlug.get(rSlug) || ROLE_META.find((r) => r.slug === rSlug)?.name || rSlug;
          return {
            id: ud.id,
            email: email || 'Cuenta Google',
            display_name: String(data.displayName || 'Usuario'),
            is_active: data.isActive ? 1 : 0,
            created_at: tsToIso(data.createdAt),
            roles: [{ id: rSlug, slug: rSlug, name: rName }],
          };
        })
      );
      return { handled: true, data: rows as unknown as T };
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'users');
    }
  }

  if (pathname === '/api/users' && method === 'POST') {
    throw new ApiError(
      'En el modo nube (Firebase), cada integrante inicia sesión directamente con su cuenta de Google desde cualquier navegador y aparece automáticamente en la tabla para asignarle su rol.',
      400
    );
  }

  if (pathname.match(/^\/api\/users\/[^/]+\/role$/) && method === 'PUT') {
    await assertCloudPermission(currentUser, 'users', 'edit');
    const uid = safeId(pathname.split('/')[3] || '');
    const roleSlug = String(jsonBody.roleId || 'colaborador') as RoleSlug;
    if (!isValidRoleSlug(roleSlug)) {
      throw new ApiError('Rol no válido.', 400);
    }
    if (uid === currentUser.uid && roleSlug !== 'admin_total') {
      throw new ApiError('No puedes reducir tu propio rol de Administrador Total.', 400);
    }
    try {
      let userEmail = 'admin@casadecampeones.org';
      try {
        const pSnap = await getDoc(doc(db, 'users', uid, 'private', 'info'));
        if (pSnap.exists() && pSnap.data()?.email) userEmail = String(pSnap.data()!.email);
      } catch {
        // ignore
      }
      let bootstrapUid = '';
      try {
        const bSnap = await getDoc(doc(db, 'settings', 'public_bootstrap'));
        if (bSnap.exists() && bSnap.data()?.updatedBy) bootstrapUid = String(bSnap.data()!.updatedBy);
      } catch {
        // ignore
      }
      if (bootstrapUid && uid === bootstrapUid && roleSlug !== 'admin_total') {
        throw new ApiError('La cuenta administradora principal no puede perder el rol Administrador Total.', 400);
      }
      await updateDoc(doc(db, 'users', uid), {
        roleSlug,
        updatedAt: serverTimestamp(),
      });
      if (roleSlug === 'admin_total') {
        await setDoc(doc(db, 'admins', uid), {
          uid,
          email: userEmail,
          createdAt: serverTimestamp(),
        });
      } else {
        await deleteDoc(doc(db, 'admins', uid)).catch(() => {});
      }
      await appendAuditLog(currentUser, 'UPDATE_USER_ROLE', 'Users', uid, { roleSlug });
      return { handled: true, data: { ok: true } as unknown as T };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
    }
  }

  if (pathname.match(/^\/api\/users\/[^/]+\/status$/) && method === 'PUT') {
    await assertCloudPermission(currentUser, 'users', 'edit');
    const uid = safeId(pathname.split('/')[3] || '');
    const nextActive = Boolean(jsonBody.isActive);
    if (uid === currentUser.uid && !nextActive) {
      throw new ApiError('No puedes suspender tu propia cuenta activa.', 400);
    }
    try {
      await updateDoc(doc(db, 'users', uid), {
        isActive: nextActive,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(currentUser, 'UPDATE_USER_STATUS', 'Users', uid, { isActive: nextActive });
      return { handled: true, data: { ok: true } as unknown as T };
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
    }
  }

  if (pathname === '/api/roles' && method === 'GET') {
    try {
      const snap = await getDocs(query(collection(db, 'roles'), where('isSystem', '==', true), limit(20)));
      const rolesData = snap.docs.length > 0
        ? snap.docs.map((d) => ({
            id: d.id,
            slug: d.data().slug,
            name: d.data().name,
            description: d.data().description,
            is_system: d.data().isSystem ? 1 : 0,
            permissions: d.data().permissions || buildDefaultPermissionsForRole(d.data().slug),
          }))
        : ROLE_META.map((r) => ({
            id: r.slug,
            slug: r.slug,
            name: r.name,
            description: r.description,
            is_system: 1,
            permissions: buildDefaultPermissionsForRole(r.slug),
          }));

      const permissions = ALL_MODULES.flatMap((mod) =>
        ALL_ACTIONS.map((act) => ({
          id: `perm_${mod}_${act}`,
          module: mod,
          action: act,
          description: `${act} en ${mod}`,
        }))
      );
      const rolePermissions: Array<{ id: string; role_id: string; permission_id: string }> = [];
      for (const r of rolesData) {
        const perms = r.permissions || {};
        for (const [mod, acts] of Object.entries(perms)) {
          if (!Array.isArray(acts)) continue;
          for (const act of acts) {
            rolePermissions.push({
              id: `rp_${r.id}_${mod}_${act}`,
              role_id: r.id,
              permission_id: `perm_${mod}_${act}`,
            });
          }
        }
      }
      return { handled: true, data: { roles: rolesData, permissions, rolePermissions } as unknown as T };
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'roles');
    }
  }

  if (pathname.match(/^\/api\/roles\/[^/]+\/toggle-permission$/) && method === 'POST') {
    await assertCloudPermission(currentUser, 'roles', 'edit');
    const roleId = safeId(pathname.split('/')[3] || '') as RoleSlug;
    const permId = String(jsonBody.permissionId || '');
    const enabled = Boolean(jsonBody.enabled);
    const parts = permId.split('_');
    const act = parts[parts.length - 1] as PermissionAction;
    const mod = parts.slice(1, parts.length - 1).join('_') as AppModule;
    if (!mod || !act) throw new ApiError('Permiso inválido.', 400);

    try {
      const roleRef = doc(db, 'roles', roleId);
      const snap = await getDoc(roleRef);
      const meta = ROLE_META.find((r) => r.slug === roleId) || ROLE_META[ROLE_META.length - 1];
      const currentPerms: Record<string, PermissionAction[]> = snap.exists()
        ? { ...(snap.data()?.permissions || {}) }
        : buildDefaultPermissionsForRole(roleId);

      const list = new Set<PermissionAction>(Array.isArray(currentPerms[mod]) ? currentPerms[mod] : []);
      if (enabled) list.add(act);
      else list.delete(act);
      currentPerms[mod] = Array.from(list);

      await setDoc(roleRef, {
        slug: roleId,
        name: snap.exists() ? String(snap.data()?.name || meta.name) : meta.name,
        description: snap.exists() ? String(snap.data()?.description || meta.description) : meta.description,
        isSystem: true,
        permissions: currentPerms,
        updatedAt: serverTimestamp(),
      });
      await appendAuditLog(currentUser, 'TOGGLE_PERMISSION', 'Roles', roleId, { mod, act, enabled });
      return { handled: true, data: { ok: true } as unknown as T };
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `roles/${roleId}`);
    }
  }

  // ---- OBS, AUDIO, DASHBOARD, BACKUP, SYSTEM, SETTINGS, AUDIT ----
  if (pathname === '/api/obs/templates' && method === 'GET') {
    try {
      const snap = await getDocs(query(collection(db, 'obsTemplates'), where('isActive', '==', true), limit(40)));
      return {
        handled: true,
        data: snap.docs.map((d) => ({
          id: d.id,
          name: d.data().name,
          description: d.data().description || '',
          style_json: JSON.stringify(d.data().style || DEFAULT_OBS_STYLE),
          is_default: d.data().isDefault ? 1 : 0,
        })) as unknown as T,
      };
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'obsTemplates');
    }
  }

  if (pathname === '/api/obs/templates' && method === 'POST') {
    const id = `obs_${uuid().replace(/-/g, '').slice(0, 16)}`;
    const styleObj =
      typeof jsonBody.style_json === 'string'
        ? JSON.parse(jsonBody.style_json)
        : jsonBody.style || DEFAULT_OBS_STYLE;
    try {
      await setDoc(doc(db, 'obsTemplates', id), {
        name: String(jsonBody.name || 'Plantilla OBS').slice(0, 120),
        description: String(jsonBody.description || '').slice(0, 300),
        style: sanitizeForFirestore(styleObj),
        isDefault: Boolean(jsonBody.is_default),
        isActive: true,
        ownerId: currentUser.uid,
        updatedAt: serverTimestamp(),
      });
      return { handled: true, data: { id } as unknown as T };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `obsTemplates/${id}`);
    }
  }

  if (pathname === '/api/audio/playlists' && method === 'GET') {
    try {
      const snap = await getDocs(query(collection(db, 'audioPlaylists'), where('isActive', '==', true), limit(40)));
      return {
        handled: true,
        data: {
          playlists: snap.docs.map((d) => ({
            id: d.id,
            name: d.data().name,
            category: d.data().category || 'ambiental',
            items: Array.isArray(d.data().items) ? d.data().items : [],
          })),
          outputs: [
            {
              id: 'out_default',
              device_id: 'default',
              label: 'Salida Principal del Sistema (WebAudio)',
              platform: 'WebAudio',
              is_default: 1,
              assigned_deck: 'primary',
            },
          ],
        } as unknown as T,
      };
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'audioPlaylists');
    }
  }

  if (pathname === '/api/audio/outputs' && method === 'POST') {
    return { handled: true, data: { ok: true, id: safeId(String(jsonBody.device_id || 'default')) } as unknown as T };
  }

  if (pathname === '/api/audio/command' && method === 'POST') {
    await dispatchCloudLiveEvent('audio:command', jsonBody);
    return { handled: true, data: getLatestCloudLiveState().audio as unknown as T };
  }

  if (pathname === '/api/dashboard') {
    const [songsSnap, presSnap, eventsSnap, mediaSnap, usersSnap] = await Promise.all([
      getDocs(query(collection(db, 'songs'), where('isActive', '==', true), limit(200))),
      getDocs(query(collection(db, 'presentations'), where('isActive', '==', true), limit(100))),
      getDocs(query(collection(db, 'events'), where('isActive', '==', true), limit(100))),
      getDocs(query(collection(db, 'mediaAssets'), where('isActive', '==', true), limit(150))),
      getDocs(query(collection(db, 'users'), where('isActive', '==', true), limit(150))),
    ]);
    return {
      handled: true,
      data: {
        songsCount: songsSnap.size,
        presentationsCount: presSnap.size,
        eventsCount: eventsSnap.size,
        mediaCount: mediaSnap.size,
        usersCount: usersSnap.size,
        pendingSyncCount: 0,
        liveState: getLatestCloudLiveState(),
      } as unknown as T,
    };
  }

  if (pathname === '/api/sync/queue') {
    return { handled: true, data: { queue: [], cloudSyncUrl: 'Firebase Firestore (Sincronizado en la nube)' } as unknown as T };
  }

  if (pathname === '/api/sync/run' && method === 'POST') {
    return { handled: true, data: { syncedCount: 0, syncedAt: nowIso() } as unknown as T };
  }

  if (pathname === '/api/backup/export' && invokeRoute) {
    const [songs, presentations, events, media, ministries, bibles] = await Promise.all([
      invokeRoute('/api/songs'),
      invokeRoute('/api/presentations'),
      invokeRoute('/api/events'),
      invokeRoute('/api/media'),
      invokeRoute('/api/ministries'),
      invokeRoute<{ verses?: unknown[] }>('/api/bibles'),
    ]);
    return {
      handled: true,
      data: {
        exportedAt: nowIso(),
        version: '2.2-cloud',
        church: 'Casa de Campeones',
        tables: {
          Ministries: ministries,
          Songs: songs,
          Presentations: presentations,
          Events: events,
          MediaAssets: media,
          BibleVerses: bibles?.verses || [],
        },
      } as unknown as T,
    };
  }

  if (pathname === '/api/backup/restore' && method === 'POST' && invokeRoute) {
    await assertCloudPermission(currentUser, 'sync', 'operate');
    const t = (jsonBody?.tables && typeof jsonBody.tables === 'object'
      ? jsonBody.tables
      : {}) as Record<string, unknown>;
    let restored = 0;
    if (Array.isArray(t.Ministries)) {
      for (const m of t.Ministries.slice(0, 30)) {
        await invokeRoute('/api/ministries', { method: 'POST', body: JSON.stringify(m) });
        restored++;
      }
    }
    if (Array.isArray(t.Songs)) {
      for (const s of t.Songs.slice(0, 80)) {
        await invokeRoute('/api/songs', { method: 'POST', body: JSON.stringify(s) });
        restored++;
      }
    }
    if (Array.isArray(t.Presentations)) {
      for (const p of t.Presentations.slice(0, 40)) {
        await invokeRoute('/api/presentations', { method: 'POST', body: JSON.stringify(p) });
        restored++;
      }
    }
    if (Array.isArray(t.MediaAssets)) {
      for (const maRaw of t.MediaAssets.slice(0, 80)) {
        const ma = (maRaw && typeof maRaw === 'object' ? maRaw : {}) as Record<string, unknown>;
        if (ma.youtube_id || ma.source_type === 'youtube') {
          await invokeRoute('/api/media/youtube', {
            method: 'POST',
            body: JSON.stringify({ title: ma.title, url: ma.url, youtubeId: ma.youtube_id }),
          }).catch(() => {});
          restored++;
        } else if (typeof ma.url === 'string' && sanitizeAssetUrl(ma.url, false)) {
          await invokeRoute('/api/media/url', {
            method: 'POST',
            body: JSON.stringify({ title: ma.title, url: ma.url, mediaType: ma.media_type, category: ma.category }),
          }).catch(() => {});
          restored++;
        }
      }
    }
    if (Array.isArray(t.Events)) {
      for (const e of t.Events.slice(0, 50)) {
        await invokeRoute('/api/events', { method: 'POST', body: JSON.stringify(e) });
        restored++;
      }
    }
    await appendAuditLog(currentUser, 'RESTORE_BACKUP', 'System', '', { restored });
    return { handled: true, data: { ok: true, restored } as unknown as T };
  }

  if (pathname === '/api/system/schema') {
    const countSafe = async (colName: string) => {
      try {
        const s = await getDocs(query(collection(db, colName), limit(200)));
        return s.size;
      } catch {
        return 0;
      }
    };
    const [songsCnt, presCnt, eventsCnt, mediaCnt, bibleCnt, usersCnt, rolesCnt, minCnt, obsCnt, audCnt, setCnt] =
      await Promise.all([
        countSafe('songs'),
        countSafe('presentations'),
        countSafe('events'),
        countSafe('mediaAssets'),
        countSafe('bibleChapters'),
        countSafe('users'),
        countSafe('roles'),
        countSafe('ministries'),
        countSafe('obsTemplates'),
        countSafe('audioPlaylists'),
        countSafe('settings'),
      ]);
    const entities = [
      { table: 'songs', domain: 'Canciones y Letras', rowCount: songsCnt, columnCount: 12 },
      { table: 'presentations', domain: 'Presentaciones 16:9', rowCount: presCnt, columnCount: 10 },
      { table: 'events', domain: 'Eventos y Servicios', rowCount: eventsCnt, columnCount: 13 },
      { table: 'mediaAssets', domain: 'Imágenes, Videos y YouTube', rowCount: mediaCnt, columnCount: 15 },
      { table: 'bibleChapters', domain: 'Biblias y Capítulos en la Nube', rowCount: bibleCnt, columnCount: 10 },
      { table: 'users', domain: 'Usuarios y Equipo', rowCount: usersCnt, columnCount: 7 },
      { table: 'roles', domain: 'Roles y Privilegios RBAC', rowCount: rolesCnt, columnCount: 6 },
      { table: 'ministries', domain: 'Ministerios', rowCount: minCnt, columnCount: 7 },
      { table: 'obsTemplates', domain: 'Plantillas OBS', rowCount: obsCnt, columnCount: 7 },
      { table: 'audioPlaylists', domain: 'Listas de Audio', rowCount: audCnt, columnCount: 6 },
      { table: 'settings', domain: 'Configuración Global', rowCount: setCnt, columnCount: 5 },
      { table: 'liveBroadcast', domain: 'Proyección / OBS / Tarima en Vivo', rowCount: 1, columnCount: 7 },
    ];
    return {
      handled: true,
      data: {
        ok: true,
        mode: 'cloud',
        engine: 'Firebase Cloud Firestore',
        sqliteVersion: 'Nube 2.2',
        journalMode: 'MULTI-NAVEGADOR',
        indexCount: entities.length,
        verifiedEntities: entities.length,
        totalEntities: entities.length,
        entities,
      } as unknown as T,
    };
  }

  if (pathname === '/api/settings' && method === 'GET') {
    await assertCloudPermission(currentUser, 'settings', 'view');
    try {
      let docs: Array<{ id: string; data: Record<string, unknown> }> = [];
      try {
        const snap = await getDocs(query(collection(db, 'settings'), limit(50)));
        docs = snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
      } catch {
        const readableKeys = ['church_name', 'ui_theme', 'screen_lock'];
        const snaps = await Promise.all(readableKeys.map((k) => getDoc(doc(db, 'settings', k)).catch(() => null)));
        docs = snaps
          .filter((s): s is NonNullable<typeof s> => Boolean(s && s.exists()))
          .map((s) => ({ id: s.id, data: s.data() as Record<string, unknown> }));
      }

      const out: Array<Record<string, unknown>> = [];
      let lockRequiredFromDoc: string | null = null;
      let hasVerifier = false;

      for (const entry of docs) {
        const k = String(entry.data.key || entry.id);
        if (k === 'screen_lock') {
          try {
            const parsed = JSON.parse(String(entry.data.value || '{}'));
            lockRequiredFromDoc = parsed?.required ? 'true' : 'false';
            hasVerifier = Boolean(parsed?.verifier);
          } catch {
            // ignore
          }
          continue;
        }
        const isSecret = k.includes('token') && k !== 'require_screen_token';
        if (k === 'screen_access_token' && entry.data.value) {
          hasVerifier = true;
        }
        out.push({
          key: k,
          value: isSecret ? (entry.data.value ? '••••••••' : '') : (entry.data.value ?? ''),
          is_secret: isSecret,
          description: entry.data.description || '',
          updated_at: tsToIso(entry.data.updatedAt),
        });
      }

      if (lockRequiredFromDoc !== null && !out.some((r) => r.key === 'require_screen_token')) {
        out.push({
          key: 'require_screen_token',
          value: lockRequiredFromDoc,
          is_secret: false,
          description: 'Exigir clave de acceso para /obs/lyrics y /stage',
          updated_at: nowIso(),
        });
      }
      if (hasVerifier && !out.some((r) => r.key === 'screen_access_token')) {
        out.push({
          key: 'screen_access_token',
          value: '••••••••',
          is_secret: true,
          description: 'Clave protegida para pantallas OBS y Tarima',
          updated_at: nowIso(),
        });
      }
      return { handled: true, data: out as unknown as T };
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'settings');
    }
  }

  if (pathname === '/api/settings' && method === 'PUT') {
    await assertCloudPermission(currentUser, 'settings', 'edit', 'Solo un Administrador Total puede guardar la configuración global.');
    let updatedUiTheme: UiTheme | null = null;
    let updatedChurchName: string | null = null;
    try {
      const rawSettings = (jsonBody?.settings || {}) as Record<string, unknown>;
      const batch = writeBatch(db);

      const currentLockSnap = await getDoc(doc(db, 'settings', 'screen_lock')).catch(() => null);
      let existingRequired = false;
      let existingVerifier = '';
      if (currentLockSnap?.exists()) {
        try {
          const parsed = JSON.parse(String(currentLockSnap.data()?.value || '{}'));
          existingRequired = Boolean(parsed?.required);
          existingVerifier = String(parsed?.verifier || '');
        } catch {
          // ignore
        }
      }

      let nextRequired = existingRequired;
      let nextVerifier = existingVerifier;
      let lockTouched = false;

      if ('require_screen_token' in rawSettings) {
        nextRequired = String(rawSettings.require_screen_token) === 'true';
        lockTouched = true;
      }

      const rawToken = rawSettings.screen_access_token;
      if (typeof rawToken === 'string' && rawToken.trim() && rawToken.trim() !== '••••••••') {
        nextVerifier = await createScreenLockVerifier(rawToken.trim());
        lockTouched = true;
      }

      if (lockTouched && nextRequired && !nextVerifier) {
        throw new ApiError('Ingresa una clave de acceso de pantallas antes de activar la protección.', 400);
      }

      for (const [rawKey, rawVal] of Object.entries(rawSettings)) {
        const key = safeId(rawKey);
        if (key === 'screen_lock') continue;
        if (key === 'public_bootstrap' && 'church_name' in rawSettings) continue;
        const val = String(rawVal ?? '').slice(0, 1000);
        if (key === 'screen_access_token') {
          if (!val.trim() || val.trim() === '••••••••') continue;
          batch.set(doc(db, 'settings', 'screen_access_token'), {
            key: 'screen_access_token',
            value: nextVerifier,
            description: 'Verificador criptográfico SHA-256 de pantallas',
            updatedBy: currentUser.uid,
            updatedAt: serverTimestamp(),
          });
          continue;
        }
        if (key === 'cloud_sync_url' && val.trim() && !/^https?:\/\//i.test(val.trim())) {
          throw new ApiError('La URL del servidor remoto debe iniciar con https:// o http://.', 400);
        }
        if (key === 'ui_theme') {
          updatedUiTheme = val === 'minimalist' || val === 'colorful' ? val : 'original';
        }
        if (key === 'church_name') {
          updatedChurchName = val || 'Casa de Campeones';
        }
        batch.set(doc(db, 'settings', key), {
          key,
          value: key === 'ui_theme' && updatedUiTheme ? updatedUiTheme : key === 'require_screen_token' ? String(nextRequired) : val,
          description: '',
          updatedBy: currentUser.uid,
          updatedAt: serverTimestamp(),
        });
        if (key === 'church_name') {
          batch.set(doc(db, 'settings', 'public_bootstrap'), {
            key: 'public_bootstrap',
            value: updatedChurchName,
            description: 'Nombre oficial de la iglesia',
            updatedBy: currentUser.uid,
            updatedAt: serverTimestamp(),
          });
        }
      }

      if (lockTouched) {
        batch.set(doc(db, 'settings', 'screen_lock'), {
          key: 'screen_lock',
          value: JSON.stringify({ required: nextRequired, verifier: nextVerifier }),
          description: 'Estado y verificador SHA-256 de bloqueo de pantallas',
          updatedBy: currentUser.uid,
          updatedAt: serverTimestamp(),
        });
      }

      await batch.commit();
      if (updatedChurchName) {
        window.dispatchEvent(new CustomEvent('cdc-church-name', { detail: updatedChurchName }));
      }
      if (updatedUiTheme) {
        setCloudLiveUiTheme(updatedUiTheme);
        window.dispatchEvent(new CustomEvent('cdc-ui-theme', { detail: updatedUiTheme }));
        await dispatchCloudLiveEvent('projection:set', {});
      }
      await appendAuditLog(currentUser, 'UPDATE_SETTINGS', 'Settings', '', {
        keys: Object.keys(rawSettings),
      });
      return { handled: true, data: { ok: true, ...(updatedUiTheme ? { uiTheme: updatedUiTheme } : {}) } as unknown as T };
    } catch (err) {
      if (err instanceof ApiError) throw err;
      handleFirestoreError(err, OperationType.WRITE, 'settings');
    }
  }

  if (pathname === '/api/audit' && method === 'GET') {
    try {
      const snap = await getDocs(query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(80)));
      return {
        handled: true,
        data: snap.docs.map((d) => ({
          id: d.id,
          user_id: d.data().userId,
          user_email: d.data().actorName || '',
          action: d.data().action,
          entity_type: d.data().entityType,
          entity_id: d.data().entityId,
          details_json: JSON.stringify(d.data().details || {}),
          created_at: tsToIso(d.data().createdAt),
        })) as unknown as T,
      };
    } catch {
      try {
        const ownSnap = await getDocs(
          query(collection(db, 'auditLogs'), where('userId', '==', currentUser.uid), limit(50))
        );
        return {
          handled: true,
          data: ownSnap.docs
            .map((d) => ({
              id: d.id,
              user_id: d.data().userId,
              user_email: d.data().actorName || '',
              action: d.data().action,
              entity_type: d.data().entityType,
              entity_id: d.data().entityId,
              details_json: JSON.stringify(d.data().details || {}),
              created_at: tsToIso(d.data().createdAt),
            }))
            .sort((a, b) => b.created_at.localeCompare(a.created_at)) as unknown as T,
        };
      } catch {
        return { handled: true, data: [] as unknown as T };
      }
    }
  }

  return { handled: false };
}
