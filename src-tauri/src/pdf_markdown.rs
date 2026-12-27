//! A PDF's text as a Markdown draft.
//!
//! `pdf-inspector` reads the PDF; this module repairs what it gets wrong often enough to matter:
//! headings the size of the body text (restored from the PDF's own outline), margin stamps and
//! page footers, figures, and tables that lost something. Figures and tables are found on the page
//! by their captions (`pdf_captions`). A figure is handed back as an area of the page for the app to
//! draw as an image, and its scattered labels go. So is a table that came out as loose text or in
//! pieces; one without a caption is looked up by its own words, and whatever else sits in that area
//! is what it lost.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::LazyLock;

use crate::pdf_captions::{self, name_of, Page, Region};
use crate::pdf_ink::{self, Area, PageInk};
use pdf_inspector::{types::ItemType, MarkdownOptions, PdfOptions, PdfType, PositionFrame, TextItem};
use regex::Regex;
use serde::Serialize;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conversion {
    /// The note, starting with its H1. The `pictures` stand in it as their `token`.
    pub markdown: String,
    pub title: String,
    pub pictures: Vec<Picture>,
    /// Pages (from 1) with no readable text, such as scans in an otherwise ordinary PDF.
    pub unreadable_pages: Vec<u32>,
    /// Tables left as text although something in them looks lost.
    pub doubtful_tables: usize,
}

/// A figure or a table to show as a picture of its page.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Picture {
    /// The line that stands for it in the note.
    pub token: String,
    /// From 1.
    pub page: u32,
    /// In points from the page's left and bottom edges, as the page is shown.
    pub left: f32,
    pub bottom: f32,
    pub right: f32,
    pub top: f32,
    pub alt: String,
    /// A table as text, for when its picture can't be made. Empty for a figure.
    pub markdown: String,
}

impl Picture {
    fn new(number: usize, page: u32, area: &Area, alt: String, markdown: String) -> Picture {
        Picture { token: format!("{TOKEN}{number}"), page, left: area.left, bottom: area.bottom, right: area.right, top: area.top, alt, markdown }
    }

    fn area(&self) -> Area {
        Area { left: self.left, bottom: self.bottom, right: self.right, top: self.top }
    }
}

const TOKEN: &str = "glade-pdf-picture-";

#[derive(Debug, PartialEq)]
pub enum ConvertError {
    /// Nothing to read: the pages are pictures.
    Scanned,
    Locked,
    Failed(String),
}

#[derive(Debug, Clone, PartialEq)]
struct Block {
    page: u32,
    text: String,
}

#[derive(Debug, Clone, PartialEq)]
struct OutlineEntry {
    level: usize,
    title: String,
    page: u32,
}

macro_rules! regex {
    ($name:ident, $pattern:expr) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| Regex::new($pattern).expect("valid pattern"));
    };
}
regex!(ZEROS, "0+");
regex!(PAGE_MARK, r"^<!-- Page (\d+) -->$");
regex!(TAG, r"</?(?:sup|sub|u|b|i)>");
regex!(SMALL, r"<(sup|sub)>([^<]*)</(?:sup|sub)>");
regex!(SPLIT_NUMBER, r"(\d)\*([.,])\*");
regex!(LOOSE_POWERS, r"^(?:<sup>[\d−-]+</sup>\s*){2,}$");
regex!(OPENS_TAG, r"<(?:br\b|[A-Za-z/!?])");
regex!(HEADING, r"^(#{1,6})\s+(.*)$");
regex!(ARXIV, r"arXiv:\d{4}\.\d{4,5}(?:v\d+)?\s*(?:\[[\w.\-]+\])?\s*\d{1,2}\s+[A-Z][a-z]{2}\s+\d{4}");
regex!(NUMBERED, r"^((?:\d+|[A-Z])(?:\.\d+)*)\.?\s+\S");
regex!(NUMBER_PREFIX, r"^(?:(?:\d+|[A-Z]|[IVX]+)(?:[.\-][\dA-Z]+)*[.)]?|(?:Appendix|Chapter|Section)\s+\w+[.:]?)\s+");
// "## 6.2 Methodology", next to a figure rather than in it.
regex!(SECTION, r"^#+\s*(?:\d+(?:\.\d+)*\.?|[IVX]+\.)\s+\p{Lu}\p{L}{3,}");
regex!(CAPTION, r"^[*_]*(?:Table|TABLE|Tab\.)\s*(?:\d+|[IVXA-Z]+|[A-Z]?\.?\d+)[*_]*\s*(?:[.:|–—-]|[*_\s]+[A-Z]|$)");
regex!(FIGURE, r"^[*_]*(?:Fig\.|FIG\.|Figure|FIGURE)\s*[A-Z]?\.?\d+\w?[*_]*\s*(?:[.:|–—-]|$)");
regex!(NO_TITLE, r"^(?:status of this|proceedings of|citation for|research article$|review article$|original (?:article|paper)$|journal of|international journal|volume \d|eth library|contents lists|copyright|usenix|uc )|https?:");
regex!(FRONT_OR_BACK, r"(?i)^(?:\W|\d)*(?:abstract|references|bibliography|acknowledge?ments?|keywords|appendix|conclusions?|introduction)\b");

/// Reads a PDF into a note. `file_stem` names it when the PDF has no title to be found, and `source`,
/// a line that says where it came from, goes under the title.
pub fn convert(bytes: &[u8], file_stem: &str, source: &str) -> Result<Conversion, ConvertError> {
    let markdown = MarkdownOptions { include_page_numbers: true, detect_underline: false, ..Default::default() };
    let result = pdf_inspector::process_pdf_mem_with_options(bytes, PdfOptions::new().markdown(markdown)).map_err(|e| match e {
        pdf_inspector::PdfError::Encrypted => ConvertError::Locked,
        e => ConvertError::Failed(e.to_string()),
    })?;
    let blocks = split_blocks(&result.markdown.unwrap_or_default());
    let mut read: BTreeMap<u32, usize> = BTreeMap::new();
    for block in &blocks {
        *read.entry(block.page).or_default() += letters(&block.text).len();
    }
    let scanned = matches!(result.pdf_type, PdfType::Scanned | PdfType::ImageBased);
    if read.values().sum::<usize>() < if scanned { 400 } else { 40 } {
        return Err(ConvertError::Scanned);
    }
    let unreadable_pages = result
        .pages_needing_ocr
        .iter()
        .copied()
        .filter(|page| read.get(page).copied().unwrap_or(0) < 100)
        .collect();

    let items = pdf_inspector::extract_text_with_positions_mem_in_frame(bytes, None, PositionFrame::Display).unwrap_or_default();
    let mut all: BTreeMap<u32, Vec<TextItem>> = BTreeMap::new();
    let mut pages: HashMap<u32, Vec<TextItem>> = HashMap::new();
    // A link comes as an item of its own too: its address, over all the lines it covers.
    for item in items.into_iter().filter(|i| !matches!(i.item_type, ItemType::Link(_))) {
        all.entry(item.page).or_default().push(item.clone());
        if item.rotation == 0.0 && !item.text.trim().is_empty() && !item.text.starts_with("[Image") {
            pages.entry(item.page).or_default().push(item);
        }
    }

    let document = lopdf::Document::load_mem(bytes).ok();
    let outline = document.as_ref().map(outline_of).unwrap_or_default();
    // Reads what the page draws, where a damaged file has the most to trip over. Its text stands
    // without the pictures.
    let drawn = document.as_ref().and_then(|document| {
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let ink = pdf_ink::read(document);
            let regions = pdf_captions::find(&sheets_of(&ink, &all));
            (ink, regions)
        }))
        .ok()
    });
    let (ink, regions) = drawn.unwrap_or_default();
    let sheets = sheets_of(&ink, &all);
    let blocks = drop_furniture(blocks);
    let placed = |blocks: Vec<Block>, regions: &[Region], sheets: &[Page]| {
        let (blocks, pictures) = place_regions(blocks, regions, sheets);
        let (blocks, pictures, doubtful) = place_tables(texts_again(blocks, regions, sheets), pictures, &pages, regions, &outline);
        let (blocks, pictures) = place_images(blocks, pictures, sheets, regions.len() >= 2);
        (blocks, pictures, doubtful)
    };
    let (blocks, pictures, doubtful_tables) = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| placed(blocks.clone(), &regions, &sheets))).unwrap_or_else(|_| placed(blocks, &[], &[]));
    let (title, blocks) = take_title(blocks, &pages, result.title.as_deref(), file_stem);
    let mut blocks = restore_headings(blocks, &outline);

    for block in &mut blocks {
        block.text = if block.text.starts_with("```") { TAG.replace_all(&block.text, "").into_owned() } else { without_tags(&block.text) };
    }
    let mut pictures = pictures;
    for picture in &mut pictures {
        picture.markdown = without_tags(&picture.markdown);
    }

    let mut note = format!("# {title}\n\n{source}\n");
    for block in &blocks {
        note.push('\n');
        note.push_str(block.text.trim_end());
        note.push('\n');
    }
    Ok(Conversion { markdown: note, title, pictures, unreadable_pages, doubtful_tables })
}

/// Each page with its text and what it draws.
fn sheets_of<'a>(ink: &'a HashMap<u32, PageInk>, items: &'a BTreeMap<u32, Vec<TextItem>>) -> Vec<Page<'a>> {
    let mut sheets: Vec<Page> = ink.iter().map(|(number, ink)| Page { number: *number, items: items.get(number).map_or(&[], Vec::as_slice), ink }).collect();
    sheets.sort_by_key(|s| s.number);
    sheets
}

