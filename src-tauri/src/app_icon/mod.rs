//! The app icon picked in Settings, ported from Kova.
//!
//! What changes depends on the platform. Linux rewrites Glade's per-user launcher icon
//! (`linux.rs`), which the Dock, the app grid and Alt+Tab show whether Glade runs or not. Windows
//! shows the window icon in Alt+Tab and on an unpinned taskbar button. macOS needs its own code
//! and does nothing yet.

mod assets;
#[cfg(target_os = "linux")]
mod linux;

use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::image::Image;
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::config;
use crate::error::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Variant {
    /// Black hash on a white tile: the default, and the icon the bundles ship with.
    #[default]
    Light,
    /// White hash on a black tile.
    Dark,
}

impl Variant {
    fn as_str(self) -> &'static str {
        match self {
            Self::Light => "light",
            Self::Dark => "dark",
        }
    }

    /// The saved choice. Kept as text in the config, so a name this version doesn't know means
    /// the default icon instead of an unreadable config.
    fn saved() -> Self {
        match config::load_config() {
            Ok(cfg) if cfg.app_icon == Self::Dark.as_str() => Self::Dark,
            _ => Self::Light,
        }
    }
}

/// Where the picked icon shows on this installation.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
#[allow(dead_code)] // each platform uses its own
pub enum Support {
    /// The launcher icon: Dock, app grid, Alt+Tab, running or not.
    Launcher,
    /// Only the running window's icon.
    Window,
    /// Nowhere the user would see it.
    None,
}

#[derive(Debug, Serialize)]
pub struct Status {
    icon: Variant,
    support: Support,
}

/// One change at a time: two quick picks must not interleave their files.
static CHANGING: Mutex<()> = Mutex::new(());

fn support() -> Support {
    #[cfg(target_os = "linux")]
    return match linux::DataDirs::from_env().and_then(|dirs| dirs.launcher()) {
        Some(_) => Support::Launcher,
        None => Support::None,
    };
    #[cfg(target_os = "windows")]
    return Support::Window;
    #[cfg(not(any(target_os = "linux", target_os = "windows")))]
    return Support::None;
}

fn status() -> Status {
    Status { icon: Variant::saved(), support: support() }
}

/// Show the saved icon at launch, off the main thread.
pub fn start(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _changing = CHANGING.lock().unwrap_or_else(|e| e.into_inner());
        for window in app.webview_windows().values() {
            dress(window);
        }
        // A dev build shares the config and launcher with the installed Glade; just starting it
        // must not change that one's icon.
        #[cfg(target_os = "linux")]
        if !cfg!(debug_assertions) {
            if let Err(e) = sync_launcher(&app, Variant::saved()) {
                eprintln!("glade: could not update the launcher icon: {e}");
            }
        }
    });
}

/// Give a new window the saved icon. The bundle's own icon is the default, so that needs nothing.
pub fn dress(window: &WebviewWindow) {
    let icon = Variant::saved();
    if icon != Variant::default() {
        set_window_icon(window, icon);
    }
}

fn set_window_icon(window: &WebviewWindow, icon: Variant) {
    let result = Image::from_bytes(assets::window_png(icon)).and_then(|image| window.set_icon(image));
    if let Err(e) = result {
        eprintln!("glade: could not set the window icon: {e}");
    }
}

#[cfg(target_os = "linux")]
fn sync_launcher(app: &AppHandle, icon: Variant) -> std::io::Result<()> {
    let Some(dirs) = linux::DataDirs::from_env() else { return Ok(()) };
    let Some(launcher) = dirs.launcher() else { return Ok(()) };
    if linux::apply(&dirs.hicolor(), icon)? {
        linux::refresh(&dirs.hicolor());
        linux::nudge_launcher(&launcher, &dirs.applications());
        linux::follow_up(app, launcher, dirs.applications());
    }
    Ok(())
}

#[tauri::command]
pub async fn app_icon_status() -> Status {
    status()
}

#[tauri::command]
pub async fn set_app_icon(app: AppHandle, icon: Variant) -> Result<Status, AppError> {
    let _changing = CHANGING.lock().unwrap_or_else(|e| e.into_inner());
    let mut cfg = config::load_config()?;
    cfg.app_icon = icon.as_str().to_string();
    config::save_config(&cfg)?;
    for window in app.webview_windows().values() {
        set_window_icon(window, icon);
    }
    #[cfg(target_os = "linux")]
    sync_launcher(&app, icon)?;
    Ok(status())
}
