//! Pictures of PDFs' first pages, kept in the app's cache folder so that a
//! folder shows them at once after a restart. The page draws them; the PDF
//! itself is never changed.

use std::fs;
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};
use tauri::Manager;

use crate::error::AppError;
use crate::{links, vault};

/// How many are kept; the oldest go first.
const LIMIT: usize = 500;

fn covers_dir(app: &tauri::AppHandle) -> Result<PathBuf, AppError> {
    let cache = app.path().app_cache_dir().map_err(|error| AppError::Internal(error.to_string()))?;
    Ok(cache.join("pdf-covers"))
}

/// Named after the file and the time it was changed, so a changed PDF finds no old picture.
fn cover_file(dir: &Path, pdf: &Path, stamp: &str) -> PathBuf {
    let mut hash = Sha256::new();
    hash.update(pdf.to_string_lossy().as_bytes());
    hash.update([0]);
    hash.update(stamp.as_bytes());
    dir.join(format!("{:x}.jpg", hash.finalize()))
}

fn save_in(dir: &Path, pdf: &Path, stamp: &str, picture: &[u8], limit: usize) -> Result<(), AppError> {
    // Changed since the picture was asked for: it may show the file as it was.
    if !vault::is_pdf(pdf) || vault::fs_times(pdf).1.as_deref() != Some(stamp) {
        return Ok(());
    }
    fs::create_dir_all(dir)?;
    // Pages of private documents: for this user only.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700))?;
    }
    // In one step, so that a picture is never read half written.
    let file = cover_file(dir, pdf, stamp);
    let partial = file.with_extension("part");
    fs::write(&partial, picture)?;
    fs::rename(&partial, &file)?;

    let mut kept: Vec<_> = fs::read_dir(dir)?
        .flatten()
        .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "jpg"))
        .filter_map(|entry| Some((entry.metadata().ok()?.modified().ok()?, entry.path())))
        .collect();
    if kept.len() > limit {
        kept.sort();
        for (_, old) in &kept[..kept.len() - limit] {
            let _ = fs::remove_file(old);
        }
    }
    Ok(())
}

/// The kept picture of a PDF as it was at `stamp`; empty when there is none.
#[tauri::command]
pub async fn pdf_cover(app: tauri::AppHandle, window: tauri::Window, path: String, stamp: String) -> Result<tauri::ipc::Response, AppError> {
    let pdf = crate::workspace::root_for(&window)?.join(path);
    let file = cover_file(&covers_dir(&app)?, &pdf, &stamp);
    Ok(tauri::ipc::Response::new(fs::read(file).unwrap_or_default()))
}

/// Keep a PDF's picture. The bytes are the request body; the PDF and its time
/// come in headers (`x-path` percent-encoded, `x-stamp`).
#[tauri::command]
pub async fn save_pdf_cover(app: tauri::AppHandle, window: tauri::Window, request: tauri::ipc::Request<'_>) -> Result<(), AppError> {
    let header = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok()).map(links::percent_decode).unwrap_or_default();
    let tauri::ipc::InvokeBody::Raw(picture) = request.body() else {
        return Err(AppError::InvalidPath("Expected image data".into()));
    };
    let pdf = crate::workspace::root_for(&window)?.join(header("x-path"));
    save_in(&covers_dir(&app)?, &pdf, &header("x-stamp"), picture, LIMIT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cover_is_kept_for_the_file_as_it_was_and_the_oldest_go_first() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("covers");
        let pdf = |name: &str| {
            let path = root.path().join(name);
            fs::write(&path, b"%PDF").unwrap();
            let stamp = vault::fs_times(&path).1.unwrap();
            (path, stamp)
        };
        let (a, at) = pdf("a.pdf");
        save_in(&dir, &a, "another time", b"old", 2).unwrap();
        assert!(!dir.exists());
        save_in(&dir, &a, &at, b"a", 2).unwrap();
        assert_eq!(fs::read(cover_file(&dir, &a, &at)).unwrap(), b"a");
        assert!(!cover_file(&dir, &a, "another time").exists());

        for name in ["b.pdf", "c.pdf"] {
            std::thread::sleep(std::time::Duration::from_millis(20));
            let (path, stamp) = pdf(name);
            save_in(&dir, &path, &stamp, name.as_bytes(), 2).unwrap();
        }
        assert!(!cover_file(&dir, &a, &at).exists());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
    }
}
