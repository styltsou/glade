//! Finds the figures and tables of a page by their captions: a caption says that there is one, and
//! what is drawn next to it (`pdf_ink`) says where.

use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

use pdf_inspector::TextItem;
use regex::Regex;

use crate::pdf_ink::{Area, Mark, PageInk};

static CAPTION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(?:(Fig\.?|FIG\.?|Figure|FIGURE)|Table|TABLE|Tab\.)\s*([A-Z]?\.?\d+(?:[.\-]\d+)*|[IVX]+\b)[a-z]?\s*(?:[.:|–—-]|\s[A-Z(]|$)").expect("valid pattern")
});

/// The caption of a part of a figure.
static PART: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\(?[a-h]\)\s").expect("valid pattern"));

/// What a caption names: `(is it a figure, its number)`.
pub type Name = (bool, String);

pub fn name_of(text: &str) -> Option<Name> {
    let plain: String = text.trim_start_matches(['#', ' ']).chars().filter(|c| !matches!(c, '*' | '_' | '`')).collect();
    let found = CAPTION.captures(plain.trim_start())?;
    Some((found.get(1).is_some(), found[2].to_string()))
}

/// A figure or table on its page.
#[derive(Debug, Clone)]
pub struct Region {
    pub page: u32,
    pub name: Name,
    pub caption: String,
    /// Its caption stands under it.
    pub above: bool,
    pub area: Area,
}

/// A stretch of running text, column by column from the top down.
pub struct TextLine {
    pub text: String,
    /// One of several lines of running text.
    pub prose: bool,
    pub bottom: f32,
}

pub fn text_lines(page: &Page) -> Vec<TextLine> {
    let gutter = gutter_of(page);
    let mut runs = runs_of(page.items, &page.ink.marks, gutter);
    let column = |r: &Run| gutter.is_some_and(|x| r.area.left > x - 6.0);
    runs.sort_by_key(|r| (column(r), -(r.area.bottom / 2.0).round() as i32, r.area.left as i32));
    runs.into_iter().map(|r| TextLine { text: r.text, prose: r.prose, bottom: r.area.bottom }).collect()
}

/// The page's text line by line, each cut at wide spaces, from the top down.
pub fn lines(page: &Page) -> Vec<(Area, String)> {
    runs_of(page.items, &page.ink.marks, gutter_of(page)).into_iter().map(|r| (r.area, r.text)).collect()
}

/// Text on one line, up to a wide space.
#[derive(Debug)]
struct Run {
    area: Area,
    /// Of its letters.
    size: f32,
    text: String,
    /// Its parts, up to a space wider than those between words.
    words: Vec<Area>,
    /// One of several lines of running text.
    prose: bool,
}

#[derive(Debug)]
struct Caption {
    name: Name,
    text: String,
    area: Area,
    /// The stretch of the page its figure can take up.
    from: f32,
    to: f32,
}

pub struct Page<'a> {
    pub number: u32,
    /// All of its text, turned text too.
    pub items: &'a [TextItem],
    pub ink: &'a PageInk,
}

pub fn box_of(item: &TextItem) -> Area {
    Area { left: item.x, bottom: item.y - item.height * 0.2, right: item.x + item.width, top: item.y + item.height * 0.9 }
}

/// The pages without what stands in the same place on several of them: headers, footers, logos.
fn without_furniture(pages: &[Page]) -> Vec<(PageInk, Vec<TextItem>)> {
    let place = |a: &Area| [a.left, a.bottom, a.right, a.top].map(|v| v.round() as i32);
    let words = |item: &TextItem| (item.text.chars().filter(|c| c.is_alphabetic()).collect::<String>(), item.y.round() as i32);
    let edge = |page: &Page, a: &Area| a.bottom > page.ink.height * 0.88 || a.top < page.ink.height * 0.12;
    let (mut drawn, mut said) = (HashMap::new(), HashMap::new());
    for page in pages {
        let marks: HashSet<[i32; 4]> = page.ink.marks.iter().filter(|m| edge(page, &m.area)).map(|m| place(&m.area)).collect();
        marks.into_iter().for_each(|m| *drawn.entry(m).or_insert(0) += 1);
        let texts: HashSet<_> = page.items.iter().filter(|i| edge(page, &box_of(i))).map(words).filter(|w| w.0.chars().count() > 3 && !["Fig", "FIG", "Tab", "TAB"].iter().any(|name| w.0.starts_with(name))).collect();
        texts.into_iter().for_each(|t| *said.entry(t).or_insert(0) += 1);
    }
    pages
        .iter()
        .map(|page| {
            let marks = page.ink.marks.iter().filter(|m| !edge(page, &m.area) || drawn.get(&place(&m.area)).is_none_or(|n| *n < 3)).copied().collect();
            let items = page.items.iter().filter(|i| !edge(page, &box_of(i)) || said.get(&words(i)).is_none_or(|n| *n < 3)).cloned().collect();
            (PageInk { width: page.ink.width, height: page.ink.height, marks }, items)
        })
        .collect()
}

