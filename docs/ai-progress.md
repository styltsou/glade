# AI feature progress

Last updated: 2026-11-29.

This is the implementation checklist and handoff record for Glade's AI features. The [ACP specification](specs/ai-assistance-acp.md) holds design details and future proposals. A proposal in that file does not mean the feature ships.

## Implemented in the working tree

- [x] Release gate: AI is on in development builds and builds made with `VITE_GLADE_AI=1`, and left out of other production builds, including the GitHub release workflow (`src/lib/features.ts`).
- [x] ACP service with Codex, Claude Code, OpenCode and Gemini CLI integrations; detection, registry installation, agent selection and sign-in flows.
- [x] Linux sandbox with explicit note snapshots and denied native tool permissions.
- [x] Resizable side chat, streamed answers, Stop and New chat.
- [x] Current unsaved note, `@` note/folder attachments and explicitly selected text files as context.
- [x] Warm agent process and conversation sessions for follow-up messages.
- [x] Inline Ask AI / Write with AI with separate preview, Keep/Discard and stale-result protection.
- [x] Saved chats in app data, per-folder/file history, generated chat titles, deletion, Clear all and migration from older window storage.
- [x] Chat note edits through exact SEARCH/REPLACE response blocks.
- [x] Apply each completed pair while the answer streams; keep completed changes after Stop, truncation or an agent error. Unfinished pairs do not apply.
- [x] Rename note titles, file names and folders through the app's actions, after a complete answer.
- [x] Automatic note-link updates for chat file/folder renames, including links inserted through note `@` mentions. Renames wait for those updates.
- [x] Open tabs, pending chat attachments, clickable chat context references, edit-summary links and saved chat references follow file/folder moves, including Undo/Redo.
- [x] A loose file's chat and history follow its new file path.
- [x] Chat Undo/Redo reverses changes in order, handles chained folder/file/title renames, preserves file extensions, and skips text changed since.
- [x] Title Undo preserves the original heading formatting or removes a heading that the rename inserted. Automatic naming of an untitled file is tracked separately.
- [x] Late chunks from a chat that was left cannot start new edits; switching workspaces blocks further changes from the old turn.
- [x] File changes refresh the sidebar, tags, cards, note caches, both visible editors, references, link styling, local images and open search. Unsaved note content is protected, and outdated reads cannot restore an old cache entry.
- [x] Note identity stays the file path; no IDs are written into notes. Renames and moves made by another program are followed like Glade's own. The watcher reports a rename as one `external-move` event, and open tabs, editors (with unsaved text), per-note state, chats and references follow it without writing the old path back. Glade's own moves are not reported twice. Links inside other notes are left as they are for outside renames.
- [x] Chat reference pills and "Edited" lines show a note's current title. Rename lines keep the names they had, and message text stays as written. A reference to a note or folder no longer in the folder stays visible, struck through and not clickable.
- [x] Chat actions to move notes and folders into another folder and to delete them (to the system trash), alongside renames.
- [x] Approval before renaming files or folders, moving and deleting: Allow once, Allow for this chat, Always allow (revocable in Settings → AI), or Don't allow. One card per answer lists every action. Text edits and title changes need no approval. Stop, or leaving the chat, counts as no. After a restart, an unanswered card shows as expired and nothing in it runs.
- [x] Undo/Redo for moves (back from wherever the item is now) and deletes (restored from the system trash, never over a newer file with that name).
- [x] Lightweight file watching:
  - Glade's own saves cause no rescan; backlinks follow `savedVersion`, and tag changes update one sidebar entry.
  - Images reload only when non-note files change (`assets-changed`).
  - Bursts of changes are applied together.
  - The no-watcher fallback checks on window focus, with no polling.
- [x] Notes in hidden folders (or past the scan cap) are no longer called deleted because the sidebar tree leaves them out. Both refresh and chat references check disk.
- [x] The folder scan and watcher no longer honor `.gitignore` or other ignore files; they skip only hidden paths, `node_modules` and `target`.

These checkboxes describe source code present now, not an installed desktop release or live verification of every agent.

## Latest verification — 2026-11-28

| Check | Result |
| --- | --- |
| Release gate (2026-11-29): full frontend suite with AI off-state tests | 814 passed |
| Release gate (2026-11-29): production builds without / with `VITE_GLADE_AI=1` | "Write with AI" absent / present in the bundle |
| TypeScript typecheck | Passed |
| Full frontend suite (after the review fixes) | 759 passed |
| Full Rust suite (after dropping `.gitignore`, 2026-11-29) | 126 passed; 6 live/benchmark tests intentionally ignored |
| Folder tree rebuild, 5,000 notes, debug build | About 475 ms; this used to run after every autosave and now doesn't |
| Real filesystem watcher pairs a rename into one followed move (Linux inotify) | Passed |
| Restore from the real system trash, refusing to overwrite a newer file | Passed |
| Approval flow: once, this chat, always + revoke, deny, Stop as deny, Undo of move and delete | Passed (store and component tests) |
| Live authenticated AI edit/rename in the desktop app | Not run in this pass |

