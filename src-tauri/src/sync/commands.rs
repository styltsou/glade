//! What the frontend can ask of folder sync. The work blocks, so it runs off the async threads.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Window};
use tauri_plugin_opener::OpenerExt;

use super::accounts::SIGN_IN_TIMEOUT;
use super::engine::{self, check_name, is_windows_name, Preview};
use super::error::{SyncError, SyncResult};
use super::manager::{base_dir, follow_windows, FolderStatus, SyncManager};
use super::provider::{Account, ProviderKind, RemoteFolder, SyncProvider};
use super::state::{self, Link};
use crate::error::AppError;
use crate::workspace::{Target, Workspaces};

#[derive(Serialize)]
pub struct ProviderInfo {
    id: ProviderKind,
    name: &'static str,
    configured: bool,
    /// The client id of the user's own key, when that is what is used.
    own_key: Option<String>,
    account: Option<Account>,
    connecting: bool,
}

#[derive(Serialize)]
pub struct Overview {
    providers: Vec<ProviderInfo>,
    folder: Option<FolderStatus>,
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> SyncResult<T> + Send + 'static) -> Result<T, AppError> {
    let result = tauri::async_runtime::spawn_blocking(work).await;
    Ok(result.map_err(|error| AppError::Internal(error.to_string()))??)
}

/// The folder the window shows. A loose file's folder doesn't count.
fn folder_of(window: &Window) -> SyncResult<PathBuf> {
    match window.state::<Workspaces>().target(window.label()) {
        Some(Target::Folder(root)) => Ok(root),
        _ => Err(SyncError::Local("Open a folder in this window first".into())),
    }
}

#[tauri::command]
pub async fn sync_overview(window: Window) -> Result<Overview, AppError> {
    blocking(move || {
        let manager = window.state::<SyncManager>();
        // Without the accounts the rest is still worth showing.
        let accounts = manager.accounts().ok();
        let connecting = manager.signing_in();
        let providers = ProviderKind::ALL.map(|kind| ProviderInfo {
            id: kind,
            name: kind.name(),
            configured: accounts.as_ref().is_some_and(|accounts| accounts.is_configured(kind)),
            own_key: accounts.as_ref().and_then(|accounts| accounts.own_key(kind)),
            account: accounts.as_ref().and_then(|accounts| accounts.account(kind)),
            connecting: connecting == Some(kind),
        });
        let folder = folder_of(&window).ok().map(|root| manager.status(&root)).transpose()?.flatten();
        Ok(Overview { providers: providers.into(), folder })
    })
    .await
}

fn accounts_changed(app: &AppHandle) {
    let _ = app.emit("sync-accounts", ());
}