/// A page with its gutter, its text and its captions.
type Sheet<'a> = (&'a Page<'a>, Option<f32>, Vec<Run>, Vec<Caption>);

pub fn find(pages: &[Page]) -> Vec<Region> {
    let kept = without_furniture(pages);
    let pages: Vec<Page> = pages.iter().zip(&kept).map(|(page, (ink, items))| Page { number: page.number, items, ink }).collect();
    let pages: Vec<Sheet> = pages
        .iter()
        .map(|page| {
            let gutter = gutter_of(page);
            let runs = runs_of(page.items, &page.ink.marks, gutter);
            let captions = captions_of(&runs, page, gutter);
            (page, gutter, runs, captions)
        })
        .collect();
    let mut found: Vec<Region> = Vec::new();
    // Tables first: their edges are plain to see, and no figure goes past them.
    for figures in [false, true] {
        let mut above = 0i32;
        let mut choices = Vec::new();
        for (page, gutter, runs, captions) in &pages {
            let taken: Vec<Area> = found.iter().filter(|r| r.page == page.number).map(|r| r.area).collect();
            for (at, caption) in captions.iter().enumerate().filter(|(_, c)| c.name.0 == figures) {
                let look = |up: bool| if figures { figure_beside(page, runs, captions, &taken, at, up) } else { table_beside(page, runs, captions, at, up) };
                let (mut over, mut under) = (look(true), look(false));
                let level = if figures { figure_level_with(page, runs, captions, at) } else { None };
                // Beside a caption in a two-column page is the other column, unless it reaches over both.
                let reaches = level.is_some_and(|l| gutter.is_none_or(|x| l.left < x - 30.0 && l.right > x + 30.0));
                // Found above or below as well, it is the same figure with less of it.
                // And one that isn't straight above or below belongs to something else.
                let aside = |f: &Area| f.right.min(caption.area.right) - f.left.max(caption.area.left) < caption.area.width() * 0.5;
                let cut = |found: &Option<Area>| found.as_ref().is_none_or(|f| aside(f) || level.as_ref().is_some_and(|l| l.overlap(f) > 0.5));
                if level.is_some() && ((reaches && cut(&over) && cut(&under)) || (over.is_none() && under.is_none())) {
                    (over, under) = (level, None);
                } else if over.is_some() != under.is_some() {
                    above += if over.is_some() { 1 } else { -1 };
                }
                choices.push((page.number, caption, over, under));
            }
        }
        // Above or below the caption: as the rest of the document has it, where both could be.
        // Without a clear habit, figures stand above their caption and tables below it.
        let up = if figures { above >= -1 } else { above > 1 };
        for usual in [true, false] {
            for (page, caption, over, under) in &choices {
                let Some(area) = (if up == usual { over } else { under }) else { continue };
                let mut same = found.iter().filter(|r| r.page == *page);
                if !same.any(|r| r.area.overlap(area) > 0.3 || r.caption == caption.text) {
                    found.push(Region { page: *page, name: caption.name.clone(), caption: caption.text.clone(), above: up == usual, area: *area });
                }
            }
        }
    }
    found.sort_by(|a, b| a.page.cmp(&b.page).then(b.area.top.total_cmp(&a.area.top)));
    found
}

/// The middle of the space between a page's two columns of text, when it has them.
fn gutter_of(page: &Page) -> Option<f32> {
    let runs: Vec<Area> = runs_of(page.items, &[], None).iter().flat_map(|r| r.words.iter().copied()).collect();
    let (from, to) = (page.ink.width * 0.4, page.ink.width * 0.6);
    // Lines of text on both sides of it, and next to none across.
    let long = |a: &&Area| a.width() > page.ink.width * 0.2;
    let score = |x: f32| {
        let across = runs.iter().filter(|a| a.left < x - 2.0 && a.right > x + 2.0).count();
        let (left, right) = (runs.iter().filter(long).filter(|a| a.right <= x + 2.0).count(), runs.iter().filter(long).filter(|a| a.left >= x - 2.0).count());
        (across, left, right)
    };
    let mut free: Option<(usize, f32, f32)> = None;
    let mut x = from;
    while x <= to {
        let (across, left, right) = score(x);
        if left + right >= 12 && left.min(right) >= 3 && across * 5 < left + right {
            match &mut free {
                Some(best) if across > best.0 => {}
                Some(best) if across == best.0 => best.2 = x,
                _ => free = Some((across, x, x)),
            }
        }
        x += 1.0;
    }
    free.map(|(_, a, b)| (a + b) / 2.0)
}

