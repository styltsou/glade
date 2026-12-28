import MarkdownIt from "markdown-it";
import type { NoteData } from "@/types";

/**
 * Kanban boards: a Markdown body read as columns of cards, in the format of the
 * Obsidian Kanban plugin, and edited as text so that only the lines an action
 * touches change. See docs/specs/kanban-boards.md.
 */

export const BOARD_KEY = "kanban-plugin";

export const NEW_BOARD_BODY = "\n## Todo\n\n## Doing\n\n## Done\n\n**Complete**\n";

export const NEW_BOARD = `---\n${BOARD_KEY}: board\n---\n${NEW_BOARD_BODY}`;

/** A file is a board because its frontmatter says so, never because of its shape. */
export function isBoardNote(note: Pick<NoteData, "properties"> | null | undefined): boolean {
  const entries = note?.properties?.entries;
  return Array.isArray(entries) && entries.some((entry) => entry.key === BOARD_KEY && entry.value != null && entry.value !== "");
}

export interface BoardCard {
  /** The card's Markdown, without its bullet, checkbox and block id. */
  text: string;
  /** The character in its checkbox; null without one. */
  check: string | null;
  blockId: string | null;
}

export interface BoardColumn {
  name: string;
  /** Cards moved here are checked (the plugin's `**Complete**` marker). */
  done: boolean;
  cards: BoardCard[];
}

interface CardAt extends BoardCard {
  start: number;
  end: number;
  indent: string;
  marker: string;
  /** What further lines are indented with. */
  unit: string;
  /** Lines above the text: a card can start on the line after its bullet. */
  skip: number;
}

export interface ColumnAt extends BoardColumn {
  cards: CardAt[];
  start: number;
  headingEnd: number;
  doneLine: number | null;
  end: number;
}

export interface Board {
  /** The text of an H1 above the columns, which only a hand-written board has. */
  title: string | null;
  columns: ColumnAt[];
  /** Each line with its line ending. */
  lines: string[];
  /** The first line of the archive or settings, which are never changed. */
  tail: number;
}

export type ParseResult = { ok: true; board: Board } | { ok: false; reason: string };

export type BoardAction =
  | { type: "addCard"; column: number; text: string }
  | { type: "editCard"; column: number; card: number; text: string }
  /** Tick or untick the checklist item on this line of the card's text. */
  | { type: "toggleTask"; column: number; card: number; line: number }
  | { type: "deleteCard"; column: number; card: number }
  /** `toCard` is its place in the target column once it has left where it was. */
  | { type: "moveCard"; column: number; card: number; toColumn: number; toCard: number }
  | { type: "addColumn"; name: string }
  | { type: "renameColumn"; column: number; name: string }
  | { type: "moveColumn"; column: number; to: number }
  | { type: "deleteColumn"; column: number };

export type ActionResult = { ok: true; body: string } | { ok: false; reason: string };

export const isChecked = (card: Pick<BoardCard, "check">) => card.check !== null && card.check !== " ";

const markdown = new MarkdownIt({ html: true });

const splitLines = (body: string) => body.match(/[^\n]*\n|[^\n]+$/g) ?? [];
const content = (line: string) => line.replace(/\r?\n$/, "");
const blank = (line: string | undefined) => line !== undefined && !line.trim();

/** A card's text as it is read back: what the safety check compares. */
export function normalizeText(text: string): string {
  const lines = text.split("\n").map((line) => line.trimEnd());
  while (lines.length && !lines[0]) lines.shift();
  while (lines.length && !lines[lines.length - 1]) lines.pop();
  if (lines.length) lines[0] = lines[0].trimStart();
  return lines.join("\n");
}

/** A checklist item in a card's text: what is before the character in its box, and that character. */
const TASK = /^([\s>]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[)([ xX])(?=\](?:\s|$))/;

const toggled = (line: string) => line.replace(TASK, (_, before: string, box: string) => before + (box === " " ? "x" : " "));

