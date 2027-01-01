# AI feature progress

Last updated: 2027-01-02.

> **Direction (2026-11-29):** AI is moving to the Zed route: agents work in the notes folder with their own tools, and Glade supervises. Before changing AI code, read [Agents work with their own tools](specs/ai-native-agent-tools.md): it says what to keep from the current design, what is being retired (the `<glade-*>` action blocks and the Linux-only sandbox) and the order of work.

This is the implementation checklist and handoff record for Glade's AI features. The [ACP specification](specs/ai-assistance-acp.md) holds design details and future proposals. A proposal in that file does not mean the feature ships.

## Implemented in the working tree

- [x] Settings → AI in the layout of Settings → Sync (2027-01-01): each agent is a row with its maker's mark, its state and its buttons. Any number can be connected; none is "in use" (2027-01-02). There is nothing to set per agent: Glade finds the runtime on `PATH` or installs it. The model and the mode, which decides when an agent asks first, are chosen only in the chat. Saved chats follow below. A row has a button only when there is something to do (2027-01-02).
- [x] Several connected agents side by side (2027-01-02): each window keeps every agent it has used warm, each request names its agent and a chat can go on with a model of another agent. Automated tests and a mocked preview only; not yet tried with two real agents.
- [x] The account's email in an agent's row (2027-01-02), for Claude Code and Codex. Switching accounts outside Glade is noticed, and the running agent starts again with the new one. Checked with made-up sign-in files, not by switching a real account.
- [x] Agent installs outlive Settings (2026-12-30): an install's progress, Cancel and result show in Settings → AI and onboarding whenever they are open, in every window, not only in the view that started it. The progress bar uses the theme's primary color.
- [x] Chat in narrow windows (2026-12-29): the window can be 480px wide (was 800px). When the pages run out of room the sidebar closes, never the chat. The chat sits beside the pages down to a 640px window and floats over them below that (was 850px).
- [x] PDF references in chat (2026-12-23): a focused PDF is the chat's current item, shown as a removable chip like the current note (and offered back after removal), and `@` can mention a PDF. A PDF is sent as its path, never its text; when its viewer is open, the message also carries the page in view and any text selected in it. The prompt tells the agent to read attached PDFs with its own tools, extracting the text with an available tool if it cannot read PDFs directly. Folder mentions still send only their notes. A single-file window showing a PDF tells the agent the file is a PDF. Automated coverage only; no desktop or real-provider check. Image attachments remain future work.
- [x] Wiki links use the shared file resolver for checkpoint move repair and individual Undo guards (2026-12-14). Aliases and heading fragments survive automatic repair; linked moves require whole-turn Undo/Redo. Automated coverage only; no new desktop/provider checks.

- [x] Inline chat mentions (2026-12-08): selecting an `@` note or folder inserts a reference at the caret, including in the middle of a sentence. Removing it removes its implicit context; note paths follow moves. The current note and selected external text files remain in the separate context area, and a removed current note can be added back. PDF references were added on 2026-12-23 (above); image attachments remain future work.
- [x] Antigravity CLI replaces Gemini CLI (2026-12-07): Glade detects an installed `agy` and launches `agy acp`; Settings links to Google’s installation instructions and offers terminal sign-in. Keyring sign-in status cannot be detected reliably, so it remains unknown rather than being inferred from legacy Gemini credentials. Antigravity uses the user profile, including settings, hooks and plugins, to access its keyring-backed sign-in. Old Gemini executable and model overrides are discarded when migrating settings; older Gemini chats select Antigravity without restoring legacy model choices. This is not a signed-in end-to-end verification.

- [x] Queued follow-ups (2026-12-02): while a turn is running, the composer can queue up to ten messages for that chat. They run in order after successful turns and checkpoint finalization. Each can be edited or removed; editing pauses the queue. Stop, errors, leaving the chat and reopening a saved chat leave queued messages paused until explicitly resumed. Attached context is captured when the message is queued, and queued note paths follow moves. If a turn finishes while context is being gathered, the new message waits for explicit sending.
- [x] Per-note checkpoint Undo/Redo (2026-12-02): each note in a folder turn's review can be undone or redone independently, using saved before/after hashes and flushing open editors first. Later changes are left untouched with an inline explanation. Mixed states persist with the chat; whole-turn Undo/Redo accounts for notes already undone and reports skipped conflicts. A moved note with inbound links or changed content, or a note whose links are tied to a move in that turn, cannot be restored individually; use whole-turn Undo/Redo to keep those changes together. Single-file windows still have no folder checkpoint.
- [x] Chat disclosures use a trailing chevron that changes direction with their native expanded state. Review, per-note comparisons, tool diffs, output and permission details open and close immediately to keep frequent and keyboard interactions responsive.
- [x] Turn change review (2026-12-01): a completed folder turn offers **Review changes**, with a per-note comparison from the checkpoint's saved before/after copies. It includes edits, creations, deletions, moves, retitles and link updates, including shell changes, and remains available after Undo. The review says changes are already saved; Undo/Redo still acts on the whole turn. Copies load on demand, and unavailable or large comparisons are reported. This is post-change review, not staged approval; single-file windows have no turn checkpoint.
- [x] File watcher ignores read-only access events (2026-12-01), so reading a note while an inline draft is open does not produce a false external-change conflict. Write events still reach conflict handling.
- [x] Slash-command callbacks are scoped to their editor, so split panes cannot overwrite or unregister each other's handlers. The menu exposes a labelled listbox, options and selection to accessibility APIs. Regressions cover routing, cleanup and semantics.

- [x] Panel layout and width (2026-12-01): Settings → Appearance → Sidebar position puts the sidebar left or right with the chat on the other side, persisted per window storage. Chat can resize to half the width outside an open sidebar, with 480px reserved for the editor when space permits. The effort label has stronger contrast.

- [x] Active-run clarity (2026-12-01): model/effort picker opens for browsing during a run with choices locked until it finishes; browsing sends no cancellation or option change. Streamed HTTP(S) citations and bare web URLs open in the browser with underlined accent styling and an external-link marker. Progress stays visible through streamed text, tool gaps and checkpoint finalization; parallel tool completion keeps the remaining tool's status. Tool input paths and Codex addition metadata are preserved, so reads name their notes and additions say "Creating …" while active. Simple read-only shell commands name notes too; unknown commands say "Running a command" / "Ran a command", rather than suggesting the whole turn finished.
- [x] Release gate: AI is on in development builds and builds made with `VITE_GLADE_AI=1`, and left out of other production builds, including the GitHub release workflow (`src/lib/features.ts`).
- [x] ACP service with Codex, Claude Code, OpenCode and Antigravity CLI integrations; detection, agent selection and sign-in flows. The first three have registry installation; Antigravity is installed separately using Google’s instructions.
- [x] Agents work in the open notes folder with their own tools (Zed route step 1, 2026-11-30). The working directory is the notes folder (an empty private folder when a single file is open); `session/request_permission` goes to a chat card with the agent's own options; open notes are saved before each message; the prompt no longer teaches `<glade-*>` blocks and new answers' blocks are not applied. Defaults: Codex Workspace access with `on-request`, Claude Code `acceptEdits`, OpenCode edit allowed and bash/webfetch ask, Antigravity uses its own profile and permissions. Live Linux checks found Codex allows in-folder commands and patch deletions without asking. Decision after live checks (2026-11-30): keep that native folder-scoped default, labelled **Edit notes**, with **Ask first** (native Read-only) for approval before writes; do not promise approval for every default-mode command. No Glade sandbox, so no Linux-only requirement; Codex, Claude and OpenCode get a private home; Antigravity uses the user profile.
- [x] The agent's tool calls show in its answer where they happened (Zed route step 2, 2026-11-30): an icon per kind, a spinner while running, "failed" when they fail, the files they touched (notes in the open folder open on click; a title naming its one file links that name), each changed file with `+added −removed` and its changed lines on demand, and command output on demand. The status line shows the running call's title.
- [x] Plain-language chat (2026-11-30): steps show as plain lines while the agent works ("Reading *Roadmap*", "Running a command", with exact commands behind Details), then fold away; the finished answer keeps the checkpoint's summary ("Retitled … → …", "Edited", "Created", "Renamed", "Moved … to …", "Deleted", "Updated links in"). A Details toggle shows the raw steps, diffs and output. Permission cards ask in plain words with the command behind "Show command". The prompt asks agents to prefer file tools to the shell. Codex’s explicit deletion diff metadata is preserved so patch deletions show “Deleting …”. Retitle summaries link the new title; old titles stay plain history. Missing-note links retain their confirmed state during refresh instead of flickering. Retitle-only and link-only turns retain their summary and Undo. Tool-separated sentences remain separate when details fold away. Known Codex command buttons use plain labels with the exact persistent-approval scope under Show command; arriving native permission cards do not take editor focus. A pending native request replaces the composer until answered; its decision remains in chat, the draft returns, and Stop remains available. Permission command details are not cut off at 500 characters.
- [x] Mode picker and link updates for agent moves (Zed route step 5, 2026-11-30). The composer shows the agent's own modes (Codex: Ask first, Edit notes, Review for me, Full access; whatever other agents offer) after its warm session becomes ready (including delayed startup); the choice is kept per agent and the session switches to it before the next message; preparing a spare session preserves the active conversation’s reported mode. When a turn moves notes (with its tools or its shell), Glade updates links to them in other notes and the relative links inside them as the turn ends; the answer says which notes got new links, and Undo moves the notes back and puts those links back.
- [x] Agents can read and write through Glade (Zed route step 4, 2026-11-30): Glade offers ACP's `fs/read_text_file` and `fs/write_text_file`. A read of a note open in an editor gets its unsaved body under the frontmatter from disk; other reads, and line/limit ranges, come from disk. Writes go to disk plainly, so editors reload and the checkpoint counts them as the agent's. Both refuse paths outside the notes folder, hidden paths and symlinks leading out; a single-file window allows only that file. The retired Gemini CLI used these inside the project; Antigravity has not yet been checked for their use. Claude Code and Codex use their own tools.
- [x] Undo/Redo for a whole turn from folder checkpoints (Zed route step 3, 2026-11-30). Before and after each turn in a folder window, Glade records every note's path and content hash and stores each content once (`checkpoint.rs`, app data `assistant-checkpoints/`). The answer lists what the turn changed (edited, created, deleted, moved, with links); Undo puts back what is still as the turn left it (old text, deleted notes from the store, moves back, created notes to the trash, empty new folders removed) and Redo the reverse. Notes changed since are left alone and listed; notes the user edited during the turn (Glade's own saves) are left out and named. Markdown only; notes over 5 MB aren't kept; the newest 200 checkpoints within 30 days are kept.
- [x] ~~Linux sandbox with explicit note snapshots and denied native tool permissions.~~ Replaced by the item above on 2026-11-30.
- Note: the `<glade-*>` items below (edits, renames, moves, deletes, creating, their approval card and Undo) now apply only to chats from before 2026-11-30. Their parser and Undo stay so those chats display and undo correctly.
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
- [x] Chat actions to create notes (with their text) and folders anywhere in the open folder (`<glade-create>`). Missing folders in a note's path are created and recorded one by one. Creating needs no approval: it never replaces a file, and Undo removes a created note (to the trash) only while it is unchanged, and a created folder only while it is empty; Redo creates them again. Hidden paths, paths outside the folder and non-Markdown notes are refused, and a single open file (no folder) can't create anything. Each message tells the agent the folder layout (up to 300 folders, shallowest first).
- [x] Approval before renaming files or folders, moving and deleting: Allow once, Allow for this chat, or Don't allow. Only chats from before 2026-11-30 have these cards, and no new ones are raised. One card per answer lists every action. Text edits and title changes need no approval. Stop, or leaving the chat, counts as no. After a restart, an unanswered card shows as expired and nothing in it runs.
- [x] Undo/Redo for moves (back from wherever the item is now) and deletes (restored from the system trash, never over a newer file with that name).
- [x] Lightweight file watching:
  - Glade's own saves cause no rescan; backlinks follow `savedVersion`, and tag changes update one sidebar entry.
  - Images reload only when non-note files change (`assets-changed`).
  - Bursts of changes are applied together.
  - The no-watcher fallback checks on window focus, with no polling.
