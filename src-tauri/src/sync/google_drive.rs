//! Google Drive: sign-in, and files through the Drive v3 API.
//!
//! Glade asks only for `drive.file`, so it sees only what it put in Drive itself, on any computer.
//! Synced folders are in `My Drive/Glade`, marked with an app property so they are still found
//! after being renamed or moved.

use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use chrono::{DateTime, SecondsFormat, Utc};
use reqwest::blocking::{Client, RequestBuilder, Response};
use reqwest::header::{CONTENT_RANGE, CONTENT_TYPE, LOCATION, RANGE};
use reqwest::{Method, Url};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

use super::accounts::{lock, Service, TokenSource};
use super::error::{SyncError, SyncResult};
use super::keys::OwnKey;
use super::http::{from_byte, hex, interrupted, read_json, setting, unreadable, Failure, Http, Pause, Retry, UPLOAD_TIMEOUT};
use super::oauth::random_token;
use super::provider::{
    AccessToken, Account, AuthProvider, ProviderKind, RemoteFile, RemoteFolder, SyncProvider, Tokens,
};
use super::uploads::{Meter, Sending};

const SCOPE: &str = "https://www.googleapis.com/auth/drive.file";
const FOLDER: &str = "application/vnd.google-apps.folder";
const GOOGLE_TYPES: &str = "application/vnd.google-apps.";
/// What Glade reads about a file. `Meta` holds the same.
const FIELDS: &str = "id,name,mimeType,parents,size,sha256Checksum,modifiedTime,trashed,appProperties";

/// `My Drive/Glade`, and the synced folders below it.
const ROOT_MARK: &str = "gladeRoot";
const FOLDER_MARK: &str = "gladeFolder";

/// Google takes up to 5 MB in one request; larger files go up in chunks, a multiple of 256 KiB.
const ONE_REQUEST: u64 = 5_000_000;
const CHUNK: u64 = 8 * 1024 * 1024;

/// How long a listing is checked against what was just uploaded or deleted here.
const RECENT: Duration = Duration::from_secs(10 * 60);

/// With the user's own client, else this build's. `None` when there is neither.
pub fn service(own: Option<OwnKey>) -> Option<Service> {
    let built = || {
        let id = setting("GLADE_GOOGLE_CLIENT_ID", option_env!("GLADE_GOOGLE_CLIENT_ID"))?;
        let secret = setting("GLADE_GOOGLE_CLIENT_SECRET", option_env!("GLADE_GOOGLE_CLIENT_SECRET"));
        Some(OwnKey { id, secret: Box::new(move || Ok(secret.clone())) })
    };
    let google = Arc::new(Google::new(own.or_else(built)?, Hosts::google(), Box::new(thread::sleep)));
    let auth = Arc::new(GoogleAuth(google.clone()));
    Some(Service { auth, files: Box::new(move |tokens| Arc::new(GoogleDrive::new(google.clone(), tokens))) })
}

struct Hosts {
    authorize: String,
    token: String,
    api: String,
    /// Tests talk to a local server without TLS.
    local: bool,
}

impl Hosts {
    fn google() -> Self {
        Self {
            authorize: "https://accounts.google.com/o/oauth2/v2/auth".into(),
            token: "https://oauth2.googleapis.com/token".into(),
            api: "https://www.googleapis.com".into(),
            local: false,
        }
    }
}

/// The app at Google and the connection to it, shared by the sign-in and the files.
struct Google {
    key: OwnKey,
    hosts: Hosts,
    http: Http,
}

impl Google {
    fn new(key: OwnKey, hosts: Hosts, pause: Pause) -> Self {
        let http = Http::new(ProviderKind::GoogleDrive.name(), hosts.local, refusal, pause);
        Self { key, hosts, http }
    }

    fn token_request(&self, form: &[(&str, &str)]) -> Result<TokenReply, Failure> {
        let mut form = form.to_vec();
        form.push(("client_id", &self.key.id));
        let secret = (self.key.secret)()?;
        if let Some(secret) = &secret {
            form.push(("client_secret", secret));
        }
        read_json(self.http.send(|client| client.post(&self.hosts.token).form(&form))?)
    }
}

/// What an answer other than success means.
fn refusal(status: u16, retry_after: Option<u64>, body: &str) -> Failure {
    let (reason, detail) = reason(body);
    let error = match (status, reason.as_str()) {
        // `unauthorized_client`: the sign-in was made with another app's keys.
        (_, "invalid_grant" | "unauthorized_client") | (401, "") => SyncError::SignedOut,
        (_, "invalid_client") => SyncError::BadKeys(ProviderKind::GoogleDrive.name()),
        // The token endpoint: Google wants the secret this build was made without.
        (_, "invalid_request") if detail.contains("client_secret") => {
            SyncError::NotConfigured(ProviderKind::GoogleDrive.name())
        }
        (403, "storageQuotaExceeded") => SyncError::StorageFull,
        (403, "userRateLimitExceeded" | "rateLimitExceeded") | (408 | 429, _) => {
            SyncError::Network("Google Drive asked Glade to slow down".into())
        }
        (500..=599, _) => SyncError::Network("Google Drive is having problems".into()),
        (_, "") => SyncError::Provider(format!("HTTP {status}")),
        // The API says `authError`.
        (401, reason) if !reason.starts_with("invalid_") => SyncError::SignedOut,
        (_, reason) => SyncError::Provider(reason.to_owned()),
    };
    let again = matches!(error, SyncError::Network(_)).then(|| Duration::from_secs(retry_after.unwrap_or(0)));
    Failure { status, again, arrived: None, error }
}

/// The error's name, and its description for looking at only. The API and the token endpoint have
/// different shapes. A name that isn't a plain word is left out, as it is shown to the user.
fn reason(body: &str) -> (String, String) {
    let reply: Value = serde_json::from_str(body).unwrap_or_default();
    let error = &reply["error"];
    let name = error.as_str().or_else(|| error["errors"][0]["reason"].as_str()).unwrap_or_default();
    let plain = name.len() <= 60 && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    let detail = reply["error_description"].as_str().unwrap_or_default();
    (if plain { name.to_owned() } else { String::new() }, detail.to_owned())
}

// Sign-in

struct GoogleAuth(Arc<Google>);

#[derive(Deserialize)]
struct TokenReply {
    access_token: String,
    expires_in: u64,
    refresh_token: Option<String>,
    scope: Option<String>,
}

fn tokens_from(reply: TokenReply) -> SyncResult<Tokens> {
    // Google lets the user untick a permission and still finishes the sign-in.
    if reply.scope.is_some_and(|scopes| !scopes.split(' ').any(|scope| scope == SCOPE)) {
        return Err(SyncError::Denied);
    }
    let refresh = reply.refresh_token.ok_or_else(|| SyncError::Provider("no lasting sign-in".into()))?;
    Ok(Tokens { access: AccessToken { token: reply.access_token, expires_in: reply.expires_in }, refresh })
}

impl AuthProvider for GoogleAuth {
    fn redirect_ports(&self) -> &'static [u16] {
        &[0]
    }

    fn authorize_url(&self, redirect_uri: &str, challenge: &str, state: &str) -> String {
        let query = [
            ("client_id", self.0.key.id.as_str()),
            ("redirect_uri", redirect_uri),
            ("response_type", "code"),
            ("scope", SCOPE),
            ("code_challenge", challenge),
            ("code_challenge_method", "S256"),
            ("state", state),
            // A refresh token, so the user signs in once. Google only sends one again when asked
            // for consent again.
            ("access_type", "offline"),
            ("prompt", "consent"),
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
        match reply.map_err(SyncError::from) {
            Ok(reply) => tokens_from(reply),
            // An expired or used code: the sign-in has to start over.
            Err(SyncError::SignedOut) => Err(SyncError::InvalidCallback),
            Err(error) => Err(error),
        }
    }

    fn refresh(&self, refresh: &str) -> SyncResult<AccessToken> {
        let form = [("grant_type", "refresh_token"), ("refresh_token", refresh)];
        let reply = self.0.http.retrying(|_| self.0.token_request(&form))?;
        Ok(AccessToken { token: reply.access_token, expires_in: reply.expires_in })
    }

    fn account(&self, access: &str) -> SyncResult<Account> {
        #[derive(Deserialize)]
        struct About {
            user: User,
        }
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct User {
            permission_id: String,
            #[serde(default)]
            display_name: String,
            #[serde(default)]
            email_address: String,
        }
        let url = format!("{}/drive/v3/about", self.0.hosts.api);
        let query = [("fields", "user(displayName,emailAddress,permissionId)")];
        let About { user } = self.0.http.retrying(|_| {
            read_json(self.0.http.send(|client| client.get(&url).query(&query).bearer_auth(access))?)
        })?;
        Ok(Account { id: user.permission_id, name: user.display_name, email: user.email_address })
    }
}

// Files

pub struct GoogleDrive {
    google: Arc<Google>,
    tokens: Arc<dyn TokenSource>,
    /// Made by Google ahead of time. Creating a file under one makes a repeated request harmless.
    ids: Mutex<Vec<String>>,
    /// Held while `My Drive/Glade` is looked for or made, so there is only one.
    root: Mutex<()>,
    /// By synced folder.
    folders: Mutex<HashMap<String, Arc<Mutex<Folders>>>>,
    recent: Mutex<HashMap<String, (Instant, Meta)>>,
}

/// The folders in one synced folder, path to id, as last listed. `None` until then. Held while one
/// is made, so uploads from several threads don't make it twice.
type Folders = Option<HashMap<String, String>>;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Meta {
    id: String,
    name: String,
    mime_type: String,
    parents: Vec<String>,
    /// A number, sent as text.
    size: Option<String>,
    sha256_checksum: Option<String>,
    modified_time: Option<DateTime<Utc>>,
    trashed: bool,
    app_properties: HashMap<String, String>,
}

