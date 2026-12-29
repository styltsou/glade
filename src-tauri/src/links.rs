//! Markdown link resolution, classification and rewriting.
//!
//! Standard links resolve relative to their containing file. Wiki links also
//! support root-relative paths and unique note names within the workspace, and
//! embedded pictures (`![[a.png]]`) are found the same way.

use std::cell::OnceCell;
use std::collections::HashMap;
use std::ffi::OsString;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

use pulldown_cmark::{Event, Options, Parser, Tag};
use serde::Serialize;

use crate::vault;

pub fn percent_decode(s: &str) -> String {
    percent_encoding::percent_decode_str(s).decode_utf8_lossy().to_string()
}

/// What can't be read as itself in a link; the same rule as `lib/links.ts`.
static UNREADABLE: LazyLock<regex::Regex> =
    LazyLock::new(|| regex::Regex::new(r"[[\p{Z}\p{C}]--[\x{200C}\x{200D}]]").unwrap());

/// A path as a link destination: letters of any script as they are, whatever
/// markdown or URLs give a meaning to percent-encoded (a space is `%20`).
pub fn encode_path(p: &str) -> String {
    let mut out = String::with_capacity(p.len());
    let mut buf = [0; 4];
    for c in p.chars() {
        let s: &str = c.encode_utf8(&mut buf);
        let literal = if c.is_ascii() {
            c.is_ascii_alphanumeric() || "/.-_~".contains(c)
        } else {
            !UNREADABLE.is_match(s)
        };
        if literal {
            out.push(c);
        } else {
            out.extend(percent_encoding::utf8_percent_encode(s, percent_encoding::NON_ALPHANUMERIC));
        }
    }
    out
}

/// Lexically normalize `.` and `..` (no filesystem access).
pub fn normalize(p: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                if !out.pop() {
                    out.push("..");
                }
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

fn has_scheme(href: &str) -> bool {
    let Some(i) = href.find(':') else { return false };
    let scheme = &href[..i];
    scheme.len() > 1
        && scheme.chars().next().map_or(false, |c| c.is_ascii_alphabetic())
        && scheme.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-'))
}

/// Split `path#fragment` / `path?query` into (path, rest-including-delimiter).
pub fn split_href(href: &str) -> (&str, &str) {
    match href.find(['#', '?']) {
        Some(i) => (&href[..i], &href[i..]),
        None => (href, ""),
    }
}

/// Resolve a local href to an absolute path. Returns None for web links,
/// anchors and other schemes.
pub fn resolve_href(base_dir: &Path, href: &str) -> Option<PathBuf> {
    let href = href.trim();
    if href.is_empty() || href.starts_with('#') {
        return None;
    }
    let (path_part, _) = split_href(href);
    let decoded = if let Some(rest) = path_part.strip_prefix("file://") {
        percent_decode(rest)
    } else if has_scheme(path_part) {
        return None;
    } else {
        percent_decode(path_part)
    };
    if decoded.is_empty() {
        return None;
    }
    let p = Path::new(&decoded);
    Some(if p.is_absolute() { normalize(p) } else { normalize(&base_dir.join(p)) })
}

fn wiki_body(href: &str) -> Option<&str> {
    href.strip_prefix("[[")?.strip_suffix("]]")
}

fn wiki_destination(body: &str) -> &str {
    body.split('|').next().unwrap_or(body).trim_end_matches('\\').trim()
}

/// The picture that a wiki link's or an embed's inside names, without a fragment.
fn names_picture(body: &str) -> bool {
    is_image(Path::new(wiki_destination(body).split('#').next().unwrap_or_default().trim_end()))
}

/// Wiki paths are literal filenames, optionally without a Markdown extension.
/// Prefer the containing folder, then the workspace root, then a unique suffix.
/// Explicit `./` and `../` paths only resolve relative to the containing file.
pub fn resolve_link(root: &Path, base_dir: &Path, href: &str) -> Option<PathBuf> {
    LinkResolver::new(root).resolve(base_dir, href)
}

/// Share one lazy workspace scan across a batch of wiki name lookups.
pub struct LinkResolver<'a> {
    root: &'a Path,
    /// The notes by file name, so that a link doesn't have to be compared with all of them.
    files: OnceCell<ByName>,
    /// The pictures, which only a link to one needs.
    pictures: OnceCell<Arc<ByName>>,
}

type ByName = HashMap<OsString, Vec<PathBuf>>;

fn by_name(paths: impl IntoIterator<Item = PathBuf>) -> ByName {
    let mut files = ByName::new();
    for path in paths {
        if let Some(name) = path.file_name() { files.entry(name.to_os_string()).or_default().push(path); }
    }
    files
}

fn pictures_by_name(root: &Path) -> Arc<ByName> {
    Arc::new(by_name(vault::files_where(root, is_image)))
}

impl<'a> LinkResolver<'a> {
    pub fn new(root: &'a Path) -> Self {
        Self { root, files: OnceCell::new(), pictures: OnceCell::new() }
    }

    pub fn resolve(&self, base_dir: &Path, href: &str) -> Option<PathBuf> {
        self.before_move(base_dir, href, None)
    }

