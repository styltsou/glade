//! Which folders sync with what, and what they had after the last pass: one file per folder in
//! Glade's config folder, never in the user's.

use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};

use chrono::{DateTime, NaiveDateTime, TimeDelta, Utc};
use serde::{Deserialize, Serialize};

use super::engine::{sync_dir, Files};
use super::error::{SyncError, SyncResult};
use super::provider::ProviderKind;
use crate::workspace_state::key_for;

const KEEP_REPLACED: TimeDelta = TimeDelta::days(30);
const TIMESTAMP: &str = "%Y-%m-%d %H-%M-%S%.3f";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Link {
    pub root: PathBuf,
    pub provider: ProviderKind,
    pub account_id: String,
    /// How to name that account when another one, or none, is connected.
    #[serde(default)]
    pub account_name: String,
    pub remote_id: String,
    pub remote_name: String,
    #[serde(default)]
    pub last_synced: Option<DateTime<Utc>>,
    /// By the user, until they resume it.
    #[serde(default)]
    pub paused: bool,
}

/// As in the file. `files` comes last, so the link can be read from one that was cut off.
#[derive(Serialize, Deserialize)]
struct Saved<L, F> {
    #[serde(flatten)]
    link: L,
    files: F,
}

/// Held while a link is written or removed, so that a pass can't bring back one just removed.
pub fn lock() -> MutexGuard<'static, ()> {
    static LOCK: Mutex<()> = Mutex::new(());
    LOCK.lock().unwrap_or_else(PoisonError::into_inner)
}

fn folders_dir(base: &Path) -> PathBuf {
    base.join("sync").join("folders")
}

fn link_file(base: &Path, root: &Path) -> PathBuf {
    folders_dir(base).join(format!("{}.json", key_for(root)))
}

fn damaged_file(base: &Path, root: &Path) -> PathBuf {
    link_file(base, root).with_extension("damaged")
}

fn failed(error: io::Error) -> SyncError {
    SyncError::Local(format!("Couldn't use Glade's record of this folder's sync: {error}"))
}

/// Whether the folder syncs, even when its record can't be read.
pub fn is_linked(base: &Path, root: &Path) -> bool {
    link_file(base, root).exists() || damaged_file(base, root).exists()
}

/// A damaged record is moved aside and reported once; what is left of it goes on without the
/// baseline, which can only merge. If not even the link can be read, it stays an error until sync
/// is turned off or set up again.
pub fn load(base: &Path, root: &Path) -> SyncResult<Option<(Link, Files)>> {
    let file = link_file(base, root);
    let bytes = match fs::read(&file) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return if damaged_file(base, root).exists() {
                Err(SyncError::Local("Glade's record of this folder's sync is damaged. Turn sync off and on again.".into()))
            } else {
                Ok(None)
            };
        }
        Err(error) => return Err(failed(error)),
    };
    if let Ok(saved) = serde_json::from_slice::<Saved<Link, Files>>(&bytes) {
        return Ok(Some((saved.link, saved.files)));
    }
    fs::rename(&file, damaged_file(base, root)).map_err(failed)?;
    if let Some(link) = link_of_damaged(&String::from_utf8_lossy(&bytes)) {
        save(base, &link, &Files::new())?;
    }
    Err(SyncError::Local(
        "Glade's record of this folder's sync was damaged. It starts over by merging both sides.".into(),
    ))
}

/// The link alone, changing nothing.
pub fn peek(base: &Path, root: &Path) -> Option<Link> {
    let text = fs::read_to_string(link_file(base, root)).ok()?;
    serde_json::from_str::<Saved<Link, Files>>(&text).ok().map(|saved| saved.link).or_else(|| link_of_damaged(&text))
}

fn link_of_damaged(text: &str) -> Option<Link> {
    let (head, _) = text.split_once("\"files\":")?;
    serde_json::from_str::<Saved<Link, Files>>(&format!("{head}\"files\":{{}}}}")).ok().map(|saved| saved.link)
}

/// Written in full beside the old one, then put in its place.
pub fn save(base: &Path, link: &Link, files: &Files) -> SyncResult<()> {
    let file = link_file(base, &link.root);
    let json = serde_json::to_vec(&Saved { link, files }).map_err(|error| failed(error.into()))?;
    let write = || {
        let dir = folders_dir(base);
        fs::create_dir_all(&dir)?;
        let temp = file.with_extension("tmp");
        let mut out = File::create(&temp)?;
        out.write_all(&json)?;
        out.sync_all()?;
        drop(out);
        fs::rename(&temp, &file)?;
        sync_dir(&dir);
        Ok(())
    };
    write().map_err(failed)
}

/// Link a folder afresh, in place of what it synced with before if anything. Without a baseline the
/// first pass can only merge.
pub fn start(base: &Path, link: &Link) -> SyncResult<()> {
    // They belong to the service it leaves.
    forget_file(uploads_file(base, &link.root))?;
    save(base, link, &Files::new())
}