impl Meta {
    fn is_folder(&self) -> bool {
        self.mime_type == FOLDER
    }

    /// `None` for what has no content of its own: folders, Google documents, shortcuts.
    fn content(&self) -> Option<&str> {
        self.sha256_checksum.as_deref().filter(|_| !self.mime_type.starts_with(GOOGLE_TYPES))
    }

    fn file(&self, path: String) -> SyncResult<RemoteFile> {
        let read = || {
            let size = self.size.as_ref()?.parse().ok()?;
            Some(RemoteFile {
                id: self.id.clone(),
                path,
                hash: self.content()?.to_owned(),
                size,
                modified: self.modified_time?,
            })
        };
        read().ok_or_else(|| SyncError::Provider("a file without its details".into()))
    }
}

/// Where uploaded content goes.
enum Target {
    New { id: String, parent: String, name: String },
    Version { id: String },
}

impl Target {
    fn method(&self) -> Method {
        match self {
            Self::New { .. } => Method::POST,
            Self::Version { .. } => Method::PATCH,
        }
    }

    fn metadata(&self, mime: &str, modified: DateTime<Utc>) -> Value {
        let modified = modified.to_rfc3339_opts(SecondsFormat::Millis, true);
        match self {
            Self::New { id, parent, name } => json!({
                "id": id, "name": name, "parents": [parent], "mimeType": mime, "modifiedTime": modified,
            }),
            Self::Version { .. } => json!({ "modifiedTime": modified }),
        }
    }

    /// Tells an upload from any other, but not from an earlier try at the same.
    fn key(&self, metadata: &Value, hash: &str) -> String {
        let place = match self {
            Self::New { parent, name, .. } => json!([parent, name]),
            Self::Version { id } => json!([id]),
        };
        json!([place, metadata["modifiedTime"], hash]).to_string()
    }
}

/// How far a chunked upload has come.
enum Sent {
    All(Meta),
    UpTo(u64),
}

impl GoogleDrive {
    fn new(google: Arc<Google>, tokens: Arc<dyn TokenSource>) -> Self {
        Self {
            google,
            tokens,
            ids: Mutex::default(),
            root: Mutex::default(),
            folders: Mutex::default(),
            recent: Mutex::default(),
        }
    }

    fn url(&self, path: &str) -> String {
        format!("{}{path}", self.google.hosts.api)
    }

    /// `/drive/v3/files/<id>`, or its upload counterpart. The id can't lead anywhere else.
    fn file_url(&self, base: &str, id: &str) -> Url {
        let mut url = Url::parse(&self.url(base)).expect("constant URL");
        url.path_segments_mut().expect("an http URL").push(id);
        url
    }

    fn attempt(
        &self,
        retry: &mut Retry,
        build: impl FnOnce(&Client) -> RequestBuilder,
    ) -> Result<Response, Failure> {
        self.google.http.attempt(self.tokens.as_ref(), retry, build)
    }

    fn call<T: DeserializeOwned>(&self, build: impl Fn(&Client) -> RequestBuilder) -> Result<T, Failure> {
        self.google.http.retrying(|retry| read_json(self.attempt(retry, &build)?))
    }

    fn meta(&self, id: &str) -> Result<Meta, Failure> {
        let url = self.file_url("/drive/v3/files", id);
        self.call(|client| client.get(url.clone()).query(&[("fields", FIELDS)]))
    }

