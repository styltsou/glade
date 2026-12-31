//! Dropbox: sign-in, and files through the Dropbox API v2.
//!
//! Glade is an "app folder" app: it sees `Apps/Glade` and nothing else, but everything in it,
//! whoever put it there. Synced folders are the folders directly in it.
//!
//! Dropbox ignores case in names and can't change only the case of one, so the engine is told to
//! (`ignores_case`).

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use chrono::{DateTime, Utc};
use reqwest::blocking::{Client, RequestBuilder};
use reqwest::header::CONTENT_TYPE;
use reqwest::Url;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use super::accounts::{lock, Service, TokenSource};
use super::engine::fold;
use super::error::{SyncError, SyncResult};
use super::http::{from_byte, hex, interrupted, read_json, setting, unreadable, Failure, Http, Pause, UPLOAD_TIMEOUT};
use super::keys::OwnKey;
use super::provider::{
    AccessToken, Account, AuthProvider, RemoteFile, RemoteFolder, SyncProvider, Tokens,
};
use super::uploads::{Meter, Sending};

const NAME: &str = "Dropbox";
/// Also ticked under Permissions in the Dropbox App Console.
const SCOPES: &str = "account_info.read files.metadata.read files.content.read files.content.write";

/// Dropbox compares the whole address, so each of these is registered in the App Console:
/// `http://127.0.0.1:47821/dropbox` and so on.
const REDIRECT_PORTS: [u16; 3] = [47821, 47822, 47823];
const REDIRECT_PATH: &str = "/dropbox";

/// The content hash is made of the hashes of blocks this large.
const BLOCK: usize = 4 * 1024 * 1024;
/// Larger files go up in chunks of this size, a multiple of `BLOCK`.
const CHUNK: u64 = 8 * 1024 * 1024;

/// With the user's own app, else this build's. `None` when there is neither.
pub fn service(own: Option<OwnKey>) -> Option<Service> {
    let built = || setting("GLADE_DROPBOX_APP_KEY", option_env!("GLADE_DROPBOX_APP_KEY"));
    let key = own.map(|own| own.id).or_else(built)?;
    let dropbox = Arc::new(Dropbox::new(key, Hosts::dropbox(), Box::new(thread::sleep)));
    let auth = Arc::new(DropboxAuth(dropbox.clone()));
    Some(Service { auth, files: Box::new(move |tokens| Arc::new(DropboxFiles::new(dropbox.clone(), tokens))) })
}

struct Hosts {
    authorize: String,
    api: String,
    /// For requests that carry a file.
    content: String,
    /// Tests talk to a local server without TLS.
    local: bool,
}

impl Hosts {
    fn dropbox() -> Self {
        Self {
            authorize: "https://www.dropbox.com/oauth2/authorize".into(),
            api: "https://api.dropboxapi.com".into(),
            content: "https://content.dropboxapi.com".into(),
            local: false,
        }
    }
}

/// The app at Dropbox and the connection to it, shared by the sign-in and the files.
struct Dropbox {
    key: String,
    hosts: Hosts,
    http: Http,
}

impl Dropbox {
    fn new(key: String, hosts: Hosts, pause: Pause) -> Self {
        let http = Http::new(NAME, hosts.local, refusal, pause);
        Self { key, hosts, http }
    }

    /// The app has no secret: a desktop app proves itself with PKCE.
    fn token_request(&self, form: &[(&str, &str)]) -> Result<TokenReply, Failure> {
        let mut form = form.to_vec();
        form.push(("client_id", &self.key));
        read_json(self.http.send(|client| client.post(format!("{}/oauth2/token", self.hosts.api)).form(&form))?)
    }
}

