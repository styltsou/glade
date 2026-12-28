//! Commands for the terminal, for what plain file tools can't do: they know which notes a
//! link leads to. They run without a window, and work the same while the app is open, which
//! follows them like changes made by any other program.

use std::cell::RefCell;
use std::ffi::OsString;
use std::fmt::Write as _;
use std::fs;
use std::io::Write as _;
use std::path::{Path, PathBuf};

use crate::links::{self, LinkResolver};
use crate::{config, relocate, vault, workspace_state};

const HELP: &str = "\
Glade, a viewer and editor for Markdown files

Usage:
  glade [PATH...]                  Open folders, notes or PDFs in the app
  glade mv SOURCE... DESTINATION   Move or rename notes, folders or other files,
                                   and update the links that lead to and from them
  glade backlinks FILE             List the notes that link to a file
  glade check [PATH]               List broken links in a folder or note
                                   (the current folder when left out)

Options:
  --folder DIR    The notes folder. Links are looked for in all of it, and wiki
                  links resolve from it. When left out: the closest folder
                  opened in Glade before, else the git repository, else the
                  current folder.
  -h, --help      Show this help
  -V, --version   Show the version

mv never replaces a file. check ends with status 1 when it finds broken links.
To open a folder that is called like a command, write ./check.
";

/// What a command prints and how it ends.
#[derive(Debug, Default, PartialEq)]
struct Outcome {
    out: String,
    err: String,
    code: i32,
}

/// Status 1 is an answer of `check`, so a command that couldn't run ends with 2.
const FAILED: i32 = 2;

/// Run the command on the command line. None when there is none, and the app should open.
pub fn run() -> Option<i32> {
    let args: Vec<OsString> = std::env::args_os().skip(1).collect();
    if !is_command(&args) {
        return None;
    }
    attach_console();
    let dir = started_in();
    let cwd = fs::canonicalize(&dir).unwrap_or(dir);
    let outcome = Cli { cwd, opened: opened_folders() }.run(&args);
    // Not `print!`, which panics when the reader (`| head`) has gone.
    let _ = std::io::stdout().write_all(outcome.out.as_bytes());
    let _ = std::io::stdout().flush();
    let _ = std::io::stderr().write_all(outcome.err.as_bytes());
    Some(outcome.code)
}

fn is_command(args: &[OsString]) -> bool {
    args.first()
        .and_then(|arg| arg.to_str())
        .is_some_and(|arg| matches!(arg, "mv" | "backlinks" | "check" | "help" | "-h" | "--help" | "-V" | "--version"))
}

/// The folder the command was given in. An AppImage starts its program in a folder of its own.
fn started_in() -> PathBuf {
    let cwd = std::env::current_dir().unwrap_or_default();
    let var = |name| std::env::var_os(name).map(PathBuf::from);
    match (var("APPDIR"), var("OWD")) {
        (Some(app), Some(owd)) if !app.as_os_str().is_empty() && cwd.starts_with(&app) && owd.is_dir() => owd,
        _ => cwd,
    }
}

/// Folders Glade has had open, as far as they are still there.
fn opened_folders() -> Vec<PathBuf> {
    let Ok(config) = config::load_config() else { return vec![] };
    let all = config.recent_folders.iter().chain(&config.pinned_folders).chain(&config.session_roots);
    let mut folders: Vec<PathBuf> = all.filter_map(|path| fs::canonicalize(path).ok()).filter(|path| path.is_dir()).collect();
    folders.sort();
    folders.dedup();
    folders
}

/// The home folder and what is above it hold more than notes.
fn too_wide(dir: &Path) -> bool {
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).and_then(|home| fs::canonicalize(home).ok());
    dir.parent().is_none() || home.is_some_and(|home| home.starts_with(dir))
}

fn plural(n: usize, one: &str) -> String {
    format!("{n} {one}{}", if n == 1 { "" } else { "s" })
}

struct Cli {
    cwd: PathBuf,
    opened: Vec<PathBuf>,
}

impl Cli {
    fn run(&self, args: &[OsString]) -> Outcome {
        self.command(args).unwrap_or_else(|message| Outcome { err: format!("glade: {message}\n"), code: FAILED, ..Default::default() })
    }

