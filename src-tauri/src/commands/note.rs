use std::fs;
use std::path::Path;
use std::sync::Mutex;

use crate::config;
use crate::error::AppError;
use crate::frontmatter::{self, TitleSource};
use crate::naming;
use crate::types::{NoteCard, NoteData};
use crate::vault;
use crate::workspace_state;

// Body saves and property edits both preserve part of the current file.
pub(crate) static NOTE_EDIT_LOCK: Mutex<()> = Mutex::new(());

pub(super) fn stem_of(path: &Path) -> String {
    path.file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "Untitled".into())
}

/// The extension of a note, as written (`md`, `MDX`, `markdown`...).
fn extension_of(path: &Path) -> String {
    path.extension().map(|e| e.to_string_lossy().to_string()).unwrap_or_else(|| "md".into())
}

pub(super) fn relative_of(root: &Path, full: &Path) -> String {
    full.strip_prefix(root)
        .unwrap_or(full)
        .to_string_lossy()
        .to_string()
}

pub(super) fn note_data(path: String, full_path: &Path, content: &str) -> NoteData {
    let (meta, body) = vault::parse_frontmatter(content);
    let (created, modified) = vault::fs_times(full_path);
    NoteData {
        id: path.clone(),
        path,
        title: meta.title.filter(|t| !t.is_empty()).unwrap_or_else(|| stem_of(full_path)),
        tags: meta.tags,
        created,
        updated: modified,
        preview: vault::make_preview(&body),
        properties: frontmatter::properties(content),
        body,
    }
}

/// Read a note file and return its parsed data. Never modifies the file.
#[tauri::command]
pub async fn read_note(window: tauri::Window, path: String) -> Result<NoteData, AppError> {
    let vault_path = crate::workspace::root_for(&window)?;
    let full_path = crate::workspace::resolve_markdown(&vault_path, &path)?;

    if !full_path.exists() {
        return Err(AppError::NotFound(format!("Note not found: {}", path)));
    }

    let content = fs::read_to_string(&full_path)?;
    // This is what the user now sees; later differences on disk are external.
    crate::watch::record_known(&full_path, content.as_bytes());
    Ok(note_data(path, &full_path, &content))
}

/// Read PDF bytes without parsing or changing the document. A file over
/// `max_bytes` is refused without being read.
#[tauri::command]
pub async fn read_pdf(window: tauri::Window, path: String, max_bytes: Option<u64>) -> Result<tauri::ipc::Response, AppError> {
    let root = crate::workspace::root_for(&window)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        if let Some(max) = max_bytes {
            check_size(&root.join(&path), max)?;
        }
        read_pdf_at(&root, &path)
    })
        .await
        .map_err(|error| AppError::Internal(error.to_string()))??;
    Ok(tauri::ipc::Response::new(bytes))
}

fn check_size(full: &Path, max: u64) -> Result<(), AppError> {
    if fs::metadata(full)?.len() > max {
        return Err(AppError::InvalidPath(format!("Larger than {} bytes: {}", max, full.display())));
    }
    Ok(())
}

pub(super) fn read_pdf_at(root: &Path, path: &str) -> Result<Vec<u8>, AppError> {
    let full = root.join(path);
    if !vault::is_pdf(&full) {
        return Err(AppError::InvalidPath(format!("Not a PDF file: {}", path)));
    }
    Ok(fs::read(full)?)
}

/// Write a note's body, keeping its existing frontmatter text exactly as is.
/// Returns false (and touches nothing) when the file would be byte-identical.
#[cfg(test)]
pub fn write_body(full_path: &Path, content: &str) -> Result<bool, AppError> {
    write_body_checked(full_path, content, false)
}

/// Like `write_body`, but refuses to overwrite a file that changed on disk
/// since Glade last read or wrote it, or to bring back one that is gone
/// (renamed, moved, deleted), unless `force` is set.
pub fn write_body_checked(full_path: &Path, content: &str, force: bool) -> Result<bool, AppError> {
    let _edit = NOTE_EDIT_LOCK.lock().unwrap();
    if !force && !full_path.exists() {
        return Err(AppError::NotFound(format!("{} was moved or deleted", full_path.display())));
    }
    if !force && crate::watch::disk_state(full_path) == crate::watch::DiskState::Modified {
        return Err(AppError::Conflict(format!("{} changed on disk", full_path.display())));
    }
    let existing = if full_path.exists() {
        Some(fs::read_to_string(full_path)?)
    } else {
        None
    };

    let head = existing
        .as_deref()
        .and_then(|e| frontmatter::split(e).map(|p| p.head))
        .unwrap_or("");
    let full_content = format!("{}{}", head, content);

    if existing.as_deref() == Some(full_content.as_str()) {
        return Ok(false);
    }

    if let Some(parent) = full_path.parent() {
        fs::create_dir_all(parent)?;
    }
    crate::watch::write_file(full_path, full_content)?;
    Ok(true)
}

