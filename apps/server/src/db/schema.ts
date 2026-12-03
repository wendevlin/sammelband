// Row types for the domain tables, plus the Kysely `Database` interface. The
// tables themselves are created by src/db/migrations (domain) and better-auth's
// migrator (user, session, account, verification).

import type { MediaKind, Role, SortMode, VideoStatus } from "@sammelband/shared";

export type Folder = {
  id: string;
  tenant_id: string;
  name: string;
  parent_id: string | null;
  created_by: string | null;
  created_at: number;
};

export type Album = {
  id: string;
  tenant_id: string;
  title: string;
  slug: string;
  short_id: string;
  description: string | null;
  folder_id: string | null;
  cover_photo_id: string | null;
  /** Kept up to date by imageService.albumChanged(). */
  cover_filename: string | null;
  /** "book" or "calendar" (AlbumKind). */
  kind: string;
  /** Calendars: JSON CalendarSettings; read with toAlbum(). */
  calendar: string | null;
  created_by: string | null;
  created_at: number;
  updated_at: number;
};

/** A part of an album; photos point at it with `section_id`. */
export type Section = {
  id: string;
  tenant_id: string;
  album_id: string;
  sort_order: number;
  title: string;
  /** Markdown. */
  text: string;
  /** 0/1: border and tinted background. */
  highlight: number;
  created_at: number;
  updated_at: number;
};

export type ImageFile = {
  id: string;
  tenant_id: string;
  content_hash: string;
  filename: string;
  width: number;
  height: number;
  file_size: number;
  placeholder: string;
  created_at: number;
  /** "image", or "video": then `filename` is its poster frame. */
  kind: MediaKind;
  duration_ms: number | null;
  /** The converted video, once `video_status` is "ready". */
  video_filename: string | null;
  video_status: VideoStatus | null;
  /** The uploaded file, kept until it is converted. */
  video_source: string | null;
  /** Where in the video the poster is from. */
  poster_ms: number | null;
};

export type Photo = {
  id: string;
  tenant_id: string;
  album_id: string;
  section_id: string;
  sort_order: number;
  image_file_id: string;
  caption: string | null;
  uploaded_by: string | null;
  uploaded_at: number;
  /** Edited photos: the original the shown image (`image_file_id`) was made from. */
  source_image_file_id: string | null;
  /** Edited photos: what was done, JSON (PhotoEdit). */
  edit: string | null;
};

/** A Sammelband: an isolated set of users, folders, albums and photos. */
export type Tenant = {
  id: string;
  name: string;
  quota_bytes: number | null; // null = unlimited
  storage_used_bytes: number; // originals and PDF exports
  suspended_at: number | null;
  created_at: number;
  /** IANA zone, e.g. "Europe/Vienna": share links expire at the end of a day here. */
  timezone: string;
  /** 0/1: every user must set up two-factor authentication. */
  two_factor_required: number;
  /** 0/1: users may export albums as PDF. */
  pdf_export_enabled: number;
  /** JSON list of the built-in print profiles switched off here. */
  disabled_export_profiles: string;
};

/** A PDF of an album; `options` is JSON (ExportOptions), the file lives under exports/. */
export type AlbumExportRow = {
  id: string;
  tenant_id: string;
  album_id: string;
  name: string;
  format: string;
  options: string;
  status: string;
  progress: number;
  error_code: string | null;
  page_count: number | null;
  file_size: number | null;
  filename: string | null;
  created_by: string | null;
  created_at: number;
  finished_at: number | null;
  /** The album's `updated_at` the PDF was rendered from. */
  album_updated_at: number | null;
  /** JSON ExportProfileSnapshot it was made with; null before print profiles. */
  profile: string | null;
  /** The separate cover's file, next to `filename`. */
  cover_filename: string | null;
  /** JSON list of ExportWarning. */
  warnings: string | null;
};

