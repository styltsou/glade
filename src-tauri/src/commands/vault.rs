use std::fs;
use std::path::Path;
use crate::config;
use crate::error::AppError;
use crate::types::{AppConfig, VaultEntry};
use crate::vault;
use crate::workspace_state;

/// List all files and folders in the vault as a recursive tree.
#[tauri::command]
pub async fn list_vault(window: tauri::Window, refresh: Option<bool>) -> Result<Vec<VaultEntry>, AppError> {
    let vault_path = crate::workspace::root_for(&window)?;
    if refresh.unwrap_or(false) {
        vault::invalidate_vault_cache();
    }
    vault::build_vault_tree(&vault_path)
}

/// Delete a file or directory from the vault.
#[tauri::command]
pub async fn delete_entry(window: tauri::Window, path: String) -> Result<(), AppError> {
    let vault_path = crate::workspace::root_for(&window)?;
    let full_path = crate::workspace::resolve_inside(&vault_path, &path)?;

    if !full_path.exists() {
        return Err(AppError::NotFound(format!("Entry not found: {}", path)));
    }

    // Move to the system trash so deletions can be undone from the OS.
    trash::delete(&full_path)
        .map_err(|e| AppError::Internal(format!("Could not move to trash: {}", e)))?;
    workspace_state::forget_path(&vault_path, &path)?;

    // Invalidate vault tree cache
    vault::invalidate_vault_cache();

    Ok(())
}

/// Which of these paths inside the folder exist. The sidebar tree leaves out hidden and ignored
/// folders, so not being listed there does not mean a note is gone.
#[tauri::command]
pub async fn paths_exist(window: tauri::Window, paths: Vec<String>) -> Result<Vec<bool>, AppError> {
    let vault_path = crate::workspace::root_for(&window)?;
    Ok(paths
        .iter()
        .take(500)
        .map(|path| crate::workspace::resolve_inside(&vault_path, path).is_ok_and(|full| full.exists()))
        .collect())
}

/// Put a deleted file or folder back from the system trash, where it was. Undo for deletes.
#[tauri::command]
pub async fn restore_entry(window: tauri::Window, path: String) -> Result<(), AppError> {
    let vault_path = crate::workspace::root_for(&window)?;
    restore_at(&crate::workspace::resolve_inside(&vault_path, &path)?)?;
    vault::invalidate_vault_cache();
    Ok(())
}

/// Restores the most recently trashed item that came from `full_path`, unless something new is there.
pub fn restore_at(full_path: &Path) -> Result<(), AppError> {
    if full_path.exists() {
        return Err(AppError::InvalidPath("Something else has that name now, so it was not restored".into()));
    }
    #[cfg(any(target_os = "windows", all(unix, not(target_os = "macos"))))]
    {
        let item = trash::os_limited::list()
            .map_err(|e| AppError::Internal(format!("Could not read the trash: {e}")))?
            .into_iter()
            .filter(|item| item.original_path() == full_path)
            .max_by_key(|item| item.time_deleted)
            .ok_or_else(|| AppError::NotFound("It is no longer in the trash".into()))?;
        trash::os_limited::restore_all([item]).map_err(|e| AppError::Internal(format!("Could not restore it from the trash: {e}")))?;
        Ok(())
    }
    #[cfg(not(any(target_os = "windows", all(unix, not(target_os = "macos")))))]
    {
        Err(AppError::Internal("Restore it from the system trash".into()))
    }
}

/// Remove a folder only while it is empty. Undo for a folder the assistant created; anything
/// put in it since keeps it in place.
pub fn remove_empty_folder_at(root: &Path, path: &str) -> Result<(), AppError> {
    let full = crate::workspace::resolve_inside(root, path)?;
    if path.trim_matches('/').is_empty() || !full.is_dir() {
        return Err(AppError::NotFound("That folder is gone".into()));
    }
    if fs::read_dir(&full)?.next().is_some() {
        return Err(AppError::InvalidPath("It has files in it now, so it was left in place".into()));
    }
    fs::remove_dir(&full)?;
    Ok(())
}

#[tauri::command]
pub async fn remove_empty_folder(window: tauri::Window, path: String) -> Result<(), AppError> {
    let root = crate::workspace::root_for(&window)?;
    remove_empty_folder_at(&root, &path)?;
    vault::invalidate_vault_cache();
    Ok(())
}

#[cfg(test)]
mod remove_empty_folder_tests {
    use super::*;

    #[test]
    fn removes_only_empty_folders_inside_the_root() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("a/b")).unwrap();
        assert!(remove_empty_folder_at(root, "a").is_err());
        assert!(root.join("a/b").is_dir());
        remove_empty_folder_at(root, "a/b").unwrap();
        assert!(!root.join("a/b").exists());
        assert!(remove_empty_folder_at(root, "a/b").is_err());
        assert!(remove_empty_folder_at(root, "").is_err());
        assert!(remove_empty_folder_at(root, "../x").is_err());
        assert!(root.is_dir());
    }
}

