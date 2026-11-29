# App features and AI ideas

![glade-autumn](glade-autumn.webp)

## AI capabilities

- [ ] Add quick actions for selected text: rewrite, shorten, expand, and fix grammar.
- [ ] Let users choose which notes the AI can reference.
- [ ] Link AI answers to the notes and passages they used.
- [ ] Preview AI edits before applying them, with accept or reject controls for each change.
- [ ] Add one-click undo for the most recent AI edit.
- [ ] Turn rough notes into tasks, with a preview before adding them.
- [ ] Suggest related notes while writing.
- [ ] Suggest a title or short summary for a note.
- [ ] Let users retry an answer with a different tone or length.
- [ ] Show a clear progress indicator and a stop button while AI is working.
- [ ] Support queuing messages while AI is streaming, with controls to edit, cancel, or reorder queued messages.
- [ ] Support sending a message immediately while AI is streaming, if possible; decide whether this interrupts the response or steers the active turn.
- [ ] Add a more fine-grained model picker and a thinking effort picker.
- [ ] Decide whether to allow switching AI CLI/provider within the same session or require a new session, like Zed, considering session persistence.

## Small app improvements

- [ ] Add an alternate layout setting with the sidebar on the right and chat on the left.
- [ ] Add a command palette for common actions.
- [ ] Make keyboard shortcuts searchable in the keybinds modal.
- [ ] Add quick filters for notes with unchecked tasks.
- [ ] Add a copy-link action for individual headings.
- [ ] Preserve the cursor position and scroll position when switching notes.
- [ ] Make empty states show a useful example or next action.

## Note identity and renaming

- [x] Update renamed note titles everywhere, including chat reference pills and composer mentions.
- [x] Keep references connected when a note's file name or path changes, including renames made by other programs.
- [ ] Fix AI file renames closing the active note and navigating to the parent folder. *(Open editors now follow a move instead of reopening; needs a live check.)*
- [ ] Fix AI file renames removing the note's mention from the composer. *(Pending attachments follow moves in code; needs a live check.)*
- [ ] Preserve the active note, cursor, and scroll position during renames by either the user or AI. *(The editor is not remounted and scroll positions move with the path; needs a live check.)*

## AI and user collaboration: decisions to make

### Note identity and references

Should notes have stable IDs so references survive title, file name, and folder changes? Decide whether historical chat pills show the current title or the title used when the message was sent, and what happens when a referenced note is deleted.

**Decided (2026-11-28):**

- **No IDs in notes.** A note is identified by its path, as in Obsidian, Foam and file-based Logseq. IDs in frontmatter would clutter people's files, get copied with them, and break byte-for-byte fidelity. References survive renames because Glade tracks moves instead:
  - its own renames and moves;
  - renames by other programs (a terminal, the file manager, git), which the file watcher reports as one paired move.
- **Pills show the current title**, like a mention in Notion. The text of past messages stays as it was written. Lines such as "Renamed a → b" keep the names they had.
- **Deleted notes:** a reference to a note or folder that is gone stays in the chat, struck through, and can no longer be opened. Undo of an edit to it explains why it can't proceed.

### Simultaneous edits

What happens when the user edits a passage while AI is preparing changes to it? Detect outdated edits and decide how to review or resolve conflicts. Include renames, moves, and deletions during an active AI turn.

### Queuing and sending while streaming

Define when a message waits, interrupts the response, or steers the active turn. Decide whether queued messages capture referenced note content when queued or when sent, especially if the user edits those notes in between.

### CLI, model, and session boundaries

Decide whether switching CLI/provider requires a new session, like Zed, and whether changing model or thinking effort can happen within the current session. Consider which approach makes session persistence cleaner.

### Restoring sessions

Decide what survives restarting the app: conversation history, note references, queued messages, and interrupted work. Define whether pending work resumes automatically or waits for the user.

### Review and undo

Decide which AI actions apply immediately and which need a preview. Define how undo works when AI and user edits overlap, or when one AI action combines content changes with a rename or move.

**Decided (2026-11-28):**

- **Apply immediately, with Undo:** edits to note text (each change lands while the answer streams) and title changes.
- **Ask first:** renaming files and folders, moving them, and deleting them (to the system trash). One card per answer lists every such action. The choices are **Allow once**, **Allow for this chat**, **Always allow** (revocable in Settings → AI) and **Don't allow**. Stop, or leaving the chat, means no. A card left unanswered when Glade quits expires, and nothing in it runs.
- **Undo** reverses an answer's changes in reverse order: deletes come back from the trash, moves and renames go back, then text is restored. It never overwrites text changed since, or a newer file that took a deleted item's name.
- **Open:** per-change preview and accept/reject, and how undo behaves when the user and AI edit the same passage at once (see Simultaneous edits).




