use std::collections::BTreeMap;
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};

use super::super::http::fake::{start, FakeTokens, Fault, Reply, Request, Server, TOKEN};
use super::super::http::TRIES;
use super::super::uploads::{sending, Unfinished};
use super::*;

#[derive(Clone)]
struct Stored {
    /// As first spelled.
    path: String,
    /// None for a folder.
    content: Option<Vec<u8>>,
    modified: String,
    rev: u64,
}

struct Session {
    received: Vec<u8>,
    done: bool,
}

/// Enough of Dropbox to run the provider against. By id.
#[derive(Default)]
struct Space {
    items: Mutex<BTreeMap<String, Stored>>,
    sessions: Mutex<HashMap<String, Session>>,
    server: Server,
    next: AtomicU64,
    /// Entries on a page of a listing; 0 for all.
    page: usize,
    /// What the next page adds to the listing's end.
    late: Mutex<Vec<Value>>,
}

fn refused(summary: &str, error: Value) -> Reply {
    Reply { status: 409, ..Reply::json(json!({ "error_summary": format!("{summary}/.."), "error": error })) }
}

impl Space {
    fn next(&self) -> u64 {
        self.next.fetch_add(1, Ordering::Relaxed) + 1
    }

    fn add(&self, path: &str, content: Option<&str>) -> String {
        let id = format!("id:{:03}", self.next());
        let content = content.map(|content| content.as_bytes().to_vec());
        let stored = Stored { path: path.into(), content, modified: "2026-01-02T03:04:05Z".into(), rev: self.next() };
        self.items.lock().unwrap().insert(id.clone(), stored);
        id
    }

    fn describe(id: &str, item: &Stored) -> Value {
        // Only the last name is sure to have its own case.
        let (dir, name) = item.path.rsplit_once('/').unwrap();
        let mut meta = json!({
            ".tag": "folder", "id": id, "name": name, "path_lower": item.path.to_lowercase(),
            "path_display": format!("{}/{name}", dir.to_lowercase()),
        });
        if let Some(content) = &item.content {
            meta[".tag"] = json!("file");
            meta["client_modified"] = json!(item.modified);
            meta["server_modified"] = json!("2026-09-09T09:09:09Z");
            meta["rev"] = json!(format!("{:09x}", item.rev));
            meta["size"] = json!(content.len());
            meta["content_hash"] = json!(content_hash(content));
        }
        meta
    }

    fn find(items: &BTreeMap<String, Stored>, at: &str) -> Option<String> {
        if at.starts_with("id:") {
            return items.contains_key(at).then(|| at.to_owned());
        }
        items.iter().find(|(_, item)| item.path.to_lowercase() == at.to_lowercase()).map(|(id, _)| id.clone())
    }

    fn commit(&self, commit: &Value, content: Vec<u8>) -> Reply {
        assert_eq!(commit["autorename"], json!(false));
        let mut path = commit["path"].as_str().unwrap().to_owned();
        assert!(path.starts_with('/'));
        let modified = commit["client_modified"].as_str().unwrap().to_owned();
        assert!(modified.ends_with('Z') && modified.len() == 20, "whole seconds only");
        let mut items = self.items.lock().unwrap();
        if let Some(id) = Self::find(&items, &path) {
            let item = items.get_mut(&id).unwrap();
            let same = item.content.as_ref() == Some(&content);
            let expected = commit["mode"]["update"].as_str().map(str::to_owned);
            if !same && (item.content.is_none() || expected != Some(format!("{:09x}", item.rev))) {
                return refused("path/conflict/file", json!({ ".tag": "path" }));
            }
            if !same {
                *item = Stored { content: Some(content), modified, rev: self.next(), path: item.path.clone() };
            }
            return Reply::json(Self::describe(&id, &items[&id]));
        }
        // Into the folder that is there, however it is spelled.
        for (end, _) in path.clone().match_indices('/').skip(1) {
            match Self::find(&items, &path[..end]) {
                Some(id) => path = format!("{}{}", items[&id].path, &path[end..]),
                None => {
                    let folder = Stored { path: path[..end].into(), content: None, modified: String::new(), rev: 0 };
                    items.insert(format!("id:{:03}", self.next()), folder);
                }
            }
        }
        let id = format!("id:{:03}", self.next());
        items.insert(id.clone(), Stored { path, content: Some(content), modified, rev: self.next() });
        Reply::json(Self::describe(&id, &items[&id]))
    }

