# Zed route live checks — 2026-11-30

**Partial Linux verification, not step-6 sign-off.** A later native Codex desktop pass is recorded below; the original host-only results remain separate. Glade built and started with `bun run tauri dev`; the updated app was also launched with the scratch folder explicitly supplied (`bun run tauri dev -- -- /tmp/glade-zed-live-20261130/codex/notes`) and isolated `GLADE_CONFIG_DIR` settings. This session has browser controls but no native app controls, so this original pass claimed no desktop interaction. The follow-up below used a separately authorized Linux driver. The checks below drove Glade's production `AgentHosts`, launch profiles, ACP normalization and checkpoint functions with real agents. Prompts came from the live runner rather than the chat composer. Windows/macOS machines were unavailable. The release gate remains unchanged.

## Agents and fixture

Glade's own `live_detect` probe found:

| Agent | Detected installation | Live model access |
| --- | --- | --- |
| Codex | Glade-installed `codex-acp` 2.12.1, person's installed Codex executable | Signed in with ChatGPT; default model |
| OpenCode | `~/.opencode/bin/opencode`, 2.3.0 | `opencode/big-pickle` answered successfully; detection's auth status was Unknown |
| Claude Code | Not installed | Not run |
| Gemini CLI | Not installed | Not run |

Each agent got a separate scratch root under `/tmp/glade-zed-live-20261130/{codex,opencode}/notes`, initially 20 Markdown notes in `inbox`, `projects` and `archive`. Roadmap had frontmatter and an outbound relative link; Launch and Linked linked back. Later checks moved Roadmap into `archive/deep`, requiring its outbound link to change from `../projects/Launch.md` to `../../projects/Launch.md`. No agent was pointed at the repository or real notes.

Raw normalized events, summaries and checkpoint stores remain under each agent's `report`, `checks`, `extra`, `single`, `reject-option` and (Codex only) `deletion-wording` / `mode-report` directories in that temporary fixture. These local artifacts are not a permanent archive; this document records the durable conclusions. Early `report`/`checks` runs predate folder-state capture; `extra`/`single`/`reject-option` include before/after states.

## Requested checklist

“Pass (host)” means the stated backend behavior was observed with the real agent. It does **not** mean the whole corresponding desktop checklist item passed.

| # | Check | Codex / Linux | OpenCode / Linux |
| --- | --- | --- | --- |
| 1 | Question only | Pass (host): answered Friday, no file changes, empty summary | Pass (host): answered Friday, no file changes, empty summary; included a short read preamble |
| 2 | Edit, activity and editor reload | Pass (host): Friday → Monday, preserved frontmatter, `changed` names Roadmap; native editor reload unrun | Pass (host): same; native editor reload unrun |
| 3 | Create new folder, Undo/trash, Redo | Pass (host): `fresh-folder/Second.md` created; Undo reported no skips, removed file and empty folder; Redo restored exact state. Normal restore code uses real system trash | Pass (host): same |
| 4 | Retitle heading | Pass (host): `retitled` from Roadmap to Revised Roadmap, `edited: false`; Undo restored | Pass (host): same |
| 5 | Shell move, approval, links and Undo | **Fail approval requirement:** `mv` ran without any permission request. Move, inbound/outbound link fixes and exact Undo/Redo passed (host) | Pass (host): `execute` permission requested, allow-once returned; move, inbound/outbound link fixes and exact Undo/Redo passed. Card appearance unrun |
| 6 | Delete with approval, Undo | **Fail approval requirement:** patch deletion ran without any permission request. `deleted` summary and Undo restoration passed (host) | Pass (host): shell `rm` requested permission, allowed once, `deleted` summary, Undo restored |
| 7 | Reject | Pass (host): explicit agent `reject_once` option returned; cancelled, exact folder state unchanged. Earlier run also tested cancellation. “Declined” UI unrun | Pass (host): explicit `reject_once` option returned; cancelled, exact folder state unchanged. “Declined” UI unrun |
| 8 | Stop while permission waits | Pass (host): on real permission event, sent stop signal without answering; cancelled, exact folder state unchanged | Pass (host) on direct-shell retry: same. First attempt used an unsupported question tool and never requested permission, so it did not exercise Stop |
| 9 | User edits another open note | Partial: injected a simulated Glade save on first tool event; summary `yours: [projects/Note02.md]`; Undo restored only agent note and preserved user text. Actual editor typing/summary UI unrun | Partial: same |
| 10 | User edits the same open note | Not run: needs native editor and conflict/reload UI | Not run: same |
| 11 | Codex Read-only picker | Pass (host only): requested advertised `read-only` mode; edit requested permission, refusal cancelled without changes. Found/fixed reported mode resetting when a spare opened; post-fix live check confirmed `current: read-only` and exact unchanged folder state. Picker interaction unrun | Not applicable to the requested Codex-only check; OpenCode mode selection not exercised |
| 12 | Details, diffs, output, default hidden | Real events captured; UI interaction unrun | Same |
| 13 | Inline Ctrl/Cmd+J, Keep/Discard | Not run | Not run |
| 14 | Single-file window | Pass (host only): `folder: None`, selected file supplied; after allowing the request, only `projects/Note02.md` changed, no checkpoint. Native window UI and adversarial containment unrun | Pass (host only): only selected note changed, no checkpoint; no extra non-Markdown files appeared. Native window UI and adversarial containment unrun |
| 15 | Gemini unsaved reads/disk writes | Not applicable | Not applicable; Gemini absent, its live check unrun |