/// What an answer other than success means. Dropbox answers 409 for everything about a file; a
/// missing one becomes 404 here, so that 409 is left for something being in the way.
fn refusal(status: u16, retry_after: Option<u64>, body: &str) -> Failure {
    let reply: Value = serde_json::from_str(body).unwrap_or_default();
    // `path/not_found/..`, or the token endpoint's plain `invalid_grant`.
    let summary = reply["error_summary"].as_str().or_else(|| reply["error"].as_str()).unwrap_or_default();
    let has = |word: &str| summary.split(['/', '.']).any(|part| part == word);
    let slow_down = || SyncError::Network("Dropbox asked Glade to slow down".into());
    let (status, error) = match status {
        _ if has("invalid_grant") => (status, SyncError::SignedOut),
        _ if has("invalid_client") => (status, SyncError::BadKeys(NAME)),
        // The app isn't set up as docs/folder-sync-setup.md says.
        401 if has("missing_scope") => (status, SyncError::Provider("the Dropbox app lacks a permission".into())),
        401 => (status, SyncError::SignedOut),
        409 if has("too_many_write_operations") => (429, slow_down()),
        409 if summary.contains("insufficient_space") => (status, SyncError::StorageFull),
        // Closed: an upload that is done.
        409 if has("not_found") || has("closed") => (404, SyncError::File("It is no longer in Dropbox".into())),
        409 if has("conflict") => {
            (409, SyncError::File("It changed in Dropbox meanwhile. Glade looks again at the next sync.".into()))
        }
        409 if has("disallowed_name") || has("malformed_path") => {
            (400, SyncError::File("Dropbox doesn't allow this name".into()))
        }
        409 if has("content_hash_mismatch") => (0, SyncError::Network("the upload was damaged on the way".into())),
        409 if has("reset") => (0, SyncError::Network("the folder changed while it was listed".into())),
        409 => (400, SyncError::File(format!("Dropbox didn't allow it ({})", plain(summary)))),
        408 | 429 => (status, slow_down()),
        500..=599 => (status, SyncError::Network("Dropbox is having problems".into())),
        _ if plain(summary).is_empty() => (status, SyncError::Provider(format!("HTTP {status}"))),
        _ => (status, SyncError::Provider(plain(summary))),
    };
    let wait = retry_after.or_else(|| reply["error"]["retry_after"].as_u64()).unwrap_or(0);
    let again = matches!(error, SyncError::Network(_)).then(|| Duration::from_secs(wait));
    Failure { status, again, arrived: reply["error"]["correct_offset"].as_u64(), error }
}

/// The start of an error's name, as it is shown to the user: plain words only.
fn plain(summary: &str) -> String {
    let words = summary.split(['/', '.']).filter(|word| !word.is_empty());
    let words = words.take_while(|word| word.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'));
    words.take(3).collect::<Vec<_>>().join("/").chars().take(80).collect()
}

// Sign-in

struct DropboxAuth(Arc<Dropbox>);

#[derive(Deserialize)]
struct TokenReply {
    access_token: String,
    expires_in: u64,
    refresh_token: Option<String>,
}

impl AuthProvider for DropboxAuth {
    fn redirect_ports(&self) -> &'static [u16] {
        &REDIRECT_PORTS
    }

    fn redirect_path(&self) -> &'static str {
        REDIRECT_PATH
    }

    fn authorize_url(&self, redirect_uri: &str, challenge: &str, state: &str) -> String {
        let query = [
            ("client_id", self.0.key.as_str()),
            ("redirect_uri", redirect_uri),
            ("response_type", "code"),
            ("scope", SCOPES),
            ("code_challenge", challenge),
            ("code_challenge_method", "S256"),
            ("state", state),
            // A refresh token, so the user signs in once and not every four hours.
            ("token_access_type", "offline"),
        ];
        Url::parse_with_params(&self.0.hosts.authorize, query).expect("constant URL").into()
    }

    /// Tried once: a code works only once, so a lost answer can't be asked for again.
    fn exchange(&self, code: &str, verifier: &str, redirect_uri: &str) -> SyncResult<Tokens> {
        let reply = self.0.token_request(&[
            ("grant_type", "authorization_code"),
            ("code", code),
            ("code_verifier", verifier),
            ("redirect_uri", redirect_uri),
        ]);
        let reply = match reply.map_err(SyncError::from) {
            // An expired or used code: the sign-in has to start over.
            Err(SyncError::SignedOut) => return Err(SyncError::InvalidCallback),
            reply => reply?,
        };
        let refresh = reply.refresh_token.ok_or_else(|| SyncError::Provider("no lasting sign-in".into()))?;
        Ok(Tokens { access: AccessToken { token: reply.access_token, expires_in: reply.expires_in }, refresh })
    }

    fn refresh(&self, refresh: &str) -> SyncResult<AccessToken> {
        let form = [("grant_type", "refresh_token"), ("refresh_token", refresh)];
        let reply = self.0.http.retrying(|_| self.0.token_request(&form))?;
        Ok(AccessToken { token: reply.access_token, expires_in: reply.expires_in })
    }

    fn account(&self, access: &str) -> SyncResult<Account> {
        #[derive(Deserialize)]
        struct Reply {
            account_id: String,
            name: Name,
            #[serde(default)]
            email: String,
        }
        #[derive(Deserialize)]
        struct Name {
            #[serde(default)]
            display_name: String,
        }
        let url = format!("{}/2/users/get_current_account", self.0.hosts.api);
        let reply: Reply = self.0.http.retrying(|_| {
            // An endpoint without arguments still wants JSON.
            read_json(self.0.http.send(|client| client.post(&url).json(&Value::Null).bearer_auth(access))?)
        })?;
        Ok(Account { id: reply.account_id, name: reply.name.display_name, email: reply.email })
    }
}