    fn list(&self, argument: &Value, from: usize) -> Reply {
        let items = self.items.lock().unwrap();
        let at = argument["path"].as_str().unwrap();
        let top = match Self::find(&items, at) {
            Some(id) => items[&id].path.to_lowercase(),
            None if at.is_empty() => String::new(),
            None => return refused("path/not_found", json!({ ".tag": "path" })),
        };
        let deep = argument["recursive"] == json!(true);
        let inside = |path: &str| {
            let rest = path.strip_prefix(&top);
            rest.is_some_and(|rest| (deep && rest.is_empty()) || (rest.starts_with('/') && (deep || !rest[1..].contains('/'))))
        };
        let mut found: Vec<Value> = items
            .iter()
            .filter(|(_, item)| inside(&item.path.to_lowercase()))
            .map(|(id, item)| Self::describe(id, item))
            .collect();
        found.extend(self.late.lock().unwrap().iter().cloned());
        let page = if self.page == 0 { usize::MAX } else { self.page };
        let shown: Vec<_> = found.iter().skip(from).take(page).cloned().collect();
        let end = from + shown.len();
        let cursor = json!({ "path": at, "recursive": deep, "from": end }).to_string();
        Reply::json(json!({ "entries": shown, "cursor": cursor, "has_more": end < found.len() }))
    }

    fn answer(&self, request: &Request) -> Reply {
        assert_eq!(request.method, "POST");
        let route = request.path.strip_prefix("/2/files/").unwrap();
        let argument: Value = match request.headers.get("dropbox-api-arg") {
            Some(header) => {
                assert!(header.is_ascii());
                assert_eq!(request.headers["content-type"], "application/octet-stream");
                serde_json::from_str(header).unwrap()
            }
            None => serde_json::from_slice(&request.body).unwrap(),
        };
        if let Some(hash) = argument["content_hash"].as_str() {
            assert_eq!(hash, content_hash(&request.body));
        }
        let missing = || refused("path/not_found", json!({ ".tag": "path" }));
        let at = argument["path"].as_str().unwrap_or_default();
        match route {
            "list_folder" => self.list(&argument, 0),
            "list_folder/continue" => {
                let cursor: Value = serde_json::from_str(argument["cursor"].as_str().unwrap()).unwrap();
                self.list(&cursor, cursor["from"].as_u64().unwrap() as usize)
            }
            "get_metadata" => {
                let items = self.items.lock().unwrap();
                Self::find(&items, at).map_or_else(missing, |id| Reply::json(Self::describe(&id, &items[&id])))
            }
            "create_folder_v2" => {
                let taken = |path: &str| Self::find(&self.items.lock().unwrap(), path).is_some();
                let mut path = at.to_owned();
                let mut number = 0;
                while taken(&path) {
                    number += 1;
                    path = format!("{at} ({number})");
                }
                let id = self.add(&path, None);
                Reply::json(json!({ "metadata": Self::describe(&id, &self.items.lock().unwrap()[&id]) }))
            }
            "delete_v2" => {
                let mut items = self.items.lock().unwrap();
                let Some(id) = Self::find(&items, at) else {
                    return refused("path_lookup/not_found", json!({ ".tag": "path_lookup" }));
                };
                if argument["parent_rev"].as_str().is_some_and(|rev| rev != format!("{:09x}", items[&id].rev)) {
                    return refused("path_write/conflict/file", json!({ ".tag": "path_write" }));
                }
                Reply::json(json!({ "metadata": Self::describe(&id, &items.remove(&id).unwrap()) }))
            }
            "download" => {
                let items = self.items.lock().unwrap();
                let Some(id) = Self::find(&items, at) else { return missing() };
                let content = items[&id].content.clone().unwrap();
                match request.headers.get("range") {
                    Some(range) => {
                        let from: usize = range.strip_prefix("bytes=").unwrap().trim_end_matches('-').parse().unwrap();
                        Reply { status: 206, headers: Vec::new(), body: content[from..].to_vec() }
                    }
                    None => Reply { status: 200, headers: Vec::new(), body: content },
                }
            }
            "upload" => self.commit(&argument, request.body.clone()),
            "upload_session/start" => {
                let id = format!("session{}", self.next());
                let session = Session { received: request.body.clone(), done: false };
                self.sessions.lock().unwrap().insert(id.clone(), session);
                Reply::json(json!({ "session_id": id }))
            }
            "upload_session/append_v2" | "upload_session/finish" => {
                let mut sessions = self.sessions.lock().unwrap();
                let Some(session) = sessions.get_mut(argument["cursor"]["session_id"].as_str().unwrap()) else {
                    return refused("not_found", json!({ ".tag": "not_found" }));
                };
                if session.done {
                    return refused("lookup_failed/closed", json!({ ".tag": "lookup_failed" }));
                }
                let have = session.received.len() as u64;
                if argument["cursor"]["offset"] != json!(have) {
                    return refused("incorrect_offset", json!({ ".tag": "incorrect_offset", "correct_offset": have }));
                }
                session.received.extend_from_slice(&request.body);
                if route.ends_with("finish") {
                    session.done = true;
                    return self.commit(&argument["commit"], session.received.clone());
                }
                Reply { status: 200, headers: Vec::new(), body: b"null".to_vec() }
            }
            other => panic!("{other}"),
        }
    }
}

