use std::fs;
use std::path::{Path, PathBuf};
use std::sync::RwLock;

use chrono::Utc;

use crate::error::AppError;
use crate::frontmatter;
use crate::types::{NoteCard, NoteMeta, TagCount, VaultEntry, EXCERPT_LENGTH, PREVIEW_LENGTH};
use crate::workspace_state;

static VAULT_TREE_CACHE: RwLock<Option<(PathBuf, Vec<VaultEntry>)>> = RwLock::new(None);
static CREATED_DIRS: RwLock<Vec<PathBuf>> = RwLock::new(Vec::new());

/// Keep folders created during this session visible until they contain notes.
pub fn remember_created_dir(path: PathBuf) {
    if let Ok(mut dirs) = CREATED_DIRS.write() { dirs.push(path); }
}

static TAGS_CACHE: RwLock<Option<(PathBuf, Vec<TagCount>)>> = RwLock::new(None);

fn get_home_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        std::env::var("USERPROFILE").ok().map(PathBuf::from)
    }
    #[cfg(not(target_os = "windows"))]
    {
        std::env::var("HOME").ok().map(PathBuf::from)
    }
}

pub fn get_glade_root() -> Result<PathBuf, AppError> {
    let home = get_home_dir()
        .ok_or_else(|| AppError::InvalidPath("Could not determine home directory".into()))?;
    let glade = home.join(".glade");
    if !glade.exists() {
        fs::create_dir_all(&glade)?;
    }
    Ok(glade)
}

pub fn get_vaults_root() -> Result<PathBuf, AppError> {
    let root = get_glade_root()?.join("vaults");
    if !root.exists() {
        fs::create_dir_all(&root)?;
    }
    Ok(root)
}

/// Build a recursive tree of `VaultEntry` from the vault directory.
/// `vault_root` is always the top-level vault path so that all `path` values
/// returned by this function are relative to the vault root, never to a
/// subdirectory.
/// Uses in-memory cache to avoid repeated filesystem scans.
pub fn build_vault_tree(vault_root: &Path) -> Result<Vec<VaultEntry>, AppError> {
    // Check cache
    let cached = VAULT_TREE_CACHE.read().unwrap();
    if let Some((cached_path, entries)) = cached.as_ref() {
        if cached_path == vault_root {
            return Ok(entries.clone());
        }
    }
    drop(cached);

    // Build and cache
    let entries = build_vault_tree_inner(vault_root)?;
    *VAULT_TREE_CACHE.write().unwrap() = Some((vault_root.to_path_buf(), entries.clone()));

    Ok(entries)
}

/// Tool folders never indexed (hidden folders are skipped too).
const ALWAYS_SKIPPED: [&str; 3] = [".git", "node_modules", "target"];
/// Safety cap so opening something like `~` stays responsive.
pub const MAX_MARKDOWN_FILES: usize = 20_000;

pub fn is_markdown(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map_or(false, |e| matches!(e.to_ascii_lowercase().as_str(), "md" | "mdx" | "markdown"))
}

pub fn is_pdf(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("pdf"))
}

pub fn is_document(path: &Path) -> bool {
    is_markdown(path) || is_pdf(path)
}

/// Result of scanning a root: notes, PDFs and the folders worth showing.
pub struct Scan {
    /// Markdown files, relative to the root, sorted.
    pub files: Vec<PathBuf>,
    /// PDF files, kept separate so note indexing never parses binary documents.
    pub pdfs: Vec<PathBuf>,
    /// Folders to show, relative to the root: those with notes or PDFs below them,
    /// plus folders created in this session.
    pub dirs: Vec<PathBuf>,
}

fn walk(root: &Path) -> ignore::Walk {
    ignore::WalkBuilder::new(root)
        .standard_filters(false)
        .hidden(true)
        .filter_entry(|e| {
            !(e.file_type().map_or(false, |t| t.is_dir())
                && ALWAYS_SKIPPED.iter().any(|n| e.file_name() == *n))
        })
        .build()
}