fn runs_of(items: &[TextItem], marks: &[Mark], gutter: Option<f32>) -> Vec<Run> {
    let mut items: Vec<&TextItem> = items.iter().filter(|i| i.rotation == 0.0 && !i.text.trim().is_empty() && !i.text.starts_with("[Image")).collect();
    // Larger text first: an exponent joins its line.
    items.sort_by(|a, b| b.height.total_cmp(&a.height).then(b.y.total_cmp(&a.y)));
    let mut lines: Vec<(f32, f32, Vec<&TextItem>)> = Vec::new();
    for item in items {
        let middle = item.y + item.height / 2.0;
        match lines.iter_mut().find(|(y, h, _)| middle > *y - *h * 0.1 && middle < *y + *h) {
            Some(line) => line.2.push(item),
            None => lines.push((item.y, item.height, vec![item])),
        }
    }
    let mut runs = Vec::new();
    for (_, _, mut line) in lines {
        line.sort_by(|a, b| a.x.total_cmp(&b.x));
        let mut run: Option<Run> = None;
        for item in line {
            let area = box_of(item);
            match &mut run {
                Some(run) if area.left - run.area.right < 11.0 && !gutter.is_some_and(|x| run.area.right < x + 1.0 && area.left > x - 1.0) => {
                    match run.words.last_mut() {
                        Some(last) if area.left - last.right < item.height * 0.75 => *last = last.union(&area),
                        _ => run.words.push(area),
                    }
                    if area.left - run.area.right > item.height * 0.12 && !run.text.ends_with(' ') {
                        run.text.push(' ');
                    }
                    run.text.push_str(&item.text);
                    run.area = run.area.union(&area);
                    run.size = run.size.max(item.height);
                }
                _ => runs.extend(run.replace(Run { area, size: item.height, text: item.text.trim_start().to_string(), words: vec![area], prose: false })),
            }
        }
        runs.extend(run);
    }
    runs.sort_by(|a, b| b.area.top.total_cmp(&a.area.top));

    // The size most of the text has.
    let mut sizes: Vec<(f32, usize)> = runs.iter().map(|r| (r.size, r.text.len())).collect();
    sizes.sort_by(|a, b| a.0.total_cmp(&b.0));
    let half = sizes.iter().map(|s| s.1).sum::<usize>() / 2;
    let mut sum = 0;
    let body = sizes.iter().find(|s| { sum += s.1; sum >= half }).map_or(10.0, |s| s.0);
    let words = |text: &str| text.split_whitespace().filter(|w| w.chars().filter(|c| c.is_alphabetic()).count() > 1).count();
    let full: Vec<bool> = runs.iter().map(|r| r.size >= body * 0.85 && r.area.width() >= 150.0 && words(&r.text) >= 5).collect();
    for i in 0..runs.len() {
        let next = |j: usize| {
            let (a, b) = (&runs[i], &runs[j]);
            let gap = (a.area.bottom - b.area.bottom).abs();
            i != j && full[j] && gap > 1.0 && gap < a.size * 2.1 && (a.area.left - b.area.left).abs() < 25.0
        };
        let prose = full[i] && (i.saturating_sub(12)..(i + 13).min(runs.len())).any(next);
        runs[i].prose = prose;
    }
    // The short last line of a paragraph. The runs are in order from the top.
    for i in 1..runs.len() {
        let ends = |above: &Run| {
            let (a, b) = (&above.area, &runs[i].area);
            above.prose && (above.size - runs[i].size).abs() < runs[i].size * 0.05 && (a.left - b.left).abs() < 3.0 && b.right < a.right + 3.0 && a.bottom > b.bottom + 1.0 && a.bottom - b.bottom < runs[i].size * 1.6
        };
        if !runs[i].prose && runs[i].words.len() == 1 && name_of(&runs[i].text).is_none() && runs[i.saturating_sub(12)..i].iter().any(ends) {
            runs[i].prose = true;
        }
    }
    // "(a) Nodes fail after an hour" under a drawing is a part of the figure, however long.
    for i in 0..runs.len() {
        let first = (runs[i].area, runs[i].size);
        let under = |m: &&Mark| !is_rule(&m.area) && m.area.bottom > first.0.bottom && m.area.bottom - first.0.top < 45.0 && m.area.left < first.0.right && m.area.right > first.0.left;
        if !PART.is_match(&runs[i].text) || !marks.iter().any(|m| under(&m)) {
            continue;
        }
        runs[i].prose = false;
        let mut last = first.0;
        for next in &mut runs[i + 1..] {
            let same = (next.area.left - first.0.left).abs() < 16.0 && (next.size - first.1).abs() < first.1 * 0.1;
            if same && last.bottom - next.area.top < first.1 * 0.5 && last.bottom > next.area.bottom {
                if name_of(&next.text).is_some() {
                    break;
                }
                next.prose = false;
                last = next.area;
            }
        }
    }
    runs
}