struct Setup {
    there: Arc<Space>,
    files: DropboxFiles,
    top: String,
    waits: Arc<Mutex<Vec<Duration>>>,
    dir: tempfile::TempDir,
}

fn dropbox(address: &str, waits: &Arc<Mutex<Vec<Duration>>>) -> Arc<Dropbox> {
    let hosts = Hosts { api: address.into(), content: address.into(), local: true, ..Hosts::dropbox() };
    let waits = waits.clone();
    Arc::new(Dropbox::new("key".into(), hosts, Box::new(move |wait| waits.lock().unwrap().push(wait))))
}

/// A Dropbox holding one synced folder, `/Notes`.
fn setup_with(there: Space, renewed: usize) -> Setup {
    let there = Arc::new(there);
    let top = there.add("/Notes", None);
    let server = there.clone();
    let address = start(move |stream: TcpStream| {
        let refuse = |request: &Request| {
            let allowed = request.headers.get("authorization") == Some(&format!("Bearer {TOKEN}"));
            let body = json!({ "error_summary": "expired_access_token/..", "error": { ".tag": "expired_access_token" } });
            (!allowed).then(|| Reply { status: 401, ..Reply::json(body) })
        };
        server.server.serve(stream, refuse, |request| server.answer(request));
    });
    let waits = Arc::default();
    let tokens = Arc::new(FakeTokens { renewed: AtomicUsize::new(renewed), dead: false });
    let files = DropboxFiles::new(dropbox(&address, &waits), tokens);
    Setup { there, files, top, waits, dir: tempfile::tempdir().unwrap() }
}

fn setup() -> Setup {
    setup_with(Space::default(), 1)
}

impl Setup {
    fn list(&self) -> Vec<RemoteFile> {
        self.files.list_files(&self.top).unwrap()
    }

    fn paths(&self) -> Vec<String> {
        self.list().into_iter().map(|file| file.path).collect()
    }

    fn one(&self, path: &str) -> RemoteFile {
        self.list().into_iter().find(|file| file.path == path).unwrap()
    }

