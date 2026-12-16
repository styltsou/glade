//! Turn checkpoints: one Undo for everything an agent changed in the notes folder during a turn.
//!
//! Agents change files with their own tools (and shells), so Glade cannot record each change as
//! it happens. Instead it snapshots the folder's notes before and after each turn: every note's
//! path and content hash, with the content stored once per hash in app data. Undo puts the folder
//! back to the "before" state wherever it is still in the "after" state; Redo does the reverse.
//! Anything changed since (by the user or anyone else) is left alone and reported.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::Manager;

use crate::error::AppError;
use crate::{config, links, vault, workspace};

/// Notes larger than this are not stored, so a turn cannot restore them.
const MAX_FILE: u64 = 5 * 1024 * 1024;
/// Limit the amount returned to the chat for a single visual comparison.
const MAX_REVIEW_FILE: u64 = 200_000;
/// Checkpoints kept, newest first, and how long they live.
const MAX_TURNS: usize = 200;
const MAX_AGE_SECS: u64 = 30 * 24 * 60 * 60;

/// The notes in a folder at one moment: path (relative, with `/`) → content hash, and its folders.
#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
pub struct Snapshot {
    files: BTreeMap<String, String>,
    dirs: BTreeSet<String>,
    /// Notes too large to store; a turn's changes to them can't be undone.
    #[serde(default)]
    unstored: BTreeSet<String>,
}

#[derive(Serialize, Deserialize)]
struct Turn {
    root: PathBuf,
    created: u64,
    before: Snapshot,
    after: Option<Snapshot>,
    /// Notes the turn moved (before path, after path). Their links were fixed afterwards, so
    /// their content may differ; Undo and Redo still move them rather than delete and recreate.
    #[serde(default)]
    moves: Vec<(String, String)>,
}

/// What a turn changed, as the chat lists it.
#[derive(Serialize, Default, Debug, PartialEq)]
pub struct Summary {
    pub changed: Vec<String>,
    pub created: Vec<String>,
    pub deleted: Vec<String>,
    pub moved: Vec<(String, String)>,
    /// Notes Glade itself saved during the turn (the user typing); left out of Undo.
    pub yours: Vec<String>,
    /// Notes whose links Glade fixed after the turn moved notes they link to (or link from).
    pub relinked: Vec<String>,
    /// Changed notes whose title changed: the chat says "Retitled" rather than "Edited".
    pub retitled: Vec<Retitle>,
}

/// A note whose title changed in the turn, and whether more than its title did.
#[derive(Serialize, Default, Debug, PartialEq)]
pub struct Retitle {
    pub path: String,
    pub from: String,
    pub to: String,
    pub edited: bool,
}

/// A note's text without its first `# ` heading line, to tell a title change from other edits.
fn without_title(text: &str) -> String {
    let mut removed = false;
    text.lines().filter(|line| removed || !line.starts_with("# ") || { removed = true; false }).collect::<Vec<_>>().join("\n")
}

/// The changed notes whose title (their first heading, else file name) changed.
fn retitles(store: &Path, before: &Snapshot, after: &Snapshot, changed: &[String]) -> Vec<Retitle> {
    let read = |hash: &String| std::fs::read_to_string(blob_path(store, hash)).ok();
    changed.iter().filter_map(|path| {
        let (old, new) = (read(before.files.get(path)?)?, read(after.files.get(path)?)?);
        let stem = Path::new(path).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        let (from, to) = (crate::frontmatter::derive_title(&old, &stem), crate::frontmatter::derive_title(&new, &stem));
        (from != to).then(|| Retitle { path: path.clone(), edited: without_title(&old) != without_title(&new), from, to })
    }).collect()
}

/// What Undo or Redo did, and what it left alone.
#[derive(Serialize, Default, Debug, PartialEq)]
pub struct Outcome {
    pub restored: Vec<String>,
    pub skipped: Vec<(String, String)>,
}

/// The immutable saved sides of one change, independent of the current file on disk.
#[derive(Serialize, Debug, PartialEq)]
pub struct ReviewDiff {
    pub before: Option<String>,
    pub after: Option<String>,
    pub large: bool,
}

/// Result of restoring one checkpointed note.
#[derive(Serialize, Debug, PartialEq)]
pub struct NoteOutcome {
    pub restored: bool,
    pub reason: Option<String>,
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or_default()
}

fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn blob_path(store: &Path, hash: &str) -> PathBuf {
    store.join("blobs").join(&hash[..2]).join(hash)
}

fn turn_path(store: &Path, id: &str) -> Result<PathBuf, AppError> {
    uuid::Uuid::parse_str(id).map_err(|_| AppError::InvalidPath("Not a checkpoint".into()))?;
    Ok(store.join("turns").join(format!("{id}.json")))
}

/// Writes a file whole or not at all.
fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), AppError> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let temporary = path.with_extension(format!("tmp-{}", uuid::Uuid::new_v4()));
    std::fs::write(&temporary, bytes)?;
    std::fs::rename(&temporary, path)?;
    Ok(())
}

fn relative(path: &Path) -> String {
    path.to_string_lossy().replace('\\', "/")
}

/// Content hashes by path, size and modification time, so unchanged notes are not read again.
static HASHES: Mutex<Option<HashMap<PathBuf, (u64, Option<SystemTime>, String)>>> = Mutex::new(None);

