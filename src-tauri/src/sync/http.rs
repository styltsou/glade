//! HTTP as every storage service here needs it: one client, tries that wait longer each time,
//! downloads that go on where they stopped, and failures in words for the user.

use std::io::{self, Read, Write};
use std::sync::OnceLock;
use std::time::Duration;

use reqwest::blocking::{Body, Client, RequestBuilder, Response};
use reqwest::header::{ACCEPT_ENCODING, RANGE, RETRY_AFTER};
use reqwest::redirect;
use serde::de::DeserializeOwned;

use super::accounts::TokenSource;
use super::error::{SyncError, SyncResult};
use super::uploads::Meter;

/// For the start of an answer, and for each read of its body.
const TIMEOUT: Duration = Duration::from_secs(60);
/// For a whole upload request: 8 MiB in this time is about 14 KB/s.
pub const UPLOAD_TIMEOUT: Duration = Duration::from_secs(10 * 60);

pub const TRIES: u32 = 5;
/// Without a connection there is no point in waiting as long as for a busy server.
pub const OFFLINE_TRIES: u32 = 3;
pub const LONGEST_WAIT: Duration = Duration::from_secs(60);

pub type Pause = Box<dyn Fn(Duration) + Send + Sync>;

/// A key from the environment Glade runs in, else the one it was built in.
pub fn setting(name: &str, built: Option<&str>) -> Option<String> {
    let given = |value: &str| Some(value.trim().to_owned()).filter(|value| !value.is_empty());
    std::env::var(name).ok().as_deref().and_then(given).or_else(|| built.and_then(given))
}

/// Why a request didn't work, with what its caller needs to decide what to do.
#[derive(Debug)]
pub struct Failure {
    /// 0 when no answer arrived.
    pub status: u16,
    /// Worth trying again, after at least this long.
    pub again: Option<Duration>,
    /// How much of an upload the service has, where the answer says so.
    pub arrived: Option<u64>,
    pub error: SyncError,
}

impl Failure {
    /// The service answered with something that makes no sense.
    pub fn unexpected(what: &str) -> Self {
        SyncError::Provider(what.to_owned()).into()
    }

    /// As the outcome for one file: the others can go on.
    pub fn for_file(self, service: &str) -> SyncError {
        match (self.status, self.error) {
            (404, _) => SyncError::File(format!("It is no longer in {service}")),
            (403, SyncError::Provider(why)) => SyncError::File(format!("{service} didn't allow it ({why})")),
            (_, error) => error,
        }
    }
}

impl From<SyncError> for Failure {
    fn from(error: SyncError) -> Self {
        Self { status: 0, again: None, arrived: None, error }
    }
}

impl From<Failure> for SyncError {
    fn from(failure: Failure) -> Self {
        failure.error
    }
}

/// The tries spent on one request.
#[derive(Default)]
pub struct Retry {
    tries: u32,
    /// A turned-down access token is replaced once.
    renewed: bool,
}

impl Retry {
    /// The body of an upload. Counted as it goes out, reqwest loses an answer that comes before all of
    /// it was sent, such as why it was refused. So that is only for the first try.
    pub fn body(&self, content: &[u8], from: u64, sent: &Meter) -> Result<Body, Failure> {
        if sent.is_cancelled() {
            return Err(SyncError::Cancelled.into());
        }
        if self.tries > 0 || self.renewed || content.is_empty() {
            return Ok(content.to_vec().into());
        }
        Ok(sent.body(content.to_vec(), from))
    }
}

/// What an answer other than success means: its status, `Retry-After` in seconds, and its body.
pub type Refusal = fn(u16, Option<u64>, &str) -> Failure;

pub struct Http {
    /// The service's name, for messages.
    service: &'static str,
    /// Tests talk to a local server without TLS.
    local: bool,
    refusal: Refusal,
    /// Made on first use. reqwest's blocking client must not be made, used or dropped on an async
    /// runtime's threads: call from plain ones.
    client: OnceLock<Option<Client>>,
    /// Waits between tries. Tests don't.
    pause: Pause,
}

impl Http {
    pub fn new(service: &'static str, local: bool, refusal: Refusal, pause: Pause) -> Self {
        Self { service, local, refusal, client: OnceLock::new(), pause }
    }

    fn client(&self) -> SyncResult<&Client> {
        let make = || {
            if rustls::crypto::CryptoProvider::get_default().is_none() {
                let _ = rustls::crypto::ring::default_provider().install_default();
            }
            let builder = Client::builder()
                .user_agent(concat!("Glade/", env!("CARGO_PKG_VERSION")))
                .connect_timeout(Duration::from_secs(20))
                .timeout(TIMEOUT)
                // These APIs don't redirect, and a token must not follow one elsewhere.
                .redirect(redirect::Policy::none())
                .https_only(!self.local);
            let builder = if self.local { builder.no_proxy() } else { builder };
            builder.build().ok()
        };
        let client = self.client.get_or_init(make).as_ref();
        client.ok_or_else(|| SyncError::Local("Couldn't prepare a network connection".into()))
    }

    /// Repeat `request` while it may still work. Everything passed here is safe to repeat: a lost
    /// answer doesn't tell whether the request was carried out.
    pub fn retrying<T>(&self, mut request: impl FnMut(&mut Retry) -> Result<T, Failure>) -> Result<T, Failure> {
        let mut retry = Retry::default();
        loop {
            match request(&mut retry) {
                Ok(value) => return Ok(value),
                Err(failure) => self.wait(&mut retry, failure)?,
            }
        }
    }