    fn upload(&self, path: &str, content: &[u8], replaces: Option<&RemoteFile>) -> SyncResult<RemoteFile> {
        let local = self.dir.path().join(self.there.next().to_string());
        fs::write(&local, content).unwrap();
        self.send(path, &local, replaces, &Unfinished::default())
    }

    fn send(
        &self,
        path: &str,
        from: &Path,
        replaces: Option<&RemoteFile>,
        unfinished: &Unfinished,
    ) -> SyncResult<RemoteFile> {
        let modified = "2026-05-06T07:08:09.987Z".parse().unwrap();
        let hash = self.files.local_hash(from).unwrap();
        let size = fs::metadata(from).unwrap().len() as usize;
        sending(&hash, size, unfinished, |sending| self.files.upload(&self.top, path, from, modified, replaces, sending))
    }

    fn read(&self, file: &RemoteFile) -> SyncResult<Vec<u8>> {
        let mut out = Vec::new();
        self.files.download(file, &mut out).map(|()| out)
    }

    fn fail(&self, route: &'static str, status: u16, summary: &str) {
        let body = json!({ "error_summary": format!("{summary}/..") });
        self.there.server.fail(route, Fault::Reply(Reply { status, ..Reply::json(body) }));
    }

    fn edit(&self, id: &str, change: impl FnOnce(&mut Stored)) {
        change(self.there.items.lock().unwrap().get_mut(id).unwrap());
    }
}

