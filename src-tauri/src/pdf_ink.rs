//! Where a PDF's pages have something drawn: images, lines and shapes, but not text.

use std::collections::HashMap;

use lopdf::content::Content;
use lopdf::{Dictionary, Document, Object, ObjectId};

/// A box in points from the left and bottom edges of a page as it is shown.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Area {
    pub left: f32,
    pub bottom: f32,
    pub right: f32,
    pub top: f32,
}

impl Area {
    pub fn width(&self) -> f32 {
        self.right - self.left
    }

    pub fn height(&self) -> f32 {
        self.top - self.bottom
    }

    pub fn union(&self, other: &Area) -> Area {
        Area { left: self.left.min(other.left), bottom: self.bottom.min(other.bottom), right: self.right.max(other.right), top: self.top.max(other.top) }
    }

    /// What both cover; a line has no width or height, and still counts.
    pub fn meet(&self, other: &Area) -> Option<Area> {
        let area = Area { left: self.left.max(other.left), bottom: self.bottom.max(other.bottom), right: self.right.min(other.right), top: self.top.min(other.top) };
        (area.left <= area.right && area.bottom <= area.top).then_some(area)
    }

    /// How much of the smaller one the other covers, from 0 to 1.
    pub fn overlap(&self, other: &Area) -> f32 {
        let size = |a: &Area| a.width() * a.height();
        self.meet(other).map_or(0.0, |both| size(&both) / size(self).min(size(other)).max(0.01))
    }

    fn around(points: impl IntoIterator<Item = (f32, f32)>) -> Area {
        points.into_iter().fold(Area { left: f32::MAX, bottom: f32::MAX, right: f32::MIN, top: f32::MIN }, |a, (x, y)| Area { left: a.left.min(x), bottom: a.bottom.min(y), right: a.right.max(x), top: a.top.max(y) })
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Mark {
    pub area: Area,
    pub image: bool,
}

#[derive(Debug, Clone, Default)]
pub struct PageInk {
    pub width: f32,
    pub height: f32,
    pub marks: Vec<Mark>,
}

/// A map drawn with every street has hundreds of thousands of lines, and is found by far fewer.
const MOST_MARKS: usize = 40_000;
const MOST_STEPS: usize = 1_500_000;

pub fn read(document: &Document) -> HashMap<u32, PageInk> {
    document.get_pages().into_iter().filter_map(|(number, id)| Some((number, read_page(document, id)?))).collect()
}

/// A transformation as PDFs write it: `[a b c d e f]`.
type Matrix = [f32; 6];

/// `a`, then `b`.
fn then(a: &Matrix, b: &Matrix) -> Matrix {
    [
        a[0] * b[0] + a[1] * b[2],
        a[0] * b[1] + a[1] * b[3],
        a[2] * b[0] + a[3] * b[2],
        a[2] * b[1] + a[3] * b[3],
        a[4] * b[0] + a[5] * b[2] + b[4],
        a[4] * b[1] + a[5] * b[3] + b[5],
    ]
}

fn at(m: &Matrix, x: f32, y: f32) -> (f32, f32) {
    (m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5])
}

fn box_in(m: &Matrix, [x0, y0, x1, y1]: [f32; 4]) -> Area {
    Area::around([at(m, x0, y0), at(m, x1, y0), at(m, x0, y1), at(m, x1, y1)])
}

fn numbers<const N: usize>(document: &Document, object: &Object) -> Option<[f32; N]> {
    let list = document.dereference(object).ok()?.1.as_array().ok()?;
    let list: Vec<f32> = list.iter().filter_map(|o| document.dereference(o).ok()?.1.as_float().ok()).collect();
    list.try_into().ok()
}

/// A value the page has itself or from the pages above it.
fn inherited<'a>(document: &'a Document, page: ObjectId, key: &[u8]) -> Option<&'a Object> {
    let mut node = document.get_dictionary(page).ok()?;
    for _ in 0..40 {
        if let Ok(found) = node.get(key) {
            return Some(document.dereference(found).ok()?.1);
        }
        node = document.get_dictionary(node.get(b"Parent").ok()?.as_reference().ok()?).ok()?;
    }
    None
}

