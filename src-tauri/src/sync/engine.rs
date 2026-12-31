//! One pass over one folder: compare what is here, what is at the service and what both had after
//! the last pass, then move files. Knows no service and no window.
//! The rules are in `docs/specs/folder-sync.md`.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::mpsc::RecvTimeoutError;
use std::sync::{mpsc, Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant, SystemTime};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use unicode_normalization::UnicodeNormalization;

use super::error::{SyncError, SyncResult};
use super::provider::{RemoteFile, SyncProvider};
use super::uploads::{Incoming, Meter, Sending, Unfinished};
use crate::commands::note::NOTE_EDIT_LOCK;
use crate::watch::{self, SKIPPED};

const THREADS: usize = 6;
/// Files named when the user is asked something.
const LISTED: usize = 200;
const SAVE_EVERY: usize = 25;
const SAVE_INTERVAL: Duration = Duration::from_secs(5);
/// How often progress is told while no file finishes.
const TICK: Duration = Duration::from_millis(500);
/// A file changed this shortly before it was read can change again with the same modified time.
const TRUST_AFTER_MS: i64 = 2_000;
const TEMP_PREFIX: &str = ".glade-sync-";
const TEMP_SUFFIX: &str = ".tmp";
/// A temporary file left by a crash is removed after this.
const STALE_TEMP: Duration = Duration::from_secs(60 * 60);

/// A file as both sides had it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Entry {
    pub hash: String,
    pub size: u64,
    pub mtime_ms: i64,
    /// When size and time were read, which says how far to trust them. 0: always read the file again.
    pub recorded_ms: i64,
    /// The file at the service. Empty when it isn't known.
    #[serde(default)]
    pub id: String,
}

impl Entry {
    fn is_current(&self, stat: Stat) -> bool {
        self.stat() == stat && self.recorded_ms > 0 && self.recorded_ms >= self.mtime_ms.saturating_add(TRUST_AFTER_MS)
    }

    fn stat(&self) -> Stat {
        Stat { size: self.size, mtime_ms: self.mtime_ms }
    }
}

/// The baseline: every synced file by its path in the folder.
pub type Files = BTreeMap<String, Entry>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Counts {
    pub here: usize,
    pub there: usize,
}

/// What to do when a pass would delete a large part of the folder.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum Deletions {
    #[default]
    Ask,
    /// The user agreed to this many. More than that by now asks again.
    Apply(Counts),
    /// Bring the files back from the other side.
    Restore,
}

pub struct Pass<'a> {
    pub root: &'a Path,
    /// The folder at the service.
    pub folder: &'a str,
    pub provider: &'a dyn SyncProvider,
    pub deletions: Deletions,
    /// Where local versions that lost a conflict, or gave way to an older one, are kept. Made when needed.
    pub replaced_dir: &'a Path,
    pub now: DateTime<Utc>,
    /// Ends the pass, also in the middle of a file.
    pub cancel: &'a Arc<AtomicBool>,
    /// The system trash, except in tests.
    pub trash: &'a (dyn Fn(&Path) -> Result<(), String> + Sync),
    pub unfinished: &'a Unfinished,
}

/// How far a pass is.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct Moved {
    pub done: usize,
    pub total: usize,
    /// Of what goes up or comes down.
    pub bytes: u64,
    pub total_bytes: u64,
}

#[derive(Debug, Default, PartialEq)]
pub struct Outcome {
    /// Path and why.
    pub skipped: BTreeMap<String, String>,
    /// The deletions the user has to agree to first. None were made.
    pub needs_review: Option<Counts>,
    /// The files that is about, up to `LISTED` on each side.
    pub deletes_here: Vec<String>,
    pub deletes_there: Vec<String>,
    /// Files moved, replaced or deleted, on either side.
    pub moved: usize,
    pub failed: usize,
    /// Something changed under the pass: another one should follow soon.
    pub unsettled: bool,
}

/// Run one pass. `files` is kept up to date as it goes and saved with `save`; an error leaves what
/// was done so far in both. `on_progress` is only called when there is something to move.
pub fn run(
    pass: &Pass,
    files: &mut Files,
    save: &mut dyn FnMut(&Files) -> SyncResult<()>,
    on_progress: &mut dyn FnMut(Moved),
) -> SyncResult<Outcome> {
    let mut out = Outcome::default();
    let (here, there, extras) = both_sides(pass, files, &mut out)?;
    pass.check_cancel()?;

    let mut plan = plan(pass, files, &here, &there, &mut out);
    let counts = Counts { here: plan.delete_here.len(), there: plan.delete_there.len() };
    if pass.deletions == Deletions::Restore && counts != Counts::default() {
        // Forgotten first, so that a pass cut short doesn't go back to deleting the rest.
        plan.restore(files);
        save(files)?;
    } else if plan.loses_many(&here, &there) {
        let agreed = matches!(pass.deletions, Deletions::Apply(to) if counts.here <= to.here && counts.there <= to.there);
        if !agreed {
            out.needs_review = Some(counts);
            out.deletes_here = plan.delete_here.iter().take(LISTED).map(|(path, _)| path.clone()).collect();
            out.deletes_there = plan.delete_there.iter().take(LISTED).map(|(path, _)| path.clone()).collect();
        }
    }
    plan.skip_clashing_names(pass.root, &here, &mut out);
    if pass.provider.ignores_case() {
        plan.skip_clashing_uploads(&there, &mut out);
    }

    let deletions = if out.needs_review.is_some() { 0 } else { plan.delete_here.len() + plan.delete_there.len() };
    let mut state = Progress {
        files,
        save,
        on_progress,
        out,
        held: plan.held,
        open: plan.open,
        dirty: plan.dirty,
        moved: Moved {
            total: plan.transfers.len() + deletions,
            total_bytes: plan.transfers.iter().map(Transfer::size).sum(),
            ..Moved::default()
        },
        bytes: Arc::default(),
        saved_at: Instant::now(),
        since_save: 0,
    };
    if state.moved.total > 0 {
        state.tell();
    }

    let bytes = state.bytes.clone();
    let transferred = pool(&plan.transfers, pass.cancel, |job| transfer(pass, job, &bytes), |finished| match finished {
        Some((job, result)) => state.finish(&job.path, job.hash(), result),
        None => {
            state.tell();
            Ok(())
        }
    });
    // Kept whatever happened: these files did move.
    let saved = state.save_now();
    transferred?;
    saved?;

    if state.out.needs_review.is_none() {
        let listed = there.files.values().map(|file| file.id.as_str()).collect();
        let deleted = delete(pass, &mut state, &listed, &plan.delete_here, &plan.delete_there)
            .and_then(|()| trash_extras(pass, &mut state, extras));
        let saved = state.save_now();
        deleted?;
        saved?;
    }
    Ok(state.out)
}