// Files

pub struct DropboxFiles {
    dropbox: Arc<Dropbox>,
    tokens: Arc<dyn TokenSource>,
    /// Where each synced folder is, by its id, as of the last listing.
    roots: Mutex<HashMap<String, String>>,
    /// The version last seen of each file, by its id. Sent along with a change, so that Dropbox
    /// refuses it when the file is another by then.
    revs: Mutex<HashMap<String, String>>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(default)]
struct Meta {
    /// `file`, `folder` or `deleted`. Missing where only a file can be meant.
    #[serde(rename = ".tag")]
    tag: String,
    id: String,
    name: String,
    /// From the top of the app folder, starting with `/`. None when it is nowhere to be seen.
    path_lower: Option<String>,
    path_display: Option<String>,
    client_modified: Option<DateTime<Utc>>,
    rev: String,
    size: Option<u64>,
    content_hash: Option<String>,
}

impl Meta {
    fn file(&self, path: String) -> SyncResult<RemoteFile> {
        let read = || {
            Some(RemoteFile {
                id: Some(&self.id).filter(|id| !id.is_empty())?.clone(),
                path,
                hash: self.content_hash.clone()?,
                size: self.size?,
                modified: self.client_modified?,
            })
        };
        read().ok_or_else(|| SyncError::Provider("a file without its details".into()))
    }
}

#[derive(Deserialize)]
struct Page {
    entries: Vec<Meta>,
    cursor: String,
    has_more: bool,
}

impl DropboxFiles {
    fn new(dropbox: Arc<Dropbox>, tokens: Arc<dyn TokenSource>) -> Self {
        Self { dropbox, tokens, roots: Mutex::default(), revs: Mutex::default() }
    }

    /// A request about files, safe to repeat.
    fn call<T: DeserializeOwned>(&self, route: &str, argument: &Value) -> Result<T, Failure> {
        let url = format!("{}/2/files/{route}", self.dropbox.hosts.api);
        let http = &self.dropbox.http;
        http.retrying(|retry| {
            read_json(http.attempt(self.tokens.as_ref(), retry, |client| client.post(&url).json(argument))?)
        })
    }

    /// A request that carries a file, or asks for one: its argument is in a header.
    fn content_request(&self, client: &Client, route: &str, argument: &Value) -> RequestBuilder {
        client
            .post(format!("{}/2/files/{route}", self.dropbox.hosts.content))
            .header("Dropbox-API-Arg", header_json(argument))
            .header(CONTENT_TYPE, "application/octet-stream")
    }