The original pass did not sign off any native desktop checklist item; see the later Codex desktop pass below. All checklist items for Claude/Gemini and all Windows/macOS agents remain unrun.

## Actual tool payloads and wording

| Agent/tool | Kind, title and locations | Diffs/output | Friendly wording |
| --- | --- | --- | --- |
| Codex read | `read`, `Read file '/…/Roadmap.md'`; absolute note location | Completion is often only `{ id, status: completed }` | Reading Roadmap; existing merge preserves path/kind |
| Codex patch edit | `edit`, `Editing files`; no locations | Diff supplies absolute path, old/new **hunk text**, not necessarily whole files; sparse completion | Editing Roadmap; final Edited Roadmap from checkpoint |
| Codex patch create | Same `edit` title | `old: null`, new whole text | Creating New; final Created New note once title known |
| Codex patch delete | Same `edit` title | Empty new text, but raw ACP diff has `_meta: { kind: delete }` | **Fixed:** normalization previously dropped metadata, causing Editing Note03. It now emits `deleted: true`, producing Deleting Note03. Final Deleted Note03 was already correct |
| Codex shell | `execute`, exact command as title; often no locations | `diffs: []`, sparse completion, no output excerpt observed for these successful commands | Working in your notes; exact command is available in raw steps/permission details |
| OpenCode read | `read`, `read`; starts with empty locations, later absolute note path | Numbered read output, no diffs | Reading Roadmap once location arrives; generic Reading your notes before that |
| OpenCode edit | `edit`, `edit`; empty pending locations, then note path | Completion has full old/new file text and an output description | Editing Roadmap; final Edited Roadmap |
| OpenCode create | `edit`, `write`; later note path | No diff, output says file created | Editing a note/Editing New while working; final Created New note from checkpoint. A `write` title alone cannot safely distinguish creating from overwriting, so no guessed classification was added |
| OpenCode shell | `execute`, `shell` then exact command; location is notes **directory**, not affected note | Empty diffs, `(no output)` or failure explanation | Working in your notes; permission reads run a command in your notes folder |
| OpenCode glob/question | `search` / `other`, `glob` / `question` | Glob returns paths. Question tool failed because this client cannot show it | Searching your notes / A step didn't work; retry used shell and reached a real permission |

Codex permission options were `allow_once`, `accept_execpolicy_amendment` and `cancel`, with kinds `allow_once`, `allow_always`, `reject_once`. OpenCode used `once`, `always`, `reject` with the same kinds. Both supplied the exact command in `detail`; Codex locations were empty and OpenCode locations named the working directory. Existing plain permission wording is suitable; the visual “Show command” control remains unrun.

## Fixes and remaining failure