impl Pass<'_> {
    fn check_cancel(&self) -> SyncResult<()> {
        if self.cancel.load(Ordering::Relaxed) { Err(SyncError::Cancelled) } else { Ok(()) }
    }
}

/// More than 10 files, however large the folder is, or all of 3 or more.
fn too_many(deleted: usize, synced: usize) -> bool {
    deleted > 10 || (deleted >= 3 && deleted >= synced)
}

/// What a first pass would do to a folder that has files on both sides.
#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Preview {
    pub same: usize,
    pub only_here: usize,
    pub only_there: usize,
    /// Different on the two sides, by which version is kept.
    pub newer_here: usize,
    pub newer_there: usize,
    /// Those files, up to `LISTED`.
    pub differing: Vec<String>,
}

/// Changes nothing on either side.
pub fn preview(root: &Path, folder: &str, provider: &dyn SyncProvider) -> SyncResult<Preview> {
    let pass = Pass {
        root,
        folder,
        provider,
        deletions: Deletions::Ask,
        replaced_dir: Path::new(""),
        now: Utc::now(),
        cancel: &Arc::default(),
        trash: &|_| Err("only looking".into()),
        unfinished: &Unfinished::default(),
    };
    let (mut files, mut out) = (Files::new(), Outcome::default());
    let (here, there, _) = both_sides(&pass, &files, &mut out)?;
    let plan = plan(&pass, &mut files, &here, &there, &mut out);
    let mut preview = Preview { same: files.len(), ..Preview::default() };
    for job in &plan.transfers {
        let (count, differs) = match &job.kind {
            Kind::Upload { replaces: None, .. } => (&mut preview.only_here, false),
            Kind::Upload { .. } => (&mut preview.newer_here, true),
            Kind::Download { here: None, .. } => (&mut preview.only_there, false),
            Kind::Download { .. } => (&mut preview.newer_there, true),
        };
        *count += 1;
        if differs && preview.differing.len() < LISTED {
            preview.differing.push(job.path.clone());
        }
    }
    Ok(preview)
}

// What is where

/// One side's files, and what else takes up names there.
struct Side<T> {
    /// "on this computer", for messages.
    place: &'static str,
    files: BTreeMap<String, T>,
    dirs: HashSet<String>,
    blocked: HashMap<String, Blocked>,
}

struct Blocked {
    /// None when it only needs another pass.
    reason: Option<String>,
    /// There is a file, but its content isn't known: neither changed nor deleted.
    is_file: bool,
}

impl<T> Side<T> {
    fn new(place: &'static str) -> Self {
        Self { place, files: BTreeMap::new(), dirs: HashSet::new(), blocked: HashMap::new() }
    }

    /// What keeps this side from having a file at `path`: the path it is at, and why.
    fn obstacle(&self, path: &str) -> Option<(String, Option<String>)> {
        let blocked = |at: &str| self.blocked.get(at).map(|b| (at.to_string(), b.reason.clone()));
        if let Some(found) = blocked(path) {
            return Some(found);
        }
        if self.dirs.contains(path) {
            return Some((path.to_string(), Some(format!("There is a folder with this name {}", self.place))));
        }
        ancestors(path).find_map(|above| {
            blocked(above).or_else(|| {
                let reason = || format!("It is a file {}, and a folder on the other side", self.place);
                self.files.contains_key(above).then(|| (above.to_string(), Some(reason())))
            })
        })
    }
}

type Extras = Vec<(String, RemoteFile)>;

fn both_sides(pass: &Pass, known: &Files, out: &mut Outcome) -> SyncResult<(Side<Entry>, Side<RemoteFile>, Extras)> {
    let here = scan(pass, known, out)?;
    let mut listed = pass.provider.list_files(pass.folder)?;
    if pass.provider.ignores_case() {
        spell_as_here(&mut listed, &here, known);
    }
    let (there, extras) = remote_side(listed, out);
    Ok((here, there, extras))
}

/// The same for names that are one file to a service or a disk that ignores case.
pub fn fold(name: &str) -> String {
    name.to_lowercase().nfc().collect()
}

/// Give files the spelling they have on this computer, where only the case differs. Otherwise a
/// change of case here would read as a new file and a deleted one, though both are the same there.
/// What is on the disk counts before what was synced last.
fn spell_as_here(listed: &mut [RemoteFile], here: &Side<Entry>, known: &Files) {
    let on_disk: BTreeSet<&str> =
        here.files.keys().chain(&here.dirs).chain(here.blocked.keys()).map(String::as_str).collect();
    // By the folder as spelled here, and the folded name in it.
    let mut spelled: HashMap<(&str, String), &str> = HashMap::new();
    for path in on_disk.iter().copied().chain(known.keys().map(String::as_str)) {
        for part in ancestors(path).chain([path]) {
            let (dir, name) = part.rsplit_once('/').unwrap_or(("", part));
            spelled.entry((dir, fold(name))).or_insert(part);
        }
    }
    for file in listed {
        let mut path = String::new();
        for name in file.path.split('/') {
            let as_there = if path.is_empty() { name.to_string() } else { format!("{path}/{name}") };
            path = match spelled.get(&(path.as_str(), fold(name))) {
                Some(as_here) if !on_disk.contains(as_there.as_str()) => as_here.to_string(),
                _ => as_there,
            };
        }
        file.path = path;
    }
}

