# Glade Documentation

Glade is a viewer and editor for markdown files that already exist on disk. Files are the source of truth; Glade only keeps its own bookkeeping elsewhere.

## Core documentation

- **[PRD](./PRD.md)** — What Glade is, the file-first pivot, features and scope.
- **[Architecture Overview](./architecture_overview.md)** — How Tauri, Rust and React fit together, and how saving keeps files clean.
- **[UX rules](./ux-rules.md)** — Where new notes go and how things open, the same everywhere in the app.
- **[File Watching](./file-watching.md)** — Which views refresh after disk changes, editor conflicts, the no-watcher fallback and validation.
- **[Get Keys for Folder Sync](./folder-sync-setup.md)** — Registering an app with Google or Dropbox and entering its keys, written for an agent with a browser to follow; building Glade with keys, and what to check.
- **[Command Line](./command-line.md)** — Moving notes without breaking links, backlinks and broken links from the terminal.
- **[PDF Viewer](./pdf-viewer.md)** — PDF discovery, read-only tabs and panes, library integration, and validation.
- **[Graph View](./graph-view.md)** — Global graph behavior, rendering and layout, caching, and validation.
- **[Agents work with their own tools](./specs/ai-native-agent-tools.md)** — Planned: how AI will change files the way it does in Zed, and why.
- **[AI and file watching: architecture and review](./ai-and-file-watching-review.md)** — How AI assistance and file watching work, review findings and fixes, and known trade-offs.
- **[Technical Decisions](./technical_decisions.md)** — Why the stack and patterns were chosen.

## Project management

- **[Feature Backlog](./feature-backlog.md)** — What's done and what's next.
- **[Known Issues](./known_issues.md)** — Deferred items.
- **[Manual review](./manual-review.md)** — Images, boards, narrow windows and the calendar, to try by hand in the desktop app.
- **[AI Feature Progress](./ai-progress.md)** — Implemented AI features, latest checks, remaining work and dated handoffs.

## Specifications

- **[Note Export](./specs/note-export.md)** — Export to PDF and Markdown. Removed.
- **[Folder sync](./specs/folder-sync.md)** — Keeping a folder the same on several computers through Google Drive or Dropbox; adding other services.
- **[Kanban boards](./specs/kanban-boards.md)** — Markdown files shown as boards you can drag, in the Obsidian Kanban plugin's format; what is left to check.
- **[Daily notes and calendar](./specs/daily-notes-and-calendar.md)** — A note for each day, and a month view of the notes that have a date.
- **[AI assistance through ACP](./specs/ai-assistance-acp.md)** — Current Linux agent integrations, setup, inline writing and side chat, architecture and future proposals.
- **[Changed since you last read](./specs/change-review.md)** — Proposed: mark and show what others changed in your notes.
- **[Hand a card to an agent](./specs/board-agent-handoff.md)** — Proposed: send a board card to an agent.
- **[Agent files view](./specs/agent-files-view.md)** — Planned: see the skills and instructions agents read in a folder.
- Change proposals and specs live in `openspec/` (see `openspec/changes/file-first-folders/` for the pivot).
