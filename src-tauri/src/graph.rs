//! A root-wide note graph. Files are scanned once per snapshot; only changed
//! files are read and parsed again. No graph state is written into user folders.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::SystemTime;

use pulldown_cmark::{Event, Options, Parser, Tag};
use serde::Serialize;
use tauri::Manager;

use crate::error::AppError;
use crate::{frontmatter, links, vault, workspace};

#[derive(Clone, Serialize)]
pub struct GraphNode {
    path: String,
    title: String,
    tags: Vec<String>,
}

#[derive(Serialize)]
pub struct GraphSnapshot {
    nodes: Vec<GraphNode>,
    edges: Vec<(String, String)>,
    unreadable: usize,
    limited: bool,
}

struct IndexedNote {
    modified: Option<SystemTime>,
    len: u64,
    node: GraphNode,
    targets: Vec<PathBuf>,
    wiki_targets: Vec<String>,
}

#[derive(Default)]
struct RootIndex {
    root: PathBuf,
    notes: HashMap<PathBuf, IndexedNote>,
}

#[derive(Default)]
pub struct GraphIndexes(Mutex<HashMap<String, RootIndex>>);

impl GraphIndexes {
    pub fn clear(&self, label: &str) {
        if let Ok(mut indexes) = self.0.lock() {
            indexes.remove(label);
        }
    }
}

impl RootIndex {
    fn snapshot(&mut self, root: &Path) -> Result<GraphSnapshot, AppError> {
        if !root.is_dir() {
            return Err(AppError::NotFound(root.display().to_string()));
        }
        if self.root != root {
            self.notes.clear();
            self.root = root.to_path_buf();
        }
        let scan = vault::scan_root(root)?;
        let files = scan.files;
        let limited = files.len() + scan.pdfs.len() >= vault::MAX_MARKDOWN_FILES;
        let canonical_root = root.canonicalize()?;
        let mut present = HashSet::new();
        let mut paths = HashMap::new();
        let mut nodes = Vec::with_capacity(files.len());
        let mut unreadable = 0;
        for rel in files {
            let full = root.join(&rel);
            let Ok(canonical) = full.canonicalize() else {
                unreadable += 1;
                continue;
            };
            // A symlink must never pull notes from outside the opened root.
            if !canonical.starts_with(&canonical_root) {
                continue;
            }
            let Ok(meta) = full.metadata() else {
                unreadable += 1;
                continue;
            };
            if !meta.is_file() {
                continue;
            }
            let modified = meta.modified().ok();
            let unchanged = modified.is_some()
                && self
                    .notes
                    .get(&rel)
                    .is_some_and(|n| n.modified == modified && n.len == meta.len());
            if !unchanged {
                let Ok(content) = std::fs::read_to_string(&full) else {
                    unreadable += 1;
                    continue;
                };
                let stem = rel.file_stem().unwrap_or_default().to_string_lossy();
                let path = rel.to_string_lossy().replace('\\', "/");
                let base = full.parent().unwrap_or(root);
                let targets = Parser::new_ext(frontmatter::body_of(&content), Options::all())
                    .filter_map(|event| match event {
                        Event::Start(Tag::Link { dest_url, .. }) => {
                            links::resolve_href(base, &dest_url)
                        }
                        _ => None,
                    })
                    .collect();
                self.notes.insert(
                    rel.clone(),
                    IndexedNote {
                        modified,
                        len: meta.len(),
                        node: GraphNode {
                            path,
                            title: frontmatter::derive_title(&content, &stem),
                            tags: frontmatter::get_tags(&content),
                        },
                        targets,
                        wiki_targets: links::find_wiki_links(frontmatter::body_of(&content)).into_iter().map(|link| link.href).collect(),
                    },
                );
            }
            if let Some(note) = self.notes.get(&rel) {
                present.insert(rel);
                paths.insert(full, note.node.path.clone());
                paths
                    .entry(canonical)
                    .or_insert_with(|| note.node.path.clone());
                nodes.push(note.node.clone());
            }
        }
        self.notes.retain(|rel, _| present.contains(rel));
        // PDFs are graph nodes with no links of their own; links from notes point at them.
        for rel in scan.pdfs {
            let full = root.join(&rel);
            let Ok(canonical) = full.canonicalize() else { continue; };
            if !canonical.starts_with(&canonical_root) || !canonical.is_file() { continue; }
            let path = rel.to_string_lossy().replace('\\', "/");
            let title = rel.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_else(|| path.clone());
            let node = GraphNode { path: path.clone(), title, tags: Vec::new() };
            paths.insert(full.clone(), path.clone());
            paths.entry(canonical).or_insert_with(|| path.clone());
            nodes.push(node);
        }
        let mut edges = HashSet::new();
        let resolver = links::LinkResolver::new(root);
        for (rel, note) in &self.notes {
            let source = root.join(rel);
            let base = source.parent().unwrap_or(root);
            // Wiki basename lookup can change when another file is created or moved.
            let wiki_targets = note.wiki_targets.iter().filter_map(|href| resolver.resolve(base, href));
            for target in note.targets.iter().cloned().chain(wiki_targets) {
                if let Some(path) = paths.get(&target) {
                    if path != &note.node.path {
                        edges.insert((note.node.path.clone(), path.clone()));
                    }
                }
            }
        }
        let mut edges: Vec<_> = edges.into_iter().collect();
        edges.sort();
        Ok(GraphSnapshot {
            nodes,
            edges,
            unreadable,
            limited,
        })
    }
}

