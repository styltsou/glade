# UX rules

How Glade behaves everywhere, so that new features do the same. Change a rule here in the same commit that changes it in the app. What belongs to one feature only is in its own spec.

## Where new notes go

A new note goes where you are working, and Glade doesn't ask.

| Made with | Goes in |
|---|---|
| `Cmd/Ctrl+N`, or **New note** in the command palette or the main menu | The folder of the note or PDF in the active tab. On a folder overview, that folder. On anything else, such as the calendar, the graph or a blank tab, the root |
| **New note** in a folder's menu, or on its overview | That folder |
| The plus at the top of the sidebar | The root |
| A link to a note that doesn't exist | Where the link points, after asking |
| **Duplicate** | Beside the original |
| **New note on this day** in the calendar | The folder set in Settings → Notes, at first the root. With **Ask where each time** on, it asks, and suggests that folder |
| A daily note | The daily notes folder |

- **New board**, **New folder** and **Save web page as a note** in the command palette follow the first row too.
- The calendar has a setting of its own because its tab is in no folder, so there is no place to take it from. Plain new notes have none.
- In a window that shows a single file, a new note goes beside that file.

In the code: `createIn` in `CommandPalette.tsx`, and `newNoteOn` in `calendarSlice.ts`.

## New notes

- A new note opens at once, with the keyboard in its title. A daily note's name is its title, so there the keyboard is in the text.
- Its file is named after the first title it gets. Later titles don't rename it.
- Left as it was made, it is removed again when its last tab closes or shows something else.

## Opening things

The same in the sidebar, folder overviews and the calendar:

| Action | Result |
|---|---|
| Click | Opens in the active tab |
| `Cmd/Ctrl`-click | Opens in a new tab |
| `Alt`-click | Opens in the other pane, making one if needed |

Also in the sidebar and the calendar:

| Action | Result |
|---|---|
| Middle-click | Opens in a new tab |
| Double-click a file | Opens in a new tab, and the tab that was active goes back to what it showed |

- **A file or folder overview is open once.** Opening it again goes to its tab, in whichever pane that is.
- **A pinned tab keeps what it shows.** What would open in it opens in a new tab beside it.
- **The first click never waits** to see whether a second one comes.
- The menus offer the same as **Open in new tab** and **Open to the side**.

Where it differs, and why:

- **A folder in the sidebar's tree:** a click unfolds it, and a double-click opens its overview in the active tab. A pinned folder has nothing to unfold, so a click opens it.
- **The calendar in a split:** a click opens the note in the other pane, so the calendar stays in view.
- **A day without a daily note:** a double-click is the same as a click. It makes the note.
- **Links in a note:** while editing, a plain click places the cursor. `Cmd/Ctrl`-click and `Alt`-click open the link.
- **Search in the command palette:** `Enter`, `Cmd/Ctrl+Enter` and `Alt+Enter` stand for the three clicks.
- **The graph:** a click opens the note in a tab of its own, so the graph stays. `Alt`-click opens it in the other pane.
- **Cards on a board:** `Cmd/Ctrl`-click selects them, as dragging several is common there.
