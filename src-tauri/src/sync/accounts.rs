//! Connected accounts: sign in, sign out, and a provider with a working access token.
//! One account at a time: connecting another service replaces the one before.

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use serde::de::DeserializeOwned;
use serde::Serialize;

use super::error::{SyncError, SyncResult};
use super::keys::{Keys, OwnKey};
use super::oauth::{random_token, Loopback, Pkce};
use super::provider::{AccessToken, Account, AuthProvider, ProviderKind, SyncProvider};
use super::secrets::{KeyringStore, SecretStore};
use super::{dropbox, google_drive};

/// An abandoned sign-in ends after this.
pub const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(5 * 60);
/// An access token is refreshed this long before it expires.
const EXPIRY_MARGIN: Duration = Duration::from_secs(5 * 60);

/// Where a provider gets its access token. It belongs to one sign-in: after a disconnect it only
/// says `SignedOut`, so a pass still running can't go on in another account.
pub trait TokenSource: Send + Sync {
    /// A token that should work, refreshed when it is about to expire.
    fn token(&self) -> SyncResult<String>;
    /// A new one, after the service turned `rejected` down.
    fn renew(&self, rejected: &str) -> SyncResult<String>;
}

/// A service Glade has keys for.
pub struct Service {
    pub auth: Arc<dyn AuthProvider>,
    pub files: Box<dyn Fn(Arc<dyn TokenSource>) -> Arc<dyn SyncProvider> + Send + Sync>,
}

/// The service with someone's own key, or without one as this build is set up for it, if it is.
type Services = Box<dyn Fn(ProviderKind, Option<OwnKey>) -> Option<Service> + Send + Sync>;

pub struct Accounts {
    file: PathBuf,
    secrets: Arc<dyn SecretStore>,
    keys: Keys,
    make: Services,
    services: Mutex<HashMap<ProviderKind, Arc<Service>>>,
    /// As in the file, by provider id. Held while an account is saved or removed. Ids this version
    /// doesn't know are kept.
    saved: Mutex<BTreeMap<String, Account>>,
    /// Only held briefly, so asking for an account never waits for the keyring or the network.
    connected: Mutex<HashMap<ProviderKind, Connection>>,
}

struct Connection {
    account: Account,
    /// `None` when there are no keys for the service.
    live: Option<(Arc<Session>, Arc<dyn SyncProvider>)>,
}

/// One sign-in, and its current access token.
struct Session {
    key: String,
    auth: Arc<dyn AuthProvider>,
    secrets: Arc<dyn SecretStore>,
    /// Held during a refresh, so threads that need one at the same time share it.
    access: Mutex<Option<Cached>>,
    ended: AtomicBool,
}

struct Cached {
    token: String,
    valid_until: Instant,
}

impl From<AccessToken> for Cached {
    fn from(access: AccessToken) -> Self {
        let valid_for = Duration::from_secs(access.expires_in).saturating_sub(EXPIRY_MARGIN);
        Self { token: access.token, valid_until: Instant::now() + valid_for }
    }
}

impl Session {
    fn working_token(&self, rejected: Option<&str>) -> SyncResult<String> {
        let mut access = lock(&self.access);
        if self.ended.load(Ordering::SeqCst) {
            return Err(SyncError::SignedOut);
        }
        if let Some(cached) = &*access {
            if cached.valid_until > Instant::now() && rejected != Some(&cached.token) {
                return Ok(cached.token.clone());
            }
        }
        let refresh = self.secrets.get(&self.key)?.ok_or(SyncError::SignedOut)?;
        let fresh = Cached::from(self.auth.refresh(&refresh)?);
        if self.ended.load(Ordering::SeqCst) {
            return Err(SyncError::SignedOut);
        }
        let token = fresh.token.clone();
        *access = Some(fresh);
        Ok(token)
    }
}

impl TokenSource for Session {
    fn token(&self) -> SyncResult<String> {
        self.working_token(None)
    }

