//! Keeping Glade in step with files changed by other programs (editors, git,
//! sync tools), and telling Glade's own writes apart from those.

use std::collections::hash_map::DefaultHasher;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use notify_debouncer_full::notify::event::{EventKind, ModifyKind, RenameMode};
use notify_debouncer_full::notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_full::{new_debouncer, DebounceEventResult, Debouncer, RecommendedCache};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::vault;
use crate::workspace::{Target, Workspaces};

/// What Glade last read from or wrote to each file (content hash). A file whose
/// current content hashes differently was changed by someone else.
static KNOWN: Mutex<Option<HashMap<PathBuf, u64>>> = Mutex::new(None);
/// Only actual app writes may suppress an external event; a preview read must not hide it.
static WRITTEN: Mutex<Option<HashMap<PathBuf, u64>>> = Mutex::new(None);

pub fn content_hash(bytes: &[u8]) -> u64 {
    let mut h = DefaultHasher::new();
    bytes.hash(&mut h);
    h.finish()
}

pub fn record_known(path: &Path, bytes: &[u8]) {
    KNOWN
        .lock()
        .unwrap()
        .get_or_insert_with(HashMap::new)
        .insert(path.to_path_buf(), content_hash(bytes));
}

fn known_hash(path: &Path) -> Option<u64> {
    KNOWN.lock().unwrap().as_ref().and_then(|m| m.get(path).copied())
}

/// Moves Glade made itself, briefly, so the watcher doesn't report them back as someone else's.
static OWN_MOVES: Mutex<Vec<(PathBuf, PathBuf, Instant)>> = Mutex::new(Vec::new());
const OWN_MOVE_WINDOW: Duration = Duration::from_secs(30);

fn was_own_move(from: &Path, to: &Path) -> bool {
    let mut moves = OWN_MOVES.lock().unwrap();
    moves.retain(|(_, _, at)| at.elapsed() < OWN_MOVE_WINDOW);
    moves.iter().any(|(f, t, _)| f == from && t == to)
}

/// A file or folder was moved by Glade: what it knew about the files follows,
/// so the watcher doesn't report the new paths as someone else's change.
pub fn record_moved(from: &Path, to: &Path) {
    OWN_MOVES.lock().unwrap().push((from.to_path_buf(), to.to_path_buf(), Instant::now()));
    for hashes in [&KNOWN, &WRITTEN] {
        let mut guard = hashes.lock().unwrap();
        let Some(known) = guard.as_mut() else { continue };
        known.retain(|path, _| !path.starts_with(to));
        *known = std::mem::take(known)
            .into_iter()
            .map(|(path, hash)| (crate::links::relocate(&path, from, to).unwrap_or(path), hash))
            .collect();
    }
}

/// Write a file and remember its content so the watcher ignores our own write.
pub fn write_file(path: &Path, content: impl AsRef<[u8]>) -> io::Result<()> {
    std::fs::write(path, content.as_ref())?;
    record_known(path, content.as_ref());
    WRITTEN.lock().unwrap().get_or_insert_with(HashMap::new)
        .insert(path.to_path_buf(), content_hash(content.as_ref()));
    Ok(())
}

#[derive(Debug, PartialEq, Eq)]
pub enum DiskState {
    /// Same as what Glade last saw (or never seen).
    Unchanged,
    Modified,
    Removed,
}

/// Compare a file on disk with what Glade last read or wrote.
pub fn disk_state(path: &Path) -> DiskState {
    let Ok(bytes) = std::fs::read(path) else {
        return DiskState::Removed;
    };
    match known_hash(path) {
        Some(h) if h != content_hash(&bytes) => DiskState::Modified,
        _ => DiskState::Unchanged,
    }
}

#[derive(Clone, Serialize)]
struct ExternalChange {
    path: String,
    kind: &'static str,
}

type Watcher = Debouncer<RecommendedWatcher, RecommendedCache>;

#[derive(Default)]
pub struct Watchers(Mutex<HashMap<String, Watcher>>);

const SKIPPED: [&str; 3] = [".git", "node_modules", "target"];

fn is_ignored(root: &Path, path: &Path, gitignore: &ignore::gitignore::Gitignore) -> bool {
    let Ok(rel) = path.strip_prefix(root) else { return false };
    if rel.components().any(|c| {
        let s = c.as_os_str().to_string_lossy();
        SKIPPED.contains(&s.as_ref()) || s.starts_with('.')
    }) {
        return true;
    }
    gitignore.matched_path_or_any_parents(path, path.is_dir()).is_ignore()
}