/// Raised and lowered text as its Unicode characters (`10⁻⁴`, `hₜ`), or after a `^` or `_` when it
/// has none: the editor shows no such tags, and `10<sup>4</sup>` would read as 104. Any other `<` is
/// text, never a tag.
fn without_tags(text: &str) -> String {
    let small = |inner: &str, raised: bool| {
        let (from, to, mark) = if raised {
            ("0123456789+-−=()abcdefghijklmnoprstuvwxyzABDEGHIJKLMNOPRTUVW*′∗†‡", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁻⁼⁽⁾ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻᴬᴮᴰᴱᴳᴴᴵᴶᴷᴸᴹᴺᴼᴾᴿᵀᵁⱽᵂ∗′∗†‡", '^')
        } else {
            ("0123456789+-−=()aehijklmnoprstuvx", "₀₁₂₃₄₅₆₇₈₉₊₋₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ", '_')
        };
        let inner = inner.trim();
        let mapped: Option<String> = inner.chars().map(|c| if c == ',' || c == ' ' { Some(c) } else { from.chars().position(|f| f == c).and_then(|i| to.chars().nth(i)) }).collect();
        mapped.unwrap_or_else(|| format!("{mark}{inner}"))
    };
    // A decimal point set in another font reads as emphasis: `0*.*1`.
    let text = SPLIT_NUMBER.replace_all(text, "$1$2");
    let text = SMALL.replace_all(&text, |c: &regex::Captures| small(c.get(2).map_or("", |m| m.as_str()), &c[1] == "sup"));
    let text = TAG.replace_all(&text, "");
    OPENS_TAG.replace_all(&text, |c: &regex::Captures| if &c[0] == "<br" { "<br".to_string() } else { format!("\\{}", &c[0]) }).into_owned()
}

/// Letters and digits only, lowercase: how two renderings of the same text are compared.
fn letters(text: &str) -> String {
    TAG.replace_all(text, "").chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

fn split_blocks(markdown: &str) -> Vec<Block> {
    let mut blocks: Vec<Block> = Vec::new();
    let (mut page, mut fenced) = (1, false);
    let mut current: Vec<&str> = Vec::new();
    let mut flush = |current: &mut Vec<&str>, page: u32| {
        if !current.is_empty() {
            blocks.push(Block { page, text: current.join("\n") });
            current.clear();
        }
    };
    for line in markdown.lines() {
        if let Some(mark) = PAGE_MARK.captures(line.trim()) {
            flush(&mut current, page);
            fenced = false;
            page = mark[1].parse().unwrap_or(page);
            continue;
        }
        if line.trim_start().starts_with("```") {
            fenced = !fenced;
        }
        // A heading or a table is a block of its own, also without a blank line around it.
        let table = |l: &str| l.trim_start().starts_with('|');
        if !fenced {
            let last = current.last().copied().unwrap_or_default();
            if line.trim().is_empty() {
                flush(&mut current, page);
                continue;
            }
            if HEADING.is_match(line) || (!current.is_empty() && (HEADING.is_match(last) || table(line) != table(last))) {
                flush(&mut current, page);
            }
        }
        current.push(line);
    }
    flush(&mut current, page);
    blocks
}

/// Drops margin stamps and lines repeated page after page, and closes the gap they left in a paragraph.
fn drop_furniture(blocks: Vec<Block>) -> Vec<Block> {
    let key = |text: &str| -> Option<String> {
        let plain = HEADING.replace(text, "$2");
        (!text.starts_with('|') && !text.starts_with("```") && !text.contains('\n') && plain.chars().count() <= 120)
            .then(|| letters(&plain).chars().map(|c| if c.is_numeric() { '0' } else { c }).collect::<String>())
            .map(|k| ZEROS.replace_all(&k, "0").into_owned())
            .filter(|k| k.chars().filter(|c| c.is_alphabetic()).count() >= 4)
    };
    let mut seen: HashMap<String, HashSet<u32>> = HashMap::new();
    for block in &blocks {
        if let Some(k) = key(&block.text) {
            seen.entry(k).or_default().insert(block.page);
        }
    }
    let page_count = blocks.iter().map(|b| b.page).collect::<HashSet<_>>().len();
    let repeated = |text: &str| key(text).and_then(|k| seen.get(&k)).is_some_and(|p| p.len() >= 4 && p.len() * 4 >= page_count);

    let mut out: Vec<Block> = Vec::new();
    let mut gap = false;
    for block in blocks {
        let mut text = block.text;
        let mut stamped = false;
        if ARXIV.is_match(&text) && text.len() < 4000 {
            // Only as a stamp: on a line's start, not a citation inside a sentence.
            let bare = HEADING.replace(&text, "$2").into_owned();
            if let Some(m) = ARXIV.find(&bare).filter(|m| m.start() == 0) {
                text = bare[m.end()..].trim().to_string();
                stamped = true;
            }
        }
        if text.is_empty() || repeated(&text) {
            gap = true;
            continue;
        }
        let broken = gap || stamped || out.last().is_some_and(|last| last.page != block.page);
        gap = false;
        if broken && out.last().is_some_and(|last| continues(&last.text, &text)) {
            let last = out.last_mut().expect("checked");
            last.text.push(' ');
            last.text.push_str(&text);
            continue;
        }
        out.push(Block { page: block.page, text });
    }
    out
}

/// Whether `next` carries on the sentence `last` broke off in.
fn continues(last: &str, next: &str) -> bool {
    let prose = |t: &str| !t.starts_with(['|', '#', '-', '*', '>', '`', '!']) && !t.contains('\n');
    prose(last)
        && prose(next)
        && last.len() > 60
        && last.ends_with(|c: char| c.is_alphanumeric() || c == ',')
        && next.starts_with(|c: char| c.is_lowercase())
}

// --- Figures and tables with a caption ------------------------------------------------------------

/// The text inside an area: its letters in a row, and its words.
struct Held {
    letters: String,
    words: HashSet<String>,
}

fn held_in(items: &[TextItem], area: &Area) -> Held {
    let mut held = Held { letters: String::new(), words: HashSet::new() };
    for item in items.iter().filter(|i| !i.text.starts_with("[Image")) {
        let spot = pdf_captions::box_of(item);
        let (x, y) = ((spot.left + spot.right) / 2.0, (spot.bottom + spot.top) / 2.0);
        if x >= area.left && x <= area.right && y >= area.bottom && y <= area.top {
            held.letters.push_str(&letters(&item.text));
            held.words.extend(item.text.split_whitespace().map(letters).filter(|w| !w.is_empty()));
        }
    }
    held
}

/// The words that running text is full of.
const FILLERS: [&str; 24] = ["the", "of", "and", "to", "in", "is", "are", "for", "with", "that", "on", "by", "as", "be", "this", "we", "an", "from", "which", "or", "at", "it", "was", "under"];

/// The end of a paragraph next to a figure, not one of its labels.
fn is_sentence(text: &str) -> bool {
    let words: Vec<String> = text.split_whitespace().map(|w| w.to_lowercase()).collect();
    let small = words.iter().filter(|w| FILLERS.contains(&w.as_str())).count();
    !text.starts_with(['|', '(']) && text.trim_end().ends_with('.') && words.len() >= 10 && small * 100 >= words.len() * 18
}

/// How much of a block's text the area holds, from 0 to 1.
fn share_held(text: &str, held: &Held) -> f32 {
    let (mut all, mut inside) = (0, 0);
    for word in text.split(|c: char| c.is_whitespace() || c == '|').map(letters).filter(|w| !w.is_empty()) {
        let n = word.chars().count();
        all += n;
        inside += if held.words.contains(&word) || (n > 2 && held.letters.contains(&word)) { n } else { 0 };
    }
    if all == 0 { 0.0 } else { inside as f32 / all as f32 }
}

/// Puts the figures, and the tables that didn't come through whole, next to their captions, and
/// drops the text they leave behind: axis numbers, labels, cells in a row.
fn place_regions(mut blocks: Vec<Block>, regions: &[Region], sheets: &[Page]) -> (Vec<Block>, Vec<Picture>) {
    let mut pictures: Vec<Picture> = Vec::new();
    for region in regions {
        let Some(sheet) = sheets.iter().find(|s| s.number == region.page) else { continue };
        let held = held_in(sheet.items, &region.area);
        let lines = pdf_captions::lines(sheet);
        // A line of the page outside it says the same: a heading, not a label.
        let outside: HashSet<String> = lines.iter().filter(|(a, _)| a.meet(&region.area).is_none()).map(|(_, t)| letters(t)).collect();
        let part = |block: &Block| {
            block.page == region.page
                && !block.text.starts_with(TOKEN)
                && name_of(&block.text).is_none()
                && share_held(&block.text, &held) >= if block.text.starts_with('|') { 0.75 } else { 0.9 }
                && !outside.contains(&letters(&block.text))
                && !SECTION.is_match(&block.text)
                && !(region.name.0 && is_sentence(&block.text))
        };
        let parts: Vec<usize> = (0..blocks.len()).filter(|i| part(&blocks[*i])).collect();
        if !region.name.0 {
            let tables: Vec<&Block> = parts.iter().map(|i| &blocks[*i]).filter(|b| b.text.starts_with('|')).collect();
            let kept = tables.iter().map(|b| letters(&b.text).chars().count()).sum::<usize>();
            // All of it in one piece: `place_tables` looks closer.
            if tables.len() == 1 && kept * 100 >= held.letters.chars().count() * 90 && !looks_broken(&table_rows(&tables[0].text)) {
                continue;
            }
        }
        let text = if region.name.0 { String::new() } else { parts.iter().map(|i| blocks[*i].text.as_str()).collect::<Vec<_>>().join("\n\n") };
        // Without its text there is nothing to fall back on, but it is no figure.
        let text = if !region.name.0 && text.is_empty() { lines.iter().filter(|(a, _)| a.meet(&region.area).is_some()).map(|(_, t)| t.as_str()).collect::<Vec<_>>().join(" ") } else { text };
        let picture = Picture::new(pictures.len() + 1, region.page, &region.area, shortened(&region.caption), text);
        for i in parts {
            blocks[i].text.clear();
        }
        let at = place_by_caption(&mut blocks, region).unwrap_or_else(|| place_by_height(&blocks, region.page, &region.area, &lines));
        blocks.insert(at, Block { page: region.page, text: picture.token.clone() });
        blocks.retain(|b| !b.text.is_empty());
        pictures.push(picture);
    }
    (blocks, pictures)
}

/// Where a picture goes by its caption: before one that stands under it, else after it.
fn place_by_caption(blocks: &mut Vec<Block>, region: &Region) -> Option<usize> {
    let whole = letters(&region.caption);
    let same = |text: &str| name_of(text).is_some_and(|name| name == region.name) && { let own = letters(text); let n = own.len().min(whole.len()).min(24); own.get(..n).is_some() && own.get(..n) == whole.get(..n) };
    let mut at = blocks.iter().position(|b| b.page == region.page && same(&b.text));
    if at.is_none() {
        // On a line of its own inside a paragraph.
        let (i, line) = blocks.iter().enumerate().filter(|(_, b)| b.page == region.page && !b.text.starts_with(['|', '`'])).find_map(|(i, b)| Some((i, b.text.lines().position(same)?)))?;
        let rest = blocks[i].text.lines().skip(line).collect::<Vec<_>>().join("\n");
        blocks[i].text = blocks[i].text.lines().take(line).collect::<Vec<_>>().join("\n");
        blocks.insert(i + 1, Block { page: region.page, text: rest });
        at = Some(i + 1);
    }
    let mut at = at?;
    if !region.above {
        at += 1;
        // The title under a "TABLE I".
        while blocks.get(at).is_some_and(|b| b.page == region.page && { let t = letters(&b.text); t.len() > 3 && whole.contains(&t) }) {
            at += 1;
        }
    }
    Some(at)
}

/// Where a picture goes by its place on the page: after the block that ends closest above it.
fn place_by_height(blocks: &[Block], page: u32, area: &Area, lines: &[(Area, String)]) -> usize {
    let first = blocks.iter().position(|b| b.page >= page).unwrap_or(blocks.len());
    let own = blocks[first..].iter().take_while(|b| b.page == page).count();
    let mut above: Vec<&(Area, String)> = lines.iter().filter(|(a, t)| a.bottom >= area.top - 4.0 && a.left < area.right && a.right > area.left && letters(t).len() > 5).collect();
    above.sort_by(|a, b| a.0.bottom.total_cmp(&b.0.bottom));
    let last = |line: &str| { let line = letters(line); blocks[first..first + own].iter().rposition(|b| letters(&b.text).contains(&line)) };
    above.iter().take(6).find_map(|(_, text)| last(text)).map_or(first, |i| first + i + 1)
}

/// Paragraphs and author lines that were read as tables, for the wide spaces in their lines, as the
/// text they are.
fn texts_again(blocks: Vec<Block>, regions: &[Region], sheets: &[Page]) -> Vec<Block> {
    let mut lines: HashMap<u32, Vec<pdf_captions::TextLine>> = HashMap::new();
    let words = |text: &str| text.split(|c: char| c.is_whitespace() || c == '|').map(letters).filter(|w| !w.is_empty()).collect::<Vec<_>>();
    let mut out = Vec::new();
    for block in blocks {
        let sheet = sheets.iter().find(|s| s.number == block.page).filter(|_| block.text.starts_with('|'));
        let Some(sheet) = sheet.filter(|s| !regions.iter().any(|r| r.page == block.page && share_held(&block.text, &held_in(s.items, &r.area)) >= 0.75)) else {
            out.push(block);
            continue;
        };
        let lines = lines.entry(block.page).or_insert_with(|| pdf_captions::text_lines(sheet));
        let own = without_tags(&block.text);
        let all: HashSet<String> = words(&own).into_iter().collect();
        // An address or a copyright notice is no table either, and too short to tell by its lines.
        let notice = own.contains('@') || own.contains('©');
        let mine: Vec<&pdf_captions::TextLine> = lines
            .iter()
            .filter(|l| (l.prose || notice) && name_of(&l.text).is_none())
            .filter(|l| { let words = words(&l.text); !words.is_empty() && (l.prose || notice) && words.iter().filter(|w| all.contains(*w)).count() * 10 >= words.len() * 9 && (words.len() > 3 || notice) })
            .collect();
        let count = |texts: &mut dyn Iterator<Item = &str>| texts.map(|t| letters(t).chars().count()).sum::<usize>();
        let (whole, found) = (count(&mut std::iter::once(own.as_str())), count(&mut mine.iter().map(|l| l.text.as_str())));
        if found * 100 < whole * 80 || found * 100 > whole * 125 {
            out.push(block);
            continue;
        }
        let mut text = String::new();
        let mut last = None;
        for line in mine {
            let part = line.text.trim();
            if last == Some(line.bottom.round()) && !line.prose {
                text.push_str(" · ");
            } else if text.ends_with('-') && part.starts_with(char::is_lowercase) {
                text.pop();
            } else if !text.is_empty() {
                text.push(if notice && !line.prose { '\n' } else { ' ' });
            }
            text.push_str(part);
            last = Some(line.bottom.round());
        }
        out.push(Block { page: block.page, text });
    }
    out
}

/// Adds the larger images no caption named, where they stand on the page.
fn place_images(mut blocks: Vec<Block>, mut pictures: Vec<Picture>, sheets: &[Page], paper: bool) -> (Vec<Block>, Vec<Picture>) {
    let mut found: Vec<(u32, Area)> = Vec::new();
    // On the first page of a paper they are the publisher's: a logo, or a cover.
    for sheet in sheets.iter().filter(|s| !paper || s.number > 1) {
        // One image is often stored as many strips.
        let mut areas: Vec<Area> = Vec::new();
        for mark in sheet.ink.marks.iter().filter(|m| m.image) {
            let mut area = mark.area;
            while let Some(i) = areas.iter().position(|a| a.meet(&Area { left: area.left - 3.0, bottom: area.bottom - 3.0, right: area.right + 3.0, top: area.top + 3.0 }).is_some()) {
                area = area.union(&areas.swap_remove(i));
            }
            areas.push(area);
        }
        let large = |a: &Area, page: &PageInk| a.width() >= 100.0 && a.height() >= 60.0 && !(a.width() > page.width * 0.9 && a.height() > page.height * 0.85);
        found.extend(areas.into_iter().filter(|a| large(a, sheet.ink)).map(|a| (sheet.number, a)));
    }
    // A header or a watermark is on page after page, and what lies behind text is a background.
    let same = |a: &Area, b: &Area| (a.left - b.left).abs() < 4.0 && (a.top - b.top).abs() < 4.0 && (a.right - b.right).abs() < 4.0;
    let mut new: Vec<(u32, Area)> = found
        .iter()
        .filter(|(page, area)| {
            found.iter().filter(|(other, a)| other != page && same(a, area)).count() < 2
                && !pictures.iter().any(|p| p.page == *page && p.area().overlap(area) > 0.15)
                && sheets.iter().find(|s| s.number == *page).is_some_and(|s| held_in(s.items, area).letters.len() < 40)
        })
        .copied()
        .collect();
    // From the bottom up, so those after the same block end up in order.
    new.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.top.total_cmp(&b.1.top)));
    // Images level with each other were set side by side: on consecutive lines they are a grid.
    let mut rows: Vec<(u32, Vec<Area>)> = Vec::new();
    for (page, area) in new {
        let level = |a: &Area| (a.top - area.top).abs() < 6.0 && (a.bottom - area.bottom).abs() < 6.0;
        match rows.iter_mut().find(|(other, row)| *other == page && level(&row[0])) {
            Some((_, row)) => row.push(area),
            None => rows.push((page, vec![area])),
        }
    }
    for (page, mut row) in rows {
        let Some(sheet) = sheets.iter().find(|s| s.number == page) else { continue };
        row.sort_by(|a, b| a.left.total_cmp(&b.left));
        let at = place_by_height(&blocks, page, &row[0], &pdf_captions::lines(sheet));
        let mut tokens = Vec::new();
        for area in &row {
            let picture = Picture::new(pictures.len() + 1, page, area, format!("From page {page}"), String::new());
            tokens.push(picture.token.clone());
            pictures.push(picture);
        }
        blocks.insert(at, Block { page, text: tokens.join("\n") });
    }
    (blocks, pictures)
}