/// Write a note's body. Does nothing when nothing changed.
#[tauri::command]
pub async fn write_note(
    window: tauri::Window,
    path: String,
    content: String,
    force: Option<bool>,
) -> Result<(), AppError> {
    let _writing = crate::watch::writing(&window);
    let vault_path = crate::workspace::root_for(&window)?;
    write_body_checked(&crate::workspace::resolve_markdown(&vault_path, &path)?, &content, force.unwrap_or(false))?;
    Ok(())
}

/// Apply a frontmatter edit to a note on disk, writing only if it changed.
pub fn edit_frontmatter(
    full_path: &Path,
    edit: impl FnOnce(&str) -> Result<String, frontmatter::FmError>,
) -> Result<String, AppError> {
    let _edit = NOTE_EDIT_LOCK.lock().unwrap();
    let content = fs::read_to_string(full_path)?;
    let updated = edit(&content).map_err(|e| AppError::InvalidPath(format!("Cannot edit properties: {}", e)))?;
    if updated != content {
        crate::watch::write_file(full_path, &updated)?;
    }
    Ok(updated)
}

fn check_key(key: &str) -> Result<(), AppError> {
    if key.trim().is_empty() {
        return Err(AppError::InvalidPath("Property name cannot be empty".into()));
    }
    if key.chars().any(|c| c.is_control() && c != '\t') {
        return Err(AppError::InvalidPath("Property name contains a control character".into()));
    }
    Ok(())
}

/// Set one property. Creates the frontmatter block only if the file has none.
#[tauri::command]
pub async fn set_property(
    window: tauri::Window,
    path: String,
    key: String,
    value: frontmatter::NewValue,
    mode: Option<frontmatter::PropertyWriteMode>,
) -> Result<NoteData, AppError> {
    let _writing = crate::watch::writing(&window);
    check_key(&key)?;
    let root = crate::workspace::root_for(&window)?;
    let full = crate::workspace::resolve_markdown(&root, &path)?;
    let updated = edit_frontmatter(&full, |c| frontmatter::set_property_value(c, key.trim(), &value, mode))?;
    vault::invalidate_vault_cache();
    Ok(note_data(path, &full, &updated))
}

/// Rename a property in one edit, preserving the original value and its formatting.
#[tauri::command]
pub async fn rename_property(window: tauri::Window, path: String, key: String, new_key: String) -> Result<NoteData, AppError> {
    let _writing = crate::watch::writing(&window);
    let new_key = new_key.trim();
    check_key(new_key)?;
    if key.eq_ignore_ascii_case("tags") || new_key.eq_ignore_ascii_case("tags") {
        return Err(AppError::InvalidPath("Use the Tags field to edit tags".into()));
    }
    let root = crate::workspace::root_for(&window)?;
    let full = crate::workspace::resolve_markdown(&root, &path)?;
    let updated = edit_frontmatter(&full, |content| frontmatter::rename_key(content, &key, new_key))?;
    vault::invalidate_vault_cache();
    Ok(note_data(path, &full, &updated))
}

/// Replace the whole frontmatter text (the "Edit as text" dialog).
#[tauri::command]
pub async fn set_frontmatter_text(window: tauri::Window, path: String, text: String) -> Result<NoteData, AppError> {
    let _writing = crate::watch::writing(&window);
    let root = crate::workspace::root_for(&window)?;
    let full = crate::workspace::resolve_markdown(&root, &path)?;
    let updated = edit_frontmatter(&full, |c| frontmatter::replace_yaml(c, &text))?;
    vault::invalidate_vault_cache();
    Ok(note_data(path, &full, &updated))
}

/// Remove one property (its lines only; the whole block if it was the last).
#[tauri::command]
pub async fn remove_property(window: tauri::Window, path: String, key: String) -> Result<NoteData, AppError> {
    let _writing = crate::watch::writing(&window);
    let root = crate::workspace::root_for(&window)?;
    let full = crate::workspace::resolve_markdown(&root, &path)?;
    let updated = edit_frontmatter(&full, |c| frontmatter::remove_key(c, &key))?;
    vault::invalidate_vault_cache();
    Ok(note_data(path, &full, &updated))
}