/// `a/b/c` → `a`, `a/b`.
fn ancestors(path: &str) -> impl Iterator<Item = &str> {
    path.match_indices('/').map(|(at, _)| &path[..at])
}

/// Every file below the root. Anything that can't be listed ends the pass: it must not read as deleted.
fn scan(pass: &Pass, known: &Files, out: &mut Outcome) -> SyncResult<Side<Entry>> {
    if !pass.root.is_dir() {
        return Err(SyncError::Local("The folder is missing".into()));
    }
    let temps = Arc::new(Mutex::new(Vec::new()));
    let found = temps.clone();
    let walker = ignore::WalkBuilder::new(pass.root)
        .standard_filters(false)
        .follow_links(false)
        .filter_entry(move |entry| {
            let name = entry.file_name().to_string_lossy();
            if entry.depth() > 0 && name.starts_with('.') {
                if name.starts_with(TEMP_PREFIX) && name.ends_with(TEMP_SUFFIX) {
                    found.lock().unwrap_or_else(PoisonError::into_inner).push(entry.path().to_path_buf());
                }
                return false;
            }
            let is_dir = entry.file_type().is_some_and(|kind| kind.is_dir());
            entry.depth() == 0 || !(is_dir && SKIPPED.contains(&name.as_ref()))
        })
        .build();

    let mut side = Side::new("on this computer");
    for entry in walker {
        pass.check_cancel()?;
        let entry = entry.map_err(|error| SyncError::Local(format!("Couldn't read all of the folder: {error}")))?;
        let Ok(relative) = entry.path().strip_prefix(pass.root) else { continue };
        if relative.as_os_str().is_empty() {
            continue;
        }
        let parts: Vec<_> = relative.components().map(|part| part.as_os_str().to_string_lossy()).collect();
        let path = parts.join("/");
        if ancestors(&path).any(|above| side.blocked.contains_key(above)) {
            continue; // Below a folder already reported.
        }
        let mut block = |reason: Option<String>, is_file: bool, report: bool| {
            if let Some(reason) = reason.as_ref().filter(|_| report) {
                out.skipped.insert(path.clone(), reason.clone());
            }
            side.blocked.insert(path.clone(), Blocked { reason, is_file });
        };
        let kind = entry.file_type();
        let is_file = kind.is_some_and(|kind| kind.is_file());
        let is_dir = kind.is_some_and(|kind| kind.is_dir());
        if entry.file_name().to_str().is_none() {
            block(Some("The name isn't valid text".into()), is_file, true);
        } else if let Err(reason) = check_path(&path) {
            // Such a name is refused from the service too, so it could never come back.
            block(Some(reason), is_file, true);
        } else if is_dir {
            side.dirs.insert(path);
        } else if !is_file {
            block(Some("There is a link or special file with this name on this computer".into()), false, false);
        } else {
            match read_entry(pass.provider, entry.path(), known.get(&path)) {
                Ok(Some(entry)) => {
                    side.files.insert(path, entry);
                }
                Ok(None) => {
                    out.unsettled = true;
                    block(None, true, false);
                }
                Err(error) => block(Some(format!("Couldn't read it: {error}")), true, true),
            }
        }
    }
    // Only one pass runs per folder, so a temporary file found here belongs to none.
    for temp in temps.lock().unwrap_or_else(PoisonError::into_inner).iter() {
        let age = fs::symlink_metadata(temp).and_then(|meta| meta.modified()).ok().and_then(|at| at.elapsed().ok());
        if age.is_some_and(|age| age > STALE_TEMP) {
            let _ = fs::remove_file(temp);
        }
    }
    Ok(side)
}