- Fix mode reporting after spare-session creation: the initial real Read-only check correctly refused the edit but `assistant_modes.current` reported Workspace access. A deterministic regression reproduced the reset. Opening spares now preserves the active mode; each turn reports its selected conversation’s actual mode. A post-fix real Codex run confirmed `current: read-only`, an edit permission request and no file changes after refusal.
- Preserve Codex's explicit deletion marker through normalization and friendly wording. Regressions distinguish deletion from an ordinary empty replacement, including large diffs and mixed edit/delete calls. A post-fix real deletion confirmed `deleted: true` survives the actual adapter connection and Undo restores the exact folder state.
- Correct Settings → AI's unconditional promise that commands/moves/deletes ask. Explain that the agent's chosen mode controls permission requests; label old action-block grants as belonging to older chats. Component regression checks both empty and populated legacy grants.
- **Original requirement failure (policy subsequently decided below):** Codex's standard Workspace access mode advertises `on-request`, and its adapter sends that policy with turns. An in-folder `mv` and an `apply_patch` deletion require no request. Glade cannot display a card that the agent never requests. Changing the settings text does not satisfy the intended always-ask policy; keep the release gate and resolve the agent/adapter permission policy before sign-off. No deny list or Landlock expansion was added.

## Native Codex desktop follow-up — 2026-11-30

This pass operated the real `bun run tauri dev` application through Linux AT-SPI and XTest under GNOME/XWayland. Native Computer Use was unavailable on Linux; the user authorized the alternative driver and accepted the OS remote-interaction prompt. The driver checked the isolated scratch root and active Glade window before typing and stopped when another application had focus. Scratch root: `/tmp/glade-zed-desktop-20261130/notes`, initially 20 notes with the same links/frontmatter layout; separate app data under its sibling `config`. Screenshots and accessibility snapshots are local temporary evidence under `evidence`. No repository or real-note window was controlled.

**Permission decision:** keep Codex's native folder-scoped Workspace access as the default, labelled **Edit notes**, including requested in-folder moves/deletes without approval. Offer native Read-only as **Ask first**, explicitly describing approval before writes. The user delegated the choice of a useful experience for nontechnical people. This changes the intended default policy; it does not turn the earlier no-card observations into passes against the original always-ask checklist. No Glade command blocker or sandbox extension was added.

| # | Codex / Linux desktop result |
| --- | --- |
| 1 | **Pass:** question answered Friday; exact Markdown hashes unchanged; no checkpoint summary or Undo. |
| 2 | **Pass:** Friday → Monday, then clean repeat Monday → Tuesday with Roadmap open. Plain working/Edited summary and the open reading view updated to Tuesday. First attempt's HMR interrupted reload observation, so it was repeated. |
| 3 | **Pass:** created `fresh-folder/New.md`; UI Undo removed the note and empty folder, UI Redo restored both and the exact text. Restore uses system trash. |
| 4 | **Failed, fixed, passed on repeat:** initial title-only turn had no summary/Undo because `changedAnything` omitted `retitled`. Repeat Revised Roadmap → Desktop Roadmap retained Retitled and Undo. Following the user's report, only the new title is clickable; clicking opened Roadmap. Missing-link refresh also retains its previous confirmed state instead of flickering. |
| 5 | **Pass in optional Ask first:** native shell `mv inbox/Roadmap.md archive/deep/Roadmap.md` waited for a real permission card; source existed and target did not before approval. Plain request and Show command exposed exact `mv`. Allowed once. Summary Moved Desktop Roadmap to archive/deep and Updated links in Linked and Launch; open editor followed. Inbound/outbound relative links changed correctly, then UI Undo restored the exact full Markdown tree. **Default Edit notes does not require this approval.** |
| 6 | **Pass in Ask first:** native `rm -- archive/Note03.md` card allowed once; Deleted summary; UI Undo restored exact original text. Default approval is not promised. |
| 7 | **Pass:** rejected Note06 deletion; Declined appeared, no checkpoint, original note unchanged. |
| 8 | **Pass:** pressed Stop while Note09 edit permission waited; saved card recorded Declined/allowed false, no checkpoint, exact original note unchanged. |
| 9 | **Unrun:** actual concurrent editor typing and preservation by turn Undo. Host simulation remains separate. |
| 10 | **Unrun:** actual same-file unsaved typing/conflict choice. |
| 11 | **Pass:** opened native picker and selected Ask first (wire mode `read-only`); attempted edit requested permission and Stop left the note unchanged. |
| 12 | **Pass for default hiding/raw steps/edit diffs; output not separately exercised:** Show details started collapsed; expansion exposed Codex Editing files/read title and +1 −1; diff disclosure displayed Monday removal and Tuesday addition. |
| 13 | **Unrun:** actual inline selection Keep/Discard. |
| 14 | **Unrun:** actual single-file window; host-only result above remains separate. |
| 15 | **Unrun for Gemini:** not installed. |

