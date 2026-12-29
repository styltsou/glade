use std::fs;
use std::path::PathBuf;
use crate::error::AppError;

/// Read the raw markdown content of a note (full file including frontmatter).
#[tauri::command]
pub async fn read_note_raw(window: tauri::Window, path: String) -> Result<String, AppError> {
    let vault_path = crate::workspace::root_for(&window)?;
    let full_path = crate::workspace::resolve_markdown(&vault_path, &path)?;

    if !full_path.exists() {
        return Err(AppError::NotFound(format!("Note not found: {}", path)));
    }

    let content = fs::read_to_string(&full_path)?;
    Ok(content)
}

/// Write binary data to a file at the given path.
#[tauri::command]
pub async fn write_file(path: String, contents: Vec<u8>) -> Result<(), AppError> {
    let dest: PathBuf = path.into();
    fs::write(&dest, contents)?;
    Ok(())
}
