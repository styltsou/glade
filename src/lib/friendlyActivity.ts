/**
 * Plain-language wording for what an agent does in the notes folder. The chat shows notes by
 * title and never shows commands unless asked ("Details"). Shared by the live tool lines, the
 * status line, the end-of-answer summary and permission cards, so they always agree.
 */
import type { PermissionCard, ToolUpdate } from "@/lib/assistant";
import type { CheckpointSummary } from "@/lib/checkpoints";

/** A note's current title by its path in the folder, when Glade knows it. */
export type TitleOf = (path: string) => string | undefined;

/** A note named in a line: its path in the folder (null when it isn't a note there) and how to show it. */
export interface NamedNote { path: string | null; name: string }

/** One plain line: a lead-in, the notes it concerns, and an optional ending ("→ New title"). */
export interface FriendlyLine {
  kind: "read" | "edit" | "create" | "delete" | "move" | "rename" | "retitle" | "links" | "search" | "work" | "fetch";
  lead: string;
  /** Previous title, shown as plain history before the current note link. */
  from?: string;
  notes: NamedNote[];
  tail?: string;
  /** The rest beyond the notes listed. */
  more?: number;
}

const NOTE = /\.(md|markdown|mdx)$/i;
const MAX_NAMED = 3;

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;
const stem = (path: string) => fileName(path).replace(NOTE, "");
const parent = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

/** A path as the folder knows it: relative to `root`, or null outside it. */
export function inFolder(path: string, root: string | null): string | null {
  if (!root) return null;
  path = path.replace(/\\/g, "/");
  root = root.replace(/\\/g, "/");
  if (path.startsWith("/") || /^[A-Za-z]:\//.test(path)) {
    const prefix = root.endsWith("/") ? root : `${root}/`;
    if (!path.startsWith(prefix)) return null;
    path = path.slice(prefix.length);
  }
  const parts = path.split("/").filter((part) => part && part !== ".");
  return parts.length && !parts.some((part) => part.startsWith(".")) ? parts.join("/") : null;
}

/** How a path reads in the chat: a note's title, else its file name. */
export function nameNote(path: string, root: string | null, titleOf: TitleOf): NamedNote {
  const relative = inFolder(path, root);
  if (relative && NOTE.test(relative)) return { path: relative, name: titleOf(relative) || stem(relative) };
  return { path: null, name: fileName(path) };
}

function named(paths: string[], root: string | null, titleOf: TitleOf): { notes: NamedNote[]; more?: number } {
  const unique = [...new Set(paths.map((path) => inFolder(path, root) ?? path))];
  const notes = unique.slice(0, MAX_NAMED).map((path) => nameNote(path, root, titleOf));
  return unique.length > MAX_NAMED ? { notes, more: unique.length - MAX_NAMED } : { notes };
}