    fn command(&self, args: &[OsString]) -> Result<Outcome, String> {
        let say = |out: String| Ok(Outcome { out, ..Default::default() });
        let name = args[0].to_string_lossy();
        match name.as_ref() {
            "help" | "-h" | "--help" => return say(HELP.into()),
            "-V" | "--version" => return say(format!("glade {}\n", env!("CARGO_PKG_VERSION"))),
            _ => {}
        }

        let mut paths: Vec<PathBuf> = Vec::new();
        let mut folder: Option<PathBuf> = None;
        let mut rest = args[1..].iter();
        while let Some(arg) = rest.next() {
            match arg.to_str() {
                Some("-h" | "--help") => return say(HELP.into()),
                Some("--") => paths.extend(rest.by_ref().map(PathBuf::from)),
                Some("--folder") => folder = Some(rest.next().ok_or("--folder needs a folder")?.into()),
                Some(option) if option.starts_with("--folder=") => folder = Some(option["--folder=".len()..].into()),
                Some(option) if option.starts_with('-') && option.len() > 1 => {
                    return Err(format!("{name} has no option {option}. See glade --help"));
                }
                _ => paths.push(arg.into()),
            }
        }
        if paths.iter().any(|path| path.as_os_str().is_empty()) {
            return Err("A path is empty".into());
        }
        let folder = folder.as_deref();
        match (name.as_ref(), paths.as_slice()) {
            ("mv", [sources @ .., to]) if !sources.is_empty() => self.mv(sources, to, folder),
            ("mv", _) => Err("mv needs a source and a destination, like: glade mv old.md new.md".into()),
            ("backlinks", [file]) => self.backlinks(file, folder),
            ("backlinks", _) => Err("backlinks needs one file, like: glade backlinks note.md".into()),
            ("check", []) => self.check(Path::new("."), folder),
            ("check", [path]) => self.check(path, folder),
            _ => Err("check takes one folder or note".into()),
        }
    }

    /// The full path of an argument, without the symlinks above it. A link itself is not followed.
    fn locate(&self, path: &Path) -> Result<PathBuf, String> {
        let full = self.cwd.join(path);
        let missing = |dir: &Path| format!("There is no folder {}", self.show(dir));
        match (full.parent(), full.file_name()) {
            (Some(dir), Some(name)) => fs::canonicalize(dir).map(|dir| dir.join(name)).map_err(|_| missing(dir)),
            // `.`, `..` or the root.
            _ => fs::canonicalize(&full).map_err(|_| missing(&full)),
        }
    }

    fn existing(&self, path: &Path) -> Result<PathBuf, String> {
        let full = self.locate(path)?;
        if fs::symlink_metadata(&full).is_err() {
            return Err(format!("There is no {}", path.display()));
        }
        Ok(full)
    }