/// The folder's notes now. Every note's content is in the store afterwards.
fn snapshot(store: &Path, root: &Path) -> Result<Snapshot, AppError> {
    let scan = vault::scan_root(root)?;
    let mut snapshot = Snapshot { dirs: scan.dirs.iter().map(|d| relative(d)).collect(), ..Default::default() };
    for rel in scan.files {
        let full = root.join(&rel);
        let Ok(meta) = std::fs::metadata(&full) else { continue };
        let name = relative(&rel);
        if meta.len() > MAX_FILE {
            snapshot.unstored.insert(name);
            continue;
        }
        let modified = meta.modified().ok();
        let cached = HASHES.lock().ok().and_then(|c| c.as_ref()?.get(&full).cloned());
        let known = cached.filter(|(len, at, hash)| *len == meta.len() && *at == modified && modified.is_some() && blob_path(store, hash).exists());
        let digest = match known {
            Some((_, _, hash)) => hash,
            None => {
                let Ok(bytes) = std::fs::read(&full) else { continue };
                let digest = hash(&bytes);
                let blob = blob_path(store, &digest);
                if !blob.exists() {
                    write_atomic(&blob, &bytes)?;
                }
                if let Ok(mut cache) = HASHES.lock() {
                    cache.get_or_insert_with(HashMap::new).insert(full.clone(), (meta.len(), modified, digest.clone()));
                }
                digest
            }
        };
        snapshot.files.insert(name, digest);
    }
    Ok(snapshot)
}

/// Snapshots the folder before a turn. Returns the checkpoint's id.
pub fn create_at(store: &Path, root: &Path) -> Result<String, AppError> {
    let before = snapshot(store, root)?;
    let id = uuid::Uuid::new_v4().to_string();
    let turn = Turn { root: root.to_path_buf(), created: now(), before, after: None, moves: Vec::new() };
    write_atomic(&turn_path(store, &id)?, &serde_json::to_vec(&turn).map_err(|e| AppError::Internal(e.to_string()))?)?;
    prune(store);
    Ok(id)
}

fn load(store: &Path, id: &str, root: &Path) -> Result<Turn, AppError> {
    let bytes = std::fs::read(turn_path(store, id)?).map_err(|_| AppError::NotFound("This checkpoint is no longer kept".into()))?;
    let turn: Turn = serde_json::from_slice(&bytes).map_err(|e| AppError::Internal(e.to_string()))?;
    if turn.root != root {
        return Err(AppError::InvalidPath("This checkpoint belongs to another folder".into()));
    }
    Ok(turn)
}

/// Compare one changed path using only the turn's own saved snapshots.
pub fn review_at(store: &Path, id: &str, root: &Path, path: &str) -> Result<ReviewDiff, AppError> {
    let turn = load(store, id, root)?;
    let after = turn.after.as_ref().ok_or_else(|| AppError::Conflict("The turn is still running".into()))?;
    let changes = compare(&turn.before, after, &turn.moves);
    let old_path = changes.moved.iter().find(|(_, to)| to == path).map(|(from, _)| from.as_str()).unwrap_or(path);
    let is_moved = old_path != path;
    let before = turn.before.files.get(old_path);
    let next = after.files.get(path);
    if !is_moved && (before == next || (before.is_none() && next.is_none())) {
        return Err(AppError::NotFound("This note is not in the turn's changes".into()));
    }
    let read = |hash: Option<&String>| -> Result<Option<Vec<u8>>, AppError> {
        hash.map(|hash| std::fs::read(blob_path(store, hash)).map_err(|_| AppError::NotFound("The saved copy is no longer available".into()))).transpose()
    };
    let (before, after) = (read(before)?, read(next)?);
    if before.as_ref().is_some_and(|b| b.len() as u64 > MAX_REVIEW_FILE)
        || after.as_ref().is_some_and(|b| b.len() as u64 > MAX_REVIEW_FILE) {
        return Ok(ReviewDiff { before: None, after: None, large: true });
    }
    let text = |bytes: Option<Vec<u8>>| -> Result<Option<String>, AppError> {
        bytes.map(|b| String::from_utf8(b).map_err(|_| AppError::Internal("The saved note is not text".into()))).transpose()
    };
    Ok(ReviewDiff { before: text(before)?, after: text(after)?, large: false })
}

/// What changed from one snapshot to the other. `moves` are known moves; otherwise a note that
/// disappeared from one path and appeared with the same content at another counts as moved.
fn compare(before: &Snapshot, after: &Snapshot, moves: &[(String, String)]) -> Summary {
    let mut summary = Summary::default();
    let mut deleted: Vec<(&String, &String)> = Vec::new();
    for (from, to) in moves {
        summary.moved.push((from.clone(), to.clone()));
    }
    let moved_from: BTreeSet<&String> = moves.iter().map(|(from, _)| from).collect();
    let moved_to: BTreeSet<&String> = moves.iter().map(|(_, to)| to).collect();
    for (path, old) in before.files.iter().filter(|(path, _)| !moved_from.contains(path)) {
        match after.files.get(path) {
            Some(new) if new != old => summary.changed.push(path.clone()),
            None => deleted.push((path, old)),
            _ => {}
        }
    }
    for (path, new) in after.files.iter().filter(|(path, _)| !moved_to.contains(path)) {
        if before.files.contains_key(path) {
            continue;
        }
        if let Some(index) = deleted.iter().position(|(_, old)| *old == new) {
            let (from, _) = deleted.remove(index);
            summary.moved.push((from.clone(), path.clone()));
        } else {
            summary.created.push(path.clone());
        }
    }
    summary.deleted = deleted.into_iter().map(|(path, _)| path.clone()).collect();
    summary
}

