# Command line

`glade` opens folders, notes and PDFs in the app. It also has a few commands that run in the terminal, for what `mv` and `grep` can't do because they don't know which notes a link leads to. Everything else about notes is left to ordinary tools: they are plain files.

```bash
glade mv plan.md archive/          # move or rename, and update links
glade backlinks archive/plan.md    # which notes link to it
glade check                        # broken links in the current folder
```

They need no window or display, so they work over SSH, in scripts and for coding agents.

## `glade mv SOURCE... DESTINATION`

Moves or renames notes, folders, images and other files, like `mv`. Links to them are updated in all notes of the folder, and so are the relative links inside moved notes. Every note it changed is listed.

- It never replaces a file, and doesn't make missing folders.
- A note has to keep a Markdown ending, and a PDF its own. Otherwise it would drop out of your notes.
- With several sources, the destination has to be a folder. One that can't be moved doesn't stop the others.
- Pins follow the move.

## `glade backlinks FILE`

Prints the notes that link to a note, image or other file, one path per line. The note itself is left out.

## `glade check [PATH]`

Prints broken links in a folder or in one note, as `path:line: link`. Links to missing notes, images (`![[photo.png]]` included) and other local files count. Web addresses and the `#section` part of a link aren't checked.

## Which folder

Links are looked for in the whole notes folder, not only the current one, and wiki links resolve from it. The first that applies:

1. The folder named with `--folder`
2. The closest folder that was opened in Glade before and holds the files (not the home folder)
3. The git repository around them
4. The current folder, if it holds them (not the home folder)

`mv` says which folder it looked in. As in the app, hidden folders, `node_modules` and `target` are skipped, and only the first 20,000 files are looked at.

## Output

Results go to standard output, and summaries and errors to standard error. Paths can be used from the current folder.

| Status | Meaning |
|---|---|
| 0 | Done. For `check`, no broken links |
| 1 | `check` found broken links |
| 2 | Something couldn't be done |

## Limits

- Reference-style links (`[text][id]`), HTML such as `<img src>`, and links in properties aren't seen, neither here nor when the app moves a note.
- To open a folder that is called like a command, write `glade ./check`.
- On Windows, `glade` isn't on the path after installing, and a terminal doesn't wait for a windowed program: the prompt can come back before the output. This part has not been tried on Windows yet.

## How it works

The commands are in `src-tauri/src/cli.rs` and use the app's own link code (`links.rs`). `lib.rs` runs them before anything of the app starts. A running app isn't contacted: it follows the changes like those of any other program ([File watching](./file-watching.md)).

An AppImage starts its program in a folder of its own, so the commands take the folder they were given in from `OWD`, which the AppImage sets. When it is given relative paths to open, `launch.rs` starts the program over with absolute ones before the app starts, because a running Glade is sent the arguments but not `OWD`.
