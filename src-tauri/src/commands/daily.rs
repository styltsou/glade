//! Daily notes: where a folder's go, making one, and taking back one that was only looked at.
//! What a day's note is called is worked out by the frontend (`src/lib/dailyNotes.ts`).

use std::fs;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;

use super::note::{create_note_at, note_data, relative_of, NOTE_EDIT_LOCK};
use crate::error::AppError;
use crate::types::NoteData;
use crate::workspace_state::{self, obsidian_settings, CalendarNotes, DailyNotes};
use crate::{naming, vault};

#[derive(Debug, Serialize)]
pub struct DailyNotesInfo {
    own: DailyNotes,
    obsidian: DailyNotes,
    obsidian_folder: bool,
    /// The folder is left out of the sidebar.
    hidden: bool,
    calendar: CalendarNotes,
}

#[tauri::command]
pub async fn get_daily_notes(window: tauri::Window) -> Result<DailyNotesInfo, AppError> {
    let root = crate::workspace::root_for(&window)?;
    let state = workspace_state::load(&root)?;
    Ok(DailyNotesInfo {
        hidden: state.hide_daily_folder,
        calendar: state.calendar_notes,
        own: state.daily_notes,
        obsidian: obsidian_settings(&root),
        obsidian_folder: root.join(".obsidian").is_dir(),
    })
}

#[tauri::command]
pub async fn set_daily_notes(window: tauri::Window, values: DailyNotes) -> Result<(), AppError> {
    let root = crate::workspace::root_for(&window)?;
    workspace_state::update(&root, |state| state.daily_notes = values)?;
    Ok(())
}

#[tauri::command]
pub async fn set_daily_folder_hidden(window: tauri::Window, hidden: bool) -> Result<(), AppError> {
    let root = crate::workspace::root_for(&window)?;
    workspace_state::update(&root, |state| state.hide_daily_folder = hidden)?;
    Ok(())
}

#[tauri::command]
pub async fn set_calendar_notes(window: tauri::Window, values: CalendarNotes) -> Result<(), AppError> {
    let root = crate::workspace::root_for(&window)?;
    workspace_state::update(&root, |state| state.calendar_notes = values)?;
    Ok(())
}

#[derive(Debug, Serialize)]
pub struct DailyNote {
    note: NoteData,
    /// False when the file was there already: it is as it was.
    created: bool,
    /// Folders made for it, relative to the root, outermost first.
    folders: Vec<String>,
}

/// Make the folders `path` needs. An existing one is used whatever its name; a new one gets a name
/// every system can have. Returns those it made, outermost first.
fn make_folders(root: &Path, path: &str) -> Result<Vec<PathBuf>, AppError> {
    let mut made = Vec::new();
    let mut at = root.to_path_buf();
    let parents = Path::new(path).parent().map(Path::components).into_iter().flatten();
    for part in parents.filter(|part| matches!(part, Component::Normal(_))) {
        at.push(part);
        if at.is_dir() {
            continue;
        }
        let name = part.as_os_str().to_string_lossy();
        let result = match naming::checked_stem(&name, "") {
            Ok(checked) if checked == name => fs::create_dir(&at).map_err(AppError::from),
            Ok(_) => Err(AppError::InvalidPath(format!("“{name}” can't be a folder's name"))),
            Err(reason) => Err(AppError::InvalidPath(reason)),
        };
        if let Err(error) = result {
            remove_empty(&made);
            return Err(error);
        }
        made.push(at.clone());
    }
    Ok(made)
}

/// Remove folders with nothing in them, innermost first. Any other stays.
fn remove_empty(folders: &[PathBuf]) {
    for folder in folders.iter().rev() {
        let _ = fs::remove_dir(folder);
    }
}

/// Create the note, or find the one that is there: an existing file is never written to.
fn create_daily_at(root: &Path, path: &str, content: &str) -> Result<(PathBuf, bool, Vec<PathBuf>), AppError> {
    let full = crate::workspace::resolve_inside(root, path)?;
    if !vault::is_markdown(&full) {
        return Err(AppError::InvalidPath(format!("Not a markdown file: {path}")));
    }
    if Path::new(path).components().any(|part| part.as_os_str().to_string_lossy().starts_with('.')) {
        return Err(AppError::InvalidPath("Notes can't be created in hidden folders".into()));
    }
    if full.is_file() {
        return Ok((full, false, Vec::new()));
    }
    let name = full.file_name().unwrap_or_default().to_string_lossy();
    naming::checked_stem(&name, "md").map_err(AppError::InvalidPath)?;
    let folders = make_folders(root, path)?;
    match create_note_at(root, path, content) {
        Ok(full) => Ok((full, true, folders)),
        // Another program made it at the same moment.
        Err(_) if full.is_file() => Ok((full, false, folders)),
        Err(error) => {
            remove_empty(&folders);
            Err(error)
        }
    }
}

#[tauri::command]
pub async fn create_daily_note(window: tauri::Window, path: String, content: String) -> Result<DailyNote, AppError> {
    let _writing = crate::watch::writing(&window);
    let root = crate::workspace::root_for(&window)?;
    let (full, created, folders) = create_daily_at(&root, &path, &content)?;
    vault::invalidate_vault_cache();
    let text = if created { content } else { fs::read_to_string(&full)? };
    if !created {
        crate::watch::record_known(&full, text.as_bytes());
    }
    Ok(DailyNote {
        note: note_data(relative_of(&root, &full), &full, &text),
        created,
        folders: folders.iter().map(|folder| relative_of(&root, folder)).collect(),
    })
}

