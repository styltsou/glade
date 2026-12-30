//! Connected accounts: sign in, sign out, and a provider with a working access token.
//! One account per service.

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use super::error::{SyncError, SyncResult};
use super::{dropbox, google_drive};
use super::oauth::{random_token, Loopback, Pkce};
use super::provider::{AccessToken, Account, AuthProvider, ProviderKind, SyncProvider};
use super::secrets::{KeyringStore, SecretStore};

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

/// A service this build is set up for.
pub struct Service {
    pub auth: Arc<dyn AuthProvider>,
    pub files: Box<dyn Fn(Arc<dyn TokenSource>) -> Arc<dyn SyncProvider> + Send + Sync>,
}

pub struct Accounts {
    file: PathBuf,
    secrets: Arc<dyn SecretStore>,
    services: HashMap<ProviderKind, Service>,
    /// As in the file, by provider id. Held while an account is saved or removed. Ids this version
    /// doesn't know are kept.
    saved: Mutex<BTreeMap<String, Account>>,
    /// Only held briefly, so asking for an account never waits for the keyring or the network.
    connected: Mutex<HashMap<ProviderKind, Connection>>,
}

struct Connection {
    account: Account,
    /// `None` when this build isn't set up for the service.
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
    /// The real one: Glade's config folder, the system keyring, and the services this build is set up for.
    pub fn open() -> SyncResult<Self> {
        let config = crate::config::get_config_dir().map_err(|e| SyncError::Local(e.to_string()))?;
        let services = [(ProviderKind::GoogleDrive, google_drive::service()), (ProviderKind::Dropbox, dropbox::service())];
        let services = services.into_iter().filter_map(|(kind, service)| Some((kind, service?))).collect();
        Self::with(&config.join("sync"), Arc::new(KeyringStore::new()), services)
    }

    /// `dir` holds the account list. Tests bring their own secrets and services.
    pub fn with(
        dir: &Path,
        secrets: Arc<dyn SecretStore>,
        services: HashMap<ProviderKind, Service>,
    ) -> SyncResult<Self> {
        let file = dir.join("accounts.json");
        let saved = load(&file)?;
        let accounts = Self { file, secrets, services, saved: Mutex::default(), connected: Mutex::default() };
        for kind in ProviderKind::ALL {
            if let Some(account) = saved.get(kind.id()) {
                lock(&accounts.connected).insert(kind, accounts.connection(kind, account.clone(), None));
            }
        }
        *lock(&accounts.saved) = saved;
        Ok(accounts)
    }

    fn connection(&self, kind: ProviderKind, account: Account, access: Option<AccessToken>) -> Connection {
        let live = self.services.get(&kind).map(|service| {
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

    fn service(&self, kind: ProviderKind) -> SyncResult<&Service> {
        self.services.get(&kind).ok_or(SyncError::NotConfigured(kind.name()))
    }

    /// Whether this build has what it needs to connect to the service.
    pub fn is_configured(&self, kind: ProviderKind) -> bool {
        self.services.contains_key(&kind)
    }

    pub fn account(&self, kind: ProviderKind) -> Option<Account> {
        lock(&self.connected).get(&kind).map(|connection| connection.account.clone())
    }

    /// Sign in through the browser, replacing the account connected before. Blocks until it is
    /// done, cancelled or out of time.
    pub fn connect(
        &self,
        kind: ProviderKind,
        open: &dyn Fn(&str) -> SyncResult<()>,
        cancel: &AtomicBool,
        timeout: Duration,
    ) -> SyncResult<Account> {
        let auth = &self.service(kind)?.auth;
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
        let replaced = saved.get(kind.id()).filter(|old| old.id != account.id).map(|old| secret_key(kind, old));

        // The token first: an account in the list without one would look connected but fail.
        self.secrets.set(&key, refresh)?;
        let mut list = saved.clone();
        list.insert(kind.id().to_owned(), account.clone());
        if let Err(error) = save(&self.file, &list) {
            // The same account's older sign-in is still listed and needs the entry.
            if replaced.is_some() || !saved.contains_key(kind.id()) {
                let _ = self.secrets.delete(&key);
            }
            return Err(error);
        }
        *saved = list;
        let connection = self.connection(kind, account.clone(), Some(access));
        let old = lock(&self.connected).insert(kind, connection);
        end(&old);
        if let Some(replaced) = replaced {
            let _ = self.secrets.delete(&replaced);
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
        save(&self.file, &list)?;
        *saved = list;
        let old = lock(&self.connected).remove(&kind);
        end(&old);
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

fn end(connection: &Option<Connection>) {
    if let Some((session, _)) = connection.as_ref().and_then(|connection| connection.live.as_ref()) {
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

/// A file that can't be understood counts as empty: connecting again writes a new one.
fn load(file: &Path) -> SyncResult<BTreeMap<String, Account>> {
    match fs::read_to_string(file) {
        Ok(text) => Ok(serde_json::from_str(&text).unwrap_or_default()),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(BTreeMap::new()),
        Err(_) => Err(SyncError::Local("Couldn't read the list of connected accounts".into())),
    }
}

fn save(file: &Path, accounts: &BTreeMap<String, Account>) -> SyncResult<()> {
    let write = || -> std::io::Result<()> {
        if let Some(dir) = file.parent() {
            fs::create_dir_all(dir)?;
        }
        let temporary = file.with_extension("json.tmp");
        let mut out = fs::File::create(&temporary)?;
        out.write_all(serde_json::to_string_pretty(accounts)?.as_bytes())?;
        out.sync_all()?;
        fs::rename(&temporary, file)
    };
    write().map_err(|_| SyncError::Local("Couldn't save the connected account".into()))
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

    fn open(dir: &Path, auth: &Arc<FakeAuth>, secrets: &Arc<MemoryStore>) -> Accounts {
        let files = Box::new(|tokens| Arc::new(FakeFiles(tokens)) as Arc<dyn SyncProvider>);
        let service = Service { auth: auth.clone(), files };
        Accounts::with(dir, secrets.clone(), HashMap::from([(KIND, service)])).unwrap()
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
        let accounts = Accounts::with(dir.path(), Arc::new(MemoryStore::default()), HashMap::new()).unwrap();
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
}