fn captions_of(runs: &[Run], page: &Page, gutter: Option<f32>) -> Vec<Caption> {
    let mut captions: Vec<Caption> = Vec::new();
    for (i, run) in runs.iter().enumerate() {
        let Some(name) = name_of(&run.text) else { continue };
        // "Figure 3. It shows" in the middle of a paragraph.
        let goes_on = |r: &Run| r.prose && (r.size - run.size).abs() < run.size * 0.05 && r.area.bottom > run.area.top - run.size * 0.4 && r.area.bottom - run.area.top < run.size * 0.5 && (r.area.left - run.area.left).abs() < 14.0;
        if runs[..i].iter().any(goes_on) {
            continue;
        }
        let (mut area, mut text, mut last) = (run.area, run.text.trim().to_string(), run.area);
        // The lines it goes on for: close below, alone on their line, with nothing drawn between.
        for next in &runs[i + 1..] {
            if next.area.top > last.bottom + run.size * 0.5 || next.area.right < area.left || next.area.left > area.right {
                continue;
            }
            let drawn = page.ink.marks.iter().any(|m| m.area.height() < 3.0 && m.area.width() > 40.0 && m.area.top < last.bottom + 2.0 && m.area.bottom > next.area.bottom && m.area.left < area.right && m.area.right > area.left);
            let alone = runs.iter().filter(|r| (r.area.bottom - next.area.bottom).abs() < 2.0 && r.area.left < area.right + 5.0 && r.area.right > area.left - 5.0).count() == 1;
            let lined_up = (next.area.left - area.left).abs() < 30.0 || ((next.area.left + next.area.right) - (area.left + area.right)).abs() < 12.0;
            if last.bottom - next.area.top > run.size * 0.65 || (next.size - run.size).abs() > run.size * 0.12 || drawn || !alone || next.words.len() > 1 || !lined_up || name_of(&next.text).is_some() {
                break;
            }
            area = area.union(&next.area);
            text.push(' ');
            text.push_str(next.text.trim());
            last = next.area;
        }
        let (from, to) = match gutter {
            Some(middle) if area.right < middle + 6.0 => (0.0, middle),
            Some(middle) if area.left > middle - 6.0 => (middle, page.ink.width),
            _ => (0.0, page.ink.width),
        };
        captions.push(Caption { name, text, area, from, to });
    }
    // Side by side: each has its own part of the width, up to where the least is drawn.
    let areas: Vec<Area> = captions.iter().map(|c| c.area).collect();
    let between = |a: &Area, b: &Area| {
        let level: Vec<&Mark> = page.ink.marks.iter().filter(|m| m.area.bottom < a.top + 150.0 && m.area.top > a.bottom - 150.0 && m.area.right > a.right && m.area.left < b.left).collect();
        let middle = (a.right + b.left) / 2.0;
        let crossed = |x: f32| level.iter().filter(|m| m.area.left < x - 1.0 && m.area.right > x + 1.0).count();
        let steps = ((b.left - a.right) / 2.0) as usize;
        (0..=steps).map(|i| a.right + 2.0 * i as f32).chain([middle]).min_by(|x, y| crossed(*x).cmp(&crossed(*y)).then((x - middle).abs().total_cmp(&(y - middle).abs()))).unwrap_or(middle)
    };
    for (i, caption) in captions.iter_mut().enumerate() {
        for (j, other) in areas.iter().enumerate() {
            if i == j || (other.top - caption.area.top).abs() > 40.0 {
                continue;
            }
            if other.left >= caption.area.right {
                caption.to = caption.to.min(between(&caption.area, other));
            } else if other.right <= caption.area.left {
                caption.from = caption.from.max(between(other, &caption.area));
            }
        }
    }
    captions
}

/// The part of the page next to a caption that can hold its figure: up to the running text or the
/// next caption.
fn room(runs: &[Run], captions: &[Caption], taken: &[Area], at: usize, up: bool, page: &Page) -> Area {
    let caption = &captions[at];
    let across = |a: &Area| a.right.min(caption.area.right.max(caption.area.left + 60.0)) - a.left.max(caption.area.left) > 15.0;
    let stops = runs.iter().filter(|r| r.prose).map(|r| &r.area).chain(taken).chain(captions.iter().enumerate().filter(|(i, _)| *i != at).map(|(_, c)| &c.area)).filter(|a| across(a));
    let (mut bottom, mut top) = if up { (caption.area.top, page.ink.height) } else { (0.0, caption.area.bottom) };
    for stop in stops {
        if up && stop.bottom >= caption.area.top - 2.0 {
            top = top.min(stop.bottom);
        } else if !up && stop.top <= caption.area.bottom + 2.0 {
            bottom = bottom.max(stop.top);
        }
    }
    Area { left: caption.from, right: caption.to, bottom, top }
}

fn inside(mark: &Area, room: &Area) -> bool {
    let wide = mark.right.min(room.right) - mark.left.max(room.left);
    let high = mark.top.min(room.top) - mark.bottom.max(room.bottom);
    wide >= mark.width() * 0.6 && high >= mark.height() * 0.8 && wide >= 0.0 && high >= 0.0
}