/// `base`, or the first `base-2`, `base-3`... for which no `stem.ext` is in
/// `dir` (case-insensitive). `ignore` is the file being named.
pub(super) fn unique_stem(dir: &Path, base: &str, ext: &str, ignore: Option<&Path>) -> String {
    let mut taken = std::collections::HashSet::new();
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if Some(path.as_path()) == ignore {
                continue;
            }
            taken.insert(entry.file_name().to_string_lossy().to_lowercase());
        }
    }
    let is_taken = |stem: &str| taken.contains(&format!("{stem}.{ext}").to_lowercase());
    let mut stem = base.to_string();
    let mut counter = 1;
    while is_taken(&stem) {
        counter += 1;
        stem = format!("{base}-{counter}");
    }
    stem
}

/// The stem for a copy of `stem`. A copy of an untitled note is untitled too,
/// so its first title still names it.
fn copy_stem(dir: &Path, stem: &str, ext: &str) -> String {
    let base = if naming::is_untitled(stem) {
        naming::UNTITLED.to_string()
    } else {
        format!("{}-copy", naming::without_copy_suffix(stem))
    };
    unique_stem(dir, &base, ext, None)
}

/// Create a new, empty note in the given folder (or the root). No frontmatter.
#[tauri::command]
pub async fn create_note(window: tauri::Window, folder: Option<String>) -> Result<NoteData, AppError> {
    let _writing = crate::watch::writing(&window);
    let vault_path = crate::workspace::root_for(&window)?;

    let target_dir = match &folder {
        Some(f) => crate::workspace::resolve_inside(&vault_path, f)?,
        None => vault_path.clone(),
    };

    if !target_dir.exists() {
        fs::create_dir_all(&target_dir)?;
    }

    let stem = unique_stem(&target_dir, naming::UNTITLED, "md", None);
    let full_path = target_dir.join(format!("{}.md", stem));
    crate::watch::write_file(&full_path, "")?;

    vault::invalidate_vault_cache();

    Ok(note_data(relative_of(&vault_path, &full_path), &full_path, ""))
}

/// Create a note at an exact path inside the root, with the given content. Used by the assistant,
/// so it is strict: Markdown only, no hidden path segments, the folder must already exist, and an
/// existing file is never overwritten (checked atomically).
pub fn create_note_at(root: &Path, path: &str, content: &str) -> Result<std::path::PathBuf, AppError> {
    let full = crate::workspace::resolve_inside(root, path)?;
    if !vault::is_markdown(&full) {
        return Err(AppError::InvalidPath(format!("Not a markdown file: {}", path)));
    }
    if Path::new(path).components().any(|c| c.as_os_str().to_string_lossy().starts_with('.')) {
        return Err(AppError::InvalidPath("Notes can't be created in hidden folders".into()));
    }
    if !full.parent().is_some_and(|p| p.is_dir()) {
        return Err(AppError::NotFound("Its folder doesn't exist".into()));
    }
    match fs::OpenOptions::new().write(true).create_new(true).open(&full) {
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
            return Err(AppError::InvalidPath("A file with that name already exists".into()));
        }
        Err(e) => return Err(e.into()),
    }
    crate::watch::write_file(&full, content)?;
    Ok(full)
}

#[tauri::command]
pub async fn create_note_with(window: tauri::Window, path: String, content: String) -> Result<NoteData, AppError> {
    let _writing = crate::watch::writing(&window);
    let root = crate::workspace::root_for(&window)?;
    let full = create_note_at(&root, &path, &content)?;
    vault::invalidate_vault_cache();
    Ok(note_data(relative_of(&root, &full), &full, &content))
}

/// Remove a note that was left with nothing in it. Only removes a file that
/// is still empty (whitespace at most) at the moment of asking, so text that
/// reached it meanwhile is never lost. Returns whether it was removed.
pub fn discard_empty_at(root: &Path, path: &str) -> Result<bool, AppError> {
    let full_path = crate::workspace::resolve_markdown(root, path)?;
    let content = match fs::read_to_string(&full_path) {
        Ok(content) => content,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(e.into()),
    };
    if !content.trim().is_empty() {
        return Ok(false);
    }
    fs::remove_file(&full_path)?;
    Ok(true)
}

#[tauri::command]
pub async fn discard_empty_note(window: tauri::Window, path: String) -> Result<bool, AppError> {
    let root = crate::workspace::root_for(&window)?;
    let removed = discard_empty_at(&root, &path)?;
    if removed {
        workspace_state::forget_path(&root, &path)?;
        vault::invalidate_vault_cache();
    }
    Ok(removed)
}