#[tauri::command]
pub async fn get_note_graph(window: tauri::Window) -> Result<GraphSnapshot, AppError> {
    let Some(workspace::Target::Folder(root)) = window
        .state::<workspace::Workspaces>()
        .target(window.label())
    else {
        return Err(AppError::InvalidPath(
            "Open a folder to view its graph".into(),
        ));
    };
    // Directory walks, metadata reads and Markdown parsing must not block Tauri's runtime.
    tauri::async_runtime::spawn_blocking(move || {
        let indexes = window.state::<GraphIndexes>();
        let mut guard = indexes
            .0
            .lock()
            .map_err(|e| AppError::Internal(e.to_string()))?;
        guard
            .entry(window.label().to_string())
            .or_default()
            .snapshot(&root)
    })
    .await
    .map_err(|e| AppError::Internal(e.to_string()))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn wiki_edges_follow_new_targets_without_reparsing_the_source() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir(root.join("sub")).unwrap();
        fs::write(root.join("a.md"), "[[Target|alias]] `[[Code]]` ![[Embed]]").unwrap();
        for name in ["Code.md", "Embed.md"] { fs::write(root.join(name), "").unwrap(); }
        let mut index = RootIndex::default();
        assert!(index.snapshot(root).unwrap().edges.is_empty());
        fs::write(root.join("sub/Target.md"), "").unwrap();
        assert_eq!(index.snapshot(root).unwrap().edges, [("a.md".into(), "sub/Target.md".into())]);
        fs::remove_file(root.join("sub/Target.md")).unwrap();
        assert!(index.snapshot(root).unwrap().edges.is_empty());
    }

    #[test]
    fn graph_uses_real_note_links_and_keeps_unlinked_notes() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("notes");
        fs::create_dir_all(root.join("sub")).unwrap();
        fs::write(root.join("a.md"), "---\ntags: [work]\n---\n# Alpha\n[b](sub/b%20note.md#section) [again](sub/b%20note.md) [ref][b]\n\n[b]: sub/b%20note.md\n\n[missing](gone.md) [outside](../outside.md) [web](https://example.com) [self](a.md) ![image](orphan.md)\n`[code](orphan.md)`").unwrap();
        fs::write(root.join("sub/b note.md"), "# Beta\n[a](../a.md)").unwrap();
        fs::write(root.join("orphan.md"), "No links").unwrap();
        fs::write(dir.path().join("outside.md"), "# Outside").unwrap();
        let graph = RootIndex::default().snapshot(&root).unwrap();
        assert_eq!(graph.nodes.len(), 3);
        assert_eq!(graph.nodes[0].title, "Alpha");
        assert_eq!(graph.nodes[0].tags, vec!["work"]);
        assert_eq!(
            graph.edges,
            vec![
                ("a.md".into(), "sub/b note.md".into()),
                ("sub/b note.md".into(), "a.md".into())
            ]
        );
    }

    #[test]
    fn pdfs_are_nodes_and_links_to_them_are_edges() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("notes");
        fs::create_dir_all(root.join("papers")).unwrap();
        fs::write(root.join("a.md"), "# Alpha\n[paper](papers/report.pdf) [wiki]([[report.pdf]])").unwrap();
        // Not UTF-8: never read as a note.
        fs::write(root.join("papers/report.pdf"), [0xff, 0xfe, 0x00]).unwrap();
        let graph = RootIndex::default().snapshot(&root).unwrap();
        assert_eq!(graph.nodes.len(), 2);
        assert_eq!(graph.nodes[1].path, "papers/report.pdf");
        assert_eq!(graph.nodes[1].title, "report.pdf");
        assert!(graph.nodes[1].tags.is_empty());
        assert_eq!(graph.edges, vec![("a.md".into(), "papers/report.pdf".into())]);
    }

    #[test]
    fn snapshots_follow_edits_moves_deletes_and_new_link_targets() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::write(root.join("a.md"), "# A\n[b](b.md)").unwrap();
        let mut index = RootIndex::default();
        assert!(index.snapshot(root).unwrap().edges.is_empty());
        fs::write(root.join("b.md"), "# B").unwrap();
        assert_eq!(index.snapshot(root).unwrap().edges.len(), 1);
        fs::rename(root.join("b.md"), root.join("c.md")).unwrap();
        fs::write(root.join("a.md"), "# Changed title\n[c](c.md)").unwrap();
        let graph = index.snapshot(root).unwrap();
        assert_eq!(graph.nodes[0].title, "Changed title");
        assert_eq!(graph.edges, vec![("a.md".into(), "c.md".into())]);
        fs::remove_file(root.join("a.md")).unwrap();
        assert!(index.snapshot(root).unwrap().edges.is_empty());
        assert_eq!(index.notes.len(), 1);
    }

    #[test]
    fn changing_roots_discards_the_previous_index() {
        let a = tempfile::tempdir().unwrap();
        let b = tempfile::tempdir().unwrap();
        fs::write(a.path().join("a.md"), "# A").unwrap();
        fs::write(b.path().join("b.md"), "# B").unwrap();
        let mut index = RootIndex::default();
        index.snapshot(a.path()).unwrap();
        let graph = index.snapshot(b.path()).unwrap();
        assert_eq!(
            graph
                .nodes
                .iter()
                .map(|n| n.path.as_str())
                .collect::<Vec<_>>(),
            ["b.md"]
        );
    }

    #[test]
    fn counts_unreadable_notes_and_still_graphs_the_rest() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::write(root.join("a.md"), "# A\n[b](b.md) [broken](broken.md)").unwrap();
        fs::write(root.join("b.md"), "# B").unwrap();
        // Not valid UTF-8, so it can't be read as a note.
        fs::write(root.join("broken.md"), [0xff, 0xfe, 0x00, 0x80]).unwrap();
        let graph = RootIndex::default().snapshot(root).unwrap();
        assert_eq!(graph.unreadable, 1);
        assert!(!graph.limited);
        assert_eq!(
            graph.nodes.iter().map(|n| n.path.as_str()).collect::<Vec<_>>(),
            ["a.md", "b.md"]
        );
        assert_eq!(graph.edges, vec![("a.md".into(), "b.md".into())]);
    }

    #[test]
    fn a_note_without_a_heading_is_titled_by_its_file_name_and_includes_nested_folders() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("deep/er")).unwrap();
        fs::write(root.join("deep/er/plain note.md"), "Just text, [up](../../top.md)").unwrap();
        fs::write(root.join("top.md"), "# Top").unwrap();
        let graph = RootIndex::default().snapshot(root).unwrap();
        let nested = graph.nodes.iter().find(|n| n.path == "deep/er/plain note.md").unwrap();
        assert_eq!(nested.title, "plain note");
        assert_eq!(graph.edges, vec![("deep/er/plain note.md".into(), "top.md".into())]);
    }

    #[test]
    fn missing_root_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        assert!(RootIndex::default().snapshot(&dir.path().join("gone")).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn excludes_symlinks_to_notes_outside_the_root() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("notes");
        fs::create_dir(&root).unwrap();
        fs::write(dir.path().join("secret.md"), "# Outside").unwrap();
        std::os::unix::fs::symlink(dir.path().join("secret.md"), root.join("alias.md")).unwrap();
        assert!(RootIndex::default()
            .snapshot(&root)
            .unwrap()
            .nodes
            .is_empty());
    }
}
