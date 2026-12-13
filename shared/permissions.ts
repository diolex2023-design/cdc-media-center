import type {
  AppModule,
  PermissionAction,
  RoleSlug,
  UserSessionInfo,
} from './types';

export const ALL_MODULES: AppModule[] = [
  'dashboard',
  'songs',
  'bibles',
  'presentations',
  'images',
  'videos',
  'announcements',
  'audio',
  'youtube',
  'drive',
  'events',
  'ministries',
  'users',
  'roles',
  'projection',
  'obs',
  'stage',
  'sync',
  'settings',
  'audit',
];

export const ALL_ACTIONS: PermissionAction[] = [
  'view',
  'create',
  'edit',
  'delete',
  'operate',
  'approve',
];

export interface RoleMetaSpec {
  slug: RoleSlug;
  name: string;
  description: string;
}

export const ROLE_META: RoleMetaSpec[] = [
  {
    slug: 'admin_total',
    name: 'Administrador Total',
    description: 'Control total del sistema, usuarios, roles y transmisión en vivo',
  },
  {
    slug: 'admin_limitado',
    name: 'Administrador Limitado',
    description: 'Gestión operativa sin modificar administradores totales ni roles críticos',
  },
  {
    slug: 'moderador',
    name: 'Moderador',
    description: 'Aprueba eventos, canciones y supervisa contenido de ministerios',
  },
  {
    slug: 'pastor',
    name: 'Pastor / Predicador',
    description: 'Acceso a eventos, biblias, presentaciones y notas en tarima',
  },
  {
    slug: 'lider_ministerio',
    name: 'Líder de Ministerio',
    description: 'Administra recursos, equipo y servicios de su ministerio',
  },
  {
    slug: 'operador_audiovisual',
    name: 'Operador Audiovisual',
    description: 'Opera proyección, OBS, tarima, canciones, audios y biblias en vivo',
  },
  {
    slug: 'colaborador',
    name: 'Colaborador',
    description: 'Visualización básica y apoyo en bibliotecas de canciones y biblias',
  },
];

export function isValidRoleSlug(value: unknown): value is RoleSlug {
  return typeof value === 'string' && ROLE_META.some((r) => r.slug === value);
}

export function buildDefaultPermissionsForRole(slug: RoleSlug): Record<string, PermissionAction[]> {
  const map: Record<string, PermissionAction[]> = {};

  if (slug === 'admin_total') {
    for (const mod of ALL_MODULES) map[mod] = [...ALL_ACTIONS];
    return map;
  }

  if (slug === 'admin_limitado') {
    for (const mod of ALL_MODULES) {
      if (mod === 'roles' || mod === 'settings') map[mod] = ['view'];
      else map[mod] = [...ALL_ACTIONS];
    }
    return map;
  }

  if (slug === 'moderador') {
    const mods: AppModule[] = [
      'dashboard',
      'songs',
      'bibles',
      'presentations',
      'images',
      'videos',
      'announcements',
      'audio',
      'youtube',
      'drive',
      'events',
      'ministries',
      'stage',
    ];
    for (const mod of mods) map[mod] = ['view', 'create', 'edit', 'approve'];
    map.stage = ['view', 'operate'];
    return map;
  }

  if (slug === 'pastor') {
    map.dashboard = ['view'];
    map.songs = ['view'];
    map.bibles = ['view', 'operate'];
    map.presentations = ['view', 'create', 'edit'];
    map.announcements = ['view'];
    map.events = ['view', 'approve'];
    map.ministries = ['view'];
    map.stage = ['view', 'operate'];
    return map;
  }

  if (slug === 'lider_ministerio') {
    for (const mod of [
      'dashboard',
      'songs',
      'presentations',
      'events',
      'ministries',
      'images',
      'videos',
      'announcements',
    ] as AppModule[]) {
      map[mod] = ['view', 'create', 'edit'];
    }
    map.bibles = ['view'];
    map.audio = ['view'];
    map.youtube = ['view'];
    map.stage = ['view'];
    return map;
  }

  if (slug === 'operador_audiovisual') {
    for (const mod of [
      'dashboard',
      'songs',
      'bibles',
      'presentations',
      'images',
      'videos',
      'announcements',
      'audio',
      'youtube',
      'drive',
      'events',
      'projection',
      'obs',
      'stage',
    ] as AppModule[]) {
      map[mod] = ['view', 'create', 'edit', 'operate'];
    }
    return map;
  }

  // colaborador
  for (const mod of ['dashboard', 'songs', 'bibles', 'announcements', 'events'] as AppModule[]) {
    map[mod] = ['view'];
  }
  return map;
}

export interface RoleSeedSpec extends RoleMetaSpec {
  grants: string[];
}

export function buildRoleSeedSpecs(): RoleSeedSpec[] {
  return ROLE_META.map((meta) => {
    const perms = buildDefaultPermissionsForRole(meta.slug);
    const grants: string[] = [];
    for (const [mod, actions] of Object.entries(perms)) {
      for (const act of actions) {
        grants.push(`${mod}:${act}`);
      }
    }
    return {
      ...meta,
      grants,
    };
  });
}

export function userHasPermission(
  user: UserSessionInfo | null | undefined,
  module: AppModule,
  action: PermissionAction
): boolean {
  if (!user) return false;
  if (user.roles.some((r) => r.slug === 'admin_total')) return true;
  const actions = user.permissions[module];
  if (Array.isArray(actions)) {
    return actions.includes(action);
  }
  if (module === 'announcements') {
    return (
      (user.permissions.images || []).includes(action) ||
      (user.permissions.videos || []).includes(action)
    );
  }
  return false;
}
