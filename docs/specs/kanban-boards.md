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

- The board has no title field of its own: its title is the last breadcrumb, the same as the file name for any note without an H1.
- Editing it there (double-click) renames the file to exactly the typed text, with the same checks and link updates as **Rename file**. Characters that file names can't hold show the existing error.
- If a hand-written board does have an H1, that is its title, and editing the title edits the H1.

`commitTitle` writes an H1 today, and is also called from the breadcrumbs and the assistant's rename. The board case belongs inside it, not in the title field.

## Creating a board

- **Command palette, "New board":** creates `untitled.md` in the current folder with the new-board text above and starts renaming it in the last breadcrumb. The first title names the file.
- **`/kanban` in an empty note:** turns that note into a board straight away. The item, "Kanban board", appears in the slash menu only while the note's body is empty, and also matches "board".

If the note already has a title, the title becomes the file name and its H1 is removed. If the file can't take that name, the note is left as it was and the reason is shown.

`/kanban` keeps other properties the note already has. Any other note becomes a board if you add the property by hand, provided its content fits.

## The board view

- The board replaces the text area and the usual title, tags and properties rows, and starts right under the header. Its name is in the last breadcrumb; **Details** in the header holds the last edited date, tags and properties. The toolbar has no table of contents button, as a board has no headings to list. It uses the full pane width. Columns have a fixed width and scroll sideways when they don't fit. **Add column** is a dashed slot of the same width after the last one.
- **Toggle raw markdown** switches between the board and its Markdown source. The rich text editor isn't offered for a board as a whole, only for a card's description.
- When the file can't be shown as a board, it opens in the normal editor with a short notice above it, for example: "Shown as a note: there is text between columns on line 14."
- Reading mode doesn't apply, so its toggle is hidden.

**Cards**

A card is one Markdown list item, read as two things: its first line is the **title**, and the rest is the **description**. Obsidian shows both as the card's text. A card whose first line is a checklist item, a list, a quote, a code block or only pictures has no title; without a cover or anything else to show, its front has its first picture's file name. A picture written beside the title is shown with the description, and moves to its own line when the card is next written.

On the board, a card shows its front:
- Its cover, which is its first picture unless another is chosen, the title with its links, a mark if it has a description, and its checklist count (`2/5`). No done state: the column says where it stands. The file still stores every card with a checkbox, as Obsidian expects.
- A cover is as wide as the card and keeps its picture's shape, up to 256px high; a taller one shows its top. A picture narrower than the card isn't stretched. Until a picture has loaded once, its place is that of a 16:9 one. One whose file is missing is hidden until the file is back; a card with nothing but such a picture shows the file's name.
- Pictures dropped on it from the file manager are added to its description, above the checklist, as one change. The card they are over is outlined. When the cover stays what it was, a notice says that they were added, as nothing on the board shows it.
- Clicking it, or Enter, opens it. Right-click gives **Open**, **Copy** (all of the card as Markdown, as the button in the opened card does), **Move to** another column (at its end) and **Delete**.

