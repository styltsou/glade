//! Two computers sharing one made-up service.

use std::sync::atomic::AtomicU32;

use chrono::TimeDelta;
use sha2::{Digest, Sha256};

use super::*;
use crate::sync::provider::RemoteFolder;

const FOLDER: &str = "folder";

fn hash(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|byte| format!("{byte:02x}")).collect()
}

/// `count` minutes after some point in the past.
fn minute(count: i64) -> DateTime<Utc> {
    DateTime::from_timestamp(1_700_000_000, 0).unwrap() + TimeDelta::minutes(count)
}

#[derive(Debug, Clone)]
struct Stored {
    id: String,
    path: String,
    /// Oldest first.
    versions: Vec<(Vec<u8>, DateTime<Utc>)>,
    trashed: bool,
}

impl Stored {
    fn listed(&self) -> RemoteFile {
        let (bytes, modified) = self.versions.last().unwrap();
        RemoteFile {
            id: self.id.clone(),
            path: self.path.clone(),
            hash: hash(bytes),
            size: bytes.len() as u64,
            modified: *modified,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
enum Op {
    List,
    Upload,
    Download,
    /// After the content was handed over.
    Downloaded,
    Trash,
}

type Hook = Box<dyn Fn(Op, &str) -> SyncResult<()> + Send + Sync>;

/// Like Drive: several files can have the same path, and versions and deleted files are kept.
#[derive(Default)]
struct Service {
    files: Mutex<Vec<Stored>>,
    next: AtomicU32,
    /// Paths a listing leaves out, though the files are there.
    unlisted: Mutex<HashSet<String>>,
    /// Like Dropbox: a name that differs only in case is the same file, and keeps its first spelling.
    ignores_case: bool,
    hook: Mutex<Option<Arc<Hook>>>,
}

impl Service {
    fn on(&self, hook: impl Fn(Op, &str) -> SyncResult<()> + Send + Sync + 'static) {
        *self.hook.lock().unwrap() = Some(Arc::new(Box::new(hook)));
    }

    fn calm(&self) {
        *self.hook.lock().unwrap() = None;
    }

    fn hook(&self, op: Op, path: &str) -> SyncResult<()> {
        let hook = self.hook.lock().unwrap().clone();
        hook.map_or(Ok(()), |hook| hook(op, path))
    }

    /// Put a file there as if from elsewhere, next to any with the same path.
    fn add(&self, path: &str, content: &str, modified: DateTime<Utc>) -> String {
        let id = format!("id{:04}", self.next.fetch_add(1, Ordering::Relaxed));
        self.files.lock().unwrap().push(Stored {
            id: id.clone(),
            path: path.into(),
            versions: vec![(content.into(), modified)],
            trashed: false,
        });
        id
    }

    fn rename(&self, from: &str, to: &str) {
        self.files.lock().unwrap().iter_mut().find(|file| file.path == from).unwrap().path = to.into();
    }

    fn content(&self) -> BTreeMap<String, String> {
        let files = self.files.lock().unwrap();
        let live = files.iter().filter(|file| !file.trashed);
        live.map(|file| (file.path.clone(), String::from_utf8(file.versions.last().unwrap().0.clone()).unwrap())).collect()
    }

    fn live(&self) -> usize {
        self.files.lock().unwrap().iter().filter(|file| !file.trashed).count()
    }

    /// Every content it ever had.
    fn history(&self) -> HashSet<String> {
        let files = self.files.lock().unwrap();
        files.iter().flat_map(|file| &file.versions).map(|(bytes, _)| String::from_utf8(bytes.clone()).unwrap()).collect()
    }
}

impl SyncProvider for Service {
    fn local_hash(&self, file: &Path) -> io::Result<String> {
        fs::read(file).map(|bytes| hash(&bytes))
    }

    fn ignores_case(&self) -> bool {
        self.ignores_case
    }

    fn list_folders(&self) -> SyncResult<Vec<RemoteFolder>> {
        Ok(Vec::new())
    }

    fn create_folder(&self, name: &str) -> SyncResult<RemoteFolder> {
        Ok(RemoteFolder { id: FOLDER.into(), name: name.into() })
    }

    fn list_files(&self, _folder: &str) -> SyncResult<Vec<RemoteFile>> {
        self.hook(Op::List, "")?;
        let unlisted = self.unlisted.lock().unwrap();
        let files = self.files.lock().unwrap();
        Ok(files.iter().filter(|file| !file.trashed && !unlisted.contains(&file.path)).map(Stored::listed).collect())
    }

    fn download(&self, file: &RemoteFile, to: &mut dyn Write) -> SyncResult<()> {
        self.hook(Op::Download, &file.path)?;
        let bytes = {
            let files = self.files.lock().unwrap();
            let stored = files.iter().find(|stored| stored.id == file.id && !stored.trashed);
            stored.ok_or_else(|| SyncError::File("It is gone".into()))?.versions.last().unwrap().0.clone()
        };
        to.write_all(&bytes).map_err(local)?;
        self.hook(Op::Downloaded, &file.path)
    }

    fn upload(
        &self,
        _folder: &str,
        path: &str,
        from: &Path,
        modified: DateTime<Utc>,
        replaces: Option<&RemoteFile>,
        _sending: &Sending,
    ) -> SyncResult<RemoteFile> {
        self.hook(Op::Upload, path)?;
        let bytes = fs::read(from).map_err(local)?;
        let mut files = self.files.lock().unwrap();
        if let Some(replaces) = replaces {
            let stored = files.iter_mut().find(|stored| stored.id == replaces.id && !stored.trashed);
            let stored = stored.ok_or_else(|| SyncError::File("It is gone".into()))?;
            stored.versions.push((bytes, modified));
            let asked = self.ignores_case && fold(&stored.path) == fold(path);
            return Ok(RemoteFile { path: if asked { path.into() } else { stored.path.clone() }, ..stored.listed() });
        }
        if self.ignores_case {
            if let Some(stored) = files.iter().find(|stored| !stored.trashed && fold(&stored.path) == fold(path)) {
                let same = stored.versions.last().unwrap().0 == bytes;
                let listed = RemoteFile { path: path.into(), ..stored.listed() };
                return if same { Ok(listed) } else { Err(SyncError::File("Something has this name".into())) };
            }
        }
        let id = format!("id{:04}", self.next.fetch_add(1, Ordering::Relaxed));
        files.push(Stored { id, path: path.into(), versions: vec![(bytes, modified)], trashed: false });
        Ok(files.last().unwrap().listed())
    }

    fn is_kept(&self, _folder: &str, id: &str) -> SyncResult<bool> {
        Ok(self.files.lock().unwrap().iter().any(|stored| stored.id == id && !stored.trashed))
    }

    fn trash(&self, file: &RemoteFile) -> SyncResult<()> {
        self.hook(Op::Trash, &file.path)?;
        self.files.lock().unwrap().iter_mut().filter(|stored| stored.id == file.id).for_each(|stored| stored.trashed = true);
        Ok(())
    }
}

struct Computer {
    dir: tempfile::TempDir,
    files: Files,
    /// What was last saved, as it would be found after a crash.
    saved: Files,
    saves: usize,
    /// What the last pass told about its progress.
    told: Vec<Moved>,
    now: DateTime<Utc>,
    cancel: Arc<AtomicBool>,
}

impl Computer {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        for sub in ["root", "replaced", "trash"] {
            fs::create_dir(dir.path().join(sub)).unwrap();
        }
        Self { dir, files: Files::new(), saved: Files::new(), saves: 0, told: Vec::new(), now: Utc::now(), cancel: Arc::default() }
    }

    fn root(&self) -> PathBuf {
        self.dir.path().join("root")
    }

    fn at(&self, path: &str) -> PathBuf {
        self.root().join(path)
    }

    fn write(&self, path: &str, content: &str, modified: DateTime<Utc>) {
        write(&self.at(path), content, modified);
    }

    fn read(&self, path: &str) -> Option<String> {
        fs::read_to_string(self.at(path)).ok()
    }

    fn delete(&self, path: &str) {
        fs::remove_file(self.at(path)).unwrap();
    }

    fn content(&self) -> BTreeMap<String, String> {
        read_all(&self.root())
    }

    fn replaced(&self) -> BTreeMap<String, String> {
        read_all(&self.dir.path().join("replaced"))
    }

    /// What is in the trash, by content.
    fn trashed(&self) -> HashSet<String> {
        read_all(&self.dir.path().join("trash")).into_values().collect()
    }

    fn try_sync(&mut self, service: &Service, deletions: Deletions) -> SyncResult<Outcome> {
        // A folder of its own for each pass, as the manager does it, or a later copy replaces an earlier.
        let replaced = self.dir.path().join("replaced").join(format!("{:06}", self.saves));
        self.sync_into(service, deletions, &replaced)
    }

    fn sync_into(&mut self, service: &Service, deletions: Deletions, replaced_dir: &Path) -> SyncResult<Outcome> {
        let trash_dir = self.dir.path().join("trash");
        let trash = |path: &Path| {
            fs::rename(path, trash_dir.join(uuid::Uuid::new_v4().to_string())).map_err(|error| error.to_string())
        };
        let (saved, saves, told) = (&mut self.saved, &mut self.saves, &mut self.told);
        told.clear();
        run(
            &Pass {
                root: &self.dir.path().join("root"),
                folder: FOLDER,
                provider: service,
                deletions,
                replaced_dir,
                now: self.now,
                cancel: &self.cancel,
                trash: &trash,
                unfinished: &Unfinished::default(),
            },
            &mut self.files,
            &mut |files| {
                *saved = files.clone();
                *saves += 1;
                Ok(())
            },
            &mut |moved| {
                assert!(moved.done <= moved.total && moved.bytes <= moved.total_bytes, "{moved:?}");
                told.push(moved);
            },
        )
    }

    fn sync(&mut self, service: &Service) -> Outcome {
        let replaced = self.dir.path().join("replaced");
        let out = self.sync_into(service, Deletions::Ask, &replaced).unwrap();
        assert_eq!(self.saved, self.files, "the baseline is saved");
        out
    }

    /// Nothing skipped and nothing asked.
    fn sync_clean(&mut self, service: &Service) {
        let out = self.sync(service);
        assert_eq!((out.skipped, out.needs_review, out.failed, out.unsettled), (BTreeMap::new(), None, 0, false));
    }
}

fn write(path: &Path, content: &str, modified: DateTime<Utc>) {
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, content).unwrap();
    OpenOptions::new().write(true).open(path).unwrap().set_modified(modified.into()).unwrap();
}

/// Hidden files too, so leftovers are noticed.
fn read_all(root: &Path) -> BTreeMap<String, String> {
    walkdir::WalkDir::new(root)
        .into_iter()
        .map(Result::unwrap)
        .filter(|entry| entry.file_type().is_file())
        .map(|entry| {
            let path = entry.path().strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/");
            (path, fs::read_to_string(entry.path()).unwrap())
        })
        .collect()
}

fn content(files: &[(&str, &str)]) -> BTreeMap<String, String> {
    files.iter().map(|(path, content)| (path.to_string(), content.to_string())).collect()
}

/// Two computers that both synced `files`.
fn synced(files: &[(&str, &str)]) -> (Service, Computer, Computer) {
    let (service, mut a, mut b) = (Service::default(), Computer::new(), Computer::new());
    for (path, content) in files {
        a.write(path, content, minute(0));
    }
    a.sync_clean(&service);
    b.sync_clean(&service);
    assert_same(&service, &a, &b, files);
    (service, a, b)
}

fn assert_same(service: &Service, a: &Computer, b: &Computer, files: &[(&str, &str)]) {
    let expected = content(files);
    assert_eq!(a.content(), expected, "first computer");
    assert_eq!(b.content(), expected, "second computer");
    assert_eq!(service.content(), expected, "service");
    assert_eq!(service.live(), expected.len(), "no duplicates");
}

fn numbered(count: usize) -> Vec<(String, String)> {
    (0..count).map(|n| (format!("n{n:02}.md"), format!("content {n}"))).collect()
}

fn borrowed(files: &[(String, String)]) -> Vec<(&str, &str)> {
    files.iter().map(|(path, content)| (path.as_str(), content.as_str())).collect()
}

#[test]
fn the_decision_table() {
    let decide = |base, here: Option<&str>, there: Option<&str>| {
        decide(base, here.map(|hash| (hash, 1)), there.map(|hash| (hash, 2)), 10)
    };
    let (old, new, other) = (Some("0"), Some("1"), Some("2"));
    for (base, here, there, action) in [
        (old, old, old, Action::Same),
        (old, new, old, Action::Upload),
        (None, new, None, Action::Upload),
        (old, old, new, Action::Download { conflict: false }),
        (None, None, new, Action::Download { conflict: false }),
        (old, new, new, Action::Same),
        (None, new, new, Action::Same),
        (old, new, other, Action::Download { conflict: true }),
        (None, new, other, Action::Download { conflict: true }),
        (old, None, old, Action::DeleteThere),
        (old, old, None, Action::DeleteHere),
        (old, None, new, Action::Download { conflict: false }),
        (old, new, None, Action::Upload),
        (old, None, None, Action::Forget),
    ] {
        assert_eq!(decide(base, here, there), action, "{base:?} {here:?} {there:?}");
    }
}

#[test]
fn last_write_wins_with_a_future_clock_as_now_and_ties_by_hash() {
    let uploads = |here, there| decide(Some("0"), Some(here), Some(there), 100) == Action::Upload;
    assert!(uploads(("a", 51), ("b", 50)));
    assert!(!uploads(("b", 50), ("a", 51)));
    // Both in the future: the same time, so the hash decides, the same from either side.
    assert!(uploads(("b", 200), ("a", 900)));
    assert!(!uploads(("a", 900), ("b", 200)));
    assert!(uploads(("b", 50), ("a", 50)));
    assert!(!uploads(("a", 50), ("b", 50)));
}

#[test]
fn the_guard_counts_more_than_ten_or_all_of_three() {
    for (deleted, synced, asks) in [
        (0, 0, false), (2, 2, false), (3, 3, true), (3, 4, false), (10, 12, false), (11, 12, true), (10, 5000, false),
        (11, 5000, true),
    ] {
        assert_eq!(too_many(deleted, synced), asks, "{deleted} of {synced}");
    }
}

#[test]
fn edits_new_files_and_deletions_travel_both_ways() {
    let (service, mut a, mut b) = synced(&[("a.md", "a"), ("sub/deep/b.md", "b"), ("c.png", "c"), ("d.md", "d")]);
    a.write("a.md", "a2", minute(1));
    a.write("new/from a.md", "new", minute(1));
    a.delete("sub/deep/b.md");
    b.write("c.png", "c2", minute(1));
    b.delete("d.md");
    a.sync_clean(&service);
    b.sync_clean(&service);
    a.sync_clean(&service);
    assert_same(&service, &a, &b, &[("a.md", "a2"), ("new/from a.md", "new"), ("c.png", "c2")]);
    // Folders the deletions emptied are gone; the files are in the trash.
    assert!(!b.at("sub").exists());
    assert_eq!(b.trashed(), HashSet::from(["b".to_string()]));
    assert_eq!(a.trashed(), HashSet::from(["d".to_string()]));
    // A plain update isn't a conflict.
    assert!(a.replaced().is_empty() && b.replaced().is_empty());
}

#[test]
fn unicode_nested_and_empty_files_travel() {
    synced(&[("Ünï/日本 語/emoji 🎉.md", "x"), ("a/b/c/d/e/f.md", "deep"), ("empty.md", ""), ("no extension", "y")]);
}

#[test]
fn a_file_keeps_its_time_and_permissions() {
    let (service, mut a, mut b) = synced(&[("a.md", "a")]);
    let modified = DateTime::<Utc>::from(fs::metadata(b.at("a.md")).unwrap().modified().unwrap());
    assert_eq!(modified, minute(0));
    a.write("a.md", "a2", minute(3));
    a.sync_clean(&service);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(b.at("a.md"), fs::Permissions::from_mode(0o600)).unwrap();
        b.sync_clean(&service);
        assert_eq!(fs::metadata(b.at("a.md")).unwrap().permissions().mode() & 0o777, 0o600);
    }
    b.sync_clean(&service);
    assert_eq!(b.read("a.md").unwrap(), "a2");
}

