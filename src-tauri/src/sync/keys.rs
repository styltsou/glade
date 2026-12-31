//! Keys people bring themselves: the app they registered with a service. They come before the ones
//! Glade was built with, so a folder set up with them keeps syncing.
//!
//! The client id is in a file and the secret in the system keyring.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use super::accounts::{load, lock, save};
use super::error::{SyncError, SyncResult};
use super::provider::ProviderKind;
use super::secrets::SecretStore;

/// Asked for when it is needed: reading the keyring can wait for the user to unlock it.
pub type Secret = Box<dyn Fn() -> SyncResult<Option<String>> + Send + Sync>;

pub struct OwnKey {
    pub id: String,
    pub secret: Secret,
}

pub struct Keys {
    file: PathBuf,
    secrets: Arc<dyn SecretStore>,
    /// Client ids as in the file, by provider id. Held while one is saved or removed.
    ids: Mutex<BTreeMap<String, String>>,
}

impl Keys {
    pub fn open(dir: &Path, secrets: Arc<dyn SecretStore>) -> SyncResult<Self> {
        let file = dir.join("keys.json");
        let ids = Mutex::new(load(&file, "your keys")?);
        Ok(Self { file, secrets, ids })
    }

    pub fn id(&self, kind: ProviderKind) -> Option<String> {
        lock(&self.ids).get(kind.id()).cloned()
    }

    pub fn get(&self, kind: ProviderKind) -> Option<OwnKey> {
        let secrets = self.secrets.clone();
        Some(OwnKey { id: self.id(kind)?, secret: Box::new(move || secrets.get(&entry(kind))) })
    }

    pub fn set(&self, kind: ProviderKind, id: &str, secret: &str) -> SyncResult<()> {
        let (id, secret) = (id.trim(), secret.trim());
        check(kind, id, secret)?;
        let mut ids = lock(&self.ids);
        let mut list = ids.clone();
        list.insert(kind.id().to_owned(), id.to_owned());
        if !needs_secret(kind) {
            save(&self.file, &list, "your keys")?;
        } else {
            let before = self.secrets.get(&entry(kind))?;
            // First, so that no id is listed without its secret.
            self.secrets.set(&entry(kind), secret)?;
            if let Err(error) = save(&self.file, &list, "your keys") {
                let _ = match before {
                    Some(before) => self.secrets.set(&entry(kind), &before),
                    None => self.secrets.delete(&entry(kind)),
                };
                return Err(error);
            }
        }
        *ids = list;
        Ok(())
    }

    pub fn remove(&self, kind: ProviderKind) -> SyncResult<()> {
        let mut ids = lock(&self.ids);
        let mut list = ids.clone();
        if list.remove(kind.id()).is_none() {
            return Ok(());
        }
        save(&self.file, &list, "your keys")?;
        *ids = list;
        if needs_secret(kind) { self.secrets.delete(&entry(kind)) } else { Ok(()) }
    }
}

/// The entry's name in the keyring. Account ids, which the other entries end in, have no spaces.
fn entry(kind: ProviderKind) -> String {
    format!("{}:client secret", kind.id())
}

fn needs_secret(kind: ProviderKind) -> bool {
    kind == ProviderKind::GoogleDrive
}

/// Catches the wrong thing being pasted. A wrong key itself only shows when signing in.
fn check(kind: ProviderKind, id: &str, secret: &str) -> SyncResult<()> {
    const GOOGLE_ID: &str = ".apps.googleusercontent.com";
    let plain = |text: &str| !text.is_empty() && text.chars().all(|c| c.is_ascii_graphic());
    let problem = match kind {
        ProviderKind::GoogleDrive if !plain(id) || !id.ends_with(GOOGLE_ID) => {
            "That isn't a client ID. It ends in .apps.googleusercontent.com."
        }
        ProviderKind::GoogleDrive if !plain(secret) || secret.ends_with(GOOGLE_ID) => {
            "Google needs the client secret too. It is shown when the client is created."
        }
        ProviderKind::Dropbox if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric()) => {
            "That isn't an app key. It has only letters and numbers."
        }
        _ => return Ok(()),
    };
    Err(SyncError::Local(problem.into()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::secrets::MemoryStore;
    use std::fs;

    const DRIVE: ProviderKind = ProviderKind::GoogleDrive;
    const ID: &str = "1-a.apps.googleusercontent.com";

    #[test]
    fn keys_are_kept_with_the_secret_only_in_the_keyring() {
        let dir = tempfile::tempdir().unwrap();
        let secrets = Arc::new(MemoryStore::default());
        let keys = Keys::open(dir.path(), secrets.clone()).unwrap();
        assert!(keys.get(DRIVE).is_none());
        keys.set(DRIVE, &format!(" {ID}\n"), " hush ").unwrap();
        keys.set(ProviderKind::Dropbox, "abc123", "").unwrap();

        let again = Keys::open(dir.path(), secrets.clone()).unwrap();
        let key = again.get(DRIVE).unwrap();
        assert_eq!((key.id.as_str(), (key.secret)()), (ID, Ok(Some("hush".into()))));
        assert_eq!(again.id(ProviderKind::Dropbox).as_deref(), Some("abc123"));
        assert!(!fs::read_to_string(dir.path().join("keys.json")).unwrap().contains("hush"));

        again.remove(DRIVE).unwrap();
        again.remove(DRIVE).unwrap();
        assert!(again.id(DRIVE).is_none() && again.id(ProviderKind::Dropbox).is_some());
        assert_eq!(secrets.get(&entry(DRIVE)), Ok(None));
    }

    #[test]
    fn what_cant_be_a_key_is_refused_and_changes_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let keys = Keys::open(dir.path(), Arc::new(MemoryStore::default())).unwrap();
        keys.set(DRIVE, ID, "hush").unwrap();
        for (id, secret) in [("", "x"), ("x", ID), (ID, ""), (ID, ID), (ID, "two words")] {
            assert!(matches!(keys.set(DRIVE, id, secret), Err(SyncError::Local(_))), "{id} {secret}");
        }
        assert!(keys.set(ProviderKind::Dropbox, "https://x", "").is_err());
        assert_eq!((keys.get(DRIVE).unwrap().secret)(), Ok(Some("hush".into())));
    }

    #[test]
    fn a_failed_save_leaves_the_old_keys() {
        let dir = tempfile::tempdir().unwrap();
        let place = dir.path().join("sync");
        let keys = Keys::open(&place, Arc::new(MemoryStore::default())).unwrap();
        keys.set(DRIVE, ID, "old").unwrap();
        fs::remove_dir_all(&place).unwrap();
        fs::write(&place, "in the way").unwrap();
        assert!(keys.set(DRIVE, &format!("2{ID}"), "new").is_err());
        let key = keys.get(DRIVE).unwrap();
        assert_eq!((key.id.as_str(), (key.secret)()), (ID, Ok(Some("old".into()))));
    }
}