Opened, a card lies over **its own pane**, not the window: other panes and the sidebar stay usable. A click beside it, the close button or Escape closes it. The board behind it is blurred. It is up to 672px wide, and its top is where the command palette's is. Its title is 22px, its description 16px, and its checklist the size of text on the board (15px). The card fades in while growing from 98% (120 ms) and out again faster (80 ms), and can be turned around halfway. It starts only once its first frame is drawn, or a slow first frame would swallow it. With reduced motion it only fades. It holds:
- **Its column**, which is also how to move it from here, with **Copy**, **Delete** and close beside it. **Copy** copies all of the card as Markdown: its title as a heading, then the description and checklist. Deleting shows a notice with **Undo** for eight seconds. The button does nothing once the board has changed again; `Cmd/Ctrl+Z` still works.
- **The title**, shown rendered, so its links read and open as links. Click it, or press Enter on it, to write it in the same place. Enter or Escape finishes. An emptied title goes back to what it was.
- **The description**, shown rendered and written rendered, in the notes' own editor: the same shortcuts, selection bar, `/` commands (without the assistant, board, table, diagram and math), link popovers and pasted pictures. Click it, or press Enter on it, to write in the same place, with the caret where the click was. Nothing moves when it does: the shown text and the field share their styles (`.card-notes`). The field is at least three lines high, and eases to that and back in 150 ms. Ended by a press beside it, it keeps its height until the press is let go, so that what was pressed stays under the pointer. Enter starts a paragraph and Shift+Enter breaks the line; `Cmd/Ctrl+Enter`, Escape or clicking away finishes. Escape closes an open list first. There is no button for it, as in the other fields: what is typed is already in the board.
  - Blocks that aren't touched are written back as they were. In an edited one, a line break stays a plain line break, as the plugin shows it, and not a note's backslash; markers are written as in notes (`*` becomes `-`).
  - There is no switch to its Markdown: **Toggle raw markdown** shows the whole board's.
  - A picture under the pointer has two buttons in its corner, or beside it when it is too small for them, while the description is read and while it is written. One makes it the card's cover, or takes the cover away; the other removes it. Only its link goes: the file stays. Removed while reading, a notice offers **Undo** for eight seconds; while writing, `Cmd/Ctrl+Z` brings it back.
- **The checklist**, once one is added with **Add checklist**: a progress bar and one row for each item, to tick, rewrite in place or remove, with the checkboxes notes have. **Add an item** stays open after Enter. An item left empty is removed, and a checklist with no items goes.
- `[[` and `@` offer notes in the title, the description and items, and while adding a card. As in notes, `[[` writes a wiki link and `@` a Markdown one. The list hangs from the `[[` or `@` itself, above it where there is no room below, and follows it as the card scrolls. References have the link color they have in notes. An `@` that names no note is just text and shows no list, and neither does one in code or in one of the plugin's dates (`@{`). Pasting a picture, or dropping one from the file manager, saves it as notes do and writes its link. One copied from a web page is linked where it is.
  - WebKitGTK tells a paste nothing about a copied picture: no type, no file. It only puts it into what can be edited, under a `blob:` address that is gone once the window closes. A text field therefore lends its focus to a hidden editable element for 50 ms, and the picture is read and saved from there. The rich editor does the same with what ProseMirror catches, in notes as well (`pastedImages` and `readBlobs` in `insertImage.ts`).

**The cover's mark.** The choice is kept in the picture's Markdown title, after a title of its own if it has one, as `"A view | cover"`:

```markdown
![](mockup.png "cover")
![](notes.png "no-cover")
```

The picture marked `cover` is the cover. With no such mark, `no-cover` on any picture leaves the card without one, and otherwise the first picture is it. Choosing the first picture just takes the marks away. The mark is not shown as the picture's tooltip. It is not in the frontmatter or the plugin's settings block, as there it would have to follow the card through every edit and move, also those made in Obsidian. The plugin has no covers: it shows every picture of a card, and there the mark can appear as a picture's tooltip.

**Pictures added in Obsidian.** `![[mockup.png]]` is shown like any other picture, in notes as well, and stays written that way. `lib/embeds.ts` reads it as an image whose address is the whole `[[…]]`. The file is looked for beside the note, then in the root of the open folder, then by name anywhere in it; of several, the one nearest the root is shown. Moving a picture updates only the embeds that would no longer find it. A size (`![[mockup.png|300]]`) is its width, on the board's front ignored. An image with a size stays out of a note's image grid, and loses the size when dragged into one. An embedded note or PDF stays text. Having no title, an embed keeps the cover's mark before its size:

```markdown
![[mockup.png|cover]]
![[notes.png|A view|no-cover|300]]
```

What Glade adds itself is still written as `![](mockup.png)`, which Obsidian shows too.

The checklist is the task list at the end of the card's text, so the file needs nothing new and Obsidian shows it as tasks. A task list with other text after it stays part of the description, where it can still be ticked.

What is typed goes into the board as it is typed, so it saves like a note. Each field written is one step of undo. The card closes when the file is changed by something else, or a conflict has to be answered.

