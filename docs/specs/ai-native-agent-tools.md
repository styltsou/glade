# Planned: agents work with their own tools (the Zed route)

**Status: steps 1–5 implemented (2026-11-30); step 6 has partial Linux Codex desktop and Codex/OpenCode ACP-host checks. Remaining desktop cases and other platforms remain. Native Codex folder permissions are the default, with an optional Ask first mode (see the progress record).** Decided on 2026-11-29. The implemented design is in [ai-assistance-acp.md](ai-assistance-acp.md) and [ai-progress.md](../ai-progress.md).

## Start here (for coding agents)

This file is the direction for all AI work in Glade. Older documents describe what is built today; read them for how it works, and this file for where it is going. Where they disagree about the future, this file wins.

- **Implemented today:** [ai-assistance-acp.md](ai-assistance-acp.md) (implemented slice) and [ai-progress.md](../ai-progress.md) (checklist, verification, change log).
- **Ideas and decisions:** [app-features-and-ai-ideas.md](../app-features-and-ai-ideas.md).
- **Progress on this plan:** the "Zed route" items under Remaining work in [ai-progress.md](../ai-progress.md).

### Keep, change, retire

| Area | Files | Fate |
|---|---|---|
| ACP connection, warm sessions, streaming, Stop | `src-tauri/src/assistant.rs`, `assistant_host.rs`, `src/lib/assistant.ts` | **Keep.** Change the working directory to the notes folder and handle `session/request_permission` instead of cancelling it. |
| Agent detection, registry installs, sign-in | `assistant_agents.rs`, `assistant_registry.rs`, `assistant_auth.rs`, `src/lib/assistantAgents.ts`, `AgentList.tsx`, `AssistantSettings.tsx` | **Keep.** |
| Launch profiles | `assistant_launch.rs` | **Change.** Drop the deny lists and Codex's forced read-only mode; set the safe defaults below. Keep the private home with only sign-in data. |
| Landlock sandbox | `assistant_sandbox.rs` | **Retire as a requirement** (open question: keep it as an optional extra layer on Linux). |
| Chat panel, history, saved chats, titles | `AssistantPanel.tsx`, `ChatHistory.tsx`, `assistant_chats.rs`, `src/store/assistant.ts` | **Keep.** |
| Attachments and `@` mentions | `assistantMentions.ts`, `assistantReferences.ts`, `useNoteLookup.ts` | **Keep.** They point the agent at notes and carry selections and unsaved text. |
| Approval card | `AssistantAnswer.tsx`, approvals in `src/store/assistant.ts` | **Keep and reuse** for the agent's own permission requests and options. |
| `<glade-edit/rename/move/delete/create>` blocks | `src/lib/assistantEdits.ts`, `assistantChanges.ts` (`TurnChanges`, `toggleChanges`) | **Retire** from the prompt. Keep the parser and the Undo code only to show and undo saved chats from before the change; do not add new actions there. |
| Backend commands added for those actions | `create_note_with`, `remove_empty_folder`, `restore_entry` | **Keep;** checkpoints (step 3) reuse them. |
| Inline Ask AI / Write with AI | `InlineAssistant.tsx` | **Keep** as is: a Keep/Discard preview of one passage, no tools. |
| File watching, external moves, conflict choice | `src-tauri/src/watch.rs`, `src/lib/fileChanges.ts`, `noteMoves.ts` | **Keep;** they are how Glade follows agents' disk changes. |
| Release gate | `src/lib/features.ts` (`VITE_GLADE_AI`) | **Keep** until step 6. |

## Decision

Glade stops inventing its own edit format and stops sealing agents inside a Glade-built sandbox. Agents work in the notes folder with their own tools, the way they do in Zed: they read, search, edit, create, rename, move and delete files themselves. Glade supervises: it answers the agent's permission requests, shows what each tool call did, keeps open editors in step with disk, and can undo a whole turn.

**Why:**

- **All platforms.** The Landlock sandbox is Linux-only, and an equivalent for Windows and macOS would be two more projects. Agents bring their own safety model on every platform (see below).
- **Better agents.** With native tools, agents find notes on their own (search, list, read), see the result of every action, and recover from failures. Today they see only attached snapshots and never learn whether a `<glade-*>` action worked.
- **Less to maintain.** No edit format to teach each model, no parser, no per-action implementation in Glade.

## What the code shows (read 2026-11-29)

Sources: Zed `a36d485`, claude-agent-acp 0.113.0 (`e28b50d`), codex-acp 2.12.1 (`68096e5`), gemini-cli 0.73.0 nightly (`60f8082`). OpenCode was not checked.

