import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { AppModule, PermissionAction, RoleSlug } from '../shared/types';
import { BIBLE_VERSIONS_CATALOG, CANONICAL_BIBLE_BOOKS } from '../shared/bibleCatalog';
import { encryptSecret } from './crypto';
import {
  type AuditLogRow,
  type AudioOutputRow,
  type AudioPlayerRow,
  type AudioPlaylistRow,
  type AudioQueueRow,
  type AudioSessionRow,
  type BibleBookRow,
  type BibleVerseRow,
  type BibleVersionRow,
  type DriveConnectionRow,
  type EventItemRow,
  type EventMemberRow,
  type EventRow,
  type MediaAssetRow,
  type MinistryMemberRow,
  type MinistryRow,
  type ObsSessionRow,
  type ObsTemplateRow,
  type PermissionRow,
  type PlaylistItemRow,
  type PlaylistRow,
  type PresentationRow,
  type ProfileRow,
  type RolePermissionRow,
  type RoleRow,
  SQLITE_ENTITY_REGISTRY,
  type SettingRow,
  type SlideRow,
  type SongRow,
  type SongSectionRow,
  type SqliteCompatibilityReport,
  type StageLayoutRow,
  type StageMessageRow,
  type StageSessionRow,
  type StageTimerRow,
  type SyncQueueRow,
  type UserRoleRow,
  type UserRow,
  verifySqliteCompatibility,
} from './schema';

export interface DatabaseEntityRowMap {
  Users: UserRow;
  Profiles: ProfileRow;
  Roles: RoleRow;
  Permissions: PermissionRow;
  RolePermissions: RolePermissionRow;
  UserRoles: UserRoleRow;
  Ministries: MinistryRow;
  MinistryMembers: MinistryMemberRow;
  Events: EventRow;
  EventMembers: EventMemberRow;
  EventItems: EventItemRow;
  Songs: SongRow;
  SongSections: SongSectionRow;
  BibleVersions: BibleVersionRow;
  BibleBooks: BibleBookRow;
  BibleVerses: BibleVerseRow;
  Presentations: PresentationRow;
  Slides: SlideRow;
  MediaAssets: MediaAssetRow;
  Playlists: PlaylistRow;
  PlaylistItems: PlaylistItemRow;
  ObsTemplates: ObsTemplateRow;
  ObsSessions: ObsSessionRow;
  StageLayouts: StageLayoutRow;
  StageMessages: StageMessageRow;
  StageSessions: StageSessionRow;
  StageTimers: StageTimerRow;
  AudioPlayers: AudioPlayerRow;
  AudioOutputs: AudioOutputRow;
  AudioPlaylists: AudioPlaylistRow;
  AudioQueue: AudioQueueRow;
  AudioSessions: AudioSessionRow;
  DriveConnections: DriveConnectionRow;
  SyncQueue: SyncQueueRow;
  AuditLogs: AuditLogRow;
  Settings: SettingRow;
}

export type DatabaseEntityName = keyof DatabaseEntityRowMap;

export interface DatabaseServiceOptions {
  dataDir?: string;
  uploadsDir?: string;
  dbFileName?: string;
  dbPath?: string;
}

export const nowIso = (): string => new Date().toISOString();
export const uuid = (): string => crypto.randomUUID();