#[test]
fn an_idle_pass_moves_and_saves_nothing() {
    let (service, mut a, _) = synced(&[("a.md", "a")]);
    let saves = a.saves;
    service.on(|op, _| if op == Op::List { Ok(()) } else { panic!("nothing to move") });
    assert_eq!(a.sync(&service), Outcome::default());
    assert_eq!(a.saves, saves);
}

#[test]
fn the_later_write_wins_here() {
    let (service, mut a, mut b) = synced(&[("a.md", "old")]);
    b.write("a.md", "from b", minute(1));
    b.sync_clean(&service);
    a.write("a.md", "from a", minute(2));
    a.sync_clean(&service);
    b.sync_clean(&service);
    assert_same(&service, &a, &b, &[("a.md", "from a")]);
    // The one that lost was at the service, and still is among its versions.
    assert!(service.history().contains("from b"));
    assert!(a.replaced().is_empty());
}

#[test]
fn the_later_write_wins_there_and_a_copy_is_kept() {
    let (service, mut a, mut b) = synced(&[("sub/a.md", "old")]);
    b.write("sub/a.md", "from b", minute(2));
    b.sync_clean(&service);
    a.write("sub/a.md", "from a", minute(1));
    a.sync_clean(&service);
    assert_same(&service, &a, &b, &[("sub/a.md", "from b")]);
    assert_eq!(a.replaced(), content(&[("sub/a.md", "from a")]));
}