| | Edits files through | Asks permission | Own safety boundary |
|---|---|---|---|
| **Zed (client)** | Implements `fs/read_text_file` (answers from open buffers, unsaved text included) and `fs/write_text_file` (applies the write to the buffer as one undoable transaction, tracked for review). Also implements `terminal/*` and `session/request_permission`. | Shows a card for every request. | None for external agents. Its own built-in agent sandboxes terminal commands only, behind a feature flag (Seatbelt, Bubblewrap, Windows). |
| **Claude Code** | Its own built-in tools, straight to disk. The adapter's changelog: it "won't use client capabilities for files or terminals". | Every tool use that Claude's permission mode doesn't allow goes to `session/request_permission`. | Claude's permission modes; no OS sandbox by default. |
| **Codex** | Its own `apply_patch` and shell, straight to disk. Reports a turn diff, which it says "may omit … changes made outside apply_patch, including shell commands". | Through `session/request_permission`. | Codex's own sandbox, offered as session modes: Read-only, Workspace access (writes only inside the folder, no network), Auto review, Full access. |
| **Gemini CLI** | `fs/read_text_file` and `fs/write_text_file` for files inside the folder, when the client offers them; disk otherwise. | Through `session/request_permission`. | Gemini's own settings. |

ACP has no methods for creating folders, deleting, moving or renaming. Agents do those with their own tools; the tool-call `kind` (`delete`, `move`…) is only a label for display.

## Design

### Running agents

