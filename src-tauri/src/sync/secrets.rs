//! Where refresh tokens are kept: the system keyring, never a file.

use super::error::{SyncError, SyncResult};

/// Secrets by key (`google_drive:<account id>`).
pub trait SecretStore: Send + Sync {
    fn get(&self, key: &str) -> SyncResult<Option<String>>;
    fn set(&self, key: &str, secret: &str) -> SyncResult<()>;
    /// Deleting a missing secret is fine.
    fn delete(&self, key: &str) -> SyncResult<()>;
}

/// Secret Service (GNOME Keyring, KWallet) on Linux, Keychain on macOS, Credential Manager on
/// Windows. A call can wait for the user to unlock it.
pub struct KeyringStore {
    service: &'static str,
}

impl KeyringStore {
    pub fn new() -> Self {
        Self { service: "Glade" }
    }

    fn entry(&self, key: &str) -> SyncResult<keyring::Entry> {
        keyring::Entry::new(self.service, key).map_err(keyring_error)
    }
}

/// Short words only: the library's own messages can carry the entry's name.
fn keyring_error(error: keyring::Error) -> SyncError {
    let detail = match error {
        keyring::Error::NoDefaultStore | keyring::Error::NoStorageAccess(_) => "it isn't running or is locked",
        keyring::Error::PlatformFailure(_) => "it refused the request",
        _ => "keyring error",
    };
    SyncError::Keyring(detail.into())
}

impl SecretStore for KeyringStore {
    fn get(&self, key: &str) -> SyncResult<Option<String>> {
        match self.entry(key)?.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(keyring_error(error)),
        }
    }

    fn set(&self, key: &str, secret: &str) -> SyncResult<()> {
        self.entry(key)?.set_password(secret).map_err(keyring_error)
    }

    fn delete(&self, key: &str) -> SyncResult<()> {
        match self.entry(key)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(keyring_error(error)),
        }
    }
}

#[cfg(test)]
pub use memory::MemoryStore;

#[cfg(test)]
mod memory {
    use super::*;
    use std::collections::HashMap;
    use std::sync::Mutex;

    #[derive(Default)]
    pub struct MemoryStore {
        secrets: Mutex<HashMap<String, String>>,
    }

    impl SecretStore for MemoryStore {
        fn get(&self, key: &str) -> SyncResult<Option<String>> {
            Ok(self.secrets.lock().unwrap().get(key).cloned())
        }

        fn set(&self, key: &str, secret: &str) -> SyncResult<()> {
            self.secrets.lock().unwrap().insert(key.to_owned(), secret.to_owned());
            Ok(())
        }

        fn delete(&self, key: &str) -> SyncResult<()> {
            self.secrets.lock().unwrap().remove(key);
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Uses the real system keyring: `cargo test sync::secrets -- --ignored`.
    #[test]
    #[ignore = "needs a desktop session with a keyring"]
    fn system_keyring_round_trip() {
        let store = KeyringStore { service: "Glade test" };
        let key = "sync-test:round-trip";
        store.delete(key).unwrap();
        assert_eq!(store.get(key).unwrap(), None);
        store.set(key, "secret-1").unwrap();
        assert_eq!(store.get(key).unwrap().as_deref(), Some("secret-1"));
        store.set(key, "secret-2").unwrap();
        assert_eq!(store.get(key).unwrap().as_deref(), Some("secret-2"));
        store.delete(key).unwrap();
        assert_eq!(store.get(key).unwrap(), None);
        store.delete(key).unwrap();
    }
}
