//! Following a transfer: how much of it is across, and what a large upload that was cut off needs so
//! that a later one goes on with it.

use std::collections::BTreeMap;
use std::fs;
use std::io::{self, Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use chrono::{DateTime, TimeDelta, Utc};
use reqwest::blocking::Body;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::accounts::{load, lock, save};

/// The services drop an unfinished upload after a week.
const KEEP: TimeDelta = TimeDelta::days(6);

/// What the pass has for an upload, besides the file.
pub struct Sending<'a> {
    /// The content, as the scan saw it.
    pub hash: &'a str,
    pub sent: &'a Meter,
    pub unfinished: &'a Unfinished,
}

/// How far one file is, added to a count for all of them.
#[derive(Clone)]
pub struct Meter {
    all: Arc<AtomicU64>,
    file: Arc<AtomicU64>,
    size: u64,
    /// The pass ends: a large file isn't waited for.
    cancel: Arc<AtomicBool>,
}

impl Meter {
    pub fn new(all: &Arc<AtomicU64>, size: u64, cancel: &Arc<AtomicBool>) -> Self {
        Self { all: all.clone(), file: Arc::default(), size, cancel: cancel.clone() }
    }

    pub fn is_cancelled(&self) -> bool {
        self.cancel.load(Ordering::Relaxed)
    }

    fn check(&self) -> io::Result<()> {
        if self.is_cancelled() { Err(io::Error::other("cancelled")) } else { Ok(()) }
    }

    /// It can also go back, when some of it has to be sent again.
    pub fn set(&self, at: u64) {
        let at = at.min(self.size);
        let before = self.file.swap(at, Ordering::Relaxed);
        self.all.fetch_add(at.wrapping_sub(before), Ordering::Relaxed);
    }

    pub fn finish(&self) {
        self.set(self.size);
    }

    /// `content` as the body of a request, counted while it goes out. It starts at `from` in the file.
    pub fn body(&self, content: Vec<u8>, from: u64) -> Body {
        let length = content.len() as u64;
        self.set(from);
        Body::sized(Outgoing { content: io::Cursor::new(content), from, sent: self.clone() }, length)
    }
}

struct Outgoing {
    content: io::Cursor<Vec<u8>>,
    from: u64,
    sent: Meter,
}

impl Read for Outgoing {
    fn read(&mut self, buffer: &mut [u8]) -> io::Result<usize> {
        self.sent.check()?;
        let read = self.content.read(buffer)?;
        self.sent.set(self.from + self.content.position());
        Ok(read)
    }
}

/// Counts what is written to `to`.
pub struct Incoming<'a> {
    to: &'a mut dyn Write,
    received: &'a Meter,
    at: u64,
}

impl<'a> Incoming<'a> {
    pub fn new(to: &'a mut dyn Write, received: &'a Meter) -> Self {
        Self { to, received, at: 0 }
    }
}

impl Write for Incoming<'_> {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.received.check()?;
        let written = self.to.write(bytes)?;
        self.at += written as u64;
        self.received.set(self.at);
        Ok(written)
    }

    fn flush(&mut self) -> io::Result<()> {
        self.to.flush()
    }
}

/// A folder's large uploads that didn't finish, by what was sent where. Losing one only means that
/// the file goes up from its start, so nothing here is an error.
#[derive(Default)]
pub struct Unfinished {
    /// None: only as long as Glade runs.
    file: Option<PathBuf>,
    list: Mutex<BTreeMap<String, Left>>,
}

#[derive(Clone, Serialize, Deserialize)]
struct Left {
    begun: DateTime<Utc>,
    /// The service's own note.
    session: Value,
}

impl Unfinished {
    pub fn open(file: PathBuf, now: DateTime<Utc>) -> Self {
        let mut list: BTreeMap<String, Left> = load(&file, "unfinished uploads").unwrap_or_default();
        list.retain(|_, left| now.signed_duration_since(left.begun) < KEEP);
        Self { file: Some(file), list: Mutex::new(list) }
    }

    pub fn get<T: DeserializeOwned>(&self, key: &str) -> Option<T> {
        let session = lock(&self.list).get(key)?.session.clone();
        serde_json::from_value(session).ok()
    }

    pub fn keep(&self, key: &str, session: Value) {
        let mut list = lock(&self.list);
        let begun = list.get(key).map_or_else(Utc::now, |left| left.begun);
        list.insert(key.to_owned(), Left { begun, session });
        self.save(&list);
    }

    pub fn forget(&self, key: &str) {
        let mut list = lock(&self.list);
        if list.remove(key).is_some() {
            self.save(&list);
        }
    }

    fn save(&self, list: &BTreeMap<String, Left>) {
        let Some(file) = &self.file else { return };
        if list.is_empty() {
            let _ = fs::remove_file(file);
        } else {
            let _ = save(file, list, "unfinished uploads");
        }
    }
}

/// Upload with what a pass would have, for the tests of the services. The meter ends at its size.
#[cfg(test)]
pub fn sending<T>(hash: &str, size: usize, unfinished: &Unfinished, upload: impl FnOnce(&Sending) -> T) -> T {
    upload(&Sending { hash, sent: &Meter::new(&Arc::default(), size as u64, &Arc::default()), unfinished })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn files_add_up_and_can_go_back() {
        let all = Arc::default();
        let (a, b) = (Meter::new(&all, 10, &Arc::default()), Meter::new(&all, 5, &Arc::default()));
        a.set(8);
        b.set(3);
        a.set(2);
        assert_eq!(all.load(Ordering::Relaxed), 5);
        a.finish();
        b.set(99);
        assert_eq!(all.load(Ordering::Relaxed), 15);
    }

    #[test]
    fn unfinished_uploads_are_kept_for_a_while() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("uploads/a.json");
        let open = |days| Unfinished::open(file.clone(), Utc::now() + TimeDelta::days(days));
        open(0).keep("a", json!({ "at": 1 }));
        open(0).keep("b", json!("x"));
        assert_eq!(open(0).get::<Value>("a"), Some(json!({ "at": 1 })));
        assert_eq!(open(0).get::<u64>("b"), None, "not what was asked for");
        assert_eq!(open(7).get::<Value>("a"), None);
        open(0).forget("a");
        open(0).forget("b");
        assert!(!file.exists());

        fs::write(&file, "{ cut").unwrap();
        assert_eq!(open(0).get::<Value>("a"), None);
    }
}
