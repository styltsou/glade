use std::fs;
use crate::error::AppError;
use crate::types::NoteData;
use crate::vault;

/// Search notes by query string (case-insensitive, matches title and body).
#[tauri::command]
pub async fn search_notes(window: tauri::Window, query: String, title_only: Option<bool>) -> Result<Vec<NoteData>, AppError> {
    let vault_path = crate::workspace::root_for(&window)?;
    let query_lower = query.to_lowercase();
    let terms: Vec<&str> = query_lower.split_whitespace().collect();

    if terms.is_empty() {
        return Ok(Vec::new());
    }

    let mut scored_results = Vec::new();
    collect_notes_recursive(&vault_path, &vault_path, &terms, &query_lower, title_only.unwrap_or(false), &mut scored_results)?;

    scored_results.sort_by(|(a_score, a_note), (b_score, b_note)| {
        b_score.cmp(a_score).then_with(|| b_note.updated.cmp(&a_note.updated))
    });

    Ok(scored_results.into_iter().map(|(_, note)| note).collect())
}

/// Collect notes under `root` matching a search query.
pub fn collect_notes_recursive(
    root: &std::path::Path,
    _dir: &std::path::Path,
    terms: &[&str],
    full_query: &str,
    title_only: bool,
    results: &mut Vec<(i32, NoteData)>,
) -> Result<(), AppError> {
    for rel in vault::scan_root(root)?.files {
        let path = root.join(&rel);
        {
            let Ok(content) = fs::read_to_string(&path) else { continue };
            let (meta, body) = vault::parse_frontmatter(&content);

            let filename = path
                .file_stem()
                .map(|s| s.to_string_lossy().to_string())
                .unwrap_or_default();

            let title = meta.title.filter(|t| !t.is_empty()).unwrap_or_else(|| filename.clone());
            let title_lower = title.to_lowercase();
            // What a board says, without the Markdown and settings that make it a board.
            let text = if vault::is_board(&content) { board_text(&body) } else { body.clone() };
            let body_lower = text.to_lowercase();
            let path_lower = rel.to_string_lossy().to_lowercase();
            let tags_lower: Vec<String> = meta.tags.iter().map(|t| t.to_lowercase()).collect();

            let modified = fs::metadata(&path)
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| chrono::DateTime::<chrono::Utc>::from(t).to_rfc3339().into());

            // All terms must match somewhere in title, body, path or tags
            let mut all_terms_match = true;
            for term in terms {
                let term_matches = if title_only {
                    title_lower.contains(term)
                } else {
                    title_lower.contains(term)
                        || body_lower.contains(term)
                        || path_lower.contains(term)
                        || tags_lower.iter().any(|t| t.contains(term))
                };
                
                if !term_matches {
                    all_terms_match = false;
                    break;
                }
            }

            if all_terms_match {
                let mut score = 0;

                // Title Matching Tiers
                if title_lower == full_query {
                    score += 100; // Exact match
                } else if title_lower.starts_with(full_query) {
                    score += 80;
                } else if title_lower.contains(full_query) {
                    score += 60;
                } else {
                    // Check if all terms appear in title in any order
                    let all_in_title = terms.iter().all(|t| title_lower.contains(t));
                    if all_in_title {
                        score += 50;
                    }
                }

                // Tag Matching Tiers
                if !title_only {
                    for tag in &tags_lower {
                        if tag == full_query {
                            score += 40;
                        } else if tag.contains(full_query) {
                            score += 30;
                        }
                    }
                }

                // Body Matching
                let mut preview = vault::make_preview(&text);
                if !title_only {
                    if body_lower.contains(full_query) {
                        score += 20;
                        preview = make_context_preview(&text, full_query);
                    } else {
                        // Check individual terms
                        let mut first_match = None;
                        for term in terms {
                            if body_lower.contains(term) {
                                score += 5;
                                if first_match.is_none() {
                                    first_match = Some(*term);
                                }
                            }
                        }
                        if let Some(m) = first_match {
                            preview = make_context_preview(&text, m);
                        }
                    }
                }

                let relative = path
                    .strip_prefix(root)
                    .unwrap_or(&path)
                    .to_string_lossy()
                    .to_string();

                results.push((score, NoteData {
                    id: relative.clone(),
                    path: relative,
                    title,
                    tags: meta.tags,
                    created: meta.created,
                    updated: modified,
                    preview,
                    body,
                    properties: Default::default(),
                }));
            }
        }
    }
    Ok(())
}

/// Between a board's cards in a preview: a control character, so no note has it, where the palette draws a line.
const BETWEEN_ITEMS: char = '\u{1f}';