/// The files that `keep` picks, found as in `scan_root` but by their full paths.
pub fn files_where(root: &Path, keep: impl Fn(&Path) -> bool) -> Vec<PathBuf> {
    walk(root)
        .flatten()
        .filter(|entry| !entry.file_type().map_or(false, |t| t.is_dir()) && keep(entry.path()))
        .map(|entry| entry.into_path())
        .take(MAX_MARKDOWN_FILES)
        .collect()
}

/// Walk a root, skipping hidden paths and the always-skipped directories.
///
/// Ignore files (`.gitignore`, `.ignore`, global git excludes) are deliberately not honored:
/// people ignore folders like `drafts/` to keep them out of a repository, not out of their notes.
pub fn scan_root(root: &Path) -> Result<Scan, AppError> {
    use std::collections::HashSet;

    let mut files: Vec<PathBuf> = Vec::new();
    let mut pdfs: Vec<PathBuf> = Vec::new();

    for entry in walk(root).flatten() {
        let Ok(rel) = entry.path().strip_prefix(root) else { continue };
        if rel.as_os_str().is_empty() {
            continue;
        }
        if !entry.file_type().map_or(false, |t| t.is_dir()) && files.len() + pdfs.len() < MAX_MARKDOWN_FILES {
            if is_markdown(rel) {
                files.push(rel.to_path_buf());
            } else if is_pdf(rel) {
                pdfs.push(rel.to_path_buf());
            }
        }
    }

    let mut shown: HashSet<PathBuf> = HashSet::new();
    for f in files.iter().chain(&pdfs) {
        let mut cur = f.parent();
        while let Some(d) = cur {
            if d.as_os_str().is_empty() {
                break;
            }
            shown.insert(d.to_path_buf());
            cur = d.parent();
        }
    }
    if let Ok(mut dirs) = CREATED_DIRS.write() {
        dirs.retain(|path| path.is_dir());
        for path in dirs.iter() {
            if let Ok(d) = path.strip_prefix(root) {
                let mut cur = Some(d);
                while let Some(a) = cur {
                    if a.as_os_str().is_empty() { break; }
                    shown.insert(a.to_path_buf());
                    cur = a.parent();
                }
            }
        }
    }

    files.sort();
    let mut dirs: Vec<PathBuf> = shown.into_iter().collect();
    dirs.sort();
    pdfs.sort();
    Ok(Scan { files, pdfs, dirs })
}

fn build_vault_tree_inner(vault_root: &Path) -> Result<Vec<VaultEntry>, AppError> {
    use std::collections::HashMap;

    let scan = scan_root(vault_root)?;
    let mut children: HashMap<PathBuf, Vec<(PathBuf, bool)>> = HashMap::new();
    for d in &scan.dirs {
        children.entry(d.parent().unwrap_or(Path::new("")).to_path_buf()).or_default().push((d.clone(), true));
    }
    for f in scan.files.iter().chain(&scan.pdfs) {
        children.entry(f.parent().unwrap_or(Path::new("")).to_path_buf()).or_default().push((f.clone(), false));
    }

    fn build(dir: &Path, children: &HashMap<PathBuf, Vec<(PathBuf, bool)>>, files: &mut HashMap<&Path, VaultEntry>) -> Vec<VaultEntry> {
        let mut items = children.get(dir).cloned().unwrap_or_default();
        items.sort_by_key(|(p, _)| p.file_name().map(|n| n.to_os_string()));
        let mut out = Vec::new();
        for (rel, is_dir) in items {
            if !is_dir {
                out.extend(files.remove(rel.as_path()));
                continue;
            }
            let relative = rel.to_string_lossy().to_string();
            out.push(VaultEntry {
                id: relative.clone(),
                name: rel.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default(),
                path: relative,
                is_dir: true,
                children: build(&rel, children, files),
                modified: None,
                created_at: None,
                tags: vec![],
                board: false,
                date: None,
            });
        }
        out
    }

    let paths: Vec<&Path> = scan.files.iter().chain(&scan.pdfs).map(PathBuf::as_path).collect();
    let mut files: HashMap<&Path, VaultEntry> = paths.iter().copied().zip(read_entries(vault_root, &paths)).collect();
    Ok(build(Path::new(""), &children, &mut files))
}