    /// A path as the next command in the same folder can use it.
    fn show(&self, path: &Path) -> String {
        match path.strip_prefix(&self.cwd) {
            Ok(rel) if !rel.as_os_str().is_empty() => rel.display().to_string(),
            _ => path.display().to_string().trim_start_matches(r"\\?\").to_string(),
        }
    }

    /// The notes folder that holds all of `dirs`.
    fn root(&self, folder: Option<&Path>, dirs: &[&Path]) -> Result<PathBuf, String> {
        let holds = |root: &Path| dirs.iter().all(|dir| dir.starts_with(root));
        if let Some(folder) = folder {
            let root = fs::canonicalize(self.cwd.join(folder)).ok().filter(|root| root.is_dir());
            let root = root.ok_or_else(|| format!("There is no folder {}", folder.display()))?;
            return if holds(&root) { Ok(root) } else { Err(format!("That is not in the folder {}", folder.display())) };
        }
        let opened = self.opened.iter().filter(|root| holds(root) && !too_wide(root)).max_by_key(|root| root.components().count());
        let repository = || dirs[0].ancestors().find(|dir| dir.join(".git").exists() && holds(dir));
        opened
            .map(PathBuf::as_path)
            .or_else(repository)
            .or_else(|| Some(self.cwd.as_path()).filter(|cwd| holds(cwd) && !too_wide(cwd)))
            .map(Path::to_path_buf)
            .ok_or_else(|| "Can't tell which folder your notes are in. Name it with --folder".into())
    }

    /// Says so when the folder has more files than Glade looks at.
    fn warn_if_cut_off(&self, root: &Path) -> Result<String, String> {
        let scan = vault::scan_root(root).map_err(|e| e.to_string())?;
        Ok(if scan.files.len() + scan.pdfs.len() < vault::MAX_MARKDOWN_FILES {
            String::new()
        } else {
            format!("glade: {} is very large. Only {} notes in it were looked at\n", self.show(root), vault::MAX_MARKDOWN_FILES)
        })
    }

    fn mv(&self, sources: &[PathBuf], to: &Path, folder: Option<&Path>) -> Result<Outcome, String> {
        if sources.len() > 1 && !self.cwd.join(to).is_dir() {
            return Err(format!("{} is not a folder, so only one thing can be moved there", to.display()));
        }
        let mut all = Outcome::default();
        for source in sources {
            match self.move_one(source, to, folder) {
                Ok(one) => {
                    all.out += &one.out;
                    if !all.err.contains(&one.err) {
                        all.err += &one.err;
                    }
                }
                Err(message) => {
                    let _ = writeln!(all.err, "glade: {message}");
                    all.code = FAILED;
                }
            }
        }
        Ok(all)
    }

    fn move_one(&self, source: &Path, to: &Path, folder: Option<&Path>) -> Result<Outcome, String> {
        let old = self.existing(source)?;
        let (Some(old_dir), Some(name)) = (old.parent(), old.file_name()) else {
            return Err(format!("{} can't be moved", source.display()));
        };
        let given = self.cwd.join(to);
        // On a disk that ignores case, `mv Notes notes` finds the folder itself.
        let itself = fs::canonicalize(&given).is_ok_and(|given| fs::canonicalize(&old).is_ok_and(|old| old == given));
        let new = if given.is_dir() && !itself {
            fs::canonicalize(&given).map_err(|e| e.to_string())?.join(name)
        } else {
            if to.to_string_lossy().ends_with(std::path::is_separator) && !old.is_dir() {
                return Err(format!("There is no folder {}", to.display()));
            }
            self.locate(to)?
        };
        let Some(new_dir) = new.parent() else { return Err(format!("{} can't be replaced", to.display())) };
        if new == old {
            return Err(format!("{} is already there", source.display()));
        }
        if new.starts_with(&old) {
            return Err(format!("{} can't be moved into itself", source.display()));
        }
        if old.is_file() && ((vault::is_markdown(&old) && !vault::is_markdown(&new)) || (vault::is_pdf(&old) && !vault::is_pdf(&new))) {
            let ending = old.extension().unwrap_or_default().to_string_lossy();
            return Err(format!("{} needs to end in .{ending} to stay in your notes", to.display()));
        }
        let root = self.root(folder, &[old_dir, new_dir])?;

        relocate::rename_no_replace(&old, &new).map_err(|e| match e {
            crate::error::AppError::InvalidPath(message) => message,
            other => format!("{} couldn't be moved. {other}", source.display()),
        })?;
        let mut done = Outcome { out: format!("Moved {} to {}\n", self.show(&old), self.show(&new)), ..Default::default() };

        self.move_pins(&old, &new);
        let changed = RefCell::new(Vec::<PathBuf>::new());
        let write = |path: &Path, content: String| {
            links::write_plain(path, content)?;
            let mut changed = changed.borrow_mut();
            if !changed.iter().any(|known| known == path) {
                changed.push(path.to_path_buf());
            }
            Ok(())
        };
        links::rewrite_moved_with(&root, &old, &new, write)
            .and_then(|()| links::apply_inbound_with(&root, &old, &new, write))
            .map_err(|e| format!("{} was moved to {}, but not all links could be updated. {e}", self.show(&old), self.show(&new)))?;

        let mut changed = changed.into_inner();
        changed.sort();
        if changed.is_empty() {
            let _ = writeln!(done.out, "No links to update in {}", self.show(&root));
        } else {
            let _ = writeln!(done.out, "Updated links in {} in {}:", plural(changed.len(), "note"), self.show(&root));
            for path in &changed {
                let _ = writeln!(done.out, "  {}", self.show(path));
            }
        }
        done.err = self.warn_if_cut_off(&root)?;
        Ok(done)
    }

    /// Pins follow, in every folder that Glade has had open and that holds both places.
    fn move_pins(&self, old: &Path, new: &Path) {
        for root in &self.opened {
            let (Ok(from), Ok(to)) = (old.strip_prefix(root), new.strip_prefix(root)) else { continue };
            if from.as_os_str().is_empty() || to.as_os_str().is_empty() {
                continue;
            }
            if let Err(e) = workspace_state::rename_path(root, &from.to_string_lossy(), &to.to_string_lossy()) {
                eprintln!("glade: pins weren't updated: {e}");
            }
        }
    }

    fn backlinks(&self, file: &Path, folder: Option<&Path>) -> Result<Outcome, String> {
        let target = self.existing(file)?;
        let root = self.root(folder, &[target.parent().unwrap_or(&target)])?;
        let found = links::backlinks(&root, &target).map_err(|e| e.to_string())?;
        let mut done = Outcome { err: self.warn_if_cut_off(&root)?, ..Default::default() };
        for rel in &found {
            let _ = writeln!(done.out, "{}", self.show(&root.join(rel)));
        }
        if found.is_empty() {
            let _ = writeln!(done.err, "No notes in {} link to {}", self.show(&root), self.show(&target));
        }
        Ok(done)
    }

    fn check(&self, path: &Path, folder: Option<&Path>) -> Result<Outcome, String> {
        let place = fs::canonicalize(self.cwd.join(path)).map_err(|_| format!("There is no {}", path.display()))?;
        if place.is_file() && !vault::is_markdown(&place) {
            return Err(format!("{} is not a note", path.display()));
        }
        let root = self.root(folder, &[if place.is_dir() { &place } else { place.parent().unwrap_or(&place) }])?;
        let notes = if place.is_dir() {
            vault::scan_root(&place).map_err(|e| e.to_string())?.files.iter().map(|rel| place.join(rel)).collect()
        } else {
            vec![place.clone()]
        };

        let resolver = LinkResolver::new(&root);
        let mut done = Outcome { err: self.warn_if_cut_off(&place)?, ..Default::default() };
        let (mut broken, mut with_broken) = (0, 0);
        for note in &notes {
            let content = match fs::read_to_string(note) {
                Ok(content) => content,
                Err(e) => {
                    let _ = writeln!(done.err, "glade: {} couldn't be read. {e}", self.show(note));
                    continue;
                }
            };
            let dir = note.parent().unwrap_or(&root);
            let before = broken;
            for link in links::find_links(&content) {
                let info = resolver.classify(dir, &link.href);
                let missing = info.kind == "missing" || (info.kind == "image" && info.abs.is_some_and(|abs| !Path::new(&abs).exists()));
                if missing {
                    broken += 1;
                    let line = content[..link.start].matches('\n').count() + 1;
                    let _ = writeln!(done.out, "{}:{line}: {}", self.show(note), link.href);
                }
            }
            with_broken += usize::from(broken > before);
        }
        let _ = if broken > 0 {
            done.code = 1;
            writeln!(done.err, "{} in {}", plural(broken, "broken link"), plural(with_broken, "note"))
        } else {
            writeln!(done.err, "No broken links in {}", plural(notes.len(), "note"))
        };
        Ok(done)
    }
}

/// Glade is a windowed program there, which starts without the terminal's output.
#[cfg(windows)]
fn attach_console() {
    #[link(name = "kernel32")]
    extern "system" {
        fn AttachConsole(process: u32) -> i32;
    }
    const PARENT: u32 = u32::MAX;
    // Fails when there is no terminal or it is attached already; neither matters.
    unsafe { AttachConsole(PARENT) };
}

#[cfg(not(windows))]
fn attach_console() {}

#[cfg(test)]
mod tests {
    use super::*;