/// Notes Glade itself saved during the turn (the user typing): taken out of the turn's changes.
fn leave_out(before: &Snapshot, after: &mut Snapshot, paths: &[String]) {
    for path in paths {
        match before.files.get(path) {
            Some(old) => after.files.insert(path.clone(), old.clone()),
            None => after.files.remove(path),
        };
    }
}

/// Snapshots the folder after a turn and says what the turn changed. Notes whose content is
/// what Glade itself last wrote (the user typing during the turn) are left out of the turn.
/// When the turn moved notes, links to and from them are fixed first (as plain writes, so open
/// editors reload), and those fixes belong to the turn, so Undo reverses them too.
pub fn finish_at(store: &Path, id: &str, root: &Path, saved_by_glade: impl Fn(&Path) -> bool) -> Result<Summary, AppError> {
    let mut turn = load(store, id, root)?;
    let mut after = snapshot(store, root)?;
    let paths: BTreeSet<String> = turn.before.files.keys().chain(after.files.keys()).cloned().collect();
    let yours: Vec<String> = paths
        .into_iter()
        .filter(|path| turn.before.files.get(path) != after.files.get(path) && after.files.contains_key(path) && saved_by_glade(&root.join(path)))
        .collect();
    leave_out(&turn.before, &mut after, &yours);
    let moves = compare(&turn.before, &after, &[]).moved;
    let mut relinked = Vec::new();
    if !moves.is_empty() {
        let unlinked = after.clone();
        for (from, to) in &moves {
            let (old, new) = (root.join(from), root.join(to));
            links::rewrite_moved_with(root, &old, &new, links::write_plain)?;
            links::apply_inbound_with(root, &old, &new, links::write_plain)?;
        }
        after = snapshot(store, root)?;
        leave_out(&turn.before, &mut after, &yours);
        // Notes the agent left alone whose links Glade fixed (the moved notes themselves count as moved).
        relinked = after.files.iter()
            .filter(|(path, hash)| unlinked.files.get(*path) != Some(*hash) && turn.before.files.get(*path) == unlinked.files.get(*path))
            .map(|(path, _)| path.clone())
            .collect();
    }
    let mut summary = compare(&turn.before, &after, &moves);
    summary.changed.retain(|path| !relinked.contains(path));
    summary.retitled = retitles(store, &turn.before, &after, &summary.changed);
    summary.changed.retain(|path| !summary.retitled.iter().any(|r| &r.path == path));
    summary.yours = yours;
    summary.relinked = relinked;
    turn.moves = moves;
    turn.after = Some(after);
    write_atomic(&turn_path(store, id)?, &serde_json::to_vec(&turn).map_err(|e| AppError::Internal(e.to_string()))?)?;
    Ok(summary)
}

fn current(root: &Path, path: &str) -> Option<String> {
    std::fs::read(root.join(path)).ok().map(|bytes| hash(&bytes))
}

/// Refuse paths whose files or parent directories have become symlinks since the snapshot.
fn safe_note_path(root: &Path, path: &str) -> Result<PathBuf, AppError> {
    let full = workspace::resolve_inside(root, path)?;
    let mut part = root.to_path_buf();
    for component in Path::new(path).components() {
        part.push(component);
        match std::fs::symlink_metadata(&part) {
            Ok(meta) if meta.file_type().is_symlink() => return Err(AppError::Conflict("A note or its folder is now a symbolic link".into())),
            Ok(_) => {},
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => break,
            Err(error) => return Err(error.into()),
        }
    }
    Ok(full)
}