#[test]
fn a_tie_ends_the_same_on_both_computers() {
    for (from_a, from_b) in [("one", "two"), ("two", "one")] {
        let (service, mut a, mut b) = synced(&[("a.md", "old")]);
        a.write("a.md", from_a, minute(1));
        b.write("a.md", from_b, minute(1));
        a.sync_clean(&service);
        b.sync_clean(&service);
        a.sync_clean(&service);
        let winner = if hash(b"one") > hash(b"two") { "one" } else { "two" };
        assert_same(&service, &a, &b, &[("a.md", winner)]);
    }
}

#[test]
fn a_clock_in_the_future_does_not_beat_later_edits() {
    let (service, mut a, mut b) = synced(&[("a.md", "old")]);
    a.now = minute(10);
    a.write("a.md", "from the future", minute(100_000));
    a.sync_clean(&service);
    assert_eq!(service.files.lock().unwrap()[0].listed().modified, minute(10));
    b.now = minute(20);
    b.write("a.md", "really later", minute(15));
    b.sync_clean(&service);
    a.now = minute(30);
    a.sync_clean(&service);
    assert_same(&service, &a, &b, &[("a.md", "really later")]);
}

#[test]
fn an_edit_beats_a_deletion_on_either_side() {
    let (service, mut a, mut b) = synced(&[("a.md", "a"), ("b.md", "b"), ("c.md", "c")]);
    a.delete("a.md");
    a.write("b.md", "edited b", minute(1));
    b.write("a.md", "edited a", minute(1));
    b.delete("b.md");
    a.sync_clean(&service);
    b.sync_clean(&service);
    a.sync_clean(&service);
    assert_same(&service, &a, &b, &[("a.md", "edited a"), ("b.md", "edited b"), ("c.md", "c")]);
}

#[test]
fn deleted_on_both_sides_is_forgotten() {
    let (service, mut a, mut b) = synced(&[("a.md", "a"), ("b.md", "b")]);
    a.delete("a.md");
    b.delete("a.md");
    a.sync_clean(&service);
    b.sync_clean(&service);
    assert_same(&service, &a, &b, &[("b.md", "b")]);
    assert!(!a.files.contains_key("a.md") && !b.files.contains_key("a.md"));
}

#[test]
fn a_fresh_link_merges_what_both_sides_hold() {
    let service = Service::default();
    let mut a = Computer::new();
    a.write("same.md", "same", minute(5));
    a.write("mine.md", "mine", minute(0));
    a.write("newer here.md", "here", minute(2));
    a.write("newer there.md", "here", minute(1));
    service.add("same.md", "same", minute(1));
    service.add("theirs.md", "theirs", minute(0));
    service.add("newer here.md", "there", minute(1));
    service.add("newer there.md", "there", minute(2));
    a.sync_clean(&service);
    let expected = [
        ("same.md", "same"), ("mine.md", "mine"), ("theirs.md", "theirs"), ("newer here.md", "here"), ("newer there.md", "there"),
    ];
    assert_eq!(a.content(), content(&expected));
    assert_eq!(service.content(), content(&expected));
    assert_eq!(a.replaced(), content(&[("newer there.md", "here")]));
    // Adopted, not sent again.
    assert_eq!(service.files.lock().unwrap().iter().find(|file| file.path == "same.md").unwrap().versions.len(), 1);
}

#[test]
fn a_first_sync_with_an_empty_folder_there_only_uploads() {
    for count in [1, 2, 3, 40] {
        let (service, mut a) = (Service::default(), Computer::new());
        let files = numbered(count);
        files.iter().for_each(|(path, text)| a.write(path, text, minute(0)));
        a.sync_clean(&service);
        assert_eq!(a.content(), content(&borrowed(&files)));
        assert_eq!(service.content(), content(&borrowed(&files)));
        assert!(a.trashed().is_empty() && a.replaced().is_empty());
    }
}

/// The folder there is from a while ago, as when sync was off since, or another computer set it up.
#[test]
fn a_first_sync_with_an_older_folder_there_keeps_what_is_newer_here() {
    let (service, mut a) = (Service::default(), Computer::new());
    let names = numbered(30);
    for (path, _) in &names {
        a.write(path, "today", minute(100));
        service.add(path, "last month", minute(1));
    }
    a.write("made since.md", "new", minute(90));
    service.add("deleted here since.md", "old", minute(1));
    a.sync_clean(&service);

    let mut expected: Vec<_> = names.iter().map(|(path, _)| (path.as_str(), "today")).collect();
    expected.extend([("made since.md", "new"), ("deleted here since.md", "old")]);
    assert_eq!(a.content(), content(&expected));
    assert_eq!(service.content(), content(&expected));
    assert!(a.trashed().is_empty() && a.replaced().is_empty());
    assert!(service.history().contains("last month"));
}

/// The other way round: the old folder is here, and must not undo the work there.
#[test]
fn a_first_sync_from_an_older_folder_here_does_not_undo_the_newer_there() {
    let (service, mut a, mut b) = synced(&[("a.md", "today"), ("b.md", "today")]);
    b.files.clear();
    b.write("a.md", "last month", minute(-50));
    b.write("b.md", "last month", minute(-50));
    b.sync_clean(&service);
    a.sync_clean(&service);
    assert_same(&service, &a, &b, &[("a.md", "today"), ("b.md", "today")]);
    assert_eq!(b.replaced(), content(&[("a.md", "last month"), ("b.md", "last month")]));
}

#[test]
fn a_preview_says_what_a_first_pass_would_do_and_changes_nothing() {
    let (service, a) = (Service::default(), Computer::new());
    a.write("same.md", "same", minute(5));
    a.write("mine.md", "mine", minute(0));
    a.write("newer here.md", "here", minute(2));
    a.write("newer there.md", "here", minute(1));
    service.add("same.md", "same", minute(1));
    service.add("theirs 1.md", "theirs", minute(0));
    service.add("theirs 2.md", "theirs", minute(0));
    service.add("newer here.md", "there", minute(1));
    service.add("newer there.md", "there", minute(2));
    let (here, there) = (a.content(), service.content());
    assert_eq!(preview(&a.root(), FOLDER, &service).unwrap(), Preview {
        same: 1,
        only_here: 1,
        only_there: 2,
        newer_here: 1,
        newer_there: 1,
        differing: vec!["newer here.md".into(), "newer there.md".into()],
    });
    assert_eq!((a.content(), service.content()), (here, there));
}

/// One computer is off while the other goes on, and both changed something outside Glade.
#[test]
fn a_computer_back_after_a_long_time_catches_up_and_loses_nothing() {
    let (service, mut a, mut b) = synced(&[
        ("untouched.md", "0"), ("deleted by a.md", "1"), ("deleted by b.md", "2"),
        ("deleted by a, edited by b.md", "3"), ("edited by a, deleted by b.md", "4"),
        ("edited by both.md", "5"), ("edited by a.md", "6"), ("edited by b.md", "7"),
    ]);
    a.delete("deleted by a.md");
    a.delete("deleted by a, edited by b.md");
    a.write("edited by a, deleted by b.md", "4a", minute(10));
    a.write("edited by both.md", "5a", minute(10));
    a.write("edited by a.md", "6a", minute(10));
    a.sync_clean(&service);
    a.write("new from a.md", "8a", minute(20));
    a.sync_clean(&service);
    // Never synced until now, though older than what A did.
    b.delete("deleted by b.md");
    b.delete("edited by a, deleted by b.md");
    b.write("deleted by a, edited by b.md", "3b", minute(5));
    b.write("edited by both.md", "5b", minute(5));
    b.write("edited by b.md", "7b", minute(5));
    b.sync_clean(&service);
    a.sync_clean(&service);
    assert_same(&service, &a, &b, &[
        ("untouched.md", "0"), ("deleted by a, edited by b.md", "3b"), ("edited by a, deleted by b.md", "4a"),
        ("edited by both.md", "5a"), ("edited by a.md", "6a"), ("edited by b.md", "7b"), ("new from a.md", "8a"),
    ]);
    // What went away on a computer without its user doing it there is in reach.
    assert_eq!(b.trashed(), HashSet::from(["1".to_string()]));
    assert_eq!(b.replaced(), content(&[("edited by both.md", "5b")]));
}

