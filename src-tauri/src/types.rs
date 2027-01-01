use serde::{Deserialize, Serialize};

pub const MAX_RECENTS: usize = 6;
/// Cap for the recent folders / recent files lists shown on Home.
pub const MAX_RECENT_ITEMS: usize = 30;
pub const PREVIEW_LENGTH: usize = 120;
/// Markdown sent with a note's card, in characters: more than the card has room for.
pub const EXCERPT_LENGTH: usize = 1200;

/// A vault directory under ~/.glade/vaults/
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Vault {
    pub id: String,
    pub name: String,
    pub slug: String,
    pub git_remote: Option<String>,
    pub created_at: String,
    pub last_opened: String,
}

/// A single entry in the vault (file or directory).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultEntry {
    /// Stable UUID for the entry
    pub id: String,
    /// Display name (filename without extension for notes)
    pub name: String,
    /// Relative path from vault root (e.g. "work/meetings.md")
    pub path: String,
    /// Whether this is a directory
    pub is_dir: bool,
    /// Child entries (only populated for directories)
    pub children: Vec<VaultEntry>,
    /// Last modified timestamp (ISO 8601)
    pub modified: Option<String>,
    /// Creation timestamp (ISO 8601)
    pub created_at: Option<String>,
    /// Tags from frontmatter (only populated for notes)
    pub tags: Vec<String>,
    /// A Kanban board: a note whose frontmatter says so.
    #[serde(default)]
    pub board: bool,
    /// The `date` property's text, for the calendar. What it means is worked out by the frontend.
    #[serde(default)]
    pub date: Option<String>,
}

/// Full note data including parsed frontmatter and body.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NoteData {
    /// Stable UUID
    pub id: String,
    /// Relative path from vault root
    pub path: String,
    /// Title from frontmatter (falls back to filename)
    pub title: String,
    /// Tags from frontmatter
    pub tags: Vec<String>,
    /// Created timestamp (ISO 8601)
    pub created: Option<String>,
    /// Updated timestamp (ISO 8601)
    pub updated: Option<String>,
    /// Markdown body (everything after frontmatter)
    pub body: String,
    /// Short preview of the body (first ~100 chars)
    pub preview: String,
    /// Frontmatter as shown in the Properties panel
    #[serde(default)]
    pub properties: crate::frontmatter::Properties,
}

/// Metadata read from a note. Read-only: Glade never serializes this back
/// into files.
#[derive(Debug, Clone, Default)]
pub struct NoteMeta {
    /// Displayed title: first H1 (None when absent; callers use the filename).
    pub title: Option<String>,
    pub tags: Vec<String>,
    /// `created`/`date` frontmatter value, if the file already has one.
    pub created: Option<String>,
}

/// A lightweight card representation used in the home view.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NoteCard {
    /// Stable UUID
    pub id: String,
    /// Relative path from vault root
    pub path: String,
    /// Title from frontmatter (falls back to filename)
    pub title: String,
    /// Tags from frontmatter
    pub tags: Vec<String>,
    /// Last modified timestamp (ISO 8601)
    pub modified: Option<String>,
    /// Short preview of the body
    pub preview: String,
    /// The start of the body, as markdown: all of it for a board, none for a PDF
    pub excerpt: String,
    /// Whether the note is pinned
    pub pinned: bool,
    /// A folder: only among what is pinned
    pub is_dir: bool,
}

/// Persistent sound mixer state for one sound.
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct SoundState {
    pub enabled: bool,
    pub volume: f64,
}

/// The persistent sidebar UI state.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SidebarState {
    pub collapsed: bool,
    pub tags_collapsed: bool,
    #[serde(default)]
    pub pinned_collapsed: bool,
    pub width: u32,
    pub tags_height: u32,
    #[serde(default = "default_pinned_height")]
    pub pinned_height: u32,
    #[serde(default)]
    pub expanded_folders: Vec<String>,
    #[serde(default)]
    pub sound_states: std::collections::HashMap<String, SoundState>,
}

fn default_pinned_height() -> u32 {
    150
}

impl Default for SidebarState {
    fn default() -> Self {
        Self {
            collapsed: false,
            tags_collapsed: true,
            pinned_collapsed: false,
            width: 260,
            tags_height: 200,
            pinned_height: 150,
            expanded_folders: Vec::new(),
            sound_states: std::collections::HashMap::new(),
        }
    }
}

/// The full local app config (not synced to Git).
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AppConfig {
    #[serde(default)]
    pub vaults: Vec<Vault>,
    pub active_vault_id: Option<String>,
    #[serde(default)]
    pub recents: Vec<String>,
    #[serde(default)]
    pub sidebar: SidebarState,
    /// Bumped by one-time migrations (0 = never migrated).
    #[serde(default)]
    pub schema_version: u32,
    /// Absolute paths, most recent first.
    #[serde(default)]
    pub recent_folders: Vec<String>,
    #[serde(default)]
    pub recent_files: Vec<String>,
    #[serde(default)]
    pub pinned_folders: Vec<String>,
    /// Roots that were open when the app last quit (restored on launch).
    #[serde(default)]
    pub session_roots: Vec<String>,
    /// Migrated folders whose notes still hold keys Glade used to write
    /// (`id`, `pinned`); the user is offered a one-time cleanup.
    #[serde(default)]
    pub legacy_cleanup_roots: Vec<String>,
    /// Whether the Properties panel is collapsed (applies to every note).
    #[serde(default)]
    pub properties_collapsed: bool,
    /// The app icon picked in Settings, "light" or "dark"; empty = light.
    #[serde(default)]
    pub app_icon: String,
    /// Subfolder (next to the note) where new images are saved; empty = next to the note.
    #[serde(default)]
    pub image_folder: String,
}

/// Tag with its usage count across all notes.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TagCount {
    pub name: String,
    pub count: u32,
}