/** Recognize only simple read-only shell steps. Anything ambiguous keeps the command label. */
function commandActivity(tool: ToolUpdate): { kind: "read" | "search"; paths: string[] } | null {
  const command = tool.command ?? tool.title ?? "";
  if (!command || command.length > 20_000 || /[<>\\$`()]/.test(command)) return null;
  const tokens = /[ \t\r]+|&&|;|\||\n|'[^']*'|"[^"]*"|[^\s'";&|<>\\$`()]+/gy;
  const steps: string[][] = [[]];
  let at = 0;
  while (at < command.length) {
    tokens.lastIndex = at;
    const match = tokens.exec(command);
    if (!match) return null;
    const token = match[0];
    at = tokens.lastIndex;
    if (/^[ \t\r]+$/.test(token)) continue;
    if (["&&", ";", "|", "\n"].includes(token)) {
      if (!steps[steps.length - 1].length) return null;
      steps.push([]);
    } else steps[steps.length - 1].push(token.replace(/^(['"])(.*)\1$/s, "$2"));
  }
  let cwd = tool.cwd ?? "";
  const paths: string[] = [];
  let kind: "read" | "search" | null = null;
  for (const [program, ...args] of steps) {
    if (!program) return null;
    if (program === "cd" && args.length === 1) {
      cwd = args[0].startsWith("/") ? args[0] : [cwd, args[0]].filter(Boolean).join("/");
      continue;
    }
    if (["rg", "grep", "find", "ls"].includes(program)) {
      kind ??= "search";
      // find's exec/delete actions are not searches alone.
      if (program === "find" && args.some((arg) => ["-exec", "-execdir", "-delete", "-ok", "-okdir", "-fprint", "-fprintf", "-fls"].includes(arg))) return null;
      continue;
    }
    let files: string[];
    if (program === "cat") files = args.filter((arg) => !arg.startsWith("-"));
    else if (program === "sed" && args[0] === "-n" && /^\d+(?:,\d+|,\$)?p$/.test(args[1] ?? "")) files = args.slice(2);
    else if (["head", "tail"].includes(program)) {
      files = args.filter((arg, i) => !arg.startsWith("-") && !["-n", "-c"].includes(args[i - 1]) && !/^\d+$/.test(arg));
    } else return null;
    if (!files.length || files.some((path) => !NOTE.test(path) || /[*?\[\]{}]/.test(path))) return null;
    kind = "read";
    paths.push(...files.map((path) => path.startsWith("/") ? path : [cwd, path].filter(Boolean).join("/")));
  }
  return kind ? { kind, paths } : null;
}

/**
 * A tool call in plain words, or null for thinking. Recognized shell reads name their notes;
 * other commands remain honestly labelled as commands, without quoting the shell text.
 */
export function describeTool(tool: ToolUpdate, root: string | null, titleOf: TitleOf): FriendlyLine | null {
  const running = tool.status === "pending" || tool.status === "in_progress" || !tool.status;
  const failed = tool.status === "failed";
  const pick = (doing: string, done: string, couldNot: string) => (failed ? couldNot : running ? doing : done);
  const command = tool.kind === "execute" ? commandActivity(tool) : null;
  const files = [...(tool.diffs ?? []).map((d) => d.path), ...(tool.locations ?? []), ...(command?.paths ?? [])];
  const { notes, more } = named(files, root, titleOf);
  switch (command?.kind ?? tool.kind) {
    case "think": return null;
    case "read":
      return notes.length ? { kind: "read", lead: pick("Reading", "Read", "Couldn't read"), notes, more } : { kind: "read", lead: pick("Reading your notes", "Read your notes", "Couldn't read a note"), notes: [] };
    case "edit": {
      const diffs = tool.diffs ?? [];
      const deleted = diffs.length > 0 && diffs.every((d) => d.deleted);
      if (deleted) return { kind: "delete", lead: pick("Deleting", "Deleted", "Couldn't delete"), notes, more };
      const created = diffs.length > 0 && diffs.every((d) => d.old === null || d.created);
      if (created) return { kind: "create", lead: pick("Creating", "Created", "Couldn't create"), notes, more };
      return notes.length ? { kind: "edit", lead: pick("Editing", "Edited", "Couldn't edit"), notes, more } : { kind: "edit", lead: pick("Editing a note", "Edited a note", "Couldn't edit a note"), notes: [] };
    }
    case "create": return notes.length ? { kind: "create", lead: pick("Creating", "Created", "Couldn't create"), notes, more } : { kind: "create", lead: pick("Creating a note", "Created a note", "Couldn't create a note"), notes: [] };
    case "delete": return { kind: "delete", lead: pick("Deleting", "Deleted", "Couldn't delete"), notes, more };
    case "move": return { kind: "move", lead: pick("Moving", "Moved", "Couldn't move"), notes, more };
    case "search": return { kind: "search", lead: pick("Searching your notes", "Searched your notes", "Couldn't search your notes"), notes: [] };
    case "fetch": return { kind: "fetch", lead: pick("Looking something up online", "Looked something up online", "Couldn't look it up online"), notes: [] };
    case "execute": return { kind: "work", lead: pick("Running a command", "Ran a command", "A command didn't work"), notes, more };
    default: return { kind: "work", lead: pick("Using a tool", "Used a tool", "A step didn't work"), notes, more };
  }
}

/** A line as plain text, for the status line and tests. */
export function lineText(line: FriendlyLine): string {
  const names = line.notes.map((n) => n.name);
  const list = names.length + (line.more ?? 0) > 1
    ? `${names.slice(0, -1).join(", ")}${line.more ? `, ${names[names.length - 1]} and ${line.more} more` : ` and ${names[names.length - 1]}`}`
    : names[0] ?? "";
  return [line.lead, line.from && `${line.from} →`, list, line.tail].filter(Boolean).join(" ");
}

/**
 * What a turn changed, from its checkpoint, one line per note in the order a reader cares about:
 * retitled, edited, created, renamed or moved, deleted, then notes whose links were updated.
 */
export function describeChanges(summary: CheckpointSummary, titleOf: TitleOf, undone = false): FriendlyLine[] {
  // After Undo the notes are back where they were: name them by those paths.
  const name = (path: string): NamedNote => ({ path, name: titleOf(path) || stem(path) });
  const gone = (path: string): NamedNote => ({ path: null, name: stem(path) });
  const lines: FriendlyLine[] = [];
  for (const r of summary.retitled ?? []) lines.push({ kind: "retitle", lead: "Retitled", from: r.from, notes: [{ path: r.path, name: r.to }], ...(r.edited ? { tail: "and edited it" } : {}) });
  for (const path of summary.changed) lines.push({ kind: "edit", lead: "Edited", notes: [name(path)] });
  for (const path of summary.created) lines.push({ kind: "create", lead: "Created", notes: [undone ? gone(path) : name(path)] });
  for (const [from, to] of summary.moved) {
    const note = undone ? name(from) : name(to);
    if (parent(from) === parent(to)) lines.push({ kind: "rename", lead: "Renamed", notes: [{ path: null, name: stem(from) }], tail: `→ ${stem(to)}` });
    else lines.push({ kind: "move", lead: "Moved", notes: [note], tail: `to ${parent(to) || "the top of the folder"}` });
  }
  for (const path of summary.deleted) lines.push({ kind: "delete", lead: "Deleted", notes: [undone ? name(path) : gone(path)] });
  const relinked = summary.relinked ?? [];
  if (relinked.length) lines.push({ kind: "links", lead: "Updated links in", notes: relinked.slice(0, MAX_NAMED).map(name), ...(relinked.length > MAX_NAMED ? { more: relinked.length - MAX_NAMED } : {}) });
  return lines;
}

/** What a permission request asks, as a phrase that completes "The agent wants to …". */
export function describePermission(card: PermissionCard, root: string | null, titleOf: TitleOf): FriendlyLine {
  const { notes, more } = named(card.locations, root, titleOf);
  const about = (lead: string, fallback: string): FriendlyLine => (notes.length ? { kind: "edit", lead, notes, more } : { kind: "work", lead: fallback, notes: [] });
  switch (card.kind) {
    case "read": return about("read", "read files in your notes folder");
    case "edit": return about("edit", "change a file in your notes folder");
    case "delete": return { ...about("delete", "delete something in your notes folder"), kind: "delete" };
    case "move": return { ...about("move", "move something in your notes folder"), kind: "move" };
    case "fetch": return { kind: "fetch", lead: "look something up online", notes: [] };
    case "execute": return { kind: "work", lead: root ? "run a command in your notes folder" : "run a command", notes: [] };
    default: return notes.length ? { kind: "work", lead: "use a tool on", notes, more } : { kind: "work", lead: "use one of its tools", notes: [] };
  }
}