/// Below this many files for each, starting another thread isn't worth it.
const FILES_PER_THREAD: usize = 64;

/// The entries of these files, in their order. Every one is opened and read, which is nearly all
/// the time it takes to list a folder, so it is done on several threads.
fn read_entries(root: &Path, files: &[&Path]) -> Vec<VaultEntry> {
    let cores = std::thread::available_parallelism().map_or(1, |n| n.get()).min(8);
    let threads = files.len().div_ceil(FILES_PER_THREAD).clamp(1, cores);
    if threads == 1 {
        return files.iter().map(|rel| file_entry(root, rel)).collect();
    }
    std::thread::scope(|scope| {
        let parts: Vec<_> = files
            .chunks(files.len().div_ceil(threads))
            .map(|part| scope.spawn(move || part.iter().map(|rel| file_entry(root, rel)).collect::<Vec<_>>()))
            .collect();
        parts.into_iter().flat_map(|part| part.join().unwrap_or_else(|panic| std::panic::resume_unwind(panic))).collect()
    })
}

fn file_entry(root: &Path, rel: &Path) -> VaultEntry {
    let relative = rel.to_string_lossy().to_string();
    let name = rel.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let full = root.join(rel);
    let content = if is_markdown(&full) { fs::read_to_string(&full).unwrap_or_default() } else { String::new() };
    let (meta, _) = parse_frontmatter(&content);
    let stem = full.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| name.clone());
    let (created_at, modified) = fs_times(&full);
    VaultEntry {
        id: relative.clone(),
        name: if is_pdf(&full) { name } else { meta.title.filter(|t| !t.is_empty()).unwrap_or(stem) },
        path: relative,
        is_dir: false,
        children: vec![],
        modified,
        created_at,
        tags: meta.tags,
        board: is_board(&content),
        date: frontmatter::get_scalar_string(&content, &["date"]),
    }
}

/// Whether a file's frontmatter makes it a Kanban board.
pub fn is_board(content: &str) -> bool {
    frontmatter::get_scalar_string(content, &["kanban-plugin"]).is_some()
}

/// Read a note's metadata and body. The body is everything after the
/// frontmatter block, verbatim. Nothing here is ever written back.
pub fn parse_frontmatter(content: &str) -> (NoteMeta, String) {
    let title = frontmatter::derive_title(content, "");
    let meta = NoteMeta {
        title: if title.is_empty() { None } else { Some(title) },
        tags: frontmatter::get_tags(content),
        created: frontmatter::get_scalar_string(content, &["created", "date", "created_at"]),
    };
    (meta, frontmatter::body_of(content).to_string())
}

fn to_rfc3339(t: std::time::SystemTime) -> String {
    chrono::DateTime::<Utc>::from(t).to_rfc3339()
}

/// Filesystem (created, modified) times as ISO strings. `created` falls back to
/// modified where the platform has no birth time.
pub fn fs_times(path: &Path) -> (Option<String>, Option<String>) {
    let Ok(meta) = fs::metadata(path) else {
        return (None, None);
    };
    let modified = meta.modified().ok();
    let created = meta.created().ok().or(modified);
    (created.map(to_rfc3339), modified.map(to_rfc3339))
}