/// Set a note's title, which is its first H1. Never renames the file.
pub fn set_title_at(root: &Path, path: &str, title: &str) -> Result<(), AppError> {
    let full_path = crate::workspace::resolve_markdown(root, path)?;
    if !full_path.exists() {
        return Err(AppError::NotFound(format!("Note not found: {}", path)));
    }
    if title.trim().is_empty() {
        return Err(AppError::InvalidPath("A title can't be empty".into()));
    }
    let content = fs::read_to_string(&full_path)?;
    let updated = frontmatter::set_title(&content, title);
    if updated != content {
        crate::watch::write_file(&full_path, updated)?;
    }
    Ok(())
}

/// Give a note's file a new stem, keeping its folder and extension. Returns
/// its new path, in the same form (relative or absolute) as `path`.
fn rename_stem(root: &Path, path: &str, stem: &str) -> Result<String, AppError> {
    let full_path = crate::workspace::resolve_document(root, path)?;
    let new_full = full_path.with_file_name(format!("{}.{}", stem, extension_of(&full_path)));
    crate::relocate::rename_no_replace(&full_path, &new_full)?;
    // An absolute path (loose or outside file) stays absolute.
    let new_path = if Path::new(path).is_absolute() {
        new_full.to_string_lossy().to_string()
    } else {
        relative_of(root, &new_full)
    };
    if let Err(e) = workspace_state::rename_path(root, path, &new_path) {
        eprintln!("glade: could not update pins after renaming {path}: {e}");
    }
    Ok(new_path)
}

/// The once-only naming: a file still called `untitled` is named after its
/// title. Any other file, and one without a title yet, keeps its name.
pub fn name_untitled_at(root: &Path, path: &str) -> Result<String, AppError> {
    let full_path = crate::workspace::resolve_markdown(root, path)?;
    if !naming::is_untitled(&stem_of(&full_path)) {
        return Ok(path.to_string());
    }
    let content = fs::read_to_string(&full_path)?;
    if frontmatter::title_source(&content) == TitleSource::Filename {
        return Ok(path.to_string());
    }
    let Some(name) = naming::slug(&frontmatter::derive_title(&content, "")) else {
        return Ok(path.to_string());
    };
    if naming::is_untitled(&name) {
        return Ok(path.to_string());
    }
    let parent = full_path.parent().unwrap_or(root);
    let stem = unique_stem(parent, &name, &extension_of(&full_path), Some(&full_path));
    rename_stem(root, path, &stem)
}

/// Rename a note's file to exactly the name the user typed.
pub fn rename_file_at(root: &Path, path: &str, name: &str) -> Result<String, AppError> {
    let full_path = crate::workspace::resolve_document(root, path)?;
    if !full_path.exists() {
        return Err(AppError::NotFound(format!("Note not found: {}", path)));
    }
    // An existing name is never judged, only a new one.
    if name.trim() == stem_of(&full_path) {
        return Ok(path.to_string());
    }
    let stem = naming::checked_stem(name, &extension_of(&full_path)).map_err(AppError::InvalidPath)?;
    if stem == stem_of(&full_path) {
        return Ok(path.to_string());
    }
    rename_stem(root, path, &stem)
}

/// The name a note's title would give its file, when the file has another.
fn title_file_name_at(root: &Path, path: &str) -> Result<Option<String>, AppError> {
    let full_path = crate::workspace::resolve_markdown(root, path)?;
    let content = fs::read_to_string(&full_path)?;
    if frontmatter::title_source(&content) == TitleSource::Filename {
        return Ok(None);
    }
    Ok(naming::slug(&frontmatter::derive_title(&content, "")).filter(|name| *name != stem_of(&full_path)))
}

#[tauri::command]
pub async fn set_note_title(window: tauri::Window, path: String, title: String) -> Result<(), AppError> {
    let _writing = crate::watch::writing(&window);
    let root = crate::workspace::root_for(&window)?;
    set_title_at(&root, &path, &title)?;
    vault::invalidate_vault_cache();
    Ok(())
}

#[tauri::command]
pub async fn name_untitled_note(window: tauri::Window, path: String) -> Result<String, AppError> {
    let _writing = crate::watch::writing(&window);
    let root = crate::workspace::root_for(&window)?;
    let renamed = name_untitled_at(&root, &path)?;
    if renamed != path {
        crate::launch::file_renamed(&window, &root.join(&path), &root.join(&renamed));
        vault::invalidate_vault_cache();
    }
    Ok(renamed)
}

