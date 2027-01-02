//! Per-folder app state, kept in Glade's own data directory and keyed by the
//! folder's absolute path, so nothing is ever written inside user folders.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::config;
use crate::error::AppError;

/// Where the folder's daily notes go. What is missing isn't set; empty text is an answer too
/// (the root folder, or no template).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct DailyNotes {
    #[serde(default)]
    pub folder: Option<String>,
    #[serde(default)]
    pub format: Option<String>,
    #[serde(default)]
    pub template: Option<String>,
}

/// Where notes made on a day in the calendar go. No folder is the root.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct CalendarNotes {
    #[serde(default)]
    pub folder: String,
    /// Ask each time, with `folder` suggested.
    #[serde(default)]
    pub ask: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct WorkspaceState {
    /// Absolute root path this state belongs to (informational; the directory
    /// name is the lookup key).
    #[serde(default)]
    pub root: String,
    /// Pinned notes, as paths relative to the root.
    #[serde(default)]
    pub pinned: Vec<String>,
    /// Expanded folders in the tree (relative paths).
    #[serde(default)]
    pub expanded_folders: Vec<String>,
    /// The note that was open when the folder was last used.
    #[serde(default)]
    pub last_file: Option<String>,
    /// Per-note read (false) / edit (true) mode.
    #[serde(default)]
    pub edit_mode: std::collections::HashMap<String, bool>,
    /// Per-note scroll position.
    #[serde(default)]
    pub scroll: std::collections::HashMap<String, f64>,
    /// Version 2 stores one tab list per pane; older versions stored split pairs.
    #[serde(default)]
    pub tabs: Vec<Vec<Option<String>>>,
    #[serde(default)]
    pub active_tab: usize,
    #[serde(default)]
    pub focused_pane: usize,
    #[serde(default)]
    pub tab_layout_version: u8,
    #[serde(default)]
    pub active_tabs: Vec<usize>,
    #[serde(default)]
    pub split_ratio: f64,
    /// Recently closed tabs, newest last ("a.md", "sub/" for a folder, "./" for the root).
    #[serde(default)]
    pub closed_tabs: Vec<String>,
    /// How many tabs at the start of each pane are pinned.
    #[serde(default)]
    pub pinned_tabs: Vec<usize>,
    /// Files opened in this folder, most recent first (relative paths).
    #[serde(default)]
    pub recent_files: Vec<String>,
    #[serde(default)]
    pub daily_notes: DailyNotes,
    /// The daily notes folder is left out of the sidebar's tree.
    #[serde(default)]
    pub hide_daily_folder: bool,
    #[serde(default)]
    pub calendar_notes: CalendarNotes,
}

/// The parts of a folder's state the UI owns and saves as a whole. Pins and the
/// daily note settings have their own commands and are never overwritten by this.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct UiState {
    #[serde(default)]
    pub expanded_folders: Vec<String>,
    #[serde(default)]
    pub last_file: Option<String>,
    #[serde(default)]
    pub edit_mode: std::collections::HashMap<String, bool>,
    #[serde(default)]
    pub scroll: std::collections::HashMap<String, f64>,
    #[serde(default)]
    pub tabs: Vec<Vec<Option<String>>>,
    #[serde(default)]
    pub active_tab: usize,
    #[serde(default)]
    pub focused_pane: usize,
    #[serde(default)]
    pub tab_layout_version: u8,
    #[serde(default)]
    pub active_tabs: Vec<usize>,
    #[serde(default)]
    pub split_ratio: f64,
    /// Recently closed tabs, newest last ("a.md", "sub/" for a folder, "./" for the root).
    #[serde(default)]
    pub closed_tabs: Vec<String>,
    /// How many tabs at the start of each pane are pinned.
    #[serde(default)]
    pub pinned_tabs: Vec<usize>,
    /// Files opened in this folder, most recent first (relative paths).
    #[serde(default)]
    pub recent_files: Vec<String>,
}