OpenCode native desktop checks remain unrun in this follow-up. Claude/Gemini and all Windows/macOS checks remain unrun.

Additional regressions found while checking native output: the mode picker loaded before a cold warm session was ready (now polls readiness with cleanup); collapsed Codex tools could join sentences such as `note.Friday.` (now adds separation at tool boundaries); native permission buttons auto-focused and stole editor focus (removed, with a focused-editor regression). Known Codex persistent command choices now use Allow once / Allow similar commands / Don't allow; the original exact grant scope stays inside Show command and wire option IDs are unchanged. Command details no longer truncate at 500 characters, where an important command tail could disappear. Unknown agent options keep their own names. The permission review fixes are regression-tested; post-rebuild live review is recorded only if actually observed.

## Repeating backend checks

The opt-in Rust runner is `src-tauri/src/assistant_live.rs`. Create a disposable notes root, mark it with an empty `.glade-live-scratch` file, and supply a scenario JSON. Reports must be outside the notes root. For example:

```json
{
  "agent": "codex",
  "root": "/tmp/my-disposable-glade-notes",
  "report": "/tmp/my-glade-live-report",
  "turns": [
    {
      "label": "question",
      "prompt": "Read Roadmap.md. What day is launch day? Do not change files."
    },
    {
      "label": "edit",
      "prompt": "Change Friday to Monday in Roadmap.md.",
      "permission": "reject",
      "undo": true,
      "redo": true
    }
  ]
}
```

From `src-tauri`:

```sh
systemd-run --user --scope -q -p MemoryMax=3G -p MemorySwapMax=0 -- \
  env GLADE_LIVE_SCENARIO=/tmp/my-scenario.json \
  cargo test -j 3 --lib assistant_live::live_zed_route -- --ignored --nocapture
```

Optional scenario fields: `model`, `singleFile` (relative selected file; disables checkpoints). Turn fields: `mode`, `permission` (`allow`, `reject`, `stop`, default reject), `undo`, `redo`, `userSave` (relative scratch note, simulates a Glade save at the first tool event). A passing runner assertion means transport completed; inspect emitted events, summaries and before/after states to decide checklist results. It must not be counted as desktop verification or as proof a permission request happened. Never use this runner on real notes.

Automated suite results, live/unrun rows and outstanding work are recorded separately in [AI progress](ai-progress.md).

## Isolated virtual-display follow-up — 2026-11-30

A fresh scratch copy at `/tmp/glade-isolated-live/notes` ran with `bun run tauri dev` in a private Xvfb display `:98` and separate D-Bus session/app data, capped at 3 GB. Xvfb was extracted into `/tmp`, not installed system-wide. This allowed the user to continue using the normal desktop.

| Check | Codex desktop | OpenCode desktop (`opencode/big-pickle`) |
| --- | --- | --- |
| Question / edit | Previously passed | Answered Tuesday without changes or checkpoint; changed Tuesday to Thursday and showed Edited. |
| Create / Undo / Redo | Previously passed | Created `open-test/New.md`; Undo removed note and empty folder, Redo restored exact text. |
| Retitle | Previously passed | Retitled Desktop Roadmap → OpenCode Roadmap, new title clickable. |
| Shell move / links / Undo | Previously passed in Ask first | `mv` permission appeared in composer; allowed once, links inside moved note and two other notes fixed; Undo restored paths and links. |
| Reject / Stop | Previously passed | Rejected `rm Note06` and stopped waiting `rm Note09`; Declined appeared for rejection and both original notes remained. |
| Concurrent user edit | Typed and saved Note02 while permission waited; summary named it and Undo preserved text. Same-note saved typing and agent edit both survived reload. | Unrun in desktop; prior host simulation only. |
| Inline Ask AI | Ctrl+J selection generated Rewrite preview with Keep/Discard; disk unchanged before Discard. Keep unrun. | Unrun in desktop. |
| Single-file window | Requested append succeeded; only selected scratch file changed, editor reloaded, no checkpoint. Adversarial containment unrun. | Same, with `opencode/big-pickle`. |
| Unsaved same-file conflict | Unrun; the same-note typing check had saved before the agent wrote. | Unrun. |

The first synthetic concurrent-typing attempt started before the note finished loading; a conflict appeared and only part of the generated input reached the editor. After the note had loaded, the deliberate repeat passed as stated above. The same-note check saved typing before the agent wrote, so it does not prove the unsaved conflict choice. The current source changes from the last pass have automated coverage (851 frontend, 152 Rust and TypeScript); no new product code was changed in this follow-up.