#[tauri::command]
pub async fn rename_note_file(window: tauri::Window, path: String, name: String) -> Result<String, AppError> {
    let _writing = crate::watch::writing(&window);
    let root = crate::workspace::root_for(&window)?;
    let renamed = rename_file_at(&root, &path, &name)?;
    if renamed != path {
        crate::launch::file_renamed(&window, &root.join(&path), &root.join(&renamed));
        vault::invalidate_vault_cache();
    }
    Ok(renamed)
}

#[tauri::command]
pub async fn title_file_name(window: tauri::Window, path: String) -> Result<Option<String>, AppError> {
    let root = crate::workspace::root_for(&window)?;
    title_file_name_at(&root, &path)
}

/// Duplicate a note. The copy is byte-identical except that a title stored in
/// the file (H1) gets " (copy)" appended.
#[tauri::command]
pub async fn duplicate_note(window: tauri::Window, path: String) -> Result<NoteData, AppError> {
    let _writing = crate::watch::writing(&window);
    let vault_path = crate::workspace::root_for(&window)?;
    let full_path = crate::workspace::resolve_markdown(&vault_path, &path)?;

    if !full_path.exists() {
        return Err(AppError::NotFound(format!("Note not found: {}", path)));
    }

    let content = fs::read_to_string(&full_path)?;
    let parent = full_path.parent().unwrap_or(&vault_path);
    let ext = extension_of(&full_path);
    let stem = copy_stem(parent, &stem_of(&full_path), &ext);
    let new_full = parent.join(format!("{}.{}", stem, ext));

    let new_content = if frontmatter::title_source(&content) != TitleSource::Filename {
        let title = frontmatter::derive_title(&content, &stem_of(&full_path));
        frontmatter::set_title(&content, &format!("{} (copy)", title))
    } else {
        content.clone()
    };
    crate::watch::write_file(&new_full, &new_content)?;

    vault::invalidate_vault_cache();

    Ok(note_data(relative_of(&vault_path, &new_full), &new_full, &new_content))
}

/// Everything pinned, notes and folders, as NoteCards. Pins live in app state, not files.
#[tauri::command]
pub async fn get_pinned_notes(window: tauri::Window) -> Result<Vec<NoteCard>, AppError> {
    let vault_path = crate::workspace::root_for(&window)?;
    vault::pinned_cards(&vault_path)
}

/// Retrieve up to 6 recently-opened notes as NoteCards (excludes pinned notes).
#[tauri::command]
pub async fn get_recent_notes(window: tauri::Window) -> Result<Vec<NoteCard>, AppError> {
    let vault_path = crate::workspace::root_for(&window)?;
    let config = config::load_config()?;
    let state = workspace_state::load(&vault_path)?;

    Ok(config
        .recents
        .iter()
        .filter(|p| !state.pinned.contains(p))
        .filter_map(|p| vault::note_card(&vault_path, p, false))
        .collect())
}

/// Pin a note or folder. The pin is stored in app state; the file is not touched.
#[tauri::command]
pub async fn pin_note(window: tauri::Window, path: String) -> Result<(), AppError> {
    let vault_path = crate::workspace::root_for(&window)?;
    if !vault_path.join(&path).exists() {
        return Err(AppError::NotFound(format!("Note not found: {}", path)));
    }
    workspace_state::pin(&vault_path, &path)?;
    Ok(())
}

/// Unpin a note or folder.
#[tauri::command]
pub async fn unpin_note(window: tauri::Window, path: String) -> Result<(), AppError> {
    let vault_path = crate::workspace::root_for(&window)?;
    workspace_state::unpin(&vault_path, &path)?;
    Ok(())
}

/// Retrieve all notes in a specific folder (or the root) as NoteCards.
#[tauri::command]
pub async fn get_notes_in_folder(window: tauri::Window, folder: Option<String>) -> Result<Vec<NoteCard>, AppError> {
    let vault_path = crate::workspace::root_for(&window)?;
    let target_dir = match &folder {
        Some(f) => vault_path.join(f),
        None => vault_path.clone(),
    };

    if !target_dir.exists() {
        return Ok(vec![]);
    }

    let state = workspace_state::load(&vault_path)?;
    let mut cards = Vec::new();

    for entry in fs::read_dir(&target_dir)? {
        let path = entry?.path();
        if path.is_file() && vault::is_document(&path) {
            let relative = relative_of(&vault_path, &path);
            let pinned = state.pinned.contains(&relative);
            if let Some(card) = vault::note_card(&vault_path, &relative, pinned) {
                cards.push(card);
            }
        }
    }

    cards.sort_by(|a, b| b.modified.cmp(&a.modified));
    Ok(cards)
}