/// A line across, such as the one under a page's header.
fn is_rule(area: &Area) -> bool {
    area.height() < 2.5 && area.width() > 60.0
}

fn figure_beside(page: &Page, runs: &[Run], captions: &[Caption], taken: &[Area], at: usize, up: bool) -> Option<Area> {
    let room = room(runs, captions, taken, at, up, page);
    // Wider than the column its caption is in.
    let middle = if captions[at].from > 0.0 { captions[at].from } else { captions[at].to };
    let from = if up { captions[at].area.top } else { captions[at].area.bottom };
    let all = Area { left: 0.0, right: page.ink.width, ..room };
    let (left, right) = if room.left > 0.0 { (0.0, room.left) } else { (room.right, page.ink.width) };
    let other = |a: &Area| (a.left + a.right) / 2.0 > left && (a.left + a.right) / 2.0 < right;
    // Text of its own next to the figure, in lines or broken up by formulas, or a listing.
    let text_beside = |found: &Area| {
        let beside: Vec<&Run> = runs.iter().filter(|r| other(&r.area) && r.area.top > found.bottom + 4.0 && r.area.bottom < found.top - 4.0).collect();
        beside.iter().any(|r| r.prose) || beside.iter().filter(|r| r.text.split_whitespace().filter(|w| w.chars().filter(|c| c.is_alphabetic()).count() > 1).count() >= 4).count() >= 3 || beside.iter().filter(|r| r.area.width() > 70.0).count() >= 8
    };
    if page.ink.marks.iter().any(|m| m.area.height() > 40.0 && m.area.left < middle - 40.0 && m.area.right > middle + 40.0 && m.area.bottom >= room.bottom - 2.0 && m.area.top <= room.top + 2.0) {
        if let Some(found) = grown(page, runs, captions, &all, from, up) {
            return Some(found);
        }
    }
    let found = grown(page, runs, captions, &room, from, up)?;
    // Its caption is in one column, but the figure goes on over the other: that one has running text
    // next below it, not another figure's caption.
    if up && room.width() < page.ink.width && captions[at].to - captions[at].from > page.ink.width * 0.4 {
        let level = |a: &Area| a.top > found.bottom + 4.0 && a.bottom < found.top - 4.0;
        let below = |a: &Area| other(a) && a.top <= found.bottom + 4.0;
        let highest = |areas: &mut dyn Iterator<Item = Area>| areas.filter(|a| below(a)).map(|a| a.top).fold(f32::MIN, f32::max);
        let text = highest(&mut runs.iter().filter(|r| r.prose).map(|r| r.area));
        let caption = highest(&mut captions.iter().map(|c| c.area));
        let busy = text_beside(&found) || captions.iter().map(|c| c.area).chain(taken.iter().copied()).any(|a| other(&a) && level(&a));
        let drawn = page.ink.marks.iter().map(|m| m.area).filter(|a| other(a) && level(a) && a.height() > 2.5).reduce(|a, b| a.union(&b)).is_some_and(|a| a.height() > found.height() * 0.4 && a.width() > 40.0);
        if drawn && !busy && text > caption {
            return grown(page, runs, captions, &all, from, up).or(Some(found));
        }
    }
    Some(found)
}

/// A figure whose caption stands beside it, level with its top.
fn figure_level_with(page: &Page, runs: &[Run], captions: &[Caption], at: usize) -> Option<Area> {
    let caption = &captions[at].area;
    if caption.width() > page.ink.width * 0.4 {
        return None;
    }
    let part = if caption.right < page.ink.width / 2.0 { Area { left: caption.right + 4.0, right: page.ink.width, bottom: 0.0, top: page.ink.height } } else { Area { left: 0.0, right: caption.left - 4.0, bottom: 0.0, top: page.ink.height } };
    let level = |a: &Area| a.bottom < caption.top && a.top > caption.bottom - 10.0;
    let first = page.ink.marks.iter().map(|m| m.area).filter(|a| inside(a, &part) && level(a) && a.height() > 8.0).reduce(|a, b| a.union(&b))?;
    let stops = runs.iter().filter(|r| r.prose).map(|r| r.area).chain(captions.iter().map(|c| c.area)).filter(|a| a.right > part.left && a.left < part.right);
    // The next caption in the same margin has the figure from there on.
    let next = captions.iter().map(|c| c.area).filter(|a| a.top < caption.bottom && a.left < caption.right && a.right > caption.left && a.width() < page.ink.width * 0.4).map(|a| a.top + 2.0).fold(0.0f32, f32::max);
    let (mut bottom, mut top) = (next, page.ink.height);
    for stop in stops {
        if stop.top <= first.bottom.max(caption.bottom) {
            bottom = bottom.max(stop.top);
        } else if stop.bottom >= first.top.min(caption.top) {
            top = top.min(stop.bottom);
        }
    }
    let start = first.top.max(caption.top).min(top);
    grown(page, runs, captions, &Area { bottom, top: start + 14.0, ..part }, start + 6.0, false)
}