impl WorkspaceState {
    pub fn ui(&self) -> UiState {
        UiState {
            expanded_folders: self.expanded_folders.clone(),
            last_file: self.last_file.clone(),
            edit_mode: self.edit_mode.clone(),
            scroll: self.scroll.clone(),
            tabs: self.tabs.clone(),
            active_tab: self.active_tab,
            focused_pane: self.focused_pane,
            tab_layout_version: self.tab_layout_version,
            active_tabs: self.active_tabs.clone(),
            split_ratio: self.split_ratio,
            closed_tabs: self.closed_tabs.clone(),
            pinned_tabs: self.pinned_tabs.clone(),
            recent_files: self.recent_files.clone(),
        }
    }

    pub fn apply_ui(&mut self, ui: UiState) {
        self.expanded_folders = ui.expanded_folders;
        self.last_file = ui.last_file;
        self.edit_mode = ui.edit_mode;
        self.scroll = ui.scroll;
        self.tabs = ui.tabs;
        self.active_tab = ui.active_tab;
        self.focused_pane = ui.focused_pane;
        self.tab_layout_version = ui.tab_layout_version;
        self.active_tabs = ui.active_tabs;
        self.split_ratio = ui.split_ratio;
        self.closed_tabs = ui.closed_tabs;
        self.pinned_tabs = ui.pinned_tabs;
        self.recent_files = ui.recent_files;
    }
}

/// Stable directory key for a root path.
pub fn key_for(root: &Path) -> String {
    let canonical = fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    let digest = Sha256::digest(canonical.to_string_lossy().as_bytes());
    digest.iter().take(8).map(|b| format!("{:02x}", b)).collect()
}

fn state_file_in(base: &Path, root: &Path) -> PathBuf {
    base.join("workspaces").join(key_for(root)).join("state.json")
}

pub fn load_in(base: &Path, root: &Path) -> WorkspaceState {
    fs::read_to_string(state_file_in(base, root))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_else(|| WorkspaceState {
            root: root.to_string_lossy().to_string(),
            ..Default::default()
        })
}

pub fn save_in(base: &Path, root: &Path, state: &WorkspaceState) -> Result<(), AppError> {
    let file = state_file_in(base, root);
    if let Some(dir) = file.parent() {
        fs::create_dir_all(dir)?;
    }
    let mut state = state.clone();
    state.root = root.to_string_lossy().to_string();
    let json = serde_json::to_string_pretty(&state).map_err(|e| AppError::Internal(e.to_string()))?;
    fs::write(file, json)?;
    Ok(())
}

/// Commands run side by side: a window saves its tabs on its own, while pins and the daily note
/// settings are changed by commands of theirs. Each would undo the other, or read half a file.
static STATE: Mutex<()> = Mutex::new(());

pub fn load(root: &Path) -> Result<WorkspaceState, AppError> {
    let _one_at_a_time = STATE.lock().unwrap();
    Ok(load_in(&config::get_config_dir()?, root))
}

/// Change a folder's state. Nothing is written when it stays the same.
pub fn update(root: &Path, change: impl FnOnce(&mut WorkspaceState)) -> Result<WorkspaceState, AppError> {
    update_in(&config::get_config_dir()?, root, change)
}

fn update_in(base: &Path, root: &Path, change: impl FnOnce(&mut WorkspaceState)) -> Result<WorkspaceState, AppError> {
    let _one_at_a_time = STATE.lock().unwrap();
    let before = load_in(base, root);
    let mut state = before.clone();
    change(&mut state);
    if state != before {
        save_in(base, root, &state)?;
    }
    Ok(state)
}

/// Carry a folder's saved state to a new path (after the user locates a moved
/// folder). No-op when there is no saved state.
pub fn move_state_in(base: &Path, old_root: &Path, new_root: &Path) -> Result<(), AppError> {
    let old_dir = state_file_in(base, old_root);
    let old_dir = old_dir.parent().unwrap();
    if !old_dir.exists() {
        return Ok(());
    }
    let mut state = load_in(base, old_root);
    state.root = new_root.to_string_lossy().to_string();
    save_in(base, new_root, &state)?;
    let new_dir = state_file_in(base, new_root);
    if old_dir != new_dir.parent().unwrap() {
        fs::remove_dir_all(old_dir)?;
    }
    Ok(())
}