/// Plain-text preview of a note body (first ~120 chars, single line): markdown
/// is rendered away, so `**bold**`, links, quotes and list markers show as text.
/// Headings, code blocks and rules are skipped.
pub fn make_preview(body: &str) -> String {
    use pulldown_cmark::{Event, Parser, Tag, TagEnd};

    let mut text = String::new();
    let mut skip = 0usize; // inside a heading or code block
    for event in Parser::new(body) {
        match event {
            Event::Start(Tag::Heading { .. } | Tag::CodeBlock(_) | Tag::Image { .. }) => skip += 1,
            Event::End(TagEnd::Heading(_) | TagEnd::CodeBlock | TagEnd::Image) => skip = skip.saturating_sub(1),
            Event::Text(t) | Event::Code(t) if skip == 0 => text.push_str(&t),
            Event::SoftBreak | Event::HardBreak if skip == 0 => text.push(' '),
            Event::End(TagEnd::Paragraph | TagEnd::Item | TagEnd::TableCell | TagEnd::TableRow) if skip == 0 => text.push(' '),
            _ => {}
        }
        if text.chars().count() > PREVIEW_LENGTH * 2 {
            break;
        }
    }

    let text = crate::links::without_embedded_pictures(&text);
    let preview = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if preview.chars().count() > PREVIEW_LENGTH {
        let cut: String = preview.chars().take(PREVIEW_LENGTH).collect();
        format!("{}…", cut.trim_end())
    } else {
        preview
    }
}

/// The start of a note body as markdown, for its card. Ends with a whole line, so
/// that no link or emphasis is cut in half, unless that line is very long.
pub fn make_excerpt(body: &str) -> String {
    let body = body.trim();
    let at = |chars: usize| body.char_indices().nth(chars).map_or(body.len(), |(i, _)| i);
    let (limit, most) = (at(EXCERPT_LENGTH), at(EXCERPT_LENGTH * 4));
    let end = body[limit..most].find('\n').map_or(most, |i| limit + i);
    body[..end].trim_end().to_string()
}

/// Walk all markdown files under `root`, calling a callback for each.
/// Callback receives: (full_path, relative_path, note_meta, body)
/// Callback returns: Some(T) to include in results, None to skip
pub fn walk_notes<T>(
    root: &Path,
    mut callback: impl FnMut(&Path, &str, &NoteMeta, &str) -> Option<T>,
) -> Result<Vec<T>, AppError> {
    let mut results = Vec::new();
    for rel in scan_root(root)?.files {
        let path = root.join(&rel);
        let content = fs::read_to_string(&path).unwrap_or_default();
        let (meta, body) = parse_frontmatter(&content);
        if let Some(result) = callback(&path, &rel.to_string_lossy(), &meta, &body) {
            results.push(result);
        }
    }
    Ok(results)
}

/// Invalidate the vault tree cache. Call this after any mutation (create, delete, rename).
pub fn invalidate_vault_cache() {
    *VAULT_TREE_CACHE.write().unwrap() = None;
    *TAGS_CACHE.write().unwrap() = None;
}

/// Get tags cache for a specific vault, returns None if not cached or different vault.
pub fn get_tags_cache(vault_path: &Path) -> Option<Vec<crate::types::TagCount>> {
    let cached = TAGS_CACHE.read().unwrap();
    if let Some((cached_path, tags)) = cached.as_ref() {
        if cached_path == vault_path {
            return Some(tags.clone());
        }
    }
    None
}

/// Set tags cache for a specific vault.
pub fn set_tags_cache(vault_path: &Path, tags: Vec<crate::types::TagCount>) {
    *TAGS_CACHE.write().unwrap() = Some((vault_path.to_path_buf(), tags));
}