/// What is drawn in this part of the page, from the edge next to the caption on, up to a wide gap.
fn grown(page: &Page, runs: &[Run], captions: &[Caption], room: &Area, edge: f32, up: bool) -> Option<Area> {
    let across = |a: &Area| is_rule(a) && (a.left < room.left - 10.0 || a.right > room.right + 10.0);
    // Images often have a white edge, over the text next to them.
    let held = |m: &Mark| if m.image { m.area.meet(room).is_some_and(|a| inside(&m.area, &Area { bottom: room.bottom - m.area.height() * 0.2, top: room.top + m.area.height() * 0.2, ..*room }) && a.height() > 20.0) } else { inside(&m.area, room) };
    let marks: Vec<&Mark> = page.ink.marks.iter().filter(|m| held(m) && !across(&m.area)).collect();
    // Labels hold parts of a figure together, and so do short distances.
    let parts: Vec<Area> = runs.iter().filter(|r| PART.is_match(&r.text)).map(|r| r.area).collect();
    let labels: Vec<Area> = runs
        .iter()
        .filter(|r| !r.prose && inside(&r.area, room))
        .map(|r| r.area)
        .chain(page.items.iter().filter(|i| i.rotation != 0.0).map(box_of).filter(|a| inside(a, room)))
        .collect();
    let mut pieces: Vec<(Area, bool)> = marks.iter().map(|m| (m.area, true)).chain(labels.iter().map(|a| (*a, false))).collect();
    let away = |a: &Area| if up { a.bottom - edge } else { edge - a.top };
    pieces.sort_by(|a, b| away(&a.0).total_cmp(&away(&b.0)));

    let mut drawn: Option<Area> = None;
    let mut reach: Option<Area> = None;
    for (piece, mark) in &pieces {
        let gap = reach.as_ref().map_or(away(piece) - 32.0, |r| if up { piece.bottom - r.top } else { r.bottom - piece.top });
        let most = if parts.iter().any(|p| (p.bottom - piece.bottom).abs() < 1.0 || reach.is_some_and(|r| if up { (r.top - p.top).abs() < 1.0 } else { (r.bottom - p.bottom).abs() < 1.0 })) { 48.0 } else { 30.0 };
        if gap > most {
            break;
        }
        // The page's header line, with no more of the figure beyond it.
        if *mark && is_rule(piece) && gap > 6.0 && !pieces.iter().any(|(other, m)| *m && !is_rule(other) && away(other) + 1.0 >= away(piece)) {
            break;
        }
        reach = Some(reach.map_or(*piece, |r| r.union(piece)));
        if *mark {
            drawn = Some(drawn.map_or(*piece, |d| d.union(piece)));
        }
    }
    let drawn = drawn?;
    let image = marks.iter().any(|m| m.image && drawn.meet(&m.area).is_some());
    let shapes = marks.iter().filter(|m| !is_rule(&m.area) && drawn.meet(&m.area).is_some()).count();
    if drawn.width() < 40.0 || drawn.height() < if image && drawn.width() > 100.0 { 12.0 } else { 25.0 } || !(image || (shapes >= 3 && marks.iter().any(|m| m.area.height() > 2.5 && drawn.meet(&m.area).is_some()))) {
        return None;
    }
    // Axis names, legends and "(a)" just outside what is drawn.
    let mut area = drawn;
    for _ in 0..3 {
        let near = Area { left: area.left - 16.0, bottom: area.bottom - 14.0, right: area.right + 16.0, top: area.top + 12.0 };
        // The caption of a part stands off a little more.
        let below = Area { bottom: area.bottom - 28.0, ..area };
        for label in labels.iter().filter(|l| l.meet(&near).is_some() || (parts.contains(l) && l.meet(&below).is_some())) {
            area = area.union(label);
        }
    }
    clear(&area, captions)?;
    let area = framed(&area, room, 3.0)?;
    // Another figure next to it has its own part of the width.
    let beside = captions.iter().any(|c| (c.area.right <= room.left + 2.0 || c.area.left >= room.right - 2.0) && c.area.bottom < area.top + 40.0 && c.area.top > area.bottom - 200.0);
    let widest = if beside { (room.left - 12.0, room.right + 12.0) } else { (f32::MIN, f32::MAX) };
    Some(settled(&area, page, runs, captions, widest))
}

