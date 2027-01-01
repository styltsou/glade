# AI assistance through ACP

Status: ACP assistance and Zed route steps 1–5 are implemented with four agent integrations. Step 6 has partial Linux Codex desktop and Codex/OpenCode real-provider host checks; remaining desktop cases and other platforms remain unverified. The older MCP tool design below remains planned.
Reviewed: 2026-11-30.

For the current checklist, latest verification and remaining work, see [AI feature progress](../ai-progress.md). This specification also contains historical proposals; they are not completion claims.

For trying current source builds without a release, see [Try the latest Glade](../try-latest.md).

> **Direction (2026-11-29):** AI is moving to the Zed route: agents work in the notes folder with their own tools, and Glade supervises. Before changing AI code, read [Agents work with their own tools](ai-native-agent-tools.md): it says what to keep from the current design, what is being retired (the `<glade-*>` action blocks and the Linux-only sandbox) and the order of work.
> That plan supersedes the MCP tool design and the Linux sandbox requirement described below.

## Implemented slice

- **Wiki-link move dependencies (2026-12-14):** checkpoint link repair and individual-Undo guards use the shared workspace resolver for `[[Note]]` and `[[Note|label]]` links. Automatic repairs preserve aliases and fragments; moving a linked note and undoing its dependent link updates stay together. Rust regression coverage includes whole-turn Undo/Redo. No live desktop/provider validation has been run for wiki links; see the progress record.

- **Inline chat mentions (2026-12-08):** `@` inserts a note or folder reference at the cursor instead of moving it into the attachment area. Deleting the reference removes its implicit context, and its path follows note moves. The separate area holds the current note and external text-file attachments; the current note can be re-added. Focused component tests cover insertion, queuing with note context and deletion; native desktop and live-provider verification remain outstanding. Image attachments are not yet supported.
- **PDF references (2026-12-23):** a focused PDF is the current item, with its own removable chip, and `@` can mention PDFs. A PDF is sent as its path rather than its text, with the page in view and any selected text when its viewer is open; the agent reads it with its own tools. Automated tests only; desktop and real-agent checks remain.
- **Antigravity CLI (2026-12-07):** replaces Gemini CLI; Glade finds a separately installed `agy` and runs `agy acp`, with a link to Google’s install instructions and terminal sign-in. Antigravity uses the user profile and OS keyring, so its settings, hooks and plugins apply; Glade cannot reliably infer keyring sign-in status. Old Gemini executable/model overrides are discarded on migration. An isolated real Linux CLI handshake and authentication-required response passed; signed-in desktop and provider flows remain unverified.