/// Build a card for one note file. `relative` is the path under `root`.
pub fn note_card(root: &Path, relative: &str, pinned: bool) -> Option<NoteCard> {
    let full = root.join(relative);
    if !full.is_file() || !is_document(&full) {
        return None;
    }
    let pdf = is_pdf(&full);
    let content = if pdf { String::new() } else { fs::read_to_string(&full).ok()? };
    let (meta, body) = parse_frontmatter(&content);
    let stem = full
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let (_, modified) = fs_times(&full);
    Some(NoteCard {
        id: relative.to_string(),
        path: relative.to_string(),
        title: if pdf {
            full.file_name()?.to_string_lossy().to_string()
        } else {
            meta.title.filter(|t| !t.is_empty()).unwrap_or(stem)
        },
        tags: meta.tags,
        modified,
        preview: if pdf { "PDF document".into() } else { make_preview(&body) },
        excerpt: if pdf {
            String::new()
        } else if is_board(&content) {
            // Whole: the card counts what each column holds.
            body.trim().to_string()
        } else {
            make_excerpt(&body)
        },
        pinned,
        is_dir: false,
    })
}

/// A pinned folder. It is only a way to open the folder: nothing in it is read.
fn folder_card(root: &Path, relative: &str) -> Option<NoteCard> {
    let full = root.join(relative);
    if relative.is_empty() || !full.is_dir() {
        return None;
    }
    Some(NoteCard {
        id: relative.to_string(),
        path: relative.to_string(),
        title: full.file_name()?.to_string_lossy().to_string(),
        tags: Vec::new(),
        modified: None,
        preview: String::new(),
        excerpt: String::new(),
        pinned: true,
        is_dir: true,
    })
}

