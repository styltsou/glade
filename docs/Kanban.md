---
kanban-plugin: board
---

## Read first

- [ ] Rules for agents
    Read `AGENTS.md`, then work one card at a time, from the top of **Todo**.
    
    1. Move the card to **Doing**.
    2. Do only what it says. If it turns out bigger or unclear, stop and write why on the card.
    3. Run `bunx tsc --noEmit` and `bun run test`. Add tests for what you change.
    4. Add two lines to the card: what changed, and how to try it.
    5. Move it to **Test**, not **Done**. Only the owner moves cards to **Done**.
    
    Always:
    
    - Don't commit or push unless asked. No `Co-Authored-By` lines.
    - Use the `Tip` component for tooltips, never `title=`.
    - Check light and dark themes, and respect reduced motion.
    - No new dependencies without asking.
    - A note that wasn't edited must keep its exact text in the file.
    - Keep this file a valid board: nothing written between columns.

## Todo

- [ ] add support for asci diagrams
- [ ] work on math blocks UX
- [ ] work on the theme color tokens to make the themes looking better
- [ ] work on the toasts a lot, especially on close, undo, styles and transitions and positioning
- [ ] breadcrumbs in folder view make it not to much in layout alignement with the workspace overview
- [ ] Fix docs that say the wrong thing
    Small, docs only.
    
    - [ ] `docs/feature-backlog.md` lists note export to PDF and Markdown as done; it was removed (`docs/specs/note-export.md`)
    - [ ] Same file: prebuilt installers are still under Next, though the README says they exist
    - [ ] `docs/PRD.md`: the export line, and "Open questions" lists installers and `[[links]]`, which exist
    - [ ] `docs/app-features-and-ai-ideas.md`: the sidebar-position item exists in Settings (AI builds only)
    - [ ] Check each claim against the code before changing it
- [ ] Word count and reading time
    Small to medium. Show it beside "Last edited" (`src/components/editor/NoteEditor.tsx`), for example "420 words · 2 min".
    
    - [ ] Properties and code blocks don't count
    - [ ] Updates while typing, without slowing typing down
    - [ ] Nothing on boards, PDFs or empty notes
- [ ] Arrows in the picture viewer
    Small to medium. `src/components/Lightbox.tsx`; it is opened from `LocalImage.ts` and `board/CardText.tsx` with one picture.
    
    - [ ] Left and Right show the other pictures of the same note or card
    - [ ] Buttons for the same, hidden when there is only one
    - [ ] Zoom goes back to normal on each picture
- [ ] Edit a picture's description in a note
    Medium. Today the text in `![this](photo.png)` can only be changed in raw mode.

    - [ ] A small button or menu on the picture opens a field
    - [ ] `![[…]]` pictures keep their size (see `src/lib/embeds.ts`)
- [ ] A card's typed picture may have spaces in its name
    Small. `![](my photo.png)` becomes a picture in notes, but stays text in the **Add card** field (`src/components/board/NewCard.tsx`). Reuse `typedImage` from `src/components/editor/extensions/LocalImage.ts`.
    
    - [ ] The card shows the picture, and the file has `my%20photo.png`
    - [ ] Other text in the card is untouched
- [ ] Duplicate a card
    Small. In the card's right-click menu (`src/components/board/BoardView.tsx`). Edits go through `src/lib/board.ts`.
    
    - [ ] The copy lands right below, with its description and checklist
    - [ ] One undo takes it away
    - [ ] A `^block-id` at the end of the card is not copied
- [ ] Add a card at the top of a column
    Small. From the column's menu. New cards go to the bottom today.
    
    - [ ] The same field as **Add card**, but above the first card
    - [ ] Enter adds it and stays open for the next
- [ ] Copy the link to a heading
    Medium. From the table of contents (`src/components/SectionRail.tsx`). Heading names for links are made in `src/lib/headingAnchors.ts`.

    - [ ] Copies `[[Note#Heading]]`
    - [ ] Pasted into another note, it goes to that heading
    - [ ] A short notice says it was copied
- [ ] Understand Obsidian's size on ordinary pictures
    Medium. `![a cat|300](cat.png)` should show 300 wide, as `![[cat.png|300]]` already does. See `src/lib/embeds.ts` and `LocalImage.ts`.
    
    - [ ] The file is written back exactly as it was
    - [ ] The description shows without the `|300`
    - [ ] A sized picture stays out of the image grid
- [ ] Focus mode
    Medium. One command in the palette that hides the sidebar, chat and tab strip and leaves the note centred.
    
    - [ ] Running it again brings back exactly what was open before
    - [ ] Escape leaves it, unless something else uses Escape first
    - [ ] The window can still be moved and closed
- [ ] Find notes with open tasks
    Medium to large, touches Rust (`src-tauri/src/commands/search.rs`). A filter in the command palette for notes that have `- [ ]`.
    
    - [ ] Tasks inside code blocks don't count
    - [ ] Each result shows how many are open
    - [ ] Search stays fast on a large folder
- [ ] Raw mode can show two scrollbars
    Item 4 in [known issues](known_issues.md). Make it happen first; if you can't, say so and stop.
    
    - [ ] Say which window size or note causes it
    - [ ] Only one scrollbar in raw mode
- [ ] Show an embedded note as a link
    Harder. Obsidian's `![[Plan]]` shows as plain text. Make it a link to the note, without pulling the note's contents in.
    
    - [ ] The file still says `![[Plan]]`, after editing around it too
    - [ ] Picture embeds behave as before
    - [ ] A missing note looks like other missing links
- [ ] Resize pictures by dragging
    Harder. Do the Obsidian-size card above first. Drag a corner; save it as `|300` in the alt text or in `![[…]]`.
    
    - [ ] Shape is kept, and double-click goes back to full size
    - [ ] One undo per resize
    - [ ] Doesn't fight with dragging a picture into a grid

