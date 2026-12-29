# Glade Documentation

Glade is a viewer and editor for markdown files that already exist on disk. Files are the source of truth; Glade only keeps its own bookkeeping elsewhere.

## Core documentation

- **[PRD](./PRD.md)** — What Glade is, the file-first pivot, features and scope.
- **[Architecture Overview](./architecture_overview.md)** — How Tauri, Rust and React fit together, and how saving keeps files clean.
- **[File Watching](./file-watching.md)** — Which views refresh after disk changes, editor conflicts, the no-watcher fallback and validation.
- **[Command Line](./command-line.md)** — Moving notes without breaking links, backlinks and broken links from the terminal.
- **[PDF Viewer](./pdf-viewer.md)** — PDF discovery, read-only tabs and panes, library integration, and validation.
- **[Graph View](./graph-view.md)** — Global graph behavior, rendering and layout, caching, and validation.
- **[Agents work with their own tools](./specs/ai-native-agent-tools.md)** — Planned: how AI will change files the way it does in Zed, and why.
- **[AI and file watching: architecture and review](./ai-and-file-watching-review.md)** — How AI assistance and file watching work, review findings and fixes, and known trade-offs.
- **[Technical Decisions](./technical_decisions.md)** — Why the stack and patterns were chosen.

## Project management

- **[Feature Backlog](./feature-backlog.md)** — What's done and what's next.
- **[Known Issues](./known_issues.md)** — Deferred items.
- **[Manual review](./manual-review.md)** — Images and boards, to try by hand in the desktop app.
- **[AI Feature Progress](./ai-progress.md)** — Implemented AI features, latest checks, remaining work and dated handoffs.

## Specifications

- **[Note Export](./specs/note-export.md)** — Export to PDF and Markdown. Removed.
- **[Kanban boards](./specs/kanban-boards.md)** — Markdown files shown as boards you can drag, in the Obsidian Kanban plugin's format; what is left to check.
- **[AI assistance through ACP](./specs/ai-assistance-acp.md)** — Current Linux agent integrations, setup, inline writing and side chat, architecture and future proposals.
- Change proposals and specs live in `openspec/` (see `openspec/changes/file-first-folders/` for the pivot).