    struct Notes {
        _dir: tempfile::TempDir,
        root: PathBuf,
    }

    impl Notes {
        fn new(files: &[(&str, &str)]) -> Self {
            let dir = tempfile::tempdir().unwrap();
            let root = fs::canonicalize(dir.path()).unwrap();
            for (path, content) in files {
                let path = root.join(path);
                fs::create_dir_all(path.parent().unwrap()).unwrap();
                fs::write(path, content).unwrap();
            }
            Notes { _dir: dir, root }
        }

        fn run_in(&self, dir: &str, opened: &[&str], args: &[&str]) -> Outcome {
            let args: Vec<OsString> = args.iter().map(OsString::from).collect();
            assert!(is_command(&args));
            // Pins of opened folders are kept in the real settings, so only commands that don't move use them here.
            assert!(opened.is_empty() || args[0] != "mv");
            Cli { cwd: fs::canonicalize(self.root.join(dir)).unwrap(), opened: opened.iter().map(|o| self.root.join(o)).collect() }.run(&args)
        }

        fn run(&self, args: &[&str]) -> Outcome {
            self.run_in(".", &[], args)
        }

        fn read(&self, path: &str) -> String {
            fs::read_to_string(self.root.join(path)).unwrap()
        }

        fn has(&self, path: &str) -> bool {
            self.root.join(path).exists()
        }
    }