/// Stopping forgets the baseline, on one computer or on both.
#[test]
fn syncing_again_after_stopping_deletes_nothing() {
    for both in [false, true] {
        let names = numbered(20);
        let (service, mut a, mut b) = synced(&borrowed(&names));
        b.files.clear();
        if both {
            a.files.clear();
        }
        names[..15].iter().for_each(|(path, _)| b.delete(path));
        b.write(&names[19].0, "edited while stopped", minute(9));
        b.write("new.md", "new", minute(9));
        for computer in [&mut b, &mut a] {
            computer.sync_clean(&service);
        }
        let mut all = borrowed(&names);
        all[19].1 = "edited while stopped";
        all.push(("new.md", "new"));
        assert_same(&service, &a, &b, &all);
        assert!(a.trashed().is_empty() && b.trashed().is_empty());
    }
}

/// A part of the folder is empty for a while, as when a disk isn't mounted.
#[test]
fn a_vanished_part_of_a_large_folder_asks() {
    let mut files = numbered(60);
    files.iter_mut().take(15).for_each(|(path, _)| *path = format!("disk/{path}"));
    let (service, mut a, _b) = synced(&borrowed(&files));
    fs::rename(a.at("disk"), a.dir.path().join("unmounted")).unwrap();
    fs::create_dir(a.at("disk")).unwrap();
    assert_eq!(a.sync(&service).needs_review, Some(Counts { here: 0, there: 15 }));
    assert_eq!(service.live(), 60);
    fs::remove_dir(a.at("disk")).unwrap();
    fs::rename(a.dir.path().join("unmounted"), a.at("disk")).unwrap();
    a.sync_clean(&service);
    assert_eq!(service.live(), 60);
}

#[test]
fn many_deletions_ask_first_then_delete_or_restore() {
    for apply in [false, true] {
        let files = numbered(12);
        let (service, mut a, mut b) = synced(&borrowed(&files));
        files.iter().for_each(|(path, _)| a.delete(path));
        a.write("new.md", "new", minute(1));
        let counts = Counts { here: 0, there: 12 };
        assert_eq!(a.sync(&service).needs_review, Some(counts));
        assert_eq!(service.live(), 13, "other files still move");
        assert_eq!(a.sync(&service).needs_review, Some(counts), "it keeps asking");

        // Agreeing to fewer isn't agreeing to these.
        let fewer = Deletions::Apply(Counts { here: 0, there: 11 });
        assert_eq!(a.try_sync(&service, fewer).unwrap().needs_review, Some(counts));
        assert_eq!(service.live(), 13);

        let out = a.try_sync(&service, Deletions::Apply(counts)).unwrap();
        assert_eq!((out.needs_review, out.moved), (None, 12));
        assert_eq!(service.content(), content(&[("new.md", "new")]));

        // The other computer is asked in turn, about its own files.
        let counts = Counts { here: 12, there: 0 };
        let out = b.sync(&service);
        assert_eq!(out.needs_review, Some(counts));
        assert!(out.deletes_here.iter().eq(files.iter().map(|(path, _)| path)) && out.deletes_there.is_empty());
        assert_eq!(b.content().len(), 13);
        if apply {
            b.try_sync(&service, Deletions::Apply(counts)).unwrap();
            assert_same(&service, &a, &b, &[("new.md", "new")]);
            assert_eq!(b.trashed().len(), 12);
        } else {
            let out = b.try_sync(&service, Deletions::Restore).unwrap();
            assert_eq!((out.needs_review, out.moved), (None, 12));
            a.sync_clean(&service);
            let mut all = borrowed(&files);
            all.push(("new.md", "new"));
            assert_same(&service, &a, &b, &all);
        }
    }
}

#[test]
fn keeping_deleted_files_brings_them_back_even_when_interrupted() {
    let files = numbered(12);
    let (service, mut a, b) = synced(&borrowed(&files));
    files.iter().for_each(|(path, _)| a.delete(path));
    assert!(a.sync(&service).needs_review.is_some());
    let calls = AtomicU32::new(0);
    service.on(move |op, _| {
        let runs_out = || calls.fetch_add(1, Ordering::Relaxed) >= 3;
        if op == Op::Download && runs_out() { Err(SyncError::Network("gone".into())) } else { Ok(()) }
    });
    assert!(a.try_sync(&service, Deletions::Restore).is_err());
    assert_eq!(a.content().len(), 3);
    // Glade was closed meanwhile: only what was saved is known.
    a.files = a.saved.clone();
    service.calm();
    a.sync_clean(&service);
    assert_same(&service, &a, &b, &borrowed(&files));
}

#[test]
fn renaming_a_large_folder_does_not_ask() {
    let files: Vec<_> = numbered(20).into_iter().map(|(path, content)| (format!("old/{path}"), content)).collect();
    let (service, mut a, mut b) = synced(&borrowed(&files));
    fs::rename(a.at("old"), a.at("new")).unwrap();
    a.sync_clean(&service);
    b.sync_clean(&service);
    let moved: Vec<_> = files.iter().map(|(path, content)| (path.replace("old/", "new/"), content.clone())).collect();
    assert_same(&service, &a, &b, &borrowed(&moved));
    assert!(!b.at("old").exists());
}

#[test]
fn a_file_missing_only_from_the_listing_is_kept() {
    let (service, mut a, _) = synced(&[("a.md", "a"), ("b.md", "b")]);
    service.unlisted.lock().unwrap().insert("a.md".into());
    let out = a.sync(&service);
    assert!(out.skipped["a.md"].contains("Kept here"));
    assert_eq!(a.content(), content(&[("a.md", "a"), ("b.md", "b")]));
    service.unlisted.lock().unwrap().clear();
    a.sync_clean(&service);
    assert_eq!(service.live(), 2);
}

#[test]
fn a_file_renamed_at_the_service_is_renamed_here() {
    let (service, mut a, mut b) = synced(&[("a.md", "a"), ("b.md", "b")]);
    service.rename("a.md", "sub/c.md");
    a.sync_clean(&service);
    b.sync_clean(&service);
    assert_same(&service, &a, &b, &[("b.md", "b"), ("sub/c.md", "a")]);
}

#[test]
fn a_file_renamed_at_the_service_to_a_refused_name_is_kept_here() {
    let (service, mut a, _) = synced(&[("a.md", "a"), ("b.md", "b")]);
    service.rename("a.md", "x\\y.md");
    let out = a.sync(&service);
    assert!(out.skipped.contains_key("a.md") && out.skipped.contains_key("x\\y.md"));
    assert_eq!(a.read("a.md").as_deref(), Some("a"));
}

#[test]
fn three_files_are_not_all_deleted_without_asking() {
    let (service, mut a, _b) = synced(&[("a.md", "a"), ("b.md", "b"), ("c.md", "c")]);
    // The folder is there but empty, as when its disk isn't mounted.
    ["a.md", "b.md", "c.md"].iter().for_each(|path| a.delete(path));
    assert_eq!(a.sync(&service).needs_review, Some(Counts { here: 0, there: 3 }));
    assert_eq!(service.live(), 3);
}

#[test]
fn an_emptied_side_asks_however_few_files_there_were() {
    for count in [1, 2] {
        let files = numbered(count);
        // Emptied there: nothing goes here until the user agrees, and "Keep them" fills it again.
        let (service, mut a, mut b) = synced(&borrowed(&files));
        service.files.lock().unwrap().iter_mut().for_each(|file| file.trashed = true);
        assert_eq!(a.sync(&service).needs_review, Some(Counts { here: count, there: 0 }));
        assert_eq!(a.content(), content(&borrowed(&files)));
        a.try_sync(&service, Deletions::Restore).unwrap();
        b.sync_clean(&service);
        assert_same(&service, &a, &b, &borrowed(&files));

        // Emptied here.
        files.iter().for_each(|(path, _)| a.delete(path));
        assert_eq!(a.sync(&service).needs_review, Some(Counts { here: 0, there: count }));
        assert_eq!(service.live(), count);
    }
    // One file in place of another empties nothing.
    let (service, mut a, mut b) = synced(&[("a.md", "a")]);
    a.delete("a.md");
    a.write("b.md", "b", minute(1));
    a.sync_clean(&service);
    b.sync_clean(&service);
    assert_same(&service, &a, &b, &[("b.md", "b")]);
}

/// As when an old backup was put back on another computer, or an old version at the service.
#[test]
fn an_older_version_that_arrives_leaves_a_copy_of_the_newer() {
    let (service, mut a, mut b) = synced(&[("sub/a.md", "today"), ("b.md", "today")]);
    b.write("sub/a.md", "last month", minute(-50));
    b.write("b.md", "tomorrow", minute(50));
    b.sync_clean(&service);
    a.sync_clean(&service);
    assert_same(&service, &a, &b, &[("sub/a.md", "last month"), ("b.md", "tomorrow")]);
    assert_eq!(a.replaced(), content(&[("sub/a.md", "today")]));
}