- [x] Notes in hidden folders (or past the scan cap) are no longer called deleted because the sidebar tree leaves them out. Both refresh and chat references check disk.
- [x] The folder scan and watcher no longer honor `.gitignore` or other ignore files; they skip only hidden paths, `node_modules` and `target`.

These checkboxes describe source code present now, not an installed desktop release or live verification of every agent.

- [x] Single-file chat explains that agent-native tools may access other files according to their permissions and that turn-wide Undo requires opening a folder. The agent is instructed to find and read related notes and make requested changes where permitted; Glade client `fs/*` operations remain restricted to the open file.
- [x] The composer shows the model and thinking-effort selections advertised by the agent through ACP; dependent choices refresh when a model changes. Chats save their last agent and choices, with per-agent defaults for new chats. Saved choices are restored before sending; unavailable choices require a new selection. Folder chats instruct the agent to search the open root by default, use its own tools even without attachments, and access outside files only when explicitly requested. Answers can link to known notes in the open folder.

## Latest verification — 2026-12-30

| Check | Result |
| --- | --- |
| Agent installs outlive Settings (2026-12-30), automated | Full frontend suite **1,447 passed**; assistant Rust subset **40 passed**, 7 opt-in checks ignored; TypeScript passed. An earlier full frontend run, during a desktop rebuild, had 15 failures whose output was not kept; the rerun had none. |
| Agent installs outlive Settings (2026-12-30), browser preview | With a mocked backend (`src/test-assistant.html?settings`): progress after closing and reopening Settings, Cancel, an install that finished while Settings was closed, and the bar's color. Not run with a real download or in the desktop app. |
| PDF references in chat (2026-12-23), automated | A panel test opens a PDF tab, checks the current-item chip, mentions a second PDF, queues the message and confirms both go as paths (no `read_note`), the open one with its page and selected text, and that removing the chip offers "Add current PDF". Unit tests cover the PDF snapshot, the viewer registry with a PDF open in two panes, and the prompt wording for folder and single-file windows. TypeScript passed; full frontend suite **989 passed** (97 files). No browser preview, desktop or real-agent check was run, so whether each agent reads PDFs well with its own tools is unverified. |
| Wiki-link checkpoint integration (2026-12-14), automated | Rust library suite **177 passed, 8 opt-in checks ignored**, including wiki move repair, individual-Undo guards and whole-turn Undo/Redo. The initial sandboxed run could not create private assistant directories or local HTTP fixtures; the full suite passed with a temporary config directory and fixture access. Full frontend suite **929 passed**, followed by **81 focused tests** after final escaping/navigation changes; final TypeScript and the production Vite build passed. No live desktop/provider checks were run for wiki links. |
| Inline chat mentions (2026-12-08), automated | Focused component checks cover selecting a note mid-sentence, keeping the inline reference, moving the note, queuing the complete sentence with its snapshot and removing the reference. The integrated working tree, including PDF viewing, passed **903 frontend tests** and the production TypeScript/Vite build. Before committing the mention changes, **10 focused assistant/mention/lookup tests** passed again. The earlier mention browser preview could not be opened because its browser transport failed; native desktop and real-provider checks were not run for inline mentions. |
| Antigravity CLI (2026-12-07), real executable | Google’s Linux `agy` 1.5.25 was downloaded to a temporary directory and checksum-verified against its release manifest. An isolated, credential-free ACP initialization identified Antigravity ACP Server and advertised sign-in methods; with local loopback access, session creation returned the expected authentication-required error, also verified through Glade's warm host. No Google account, model request, desktop sign-in, permissions or note edits were tested. |
| Antigravity CLI (2026-12-07), automated | Full frontend suite **889 passed**, followed by a new focused sign-in control test that passed; TypeScript and production Vite build passed. Assistant Rust subset **39 passed**, 7 opt-in checks ignored; the isolated real-CLI authentication check was run separately and passed. The first sandboxed Rust attempt could not access local fixtures or create the usual private directory; the subset passed on rerun with a temporary config and local access. |
| Queued follow-ups (2026-12-02), automated | Full frontend suite **888 passed** across 87 files; production TypeScript and Vite build passed. Tests cover ordered sending, Stop, errors and explicit resume, switching chats, editing/removal and note moves. |
| Queued follow-ups (2026-12-02), Linux desktop | A disposable Tauri window operated through AT-SPI with real Codex 5.6 Luna / Low queued a follow-up during a running command; it was sent after the first response and Codex answered it. A second queued message was edited, remained paused after the first response, and was removed. Stop and error handling were checked in automated tests, not in this live pass. |
| Per-note Undo/Redo (2026-12-02), Linux desktop | A rebuilt Tauri app on an isolated Xvfb display with disposable notes and real Codex 5.6 Luna / Low changed two notes. Undoing Alpha alone restored it while Beta retained its change; Undo all and Redo all restored both states. After an external later edit to Beta, its individual Undo was refused and the edit preserved. Alpha's undone state survived restart, and individual Redo restored it. Move/link protection, created/deleted notes and symlink protection are covered by automated checks, not this live pass. |
| Per-note Undo/Redo (2026-12-02), automated | Rust library suite **165 passed**, 7 opt-in tests ignored, before the final link-check guard; all **15 checkpoint tests** passed afterward. Full frontend suite **882 passed**; after the final summary-state change, **48 focused tests** and TypeScript passed. Checkpoint tests cover later edits, creation/deletion, ordinary moves, linked-move guards and symlink rejection. |
| AI-enabled release build (2026-12-01) | `VITE_GLADE_AI=1 CARGO_BUILD_JOBS=3 bun run tauri build --no-bundle` completed; the resulting Linux release binary was built locally, but was not installed or launched in this check. |
| Chat disclosures (2026-12-01) | Focused answer tests **13 passed** and TypeScript passed. In a rebuilt Linux Tauri/AT-SPI scratch window, a saved chat showed the trailing chevrons, and Enter opened and Space closed Review changes. No animation was added; the state change is immediate. Other disclosure types are covered by the focused component tests, not individually checked in the desktop. |
| Turn change review (2026-12-01): Linux desktop | Private Tauri/AT-SPI window and disposable folder: Codex 5.6 Luna / Low edited one note and created another; Review changes listed both and displayed the edited lines. Undo restored the old note and removed the new one; Redo restored both, and the review identified the undone state. An earlier OpenCode checkpoint's created-note comparison also loaded after restart. |
| Turn change review (2026-12-01): automated | Rust library suite **159 passed**, 7 opt-in tests ignored. Full frontend suite **880 passed** before adding the visible Undo/Redo control inside review; the final focused answer tests **13 passed** and TypeScript passed afterward. Checkpoint tests cover edits, creation, deletion, moves, unavailable copies, size limits and subsequent user edits. |
| Linux follow-up: external citation, creation and single-file window | Real OpenCode citation opened the rendered Example Domain page in a disposable Chrome window on the private display. AT-SPI captured **Creating CodexCheck.md** during a real Codex 5.6 Luna / Low creation, before completion. In a reused single-file window, OpenCode and Codex read/edited a sibling scratch note and the open editor stayed loaded. The previous intermittent Loading report was not reproduced, and its cause remains unknown. [Evidence](ai-live-checks-2026-12-01.md#linux-follow-up--browser-creation-and-single-file-loading). |
| Linux desktop, real Codex and OpenCode (2026-12-01) | On a private display with disposable notes, Codex 5.6 Luna / Low rewrote a selection, kept the preview off disk until Keep, and saved it without the previously reproduced false conflict after the watcher fix. Codex also read a note, created a summary and passed Undo/Redo. OpenCode Big Pickle read and summarized a note into a new file, passed Undo/Redo, and generated an inline rewrite that was discarded. This is coverage of those specific flows, not every feature; rendered external-browser navigation and the active Creating label remain unobserved. |
| Watcher and slash-command fixes, automated (2026-12-01) | Rust library suite **157 passed**, 7 opt-in tests ignored, with local fixture access. The Linux real-watcher regression checks that reads are ignored and external writes reported. Full frontend rerun **878 passed**, including a two-editor callback regression; after menu semantics were added, **9 focused tests** and TypeScript passed. An initial full run had 876 passes and one timeout under concurrent build load; the timed-out file also passed all four tests in isolation. |
| Slash-command inline writing, Linux desktop (2026-12-01) | After the per-editor callback fix, `/` then Enter opened Write with AI in each of two panes; OpenCode generated a continuation in the second pane and Discard removed it. After adding menu semantics, AT-SPI showed the labelled list and named Write with AI option. |
| Active-run follow-up (2026-12-01): real Linux desktop through AT-SPI | **Partial Codex pass:** rebuilt Tauri app on a private display; real twelve-note reads and three creations; opened model picker during a running shell step with choices disabled and model/effort preserved; active progress remained after text; note citation opened its editor. Original notes unchanged. External link styling/activation checked, but rendered default-browser page and active Creating label not captured. See [native evidence](ai-live-checks-2026-12-01.md). Found/fixed bare `.md` filenames becoming external domains; post-fix **58 focused tests** and TypeScript passed, with native hot-reload visual confirmation. |
| Active-run clarity (2026-12-01): automated checks | Full frontend suite **874 passed** (86 files), clean exit on rerun outside the sandbox. Focused frontend checks **57 passed** with exit 0; final activity/status checks **52 passed** after normalizing duplicate relative/absolute note paths. Rust **156 passed**, 7 opt-in tests ignored (rerun with fixture directory/local-server access after sandbox permission failures). TypeScript and production Vite build passed. |
| Active-run clarity (2026-12-01): browser component preview | Mock-IPC preview showed streamed external-link styling, named read and active creation steps, persistent progress, and the open picker with model/effort choices locked during the run. This was not a real provider or Tauri desktop check. |
| Saved choices and combined picker (2026-11-30): automated checks | Full frontend suite **867 passed** (85 files) before the final shadcn effort/background/paperclip adjustments; final focused checks recorded in the change log below. Rust **155 passed**, 7 ignored; one earlier fixture-start failure passed on isolated and full reruns. No new live provider/headless checks. |
| Model picker and note discovery (2026-11-30), Linux, Codex GPT-6-Luna / medium | **Partial live pass:** chose model and effort in the composer; searched an unattached 20-note scratch folder, answered with three correct sources, and opened a cited note. A search did not report a matching sibling outside the root; an explicitly named sibling was read and quoted after the prompt was corrected. All 20 Markdown hashes stayed unchanged. Scope is an instruction, not a sandbox. Other providers and platforms unrun for the picker and discovery. |
| Model picker and note discovery (2026-11-30): full frontend suite | **864 passed**, 83 files. |
| Model picker and note discovery (2026-11-30): full Rust library suite | **154 passed**, 7 opt-in live/benchmark tests ignored. |
| Model picker and note discovery (2026-11-30): TypeScript | **Passed** (`bun x tsc --noEmit`). |
| Zed route 6 fixes (2026-11-30): full frontend suite (`bun run test --maxWorkers=2`) | **853 passed**; 79 files |
| Zed route 6 fixes (2026-11-30): full Rust library suite (`cargo test -j 3 --lib`) | **152 passed**, 7 opt-in live/benchmark tests ignored |
| Zed route 6 fixes (2026-11-30): TypeScript (`bun x tsc --noEmit`) | **Passed** |
| Zed route 6 (2026-11-30), Linux, Codex ACP 2.12.1 / ChatGPT | **Partial.** Linux desktop: question/no changes, open-editor reload, create/empty-folder Undo/Redo, retitle/new-title link, Ask first picker, shell move/Show command/link fixes/Undo, delete/Undo, Reject, Stop and Details/diff checked. Native default allows in-folder moves/deletes; accepted policy is Edit notes with optional Ask first. Virtual-display follow-up: concurrent typing/Undo, same-note saved typing plus reload, inline preview/Discard, and new permission placement passed. Single-file desktop edit/reload passed with only the selected scratch file changed and no checkpoint; a sibling-edit probe reached a permission card; the user subsequently chose broader agent-native access rather than a strict single-file sandbox; Codex unsaved same-note conflict and inline Keep also passed. |
| Zed route 6 (2026-11-30), Linux, OpenCode 2.3.0 / `opencode/big-pickle` | **Partial.** Virtual desktop: question, edit, create/Undo/Redo, retitle, shell move/link updates/Undo, Reject and Stop checked. Single-file desktop edit/reload also passed with only the selected scratch file changed and no checkpoint. Delete/Undo, concurrent typing/Undo, unsaved same-note conflict and inline Keep also passed on the virtual desktop. In a single-file probe OpenCode refused a requested sibling-file edit; the revised prompt was also checked live: OpenCode read and then edited the requested sibling note with its native edit tool, without a permission request or checkpoint. |
| Zed route 6 (2026-11-30), Linux, Claude Code | **Not run:** CLI/adapter absent; detection reports login required. |
| Zed route 6 (2026-11-30), Linux, Gemini CLI | **Not run:** CLI absent; unsaved-buffer reads and writes not checked live. |
| Zed route 6 (2026-11-30), Windows, Codex | **Not run:** Windows machine unavailable. |
| Zed route 6 (2026-11-30), Windows, Claude Code | **Not run:** Windows machine unavailable. |
| Zed route 6 (2026-11-30), Windows, OpenCode | **Not run:** Windows machine unavailable. |
| Zed route 6 (2026-11-30), Windows, Gemini CLI | **Not run:** Windows machine unavailable. |
| Zed route 6 (2026-11-30), macOS, Codex | **Not run:** macOS machine unavailable. |
| Zed route 6 (2026-11-30), macOS, Claude Code | **Not run:** macOS machine unavailable. |
| Zed route 6 (2026-11-30), macOS, OpenCode | **Not run:** macOS machine unavailable. |
| Zed route 6 (2026-11-30), macOS, Gemini CLI | **Not run:** macOS machine unavailable. |
| Zed route 6 (2026-11-30), Linux desktop | `bun run tauri dev` built and started with an isolated scratch config/folder. Codex desktop checks used Linux AT-SPI/XTest under XWayland after the user allowed remote interaction; native Computer Use remains unavailable on Linux. A later private Xvfb display let the user continue using their computer; Codex and OpenCode related-file read/write and the notice were checked in single-file windows. See [per-check evidence](ai-live-checks-2026-11-30.md). |
| Plain-language chat (2026-11-30): full frontend suite | 837 passed |
| Plain-language chat (2026-11-30): full Rust suite | 150 passed; 6 live/benchmark tests intentionally ignored |
| Plain-language chat (2026-11-30): component preview | Live steps, permission card with "Show command", finished summary and the Details toggle checked |
| Zed route step 5 (2026-11-30): full frontend suite | 832 passed |
| Zed route step 5 (2026-11-30): full Rust suite | 149 passed; 6 live/benchmark tests intentionally ignored |
| Zed route step 5 (2026-11-30): component preview | Mode menu lists Codex's modes with descriptions, fits the window, and a choice is saved per agent; "Updated links" line shown |
| Zed route step 4 (2026-11-30): full frontend suite | 831 passed |
| Zed route step 4 (2026-11-30): full Rust suite | 146 passed; 6 live/benchmark tests intentionally ignored |
| Zed route step 3 (2026-11-30): full frontend suite | 828 passed |
| Zed route step 3 (2026-11-30): full Rust suite | 143 passed; 6 live/benchmark tests intentionally ignored |
| Zed route step 3 (2026-11-30): component preview (`?tools=done`) | Change list, "you edited" note, Undo button and "not finished" tool line checked visually |
| Zed route step 2 (2026-11-30): full frontend suite | 824 passed |
| Zed route step 2 (2026-11-30): full Rust suite | 139 passed; 6 live/benchmark tests intentionally ignored |
| Zed route step 2 (2026-11-30): component preview (`/src/test-assistant.html?tools`, dark theme) | Tool lines, title link, diff and output checked visually |
| Zed route step 1 (2026-11-30): full frontend suite | 819 passed (retired-flow store tests replaced by tests for the new flow) |
| Zed route step 1 (2026-11-30): full Rust suite | 138 passed; 6 live/benchmark tests intentionally ignored |
| Zed route step 1 (2026-11-30): live run with a real agent | Partial Linux Codex desktop and Codex/OpenCode host checks; remaining cases and other agents unrun (see above) |
| Creating notes and folders (2026-11-29): full frontend suite | 823 passed |
| Creating notes and folders (2026-11-29): full Rust suite | 135 passed; 6 live/benchmark tests intentionally ignored |
| Release gate (2026-11-29): full frontend suite with AI off-state tests | 814 passed |
| Release gate (2026-11-29): production builds without / with `VITE_GLADE_AI=1` | "Write with AI" absent / present in the bundle |
| TypeScript typecheck | Passed |
| Full frontend suite (after the review fixes) | 759 passed |
| Full Rust suite (after dropping `.gitignore`, 2026-11-29) | 126 passed; 6 live/benchmark tests intentionally ignored |
| Folder tree rebuild, 5,000 notes, debug build | About 475 ms; this used to run after every autosave and now doesn't |
| Real filesystem watcher pairs a rename into one followed move (Linux inotify) | Passed |
| Restore from the real system trash, refusing to overwrite a newer file | Passed |
| Approval flow: once, this chat, always + revoke, deny, Stop as deny, Undo of move and delete | Passed (store and component tests) |
| Live authenticated AI edit/retitle in the desktop app | Codex / Linux passed in the scratch folder; further cases remain above. |

The previous implementation record reports live Codex/OpenCode checks. Claude Code and Antigravity lack a signed-in live end-to-end provider check.

## Remaining work

- [ ] Live-check wiki-link navigation and agent-driven move/Undo/Redo in a disposable desktop workspace. Automated coverage is present; heading jumps and wiki embeds are not implemented.

- [ ] Live-check inline mentions in the Linux desktop, including keyboard navigation, deletion, note moves, queued messages and a real agent turn. Image attachments are not implemented.
- [ ] Live-check PDF references with Codex and OpenCode in the desktop: a focused PDF with a selection, an `@` PDF mention, and a single-file PDF window. Codex has no built-in PDF reader and needs a text extraction tool on the machine; if agents read PDFs poorly, consider extracting the text in Glade and sending it.
- [ ] Consider reordering queued messages and live-check queue behavior with OpenCode. Current queues preserve insertion order and allow editing or removal.

- Current verification priority is Linux with Codex and OpenCode. Windows/macOS and Claude/Gemini checks below are deferred at the user's request; they are not recorded as passed.
- [ ] Verify mirrored panel positioning and resizing on Windows and macOS. Linux desktop checks covered the right-side hover preview, an 800px split window, keyboard chat resizing and layout restoration after restart; pointer resizing/highlight appearance on all platforms remains to be checked.

**Next: the Zed route** — agents work in the notes folder with their own tools, Glade supervises (permissions, tool activity, checkpoints), and AI no longer needs the Linux-only sandbox. Plan, research and order of work: [Agents work with their own tools](specs/ai-native-agent-tools.md). Once it ships it replaces the `<glade-*>` actions, including creating notes and folders, and several items below.

- [x] Zed route 1: run agents in the notes folder with their own tools; wire `session/request_permission` to the approval card; save open notes before each turn; drop the `<glade-*>` instructions. *(2026-11-30; automated tests only.)*
- [ ] Live check of Zed route 1 with each agent: **partial 2026-11-30, Linux Codex desktop plus Codex/OpenCode ACP host** (see [results](ai-live-checks-2026-11-30.md)). Real edits, create, shell move, delete, explicit refusal, Stop and single-file host checked; Codex default move/delete did not ask. Claude and Gemini remain.
- [x] Zed route 2: tool-call activity lines with diffs and file links. *(2026-11-30; automated tests and the component preview, not a live agent.)*
- [x] Zed route 3: folder checkpoints with turn Undo/Redo. *(2026-11-30; automated tests and the component preview, not a live agent.)*
- [x] Zed route 4: `fs/read_text_file` and `fs/write_text_file`. *(2026-11-30; automated tests with a fake agent, not Gemini CLI live.)*
- [x] Zed route 5: mode picker; link updates for agent moves. *(2026-11-30; automated tests and the component preview, not a live agent.)*
- [ ] Zed route 6: **partial 2026-11-30**: Linux Codex desktop and real-provider host checks recorded above. Native Codex Edit notes / optional Ask first policy chosen; complete remaining desktop checks, Claude/Gemini and Windows/macOS. **Keep the release gate**; this task does not authorize its removal.
- [ ] Live desktop check: edit a linked note, rename its title/file/parent folder, follow inbound and outbound links and chat references, then Undo/Redo and reopen saved history.
- [ ] Investigate the single-file editor remaining on Loading in one earlier reused isolated session. A later reused configuration with both Codex and OpenCode read/edit activity stayed loaded; the original intermittent observation was not reproduced and its cause remains unknown.
- [ ] Live end-to-end checks for Claude Code and Antigravity, including sign-in, options and note edits.
- [ ] Equivalent sandbox support and validation for platforms beyond Linux.
- [ ] Check native-tool note discovery and model/effort selectors with Claude Code and Antigravity when those providers are in scope. OpenCode model selection and a note read succeeded on 2026-12-01. The user chose existing agent search tools rather than adding separate Glade search tools.
- [ ] Live-check an update of an agent Glade installed, also while it is answering (added 2027-01-02).
- [ ] Live-check switching the account of a real Codex and Claude Code while a chat is open (added 2027-01-02).
- [ ] Live-check one chat going back and forth between two real agents (added 2027-01-02): the second gets the conversation so far, and going back to the first does too.
- [ ] Live-check restored agent, model and effort choices across chat/app restarts and switching agents; verify agents that do not advertise ACP model/thinking selectors. The current picker depends on the agent's advertised options.
- [ ] Further exercise 2026-12-01 behavior as needed beyond the Linux Codex/OpenCode checks ([evidence](ai-live-checks-2026-12-01.md)). A rendered external page and an active Codex Creating state were verified in the Linux follow-up. Complex shell scripts without file/action metadata retain a command label; Glade cannot promise a live "Creating" line for every shell-based creation. Checkpoint summaries still report actual resulting changes.
- [ ] Properties and tags as chat actions. (Creating notes and folders is done, through `<glade-create>` blocks rather than tools.)
- [ ] Live desktop check of creating notes and folders with each agent, including Undo/Redo and a note opened before Undo.
- [ ] Live desktop check of the approval card and of a rename made in a terminal while the note is open with unsaved text.
- [ ] Live desktop check of typing in a large folder (no rescans after saves) and of a note opened from a hidden folder.
- [ ] Rich activity messages and plan checklists for the wider agentic workflow. Post-change checkpoint review diffs and per-note Undo are implemented; staged approval is not.
- [ ] Expand per-note handling of linked moves if a design can safely preserve link updates and other notes' later edits. Such dependent changes currently require whole-turn Undo/Redo.
- [ ] Native provider-session restoration after process/app restart.
- [ ] Negotiate ACP steering and notify active turns when relevant attached notes change. Use supported adapters' extension and retain a fallback for unsupported versions; this capability check is researched below, not implemented in Glade yet.

Current limits: attached external files are reference-only; only attached notes and folders containing them can be renamed, moved or deleted. Restoring a deleted item needs the freedesktop trash (Linux) or Windows. Outside renames are followed in folder windows, not in a window showing a single file. Approval applies to all actions in one answer at once. Chat Undo keeps source snapshots up to 200,000 characters per change. If text no longer matches its recorded state, Undo leaves it alone. Links in notes outside the open folder are outside the existing link-update scan. Historical answer prose remains as written; stored reference paths follow renames.

## Change log

### 2027-01-02 — Agents update themselves, and stories for the AI settings

- **Changed:** the **Update** button is gone. Once per start, when the assistant or the agent list first opens, Glade fetches the ACP Registry and then quietly updates the agents it installed itself, one after another. One found on `PATH` is never touched, nor is Glade's own copy when another one is used instead. Without a connection nothing is updated, as the list that comes with Glade may be older than the copy. A failed update is only logged and tried at the next start.
- **Changed:** an install leaves the version it replaces in place, as an agent may be running from it. A running agent finishes its answer with the old version and the next message starts the new one. Old versions and unfinished downloads are removed at the next start, before the updates.
- **Changed:** when looking for agents fails, the list says so once instead of twice, and that what it shows may be out of date. An account that is an API key reads "Signed in with an API key".
- **Added:** stories for Settings → AI with sample data (`bun run storybook`, AI settings): 20 screens from the first look to deleted chats, and a page with all of them. They share their parts with the Sync stories (`src/storybook/Overview.tsx`, `desktop.tsx`, `screens.css`).
- **Fixed:** Storybook no longer watches `src-tauri` and `.claude`, whose builds used up the file watches and stopped it.
- **Automated verification:** TypeScript, the full frontend suite (1,551 tests) and the full Rust library suite (417 passed, 10 opt-in ones ignored), with new tests for what tidying keeps and for updates staying out of sight. After the last wording changes only the assistant tests ran again.
- **Storybook:** all AI screens in dark and light, and the Sync ones after the move of the shared parts.
- **Not run:** a real update, the desktop app or a real agent.

### 2027-01-02 — No runtime path, and account changes are noticed

- **Removed:** the ACP runtime path and, as it held nothing else, the **Options** button and panel, with `assistant_set_runtime`, `assistant_check` and `runtimes` in `assistant.json` (a saved one is ignored). An agent in an unusual place is found by putting it on `PATH`. A connected agent's row has no button; the others have Install, Sign in, or the link to Antigravity's instructions. Antigravity keeps **Sign in**, as it can't tell whether it is signed in. An agent that can be neither found nor installed says "The ACP Registry has no download for this computer".
- **Fixed:** a running agent went on with the account it was started with, as it has a copy of the sign-in, until it had been idle for 15 minutes. Before each message Glade now compares the account (Codex and Claude Code; not the tokens, which are renewed) and starts the agent again when it changed or was signed out. The chat goes on, as the new process gets the conversation so far. OpenCode and Antigravity don't say which account they use.
- **Changed:** agents are looked up again each time Settings → AI or onboarding opens and when the window gets the focus back there, so the account shown is the current one.
- **Automated verification:** TypeScript, the full frontend suite (1,552 tests) and the full Rust library suite (416 passed, 10 opt-in ones ignored), with new tests for an ignored old path, another account versus a renewed token, a restart on another account, and looking again on opening and focus.
- **Browser preview, mocked backend:** the rows in dark and light.
- **Not run:** the desktop app, a real agent, or a real change of account.

### 2027-01-02 — Agents side by side

- **Changed:** connected agents are no longer exclusive. **Use** and "In use" are gone from Settings and onboarding, and so is the primary color on a button. A row says **Connected**, or what the agent needs: Install, Sign in, Update. Antigravity, which can't tell whether it is signed in, says "Available". Options is there for any installed agent.
- **Changed (backend):** a window keeps a warm process for each agent it has used (they still stop after 15 idle minutes) instead of one. `assistant_status`, `assistant_check`, `assistant_prompt`, `assistant_warm`, `assistant_modes`, `assistant_session_options` and `assistant_set_session_option` take the `agent`. Before, messages went to the one saved for the whole app, so two windows could disagree. When a chat goes on with another agent, the others forget their session of it, so that whichever comes next gets the conversation so far.
- **Changed:** `assistant.json` has `agent` (the one last picked, for new chats) and `runtimes` (an override per agent; removed the same day, see above) instead of `executable`. `assistant_set_default_agent` and `assistant_set_runtime` replace `assistant_save_config`. Opening an old chat does not change the agent of new ones. If the one last picked isn't ready, a new chat starts with one that is.
- **Changed:** the model picker shows the models each agent offered last at once, and asks again in the background.
- **Added:** "Signed in as" with the account's email. Claude Code gives it in `claude auth status`, or `~/.claude.json`; Codex has it in the sign-in token in its `auth.json`, which is only read for the address. Not shown with an API key. OpenCode and Antigravity don't give one.
- **Changed:** the agents found last show at once, and are checked again in the background; before the first time there is a skeleton after 200 ms. The list was slow because the first look after starting asks the login shell for its `PATH` and then runs every CLI for its version and sign-in, and because each opening waited for the saved settings first.
- **Automated verification:** TypeScript, the full frontend suite (1,555 tests) and the full Rust library suite (415 passed, 10 opt-in ones ignored), with new tests for switching agents in a chat and back, the agent of a new chat, a runtime per agent, migration and the email.
- **On this computer:** the opt-in `live_detect` check found an email for Codex. Claude Code was not signed in, so its email was not checked against the real CLI.
- **Browser preview, mocked backend**: the rows in dark and light, and, in dark, picking another agent's model in a chat. The skeleton (`&agents=slow`) only with its animation ended by hand, as animations stand still in that preview.
- **Not run:** the desktop app, or a chat with real agents.

### 2027-01-02 — One clear button per agent

- **Changed:** the buttons of an agent's row follow the rules of the Sync rows. The one at the right end has a body: **filled** for what the agent needs next (Use, Sign in, Install, Done, or Options when Glade can't set it up), **outlined** once it needs nothing (Options on the agent in use). Anything beside it is plain. Antigravity's **Install instructions** open a web page, so they are a link: the `link` variant, in the accent color, with an external-link icon after the text. An update is filled only when there is nothing else to do.
- **Changed:** the button that looks for agents again always has a line icon, also with Rich icons.
- **Changed (replaced the same day, see above):** the **primary** color on a button marks the shortest way to a working agent, and only while the one in use doesn't work: its own sign-in, else Use on those that are ready, else Sign in on the others. An install never gets it. Onboarding doesn't use it for agents, as it has a primary button of its own.
- **Automated verification:** TypeScript and the full frontend suite (1,550 tests), with new tests for the buttons of each state.
- **Browser preview, mocked backend** (`src/test-assistant.html?settings`, with `&agents=` `signed-out`, `missing`, `none` or `update` for the other states): the normal state in dark and light, `signed-out` and `missing` in dark. `none` in dark and light. `update` was seen only while the page was changing colors.
- **Not run:** the desktop app or a real agent.