/// None when the file went away or changed while it was read.
fn read_entry(provider: &dyn SyncProvider, path: &Path, known: Option<&Entry>) -> io::Result<Option<Entry>> {
    let gone_is_none = |error: io::Error| if error.kind() == io::ErrorKind::NotFound { Ok(None) } else { Err(error) };
    let recorded_ms = Utc::now().timestamp_millis();
    let before = match stat(path) {
        Ok(before) => before,
        Err(error) => return gone_is_none(error),
    };
    if let Some(known) = known.filter(|known| known.is_current(before)) {
        return Ok(Some(known.clone()));
    }
    let hash = match provider.local_hash(path) {
        Ok(hash) => hash,
        Err(error) => return gone_is_none(error),
    };
    let unchanged = stat(path).is_ok_and(|after| after == before);
    Ok(unchanged.then_some(Entry { hash, size: before.size, mtime_ms: before.mtime_ms, recorded_ms, id: String::new() }))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Stat {
    size: u64,
    mtime_ms: i64,
}

fn stat(path: &Path) -> io::Result<Stat> {
    let meta = fs::symlink_metadata(path)?;
    if !meta.is_file() {
        return Err(io::Error::other("not a file any more"));
    }
    Ok(Stat { size: meta.len(), mtime_ms: DateTime::<Utc>::from(meta.modified()?).timestamp_millis() })
}

/// The files at the service by path. Where several have the same path the newest counts; the
/// others are returned apart.
fn remote_side(listed: Vec<RemoteFile>, out: &mut Outcome) -> (Side<RemoteFile>, Extras) {
    let mut side = Side::new("in the cloud folder");
    let mut ids = HashSet::new();
    let mut by_path: BTreeMap<String, Vec<RemoteFile>> = BTreeMap::new();
    for file in listed {
        if !ids.insert(file.id.clone()) {
            continue;
        }
        if let Err(reason) = check_path(&file.path) {
            out.skipped.insert(file.path.clone(), reason.clone());
            side.blocked.insert(file.path, Blocked { reason: Some(reason), is_file: true });
            continue;
        }
        by_path.entry(file.path.clone()).or_default().push(file);
    }
    let mut extras = Vec::new();
    for (path, mut same) in by_path {
        same.sort_by(|a, b| (a.modified, &a.id).cmp(&(b.modified, &b.id)));
        let Some(newest) = same.pop() else { continue };
        side.dirs.extend(ancestors(&path).map(str::to_string));
        extras.extend(same.into_iter().map(|file| (path.clone(), file)));
        side.files.insert(path, newest);
    }
    (side, extras)
}

/// Whether a path is a plain relative one that can exist on this computer.
fn check_path(path: &str) -> Result<(), String> {
    let mut parts = path.split('/').peekable();
    while let Some(part) = parts.next() {
        check_name(part)?;
        if parts.peek().is_some() && SKIPPED.contains(&part) {
            return Err(format!("Folders named \"{part}\" don't sync"));
        }
    }
    Ok(())
}

pub fn check_name(name: &str) -> Result<(), String> {
    if name.is_empty() {
        return Err("The name is empty".into());
    }
    if name.starts_with('.') {
        return Err("Hidden files don't sync".into());
    }
    if name.contains(['/', '\\']) || name.chars().any(char::is_control) {
        return Err("The name has characters that don't sync".into());
    }
    if cfg!(windows) && !is_windows_name(name) {
        return Err("Windows can't have a file with this name".into());
    }
    Ok(())
}

pub fn is_windows_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or_default().trim_end().to_ascii_uppercase();
    let numbered = |prefix| {
        stem.strip_prefix(prefix).is_some_and(|n: &str| matches!(n.chars().next(), Some('1'..='9')) && n.len() == 1)
    };
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL") || numbered("COM") || numbered("LPT");
    !reserved && !name.contains(['<', '>', ':', '"', '|', '?', '*']) && !name.ends_with(['.', ' '])
}

// What to do

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Action {
    /// The same on both sides, whatever the baseline says.
    Same,
    Upload,
    Download { conflict: bool },
    DeleteHere,
    DeleteThere,
    Forget,
}

/// The decision table. A side is its hash and modified time in milliseconds.
fn decide(base: Option<&str>, here: Option<(&str, i64)>, there: Option<(&str, i64)>, now_ms: i64) -> Action {
    match (here, there) {
        (None, None) => Action::Forget,
        (Some((here, _)), None) => if base == Some(here) { Action::DeleteHere } else { Action::Upload },
        (None, Some((there, _))) => {
            if base == Some(there) { Action::DeleteThere } else { Action::Download { conflict: false } }
        }
        (Some((here, _)), Some((there, _))) if here == there => Action::Same,
        (Some(_), Some((there, _))) if base == Some(there) => Action::Upload,
        (Some((here, _)), Some(_)) if base == Some(here) => Action::Download { conflict: false },
        (Some((here, at)), Some((there, remote_at))) => {
            // Last write wins. A clock in the future counts as now, and a tie goes to the greater
            // hash, so that every computer picks the same one.
            if (at.min(now_ms), here) > (remote_at.min(now_ms), there) {
                Action::Upload
            } else {
                Action::Download { conflict: true }
            }
        }
    }
}

#[derive(Debug)]
struct Transfer {
    path: String,
    kind: Kind,
}

#[derive(Debug)]
enum Kind {
    Upload { here: Entry, replaces: Option<RemoteFile> },
    /// `conflict`: the version here was never at the service, so a copy of it is kept.
    Download { there: RemoteFile, here: Option<Entry>, conflict: bool },
}

impl Transfer {
    fn size(&self) -> u64 {
        match &self.kind {
            Kind::Upload { here, .. } => here.size,
            Kind::Download { there, .. } => there.size,
        }
    }

    fn hash(&self) -> &str {
        match &self.kind {
            Kind::Upload { here, .. } => &here.hash,
            Kind::Download { there, .. } => &there.hash,
        }
    }
}

struct Plan {
    transfers: Vec<Transfer>,
    delete_here: Vec<(String, Entry)>,
    delete_there: Vec<(String, RemoteFile)>,
    /// Synced files that still exist somewhere.
    synced: usize,
    held: HashSet<String>,
    open: HashSet<String>,
    dirty: bool,
}