fn read_page(document: &Document, id: ObjectId) -> Option<PageInk> {
    let sheet = |key: &[u8]| inherited(document, id, key).and_then(|o| numbers::<4>(document, o)).map(|b| box_in(&[1.0, 0.0, 0.0, 1.0, 0.0, 0.0], b));
    let media = sheet(b"MediaBox").unwrap_or(Area { left: 0.0, bottom: 0.0, right: 612.0, top: 792.0 });
    let visible = sheet(b"CropBox").and_then(|crop| crop.meet(&media)).filter(|a| a.width() > 0.0 && a.height() > 0.0).unwrap_or(media);
    let turn = inherited(document, id, b"Rotate").and_then(|o| o.as_float().ok()).unwrap_or(0.0) as i32;
    let Area { left, bottom, right, top } = visible;
    // Turned clockwise, the way it is shown.
    let shown: Matrix = match turn.rem_euclid(360) {
        90 => [0.0, -1.0, 1.0, 0.0, -bottom, right],
        180 => [-1.0, 0.0, 0.0, -1.0, right, top],
        270 => [0.0, 1.0, -1.0, 0.0, top, -left],
        _ => [1.0, 0.0, 0.0, 1.0, -left, -bottom],
    };
    let page = box_in(&shown, [left, bottom, right, top]);
    let mut pen = Pen { document, page, marks: Vec::new(), steps: 0 };
    let resources = inherited(document, id, b"Resources").and_then(|o| o.as_dict().ok());
    pen.draw(&document.get_page_content(id), resources, State { matrix: shown, clip: page, white: false }, 0);
    Some(PageInk { width: page.width(), height: page.height(), marks: pen.marks })
}

#[derive(Clone, Copy)]
struct State {
    matrix: Matrix,
    clip: Area,
    /// Shapes are filled with white: a background, not something to see.
    white: bool,
}

struct Pen<'a> {
    document: &'a Document,
    page: Area,
    marks: Vec<Mark>,
    steps: usize,
}

impl<'a> Pen<'a> {
    fn mark(&mut self, area: Area, clip: &Area, image: bool) {
        let Some(area) = area.meet(clip) else { return };
        // The page's own background, or a scan of all of it.
        let whole = area.width() > self.page.width() * 0.9 && area.height() > self.page.height() * 0.85;
        if !whole && self.marks.len() < MOST_MARKS {
            self.marks.push(Mark { area, image });
        }
    }

    fn draw(&mut self, content: &[u8], resources: Option<&'a Dictionary>, start: State, depth: usize) {
        let Ok(content) = Content::decode(content) else { return };
        let mut state = start;
        let mut saved: Vec<State> = Vec::new();
        let mut path: Vec<(f32, f32)> = Vec::new();
        let mut clips = false;
        for operation in &content.operations {
            self.steps += 1;
            if self.steps > MOST_STEPS {
                return;
            }
            let values: Vec<f32> = operation.operands.iter().filter_map(|o| o.as_float().ok()).collect();
            let v = values.as_slice();
            match (operation.operator.as_str(), v) {
                ("q", _) => saved.push(state),
                ("Q", _) => state = saved.pop().unwrap_or(start),
                ("cm", &[a, b, c, d, e, f]) => state.matrix = then(&[a, b, c, d, e, f], &state.matrix),
                ("g" | "sc" | "scn", &[gray]) => state.white = gray > 0.98,
                ("rg" | "sc" | "scn", &[r, g, b]) => state.white = r.min(g).min(b) > 0.98,
                ("k" | "sc" | "scn", &[c, m, y, k]) => state.white = c.max(m).max(y).max(k) < 0.02,
                ("sc" | "scn" | "cs", _) => state.white = false,
                ("m" | "l", &[x, y]) => path.push(at(&state.matrix, x, y)),
                ("c", &[a, b, c, d, e, f]) => path.extend([at(&state.matrix, a, b), at(&state.matrix, c, d), at(&state.matrix, e, f)]),
                ("v" | "y", &[a, b, c, d]) => path.extend([at(&state.matrix, a, b), at(&state.matrix, c, d)]),
                ("re", &[x, y, w, h]) => path.extend([(x, y), (x + w, y), (x, y + h), (x + w, y + h)].map(|(x, y)| at(&state.matrix, x, y))),
                ("W" | "W*", _) => clips = true,
                (paint @ ("S" | "s" | "f" | "F" | "f*" | "B" | "B*" | "b" | "b*" | "n"), _) => {
                    if !path.is_empty() {
                        let area = Area::around(path.drain(..));
                        let filled = matches!(paint, "f" | "F" | "f*");
                        if paint != "n" && !(filled && state.white) {
                            self.mark(area, &state.clip, false);
                        }
                        if clips {
                            // Nothing in common: a clip no mark can meet.
                            state.clip = state.clip.meet(&area).unwrap_or(Area { left: f32::MAX, bottom: f32::MAX, right: f32::MIN, top: f32::MIN });
                        }
                    }
                    clips = false;
                }
                ("sh", _) => self.mark(state.clip, &state.clip, false),
                ("BI", _) => self.mark(box_in(&state.matrix, [0.0, 0.0, 1.0, 1.0]), &state.clip, true),
                ("Do", _) => {
                    if let Some(Ok(name)) = operation.operands.first().map(|o| o.as_name()) {
                        self.place(name, resources, &state, depth);
                    }
                }
                _ => {}
            }
        }
    }

