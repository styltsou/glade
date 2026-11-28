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

const BLOCK = /<glade-edit\s+note="([^"]*)"\s*>([\s\S]*?)<\/glade-edit>/g;
const PAIR = /<{7} SEARCH\r?\n([\s\S]*?)\r?\n?={7}\r?\n([\s\S]*?)\r?\n?>{7} REPLACE/g;

/** Splits an answer into what the chat shows and the edits it asks for. An unfinished block is hidden while it streams. */
export function parseEdits(text: string): { display: string; edits: NoteEdit[]; editing: string | null } {
  const edits: NoteEdit[] = [];
  let display = text.replace(BLOCK, (_, note: string, body: string) => {
    const pairs = [...body.matchAll(PAIR)].map((m) => ({ search: m[1], replace: m[2] }));
    if (pairs.length) edits.push({ note: note.trim(), pairs });
    return "";
  });
  let editing: string | null = null;
  const open = display.search(/<glade-edit\b/);
  if (open !== -1) {
    editing = display.slice(open).match(/note="([^"]*)"/)?.[1] ?? "";
    display = display.slice(0, open);
  }
  return { display: display.replace(/\n{3,}/g, "\n\n").trim(), edits, editing };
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
  return notes.find((n) => n.path.toLowerCase() === wanted || n.path.toLowerCase().replace(/\.md$/, "") === wanted)
    ?? notes.find((n) => n.title.trim().toLowerCase() === wanted);
}

export const EDIT_INSTRUCTIONS = `You can change the notes you are shown. When the user asks for a change to a note (rewrite, fix, add, remove, reorder, check off, delete items...), make it yourself with edit blocks in exactly this format:

<glade-edit note="NOTE TITLE">
<<<<<<< SEARCH
exact current text from the note
=======
the new text
>>>>>>> REPLACE
</glade-edit>

Rules: SEARCH copies the note's current Markdown exactly, including syntax such as "- [x] " for checked tasks, and is long enough to match one place only. Use several SEARCH/REPLACE pairs in one block for several changes to a note. To delete text, leave the part after ======= empty. Before the blocks, say in one short sentence what you changed. Do not also show the changed text, a diff, or instructions for the user to apply it: Glade applies the edits and the user can undo them. If the request is only a question, answer it without edit blocks.`;