    #[test]
    fn only_commands_keep_the_app_from_opening() {
        let args = |args: &[&str]| args.iter().map(OsString::from).collect::<Vec<_>>();
        for open in [&[][..], &["notes"], &["./check"], &["/home/me/mv"], &["note.md", "check"], &["-psn_0_1"]] {
            assert!(!is_command(&args(open)), "{open:?}");
        }
        assert!(is_command(&args(&["check"])));
    }

    #[test]
    fn moving_a_note_updates_links_both_ways() {
        let notes = Notes::new(&[
            ("plan.md", "[home](index.md) [self](plan.md#top)\n"),
            ("index.md", "[Plan](plan.md#goals) [[plan|the plan]] [web](https://x.dev/plan.md)\n"),
            ("other.md", "nothing\n"),
            ("archive/keep.md", ""),
        ]);
        let done = notes.run(&["mv", "plan.md", "archive"]);
        assert_eq!(done.code, 0, "{}", done.err);
        assert_eq!(
            done.out,
            format!("Moved plan.md to archive/plan.md\nUpdated links in 2 notes in {}:\n  archive/plan.md\n  index.md\n", notes.root.display()),
        );
        assert!(!notes.has("plan.md"));
        assert_eq!(notes.read("archive/plan.md"), "[home](../index.md) [self](plan.md#top)\n");
        assert_eq!(notes.read("index.md"), "[Plan](archive/plan.md#goals) [[archive/plan|the plan]] [web](https://x.dev/plan.md)\n");
        assert_eq!(notes.run(&["check"]).code, 0);
    }

    #[test]
    fn moves_folders_images_and_several_at_once() {
        let notes = Notes::new(&[
            ("index.md", "[a](work/a.md) ![p](p.png) [b](b.md)\n"),
            ("work/a.md", "[up](../index.md) [b](../b.md)\n"),
            ("b.md", ""),
            ("p.png", ""),
            ("old/x.md", ""),
        ]);
        let done = notes.run(&["mv", "work", "p.png", "b.md", "old/"]);
        assert_eq!(done.code, 0, "{}", done.err);
        assert_eq!(notes.read("index.md"), "[a](old/work/a.md) ![p](old/p.png) [b](old/b.md)\n");
        assert_eq!(notes.read("old/work/a.md"), "[up](../../index.md) [b](../b.md)\n");
        // A folder can be given a new name.
        assert_eq!(notes.run(&["mv", "old", "new/"]).code, 0);
        assert_eq!(notes.read("index.md"), "[a](new/work/a.md) ![p](new/p.png) [b](new/b.md)\n");
        assert_eq!(notes.run(&["check"]).code, 0);
    }

    #[test]
    fn a_move_that_would_lose_something_is_refused() {
        let notes = Notes::new(&[("a.md", "a"), ("b.md", "b"), ("dir/a.md", "other"), ("index.md", "[a](a.md)\n")]);
        for (args, message) in [
            (&["mv", "a.md", "b.md"][..], "already exists"),
            (&["mv", "a.md", "dir"], "already exists"),
            (&["mv", "a.md", "a.md"], "already there"),
            (&["mv", "dir", "dir/sub"], "into itself"),
            (&["mv", "a.md", "nowhere/a.md"], "no folder"),
            (&["mv", "a.md", "nowhere/"], "no folder"),
            (&["mv", "a.md", "new-name"], "needs to end in .md"),
            (&["mv", "gone.md", "c.md"], "There is no gone.md"),
            (&["mv", "a.md", "b.md", "c"], "not a folder"),
            (&["mv", "a.md"], "needs a source"),
            (&["mv", "-f", "a.md", "c.md"], "no option -f"),
            (&["mv", "a.md", ""], "empty"),
        ] {
            let done = notes.run(args);
            assert_eq!(done.code, FAILED, "{args:?}");
            assert!(done.err.contains(message), "{args:?}: {}", done.err);
            assert_eq!(done.out, "", "{args:?}");
        }
        assert_eq!((notes.read("a.md"), notes.read("b.md"), notes.read("dir/a.md")), ("a".into(), "b".into(), "other".into()));
        assert_eq!(notes.read("index.md"), "[a](a.md)\n");
    }