const normalizeName = (name: string) => name.trim().replace(/\s*[\r\n]+\s*/g, " ");

function readCard(lines: string[], start: number, end: number): CardAt {
  while (end > start + 1 && blank(lines[end - 1])) end--;
  const first = content(lines[start]);
  const bullet = /^( {0,3})([-*+])([ \t]+|$)/.exec(first);
  let rest = bullet ? first.slice(bullet[0].length) : first;
  const box = /^\[(.)\](?=\s|$)/.exec(rest);
  if (box) rest = rest.slice(box[0].length).trimStart();
  const id = /(?:^|\s+)\^([A-Za-z0-9-]+)\s*$/.exec(rest);
  if (id) rest = rest.slice(0, id.index);

  const more = lines.slice(start + 1, end).map(content);
  const sample = more.find((line) => line.trim()) ?? "";
  const tabs = sample.startsWith("\t");
  const depth = Math.min(/^ */.exec(sample)![0].length, 4);
  const dedented = more.map((line) =>
    tabs && line.startsWith("\t") ? line.slice(1) : line.slice(Math.min(/^ */.exec(line)![0].length, depth)),
  );
  const whole = [rest, ...dedented];

  return {
    text: normalizeText(whole.join("\n")),
    skip: Math.max(whole.findIndex((line) => line.trim()), 0),
    check: box ? box[1] : null,
    blockId: id ? id[1] : null,
    start,
    end,
    indent: bullet?.[1] ?? "",
    marker: bullet?.[2] ?? "-",
    unit: tabs ? "\t" : "    ",
  };
}

/** Where the `%% kanban:settings` block at the end of the file starts, or the line count. */
function settingsStart(lines: string[]): number {
  let at = lines.length - 1;
  while (at >= 0 && !/^%%\s*kanban:settings\s*$/.test(content(lines[at]))) at--;
  if (at < 0) return lines.length;
  const rest = lines.slice(at + 1).map((line) => content(line).trimEnd()).filter(Boolean);
  const whole = rest.length >= 3 && rest[0].startsWith("```") && rest[rest.length - 2] === "```" && rest[rest.length - 1] === "%%";
  return whole ? at : lines.length;
}

const OUTSIDE: Record<string, string> = {
  fence: "a code block",
  code_block: "a code block",
  blockquote_open: "a quote",
  table_open: "a table",
  html_block: "a comment or HTML",
  ordered_list_open: "a numbered list",
};

