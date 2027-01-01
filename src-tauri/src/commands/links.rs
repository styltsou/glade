use std::fs;
use std::path::Path;

use serde::Serialize;

use crate::error::AppError;
use crate::links::{self, LinkInfo};
use crate::vault;
use crate::workspace::{resolve_document, resolve_markdown, root_for};

/// Classify the links of a note (relative to the note's own directory).
#[tauri::command]
pub async fn classify_links(window: tauri::Window, from: String, hrefs: Vec<String>) -> Result<Vec<LinkInfo>, AppError> {
    let root = root_for(&window)?;
    let from_abs = resolve_markdown(&root, &from)?;
    let base = from_abs.parent().unwrap_or(&root).to_path_buf();
    let resolver = links::LinkResolver::new(&root);
    Ok(hrefs.iter().map(|h| resolver.classify(&base, h)).collect())
}

/// Create the empty markdown file a broken link points at. A target outside
/// the open folder needs `confirmed` (the UI shows the full path first).
#[tauri::command]
pub async fn create_linked_note(window: tauri::Window, from: String, href: String, confirmed: bool) -> Result<String, AppError> {
    let _writing = crate::watch::writing(&window);
    let root = root_for(&window)?;
    let target = create_note_for_link(&root, &from, &href, confirmed)?;
    vault::invalidate_vault_cache();
    Ok(target)
}

/// Core of `create_linked_note`, separated so it can be tested.
pub fn create_note_for_link(root: &Path, from: &str, href: &str, confirmed: bool) -> Result<String, AppError> {
    let from_abs = resolve_markdown(root, from)?;
    let base = from_abs.parent().unwrap_or(root);
    let target = links::resolve_link(root, base, href)
        .filter(|p| vault::is_markdown(p))
        .ok_or_else(|| AppError::InvalidPath(format!("Not a markdown link: {}", href)))?;
    if !target.starts_with(root) && !confirmed {
        return Err(AppError::InvalidPath("Creating a file outside the open folder needs confirmation".into()));
    }
    if target.exists() {
        return Err(AppError::InvalidPath(format!("Already exists: {}", target.display())));
    }
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    crate::watch::write_file(&target, "")?;
    Ok(target.to_string_lossy().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creating_a_missing_link_target() {
        let outer = tempfile::tempdir().unwrap();
        let root = outer.path().join("root");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.md"), "[x](new/todo.md) [o](../outside.md)").unwrap();

        // Inside the root: created (with its folder), no confirmation needed.
        let made = create_note_for_link(&root, "a.md", "new/todo.md", false).unwrap();
        assert!(Path::new(&made).is_file());
        assert!(made.ends_with("root/new/todo.md"));
        // Not overwritten when it already exists.
        assert!(create_note_for_link(&root, "a.md", "new/todo.md", false).is_err());

        // Outside the root: refused until confirmed.
        assert!(create_note_for_link(&root, "a.md", "../outside.md", false).is_err());
        assert!(!outer.path().join("outside.md").exists());
        create_note_for_link(&root, "a.md", "../outside.md", true).unwrap();
        assert!(outer.path().join("outside.md").is_file());

        // Only markdown targets.
        assert!(create_note_for_link(&root, "a.md", "run.sh", true).is_err());
        let made = create_note_for_link(&root, "a.md", "[[new/Wiki note]]", false).unwrap();
        assert!(Path::new(&made).is_file());
        assert!(made.ends_with("root/new/Wiki note.md"));
    }
}

#[derive(Serialize)]
pub struct DirNote {
    pub name: String,
    pub path: String,
}

/// Markdown files next to a loose file (for its note picker).
#[tauri::command]
pub async fn list_dir_markdown(file: String) -> Result<Vec<DirNote>, AppError> {
    let file = Path::new(&file);
    let Some(dir) = file.parent() else { return Ok(vec![]) };
    let mut out = Vec::new();
    for entry in fs::read_dir(dir)?.flatten() {
        let p = entry.path();
        if p != file && p.is_file() && vault::is_markdown(&p) {
            let stem = p.file_stem().unwrap_or_default().to_string_lossy();
            let content = fs::read_to_string(&p).unwrap_or_default();
            out.push(DirNote {
                name: crate::frontmatter::derive_title(&content, &stem),
                path: p.to_string_lossy().to_string(),
            });
        }
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

#[derive(Serialize)]
pub struct Backlink {
    pub path: String,
    pub title: String,
}

/// Notes in the open folder that link to `path` (a note or a PDF).
#[tauri::command]
pub async fn get_backlinks(window: tauri::Window, path: String) -> Result<Vec<Backlink>, AppError> {
    let root = root_for(&window)?;
    let target = resolve_document(&root, &path)?;
    Ok(links::backlinks(&root, &target)?
        .into_iter()
        .map(|rel| {
            let rel_str = rel.to_string_lossy().to_string();
            let title = vault::note_card(&root, &rel_str, false)
                .map(|c| c.title)
                .unwrap_or_else(|| rel_str.clone());
            Backlink { path: rel_str, title }
        })
        .collect())
}

/// Notes in the open folder that the note at `path` links to.
#[tauri::command]
pub async fn get_outgoing_links(window: tauri::Window, path: String) -> Result<Vec<Backlink>, AppError> {
    let root = root_for(&window)?;
    let source = resolve_markdown(&root, &path)?;
    Ok(links::outgoing(&root, &source)?
        .into_iter()
        .map(|rel| {
            let rel_str = rel.to_string_lossy().to_string();
            let title = vault::note_card(&root, &rel_str, false)
                .map(|c| c.title)
                .unwrap_or_else(|| rel_str.clone());
            Backlink { path: rel_str, title }
        })
        .collect())
}

#[derive(Serialize)]
pub struct LinkUpdates {
    pub links: usize,
    pub files: usize,
}

/// How many links in the folder point at `from` or into it (a note or folder
/// that was just renamed or moved to `to`).
#[tauri::command]
pub async fn preview_link_updates(window: tauri::Window, from: String, to: String) -> Result<LinkUpdates, AppError> {
    let root = root_for(&window)?;
    // Only compared with link targets, so it may be a file outside the folder.
    let old = links::normalize(&root.join(&from));
    let new = links::normalize(&root.join(&to));
    let (links, files) = links::inbound_counts_after_move(&root, &old, &new)?;
    Ok(LinkUpdates { links, files })
}

/// Rewrite those links so they reach `to`.
#[tauri::command]
pub async fn apply_link_updates(window: tauri::Window, from: String, to: String) -> Result<usize, AppError> {
    let _writing = crate::watch::writing(&window);
    let root = root_for(&window)?;
    let old = links::normalize(&root.join(&from));
    let new = links::normalize(&root.join(&to));
    let changed = links::apply_inbound(&root, &old, &new)?;
    vault::invalidate_vault_cache();
    Ok(changed)
}