### 2027-01-01 — Settings → AI matches Settings → Sync

- **Changed:** agents are picked with a **Use** button instead of by clicking the row. The separate group for the selected agent and the **Advanced** fold are gone: its ACP runtime is in an **Options** panel under its row, saved with **Save**, which also starts the agent once to check it (`assistant_check`). The button works once the runtime is changed, or to retry a failed check; there is no separate connection check, since the chat starts the agent anyway. An empty runtime means the one Glade finds.
- **Removed:** the Model setting, with its saved value: `assistant.json` no longer has `model`, and one left in an older file is ignored. The chat's picker lists the same models by name, and its remembered choice already replaced the setting from the first message on. An agent's own default is used until a model is picked. A model the agent does not advertise can no longer be typed.
- **Changed:** sign-in choices open under the agent as a list with their descriptions. Failures show under the agent they belong to. "Look again" is an icon across from the heading, also in onboarding.
- **Removed:** the **Permissions** section. Its text repeated the chat's mode picker, and its list of grants from older chats had no effect: nothing raises those approval cards since 2026-11-30, and nothing read the saved grants. The grants (`alwaysAllowed`) and the card's **Always allow** are gone too; one left in window storage is dropped on the next save. An older chat still shows that a change was always allowed.
- **Fixed:** onboarding said the agent asks before anything beyond editing notes. Some modes, including Codex's default, also move and delete notes without asking, so it now says that the mode picked in the chat decides.
- **Fixed:** an installed agent that isn't in use and has no runtime pointed to a setting that only applied to the agent in use. It now has **Options** too; saving a runtime there switches to it. Changing the runtime also looks for the agents again, instead of showing the earlier result.
- Both pages use the same parts, now in `src/components/SettingsParts.tsx`; the agents' marks are in `AgentIcon.tsx`, shared with the chat's picker.
- **Changed:** the marks are the makers' own files in their own colors, instead of one-color shapes inverted in dark themes: Claude's spark (`#D97757`, was Anthropic's mark), OpenAI's current Blossom in black or white, OpenCode's logo for light or dark backgrounds, and Antigravity's full-color symbol (was Gemini's star). Sources: claude.ai and openai.com favicons, opencode.ai/brand, antigravity.google/press.
- **Automated verification:** TypeScript, the full frontend suite (1,541 tests) and the assistant's Rust tests (40 passed, 7 opt-in ones ignored), with new tests for switching, failed switching, Options and the runtime of an agent not in use.
- **Browser preview, mocked backend** (`src/test-assistant.html?settings`, which now shows Sync as well, and `?onboarding`): dark and light, an install, a failed check, sign-in choices and switching.
- **Not run:** the desktop app or a real agent.

### 2026-12-31 — Clearer agent rows

- **Changed:** an agent's version and state (a pill: "In use", "Ready") sit beside its name, and the line under it says one thing, such as "Signed in with ChatGPT", instead of facts joined with dots. The accounts in Settings → Sync share these rows.
- **Changed:** the chat separates facts with a thin line (`InlineSeparator`) instead of a dot, and the review list reads "Edited plan.md".
- **Checked:** the full frontend suite (1,517 tests) and TypeScript. Looked at with sample agents in dark and light, not with real ones in the desktop app.

### 2026-12-30 — Agent installs outlive Settings

- **Fixed:** closing Settings during an install lost its progress. Reopening offered Install again, which failed with "This agent is already being installed".
- **Implemented:** the backend keeps each running install's progress, sends `assistant-install` events to every window and lists running installs through `assistant_running_installs`. `src/lib/agentInstalls.ts` holds that state outside React, including a failure that happened while Settings was closed. Asking for an install that is already running joins it instead of failing.
- After an install, the chat's agent picker now reads the new agent list; it used to get the one from before the install.
- The progress bar uses the theme's primary color.
- `src/test-assistant.html?settings` previews Settings alone, with a pretend download.
- **Automated verification:** new `AgentInstalls.test.tsx` and a Rust test of the running-install record; see Latest verification.
- **Not run:** a real download, two real windows, or the desktop app.

### 2026-12-29 — Chat in narrow windows

- Lowered the window's minimum width from 800px to 480px, so Glade fits half of a small or scaled screen.
- The sidebar closes when the pages have less than 560px (720px with two panes) beside it and the chat, and returns with the room. Opening it by hand is respected until then. The chat is never closed automatically.
- Lowered the width under which the chat floats over the pages from 850px to 640px; at half of a 1536px-wide desktop it covered most of a second pane.
- Automated: `useSidebarRoom.test.tsx` and the full frontend suite pass. Linux desktop (isolated GNOME 50, 125% scale): chat with one and two panes at 768px, with the sidebar closed and open, and at 480px.
- Fixed the tab bar's room beside the window buttons: under a narrow window it was taken twice with the chat closed, and in the mirrored layout not taken at all with the sidebar closed and the chat open. Checked live in the mirrored layout at 600, 768, 900 and 1200px.
- Not checked: a running answer while the chat is closed and reopened, Windows and macOS.

### 2026-12-29 — Hidden PDFs in chat mentions

- **Implemented:** with Settings → Notes → **Show PDFs** off, the composer's `@` picker leaves PDFs out. Folders, existing references and attachments, and an open PDF's context are unchanged.
- **Automated verification:** TypeScript and the existing `AssistantPanel` tests passed; the picker filter has no test of its own.
- **Not run:** live provider or desktop checks.

### 2026-12-23 — Settings → AI in the wider Settings window

- **Implemented:** Settings has a sidebar (Appearance, Notes, AI) instead of tabs, and AI follows its layout. The note on what the agent can reach and where its data goes moved from the foot of the page to under **Agent**; its private-home sentence is left out for Antigravity, which uses its own profile. The permissions explanation is now a row in the selected agent's group. "Panel positions" became **Sidebar position** (Left or Right, in Appearance); the chat takes the other side, and the saved values are unchanged.
- **Automated verification:** TypeScript passed; full frontend suite 1013 passed, including new Settings tests.
- **Live verification:** browser preview with a mocked backend only; not run in the desktop app or with a real agent.
- **Remaining:** a desktop look. The development page `src/test-assistant.html` crashes on load because the composer reads its editor view before it mounts; the app itself does not.

### 2026-12-23 — Reference PDFs in chat

- **Implemented:** a focused PDF tab becomes the chat's current item, with its own chip and an "Add current PDF" button after removal; `@` mentions accept PDFs. PDFs go to the agent as paths (`pdf: true`), with the page in view and selected text from an open viewer (`src/lib/pdfContext.ts`, registered by `PdfViewer`). Folder mentions skip PDFs. The prompt tells agents to read PDFs with their own tools; a single-file PDF window says so too. The summary starter reads "Summarize this PDF".
- **Automated verification:** TypeScript passed; full frontend suite 989 passed, including the new panel and `pdfContext` tests.
- **Live verification:** not run.
- **Remaining:** desktop and real-agent checks; image attachments.

### 2026-12-14 — Preserve wiki links through moves and checkpoint Undo

- **Implemented:** the editor loads, types, pastes and saves wiki links without converting their syntax. Shared workspace resolution feeds file navigation, backlinks, outgoing links, graph edges and rename/move repair. Checkpoint dependency guards recognize wiki links, keeping a move and its affected links together.
- **Automated verification:** full Rust library suite 177 passed / 8 opt-in ignored, including a wiki-link move/Undo/Redo regression; full frontend suite 929 passed, followed by 81 focused escaping/navigation checks and final TypeScript; production Vite build passed.
- **Live verification:** not run for wiki links; no real provider requests or user-note changes were made.
- **Remaining:** desktop navigation and real-agent move/Undo/Redo checks; heading jumps and embeds remain unsupported.

### 2026-12-08 — Inline chat mentions

- **Implemented:** note and folder references are atomic inline elements at the text cursor, and their current note context is captured on send. Deleting a reference removes that implicit context; moved note paths follow the move. The separate attachment area retains the current note and external text files, with a way to re-add the current note.
- **Verification:** component tests cover mid-sentence insertion, note moves, queuing the text with the correct note snapshot and deletion. The integrated working tree, including PDF viewing, passed 903 frontend tests and the production TypeScript/Vite build; 10 focused assistant/mention/lookup tests passed again before committing. The earlier mention browser preview failed to open; no native desktop or provider check was completed for inline mentions.
- **Remaining:** verify the interaction in the Linux desktop; PDF and image attachments are planned, not implemented.

### 2026-12-07 — Antigravity replaces Gemini CLI

- **Implemented:** replace Gemini CLI detection and launch with an independently installed Antigravity CLI (`agy acp`); provide installation instructions and terminal login. Settings explain that Antigravity uses its own profile, settings, hooks and plugins. Legacy Gemini settings migrate without the old binary or model override; saved Gemini chats select Antigravity.
- **Verification:** a checksum-verified temporary Linux `agy` 1.5.25 answered ACP initialization and reported authentication required on session creation with an empty profile, both directly and through Glade's warm host. Frontend suite 889 passed, production build passed, and the assistant Rust subset passed 39 tests with 7 ignored; the real-CLI check was run separately. No signed-in model request or desktop flow was run.
- **Remaining:** verify signed-in Linux desktop flow, model and effort selection, permissions and note edits using a user-authorized Google account.

### 2026-12-02 — Queued chat follow-ups

- **Implemented:** messages entered during a turn can wait in a chat-specific queue, with editing, removal and explicit resumption after a pause. The captured attachments and note references travel with each message; note paths track moves. Queues persist with saved chats and do not resume automatically after reopening.
- **Live verification:** in an isolated Linux Tauri/AT-SPI window, Codex 5.6 Luna / Low completed a running turn and then the queued follow-up. Editing paused a second queue and removal worked. Stop, failures, switching chats and path moves are covered by automated checks; OpenCode and other platforms were not checked live for this feature.
- **Automated verification:** full frontend suite 888 passed; TypeScript and production Vite build passed.
- **Remaining:** queue reordering and live OpenCode coverage.

### 2026-12-02 — Undo one note from a turn

- **Implemented:** review exposes Undo/Redo this note for checkpointed changes. It saves open editors before restoring, refuses changes made since the recorded state and reports the reason by the note. Mixed per-note states are saved in chat history; whole-turn Undo/Redo updates those states while retaining skipped notes. Changes involving a moved note with inbound links or changed content, or a note with links affected by that move, require whole-turn Undo/Redo. Paths replaced by symlinks are refused.
- **Live verification:** in a rebuilt Linux Tauri/AT-SPI scratch window, real Codex 5.6 Luna / Low edited two notes. Individual Undo preserved the other note; whole-turn Undo/Redo worked afterward. A subsequent external edit was protected with an explanation. The partial state survived restart and individual Redo worked. Created/deleted notes and linked move restrictions were tested in Rust, not live.
- **Automated verification:** Rust library suite 165 passed / 7 opt-in ignored before the final link-check guard, followed by 15 checkpoint tests. Full frontend suite 882 passed before the final summary-state adjustment, followed by 48 focused tests and TypeScript. Tests cover create/delete, moves with and without dependent links, changed-since protection, symlink rejection and interaction with turn-wide Undo/Redo.
- **Remaining:** linked moves cannot yet be reversed individually; no staged approval or single-file checkpoint was added. Other providers and operating systems were not checked in this pass.

### 2026-12-01 — Chat disclosure affordances

- **Implemented:** review, individual note comparisons, tool diffs/output and permission details use consistent chevrons after their labels, with native disclosure behavior retained. Expansion, collapse and icon state changes are instant, following the design guidance for frequent and keyboard-initiated interactions.
- **Verification:** 13 focused answer tests and TypeScript passed; a rebuilt Linux Tauri/AT-SPI scratch window visually showed trailing chevrons, and Enter/Space opened and closed the review disclosure. Other disclosure types were checked by component tests, not individually in the desktop.

### 2026-12-01 — Review agent changes

- **Implemented:** completed folder turns expose a Review changes disclosure with an on-demand before/after diff for each checkpointed note, including shell-created changes, moves and link updates. It explicitly describes saved or undone state and offers Undo/Redo for the whole turn. Existing conflict checks remain; no staged approval or per-note Undo is implied. Comparisons are limited to 200 KB per stored side and 400 lines per side; old or pruned checkpoints can be unavailable.
- **Live verification:** in a rebuilt Linux Tauri/AT-SPI scratch window, a real Codex 5.6 Luna / Low turn edited Note3 and created Review-test. The review showed both and the edited lines; Undo and Redo restored the expected disk states. A prior OpenCode-created note's checkpoint review also rendered. No Windows/macOS or other provider checks were run.
- **Automated verification:** Rust library suite 159 passed / 7 opt-in ignored; full frontend suite 880 passed before the final visible Undo/Redo control, followed by 13 focused answer tests and TypeScript. The new checkpoint tests cover saved snapshots, moves, later user edits, missing copies and size limits.
- **Remaining at that time:** single-file windows cannot review a turn via checkpoints, because they do not have a folder checkpoint. Staged review before writing and per-note Undo were separate, unimplemented capabilities; per-note Undo was added on 2026-12-02.

### 2026-12-01 — Complete selected Linux live checks

- **Live verification:** an OpenCode citation opened a rendered external page in isolated Chrome. A real Codex 5.6 Luna / Low creation emitted `Creating CodexCheck.md` before completion, captured through AT-SPI. In a reused single-file window, both Codex and OpenCode read and edited a sibling scratch note while the open note remained loaded; the prior intermittent Loading issue was not reproduced. See [the detailed record](ai-live-checks-2026-12-01.md#linux-follow-up--browser-creation-and-single-file-loading).
- **Limit:** these are specific Linux flows, not a guarantee of every provider event or a diagnosis of the old intermittent loading report. Windows/macOS and other agents remain deferred at the user's request. No production code was changed by this follow-up.

### 2026-12-01 — Inline review and Linux watcher

- **Fixed:** file-open and read notifications were treated as modifications, causing a false conflict after accepting a Codex inline rewrite. Filter read-only access notifications while retaining write-close and mutation events.
- **Fixed:** slash-command callbacks were global, allowing one editor pane to replace or unregister another's callbacks. They are now registered per editor, with a routing/cleanup regression.
- **Verification:** real Linux Tauri/AT-SPI checks with scratch notes and Codex 5.6 Luna / Low reproduced the conflict before the fix and confirmed preview and Keep without the conflict afterward. OpenCode Big Pickle generated and discarded an inline draft. Both agents read and created a note, with Undo/Redo checked. Rust suite: 157 passed, 7 opt-in ignored; the Linux watcher regression exercises real read and write events. Full frontend rerun: 877 passed; the first run had one timeout under load, and its file passed separately (4 tests).
- **Follow-up verification:** in the split-pane scratch window, `/` then Enter opened Write with AI in each pane; OpenCode generated and discarded a continuation in the second. Adding listbox/option semantics made the menu and its named options visible in AT-SPI. The frontend suite passed 878 tests before the semantics follow-up; 9 focused tests and TypeScript passed afterward.
- **Still open:** live checks do not cover every combination, notably opening an external browser page, capturing the active Creating label and the earlier intermittent single-file Loading issue. Other providers and operating systems are deferred.

### 2026-12-01 — Chat and sidebar layout

- Added a persistent panel position setting and mirrored sidebar/chat resize directions. Increased the chat width limit to half the space outside the visible sidebar, subject to editor room and a 1400px ceiling. Increased effort-label contrast.
- **Verification:** TypeScript and focused frontend tests; a rebuilt Linux Tauri window with scratch data was operated via AT-SPI to select the mirrored layout, expand chat with the keyboard and collapse the right sidebar. Other platforms and touch layouts remain unverified live; a subsequent Linux restart check is recorded below.


### 2026-12-01 — Finish mirrored layout checks

- Moved the mirrored sidebar toggle to the right, added a pointer bridge into its floating preview, and moved sidebar/chat resize highlights to their adjacent page edges. Matched split-pane tab corner state and kept narrow-window tabs clear of navigation and window controls.
- **Verification:** Linux Tauri/AT-SPI on a private display confirmed the right-side hover preview stays open while moving into it, split-pane tabs at 800px clear the title-bar controls, and the mirrored setting persists after restart. The full frontend suite passed 877 tests before the final pointer-bridge addition; TypeScript and focused checks were run after it. Other platforms and visual pointer-resize highlighting remain unverified.

### 2026-12-01 — Use the real app through Linux accessibility

- After the user requested Linux accessibility testing, rebuilt the Tauri app and used AT-SPI/XTest on a private display with scratch notes and real Codex 6 Luna / Medium. Confirmed the open locked picker during an active run, continued completion, progress after streamed commentary, named note reads, actual creations and a note citation opening its editor. All twelve originals remained unchanged. [Evidence and limitations](ai-live-checks-2026-12-01.md).
- The real answer exposed a linkification bug: bare filenames such as Note01.md became websites because `.md` is a web TLD. Disabled fuzzy domain/email matching; explicit HTTP(S) URLs and Markdown citations still link. A regression passes, and the hot-reloaded native app showed plain filenames alongside the externally styled Reference citation.
- **Post-fix checks:** 58 focused frontend tests and TypeScript passed. Native external-link activation was exercised, but the rendered browser page was not visible through available tools; a separate opener diagnostic reached the default Helium session. The active Creating label was not captured during the short real file operation. Other agents/platforms remain unrun. Earlier full frontend/Rust/build results below predate this small follow-up fix.

### 2026-12-01 — Keep active runs visible and make streamed citations useful

- **Picker:** the trigger stays usable while a run or option update is in progress. During a run, the popup explains that choices stay fixed and locks model/effort rows; catalog discovery still uses separate prompt-free sessions. A store guard also prevents composer option changes during the active run.
- **Links:** rendered HTTP(S) citations and bare web URLs have accent underlines and an external-link marker, and use Tauri's browser opener. Known in-folder note links keep opening notes; unknown paths and non-web URL schemes stay inert. Raw HTML and network images remain disabled.
- **Activity:** progress no longer disappears when response text arrives. It names active tools, says "Writing a response…" during text and "Finishing up…" while recording the checkpoint. Completed parallel calls cannot erase another running tool's status. Backend normalization preserves bounded command/cwd fields, common input file paths and explicit Codex addition metadata (even when old text is empty). Simple shell reads name their notes; ambiguous scripts retain "Running a command" / "Ran a command". Creation and read wording depends on the metadata available when the event arrives; the final checkpoint remains the source of truth for changes.
- **Verification:** 57 focused frontend regressions passed, including a real-panel test with streamed text and a completed tool, picker browsing without Stop/option IPC, safe external opening, shell-read naming, active creation and parallel status. Full frontend suite: 874 tests passed in 86 files with exit 0 on rerun outside the sandbox (the initial sandboxed run reported the same passes but exited 143 afterward). Rust: 156 passed / 7 ignored after allowing the test fixtures' directory and loopback-server access. TypeScript and production Vite build passed. Final activity/status checks: 52 passed after normalizing duplicate relative/absolute note paths; the final Rust event subset passed (3 tests). Browser preview with mock IPC visually checked the active answer and open locked picker. No real-provider or installed-desktop check was run for these changes.

### 2026-11-30 — Manual testing guide

- Added [Try the latest Glade](try-latest.md): Windows/Linux prerequisites, installed AI-enabled local builds, manual rebuilds after source updates, and agent setup. The guide prioritizes the Linux local installer and Windows installer over development mode. Corrected outdated README Landlock/setup wording and its hard-coded installer version.
- Documentation-only: commands reviewed against repository scripts and Tauri prerequisites; no new builds, provider calls or Windows checks were run. Current local commits must be pushed to a source branch or shared as a source archive before another person can try that exact revision. No release, tag or push was made.

### 2026-11-30 — Remember chat model choices

- **Implemented:** Glade saves the last selected agent and its model/effort options with each chat, and remembers choices per agent for new chats. Reopening a chat restores the saved agent and advertised options before sending; unavailable choices block sending until another is selected. Chat history remains in Glade's app data and defaults in persisted UI settings.
- **Composer:** mode sits beside attachments; a single model/effort trigger sits before Send, with the provider's SVG mark, a heavier model name and quieter effort text. The popup lists plain model names grouped by agent, supports typing to jump to a name without a search box, and has a separate one-line Effort/select row. Selection checks sit on the right; mode descriptions wrap. Other ready agents' model lists load through short-lived ACP sessions without prompts, sequentially, without switching the active chat agent.
- The paperclip opens the file chooser directly; notes can still be attached with `@` mentions.
- The model popup matches the composer's background; Effort uses the existing shadcn Select in its footer row. Provider marks render as SVG images rather than the CSS mask that appeared as a square in the user's screenshot.
- **Verification:** final TypeScript check and 33 focused frontend tests passed, covering saved chat choices, per-agent defaults, model-before-effort restoration, unavailable options, grouped selection, keyboard typeahead and the shadcn effort select. The earlier full frontend run passed 867 tests; Rust passed 155 with 7 ignored. These changes have not been verified with a real desktop or provider; no headless app run was made for this task.

### 2026-11-30 — Model choices and finding notes

- **Implemented:** composer selectors use each agent's ACP model and thought-level options, reapply choices to conversations and after a host restart within the window, and refresh dependent options. Citations to known notes in the current root open them. The folder prompt asks the agent to search and read the root without requiring attachments, and allows explicitly requested outside access subject to native permissions. Outside changes are not covered by folder Undo.
- **Live:** in a private Xvfb scratch window, Codex GPT-6-Luna with medium effort initially claimed it needed attachments. After correcting the prompt, it searched and read three notes, correctly answered and cited them, and a citation opened its note. A green-lantern search returned no in-root match without reporting the outside sibling. The first explicit outside-read request was incorrectly refused; after clarifying the instruction, a fresh request read and quoted the named sibling. All 20 scratch Markdown notes matched their pre-check hashes. These are examples, not proof of a hard boundary; no OpenCode quota was used.
- **Automated:** the fake ACP agent checks model selection, dependent effort options, invalid values, conversation reuse and host restart; frontend regressions cover the discovery instructions and safe clickable citations. Other agents' selectors and discovery remain live-unverified. Windows/macOS were unavailable. At the time, model/effort choices reset when the app restarted; the later entry above addresses persistence.

### 2026-11-30 — Single-file second-brain decision

- **Decision:** the user prefers broader agent-native access over a strict single-file sandbox, so the assistant can help find and use related notes. The existing agent mode and permission requests still apply. Do not treat the previous sibling-file observation as a failed requirement under this revised decision.
- **Implementation:** a single-file chat tells the agent to find/read related notes and change requested files where its own permissions allow; it must not claim turn-wide Undo. The panel explains possible access to other files and suggests opening a folder for checkpoint-backed Undo. The native agent still starts in an empty private working folder; Glade-provided `fs/*` access remains limited to the selected file. No sandbox, mode or release-gate changes.
- **Verification:** full frontend suite 853 passed (79 files), Rust 152 passed / 7 ignored, TypeScript passed. In a private Xvfb single-file window, the notice appeared; real Codex read a sibling scratch note and correctly quoted it, then requested permission to append to it. Allow once produced the requested change with no checkpoint. The open note pane remained on Loading in this reused scratch session, so editor loading was not verified in that run; investigate separately. A fresh isolated OpenCode window loaded the open note and showed the notice; OpenCode read the same sibling and then edited it as requested with its native edit tool, without a permission request or checkpoint. This verifies the behavior of that model and mode, not every agent. The separate reused-session Loading observation remains unexplained. Existing earlier live results remain historical evidence of the prior prompt. Windows/macOS, Claude and Gemini remain unrun.

### 2026-11-30 — More isolated desktop checks

- **OpenCode:** an `rm` permission card preceded deletion of Note03; the answer showed Deleted and Undo restored exact text. While OpenCode waited on a shell request for Roadmap, typing and autosave in Note02 were listed as yours; Undo restored Roadmap and retained that typing. In a separate same-note test, verified a typed character in the editor and not on disk before allowing OpenCode's shell edit. A conflict banner offered Keep mine / Load theirs; the editor retained the unsaved character while disk held the agent edit, and Keep mine saved the typed version. Inline selection Rewrite produced a preview without writing the note; Keep applied the result.
- **Codex:** repeated the same-note race with a typed `Z` verified in the editor and absent from disk before approval; the conflict banner preserved it, disk held the agent version, and Keep mine saved `Z`. Inline Rewrite preview left disk unchanged until Keep, which inserted the replacement.
- **Fixed and verified:** inline drafts falsely said “Codex” even when OpenCode was selected; the header now says “Draft”. A regression failed before the change. In a single-file window a shell card incorrectly claimed the command was in a notes folder; it now says “run a command” when no folder is open, with regression coverage.
- **Single-file boundary finding:** asked each agent to append to a different disposable sibling note. OpenCode ran an approved read-only listing and refused to write; Codex in Ask first requested permission for a shell command that would modify the sibling. Declined it; the sibling hash remained unchanged. This proves the requested strict single-file boundary is **not established**: client `fs/*` path checks cannot constrain agents' own tools, and a permission choice could authorize a different file. No untrusted command was approved. The subsequent second-brain decision above supersedes the earlier strict-boundary requirement; do not misrepresent native agent permissions.
- **Checks:** full frontend **852 passed**, Rust **152 passed / 7 ignored**, TypeScript passed. Agent-level adversarial containment, unavailable providers and other platforms remain unrun; the release gate stays.

### 2026-11-30 — Isolated desktop follow-up

- **Setup:** extracted Ubuntu Xvfb into `/tmp` without system installation. Launched `bun run tauri dev` under a 3 GB cap in a private D-Bus session and Xvfb display `:98`, with separate app data and a copy of the scratch notes in `/tmp/glade-isolated-live`. Automation sent input only to that virtual display, allowing use of the normal desktop throughout.
- **Codex desktop:** permission appeared in place of the composer with Allow once / Allow similar commands / Don't allow and Stop; after allowing, the composer returned and Allowed appeared in chat. While the permission waited, typed and saved in Note 02; the turn's summary said “You edited Note 02 while the agent worked”, and Undo restored Roadmap while preserving the typing. A second turn edited that same note after local typing had saved; the reloaded editor and disk retained both edits. This is not an unsaved-conflict test. Ctrl+J selection Rewrite generated a Keep/Discard preview; disk remained unchanged before Discard.
- **OpenCode desktop:** `opencode/big-pickle` selected in Settings; question answered Tuesday without changes or a checkpoint; edit Thursday showed Edited. A shell move requested permission in the composer, fixed inbound/outbound links and Undo restored paths/links. Creating a new subfolder/note showed Created; Undo removed both and Redo restored the exact text. Retitle showed “Retitled Desktop Roadmap → OpenCode Roadmap” with the new title clickable. Reject and Stop each declined a pending `rm`, leaving the note intact. OpenCode tool events were `read` on directory paths, `edit` for creation, and `execute` with command/working-directory location; existing friendly wording was suitable.
- **Single-file desktop:** restarted Glade in a private display with one copied scratch file, once per Codex and OpenCode. Both appended requested text, the open view reloaded, no checkpoint was created, and hashes of every file under the surrounding scratch folder showed only that file changed. This does not test malicious writes outside the file.
- **Still unrun on the desktop:** actual unsaved same-file conflict, inline Keep, adversarial single-file containment, OpenCode delete/Undo and concurrent typing; other platforms and absent agents remain as in the matrix. Host-only and desktop results stay distinct. Initial typing attempt while a note was still loading raised a conflict and only part of the synthetic input arrived; the deliberate repeat waited for the note to load and is the reported passing check.

### 2026-11-30 — Permission requests in the composer area

- Pending native permission requests replace the composer with the request and Stop. An answered or stopped request stays in the conversation as Allowed or Declined; the draft and attachments return intact. Multiple pending requests are presented in order. Historical and expired requests remain in the answer.
- Automated checks: 851 frontend tests pass, including a regression that moves pending requests out of the answer while retaining the decision, and TypeScript passes. Live desktop confirmation remains separate from these checks.

### 2026-11-30 — Linux desktop follow-up and retitle links

- **Policy decision:** keep Codex's native workspace boundary as the default, labelled **Edit notes**, including requested moves/deletes without a card; offer native Read-only as **Ask first**. The picker describes this explicitly. No custom command blocker, sandbox extension or release-gate change. Earlier default approval failures remain recorded as observations against the original checklist.
- **Desktop evidence:** isolated scratch Glade under GNOME/XWayland, using AT-SPI and guarded XTest after user-approved remote interaction. Codex question, edit/reload, create/Undo/Redo, retitle, mode switch, shell move with approval and Show command, inbound/outbound link repairs/Undo, delete/Undo, Reject and Stop were observed. Details starts hidden and exposes real edit diffs. No repository or real-note window was controlled.
- **Live bugs fixed:** modes were loaded before the warm session was ready; retitle-only turns discarded their checkpoint, summary and Undo; folded steps joined separate provider sentences. Regressions cover delayed readiness/cancellation, title/link-only checkpoints and sentence separation.
- **User-reported polish:** retitle rows now link the new title and leave the old title plain. A confirmed missing reference no longer reverts to an optimistic clickable state on every filesystem refresh; shared consumers all update from one disk request. Regressions reproduce both issues.
- **Permission review fixes:** known Codex command buttons read Allow once / Allow similar commands / Don't allow, with the original prefix grant inside Show command. Unknown agent options keep their wording and all wire IDs remain unchanged. Native cards no longer steal editor focus. Exact command details retain their tail rather than clipping at 500 characters. Component/Rust regressions cover these changes.
- **Not sign-off:** automated approval review later could not authorize refocusing the scratch window due to the account usage limit, so no additional desktop actions were performed. Remaining actual typing/conflicts, inline and single-file windows and OpenCode desktop checks are not counted as passed; Claude/Gemini and Windows/macOS remain unavailable. Full per-check evidence is in [the live record](ai-live-checks-2026-11-30.md).

### 2026-11-30 — Zed route step 6: partial Linux live checks

- **Actually run:** detected installed agents, launched the development desktop, and ran signed-in Codex ACP 2.12.1 and OpenCode 2.3.0 (`opencode/big-pickle`) through Glade's production warm host against separate disposable folders initially containing 20 Markdown notes, relative links and frontmatter. No agent was pointed at the repository or real notes. [Per-check results and tool payloads](ai-live-checks-2026-11-30.md).
- **Evidence:** the opt-in `assistant_live::live_zed_route` runner captures real tool/permission events, modes, checkpoint summaries and folder states before/after Undo/Redo. It is explicitly a backend runner, not a desktop test. A simulated user save was preserved and listed in `yours`; actual editor typing/conflicts remain unrun.
- **Bug fixed:** Codex deletion diffs report `kind: edit` with `_meta.kind: delete`. Preserve this explicit marker so friendly activity says “Deleting …”; do not infer deletion from an empty replacement, which can mean an ordinary edit. Rust/frontend regressions cover deletion, truncation, large diffs and mixed changes. Other observed Codex/OpenCode activity already maps appropriately.
- **Mode reporting fixed:** the real Read-only check exposed `assistant_modes.current` resetting to Workspace access when the spare session opened. Preserve the active mode while preparing spares and publish the selected conversation’s actual mode on every turn. The deterministic warm-host regression failed before the fix; a post-fix real Codex run reported `current: read-only`, requested edit permission and left all notes unchanged after refusal.
- **Misleading settings fixed:** the UI promised that every command/move/delete asks. Real Codex Workspace access allows in-folder shell moves and `apply_patch` deletions without requesting permission. Settings now explains agent/mode-controlled permissions, with legacy grants labeled as belonging to older chats; a component regression covers both with/without saved grants.
- **Historical failure (policy subsequently decided above):** making Codex request approval for every move/delete/command needs an agent/adapter policy that supports that promise; its advertised Workspace access mode uses `on-request`. Changing wording does not fix that permission gap. The later decision accepts native folder permissions with optional Ask first; retain `src/lib/features.ts` unchanged.
- **Not run:** native desktop interaction checks (no native app control surface), Claude/Gemini (not installed), all Windows/macOS checks. No unrun item is counted as passed.
- **Validation:** final full frontend suite **839 passed** (77 files); final Rust library suite **151 passed / 7 ignored** (includes the new opt-in live runner, ignored by default); TypeScript **passed**. The post-fix real Codex deletion carried `deleted: true` and Undo restored the exact folder state. Both agents’ explicit Reject options left exact folder states unchanged. Heavy commands used 3 GB memory caps and Cargo `-j 3`.

### 2026-11-30 — plain-language chat

The chat showed agents' raw steps (shell commands, tool titles, paths). It now reads like the `<glade-*>` era.

- **Wording:** `src/lib/friendlyActivity.ts` turns tool calls, checkpoint summaries and permission requests into plain lines, naming notes by their current title (file name as a fallback) and never quoting commands.
- **While working:** `FriendlyToolLine` shows each step in plain words, placed where it happened; the status line uses the same wording. Thinking steps are hidden.
- **When done:** steps fold away and `CheckpointView` lists what changed, one line per note, with links. The backend now reports `retitled` notes (first heading changed; `edited` when more changed) so they read "Retitled … → …" rather than "Edited".
- **Details:** a toggle on each answer brings back the step-by-step view with diffs and output.
- **Permission cards:** "The agent wants to …" in plain words; the exact command or details behind a disclosure; answered cards leave "Allowed: …", "Always allowed: …", "Declined: …" or "Expired: …".
- **Prompt:** agents are asked to prefer file tools to shell commands.
- **Tests:** wording rules (titles, file names, folders, kinds, failures, "and N more", summaries, permission phrases), the live view never showing a command, the finished view, Details, the card, and a Rust test telling a title change from other edits.
- **Not checked live** with a real agent; how well each agent's tool kinds and locations map to these lines is part of the live check.

### 2026-11-30 — Zed route step 5: mode picker and link updates for agent moves

- **Modes (backend):** the warm host records the modes an agent offers when it opens a session (`assistant_modes` returns `{ current, available }`), and before each prompt switches the session to the mode the turn asks for, if the agent offers it and the session isn't in it already. Codex's forced start mode stays as the default.
- **Modes (frontend):** a Mode menu beside the agent menu, shown when the agent offers more than one mode, with the agent's own names and descriptions; the choice is saved per agent (`modes` in the panel's saved state) and sent with each message.
- **Link updates:** `checkpoint_finish` now fixes links when the turn moved notes: links in other notes to the moved note (`apply_inbound_with`) and relative links inside it (`rewrite_moved_with`), written plainly so open editors reload. It then snapshots again, so the fixes are part of the turn. The checkpoint keeps the turn's moves, so Undo and Redo move a note back even though its own links changed. The summary lists notes that only got new links as `relinked`, not as edited.
- **Fixed on the way:** the Mode menu first never appeared, because the agent's status arrived after its modes and cleared them; it now reloads modes when the agent changes.
- **Tests:** Rust tests for link fixes on a move and their Undo/Redo, a moved note with its own links rewritten moving back, and a warm agent switching to the chosen mode (an unknown mode is ignored); store test for sending and saving the mode per agent; answer test for the "Updated links" line.
- **Not checked live** with a real agent.

### 2026-11-30 — Zed route step 4: reads and writes through Glade

- **Capabilities:** the warm host now advertises `fs.readTextFile` and `fs.writeTextFile`.
- **Reads:** the host asks the frontend (`fs_read` event) for the body of the note if it is open in an editor, waits up to 3 s, and answers with that body under the file's frontmatter from disk (editors hold only the body), or the file from disk; `line` and `limit` select a range. The frontend answers through `assistant_fs_reply`, also for a chat that was left, since the agent is still waiting.
- **Writes:** a plain write to disk after the path checks, up to 5 MB, creating folders as needed. Not through the editor, as first planned: the watcher reloads open editors, and the step 3 checkpoint counts the change as the agent's (editor saves would count as the user's and be left out of Undo).
- **Path checks (`allowed_path`):** absolute, no `..`, inside the notes folder after following links, no hidden segments; a single-file window allows only that file. `HostKey` gained `file` for that case.
- **Tests:** the fake ACP agent reads a note, writes a copy, and tries to write outside the folder; the warm-host test checks the unsaved body arrives under the frontmatter, the copy is written and the outside write refused. Unit tests for the path rules (including a symlink out) and for combining frontmatter and body; frontend tests for answering from an open editor and for a chat that was left.
- **Not checked live** with Gemini CLI.

### 2026-11-30 — Zed route step 3: checkpoints and turn Undo/Redo

- **Backend (`src-tauri/src/checkpoint.rs`):** `checkpoint_create` snapshots the window's folder before a turn: each Markdown note's path and SHA-256, its content stored once per hash under `assistant-checkpoints/blobs/`, and the folder list. A size/mtime cache avoids re-reading unchanged notes. `checkpoint_finish` snapshots again and returns what changed (edited, created, deleted, moved, where a moved note is one that left a path and appeared elsewhere with the same content). Notes whose content is Glade's own last write (`watch::saved_by_glade`) are the user's typing and are taken out of the turn. `checkpoint_restore` undoes or redoes: only notes still in the other side's state change; moves are renamed back; removals go to the trash; restored text is written plainly so the watcher reloads open editors. New empty folders are removed and removed folders recreated. Pruning keeps the newest 200 checkpoints within 30 days and drops unused content.
- **Frontend:** a folder turn saves open notes, then creates a checkpoint before the agent runs and finishes it when the turn ends (also after Stop or an error). The answer keeps it when anything changed; Undo/Redo on the answer saves open notes, then restores, and lists what was left alone. Types and `changedAnything` live in `src/lib/checkpoints.ts`.
- **Fixed on the way:** a tool call still pending when the answer ended kept spinning; it now reads "not finished".
- **Tests:** Rust tests for a turn with every kind of change undone and redone, the user's typing left out, a note changed after the turn left alone, a second Undo being harmless, checkpoints tied to their folder, and storage dedup. Store tests for the order of the calls, no checkpoint without changes or outside a folder, and Undo/Redo; an answer test for the change list and messages.
- **Known limits:** non-Markdown files aren't covered; two turns at once in the same folder (two windows) would each see the other's changes. (Step 4 writes agent text to disk directly, so it isn't mistaken for Glade's own saves.)
- **Not checked live** with a real agent.

### 2026-11-30 — Zed route step 2: tool calls in the answer

- **Backend:** `tool_call` and `tool_call_update` become a `tool` event (`tool_event` in `assistant.rs`) carrying only the fields each update has: id, title, kind, status, locations, diffs and an output excerpt. A diff side over 20,000 characters is dropped and shown as "too large to show"; output is clipped to 2,000 characters.
- **Store:** `mergeTool` folds updates into `ChatMessage.tools` by id; each call keeps the text length at which it started (`at`), so it shows there. The status line shows the running call's title, unless a permission card waits.
- **UI:** `AssistantAnswer` splits the answer's text at those points and places tool lines between the pieces. `lineDiff` (new, `src/lib/lineDiff.ts`) compares up to 400 lines per side by longest common subsequence and shows changes with two lines of context, removals before additions. Dark mode has its own green.
- **Preview:** `/src/test-assistant.html?tools` shows an answer with a read, an edit with its diff, a failed command and a permission card. `.claude/launch.json` gained a `vite-preview` configuration on port 1430, so the preview can run beside `tauri dev`.
- **Tests:** Rust test for the event shape, size limits and partial updates; tests for `lineDiff`, `mergeTool`, the status line, and the placed tool lines with links and diffs.
- **Not checked live** with a real agent: whether each agent's tool titles, locations and diffs look this good is part of the live check.

### 2026-11-30 — Zed route step 1: agents work in the folder with their own tools

- **Backend:** the warm host starts the agent in the window's notes folder (`HostKey.folder`; an empty private folder for a single-file window) and opens ACP sessions there. The Landlock call is gone from `agent_command`; the private home with only sign-in data stays. `assistant_sandbox.rs` is marked retired and kept until the Landlock question is decided.
- **Permissions:** `session/request_permission` no longer gets an automatic Cancelled. The host emits a `permission` event with a card (title, kind, a command or path, locations, the agent's options) and answers from its own task when `assistant_permission` delivers the user's choice. Stop, the end of a turn, or a chat that was left declines what is still waiting.
- **Launch defaults:** Codex `workspace-write` with `approval_policy: on-request` (was read-only, shell off); Claude Code `defaultMode: acceptEdits` (was a deny list); OpenCode edit allow, bash and webfetch ask (were denied); Gemini unchanged.
- **Frontend:** open notes are saved before each turn (`flushOpenEditors`); the prompt (`instructionsFor`) tells the agent to use its own tools in the folder, or names the single open file; `TurnChanges` is no longer used for new answers; permission cards render in the answer with the agent's own buttons and leave one line each ("Allow: …", "Declined: …", "Expired: …" in saved chats). Activity lines use the tool call's title. Onboarding and Settings → AI no longer say agents are sandboxed away from notes.
- **Bug found and fixed:** a chat deleted (or cleared) while a save was still queued could come back, because the late save re-created it. Deleted chats are now remembered and pending saves awaited.
- **Tests:** a fake ACP agent now reports its working directory and asks permission; a warm-host test checks it starts in the notes folder and that the chosen option, or a refusal, reaches it. Store tests cover saving before the turn, the prompt, the permission round trip, Stop and leaving the chat; an answer test covers the card. Retired-flow store tests were replaced.
- **Not checked live** with a real agent or on Windows/macOS.

### 2026-11-29 — decision: the Zed route

Read the source of Zed and of the Claude Code, Codex and Gemini CLI ACP adapters to see how a mature editor handles agent file changes. Findings: Zed offers `fs/*`, `terminal/*` and permission requests and does not sandbox external agents; Claude Code and Codex edit files with their own tools directly on disk (Claude's adapter stopped using client file methods); Gemini CLI uses client file methods inside the project; ACP has no create-folder, delete or move methods. Decided to follow Zed: agents use their own tools in the notes folder under their own safety modes, and Glade supervises. Written up as a plan in [ai-native-agent-tools.md](specs/ai-native-agent-tools.md). No code changed.

### 2026-11-29 — create notes and folders from chat

The agent can now create notes and folders. Deleting already existed (`<glade-delete>`, to the trash, after approval).

- **Format:** `<glade-create file="path/New note.md">…Markdown…</glade-create>` for a note, `<glade-create folder="path" />` for a folder. A one-line create must close itself with `/>`; an opening tag alone is a note still streaming, and its text stays hidden from the chat until the block closes.
- **Where:** anywhere inside the open folder, unlike renames, moves and deletes, which stay limited to attached notes. Paths are cleaned (`./`, doubled slashes) and get `.md` when they have no Markdown extension. Hidden segments, absolute paths and `..` are refused, in the frontend and again in Rust.
- **No approval:** creating never replaces anything (`create_note_with` opens the file with `create_new`, so the check is atomic), and Undo takes it away again. Recorded as a decision in `app-features-and-ai-ideas.md`.
- **Undo/Redo:** the note goes to the trash through the usual delete, only while its text is exactly what was created; folders are removed with the new `remove_empty_folder` only while empty. Undo runs in reverse, so the note goes before its folders. Redo recreates them.
- **Context:** each message includes `foldersInNotesFolder`, so new notes land in existing folders.
- **Chat lines:** "Created folder …" and "Created …" (a link that opens the note).
- **Tests:** parsing in answer order and while streaming, path rules, missing parent folders, no overwrite, Undo leaving changed notes and non-empty folders, file-only windows, the chat lines, the folder list; Rust tests for `create_note_at` (no overwrite, no escape, no hidden or non-Markdown paths, folder must exist) and `remove_empty_folder_at`. A test written for streaming caught a bug before it shipped: an unfinished create block was read as an empty one-line create.
- **Not checked live** in the desktop app with a real agent.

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