/// A rename someone else made inside the folder, as paths relative to it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ExternalMove {
    pub from: String,
    pub to: String,
}

/// The renames among `renames` (both sides seen by the watcher) that Glade should follow:
/// another program's, inside the folder, of a note or a folder, and not into or out of ignored places.
pub fn external_moves(root: &Path, gitignore: &ignore::gitignore::Gitignore, renames: &[(PathBuf, PathBuf)]) -> Vec<ExternalMove> {
    let relative = |path: &Path| -> Option<String> {
        let rel = path.strip_prefix(root).ok()?;
        let parts: Vec<_> = rel.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect();
        (!parts.is_empty()).then(|| parts.join("/"))
    };
    renames
        .iter()
        .filter(|(from, to)| !was_own_move(from, to))
        .filter(|(from, to)| !is_ignored(root, from, gitignore) && !is_ignored(root, to, gitignore))
        .filter(|(from, to)| to.is_dir() || vault::is_markdown(to) || vault::is_markdown(from))
        .filter_map(|(from, to)| Some(ExternalMove { from: relative(from)?, to: relative(to)? }))
        .collect()
}

/// Rename events whose two sides the watcher paired up.
fn paired_renames(events: &[notify_debouncer_full::DebouncedEvent]) -> Vec<(PathBuf, PathBuf)> {
    events
        .iter()
        .filter(|e| matches!(e.event.kind, EventKind::Modify(ModifyKind::Name(RenameMode::Both))))
        .filter(|e| e.event.paths.len() == 2)
        .map(|e| (e.event.paths[0].clone(), e.event.paths[1].clone()))
        .collect()
}