fn plan(pass: &Pass, files: &mut Files, here: &Side<Entry>, there: &Side<RemoteFile>, out: &mut Outcome) -> Plan {
    let now_ms = pass.now.timestamp_millis();
    let mut plan = Plan {
        transfers: Vec::new(),
        delete_here: Vec::new(),
        delete_there: Vec::new(),
        synced: 0,
        held: HashSet::new(),
        open: HashSet::new(),
        dirty: false,
    };
    let paths: BTreeSet<String> = files.keys().chain(here.files.keys()).chain(there.files.keys()).cloned().collect();
    for path in paths {
        let (local, remote) = (here.files.get(&path), there.files.get(&path));
        let unknown = here.blocked.get(&path).is_some_and(|b| b.is_file) || there.blocked.get(&path).is_some_and(|b| b.is_file);
        if local.is_none() && remote.is_none() && !unknown {
            files.remove(&path);
            plan.dirty = true;
            continue;
        }
        if files.contains_key(&path) {
            plan.synced += 1;
        }
        if let Some((at, reason)) = here.obstacle(&path).or_else(|| there.obstacle(&path)) {
            if let Some(reason) = reason {
                out.skipped.entry(at).or_insert(reason);
            }
            plan.held.extend(local.map(|file| file.hash.clone()));
            plan.held.extend(remote.map(|file| file.hash.clone()));
            plan.open.insert(path);
            continue;
        }
        let action = decide(
            files.get(&path).map(|file| file.hash.as_str()),
            local.map(|file| (file.hash.as_str(), file.mtime_ms)),
            remote.map(|file| (file.hash.as_str(), file.modified.timestamp_millis())),
            now_ms,
        );
        match (action, local.cloned(), remote.cloned()) {
            (Action::Same, Some(entry), Some(there)) => {
                let entry = Entry { id: there.id, ..entry };
                if files.get(&path) != Some(&entry) {
                    files.insert(path, entry);
                    plan.dirty = true;
                }
            }
            (Action::Upload, Some(here), replaces) => {
                plan.transfers.push(Transfer { path, kind: Kind::Upload { here, replaces } });
            }
            (Action::Download { conflict }, here, Some(there)) => {
                plan.transfers.push(Transfer { path, kind: Kind::Download { there, here, conflict } });
            }
            (Action::DeleteHere, Some(entry), _) => {
                let id = files.get(&path).map(|known| known.id.clone()).unwrap_or_default();
                plan.delete_here.push((path, Entry { id, ..entry }));
            }
            (Action::DeleteThere, _, Some(file)) => plan.delete_there.push((path, file)),
            // `decide` only names a side that has the file.
            _ => {}
        }
    }
    plan
}

impl Plan {
    /// Whether the user should agree first. A file whose content is still on the side that no longer
    /// has it was only renamed or moved, so renaming a folder doesn't ask. A side with no files left
    /// at all always does: it may have been emptied by mistake, or its disk isn't mounted.
    fn loses_many(&self, here: &Side<Entry>, there: &Side<RemoteFile>) -> bool {
        let kept_here: HashSet<&str> = here.files.values().map(|file| file.hash.as_str()).collect();
        let kept_there: HashSet<&str> = there.files.values().map(|file| file.hash.as_str()).collect();
        let lost_there = self.delete_here.iter().filter(|(_, file)| !kept_there.contains(file.hash.as_str())).count();
        let lost_here = self.delete_there.iter().filter(|(_, file)| !kept_here.contains(file.hash.as_str())).count();
        let emptied = (lost_there > 0 && there.files.is_empty()) || (lost_here > 0 && here.files.is_empty());
        emptied || too_many(lost_there, self.synced) || too_many(lost_here, self.synced)
    }

    /// Turn every deletion into bringing the file back from the side that has it.
    fn restore(&mut self, files: &mut Files) {
        for (path, here) in self.delete_here.drain(..) {
            files.remove(&path);
            self.transfers.push(Transfer { path, kind: Kind::Upload { here, replaces: None } });
        }
        for (path, there) in self.delete_there.drain(..) {
            files.remove(&path);
            self.transfers.push(Transfer { path, kind: Kind::Download { there, here: None, conflict: false } });
        }
        self.dirty = true;
    }

    /// Names that differ only in case are one file on many disks: the first keeps it.
    fn skip_clashing_names(&mut self, root: &Path, here: &Side<Entry>, out: &mut Outcome) {
        let new = self.transfers.iter().filter(|job| matches!(job.kind, Kind::Download { here: None, .. }));
        let taken = here.files.keys().chain(&here.dirs).chain(here.blocked.keys());
        let clashing = clashing_names(taken.map(String::as_str), new.map(|job| job.path.as_str()));
        if clashing.is_empty() || !ignores_case(root) {
            return;
        }
        self.skip(&clashing, "Another name here differs only in upper and lower case", out);
    }

    /// The same for a service that ignores case, where the second would replace the first.
    fn skip_clashing_uploads(&mut self, there: &Side<RemoteFile>, out: &mut Outcome) {
        let new = self.transfers.iter().filter(|job| matches!(job.kind, Kind::Upload { replaces: None, .. }));
        let taken = there.files.keys().chain(&there.dirs).chain(there.blocked.keys());
        let clashing = clashing_names(taken.map(String::as_str), new.map(|job| job.path.as_str()));
        self.skip(&clashing, "Another name in the cloud folder differs only in upper and lower case", out);
    }

    fn skip(&mut self, paths: &HashSet<String>, why: &str, out: &mut Outcome) {
        let (skipped, transfers) = std::mem::take(&mut self.transfers).into_iter().partition(|job| paths.contains(&job.path));
        self.transfers = transfers;
        for job in skipped {
            self.held.insert(job.hash().to_string());
            out.skipped.insert(job.path.clone(), why.into());
            self.open.insert(job.path);
        }
    }
}

/// The new paths that are spelled like another one except for case, in any part.
fn clashing_names<'a>(taken: impl Iterator<Item = &'a str>, new: impl Iterator<Item = &'a str>) -> HashSet<String> {
    let mut spelled: HashMap<String, &str> = taken.map(|path| (fold(path), path)).collect();
    let mut clashing = HashSet::new();
    for path in new {
        let parts = || ancestors(path).chain([path]);
        if parts().any(|part| spelled.get(&fold(part)).is_some_and(|known| *known != part)) {
            clashing.insert(path.to_string());
        } else {
            spelled.extend(parts().map(|part| (fold(part), part)));
        }
    }
    clashing
}

/// Tried out, as it depends on the disk. Yes when it can't be told.
fn ignores_case(root: &Path) -> bool {
    let probe = Temp::new(root);
    if File::create_new(&probe.0).is_err() {
        return true;
    }
    let name = probe.0.file_name().unwrap_or_default().to_string_lossy().to_uppercase();
    fs::symlink_metadata(root.join(name)).is_ok()
}