/// Record that a note was opened, updating the local recents list.
#[tauri::command]
pub async fn record_note_opened(path: String) -> Result<(), AppError> {
    let mut cfg = config::load_config()?;
    config::record_opened(&mut cfg, &path);
    config::save_config(&cfg)?;
    Ok(())
}

#[cfg(test)]
mod create_tests {
    use super::*;

    #[test]
    fn pdf_reads_and_renames_preserve_binary_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let bytes = b"%PDF-1.7\n\xff\x00\xfe";
        fs::write(dir.path().join("Report.PDF"), bytes).unwrap();
        assert_eq!(read_pdf_at(dir.path(), "Report.PDF").unwrap(), bytes);
        assert!(read_pdf_at(dir.path(), "Report.md").is_err());
        let full = dir.path().join("Report.PDF");
        assert!(check_size(&full, bytes.len() as u64).is_ok());
        assert!(check_size(&full, bytes.len() as u64 - 1).is_err());
        assert!(crate::workspace::resolve_markdown(dir.path(), "Report.PDF").is_err());
        assert_eq!(rename_file_at(dir.path(), "Report.PDF", "Renamed").unwrap(), "Renamed.PDF");
        assert_eq!(fs::read(dir.path().join("Renamed.PDF")).unwrap(), bytes);
    }

    #[test]
    fn creates_a_note_with_content_but_never_overwrites_or_escapes() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir(root.join("Projects")).unwrap();
        let made = create_note_at(root, "Projects/Plan.md", "# Plan\n\n- one\n").unwrap();
        assert_eq!(fs::read_to_string(&made).unwrap(), "# Plan\n\n- one\n");
        // Never over an existing file, whatever its content.
        assert!(create_note_at(root, "Projects/Plan.md", "other").is_err());
        assert_eq!(fs::read_to_string(&made).unwrap(), "# Plan\n\n- one\n");
        // Not outside the root, not hidden, Markdown only, and only into existing folders.
        for bad in ["../outside.md", "/tmp/x.md", ".obsidian/x.md", "Projects/.hidden.md", "Projects/plan.txt", "Missing/x.md"] {
            assert!(create_note_at(root, bad, "x").is_err(), "{bad}");
        }
        assert!(!root.join("Missing").exists());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discard_empty_removes_only_empty_files() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("untitled.md"), " \n\n").unwrap();
        fs::write(dir.path().join("untitled-1.md"), "# Kept").unwrap();
        assert!(discard_empty_at(dir.path(), "untitled.md").unwrap());
        assert!(!dir.path().join("untitled.md").exists());
        assert!(!discard_empty_at(dir.path(), "untitled-1.md").unwrap());
        assert!(dir.path().join("untitled-1.md").exists());
        // Already gone: nothing to do.
        assert!(!discard_empty_at(dir.path(), "untitled.md").unwrap());
    }

    #[test]
    fn write_body_keeps_frontmatter_and_skips_noop() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("n.md");
        let original = "---
# c
title:  'T'
zeta: 1
---