/// What is pinned in a folder, from app state (never from file contents):
/// folders by name, then files, the last changed first.
pub fn pinned_cards(root: &Path) -> Result<Vec<NoteCard>, AppError> {
    let state = workspace_state::load(root)?;
    let mut cards: Vec<NoteCard> = state
        .pinned
        .iter()
        .filter_map(|p| folder_card(root, p).or_else(|| note_card(root, p, true)))
        .collect();
    cards.sort_by(|a, b| {
        b.is_dir.cmp(&a.is_dir).then_with(|| {
            if a.is_dir {
                a.title.to_lowercase().cmp(&b.title.to_lowercase())
            } else {
                b.modified.cmp(&a.modified)
            }
        })
    });
    Ok(cards)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn touch(root: &Path, rel: &str) {
        let p = root.join(rel);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(p, "x").unwrap();
    }

    #[test]
    fn the_tree_has_each_notes_date_as_it_is_written() {
        let dir = tempfile::tempdir().unwrap();
        for (name, text) in [
            ("a.md", "---\ndate: 2027-01-05\n---\n"),
            ("b.md", "---\ndate: \"2027-01-05T10:30\" # call\n---\n"),
            ("c.md", "---\ndate: [2027-01-05]\n---\n"),
            ("d.md", "---\nDate: 2027-01-05\ncreated: 2027-01-05\n---\n"),
            ("e.md", "date: 2027-01-05\n"),
            ("f.md", "---\ndate: {\n---\n"),
        ] {
            fs::write(dir.path().join(name), text).unwrap();
        }
        let tree = build_vault_tree_inner(dir.path()).unwrap();
        let dates: Vec<_> = tree.iter().map(|entry| entry.date.as_deref()).collect();
        assert_eq!(dates, [Some("2027-01-05"), Some("2027-01-05T10:30"), None, None, None, None]);
    }

    #[test]
    fn pdf_only_folders_are_visible_without_indexing_pdf_bytes_as_notes() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("References")).unwrap();
        fs::create_dir_all(root.join(".hidden")).unwrap();
        fs::write(root.join("References/Report.PDF"), b"%PDF-1.7\n\xff\x00").unwrap();
        fs::write(root.join(".hidden/Secret.pdf"), b"%PDF").unwrap();
        fs::write(root.join("note.md"), "# A note").unwrap();
        let scan = scan_root(root).unwrap();
        assert_eq!(scan.pdfs, [PathBuf::from("References/Report.PDF")]);
        assert_eq!(scan.files, [PathBuf::from("note.md")]);
        assert_eq!(scan.dirs, [PathBuf::from("References")]);
        let tree = build_vault_tree_inner(root).unwrap();
        let pdf = &tree.iter().find(|e| e.is_dir).unwrap().children[0];
        assert_eq!(pdf.name, "Report.PDF");
        assert!(pdf.tags.is_empty());
        assert!(!pdf.board);
        let card = note_card(root, &pdf.path, true).unwrap();
        assert_eq!(card.title, "Report.PDF");
        assert_eq!(card.preview, "PDF document");
        assert_eq!(card.excerpt, "");
    }

    #[test]
    fn preview_renders_markdown_to_plain_text() {
        let body = "# Title\n\n> **Working document** · 19 November 2026 · [link](http://x)\n\n- one\n- `two`\n\n```\ncode\n```\n";
        assert_eq!(make_preview(body), "Working document · 19 November 2026 · link one two");
    }

    #[test]
    fn preview_leaves_embedded_pictures_out_like_other_images() {
        assert_eq!(make_preview("![x](a.png) ![[a b.png|200]] Words ![[Plan]]"), "Words ![[Plan]]");
    }

    #[test]
    fn a_board_card_gets_every_column() {
        let dir = tempfile::tempdir().unwrap();
        let body = format!("## Todo\n\n{}\n## Done\n\n- [x] last", "- [ ] a card\n".repeat(1000));
        fs::write(dir.path().join("board.md"), format!("---\nkanban-plugin: board\n---\n\n{body}\n")).unwrap();
        fs::write(dir.path().join("note.md"), &body).unwrap();
        assert_eq!(note_card(dir.path(), "board.md", false).unwrap().excerpt, body);
        assert!(note_card(dir.path(), "note.md", false).unwrap().excerpt.len() < body.len());
    }

    #[test]
    fn excerpt_keeps_markdown_and_cuts_between_lines() {
        assert_eq!(make_excerpt("\n# Title\n\n- [ ] **one**\n"), "# Title\n\n- [ ] **one**");
        let line = "**é** ".repeat(30);
        let excerpt = make_excerpt(&vec![line.trim(); 20].join("\n"));
        assert!(excerpt.lines().count() < 20);
        assert!(excerpt.lines().all(|l| l == line.trim()));
        // A long paragraph after the title still shows.
        assert!(make_excerpt(&format!("# Title\n\n{}\n\nEnd", "word ".repeat(400))).ends_with("word"));
        assert_eq!(make_excerpt(&"é".repeat(EXCERPT_LENGTH * 5)).chars().count(), EXCERPT_LENGTH * 4);
    }

    #[test]
    fn preview_truncates_on_char_boundaries() {
        let body = "Ελληνικά ".repeat(40);
        let p = make_preview(&body);
        assert!(p.ends_with('…'));
        assert_eq!(p.chars().count(), PREVIEW_LENGTH + 1);
    }

    fn names(paths: &[PathBuf]) -> Vec<String> {
        paths.iter().map(|p| p.to_string_lossy().to_string()).collect()
    }

    #[test]
    fn lists_notes_that_ignore_files_exclude() {
        let dir = tempfile::tempdir().unwrap();
        let r = dir.path();
        touch(r, ".gitignore");
        fs::write(r.join(".gitignore"), "private/\n").unwrap();
        fs::write(r.join(".ignore"), "drafts/\n").unwrap();
        touch(r, "private/journal.md");
        touch(r, "drafts/idea.md");
        touch(r, ".obsidian/workspace.md");
        touch(r, "keep.md");
        let mut files = names(&scan_root(r).unwrap().files);
        files.sort();
        assert_eq!(files, ["drafts/idea.md", "keep.md", "private/journal.md"]);
    }

    #[test]
    fn always_skips_node_modules_target_and_git() {
        let dir = tempfile::tempdir().unwrap();
        let r = dir.path();
        touch(r, "node_modules/pkg/README.md");
        touch(r, "target/doc/a.md");
        touch(r, ".git/info/b.md");
        touch(r, "docs/real.md");
        let scan = scan_root(r).unwrap();
        assert_eq!(names(&scan.files), ["docs/real.md"]);
    }

    #[test]
    fn tree_shows_only_folders_with_markdown() {
        let dir = tempfile::tempdir().unwrap();
        let r = dir.path();
        touch(r, "src/main.ts");
        touch(r, "src/a/b/notes.md");
        touch(r, "other/only.ts");
        fs::create_dir_all(r.join("fresh")).unwrap();
        touch(r, "readme.txt");

        let scan = scan_root(r).unwrap();
        assert_eq!(names(&scan.files), ["src/a/b/notes.md"]);
        assert_eq!(names(&scan.dirs), ["src", "src/a", "src/a/b"]);

        let tree = build_vault_tree_inner(r).unwrap();
        let top: Vec<_> = tree.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(top, ["src"]);
        let leaf = &tree[0].children[0].children[0].children[0];
        assert_eq!(leaf.path, "src/a/b/notes.md");
        assert!(!leaf.is_dir);
    }

    #[test]
    fn created_folder_remains_visible_without_markdown() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("parent/new")).unwrap();
        remember_created_dir(dir.path().join("parent/new"));
        assert_eq!(names(&scan_root(dir.path()).unwrap().dirs), ["parent", "parent/new"]);
        fs::remove_dir(dir.path().join("parent/new")).unwrap();
        assert!(scan_root(dir.path()).unwrap().dirs.is_empty());
    }

    #[test]
    fn markdown_extensions() {
        assert!(is_markdown(Path::new("a.md")));
        assert!(is_markdown(Path::new("a.MDX")));
        assert!(is_markdown(Path::new("a.markdown")));
        assert!(!is_markdown(Path::new("a.txt")));
    }

    #[test]
    fn a_folder_read_on_several_threads_keeps_every_file_in_its_place() {
        let dir = tempfile::tempdir().unwrap();
        for n in 0..500 {
            let sub = dir.path().join(format!("dir{}", n % 7));
            fs::create_dir_all(&sub).unwrap();
            fs::write(sub.join(format!("{n:03}.md")), format!("---\ndate: 2027-01-05\n---\n# Note {n}\n")).unwrap();
        }
        let tree = build_vault_tree_inner(dir.path()).unwrap();
        assert_eq!(tree.iter().map(|d| d.children.len()).sum::<usize>(), 500);
        for (d, folder) in tree.iter().enumerate() {
            assert_eq!(folder.path, format!("dir{d}"));
            let want: Vec<usize> = (0..500).filter(|n| n % 7 == d).collect();
            assert_eq!(folder.children.iter().map(|e| e.path.clone()).collect::<Vec<_>>(), want.iter().map(|n| format!("dir{d}/{n:03}.md")).collect::<Vec<_>>());
            assert_eq!(folder.children.iter().map(|e| e.name.clone()).collect::<Vec<_>>(), want.iter().map(|n| format!("Note {n}")).collect::<Vec<_>>());
            assert!(folder.children.iter().all(|e| e.date.as_deref() == Some("2027-01-05")));
        }
    }

    /// Manual benchmark: `cargo test --release perf_5k -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn perf_5k_notes() {
        let dir = tempfile::tempdir().unwrap();
        for d in 0..50 {
            let sub = dir.path().join(format!("dir{d}"));
            fs::create_dir_all(&sub).unwrap();
            for n in 0..100 {
                fs::write(
                    sub.join(format!("note{n}.md")),
                    format!("---\ntitle: Note {d}-{n}\ntags: [a, b]\n---\n# Heading\n\n{}\n", "lorem ipsum ".repeat(40)),
                )
                .unwrap();
            }
        }
        let t = std::time::Instant::now();
        let tree = build_vault_tree_inner(dir.path()).unwrap();
        println!("tree of {} folders built in {:?}", tree.len(), t.elapsed());
        let t = std::time::Instant::now();
        let scan = scan_root(dir.path()).unwrap();
        println!("scan of {} files in {:?}", scan.files.len(), t.elapsed());
    }
}
