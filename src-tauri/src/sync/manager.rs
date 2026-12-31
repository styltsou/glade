//! When passes run, how each folder's sync stands, and telling its windows. Every synced folder
//! that is open in a window has a thread here.

use std::collections::HashMap;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use chrono::{DateTime, Utc};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use super::accounts::Accounts;
use super::engine::{self, Counts, Deletions, Moved, Outcome, Pass};
use super::error::{SyncError, SyncResult};
use super::provider::{Account, ProviderKind};
use super::state::{self, Link};
use super::uploads::Unfinished;
use crate::config;
use crate::workspace::{Target, Workspaces};

/// After the last change, so that a pass doesn't run between two keystrokes...
const QUIET: Duration = Duration::from_secs(4);
/// ...but typing on doesn't put it off for longer than this.
const LONGEST_WAIT: Duration = Duration::from_secs(20);
const PERIOD: Duration = Duration::from_secs(2 * 60);
const FOCUS_AFTER: Duration = Duration::from_secs(30);
const PROGRESS_INTERVAL: Duration = Duration::from_millis(200);

// What the frontend is told: `Sync…` in `src/types.ts`.

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncState {
    Syncing,
    Synced,
    Paused,
    Offline,
    SignedOut,
    NeedsReview,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Skipped {
    pub path: String,
    pub reason: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Review {
    pub here: usize,
    pub there: usize,
    /// The files, or the first of very many.
    pub files_here: Vec<String>,
    pub files_there: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FolderStatus {
    pub provider: ProviderKind,
    pub remote_id: String,
    pub remote_name: String,
    pub state: SyncState,
    pub last_synced: Option<DateTime<Utc>>,
    pub progress: Option<Moved>,
    pub message: Option<String>,
    /// It can't go on as it was set up, so trying again is no help.
    pub stuck: bool,
    pub deletions: Option<Review>,
    pub skipped: Vec<Skipped>,
}

impl FolderStatus {
    /// Before its first pass, which starts as soon as the folder opens.
    fn new(base: &Path, root: &Path) -> Self {
        let status = |provider, remote_id, remote_name, last_synced| Self {
            provider,
            remote_id,
            remote_name,
            state: SyncState::Syncing,
            last_synced,
            progress: None,
            message: None,
            stuck: false,
            deletions: None,
            skipped: Vec::new(),
        };
        // Read without `load`, which repairs a damaged record: that is for the pass to report.
        match state::peek(base, root) {
            Some(link) => {
                let mut status = status(link.provider, link.remote_id, link.remote_name, link.last_synced);
                status.pause(link.paused);
                status
            }
            None => {
                let name = root.file_name().unwrap_or_default().to_string_lossy().into_owned();
                status(ProviderKind::ALL[0], String::new(), name, None)
            }
        }
    }

    /// A pass starts. `visible`: the user asked for it, or it is the first.
    fn begin(&mut self, visible: bool, answers_review: bool) {
        if answers_review {
            self.deletions = None;
        }
        if self.deletions.is_none() && (visible || answers_review) {
            self.state = SyncState::Syncing;
            self.message = None;
        }
        self.progress = None;
    }

    fn moving(&mut self, moved: Moved) {
        // A question for the user stays up while files move.
        if self.deletions.is_none() {
            self.state = SyncState::Syncing;
            self.message = None;
        }
        self.progress = Some(moved);
    }

    fn pause(&mut self, paused: bool) {
        if paused {
            // A question comes back with the next pass.
            *self = Self { state: SyncState::Paused, progress: None, message: None, stuck: false, deletions: None, ..self.clone() };
        } else if self.state == SyncState::Paused {
            self.begin(true, false);
        }
    }

    fn end(&mut self, result: Result<Outcome, Failure>, now: DateTime<Utc>) {
        self.progress = None;
        self.stuck = matches!(&result, Err(failure) if failure.stuck);
        let out = match result {
            Ok(out) => out,
            // Being offline doesn't answer the question.
            Err(failure) if failure.state == SyncState::Offline && self.deletions.is_some() => return,
            Err(failure) => {
                self.deletions = None;
                self.state = failure.state;
                self.message = Some(failure.message);
                return;
            }
        };
        let failed = out.failed > 0 && out.moved == 0;
        self.deletions = out.needs_review.map(|Counts { here, there }| Review {
            here,
            there,
            files_here: out.deletes_here,
            files_there: out.deletes_there,
        });
        self.state = match (&self.deletions, failed) {
            (Some(_), _) => SyncState::NeedsReview,
            (None, true) => SyncState::Error,
            (None, false) => SyncState::Synced,
        };
        self.message = (self.state == SyncState::Error).then(|| match out.failed {
            1 => "A file couldn't be synced".into(),
            failed => format!("{failed} files couldn't be synced"),
        });
        self.skipped = out.skipped.into_iter().map(|(path, reason)| Skipped { path, reason }).collect();
        if !failed {
            self.last_synced = Some(now);
        }
    }
}

/// Why a pass ended early, as the user sees it.
#[derive(Debug, PartialEq)]
struct Failure {
    state: SyncState,
    message: String,
    stuck: bool,
}

impl From<SyncError> for Failure {
    fn from(error: SyncError) -> Self {
        let state = match error {
            SyncError::Network(_) => SyncState::Offline,
            SyncError::SignedOut | SyncError::NotConfigured(_) | SyncError::BadKeys(_) => SyncState::SignedOut,
            _ => SyncState::Error,
        };
        let stuck = matches!(error, SyncError::RemoteFolderMissing | SyncError::RecordDamaged);
        Self { state, message: error.to_string(), stuck }
    }
}

/// Whether the folder's own account is connected; otherwise which one it needs.
fn check_account(link: &Link, connected: Option<&Account>) -> Result<(), Failure> {
    let service = link.provider.name();
    let needed = if link.account_name.is_empty() { "the account it was set up with" } else { &link.account_name };
    let message = match connected {
        Some(account) if account.id == link.account_id => return Ok(()),
        Some(account) => {
            format!("This folder syncs with {needed}, but {service} is connected as {}. Connect {needed} to go on.", account.email)
        }
        None => format!("Connect {service} as {needed} to go on syncing."),
    };
    // With another account of the service it can be set up afresh.
    Err(Failure { state: SyncState::SignedOut, message, stuck: connected.is_some() })
}

/// When the next pass is due.
#[derive(Debug, Default)]
struct Schedule {
    /// Asked for by hand, or nothing ran yet.
    asked: bool,
    paused: bool,
    /// Ends the pass that runs. Each has its own, so that one cut short can't take itself for complete.
    cancel: Arc<AtomicBool>,
    deletions: Deletions,
    /// The first and the latest change since the last pass began.
    changes: Option<(Instant, Instant)>,
    focused: bool,
    last: Option<Instant>,
    failures: u32,
    /// Passes in a row that had something change under them.
    unsettled: u32,
}

#[derive(Debug, PartialEq)]
struct Request {
    visible: bool,
    deletions: Deletions,
}

impl Schedule {
    /// None: right away.
    fn due(&self) -> Option<Instant> {
        let last = self.last.filter(|_| !self.asked)?;
        if self.failures > 0 {
            return Some(last + backoff(self.failures));
        }
        if self.focused {
            return None;
        }
        let changed = self.changes.map(|(first, latest)| (latest + QUIET).min(first + LONGEST_WAIT));
        // A file that never settles is tried less and less often.
        let again = (self.unsettled > 0).then(|| last + (QUIET * 2u32.pow(self.unsettled.min(6) - 1)).min(PERIOD));
        [Some(last + PERIOD), changed, again].into_iter().flatten().min()
    }

    fn change(&mut self, now: Instant) {
        self.changes = Some((self.changes.map_or(now, |(first, _)| first), now));
    }

    fn focus(&mut self, now: Instant) {
        self.focused |= self.last.is_some_and(|last| now.duration_since(last) > FOCUS_AFTER);
    }

    fn pause(&mut self, paused: bool) {
        self.paused = paused;
        if paused {
            self.cancel.store(true, Ordering::Relaxed);
        } else {
            self.asked = true;
        }
    }

    fn begin(&mut self) -> Request {
        let visible = self.asked || self.last.is_none();
        self.cancel = Arc::default();
        self.asked = false;
        self.focused = false;
        self.changes = None;
        Request { visible, deletions: std::mem::take(&mut self.deletions) }
    }

    fn end(&mut self, now: Instant, failed: bool, unsettled: bool) {
        self.last = Some(now);
        self.failures = if failed { self.failures + 1 } else { 0 };
        self.unsettled = if unsettled { self.unsettled + 1 } else { 0 };
    }
}

fn backoff(failures: u32) -> Duration {
    Duration::from_secs(match failures {
        0 | 1 => 30,
        2 => 60,
        3 => 120,
        _ => 300,
    })
}

/// One synced folder that is open.
struct Worker {
    root: PathBuf,
    schedule: Mutex<Schedule>,
    wake: Condvar,
    status: Mutex<Shown>,
    /// Ends the thread.
    stop: AtomicBool,
    /// The folder no longer syncs: nothing more may be saved for it.
    unlinked: AtomicBool,
    /// Shared with an earlier worker of the same folder that may still be finishing.
    turn: Arc<Mutex<()>>,
}

struct Shown {
    status: FolderStatus,
    /// What the windows were last told, and when.
    told: Option<(FolderStatus, Instant)>,
}

impl Shown {
    /// What to tell the windows now, if anything. Progress alone waits its turn.
    fn news(&mut self, now: Instant) -> Option<FolderStatus> {
        if let Some((told, at)) = &self.told {
            let only_progress = FolderStatus { progress: told.progress, ..self.status.clone() } == *told;
            let soon = now.duration_since(*at) < PROGRESS_INTERVAL && self.status.progress.is_some();
            if *told == self.status || (only_progress && soon) {
                return None;
            }
        }
        self.told = Some((self.status.clone(), now));
        Some(self.status.clone())
    }
}

fn locked<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Worker {
    fn plan(&self, change: impl FnOnce(&mut Schedule)) {
        change(&mut locked(&self.schedule));
        self.wake.notify_all();
    }

    fn stop(&self) {
        // Under the lock, so the thread can't miss it between looking and waiting.
        self.plan(|schedule| {
            self.stop.store(true, Ordering::Relaxed);
            schedule.cancel.store(true, Ordering::Relaxed);
        });
    }

    fn stopped(&self) -> bool {
        self.stop.load(Ordering::Relaxed)
    }

    /// Wait until a pass is due. None when the worker has to end. Also what ends that pass.
    fn next(&self) -> Option<(Request, Arc<AtomicBool>)> {
        let mut schedule = locked(&self.schedule);
        loop {
            if self.stopped() {
                return None;
            }
            if schedule.paused {
                schedule = self.wake.wait(schedule).unwrap_or_else(PoisonError::into_inner);
                continue;
            }
            let wait = schedule.due().map_or(Duration::ZERO, |due| due.saturating_duration_since(Instant::now()));
            if wait.is_zero() {
                return Some((schedule.begin(), schedule.cancel.clone()));
            }
            schedule = self.wake.wait_timeout(schedule, wait).unwrap_or_else(PoisonError::into_inner).0;
        }
    }

    fn show(&self, app: &AppHandle, change: impl FnOnce(&mut FolderStatus)) {
        let mut shown = locked(&self.status);
        change(&mut shown.status);
        if self.stopped() {
            return; // Its windows show something else by now, or were told already.
        }
        if let Some(status) = shown.news(Instant::now()) {
            tell_windows(app, &self.root, Some(&status));
        }
    }

    fn work(&self, app: &AppHandle) {
        self.show(app, |_| {});
        while let Some((request, cancel)) = self.next() {
            let _turn = locked(&self.turn);
            if self.stopped() {
                return;
            }
            // Under the lock of the status, so that nothing from a pass that was paused can follow the pause.
            let cancelled = || cancel.load(Ordering::Relaxed);
            let tell = |change: &dyn Fn(&mut FolderStatus)| {
                self.show(app, |status| if !cancelled() { change(status) });
            };
            let answers = request.deletions != Deletions::Ask;
            tell(&|status| status.begin(request.visible, answers));
            let moving = |moved| tell(&|status| status.moving(moved));
            let result = catch_unwind(AssertUnwindSafe(|| self.pass(app, request.deletions, &cancel, &moving)))
                .unwrap_or_else(|_| Err(SyncError::Local("Something went wrong in Glade while syncing".into()).into()));
            let unsettled = result.as_ref().is_ok_and(|out| out.unsettled);
            locked(&self.schedule).end(Instant::now(), result.is_err() && !cancelled(), unsettled);
            self.show(app, |status| if !cancelled() { status.end(result, Utc::now()) });
        }
    }

    fn pass(
        &self,
        app: &AppHandle,
        deletions: Deletions,
        cancel: &Arc<AtomicBool>,
        moving: &dyn Fn(Moved),
    ) -> Result<Outcome, Failure> {
        let base = base_dir()?;
        let (mut link, mut files) = {
            let _saving = state::lock();
            self.check_linked()?;
            state::load(&base, &self.root)?.ok_or_else(|| SyncError::Local("Glade's record of this folder's sync is gone".into()))?
        };
        let accounts = app.state::<SyncManager>().accounts()?;
        if !accounts.is_configured(link.provider) {
            return Err(SyncError::NotConfigured(link.provider.name()).into());
        }
        check_account(&link, accounts.account(link.provider).as_ref())?;
        let provider = accounts.provider(link.provider)?;

        let now = Utc::now();
        let out = engine::run(
            &Pass {
                root: &self.root,
                folder: &link.remote_id,
                provider: provider.as_ref(),
                deletions,
                replaced_dir: &state::replaced_dir(&base, &self.root, now),
                now,
                cancel,
                unfinished: &Unfinished::open(state::uploads_file(&base, &self.root), now),
                trash: &|path| trash::delete(path).map_err(|error| error.to_string()),
            },
            &mut files,
            &mut |files| self.save(&base, &link, files),
            &mut |moved| moving(moved),
        )?;
        link.last_synced = Some(Utc::now());
        self.save(&base, &link, &files)?;
        Ok(out)
    }

    fn check_linked(&self) -> SyncResult<()> {
        if self.unlinked.load(Ordering::Relaxed) { Err(SyncError::Cancelled) } else { Ok(()) }
    }

    fn save(&self, base: &Path, link: &Link, files: &engine::Files) -> SyncResult<()> {
        let _saving = state::lock();
        self.check_linked()?;
        // It can have been paused or resumed since the link was read.
        let link = Link { paused: locked(&self.schedule).paused, ..link.clone() };
        state::save(base, &link, files)
    }
}

/// Tauri-managed.
#[derive(Default)]
pub struct SyncManager {
    accounts: Mutex<Option<Arc<Accounts>>>,
    workers: Mutex<HashMap<PathBuf, Arc<Worker>>>,
    /// One pass at a time per folder, also across workers.
    turns: Mutex<HashMap<PathBuf, Arc<Mutex<()>>>>,
    sign_in: Mutex<Option<(ProviderKind, Arc<AtomicBool>)>>,
    /// Setting up a folder takes a while; twice at once would make two folders at the service.
    setting_up: Mutex<()>,
}

pub fn base_dir() -> SyncResult<PathBuf> {
    config::get_config_dir().map_err(|error| SyncError::Local(error.to_string()))
}

impl SyncManager {
    /// Opened when first needed, and again if that failed.
    pub fn accounts(&self) -> SyncResult<Arc<Accounts>> {
        let mut accounts = locked(&self.accounts);
        if let Some(accounts) = accounts.as_ref() {
            return Ok(accounts.clone());
        }
        Ok(accounts.insert(Arc::new(Accounts::open()?)).clone())
    }

    /// Held while a folder is set up.
    pub fn set_up_one(&self) -> MutexGuard<'_, ()> {
        locked(&self.setting_up)
    }

    fn worker(&self, root: &Path) -> Option<Arc<Worker>> {
        locked(&self.workers).get(root).cloned()
    }

    /// Null when the folder doesn't sync.
    pub fn status(&self, root: &Path) -> SyncResult<Option<FolderStatus>> {
        if let Some(worker) = self.worker(root) {
            return Ok(Some(locked(&worker.status).status.clone()));
        }
        let base = base_dir()?;
        Ok(state::is_linked(&base, root).then(|| FolderStatus::new(&base, root)))
    }

    /// Run a pass now. False when the folder doesn't sync.
    pub fn sync_now(&self, root: &Path) -> bool {
        let worker = self.worker(root);
        worker.iter().for_each(|worker| worker.plan(|schedule| schedule.asked = true));
        worker.is_some()
    }

    pub fn pause(&self, app: &AppHandle, root: &Path, paused: bool) -> SyncResult<()> {
        let worker = self.worker(root).ok_or_else(|| SyncError::Local("This folder doesn't sync".into()))?;
        worker.plan(|schedule| schedule.pause(paused));
        worker.show(app, |status| status.pause(paused));
        let base = base_dir()?;
        let _saving = state::lock();
        worker.check_linked()?;
        match state::load(&base, root)? {
            // As it is now: another click can have changed it meanwhile.
            Some((link, files)) => {
                let paused = locked(&worker.schedule).paused;
                state::save(&base, &Link { paused, ..link }, &files)
            }
            None => Ok(()),
        }
    }

    /// Answer `needs_review`. Without a question it does nothing.
    pub fn review(&self, root: &Path, apply: bool) {
        let Some(worker) = self.worker(root) else { return };
        let Some(Review { here, there, .. }) = locked(&worker.status).status.deletions.clone() else { return };
        let answer = if apply { Deletions::Apply(Counts { here, there }) } else { Deletions::Restore };
        worker.plan(|schedule| {
            schedule.asked = true;
            schedule.deletions = answer;
        });
    }

    /// An account was connected or disconnected.
    pub fn sync_all(&self) {
        for worker in locked(&self.workers).values() {
            worker.plan(|schedule| schedule.asked = true);
        }
    }

    /// Stop syncing a folder; `change` drops or moves its saved link, and no pass still running can save it again.
    pub fn unlink(&self, app: &AppHandle, root: &Path, change: impl FnOnce(&Path) -> SyncResult<()>) -> SyncResult<()> {
        self.end_link(root, change, || tell_windows(app, root, None))
    }

    /// `unlink` for a folder that `change` links to something else. Its windows go on to that
    /// (`follow_windows`) without hearing that it doesn't sync, which would only flash by.
    pub fn relink(&self, root: &Path, change: impl FnOnce(&Path) -> SyncResult<()>) -> SyncResult<()> {
        self.end_link(root, change, || {})
    }

    fn end_link(&self, root: &Path, change: impl FnOnce(&Path) -> SyncResult<()>, tell: impl FnOnce()) -> SyncResult<()> {
        let base = base_dir()?;
        let worker = self.worker(root);
        {
            let _saving = state::lock();
            change(&base)?;
            if let Some(worker) = &worker {
                worker.unlinked.store(true, Ordering::Relaxed);
                worker.stop();
            }
        }
        // Held so that no older status can follow what is told now.
        let _shown = worker.as_ref().map(|worker| locked(&worker.status));
        tell();
        let mut workers = locked(&self.workers);
        if worker.as_ref().is_some_and(|worker| workers.get(root).is_some_and(|current| Arc::ptr_eq(current, worker))) {
            workers.remove(root);
        }
        Ok(())
    }

    /// Claim the only sign-in there can be.
    pub fn begin_sign_in(&self, kind: ProviderKind) -> SyncResult<Arc<AtomicBool>> {
        let mut sign_in = locked(&self.sign_in);
        if sign_in.is_some() {
            return Err(SyncError::Local("A sign-in is already waiting in the browser".into()));
        }
        let cancel = Arc::new(AtomicBool::new(false));
        *sign_in = Some((kind, cancel.clone()));
        Ok(cancel)
    }

    pub fn end_sign_in(&self) {
        *locked(&self.sign_in) = None;
    }

    pub fn cancel_sign_in(&self) {
        if let Some((_, cancel)) = locked(&self.sign_in).as_ref() {
            cancel.store(true, Ordering::Relaxed);
        }
    }

    pub fn signing_in(&self) -> Option<ProviderKind> {
        locked(&self.sign_in).as_ref().map(|(kind, _)| *kind)
    }
}

/// Start syncing the folders that windows show now, and stop for those no window shows any more.
pub fn follow_windows(app: &AppHandle) {
    let Some(manager) = app.try_state::<SyncManager>() else { return };
    let mut workers = locked(&manager.workers);
    let open = app.state::<Workspaces>().folder_roots();
    workers.retain(|root, worker| {
        let keep = open.contains(root);
        if !keep {
            worker.stop();
        }
        keep
    });
    let Ok(base) = base_dir() else { return };
    for root in open {
        if workers.contains_key(&root) || !state::is_linked(&base, &root) {
            continue;
        }
        prune_once(&base);
        let worker = Arc::new(Worker {
            root: root.clone(),
            schedule: Mutex::new(Schedule {
                paused: state::peek(&base, &root).is_some_and(|link| link.paused),
                ..Schedule::default()
            }),
            wake: Condvar::new(),
            status: Mutex::new(Shown { status: FolderStatus::new(&base, &root), told: None }),
            stop: AtomicBool::new(false),
            unlinked: AtomicBool::new(false),
            turn: locked(&manager.turns).entry(root.clone()).or_default().clone(),
        });
        let (thread_app, thread_worker) = (app.clone(), worker.clone());
        let thread = thread::Builder::new().name("folder-sync".into());
        match thread.spawn(move || thread_worker.work(&thread_app)) {
            Ok(_) => {
                workers.insert(root, worker);
            }
            Err(error) => eprintln!("glade: could not start syncing {}: {error}", root.display()),
        }
    }
}

/// Old replaced versions go once per run of Glade.
fn prune_once(base: &Path) {
    static PRUNED: AtomicBool = AtomicBool::new(false);
    if !PRUNED.swap(true, Ordering::Relaxed) {
        let base = base.to_path_buf();
        thread::spawn(move || state::prune_replaced(&base, Utc::now()));
    }
}

/// Something in an open folder changed, Glade's own saves included.
pub fn changed(app: &AppHandle, root: &Path) {
    if let Some(worker) = app.try_state::<SyncManager>().and_then(|manager| manager.worker(root)) {
        worker.plan(|schedule| schedule.change(Instant::now()));
    }
}

pub fn window_focused(app: &AppHandle, label: &str) {
    let Some(Target::Folder(root)) = app.state::<Workspaces>().target(label) else { return };
    if let Some(worker) = app.try_state::<SyncManager>().and_then(|manager| manager.worker(&root)) {
        worker.plan(|schedule| schedule.focus(Instant::now()));
    }
}

/// The folder was removed from Glade. Its files stay on both sides.
pub fn forget(app: &AppHandle, root: &Path) -> SyncResult<()> {
    app.state::<SyncManager>().unlink(app, root, |base| state::remove(base, root))
}

/// The folder was found again at `new`.
pub fn relocated(app: &AppHandle, old: &Path, new: &Path) -> SyncResult<()> {
    if old != new {
        app.state::<SyncManager>().unlink(app, old, |base| state::relocate(base, old, new))?;
        follow_windows(app);
    }
    Ok(())
}

fn tell_windows(app: &AppHandle, root: &Path, status: Option<&FolderStatus>) {
    let workspaces = app.state::<Workspaces>();
    for label in app.webview_windows().into_keys() {
        if matches!(workspaces.target(&label), Some(Target::Folder(shown)) if shown == root) {
            let _ = app.emit_to(label.as_str(), "sync-folder", status);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn seconds(count: u64) -> Duration {
        Duration::from_secs(count)
    }

    /// A schedule whose last pass ended well at the returned time.
    fn settled() -> (Schedule, Instant) {
        let (mut schedule, now) = (Schedule::default(), Instant::now());
        assert_eq!(schedule.due(), None, "the first pass runs right away");
        assert!(schedule.begin().visible);
        schedule.end(now, false, false);
        assert_eq!(schedule.due(), Some(now + PERIOD));
        (schedule, now)
    }

    #[test]
    fn a_change_waits_for_quiet_but_not_forever() {
        let (mut schedule, now) = settled();
        schedule.change(now + seconds(1));
        assert_eq!(schedule.due(), Some(now + seconds(5)));
        schedule.change(now + seconds(3));
        assert_eq!(schedule.due(), Some(now + seconds(7)));
        for second in 4..40 {
            schedule.change(now + seconds(second));
        }
        assert_eq!(schedule.due(), Some(now + seconds(21)));
        // What changes during the pass needs another one.
        assert_eq!(schedule.begin(), Request { visible: false, deletions: Deletions::Ask });
        schedule.change(now + seconds(41));
        schedule.end(now + seconds(42), false, false);
        assert_eq!(schedule.due(), Some(now + seconds(45)));
        schedule.begin();
        schedule.end(now + seconds(46), false, false);
        assert_eq!(schedule.due(), Some(now + seconds(46) + PERIOD), "nothing keeps it going");
    }

    #[test]
    fn focus_only_counts_after_a_while() {
        let (mut schedule, now) = settled();
        schedule.focus(now + seconds(10));
        assert_eq!(schedule.due(), Some(now + PERIOD));
        schedule.focus(now + seconds(31));
        assert_eq!(schedule.due(), None);
        assert!(!schedule.begin().visible);
    }

    #[test]
    fn failures_back_off_except_when_asked() {
        let (mut schedule, now) = settled();
        for wait in [30, 60, 120, 300, 300] {
            schedule.begin();
            schedule.end(now, true, false);
            schedule.change(now + seconds(1));
            schedule.focus(now + seconds(31));
            assert_eq!(schedule.due(), Some(now + seconds(wait)));
        }
        schedule.asked = true;
        assert_eq!(schedule.due(), None);
        assert!(schedule.begin().visible);
        schedule.end(now, false, false);
        assert_eq!(schedule.due(), Some(now + PERIOD));
    }

    #[test]
    fn a_file_that_never_settles_is_tried_less_often() {
        let (mut schedule, now) = settled();
        for wait in [4, 8, 16, 32, 64, 120, 120, 120] {
            schedule.begin();
            schedule.end(now, false, true);
            assert_eq!(schedule.due(), Some(now + seconds(wait)));
        }
    }

    #[test]
    fn a_pause_ends_the_pass_and_the_next_one_starts_afresh() {
        let (mut schedule, now) = settled();
        schedule.begin();
        let running = schedule.cancel.clone();
        schedule.pause(true);
        assert!(running.load(Ordering::Relaxed));
        // Resumed before that pass is over: it stays cut short, and another one follows right away.
        schedule.pause(false);
        schedule.end(now, false, false);
        assert_eq!(schedule.due(), None);
        assert!(schedule.begin().visible);
        assert!(running.load(Ordering::Relaxed) && !schedule.cancel.load(Ordering::Relaxed));
    }

    #[test]
    fn nothing_runs_while_paused() {
        let worker = Arc::new(Worker {
            root: "/notes".into(),
            schedule: Mutex::new(Schedule { paused: true, asked: true, ..Schedule::default() }),
            wake: Condvar::new(),
            status: Mutex::new(Shown { status: status(), told: None }),
            stop: AtomicBool::new(false),
            unlinked: AtomicBool::new(false),
            turn: Arc::default(),
        });
        let (sender, due) = std::sync::mpsc::channel();
        let waiting = worker.clone();
        let thread = thread::spawn(move || {
            while let Some((request, _)) = waiting.next() {
                locked(&waiting.schedule).end(Instant::now(), false, false);
                sender.send(request.visible).unwrap();
            }
        });
        worker.plan(|schedule| schedule.asked = true);
        assert!(due.recv_timeout(Duration::from_millis(100)).is_err());
        worker.plan(|schedule| schedule.pause(false));
        assert_eq!(due.recv_timeout(seconds(5)), Ok(true));
        worker.plan(|schedule| schedule.pause(true));
        worker.stop();
        thread.join().unwrap();
        assert!(due.try_recv().is_err());
    }

    #[test]
    fn a_pause_shows_at_once_and_drops_what_the_pass_said() {
        let mut status = status();
        status.moving(moved(1, 3));
        status.pause(true);
        assert_eq!((status.state, status.progress), (SyncState::Paused, None));
        status.pause(false);
        assert_eq!(status.state, SyncState::Syncing);
        status.end(Ok(Outcome::default()), Utc::now());
        status.pause(false);
        assert_eq!(status.state, SyncState::Synced, "it wasn't paused");
    }

    fn status() -> FolderStatus {
        FolderStatus {
            provider: ProviderKind::GoogleDrive,
            remote_id: "f".into(),
            remote_name: "Notes".into(),
            state: SyncState::Synced,
            last_synced: None,
            progress: None,
            message: None,
            stuck: false,
            deletions: None,
            skipped: Vec::new(),
        }
    }

    fn moved(done: usize, total: usize) -> Moved {
        Moved { done, total, ..Moved::default() }
    }

    fn ended(result: Result<Outcome, SyncError>) -> FolderStatus {
        let mut status = status();
        status.end(result.map_err(Failure::from), Utc::now());
        status
    }

    #[test]
    fn errors_show_as_what_the_user_can_do() {
        for (error, state) in [
            (SyncError::Network("timeout".into()), SyncState::Offline),
            (SyncError::SignedOut, SyncState::SignedOut),
            (SyncError::NotConfigured("X"), SyncState::SignedOut),
            (SyncError::BadKeys("X"), SyncState::SignedOut),
            (SyncError::StorageFull, SyncState::Error),
            (SyncError::RemoteFolderMissing, SyncState::Error),
            (SyncError::RecordDamaged, SyncState::Error),
            (SyncError::Local("x".into()), SyncState::Error),
        ] {
            let mut status = ended(Err(error.clone()));
            assert_eq!(status.stuck, matches!(error, SyncError::RemoteFolderMissing | SyncError::RecordDamaged));
            assert_eq!((status.state, status.message.clone(), status.last_synced), (state, Some(error.to_string()), None));
            status.end(Ok(Outcome::default()), Utc::now());
            assert!(!status.stuck);
        }
    }

    #[test]
    fn skipped_files_are_an_error_only_when_nothing_moved() {
        let out = |moved, failed| Outcome { skipped: [("a:b".into(), "why".into())].into(), moved, failed, ..Default::default() };
        for (moved, failed, state) in [(0, 0, SyncState::Synced), (1, 1, SyncState::Synced), (0, 1, SyncState::Error)] {
            let status = ended(Ok(out(moved, failed)));
            assert_eq!((status.state, status.skipped.len()), (state, 1));
            assert_eq!(status.last_synced.is_some(), state == SyncState::Synced);
        }
    }

    #[test]
    fn a_question_stays_until_it_is_answered_or_gone() {
        let review = || Ok(Outcome { needs_review: Some(Counts { here: 12, there: 0 }), ..Default::default() });
        let mut status = ended(review());
        let asked = Review { here: 12, there: 0, files_here: Vec::new(), files_there: Vec::new() };
        assert_eq!((status.state, &status.deletions), (SyncState::NeedsReview, &Some(asked)));
        // Later passes, moving files or failing to, leave it up.
        status.begin(true, false);
        status.moving(moved(1, 2));
        assert_eq!(status.state, SyncState::NeedsReview);
        status.end(Err(SyncError::Network("x".into()).into()), Utc::now());
        assert_eq!(status.state, SyncState::NeedsReview);
        // Until one finds nothing to ask, or it is answered.
        let mut gone = status.clone();
        gone.end(Ok(Outcome::default()), Utc::now());
        assert_eq!((gone.state, gone.deletions), (SyncState::Synced, None));
        status.begin(true, true);
        assert_eq!((status.state, status.deletions), (SyncState::Syncing, None));
    }

    #[test]
    fn a_pass_with_nothing_to_move_does_not_show() {
        let mut status = status();
        status.begin(false, false);
        assert_eq!(status.state, SyncState::Synced);
        status.moving(moved(0, 3));
        assert_eq!((status.state, status.progress), (SyncState::Syncing, Some(moved(0, 3))));
    }

    #[test]
    fn windows_hear_about_changes_and_progress_now_and_then() {
        let now = Instant::now();
        let mut shown = Shown { status: status(), told: None };
        assert!(shown.news(now).is_some());
        assert!(shown.news(now + seconds(9)).is_none(), "nothing changed");
        shown.status.moving(moved(0, 9));
        assert!(shown.news(now).is_some(), "it started");
        shown.status.moving(moved(1, 9));
        assert!(shown.news(now + Duration::from_millis(100)).is_none());
        assert!(shown.news(now + Duration::from_millis(250)).is_some());
        shown.status.end(Ok(Outcome::default()), Utc::now());
        assert!(shown.news(now + Duration::from_millis(251)).is_some(), "it ended");
    }

    #[test]
    fn the_wrong_account_says_which_one_is_needed() {
        let link = Link {
            root: "/notes".into(),
            provider: ProviderKind::GoogleDrive,
            account_id: "1".into(),
            account_name: "me@example.com".into(),
            remote_id: "f".into(),
            remote_name: "Notes".into(),
            last_synced: None,
            paused: false,
        };
        let account = |id: &str| Account { id: id.into(), name: "N".into(), email: "other@example.com".into() };
        assert_eq!(check_account(&link, Some(&account("1"))), Ok(()));
        for connected in [None, Some(account("2"))] {
            let failure = check_account(&link, connected.as_ref()).unwrap_err();
            assert_eq!((failure.state, failure.stuck), (SyncState::SignedOut, connected.is_some()));
            assert!(failure.message.contains("me@example.com"), "{}", failure.message);
        }
    }

    #[test]
    fn a_status_is_sent_as_the_frontend_types_say() {
        let mut status = ended(Ok(Outcome { needs_review: Some(Counts { here: 1, there: 2 }), deletes_here: vec!["c".into()], ..Default::default() }));
        status.last_synced = DateTime::from_timestamp_millis(0);
        status.skipped = vec![Skipped { path: "a".into(), reason: "b".into() }];
        assert_eq!(serde_json::to_value(&status).unwrap(), serde_json::json!({
            "provider": "google_drive", "remote_id": "f", "remote_name": "Notes", "state": "needs_review",
            "last_synced": "1970-01-01T00:00:00Z", "progress": null, "message": null, "stuck": false,
            "deletions": { "here": 1, "there": 2, "files_here": ["c"], "files_there": [] }, "skipped": [{ "path": "a", "reason": "b" }],
        }));
    }
}