## Doing

- [ ] i had a plain text code block with 2 lines. when i tried to copy a single line, it also coppied backticks and list item
- [ ] fix the toc rail card not hiding immediatelly after hover end
- [ ] the button ui placement etc needs polishing here
    ![](Kanban%202026-12-31%20212127.png)
- [ ] refine the sync settings so i have a simpler section for "Synced folder" that also allows to turn off sync alltogether
- [ ] improve mention pills and also pdf previews and make sure pdf mention pills show only their cards on hover and no links cards like extenral links do
- [ ] we could have a nice feature where hovering a tab shows a small preview of it like browsers do

## Test

- [ ] Empty places offer the next step
    Small. The file tree says "No notes yet" (`src/components/sidebar/FileTree.tsx`) and the palette "No files in this folder yet" (`src/components/CommandPalette.tsx`).
    
    - [x] Each has a button that makes a new note
    - [x] It looks quiet, in line with the other buttons
    - [x] It works with the keyboard
    What changed: Added quiet outline **New note** buttons to the file tree and command palette empty states; the palette accepts Enter in the empty search state as well as normal button activation and shortcut. The empty-folder buttons no longer show shortcuts inline; they show them in tooltips instead. Existing rich icons in the command palette, sidebar items and workspace menu stay as they were.
    How to try it: Empty a folder, then click **New note** under "No notes yet" or open the palette and use **New note** under "No files in this folder yet". Hover **New folder** or **New note** on the empty folder screen to see their shortcuts in tooltips.
- [ ] Pictures show in the desktop window
    Do this first: no automated run has drawn a picture there. All the steps are in the [manual review](manual-review.md).
    
    - [ ] `![](files/autumn.webp)` shows
    - [ ] `![[icon.png]]` shows, with no folder named
    - [ ] A click opens it large
- [ ] Adding pictures to a note
    Section 2 of the [manual review](manual-review.md).
    
    - [ ] Paste a copied picture and a screenshot
    - [ ] Drag a file in from the file manager
    - [ ] `/image`
    - [ ] Typing it, also with spaces in the name or title
- [ ] Image grids
    Section 3 of the [manual review](manual-review.md).
    
    - [ ] Several at once make a grid
    - [ ] Dragging in and out of one
    - [ ] Sized pictures stay out
- [ ] Boards, cards and columns
    Sections 4 and 5 of the [manual review](manual-review.md). This board is a good place to try them.
    
    - [ ] New board and `/kanban`
    - [ ] **Add card** without anything jumping
    - [ ] Card menu, delete and undo
    - [ ] Rename, add, move and delete columns
- [ ] Moving cards
    Section 6 of the [manual review](manual-review.md).
    
    - [ ] Drag within and between columns
    - [ ] Drag a column
    - [ ] `Ctrl+click` several and drag them together
    - [ ] Keyboard: `Space`, arrows, `Space`
- [ ] Open card and covers
    Sections 7 and 8 of the [manual review](manual-review.md).
    
    - [ ] Opens and closes smoothly
    - [ ] Title and description edit without shifting
    - [ ] Checklist
    - [ ] Choose, remove and undo a cover
- [ ] Changes on disk and restarts
    Section 9 of the [manual review](manual-review.md).
    
    - [ ] Restart and everything is there
    - [ ] Edit this file in another editor while it is open
    - [ ] Move a picture; notes still show it
- [ ] The same board in Obsidian
    Section 10 of the [manual review](manual-review.md). Needs the Kanban plugin.
    
    - [ ] Columns, cards, checklists and pictures match
    - [ ] Still right in Glade after Obsidian saves it
    - [ ] A chosen cover survives
- [ ] Graph view in the desktop app
    Not yet looked at there, see [graph view](graph-view.md).
    
    - [ ] Nodes and lines draw, and zoom is smooth
    - [ ] Resizing the window keeps it right
- [ ] PDF viewer in the desktop app
    See [PDF viewer](pdf-viewer.md).
    
    - [ ] Reopening a PDF lands where you left it
    - [ ] A note made from a PDF has its figures and tables
- [ ] PDF backlinks and the links drawer
    Use a folder with a PDF and notes that link to it, link away from it, or both.
    
    - [ ] A PDF's **Backlinks** button opens a drawer titled **Backlinks**, with no tabs
    - [ ] A note with only backlinks shows **Backlinks** in the drawer and tooltip, with no tabs
    - [ ] A note with both directions still switches between **Backlinks** and **Links to**
    - [ ] The drawer resizes and closes like the note links drawer
- [ ] Search in the keyboard shortcuts dialog
    Small. `src/components/ShortcutsDialog.tsx`.
    
    - [x] A search field has the focus when the dialog opens
    - [x] It filters by name and by keys, for example "tab" or "ctrl"
    - [x] Groups with no match are hidden; nothing found says so
    - [x] Escape empties the field first, then closes the dialog
    What changed: Added a search field to the keyboard shortcuts dialog that focuses on open, filters rows by name and keys, hides empty groups, shows "No shortcuts found.", and clears before Escape closes.
    How to try it: Open **Keyboard shortcuts**, type `tab` or `ctrl`, then press Escape twice.
- [ ] AI live checks
    Many are only covered by automated tests. The list is in [AI progress](ai-progress.md), under its open items.
    
    - [ ] Rename a linked note during a chat, then Undo and Redo
    - [ ] Create notes and folders with each agent

## Done

**Complete**
- [x] in the root segment of the breadcrumbs in rich mode have the folder animation instead of a hover bg
- [x] weird think when we have the active dot indicator in a folder and collapse/expand the folder. the animatoin jumps, especially when that triggers a scrollbar
