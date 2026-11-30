# Zed route live checks — 2026-11-30

**Partial Linux verification, not step-6 sign-off.** Glade built and started with `bun run tauri dev`; the updated app was also launched with the scratch folder explicitly supplied (`bun run tauri dev -- -- /tmp/glade-zed-live-20261130/codex/notes`) and isolated `GLADE_CONFIG_DIR` settings. This session has browser controls but no native app controls, so no desktop interaction is claimed. The checks below drove Glade's production `AgentHosts`, launch profiles, ACP normalization and checkpoint functions with real agents. Prompts came from the live runner rather than the chat composer. Windows/macOS machines were unavailable. The release gate remains unchanged.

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

No native desktop checklist item is signed off for any agent. All checklist items for Claude/Gemini and all Windows/macOS agents remain unrun.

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
- **Unresolved:** Codex's standard Workspace access mode advertises `on-request`, and its adapter sends that policy with turns. An in-folder `mv` and an `apply_patch` deletion require no request. Glade cannot display a card that the agent never requests. Changing the settings text does not satisfy the intended always-ask policy; keep the release gate and resolve the agent/adapter permission policy before sign-off. No deny list or Landlock expansion was added.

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
