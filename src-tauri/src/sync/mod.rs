//! Keeping folders the same on several computers through the user's own cloud storage.
//! See `docs/specs/folder-sync.md`.

pub mod accounts;
pub mod commands;
pub mod dropbox;
pub mod engine;
pub mod error;
pub mod google_drive;
pub mod http;
pub mod keys;
pub mod manager;
pub mod oauth;
pub mod provider;
pub mod secrets;
pub mod state;
pub mod uploads;
