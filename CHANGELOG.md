# Changelog

## Unreleased

### Text diagrams

- Diagrams drawn with box-drawing characters, like those from ASCIIFlow or an AI agent, now have continuous lines in code blocks and in assistant answers.
- A plain-text code block holding a drawing made with `+`, `-` and `|` gets a **Draw with solid lines** button, and one drawn with box characters gets **Convert to ASCII**. While editing, the button switches back and forth.
- Code blocks close `(`, `[` and `{` as you type. Typing over the closing one or deleting an empty pair works as in a code editor, and typing an opening one over a selection wraps it.

### Calendar

- **Calendar**, at the top of the sidebar or with Ctrl/Cmd+Shift+C, shows a month with your daily notes and every note that has a `date` property. Click a day to open or start its daily note, or a note to open it.
- Drag a note to another day to change its date, or use **Change date** in its right-click menu. **Remove from calendar** takes the date away and keeps the note. Both can be undone, and nothing else in the file changes.
- Notes open in the calendar's tab, and Back returns to it. With two panes they open in the other one, so the calendar stays in view. Ctrl/Cmd-click or middle-click opens a new tab, and Alt-click opens to the side.
- The plus in a day's corner, or **New note on this day** in its right-click menu, starts a note with that date.
- Click the month and year at the top to go to any month.
- It works from the keyboard: arrows move between days, Page Up and Page Down between months, with Shift between years, and Enter lists everything on a day.
- Properties can be a **Date**, with a small month to pick the day from. Weeks start on Monday or Sunday, as you choose in Settings → Notes.

### Daily notes

- Open a note for today with **Today's daily note** in the command palette or the folder's menu, or with Ctrl/Cmd+Shift+D. Glade makes it if it isn't there. **Previous daily note** and **Next daily note** go to the nearest ones you have.
- The first time, Glade asks which folder, date format and template to use. Pick the folder from a list, or make a new one right there, and the format by how it looks. Each folder has its own answer, which you can change in Settings → Notes. If the folder is set up for daily notes in Obsidian, Glade uses that.
- A template can have `{{date}}`, `{{time}}` and `{{title}}` in it, also with a format, as in `{{date:dddd}}`.
- A daily note you leave just as it was made is removed again, so looking at a day leaves no empty files.
- Rename or move the daily notes folder or the template, and Glade goes on using it.

### Find and organize notes

- **Graph** and **Calendar** are at the top of the sidebar, above your pinned notes, one click away.
- Large folders open several times faster: their notes are read in parallel, so the sidebar and the calendar fill in sooner.
- The sidebar is calmer: no lines between its parts, every name and icon in one column, and **Pinned** is as tall as the notes in it instead of a height you drag. **Pinned** and **Tags** slide in with the first pin or tag and out with the last.
- Glade fits in half of a small screen: its window can be 480px wide instead of 800px. The sidebar closes by itself when the pages run out of room and comes back when there is space; you can still open it meanwhile.
- Narrow tabs always show which note they are. Long names fade out under the close button, only the active tab keeps that button in view, and the smallest tabs show their icon until you point at them for a moment.
- Open the Links drawer to see both the notes that link to the current note and the notes it links to. Resize the drawer or the table of contents as you work.
- Choose whether Glade shows note titles or full file names in the sidebar, tabs, breadcrumbs, and Home.
- Hide PDFs with **Show PDFs** in Settings → Notes. They leave the sidebar, folder overviews, search, link suggestions, and recent files, and come back when you turn it on again. Every folder stays listed. Links, pins, and open tabs still open PDFs, and `type:pdf` in the command palette still finds them.
- Open the actions of a note, board, PDF, or folder from the last breadcrumb: rename it, reveal it in your file manager, pin it, copy its path, or delete it. Notes and boards can also be duplicated. Double-click the name to rename it in place.
- Pin folders to the top of the sidebar, next to your pinned notes. A pinned folder opens its overview.
- The sidebar shows where you are in more cases. An open folder is highlighted like a note, and with two panes the other pane’s note or folder has a fainter highlight. If what you have open is inside a collapsed folder, that folder gets a dot. Opening something from search or a link scrolls the sidebar to it.
- Double-click a folder in the sidebar to open its overview. A single click still expands or collapses it. Ctrl/Cmd-click or middle-click opens it in a new tab, and Alt-click opens it to the side, as for notes. Pinned notes and folders take the same clicks, and the cards in a folder’s overview take Ctrl/Cmd-click and Alt-click. The right-click menus show them.
- Boards use the whole page: the board starts right under the header, its name is in the last breadcrumb, and its last edited date, tags, and properties are in a **Details** button in the header.
- Open a different folder in the current window. A file from outside the open folder gets its own window, so your folder stays where it is. The list of recent folders and files now uses the same layout as the command palette.

### Sync folders

- Keep a folder the same on your computers through Google Drive or Dropbox. Add your own free keys and connect in Settings → Sync; Settings links to a guide you can also hand to an AI agent. Glade uses one of the two at a time, and you can switch. Then turn on **Sync this folder** and pick which folder there it syncs with, or a new one; on another computer, do the same or download the folder from the list. The two folders can have different names. It syncs when you open the folder, as you work, and when you come back to Glade. An icon at the bottom of the sidebar shows how it stands.
- If a file changed in two places, the later change wins, and the replaced version can still be recovered. Deleted files go to the trash, and Glade lists the files and asks before a sync deletes more than 10 at once. Before it merges two folders that both have files, it shows what will happen.

### Use Glade from the terminal

