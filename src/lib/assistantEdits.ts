/**
 * Edits the assistant makes to notes. The agent answers with blocks like
 *
 *   <glade-edit note="Product ideas">
 *   <<<<<<< SEARCH
 *   - [x] Ship the beta
 *   =======
 *   >>>>>>> REPLACE
 *   </glade-edit>
 *
 * Glade finds each SEARCH text in the note and swaps in the REPLACE text, then applies the result
 * as one undoable change. The blocks never show in the chat; a short summary does.
 */

export interface EditPair { search: string; replace: string }
export interface NoteEdit { note: string; pairs: EditPair[] }

/** A rename the agent asks for: a note's title, a note's file name, or a folder's name. */
export interface Rename { target: "title" | "file" | "folder"; from: string; to: string }

/**
 * An action on a file or folder, in the order the answer asks for it. Moves go into a folder ("" is
 * the top level); deletes go to the system trash; a created note starts with `content`.
 */
export type FileAction =
  | ({ kind: "rename" } & Rename)
  | { kind: "move"; target: "file" | "folder"; from: string; into: string }
  | { kind: "delete"; target: "file" | "folder"; path: string }
  | { kind: "create"; target: "file" | "folder"; path: string; content: string };

/** The kinds of action that wait for the user's approval. Text edits, title changes and creating notes or folders do not. */
export type ApprovalKind = "rename" | "move" | "delete";

export function approvalKind(action: FileAction): ApprovalKind | null {
  if (action.kind === "rename") return action.target === "title" ? null : "rename";
  // Creating never replaces anything, and Undo removes it again.
  if (action.kind === "create") return null;
  return action.kind;
}

const BLOCK = /<glade-edit\s+note="([^"]*)"\s*>([\s\S]*?)<\/glade-edit>/g;
// A note created with content, then single-line actions (including a folder or empty note to create).
// A one-line create must close itself ("/>"): an opening tag alone starts a note whose text is still coming.
const ACTION = /<glade-create\s+((?:"[^"]*"|[^">])*?)(?<!\/)>([\s\S]*?)<\/glade-create>|<glade-(rename|move|delete)\s+((?:"[^"]*"|[^">])*)\/?>|<glade-(create)\s+((?:"[^"]*"|[^">])*?)\/>/g;
const ATTRIBUTE = /(\w+)="([^"]*)"/g;
const PAIR = /<{7} SEARCH\r?\n([\s\S]*?)\r?\n?={7}\r?\n([\s\S]*?)\r?\n?>{7} REPLACE/g;

function attributeValue(value: string): string {
  const entities: Record<string, string> = { quot: '"', apos: "'", amp: "&", lt: "<", gt: ">" };
  return value.replace(/&(quot|apos|amp|lt|gt);/g, (_, entity: string) => entities[entity]).trim();
}

