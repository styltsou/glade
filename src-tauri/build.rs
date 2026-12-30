fn main() {
    sync_keys();
    tauri_build::build()
}

/// Passes the folder sync keys in `keys/sync.env` on to `option_env!`; the environment wins.
/// Cargo watches the folder, not the file: a missing file would count as changed on every build.
fn sync_keys() {
    println!("cargo:rerun-if-changed=keys");
    let file = std::fs::read_to_string("keys/sync.env").unwrap_or_default();
    for name in ["GLADE_GOOGLE_CLIENT_ID", "GLADE_GOOGLE_CLIENT_SECRET", "GLADE_DROPBOX_APP_KEY"] {
        println!("cargo:rerun-if-env-changed={name}");
        if std::env::var(name).is_ok_and(|value| !value.trim().is_empty()) {
            continue;
        }
        let value = file.lines().find_map(|line| line.trim().strip_prefix(name)?.trim_start().strip_prefix('='));
        if let Some(value) = value.map(|value| value.trim().trim_matches('"')).filter(|value| !value.is_empty()) {
            println!("cargo:rustc-env={name}={value}");
        }
    }
}