    fn renew(&self, rejected: &str) -> SyncResult<String> {
        self.working_token(Some(rejected))
    }
}

impl Accounts {
    /// The real one: Glade's config folder, the system keyring and the real services.
    pub fn open() -> SyncResult<Self> {
        let config = crate::config::get_config_dir().map_err(|e| SyncError::Local(e.to_string()))?;
        let make: Services = Box::new(|kind, own| match kind {
            ProviderKind::GoogleDrive => google_drive::service(own),
            ProviderKind::Dropbox => dropbox::service(own),
        });
        Self::with(&config.join("sync"), Arc::new(KeyringStore::new()), make)
    }

    /// `dir` holds the account list. Tests bring their own secrets and services.
    pub fn with(dir: &Path, secrets: Arc<dyn SecretStore>, make: Services) -> SyncResult<Self> {
        let file = dir.join("accounts.json");
        let saved: BTreeMap<String, Account> = load(&file, "the list of connected accounts")?;
        let keys = Keys::open(dir, secrets.clone())?;
        let (services, connected) = (Mutex::default(), Mutex::default());
        let accounts = Self { file, secrets, keys, make, services, saved: Mutex::default(), connected };
        for kind in ProviderKind::ALL {
            accounts.make_service(kind);
            if let Some(account) = saved.get(kind.id()) {
                lock(&accounts.connected).insert(kind, accounts.connection(kind, account.clone(), None));
            }
        }
        *lock(&accounts.saved) = saved;
        Ok(accounts)
    }

    fn connection(&self, kind: ProviderKind, account: Account, access: Option<AccessToken>) -> Connection {
        let live = self.service(kind).ok().map(|service| {
            let session = Arc::new(Session {
                key: secret_key(kind, &account),
                auth: service.auth.clone(),
                secrets: self.secrets.clone(),
                access: Mutex::new(access.map(Cached::from)),
                ended: AtomicBool::new(false),
            });
            let files = (service.files)(session.clone());
            (session, files)
        });
        Connection { account, live }
    }

    fn make_service(&self, kind: ProviderKind) {
        let service = (self.make)(kind, self.keys.get(kind));
        let mut services = lock(&self.services);
        match service {
            Some(service) => services.insert(kind, Arc::new(service)),
            None => services.remove(&kind),
        };
    }

    fn service(&self, kind: ProviderKind) -> SyncResult<Arc<Service>> {
        lock(&self.services).get(&kind).cloned().ok_or(SyncError::NotConfigured(kind.name()))
    }

    /// Whether there are keys to connect to the service with.
    pub fn is_configured(&self, kind: ProviderKind) -> bool {
        lock(&self.services).contains_key(&kind)
    }

    /// The client id of the user's own key, if they gave one.
    pub fn own_key(&self, kind: ProviderKind) -> Option<String> {
        self.keys.id(kind)
    }

    /// Use the user's own key from now on, or with `None` the one of this build. A connected account
    /// stays, but with the key of another app it has to be signed in to again.
    pub fn set_key(&self, kind: ProviderKind, key: Option<(&str, &str)>) -> SyncResult<()> {
        let saved = lock(&self.saved);
        match key {
            Some((id, secret)) => self.keys.set(kind, id, secret)?,
            None => self.keys.remove(kind)?,
        }
        self.make_service(kind);
        if let Some(account) = saved.get(kind.id()) {
            let connection = self.connection(kind, account.clone(), None);
            let old = lock(&self.connected).insert(kind, connection);
            old.iter().for_each(end);
        }
        Ok(())
    }

    pub fn account(&self, kind: ProviderKind) -> Option<Account> {
        lock(&self.connected).get(&kind).map(|connection| connection.account.clone())
    }

