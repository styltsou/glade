//! What can go wrong while syncing. Messages are written for the user: never a token, a code or a
//! full URL.

use thiserror::Error;

pub type SyncResult<T> = Result<T, SyncError>;

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum SyncError {
    /// Also a pass that was paused or stopped, which nobody is told about.
    #[error("Sign-in was cancelled")]
    Cancelled,
    #[error("Sign-in took too long. Try again.")]
    TimedOut,
    #[error("Access wasn't allowed")]
    Denied,
    #[error("{0} needs keys first. Add them in Settings → Sync.")]
    NotConfigured(&'static str),
    /// The app Glade signs in as is unknown there, or its secret is wrong.
    #[error("{0} doesn't accept the keys. Check them in Settings → Sync.")]
    BadKeys(&'static str),
    #[error("The sign-in reply didn't match. Try again.")]
    InvalidCallback,
    #[error("The system keyring isn't available ({0})")]
    Keyring(String),
    /// Offline, a timeout, a rate limit or a server problem: worth trying again later.
    #[error("Couldn't reach the service ({0})")]
    Network(String),
    /// The saved sign-in no longer works.
    #[error("The sign-in has expired. Connect again.")]
    SignedOut,
    #[error("Your cloud storage is full")]
    StorageFull,
    /// The synced folder is gone at the service. Never a reason to delete local files.
    #[error("The synced folder is no longer in your cloud storage")]
    RemoteFolderMissing,
    /// Not even the link can be read from what Glade saved.
    #[error("Glade's record of this folder's sync is damaged. Set it up again.")]
    RecordDamaged,
    /// One file is gone or can't be written there; the others can go on.
    #[error("{0}")]
    File(String),
    #[error("The service answered unexpectedly ({0})")]
    Provider(String),
    #[error("{0}")]
    Local(String),
}

impl SyncError {
    /// Whether trying the remaining files is pointless.
    pub fn ends_pass(&self) -> bool {
        !matches!(self, Self::File(_) | Self::Provider(_) | Self::Local(_))
    }
}

impl From<SyncError> for crate::error::AppError {
    fn from(error: SyncError) -> Self {
        Self::Sync(error.to_string())
    }
}