/// Where large uploads that were cut off are noted.
pub fn uploads_file(base: &Path, root: &Path) -> PathBuf {
    base.join("sync").join("uploads").join(format!("{}.json", key_for(root)))
}

/// Forget the link. The files stay on both sides, and so do the replaced versions.
pub fn remove(base: &Path, root: &Path) -> SyncResult<()> {
    [link_file(base, root), damaged_file(base, root), uploads_file(base, root)].into_iter().try_for_each(forget_file)
}

fn forget_file(file: PathBuf) -> SyncResult<()> {
    match fs::remove_file(file) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(failed(error)),
        _ => Ok(()),
    }
}

/// A synced folder was found again somewhere else. One that syncs there already keeps its own link.
pub fn relocate(base: &Path, old: &Path, new: &Path) -> SyncResult<()> {
    if link_file(base, old) == link_file(base, new) {
        return Ok(());
    }
    // Twice, as the first only reports a damaged record.
    let Some((mut link, files)) = load(base, old).or_else(|_| load(base, old))? else { return Ok(()) };
    if !is_linked(base, new) && overlapping(base, new, Some(old)).is_none() {
        link.root = new.to_path_buf();
        save(base, &link, &files)?;
    }
    remove(base, old)
}

/// The part of a record that tells folders apart, without its baseline.
#[derive(Deserialize)]
struct Known {
    root: PathBuf,
    provider: ProviderKind,
    remote_id: String,
}

/// Every link whose folder still exists.
fn known(base: &Path) -> impl Iterator<Item = Known> {
    fs::read_dir(folders_dir(base))
        .into_iter()
        .flatten()
        .flatten()
        .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "json"))
        .filter_map(|entry| fs::read(entry.path()).ok())
        .filter_map(|bytes| serde_json::from_slice::<Known>(&bytes).ok())
        .filter(|link| link.root.is_dir())
}

/// A synced folder that contains `root` or is inside it: its files would sync twice.
pub fn overlapping(base: &Path, root: &Path, except: Option<&Path>) -> Option<PathBuf> {
    known(base)
        .map(|link| link.root)
        .filter(|other| other != root && Some(other.as_path()) != except)
        .find(|other| other.starts_with(root) || root.starts_with(other))
}

/// The local folder that already syncs with this one at the service.
pub fn linked_to(base: &Path, provider: ProviderKind, remote_id: &str) -> Option<PathBuf> {
    known(base).find(|link| link.provider == provider && link.remote_id == remote_id).map(|link| link.root)
}

/// Where a pass keeps the local versions it replaces.
pub fn replaced_dir(base: &Path, root: &Path, now: DateTime<Utc>) -> PathBuf {
    base.join("sync").join("replaced").join(key_for(root)).join(now.format(TIMESTAMP).to_string())
}