- **Queued follow-ups (2026-12-02):** a running turn accepts up to ten follow-up messages, sent in order after successful completion and checkpoint finalization. Each message can be edited or removed; editing, Stop, errors and leaving or reopening a chat pause the queue until explicitly resumed. Attachments are captured when queued and note paths follow moves. A Linux desktop Codex check covered automatic sending, editing and removal; other cases have automated coverage, with OpenCode live coverage remaining.
- **Per-note checkpoint Undo (2026-12-02):** each note in a folder turn's review can be undone or redone, with open editors flushed first and changed-since notes left untouched. Mixed states persist and interact with whole-turn Undo/Redo. Moved notes with inbound links or changed content, and notes whose links are tied to a move, require whole-turn Undo/Redo. Linux Tauri/AT-SPI verified Codex editing two scratch notes, independent Undo, whole-turn Undo/Redo, conflict protection and restart persistence; creation/deletion and move guards have automated coverage. Single-file windows have no folder checkpoint.
- **Chat disclosures (2026-12-01):** review, note comparisons, tool diffs and output, and permission details show a trailing chevron reflecting their native expanded state. They open and close immediately. Focused component checks cover the placements; Linux Tauri/AT-SPI confirmed the review disclosure visually and with Enter/Space.
- **Turn change review (2026-12-01):** folder turns offer Review changes, with per-note before/after comparisons loaded from checkpoint copies for edits, creations, deletions, moves, retitles and link updates, including changes made by shell. The UI states whether changes are saved or undone and retains whole-turn Undo/Redo; it does not stage edits before writing. Large comparisons and unavailable checkpoints are reported. Single-file windows do not have folder checkpoints. A Linux desktop check covered a real Codex edit/create and Undo/Redo, plus review of an existing OpenCode creation; other platforms remain unchecked.
- **Inline review and file watching (2026-12-01):** selection rewriting already offers a draft with Keep/Discard. Read-only watcher events are ignored so a note read does not cause a false external-edit conflict; actual writes still reach conflict handling. A real Linux desktop check reproduced the conflict before the fix, then confirmed Codex 5.6 Luna / Low Keep without it. OpenCode Big Pickle generated and discarded an inline draft. Slash callbacks are scoped to each editor; `/` then Enter opened Write with AI in each of two panes, and OpenCode generated a continuation. Menu and option semantics are exposed to AT-SPI. See [verification](../ai-progress.md#latest-verification--2026-12-08).

- **Panel layout (2026-12-01):** Settings → Appearance → Sidebar position persists the sidebar on the left or right, with the chat on the other side. Chat width is bounded by half the space outside the open sidebar, editor room and a 1400px ceiling. The sidebar, never the chat, closes when the pages run out of room; under a 640px window the chat floats over the pages (2026-12-29). Linux desktop AT-SPI checks covered selecting the layout, keyboard chat resizing and collapsing the sidebar; a later Linux desktop check also covered right-side hover preview, split panes at 800px and layout persistence after restart; other-platform checks remain.

- **Active runs (2026-12-01):** the model/effort popup can be opened while the agent runs; selections stay locked until completion, and browsing neither stops the run nor changes its model. A visible status remains through response text, tool gaps and checkpoint finalization. It describes active tools, writing and finishing; completion of one parallel tool preserves the other's status. Tool input paths and explicit Codex addition metadata survive normalization, enabling named reads and "Creating …" before completion. Simple read-only shell commands also name their notes; unrecognized scripts say "Running a command" / "Ran a command". Adapters or scripts without file/action metadata cannot guarantee a detailed live step. Automated regressions and the mock browser preview cover this. Linux Tauri/AT-SPI checks with real Codex confirmed the open locked picker, continued completion, progress after text, named reads, a captured active Creating label and local citation navigation; an OpenCode citation opened a rendered page in isolated Chrome. Bare Markdown filenames stay plain rather than being linkified as web domains. See [native results](../ai-live-checks-2026-12-01.md); other providers/platforms remain pending.
- **Model and effort choices:** the composer offers model and thinking-level selections advertised through ACP, including changed effort choices after a model switch. Each saved chat remembers its last agent and its selections per agent; the last selections per agent are defaults for new chats. Choices are restored before sending, and unavailable choices require another selection. Agents that do not advertise these options have no composer selector. Persistence and restoration are covered by focused automated tests, not a live desktop check.
- **Combined picker:** model and effort share a trigger before Send, with a provider mark and distinct text weights. The popup groups models by agent with keyboard typeahead, and offers effort through a separate labelled select row. Model discovery uses temporary ACP sessions without sending a prompt or switching the chat; the models found last show meanwhile. Picking another agent's model goes on with the same chat there: each window keeps the agents it has used warm side by side, and the one that takes over gets the conversation so far. New chats start with the agent last picked. Mode remains beside attachments, with wrapping descriptions and checks after labels.
- **Finding notes:** folder chats tell the agent to search and read the open notes root by default, even without attachments, and to access outside files when explicitly requested and permitted. This is guidance, not a sandbox; outside changes are not covered by folder Undo. Markdown references to known notes in the root open those notes, while HTTP(S) citations and bare web URLs open in the browser with external-link styling; unknown paths and other URL schemes remain inert. Codex discovery was checked live; other providers remain unverified.
- **Agents' own tools (Zed route step 1, 2026-11-30):** in a folder window the agent's working directory is the open notes folder, and it reads, searches and changes notes there with its own tools. Its `session/request_permission` requests appear in the chat as a card with the agent's own options; Stop, leaving the chat or the end of the answer declines a request still open. Open notes are saved before each message. With a single file open, the agent gets an empty folder of its own and the file's path; it may use native tools to access related files when requested and permitted. The chat explains that turn-wide Undo is unavailable and suggests opening a folder for checkpoints. Client-provided `fs/*` remains limited to the open file. The prompt no longer teaches `<glade-*>` blocks, and new answers' blocks are not applied; the parser and Undo remain for chats from before. See [the plan](ai-native-agent-tools.md).
- **Tool calls in the answer (Zed route step 2, 2026-11-30):** each tool call shows where it happened in the answer's text, with its kind, status, the files it touched (notes in the folder open on click) and, for changed files, `+added −removed` with the changed lines on demand.
- **Plain-language chat (2026-11-30):** steps read "Reading *Roadmap*", "Creating *Launch*", "Running a command" (exact commands stay behind Details) while the agent works, then fold into a summary of what changed by note title; a Details toggle shows raw steps, diffs and output; retitle summaries link the new title and keep the old title plain, while missing references keep their confirmed state during refresh. Title-only and link-only turns retain Undo. Permission cards ask in plain words with the full command behind "Show command"; known Codex buttons have plain labels and show the original persistent grant scope inside the disclosure. A waiting card replaces the composer until answered, with Stop available; the decision remains in the answer and the draft returns. Cards do not steal editor focus.
- **Modes and link updates (Zed route step 5, 2026-11-30):** the composer offers the agent's own session modes after warm startup (kept per agent), with Codex's presets labelled Ask first, Edit notes, Review for me and Full access; opening a spare session preserves the active conversation's reported mode, and when a turn moves notes Glade updates links to and from them as the turn ends, as part of the turn's checkpoint.
- **Reads and writes through Glade (Zed route step 4, 2026-11-30):** Glade offers `fs/read_text_file` (an open note's unsaved body under its frontmatter, else disk) and `fs/write_text_file` (a plain write to disk), only inside the notes folder, never hidden paths, or the one file of a single-file window. The retired Gemini CLI used them; Antigravity use is unverified. Claude Code and Codex edit with their own tools.
- **Turn Undo/Redo (Zed route step 3, 2026-11-30):** in a folder window each turn is checkpointed (every Markdown note's path and content, stored once per content in app data). The answer lists what the turn changed; Undo puts back whatever is still as the turn left it and Redo the reverse, skipping notes changed since and notes the user edited during the turn.
- **Availability:** not in release builds yet. AI is on in development and in production builds made with `VITE_GLADE_AI=1`; other builds hide every AI entry point (`src/lib/features.ts`).
- Four agents run through ACP v1 and the official Rust SDK: Codex (through `codex-acp`), Claude Code (through `claude-agent-acp`, using the person's own `claude` binary), OpenCode (`opencode acp`) and Antigravity CLI (`agy acp`).
- **Detection:** Glade finds each CLI by name, as Nudge does, and reads its version and sign-in state. It searches the login shell's PATH and common per-user install folders, because a desktop launch does not inherit the shell's PATH.
- **Installs from the ACP Registry:** agents that aren't on the machine install from the [ACP Registry](https://agentclientprotocol.com/registry), as Zed does. Glade ships a snapshot of the four entries and refreshes it from `cdn.agentclientprotocol.com` when it can. Each install goes into Glade's app data, with no PATH changes:
  - **Self-contained builds** (OpenCode, and Claude without a local `claude`) are downloaded and checked against the registry's SHA-256 before unpacking. A download with no checksum is refused.
  - **npm packages** (Codex and Claude when a local `claude` exists) install with Bun or npm, without install scripts.
  - **Your own CLI wins:** when Codex or Claude Code is already installed, the registry adapter is installed without its optional bundled copy of the CLI and uses yours.
  - **Updates:** when the registry has a newer version than Glade's install, the row offers Update.
- **Accounts:** an agent starts with a copy of its sign-in. Before each message Glade compares the account of Codex and Claude Code and starts the agent again when it changed.
- The right chat lives on the sidebar surface. It uses the left sidebar's resize helper and motion tokens, follows the pane/tab layout, and has a mirrored title-bar toggle. Contents and References remain inside the document and can stay open alongside chat.
- The composer has equal 6px side/bottom insets, aligns with the pane bottom, uses the theme accent on focus, and has a square 28px send/stop control with a 7px radius. Context pills are removable and have no checkmarks or keyboard hints.
- `@note` suggestions support arrows, Enter and Escape, and expand as an attached surface behind the composer. The paperclip opens the file chooser directly for UTF-8 text/source attachments; `@` can attach a note, including the current note again.
- Selection Ask AI (`Cmd/Ctrl+J`) and the Write with AI slash action render pending output outside the document. Keep applies the captured range as one undoable transaction. Discard never changes the note; local edits, rename/root changes, raw mode and external conflicts prevent stale acceptance.
- **Chats:** each chat is saved as a JSON file in Glade's app data (`assistant-chats/`), alongside a small index of titles, per folder or opened file.
  - **History:** the panel reopens a folder's most recent chat, New chat keeps the previous one, and the history button lists them with Delete (two clicks).
  - **Clear all:** Settings → AI → Clear all deletes every chat after a confirmation.
  - **Older chats:** chats that lived in window storage move to app data once.
  - **Inline drafts** still live in the window's own storage.
- **Agent sessions:** Glade supplies its transcript and fresh context explicitly when an agent session starts; native provider-session restoration is not implemented.
- **Chat edits (chats from before 2026-11-30):** each completed SEARCH/REPLACE pair applied while the answer streamed. Stopping or cutting off an answer keeps completed edits, with chat Undo; unfinished replacements never apply.
- **Chat renames:** note titles, file names and folders use the app's rename actions. File/folder renames wait for automatic link updates, including links created with `@`. Open tabs, chat attachments and references in saved chat history follow the new paths. Undo reverses the answer's changes in reverse order and leaves later text edits alone.
- **No Glade sandbox (since 2026-11-30):** the Linux Landlock restriction is no longer applied, so AI is no longer limited to Linux. Each agent's own boundary applies instead (see Tool settings below). `assistant_sandbox.rs` is kept, unused, until it is decided whether Landlock stays as an optional extra layer on Linux.
- **Settings and onboarding:** Settings → AI and an optional onboarding section show every known agent with its state and what it needs: Install (with progress and Cancel) or Sign in. Glade updates the agents it installed in the background, once per start. Any number can be connected at once. Claude Code and Codex show the email of the account they are signed in with. An install goes on when the view closes, and every window shows its progress. There is no runtime path to set: Glade finds the agent on `PATH` or installs it. The model is chosen only in the chat, and the composer's agent menu switches between ready agents.
- **Sign-in:** Glade reads the sign-in methods each agent announces over ACP:
  - **Browser:** the agent opens the browser through ACP `authenticate` (Codex's ChatGPT sign-in).
  - **Terminal:** Glade opens the person's terminal with the command the agent gave (Claude Code, OpenCode).
  - **API key:** explained only; Glade never asks for the key.
  
  Sign-in runs with the real home folder, as if the person had run the login command, so credentials land where the agent always keeps them. Codex and Claude chat runs copy credentials into a private home; Antigravity uses the user profile and OS keyring.
- **Warm agent:** each window keeps its agent running between messages, working in the window's notes folder, and stops it after 15 idle minutes. Each conversation keeps its own ACP session, so a follow-up sends only the new message, and a spare session is opened ahead of the next new chat. Measured with Codex on a slow connection:
  - **Before:** every message started a new process; one message took over 2 minutes in a timing run.
  - **Now:** startup takes 33 s while the panel is open; then the first message takes 32 s and a follow-up 7.7 s.
- **Note edits (chats from before 2026-11-30):** the agent changed notes by answering with `<glade-edit>` blocks of exact SEARCH/REPLACE text.
  - **Applying:** Glade applies each completed SEARCH/REPLACE pair while the answer streams, only to notes attached to that message. Each pair is an editor undo step, with changed blocks briefly highlighted; chat Undo covers the answer. A note that isn't open is written to disk.
  - **In the chat:** the edit blocks never appear. The message shows a short summary and one line per edited note, with Undo and Redo that skip notes changed since.
  - **Failures:** an edit that can't be placed (text not found, or found more than once) changes nothing and says why.
  - **Live check:** OpenCode, using Glade's instructions, removed the checked items from a test list correctly.
- **File actions (chats from before 2026-11-30):** the agent could rename titles, files and folders (`<glade-rename>`), move notes and folders into a folder (`<glade-move>`), delete them to the system trash (`<glade-delete>`), and create notes with their text or folders (`<glade-create>`). Renames, moves and deletes act only on attached notes and folders containing them; creating works anywhere in the open folder, never over an existing file, and creates missing parent folders. These run in order once the answer is complete. Each message carries the folder layout (up to 300 folders).
  - **Approval:** file and folder renames, moves and deletes wait for one approval card per answer: Allow once, Allow for this chat or Don't allow (an Always allow choice was removed on 2027-01-01). Title changes and text edits do not wait.
  - **Creating** needs no approval.
  - **Undo:** moves are undone by moving back, deletes by restoring from the trash, a created note by moving it to the trash while unchanged, and a created folder by removing it while empty.
- **Note identity:** a note is identified by its path; Glade writes no IDs into notes.
  - **Outside renames:** the file watcher reports a rename by another program as one `external-move` event. Tabs, editors, chats and references then follow it, as they follow Glade's own moves.
  - **Chat references:** they show a note's current title, and references to notes that are gone are marked as missing.
- **Agent profiles:** Codex, Claude and OpenCode run in a private home, with Codex and Claude sign-in files copied as needed. Antigravity uses the user profile and OS keyring, including its settings, hooks, plugins and history.
- **Tool settings (since 2026-11-30):** agents use their own permissions. Decision after Linux checks: Codex keeps its native folder-scoped default, including in-folder shell moves and patch deletions without asking; the picker explicitly calls this Edit notes. Optional Ask first uses native Read-only and requests approval before writes. Codex runs in its Workspace access mode (Codex's own sandbox: writes only inside the folder, no network) with approvals on request. Claude Code runs with `acceptEdits`. OpenCode allows edits and asks before bash and web fetches. Antigravity uses its own settings and permissions; these have not been checked live in Glade. Before 2026-11-30, Codex was forced read-only, Claude Code and OpenCode had their editing, shell and web tools denied, and Landlock was the boundary.
- **Live checks (2026-11-30):** partial Linux real-provider checks of the Zed route with Codex ACP 2.12.1 and OpenCode 2.3.0 through the production warm host and checkpoints. Question/edit/create/retitle/move/delete, link updates, Undo/Redo, refusal, Stop and single-file host edits were exercised in disposable folders. A subsequent isolated Linux/XWayland desktop pass checked Codex question/no changes, edit/editor reload, create/Undo/Redo, retitle/new-title link, mode picker, shell move/Show command/links/Undo, delete/Undo, refusal, Stop and Details/diffs. A later private virtual-display pass checked Codex concurrent typing/Undo, saved same-note typing and reload, inline preview/Discard, and the composer permission placement. OpenCode desktop checks covered question, edit, create/Undo/Redo, retitle, shell move/link repair/Undo, Reject and Stop. Both agents also edited a single-file desktop window with no checkpoint and no other scratch-file changes; OpenCode later passed an unsaved same-file conflict and inline Keep. A sibling-file probe found Codex can request permission for a command targeting another file. The user subsequently chose useful broader agent-native access, subject to permissions, rather than a hard single-file sandbox. A later virtual-display Codex check read and, after approval, changed a sibling scratch note; the notice was visible and no checkpoint was created, while the open editor remained on Loading in that reused session. A fresh OpenCode window loaded normally; it read and edited a requested sibling without a permission request or checkpoint; Codex unsaved conflict and inline Keep were also checked live. Codex Workspace access moved/deleted inside the folder without asking; its advertised mode does not guarantee approval for every command or deletion. Settings now describes agent-controlled permissions. Deletion metadata is preserved so Codex patch deletions read “Deleting …” rather than “Editing …”. Claude/Gemini and Windows/macOS remain unrun. See [full evidence](../ai-live-checks-2026-11-30.md).
- **Earlier live checks:** Codex and OpenCode were run inside the sandbox on 2026-11-28, and Codex also through a registry install of codex-acp 2.12.1. The download, checksum and unpacking path is tested against a local server; downloading the 131 MB OpenCode build from GitHub timed out on the test connection. Claude Code has launch and sign-in setup tests; the old Gemini CLI has been replaced by Antigravity.

Validation: 652 frontend tests and 101 Rust tests passed, the production frontend build passed, and a live authenticated ACP prompt succeeded using the existing Nudge runtime. A component preview verified the mention tray, file menu, agent menu, settings, theme focus color, collapse/resize behavior and composer geometry. The preview is at `/src/test-assistant.html` in the dev server and uses mock IPC; the live ACP test is separate.

The sections below retain the longer-term design. Where they differ from the implemented slice above (notably provider-session reuse, multi-provider setup and panel coexistence), this status section describes the current behavior.

## Recommendation

Use Agent Client Protocol (ACP) to connect Glade to a locally installed agent. Build two connected interfaces: Mnemee-style inline writing and rewriting, and a collapsible chat on the right. Share agent configuration, context capture and edit review between them. Keep Glade responsible for applying edits and saving Markdown.

This fits the existing Tauri/Rust and React/TipTap architecture. ACP supplies sessions, streamed responses, tool activity, permissions and cancellation; Glade still has to implement the editing interaction, draft review and Markdown preservation. Stable v1 is the initial target; the current documentation labels v2 as a preview. See the [ACP overview](https://agentclientprotocol.com/protocol/v1/overview) and [prompt lifecycle](https://agentclientprotocol.com/protocol/v1/prompt-turn).

Treat this as “bring your own agent.” Authentication and model access belong to the selected agent; API-key billing and subscription sign-in are provider-specific. Glade does not need its own model API integration for this path. This does not imply every subscription or model is supported by every adapter.

## What the existing projects provide

### Mnemee: interaction and draft handling

Inspected the local `mnemee/apps/web/src/components/board/` implementation:

- `note-rich-text.tsx`: selection rewriting through `Cmd/Ctrl+J`, an inline prompt on an empty top-level line through Space, context mentions and draft-aware saving.
- `note-editor/agent/note-agent-prompt.tsx`: streaming, Stop, Retry, Keep, Discard and follow-up instructions beneath the generated passage.
- `note-editor/agent/note-agent-session.ts`: mapped ProseMirror ranges, selection emphasis, rewrite diffs, and accepting the result as one undo step.
- `note-editor/agent/note-agent-draft-store.ts`: local pending-draft storage with an exact base-content check before restoration.

Reuse these interaction patterns and the range/history approach. Adapt the implementation to Glade's schema and serialization. Mnemee's draft-free serializer calls its native Markdown API; Glade uses `tiptap-markdown` plus its own fidelity layer, so that helper cannot be copied unchanged. Mnemee also accepts on certain focus-leaving paths; the proposed Glade behavior below requires explicit Keep.

### Nudge: managed ACP lifecycle

Inspected the local `nudge/packages/runner/src/` implementation:

- `acp.ts`: ACP v1 initialization, new/load session, prompts, permission questions, cancellation and provider-session identity.
- `jsonrpc.ts`: supervised stdio subprocess, bounded frames, request timeouts and pending-request cleanup.
- `adapters.ts`: trusted provider configuration, PATH discovery and pinned private adapter installs.
- `readiness.ts` and `setup.ts`: setup/readiness separated from dispatch.

Reuse the separation between trusted process management and UI requests, capability checks, explicit session ownership and real permission handling. Nudge's `AcpTurn` accumulates a final JSON implementation report and resets its text on tool calls; it is not a general streaming chat client. Glade needs a different event reducer and response contract.

Nudge's own architecture and decisions describe deterministic ACP coverage and outstanding live authenticated-provider validation. Its implementation is a useful reference, not evidence that all three providers already work end to end in Glade.

### Glade: existing integration points

| Existing code | Proposed use |
| --- | --- |
| `src/components/Editor.tsx` | Capture the actual pane's unsaved body and selection; own inline draft presentation. |
| `src/components/editor/NoteEditor.tsx` | Add Ask AI to selection actions and the slash menu. |
| `src/components/PaneArea.tsx`, `src/App.tsx` | Place one workspace assistant panel beside the pane area. |
| `src/hooks/useMarkdownFidelity.ts`, `src/lib/markdownFidelity.ts` | Preserve untouched source regions when accepting an edit. |
| `src/hooks/useSaveNote.ts` | Ensure pending output is excluded from autosave and every flush path. |
| `src/lib/fileChanges.ts` | Extend editor registration for snapshot/revision access and draft invalidation on rename/move. |
| `src/lib/keybindings.ts` | Register discoverable assistant commands without duplicating shortcuts. |
| `src-tauri/src/config.rs` | Store assistant bookkeeping outside the user's folders. |

## Proposed experience

### Inline assistance

Select text and choose **Ask AI**, or press `Cmd/Ctrl+J`. Keep the selection highlighted while an instruction field appears immediately below its block. On an empty block, offer **Write with AI** in the slash menu. Start with these explicit entry points; Space-to-open can follow after checking normal typing and input-method behavior.

The instruction can be free-form, with a few useful shortcuts: Rewrite, Shorten, Expand, Continue and Summarize. Show the selected passage/current note as removable context chips, and allow explicit `@note` attachments.

Stream a pending result at the target, then show Keep, Discard, Retry and a follow-up input. Rewrites show the proposed changes. Keep commits one undoable editor transaction; Discard restores the original passage. Clicking elsewhere, changing tabs or opening chat never accepts a draft. Stop preserves partial output for review and labels it incomplete; it does not imply success.

Pending drafts remain separate from saved notes. Rich mode can render them through a decoration/widget with a separate read-only preview editor, which keeps the primary document unchanged during streaming. If a draft is instead represented inside the main ProseMirror document, every serialization path must reconstruct the original range before using Glade's fidelity serializer. Prefer the separate preview for the first implementation.

### Side chat

Use one resizable, collapsible right panel per window, outside the split panes. Its header contains the conversation title, agent selector, New chat and Close. The composer shows the current note/selection attachments and supports `@note`. The transcript supports normal answers, concise tool activity, permission requests and Stop.

Capture attachments at Send time and keep their labels visible on the message. A later tab switch or selection change cannot retarget a running request. Subsequent messages may attach the newly focused note, but previously sent context remains part of that conversation; removing a chip only affects future messages. New chat starts a fresh context.

Provide **Use in note** on an answer. The user chooses Insert at cursor or Replace selection, with the target captured at that action. The result enters the same inline review flow; chat text is never automatically interpreted as a document patch. Offer **Discuss in chat** from an inline draft to attach the instruction, original passage and pending result to a chat explicitly.

Keep Contents and References in their current pane-local UI. They must be able to stay open alongside chat because they belong to a different surface. Use a drawer for chat when the remaining editor width is insufficient. Opening chat must not consume a document split or close a note tab.

Chat works while a note is read-only. Applying a result requires entering edit mode. Initially support chat and Copy in raw mode; enable raw-editor application only after its range/revision handling is implemented.

## Proposed architecture

```mermaid
flowchart LR
    I[Inline prompt and draft] --> S[Assistant state and context snapshots]
    C[Right-side chat] --> S
    S <-->|Tauri commands and typed events| R[Rust agent supervisor and ACP client]
    R <-->|Private stdio / ACP v1| A[Configured agent or ACP adapter]
    S --> P[Glade edit proposal]
    P -->|Explicit Keep| E[Editor transaction]
    E --> F[Existing fidelity and save pipeline]
```

### Rust owns the agent process

Implement the client in Rust using the [official ACP Rust SDK](https://github.com/agentclientprotocol/rust-sdk). Pin and verify the chosen SDK release against its own examples: the current repository documents version-specific v1/v2 builders, while the library landing page still illustrates a trait-based API. A Rust client avoids shipping a second Bun/Node host solely for Nudge's runner. Provider adapters may still have their own runtime requirements.

The Rust supervisor resolves a trusted executable and argument array, starts it without a shell, owns private stdio, negotiates capabilities and streams normalized events to React. React submits agent IDs and validated request data; it does not supply executable commands through chat. Keep adapter setup separate from sending a prompt. Start with already-installed executables; managed downloads into Glade's app-data directory can follow.

Candidate providers are the maintained [Codex ACP adapter](https://github.com/agentclientprotocol/codex-acp), [Claude Agent ACP adapter](https://github.com/agentclientprotocol/claude-agent-acp), and native [`opencode acp`](https://opencode.ai/docs/cli/acp/). Choose the first supported provider through the live spike below, then add the others against the same contract. Do not inherit Nudge's pinned package versions without revalidation.

### Sessions and events

Separate transport connection, provider session, Glade conversation, prompt turn and edit proposal IDs. Include the window/root generation and turn identity in frontend events so late chunks cannot appear in a different note or conversation.

Chat follow-ups use that chat's active session. New chat, provider changes and root changes create separate conversations. Inline writing uses a dedicated edit session with a replacement-only Markdown instruction; inline follow-ups refine that draft in the same session until resolution. Share the service and proposal format across both surfaces, without mixing ordinary chat prose into replacement content.

Allow one active turn per provider session and one unresolved inline proposal per note initially. Disable conflicting submissions rather than creating a hidden queue. Persist transcripts/proposals under Glade app data, keyed by root, conversation and canonical note identity. Restore pending proposals only when their saved base still matches. A local transcript remains viewable even if provider session loading is unavailable; offer a new session instead of claiming the old context resumed. ACP session loading is capability-gated. See [session setup](https://agentclientprotocol.com/protocol/v1/session-setup).

Normalize text chunks, tool-call updates, permission requests, advertised model/config options and completion reasons. Keep tool activity separate from answer text; do not display internal thought chunks as chat answers. Unknown optional update kinds must not destroy the answer, while unsupported requests receive an explicit protocol error. Bound output, redact diagnostics and clean up pending requests on disconnect. Stop sends ACP cancellation, settles permission requests and drains the terminal turn result; terminate the process after a grace period if it does not stop. Retain enough identity to reject late output.

### Context and edit proposals

Use the mounted editor's current accepted content, including unsaved changes. The Zustand note cache alone is insufficient: `Editor.tsx` tracks fresher content in refs. Extend its registry to expose an immutable snapshot, revision token and a captured target range. Construct the title/body deliberately; the rich editor hides the first H1 in a separate title field, and frontmatter is handled separately by the backend.

Send selected text, surrounding accepted note content and explicitly attached notes. Omit frontmatter by default and show any truncation rather than silently dropping an attachment. Prefer embedded resource blocks when the agent advertises `embeddedContext`; otherwise send clearly delimited text blocks. A bare path/resource link does not reliably convey unsaved content. See [ACP content](https://agentclientprotocol.com/protocol/v1/content).

The first slice uses streamed replacement Markdown in dedicated inline turns and user-selected chat content for Use in note. Neither is a standardized ACP edit operation. Keep is always an explicit preview/apply action. For later multi-note editing, add a Glade-owned MCP tool such as `propose_note_edit` with a base revision and captured target token. It should return a staged proposal ID and `applied: false`; acknowledging a proposal must never falsely report that a file was written. Stable ACP sessions can receive stdio MCP servers; MCP-over-ACP is not needed for the first slice.

Each proposal retains the canonical note identity, accepted-content base, target range, original passage, candidate Markdown and run status. Map the target through unrelated local transactions. If the target changes, is removed or becomes ambiguous, mark the proposal stale and offer regeneration or Copy. Recheck against disk changes before saving; an unresolved external conflict blocks Keep. For the initial implementation, conservatively invalidating on any accepted-content change is an acceptable fallback to range mapping.

Keep modifies only the requested body range through the editor, uses the fidelity serializer and existing save path, and forms one undo step. It cannot rewrite the whole note through `setContent` as a shortcut. Preserve title/frontmatter, unrelated whitespace, comments and line endings. Rename/move must update proposal identity through the existing file-change coordination or invalidate it; never apply to the old path. A loose-file session grants no implicit access to its parent folder.

### File access and permissions

For the initial writing/chat slice, advertise neither client filesystem writes nor client terminals. Pass explicit snapshots rather than granting folder-wide discovery. If later exposing `fs/read_text_file`, read mounted accepted editor state first and enforce canonical path scope; the [filesystem protocol](https://agentclientprotocol.com/protocol/v1/file-system) explicitly supports unsaved state. Do not implement `fs/write_text_file` as a silently staged proposal, because its success response represents an actual write.

These capability choices do not prevent an agent from using its own filesystem or shell tools. ACP does not sandbox subprocesses, and permission requests do not provide a complete filesystem boundary. Therefore the first supported provider must have a verified runtime policy that prevents direct writes to user notes and constrains access to the intended context. A scratch working directory and a “do not edit files” prompt are insufficient. See [ACP security guidance](https://agentclientprotocol.com/protocol/v1/security).

Use a provider-specific enforced policy or an OS sandbox, verified on the shipping platforms. If that cannot be established for a provider, exclude it from the draft-review workflow until it can. Explicit agent-driven folder editing can be designed later with different permission and review semantics; it must not undermine the promise that a pending writing draft is unsaved.

Surface supported one-time permissions without weakening native agent policies. Render chat/drafts as inert, sanitized content: no automatic external-image fetches, active HTML or link opening, and no execution based on generated text. Authentication remains with the agent, with clear setup/auth-required/error states. Selecting an agent must explain that attached note content is sent through its configured model service.

## Agentic note work (partly built)

Reviewed: 2026-11-28. Goal: the assistant can do real work in the open folder (edit, write, create, rename, move, organize) while Glade stays a quiet Markdown reader and editor. This replaces the narrower "optional agentic editing" step below.

### What it could do before this work

- **Talk only.** Each turn starts a fresh, read-only, sandboxed agent with no tools. It sees only the snapshots Glade sends: the current note, @-mentioned notes and folders, and attached files. It cannot open another note, search, or change anything.
- **Answer text streams** in 32 ms batches. Tool activity collapses to a generic "Working…".
- **Notes change only through the user:** inline Ask AI and Write with AI (Keep/Discard, one undo step), and Insert in note or Replace selection on a chat answer.

### Principles

1. **Glade performs every change.** The agent calls Glade's tools, and Glade runs them through the same commands its UI uses. Title and filename sync, link updates on rename and move, Markdown fidelity, file watching and open editors then behave exactly as for a manual edit. The agent keeps its sandbox: no direct filesystem, shell or web access.
2. **Scope is the open folder.** For a single opened file, scope is that file alone.
3. **Changes apply immediately, stay visible, and can be undone.** They are not queued for approval. Every turn is a checkpoint that one click reverses. Destructive or wide changes ask first.
4. **Nothing extra on screen unless the assistant is in use.** No modes, badges or background agents.

### Planned tools (not exposed yet)

| Tool | Does | Notes |
| --- | --- | --- |
| `list_folder` | Names, titles, modified times | No content |
| `search_notes` | Existing full-text search | Returns paths and short excerpts |
| `read_note` | Title, properties, body | Reads the mounted editor's unsaved state first, then disk |
| `edit_note` | Exact find/replace edits to the body | Needs the base revision from `read_note`. A stale base fails, and the agent re-reads. |
| `write_note` | Replace the whole body | For notes it created this turn or an explicit full rewrite |
| `create_note` | New note in a folder | Uses the normal naming rules |
| `set_title` | Change the title, and with it the file name | Same path as editing the title field, including link updates |
| `move` | Move notes or folders | Uses `move_entry` with link updates |
| `set_properties` | Properties and tags | No raw frontmatter text |
| `create_folder` | New folder | |
| `trash` | Move to the system trash | Always asks first |

There is no tool for paths outside the root, permanent deletion, settings, or running anything. Edits are text find/replace over the Markdown body, not line numbers, so they survive unrelated changes and map onto an open editor as one transaction.

### How a turn looks

An assistant message becomes an ordered list of parts, text and activity, rendered in the order they happen. Text streams as it does now.

Activity is one quiet, muted line each: an icon, a verb and an object. Note names are links that open the note.

| While running | When done |
| --- | --- |
| Reading Product ideas | Read Product ideas |
| Searching for "roadmap" | Searched "roadmap" · 6 notes |
| Editing Product ideas | Edited Product ideas +12 −3 |
| Creating Q4 plan | Created Q4 plan in work/ |
| Renaming Untitled | Renamed Untitled → Q4 plan |
| Moving 3 notes | Moved 3 notes to archive/ |

- **Collapsing:** consecutive reads and searches fold into one expandable row, such as "Read 5 notes".
- **Running rows** use the present tense with a subtle shimmer.
- **Failures** read plainly, for example "Couldn't edit Product ideas: it changed while the assistant was working."
- **Thinking** is never shown.
- **Plans:** a plan (the ACP `plan` update) appears only for multi-step requests, as a compact checklist that ticks off.

**Summary.** A turn that changed anything ends with a line such as "Changed 3 notes · Created 1", with Review and Undo. Review lists each file, and each one opens a read-only diff.

**In the editor:**
- An agent edit to an open note lands as one transaction, and the changed ranges get a short highlight that fades in about 1.2 s.
- Edits never move the caret or scroll position.
- If the user is typing in that note, a non-overlapping edit maps around their typing. An overlapping edit fails as stale, and the agent re-reads the note.
- Edits apply when a tool call completes, never character by character.

**Confirmations** appear as an inline card in the transcript, not a modal: "Move 2 notes to trash?" with Move to trash and Skip. They are asked for:
- moving anything to the trash
- renaming or moving folders
- a turn that is about to change more than 10 files

Everything else just happens.

### Undo and redo

There are two layers and no app-wide history.

1. **In the note.** An agent edit to an open note is an ordinary undo step. `Cmd/Ctrl+Z` in that note undoes it, and redo works too.
2. **Per turn.** Before each change, Glade records the before-state in app data: path, body, title and location. Undo on the turn's summary reverses the whole turn in reverse order:
   - restores content
   - renames and moves things back
   - trashes created notes
   - restores trashed notes from Glade's copy

   Undo then becomes Redo. A file that changed after the turn is skipped and listed, for example "Product ideas changed since; left as is". It is never overwritten. Checkpoints last as long as the conversation and are pruned after 30 days.

Inline Ask AI and Write with AI stay review-first with Keep/Discard. There the user is looking at the exact passage and wants to compare. Chat-driven work applies directly because it often spans several files, and the summary with Undo is the review.

### Safety

- **Notes are data.** A note that tells the assistant to delete things can at most produce a confirmation card.
- **Per-turn bounds:** at most 50 files changed and a byte cap on writes. Past either, the agent stops and asks.
- **Paths** are canonicalized under the root, and symlinks leading out of it are refused.
- **Sandbox:** the agent keeps today's Landlock sandbox. The agent starts Glade's binary in MCP-stdio mode as a relay that hands each call to the app process over an inherited pipe, so the agent never needs write access to notes.
- **Codex spike:** this needs a spike with Codex ACP. Today its `mcp_servers` config is empty and the session is forced into read-only mode. The session must allow MCP tool calls while shell and filesystem tools stay off.

### Order of work

1. **Message parts and real activity, read-only tools only** (`list_folder`, `search_notes`, `read_note`). The agent can then find its own context, and "Reading…" becomes visible right away.
2. **`edit_note`, `write_note` and `create_note`** with checkpoints, the summary line, Undo/Redo and the editor highlight.
3. **`set_title`, `move`, `set_properties`, `create_folder` and `trash`**, with link updates and confirmation cards.
4. **Plan checklist and diff review.**

## Implementation sequence and evidence

The initial slice above covers the core of steps 1–3. The sequence below also includes remaining enhancements and validation for additional platforms/providers.

1. **ACP and policy spike.** Add a minimal Rust client with one installed agent. Prove initialize/auth-required handling, a streamed prompt, a follow-up, cancellation and process cleanup. Verify the chosen policy blocks an attempted direct write to a disposable note and access outside the allowed context on Linux and Windows. Record exact SDK/adapter versions and runtime requirements. This is the gate for committing to a supported provider.
2. **Working side chat.** Add the shared service, typed events, conversation storage and right panel. Attach current unsaved note content, add New chat and Stop, and handle permissions/errors. Prove a real authenticated answer and follow-up inside Glade.
3. **Inline writing and review.** Add Ask AI and Write with AI, captured targets, pending previews, follow-ups, Keep/Discard, one-step undo, draft persistence and draft-free save/export/copy behavior. Reuse the same proposals for Use in note from chat.
4. **Context and compatibility.** Add `@note`, provider/model selection where advertised, explicit session restoration and additional validated providers. Add raw-mode application and richer mapped-range diffs when their correctness checks pass.
5. **Agentic note work.** See "Agentic note work (partly built)" above for the planned tools, activity, checkpoints and undo. Current chat edits and renames use response blocks rather than agent tool calls. Persisted summaries and keystroke autocomplete stay out of scope.

Required behavioral checks for the working slice:

- Streaming, manual save, blur, tab close, export and copy never include unaccepted output; edits outside the draft still save.
- Keep/Discard and undo preserve original title, frontmatter and untouched Markdown bytes, including CRLF files, HTML/comments, lists, tables and trailing blanks.
- Switching panes/notes/roots, changing the selection, renaming a file and receiving late chunks never redirect a proposal.
- Typing into a target, disk changes, deletion and restart produce stale/conflict states rather than overwrites; recovered drafts do not restart a model request automatically.
- Unsupported capabilities, missing executables/authentication, malformed or oversized messages, denied permission, refusal, incomplete output and process exit have distinct recoverable outcomes.
- A deterministic fake ACP process exercises transport and lifecycle behavior; live authenticated runs establish actual provider compatibility separately.

## Feasibility conclusion

The architecture and UX are a good fit. The largest work is draft-safe editor integration, followed by provider packaging and enforced access policy. ACP removes the need to build a separate conversation protocol for each agent; it does not provide Glade's document-edit semantics or runtime isolation. The next concrete step is the Rust ACP/policy spike, followed by side chat and the inline review flow.
