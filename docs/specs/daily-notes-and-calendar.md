# Daily notes and calendar

**Status: built on 2027-01-01, on the `daily-notes` branch. Some checks are still open.** See [Finish line](#finish-line).

A daily note is an ordinary Markdown file named after its day. The calendar is a month view of the open folder: its daily notes, and any other note that has a `date`. Both follow Obsidian's conventions, so the same folder works in both apps.

## Decisions

| Question | Decision |
|---|---|
| What do they cover? | One root folder: the one open in the window. Each folder has its own calendar and its own daily note settings. Nothing is combined across folders. |
| What makes a note a daily note? | Its path: it is in the daily notes folder and its name matches the date format. No property is needed, and Glade adds none. |
| How does another note get on the calendar? | Its `date` property. |
| What if a daily note also has a `date`? | The file name wins. The note appears once, on the day it is named after. |
| Do created and modified times count? | No. Copying, git and sync change them. |
| May Glade write `date`? | Only when you ask: in Properties, by moving a note to another day, or by making a note from a day. |
| Where are the settings kept? | In Glade's state for that folder, never in the folder. |
| Is Obsidian's setup used? | Yes, as the starting point. Glade reads it and never writes it. |

## Daily notes

### Today

**Today's daily note** opens the daily note for today and creates it if needed. It is in the command palette and the sidebar's folder menu, with the shortcut `Cmd/Ctrl+Shift+D`.

**Previous daily note** and **Next daily note**, in the palette, go to the nearest daily note that exists before or after the one that is open. They are offered only on a daily note, and only when there is one to go to.

None of this is offered in a window that shows a single file.

### Creating one

- The file is made in the daily notes folder, with missing folders created. It starts with the template's text, or empty.
- If the file already exists, it is opened and never replaced, also when another program makes it at the same moment.
- It gets no H1. Its title is its file name, like any note without one. Giving it a title adds an H1 and doesn't rename the file.
- It opens ready to type in the text, not in the title: in the first empty line or list item the template has, or at the end.
- **Left exactly as it was created, it is removed again** when its last tab closes or shows something else, as new untitled notes are today. This applies only to notes made since the folder was opened, and only if the file still holds exactly the text Glade wrote. Folders that were made for it go too, if nothing else is in them. Looking at a few days therefore leaves no files behind.

### Setup

There are three settings per folder:

| Setting | Example | Without a value |
|---|---|---|
| Folder | `journal` | The root folder |
| Date format | `YYYY-MM-DD` | `YYYY-MM-DD` |
| Template | `templates/day.md` | No template |

Each value comes from the first of these that has one:

1. Glade's setting for this folder
2. `.obsidian/daily-notes.json` in the root folder (`folder`, `format`, `template`)
3. The default above

A value from Obsidian is read each time, so a change made there is followed until you set your own in Glade. Only the open root is checked: opening a subfolder of a vault doesn't find the vault's settings. A file that can't be read or has values of the wrong type counts as missing.

**First use.** If neither Glade nor Obsidian has settings for the folder, the first command that would create a daily note asks where they should go. The dialog has the three fields and a **Create note** button. It suggests the folder `daily`, or the root if the folder has an `.obsidian` directory, because that is Obsidian's default. This way a code repository never gets a note at its root by surprise. Glade then remembers the answer, even if it was the suggestion. `Enter` takes the suggestion at once.

**Picking the folder.** The folder is picked from a list of all folders in the open one, shown as a tree with the root first. Typing finds a folder by its name or path. A new folder can be made in the list itself: **New folder** makes one in the root, the plus on a row makes one inside that folder, and a typed name or path that doesn't exist can be created. It is made on disk right away and picked. A folder that is set but doesn't exist yet, such as the suggestion, is listed as **Not created yet**.

**Picking the template.** The template is picked from a list of the notes, with **None** at the top and those in a `templates` folder first. **New template** makes `templates/daily.md` with a date heading and two sections, and picks it. From Settings it also opens for editing. An existing file is never replaced: the next one is `daily 2.md`.

**Picking the format.** The format is picked from a list. Each choice shows the name it gives the day, with its tokens beside it. Another format that works, such as one from Obsidian, is listed first while it is set. A new one can't be typed.

**Later changes** are made in Settings → Notes, in a **Daily notes** section named after the open folder. A value from Obsidian says so. A value that differs from Obsidian's, or else from the suggested default, can be reset to it. Changing the folder or format never moves or renames files: notes that no longer match simply stop being daily notes, and the section says how many match now.

**Show in sidebar**, in the same section, is on by default. Turned off, the daily notes folder is left out of the sidebar's tree, with whatever else is in it. Search, links, pins, the calendar and **Today's daily note** are as before. The switch isn't there while daily notes go in the root.

**Renaming the folder or the template.** The setting follows, also when a folder around it is renamed or moved, when another program does it while Glade is open, and with `glade mv`. A setting stands for a place, not for its name, and the next daily note would otherwise bring the old folder back. If the value came from Obsidian, Glade keeps the new path as its own and says that Obsidian still has the old one, since Obsidian doesn't follow renames and Glade never writes its files. Deleting the folder changes nothing: the next daily note makes it again. Nor does renaming a folder that the date format makes, such as `2027/01`.

### Date format

The format uses the Moment.js tokens Obsidian uses. Glade supports:

| Part | Tokens |
|---|---|
| Year | `YYYY`, `YY` |
| Month | `MM`, `M`, `MMMM`, `MMM` |
| Day | `DD`, `D`, `Do` |
| Weekday | `dddd`, `ddd` |
| Plain text | `[text]`, spaces and punctuation |

- A `/` makes folders: `YYYY/MM/YYYY-MM-DD` gives `2027/01/2027-01-01.md`.
- The format has to name the year, month and day, or a file couldn't be matched to one day.
- Month and weekday names are English. Obsidian writes them in its own language, so a format with names may not match files from a translated Obsidian.
- Any other letter from A to Z outside brackets is an error in Settings. If Obsidian's format has one, the setup dialog opens, says which, and asks for a format of its own. Glade never guesses a name. Letters of other scripts, as in `YYYY年MM月DD日`, are plain text.
- Two days may not get the same name. `YYYYMD` is refused, as it writes January 11 and November 1 alike.
- The result has to be a valid file name inside the folder, with no hidden parts.

A file is a daily note only if reading its name gives a real date **and** writing that date in the format gives the same name back. So `2027-02-30.md` isn't one, and neither is `2027-1-1.md` with the default format. Only `.md` files count.

### Template

The template is a note in the same folder. Its whole text is copied, properties included, with these replaced:

| Placeholder | Becomes |
|---|---|
| `{{date}}` | The day of the note, as `YYYY-MM-DD` |
| `{{time}}` | The time now, as `HH:mm` |
| `{{title}}` | The file name without `.md` |
| `{{date:FORMAT}}`, `{{time:FORMAT}}` | The same in another format. For times: `HH`, `H`, `hh`, `h`, `mm`, `ss`, `A`, `a` |

`{{date}}` is the day of the note, not today, which matters when you make one for another day. Anything else in braces, and a format Glade doesn't know, stays as written. Date and time parts can be mixed in one format. The template can be written without `.md`, as Obsidian does. If it is missing, the note isn't created and the setup dialog opens and says so.

General note templates are a separate item in the [backlog](../feature-backlog.md). They should use the same placeholder code.

## The `date` property

| In the file | On the calendar |
|---|---|
| `date: 2027-01-05` | January 5 |
| `date: 2027-01-05T10:30:00`, also with a space for the `T` or without seconds | January 5 |
| `date: 2027-01-05T23:30:00Z`, or with an offset | January 5: the day as written, not converted |
| `date: 05/01/2027`, `date: next Friday`, a list, an impossible date | Not shown: it could mean more than one thing |

Only the key `date` is read, in that spelling. `created`, `due` and others are not. Boards are notes, so a board with a `date` appears. PDFs have no properties and don't.

**Changing the day** replaces only the first ten characters of the value. A time after it, quotes, comments and every other line stay as they were.

### Date picker in Properties

While a property is edited, the button beside its name is a menu with **Text**, **List** and **Date**.

- **Date** gives a field for typing `YYYY-MM-DD`, with a small month to pick from. Anything else is refused with an example; empty is allowed, as for text.
- Otherwise a date reads like `January 5, 2027`, with its time if it has one. Clicking it opens the month.
- Nothing stores the type. A property is shown as a date when its value is one, whatever its name. A new property named `date` starts as one.
- It is written as plain text, without quotes: `date: 2027-01-05`.

## Calendar

**Calendar** is at the top of the sidebar, below **Graph**. The two stay there, above the pinned notes, and the one that is shown is marked like an open note. **Open calendar** is also in the command palette, below **Open graph**. Its shortcut is `Cmd/Ctrl+Shift+C`, beside the graph's `Cmd/Ctrl+Shift+G`. Like the graph, there is one calendar tab per window. Opening it again focuses that tab, and it is restored with the folder's other tabs, always on the current month.

### Month view

- The header has the month and year, buttons for the previous and next month, and **Today**.
- Clicking the month and year opens a year of months, to go to one far away. It has buttons for the previous and next year. The calendar changes only when a month is picked.
- Six weeks are always shown, so the grid doesn't change height between months. Days of other months are muted.
- Today is marked with the accent color. It moves on at midnight, or within a minute of the computer waking up after it. A calendar on today goes along, also to a new month; one on another day or month stays there.
- A day with a daily note has a dot by its number. Its other notes are listed below by title or file name, following **Show notes by**, sorted by time if they have one, then by name.
- When they don't all fit, the last line says how many more there are and opens the full list.
- In a pane too narrow or too low for titles, a day shows only dots, and clicking it opens its list.
- An empty month is just an empty month. If the folder has no dated notes at all, a line below the grid says how to start one and that notes with a `date` appear here.

The week starts on Monday or Sunday: **Week starts on** in Settings → Notes. It is the same for all folders and starts with what the system's language uses, or Monday if that isn't known.

### What you can do

| Action | Result |
|---|---|
| Click a day | Opens its daily note, or creates it |
| Click the plus in a day's corner | **New note on this day** |
| Click a note | Opens it |
| `Cmd/Ctrl`-click or middle-click any of these | Opens it in a new tab |
| `Alt`-click any of these | Opens it in the other pane |
| Double-click a note, or a day that has its daily note | Opens it in a new tab, and leaves the calendar as it was. Also for files in the sidebar |
| Drag a note to another day | Changes its `date` |
| Right-click a day | **Open daily note** or **Create daily note**, **New note on this day**. For one that is there also **Open in new tab** and **Open to the side** |
| Right-click a note | **Open**, **Open in new tab**, **Open to the side**, **Change date**, **Remove from calendar** |

- A plain click opens the note in the calendar's tab, and Back returns to the calendar. In a split it opens in the other pane's tab instead, so the calendar stays in view. A pinned tab is kept, and the note opens beside it.
- A daily note's dot comes with the click, before the file is made. It goes as soon as an untouched note is left, and comes back if the file turns out to have something in it. Nothing moves when the calendar opens or changes month.
- **Remove from calendar** removes the `date` property, not the note.
- While dragging, holding the note over the previous or next month button changes the month. `Escape` cancels.
- A daily note can't be dragged: its day is its name. To move one, rename its file.
- After a date is changed or removed here, a notice offers **Undo**. It puts the old value back only if the property hasn't changed since, also in a note that was renamed or moved meanwhile. The notice goes away when the window opens another folder.
- **New note on this day** makes an untitled note with that `date`, in the folder set for them in Settings → Notes under **Calendar notes**, at first the root. With **Ask where each time** on, it first asks for the folder, with the set one suggested. The folder is made if it is gone, and the setting follows when it is renamed or moved. The note is named by its first title, and is removed again if left exactly as it was made.
- If a note's properties can't be edited safely, nothing is changed and a message says why.

**Keyboard.** The grid is one stop for `Tab`. Arrows move between days and across months, `Page Up` and `Page Down` change the month, and with `Shift` the year, `Home` goes to today, and `Enter` opens the day's list, with the daily note first. Everything dragging does is also in **Change date**, a button on each note in that list. In the year of months, arrows move between months and across years, `Page Up` and `Page Down` change the year, and `Home` goes to this month. Screen readers hear the full date, whether there is a daily note, and how many other notes there are.

Changing months is instant, without a slide: it is done often, and from the keyboard.

## How it is built

**No new index.** The file tree already reads every note's properties for its tags and board mark (`build_vault_tree` in `src-tauri/src/vault.rs`). `VaultEntry` has a field for it, `date`, with the property's text. The frontend then has all it needs in `entries`: daily notes from their paths, other notes from `date`. The tree's existing rules apply, such as skipped folders, the limit of 20,000 files and updates after outside changes.

| Part | Where |
|---|---|
| Dates and formats: parse, write, read back | `src/lib/calendarDates.ts`, without a new dependency |
| Placeholders | `src/lib/noteTemplate.ts` |
| Settings, and which paths are daily notes | `src/lib/dailyNotes.ts` |
| Opening, making and asking | `src/store/slices/dailySlice.ts`, `DailyNotesSetup.tsx` and `DailyNotesSettings.tsx`, with `FolderPicker.tsx` and `DateFormatSelect.tsx` |
| Days and their notes, from `entries` | `src/lib/calendar.ts` |
| Changing a date, and undoing it | `src-tauri/src/commands/dates.rs`, which checks that the file still says what the calendar shows, and `src/store/slices/calendarSlice.ts` |
| Settings per folder | A `daily_notes` field in `WorkspaceState` (`workspace_state.rs`), with its own commands. Not in `UiState`, which the window saves as a whole |
| Obsidian's settings | Read in Rust, as hidden files aren't in the tree: `obsidian_settings` in `src-tauri/src/workspace_state.rs` |
| Following a rename | `rename_path` in `workspace_state.rs`, with the pins. `follow_external_move` calls it for other programs and windows |
| Creating the file | `create_daily_note` in `daily.rs`. Unlike `create_note_with` it makes missing folders. It uses the same path checks and never replaces a file |
| Removing an untouched note | `leaveNote`, with `discard_untouched_note` in `daily.rs`, which compares the file with the text that was created |
| Calendar tab | As for the graph in `src/lib/tabs.ts`: a mark on the tab, saved as `glade:calendar` |
| Month view | `src/components/calendar/CalendarView.tsx` |
| Month grid, for the calendar and the date picker | `MonthGrid.tsx` and `DatePicker.tsx` beside it |

Points to watch:

- **Dates are days, not moments.** `new Date("2027-01-05")` is midnight UTC, which is January 4 in the Americas. Days are kept as year, month and day, and today comes from the local clock.
- **Glade's own changes don't rescan the tree.** `writeNote` and `applyNoteMeta` update `date` in `entries` themselves, or a day changed in Properties would stay in the old place.
- **Open notes with unsaved text.** Changing a date from the calendar goes through the same path as Properties, so nothing being typed is lost.
- **Older versions of Glade** drop the calendar's saved tab: they take its name for a missing file, and blank tabs aren't restored.

- **Two windows can show the same note**, when one folder is inside the other. The watcher skips only what its own window wrote (`watch::writing`), so the other window hears about saves, renames and new notes like those of another program.
- **Settings for the whole app**, such as **Week starts on**, are saved by every window. `src/lib/sharedSettings.ts` takes over what another window sets, which would otherwise be put back by the next save.

## Limits

- Folder sync leaves out hidden files and Glade's own state. On a second computer, the daily note settings have to be entered again.
- Undated and wrongly dated notes aren't pointed out anywhere.

## Not included

Times of day and a week or day view, events that last several days, repeating events, reminders, Google Calendar and other calendars, weekly and monthly notes, tasks on days, and a calendar across several folders.

Dates on board cards (`@{2027-01-05}`) aren't shown either. [Kanban boards](./kanban-boards.md) decided against due dates, so that decision would have to be reopened first.

## Order of work

All four steps are built.

1. **Daily notes:** formats, settings, first use, template, **Today's daily note**, previous and next, removal when untouched.
2. **Dates in Properties:** the Date type and the month grid.
3. **Calendar:** the tab, daily and dated notes, opening and creating.
4. **Changing days:** dragging, **Change date**, **Remove from calendar**, **Undo**, **New note on this day**.

## Finish line

**Automated checks**

- [x] Each supported token is written and read back; unsupported letters are refused; impossible dates and near matches aren't daily notes.
- [x] Leap days, the turn of the year, and time zones on both sides of UTC.
- [x] Both week starts.
- [x] Settings: Glade's before Obsidian's before the default, with missing, broken and wrongly typed files.
- [x] Creating: missing folders, a file that already exists, a missing template, and formats that would lead outside the folder or to a hidden file.
- [x] An untouched daily note is removed. One that was changed, or wasn't made in this session, never is.
- [x] Changing a day keeps the time, quotes, comments, line endings and all other lines byte for byte.
- [x] The calendar follows a date changed in Properties, by saving a note and by another program.
- [x] It follows notes and folders that are renamed, moved or deleted, in Glade or by another program. **Undo** finds a renamed note, and a deleted day can be made again at once.
- [x] Today moves on at midnight, and after the computer was asleep, with or without the window getting focus. The keyboard stays in the grid.
- [x] Switching folders shows the new folder's notes and settings, and two windows don't mix theirs.
- [x] The folder and template settings follow a rename or move, and nothing else does.
- [x] A window hears what another one writes or renames in the same folder, and takes over its settings.

**To check in the desktop app**

On 2027-01-01 a script drove the real app on Linux (WebKitGTK, in a headless session): first use, a template with properties and Windows line endings, folders from the format, typing at once, previous, and removal with its folders, checked on disk. The shortcut came from the script, not from a keyboard. The dialog and settings were looked at in light and dark in a browser, over a stand-in for the backend.

The same day a script drove the calendar in the real app: dragging a note and **Undo** on a file with Windows line endings, quotes and a comment, changes by another program, a new note on a day with and without a title, a date set in Properties, and **Remove from calendar**, all checked on disk. The pointer events came from the script, not from a mouse. With 5,000 dated notes, changing the month took 20 to 30 ms. The month view, the day's list, the date picker and the small layout were looked at and used in a browser, over the stand-in.

On 2027-01-02 a script drove three windows of the real app on Linux at once: a folder, a folder inside it, and another folder. Each showed its own notes and settings. A changed date, typing, a rename, a new note and a deletion in one reached the other in about half a second, without a false warning in either. **Week starts on** was followed and kept.

The same day a script renamed the folder of a setup that came from Obsidian: in Glade, from outside and with `glade mv`. The calendar kept its days, the next daily note went to the new place with its renamed template, and Obsidian's file stayed as it was.

- [ ] Every action by mouse and by keyboard alone, in light and dark, in a full and a split pane.
- [ ] `Cmd/Ctrl+Shift+D` and `Cmd/Ctrl+Shift+C` reach Glade on Linux and Windows, also while typing.
- [ ] The app left open past a real midnight. Tests do this with a pretend clock.
- [x] Changing months stays smooth with 5,000 dated notes.

**To check in Obsidian**

- [ ] The names and values in a real `.obsidian/daily-notes.json`. The keys `folder`, `format` and `template` are confirmed from a [community library](https://github.com/liamcain/obsidian-daily-notes-interface/blob/main/src/settings.ts) that reads them in the running app, but the file itself has not been looked at.
- [ ] Both apps open the same file for today, with the default format and with one that makes folders.
- [ ] A `date` set in Glade is shown as a date in Obsidian.

## Settled while building

1. **Clicking an empty day creates its note at once**, since an untouched one is removed again. Obsidian's Calendar plugin asks first.
2. **There is no small calendar in the sidebar** for now. The month grid could be reused there if the tab turns out to be too far away.

## Sources

Obsidian's help on [daily notes](https://github.com/obsidianmd/obsidian-help/blob/master/en/Plugins/Daily%20notes.md), [templates](https://github.com/obsidianmd/obsidian-help/blob/master/en/Plugins/Templates.md) and [properties](https://github.com/obsidianmd/obsidian-help/blob/master/en/Editing%20and%20formatting/Properties.md), and the [Calendar plugin](https://github.com/liamcain/obsidian-calendar-plugin), read on 2027-01-01.
