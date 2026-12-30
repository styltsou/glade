//! Enough of an HTTP server to test the storage services against.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;

use reqwest::Url;
use serde_json::Value;

use crate::sync::accounts::TokenSource;
use crate::sync::error::SyncResult;

pub struct Request {
    pub method: String,
    pub path: String,
    pub query: HashMap<String, String>,
    pub headers: HashMap<String, String>,
    pub body: Vec<u8>,
}

pub struct Reply {
    pub status: u16,
    pub headers: Vec<(&'static str, String)>,
    pub body: Vec<u8>,
}

impl Reply {
    pub fn json(value: Value) -> Self {
        Self { status: 200, headers: Vec::new(), body: value.to_string().into_bytes() }
    }
}

/// Something going wrong once, for the first request it fits.
pub enum Fault {
    Reply(Reply),
    /// The request is carried out, but its answer never arrives.
    LostReply,
    /// Only this much of the body arrives.
    Cut(usize),
}

/// What was asked, and what is about to go wrong.
#[derive(Default)]
pub struct Server {
    pub log: Mutex<Vec<String>>,
    faults: Mutex<Vec<(&'static str, Fault)>>,
}

impl Server {
    /// How often a request starting with this was made.
    pub fn count(&self, start: &str) -> usize {
        self.log.lock().unwrap().iter().filter(|line| line.starts_with(start)).count()
    }

    pub fn fail(&self, start: &'static str, fault: Fault) {
        self.faults.lock().unwrap().push((start, fault));
    }

    /// Answer one request. `refuse` comes first, as for a wrong token.
    pub fn serve(
        &self,
        stream: TcpStream,
        refuse: impl Fn(&Request) -> Option<Reply>,
        answer: impl Fn(&Request) -> Reply,
    ) {
        let Some(request) = read_request(&stream) else {
            return;
        };
        let line = format!("{} {}", request.method, request.path);
        self.log.lock().unwrap().push(line.clone());
        let fault = {
            let mut faults = self.faults.lock().unwrap();
            let fits = faults.iter().position(|(start, _)| line.starts_with(start));
            fits.map(|at| faults.remove(at).1)
        };
        let mut cut = usize::MAX;
        let reply = match fault {
            Some(Fault::Reply(reply)) => reply,
            fault => match (refuse(&request), fault) {
                (Some(refusal), _) => refusal,
                (None, Some(Fault::LostReply)) => {
                    answer(&request);
                    return;
                }
                (None, Some(Fault::Cut(at))) => {
                    cut = at;
                    answer(&request)
                }
                (None, _) => answer(&request),
            },
        };
        let mut head = format!("HTTP/1.1 {} X\r\nConnection: close\r\n", reply.status);
        head += &format!("Content-Length: {}\r\n", reply.body.len());
        for (name, value) in reply.headers {
            head += &format!("{name}: {value}\r\n");
        }
        let mut stream = stream;
        let _ = stream.write_all(format!("{head}\r\n").as_bytes());
        let _ = stream.write_all(&reply.body[..cut.min(reply.body.len())]);
    }
}

pub fn read_request(stream: &TcpStream) -> Option<Request> {
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    reader.read_line(&mut line).ok()?;
    let mut words = line.split(' ');
    let (method, target) = (words.next()?.to_owned(), words.next()?.to_owned());
    let url = Url::parse(&format!("http://x{target}")).ok()?;
    let mut headers = HashMap::new();
    loop {
        let mut line = String::new();
        reader.read_line(&mut line).ok()?;
        let Some((name, value)) = line.trim_end().split_once(": ") else {
            break;
        };
        headers.insert(name.to_lowercase(), value.to_owned());
    }
    let length = headers.get("content-length").map_or(0, |length: &String| length.parse().unwrap());
    let mut body = vec![0; length];
    reader.read_exact(&mut body).ok()?;
    let query = url.query_pairs().into_owned().collect();
    Some(Request { method, path: url.path().to_owned(), query, headers, body })
}

/// Hands out `token-0` until it is turned down, then `TOKEN`. A dead one never gets there.
#[derive(Default)]
pub struct FakeTokens {
    pub renewed: AtomicUsize,
    pub dead: bool,
}

pub const TOKEN: &str = "token-1";

impl TokenSource for FakeTokens {
    fn token(&self) -> SyncResult<String> {
        Ok(format!("token-{}", self.renewed.load(Ordering::Relaxed).min(1)))
    }
    fn renew(&self, _: &str) -> SyncResult<String> {
        if !self.dead {
            self.renewed.fetch_add(1, Ordering::Relaxed);
        }
        self.token()
    }
}

pub fn start(answer: impl Fn(TcpStream) + Send + Sync + 'static) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    let answer = Arc::new(answer);
    thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let answer = answer.clone();
            thread::spawn(move || answer(stream));
        }
    });
    address
}
