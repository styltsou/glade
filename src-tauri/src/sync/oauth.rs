//! Signing in through the browser: PKCE (RFC 7636), and the one-shot listener on `127.0.0.1` that
//! receives the redirect. It listens only during a sign-in.

use std::io::{ErrorKind, Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use reqwest::Url;
use sha2::{Digest, Sha256};

use super::error::{SyncError, SyncResult};

/// How often the listener looks for a connection, a cancel or the time limit.
const POLL: Duration = Duration::from_millis(50);
/// A connection that hasn't sent its whole request by then is dropped.
const READ_TIMEOUT: Duration = Duration::from_secs(5);
const WRITE_TIMEOUT: Duration = Duration::from_secs(2);
/// More than any real redirect request head.
const MAX_HEAD: usize = 16 * 1024;
/// Browsers open spare connections; more than this at once is something else.
const MAX_VISITS: usize = 16;

/// A verifier and its S256 challenge for one sign-in.
pub struct Pkce {
    pub verifier: String,
    pub challenge: String,
}

impl Pkce {
    pub fn new() -> SyncResult<Self> {
        // 32 random bytes give a 43-character verifier, the minimum length RFC 7636 allows.
        let verifier = random_token(32)?;
        let challenge = challenge_for(&verifier);
        Ok(Self { verifier, challenge })
    }
}

/// `BASE64URL(SHA256(verifier))`, without padding.
pub fn challenge_for(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

/// A URL-safe random string from `bytes` bytes of system randomness.
pub fn random_token(bytes: usize) -> SyncResult<String> {
    let mut buffer = vec![0u8; bytes];
    getrandom::fill(&mut buffer).map_err(|_| SyncError::Local("The system has no source of randomness".into()))?;
    Ok(URL_SAFE_NO_PAD.encode(buffer))
}

pub struct Loopback {
    listener: TcpListener,
    port: u16,
    path: &'static str,
}

/// What one request to the listener meant.
#[derive(Debug, PartialEq, Eq)]
enum Callback {
    /// Not the redirect (a favicon request, for example).
    Other,
    /// The redirect's address without this sign-in's state. Any local program or web page can send
    /// one, so it must not end the sign-in.
    Stray,
    Code(String),
    /// The sign-in ended without a code.
    Failed(SyncError),
}

/// A connection whose request is still arriving. Read without blocking, so a silent one holds up
/// neither the real redirect nor a cancel.
struct Visit {
    stream: TcpStream,
    head: Vec<u8>,
    since: Instant,
}

enum Request {
    Arriving,
    Target(String),
    Bad,
}

/// The browser tab waiting for an answer. Dropped without `connected`, it says the sign-in failed.
pub struct Tab(Option<TcpStream>);

impl Tab {
    pub fn connected(mut self) {
        if let Some(stream) = self.0.take() {
            respond(stream, "200 OK", &page(true));
        }
    }
}

impl Drop for Tab {
    fn drop(&mut self) {
        if let Some(stream) = self.0.take() {
            respond(stream, "200 OK", &page(false));
        }
    }
}

impl Loopback {
    /// Listen on the first free port of `ports`, for a redirect to `path`. Port 0 lets the system choose.
    pub fn bind(ports: &[u16], path: &'static str) -> SyncResult<Self> {
        let open = |&port: &u16| {
            let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).ok()?;
            listener.set_nonblocking(true).ok()?;
            let port = listener.local_addr().ok()?.port();
            Some(Self { listener, port, path })
        };
        ports
            .iter()
            .find_map(open)
            .ok_or_else(|| SyncError::Local("Glade couldn't listen for the browser's reply".into()))
    }

    pub fn redirect_uri(&self) -> String {
        format!("http://127.0.0.1:{}{}", self.port, self.path)
    }

    /// Wait for the redirect and return its code, with the tab to answer once the code has been
    /// used. Stops listening either way.
    pub fn wait(self, state: &str, cancel: &AtomicBool, timeout: Duration) -> SyncResult<(String, Tab)> {
        let started = Instant::now();
        let mut visits: Vec<Visit> = Vec::new();
        loop {
            if cancel.load(Ordering::Relaxed) {
                return Err(SyncError::Cancelled);
            }
            if started.elapsed() >= timeout {
                return Err(SyncError::TimedOut);
            }
            while let Ok((stream, _)) = self.listener.accept() {
                if stream.set_nonblocking(true).is_ok() {
                    visits.push(Visit { stream, head: Vec::new(), since: Instant::now() });
                }
                if visits.len() > MAX_VISITS {
                    visits.remove(0);
                }
            }
            let mut i = 0;
            while i < visits.len() {
                let request = visits[i].read();
                if matches!(request, Request::Arriving) {
                    i += 1;
                    continue;
                }
                let stream = visits.swap_remove(i).stream;
                let Request::Target(target) = request else {
                    respond(stream, "400 Bad Request", "");
                    continue;
                };
                match parse_callback(&target, self.path, state) {
                    Callback::Other => respond(stream, "404 Not Found", ""),
                    Callback::Stray => respond(stream, "400 Bad Request", ""),
                    Callback::Code(code) => return Ok((code, Tab(Some(stream)))),
                    Callback::Failed(error) => {
                        drop(Tab(Some(stream)));
                        return Err(error);
                    }
                }
            }
            thread::sleep(POLL);
        }
    }
}

impl Visit {
    fn read(&mut self) -> Request {
        let mut buffer = [0u8; 4096];
        loop {
            match self.stream.read(&mut buffer) {
                Ok(0) => return Request::Bad,
                Ok(read) => self.head.extend_from_slice(&buffer[..read]),
                Err(error) if error.kind() == ErrorKind::Interrupted => continue,
                Err(error) if error.kind() == ErrorKind::WouldBlock && self.since.elapsed() < READ_TIMEOUT => {
                    return Request::Arriving;
                }
                Err(_) => return Request::Bad,
            }
            if self.head.windows(4).any(|window| window == b"\r\n\r\n") {
                return request_target(&self.head).map_or(Request::Bad, Request::Target);
            }
            if self.head.len() > MAX_HEAD {
                return Request::Bad;
            }
        }
    }
}

/// The target of a `GET` request (`/path?query`), from the request head.
fn request_target(head: &[u8]) -> Option<String> {
    let text = std::str::from_utf8(head).ok()?;
    let mut parts = text.lines().next()?.split(' ');
    if parts.next()? != "GET" {
        return None;
    }
    parts.next().map(str::to_owned)
}

fn parse_callback(target: &str, path: &str, state: &str) -> Callback {
    let Ok(url) = Url::parse(&format!("http://127.0.0.1{target}")) else {
        return Callback::Other;
    };
    if url.path().trim_end_matches('/') != path {
        return Callback::Other;
    }
    let value = |name: &str| url.query_pairs().find(|(key, _)| key == name).map(|(_, value)| value.into_owned());
    if value("state").as_deref() != Some(state) {
        return Callback::Stray;
    }
    match (value("error"), value("code")) {
        (Some(error), _) if error == "access_denied" => Callback::Failed(SyncError::Denied),
        (Some(_), _) => Callback::Failed(SyncError::Provider("the sign-in was refused".into())),
        (None, Some(code)) if !code.is_empty() => Callback::Code(code),
        _ => Callback::Failed(SyncError::InvalidCallback),
    }
}

fn respond(mut stream: TcpStream, status: &str, body: &str) {
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_write_timeout(Some(WRITE_TIMEOUT));
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\n\
         Cache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes());
}