#[test]
fn a_missing_folder_stops_the_pass() {
    let (service, mut a, _b) = synced(&[("a.md", "a")]);
    fs::rename(a.root(), a.dir.path().join("elsewhere")).unwrap();
    assert!(matches!(a.try_sync(&service, Deletions::Ask), Err(SyncError::Local(_))));
    assert!(!a.root().exists(), "it isn't made again");
    assert_eq!(service.live(), 1);
    assert!(a.files.contains_key("a.md"));
}

#[test]
fn a_service_without_the_folder_changes_nothing_here() {
    let (service, mut a, _b) = synced(&[("a.md", "a")]);
    service.on(|op, _| if op == Op::List { Err(SyncError::RemoteFolderMissing) } else { Ok(()) });
    a.write("b.md", "b", minute(1));
    assert_eq!(a.try_sync(&service, Deletions::Ask), Err(SyncError::RemoteFolderMissing));
    assert_eq!(a.content(), content(&[("a.md", "a"), ("b.md", "b")]));
}

#[cfg(unix)]
#[test]
fn what_cannot_be_read_is_not_deleted() {
    use std::os::unix::fs::PermissionsExt;
    let mode = |path: PathBuf, mode| fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
    let (service, mut a, _b) = synced(&[("sub/a.md", "a"), ("b.md", "b"), ("c.md", "c"), ("d.md", "d")]);
    mode(a.at("sub"), 0o000);
    let readable = fs::read_dir(a.at("sub")).is_ok(); // As root, nothing is out of reach.
    let result = a.try_sync(&service, Deletions::Ask);
    mode(a.at("sub"), 0o755);
    if readable {
        return;
    }
    assert!(matches!(result, Err(SyncError::Local(_))), "{result:?}");
    assert_eq!(service.live(), 4);

    // One file that can't be read is left out, and the rest goes on.
    a.write("b.md", "changed b", minute(1));
    a.write("c.md", "changed c", minute(1));
    mode(a.at("b.md"), 0o000);
    let out = a.sync(&service);
    mode(a.at("b.md"), 0o644);
    assert_eq!(out.skipped.keys().collect::<Vec<_>>(), ["b.md"]);
    assert_eq!((service.content()["b.md"].as_str(), service.content()["c.md"].as_str()), ("b", "changed c"));
    a.sync_clean(&service);
    assert_eq!(service.content()["b.md"], "changed b");
}

#[test]
fn names_that_are_not_plain_paths_never_touch_the_disk() {
    let service = Service::default();
    let mut a = Computer::new();
    let bad = [
        "../out.md", "a/../../out.md", "/etc/out.md", "a//b.md", "", ".", "..", "./a.md", ".hidden.md", ".git/config",
        "sub/.hidden/a.md", "back\\slash.md", "..\\out.md", "new\nline.md", "nul\0.md", "node_modules/a.md", "x/target/a.md", "a/",
    ];
    bad.iter().for_each(|path| {
        service.add(path, "bad", minute(0));
    });
    service.add("good.md", "good", minute(0));
    let out = a.sync(&service);
    assert_eq!(out.skipped.len(), bad.len(), "{:?}", out.skipped);
    assert_eq!(a.content(), content(&[("good.md", "good")]));
    assert_eq!(read_all(a.dir.path()).len(), 1);
    assert_eq!(service.live(), bad.len() + 1);
}

#[test]
fn windows_names() {
    for name in ["a.md", "con air.md", "COM10", "common.md", "ünï.md"] {
        assert!(is_windows_name(name), "{name}");
    }
    for name in ["a:b.md", "what?.md", "CON", "con.md", "LPT1.txt", "nul.tar.gz", "dot.", "space ", "a|b"] {
        assert!(!is_windows_name(name), "{name}");
    }
}

#[cfg(unix)]
#[test]
fn names_the_service_side_would_refuse_stay_here() {
    use std::os::unix::ffi::OsStrExt;
    let (service, mut a, mut b) = synced(&[("a.md", "a")]);
    a.write("back\\slash.md", "x", minute(0));
    a.write("new\nline/b.md", "x", minute(0));
    let invalid = a.root().join(std::ffi::OsStr::from_bytes(b"\xff.md"));
    let has_invalid = fs::write(&invalid, "x").is_ok(); // Not every disk allows it.
    a.write(".hidden.md", "x", minute(0));
    a.write("node_modules/x.md", "x", minute(0));
    for _ in 0..2 {
        let out = a.sync(&service);
        assert_eq!(out.skipped.len(), 2 + usize::from(has_invalid), "{:?}", out.skipped);
        b.sync_clean(&service);
    }
    assert_eq!(service.content(), content(&[("a.md", "a")]));
    assert!(a.at("back\\slash.md").exists() && a.at("new\nline/b.md").exists());
}

#[cfg(unix)]
#[test]
fn nothing_is_written_or_deleted_through_a_symlink() {
    use std::os::unix::fs::symlink;
    let (service, mut a, mut b) = synced(&[("a.md", "a"), ("sub/b.md", "b"), ("c.md", "c"), ("d.md", "d")]);
    let outside = a.dir.path().join("outside");
    fs::create_dir(&outside).unwrap();
    fs::write(outside.join("b.md"), "outside").unwrap();
    // A link nobody else has a file for isn't worth a word.
    symlink(&outside, a.at("only here")).unwrap();
    a.sync_clean(&service);

    fs::remove_dir_all(a.at("sub")).unwrap();
    symlink(&outside, a.at("sub")).unwrap();
    a.delete("a.md");
    symlink(outside.join("b.md"), a.at("a.md")).unwrap();
    b.write("a.md", "a2", minute(1));
    b.write("sub/b.md", "b2", minute(1));
    b.write("sub/new.md", "new", minute(1));
    b.sync_clean(&service);
    let out = a.sync(&service);
    assert_eq!(out.skipped.keys().collect::<Vec<_>>(), ["a.md", "sub"]);
    // And when the files go at the service.
    b.delete("sub/b.md");
    b.delete("a.md");
    b.sync_clean(&service);
    a.sync(&service);
    assert_eq!(read_all(&outside), content(&[("b.md", "outside")]));
    assert!(a.at("sub").is_symlink() && a.at("a.md").is_symlink());
}

#[test]
fn a_folder_and_a_file_with_the_same_name_are_left_alone() {
    let (service, mut a, mut b) = synced(&[("keep.md", "k")]);
    a.write("x", "file", minute(0));
    b.write("x/inside.md", "in a folder", minute(0));
    a.sync_clean(&service);
    for _ in 0..2 {
        assert!(!b.sync(&service).skipped.is_empty());
        a.sync_clean(&service);
    }
    assert_eq!(b.read("x/inside.md").unwrap(), "in a folder");
    assert_eq!(a.read("x").unwrap(), "file");
    // Out of the way, both get everything.
    fs::rename(b.at("x"), b.at("y")).unwrap();
    b.sync_clean(&service);
    a.sync_clean(&service);
    assert_same(&service, &a, &b, &[("keep.md", "k"), ("x", "file"), ("y/inside.md", "in a folder")]);

    // A synced file that became a folder isn't taken as deleted.
    a.delete("x");
    a.write("x/new.md", "new", minute(1));
    assert!(!a.sync(&service).skipped.is_empty());
    assert_eq!(service.content()["x"], "file");
}

#[test]
fn of_duplicates_the_newest_counts_and_the_others_are_trashed() {
    let service = Service::default();
    let (mut a, mut b) = (Computer::new(), Computer::new());
    service.add("a.md", "old", minute(1));
    let kept = service.add("a.md", "newest", minute(3));
    service.add("a.md", "middle", minute(2));
    service.add("tie.md", "first", minute(1));
    service.add("tie.md", "second", minute(1));
    a.sync_clean(&service);
    b.sync_clean(&service);
    assert_same(&service, &a, &b, &[("a.md", "newest"), ("tie.md", "second")]);
    assert!(service.files.lock().unwrap().iter().any(|file| file.id == kept && !file.trashed));
}

#[test]
fn duplicates_stay_until_the_newest_arrived() {
    let service = Service::default();
    let mut a = Computer::new();
    service.add("a.md", "old", minute(1));
    service.add("a.md", "newest", minute(3));
    service.on(|op, _| if op == Op::Download { Err(SyncError::File("no".into())) } else { Ok(()) });
    let out = a.sync(&service);
    assert_eq!((out.failed, out.moved, service.live()), (1, 0, 2));
}