/// Forget everything saved for a folder.
pub fn discard_in(base: &Path, root: &Path) -> Result<(), AppError> {
    let file = state_file_in(base, root);
    if let Some(dir) = file.parent() {
        if dir.exists() {
            fs::remove_dir_all(dir)?;
        }
    }
    Ok(())
}

/// Pin a note (idempotent). Returns the updated state.
pub fn pin(root: &Path, path: &str) -> Result<WorkspaceState, AppError> {
    update(root, |state| {
        if !state.pinned.iter().any(|p| p == path) {
            state.pinned.push(path.to_string());
        }
    })
}

pub fn unpin(root: &Path, path: &str) -> Result<WorkspaceState, AppError> {
    update(root, |state| state.pinned.retain(|p| p != path))
}

/// The settings of Obsidian's daily notes plugin. Read only: a file that can't be read, and a value
/// that isn't text, count as not set.
pub fn obsidian_settings(root: &Path) -> DailyNotes {
    let json = fs::read_to_string(root.join(".obsidian/daily-notes.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(text.trim_start_matches('\u{feff}')).ok())
        .unwrap_or_default();
    let text = |key: &str| json.get(key).and_then(|value| value.as_str()).map(str::to_string);
    DailyNotes { folder: text("folder"), format: text("format"), template: text("template") }
}

/// Where `path` is after `from` (a note or folder) moved to `to`; None when that leaves it alone.
fn moved(path: &str, from: &str, to: &str) -> Option<String> {
    let rest = path.strip_prefix(from.trim_end_matches('/'))?;
    (rest.is_empty() || rest.starts_with('/')).then(|| format!("{}{rest}", to.trim_end_matches('/')))
}

impl WorkspaceState {
    /// What is kept about a note or folder follows it: its pin, and being the daily notes folder,
    /// their template or the folder for the calendar's notes. Obsidian's own settings are never written, so a place that comes from there
    /// becomes a value of Glade's.
    fn follow(&mut self, obsidian: &DailyNotes, from: &str, to: &str) {
        for pin in &mut self.pinned {
            if let Some(path) = moved(pin, from, to) {
                *pin = path;
            }
        }
        if let Some(folder) = moved(&self.calendar_notes.folder, from, to) {
            self.calendar_notes.folder = folder;
        }
        let used = |own: &Option<String>, theirs: &Option<String>| {
            own.as_deref().or(theirs.as_deref()).map(|path| path.trim().trim_matches('/').to_string())
        };
        let daily = &mut self.daily_notes;
        if let Some(folder) = used(&daily.folder, &obsidian.folder).and_then(|folder| moved(&folder, from, to)) {
            daily.folder = Some(folder);
        }
        if let Some(template) = used(&daily.template, &obsidian.template).filter(|template| !template.is_empty()) {
            // It can be written without its extension, as Obsidian does, and stays that way.
            let path = if crate::vault::is_markdown(Path::new(&template)) {
                moved(&template, from, to)
            } else {
                moved(&format!("{template}.md"), from, to).map(|path| path.strip_suffix(".md").unwrap_or(&path).to_string())
            };
            if path.is_some() {
                daily.template = path;
            }
        }
    }
}

/// After a rename or move of a note or folder: pins and the daily note settings follow.
pub fn rename_path(root: &Path, from: &str, to: &str) -> Result<(), AppError> {
    let obsidian = obsidian_settings(root);
    update(root, |state| state.follow(&obsidian, from, to))?;
    Ok(())
}

/// Drop pinned paths under `path` (note or folder deleted).
pub fn forget_path(root: &Path, path: &str) -> Result<(), AppError> {
    let prefix = format!("{}/", path.trim_end_matches('/'));
    update(root, |state| state.pinned.retain(|p| p != path && !p.starts_with(&prefix)))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pin_state_round_trips_outside_the_folder() {
        let base = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();
        let mut st = load_in(base.path(), root.path());
        st.pinned.push("a.md".into());
        save_in(base.path(), root.path(), &st).unwrap();

        assert_eq!(load_in(base.path(), root.path()).pinned, vec!["a.md"]);
        // Nothing was created inside the user's folder.
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 0);
    }

    fn daily(folder: Option<&str>, template: Option<&str>) -> DailyNotes {
        DailyNotes { folder: folder.map(Into::into), format: None, template: template.map(Into::into) }
    }

    fn after(own: DailyNotes, obsidian: DailyNotes, from: &str, to: &str) -> DailyNotes {
        let mut state = WorkspaceState { daily_notes: own, ..Default::default() };
        state.follow(&obsidian, from, to);
        state.daily_notes
    }

    #[test]
    fn daily_note_settings_follow_a_move() {
        let none = DailyNotes::default;
        // The folder itself, moved, and with the one it is in.
        assert_eq!(after(daily(Some("daily"), None), none(), "daily", "journal"), daily(Some("journal"), None));
        assert_eq!(after(daily(Some("/daily/"), None), none(), "daily", "notes/daily"), daily(Some("notes/daily"), None));
        assert_eq!(after(daily(Some("me/daily"), Some("me/t/day.md")), none(), "me", "I"), daily(Some("I/daily"), Some("I/t/day.md")));
        // The template, written with its extension or without.
        assert_eq!(after(daily(None, Some("t/day")), none(), "t/day.md", "t/today.md"), daily(None, Some("t/today")));
        assert_eq!(after(daily(None, Some("t/day.md")), none(), "t/day.md", "day.md"), daily(None, Some("day.md")));
        assert_eq!(after(daily(None, Some("t/day")), none(), "t", "templates"), daily(None, Some("templates/day")));
    }

    #[test]
    fn the_calendars_folder_follows_a_move() {
        let after = |folder: &str, from: &str, to: &str| {
            let mut state = WorkspaceState { calendar_notes: CalendarNotes { folder: folder.into(), ask: true }, ..Default::default() };
            state.follow(&DailyNotes::default(), from, to);
            (state.calendar_notes.folder, state.calendar_notes.ask)
        };
        assert_eq!(after("me/events", "me", "I"), ("I/events".into(), true));
        assert_eq!(after("events", "events2", "x"), ("events".into(), true));
        // The root moves nowhere.
        assert_eq!(after("", "a", "b"), ("".into(), true));
    }

    #[test]
    fn daily_note_settings_stay_when_something_else_moves() {
        let own = || daily(Some("daily"), Some("t/day"));
        for (from, to) in [("daily2", "x"), ("dail", "x"), ("daily/2027", "daily/old"), ("daily/2027-01-05.md", "a.md"), ("t/day", "x"), ("t/day.md.md", "x.md")] {
            assert_eq!(after(own(), DailyNotes::default(), from, to), own(), "{from}");
        }
        // The root folder and no template are no places to follow.
        assert_eq!(after(daily(Some(""), Some("")), DailyNotes::default(), "a", "b"), daily(Some(""), Some("")));
        assert_eq!(after(DailyNotes::default(), DailyNotes::default(), "a", "b"), DailyNotes::default());
    }

    #[test]
    fn a_place_from_obsidian_becomes_glades_own_when_it_moves() {
        let obsidian = || daily(Some("daily"), Some("t/day"));
        assert_eq!(after(DailyNotes::default(), obsidian(), "daily", "journal"), daily(Some("journal"), None));
        // Glade's own value is the one in use.
        assert_eq!(after(daily(Some("log"), None), obsidian(), "daily", "journal"), daily(Some("log"), None));
        assert_eq!(after(daily(None, Some("")), obsidian(), "t", "x"), daily(None, Some("")));
    }

    #[test]
    fn changes_made_at_the_same_time_are_all_kept() {
        let base = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();
        let (base, root) = (base.path(), root.path());
        update_in(base, root, |state| state.daily_notes.folder = Some("daily".into())).unwrap();
        std::thread::scope(|scope| {
            scope.spawn(|| for i in 0..50 {
                update_in(base, root, |state| state.apply_ui(UiState { active_tab: i, ..Default::default() })).unwrap();
            });
            scope.spawn(|| for i in 0..50 {
                update_in(base, root, |state| state.pinned.push(format!("{i}.md"))).unwrap();
            });
        });
        let state = load_in(base, root);
        assert_eq!((state.pinned.len(), state.active_tab), (50, 49));
        assert_eq!(state.daily_notes.folder.as_deref(), Some("daily"));
    }

    #[test]
    fn locate_carries_state_and_remove_discards_it() {
        let base = tempfile::tempdir().unwrap();
        let old = tempfile::tempdir().unwrap();
        let new = tempfile::tempdir().unwrap();
        let mut st = load_in(base.path(), old.path());
        st.pinned.push("a.md".into());
        save_in(base.path(), old.path(), &st).unwrap();

        move_state_in(base.path(), old.path(), new.path()).unwrap();
        assert_eq!(load_in(base.path(), new.path()).pinned, vec!["a.md"]);
        assert!(load_in(base.path(), old.path()).pinned.is_empty());

        discard_in(base.path(), new.path()).unwrap();
        assert!(load_in(base.path(), new.path()).pinned.is_empty());
    }

    #[test]
    fn ui_state_round_trips_without_touching_pins_or_daily_notes() {
        let base = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();
        let mut st = load_in(base.path(), root.path());
        st.pinned.push("a.md".into());
        st.daily_notes.folder = Some("".into());
        save_in(base.path(), root.path(), &st).unwrap();

        let mut st = load_in(base.path(), root.path());
        st.apply_ui(UiState {
            expanded_folders: vec!["docs".into()],
            last_file: Some("docs/a.md".into()),
            edit_mode: [("docs/a.md".to_string(), true)].into(),
            scroll: [("docs/a.md".to_string(), 120.0)].into(),
            tabs: vec![vec![Some("docs/a.md".into()), None], vec![Some("b.md".into())]],
            active_tab: 1,
            focused_pane: 0,
            tab_layout_version: 2,
            active_tabs: vec![0, 0],
            split_ratio: 0.5,
            closed_tabs: vec!["old.md".into(), "docs/".into()],
            pinned_tabs: vec![1, 0],
            recent_files: vec!["paper.pdf".into(), "docs/a.md".into()],
        });
        save_in(base.path(), root.path(), &st).unwrap();

        let back = load_in(base.path(), root.path());
        assert_eq!(back.pinned, vec!["a.md"]);
        assert_eq!(back.daily_notes, DailyNotes { folder: Some("".into()), format: None, template: None });
        assert_eq!(back.ui().last_file.as_deref(), Some("docs/a.md"));
        assert_eq!(back.ui().expanded_folders, vec!["docs"]);
        assert_eq!(back.ui().scroll["docs/a.md"], 120.0);
        assert_eq!(back.ui().tabs.len(), 2);
        assert_eq!(back.ui().tabs[0][0].as_deref(), Some("docs/a.md"));
        assert_eq!(back.ui().active_tab, 1);
        assert_eq!(back.ui().tab_layout_version, 2);
        assert_eq!(back.ui().active_tabs, vec![0, 0]);
        assert_eq!(back.ui().closed_tabs, vec!["old.md", "docs/"]);
        assert_eq!(back.ui().split_ratio, 0.5);
        assert_eq!(back.ui().pinned_tabs, vec![1, 0]);
        assert_eq!(back.ui().recent_files, vec!["paper.pdf", "docs/a.md"]);
        // Older state files without these fields still load.
        let old = r#"{"root":"/x","pinned":["p.md"]}"#;
        let parsed: WorkspaceState = serde_json::from_str(old).unwrap();
        assert_eq!(parsed.pinned, vec!["p.md"]);
        assert!(parsed.expanded_folders.is_empty());
        assert_eq!(parsed.daily_notes, DailyNotes::default());
    }

    #[test]
    fn keys_differ_per_root() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        assert_ne!(key_for(a.path()), key_for(b.path()));
        assert_eq!(key_for(a.path()).len(), 16);
    }
}