- The agent's working directory is the open notes folder. In a single-file window it starts in an empty private working folder with the open file attached. It may use its own tools for related files when requested and permitted by the agent's mode; Glade does not promise a single-file sandbox. The panel explains that turn-wide Undo is unavailable and suggests opening a folder for checkpoints. Client-provided `fs/*` access remains restricted to the open file.
- The Landlock sandbox and Glade's per-agent deny lists are removed. On Linux, Landlock may stay as an optional extra boundary that allows the notes folder and the agent's own home; to decide.
- Defaults use each agent's native permission model (decision updated after Linux live checks, 2026-11-30):
  - **Codex:** native Workspace access, labelled **Edit notes** (Codex's sandbox: writes only inside the folder, no network); approvals on request. This includes in-folder shell moves and deletions without a card. Offer native Read-only as **Ask first**, which asks before writes. Keep requested changes easy to undo rather than introducing a Glade command policy.
  - **Claude Code:** edits inside the folder allowed; shell, web and anything outside the folder asks.
  - **Gemini CLI:** default approval mode (asks).
- A mode picker offers the agent's advertised modes once its warm session is ready. Codex's presets get plain labels and descriptions (Ask first, Edit notes, Review for me, Full access), keeping native IDs; other modes keep their advertised wording.

### Client capabilities Glade offers

- **`fs/read_text_file`:** answers from the open editor (its unsaved body under the frontmatter on disk), else disk. Refuses paths outside the folder.
- **`fs/write_text_file`:** a plain write to disk after the path checks, as an agent writing directly would make; the watcher then reloads open editors (or offers "Keep mine / Load theirs" for unsaved text). Refuses paths outside the folder, hidden paths (so `.git`, `.obsidian` and agent settings are never written) and text over 5 MB. *(Changed from the first plan, which routed writes through the open editor: a disk write keeps the turn checkpoint correct, since editor saves count as the user's, and behaves like every other agent.)*
- **`session/request_permission`:** the existing approval card, with the agent's own options (allow once, allow always, reject once, reject always). Today Glade cancels every request.
- **Not offered at first:** `terminal/*`. Agents use their own shell, under their own sandbox and approvals; the card shows the command.

### Keeping editors and disk in step

Most agents write to disk directly, which the file watcher already handles: edits reload clean editors, moves are followed (`external-move`), deletes close tabs.

- **Before each turn**, Glade saves every open note, so the agent reads what the user sees and an agent write never collides with unsaved text.
- **During a turn**, typing into a note the agent is changing still gets the existing "Keep mine / Load theirs" choice.
- **Links:** a move or rename by another program leaves links in other notes unchanged. For an agent turn, Glade updates links for every move the turn's checkpoint finds (whether the agent moved the note with a tool or its shell), when the turn ends: links to the note in other notes, and relative links inside it. *(Decided and built 2026-11-30, step 5.)*

### Showing what happened

**Plain words by default (decided and built 2026-11-30).** The chat reads like the `<glade-*>` era, not like a terminal: notes by title, never commands.

- **While the agent works:** one plain line per step from the tool call's kind and files: "Reading *Roadmap*", "Editing *Roadmap*", "Searching your notes", "Looking something up online"; simple shell reads name their notes, other shell steps read "Running a command", and a failed command "A command didn't work" (updated 2026-12-01). Explicit addition metadata enables "Creating …" while active. The status line stays visible through text, tool gaps and checkpoint finalization, and names another active tool when a parallel step finishes. Thinking steps aren't shown.
- **When the answer is done:** the steps fold away and the checkpoint's summary remains, one line per note: "Retitled *Roadmap* → *2027 Roadmap*", "Edited …", "Created …", "Renamed draft → final", "Moved *Inbox* to archive", "Deleted …", "Updated links in …". It comes from comparing the folder before and after, so shell changes are included and nothing is listed that didn't happen.
- **Details:** a toggle on each answer shows every step as the agent reported it: its title, files, diffs and command output.
- **Permission cards:** "The agent wants to delete *old drafts*" / "run a command in your notes folder", with the exact command behind "Show command". A pending request replaces the composer, with Stop available; the decision stays in chat and the draft returns.
- **Agents are asked** to prefer their file tools to shell commands, which keeps most steps describable.

Wording lives in `src/lib/friendlyActivity.ts`, shared by all of these.

### Undo a turn: checkpoints

Agents change files without Glade's involvement, so per-action undo records can't be relied on (Codex's own diff misses shell changes). Instead, Glade checkpoints the folder:

- **At the start of each turn**, record every note's path and content hash, and copy the content of any note not already stored into a content-addressed store in app data (deduplicated, so only changed notes cost space after the first turn).
- **Undo** compares the folder with the checkpoint: changed notes get their old text back, created ones go to the trash, deleted ones come back, and a note found under a new path with the same content counts as moved back. Files changed by the user after the turn are skipped and listed, never overwritten.
- **Redo** keeps the turn's end state the same way.
- Limits: Markdown and small text files only; a size cap per checkpoint; pruned with the chat.

### What happens to today's work

- The `<glade-edit>`, `<glade-rename>`, `<glade-move>`, `<glade-delete>` and `<glade-create>` instructions are dropped from the prompt. The parser stays to display saved chats.
- Attachments stay: they point the agent at notes and carry the selection and unsaved state, but the agent can now open anything else itself.
- Inline Ask AI and Write with AI (Keep/Discard previews of one passage) don't need tools and stay as they are.
- The AI release gate (`VITE_GLADE_AI`) stays until this ships and is checked live on each platform.

## Risks

- **Less containment.** Without Glade's sandbox, safety depends on each agent's own boundary and on the permission card. Claude Code has no OS sandbox by default. Notes remain untrusted content that can try to steer the agent.
- **Unsaved text.** An agent writing to disk while a note has unsaved text produces a conflict; saving before each turn mostly prevents it.
- **Checkpoint cost.** The first checkpoint of a large folder copies every note once (about 25 MB for 5,000 notes of 5 KB).
- **Adapter drift.** Adapters change quickly (Claude's moved away from client file methods). Each release needs the live checks below.

## Order of work

1. **Run agents in the folder with their own tools.** Remove the sandbox and deny lists, set safe defaults, wire `session/request_permission` to the approval card, save open notes before each turn. Drop the `<glade-*>` instructions. **Done 2026-11-30** (see the change log in [ai-progress.md](../ai-progress.md)). Interim choices made there, still open below: Landlock is not applied anywhere; the default lets edits inside the folder go ahead; a single open file gives the agent an empty folder of its own and the file's path (the broader-access decision below supersedes the earlier proposed single-file restriction).
2. **Show tool calls** as activity lines with diffs and file links. **Done 2026-11-30.**
3. **Checkpoints and turn Undo/Redo.** **Done 2026-11-30.** Notes Glade saved during the turn count as the user's and are left out; non-Markdown files aren't covered.
4. **`fs/read_text_file` and `fs/write_text_file`** (helps Gemini CLI, and any agent that adopts them). **Done 2026-11-30.** Reads come from the open editor (its unsaved body under the frontmatter on disk), else disk; writes go to disk, so the checkpoint counts them as the agent's.
5. **Mode picker** and link updates for agent moves. **Done 2026-11-30.** Links are fixed when the turn ends, for every move the checkpoint finds (shell moves included), as plain writes inside the turn, so Undo reverts them with the move.
6. **Live checks on Linux, Windows and macOS** with each agent: edit, create, rename, move, delete, a shell command, a refused permission, Undo/Redo, and an open note with unsaved text. Then remove the release gate.

## Open questions

- Keep Landlock on Linux as an extra layer, or rely on agents' own boundaries everywhere for one behavior on all platforms?
- Permission defaults for agents not yet checked live: confirm Claude/Gemini behavior. Codex's default is native folder-scoped Edit notes, with optional Ask first (decided after Linux checks).
- Single-file mode (decided 2026-11-30): allow agent-native access to related files when asked, subject to the agent’s permissions. Explain that no turn-wide Undo is available; open a folder for checkpoints. Further live checks should verify the experience for each agent, without claiming a hard sandbox.