#[test]
fn both_computers_making_the_same_file_at_once_end_up_with_one() {
    let (service, mut a, mut b) = synced(&[("keep.md", "k")]);
    a.write("new.md", "from a", minute(1));
    b.write("new.md", "from b", minute(2));
    // b's whole upload lands between a's listing and a's upload.
    let service = Arc::new(service);
    let (other, once) = (Arc::downgrade(&service), AtomicBool::new(false));
    service.on(move |op, path| {
        if op == Op::Upload && !once.swap(true, Ordering::Relaxed) {
            other.upgrade().unwrap().add(path, "from b", minute(2));
        }
        Ok(())
    });
    a.sync_clean(&service);
    service.calm();
    assert_eq!(service.live(), 3);
    b.sync_clean(&service);
    a.sync_clean(&service);
    assert_same(&service, &a, &b, &[("keep.md", "k"), ("new.md", "from b")]);
    assert!(service.history().contains("from a"));
}

#[test]
fn a_file_edited_during_its_download_is_left_for_the_next_pass() {
    // The second has the size and time the scan saw: only reading it again tells.
    for (edited_to, modified) in [("mine, longer", minute(5)), ("neW", minute(0))] {
        let (service, mut a, mut b) = synced(&[("a.md", "old")]);
        b.write("a.md", "new", minute(1));
        b.sync_clean(&service);
        let file = a.at("a.md");
        service.on(move |op, _| {
            if op == Op::Downloaded {
                write(&file, edited_to, modified);
            }
            Ok(())
        });
        let out = a.sync(&service);
        assert!(out.unsettled && out.moved == 0);
        assert_eq!(a.content(), content(&[("a.md", edited_to)]), "and no temporary file is left");
        // Then both are changed, and the later one wins.
        service.calm();
        a.sync_clean(&service);
        b.sync_clean(&service);
        let wins = if edited_to == "neW" { "new" } else { edited_to };
        assert_same(&service, &a, &b, &[("a.md", wins)]);
        assert_eq!(a.replaced().len(), usize::from(wins == "new"));
    }
}

#[test]
fn a_file_that_appears_during_a_download_is_not_replaced() {
    let (service, mut a, mut b) = synced(&[("keep.md", "k")]);
    b.write("new.md", "theirs", minute(1));
    b.sync_clean(&service);
    let file = a.at("new.md");
    service.on(move |op, _| {
        if op == Op::Downloaded {
            write(&file, "mine", minute(2));
        }
        Ok(())
    });
    assert_eq!(a.sync(&service).skipped.len(), 1);
    assert_eq!(a.read("new.md").unwrap(), "mine");
    service.calm();
    a.sync_clean(&service);
    b.sync_clean(&service);
    assert_same(&service, &a, &b, &[("keep.md", "k"), ("new.md", "mine")]);
}

#[test]
fn a_file_edited_during_its_upload_goes_up_again() {
    let (service, mut a, mut b) = synced(&[("a.md", "old")]);
    a.write("a.md", "first", minute(1));
    let file = a.at("a.md");
    service.on(move |op, _| {
        if op == Op::Upload {
            write(&file, "later", minute(1));
        }
        Ok(())
    });
    assert!(a.sync(&service).unsettled);
    // It changes once more, to what the scan had seen, size and time included.
    a.write("a.md", "first", minute(1));
    service.calm();
    a.sync_clean(&service);
    b.sync_clean(&service);
    assert_same(&service, &a, &b, &[("a.md", "first")]);
}

#[test]
fn an_edit_right_before_a_deletion_is_kept() {
    let (service, mut a, mut b) = synced(&[("a.md", "a"), ("b.md", "b"), ("c.md", "c")]);
    b.delete("a.md");
    b.write("b.md", "b2", minute(1));
    b.sync_clean(&service);
    let file = a.at("a.md");
    service.on(move |op, _| {
        if op == Op::Download {
            write(&file, "edited", minute(2));
        }
        Ok(())
    });
    assert!(a.sync(&service).unsettled);
    service.calm();
    a.sync_clean(&service);
    b.sync_clean(&service);
    assert_same(&service, &a, &b, &[("a.md", "edited"), ("b.md", "b2"), ("c.md", "c")]);
}

#[test]
fn a_download_that_does_not_match_replaces_nothing() {
    let (service, mut a, mut b) = synced(&[("a.md", "a")]);
    b.write("a.md", "a2", minute(1));
    b.sync_clean(&service);
    // The service has a newer version by the time it is asked for the content.
    let service = Arc::new(service);
    let other = Arc::downgrade(&service);
    service.on(move |op, _| {
        if op == Op::Download {
            other.upgrade().unwrap().files.lock().unwrap()[0].versions.push((b"a3".to_vec(), minute(3)));
        }
        Ok(())
    });
    let out = a.sync(&service);
    assert_eq!((out.failed, a.read("a.md").unwrap().as_str()), (1, "a"));
    service.calm();
    a.sync_clean(&service);
    assert_eq!(a.read("a.md").unwrap(), "a3");
}

#[test]
fn a_same_size_edit_within_the_clock_tick_is_noticed() {
    let (service, mut a, mut b) = (Service::default(), Computer::new(), Computer::new());
    // Written just now, so the next edit could carry the same time.
    let now = Utc::now();
    a.write("a.md", "one", now);
    a.sync_clean(&service);
    a.write("a.md", "two", now);
    a.sync_clean(&service);
    b.sync_clean(&service);
    assert_same(&service, &a, &b, &[("a.md", "two")]);
}

#[test]
fn an_unchanged_file_is_not_read_again() {
    let (service, mut a, _b) = synced(&[("a.md", "one")]);
    // Same size and an old time: taken as unchanged, which shows that it wasn't read.
    a.write("a.md", "two", minute(0));
    a.sync_clean(&service);
    assert_eq!(service.content()["a.md"], "one");
}

#[test]
fn one_bad_file_does_not_stop_the_others() {
    let (service, mut a, mut b) = (Service::default(), Computer::new(), Computer::new());
    ["a.md", "bad.md", "c.md"].iter().for_each(|path| a.write(path, path, minute(0)));
    service.on(|_, path| if path == "bad.md" { Err(SyncError::File("Not this one".into())) } else { Ok(()) });
    let out = a.sync(&service);
    assert_eq!((out.moved, out.failed), (2, 1));
    assert_eq!(out.skipped, content(&[("bad.md", "Not this one")]));
    service.calm();
    a.sync_clean(&service);
    b.sync_clean(&service);
    assert_same(&service, &a, &b, &[("a.md", "a.md"), ("bad.md", "bad.md"), ("c.md", "c.md")]);
}

#[test]
fn a_moved_file_is_not_deleted_before_it_arrived() {
    let (service, mut a, mut b) = synced(&[("a.md", "text"), ("b.md", "b")]);
    fs::rename(b.at("a.md"), b.at("moved.md")).unwrap();
    b.sync_clean(&service);
    service.on(|op, _| if op == Op::Download { Err(SyncError::File("no".into())) } else { Ok(()) });
    assert_eq!(a.sync(&service).failed, 1);
    assert_eq!(a.read("a.md").unwrap(), "text");
    service.calm();
    a.sync_clean(&service);
    assert_same(&service, &a, &b, &[("moved.md", "text"), ("b.md", "b")]);
}

#[test]
fn losing_the_network_midway_loses_nothing() {
    for op in [Op::Upload, Op::Download, Op::Trash] {
        let files = numbered(40);
        let (service, mut a, mut b) = synced(&borrowed(&files));
        let mut expected = content(&borrowed(&files));
        for (n, (path, _)) in files.iter().enumerate() {
            match n % 5 {
                0 => {
                    a.write(path, &format!("a{n}"), minute(1));
                    expected.insert(path.clone(), format!("a{n}"));
                }
                1 => {
                    b.write(path, &format!("b{n}"), minute(1));
                    expected.insert(path.clone(), format!("b{n}"));
                }
                2 => {
                    a.delete(path);
                    expected.remove(path);
                }
                _ => {}
            }
        }
        b.sync_clean(&service);
        let calls = AtomicU32::new(0);
        service.on(move |at, _| {
            if at == op && calls.fetch_add(1, Ordering::Relaxed) >= 2 {
                return Err(SyncError::Network("cable".into()));
            }
            Ok(())
        });
        for _ in 0..3 {
            assert!(matches!(a.try_sync(&service, Deletions::Ask), Err(SyncError::Network(_))));
            assert_eq!(a.saved, a.files, "what was done is saved");
            assert!(op == Op::Trash || service.live() == 40, "no deletions after a cut");
        }
        // Closed and opened again, with the network back.
        a.files = a.saved.clone();
        service.calm();
        a.sync_clean(&service);
        b.sync_clean(&service);
        let expected: Vec<_> = expected.into_iter().collect();
        assert_same(&service, &a, &b, &borrowed(&expected));
    }
}

