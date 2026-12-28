# Kanban boards

**Status: implemented, not yet checked in the desktop app or in Obsidian.** Written and built 2026-12-28; see [Verification](#verification).

A board is an ordinary Markdown file that Glade shows as columns of cards you can drag. The file uses the format of the [Obsidian Kanban plugin](https://github.com/community-archive/obsidian-kanban), so the same board opens in both apps. One file holds one board and nothing else.

## Decisions

| Question | Decision |
|---|---|
| How is a board stored? | `##` headings are columns, list items are cards. Not a table: a table row cuts across every column, so moving one card rewrites several rows. Not MDX or a custom block: other apps couldn't read it. |
| How does Glade know a file is a board? | The `kanban-plugin` property in its frontmatter. The file's shape is never used to guess. |
| May Glade write that property? | Yes, when you create a board. Glade never adds it to an existing file by itself. |
| Where is a board's name? | In the file name. A board has no H1 (see [Title](#title)). |
| What if the file holds something a board can't show? | It opens as a normal note with a message saying why. Nothing is dropped. |

## File format

A new board:

```markdown
---
kanban-plugin: board
---

## Todo

## Doing

## Done

**Complete**
```

The same board in use, after Obsidian has also saved it:

````markdown
---

kanban-plugin: board

---

## Todo

- [ ] Image captions
- [ ] Export to PDF
    Needs a page size setting


## Doing

- [ ] Kanban boards, see [[specs/kanban-boards]]


## Done

**Complete**
- [x] Image grids


***

## Archive

- [x] Wiki links

%% kanban:settings
```
{"kanban-plugin":"board"}
```
%%
````

### What Glade reads

A file is a board when `kanban-plugin` has a value. The plugin writes `board`, `table` or `list`, depending on the view last used there, and `basic` in old files. Glade shows all of them as a board and leaves the value alone.

The body may contain only these parts, in this order:

1. **Title** (optional): one H1 before the first column, with no cards under it.
2. **Columns**: a `##` heading, then optionally a done marker, then at most one bullet list. Each top-level item is a card. Items may have any checkbox character, or no checkbox.
3. **Archive** (optional): a thematic break followed by one last `##` section.
4. **Settings** (optional): the `%% kanban:settings` block at the end of the file.

The **done marker** is a paragraph that is only bold text, directly under the column heading. The plugin translates the words (`**Fertiggestellt**` in German), and the archive heading too, so both are recognised by position rather than by text. Glade writes `**Complete**`.

**Every line that isn't blank must belong to one of these parts.** Otherwise the file is not shown as a board. This covers text between columns, a second list in a column, numbered lists, other heading levels, HTML comments and link reference definitions. The rule is strict on purpose: the plugin ignores such content when it reads a board and loses it on its next save, so the user should hear about it.

### What Glade writes

Boards follow the same rule as notes: only what changed is written, and the rest stays byte for byte. The plugin rewrites the whole file on every save; Glade doesn't.

| Action | Change to the file |
|---|---|
| Move a card | Its lines are cut and pasted at the new place. Into or out of a column with a done marker, its checkbox follows the marker. If the target list uses another bullet or indent, the card's first line takes it, because a different bullet would start a second list. |
| Add a card | `- [ ] text`, with further lines indented by four spaces, as the plugin does. |
| Edit a card | Only that card's lines. Its checkbox and any trailing `^block-id` are kept. |
| Tick a checklist item in a card | One character: `[ ]` or `[x]`. |
| Delete a card | Its lines are removed. |
| Add a column | A `##` heading after the last column, before the archive and settings. |
| Rename a column | Its heading line. |
| Move or delete a column | The section from its heading up to the next part. |

Line endings follow the file (LF or CRLF). The archive and the settings block are never changed.

**Safety check:** after each edit, the new text is parsed again and must give exactly the board the edit was meant to produce. If it doesn't, the edit isn't applied and a message says so. This catches cases such as a column name or card text that would read as different Markdown.

## Title

The plugin treats every heading as a column, H1 included. A board with `# Release 0.6` at the top gets an extra empty column in Obsidian, saved as `## Release 0.6` from then on. So Glade never writes an H1 into a board, unlike in notes.

- The title field shows the file name, as it already does for any note without an H1.
- Editing it renames the file to exactly the typed text, with the same checks and link updates as **Rename file**. Characters that file names can't hold show the existing error.
- If a hand-written board does have an H1, that is its title, and editing the title edits the H1.

`commitTitle` writes an H1 today, and is also called from the breadcrumbs and the assistant's rename. The board case belongs inside it, not in the title field.

## Creating a board

- **Command palette, "New board":** creates `untitled.md` in the current folder with the new-board text above and focuses the title field. The first title names the file.
- **`/kanban` in an empty note:** turns that note into a board straight away. The item, "Kanban board", appears in the slash menu only while the note's body is empty, and also matches "board".

If the note already has a title, the title becomes the file name and its H1 is removed. If the file can't take that name, the note is left as it was and the reason is shown.

`/kanban` keeps other properties the note already has. Any other note becomes a board if you add the property by hand, provided its content fits.

## The board view

- The board replaces the text area, below the usual title, tags and properties. It uses the full pane width. Columns have a fixed width and scroll sideways when they don't fit. **Add column** is a dashed slot of the same width after the last one.
- Properties start collapsed on a board, because the one every board has is plumbing. Opening them is remembered as for any note.
- **Toggle raw markdown** switches between the board and its Markdown source. The rich text editor isn't offered for a board.
- When the file can't be shown as a board, it opens in the normal editor with a short notice above it, for example: "Shown as a note: there is text between columns on line 14."
- Reading mode doesn't apply, so its toggle is hidden.

**Cards**
- Show rendered Markdown: links, wiki links, inline formatting, nested lists. `<br>` is a line break, as in the plugin. Links open the way they do in notes.
- A card shows its text alone, with no done state: the column says where it stands. The file still stores every card with a checkbox, as Obsidian expects, and a card ticked there looks like any other in Glade.
- A task list inside a card shows checkboxes; clicking one ticks it in the file. A ticked item is muted.
- Images are shown at the card's width, found as in notes, and open in the lightbox when clicked.
- Click or right-click a card for its menu: **Edit**, **Add checklist**, **Move to** another column (at its end), and **Delete**.
- Editing changes the Markdown in place. Enter finishes, Shift+Enter adds a line. Escape or clicking away also keeps the text, as in the title field.
- On a checklist line, Shift+Enter starts the next item, and on an empty one ends the list. Empty items left at the end of a card are not kept.
- Typing `[[` offers notes, and picking one writes a link to it. Pasting an image, or dropping one from the file manager, saves it as notes do and writes its link.
- Deleting shows a notice with **Undo** for eight seconds. The button does nothing once the board has changed again; `Cmd/Ctrl+Z` still works.
- **Add card** at the bottom of each column stays open after Enter, for adding several in a row. An empty card is not written.
- Dragging a card into a column with a done marker ticks its checkbox in the file, and dragging it out unticks it, as in the plugin. Nothing on the card changes.

**Columns**
- Rename by clicking the name, drag by the header to reorder, delete from a menu. Deleting a column that has cards asks first. The menu button shows on hover or keyboard focus, and always on touch screens.
- Done markers are read and kept but not shown or set in Glade. A new board has one on its last column.
- A name such as `Doing (3)` is shown as written. The plugin reads the number as a card limit; Glade doesn't enforce it.

**Dragging**
- What is carried is lifted, follows the pointer exactly and settles where it lands. Its landing place shows as a dashed slot, the column it is over is outlined, and the counts follow it.
- A column is carried with its cards.
- Nothing animates for a keyboard drag or with reduced motion.

**Keyboard and undo**
- Cards and columns can be focused, and moved with the keyboard as well as the pointer: Space picks up, the arrow keys move (up and down a column, left and right between columns), Space or Enter drops and Escape cancels. Focus stays with what was moved.
- On a focused card, Enter edits it, Delete or Backspace removes it, and the menu key or Shift+F10 opens its menu. On a focused column header, Enter renames it.
- `Cmd/Ctrl+Z` undoes the last board change, and redo works too. History lasts while the board is open.

## How it fits the code

- **`src/lib/board.ts`** (new, no React): parses the body into parts with their source ranges and applies each action as a text edit. It builds on `markdown-it`, as `markdownFidelity.ts` does. Link reference definitions produce no token there, so uncovered lines must be looked for directly.
- **`src/components/board/`** (new): `BoardView.tsx` takes the body text and reports the new text. It is a third mode in `Editor.tsx`, wired like raw mode: `latestContentRef`, `useSaveNote`, autosave and the conflict banner are reused. `useBoardEdits.ts` holds undo, `CardText.tsx` renders a card, `CardInput.tsx` writes one (`checklist.ts` holds what Shift+Enter does) and `keyboardMove.ts` decides where an arrow key takes what is carried.
- **Board detection** reads `properties`, which `read_note` already returns.
- **Drag and drop** uses `@dnd-kit/core` and `@dnd-kit/sortable`. They work with pointer events, so they don't depend on native drag and drop.
- **Undo** is a list of earlier body texts.

Things that would go wrong if missed (all are handled):

- `handleToggleRawMode` takes its text from the rich editor. For a board it must come from the board, or changes made there are lost.
- Raw mode shows the body without frontmatter, so removing the property happens in the properties panel. The view must switch as soon as it is gone.
- A card being edited counts as unsaved. It must be written when the tab closes or the window loses focus, and must bring up the conflict choice if the file changes on disk meanwhile. A drag in progress is cancelled by such a change.
- Markdown export adds an H1 to files without one. It must not do that for boards when frontmatter is kept.
- The outline, preview rail, block handles, find bar and inline AI work on the rich editor and must be hidden in the board view. The rich editor stays mounted, hidden, because the rest of the pane needs its view.

Search, backlinks, links in cards, renames, and agents editing the file all work on Markdown files and should need no change.

## Obsidian compatibility

Based on the plugin's source at commit `5134c05` (2026-03-06). Its README says it is looking for new maintainers, so the format is unlikely to change soon.

- Obsidian rewrites a board on its first save there: spacing, bullets, frontmatter formatting and a settings block. Expect one larger diff, after which its output is stable for Glade to edit.
- Cards without a checkbox get one from Obsidian.
- An Obsidian set to another language doesn't recognise `**Complete**`, and drops it on save. Moving a card there then no longer ticks it.
- Dates (`@{2026-12-28}`), tags and block ids in cards are plain text in Glade and are kept.

## Finish line

The board is finished when this list is. After that it gets bug fixes only. Unticked items are not done yet.

**Built** (not yet tried in the desktop app)

- [x] **No done state on cards.** The column says where a card stands, so the check mark, the muted text and **Mark as done** go, and so does the column menu's **Mark cards as done**. Files keep their checkboxes and done markers: a card moved into or out of a marked column still has its checkbox changed, and new boards still mark their last column, so that Obsidian agrees. A card ticked in Obsidian looks like any other in Glade, and its tick is kept.
- [x] **Checklists in cards.** A task list inside a card shows real checkboxes, and clicking one changes that one character in the file. **Add checklist** in the card's menu starts one. While editing, Shift+Enter on a checklist line starts the next item.
- [x] **Images in cards.** An image in a card's Markdown is shown at the card's width, found the same way as in notes. Pasting or dropping one while editing a card saves it as notes do.
- [x] **A board icon** in the sidebar, tabs, pinned rows, folder cards and the drag preview.
- [x] **The `[[` picker while editing a card.**

A checklist in a card is stored as an indented task list:

```markdown
- [ ] Release 0.6
    - [x] Write the notes
    - [ ] Tag it
```

**To check in the desktop app, with real files**

- [ ] Create a board with **New board** and with `/kanban`; the first title names the file.
- [ ] Add, edit, move, delete and undo cards; restart, and everything is saved.
- [ ] Rename, reorder and delete columns.
- [ ] Change the file in another app while the board is open, also while typing a card.
- [ ] Drag and type smoothly on a board of about 200 cards.

**To check in Obsidian**

- [ ] A Glade board opens with the same columns and cards, checklists and images included.
- [ ] After Obsidian has saved it, it still opens and edits correctly in Glade.

**Decided against:** swimlanes, card limits, automations, due dates, reminders, labels and colours, assignees, comments, the plugin's table and list views, dragging between two boards, and search or filter within a board.

**Only if missed in real use:** archiving cards from Glade, turning a card into a note, and polish for touch screens.

## Verification

Checked on 2026-12-28:

- Unit and component tests for parsing, every edit, arrow-key moves, saving, conflicts and creation, and the card menu, its keys and the delete notice; the whole suite passes (1,251 tests). The Rust suite passed with the export change covered. Ticking a checklist item, **Add checklist**, the `[[` picker, a pasted image and the board icon have tests too.
- In a browser, with the real editor pane over an in-memory file, after the redesign of the board view: in the dark theme, editing, **Move to**, deleting and undoing, adding a card, dragging cards and columns, moving a card by keyboard, the menu keys and a link in a card; in the light theme, the layout and the card menu.

Not checked:

- The desktop app (real files, autosave and the file watcher).
- Obsidian with the plugin. Compatibility rests on reading the plugin's source and on tests with files shaped like its output.
- Touch screens.

A board made in Glade should open in Obsidian with the same columns and cards, and the reverse.
