# File watching and live refresh

Updated: 2026-11-28.

Glade watches the open folder recursively. A loose-file window watches its parent directory for changes to that file. The watcher refreshes data in memory; it does not perform cloud sync or copy notes into an app-managed store.

## What refreshes

| Data | How changes reach it |
| --- | --- |
| Sidebar tree, note names, tags and mention suggestions | Invalidate backend tree/tag caches before notifying the window, then reload the tree and tags. |
| Folder and pinned-note cards; recent-file existence | Reload the card lists and Home data. |
| Cached background notes and previews | Drop outdated cache entries; fetch fresh content when needed. |
| Visible note body, title, properties and raw Markdown | Reload clean editors in place. Both panes receive their own file events, including events delivered in one batch. |
| Notes with unsaved edits | Block autosave immediately and show the existing conflict choices. A reload that finishes after typing started cannot overwrite it. An unrelated file change does not create a false conflict. |
| Backlinks and outgoing-link titles | Requery on the workspace's file-change version, even when the displayed note's own timestamp did not change. |
| Missing/local link styling | Expire classification results and recheck without requiring an edit to the source note. Ignore obsolete in-flight results. |
| Local images | Reload the rendered image URL on file changes. Keep the original Markdown image path and document unchanged. Remote images are unchanged. |
| Open full-text search | Rerun the current query. Discard results from older queries, old workspaces or earlier file-change versions. |

Reads, previews, lists and note reloads reject results superseded by another workspace or filesystem update. Frontend file-change versions reset consumers, while per-path event records keep a burst from losing changes to the other pane.

## Renames and moves by other programs

The watcher pairs both sides of a rename into one `external-move` event, with paths relative to the folder. This covers renames from a terminal, the file manager or git. Glade then follows the move as it follows its own:

- **Tabs and editors:** open tabs, editors and per-note state (edit mode, scroll position, contents panel) move to the new path. An editor's unsaved text goes with it.
- **No write-back:** nothing is saved to the old path first, which would recreate the old file.
- **Chats:** chats, attachments and references follow.

Some cases are not followed:

- **Glade's own moves:** Glade records them, so they aren't reported back.
- **Ignored places:** moves into or out of ignored places are treated as a deletion or a new file.
- **Other files:** only Markdown files and folders are followed.
- **Links:** links inside other notes aren't rewritten after an outside rename. That is left to whichever tool made it; [`glade mv`](./command-line.md) does it.
- **Single-file windows:** renames are followed in folder windows only, not in a window showing one file.

## App writes and filesystem rules

Actual Glade writes are recorded separately from reads, so a preview reading a changed file cannot suppress the external event that should reach its editor.

Glade's own saves cause no watcher event at all: no rescan, no conflict, no reloads. The app already knows what it wrote. A save bumps `savedVersion`, which backlinks follow (a link just added in the other pane). A save that changes a note's tags updates that note's sidebar entry and the tag list only.

Images and other non-note files send a lighter `assets-changed` event. It updates only local image URLs and link styling, without rescanning the folder. Note changes never change image URLs.

Each changed note arrives as its own `external-change` event. Events within 30 ms are applied together, so a git checkout of many files costs one render and one round of reloads.

The folder scan and the watcher skip hidden paths (anything starting with a dot, such as `.git`, `.obsidian` or `.trash`) and the tool folders `node_modules` and `target`, whose thousands of README files are not notes. Ignore files (`.gitignore`, `.ignore`, global git excludes) are not honored: people ignore folders like `drafts/` or `private/` to keep them out of a repository, not out of their notes.

The sidebar tree can still leave out a note that is open, for example one in a hidden folder opened through a link, or one past the 20,000-note scan cap. An open note the tree doesn't list is checked on disk before Glade calls it deleted.

If watching fails at startup or reports a runtime error, Glade checks for changes when its window is focused or shown again. Each check forces one fresh backend scan and checks the open note. There is no polling: nothing runs while Glade is in the background.

## Validation and scope

Tests cover a real OS watcher, cache invalidation, preview reads, app writes, non-Markdown targets, both panes changing together, body/metadata reloads, typing during reload, conflict resolution, links, images, and search refresh. See [AI progress](ai-progress.md) for dated test results and handoffs.

Watching covers the opened scope. Linked files outside that scope are not monitored automatically. New source changes reach the desktop after rebuilding and restarting Glade; tests do not mean an older installed executable has been updated.