// --- Tables -------------------------------------------------------------------------------------

fn place_tables(blocks: Vec<Block>, mut areas: Vec<Picture>, pages: &HashMap<u32, Vec<TextItem>>, regions: &[Region], outline: &[OutlineEntry]) -> (Vec<Block>, Vec<Picture>, usize) {
    let captions: Vec<Option<Caption>> = (0..blocks.len()).map(|i| caption_near(&blocks, i)).collect();
    let (mut out, mut doubtful) = (Vec::new(), 0);
    for (block, caption) in blocks.into_iter().zip(captions) {
        if !block.text.starts_with('|') {
            // The exponents a table lost, on a line of their own: its picture has them in place.
            let drawn = areas.iter().any(|a| a.page == block.page && !a.markdown.is_empty());
            if !(drawn && LOOSE_POWERS.is_match(block.text.trim())) {
                out.push(block);
            }
            continue;
        }
        if !block.text.lines().any(|l| l.contains("--") && l.chars().all(|c| matches!(c, '|' | '-' | ':' | ' '))) {
            // Lines of a drawing made of characters, not a table.
            out.push(Block { page: block.page, text: format!("```\n{}\n```", block.text) });
            continue;
        }
        let rows = table_rows(&block.text);
        // Section titles that happen to line up read as a table: they are titles.
        let titles = rows.iter().filter(|row| { let row = letters(&row.concat()); outline.iter().any(|e| { let t = letters(&e.title); t.len() > 5 && row.ends_with(&t) }) }).count();
        if titles >= 2 && titles * 2 >= rows.len() {
            out.extend(rows.iter().map(|row| Block { page: block.page, text: row.join(" ").trim().to_string() }));
            continue;
        }
        // Its caption tells better where it is than its words.
        let region = pages.get(&block.page).and_then(|items| regions.iter().filter(|r| r.page == block.page).map(|r| (r, held_in(items, &r.area))).find(|(_, held)| share_held(&block.text, held) >= 0.75));
        let found = match &region {
            Some((region, held)) => Some(Found::at(region, &held.letters, &block.text)),
            None => pages.get(&block.page).and_then(|items| locate(items, &rows)),
        };
        if let Some(text) = found.as_ref().and_then(|f| f.prose.as_ref()) {
            let text = if text.is_empty() { rows.iter().map(|r| r.join(" ")).collect::<Vec<_>>().join(" ") } else { text.clone() };
            out.push(Block { page: block.page, text });
            continue;
        }
        let lost = found.as_ref().is_some_and(|f| f.lost);
        // A plot's or a diagram's labels.
        let figure = caption.as_ref().is_some_and(|c| c.figure);
        if !lost && !figure && !looks_broken(&rows) {
            out.push(block);
            continue;
        }
        let Some(mut found) = found.filter(|f| f.covered >= 0.7 && f.held as f32 <= 2.2 * f.table as f32) else {
            doubtful += 1;
            out.push(Block { page: block.page, text: format!("{}\n\n> Check this table against page {} of the PDF: some of it may be missing.", block.text, block.page) });
            continue;
        };
        if let Some(items) = pages.get(&block.page).filter(|_| region.is_none() && (figure || is_plot(&rows))) {
            whole_figure(&mut found, items);
        }
        // One table read as two: the picture made for the first shows both.
        let found = Area { left: found.left, bottom: found.bottom, right: found.right, top: found.top };
        if let Some(same) = areas.iter_mut().find(|a| a.page == block.page && a.area().overlap(&found) > 0.5) {
            // A picture made for a caption is of all of it already.
            if !regions.iter().any(|r| r.page == same.page && r.area == same.area()) {
                let whole = same.area().union(&found);
                (same.left, same.bottom, same.right, same.top) = (whole.left, whole.bottom, whole.right, whole.top);
                same.markdown = format!("{}\n\n{}", same.markdown, block.text);
            }
            continue;
        }
        let alt = region.as_ref().map(|(r, _)| shortened(&r.caption)).or(caption.map(|c| c.text)).unwrap_or_else(|| format!("From page {}", block.page));
        areas.push(Picture::new(areas.len() + 1, block.page, &found, alt, block.text));
        out.push(Block { page: block.page, text: areas[areas.len() - 1].token.clone() });
    }
    (out, areas, doubtful)
}