- **Add card** at the bottom of each column writes a title in place and stays open after Enter, for adding several in a row. An empty card is not written. The field takes the button's exact place and size, so nothing moves when it opens or is left empty, and has its text where the card will; it grows with what is put in it. Pictures added to it show above the text, as they will on the card, with a button to remove each (or Backspace in the empty field).
- Dragging a card into a column with a done marker ticks its checkbox in the file, and dragging it out unticks it, as in the plugin. Nothing on the card changes.

**Columns**
- Rename by clicking the name, drag by the header to reorder, delete from a menu. The menu also has **Move left**, **Move right**, **Move to start** and **Move to end**, off where there is nowhere to go and left out for an only column. The columns slide to their new places in 220 ms, from where they are on screen, with the board scrolled so that the moved one is in view. Deleting a column that has cards asks first. The menu button shows on hover or keyboard focus, and always on touch screens.
- Done markers are read and kept but not shown or set in Glade. A new board has one on its last column.
- A name such as `Doing (3)` is shown as written. The plugin reads the number as a card limit; Glade doesn't enforce it.

**While it loads**
- A file the folder scan knows is a board shows a board's outline, with its columns where the real ones will be, instead of a note's. A file opened on its own has not been scanned, so it shows the ordinary loading state.

**Dragging**
- What is carried is lifted and follows the pointer exactly. A card also tilts by 3° around the point it is held by. Let go, it goes straight and flat into its place in 100 ms. Its landing place shows as a dashed slot, the column it is over is outlined, and the counts follow it.
- A column is carried with its cards, and doesn't tilt.
- Ctrl+click (Cmd+click on a Mac) selects cards, in any columns. Dragging one of them takes them all: they gather into a stack under the one that is held, with their number on it, and land together in the order they had on the board, column by column. It is one change to undo. A drop ends the selection, and so do Escape, opening a card and clicking the background; a cancelled drag keeps it. The card menu and Delete are for the one card they are used on.
- With Ctrl (Cmd) held over the board, an open hand shows on cards and empty space, and a closed one while pressed, as a click then selects and doesn't open. A link in a card keeps its pointer: Ctrl+click opens it in a new tab.
- When its cards change, a column eases to its new height in 150 ms, and the cards slide to their new places with it. This holds for adding, deleting and **Move to** as well as dragging. A field being typed in grows at once.
- Nothing animates for a keyboard drag or with reduced motion.

**Moving around**
- A board wider than the pane scrolls sideways by dragging its empty space, as in Trello, or by holding Space and dragging from anywhere on it, cards included.
- A new column starts out named “New column”, selected so that typing replaces it. It is named in a column's header, which grows into the column in 150 ms once Enter or a click elsewhere adds it. Escape adds nothing.
- Naming a new column scrolls the board to its end, and adding it with Enter keeps it in view.
- Space only pans while the pointer is over the board and nothing is being written. On a card or column header reached with Tab or the arrow keys, it still picks that up.

**Keyboard and undo**
- Cards and columns can be focused, and moved with the keyboard as well as the pointer: Space picks up, the arrow keys move (up and down a column, left and right between columns), Space or Enter drops and Escape cancels. Focus stays with what was moved.
- On a focused card, Enter opens it, Delete or Backspace removes it, and the menu key or Shift+F10 opens its menu. On a focused column header, Enter renames it.
- `Cmd/Ctrl+Z` undoes the last board change, and redo works too. History lasts while the board is open.

## How it fits the code

