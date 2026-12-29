# Proposal: changed since you last read

**Status: proposed on 2026-12-30. Nothing here is implemented.**

## Problem

More and more Markdown is written by someone other than the person reading it: an agent in a terminal, an agent in Glade's chat, `git pull`, a sync tool, another editor. Glade already picks these changes up, but it reloads the note silently. To learn what changed you need git and a raw diff, or you don't find out.

## Proposal

Glade remembers each note as you last saw it, marks the notes that differ, and shows you the difference.

It is not an AI feature. It works whoever made the change, so it can ship in release builds.

## What you see

- A dot on a changed note in the file tree and on its tab. A folder shows a dot when something inside changed.
- A **Changed** list in the sidebar, newest first, with new and deleted notes, and **Mark all as read**.
- At the top of a changed note: "Changed since you last read", with **Show changes** and **Mark as read**.
- In the changes view: what was added and removed, and **Revert** to put back the version you last saw.
- While a note is open and changes under you, the same bar appears.

## What counts

| Case | Result |
|---|---|
| First time a folder is opened | Everything counts as read |
| Text differs from what you last saw | Changed |
| A note that wasn't there | New |
| A note that is gone | Listed as deleted; it can be restored |
| A note moved or renamed, same text | Not a change |
| Your own typing in Glade | Not a change |
| Links Glade rewrote after a move | Not a change |
| Edits you made in another editor | Changed; Glade can't tell who made them |
| Changes made while Glade was closed | Found when the folder is opened |
| Changes from a turn in Glade's chat | Changed; turn Undo still works |

A note is marked read when you press **Mark as read** or edit it.

Nothing is written into your folder.

## How it could work

- **Store.** A per-folder baseline in app data: path, content hash, size and modification time, with contents stored once per hash. `checkpoint.rs` already has this kind of store (`snapshot`, `blob_path`).
- **One thing to get right:** the checkpoint `prune` deletes every stored copy that no turn refers to. A shared store has to count the baseline's copies too.
- **Detection.** `watch.rs` already tells Glade's own writes from other programs' and pairs external renames. That memory is lost on quit, so opening a folder compares it with the baseline, reading only files whose size or time changed.
- **Diff.** The first version can reuse the chat's line diff (`lineDiff.ts`). It gives up past 400 lines, which is too low here.

## Phases

1. **Know what changed:** baseline, dots, Changed list, Mark as read.
2. **See what changed:** line diff, Revert, restore a deleted note.
3. **Read it in place:** changes drawn inside the formatted note, with Keep and Revert for each block. `blockSerializer.ts` already turns the note into Markdown block by block. This is the hard part, and it needs a prototype first.

Phase 1 is useful on its own.

## Limits and costs

- Notes over 5 MB are not stored, as with checkpoints.
- Every opened folder gets copies of its Markdown in app data, about 25 MB for 5,000 notes of 5 KB. That includes code projects. A setting turns it off and deletes the copies.
- Switching a git branch can mark hundreds of notes at once. **Mark all as read** must be quick to reach.
- Hidden folders such as `.claude` are not scanned today, so agent files would be left out. See the [agent files plan](agent-files-view.md).
- PDFs are out of scope.

## Open questions

- Should leaving a note after viewing it also mark it read?
- Should it be on for every folder, or switched on per folder?
- Do single-file windows need it?

## Done when

- A note changed by a terminal agent, with Glade open or closed, shows a dot and its changes.
- Your own typing, renames and link rewrites never mark anything.
- Revert puts back the exact bytes you last saw, and refuses if the note changed again meanwhile.
- Opening a folder of 5,000 notes is not noticeably slower.