// Doing it

/// What the pass did so far, updated on its own thread only.
struct Progress<'a> {
    files: &'a mut Files,
    save: &'a mut dyn FnMut(&Files) -> SyncResult<()>,
    on_progress: &'a mut dyn FnMut(Moved),
    out: Outcome,
    /// Contents that didn't make it across. A file with one of them isn't deleted: when that was
    /// a move, it would be the last copy in sight.
    held: HashSet<String>,
    /// Paths that aren't the same on both sides yet.
    open: HashSet<String>,
    dirty: bool,
    moved: Moved,
    /// Counted by the threads that move them.
    bytes: Arc<AtomicU64>,
    saved_at: Instant,
    since_save: usize,
}

/// How one file went.
enum Step {
    Synced(Entry),
    /// It went up, but not as it was scanned: it changed meanwhile.
    UploadedOther(Entry),
    Deleted,
    /// It changed since the scan and was left alone.
    Changed,
}

impl Progress<'_> {
    fn finish(&mut self, path: &str, hash: &str, result: SyncResult<Step>) -> SyncResult<()> {
        self.moved.done += 1;
        let entry = match result {
            Ok(Step::Synced(entry)) => Some(entry),
            Ok(Step::UploadedOther(entry)) => {
                self.out.unsettled = true;
                Some(entry)
            }
            Ok(Step::Deleted) => None,
            Ok(Step::Changed) => {
                self.out.unsettled = true;
                // Its size and time may not show the change: read it again next time.
                if let Some(known) = self.files.get_mut(path) {
                    known.recorded_ms = 0;
                    self.dirty = true;
                }
                self.leave(path, hash);
                return Ok(());
            }
            Err(error) => {
                self.out.failed += 1;
                self.out.skipped.insert(path.to_string(), error.to_string());
                self.leave(path, hash);
                return Ok(());
            }
        };
        match entry {
            Some(entry) => self.files.insert(path.to_string(), entry),
            None => self.files.remove(path),
        };
        self.out.moved += 1;
        self.dirty = true;
        self.since_save += 1;
        self.tell();
        if self.since_save >= SAVE_EVERY || self.saved_at.elapsed() >= SAVE_INTERVAL {
            self.save_now()?;
        }
        Ok(())
    }

    fn leave(&mut self, path: &str, hash: &str) {
        self.held.insert(hash.to_string());
        self.open.insert(path.to_string());
        self.tell();
    }

    fn tell(&mut self) {
        self.moved.bytes = self.bytes.load(Ordering::Relaxed).min(self.moved.total_bytes);
        (self.on_progress)(self.moved);
    }

    fn save_now(&mut self) -> SyncResult<()> {
        if self.dirty {
            (self.save)(self.files)?;
            self.dirty = false;
        }
        self.saved_at = Instant::now();
        self.since_save = 0;
        Ok(())
    }
}

/// Work through `jobs` on a few threads, handing the results to `finished` on this one, or None now
/// and then while there aren't any. Stops at an error that ends the pass, once the files being worked
/// on are done.
fn pool<T: Sync, R: Send>(
    jobs: &[T],
    cancel: &AtomicBool,
    work: impl Fn(&T) -> SyncResult<R> + Sync,
    mut finished: impl FnMut(Option<(&T, SyncResult<R>)>) -> SyncResult<()>,
) -> SyncResult<()> {
    let (next, halt) = (AtomicUsize::new(0), AtomicBool::new(false));
    let mut ended = None;
    thread::scope(|scope| {
        let (sender, results) = mpsc::channel();
        for _ in 0..THREADS.min(jobs.len()) {
            let sender = sender.clone();
            let (next, halt, work) = (&next, &halt, &work);
            scope.spawn(move || {
                while !halt.load(Ordering::Relaxed) && !cancel.load(Ordering::Relaxed) {
                    let Some(job) = jobs.get(next.fetch_add(1, Ordering::Relaxed)) else { break };
                    let result = work(job);
                    if result.as_ref().is_err_and(SyncError::ends_pass) {
                        halt.store(true, Ordering::Relaxed);
                    }
                    if sender.send((job, result)).is_err() {
                        break;
                    }
                }
            });
        }
        drop(sender);
        loop {
            let result = match results.recv_timeout(TICK) {
                Ok((_, Err(error))) if error.ends_pass() => Err(error),
                Ok(result) => finished(Some(result)),
                Err(RecvTimeoutError::Timeout) => finished(None),
                Err(RecvTimeoutError::Disconnected) => break,
            };
            if let Err(error) = result {
                halt.store(true, Ordering::Relaxed);
                ended.get_or_insert(error);
            }
        }
    });
    match ended {
        Some(error) => Err(error),
        None if cancel.load(Ordering::Relaxed) => Err(SyncError::Cancelled),
        None => Ok(()),
    }
}

fn transfer(pass: &Pass, job: &Transfer, bytes: &Arc<AtomicU64>) -> SyncResult<Step> {
    let meter = Meter::new(bytes, job.size(), pass.cancel);
    let step = match &job.kind {
        Kind::Upload { here, replaces } => upload(pass, &job.path, here, replaces.as_ref(), &meter),
        Kind::Download { there, here, conflict } => download(pass, &job.path, there, here.as_ref(), *conflict, &meter),
    };
    if step.is_err() {
        // Being cut off isn't the file's fault.
        pass.check_cancel()?;
    }
    // Also when it failed: there is no more to come.
    meter.finish();
    step
}