const ALL_MODULES: AppModule[] = [
  'dashboard',
  'songs',
  'bibles',
  'presentations',
  'images',
  'videos',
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

const ALL_ACTIONS: PermissionAction[] = ['view', 'create', 'edit', 'delete', 'operate', 'approve'];

const ALLOWED_ENTITY_MAP = new Map(SQLITE_ENTITY_REGISTRY.map((spec) => [spec.table as DatabaseEntityName, spec]));

export class DatabaseService {
  public readonly dataDir: string;
  public readonly uploadsDir: string;
  public readonly dbPath: string;
  private readonly connection: Database.Database;
  private initialized = false;
  private lastReport: SqliteCompatibilityReport | null = null;

  constructor(options: DatabaseServiceOptions = {}) {
    this.dataDir = path.resolve(
      options.dataDir || process.env.CDC_DATA_DIR || path.resolve(process.cwd(), 'data')
    );
    this.uploadsDir = path.resolve(
      options.uploadsDir || process.env.CDC_UPLOADS_DIR || path.resolve(this.dataDir, 'uploads')
    );

    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.uploadsDir, { recursive: true });

    if (options.dbPath) {
      this.dbPath = options.dbPath === ':memory:' ? ':memory:' : path.resolve(options.dbPath);
    } else {
      const safeFileName = path.basename(options.dbFileName || 'cdc-media.db');
      const resolved = path.resolve(this.dataDir, safeFileName);
      if (!resolved.startsWith(this.dataDir + path.sep)) {
        throw new Error('Ruta de base de datos SQLite fuera del directorio permitido.');
      }
      this.dbPath = resolved;
    }

    this.connection = new Database(this.dbPath);
    this.configurePragmas();
  }

  public get db(): Database.Database {
    return this.connection;
  }

  public isInitialized(): boolean {
    return this.initialized;
  }

  private configurePragmas(): void {
    this.connection.pragma('journal_mode = WAL');
    this.connection.pragma('foreign_keys = ON');
    this.connection.pragma('synchronous = NORMAL');
    this.connection.pragma('busy_timeout = 5000');
    this.connection.pragma('temp_store = MEMORY');
  }

  /**
   * Initializes all 36 SQLite tables, relational indexes, initial domain seed data,
   * and verifies local engine compatibility.
   */
  public initialize(): SqliteCompatibilityReport {
    this.createTables();
    this.ensureSlideColumns();
    this.createIndexes();
    this.seedInitialData();
    this.ensureExpandedBibleCatalog();
    this.ensureCustomBackgrounds();
    this.initialized = true;
    this.lastReport = this.verifyCompatibility();

    if (!this.lastReport.ok) {
      console.warn('[DatabaseService Compatibility Warning]', {
        missingTables: this.lastReport.missingTables,
        missingColumns: this.lastReport.missingColumns,
        integrity: this.lastReport.integrity,
      });
    }

    return this.lastReport;
  }

  public verifyCompatibility(): SqliteCompatibilityReport {
    this.lastReport = verifySqliteCompatibility(this.connection);
    return this.lastReport;
  }

  public getLastReport(): SqliteCompatibilityReport {
    return this.lastReport ?? this.verifyCompatibility();
  }

  public createTables(): void {
    this.connection.exec(`
      CREATE TABLE IF NOT EXISTS Users (
        id TEXT PRIMARY KEY,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        is_active INTEGER NOT NULL DEFAULT 1,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS Profiles (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        phone TEXT DEFAULT '',
        avatar_url TEXT DEFAULT '',
        preferred_surface TEXT DEFAULT '/',
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        FOREIGN KEY (user_id) REFERENCES Users(id)
      );

      CREATE TABLE IF NOT EXISTS Roles (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        description TEXT DEFAULT '',
        is_system INTEGER NOT NULL DEFAULT 1,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS Permissions (
        id TEXT PRIMARY KEY,
        module TEXT NOT NULL,
        action TEXT NOT NULL,
        description TEXT DEFAULT '',
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        UNIQUE(module, action)
      );

      CREATE TABLE IF NOT EXISTS RolePermissions (
        id TEXT PRIMARY KEY,
        role_id TEXT NOT NULL,
        permission_id TEXT NOT NULL,
        scope_ministry_id TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        UNIQUE(role_id, permission_id),
        FOREIGN KEY (role_id) REFERENCES Roles(id),
        FOREIGN KEY (permission_id) REFERENCES Permissions(id)
      );

      CREATE TABLE IF NOT EXISTS UserRoles (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        role_id TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        UNIQUE(user_id, role_id),
        FOREIGN KEY (user_id) REFERENCES Users(id),
        FOREIGN KEY (role_id) REFERENCES Roles(id)
      );

      CREATE TABLE IF NOT EXISTS Ministries (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT DEFAULT '',
        leader_user_id TEXT,
        color_hex TEXT DEFAULT '#06B6D4',
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS MinistryMembers (
        id TEXT PRIMARY KEY,
        ministry_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        member_role TEXT NOT NULL DEFAULT 'Integrante',
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        UNIQUE(ministry_id, user_id),
        FOREIGN KEY (ministry_id) REFERENCES Ministries(id),
        FOREIGN KEY (user_id) REFERENCES Users(id)
      );

      CREATE TABLE IF NOT EXISTS Events (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        event_date TEXT NOT NULL,
        event_time TEXT NOT NULL,
        ministry_id TEXT,
        responsible_user_id TEXT,
        status TEXT NOT NULL DEFAULT 'draft',
        screen_config_json TEXT DEFAULT '{}',
        audio_config_json TEXT DEFAULT '{}',
        notes TEXT DEFAULT '',
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS EventMembers (
        id TEXT PRIMARY KEY,
        event_id TEXT NOT NULL,
        user_id TEXT,
        member_name TEXT NOT NULL,
        role_label TEXT NOT NULL DEFAULT 'Equipo',
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        FOREIGN KEY (event_id) REFERENCES Events(id)
      );

      CREATE TABLE IF NOT EXISTS EventItems (
        id TEXT PRIMARY KEY,
        event_id TEXT NOT NULL,
        item_type TEXT NOT NULL,
        reference_id TEXT,
        title TEXT NOT NULL,
        subtitle TEXT DEFAULT '',
        payload_json TEXT DEFAULT '{}',
        sort_order INTEGER NOT NULL DEFAULT 0,
        duration_sec INTEGER DEFAULT 0,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        FOREIGN KEY (event_id) REFERENCES Events(id)
      );

      CREATE TABLE IF NOT EXISTS Songs (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        author TEXT DEFAULT '',
        musical_key TEXT DEFAULT 'C',
        bpm INTEGER DEFAULT 72,
        category TEXT DEFAULT 'Adoración',
        background_url TEXT DEFAULT '',
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS SongSections (
        id TEXT PRIMARY KEY,
        song_id TEXT NOT NULL,
        section_type TEXT NOT NULL,
        label TEXT NOT NULL,
        lyrics TEXT NOT NULL,
        chords TEXT DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 0,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        FOREIGN KEY (song_id) REFERENCES Songs(id)
      );

      CREATE TABLE IF NOT EXISTS BibleVersions (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'es',
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS BibleBooks (
        id TEXT PRIMARY KEY,
        version_id TEXT NOT NULL,
        name TEXT NOT NULL,
        short_name TEXT NOT NULL,
        testament TEXT NOT NULL DEFAULT 'NT',
        book_order INTEGER NOT NULL,
        chapters_count INTEGER NOT NULL DEFAULT 1,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        FOREIGN KEY (version_id) REFERENCES BibleVersions(id)
      );

      CREATE TABLE IF NOT EXISTS BibleVerses (
        id TEXT PRIMARY KEY,
        version_id TEXT NOT NULL,
        book_id TEXT NOT NULL,
        chapter INTEGER NOT NULL,
        verse INTEGER NOT NULL,
        text TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        FOREIGN KEY (version_id) REFERENCES BibleVersions(id),
        FOREIGN KEY (book_id) REFERENCES BibleBooks(id)
      );

      CREATE TABLE IF NOT EXISTS Presentations (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        description TEXT DEFAULT '',
        aspect_ratio TEXT DEFAULT '16:9',
        ministry_id TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS Slides (
        id TEXT PRIMARY KEY,
        presentation_id TEXT NOT NULL,
        title TEXT DEFAULT '',
        body TEXT NOT NULL,
        notes TEXT DEFAULT '',
        background_url TEXT DEFAULT '',
        layout_type TEXT DEFAULT 'center',
        render_mode TEXT DEFAULT 'text',
        slide_image_url TEXT DEFAULT '',
        canvas_json TEXT DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 0,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        FOREIGN KEY (presentation_id) REFERENCES Presentations(id)
      );

      CREATE TABLE IF NOT EXISTS MediaAssets (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        media_type TEXT NOT NULL,
        source_type TEXT NOT NULL DEFAULT 'local',
        url TEXT NOT NULL,
        mime_type TEXT DEFAULT '',
        file_size INTEGER DEFAULT 0,
        duration_sec INTEGER DEFAULT 0,
        category TEXT DEFAULT 'general',
        tags TEXT DEFAULT '',
        drive_file_id TEXT DEFAULT '',
        youtube_id TEXT DEFAULT '',
        offline_cached INTEGER NOT NULL DEFAULT 1,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS Playlists (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT DEFAULT '',
        playlist_type TEXT NOT NULL DEFAULT 'media',
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS PlaylistItems (
        id TEXT PRIMARY KEY,
        playlist_id TEXT NOT NULL,
        media_asset_id TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        FOREIGN KEY (playlist_id) REFERENCES Playlists(id)
      );

      CREATE TABLE IF NOT EXISTS ObsTemplates (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        style_json TEXT NOT NULL,
        is_default INTEGER NOT NULL DEFAULT 0,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS ObsSessions (
        id TEXT PRIMARY KEY,
        template_id TEXT,
        is_visible INTEGER NOT NULL DEFAULT 1,
        active_content_json TEXT DEFAULT '{}',
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS StageLayouts (
        id TEXT PRIMARY KEY,
        profile_key TEXT NOT NULL,
        name TEXT NOT NULL,
        config_json TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS StageMessages (
        id TEXT PRIMARY KEY,
        message_text TEXT NOT NULL,
        sender_user_id TEXT,
        sender_name TEXT NOT NULL,
        priority TEXT NOT NULL DEFAULT 'normal',
        target_profile TEXT NOT NULL DEFAULT 'all',
        requires_ack INTEGER NOT NULL DEFAULT 1,
        acked_by_json TEXT NOT NULL DEFAULT '[]',
        acked_at TEXT,
        is_active INTEGER NOT NULL DEFAULT 1,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS StageSessions (
        id TEXT PRIMARY KEY,
        active_profile TEXT NOT NULL DEFAULT 'pastor',
        state_json TEXT DEFAULT '{}',
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS StageTimers (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        mode TEXT NOT NULL DEFAULT 'countdown',
        duration_sec INTEGER NOT NULL DEFAULT 300,
        remaining_sec INTEGER NOT NULL DEFAULT 300,
        running INTEGER NOT NULL DEFAULT 0,
        started_at TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS AudioPlayers (
        id TEXT PRIMARY KEY,
        deck TEXT NOT NULL UNIQUE,
        volume INTEGER NOT NULL DEFAULT 80,
        muted INTEGER NOT NULL DEFAULT 0,
        loop_enabled INTEGER NOT NULL DEFAULT 0,
        continuous_enabled INTEGER NOT NULL DEFAULT 1,
        fade_ms INTEGER NOT NULL DEFAULT 1200,
        output_id TEXT DEFAULT 'default',
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS AudioOutputs (
        id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL,
        label TEXT NOT NULL,
        platform TEXT NOT NULL DEFAULT 'Windows / WebAudio',
        is_default INTEGER NOT NULL DEFAULT 0,
        assigned_deck TEXT DEFAULT '',
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS AudioPlaylists (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'ambiental',
        description TEXT DEFAULT '',
        items_json TEXT NOT NULL DEFAULT '[]',
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS AudioQueue (
        id TEXT PRIMARY KEY,
        deck TEXT NOT NULL,
        media_asset_id TEXT,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS AudioSessions (
        id TEXT PRIMARY KEY,
        deck TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'stopped',
        current_track_json TEXT DEFAULT '{}',
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS DriveConnections (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        account_email TEXT NOT NULL,
        folder_id TEXT DEFAULT 'root',
        folder_name TEXT DEFAULT 'Mi Unidad',
        status TEXT NOT NULL DEFAULT 'connected',
        last_sync_at TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS SyncQueue (
        id TEXT PRIMARY KEY,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        operation TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        entity_version INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'pending',
        conflict_info TEXT DEFAULT '',
        synced_at TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS AuditLogs (
        id TEXT PRIMARY KEY,
        user_id TEXT,
        user_email TEXT DEFAULT '',
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT DEFAULT '',
        details_json TEXT DEFAULT '{}',
        ip_address TEXT DEFAULT '',
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE TABLE IF NOT EXISTS Settings (
        id TEXT PRIMARY KEY,
        key TEXT NOT NULL UNIQUE,
        value_encrypted TEXT NOT NULL,
        is_secret INTEGER NOT NULL DEFAULT 0,
        description TEXT DEFAULT '',
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );
    `);
  }

  public createIndexes(): void {
    this.connection.exec(`
      CREATE INDEX IF NOT EXISTS idx_role_permissions_role ON RolePermissions(role_id, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_user_roles_user ON UserRoles(user_id, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_ministry_members_ministry ON MinistryMembers(ministry_id, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_events_schedule ON Events(event_date, event_time, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_event_members_event ON EventMembers(event_id, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_event_items_order ON EventItems(event_id, sort_order, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_songs_title ON Songs(title, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_song_sections_order ON SongSections(song_id, sort_order, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_bible_books_order ON BibleBooks(version_id, book_order, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_bible_verses_lookup ON BibleVerses(version_id, book_id, chapter, verse, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_slides_order ON Slides(presentation_id, sort_order, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_media_assets_type ON MediaAssets(media_type, deleted_at, created_at);
      CREATE INDEX IF NOT EXISTS idx_playlist_items_order ON PlaylistItems(playlist_id, sort_order, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_stage_messages_active ON StageMessages(is_active, created_at, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_audio_queue_deck ON AudioQueue(deck, sort_order, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_drive_connections_user ON DriveConnections(user_id, deleted_at);
      CREATE INDEX IF NOT EXISTS idx_sync_queue_status ON SyncQueue(status, created_at);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON AuditLogs(created_at DESC);
    `);
  }

  private ensureSlideColumns(): void {
    const cols = (this.connection.prepare(`PRAGMA table_info("Slides")`).all() as { name: string }[]).map(
      (c) => c.name
    );
    if (!cols.includes('render_mode')) {
      this.connection.exec(`ALTER TABLE Slides ADD COLUMN render_mode TEXT DEFAULT 'text'`);
    }
    if (!cols.includes('slide_image_url')) {
      this.connection.exec(`ALTER TABLE Slides ADD COLUMN slide_image_url TEXT DEFAULT ''`);
    }
    if (!cols.includes('canvas_json')) {
      this.connection.exec(`ALTER TABLE Slides ADD COLUMN canvas_json TEXT DEFAULT ''`);
    }
  }

  public transaction<T>(fn: () => T): T {
    const runTx = this.connection.transaction(fn);
    return runTx();
  }

  private assertEntityTable(table: DatabaseEntityName) {
    const spec = ALLOWED_ENTITY_MAP.get(table);
    if (!spec) {
      throw new Error(`Entidad SQLite no registrada: ${String(table)}`);
    }
    return spec;
  }

  public validateRow<K extends DatabaseEntityName>(table: K, row: unknown): DatabaseEntityRowMap[K] {
    const spec = this.assertEntityTable(table);
    return spec.schema.parse(row) as DatabaseEntityRowMap[K];
  }

  public findActiveById<K extends DatabaseEntityName>(table: K, id: string): DatabaseEntityRowMap[K] | undefined {
    const spec = this.assertEntityTable(table);
    const row = this.connection
      .prepare(`SELECT * FROM "${spec.table}" WHERE id = ? AND deleted_at IS NULL`)
      .get(id);
    if (!row) return undefined;
    return spec.schema.parse(row) as DatabaseEntityRowMap[K];
  }

  public listActive<K extends DatabaseEntityName>(table: K, limit = 500): DatabaseEntityRowMap[K][] {
    const spec = this.assertEntityTable(table);
    const safeLimit = Math.max(1, Math.min(5000, Math.floor(limit)));
    const rows = this.connection
      .prepare(`SELECT * FROM "${spec.table}" WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT ?`)
      .all(safeLimit);
    return rows.map((r) => spec.schema.parse(r) as DatabaseEntityRowMap[K]);
  }

  public enqueueSync(
    entityType: DatabaseEntityName | string,
    entityId: string,
    operation: 'create' | 'update' | 'delete',
    payload: unknown,
    entityVersion = 1
  ): void {
    const ts = nowIso();
    this.connection
      .prepare(
        `INSERT INTO SyncQueue (id, entity_type, entity_id, operation, payload_json, entity_version, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
      )
      .run(uuid(), entityType, entityId, operation, JSON.stringify(payload), entityVersion, ts, ts);
  }

  public writeAuditLog(
    userId: string | null,
    userEmail: string,
    action: string,
    entityType: DatabaseEntityName | string,
    entityId = '',
    details: Record<string, unknown> = {},
    ipAddress = ''
  ): void {
    const ts = nowIso();
    this.connection
      .prepare(
        `INSERT INTO AuditLogs (id, user_id, user_email, action, entity_type, entity_id, details_json, ip_address, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(uuid(), userId, userEmail, action, entityType, entityId, JSON.stringify(details), ipAddress, ts, ts);
  }

  public close(): void {
    if (this.connection.open) {
      this.connection.pragma('wal_checkpoint(PASSIVE)');
      this.connection.close();
    }
  }

  public seedInitialData(): void {
    const roleCount = (this.connection.prepare('SELECT COUNT(*) as c FROM Roles').get() as { c: number }).c;
    if (roleCount > 0) return;

    const ts = nowIso();

    this.transaction(() => {
      // 1. Seed Permissions
      const permMap = new Map<string, string>();
      const insertPerm = this.connection.prepare(
        `INSERT INTO Permissions (id, module, action, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`
      );
      for (const mod of ALL_MODULES) {
        for (const act of ALL_ACTIONS) {
          const id = uuid();
          permMap.set(`${mod}:${act}`, id);
          insertPerm.run(id, mod, act, `${act} en ${mod}`, ts, ts);
        }
      }

      // 2. Seed 7 Roles from Specification v1.1 Section 7
      const rolesData: { slug: RoleSlug; name: string; desc: string; grants: string[] }[] = [
        {
          slug: 'admin_total',
          name: 'Administrador total',
          desc: 'Control absoluto de todos los módulos, seguridad, respaldos, roles y operación en vivo.',
          grants: ALL_MODULES.flatMap((m) => ALL_ACTIONS.map((a) => `${m}:${a}`)),
        },
        {
          slug: 'admin_limitado',
          name: 'Administrador limitado',
          desc: 'Gestión operativa y administrativa sin acceso a alteración de roles críticos ni auditoría.',
          grants: ALL_MODULES.filter((m) => m !== 'roles' && m !== 'settings').flatMap((m) =>
            ALL_ACTIONS.map((a) => `${m}:${a}`)
          ),
        },
        {
          slug: 'moderador',
          name: 'Moderador',
          desc: 'Aprueba eventos, revisa bibliotecas, coordina ministerios y supervisa contenidos.',
          grants: [
            'dashboard:view', 'songs:view', 'songs:create', 'songs:edit', 'songs:approve',
            'bibles:view', 'presentations:view', 'presentations:edit', 'presentations:approve',
            'images:view', 'videos:view', 'audio:view', 'youtube:view', 'drive:view',
            'events:view', 'events:create', 'events:edit', 'events:approve',
            'ministries:view', 'ministries:edit', 'stage:view', 'stage:operate',
          ],
        },
        {
          slug: 'pastor',
          name: 'Pastor',
          desc: 'Consulta eventos, Biblias, presentaciones, notas y usa Pantalla de Tarima con perfil pastoral.',
          grants: [
            'dashboard:view', 'songs:view', 'bibles:view', 'bibles:operate',
            'presentations:view', 'presentations:create', 'presentations:edit',
            'events:view', 'events:approve', 'ministries:view',
            'stage:view', 'stage:operate',
          ],
        },
        {
          slug: 'lider_ministerio',
          name: 'Líder de ministerio',
          desc: 'Administra su ministerio, equipo, canciones y planifica servicios asignados.',
          grants: [
            'dashboard:view', 'songs:view', 'songs:create', 'songs:edit',
            'bibles:view', 'presentations:view', 'presentations:create', 'presentations:edit',
            'images:view', 'images:create', 'videos:view', 'audio:view', 'youtube:view',
            'events:view', 'events:create', 'events:edit', 'ministries:view', 'ministries:edit',
            'stage:view',
          ],
        },
        {
          slug: 'operador_audiovisual',
          name: 'Operador audiovisual',
          desc: 'Opera proyección, Transmisión OBS, Pantalla de Tarima, mensajes a tarima y doble reproductor de audio.',
          grants: [
            'dashboard:view',
            'songs:view', 'songs:create', 'songs:edit', 'songs:operate',
            'bibles:view', 'bibles:operate',
            'presentations:view', 'presentations:create', 'presentations:edit', 'presentations:operate',
            'images:view', 'images:create', 'images:operate',
            'videos:view', 'videos:create', 'videos:operate',
            'audio:view', 'audio:create', 'audio:operate',
            'youtube:view', 'youtube:create', 'youtube:operate',
            'drive:view', 'drive:operate',
            'events:view', 'events:operate',
            'projection:view', 'projection:operate',
            'obs:view', 'obs:edit', 'obs:operate',
            'stage:view', 'stage:operate',
            'sync:view', 'sync:operate',
          ],
        },
        {
          slug: 'colaborador',
          name: 'Colaborador',
          desc: 'Prepara letras, diapositivas y consulta servicios sin alterar configuraciones en vivo.',
          grants: [
            'dashboard:view', 'songs:view', 'songs:create',
            'bibles:view', 'presentations:view', 'presentations:create',
            'images:view', 'events:view', 'ministries:view', 'stage:view',
          ],
        },
      ];

      const insertRole = this.connection.prepare(
        `INSERT INTO Roles (id, slug, name, description, is_system, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)`
      );
      const insertRP = this.connection.prepare(
        `INSERT INTO RolePermissions (id, role_id, permission_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`
      );

      for (const r of rolesData) {
        const rid = uuid();
        insertRole.run(rid, r.slug, r.name, r.desc, ts, ts);
        for (const grant of r.grants) {
          const pid = permMap.get(grant);
          if (pid) insertRP.run(uuid(), rid, pid, ts, ts);
        }
      }

      // 3. Seed Ministries
      const minWorshipId = uuid();
      const minMediaId = uuid();
      const minYouthId = uuid();
      const minPastoralId = uuid();
      const insertMin = this.connection.prepare(
        `INSERT INTO Ministries (id, name, description, color_hex, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`
      );
      insertMin.run(minWorshipId, 'Alabanza y Adoración', 'Músicos, voces y dirección musical de Casa de Campeones.', '#F59E0B', ts, ts);
      insertMin.run(minMediaId, 'Producción Audiovisual', 'Proyección, transmisión OBS, iluminación, cámaras y sonido.', '#06B6D4', ts, ts);
      insertMin.run(minYouthId, 'Jóvenes Casa de Campeones', 'Reuniones juveniles, discipulado y eventos especiales.', '#10B981', ts, ts);
      insertMin.run(minPastoralId, 'Ministerio Pastoral', 'Predicación, consejería y dirección espiritual de la iglesia.', '#8B5CF6', ts, ts);

      // 4. Seed Bundled Gemini Backdrops & Media Assets
      const bgWorship = '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif';
      const bgCyan = '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__1__e4f6adaf.jfif';
      const bgScripture = '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__2__c2145bbb.jfif';
      const bgWelcome = '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif';
      const bgPrayer = '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__3__7f1715bc.jfif';

      const insertMedia = this.connection.prepare(
        `INSERT INTO MediaAssets (id, title, media_type, source_type, url, mime_type, duration_sec, category, tags, youtube_id, offline_cached, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
      );

      insertMedia.run('media_bg_cielo_lago_nocturno', 'Cielo Nocturno y Lago', 'image', 'local', bgWorship, 'image/jpeg', 0, 'fondos', 'noche,lago,montanas,adoracion,cielo', '', ts, ts);
      insertMedia.run('media_bg_via_lactea_montanas', 'Vía Láctea en las Montañas', 'image', 'local', bgCyan, 'image/jpeg', 0, 'fondos', 'estrellas,via lactea,montanas,adoracion', '', ts, ts);
      insertMedia.run('media_bg_oceano_amanecer', 'Océano al Amanecer', 'image', 'local', bgScripture, 'image/jpeg', 0, 'oracion', 'oceano,amanecer,oracion,calma', '', ts, ts);
      insertMedia.run('media_bg_destellos_dorados_bokeh', 'Destellos Dorados Bokeh', 'image', 'local', bgPrayer, 'image/jpeg', 0, 'fondos', 'bokeh,dorado,azul,adoracion', '', ts, ts);

      insertMedia.run(
        uuid(),
        'Video Bumper — Bienvenidos a Casa de Campeones',
        'youtube',
        'youtube',
        'https://www.youtube.com/watch?v=jfKfPfyJRdk',
        'video/youtube',
        180,
        'bienvenida',
        'youtube,bumper,intro',
        'jfKfPfyJRdk',
        ts,
        ts
      );

      // Seed Audio Playlists for Secondary & Primary Players
      const audioPlaylistsData = [
        {
          name: 'Música Ambiental — Pre-Servicio',
          category: 'ambiental',
          desc: 'Pads cálidos y atmósferas instrumentales para recepción de la congregación.',
          items: [
            { id: uuid(), title: 'Atmósfera del Santuario (Pad Cálido)', artist: 'CDC Instrumental', category: 'ambiental', url: '', durationSec: 360, synthPreset: 'warm-pad' },
            { id: uuid(), title: 'Brisa de Mañana (Piano Suave)', artist: 'CDC Instrumental', category: 'ambiental', url: '', durationSec: 285, synthPreset: 'soft-piano' },
          ],
        },
        {
          name: 'Música de Bienvenida',
          category: 'bienvenida',
          desc: 'Fondos alegres y acogedores para el saludo inicial y anuncios.',
          items: [
            { id: uuid(), title: 'Casa de Campeones — Apertura', artist: 'CDC Worship Band', category: 'bienvenida', url: '', durationSec: 240, synthPreset: 'strings-amber' },
          ],
        },
        {
          name: 'Música de Oración y Ministración',
          category: 'oracion',
          desc: 'Progresiones armónicas contemplativas para tiempos de altar y oración.',
          items: [
            { id: uuid(), title: 'Presencia Eterna (Ministración en Sol)', artist: 'CDC Instrumental', category: 'oracion', url: '', durationSec: 420, synthPreset: 'deep-worship' },
            { id: uuid(), title: 'Quietud en Tu Altar', artist: 'CDC Instrumental', category: 'oracion', url: '', durationSec: 390, synthPreset: 'warm-pad' },
          ],
        },
        {
          name: 'Música de Transición',
          category: 'transicion',
          desc: 'Cortinas musicales para cambios de bloque, ofrendas y testimonios.',
          items: [
            { id: uuid(), title: 'Puente Instrumental — Transición', artist: 'CDC Media Studio', category: 'transicion', url: '', durationSec: 180, synthPreset: 'soft-piano' },
          ],
        },
      ];

      const insertAudioPlaylist = this.connection.prepare(
        `INSERT INTO AudioPlaylists (id, name, category, description, items_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const ap of audioPlaylistsData) {
        insertAudioPlaylist.run(uuid(), ap.name, ap.category, ap.desc, JSON.stringify(ap.items), ts, ts);
      }

      // Audio Players & Outputs
      this.connection
        .prepare(
          `INSERT INTO AudioPlayers (id, deck, volume, muted, loop_enabled, continuous_enabled, fade_ms, output_id, created_at, updated_at) VALUES (?, 'primary', 85, 0, 0, 0, 800, 'default', ?, ?)`
        )
        .run(uuid(), ts, ts);
      this.connection
        .prepare(
          `INSERT INTO AudioPlayers (id, deck, volume, muted, loop_enabled, continuous_enabled, fade_ms, output_id, created_at, updated_at) VALUES (?, 'secondary', 60, 0, 1, 1, 1500, 'default', ?, ?)`
        )
        .run(uuid(), ts, ts);

      this.connection
        .prepare(
          `INSERT INTO AudioOutputs (id, device_id, label, platform, is_default, assigned_deck, created_at, updated_at) VALUES (?, 'default', 'Salida Principal del Sistema (Windows / WebAudio)', 'Windows / Browser', 1, 'primary', ?, ?)`
        )
        .run(uuid(), ts, ts);
      this.connection
        .prepare(
          `INSERT INTO AudioOutputs (id, device_id, label, platform, is_default, assigned_deck, created_at, updated_at) VALUES (?, 'aux-bus', 'Consola Auxiliar — Música Secundaria (Canal B)', 'Windows Audio Bus', 0, 'secondary', ?, ?)`
        )
        .run(uuid(), ts, ts);

      // 5. Seed Songs + SongSections
      const songsSeed = [
        {
          title: 'Tu Fidelidad',
          author: 'Marcos Witt',
          key: 'D',
          bpm: 68,
          category: 'Adoración',
          bg: bgWorship,
          sections: [
            { type: 'verso', label: 'Verso 1', chords: 'D          Bm7        Em7\nTu fidelidad es grande\nA7                  D\nTu fidelidad incomparable es', lyrics: 'Tu fidelidad es grande\nTu fidelidad incomparable es' },
            { type: 'coro', label: 'Coro', chords: 'Bm7                Em7\nNadie como Tú, bendito Dios\nA7                  D\nGrande es Tu fidelidad', lyrics: 'Nadie como Tú, bendito Dios\nGrande es Tu fidelidad' },
            { type: 'puente', label: 'Final / Repetición', chords: 'G       A/G       F#m7   Bm7\nGrande es Tu fidelidad\nEm7     A7        D\nPor siempre Te alabaré', lyrics: 'Grande es Tu fidelidad\nPor siempre Te alabaré' },
          ],
        },
        {
          title: 'Aquí Estás (Way Maker)',
          author: 'Sinach / Versión Español',
          key: 'E',
          bpm: 68,
          category: 'Adoración',
          bg: bgCyan,
          sections: [
            { type: 'verso', label: 'Verso 1', chords: 'A               E\nAquí estás, Te vemos mover\nB                 C#m\nTe adoraré, Te adoraré', lyrics: 'Aquí estás, Te vemos mover\nTe adoraré, Te adoraré\nAquí estás, obrando en mí\nTe adoraré, Te adoraré' },
            { type: 'coro', label: 'Coro', chords: 'A                    E\nMilagroso, abres camino\nB                    C#m\nCumples promesas, luz en tinieblas', lyrics: 'Milagroso, abres camino\nCumples promesas, luz en tinieblas\nMi Dios, así eres Tú' },
            { type: 'puente', label: 'Puente', chords: 'A                 E\nAunque no pueda ver, estás obrando\nB                 C#m\nAunque no pueda ver, estás obrando', lyrics: 'Aunque no pueda ver, estás obrando\nAunque no pueda ver, estás obrando\nSiempre estás, siempre estás obrando' },
          ],
        },
        {
          title: 'Cuán Grande Es Él',
          author: 'Himno Clásico / En Espíritu y en Verdad',
          key: 'G',
          bpm: 72,
          category: 'Himno',
          bg: bgWorship,
          sections: [
            { type: 'verso', label: 'Verso 1', chords: 'G                    C\nSeñor mi Dios, al contemplar los cielos\nG        D           G\nEl firmamento y las estrellas mil', lyrics: 'Señor mi Dios, al contemplar los cielos\nEl firmamento y las estrellas mil\nAl oír Tu voz en los potentes truenos\nY ver brillar el sol en su cenit' },
            { type: 'coro', label: 'Coro', chords: 'G          C        G\nMi corazón entona la canción\nD                  G\nCuán grande es Él, cuán grande es Él', lyrics: 'Mi corazón entona la canción\nCuán grande es Él, cuán grande es Él\nMi corazón entona la canción\nCuán grande es Él, cuán grande es Él' },
          ],
        },
        {
          title: 'Digno Es El Señor',
          author: 'Danilo Montero',
          key: 'G',
          bpm: 74,
          category: 'Adoración',
          bg: bgPrayer,
          sections: [
            { type: 'verso', label: 'Verso 1', chords: 'G         C/G        G\nGracias por la cruz, oh Dios\nG         D/F#       Em7\nEl precio que pagaste por mí', lyrics: 'Gracias por la cruz, oh Dios\nEl precio que pagaste por mí\nLlevando mi pecado allí\nSublime amor, Tu gracia me salvó' },
            { type: 'coro', label: 'Coro', chords: 'G          D/F#      Em7\nDigno es el Señor\nC          G/B       D\nEn Su trono está', lyrics: 'Digno es el Señor\nEn Su trono está\nHoy Te coronamos Rey\nY reinas con poder' },
          ],
        },
      ];

      const insertSong = this.connection.prepare(
        `INSERT INTO Songs (id, title, author, musical_key, bpm, category, background_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const insertSection = this.connection.prepare(
        `INSERT INTO SongSections (id, song_id, section_type, label, lyrics, chords, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      const songIds: string[] = [];
      for (const s of songsSeed) {
        const sid = uuid();
        songIds.push(sid);
        insertSong.run(sid, s.title, s.author, s.key, s.bpm, s.category, s.bg, ts, ts);
        s.sections.forEach((sec, idx) => {
          insertSection.run(uuid(), sid, sec.type, sec.label, sec.lyrics, sec.chords, idx, ts, ts);
        });
      }

      // 6. Seed Bible Versions, Books & Verses (RVR1960 & NVI)
      const rvrId = uuid();
      const nviId = uuid();
      this.connection
        .prepare(`INSERT INTO BibleVersions (id, code, name, language, created_at, updated_at) VALUES (?, 'RVR1960', 'Reina-Valera 1960', 'es', ?, ?)`)
        .run(rvrId, ts, ts);
      this.connection
        .prepare(`INSERT INTO BibleVersions (id, code, name, language, created_at, updated_at) VALUES (?, 'NVI', 'Nueva Versión Internacional', 'es', ?, ?)`)
        .run(nviId, ts, ts);

      const booksData = [
        { name: 'Génesis', short: 'Gn', test: 'AT', order: 1, chapters: 50 },
        { name: 'Salmos', short: 'Sal', test: 'AT', order: 19, chapters: 150 },
        { name: 'Proverbios', short: 'Pr', test: 'AT', order: 20, chapters: 31 },
        { name: 'Isaías', short: 'Is', test: 'AT', order: 23, chapters: 66 },
        { name: 'Mateo', short: 'Mt', test: 'NT', order: 40, chapters: 28 },
        { name: 'Juan', short: 'Jn', test: 'NT', order: 43, chapters: 21 },
        { name: 'Romanos', short: 'Ro', test: 'NT', order: 45, chapters: 16 },
        { name: 'Filipenses', short: 'Fil', test: 'NT', order: 50, chapters: 4 },
        { name: 'Hebreos', short: 'He', test: 'NT', order: 58, chapters: 13 },
      ];

      const insertBook = this.connection.prepare(
        `INSERT INTO BibleBooks (id, version_id, name, short_name, testament, book_order, chapters_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      const insertVerse = this.connection.prepare(
        `INSERT INTO BibleVerses (id, version_id, book_id, chapter, verse, text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );

      const rvrBookIds: Record<string, string> = {};
      const nviBookIds: Record<string, string> = {};
      for (const b of booksData) {
        const rbId = uuid();
        const nbId = uuid();
        rvrBookIds[b.name] = rbId;
        nviBookIds[b.name] = nbId;
        insertBook.run(rbId, rvrId, b.name, b.short, b.test, b.order, b.chapters, ts, ts);
        insertBook.run(nbId, nviId, b.name, b.short, b.test, b.order, b.chapters, ts, ts);
      }

      const versesSeed = [
        { book: 'Salmos', ch: 23, v: 1, rvr: 'Jehová es mi pastor; nada me faltará.', nvi: 'El Señor es mi pastor, nada me falta;' },
        { book: 'Salmos', ch: 23, v: 2, rvr: 'En lugares de delicados pastos me hará descansar; junto a aguas de reposo me pastoreará.', nvi: 'en verdes pastos me hace descansar. Junto a tranquilas aguas me conduce;' },
        { book: 'Salmos', ch: 23, v: 3, rvr: 'Confortará mi alma; me guiará por sendas de justicia por amor de su nombre.', nvi: 'me infunde nuevas fuerzas. Me guía por sendas de justicia por amor a su nombre.' },
        { book: 'Salmos', ch: 91, v: 1, rvr: 'El que habita al abrigo del Altísimo morará bajo la sombra del Omnipotente.', nvi: 'El que habita al abrigo del Altísimo se acoge a la sombra del Todopoderoso.' },
        { book: 'Salmos', ch: 91, v: 2, rvr: 'Diré yo a Jehová: Esperanza mía, y castillo mío; mi Dios, en quien confiaré.', nvi: 'Yo le digo al Señor: «Tú eres mi refugio, mi fortaleza, el Dios en quien confío».' },
        { book: 'Salmos', ch: 121, v: 1, rvr: 'Alzaré mis ojos a los montes; ¿de dónde vendrá mi socorro?', nvi: 'A las montañas levanto mis ojos; ¿de dónde ha de venir mi ayuda?' },
        { book: 'Salmos', ch: 121, v: 2, rvr: 'Mi socorro viene de Jehová, que hizo los cielos y la tierra.', nvi: 'Mi ayuda proviene del Señor, creador del cielo y de la tierra.' },
        { book: 'Proverbios', ch: 3, v: 5, rvr: 'Fíate de Jehová de todo tu corazón, y no te apoyes en tu propia prudencia.', nvi: 'Confía en el Señor de todo corazón, y no en tu propia inteligencia.' },
        { book: 'Proverbios', ch: 3, v: 6, rvr: 'Reconócelo en todos tus caminos, y él enderezará tus veredas.', nvi: 'Reconócelo en todos tus caminos, y él allanará tus sendas.' },
        { book: 'Isaías', ch: 40, v: 31, rvr: 'Pero los que esperan a Jehová tendrán nuevas fuerzas; levantarán alas como las águilas; correrán, y no se cansarán; caminarán, y no se fatigarán.', nvi: 'Pero los que confían en el Señor renovarán sus fuerzas; volarán como las águilas: correrán y no se fatigarán, caminarán y no se cansarán.' },
        { book: 'Isaías', ch: 41, v: 10, rvr: 'No temas, porque yo estoy contigo; no desmayes, porque yo soy tu Dios que te esfuerzo; siempre te ayudaré, siempre te sustentaré con la diestra de mi justicia.', nvi: 'Así que no temas, porque yo estoy contigo; no te angusties, porque yo soy tu Dios. Te fortaleceré y te ayudaré; te sostendré con mi diestra victoriosa.' },
        { book: 'Mateo', ch: 11, v: 28, rvr: 'Venid a mí todos los que estáis trabajados y cargados, y yo os haré descansar.', nvi: '»Vengan a mí todos ustedes que están cansados y agobiados, y yo les daré descanso.' },
        { book: 'Mateo', ch: 28, v: 19, rvr: 'Por tanto, id, y haced discípulos a todas las naciones, bautizándolos en el nombre del Padre, y del Hijo, y del Espíritu Santo;', nvi: 'Por tanto, vayan y hagan discípulos de todas las naciones, bautizándolos en el nombre del Padre y del Hijo y del Espíritu Santo,' },
        { book: 'Juan', ch: 3, v: 16, rvr: 'Porque de tal manera amó Dios al mundo, que ha dado a su Hijo unigénito, para que todo aquel que en él cree, no se pierda, mas tenga vida eterna.', nvi: '»Porque tanto amó Dios al mundo que dio a su Hijo unigénito, para que todo el que cree en él no se pierda, sino que tenga vida eterna.' },
        { book: 'Juan', ch: 14, v: 6, rvr: 'Jesús le dijo: Yo soy el camino, y la verdad, y la vida; nadie viene al Padre, sino por mí.', nvi: '—Yo soy el camino, la verdad y la vida —le contestó Jesús—. Nadie llega al Padre sino por mí.' },
        { book: 'Romanos', ch: 8, v: 28, rvr: 'Y sabemos que a los que aman a Dios, todas las cosas les ayudan a bien, esto es, a los que conforme a su propósito son llamados.', nvi: 'Ahora bien, sabemos que Dios dispone todas las cosas para el bien de quienes lo aman, los que han sido llamados de acuerdo con su propósito.' },
        { book: 'Romanos', ch: 8, v: 37, rvr: 'Antes, en todas estas cosas somos más que vencedores por medio de aquel que nos amó.', nvi: 'Sin embargo, en todo esto somos más que vencedores por medio de aquel que nos amó.' },
        { book: 'Filipenses', ch: 4, v: 6, rvr: 'Por nada estéis afanosos, sino sean conocidas vuestras peticiones delante de Dios en toda oración y ruego, con acción de gracias.', nvi: 'No se inquieten por nada; más bien, en toda ocasión, con oración y ruego, presenten sus peticiones a Dios y denle gracias.' },
        { book: 'Filipenses', ch: 4, v: 13, rvr: 'Todo lo puedo en Cristo que me fortalece.', nvi: 'Todo lo puedo en Cristo que me fortalece.' },
        { book: 'Hebreos', ch: 11, v: 1, rvr: 'Es, pues, la fe la certeza de lo que se espera, la convicción de lo que no se ve.', nvi: 'Ahora bien, la fe es la garantía de lo que se espera, la certeza de lo que no se ve.' },
      ];

      for (const vs of versesSeed) {
        insertVerse.run(uuid(), rvrId, rvrBookIds[vs.book], vs.ch, vs.v, vs.rvr, ts, ts);
        insertVerse.run(uuid(), nviId, nviBookIds[vs.book], vs.ch, vs.v, vs.nvi, ts, ts);
      }

      // 7. Seed Presentations + Slides
      const pres1Id = uuid();
      this.connection
        .prepare(
          `INSERT INTO Presentations (id, title, description, aspect_ratio, ministry_id, created_at, updated_at) VALUES (?, ?, ?, '16:9', ?, ?, ?)`
        )
        .run(pres1Id, 'Bienvenida & Anuncios — Casa de Campeones', 'Diapositivas institucionales de bienvenida, visión y próximos eventos.', minMediaId, ts, ts);

      const insertSlide = this.connection.prepare(
        `INSERT INTO Slides (id, presentation_id, title, body, notes, background_url, layout_type, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      insertSlide.run(uuid(), pres1Id, 'Bienvenidos a Casa de Campeones', 'Nos alegra recibirte hoy en la casa de Dios.\nPrepara tu corazón para adorar.', 'Proyectar 10 minutos antes del inicio con música de bienvenida.', bgWelcome, 'center', 0, ts, ts);
      insertSlide.run(uuid(), pres1Id, 'Serie Dominical: Más Que Vencedores', 'Romanos 8:37 · En todo esto somos más que vencedores por medio de aquel que nos amó.', 'Paso al bloque de predicación.', bgScripture, 'center', 1, ts, ts);
      insertSlide.run(uuid(), pres1Id, 'Grupos de Conexión Semanales', 'Miércoles 7:30 PM · Inscríbete en el punto de información al finalizar el culto.', 'Mostrar durante anuncios finales.', bgCyan, 'center', 2, ts, ts);

      // 8. Seed OBS Templates & Stage Layouts
      this.connection
        .prepare(`INSERT INTO ObsTemplates (id, name, style_json, is_default, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)`)
        .run(
          uuid(),
          'Subtítulo Inferior Cinematográfico',
          JSON.stringify({
            position: 'lower-third',
            fontFamily: 'Outfit',
            fontSize: 34,
            textColor: '#F8FAFC',
            accentColor: '#06B6D4',
            bgOpacity: 0.72,
            bgColor: '#0B0F17',
            textShadow: true,
            animation: 'slide-up',
            showReference: true,
          }),
          ts,
          ts
        );
      this.connection
        .prepare(`INSERT INTO ObsTemplates (id, name, style_json, is_default, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?)`)
        .run(
          uuid(),
          'Centro Broadcast Limpio',
          JSON.stringify({
            position: 'center',
            fontFamily: 'Outfit',
            fontSize: 44,
            textColor: '#FFFFFF',
            accentColor: '#F59E0B',
            bgOpacity: 0.45,
            bgColor: '#0B0F17',
            textShadow: true,
            animation: 'fade',
            showReference: true,
          }),
          ts,
          ts
        );

      const insertStageLayout = this.connection.prepare(
        `INSERT INTO StageLayouts (id, profile_key, name, config_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`
      );
      insertStageLayout.run(uuid(), 'pastor', 'Perfil Pastor', JSON.stringify({ showClock: true, showTimers: true, showNextItem: true, showChords: false, largeScripture: true }), ts, ts);
      insertStageLayout.run(uuid(), 'musicos', 'Perfil Músicos', JSON.stringify({ showClock: true, showTimers: true, showNextStanza: true, showChords: true, largeScripture: false }), ts, ts);
      insertStageLayout.run(uuid(), 'produccion', 'Perfil Producción', JSON.stringify({ showClock: true, showTimers: true, showNextItem: true, showMessages: true, showChords: false }), ts, ts);

      // 9. Seed Stage Timer
      this.connection
        .prepare(
          `INSERT INTO StageTimers (id, label, mode, duration_sec, remaining_sec, running, created_at, updated_at) VALUES (?, 'Tiempo de Predicación', 'countdown', 2400, 2400, 0, ?, ?)`
        )
        .run(uuid(), ts, ts);

      // 10. Seed Events + EventItems
      const ev1Id = uuid();
      this.connection
        .prepare(
          `INSERT INTO Events (id, name, event_date, event_time, ministry_id, status, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'approved', ?, ?, ?)`
        )
        .run(
          ev1Id,
          'Culto Dominical — Casa de Campeones',
          new Date().toISOString().slice(0, 10),
          '10:00',
          minWorshipId,
          'Servicio general con transmisión en vivo OBS y Pantalla de Tarima.',
          ts,
          ts
        );

      const insertEvItem = this.connection.prepare(
        `INSERT INTO EventItems (id, event_id, item_type, reference_id, title, subtitle, payload_json, sort_order, duration_sec, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      insertEvItem.run(uuid(), ev1Id, 'presentation', pres1Id, 'Bienvenida & Anuncios — Casa de Campeones', 'Presentación · 3 diapositivas', '{}', 0, 300, ts, ts);
      insertEvItem.run(uuid(), ev1Id, 'song', songIds[0], 'Tu Fidelidad', 'Adoración · Tonalidad D · 68 BPM', '{}', 1, 300, ts, ts);
      insertEvItem.run(uuid(), ev1Id, 'song', songIds[1], 'Aquí Estás (Way Maker)', 'Adoración · Tonalidad E · 68 BPM', '{}', 2, 360, ts, ts);
      insertEvItem.run(uuid(), ev1Id, 'bible', '', 'Romanos 8:37 (RVR1960)', 'Lectura Bíblica Central', JSON.stringify({ versionCode: 'RVR1960', bookName: 'Romanos', chapter: 8, verse: 37 }), 3, 180, ts, ts);
      insertEvItem.run(uuid(), ev1Id, 'song', songIds[3], 'Digno Es El Señor', 'Ministración · Tonalidad G · 74 BPM', '{}', 4, 300, ts, ts);

      // 11. Seed Settings (non-secret values plain, secrets AES-256-GCM encrypted)
      const insertSetting = this.connection.prepare(
        `INSERT INTO Settings (id, key, value_encrypted, is_secret, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      insertSetting.run(uuid(), 'church_name', 'Casa de Campeones', 0, 'Nombre oficial de la congregación', ts, ts);
      insertSetting.run(uuid(), 'ui_theme', 'original', 0, 'Apariencia global de la interfaz (original | minimalist | colorful)', ts, ts);
      insertSetting.run(uuid(), 'require_screen_token', 'false', 0, 'Exigir clave de acceso para /obs/lyrics y /stage', ts, ts);
      insertSetting.run(uuid(), 'screen_access_token', encryptSecret(crypto.randomBytes(12).toString('hex')), 1, 'Clave protegida para pantallas OBS y Tarima', ts, ts);
      insertSetting.run(uuid(), 'cloud_sync_url', process.env.CDC_CLOUD_SYNC_URL || '', 0, 'Endpoint remoto PostgreSQL Sync', ts, ts);
    });
  }

  public ensureExpandedBibleCatalog(): void {
    const ts = nowIso();

    // 1. Purge legacy placeholder verses so only authentic Scripture remains in SQLite
    this.connection.prepare(`DELETE FROM BibleVerses WHERE text LIKE 'Palabra de verdad y vida en %'`).run();

    // 2. Ensure all 4 core Spanish Bible versions exist (RVR1960, NVI, DHH, NTV)
    const findVersion = this.connection.prepare(
      `SELECT id, code, name FROM BibleVersions WHERE UPPER(code) = UPPER(?) AND deleted_at IS NULL LIMIT 1`
    );
    const insertVersion = this.connection.prepare(
      `INSERT INTO BibleVersions (id, code, name, language, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`
    );

    const versionIdByCode = new Map<string, string>();
    this.transaction(() => {
      for (const verSpec of BIBLE_VERSIONS_CATALOG) {
        const existingVer = findVersion.get(verSpec.code) as { id: string; code: string; name: string } | undefined;
        if (existingVer) {
          versionIdByCode.set(verSpec.code, existingVer.id);
        } else {
          const vid = uuid();
          insertVersion.run(vid, verSpec.code, verSpec.name, verSpec.language, ts, ts);
          versionIdByCode.set(verSpec.code, vid);
        }
      }
    });

    const versions = this.connection
      .prepare(`SELECT id, code FROM BibleVersions WHERE deleted_at IS NULL`)
      .all() as Array<{ id: string; code: string }>;
    if (versions.length === 0) return;

    // Curated authentic verses across all 4 versions (RVR1960, NVI, DHH, NTV) for immediate offline availability
    const curatedVerses: Array<{
      book: string;
      ch: number;
      v: number;
      RVR1960: string;
      NVI: string;
      DHH: string;
      NTV: string;
    }> = [
      {
        book: 'Génesis',
        ch: 1,
        v: 1,
        RVR1960: 'En el principio creó Dios los cielos y la tierra.',
        NVI: 'Dios, en el principio, creó los cielos y la tierra.',
        DHH: 'En el comienzo de todo, Dios creó el cielo y la tierra.',
        NTV: 'En el principio, Dios creó los cielos y la tierra.',
      },
      {
        book: 'Génesis',
        ch: 1,
        v: 2,
        RVR1960: 'Y la tierra estaba desordenada y vacía, y las tinieblas estaban sobre la faz del abismo, y el Espíritu de Dios se movía sobre la faz de las aguas.',
        NVI: 'La tierra era un caos total, las tinieblas cubrían el abismo, y el Espíritu de Dios iba y venía sobre la superficie de las aguas.',
        DHH: 'La tierra no tenía entonces ninguna forma; todo era un mar profundo cubierto de oscuridad, y el espíritu de Dios se movía sobre el agua.',
        NTV: 'La tierra no tenía forma y estaba vacía, y la oscuridad cubría las aguas profundas; y el Espíritu de Dios se movía en el aire sobre la superficie de las aguas.',
      },
      {
        book: 'Génesis',
        ch: 1,
        v: 3,
        RVR1960: 'Y dijo Dios: Sea la luz; y fue la luz.',
        NVI: 'Y dijo Dios: «¡Que exista la luz!» Y la luz llegó a existir.',
        DHH: 'Entonces Dios dijo: «¡Que haya luz!» Y hubo luz.',
        NTV: 'Entonces Dios dijo: «Que haya luz»; y hubo luz.',
      },
      {
        book: 'Josué',
        ch: 1,
        v: 8,
        RVR1960: 'Nunca se apartará de tu boca este libro de la ley, sino que de día y de noche meditarás en él, para que guardes y hagas conforme a todo lo que en él está escrito; porque entonces harás prosperar tu camino, y todo te saldrá bien.',
        NVI: 'Recita siempre el libro de la ley y medita en él de día y de noche; cumple con cuidado todo lo que en él está escrito. Así prosperarás y tendrás éxito.',
        DHH: 'Recita siempre el libro de la ley y medita en él de día y de noche; cumple con cuidado todo lo que en él está escrito. Así prosperarás y tendrás éxito.',
        NTV: 'Estudia constantemente este libro de instrucción. Medita en él de día y de noche para asegurarte de obedecer todo lo que allí está escrito. Solamente entonces prosperarás y te irá bien en todo lo que hagas.',
      },
      {
        book: 'Josué',
        ch: 1,
        v: 9,
        RVR1960: 'Mira que te mando que te esfuerces y seas valiente; no temas ni desmayes, porque Jehová tu Dios estará contigo en dondequiera que vayas.',
        NVI: 'Ya te lo he ordenado: ¡Sé fuerte y valiente! ¡No tengas miedo ni te desanimes! Porque el Señor tu Dios te acompañará dondequiera que vayas.',
        DHH: '¡Sé fuerte y valiente! No tengas miedo ni te desanimes, porque el Señor tu Dios estará contigo dondequiera que vayas.',
        NTV: 'Mi mandato es: «¡Sé fuerte y valiente! No tengas miedo ni te desanimes, porque el Señor tu Dios está contigo dondequiera que vayas».',
      },
      {
        book: 'Salmos',
        ch: 23,
        v: 1,
        RVR1960: 'Jehová es mi pastor; nada me faltará.',
        NVI: 'El Señor es mi pastor, nada me falta;',
        DHH: 'El Señor es mi pastor; nada me falta.',
        NTV: 'El Señor es mi pastor; tengo todo lo que necesito.',
      },
      {
        book: 'Salmos',
        ch: 23,
        v: 2,
        RVR1960: 'En lugares de delicados pastos me hará descansar; junto a aguas de reposo me pastoreará.',
        NVI: 'en verdes pastos me hace descansar. Junto a tranquilas aguas me conduce;',
        DHH: 'En verdes praderas me hace descansar, a las aguas tranquilas me conduce,',
        NTV: 'En verdes prados me deja descansar; me conduce junto a arroyos tranquilos.',
      },
      {
        book: 'Salmos',
        ch: 23,
        v: 3,
        RVR1960: 'Confortará mi alma; me guiará por sendas de justicia por amor de su nombre.',
        NVI: 'me infunde nuevas fuerzas. Me guía por sendas de justicia por amor a su nombre.',
        DHH: 'me da nuevas fuerzas y me lleva por caminos rectos, haciendo honor a su nombre.',
        NTV: 'Él renueva mis fuerzas. Me guía por sendas correctas, y así da honra a su nombre.',
      },
      {
        book: 'Salmos',
        ch: 23,
        v: 4,
        RVR1960: 'Aunque ande en valle de sombra de muerte, no temeré mal alguno, porque tú estarás conmigo; tu vara y tu cayado me infundirán aliento.',
        NVI: 'Aun si voy por valles tenebrosos, no temo peligro alguno porque tú estás a mi lado; tu vara de pastor me reconforta.',
        DHH: 'Aunque pase por el más oscuro de los valles, no temeré peligro alguno, porque tú, Señor, estás conmigo; tu vara y tu bastón me inspiran confianza.',
        NTV: 'Aun cuando yo pase por el valle más oscuro, no temeré, porque tú estás a mi lado. Tu vara y tu cayado me protegen y me confortan.',
      },
      {
        book: 'Salmos',
        ch: 23,
        v: 5,
        RVR1960: 'Aderezas mesa delante de mí en presencia de mis angustiadores; unges mi cabeza con aceite; mi copa está rebosando.',
        NVI: 'Dispones ante mí un banquete en presencia de mis enemigos. Has ungido con perfume mi cabeza; has llenado mi copa a rebosar.',
        DHH: 'Me has preparado un banquete ante los ojos de mis enemigos; has vertido perfume en mi cabeza, y has llenado mi copa a rebosar.',
        NTV: 'Me preparas un banquete en presencia de mis enemigos. Me honras ungiendo mi cabeza con aceite. Mi copa se desborda de bendiciones.',
      },
      {
        book: 'Salmos',
        ch: 23,
        v: 6,
        RVR1960: 'Ciertamente el bien y la misericordia me seguirán todos los días de mi vida, y en la casa de Jehová moraré por largos días.',
        NVI: 'La bondad y el amor me seguirán todos los días de mi vida; y en la casa del Señor habitaré para siempre.',
        DHH: 'Tu bondad y tu amor me acompañan a lo largo de mis días, y en tu casa, oh Señor, por siempre viviré.',
        NTV: 'Ciertamente tu bondad y tu amor inagotable me seguirán todos los días de mi vida, y en la casa del Señor viviré por siempre.',
      },
      {
        book: 'Salmos',
        ch: 91,
        v: 1,
        RVR1960: 'El que habita al abrigo del Altísimo morará bajo la sombra del Omnipotente.',
        NVI: 'El que habita al abrigo del Altísimo se acoge a la sombra del Todopoderoso.',
        DHH: 'El que vive bajo la sombra protectora del Altísimo y Todopoderoso,',
        NTV: 'Los que viven al amparo del Altísimo encontrarán descanso a la sombra del Todopoderoso.',
      },
      {
        book: 'Salmos',
        ch: 91,
        v: 2,
        RVR1960: 'Diré yo a Jehová: Esperanza mía, y castillo mío; mi Dios, en quien confiaré.',
        NVI: 'Yo le digo al Señor: «Tú eres mi refugio, mi fortaleza, el Dios en quien confío».',
        DHH: 'dice al Señor: «Tú eres mi refugio, mi castillo, ¡mi Dios, en quien confío!»',
        NTV: 'Declaro lo siguiente acerca del Señor: Solo él es mi refugio, mi lugar seguro; él es mi Dios y en él confío.',
      },
      {
        book: 'Salmos',
        ch: 121,
        v: 1,
        RVR1960: 'Alzaré mis ojos a los montes; ¿de dónde vendrá mi socorro?',
        NVI: 'A las montañas levanto mis ojos; ¿de dónde ha de venir mi ayuda?',
        DHH: 'Al contemplar las montañas me pregunto: «¿De dónde vendrá mi ayuda?»',
        NTV: 'Levanto la vista hacia las montañas; ¿viene de allí mi ayuda?',
      },
      {
        book: 'Salmos',
        ch: 121,
        v: 2,
        RVR1960: 'Mi socorro viene de Jehová, que hizo los cielos y la tierra.',
        NVI: 'Mi ayuda proviene del Señor, creador del cielo y de la tierra.',
        DHH: 'Mi ayuda vendrá del Señor, creador del cielo y de la tierra.',
        NTV: '¡Mi ayuda viene del Señor, quien hizo el cielo y la tierra!',
      },
      {
        book: 'Proverbios',
        ch: 3,
        v: 5,
        RVR1960: 'Fíate de Jehová de todo tu corazón, y no te apoyes en tu propia prudencia.',
        NVI: 'Confía en el Señor de todo corazón, y no en tu propia inteligencia.',
        DHH: 'Confía de todo corazón en el Señor y no en tu propia inteligencia.',
        NTV: 'Confía en el Señor con todo tu corazón; no dependas de tu propio entendimiento.',
      },
      {
        book: 'Proverbios',
        ch: 3,
        v: 6,
        RVR1960: 'Reconócelo en todos tus caminos, y él enderezará tus veredas.',
        NVI: 'Reconócelo en todos tus caminos, y él allanará tus sendas.',
        DHH: 'Ten presente al Señor en todo lo que hagas, y él te llevará por el camino recto.',
        NTV: 'Busca su voluntad en todo lo que hagas, y él te mostrará cuál camino tomar.',
      },
      {
        book: 'Isaías',
        ch: 40,
        v: 31,
        RVR1960: 'Pero los que esperan a Jehová tendrán nuevas fuerzas; levantarán alas como las águilas; correrán, y no se cansarán; caminarán, y no se fatigarán.',
        NVI: 'Pero los que confían en el Señor renovarán sus fuerzas; volarán como las águilas: correrán y no se fatigarán, caminarán y no se cansarán.',
        DHH: 'pero los que confían en el Señor tendrán siempre nuevas fuerzas y podrán volar como las águilas; podrán correr sin cansarse y caminar sin fatigarse.',
        NTV: 'En cambio, los que confían en el Señor encontrarán nuevas fuerzas; volarán alto, como con alas de águila. Correrán y no se cansarán; caminarán y no desmayarán.',
      },
      {
        book: 'Isaías',
        ch: 41,
        v: 10,
        RVR1960: 'No temas, porque yo estoy contigo; no desmayes, porque yo soy tu Dios que te esfuerzo; siempre te ayudaré, siempre te sustentaré con la diestra de mi justicia.',
        NVI: 'Así que no temas, porque yo estoy contigo; no te angusties, porque yo soy tu Dios. Te fortaleceré y te ayudaré; te sostendré con mi diestra victoriosa.',
        DHH: 'No tengas miedo, pues yo estoy contigo; no temas, pues yo soy tu Dios. Yo te doy fuerzas, yo te ayudo, yo te sostengo con mi mano victoriosa.',
        NTV: 'No tengas miedo, porque yo estoy contigo; no te desalientes, porque yo soy tu Dios. Te daré fuerzas y te ayudaré; te sostendré con mi mano derecha victoriosa.',
      },
      {
        book: 'Jeremías',
        ch: 29,
        v: 11,
        RVR1960: 'Porque yo sé los pensamientos que tengo acerca de vosotros, dice Jehová, pensamientos de paz, y no de mal, para daros el fin que esperáis.',
        NVI: 'Porque yo sé muy bien los planes que tengo para ustedes —afirma el Señor—, planes de bienestar y no de calamidad, a fin de darles un futuro y una esperanza.',
        DHH: 'Yo sé los planes que tengo para ustedes, planes para su bienestar y no para su mal, a fin de darles un futuro lleno de esperanza. Yo, el Señor, lo afirmo.',
        NTV: 'Pues yo sé los planes que tengo para ustedes —dice el Señor—. Son planes para lo bueno y no para lo malo, para darles un futuro y una esperanza.',
      },
      {
        book: 'Mateo',
        ch: 6,
        v: 33,
        RVR1960: 'Mas buscad primeramente el reino de Dios y su justicia, y todas estas cosas os serán añadidas.',
        NVI: 'Más bien, busquen primeramente el reino de Dios y su justicia, y todas estas cosas les serán añadidas.',
        DHH: 'Por lo tanto, pongan toda su atención en el reino de los cielos y en hacer lo que es justo ante Dios, y recibirán también todas estas cosas.',
        NTV: 'Busquen el reino de Dios por encima de todo lo demás y lleven una vida justa, y él les dará todo lo que necesiten.',
      },
      {
        book: 'Mateo',
        ch: 11,
        v: 28,
        RVR1960: 'Venid a mí todos los que estáis trabajados y cargados, y yo os haré descansar.',
        NVI: '»Vengan a mí todos ustedes que están cansados y agobiados, y yo les daré descanso.',
        DHH: 'Vengan a mí todos ustedes que están cansados de sus trabajos y cargas, y yo los haré descansar.',
        NTV: 'Luego dijo Jesús: «Vengan a mí todos los que están cansados y llevan cargas pesadas, y yo les daré descanso.',
      },
      {
        book: 'Mateo',
        ch: 28,
        v: 19,
        RVR1960: 'Por tanto, id, y haced discípulos a todas las naciones, bautizándolos en el nombre del Padre, y del Hijo, y del Espíritu Santo;',
        NVI: 'Por tanto, vayan y hagan discípulos de todas las naciones, bautizándolos en el nombre del Padre y del Hijo y del Espíritu Santo,',
        DHH: 'Vayan, pues, a las gentes de todas las naciones, y háganlas mis discípulos; bautícenlas en el nombre del Padre, del Hijo y del Espíritu Santo,',
        NTV: 'Por lo tanto, vayan y hagan discípulos de todas las naciones, bautizándolos en el nombre del Padre y del Hijo y del Espíritu Santo.',
      },
      {
        book: 'Juan',
        ch: 3,
        v: 16,
        RVR1960: 'Porque de tal manera amó Dios al mundo, que ha dado a su Hijo unigénito, para que todo aquel que en él cree, no se pierda, mas tenga vida eterna.',
        NVI: '»Porque tanto amó Dios al mundo que dio a su Hijo único, para que todo el que cree en él no se pierda, sino que tenga vida eterna.',
        DHH: '»Pues Dios amó tanto al mundo, que dio a su Hijo único, para que todo aquel que cree en él no muera, sino que tenga vida eterna.',
        NTV: '»Pues Dios amó tanto al mundo que dio a su único Hijo, para que todo el que crea en él no se pierda, sino que tenga vida eterna.',
      },
      {
        book: 'Juan',
        ch: 3,
        v: 17,
        RVR1960: 'Porque no envió Dios a su Hijo al mundo para condenar al mundo, sino para que el mundo sea salvo por él.',
        NVI: 'Dios no envió a su Hijo al mundo para condenar al mundo, sino para salvarlo por medio de él.',
        DHH: 'Porque Dios no envió a su Hijo al mundo para condenar al mundo, sino para salvarlo por medio de él.',
        NTV: 'Dios no envió a su Hijo al mundo para condenar al mundo, sino para salvarlo por medio de él.',
      },
      {
        book: 'Juan',
        ch: 14,
        v: 6,
        RVR1960: 'Jesús le dijo: Yo soy el camino, y la verdad, y la vida; nadie viene al Padre, sino por mí.',
        NVI: '—Yo soy el camino, la verdad y la vida —le contestó Jesús—. Nadie llega al Padre sino por mí.',
        DHH: 'Jesús le contestó: —Yo soy el camino, la verdad y la vida. Solamente por mí se puede llegar al Padre.',
        NTV: 'Jesús le contestó: —Yo soy el camino, la verdad y la vida; nadie puede ir al Padre si no es por medio de mí.',
      },
      {
        book: 'Romanos',
        ch: 8,
        v: 28,
        RVR1960: 'Y sabemos que a los que aman a Dios, todas las cosas les ayudan a bien, esto es, a los que conforme a su propósito son llamados.',
        NVI: 'Ahora bien, sabemos que Dios dispone todas las cosas para el bien de quienes lo aman, los que han sido llamados de acuerdo con su propósito.',
        DHH: 'Sabemos que Dios dispone todas las cosas para el bien de quienes lo aman, a los cuales él ha llamado de acuerdo con su propósito.',
        NTV: 'Y sabemos que Dios hace que todas las cosas cooperen para el bien de quienes lo aman y son llamados según el propósito que él tiene para ellos.',
      },
      {
        book: 'Romanos',
        ch: 8,
        v: 37,
        RVR1960: 'Antes, en todas estas cosas somos más que vencedores por medio de aquel que nos amó.',
        NVI: 'Sin embargo, en todo esto somos más que vencedores por medio de aquel que nos amó.',
        DHH: 'Pero en todo esto salimos más que vencedores por medio de aquel que nos amó.',
        NTV: 'Claro que no, a pesar de todas estas cosas, nuestra victoria es absoluta por medio de Cristo, quien nos amó.',
      },
      {
        book: 'Filipenses',
        ch: 4,
        v: 6,
        RVR1960: 'Por nada estéis afanosos, sino sean conocidas vuestras peticiones delante de Dios en toda oración y ruego, con acción de gracias.',
        NVI: 'No se inquieten por nada; más bien, en toda ocasión, con oración y ruego, presenten sus peticiones a Dios y denle gracias.',
        DHH: 'No se aflijan por nada, sino preséntenselo todo a Dios en oración; pídanle, y denle gracias también.',
        NTV: 'No se preocupen por nada; en cambio, oren por todo. Díganle a Dios lo que necesitan y denle gracias por todo lo que él ha hecho.',
      },
      {
        book: 'Filipenses',
        ch: 4,
        v: 13,
        RVR1960: 'Todo lo puedo en Cristo que me fortalece.',
        NVI: 'Todo lo puedo en Cristo que me fortalece.',
        DHH: 'A todo puedo hacerle frente, gracias a Cristo que me fortalece.',
        NTV: 'Pues todo lo puedo hacer por medio de Cristo, quien me da las fuerzas.',
      },
      {
        book: 'Hebreos',
        ch: 11,
        v: 1,
        RVR1960: 'Es, pues, la fe la certeza de lo que se espera, la convicción de lo que no se ve.',
        NVI: 'Ahora bien, la fe es la garantía de lo que se espera, la certeza de lo que no se ve.',
        DHH: 'Tener fe es tener la plena seguridad de recibir lo que se espera; es estar convencidos de la realidad de cosas que no vemos.',
        NTV: 'La fe demuestra la realidad de lo que esperamos; es la evidencia de las cosas que no podemos ver.',
      },
    ];

    const findBook = this.connection.prepare(
      `SELECT id, chapters_count, book_order FROM BibleBooks WHERE version_id = ? AND (book_order = ? OR name = ?) AND deleted_at IS NULL LIMIT 1`
    );
    const updateBook = this.connection.prepare(
      `UPDATE BibleBooks SET name = ?, short_name = ?, testament = ?, book_order = ?, chapters_count = ?, updated_at = ? WHERE id = ?`
    );
    const insertBook = this.connection.prepare(
      `INSERT INTO BibleBooks (id, version_id, name, short_name, testament, book_order, chapters_count, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const findVerse = this.connection.prepare(
      `SELECT id FROM BibleVerses WHERE version_id = ? AND book_id = ? AND chapter = ? AND verse = ? AND deleted_at IS NULL LIMIT 1`
    );
    const insertVerse = this.connection.prepare(
      `INSERT INTO BibleVerses (id, version_id, book_id, chapter, verse, text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );

    this.transaction(() => {
      // Deduplicate any duplicate verses across versions
      this.connection
        .prepare(
          `DELETE FROM BibleVerses
           WHERE id NOT IN (
             SELECT MIN(id) FROM BibleVerses WHERE deleted_at IS NULL GROUP BY version_id, book_id, chapter, verse
           ) AND deleted_at IS NULL`
        )
        .run();

      for (const ver of versions) {
        const bookIdByName = new Map<string, string>();
        for (const b of CANONICAL_BIBLE_BOOKS) {
          const existing = findBook.get(ver.id, b.order, b.name) as
            | { id: string; chapters_count: number; book_order: number }
            | undefined;
          if (existing) {
            if (existing.chapters_count !== b.chapters || existing.book_order !== b.order) {
              updateBook.run(b.name, b.short, b.testament, b.order, b.chapters, ts, existing.id);
            }
            bookIdByName.set(b.name, existing.id);
          } else {
            const newBookId = uuid();
            insertBook.run(newBookId, ver.id, b.name, b.short, b.testament, b.order, b.chapters, ts, ts);
            bookIdByName.set(b.name, newBookId);
          }
        }

        const verKey = ver.code.toUpperCase();
        if (verKey === 'RVR1960' || verKey === 'NVI' || verKey === 'DHH' || verKey === 'NTV') {
          for (const cv of curatedVerses) {
            const bId = bookIdByName.get(cv.book);
            if (!bId) continue;
            const has = findVerse.get(ver.id, bId, cv.ch, cv.v);
            if (!has) {
              insertVerse.run(uuid(), ver.id, bId, cv.ch, cv.v, cv[verKey], ts, ts);
            }
          }
        }
      }
    });
  }

  public ensureCustomBackgrounds(): void {
    const existingFlag = this.connection
      .prepare(`SELECT id FROM Settings WHERE key = 'custom_backgrounds_v1' AND deleted_at IS NULL LIMIT 1`)
      .get();
    if (existingFlag) return;

    const ts = nowIso();
    const presets = [
      {
        id: 'media_bg_cielo_lago_nocturno',
        title: 'Cielo Nocturno y Lago',
        url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku_089a0741.jfif',
        category: 'fondos',
        tags: 'noche,lago,montanas,adoracion,cielo',
      },
      {
        id: 'media_bg_via_lactea_montanas',
        title: 'Vía Láctea en las Montañas',
        url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__1__e4f6adaf.jfif',
        category: 'fondos',
        tags: 'estrellas,via lactea,montanas,adoracion',
      },
      {
        id: 'media_bg_oceano_amanecer',
        title: 'Océano al Amanecer',
        url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__2__c2145bbb.jfif',
        category: 'oracion',
        tags: 'oceano,amanecer,oracion,calma',
      },
      {
        id: 'media_bg_destellos_dorados_bokeh',
        title: 'Destellos Dorados Bokeh',
        url: '/assets/aistudio/Gemini_Generated_Image_c9kuupc9kuupc9ku__3__7f1715bc.jfif',
        category: 'fondos',
        tags: 'bokeh,dorado,azul,adoracion',
      },
    ];

    const findByUrl = this.connection.prepare(
      `SELECT id FROM MediaAssets WHERE url = ? AND deleted_at IS NULL LIMIT 1`
    );
    const insertMedia = this.connection.prepare(
      `INSERT OR IGNORE INTO MediaAssets (id, title, media_type, source_type, url, mime_type, duration_sec, category, tags, youtube_id, offline_cached, created_at, updated_at)
       VALUES (?, ?, 'image', 'local', ?, 'image/jpeg', 0, ?, ?, '', 1, ?, ?)`
    );
    const insertSetting = this.connection.prepare(
      `INSERT OR IGNORE INTO Settings (id, key, value_encrypted, is_secret, description, created_at, updated_at) VALUES (?, 'custom_backgrounds_v1', 'seeded', 0, 'Fondos personalizados CDC incluidos', ?, ?)`
    );

    this.transaction(() => {
      for (const bg of presets) {
        if (!findByUrl.get(bg.url)) {
          insertMedia.run(bg.id, bg.title, bg.url, bg.category, bg.tags, ts, ts);
        }
      }
      insertSetting.run(uuid(), ts, ts);
    });
  }
}