export function parseBoard(body: string): ParseResult {
  const lines = splitLines(body);
  const settings = settingsStart(lines);
  const tokens = markdown.parse(lines.slice(0, settings).join(""), {});
  const covered = new Set<number>();
  const columns: ColumnAt[] = [];
  let title: string | null = null;
  let tail = settings;
  let archive: { line: number; heading: boolean; list: boolean } | null = null;
  let listSeen = false;
  const fail = (what: string, line: number): ParseResult => ({ ok: false, reason: `${what} on line ${line + 1}` });

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.level !== 0 || token.nesting === -1 || !token.map) continue;
    const [line, next] = token.map;
    for (let at = line; at < next; at++) covered.add(at);
    const column = columns[columns.length - 1];
    const heading = token.type === "heading_open" ? Number(token.tag.slice(1)) : 0;

    if (archive) {
      if (heading === 2 && !archive.heading) archive.heading = true;
      else if (token.type === "bullet_list_open" && archive.heading && !archive.list) archive.list = true;
      else return fail("there is something after the archive", line);
    } else if (heading === 1) {
      if (columns.length || title !== null) return fail("there is a level 1 heading", line);
      title = tokens[i + 1].content.trim();
    } else if (heading === 2) {
      if (column) column.end = line;
      columns.push({ name: tokens[i + 1].content.trim(), done: false, cards: [], start: line, headingEnd: next, doneLine: null, end: settings });
      listSeen = false;
    } else if (heading) {
      return fail(`there is a level ${heading} heading`, line);
    } else if (token.type === "paragraph_open") {
      const text = tokens[i + 1].content.trim();
      // The plugin translates the word, so it is the place that says what it is.
      if (column && !listSeen && column.doneLine === null && /^\*\*[^*\n]+\*\*$/.test(text)) {
        column.done = true;
        column.doneLine = line;
      } else {
        return fail(column ? "there is text between cards and columns" : "there is text before the first column", line);
      }
    } else if (token.type === "bullet_list_open") {
      if (!column) return fail("there is a list before the first column", line);
      if (listSeen) return fail("there is a second list in a column", line);
      listSeen = true;
      for (let j = i + 1; j < tokens.length && !(tokens[j].level === 0 && tokens[j].type === "bullet_list_close"); j++) {
        const item = tokens[j];
        if (item.level === 1 && item.type === "list_item_open" && item.map) column.cards.push(readCard(lines, item.map[0], item.map[1]));
      }
    } else if (token.type === "hr") {
      if (!column) return fail("there is a divider", line);
      archive = { line, heading: false, list: false };
      column.end = line;
      tail = line;
    } else {
      return fail(`there is ${OUTSIDE[token.type] ?? "something"} outside a card`, line);
    }
  }
  if (archive && !archive.heading) return fail("there is a divider", archive.line);
  // Link definitions make no token, and the plugin would lose them.
  const lost = lines.findIndex((text, at) => at < settings && text.trim() && !covered.has(at));
  if (lost >= 0) return fail("there is a link definition", lost);
  return { ok: true, board: { title, columns, lines, tail } };
}

/** What the file says, without where it says it. */
function model(board: Board) {
  return {
    title: board.title,
    columns: board.columns.map(({ name, done, cards }) => ({
      name,
      done,
      cards: cards.map(({ text, check, blockId }) => ({ text, check, blockId })),
    })),
    rest: board.lines.slice(board.tail).join("").trimEnd(),
  };
}

type Model = ReturnType<typeof model>;

/** A moved card's checkbox follows a column that marks cards as done. */
function checkAfterMove(check: string | null, from: { done: boolean }, to: { done: boolean }): string | null {
  if (!from.done && !to.done) return check;
  if (to.done === isChecked({ check })) return check;
  return to.done ? "x" : " ";
}

/** What the board should say after `action`; null when nothing is to change. */
function intend(current: Model, action: BoardAction): Model | null {
  const next: Model = structuredClone(current);
  const column = "column" in action ? next.columns[action.column] : undefined;
  if ("column" in action && !column) return null;
  const card = "card" in action ? column!.cards[action.card] : undefined;
  if ("card" in action && !card) return null;

  switch (action.type) {
    case "addCard": {
      const text = normalizeText(action.text);
      if (!text) return null;
      column!.cards.push({ text, check: column!.done ? "x" : " ", blockId: null });
      break;
    }
    case "editCard": {
      const text = normalizeText(action.text);
      if (!text || text === card!.text) return null;
      card!.text = text;
      break;
    }
    case "toggleTask": {
      const lines = card!.text.split("\n");
      if (!TASK.test(lines[action.line] ?? "")) return null;
      lines[action.line] = toggled(lines[action.line]);
      card!.text = lines.join("\n");
      break;
    }
    case "deleteCard":
      column!.cards.splice(action.card, 1);
      break;
    case "moveCard": {
      const to = next.columns[action.toColumn];
      if (!to || (action.toColumn === action.column && action.toCard === action.card)) return null;
      column!.cards.splice(action.card, 1);
      if (to !== column) card!.check = checkAfterMove(card!.check, column!, to);
      to.cards.splice(action.toCard, 0, card!);
      break;
    }
    case "addColumn": {
      const name = normalizeName(action.name);
      if (!name) return null;
      next.columns.push({ name, done: false, cards: [] });
      break;
    }
    case "renameColumn": {
      const name = normalizeName(action.name);
      if (!name || name === column!.name) return null;
      column!.name = name;
      break;
    }
    case "moveColumn":
      if (action.to === action.column || !next.columns[action.to]) return null;
      next.columns.splice(action.column, 1);
      next.columns.splice(action.to, 0, column!);
      break;
    case "deleteColumn":
      next.columns.splice(action.column, 1);
      break;
  }
  return next;
}