    /// Everything that matches, from every page.
    fn search(&self, query: &str) -> Result<Vec<Meta>, Failure> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Page {
            files: Vec<Meta>,
            next_page_token: Option<String>,
            #[serde(default)]
            incomplete_search: bool,
        }
        let url = self.url("/drive/v3/files");
        let fields = format!("nextPageToken,incompleteSearch,files({FIELDS})");
        let mut found = Vec::new();
        let mut next: Option<String> = None;
        loop {
            let page: Page = self.call(|client| {
                let request = client.get(&url).query(&[
                    ("q", query),
                    ("spaces", "drive"),
                    ("pageSize", "1000"),
                    ("fields", &fields),
                ]);
                match &next {
                    Some(token) => request.query(&[("pageToken", token)]),
                    None => request,
                }
            })?;
            if page.incomplete_search {
                return Err(Failure::unexpected("an incomplete list of files"));
            }
            found.extend(page.files);
            next = page.next_page_token.filter(|token| !token.is_empty());
            if next.is_none() {
                return Ok(found);
            }
        }
    }

    fn new_id(&self) -> Result<String, Failure> {
        #[derive(Deserialize)]
        struct Ids {
            ids: Vec<String>,
        }
        let mut ids = lock(&self.ids);
        if ids.is_empty() {
            let url = self.url("/drive/v3/files/generateIds");
            *ids = self.call::<Ids>(|client| client.get(&url).query(&[("count", "100"), ("space", "drive")]))?.ids;
        }
        ids.pop().ok_or_else(|| Failure::unexpected("no file ids"))
    }

    fn make_folder(&self, name: &str, parent: Option<&str>, mark: Option<&str>) -> Result<String, Failure> {
        let id = self.new_id()?;
        let mut metadata = json!({ "id": id, "name": name, "mimeType": FOLDER });
        if let Some(parent) = parent {
            metadata["parents"] = json!([parent]);
        }
        if let Some(mark) = mark {
            metadata["appProperties"] = json!({ mark: "1" });
        }
        let url = self.url("/drive/v3/files");
        let made = self.call(|client| client.post(&url).query(&[("fields", FIELDS)]).json(&metadata));
        let made: Meta = match made {
            // An earlier try went through after all.
            Err(failure) if failure.status == 409 => self.meta(&id)?,
            other => other?,
        };
        if made.trashed {
            // Its parent is in the trash.
            return Err(Failure { status: 404, ..Failure::unexpected("a folder in the trash") });
        }
        self.remember(made);
        Ok(id)
    }

    /// `My Drive/Glade`, made when it isn't there.
    fn root(&self) -> Result<String, Failure> {
        let _one_at_a_time = lock(&self.root);
        let mut roots = self.search(&marked(ROOT_MARK))?;
        // Two computers can each have made one. All should pick the same.
        roots.sort_by(|a, b| a.id.cmp(&b.id));
        match roots.into_iter().next() {
            Some(root) => Ok(root.id),
            None => self.make_folder("Glade", None, Some(ROOT_MARK)),
        }
    }

    fn remember(&self, meta: Meta) {
        lock(&self.recent).insert(meta.id.clone(), (Instant::now(), meta));
    }

    /// Google doesn't promise that a listing has changes made a moment ago. A new file missing from
    /// it would read as deleted, an older version as somebody else's change. Where the listing and
    /// what was done here differ, ask for the file itself.
    fn settle(&self, listed: &mut HashMap<String, Meta>) -> Result<(), Failure> {
        let unsettled: Vec<String> = {
            let mut recent = lock(&self.recent);
            recent.retain(|id, (at, known)| {
                let agrees = match listed.get(id) {
                    Some(meta) => !known.trashed && meta.sha256_checksum == known.sha256_checksum,
                    None => known.trashed,
                };
                !agrees && at.elapsed() < RECENT
            });
            recent.keys().cloned().collect()
        };
        for id in unsettled {
            let now = match self.meta(&id) {
                Err(failure) if failure.status == 404 => Meta { id, trashed: true, ..Meta::default() },
                other => other?,
            };
            if now.trashed {
                listed.remove(&now.id);
            } else {
                listed.insert(now.id.clone(), now.clone());
            }
            self.remember(now);
        }
        Ok(())
    }

    /// The folders and files below `folder`.
    fn scan(&self, folder: &str) -> SyncResult<(HashMap<String, String>, Vec<RemoteFile>)> {
        self.check(folder)?;
        let found = self.search("trashed = false")?;
        let mut items = found.into_iter().map(|meta| (meta.id.clone(), meta)).collect();
        self.settle(&mut items)?;
        tree(folder, &items)
    }

    /// Whether the synced folder is still there.
    fn check(&self, folder: &str) -> SyncResult<()> {
        match self.meta(folder) {
            Ok(meta) if meta.is_folder() && !meta.trashed => Ok(()),
            Ok(_) => Err(SyncError::RemoteFolderMissing),
            Err(failure) if failure.status == 404 => Err(SyncError::RemoteFolderMissing),
            Err(failure) => Err(failure.into()),
        }
    }

    fn folders(&self, folder: &str) -> Arc<Mutex<Folders>> {
        lock(&self.folders).entry(folder.to_owned()).or_default().clone()
    }

    /// The id of the folder at `path` in the synced folder `top`, made on the way when needed.
    fn folder_at(&self, top: &str, path: &str) -> SyncResult<String> {
        if path.is_empty() {
            return Ok(top.to_owned());
        }
        let folders = self.folders(top);
        let mut folders = lock(&folders);
        if folders.is_none() {
            *folders = Some(self.scan(top)?.0);
        }
        let known = folders.get_or_insert_default();
        let mut parent = top.to_owned();
        for (end, _) in path.match_indices('/').chain([(path.len(), "")]) {
            let here = &path[..end];
            if let Some(id) = known.get(here) {
                parent = id.clone();
                continue;
            }
            let name = here.rsplit('/').next().unwrap_or(here);
            match self.make_folder(name, Some(&parent), None) {
                Ok(id) => parent = id,
                Err(failure) if failure.status == 404 => {
                    *folders = None;
                    return Err(self.lost_parent(top));
                }
                Err(failure) => return Err(failure.for_file("Google Drive")),
            }
            known.insert(here.to_owned(), parent.clone());
        }
        Ok(parent)
    }

    /// The folder a file should go in was deleted there meanwhile. Later files look again.
    fn lost_parent(&self, top: &str) -> SyncError {
        match self.check(top) {
            Ok(()) => SyncError::File("Its folder was deleted in Google Drive. It goes up at the next sync.".into()),
            Err(error) => error,
        }
    }

    fn send_content(
        &self,
        target: &Target,
        from: &Path,
        modified: DateTime<Utc>,
        sending: &Sending,
    ) -> Result<Meta, Failure> {
        let mime = mime_guess::from_path(from).first_raw().filter(|mime| !mime.starts_with(GOOGLE_TYPES));
        let mime = mime.unwrap_or("application/octet-stream");
        let metadata = target.metadata(mime, modified);
        let size = fs::metadata(from).map_err(unreadable)?.len();
        let sent = if size <= ONE_REQUEST {
            self.send_whole(target, &metadata, mime, from, sending.sent)
        } else {
            self.send_chunks(target, &metadata, mime, from, size, sending)
        };
        match (sent, target) {
            // An earlier try went through after all.
            (Err(failure), Target::New { id, .. }) if failure.status == 409 => self.meta(id),
            (sent, _) => sent,
        }
    }

    fn upload_request(&self, client: &Client, target: &Target, kind: &str) -> RequestBuilder {
        let url = match target {
            Target::New { .. } => Url::parse(&self.url("/upload/drive/v3/files")).expect("constant URL"),
            Target::Version { id } => self.file_url("/upload/drive/v3/files", id),
        };
        client.request(target.method(), url).query(&[("uploadType", kind), ("fields", FIELDS)])
    }

    fn send_whole(
        &self,
        target: &Target,
        metadata: &Value,
        mime: &str,
        from: &Path,
        sent: &Meter,
    ) -> Result<Meta, Failure> {
        let content = fs::read(from).map_err(unreadable)?;
        let boundary = format!("glade-{}", random_token(18)?);
        let mut body = format!(
            "--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{metadata}\r\n\
             --{boundary}\r\nContent-Type: {mime}\r\n\r\n"
        )
        .into_bytes();
        body.extend_from_slice(&content);
        body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
        drop(content);
        self.google.http.retrying(|retry| {
            let body = retry.body(&body, 0, sent)?;
            read_json(self.attempt(retry, |client| {
                self.upload_request(client, target, "multipart")
                    .header(CONTENT_TYPE, format!("multipart/related; boundary={boundary}"))
                    .timeout(UPLOAD_TIMEOUT)
                    .body(body)
            })?)
        })
    }

    /// In chunks read from the disk one by one, so a large file isn't held in memory and a failed
    /// chunk doesn't start it over.
    fn send_chunks(
        &self,
        target: &Target,
        metadata: &Value,
        mime: &str,
        from: &Path,
        size: u64,
        sending: &Sending,
    ) -> Result<Meta, Failure> {
        let mut file = File::open(from).map_err(unreadable)?;
        let key = target.key(metadata, sending.hash);
        let left: Option<String> = sending.unfinished.get(&key);
        if let Some(session) = left.and_then(|address| self.session(&address)) {
            match self.send_to(&session, &mut file, size, true, sending.sent) {
                Err(failure) if failure.error.ends_pass() => return Err(failure),
                // It may have been done long ago, and the file changed or deleted since.
                Ok(meta) if self.is_there(&meta.id, sending.hash)? => {
                    sending.unfinished.forget(&key);
                    return Ok(meta);
                }
                _ => sending.unfinished.forget(&key),
            }
        }
        for _ in 0..2 {
            let session = self.google.http.retrying(|retry| {
                let response = self.attempt(retry, |client| {
                    self.upload_request(client, target, "resumable")
                        .header("X-Upload-Content-Type", mime)
                        .header("X-Upload-Content-Length", size)
                        .json(metadata)
                })?;
                let address = response.headers().get(LOCATION).and_then(|value| value.to_str().ok());
                address.and_then(|address| self.session(address)).ok_or_else(|| Failure::unexpected("no upload address"))
            })?;
            sending.unfinished.keep(&key, json!(session.as_str()));
            let sent = self.send_to(&session, &mut file, size, false, sending.sent);
            // Kept for the next pass when this one can't go on.
            if !sent.as_ref().is_err_and(|failure| failure.error.ends_pass()) {
                sending.unfinished.forget(&key);
            }
            match sent {
                // Google dropped the session.
                Err(failure) if matches!(failure.status, 404 | 410) => {}
                other => return other,
            }
        }
        Err(interrupted("the upload was interrupted"))
    }

    fn is_there(&self, id: &str, hash: &str) -> Result<bool, Failure> {
        match self.meta(id) {
            Ok(meta) => Ok(!meta.trashed && meta.content() == Some(hash)),
            Err(failure) if failure.status == 404 => Ok(false),
            Err(failure) => Err(failure),
        }
    }

    /// The address chunks go to, with the access token: only ever Google's.
    fn session(&self, address: &str) -> Option<Url> {
        let url = Url::parse(address).ok()?;
        let host = url.host_str()?;
        let google = url.scheme() == "https" && (host == "googleapis.com" || host.ends_with(".googleapis.com"));
        (google || (self.google.hosts.local && host == "127.0.0.1")).then_some(url)
    }

    /// `ask`: some of it may be there already.
    fn send_to(
        &self,
        session: &Url,
        file: &mut File,
        size: u64,
        mut ask: bool,
        sending: &Meter,
    ) -> Result<Meta, Failure> {
        let mut retry = Retry::default();
        let mut offset = 0;
        let mut furthest = 0;
        loop {
            let (range, body) = if ask {
                (format!("bytes */{size}"), Vec::new())
            } else {
                let mut chunk = vec![0; CHUNK.min(size - offset) as usize];
                file.seek(SeekFrom::Start(offset)).map_err(unreadable)?;
                file.read_exact(&mut chunk).map_err(unreadable)?;
                (format!("bytes {offset}-{}/{size}", offset + chunk.len() as u64 - 1), chunk)
            };
            let body = retry.body(&body, offset, sending)?;
            let sent = self
                .attempt(&mut retry, |client| {
                    client.put(session.clone()).header(CONTENT_RANGE, range).timeout(UPLOAD_TIMEOUT).body(body)
                })
                .and_then(sent);
            let failure = match sent {
                Ok(Sent::All(meta)) => return Ok(meta),
                Ok(Sent::UpTo(arrived)) if arrived > size => return Err(Failure::unexpected("an upload range")),
                Ok(Sent::UpTo(arrived)) => {
                    offset = arrived;
                    let further = arrived > furthest;
                    if further {
                        furthest = arrived;
                        retry = Retry::default();
                    }
                    if arrived < size && (further || ask) {
                        ask = false;
                        continue;
                    }
                    // The chunk changed nothing, or all of it arrived but the file isn't done yet.
                    interrupted("the upload was interrupted")
                }
                Err(failure) => failure,
            };
            self.google.http.wait(&mut retry, failure)?;
            // How much arrived.
            ask = true;
        }
    }
}

/// Folders and files by id, as paths below `top`. Folders with the same name in one place become
/// one. What isn't below `top` is left out.
/// Drive allows a `/` in a name. It becomes a `\`, which the sync refuses, instead of another folder.
fn tree(top: &str, items: &HashMap<String, Meta>) -> SyncResult<(HashMap<String, String>, Vec<RemoteFile>)> {
    let mut paths: HashMap<&str, Option<String>> = HashMap::from([(top, Some(String::new()))]);
    let join = |parent: &str, name: &str| {
        let name = name.replace('/', "\\");
        if parent.is_empty() { name } else { format!("{parent}/{name}") }
    };
    for folder in items.values().filter(|meta| meta.is_folder()) {
        // Up to a folder whose place is known, then back down.
        let mut chain: Vec<&Meta> = Vec::new();
        let mut seen = HashSet::new();
        let mut next = Some(folder);
        let mut path = None;
        while let Some(meta) = next {
            if let Some(known) = paths.get(meta.id.as_str()) {
                path = known.clone();
                break;
            }
            if !seen.insert(meta.id.as_str()) {
                break;
            }
            chain.push(meta);
            let parent = meta.parents.first().map(String::as_str);
            if parent == Some(top) {
                path = Some(String::new());
                break;
            }
            next = parent.and_then(|id| items.get(id)).filter(|meta| meta.is_folder());
        }
        for meta in chain.into_iter().rev() {
            path = path.map(|parent| join(&parent, &meta.name));
            paths.insert(&meta.id, path.clone());
        }
    }

    let mut files = Vec::new();
    for meta in items.values().filter(|meta| meta.content().is_some()) {
        let parent = meta.parents.first().and_then(|id| paths.get(id.as_str())).and_then(Option::as_ref);
        if let Some(parent) = parent {
            files.push(meta.file(join(parent, &meta.name))?);
        }
    }
    files.sort_by(|a, b| (&a.path, &a.id).cmp(&(&b.path, &b.id)));

    let mut folders: HashMap<String, String> = HashMap::new();
    for (id, path) in paths {
        let Some(path) = path.filter(|path| !path.is_empty()) else {
            continue;
        };
        // Every computer should add new files to the same one.
        let kept = folders.entry(path).or_insert_with(|| id.to_owned());
        if id < kept.as_str() {
            *kept = id.to_owned();
        }
    }
    Ok((folders, files))
}

/// The answer to a chunk, or to the question how much arrived.
fn sent(response: Response) -> Result<Sent, Failure> {
    if response.status().as_u16() != 308 {
        return read_json(response).map(Sent::All);
    }
    let Some(range) = response.headers().get(RANGE) else {
        return Ok(Sent::UpTo(0));
    };
    let last = range.to_str().ok().and_then(|range| range.strip_prefix("bytes=0-")?.parse::<u64>().ok());
    last.and_then(|last| last.checked_add(1)).map(Sent::UpTo).ok_or_else(|| Failure::unexpected("an upload range"))
}

