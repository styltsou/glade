//! Web pages saved as notes. The page and its images are fetched here, because a
//! site's cross-origin rules keep the webview from reading them; turning the HTML
//! into Markdown happens in the frontend (`src/lib/webPage.ts`).

use std::collections::HashSet;
use std::fs;
use std::io::Write;
use std::path::Path;
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use base64::Engine;
use regex::Regex;
use reqwest::header::{ACCEPT, CONTENT_TYPE, REFERER};
use reqwest::{Client, Response, StatusCode, Url};
use serde::Serialize;

use super::images::{destination, note_context, unique_path};
use super::note::unique_stem;
use crate::error::AppError;
use crate::{links, naming, vault};

const MAX_PAGE: usize = 15 * 1024 * 1024;
const MAX_IMAGE: usize = 25 * 1024 * 1024;
const IMAGES_AT_ONCE: usize = 6;

#[derive(Debug, Serialize)]
pub struct FetchedPage {
    /// Where the page really is, after redirects.
    pub url: String,
    pub html: String,
}

fn client() -> Result<Client, String> {
    static CLIENT: OnceLock<Client> = OnceLock::new();
    if let Some(client) = CLIENT.get() {
        return Ok(client.clone());
    }
    let client = crate::assistant_registry::client_builder()
        .user_agent(concat!("Mozilla/5.0 (compatible; Glade/", env!("CARGO_PKG_VERSION"), ")"))
        .timeout(Duration::from_secs(45))
        .build()
        .map_err(|_| "Could not prepare a network connection".to_owned())?;
    Ok(CLIENT.get_or_init(|| client).clone())
}

fn web_url(url: &str) -> Result<Url, String> {
    let url = Url::parse(url.trim()).map_err(|_| "That is not a web address".to_owned())?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("Only http and https pages can be saved".into());
    }
    Ok(url)
}

