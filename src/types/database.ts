import type {
  AppModule,
  AudioTrackItem,
  ObsStyleConfig,
  PermissionAction,
  RoleSlug,
  SlideCanvasData,
  SlideRenderMode,
  StageProfile,
  SurfacePath,
} from '../../shared/types';

// ============================================================================
// CDC MEDIA CENTER — STRICT TYPESCRIPT DATABASE INTERFACES (36 ENTITIES)
// Reflects the Local-First SQLite + Cloud Sync schema with UUIDs,
// ISO-8601 timestamps, optimistic versioning, and logical deletion (isDeleted).
// ============================================================================

export type UUID = string;
export type ISOTimestamp = string;

export interface BaseDatabaseEntity {
  id: UUID;
  version: number;
  createdAt: ISOTimestamp;
  updatedAt: ISOTimestamp;
  deletedAt: ISOTimestamp | null;
  isDeleted: boolean;
}

export interface SqliteRowMetadata {
  id: UUID;
  version: number;
  created_at: ISOTimestamp;
  updated_at: ISOTimestamp;
  deleted_at: ISOTimestamp | null;
  is_deleted?: 0 | 1 | boolean;
}

// ---------------- 1..6 IDENTIDAD & RBAC ----------------

export interface User extends BaseDatabaseEntity {
  email: string;
  passwordHash?: string;
  isActive: boolean;
}

export interface Profile extends BaseDatabaseEntity {
  userId: UUID;
  displayName: string;
  phone: string;
  avatarUrl: string;
  preferredSurface: SurfacePath;
}

export interface Role extends BaseDatabaseEntity {
  slug: RoleSlug;
  name: string;
  description: string;
  isSystem: boolean;
}

export interface Permission extends BaseDatabaseEntity {
  module: AppModule;
  action: PermissionAction;
  description: string;
}

export interface RolePermission extends BaseDatabaseEntity {
  roleId: UUID;
  permissionId: UUID;
  scopeMinistryId: UUID | null;
}

export interface UserRole extends BaseDatabaseEntity {
  userId: UUID;
  roleId: UUID;
}

// ---------------- 7..11 MINISTERIOS & EVENTOS ----------------

export interface Ministry extends BaseDatabaseEntity {
  name: string;
  description: string;
  leaderUserId: UUID | null;
  colorHex: string;
}

export interface MinistryMember extends BaseDatabaseEntity {
  ministryId: UUID;
  userId: UUID;
  memberRole: string;
}

export type EventStatus = 'draft' | 'approved' | 'live' | 'archived';

export interface Event extends BaseDatabaseEntity {
  name: string;
  eventDate: string;
  eventTime: string;
  ministryId: UUID | null;
  responsibleUserId: UUID | null;
  status: EventStatus;
  screenConfigJson: string;
  audioConfigJson: string;
  notes: string;
  items?: EventItem[];
  members?: EventMember[];
}

export interface EventMember extends BaseDatabaseEntity {
  eventId: UUID;
  userId: UUID | null;
  memberName: string;
  roleLabel: string;
}

export type EventItemType =
  | 'song'
  | 'bible'
  | 'presentation'
  | 'image'
  | 'video'
  | 'youtube'
  | 'audio'
  | 'welcome'
  | string;

export interface EventItem extends BaseDatabaseEntity {
  eventId: UUID;
  itemType: EventItemType;
  referenceId: UUID | null;
  title: string;
  subtitle: string;
  payloadJson: string;
  sortOrder: number;
  durationSec: number;
}

// ---------------- 12..21 BIBLIOTECAS & MULTIMEDIA ----------------

export interface Song extends BaseDatabaseEntity {
  title: string;
  author: string;
  musicalKey: string;
  bpm: number;
  category: string;
  backgroundUrl: string;
  sections?: SongSection[];
}

export type SongSectionType =
  | 'intro'
  | 'verso'
  | 'precoro'
  | 'coro'
  | 'puente'
  | 'final'
  | 'instrumental'
  | string;

export interface SongSection extends BaseDatabaseEntity {
  songId: UUID;
  sectionType: SongSectionType;
  label: string;
  lyrics: string;
  chords: string;
  sortOrder: number;
}

export interface BibleVersion extends BaseDatabaseEntity {
  code: string;
  name: string;
  language: string;
}

export type BibleTestament = 'AT' | 'NT';

export interface BibleBook extends BaseDatabaseEntity {
  versionId: UUID;
  name: string;
  shortName: string;
  testament: BibleTestament;
  bookOrder: number;
  chaptersCount: number;
}

