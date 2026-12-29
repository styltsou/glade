//! Routing "open this path" requests (CLI, OS file association, Home, quick
//! switcher) to windows: in-app opens reuse their window, except that a file from
//! outside the folder it shows gets its own; that and external opens reuse idle Home
//! windows or create a window for the new root.

#[cfg(target_os = "linux")]
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::config;
use crate::error::AppError;
use crate::vault;
use crate::watch;
use crate::workspace::{Target, TargetInfo, Workspaces};

static NEXT_WINDOW: AtomicU32 = AtomicU32::new(1);

fn focus(app: &AppHandle, label: &str) {
    if let Some(w) = app.get_webview_window(label) {
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// In-app opens stay in the calling window, but a single file never takes the place of
/// a folder there. That and external opens only reuse Home.
fn reusable_window(ws: &Workspaces, labels: Vec<String>, prefer: Option<&str>, opening: &Target) -> Option<String> {
    let replaces_folder = |label: &str| {
        matches!(opening, Target::File(_)) && matches!(ws.target(label), Some(Target::Folder(_)))
    };
    if let Some(p) = prefer.filter(|p| !replaces_folder(p)) {
        if labels.iter().any(|l| l == p) {
            return Some(p.to_string());
        }
    }
    let mut idle: Vec<String> = labels.into_iter().filter(|l| ws.target(l).is_none()).collect();
    idle.sort();
    idle.into_iter().next()
}

fn create_window(app: &AppHandle, label: &str) -> Result<(), AppError> {
    let window = WebviewWindowBuilder::new(app, label, WebviewUrl::App("index.html".into()))
        .title("Glade")
        .visible(false) // shown by the frontend once its first screen is ready
        .inner_size(1400.0, 900.0)
        // As in tauri.conf.json. Below half of a small screen, or tiling leaves the window
        // too wide for its half, and on Wayland sometimes out of place.
        .min_inner_size(480.0, 500.0)
        .resizable(true)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .build()
        .map_err(|e| AppError::Internal(e.to_string()))?;
    crate::app_icon::dress(&window);
    Ok(())
}

/// Remember which folders are open so the next launch can restore them.
pub fn persist_session(app: &AppHandle) {
    let roots: Vec<String> = app
        .state::<Workspaces>()
        .folder_roots()
        .iter()
        .map(|p| p.to_string_lossy().to_string())
        .collect();
    if let Ok(mut cfg) = config::load_config() {
        cfg.session_roots = roots;
        let _ = config::save_config(&cfg);
    }
}

/// Open a folder or markdown file, following the one-window-per-root rule.
pub fn open_path(app: &AppHandle, path: &Path, prefer: Option<&str>) -> Result<(), AppError> {
    let canon = fs::canonicalize(path)
        .map_err(|_| AppError::NotFound(path.display().to_string()))?;
    let ws = app.state::<Workspaces>();
    let canon_str = canon.to_string_lossy().to_string();

    let target = if canon.is_dir() {
        if let Some(label) = ws.window_with_root(&canon) {
            focus(app, &label);
            return Ok(());
        }
        Target::Folder(canon.clone())
    } else {
        if !vault::is_document(&canon) {
            return Err(AppError::InvalidPath(format!("Not a supported document: {}", path.display())));
        }
        let mut cfg = config::load_config()?;
        config::push_recent(&mut cfg.recent_files, &canon_str);
        config::save_config(&cfg)?;

        if let Some(label) = ws.window_with_file(&canon) {
            focus(app, &label);
            return Ok(());
        }
        if let Some(label) = ws.window_containing(&canon) {
            let _ = app.emit_to(label.as_str(), "show-file", canon_str);
            focus(app, &label);
            return Ok(());
        }
        Target::File(canon.clone())
    };

    if let Target::Folder(_) = target {
        let mut cfg = config::load_config()?;
        config::push_recent(&mut cfg.recent_folders, &canon_str);
        config::save_config(&cfg)?;
    }

    let labels = app.webview_windows().keys().cloned().collect();
    let label = match reusable_window(&ws, labels, prefer, &target) {
        Some(label) => {
            ws.set_target(&label, target.clone());
            let _ = app.emit_to(label.as_str(), "workspace-changed", target.info());
            watch::restart(app, &label);
            label
        }
        None => {
            let label = format!("w-{}", NEXT_WINDOW.fetch_add(1, Ordering::SeqCst));
            // Set before the window loads so its frontend finds the target.
            ws.set_target(&label, target);
            create_window(app, &label)?;
            watch::restart(app, &label);
            label
        }
    };
    focus(app, &label);
    persist_session(app);
    Ok(())
}

/// The folder Glade was started from. An AppImage starts its program in a folder of its own.
pub fn started_in() -> PathBuf {
    let var = |name| std::env::var_os(name).map(PathBuf::from);
    start_folder(std::env::current_dir().unwrap_or_default(), var("APPDIR"), var("OWD"))
}

/// `OWD` only counts inside `APPDIR`: a terminal that is an AppImage hands both to what runs in it.
fn start_folder(cwd: PathBuf, appdir: Option<PathBuf>, owd: Option<PathBuf>) -> PathBuf {
    let in_appimage = appdir.and_then(|dir| fs::canonicalize(dir).ok()).is_some_and(|dir| cwd.starts_with(dir));
    match owd {
        Some(owd) if in_appimage && owd.is_absolute() && owd.is_dir() => owd,
        _ => cwd,
    }
}

/// `args` with the relative paths in them made absolute, or None when there are none.
#[cfg(target_os = "linux")]
fn absolute_args(args: &[OsString], dir: &Path) -> Option<Vec<OsString>> {
    let is_relative = |arg: &OsString| !arg.as_encoded_bytes().starts_with(b"-") && Path::new(arg).is_relative();
    args.iter().any(is_relative).then(|| {
        args.iter().map(|arg| if is_relative(arg) { dir.join(arg).into_os_string() } else { arg.clone() }).collect()
    })
}

/// In an AppImage, start over with absolute paths when relative ones were given. The single-instance
/// plugin sends a running Glade the arguments and current folder of this process as they are, and
/// that folder is inside the AppImage. It isn't changed, as the bundled libraries may rely on it.
#[cfg(target_os = "linux")]
pub fn resolve_appimage_args() {
    use std::os::unix::process::CommandExt;

    let dir = started_in();
    if std::env::current_dir().is_ok_and(|cwd| cwd == dir) {
        return;
    }
    let mut args = std::env::args_os();
    let name = args.next().unwrap_or_else(|| "glade".into());
    let Some(args) = absolute_args(&args.collect::<Vec<_>>(), &dir) else { return };
    let error = match std::env::current_exe() {
        // Only returns when it fails.
        Ok(exe) => std::process::Command::new(exe).arg0(name).args(args).exec(),
        Err(error) => error,
    };
    eprintln!("glade: relative paths may not open: {error}");
}

/// Open every path argument (relative ones resolved against `cwd`). Returns
/// how many were opened.
pub fn handle_args(app: &AppHandle, args: &[String], cwd: &Path) -> usize {
    let mut opened = 0;
    for arg in args.iter().filter(|a| !a.starts_with('-')) {
        let p = Path::new(arg);
        let full = if p.is_absolute() { p.to_path_buf() } else { cwd.join(p) };
        match open_path(app, &full, None) {
            Ok(()) => opened += 1,
            Err(e) => eprintln!("glade: cannot open {}: {}", arg, e),
        }
    }
    opened
}

/// On launch: open the paths given on the command line, otherwise restore the
/// previous session, otherwise leave the first window on Home.
pub fn startup(app: &AppHandle) {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let cwd = std::env::current_dir().unwrap_or_default();
    if handle_args(app, &args, &cwd) > 0 {
        return;
    }
    if let Ok(cfg) = config::load_config() {
        for root in cfg.session_roots.iter().filter(|r| Path::new(r).is_dir()) {
            let _ = open_path(app, Path::new(root), None);
        }
    }
}

/// A note's file was renamed from `window`: recents follow, and so does the
/// window itself when that file is what it shows.
pub fn file_renamed(window: &tauri::Window, from: &Path, to: &Path) {
    let (old, new) = (from.to_string_lossy().to_string(), to.to_string_lossy().to_string());
    if let Ok(mut cfg) = config::load_config() {
        if cfg.recent_files.contains(&old) {
            cfg.recent_files.retain(|p| *p != new);
            for p in cfg.recent_files.iter_mut().filter(|p| **p == old) {
                *p = new.clone();
            }
            if let Err(e) = config::save_config(&cfg) {
                eprintln!("glade: could not update recent files: {e}");
            }
        }
    }
    let workspaces = window.state::<Workspaces>();
    if workspaces.target(window.label()) == Some(Target::File(from.to_path_buf())) {
        workspaces.set_target(window.label(), Target::File(to.to_path_buf()));
        watch::restart(window.app_handle(), window.label());
    }
}

#[tauri::command]
pub async fn open_path_cmd(app: AppHandle, window: tauri::Window, path: String) -> Result<(), AppError> {
    open_path(&app, Path::new(&path), Some(window.label()))
}

/// What this window shows (None = Home).
#[tauri::command]
pub async fn get_window_target(window: tauri::Window) -> Result<Option<TargetInfo>, AppError> {
    Ok(window.state::<Workspaces>().target(window.label()).map(|t| t.info()))
}

/// Return this window to Home.
#[tauri::command]
pub async fn close_target(app: AppHandle, window: tauri::Window) -> Result<(), AppError> {
    window.state::<Workspaces>().clear(window.label());
    watch::stop(&app, window.label());
    vault::invalidate_vault_cache();
    persist_session(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn in_app_open_reuses_the_current_folder_window() {
        let ws = Workspaces::default();
        ws.set_target("main", Target::Folder("/notes".into()));
        let labels = vec!["home".into(), "main".into()];
        assert_eq!(reusable_window(&ws, labels, Some("main"), &Target::Folder("/other".into())).as_deref(), Some("main"));
    }

    #[test]
    fn in_app_open_reuses_a_loose_file_window() {
        let ws = Workspaces::default();
        ws.set_target("main", Target::File("/notes/a.md".into()));
        assert_eq!(reusable_window(&ws, vec!["main".into()], Some("main"), &Target::File("/other/b.md".into())).as_deref(), Some("main"));
    }

    #[test]
    fn a_file_from_elsewhere_leaves_the_open_folder_alone() {
        let ws = Workspaces::default();
        ws.set_target("main", Target::Folder("/notes".into()));
        let file = Target::File("/other/b.md".into());
        assert_eq!(reusable_window(&ws, vec!["main".into()], Some("main"), &file), None);
        // A window on Home is free to show it.
        assert_eq!(reusable_window(&ws, vec!["main".into(), "home".into()], Some("main"), &file).as_deref(), Some("home"));
        assert_eq!(reusable_window(&ws, vec!["main".into(), "home".into()], Some("home"), &file).as_deref(), Some("home"));
    }

    #[test]
    fn external_open_does_not_replace_an_open_folder() {
        let ws = Workspaces::default();
        ws.set_target("main", Target::Folder("/notes".into()));
        assert_eq!(reusable_window(&ws, vec!["main".into()], None, &Target::Folder("/other".into())), None);
    }

    #[test]
    fn external_open_reuses_home() {
        let ws = Workspaces::default();
        ws.set_target("main", Target::Folder("/notes".into()));
        let labels = vec!["main".into(), "home".into()];
        assert_eq!(reusable_window(&ws, labels, None, &Target::Folder("/other".into())).as_deref(), Some("home"));
    }

    #[test]
    fn an_appimage_is_started_from_owd() {
        let dir = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap();
        let (app, usr, notes) = (root.join("mount"), root.join("mount/usr"), root.join("notes"));
        fs::create_dir_all(&usr).unwrap();
        fs::create_dir_all(&notes).unwrap();
        let start = |cwd: &Path, app: Option<&Path>, owd: Option<&Path>| {
            start_folder(cwd.into(), app.map(Into::into), owd.map(Into::into))
        };

        assert_eq!(start(&usr, Some(&app), Some(&notes)), notes);
        // Both variables come from another AppImage, such as the terminal.
        assert_eq!(start(&notes, Some(&app), Some(&root)), notes);
        assert_eq!(start(&notes, None, None), notes);
        assert_eq!(start(&usr, Some(Path::new("")), Some(&notes)), usr);
        assert_eq!(start(&usr, Some(&app), None), usr);
        assert_eq!(start(&usr, Some(&app), Some(&root.join("gone"))), usr);
        assert_eq!(start(&usr, Some(&app), Some(Path::new("."))), usr);
    }

    #[cfg(unix)]
    #[test]
    fn an_appimage_mounted_through_a_symlink_is_recognized() {
        let dir = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap();
        fs::create_dir_all(root.join("tmp/mount/usr")).unwrap();
        std::os::unix::fs::symlink(root.join("tmp"), root.join("link")).unwrap();
        let start = start_folder(root.join("tmp/mount/usr"), Some(root.join("link/mount")), Some(root.clone()));
        assert_eq!(start, root);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn relative_path_arguments_become_absolute() {
        let args = |list: &[&str]| list.iter().map(OsString::from).collect::<Vec<_>>();
        let resolve = |list: &[&str]| absolute_args(&args(list), Path::new("/home/me"));
        assert_eq!(
            resolve(&["notes/", "a b.md", "../c.md", "/x/d.md", "--flag"]),
            Some(args(&["/home/me/notes/", "/home/me/a b.md", "/home/me/../c.md", "/x/d.md", "--flag"]))
        );
        // Nothing left to resolve, so starting over happens once.
        assert_eq!(resolve(&["/home/me/notes/", "--flag"]), None);
        assert_eq!(resolve(&[]), None);
    }
}