    fn before_move(&self, base_dir: &Path, href: &str, moved: Option<(&Path, &Path)>) -> Option<PathBuf> {
        let root = self.root;
        let Some(body) = wiki_body(href) else { return resolve_href(base_dir, href) };
        let destination = wiki_destination(body);
        let path = destination.split('#').next()?.trim();
        if path.is_empty() { return None; }
        let explicit = path.starts_with("./") || path.starts_with("../") || Path::new(path).is_absolute();
        let names = if vault::is_markdown(Path::new(path)) {
            vec![path.to_string()]
        } else {
            vec![path.to_string(), format!("{path}.md"), format!("{path}.markdown"), format!("{path}.mdx")]
        };
        let exists_before = |candidate: &Path| {
            let current = moved.and_then(|(old, new)| relocate(candidate, old, new)).unwrap_or_else(|| candidate.to_path_buf());
            current.is_file()
        };
        for base in [base_dir, root] {
            for name in &names {
                let candidate = normalize(&base.join(name));
                if exists_before(&candidate) { return Some(candidate); }
            }
            if explicit { break; }
        }
        if !explicit {
            let picture = is_image(Path::new(path));
            let files = if picture {
                self.pictures.get_or_init(|| pictures_by_name(root))
            } else {
                self.files.get_or_init(|| by_name(vault::scan_root(root).map(|scan| scan.files).unwrap_or_default().iter().map(|rel| root.join(rel))))
            };
            // A note that was renamed is listed under its new name.
            let renamed = moved.filter(|(old, new)| old.file_name() != new.file_name()).and_then(|(_, new)| files.get(new.file_name()?));
            let named = names.iter().filter_map(|name| files.get(Path::new(name).file_name()?));
            let mut candidates: Vec<&PathBuf> = named.chain(renamed).flatten().collect();
            candidates.sort();
            candidates.dedup();
            let mut matches = candidates.into_iter().filter_map(|current| {
                let current = current.clone();
                let original = moved.and_then(|(old, new)| relocate(&current, new, old)).unwrap_or(current);
                names.iter().any(|name| original.ends_with(name)).then_some(original)
            });
            if picture {
                // Showing the wrong one of two is no worse than showing neither. As in Obsidian, the one nearest the root.
                if let Some(found) = matches.min_by_key(|path| path.components().count()) { return Some(found); }
            } else if let Some(found) = matches.next() {
                if matches.next().is_none() { return Some(found); }
            }
        }
        // Missing wiki notes are created next to their source, like normal links.
        let missing = if Path::new(path).extension().is_none() { &names[1] } else { &names[0] };
        Some(normalize(&base_dir.join(missing)))
    }
}

/// Relative href (see `encode_path`) from `from_dir` to `to`.
pub fn relative_href(from_dir: &Path, to: &Path) -> String {
    let from: Vec<_> = from_dir.components().collect();
    let target: Vec<_> = to.components().collect();
    let common = from.iter().zip(target.iter()).take_while(|(a, b)| a == b).count();
    let mut parts: Vec<String> = Vec::new();
    for _ in common..from.len() {
        parts.push("..".into());
    }
    for c in &target[common..] {
        parts.push(c.as_os_str().to_string_lossy().to_string());
    }
    encode_path(&parts.join("/"))
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct LinkInfo {
    pub href: String,
    /// "web" | "anchor" | "inside" | "outside" | "missing" | "image" | "file"
    pub kind: &'static str,
    pub abs: Option<String>,
    /// Path relative to the root when the target is inside it.
    pub rel: Option<String>,
    /// Last modified time of an existing target (used to stamp PDF covers).
    pub modified: Option<String>,
}

fn is_image(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).map_or(false, |e| {
        matches!(e.to_ascii_lowercase().as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "bmp" | "avif")
    })
}

impl LinkResolver<'_> {
    pub fn classify(&self, base_dir: &Path, href: &str) -> LinkInfo {
        let root = self.root;
        let mk = |kind: &'static str, abs: Option<&Path>, rel: Option<String>| LinkInfo {
            href: href.to_string(),
            kind,
            abs: abs.map(|p| p.to_string_lossy().to_string()),
            rel,
            modified: abs.filter(|p| p.exists()).and_then(|p| vault::fs_times(p).1),
        };
        if href.trim().starts_with('#') || wiki_body(href).is_some_and(|body| wiki_destination(body).starts_with('#')) {
            return mk("anchor", None, None);
        }
        let Some(abs) = self.resolve(base_dir, href) else {
            return mk("web", None, None);
        };
        let rel = abs.strip_prefix(root).ok().map(|r| r.to_string_lossy().to_string());
        if vault::is_markdown(&abs) {
            if !abs.exists() {
                return mk("missing", Some(&abs), rel);
            }
            return mk(if rel.is_some() { "inside" } else { "outside" }, Some(&abs), rel);
        }
        if is_image(&abs) {
            return mk("image", Some(&abs), rel);
        }
        mk(if abs.exists() { "file" } else { "missing" }, Some(&abs), rel)
    }
}

/// Pictures by name, kept between requests: a note full of embeds asks for all of them at once.
static PICTURES: Mutex<Option<(PathBuf, Instant, Arc<ByName>)>> = Mutex::new(None);

/// How long a list of pictures can be wrong about one that isn't in it, where nothing watches the folder.
const PICTURES_LAST: Duration = Duration::from_secs(2);

/// Files changed, so pictures have to be looked for again.
pub fn forget_pictures() {
    if let Ok(mut known) = PICTURES.lock() { *known = None; }
}

/// The picture that `![[name]]` in a note of `base_dir` shows.
fn find_picture(root: &Path, base_dir: &Path, name: &str) -> Option<PathBuf> {
    if !names_picture(name) { return None; }
    let href = format!("[[{name}]]");
    let among = |pictures: Arc<ByName>| {
        let resolver = LinkResolver { root, files: OnceCell::new(), pictures: OnceCell::from(pictures) };
        resolver.resolve(base_dir, &href).filter(|path| path.is_file())
    };
    // Beside the note or in the root, the rest needn't be known.
    if let Some(found) = among(Arc::default()) { return Some(found); }
    let mut known = PICTURES.lock().ok()?;
    if let Some((_, at, pictures)) = known.as_ref().filter(|(of, ..)| of == root) {
        let found = among(pictures.clone());
        if found.is_some() || at.elapsed() < PICTURES_LAST { return found; }
    }
    let pictures = pictures_by_name(root);
    *known = Some((root.to_path_buf(), Instant::now(), pictures.clone()));
    among(pictures)
}

