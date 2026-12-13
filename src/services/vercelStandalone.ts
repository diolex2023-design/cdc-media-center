import type { UiTheme } from '../../shared/types';
import { ApiError } from './api';
import { handleStandaloneAdminRoute } from './standalone/adminRoutes';
import { handleStandaloneContentRoute } from './standalone/contentRoutes';
import {
  dispatchStandaloneLiveEvent,
  getStandaloneLiveState,
  subscribeStandaloneLive,
} from './standalone/live';
import {
  addAudit,
  buildUserSessionInfo,
  hashPasswordWeb,
  issueSessionToken,
  loadDb,
  resolveUserFromHeaders,
  saveDb,
  verifyPasswordWeb,
} from './standalone/storage';
import { STANDALONE_SESSION_KEY, nowIso, uuid, type StandaloneRouteContext } from './standalone/types';

export {
  dispatchStandaloneLiveEvent,
  getStandaloneLiveState,
  subscribeStandaloneLive,
};

let standaloneActive = false;

export function isStandaloneBrowserMode(): boolean {
  return standaloneActive;
}

export function setStandaloneBrowserMode(enabled: boolean): void {
  standaloneActive = enabled;
}

export async function handleStandaloneApiRequest<T = any>(url: string, options: RequestInit = {}): Promise<T> {
  const db = await loadDb();
  const method = (options.method || 'GET').toUpperCase();
  const parsedUrl = new URL(url, 'http://localhost');
  const pathname = parsedUrl.pathname;
  const query = parsedUrl.searchParams;
  const user = resolveUserFromHeaders(db, options.headers);

  let jsonBody: Record<string, unknown> = {};
  if (options.body && typeof options.body === 'string') {
    try {
      const parsed = JSON.parse(options.body);
      if (parsed && typeof parsed === 'object') {
        jsonBody = parsed as Record<string, unknown>;
      }
    } catch {
      jsonBody = {};
    }
  }

  // ---- HEALTH & AUTH ----
  if (pathname === '/api/health') {
    return { ok: true, mode: 'vercel-standalone', time: nowIso() } as unknown as T;
  }

  if (pathname === '/api/auth/bootstrap-status') {
    return {
      needsBootstrap: db.users.length === 0,
      hasEnvPasscode: false,
      churchName: db.settings.church_name?.value || 'Casa de Campeones',
      uiTheme: (db.settings.ui_theme?.value as UiTheme) || 'original',
      standaloneMode: true,
    } as unknown as T;
  }

  if (pathname === '/api/auth/bootstrap' && method === 'POST') {
    if (db.users.length > 0) throw new ApiError('El sistema ya cuenta con un administrador.', 409);
    const email = String(jsonBody.email || '').trim().toLowerCase();
    const displayName = String(jsonBody.displayName || 'Administrador').trim();
    const password = String(jsonBody.password || '');
    if (!email || password.length < 6) throw new ApiError('Correo válido y contraseña de al menos 6 caracteres.', 400);

    const adminRole = db.roles.find((r) => r.slug === 'admin_total');
    if (!adminRole) throw new ApiError('No se encontró el rol admin_total.', 500);

    const uid = uuid();
    const ts = nowIso();
    db.users.push({
      id: uid,
      email,
      password_hash: await hashPasswordWeb(password),
      display_name: displayName,
      phone: '',
      is_active: 1,
      created_at: ts,
      updated_at: ts,
    });
    db.userRoles.push({ id: uuid(), user_id: uid, role_id: adminRole.id, deleted_at: null });
    const sessionUser = buildUserSessionInfo(db, uid)!;
    addAudit(db, sessionUser, 'BOOTSTRAP_ADMIN', 'Users', uid, { email });
    await saveDb(db);
    return { token: issueSessionToken(uid), user: sessionUser } as unknown as T;
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const email = String(jsonBody.email || '').trim().toLowerCase();
    const password = String(jsonBody.password || '');
    const found = db.users.find((u) => u.email === email && u.is_active === 1);
    if (!found || !(await verifyPasswordWeb(password, found.password_hash))) {
      throw new ApiError('Credenciales inválidas.', 401);
    }
    const sessionUser = buildUserSessionInfo(db, found.id)!;
    addAudit(db, sessionUser, 'LOGIN', 'Users', found.id, { email });
    await saveDb(db);
    return { token: issueSessionToken(found.id), user: sessionUser } as unknown as T;
  }

  if (pathname === '/api/auth/dev-pin' && method === 'POST') {
    const pin = String(jsonBody.pin || '').trim();
    if (pin !== '7777' && pin !== '1234' && pin !== 'CDC2026') {
      throw new ApiError('PIN de soporte técnico inválido (prueba con 7777).', 401);
    }
    const devEmail = 'soporte.dev@cdc.local';
    let user = db.users.find((u) => u.email === devEmail && u.is_active === 1);
    if (!user) {
      const uid = uuid();
      const ts = nowIso();
      const passwordHash = await hashPasswordWeb('dev_pin_secure_2026');
      db.users.push({
        id: uid,
        email: devEmail,
        password_hash: passwordHash,
        display_name: 'Soporte Técnico / Desarrollador',
        phone: '',
        is_active: 1,
        created_at: ts,
        updated_at: ts,
      });
      let adminRole = db.roles.find((r) => r.slug === 'admin_total');
      if (!adminRole) {
        adminRole = {
          id: uuid(),
          slug: 'admin_total',
          name: 'Administrador Total',
          description: 'Total',
          is_system: 1,
          created_at: ts,
          updated_at: ts,
        };
        db.roles.push(adminRole);
      }
      db.userRoles.push({ id: uuid(), user_id: uid, role_id: adminRole!.id, deleted_at: null });
      user = db.users.find((u) => u.email === devEmail)!;
    }
    const sessionUser = buildUserSessionInfo(db, user.id)!;
    addAudit(db, sessionUser, 'DEV_PIN_LOGIN', 'Users', user.id, {});
    await saveDb(db);
    return { token: issueSessionToken(user.id), user: sessionUser } as unknown as T;
  }

  if (pathname === '/api/auth/register' && method === 'POST') {
    const email = String(jsonBody.email || '').trim().toLowerCase();
    const displayName = String(jsonBody.displayName || '').trim() || email.split('@')[0];
    const password = String(jsonBody.password || '');
    if (!email || password.length < 6) throw new ApiError('Datos inválidos para registro.', 400);
    if (db.users.some((u) => u.email === email)) throw new ApiError('Este correo ya está registrado.', 409);

    const role = db.roles.find((r) => r.slug === 'colaborador') || db.roles[0];
    const uid = uuid();
    const ts = nowIso();
    db.users.push({
      id: uid,
      email,
      password_hash: await hashPasswordWeb(password),
      display_name: displayName,
      phone: '',
      is_active: 1,
      created_at: ts,
      updated_at: ts,
    });
    if (role) db.userRoles.push({ id: uuid(), user_id: uid, role_id: role.id, deleted_at: null });
    const sessionUser = buildUserSessionInfo(db, uid)!;
    addAudit(db, sessionUser, 'REGISTER_USER', 'Users', uid, { email });
    await saveDb(db);
    return { token: issueSessionToken(uid), user: sessionUser } as unknown as T;
  }

  if (pathname === '/api/auth/me') {
    if (!user) throw new ApiError('No autenticado.', 401);
    return { user } as unknown as T;
  }

  if (pathname === '/api/auth/logout') {
    try {
      sessionStorage.removeItem(STANDALONE_SESSION_KEY);
    } catch {
      // ignore
    }
    return { ok: true } as unknown as T;
  }

  if (!user) throw new ApiError('Sesión requerida.', 401);

  const ctx: StandaloneRouteContext = {
    db,
    method,
    pathname,
    query,
    user,
    options,
    jsonBody,
  };

  const contentRes = await handleStandaloneContentRoute<T>(ctx);
  if (contentRes.handled) return contentRes.data;

  const adminRes = await handleStandaloneAdminRoute<T>(ctx);
  if (adminRes.handled) return adminRes.data;

  throw new ApiError(`Ruta no soportada en modo web autónomo: ${pathname}`, 404);
}
