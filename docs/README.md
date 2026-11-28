# Glade Documentation

Glade is a viewer and editor for markdown files that already exist on disk. Files are the source of truth; Glade only keeps its own bookkeeping elsewhere.

## Core documentation

- **[PRD](./PRD.md)** — What Glade is, the file-first pivot, features and scope.
- **[Architecture Overview](./architecture_overview.md)** — How Tauri, Rust and React fit together, and how saving keeps files clean.
- **[Technical Decisions](./technical_decisions.md)** — Why the stack and patterns were chosen.

## Project management

- **[Feature Backlog](./feature-backlog.md)** — What's done and what's next.
- **[Known Issues](./known_issues.md)** — Deferred items.

## Specifications

- **[Note Export](./specs/note-export.md)** — Export to PDF, Markdown and PNG.
- **[AI assistance through ACP](./specs/ai-assistance-acp.md)** — Current Codex/Linux implementation, setup, inline writing and side-chat UX, architecture and follow-ups.
- Change proposals and specs live in `openspec/` (see `openspec/changes/file-first-folders/` for the pivot).