    #[test]
    fn one_failure_does_not_stop_the_others() {
        let notes = Notes::new(&[("a.md", ""), ("b.md", ""), ("dir/a.md", "")]);
        let done = notes.run(&["mv", "a.md", "b.md", "dir"]);
        assert_eq!(done.code, FAILED);
        assert!(done.err.contains("already exists"));
        assert!(notes.has("a.md") && notes.has("dir/b.md"));
    }

    #[test]
    fn backlinks_are_paths_from_the_current_folder() {
        let notes = Notes::new(&[(".git/HEAD", ""), ("a.md", ""), ("sub/b.md", "[a](../a.md)"), ("sub/c.md", "[[a]]"), ("d.md", "a.md")]);
        assert_eq!(notes.run(&["backlinks", "a.md"]).out, "sub/b.md\nsub/c.md\n");
        assert_eq!(notes.run_in("sub", &[], &["backlinks", "../a.md"]).out, "b.md\nc.md\n");
        let none = notes.run(&["backlinks", "d.md"]);
        assert_eq!((none.out.as_str(), none.code), ("", 0));
        assert!(none.err.contains("No notes"));
        assert_eq!(notes.run(&["backlinks", "gone.md"]).code, FAILED);
    }

    #[test]
    fn check_lists_broken_links_by_line() {
        let notes = Notes::new(&[
            ("a.md", "# A\n\n[ok](sub/b.md) [gone](gone.md#x)\n![pic](no.png) [web](https://x.dev) [top](#a)\n`[code](no.md)`\n"),
            ("sub/b.md", "[[Nowhere]] [[a]] [folder](../sub)\n"),
        ]);
        let done = notes.run(&["check"]);
        assert_eq!(done.out, "a.md:3: gone.md#x\na.md:4: no.png\nsub/b.md:1: [[Nowhere]]\n");
        assert_eq!((done.code, done.err.as_str()), (1, "3 broken links in 2 notes\n"));
        // Wiki links still resolve from the whole folder when only a part is checked.
        assert_eq!(notes.run(&["check", "sub"]).out, "sub/b.md:1: [[Nowhere]]\n");
        assert_eq!(notes.run(&["check", "a.md"]).code, 1);
        assert_eq!(notes.run(&["check", "gone"]).code, FAILED);
    }

    #[test]
    fn the_notes_folder_is_the_closest_opened_one_then_the_repository() {
        let notes = Notes::new(&[
            ("repo/.git/HEAD", ""),
            ("repo/README.md", "[g](docs/guide.md)"),
            ("repo/docs/guide.md", ""),
            ("repo/docs/index.md", "[g](guide.md)"),
        ]);
        let from = |opened: &[&str], args: &[&str]| notes.run_in("repo/docs", opened, args);
        let readme = notes.root.join("repo/README.md").display().to_string();
        let both = format!("{readme}\nindex.md\n");
        assert_eq!(from(&[], &["backlinks", "guide.md"]).out, both);
        assert_eq!(from(&["repo/docs", "."], &["backlinks", "guide.md"]).out, "index.md\n");
        assert_eq!(from(&["repo/docs"], &["backlinks", "guide.md", "--folder", ".."]).out, both);
        assert_eq!(from(&[], &["backlinks", "--folder=.", "../README.md"]).code, FAILED);
        // Nothing to go by: neither the file nor the repository is around the current folder.
        let lost = Notes::new(&[("here/a.md", ""), ("there/b.md", "")]);
        let done = lost.run_in("here", &[], &["backlinks", "../there/b.md"]);
        assert!(done.err.contains("--folder"), "{}", done.err);
    }

    #[test]
    fn help_and_version() {
        let notes = Notes::new(&[]);
        for args in [&["help"][..], &["--help"], &["mv", "--help"]] {
            assert_eq!(notes.run(args).out, HELP);
        }
        assert_eq!(notes.run(&["--version"]).out, format!("glade {}\n", env!("CARGO_PKG_VERSION")));
    }
}
