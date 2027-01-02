/** A vault directory under ~/.glade/vaults/ */
export interface Vault {
  id: string;
  name: string;
  slug: string;
  git_remote: string | null;
  created_at: string;
  last_opened: string;
}

/** A single entry in the vault (file or directory). */
export interface VaultEntry {
  /** Stable UUID for the entry */
  id: string;
  /** Display name (filename without extension for notes) */
  name: string;
  /** Relative path from vault root (e.g. "work/meetings.md") */
  path: string;
  /** Whether this is a directory */
  is_dir: boolean;
  /** Child entries (only populated for directories) */
  children: VaultEntry[];
  /** Last modified timestamp (ISO 8601) */
  modified: string | null;
  /** Creation timestamp (ISO 8601) */
  created_at: string | null;
  /** Tags from frontmatter (only populated for notes) */
  tags: string[];
  /** A Kanban board. Missing on an entry added since the folder was last read. */
  board?: boolean;
  /** The `date` property as it is written, which puts the note on the calendar. */
  date?: string | null;
}

/** Full note data including parsed frontmatter and body. */
export interface NoteData {
  /** Stable UUID */
  id: string;
  /** Relative path from vault root */
  path: string;
  /** Title from frontmatter (falls back to filename) */
  title: string;
  /** Tags from frontmatter */
  tags: string[];
  /** Created timestamp (ISO 8601) */
  created: string | null;
  /** Updated timestamp (ISO 8601) */
  updated: string | null;
  /** Markdown body (everything after frontmatter) */
  body: string;
  /** Short preview of the body */
  preview: string;
  /** Frontmatter as shown in the Properties panel */
  properties?: Properties;
}

/** One top-level frontmatter key. */
export interface PropertyEntry {
  key: string;
  value: unknown;
  /** Original text of this key's lines */
  raw: string;
  /** False for nested/multi-line/anchored values (read-only in the panel) */
  editable: boolean;
}

export interface Properties {
  /** "none" = no frontmatter block; "invalid" = unparseable, shown as text */
  status: "none" | "invalid" | "ok";
  /** Text between the fences, for "Edit as text" */
  yaml: string;
  entries: PropertyEntry[];
}

export type PropertyValue =
  | { kind: "scalar"; value: string }
  | { kind: "list"; value: string[] };

/** Tag with its usage count. */
export interface TagCount {
  name: string;
  count: number;
}

/** Lightweight note representation for the home view grid. */
export interface NoteCard {
  id: string;
  path: string;
  title: string;
  tags: string[];
  modified: string | null;
  preview: string;
  /** The start of the body, as markdown: all of it for a board, none for a PDF. */
  excerpt: string;
  pinned: boolean;
  /** A folder: only among what is pinned. */
  is_dir?: boolean;
}

/** Note result for command palette search. */
export interface NoteSearchResult {
  id: string;
  title: string;
  path: string;
  preview?: string;
  tags: string[];
  modified?: string | null;
  board?: boolean;
}

/** Settings for a folder's daily notes, null where nothing is set. "" is the root folder, or no template. */
export interface DailyNotesValues {
  folder: string | null;
  format: string | null;
  template: string | null;
}

export interface CalendarNotes {
  /** "" is the root folder. */
  folder: string;
  /** Ask each time, with `folder` suggested. */
  ask: boolean;
}

export interface DailyNotesInfo {
  /** Set in Glade, kept outside the folder. */
  own: DailyNotesValues;
  /** From `.obsidian/daily-notes.json`, which Glade only reads. */
  obsidian: DailyNotesValues;
  /** The folder is an Obsidian vault. */
  obsidian_folder: boolean;
  /** The daily notes folder is left out of the sidebar. */
  hidden?: boolean;
  /** Where notes made on a day in the calendar go. */
  calendar?: CalendarNotes;
}

/** What a window shows: an opened folder or a single loose file (null = Home). */
export interface Target {
  kind: "folder" | "file";
  /** Absolute path */
  path: string;
}

/** One row on the Home screen. */
export interface HomeEntry {
  path: string;
  name: string;
  /** False when the path no longer exists on disk. */
  exists: boolean;
}

export interface HomeData {
  pinned_folders: HomeEntry[];
  recent_folders: HomeEntry[];
  recent_files: HomeEntry[];
}

export type SyncProviderId = "google_drive" | "dropbox";

/** A cloud storage service folders can sync with. */
export interface SyncProvider {
  id: SyncProviderId;
  name: string;
  /** Whether there are keys to connect with: the user's own, or this build's. */
  configured: boolean;
  /** The client id of the user's own keys, when those are used. */
  own_key?: string | null;
  account: { id: string; name: string; email: string } | null;
  /** A sign-in is waiting for the browser. */
  connecting: boolean;
}

export type SyncState = "syncing" | "synced" | "paused" | "offline" | "signed_out" | "needs_review" | "error";

/** How the open folder's sync stands. */
export interface SyncFolder {
  provider: SyncProviderId;
  /** Its folder at the service. */
  remote_id: string;
  remote_name: string;
  state: SyncState;
  /** When it last finished (ISO 8601). */
  last_synced: string | null;
  /** Files moved so far in the running pass, once there are any to move, and the bytes that went up or came down for them. */
  progress: { done: number; total: number; bytes: number; total_bytes: number } | null;
  /** What went wrong, for `offline`, `signed_out` and `error`. */
  message: string | null;
  /** It can't go on as it was set up: its folder there is gone, or belongs to another account. */
  stuck: boolean;
  /** For `needs_review`: how many files the sync would delete, on which side, and which (the first of very many). */
  deletions: { here: number; there: number; files_here: string[]; files_there: string[] } | null;
  /** Files that could not be synced, with why. */
  skipped: { path: string; reason: string }[];
}

export interface SyncOverview {
  providers: SyncProvider[];
  /** The folder open in this window; null when it doesn't sync. */
  folder: SyncFolder | null;
}

/** What syncing the open folder with one kept at a service would do first. */
export interface SyncPreview {
  same: number;
  only_here: number;
  only_there: number;
  /** Different on the two sides, by which version is kept. */
  newer_here: number;
  newer_there: number;
  /** Those files (the first of very many). */
  differing: string[];
}

/** A folder Glade keeps at a service. */
export interface SyncRemoteFolder {
  id: string;
  name: string;
}