- **`src/lib/board.ts`** (new, no React): parses the body into parts with their source ranges and applies each action as a text edit. It builds on `markdown-it`, as `markdownFidelity.ts` does. Link reference definitions produce no token there, so uncovered lines must be looked for directly.
- **`src/components/board/`** (new): `BoardView.tsx` takes the body text and reports the new text. It is a third mode in `Editor.tsx`, wired like raw mode: `latestContentRef`, `useSaveNote`, autosave and the conflict banner are reused. `useBoardEdits.ts` holds undo, `CardFront.tsx` is a card on the board (`useCover.tsx` its picture), `NewCard.tsx` the field for a new one and `CardDialog.tsx` an opened one, `parts.ts` splits a card into title, description and checklist, `useCardFade.ts` brings that in and out, `useColumnGlide.ts` slides columns moved from a menu, `caret.ts` finds a click in the Markdown and a character of a field on screen, `CardText.tsx` renders Markdown, `CardInput.tsx` writes it as text (titles, items and new cards), `CardEditor.tsx` writes a description in the rich editor with `cardExtensions.ts` (the notes' extensions, with a card's line breaks) and `keyboardMove.ts` decides where an arrow key takes what is carried.
- **Board detection** reads `properties`, which `read_note` already returns.
- **Drag and drop** uses `@dnd-kit/core` and `@dnd-kit/sortable`. They work with pointer events, so they don't depend on native drag and drop.
- **Undo** is a list of earlier body texts.

Things that would go wrong if missed (all are handled):

- `handleToggleRawMode` takes its text from the rich editor. For a board it must come from the board, or changes made there are lost.
- Raw mode shows the body without frontmatter, so removing the property happens in the properties panel. The view must switch as soon as it is gone.
- A card being edited counts as unsaved. It must be written when the tab closes or the window loses focus, and must bring up the conflict choice if the file changes on disk meanwhile. A drag in progress is cancelled by such a change.
- `editor/EditorTools.tsx` holds the selection bar and the popovers of the rich editor, for notes and descriptions alike.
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
- [x] **Cards open in a dialog**, with a title and a description. The front shows a cover, the title, and marks for a description and a checklist.
- [x] **Checklists in cards.** An opened card has its checklist as a section of its own, with progress. Ticking an item changes one character in the file.
- [x] **Images in cards.** A card's first picture is its cover, or the one chosen; the description shows them all, each with a button to remove it, found the same way as in notes. Pasting or dropping one into an opened card saves it as notes do.
- [x] **A board icon** in the sidebar, tabs, pinned rows, folder cards and the drag preview.
- [x] **Pictures embedded in Obsidian** (`![[mockup.png]]`), in cards and in notes, with covers, sizes and removal.
- [x] **The `[[` and `@` pickers in every field of a card.**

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

- [ ] A Glade board opens with the same columns and cards, checklists and images included, and a chosen cover is still marked after Obsidian has saved the board.
- [ ] After Obsidian has saved it, it still opens and edits correctly in Glade.

**Decided against:** a separate checklist section beside the description, attachments, swimlanes, card limits, automations, due dates, reminders, labels and colours, assignees, comments, the plugin's table and list views, dragging between two boards, and search or filter within a board.

**Only if missed in real use:** archiving cards from Glade, turning a card into a note, and polish for touch screens.

## Verification

Checked on 2026-12-28:

- Unit and component tests for parsing, every edit, title and description, arrow-key moves, saving, conflicts and creation, the card dialog, the menu keys and the delete notice.
- In a browser, over an in-memory file, in both themes: the card fronts, a card opened inside its pane, single frames of it opening, closing and turning around, adding a checklist item, closing by a click beside the card, the `[[` list and a picture opened from a card.
- In a browser, with the real editor pane over an in-memory file, after the redesign of the board view: in the dark theme, editing, **Move to**, deleting and undoing, adding a card, dragging cards and columns, moving a card by keyboard, the menu keys and a link in a card; in the light theme, the layout and the card menu.

Checked on 2026-12-29, for pictures embedded as in Obsidian: unit tests in both languages; in a browser, how they look in notes and cards; in WebKitGTK, choosing and removing covers and pictures; and in a build of the app on a virtual display, that it finds and loads them. That display can't draw pictures, so how they look in the app itself is not checked.

Not checked:

- The desktop app (real files, autosave and the file watcher).
- Obsidian with the plugin. Compatibility rests on reading the plugin's source and on tests with files shaped like its output.
- Touch screens.

A board made in Glade should open in Obsidian with the same columns and cards, and the reverse.