/// Drop replaced versions after 30 days. Folders with another kind of name are left alone.
pub fn prune_replaced(base: &Path, now: DateTime<Utc>) {
    let list = |dir: &Path| fs::read_dir(dir).into_iter().flatten().flatten().map(|entry| entry.path()).collect::<Vec<_>>();
    for folder in list(&base.join("sync").join("replaced")) {
        for copies in list(&folder) {
            let name = copies.file_name().unwrap_or_default().to_string_lossy().into_owned();
            let made = NaiveDateTime::parse_from_str(&name, TIMESTAMP);
            if made.is_ok_and(|made| now.signed_duration_since(made.and_utc()) > KEEP_REPLACED) {
                let _ = fs::remove_dir_all(&copies);
            }
        }
        let _ = fs::remove_dir(&folder); // Only when it is empty.
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::engine::Entry;

    fn link(root: &Path) -> Link {
        Link {
            root: root.into(),
            provider: ProviderKind::GoogleDrive,
            account_id: "1".into(),
            account_name: "me@example.com".into(),
            remote_id: "folder".into(),
            remote_name: "Notes \"files\":".into(),
            last_synced: Some(DateTime::from_timestamp_millis(1_700_000_000_123).unwrap()),
            paused: false,
        }
    }

    fn files() -> Files {
        let entry = |hash: &str| Entry { hash: hash.into(), size: 3, mtime_ms: 5, recorded_ms: 9, id: "x".into() };
        [("a.md".to_string(), entry("x")), ("ünï/b.md".to_string(), entry("y"))].into()
    }

    #[test]
    fn a_link_round_trips_and_can_be_removed() {
        let (base, root) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        assert_eq!(load(base.path(), root.path()).unwrap(), None);
        save(base.path(), &link(root.path()), &files()).unwrap();
        assert!(is_linked(base.path(), root.path()));
        assert_eq!(load(base.path(), root.path()).unwrap(), Some((link(root.path()), files())));
        remove(base.path(), root.path()).unwrap();
        assert!(!is_linked(base.path(), root.path()));
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 0);
    }

    #[test]
    fn another_service_starts_without_the_baseline_of_the_first() {
        let (base, root) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        save(base.path(), &link(root.path()), &files()).unwrap();
        let uploads = uploads_file(base.path(), root.path());
        fs::create_dir_all(uploads.parent().unwrap()).unwrap();
        fs::write(&uploads, "{}").unwrap();
        let other = Link { provider: ProviderKind::Dropbox, last_synced: None, ..link(root.path()) };
        start(base.path(), &other).unwrap();
        assert_eq!(load(base.path(), root.path()).unwrap(), Some((other, Files::new())));
        assert!(!uploads.exists());
    }

    #[test]
    fn a_link_from_before_pausing_isnt_paused() {
        let (base, root) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        save(base.path(), &Link { paused: true, ..link(root.path()) }, &files()).unwrap();
        assert!(peek(base.path(), root.path()).unwrap().paused);
        let file = link_file(base.path(), root.path());
        fs::write(&file, fs::read_to_string(&file).unwrap().replace("\"paused\":true,", "")).unwrap();
        assert_eq!(load(base.path(), root.path()).unwrap(), Some((link(root.path()), files())));
    }

    #[test]
    fn a_cut_off_record_is_reported_and_goes_on_without_its_baseline() {
        let (base, root) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        save(base.path(), &link(root.path()), &files()).unwrap();
        let file = link_file(base.path(), root.path());
        let bytes = fs::read(&file).unwrap();
        fs::write(&file, &bytes[..bytes.len() - 20]).unwrap();
        assert!(load(base.path(), root.path()).is_err());
        assert_eq!(load(base.path(), root.path()).unwrap(), Some((link(root.path()), Files::new())));
        assert_eq!(fs::read(damaged_file(base.path(), root.path())).unwrap().len(), bytes.len() - 20);
    }

    #[test]
    fn an_unreadable_record_stays_an_error_instead_of_vanishing() {
        let (base, root) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        save(base.path(), &link(root.path()), &files()).unwrap();
        fs::write(link_file(base.path(), root.path()), "").unwrap();
        for _ in 0..3 {
            assert!(load(base.path(), root.path()).is_err());
            assert!(is_linked(base.path(), root.path()));
        }
        remove(base.path(), root.path()).unwrap();
        assert_eq!(load(base.path(), root.path()).unwrap(), None);
    }

    #[test]
    fn a_located_folder_keeps_its_link() {
        let (base, dirs) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let (old, new, other) = (dirs.path().join("old"), dirs.path().join("new"), dirs.path().join("other"));
        fs::create_dir(&new).unwrap();
        fs::create_dir(&other).unwrap();
        save(base.path(), &link(&old), &files()).unwrap();
        relocate(base.path(), &old, &new).unwrap();
        assert!(!is_linked(base.path(), &old));
        assert_eq!(load(base.path(), &new).unwrap(), Some((link(&new), files())));
        // Not over another folder's own link.
        save(base.path(), &link(&other), &Files::new()).unwrap();
        relocate(base.path(), &new, &other).unwrap();
        assert!(!is_linked(base.path(), &new));
        assert_eq!(load(base.path(), &other).unwrap(), Some((link(&other), Files::new())));
    }

    #[test]
    fn folders_inside_each_other_are_found() {
        let (base, dirs) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let notes = dirs.path().join("notes");
        fs::create_dir_all(notes.join("sub")).unwrap();
        save(base.path(), &link(&notes), &files()).unwrap();
        assert_eq!(overlapping(base.path(), &notes.join("sub"), None).as_ref(), Some(&notes));
        assert_eq!(overlapping(base.path(), dirs.path(), None).as_ref(), Some(&notes));
        assert_eq!(overlapping(base.path(), &dirs.path().join("notes 2"), None), None);
        assert_eq!(overlapping(base.path(), &notes, None), None);
        assert_eq!(overlapping(base.path(), &notes.join("sub"), Some(&notes)), None);

        assert_eq!(linked_to(base.path(), ProviderKind::GoogleDrive, "folder").as_ref(), Some(&notes));
        assert_eq!(linked_to(base.path(), ProviderKind::GoogleDrive, "another"), None);
        fs::remove_dir_all(&notes).unwrap();
        assert_eq!(linked_to(base.path(), ProviderKind::GoogleDrive, "folder"), None, "a folder that is gone is no obstacle");
    }

    #[test]
    fn replaced_versions_are_kept_30_days() {
        let (base, root) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let now = Utc::now();
        let made = |days| replaced_dir(base.path(), root.path(), now - TimeDelta::days(days));
        let foreign = made(0).with_file_name("mine");
        for dir in [&made(31), &made(29), &foreign] {
            fs::create_dir_all(dir).unwrap();
            fs::write(dir.join("a.md"), "x").unwrap();
        }
        prune_replaced(base.path(), now);
        assert!(!made(31).exists() && made(29).exists() && foreign.exists());
        prune_replaced(base.path(), now + TimeDelta::days(5));
        assert!(!made(29).exists() && foreign.exists());
    }
}