/** Every line but the last ends in a line break, and the last one does if the file did. */
function join(lines: string[], original: string, eol: string): string {
  const out = lines.map((line, i) => (i < lines.length - 1 && !line.endsWith("\n") ? line + eol : line)).join("");
  const ended = !original || original.endsWith("\n");
  if (ended) return !out || out.endsWith("\n") ? out : out + eol;
  return out.replace(/\r?\n$/, "");
}

/** Parse what one step of an action has made, before the next step. */
function reparse(lines: string[], original: string, eol: string): Board {
  const result = parseBoard(join(lines, original, eol));
  if (!result.ok) throw new Error(result.reason);
  return result.board;
}

const setCheck = (line: string, check: string) => {
  const bullet = /^ {0,3}[-*+][ \t]*/.exec(line)!;
  const rest = line.slice(bullet[0].length);
  if (/^\[.\](?=\s|$)/.test(rest)) return `${bullet[0]}[${check}]${rest.slice(3)}`;
  return `${bullet[0].trimEnd()} [${check}]${rest ? ` ${rest}` : ""}`;
};

function writeCard(card: Pick<CardAt, "indent" | "marker" | "unit">, value: BoardCard): string[] {
  const [first, ...more] = value.text.split("\n");
  const box = value.check === null ? "" : `[${value.check}] `;
  const id = value.blockId ? ` ^${value.blockId}` : "";
  return [
    `${card.indent}${card.marker} ${box}${first}${id}`.trimEnd(),
    ...more.map((line) => (line ? card.indent + card.unit + line : "")),
  ];
}

function removeCard(board: Board, column: ColumnAt, index: number): string[] {
  const lines = [...board.lines];
  const card = column.cards[index];
  lines.splice(card.start, card.end - card.start);
  // Its only card, with a blank line each side: one is enough. The plugin leaves two
  // below a list, which stay, so that the card can come back to the same file.
  const after = lines[card.start + 1];
  if (column.cards.length === 1 && blank(lines[card.start - 1]) && blank(lines[card.start]) && after !== undefined && !blank(after)) {
    lines.splice(card.start, 1);
  }
  return lines;
}

function insertCard(board: Board, column: ColumnAt, index: number, card: string[], eol: string): string[] {
  const lines = [...board.lines];
  const added = card.map((line) => line + eol);
  const there = column.cards[Math.min(index, column.cards.length - 1)];
  if (there) {
    // Another bullet or indent would start a second list.
    added[0] = added[0].replace(/^ {0,3}[-*+]/, there.indent + there.marker);
    lines.splice(index < column.cards.length ? there.start : there.end, 0, ...added);
    return lines;
  }
  let at = column.headingEnd;
  if (column.doneLine !== null) at = column.doneLine + 1;
  else {
    if (blank(lines[at])) at++;
    else added.unshift(eol);
  }
  if (lines[at] !== undefined && !blank(lines[at])) added.push(eol);
  // A file may end right after the heading, without a line break.
  if (at > 0 && !lines[at - 1].endsWith("\n")) lines[at - 1] += eol;
  lines.splice(at, 0, ...added);
  return lines;
}

