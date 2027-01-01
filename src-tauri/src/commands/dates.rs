//! Changing a note's `date` from the calendar, and taking that back.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::note::{edit_frontmatter, note_data};
use crate::error::AppError;
use crate::frontmatter::{self, FmError, NewValue, PropertyWriteMode};
use crate::types::NoteData;
use crate::vault;

const KEY: &str = "date";

/// What a note's properties were before and after a change, to go back exactly.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DateUndo {
    /// The whole properties block, with its fences; empty without one.
    before: String,
    after: String,
}

#[derive(Debug, Serialize)]
pub struct DateChange {
    note: NoteData,
    undo: DateUndo,
}

fn head_of(content: &str) -> &str {
    frontmatter::split(content).map_or("", |parts| parts.head)
}

fn date_of(content: &str) -> Option<String> {
    frontmatter::get_scalar_string(content, &[KEY])
}

/// The note with another `date`, or without one. Refuses when it isn't `expected` any more.
fn with_date(content: &str, expected: &str, date: Option<&str>) -> Result<String, FmError> {
    if date_of(content).as_deref() != Some(expected) {
        return Err(FmError::Changed);
    }
    match date {
        Some(date) => frontmatter::set_property_value(content, KEY, &NewValue::Scalar(date.into()), Some(PropertyWriteMode::Update)),
        None => frontmatter::remove_key(content, KEY),
    }
}

/// Put the `date` from before back. Other properties may have been edited since, and stay as they are.
fn undone(content: &str, undo: &DateUndo) -> Result<String, FmError> {
    let head = head_of(content);
    if head == undo.after {
        return Ok(format!("{}{}", undo.before, &content[head.len()..]));
    }
    let was = date_of(&undo.before).ok_or(FmError::Changed)?;
    if date_of(content) != date_of(&undo.after) {
        return Err(FmError::Changed);
    }
    let mode = if frontmatter::has_key(content, KEY) { PropertyWriteMode::Update } else { PropertyWriteMode::Create };
    frontmatter::set_property_value(content, KEY, &NewValue::Scalar(was), Some(mode))
}

/// The note to change, which another program may have renamed or deleted meanwhile.
fn existing(root: &Path, path: &str) -> Result<PathBuf, AppError> {
    let full = crate::workspace::resolve_markdown(root, path)?;
    if !full.is_file() {
        return Err(AppError::NotFound("The note was moved or deleted".into()));
    }
    Ok(full)
}

fn change_date_at(full: &Path, expected: &str, date: Option<&str>) -> Result<(String, DateUndo), AppError> {
    let mut before = String::new();
    let updated = edit_frontmatter(full, |content| {
        before = head_of(content).to_string();
        with_date(content, expected, date)
    })?;
    let after = head_of(&updated).to_string();
    Ok((updated, DateUndo { before, after }))
}

/// Change a note's `date`, or remove it. `expected` is the value the calendar shows.
#[tauri::command]
pub async fn change_note_date(window: tauri::Window, path: String, expected: String, date: Option<String>) -> Result<DateChange, AppError> {
    let _writing = crate::watch::writing(&window);
    let root = crate::workspace::root_for(&window)?;
    let full = existing(&root, &path)?;
    let (updated, undo) = change_date_at(&full, &expected, date.as_deref())?;
    vault::invalidate_vault_cache();
    Ok(DateChange { note: note_data(path, &full, &updated), undo })
}