/// Remove a note that still holds exactly the text Glade made it with, and those of `folders`
/// (outermost first) this leaves empty. Returns whether it did.
fn discard_untouched_at(root: &Path, path: &str, content: &str, folders: &[String]) -> Result<bool, AppError> {
    let full = crate::workspace::resolve_inside(root, path)?;
    if !vault::is_markdown(&full) {
        return Err(AppError::InvalidPath(format!("Not a markdown file: {path}")));
    }
    let _edit = NOTE_EDIT_LOCK.lock().unwrap();
    match fs::read(&full) {
        Ok(bytes) if bytes == content.as_bytes() => fs::remove_file(&full)?,
        Ok(_) => return Ok(false),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(e.into()),
    }
    let folders: Vec<PathBuf> = folders
        .iter()
        .filter_map(|folder| crate::workspace::resolve_inside(root, folder).ok())
        .filter(|folder| folder != root)
        .collect();
    remove_empty(&folders);
    Ok(true)
}

#[tauri::command]
pub async fn discard_untouched_note(window: tauri::Window, path: String, content: String, folders: Vec<String>) -> Result<bool, AppError> {
    let root = crate::workspace::root_for(&window)?;
    let removed = discard_untouched_at(&root, &path, &content, &folders)?;
    if removed {
        workspace_state::forget_path(&root, &path)?;
        vault::invalidate_vault_cache();
    }
    Ok(removed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(root: &Path, folders: &[PathBuf]) -> Vec<String> {
        folders.iter().map(|folder| relative_of(root, folder)).collect()
    }

    #[test]
    fn obsidians_settings_count_only_where_they_can_be_read() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        assert_eq!(obsidian_settings(root), DailyNotes::default());
        fs::create_dir(root.join(".obsidian")).unwrap();
        let file = root.join(".obsidian/daily-notes.json");
        for broken in ["", "not json", "[]", "{}", r#"{"folder": 5, "format": null, "template": ["a"]}"#] {
            fs::write(&file, broken).unwrap();
            assert_eq!(obsidian_settings(root), DailyNotes::default(), "{broken}");
        }
        fs::write(&file, r#"{"folder": "journal", "format": 7, "template": "", "autorun": true}"#).unwrap();
        let read = obsidian_settings(root);
        assert_eq!((read.folder.as_deref(), read.format, read.template.as_deref()), (Some("journal"), None, Some("")));
    }

    #[test]
    fn creates_the_folders_a_note_needs() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir(root.join("journal")).unwrap();
        let (full, created, folders) = create_daily_at(root, "journal/2027/01/2027-01-05.md", "a\r\n").unwrap();
        assert!(created);
        assert_eq!(fs::read(&full).unwrap(), b"a\r\n");
        assert_eq!(names(root, &folders), ["journal/2027", "journal/2027/01"]);
        let (_, created, folders) = create_daily_at(root, "journal/2027/01/2027-01-06.md", "").unwrap();
        assert!(created && folders.is_empty());
    }

    #[test]
    fn an_existing_note_is_never_replaced() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("2027-01-05.md"), "mine").unwrap();
        let (full, created, _) = create_daily_at(dir.path(), "2027-01-05.md", "template").unwrap();
        assert!(!created);
        assert_eq!(fs::read_to_string(full).unwrap(), "mine");
    }

    #[test]
    fn nothing_is_made_outside_the_folder_or_hidden_or_with_a_bad_name() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("root");
        fs::create_dir(&root).unwrap();
        for bad in ["../x/a.md", "/tmp/glade-x/a.md", ".obsidian/a.md", "new/.b/a.md", "new/a.txt", "new/a:b.md", "new/c:d/a.md", "new/e./a.md"] {
            assert!(create_daily_at(&root, bad, "x").is_err(), "{bad}");
        }
        // Nor are folders left behind by the ones that failed halfway.
        assert_eq!(fs::read_dir(&root).unwrap().count(), 0);
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn only_an_untouched_note_is_taken_back() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let (_, _, folders) = create_daily_at(root, "daily/2027/a.md", "# Day\n").unwrap();
        let folders = names(root, &folders);
        create_daily_at(root, "daily/b.md", "").unwrap();

        fs::write(root.join("daily/2027/a.md"), "# Day\n\nText\n").unwrap();
        assert!(!discard_untouched_at(root, "daily/2027/a.md", "# Day\n", &folders).unwrap());
        fs::write(root.join("daily/2027/a.md"), "# Day\n").unwrap();
        assert!(discard_untouched_at(root, "daily/2027/a.md", "# Day\n", &folders).unwrap());
        // The folder that still has a note stays.
        assert!(!root.join("daily/2027").exists());
        assert!(root.join("daily/b.md").exists());
        // Already gone.
        assert!(!discard_untouched_at(root, "daily/2027/a.md", "# Day\n", &folders).unwrap());

        assert!(discard_untouched_at(root, "daily/b.md", "", &["".into(), "..".into(), "daily".into()]).unwrap());
        assert!(root.exists() && !root.join("daily").exists());
    }
}