/// What the `glade-img://` protocol serves for a request: the file's MIME type
/// and bytes, only for images that exist. Anything else is refused. The path is
/// the image's, or with `?embed=name` that of the folder of the note that embeds it.
pub fn read_image(raw_request_path: &str, query: Option<&str>, root: Option<&Path>) -> Option<(String, Vec<u8>)> {
    let mut path = PathBuf::from(percent_decode(raw_request_path.trim_start_matches('/')));
    if let Some(name) = query.and_then(|query| query.split('&').find_map(|part| part.strip_prefix("embed="))) {
        path = find_picture(root.unwrap_or(&path), &path, &percent_decode(name))?;
    }
    let mime = mime_guess::from_path(&path).first_or_octet_stream();
    if mime.type_() != mime_guess::mime::IMAGE || !path.is_file() {
        return None;
    }
    std::fs::read(&path).ok().map(|bytes| (mime.essence_str().to_string(), bytes))
}

/// A link's destination inside the source text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LinkSpan {
    /// Byte range of a standard destination, or a whole `[[wiki link]]`.
    pub start: usize,
    pub end: usize,
    pub href: String,
}

/// Find inline links and images, embedded pictures (`![[a.png]]`) included, with their destination spans.
pub fn find_links(source: &str) -> Vec<LinkSpan> {
    let mut out = wiki_spans(source, true);
    for (event, range) in Parser::new_ext(source, Options::all()).into_offset_iter() {
        let is_link = matches!(event, Event::Start(Tag::Link { .. }) | Event::Start(Tag::Image { .. }));
        if !is_link {
            continue;
        }
        let text = &source[range.clone()];
        let Some(open) = text.rfind("](") else { continue };
        if !text.ends_with(')') {
            continue;
        }
        let inner_start = range.start + open + 2;
        let inner = &source[inner_start..range.end - 1];
        let lead = inner.len() - inner.trim_start().len();
        let body = inner.trim_start();
        let (dest_off, dest_len) = if let Some(stripped) = body.strip_prefix('<') {
            match stripped.find('>') {
                Some(i) => (lead + 1, i),
                None => continue,
            }
        } else {
            let mut depth = 0i32;
            let mut end = body.len();
            for (i, c) in body.char_indices() {
                match c {
                    '(' => depth += 1,
                    ')' => depth -= 1,
                    c if c.is_whitespace() && depth <= 0 => {
                        end = i;
                        break;
                    }
                    _ => {}
                }
            }
            (lead, end)
        };
        let start = inner_start + dest_off;
        let end = start + dest_len;
        out.push(LinkSpan { start, end, href: source[start..end].to_string() });
    }
    out.sort_by_key(|link| link.start);
    out
}

static WIKI_LINK: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"\[\[([^\[\]\r\n]+)\]\]").unwrap());

/// Text without its embedded pictures (`![[a.png]]`).
pub fn without_embedded_pictures(text: &str) -> std::borrow::Cow<'_, str> {
    static EMBED: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"!\[\[([^\[\]\r\n]+)\]\]").unwrap());
    EMBED.replace_all(text, |found: &regex::Captures| if names_picture(&found[1]) { String::new() } else { found[0].to_string() })
}

/// Wiki links in prose, excluding code, HTML, metadata, embeds and link labels.
pub fn find_wiki_links(source: &str) -> Vec<LinkSpan> {
    wiki_spans(source, false)
}

/// `find_wiki_links`, with or without embedded pictures. An embedded note is left out either way.
fn wiki_spans(source: &str, pictures: bool) -> Vec<LinkSpan> {
    if !source.contains("[[") { return Vec::new(); }
    let excluded: Vec<_> = Parser::new_ext(source, Options::all()).into_offset_iter().filter_map(|(event, range)| {
        matches!(event,
            Event::Code(_) | Event::Html(_) | Event::InlineHtml(_) |
            Event::Start(Tag::CodeBlock(_) | Tag::HtmlBlock | Tag::MetadataBlock(_) | Tag::Link { .. } | Tag::Image { .. })
        ).then_some(range)
    }).collect();
    WIKI_LINK.find_iter(source).filter_map(|m| {
        let before = &source[..m.start()];
        let after = &source[m.end()..];
        let body = wiki_body(m.as_str())?;
        let embedded = before.ends_with('!');
        if embedded && !(pictures && names_picture(body)) { return None; }
        let before = before.strip_suffix('!').filter(|_| embedded).unwrap_or(before);
        if (!embedded && before.ends_with('[')) || after.starts_with('(')
            || before.bytes().rev().take_while(|b| *b == b'\\').count() % 2 == 1
            || excluded.iter().any(|range| range.start < m.end() && m.start() < range.end) {
            return None;
        }
        // A picture can have a description as well as a size.
        if wiki_destination(body).is_empty() || (!embedded && (body.split('|').count() > 2 || body.ends_with('|'))) { return None; }
        Some(LinkSpan { start: m.start(), end: m.end(), href: m.as_str().to_string() })
    }).collect()
}

/// Rewrite the hrefs of a file's links through `f` (None = keep). Returns the
/// new text and how many links changed.
pub fn rewrite_links(source: &str, mut f: impl FnMut(&str) -> Option<String>) -> (String, usize) {
    let mut spans = find_links(source);
    spans.sort_by_key(|s| s.start);
    let mut out = String::with_capacity(source.len());
    let mut last = 0;
    let mut count = 0;
    for s in spans {
        if let Some(new) = f(&s.href) {
            if new != s.href {
                out.push_str(&source[last..s.start]);
                out.push_str(&new);
                last = s.end;
                count += 1;
            }
        }
    }
    out.push_str(&source[last..]);
    (out, count)
}

/// Where `path` is after `old` (a file, or a folder holding it) moved to `new`.
pub fn relocate(path: &Path, old: &Path, new: &Path) -> Option<PathBuf> {
    let rest = path.strip_prefix(old).ok()?;
    // Joining an empty path would add a trailing slash.
    Some(if rest.as_os_str().is_empty() { new.to_path_buf() } else { new.join(rest) })
}