/// Create a new folder inside the vault.
#[tauri::command]
pub async fn create_folder(window: tauri::Window, path: String) -> Result<(), AppError> {
    let vault_path = crate::workspace::root_for(&window)?;
    let full_path = crate::workspace::resolve_inside(&vault_path, &path)?;

    if full_path.exists() {
        return Err(AppError::InvalidPath(format!(
            "Folder already exists: {}",
            path
        )));
    }

    fs::create_dir_all(&full_path)?;
    vault::remember_created_dir(full_path);
    
    // Invalidate vault tree cache
    vault::invalidate_vault_cache();
    
    Ok(())
}

/// Rename a folder inside the vault.
#[tauri::command]
pub async fn rename_folder(window: tauri::Window, path: String, new_name: String) -> Result<String, AppError> {
    let _writing = crate::watch::writing(&window);
    let new_name = new_name.trim();
    
    if new_name.is_empty() {
        return Err(AppError::InvalidPath("Folder name cannot be empty".into()));
    }
    
    if new_name.contains('/') || new_name.contains('\\') {
        return Err(AppError::InvalidPath(format!(
            "Folder name cannot contain path separators: {}", new_name
        )));
    }

    let vault_path = crate::workspace::root_for(&window)?;
    let full_path = crate::workspace::resolve_inside(&vault_path, &path)?;

    if !full_path.exists() {
        return Err(AppError::NotFound(format!("Folder not found: {}", path)));
    }

    if !full_path.is_dir() {
        return Err(AppError::InvalidPath(format!("Path is not a folder: {}", path)));
    }

    let parent = full_path.parent().unwrap_or(&vault_path);
    let new_full_path = parent.join(new_name);

    let new_rel = new_full_path
        .strip_prefix(&vault_path)
        .unwrap_or(&new_full_path)
        .to_string_lossy()
        .to_string();
    move_at(&vault_path, &path, &new_rel)?;
    vault::remember_created_dir(new_full_path);

    vault::invalidate_vault_cache();
    
    Ok(new_rel)
}

/// Move or rename a file or folder inside `root`, never replacing anything.
/// Moved notes keep pointing at the same targets from where they are now.
fn move_at(root: &Path, from: &str, to: &str) -> Result<(), AppError> {
    let full_from = crate::workspace::resolve_inside(root, from)?;
    let full_to = crate::workspace::resolve_inside(root, to)?;

    if !full_from.exists() {
        return Err(AppError::NotFound(format!("Entry not found: {}", from)));
    }

    // Ensure parent of destination exists
    if let Some(parent) = full_to.parent() {
        if !parent.exists() {
            fs::create_dir_all(parent)?;
        }
    }

    crate::relocate::rename_no_replace(&full_from, &full_to)?;

    // The move has happened: report it as done whatever follows, or the window
    // would go on saving to the old path.
    if let Err(e) = workspace_state::rename_path(root, from, to) {
        eprintln!("glade: could not update pins and settings after moving {from}: {e}");
    }
    if let Err(e) = crate::links::rewrite_moved(root, &full_from, &full_to) {
        eprintln!("glade: could not update links after moving {from}: {e}");
    }
    Ok(())
}

/// Move a file or directory to a new location in the vault.
#[tauri::command]
pub async fn move_entry(window: tauri::Window, from_path: String, to_path: String) -> Result<(), AppError> {
    let _writing = crate::watch::writing(&window);
    let vault_path = crate::workspace::root_for(&window)?;
    move_at(&vault_path, &from_path, &to_path)?;

    // Invalidate vault tree cache
    vault::invalidate_vault_cache();
    
    Ok(())
}

/// Another program or window renamed or moved something: what Glade keeps about it follows.
#[tauri::command]
pub async fn follow_external_move(window: tauri::Window, from: String, to: String) -> Result<(), AppError> {
    workspace_state::rename_path(&crate::workspace::root_for(&window)?, &from, &to)
}

/// One-time upgrade from app-owned vaults; afterwards just returns the config.
#[tauri::command]
pub async fn initialize_app() -> Result<AppConfig, AppError> {
    let mut config = config::load_config()?;
    if config.schema_version < crate::migration::SCHEMA_VERSION {
        if !config.vaults.is_empty() {
            let vaults_root = vault::get_vaults_root()?;
            crate::migration::migrate(&mut config, &vaults_root, &config::get_config_dir()?)?;
        } else {
            config.schema_version = crate::migration::SCHEMA_VERSION;
        }
        config::save_config(&config)?;
    }
    Ok(config)
}

#[cfg(all(test, target_os = "linux"))]
mod restore_tests {
    use super::*;

    #[test]
    fn a_deleted_note_comes_back_from_the_trash_unless_its_place_is_taken() {
        let dir = tempfile::tempdir().unwrap();
        let note = dir.path().join("plan.md");
        std::fs::write(&note, "# Plan").unwrap();
        trash::delete(&note).unwrap();
        assert!(!note.exists());
        restore_at(&note).unwrap();
        assert_eq!(std::fs::read_to_string(&note).unwrap(), "# Plan");

        // Deleted again, then a new note took its name: the new one is kept.
        trash::delete(&note).unwrap();
        std::fs::write(&note, "# New").unwrap();
        assert!(restore_at(&note).is_err());
        assert_eq!(std::fs::read_to_string(&note).unwrap(), "# New");
        std::fs::remove_file(&note).unwrap();
        restore_at(&note).unwrap();
        std::fs::remove_file(&note).unwrap();
    }
}