#[tauri::command]
pub async fn undo_note_date(window: tauri::Window, path: String, undo: DateUndo) -> Result<NoteData, AppError> {
    let _writing = crate::watch::writing(&window);
    let root = crate::workspace::root_for(&window)?;
    let full = existing(&root, &path)?;
    let updated = edit_frontmatter(&full, |content| undone(content, &undo))?;
    vault::invalidate_vault_cache();
    Ok(note_data(path, &full, &updated))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn change(content: &str, expected: &str, date: Option<&str>) -> (String, DateUndo) {
        let updated = with_date(content, expected, date).unwrap();
        let undo = DateUndo { before: head_of(content).into(), after: head_of(&updated).into() };
        (updated, undo)
    }

    #[test]
    fn a_change_keeps_everything_else() {
        for (from, to) in [
            ("date: 2027-01-05", "date: 2027-02-01"),
            ("date:   '2027-01-05' # due?", "date:   '2027-02-01' # due?"),
            ("date: \"2027-01-05\"", "date: \"2027-02-01\""),
        ] {
            for eol in ["\n", "\r\n"] {
                let note = |line: &str| format!("---{eol}# c{eol}title:  'T'{eol}{line}{eol}tags: [a,  b]{eol}---{eol}{eol}date: 2027-01-05{eol}");
                let (updated, undo) = change(&note(from), "2027-01-05", Some("2027-02-01"));
                assert_eq!(updated, note(to));
                assert_eq!(undone(&updated, &undo).unwrap(), note(from));
            }
        }
        let timed = "---\ndate: 2027-01-05T10:30:00+02:00 # call\n---\nx";
        let (updated, _) = change(timed, "2027-01-05T10:30:00+02:00", Some("2027-01-06T10:30:00+02:00"));
        assert_eq!(updated, "---\ndate: 2027-01-06T10:30:00+02:00 # call\n---\nx");
    }

    #[test]
    fn a_removed_date_comes_back_where_it_was() {
        for note in ["---\na: 1\ndate: 2027-01-05 # c\nb: 2\n---\n\nText\n", "---\ndate: \"2027-01-05\"\n---\n\nText\n", "---\r\ndate: 2027-01-05\r\n---\r\nText"] {
            let (updated, undo) = change(note, "2027-01-05", None);
            assert_eq!(date_of(&updated), None);
            assert!(updated.ends_with("Text\n") || updated.ends_with("Text"));
            assert_eq!(undone(&updated, &undo).unwrap(), note);
        }
    }

    #[test]
    fn undo_keeps_what_was_edited_since() {
        let (updated, undo) = change("---\ndate: 2027-01-05\na: 1\n---\nOld", "2027-01-05", Some("2027-01-09"));
        let edited = updated.replace("a: 1", "a: 2").replace("Old", "New");
        assert_eq!(undone(&edited, &undo).unwrap(), "---\ndate: 2027-01-05\na: 2\n---\nNew");

        let (updated, undo) = change("---\ndate: 2027-01-05\na: 1\n---\nOld", "2027-01-05", None);
        assert_eq!(undone(&updated.replace("a: 1", "a: 2"), &undo).unwrap(), "---\na: 2\ndate: 2027-01-05\n---\nOld");
    }

    #[test]
    fn a_date_that_changed_meanwhile_is_left_alone() {
        let note = "---\ndate: 2027-01-05\n---\n";
        assert_eq!(with_date(note, "2027-01-04", Some("2027-01-09")), Err(FmError::Changed));
        assert_eq!(with_date("text", "2027-01-04", None), Err(FmError::Changed));
        let (updated, undo) = change(note, "2027-01-05", Some("2027-01-09"));
        assert_eq!(undone(&updated.replace("01-09", "01-10"), &undo), Err(FmError::Changed));
        let (_, undo) = change(note, "2027-01-05", None);
        assert_eq!(undone("---\ndate: 2027-03-01\n---\n", &undo), Err(FmError::Changed));
    }

    #[test]
    fn a_date_that_cant_be_edited_safely_is_refused() {
        let anchored = "---\ndate: &d 2027-01-05\nother: *d\n---\n";
        assert_eq!(with_date(anchored, "2027-01-05", Some("2027-01-06")), Err(FmError::NotEditable));
        // Removing it would break what refers to it.
        assert!(with_date(anchored, "2027-01-05", None).is_err());
    }

    #[test]
    fn the_file_on_disk_is_changed() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("a.md");
        std::fs::write(&file, "---\ndate: 2027-01-05\n---\nx").unwrap();
        let (_, undo) = change_date_at(&file, "2027-01-05", Some("2027-01-06")).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "---\ndate: 2027-01-06\n---\nx");
        assert_eq!(undo.before, "---\ndate: 2027-01-05\n---\n");
        assert!(change_date_at(&file, "2027-01-05", None).is_err());
    }
}
