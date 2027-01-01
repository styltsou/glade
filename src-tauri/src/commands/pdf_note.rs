//! A Markdown note made from a PDF. The app asks for the text, draws the figures and
//! the tables that didn't survive as text, and then saves the note; the PDF itself is only ever read.

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;

use super::note::{note_data, read_pdf_at, relative_of, stem_of, unique_stem};
use crate::error::AppError;
use crate::pdf_markdown::{self, Conversion, ConvertError};
use crate::types::NoteData;
use crate::{links, vault};

#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PdfText {
    Text(Conversion),
    /// Its pages are pictures: there is no text to take.
    Scanned,
    /// It opens only with a password.
    Locked,
}

fn convert_at(root: &Path, path: &str) -> Result<PdfText, AppError> {
    let bytes = read_pdf_at(root, path)?;
    let full = root.join(path);
    let name = full.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let label: String = name.chars().flat_map(|c| matches!(c, '[' | ']' | '\\' | '*' | '_' | '`' | '<').then_some('\\').into_iter().chain([c])).collect();
    let href = links::relative_href(full.parent().unwrap_or(root), &full);
    match pdf_markdown::convert(&bytes, &stem_of(&full), &format!("From [{label}]({href})")) {
        Ok(conversion) => Ok(PdfText::Text(conversion)),
        Err(ConvertError::Scanned) => Ok(PdfText::Scanned),
        Err(ConvertError::Locked) => Ok(PdfText::Locked),
        Err(ConvertError::Failed(error)) => Err(AppError::Internal(error)),
    }
}

/// The text of a PDF as a note's Markdown. Writes nothing.
#[tauri::command]
pub async fn convert_pdf(window: tauri::Window, path: String) -> Result<PdfText, AppError> {
    let root = crate::workspace::root_for(&window)?;
    // A damaged PDF can make the reader panic; that ends this task, not the app.
    tauri::async_runtime::spawn_blocking(move || convert_at(&root, &path))
        .await
        .map_err(|error| AppError::Internal(error.to_string()))?
}

/// Writes the note next to its PDF, under the PDF's name or that with a number. Never overwrites.
fn create_beside(root: &Path, pdf: &str, content: &str) -> Result<PathBuf, AppError> {
    let source = root.join(pdf);
    if !vault::is_pdf(&source) {
        return Err(AppError::InvalidPath(format!("Not a PDF file: {pdf}")));
    }
    let dir = source.parent().filter(|dir| dir.is_dir()).ok_or_else(|| AppError::NotFound("Its folder doesn't exist".into()))?;
    let full = dir.join(format!("{}.md", unique_stem(dir, &stem_of(&source), "md", None)));
    fs::OpenOptions::new().write(true).create_new(true).open(&full)?;
    crate::watch::write_file(&full, content)?;
    Ok(full)
}

#[tauri::command]
pub async fn create_pdf_note(window: tauri::Window, path: String, content: String) -> Result<NoteData, AppError> {
    let _writing = crate::watch::writing(&window);
    let root = crate::workspace::root_for(&window)?;
    let full = create_beside(&root, &path, &content)?;
    vault::invalidate_vault_cache();
    // Addressed like its PDF: a loose or outside file by its whole path.
    let shown = if Path::new(&path).is_absolute() { full.to_string_lossy().to_string() } else { relative_of(&root, &full) };
    Ok(note_data(shown, &full, &content))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_note_goes_next_to_its_pdf_and_never_over_another() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        fs::create_dir(root.join("papers")).unwrap();
        fs::write(root.join("papers/Deep Nets.pdf"), b"%PDF").unwrap();
        let first = create_beside(root, "papers/Deep Nets.pdf", "# One\n").unwrap();
        assert_eq!(first, root.join("papers/Deep Nets.md"));
        let second = create_beside(root, "papers/Deep Nets.pdf", "# Two\n").unwrap();
        assert_ne!(second, first);
        assert_eq!(fs::read_to_string(first).unwrap(), "# One\n");
        assert_eq!(fs::read_to_string(second).unwrap(), "# Two\n");
        assert_eq!(fs::read(root.join("papers/Deep Nets.pdf")).unwrap(), b"%PDF");
        assert!(create_beside(root, "papers/notes.md", "x").is_err());
    }

    #[test]
    fn what_is_no_pdf_inside_fails_without_a_panic() {
        let tmp = tempfile::tempdir().unwrap();
        fs::write(tmp.path().join("bad.pdf"), b"not a pdf").unwrap();
        assert!(convert_at(tmp.path(), "bad.pdf").is_err());
        assert!(convert_at(tmp.path(), "gone.pdf").is_err());
    }
}
