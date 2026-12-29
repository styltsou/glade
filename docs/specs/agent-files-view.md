# Plan: agent files view (first draft)

**Status: planned on 2026-12-30. Nothing here is implemented.**

## Goal

Answer one question: **what does an agent see in this folder?** Show skills and instruction files, say which agent reads each, and point out what is missing or different.

Not in scope: a marketplace, installing skills from the internet, running skills, or a Glade-only format.

## Who reads what

From vendor documentation and search results of it, 2026-12-30. These change often, so confirm each row before building on it.

| Agent | Instructions | Skills in the folder | Your own skills |
|---|---|---|---|
| Claude Code | `CLAUDE.md`; `AGENTS.md` only when there is no `CLAUDE.md` | `.claude/skills` | `~/.claude/skills` |
| Codex | `AGENTS.md` | `.agents/skills` | `~/.agents/skills` |
| OpenCode | `AGENTS.md` | `.opencode/skills`, `.claude/skills`, `.agents/skills` | `~/.config/opencode/skills`, `~/.claude/skills`, `~/.agents/skills` |
| Antigravity | not checked | `.agents/skills` | `~/.gemini/config/skills` |

### Inside Glade's chat

Glade starts Codex, Claude Code and OpenCode with a temporary home folder that holds little beyond the sign-in data (`agent_command` in `assistant.rs`, `launch` in `assistant_launch.rs`). So the "Your own skills" column does not reach them, and neither do your personal instructions, settings or MCP servers. Skills inside the open folder should still load. Antigravity uses your real profile.

This comes from reading the code. It has not been tested live.

## A test case: this repository

| Folder | Skills | Of which symlinks |
|---|---|---|
| `.agents/skills` | 35 | 0 |
| `.claude/skills` | 34 | 30 |
| `.agent/skills` | 12 | 8 |
| `.opencode/skills` | 4 | 0 |

`.agents` and `.claude` differ by nine skills: five are only in the first and four only in the second.

## What the code means for the design

- **Hidden folders are invisible.** `vault::walk` skips them for the tree, search, links, graph and checkpoints. Don't change that. Add a separate scan of a fixed list of agent paths.
- **The watcher skips them too.** Refresh when the view opens or regains focus; watch these paths later if needed.
- **Symlinks are common.** Show a linked skill once, with every place it appears, and edit the real file. A link leading outside the folder is read-only.
- **Opening** a hidden `SKILL.md` in a tab looks possible (`read_note` doesn't refuse hidden paths), but is untested.
- **Creating** needs its own command: `create_note_at` refuses hidden paths.
- **Undo gap, today:** an agent turn that edits files under `.claude` or `.agents` can't be undone, because checkpoints skip them. Worth fixing even without this view.

## Phases

### 1. See

A tab opened from the sidebar or the command palette, with two lists:

- **Instructions:** each file, and which agents read it.
- **Skills:** name, description, which agents get it, and whether it is in the folder or in your home.

Clicking opens the file in a normal tab. Glade writes nothing.

### 2. Check

Flag only things that are clearly wrong:

- missing or unreadable frontmatter, or no description
- the same name with different text in two places
- a skill one agent gets and another doesn't
- a broken symlink

### 3. Create and share

- **New skill:** name, description, where. It writes a `SKILL.md` in the existing convention.
- **Make available to…:** link the skill into another agent's folder. Copy instead where links aren't allowed, such as Windows without the permission.

### 4. Your skills in Glade's chat

A setting, off by default: **Use my skills and instructions**, which brings them into the temporary home. Skills can contain scripts and instructions, so turning it on should say that.

Phases 1–3 are file management and can ship in release builds. Phase 4 is AI only.

## Open questions

- Which should lead: instructions or skills?
- Should your own skills be listed at all, or only the folder's?
- Are commands, rules and hooks worth listing later?

## Done when (phases 1 and 2)

- In this repository the view lists each skill once and names the nine that differ.
- Opening and closing the view changes no file.
- A folder with no agent files shows no new button or clutter.