export interface BibleVerse extends BaseDatabaseEntity {
  versionId: UUID;
  bookId: UUID;
  chapter: number;
  verse: number;
  text: string;
}

export interface BibleChapter extends BaseDatabaseEntity {
  chapterKey: string;
  versionId: UUID;
  versionCode: string;
  bookId: UUID;
  bookOrder: number;
  chapter: number;
  verses: Array<{ id?: string; verse: number; text: string }>;
  ownerId: UUID;
  isActive: boolean;
}

export interface Presentation extends BaseDatabaseEntity {
  title: string;
  description: string;
  aspectRatio: string;
  ministryId: UUID | null;
  slides?: Slide[];
}

export type SlideLayoutType = 'center' | 'split' | 'lower-third' | 'full-media' | string;

export interface Slide extends BaseDatabaseEntity {
  presentationId: UUID;
  title: string;
  body: string;
  notes: string;
  backgroundUrl: string;
  layoutType: SlideLayoutType;
  renderMode?: SlideRenderMode;
  slideImageUrl?: string;
  canvasJson?: string;
  canvasData?: SlideCanvasData | null;
  sortOrder: number;
}

export type MediaAssetType = 'image' | 'video' | 'audio' | 'youtube';
export type MediaSourceType = 'local' | 'drive' | 'youtube' | 'url' | 'remote';

export interface MediaAsset extends BaseDatabaseEntity {
  title: string;
  mediaType: MediaAssetType;
  sourceType: MediaSourceType;
  url: string;
  mimeType: string;
  fileSize: number;
  durationSec: number;
  category: string;
  tags: string;
  driveFileId: string;
  youtubeId: string;
  offlineCached: boolean;
}

export type PlaylistType = 'media' | 'video' | 'image' | 'audio' | string;

export interface Playlist extends BaseDatabaseEntity {
  name: string;
  description: string;
  playlistType: PlaylistType;
  items?: PlaylistItem[];
}

export interface PlaylistItem extends BaseDatabaseEntity {
  playlistId: UUID;
  mediaAssetId: UUID;
  sortOrder: number;
}

// ---------------- 22..32 SUPERFICIES EN VIVO & DOBLE AUDIO ----------------

export interface ObsTemplate extends BaseDatabaseEntity {
  name: string;
  styleJson: string;
  style?: ObsStyleConfig;
  isDefault: boolean;
}

export interface ObsSession extends BaseDatabaseEntity {
  templateId: UUID | null;
  isVisible: boolean;
  activeContentJson: string;
}

export interface StageLayout extends BaseDatabaseEntity {
  profileKey: StageProfile;
  name: string;
  configJson: string;
}

export type StageMessagePriority = 'normal' | 'urgent';

export interface StageMessage extends BaseDatabaseEntity {
  messageText: string;
  senderUserId: UUID | null;
  senderName: string;
  priority: StageMessagePriority;
  targetProfile: StageProfile | 'all';
  requiresAck: boolean;
  ackedByJson: string;
  ackedAt: ISOTimestamp | null;
  isActive: boolean;
}

export interface StageSession extends BaseDatabaseEntity {
  activeProfile: StageProfile;
  stateJson: string;
}

export type StageTimerMode = 'countdown' | 'countup';

export interface StageTimer extends BaseDatabaseEntity {
  label: string;
  mode: StageTimerMode;
  durationSec: number;
  remainingSec: number;
  running: boolean;
  startedAt: ISOTimestamp | null;
}

export type AudioDeck = 'primary' | 'secondary';
export type AudioPlaybackStatus = 'playing' | 'paused' | 'stopped';
export type AudioPlaylistCategory = 'ambiental' | 'bienvenida' | 'oracion' | 'transicion' | 'general';

export interface AudioPlayer extends BaseDatabaseEntity {
  deck: AudioDeck;
  volume: number;
  muted: boolean;
  loopEnabled: boolean;
  continuousEnabled: boolean;
  fadeMs: number;
  outputId: string;
}

export interface AudioOutput extends BaseDatabaseEntity {
  deviceId: string;
  label: string;
  platform: string;
  isDefault: boolean;
  assignedDeck: AudioDeck | '';
}

export interface AudioPlaylist extends BaseDatabaseEntity {
  name: string;
  category: AudioPlaylistCategory;
  description: string;
  itemsJson: string;
  items?: AudioTrackItem[];
}