    /// `content` is what the file has from `from` on.
    fn send(&self, route: &str, argument: &Value, content: &[u8], from: u64, sent: &Meter) -> Result<Value, Failure> {
        let http = &self.dropbox.http;
        http.retrying(|retry| {
            let body = retry.body(content, from, sent)?;
            let response = http.attempt(self.tokens.as_ref(), retry, |client| {
                self.content_request(client, route, argument).timeout(UPLOAD_TIMEOUT).body(body)
            })?;
            read_json(response)
        })
    }

    fn meta(&self, id: &str) -> Result<Meta, Failure> {
        self.call("get_metadata", &json!({ "path": id }))
    }

    /// Every page of a listing, in order: a later entry can change an earlier one.
    fn pages(&self, argument: &Value, mut each: impl FnMut(Meta)) -> Result<(), Failure> {
        let mut page: Page = self.call("list_folder", argument)?;
        loop {
            page.entries.drain(..).for_each(&mut each);
            if !page.has_more {
                return Ok(());
            }
            page = self.call("list_folder/continue", &json!({ "cursor": page.cursor }))?;
        }
    }

    /// Where the synced folder is now, in lower case.
    fn find_root(&self, folder: &str) -> SyncResult<String> {
        let root = match self.meta(folder) {
            Ok(Meta { tag, path_lower: Some(path), .. }) if tag == "folder" => path,
            Ok(_) => return Err(SyncError::RemoteFolderMissing),
            Err(failure) if failure.status == 404 => return Err(SyncError::RemoteFolderMissing),
            Err(failure) => return Err(failure.into()),
        };
        lock(&self.roots).insert(folder.to_owned(), root.clone());
        Ok(root)
    }

    fn root(&self, folder: &str) -> SyncResult<String> {
        let known = lock(&self.roots).get(folder).cloned();
        known.map_or_else(|| self.find_root(folder), Ok)
    }

    fn remember(&self, meta: &Meta) {
        lock(&self.revs).insert(meta.id.clone(), meta.rev.clone());
    }

    fn send_content(&self, commit: &Value, from: &Path, sending: &Sending) -> Result<Meta, Failure> {
        let size = fs::metadata(from).map_err(unreadable)?.len();
        if size > CHUNK {
            return self.send_chunks(commit, from, sending);
        }
        let content = fs::read(from).map_err(unreadable)?;
        let mut argument = commit.clone();
        argument["content_hash"] = json!(content_hash(&content));
        into_meta(self.send("upload", &argument, &content, 0, sending.sent)?)
    }

    /// In chunks read from the disk one by one, so a large file isn't held in memory and a failed
    /// chunk doesn't start it over.
    fn send_chunks(&self, commit: &Value, from: &Path, sending: &Sending) -> Result<Meta, Failure> {
        let mut file = File::open(from).map_err(unreadable)?;
        let key = json!([commit["path"], sending.hash]).to_string();
        let mut left: Option<Left> = sending.unfinished.get(&key);
        for _ in 0..3 {
            let resumed = left.is_some();
            let keep = |left: &Left| sending.unfinished.keep(&key, json!(left));
            let sent = self.send_session(commit, &mut file, left.take(), keep, sending.sent);
            // Kept for the next pass when this one can't go on.
            if !sent.as_ref().is_err_and(|failure| failure.error.ends_pass()) {
                sending.unfinished.forget(&key);
            }
            match sent {
                // Dropbox dropped the session, or lost count. One from before can fail in any way.
                Err(failure) if failure.status == 404 || (resumed && !failure.error.ends_pass()) => {}
                other => return other,
            }
        }
        Err(interrupted("the upload was interrupted"))
    }