/// The page the browser shows after the redirect. Self-contained: no scripts, no requests.
fn page(connected: bool) -> String {
    let (title, text) = if connected {
        ("Connected", "Glade is connected. You can close this tab.")
    } else {
        ("Not connected", "Glade wasn't connected. You can close this tab and try again from Glade.")
    };
    format!(
        "<!DOCTYPE html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>Glade: {title}</title>\
         <style>body{{font:15px system-ui,sans-serif;display:grid;place-items:center;height:90vh;\
         margin:0;color:#222;background:#fafafa}}@media(prefers-color-scheme:dark){{body{{\
         color:#eee;background:#1c1c1c}}}}h1{{font-size:20px;font-weight:600;margin:0 0 8px}}\
         </style></head><body><main><h1>{title}</h1><p>{text}</p></main></body></html>"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    const LONG: Duration = Duration::from_secs(20);

    fn get(port: u16, target: &str) -> String {
        let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        write!(stream, "GET {target} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n").unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();
        response
    }

    #[test]
    fn challenge_matches_the_rfc_7636_example() {
        // RFC 7636, appendix B.
        assert_eq!(
            challenge_for("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn verifiers_are_long_enough_and_url_safe() {
        let pkce = Pkce::new().unwrap();
        assert_eq!(pkce.verifier.len(), 43);
        assert!(pkce.verifier.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'));
        assert_ne!(pkce.verifier, Pkce::new().unwrap().verifier);
    }

    #[test]
    fn reads_the_redirect() {
        assert_eq!(parse_callback("/?code=abc&state=s1&scope=x", "", "s1"), Callback::Code("abc".into()));
        assert_eq!(parse_callback("/?code=a%2Fb%3D&state=s%201", "", "s 1"), Callback::Code("a/b=".into()));
        assert_eq!(parse_callback("/?error=access_denied&state=s1", "", "s1"), Callback::Failed(SyncError::Denied));
        assert!(matches!(
            parse_callback("/?error=server_error&state=s1", "", "s1"),
            Callback::Failed(SyncError::Provider(_))
        ));
        assert_eq!(parse_callback("/?state=s1", "", "s1"), Callback::Failed(SyncError::InvalidCallback));
        assert_eq!(parse_callback("/favicon.ico", "", "s1"), Callback::Other);
        assert_eq!(parse_callback("/dropbox?code=abc&state=s1", "/dropbox", "s1"), Callback::Code("abc".into()));
        assert_eq!(parse_callback("/?code=abc&state=s1", "/dropbox", "s1"), Callback::Other);
    }

    #[test]
    fn a_reply_without_this_sign_ins_state_is_stray() {
        assert_eq!(parse_callback("/?code=abc&state=other", "", "s1"), Callback::Stray);
        assert_eq!(parse_callback("/?code=abc", "", "s1"), Callback::Stray);
        assert_eq!(parse_callback("/?error=access_denied", "", "s1"), Callback::Stray);
    }

    #[test]
    fn stray_requests_dont_end_the_sign_in() {
        let loopback = Loopback::bind(&[0], "").unwrap();
        let port = loopback.port;
        assert_eq!(loopback.redirect_uri(), format!("http://127.0.0.1:{port}"));
        let browser = thread::spawn(move || {
            [
                get(port, "/favicon.ico"),
                get(port, "/?code=evil&state=guess"),
                get(port, "/?error=access_denied&state=guess"),
                get(port, "/?code=the-code&state=s1"),
            ]
        });
        let (code, tab) = loopback.wait("s1", &AtomicBool::new(false), LONG).unwrap();
        assert_eq!(code, "the-code");
        // Stopped listening once the reply arrived.
        assert!(TcpStream::connect((Ipv4Addr::LOCALHOST, port)).is_err());
        tab.connected();
        let [favicon, stray, denied, reply] = browser.join().unwrap();
        assert!(favicon.starts_with("HTTP/1.1 404"));
        assert!(stray.starts_with("HTTP/1.1 400"));
        assert!(denied.starts_with("HTTP/1.1 400"));
        assert!(reply.starts_with("HTTP/1.1 200"));
        assert!(reply.contains("Glade is connected"));
    }

    #[test]
    fn the_tab_says_so_when_the_sign_in_failed_after_the_redirect() {
        let loopback = Loopback::bind(&[0], "").unwrap();
        let port = loopback.port;
        let browser = thread::spawn(move || get(port, "/?code=c&state=s1"));
        drop(loopback.wait("s1", &AtomicBool::new(false), LONG).unwrap());
        assert!(browser.join().unwrap().contains("Glade wasn't connected"));
    }

    #[test]
    fn a_silent_connection_doesnt_hold_up_the_redirect() {
        let loopback = Loopback::bind(&[0], "").unwrap();
        let port = loopback.port;
        let silent = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        let mut slow = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        slow.write_all(b"GET /?code=").unwrap();
        let browser = thread::spawn(move || get(port, "/?code=c&state=s1"));
        let started = Instant::now();
        let (code, tab) = loopback.wait("s1", &AtomicBool::new(false), LONG).unwrap();
        assert_eq!(code, "c");
        assert!(started.elapsed() < READ_TIMEOUT);
        tab.connected();
        browser.join().unwrap();
        drop((silent, slow));
    }

    #[test]
    fn uses_the_next_port_when_the_first_is_taken() {
        let taken = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let busy = taken.local_addr().unwrap().port();
        assert_ne!(Loopback::bind(&[busy, 0], "").unwrap().port, busy);
        assert!(matches!(Loopback::bind(&[busy], ""), Err(SyncError::Local(_))));
    }

    #[test]
    fn stops_when_cancelled_or_out_of_time() {
        let wait = |cancelled: bool, timeout| {
            let loopback = Loopback::bind(&[0], "").unwrap();
            loopback.wait("s1", &AtomicBool::new(cancelled), timeout).map(|(code, _)| code)
        };
        assert_eq!(wait(true, LONG), Err(SyncError::Cancelled));
        assert_eq!(wait(false, Duration::from_millis(50)), Err(SyncError::TimedOut));
    }
}