#[tauri::command]
pub async fn sync_connect(app: AppHandle, window: Window, provider: ProviderKind) -> Result<(), AppError> {
    /// Ends the sign-in however it goes.
    struct SignIn(AppHandle);
    impl Drop for SignIn {
        fn drop(&mut self) {
            self.0.state::<SyncManager>().end_sign_in();
            accounts_changed(&self.0);
        }
    }

    blocking(move || {
        let manager = app.state::<SyncManager>();
        let accounts = manager.accounts()?;
        let cancel = manager.begin_sign_in(provider)?;
        let _sign_in = SignIn(app.clone());
        accounts_changed(&app);
        let open = |url: &str| {
            let opened = app.opener().open_url(url, None::<&str>);
            opened.map_err(|_| SyncError::Local("Couldn't open the browser".into()))
        };
        accounts.connect(provider, &open, &cancel, SIGN_IN_TIMEOUT)?;
        manager.sync_all();
        let _ = window.unminimize();
        let _ = window.set_focus();
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn sync_cancel_connect(app: AppHandle) -> Result<(), AppError> {
    app.state::<SyncManager>().cancel_sign_in();
    Ok(())
}

#[tauri::command]
pub async fn sync_disconnect(app: AppHandle, provider: ProviderKind) -> Result<(), AppError> {
    blocking(move || {
        let manager = app.state::<SyncManager>();
        let result = manager.accounts()?.disconnect(provider);
        manager.sync_all();
        accounts_changed(&app);
        result
    })
    .await
}

/// Sign in to a service with the user's own keys. The secret goes to the keyring and never back.
#[tauri::command]
pub async fn sync_set_keys(
    app: AppHandle,
    provider: ProviderKind,
    client_id: String,
    secret: String,
) -> Result<(), AppError> {
    change_key(app, provider, Some((client_id, secret))).await
}

#[tauri::command]
pub async fn sync_remove_keys(app: AppHandle, provider: ProviderKind) -> Result<(), AppError> {
    change_key(app, provider, None).await
}

async fn change_key(app: AppHandle, kind: ProviderKind, key: Option<(String, String)>) -> Result<(), AppError> {
    blocking(move || {
        let manager = app.state::<SyncManager>();
        let accounts = manager.accounts()?;
        if manager.signing_in() == Some(kind) {
            return Err(SyncError::Local("Finish or cancel the sign-in in the browser first".into()));
        }
        accounts.set_key(kind, key.as_ref().map(|(id, secret)| (id.as_str(), secret.as_str())))?;
        manager.sync_all();
        accounts_changed(&app);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn sync_remote_folders(app: AppHandle, provider: ProviderKind) -> Result<Vec<RemoteFolder>, AppError> {
    blocking(move || app.state::<SyncManager>().accounts()?.provider(provider)?.list_folders()).await
}

/// What `sync_enable` with this folder would do first, or `sync_fill` of the one at `path`. Changes nothing.
#[tauri::command]
pub async fn sync_preview(
    window: Window,
    provider: ProviderKind,
    remote_id: String,
    path: Option<String>,
) -> Result<Preview, AppError> {
    blocking(move || {
        let root = match path {
            Some(path) => existing_folder(&path)?,
            None => folder_of(&window)?,
        };
        let app = window.app_handle();
        // Before reading it all: some folders are far too large, and refused anyway.
        check_root(&base_dir()?, app.path().home_dir().ok().as_deref(), &root)?;
        let (_, service) = connected(&app.state::<SyncManager>(), provider)?;
        engine::preview(&root, &remote_id, service.as_ref())
    })
    .await
}

/// Null `remote_id` makes a new folder there, named as the local one. A folder that synced with another
/// service moves over, under the name it had there: its files there stay.
#[tauri::command]
pub async fn sync_enable(window: Window, provider: ProviderKind, remote_id: Option<String>) -> Result<(), AppError> {
    blocking(move || {
        let root = folder_of(&window)?;
        let app = window.app_handle();
        let manager = app.state::<SyncManager>();
        let _one = manager.set_up_one();
        let base = base_dir()?;
        check_root(&base, app.path().home_dir().ok().as_deref(), &root)?;
        let linked = state::is_linked(&base, &root);
        // Also from a record that can't be read.
        let before = linked.then(|| state::peek(&base, &root)).flatten();
        let moves = linked && before.as_ref().is_none_or(|link| link.provider != provider);
        if linked && !moves {
            return Err(SyncError::Local("This folder already syncs".into()));
        }
        if let Some(id) = &remote_id {
            check_not_linked(&base, provider, id)?;
        }
        let (account, service) = connected(&manager, provider)?;
        let remote = match remote_id {
            Some(id) => find_folder(service.as_ref(), &id)?,
            None => service.create_folder(&new_name(&root, before.as_ref()))?,
        };
        let link = new_link(&root, provider, account, remote);
        if moves {
            manager.relink(&root, |base| state::start(base, &link))?;
        } else {
            let _saving = state::lock();
            state::start(&base, &link)?;
        }
        follow_windows(app);
        Ok(())
    })
    .await
}

/// Forget how the folder syncs, to set it up another way.
#[tauri::command]
pub async fn sync_disable(window: Window) -> Result<(), AppError> {
    blocking(move || {
        let root = folder_of(&window)?;
        super::manager::forget(window.app_handle(), &root)
    })
    .await
}

#[tauri::command]
pub async fn sync_now(window: Window) -> Result<(), AppError> {
    let root = folder_of(&window)?;
    if window.state::<SyncManager>().sync_now(&root) {
        Ok(())
    } else {
        Err(SyncError::Local("This folder doesn't sync".into()).into())
    }
}

/// Stop for now, also in the middle of a file and across restarts, or go on.
#[tauri::command]
pub async fn sync_pause(window: Window, paused: bool) -> Result<(), AppError> {
    blocking(move || window.state::<SyncManager>().pause(window.app_handle(), &folder_of(&window)?, paused)).await
}

#[tauri::command]
pub async fn sync_review(window: Window, apply: bool) -> Result<(), AppError> {
    window.state::<SyncManager>().review(&folder_of(&window)?, apply);
    Ok(())
}

/// Make a local folder for one kept at the service. Opening it fills it.
#[tauri::command]
pub async fn sync_download(
    app: AppHandle,
    provider: ProviderKind,
    remote_id: String,
    name: String,
    parent: String,
) -> Result<String, AppError> {
    blocking(move || {
        let manager = app.state::<SyncManager>();
        let _one = manager.set_up_one();
        let base = base_dir()?;
        check_not_linked(&base, provider, &remote_id)?;
        let parent = fs::canonicalize(&parent).ok().filter(|parent| parent.is_dir());
        let parent = parent.ok_or_else(|| SyncError::Local("The place to put it in is missing".into()))?;
        let (account, service) = connected(&manager, provider)?;
        let remote = find_folder(service.as_ref(), &remote_id)?;

        let (root, made) = free_folder(&base, &parent, &plain_name(&name))?;
        let linked = check_root(&base, app.path().home_dir().ok().as_deref(), &root)
            .and_then(|()| {
                let _saving = state::lock();
                state::start(&base, &new_link(&root, provider, account, remote))
            });
        if let Err(error) = linked {
            if made {
                let _ = fs::remove_dir(&root);
            }
            return Err(error);
        }
        Ok(root.to_string_lossy().into_owned())
    })
    .await
}

/// Sync a folder that is already here with one kept at the service: nothing in it is deleted. What that mixes is
/// for `sync_preview` to say before.
#[tauri::command]
pub async fn sync_fill(app: AppHandle, provider: ProviderKind, remote_id: String, path: String) -> Result<String, AppError> {
    blocking(move || {
        let manager = app.state::<SyncManager>();
        let _one = manager.set_up_one();
        let base = base_dir()?;
        let root = existing_folder(&path)?;
        check_fill(&base, app.path().home_dir().ok().as_deref(), &root, provider, &remote_id)?;
        let (account, service) = connected(&manager, provider)?;
        let remote = find_folder(service.as_ref(), &remote_id)?;
        {
            let _saving = state::lock();
            state::start(&base, &new_link(&root, provider, account, remote))?;
        }
        follow_windows(&app);
        Ok(root.to_string_lossy().into_owned())
    })
    .await
}

fn existing_folder(path: &str) -> SyncResult<PathBuf> {
    let folder = fs::canonicalize(path).ok().filter(|folder| folder.is_dir());
    folder.ok_or_else(|| SyncError::Local("That folder is no longer there".into()))
}

/// Whether the folder here can start to sync with the one there: neither may sync already.
fn check_fill(base: &Path, home: Option<&Path>, root: &Path, provider: ProviderKind, remote_id: &str) -> SyncResult<()> {
    if state::is_linked(base, root) {
        return Err(SyncError::Local("This folder already syncs. Turn that off first, or choose another.".into()));
    }
    check_not_linked(base, provider, remote_id)?;
    check_root(base, home, root)
}

fn connected(manager: &SyncManager, kind: ProviderKind) -> SyncResult<(Account, std::sync::Arc<dyn SyncProvider>)> {
    let accounts = manager.accounts()?;
    let account = accounts.account(kind).ok_or_else(|| SyncError::Local(format!("Connect {} first", kind.name())))?;
    Ok((account, accounts.provider(kind)?))
}

fn find_folder(service: &dyn SyncProvider, id: &str) -> SyncResult<RemoteFolder> {
    service.list_folders()?.into_iter().find(|folder| folder.id == id).ok_or(SyncError::RemoteFolderMissing)
}

/// What a new folder there is called. One that moves from another service keeps its name from there, so the
/// other computers that sync with it find it when they move.
fn new_name(root: &Path, before: Option<&Link>) -> String {
    let kept = before.map(|link| link.remote_name.as_str()).filter(|name| !name.is_empty() && !name.contains(['/', '\\']));
    kept.map_or_else(|| root.file_name().unwrap_or_default().to_string_lossy().into_owned(), str::to_string)
}

fn new_link(root: &Path, provider: ProviderKind, account: Account, remote: RemoteFolder) -> Link {
    Link {
        root: root.to_path_buf(),
        provider,
        account_id: account.id,
        account_name: if account.email.is_empty() { account.name } else { account.email },
        remote_id: remote.id,
        remote_name: remote.name,
        last_synced: None,
        paused: false,
    }
}

/// Refuse folders that would sync far more than notes, Glade's own files, or the same file twice.
fn check_root(base: &Path, home: Option<&Path>, root: &Path) -> SyncResult<()> {
    let refuse = |why: String| Err(SyncError::Local(why));
    let real = |path: &Path| fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let base_real = real(base);
    if root.parent().is_none() || home.is_some_and(|home| real(home).starts_with(root)) {
        return refuse("Your whole home folder or disk can't sync. Choose a folder inside it.".into());
    }
    if base_real.starts_with(root) || root.starts_with(&base_real) {
        return refuse("This folder holds Glade's own settings, so it can't sync".into());
    }
    if let Some(other) = state::overlapping(base, root, None) {
        let place = if root.starts_with(&other) { "is inside" } else { "contains" };
        return refuse(format!("This folder {place} \"{}\", which already syncs", other.display()));
    }
    Ok(())
}

/// Two folders here syncing with the same one there would only copy each other.
fn check_not_linked(base: &Path, provider: ProviderKind, remote_id: &str) -> SyncResult<()> {
    match state::linked_to(base, provider, remote_id) {
        Some(other) => Err(SyncError::Local(format!("It already syncs with \"{}\" on this computer", other.display()))),
        None => Ok(()),
    }
}

/// One plain folder name out of whatever the service calls it.
fn plain_name(name: &str) -> String {
    let plain: String = name
        .chars()
        .map(|c| if c.is_control() || "/\\<>:\"|?*".contains(c) { ' ' } else { c })
        .collect();
    let short: String = plain.trim_start_matches(['.', ' ']).chars().take(60).collect();
    let short = short.trim_end_matches(['.', ' ']);
    if check_name(short).is_ok() && is_windows_name(short) { short.to_string() } else { "Notes".into() }
}

/// `parent/name`, or with a number when that is taken: a new folder, or an empty one that doesn't
/// sync yet. Also says whether it was made here.
fn free_folder(base: &Path, parent: &Path, name: &str) -> SyncResult<(PathBuf, bool)> {
    for number in 1..100 {
        let folder = parent.join(if number == 1 { name.to_string() } else { format!("{name} {number}") });
        match fs::create_dir(&folder) {
            Ok(()) => return Ok((folder, true)),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(SyncError::Local(format!("Couldn't make the folder: {error}"))),
        }
        let is_dir = fs::symlink_metadata(&folder).is_ok_and(|meta| meta.is_dir());
        let is_empty = is_dir && fs::read_dir(&folder).is_ok_and(|mut entries| entries.next().is_none());
        if is_empty && !state::is_linked(base, &folder) {
            return Ok((folder, false));
        }
    }
    Err(SyncError::Local(format!("There are too many folders named \"{name}\" there")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_from_a_service_become_one_plain_folder_name() {
        for (name, plain) in [
            ("Notes", "Notes"),
            ("Ünï 日本", "Ünï 日本"),
            ("../../etc", "etc"),
            ("a/b\\c", "a b c"),
            ("..", "Notes"),
            (".hidden", "hidden"),
            ("", "Notes"),
            ("CON", "Notes"),
            ("trailing. ", "trailing"),
            ("a\0b\n", "a b"),
        ] {
            assert_eq!(plain_name(name), plain, "{name:?}");
        }
        assert_eq!(plain_name(&"x".repeat(500)).len(), 60);
    }

    #[test]
    fn a_download_never_lands_in_a_folder_with_files() {
        let (base, dir) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let parent = dir.path();
        assert_eq!(free_folder(base.path(), parent, "Notes").unwrap(), (parent.join("Notes"), true));
        // Empty: used as it is.
        assert_eq!(free_folder(base.path(), parent, "Notes").unwrap(), (parent.join("Notes"), false));
        fs::write(parent.join("Notes/a.md"), "x").unwrap();
        fs::write(parent.join("Notes 2"), "a file").unwrap();
        assert_eq!(free_folder(base.path(), parent, "Notes").unwrap(), (parent.join("Notes 3"), true));
    }

    #[test]
    fn some_folders_cannot_sync() {
        let (base, dir) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let home = fs::canonicalize(dir.path()).unwrap();
        let notes = home.join("notes");
        fs::create_dir_all(notes.join("sub")).unwrap();
        let check = |root: &Path| check_root(base.path(), Some(&home), root);
        assert!(check(&notes).is_ok());
        assert!(check(&home).is_err());
        assert!(check(home.parent().unwrap()).is_err());
        assert!(check(Path::new("/")).is_err());
        assert!(check(&fs::canonicalize(base.path()).unwrap()).is_err());

        let account = Account { id: "1".into(), name: "Me".into(), email: String::new() };
        let remote = RemoteFolder { id: "f".into(), name: "Notes".into() };
        state::start(base.path(), &new_link(&notes, ProviderKind::GoogleDrive, account, remote)).unwrap();
        assert!(check(&notes.join("sub")).is_err());
        assert!(check(&notes).is_ok(), "the folder itself is told apart by its link");
        let error = check_not_linked(base.path(), ProviderKind::GoogleDrive, "f").unwrap_err();
        assert!(error.to_string().contains(&*notes.to_string_lossy()));
        assert!(check_not_linked(base.path(), ProviderKind::GoogleDrive, "g").is_ok());
        // A folder that is here can be filled unless it syncs, the one there does, or it can't sync at all.
        let empty = home.join("empty");
        fs::create_dir(&empty).unwrap();
        let fill = |root: &Path, id: &str| check_fill(base.path(), Some(&home), root, ProviderKind::GoogleDrive, id);
        assert!(fill(&empty, "g").is_ok());
        assert!(fill(&empty, "f").is_err());
        assert!(fill(&notes, "g").is_err());
        assert!(fill(&notes.join("sub"), "g").is_err());
        assert!(fill(&home, "g").is_err());
        assert_eq!(existing_folder(&empty.to_string_lossy()).unwrap(), empty);
        assert!(existing_folder(&home.join("gone").to_string_lossy()).is_err());
        let link = state::peek(base.path(), &notes).unwrap();
        assert_eq!(link.account_name, "Me");
        // A new folder is named as the local one, or as it was at the service it moves from.
        assert_eq!(new_name(&home.join("Food"), None), "Food");
        assert_eq!(new_name(&home.join("Food"), Some(&link)), "Notes");
        assert_eq!(new_name(&home.join("Food"), Some(&Link { remote_name: "a/b".into(), ..link })), "Food");
    }
}
