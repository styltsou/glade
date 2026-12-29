# Manual review: images and boards

Things to try by hand in the desktop app. Automated tests cover how files are read and written; they can't say how it looks or feels. Tick what works, and write what bothers you under **Notes** at the end.

Use a throwaway folder, not your real notes.

```bash
mkdir -p ~/glade-review/files && cp docs/glade-autumn.webp ~/glade-review/files/autumn.webp && cp docs/glade-autumn.webp ~/glade-review/files/"my photo.webp" && cp assets/icon/white/256.png ~/glade-review/files/icon.png
```

Open `~/glade-review` in Glade and make a note called `Images`. **Toggle raw markdown** (`Ctrl+Shift+R`) shows what is in the file.

## 1. Images show at all

Do this first: no automated run has drawn an image in the desktop window.

- [ ] In raw mode write `![](files/autumn.webp)`, switch back: the picture shows.
- [ ] Below it write `![[icon.png]]`: it shows too, though no folder is named.
- [ ] A click on a picture opens it large, and Escape closes it.
- [ ] A missing file (`![x](no.png)`) looks acceptable.

## 2. Adding images to a note

- [ ] Copy a picture from a web page or an image viewer and paste it.
- [ ] Take a screenshot to the clipboard and paste it.
- [ ] Drag a file from the file manager into the note.
- [ ] Type `/image` and pick a file.
- [ ] While writing, type `![](files/autumn.webp)`: it turns into the picture at the `)`.
- [ ] Type `![[my photo.webp]]`: the same, spaces included.
- [ ] Type `![](files/my photo.webp)`: it turns into the picture, and raw mode shows `my%20photo.webp`.
- [ ] Type `![x](files/autumn.webp "Two words")`: it turns into the picture.

Written in raw mode, `![](files/my photo.webp)` stays text, as Markdown doesn't allow the space there.

## 3. Image grids

- [ ] Drop or pick three or four images at once: they form a grid.
- [ ] Drag an image beside another to add it, and above or below to take it out. The drop line is clear.
- [ ] Mix portrait and landscape pictures. The rows look balanced.
- [ ] Arrow keys move between images; Backspace and Delete remove one at a time.
- [ ] Narrow the window or split the pane: the grid still fits.
- [ ] A grid with `![[…]]` and `![](…)` images behaves as one.
- [ ] `![[autumn.webp|200]]` is 200 wide and stays out of the grid. Dragged into one, it loses the size.

## 4. Making a board

- [ ] Command palette (`Ctrl+K`) → **New board**. The first title names the file.
- [ ] In an empty note, type `/kanban`.
- [ ] In raw mode the file is readable, and switching back shows the board.
- [ ] Add text between two columns in raw mode: it opens as a note and says why.

## 5. Cards and columns

- [ ] **Add card**: the field takes the button's place without anything jumping. Enter adds and stays open.
- [ ] Paste a picture into that field.
- [ ] Right-click a card: **Open**, **Move to**, **Delete**. The Enter key shows as an icon.
- [ ] Delete a card, then **Undo** in the notice. Also try `Ctrl+Z` and `Ctrl+Shift+Z`.
- [ ] Rename a column by clicking its name. The menu moves and deletes it.
- [ ] **Add column**: it is named “New column”, selected, and scrolls into view.

## 6. Moving things

- [ ] Drag a card within and between columns. Is the drop fast enough, and the tilt right?
- [ ] Drag a column by its header.
- [ ] `Ctrl+click` a few cards in different columns and drag one: they stack and land in order.
- [ ] With a card focused: `Space` picks it up, arrows move it, `Space` drops it, `Escape` cancels.
- [ ] Scroll a wide board by dragging empty space, and by holding `Space` and dragging.

## 7. An open card

- [ ] It opens and closes without a jump or delay.
- [ ] Click the title and the description: nothing shifts when they become editable, and the caret is where you clicked.
- [ ] In the description try `/`, `@`, `[[`, lists, bold and links.
- [ ] **Add checklist**: add, tick, rewrite and remove items; the progress bar follows.
- [ ] Move the card with the column picker at the top.
- [ ] Both light and dark theme look right.

## 8. Card images and covers

- [ ] Drop an image from the file manager onto a card on the board.
- [ ] Add a wide, a tall and a small one. The covers look right.
- [ ] Hover a picture in the open card: choose it as cover, remove the cover, remove the picture, **Undo**.
- [ ] A card with `![[autumn.webp]]` has it as its cover.

## 9. Files changing underneath

- [ ] Restart the app: everything is still there.
- [ ] Edit the board in another editor while it is open here.
- [ ] Move `files/autumn.webp` to another folder in Glade: the pictures still show.
- [ ] `glade check ~/glade-review` lists only the links that really are broken.

## 10. Obsidian (if you have it)

- [ ] Open the folder as a vault, with the Kanban plugin. Columns, cards, checklists and images match.
- [ ] Change something there, then open it in Glade again.
- [ ] A cover chosen in Glade is still the cover afterwards.

## Notes