The previous implementation record reports live Codex/OpenCode checks. Claude Code and Gemini CLI have launch/authentication test coverage; that is not equivalent to a live end-to-end provider check.

## Remaining work

- [ ] Live desktop check: edit a linked note, rename its title/file/parent folder, follow inbound and outbound links and chat references, then Undo/Redo and reopen saved history.
- [ ] Live end-to-end checks for Claude Code and Gemini CLI.
- [ ] Equivalent sandbox support and validation for platforms beyond Linux.
- [ ] Tool-based note discovery (`list_folder`, `search_notes`, `read_note`) instead of attached snapshots only.
- [ ] Tool-based creation, properties/tags and folder creation.
- [ ] Live desktop check of the approval card and of a rename made in a terminal while the note is open with unsaved text.
- [ ] Live desktop check of typing in a large folder (no rescans after saves) and of a note opened from a hidden folder.
- [ ] Rich activity messages, plan checklists and review diffs for the wider agentic workflow.
- [ ] Native provider-session restoration after process/app restart.
- [ ] Negotiate ACP steering and notify active turns when relevant attached notes change. Use supported adapters' extension and retain a fallback for unsupported versions; this capability check is researched below, not implemented in Glade yet.

Current limits: attached external files are reference-only; only attached notes and folders containing them can be renamed, moved or deleted. Restoring a deleted item needs the freedesktop trash (Linux) or Windows. Outside renames are followed in folder windows, not in a window showing a single file. Approval applies to all actions in one answer at once. Chat Undo keeps source snapshots up to 200,000 characters per change. If text no longer matches its recorded state, Undo leaves it alone. Links in notes outside the open folder are outside the existing link-update scan. Historical answer prose remains as written; stored reference paths follow renames.

## Change log

### 2026-11-29 — keep AI out of release builds

AI isn't ready to release, so one build-time switch (`AI_ENABLED` in `src/lib/features.ts`) hides it. It is on in development (Vite's `DEV`, which also covers the test suite) and when `VITE_GLADE_AI=1` is set for a production build; otherwise every entry point is gone: the side dock and its title-bar toggle, Ctrl/Cmd+J and Ctrl/Cmd+Shift+J, the selection bubble's Ask AI, the `/` Write with AI item, the palette command, the shortcuts list, Settings → AI (the dialog drops its tabs) and the onboarding agent picker. The store also refuses to open the panel and ignores a panel saved as open, so it never reserves space. The Rust commands remain but nothing calls them. Tests: the off state hides each of these and keeps the panel closed after rehydrating `open: true`; the same tests fail with the flag on. Not checked in an installed release build.

### 2026-11-29 — stop honoring `.gitignore`

The folder scan used the `ignore` crate's standard filters, so `.gitignore`, `.ignore` and global git excludes hid notes. People ignore folders like `drafts/` or `private/` to keep them out of a repository, and Glade silently hid those notes. The scan now uses only the hidden-path filter plus the `.git`, `node_modules` and `target` skips. The watcher no longer loads or reloads ignore rules, and a `.gitignore` edit no longer triggers a rescan. Tests: the scan lists notes that `.gitignore` and `.ignore` exclude but not `.obsidian`; the watcher skips hidden and tool folders and reports a note in a git-ignored folder. Not live-checked in the desktop app.

### 2026-11-28 — review of the file-watching and refresh work; performance fixes

A review of the live-refresh work found seven problems, all confirmed by a failing test, a measurement or code reading, and all now fixed with regression tests. Details and trade-offs are in [AI and file watching: architecture and review](ai-and-file-watching-review.md).

- **Hidden-folder notes:** an open note in a hidden or git-ignored folder was marked deleted on every refresh, which stopped its autosave after the first edit. Open notes the tree doesn't list are now checked on disk (`paths_exist`).
- **Rescans on save:** every autosave caused a full folder rescan and reloaded every view. Own saves are now silent to the watcher; `savedVersion` and a single-entry tag update replace the rescan.
- **Images:** they reloaded after every save. Image URLs now follow `assetsVersion`.
- **Polling:** the 2-second polling fallback is gone. Glade checks on focus or visibility instead.
- **Bursts:** they caused one render per file; they are now applied together.
- **Chat references:** `useNoteLookup` (mine) had the same "not in the tree means deleted" mistake. It now does a batched disk check.
- **Timers:** per-answer minute timers are replaced by one shared timer.
- **Tests:** Codex's watcher and image tests were updated to the new semantics.

### 2026-11-28 — note identity, references, and approval for file actions

Decisions (recorded in `app-features-and-ai-ideas.md`):

- **Identity:** the file path, as in Obsidian, Foam and file-based Logseq. Glade keeps no IDs in notes. Glade tracks its own moves, and now other programs' renames too.
- **References:** show current titles; the history of what was said stays as written. References to deleted notes stay visible as missing.
- **Approval:** text edits and title changes apply immediately with Undo. Renaming files and folders, moving and deleting ask first: once, for the chat, or always.