    /// `keep` is told how far it is after every chunk.
    fn send_session(
        &self,
        commit: &Value,
        file: &mut File,
        left: Option<Left>,
        keep: impl Fn(&Left),
        sent: &Meter,
    ) -> Result<Meta, Failure> {
        file.seek(SeekFrom::Start(0)).map_err(unreadable)?;
        let mut all = ContentHash::default();
        let mut chunk = Vec::new();
        let mut next = |all: &mut ContentHash| -> Result<Vec<u8>, Failure> {
            chunk.clear();
            Read::take(&mut *file, CHUNK).read_to_end(&mut chunk).map_err(unreadable)?;
            all.update(&chunk);
            Ok(chunk.clone())
        };

        let mut at = match left {
            Some(left) => {
                // Read again for the hash of all of it.
                let mut read = 0;
                while read < left.offset {
                    match next(&mut all)?.len() as u64 {
                        0 => return Err(Failure { status: 404, ..Failure::unexpected("an upload session") }),
                        more => read += more,
                    }
                }
                sent.set(read);
                Left { offset: read, ..left }
            }
            None => {
                let first = next(&mut all)?;
                let argument = json!({ "content_hash": content_hash(&first) });
                let started = self.send("upload_session/start", &argument, &first, 0, sent)?;
                let session = started["session_id"].as_str().ok_or_else(|| Failure::unexpected("no upload session"))?;
                Left { session: session.to_owned(), offset: first.len() as u64 }
            }
        };
        keep(&at);
        loop {
            let chunk = next(&mut all)?;
            if chunk.is_empty() {
                break;
            }
            self.append(&at, &chunk, sent)?;
            at.offset += chunk.len() as u64;
            keep(&at);
        }

        let hash = all.finish();
        let finish = json!({
            "cursor": at.cursor(), "commit": commit, "content_hash": content_hash(&[]),
        });
        match self.send("upload_session/finish", &finish, &[], at.offset, sent) {
            // The session is gone: either an earlier try went through after all, or it was dropped.
            Err(failure) if failure.status == 404 => match self.meta(commit["path"].as_str().unwrap_or_default()) {
                Ok(meta) if meta.content_hash.as_ref() == Some(&hash) => Ok(meta),
                _ => Err(failure),
            },
            sent => into_meta(sent?),
        }
    }

    fn append(&self, at: &Left, chunk: &[u8], sent: &Meter) -> Result<(), Failure> {
        let http = &self.dropbox.http;
        let argument = json!({
            "cursor": at.cursor(), "content_hash": content_hash(chunk),
        });
        http.retrying(|retry| {
            let body = retry.body(chunk, at.offset, sent)?;
            let sent = http.attempt(self.tokens.as_ref(), retry, |client| {
                let request = self.content_request(client, "upload_session/append_v2", &argument);
                request.timeout(UPLOAD_TIMEOUT).body(body)
            });
            match sent {
                // An earlier try went through after all.
                Err(failure) if failure.arrived == Some(at.offset + chunk.len() as u64) => Ok(()),
                // Not where this chunk ends: the session is of no more use.
                Err(failure) if failure.arrived.is_some() => Err(Failure { status: 404, ..failure }),
                sent => sent.map(|_| ()),
            }
        })
    }
}

/// An upload session, and how much of the file it has.
#[derive(Serialize, Deserialize)]
struct Left {
    session: String,
    offset: u64,
}

impl Left {
    fn cursor(&self) -> Value {
        json!({ "session_id": self.session, "offset": self.offset })
    }
}

fn into_meta(reply: Value) -> Result<Meta, Failure> {
    serde_json::from_value(reply).map_err(|_| Failure::unexpected("a reply Glade can't read"))
}

/// JSON for a header, which holds ASCII only.
fn header_json(argument: &Value) -> String {
    let mut out = String::new();
    for c in argument.to_string().chars() {
        if c.is_ascii() && c != '\x7f' {
            out.push(c);
        } else {
            c.encode_utf16(&mut [0; 2]).iter().for_each(|unit| out += &format!("\\u{unit:04x}"));
        }
    }
    out
}

/// Dropbox's own hash: SHA-256 over the SHA-256 of each 4 MiB.
#[derive(Default)]
struct ContentHash {
    blocks: Sha256,
    block: Sha256,
    filled: usize,
}