fn upload(pass: &Pass, path: &str, here: &Entry, replaces: Option<&RemoteFile>, sent: &Meter) -> SyncResult<Step> {
    let Some(file) = existing_file(pass.root, path).filter(|file| stat(file).is_ok_and(|now| now == here.stat())) else {
        return Ok(Step::Changed);
    };
    // A time in the future would beat every later edit elsewhere.
    let modified = DateTime::from_timestamp_millis(here.mtime_ms).unwrap_or(pass.now).min(pass.now);
    let sending = Sending { hash: &here.hash, sent, unfinished: pass.unfinished };
    let uploaded = pass.provider.upload(pass.folder, path, &file, modified, replaces, &sending)?;
    if uploaded.path != path {
        // Recorded, it would read as deleted there next time.
        return Err(SyncError::File("The service stored it under another name".into()));
    }
    if uploaded.hash == here.hash {
        return Ok(Step::Synced(Entry { id: uploaded.id, ..here.clone() }));
    }
    Ok(Step::UploadedOther(Entry { hash: uploaded.hash, recorded_ms: 0, id: uploaded.id, ..here.clone() }))
}

fn download(
    pass: &Pass,
    path: &str,
    there: &RemoteFile,
    here: Option<&Entry>,
    conflict: bool,
    received: &Meter,
) -> SyncResult<Step> {
    // Missing folders are only made once the content is here, so a failure leaves nothing behind.
    let temp = Temp::new(&nearest_dir(pass.root, path)?);
    let mut file = OpenOptions::new().write(true).create_new(true).open(&temp.0).map_err(local)?;
    pass.provider.download(there, &mut Incoming::new(&mut file, received))?;
    file.flush().map_err(local)?;
    file.set_modified(SystemTime::from(there.modified.min(pass.now))).map_err(local)?;
    file.sync_all().map_err(local)?;
    drop(file);
    if pass.provider.local_hash(&temp.0).map_err(local)? != there.hash {
        return Err(SyncError::File("It changed while it was downloaded. Glade will try again.".into()));
    }
    let recorded_ms = Utc::now().timestamp_millis();
    let Stat { size, mtime_ms } = stat(&temp.0).map_err(local)?;
    let entry = Entry { hash: there.hash.clone(), size, mtime_ms, recorded_ms, id: there.id.clone() };

    let dir = make_dir(pass.root, path)?;
    let target = dir.join(file_name(path));
    match here {
        Some(seen) => {
            let _edit = hold_edits();
            if !is_still(pass.provider, &target, seen) {
                return Ok(Step::Changed);
            }
            // An older version is most likely a backup put back somewhere. The service has the one here
            // among its versions, but only one file at a time can be brought back from there.
            if conflict || there.modified.timestamp_millis() < seen.mtime_ms {
                keep_replaced(pass, path, &target, seen)?;
            }
            let permissions = fs::symlink_metadata(&target).map_err(local)?.permissions();
            fs::set_permissions(&temp.0, permissions).map_err(local)?;
            if !stat(&target).is_ok_and(|now| now == seen.stat()) {
                return Ok(Step::Changed);
            }
            watch::forget_written(&target);
            fs::rename(&temp.0, &target).map_err(local)?;
        }
        None => {
            watch::forget_written(&target);
            if !place_new(&temp.0, &target).map_err(local)? {
                return Err(SyncError::File("Something else has this name on this computer".into()));
            }
        }
    }
    // The baseline must not be on the disk before the file is.
    sync_dir(&dir);
    Ok(Step::Synced(entry))
}

/// Keep Glade's own saves out while a file is checked and then replaced or removed.
fn hold_edits() -> MutexGuard<'static, ()> {
    NOTE_EDIT_LOCK.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Whether a file is what the scan saw. Read again, as what follows can't be undone.
fn is_still(provider: &dyn SyncProvider, path: &Path, seen: &Entry) -> bool {
    let unchanged = || stat(path).is_ok_and(|now| now == seen.stat());
    unchanged() && provider.local_hash(path).is_ok_and(|hash| hash == seen.hash) && unchanged()
}

fn keep_replaced(pass: &Pass, path: &str, from: &Path, seen: &Entry) -> SyncResult<()> {
    let failed = |error: io::Error| SyncError::Local(format!("Couldn't keep a copy of the version here: {error}"));
    let copy = pass.replaced_dir.join(path);
    if let Some(dir) = copy.parent() {
        fs::create_dir_all(dir).map_err(failed)?;
    }
    fs::copy(from, &copy).map_err(failed)?;
    if pass.provider.local_hash(&copy).map_err(failed)? != seen.hash {
        return Err(failed(io::Error::other("the copy is different")));
    }
    Ok(())
}

/// Move a new file into place without ever replacing one. False when something is there.
fn place_new(from: &Path, to: &Path) -> io::Result<bool> {
    // A rename replaces what is there; making a link doesn't, and checks in the same step.
    match fs::hard_link(from, to) {
        Ok(()) => return Ok(true), // `from` goes with its guard.
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => return Ok(false),
        Err(_) => {}
    }
    // Not every disk has links. At least the threads of this pass take turns.
    static TURN: Mutex<()> = Mutex::new(());
    let _turn = TURN.lock().unwrap_or_else(PoisonError::into_inner);
    if fs::symlink_metadata(to).is_ok() {
        return Ok(false);
    }
    fs::rename(from, to).map(|()| true)
}