pub struct Outcome {
    /// Markdown files changed by someone else, with what happened to them.
    pub external: Vec<(PathBuf, &'static str)>,
    /// Whether the file tree (and search/tags) should be refreshed.
    pub tree_changed: bool,
    /// Only other files (images, attachments) changed: link styling and images refresh, without a rescan.
    pub assets_changed: bool,
}

/// Turn raw changed paths into what Glade should react to.
pub fn process_paths(
    root: &Path,
    gitignore: &ignore::gitignore::Gitignore,
    loose_file: Option<&Path>,
    paths: Vec<PathBuf>,
) -> Outcome {
    let mut out = Outcome { external: Vec::new(), tree_changed: false, assets_changed: false };
    for p in paths {
        if p.file_name().is_some_and(|name| name == ".gitignore") {
            out.tree_changed = true;
            continue;
        }
        if is_ignored(root, &p, gitignore) {
            continue;
        }
        if let Some(f) = loose_file {
            if p != f {
                continue;
            }
        }
        let exists = p.exists();
        let markdown = vault::is_markdown(&p);
        if markdown {
            // Glade's own save: the app already knows what it wrote, so nothing is rescanned.
            let written = WRITTEN.lock().unwrap().as_ref().and_then(|hashes| hashes.get(&p).copied());
            if written.is_some_and(|hash| std::fs::read(&p).is_ok_and(|bytes| content_hash(&bytes) == hash)) {
                continue;
            }
            out.tree_changed = true;
            out.external.push((p, if exists { "modified" } else { "removed" }));
        } else if p.is_dir() || (!exists && p.extension().is_none()) {
            // A folder appeared or went away (a removed path without an extension is taken as one).
            out.tree_changed = true;
        } else {
            // Images and other files only affect broken-link markers and local images in open notes.
            out.assets_changed = true;
        }
    }
    if out.tree_changed {
        // The refresh must rescan disk rather than return the previous tree and tags.
        vault::invalidate_vault_cache();
    }
    out
}

/// (Re)start watching what `label`'s window shows. Failure is reported to the
/// window so it can fall back to polling the open file.
pub fn restart(app: &AppHandle, label: &str) {
    let watchers = app.state::<Watchers>();
    watchers.0.lock().unwrap().remove(label);

    let Some(target) = app.state::<Workspaces>().target(label) else { return };
    let (watch_path, mode, root) = match &target {
        Target::Folder(r) => (r.clone(), RecursiveMode::Recursive, r.clone()),
        Target::File(f) => {
            let Some(parent) = f.parent() else { return };
            (parent.to_path_buf(), RecursiveMode::NonRecursive, parent.to_path_buf())
        }
    };

    let mut builder = ignore::gitignore::GitignoreBuilder::new(&root);
    let _ = builder.add(root.join(".gitignore"));
    let mut gitignore = builder.build().unwrap_or_else(|_| ignore::gitignore::Gitignore::empty());

    let handle = app.clone();
    let window_label = label.to_string();
    let loose_file = if let Target::File(f) = &target { Some(f.clone()) } else { None };

    let debouncer = new_debouncer(Duration::from_millis(300), None, move |result: DebounceEventResult| {
        let Ok(events) = result else {
            vault::invalidate_vault_cache();
            let _ = handle.emit_to(window_label.as_str(), "watch-unavailable", ());
            let _ = handle.emit_to(window_label.as_str(), "tree-changed", ());
            return;
        };
        // A folder window follows renames made by other programs, as it does its own.
        let renames = paired_renames(&events);
        let moves = if loose_file.is_none() { external_moves(&root, &gitignore, &renames) } else { Vec::new() };
        let mut paths: Vec<PathBuf> = events.into_iter().flat_map(|e| e.event.paths).collect();
        paths.sort();
        paths.dedup();
        // Both sides of a followed move are neither someone's edit nor a deletion.
        let followed: Vec<(PathBuf, PathBuf)> = moves.iter().map(|m| (root.join(&m.from), root.join(&m.to))).collect();
        paths.retain(|p| !followed.iter().any(|(from, to)| p.starts_with(from) || p.starts_with(to)));
        if paths.iter().any(|path| path.file_name().is_some_and(|name| name == ".gitignore")) {
            let mut builder = ignore::gitignore::GitignoreBuilder::new(&root);
            let _ = builder.add(root.join(".gitignore"));
            gitignore = builder.build().unwrap_or_else(|_| ignore::gitignore::Gitignore::empty());
        }

        if !root.exists() {
            let _ = handle.emit_to(window_label.as_str(), "root-removed", ());
            return;
        }

        let mut outcome = process_paths(&root, &gitignore, loose_file.as_deref(), paths);
        if !moves.is_empty() {
            vault::invalidate_vault_cache();
            outcome.tree_changed = true;
        }
        for (from, to) in &followed {
            record_moved(from, to);
        }
        for movement in moves {
            let _ = handle.emit_to(window_label.as_str(), "external-move", movement);
        }
        for (p, kind) in outcome.external {
            let _ = handle.emit_to(
                window_label.as_str(),
                "external-change",
                ExternalChange { path: p.to_string_lossy().to_string(), kind },
            );
        }
        if outcome.tree_changed {
            let _ = handle.emit_to(window_label.as_str(), "tree-changed", ());
        } else if outcome.assets_changed {
            let _ = handle.emit_to(window_label.as_str(), "assets-changed", ());
        }
    });

    match debouncer {
        Ok(mut d) => match d.watch(&watch_path, mode) {
            Ok(()) => {
                watchers.0.lock().unwrap().insert(label.to_string(), d);
            }
            Err(_) => {
                let _ = app.emit_to(label, "watch-unavailable", ());
            }
        },
        Err(_) => {
            let _ = app.emit_to(label, "watch-unavailable", ());
        }
    }
}

pub fn stop(app: &AppHandle, label: &str) {
    app.state::<Watchers>().0.lock().unwrap().remove(label);
}

/// Polling fallback / manual check: has this file changed behind our back?
#[tauri::command]
pub async fn check_external(window: tauri::Window, path: String) -> Result<String, crate::error::AppError> {
    let root = crate::workspace::root_for(&window)?;
    let full = crate::workspace::resolve_markdown(&root, &path)?;
    Ok(match disk_state(&full) {
        DiskState::Unchanged => "unchanged",
        DiskState::Modified => "modified",
        DiskState::Removed => "removed",
    }
    .to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn own_writes_are_recognised_and_external_ones_are_not() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.md");

        write_file(&file, "mine").unwrap();
        assert_eq!(disk_state(&file), DiskState::Unchanged);

        std::fs::write(&file, "theirs").unwrap();
        assert_eq!(disk_state(&file), DiskState::Modified);

        // Reading it (what Glade shows now) makes it the new baseline.
        record_known(&file, b"theirs");
        assert_eq!(disk_state(&file), DiskState::Unchanged);

        std::fs::remove_file(&file).unwrap();
        assert_eq!(disk_state(&file), DiskState::Removed);
    }

    #[test]
    fn real_watcher_reports_new_markdown_but_not_node_modules() {
        let dir = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(dir.path()).unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let mut d = new_debouncer(Duration::from_millis(100), None, move |r: DebounceEventResult| {
            let _ = tx.send(r);
        })
        .unwrap();
        d.watch(&root, RecursiveMode::Recursive).unwrap();

        std::fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
        std::fs::write(root.join("node_modules/pkg/README.md"), "x").unwrap();
        std::fs::write(root.join("new.md"), "x").unwrap();

        let mut paths = Vec::new();
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        while std::time::Instant::now() < deadline && !paths.iter().any(|p: &PathBuf| p.ends_with("new.md")) {
            if let Ok(Ok(events)) = rx.recv_timeout(Duration::from_millis(500)) {
                paths.extend(events.into_iter().flat_map(|e| e.event.paths));
            }
        }
        let gi = ignore::gitignore::Gitignore::empty();
        let outcome = process_paths(&root, &gi, None, paths);
        assert!(outcome.tree_changed);
        assert!(outcome.external.iter().any(|(p, k)| p.ends_with("new.md") && *k == "modified"));
        assert!(!outcome.external.iter().any(|(p, _)| p.to_string_lossy().contains("node_modules")));
    }

    /// The whole rename handling rests on the watcher pairing both sides of a rename.
    #[test]
    fn real_watcher_pairs_a_rename_and_it_is_followed() {
        let dir = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(dir.path()).unwrap();
        std::fs::create_dir(root.join("projects")).unwrap();
        std::fs::write(root.join("projects/old.md"), "x").unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let mut d = new_debouncer(Duration::from_millis(100), None, move |r: DebounceEventResult| {
            let _ = tx.send(r);
        })
        .unwrap();
        d.watch(&root, RecursiveMode::Recursive).unwrap();
        std::thread::sleep(Duration::from_millis(200));
        std::fs::rename(root.join("projects/old.md"), root.join("projects/new.md")).unwrap();

        let mut renames = Vec::new();
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        while std::time::Instant::now() < deadline && renames.is_empty() {
            if let Ok(Ok(events)) = rx.recv_timeout(Duration::from_millis(500)) {
                renames.extend(paired_renames(&events));
            }
        }
        let gi = ignore::gitignore::Gitignore::empty();
        assert_eq!(external_moves(&root, &gi, &renames), [ExternalMove { from: "projects/old.md".into(), to: "projects/new.md".into() }]);
    }

    #[test]
    fn follows_others_renames_but_not_glades_own_or_ignored_ones() {
        let dir = tempfile::tempdir().unwrap();
        let root = std::fs::canonicalize(dir.path()).unwrap();
        for folder in ["notes", "archive", "node_modules"] {
            std::fs::create_dir(root.join(folder)).unwrap();
        }
        std::fs::write(root.join("notes/b.md"), "x").unwrap();
        std::fs::write(root.join("notes/c.md"), "x").unwrap();
        std::fs::write(root.join("notes/picture.png"), "x").unwrap();
        let pair = |from: &str, to: &str| (root.join(from), root.join(to));
        let gi = ignore::gitignore::Gitignore::empty();

        // A folder, and a note, renamed by someone else.
        assert_eq!(external_moves(&root, &gi, &[pair("old-archive", "archive"), pair("notes/a.md", "notes/b.md")]), [
            ExternalMove { from: "old-archive".into(), to: "archive".into() },
            ExternalMove { from: "notes/a.md".into(), to: "notes/b.md".into() },
        ]);
        // Glade's own move, other files, and moves into ignored folders are not followed.
        record_moved(&root.join("notes/x.md"), &root.join("notes/c.md"));
        assert!(external_moves(&root, &gi, &[pair("notes/x.md", "notes/c.md"), pair("notes/pic.png", "notes/picture.png"), pair("notes/b.md", "node_modules/b.md")]).is_empty());
    }

    #[test]
    fn never_seen_files_are_not_conflicts() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("fresh.md");
        std::fs::write(&file, "x").unwrap();
        assert_eq!(disk_state(&file), DiskState::Unchanged);
    }