struct Caption {
    text: String,
    /// It names a figure, and no table's caption is near.
    figure: bool,
}

fn caption_near(blocks: &[Block], at: usize) -> Option<Caption> {
    let near = [at.checked_sub(1), Some(at + 1), at.checked_sub(2), Some(at + 2)];
    let named = |pattern: &Regex| near.into_iter().flatten().filter_map(|i| blocks.get(i)).find(|b| pattern.is_match(&b.text));
    let table = named(&CAPTION);
    let figure = table.is_none();
    let text = table.or_else(|| named(&FIGURE))?.text.as_str();
    Some(Caption { text: shortened(text), figure })
}

/// A caption as the words that stand for its picture.
fn shortened(text: &str) -> String {
    let plain: String = without_tags(text).chars().filter(|c| !matches!(c, '*' | '_' | '[' | ']' | '\\' | '\n' | '`')).collect();
    let mut short: String = plain.chars().take(100).collect();
    if short.len() < plain.len() {
        short.truncate(short.rfind(' ').unwrap_or(short.len()));
        short.push('…');
    }
    short.trim().to_string()
}

/// Whether the cells are an axis' numbers: mostly bare numbers, in steps, without a header of words.
fn is_plot(rows: &[Vec<String>]) -> bool {
    let words = |row: &Vec<String>| row.iter().filter(|c| c.chars().any(char::is_alphabetic)).count();
    let filled = |row: &Vec<String>| row.iter().filter(|c| !c.is_empty()).count();
    let (named, all): (usize, usize) = rows.iter().fold((0, 0), |(a, b), r| (a + words(r), b + filled(r)));
    all > 0 && named * 4 < all && rows.first().is_some_and(|r| words(r) * 2 < filled(r).max(1))
}

/// Grows an area around a figure's labels up to the running text or caption above it: what is
/// drawn there has no words to find it by.
fn whole_figure(found: &mut Found, items: &[TextItem]) {
    let across = |i: &&TextItem| i.x < found.right && i.x + i.width > found.left;
    let ceiling = lines_of(items.iter().filter(across).filter(|i| i.y > found.top - 2.0))
        .iter()
        .filter(|line| {
            let text = line.items.iter().map(|i| i.text.as_str()).collect::<Vec<_>>().join(" ");
            let words = text.split_whitespace().filter(|w| w.chars().filter(|c| c.is_alphabetic()).count() > 1).count();
            CAPTION.is_match(text.trim()) || FIGURE.is_match(text.trim())
                || (words >= 5 && segments_of(line, 11.0).iter().any(|s| s[s.len() - 1].x + s[s.len() - 1].width - s[0].x >= 150.0))
        })
        .map(|line| line.y)
        .fold(f32::MAX, f32::min);
    let page_top = items.iter().map(|i| i.y + i.height).fold(found.top, f32::max);
    found.top = found.top.max((ceiling - 6.0).min(page_top + 4.0)).min(found.top + 330.0);
    // The upright axis' name, which is turned on its side.
    let beside = items.iter().filter(|i| i.y < found.top && i.y + i.height > found.bottom && i.x + i.width <= found.left + 4.0).map(|i| i.x + i.width).fold(0.0, f32::max);
    found.left = (found.left - 22.0).max(beside + 2.0).min(found.left);
}

fn table_rows(markdown: &str) -> Vec<Vec<String>> {
    markdown
        .lines()
        .filter(|line| !line.chars().all(|c| matches!(c, '|' | '-' | ':' | ' ')))
        .map(|line| {
            let line = line.trim().trim_start_matches('|');
            let line = line.strip_suffix('|').unwrap_or(line);
            line.replace("\\|", "\u{1}").split('|').map(|cell| cell.replace('\u{1}', "|").trim().to_string()).collect()
        })
        .collect()
}

/// Signs in the table itself that its cells were cut wrongly.
fn looks_broken(rows: &[Vec<String>]) -> bool {
    let cells: Vec<&String> = rows.iter().flatten().collect();
    if cells.is_empty() {
        return false;
    }
    let count = |test: &dyn Fn(&str) -> bool| cells.iter().filter(|c| test(c)).count();
    let empty = count(&|c| c.is_empty());
    let unbalanced = count(&|c| c.matches('(').count() != c.matches(')').count());
    let crammed = count(&|c| c.chars().count() > 400);
    // Few columns are often mostly blank on purpose (labels, notes).
    empty * 20 >= cells.len() * 9 || unbalanced >= 2 || crammed > 0
}

struct Found {
    left: f32,
    bottom: f32,
    right: f32,
    top: f32,
    /// How much of the table's text the area holds.
    covered: f32,
    /// Letters and digits in the area, and in the table.
    held: usize,
    table: usize,
    /// The area holds text the table doesn't.
    lost: bool,
    /// Set when it is no table but running text: that text, in reading order (empty when the area
    /// doesn't hold all of it).
    prose: Option<String>,
}

impl Found {
    /// A table whose caption says where it is, and the letters there.
    fn at(region: &Region, held: &str, table: &str) -> Found {
        let table = letters(table);
        let (digits, other, _) = surplus(&[held], &[&table]);
        let count = table.chars().count();
        let Area { left, bottom, right, top } = region.area;
        Found { left, bottom, right, top, covered: 1.0, held: count, table: count, lost: digits > 0 || other as f32 > count as f32 * 0.04 + 2.0, prose: None }
    }
}

/// The digits and the other letters `there` has more of than `here`, and how many it has less of.
fn surplus(there: &[&str], here: &[&str]) -> (i64, i64, i64) {
    let mut difference: HashMap<char, i64> = HashMap::new();
    for (texts, by) in [(there, 1), (here, -1)] {
        for c in texts.iter().flat_map(|t| t.chars()) {
            *difference.entry(c).or_default() += by;
        }
    }
    let count = |digits: bool| difference.iter().filter(|(c, n)| c.is_numeric() == digits && **n > 0).map(|(_, n)| n).sum();
    (count(true), count(false), difference.values().filter(|n| **n < 0).map(|n| -n).sum())
}

struct Line<'a> {
    y: f32,
    items: Vec<&'a TextItem>,
}

fn lines_of<'a>(items: impl Iterator<Item = &'a TextItem>) -> Vec<Line<'a>> {
    let mut items: Vec<&TextItem> = items.collect();
    // Larger text first: a raised exponent joins the line it belongs to, not the other way round.
    items.sort_by(|a, b| b.height.total_cmp(&a.height).then(b.y.total_cmp(&a.y)));
    let mut lines: Vec<Line> = Vec::new();
    for item in items {
        let middle = item.y + item.height / 2.0;
        match lines.iter_mut().find(|l| { let h = l.items[0].height; middle > l.y - h * 0.15 && middle < l.y + h * 1.05 }) {
            Some(line) => line.items.push(item),
            None => lines.push(Line { y: item.y, items: vec![item] }),
        }
    }
    lines.sort_by(|a, b| b.y.total_cmp(&a.y));
    lines
}

/// Finds a table on its page by its own words: the run of lines, across the page or in one half of
/// it, that holds the most of the table's text and the least of anything else.
fn locate(items: &[TextItem], rows: &[Vec<String>]) -> Option<Found> {
    let cells: Vec<String> = rows.iter().flatten().map(|c| letters(c)).filter(|c| !c.is_empty()).collect();
    let table: usize = cells.iter().map(|c| c.chars().count()).sum();
    if table < 8 {
        return None;
    }
    let matches = |item: &TextItem| {
        let text = letters(&item.text);
        let n = text.chars().count();
        n > 0 && cells.iter().any(|c| if n < 3 { c == &text || c.starts_with(&text) || c.ends_with(&text) } else { c.contains(&text) })
    };
    let (min, max) = items.iter().fold((f32::MAX, f32::MIN), |(a, b), i| (a.min(i.x), b.max(i.x + i.width)));
    let middle = (min + max) / 2.0;
    let mut best: Option<(i64, Vec<Line>, usize, usize)> = None;
    for (from, to) in [(f32::MIN, f32::MAX), (f32::MIN, middle), (middle, f32::MAX)] {
        let lines = lines_of(items.iter().filter(|i| { let x = i.x + i.width / 2.0; x >= from && x < to }));
        let (mut sum, mut start) = (0i64, 0usize);
        let mut top: Option<(i64, usize, usize)> = None;
        for (i, line) in lines.iter().enumerate() {
            let value: i64 = line.items.iter().map(|item| { let n = letters(&item.text).chars().count() as i64; if matches(item) { n } else { -n } }).sum();
            if sum <= 0 {
                sum = 0;
                start = i;
            }
            sum += value;
            if top.is_none_or(|t| sum > t.0) {
                top = Some((sum, start, i));
            }
        }
        if let Some((score, a, b)) = top.filter(|t| t.0 > 0) {
            if best.as_ref().is_none_or(|x| score > x.0) {
                best = Some((score, lines, a, b));
            }
        }
    }
    let (_, lines, first, last) = best?;
    let (first, last) = narrow(&lines, first, last, &cells);
    let (from, to) = own_columns(&lines[first..=last], &matches);
    let lines: Vec<Line> = lines.into_iter().map(|l| Line { y: l.y, items: l.items.into_iter().filter(|i| i.x + i.width / 2.0 >= from && i.x + i.width / 2.0 <= to).collect() }).collect();
    let inside: Vec<&TextItem> = lines[first..=last].iter().flat_map(|l| l.items.iter().copied()).collect();

    let there: Vec<String> = inside.iter().map(|i| letters(&i.text)).collect();
    let held = there.iter().map(|t| t.chars().count()).sum::<usize>();
    let (digits, other, missing) = surplus(&there.iter().map(String::as_str).collect::<Vec<_>>(), &cells.iter().map(String::as_str).collect::<Vec<_>>());
    let covered = 1.0 - missing as f32 / table as f32;
    let lost = digits > 0 || other as f32 > held as f32 * 0.04 + 2.0;

    let prose = prose_of(&lines[first..=last], &matches).map(|text| if covered >= 0.9 { text } else { String::new() });
    let span = |items: &[&TextItem]| items.iter().fold((f32::MAX, f32::MIN), |(a, b), i| (a.min(i.x), b.max(i.x + i.width)));
    let (mut left, mut right) = span(&inside);
    // Rows the table lost, its header above all: short, spread-out lines close to it.
    let height = inside[0].height;
    let pitch = if last > first { (lines[first].y - lines[last].y) / (last - first) as f32 } else { height * 1.4 };
    let reach = (pitch * 1.6).max(height * 1.7);
    let (mut first, mut last) = (first, last);
    for down in [false, true] {
        let mut edge = if down { lines[last].y } else { lines[first].y };
        let mut i = if down { last } else { first };
        loop {
            let next = if down { Some(i + 1) } else { i.checked_sub(1) };
            let Some(line) = next.and_then(|n| lines.get(n)) else { break };
            i = next.expect("checked");
            // Only the neighbouring column's text on this line.
            if line.items.is_empty() {
                continue;
            }
            let (a, b) = span(&line.items);
            let text: String = line.items.iter().map(|t| t.text.as_str()).collect::<Vec<_>>().join(" ");
            let segments = segments_of(line, 12.0);
            let wide = segments.iter().filter(|s| span(s).1 - span(s).0 >= 130.0).count();
            let label = b - a < (right - left) * 0.35 && a > left + 20.0;
            let row = if segments.len() < 2 { label } else { wide * 2 < segments.len() };
            if (line.y - edge).abs() > reach || !row || CAPTION.is_match(text.trim()) || FIGURE.is_match(text.trim()) || a < left - 20.0 || b > right + 20.0 {
                break;
            }
            left = left.min(a);
            right = right.max(b);
            edge = line.y;
            if down { last = i } else { first = i }
        }
    }
    let shown = || lines[first..=last].iter().flat_map(|l| l.items.iter());
    let top = shown().map(|i| i.y + i.height).fold(f32::MIN, f32::max);
    let bottom = shown().map(|i| i.y - i.height * 0.25).fold(f32::MAX, f32::min);
    // Room for the rules drawn around it.
    Some(Found { left: (left - 6.0).max(0.0), right: right + 6.0, bottom: (bottom - 4.0).max(0.0), top: top + 4.0, covered, held, table, lost, prose })
}

