//! What a storage service has to do for Glade to sync with it. Calls block; the sync runs on
//! threads of its own.

use std::io::{self, Write};
use std::path::Path;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use super::error::SyncResult;
use super::uploads::Sending;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProviderKind {
    GoogleDrive,
    Dropbox,
}

impl ProviderKind {
    pub const ALL: [Self; 2] = [Self::GoogleDrive, Self::Dropbox];

    /// As in saved files and commands.
    pub fn id(self) -> &'static str {
        match self {
            Self::GoogleDrive => "google_drive",
            Self::Dropbox => "dropbox",
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Self::GoogleDrive => "Google Drive",
            Self::Dropbox => "Dropbox",
        }
    }
}

/// A folder kept at the service, as offered when setting up another computer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RemoteFolder {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteFile {
    pub id: String,
    /// Relative to the synced folder, with `/`. Untrusted: check it before touching the disk.
    pub path: String,
    /// The same kind of hash as `local_hash`.
    pub hash: String,
    pub size: u64,
    pub modified: DateTime<Utc>,
}

/// A connected account's files. One is made per connection and shared by the threads of a pass.
pub trait SyncProvider: Send + Sync {
    /// The hash the service reports for this content, worked out here.
    fn local_hash(&self, file: &Path) -> io::Result<String>;

    /// Whether names that differ only in case are one file there. Glade then goes by the spelling on
    /// this computer, and the service keeps its own.
    fn ignores_case(&self) -> bool {
        false
    }

    /// The folders Glade already keeps there.
    fn list_folders(&self) -> SyncResult<Vec<RemoteFolder>>;

    fn create_folder(&self, name: &str) -> SyncResult<RemoteFolder>;

    /// Every file below `folder`. `RemoteFolderMissing` when it is gone or in the trash. Two files
    /// can have the same path where the service allows it. Never a partial list: an error instead,
    /// as a file left out reads as deleted.
    fn list_files(&self, folder: &str) -> SyncResult<Vec<RemoteFile>>;

    fn download(&self, file: &RemoteFile, to: &mut dyn Write) -> SyncResult<()>;

    /// Create `path` in `folder`, or write a new version of `replaces`, making the folders on the
    /// way. `modified` becomes the file's time at the service. A large one that was cut off goes on
    /// where it was.
    fn upload(
        &self,
        folder: &str,
        path: &str,
        from: &Path,
        modified: DateTime<Utc>,
        replaces: Option<&RemoteFile>,
        sending: &Sending,
    ) -> SyncResult<RemoteFile>;

    /// Whether a file `list_files` left out is still kept: a listing can lag behind, and a file can be
    /// moved to where Glade can't see. Asked before the copy on this computer is deleted. False when
    /// it is gone, in the trash, or moved to somewhere else Glade syncs.
    fn is_kept(&self, folder: &str, id: &str) -> SyncResult<bool>;

    /// Move to the service's trash. Already gone is fine.
    fn trash(&self, file: &RemoteFile) -> SyncResult<()>;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccessToken {
    pub token: String,
    /// Seconds from now.
    pub expires_in: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Tokens {
    pub access: AccessToken,
    pub refresh: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Account {
    /// The service's own id for it.
    pub id: String,
    pub name: String,
    pub email: String,
}

/// Signing in to a service in the browser: OAuth with PKCE and a loopback redirect.
pub trait AuthProvider: Send + Sync {
    /// Loopback ports to try in order; 0 lets the system pick, where the service allows any.
    fn redirect_ports(&self) -> &'static [u16];
    /// What follows the port in the redirect's address, for services that compare all of it.
    fn redirect_path(&self) -> &'static str {
        ""
    }
    fn authorize_url(&self, redirect_uri: &str, challenge: &str, state: &str) -> String;
    fn exchange(&self, code: &str, verifier: &str, redirect_uri: &str) -> SyncResult<Tokens>;
    /// `SignedOut` when the service no longer takes the refresh token.
    fn refresh(&self, refresh: &str) -> SyncResult<AccessToken>;
    fn account(&self, access: &str) -> SyncResult<Account>;
}
