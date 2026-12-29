# Proposal: hand a card to an agent

**Status: proposed on 2026-12-30. Sending to an agent is not implemented. Copying a card as Markdown exists (commit `be1125b`).**

## Problem

A board is a good place to write down small pieces of work. Giving one to an agent today means opening a chat or a terminal and retyping or pasting the card.

## Proposal

Add a quick way to hand a card to an agent. The board stays a general board.

## Principles

- No required columns, names or properties. No "agent board" type.
- No assumption that the folder is a code project, or uses git.
- Glade does not move, tick or rewrite a card on its own.
- The file stays in the Obsidian Kanban format.

## What you do

**Copy card** is already in the card dialog: it puts the card's title, description and checklist on the clipboard, ready to paste into any agent, with no AI features needed. What is missing is the same action in the card's right-click menu.

**Send to agent** (same places, AI builds only) opens a new chat with the card attached:

1. The composer shows the card as a pill, plus the notes the card links to.
2. You can add a line, then press Enter. An empty message means "do this card".
3. The agent works in the open folder, with its usual permissions.

While it works, the card shows a small badge: **Queued**, **Working**, **Needs you**, **Done** or **Stopped**. Clicking it opens that chat. The badge lives in app data, not in the file.

When it finishes, you decide what happens to the card. If the card itself says "move me to Test" or "tick each step", the agent edits the board like any other file, the board reloads, and turn Undo covers it.

Standing instructions need nothing new: put them in `AGENTS.md`, or link a note from the card.

## What the code asks for

- **One turn at a time.** A second card can't just open another chat: `newChat` stops the running turn. Cards need their own queue that starts each one, in its own chat, when the agent is free. The existing follow-up queue belongs to one chat, so it can't be reused as it is.
- **No parallel cards.** Checkpoints cover the whole folder, so two turns at once would be mixed into one Undo.
- **Cards have no ids.** The first version links a card to its chat by board path and card text. If the text changes, the badge goes away and the chat stays in history.
- **The board open while the agent edits it** is already handled: Glade saves before the turn, and offers "Keep mine / Load theirs" on a clash.
- **Single-file windows** work, without turn Undo, as in chat today.

## Phases

1. **Copy card** in the card menu too (`cardMarkdown` in `parts.ts` already formats it).
2. Send to agent, one card at a time, with the badge. While the agent is busy, the action says so.
3. A card queue, with reorder and remove. A failed or stopped card pauses it.

## Open questions

- Should Send wait for Enter, as above, or start at once? Starting at once is quicker; waiting shows what is being sent.
- Is an unreliable badge acceptable, or should Send add an Obsidian block id (`^abc123`) to the card? The id survives edits but changes the file.
- Should each card remember an agent and model, or use the chat's current choice? The proposal uses the current choice.

## Done when

- Sending a card takes one menu action and Enter, on any board.
- The board file is byte-for-byte unchanged unless the agent or you edit it.
- Sending a second card never stops the first.
- Release builds show Copy card and nothing that mentions the chat.