/// The stretch across the page that is the table's: what stands beside it, past an empty strip
/// from top to bottom, is left out when it is mostly not the table's text.
fn own_columns(lines: &[Line], matches: &dyn Fn(&TextItem) -> bool) -> (f32, f32) {
    let mut items: Vec<&TextItem> = lines.iter().flat_map(|l| l.items.iter().copied()).collect();
    items.sort_by(|a, b| a.x.total_cmp(&b.x));
    // (left, right, the table's letters less the others)
    let mut strips: Vec<(f32, f32, i64)> = Vec::new();
    for item in items {
        let n = letters(&item.text).chars().count() as i64;
        let n = if matches(item) { n } else { -n };
        match strips.last_mut() {
            Some(strip) if item.x < strip.1 + 8.0 => {
                strip.1 = strip.1.max(item.x + item.width);
                strip.2 += n;
            }
            _ => strips.push((item.x, item.x + item.width, n)),
        }
    }
    while strips.len() > 1 && strips[strips.len() - 1].2 < -12 {
        strips.pop();
    }
    while strips.len() > 1 && strips[0].2 < -12 {
        strips.remove(0);
    }
    (strips[0].0 - 1.0, strips[strips.len() - 1].1 + 1.0)
}

/// Cuts a run of lines at captions and wide gaps, and keeps the smallest stretch that still holds
/// the table: two tables on a page often share enough words to be found as one.
fn narrow(lines: &[Line], first: usize, last: usize, cells: &[String]) -> (usize, usize) {
    let mut gaps: Vec<f32> = (first..last).map(|i| lines[i].y - lines[i + 1].y).collect();
    if gaps.len() < 2 {
        return (first, last);
    }
    gaps.sort_by(f32::total_cmp);
    let wide = (gaps[gaps.len() / 2] * 2.4).max(20.0);
    let mut starts = vec![first];
    for i in first + 1..=last {
        let text = lines[i].items.iter().map(|t| t.text.as_str()).collect::<Vec<_>>().join(" ");
        let caption = CAPTION.is_match(text.trim()) || FIGURE.is_match(text.trim());
        if caption || lines[i - 1].y - lines[i].y > wide {
            starts.push(i);
        }
    }
    let mut wanted: HashMap<char, i64> = HashMap::new();
    for c in cells.iter().flat_map(|c| c.chars()) {
        *wanted.entry(c).or_default() += 1;
    }
    let held = |a: usize, b: usize| -> i64 {
        let mut left = wanted.clone();
        let text: String = lines[a..=b].iter().flat_map(|l| l.items.iter()).map(|i| letters(&i.text)).collect();
        text.chars().filter(|c| left.get_mut(c).is_some_and(|n| { *n -= 1; *n >= 0 })).count() as i64
    };
    let whole = held(first, last);
    let ends = |k: usize| starts.get(k + 1).map_or(last, |next| next - 1);
    let mut best = (first, last);
    for a in 0..starts.len() {
        for b in a..starts.len() {
            let (from, to) = (starts[a], ends(b));
            if to - from < best.1 - best.0 && held(from, to) * 100 >= whole * 97 {
                best = (from, to);
            }
        }
    }
    best
}

/// A line's items from left to right, split where the space between them is at least `gap`.
fn segments_of<'a>(line: &Line<'a>, gap: f32) -> Vec<Vec<&'a TextItem>> {
    let mut items = line.items.clone();
    items.sort_by(|a, b| a.x.total_cmp(&b.x));
    let mut out: Vec<Vec<&TextItem>> = Vec::new();
    for item in items {
        match out.last_mut() {
            Some(run) if run.last().is_some_and(|last| item.x - (last.x + last.width) < gap) => run.push(item),
            _ => out.push(vec![item]),
        }
    }
    out
}

/// The lines as running text, when that is what they are: full lines of ordinary words, in one
/// column or two. Read down each column, since a table read out of them went across.
fn prose_of(lines: &[Line], matches: &dyn Fn(&TextItem) -> bool) -> Option<String> {
    let mut columns: Vec<(f32, Vec<String>)> = Vec::new();
    let (mut full, mut narrow, mut count) = (0, 0, 0);
    for line in lines {
        let size = |i: &TextItem| letters(&i.text).chars().count();
        let ours: usize = line.items.iter().filter(|i| matches(i)).map(|i| size(i)).sum();
        if ours * 2 < line.items.iter().map(|i| size(i)).sum() {
            continue;
        }
        for run in segments_of(line, 11.0) {
            let (left, end) = (run[0].x, run[run.len() - 1].x + run[run.len() - 1].width);
            count += 1;
            full += usize::from(end - left >= 130.0);
            narrow += usize::from(end - left >= 90.0);
            let mut text = String::new();
            for (i, item) in run.iter().enumerate() {
                if i > 0 && item.x - (run[i - 1].x + run[i - 1].width) > item.height * 0.12 && !text.ends_with(' ') {
                    text.push(' ');
                }
                text.push_str(&item.text);
            }
            match columns.iter_mut().find(|c| (c.0 - left).abs() < 60.0) {
                Some(column) => column.1.push(text),
                None => columns.push((left, vec![text])),
            }
        }
    }
    let words: Vec<String> = columns.iter().flat_map(|c| &c.1).flat_map(|t| t.split_whitespace()).map(|w| w.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase()).filter(|w| w.chars().any(char::is_alphabetic)).collect();
    let small = words.iter().filter(|w| FILLERS.contains(&w.as_str())).count();
    let filled = if columns.len() == 1 { full * 2 >= count || (narrow * 3 >= count * 2 && small * 100 >= words.len() * 15) } else { full * 10 >= count * 6 };
    if words.len() < 8 || small * 100 < words.len() * 12 || !filled || columns.len() > 2 {
        return None;
    }
    columns.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut out = String::new();
    for line in columns.iter().flat_map(|c| &c.1).map(|l| l.trim()) {
        if out.ends_with('-') && line.starts_with(|c: char| c.is_lowercase()) {
            out.pop();
        } else if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(line);
    }
    Some(out)
}

// --- Headings -----------------------------------------------------------------------------------

/// The PDF's outline (bookmarks), read here since `lopdf`'s own reader leaves out nested entries
/// of some publishers' files.
fn outline_of(document: &lopdf::Document) -> Vec<OutlineEntry> {
    let numbers: HashMap<lopdf::ObjectId, u32> = document.get_pages().into_iter().map(|(n, id)| (id, n)).collect();
    let named = named_places(document);
    let mut entries = Vec::new();
    let first = document.catalog().ok().and_then(|c| follow(document, c, b"Outlines")).and_then(|o| o.get(b"First").ok()?.as_reference().ok());
    let mut seen = HashSet::new();
    let mut open: Vec<(lopdf::ObjectId, usize)> = first.map(|id| (id, 1)).into_iter().collect();
    while let Some((id, level)) = open.pop() {
        if !seen.insert(id) || seen.len() > 5000 {
            continue;
        }
        let Ok(item) = document.get_dictionary(id) else { continue };
        let child = |key: &[u8]| item.get(key).ok().and_then(|o| o.as_reference().ok());
        // Its children come before what follows it.
        if let Some(next) = child(b"Next") {
            open.push((next, level));
        }
        if let Some(first) = child(b"First") {
            open.push((first, level + 1));
        }
        let title = item.get(b"Title").ok().and_then(|t| document.dereference(t).ok()).and_then(|(_, t)| lopdf::decode_text_string(t).ok()).unwrap_or_default();
        let place = item.get(b"Dest").ok().cloned().or_else(|| follow(document, item, b"A").and_then(|a| a.get(b"D").ok().cloned()));
        let page = place
            .and_then(|d| {
                let d = document.dereference(&d).ok()?.1.clone();
                match d.as_str().or_else(|_| d.as_name()) {
                    Ok(name) => named.get(name).cloned(),
                    Err(_) => Some(d),
                }
            })
            .and_then(|d| d.as_array().ok().and_then(|a| a.first()?.as_reference().ok()))
            .and_then(|id| numbers.get(&id).copied())
            .unwrap_or(0);
        let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
        if !title.is_empty() {
            entries.push(OutlineEntry { level, title, page });
        }
    }
    entries
}

/// The places in the PDF that links and bookmarks go to by name.
fn named_places(document: &lopdf::Document) -> HashMap<Vec<u8>, lopdf::Object> {
    let mut places = HashMap::new();
    let Ok(catalog) = document.catalog() else { return places };
    // Either the place itself, or a dictionary holding it.
    let place = |o: &lopdf::Object| {
        let o = document.dereference(o).ok()?.1;
        Some(o.as_dict().ok().and_then(|d| d.get(b"D").ok()).and_then(|d| document.dereference(d).ok()).map_or(o, |(_, d)| d).clone())
    };
    if let Some(old) = follow(document, catalog, b"Dests") {
        places.extend(old.iter().filter_map(|(name, o)| Some((name.clone(), place(o)?))));
    }
    let mut open: Vec<&lopdf::Dictionary> = follow(document, catalog, b"Names").and_then(|n| follow(document, n, b"Dests")).into_iter().collect();
    let mut visited = 0;
    while let Some(node) = open.pop() {
        visited += 1;
        if visited > 20_000 {
            break;
        }
        let list = |key: &[u8]| node.get(key).ok().and_then(|o| document.dereference(o).ok()).and_then(|(_, o)| o.as_array().ok());
        for pair in list(b"Names").map(|n| n.chunks_exact(2)).into_iter().flatten() {
            if let (Ok(name), Some(to)) = (pair[0].as_str(), place(&pair[1])) {
                places.insert(name.to_vec(), to);
            }
        }
        open.extend(list(b"Kids").into_iter().flatten().filter_map(|k| document.dereference(k).ok()?.1.as_dict().ok()));
    }
    places
}