body
";
        fs::write(&file, original).unwrap();

        let (_, body) = vault::parse_frontmatter(original);
        assert_eq!(write_body(&file, &body).unwrap(), false);
        assert_eq!(fs::read_to_string(&file).unwrap(), original);

        assert_eq!(write_body(&file, "
changed
").unwrap(), true);
        assert_eq!(
            fs::read_to_string(&file).unwrap(),
            "---\n# c\ntitle:  'T'\nzeta: 1\n---\n\nchanged\n".replace("\n", "\n")
        );
    }

    #[test]
    fn write_body_does_not_add_frontmatter() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("n.md");
        fs::write(&file, "plain\n").unwrap();
        write_body(&file, "edited\n").unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "edited\n");
    }

    #[test]
    fn title_edits_change_the_h1_and_never_the_file() {
        let dir = tempfile::tempdir().unwrap();
        let cfg = tempfile::tempdir().unwrap();
        std::env::set_var("GLADE_CONFIG_DIR", cfg.path());
        let root = dir.path();

        fs::write(root.join("a.md"), "---\ntitle: Metadata\nx: 1\n---\n# Old\n\nbody\n").unwrap();
        set_title_at(root, "a.md", "New").unwrap();
        assert_eq!(fs::read_to_string(root.join("a.md")).unwrap(), "---\ntitle: Metadata\nx: 1\n---\n# New\n\nbody\n");

        fs::write(root.join("README.md"), "no heading\n").unwrap();
        set_title_at(root, "README.md", "My project").unwrap();
        assert_eq!(fs::read_to_string(root.join("README.md")).unwrap(), "# My project\n\nno heading\n");
        assert_eq!(name_untitled_at(root, "README.md").unwrap(), "README.md");
        assert!(set_title_at(root, "README.md", " ").is_err());

        // Pinning never touches the file.
        let before = fs::read(root.join("a.md")).unwrap();
        workspace_state::pin(root, "a.md").unwrap();
        assert_eq!(fs::read(root.join("a.md")).unwrap(), before);

        // Folders can be pinned too, and go before the files.
        fs::create_dir_all(root.join("work/Ideas")).unwrap();
        fs::create_dir_all(root.join("archive")).unwrap();
        workspace_state::pin(root, "work/Ideas").unwrap();
        workspace_state::pin(root, "archive").unwrap();
        let pinned = || -> Vec<(String, bool)> {
            vault::pinned_cards(root).unwrap().into_iter().map(|c| (c.path, c.is_dir)).collect()
        };
        assert_eq!(pinned(), [("archive".into(), true), ("work/Ideas".into(), true), ("a.md".into(), false)]);

        // A pinned folder follows a rename of the one it is in, and goes when it is gone.
        fs::rename(root.join("work"), root.join("jobs")).unwrap();
        workspace_state::rename_path(root, "work", "jobs").unwrap();
        fs::remove_dir(root.join("archive")).unwrap();
        assert_eq!(pinned(), [("jobs/Ideas".into(), true), ("a.md".into(), false)]);
    }

    #[test]
    fn the_first_title_names_an_untitled_file_once() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::write(root.join("untitled.md"), "").unwrap();
        assert_eq!(name_untitled_at(root, "untitled.md").unwrap(), "untitled.md", "no title yet");

        set_title_at(root, "untitled.md", "Meeting Notes").unwrap();
        assert_eq!(name_untitled_at(root, "untitled.md").unwrap(), "meeting-notes.md");
        assert_eq!(fs::read_to_string(root.join("meeting-notes.md")).unwrap(), "# Meeting Notes\n");

        set_title_at(root, "meeting-notes.md", "Retro").unwrap();
        assert_eq!(name_untitled_at(root, "meeting-notes.md").unwrap(), "meeting-notes.md");
    }

    #[test]
    fn generated_names_are_numbered_and_keep_folder_and_extension() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir(root.join("sub")).unwrap();
        fs::write(root.join("sub/Plan.mdx"), "taken").unwrap();
        fs::write(root.join("sub/Untitled 1.mdx"), "# Plan\n").unwrap();
        assert_eq!(name_untitled_at(root, "sub/Untitled 1.mdx").unwrap(), "sub/plan-2.mdx");
        assert_eq!(fs::read_to_string(root.join("sub/Plan.mdx")).unwrap(), "taken");

        for nameless in ["🚀", "Untitled"] {
            fs::write(root.join("untitled.md"), format!("# {nameless}\n")).unwrap();
            assert_eq!(name_untitled_at(root, "untitled.md").unwrap(), "untitled.md");
        }
        assert_eq!(unique_stem(root, naming::UNTITLED, "md", None), "untitled-2");
    }

    #[test]
    fn copies_are_named_after_the_original() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        assert_eq!(copy_stem(root, "plan", "md"), "plan-copy");
        fs::write(root.join("plan-copy.md"), "").unwrap();
        assert_eq!(copy_stem(root, "plan", "md"), "plan-copy-2");
        assert_eq!(copy_stem(root, "plan-copy", "md"), "plan-copy-2");
        assert_eq!(copy_stem(root, "plan (copy 3)", "md"), "plan-copy-2");
        fs::write(root.join("untitled.md"), "").unwrap();
        assert_eq!(copy_stem(root, "untitled", "md"), "untitled-2");
    }

    #[test]
    fn rename_file_uses_the_typed_name_and_leaves_content_alone() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for (file, renamed) in [("a.mdx", "My File.mdx"), ("b.markdown", "My File.markdown"), ("c.MD", "My File.MD")] {
            fs::write(root.join(file), "# Title\n").unwrap();
            assert_eq!(rename_file_at(root, file, "My File").unwrap(), renamed);
            assert_eq!(fs::read_to_string(root.join(renamed)).unwrap(), "# Title\n");
        }

        // A taken name is refused, not numbered.
        fs::write(root.join("d.mdx"), "d").unwrap();
        assert!(rename_file_at(root, "d.mdx", "My File").is_err());
        assert!(rename_file_at(root, "d.mdx", "../escape").is_err());
        assert_eq!(fs::read_to_string(root.join("d.mdx")).unwrap(), "d");
    }

    #[test]
    fn use_title_is_only_offered_when_the_name_differs() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::write(root.join("old.md"), "# New Plan\n").unwrap();
        fs::write(root.join("new-plan.md"), "# New Plan\n").unwrap();
        fs::write(root.join("bare.md"), "text\n").unwrap();
        assert_eq!(title_file_name_at(root, "old.md").unwrap().as_deref(), Some("new-plan"));
        assert_eq!(title_file_name_at(root, "new-plan.md").unwrap(), None);
        assert_eq!(title_file_name_at(root, "bare.md").unwrap(), None);
    }

    #[test]
    fn rename_of_an_absolute_path_stays_absolute() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("loose.md");
        fs::write(&file, "x\n").unwrap();
        let renamed = rename_file_at(dir.path(), file.to_str().unwrap(), "Named").unwrap();
        assert_eq!(renamed, dir.path().join("Named.md").to_string_lossy());
    }

    #[test]
    fn saving_never_brings_back_a_file_that_is_gone() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("old-folder/n.md");
        assert!(matches!(write_body(&file, "body\n"), Err(AppError::NotFound(_))));
        assert!(!file.parent().unwrap().exists());
        // "Save again" is the explicit way to.
        assert!(write_body_checked(&file, "body\n", true).unwrap());
    }

    #[test]
    fn note_data_uses_fs_times_and_derived_title() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("setup.md");
        let content = "---\ncreated: 1999-01-01\n---\n# Getting set up\n";
        fs::write(&file, content).unwrap();
        let mtime: chrono::DateTime<chrono::Utc> = fs::metadata(&file).unwrap().modified().unwrap().into();

        let data = note_data("setup.md".into(), &file, content);
        assert_eq!(data.title, "Getting set up");
        assert_eq!(data.updated.as_deref(), Some(mtime.to_rfc3339().as_str()));
        assert_ne!(data.created.as_deref(), Some("1999-01-01"));
        assert_eq!(data.id, "setup.md");
    }

    #[test]
    fn property_edits_touch_only_their_lines() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("n.md");
        fs::write(&file, "---\n# c\nstatus: draft\nz: 1\n---\nbody\n").unwrap();

        edit_frontmatter(&file, |c| frontmatter::set_key(c, "status", &frontmatter::NewValue::Scalar("done".into()))).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "---\n# c\nstatus: done\nz: 1\n---\nbody\n");

        let out = edit_frontmatter(&file, |c| frontmatter::remove_key(c, "status")).unwrap();
        assert_eq!(out, "---\n# c\nz: 1\n---\nbody\n");

        // A file without frontmatter only gains it on an explicit add.
        let plain = dir.path().join("p.md");
        fs::write(&plain, "body\n").unwrap();
        edit_frontmatter(&plain, |c| frontmatter::set_key(c, "status", &frontmatter::NewValue::Scalar("draft".into()))).unwrap();
        assert_eq!(fs::read_to_string(&plain).unwrap(), "---\nstatus: draft\n---\nbody\n");
        edit_frontmatter(&plain, |c| frontmatter::remove_key(c, "status")).unwrap();
        assert_eq!(fs::read_to_string(&plain).unwrap(), "body\n");

        // Invalid YAML is refused and left alone.
        let bad = dir.path().join("b.md");
        fs::write(&bad, "---\ntitle: \"x\n---\nbody\n").unwrap();
        assert!(edit_frontmatter(&bad, |c| frontmatter::set_key(c, "a", &frontmatter::NewValue::Scalar("1".into()))).is_err());
        assert_eq!(fs::read_to_string(&bad).unwrap(), "---\ntitle: \"x\n---\nbody\n");
    }

    #[test]
    fn write_refuses_to_overwrite_external_changes_unless_forced() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("n.md");
        crate::watch::write_file(&file, "original\n").unwrap();

        // Someone else edits the file.
        fs::write(&file, "external edit\n").unwrap();
        assert!(matches!(write_body(&file, "mine\n"), Err(AppError::Conflict(_))));
        assert_eq!(fs::read_to_string(&file).unwrap(), "external edit\n");

        // "Keep mine".
        assert!(write_body_checked(&file, "mine\n", true).unwrap());
        assert_eq!(fs::read_to_string(&file).unwrap(), "mine\n");
        // And normal saves work again afterwards.
        assert!(write_body(&file, "mine too\n").unwrap());
    }
}
