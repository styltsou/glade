# Glade

> [!IMPORTANT]
> **Status**: This project is currently **under active development**. The `main` branch may contain incomplete features and minor bugs as it is the primary work-in-progress branch.

> [!NOTE]
> **Download** Glade for Windows and Linux from the [latest release](https://github.com/styltsou/glade/releases/latest), or see [Getting Started](#getting-started) below. Installed copies update themselves.

A fast, quiet markdown viewer and editor for the files you already have, built with [Tauri v2](https://tauri.app/), [React](https://react.dev/), and [Rust](https://www.rust-lang.org/).

## Overview

Glade opens markdown where it already lives — in a notes folder, inside a codebase, anywhere on disk — and gives you a clean way to read and edit it. Your files stay yours: Glade keeps its own bookkeeping (recent folders, pins, window state) in its app data directory and never writes anything into your folders except the `.md` files you edit.

- **Open anything**: Open a folder, or a single Markdown or PDF file. `glade .`, `glade notes/plan.md`, drag and drop, or "Open with Glade".
- **Files stay clean**: Saving only changes what you edited — untouched blocks, frontmatter keys, comments and formatting are written back byte for byte. Glade never adds ids, timestamps or other app-specific keys to your files on its own; a board you create gets the one property that marks it as a board.
- **Git-friendly**: Notes are plain files in ordinary folders, so use git however you like; Glade picks up external changes automatically. Glade does not sync for you.
- **Folders, not vaults**: Nothing to import or convert. Pin the folders you use and they appear on Home.
- **Markdown-native**: Write raw markdown or use the rich text toolbar — both produce the same clean output.

## Features

### ✍️ Editing

- **Rich Text Editing** — Powered by [TipTap 3](https://tiptap.dev/) with real-time markdown rendering, slash commands (`/`), and a floating bubble menu for quick formatting.
- **Math** — LaTeX is typeset with KaTeX: `$x^2$` inside a line, and `$$` blocks on their own. Type it as you would in Markdown, or pick **Math block** from the `/` menu. Click a formula (or select it and press Enter) to edit its source with a live preview. Prices such as `$5 and $10` stay text, and `\$` is always a plain dollar.
- **Kanban boards** — A Markdown file shown as columns of cards you can drag, with the pointer or the keyboard. Make one with **New board** in the command palette, or type `/kanban` in an empty note. Open a card for its title and description, with links, images and tickable checklists. The file is plain Markdown in the [Obsidian Kanban plugin](https://github.com/community-archive/obsidian-kanban)'s format, and only the lines you change are rewritten.
- **Mermaid Diagrams** — Write ```` ```mermaid ```` code blocks to render flowcharts, sequence diagrams, Gantt charts, and more. Click a diagram to open it full screen: it stays sharp at any zoom (wheel to zoom, drag to pan, double-click to fit), the code editor is one click away, and **PNG export** renders at 3×.
- **Tables** — Rounded, scrollable tables with hover controls: click or drag the bars at the right and bottom edge to add or remove columns and rows, and drag the grip above a column or beside a row to move it (arrow keys work too).
- **Block handles** — Hover any block, including list items and other nested blocks, for a `+` (click to add below, Alt-click to add above) and a grip to drag it to a new place.
- **Preview rail** — Long notes get a slim rail of heading marks on the left edge; hover it for a clickable outline, or click a mark to jump to that section.
- **Task / Checkbox Lists** — Checkable to-do items within your notes.
- **Code Blocks** — Syntax-highlighted code blocks (all languages via `lowlight`) with a language label and one-click copy button.
- **Images & Links** — Embed images inline. Images on consecutive lines show as a grid: drop or pick several at once, or drag one beside another. The file stays plain Markdown. Pictures added in Obsidian (`![[photo.png]]`, also with a size as in `![[photo.png|300]]`) are shown too, found by name anywhere in the folder, and stay written that way. Add hyperlinks with click-to-navigate in read mode.
- **Formatting** — Bold, italic, strikethrough, underline, inline code, blockquotes, and horizontal rules.
- **Markdown Shortcuts** — Paste rich text as clean markdown automatically.

### 🔍 Navigation & Discovery

- **File Tree** — Collapsible, hierarchical sidebar with drag-and-drop reorganization. Click a folder to expand or collapse it; double-click it to open its overview.
- **Table of Contents** — Auto-generated from headings (H1–H4), clickable with scroll tracking.
- **Full-Text Search** — Blazing fast search across all notes, powered by the Rust backend.
- **Find & Replace** — `Cmd/Ctrl+F` with support for case-sensitive, whole-word, and regex matching.
- **Command Palette** — `Cmd/Ctrl+K` searches notes, boards and PDF names, with the files you last opened in the folder first. Words match in any order, title matches come before folder, tag and text ones, and an icon marks notes, boards and PDFs (longer queries also search the text of notes and boards). `type:pdf`, `type:board` or `type:note` shows only that kind of file, and `tag:work` only files with that tag; `Tab` switches to grouped actions with their shortcuts, `Backspace` on an empty query switches back. `Cmd/Ctrl+Enter` opens a note in a new tab, `Alt+Enter` beside the current one.
- **@-Mentions** — Type `@` to search and link any note; click mentions in read mode to navigate.
- **Breadcrumbs** — `Folder > Note` path at the top of the editor; loose files show their real path as a read-only trail, with their folder and repository root in the file's menu.
- **Home** — A keyboard-first start screen listing pinned folders, recent folders and recent files (`Cmd/Ctrl+Shift+H`); `Cmd/Ctrl+O` switches between them.
- **Backlinks** — A "Linked from" list under each note shows which notes link to it.
- **PDF viewer** — PDFs appear alongside notes in folders and open in tabs or split panes. Read, search, select text, navigate pages and zoom, or turn one into a Markdown note, using [EmbedPDF](https://www.embedpdf.com/docs/viewer/react/quick-start). Settings → Notes → **Show PDFs** hides them from lists and search. See [PDF support and validation](./docs/pdf-viewer.md).
- **Graph view** — One global graph tab for the opened folder. Open it from the sidebar graph button or the **Open graph** action; search notes, filter by folder or tag, and click a node to open its note. Positions and zoom survive tab switches. See [graph behavior and validation](./docs/graph-view.md).
- **Daily notes** — **Today's daily note** (`Cmd/Ctrl+Shift+D`) opens a note named after the day, and makes it if needed. Pick its folder, date format and template per folder in Settings → Notes; a folder set up for daily notes in Obsidian works as it is. One you leave untouched is removed again.
- **Calendar** — **Open calendar** shows a month with your daily notes and every note that has a `date` property. Click a day to open or start its note, and drag a note to change its date. See [daily notes and calendar](./docs/specs/daily-notes-and-calendar.md).
- **Links** — `@` inserts standard relative markdown links (`[API](../reference/api.md)`) that work on GitHub too. Links to files outside the open folder are marked ↗ and open as loose files; broken links offer to create the file; renaming or moving a note offers to update links to it.
- **Section links** — `#a-heading`, `other.md#a-heading` and `[[Other#A heading]]` scroll to that heading. Headings are named the way GitHub names them.
- **Save web pages** — Paste a web address into an empty note and Glade offers to turn the note into that page, or run **Save web page as a note** from the command palette. The article is saved as Markdown with its images, and you can include other pages it links to on the same site.
- **Wiki links** — Type `[[` to open the note picker. Choosing a note inserts a wiki link with the note title as its label, such as `[[../reference/api.md|API Guide]]`. Existing, typed and pasted wiki links retain their syntax. Names resolve beside the current note, then from the open folder, then by a unique matching path suffix; use `./` or `../` for an explicit relative path. Backlinks, outgoing links, the graph and rename/move updates include wiki links in the note body. `[[Note#Heading]]` opens the note at that heading. `![[embeds]]` remain literal text.
- **Properties** — Frontmatter is shown above the title (collapsible). Choose **Text**, **List** or **Date** when adding a property, and click a property's name to rename it. Type `[[` in a property value or a list's **Add…** field to pick a note. Wiki links and standard Markdown links in text and list values are clickable.
- **Live files** — Changes made by other programs (git, editors, sync tools) show up automatically; unsaved edits get a "Keep mine / Load theirs" choice instead of being overwritten.

### 🗂️ Organization

- **Tagging System** — YAML frontmatter-based tags with auto-complete, popularity ranking, and click-to-filter (AND-combinable).
- **Pinned Notes and Folders** — Pin important notes, and folders inside the open one, to a dedicated section at the top of the sidebar.
- **Folders on Home** — Pin the folders you open to keep them on the Home screen; every opened folder gets the same features, pinned or not.
- **Tabs & split views** — Compact tabs live in the window bar, one row per pane, with up to two panes. Each note and folder overview is open at most once: opening it again focuses its tab, in whichever pane it is. `Cmd/Ctrl+\` moves the current tab into a new pane beside it. Click a note to open it in the current tab; Ctrl/Cmd-click or middle-click opens a new tab; Alt-click opens it in the other pane. The same keys open a folder from the sidebar, where a click expands it and a double-click opens it in the current tab. Tabs open and close like a browser's and are restored per folder. Drag a tab, or a note or folder from the sidebar, onto a tab bar to place it, onto a pane to open it there, or onto the left or right edge of a single pane to split; Esc cancels a drag. `Ctrl/Cmd+T` new tab, `Ctrl/Cmd+W` close, `Ctrl/Cmd+Tab` cycle, `Ctrl/Cmd+1–9` jump. Right-click a tab to split, move it to the other pane, or close the others.
- **Read/Edit Mode** — Toggle per-note between editable rich text and read-only view (`Cmd/Ctrl+E`).
- **Raw Markdown Mode** — Switch to a CodeMirror-based raw editor with syntax highlighting (`Cmd/Ctrl+Shift+R`).
- **Titles and file names** — The title is the note's first H1; click it to edit. A new note's file takes its name from the first title you give it, and later title edits never move it. Rename the file itself with F2, the sidebar menu or the file name in the breadcrumb.

### 💾 Storage & Portability

- **Local-First** — Your notes are plain `.md` files wherever you keep them. No proprietary format, no lock-in.
- **Safe deletes** — Deleting a note moves it to the system trash.
- **Folder sync** — Keep a folder the same on several computers through your own Google Drive or Dropbox: optional, per folder, last change wins. It uses [your own keys](./docs/folder-sync-setup.md), which are free; you can hand that guide to an AI agent.
- **Copy as Markdown** — Copy a note to the clipboard as clean Markdown, without its YAML frontmatter.

### 🎨 Appearance

- **Themes** — Glade (neutral with a cobalt blue accent, the default), Monochrome, Vercel, Linear, Claude, Vesper, Tokyo Night, Catppuccin, Gruvbox, Everforest and Rosé Pine, each in light and dark (Tokyo Night uses Day/Night, Catppuccin Latte/Mocha), or following the system. All meet WCAG AA contrast. `Cmd/Ctrl+,` opens a theme picker in the command palette that previews each theme as you move through it, and `Cmd/Ctrl+Shift+,` picks light, dark or system the same way; Settings → Appearance has the same choices. Settings is in the main menu, at the top left of the window.
- **Resizable Panels** — Sidebar, tag panel, pinned section, and table of contents are all resizable and collapsible.

### ⚡ Performance

- Zero-latency navigation with background note prefetching on hover, in-memory caching, scroll position restoration, and optimistic UI updates (rename, move, pin, tag changes apply instantly with rollback on error).

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Cmd/Ctrl + K` (or `P`) | Command palette — search notes; `Tab` switches to actions |
| `Cmd/Ctrl + N` | New note |
| `Cmd/Ctrl + Shift + N` | New folder |
| `Cmd/Ctrl + Shift + D` | Today's daily note |
| `Cmd/Ctrl + D` | Delete note / folder |
| `Cmd/Ctrl + F` | Find in note |
| `Cmd/Ctrl + H` | Find & Replace |
| `Cmd/Ctrl + E` | Toggle read / edit mode |
| `Cmd/Ctrl + Shift + R` | Toggle raw markdown mode |
| `Cmd/Ctrl + Shift + T` | Toggle table of contents |
| `Cmd/Ctrl + B` | Toggle sidebar |
| `Cmd/Ctrl + T` / `W` | New tab / close tab |
| `Cmd/Ctrl + \` | Split right |
| `Cmd/Ctrl + Tab`, `Cmd/Ctrl + 1–9` | Cycle / jump to tabs |
| `Cmd/Ctrl + O` | Show recent folders and files |
| `Cmd/Ctrl + Shift + O` / `Alt + O` | Open folder / open a file |
| `Cmd/Ctrl + Shift + H` | Home |
| `Cmd/Ctrl + ,` | Change theme |
| `Cmd/Ctrl + Shift + ,` | Light, dark or system |
| `Cmd/Ctrl + S` | Save note |
| `Alt + C` | Search: case-sensitive toggle |
| `Alt + W` | Search: whole-word toggle |
| `Alt + R` | Search: regex toggle |

## Command Line

`glade notes/` opens a folder, note or PDF. These run in the terminal, without opening a window:

| Command | What it does |
|---|---|
| `glade mv old.md new.md` | Moves or renames notes, folders or images, and updates the links to and from them |
| `glade backlinks note.md` | Lists the notes that link to a file |
| `glade check` | Lists broken links in the current folder |

See [Command line](docs/command-line.md) for the details.

## How It Works (Architecture)

Glade leverages the power of **Tauri v2** to combine a performant Rust backend with a flexible React frontend.

- **Frontend**: Built with React 18, Tailwind CSS v4, and Shadcn/ui for a premium, responsive interface.
- **Backend**: Rust handles the heavy lifting—filesystem operations, folder scanning, file watching, link resolution, and full-text search.
- **Local-First**: Notes are standard `.md` files wherever you keep them. App state lives in Glade's own config directory (`~/.config/glade` on Linux), keyed by folder path.
- **No sync layer**: Version control and sync are left to the tools you already use (git, Syncthing, a cloud drive).

---

## Getting Started

### Windows

1. Download `Glade_<version>_x64-setup.exe` from the [latest release](https://github.com/styltsou/glade/releases/latest).
2. Run it. Glade isn't code-signed, so Windows shows "Windows protected your PC": click **More info → Run anyway**. (Your browser may also ask whether to keep the download.)
3. Glade appears in the Start menu, and `.md` files can be opened with it.

**Updates:** Glade checks for a new release when it starts, downloads it in the background, and shows **Glade X.Y.Z is ready** with a **Restart** button.

### Linux

```bash
curl -fsSL https://raw.githubusercontent.com/styltsou/glade/main/scripts/install.sh | sh
```

This installs Glade for your user only (no sudo): the AppImage in `~/.local/lib/glade`, a `glade` command in `~/.local/bin`, and a launcher entry and icons under `~/.local/share`. The icon is light by default; switch to the dark one in Settings → Appearance → App icon.

**Updates:** Glade updates itself the same way as on Windows. Running the command again also installs the latest release.

AppImages need FUSE 2; the script tells you if it's missing (`sudo apt install libfuse2t64` on Ubuntu 24.04, `libfuse2` on 22.04). A `.deb` is also attached to each release, but it doesn't update itself.

To uninstall, delete `~/.local/lib/glade`, `~/.local/bin/glade`, `~/.local/share/applications/glade.desktop` and `~/.local/share/icons/hicolor/*/apps/glade.*`.

### Build from source

To try the newest AI features without waiting for a release, follow [Try the latest Glade](docs/try-latest.md). It covers installed local builds for Linux and Windows, enabling AI, and rebuilding after source updates.

#### Windows: build and install

Takes about 15 minutes the first time, most of it downloads and the first compile.

**1. Install the tools** (once):

- **Microsoft C++ Build Tools**: download from <https://visualstudio.microsoft.com/visual-cpp-build-tools/>, run it, tick **"Desktop development with C++"**, and install.
- **Rust**: download and run `rustup-init.exe` from <https://rustup.rs>, and accept the defaults (press Enter).
- **Bun**: open **PowerShell** and run:
  ```powershell
  powershell -c "irm bun.sh/install.ps1 | iex"
  ```
- **Git**: <https://git-scm.com/download/win> (defaults are fine). Or skip Git and use **Code → Download ZIP** on the GitHub page, then unzip it.

WebView2, which Glade uses to draw its window, is already part of Windows 10 and 11.

**2. Build the installer.** Close and reopen PowerShell (so it sees the new tools), then:

```powershell
git clone https://github.com/styltsou/glade.git
cd glade
bun install
bun run tauri build --bundles nsis
```

**3. Install.** The installer is created at:

```text
src-tauri\target\release\bundle\nsis\Glade_<version>_x64-setup.exe
```

Run it. Windows will warn that the app is from an unknown publisher (it isn't code-signed): click **More info → Run anyway**. Glade then appears in the Start menu, and `.md` files can be opened with it.

**Updating:** in the `glade` folder run `git pull`, then the same `bun install` and `bun run tauri build --bundles nsis`, and run the new installer. It replaces the old version. A self-built copy also updates itself from GitHub Releases.

If the build fails with `link.exe not found`, the C++ Build Tools are missing the "Desktop development with C++" workload. If `bun` or `cargo` is not found, open a new PowerShell window.

#### Linux: install a local build (no sudo)

Needs [Rust](https://www.rust-lang.org/tools/install), [Bun](https://bun.sh/) and the [Tauri system packages](https://v2.tauri.app/start/prerequisites/#linux). Then:

```bash
bun install
bun run install:local
```

This builds the release binary and installs `glade`, a launcher entry and icons under `~/.local`. The icon is light by default; switch to the dark one in Settings → Appearance → App icon. Run it again after changing the app to update the installed version. Use `bun run install:local -- --skip-build` to reinstall the last build. AI assistance is left out of production builds; add `VITE_GLADE_AI=1` before the command to include it. A local build doesn't update itself; running the `curl … | sh` installer above replaces it with the release AppImage.

### Development

```bash
bun install
bun tauri dev
```

## Releasing

Each `v*` tag pushed to GitHub runs [`.github/workflows/release.yml`](.github/workflows/release.yml), which builds the Windows installer, the AppImage and the `.deb`, and publishes them as a GitHub Release together with `latest.json`, the manifest installed copies check for updates. Updates are signed; installed copies only accept updates signed with the project's key.

**Once:** create the signing key (it asks for a password) and register it:

```bash
bun tauri signer generate -w ~/.tauri/glade.key
```

1. Put the contents of `~/.tauri/glade.key.pub` in `plugins.updater.pubkey` in [`src-tauri/tauri.conf.json`](src-tauri/tauri.conf.json) and commit it.
2. In the GitHub repository, under **Settings → Secrets and variables → Actions**, add `TAURI_SIGNING_PRIVATE_KEY` (the contents of `~/.tauri/glade.key`) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

Keep the key and password safe: without them, installed copies can't verify any future update.

**Each release:** with a clean working tree,

```bash
scripts/release.sh 0.2.0
```

```bash
git push --follow-tags
```

The script sets the version in `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `Cargo.lock`, commits, and tags `v0.2.0`; pushing the tag starts the build. The signed update files come from [`src-tauri/tauri.release.conf.json`](src-tauri/tauri.release.conf.json), which only the workflow uses, so local builds don't need the key.

## Roadmap

### 📦 Distribution

- [x] **Prebuilt binaries** — Windows installer and Linux AppImage on GitHub Releases, with automatic updates.
- [ ] **macOS build** — Needs code signing and notarization.

### 🔗 Linking & Discovery

- [x] **Wiki-style links** — Type `[[` to pick a note and save a wiki link with the note title as its label.
- [ ] **Read-only git info** — Branch and changed files in the tree, without owning sync.
- [x] **Graph view** — Global note relationship graph, with folder/tag filters.

### 🤖 AI through ACP

AI assistance is not in release builds yet. It is moving to agents working with their own tools, as in Zed, which also removes the Linux-only requirement: see the [plan](./docs/specs/ai-native-agent-tools.md). It is on in development (`bun run tauri dev`) and in builds made with `VITE_GLADE_AI=1`, for example `VITE_GLADE_AI=1 bun run install:local`.

- [x] **Codex/Linux preview** — Sidebar chat, `@note` and text-file attachments, inline writing and selection rewriting with Keep/Discard. `Cmd/Ctrl+Shift+J` opens chat; `Cmd/Ctrl+J` asks about a selection.
- [x] **AI settings** — Settings → AI detects agents, installs their adapters and helps with sign-in. The composer offers advertised models and effort levels. Agents use their own permissions; Linux Landlock is not required. See [setup and implementation status](./docs/specs/ai-assistance-acp.md).
- [ ] **More live verification** — Codex and OpenCode have partial Linux coverage. Claude Code, Gemini CLI, Windows and macOS remain live-unverified; see the [progress record](./docs/ai-progress.md).
- [ ] **Automatic title generation** — Suggest a title based on note content.
- [ ] **Note summaries** — Generate summaries stored in frontmatter.

### 🧩 Editor & UX

- [ ] **Focus mode** — Hide sidebar, center editor, dim surroundings.
- [ ] **Note templates** — Starter templates on new note creation.
- [ ] **Word count & reading time** — Shown with the note.

For the full list, see the **[Feature Backlog](./docs/feature-backlog.md)**.

## Technical Documentation

For a deeper dive into the architecture and technical decisions, check out the **[docs/](./docs/README.md)** directory.

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Desktop Shell | Tauri v2 |
| Frontend | React 18 + TypeScript + Vite |
| Editor | TipTap 3 (ProseMirror) |
| Styling | Tailwind CSS v4 + Shadcn/ui |
| State | Zustand |
| Backend | Rust (2021 edition) |

## License

MIT