fn follow<'a>(document: &'a lopdf::Document, from: &'a lopdf::Dictionary, key: &[u8]) -> Option<&'a lopdf::Dictionary> {
    document.dereference(from.get(key).ok()?).ok()?.1.as_dict().ok()
}

fn without_number(title: &str) -> &str {
    NUMBER_PREFIX.find(title).map(|m| &title[m.end()..]).filter(|rest| rest.chars().any(char::is_alphabetic)).unwrap_or(title)
}

/// Where `title` (compared by its letters) ends in `text`, when `text` starts with it, a section
/// number before it allowed.
fn starts_with_title(text: &str, title: &str) -> Option<usize> {
    let wanted: Vec<char> = letters(without_number(title)).chars().collect();
    if wanted.len() < 3 {
        return None;
    }
    let try_from = |start: usize| {
        let (mut at, mut tag) = (0, false);
        for (i, c) in text[start..].char_indices() {
            match c {
                '<' => tag = true,
                '>' if tag => tag = false,
                _ if tag => {}
                c if c.is_alphanumeric() => {
                    for lower in c.to_lowercase() {
                        if wanted.get(at) != Some(&lower) {
                            return None;
                        }
                        at += 1;
                    }
                    if at == wanted.len() {
                        let end = start + i + c.len_utf8();
                        // Not the first half of a longer word.
                        return (!text[end..].starts_with(|c: char| c.is_alphanumeric())).then_some(end);
                    }
                }
                _ => {}
            }
        }
        None
    };
    // Emphasis can fall anywhere in a number (`*3*.*1*. *Title*`), so it is looked for without.
    let bare: String = text.chars().take(200).filter(|c| *c != '*').collect();
    let place = |bytes: usize| {
        let mut seen = 0;
        text.char_indices().find(|(_, c)| { if *c != '*' { seen += c.len_utf8(); } seen > bytes }).map(|(i, _)| i)
    };
    try_from(0).or_else(|| NUMBER_PREFIX.find(&bare).and_then(|m| place(m.end())).and_then(try_from))
}

fn restore_headings(blocks: Vec<Block>, outline: &[OutlineEntry]) -> Vec<Block> {
    let plain = |text: &str| text.replace('*', "").trim_matches(['*', '_', ' ']).to_string();
    let heading = |level: usize, text: &str| format!("{} {}", "#".repeat((level + 1).clamp(2, 4)), plain(text));
    let mut out = blocks;
    let (mut from, mut matched) = (0, 0);
    let mut ours: HashSet<String> = HashSet::new();
    for entry in outline {
        let hit = out.iter().enumerate().skip(from).filter(|(_, b)| entry.page == 0 || b.page.abs_diff(entry.page) <= 1).find_map(|(i, b)| {
            if b.text.starts_with(['|', '`', '>']) {
                return None;
            }
            if let Some(c) = HEADING.captures(&b.text) {
                let end = starts_with_title(&c[2], &entry.title)?;
                return Some((i, String::new(), c[2][..end].to_string(), c[2][end..].to_string()));
            }
            // On a line of its own, or opening one.
            let mut at = 0;
            for line in b.text.split_inclusive('\n') {
                if let Some(end) = starts_with_title(line, &entry.title) {
                    let rest = &b.text[at + end..];
                    let next = rest.trim_start_matches(['*', '_', '.', ':', ' ']);
                    // A sentence that merely opens with the same words goes on in lowercase.
                    let sentence = next.starts_with(|c: char| c.is_lowercase() || matches!(c, ',' | '(' | '['));
                    let numbered = NUMBER_PREFIX.is_match(&line.replace('*', ""));
                    if (!sentence || numbered) && (at == 0 || numbered || rest.trim_start_matches(['*', '_']).starts_with('\n')) {
                        return Some((i, b.text[..at].trim().to_string(), line[..end].to_string(), rest.to_string()));
                    }
                }
                at += line.len();
            }
            None
        });
        let Some((mut i, before, title, rest)) = hit else { continue };
        matched += 1;
        let page = out[i].page;
        if !before.is_empty() {
            out.insert(i, Block { page, text: before });
            i += 1;
        }
        let text = heading(entry.level, &title);
        ours.insert(text.clone());
        out[i] = Block { page, text };
        // The markers that closed the title's emphasis, and the title once more when it was drawn twice.
        let mut rest = rest.trim_start_matches(['*', '_', '.', ':', ' ', '\n']).to_string();
        if let Some(end) = starts_with_title(&rest, &entry.title).filter(|_| NUMBER_PREFIX.is_match(&rest)) {
            rest = rest[end..].trim_start_matches(['*', '_', '.', ':', ' ']).to_string();
        }
        if !rest.is_empty() {
            out.insert(i + 1, Block { page, text: rest });
        }
        from = i + 1;
    }
    // With a good outline, what it doesn't name is no heading: figure labels, stray large text.
    let trusted = matched >= 4 && matched * 10 >= outline.len() * 6;
    for block in &mut out {
        if ours.contains(&block.text) {
            continue;
        }
        let Some((level, text)) = HEADING.captures(&block.text).map(|c| (c[1].len(), c[2].to_string())) else { continue };
        let sentence = text.starts_with(|c: char| c.is_lowercase()) || text.ends_with([',', ';']) || (text.ends_with('.') && text.chars().count() > 60) || text.chars().count() > 200;
        let wordless = text.chars().filter(|c| c.is_alphabetic()).count() * 2 < text.chars().filter(|c| !c.is_whitespace()).count();
        if sentence || wordless || (trusted && !FRONT_OR_BACK.is_match(&text)) {
            block.text = text;
        } else if let Some(number) = NUMBERED.captures(&text) {
            block.text = heading(number[1].split('.').count(), &text);
        } else {
            block.text = format!("{} {}", "#".repeat(level.min(4)), plain(&text));
        }
    }
    out
}

/// The note's H1: the PDF's own title when it is a real one, else its first large heading, else its file name.
fn take_title(mut blocks: Vec<Block>, pages: &HashMap<u32, Vec<TextItem>>, metadata: Option<&str>, file_stem: &str) -> (String, Vec<Block>) {
    let tidy = |t: &str| without_tags(t).split_whitespace().collect::<Vec<_>>().join(" ").trim_matches(['*', '#', ' ', '∗', '†']).to_string();
    let real = |t: &str| {
        let l = t.to_lowercase();
        t.split_whitespace().count() >= if t.is_ascii() { 3 } else { 2 } && t.chars().count() >= 8 && !t.ends_with(':') && !NO_TITLE.is_match(&l) && !l.starts_with("microsoft word") && !l.starts_with("untitled") && ![".doc", ".docx", ".tex", ".dvi", ".pdf", ".indd"].iter().any(|e| l.ends_with(e))
    };
    let first_page = blocks.first().map_or(1, |b| b.page);
    let largest = blocks.iter().take_while(|b| b.page == first_page)
        .filter_map(|b| HEADING.captures(&b.text).map(|c| (c[1].len(), tidy(&c[2]))))
        .filter(|(_, t)| real(t) && !FRONT_OR_BACK.is_match(t) && !NUMBERED.is_match(t))
        .fold(None::<(usize, String)>, |best, (level, t)| if best.as_ref().is_none_or(|b| level < b.0) { Some((level, t)) } else { best })
        .map(|(_, t)| t);
    // A journal's or a template's name in the metadata isn't on the first pages, or not as the title.
    let opening = letters(&blocks.iter().take_while(|b| b.page <= first_page + 1).map(|b| b.text.as_str()).collect::<String>());
    let metadata = metadata.map(tidy).filter(|t| real(t));
    let named = metadata.clone().filter(|t| opening.contains(&letters(t)));
    let printed = pages.get(&first_page).and_then(|items| largest_text(items)).map(|t| tidy(&t)).filter(|t| real(t) && opening.contains(&letters(t)));
    let title = named.or(printed).or(largest).or(metadata).unwrap_or_else(|| file_stem.to_string());
    let same = letters(&title);
    if let Some(i) = blocks.iter().take(12).position(|b| HEADING.captures(&b.text).is_some_and(|c| letters(&c[2]) == same)) {
        blocks.remove(i);
    }
    for block in &mut blocks {
        // One H1: the title.
        if block.text.starts_with("# ") {
            block.text.insert(0, '#');
        }
    }
    (title, blocks)
}