/// Moves the edges of a figure off what they cut through: out around the rest of the drawing or a
/// label, in from the running text next to it.
fn settled(area: &Area, page: &Page, runs: &[Run], captions: &[Caption], widest: (f32, f32)) -> Area {
    let mut area = *area;
    let foreign: Vec<Area> = runs.iter().filter(|r| r.prose).map(|r| r.area).chain(captions.iter().map(|c| c.area)).collect();
    let touched = |a: &Area| foreign.iter().filter(|f| f.meet(a).is_some_and(|both| both.width() > 1.0 && both.height() > 1.0)).count();
    let own: Vec<Area> = page
        .ink
        .marks
        .iter()
        .map(|m| m.area)
        .chain(runs.iter().filter(|r| !r.prose).map(|r| r.area))
        .chain(page.items.iter().filter(|i| i.rotation != 0.0).map(box_of))
        .filter(|a| a.width() < page.ink.width * 0.9 || a.height() > 2.5)
        .collect();
    for _ in 0..4 {
        let before = area;
        for part in &own {
            let cut = part.meet(&area).is_some() && (part.left < area.left || part.right > area.right || part.bottom < area.bottom || part.top > area.top);
            if !cut {
                continue;
            }
            let whole = area.union(part);
            if touched(&whole) <= touched(&area) && whole.left >= widest.0.min(area.left) && whole.right <= widest.1.max(area.right) && whole.height() < area.height() * 2.0 && whole.width() < area.width() * 2.0 {
                area = whole;
            }
        }
        if area == before {
            break;
        }
    }
    trimmed(&area, &foreign)
}

/// Without the running text that comes in a little from one side.
fn trimmed(area: &Area, foreign: &[Area]) -> Area {
    let mut area = *area;
    for text in foreign {
        if text.meet(&area).is_none() {
            continue;
        }
        let (wide, high) = (area.width() * 0.15, area.height() * 0.2);
        // From the side it comes in the least.
        let sides = [(area.top - text.bottom, high), (text.top - area.bottom, high), (area.right - text.left, wide), (text.right - area.left, wide)];
        let nearest = sides.iter().enumerate().filter(|(_, (depth, most))| *depth >= 0.0 && depth <= most).min_by(|a, b| a.1 .0.total_cmp(&b.1 .0)).map(|(side, _)| side);
        match nearest {
            Some(0) => area.top = text.bottom,
            Some(1) => area.bottom = text.top,
            Some(2) => area.right = text.left,
            Some(_) => area.left = text.right,
            None => {}
        }
    }
    area
}

/// Nothing that holds another caption.
fn clear(area: &Area, captions: &[Caption]) -> Option<()> {
    (!captions.iter().any(|c| c.area.overlap(area) > 0.6)).then_some(())
}

fn framed(area: &Area, room: &Area, margin: f32) -> Option<Area> {
    Area { left: area.left - margin, bottom: area.bottom - margin, right: area.right + margin, top: area.top + margin }.meet(&Area { left: room.left.min(area.left), right: room.right.max(area.right), ..*room })
}

fn table_beside(page: &Page, runs: &[Run], captions: &[Caption], at: usize, up: bool) -> Option<Area> {
    let mut room = room(&[], captions, &[], at, up, page);
    let found = table_in(page, runs, captions, &room, up)?;
    // Wider than the column its caption is in: its lines go on past the edge.
    let edge = if captions[at].from > 0.0 { captions[at].from } else { captions[at].to };
    let goes_on = |a: &Area| a.left < edge - 5.0 && a.right > edge + 5.0 && a.bottom > found.bottom - 3.0 && a.top < found.top + 3.0;
    if edge < page.ink.width && page.ink.marks.iter().any(|m| goes_on(&m.area)) {
        (room.left, room.right) = (0.0, page.ink.width);
        return table_in(page, runs, captions, &room, up);
    }
    Some(found)
}