/// The query for Glade's own folders with this mark.
fn marked(mark: &str) -> String {
    let (folder, mark) = (quoted(FOLDER), quoted(mark));
    format!("mimeType = {folder} and trashed = false and appProperties has {{ key={mark} and value='1' }}")
}

/// Text for a Drive query.
fn quoted(text: &str) -> String {
    format!("'{}'", text.replace('\\', "\\\\").replace('\'', "\\'"))
}

struct Hashing<'a> {
    hasher: Sha256,
    to: &'a mut dyn Write,
}

impl Write for Hashing<'_> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        let written = self.to.write(bytes)?;
        self.hasher.update(&bytes[..written]);
        Ok(written)
    }

    fn flush(&mut self) -> io::Result<()> {
        self.to.flush()
    }
}

impl SyncProvider for GoogleDrive {
    fn local_hash(&self, file: &Path) -> io::Result<String> {
        let mut hasher = Sha256::new();
        io::copy(&mut File::open(file)?, &mut hasher)?;
        Ok(hex(hasher.finalize()))
    }

    fn list_folders(&self) -> SyncResult<Vec<RemoteFolder>> {
        let found = self.search(&marked(FOLDER_MARK))?;
        let mut folders: Vec<_> = found.into_iter().map(|meta| RemoteFolder { id: meta.id, name: meta.name }).collect();
        folders.sort_by_cached_key(|folder| (folder.name.to_lowercase(), folder.id.clone()));
        Ok(folders)
    }

    fn create_folder(&self, name: &str) -> SyncResult<RemoteFolder> {
        let root = self.root()?;
        let id = self.make_folder(name, Some(&root), Some(FOLDER_MARK))?;
        Ok(RemoteFolder { id, name: name.to_owned() })
    }

    fn list_files(&self, folder: &str) -> SyncResult<Vec<RemoteFile>> {
        let folders = self.folders(folder);
        let mut folders = lock(&folders);
        let (found, files) = self.scan(folder)?;
        *folders = Some(found);
        Ok(files)
    }

    fn download(&self, file: &RemoteFile, to: &mut dyn Write) -> SyncResult<()> {
        let url = self.file_url("/drive/v3/files", &file.id);
        let mut to = Hashing { hasher: Sha256::new(), to };
        self.google.http.fetch(file.size, &mut to, |retry, start| {
            self.attempt(retry, |client| from_byte(start, client.get(url.clone()).query(&[("alt", "media")])))
        })?;
        if hex(to.hasher.finalize()) == file.hash { Ok(()) } else { Err(self.google.http.changed()) }
    }

    fn upload(
        &self,
        folder: &str,
        path: &str,
        from: &Path,
        modified: DateTime<Utc>,
        replaces: Option<&RemoteFile>,
        sending: &Sending,
    ) -> SyncResult<RemoteFile> {
        if let Some(old) = replaces {
            match self.send_content(&Target::Version { id: old.id.clone() }, from, modified, sending) {
                // In the trash since the listing. The edit wins over the deletion, so it goes up as new.
                Ok(meta) if meta.trashed => {}
                Err(failure) if failure.status == 404 => {}
                Ok(meta) => {
                    self.remember(meta.clone());
                    return meta.file(path.to_owned());
                }
                Err(failure) => return Err(failure.for_file("Google Drive")),
            }
        }
        let (dir, name) = path.rsplit_once('/').unwrap_or(("", path));
        let parent = self.folder_at(folder, dir)?;
        let id = self.new_id()?;
        match self.send_content(&Target::New { id, parent, name: name.to_owned() }, from, modified, sending) {
            Ok(meta) if !meta.trashed => {
                self.remember(meta.clone());
                meta.file(path.to_owned())
            }
            Err(failure) if failure.status != 404 => Err(failure.for_file("Google Drive")),
            _ => {
                *lock(&self.folders(folder)) = None;
                Err(self.lost_parent(folder))
            }
        }
    }

    fn is_kept(&self, folder: &str, id: &str) -> SyncResult<bool> {
        let mut next = id.to_owned();
        let mut seen = HashSet::new();
        while seen.insert(next.clone()) {
            let meta = match self.meta(&next) {
                Ok(meta) => meta,
                // Of the file: it is gone. Of a folder above it: one that Glade didn't make.
                Err(failure) if failure.status == 404 => return Ok(next != id),
                Err(failure) => return Err(failure.for_file("Google Drive")),
            };
            if meta.trashed {
                return Ok(false);
            }
            if meta.id == folder {
                return Ok(true);
            }
            if [ROOT_MARK, FOLDER_MARK].iter().any(|mark| meta.app_properties.contains_key(*mark)) {
                return Ok(false);
            }
            match meta.parents.into_iter().next() {
                Some(parent) => next = parent,
                None => break,
            }
        }
        Ok(true)
    }

