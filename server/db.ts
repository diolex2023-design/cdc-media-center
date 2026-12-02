import {
  type DatabaseEntityName,
  type DatabaseEntityRowMap,
  DatabaseService,
  type DatabaseServiceOptions,
  nowIso,
  uuid,
} from './database.service';
import type { SqliteCompatibilityReport } from './schema';

export {
  DatabaseService,
  nowIso,
  uuid,
  type DatabaseEntityName,
  type DatabaseEntityRowMap,
  type DatabaseServiceOptions,
};

export const databaseService = new DatabaseService();

export const DATA_DIR = databaseService.dataDir;
export const UPLOADS_DIR = databaseService.uploadsDir;
export const db = databaseService.db;

export function initDatabase(): SqliteCompatibilityReport {
  return databaseService.initialize();
}

export function getSchemaCompatibilityReport(): SqliteCompatibilityReport {
  return databaseService.verifyCompatibility();
}

export function enqueueSync(
  entityType: DatabaseEntityName | string,
  entityId: string,
  operation: 'create' | 'update' | 'delete',
  payload: unknown,
  entityVersion = 1
): void {
  databaseService.enqueueSync(entityType, entityId, operation, payload, entityVersion);
}

export function writeAuditLog(
  userId: string | null,
  userEmail: string,
  action: string,
  entityType: DatabaseEntityName | string,
  entityId = '',
  details: Record<string, unknown> = {},
  ipAddress = ''
): void {
  databaseService.writeAuditLog(userId, userEmail, action, entityType, entityId, details, ipAddress);
}