    #[test]
    fn external_changes_refresh_the_cached_tree_and_tags() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let file = root.join("progress.md");
        let gitignore = ignore::gitignore::Gitignore::empty();

        // The sidebar has already loaded this folder before another program adds a note.
        assert!(vault::build_vault_tree(root).unwrap().is_empty());
        vault::set_tags_cache(root, vec![]);
        std::fs::write(&file, "# AI progress\n").unwrap();
        let outcome = process_paths(root, &gitignore, None, vec![file.clone()]);
        assert!(outcome.tree_changed);
        let entries = vault::build_vault_tree(root).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "AI progress");
        assert!(vault::get_tags_cache(root).is_none());

        std::fs::write(&file, "# Updated progress\n").unwrap();
        process_paths(root, &gitignore, None, vec![file.clone()]);
        assert_eq!(vault::build_vault_tree(root).unwrap()[0].name, "Updated progress");

        std::fs::remove_file(&file).unwrap();
        process_paths(root, &gitignore, None, vec![file]);
        assert!(vault::build_vault_tree(root).unwrap().is_empty());
    }

    #[test]
    fn a_preview_read_does_not_hide_an_external_change() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("preview.md");
        std::fs::write(&file, "changed elsewhere").unwrap();
        record_known(&file, b"changed elsewhere");
        let outcome = process_paths(dir.path(), &ignore::gitignore::Gitignore::empty(), None, vec![file.clone()]);
        assert_eq!(outcome.external, vec![(file, "modified")]);
    }

    #[test]
    fn app_writes_cause_neither_a_rescan_nor_an_editor_conflict() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("note.md");
        write_file(&file, "saved by Glade").unwrap();
        let outcome = process_paths(dir.path(), &ignore::gitignore::Gitignore::empty(), None, vec![file.clone()]);
        // Every autosave would otherwise rescan the whole folder.
        assert!(!outcome.tree_changed && !outcome.assets_changed);
        assert!(outcome.external.is_empty());
        // Someone else's write to the same note is still reported.
        std::fs::write(&file, "theirs").unwrap();
        let outcome = process_paths(dir.path(), &ignore::gitignore::Gitignore::empty(), None, vec![file]);
        assert!(outcome.tree_changed);
        assert_eq!(outcome.external.len(), 1);
    }

    #[test]
    fn gitignore_changes_refresh_the_tree() {
        let dir = tempfile::tempdir().unwrap();
        let outcome = process_paths(dir.path(), &ignore::gitignore::Gitignore::empty(), None, vec![dir.path().join(".gitignore")]);
        assert!(outcome.tree_changed);
    }

    #[test]
    fn new_local_link_targets_and_images_refresh_open_notes() {
        let dir = tempfile::tempdir().unwrap();
        let image = dir.path().join("picture.png");
        std::fs::write(&image, b"image").unwrap();
        let outcome = process_paths(dir.path(), &ignore::gitignore::Gitignore::empty(), None, vec![image.clone()]);
        // Images refresh what shows them, without rescanning the folder.
        assert!(outcome.assets_changed && !outcome.tree_changed);
        assert!(outcome.external.is_empty());
        std::fs::remove_file(&image).unwrap();
        let outcome = process_paths(dir.path(), &ignore::gitignore::Gitignore::empty(), None, vec![image]);
        assert!(outcome.assets_changed && !outcome.tree_changed);
        // A new folder still refreshes the tree.
        std::fs::create_dir(dir.path().join("new")).unwrap();
        assert!(process_paths(dir.path(), &ignore::gitignore::Gitignore::empty(), None, vec![dir.path().join("new")]).tree_changed);
    }

    #[test]
    fn ignore_rules_apply_to_events() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::write(root.join(".gitignore"), "dist/\n").unwrap();
        let mut b = ignore::gitignore::GitignoreBuilder::new(root);
        let _ = b.add(root.join(".gitignore"));
        let gi = b.build().unwrap();
        assert!(is_ignored(root, &root.join("node_modules/p/R.md"), &gi));
        assert!(is_ignored(root, &root.join(".git/x.md"), &gi));
        assert!(is_ignored(root, &root.join("dist/a.md"), &gi));
        assert!(!is_ignored(root, &root.join("docs/a.md"), &gi));
    }
}