/// The body, unless it is larger than `max`.
async fn read_up_to(mut response: Response, max: usize) -> Result<Vec<u8>, String> {
    let too_large = || "It is too large to save".to_owned();
    if response.content_length().is_some_and(|n| n > max as u64) {
        return Err(too_large());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "The connection was lost".to_owned())? {
        if body.len() + chunk.len() > max {
            return Err(too_large());
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

fn content_type(response: &Response) -> String {
    response.headers().get(CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or_default().to_ascii_lowercase()
}

/// Text in the encoding the server or the page itself names, else UTF-8.
fn decode(bytes: &[u8], content_type: &str) -> String {
    static CHARSET: OnceLock<Regex> = OnceLock::new();
    let charset = CHARSET.get_or_init(|| Regex::new(r#"(?i)charset\s*=\s*["']?\s*([\w.:-]+)"#).unwrap());
    let named = |text: &str| {
        charset.captures(text).and_then(|c| encoding_rs::Encoding::for_label(c[1].as_bytes()))
    };
    let encoding = named(content_type)
        .or_else(|| named(&String::from_utf8_lossy(&bytes[..bytes.len().min(4096)])))
        .unwrap_or(encoding_rs::UTF_8);
    // A byte order mark wins over both.
    encoding.decode(bytes).0.into_owned()
}

fn status_error(status: StatusCode) -> String {
    match status.as_u16() {
        404 | 410 => "The page was not found".into(),
        401 | 402 | 403 | 429 => format!("The site refused to give the page to Glade ({})", status.as_u16()),
        code => format!("The site answered with an error ({code})"),
    }
}

async fn fetch_page(url: &str) -> Result<FetchedPage, String> {
    let url = web_url(url)?;
    let host = url.host_str().unwrap_or("the site").to_owned();
    let response = client()?
        .get(url)
        .header(ACCEPT, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1")
        .send()
        .await
        .map_err(|e| if e.is_timeout() { format!("{host} took too long to answer") } else { format!("Couldn't reach {host}") })?;
    if !response.status().is_success() {
        return Err(status_error(response.status()));
    }
    let kind = content_type(&response);
    if !kind.is_empty() && !kind.contains("html") {
        return Err("That address is a file, not a web page".into());
    }
    let url = response.url().to_string();
    let bytes = read_up_to(response, MAX_PAGE).await?;
    Ok(FetchedPage { url, html: decode(&bytes, &kind) })
}

#[tauri::command]
pub async fn fetch_web_page(url: String) -> Result<FetchedPage, String> {
    fetch_page(&url).await
}

/// Where notes for these titles go: names made from the titles, none of them taken.
/// A group gets a new folder of its own, named after the first title.
fn plan_at(root: &Path, folder: Option<&str>, titles: &[String], group: bool) -> Result<Vec<String>, AppError> {
    let slug = |title: &str| naming::slug(title).unwrap_or_else(|| "web-page".into());
    let mut folder = folder.unwrap_or_default().trim_matches('/').to_string();
    let mut dir = crate::workspace::resolve_inside(root, &folder)?;
    if group {
        let base = slug(titles.first().map(String::as_str).unwrap_or_default());
        let name = (1..)
            .map(|n| if n == 1 { base.clone() } else { format!("{base}-{n}") })
            .find(|name| !dir.join(name).exists())
            .expect("unbounded range");
        dir = dir.join(&name);
        folder = if folder.is_empty() { name } else { format!("{folder}/{name}") };
    }
    if !dir.is_dir() {
        fs::create_dir_all(&dir)?;
        vault::remember_created_dir(dir.clone());
        vault::invalidate_vault_cache();
    }
    let mut taken = HashSet::new();
    Ok(titles
        .iter()
        .map(|title| {
            let base = slug(title);
            let stem = (1..)
                .map(|n| unique_stem(&dir, &if n == 1 { base.clone() } else { format!("{base}-{n}") }, "md", None))
                .find(|stem| taken.insert(stem.clone()))
                .expect("unbounded range");
            if folder.is_empty() { format!("{stem}.md") } else { format!("{folder}/{stem}.md") }
        })
        .collect())
}

#[tauri::command]
pub async fn plan_web_notes(window: tauri::Window, folder: Option<String>, titles: Vec<String>, group: bool) -> Result<Vec<String>, AppError> {
    plan_at(&crate::workspace::root_for(&window)?, folder.as_deref(), &titles, group)
}

/// The extension for an image, by what the server says it is, else by its address.
fn image_extension(content_type: &str, path: &str) -> Option<&'static str> {
    match content_type.split(';').next().unwrap_or_default().trim() {
        "image/png" | "image/apng" => Some("png"),
        "image/jpeg" | "image/jpg" => Some("jpg"),
        "image/gif" => Some("gif"),
        "image/webp" => Some("webp"),
        "image/svg+xml" => Some("svg"),
        "image/avif" => Some("avif"),
        "image/bmp" | "image/x-ms-bmp" => Some("bmp"),
        "" | "application/octet-stream" | "binary/octet-stream" => {
            let ext = path.rsplit_once('.')?.1.to_ascii_lowercase();
            ["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp"].into_iter().find(|e| *e == ext)
        }
        _ => None,
    }
}

/// `data:image/png;base64,...` or its percent-encoded form.
fn data_image(url: &str) -> Option<(&'static str, Vec<u8>)> {
    let (head, data) = url.strip_prefix("data:")?.split_once(',')?;
    let ext = image_extension(&head.to_ascii_lowercase(), "")?;
    let plain = percent_encoding::percent_decode_str(data).collect::<Vec<u8>>();
    let bytes = if head.to_ascii_lowercase().ends_with(";base64") {
        base64::engine::general_purpose::STANDARD.decode(plain).ok()?
    } else {
        plain
    };
    (!bytes.is_empty()).then_some((ext, bytes))
}

async fn fetch_image(url: &str, page: &str) -> Option<(&'static str, Vec<u8>)> {
    if url.starts_with("data:") {
        return data_image(url);
    }
    // Some sites only give their images to their own pages.
    let response = client().ok()?.get(web_url(url).ok()?).header(ACCEPT, "image/*").header(REFERER, page).send().await.ok()?;
    if !response.status().is_success() {
        return None;
    }
    let ext = image_extension(&content_type(&response), response.url().path())?;
    let bytes = read_up_to(response, MAX_IMAGE).await.ok()?;
    (!bytes.is_empty()).then_some((ext, bytes))
}

/// All the images, a few at a time, in the order asked. None for one that couldn't be had.
async fn fetch_images(urls: Vec<String>, page: String) -> Vec<Option<(&'static str, Vec<u8>)>> {
    let limit = Arc::new(tokio::sync::Semaphore::new(IMAGES_AT_ONCE));
    let mut tasks = tokio::task::JoinSet::new();
    let mut images: Vec<_> = urls.iter().map(|_| None).collect();
    for (i, url) in urls.into_iter().enumerate() {
        let (limit, page) = (limit.clone(), page.clone());
        tasks.spawn(async move {
            let _permit = limit.acquire_owned().await.ok()?;
            Some((i, fetch_image(&url, &page).await?))
        });
    }
    while let Some(done) = tasks.join_next().await {
        if let Ok(Some((i, image))) = done {
            images[i] = Some(image);
        }
    }
    images
}

/// A new file for `stem.ext`, never one that is already there.
fn write_new(dir: &Path, stem: &str, ext: &str, bytes: &[u8]) -> std::io::Result<std::path::PathBuf> {
    loop {
        let to = unique_path(dir, stem, ext);
        match fs::OpenOptions::new().write(true).create_new(true).open(&to) {
            Ok(mut file) => {
                file.write_all(bytes)?;
                return Ok(to);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
}

/// Save a page's images where the note's pasted images would go, and return the
/// link to each, relative to the note. The note itself need not exist yet.
#[tauri::command]
pub async fn save_web_images(window: tauri::Window, note: String, page: String, urls: Vec<String>) -> Result<Vec<Option<String>>, AppError> {
    let (note_dir, stem) = note_context(&window, &note)?;
    let images = fetch_images(urls, page).await;
    if images.iter().all(Option::is_none) {
        return Ok(images.iter().map(|_| None).collect());
    }
    let dir = destination(&note_dir)?;
    images
        .into_iter()
        .map(|image| match image {
            Some((ext, bytes)) => Ok(Some(links::relative_href(&note_dir, &write_new(&dir, &stem, ext, &bytes)?))),
            None => Ok(None),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    /// A server for as many requests as it has answers, each a full HTTP response.
    fn serve(answers: Vec<Vec<u8>>) -> String {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            for answer in answers {
                let (mut stream, _) = listener.accept().unwrap();
                let _ = stream.read(&mut [0; 4096]);
                let _ = stream.write_all(&answer);
            }
        });
        format!("http://{address}")
    }

    fn answer(status: &str, kind: &str, body: &[u8]) -> Vec<u8> {
        let mut out = format!("HTTP/1.1 {status}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len()).into_bytes();
        out.extend_from_slice(body);
        out
    }

    fn block<T>(future: impl std::future::Future<Output = T>) -> T {
        tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap().block_on(future)
    }

    #[test]
    fn fetches_a_page_and_reports_where_it_ended_up() {
        let moved = b"HTTP/1.1 301 Moved\r\nLocation: /new\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec();
        let base = serve(vec![moved, answer("200 OK", "text/html", b"<p>hi</p>")]);
        let page = block(fetch_page(&format!("{base}/old"))).unwrap();
        assert_eq!((page.url, page.html), (format!("{base}/new"), "<p>hi</p>".into()));
    }

    #[test]
    fn says_why_a_page_cannot_be_saved() {
        let base = serve(vec![answer("403 Forbidden", "text/html", b""), answer("404 Not Found", "text/html", b""), answer("200 OK", "application/pdf", b"%PDF")]);
        assert!(block(fetch_page(&base)).unwrap_err().contains("refused"));
        assert!(block(fetch_page(&base)).unwrap_err().contains("not found"));
        assert!(block(fetch_page(&base)).unwrap_err().contains("a file"));
        assert!(block(fetch_page("file:///etc/passwd")).is_err());
        assert!(block(fetch_page("nonsense")).is_err());
    }

    #[test]
    fn decodes_the_encoding_a_page_names() {
        let greek = [0xE3, 0xE5, 0xE9, 0xDC]; // γειά in ISO-8859-7
        assert_eq!(decode(&greek, "text/html; charset=iso-8859-7"), "γειά");
        let mut page = b"<meta charset=\"iso-8859-7\">".to_vec();
        page.extend(greek);
        assert!(decode(&page, "text/html").ends_with("γειά"));
        assert_eq!(decode("γειά".as_bytes(), "text/html"), "γειά");
    }

    #[test]
    fn keeps_images_in_order_and_skips_what_is_not_one() {
        let data = "data:image/png;base64,iVBORw==".to_string();
        let html = serve(vec![answer("200 OK", "text/html", b"<p>")]);
        let gif = serve(vec![answer("200 OK", "image/gif", b"GIF89a")]);
        let got = block(fetch_images(vec![format!("{html}/a.png"), data, format!("{gif}/b"), "file:///x.png".into()], "https://x.dev/".into()));
        let kinds: Vec<_> = got.iter().map(|i| i.as_ref().map(|(ext, _)| *ext)).collect();
        assert_eq!(kinds, [None, Some("png"), Some("gif"), None]);
    }

    #[test]
    fn reads_inline_images() {
        assert_eq!(data_image("data:image/svg+xml,%3Csvg%2F%3E"), Some(("svg", b"<svg/>".to_vec())));
        assert_eq!(data_image("data:text/html,x"), None);
    }

    #[test]
    fn names_notes_after_their_titles_without_clashes() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        fs::write(root.join("intro.md"), "x").unwrap();
        let titles = ["Intro".to_string(), "Intro".into(), "???".into()];
        assert_eq!(plan_at(root, None, &titles, false).unwrap(), ["intro-2.md", "intro-3.md", "web-page.md"]);
        assert_eq!(plan_at(root, None, &titles, true).unwrap(), ["intro/intro.md", "intro/intro-2.md", "intro/web-page.md"]);
        assert!(root.join("intro").is_dir());
        assert_eq!(plan_at(root, Some("intro"), &titles[..1], true).unwrap(), ["intro/intro/intro.md"]);
        assert_eq!(plan_at(root, None, &titles[..1], true).unwrap(), ["intro-2/intro.md"]);
        assert!(plan_at(root, Some("../x"), &titles, false).is_err());
    }

    #[test]
    #[ignore = "Fetches real pages and images from the web"]
    fn live_pages_and_images() {
        for url in ["https://docs.python.org/3/tutorial/", "http://paulgraham.com/greatwork.html", "https://en.wikipedia.org/wiki/B-tree"] {
            let page = block(fetch_page(url)).unwrap();
            println!("{url} -> {} ({} characters)", page.url, page.html.len());
            assert!(page.html.to_ascii_lowercase().contains("</p>") || page.html.contains("<br"), "{url}");
        }
        let images = vec!["https://doc.rust-lang.org/book/img/trpl04-02.svg".into(), "https://react.dev/images/docs/illustrations/i_render1.png".into(), "https://react.dev/nothing.png".into()];
        let got = block(fetch_images(images, "https://react.dev/learn".into()));
        println!("{:?}", got.iter().map(|i| i.as_ref().map(|(ext, b)| (*ext, b.len()))).collect::<Vec<_>>());
        assert!(got[0].is_some() && got[1].is_some() && got[2].is_none());
    }

    #[test]
    fn images_never_replace_a_file() {
        let tmp = tempfile::tempdir().unwrap();
        fs::write(tmp.path().join("a.png"), "mine").unwrap();
        let to = write_new(tmp.path(), "a", "png", b"new").unwrap();
        assert_eq!(to, tmp.path().join("a 2.png"));
        assert_eq!(fs::read(tmp.path().join("a.png")).unwrap(), b"mine");
    }
}