/// Where a link in `source_dir` that pointed at `old` or into it has to point now.
fn moved_target(resolver: &LinkResolver<'_>, source_dir: &Path, href: &str, old: &Path, new: &Path) -> Option<PathBuf> {
    let target = relocate(&resolver.before_move(source_dir, href, Some((old, new)))?, old, new)?;
    // Pictures mostly go by their name alone, and are still found by it.
    let found = wiki_body(href).is_some() && is_image(&target) && resolver.resolve(source_dir, href).as_ref() == Some(&target);
    (!found).then_some(target)
}

/// New href for a link in `source_dir` after `old` moved to `new`, if that
/// link pointed at `old` or into it.
fn retarget(resolver: &LinkResolver<'_>, source_dir: &Path, href: &str, old: &Path, new: &Path) -> Option<String> {
    let target = moved_target(resolver, source_dir, href, old, new)?;
    Some(href_for_target(resolver.root, source_dir, href, &target))
}

fn href_for_target(root: &Path, source_dir: &Path, href: &str, target: &Path) -> String {
    if let Some(body) = wiki_body(href) {
        let destination = wiki_destination(body);
        let (path, fragment) = destination.split_once('#').map_or((destination, "".to_string()), |(p, f)| (p, format!("#{f}")));
        let mut new_path = percent_decode(&relative_href(source_dir, target));
        // Make rewritten paths explicit so a same-named note elsewhere cannot
        // change their meaning when wiki lookup falls back to the root.
        if source_dir != root && !new_path.starts_with("../") { new_path.insert_str(0, "./"); }
        if Path::new(path).extension().is_none() && vault::is_markdown(target) {
            if let Some(dot) = new_path.rfind('.') { new_path.truncate(dot); }
        }
        let alias = body.find('|').map_or("", |i| &body[i..]);
        let separator = if body.contains("\\|") { "\\" } else { "" };
        return format!("[[{new_path}{fragment}{separator}{alias}]]");
    }
    let (_, rest) = split_href(href);
    format!("{}{}", relative_href(source_dir, target), rest)
}

/// Links that point at `old` or into it: how many links in how many files.
#[cfg(test)]
pub fn inbound_counts(root: &Path, old: &Path) -> Result<(usize, usize), crate::error::AppError> {
    inbound_counts_after_move(root, old, old)
}

pub fn inbound_counts_after_move(root: &Path, old: &Path, new: &Path) -> Result<(usize, usize), crate::error::AppError> {
    let resolver = LinkResolver::new(root);
    let mut links = 0;
    let mut files = 0;
    for rel in vault::scan_root(root)?.files {
        let path = root.join(&rel);
        let Ok(content) = std::fs::read_to_string(&path) else { continue };
        let dir = path.parent().unwrap_or(root);
        let n = find_links(&content)
            .iter()
            .filter(|l| moved_target(&resolver, dir, &l.href, old, new).is_some())
            .count();
        if n > 0 {
            links += n;
            files += 1;
        }
    }
    Ok((links, files))
}

/// Rewrite links that point at `old` or into it so they reach `new`, including
/// a moved note's links to itself. Running it again changes nothing.
pub fn apply_inbound(root: &Path, old: &Path, new: &Path) -> Result<usize, crate::error::AppError> {
    apply_inbound_with(root, old, new, |path, content| crate::watch::write_file(path, content))
}

/// A plain write, which the watcher reports like any outside change, so open editors reload.
pub fn write_plain(path: &Path, content: String) -> std::io::Result<()> {
    std::fs::write(path, content)
}

/// `apply_inbound`, writing each changed note with `write`.
pub fn apply_inbound_with(root: &Path, old: &Path, new: &Path, write: impl Fn(&Path, String) -> std::io::Result<()>) -> Result<usize, crate::error::AppError> {
    let resolver = LinkResolver::new(root);
    let mut changed_files = 0;
    for rel in vault::scan_root(root)?.files {
        let path = root.join(&rel);
        let Ok(content) = std::fs::read_to_string(&path) else { continue };
        let dir = path.parent().unwrap_or(root).to_path_buf();
        let (updated, n) = rewrite_links(&content, |h| retarget(&resolver, &dir, h, old, new));
        if n > 0 {
            write(&path, updated)?;
            changed_files += 1;
        }
    }
    Ok(changed_files)
}

/// Rewrite the relative links of the notes that moved from `old` to `new`
/// (one note, or a folder of them) so they still reach the same targets.
/// Links that still work keep their exact text.
pub fn rewrite_moved(root: &Path, old: &Path, new: &Path) -> Result<(), crate::error::AppError> {
    rewrite_moved_with(root, old, new, |path, content| crate::watch::write_file(path, content))
}

/// `rewrite_moved`, writing each changed note with `write`.
pub fn rewrite_moved_with(root: &Path, old: &Path, new: &Path, write: impl Fn(&Path, String) -> std::io::Result<()>) -> Result<(), crate::error::AppError> {
    let files = if new.is_dir() {
        vault::scan_root(root)?.files.iter().map(|rel| root.join(rel)).filter(|p| p.starts_with(new)).collect()
    } else if vault::is_markdown(new) {
        vec![new.to_path_buf()]
    } else {
        vec![]
    };
    for path in files {
        let Some(was) = relocate(&path, new, old) else { continue };
        let (Some(old_dir), Some(new_dir)) = (was.parent(), path.parent()) else { continue };
        let Ok(content) = std::fs::read_to_string(&path) else { continue };
        let (updated, n) = rewrite_outbound(root, &content, old_dir, new_dir, old, new);
        if n > 0 {
            write(&path, updated)?;
        }
    }
    Ok(())
}