    fn trash(&self, file: &RemoteFile) -> SyncResult<()> {
        let url = self.file_url("/drive/v3/files", &file.id);
        let trashed = json!({ "trashed": true });
        match self.call::<Value>(|client| client.patch(url.clone()).query(&[("fields", "id")]).json(&trashed)) {
            Err(failure) if failure.status != 404 => return Err(failure.for_file("Google Drive")),
            _ => {}
        }
        self.remember(Meta { id: file.id.clone(), trashed: true, ..Meta::default() });
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;
    use std::net::{TcpListener, TcpStream};
    use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
    use std::sync::OnceLock;

    use super::super::http::fake::{read_request, start, FakeTokens, Fault, Reply, Request, Server, TOKEN};
    use super::super::http::{LONGEST_WAIT, OFFLINE_TRIES, TRIES};
    use super::super::uploads::{sending, Unfinished};

    fn key(id: &str, secret: Option<&'static str>) -> OwnKey {
        OwnKey { id: id.into(), secret: Box::new(move || Ok(secret.map(str::to_owned))) }
    }

    fn refused(status: u16, reason: &str) -> Reply {
        let error = json!({ "error": { "code": status, "errors": [{ "reason": reason }] } });
        Reply { status, ..Reply::json(error) }
    }

    #[derive(Clone)]
    struct Stored {
        id: String,
        name: String,
        mime: String,
        parent: String,
        marks: Value,
        modified: String,
        content: Vec<u8>,
        trashed: bool,
        /// Left out of listings, as a change made a moment ago can be.
        unlisted: bool,
    }

    struct Session {
        metadata: Value,
        id: Option<String>,
        size: usize,
        received: Vec<u8>,
    }

    /// Enough of Google Drive to run the provider against.
    #[derive(Default)]
    struct Drive {
        files: Mutex<BTreeMap<String, Stored>>,
        sessions: Mutex<HashMap<String, Session>>,
        server: Server,
        next: AtomicU64,
        address: OnceLock<String>,
        page: usize,
    }

    impl Drive {
        fn next(&self) -> u64 {
            self.next.fetch_add(1, Ordering::Relaxed) + 1
        }

        fn add(&self, id: &str, name: &str, parent: &str, content: Option<&str>) {
            let mime = if content.is_some() { "text/markdown" } else { FOLDER };
            let stored = Stored {
                id: id.into(),
                name: name.into(),
                mime: mime.into(),
                parent: parent.into(),
                marks: Value::Null,
                modified: "2026-01-02T03:04:05.678Z".into(),
                content: content.unwrap_or_default().into(),
                trashed: false,
                unlisted: false,
            };
            self.files.lock().unwrap().insert(id.into(), stored);
        }

        fn edit(&self, id: &str, change: impl FnOnce(&mut Stored)) {
            change(self.files.lock().unwrap().get_mut(id).unwrap());
        }

        fn in_trash(files: &BTreeMap<String, Stored>, file: &Stored) -> bool {
            file.trashed || files.get(&file.parent).is_some_and(|parent| Self::in_trash(files, parent))
        }

        fn describe(&self, files: &BTreeMap<String, Stored>, file: &Stored) -> Value {
            let mut meta = json!({
                "id": file.id, "name": file.name, "mimeType": file.mime, "parents": [file.parent],
                "modifiedTime": file.modified, "trashed": Self::in_trash(files, file),
            });
            if file.marks.is_object() {
                meta["appProperties"] = file.marks.clone();
            }
            if !file.mime.starts_with(GOOGLE_TYPES) {
                meta["size"] = json!(file.content.len().to_string());
                meta["sha256Checksum"] = json!(hex(Sha256::digest(&file.content)));
            }
            meta
        }

        fn save(&self, metadata: &Value, id: Option<&str>, content: Option<Vec<u8>>) -> Reply {
            let mut files = self.files.lock().unwrap();
            let text = |key: &str| metadata[key].as_str().map(str::to_owned);
            let id = match id {
                Some(id) => {
                    assert!(metadata.get("parents").is_none(), "an update can't move a file");
                    let Some(file) = files.get_mut(id) else {
                        return refused(404, "notFound");
                    };
                    file.trashed |= metadata["trashed"] == json!(true);
                    file.modified = text("modifiedTime").unwrap_or_else(|| file.modified.clone());
                    file.content = content.unwrap_or_else(|| file.content.clone());
                    id.to_owned()
                }
                None => {
                    let id = text("id").expect("created under an id made ahead of time");
                    if files.contains_key(&id) {
                        return refused(409, "fileIdInUse");
                    }
                    let parent = metadata["parents"][0].as_str().unwrap_or("my-drive").to_owned();
                    if parent != "my-drive" && !files.contains_key(&parent) {
                        return refused(404, "notFound");
                    }
                    let stored = Stored {
                        id: id.clone(),
                        name: text("name").unwrap(),
                        mime: text("mimeType").unwrap(),
                        parent,
                        marks: metadata["appProperties"].clone(),
                        modified: text("modifiedTime").unwrap_or_else(|| "2026-01-01T00:00:00.000Z".into()),
                        content: content.unwrap_or_default(),
                        trashed: false,
                        unlisted: false,
                    };
                    files.insert(id.clone(), stored);
                    id
                }
            };
            Reply::json(self.describe(&files, &files[&id]))
        }

        fn answer(&self, request: &Request) -> Reply {
            let id = request.path.strip_prefix("/upload").unwrap_or(&request.path);
            let id = id.strip_prefix("/drive/v3/files").unwrap_or_default().trim_start_matches('/');
            let some_id = Some(id).filter(|id| !id.is_empty());
            let body = || serde_json::from_slice::<Value>(&request.body).unwrap();
            match (request.method.as_str(), request.path.as_str()) {
                ("GET", "/drive/v3/files/generateIds") => {
                    let ids: Vec<_> = (0..3).map(|_| format!("id{:04}", self.next())).collect();
                    Reply::json(json!({ "ids": ids }))
                }
                ("GET", "/drive/v3/files") => self.list(&request.query),
                ("GET", _) if request.query.get("alt").is_some_and(|alt| alt == "media") => {
                    let files = self.files.lock().unwrap();
                    let Some(file) = files.get(id) else {
                        return refused(404, "notFound");
                    };
                    let start = request.headers.get("range").map(|range| {
                        range.strip_prefix("bytes=").unwrap().strip_suffix('-').unwrap().parse::<usize>().unwrap()
                    });
                    let status = if start.is_some() { 206 } else { 200 };
                    Reply { status, headers: Vec::new(), body: file.content[start.unwrap_or(0)..].to_vec() }
                }
                ("GET", _) => {
                    let files = self.files.lock().unwrap();
                    files.get(id).map_or_else(|| refused(404, "notFound"), |f| Reply::json(self.describe(&files, f)))
                }
                ("PUT", session) => self.chunk(session, request),
                (_, path) if path.starts_with("/upload/") && request.query["uploadType"] == "multipart" => {
                    let (metadata, content) = parts(request);
                    self.save(&metadata, some_id, Some(content))
                }
                (_, path) if path.starts_with("/upload/") => {
                    let session = format!("/session/{}", self.next());
                    let size = request.headers["x-upload-content-length"].parse().unwrap();
                    let started =
                        Session { metadata: body(), id: some_id.map(str::to_owned), size, received: Vec::new() };
                    self.sessions.lock().unwrap().insert(session.clone(), started);
                    let address = format!("{}{session}", self.address.get().unwrap());
                    Reply { headers: vec![("Location", address)], ..Reply::json(json!({})) }
                }
                _ => self.save(&body(), some_id, None),
            }
        }

        fn list(&self, query: &HashMap<String, String>) -> Reply {
            assert_eq!(query["spaces"], "drive");
            let files = self.files.lock().unwrap();
            let q = &query["q"];
            let mark = [ROOT_MARK, FOLDER_MARK].into_iter().find(|mark| q.contains(mark));
            assert!(q.contains("trashed = false"));
            let found: Vec<_> = files
                .values()
                .filter(|file| !Self::in_trash(&files, file) && !file.unlisted)
                .filter(|file| mark.is_none_or(|mark| file.marks[mark] == "1"))
                .collect();
            let start: usize = query.get("pageToken").map_or(0, |token| token.parse().unwrap());
            let page = if self.page == 0 { usize::MAX } else { self.page };
            let shown: Vec<_> = found.iter().skip(start).take(page).map(|file| self.describe(&files, file)).collect();
            let end = start + shown.len();
            let mut reply = json!({ "files": shown, "incompleteSearch": false });
            if end < found.len() {
                reply["nextPageToken"] = json!(end.to_string());
            }
            Reply::json(reply)
        }

        fn chunk(&self, session: &str, request: &Request) -> Reply {
            let mut sessions = self.sessions.lock().unwrap();
            let Some(session) = sessions.get_mut(session) else {
                return refused(404, "notFound");
            };
            let range = request.headers["content-range"].strip_prefix("bytes ").unwrap();
            let (range, total) = range.split_once('/').unwrap();
            assert_eq!(total.parse::<usize>().unwrap(), session.size);
            if let Some((start, end)) = range.split_once('-') {
                let (start, end): (usize, usize) = (start.parse().unwrap(), end.parse().unwrap());
                assert_eq!(start, session.received.len(), "chunks go on where the last one ended");
                assert_eq!(end - start + 1, request.body.len());
                assert!(request.body.len() % (256 * 1024) == 0 || end + 1 == session.size);
                session.received.extend_from_slice(&request.body);
            }
            if session.received.len() == session.size {
                // Asking again after the end gives the finished file.
                let made = session.metadata["id"].as_str().filter(|id| self.files.lock().unwrap().contains_key(*id));
                if let Some(id) = made {
                    let files = self.files.lock().unwrap();
                    return Reply::json(self.describe(&files, &files[id]));
                }
                return self.save(&session.metadata, session.id.as_deref(), Some(session.received.clone()));
            }
            let headers = match session.received.len() {
                0 => Vec::new(),
                received => vec![("Range", format!("bytes=0-{}", received - 1))],
            };
            Reply { status: 308, headers, body: Vec::new() }
        }

        fn serve(&self, stream: TcpStream, token: &str) {
            let bearer = format!("Bearer {token}");
            let allowed = |request: &Request| request.headers.get("authorization") == Some(&bearer);
            let refuse = |request: &Request| (!allowed(request)).then(|| refused(401, "authError"));
            self.server.serve(stream, refuse, |request| self.answer(request));
        }
    }

    /// The two parts of a multipart/related upload.
    fn parts(request: &Request) -> (Value, Vec<u8>) {
        let boundary = request.headers["content-type"].strip_prefix("multipart/related; boundary=").unwrap();
        let find = |text: &str, from: usize| {
            let text = text.as_bytes();
            request.body[from..].windows(text.len()).position(|part| part == text).unwrap() + from
        };
        assert!(request.body.starts_with(format!("--{boundary}\r\nContent-Type: application/json").as_bytes()));
        let metadata = find("\r\n\r\n", 0) + 4;
        let metadata_end = find(&format!("\r\n--{boundary}\r\nContent-Type: "), metadata);
        let content = find("\r\n\r\n", metadata_end + 2) + 4;
        let end = request.body.len() - format!("\r\n--{boundary}--\r\n").len();
        assert_eq!(&request.body[end..], format!("\r\n--{boundary}--\r\n").as_bytes());
        (serde_json::from_slice(&request.body[metadata..metadata_end]).unwrap(), request.body[content..end].to_vec())
    }

    struct Setup {
        drive: Arc<Drive>,
        files: GoogleDrive,
        tokens: Arc<FakeTokens>,
        waits: Arc<Mutex<Vec<Duration>>>,
        dir: tempfile::TempDir,
    }

    impl Setup {
        fn local(&self, content: &[u8]) -> std::path::PathBuf {
            let path = self.dir.path().join(format!("{}.md", self.drive.next()));
            fs::write(&path, content).unwrap();
            path
        }

        fn upload(&self, path: &str, content: &str, replaces: Option<&RemoteFile>) -> SyncResult<RemoteFile> {
            self.send(path, &self.local(content.as_bytes()), replaces)
        }

        fn send(&self, path: &str, from: &Path, replaces: Option<&RemoteFile>) -> SyncResult<RemoteFile> {
            self.send_or_go_on(path, from, replaces, &Unfinished::default())
        }

        fn send_or_go_on(
            &self,
            path: &str,
            from: &Path,
            replaces: Option<&RemoteFile>,
            unfinished: &Unfinished,
        ) -> SyncResult<RemoteFile> {
            let hash = self.files.local_hash(from).unwrap();
            let size = fs::metadata(from).unwrap().len() as usize;
            sending(&hash, size, unfinished, |sending| self.files.upload("top", path, from, time(), replaces, sending))
        }

        fn paths(&self) -> Vec<String> {
            self.files.list_files("top").unwrap().into_iter().map(|file| file.path).collect()
        }

        fn content(&self, id: &str) -> Vec<u8> {
            self.drive.files.lock().unwrap()[id].content.clone()
        }

        fn named(&self, name: &str) -> usize {
            self.drive.files.lock().unwrap().values().filter(|file| file.name == name).count()
        }
    }

    fn time() -> DateTime<Utc> {
        "2026-05-06T07:08:09.123Z".parse().unwrap()
    }

    fn google(address: &str, waits: &Arc<Mutex<Vec<Duration>>>) -> Arc<Google> {
        let hosts = Hosts {
            authorize: "https://accounts.google.com/o/oauth2/v2/auth".into(),
            token: format!("{address}/token"),
            api: address.to_owned(),
            local: true,
        };
        let waits = waits.clone();
        let pause = Box::new(move |wait| waits.lock().unwrap().push(wait));
        Arc::new(Google::new(key("client", Some("hush")), hosts, pause))
    }

    /// A Drive holding one synced folder, `top`.
    fn setup_with(drive: Drive, tokens: FakeTokens) -> Setup {
        let drive = Arc::new(drive);
        drive.add("top", "Notes", "my-drive", None);
        let server = drive.clone();
        let address = start(move |stream| server.serve(stream, TOKEN));
        drive.address.set(address.clone()).unwrap();
        let (tokens, waits) = (Arc::new(tokens), Arc::default());
        let files = GoogleDrive::new(google(&address, &waits), tokens.clone());
        Setup { drive, files, tokens, waits, dir: tempfile::tempdir().unwrap() }
    }

    fn setup() -> Setup {
        setup_with(Drive::default(), FakeTokens { renewed: AtomicUsize::new(1), dead: false })
    }

    #[test]
    fn lists_every_page_and_builds_paths() {
        let s = setup_with(Drive { page: 2, ..Drive::default() }, FakeTokens::default());
        let d = &s.drive;
        d.add("a1", "a", "top", None);
        d.add("a2", "a", "top", None);
        d.add("b", "b", "a2", None);
        d.add("f1", "one.md", "a1", Some("1"));
        d.add("f2", "one.md", "a2", Some("2"));
        d.add("f3", "deep.md", "b", Some("3"));
        d.add("f4", "top.md", "top", Some("4"));
        // Not below the synced folder, in the trash, or without content.
        d.add("other", "Other", "my-drive", None);
        d.add("f5", "elsewhere.md", "other", Some("5"));
        d.add("f6", "orphan.md", "unknown", Some("6"));
        d.add("gone", "gone", "top", None);
        d.edit("gone", |folder| folder.trashed = true);
        d.add("f7", "gone.md", "gone", Some("7"));
        d.add("doc", "A document", "top", Some(""));
        d.edit("doc", |file| file.mime = "application/vnd.google-apps.document".into());

        let files = s.files.list_files("top").unwrap();
        let found: Vec<_> = files.iter().map(|file| (file.path.as_str(), file.id.as_str())).collect();
        assert_eq!(found, [("a/b/deep.md", "f3"), ("a/one.md", "f1"), ("a/one.md", "f2"), ("top.md", "f4")]);
        assert_eq!(files[3].hash, hex(Sha256::digest("4")));
        assert_eq!(files[3].size, 1);
        assert_eq!(files[3].modified, "2026-01-02T03:04:05.678Z".parse::<DateTime<Utc>>().unwrap());
        assert!(d.server.count("GET /drive/v3/files") > 5);
        // A new file goes in the merged folder every computer picks.
        let made = s.upload("a/new.md", "n", None).unwrap();
        assert_eq!(d.files.lock().unwrap()[&made.id].parent, "a1");
    }

    #[test]
    fn a_slash_in_a_name_is_not_a_folder() {
        let setup = setup();
        setup.drive.add("sub", "a", "top", None);
        setup.drive.add("f1", "b.md", "sub", Some("1"));
        setup.drive.add("f2", "a/b.md", "top", Some("2"));
        assert_eq!(setup.paths(), ["a/b.md", "a\\b.md"]);
    }

    #[test]
    fn a_missing_file_is_told_apart_from_a_deleted_one() {
        let setup = setup();
        let drive = &setup.drive;
        drive.add("sub", "sub", "top", None);
        drive.add("other", "Other", "my-drive", None);
        drive.edit("other", |folder| folder.marks = json!({ FOLDER_MARK: "1" }));
        for (id, parent) in [("late", "sub"), ("web", "made-on-the-web"), ("moved", "other"), ("gone", "sub")] {
            drive.add(id, id, parent, Some("x"));
        }
        drive.edit("gone", |file| file.trashed = true);
        let kept = |id: &str| setup.files.is_kept("top", id).unwrap();
        assert!(kept("late") && kept("web"));
        assert!(!kept("moved") && !kept("gone") && !kept("never-was"));
        drive.edit("sub", |folder| folder.trashed = true);
        assert!(!kept("late"));
    }

    #[test]
    fn folders_in_a_circle_are_left_out() {
        let folder = |id: &str, parent: &str| {
            let parents = vec![parent.to_owned()];
            let meta = Meta { id: id.into(), name: id.into(), mime_type: FOLDER.into(), parents, ..Meta::default() };
            (id.to_owned(), meta)
        };
        let items = HashMap::from([folder("a", "b"), folder("b", "a"), folder("c", "a"), folder("d", "top")]);
        assert_eq!(tree("top", &items).unwrap().0, HashMap::from([("d".to_owned(), "d".to_owned())]));
    }

    #[test]
    fn a_failed_or_incomplete_page_is_an_error() {
        let s = setup();
        s.drive.server.fail("GET /drive/v3/files/top", Fault::Reply(refused(404, "notFound")));
        assert_eq!(s.files.list_files("top"), Err(SyncError::RemoteFolderMissing));

        let incomplete = json!({ "files": [], "incompleteSearch": true });
        let s = setup_with(Drive::default(), FakeTokens { renewed: AtomicUsize::new(1), dead: false });
        // The first request is for the folder itself.
        let meta = Reply::json(json!({ "id": "top", "mimeType": FOLDER }));
        s.drive.server.fail("GET /drive/v3/files/top", Fault::Reply(meta));
        s.drive.server.fail("GET /drive/v3/files", Fault::Reply(Reply::json(incomplete)));
        assert!(matches!(s.files.list_files("top"), Err(SyncError::Provider(_))));
    }

    #[test]
    fn a_trashed_synced_folder_is_missing_not_empty() {
        let s = setup();
        s.drive.edit("top", |folder| folder.trashed = true);
        assert_eq!(s.files.list_files("top"), Err(SyncError::RemoteFolderMissing));
        assert_eq!(s.files.list_files("nowhere"), Err(SyncError::RemoteFolderMissing));
        assert_eq!(s.upload("a/b.md", "x", None), Err(SyncError::RemoteFolderMissing));
        assert_eq!(s.upload("b.md", "x", None), Err(SyncError::RemoteFolderMissing));
    }

    #[test]
    fn makes_and_lists_synced_folders() {
        let s = setup();
        assert!(s.files.list_folders().unwrap().is_empty());
        let work = s.files.create_folder("work's \\ notes").unwrap();
        let again = s.files.create_folder("Archive").unwrap();
        let twin = s.files.create_folder("Archive").unwrap();
        assert_ne!(again.id, twin.id);
        assert_eq!(s.named("Glade"), 1);
        let names: Vec<_> = s.files.list_folders().unwrap().into_iter().map(|folder| folder.name).collect();
        assert_eq!(names, ["Archive", "Archive", "work's \\ notes"]);
        assert!(s.files.list_files(&work.id).unwrap().is_empty());
        s.drive.edit(&work.id, |folder| folder.trashed = true);
        assert_eq!(s.files.list_folders().unwrap().len(), 2);
    }

    #[test]
    fn uploads_downloads_updates_and_trashes() {
        let s = setup();
        let made = s.upload("a/b/note.md", "--hello\r\n\r\n", None).unwrap();
        assert_eq!((made.path.as_str(), made.size, made.modified), ("a/b/note.md", 11, time()));
        assert_eq!(made.hash, s.files.local_hash(&s.local(b"--hello\r\n\r\n")).unwrap());
        assert_eq!(s.files.list_files("top").unwrap(), [made.clone()]);
        assert_eq!(s.drive.files.lock().unwrap()[&made.id].mime, "text/markdown");

        let mut content = Vec::new();
        s.files.download(&made, &mut content).unwrap();
        assert_eq!(content, b"--hello\r\n\r\n");

        let updated = s.upload("a/b/note.md", "", Some(&made)).unwrap();
        assert_eq!((updated.id.as_str(), updated.size), (made.id.as_str(), 0));
        s.files.download(&updated, &mut Vec::new()).unwrap();

        s.files.trash(&updated).unwrap();
        assert!(s.paths().is_empty());
        s.files.trash(&RemoteFile { id: "never/there".into(), ..updated }).unwrap();
    }

    #[test]
    fn a_file_deleted_there_meanwhile_is_made_again() {
        let s = setup();
        let made = s.upload("note.md", "1", None).unwrap();
        s.drive.edit(&made.id, |file| file.trashed = true);
        let second = s.upload("note.md", "2", Some(&made)).unwrap();
        assert_ne!(second.id, made.id);
        s.drive.files.lock().unwrap().remove(&second.id);
        let third = s.upload("note.md", "3", Some(&second)).unwrap();
        assert_ne!(third.id, second.id);
        assert_eq!(s.files.list_files("top").unwrap(), [third]);
    }

    #[test]
    fn a_folder_deleted_there_meanwhile_is_made_again_for_the_next_file() {
        let s = setup();
        s.upload("a/1.md", "1", None).unwrap();
        let folder = s.drive.files.lock().unwrap().values().find(|file| file.name == "a").unwrap().id.clone();
        s.drive.edit(&folder, |folder| folder.trashed = true);
        assert!(matches!(s.upload("a/2.md", "2", None), Err(SyncError::File(_))));
        s.upload("a/2.md", "2", None).unwrap();
        assert_eq!(s.paths(), ["a/2.md"]);
    }

    #[test]
    fn large_files_go_up_in_chunks_and_resume() {
        let s = setup();
        let content: Vec<u8> = (0..2 * CHUNK as usize + 1234).map(|n| (n % 251) as u8).collect();
        let from = s.local(&content);
        s.drive.server.fail("PUT", Fault::Reply(refused(503, "backendError")));
        s.drive.server.fail("PUT", Fault::LostReply);
        let made = s.send("big.bin", &from, None).unwrap();
        assert_eq!(made.size, content.len() as u64);
        assert!(s.content(&made.id) == content);
        // Refused, asked (answer lost), asked, then the three chunks.
        assert_eq!(s.drive.server.count("PUT"), 6);

        // The first chunk arrives but its answer doesn't: it isn't sent again.
        s.drive.server.log.lock().unwrap().clear();
        s.drive.server.fail("PUT", Fault::LostReply);
        let same = s.send("big.bin", &from, Some(&made)).unwrap();
        assert_eq!((same.hash, s.drive.server.count("PUT")), (made.hash.clone(), 4));

        // The answer to the last chunk is lost.
        s.drive.server.log.lock().unwrap().clear();
        let small = s.local(&content[..ONE_REQUEST as usize + 1]);
        s.drive.server.fail("PUT", Fault::LostReply);
        let updated = s.send("other.bin", &small, None).unwrap();
        assert_eq!(updated.size, ONE_REQUEST + 1);
        assert_eq!((s.named("other.bin"), s.drive.server.count("PUT")), (1, 2));

        // Google forgot the session: it starts over, here as a new version.
        s.drive.server.fail("PUT", Fault::Reply(refused(404, "notFound")));
        let version = s.send("big.bin", &small, Some(&made)).unwrap();
        assert_eq!((version.id, version.size), (made.id, ONE_REQUEST + 1));
    }

    #[test]
    fn a_large_upload_that_was_cut_off_goes_on_after_a_restart() {
        let s = setup();
        let content: Vec<u8> = (0..2 * CHUNK as usize + 1234).map(|n| (n % 251) as u8).collect();
        let from = s.local(&content);
        let note = s.dir.path().join("uploads.json");
        let open = || Unfinished::open(note.clone(), Utc::now());
        let sent = |s: &Setup| s.drive.server.log.lock().unwrap().iter().filter(|line| line.starts_with("PUT")).count();
        let offline = |s: &Setup| {
            // The first chunk arrives, and then nothing does.
            s.drive.server.fail("PUT", Fault::LostReply);
            (1..TRIES).for_each(|_| s.drive.server.fail("PUT", Fault::Reply(refused(503, "backendError"))));
        };
        offline(&s);
        assert!(matches!(s.send_or_go_on("big.bin", &from, None, &open()), Err(SyncError::Network(_))));
        assert!(note.exists());
        let before = sent(&s);
        let made = s.send_or_go_on("big.bin", &from, None, &open()).unwrap();
        assert!(s.content(&made.id) == content);
        // Asked how much there is, then the two chunks left.
        assert_eq!((sent(&s) - before, s.drive.server.count("POST /upload")), (3, 1));
        assert!(!note.exists());

        // One that did finish, though Glade never heard, isn't taken for the file once that is gone.
        offline(&s);
        assert!(s.send_or_go_on("twice.bin", &from, None, &open()).is_err());
        let kept = fs::read(&note).unwrap();
        let first = s.send_or_go_on("twice.bin", &from, None, &open()).unwrap();
        s.drive.edit(&first.id, |file| file.trashed = true);
        fs::write(&note, kept).unwrap();
        let second = s.send_or_go_on("twice.bin", &from, None, &open()).unwrap();
        assert_ne!(second.id, first.id);
        assert!(!note.exists());

        // Another content doesn't go on with it, and neither does one Google forgot.
        offline(&s);
        assert!(s.send_or_go_on("third.bin", &from, None, &open()).is_err());
        let other = s.local(&vec![7; content.len()]);
        let made = s.send_or_go_on("third.bin", &other, None, &open()).unwrap();
        assert!(s.content(&made.id) == vec![7; content.len()]);
        s.drive.sessions.lock().unwrap().clear();
        let made = s.send_or_go_on("third.bin", &from, None, &open()).unwrap();
        assert!(s.content(&made.id) == content);
    }

    #[test]
    fn a_refusal_before_all_of_a_file_was_sent_is_heard() {
        let address = start(|mut stream: TcpStream| {
            let mut head = [0; 1024];
            let _ = stream.read(&mut head);
            let body = json!({ "error": { "errors": [{ "reason": "storageQuotaExceeded" }] } }).to_string();
            let head = format!("HTTP/1.1 403 X\r\nConnection: close\r\nContent-Length: {}\r\n\r\n", body.len());
            let _ = stream.write_all((head + &body).as_bytes());
            thread::sleep(Duration::from_millis(300));
        });
        let files = GoogleDrive::new(google(&address, &Arc::default()), Arc::new(FakeTokens::default()));
        let file = tempfile::NamedTempFile::new().unwrap();
        fs::write(file.path(), vec![0; ONE_REQUEST as usize]).unwrap();
        let old = RemoteFile { id: "x".into(), path: "a".into(), hash: "".into(), size: 0, modified: time() };
        let result = sending("", ONE_REQUEST as usize, &Unfinished::default(), |sending| {
            files.upload("top", "a", file.path(), time(), Some(&old), sending)
        });
        assert_eq!(result, Err(SyncError::StorageFull));
    }

    #[test]
    fn a_pause_cuts_off_a_large_upload_and_keeps_its_place() {
        // Takes the content slowly enough to be paused in the middle of it.
        let received = Arc::new(AtomicU64::new(0));
        let count = received.clone();
        let address: Arc<OnceLock<String>> = Arc::default();
        let own = address.clone();
        let started = start(move |mut stream: TcpStream| {
            let mut buffer = vec![0; 64 * 1024];
            let read = stream.read(&mut buffer).unwrap_or(0);
            if buffer[..read].starts_with(b"PATCH") {
                let head = format!("Location: {}/session\r\n", own.get().unwrap());
                let _ = stream.write_all(format!("HTTP/1.1 200 X\r\nConnection: close\r\n{head}Content-Length: 2\r\n\r\n{{}}").as_bytes());
                return;
            }
            while let Ok(read @ 1..) = stream.read(&mut buffer) {
                count.fetch_add(read as u64, Ordering::Relaxed);
                thread::sleep(Duration::from_millis(5));
            }
        });
        address.set(started.clone()).unwrap();
        let files = GoogleDrive::new(google(&started, &Arc::default()), Arc::new(FakeTokens::default()));
        let file = tempfile::NamedTempFile::new().unwrap();
        fs::write(file.path(), vec![0; CHUNK as usize]).unwrap();
        let old = RemoteFile { id: "x".into(), path: "a".into(), hash: "".into(), size: 0, modified: time() };
        let (all, cancel, unfinished) = (Arc::default(), Arc::default(), Unfinished::default());
        let sent = Meter::new(&all, CHUNK, &cancel);
        let sending = Sending { hash: "h", sent: &sent, unfinished: &unfinished };
        thread::scope(|scope| {
            scope.spawn(|| {
                while received.load(Ordering::Relaxed) < 500_000 {
                    thread::sleep(Duration::from_millis(1));
                }
                cancel.store(true, Ordering::Relaxed);
            });
            let result = files.upload("top", "a", file.path(), time(), Some(&old), &sending);
            assert_eq!(result, Err(SyncError::Cancelled));
        });
        assert!(all.load(Ordering::Relaxed) < CHUNK);
        let key = Target::Version { id: "x".into() }.key(&json!({ "modifiedTime": "2026-05-06T07:08:09.123Z" }), "h");
        assert_eq!(unfinished.get::<String>(&key), Some(format!("{started}/session")));
    }

    #[test]
    fn chunks_only_go_to_google() {
        let s = setup();
        let elsewhere = |address: &str| Reply { headers: vec![("Location", address.into())], ..Reply::json(json!({})) };
        s.drive.server.fail("POST /upload", Fault::Reply(elsewhere("https://googleapis.com.evil.test/x")));
        let from = s.local(&vec![0; ONE_REQUEST as usize + 1]);
        let result = s.send("big.bin", &from, None);
        assert!(matches!(result, Err(SyncError::Provider(_))));
        assert_eq!(s.drive.server.count("PUT"), 0);

        let strict = GoogleDrive::new(
            Arc::new(Google::new(key("c", None), Hosts::google(), Box::new(|_| {}))),
            Arc::new(FakeTokens::default()),
        );
        assert!(strict.session("https://www.googleapis.com/upload/drive/v3/files?upload_id=x").is_some());
        for bad in ["http://www.googleapis.com/x", "https://evilgoogleapis.com/x", "http://127.0.0.1/x", "x"] {
            assert!(strict.session(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn a_download_that_doesnt_match_is_refused() {
        let s = setup();
        let made = s.upload("note.md", "hello", None).unwrap();
        for changed in ["jello", "hell", "hello there"] {
            s.drive.edit(&made.id, |file| file.content = changed.into());
            assert!(matches!(s.files.download(&made, &mut Vec::new()), Err(SyncError::File(_))), "{changed}");
        }
        s.drive.files.lock().unwrap().remove(&made.id);
        assert!(matches!(s.files.download(&made, &mut Vec::new()), Err(SyncError::File(_))));
    }

    #[test]
    fn an_interrupted_download_goes_on_where_it_stopped() {
        let s = setup();
        let made = s.upload("note.md", "hello world", None).unwrap();
        s.drive.server.fail("GET /drive/v3/files/id", Fault::Cut(4));
        let mut content = Vec::new();
        s.files.download(&made, &mut content).unwrap();
        assert_eq!(content, b"hello world");
    }

    #[test]
    fn a_turned_down_token_is_renewed_once() {
        let s = setup_with(Drive::default(), FakeTokens::default());
        assert!(s.paths().is_empty());
        assert_eq!(s.tokens.renewed.load(Ordering::Relaxed), 1);
        assert!(s.waits.lock().unwrap().is_empty());

        let s = setup_with(Drive::default(), FakeTokens { dead: true, ..FakeTokens::default() });
        assert_eq!(s.files.list_files("top"), Err(SyncError::SignedOut));
        assert_eq!(s.drive.server.count("GET"), 2);
    }

    #[test]
    fn waits_longer_each_time_when_google_is_busy() {
        let s = setup();
        let mut slow = refused(429, "rateLimitExceeded");
        slow.headers.push(("Retry-After", "7".into()));
        s.drive.server.fail("GET", Fault::Reply(slow));
        s.drive.server.fail("GET", Fault::Reply(refused(403, "userRateLimitExceeded")));
        s.drive.server.fail("GET", Fault::Reply(refused(503, "")));
        let mut forever = refused(500, "");
        forever.headers.push(("Retry-After", "86400".into()));
        s.drive.server.fail("GET", Fault::Reply(forever));
        assert!(s.paths().is_empty());
        let waits = s.waits.lock().unwrap().clone();
        assert_eq!(waits[0], Duration::from_secs(7));
        assert!((2..=3).contains(&waits[1].as_secs()) && (4..=5).contains(&waits[2].as_secs()), "{waits:?}");
        assert_eq!(waits[3], LONGEST_WAIT);

        for _ in 0..TRIES {
            s.drive.server.fail("GET", Fault::Reply(refused(500, "")));
        }
        assert!(matches!(s.files.list_files("top"), Err(SyncError::Network(_))));
    }

    #[test]
    fn full_storage_and_refused_files_are_told_apart() {
        let s = setup();
        s.drive.server.fail("POST /upload", Fault::Reply(refused(403, "storageQuotaExceeded")));
        assert_eq!(s.upload("a.md", "a", None), Err(SyncError::StorageFull));
        s.drive.server.fail("POST /upload", Fault::Reply(refused(403, "insufficientFilePermissions")));
        let error = s.upload("a.md", "a", None).unwrap_err();
        assert!(matches!(error, SyncError::File(_)) && !error.ends_pass());
        s.drive.server.fail("PATCH", Fault::Reply(refused(403, "insufficientFilePermissions")));
        let file = RemoteFile { id: "top".into(), path: "".into(), hash: "".into(), size: 0, modified: time() };
        assert!(matches!(s.files.trash(&file), Err(SyncError::File(_))));
        assert!(s.waits.lock().unwrap().is_empty());
    }

    #[test]
    fn a_lost_answer_doesnt_make_a_second_file() {
        let s = setup();
        s.drive.server.fail("POST /upload", Fault::LostReply);
        s.drive.server.fail("POST /drive", Fault::LostReply);
        let made = s.upload("a/note.md", "hello", None).unwrap();
        assert_eq!((s.named("note.md"), s.named("a")), (1, 1));
        assert_eq!(s.files.list_files("top").unwrap(), [made]);
        assert_eq!(s.waits.lock().unwrap().len(), 2);
    }

    #[test]
    fn uploads_at_the_same_time_make_a_folder_once() {
        let s = setup();
        thread::scope(|scope| {
            for n in 0..8 {
                let s = &s;
                scope.spawn(move || s.upload(&format!("a/b/{n}.md"), "x", None).unwrap());
            }
        });
        assert_eq!((s.named("a"), s.named("b")), (1, 1));
        assert_eq!(s.paths().len(), 8);
    }

    #[test]
    fn a_listing_that_lags_behind_is_corrected() {
        let s = setup();
        let made = s.upload("a/note.md", "hello", None).unwrap();
        // Neither the new folder nor the new file is listed yet.
        for file in s.drive.files.lock().unwrap().values_mut() {
            file.unlisted = true;
        }
        assert_eq!(s.files.list_files("top").unwrap(), [made.clone()]);
        // Deleted somewhere else since.
        s.drive.edit(&made.id, |file| file.trashed = true);
        assert!(s.paths().is_empty());
        // Once the listing agrees, nothing more is asked for.
        for file in s.drive.files.lock().unwrap().values_mut() {
            file.unlisted = false;
        }
        assert!(s.paths().is_empty());
        s.drive.server.log.lock().unwrap().clear();
        assert!(s.paths().is_empty());
        assert_eq!(s.drive.server.count("GET"), 2);
    }

    // Sign-in

    #[test]
    fn authorize_url_asks_for_pkce_offline_access_and_only_glades_files() {
        let google = google("http://127.0.0.1:1", &Arc::default());
        let url = Url::parse(&GoogleAuth(google).authorize_url("http://127.0.0.1:5000", "chal", "st")).unwrap();
        assert_eq!((url.host_str(), url.path()), (Some("accounts.google.com"), "/o/oauth2/v2/auth"));
        let pairs: HashMap<_, _> = url.query_pairs().into_owned().collect();
        for (key, value) in [
            ("client_id", "client"),
            ("redirect_uri", "http://127.0.0.1:5000"),
            ("response_type", "code"),
            ("scope", "https://www.googleapis.com/auth/drive.file"),
            ("code_challenge", "chal"),
            ("code_challenge_method", "S256"),
            ("state", "st"),
            ("access_type", "offline"),
            ("prompt", "consent"),
        ] {
            assert_eq!(pairs[key], value);
        }
        assert!(!url.as_str().contains("hush"));
    }

    fn reply(body: Value) -> TokenReply {
        serde_json::from_value(body).unwrap()
    }

    #[test]
    fn reads_a_token_exchange() {
        let scope = format!("openid {SCOPE}");
        let body = json!({ "access_token": "A", "expires_in": 3599, "refresh_token": "R", "scope": scope });
        let tokens = tokens_from(reply(body)).unwrap();
        assert_eq!((tokens.access.token.as_str(), tokens.access.expires_in, tokens.refresh.as_str()), ("A", 3599, "R"));
        let unticked = json!({ "access_token": "A", "expires_in": 1, "refresh_token": "R", "scope": "openid" });
        assert_eq!(tokens_from(reply(unticked)), Err(SyncError::Denied));
        let short = json!({ "access_token": "A", "expires_in": 1, "scope": SCOPE });
        assert!(matches!(tokens_from(reply(short)), Err(SyncError::Provider(_))));
    }

    #[test]
    fn refusals_become_errors_the_user_can_act_on() {
        let error = |status, body: &str| refusal(status, None, body).error;
        assert_eq!(error(400, r#"{"error":"invalid_grant","error_description":"Expired"}"#), SyncError::SignedOut);
        assert_eq!(
            error(400, r#"{"error":"invalid_request","error_description":"client_secret is missing."}"#),
            SyncError::NotConfigured("Google Drive")
        );
        assert_eq!(error(401, r#"{"error":"invalid_client"}"#), SyncError::BadKeys("Google Drive"));
        assert_eq!(error(401, "<html>"), SyncError::SignedOut);
        assert_eq!(error(400, "<html>"), SyncError::Provider("HTTP 400".into()));
        assert!(matches!(error(502, "<html>"), SyncError::Network(_)));
        // Nothing but a plain word from the reply is shown.
        assert_eq!(error(400, r#"{"error":"see https://x.test/?token=1"}"#), SyncError::Provider("HTTP 400".into()));
    }

    #[test]
    fn signs_in_and_refreshes_over_http() {
        let seen: Arc<Mutex<Vec<(String, HashMap<String, String>)>>> = Arc::default();
        let log = seen.clone();
        let address = start(move |mut stream| {
            let request = read_request(&stream).unwrap();
            let form: HashMap<String, String> =
                Url::parse(&format!("http://x/?{}", String::from_utf8_lossy(&request.body)))
                    .unwrap()
                    .query_pairs()
                    .into_owned()
                    .collect();
            let (status, body) = match (request.path.as_str(), form.get("grant_type").map(String::as_str)) {
                ("/token", Some("authorization_code")) if form["code"] == "used" => {
                    (400, json!({ "error": "invalid_grant" }))
                }
                ("/token", Some("authorization_code")) => {
                    (200, json!({ "access_token": "A", "expires_in": 9, "refresh_token": "R", "scope": SCOPE }))
                }
                ("/token", _) if form["refresh_token"] == "R" => (200, json!({ "access_token": "B", "expires_in": 9 })),
                ("/token", _) => (400, json!({ "error": "invalid_grant" })),
                _ => {
                    assert_eq!(request.headers["authorization"], "Bearer A");
                    let user = json!({ "displayName": "Ann", "emailAddress": "ann@example.test", "permissionId": "7" });
                    (200, json!({ "user": user }))
                }
            };
            log.lock().unwrap().push((request.path, form));
            let body = body.to_string();
            let length = body.len();
            write!(stream, "HTTP/1.1 {status} X\r\nConnection: close\r\nContent-Length: {length}\r\n\r\n{body}").unwrap();
        });
        let auth = GoogleAuth(google(&address, &Arc::default()));
        assert_eq!(auth.exchange("code", "verifier", "http://127.0.0.1:1").unwrap().refresh, "R");
        assert_eq!(auth.exchange("used", "v", "http://127.0.0.1:1"), Err(SyncError::InvalidCallback));
        let account = Account { id: "7".into(), name: "Ann".into(), email: "ann@example.test".into() };
        assert_eq!(auth.account("A").unwrap(), account);
        assert_eq!(auth.refresh("R").unwrap().token, "B");
        assert_eq!(auth.refresh("dead"), Err(SyncError::SignedOut));
        let seen = seen.lock().unwrap();
        let (_, form) = &seen[0];
        assert_eq!((form["client_secret"].as_str(), form["code_verifier"].as_str()), ("hush", "verifier"));
    }

    #[test]
    fn without_a_connection_it_says_so() {
        let waits = Arc::default();
        let free = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
        let auth = GoogleAuth(google(&format!("http://{free}"), &waits));
        assert_eq!(auth.refresh("R"), Err(SyncError::Network("no connection".into())));
        assert_eq!(waits.lock().unwrap().len(), OFFLINE_TRIES as usize - 1);
        // A code works once, so it isn't sent again.
        assert!(auth.exchange("c", "v", "r").is_err());
        assert_eq!(waits.lock().unwrap().len(), OFFLINE_TRIES as usize - 1);
    }

    #[test]
    fn query_text_is_escaped() {
        assert_eq!(quoted(r"it's \ here"), r"'it\'s \\ here'");
    }

    #[test]
    fn empty_settings_count_as_missing() {
        assert_eq!(setting("GLADE_TEST_UNSET", None), None);
        assert_eq!(setting("GLADE_TEST_UNSET", Some(" ")), None);
        assert_eq!(setting("GLADE_TEST_UNSET", Some("id")).as_deref(), Some("id"));
    }
}