impl ContentHash {
    fn update(&mut self, mut bytes: &[u8]) {
        while !bytes.is_empty() {
            let (now, rest) = bytes.split_at(bytes.len().min(BLOCK - self.filled));
            self.block.update(now);
            self.filled += now.len();
            if self.filled == BLOCK {
                self.blocks.update(self.block.finalize_reset());
                self.filled = 0;
            }
            bytes = rest;
        }
    }

    fn finish(mut self) -> String {
        if self.filled > 0 {
            self.blocks.update(self.block.finalize());
        }
        hex(self.blocks.finalize())
    }
}

impl Write for ContentHash {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.update(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

fn content_hash(bytes: &[u8]) -> String {
    let mut hash = ContentHash::default();
    hash.update(bytes);
    hash.finish()
}

fn is_below(path: &str, folder: &str) -> bool {
    path.strip_prefix(folder).is_some_and(|rest| rest.starts_with('/'))
}

/// The files below `root`, from everything listed there by its lower-case path. Only the last name
/// of a path is sure to have the right case, so the folders' names come from their own entries.
fn files_below(root: &str, items: &HashMap<String, Meta>) -> SyncResult<Vec<RemoteFile>> {
    let mut files = Vec::new();
    for (lower, meta) in items.iter().filter(|(_, meta)| meta.tag == "file") {
        if !is_below(lower, root) {
            return Err(SyncError::Network("the folder was moved while it was listed".into()));
        }
        let shown: Vec<&str> = meta.path_display.as_deref().unwrap_or(lower).split('/').collect();
        let mut path = String::new();
        for (depth, (end, _)) in lower.match_indices('/').skip(1).chain([(lower.len(), "")]).enumerate() {
            if end <= root.len() {
                continue;
            }
            let at = &lower[..end];
            let name = match items.get(at) {
                Some(item) => item.name.as_str(),
                None => shown.get(depth + 1).copied().unwrap_or_else(|| at.rsplit('/').next().unwrap_or(at)),
            };
            if !path.is_empty() {
                path.push('/');
            }
            path += name;
        }
        files.push(meta.file(path)?);
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(files)
}

impl SyncProvider for DropboxFiles {
    fn local_hash(&self, file: &Path) -> io::Result<String> {
        let mut hash = ContentHash::default();
        io::copy(&mut File::open(file)?, &mut hash)?;
        Ok(hash.finish())
    }

    fn ignores_case(&self) -> bool {
        true
    }

    fn list_folders(&self) -> SyncResult<Vec<RemoteFolder>> {
        let mut folders = Vec::new();
        self.pages(&json!({ "path": "" }), |meta| {
            if meta.tag == "folder" {
                folders.push(RemoteFolder { id: meta.id, name: meta.name });
            }
        })?;
        folders.sort_by_cached_key(|folder| (folder.name.to_lowercase(), folder.id.clone()));
        Ok(folders)
    }

    /// A lost answer isn't asked for again: with a new name each time, it would make another folder.
    fn create_folder(&self, name: &str) -> SyncResult<RemoteFolder> {
        #[derive(Deserialize)]
        struct Made {
            metadata: Meta,
        }
        let url = format!("{}/2/files/create_folder_v2", self.dropbox.hosts.api);
        // Where the name is taken, Dropbox adds a number.
        let argument = json!({ "path": format!("/{name}"), "autorename": true });
        let http = &self.dropbox.http;
        let made: Made = http.retrying(|retry| {
            let sent = http.attempt(self.tokens.as_ref(), retry, |client| client.post(&url).json(&argument));
            read_json(sent.map_err(|failure| {
                let again = failure.again.filter(|_| matches!(failure.status, 401 | 429));
                Failure { again, ..failure }
            })?)
        })?;
        Ok(RemoteFolder { id: made.metadata.id, name: made.metadata.name })
    }

    fn list_files(&self, folder: &str) -> SyncResult<Vec<RemoteFile>> {
        let root = self.find_root(folder)?;
        let mut items: HashMap<String, Meta> = HashMap::new();
        // Files without a content of their own, such as Google documents, are left out.
        let argument = json!({
            "path": folder, "recursive": true, "limit": 2000, "include_non_downloadable_files": false,
        });
        let listed = self.pages(&argument, |meta| {
            let Some(path) = meta.path_lower.clone() else { return };
            if meta.tag != "folder" && items.get(&path).is_none_or(|known| known.tag == "folder") {
                items.retain(|other, _| !is_below(other, &path));
            }
            if meta.tag == "deleted" {
                items.remove(&path);
            } else {
                items.insert(path, meta);
            }
        });
        match listed {
            Err(failure) if failure.status == 404 => return Err(SyncError::RemoteFolderMissing),
            listed => listed?,
        }
        let files = files_below(&root, &items)?;
        items.values().filter(|meta| meta.tag == "file").for_each(|meta| self.remember(meta));
        Ok(files)
    }

    fn download(&self, file: &RemoteFile, to: &mut dyn Write) -> SyncResult<()> {
        struct Both<'a>(ContentHash, &'a mut dyn Write);
        impl Write for Both<'_> {
            fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
                let written = self.1.write(bytes)?;
                self.0.update(&bytes[..written]);
                Ok(written)
            }
            fn flush(&mut self) -> io::Result<()> {
                self.1.flush()
            }
        }
        let http = &self.dropbox.http;
        let argument = json!({ "path": file.id });
        let mut to = Both(ContentHash::default(), to);
        http.fetch(file.size, &mut to, |retry, start| {
            http.attempt(self.tokens.as_ref(), retry, |client| {
                from_byte(start, self.content_request(client, "download", &argument))
            })
        })?;
        if to.0.finish() == file.hash { Ok(()) } else { Err(http.changed()) }
    }