function edit(board: Board, action: BoardAction, next: Model, body: string, eol: string): string[] {
  const lines = [...board.lines];
  const column = "column" in action ? board.columns[action.column] : undefined;
  const card = "card" in action ? column!.cards[action.card] : undefined;
  const replace = (from: number, to: number, ...text: string[]) => {
    lines.splice(from, to - from, ...text.map((line) => line + eol));
    return lines;
  };

  switch (action.type) {
    case "addCard": {
      const added = next.columns[action.column].cards[column!.cards.length];
      return insertCard(board, column!, column!.cards.length, writeCard({ indent: "", marker: "-", unit: "    " }, added), eol);
    }
    case "editCard":
      return replace(card!.start, card!.end, ...writeCard(card!, next.columns[action.column].cards[action.card]));
    case "toggleTask": {
      // That one character, so the card's indentation and spacing stay as they are.
      const at = card!.start + card!.skip + action.line;
      const whole = content(lines[at]);
      // On the first line the item follows the card's own bullet and box.
      const from = at === card!.start ? whole.indexOf(card!.text.split("\n")[0]) : 0;
      lines[at] = whole.slice(0, from) + toggled(whole.slice(from)) + lines[at].slice(whole.length);
      return lines;
    }
    case "deleteCard":
      return removeCard(board, column!, action.card);
    case "moveCard": {
      const moved = board.lines.slice(card!.start, card!.end).map(content);
      const { check } = next.columns[action.toColumn].cards[action.toCard];
      if (check !== card!.check && check !== null) moved[0] = setCheck(moved[0], check);
      const between = reparse(removeCard(board, column!, action.card), body, eol);
      return insertCard(between, between.columns[action.toColumn], action.toCard, moved, eol);
    }
    case "addColumn": {
      const added = [`## ${next.columns[next.columns.length - 1].name}${eol}`];
      const at = board.tail;
      if (at > 0 && !blank(lines[at - 1])) added.unshift(eol);
      if (at < lines.length) added.push(eol);
      if (at > 0 && !lines[at - 1].endsWith("\n")) lines[at - 1] += eol;
      lines.splice(at, 0, ...added);
      return lines;
    }
    case "renameColumn":
      return replace(column!.start, column!.headingEnd, `## ${next.columns[action.column].name}`);
    case "deleteColumn": {
      lines.splice(column!.start, column!.end - column!.start);
      if (column!.start === lines.length) while (blank(lines[lines.length - 1])) lines.pop();
      return lines;
    }
    case "moveColumn": {
      // Sections trade places; the blank lines between positions stay.
      const parts = board.columns.map(({ start, end }) => {
        let last = end;
        while (last > start && blank(lines[last - 1])) last--;
        return { text: lines.slice(start, last), gap: lines.slice(last, end) };
      });
      const texts = parts.map((part) => part.text);
      texts.splice(action.to, 0, ...texts.splice(action.column, 1));
      const sections = texts.flatMap((text, i) => {
        const gap = !parts[i].gap.length && i < texts.length - 1 ? [eol] : parts[i].gap;
        return [...text.map((line) => (line.endsWith("\n") ? line : line + eol)), ...gap];
      });
      return [...lines.slice(0, board.columns[0].start), ...sections, ...lines.slice(board.tail)];
    }
  }
}

/**
 * The body after `action`. It is read back before it is accepted: text that
 * would mean something else as Markdown is turned down, not written.
 */
export function applyBoardAction(body: string, action: BoardAction): ActionResult {
  const parsed = parseBoard(body);
  if (!parsed.ok) return parsed;
  const next = intend(model(parsed.board), action);
  if (!next) return { ok: true, body };
  const eol = body.includes("\r\n") ? "\r\n" : "\n";
  const refused: ActionResult = { ok: false, reason: "That text would read as different Markdown in the file." };
  try {
    const written = join(edit(parsed.board, action, next, body, eol), body, eol);
    const read = parseBoard(written);
    return read.ok && JSON.stringify(model(read.board)) === JSON.stringify(next) ? { ok: true, body: written } : refused;
  } catch {
    return refused;
  }
}
