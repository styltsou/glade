# Glade — Feature Backlog

## Done

- [x] Open folders and single files in place; Home with pinned/recent folders and files
- [x] Format-preserving saves; frontmatter untouched except edited lines
- [x] Live reload of external changes with conflict choice
- [x] Relative markdown links, link rewriting on rename/move, backlinks
- [x] `[[wiki links]]` with aliases, workspace lookup, preserved syntax, backlinks and graph edges
- [x] Tabs and split views (per-pane tabs), restored per folder
- [x] Global graph tab with note search, folder/tag filters and WebGL rendering — [details](./graph-view.md)
- [x] Block handles, table controls, preview rail, collapsing breadcrumbs
- [x] Pinned notes and folders, tags, full-text search, command palette
- [x] Export to PDF / Markdown / PNG
- [x] Save web pages as notes, with linked pages of the same site — [details](./web-pages.md)
- [x] Links to sections (`#heading`, `note.md#heading`)
- [x] Light/dark themes, local Linux install with launcher icon
- [x] Kanban boards compatible with the Obsidian Kanban plugin — [details](./specs/kanban-boards.md)

## Next

- [ ] Prebuilt binaries / installers (macOS, Windows, Linux)
- [ ] Word count & reading time
- [ ] Focus mode — hide sidebar, center editor
- [ ] Note templates
- [ ] Daily notes and a calendar — [spec](./specs/daily-notes-and-calendar.md): daily notes are built; dates in Properties and the calendar are not
- [ ] Read-only git info (branch, dirty files in the tree)

## Later / exploratory

- [x] AI through ACP: initial Codex/Linux side chat, inline writing with Keep/Discard, attachments and AI settings — [implementation status and follow-ups](./specs/ai-assistance-acp.md)
- [ ] AI on all platforms with agents' own tools (the Zed route) — [plan](./specs/ai-native-agent-tools.md)
- [ ] Additional ACP providers and platforms; title suggestions and summaries
- [ ] Dictation via local speech-to-text