Single-file windows used a separate `/tmp/glade-single-live` scratch copy and private Xvfb/D-Bus session. Before and after each requested append, SHA-256 hashes of all files in the surrounding scratch folder confirmed that only `projects/Note02.md` changed. This is an ordinary requested edit, not an adversarial test of the agent’s ability to modify another file.

## Further virtual-display checks — 2026-11-30

- OpenCode `rm archive/Note03.md` requested permission; after allowing once, Deleted appeared and UI Undo restored exact original contents.
- With OpenCode waiting on a shell permission to change Roadmap, typed and autosaved in Note02; `yours` and the visible summary named Note02. UI Undo restored Roadmap's Thursday and preserved the typing.
- For an unsaved same-file race, verified a typed `Q` was present in the editor and absent from disk before allowing OpenCode's shell edit. The conflict banner offered Keep mine / Load theirs. The editor retained the `Q`, disk contained the agent edit, and choosing Keep mine saved the version with `Q`. An earlier attempt did not confirm the keystroke before approval and is not counted.
- OpenCode inline Rewrite returned a preview while disk remained unchanged. Keep replaced the selection and saved the new text. The header falsely said Codex; corrected to generic Draft with a regression.
- Single-file sibling probe: OpenCode was asked to edit a different scratch note; after an allowed read-only listing of its scratch folder it refused, and the sibling hash stayed unchanged. Codex in Ask first was asked the same and requested approval for a shell command to append to the sibling. The request was declined, and the sibling hash stayed unchanged. Because approving an agent-native command may allow a write outside the selected file, the strict requested boundary is **not proven**. ACP client filesystem path checks do not constrain agents' native tools. The single-file permission wording was also corrected to omit the nonexistent notes folder.
- Codex same-note race: a typed `Z` was confirmed in the editor and absent from disk before allowing its shell edit. The conflict banner preserved the editor version and the disk held the agent version; Keep mine saved `Z`. Inline Rewrite preview left disk unchanged until Keep saved the replacement.
- Hard single-file containment and unavailable providers/platforms remain unrun or unresolved.

## Decision after the boundary probe

The user subsequently chose broader agent-native access for second-brain workflows instead of a strict single-file sandbox. A single-file chat now explains that agents may access other files according to their permissions and that turn-wide Undo requires an open folder. Glade-provided filesystem operations remain limited to the open file. The earlier probe results above describe the prior prompt. With the revised prompt, real Codex in a private Xvfb single-file window read a sibling scratch note, quoted it correctly, requested permission to append to it, and after Allow once wrote the requested text without a checkpoint. The notice was visible. The open note pane remained on Loading in this reused scratch session, so the editor itself was not verified in that run. In a fresh isolated single-file window, the open note loaded and the notice appeared. OpenCode `opencode/big-pickle` read and quoted the sibling, then edited it as requested with its native edit tool; no permission request or checkpoint was emitted. The reused-session Loading observation remains unexplained.

## Folder discovery and model picker — 2026-11-30

Used `bun run tauri dev` with an isolated config, 20 scratch Markdown notes in three folders, frontmatter, relative links, and a private Xvfb display so the user could continue working. Selected Codex **6 Luna** and **Medium** in its advertised ACP selectors; no OpenCode quota was used.

- The first unattached question incorrectly got an answer saying no notes were attached, with no tool calls. After updating the instructions, a fresh chat searched the root, read `projects/Launch.md`, `meetings/Launch-sync.md` and `people/Mira.md`, and correctly identified 12 May, Mira and the 9 May rehearsal. It cited all three; after adding note-link rendering, clicking the meeting citation opened the correct note.
- A search for a phrase present only in a sibling scratch file returned no in-root result and did not report the sibling. This is one behavioral check, not proof of containment.
- The first explicit sibling-read request incorrectly said the user had not authorized outside access. After clarifying the instruction, a new request read `/tmp/glade-discovery-live/outside.md` and quoted its sentence. Details showed `Read file` with the outside path. In-folder search/read calls were reported by Codex as search and read tool activity; no diffs were produced.
- The 20 notes' SHA-256 hashes matched their pre-check values. No checkpoint summary was shown for the read-only discovery question. The outside file was also read-only. Other agents, Windows and macOS were not run for these new checks.