/// A move is only safe individually when every note can be checked for incoming links.
fn has_inbound_links(root: &Path, target: &Path) -> Result<bool, AppError> {
    let resolver = links::LinkResolver::new(root);
    for rel in vault::scan_root(root)?.files {
        let path = root.join(rel);
        let content = std::fs::read_to_string(&path).map_err(|_| AppError::Conflict("Could not check every note for links; use whole-turn Undo or Redo".into()))?;
        let dir = path.parent().unwrap_or(root);
        if links::find_links(&content).iter().any(|link| resolver.resolve(dir, &link.href).as_deref() == Some(target)) {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Reverses just one note, using the same hashes as turn-wide Undo.
pub fn restore_note_at(store: &Path, id: &str, root: &Path, path: &str, undo: bool) -> Result<NoteOutcome, AppError> {
    let turn = load(store, id, root)?;
    let after = turn.after.as_ref().ok_or_else(|| AppError::Conflict("The turn is still running".into()))?;
    let changes = compare(&turn.before, after, &turn.moves);
    if changes.moved.iter().any(|(from, _)| from == path) && !changes.moved.iter().any(|(_, to)| to == path) {
        return Err(AppError::NotFound("Use the moved note's destination to restore it".into()));
    }
    let old_path = changes.moved.iter().find(|(_, to)| to == path).map(|(from, _)| from.as_str()).unwrap_or(path);
    let moved = old_path != path;
    let before = turn.before.files.get(old_path);
    let after_hash = after.files.get(path);
    if !moved && before == after_hash {
        return Err(AppError::NotFound("This note is not in the turn's changes".into()));
    }
    let before_path = safe_note_path(root, old_path)?;
    let after_path = safe_note_path(root, path)?;
    let (here, there, from, to) = if undo {
        (&after_path, &before_path, after_hash, before)
    } else {
        (&before_path, &after_path, before, after_hash)
    };
    let no = |reason: &str| Ok(NoteOutcome { restored: false, reason: Some(reason.into()) });
    if moved {
        if current(root, if undo { old_path } else { path }).as_ref() == to && !here.exists() {
            return Ok(NoteOutcome { restored: true, reason: None });
        }
        if current(root, if undo { path } else { old_path }).as_ref() != from || there.exists() {
            return no("The note or its destination changed since the turn; it was left as is.");
        }
        if has_inbound_links(root, here)? {
            return no("Other notes link to this location. Use whole-turn Undo or Redo to restore the move and its links together.");
        }
        if from != to {
            return no("The moved note's content also changed. Use whole-turn Undo or Redo to restore it together.");
        }
        if let Some(parent) = there.parent() { std::fs::create_dir_all(parent)?; }
        std::fs::rename(here, there)?;
    } else {
        // A linked note may contain automatic changes for a move. Restoring it alone can
        // resurrect links to the old location, so keep that dependency with the whole turn.
        if !changes.moved.is_empty() {
            for hash in [before, after_hash].into_iter().flatten() {
                let content = std::fs::read_to_string(blob_path(store, hash))?;
                let dir = before_path.parent().unwrap_or(root);
                if links::find_links(&content).iter().any(|link| {
                    links::resolve_link(root, dir, &link.href).is_some_and(|target| changes.moved.iter().any(|(old, new)| target == root.join(old) || target == root.join(new)))
                }) {
                    return no("This note has links affected by a move in this turn. Use whole-turn Undo or Redo to restore them together.");
                }
            }
        }
        let now = current(root, path);
        if now.as_ref() == to { return Ok(NoteOutcome { restored: true, reason: None }); }
        if now.as_ref() != from { return no("The note changed since the turn; it was left as is."); }
        match to {
            Some(hash) => {
                let bytes = std::fs::read(blob_path(store, hash))?;
                if let Some(parent) = there.parent() { std::fs::create_dir_all(parent)?; }
                std::fs::write(there, bytes)?;
            },
            None => trash::delete(here).map_err(|error| AppError::Internal(format!("Could not move the note to the trash: {error}")))?,
        }
    }
    vault::invalidate_vault_cache();
    Ok(NoteOutcome { restored: true, reason: None })
}

/// Puts the turn's notes back as they were before it (`undo`), or as it left them. Only notes
/// still as the other side left them change; the rest are skipped with a reason.
pub fn restore_at(store: &Path, id: &str, root: &Path, undo: bool) -> Result<Outcome, AppError> {
    let turn = load(store, id, root)?;
    let after = turn.after.as_ref().ok_or_else(|| AppError::Conflict("The turn is still running".into()))?;
    let (from, to) = if undo { (after, &turn.before) } else { (&turn.before, after) };
    let (mut from, to) = (from.clone(), to.clone());
    let mut outcome = Outcome::default();
    // Known moves first: a note still where (and as) the turn left it moves back to its old path,
    // and the rest of the restore then treats it as being there.
    for (old, new) in &turn.moves {
        let (here, there) = if undo { (new, old) } else { (old, new) };
        let Some(hash) = from.files.get(here).cloned() else { continue };
        if current(root, here).as_ref() != Some(&hash) || root.join(there).exists() {
            continue;
        }
        let target = root.join(there);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::rename(root.join(here), &target)?;
        from.files.remove(here);
        from.files.insert(there.clone(), hash);
        outcome.restored.push(there.clone());
    }
    let (from, to) = (&from, &to);
    // The notes to change: those the turn changed, still as `from` has them.
    let mut write: Vec<(String, String)> = Vec::new();
    let mut remove: Vec<(String, String)> = Vec::new();
    let paths: BTreeSet<&String> = from.files.keys().chain(to.files.keys()).collect();
    for path in paths {
        let (was, wanted) = (from.files.get(path), to.files.get(path));
        if was == wanted {
            continue;
        }
        if from.unstored.contains(path) || to.unstored.contains(path) {
            outcome.skipped.push((path.clone(), "too large to keep".into()));
            continue;
        }
        let now = current(root, path);
        if now.as_ref() == wanted {
            continue;
        }
        if now.as_ref() != was {
            outcome.skipped.push((path.clone(), "changed since, so it was left as is".into()));
            continue;
        }
        match wanted {
            Some(hash) => write.push((path.clone(), hash.clone())),
            None => remove.push((path.clone(), was.cloned().unwrap_or_default())),
        }
    }
    // A note to remove from one path and write with the same content at another moves back.
    for (path, hash) in std::mem::take(&mut write) {
        if let Some(index) = remove.iter().position(|(_, old)| *old == hash) {
            let (source, _) = remove.remove(index);
            let target = root.join(&path);
            if let Some(parent) = target.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::rename(root.join(&source), &target)?;
            outcome.restored.push(path);
        } else {
            write.push((path, hash));
        }
    }
    for (path, hash) in write {
        let bytes = std::fs::read(blob_path(store, &hash)).map_err(|_| AppError::NotFound(format!("The saved copy of {path} is gone")))?;
        let target = root.join(&path);
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)?;
        }
        // A plain write, so the watcher reloads open editors as for any outside change.
        std::fs::write(&target, bytes)?;
        outcome.restored.push(path);
    }
    for (path, _) in remove {
        // To the trash, so even a note the turn created is never simply lost.
        match trash::delete(root.join(&path)) {
            Ok(()) => outcome.restored.push(path),
            Err(error) => outcome.skipped.push((path, format!("could not be moved to the trash: {error}"))),
        }
    }
    // Folders: bring back the ones `to` had, and remove empty ones only `from` had.
    for dir in to.dirs.difference(&from.dirs) {
        let _ = std::fs::create_dir_all(root.join(dir));
    }
    let mut gone: Vec<&String> = from.dirs.difference(&to.dirs).collect();
    gone.sort_by_key(|dir| std::cmp::Reverse(dir.matches('/').count()));
    for dir in gone {
        let _ = std::fs::remove_dir(root.join(dir));
    }
    outcome.restored.sort();
    outcome.restored.dedup();
    Ok(outcome)
}

/// Keeps the newest checkpoints within their age, and the stored notes they still use.
fn prune(store: &Path) {
    let Ok(entries) = std::fs::read_dir(store.join("turns")) else { return };
    let mut turns: Vec<(u64, PathBuf)> = entries
        .flatten()
        .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
        .filter_map(|e| {
            let turn: Turn = serde_json::from_slice(&std::fs::read(e.path()).ok()?).ok()?;
            Some((turn.created, e.path()))
        })
        .collect();
    turns.sort_by_key(|(created, _)| std::cmp::Reverse(*created));
    let cutoff = now().saturating_sub(MAX_AGE_SECS);
    let mut removed = false;
    for (index, (created, path)) in turns.iter().enumerate() {
        if index >= MAX_TURNS || *created < cutoff {
            removed |= std::fs::remove_file(path).is_ok();
        }
    }
    if !removed {
        return;
    }
    let mut used = BTreeSet::new();
    for (_, path) in &turns {
        let Some(turn) = std::fs::read(path).ok().and_then(|b| serde_json::from_slice::<Turn>(&b).ok()) else { continue };
        used.extend(turn.before.files.into_values());
        used.extend(turn.after.into_iter().flat_map(|a| a.files.into_values()));
    }
    let Ok(groups) = std::fs::read_dir(store.join("blobs")) else { return };
    for group in groups.flatten() {
        let Ok(blobs) = std::fs::read_dir(group.path()) else { continue };
        for blob in blobs.flatten() {
            if !used.contains(blob.file_name().to_string_lossy().as_ref()) {
                let _ = std::fs::remove_file(blob.path());
            }
        }
    }
}

fn store() -> Result<PathBuf, AppError> {
    Ok(config::get_config_dir()?.join("assistant-checkpoints"))
}

/// Only a folder window has a folder to checkpoint.
fn folder(window: &tauri::Window) -> Result<PathBuf, AppError> {
    match window.state::<workspace::Workspaces>().target(window.label()) {
        Some(workspace::Target::Folder(root)) => Ok(root),
        _ => Err(AppError::InvalidPath("Checkpoints need an open folder".into())),
    }
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, AppError> + Send + 'static) -> Result<T, AppError> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| AppError::Internal(e.to_string()))?
}

#[tauri::command]
pub async fn checkpoint_create(window: tauri::Window) -> Result<String, AppError> {
    let root = folder(&window)?;
    blocking(move || create_at(&store()?, &root)).await
}

#[tauri::command]
pub async fn checkpoint_finish(window: tauri::Window, id: String) -> Result<Summary, AppError> {
    let root = folder(&window)?;
    blocking(move || finish_at(&store()?, &id, &root, crate::watch::saved_by_glade)).await
}

#[tauri::command]
pub async fn checkpoint_review(window: tauri::Window, id: String, path: String) -> Result<ReviewDiff, AppError> {
    let root = folder(&window)?;
    blocking(move || review_at(&store()?, &id, &root, &path)).await
}

#[tauri::command]
pub async fn checkpoint_restore(window: tauri::Window, id: String, undo: bool) -> Result<Outcome, AppError> {
    let root = folder(&window)?;
    let outcome = blocking(move || restore_at(&store()?, &id, &root, undo)).await?;
    vault::invalidate_vault_cache();
    Ok(outcome)
}

#[tauri::command]
pub async fn checkpoint_restore_note(window: tauri::Window, id: String, path: String, undo: bool) -> Result<NoteOutcome, AppError> {
    let root = folder(&window)?;
    blocking(move || restore_note_at(&store()?, &id, &root, &path, undo)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn notes() -> (tempfile::TempDir, tempfile::TempDir) {
        let root = tempfile::tempdir().unwrap();
        fs::create_dir_all(root.path().join("projects")).unwrap();
        fs::write(root.path().join("plan.md"), "# Plan\n").unwrap();
        fs::write(root.path().join("old.md"), "# Old\n").unwrap();
        fs::write(root.path().join("projects/moving.md"), "# Moving\n").unwrap();
        fs::write(root.path().join("mine.md"), "# Mine\n").unwrap();
        (root, tempfile::tempdir().unwrap())
    }

    fn read(root: &Path, path: &str) -> Option<String> {
        fs::read_to_string(root.join(path)).ok()
    }

    #[test]
    fn review_uses_saved_turn_copies_for_edits_creations_deletions_and_moves() {
        let (root, store) = notes();
        let (root, store) = (root.path(), store.path());
        let id = create_at(store, root).unwrap();
        fs::write(root.join("plan.md"), "# Plan\n\nagent edit\n").unwrap();
        fs::write(root.join("new.md"), "# New\n").unwrap();
        fs::remove_file(root.join("old.md")).unwrap();
        fs::rename(root.join("projects/moving.md"), root.join("moved.md")).unwrap();
        finish_at(store, &id, root, |_| false).unwrap();
        fs::write(root.join("plan.md"), "later user change").unwrap();
        let edited = review_at(store, &id, root, "plan.md").unwrap();
        assert_eq!(edited.before.as_deref(), Some("# Plan\n"));
        assert_eq!(edited.after.as_deref(), Some("# Plan\n\nagent edit\n"));
        assert_eq!(review_at(store, &id, root, "new.md").unwrap().before, None);
        assert_eq!(review_at(store, &id, root, "old.md").unwrap().after, None);
        let moved = review_at(store, &id, root, "moved.md").unwrap();
        assert_eq!(moved.before, moved.after);
        assert!(review_at(store, &id, root, "mine.md").is_err());
        assert!(review_at(store, &id, Path::new("/other"), "plan.md").is_err());
    }

    #[test]
    fn review_reports_large_or_missing_saved_copies() {
        let (root, store) = notes();
        let (root, store) = (root.path(), store.path());
        let id = create_at(store, root).unwrap();
        assert!(review_at(store, &id, root, "plan.md").is_err(), "unfinished turns cannot be reviewed");
        fs::write(root.join("plan.md"), "x".repeat(MAX_REVIEW_FILE as usize + 1)).unwrap();
        finish_at(store, &id, root, |_| false).unwrap();
        assert!(review_at(store, &id, root, "plan.md").unwrap().large);
        let turn = load(store, &id, root).unwrap();
        fs::remove_file(blob_path(store, turn.after.unwrap().files.get("plan.md").unwrap())).unwrap();
        assert!(review_at(store, &id, root, "plan.md").is_err());
    }

    #[test]
    fn individual_undo_and_redo_preserve_other_notes_and_interoperate_with_turn_undo() {
        let (root, store) = notes();
        let (root, store) = (root.path(), store.path());
        let id = create_at(store, root).unwrap();
        fs::write(root.join("plan.md"), "# Plan\nagent\n").unwrap();
        fs::write(root.join("old.md"), "# Old\nagent\n").unwrap();
        finish_at(store, &id, root, |_| false).unwrap();
        assert!(restore_note_at(store, &id, root, "plan.md", true).unwrap().restored);
        assert_eq!(read(root, "plan.md").unwrap(), "# Plan\n");
        assert_eq!(read(root, "old.md").unwrap(), "# Old\nagent\n");
        assert!(restore_at(store, &id, root, true).unwrap().skipped.is_empty());
        assert_eq!(read(root, "old.md").unwrap(), "# Old\n");
        assert!(restore_at(store, &id, root, false).unwrap().skipped.is_empty());
        assert_eq!(read(root, "plan.md").unwrap(), "# Plan\nagent\n");
        assert_eq!(read(root, "old.md").unwrap(), "# Old\nagent\n");
        fs::write(root.join("plan.md"), "user edit").unwrap();
        let conflict = restore_note_at(store, &id, root, "plan.md", true).unwrap();
        assert!(!conflict.restored);
        assert_eq!(read(root, "plan.md").unwrap(), "user edit");
        assert!(restore_note_at(store, &id, root, "mine.md", true).is_err());
    }

    #[test]
    fn individual_move_undo_avoids_breaking_other_notes_links() {
        let (root, store) = notes();
        let (root, store) = (root.path(), store.path());
        fs::write(root.join("index.md"), "[move](projects/moving.md)\n").unwrap();
        let id = create_at(store, root).unwrap();
        fs::rename(root.join("projects/moving.md"), root.join("moved.md")).unwrap();
        finish_at(store, &id, root, |_| false).unwrap();
        let result = restore_note_at(store, &id, root, "moved.md", true).unwrap();
        assert!(!result.restored);
        assert!(read(root, "moved.md").is_some());
        assert!(read(root, "index.md").unwrap().contains("moved.md"));
        assert!(!restore_note_at(store, &id, root, "index.md", true).unwrap().restored);
        assert!(restore_at(store, &id, root, true).unwrap().skipped.is_empty());
        assert!(read(root, "index.md").unwrap().contains("projects/moving.md"));
    }

    #[test]
    fn wiki_link_updates_stay_with_their_checkpointed_move() {
        let (root, store) = notes();
        let (root, store) = (root.path(), store.path());
        fs::write(root.join("index.md"), "[[moving#Heading|the note]]\n").unwrap();
        let id = create_at(store, root).unwrap();
        fs::rename(root.join("projects/moving.md"), root.join("moved.md")).unwrap();
        finish_at(store, &id, root, |_| false).unwrap();
        assert_eq!(read(root, "index.md").unwrap(), "[[moved#Heading|the note]]\n");
        assert!(!restore_note_at(store, &id, root, "moved.md", true).unwrap().restored);
        assert!(!restore_note_at(store, &id, root, "index.md", true).unwrap().restored);
        assert!(restore_at(store, &id, root, true).unwrap().skipped.is_empty());
        assert_eq!(read(root, "index.md").unwrap(), "[[moving#Heading|the note]]\n");
        assert!(root.join("projects/moving.md").is_file());
        assert!(restore_at(store, &id, root, false).unwrap().skipped.is_empty());
        assert_eq!(read(root, "index.md").unwrap(), "[[moved#Heading|the note]]\n");
        assert!(root.join("moved.md").is_file());
    }

    #[test]
    fn individual_undo_handles_a_move_without_inbound_links() {
        let (root, store) = notes();
        let (root, store) = (root.path(), store.path());
        let id = create_at(store, root).unwrap();
        fs::rename(root.join("projects/moving.md"), root.join("moved.md")).unwrap();
        finish_at(store, &id, root, |_| false).unwrap();
        assert!(restore_note_at(store, &id, root, "moved.md", true).unwrap().restored);
        assert!(root.join("projects/moving.md").exists());
        assert!(restore_note_at(store, &id, root, "moved.md", false).unwrap().restored);
        assert!(root.join("moved.md").exists());
    }

    #[test]
    fn individual_undo_keeps_a_moved_note_with_rewritten_outbound_links_together() {
        let (root, store) = notes();
        let (root, store) = (root.path(), store.path());
        fs::write(root.join("projects/moving.md"), "[plan](../plan.md)\n").unwrap();
        let id = create_at(store, root).unwrap();
        fs::rename(root.join("projects/moving.md"), root.join("moved.md")).unwrap();
        finish_at(store, &id, root, |_| false).unwrap();
        assert!(!restore_note_at(store, &id, root, "moved.md", true).unwrap().restored);
        assert_eq!(read(root, "moved.md").as_deref(), Some("[plan](plan.md)\n"));
    }

    #[test]
    fn individual_undo_restores_deleted_notes_and_removes_created_notes() {
        let (root, store) = notes();
        let (root, store) = (root.path(), store.path());
        let id = create_at(store, root).unwrap();
        fs::remove_file(root.join("old.md")).unwrap();
        fs::write(root.join("new.md"), "# New\n").unwrap();
        finish_at(store, &id, root, |_| false).unwrap();
        assert!(restore_note_at(store, &id, root, "old.md", true).unwrap().restored);
        assert_eq!(read(root, "old.md").as_deref(), Some("# Old\n"));
        assert!(restore_note_at(store, &id, root, "new.md", true).unwrap().restored);
        assert!(!root.join("new.md").exists());
        assert!(restore_note_at(store, &id, root, "new.md", false).unwrap().restored);
        assert_eq!(read(root, "new.md").as_deref(), Some("# New\n"));
        fs::write(root.join("old.md"), "changed since restore").unwrap();
        assert!(!restore_note_at(store, &id, root, "old.md", false).unwrap().restored);
        assert_eq!(read(root, "old.md").as_deref(), Some("changed since restore"));
    }

    #[cfg(unix)]
    #[test]
    fn individual_undo_refuses_a_replaced_parent_symlink() {
        let (root, store) = notes();
        let outside = tempfile::tempdir().unwrap();
        let (root, store) = (root.path(), store.path());
        let id = create_at(store, root).unwrap();
        fs::write(root.join("projects/moving.md"), "changed").unwrap();
        finish_at(store, &id, root, |_| false).unwrap();
        fs::remove_dir_all(root.join("projects")).unwrap();
        fs::write(outside.path().join("moving.md"), "changed").unwrap();
        std::os::unix::fs::symlink(outside.path(), root.join("projects")).unwrap();
        assert!(restore_note_at(store, &id, root, "projects/moving.md", true).is_err());
        assert_eq!(fs::read_to_string(outside.path().join("moving.md")).unwrap(), "changed");
    }

    #[test]
    fn undoes_and_redoes_every_kind_of_change_a_turn_made() {
        let (root, store) = notes();
        let (root, store) = (root.path(), store.path());
        let id = create_at(store, root).unwrap();
        // The turn: an edit, a new note in a new folder, a delete, a move, and the user typing elsewhere.
        fs::write(root.join("plan.md"), "# Plan\n\n- ship\n").unwrap();
        fs::create_dir_all(root.join("ideas")).unwrap();
        fs::write(root.join("ideas/new.md"), "# New\n").unwrap();
        fs::remove_file(root.join("old.md")).unwrap();
        fs::rename(root.join("projects/moving.md"), root.join("moved.md")).unwrap();
        fs::write(root.join("mine.md"), "# Mine\n\ntyped during the turn\n").unwrap();
        let summary = finish_at(store, &id, root, |path| path.ends_with("mine.md")).unwrap();
        assert_eq!(summary, Summary {
            changed: vec!["plan.md".into()],
            created: vec!["ideas/new.md".into()],
            deleted: vec!["old.md".into()],
            moved: vec![("projects/moving.md".into(), "moved.md".into())],
            yours: vec!["mine.md".into()],
            relinked: vec![],
            retitled: vec![],
        });

        let undone = restore_at(store, &id, root, true).unwrap();
        assert!(undone.skipped.is_empty(), "{:?}", undone.skipped);
        assert_eq!(read(root, "plan.md").unwrap(), "# Plan\n");
        assert_eq!(read(root, "old.md").unwrap(), "# Old\n");
        assert_eq!(read(root, "projects/moving.md").unwrap(), "# Moving\n");
        assert!(read(root, "moved.md").is_none());
        assert!(!root.join("ideas").exists(), "the folder the turn created is gone once empty");
        assert_eq!(read(root, "mine.md").unwrap(), "# Mine\n\ntyped during the turn\n", "the user's typing stays");

        let redone = restore_at(store, &id, root, false).unwrap();
        assert!(redone.skipped.is_empty(), "{:?}", redone.skipped);
        assert_eq!(read(root, "plan.md").unwrap(), "# Plan\n\n- ship\n");
        assert_eq!(read(root, "ideas/new.md").unwrap(), "# New\n");
        assert!(read(root, "old.md").is_none());
        assert_eq!(read(root, "moved.md").unwrap(), "# Moving\n");
    }

    #[test]
    fn tells_a_title_change_from_other_edits() {
        let (root, store) = notes();
        let (root, store) = (root.path(), store.path());
        fs::write(root.join("old.md"), "# Old\n\nbody\n").unwrap();
        let id = create_at(store, root).unwrap();
        fs::write(root.join("plan.md"), "# Launch plan\n").unwrap();
        fs::write(root.join("old.md"), "# Older\n\nbody, edited\n").unwrap();
        fs::write(root.join("mine.md"), "# Mine\n\nmore\n").unwrap();
        let summary = finish_at(store, &id, root, |_| false).unwrap();
        assert_eq!(summary.changed, ["mine.md"]);
        assert_eq!(summary.retitled, [
            Retitle { path: "old.md".into(), from: "Old".into(), to: "Older".into(), edited: true },
            Retitle { path: "plan.md".into(), from: "Plan".into(), to: "Launch plan".into(), edited: false },
        ]);
    }

    #[test]
    fn fixes_links_for_moves_and_undoes_them_with_the_move() {
        let root = tempfile::tempdir().unwrap();
        let store = tempfile::tempdir().unwrap();
        let (root, store) = (root.path(), store.path());
        fs::create_dir_all(root.join("projects")).unwrap();
        fs::create_dir_all(root.join("archive")).unwrap();
        fs::write(root.join("index.md"), "See [the plan](projects/plan.md).\n").unwrap();
        fs::write(root.join("projects/plan.md"), "# Plan\n\nBack to [index](../index.md).\n").unwrap();
        let id = create_at(store, root).unwrap();
        // The agent moves the plan with its shell; links on both sides now point nowhere.
        fs::rename(root.join("projects/plan.md"), root.join("archive/plan.md")).unwrap();
        let summary = finish_at(store, &id, root, |_| false).unwrap();
        assert_eq!(summary.moved, [("projects/plan.md".to_string(), "archive/plan.md".to_string())]);
        assert_eq!(summary.relinked, ["index.md"]);
        assert!(summary.changed.is_empty() && summary.created.is_empty() && summary.deleted.is_empty(), "{summary:?}");
        assert_eq!(read(root, "index.md").unwrap(), "See [the plan](archive/plan.md).\n");
        assert_eq!(read(root, "archive/plan.md").unwrap(), "# Plan\n\nBack to [index](../index.md).\n");

        // Undo moves the note back and puts the links back as they were.
        let undone = restore_at(store, &id, root, true).unwrap();
        assert!(undone.skipped.is_empty(), "{:?}", undone.skipped);
        assert_eq!(read(root, "projects/plan.md").unwrap(), "# Plan\n\nBack to [index](../index.md).\n");
        assert!(read(root, "archive/plan.md").is_none());
        assert_eq!(read(root, "index.md").unwrap(), "See [the plan](projects/plan.md).\n");
        let redone = restore_at(store, &id, root, false).unwrap();
        assert!(redone.skipped.is_empty(), "{:?}", redone.skipped);
        assert_eq!(read(root, "index.md").unwrap(), "See [the plan](archive/plan.md).\n");
        assert!(read(root, "archive/plan.md").is_some());
    }

    #[test]
    fn a_moved_note_with_its_own_links_rewritten_still_moves_back() {
        let root = tempfile::tempdir().unwrap();
        let store = tempfile::tempdir().unwrap();
        let (root, store) = (root.path(), store.path());
        fs::create_dir_all(root.join("a/deep")).unwrap();
        fs::write(root.join("top.md"), "# Top\n").unwrap();
        fs::write(root.join("a/note.md"), "Up: [top](../top.md)\n").unwrap();
        let id = create_at(store, root).unwrap();
        fs::rename(root.join("a/note.md"), root.join("a/deep/note.md")).unwrap();
        finish_at(store, &id, root, |_| false).unwrap();
        // Its relative link was rewritten for the new depth, so its content changed.
        assert_eq!(read(root, "a/deep/note.md").unwrap(), "Up: [top](../../top.md)\n");
        let undone = restore_at(store, &id, root, true).unwrap();
        assert!(undone.skipped.is_empty(), "{:?}", undone.skipped);
        assert_eq!(read(root, "a/note.md").unwrap(), "Up: [top](../top.md)\n");
        assert!(read(root, "a/deep/note.md").is_none());
    }

    #[test]
    fn never_overwrites_a_note_changed_after_the_turn() {
        let (root, store) = notes();
        let (root, store) = (root.path(), store.path());
        let id = create_at(store, root).unwrap();
        fs::write(root.join("plan.md"), "# Plan\n\nagent\n").unwrap();
        fs::write(root.join("old.md"), "# Old\n\nagent\n").unwrap();
        finish_at(store, &id, root, |_| false).unwrap();
        fs::write(root.join("plan.md"), "# Plan\n\nagent\n\nthen me\n").unwrap();
        let undone = restore_at(store, &id, root, true).unwrap();
        assert_eq!(undone.restored, ["old.md"]);
        assert_eq!(undone.skipped, [("plan.md".to_string(), "changed since, so it was left as is".to_string())]);
        assert_eq!(read(root, "plan.md").unwrap(), "# Plan\n\nagent\n\nthen me\n");
        // Undo twice is harmless: what is already back stays.
        assert_eq!(restore_at(store, &id, root, true).unwrap().restored, Vec::<String>::new());
    }

    #[test]
    fn a_checkpoint_needs_its_turn_finished_and_its_own_folder() {
        let (root, store) = notes();
        let other = tempfile::tempdir().unwrap();
        let id = create_at(store.path(), root.path()).unwrap();
        assert!(restore_at(store.path(), &id, root.path(), true).is_err());
        assert!(finish_at(store.path(), &id, other.path(), |_| false).is_err());
        assert!(restore_at(store.path(), "../../etc/passwd", root.path(), true).is_err());
    }

    #[test]
    fn unchanged_notes_are_stored_once() {
        let (root, store) = notes();
        for _ in 0..3 {
            let id = create_at(store.path(), root.path()).unwrap();
            finish_at(store.path(), &id, root.path(), |_| false).unwrap();
        }
        let blobs: usize = fs::read_dir(store.path().join("blobs")).unwrap().flatten().map(|g| fs::read_dir(g.path()).unwrap().count()).sum();
        assert_eq!(blobs, 4);
    }
}