    /// Sign in through the browser. Only once that worked, it replaces the account connected before,
    /// also one of another service. Blocks until it is done, cancelled or out of time.
    pub fn connect(
        &self,
        kind: ProviderKind,
        open: &dyn Fn(&str) -> SyncResult<()>,
        cancel: &AtomicBool,
        timeout: Duration,
    ) -> SyncResult<Account> {
        let auth = self.service(kind)?.auth.clone();
        let pkce = Pkce::new()?;
        let state = random_token(16)?;
        let loopback = Loopback::bind(auth.redirect_ports(), auth.redirect_path())?;
        let redirect_uri = loopback.redirect_uri();

        open(&auth.authorize_url(&redirect_uri, &pkce.challenge, &state))?;
        let (code, tab) = loopback.wait(&state, cancel, timeout)?;

        // A sign-in that fails from here on is not revoked either, as in `disconnect`.
        let tokens = auth.exchange(&code, &pkce.verifier, &redirect_uri)?;
        let account = auth.account(&tokens.access.token)?;
        if cancel.load(Ordering::Relaxed) {
            return Err(SyncError::Cancelled);
        }
        self.keep(kind, &account, &tokens.refresh, tokens.access)?;
        tab.connected();
        Ok(account)
    }

    fn keep(&self, kind: ProviderKind, account: &Account, refresh: &str, access: AccessToken) -> SyncResult<()> {
        let mut saved = lock(&self.saved);
        let key = secret_key(kind, account);
        let was_listed = saved.get(kind.id()).is_some_and(|old| old.id == account.id);
        let replaced = ProviderKind::ALL.into_iter().filter_map(|other| Some(secret_key(other, saved.get(other.id())?)));
        let replaced: Vec<String> = replaced.filter(|old| *old != key).collect();

        // The token first: an account in the list without one would look connected but fail.
        self.secrets.set(&key, refresh)?;
        let mut list = saved.clone();
        list.retain(|id, _| ProviderKind::ALL.iter().all(|other| other.id() != id));
        list.insert(kind.id().to_owned(), account.clone());
        if let Err(error) = save(&self.file, &list, ACCOUNT) {
            // The same account's older sign-in is still listed and needs the entry.
            if !was_listed {
                let _ = self.secrets.delete(&key);
            }
            return Err(error);
        }
        *saved = list;
        let connection = self.connection(kind, account.clone(), Some(access));
        let old = std::mem::replace(&mut *lock(&self.connected), HashMap::from([(kind, connection)]));
        old.values().for_each(end);
        for key in replaced {
            let _ = self.secrets.delete(&key);
        }
        Ok(())
    }

    /// Forget the sign-in on this computer. It is not revoked at the service: Google ends every
    /// sign-in of the account with it, which would stop the user's other computers from syncing.
    pub fn disconnect(&self, kind: ProviderKind) -> SyncResult<()> {
        let mut saved = lock(&self.saved);
        let mut list = saved.clone();
        let Some(account) = list.remove(kind.id()) else {
            return Ok(());
        };
        save(&self.file, &list, ACCOUNT)?;
        *saved = list;
        let old = lock(&self.connected).remove(&kind);
        old.iter().for_each(end);
        self.secrets.delete(&secret_key(kind, &account))
    }

    /// The connected account's files. `SignedOut` when none is connected.
    pub fn provider(&self, kind: ProviderKind) -> SyncResult<Arc<dyn SyncProvider>> {
        self.service(kind)?;
        let connected = lock(&self.connected);
        let live = connected.get(&kind).and_then(|connection| connection.live.as_ref());
        live.map(|(_, files)| files.clone()).ok_or(SyncError::SignedOut)
    }
}

fn end(connection: &Connection) {
    if let Some((session, _)) = &connection.live {
        session.ended.store(true, Ordering::SeqCst);
    }
}

/// Also the entry's name in the keyring.
fn secret_key(kind: ProviderKind, account: &Account) -> String {
    format!("{}:{}", kind.id(), account.id)
}