fn table_in(page: &Page, runs: &[Run], captions: &[Caption], room: &Area, up: bool) -> Option<Area> {
    let away = |a: &Area| if up { a.bottom - room.bottom } else { room.top - a.top };
    let within = |a: &Area| inside(a, room);
    let mut marks: Vec<Area> = page.ink.marks.iter().filter(|m| !m.image).map(|m| m.area).filter(|a| (a.width() > 12.0 || a.height() > 6.0) && within(a)).collect();
    marks.sort_by(|a, b| away(a).total_cmp(&away(b)));
    let mut table = marks.first().copied().filter(|m| away(m) <= 40.0);
    if let Some(table) = &mut table {
        let first = *table;
        // Lines of the same width belong together, with no running text between them.
        let running = |low: f32, high: f32| {
            runs.iter().filter(|r| r.prose && r.area.bottom > low - 1.0 && r.area.top < high + 1.0 && r.area.left < first.left + 8.0 && r.area.right > first.left && r.area.width() > first.width().min(room.width()) * 0.4).count() >= 2
        };
        for line in marks.iter().filter(|a| is_rule(a) && (a.left - first.left).abs() < 2.5 && (a.right - first.right).abs() < 2.5) {
            let (low, high) = if up { (table.top, line.bottom) } else { (line.top, table.bottom) };
            if running(low, high) {
                break;
            }
            *table = table.union(line);
        }
        // And whatever follows with no more than a row's space between.
        for mark in &marks {
            let beside = mark.right > table.left - 8.0 && mark.left < table.right + 8.0;
            let gap = if up { mark.bottom - table.top } else { table.bottom - mark.top };
            if beside && gap > 0.0 && !follows(runs, table, mark, up) {
                break;
            }
            if beside {
                *table = table.union(mark);
            }
        }
    }
    if let Some(table) = table.filter(|t| t.height() >= 18.0 && t.width() >= 60.0) {
        let mut area = table;
        // Rows just outside its lines: a header above the first, a total under the last.
        let mut rows = rows_of(runs, &|a| { let middle = (a.bottom + a.top) / 2.0; within(a) && a.left > table.left - 12.0 && a.right < table.right + 12.0 && (middle > table.top || middle < table.bottom) });
        rows.sort_by(|a, b| (a.area.bottom - table.bottom).abs().min((a.area.bottom - table.top).abs()).total_cmp(&(b.area.bottom - table.bottom).abs().min((b.area.bottom - table.top).abs())));
        for row in rows.iter().filter(|r| r.cells >= 2 && !r.prose) {
            if row.area.bottom - area.top < 5.0 && area.bottom - row.area.top < 5.0 {
                area = area.union(&row.area);
            }
        }
        for run in runs.iter().filter(|r| r.area.meet(&table).is_some() && within(&r.area) && (r.area.bottom + r.area.top) / 2.0 > table.bottom && (r.area.bottom + r.area.top) / 2.0 < table.top) {
            area = area.union(&run.area);
        }
        clear(&area, captions)?;
        let below: Vec<Area> = runs.iter().filter(|r| r.prose && (r.area.top < table.bottom + 2.0 || r.area.bottom > table.top - 2.0)).map(|r| r.area).collect();
        return framed(&area, room, 3.0).map(|a| trimmed(&a, &below));
    }
    // Without lines: rows of cells, as long as they follow each other closely.
    let mut rows = rows_of(runs, &within);
    rows.sort_by(|a, b| away(&a.area).total_cmp(&away(&b.area)));
    let (mut area, mut many): (Option<Area>, usize) = (None, 0);
    for Row { area: row, cells, prose } in rows {
        let gap = area.as_ref().map_or(away(&row) - 8.0, |a: &Area| if up { row.bottom - a.top } else { a.bottom - row.top });
        if gap > 14.0 || (prose && cells < 2) || (cells < 2 && row.width() > 150.0) {
            break;
        }
        many += usize::from(cells >= 2);
        area = Some(area.map_or(row, |a| a.union(&row)));
    }
    let area = area.filter(|_| many >= 3)?;
    clear(&area, captions)?;
    // Two columns of running text next to each other look like rows of cells.
    let size = |prose: bool| runs.iter().filter(|r| inside(&r.area, &area) && (r.prose || !prose)).map(|r| r.text.len()).sum::<usize>();
    if size(true) * 5 > size(false) * 3 {
        return None;
    }
    framed(&area, room, 4.0)
}

/// Whether rows of text lead from a table to a line further on: close to its edge, and each other.
fn follows(runs: &[Run], table: &Area, mark: &Area, up: bool) -> bool {
    let mut between: Vec<&Run> = runs.iter().filter(|r| r.area.left < table.right && r.area.right > table.left && if up { r.area.top > table.top + 2.0 && r.area.bottom < mark.bottom } else { r.area.bottom < table.bottom - 2.0 && r.area.top > mark.top }).collect();
    between.sort_by(|a, b| if up { a.area.bottom.total_cmp(&b.area.bottom) } else { b.area.top.total_cmp(&a.area.top) });
    let (mut edge, mut most) = (if up { table.top } else { table.bottom }, 0.7);
    for run in between {
        let gap = if up { run.area.bottom - edge } else { edge - run.area.top };
        if gap > run.size * most || (run.prose && run.area.width() > table.width() * 0.8) {
            return false;
        }
        most = 1.2;
        edge = if up { edge.max(run.area.top) } else { edge.min(run.area.bottom) };
    }
    (if up { mark.bottom - edge } else { edge - mark.top }) <= 7.0
}

struct Row {
    area: Area,
    cells: usize,
    prose: bool,
}

fn rows_of(runs: &[Run], within: &dyn Fn(&Area) -> bool) -> Vec<Row> {
    let mut rows: Vec<Row> = Vec::new();
    for run in runs.iter().filter(|r| within(&r.area)) {
        match rows.iter_mut().find(|r| (r.area.bottom - run.area.bottom).abs() < run.size * 0.5) {
            Some(row) => *row = Row { area: row.area.union(&run.area), cells: row.cells + run.words.len(), prose: row.prose || run.prose },
            None => rows.push(Row { area: run.area, cells: run.words.len(), prose: run.prose }),
        }
    }
    rows
}