/** Splits an answer into what the chat shows and the edits and renames it asks for. An unfinished block is hidden while it streams. */
export function parseEdits(text: string): { display: string; edits: NoteEdit[]; renames: Rename[]; actions: FileAction[]; editing: string | null } {
  const edits: NoteEdit[] = [];
  let display = text.replace(BLOCK, (_, note: string, body: string) => {
    const pairs = [...body.matchAll(PAIR)].map((m) => ({ search: m[1], replace: m[2] }));
    if (pairs.length) edits.push({ note: attributeValue(note), pairs });
    return "";
  });
  const renames: Rename[] = [];
  const actions: FileAction[] = [];
  display = display.replace(ACTION, (_, createAttributes?: string, body?: string, lineVerb?: string, lineAttributes?: string, shortCreate?: string, shortAttributes?: string) => {
    const verb = createAttributes !== undefined || shortCreate ? "create" : lineVerb!;
    const attributes = createAttributes ?? lineAttributes ?? shortAttributes ?? "";
    const values = Object.fromEntries([...attributes.matchAll(ATTRIBUTE)].map((m) => [m[1], attributeValue(m[2])]));
    if (verb === "rename") {
      const target = values.note !== undefined ? "title" : values.file !== undefined ? "file" : values.folder !== undefined ? "folder" : null;
      const from = values.note ?? values.file ?? values.folder;
      const to = target === "title" ? values.title : values.name;
      if (target && from && to) {
        renames.push({ target, from, to });
        actions.push({ kind: "rename", target, from, to });
      }
      return "";
    }
    const target = values.file !== undefined ? "file" : values.folder !== undefined ? "folder" : null;
    const path = (values.file ?? values.folder ?? "").replace(/\/+$/, "");
    if (!target || !path) return "";
    if (verb === "move" && values.to !== undefined) actions.push({ kind: "move", target, from: path, into: values.to.replace(/^\/+|\/+$/g, "") });
    if (verb === "delete") actions.push({ kind: "delete", target, path });
    // The note's text sits between the tags; drop the line breaks right after the opening tag and before the closing one.
    if (verb === "create") actions.push({ kind: "create", target, path, content: target === "file" ? (body ?? "").replace(/^\r?\n/, "").replace(/\r?\n$/, "") + (body?.trim() ? "\n" : "") : "" });
    return "";
  });
  let editing: string | null = null;
  const open = display.search(/<glade-(?:edit|rename|move|delete|create)\b/);
  if (open !== -1) {
    editing = display.slice(open).match(/(?:note|file|folder)="([^"]*)"/)?.[1] ?? "";
    display = display.slice(0, open);
  }
  return { display: display.replace(/\n{3,}/g, "\n\n").trim(), edits, renames, actions, editing };
}

/**
 * Every SEARCH/REPLACE pair the agent has finished writing so far, in order, including those in a
 * block that is still streaming. Each keeps its block and position, so it is applied only once.
 */
export function completedPairs(text: string): { key: string; note: string; pair: EditPair }[] {
  const found: { key: string; note: string; pair: EditPair }[] = [];
  const starts = [...text.matchAll(/<glade-edit\s+note="([^"]*)"\s*>/g)];
  starts.forEach((start, block) => {
    const from = start.index! + start[0].length;
    const close = text.indexOf("</glade-edit>", from);
    const next = starts[block + 1]?.index ?? text.length;
    const body = text.slice(from, close === -1 ? next : Math.min(close, next));
    [...body.matchAll(PAIR)].forEach((m, index) => found.push({ key: `${block}:${index}`, note: attributeValue(start[1]), pair: { search: m[1], replace: m[2] } }));
  });
  return found;
}

/** A SEARCH text found once, in the note as written or with line endings and trailing spaces evened out. */
function locate(source: string, search: string): { start: number; end: number } | "missing" | "ambiguous" {
  const once = (haystack: string, needle: string) => {
    const first = haystack.indexOf(needle);
    if (first === -1) return -1;
    return haystack.indexOf(needle, first + 1) === -1 ? first : -2;
  };
  if (search.length) {
    const at = once(source, search);
    if (at >= 0) return { start: at, end: at + search.length };
    if (at === -2) return "ambiguous";
  }
  // Agents often drop trailing spaces or use other line endings. Match line by line instead.
  const lines = source.split("\n");
  const wanted = search.replace(/\r\n/g, "\n").split("\n").map((l) => l.trimEnd());
  while (wanted.length && wanted[wanted.length - 1] === "") wanted.pop();
  if (!wanted.length) return "missing";
  const matches: number[] = [];
  for (let i = 0; i + wanted.length <= lines.length; i++) {
    if (wanted.every((line, j) => lines[i + j].replace(/\r$/, "").trimEnd() === line)) matches.push(i);
  }
  if (matches.length !== 1) return matches.length ? "ambiguous" : "missing";
  const offset = (line: number) => lines.slice(0, line).reduce((sum, l) => sum + l.length + 1, 0);
  const start = offset(matches[0]);
  // End before the last line's own line ending, so the note keeps its style (\n or \r\n).
  let end = Math.min(offset(matches[0] + wanted.length) - 1, source.length);
  if (source[end - 1] === "\r") end -= 1;
  return { start, end };
}