/// The words set in the largest type on a page, over as many lines as they take.
fn largest_text(items: &[TextItem]) -> Option<String> {
    // Without the large first letter some papers open with.
    let mut heights: Vec<f32> = items.iter().map(|i| i.height).collect();
    heights.sort_by(f32::total_cmp);
    let usual = heights.get(heights.len() / 2).copied()?;
    let lines = lines_of(items.iter().filter(|i| i.height < usual * 2.0 || letters(&i.text).chars().count() > 1));
    let length = |i: &TextItem| i.text.trim().chars().count();
    let size = |l: &Line| l.items.iter().max_by_key(|i| length(i)).map_or(0.0, |i| i.height);
    let text = |l: &Line| segments_of(l, f32::MAX)[0].iter().map(|i| i.text.trim()).collect::<Vec<_>>().join(" ");
    let mut sizes: Vec<f32> = lines.iter().map(size).collect();
    sizes.sort_by(|a, b| b.total_cmp(a));
    let body = sizes.get(sizes.len() / 2).copied()?;
    sizes.dedup_by(|a, b| (*a - *b).abs() < 0.6);
    for wanted in sizes.into_iter().take(4).filter(|s| *s > body * 1.15) {
        let first = lines.iter().position(|l| (size(l) - wanted).abs() < 0.6)?;
        let run: Vec<String> = lines[first..].iter().take_while(|l| (size(l) - wanted).abs() < 0.6).take(5).map(text).collect();
        let title = run.join(" ");
        if title.split_whitespace().count() >= 3 && letters(&title).len() >= 12 && !NO_TITLE.is_match(&title.to_lowercase()) {
            return Some(title);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::content::{Content, Operation};
    use lopdf::{dictionary, Document, Object, Stream};

    fn block(page: u32, text: &str) -> Block {
        Block { page, text: text.into() }
    }

    fn entry(level: usize, title: &str, page: u32) -> OutlineEntry {
        OutlineEntry { level, title: title.into(), page }
    }

    fn texts(blocks: &[Block]) -> Vec<&str> {
        blocks.iter().map(|b| b.text.as_str()).collect()
    }

    /// A PDF with these words, each `(size, x, y, text)`, one list per page.
    fn pdf(pages: &[Vec<(i64, i64, i64, &str)>]) -> Vec<u8> {
        pdf_with(pages, "")
    }

    /// The same, with something drawn on each page.
    fn pdf_with(pages: &[Vec<(i64, i64, i64, &str)>], drawing: &str) -> Vec<u8> {
        let mut doc = Document::with_version("1.5");
        let tree = doc.new_object_id();
        let font = doc.add_object(dictionary! { "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica" });
        let resources = doc.add_object(dictionary! { "Font" => dictionary! { "F1" => font } });
        let kids: Vec<Object> = pages
            .iter()
            .map(|words| {
                let mut operations = Vec::new();
                for (size, x, y, text) in words {
                    operations.extend([
                        Operation::new("BT", vec![]),
                        Operation::new("Tf", vec!["F1".into(), (*size).into()]),
                        Operation::new("Td", vec![(*x).into(), (*y).into()]),
                        Operation::new("Tj", vec![Object::string_literal(*text)]),
                        Operation::new("ET", vec![]),
                    ]);
                }
                let mut content = Content { operations }.encode().unwrap();
                content.extend(format!("\n{drawing}\n").bytes());
                let content = doc.add_object(Stream::new(dictionary! {}, content));
                doc.add_object(dictionary! { "Type" => "Page", "Parent" => tree, "Contents" => content }).into()
            })
            .collect();
        doc.objects.insert(tree, Object::Dictionary(dictionary! {
            "Type" => "Pages", "Count" => kids.len() as i64, "Kids" => kids, "Resources" => resources,
            "MediaBox" => vec![0.into(), 0.into(), 612.into(), 792.into()],
        }));
        let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => tree });
        doc.trailer.set("Root", catalog);
        let mut bytes = Vec::new();
        doc.save_to(&mut bytes).unwrap();
        bytes
    }

    /// The words of a page as the converter reads them.
    fn items(words: &[(i64, i64, i64, &str)]) -> Vec<TextItem> {
        pdf_inspector::extract_text_with_positions_mem_in_frame(&pdf(&[words.to_vec()]), None, PositionFrame::Display).unwrap()
    }

    const PROSE: [&str; 4] = [
        "The quick brown fox jumps over the lazy dog and runs into the forest near the river",
        "where it finds a small house with an open door and a warm fire that is burning in the",
        "middle of the room and it sits down by the fire to rest for the night before it goes",
        "on with the journey to the far side of the hills where the other foxes are waiting.",
    ];

    #[test]
    fn a_pdf_becomes_a_note_with_its_title_and_where_it_came_from() {
        let mut words = vec![(24, 72, 700, "Foxes in the Forest")];
        words.extend(PROSE.iter().enumerate().map(|(i, line)| (11, 72, 650 - 14 * i as i64, *line)));
        let note = convert(&pdf(&[words]), "paper", "From [paper.pdf](paper.pdf)").unwrap();
        assert_eq!(note.title, "Foxes in the Forest");
        assert!(note.markdown.starts_with("# Foxes in the Forest\n\nFrom [paper.pdf](paper.pdf)\n\n"), "{}", note.markdown);
        assert!(note.markdown.contains("The quick brown fox"));
        assert_eq!(note.markdown.matches("Foxes in the Forest").count(), 1);
        assert!(note.pictures.is_empty() && note.unreadable_pages.is_empty());
    }

    #[test]
    fn pages_without_text_are_a_scan() {
        assert_eq!(convert(&pdf(&[vec![], vec![]]), "scan", "").unwrap_err(), ConvertError::Scanned);
        assert!(matches!(convert(b"nothing like a PDF", "bad", "").unwrap_err(), ConvertError::Failed(_)));
    }

    #[test]
    fn stamps_and_running_footers_go_and_the_sentence_they_broke_is_joined() {
        let lines = ["the fox went", "over hills", "through rain", "past houses", "to its den"].map(|part| format!("{part} in a sentence that goes on for long enough to be running text and breaks off"));
        let mut blocks = vec![block(1, "## arXiv:1706.03762v7 [cs.CL] 2 Aug 2023")];
        for page in 1..=5 {
            blocks.push(block(page, &lines[page as usize - 1]));
            blocks.push(block(page, &format!("Journal of Foxes, page {page}")));
        }
        let out = drop_furniture(blocks);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].text, lines.join(" "));
        // A citation in a sentence is no stamp.
        let cited = vec![block(1, "As shown before (arXiv:1706.03762v7 [cs.CL] 2 Aug 2023).")];
        assert_eq!(drop_furniture(cited.clone()), cited);
    }

    #[test]
    fn headings_come_from_the_outline() {
        let outline = [entry(1, "Introduction", 1), entry(1, "Method", 2), entry(2, "Data", 2), entry(1, "Results", 3)];
        let blocks = vec![
            block(1, "1 Introduction"),
            block(1, "Introduction to this topic is given elsewhere."),
            block(2, "*2*.*1*. *Method* We measured it."),
            block(2, "Some text.\n2.1. Data\nCollected in May."),
            block(2, "### 90 80 70"),
            block(3, "### Results"),
            block(3, "### Node ID of attacker"),
        ];
        assert_eq!(texts(&restore_headings(blocks, &outline)), [
            "## 1 Introduction",
            "Introduction to this topic is given elsewhere.",
            "## 2.1. Method",
            "We measured it.",
            "Some text.",
            "### 2.1. Data",
            "Collected in May.",
            "90 80 70",
            "## Results",
            "Node ID of attacker",
        ]);
    }

    #[test]
    fn without_an_outline_a_section_number_gives_the_level() {
        let blocks = vec![block(2, "## 3.1 Setup"), block(2, "###### Notes"), block(2, "## and so on")];
        assert_eq!(texts(&restore_headings(blocks, &[])), ["### 3.1 Setup", "#### Notes", "and so on"]);
    }

    #[test]
    fn raised_and_lowered_text_needs_no_tags() {
        assert_eq!(without_tags("3 · 10<sup>−4</sup> and *h<sub>t−1</sub>*"), "3 · 10⁻⁴ and *hₜ₋₁*");
        assert_eq!(without_tags("d<sub>model</sub>, x<sup>Q</sup>"), "d_model, x^Q");
        assert_eq!(without_tags("a rate of *P* = 0*.*1"), "a rate of *P* = 0.1");
        assert_eq!(without_tags("the <EOS> token, 1 < 2, a<br>b"), "the \\<EOS> token, 1 < 2, a<br>b");
    }

    #[test]
    fn a_table_that_kept_its_text_stays_and_one_that_lost_some_is_drawn() {
        let row = |y: i64, cells: [&'static str; 3]| cells.into_iter().enumerate().map(move |(i, c)| (10, 100 + 120 * i as i64, y, c)).collect::<Vec<_>>();
        let words: Vec<_> = [row(600, ["Model", "Score", "Cost"]), row(586, ["Small", "24.6", "2.3"]), row(572, ["Large", "26.4", "7.7"])].concat();
        let bytes = pdf(&[words]);
        let items = pdf_inspector::extract_text_with_positions_mem_in_frame(&bytes, None, PositionFrame::Display).unwrap();
        let pages = HashMap::from([(1, items)]);
        let whole = "|Model|Score|Cost|\n|---|---|---|\n|Small|24.6|2.3|\n|Large|26.4|7.7|";
        let (out, areas, doubtful) = place_tables(vec![block(1, whole)], vec![], &pages, &[], &[]);
        assert_eq!((texts(&out), areas.len(), doubtful), (vec![whole], 0, 0));

        let lossy = "|Model|Score|Cost|\n|---|---|---|\n|Small|24.6||\n|Large|26.4||";
        let blocks = vec![block(1, "Table 1: *Scores* of both."), block(1, lossy), block(1, "<sup>20</sup> <sup>19</sup>")];
        let (out, areas, _) = place_tables(blocks, vec![], &pages, &[], &[]);
        assert_eq!(texts(&out), ["Table 1: *Scores* of both.", "glade-pdf-picture-1"]);
        let area = &areas[0];
        assert_eq!((area.page, area.alt.as_str(), area.markdown.as_str()), (1, "Table 1: Scores of both.", lossy));
        // All of it, header and last row, with little around.
        assert!(area.left < 100.0 && area.left > 85.0 && area.right > 350.0 && area.right < 400.0, "{area:?}");
        assert!(area.top > 607.0 && area.top < 625.0 && area.bottom < 572.0 && area.bottom > 555.0, "{area:?}");
    }

    #[test]
    fn a_table_not_found_on_its_page_says_to_check_it() {
        let broken = "|A (x|B y)|\n|---|---|\n|one||\n|two||";
        let (out, areas, doubtful) = place_tables(vec![block(4, broken)], vec![], &HashMap::new(), &[], &[]);
        assert_eq!((areas.len(), doubtful), (0, 1));
        assert!(out[0].text.starts_with(broken) && out[0].text.ends_with("> Check this table against page 4 of the PDF: some of it may be missing."));
    }

    fn prose(from: i64) -> impl Iterator<Item = (i64, i64, i64, &'static str)> {
        PROSE.iter().enumerate().map(move |(i, line)| (11, 72, from - 14 * i as i64, *line))
    }

    #[test]
    fn a_drawn_figure_becomes_a_picture_above_its_caption_and_its_labels_go() {
        let mut words = vec![(24, 72, 720, "Foxes in the Forest")];
        words.extend(prose(680));
        words.extend([(9, 180, 560, "Foxes"), (9, 210, 408, "10"), (9, 300, 408, "20"), (9, 390, 408, "30")]);
        words.push((10, 200, 380, "Figure 1. Foxes seen over the years."));
        words.extend(prose(340));
        let plot = "200 420 m 200 550 l 400 420 m 200 420 l S 220 430 m 260 500 l S 260 500 m 300 460 l S 300 460 m 380 540 l S 250 440 20 40 re f 330 440 20 60 re f";
        let note = convert(&pdf_with(&[words.clone()], plot), "paper", "src").unwrap();
        assert_eq!(note.pictures.len(), 1, "{}", note.markdown);
        let figure = &note.pictures[0];
        assert!(figure.alt.starts_with("Figure 1. Foxes seen") && figure.markdown.is_empty());
        assert!(figure.left < 200.0 && figure.right > 390.0 && figure.bottom < 415.0 && figure.top > 550.0, "{figure:?}");
        assert!(figure.bottom > 385.0 && figure.top < 630.0, "{figure:?}");
        let at = |text: &str| note.markdown.find(text).unwrap_or_else(|| panic!("no {text} in {}", note.markdown));
        assert!(at(&figure.token) < at("Figure 1. Foxes seen"));
        assert!(!note.markdown.contains("30"), "{}", note.markdown);
        assert_eq!(note.markdown.matches("The quick brown fox").count(), 2);

        // The same words with nothing drawn have no figure to show.
        assert!(convert(&pdf(&[words]), "paper", "src").unwrap().pictures.is_empty());
    }

    #[test]
    fn labels_go_but_a_heading_or_a_sentence_next_to_a_figure_stays() {
        let sentence = "It is the end of the text that was on the page before this one.";
        let items = items(&[(10, 100, 500, "3.1 Method"), (10, 100, 480, sentence), (10, 150, 400, "Sink node"), (10, 100, 300, "Figure 2. Setup")]);
        let ink = PageInk { width: 612.0, height: 792.0, marks: vec![] };
        let sheets = [Page { number: 1, items: &items, ink: &ink }];
        let region = Region { page: 1, name: (true, "2".into()), caption: "Figure 2. Setup".into(), above: true, area: Area { left: 90.0, bottom: 320.0, right: 500.0, top: 520.0 } };
        let blocks = vec![block(1, "## 3.1 Method"), block(1, sentence), block(1, "Sink node"), block(1, "Figure 2. Setup")];
        let (blocks, pictures) = place_regions(blocks, &[region], &sheets);
        assert_eq!(texts(&blocks), ["## 3.1 Method", sentence, "glade-pdf-picture-1", "Figure 2. Setup"]);
        assert_eq!(pictures.len(), 1);
    }

    #[test]
    fn a_table_that_came_out_as_loose_text_becomes_a_picture_under_its_caption() {
        let items = items(&[(10, 100, 500, "Table 1. Costs"), (10, 100, 480, "Node"), (10, 200, 480, "Cost"), (10, 100, 465, "Sink"), (10, 200, 465, "12.5")]);
        let ink = PageInk { width: 612.0, height: 792.0, marks: vec![] };
        let sheets = [Page { number: 1, items: &items, ink: &ink }];
        let region = || Region { page: 1, name: (false, "1".into()), caption: "Table 1. Costs".into(), above: false, area: Area { left: 90.0, bottom: 455.0, right: 260.0, top: 495.0 } };
        let blocks = vec![block(1, "Table 1. Costs"), block(1, "Node Cost Sink 12.5"), block(1, "More text.")];
        let (blocks, pictures) = place_regions(blocks, &[region()], &sheets);
        assert_eq!(texts(&blocks), ["Table 1. Costs", "glade-pdf-picture-1", "More text."]);
        assert_eq!(pictures[0].markdown, "Node Cost Sink 12.5");

        // One that is whole stays a table.
        let whole = "|Node|Cost|\n|---|---|\n|Sink|12.5|";
        let (blocks, pictures) = place_regions(vec![block(1, "Table 1. Costs"), block(1, whole)], &[region()], &sheets);
        assert_eq!(texts(&blocks), ["Table 1. Costs", whole]);
        assert!(pictures.is_empty());
    }

    #[test]
    fn a_ruled_table_is_found_with_its_header_and_without_the_text_around_it() {
        let mut words = vec![(24, 72, 720, "Foxes in the Forest")];
        words.extend(prose(680));
        words.push((10, 200, 600, "Table 1. Foxes per year."));
        for (y, row) in [(575, ["Year", "Seen", "Share"]), (555, ["2021", "14", "0.35"]), (540, ["2022", "26", "0.65"])] {
            words.extend(row.iter().zip([150, 260, 370]).map(|(cell, x)| (10, x, y, *cell)));
        }
        words.extend(prose(500));
        let page = pdf_with(&[words], "140 588 m 420 588 l S 140 570 m 420 570 l S 140 534 m 420 534 l S");
        let document = Document::load_mem(&page).unwrap();
        let ink = pdf_ink::read(&document);
        let items = pdf_inspector::extract_text_with_positions_mem_in_frame(&page, None, PositionFrame::Display).unwrap();
        let regions = pdf_captions::find(&[Page { number: 1, items: &items, ink: &ink[&1] }]);
        assert_eq!(regions.len(), 1);
        let Region { name, above, area, .. } = &regions[0];
        assert!(*name == (false, "1".to_string()) && !above);
        assert!(area.left < 145.0 && area.right > 415.0 && area.top > 585.0 && area.top < 600.0 && area.bottom < 537.0 && area.bottom > 512.0, "{area:?}");
    }

    #[test]
    fn images_side_by_side_go_on_consecutive_lines() {
        let image = |left: f32, bottom: f32| pdf_ink::Mark { area: Area { left, bottom, right: left + 200.0, top: bottom + 100.0 }, image: true };
        let ink = PageInk { width: 612.0, height: 792.0, marks: vec![image(330.0, 500.0), image(90.0, 502.0), image(90.0, 200.0)] };
        let sheets = [Page { number: 2, items: &[], ink: &ink }];
        let (blocks, pictures) = place_images(vec![], vec![], &sheets, false);
        assert_eq!(blocks.len(), 2, "{blocks:?}");
        let row = blocks.iter().find(|b| b.text.contains('\n')).unwrap();
        let lefts: Vec<f32> = row.text.lines().map(|token| pictures.iter().find(|p| p.token == token).unwrap().left).collect();
        assert!(lefts.len() == 2 && lefts[0] < lefts[1], "{lefts:?}");
    }

    /// Where the figures and tables of these pages are.
    fn regions_of(pages: &[Vec<(i64, i64, i64, &str)>], drawing: &str) -> Vec<Region> {
        let bytes = pdf_with(pages, drawing);
        let ink = pdf_ink::read(&Document::load_mem(&bytes).unwrap());
        let mut items: BTreeMap<u32, Vec<TextItem>> = BTreeMap::new();
        for item in pdf_inspector::extract_text_with_positions_mem_in_frame(&bytes, None, PositionFrame::Display).unwrap() {
            items.entry(item.page).or_default().push(item);
        }
        pdf_captions::find(&sheets_of(&ink, &items))
    }

    #[test]
    fn a_header_on_every_page_is_not_part_of_the_figure_under_it() {
        let page = |caption: &'static str| {
            let mut words = vec![(9, 210, 742, "Foxes et al."), (10, 200, 580, caption)];
            words.extend(prose(540));
            words
        };
        let plot = "200 600 m 200 730 l 400 600 m 200 600 l S 220 610 m 260 680 l S 260 680 m 380 720 l S 250 620 20 40 re f";
        let regions = regions_of(&[page("Figure 1. One year."), page("Figure 2. Two years."), page("Figure 3. All years.")], plot);
        assert_eq!(regions.len(), 3);
        assert!(regions.iter().all(|r| r.area.top >= 730.0 && r.area.top < 742.0), "{regions:?}");
    }

    #[test]
    fn figures_with_captions_in_the_margin_are_kept_apart() {
        let mut words = vec![(9, 60, 690, "Fig. 1 Foxes seen"), (9, 60, 490, "Fig. 2 Hares seen")];
        words.extend(prose(280));
        let plot = |y: i64| format!("220 {y} m 220 {} l 540 {y} m 220 {y} l S 230 {} m 300 {} l S 300 {} m 520 {} l S 260 {} 20 40 re f ", y + 160, y + 10, y + 80, y + 80, y + 140, y + 10);
        let regions = regions_of(&[words], &(plot(540) + &plot(340)));
        assert_eq!(regions.len(), 2, "{regions:?}");
        let (first, second) = (&regions[0].area, &regions[1].area);
        assert!(first.bottom > 500.0 && first.bottom <= 540.0 && first.top >= 700.0 && first.right >= 540.0, "{first:?}");
        assert!(second.top < 540.0 && second.top >= 500.0 && second.bottom <= 340.0 && second.bottom > 290.0, "{second:?}");
    }

    #[test]
    fn the_captions_of_its_parts_stay_with_a_figure() {
        let mut words = vec![(9, 130, 545, "(a) Foxes seen in spring"), (9, 350, 545, "(b) Foxes seen in autumn"), (10, 200, 515, "Figure 1. Foxes seen in two seasons.")];
        words.extend(prose(480));
        let part = |x: i64| format!("{x} 570 m {x} 700 l {} 570 m {x} 570 l S {} 580 m {} 690 l S {} 580 20 40 re f ", x + 170, x + 10, x + 160, x + 60);
        let regions = regions_of(&[words], &(part(110) + &part(330)));
        assert_eq!(regions.len(), 1, "{regions:?}");
        let area = &regions[0].area;
        assert!(area.left <= 110.0 && area.right >= 500.0 && area.top >= 700.0 && area.bottom <= 545.0 && area.bottom > 520.0, "{area:?}");
    }

    #[test]
    fn a_paragraph_read_as_a_table_is_text_again() {
        let words: Vec<_> = prose(600).chain([(10, 100, 400, "Node"), (10, 260, 400, "Cost"), (10, 100, 385, "Sink"), (10, 260, 385, "12.5")]).collect();
        let items = items(&words);
        let ink = PageInk { width: 612.0, height: 792.0, marks: vec![] };
        let sheets = [Page { number: 1, items: &items, ink: &ink }];
        let cut: Vec<String> = PROSE.iter().map(|line| { let at = line.find(" the ").unwrap_or(20); format!("|{}|{}|", &line[..at], line[at..].trim()) }).collect();
        let invented = format!("{}\n|---|---|\n{}", cut[0], cut[1..].join("\n"));
        let table = "|Node|Cost|\n|---|---|\n|Sink|12.5|";
        let blocks = texts_again(vec![block(1, &invented), block(1, table)], &[], &sheets);
        assert_eq!(texts(&blocks), [PROSE.join(" ").as_str(), table]);
    }

    #[test]
    fn a_logo_on_the_first_page_of_a_paper_is_left_out() {
        let image = |left: f32| pdf_ink::Mark { area: Area { left, bottom: 500.0, right: left + 200.0, top: 600.0 }, image: true };
        let inks = [100.0, 250.0].map(|left| PageInk { width: 612.0, height: 792.0, marks: vec![image(left)] });
        let sheets = [Page { number: 1, items: &[], ink: &inks[0] }, Page { number: 2, items: &[], ink: &inks[1] }];
        let blocks = || vec![block(1, "One."), block(2, "Two.")];
        let pages = |paper| place_images(blocks(), vec![], &sheets, paper).1.iter().map(|p| p.page).collect::<Vec<_>>();
        assert_eq!(pages(true), [2]);
        assert_eq!(pages(false), [1, 2]);
    }
}