#[test]
fn the_content_hash_is_dropboxs() {
    // The empty file, from Dropbox's API specification.
    assert_eq!(content_hash(b""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    let sha = |bytes: &[u8]| Sha256::digest(bytes).to_vec();
    assert_eq!(content_hash(b"abc"), hex(sha(&sha(b"abc"))));
    let long: Vec<u8> = (0..BLOCK * 2 + 5).map(|n| (n % 251) as u8).collect();
    let blocks = [sha(&long[..BLOCK]), sha(&long[BLOCK..BLOCK * 2]), sha(&long[BLOCK * 2..])].concat();
    assert_eq!(content_hash(&long), hex(sha(&blocks)));
    assert_eq!(content_hash(&long[..BLOCK]), hex(sha(&sha(&long[..BLOCK]))), "no empty last block");
    let mut pieces = ContentHash::default();
    long.chunks(100_003).for_each(|piece| pieces.update(piece));
    assert_eq!(pieces.finish(), content_hash(&long));
}

#[test]
fn lists_every_page_with_the_folders_own_spelling() {
    let s = setup_with(Space { page: 2, ..Space::default() }, 1);
    s.there.add("/Notes/Ideas", None);
    s.there.add("/Notes/Ideas/Old Ones", None);
    s.there.add("/Notes/Ideas/Old Ones/Ünï.md", Some("1"));
    s.there.add("/Notes/Top.md", Some("22"));
    s.there.add("/Notes 2", None);
    s.there.add("/Notes 2/other.md", Some("3"));
    s.there.add("/loose.md", Some("4"));
    assert_eq!(s.paths(), ["Ideas/Old Ones/Ünï.md", "Top.md"]);
    let top = s.one("Top.md");
    assert_eq!((top.size, top.modified.to_rfc3339().as_str()), (2, "2026-01-02T03:04:05+00:00"));
    assert_eq!(top.hash, content_hash(b"22"));
    let folders = s.files.list_folders().unwrap();
    assert_eq!(folders.iter().map(|folder| folder.name.as_str()).collect::<Vec<_>>(), ["Notes", "Notes 2"]);
    assert_eq!(folders[0].id, s.top);
}

#[test]
fn later_entries_of_a_listing_change_earlier_ones() {
    let s = setup();
    s.there.add("/Notes/Gone", None);
    s.there.add("/Notes/Gone/a.md", Some("1"));
    s.there.add("/Notes/Gone too.md", Some("1"));
    s.there.add("/Notes/stays.md", Some("1"));
    *s.there.late.lock().unwrap() = vec![
        json!({ ".tag": "deleted", "name": "Gone", "path_lower": "/notes/gone" }),
        json!({ ".tag": "deleted", "name": "Gone too.md", "path_lower": "/notes/gone too.md" }),
    ];
    assert_eq!(s.paths(), ["stays.md"]);
}

#[test]
fn a_synced_folder_is_followed_when_renamed_and_missed_when_gone() {
    let s = setup();
    let file = s.there.add("/Notes/a.md", Some("1"));
    s.edit(&s.top, |top| top.path = "/Renamed".into());
    s.edit(&file, |file| file.path = "/Renamed/a.md".into());
    assert_eq!(s.paths(), ["a.md"]);
    s.upload("b.md", b"2", None).unwrap();
    assert_eq!(s.paths(), ["a.md", "b.md"]);
    s.there.items.lock().unwrap().remove(&s.top);
    assert_eq!(s.files.list_files(&s.top), Err(SyncError::RemoteFolderMissing));
}

#[test]
fn a_failed_page_is_an_error_and_not_a_short_list() {
    let s = setup_with(Space { page: 1, ..Space::default() }, 1);
    s.there.add("/Notes/a.md", Some("1"));
    s.there.add("/Notes/b.md", Some("1"));
    s.fail("POST /2/files/list_folder/continue", 409, "reset");
    assert_eq!(s.paths(), ["a.md", "b.md"], "tried again");
    s.fail("POST /2/files/list_folder/continue", 400, "other");
    assert!(matches!(s.files.list_files(&s.top), Err(SyncError::Provider(_))));
}

#[test]
fn files_go_up_come_down_and_get_new_versions() {
    let s = setup();
    let made = s.upload("Ünï/日本 😀.md", "eins".as_bytes(), None).unwrap();
    assert_eq!((made.path.as_str(), made.size), ("Ünï/日本 😀.md", 4));
    assert_eq!(made.modified.to_rfc3339(), "2026-05-06T07:08:09+00:00");
    assert_eq!(s.list(), [made.clone()]);
    assert_eq!(s.read(&made).unwrap(), b"eins");
    let second = s.upload("Ünï/日本 😀.md", b"zwei", Some(&made)).unwrap();
    assert_eq!((second.id.as_str(), s.list().len()), (made.id.as_str(), 1));
    assert_eq!(s.read(&second).unwrap(), b"zwei");
    // An old idea of the file doesn't pass for the new content.
    assert!(matches!(s.read(&made), Err(SyncError::File(_))));
}

#[test]
fn what_changed_there_meanwhile_is_not_replaced_or_deleted() {
    let s = setup();
    let id = s.there.add("/Notes/a.md", Some("old"));
    let seen = s.one("a.md");
    s.edit(&id, |file| (file.content, file.rev) = (Some(b"theirs".to_vec()), 999));
    for result in [s.upload("a.md", b"mine", Some(&seen)).map(|_| ()), s.files.trash(&seen)] {
        assert!(matches!(&result, Err(SyncError::File(why)) if why.contains("meanwhile")), "{result:?}");
    }
    // Nor by a file that is new here.
    assert!(matches!(s.upload("A.md", b"mine", None), Err(SyncError::File(_))));
    let now = s.one("a.md");
    assert_eq!(s.read(&now).unwrap(), b"theirs");
    s.upload("a.md", b"mine", Some(&now)).unwrap();
    s.files.trash(&now).unwrap();
    assert!(s.list().is_empty());
    s.files.trash(&now).unwrap();
}

#[test]
fn an_edit_brings_back_a_file_deleted_there() {
    let s = setup();
    let id = s.there.add("/Notes/a.md", Some("old"));
    let seen = s.one("a.md");
    s.there.items.lock().unwrap().remove(&id);
    s.upload("a.md", b"edited", Some(&seen)).unwrap();
    assert_eq!(s.read(&s.one("a.md")).unwrap(), b"edited");
}

#[test]
fn a_name_that_differs_in_case_counts_as_the_one_asked_for() {
    let s = setup();
    s.there.add("/Notes/docs", None);
    let made = s.upload("Docs/New.md", b"1", None).unwrap();
    assert_eq!(made.path, "Docs/New.md");
    assert_eq!(s.paths(), ["docs/New.md"]);
}

#[test]
fn tells_deleted_and_moved_files_from_kept_ones() {
    let s = setup();
    s.there.add("/Other", None);
    let kept = s.there.add("/Notes/deep/a.md", Some("1"));
    let moved = s.there.add("/Other/b.md", Some("1"));
    let is_kept = |id: &str| s.files.is_kept(&s.top, id).unwrap();
    assert!(is_kept(&kept));
    assert!(!is_kept(&moved) && !is_kept("id:never"));
}

#[test]
fn large_files_go_up_in_chunks_and_survive_lost_answers() {
    let s = setup();
    let content: Vec<u8> = (0..CHUNK as usize * 2 + 7).map(|n| (n % 253) as u8).collect();
    let made = s.upload("big.bin", &content, None).unwrap();
    assert_eq!((made.hash, made.size), (content_hash(&content), content.len() as u64));
    assert_eq!(s.there.server.count("POST /2/files/upload_session/append_v2"), 2);

    // Lost answers: the chunk is there already, and so is the finished file.
    s.there.server.fail("POST /2/files/upload_session/append_v2", Fault::LostReply);
    s.there.server.fail("POST /2/files/upload_session/finish", Fault::LostReply);
    let second = s.upload("second.bin", &content, None).unwrap();
    assert_eq!(second.hash, content_hash(&content));
    assert_eq!(s.there.server.count("POST /2/files/upload_session/start"), 2, "nothing started over");

    // A dropped session starts over.
    s.fail("POST /2/files/upload_session/append_v2", 409, "not_found");
    s.upload("third.bin", &content, None).unwrap();
    assert_eq!(s.there.server.count("POST /2/files/upload_session/start"), 4);
    assert_eq!(s.paths(), ["big.bin", "second.bin", "third.bin"]);
    assert_eq!(s.read(&s.one("third.bin")).unwrap(), content);
}

#[test]
fn a_large_upload_that_was_cut_off_goes_on_after_a_restart() {
    let s = setup();
    let content: Vec<u8> = (0..CHUNK as usize * 3 + 7).map(|n| (n % 253) as u8).collect();
    let from = s.dir.path().join("big");
    fs::write(&from, &content).unwrap();
    let note = s.dir.path().join("uploads.json");
    let open = || Unfinished::open(note.clone(), Utc::now());
    let count = |route: &str| s.there.server.count(&format!("POST /2/files/upload_session/{route}"));
    let cut_off = |path: &str| {
        // Two chunks arrive, but the answer about the second doesn't.
        s.there.server.fail("POST /2/files/upload_session/append_v2", Fault::LostReply);
        (1..TRIES).for_each(|_| s.fail("POST /2/files/upload_session/append_v2", 500, "x"));
        assert!(matches!(s.send(path, &from, None, &open()), Err(SyncError::Network(_))));
        assert!(note.exists());
    };
    cut_off("big.bin");
    let before = count("append_v2");
    let made = s.send("big.bin", &from, None, &open()).unwrap();
    assert_eq!(s.read(&made).unwrap(), content);
    // The one it didn't know about, and the two left.
    assert_eq!((count("start"), count("append_v2") - before), (1, 3));
    assert!(!note.exists());

    // Dropbox forgot it: it goes up from the start.
    cut_off("second.bin");
    s.there.sessions.lock().unwrap().clear();
    let made = s.send("second.bin", &from, None, &open()).unwrap();
    assert_eq!((s.read(&made).unwrap() == content, count("start"), note.exists()), (true, 3, false));
}

#[test]
fn a_lost_answer_doesnt_make_a_second_file_or_a_conflict() {
    let s = setup();
    s.there.server.fail("POST /2/files/upload", Fault::LostReply);
    let made = s.upload("a.md", b"1", None).unwrap();
    s.there.server.fail("POST /2/files/upload", Fault::LostReply);
    s.upload("a.md", b"2", Some(&made)).unwrap();
    assert_eq!(s.paths(), ["a.md"]);
    s.there.server.fail("POST /2/files/delete_v2", Fault::LostReply);
    s.files.trash(&s.one("a.md")).unwrap();
    assert!(s.list().is_empty());
}

#[test]
fn an_interrupted_download_goes_on_where_it_stopped() {
    let s = setup();
    let content = "0123456789".repeat(1000);
    s.there.add("/Notes/a.md", Some(&content));
    let file = s.one("a.md");
    s.there.server.fail("POST /2/files/download", Fault::Cut(4321));
    assert_eq!(s.read(&file).unwrap(), content.as_bytes());
    assert_eq!(s.there.server.count("POST /2/files/download"), 2);
}

#[test]
fn a_new_folder_gets_a_free_name_and_is_made_once() {
    let s = setup();
    let made = s.files.create_folder("notes").unwrap();
    assert_eq!(made.name, "notes (1)");
    assert_eq!(s.files.list_files(&made.id), Ok(Vec::new()));
    s.there.server.fail("POST /2/files/create_folder_v2", Fault::LostReply);
    assert!(matches!(s.files.create_folder("More"), Err(SyncError::Network(_))));
    assert_eq!(s.files.list_folders().unwrap().len(), 3);
}

#[test]
fn a_turned_down_token_is_renewed_once() {
    let s = setup_with(Space::default(), 0);
    s.there.add("/Notes/a.md", Some("1"));
    assert_eq!(s.paths(), ["a.md"]);
    s.fail("POST", 401, "invalid_access_token");
    s.fail("POST", 401, "invalid_access_token");
    assert_eq!(s.files.list_files(&s.top), Err(SyncError::SignedOut));
}

#[test]
fn waits_when_dropbox_is_busy() {
    let s = setup();
    let slow = json!({ "error_summary": "too_many_requests/..", "error": { "reason": {}, "retry_after": 17 } });
    s.there.server.fail("POST /2/files/upload", Fault::Reply(Reply { status: 429, ..Reply::json(slow) }));
    s.fail("POST /2/files/upload", 409, "path/too_many_write_operations");
    s.fail("POST /2/files/upload", 503, "");
    s.upload("a.md", b"1", None).unwrap();
    let waits: Vec<_> = s.waits.lock().unwrap().iter().map(Duration::as_secs).collect();
    assert_eq!(waits.len(), 3);
    assert!(waits[0] == 17 && (2..=3).contains(&waits[1]) && (4..=5).contains(&waits[2]), "{waits:?}");
}

#[test]
fn refusals_become_errors_the_user_can_act_on() {
    let error = |status, summary: &str| {
        refusal(status, None, &json!({ "error_summary": summary, "error": {} }).to_string()).error
    };
    assert_eq!(error(409, "path/insufficient_space/.."), SyncError::StorageFull);
    assert_eq!(error(401, "expired_access_token/"), SyncError::SignedOut);
    let unknown_app = refusal(400, None, r#"{"error":"invalid_client","error_description":"x"}"#).error;
    assert_eq!(unknown_app, SyncError::BadKeys("Dropbox"));
    assert!(matches!(error(401, "missing_scope/.."), SyncError::Provider(why) if why.contains("permission")));
    assert_eq!(error(409, "path/disallowed_name/."), SyncError::File("Dropbox doesn't allow this name".into()));
    assert_eq!(error(409, "path/no_write_permission/"), SyncError::File("Dropbox didn't allow it (path/no_write_permission)".into()));
    assert!(matches!(error(500, ""), SyncError::Network(_)));
    // Whatever else comes along isn't repeated to the user.
    let html = refusal(400, None, "<html>secret</html>");
    assert_eq!(html.error, SyncError::Provider("HTTP 400".into()));
    assert_eq!(error(400, "a b=secret/x"), SyncError::Provider("HTTP 400".into()));
}

#[test]
fn authorize_url_asks_for_pkce_offline_access_and_the_scopes() {
    let auth = DropboxAuth(dropbox("http://127.0.0.1:1", &Arc::default()));
    let url = Url::parse(&auth.authorize_url("http://127.0.0.1:47821/dropbox", "challenge", "s1")).unwrap();
    assert_eq!((url.host_str(), url.path()), (Some("www.dropbox.com"), "/oauth2/authorize"));
    let query: HashMap<_, _> = url.query_pairs().into_owned().collect();
    for (key, value) in [
        ("client_id", "key"), ("redirect_uri", "http://127.0.0.1:47821/dropbox"), ("response_type", "code"),
        ("code_challenge", "challenge"), ("code_challenge_method", "S256"), ("state", "s1"),
        ("token_access_type", "offline"), ("scope", SCOPES),
    ] {
        assert_eq!(query[key], value);
    }
}

#[test]
fn signs_in_and_refreshes_over_http() {
    let server = Arc::new(Server::default());
    let shared = server.clone();
    let address = start(move |stream| {
        shared.serve(stream, |_| None, |request| {
            if request.path == "/2/users/get_current_account" {
                assert_eq!(request.headers["authorization"], "Bearer A1");
                assert_eq!((request.body.as_slice(), request.headers["content-type"].as_str()), (&b"null"[..], "application/json"));
                return Reply::json(json!({ "account_id": "dbid:1", "name": { "display_name": "Ann" }, "email": "ann@example.com" }));
            }
            assert_eq!(request.path, "/oauth2/token");
            let form: HashMap<_, _> = reqwest::Url::parse(&format!("http://x/?{}", String::from_utf8_lossy(&request.body)))
                .unwrap().query_pairs().into_owned().collect();
            assert_eq!(form["client_id"], "key");
            assert!(!form.contains_key("client_secret"));
            match form["grant_type"].as_str() {
                "authorization_code" if form["code"] == "used" => {
                    Reply { status: 400, ..Reply::json(json!({ "error": "invalid_grant", "error_description": "x" })) }
                }
                "authorization_code" => {
                    assert_eq!((form["code_verifier"].as_str(), form["redirect_uri"].as_str()), ("v", "http://127.0.0.1:47821/dropbox"));
                    Reply::json(json!({ "access_token": "A1", "expires_in": 14400, "refresh_token": "R1", "token_type": "bearer" }))
                }
                _ if form["refresh_token"] == "R1" => Reply::json(json!({ "access_token": "A2", "expires_in": 14400 })),
                _ => Reply { status: 400, ..Reply::json(json!({ "error": "invalid_grant" })) },
            }
        });
    });
    let auth = DropboxAuth(dropbox(&address, &Arc::default()));
    let redirect = "http://127.0.0.1:47821/dropbox";
    let tokens = auth.exchange("code", "v", redirect).unwrap();
    assert_eq!((tokens.access.token.as_str(), tokens.refresh.as_str()), ("A1", "R1"));
    let account = Account { id: "dbid:1".into(), name: "Ann".into(), email: "ann@example.com".into() };
    assert_eq!(auth.account("A1"), Ok(account));
    assert_eq!(auth.exchange("used", "v", redirect), Err(SyncError::InvalidCallback));
    assert_eq!(auth.refresh("R1").unwrap().token, "A2");
    assert_eq!(auth.refresh("dead"), Err(SyncError::SignedOut));
}

#[test]
fn without_a_connection_it_says_so() {
    let free = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
    let auth = DropboxAuth(dropbox(&format!("http://{free}"), &Arc::default()));
    assert!(matches!(auth.refresh("R1"), Err(SyncError::Network(_))));
}