Implementation:

- **Watcher:** pairs rename events into `external-move` and skips Glade's own moves (`record_moved`). A real-watcher test confirms the pairing.
- **Following outside moves:** `followExternalMove` uses `changeFiles` with `alreadyMoved`, so nothing is flushed to the old path.
- **Chat lookups:** `useNoteLookup` gives current titles and missing state for chat pills and edit lines.
- **New actions:** `<glade-move>` and `<glade-delete>`; `restore_entry` restores from the trash.
- **Store:** `moveEntry` and `deleteEntry` now report errors to the caller, and `moveEntry` can update links without asking.
- **Approvals:** cards in answers, per-chat grants saved with the chat, always-allowed kinds saved with the panel, and a revoke list in Settings → AI.
- **Coordination:** this work did not touch steering or the host. Codex has been changing the watcher at the same time. The `external-move` addition is self-contained in `watch.rs` (`paired_renames`, `external_moves`, `OWN_MOVES`).

### 2026-11-28 — refresh every relevant file view

- Added shared filesystem versions and per-path event records so cached notes, both panes, search, links, references and images refresh consistently after changes.
- Protected unsaved edits immediately, rejected reads superseded by typing or a newer filesystem event, and avoided false conflicts when an unrelated file changes.
- Made app writes refresh derived views while only actual writes suppress external-edit events; preview reads no longer hide changes.
- Added forced folder rescans to polling fallback, runtime watcher-error handling and ignore-file refreshes.
- Documented behavior and scope in [File watching](file-watching.md). Source changes require rebuilding/restarting the desktop; no live desktop check was claimed.
- Checked current ACP steering support for all four adapters; recorded sources and implementation status below.

### 2026-11-28 — external file changes missing from the sidebar

- Confirmed `ai-progress.md` is inside the saved Glade session root (`docs/`).
- Reproduced a watcher bug: it emitted a tree refresh after an external file change, but the backend returned the old cached tree and tags.
- Invalidated those caches before the watcher emits refresh events. Added a regression covering externally created, retitled and deleted Markdown files, plus tag-cache invalidation.
- Verified the regression fails before the fix; all five watcher tests pass after it, including the real filesystem watcher test.
- Source fix requires rebuilding/restarting Glade to reach a running desktop app. Restarting the existing app clears its old cache as a temporary workaround.

### 2026-11-28 — finish streaming edits and renames

- Repaired the interrupted test file that prevented compilation.
- Fixed path tracking across chained renames and Undo/Redo, including `.mdx`/`.markdown` extensions and automatic naming of untitled files.
- Preserved exact title source for Undo and protected typing between streamed pairs.
- Made chat renames update note links automatically and wait for completion.
- Added move notifications shared by sidebar actions, live turns, chat references and saved history.
- Added parser coverage for malformed blocks, ambiguous titles and quoted names.
- Serialized saves so an older pending save cannot overwrite relocated chat references, and covered rename-during-save in a regression test.
- Added this progress record and reconciled stale statements in the specification.

## Keeping this file current

For each AI feature change, update the checklist, record the actual validation result, add a dated change-log entry, and keep unfinished items unchecked. Separate implemented code, automated tests and live provider checks. Record known limitations explicitly so the next chat can continue from evidence.

## ACP steering research — checked 2026-11-28

| Adapter | Mid-turn steering through ACP | Evidence |
| --- | --- | --- |
| Codex | Yes, through `_session/steering`, advertised in top-level initialize `_meta.steering.supported`. | [Adapter steering documentation](https://github.com/agentclientprotocol/codex-acp/blob/main/docs/steering.md) |
| Claude Code | Yes, the same extension and capability advertisement. | [Official steering example](https://github.com/agentclientprotocol/claude-agent-acp/blob/main/examples/steering.ts) |
| OpenCode | Yes in recent versions; added in v2.2.7 on 2026-11-10. Glade's bundled registry snapshot lists v2.4.2. | [Official extensions changelog](https://opencode.ai/changelog?area=extensions) |
| Gemini CLI | No exposed steering support found in the current ACP implementation: initialization advertises no steering capability and the dispatcher/session implement no steering handler. This is source inspection, not a live handshake. | [ACP dispatcher](https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/src/acp/acpRpcDispatcher.ts), [ACP session](https://github.com/google-gemini/gemini-cli/blob/main/packages/cli/src/acp/acpSession.ts) |

Glade currently sends prompts and cancellation, and does not send steering requests. Implementation should inspect the running adapter's handshake instead of relying on this table or the CLI name. Debounce relevant note updates, send fresh snapshots, and retain updates for normal prompt delivery if the turn is idle or steering is unsupported. Codex and Claude document `idleBehavior: "promptRequired"` to avoid starting an unowned background turn; optional behavior must be checked for other adapters. Keep validating edits against current note content even after a steering request succeeds.