/// Rewrite relative links in content that went from `old_dir` to `new_dir` as
/// part of moving `old` to `new`.
fn rewrite_outbound(root: &Path, content: &str, old_dir: &Path, new_dir: &Path, old: &Path, new: &Path) -> (String, usize) {
    let resolver = LinkResolver::new(root);
    rewrite_links(content, |href| {
        let (path_part, _) = split_href(href);
        // Leave absolute and file:// links as they are.
        if Path::new(&percent_decode(path_part)).is_absolute() || path_part.starts_with("file://") {
            return None;
        }
        let target = resolver.before_move(old_dir, href, Some((old, new)))?;
        let target = relocate(&target, old, new).unwrap_or(target);
        if resolver.resolve(new_dir, href).as_ref() == Some(&target) {
            return None;
        }
        Some(href_for_target(root, new_dir, href, &target))
    })
}

/// Markdown files in `root` that link to `target`.
pub fn backlinks(root: &Path, target: &Path) -> Result<Vec<PathBuf>, crate::error::AppError> {
    let resolver = LinkResolver::new(root);
    let mut out = Vec::new();
    for rel in vault::scan_root(root)?.files {
        let path = root.join(&rel);
        if path == target {
            continue;
        }
        let Ok(content) = std::fs::read_to_string(&path) else { continue };
        let dir = path.parent().unwrap_or(root);
        if find_links(&content).iter().any(|l| resolver.resolve(dir, &l.href).as_deref() == Some(target)) {
            out.push(rel);
        }
    }
    Ok(out)
}