    /// Wait until it is time for another try, or give the failure back when there is none.
    pub fn wait(&self, retry: &mut Retry, failure: Failure) -> Result<(), Failure> {
        let Some(at_least) = failure.again else {
            return Err(failure);
        };
        if failure.status == 401 {
            return Ok(());
        }
        retry.tries += 1;
        if retry.tries >= if failure.status == 0 { OFFLINE_TRIES } else { TRIES } {
            return Err(failure);
        }
        // 1, 2, 4, 8 seconds, and up to one more so that threads and computers spread out.
        let backoff = Duration::from_secs(1 << (retry.tries - 1)) + jitter();
        (self.pause)(backoff.max(at_least).min(LONGEST_WAIT));
        Ok(())
    }

    /// One try, without a retry of its own.
    pub fn send(&self, build: impl FnOnce(&Client) -> RequestBuilder) -> Result<Response, Failure> {
        let response = build(self.client()?).send().map_err(transport)?;
        let status = response.status();
        if status.is_success() || status.as_u16() == 308 {
            return Ok(response);
        }
        let wait = response.headers().get(RETRY_AFTER).and_then(|value| value.to_str().ok()?.trim().parse().ok());
        let body = response.text().unwrap_or_default();
        Err((self.refusal)(status.as_u16(), wait, &body))
    }

    /// One try with the current token. The first time it is turned down, a new one is fetched for
    /// the next try.
    pub fn attempt(
        &self,
        tokens: &dyn TokenSource,
        retry: &mut Retry,
        build: impl FnOnce(&Client) -> RequestBuilder,
    ) -> Result<Response, Failure> {
        let token = tokens.token()?;
        match self.send(|client| build(client).bearer_auth(&token)) {
            Err(failure) if failure.status == 401 && failure.error == SyncError::SignedOut && !retry.renewed => {
                retry.renewed = true;
                tokens.renew(&token)?;
                Err(Failure { again: Some(Duration::ZERO), ..failure })
            }
            other => other,
        }
    }

    pub fn changed(&self) -> SyncError {
        SyncError::File(format!("It changed in {} while downloading", self.service))
    }

    /// Write a file of `size` bytes to `to`. `ask` requests it from the given byte on, so that an
    /// interruption doesn't start it over. Whether it is the right content is for the caller to check.
    pub fn fetch(
        &self,
        size: u64,
        to: &mut dyn Write,
        mut ask: impl FnMut(&mut Retry, u64) -> Result<Response, Failure>,
    ) -> SyncResult<()> {
        let mut done: u64 = 0;
        let mut retry = Retry::default();
        let mut buffer = vec![0; 64 * 1024];
        loop {
            let start = done;
            let failure = match ask(&mut retry, start) {
                Ok(response) if start > 0 && response.status().as_u16() != 206 => return Err(self.changed()),
                Ok(mut response) => loop {
                    let read = match response.read(&mut buffer) {
                        Ok(0) => break None,
                        Ok(read) => read,
                        Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
                        Err(_) => break Some(interrupted("the download was interrupted")),
                    };
                    done += read as u64;
                    if done > size {
                        return Err(self.changed());
                    }
                    to.write_all(&buffer[..read])
                        .map_err(|_| SyncError::Local("Couldn't write the downloaded file".into()))?;
                },
                Err(failure) => Some(failure),
            };
            match failure {
                Some(failure) if done < size || start == done => {
                    if done > start {
                        retry = Retry::default();
                    }
                    self.wait(&mut retry, failure).map_err(|failure| failure.for_file(self.service))?;
                }
                _ => break,
            }
        }
        if done == size { Ok(()) } else { Err(self.changed()) }
    }
}

/// Ask for a file as it is: sizes and the rest after an interruption are counted in its own bytes.
pub fn from_byte(start: u64, request: RequestBuilder) -> RequestBuilder {
    let request = request.header(ACCEPT_ENCODING, "identity");
    if start > 0 { request.header(RANGE, format!("bytes={start}-")) } else { request }
}

fn jitter() -> Duration {
    let mut byte = [0u8; 2];
    let _ = getrandom::fill(&mut byte);
    Duration::from_millis(u64::from(u16::from_le_bytes(byte)) % 1000)
}

/// Short words only: reqwest's own messages can carry the URL.
fn transport(error: reqwest::Error) -> Failure {
    let detail = if error.is_timeout() {
        "it took too long to answer"
    } else if error.is_connect() {
        "no connection"
    } else {
        "the connection was interrupted"
    };
    interrupted(detail)
}

pub fn interrupted(detail: &str) -> Failure {
    Failure { status: 0, again: Some(Duration::ZERO), arrived: None, error: SyncError::Network(detail.into()) }
}

pub fn read_json<T: DeserializeOwned>(response: Response) -> Result<T, Failure> {
    let body = response.bytes().map_err(transport)?;
    serde_json::from_slice(&body).map_err(|_| Failure::unexpected("a reply Glade can't read"))
}

pub fn unreadable(_: io::Error) -> SyncError {
    SyncError::Local("Couldn't read the file".into())
}

pub fn hex(digest: impl AsRef<[u8]>) -> String {
    digest.as_ref().iter().map(|byte| format!("{byte:02x}")).collect()
}

/// A stand-in for a service, on a port of this computer.
#[cfg(test)]
pub mod fake;
