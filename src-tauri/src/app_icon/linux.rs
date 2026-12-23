//! Linux: the launcher icon.
//!
//! GNOME Shell and the Ubuntu Dock show a running app with the icon its `.desktop` file names
//! (`Icon=glade`), looked up in the icon theme; on Wayland the window icon is never shown. So the
//! icon changes by rewriting the per-user `glade` icon files in `<XDG_DATA_HOME>/icons/hicolor`,
//! which come before the system's. GNOME only notices once the icon cache is rebuilt, and the
//! Dock keeps what it drew until the Shell reloads the launcher, which touching the `.desktop`
//! file does. All of this was worked out by hand for Kova.

use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime};

use tauri::{AppHandle, Manager};

use super::{assets, Variant};

/// The names Glade is installed under: the install scripts, and Tauri's `.deb`.
const DESKTOP_NAMES: [&str; 2] = ["glade.desktop", "Glade.desktop"];

/// The XDG data folders: the user's own, then the system's.
pub struct DataDirs {
    home: PathBuf,
    system: Vec<PathBuf>,
}

impl DataDirs {
    pub fn from_env() -> Option<Self> {
        let home = std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .filter(|path| path.is_absolute())
            .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/share")))?;
        let system = std::env::var("XDG_DATA_DIRS")
            .ok()
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| "/usr/local/share:/usr/share".into())
            .split(':')
            .map(PathBuf::from)
            .filter(|path| path.is_absolute())
            .collect();
        Some(Self { home, system })
    }

    pub fn hicolor(&self) -> PathBuf {
        self.home.join("icons/hicolor")
    }

    pub fn applications(&self) -> PathBuf {
        self.home.join("applications")
    }

    /// The installed `.desktop` file that names the icon `glade`, the user's own first. Without
    /// one, nothing written here would show (an AppImage run on its own, for example).
    pub fn launcher(&self) -> Option<PathBuf> {
        std::iter::once(&self.home)
            .chain(&self.system)
            .flat_map(|dir| DESKTOP_NAMES.map(|name| dir.join("applications").join(name)))
            .find(|file| fs::read_to_string(file).is_ok_and(|text| names_our_icon(&text)))
    }
}

/// Whether the `[Desktop Entry]` group says `Icon=glade`.
fn names_our_icon(text: &str) -> bool {
    text.lines()
        .map(str::trim)
        .skip_while(|line| *line != "[Desktop Entry]")
        .skip(1)
        .take_while(|line| !line.starts_with('['))
        .any(|line| line.strip_prefix("Icon=").is_some_and(|value| value.trim() == "glade"))
}

/// Make the per-user icon files show `icon`; returns whether any file changed.
///
/// For the default icon only files already there are rewritten: with none, the package's own icon
/// shows, and that is the default. This also replaces the art of an older Glade after an update.
pub fn apply(hicolor: &Path, icon: Variant) -> io::Result<bool> {
    let mut changed = false;
    for (relative, bytes) in assets::files(icon) {
        let path = hicolor.join(relative);
        let current = fs::read(&path).ok();
        if current.as_deref() == Some(*bytes) || (icon == Variant::default() && current.is_none()) {
            continue;
        }
        write_atomic(&path, bytes)?;
        changed = true;
    }
    Ok(changed)
}

/// Write beside `path`, then rename over it, so the shell never reads half an icon.
fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let temporary = path.with_extension("new");
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let mut file = fs::File::create(&temporary)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    fs::rename(&temporary, path)
}

/// Tell the icon theme it changed, as the install scripts do.
pub fn refresh(hicolor: &Path) {
    touch(hicolor);
    let done = Command::new("gtk-update-icon-cache")
        .args(["-f", "-t"])
        .arg(hicolor)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|status| status.success());
    if !done {
        eprintln!("glade: icon cache not rebuilt; the new icon may only show after signing in again");
    }
}

fn touch(path: &Path) -> bool {
    fs::File::options()
        .write(true)
        .open(path)
        .or_else(|_| fs::File::open(path))
        .and_then(|file| file.set_modified(SystemTime::now()))
        .is_ok()
}

/// Make the Shell reload the launcher by updating its file's time. A package's file is not the
/// user's to change, so then the user's applications folder gets the new time instead.
pub fn nudge_launcher(launcher: &Path, applications: &Path) {
    if !touch(launcher) {
        touch(applications);
    }
}

/// Get the new icon into the Dock without the user doing anything. The Shell applies a reloaded
/// launcher just before its next repaint, so Glade redraws its windows to cause one. It also
/// re-reads the icon folders only every 5 seconds or so, hence the second nudge after that.
pub fn follow_up(app: &AppHandle, launcher: PathBuf, applications: PathBuf) {
    const STEPS: [(u64, bool); 6] =
        [(150, false), (500, false), (1500, false), (5500, true), (5700, false), (6200, false)];
    let app = app.clone();
    std::thread::spawn(move || {
        use gtk::prelude::WidgetExt;
        let start = Instant::now();
        for (at, nudge) in STEPS {
            std::thread::sleep((start + Duration::from_millis(at)).saturating_duration_since(Instant::now()));
            if nudge {
                nudge_launcher(&launcher, &applications);
            }
            for window in app.webview_windows().values() {
                let _ = window.with_webview(|webview| {
                    let widget = webview.inner();
                    match widget.toplevel() {
                        Some(toplevel) => toplevel.queue_draw(),
                        None => widget.queue_draw(),
                    }
                });
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn icon_at(hicolor: &Path, relative: &str) -> Option<Vec<u8>> {
        fs::read(hicolor.join(relative)).ok()
    }

    #[test]
    fn dark_writes_every_file_and_light_puts_them_back() {
        let dir = tempfile::tempdir().unwrap();
        assert!(apply(dir.path(), Variant::Dark).unwrap());
        assert!(!apply(dir.path(), Variant::Dark).unwrap(), "nothing left to change");
        for (path, bytes) in assets::files(Variant::Dark) {
            assert_eq!(icon_at(dir.path(), path).as_deref(), Some(*bytes));
        }
        assert!(apply(dir.path(), Variant::Light).unwrap());
        for (path, bytes) in assets::files(Variant::Light) {
            assert_eq!(icon_at(dir.path(), path).as_deref(), Some(*bytes));
        }
    }

    #[test]
    fn light_replaces_old_art_but_creates_nothing() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!apply(dir.path(), Variant::Light).unwrap());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);

        let old = dir.path().join("32x32/apps/glade.png");
        fs::create_dir_all(old.parent().unwrap()).unwrap();
        fs::write(&old, b"old icon").unwrap();
        assert!(apply(dir.path(), Variant::Light).unwrap());
        assert_ne!(fs::read(&old).unwrap(), b"old icon");
        assert!(icon_at(dir.path(), "128x128/apps/glade.png").is_none());
    }

    #[test]
    fn finds_only_launchers_that_use_our_icon() {
        let dir = tempfile::tempdir().unwrap();
        let (home, system) = (dir.path().join("home"), dir.path().join("system"));
        for data in [&home, &system] {
            fs::create_dir_all(data.join("applications")).unwrap();
        }
        let dirs = DataDirs { home: home.clone(), system: vec![system.clone()] };
        assert_eq!(dirs.launcher(), None);

        let packaged = system.join("applications/Glade.desktop");
        fs::write(&packaged, "[Desktop Entry]\nName=Glade\nIcon=glade\n").unwrap();
        fs::write(home.join("applications/glade.desktop"), "[Desktop Entry]\nIcon=renamed\n[Other]\nIcon=glade\n").unwrap();
        assert_eq!(dirs.launcher(), Some(packaged));
    }
}