export interface AudioQueueItem extends BaseDatabaseEntity {
  deck: AudioDeck;
  mediaAssetId: UUID | null;
  title: string;
  url: string;
  sortOrder: number;
}

export interface AudioSession extends BaseDatabaseEntity {
  deck: AudioDeck;
  status: AudioPlaybackStatus;
  currentTrackJson: string;
}

// ---------------- 33..36 NUBE, SINCRONIZACIÓN & GOBIERNO ----------------

export type DriveConnectionStatus = 'connected' | 'disconnected' | 'error' | string;

export interface DriveConnection extends BaseDatabaseEntity {
  userId: UUID;
  accountEmail: string;
  folderId: string;
  folderName: string;
  status: DriveConnectionStatus;
  lastSyncAt: ISOTimestamp | null;
}

export type SyncOperation = 'create' | 'update' | 'delete';
export type SyncStatus = 'pending' | 'synced' | 'conflict' | 'failed';

export interface SyncQueueItem extends BaseDatabaseEntity {
  entityType: DatabaseTableName | string;
  entityId: UUID;
  operation: SyncOperation;
  payloadJson: string;
  entityVersion: number;
  status: SyncStatus;
  conflictInfo: string;
  syncedAt: ISOTimestamp | null;
}

export interface AuditLog extends BaseDatabaseEntity {
  userId: UUID | null;
  userEmail: string;
  action: string;
  entityType: DatabaseTableName | string;
  entityId: string;
  detailsJson: string;
  ipAddress: string;
}

export interface Setting extends BaseDatabaseEntity {
  key: string;
  valueEncrypted: string;
  isSecret: boolean;
  description: string;
}

// ---------------- REGISTRO COMPLETO DE TABLAS SQLITE ----------------

export interface DatabaseEntityMap {
  Users: User;
  Profiles: Profile;
  Roles: Role;
  Permissions: Permission;
  RolePermissions: RolePermission;
  UserRoles: UserRole;
  Ministries: Ministry;
  MinistryMembers: MinistryMember;
  Events: Event;
  EventMembers: EventMember;
  EventItems: EventItem;
  Songs: Song;
  SongSections: SongSection;
  BibleVersions: BibleVersion;
  BibleBooks: BibleBook;
  BibleVerses: BibleVerse;
  BibleChapters: BibleChapter;
  Presentations: Presentation;
  Slides: Slide;
  MediaAssets: MediaAsset;
  Playlists: Playlist;
  PlaylistItems: PlaylistItem;
  ObsTemplates: ObsTemplate;
  ObsSessions: ObsSession;
  StageLayouts: StageLayout;
  StageMessages: StageMessage;
  StageSessions: StageSession;
  StageTimers: StageTimer;
  AudioPlayers: AudioPlayer;
  AudioOutputs: AudioOutput;
  AudioPlaylists: AudioPlaylist;
  AudioQueue: AudioQueueItem;
  AudioSessions: AudioSession;
  DriveConnections: DriveConnection;
  SyncQueue: SyncQueueItem;
  AuditLogs: AuditLog;
  Settings: Setting;
}

export type DatabaseTableName = keyof DatabaseEntityMap;

// Alias con nombres exactos de tabla SQLite para compatibilidad directa
export type Users = User;
export type Profiles = Profile;
export type Roles = Role;
export type Permissions = Permission;
export type RolePermissions = RolePermission;
export type UserRoles = UserRole;
export type Ministries = Ministry;
export type MinistryMembers = MinistryMember;
export type Events = Event;
export type EventMembers = EventMember;
export type EventItems = EventItem;
export type Songs = Song;
export type SongSections = SongSection;
export type BibleVersions = BibleVersion;
export type BibleBooks = BibleBook;
export type BibleVerses = BibleVerse;
export type Presentations = Presentation;
export type Slides = Slide;
export type MediaAssets = MediaAsset;
export type Playlists = Playlist;
export type PlaylistItems = PlaylistItem;
export type ObsTemplates = ObsTemplate;
export type ObsSessions = ObsSession;
export type StageLayouts = StageLayout;
export type StageMessages = StageMessage;
export type StageSessions = StageSession;
export type StageTimers = StageTimer;
export type AudioPlayers = AudioPlayer;
export type AudioOutputs = AudioOutput;
export type AudioPlaylists = AudioPlaylist;
export type AudioQueue = AudioQueueItem;
export type AudioSessions = AudioSession;
export type DriveConnections = DriveConnection;
export type SyncQueue = SyncQueueItem;
export type AuditLogs = AuditLog;
export type Settings = Setting;
