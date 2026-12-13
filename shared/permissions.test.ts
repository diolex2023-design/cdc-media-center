import { describe, expect, it } from 'vitest';
import {
  ALL_MODULES,
  ROLE_META,
  buildDefaultPermissionsForRole,
  buildRoleSeedSpecs,
  isValidRoleSlug,
  userHasPermission,
} from './permissions';
import type { UserSessionInfo } from './types';

function makeUser(slug: UserSessionInfo['roles'][number]['slug']): UserSessionInfo {
  const meta = ROLE_META.find((r) => r.slug === slug)!;
  return {
    id: `user-${slug}`,
    email: `${slug}@cdc.local`,
    displayName: meta.name,
    avatarUrl: '',
    roles: [{ id: `role-${slug}`, name: meta.name, slug }],
    ministries: [],
    permissions: buildDefaultPermissionsForRole(slug),
  };
}

describe('shared/permissions RBAC model', () => {
  it('validates known role slugs and rejects unknown values', () => {
    for (const meta of ROLE_META) {
      expect(isValidRoleSlug(meta.slug)).toBe(true);
    }
    expect(isValidRoleSlug('super_hacker')).toBe(false);
    expect(isValidRoleSlug(null)).toBe(false);
    expect(isValidRoleSlug(123)).toBe(false);
  });

  it('grants admin_total full permissions across every module', () => {
    const admin = makeUser('admin_total');
    for (const mod of ALL_MODULES) {
      expect(userHasPermission(admin, mod, 'view')).toBe(true);
      expect(userHasPermission(admin, mod, 'create')).toBe(true);
      expect(userHasPermission(admin, mod, 'edit')).toBe(true);
      expect(userHasPermission(admin, mod, 'delete')).toBe(true);
      expect(userHasPermission(admin, mod, 'operate')).toBe(true);
      expect(userHasPermission(admin, mod, 'approve')).toBe(true);
    }
  });

  it('restricts admin_limitado from mutating roles and settings', () => {
    const limited = makeUser('admin_limitado');
    expect(userHasPermission(limited, 'roles', 'view')).toBe(true);
    expect(userHasPermission(limited, 'roles', 'edit')).toBe(false);
    expect(userHasPermission(limited, 'settings', 'view')).toBe(true);
    expect(userHasPermission(limited, 'settings', 'delete')).toBe(false);
    expect(userHasPermission(limited, 'songs', 'delete')).toBe(true);
  });

  it('gives operador_audiovisual live control without admin user management', () => {
    const operator = makeUser('operador_audiovisual');
    expect(userHasPermission(operator, 'projection', 'operate')).toBe(true);
    expect(userHasPermission(operator, 'obs', 'operate')).toBe(true);
    expect(userHasPermission(operator, 'songs', 'edit')).toBe(true);
    expect(userHasPermission(operator, 'users', 'edit')).toBe(false);
    expect(userHasPermission(operator, 'roles', 'view')).toBe(false);
  });

  it('restricts colaborador to read-only access on core modules', () => {
    const colab = makeUser('colaborador');
    expect(userHasPermission(colab, 'songs', 'view')).toBe(true);
    expect(userHasPermission(colab, 'bibles', 'view')).toBe(true);
    expect(userHasPermission(colab, 'songs', 'create')).toBe(false);
    expect(userHasPermission(colab, 'projection', 'operate')).toBe(false);
    expect(userHasPermission(null, 'songs', 'view')).toBe(false);
  });

  it('generates module:action grant strings in buildRoleSeedSpecs', () => {
    const specs = buildRoleSeedSpecs();
    expect(specs.length).toBe(ROLE_META.length);
    const adminSpec = specs.find((s) => s.slug === 'admin_total');
    expect(adminSpec?.grants).toContain('projection:operate');
    expect(adminSpec?.grants).toContain('users:delete');
    expect(adminSpec?.grants).toContain('announcements:create');
  });

  it('supports announcements module permissions and falls back to images/videos for legacy roles', () => {
    const operator = makeUser('operador_audiovisual');
    expect(userHasPermission(operator, 'announcements', 'view')).toBe(true);
    expect(userHasPermission(operator, 'announcements', 'create')).toBe(true);

    const legacyOperator = makeUser('operador_audiovisual');
    delete legacyOperator.permissions.announcements;
    expect(userHasPermission(legacyOperator, 'announcements', 'create')).toBe(true);
  });
});
