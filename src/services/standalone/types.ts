import { userHasPermission } from '../../../shared/permissions';
import type {
  AppModule,
  PermissionAction,
  RoleSlug,
  UserSessionInfo,
} from '../../../shared/types';

export const STANDALONE_SESSION_KEY = 'cdc_standalone_session_v1';

export interface StandaloneRoleRow {
  id: string;
  slug: RoleSlug;
  name: string;
  description: string;
  is_system: number;
  created_at: string;
  updated_at: string;
}

export interface StandalonePermissionRow {
  id: string;
  module: string;
  action: string;
  description: string;
  created_at: string;
  updated_at: string;
}

export interface StandaloneRolePermissionRow {
  id: string;
  role_id: string;
  permission_id: string;
  deleted_at: string | null;
}

export interface StandaloneUserRow {
  id: string;
  email: string;
  password_hash: string;
  display_name: string;
  phone: string;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface StandaloneSongSectionRow {
  id: string;
  song_id: string;
  section_type: string;
  label: string;
  lyrics: string;
  chords: string;
  sort_order: number;
}

export interface StandaloneSongRow {
  id: string;
  title: string;
  author: string;
  musical_key: string;
  bpm: number;
  category: string;
  background_url: string;
  version: number;
  created_at: string;
  updated_at: string;
  sections: StandaloneSongSectionRow[];
}

export interface StandaloneSlideRow {
  id: string;
  presentation_id: string;
  title: string;
  body: string;
  notes: string;
  background_url: string;
  layout_type: string;
  render_mode: string;
  slide_image_url: string;
  canvas_json: string;
  sort_order: number;
}

export interface StandalonePresentationRow {
  id: string;
  title: string;
  description: string;
  aspect_ratio: string;
  ministry_id: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  slides: StandaloneSlideRow[];
}

export interface StandaloneMediaAssetRow {
  id: string;
  title: string;
  media_type: 'image' | 'video' | 'audio' | 'youtube';
  source_type: 'local' | 'youtube' | 'drive' | 'url';
  url: string;
  mime_type: string;
  file_size: number;
  duration_sec: number;
  category: string;
  tags: string;
  drive_file_id: string;
  youtube_id: string;
  offline_cached: number;
  created_at: string;
  updated_at: string;
}

export interface StandaloneEventItemRow {
  id: string;
  event_id: string;
  item_type: string;
  reference_id: string;
  title: string;
  subtitle: string;
  payload_json: string;
  sort_order: number;
  duration_sec: number;
}

export interface StandaloneEventRow {
  id: string;
  name: string;
  event_date: string;
  event_time: string;
  ministry_id: string | null;
  responsible_user_id: string | null;
  status: 'draft' | 'approved' | 'live' | 'archived';
  notes: string;
  version: number;
  created_at: string;
  updated_at: string;
  items: StandaloneEventItemRow[];
  members: Array<{ id: string; event_id: string; user_id: string | null; member_name: string; role_label: string }>;
}

export interface StandaloneDbState {
  roles: StandaloneRoleRow[];
  permissions: StandalonePermissionRow[];
  rolePermissions: StandaloneRolePermissionRow[];
  users: StandaloneUserRow[];
  userRoles: Array<{ id: string; user_id: string; role_id: string; deleted_at: string | null }>;
  ministries: Array<{ id: string; name: string; description: string; color_hex: string; created_at: string; updated_at: string }>;
  ministryMembers: Array<{ id: string; ministry_id: string; user_id: string; member_role: string; created_at: string; updated_at: string }>;
  songs: StandaloneSongRow[];
  bibleVersions: Array<{ id: string; code: string; name: string; language: string }>;
  bibleBooks: Array<{ id: string; version_id: string; name: string; short_name: string; testament: 'AT' | 'NT'; book_order: number; chapters_count: number }>;
  bibleVerses: Array<{ id: string; version_id: string; book_id: string; chapter: number; verse: number; text: string; version: number; created_at: string; updated_at: string }>;
  bibleFetchedChapters: string[];
  presentations: StandalonePresentationRow[];
  mediaAssets: StandaloneMediaAssetRow[];
  events: StandaloneEventRow[];
  obsTemplates: Array<{ id: string; name: string; style_json: string; is_default: number; created_at: string; updated_at: string }>;
  stageLayouts: Array<{ id: string; profile_key: string; name: string; config_json: string }>;
  audioPlaylists: Array<{ id: string; name: string; category: string; description: string; items: unknown[]; items_json: string; created_at: string; updated_at: string }>;
  audioOutputs: Array<{ id: string; device_id: string; label: string; platform: string; is_default: number; assigned_deck: string }>;
  driveConnections: Array<{ id: string; user_id: string; account_email: string; folder_id: string; folder_name: string; status: string; last_sync_at: string }>;
  syncQueue: Array<{ id: string; entity_type: string; entity_id: string; operation: string; payload_json: string; entity_version: number; status: string; conflict_info: string; synced_at: string | null; created_at: string; updated_at: string }>;
  auditLogs: Array<{ id: string; user_id: string | null; user_email: string; action: string; entity_type: string; entity_id: string; details_json: string; created_at: string }>;
  settings: Record<string, { value: string; is_secret: boolean; description: string; updated_at: string }>;
}

export interface StandaloneRouteContext {
  db: StandaloneDbState;
  method: string;
  pathname: string;
  query: URLSearchParams;
  user: UserSessionInfo;
  options: RequestInit;
  jsonBody: Record<string, unknown>;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function uuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function hasPerm(user: UserSessionInfo, mod: AppModule, action: PermissionAction): boolean {
  return userHasPermission(user, mod, action);
}

export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
    reader.readAsDataURL(file);
  });
}