    /// An image, or a drawing kept apart from the page.
    fn place(&mut self, name: &[u8], resources: Option<&'a Dictionary>, state: &State, depth: usize) {
        let document = self.document;
        let find = |from: &'a Dictionary, key: &[u8]| from.get(key).ok().and_then(|o| document.dereference(o).ok()).map(|(_, o)| o);
        let Some(stream) = resources.and_then(|r| find(r, b"XObject")).and_then(|o| o.as_dict().ok()).and_then(|x| find(x, name)).and_then(|o| o.as_stream().ok()) else { return };
        match stream.dict.get(b"Subtype").and_then(|s| s.as_name()) {
            Ok(b"Image") => self.mark(box_in(&state.matrix, [0.0, 0.0, 1.0, 1.0]), &state.clip, true),
            Ok(b"Form") if depth < 8 => {
                let mut inner = *state;
                if let Some(matrix) = stream.dict.get(b"Matrix").ok().and_then(|m| numbers::<6>(document, m)) {
                    inner.matrix = then(&matrix, &state.matrix);
                }
                if let Some(bounds) = stream.dict.get(b"BBox").ok().and_then(|b| numbers::<4>(document, b)) {
                    let Some(clip) = state.clip.meet(&box_in(&inner.matrix, bounds)) else { return };
                    inner.clip = clip;
                }
                let own = find(&stream.dict, b"Resources").and_then(|o| o.as_dict().ok());
                let content = stream.get_plain_content().unwrap_or_default();
                self.draw(&content, own.or(resources), inner, depth + 1);
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lopdf::{dictionary, Stream};

    /// One 600 by 800 page that draws this, with these extra entries.
    fn page(drawing: &str, extra: Dictionary) -> PageInk {
        let mut doc = Document::with_version("1.5");
        let tree = doc.new_object_id();
        let content = doc.add_object(Stream::new(dictionary! {}, drawing.as_bytes().to_vec()));
        let image = doc.add_object(Stream::new(dictionary! { "Type" => "XObject", "Subtype" => "Image", "Width" => 1, "Height" => 1 }, vec![0]));
        let mut page = dictionary! {
            "Type" => "Page", "Parent" => tree, "Contents" => content,
            "MediaBox" => vec![0.into(), 0.into(), 600.into(), 800.into()],
            "Resources" => dictionary! { "XObject" => dictionary! { "Im1" => image } },
        };
        page.extend(&extra);
        let page = doc.add_object(page);
        doc.objects.insert(tree, Object::Dictionary(dictionary! { "Type" => "Pages", "Count" => 1, "Kids" => vec![page.into()] }));
        let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => tree });
        doc.trailer.set("Root", catalog);
        read(&doc).remove(&1).expect("a page")
    }

    fn near(area: &Area, (left, bottom, right, top): (f32, f32, f32, f32)) -> bool {
        [area.left - left, area.bottom - bottom, area.right - right, area.top - top].iter().all(|d| d.abs() < 1.5)
    }

    #[test]
    fn images_and_shapes_are_where_the_page_puts_them() {
        let ink = page("q 200 0 0 100 50 300 cm /Im1 Do Q 100 600 m 300 600 l S", dictionary! {});
        assert_eq!((ink.width, ink.height, ink.marks.len()), (600.0, 800.0, 2));
        assert!(ink.marks[0].image && near(&ink.marks[0].area, (50.0, 300.0, 250.0, 400.0)), "{ink:?}");
        assert!(!ink.marks[1].image && near(&ink.marks[1].area, (100.0, 600.0, 300.0, 600.0)), "{ink:?}");
    }

    #[test]
    fn a_turned_or_cropped_page_counts_from_its_visible_corner() {
        let image = "q 200 0 0 100 50 300 cm /Im1 Do Q";
        // Turned right, the left edge is on top: 50 from the left becomes 50 from the top.
        let turned = page(image, dictionary! { "Rotate" => 90 });
        assert_eq!((turned.width, turned.height), (800.0, 600.0));
        assert!(near(&turned.marks[0].area, (300.0, 350.0, 400.0, 550.0)), "{turned:?}");
        let cropped = page(image, dictionary! { "CropBox" => vec![40.into(), 100.into(), 500.into(), 700.into()] });
        assert!(near(&cropped.marks[0].area, (10.0, 200.0, 210.0, 300.0)), "{cropped:?}");
    }

    #[test]
    fn what_does_not_show_is_no_mark() {
        let white = "1 1 1 rg 50 50 100 100 re f";
        let background = "0.9 0.9 1 rg 0 0 600 800 re f";
        let clipped = "q 0 0 40 40 re W n 300 300 50 50 re f Q";
        assert_eq!(page(&format!("{white} {background} {clipped}"), dictionary! {}).marks, []);
    }
}