/// A panic elsewhere leaves nothing half-changed behind these locks.
pub(super) fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// What `save` calls one.
const ACCOUNT: &str = "the connected account";

/// A file that can't be understood counts as empty: connecting again writes a new one.
pub(super) fn load<T: DeserializeOwned>(file: &Path, what: &str) -> SyncResult<BTreeMap<String, T>> {
    match fs::read_to_string(file) {
        Ok(text) => Ok(serde_json::from_str(&text).unwrap_or_default()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(BTreeMap::new()),
        Err(_) => Err(SyncError::Local(format!("Couldn't read {what}"))),
    }
}

pub(super) fn save<T: Serialize>(file: &Path, list: &BTreeMap<String, T>, what: &str) -> SyncResult<()> {
    let write = || -> std::io::Result<()> {
        if let Some(dir) = file.parent() {
            fs::create_dir_all(dir)?;
        }
        let temporary = file.with_extension("json.tmp");
        let mut out = fs::File::create(&temporary)?;
        out.write_all(serde_json::to_string_pretty(list)?.as_bytes())?;
        out.sync_all()?;
        fs::rename(&temporary, file)
    };
    write().map_err(|_| SyncError::Local(format!("Couldn't save {what}")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::oauth::challenge_for;
    use crate::sync::provider::{RemoteFile, RemoteFolder, Tokens};
    use crate::sync::secrets::MemoryStore;
    use chrono::{DateTime, Utc};
    use reqwest::Url;
    use std::io::Read;
    use std::net::{Ipv4Addr, TcpStream};
    use std::sync::atomic::AtomicUsize;
    use std::thread;

    const KIND: ProviderKind = ProviderKind::GoogleDrive;

    /// Behaves like a service's sign-in, on whatever port the loopback listener gets.
    struct FakeAuth {
        account: Mutex<&'static str>,
        expires_in: u64,
        refreshes: AtomicUsize,
        offline: AtomicBool,
        rejected: AtomicBool,
    }

    impl Default for FakeAuth {
        fn default() -> Self {
            Self {
                account: Mutex::new("ann"),
                expires_in: 3600,
                refreshes: AtomicUsize::new(0),
                offline: AtomicBool::new(false),
                rejected: AtomicBool::new(false),
            }
        }
    }

    impl AuthProvider for FakeAuth {
        fn redirect_ports(&self) -> &'static [u16] {
            &[0]
        }
        fn authorize_url(&self, redirect_uri: &str, challenge: &str, state: &str) -> String {
            let query = [("redirect_uri", redirect_uri), ("code_challenge", challenge), ("state", state)];
            Url::parse_with_params("https://fake.test/authorize", query).unwrap().into()
        }
        fn exchange(&self, code: &str, verifier: &str, _: &str) -> SyncResult<Tokens> {
            // The code carries the challenge, as a real server would remember it.
            if challenge_for(verifier) != code {
                return Err(SyncError::InvalidCallback);
            }
            let access = AccessToken { token: "access-0".into(), expires_in: self.expires_in };
            Ok(Tokens { access, refresh: format!("refresh-{}", self.account.lock().unwrap()) })
        }
        fn refresh(&self, refresh: &str) -> SyncResult<AccessToken> {
            assert!(refresh.starts_with("refresh-"));
            thread::sleep(Duration::from_millis(20));
            if self.offline.load(Ordering::Relaxed) {
                return Err(SyncError::Network("no connection".into()));
            }
            if self.rejected.load(Ordering::Relaxed) {
                return Err(SyncError::SignedOut);
            }
            let n = self.refreshes.fetch_add(1, Ordering::Relaxed) + 1;
            Ok(AccessToken { token: format!("access-{n}"), expires_in: self.expires_in })
        }
        fn account(&self, _: &str) -> SyncResult<Account> {
            let id = *self.account.lock().unwrap();
            Ok(Account { id: id.into(), name: id.to_uppercase(), email: format!("{id}@example.test") })
        }
    }

    /// Reports its token as a folder. Creating one renews the token named.
    struct FakeFiles(Arc<dyn TokenSource>);

    impl SyncProvider for FakeFiles {
        fn local_hash(&self, _: &Path) -> std::io::Result<String> {
            unimplemented!()
        }
        fn list_folders(&self) -> SyncResult<Vec<RemoteFolder>> {
            Ok(vec![RemoteFolder { id: self.0.token()?, name: String::new() }])
        }
        fn create_folder(&self, rejected: &str) -> SyncResult<RemoteFolder> {
            Ok(RemoteFolder { id: self.0.renew(rejected)?, name: String::new() })
        }
        fn list_files(&self, _: &str) -> SyncResult<Vec<RemoteFile>> {
            unimplemented!()
        }
        fn download(&self, _: &RemoteFile, _: &mut dyn Write) -> SyncResult<()> {
            unimplemented!()
        }
        fn upload(
            &self,
            _: &str,
            _: &str,
            _: &Path,
            _: DateTime<Utc>,
            _: Option<&RemoteFile>,
            _: &crate::sync::uploads::Sending,
        ) -> SyncResult<RemoteFile> {
            unimplemented!()
        }
        fn is_kept(&self, _: &str, _: &str) -> SyncResult<bool> {
            unimplemented!()
        }
        fn trash(&self, _: &RemoteFile) -> SyncResult<()> {
            unimplemented!()
        }
    }

    fn token(files: &Arc<dyn SyncProvider>) -> SyncResult<String> {
        Ok(files.list_folders()?.remove(0).id)
    }

    fn service(auth: &Arc<FakeAuth>) -> Service {
        Service { auth: auth.clone(), files: Box::new(|tokens| Arc::new(FakeFiles(tokens)) as Arc<dyn SyncProvider>) }
    }

    fn open(dir: &Path, auth: &Arc<FakeAuth>, secrets: &Arc<MemoryStore>) -> Accounts {
        let auth = auth.clone();
        let make: Services = Box::new(move |kind, _| (kind == KIND).then(|| service(&auth)));
        Accounts::with(dir, secrets.clone(), make).unwrap()
    }

    /// Plays the browser: follows the authorize URL straight back to the redirect.
    fn browser(url: &str) -> SyncResult<()> {
        let pairs: HashMap<_, _> = Url::parse(url).unwrap().query_pairs().into_owned().collect();
        let port = Url::parse(&pairs["redirect_uri"]).unwrap().port().unwrap();
        let target = format!("/?code={}&state={}", pairs["code_challenge"], pairs["state"]);
        thread::spawn(move || {
            let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
            write!(stream, "GET {target} HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
            let _ = stream.read_to_string(&mut String::new());
        });
        Ok(())
    }

    fn connect(accounts: &Accounts) -> SyncResult<Account> {
        accounts.connect(KIND, &browser, &AtomicBool::new(false), Duration::from_secs(20))
    }

    struct Setup {
        dir: tempfile::TempDir,
        auth: Arc<FakeAuth>,
        secrets: Arc<MemoryStore>,
        accounts: Accounts,
    }

    fn setup(auth: FakeAuth) -> Setup {
        let (dir, auth, secrets) = (tempfile::tempdir().unwrap(), Arc::new(auth), Arc::new(MemoryStore::default()));
        let accounts = open(&dir.path().join("sync"), &auth, &secrets);
        Setup { dir, auth, secrets, accounts }
    }

    #[test]
    fn connects_restarts_refreshes_and_disconnects() {
        let Setup { dir, auth, secrets, accounts } = setup(FakeAuth::default());
        assert!(accounts.is_configured(KIND));
        assert_eq!(accounts.provider(KIND).err(), Some(SyncError::SignedOut));

        let account = connect(&accounts).unwrap();
        assert_eq!(accounts.account(KIND), Some(account.clone()));
        assert_eq!(secrets.get("google_drive:ann").unwrap().as_deref(), Some("refresh-ann"));
        let file = fs::read_to_string(dir.path().join("sync/accounts.json")).unwrap();
        assert!(file.contains("ann@example.test") && !file.contains("refresh-") && !file.contains("access-"));
        // The fresh access token is used without a refresh.
        assert_eq!(token(&accounts.provider(KIND).unwrap()).unwrap(), "access-0");
        drop(accounts);

        let accounts = open(&dir.path().join("sync"), &auth, &secrets);
        assert_eq!(accounts.account(KIND), Some(account));
        let files = accounts.provider(KIND).unwrap();
        assert_eq!(token(&files).unwrap(), "access-1");
        assert_eq!(token(&files).unwrap(), "access-1");

        accounts.disconnect(KIND).unwrap();
        assert_eq!(accounts.account(KIND), None);
        assert_eq!(secrets.get("google_drive:ann").unwrap(), None);
        assert_eq!(accounts.provider(KIND).err(), Some(SyncError::SignedOut));
        // A pass that was still running stops too.
        assert_eq!(token(&files), Err(SyncError::SignedOut));
        accounts.disconnect(KIND).unwrap();
        assert_eq!(open(&dir.path().join("sync"), &auth, &secrets).account(KIND), None);
    }

    #[test]
    fn threads_share_one_refresh() {
        let Setup { auth, accounts, .. } = setup(FakeAuth::default());
        connect(&accounts).unwrap();
        let files = accounts.provider(KIND).unwrap();
        thread::scope(|scope| {
            for _ in 0..8 {
                scope.spawn(|| assert_eq!(files.create_folder("access-0").unwrap().id, "access-1"));
            }
        });
        assert_eq!(auth.refreshes.load(Ordering::Relaxed), 1);
    }

    #[test]
    fn a_token_about_to_expire_is_refreshed() {
        let Setup { accounts, .. } = setup(FakeAuth { expires_in: 299, ..FakeAuth::default() });
        connect(&accounts).unwrap();
        assert_eq!(token(&accounts.provider(KIND).unwrap()).unwrap(), "access-1");
    }

    #[test]
    fn a_revoked_sign_in_reports_signed_out_but_keeps_the_account() {
        let Setup { auth, accounts, .. } = setup(FakeAuth::default());
        connect(&accounts).unwrap();
        auth.rejected.store(true, Ordering::Relaxed);
        let files = accounts.provider(KIND).unwrap();
        assert_eq!(files.create_folder("access-0"), Err(SyncError::SignedOut));
        assert!(accounts.account(KIND).is_some());
    }

    #[test]
    fn another_account_replaces_the_first() {
        let Setup { auth, secrets, accounts, .. } = setup(FakeAuth::default());
        connect(&accounts).unwrap();
        let old = accounts.provider(KIND).unwrap();
        *auth.account.lock().unwrap() = "bob";
        assert_eq!(connect(&accounts).unwrap().id, "bob");
        assert_eq!(accounts.account(KIND).unwrap().id, "bob");
        assert_eq!(secrets.get("google_drive:ann").unwrap(), None);
        assert_eq!(secrets.get("google_drive:bob").unwrap().as_deref(), Some("refresh-bob"));
        assert_eq!(token(&old), Err(SyncError::SignedOut));

        // The same account again keeps its entry.
        connect(&accounts).unwrap();
        assert_eq!(secrets.get("google_drive:bob").unwrap().as_deref(), Some("refresh-bob"));
    }

    #[test]
    fn another_service_replaces_the_first_only_once_signed_in() {
        const OTHER: ProviderKind = ProviderKind::Dropbox;
        let (dir, auth, secrets) = (tempfile::tempdir().unwrap(), Arc::new(FakeAuth::default()), Arc::new(MemoryStore::default()));
        let open = || {
            let auth = auth.clone();
            Accounts::with(dir.path(), secrets.clone(), Box::new(move |_, _| Some(service(&auth)))).unwrap()
        };
        let accounts = open();
        connect(&accounts).unwrap();
        let old = accounts.provider(KIND).unwrap();

        // Given up on, or refused: the first goes on.
        let cancelled = accounts.connect(OTHER, &|_| Ok(()), &AtomicBool::new(true), Duration::from_secs(20));
        assert_eq!(cancelled, Err(SyncError::Cancelled));
        assert!(accounts.connect(OTHER, &|_| Err(SyncError::SignedOut), &AtomicBool::new(false), Duration::from_secs(20)).is_err());
        assert!(accounts.account(KIND).is_some() && token(&old).is_ok());

        // The same id at both services is still two accounts.
        accounts.connect(OTHER, &browser, &AtomicBool::new(false), Duration::from_secs(20)).unwrap();
        for accounts in [accounts, open()] {
            assert!(accounts.account(KIND).is_none() && accounts.account(OTHER).is_some());
            assert_eq!(accounts.provider(KIND).err(), Some(SyncError::SignedOut));
            assert!(token(&accounts.provider(OTHER).unwrap()).is_ok());
            assert!(accounts.is_configured(KIND), "its keys stay, to switch back");
        }
        assert_eq!(token(&old), Err(SyncError::SignedOut), "a pass still running stops");
        assert_eq!(secrets.get("google_drive:ann").unwrap(), None);
        assert!(secrets.get("dropbox:ann").unwrap().is_some());
    }

    #[test]
    fn disconnecting_offline_still_forgets() {
        let Setup { auth, secrets, accounts, .. } = setup(FakeAuth::default());
        connect(&accounts).unwrap();
        auth.offline.store(true, Ordering::Relaxed);
        accounts.disconnect(KIND).unwrap();
        assert_eq!(accounts.account(KIND), None);
        assert_eq!(secrets.get("google_drive:ann").unwrap(), None);
    }

    #[test]
    fn a_cancelled_sign_in_saves_nothing_and_holds_nothing_up() {
        let Setup { dir, accounts, .. } = setup(FakeAuth::default());
        let cancel = AtomicBool::new(false);
        thread::scope(|scope| {
            let waiting = scope.spawn(|| accounts.connect(KIND, &|_| Ok(()), &cancel, Duration::from_secs(20)));
            thread::sleep(Duration::from_millis(100));
            assert_eq!(accounts.account(KIND), None);
            accounts.disconnect(KIND).unwrap();
            cancel.store(true, Ordering::Relaxed);
            assert_eq!(waiting.join().unwrap(), Err(SyncError::Cancelled));
        });
        assert!(!dir.path().join("sync/accounts.json").exists());
    }

    #[test]
    fn without_credentials_nothing_connects() {
        let dir = tempfile::tempdir().unwrap();
        let accounts = Accounts::with(dir.path(), Arc::new(MemoryStore::default()), Box::new(|_, _| None)).unwrap();
        assert!(!accounts.is_configured(KIND));
        assert_eq!(connect(&accounts), Err(SyncError::NotConfigured("Google Drive")));
        assert_eq!(accounts.provider(KIND).err(), Some(SyncError::NotConfigured("Google Drive")));
    }

    #[test]
    fn keeps_accounts_it_doesnt_know_and_survives_a_broken_file() {
        let Setup { dir, auth, secrets, .. } = setup(FakeAuth::default());
        let file = dir.path().join("accounts.json");
        fs::write(&file, r#"{"later":{"id":"1","name":"N","email":"e"}}"#).unwrap();
        connect(&open(dir.path(), &auth, &secrets)).unwrap();
        let text = fs::read_to_string(&file).unwrap();
        assert!(text.contains("later") && text.contains("google_drive"));
        fs::write(&file, "{").unwrap();
        assert_eq!(open(dir.path(), &auth, &secrets).account(KIND), None);
    }

    #[test]
    fn a_users_own_key_sets_the_service_up_and_comes_before_the_builds() {
        let dir = tempfile::tempdir().unwrap();
        let (auth, secrets) = (Arc::new(FakeAuth::default()), Arc::new(MemoryStore::default()));
        let id = "1.apps.googleusercontent.com";
        let used = Arc::new(Mutex::new(Vec::new()));
        let open = || {
            let (auth, used) = (auth.clone(), used.clone());
            let make: Services = Box::new(move |_, own| {
                let own = own?;
                used.lock().unwrap().push((own.id, (own.secret)().unwrap().unwrap()));
                Some(service(&auth))
            });
            Accounts::with(dir.path(), secrets.clone(), make).unwrap()
        };
        let accounts = open();
        assert!(!accounts.is_configured(KIND) && accounts.own_key(KIND).is_none());
        assert!(accounts.set_key(KIND, Some(("nonsense", "s"))).is_err());
        assert!(!accounts.is_configured(KIND));

        accounts.set_key(KIND, Some((id, "s1"))).unwrap();
        assert!(accounts.is_configured(KIND));
        connect(&accounts).unwrap();
        let before = accounts.provider(KIND).unwrap();

        // Changing it keeps the account, and ends what still ran with the old one.
        accounts.set_key(KIND, Some((id, "s2"))).unwrap();
        assert_eq!(token(&before), Err(SyncError::SignedOut));
        assert!(token(&accounts.provider(KIND).unwrap()).is_ok());
        assert_eq!(*used.lock().unwrap(), [(id.to_owned(), "s1".to_owned()), (id.to_owned(), "s2".to_owned())]);

        // It is there after a restart, and gone once removed.
        let accounts = open();
        assert_eq!(accounts.own_key(KIND).as_deref(), Some(id));
        assert!(token(&accounts.provider(KIND).unwrap()).is_ok());
        accounts.set_key(KIND, None).unwrap();
        assert!(!accounts.is_configured(KIND) && accounts.account(KIND).is_some());
        assert_eq!(accounts.provider(KIND).err(), Some(SyncError::NotConfigured("Google Drive")));
        assert!(!open().is_configured(KIND));
    }

    #[test]
    fn a_users_own_keys_outlast_every_sign_in() {
        let dir = tempfile::tempdir().unwrap();
        let (auth, secrets) = (Arc::new(FakeAuth::default()), Arc::new(MemoryStore::default()));
        let id = "1.apps.googleusercontent.com";
        let open = || {
            let auth = auth.clone();
            let make: Services = Box::new(move |_, own| own.map(|_| service(&auth)));
            Accounts::with(dir.path(), secrets.clone(), make).unwrap()
        };
        let accounts = open();
        accounts.set_key(KIND, Some((id, "hush"))).unwrap();
        accounts.set_key(ProviderKind::Dropbox, Some(("abc123", ""))).unwrap();
        let kept = |accounts: &Accounts| {
            assert_eq!(accounts.own_key(KIND).as_deref(), Some(id));
            assert_eq!(secrets.get("google_drive:client secret").unwrap().as_deref(), Some("hush"));
            assert_eq!(accounts.own_key(ProviderKind::Dropbox).as_deref(), Some("abc123"));
            assert!(accounts.is_configured(KIND) && accounts.is_configured(ProviderKind::Dropbox));
        };
        connect(&accounts).unwrap();
        // Another service takes over.
        let cancel = AtomicBool::new(false);
        accounts.connect(ProviderKind::Dropbox, &browser, &cancel, Duration::from_secs(10)).unwrap();
        assert!(accounts.account(KIND).is_none());
        kept(&accounts);
        // None is connected any more, also after a restart.
        accounts.disconnect(ProviderKind::Dropbox).unwrap();
        kept(&accounts);
        let accounts = open();
        kept(&accounts);
        connect(&accounts).unwrap();
    }
}