    /// Repeating it is harmless: the same content at the same place isn't a conflict.
    fn upload(
        &self,
        folder: &str,
        path: &str,
        from: &Path,
        modified: DateTime<Utc>,
        replaces: Option<&RemoteFile>,
        sending: &Sending,
    ) -> SyncResult<RemoteFile> {
        let target = format!("{}/{path}", self.root(folder)?);
        // Without a known version it only goes up when nothing else is there.
        let rev = replaces.and_then(|old| lock(&self.revs).get(&old.id).cloned());
        let mode = rev.map_or_else(|| json!("add"), |rev| json!({ ".tag": "update", "update": rev }));
        let commit = json!({
            "path": target, "mode": mode, "autorename": false,
            // To the second is as exact as Dropbox has it.
            "client_modified": modified.format("%Y-%m-%dT%H:%M:%SZ").to_string(),
            // No notification on the user's other devices for every note.
            "mute": true,
        });
        let meta = self.send_content(&commit, from, sending).map_err(|failure| failure.for_file(NAME))?;
        self.remember(&meta);
        let stored = meta.path_lower.as_deref().unwrap_or_default();
        let as_asked = fold(stored) == fold(&target);
        meta.file(if as_asked { path.to_owned() } else { stored.to_owned() })
    }

    /// Unlike at Google, everything in Glade's folder can be seen: what isn't in the synced folder
    /// any more was deleted or moved out by someone.
    fn is_kept(&self, folder: &str, id: &str) -> SyncResult<bool> {
        match self.meta(id) {
            Ok(Meta { path_lower: Some(path), .. }) => Ok(is_below(&path, &self.root(folder)?)),
            Ok(_) => Ok(false),
            Err(failure) if failure.status == 404 => Ok(false),
            Err(failure) => Err(failure.for_file(NAME)),
        }
    }

    /// Deleted files can be restored in Dropbox for a while.
    fn trash(&self, file: &RemoteFile) -> SyncResult<()> {
        let mut argument = json!({ "path": file.id });
        if let Some(rev) = lock(&self.revs).get(&file.id) {
            argument["parent_rev"] = json!(rev);
        }
        match self.call::<Value>("delete_v2", &argument) {
            Err(failure) if failure.status != 404 => Err(failure.for_file(NAME)),
            _ => Ok(()),
        }
    }
}

#[cfg(test)]
#[path = "dropbox_tests.rs"]
mod tests;