/// Markdown notes in `root` that the file at `source` links to, in the order
/// first linked, each once. Links to missing files, other folders and the note
/// itself are left out.
pub fn outgoing(root: &Path, source: &Path) -> Result<Vec<PathBuf>, crate::error::AppError> {
    let resolver = LinkResolver::new(root);
    let content = std::fs::read_to_string(source)?;
    let dir = source.parent().unwrap_or(root);
    let mut out: Vec<PathBuf> = Vec::new();
    for link in find_links(&content) {
        let Some(target) = resolver.resolve(dir, &link.href) else { continue };
        if target == source || !vault::is_markdown(&target) || !target.is_file() {
            continue;
        }
        let Ok(rel) = target.strip_prefix(root) else { continue };
        if !out.iter().any(|p| p == rel) {
            out.push(rel.to_path_buf());
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn wiki_links_resolve_names_paths_and_literal_filenames() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("sub")).unwrap();
        fs::create_dir_all(root.join("elsewhere")).unwrap();
        for name in ["Plan.md", "sub/Plan.md", "elsewhere/Unique.md", "sub/50% off?.md", "sub/Σημειώσεις.md", "sub/report.pdf"] {
            fs::write(root.join(name), "").unwrap();
        }
        let base = root.join("sub");
        for (href, target) in [
            ("[[Plan]]", "sub/Plan.md"),
            ("[[../Plan#Heading]]", "Plan.md"),
            ("[[elsewhere/Unique|label]]", "elsewhere/Unique.md"),
            ("[[Unique]]", "elsewhere/Unique.md"),
            ("[[50% off?]]", "sub/50% off?.md"),
            ("[[Σημειώσεις]]", "sub/Σημειώσεις.md"),
            ("[[report.pdf]]", "sub/report.pdf"),
            ("[[Missing]]", "sub/Missing.md"),
        ] {
            assert_eq!(resolve_link(root, &base, href), Some(root.join(target)), "{href}");
        }
        let resolver = LinkResolver::new(root);
        assert_eq!(resolver.classify(&base, "[[Plan]]").kind, "inside");
        assert_eq!(resolver.classify(&base, "[[Missing]]").kind, "missing");
        assert_eq!(resolver.classify(&base, "[[#Heading]]").kind, "anchor");
        assert_eq!(resolve_link(root, &base, "[[./Unique]]"), Some(base.join("Unique.md")));
        fs::create_dir(root.join("other")).unwrap();
        fs::write(root.join("other/Unique.md"), "").unwrap();
        // An ambiguous name does not silently navigate to an arbitrary note.
        assert_eq!(resolve_link(root, &base, "[[Unique]]"), Some(base.join("Unique.md")));
    }

    #[test]
    fn wiki_spans_exclude_code_escapes_embeds_and_link_labels() {
        let source = "[[One]] `[[Code]]` ![[Embed]] \\[[Escaped]] [[[Nested]]] [label [[Inner]]](x.md) [[Two|alias]]\n\n```\n[[Block]]\n```\n\n<div>\n[[Html]]\n</div>\n\n[[ ]] [[Bad|]] [[Bad|a|b]]";
        let spans = find_wiki_links(source);
        assert_eq!(spans.iter().map(|s| s.href.as_str()).collect::<Vec<_>>(), ["[[One]]", "[[Two|alias]]"]);
        for span in spans { assert_eq!(&source[span.start..span.end], span.href); }
    }

    #[test]
    fn wiki_links_are_in_backlinks_and_outgoing_links() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir(root.join("sub")).unwrap();
        fs::write(root.join("a.md"), "[b](b.md) [[Unique|label]] [[Unique#Heading]] [[Missing]]").unwrap();
        fs::write(root.join("b.md"), "").unwrap();
        fs::write(root.join("sub/Unique.md"), "").unwrap();
        assert_eq!(outgoing(root, &root.join("a.md")).unwrap(), [PathBuf::from("b.md"), PathBuf::from("sub/Unique.md")]);
        assert_eq!(backlinks(root, &root.join("sub/Unique.md")).unwrap(), [PathBuf::from("a.md")]);
    }

    #[test]
    fn renaming_a_wiki_target_preserves_aliases_and_fragments() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir(root.join("sub")).unwrap();
        fs::write(root.join("a.md"), "[[Old]] [[Old#Heading|label]] [[Old\\|table label]] `[[Old]]`").unwrap();
        fs::write(root.join("sub/New.md"), "").unwrap();
        let (old, new) = (root.join("sub/Old.md"), root.join("sub/New.md"));
        assert_eq!(inbound_counts_after_move(root, &old, &new).unwrap(), (3, 1));
        assert_eq!(apply_inbound(root, &old, &new).unwrap(), 1);
        assert_eq!(fs::read_to_string(root.join("a.md")).unwrap(), "[[sub/New]] [[sub/New#Heading|label]] [[sub/New\\|table label]] `[[Old]]`");
        assert_eq!(apply_inbound(root, &old, &new).unwrap(), 0);
    }

    #[test]
    fn rewritten_wiki_paths_cannot_switch_to_a_same_named_local_note() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("targets")).unwrap();
        fs::create_dir_all(root.join("nested/targets")).unwrap();
        fs::write(root.join("nested/index.md"), "[[targets/Old]]").unwrap();
        fs::write(root.join("targets/New.md"), "").unwrap();
        fs::write(root.join("nested/targets/New.md"), "different note").unwrap();
        apply_inbound(root, &root.join("targets/Old.md"), &root.join("targets/New.md")).unwrap();
        assert_eq!(fs::read_to_string(root.join("nested/index.md")).unwrap(), "[[../targets/New]]");
        assert_eq!(resolve_link(root, &root.join("nested"), "[[../targets/New]]"), Some(root.join("targets/New.md")));
    }

    #[test]
    fn moving_a_folder_keeps_wiki_links_inside_and_outside_it() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("new")).unwrap();
        fs::write(root.join("new/a.md"), "[[./b]] [[../Top]]").unwrap();
        fs::write(root.join("new/b.md"), "").unwrap();
        fs::write(root.join("Top.md"), "[[old/a|A]]").unwrap();
        let (old, new) = (root.join("old"), root.join("new"));
        rewrite_moved(root, &old, &new).unwrap();
        assert_eq!(fs::read_to_string(root.join("new/a.md")).unwrap(), "[[./b]] [[../Top]]");
        assert_eq!(inbound_counts_after_move(root, &old, &new).unwrap(), (1, 1));
        apply_inbound(root, &old, &new).unwrap();
        assert_eq!(fs::read_to_string(root.join("Top.md")).unwrap(), "[[new/a|A]]");
    }

    #[test]
    fn links_by_name_alone_follow_a_moved_note_and_folder() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("from/deep")).unwrap();
        fs::create_dir_all(root.join("notes")).unwrap();
        fs::write(root.join("from/deep/Unique.md"), "").unwrap();
        fs::write(root.join("notes/a.md"), "[[Unique]] [[deep/Unique|u]]").unwrap();
        for (old, new, expected) in [
            ("from", "to", "[[../to/deep/Unique]] [[../to/deep/Unique|u]]"),
            ("to/deep/Unique.md", "to/deep/Other.md", "[[../to/deep/Other]] [[../to/deep/Other|u]]"),
        ] {
            let (old, new) = (root.join(old), root.join(new));
            fs::rename(&old, &new).unwrap();
            apply_inbound(root, &old, &new).unwrap();
            assert_eq!(fs::read_to_string(root.join("notes/a.md")).unwrap(), expected);
        }
        // Renamed at once, with links that still go by the name alone.
        fs::write(root.join("notes/a.md"), "[[Other]]").unwrap();
        fs::rename(root.join("to/deep/Other.md"), root.join("Last.md")).unwrap();
        apply_inbound(root, &root.join("to/deep/Other.md"), &root.join("Last.md")).unwrap();
        assert_eq!(fs::read_to_string(root.join("notes/a.md")).unwrap(), "[[../Last]]");
    }

    #[test]
    fn image_protocol_serves_images_only() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("pic.png"), [1u8, 2, 3]).unwrap();
        fs::write(dir.path().join("my pic.svg"), "<svg/>").unwrap();
        fs::write(dir.path().join("secret.txt"), "nope").unwrap();
        fs::write(dir.path().join("run.sh"), "#!/bin/sh").unwrap();

        // The frontend sends the whole absolute path as one encoded URL segment
        // (convertFileSrc), so slashes arrive as %2F.
        let req = |name: &str| {
            let abs = dir.path().join(name).to_string_lossy().to_string();
            format!("/{}", percent_encoding::utf8_percent_encode(&abs, percent_encoding::NON_ALPHANUMERIC))
        };
        let (mime, bytes) = read_image(&req("pic.png"), None, None).unwrap();
        assert_eq!(mime, "image/png");
        assert_eq!(bytes, vec![1, 2, 3]);
        assert_eq!(read_image(&req("my pic.svg"), None, None).unwrap().0, "image/svg+xml");
        assert!(read_image(&req("secret.txt"), None, None).is_none());
        assert!(read_image(&req("run.sh"), None, None).is_none());
        assert!(read_image(&req("missing.png"), None, None).is_none());
    }

    #[test]
    fn embedded_pictures_are_found_by_name_anywhere_in_the_folder() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for folder in ["notes", "files/deep", ".hidden"] { fs::create_dir_all(root.join(folder)).unwrap(); }
        for (name, bytes) in [("files/deep/Pasted image 1.png", "deep"), ("a.png", "root"), ("notes/a.png", "beside"), ("files/b.png", "b"), ("files/deep/b.png", "deeper"), (".hidden/h.png", "h"), ("files/Plan.md", "p"), ("files/é+&%20.png", "odd")] {
            fs::write(root.join(name), bytes).unwrap();
        }
        let encode = |text: &str| percent_encoding::utf8_percent_encode(text, percent_encoding::NON_ALPHANUMERIC).to_string();
        let shown = |folder: &str, name: &str| {
            let path = format!("/{}", encode(&root.join(folder).to_string_lossy()));
            read_image(&path, Some(&format!("embed={}&glade_version=2", encode(name))), Some(root)).map(|(_, bytes)| String::from_utf8(bytes).unwrap())
        };
        assert_eq!(shown("notes", "Pasted image 1.png").as_deref(), Some("deep"));
        assert_eq!(shown("notes", "deep/Pasted image 1.png").as_deref(), Some("deep"));
        assert_eq!(shown("notes", "a.png").as_deref(), Some("beside"));
        assert_eq!(shown("files", "a.png").as_deref(), Some("root"));
        assert_eq!(shown("notes", "../a.png").as_deref(), Some("root"));
        // Of two, the one nearest the root.
        assert_eq!(shown("notes", "b.png").as_deref(), Some("b"));
        assert_eq!(shown("notes", "é+&%20.png").as_deref(), Some("odd"));
        for refused in ["h.png", "Plan.md", "Plan", "none.png"] { assert_eq!(shown("notes", refused), None, "{refused}"); }
        // One that is added later is found once the change is known.
        fs::write(root.join("files/none.png"), "now").unwrap();
        forget_pictures();
        assert_eq!(shown("notes", "none.png").as_deref(), Some("now"));
    }

    #[test]
    fn embedded_pictures_follow_moves_only_when_they_have_to() {
        let source = "![[a.png]] ![[a.png#x|A cat|200]] `![[code.png]]` \\![[no.png]] ![[Plan]] [[a.png|a]] ![[b.png]](x)";
        let spans = find_links(source);
        assert_eq!(spans.iter().map(|s| s.href.as_str()).collect::<Vec<_>>(), ["[[a.png]]", "[[a.png#x|A cat|200]]", "[[a.png|a]]", "x"]);
        assert!(find_wiki_links("![[a.png]]").is_empty());

        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for folder in ["old", "notes"] { fs::create_dir_all(root.join(folder)).unwrap(); }
        fs::write(root.join("old/a.png"), "").unwrap();
        fs::write(root.join("notes/n.md"), "![[a.png|200]] ![[old/a.png|A cat|200]] ![x](../old/a.png)").unwrap();
        let (old, new) = (root.join("old"), root.join("new"));
        fs::rename(&old, &new).unwrap();
        assert_eq!(inbound_counts_after_move(root, &old, &new).unwrap(), (2, 1));
        apply_inbound(root, &old, &new).unwrap();
        assert_eq!(fs::read_to_string(root.join("notes/n.md")).unwrap(), "![[a.png|200]] ![[../new/a.png|A cat|200]] ![x](../new/a.png)");
        // A note that moves takes only a path from itself along.
        fs::rename(root.join("notes/n.md"), root.join("n.md")).unwrap();
        rewrite_moved(root, &root.join("notes/n.md"), &root.join("n.md")).unwrap();
        assert_eq!(fs::read_to_string(root.join("n.md")).unwrap(), "![[a.png|200]] ![[new/a.png|A cat|200]] ![x](new/a.png)");
    }

    #[test]
    fn resolves_relative_to_the_containing_file() {
        let base = Path::new("/r/docs");
        assert_eq!(resolve_href(base, "../README.md"), Some(PathBuf::from("/r/README.md")));
        assert_eq!(resolve_href(base, "a/b.md#sec"), Some(PathBuf::from("/r/docs/a/b.md")));
        assert_eq!(resolve_href(base, "my%20notes/p.md"), Some(PathBuf::from("/r/docs/my notes/p.md")));
        assert_eq!(resolve_href(base, "/abs/x.md"), Some(PathBuf::from("/abs/x.md")));
        assert_eq!(resolve_href(base, "file:///abs/x.md"), Some(PathBuf::from("/abs/x.md")));
        assert_eq!(resolve_href(base, "https://example.com"), None);
        assert_eq!(resolve_href(base, "mailto:a@b.c"), None);
        assert_eq!(resolve_href(base, "#top"), None);
    }

    #[test]
    fn relative_hrefs_are_encoded() {
        assert_eq!(relative_href(Path::new("/r/guides"), Path::new("/r/reference/api.md")), "../reference/api.md");
        assert_eq!(relative_href(Path::new("/r"), Path::new("/r/my notes/plan.md")), "my%20notes/plan.md");
        assert_eq!(relative_href(Path::new("/r/a"), Path::new("/r/a/b.md")), "b.md");
    }

    /// Same cases as `encodePath` in links.test.ts: both sides must write alike.
    #[test]
    fn paths_stay_readable() {
        for (path, href) in [
            ("έργα/σημειώσεις.md", "έργα/σημειώσεις.md"),
            ("会議 メモ.md", "会議%20メモ.md"),
            ("σχέδιο (2)#1?.md", "σχέδιο%20%282%29%231%3F.md"),
            ("Cafe\u{301} 🚀.md", "Cafe\u{301}%20🚀.md"),
            ("می\u{200c}خواهم.md", "می\u{200c}خواهم.md"),
            ("a\u{a0}b.md", "a%C2%A0b.md"),
            ("a\u{3000}b.md", "a%E3%80%80b.md"),
            ("a\u{202e}b.md", "a%E2%80%AEb.md"),
            ("50% off.md", "50%25%20off.md"),
            ("%CE%B1.md", "%25CE%25B1.md"),
        ] {
            assert_eq!(encode_path(path), href);
            let resolved = resolve_href(Path::new("/r"), href).unwrap();
            assert_eq!(resolved, Path::new("/r").join(path), "{href}");
            let source = format!("see [x]({href}) after\n");
            assert_eq!(find_links(&source)[0].href, href, "parsed whole");
        }
    }

    #[test]
    fn encoded_and_readable_links_are_the_same_link() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::write(root.join("a.md"), "[1](%CE%B1.md) [2](α.md#τέλος)\n").unwrap();
        let (old, new) = (root.join("α.md"), root.join("νέο όνομα.md"));
        assert_eq!(inbound_counts(root, &old).unwrap(), (2, 1));
        apply_inbound(root, &old, &new).unwrap();
        assert_eq!(fs::read_to_string(root.join("a.md")).unwrap(), "[1](νέο%20όνομα.md) [2](νέο%20όνομα.md#τέλος)\n");
    }

    #[test]
    fn classifies_by_target() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("docs");
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("in.md"), "x").unwrap();
        fs::write(dir.path().join("README.md"), "x").unwrap();
        fs::write(root.join("pic.png"), "x").unwrap();
        fs::write(root.join("run.sh"), "x").unwrap();
        let resolver = LinkResolver::new(&root);
        let c = |h: &str| resolver.classify(&root, h).kind;
        assert_eq!(c("in.md"), "inside");
        assert_eq!(c("../README.md"), "outside");
        assert_eq!(c("gone.md"), "missing");
        assert_eq!(c("pic.png"), "image");
        assert_eq!(c("run.sh"), "file");
        assert_eq!(c("https://x.dev"), "web");
        assert_eq!(c("#h"), "anchor");
    }

    #[test]
    fn finds_destination_spans() {
        let src = "[a](one.md) and ![i](img/p.png \"t\") and [b](<my file.md>) and [c](x(1).md)";
        let hrefs: Vec<_> = find_links(src).into_iter().map(|l| l.href).collect();
        assert_eq!(hrefs, ["one.md", "img/p.png", "my file.md", "x(1).md"]);
    }

    #[test]
    fn rewrites_only_destinations() {
        let src = "see [Old](old.md#h \"title\") and [web](https://old.md)\n";
        let (out, n) = rewrite_links(src, |h| h.starts_with("old.md").then(|| "new/old.md#h".to_string()));
        assert_eq!(n, 1);
        assert_eq!(out, "see [Old](new/old.md#h \"title\") and [web](https://old.md)\n");
    }

    #[test]
    fn move_rewrites_outbound_links() {
        let content = "[API](../reference/api.md) [abs](/x/y.md) [web](https://a.b)\n";
        let (out, n) = rewrite_outbound(Path::new("/r"), content, Path::new("/r/guides"), Path::new("/r"), Path::new("/r/guides/a.md"), Path::new("/r/a.md"));
        assert_eq!(n, 1);
        assert_eq!(out, "[API](reference/api.md) [abs](/x/y.md) [web](https://a.b)\n");
    }

    #[test]
    fn moving_a_folder_keeps_links_in_and_out_of_it() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("box/d")).unwrap();
        fs::create_dir_all(root.join("d2")).unwrap();
        fs::write(root.join("box/d/in.md"), "[up](../index.md#top) [sib](./sib.md) [me](../d/in.md)\n").unwrap();
        fs::write(root.join("index.md"), "[in](d/in.md#x) [folder](d) [not it](d2/in.md)\n").unwrap();
        let (old, new) = (root.join("d"), root.join("box/d"));

        rewrite_moved(root, &old, &new).unwrap();
        // Only the link that broke changes; `./sib.md` and `../d/in.md` still resolve.
        let inside = "[up](../../index.md#top) [sib](./sib.md) [me](../d/in.md)\n";
        assert_eq!(fs::read_to_string(root.join("box/d/in.md")).unwrap(), inside);

        assert_eq!(inbound_counts(root, &old).unwrap(), (2, 1));
        for _ in 0..2 {
            apply_inbound(root, &old, &new).unwrap();
            let index = fs::read_to_string(root.join("index.md")).unwrap();
            assert_eq!(index, "[in](box/d/in.md#x) [folder](box/d) [not it](d2/in.md)\n");
            assert_eq!(fs::read_to_string(root.join("box/d/in.md")).unwrap(), inside);
        }
    }

    #[test]
    fn rename_updates_inbound_links_in_the_root_only() {
        let outer = tempfile::tempdir().unwrap();
        let root = outer.path().join("root");
        fs::create_dir_all(root.join("sub")).unwrap();
        fs::write(root.join("c.md"), "moved").unwrap();
        fs::write(root.join("a.md"), "see [C](c.md#x) and [C again](./c.md)\n").unwrap();
        fs::write(root.join("sub/b.md"), "up [C](../c.md)\n").unwrap();
        fs::write(root.join("keep.md"), "nothing\n").unwrap();
        fs::write(outer.path().join("outside.md"), "[C](root/c.md)\n").unwrap();

        let old = root.join("c.md");
        let new = root.join("concepts.md");
        assert_eq!(inbound_counts(&root, &old).unwrap(), (3, 2));
        assert_eq!(backlinks(&root, &old).unwrap().len(), 2);

        assert_eq!(apply_inbound(&root, &old, &new).unwrap(), 2);
        assert_eq!(fs::read_to_string(root.join("a.md")).unwrap(), "see [C](concepts.md#x) and [C again](concepts.md)\n");
        assert_eq!(fs::read_to_string(root.join("sub/b.md")).unwrap(), "up [C](../concepts.md)\n");
        assert_eq!(fs::read_to_string(root.join("keep.md")).unwrap(), "nothing\n");
        // Files outside the root are never touched.
        assert_eq!(fs::read_to_string(outer.path().join("outside.md")).unwrap(), "[C](root/c.md)\n");
    }

    #[test]
    fn backlinks_include_pdf_targets() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir(root.join("papers")).unwrap();
        fs::write(root.join("a.md"), "[paper](papers/report.pdf) [[report.pdf]]").unwrap();
        fs::write(root.join("papers/report.pdf"), [0xff, 0xfe]).unwrap();
        assert_eq!(backlinks(root, &root.join("papers/report.pdf")).unwrap(), [PathBuf::from("a.md")]);
    }

    #[test]
    fn outgoing_lists_each_linked_note_once() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir(root.join("sub")).unwrap();
        fs::write(root.join("a.md"), "[b](b.md) [b again](b.md#top) [c](sub/c.md) [me](a.md) [gone](nope.md) [web](https://x.dev) [img](p.png)").unwrap();
        fs::write(root.join("b.md"), "").unwrap();
        fs::write(root.join("sub/c.md"), "").unwrap();
        fs::write(root.join("p.png"), [1u8]).unwrap();
        let found = outgoing(root, &root.join("a.md")).unwrap();
        assert_eq!(found, vec![PathBuf::from("b.md"), PathBuf::from("sub/c.md")]);
    }
}