#[test]
fn losing_the_baseline_only_merges() {
    let (service, mut a, _b) = synced(&[("a.md", "a"), ("b.md", "b")]);
    a.write("a.md", "a2", minute(1));
    a.files.clear();
    a.sync_clean(&service);
    assert_eq!(a.content(), content(&[("a.md", "a2"), ("b.md", "b")]));
    assert_eq!(service.content(), a.content());
}

#[test]
fn a_stopped_pass_goes_on_later() {
    let (service, mut a, mut b) = (Service::default(), Computer::new(), Computer::new());
    let files = numbered(30);
    files.iter().for_each(|(path, text)| a.write(path, text, minute(0)));
    a.cancel = Arc::new(AtomicBool::new(true));
    assert_eq!(a.try_sync(&service, Deletions::Ask), Err(SyncError::Cancelled));
    assert_eq!(service.live(), 0);
    a.cancel = Arc::new(AtomicBool::new(false));
    a.sync_clean(&service);
    b.sync_clean(&service);
    assert_same(&service, &a, &b, &borrowed(&files));
}

#[test]
fn only_old_temporary_files_are_cleaned_up() {
    let (service, mut a, _b) = synced(&[("sub/a.md", "a")]);
    a.write("sub/.glade-sync-old.tmp", "x", minute(0));
    a.write("sub/.glade-sync-new.tmp", "x", Utc::now());
    a.write("sub/.other.tmp", "x", minute(0));
    a.sync_clean(&service);
    assert!(!a.at("sub/.glade-sync-old.tmp").exists());
    assert!(a.at("sub/.glade-sync-new.tmp").exists() && a.at("sub/.other.tmp").exists());
}

#[test]
fn names_that_differ_in_case_clash_in_any_part() {
    let clashing = |taken: &[&'static str], new: &[&'static str]| {
        let mut found: Vec<_> = clashing_names(taken.iter().copied(), new.iter().copied()).into_iter().collect();
        found.sort();
        found
    };
    assert_eq!(clashing(&["a.md"], &["A.md", "b.md"]), ["A.md"]);
    assert_eq!(clashing(&["Notes", "Notes/a.md"], &["notes/b.md", "Notes/c.md"]), ["notes/b.md"]);
    assert_eq!(clashing(&[], &["É.md", "é.md", "x/a.md", "X/b.md"]), ["X/b.md", "é.md"]);
    assert!(clashing(&["a.md"], &["b.md", "sub/a.md", "sub/b.md"]).is_empty());
}

fn synced_ignoring_case(files: &[(&str, &str)]) -> (Service, Computer, Computer) {
    let (service, mut a, mut b) = (Service { ignores_case: true, ..Service::default() }, Computer::new(), Computer::new());
    for (path, content) in files {
        a.write(path, content, minute(0));
    }
    a.sync_clean(&service);
    b.sync_clean(&service);
    (service, a, b)
}

/// The dangerous one: uploading the new name and deleting the old would delete the file.
#[test]
fn a_change_of_case_keeps_the_file_where_the_service_ignores_case() {
    let (service, mut a, mut b) = synced_ignoring_case(&[("docs/note.md", "1"), ("docs/other.md", "2"), ("x.md", "3")]);
    fs::rename(a.at("docs"), a.at("Docs")).unwrap();
    fs::rename(a.at("Docs/note.md"), a.at("Docs/Note.md")).unwrap();
    for _ in 0..2 {
        a.sync_clean(&service);
        b.sync_clean(&service);
    }
    assert_eq!(a.content(), content(&[("Docs/Note.md", "1"), ("Docs/other.md", "2"), ("x.md", "3")]));
    // The others keep their spelling, and nobody lost anything.
    assert_eq!(service.content(), content(&[("docs/note.md", "1"), ("docs/other.md", "2"), ("x.md", "3")]));
    assert_eq!(b.content(), service.content());

    // Edits, new files and deletions still go both ways between the two spellings.
    a.write("Docs/Note.md", "1a", minute(1));
    a.write("Docs/new.md", "4", minute(1));
    b.delete("docs/other.md");
    a.sync_clean(&service);
    b.sync_clean(&service);
    a.sync_clean(&service);
    assert_eq!(a.content(), content(&[("Docs/Note.md", "1a"), ("Docs/new.md", "4"), ("x.md", "3")]));
    assert_eq!(b.content(), content(&[("docs/note.md", "1a"), ("docs/new.md", "4"), ("x.md", "3")]));
    a.delete("Docs/Note.md");
    a.sync_clean(&service);
    b.sync_clean(&service);
    assert_eq!(b.content(), content(&[("docs/new.md", "4"), ("x.md", "3")]));
    assert_eq!(service.live(), 2);
}

#[test]
fn two_names_that_are_one_at_the_service_both_stay_here() {
    let (service, mut a, mut b) = synced_ignoring_case(&[("note.md", "1")]);
    a.write("Note.md", "another", minute(1));
    a.write("NOTE.md", "1", minute(1));
    a.write("Caf\u{e9}.md", "composed", minute(1));
    a.write("cafe\u{301}.md", "decomposed", minute(1));
    let before = a.content();
    for _ in 0..2 {
        let out = a.sync(&service);
        assert_eq!(out.skipped.len(), 3, "{:?}", out.skipped);
        assert!(out.skipped.values().all(|why| why.contains("upper and lower case")));
        b.sync_clean(&service);
    }
    assert_eq!(a.content(), before);
    assert_eq!(service.live(), 2);
    assert_eq!(service.content()["note.md"], "1");
    assert_eq!(b.content(), service.content());
}

#[test]
fn a_first_merge_matches_names_whatever_their_case() {
    let service = Service { ignores_case: true, ..Service::default() };
    let mut a = Computer::new();
    service.add("Ideas/Garden.md", "same", minute(0));
    service.add("Ideas/Shed.md", "there", minute(2));
    a.write("ideas/garden.md", "same", minute(1));
    a.write("ideas/shed.md", "here", minute(1));
    let preview = preview(&a.root(), FOLDER, &service).unwrap();
    assert_eq!((preview.same, preview.newer_there, preview.only_here, preview.only_there), (1, 1, 0, 0));
    a.sync_clean(&service);
    assert_eq!(a.content(), content(&[("ideas/garden.md", "same"), ("ideas/shed.md", "there")]));
    assert_eq!(a.replaced(), content(&[("ideas/shed.md", "here")]));
}

#[test]
fn names_that_differ_in_case_never_overwrite_each_other() {
    let service = Service::default();
    let mut a = Computer::new();
    service.add("Note.md", "upper", minute(0));
    service.add("note.md", "lower", minute(1));
    let out = a.sync(&service);
    if ignores_case(&a.root()) {
        assert_eq!((a.content().len(), out.skipped.len()), (1, 1));
        a.sync(&service);
        assert_eq!(service.live(), 2);
    } else {
        assert_eq!(a.content(), content(&[("Note.md", "upper"), ("note.md", "lower")]));
    }
}

#[test]
fn a_new_file_never_replaces_one() {
    let dir = tempfile::tempdir().unwrap();
    let (from, to) = (dir.path().join("from"), dir.path().join("to"));
    fs::write(&from, "new").unwrap();
    fs::write(&to, "there").unwrap();
    assert!(!place_new(&from, &to).unwrap());
    assert_eq!(fs::read_to_string(&to).unwrap(), "there");
    fs::remove_file(&to).unwrap();
    assert!(place_new(&from, &to).unwrap());
    assert_eq!(fs::read_to_string(&to).unwrap(), "new");
}

#[test]
fn a_synced_change_reaches_the_open_editor() {
    let (service, mut a, mut b) = synced(&[("a.md", "old")]);
    // Glade wrote "new" itself once; the file has since gone back to "old".
    watch::write_file(&a.at("a.md"), "new").unwrap();
    a.write("a.md", "old", minute(0));
    b.write("a.md", "new", minute(1));
    b.sync_clean(&service);
    a.sync_clean(&service);
    let seen = watch::process_paths("main", &a.root(), None, vec![a.at("a.md")]);
    assert_eq!(seen.external, [(a.at("a.md"), "modified")]);
}

// Random histories

/// Small and repeatable: xorshift.
struct Random(u64);

impl Random {
    fn new(seed: u64) -> Self {
        Self(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15))
    }

    fn below(&mut self, limit: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 16) % limit
    }
}

const PATHS: [&str; 9] =
    ["a.md", "b.md", "c.md", "sub/a.md", "sub/b.md", "sub/deep/c.md", "ünï/d.md", "e.png", "sub/deep/f.md"];