/** Applies every pair in order, or none of them when one cannot be placed. */
export function applyPairs(source: string, pairs: EditPair[]): { ok: true; result: string } | { ok: false; error: string } {
  let result = source;
  for (const pair of pairs) {
    const found = locate(result, pair.search);
    if (found === "missing") return { ok: false, error: "the text to change was not found in the note" };
    if (found === "ambiguous") return { ok: false, error: "the text to change appears more than once" };
    const lineBreak = result.startsWith("\r\n", found.end) ? 2 : result[found.end] === "\n" ? 1 : 0;
    const removesWholeLines = (found.start === 0 || result[found.start - 1] === "\n") && lineBreak > 0;
    let replacement = pair.replace;
    let end = found.end;
    // Deleting whole lines takes their line break too, so no blank line is left behind.
    if (!replacement && removesWholeLines) end += lineBreak;
    else if (replacement && removesWholeLines && replacement.endsWith("\n")) replacement = replacement.slice(0, -1);
    result = result.slice(0, found.start) + replacement + result.slice(end);
  }
  return { ok: true, result };
}

/** The note a block names: by path, then by title, among the notes the agent was shown. */
export function matchNote<T extends { path: string; title: string }>(name: string, notes: T[]): T | undefined {
  const wanted = name.trim().toLowerCase();
  const paths = notes.filter((n) => n.path.toLowerCase() === wanted || n.path.toLowerCase().replace(/\.(md|markdown|mdx)$/, "") === wanted);
  if (paths.length === 1) return paths[0];
  const titles = notes.filter((n) => n.title.trim().toLowerCase() === wanted);
  return titles.length === 1 ? titles[0] : undefined;
}

export const EDIT_INSTRUCTIONS = `You can change the notes you are shown. When the user asks for a change to a note (rewrite, fix, add, remove, reorder, check off, delete items...), make it yourself with edit blocks in exactly this format:

<glade-edit note="NOTE TITLE">
<<<<<<< SEARCH
exact current text from the note
=======
the new text
>>>>>>> REPLACE
</glade-edit>

To rename, use one line per rename:

<glade-rename note="NOTE TITLE" title="New title" />   (a note's title)
<glade-rename file="path/to/note.md" name="new file name" />   (a note's file name, without .md)
<glade-rename folder="path/to/folder" name="New folder name" />   (a folder, by its path)

To move or delete, one line each:

<glade-move file="path/to/note.md" to="destination/folder" />   (into a folder; to="" for the top level)
<glade-move folder="path/to/folder" to="destination/folder" />
<glade-delete file="path/to/note.md" />   (moves it to the system trash)
<glade-delete folder="path/to/folder" />

To create a note, give its path from the top of the notes folder and its Markdown, starting with its title as a "# " heading; to create a folder, one line:

<glade-create file="path/to/New note.md">
# New note

The note's text.
</glade-create>
<glade-create folder="path/to/new folder" />

Missing folders in a new note's path are created too. Glade never replaces an existing file: pick a name that is not taken. Use the folder list you are given to put new notes where they belong.

Glade asks the user before renaming, moving or deleting files and folders, so say plainly in your summary what you are about to do. Each note snapshot has its path; only rename, move or delete notes you were shown, and folders that contain them. Prefer paths when titles are not unique. In attribute values, write double quotes as &quot; and ampersands as &amp;.

Rules: SEARCH copies the note's current Markdown exactly, including syntax such as "- [x] " for checked tasks, and is long enough to match one place only. Use several SEARCH/REPLACE pairs in one block for several changes to a note. To delete text, leave the part after ======= empty. Before the blocks, say in one short sentence what you changed. Do not also show the changed text, a diff, or instructions for the user to apply it: Glade applies the edits and the user can undo them. If the request is only a question, answer it without edit blocks.`;