fn delete(
    pass: &Pass,
    state: &mut Progress,
    listed: &HashSet<&str>,
    here: &[(String, Entry)],
    there: &[(String, RemoteFile)],
) -> SyncResult<()> {
    let held = state.held.clone();
    for (path, seen) in here {
        pass.check_cancel()?;
        if held.contains(&seen.hash) {
            state.open.insert(path.clone());
            continue;
        }
        // One that is listed at another path was renamed there, and is here under that name by now.
        let known = !seen.id.is_empty() && !listed.contains(seen.id.as_str());
        let result = match known.then(|| pass.provider.is_kept(pass.folder, &seen.id)).unwrap_or(Ok(false)) {
            Ok(false) => trash_here(pass, path, seen),
            Ok(true) => Err(SyncError::File("It isn't in the synced folder any more, but wasn't deleted. Kept here.".into())),
            Err(error) if error.ends_pass() => return Err(error),
            Err(error) => Err(error),
        };
        state.finish(path, &seen.hash, result)?;
    }
    let (kept, there): (Vec<_>, Vec<_>) = there.iter().partition(|(_, file)| held.contains(&file.hash));
    state.open.extend(kept.into_iter().map(|(path, _)| path.clone()));
    pool(&there, pass.cancel, |(path, file)| trash_there(pass, path, file), |finished| match finished {
        Some(((path, file), result)) => state.finish(path, &file.hash, result),
        None => Ok(()),
    })
}

fn trash_here(pass: &Pass, path: &str, seen: &Entry) -> SyncResult<Step> {
    let Some(file) = existing_file(pass.root, path) else { return Ok(Step::Changed) };
    {
        let _edit = hold_edits();
        if !is_still(pass.provider, &file, seen) {
            return Ok(Step::Changed);
        }
        (pass.trash)(&file).map_err(|error| SyncError::Local(format!("Couldn't move it to the trash: {error}")))?;
    }
    // Folders this emptied go too. One that still has something in it can't be removed.
    for above in ancestors(path).collect::<Vec<_>>().into_iter().rev() {
        if fs::remove_dir(pass.root.join(above)).is_err() {
            break;
        }
    }
    Ok(Step::Deleted)
}

fn trash_there(pass: &Pass, path: &str, file: &RemoteFile) -> SyncResult<Step> {
    // Still missing, and not because the whole folder went away.
    let gone = match fs::symlink_metadata(pass.root.join(path)) {
        Err(error) => is_missing(&error),
        Ok(found) => !found.is_symlink() && has_other_case(pass.root, path),
    };
    if !gone || !pass.root.is_dir() {
        return Ok(Step::Changed);
    }
    pass.provider.trash(file)?;
    Ok(Step::Deleted)
}

/// Older files with the same path go once that path is the same on both sides.
fn trash_extras(pass: &Pass, state: &mut Progress, extras: Extras) -> SyncResult<()> {
    let extras: Vec<_> = extras.into_iter().filter(|(path, _)| !state.open.contains(path)).collect();
    pool(&extras, pass.cancel, |(_, file)| pass.provider.trash(file), |finished| {
        if let Some(((path, _), Err(error))) = finished {
            state.out.skipped.insert(path.clone(), format!("Couldn't remove an older duplicate: {error}"));
        }
        Ok(())
    })
}

// Paths on this computer

fn local(error: io::Error) -> SyncError {
    SyncError::Local(error.to_string())
}

/// `NotADirectory`: a folder on the way is a file now.
fn is_missing(error: &io::Error) -> bool {
    matches!(error.kind(), io::ErrorKind::NotFound | io::ErrorKind::NotADirectory)
}

/// Whether what is found at `path` is really spelled differently, on a disk that ignores case.
fn has_other_case(root: &Path, path: &str) -> bool {
    let real = |path: &Path| fs::canonicalize(path).ok();
    real(root).zip(real(&root.join(path))).is_some_and(|(root, found)| found != root.join(path))
}

fn file_name(path: &str) -> &str {
    path.rsplit('/').next().unwrap_or(path)
}

/// Walk down to the folder that holds `path`, never through a symlink. At a missing one, `missing`
/// makes it or ends the walk.
fn walk_down(root: &Path, path: &str, mut missing: impl FnMut(&Path) -> SyncResult<bool>) -> SyncResult<PathBuf> {
    let mut dir = root.to_path_buf();
    for above in ancestors(path) {
        let next = root.join(above);
        if fs::symlink_metadata(&next).is_err_and(|e| is_missing(&e)) && !missing(&next)? {
            return Ok(dir);
        }
        // Not followed, so a link to a folder isn't one.
        if !fs::symlink_metadata(&next).map_err(local)?.is_dir() {
            return Err(SyncError::File(format!("\"{above}\" isn't a folder on this computer")));
        }
        dir = next;
    }
    Ok(dir)
}

fn nearest_dir(root: &Path, path: &str) -> SyncResult<PathBuf> {
    walk_down(root, path, |_| Ok(false))
}

fn make_dir(root: &Path, path: &str) -> SyncResult<PathBuf> {
    walk_down(root, path, |dir| {
        match fs::create_dir(dir) {
            // Another file of this pass can be making it as well.
            Err(error) if error.kind() != io::ErrorKind::AlreadyExists => return Err(local(error)),
            _ => dir.parent().into_iter().for_each(sync_dir),
        }
        Ok(true)
    })
}

/// None when it is gone, or reached through a symlink by now.
fn existing_file(root: &Path, path: &str) -> Option<PathBuf> {
    let dir = walk_down(root, path, |_| Err(SyncError::Cancelled)).ok()?;
    Some(dir.join(file_name(path)))
}

/// Make a rename in `dir` last through a power cut, where the system has a way to.
pub fn sync_dir(dir: &Path) {
    if cfg!(unix) {
        let _ = File::open(dir).and_then(|dir| dir.sync_all());
    }
}

/// A hidden name for a file being written, removed when dropped.
struct Temp(PathBuf);

impl Temp {
    fn new(dir: &Path) -> Self {
        Self(dir.join(format!("{TEMP_PREFIX}{}{TEMP_SUFFIX}", uuid::Uuid::new_v4().simple())))
    }
}

impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

#[cfg(test)]
#[path = "engine_tests.rs"]
mod tests;