/// A board's column names and cards as plain text.
fn board_text(body: &str) -> String {
    let body = body.split("%% kanban:settings").next().unwrap_or_default();
    body.lines()
        .filter_map(|line| {
            let line = line.trim();
            if line == "***" || line == "**Complete**" {
                return None;
            }
            let line = line.trim_start_matches('#').trim_start();
            let line = ["- ", "* ", "+ "].iter().find_map(|b| line.strip_prefix(b)).unwrap_or(line);
            // The checkbox: "[ ]" or "[x]", but not a link such as "[a](b)".
            let mut chars = line.chars();
            let line = match (chars.next(), chars.next(), chars.next(), chars.next()) {
                (Some('['), Some(_), Some(']'), None | Some(' ')) => chars.as_str(),
                _ => line,
            };
            // The id Obsidian puts after a card that something links to.
            let line = match line.rsplit_once(" ^") {
                Some((text, id)) if !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') => text,
                _ => line,
            };
            Some(line.trim()).filter(|l| !l.is_empty())
        })
        .collect::<Vec<_>>()
        .join(&format!(" {BETWEEN_ITEMS} "))
}

/// The text around the first match, cut between characters rather than bytes.
pub fn make_context_preview(body: &str, query: &str) -> String {
    const BEFORE: usize = 40;
    const AFTER: usize = 80;

    let Some(pos) = body.to_lowercase().find(&query.to_lowercase()) else {
        return vault::make_preview(body);
    };

    // Lowercasing can change a character's length, so find the same place in the original.
    let mut lowered = 0;
    let at = body
        .char_indices()
        .find(|(_, c)| {
            lowered += c.to_lowercase().map(char::len_utf8).sum::<usize>();
            lowered > pos
        })
        .map_or(body.len(), |(i, _)| i);

    let start = body[..at].char_indices().rev().nth(BEFORE - 1).map_or(0, |(i, _)| i);
    let end = body[at..].char_indices().nth(AFTER).map_or(body.len(), |(i, _)| at + i);

    let mut snippet = body[start..end].replace('\n', " ").trim_matches(|c: char| c.is_whitespace() || c == BETWEEN_ITEMS).to_string();
    if start > 0 {
        snippet = format!("…{snippet}");
    }
    if end < body.len() {
        snippet.push('…');
    }
    snippet
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn previews_cut_between_characters() {
        let body = format!("{} needle {}", "é".repeat(60), "😀".repeat(100));
        let preview = make_context_preview(&body, "NEEDLE");
        assert_eq!(preview, format!("…{} needle {}…", "é".repeat(39), "😀".repeat(73)));

        let greek = format!("{}Αναζήτηση{}", "α — ".repeat(30), " ω".repeat(90));
        assert!(make_context_preview(&greek, "αναζήτηση").contains("Αναζήτηση"));
    }

    #[test]
    fn previews_find_the_match_when_lowercasing_changes_lengths() {
        // "İ" grows from two bytes to three; "ẞ" shrinks from three to two.
        for c in ["İ", "ẞ"] {
            let body = format!("{}needle", c.repeat(200));
            assert_eq!(make_context_preview(&body, "needle"), format!("…{}needle", c.repeat(40)));
        }
    }

    fn search(root: &std::path::Path, query: &str) -> Vec<NoteData> {
        let mut out = Vec::new();
        let terms: Vec<&str> = query.split_whitespace().collect();
        collect_notes_recursive(root, root, &terms, query, false, &mut out).unwrap();
        out.into_iter().map(|(_, note)| note).collect()
    }

    #[test]
    fn boards_are_searched_by_what_they_say() {
        let dir = tempfile::tempdir().unwrap();
        let board = "---\nkanban-plugin: board\n---\n\n## To do\n\n- [ ] Call [Ana](ana.md) ^a1b2\n- [x] Ship **it**\n\n## Done\n\n**Complete**\n- [x] Rest\n\n***\n\n%% kanban:settings\n```\n{\"list-collapse\":[false]}\n```\n%%\n";
        fs::write(dir.path().join("plan.md"), board).unwrap();
        let hits = search(dir.path(), "ship");
        assert_eq!(hits[0].preview, "To do \u{1f} Call [Ana](ana.md) \u{1f} Ship **it** \u{1f} Done \u{1f} Rest");
        assert!(hits[0].body.contains("- [x] Ship"));
        assert!(search(dir.path(), "list-collapse").is_empty());
        let tree = vault::build_vault_tree(dir.path()).unwrap();
        assert!(tree[0].board);
    }

    #[test]
    fn a_word_can_match_the_folder_and_another_the_text() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("Recipes")).unwrap();
        fs::write(dir.path().join("Recipes/soup.md"), "Add the leeks").unwrap();
        assert_eq!(search(dir.path(), "recipes leeks").len(), 1);
    }

    #[test]
    fn short_text_is_shown_whole() {
        assert_eq!(make_context_preview("One\ntwo", "two"), "One two");
    }
}
