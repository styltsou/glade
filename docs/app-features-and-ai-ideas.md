# App features and AI ideas

![glade-autumn](glade-autumn.webp)

> **Direction (2026-11-29):** AI is moving to the Zed route: agents work in the notes folder with their own tools, and Glade supervises. Before changing AI code, read [Agents work with their own tools](specs/ai-native-agent-tools.md): it says what to keep from the current design, what is being retired (the `<glade-*>` action blocks and the Linux-only sandbox) and the order of work.

## AI capabilities

- [ ] Add quick actions for selected text: rewrite, shorten, expand, and fix grammar. *(Rewrite, Shorten and Expand exist in inline Ask AI; Fix grammar does not.)*
- [x] Let users choose which notes the AI can reference. *(`@` notes and folders, and picked text files.)*
- [ ] Link AI answers to the notes and passages they used.
- [ ] Preview AI edits before applying them, with accept or reject controls for each change. *(Inline Ask AI previews with Keep/Discard; chat edits apply at once with Undo.)*
- [x] Add one-click undo for the most recent AI edit. *(Undo/Redo on each answer.)*
- [ ] Turn rough notes into tasks, with a preview before adding them.
- [ ] Suggest related notes while writing.
- [ ] Suggest a title or short summary for a note.
- [ ] Let users retry an answer with a different tone or length.
- [x] Show a clear progress indicator and a stop button while AI is working.
- [x] Support queuing messages while AI is streaming, with controls to edit or remove queued messages. *(2026-12-02; queued context is captured when added.)*
- [ ] Allow reordering queued messages.
- [ ] Support sending a message immediately while AI is streaming, if possible; decide whether this interrupts the response or steers the active turn.
- [ ] Add a more fine-grained model picker and a thinking effort picker.
- [ ] Decide whether to allow switching AI CLI/provider within the same session or require a new session, like Zed, considering session persistence.
- [x] Let the AI create notes (with their text) and folders. *(2026-11-29)*
- [x] Let the AI delete notes and folders, to the system trash, after approval.
- [ ] Let the AI change a note's properties and tags.
- [ ] Let the AI find notes on its own (search, list a folder, read a note) instead of only seeing attached ones.
- [ ] Let the AI rename, move or delete a note it created earlier in the same chat without attaching it again.

## Small app improvements

- [ ] Add an alternate layout setting with the sidebar on the right and chat on the left.
- [x] Add a command palette for common actions.
- [x] Make keyboard shortcuts searchable in the keybinds modal. *(2026-12-30)*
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

Queued messages wait for successful completion and capture referenced content when added. Direct steering or interrupting an active turn remains to be designed.

### How agents change files

**Decided (2026-11-29): the Zed route.** Agents work in the notes folder with their own tools (read, search, edit, create, rename, move, delete, shell), under their own safety modes, instead of Glade's `<glade-*>` blocks inside a Linux-only sandbox. Glade answers their permission requests, shows each tool call, keeps open editors in step and can undo a whole turn from a checkpoint. Plan: [Agents work with their own tools](specs/ai-native-agent-tools.md).

**Decided (2026-11-30): plain words in the chat.** The chat names notes by title and says what happened ("Edited *Roadmap*", "Renamed draft → final"), not which commands ran. Raw steps, diffs and output stay one click away under Details; permission cards keep the command one click away too.

- [ ] Decide: keep Landlock on Linux as an extra layer, or rely on agents' own boundaries everywhere? *(Step 1 applies no Landlock.)*
- [ ] Decide: default permission level (ask for every file change, or allow edits inside the folder and ask for the rest). *(Step 1 allows edits inside the folder.)*
- [ ] Decide: what AI does when a single file is open instead of a folder. *(Step 1 gives the agent an empty folder and the file's path.)*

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
- **Creating notes and folders applies immediately, with Undo (2026-11-29).** It never replaces an existing file, so nothing can be lost. Undo moves a created note to the trash only while its text is as created, and removes a created folder only while it is empty.
- **Open:** per-change preview and accept/reject, and how undo behaves when the user and AI edit the same passage at once (see Simultaneous edits).