- `glade mv` moves or renames notes, folders, and images, and updates the links to and from them. `glade backlinks` lists the notes that link to a file, and `glade check` lists broken links. They run without opening a window.
- `glade notes/` and `glade note.md` open the right folder or note when Glade is installed as an AppImage on Linux, also when it is already running. Paths that weren’t absolute were looked for inside the AppImage.

### Save web pages

- Paste a web address into an empty note and Glade offers to turn the note into that page. The link shows the page’s title, and a small card below it asks, then shows the progress. “Keep link” leaves just the link. “Save web page as a note” in the command palette starts one too. The article becomes Markdown, with its table of contents but without the site’s menus and ads, and its images are saved with it. Galleries become image grids, with their captions below. The page’s address, author, and date are kept as properties.
- Save pages it links to on the same site at the same time. They go into a new folder together, and the links between them open the notes. You can read other notes while they are saved.
- Links to a section, such as `#setup` or `guide.md#setup`, now scroll to that heading.

### Edit notes

- Turn a PDF into a Markdown note: choose **Create Markdown note** from its menu. The note is saved next to the PDF, links back to it, and opens beside it. Figures are added as pictures next to their captions, and so are tables that would lose something as text. Scanned PDFs have no text to take, and Glade says so.
- Show images next to each other in a grid. Drop, paste, or pick several at once, or drag an image beside another one. In the file they are ordinary Markdown images on consecutive lines, so other editors show them too.
- Drag table rows and columns with a visible preview, a clear drop marker, and intact borders around the original slot. Dragging no longer expands the table’s scroll area.
- Copy, duplicate, or delete a block from its grip menu. The text selection toolbar now names its actions with tooltips.
- Copy a board card as Markdown from its right-click menu, as from the opened card.
- Choose a code block’s language from a list by typing its name or alias. Copy code directly from the block, and switch Mermaid diagrams between the rendered diagram and highlighted source.
- Use mouse hover or arrow keys to pick items in block and mention menus. The command palette ranks matches against the text shown in the list.

### Polish and fixes

- The default **Glade** theme now has a cobalt blue accent, on links, buttons, checkboxes, and icons. Prefer it as it was? Pick the **Monochrome** theme in Settings → Appearance.
- Folders, notes, boards, PDFs, tags, and the graph have new shaded icons in the theme’s color, in the sidebar, tabs, search, and folder overviews. Actions in the command palette are drawn to match: a paint palette in the theme’s own colors, a moon for dark mode, a house with a red roof for Home. Primary and delete buttons, ticked checkboxes, and the progress bar of a card’s checklist have a soft light of their own. Checkboxes light up when you point at them, and their tick is drawn as you tick them. Checklist items slide in and out, and the open card grows and shrinks with them. Prefer everything flat? Pick **Minimal** in Settings → Appearance → Style.
- The command palette’s actions are tidier. The first ones are about the file or folder in the focused pane, and say its name. **Create** says which folder new things go in: the one on screen, or the one the open note is in. The shortcuts shown beside them now work while the list is open. **Delete** and the switch between reading and editing are listed right away, while Back, Forward, and Reopen closed tab appear when you search for them. **Export note** is gone: notes are already Markdown files.
- A main menu now sits at the top left of the window, whatever is open: **File**, **View**, **Go**, and **Help** submenus, and Settings, with the same commands as the command palette. What doesn’t apply right now is dimmed. It is there with the sidebar closed too. The menu at the bottom of the sidebar is now only about the open folder: its overview, pinning, revealing, and switching to another folder, with shaded icons like the command palette’s.
- The main menu says **Open another folder** when one is open already. **Close folder** is in its **File** menu; going Home keeps the folder open behind it.
- Closing a folder saves what you just typed first, and stays open if that fails. Before, the last moment of typing could be lost.
- The graph’s search and zoom controls sit in the page instead of floating over it. Search results look like the command palette’s, and the filters use Glade’s own dropdowns and checkboxes, with folders shown as a tree, like in the sidebar. Its notes are softly shaded like the icons, or flat with the **Minimal** style.
- Glade has a new icon: a handwritten hash. It is light by default; pick the dark one in Settings → Appearance → App icon.
- Expand the floating sidebar into the docked sidebar without a jump in height. Empty folders show a clear empty state.
- Settings opens like a plain window on top of your note, with only a light dimming behind it and no blur. It is wider, with a header bar and its sections in a sidebar, and its theme list can be searched and shows each theme on the app as you move through it.
- On Linux, the buttons to minimize, maximize and close the window are round with a soft fill, as in GNOME's own windows. Close still turns red. On Windows they are like those of other Windows apps, as tall as the title bar and right up to the corner. A square now means maximize, and two overlapping squares mean restore.
- Dialogs, the command palette, and the image preview no longer cover the title bar. You can still move, minimize, maximize, or close the window while one is open.
- The floating sidebar stays open while the pointer travels from the toggle to it, instead of closing in the gap.
- Nested bullet markers vary with indentation depth. Tag lists show how many tags are hidden when space runs out.
- Backlinks and link updates are much faster in large folders with many wiki links.
- Undo stays within the note you are in. It could bring back the note shown before it, or empty a note you had just opened, and save that.
- Editing a title keeps accent marks visible, and saving a note keeps the editor in place.
- PDFs open with a single loading state and open faster, especially the second time and when you switch back to one. Switching back to a PDF tab returns to the page and zoom you left. A loose PDF no longer reloads every time its window regains focus.
- Two windows that show the same note, as when one folder is inside the other, stay in step: what you write, rename, or add in one appears in the other. The choices in Settings → Notes now reach every open window, and are no longer put back by another one.