/** A print profile of a Sammelband's own; `spec` is JSON (ExportProfileSpec). */
export type ExportProfileRow = {
  id: string;
  tenant_id: string;
  name: string;
  spec: string;
  enabled: number;
  created_at: number;
  updated_at: number;
};

/** A photo source switched on for a Sammelband; `config` is JSON (per source). */
export type SourceSetting = {
  tenant_id: string;
  source: string;
  enabled: number;
  config: string;
  updated_at: number;
};

/** A user's account at a photo source; `credentials` is encrypted JSON. */
export type SourceAccount = {
  id: string;
  tenant_id: string;
  user_id: string;
  source: string;
  name: string | null;
  label: string;
  /** JSON, this account's server etc. */
  config: string;
  credentials: string;
  /** Where the picker opens, chosen in the profile; null for the top. */
  start_location: string | null;
  created_at: number;
  updated_at: number;
};

/** Instance-wide settings of the superadmin; `value` is JSON. */
export type InstanceSetting = {
  key: string;
  value: string;
};

export type TenantInvite = {
  id: string;
  tenant_id: string;
  token_hash: string;
  role: Role;
  expires_at: number;
  used_at: number | null;
  created_at: number;
};

export type { SortMode };

/** A user's sort mode for one container: "root" or a folder id. */
export type FolderSort = {
  tenant_id: string;
  user_id: string;
  folder_key: string;
  mode: SortMode;
};

export type AlbumPosition = {
  tenant_id: string;
  user_id: string;
  album_id: string;
  position: number;
};

export type FolderPosition = {
  tenant_id: string;
  user_id: string;
  folder_id: string;
  position: number;
};

/** A public link to an album or a folder (with its sub-folders). */
export type ShareLink = {
  id: string;
  tenant_id: string;
  token: string;
  album_id: string | null;
  folder_id: string | null;
  password_hash: string | null;
  expires_at: number | null;
  created_by: string | null;
  created_at: number;
  /** The PDF export whose QR codes lead here; the link goes with it. */
  export_id: string | null;
  /** 0/1: shows only the album's videos (links of PDF exports). */
  videos_only: number;
  /** What the link was for, once its PDF is deleted. */
  label: string | null;
};

/** The columns of better-auth's tables that app code touches directly. */
type UserTable = {
  id: string;
  email: string;
  name: string;
  role: Role;
  tenantId: string | null;
  superadmin: boolean | number; // SQLite returns 0/1
  /** Avatar URL (better-auth's field), set by the profile service. */
  image: string | null;
  /** UI language, null = follow the browser. */
  locale: string | null;
  /** Set by better-auth's twoFactor plugin once a code was verified. */
  twoFactorEnabled: boolean | number | null;
  createdAt: string | Date;
  updatedAt: string | Date;
};

/** better-auth's twoFactor plugin: the TOTP secret and backup codes (encrypted). */
type TwoFactorTable = {
  id: string;
  userId: string;
};

/** Only the columns app code reads: trusted-device records of the twoFactor plugin. */
type VerificationTable = {
  id: string;
  identifier: string;
  value: string;
};

type SessionTable = {
  id: string;
  userId: string;
};

type AccountTable = {
  id: string;
  userId: string;
};

export type Database = {
  tenants: Tenant;
  tenant_invites: TenantInvite;
  user: UserTable;
  session: SessionTable;
  account: AccountTable;
  verification: VerificationTable;
  twoFactor: TwoFactorTable;
  instance_settings: InstanceSetting;
  folders: Folder;
  albums: Album;
  sections: Section;
  album_exports: AlbumExportRow;
  export_profiles: ExportProfileRow;
  image_files: ImageFile;
  photos: Photo;
  folder_sort: FolderSort;
  album_positions: AlbumPosition;
  folder_positions: FolderPosition;
  share_links: ShareLink;
  source_settings: SourceSetting;
  source_accounts: SourceAccount;
};