/// What the user did, to judge the result by.
#[derive(Default)]
struct History {
    /// By path: every content written there with its time.
    writes: BTreeMap<String, Vec<(i64, String)>>,
    deleted: HashSet<String>,
    /// Contents the user wrote over on the computer that had them.
    written_over: HashSet<String>,
    /// When each computer last wrote. Its next write is later, as with a real clock.
    last_write: HashMap<PathBuf, i64>,
}

impl History {
    fn act(&mut self, computer: &Computer, random: &mut Random, clock: &mut i64) {
        let path = PATHS[random.below(PATHS.len() as u64) as usize];
        let before = computer.read(path);
        if random.below(4) == 0 {
            if let Some(content) = before {
                computer.delete(path);
                self.deleted.insert(content);
            }
            return;
        }
        // Sometimes the same time as the last write, which may have been on the other computer.
        let last = self.last_write.entry(computer.root()).or_default();
        // Nor can an edit have the very time of a version that arrived from elsewhere.
        let same = stat(&computer.at(path)).is_ok_and(|now| now.mtime_ms == minute(*clock).timestamp_millis());
        *clock += i64::from(random.below(4) != 0 || same || *last == *clock);
        *last = *clock;
        let content = format!("{path} at {clock}: {}", random.below(1 << 40));
        self.written_over.extend(before);
        computer.write(path, &content, minute(*clock));
        self.writes.entry(path.into()).or_default().push((*clock, content));
    }

    /// Whatever happened, a content the user didn't drop themselves is still somewhere.
    fn assert_nothing_lost(&self, seed: u64, service: &Service, computers: [&Computer; 2]) {
        let mut kept = service.history();
        for computer in computers {
            kept.extend(computer.content().into_values());
            kept.extend(computer.replaced().into_values());
            kept.extend(computer.trashed());
        }
        for (_, content) in self.writes.values().flatten() {
            let dropped = self.written_over.contains(content) || self.deleted.contains(content);
            assert!(dropped || kept.contains(content), "seed {seed}: {content:?} is lost");
        }
    }

    /// The last write to each path is what is left, unless the user deleted that very version.
    fn assert_last_writes_left(&self, seed: u64, left: &BTreeMap<String, String>) {
        for (path, writes) in &self.writes {
            let last = writes.iter().map(|(at, _)| *at).max().unwrap();
            let last: Vec<_> = writes.iter().filter(|(at, _)| *at == last).map(|(_, content)| content).collect();
            let wins = left.get(path).is_some_and(|content| last.contains(&content));
            let was_deleted = last.iter().any(|content| self.deleted.contains(*content));
            assert!(wins || was_deleted, "seed {seed}, {path}: {:?} instead of {last:?}", left.get(path));
        }
    }
}

/// Sync, answering the question about deletions at random. False when the network went.
fn sync_any(computer: &mut Computer, service: &Service, random: &mut Random) -> bool {
    let mut result = computer.try_sync(service, Deletions::Ask);
    if let Ok(Outcome { needs_review: Some(counts), .. }) = result {
        let answer = if random.below(2) == 0 { Deletions::Apply(counts) } else { Deletions::Restore };
        result = computer.try_sync(service, answer);
        assert!(!matches!(result, Ok(Outcome { needs_review: Some(_), .. })), "it was answered");
    }
    match result {
        Ok(_) => true,
        Err(SyncError::Network(_)) => false,
        Err(error) => panic!("{error}"),
    }
}

/// Until nothing moves or asks for another pass.
fn settle(seed: u64, service: &Service, a: &mut Computer, b: &mut Computer) {
    for round in 0.. {
        assert!(round < 6, "seed {seed} never settles");
        let mut busy = false;
        for computer in [&mut *a, &mut *b] {
            let out = computer.try_sync(service, Deletions::Restore).unwrap();
            assert_eq!((out.failed, out.skipped.len()), (0, 0), "seed {seed}: {:?}", out.skipped);
            busy |= out.moved > 0 || out.unsettled;
        }
        if !busy {
            break;
        }
    }
    let expected = a.content();
    assert_eq!(b.content(), expected, "seed {seed}");
    assert_eq!(service.content(), expected, "seed {seed}");
    assert_eq!(service.live(), expected.len(), "seed {seed}: duplicates");
    let hashes: BTreeMap<_, _> = expected.iter().map(|(path, text)| (path, hash(text.as_bytes()))).collect();
    for computer in [a, b] {
        assert_eq!(computer.files.iter().map(|(path, file)| (path, file.hash.clone())).collect::<BTreeMap<_, _>>(), hashes);
    }
}

#[test]
fn random_histories_converge_on_the_last_writes() {
    let (mut cuts, mut conflicts) = (0, 0);
    for seed in 1..=60 {
        let mut random = Random::new(seed);
        let (service, mut a, mut b) = (Service { ignores_case: seed % 2 == 0, ..Service::default() }, Computer::new(), Computer::new());
        let (mut history, mut clock) = (History::default(), 0);
        for _ in 0..80 {
            let computer = if random.below(2) == 0 { &mut a } else { &mut b };
            match random.below(10) {
                0..=6 => history.act(computer, &mut random, &mut clock),
                7 => {
                    // The network goes after a few calls, and Glade restarts from what it saved.
                    let (calls, last) = (AtomicU32::new(0), random.below(5) as u32);
                    service.on(move |_, _| {
                        let cut = calls.fetch_add(1, Ordering::Relaxed) >= last;
                        if cut { Err(SyncError::Network("cable".into())) } else { Ok(()) }
                    });
                    cuts += usize::from(!sync_any(computer, &service, &mut random));
                    service.calm();
                    computer.files = computer.saved.clone();
                }
                _ => {
                    assert!(sync_any(computer, &service, &mut random));
                }
            }
        }
        settle(seed, &service, &mut a, &mut b);
        history.assert_nothing_lost(seed, &service, [&a, &b]);
        history.assert_last_writes_left(seed, &a.content());
        conflicts += a.replaced().len() + b.replaced().len();
    }
    assert!(cuts > 50 && conflicts > 50, "the histories are eventful: {cuts} cuts, {conflicts} conflicts");
}

#[test]
fn passes_at_the_same_time_converge_and_lose_nothing() {
    for seed in 1..=40 {
        let mut random = Random::new(1000 + seed);
        let (service, mut a, mut b) = (Service::default(), Computer::new(), Computer::new());
        let (mut history, mut clock) = (History::default(), 0);
        for _ in 0..12 {
            for _ in 0..random.below(5) {
                history.act(&a, &mut random, &mut clock);
                history.act(&b, &mut random, &mut clock);
            }
            thread::scope(|scope| {
                for computer in [&mut a, &mut b] {
                    // A file that went away under a pass is reported, and fine the next time.
                    let service = &service;
                    scope.spawn(move || computer.try_sync(service, Deletions::Ask).unwrap());
                }
            });
        }
        settle(seed, &service, &mut a, &mut b);
        history.assert_nothing_lost(seed, &service, [&a, &b]);
    }
}

#[test]
fn progress_counts_files_and_bytes_both_ways() {
    let (service, mut a) = (Service::default(), Computer::new());
    a.write("up.md", "12345", minute(1));
    service.add("down.md", "123", minute(1));
    service.on(|op, path| match (op, path) {
        // Long enough to be told about in between.
        (Op::Downloaded, _) => {
            thread::sleep(TICK * 3);
            Ok(())
        }
        (Op::Upload, _) => Err(SyncError::File("no".into())),
        _ => Ok(()),
    });
    a.sync(&service);
    let at = |done, bytes| Moved { done, total: 2, bytes, total_bytes: 8 };
    assert_eq!(a.told.first(), Some(&at(0, 0)));
    // One that failed has no more to come either. The other is all here, but not in place yet.
    assert!(a.told.contains(&at(1, 8)), "{:?}", a.told);
    assert_eq!(a.told.last(), Some(&at(2, 8)));
}

#[test]
fn a_pass_cut_off_in_a_file_leaves_the_rest_for_the_next() {
    let (service, mut a) = (Service::default(), Computer::new());
    a.write("a.md", "1", minute(1));
    let cancel = a.cancel.clone();
    service.on(move |op, _| {
        if op == Op::Upload {
            cancel.store(true, Ordering::Relaxed);
            return Err(SyncError::Local("cut off".into()));
        }
        Ok(())
    });
    assert_eq!(a.try_sync(&service, Deletions::Ask), Err(SyncError::Cancelled));
    assert!(a.files.is_empty());
    service.calm();
    a.cancel = Arc::default();
    a.sync(&service);
    assert_eq!(service.content(), a.content());
}
